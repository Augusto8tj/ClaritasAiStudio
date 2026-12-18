// /src/app/api/ajuda-ia/route.ts
// Backend seguro da Ajuda IA Flutuante e Contextual do Claritas via NVIDIA NIM API.
// A chave NVIDIA_API_KEY permanece exclusivamente no servidor (process.env.NVIDIA_API_KEY).

import { NextRequest, NextResponse } from 'next/server';
import { getNvidiaApiKey, NVIDIA_NIM_BASE_URL } from '@/lib/nvidia-nim';
import { buildCatalogPromptDigest } from '@/lib/claritasHelpCatalog';
import { redactSensitiveText } from '@/lib/privacyRedactor';
import {
  isNvidiaVisionModel,
  parseAjudaIaLlmOutput,
  resolveAjudaIaModel,
  type AjudaIaHistoryItem,
} from '@/lib/ajudaIaTypes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_MESSAGE_CHARS = 4000;
const MAX_HISTORY_ITEMS = 12;
const MAX_HISTORY_ITEM_CHARS = 1800;
const MAX_CONTEXT_JSON_CHARS = 12000;
const MAX_IMAGE_DATA_URL_CHARS = 1_900_000; // ~1.4MB JPEG em base64
const DATA_IMAGE_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i;

// Rate limiter simples por IP (janela deslizante de 60s, máximo 30 requisições/min)
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQ = 30;
const ipHits = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const prev = (ipHits.get(ip) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (prev.length >= RATE_LIMIT_MAX_REQ) {
    ipHits.set(ip, prev);
    return true;
  }
  prev.push(now);
  ipHits.set(ip, prev);
  if (ipHits.size > 500) {
    // Limpeza oportunista
    for (const [key, list] of ipHits.entries()) {
      if (list.every((ts) => now - ts >= RATE_LIMIT_WINDOW_MS)) ipHits.delete(key);
    }
  }
  return false;
}

function isAllowedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // requisições server-side ou same-origin sem Origin
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (!host) return true;
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}

