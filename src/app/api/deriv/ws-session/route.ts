// /src/app/api/deriv/ws-session/route.ts
import { NextResponse } from 'next/server';
import { getDerivServerEnvStatus, getDerivWebSocketUrl } from '@/app/actions';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const status = await getDerivServerEnvStatus();
    return NextResponse.json(status);
  } catch (err) {
    console.error('[API] GET /api/deriv/ws-session error:', err);
    return NextResponse.json(
      {
        hasApiKey: false,
        hasDemoToken: false,
        hasRealToken: false,
        hasRealAccountId: false,
        envDemoAccountIdValid: true,
        envRealAccountIdValid: true,
      },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      token?: unknown;
      accountId?: unknown;
      accountType?: unknown;
    };
    const token = typeof body.token === 'string' ? body.token : '';
    const accountId = typeof body.accountId === 'string' ? body.accountId : '';
    const accountType =
      body.accountType === 'demo' || body.accountType === 'real'
        ? body.accountType
        : undefined;

    const result = await getDerivWebSocketUrl(token, accountId, accountType);
    return NextResponse.json(result);
  } catch (err) {
    console.error('[API] POST /api/deriv/ws-session error:', err);
    return NextResponse.json(
      { success: false, error: 'Erro interno ao negociar sessão WebSocket da Deriv.' },
      { status: 500 }
    );
  }
}
