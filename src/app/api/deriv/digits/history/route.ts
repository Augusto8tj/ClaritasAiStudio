import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOperatorSession } from '@/server/deriv-digits-auth';
import { getDerivDigitsServerGateway } from '@/server/deriv-digits-gateway';
import { ALLOWED_DIGITS_SYMBOL_SET } from '@/server/deriv-digits-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const historyRequestSchema = z.object({
  symbol: z.string().trim().min(2).max(20),
  targetCount: z.number().int().min(500).max(25_000).default(10_000),
  accountType: z.enum(['demo', 'real']).default('demo'),
});

export async function POST(request: NextRequest) {
  const auth = requireOperatorSession(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Corpo JSON inválido.' }, { status: 400 });
  }

  const parsed = historyRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Parâmetros de histórico inválidos.' },
      { status: 400 }
    );
  }

  if (!ALLOWED_DIGITS_SYMBOL_SET.has(parsed.data.symbol)) {
    return NextResponse.json(
      { error: `Ativo "${parsed.data.symbol}" não está na lista permitida pelo servidor.` },
      { status: 403 }
    );
  }

  try {
    const gateway = getDerivDigitsServerGateway();
    const data = await gateway.fetchServerHistory(parsed.data);
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Erro ao baixar histórico de ticks no servidor.' },
      { status: 502 }
    );
  }
}
