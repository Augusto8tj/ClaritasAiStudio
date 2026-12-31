import { NextRequest, NextResponse } from 'next/server';
import { requireOperatorSession } from '@/server/deriv-digits-auth';
import { getDerivDigitsServerGateway } from '@/server/deriv-digits-gateway';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = requireOperatorSession(request);
  if (!auth.ok) return auth.response;

  const accountParam = request.nextUrl.searchParams.get('accountType');
  const accountType: 'demo' | 'real' = accountParam === 'real' ? 'real' : 'demo';

  const gateway = getDerivDigitsServerGateway();
  const status = gateway.getStatus(accountType);

  return NextResponse.json(status, { headers: { 'Cache-Control': 'no-store' } });
}
