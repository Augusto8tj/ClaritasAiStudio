'use server';

import { ai } from '@/lib/genkit';
import { z } from 'zod';
import { FinancialInsightsInputSchema, FinancialInsightsOutputSchema } from '@/ai/flows/financial-insights.types';
import {
  callNvidiaChat,
  extractJsonFromLlmText,
  isNvidiaFallbackConfigured,
} from '@/lib/nvidia-nim';

const insightsPrompt = ai.definePrompt({
  name: 'financialInsightsPrompt',
  input: { schema: FinancialInsightsInputSchema.pick({ financialData: true }) },
  output: { schema: FinancialInsightsOutputSchema },
  system: `Você é um consultor financeiro de IA. Analise os seguintes dados financeiros e forneça 3 sugestões práticas e perspicazes para melhorar o bem-estar financeiro do usuário. Cada sugestão deve ter no máximo duas frases.

Dados Financeiros: {{{financialData}}}`,
});

const financialInsightsFlow = ai.defineFlow({
    name: 'financialInsightsFlow',
    inputSchema: z.object({ financialData: z.string() }),
    outputSchema: FinancialInsightsOutputSchema,
}, async ({ financialData }) => {
    try {
      const { output } = await insightsPrompt({ financialData });
      if (!output) {
          throw new Error("A IA não conseguiu gerar insights.");
      }
      return output;
    } catch (primaryErr) {
      if (!isNvidiaFallbackConfigured()) {
        throw primaryErr;
      }
      console.warn('[financialInsightsFlow] Gemini falhou, acionando fallback NVIDIA NIM:', primaryErr);
      const nvidiaRes = await callNvidiaChat({
        messages: [
          {
            role: 'system',
            content:
              'Você é um consultor financeiro de IA. Responda EXCLUSIVAMENTE em JSON válido no formato {"insights": ["sugestão 1", "sugestão 2", "sugestão 3"]} com exatamente 3 sugestões práticas em português do Brasil (máximo 2 frases cada).',
          },
          { role: 'user', content: `Dados Financeiros:\n${financialData}` },
        ],
        temperature: 0.6,
        topP: 0.95,
        maxTokens: 4096,
        enableThinking: true,
        reasoningBudget: 2048,
        stream: true,
      });
      const parsed = extractJsonFromLlmText<{ insights?: unknown }>(nvidiaRes.content);
      const validated = FinancialInsightsOutputSchema.safeParse(parsed);
      if (validated.success) {
        return validated.data;
      }
      const fallbackLines = nvidiaRes.content
        .split('\n')
        .map((l) => l.replace(/^[-*\d.)\s]+/, '').trim())
        .filter(Boolean)
        .slice(0, 3);
      return {
        insights:
          fallbackLines.length > 0
            ? fallbackLines
            : ['Revise seus maiores gastos do mês e estabeleça limites claros por categoria.'],
      };
    }
});

export async function generateFinancialInsights(financialData: string) {
    const result = await financialInsightsFlow({ financialData });
    return result.insights;
}
