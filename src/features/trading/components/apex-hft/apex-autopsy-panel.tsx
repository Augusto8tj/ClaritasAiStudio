// /src/features/trading/components/apex-hft/apex-autopsy-panel.tsx
'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  ChevronDown,
  Database,
  Download,
  FileBarChart2,
  FlaskConical,
  RotateCcw,
  ShieldCheck,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  ADAPTIVE_OFFSET_BOUNDS,
  buildProfitLossDiagnosticReport,
  computePortfolioAllocationFactor,
  getEffectiveThresholds,
  hasActiveAdaptiveOffsets,
  type ApexAssetLearningProfile,
  type ApexBucketStats,
  type ApexCauseStat,
} from '@/features/trading/services/apex-adaptive-engine';
import type {
  ApexMonitoredAssetState,
  ApexRecalibrationIntervalMin,
  ApexStudyGranularity,
  ApexStudyHistoryDepth,
} from '@/features/trading/hooks/use-apex-hft-desk';
import {
  classifyApexAssetClass,
  formatApexDuration,
  getUtcSessionLabel,
  type ApexAdaptiveOffsets,
  type ApexDirectionToggle,
  type ApexProfile,
  type ApexStrategyToggle,
  type ApexUtcSession,
} from '@/features/trading/services/apex-hft-engine';
import type { ApexExternalMarketDataset } from '@/features/trading/services/apex-market-adapter';
import { ApexDiagnosticReportModal } from '@/features/trading/components/apex-hft/apex-diagnostic-report-modal';
import { cn } from '@/lib/utils';

interface ApexAutopsyPanelProps {
  symbol: string;
  baseProfile: ApexProfile;
  learningProfile: ApexAssetLearningProfile;
  radarSymbols: string[];
  assetStates: ApexMonitoredAssetState[];
  learningProfilesBySymbol: Record<string, ApexAssetLearningProfile>;
  onFocusSymbol: (symbol: string) => void;
  autoRegulationEnabled: boolean;
  onToggleAutoRegulation: (enabled: boolean) => void;
  studyGranularity: ApexStudyGranularity;
  onChangeStudyGranularity: (g: ApexStudyGranularity) => void;
  studyHistoryDepth: ApexStudyHistoryDepth;
  onChangeStudyHistoryDepth: (d: ApexStudyHistoryDepth) => void;
  onToggleStrategy: (symbol: string, strategy: keyof ApexStrategyToggle, enabled: boolean) => void;
  onToggleDirection: (symbol: string, direction: keyof ApexDirectionToggle, enabled: boolean) => void;
  onResumeFromDrift: (symbol: string) => void;
  onToggleBlockedUtcSession: (symbol: string, session: ApexUtcSession) => void;
  portfolioAllocationEnabled: boolean;
  sessionFilterEnabled: boolean;
  autoRecalibrationIntervalMin: ApexRecalibrationIntervalMin;
  lastAutoRecalibrationAt: string | null;
  onRunStudy: (symbol: string) => void;
  onRunAllStudies: () => void;
  onRevertToBaseline: (symbol: string) => void;
  onResetAssetLearning: (symbol: string) => void;
  onResetAllLearning: () => void;
  onExportJson: (symbol: string) => void;
  onExportAllJson: () => void;
  isStudying: boolean;
  studyProgressLabel: string | null;
  studyError: string | null;
  isConnected: boolean;
  watchedCount: number;
  activeAdaptiveAssetsCount: number;
  externalDatasets?: ApexExternalMarketDataset[];
  isImportingExternal?: boolean;
  externalImportError?: string | null;
  onImportExternalFiles?: (files: File[]) => void;
  onRunExternalDatasetStudy?: (datasetId: string) => void;
  onRemoveExternalDataset?: (datasetId: string) => void;
}

function fmtUsd(value: number | undefined | null): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe).toFixed(2);
  if (safe > 0) return `+$${abs}`;
  if (safe < 0) return `-$${abs}`;
  return `$${abs}`;
}

function fmtDelta(value: number | undefined | null, digits = 3): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  if (Math.abs(safe) < 0.0005) return '0';
  return `${safe > 0 ? '+' : ''}${safe.toFixed(digits)}`;
}

function fmtPct(ratio: number | undefined | null): string {
  const safe = typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : 0;
  return `${(safe * 100).toFixed(1)}%`;
}

