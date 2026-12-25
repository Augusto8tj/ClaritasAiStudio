// /src/app/api/ajuda-ia/route.ts
// Backend seguro da Ajuda IA Flutuante e Contextual do Claritas.
// Integra:
//  - Gemini Interactions API (`gemini-helium`, visão nativa + JSON estruturado) e fallback NVIDIA NIM
//  - Telemetria de mercado AO VIVO da corretora Deriv (preços, volatilidade, VR4, status aberto/fechado, rollover NY 17h)
//  - Conhecimento completo de todas as páginas, botões, funções e playbooks de calibração do Claritas

import { NextRequest, NextResponse } from 'next/server';
import { getNvidiaApiKey, NVIDIA_NIM_BASE_URL } from '@/lib/nvidia-nim';
import { getGeminiClient } from '@/lib/geminiServerClient';
import { buildCatalogPromptDigest } from '@/lib/claritasHelpCatalog';
import { fetchDerivMarketPulse, formatMarketPulseForPrompt } from '@/lib/derivMarketSnapshot';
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
const MAX_CONTEXT_JSON_CHARS = 14000;
const MAX_IMAGE_DATA_URL_CHARS = 1_900_000;
const DATA_IMAGE_REGEX = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/i;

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
    for (const [key, list] of ipHits.entries()) {
      if (list.every((ts) => now - ts >= RATE_LIMIT_WINDOW_MS)) ipHits.delete(key);
    }
  }
  return false;
}

function isAllowedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
  if (!host) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function buildSystemPrompt(
  liveContextBlock: string,
  marketPulseBlock: string,
  currentRoute?: string
): string {
  const catalogDigest = buildCatalogPromptDigest(currentRoute);

  return [
    'Você é a **Ajuda IA Claritas**, a copiloto oficial (texto, voz e guia visual na tela) do aplicativo **Claritas** — plataforma integrada de gestão patrimonial pessoal, pesquisa estatística quantitativa e laboratórios Deriv/Forex/Crypto/BMV.',
    '',
    catalogDigest,
    '',
    'DADOS DE MERCADO AO VIVO DA CORRETORA DERIV (use para responder perguntas sobre mercado atual, volatilidade, regimes VR4 e qual laboratório/calibração escolher agora):',
    marketPulseBlock,
    '',
    'CONTEXTO AO VIVO DA TELA ATUAL DO USUÁRIO (botões visíveis, símbolo em foco, parâmetros e alertas):',
    liveContextBlock,
    '',
    'DIRETRIZES OBRIGATÓRIAS DE POSTURA, CALIBRAÇÃO E QUALIDADE:',
    '1. Responda sempre em português do Brasil, de forma objetiva, clara, amigável e prática — pronta tanto para leitura quanto para narração por voz.',
    '2. Você conhece TODOS os botões, chaves, abas e parâmetros de todas as páginas do Claritas. Sempre que o usuário perguntar sobre um botão, função ou como calibrar uma página, dê valores concretos e seguros (ex.: 20.000 velas 1m, 15m+ em Forex/Ouro na Deriv, Modo Cirúrgico v8.2 com Seca OFF, Rollover NY 17h ON, Desarme OOS ON, Stake 1%–2%, Kelly 0.25, HWM 50%).',
    '3. Quando a pergunta envolver condições de mercado, cite os números REAIS do snapshot ao vivo da Deriv acima (preço spot, variação 15m/1h, volatilidade em bps, VR4 e status aberto/fechado ou rollover NY 17h). Se o mercado estiver fechado ou em rollover, avise explicitamente.',
    '4. Mantenha rigor quantitativo e educacional: NUNCA prometa lucro garantido e NUNCA invente rotas, botões ou `alvoId` que não existam no mapa real ou em `visibleTipIds`.',
    '5. Quando a resposta envolver usar botões, calibrar a página atual ou seguir um roteiro em outra página, inclua de 1 a 5 passos práticos em `passosGuiados` (usando SOMENTE rotas reais e `alvoId` reais), preenchendo `titulo`, `descricao`, `dicaCalibracao` (como ajustar o botão/parâmetro) e `acaoEsperada` (o que clicar/verificar).',
    '6. Retorne EXCLUSIVAMENTE UM ÚNICO objeto JSON válido iniciando com `{"resposta":` e terminando com `}`:',
    '{"resposta":"Texto em markdown limpo usando **negrito**, títulos ### e listas com -","passosGuiados":[{"alvoId":"id-real","rotaOuAba":"/rota-real","titulo":"Título curto do passo","descricao":"Explicação clara do elemento.","dicaCalibracao":"Valor ou ajuste recomendado.","acaoEsperada":"Ação sugerida ao usuário."}]}',
    'Se não houver tour visual aplicável, devolva `"passosGuiados": []` dentro do mesmo objeto JSON.',
  ].join('\n');
}

