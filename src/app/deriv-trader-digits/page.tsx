// /src/app/deriv-trader-digits/page.tsx
'use client';

import React from 'react';
import { DerivApiProviderDigits } from '@/features/trading/hooks/use-deriv-api-digits';
import { DigitsCasinoSuite } from '@/features/trading/components/deriv-trader/DigitsCasinoSuite';

export default function DerivTraderDigitsPage() {
  return (
    <DerivApiProviderDigits>
      <DigitsCasinoSuite />
    </DerivApiProviderDigits>
  );
}
