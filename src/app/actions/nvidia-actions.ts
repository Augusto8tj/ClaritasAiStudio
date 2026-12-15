// /src/app/actions/nvidia-actions.ts
'use server';

import {
  callNvidiaChat,
  checkNvidiaNimHealth,
  isNvidiaFallbackConfigured,
} from '@/lib/nvidia-nim';

export async function checkNvidiaConnection(): Promise<{
  success: boolean;
  configured: boolean;
  model: string;
  latencyMs?: number;
  error?: string;
}> {
  return checkNvidiaNimHealth();
}

export async function testNvidiaFallbackPrompt(
  prompt: string,
  enableThinking = true
): Promise<{
  success: boolean;
  content?: string;
  reasoning?: string;
  model?: string;
  latencyMs?: number;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  error?: string;
}> {
  const cleanedPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  if (!cleanedPrompt) {
    return { success: false, error: 'Informe um prompt para testar a API NVIDIA NIM.' };
  }
  if (cleanedPrompt.length > 4000) {
    return { success: false, error: 'Prompt excede o limite de 4.000 caracteres para teste.' };
  }
  if (!isNvidiaFallbackConfigured()) {
    return {
      success: false,
      error: 'NVIDIA_API_KEY não configurada nas variáveis de ambiente do servidor.',
    };
  }

  try {
    const result = await callNvidiaChat({
      messages: [{ role: 'user', content: cleanedPrompt }],
      temperature: 1,
      topP: 0.95,
      maxTokens: 4096,
      enableThinking,
      reasoningBudget: enableThinking ? 2048 : 0,
      stream: true,
      timeoutMs: 45000,
    });
    return {
      success: true,
      content: result.content,
      reasoning: result.reasoning,
      model: result.model,
      latencyMs: result.latencyMs,
      usage: result.usage,
    };
  } catch (e: any) {
    console.error('[Action Error] testNvidiaFallbackPrompt:', e);
    return {
      success: false,
      error: e?.message || 'Falha ao executar teste na API NVIDIA NIM.',
    };
  }
}
