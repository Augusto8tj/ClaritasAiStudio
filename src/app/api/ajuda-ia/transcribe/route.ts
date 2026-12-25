// /src/app/api/ajuda-ia/transcribe/route.ts
// Transcrição de voz do usuário em PT-BR para a Ajuda IA Claritas usando `gemini-3.5-transcribe`.

import { NextRequest, NextResponse } from 'next/server';
import { getGeminiAudioClient } from '@/lib/geminiServerClient';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_AUDIO_BASE64_CHARS = 5_500_000; // ~4 MB
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/wav',
  'audio/mpeg',
  'audio/mp3',
]);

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

  const audioAi = getGeminiAudioClient();
  if (!audioAi) {
    return NextResponse.json(
      {
        error: 'GEMINI_API_KEY não configurada no servidor para transcrição.',
        fallbackRecommended: true,
      },
      { status: 503 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Corpo JSON inválido.' }, { status: 400 });
  }

  const rawBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  const rawMime = typeof body.mimeType === 'string' ? body.mimeType.split(';')[0].trim().toLowerCase() : 'audio/webm';

  if (!rawBase64 || rawBase64.length > MAX_AUDIO_BASE64_CHARS) {
    return NextResponse.json(
      { error: 'Áudio ausente ou excede o limite máximo (~4 MB).' },
      { status: 400 }
    );
  }

  if (!ALLOWED_AUDIO_MIMES.has(rawMime)) {
    return NextResponse.json(
      { error: `Formato de áudio não suportado: ${rawMime}.` },
      { status: 400 }
    );
  }

  // Remove eventual prefixo data:audio/...;base64,
  const cleanBase64 = rawBase64.replace(/^data:audio\/[^;]+;base64,/i, '');

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: cleanBase64,
          mime_type: rawMime,
        },
        {
          type: 'text',
          text: 'Transcreva fielmente este áudio em português do Brasil. O contexto envolve finanças pessoais, mercados da corretora Deriv (Forex, Ouro, Cripto, Sintéticos) e os controles/telas do aplicativo Claritas. Retorne apenas a transcrição limpa.',
        },
      ],
      store: false,
    });

    const text = (interaction.output_text || '').trim();
    if (!text) {
      return NextResponse.json(
        { error: 'Não foi possível identificar fala clara no áudio gravado.' },
        { status: 422 }
      );
    }

    return NextResponse.json(
      { text, provider: 'gemini-3.5-transcribe' },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Falha na transcrição de voz.';
    return NextResponse.json({ error: msg }, { status: 502 });
  }
}
