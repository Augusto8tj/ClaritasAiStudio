// /src/features/trading/components/apex-hft/apex-execution-diagnostics.tsx
'use client';

import React, { useMemo } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ApexExecutionMetrics, ApexPayoutQuote } from '@/features/trading/hooks/use-apex-hft-desk';
import type { ApexVetoCode } from '@/features/trading/services/apex-hft-engine';
import { cn } from '@/lib/utils';

interface ApexExecutionDiagnosticsProps {
  symbol: string;
  payoutQuote: ApexPayoutQuote | null;
  effectivePayoutPct: number;
  isProbingPayout: boolean;
  isConnected: boolean;
  onProbePayout: () => void;
  executionMetrics: ApexExecutionMetrics;
  effectiveLatencyDragPct?: number;
  empiricalDragExtraPct?: number;
  empiricalDragActive?: boolean;
  maxCorrelationWithOpen: number;
  correlatedWithSymbol: string | null;
  correlationGuardEnabled: boolean;
  vetoCounts: Partial<Record<ApexVetoCode, number>>;
}

const VETO_LABELS: Record<Exclude<ApexVetoCode, 'NONE'>, string> = {
  WARMUP: 'Aquecimento (<30t)',
  RISK_LIMIT: 'Limite de Risco',
  HWM_LOCKED: 'Trava HWM',
  VOL_SHOCK: 'Choque Vol-of-Vol',
  VOL_COMPRESSED: 'Volatilidade Comprimida',
  HIGH_ENTROPY: 'Entropia Alta (Ruído)',
  LOW_PAYOUT: 'Payout Real Baixo (<65%)',
  REGIME_NOISE: 'Ruído Aleatório',
  REGIME_EDGE: 'Borda VR4 Marginal',
  STRATEGY_DISABLED: 'Estratégia Desligada',
  OVERSTRETCH: 'Esticamento Tardio',
  OFI_WEAK: 'Fluxo OFI Fraco',
  NO_EXHAUSTION: 'Sem Exaustão',
  LOW_EV: 'EV Líquido Baixo',
  CORRELATION_GUARD: 'Correlação Cruzada',
  LOSS_PAUSE: 'Pausa Sequencial',
  EXPOSURE_CAP: 'Teto de Exposição',
  SESSION_WINDOW: 'Janela UTC Bloqueada',
  ROLLOVER_WINDOW: 'Rollover NY 17h (Spread)',
  UNSUPPORTED_CONTRACT: 'Regra/Duração Deriv',
  DRIFT_PAUSED: 'Pausa por Drift',
  DIRECTION_DISABLED: 'Direção Desligada',
  SLIPPAGE_GUARD: 'Guardião de Slippage',
  GLOBAL_COOLDOWN: 'Cooldown Global (Perdas)',
};

