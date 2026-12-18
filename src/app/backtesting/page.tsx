'use client';

import { BacktestingInterface } from "@/components/backtesting/backtesting-interface";
import { DerivApiProviderV2 } from "@/features/trading/hooks/use-deriv-api-v2";
import { ApiStatusIndicatorV2 } from "@/features/trading/components/deriv-trader/ApiStatusIndicatorV2";

export default function BacktestingPage() {
  return (
    <DerivApiProviderV2>
      <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-8 space-y-5 sm:space-y-6">
        <header className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">
              Suíte Quant · Motor Matemático Determinístico · Sem simulação fictícia
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
              Backtesting Estatístico & Pesquisa Quant
            </h1>
            <p className="text-sm text-muted-foreground max-w-2xl">
              Validação estatística sobre velas reais de 1 minuto com correção de multiplicidade de Holm, permutação por dia, confirmação fora da amostra e simulação Monte Carlo de banca.
            </p>
          </div>
          <div className="shrink-0">
            <ApiStatusIndicatorV2 />
          </div>
        </header>

        <BacktestingInterface />
      </div>
    </DerivApiProviderV2>
  );
}
