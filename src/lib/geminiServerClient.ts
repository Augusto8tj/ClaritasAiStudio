// /src/lib/geminiServerClient.ts
// Cliente server-side oficial @google/genai para Claritas (Interactions API, TTS e Transcrição).
// A chave GEMINI_API_KEY permanece estritamente no servidor (process.env).

import { GoogleGenAI } from '@google/genai';

let cachedAi: GoogleGenAI | null = null;
let cachedAudioAi: GoogleGenAI | null = null;
let cachedKeySignature = '';

export function getGeminiApiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.GOOGLE_GENAI_API_KEY || '').trim();
}

export function isGeminiConfigured(): boolean {
  return getGeminiApiKey().length > 0;
}

/**
 * Cliente padrão do SDK @google/genai para texto, raciocínio e multimodal (`gemini-helium`).
 */
export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  if (!cachedAi || cachedKeySignature !== apiKey) {
    cachedKeySignature = apiKey;
    cachedAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedAudioAi = null;
  }
  return cachedAi;
}

/**
 * Cliente dedicado em `v1beta` exigido pelos modelos `gemini-3.8-flash-lite-tts`
 * e `gemini-3.5-transcribe`.
 */
export function getGeminiAudioClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  if (!cachedAudioAi || cachedKeySignature !== apiKey) {
    cachedKeySignature = apiKey;
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAudioAi;
}

export const CLARITAS_TTS_VOICES = ['Kore', 'Zephyr', 'Charon', 'Puck', 'Fenrir'] as const;
export type ClaritasTtsVoice = (typeof CLARITAS_TTS_VOICES)[number];

/**
 * Converte Markdown e siglas técnicas do Claritas em português falado natural
 * para síntese de voz (Gemini TTS ou Web Speech API).
 */
export function sanitizeTextForSpeech(rawMarkdown: string, maxChars = 1600): string {
  if (!rawMarkdown) return '';
  let text = rawMarkdown
    // Remove blocos de código completos e mantém só texto limpo
    .replace(/```[\s\S]*?```/g, ' ')
    // Remove sintaxe de links Markdown mantendo o rótulo
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove títulos Markdown, negrito, itálico, crases e marcadores
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[-*•]\s+/gm, '')
    // Normaliza siglas técnicas para pronúncia natural em PT-BR
    .replace(/\bP&L\b/gi, 'lucro e prejuízo')
    .replace(/\bOOS\b/g, 'fora da amostra')
    .replace(/\bHWM\b/g, 'trava de lucro máximo')
    .replace(/\bVR\(4\)|VR4\b/g, 'VR 4')
    .replace(/\bVR\(2\/4\/8\)/g, 'VR 2, 4 e 8')
    .replace(/\bp_adj\b/g, 'p ajustado')
    .replace(/\bOFI\b/g, 'fluxo de ordens O F I')
    .replace(/\bEV\b/g, 'expectativa matemática')
    .replace(/\bWS\b/g, 'WebSocket')
    .replace(/\bBMV\b/g, 'Bolsa Mexicana B M V')
    .replace(/\bDST\b/g, 'horário de verão')
    .replace(/\bbps\b/gi, 'pontos-base')
    .replace(/\bρ1\b/g, 'autocorrelação')
    // Substitui separadores visuais por pausas leves
    .replace(/\s*[·|•→]\s*/g, ', ')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (text.length > maxChars) {
    const sliced = text.slice(0, maxChars);
    const lastPeriod = Math.max(sliced.lastIndexOf('. '), sliced.lastIndexOf('! '), sliced.lastIndexOf('? '));
    text = lastPeriod > maxChars * 0.55 ? sliced.slice(0, lastPeriod + 1) : `${sliced.trim()}...`;
  }
  return text;
}
