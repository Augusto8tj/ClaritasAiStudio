// /src/app/api/ajuda-ia/status/route.ts
import { NextResponse } from 'next/server';
import { getNvidiaApiKey } from '@/lib/nvidia-nim';
import { isNvidiaVisionModel, resolveAjudaIaModel } from '@/lib/ajudaIaTypes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const apiKey = getNvidiaApiKey();
  const model = resolveAjudaIaModel();

  return NextResponse.json(
    {
      configured: apiKey.length > 0,
      model,
      supportsVision: isNvidiaVisionModel(model),
    },
    {
      headers: {
        'Cache-Control': 'no-store',
      },
    }
  );
}
