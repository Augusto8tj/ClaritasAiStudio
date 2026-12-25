// /src/app/api/ajuda-ia/market-snapshot/route.ts
// Endpoint que retorna o pulso ao vivo do mercado da corretora Deriv (Forex, Ouro, Cripto, Sintéticos)
// para exibição e raciocínio contextual na Ajuda IA Claritas.

import { NextRequest, NextResponse } from 'next/server';
import { fetchDerivMarketPulse } from '@/lib/derivMarketSnapshot';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const symbol = searchParams.get('symbol');
  const forceRefresh = searchParams.get('refresh') === '1';

  const pulse = await fetchDerivMarketPulse({
    focusSymbol: symbol,
    forceRefresh,
  });

  return NextResponse.json(pulse, {
    status: pulse.ok ? 200 : 502,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}
