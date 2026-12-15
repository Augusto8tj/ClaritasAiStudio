// /src/lib/nvidia-nim.ts
// Cliente server-side para a API NVIDIA NIM (OpenAI-compatible) usada como fallback de IA no Claritas.
// A chave NVIDIA_API_KEY permanece estritamente em process.env no servidor (nunca exposta ao cliente).

export const NVIDIA_NIM_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const DEFAULT_NVIDIA_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';

export type NvidiaChatRole = 'system' | 'user' | 'assistant';

export interface NvidiaChatMessage {
  role: NvidiaChatRole;
  content: string;
}

export interface NvidiaChatOptions {
  messages: NvidiaChatMessage[];
  model?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  enableThinking?: boolean;
  reasoningBudget?: number;
  stream?: boolean;
  timeoutMs?: number;
}

export interface NvidiaChatResult {
  content: string;
  reasoning: string;
  model: string;
  provider: 'nvidia-nim';
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  latencyMs: number;
}

export interface NvidiaStreamChunk {
  reasoningDelta?: string;
  contentDelta?: string;
}

export function getNvidiaApiKey(): string {
  return (process.env.NVIDIA_API_KEY || '').trim();
}

export function getNvidiaModel(override?: string): string {
  return (override || process.env.NVIDIA_NIM_MODEL || DEFAULT_NVIDIA_MODEL).trim();
}

export function isNvidiaFallbackConfigured(): boolean {
  return getNvidiaApiKey().length > 0;
}

/**
 * Normaliza papéis de histórico (ex.: 'model' do Genkit/Gemini -> 'assistant')
 * e descarta mensagens vazias.
 */
export function normalizeChatMessages(
  messages: Array<{ role?: string; content?: string }>
): NvidiaChatMessage[] {
  const result: NvidiaChatMessage[] = [];
  for (const msg of messages) {
    const content = typeof msg?.content === 'string' ? msg.content.trim() : '';
    if (!content) continue;
    const rawRole = String(msg?.role || 'user').toLowerCase();
    const role: NvidiaChatRole =
      rawRole === 'system'
        ? 'system'
        : rawRole === 'assistant' || rawRole === 'model'
        ? 'assistant'
        : 'user';
    result.push({ role, content });
  }
  return result;
}

/**
 * Monta o payload exatamente no formato suportado pela API NVIDIA NIM
 * (incluindo chat_template_kwargs.enable_thinking e reasoning_budget).
 */
export function buildNvidiaRequestBody(options: NvidiaChatOptions): Record<string, unknown> {
  const model = getNvidiaModel(options.model);
  const enableThinking = options.enableThinking ?? true;
  const maxTokens = options.maxTokens ?? 16384;
  const reasoningBudget = options.reasoningBudget ?? (enableThinking ? Math.min(maxTokens, 16384) : 0);

  const body: Record<string, unknown> = {
    model,
    messages: options.messages,
    temperature: options.temperature ?? 1,
    top_p: options.topP ?? 0.95,
    max_tokens: maxTokens,
    stream: Boolean(options.stream),
    chat_template_kwargs: {
      enable_thinking: enableThinking,
    },
  };

  if (enableThinking && reasoningBudget > 0) {
    body.reasoning_budget = reasoningBudget;
  }

  return body;
}

/**
 * Lê um stream SSE da NVIDIA NIM e agrega deltas de `reasoning_content` e `content`.
 */
export async function consumeNvidiaSseStream(
  body: ReadableStream<Uint8Array>,
  onChunk?: (chunk: NvidiaStreamChunk) => void
): Promise<{ content: string; reasoning: string; usage?: NvidiaChatResult['usage'] }> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let content = '';
  let reasoning = '';
  let usage: NvidiaChatResult['usage'];

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith('data:')) return;
    const dataStr = line.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;

    try {
      const parsed = JSON.parse(dataStr);
      if (parsed?.usage) {
        usage = {
          promptTokens: Number(parsed.usage.prompt_tokens) || 0,
          completionTokens: Number(parsed.usage.completion_tokens) || 0,
          totalTokens: Number(parsed.usage.total_tokens) || 0,
        };
      }
      const choice = Array.isArray(parsed?.choices) ? parsed.choices[0] : undefined;
      const delta = choice?.delta;
      if (!delta) return;

      const reasoningDelta =
        typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
          ? delta.reasoning_content
          : undefined;
      const contentDelta =
        typeof delta.content === 'string' && delta.content.length > 0
          ? delta.content
          : undefined;

      if (reasoningDelta) reasoning += reasoningDelta;
      if (contentDelta) content += contentDelta;

      if ((reasoningDelta || contentDelta) && onChunk) {
        onChunk({ reasoningDelta, contentDelta });
      }
    } catch {
      // Ignora linha SSE incompleta ou keep-alive
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }
    if (buffer.trim()) {
      processLine(buffer);
    }
  } finally {
    reader.releaseLock();
  }

  return { content, reasoning, usage };
}

