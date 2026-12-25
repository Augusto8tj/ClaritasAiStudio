// /src/lib/claritasFreeTts.ts
// Motor gratuito de síntese de voz neural em Português do Brasil (PT-BR)
// utilizando vozes neurais Microsoft Edge Read Aloud (Thalita, Francisca e Antonio),
// sem exigir chave de API nem consumir créditos pagos.

import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export type ClaritasFreeNeuralVoiceId =
  | 'pt-BR-ThalitaMultilingualNeural'
  | 'pt-BR-FranciscaNeural'
  | 'pt-BR-AntonioNeural';

export interface ClaritasFreeVoiceSpec {
  id: ClaritasFreeNeuralVoiceId;
  shortLabel: string;
  label: string;
  description: string;
  gender: 'female' | 'male';
}

export const CLARITAS_FREE_NEURAL_VOICES: readonly ClaritasFreeVoiceSpec[] = [
  {
    id: 'pt-BR-ThalitaMultilingualNeural',
    shortLabel: 'Thalita',
    label: 'Thalita · Neural BR (Natural)',
    description: 'Voz feminina brasileira ultra-natural e expressiva (padrão gratuita)',
    gender: 'female',
  },
  {
    id: 'pt-BR-FranciscaNeural',
    shortLabel: 'Francisca',
    label: 'Francisca · Neural BR (Clara)',
    description: 'Voz feminina brasileira clara, calma e articulada',
    gender: 'female',
  },
  {
    id: 'pt-BR-AntonioNeural',
    shortLabel: 'Antonio',
    label: 'Antonio · Neural BR (Masculina)',
    description: 'Voz masculina brasileira firme e analítica',
    gender: 'male',
  },
] as const;

export const DEFAULT_FREE_NEURAL_VOICE: ClaritasFreeNeuralVoiceId =
  'pt-BR-ThalitaMultilingualNeural';

const LEGACY_VOICE_MAP: Record<string, ClaritasFreeNeuralVoiceId> = {
  Kore: 'pt-BR-ThalitaMultilingualNeural',
  Puck: 'pt-BR-ThalitaMultilingualNeural',
  Zephyr: 'pt-BR-FranciscaNeural',
  Charon: 'pt-BR-AntonioNeural',
  Fenrir: 'pt-BR-AntonioNeural',
};

/**
 * Normaliza qualquer identificador de voz solicitado (incluindo nomes legados do Gemini)
 * para uma voz neural PT-BR gratuita validada e suportada pelo endpoint Edge Read Aloud.
 */
export function resolveFreeNeuralVoice(requested?: string): ClaritasFreeNeuralVoiceId {
  if (!requested || typeof requested !== 'string') return DEFAULT_FREE_NEURAL_VOICE;
  const trimmed = requested.trim();
  if (CLARITAS_FREE_NEURAL_VOICES.some((v) => v.id === trimmed)) {
    return trimmed as ClaritasFreeNeuralVoiceId;
  }
  if (trimmed in LEGACY_VOICE_MAP) {
    return LEGACY_VOICE_MAP[trimmed];
  }
  return DEFAULT_FREE_NEURAL_VOICE;
}

/**
 * Converte velocidade numérica (0.75 a 1.50) em string SSML prosody rate (ex.: "+15%").
 */
export function formatEdgeProsodyRate(rate?: number): string {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return '+0%';
  const clamped = Math.min(1.5, Math.max(0.75, rate));
  const pct = Math.round((clamped - 1) * 100);
  return pct >= 0 ? `+${pct}%` : `${pct}%`;
}

/**
 * Remove caracteres XML que poderiam quebrar o envelope SSML do Edge TTS,
 * mantendo a fluidez em português.
 */
export function sanitizeSsmlText(text: string): string {
  return (text || '')
    .replace(/&/g, ' e ')
    .replace(/[<>]/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export interface FreeNeuralTtsResult {
  audioBase64: string;
  mimeType: 'audio/mpeg';
  voice: ClaritasFreeNeuralVoiceId;
  provider: 'edge-neural-ptbr';
  cached: boolean;
  bytes: number;
}

interface CacheEntry {
  result: Omit<FreeNeuralTtsResult, 'cached'>;
  expiresAt: number;
}

const MAX_CACHE_ENTRIES = 28;
const CACHE_TTL_MS = 15 * 60 * 1000;
const audioCache = new Map<string, CacheEntry>();

function getCachedAudio(key: string): FreeNeuralTtsResult | null {
  const entry = audioCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    audioCache.delete(key);
    return null;
  }
  // Atualiza posição LRU
  audioCache.delete(key);
  audioCache.set(key, entry);
  return { ...entry.result, cached: true };
}

function setCachedAudio(key: string, value: Omit<FreeNeuralTtsResult, 'cached'>) {
  if (audioCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey) audioCache.delete(oldestKey);
  }
  audioCache.set(key, {
    result: value,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

/**
 * Sintetiza áudio MP3 24kHz usando voz neural PT-BR gratuita (Microsoft Edge Neural TTS).
 */
export async function synthesizeEdgeNeuralPtBr(params: {
  text: string;
  voice?: string;
  rate?: number;
  timeoutMs?: number;
}): Promise<FreeNeuralTtsResult> {
  const voice = resolveFreeNeuralVoice(params.voice);
  const prosodyRate = formatEdgeProsodyRate(params.rate);
  const safeText = sanitizeSsmlText(params.text);
  if (!safeText) {
    throw new Error('Texto vazio para síntese de voz neural.');
  }

  const cacheKey = `${voice}|${prosodyRate}|${safeText}`;
  const cached = getCachedAudio(cacheKey);
  if (cached) return cached;

  const timeoutMs = params.timeoutMs ?? 12_000;
  const tts = new MsEdgeTTS();

  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const synthPromise = (async (): Promise<Buffer> => {
      await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
      const { audioStream } = tts.toStream(safeText, { rate: prosodyRate });
      const chunks: Buffer[] = [];
      for await (const chunk of audioStream) {
        if (Buffer.isBuffer(chunk)) {
          chunks.push(chunk);
        } else if (chunk instanceof Uint8Array) {
          chunks.push(Buffer.from(chunk));
        }
      }
      return Buffer.concat(chunks);
    })();

    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        try {
          tts.close();
        } catch {
          // ignore
        }
        reject(new Error('Tempo limite excedido ao gerar áudio neural gratuito.'));
      }, timeoutMs);
    });

    const buffer = await Promise.race([synthPromise, timeoutPromise]);
    if (!buffer || buffer.length < 128) {
      throw new Error('Áudio neural retornado vazio pelo servidor.');
    }

    const result: Omit<FreeNeuralTtsResult, 'cached'> = {
      audioBase64: buffer.toString('base64'),
      mimeType: 'audio/mpeg',
      voice,
      provider: 'edge-neural-ptbr',
      bytes: buffer.length,
    };
    setCachedAudio(cacheKey, result);
    return { ...result, cached: false };
  } finally {
    if (timer) clearTimeout(timer);
    try {
      tts.close();
    } catch {
      // ignore
    }
  }
}
