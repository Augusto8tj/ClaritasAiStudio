// /src/features/trading/components/apex-hft/apex-autopsy-panel.tsx
'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Download,
  FlaskConical,
  RotateCcw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  ADAPTIVE_OFFSET_BOUNDS,
  getEffectiveThresholds,
  hasActiveAdaptiveOffsets,
  type ApexAssetLearningProfile,
  type ApexBucketStats,
  type ApexCauseStat,
} from '@/features/trading/services/apex-adaptive-engine';
import type { ApexStudyGranularity } from '@/features/trading/hooks/use-apex-hft-desk';
import type {
  ApexAdaptiveOffsets,
  ApexProfile,
  ApexStrategyToggle,
} from '@/features/trading/services/apex-hft-engine';
import { cn } from '@/lib/utils';

interface ApexAutopsyPanelProps {
  symbol: string;
  baseProfile: ApexProfile;
  learningProfile: ApexAssetLearningProfile;
  autoRegulationEnabled: boolean;
  onToggleAutoRegulation: (enabled: boolean) => void;
  studyGranularity: ApexStudyGranularity;
  onChangeStudyGranularity: (g: ApexStudyGranularity) => void;
  onToggleStrategy: (symbol: string, strategy: keyof ApexStrategyToggle, enabled: boolean) => void;
  onRunStudy: (symbol: string) => void;
  onRunAllStudies: () => void;
  onRevertToBaseline: (symbol: string) => void;
  onResetAssetLearning: (symbol: string) => void;
  onResetAllLearning: () => void;
  onExportJson: (symbol: string) => void;
  isStudying: boolean;
  studyProgressLabel: string | null;
  studyError: string | null;
  isConnected: boolean;
  watchedCount: number;
  activeAdaptiveAssetsCount: number;
}

function fmtUsd(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  if (value > 0) return `+$${abs}`;
  if (value < 0) return `-$${abs}`;
  return `$${abs}`;
}

function fmtDelta(value: number, digits = 3): string {
  if (Math.abs(value) < 0.0005) return '0';
  return `${value > 0 ? '+' : ''}${value.toFixed(digits)}`;
}