/**
 * Executa uma chamada Chat Completions na API NVIDIA NIM (suporta modo streaming SSE ou direto).
 */
export async function callNvidiaChat(
  options: NvidiaChatOptions,
  onChunk?: (chunk: NvidiaStreamChunk) => void
): Promise<NvidiaChatResult> {
  const apiKey = getNvidiaApiKey();
  if (!apiKey) {
    throw new Error('NVIDIA_API_KEY não configurada no servidor.');
  }

  const startedAt = Date.now();
  const useStream = options.stream ?? true;
  const timeoutMs = options.timeoutMs ?? 45000;
  const payload = buildNvidiaRequestBody({ ...options, stream: useStream });

  const response = await fetch(`${NVIDIA_NIM_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: useStream ? 'text/event-stream' : 'application/json',
    },
    body: JSON.stringify(payload),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(
      `Erro API NVIDIA NIM (HTTP ${response.status}): ${errText.slice(0, 300) || response.statusText}`
    );
  }

  const model = String(payload.model);

  if (useStream && response.body) {
    const streamed = await consumeNvidiaSseStream(response.body, onChunk);
    const cleanedContent = stripThinkingTags(streamed.content).trim();
    if (!cleanedContent && !streamed.reasoning.trim()) {
      throw new Error('Resposta vazia da API NVIDIA NIM.');
    }
    return {
      content: cleanedContent || streamed.reasoning.trim(),
      reasoning: streamed.reasoning.trim(),
      model,
      provider: 'nvidia-nim',
      usage: streamed.usage,
      latencyMs: Date.now() - startedAt,
    };
  }

  const data = await response.json();
  const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
  const rawContent = typeof choice?.message?.content === 'string' ? choice.message.content : '';
  const rawReasoning =
    typeof choice?.message?.reasoning_content === 'string' ? choice.message.reasoning_content : '';
  const cleanedContent = stripThinkingTags(rawContent).trim();

  if (!cleanedContent && !rawReasoning.trim()) {
    throw new Error('Resposta vazia da API NVIDIA NIM.');
  }

  return {
    content: cleanedContent || rawReasoning.trim(),
    reasoning: rawReasoning.trim(),
    model,
    provider: 'nvidia-nim',
    usage: data?.usage
      ? {
          promptTokens: Number(data.usage.prompt_tokens) || 0,
          completionTokens: Number(data.usage.completion_tokens) || 0,
          totalTokens: Number(data.usage.total_tokens) || 0,
        }
      : undefined,
    latencyMs: Date.now() - startedAt,
  };
}

/**
 * Remove blocos <think>...</think> caso algum modelo os inclua no conteúdo final.
 */
export function stripThinkingTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Extrai e faz parse de um objeto ou array JSON a partir de texto retornado por modelos de raciocínio.
 */
export function extractJsonFromLlmText<T = Record<string, unknown>>(rawText: string): T {
  const cleaned = stripThinkingTags(rawText)
    .replace(/```json\s*/gi, '')
    .replace(/```/g, '')
    .trim();

  if (!cleaned) {
    throw new Error('Texto JSON vazio retornado pelo modelo NVIDIA.');
  }

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Tenta localizar o primeiro objeto JSON { ... } ou array [ ... ] balanceado
    const firstObj = cleaned.indexOf('{');
    const lastObj = cleaned.lastIndexOf('}');
    if (firstObj !== -1 && lastObj > firstObj) {
      return JSON.parse(cleaned.slice(firstObj, lastObj + 1)) as T;
    }

    const firstArr = cleaned.indexOf('[');
    const lastArr = cleaned.lastIndexOf(']');
    if (firstArr !== -1 && lastArr > firstArr) {
      return JSON.parse(cleaned.slice(firstArr, lastArr + 1)) as T;
    }

    throw new Error('Não foi possível extrair JSON válido da resposta NVIDIA.');
  }
}

/**
 * Executa verificação rápida de conectividade com a API NVIDIA NIM (server-side).
 */
export async function checkNvidiaNimHealth(): Promise<{
  success: boolean;
  configured: boolean;
  model: string;
  latencyMs?: number;
  error?: string;
}> {
  const model = getNvidiaModel();
  if (!isNvidiaFallbackConfigured()) {
    return {
      success: false,
      configured: false,
      model,
      error: 'NVIDIA_API_KEY não configurada nas variáveis de ambiente do servidor.',
    };
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(`${NVIDIA_NIM_BASE_URL}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${getNvidiaApiKey()}`,
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        success: false,
        configured: true,
        model,
        latencyMs: Date.now() - startedAt,
        error: `HTTP ${response.status}: ${errText.slice(0, 200) || response.statusText}`,
      };
    }

    return {
      success: true,
      configured: true,
      model,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err: unknown) {
    return {
      success: false,
      configured: true,
      model,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Falha de rede ao consultar API NVIDIA NIM.',
    };
  }
}
