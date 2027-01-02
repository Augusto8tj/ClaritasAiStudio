// /src/components/quant-suite/QuantSpecialistsPanel.tsx
'use client';

import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  Compass,
  Info,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import {
  computeExpectedOrderCost,
  DEFAULT_SESSION_TIMEZONE,
  EXPECTED_COST_DISCLAIMER,
  type QuantRiskPolicy,
} from '@/features/trading/services/quant-strike-orchestrator';
import {
  SPECIALIST_DEFINITIONS,
  type AllSpecialistsEvaluation,
  type SpecialistId,
} from '@/features/trading/services/quant-specialists';
import type { SpecialistShadowSummary } from '@/features/trading/services/quant-shadow-ledger';
import type {
  AutoCalibratorState,
  DeviationAlertsReport,
} from '@/features/trading/services/quant-auto-calibrator';

interface QuantSpecialistsPanelProps {
  accountType: 'demo' | 'real';
  realSessionArmed: boolean;
  onRequestArmReal: () => void;
  onDisarmReal: () => void;
  riskPolicy: QuantRiskPolicy;
  livePayoutRatio: number;
  sessionOrdersCount: number;
  sessionNetPnl: number;
  evaluation: AllSpecialistsEvaluation;
  shadowSummaries: Record<SpecialistId, SpecialistShadowSummary>;
  calibratorState: AutoCalibratorState;
  deviationReport: DeviationAlertsReport;
  enabledSpecialists: Partial<Record<SpecialistId, boolean>>;
  onToggleSpecialist: (id: SpecialistId, enabled: boolean) => void;
  regimeRouterEnabled: boolean;
  onToggleRegimeRouter: (enabled: boolean) => void;
  onResetShadowLedger: () => void;
}

