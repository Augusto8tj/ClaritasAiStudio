import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_NVIDIA_MODEL,
  buildNvidiaRequestBody,
  consumeNvidiaSseStream,
  extractJsonFromLlmText,
  normalizeChatMessages,
  checkNvidiaNimHealth,
  isNvidiaFallbackConfigured,
} from '../nvidia-nim';

describe('nvidia-nim fallback client', () => {
  const originalKey = process.env.NVIDIA_API_KEY;
  const originalModel = process.env.NVIDIA_NIM_MODEL;

  beforeEach(() => {
    delete process.env.NVIDIA_API_KEY;
    delete process.env.NVIDIA_NIM_MODEL;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.NVIDIA_API_KEY;
    else process.env.NVIDIA_API_KEY = originalKey;

    if (originalModel === undefined) delete process.env.NVIDIA_NIM_MODEL;
    else process.env.NVIDIA_NIM_MODEL = originalModel;
  });

  it('builds NVIDIA NIM payload matching nemotron-3.5-lightning-30b-a3b thinking parameters', () => {
    const body = buildNvidiaRequestBody({
      messages: [{ role: 'user', content: 'Write a limerick about GPU computing.' }],
      stream: true,
    });

    expect(body).toEqual({
      model: DEFAULT_NVIDIA_MODEL,
      messages: [{ role: 'user', content: 'Write a limerick about GPU computing.' }],
      temperature: 1,
      top_p: 0.95,
      max_tokens: 16384,
      stream: true,
      chat_template_kwargs: { enable_thinking: true },
      reasoning_budget: 16384,
    });
  });

  it('consumes SSE stream with both reasoning_content and content deltas', async () => {
    const encoder = new TextEncoder();
    const ssePayload = [
      'data: {"choices":[{"delta":{"reasoning_content":"Thinking..."}}]}\n\n',
      'data: {"choices":[{"delta":{"reasoning_content":" done."}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"{\\"action\\": \\"CALL\\", "}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\"confidence\\": 82}"}}],"usage":{"prompt_tokens":10,"completion_tokens":20,"total_tokens":30}}\n\n',
      'data: [DONE]\n\n',
    ];

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of ssePayload) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    });

    const received: Array<{ reasoningDelta?: string; contentDelta?: string }> = [];
    const result = await consumeNvidiaSseStream(stream, (c) => received.push(c));

    expect(result.reasoning).toBe('Thinking... done.');
    expect(result.content).toBe('{"action": "CALL", "confidence": 82}');
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 20, totalTokens: 30 });
    expect(received.length).toBe(4);
  });

  it('extracts JSON safely from fenced blocks and <think> reasoning tags', () => {
    const raw = `<think>Analyzing RSI and Bollinger Bands</think>\n\`\`\`json\n{"action":"PUT","confidence":77,"recommendedContract":"OPTIONS"}\n\`\`\``;
    const parsed = extractJsonFromLlmText<{ action: string; confidence: number }>(raw);
    expect(parsed.action).toBe('PUT');
    expect(parsed.confidence).toBe(77);
  });

  it('normalizes Genkit model roles to OpenAI assistant roles and drops blanks', () => {
    const normalized = normalizeChatMessages([
      { role: 'system', content: 'Sys' },
      { role: 'user', content: 'Hi' },
      { role: 'model', content: 'Hello!' },
      { role: 'user', content: '   ' },
    ]);
    expect(normalized).toEqual([
      { role: 'system', content: 'Sys' },
      { role: 'user', content: 'Hi' },
      { role: 'assistant', content: 'Hello!' },
    ]);
  });

  it('reports unconfigured cleanly when NVIDIA_API_KEY is absent', async () => {
    expect(isNvidiaFallbackConfigured()).toBe(false);
    const health = await checkNvidiaNimHealth();
    expect(health.success).toBe(false);
    expect(health.configured).toBe(false);
    expect(health.model).toBe(DEFAULT_NVIDIA_MODEL);
  });
});
