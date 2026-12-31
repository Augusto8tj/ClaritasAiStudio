import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOperatorSession } from '@/server/deriv-digits-auth';
import { getDerivDigitsServerGateway } from '@/server/deriv-digits-gateway';
import { ALLOWED_DIGITS_SYMBOL_SET } from '@/server/deriv-digits-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const payoutsRequestSchema = z.object({
  symbol: z.string().trim().min(2).max(20),
  durationTicks: z.number().int().min(1).max(10).default(1),
  baseStakeUsd: z.number().finite().min(0.35).max(50).default(1),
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

  const parsed = payoutsRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Parâmetros de payouts inválidos.' },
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
    const payouts = await gateway.fetchServerPayouts(parsed.data);
    return NextResponse.json({ payouts }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Erro ao consultar payouts ao vivo no servidor.' },
      { status: 502 }
    );
  }
}