export function QuantSpecialistsPanel({
  accountType,
  realSessionArmed,
  onRequestArmReal,
  onDisarmReal,
  riskPolicy,
  livePayoutRatio,
  sessionOrdersCount,
  sessionNetPnl,
  evaluation,
  shadowSummaries,
  calibratorState,
  deviationReport,
  enabledSpecialists,
  onToggleSpecialist,
  regimeRouterEnabled,
  onToggleRegimeRouter,
  onResetShadowLedger,
}: QuantSpecialistsPanelProps) {
  const expectedCost = computeExpectedOrderCost(riskPolicy.stakeUsd, livePayoutRatio);
  const payoutPct = (livePayoutRatio * 100).toFixed(1);
  const costPer100 = (expectedCost * 100).toFixed(2);
  const isReal = accountType === 'real';

  const regimeBadgeClass =
    evaluation.regime.regime === 'DIRECIONAL'
      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
      : evaluation.regime.regime === 'REVERSAO'
      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
      : 'bg-slate-500/15 text-slate-300 border-slate-500/30';

  return (
    <Card className="border-border/60 bg-card/80">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <Compass className="h-4 w-4 text-primary" />
              12 Especialistas · Sombra &amp; Controle de Sessão
              {evaluation.consensusHorizon?.recommendedHorizonId && (
                <span className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-primary">
                  Micro-contrato: {evaluation.consensusHorizon.recommendedHorizonId}
                </span>
              )}
            </CardTitle>
            <CardDescription className="mt-1 text-xs">
              {EXPECTED_COST_DISCLAIMER}:{' '}
              <span className="font-mono font-semibold text-amber-400">
                -${expectedCost.toFixed(3)}
              </span>{' '}
              por ordem (stake ${riskPolicy.stakeUsd.toFixed(2)} · payout {payoutPct}% · ~-${costPer100} em 100 ordens).
              Score não é probabilidade de ganho.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isReal ? (
              realSessionArmed ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={onDisarmReal}
                  className="h-8 gap-1.5 border-emerald-500/40 bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20"
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Sessão Real Armada · Desarmar
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={onRequestArmReal}
                  className="h-8 gap-1.5"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Armar Sessão Real
                </Button>
              )
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-400">
                <Activity className="h-3.5 w-3.5" />
                DEMO livre · 1 ordem por vez
              </span>
            )}

            <Button
              size="sm"
              variant="ghost"
              onClick={onResetShadowLedger}
              className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              title="Limpar livro-razão de sombra local"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Limpar Sombra
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-border/50 bg-background/50 p-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Orçamento da Sessão ({DEFAULT_SESSION_TIMEZONE})</span>
              <Clock className="h-3.5 w-3.5" />
            </div>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-mono text-xs">
              <span>
                Ordens:{' '}
                <strong className="text-foreground">
                  {sessionOrdersCount}/{riskPolicy.maxDailyOrders}
                </strong>
              </span>
              <span>
                PnL:{' '}
                <strong
                  className={cn(
                    sessionNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  )}
                >
                  {sessionNetPnl >= 0 ? '+' : '-'}${Math.abs(sessionNetPnl).toFixed(2)}
                </strong>
                <span className="text-muted-foreground">
                  {' '}
                  / -${riskPolicy.maxDailyLossUsd.toFixed(2)}
                </span>
              </span>
              <span>
                Fim: <strong className="text-foreground">{riskPolicy.sessionEndTimeLocal || 'Livre'}</strong>
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-border/50 bg-background/50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Roteador de Regime</span>
              <div className="flex items-center gap-2">
                <Label htmlFor="regime-router-toggle" className="text-[11px] text-muted-foreground">
                  {regimeRouterEnabled ? 'Ativo' : 'Livre'}
                </Label>
                <Switch
                  id="regime-router-toggle"
                  checked={regimeRouterEnabled}
                  onCheckedChange={onToggleRegimeRouter}
                />
              </div>
            </div>
            <div className="mt-1.5 flex items-center gap-2">
              <span
                className={cn(
                  'rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold',
                  regimeBadgeClass
                )}
              >
                {evaluation.regime.regime}
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">
                ER60 {evaluation.regime.er60.toFixed(2)} · VR4 {evaluation.regime.vr4.toFixed(2)} · 1m({evaluation.closed1mCount}) 5m({evaluation.closed5mCount})
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-border/50 bg-background/50 p-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Árbitro de Sinais</span>
              <Sliders className="h-3.5 w-3.5" />
            </div>
            <div className="mt-1.5 text-xs">
              {evaluation.arbiter.winner ? (
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[11px] font-semibold',
                      evaluation.arbiter.winner.direction === 'CALL'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-rose-500/15 text-rose-400'
                    )}
                  >
                    {evaluation.arbiter.winner.direction === 'CALL' ? (
                      <ArrowUpRight className="h-3 w-3" />
                    ) : (
                      <ArrowDownRight className="h-3 w-3" />
                    )}
                    {evaluation.arbiter.winner.direction}
                  </span>
                  <span className="font-medium text-foreground truncate">
                    {evaluation.arbiter.winner.name}
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    score {evaluation.arbiter.winner.score}
                  </span>
                </div>
              ) : (
                <span
                  className={cn(
                    'text-[11px]',
                    evaluation.arbiter.abstained ? 'text-amber-400' : 'text-muted-foreground'
                  )}
                >
                  {evaluation.arbiter.reason}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          {SPECIALIST_DEFINITIONS.map((def) => {
            const sig = evaluation.signals.find((s) => s.specialistId === def.id);
            const summary = shadowSummaries[def.id];
            const tracker = calibratorState.trackers[def.id];
            const isEnabled = def.shadowOnly ? true : enabledSpecialists[def.id] !== false;
            const isWinner = evaluation.arbiter.winner?.specialistId === def.id;

            return (
              <div
                key={def.id}
                className={cn(
                  'rounded-lg border p-3 transition-colors',
                  isWinner
                    ? 'border-primary/70 bg-primary/5'
                    : def.shadowOnly
                    ? 'border-dashed border-border/60 bg-muted/20'
                    : 'border-border/50 bg-background/40',
                  !isEnabled && 'opacity-55'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-foreground">
                        {def.shortName}
                      </span>
                      {def.shadowOnly && (
                        <span className="rounded bg-muted px-1 py-0.5 text-[10px] font-mono text-muted-foreground">
                          SOMBRA
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                      {def.horizons.slice(0, 3).join(' · ')}
                      {def.horizons.length > 3 ? ` +${def.horizons.length - 3}` : ''}
                    </p>
                  </div>

                  {!def.shadowOnly && (
                    <Switch
                      checked={isEnabled}
                      onCheckedChange={(checked) => onToggleSpecialist(def.id, checked)}
                      aria-label={`Ativar ${def.name}`}
                    />
                  )}
                </div>

                <div className="mt-2 flex items-center justify-between text-[11px]">
                  {sig?.triggered && sig.direction ? (
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 font-mono font-semibold',
                        sig.direction === 'CALL' ? 'text-emerald-400' : 'text-rose-400'
                      )}
                    >
                      {sig.direction} · score {sig.score}
                    </span>
                  ) : (
                    <span className="truncate text-muted-foreground" title={sig?.reason}>
                      {sig?.dataReady ? 'Em espera' : 'Aquecendo dados'}
                    </span>
                  )}
                  <span className="font-mono text-[10px] text-muted-foreground">
                    freq {(tracker ? tracker.lastFireRate * 100 : 0).toFixed(1)}%
                  </span>
                </div>

                <div className="mt-2 border-t border-border/40 pt-2 font-mono text-[10px] text-muted-foreground space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span>
                      Sombra: {summary?.wins ?? 0}V/{summary?.losses ?? 0}D
                      {summary && summary.openCount > 0 ? ` (${summary.openCount} ab.)` : ''}
                    </span>
                    <span
                      className={cn(
                        (summary?.netR ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      )}
                    >
                      {(summary?.netR ?? 0) >= 0 ? '+' : ''}
                      {(summary?.netR ?? 0).toFixed(2)}R
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span>
                      W95: {summary && summary.total > 0 ? `${(summary.wilsonLow * 100).toFixed(0)}–${(summary.wilsonHigh * 100).toFixed(0)}%` : '—'}
                    </span>
                    {!def.shadowOnly && summary?.deltaVsRandomControlPct !== null && summary?.deltaVsRandomControlPct !== undefined ? (
                      <span
                        className={cn(
                          summary.deltaVsRandomControlPct >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                        )}
                      >
                        Δ nula {summary.deltaVsRandomControlPct >= 0 ? '+' : ''}
                        {summary.deltaVsRandomControlPct.toFixed(1)}pp
                      </span>
                    ) : (
                      <span>{def.shadowOnly ? 'referência nula' : 'Δ nula —'}</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="rounded-lg border border-border/50 bg-background/40 px-3 py-2.5">
          {deviationReport.alerts.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" />
                Alerta de Desvio Estatístico ({deviationReport.alerts.length}) — somente informativo
              </div>
              {deviationReport.alerts.map((al) => (
                <p
                  key={`${al.specialistId}_${al.symbol}_${al.horizonId}`}
                  className="font-mono text-[11px] text-muted-foreground"
                >
                  • <strong className="text-foreground">{al.specialistName}</strong> ({al.symbol} · {al.horizonId}, n={al.total}):{' '}
                  {al.note}
                </p>
              ))}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <Info className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span>
                Alertas de desvio (Wilson 95% &gt; breakeven + Holm-Bonferroni p&lt;{deviationReport.alpha}, n≥{deviationReport.minSample}):{' '}
                <strong className="text-foreground">nenhum desvio detectado</strong> ({deviationReport.testedCells} células elegíveis testadas).
              </span>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
