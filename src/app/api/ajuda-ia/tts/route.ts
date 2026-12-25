// /src/app/api/ajuda-ia/tts/route.ts
// Síntese de voz neural natural em PT-BR para a Ajuda IA Claritas:
// 1) Motor padrão 100% GRATUITO: Microsoft Edge Neural PT-BR (Thalita, Francisca, Antonio) via msedge-tts (MP3 24kHz)
// 2) Fallback secundário opcional: Gemini TTS (`gemini-3.8-flash-lite-tts`) caso GEMINI_API_KEY tenha créditos ativos
// 3) Fallback final no cliente: Web Speech API aprimorada com ranking de vozes PT-BR e fatiamento por frases

import { NextRequest, NextResponse } from 'next/server';
import {
  CLARITAS_TTS_VOICES,
  getGeminiAudioClient,
  sanitizeTextForSpeech,
  type ClaritasTtsVoice,
} from '@/lib/geminiServerClient';
import {
  resolveFreeNeuralVoice,
  synthesizeEdgeNeuralPtBr,
} from '@/lib/claritasFreeTts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_INPUT_CHARS = 2400;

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

export async function POST(request: NextRequest) {
  if (!isAllowedOrigin(request)) {
    return NextResponse.json({ error: 'Origem não permitida.' }, { status: 403 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Corpo JSON inválido.' }, { status: 400 });
  }

  const rawText = typeof body.text === 'string' ? body.text.trim() : '';
  if (!rawText) {
    return NextResponse.json({ error: 'Texto obrigatório para síntese de voz.' }, { status: 400 });
  }

  const spokenText = sanitizeTextForSpeech(rawText.slice(0, MAX_INPUT_CHARS), 1400);
  if (!spokenText) {
    return NextResponse.json({ error: 'Nenhum conteúdo falável encontrado.' }, { status: 400 });
  }

  const requestedVoice = typeof body.voice === 'string' ? body.voice.trim() : '';
  const requestedRate =
    typeof body.rate === 'number' && Number.isFinite(body.rate) ? body.rate : 1.0;

  let freeNeuralError = '';

  // 1) Motor principal gratuito: Voz Neural PT-BR (Thalita / Francisca / Antonio)
  try {
    const resolvedVoice = resolveFreeNeuralVoice(requestedVoice);
    const result = await synthesizeEdgeNeuralPtBr({
      text: spokenText,
      voice: resolvedVoice,
      rate: requestedRate,
    });

    return NextResponse.json(
      {
        audioBase64: result.audioBase64,
        mimeType: result.mimeType,
        voice: result.voice,
        provider: result.provider,
        cached: result.cached,
        rateApplied: true,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: unknown) {
    freeNeuralError =
      err instanceof Error ? err.message : 'Falha temporária no motor de voz neural gratuito.';
  }

  // 2) Fallback opcional para Gemini TTS se houver chave configurada
  const audioAi = getGeminiAudioClient();
  if (audioAi) {
    const geminiVoice: ClaritasTtsVoice = (CLARITAS_TTS_VOICES as readonly string[]).includes(
      requestedVoice
    )
      ? (requestedVoice as ClaritasTtsVoice)
      : 'Kore';

    const style =
      typeof body.style === 'string' && body.style.trim()
        ? body.style.trim().slice(0, 120)
        : 'Clara, acolhedora, confiante e objetiva, como uma analista quantitativa brasileira explicando o painel financeiro';

    try {
      const interaction = await audioAi.interactions.create({
        model: 'gemini-3.8-flash-lite-tts',
        input: [
          {
            type: 'text',
            text: spokenText,
            annotations: [
              {
                type: 'speech_metadata',
                style,
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'pt-BR',
              voice: geminiVoice,
            },
          ],
        },
        store: false,
      });

      const audio = interaction.output_audio;
      if (audio?.data) {
        return NextResponse.json(
          {
            audioBase64: audio.data,
            mimeType: audio.mime_type || 'audio/wav',
            voice: geminiVoice,
            provider: 'gemini-3.8-flash-lite-tts',
            rateApplied: false,
          },
          { headers: { 'Cache-Control': 'no-store' } }
        );
      }
    } catch {
      // segue para fallback do navegador abaixo
    }
  }

  return NextResponse.json(
    {
      error: freeNeuralError || 'Serviço de voz neural temporariamente indisponível.',
      fallbackRecommended: true,
    },
    { status: 503 }
  );
}
