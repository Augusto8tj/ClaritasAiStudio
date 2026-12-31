// /src/components/help/useClaritasVoice.ts
// Hook cliente completo de Voz e Áudio para a Ajuda IA Claritas:
// - Síntese de Voz (TTS): Motor Neural PT-BR Gratuito (Thalita, Francisca, Antonio via /api/ajuda-ia/tts)
//   com fallback automático para Web Speech API aprimorada (ranking de vozes PT-BR + fatiamento por frases)
// - Entrada por Voz (STT): Gravação via MediaRecorder + prévia ao vivo em SpeechRecognition (pt-BR)
// - Nível de microfone real via AudioContext/AnalyserNode (sem animações falsas)
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type ClaritasVoiceOption =
  | 'pt-BR-ThalitaMultilingualNeural'
  | 'pt-BR-FranciscaNeural'
  | 'pt-BR-AntonioNeural'
  | 'browser-local';

export const CLARITAS_VOICE_OPTIONS: Array<{
  id: ClaritasVoiceOption;
  shortLabel: string;
  label: string;
}> = [
  {
    id: 'pt-BR-ThalitaMultilingualNeural',
    shortLabel: 'Thalita',
    label: 'Thalita (Neural BR · Padrão)',
  },
  {
    id: 'pt-BR-FranciscaNeural',
    shortLabel: 'Francisca',
    label: 'Francisca (Neural BR · Clara)',
  },
  {
    id: 'pt-BR-AntonioNeural',
    shortLabel: 'Antonio',
    label: 'Antonio (Neural BR · Masculina)',
  },
  {
    id: 'browser-local',
    shortLabel: 'Navegador',
    label: 'Navegador (Offline)',
  },
];

export const DEFAULT_CLARITAS_VOICE: ClaritasVoiceOption =
  'pt-BR-ThalitaMultilingualNeural';

const LEGACY_STORAGE_VOICE_MAP: Record<string, ClaritasVoiceOption> = {
  Kore: 'pt-BR-ThalitaMultilingualNeural',
  Puck: 'pt-BR-ThalitaMultilingualNeural',
  Zephyr: 'pt-BR-FranciscaNeural',
  Charon: 'pt-BR-AntonioNeural',
  Fenrir: 'pt-BR-AntonioNeural',
};

export function getClaritasVoiceShortLabel(voice: ClaritasVoiceOption): string {
  return CLARITAS_VOICE_OPTIONS.find((v) => v.id === voice)?.shortLabel || 'Thalita';
}

const STORAGE_KEY_AUTO_SPEAK = 'claritas_help_auto_speak_v1';
const STORAGE_KEY_HANDS_FREE = 'claritas_help_hands_free_v1';
const STORAGE_KEY_VOICE = 'claritas_help_voice_v2';
const LEGACY_STORAGE_KEY_VOICE = 'claritas_help_voice_v1';

const DEFAULT_SILENCE_AUTO_SEND_MS = 2000;
const SILENCE_COUNTDOWN_VISIBLE_AFTER_MS = 350;
const MIN_SPEECH_HOLD_MS = 200;

