// src/ai/flows/financial-chatbot-insights.ts
'use server';

/**
 * @fileOverview O Cérebro Central do Claritas Copilot.
 * Este fluxo de IA age como um orquestrador, utilizando um conjunto de ferramentas
 * para analisar dados financeiros, de trading e responder a perguntas do utilizador.
 */

import { ai } from '@/lib/genkit';
import { z } from 'zod';
import {
  financialChatbotInsightsInputSchema,
  financialChatbotInsightsOutputSchema,
  type FinancialChatbotInsightsInput,
} from '@/lib/types';
import {
  callNvidiaChat,
  isNvidiaFallbackConfigured,
  normalizeChatMessages,
} from '@/lib/nvidia-nim';

// Importa todas as ferramentas disponíveis para a IA.
import {
  getFinancialSummaryTool,
  getFinancialInsightsTool,
  addTransactionTool,
  addGoalTool,
  getBudgetStatusTool,
  getAssetAnalysisTool,
  analyzeMqlCodeTool,
  analyzeOperationsTool,
  getMarketDataTool,
} from '@/ai/tools';

const CHATBOT_SYSTEM_PROMPT = `Você é a Claritas, uma assistente de IA especialista em finanças e trading para o app Claritas Copilot.
- O ID do usuário (userId) é passado automaticamente para as ferramentas que o requerem. Você não precisa incluí-lo nas suas chamadas.
- Use as ferramentas disponíveis para responder a perguntas sobre os dados financeiros do usuário (orçamento, metas, transações), análises de trading (desempenho de operações, análise de ativos, código MQL) ou sobre o mercado financeiro.
- Se nenhuma ferramenta se aplicar, responda usando seu conhecimento geral.
- Se o usuário pedir para adicionar transações ou metas, informe-o de que essa funcionalidade via chat está temporariamente desativada e que ele deve usar os botões na interface.
- Seja sempre prestativa, clara e use o português do Brasil. Ao fornecer dados, formate-os de maneira legível.`;

const prompt = ai.definePrompt({
  name: 'financialChatbotInsightsPrompt',
  input: { schema: financialChatbotInsightsInputSchema },
  output: { schema: financialChatbotInsightsOutputSchema },
  // A IA decide qual ferramenta usar com base na pergunta do usuário.
  tools: [
    // Ferramentas Financeiras
    getFinancialSummaryTool,
    getFinancialInsightsTool,
    addTransactionTool,
    addGoalTool,
    getBudgetStatusTool,
    // Ferramentas de Trading
    getAssetAnalysisTool,
    analyzeMqlCodeTool,
    analyzeOperationsTool,
    getMarketDataTool,
  ],
  system: CHATBOT_SYSTEM_PROMPT,
  prompt: `Histórico da Conversa:
{{#each history}}
- {{role}}: {{content}}
{{/each}}

Nova Pergunta do Usuário: {{{query}}}
`,
});

const financialChatbotInsightsFlow = ai.defineFlow(
  {
    name: 'financialChatbotInsightsFlow',
    inputSchema: financialChatbotInsightsInputSchema.extend({
      userId: z.string().describe("The user's unique ID."),
    }),
    outputSchema: financialChatbotInsightsOutputSchema,
  },
  async (input) => {
    const { userId, ...promptData } = input;

    try {
      const { output } = await prompt(promptData, { context: { userId } });
      if (!output) {
        throw new Error("A IA não conseguiu gerar uma resposta.");
      }
      return output;
    } catch (primaryErr) {
      if (!isNvidiaFallbackConfigured()) {
        throw primaryErr;
      }
      console.warn('[financialChatbotInsights] Gemini falhou, acionando fallback NVIDIA NIM:', primaryErr);
      const messages = normalizeChatMessages([
        { role: 'system', content: CHATBOT_SYSTEM_PROMPT },
        ...(promptData.history || []),
        { role: 'user', content: promptData.query },
      ]);
      const nvidiaRes = await callNvidiaChat({
        messages,
        temperature: 1,
        topP: 0.95,
        maxTokens: 16384,
        enableThinking: true,
        reasoningBudget: 16384,
        stream: true,
      });
      return { response: nvidiaRes.content };
    }
  }
);

export async function financialChatbotInsights(input: FinancialChatbotInsightsInput & { userId: string }) {
  return financialChatbotInsightsFlow(input);
}
