// /src/app/api/ajuda-ia/status/route.ts
import { NextResponse } from 'next/server';
import { getNvidiaApiKey } from '@/lib/nvidia-nim';
import { isGeminiConfigured } from '@/lib/geminiServerClient';
import { isNvidiaVisionModel, resolveAjudaIaModel } from '@/lib/ajudaIaTypes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const geminiReady = isGeminiConfigured();
  const nvidiaReady = getNvidiaApiKey().length > 0;
  const nvidiaModel = resolveAjudaIaModel();

  const configured = geminiReady || nvidiaReady;
  const provider = geminiReady ? 'gemini' : nvidiaReady ? 'nvidia-nim' : 'none';
  const model = geminiReady ? 'gemini-helium' : nvidiaModel;
  const supportsVision = geminiReady ? true : isNvidiaVisionModel(nvidiaModel);

  return NextResponse.json(
    {
      configured,
      model,
      provider,
      supportsVision,
      supportsGeminiAudio: geminiReady,
      supportsFreeNeuralVoice: true,
      supportsLiveMarket: true,
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
