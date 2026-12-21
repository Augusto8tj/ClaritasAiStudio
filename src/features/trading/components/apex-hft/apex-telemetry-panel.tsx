// /src/features/trading/components/apex-hft/apex-telemetry-panel.tsx
'use client';

import React, { memo, useState } from 'react';
import { Activity, CheckCircle2, Gauge, XCircle } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type {
  ApexEquityPoint,
  ApexMonitoredAssetState,
} from '@/features/trading/hooks/use-apex-hft-desk';
import type {
  ApexSignalDecision,
  MicrostructureSnapshot,
} from '@/features/trading/services/apex-hft-engine';
import { ApexExecutionDiagnostics } from '@/features/trading/components/apex-hft/apex-execution-diagnostics';
import { cn } from '@/lib/utils';

export interface ApexTelemetryPanelProps {
  focusedAssetState: ApexMonitoredAssetState;
  snapshot: MicrostructureSnapshot;
  decision: ApexSignalDecision;
  equityHistory: ApexEquityPoint[];
  isProbingPayout: boolean;
  isConnected: boolean;
  correlationGuardEnabled: boolean;
  onProbePayout: () => void;
}

function formatSignedUsd(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  if (value > 0) return `+$${abs}`;
  if (value < 0) return `-$${abs}`;
  return `$${abs}`;
}

