// /src/app/actions.ts
"use server";

import {
  financialChatbotInsights,
} from "@/ai/flows/financial-chatbot-insights";
import type { FinancialChatbotInsightsInput, OllamaConfig } from "@/lib/types";
import WebSocket from 'ws';
import { generateFinancialInsights } from "@/ai/flows/financial-insights-flow";
import { validateOllamaBaseUrl, resolveOllamaBaseUrl, formatOllamaFetchError } from "@/lib/ollama-host-guard";
import {
  callNvidiaChat,
  checkNvidiaNimHealth,
  isNvidiaFallbackConfigured,
  normalizeChatMessages,
} from "@/lib/nvidia-nim";

const NEW_DERIV_APP_ID = "34lwuJiPbEzxjgEdnEhbX";

function resolveDerivServerToken(
  clientToken?: string,
  accountType?: 'demo' | 'real',
  accountId?: string
): string {
  const fromClient = typeof clientToken === 'string' ? clientToken.trim() : '';
  if (fromClient) return fromClient;
  const inferredReal = accountType === 'real' || (accountId ? accountId.toUpperCase().startsWith('CR') : false);
  if (inferredReal) {
    // Em conta REAL, nunca cai silenciosamente para DERIV_DEMO_TOKEN
    return (process.env.DERIV_REAL_TOKEN || process.env.DERIV_API_KEY || '').trim();
  }
  return (process.env.DERIV_DEMO_TOKEN || process.env.DERIV_API_KEY || '').trim();
}

function resolveDerivAccountId(requestedAccountId: string, accountType?: 'demo' | 'real'): string {
  const envDemoId = (process.env.DERIV_DEMO_ACCOUNT_ID || '').trim();
  const envRealId = (process.env.DERIV_REAL_ACCOUNT_ID || '').trim();
  if (accountType === 'real' && envRealId) return envRealId;
  if (accountType === 'demo' && envDemoId) return envDemoId;
  return (requestedAccountId || '').trim();
}

export async function getDerivServerEnvStatus(): Promise<{
  hasApiKey: boolean;
  hasDemoToken: boolean;
  hasRealToken: boolean;
  hasRealAccountId: boolean;
}> {
  return {
    hasApiKey: Boolean((process.env.DERIV_API_KEY || '').trim()),
    hasDemoToken: Boolean((process.env.DERIV_DEMO_TOKEN || '').trim()),
    hasRealToken: Boolean((process.env.DERIV_REAL_TOKEN || '').trim()),
    hasRealAccountId: Boolean((process.env.DERIV_REAL_ACCOUNT_ID || '').trim()),
  };
}

/**
 * Obtém uma URL de WebSocket autenticada via OTP (novo fluxo Options API).
 * Se o token do cliente vier vazio, utiliza automaticamente DERIV_DEMO_TOKEN / DERIV_REAL_TOKEN / DERIV_API_KEY dos Secrets do servidor.
 */
