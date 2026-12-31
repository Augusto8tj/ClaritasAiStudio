import { NextRequest, NextResponse } from 'next/server';
import { requireOperatorSession } from '@/server/deriv-digits-auth';
import { getDerivDigitsServerGateway } from '@/server/deriv-digits-gateway';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const auth = requireOperatorSession(request);
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Corpo JSON inválido.' }, { status: 400 });
  }

  const gateway = getDerivDigitsServerGateway();
  const result = gateway.setKillSwitch(body);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  return NextResponse.json(
    { ok: true, policy: result.policy },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