export function ApexExecutionDiagnostics({
  symbol,
  payoutQuote,
  effectivePayoutPct,
  isProbingPayout,
  isConnected,
  onProbePayout,
  executionMetrics,
  effectiveLatencyDragPct,
  empiricalDragExtraPct,
  empiricalDragActive,
  maxCorrelationWithOpen,
  correlatedWithSymbol,
  correlationGuardEnabled,
  vetoCounts,
}: ApexExecutionDiagnosticsProps) {
  const topVetos = useMemo(() => {
    const entries = Object.entries(vetoCounts)
      .filter(([code, count]) => code !== 'NONE' && (count ?? 0) > 0)
      .map(([code, count]) => ({
        code: code as Exclude<ApexVetoCode, 'NONE'>,
        label: VETO_LABELS[code as Exclude<ApexVetoCode, 'NONE'>] ?? code,
        count: count ?? 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    const total = entries.reduce((sum, e) => sum + e.count, 0);
    const max = Math.max(1, ...entries.map((e) => e.count));
    return { entries, total, max };
  }, [vetoCounts]);

  const shadowWr =
    executionMetrics.shadowTotal > 0
      ? `${((executionMetrics.shadowWins / executionMetrics.shadowTotal) * 100).toFixed(0)}%`
      : '—';
  const demoWr =
    executionMetrics.demoTotal > 0
      ? `${((executionMetrics.demoWins / executionMetrics.demoTotal) * 100).toFixed(0)}%`
      : '—';
  const mirrorWr =
    executionMetrics.demoMirrorTotal > 0
      ? `${((executionMetrics.demoMirrorWins / executionMetrics.demoMirrorTotal) * 100).toFixed(0)}%`
      : null;
  const hasAsymmetricPayout =
    typeof payoutQuote?.callPayoutPct === 'number' &&
    typeof payoutQuote?.putPayoutPct === 'number' &&
    Math.abs(payoutQuote.callPayoutPct - payoutQuote.putPayoutPct) >= 0.2;

  const corrHigh = correlationGuardEnabled && maxCorrelationWithOpen >= 0.72;

  return (
    <div className="space-y-4 pt-3 border-t border-border">
      {/* Linha de Diagnóstico de Execução Real */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Execução Real &amp; Funil de Vetos ({symbol})
        </h3>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onProbePayout}
          disabled={!isConnected || isProbingPayout}
          className="h-7 px-2.5 text-[11px] whitespace-nowrap"
        >
          <RefreshCw className={cn('h-3 w-3', isProbingPayout && 'animate-spin')} />
          {isProbingPayout ? 'Sondando...' : 'Atualizar Payout Real'}
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-border border border-border rounded-lg overflow-hidden text-xs">
        <div className="bg-card p-3 space-y-0.5">
          <p className="text-[11px] text-muted-foreground">Payout Efetivo</p>
          <p className="font-mono tabular-nums text-sm font-semibold text-foreground">
            {effectivePayoutPct.toFixed(1)}%
          </p>
          <p className="text-[11px] text-muted-foreground truncate">
            {hasAsymmetricPayout && payoutQuote
              ? `CALL ${payoutQuote.callPayoutPct!.toFixed(1)}% · PUT ${payoutQuote.putPayoutPct!.toFixed(1)}%`
              : payoutQuote
                ? 'Cotação real Deriv'
                : 'Referência manual'}
          </p>
        </div>

        <div className="bg-card p-3 space-y-0.5">
          <p className="text-[11px] text-muted-foreground">Latência WS · Drag Gate 5</p>
          <p className="font-mono tabular-nums text-sm font-semibold text-foreground">
            {executionMetrics.avgLatencyMs !== null ? `${executionMetrics.avgLatencyMs} ms` : '—'}
            {effectiveLatencyDragPct !== undefined ? (
              <span
                className={cn(
                  'ml-1.5 text-xs',
                  empiricalDragActive && (empiricalDragExtraPct ?? 0) > 0.3
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-muted-foreground'
                )}
              >
                · {effectiveLatencyDragPct.toFixed(1)}%
              </span>
            ) : null}
          </p>
          <p className="text-[11px] text-muted-foreground truncate">
            {empiricalDragActive
              ? `Empírico (${(empiricalDragExtraPct ?? 0) >= 0 ? '+' : ''}${(empiricalDragExtraPct ?? 0).toFixed(1)}% · ${executionMetrics.demoTotal} Demo)`
              : executionMetrics.demoTotal > 0
                ? `${executionMetrics.demoTotal} ordens Demo (mín. 2)`
                : 'Drag base · sem ordens Demo'}
          </p>
        </div>

        <div className="bg-card p-3 space-y-0.5">
          <p className="text-[11px] text-muted-foreground">Slippage · Shadow×Demo</p>
          <p className="font-mono tabular-nums text-sm font-semibold text-foreground">
            {executionMetrics.avgSlippageBps !== null
              ? `${executionMetrics.avgSlippageBps >= 0 ? '+' : ''}${executionMetrics.avgSlippageBps.toFixed(1)} bps`
              : '—'}
          </p>
          <p className="text-[11px] font-mono tabular-nums text-muted-foreground truncate">
            {mirrorWr !== null
              ? `ESP ${mirrorWr} · DEM ${demoWr} (${executionMetrics.demoTotal})`
              : `SHD ${shadowWr} (${executionMetrics.shadowTotal}) · DEM ${demoWr} (${executionMetrics.demoTotal})`}
          </p>
        </div>

        <div className="bg-card p-3 space-y-0.5">
          <p className="text-[11px] text-muted-foreground">Correlação Máx.</p>
          <p
            className={cn(
              'font-mono tabular-nums text-sm font-semibold',
              corrHigh ? 'text-amber-600 dark:text-amber-400' : 'text-foreground'
            )}
          >
            {correlatedWithSymbol ? `${maxCorrelationWithOpen.toFixed(2)}` : '—'}
          </p>
          <p className="text-[11px] text-muted-foreground truncate">
            {correlatedWithSymbol
              ? `vs ${correlatedWithSymbol}${corrHigh ? ' (bloqueia)' : ''}`
              : correlationGuardEnabled
                ? 'Sem posição aberta'
                : 'Guardião desligado'}
          </p>
        </div>
      </div>

      {executionMetrics.lastShadowVsDemoDiff && (
        <p className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
          {executionMetrics.lastShadowVsDemoDiff}
        </p>
      )}

      {/* Funil de Vetos */}
      <div className="border border-border rounded-lg p-3 space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-medium text-foreground">Principais Motivos de Veto (sessão)</span>
          <span className="font-mono tabular-nums text-muted-foreground">
            {topVetos.total > 0 ? `${topVetos.total} bloqueios` : 'Aguardando ticks em execução'}
          </span>
        </div>

        {topVetos.entries.length === 0 ? (
          <p className="text-[11px] text-muted-foreground">
            Inicie o motor para medir exatamente quais portões estão barrando mais sinais em {symbol}.
          </p>
        ) : (
          <div className="space-y-1.5">
            {topVetos.entries.map((item) => (
              <div key={item.code} className="space-y-0.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-foreground truncate">{item.label}</span>
                  <span className="font-mono tabular-nums text-muted-foreground shrink-0">
                    {item.count}x ({((item.count / Math.max(1, topVetos.total)) * 100).toFixed(0)}%)
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                  <div
                    className="h-full rounded-full bg-primary/70 transition-all"
                    style={{ width: `${Math.max(6, (item.count / topVetos.max) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
