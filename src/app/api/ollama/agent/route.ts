import { NextResponse } from 'next/server';
import { validateOllamaBaseUrl, resolveOllamaBaseUrl } from '@/lib/ollama-host-guard';
import {
  callNvidiaChat,
  extractJsonFromLlmText,
  isNvidiaFallbackConfigured,
} from '@/lib/nvidia-nim';

const VALID_CONTRACTS = ['OPTIONS', 'ACCUMULATORS', 'MULTIPLIERS'];
const VALID_ACTIONS = ['CALL', 'PUT', 'HOLD'];

/**
 * Sanitiza a opinião da IA para garantir que respeite os enums do sistema.
 */
function sanitizeOpinion(raw: any, symbol: string): any {
    let action = String(raw.action || 'HOLD').toUpperCase();
    if (action === 'RISE') action = 'CALL';
    if (action === 'FALL') action = 'PUT';
    
    if (!VALID_ACTIONS.includes(action)) {
        console.warn(`[Agent API] action inválida recebida: "${raw.action}" para ${symbol}. Forçando HOLD.`);
        action = 'HOLD';
    }

    let contract = String(raw.recommendedContract || '').toUpperCase();
    
    // Auto-correção para casos onde a IA confunde a ação com o tipo de contrato
    if (contract === 'CALL' || contract === 'PUT' || contract === 'RISE' || contract === 'FALL' || contract === 'HOLD' || contract === symbol.toUpperCase()) {
        contract = 'OPTIONS';
    }

    if (!VALID_CONTRACTS.includes(contract)) {
        console.warn(`[Agent API] recommendedContract inválido recebido: "${raw.recommendedContract}" para ${symbol}. Forçando OPTIONS.`);
        contract = 'OPTIONS';
    }

    return { ...raw, action, recommendedContract: contract };
}