function buildSystemPrompt(liveContextBlock: string): string {
  const catalogDigest = buildCatalogPromptDigest();

  return [
    'Você é a Ajuda IA Contextual oficial do aplicativo **Claritas** (plataforma integrada de gestão patrimonial pessoal, pesquisa estatística quantitativa e laboratórios Deriv/Crypto/Forex).',
    '',
    catalogDigest,
    '',
    'CONTEXTO AO VIVO DA TELA ATUAL DO USUÁRIO:',
    liveContextBlock,
    '',
    'DIRETRIZES OBRIGATÓRIAS DE POSTURA E QUALIDADE:',
    '1. Responda sempre em português do Brasil, de forma objetiva, didática, prática e clara.',
    '2. Use o contexto ao vivo da tela atual para entender exatamente o estágio em que o usuário está (finanças, pesquisa estatística, backtest, gestão de banca ou laboratório Deriv), orientando: qual laboratório usar, como configurar parâmetros, como interpretar métricas (Holm, IC Wilson, Walk-Forward, EV empírico, First-Passage, Kelly vs Martingale) e como estruturar decisões com gestão de risco disciplinada.',
    '3. Mantenha postura educacional e analítica, deixando explícitas as premissas e riscos. NUNCA prometa lucro garantido e NUNCA invente telas, abas, botões ou alvos data-tip que não estejam no MAPA REAL acima.',
    '4. Quando a pergunta envolver usar uma funcionalidade, configurar algo ou navegar até outro módulo, inclua de 1 a 4 itens práticos em `passosGuiados`, usando SOMENTE rotas reais (ex.: "/", "/backtesting", "/forex-lab", "/ai-quant-terminal-v4", "/settings") e `alvoId` reais listados no mapa ou em `visibleTipIds` do contexto ao vivo.',
    '5. Formato de resposta OBRIGATÓRIO: NÃO repita a pergunta do usuário antes do JSON e NÃO feche a chave `}` antes de `"passosGuiados"`. Retorne EXCLUSIVAMENTE UM ÚNICO objeto JSON válido iniciando com `{"resposta":` e terminando com `}`:',
    '{"resposta":"Texto em markdown limpo usando **negrito**, títulos ### e listas com -","passosGuiados":[{"alvoId":"id-real","rotaOuAba":"/rota-real","titulo":"Título curto do passo","descricao":"Instrução clara do que fazer neste elemento."}]}',
    'Se não houver tour visual aplicável, devolva `"passosGuiados": []` dentro do mesmo objeto JSON.',
  ].join('\n');
}

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json(
      { error: 'Origem da requisição não permitida.' },
      { status: 403 }
    );
  }

  const clientIp =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'local';

  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      { error: 'Muitas solicitações em sequência. Aguarde alguns segundos e tente novamente.' },
      { status: 429 }
    );
  }

  const apiKey = getNvidiaApiKey();
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          'A chave NVIDIA_API_KEY não está configurada nos Secrets do servidor. Adicione NVIDIA_API_KEY nas configurações de ambiente e tente novamente.',
      },
      { status: 503 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Corpo da requisição JSON inválido.' }, { status: 400 });
  }

  const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
  if (!rawMessage) {
    return NextResponse.json({ error: 'Digite uma pergunta ou clique em Diagnosticar Tela Atual.' }, { status: 400 });
  }

  // Redação server-side (defesa em profundidade)
  const msgRedaction = redactSensitiveText(rawMessage.slice(0, MAX_MESSAGE_CHARS));
  let totalRedacted = msgRedaction.redactedCount;

  // Histórico sanitizado
  const rawHistory = Array.isArray(body.history) ? body.history.slice(-MAX_HISTORY_ITEMS) : [];
  const sanitizedHistory: AjudaIaHistoryItem[] = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const role = rec.role === 'assistant' ? 'assistant' : rec.role === 'user' ? 'user' : null;
    const content = typeof rec.content === 'string' ? rec.content.trim() : '';
    if (!role || !content) continue;
    const red = redactSensitiveText(content.slice(0, MAX_HISTORY_ITEM_CHARS));
    totalRedacted += red.redactedCount;
    sanitizedHistory.push({ role, content: red.sanitized });
  }

  // Contexto vivo sanitizado
  let liveContextBlock = 'Sem contexto de tela fornecido.';
  if (body.screenContext && typeof body.screenContext === 'object') {
    const serialized = JSON.stringify(body.screenContext).slice(0, MAX_CONTEXT_JSON_CHARS);
    const ctxRed = redactSensitiveText(serialized);
    totalRedacted += ctxRed.redactedCount;
    liveContextBlock = ctxRed.sanitized;
  }

  // Validação opcional de imagem anexada / colada
  const rawImage = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
  let validImageDataUrl: string | null = null;
  if (rawImage) {
    if (rawImage.length > MAX_IMAGE_DATA_URL_CHARS || !DATA_IMAGE_REGEX.test(rawImage)) {
      return NextResponse.json(
        { error: 'Imagem inválida ou muito grande. Use JPEG/PNG/WebP de até ~1,4 MB.' },
        { status: 400 }
      );
    }
    validImageDataUrl = rawImage;
  }

  const model = resolveAjudaIaModel();
  const supportsVision = isNvidiaVisionModel(model);
  let visionNotice: string | undefined;

  const userMessageContent: unknown =
    validImageDataUrl && supportsVision
      ? [
          { type: 'text', text: msgRedaction.sanitized },
          { type: 'image_url', image_url: { url: validImageDataUrl } },
        ]
      : msgRedaction.sanitized;

  if (validImageDataUrl && !supportsVision) {
    visionNotice = `O modelo NVIDIA ativo (${model}) opera somente em modo texto. A análise foi feita usando o contexto ao vivo da sua tela e sua mensagem.`;
  }

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: unknown }> = [
    { role: 'system', content: buildSystemPrompt(liveContextBlock) },
    ...sanitizedHistory.map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: userMessageContent },
  ];

  const payload: Record<string, unknown> = {
    model,
    messages,
    temperature: 0.35,
    top_p: 0.9,
    max_tokens: 2048,
    stream: false,
  };

  // Para modelos Nemotron com thinking mode, desabilita pensamento longo na ajuda interativa para resposta rápida e JSON limpo
  if (/nemotron/i.test(model)) {
    payload.chat_template_kwargs = { enable_thinking: false };
  }

  const startedAt = Date.now();

  try {
    const upstream = await fetch(`${NVIDIA_NIM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(40_000),
    });

    if (!upstream.ok) {
      const errText = await upstream.text().catch(() => '');
      if (upstream.status === 401 || upstream.status === 403) {
        return NextResponse.json(
          { error: 'Chave NVIDIA_API_KEY recusada pela NVIDIA NIM (401/403). Verifique o segredo configurado.' },
          { status: 502 }
        );
      }
      if (upstream.status === 429) {
        return NextResponse.json(
          { error: 'Limite de requisições atingido na API NVIDIA NIM (429). Aguarde instantes e tente novamente.' },
          { status: 429 }
        );
      }
      return NextResponse.json(
        {
          error: `A API NVIDIA NIM retornou erro HTTP ${upstream.status}. ${errText.slice(0, 180) || upstream.statusText}`,
        },
        { status: 502 }
      );
    }

    const data = await upstream.json();
    const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
    const rawContent =
      typeof choice?.message?.content === 'string' && choice.message.content.trim()
        ? choice.message.content
        : typeof choice?.message?.reasoning_content === 'string'
          ? choice.message.reasoning_content
          : '';

    const parsed = parseAjudaIaLlmOutput(rawContent);

    return NextResponse.json(
      {
        resposta: parsed.resposta,
        passosGuiados: parsed.passosGuiados,
        model,
        supportsVision,
        visionNotice,
        redactedCount: totalRedacted,
        latencyMs: Date.now() - startedAt,
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err: unknown) {
    const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return NextResponse.json(
      {
        error: isTimeout
          ? 'A NVIDIA NIM demorou mais que o esperado para responder. Tente novamente em instantes.'
          : err instanceof Error
            ? `Falha ao conectar com a NVIDIA NIM: ${err.message}`
            : 'Erro inesperado ao consultar a Ajuda IA.',
      },
      { status: 504 }
    );
  }
}
