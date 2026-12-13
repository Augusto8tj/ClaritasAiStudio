import { NextResponse } from 'next/server';
import { validateOllamaBaseUrl } from '@/lib/ollama-host-guard';

/**
 * GATEWAY DE INFERÊNCIA CRYPTO V4.2
 * Otimizado para baixa latência e alta seletividade.
 * V5.4: Implementação de allowlist para segurança de host.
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

export async function POST(req: Request) {
  try {
    let body: any;
    try {
      body = await req.json();
    } catch (err) {
      console.error('[Crypto Agent API] Corpo JSON inválido:', err);
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const { systemPrompt, marketSnapshot, config } = body ?? {};

    if (!config?.baseUrl || typeof config?.model !== 'string' || !config.model.trim()) {
      return NextResponse.json({ error: 'Config or model missing' }, { status: 400 });
    }

    // ETAPA 29: validação centralizada (fail-closed) em src/lib/ollama-host-guard.ts
    const guard = validateOllamaBaseUrl(config.baseUrl);
    if (!guard.ok) return NextResponse.json({ error: guard.error }, { status: 400 });

    const url = guard.url + '/api/generate';
    const trimmedKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : '';
    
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
    
    const parsedOpinion = sanitizeOpinion(JSON.parse(content), String(marketSnapshot?.symbol || ''));

    const evalDurationSec = (Number(data.eval_duration) || 0) / 1e9;
    const tps = (data.eval_count && evalDurationSec > 0)
      ? Math.round(data.eval_count / evalDurationSec)
      : 0;

    return NextResponse.json({
        opinion: parsedOpinion,
        metrics: {
            tps,
            totalTokens: data.eval_count || 0
        }
    });

  } catch (error: any) {
    console.error('[Crypto Agent API] Erro na execução do agente Ollama:', error);
    const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return NextResponse.json({ error: error?.message || 'Erro interno no agente Ollama.' }, { status: isTimeout ? 504 : 500 });
  }
}
