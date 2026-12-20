// /src/app/api/health/ai/route.ts
import { NextResponse } from 'next/server';
import { checkGeminiConnection, checkOllamaConnection } from '@/app/actions';
import type { OllamaConfig } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      provider?: unknown;
      geminiKey?: unknown;
      ollamaConfig?: unknown;
    };

    if (body.provider === 'gemini') {
      const key = typeof body.geminiKey === 'string' ? body.geminiKey : undefined;
      const result = await checkGeminiConnection(key);
      return NextResponse.json(result);
    }

    if (body.provider === 'ollama') {
      const config =
        body.ollamaConfig && typeof body.ollamaConfig === 'object'
          ? (body.ollamaConfig as Partial<OllamaConfig>)
          : undefined;
      const result = await checkOllamaConnection(config);
      return NextResponse.json(result);
    }

    return NextResponse.json({ success: false, error: 'Provedor inválido.' }, { status: 400 });
  } catch (err) {
    console.error('[API] POST /api/health/ai error:', err);
    return NextResponse.json(
      { success: false, error: 'Erro interno ao verificar saúde da IA.' },
      { status: 500 }
    );
  }
}
