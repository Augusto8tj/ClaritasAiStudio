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
  const result = await gateway.submitOrderIntent(body);

  return NextResponse.json(result, {
    status: result.httpStatus,
    headers: { 'Cache-Control': 'no-store' },
  });
}
