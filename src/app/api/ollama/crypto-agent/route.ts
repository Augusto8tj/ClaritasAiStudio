import { NextResponse } from 'next/server';
import { validateOllamaBaseUrl, resolveOllamaBaseUrl } from '@/lib/ollama-host-guard';
import {
  callNvidiaChat,
  extractJsonFromLlmText,
  isNvidiaFallbackConfigured,
} from '@/lib/nvidia-nim';

/**
 * GATEWAY DE INFERÊNCIA CRYPTO V4.2
 * Otimizado para baixa latência e alta seletividade.
 * V5.4: Implementação de allowlist para segurança de host + fallback NVIDIA NIM.
 */

const VALID_CONTRACTS = ['OPTIONS', 'ACCUMULATORS', 'MULTIPLIERS'];
const VALID_ACTIONS = ['CALL', 'PUT', 'HOLD'];

function sanitizeOpinion(raw: any, symbol: string): any {
    let action = String(raw.action || 'HOLD').toUpperCase();
    if (action === 'RISE') action = 'CALL';
    if (action === 'FALL') action = 'PUT';
    
    if (!VALID_ACTIONS.includes(action)) action = 'HOLD';

    let contract = String(raw.recommendedContract || '').toUpperCase();
    if (contract === 'CALL' || contract === 'PUT' || contract === symbol.toUpperCase()) {
        contract = 'OPTIONS';
    }

    if (!VALID_CONTRACTS.includes(contract)) contract = 'OPTIONS';

    return { 
        ...raw, 
        action, 
        recommendedContract: contract,
        confidence: Math.min(100, Math.max(0, Number(raw.confidence) || 0))
    };
}

async function runNvidiaCryptoFallback(
  systemPrompt: string,
  marketSnapshot: unknown,
  symbol: string,
  primaryReason: string
) {
  console.warn(`[Crypto Agent API] Fallback NVIDIA NIM acionado (${primaryReason}).`);
  const nvidiaRes = await callNvidiaChat({
    messages: [
      {
        role: 'system',
        content:
          (systemPrompt || 'Você é um agente quantitativo de criptomoedas.') +
          '\nResponda EXCLUSIVAMENTE com um objeto JSON válido contendo: action ("CALL"|"PUT"|"HOLD"), confidence (0-100), recommendedContract ("OPTIONS"|"ACCUMULATORS"|"MULTIPLIERS"), reasoning (string curta), vetoTriggered (boolean).',
      },
      {
        role: 'user',
        content: `SNAPSHOT ATUAL: ${JSON.stringify(marketSnapshot ?? {})}\n\nResponda APENAS em JSON válido.`,
      },
    ],
    temperature: 0.2,
    topP: 0.95,
    maxTokens: 2048,
    enableThinking: true,
    reasoningBudget: 1024,
    stream: true,
    timeoutMs: 25000,
  });

  const parsed = extractJsonFromLlmText<Record<string, unknown>>(nvidiaRes.content);
  const opinion = sanitizeOpinion(parsed, symbol);
  const completionTokens = nvidiaRes.usage?.completionTokens || 0;
  const tps =
    completionTokens > 0 && nvidiaRes.latencyMs > 0
      ? Math.round(completionTokens / (nvidiaRes.latencyMs / 1000))
      : 0;

  return NextResponse.json({
    opinion,
    metrics: {
      tps,
      totalTokens: nvidiaRes.usage?.totalTokens || completionTokens,
      provider: 'nvidia-fallback',
      model: nvidiaRes.model,
    },
  });
}

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch (err) {
    console.error('[Crypto Agent API] Corpo JSON inválido:', err);
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const { systemPrompt, marketSnapshot, config } = body ?? {};
  const symbol = String(marketSnapshot?.symbol || '');

  const tryFallback = async (reason: string, fallbackStatus = 500) => {
    if (!isNvidiaFallbackConfigured()) {
      return NextResponse.json({ error: reason }, { status: fallbackStatus });
    }
    try {
      return await runNvidiaCryptoFallback(String(systemPrompt || ''), marketSnapshot, symbol, reason);
    } catch (nvidiaErr: any) {
      console.error('[Crypto Agent API] Falha também no fallback NVIDIA NIM:', nvidiaErr);
      return NextResponse.json(
        { error: `${reason} | Fallback NVIDIA falhou: ${nvidiaErr?.message || 'erro desconhecido'}` },
        { status: fallbackStatus }
      );
    }
  };

  try {
    const resolvedBaseUrl = resolveOllamaBaseUrl(config?.baseUrl);
    if (!resolvedBaseUrl || typeof config?.model !== 'string' || !config.model.trim()) {
      return await tryFallback('Config or model missing', 400);
    }

    // ETAPA 29: validação centralizada (fail-closed) em src/lib/ollama-host-guard.ts
    const guard = validateOllamaBaseUrl(resolvedBaseUrl);
    if (!guard.ok) return await tryFallback(guard.error || 'URL do Ollama inválida.', 400);

    const url = guard.url + '/api/generate';
    const trimmedKey =
      (typeof config?.apiKey === 'string' && config.apiKey.trim()) ||
      (process.env.OLLAMA_API_KEY || '').trim();
    
    // AbortController estrito para garantir Failover T2T
    const response = await fetch(url, {
      method: 'POST',
      headers: { 
        ...(trimmedKey ? { 'Authorization': trimmedKey.startsWith('Bearer ') ? trimmedKey : `Bearer ${trimmedKey}` } : {}),
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': 'true'
      },
      redirect: 'error',
      signal: AbortSignal.timeout(14000), // 14s timeout para o agente individual
      body: JSON.stringify({
        model: config.model,
        prompt: `${systemPrompt || ''}\n\nSNAPSHOT ATUAL: ${JSON.stringify(marketSnapshot ?? {})}\n\nResponda APENAS em JSON válido.`,
        stream: false,
        format: "json",
        options: { temperature: 0.1, num_predict: 250 }
      })
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();
    const rawContent = typeof data?.response === 'string' ? data.response : '';
    const content = rawContent.replace(/```json|```/g, "").trim();
    if (!content) throw new Error('Resposta vazia do modelo local.');
    
    const parsedOpinion = sanitizeOpinion(JSON.parse(content), symbol);

    const evalDurationSec = (Number(data.eval_duration) || 0) / 1e9;
    const tps = (data.eval_count && evalDurationSec > 0)
      ? Math.round(data.eval_count / evalDurationSec)
      : 0;

    return NextResponse.json({
        opinion: parsedOpinion,
        metrics: {
            tps,
            totalTokens: data.eval_count || 0,
            provider: 'ollama',
            model: config.model,
        }
    });

  } catch (error: any) {
    console.error('[Crypto Agent API] Erro na execução do agente Ollama:', error);
    const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return await tryFallback(
      error?.message || 'Erro interno no agente Ollama.',
      isTimeout ? 504 : 500
    );
  }
}