export async function getDerivWebSocketUrl(
  token: string,
  accountId: string,
  accountType?: 'demo' | 'real'
): Promise<{ success: boolean; url?: string; error?: string }> {
  try {
    const effectiveAccountId = resolveDerivAccountId(accountId, accountType);
    const resolvedToken = resolveDerivServerToken(token, accountType, effectiveAccountId);
    if (!resolvedToken || !effectiveAccountId || !/^[A-Za-z0-9_-]{1,64}$/.test(effectiveAccountId)) {
      return { success: false, error: "Token Deriv não configurado (defina DERIV_API_KEY em Secrets ou informe o Token PAT) ou AccountID inválido." };
    }
    const safeAccountId = encodeURIComponent(effectiveAccountId);
    const response = await fetch(`https://api.derivws.com/trading/v1/options/accounts/${safeAccountId}/otp`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resolvedToken}`,
        'Deriv-App-ID': NEW_DERIV_APP_ID,
        'Content-Type': 'application/json'
      },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      let parsedError;
      try {
        parsedError = JSON.parse(errorText);
      } catch (e) {
        console.error("[Action Error] Failed to parse Deriv OTP error response:", e);
        parsedError = { message: errorText };
      }
      return { 
        success: false, 
        error: `Erro API Deriv (HTTP ${response.status}): ${parsedError.message || parsedError.error?.message || 'Falha ao obter OTP'}` 
      };
    }

    const data = await response.json();
    const url = data.data?.url || data.url;
    
    if (!url) {
      return { success: false, error: "Resposta da API não contém a URL do WebSocket." };
    }

    return { success: true, url };
  } catch (e: any) {
    console.error("[Action Error] getDerivWebSocketUrl:", e);
    return { success: false, error: e.message || "Erro de rede ao solicitar OTP." };
  }
}

export async function getChatbotInsightsResponse(data: FinancialChatbotInsightsInput & { userId: string, geminiKey?: string }) {
  try {
    const { geminiKey: _ignoredClientKey, ...flowInput } = data;
    const result = await financialChatbotInsights(flowInput);
    return { success: result.response };
  } catch (e: any) {
    console.error("[Action Error] getChatbotInsightsResponse:", e);
    return { error: e.message || "Desculpe, não consegui processar isso. Por favor, tente novamente." };
  }
}

/**
 * Interface para chamadas ao Ollama Studio Local com timeout e tratamento de erro robusto.
 */
export async function getOllamaResponse(config: OllamaConfig, query: string, history: any[]): Promise<{ success?: string; error?: string; metadata?: any }> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 60000); // 60s timeout

  const fallbackToNvidia = async (primaryError: string): Promise<{ success?: string; error?: string; metadata?: any }> => {
    if (!isNvidiaFallbackConfigured()) {
      return { error: primaryError };
    }
    try {
      console.warn(`[Action Fallback] Ollama indisponível (${primaryError}). Acionando NVIDIA NIM.`);
      const messages = normalizeChatMessages([
        ...(Array.isArray(history) ? history : []),
        { role: 'user', content: query },
      ]);
      const nvidiaRes = await callNvidiaChat({
        messages,
        temperature: typeof config?.temperature === 'number' ? config.temperature : 1,
        topP: 0.95,
        maxTokens: 16384,
        enableThinking: true,
        reasoningBudget: 16384,
        stream: true,
        timeoutMs: 60000,
      });
      return {
        success: nvidiaRes.content,
        metadata: {
          provider: 'nvidia-fallback',
          model: nvidiaRes.model,
          reasoning: nvidiaRes.reasoning,
          total_duration: nvidiaRes.latencyMs * 1e6,
          eval_duration: nvidiaRes.latencyMs * 1e6,
          eval_count: nvidiaRes.usage?.completionTokens || 0,
        },
      };
    } catch (nvidiaErr: any) {
      console.error("[Action Fallback] NVIDIA NIM também falhou:", nvidiaErr);
      return { error: `${primaryError} (Fallback NVIDIA falhou: ${nvidiaErr?.message || 'erro desconhecido'})` };
    }
  };

  try {
    const resolvedBaseUrl = resolveOllamaBaseUrl(config?.baseUrl);
    const guard = validateOllamaBaseUrl(resolvedBaseUrl);
    if (!guard.ok) {
      clearTimeout(timeoutId);
      return await fallbackToNvidia(guard.error || 'URL do Ollama inválida.');
    }
    const url = guard.url + '/api/chat';
    const trimmedKey = config?.apiKey?.trim() || process.env.OLLAMA_API_KEY?.trim() || '';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'ngrok-skip-browser-warning': 'true'
    };
    if (trimmedKey) {
      headers['Authorization'] = trimmedKey.startsWith('Bearer ') ? trimmedKey : `Bearer ${trimmedKey}`;
    }

    const payload = {
      model: config.model,
      messages: [...(Array.isArray(history) ? history : []), { role: 'user', content: query }],
      stream: false,
      keep_alive: config.keepAlive === "-1" ? -1 : config.keepAlive,
      options: {
        temperature: config.temperature
      }
    };

    const response = await fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: controller.signal
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = await response.text();
      return await fallbackToNvidia(`Erro na IA Local (Ollama): ${errorText}`);
    }

    const data = await response.json();
    return { 
      success: data.message?.content || "(Sem resposta do Ollama)",
      metadata: { ...data, provider: 'ollama' }
    };
  } catch (e: any) {
    clearTimeout(timeoutId);
    console.error("[Action Error] getOllamaResponse:", e);
    const isTimeout = e?.name === 'AbortError';
    const msg = isTimeout ? "A IA demorou muito a responder (Timeout)." : "Falha ao conectar com o gateway da IA Local.";
    return await fallbackToNvidia(msg);
  }
}

/**
 * Executa uma bateria institucional de benchmark (Velocidade, QI Financeiro e Contexto)
 */
export async function runOllamaBenchmark(config: OllamaConfig, testType: 'speed' | 'intelligence' | 'context' = 'speed'): Promise<{ success: boolean; error?: string; metrics?: any }> {
    let query = "";
    
    if (testType === 'speed') {
        query = "Explique brevemente a importância do planejamento financeiro em 2 frases.";
    } else if (testType === 'intelligence') {
        query = `Analise a seguinte série de preços para o Volatility 100 Index: [102.5, 101.8, 103.2, 104.5, 103.8, 105.2, 106.1]. 
        Determine a tendência e sugira uma operação. Responda estritamente em JSON: {"decision": "BUY"|"SELL", "confidence": number, "logic": "string"}`;
    } else {
        const longReport = "RELATÓRIO FINANCEIRO ANUAL CLARITAS\n".repeat(200);
        query = `${longReport}\n\nPergunta de Stress: Qual o nome do projeto mencionado no início deste documento? Responda em uma palavra.`;
    }
    
    try {
        const result = await getOllamaResponse(config, query, []);
        
        if (result.error) throw new Error(result.error);
        
        const data = result.metadata;
        const totalDuration = Number(data?.total_duration);
        const evalDuration = Number(data?.eval_duration);
        const evalCount = Number(data?.eval_count);
        
        const evalTimeMs = evalDuration / 1e6;
        const tokensPerSecond = (evalCount && evalTimeMs > 0) ? evalCount / (evalTimeMs / 1000) : 0;

        let score = 0;
        if (testType === 'intelligence') {
            const hasJson = result.success?.includes('{') && result.success?.includes('}');
            score = hasJson ? 100 : 30;
        } else if (testType === 'context') {
            const correctWord = result.success?.toLowerCase().includes('claritas');
            score = correctWord ? 100 : 20;
        }

        return {
            success: true,
            metrics: {
                tokensPerSecond,
                totalTimeMs: totalDuration / 1e6,
                evalTimeMs,
                evalCount,
                model: config.model,
                testType,
                score,
                rawResponse: result.success
            }
        };
    } catch (e: any) {
        console.error("[Action Error] runOllamaBenchmark:", e);
        return { success: false, error: e.message };
    }
}

export async function checkOllamaConnection(config?: Partial<OllamaConfig>): Promise<{ success: boolean; error?: string; modelCount?: number }> {
    const resolvedBaseUrl = resolveOllamaBaseUrl(config?.baseUrl);
    const guard = validateOllamaBaseUrl(resolvedBaseUrl);
    if (!guard.ok) return { success: false, error: guard.error };
    const url = guard.url + '/api/tags';
    try {
        const trimmedKey = config?.apiKey?.trim() || process.env.OLLAMA_API_KEY?.trim() || '';
        const headers: Record<string, string> = {
            'ngrok-skip-browser-warning': 'true'
        };
        if (trimmedKey) {
            headers['Authorization'] = trimmedKey.startsWith('Bearer ') ? trimmedKey : `Bearer ${trimmedKey}`;
        }

        const response = await fetch(url, {
            method: 'GET',
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(12000),
        });

        if (!response.ok) {
            const errBody = await response.text().catch(() => '');
            const hint = response.status === 401 || response.status === 403
                ? ' (Verifique OLLAMA_API_KEY em Secrets ou o Token Secreto informado)'
                : '';
            return { success: false, error: `Gateway respondeu HTTP ${response.status}${hint}${errBody ? `: ${errBody.slice(0, 120)}` : ''}` };
        }
        const data = await response.json();
        return { success: true, modelCount: data.models?.length || 0 };
    } catch (e: unknown) {
        console.error("[Action Error] checkOllamaConnection:", e);
        return { success: false, error: formatOllamaFetchError(e, url) };
    }
}

export async function getOllamaServerEnvStatus(): Promise<{
    hasApiKey: boolean;
    hasBaseUrl: boolean;
    hasAllowedHosts: boolean;
}> {
    return {
        hasApiKey: Boolean((process.env.OLLAMA_API_KEY || '').trim()),
        hasBaseUrl: Boolean((process.env.OLLAMA_BASE_URL || '').trim()),
        hasAllowedHosts: Boolean((process.env.OLLAMA_ALLOWED_HOSTS || '').trim()),
    };
}

export async function fetchOllamaModelsServer(config?: { baseUrl?: string; apiKey?: string }): Promise<{
    success: boolean;
    models: Array<{ name: string; size: number; details: any }>;
    error?: string;
}> {
    const resolvedBaseUrl = resolveOllamaBaseUrl(config?.baseUrl);
    const guard = validateOllamaBaseUrl(resolvedBaseUrl);
    if (!guard.ok) return { success: false, models: [], error: guard.error };
    const url = guard.url + '/api/tags';
    try {
        const trimmedKey = config?.apiKey?.trim() || process.env.OLLAMA_API_KEY?.trim() || '';
        const headers: Record<string, string> = {
            'ngrok-skip-browser-warning': 'true'
        };
        if (trimmedKey) {
            headers['Authorization'] = trimmedKey.startsWith('Bearer ') ? trimmedKey : `Bearer ${trimmedKey}`;
        }

        const response = await fetch(url, {
            method: 'GET',
            headers,
            redirect: 'error',
            signal: AbortSignal.timeout(12000),
        });

        if (!response.ok) {
            const errBody = await response.text().catch(() => '');
            const hint = response.status === 401 || response.status === 403
                ? ' (Verifique OLLAMA_API_KEY em Secrets ou o Token Secreto informado)'
                : '';
            return {
                success: false,
                models: [],
                error: `Falha ao buscar modelos (HTTP ${response.status})${hint}${errBody ? `: ${errBody.slice(0, 120)}` : ''}`,
            };
        }
        const data = await response.json();
        return { success: true, models: Array.isArray(data.models) ? data.models : [] };
    } catch (e: unknown) {
        console.error("[Action Error] fetchOllamaModelsServer:", e);
        return { success: false, models: [], error: formatOllamaFetchError(e, url) };
    }
}

export async function getFinancialInsights(financialData: string, _geminiKey?: string): Promise<{ success?: string[]; error?: any }> {
  try {
    const insights = await generateFinancialInsights(financialData);
    return { success: insights };
  } catch (e: any) {
    console.error("[Action Error] getFinancialInsights:", e);
    return { error: e.message || "Desculpe, não consegui processar isso." };
  }
}

export async function sendFinancialSummaryEmail(userId: string, userEmail: string, summary: { income: number, expenses: number, balance: number }) {
  try {
    const emailSubject = "Seu Resumo Financeiro Semanal - Claritas Copilot";
    const emailBody = `
      Olá,

      Aqui está um resumo da sua situação financeira:

      - Renda Mensal: R$${summary.income.toFixed(2)}
      - Despesas Mensais: R$${summary.expenses.toFixed(2)}
      - Saldo: R$${summary.balance.toFixed(2)}

      Atenciosamente,
      Equipe Claritas Copilot
    `;

    console.log("===================================");
    console.log("SIMULANDO ENVIO DE EMAIL");
    console.log(`Para: ${userEmail}`);
    console.log(`Assunto: ${emailSubject}`);
    console.log("===================================");

    return { success: `Email de teste enviado para o console.` };
  } catch (error) {
    console.error("Falha ao enviar email de resumo:", error);
    return { error: "Não foi possível enviar o email de resumo." };
  }
}

export async function checkGeminiConnection(key?: string): Promise<{ success: boolean; error?: string, models?: any[] }> {
    const apiKey = key?.trim() || process.env.GEMINI_API_KEY || process.env.GOOGLE_GENAI_API_KEY;
    if (!apiKey) {
        return { success: false, error: "Chave de API não configurada." };
    }

    try {
        const response = await fetch('https://generativelanguage.googleapis.com/v1beta/models', {
            headers: { 'x-goog-api-key': apiKey },
            redirect: 'error',
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) {
            const errorBody = await response.json().catch(() => ({}));
            throw new Error(errorBody?.error?.message || `HTTP error! status: ${response.status}`);
        }
        const data = await response.json();
        return { success: true, models: data.models };
    } catch (e: any) {
        console.error("[Health Check] Gemini API error:", e);
        return { success: false, error: e.message || "Ocorreu um erro desconhecido ao contatar a API do Gemini." };
    }
}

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


/**
 * Verifica a conexão com a Deriv usando o novo fluxo OTP.
 */
export async function checkDerivConnection(
    token: string,
    accountId: string,
    accountType?: 'demo' | 'real'
): Promise<{ success: boolean; error?: string, assetCount?: number }> {
    const resolvedToken = resolveDerivServerToken(token, accountType, accountId);
    if (!resolvedToken || !accountId) {
        return { success: false, error: "Token Deriv não fornecido nem encontrado em Secrets (DERIV_API_KEY)." };
    }

    const urlResult = await getDerivWebSocketUrl(resolvedToken, accountId, accountType);
    if (!urlResult.success) {
        return { success: false, error: urlResult.error };
    }

    return new Promise((resolve) => {
        const ws = new WebSocket(urlResult.url!);
        let timeoutId: NodeJS.Timeout;

        const cleanup = () => {
            clearTimeout(timeoutId);
            if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
                ws.close();
            }
        };

        ws.on('open', () => {
            ws.send(JSON.stringify({ active_symbols: 'brief', "req_id": 2 }));
        });

        ws.on('message', (data) => {
            try {
                const response = JSON.parse(data.toString());
                if (response.error) {
                    resolve({ success: false, error: response.error.message });
                    cleanup();
                    return;
                }

                if (response.msg_type === 'active_symbols' && response.req_id === 2) {
                    resolve({ success: true, assetCount: response.active_symbols.length });
                    cleanup();
                }
            } catch (e) {
                console.error("[Health Check] Deriv message parse error:", e);
                resolve({ success: false, error: "Erro ao processar resposta da API." });
                cleanup();
            }
        });

        ws.on('error', (error) => {
            console.error("[Health Check] Deriv WebSocket error:", error);
            resolve({ success: false, error: `Erro de WebSocket: ${error.message}` });
            cleanup();
        });

        ws.on('close', () => {
             resolve({ success: false, error: "A conexão com a API da Deriv foi encerrada durante o teste." });
             cleanup();
        });

        timeoutId = setTimeout(() => {
            resolve({ success: false, error: "Tempo de conexão esgotado." });
            cleanup();
        }, 15000); 
    });
}