function fmtFixed(value: number | undefined | null, digits: number, fallback = '—'): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : fallback;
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
  radarSymbols,
  assetStates,
  learningProfilesBySymbol,
  onFocusSymbol,
  autoRegulationEnabled,
  onToggleAutoRegulation,
  studyGranularity,
  onChangeStudyGranularity,
  studyHistoryDepth,
  onChangeStudyHistoryDepth,
  onToggleStrategy,
  onToggleDirection,
  onResumeFromDrift,
  onToggleBlockedUtcSession,
  portfolioAllocationEnabled,
  sessionFilterEnabled,
  autoRecalibrationIntervalMin,
  lastAutoRecalibrationAt,
  onRunStudy,
  onRunAllStudies,
  onRevertToBaseline,
  onResetAssetLearning,
  onResetAllLearning,
  onExportJson,
  onExportAllJson,
  isStudying,
  studyProgressLabel,
  studyError,
  isConnected,
  watchedCount,
  activeAdaptiveAssetsCount,
  externalDatasets = [],
  isImportingExternal = false,
  externalImportError = null,
  onImportExternalFiles,
  onRunExternalDatasetStudy,
  onRemoveExternalDataset,
}: ApexAutopsyPanelProps) {
  const [insightTab, setInsightTab] = useState<'causes' | 'buckets'>('causes');
  const [labScope, setLabScope] = useState<'radar' | 'focused'>('radar');
  const [reportOpen, setReportOpen] = useState(false);
  const [exportAssetOpen, setExportAssetOpen] = useState(false);
  const [feedFilter, setFeedFilter] = useState<'all' | 'live' | 'lost' | 'won'>('all');
  const externalFileInputRef = useRef<HTMLInputElement | null>(null);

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
  const focusedAssetClass = classifyApexAssetClass(symbol);
  const focusedAlloc = useMemo(
    () => computePortfolioAllocationFactor(learningProfile, portfolioAllocationEnabled),
    [learningProfile, portfolioAllocationEnabled]
  );

  const radarSummaryReport = useMemo(
    () =>
      buildProfitLossDiagnosticReport(radarSymbols, learningProfilesBySymbol, {
        scopeSymbol: labScope === 'focused' ? symbol : null,
        sourceFilter: 'ALL',
      }),
    [radarSymbols, learningProfilesBySymbol, labScope, symbol]
  );

  const radarOosRows = useMemo(() => {
    return radarSymbols.map((sym) => {
      const prof = learningProfilesBySymbol[sym];
      const alloc = computePortfolioAllocationFactor(prof, portfolioAllocationEnabled);
      return {
        symbol: sym,
        status: prof?.status ?? 'BASELINE',
        study: prof?.lastStudy ?? null,
        totalAutopsies: prof?.totalAutopsies ?? 0,
        optimalDurationTicks: prof?.optimalDurationTicks,
        optimalDurationUnit: prof?.optimalDurationUnit ?? 't',
        optimalDurationValue: prof?.optimalDurationValue ?? prof?.optimalDurationTicks,
        portfolioScore: alloc.portfolioScore,
        allocationMultiplier: alloc.allocationMultiplier,
      };
    });
  }, [radarSymbols, learningProfilesBySymbol, portfolioAllocationEnabled]);

  const studiedRadarCount = useMemo(
    () => radarOosRows.filter((r) => r.study !== null).length,
    [radarOosRows]
  );

  const radarTotalAutopsies = useMemo(
    () => radarOosRows.reduce((sum, r) => sum + r.totalAutopsies, 0),
    [radarOosRows]
  );

  const exportableAssets = useMemo(() => {
    const symbolSet = new Set<string>([
      symbol,
      ...radarSymbols,
      ...Object.keys(learningProfilesBySymbol),
    ]);
    return Array.from(symbolSet)
      .filter(Boolean)
      .map((sym) => {
        const prof = learningProfilesBySymbol[sym];
        const recorded = prof?.recentAutopsies?.length ?? 0;
        const live = prof?.recentAutopsies?.filter((a) => a.source === 'LIVE').length ?? 0;
        return {
          symbol: sym,
          totalAutopsies: prof?.totalAutopsies ?? recorded,
          recordedCount: recorded,
          liveCount: live,
          wins: prof?.wins ?? 0,
          losses: prof?.losses ?? 0,
        };
      })
      .sort((a, b) => {
        if (a.symbol === symbol) return -1;
        if (b.symbol === symbol) return 1;
        return b.totalAutopsies - a.totalAutopsies || a.symbol.localeCompare(b.symbol);
      });
  }, [symbol, radarSymbols, learningProfilesBySymbol]);

  const allAssetsAutopsiesCount = useMemo(
    () => exportableAssets.reduce((sum, item) => sum + item.totalAutopsies, 0),
    [exportableAssets]
  );

  const { winCauses, lossCauses, maxCauseCount, activeBuckets, diagnosticTotalAutopsies } =
    useMemo(() => {
      const wins = radarSummaryReport.winCauses
        .filter((c) => c.count > 0)
        .slice(0, 5)
        .map<ApexCauseStat>((c) => ({
          id: c.id,
          label: c.label,
          polarity: 'WIN',
          count: c.count,
          pnl: c.totalPnL,
        }));
      const losses = radarSummaryReport.lossCauses
        .filter((c) => c.count > 0)
        .slice(0, 6)
        .map<ApexCauseStat>((c) => ({
          id: c.id,
          label: c.label,
          polarity: 'LOSS',
          count: c.count,
          pnl: c.totalPnL,
        }));
      const maxCount = Math.max(1, ...wins.map((w) => w.count), ...losses.map((l) => l.count));
      return {
        winCauses: wins,
        lossCauses: losses,
        maxCauseCount: maxCount,
        activeBuckets: radarSummaryReport.featureBuckets,
        diagnosticTotalAutopsies: radarSummaryReport.totalAutopsies,
      };
    }, [radarSummaryReport]);

  const scopedAutopsies = useMemo(() => {
    if (labScope === 'focused') {
      return learningProfile.recentAutopsies;
    }
    const merged = radarSymbols.flatMap(
      (sym) => learningProfilesBySymbol[sym]?.recentAutopsies ?? []
    );
    return merged.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 80);
  }, [labScope, learningProfile.recentAutopsies, radarSymbols, learningProfilesBySymbol]);

  const filteredAutopsies = useMemo(() => {
    return scopedAutopsies.filter((item) => {
      if (feedFilter === 'live') return item.source === 'LIVE';
      if (feedFilter === 'lost') return item.outcome === 'LOST';
      if (feedFilter === 'won') return item.outcome === 'WON';
      return true;
    });
  }, [scopedAutopsies, feedFilter]);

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
      {/* Cabeçalho do Laboratório — 2 Faixas Equilibradas e 100% Responsivas */}
      <div className="p-4 sm:p-5 border-b border-border space-y-3.5">
        {/* Faixa 1: Identidade do Laboratório + Ações Primárias */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
              aria-hidden="true"
            >
              <BrainCircuit className="h-4 w-4" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h2 className="text-base font-semibold font-headline tracking-tight text-foreground">
                  Laboratório de Autópsia &amp; Auto-Regulação
                </h2>
                <span className={cn('text-xs font-mono tabular-nums font-medium', statusMeta.className)}>
                  {labScope === 'radar'
                    ? `${activeAdaptiveAssetsCount}/${watchedCount} calibrado${activeAdaptiveAssetsCount === 1 ? '' : 's'} · ${radarTotalAutopsies} autópsia${radarTotalAutopsies === 1 ? '' : 's'}`
                    : `${symbol} · ${statusMeta.label}`}
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                Validação Walk-Forward 60/40 profunda ({studyGranularity === 'ticks' ? (studyHistoryDepth === 'deep' ? '18.000 ticks / 20.000 velas 1m em reais' : '8.000 ticks / 6.000 velas 1m') : (studyHistoryDepth === 'deep' ? '20.000 velas 1m' : '6.000 velas 1m')}) adaptada às regras da Deriv por ativo. Foco:{' '}
                <span className="font-mono text-foreground">{symbol}</span>.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="default"
              onClick={onRunAllStudies}
              disabled={isStudying || !isConnected || watchedCount === 0}
              className="h-9 px-3.5 text-xs font-medium whitespace-nowrap shrink-0 w-full sm:w-auto"
            >
              <FlaskConical className="h-3.5 w-3.5 shrink-0" />
              {isStudying
                ? studyProgressLabel || 'Estudando Radar...'
                : `Estudar Todos (${watchedCount})`}
            </Button>

            <div className="grid grid-cols-2 sm:flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onRunStudy(symbol)}
                disabled={isStudying || !isConnected}
                className="h-9 px-3 text-xs font-medium whitespace-nowrap shrink-0"
              >
                {isStudying && studyProgressLabel?.includes(symbol)
                  ? studyProgressLabel
                  : `Só ${symbol}`}
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setReportOpen(true)}
                className="h-9 px-3 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <FileBarChart2 className="h-3.5 w-3.5 shrink-0" />
                Relatório
              </Button>
            </div>
          </div>
        </div>

        {/* Faixa 2: Escopo Unificado + Granularidade + Auto-Regulação */}
        <div className="pt-3 border-t border-border/60 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                Escopo
              </span>
              <ToggleGroup
                type="single"
                value={labScope}
                onValueChange={(v) => {
                  if (v === 'radar' || v === 'focused') setLabScope(v);
                }}
                size="sm"
                aria-label="Escopo do Laboratório"
                className="border border-border/60 rounded-lg p-1 bg-muted/60"
              >
                <ToggleGroupItem value="radar" className="h-7 px-2.5 text-xs whitespace-nowrap">
                  Todo o Radar ({radarSymbols.length})
                </ToggleGroupItem>
                <ToggleGroupItem value="focused" className="h-7 px-2.5 text-xs font-mono whitespace-nowrap">
                  {symbol}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                Base
              </span>
              <ToggleGroup
                type="single"
                value={studyGranularity}
                onValueChange={(v) => {
                  if (v === 'ticks' || v === '1m') onChangeStudyGranularity(v);
                }}
                size="sm"
                aria-label="Base histórica do estudo"
                className="border border-border/60 rounded-lg p-1 bg-muted/60"
              >
                <ToggleGroupItem value="ticks" className="h-7 px-2.5 text-xs whitespace-nowrap">
                  Ticks Reais
                </ToggleGroupItem>
                <ToggleGroupItem value="1m" className="h-7 px-2.5 text-xs whitespace-nowrap">
                  Velas 1m
                </ToggleGroupItem>
              </ToggleGroup>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                Profundidade
              </span>
              <ToggleGroup
                type="single"
                value={studyHistoryDepth}
                onValueChange={(v) => {
                  if (v === 'standard' || v === 'deep') onChangeStudyHistoryDepth(v);
                }}
                size="sm"
                aria-label="Profundidade do histórico"
                className="border border-border/60 rounded-lg p-1 bg-muted/60"
              >
                <ToggleGroupItem value="standard" className="h-7 px-2.5 text-xs font-mono whitespace-nowrap">
                  {studyGranularity === 'ticks' ? 'Padrão (8k / 6k 1m)' : 'Padrão (6k 1m)'}
                </ToggleGroupItem>
                <ToggleGroupItem value="deep" className="h-7 px-2.5 text-xs font-mono whitespace-nowrap">
                  {studyGranularity === 'ticks' ? 'Profundo (18k / 20k 1m)' : 'Profundo (20k 1m)'}
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between md:justify-end gap-2 shrink-0">
            <div className="flex items-center justify-between gap-2.5 rounded-lg bg-muted/40 border border-border/50 px-3 py-1.5 flex-1 sm:flex-none">
              <Label
                htmlFor="apex-auto-regulation-switch"
                className="text-xs font-medium text-foreground cursor-pointer whitespace-nowrap"
              >
                Auto-Regulação
              </Label>
              <Switch
                id="apex-auto-regulation-switch"
                checked={autoRegulationEnabled}
                onCheckedChange={onToggleAutoRegulation}
              />
            </div>

            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => onRevertToBaseline(symbol)}
              disabled={!offsetsActive && learningProfile.status !== 'DRIFT_PAUSED'}
              className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap shrink-0"
              title={`Restaurar parâmetros baseline de ${symbol}`}
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              Baseline
            </Button>
          </div>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-5">
        {studyError && (
          <p role="alert" className="text-xs text-destructive">
            {studyError}
          </p>
        )}

        {/* Validador Offline de Históricos Externos (Forex Lab · Dukascopy / HistData / MT4 / Binance / BMV) */}
        {onImportExternalFiles && (
          <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <Database className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <h3 className="text-xs font-semibold text-foreground">
                      Histórico Externo &amp; Preparação BMV / Corretoras (CSV / ZIP)
                    </h3>
                    <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                      {externalDatasets.length} carregado{externalDatasets.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-relaxed">
                    Importe velas 1m (Dukascopy, HistData, MT4, Binance ou Yahoo/BMV — ex.: WALMEX, AMXL, IPC) e valide Walk-Forward OOS offline sem depender da Deriv.
                  </p>
                </div>
              </div>
              <div className="shrink-0">
                <input
                  ref={externalFileInputRef}
                  type="file"
                  accept=".csv,.zip,.txt"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    const files = e.target.files ? Array.from(e.target.files) : [];
                    if (files.length > 0) {
                      onImportExternalFiles(files);
                    }
                    e.target.value = '';
                  }}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isImportingExternal || isStudying}
                  onClick={() => externalFileInputRef.current?.click()}
                  className="h-8 px-3 text-xs whitespace-nowrap"
                >
                  <Upload className="h-3.5 w-3.5 shrink-0" />
                  {isImportingExternal ? 'Importando...' : 'Importar CSV / ZIP'}
                </Button>
              </div>
            </div>

            {externalImportError && (
              <p role="alert" className="text-xs text-destructive">
                {externalImportError}
              </p>
            )}

            {externalDatasets.length > 0 && (
              <div className="overflow-x-auto rounded-md border border-border bg-background">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                      <th className="py-1.5 px-2.5 text-left font-medium">Ativo</th>
                      <th className="py-1.5 px-2.5 text-left font-medium">Classe / Formato</th>
                      <th className="py-1.5 px-2.5 text-right font-medium">Velas 1m</th>
                      <th className="py-1.5 px-2.5 text-left font-medium">Veredito OOS</th>
                      <th className="py-1.5 px-2.5 text-right font-medium">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {externalDatasets.map((ds) => {
                      const dsStudy = learningProfilesBySymbol[ds.symbol]?.lastStudy;
                      const dsOos = dsStudy
                        ? dsStudy.promoted
                          ? dsStudy.adaptiveOOS
                          : dsStudy.baselineOOS
                        : null;
                      return (
                        <tr key={ds.id} className="hover:bg-muted/20">
                          <td className="py-2 px-2.5 font-mono font-semibold text-foreground whitespace-nowrap">
                            {ds.symbol}
                          </td>
                          <td className="py-2 px-2.5 text-muted-foreground whitespace-nowrap">
                            {ds.assetKind} · {ds.detectedFormat}
                            {ds.weekendFuse && ds.weekendFuse.gaps.length > 0
                              ? ` · ${ds.weekendFuse.gaps.length} fds${ds.weekendFuse.suspicious ? ' (fuso?)' : ''}`
                              : ''}
                          </td>
                          <td className="py-2 px-2.5 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                            {ds.candles.length.toLocaleString('pt-BR')}
                          </td>
                          <td className="py-2 px-2.5 font-mono tabular-nums whitespace-nowrap">
                            {dsStudy && dsOos ? (
                              <span
                                className={cn(
                                  'font-semibold',
                                  dsStudy.viabilityStatus === 'VIABLE_OOS'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : dsStudy.viabilityStatus === 'MARGINAL'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-destructive'
                                )}
                              >
                                {dsStudy.viabilityStatus === 'VIABLE_OOS'
                                  ? 'Viável'
                                  : dsStudy.viabilityStatus === 'MARGINAL'
                                    ? 'Marginal'
                                    : 'Sem Edge'}{' '}
                                ({fmtUsd(dsOos.netPnL)} · PF {dsOos.profitFactor.toFixed(2)})
                              </span>
                            ) : (
                              <span className="text-muted-foreground">Aguardando estudo</span>
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {onRunExternalDatasetStudy && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={isStudying}
                                  onClick={() => onRunExternalDatasetStudy(ds.id)}
                                  className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                                >
                                  Estudar OOS
                                </Button>
                              )}
                              {onRemoveExternalDataset && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => onRemoveExternalDataset(ds.id)}
                                  className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive"
                                  aria-label={`Remover ${ds.symbol}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Alerta de Drift Estatístico */}
        {((drift && (drift.status === 'DRIFT_DEMOTED' || drift.status === 'DRIFT_WARNING')) ||
          learningProfile.status === 'DRIFT_PAUSED') && (
          <div
            role="alert"
            className={cn(
              'rounded-lg border px-3.5 py-2.5 text-xs flex flex-wrap items-start justify-between gap-2.5',
              drift?.status === 'DRIFT_DEMOTED' || learningProfile.status === 'DRIFT_PAUSED'
                ? 'border-destructive/40 bg-destructive/10 text-foreground'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-300'
            )}
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <div className="space-y-0.5 min-w-0">
                <p className="font-semibold">
                  {learningProfile.status === 'DRIFT_PAUSED' || drift?.status === 'DRIFT_DEMOTED'
                    ? 'Pausa Automática por Drift Estatístico (Entradas Vetadas)'
                    : 'Aviso de Degradação Recente (Drift)'}
                </p>
                <p className="text-[11px] leading-snug">
                  {drift?.message ??
                    'O ativo foi pausado após degradação recente. Recalibre 70/30 ou retome em Baseline.'}
                </p>
              </div>
            </div>
            {learningProfile.status === 'DRIFT_PAUSED' && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onResumeFromDrift(symbol)}
                className="h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3 w-3 shrink-0" />
                Retomar em Baseline
              </Button>
            )}
          </div>
        )}

        {/* Perfil & Estratégias Ativas do Ativo em Foco */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-lg border border-border/80 bg-muted/25 px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs min-w-0">
            <span className="font-semibold text-foreground">
              Perfil <span className="font-mono">{symbol}</span>
            </span>
            <span className="text-border hidden sm:inline" aria-hidden="true">|</span>
            <span className="font-mono tabular-nums text-xs text-muted-foreground">
              Expiração:{' '}
              <strong className="text-foreground">
                {learningProfile.optimalDurationValue
                  ? `${formatApexDuration(learningProfile.optimalDurationValue, learningProfile.optimalDurationUnit ?? 't')} (OOS)`
                  : learningProfile.optimalDurationTicks
                    ? `${learningProfile.optimalDurationTicks}t (OOS)`
                    : 'Global'}
              </strong>
            </span>
            <span className="font-mono tabular-nums text-xs text-muted-foreground">
              Peso OOS:{' '}
              <strong className="text-foreground">
                {focusedAlloc.allocationMultiplier.toFixed(2)}x · Score {focusedAlloc.portfolioScore}
              </strong>
            </span>
            {autoRecalibrationIntervalMin > 0 && (
              <span className="font-mono tabular-nums text-xs text-muted-foreground">
                Rolling {autoRecalibrationIntervalMin}m
                {lastAutoRecalibrationAt
                  ? ` · últ. ${new Date(lastAutoRecalibrationAt).toLocaleTimeString('pt-BR', {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}`
                  : ''}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-4 shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-border/60">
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
                className="text-xs font-medium text-foreground cursor-pointer whitespace-nowrap"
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
                className="text-xs font-medium text-foreground cursor-pointer whitespace-nowrap"
              >
                Snapback
              </Label>
            </div>
            <span className="text-border hidden sm:inline" aria-hidden="true">|</span>
            <div className="flex items-center gap-2">
              <Switch
                id="apex-dir-call"
                checked={learningProfile.enabledDirections?.CALL ?? true}
                onCheckedChange={(checked) => onToggleDirection(symbol, 'CALL', checked)}
              />
              <Label
                htmlFor="apex-dir-call"
                className="text-xs font-mono font-medium text-emerald-600 dark:text-emerald-400 cursor-pointer whitespace-nowrap"
              >
                CALL
              </Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id="apex-dir-put"
                checked={learningProfile.enabledDirections?.PUT ?? true}
                onCheckedChange={(checked) => onToggleDirection(symbol, 'PUT', checked)}
              />
              <Label
                htmlFor="apex-dir-put"
                className="text-xs font-mono font-medium text-destructive cursor-pointer whitespace-nowrap"
              >
                PUT
              </Label>
            </div>
          </div>
        </div>

        {/* Faixa de Limiares Efetivos */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">
              Limiares Efetivos de <span className="font-mono">{symbol}</span>{' '}
              <span className="text-muted-foreground font-normal">
                · {autoRegulationEnabled ? 'Auto-Regulação Ativa' : 'Modo Observação'}
              </span>
            </span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {activeAdaptiveAssetsCount}/{watchedCount} ativo{watchedCount === 1 ? '' : 's'} calibrado{activeAdaptiveAssetsCount === 1 ? '' : 's'}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-px bg-border rounded-lg overflow-hidden border border-border">
            {offsetCards.map(({ key, currentText, digits }) => {
              const meta = ADAPTIVE_OFFSET_BOUNDS[key];
              const delta = autoRegulationEnabled ? learningProfile.offsets[key] : 0;
              const isShifted = Math.abs(delta) >= 0.001;
              return (
                <div key={key} className="bg-card p-3 space-y-0.5 min-w-0">
                  <p className="text-[11px] text-muted-foreground truncate">{meta.label}</p>
                  <p className="text-sm font-mono tabular-nums font-semibold text-foreground truncate">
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
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
          {/* Validação Walk-Forward 70/30 */}
          <div className="xl:col-span-6 border border-border rounded-lg overflow-hidden flex flex-col min-w-0">
            <div className="px-3.5 py-2.5 border-b border-border bg-muted/25 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                <h3 className="text-xs font-semibold text-foreground truncate">
                  Prova Real Fora da Amostra (30% Inéditas)
                </h3>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                {labScope === 'focused' && study
                  ? `${study.inSampleBars} / ${study.outOfSampleBars} ${study.granularity === 'ticks' ? 'ticks' : 'velas'}`
                  : `${studiedRadarCount}/${radarSymbols.length} estudados`}
              </span>
            </div>

            <div className="p-3.5 space-y-3 flex-1">
              {labScope === 'radar' ? (
                studiedRadarCount === 0 ? (
                  <div className="h-full flex flex-col justify-center space-y-2 py-5">
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Clique em{' '}
                      <strong className="text-foreground">Estudar Todos ({watchedCount})</strong>{' '}
                      para dissecar lucros e prejuízos nos 70% iniciais de todos os ativos do Radar
                      e validar os ajustes nos 30% finais com correção Holm-Bonferroni.
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Recomendação: mantenha <strong className="text-foreground">Ticks Reais</strong>{' '}
                      para espelhar a mesma granularidade da execução ao vivo.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-[11px] text-muted-foreground">
                      Clique em qualquer ativo abaixo para detalhar Baseline vs Auto-Ajustado.
                    </p>
                    <div className="overflow-x-auto border border-border rounded-lg">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/20 text-[11px] text-muted-foreground">
                            <th className="py-2 px-3 text-left font-medium">Ativo</th>
                            <th className="py-2 px-2.5 text-left font-medium">Veredito OOS</th>
                            <th className="py-2 px-2.5 text-right font-medium">Horizonte · Peso</th>
                            <th className="py-2 px-2.5 text-right font-medium">Trades · WR</th>
                            <th className="py-2 px-2.5 text-right font-medium">Holm</th>
                            <th className="py-2 px-3 text-right font-medium">P&amp;L OOS</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border font-mono tabular-nums">
                          {radarOosRows.map((row) => {
                            const s = row.study;
                            const holmVal =
                              s?.batchHolmAdjustedPValue ?? s?.holmAdjustedPValue;
                            const oosPnL = s
                              ? s.promoted
                                ? s.adaptiveOOS.netPnL
                                : s.baselineOOS.netPnL
                              : 0;
                            const oosTrades = s
                              ? s.promoted
                                ? s.adaptiveOOS.totalTrades
                                : s.baselineOOS.totalTrades
                              : 0;
                            const oosWr = s
                              ? s.promoted
                                ? s.adaptiveOOS.winRate
                                : s.baselineOOS.winRate
                              : 0;
                            const horizonText = row.optimalDurationValue
                              ? formatApexDuration(row.optimalDurationValue, row.optimalDurationUnit)
                              : 'Glob';
                            return (
                              <tr
                                key={row.symbol}
                                onClick={() => {
                                  onFocusSymbol(row.symbol);
                                  setLabScope('focused');
                                }}
                                className={cn(
                                  'cursor-pointer transition-colors hover:bg-accent/50',
                                  row.symbol === symbol && 'bg-primary/[0.04]'
                                )}
                              >
                                <td className="py-2 px-3 font-semibold text-foreground whitespace-nowrap">
                                  {row.symbol}
                                </td>
                                <td className="py-2 px-2.5 font-sans whitespace-nowrap">
                                  {!s ? (
                                    <span className="text-muted-foreground">Pendente</span>
                                  ) : s.promoted ? (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                                      Promovido
                                      {s.autoDisabledStrategy ? ' (Ablação)' : ''}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">Baseline</span>
                                  )}
                                </td>
                                <td className="py-2 px-2.5 text-right text-muted-foreground whitespace-nowrap">
                                  {horizonText} ·{' '}
                                  <span className="text-foreground">{row.allocationMultiplier.toFixed(2)}x</span>
                                </td>
                                <td className="py-2 px-2.5 text-right text-foreground whitespace-nowrap">
                                  {s ? `${oosTrades}t · ${fmtPct(oosWr)}` : '—'}
                                </td>
                                <td className="py-2 px-2.5 text-right text-muted-foreground whitespace-nowrap">
                                  {s ? fmtFixed(holmVal, 3) : '—'}
                                </td>
                                <td
                                  className={cn(
                                    'py-2 px-3 text-right font-semibold whitespace-nowrap',
                                    !s
                                      ? 'text-muted-foreground'
                                      : oosPnL >= 0
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-destructive'
                                  )}
                                >
                                  {s ? fmtUsd(oosPnL) : '—'}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              ) : !study ? (
                <div className="h-full flex flex-col justify-center space-y-2 py-4">
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    <strong className="text-foreground">{symbol}</strong> ainda não foi estudado.
                    Clique em <strong className="text-foreground">Estudar Todos ({watchedCount})</strong>{' '}
                    ou <strong className="text-foreground">Só {symbol}</strong> para rodar o
                    Walk-Forward 70/30.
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
                    {study.promoted && study.autoDisabledStrategy && (
                      <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        Ablação automática aplicada:{' '}
                        {study.autoDisabledStrategy === 'IMPULSE_CONTINUATION'
                          ? 'Impulso desativado neste ativo'
                          : 'Snapback desativado neste ativo'}{' '}
                        por desempenho superior OOS.
                      </p>
                    )}
                    {study.promoted && study.autoDisabledDirection && (
                      <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        Assimetria direcional detectada: lado{' '}
                        <span className="font-mono">{study.autoDisabledDirection}</span> desativado
                        neste ativo por superioridade OOS.
                      </p>
                    )}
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
                            {fmtFixed(study.baselineOOS?.profitFactor, 2)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            {fmtFixed(study.adaptiveOOS?.profitFactor, 2)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            Expectância/trade
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground">
                            {fmtUsd(study.baselineOOS?.expectancyPerTrade)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            {fmtUsd(study.adaptiveOOS?.expectancyPerTrade)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            Drawdown Máx.
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground">
                            -${fmtFixed(study.baselineOOS?.maxDrawdown, 2, '0.00')}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            -${fmtFixed(study.adaptiveOOS?.maxDrawdown, 2, '0.00')}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                            p-valor / Holm ({study.multipleTestsCount ?? 10}x)
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-muted-foreground">
                            {fmtFixed(study.binomialPValue, 3)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-foreground font-semibold">
                            {fmtFixed(study.holmAdjustedPValue, 3)}
                          </td>
                        </tr>
                        {typeof study.batchHolmAdjustedPValue === 'number' &&
                          typeof study.batchMultipleTestsCount === 'number' && (
                            <tr>
                              <td className="py-1.5 px-2.5 font-sans text-muted-foreground">
                                Holm Lote Radar ({study.batchMultipleTestsCount}x)
                              </td>
                              <td className="py-1.5 px-2.5 text-right text-muted-foreground">
                                α=0.25
                              </td>
                              <td
                                className={cn(
                                  'py-1.5 px-2.5 text-right font-semibold',
                                  study.batchHolmAdjustedPValue <= 0.25
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                )}
                              >
                                {fmtFixed(study.batchHolmAdjustedPValue, 3)}
                              </td>
                            </tr>
                          )}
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

                  {/* Assinatura Microestrutural P10 / P50 / P90 (v8.0) */}
                  {study.microstructureProfile && study.microstructureProfile.sampleBars > 0 && (
                    <div className="rounded-lg border border-border bg-muted/20 p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-foreground">
                          Assinatura Microestrutural (P10 / P50 / P90)
                        </span>
                        <span className="font-mono tabular-nums text-muted-foreground">
                          {study.microstructureProfile.sampleBars.toLocaleString('pt-BR')} barras ·{' '}
                          MR {study.microstructureProfile.regimeSharePct.MEAN_REVERTING.toFixed(1)}% ·{' '}
                          TP {study.microstructureProfile.regimeSharePct.TREND_PERSISTENT.toFixed(1)}% ·{' '}
                          Ruído {study.microstructureProfile.regimeSharePct.PURE_NOISE.toFixed(1)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px] font-mono tabular-nums">
                        {[
                          { label: 'VR(4)', q: study.microstructureProfile.vr4, d: 2 },
                          { label: 'ρ1', q: study.microstructureProfile.lag1Autocorr, d: 2 },
                          { label: '|Z|', q: study.microstructureProfile.absZ, d: 2 },
                          { label: '|OFI|', q: study.microstructureProfile.absOfi, d: 2 },
                          { label: 'Vol', q: study.microstructureProfile.volRatio, d: 2 },
                          { label: 'Entropia', q: study.microstructureProfile.signEntropy, d: 3 },
                        ].map((m) => (
                          <div
                            key={`micro-${m.label}`}
                            className="rounded border border-border/70 bg-background px-2.5 py-1.5 space-y-0.5"
                          >
                            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                              <span className="font-sans font-medium text-foreground">{m.label}</span>
                              <span>P50 {m.q.p50.toFixed(m.d)}</span>
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {m.q.p10.toFixed(m.d)} — {m.q.p90.toFixed(m.d)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Placar de Candidatos Avaliados no Walk-Forward (v8.0) */}
                  {study.evaluatedCandidates && study.evaluatedCandidates.length > 0 && (
                    <div className="rounded-lg border border-border overflow-hidden">
                      <div className="px-3 py-2 bg-muted/25 border-b border-border flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-foreground">
                          Placar Walk-Forward ({study.evaluatedCandidates.length} candidatos)
                        </span>
                        <span className="font-mono text-muted-foreground">
                          IS 70% → OOS 30%
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11px]">
                          <thead>
                            <tr className="border-b border-border text-muted-foreground bg-muted/10">
                              <th className="text-left py-1.5 px-2.5 font-medium">Candidato</th>
                              <th className="text-right py-1.5 px-2 font-medium">Horiz.</th>
                              <th className="text-right py-1.5 px-2 font-medium">IS</th>
                              <th className="text-right py-1.5 px-2 font-medium">OOS</th>
                              <th className="text-right py-1.5 px-2.5 font-medium">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border font-mono tabular-nums">
                            {study.evaluatedCandidates.slice(0, 8).map((cand, idx) => (
                              <tr
                                key={`wf-cand-${idx}-${cand.label}`}
                                className={cn(
                                  cand.promoted && 'bg-emerald-500/[0.05]'
                                )}
                              >
                                <td className="py-1.5 px-2.5 font-sans text-foreground max-w-[165px] truncate">
                                  {cand.label}
                                </td>
                                <td className="py-1.5 px-2 text-right text-muted-foreground whitespace-nowrap">
                                  {cand.durationLabel} ·{' '}
                                  {cand.enabledStrategies.IMPULSE_CONTINUATION && cand.enabledStrategies.SNAPBACK_REVERSION
                                    ? 'Dual'
                                    : cand.enabledStrategies.IMPULSE_CONTINUATION
                                      ? 'IMP'
                                      : 'SB'}
                                </td>
                                <td className="py-1.5 px-2 text-right text-muted-foreground whitespace-nowrap">
                                  {cand.isTrades}t · {fmtPct(cand.isWinRate)} · {fmtUsd(cand.isPnL)}
                                </td>
                                <td className="py-1.5 px-2 text-right whitespace-nowrap">
                                  {typeof cand.oosTrades === 'number' ? (
                                    <span
                                      className={cn(
                                        'font-semibold',
                                        (cand.oosPnL ?? 0) >= 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-destructive'
                                      )}
                                    >
                                      {cand.oosTrades}t · {fmtPct(cand.oosWinRate)} · {fmtUsd(cand.oosPnL)}
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">—</span>
                                  )}
                                </td>
                                <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                                  {cand.promoted ? (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                      Promovido
                                    </span>
                                  ) : cand.selectedAsBest ? (
                                    <span className="text-primary font-semibold">
                                      Melhor IS
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Diagnóstico Win/Loss */}
          <div className="xl:col-span-6 border border-border rounded-lg overflow-hidden flex flex-col min-w-0">
            <div className="px-3.5 py-2.5 border-b border-border bg-muted/25 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Activity className="h-4 w-4 text-primary shrink-0" />
                <h3 className="text-xs font-semibold text-foreground truncate">
                  Diagnóstico de Lucros &amp; Prejuízos
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                  · {diagnosticTotalAutopsies}t
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <ToggleGroup
                  type="single"
                  value={insightTab}
                  onValueChange={(v) => {
                    if (v === 'causes' || v === 'buckets') setInsightTab(v);
                  }}
                  size="sm"
                  className="border border-border/60 rounded-md p-0.5 bg-background"
                >
                  <ToggleGroupItem value="causes" className="h-6 px-2.5 text-[11px] whitespace-nowrap">
                    Causas
                  </ToggleGroupItem>
                  <ToggleGroupItem value="buckets" className="h-6 px-2.5 text-[11px] whitespace-nowrap">
                    Faixas
                  </ToggleGroupItem>
                </ToggleGroup>

                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="text-xs font-medium text-primary hover:underline whitespace-nowrap"
                >
                  Relatório
                </button>
              </div>
            </div>

            <div className="p-3.5 flex-1">
              {diagnosticTotalAutopsies === 0 ? (
                <div className="py-5 space-y-2.5">
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Ainda não há autópsias registradas em{' '}
                    <strong className="text-foreground">
                      {labScope === 'radar'
                        ? `Todo o Radar (${radarSymbols.length} ativos)`
                        : symbol}
                    </strong>
                    . Clique em <strong className="text-foreground">Estudar Todos ({watchedCount})</strong>{' '}
                    ou finalize operações em Shadow/Demo para ver exatamente quais fatores geraram
                    lucro ou prejuízo.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setReportOpen(true)}
                    className="h-7 text-[11px]"
                  >
                    <FileBarChart2 className="h-3 w-3" />
                    Abrir Relatório &amp; Catálogo de Motivos
                  </Button>
                </div>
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
                      stats={activeBuckets.ofiBand.fraco}
                    />
                    <BucketRow
                      label="Moderado (0.48–0.62)"
                      stats={activeBuckets.ofiBand.moderado}
                    />
                    <BucketRow
                      label="Forte (≥0.62)"
                      stats={activeBuckets.ofiBand.forte}
                    />
                  </div>
                  <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                    <p className="px-3 py-1.5 text-[11px] font-semibold bg-muted/20 text-muted-foreground">
                      Elasticidade |Z|
                    </p>
                    <BucketRow
                      label="Curto (<1.1σ)"
                      stats={activeBuckets.zBand.curto}
                    />
                    <BucketRow
                      label="Ótimo (1.1–2.0σ)"
                      stats={activeBuckets.zBand.otimo}
                    />
                    <BucketRow
                      label="Esticado (≥2.0σ)"
                      stats={activeBuckets.zBand.esticado}
                    />
                  </div>
                  <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                    <p className="px-3 py-1.5 text-[11px] font-semibold bg-muted/20 text-muted-foreground">
                      Vol-of-Vol
                    </p>
                    <BucketRow
                      label="Calmo (<0.9x)"
                      stats={activeBuckets.volBand.calmo}
                    />
                    <BucketRow
                      label="Normal (0.9–1.4x)"
                      stats={activeBuckets.volBand.normal}
                    />
                    <BucketRow
                      label="Elevado (≥1.4x)"
                      stats={activeBuckets.volBand.elevado}
                    />
                  </div>
                  <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                    <p className="px-3 py-1.5 text-[11px] font-semibold bg-muted/20 text-muted-foreground">
                      Por Estratégia
                    </p>
                    <BucketRow
                      label="Impulso"
                      stats={activeBuckets.strategy.IMPULSE_CONTINUATION}
                    />
                    <BucketRow
                      label="Snapback"
                      stats={activeBuckets.strategy.SNAPBACK_REVERSION}
                    />
                  </div>
                  <div className="sm:col-span-2 border border-border rounded-lg divide-y divide-border overflow-hidden">
                    <div className="px-3 py-1.5 bg-muted/20 flex items-center justify-between gap-2">
                      <p className="text-[11px] font-semibold text-muted-foreground">
                        Janelas Horárias UTC (00–23h)
                      </p>
                      <span className="text-[10px] text-muted-foreground">
                        {focusedAssetClass === 'SYNTHETIC'
                          ? `${symbol}: sintético 24/7 (sem bloqueio UTC)`
                          : sessionFilterEnabled
                            ? `Clique para bloquear/liberar janela em ${symbol}`
                            : 'Filtro UTC desativado na Mesa de Risco'}
                      </span>
                    </div>
                    {(['ASIA', 'LONDON', 'NY_OVERLAP', 'OFF_HOURS'] as ApexUtcSession[]).map(
                      (sess) => {
                        const stats = activeBuckets.utcSession?.[sess] ?? {
                          wins: 0,
                          total: 0,
                          pnl: 0,
                        };
                        const isBlocked =
                          focusedAssetClass !== 'SYNTHETIC' &&
                          (learningProfile.blockedUtcSessions ?? []).includes(sess);
                        const wr = stats.total > 0 ? stats.wins / stats.total : 0;
                        return (
                          <div
                            key={sess}
                            className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={cn(
                                  'font-medium truncate',
                                  isBlocked ? 'line-through text-muted-foreground' : 'text-foreground'
                                )}
                              >
                                {getUtcSessionLabel(sess)}
                              </span>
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
                              {focusedAssetClass !== 'SYNTHETIC' && (
                                <button
                                  type="button"
                                  onClick={() => onToggleBlockedUtcSession(symbol, sess)}
                                  className={cn(
                                    'text-[10px] font-sans font-medium px-1.5 py-0.5 rounded border transition-colors whitespace-nowrap',
                                    isBlocked
                                      ? 'border-destructive/40 text-destructive hover:bg-destructive/10'
                                      : 'border-border text-muted-foreground hover:text-foreground'
                                  )}
                                >
                                  {isBlocked ? 'Bloqueada' : 'Liberada'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Diário de Autópsias Recentes (padrão: Todo o Radar) */}
        {scopedAutopsies.length > 0 && (
          <div className="border border-border rounded-lg overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-border bg-muted/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="text-xs font-semibold text-foreground truncate">
                  Diário de Autópsias
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                  · {labScope === 'radar' ? `Radar (${radarSymbols.length})` : symbol} · {filteredAutopsies.length}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
                <ToggleGroup
                  type="single"
                  value={feedFilter}
                  onValueChange={(v) => {
                    if (v === 'all' || v === 'live' || v === 'lost' || v === 'won') {
                      setFeedFilter(v);
                    }
                  }}
                  size="sm"
                  className="border border-border/60 rounded-md p-0.5 bg-background"
                >
                  <ToggleGroupItem value="all" className="h-6 px-2 text-[11px] whitespace-nowrap">
                    Todas
                  </ToggleGroupItem>
                  <ToggleGroupItem value="live" className="h-6 px-2 text-[11px] whitespace-nowrap">
                    Ao Vivo
                  </ToggleGroupItem>
                  <ToggleGroupItem value="won" className="h-6 px-2 text-[11px] whitespace-nowrap">
                    Lucros
                  </ToggleGroupItem>
                  <ToggleGroupItem value="lost" className="h-6 px-2 text-[11px] whitespace-nowrap">
                    Perdas
                  </ToggleGroupItem>
                </ToggleGroup>

                <div className="flex flex-wrap items-center gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={onExportAllJson}
                    className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                    title="Exportar JSON consolidado com todas as autópsias de todos os trades e todos os ativos"
                  >
                    <Download className="h-3 w-3 shrink-0" />
                    Todas ({allAssetsAutopsiesCount})
                  </Button>

                  <Popover open={exportAssetOpen} onOpenChange={setExportAssetOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                        title="Escolher um ativo específico para exportar apenas suas autópsias em JSON"
                      >
                        <Download className="h-3 w-3 shrink-0" />
                        <span>Por Ativo</span>
                        <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[min(92vw,280px)] p-0" align="end">
                      <div className="px-3 py-2 border-b border-border">
                        <p className="text-xs font-semibold text-foreground">
                          Exportar Autópsias por Ativo
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Escolha qual ativo deseja baixar em JSON.
                        </p>
                      </div>
                      <div className="max-h-60 overflow-y-auto divide-y divide-border/70">
                        {exportableAssets.map((item) => (
                          <button
                            key={`export-asset-${item.symbol}`}
                            type="button"
                            onClick={() => {
                              onExportJson(item.symbol);
                              setExportAssetOpen(false);
                            }}
                            className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs hover:bg-accent/60 transition-colors"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-semibold text-foreground">
                                {item.symbol}
                              </span>
                              {item.symbol === symbol && (
                                <span className="ml-1.5 text-[10px] text-primary font-medium">
                                  em foco
                                </span>
                              )}
                              <span className="block text-[10px] font-mono text-muted-foreground">
                                {item.wins}W / {item.losses}L
                                {item.liveCount > 0 ? ` · ${item.liveCount} ao vivo` : ''}
                              </span>
                            </div>
                            <span className="font-mono tabular-nums text-[11px] text-muted-foreground shrink-0">
                              {item.totalAutopsies}t
                            </span>
                          </button>
                        ))}
                      </div>
                    </PopoverContent>
                  </Popover>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onResetAssetLearning(symbol)}
                    className="h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive whitespace-nowrap"
                  >
                    Limpar {symbol}
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={onResetAllLearning}
                    className="h-7 px-2 text-[11px] text-muted-foreground hover:text-destructive whitespace-nowrap"
                  >
                    Limpar Tudo
                  </Button>
                </div>
              </div>
            </div>

            <div className="divide-y divide-border max-h-72 overflow-y-auto">
              {filteredAutopsies.length === 0 ? (
                <p className="p-4 text-xs text-muted-foreground text-center">
                  Nenhuma autópsia corresponde ao filtro selecionado.
                </p>
              ) : (
                filteredAutopsies.map((aut) => (
                  <div key={`${aut.symbol}_${aut.id}`} className="px-3.5 py-2.5 space-y-1 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => onFocusSymbol(aut.symbol)}
                          className="font-mono font-semibold text-[11px] text-foreground hover:text-primary hover:underline"
                        >
                          {aut.symbol}
                        </button>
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
                        VR4 {fmtFixed(aut.fingerprint?.vr4, 2)} · OFI {fmtFixed(aut.fingerprint?.ofiScore, 2)} · Z{' '}
                        {fmtFixed(aut.fingerprint?.zStretch, 2)}
                        {typeof aut.mfeBps === 'number' &&
                        Number.isFinite(aut.mfeBps) &&
                        typeof aut.maeBps === 'number' &&
                        Number.isFinite(aut.maeBps)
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

      <ApexDiagnosticReportModal
        open={reportOpen}
        onOpenChange={setReportOpen}
        focusedSymbol={symbol}
        radarSymbols={radarSymbols}
        assetStates={assetStates}
        learningProfilesBySymbol={learningProfilesBySymbol}
        onFocusSymbol={onFocusSymbol}
        onRunStudy={onRunStudy}
        onRunAllStudies={onRunAllStudies}
        isStudying={isStudying}
        isConnected={isConnected}
      />
    </section>
  );
}
