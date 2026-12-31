import { NextRequest, NextResponse } from 'next/server';
import {
  authenticateOrClaimOperator,
  getOperatorAuthStatus,
  operatorAuthRequestSchema,
  verifyOperatorBearerToken,
} from '@/server/deriv-digits-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const status = getOperatorAuthStatus();
  const authCheck = verifyOperatorBearerToken(request.headers.get('authorization'));
  return NextResponse.json(
    {
      ...status,
      authenticated: authCheck.valid,
      expiresAtMs: authCheck.payload?.exp ?? null,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Corpo JSON inválido.' }, { status: 400 });
  }

  const parsed = operatorAuthRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Credenciais inválidas.' },
      { status: 400 }
    );
  }

  const result = authenticateOrClaimOperator({
    passcode: parsed.data.passcode,
    mode: parsed.data.mode,
  });

  if (!result.ok || !result.token) {
    return NextResponse.json(
      { error: result.error || 'Falha na autenticação do operador.' },
      { status: result.status }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      token: result.token,
      expiresAtMs: result.expiresAtMs,
      claimed: Boolean(result.claimed),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