function fmtPct(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

function BucketRow({ label, stats }: { label: string; stats: ApexBucketStats }) {
  const wr = stats.total > 0 ? stats.wins / stats.total : 0;
  return (
    <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-foreground font-medium truncate">{label}</span>
        <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
          {stats.total}t
        </span>
      </div>
      <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
        <span className="text-muted-foreground w-12 text-right">
          {stats.total > 0 ? fmtPct(wr) : '—'}
        </span>
        <span
          className={cn(
            'w-16 text-right font-semibold',
            stats.total === 0
              ? 'text-muted-foreground'
              : stats.pnl >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-destructive'
          )}
        >
          {stats.total > 0 ? fmtUsd(stats.pnl) : '—'}
        </span>
      </div>
    </div>
  );
}

export function ApexAutopsyPanel({
  symbol,
  baseProfile,
  learningProfile,
  autoRegulationEnabled,
  onToggleAutoRegulation,
  studyGranularity,
  onChangeStudyGranularity,
  onToggleStrategy,
  onRunStudy,
  onRunAllStudies,
  onRevertToBaseline,
  onResetAssetLearning,
  onResetAllLearning,
  onExportJson,
  isStudying,
  studyProgressLabel,
  studyError,
  isConnected,
  watchedCount,
  activeAdaptiveAssetsCount,
}: ApexAutopsyPanelProps) {
  const [insightTab, setInsightTab] = useState<'causes' | 'buckets'>('causes');
  const [feedFilter, setFeedFilter] = useState<'all' | 'live' | 'lost' | 'won'>('all');

  const offsetsActive = hasActiveAdaptiveOffsets(learningProfile.offsets);
  const effective = useMemo(
    () =>
      getEffectiveThresholds(
        baseProfile,
        autoRegulationEnabled ? learningProfile.offsets : undefined
      ),
    [baseProfile, autoRegulationEnabled, learningProfile.offsets]
  );

  const study = learningProfile.lastStudy;
  const drift = learningProfile.driftAssessment;

  const { winCauses, lossCauses, maxCauseCount } = useMemo(() => {
    const all = Object.values(learningProfile.causeStats) as ApexCauseStat[];
    const wins = all
      .filter((c) => c.polarity === 'WIN' && c.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);
    const losses = all
      .filter((c) => c.polarity === 'LOSS' && c.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);
    const maxCount = Math.max(1, ...wins.map((w) => w.count), ...losses.map((l) => l.count));
    return { winCauses: wins, lossCauses: losses, maxCauseCount: maxCount };
  }, [learningProfile.causeStats]);

  const filteredAutopsies = useMemo(() => {
    return learningProfile.recentAutopsies.filter((item) => {
      if (feedFilter === 'live') return item.source === 'LIVE';
      if (feedFilter === 'lost') return item.outcome === 'LOST';
      if (feedFilter === 'won') return item.outcome === 'WON';
      return true;
    });
  }, [learningProfile.recentAutopsies, feedFilter]);

  const offsetCards: Array<{
    key: keyof ApexAdaptiveOffsets;
    currentText: string;
    digits: number;
  }> = [
    { key: 'ofiMinOffset', currentText: effective.ofiMin.toFixed(2), digits: 3 },
    { key: 'zTrendMinOffset', currentText: `${effective.zTrendMin.toFixed(2)}σ`, digits: 2 },
    { key: 'zTrendMaxOffset', currentText: `${effective.zTrendMax.toFixed(2)}σ`, digits: 2 },
    { key: 'zRevertMinOffset', currentText: `${effective.zRevertMin.toFixed(2)}σ`, digits: 2 },
    { key: 'volRatioMaxOffset', currentText: `${effective.volMax.toFixed(2)}x`, digits: 2 },
    {
      key: 'vrEdgeMinOffset',
      currentText: `${effective.vrTrendFloor.toFixed(2)} / ${effective.vrRevertCeiling.toFixed(2)}`,
      digits: 3,
    },
  ];

  const statusMeta =
    learningProfile.status === 'OOS_VALIDATED'
      ? {
          label: 'OOS Validado (70/30)',
          className: 'text-emerald-600 dark:text-emerald-400',
        }
      : learningProfile.status === 'DRIFT_PAUSED'
        ? {
            label: 'Pausado por Drift',
            className: 'text-amber-600 dark:text-amber-400',
          }
        : learningProfile.status === 'LEARNING_LIVE'
          ? {
              label: 'Aprendendo ao Vivo',
              className: 'text-primary',
            }
          : {
              label: 'Baseline Protegido',
              className: 'text-muted-foreground',
            };

  return (
    <section
      data-tip="apex-hft-autopsy"
      className="bg-card border border-border rounded-xl overflow-hidden"
    >
      {/* Cabeçalho do Laboratório */}
      <div className="px-4 py-3.5 border-b border-border flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <BrainCircuit className="h-4 w-4 text-primary shrink-0" />
            <h2 className="text-sm font-semibold font-headline text-foreground">
              Laboratório de Autópsia &amp; Auto-Regulação ·{' '}
              <span className="font-mono">{symbol}</span>
            </h2>
            <span className={cn('text-xs font-mono font-semibold', statusMeta.className)}>
              {statusMeta.label}
            </span>
          </div>
          <p className="text-xs text-muted-foreground leading-snug">
            Disseca MFE/MAE, causas-raiz e priors empíricos em{' '}
            {studyGranularity === 'ticks' ? 'ticks reais' : 'velas 1m'}. Promoções exigem prova OOS
            (30% inéditos) e controle Holm-Bonferroni.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <ToggleGroup
            type="single"
            value={studyGranularity}
            onValueChange={(v) => {
              if (v === 'ticks' || v === '1m') onChangeStudyGranularity(v);
            }}
            size="sm"
            aria-label="Base histórica do estudo"
            className="border border-border rounded-md p-0.5 bg-background h-8"
          >
            <ToggleGroupItem value="ticks" className="h-6.5 px-2 text-[11px] whitespace-nowrap">
              Ticks Reais
            </ToggleGroupItem>
            <ToggleGroupItem value="1m" className="h-6.5 px-2 text-[11px] whitespace-nowrap">
              Velas 1m
            </ToggleGroupItem>
          </ToggleGroup>

          <div className="flex items-center gap-2 px-2 border-x border-border">
            <Switch
              id="apex-auto-regulation-switch"
              checked={autoRegulationEnabled}
              onCheckedChange={onToggleAutoRegulation}
            />
            <Label
              htmlFor="apex-auto-regulation-switch"
              className="text-xs font-medium text-foreground cursor-pointer whitespace-nowrap"
            >
              Auto-Regulação
            </Label>
          </div>

          <Button
            type="button"
            size="sm"
            variant="default"
            onClick={() => onRunStudy(symbol)}
            disabled={isStudying || !isConnected}
            className="h-8 text-xs whitespace-nowrap"
          >
            <FlaskConical className="h-3.5 w-3.5" />
            {isStudying && studyProgressLabel?.includes(symbol)
              ? studyProgressLabel
              : `Estudar ${symbol}`}
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onRunAllStudies}
            disabled={isStudying || !isConnected || watchedCount === 0}
            className="h-8 text-xs whitespace-nowrap"
          >
            {isStudying ? studyProgressLabel || 'Estudando...' : `Todos (${watchedCount})`}
          </Button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onRevertToBaseline(symbol)}
            disabled={!offsetsActive && learningProfile.status !== 'DRIFT_PAUSED'}
            className="h-8 text-xs whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Baseline
          </Button>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {studyError && (
          <p role="alert" className="text-xs text-destructive">
            {studyError}
          </p>
        )}

        {/* Alerta de Drift Estatístico */}
        {drift && (drift.status === 'DRIFT_DEMOTED' || drift.status === 'DRIFT_WARNING') && (
          <div
            role="alert"
            className={cn(
              'rounded-lg border px-3 py-2 text-xs flex items-start gap-2',
              drift.status === 'DRIFT_DEMOTED'
                ? 'border-destructive/40 bg-destructive/10 text-foreground'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300'
            )}
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <div className="space-y-0.5 min-w-0">
              <p className="font-semibold">
                {drift.status === 'DRIFT_DEMOTED'
                  ? 'Rebaixamento Automático por Drift (Sticky)'
                  : 'Aviso de Degradação Recente (Drift)'}
              </p>
              <p className="text-[11px] leading-snug">{drift.message}</p>
            </div>
          </div>
        )}

        {/* Chaves Independentes de Estratégia por Ativo */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/25 px-3 py-2">
          <span className="text-xs font-medium text-foreground">
            Estratégias Habilitadas em <span className="font-mono">{symbol}</span>
          </span>
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <Switch
                id="apex-strat-impulse"
                checked={learningProfile.enabledStrategies.IMPULSE_CONTINUATION}
                onCheckedChange={(checked) =>
                  onToggleStrategy(symbol, 'IMPULSE_CONTINUATION', checked)
                }
              />
              <Label
                htmlFor="apex-strat-impulse"
                className="text-xs text-foreground cursor-pointer whitespace-nowrap"
              >
                Impulso
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="apex-strat-snapback"
                checked={learningProfile.enabledStrategies.SNAPBACK_REVERSION}
                onCheckedChange={(checked) =>
                  onToggleStrategy(symbol, 'SNAPBACK_REVERSION', checked)
                }
              />
              <Label
                htmlFor="apex-strat-snapback"
                className="text-xs text-foreground cursor-pointer whitespace-nowrap"
              >
                Snapback
              </Label>
            </div>
          </div>
        </div>

        {/* Faixa de Limiares Efetivos */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">
              Limiares Efetivos ({autoRegulationEnabled ? 'Auto-Regulação Ativa' : 'Modo Observação'})
            </span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {learningProfile.totalAutopsies} autópsia(s) · {activeAdaptiveAssetsCount} ativo(s) calibrado(s)
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-border rounded-lg overflow-hidden border border-border">
            {offsetCards.map(({ key, currentText, digits }) => {
              const meta = ADAPTIVE_OFFSET_BOUNDS[key];
              const delta = autoRegulationEnabled ? learningProfile.offsets[key] : 0;
              const isShifted = Math.abs(delta) >= 0.001;
              return (
                <div key={key} className="bg-card p-2.5 space-y-0.5">
                  <p className="text-[11px] text-muted-foreground truncate">{meta.label}</p>
                  <p className="text-sm font-mono tabular-nums font-semibold text-foreground">
                    {currentText}
                  </p>
                  <p
                    className={cn(
                      'text-[11px] font-mono tabular-nums',
                      isShifted ? 'text-primary font-medium' : 'text-muted-foreground'
                    )}
                  >
                    Δ {fmtDelta(delta, digits)}
                    {meta.unit}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Grade Central: Prova Real OOS + Diagnóstico */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Validação Walk-Forward 70/30 */}
          <div className="lg:col-span-6 border border-border rounded-lg overflow-hidden flex flex-col">
            <div className="px-3.5 py-2.5 border-b border-border bg-muted/30 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="h-3.5 w-3.5 text-primary shrink-0" />
                <h3 className="text-xs font-semibold text-foreground truncate">
                  Prova Real Fora da Amostra (30% Inéditas)
                </h3>
              </div>
              {study && (
                <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                  {study.inSampleBars} / {study.outOfSampleBars}{' '}
                  {study.granularity === 'ticks' ? 'ticks' : 'velas'}
                </span>
              )}
            </div>

            <div className="p-3.5 space-y-3 flex-1">
              {!study ? (
                <div className="h-full flex flex-col justify-center space-y-2 py-4">
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Clique em <strong className="text-foreground">Estudar {symbol}</strong> para
                    dissecar lucros e prejuízos nos 70% iniciais e validar o ajuste nos 30% finais
                    com correção Holm-Bonferroni.
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Recomendação: use <strong className="text-foreground">Ticks Reais</strong> para
                    espelhar a mesma granularidade da execução ao vivo.
                  </p>
                </div>
              ) : (
                <>
                  <div
                    className={cn(
                      'rounded-lg border px-3 py-2 text-xs leading-snug',
                      study.promoted
                        ? 'border-emerald-500/30 bg-emerald-500/[0.06] text-foreground'
                        : 'border-border bg-muted/30 text-muted-foreground'
                    )}
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-foreground mb-0.5">
                      <CheckCircle2
                        className={cn(
                          'h-3.5 w-3.5 shrink-0',
                          study.promoted
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        )}
                      />
                      {study.promoted
                        ? `Promovido: ${study.candidateLabel}`
                        : 'Baseline Mantido (Trava Anti-Overfitting)'}
                    </div>
                    <p>{study.promotionReason}</p>
                  </div>

                  <div className="overflow-x-auto border border-border rounded-lg">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/20 text-[11px] text-muted-foreground">
                          <th className="py-1.5 px-2.5 text-left font-medium">Métrica (OOS 30%)</th>
                          <th className="py-1.5 px-2.5 text-right font-medium">Baseline</th>
                          <th className="py-1.5 px-2.5 text-right font-medium">Auto-Ajustado</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border font-mono tabular-nums">
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            Trades · Acerto
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground">
                            {study.baselineOOS.totalTrades}t · {fmtPct(study.baselineOOS.winRate)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            {study.adaptiveOOS.totalTrades}t · {fmtPct(study.adaptiveOOS.winRate)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            Profit Factor
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground">
                            {study.baselineOOS.profitFactor.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            {study.adaptiveOOS.profitFactor.toFixed(2)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            Expectância/trade
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground">
                            {fmtUsd(study.baselineOOS.expectancyPerTrade)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            {fmtUsd(study.adaptiveOOS.expectancyPerTrade)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            Drawdown Máx.
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground">
                            -${study.baselineOOS.maxDrawdown.toFixed(2)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            -${study.adaptiveOOS.maxDrawdown.toFixed(2)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            p-valor / Holm ({study.multipleTestsCount}x)
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-muted-foreground">
                            {study.binomialPValue.toFixed(3)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            {study.holmAdjustedPValue.toFixed(3)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            P&amp;L Líquido
                          </td>
                          <td
                            className={cn(
                              'py-1.5 px-2.5 text-right font-semibold',
                              study.baselineOOS.netPnL >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-destructive'
                            )}
                          >
                            {fmtUsd(study.baselineOOS.netPnL)}
                          </td>
                          <td
                            className={cn(
                              'py-1.5 px-2.5 text-right font-semibold',
                              study.adaptiveOOS.netPnL >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-destructive'
                            )}
                          >
                            {fmtUsd(study.adaptiveOOS.netPnL)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Diagnóstico Win/Loss */}
          <div className="lg:col-span-6 border border-border rounded-lg overflow-hidden flex flex-col">
            <div className="px-3.5 py-2 border-b border-border bg-muted/30 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Activity className="h-3.5 w-3.5 text-primary shrink-0" />
                <h3 className="text-xs font-semibold text-foreground truncate">
                  Diagnóstico de Lucros &amp; Prejuízos
                </h3>
              </div>
              <ToggleGroup
                type="single"
                value={insightTab}
                onValueChange={(v) => {
                  if (v === 'causes' || v === 'buckets') setInsightTab(v);
                }}
                size="sm"
                className="border border-border rounded-md p-0.5 bg-background"
              >
                <ToggleGroupItem value="causes" className="h-6 px-2 text-[11px]">
                  Causas
                </ToggleGroupItem>
                <ToggleGroupItem value="buckets" className="h-6 px-2 text-[11px]">
                  Faixas
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="p-3.5 flex-1">
              {learningProfile.totalAutopsies === 0 ? (
                <p className="text-xs text-muted-foreground leading-relaxed py-6">
                  Ainda não há autópsias registradas para{' '}
                  <strong className="text-foreground">{symbol}</strong>. Execute o estudo 70/30 ou
                  finalize operações em Shadow/Demo para ver exatamente quais fatores geraram lucro
                  ou prejuízo.
                </p>
              ) : insightTab === 'causes' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      <TrendingUp className="h-3.5 w-3.5" />
                      Por que Lucrou
                    </div>
                    {winCauses.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">Sem vitórias registradas.</p>
                    ) : (
                      <div className="space-y-2">
                        {winCauses.map((c) => (
                          <div key={c.id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-foreground truncate">{c.label}</span>
                              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                                {c.count}x · {fmtUsd(c.pnl)}
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full bg-emerald-500 rounded-full transition-all"
                                style={{
                                  width: `${Math.max(8, (c.count / maxCauseCount) * 100)}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-destructive">
                      <TrendingDown className="h-3.5 w-3.5" />
                      Por que Perdeu
                    </div>
                    {lossCauses.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">Sem perdas registradas.</p>
                    ) : (
                      <div className="space-y-2">
                        {lossCauses.map((c) => (
                          <div key={c.id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-foreground truncate">{c.label}</span>
                              <span className="font-mono tabular-nums text-destructive shrink-0">
                                {c.count}x · {fmtUsd(c.pnl)}
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                              <div
                                className="h-full bg-destructive rounded-full transition-all"
                                style={{
                                  width: `${Math.max(8, (c.count / maxCauseCount) * 100)}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                    <p className="px-3 py-1.5 text-[11px] font-semibold bg-muted/20 text-muted-foreground">
                      Fluxo |OFI|
                    </p>
                    <BucketRow
                      label="Fraco (<0.48)"
                      stats={learningProfile.featureBuckets.ofiBand.fraco}
                    />
                    <BucketRow
                      label="Moderado (0.48–0.62)"
                      stats={learningProfile.featureBuckets.ofiBand.moderado}
                    />
                    <BucketRow
                      label="Forte (≥0.62)"
                      stats={learningProfile.featureBuckets.ofiBand.forte}
                    />
                  </div>
                  <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                    <p className="px-3 py-1.5 text-[11px] font-semibold bg-muted/20 text-muted-foreground">
                      Elasticidade |Z|
                    </p>
                    <BucketRow
                      label="Curto (<1.1σ)"
                      stats={learningProfile.featureBuckets.zBand.curto}
                    />
                    <BucketRow
                      label="Ótimo (1.1–2.0σ)"
                      stats={learningProfile.featureBuckets.zBand.otimo}
                    />
                    <BucketRow
                      label="Esticado (≥2.0σ)"
                      stats={learningProfile.featureBuckets.zBand.esticado}
                    />
                  </div>
                  <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                    <p className="px-3 py-1.5 text-[11px] font-semibold bg-muted/20 text-muted-foreground">
                      Vol-of-Vol
                    </p>
                    <BucketRow
                      label="Calmo (<0.9x)"
                      stats={learningProfile.featureBuckets.volBand.calmo}
                    />
                    <BucketRow
                      label="Normal (0.9–1.4x)"
                      stats={learningProfile.featureBuckets.volBand.normal}
                    />
                    <BucketRow
                      label="Elevado (≥1.4x)"
                      stats={learningProfile.featureBuckets.volBand.elevado}
                    />
                  </div>
                  <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                    <p className="px-3 py-1.5 text-[11px] font-semibold bg-muted/20 text-muted-foreground">
                      Por Estratégia
                    </p>
                    <BucketRow
                      label="Impulso"
                      stats={learningProfile.featureBuckets.strategy.IMPULSE_CONTINUATION}
                    />
                    <BucketRow
                      label="Snapback"
                      stats={learningProfile.featureBuckets.strategy.SNAPBACK_REVERSION}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Diário de Autópsias Recentes */}
        {learningProfile.recentAutopsies.length > 0 && (
          <div className="border border-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2 border-b border-border bg-muted/30 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-foreground">
                Diário de Autópsias ({filteredAutopsies.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <ToggleGroup
                  type="single"
                  value={feedFilter}
                  onValueChange={(v) => {
                    if (v === 'all' || v === 'live' || v === 'lost' || v === 'won') {
                      setFeedFilter(v);
                    }
                  }}
                  size="sm"
                  className="border border-border rounded-md p-0.5 bg-background"
                >
                  <ToggleGroupItem value="all" className="h-6 px-2 text-[11px]">
                    Todas
                  </ToggleGroupItem>
                  <ToggleGroupItem value="live" className="h-6 px-2 text-[11px]">
                    Ao Vivo
                  </ToggleGroupItem>
                  <ToggleGroupItem value="won" className="h-6 px-2 text-[11px]">
                    Lucros
                  </ToggleGroupItem>
                  <ToggleGroupItem value="lost" className="h-6 px-2 text-[11px]">
                    Perdas
                  </ToggleGroupItem>
                </ToggleGroup>

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onExportJson(symbol)}
                  className="h-6 px-2 text-[11px]"
                >
                  <Download className="h-3 w-3" />
                  JSON
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => onResetAssetLearning(symbol)}
                  className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                >
                  Limpar {symbol}
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={onResetAllLearning}
                  className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                >
                  Limpar Tudo
                </Button>
              </div>
            </div>

            <div className="divide-y divide-border max-h-72 overflow-y-auto">
              {filteredAutopsies.length === 0 ? (
                <p className="p-4 text-xs text-muted-foreground text-center">
                  Nenhuma autópsia corresponde ao filtro selecionado.
                </p>
              ) : (
                filteredAutopsies.map((aut) => (
                  <div key={aut.id} className="px-3.5 py-2.5 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span
                          className={cn(
                            'font-mono font-semibold text-[11px]',
                            aut.outcome === 'WON'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : aut.outcome === 'LOST'
                                ? 'text-destructive'
                                : 'text-muted-foreground'
                          )}
                        >
                          {aut.outcome === 'WON' ? 'WIN' : aut.outcome === 'LOST' ? 'LOSS' : 'EMPATE'}{' '}
                          {fmtUsd(aut.pnl)}
                        </span>
                        <span className="text-[11px] font-mono text-muted-foreground">
                          {aut.source === 'LIVE' ? 'AO VIVO' : 'REPLAY'} · {aut.direction} ·{' '}
                          {aut.strategy === 'IMPULSE_CONTINUATION' ? 'Impulso' : 'Snapback'}
                        </span>
                        <span className="font-semibold text-foreground">
                          {aut.primaryCauseLabel}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                        VR4 {aut.fingerprint.vr4.toFixed(2)} · OFI {aut.fingerprint.ofiScore.toFixed(2)} · Z{' '}
                        {aut.fingerprint.zStretch.toFixed(2)}
                        {aut.mfeBps !== undefined && aut.maeBps !== undefined
                          ? ` · MFE +${aut.mfeBps.toFixed(1)} / MAE ${aut.maeBps.toFixed(1)}bps`
                          : ''}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-snug">{aut.lesson}</p>
                    {aut.secondaryCauseLabels && aut.secondaryCauseLabels.length > 0 && (
                      <p className="text-[11px] text-muted-foreground">
                        Secundárias: {aut.secondaryCauseLabels.join(' · ')}
                      </p>
                    )}
                    <p className="text-[11px] font-mono text-primary/90">
                      Ajuste: {aut.adjustmentSummary}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