async function runNvidiaAgentFallback(
  systemPrompt: string,
  userPrompt: string,
  symbol: string,
  primaryReason: string
) {
  console.warn(`[Agent API] Fallback NVIDIA NIM acionado (${primaryReason}).`);
  const nvidiaRes = await callNvidiaChat({
    messages: [
      {
        role: 'system',
        content:
          (systemPrompt || 'Você é um agente quantitativo de trading.') +
          '\nResponda EXCLUSIVAMENTE com um objeto JSON válido contendo: action ("CALL"|"PUT"|"HOLD"), confidence (0-100), recommendedContract ("OPTIONS"|"ACCUMULATORS"|"MULTIPLIERS"), reasoning (string curta), vetoTriggered (boolean).',
      },
      { role: 'user', content: userPrompt },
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
      tokensPerSecond: tps,
      totalTokens: nvidiaRes.usage?.totalTokens || completionTokens,
      loadDuration: nvidiaRes.latencyMs,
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
    console.error('[Agent API] Corpo JSON inválido:', err);
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const { systemPrompt, marketSnapshot, config } = body ?? {};
  const symbol = String(marketSnapshot?.symbol || '');

  const prompt = `
      ${systemPrompt || ''}
      
      DADOS DO MERCADO ATUAL:
      ${JSON.stringify(marketSnapshot ?? {}, null, 2)}
      
      REGRAS DE RESPOSTA (Etapa 11):
      1. Se rule for 'LEADLAG_SLINGSHOT', a regra do RSI é secundária; siga o Bitcoin.
      2. Se for 'OPT_REV', a regra do RSI é ABSOLUTA: <35 COMPRA, >65 VENDA.
      
      Campos do snapshot: mom5/mom15 = variação em ATRs; bbPos = posição nas bandas (0-1); bwPct = percentil largura; er = eficiência; slingshot = arraste líder.

      Responda OBRIGATORIAMENTE apenas em JSON válido.
      Não inclua markdown ou explicações fora do objeto.
      Campos obrigatórios:
      "action": "CALL", "PUT" ou "HOLD".
      "confidence": número inteiro 0-100.
      "recommendedContract": "OPTIONS", "ACCUMULATORS" ou "MULTIPLIERS".
      "reasoning": justificativa técnica curta.
      "vetoTriggered": boolean.
    `;

  const tryFallback = async (reason: string, fallbackStatus = 500) => {
    if (!isNvidiaFallbackConfigured()) {
      return NextResponse.json({ error: reason }, { status: fallbackStatus });
    }
    try {
      return await runNvidiaAgentFallback(String(systemPrompt || ''), prompt, symbol, reason);
    } catch (nvidiaErr: any) {
      console.error('[Agent API] Falha também no fallback NVIDIA NIM:', nvidiaErr);
      return NextResponse.json(
        { error: `${reason} | Fallback NVIDIA falhou: ${nvidiaErr?.message || 'erro desconhecido'}` },
        { status: fallbackStatus }
      );
    }
  };

  try {
    const resolvedBaseUrl = resolveOllamaBaseUrl(config?.baseUrl);
    if (!resolvedBaseUrl || typeof config?.model !== 'string' || !config.model.trim()) {
      return await tryFallback('Ollama config or model missing', 400);
    }

    // ETAPA 29: allowlist de host (anti-SSRF), igual à da crypto-agent, mas fail-closed.
    const guard = validateOllamaBaseUrl(resolvedBaseUrl);
    if (!guard.ok) {
      return await tryFallback(guard.error || 'URL do Ollama inválida.', 400);
    }

    const url = guard.url + '/api/generate';
    const trimmedKey =
      (typeof config?.apiKey === 'string' && config.apiKey.trim()) ||
      (process.env.OLLAMA_API_KEY || '').trim();

    console.log(`[Agent API] Iniciando requisição para: ${url} (Modelo: ${config.model})`);

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        ...(trimmedKey ? { 'Authorization': trimmedKey.startsWith('Bearer ') ? trimmedKey : `Bearer ${trimmedKey}` } : {}),
        'Content-Type': 'application/json',
        'ngrok-skip-browser-warning': 'true'
      },
      redirect: 'error',
      signal: AbortSignal.timeout(13000),
      body: JSON.stringify({
        model: config.model,
        prompt: prompt,
        stream: false,
        format: "json",
        options: {
          temperature: 0.1,
          num_predict: 300
        }
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`[Agent API] Erro na resposta do Ollama (HTTP ${response.status}):`, errorText);
      return await tryFallback(`Ollama error (HTTP ${response.status}): ${errorText}`, response.status);
    }

    const data = await response.json();
    const rawContent = typeof data?.response === 'string' ? data.response : '';
    const content = rawContent.replace(/```json|```/g, "").trim();
    
    let parsedOpinion: any = {};
    try {
        if (!content) throw new Error('Resposta vazia do modelo local.');
        parsedOpinion = JSON.parse(content);
        parsedOpinion = sanitizeOpinion(parsedOpinion, symbol);
    } catch (parseError: any) {
        console.error('[Agent API] Erro ao fazer parse da resposta JSON do Ollama:', parseError, { rawResponse: content });
        return await tryFallback('Falha ao processar resposta estruturada da IA local.', 500);
    }

    const evalDurationMs = (data.eval_duration || 0) / 1_000_000;
    const tokensPerSecond = (data.eval_count && evalDurationMs > 0) 
        ? (data.eval_count / (evalDurationMs / 1000)) 
        : 0;

    return NextResponse.json({
        opinion: parsedOpinion,
        metrics: {
            tokensPerSecond: Math.round(tokensPerSecond),
            totalTokens: data.eval_count || 0,
            loadDuration: Math.round((data.load_duration || 0) / 1_000_000),
            provider: 'ollama',
            model: config.model,
        }
    });

  } catch (error: any) {
    console.error('[Agent API] Erro na execução do agente Ollama:', error);
    const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return await tryFallback(isTimeout ? 'timeout' : (error?.message || 'Erro no agente Ollama'), isTimeout ? 504 : 500);
  }
}