const AJUDA_IA_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    resposta: {
      type: 'string',
      description: 'Resposta clara e didática em português do Brasil usando markdown limpo.',
    },
    passosGuiados: {
      type: 'array',
      description: 'Lista opcional de 0 a 5 passos guiados na tela usando apenas rotas e alvoId reais.',
      items: {
        type: 'object',
        properties: {
          alvoId: { type: 'string' },
          rotaOuAba: { type: 'string' },
          titulo: { type: 'string' },
          descricao: { type: 'string' },
          dicaCalibracao: { type: 'string' },
          acaoEsperada: { type: 'string' },
        },
        required: ['alvoId', 'rotaOuAba', 'titulo', 'descricao'],
      },
    },
  },
  required: ['resposta', 'passosGuiados'],
};

async function queryGeminiHelium(params: {
  systemPrompt: string;
  history: AjudaIaHistoryItem[];
  userText: string;
  imageDataUrl: string | null;
}) {
  const ai = getGeminiClient();
  if (!ai) return null;

  const historyPrefix =
    params.history.length > 0
      ? `HISTÓRICO RECENTE DA CONVERSA:\n${params.history
          .map((h) => `${h.role === 'user' ? 'Usuário' : 'Claritas'}: ${h.content}`)
          .join('\n')}\n\nPERGUNTA ATUAL DO USUÁRIO:\n${params.userText}`
      : params.userText;

  let input: string | Array<Record<string, unknown>> = historyPrefix;
  if (params.imageDataUrl) {
    const m = DATA_IMAGE_REGEX.exec(params.imageDataUrl);
    if (m) {
      const mimeSub = m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase();
      input = [
        {
          type: 'image',
          mime_type: `image/${mimeSub}`,
          data: m[2],
        },
        {
          type: 'text',
          text: historyPrefix,
        },
      ];
    }
  }

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: input as any,
    system_instruction: params.systemPrompt,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: AJUDA_IA_RESPONSE_SCHEMA,
    },
    store: false,
  });

  const rawText = interaction.output_text || '';
  if (!rawText.trim()) {
    throw new Error('O modelo Gemini retornou resposta vazia.');
  }

  return {
    rawContent: rawText,
    model: 'gemini-helium',
    provider: 'gemini' as const,
    supportsVision: true,
  };
}