function sanitizeClientSpeech(raw: string, maxChars = 1400): string {
  const cleaned = (raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[-*•]\s+/gm, '')
    .replace(/\bP&L\b/gi, 'lucro e prejuízo')
    .replace(/\bOOS\b/g, 'fora da amostra')
    .replace(/\bHWM\b/g, 'trava de lucro máximo')
    .replace(/\bVR\(4\)|VR4\b/g, 'VR 4')
    .replace(/\bOFI\b/g, 'fluxo de ordens')
    .replace(/\bEV\b/g, 'expectativa matemática')
    .replace(/\bBMV\b/g, 'Bolsa Mexicana B M V')
    .replace(/\s*[·|•→]\s*/g, ', ')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars).trim()}...` : cleaned;
}

/**
 * Divide textos longos em frases de até ~210 caracteres para evitar o corte
 * automático de 15 segundos da Web Speech API no Chrome/Chromium.
 */
function splitIntoSpeechChunks(text: string, maxChunkLen = 210): string[] {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (sentences.length === 0) return text.trim() ? [text.trim()] : [];

  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChunkLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const subParts = sentence.split(/(?<=[,;:])\s+/);
      let subCurrent = '';
      for (const part of subParts) {
        if ((subCurrent ? `${subCurrent} ${part}` : part).length <= maxChunkLen) {
          subCurrent = subCurrent ? `${subCurrent} ${part}` : part;
        } else {
          if (subCurrent) chunks.push(subCurrent);
          subCurrent = part;
        }
      }
      if (subCurrent) chunks.push(subCurrent);
      continue;
    }

    const candidate = current ? `${current} ${sentence}` : sentence;
    if (candidate.length <= maxChunkLen) {
      current = candidate;
    } else {
      if (current) chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/**
 * Seleciona a voz mais natural disponível no navegador em Português do Brasil.
 */
function pickBestBrowserPtBrVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;
  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const lang = (v.lang || '').toLowerCase();
    const name = (v.name || '').toLowerCase();
    let score = 0;

    if (lang === 'pt-br' || lang === 'pt_br') score += 100;
    else if (lang.startsWith('pt')) score += 40;
    else return -1;

    if (/natural|online/.test(name) && /thalita|francisca|antonio|microsoft/.test(name)) score += 90;
    else if (/google\s+portugu/.test(name)) score += 75;
    else if (/luciana|fernanda|felipe|maria|leticia|raquel/.test(name)) score += 55;
    else if (/enhanced|premium|neural/.test(name)) score += 50;

    if (v.localService === false) score += 10;
    return score;
  };

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const v of voices) {
    const s = scoreVoice(v);
    if (s > bestScore) {
      bestScore = s;
      best = v;
    }
  }
  return best;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Falha ao ler áudio gravado.'));
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.readAsDataURL(blob);
  });
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [alt: number]: { transcript: string };
    };
  };
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export interface ClaritasSpeakOptions {
  onEnded?: () => void;
}

export interface ClaritasRecordingOptions {
  /** Tempo de silêncio após a fala para enviar automaticamente (ms). Padrão: 2000ms. Use 0 para desativar. */
  autoStopOnSilenceMs?: number;
  /** Disparado quando a gravação encerra sem fala compreensível (útil no modo sem mãos). */
  onEmpty?: () => void;
}

export function useClaritasVoice(options?: { preferGeminiAudio?: boolean }) {
  const preferGeminiAudio = options?.preferGeminiAudio !== false;

  const [autoSpeak, setAutoSpeakState] = useState(false);
  const [handsFreeMode, setHandsFreeModeState] = useState(false);
  const [selectedVoice, setSelectedVoiceState] = useState<ClaritasVoiceOption>(
    DEFAULT_CLARITAS_VOICE
  );
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);

  // Estado TTS
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [isGeneratingAudio, setIsGeneratingAudio] = useState(false);
  const [audioProviderUsed, setAudioProviderUsed] = useState<
    'free-neural' | 'gemini' | 'browser' | null
  >(null);

  // Estado STT (Microfone + Detecção de Silêncio 2s)
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [hasDetectedSpeech, setHasDetectedSpeech] = useState(false);
  const [silenceCountdownMs, setSilenceCountdownMs] = useState<number | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  // Refs de mídia TTS
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const browserVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const speakTokenRef = useRef<number>(0);

  // Refs de mídia STT + VAD
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafLevelRef = useRef<number | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const silenceWatchdogRef = useRef<number | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const cancelledRecRef = useRef(false);
  const isRecordingRef = useRef(false);
  const liveTranscriptRef = useRef('');
  const hasSpokenRef = useRef(false);
  const speechStartAtRef = useRef(0);
  const lastSpeechAtRef = useRef(0);
  const noiseFloorRef = useRef(0.008);
  const autoStopTriggeredRef = useRef(false);
  const onTranscribedCallbackRef = useRef<((text: string) => void) | null>(null);
  const onEmptyCallbackRef = useRef<(() => void) | null>(null);

  // Carrega preferências salvas e pré-carrega vozes do navegador para o fallback
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const savedAuto = window.localStorage.getItem(STORAGE_KEY_AUTO_SPEAK);
      if (savedAuto === '1') setAutoSpeakState(true);

      const savedHandsFree = window.localStorage.getItem(STORAGE_KEY_HANDS_FREE);
      if (savedHandsFree === '1') setHandsFreeModeState(true);

      const savedV2 = window.localStorage.getItem(STORAGE_KEY_VOICE);
      if (savedV2 && CLARITAS_VOICE_OPTIONS.some((v) => v.id === savedV2)) {
        setSelectedVoiceState(savedV2 as ClaritasVoiceOption);
      } else {
        const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY_VOICE);
        if (legacy && legacy in LEGACY_STORAGE_VOICE_MAP) {
          const migrated = LEGACY_STORAGE_VOICE_MAP[legacy];
          setSelectedVoiceState(migrated);
          window.localStorage.setItem(STORAGE_KEY_VOICE, migrated);
        }
      }
    } catch {
      // ignore
    }

    if ('speechSynthesis' in window) {
      const loadVoices = () => {
        try {
          browserVoicesRef.current = window.speechSynthesis.getVoices() || [];
        } catch {
          // ignore
        }
      };
      loadVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
      };
    }
  }, []);

  const setAutoSpeak = useCallback((next: boolean) => {
    setAutoSpeakState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY_AUTO_SPEAK, next ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const setHandsFreeMode = useCallback((next: boolean) => {
    setHandsFreeModeState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY_HANDS_FREE, next ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const setSelectedVoice = useCallback((v: ClaritasVoiceOption) => {
    setSelectedVoiceState(v);
    try {
      window.localStorage.setItem(STORAGE_KEY_VOICE, v);
    } catch {
      // ignore
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioElRef.current) {
      const el = audioElRef.current;
      audioElRef.current = null;
      // Remove handlers ANTES de limpar src para evitar disparo indevido de onerror (voz duplicada)
      el.onended = null;
      el.onerror = null;
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // ignore
      }
    }
    if (audioObjectUrlRef.current) {
      URL.revokeObjectURL(audioObjectUrlRef.current);
      audioObjectUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setIsGeneratingAudio(false);
    setSpeakingId(null);
  }, []);

  const speakWithBrowserFallback = useCallback(
    (plainText: string, id: string, rate: number, onEnded?: () => void) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setVoiceError('Seu navegador não oferece suporte à síntese de voz.');
        setSpeakingId(null);
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const token = ++speakTokenRef.current;
        const availableVoices =
          browserVoicesRef.current.length > 0
            ? browserVoicesRef.current
            : window.speechSynthesis.getVoices() || [];
        const ptVoice = pickBestBrowserPtBrVoice(availableVoices);
        const chunks = splitIntoSpeechChunks(plainText, 210);
        if (chunks.length === 0) {
          setSpeakingId(null);
          return;
        }

        setAudioProviderUsed('browser');
        setSpeakingId(id);

        const speakChunkAt = (index: number) => {
          if (speakTokenRef.current !== token) return;
          if (index >= chunks.length) {
            setSpeakingId((curr) => (curr === id ? null : curr));
            onEnded?.();
            return;
          }
          const utterance = new SpeechSynthesisUtterance(chunks[index]);
          utterance.lang = 'pt-BR';
          utterance.rate = rate;
          if (ptVoice) utterance.voice = ptVoice;
          utterance.onend = () => {
            if (speakTokenRef.current === token) {
              speakChunkAt(index + 1);
            }
          };
          utterance.onerror = (ev) => {
            if (speakTokenRef.current === token) {
              setSpeakingId((curr) => (curr === id ? null : curr));
              const errType = (ev as unknown as { error?: string })?.error;
              if (errType !== 'interrupted' && errType !== 'canceled') {
                onEnded?.();
              }
            }
          };
          window.speechSynthesis.speak(utterance);
        };

        speakChunkAt(0);
      } catch {
        setVoiceError('Não foi possível reproduzir o áudio neste navegador.');
        setSpeakingId(null);
      }
    },
    []
  );

  const speak = useCallback(
    async (
      rawText: string,
      id: string,
      overrideRate?: number,
      overrideVoice?: ClaritasVoiceOption,
      speakOptions?: ClaritasSpeakOptions
    ) => {
      if (!rawText || !rawText.trim()) return;
      // Toggle: clicar novamente no mesmo item interrompe a fala
      if (speakingId === id || isGeneratingAudio) {
        const wasSame = speakingId === id;
        stopSpeaking();
        if (wasSame) return;
      }

      setVoiceError(null);
      const rate = overrideRate ?? playbackRate;
      const voiceChoice = overrideVoice ?? selectedVoice;
      const plain = sanitizeClientSpeech(rawText);
      if (!plain) return;

      // Motor Neural PT-BR Gratuito (servidor /api/ajuda-ia/tts) sempre ativo, salvo escolha explícita offline
      if (voiceChoice !== 'browser-local') {
        const token = ++speakTokenRef.current;
        const controller = new AbortController();
        ttsAbortRef.current = controller;
        setIsGeneratingAudio(true);
        setSpeakingId(id);

        try {
          const res = await fetch('/api/ajuda-ia/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: plain,
              voice: voiceChoice,
              rate,
            }),
            signal: controller.signal,
          });

          if (speakTokenRef.current !== token) {
            setIsGeneratingAudio(false);
            return;
          }

          if (res.ok) {
            const data = (await res.json()) as {
              audioBase64?: string;
              mimeType?: string;
              provider?: string;
              rateApplied?: boolean;
            };

            if (speakTokenRef.current !== token) {
              setIsGeneratingAudio(false);
              return;
            }

            if (data.audioBase64) {
              const binaryStr = window.atob(data.audioBase64);
              const bytes = new Uint8Array(binaryStr.length);
              for (let i = 0; i < binaryStr.length; i += 1) {
                bytes[i] = binaryStr.charCodeAt(i);
              }
              const blob = new Blob([bytes], { type: data.mimeType || 'audio/mpeg' });
              const url = URL.createObjectURL(blob);
              audioObjectUrlRef.current = url;

              const audio = new Audio(url);
              // Se o motor neural já aplicou prosódia de velocidade no servidor, preserva o timbre natural em 1.0x
              audio.playbackRate = data.rateApplied ? 1.0 : rate;
              audioElRef.current = audio;

              let finishedNormally = false;

              audio.onended = () => {
                if (finishedNormally || speakTokenRef.current !== token) return;
                finishedNormally = true;
                audio.onended = null;
                audio.onerror = null;
                stopSpeaking();
                speakOptions?.onEnded?.();
              };

              audio.onerror = () => {
                if (finishedNormally || speakTokenRef.current !== token) return;
                // Se o áudio já chegou praticamente ao final, considera concluído sem disparar voz de backup
                if (
                  Number.isFinite(audio.duration) &&
                  audio.duration > 0 &&
                  audio.currentTime >= audio.duration - 0.25
                ) {
                  finishedNormally = true;
                  audio.onended = null;
                  audio.onerror = null;
                  stopSpeaking();
                  speakOptions?.onEnded?.();
                  return;
                }
                audio.onended = null;
                audio.onerror = null;
                stopSpeaking();
                speakWithBrowserFallback(plain, id, rate, speakOptions?.onEnded);
              };

              setIsGeneratingAudio(false);
              setAudioProviderUsed(
                data.provider === 'edge-neural-ptbr' ? 'free-neural' : 'gemini'
              );
              await audio.play();
              return;
            }
          }
        } catch (err) {
          if ((err as Error)?.name === 'AbortError' || speakTokenRef.current !== token) {
            setIsGeneratingAudio(false);
            return;
          }
          // Se falhou ao iniciar reprodução, limpa handlers antes de cair para voz do navegador
          if (audioElRef.current) {
            audioElRef.current.onended = null;
            audioElRef.current.onerror = null;
            audioElRef.current = null;
          }
          if (audioObjectUrlRef.current) {
            URL.revokeObjectURL(audioObjectUrlRef.current);
            audioObjectUrlRef.current = null;
          }
        } finally {
          setIsGeneratingAudio(false);
          if (ttsAbortRef.current === controller) {
            ttsAbortRef.current = null;
          }
        }

        if (speakTokenRef.current !== token) {
          return;
        }
      }

      // Fallback confiável em pt-BR no navegador (com ranking de vozes e fatiamento por frases)
      speakWithBrowserFallback(plain, id, rate, speakOptions?.onEnded);
    },
    [
      isGeneratingAudio,
      playbackRate,
      selectedVoice,
      speakWithBrowserFallback,
      speakingId,
      stopSpeaking,
    ]
  );

  // Limpeza completa da captura de microfone e watchdog de silêncio
  const cleanupRecordingResources = useCallback(() => {
    if (rafLevelRef.current !== null) {
      window.cancelAnimationFrame(rafLevelRef.current);
      rafLevelRef.current = null;
    }
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (silenceWatchdogRef.current !== null) {
      window.clearInterval(silenceWatchdogRef.current);
      silenceWatchdogRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.abort();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    isRecordingRef.current = false;
    hasSpokenRef.current = false;
    speechStartAtRef.current = 0;
    lastSpeechAtRef.current = 0;
    autoStopTriggeredRef.current = false;
    setMicLevel(0);
    setRecordingSeconds(0);
    setHasDetectedSpeech(false);
    setSilenceCountdownMs(null);
  }, []);

  const stopRecording = useCallback(() => {
    if (!isRecordingRef.current) return;
    cancelledRecRef.current = false;
    if (silenceWatchdogRef.current !== null) {
      window.clearInterval(silenceWatchdogRef.current);
      silenceWatchdogRef.current = null;
    }
    setSilenceCountdownMs(null);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
    } else if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        cleanupRecordingResources();
        setIsRecording(false);
      }
    } else {
      cleanupRecordingResources();
      setIsRecording(false);
    }
  }, [cleanupRecordingResources]);

  const startRecording = useCallback(
    async (
      onTranscribed: (text: string) => void,
      recOptions?: ClaritasRecordingOptions
    ) => {
      if (isRecordingRef.current || isTranscribing) return;
      stopSpeaking();
      setVoiceError(null);
      setInterimTranscript('');
      setHasDetectedSpeech(false);
      setSilenceCountdownMs(null);
      liveTranscriptRef.current = '';
      cancelledRecRef.current = false;
      hasSpokenRef.current = false;
      speechStartAtRef.current = 0;
      lastSpeechAtRef.current = 0;
      noiseFloorRef.current = 0.008;
      autoStopTriggeredRef.current = false;
      onTranscribedCallbackRef.current = onTranscribed;
      onEmptyCallbackRef.current = recOptions?.onEmpty ?? null;

      const silenceLimitMs =
        typeof recOptions?.autoStopOnSilenceMs === 'number'
          ? recOptions.autoStopOnSilenceMs
          : DEFAULT_SILENCE_AUTO_SEND_MS;

      const startSilenceWatchdog = () => {
        if (silenceLimitMs <= 0) return;
        if (silenceWatchdogRef.current !== null) {
          window.clearInterval(silenceWatchdogRef.current);
        }
        silenceWatchdogRef.current = window.setInterval(() => {
          if (!isRecordingRef.current || cancelledRecRef.current) return;
          if (!hasSpokenRef.current || lastSpeechAtRef.current <= 0) {
            setSilenceCountdownMs(null);
            return;
          }
          const silentFor = performance.now() - lastSpeechAtRef.current;
          if (silentFor >= silenceLimitMs) {
            if (!autoStopTriggeredRef.current) {
              autoStopTriggeredRef.current = true;
              setSilenceCountdownMs(0);
              stopRecording();
            }
          } else if (silentFor >= SILENCE_COUNTDOWN_VISIBLE_AFTER_MS) {
            setSilenceCountdownMs(Math.max(0, Math.round(silenceLimitMs - silentFor)));
          } else {
            setSilenceCountdownMs(null);
          }
        }, 100);
      };

      // 1. Tenta SpeechRecognition em paralelo para prévia ao vivo em PT-BR (e fallback offline gratuito)
      const SpeechRecCtor =
        typeof window !== 'undefined'
          ? ((window as unknown as Record<string, unknown>).SpeechRecognition ||
              (window as unknown as Record<string, unknown>).webkitSpeechRecognition)
          : null;

      const startBrowserRecognition = (asPrimary: boolean) => {
        if (typeof SpeechRecCtor !== 'function') return false;
        try {
          const rec = new (SpeechRecCtor as new () => BrowserSpeechRecognition)();
          rec.lang = 'pt-BR';
          rec.continuous = true;
          rec.interimResults = true;
          let finalAccum = '';
          rec.onresult = (ev) => {
            let interim = '';
            for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
              const phrase = ev.results[i][0]?.transcript || '';
              if (ev.results[i].isFinal) {
                finalAccum += `${phrase} `;
              } else {
                interim += phrase;
              }
            }
            const combined = `${finalAccum}${interim}`.trim();
            if (combined && combined !== liveTranscriptRef.current) {
              hasSpokenRef.current = true;
              lastSpeechAtRef.current = performance.now();
              setHasDetectedSpeech(true);
            }
            liveTranscriptRef.current = combined;
            setInterimTranscript(combined);
          };
          rec.onerror = (ev) => {
            if (asPrimary && ev.error && ev.error !== 'no-speech' && ev.error !== 'aborted') {
              setVoiceError(`Microfone: ${ev.error}. Verifique a permissão de áudio do navegador.`);
            }
          };
          rec.onend = () => {
            if (asPrimary && !cancelledRecRef.current) {
              const text = liveTranscriptRef.current.trim();
              setIsRecording(false);
              cleanupRecordingResources();
              if (text) {
                onTranscribedCallbackRef.current?.(text);
              } else {
                onEmptyCallbackRef.current?.();
              }
            }
          };
          speechRecRef.current = rec;
          rec.start();
          return true;
        } catch {
          return false;
        }
      };

      // 2. Tenta MediaRecorder + Transcrição (com fallback automático para legenda local)
      const canMediaRecord =
        typeof navigator !== 'undefined' &&
        Boolean(navigator.mediaDevices?.getUserMedia) &&
        typeof MediaRecorder !== 'undefined';

      if (canMediaRecord && preferGeminiAudio) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          mediaStreamRef.current = stream;

          // Medidor real de nível de voz + detector de atividade vocal (VAD) para pausa de 2s
          try {
            const ctx = new AudioContext();
            audioCtxRef.current = ctx;
            const source = ctx.createMediaStreamSource(stream);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            source.connect(analyser);
            const dataArray = new Uint8Array(analyser.frequencyBinCount);
            const tickLevel = () => {
              if (!audioCtxRef.current) return;
              analyser.getByteTimeDomainData(dataArray);
              let sumSq = 0;
              for (let i = 0; i < dataArray.length; i += 1) {
                const v = (dataArray[i] - 128) / 128;
                sumSq += v * v;
              }
              const rms = Math.sqrt(sumSq / dataArray.length);
              setMicLevel(Math.min(1, rms * 4.2));

              // Calibra piso de ruído ambiente antes do início da fala
              if (!hasSpokenRef.current && rms < 0.035) {
                noiseFloorRef.current = noiseFloorRef.current * 0.94 + rms * 0.06;
              }
              const speechThreshold = Math.min(
                0.085,
                Math.max(0.022, noiseFloorRef.current * 2.4)
              );
              const now = performance.now();
              if (rms >= speechThreshold) {
                if (speechStartAtRef.current === 0) {
                  speechStartAtRef.current = now;
                }
                if (
                  hasSpokenRef.current ||
                  now - speechStartAtRef.current >= MIN_SPEECH_HOLD_MS ||
                  rms >= speechThreshold * 1.85
                ) {
                  if (!hasSpokenRef.current) {
                    hasSpokenRef.current = true;
                    setHasDetectedSpeech(true);
                  }
                  lastSpeechAtRef.current = now;
                }
              } else if (!hasSpokenRef.current) {
                speechStartAtRef.current = 0;
              }

              rafLevelRef.current = window.requestAnimationFrame(tickLevel);
            };
            tickLevel();
          } catch {
            // sem medidor visual, gravação segue normal com SpeechRecognition
          }

          const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : MediaRecorder.isTypeSupported('audio/webm')
              ? 'audio/webm'
              : MediaRecorder.isTypeSupported('audio/mp4')
                ? 'audio/mp4'
                : '';

          const recorder = mimeType
            ? new MediaRecorder(stream, { mimeType })
            : new MediaRecorder(stream);

          audioChunksRef.current = [];
          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              audioChunksRef.current.push(ev.data);
            }
          };

          recorder.onstop = async () => {
            const wasCancelled = cancelledRecRef.current;
            const fallbackTranscript = liveTranscriptRef.current.trim();
            const chunks = [...audioChunksRef.current];
            const finalMime = recorder.mimeType || mimeType || 'audio/webm';
            cleanupRecordingResources();
            setIsRecording(false);

            if (wasCancelled || chunks.length === 0) {
              if (!wasCancelled) onEmptyCallbackRef.current?.();
              return;
            }

            setIsTranscribing(true);
            try {
              const blob = new Blob(chunks, { type: finalMime });
              const base64 = await blobToBase64(blob);
              const res = await fetch('/api/ajuda-ia/transcribe', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  audioBase64: base64,
                  mimeType: finalMime.split(';')[0],
                }),
              });
              if (res.ok) {
                const data = (await res.json()) as { text?: string };
                if (data.text && data.text.trim()) {
                  onTranscribedCallbackRef.current?.(data.text.trim());
                  return;
                }
              }
              if (fallbackTranscript) {
                onTranscribedCallbackRef.current?.(fallbackTranscript);
              } else if (onEmptyCallbackRef.current) {
                onEmptyCallbackRef.current();
              } else {
                setVoiceError(
                  'Não foi possível entender o áudio. Fale mais perto do microfone e tente novamente.'
                );
              }
            } catch {
              if (fallbackTranscript) {
                onTranscribedCallbackRef.current?.(fallbackTranscript);
              } else if (onEmptyCallbackRef.current) {
                onEmptyCallbackRef.current();
              } else {
                setVoiceError('Falha ao transcrever o áudio gravado.');
              }
            } finally {
              setIsTranscribing(false);
              setInterimTranscript('');
            }
          };

          mediaRecorderRef.current = recorder;
          recorder.start(250);
          isRecordingRef.current = true;
          setIsRecording(true);
          setRecordingSeconds(0);
          recTimerRef.current = window.setInterval(() => {
            setRecordingSeconds((s) => s + 1);
          }, 1000);
          startSilenceWatchdog();

          // Também ativa reconhecimento leve para mostrar legenda instantânea e reforçar detecção de fala
          startBrowserRecognition(false);
          return;
        } catch (err) {
          cleanupRecordingResources();
          const msg =
            err instanceof Error && /denied|permission/i.test(err.message)
              ? 'Permissão de microfone negada. Libere o microfone nas configurações do navegador.'
              : null;
          if (msg) {
            setVoiceError(msg);
            return;
          }
          // tenta fallback puro SpeechRecognition abaixo
        }
      }

      // Fallback puro via Web SpeechRecognition
      const started = startBrowserRecognition(true);
      if (started) {
        isRecordingRef.current = true;
        setIsRecording(true);
        setRecordingSeconds(0);
        recTimerRef.current = window.setInterval(() => {
          setRecordingSeconds((s) => s + 1);
        }, 1000);
        startSilenceWatchdog();
      } else {
        setVoiceError('Seu navegador não suporta gravação de voz ou reconhecimento de fala.');
      }
    },
    [cleanupRecordingResources, isTranscribing, preferGeminiAudio, stopRecording, stopSpeaking]
  );

  const cancelRecording = useCallback(() => {
    cancelledRecRef.current = true;
    setInterimTranscript('');
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
      mediaRecorderRef.current = null;
    }
    cleanupRecordingResources();
    setIsRecording(false);
    setIsTranscribing(false);
  }, [cleanupRecordingResources]);

  // Limpa tudo ao desmontar
  useEffect(() => {
    return () => {
      stopSpeaking();
      cleanupRecordingResources();
    };
  }, [stopSpeaking, cleanupRecordingResources]);

  return {
    autoSpeak,
    setAutoSpeak,
    handsFreeMode,
    setHandsFreeMode,
    selectedVoice,
    setSelectedVoice,
    playbackRate,
    setPlaybackRate,
    speakingId,
    isGeneratingAudio,
    audioProviderUsed,
    speak,
    stopSpeaking,
    isRecording,
    isTranscribing,
    recordingSeconds,
    micLevel,
    interimTranscript,
    hasDetectedSpeech,
    silenceCountdownMs,
    voiceError,
    setVoiceError,
    startRecording,
    stopRecording,
    cancelRecording,
  };
}