export const ApexTelemetryPanel = memo(function ApexTelemetryPanel({
  focusedAssetState,
  snapshot,
  decision,
  equityHistory,
  isProbingPayout,
  isConnected,
  correlationGuardEnabled,
  onProbePayout,
}: ApexTelemetryPanelProps) {
  const [telemetryView, setTelemetryView] = useState<'micro' | 'equity'>('micro');

  return (
    <section
      data-tip="apex-hft-telemetry"
      className="bg-card border border-border rounded-xl overflow-hidden"
    >
      <div className="p-4 sm:px-5 sm:py-4 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
            aria-hidden="true"
          >
            <Gauge className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-semibold font-headline tracking-tight text-foreground truncate">
              Diagnóstico Microestrutural · <span className="font-mono">{focusedAssetState.symbol}</span>
            </h2>
            <p className="text-xs text-muted-foreground truncate">
              Leitura em tempo real, 5 portões pré-ordem e curva de capital global.
            </p>
          </div>
        </div>
        <ToggleGroup
          type="single"
          value={telemetryView}
          onValueChange={(v) => {
            if (v === 'micro' || v === 'equity') setTelemetryView(v);
          }}
          size="sm"
          className="grid grid-cols-2 sm:inline-flex border border-border/60 rounded-lg p-1 bg-muted/60 shrink-0"
        >
          <ToggleGroupItem value="micro" className="text-xs px-3 h-7 whitespace-nowrap">
            Microestrutura &amp; Gates
          </ToggleGroupItem>
          <ToggleGroupItem value="equity" className="text-xs px-3 h-7 whitespace-nowrap">
            Curva de Equity
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {telemetryView === 'micro' ? (
        <div className="p-4 space-y-5">
          {/* Grade Numérica de Microestrutura */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-border rounded-lg overflow-hidden border border-border">
            <div className="bg-card p-3">
              <p className="text-[11px] text-muted-foreground">VR(2) / VR(4)</p>
              <p className="text-sm font-semibold font-mono tabular-nums text-foreground mt-0.5">
                {snapshot.vr2.toFixed(2)} / {snapshot.vr4.toFixed(2)}
              </p>
            </div>
            <div className="bg-card p-3">
              <p className="text-[11px] text-muted-foreground">VR(8) &amp; ρ1</p>
              <p className="text-sm font-semibold font-mono tabular-nums text-foreground mt-0.5">
                {snapshot.vr8.toFixed(2)} / {snapshot.lag1Autocorr.toFixed(2)}
              </p>
            </div>
            <div className="bg-card p-3">
              <p className="text-[11px] text-muted-foreground">Order-Flow (OFI)</p>
              <p
                className={cn(
                  'text-sm font-semibold font-mono tabular-nums mt-0.5',
                  snapshot.ofiScore > 0.35
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : snapshot.ofiScore < -0.35
                      ? 'text-destructive'
                      : 'text-foreground'
                )}
              >
                {snapshot.ofiScore >= 0 ? '+' : ''}
                {snapshot.ofiScore.toFixed(2)}
              </p>
            </div>
            <div className="bg-card p-3">
              <p className="text-[11px] text-muted-foreground">Z-Stretch (EMA30)</p>
              <p className="text-sm font-semibold font-mono tabular-nums text-foreground mt-0.5">
                {snapshot.zStretch >= 0 ? '+' : ''}
                {snapshot.zStretch.toFixed(2)}σ
              </p>
            </div>
            <div className="bg-card p-3">
              <p className="text-[11px] text-muted-foreground">Entropia Sinais</p>
              <p className="text-sm font-semibold font-mono tabular-nums text-foreground mt-0.5">
                {snapshot.signEntropy.toFixed(3)} bits
              </p>
            </div>
            <div className="bg-card p-3">
              <p className="text-[11px] text-muted-foreground">Vol-of-Vol · Freq.</p>
              <p className="text-sm font-semibold font-mono tabular-nums text-foreground mt-0.5">
                {snapshot.volRatio.toFixed(2)}x · {snapshot.tickRatePerSec.toFixed(1)}/s
              </p>
            </div>
          </div>

          {/* Checklist dos 5 Portões Pré-Ordem */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Portões Determinísticos Pré-Execução ({focusedAssetState.symbol})
              </h3>
              <span className="text-xs text-muted-foreground font-mono tabular-nums">
                {decision.gates.filter((g) => g.passed).length}/{decision.gates.length} aprovados
              </span>
            </div>
            <div className="divide-y divide-border border border-border rounded-lg">
              {decision.gates.map((gate) => (
                <div
                  key={gate.id}
                  className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 sm:gap-3 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {gate.passed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
                    )}
                    <span className="font-medium text-foreground truncate">{gate.label}</span>
                  </div>
                  <span className="font-mono tabular-nums text-[11px] sm:text-xs text-muted-foreground sm:text-right pl-6 sm:pl-0 shrink-0">
                    {gate.detail}
                  </span>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground pt-1 leading-relaxed">
              <strong className="text-foreground">Diagnóstico ao vivo:</strong> {decision.rationale}
            </p>
          </div>

          <ApexExecutionDiagnostics
            symbol={focusedAssetState.symbol}
            payoutQuote={focusedAssetState.payoutQuote}
            effectivePayoutPct={focusedAssetState.effectivePayoutPct}
            isProbingPayout={isProbingPayout}
            isConnected={isConnected}
            onProbePayout={onProbePayout}
            executionMetrics={focusedAssetState.executionMetrics}
            effectiveLatencyDragPct={focusedAssetState.effectiveLatencyDragPct}
            empiricalDragExtraPct={focusedAssetState.empiricalDragExtraPct}
            empiricalDragActive={focusedAssetState.empiricalDragActive}
            maxCorrelationWithOpen={focusedAssetState.maxCorrelationWithOpen}
            correlatedWithSymbol={focusedAssetState.correlatedWithSymbol}
            correlationGuardEnabled={correlationGuardEnabled}
            vetoCounts={focusedAssetState.vetoCounts}
          />
        </div>
      ) : (
        <div className="p-4">
          {equityHistory.length <= 1 ? (
            <div className="h-[260px] flex flex-col items-center justify-center text-center gap-2 text-muted-foreground">
              <Activity className="h-6 w-6 opacity-50" />
              <p className="text-sm font-medium text-foreground">
                Curva de capital aguardando o primeiro contrato encerrado
              </p>
              <p className="text-xs max-w-sm">
                Inicie o motor Multi-Ativo em Modo Shadow ou execute o Replay Histórico ao lado para visualizar a evolução da curva.
              </p>
            </div>
          ) : (
            <div className="h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={equityHistory} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-border" />
                  <XAxis
                    dataKey="time"
                    tick={{ fontSize: 11 }}
                    className="fill-muted-foreground"
                  />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => `$${v}`}
                    className="fill-muted-foreground"
                  />
                  <RechartsTooltip
                    formatter={(val: number) => [formatSignedUsd(val), 'P&L Acumulado']}
                    contentStyle={{
                      backgroundColor: 'hsl(var(--card))',
                      borderColor: 'hsl(var(--border))',
                      borderRadius: '0.5rem',
                      fontSize: '12px',
                    }}
                  />
                  <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" />
                  {decision.hwmFloor !== null && (
                    <ReferenceLine
                      y={decision.hwmFloor}
                      stroke="#16a34a"
                      strokeDasharray="4 4"
                      label={{ value: `HWM $${decision.hwmFloor.toFixed(2)}`, fill: '#16a34a', fontSize: 11 }}
                    />
                  )}
                  <Area
                    type="monotone"
                    dataKey="equity"
                    stroke="hsl(var(--primary))"
                    fill="hsl(var(--primary))"
                    fillOpacity={0.14}
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </section>
  );
});