async function queryNvidiaNim(params: {
  apiKey: string;
  systemPrompt: string;
  history: AjudaIaHistoryItem[];
  userText: string;
  imageDataUrl: string | null;
}) {
  const model = resolveAjudaIaModel();
  const supportsVision = isNvidiaVisionModel(model);
  let visionNotice: string | undefined;

  const userMessageContent: unknown =
    params.imageDataUrl && supportsVision
      ? [
          { type: 'text', text: params.userText },
          { type: 'image_url', image_url: { url: params.imageDataUrl } },
        ]
      : params.userText;

  if (params.imageDataUrl && !supportsVision) {
    visionNotice = `O modelo NVIDIA ativo (${model}) opera somente em modo texto. A análise foi feita usando o contexto ao vivo da sua tela e da corretora.`;
  }

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: unknown }> = [
    { role: 'system', content: params.systemPrompt },
    ...params.history.map((h) => ({ role: h.role, content: h.content })),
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

  if (/nemotron/i.test(model)) {
    payload.chat_template_kwargs = { enable_thinking: false };
  }

  const upstream = await fetch(`${NVIDIA_NIM_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(40_000),
  });

  if (!upstream.ok) {
    const errText = await upstream.text().catch(() => '');
    const err = new Error(
      upstream.status === 401 || upstream.status === 403
        ? 'Chave NVIDIA_API_KEY recusada pela NVIDIA NIM (401/403).'
        : upstream.status === 429
          ? 'Limite de requisições atingido na API NVIDIA NIM (429).'
          : `A API NVIDIA NIM retornou erro HTTP ${upstream.status}. ${errText.slice(0, 180) || upstream.statusText}`
    ) as Error & { statusCode?: number };
    err.statusCode = upstream.status === 429 ? 429 : 502;
    throw err;
  }

  const data = await upstream.json();
  const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
  const rawContent =
    typeof choice?.message?.content === 'string' && choice.message.content.trim()
      ? choice.message.content
      : typeof choice?.message?.reasoning_content === 'string'
        ? choice.message.reasoning_content
        : '';

  return {
    rawContent,
    model,
    provider: 'nvidia-nim' as const,
    supportsVision,
    visionNotice,
  };
}

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: 'Origem da requisição não permitida.' }, { status: 403 });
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

  const geminiClient = getGeminiClient();
  const nvidiaKey = getNvidiaApiKey();
  if (!geminiClient && !nvidiaKey) {
    return NextResponse.json(
      {
        error:
          'Nenhuma chave de IA (GEMINI_API_KEY ou NVIDIA_API_KEY) está configurada nos Secrets do servidor.',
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
    return NextResponse.json(
      { error: 'Digite ou fale uma pergunta, ou clique em Diagnosticar Tela Atual.' },
      { status: 400 }
    );
  }

  // Redação server-side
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

  // Contexto vivo da tela
  let liveContextBlock = 'Sem contexto de tela fornecido.';
  let currentRoute: string | undefined;
  let focusedSymbol: string | undefined;
  if (body.screenContext && typeof body.screenContext === 'object') {
    const ctxObj = body.screenContext as Record<string, unknown>;
    if (typeof ctxObj.route === 'string') currentRoute = ctxObj.route;
    if (typeof ctxObj.focusedSymbol === 'string') focusedSymbol = ctxObj.focusedSymbol;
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

  // Consulta dados ao vivo da corretora Deriv (cache 20s, timeout seguro)
  const marketPulse = await fetchDerivMarketPulse({ focusSymbol: focusedSymbol }).catch(() => null);
  const marketPulseBlock = marketPulse
    ? formatMarketPulseForPrompt(marketPulse)
    : 'Feed ao vivo da Deriv indisponível no momento.';

  const systemPrompt = buildSystemPrompt(liveContextBlock, marketPulseBlock, currentRoute);
  const startedAt = Date.now();

  try {
    let result: {
      rawContent: string;
      model: string;
      provider: 'gemini' | 'nvidia-nim';
      supportsVision: boolean;
      visionNotice?: string;
    } | null = null;

    let geminiError: unknown = null;

    // Prioriza Gemini (gemini-helium) quando GEMINI_API_KEY estiver configurada (visão nativa + JSON schema rigoroso)
    if (geminiClient) {
      try {
        result = await queryGeminiHelium({
          systemPrompt,
          history: sanitizedHistory,
          userText: msgRedaction.sanitized,
          imageDataUrl: validImageDataUrl,
        });
      } catch (err) {
        geminiError = err;
      }
    }

    // Fallback (ou motor principal quando só NVIDIA_API_KEY existir)
    if (!result && nvidiaKey) {
      result = await queryNvidiaNim({
        apiKey: nvidiaKey,
        systemPrompt,
        history: sanitizedHistory,
        userText: msgRedaction.sanitized,
        imageDataUrl: validImageDataUrl,
      });
    }

    if (!result) {
      throw geminiError instanceof Error
        ? geminiError
        : new Error('Não foi possível obter resposta do provedor de IA.');
    }

    const parsed = parseAjudaIaLlmOutput(result.rawContent);

    return NextResponse.json(
      {
        resposta: parsed.resposta,
        passosGuiados: parsed.passosGuiados,
        model: result.model,
        provider: result.provider,
        supportsVision: result.supportsVision,
        visionNotice: result.visionNotice,
        redactedCount: totalRedacted,
        latencyMs: Date.now() - startedAt,
        marketSnapshotUsed: Boolean(marketPulse?.ok && marketPulse.assets.length > 0),
      },
      {
        headers: {
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err: unknown) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    const customStatus = (err as { statusCode?: number })?.statusCode;
    return NextResponse.json(
      {
        error: isTimeout
          ? 'A IA demorou mais que o esperado para responder. Tente novamente em instantes.'
          : err instanceof Error
            ? `Falha ao consultar a Ajuda IA: ${err.message}`
            : 'Erro inesperado ao consultar a Ajuda IA.',
      },
      { status: customStatus || (isTimeout ? 504 : 502) }
    );
  }
}
