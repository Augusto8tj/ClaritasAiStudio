// /src/app/backtesting/page.tsx
'use client';

import { QuantStrikeSuite } from '@/components/quant-suite/QuantStrikeSuite';

export default function BacktestingPage() {
  return <QuantStrikeSuite initialTab="backtest" />;
}
