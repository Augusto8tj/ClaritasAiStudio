// /src/app/apex-hft-lab/page.tsx
'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  Flame,
  Gauge,
  History,
  Layers,
  Lock,
  Minus,
  OctagonX,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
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
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { DerivApiProviderV2, useDerivApiV2 } from '@/features/trading/hooks/use-deriv-api-v2';
import { AssetSelectorV2 } from '@/features/trading/components/deriv-trader/asset-selector-v2';
import { ApiStatusIndicatorV2 } from '@/features/trading/components/deriv-trader/ApiStatusIndicatorV2';
import { MarketChart } from '@/features/trading/components/deriv-trader/market-chart';
import {
  MAX_APEX_WATCHED_ASSETS,
  useApexHftDesk,
  type ApexExecutionMode,
} from '@/features/trading/hooks/use-apex-hft-desk';
import type { ApexProfile } from '@/features/trading/services/apex-hft-engine';
import { ApexAutopsyPanel } from '@/features/trading/components/apex-hft/apex-autopsy-panel';
import { ApexExecutionDiagnostics } from '@/features/trading/components/apex-hft/apex-execution-diagnostics';
import { cn } from '@/lib/utils';

function formatSignedUsd(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  if (value > 0) return `+$${abs}`;
  if (value < 0) return `-$${abs}`;
  return `$${abs}`;
}

function formatPct(ratio: number, digits = 1): string {
  return `${(ratio * 100).toFixed(digits)}%`;
}

const WATCHLIST_PRESETS = [
  { id: '1hz', label: 'Sintéticos 1HZ', symbols: ['1HZ10V', '1HZ25V', '1HZ50V', '1HZ100V'] },
  { id: 'vol', label: 'Volatilidade', symbols: ['R_10', 'R_25', 'R_50', 'R_75', 'R_100'] },
  { id: 'crypto', label: 'Cripto 24/7', symbols: ['cryBTCUSD', 'cryETHUSD', '1HZ10V', 'R_100'] },
];

function ApexHftWorkspace() {
  const {
    activeSymbol,
    setActiveSymbol,
    assetGroups,
    isAssetsLoading,
    chartData,
    isChartLoading,
    chartError,
    chartType,
    setChartType,
    timePeriod,
    setTimePeriod,
    operationsLog,
    tradeAnnotations,
    accountType,
    setAccountType,
    isConnected,
  } = useDerivApiV2();

  const {
    config,
    updateConfig,
    mode,
    setMode,
    isRunning,
    toggleRunning,
    emergencyStop,
    resetSession,
    statusMessage,
    lastGuardBlock,
    dataSourceLabel,
    snapshot,
    decision,
    sessionStats,
    effectiveBalance,
    ledger,
    equityHistory,
    selectedSymbols,
    armedSymbols,
    maxConcurrentPositions,
    setMaxConcurrentPositions,
    correlationGuardEnabled,
    setCorrelationGuardEnabled,
    studyGranularity,
    setStudyGranularity,
    addMonitoredSymbol,
    removeMonitoredSymbol,
    toggleSymbolArmed,
    applyWatchlistPreset,
    focusSymbol,
    assetStates,
    focusedAssetState,
    pausedByLossSymbols,
    setAssetLossPauseRule,
    applyLossPauseToAll,
    resumeAssetFromLossPause,
    resumeAllFromLossPause,
    setAssetStrategyEnabled,
    isProbingPayouts,
    probePayoutForSymbols,
    focusedExecutionMetrics,
    activeShadowPositions,
    totalOpenPositionsCount,
    backtestResult,
    backtestResultsBySymbol,
    isBacktesting,
    backtestProgressLabel,
    backtestError,
    runInstantBacktest,
    runAllBacktests,
    autoRegulationEnabled,
    toggleAutoRegulation,
    focusedLearningProfile,
    activeAdaptiveAssetsCount,
    isStudying,
    studyProgressLabel,
    studyError,
    runAdaptiveStudy,
    runAllAdaptiveStudies,
    revertAssetLearningToBaseline,
    resetAssetLearning,
    resetAllLearning,
    exportLedgerCsv,
    exportAutopsiesJson,
  } = useApexHftDesk();

  const [telemetryView, setTelemetryView] = useState<'micro' | 'equity'>('micro');
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'won' | 'lost' | 'open'>('all');
  const [ledgerSymbolScope, setLedgerSymbolScope] = useState<'all' | 'focused'>('all');
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [addAssetOpen, setAddAssetOpen] = useState(false);
  const [lossPauseOpen, setLossPauseOpen] = useState(false);

  const enabledLossPauseCount = useMemo(
    () => assetStates.filter((a) => a.lossPauseRule.enabled).length,
    [assetStates]
  );

  const winRate =
    sessionStats.totalTrades > 0 ? sessionStats.wins / sessionStats.totalTrades : 0;

  const filteredLedger = useMemo(() => {
    return ledger.filter((entry) => {
      if (ledgerFilter !== 'all' && entry.status !== ledgerFilter) return false;
      if (ledgerSymbolScope === 'focused' && entry.symbol !== focusedAssetState.symbol) return false;
      return true;
    });
  }, [ledger, ledgerFilter, ledgerSymbolScope, focusedAssetState.symbol]);

  const openPositionsList = useMemo(() => {
    if (mode === 'SHADOW') {
      return Object.values(activeShadowPositions);
    }
    return ledger.filter((l) => l.mode === 'DEMO_LIVE' && l.status === 'open');
  }, [mode, activeShadowPositions, ledger]);

  const rankedBacktests = useMemo(() => {
    return Object.values(backtestResultsBySymbol).sort((a, b) => b.netPnL - a.netPnL);
  }, [backtestResultsBySymbol]);

  const isFocusedInRadar = Boolean(
    activeSymbol && selectedSymbols.includes(activeSymbol)
  );

  const handleCopySummary = async () => {
    const lines = [
      `Apex HFT Desk Multi-Ativo · ${selectedSymbols.join(', ')} (${mode})`,
      `Sessão Global: ${sessionStats.totalTrades} trades | Acerto ${formatPct(winRate)} (Wilson 95%: ${formatPct(decision.wilsonLower95)}) | P&L ${formatSignedUsd(sessionStats.sessionPnL)}`,
      `Foco (${focusedAssetState.symbol}): ${snapshot.regimeLabel} | VR(4)=${snapshot.vr4.toFixed(2)} | ρ1=${snapshot.lag1Autocorr.toFixed(2)} | OFI=${snapshot.ofiScore.toFixed(2)} | Z=${snapshot.zStretch.toFixed(2)}`,
      backtestResult
        ? `Replay ${backtestResult.symbol} (${backtestResult.barsAnalyzed} velas 1m): ${backtestResult.totalTrades} trades | WR ${formatPct(backtestResult.winRate)} | PF ${backtestResult.profitFactor.toFixed(2)} | P&L ${formatSignedUsd(backtestResult.netPnL)} | Veredito: ${backtestResult.verdict}`
        : 'Replay Histórico: não executado no ativo em foco.',
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // ignora erro de clipboard
    }
  };

  const regimeColorClass =
    snapshot.regime === 'TREND_PERSISTENT'
      ? 'text-emerald-600 dark:text-emerald-400'
      : snapshot.regime === 'MEAN_REVERTING'
        ? 'text-primary'
        : snapshot.regime === 'VOL_SHOCK'
          ? 'text-destructive'
          : 'text-muted-foreground';

  return (
    <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-4 sm:space-y-5">
      {/* Cabeçalho Institucional — Layout em 2 Faixas Alinhadas e Responsivas */}
      <header
        data-tip="apex-hft-header"
        className="rounded-2xl border border-border/80 bg-card/85 backdrop-blur-sm p-4 sm:p-5 space-y-4 shadow-sm"
      >
        {/* Faixa 1: Identidade do Desk + Ações Primárias de Execução */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <span className="truncate">Suíte Quant Oficial</span>
              <span className="h-3 w-px bg-border shrink-0" aria-hidden="true" />
              <span className="truncate">Convexidade HFT Multi-Ativo</span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight font-headline text-foreground leading-none">
                Apex HFT Desk
              </h1>
              <span
                role="status"
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium leading-tight',
                  isRunning && isConnected
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-border bg-muted/50 text-muted-foreground'
                )}
              >
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full shrink-0',
                    isRunning && isConnected ? 'bg-emerald-500 animate-pulse' : 'bg-muted-foreground/60'
                  )}
                />
                {isRunning && isConnected
                  ? mode === 'SHADOW'
                    ? 'Shadow Ativo'
                    : 'Demo Live Ativo'
                  : 'Em Standby'}
              </span>
            </div>

            <p className="text-xs text-muted-foreground font-mono tabular-nums truncate">
              {dataSourceLabel}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 lg:shrink-0">
            {/* Controle de Pausa por Prejuízo Sequencial (Por Ativo) */}
            <Popover open={lossPauseOpen} onOpenChange={setLossPauseOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-tip="apex-hft-loss-pause"
                  className={cn(
                    'col-span-2 sm:col-span-1 h-9 gap-1.5 text-xs whitespace-nowrap shrink-0 justify-center',
                    pausedByLossSymbols.length > 0 &&
                      'border-amber-500/50 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15 dark:text-amber-300'
                  )}
                  title="Configurar pausa automática por prejuízo sequencial para cada ativo"
                >
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>Pausa Perdas</span>
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 font-mono tabular-nums text-[10px] font-semibold leading-none',
                      pausedByLossSymbols.length > 0
                        ? 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                        : enabledLossPauseCount > 0
                          ? 'bg-muted text-foreground'
                          : 'bg-muted text-muted-foreground'
                    )}
                  >
                    {pausedByLossSymbols.length > 0
                      ? `${pausedByLossSymbols.length} pausado${pausedByLossSymbols.length > 1 ? 's' : ''}`
                      : enabledLossPauseCount > 0
                        ? `${enabledLossPauseCount}/${selectedSymbols.length}`
                        : 'Off'}
                  </span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[min(94vw,420px)] p-0" align="end">
                <div className="p-3.5 border-b border-border space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <ShieldAlert className="h-4 w-4 text-primary shrink-0" />
                      <h3 className="text-sm font-semibold font-headline text-foreground truncate">
                        Pausa por Prejuízo Sequencial
                      </h3>
                    </div>
                    {pausedByLossSymbols.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={resumeAllFromLossPause}
                        className="h-7 px-2 text-[11px] shrink-0"
                      >
                        <RotateCcw className="h-3 w-3 mr-1" />
                        Retomar Todos
                      </Button>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    Defina por ativo quantas perdas seguidas pausam apenas aquele ativo, sem interromper os demais.
                  </p>
                </div>

                {/* Atalhos rápidos em lote */}
                <div className="px-3.5 py-2.5 bg-muted/30 border-b border-border flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-muted-foreground">Aplicar a todos:</span>
                    {[2, 3, 5].map((presetLimit) => (
                      <Button
                        key={presetLimit}
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          applyLossPauseToAll({ enabled: true, maxConsecutiveLosses: presetLimit })
                        }
                        className="h-6 px-2 text-[11px] font-mono tabular-nums"
                      >
                        {presetLimit}x
                      </Button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => applyLossPauseToAll({ enabled: true })}
                      className="h-6 px-2 text-[11px]"
                    >
                      Ligar todos
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => applyLossPauseToAll({ enabled: false })}
                      className="h-6 px-2 text-[11px] text-muted-foreground"
                    >
                      Desligar
                    </Button>
                  </div>
                </div>

                {/* Lista individual por ativo monitorado */}
                <div className="max-h-[300px] overflow-y-auto divide-y divide-border">
                  {assetStates.map((item) => (
                    <div
                      key={`loss-pause-${item.symbol}`}
                      className={cn(
                        'px-3.5 py-2.5 flex items-center justify-between gap-3',
                        item.isPausedByLossStreak && 'bg-amber-500/[0.06]'
                      )}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Switch
                          checked={item.lossPauseRule.enabled}
                          onCheckedChange={(checked) =>
                            setAssetLossPauseRule(item.symbol, { enabled: checked })
                          }
                          aria-label={`Ativar pausa por prejuízo sequencial em ${item.symbol}`}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-foreground truncate">
                              {item.label}
                            </span>
                            <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                              {item.symbol}
                            </span>
                          </div>
                          <p
                            className={cn(
                              'text-[11px] font-mono tabular-nums leading-tight mt-0.5',
                              item.isPausedByLossStreak
                                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                : 'text-muted-foreground'
                            )}
                          >
                            {!item.lossPauseRule.enabled
                              ? 'Pausa desativada'
                              : item.isPausedByLossStreak
                                ? `PAUSADO · ${item.consecutiveLosses}/${item.lossPauseRule.maxConsecutiveLosses} perdas`
                                : `Perdas seguidas: ${item.consecutiveLosses}/${item.lossPauseRule.maxConsecutiveLosses}`}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {item.isPausedByLossStreak && (
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => resumeAssetFromLossPause(item.symbol)}
                            className="h-7 px-2 text-[11px]"
                          >
                            Retomar
                          </Button>
                        )}
                        <div
                          className={cn(
                            'inline-flex items-center rounded-md border border-border bg-background',
                            !item.lossPauseRule.enabled && 'opacity-45 pointer-events-none'
                          )}
                        >
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            onClick={() =>
                              setAssetLossPauseRule(item.symbol, {
                                maxConsecutiveLosses: Math.max(
                                  1,
                                  item.lossPauseRule.maxConsecutiveLosses - 1
                                ),
                              })
                            }
                            disabled={item.lossPauseRule.maxConsecutiveLosses <= 1}
                            className="h-7 w-7 rounded-none rounded-l-md"
                            aria-label={`Diminuir limite de perdas de ${item.symbol}`}
                          >
                            <Minus className="h-3 w-3" />
                          </Button>
                          <span className="w-7 text-center font-mono tabular-nums text-xs font-semibold text-foreground">
                            {item.lossPauseRule.maxConsecutiveLosses}
                          </span>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            onClick={() =>
                              setAssetLossPauseRule(item.symbol, {
                                maxConsecutiveLosses: Math.min(
                                  10,
                                  item.lossPauseRule.maxConsecutiveLosses + 1
                                ),
                              })
                            }
                            disabled={item.lossPauseRule.maxConsecutiveLosses >= 10}
                            className="h-7 w-7 rounded-none rounded-r-md"
                            aria-label={`Aumentar limite de perdas de ${item.symbol}`}
                          >
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>

            <Button
              type="button"
              size="sm"
              onClick={toggleRunning}
              disabled={!isConnected || selectedSymbols.length === 0}
              className="h-9 w-full sm:w-auto whitespace-nowrap shrink-0"
              variant={isRunning ? 'secondary' : 'default'}
            >
              {isRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {isRunning
                ? 'Pausar'
                : mode === 'SHADOW'
                  ? `Shadow (${armedSymbols.length})`
                  : `Demo (${armedSymbols.length})`}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={emergencyStop}
              disabled={!isRunning && totalOpenPositionsCount === 0}
              className="h-9 w-full sm:w-auto whitespace-nowrap shrink-0"
              title="Parada imediata do motor e cancelamento das posições Shadow abertas"
            >
              <OctagonX className="h-4 w-4" />
              Kill-Switch
            </Button>
          </div>
        </div>

        {/* Faixa 2: Seletor de Ativo + Conexão + Conta + Banca (Mesma Linha de Base h-9) */}
        <div className="pt-3.5 border-t border-border/70 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0 w-full xl:w-auto">
            <div className="flex-1 xl:flex-none xl:w-[250px] min-w-0">
              <AssetSelectorV2
                selectedAsset={activeSymbol || ''}
                onAssetChange={(asset) => setActiveSymbol(asset)}
                assetGroups={assetGroups}
                isAssetsLoading={isAssetsLoading}
                className="w-full sm:w-full h-9 text-xs"
              />
            </div>
            {activeSymbol && !isFocusedInRadar && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => addMonitoredSymbol(activeSymbol)}
                className="h-9 text-xs whitespace-nowrap shrink-0"
                title={`Adicionar ${activeSymbol} ao Radar Multi-Ativo`}
              >
                <Plus className="h-3.5 w-3.5" />
                Fixar no Radar
              </Button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between xl:justify-end gap-2 w-full xl:w-auto">
            <div className="flex items-center justify-center sm:justify-start">
              <ApiStatusIndicatorV2 />
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2">
              <ToggleGroup
                type="single"
                value={accountType}
                onValueChange={(v) => {
                  if (v === 'demo' || v === 'real') setAccountType(v);
                }}
                size="sm"
                aria-label="Conta Deriv"
                className="h-9 border border-border rounded-lg p-1 bg-background shrink-0"
              >
                <ToggleGroupItem value="demo" className="text-xs px-2.5 h-7">
                  Demo
                </ToggleGroupItem>
                <ToggleGroupItem value="real" className="text-xs px-2.5 h-7">
                  Real
                </ToggleGroupItem>
              </ToggleGroup>

              <div className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-border/80 bg-muted/40 shrink-0">
                <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                  {mode === 'SHADOW' ? 'Banca Ref.' : `Saldo ${accountType.toUpperCase()}`}
                </span>
                <span className="h-3.5 w-px bg-border" aria-hidden="true" />
                <span className="text-xs sm:text-sm font-semibold font-mono tabular-nums text-foreground whitespace-nowrap">
                  {effectiveBalance !== null
                    ? `$${effectiveBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                    : '—'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Aviso de Trava / Guardrail */}
      {lastGuardBlock && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <p className="leading-snug">{lastGuardBlock}</p>
        </div>
      )}

      {/* Faixa de KPIs Globais + Foco */}
      <section
        aria-label="Indicadores da sessão Apex HFT"
        data-tip="apex-hft-kpis"
        className="bg-border border border-border rounded-xl overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-px"
      >
        <div className="bg-card p-4 flex flex-col justify-between gap-1.5 min-w-0">
          <p className="text-xs text-muted-foreground truncate">
            P&amp;L Global ({mode === 'SHADOW' ? 'Shadow' : 'Demo'})
          </p>
          <p
            className={cn(
              'text-2xl font-bold font-mono tabular-nums tracking-tight leading-8',
              sessionStats.sessionPnL > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : sessionStats.sessionPnL < 0
                  ? 'text-destructive'
                  : 'text-foreground'
            )}
          >
            {formatSignedUsd(sessionStats.sessionPnL)}
          </p>
          <p className="text-xs text-muted-foreground font-mono tabular-nums truncate">
            Pico {formatSignedUsd(sessionStats.peakPnL)} ·{' '}
            {decision.hwmFloor !== null
              ? `Piso HWM ${formatSignedUsd(decision.hwmFloor)}`
              : `HWM arma em +$${(config.dailyProfitTarget * 0.4).toFixed(2)}`}
          </p>
        </div>

        <div className="bg-card p-4 flex flex-col justify-between gap-1.5 min-w-0">
          <p className="text-xs text-muted-foreground truncate">Acerto Global &amp; Wilson 95%</p>
          <p className="text-2xl font-bold font-mono tabular-nums tracking-tight leading-8 text-foreground">
            {sessionStats.totalTrades > 0 ? formatPct(winRate) : '—'}
          </p>
          <p className="text-xs text-muted-foreground font-mono tabular-nums truncate">
            {sessionStats.wins}W / {sessionStats.losses}L · Wilson {formatPct(decision.wilsonLower95)} · BE{' '}
            {formatPct(decision.breakevenWinProb)}
          </p>
        </div>

        <div className="bg-card p-4 flex flex-col justify-between gap-1.5 min-w-0">
          <p className="text-xs text-muted-foreground truncate">Operações Simultâneas</p>
          <p className="text-2xl font-bold font-mono tabular-nums tracking-tight leading-8 text-foreground">
            {totalOpenPositionsCount} / {maxConcurrentPositions}
          </p>
          <p className="text-xs text-muted-foreground font-mono tabular-nums truncate">
            {armedSymbols.length}/{selectedSymbols.length} armados · Stake ${decision.recommendedStake.toFixed(2)} ({decision.stakeMultiplier.toFixed(2)}x)
          </p>
        </div>

        <div className="bg-card p-4 flex flex-col justify-between gap-1.5 min-w-0">
          <p className="text-xs text-muted-foreground truncate">
            Foco Atual · <span className="font-mono text-foreground">{focusedAssetState.symbol}</span>
          </p>
          <p className={cn('text-lg font-bold font-headline tracking-tight leading-8 truncate', regimeColorClass)}>
            {snapshot.regimeLabel}
          </p>
          <p className="text-xs text-muted-foreground font-mono tabular-nums truncate">
            VR4 {snapshot.vr4.toFixed(2)} · ρ1 {snapshot.lag1Autocorr.toFixed(2)} · OFI {snapshot.ofiScore >= 0 ? '+' : ''}
            {snapshot.ofiScore.toFixed(2)} · Vol {snapshot.volRatio.toFixed(2)}x
          </p>
        </div>
      </section>

      {/* Radar Multi-Ativo Simultâneo */}
      <section
        aria-label="Radar Multi-Ativo Simultâneo"
        data-tip="apex-hft-radar"
        className="bg-card border border-border rounded-xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-border flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-primary shrink-0" />
              <h2 className="text-sm font-semibold font-headline text-foreground">
                Radar Multi-Ativo Simultâneo ({selectedSymbols.length}/{MAX_APEX_WATCHED_ASSETS})
              </h2>
            </div>
            <p className="text-xs text-muted-foreground">
              Escolha quais ativos monitorar em paralelo, ative/silencie a execução individualmente e clique em qualquer linha para inspecionar no gráfico.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {WATCHLIST_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => applyWatchlistPreset(preset.symbols)}
                className="h-8 text-xs text-muted-foreground hover:text-foreground"
              >
                {preset.label}
              </Button>
            ))}

            <Popover open={addAssetOpen} onOpenChange={setAddAssetOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isAssetsLoading || selectedSymbols.length >= MAX_APEX_WATCHED_ASSETS}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Adicionar Ativo
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[min(92vw,320px)] p-0" align="end">
                <Command>
                  <CommandInput placeholder="Buscar ativo Deriv (ex: R_100, 1HZ50V, BTC)..." />
                  <CommandList>
                    <CommandEmpty>Nenhum ativo encontrado.</CommandEmpty>
                    {assetGroups.map((group) => (
                      <CommandGroup key={group.label} heading={group.label}>
                        {group.options.map((asset) => {
                          const selected = selectedSymbols.includes(asset.value);
                          return (
                            <CommandItem
                              key={asset.value}
                              value={`${asset.label} ${asset.value}`}
                              onSelect={() => {
                                if (selected) {
                                  removeMonitoredSymbol(asset.value);
                                } else {
                                  addMonitoredSymbol(asset.value);
                                }
                              }}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Check
                                  className={cn(
                                    'h-3.5 w-3.5 shrink-0',
                                    selected ? 'opacity-100 text-primary' : 'opacity-0'
                                  )}
                                />
                                <span className="truncate">{asset.label}</span>
                              </div>
                              <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                                {asset.value}
                              </span>
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    ))}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Cartões táteis para celular (iPhones / smartphones) */}
        <div className="sm:hidden divide-y divide-border">
          {assetStates.map((item) => {
            const activePos = item.openShadowPosition || item.openDemoEntry;
            const assetRegimeColor =
              item.snapshot.regime === 'TREND_PERSISTENT'
                ? 'text-emerald-600 dark:text-emerald-400'
                : item.snapshot.regime === 'MEAN_REVERTING'
                  ? 'text-primary'
                  : item.snapshot.regime === 'VOL_SHOCK'
                    ? 'text-destructive'
                    : 'text-muted-foreground';

            return (
              <div
                key={`mobile-${item.symbol}`}
                className={cn(
                  'p-3.5 space-y-2.5 transition-colors',
                  item.isFocused && 'bg-primary/[0.04]'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Switch
                      checked={item.isArmed}
                      onCheckedChange={() => toggleSymbolArmed(item.symbol)}
                      aria-label={`Armar execução em ${item.symbol}`}
                    />
                    <button
                      type="button"
                      onClick={() => focusSymbol(item.symbol)}
                      className="text-left min-w-0"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-semibold text-foreground truncate">
                          {item.label}
                        </span>
                        {item.isFocused && (
                          <span className="text-[10px] font-medium text-primary shrink-0">Em foco</span>
                        )}
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground block">
                        {item.symbol} · {item.tickCount} ticks {!item.marketIsOpen ? '· Fechado' : ''}
                      </span>
                    </button>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <p className="text-sm font-semibold text-foreground">
                      {item.snapshot.lastPrice > 0 ? item.snapshot.lastPrice.toFixed(4) : '—'}
                    </p>
                    <p
                      className={cn(
                        'text-[11px] font-semibold',
                        item.sessionPnL > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : item.sessionPnL < 0
                            ? 'text-destructive'
                            : 'text-muted-foreground'
                      )}
                    >
                      {item.sessionTrades > 0 ? `${formatSignedUsd(item.sessionPnL)} (${item.sessionTrades})` : '0 trades'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-lg bg-muted/35 p-2 text-[11px]">
                  <div>
                    <span className="text-muted-foreground block text-[10px]">Regime</span>
                    <span className={cn('font-semibold block truncate', assetRegimeColor)}>
                      {item.snapshot.regimeLabel}
                    </span>
                    <span className="font-mono text-muted-foreground">
                      VR4 {item.snapshot.vr4.toFixed(2)} · ρ1 {item.snapshot.lag1Autocorr.toFixed(2)}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[10px]">OFI · Sinal</span>
                    <span className="font-mono text-foreground block">
                      OFI {item.snapshot.ofiScore >= 0 ? '+' : ''}{item.snapshot.ofiScore.toFixed(2)} · Z {item.snapshot.zStretch >= 0 ? '+' : ''}{item.snapshot.zStretch.toFixed(2)}σ
                    </span>
                    <span
                      className={cn(
                        'font-mono truncate block',
                        item.isPausedByLossStreak
                          ? 'text-amber-700 dark:text-amber-400 font-semibold'
                          : 'text-muted-foreground'
                      )}
                    >
                      {item.isPausedByLossStreak
                        ? `Pausado (${item.consecutiveLosses}/${item.lossPauseRule.maxConsecutiveLosses} perdas)`
                        : item.openShadowPosition
                          ? `Shadow ${item.openShadowPosition.direction} (${item.openShadowPosition.ticksRemaining}t)`
                          : activePos
                            ? `Demo ${activePos.direction} ($${activePos.stake.toFixed(2)})`
                            : !item.isArmed
                              ? 'Silenciado'
                              : item.decision.direction === 'HOLD'
                                ? 'HOLD'
                                : `${item.decision.direction} +${(item.decision.netExpectedValuePerDollar * 100).toFixed(1)}%`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  {item.isPausedByLossStreak && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => resumeAssetFromLossPause(item.symbol)}
                      className="h-8 text-xs text-amber-800 dark:text-amber-300"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Retomar
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant={item.isFocused ? 'secondary' : 'outline'}
                    onClick={() => focusSymbol(item.symbol)}
                    className="h-8 text-xs flex-1"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    {item.isFocused ? 'No Gráfico' : 'Ver Gráfico'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={selectedSymbols.length <= 1}
                    onClick={() => removeMonitoredSymbol(item.symbol)}
                    className="h-8 px-2.5 text-xs text-muted-foreground hover:text-destructive"
                    aria-label={`Remover ${item.symbol} do radar`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Tabela institucional para tablet e desktop */}
        <div className="hidden sm:block overflow-x-auto touch-scroll-x">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground text-left bg-muted/30">
                <th className="py-2.5 px-4 font-medium">Operar</th>
                <th className="py-2.5 px-3 font-medium">Ativo</th>
                <th className="py-2.5 px-3 font-medium text-right">Preço · Ticks</th>
                <th className="py-2.5 px-3 font-medium">Regime (VR4 · ρ1)</th>
                <th className="py-2.5 px-3 font-medium text-right">OFI · Z-Stretch</th>
                <th className="py-2.5 px-3 font-medium">Sinal / Posição</th>
                <th className="py-2.5 px-3 font-medium text-right">Sessão</th>
                <th className="py-2.5 px-4 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {assetStates.map((item) => {
                const activePos = item.openShadowPosition || item.openDemoEntry;
                const assetRegimeColor =
                  item.snapshot.regime === 'TREND_PERSISTENT'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : item.snapshot.regime === 'MEAN_REVERTING'
                      ? 'text-primary'
                      : item.snapshot.regime === 'VOL_SHOCK'
                        ? 'text-destructive'
                        : 'text-muted-foreground';

                return (
                  <tr
                    key={item.symbol}
                    className={cn(
                      'transition-colors',
                      item.isFocused ? 'bg-primary/[0.04]' : 'hover:bg-accent/40'
                    )}
                  >
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <Switch
                        checked={item.isArmed}
                        onCheckedChange={() => toggleSymbolArmed(item.symbol)}
                        aria-label={`Armar execução em ${item.symbol}`}
                      />
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => focusSymbol(item.symbol)}
                        className="text-left group focus-visible:outline-none focus-visible:underline"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
                            {item.label}
                          </span>
                          {item.isFocused && (
                            <span className="text-[10px] font-medium text-primary">Em foco</span>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {item.symbol} {!item.marketIsOpen ? '· Fechado' : ''}
                        </span>
                      </button>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                      <span className="text-foreground font-medium">
                        {item.snapshot.lastPrice > 0 ? item.snapshot.lastPrice.toFixed(4) : '—'}
                      </span>
                      <span className="text-muted-foreground block text-[11px]">
                        {item.tickCount} ticks
                      </span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <span className={cn('font-medium block', assetRegimeColor)}>
                        {item.snapshot.regimeLabel}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-muted-foreground">
                        VR4 {item.snapshot.vr4.toFixed(2)} · ρ1 {item.snapshot.lag1Autocorr.toFixed(2)}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                      <span className="text-foreground">
                        {item.snapshot.ofiScore >= 0 ? '+' : ''}
                        {item.snapshot.ofiScore.toFixed(2)}
                      </span>
                      <span className="text-muted-foreground block text-[11px]">
                        Z {item.snapshot.zStretch >= 0 ? '+' : ''}
                        {item.snapshot.zStretch.toFixed(2)}σ
                      </span>
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {item.isPausedByLossStreak ? (
                        <div className="flex items-center gap-2">
                          <div className="font-mono tabular-nums">
                            <span className="font-semibold text-amber-700 dark:text-amber-400">
                              Pausado ({item.consecutiveLosses}/{item.lossPauseRule.maxConsecutiveLosses} perdas)
                            </span>
                            <span className="block text-[11px] text-muted-foreground">
                              Trava sequencial individual
                            </span>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => resumeAssetFromLossPause(item.symbol)}
                            className="h-6 px-2 text-[11px]"
                          >
                            Retomar
                          </Button>
                        </div>
                      ) : item.openShadowPosition ? (
                        <div className="font-mono tabular-nums">
                          <span
                            className={cn(
                              'font-semibold',
                              item.openShadowPosition.direction === 'CALL'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-destructive'
                            )}
                          >
                            Shadow {item.openShadowPosition.direction}
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            Restam {item.openShadowPosition.ticksRemaining}/{item.openShadowPosition.targetTicks}t · $
                            {item.openShadowPosition.stake.toFixed(2)}
                          </span>
                        </div>
                      ) : activePos ? (
                        <div className="font-mono tabular-nums">
                          <span className="font-semibold text-primary">
                            Demo {activePos.direction} aberta
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            ${activePos.stake.toFixed(2)}
                          </span>
                        </div>
                      ) : !item.isArmed ? (
                        <span className="text-muted-foreground">Silenciado (apenas radar)</span>
                      ) : item.decision.direction === 'HOLD' ? (
                        <div className="font-mono tabular-nums">
                          <span className="text-muted-foreground">HOLD · Sem gate</span>
                          {item.lossPauseRule.enabled && (
                            <span className="block text-[11px] text-muted-foreground/80">
                              Pausa: {item.consecutiveLosses}/{item.lossPauseRule.maxConsecutiveLosses} perdas
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="font-mono tabular-nums">
                          <span
                            className={cn(
                              'font-semibold',
                              item.decision.direction === 'CALL'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-destructive'
                            )}
                          >
                            {item.decision.direction} · EV +{(item.decision.netExpectedValuePerDollar * 100).toFixed(1)}%
                          </span>
                          <span className="block text-[11px] text-muted-foreground">
                            {item.decision.strategyLabel}
                          </span>
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                      <span
                        className={cn(
                          'font-semibold',
                          item.sessionPnL > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : item.sessionPnL < 0
                              ? 'text-destructive'
                              : 'text-muted-foreground'
                        )}
                      >
                        {item.sessionTrades > 0 ? formatSignedUsd(item.sessionPnL) : '—'}
                      </span>
                      <span className="block text-[11px] text-muted-foreground">
                        {item.sessionTrades} trades
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          size="icon"
                          variant={item.isFocused ? 'secondary' : 'ghost'}
                          onClick={() => focusSymbol(item.symbol)}
                          className="h-7 w-7"
                          title={`Inspecionar ${item.symbol} no gráfico`}
                          aria-label={`Inspecionar ${item.symbol} no gráfico`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={selectedSymbols.length <= 1}
                          onClick={() => removeMonitoredSymbol(item.symbol)}
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                          title={`Remover ${item.symbol} do radar`}
                          aria-label={`Remover ${item.symbol} do radar`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Workspace Principal 12 colunas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Coluna Esquerda (8 cols): Gráfico + Telemetria/Equity */}
        <div className="lg:col-span-8 space-y-5 min-w-0">
          {/* Gráfico Deriv Ao Vivo */}
          <section className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Activity className="h-4 w-4 text-primary shrink-0" />
                <h2 className="text-sm font-semibold font-headline text-foreground truncate">
                  Gráfico em Foco · {focusedAssetState.label} ({focusedAssetState.symbol})
                </h2>
              </div>
              <p className="text-xs text-muted-foreground truncate max-w-full sm:max-w-md">
                {statusMessage}
              </p>
            </div>

            {openPositionsList.length > 0 && (
              <div className="px-4 py-2.5 bg-primary/5 border-b border-border flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-mono tabular-nums">
                <span className="font-semibold text-foreground">
                  Posições em curso ({openPositionsList.length}/{maxConcurrentPositions}):
                </span>
                {mode === 'SHADOW'
                  ? Object.values(activeShadowPositions).map((pos) => (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => focusSymbol(pos.symbol)}
                        className="inline-flex items-center gap-1 hover:underline text-foreground"
                      >
                        {pos.direction === 'CALL' ? (
                          <ArrowUpRight className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5 text-destructive" />
                        )}
                        <span>
                          {pos.symbol} {pos.direction} ({pos.ticksRemaining}/{pos.targetTicks}t · ${pos.stake.toFixed(2)})
                        </span>
                      </button>
                    ))
                  : ledger
                      .filter((l) => l.mode === 'DEMO_LIVE' && l.status === 'open')
                      .map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          onClick={() => focusSymbol(pos.symbol)}
                          className="inline-flex items-center gap-1 hover:underline text-foreground"
                        >
                          {pos.direction === 'CALL' ? (
                            <ArrowUpRight className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <ArrowDownRight className="h-3.5 w-3.5 text-destructive" />
                          )}
                          <span>
                            {pos.symbol} {pos.direction} (${pos.stake.toFixed(2)})
                          </span>
                        </button>
                      ))}
              </div>
            )}

            <div className="p-3">
              <MarketChart
                activeSymbol={activeSymbol || ''}
                chartData={chartData}
                isChartLoading={isChartLoading}
                chartError={chartError}
                chartType={chartType}
                setChartType={setChartType}
                timePeriod={timePeriod}
                setTimePeriod={setTimePeriod}
                operations={operationsLog}
                indicators={null}
                tradeAnnotations={tradeAnnotations}
              />
            </div>
          </section>

          {/* Painel de Telemetria Estatística & Curva de Equity */}
          <section
            data-tip="apex-hft-telemetry"
            className="bg-card border border-border rounded-xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-primary shrink-0" />
                <h2 className="text-sm font-semibold font-headline text-foreground">
                  Diagnóstico Microestrutural ({focusedAssetState.symbol}) &amp; Equity Global
                </h2>
              </div>
              <ToggleGroup
                type="single"
                value={telemetryView}
                onValueChange={(v) => {
                  if (v === 'micro' || v === 'equity') setTelemetryView(v);
                }}
                size="sm"
                className="border border-border rounded-lg p-0.5"
              >
                <ToggleGroupItem value="micro" className="text-xs px-3 h-7">
                  Microestrutura &amp; Gates
                </ToggleGroupItem>
                <ToggleGroupItem value="equity" className="text-xs px-3 h-7">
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
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {gate.passed ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
                          )}
                          <span className="font-medium text-foreground truncate">{gate.label}</span>
                        </div>
                        <span className="font-mono tabular-nums text-muted-foreground text-right shrink-0">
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
                  manualPayoutPct={config.payoutPct}
                  probedPayout={focusedAssetState.probedPayout}
                  isProbingPayouts={isProbingPayouts}
                  onProbePayouts={() => void probePayoutForSymbols()}
                  executionMetrics={focusedExecutionMetrics}
                  vetoFunnel={focusedAssetState.vetoFunnel}
                  maxPeerCorrelation={focusedAssetState.maxPeerCorrelation}
                  isConnected={isConnected}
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
        </div>

        {/* Coluna Direita (4 cols): Controle de Risco + Replay Histórico */}
        <div className="lg:col-span-4 space-y-5 min-w-0">
          {/* Painel de Controle & Risco Assimétrico */}
          <section
            data-tip="apex-hft-controls"
            className="bg-card border border-border rounded-xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
                <h2 className="text-sm font-semibold font-headline text-foreground">
                  Mesa de Risco &amp; Execução
                </h2>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-muted-foreground">
                Cap ≤ 5%/trade · 25% total
              </span>
            </div>

            <div className="p-4 space-y-4">
              {/* Modo de Operação */}
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Modo de Operação</Label>
                <ToggleGroup
                  type="single"
                  value={mode}
                  onValueChange={(v) => {
                    if (v === 'SHADOW' || v === 'DEMO_LIVE') setMode(v as ApexExecutionMode);
                  }}
                  className="grid grid-cols-2 gap-1 border border-border rounded-lg p-1"
                >
                  <ToggleGroupItem value="SHADOW" className="text-xs h-8">
                    Shadow Paper
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="DEMO_LIVE"
                    disabled={accountType !== 'demo'}
                    className="text-xs h-8"
                  >
                    {accountType !== 'demo' && <Lock className="h-3 w-3 mr-1" />}
                    Demo Live
                  </ToggleGroupItem>
                </ToggleGroup>
                <p className="text-[11px] text-muted-foreground leading-snug">
                  {accountType !== 'demo'
                    ? 'Conta Real ativa: execução automática bloqueada por segurança. Alterne para Demo ou opere em Shadow.'
                    : mode === 'SHADOW'
                      ? 'Simulação simultânea sobre ticks ao vivo da Deriv com haircut de latência.'
                      : 'Envia contratos CALL/PUT reais simultaneamente apenas na Conta Demo Deriv.'}
                </p>
              </div>

              {/* Perfil de Seletividade */}
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Seletividade de Sinal</Label>
                <ToggleGroup
                  type="single"
                  value={config.profile}
                  onValueChange={(v) => {
                    if (v === 'balanced' || v === 'aggressive') {
                      updateConfig('profile', v as ApexProfile);
                    }
                  }}
                  className="grid grid-cols-2 gap-1 border border-border rounded-lg p-1"
                >
                  <ToggleGroupItem value="balanced" className="text-xs h-8">
                    Equilibrado
                  </ToggleGroupItem>
                  <ToggleGroupItem value="aggressive" className="text-xs h-8">
                    <Flame className="h-3.5 w-3.5 mr-1 text-primary" />
                    Arrojado HFT
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>

              {/* Parâmetros Numéricos */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="apex-stake" className="text-xs text-muted-foreground">
                    Stake Base ($)
                  </Label>
                  <Input
                    id="apex-stake"
                    type="number"
                    min={0.35}
                    step={0.5}
                    value={config.baseStake}
                    onChange={(e) => updateConfig('baseStake', Math.max(0.35, Number(e.target.value) || 0.35))}
                    className="h-8 text-xs font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="apex-concurrent" className="text-xs text-muted-foreground">
                    Máx. Simultâneas
                  </Label>
                  <Input
                    id="apex-concurrent"
                    type="number"
                    min={1}
                    max={MAX_APEX_WATCHED_ASSETS}
                    step={1}
                    value={maxConcurrentPositions}
                    onChange={(e) => setMaxConcurrentPositions(Number(e.target.value))}
                    className="h-8 text-xs font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="apex-ticks" className="text-xs text-muted-foreground">
                    Expiração (ticks)
                  </Label>
                  <Input
                    id="apex-ticks"
                    type="number"
                    min={2}
                    max={10}
                    step={1}
                    value={config.durationTicks}
                    onChange={(e) =>
                      updateConfig('durationTicks', Math.max(2, Math.min(10, Math.round(Number(e.target.value) || 5))))
                    }
                    className="h-8 text-xs font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="apex-stoploss" className="text-xs text-muted-foreground">
                    Stop-Loss Diário ($)
                  </Label>
                  <Input
                    id="apex-stoploss"
                    type="number"
                    min={1}
                    step={1}
                    value={config.dailyLossLimit}
                    onChange={(e) => updateConfig('dailyLossLimit', Math.max(1, Number(e.target.value) || 15))}
                    className="h-8 text-xs font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="apex-target" className="text-xs text-muted-foreground">
                    Meta Diária ($)
                  </Label>
                  <Input
                    id="apex-target"
                    type="number"
                    min={1}
                    step={1}
                    value={config.dailyProfitTarget}
                    onChange={(e) => updateConfig('dailyProfitTarget', Math.max(1, Number(e.target.value) || 25))}
                    className="h-8 text-xs font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="apex-payout" className="text-xs text-muted-foreground">
                    Payout / Latência (%)
                  </Label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Input
                      id="apex-payout"
                      type="number"
                      min={50}
                      max={98}
                      step={1}
                      value={config.payoutPct}
                      onChange={(e) =>
                        updateConfig('payoutPct', Math.max(50, Math.min(98, Number(e.target.value) || 92)))
                      }
                      className="h-8 text-xs font-mono tabular-nums"
                      aria-label="Payout de referência em %"
                    />
                    <Input
                      id="apex-drag"
                      type="number"
                      min={0}
                      max={10}
                      step={0.5}
                      value={config.latencyDragPct}
                      onChange={(e) =>
                        updateConfig('latencyDragPct', Math.max(0, Math.min(10, Number(e.target.value) || 0)))
                      }
                      className="h-8 text-xs font-mono tabular-nums"
                      aria-label="Drag de latência em %"
                    />
                  </div>
                </div>
              </div>

              {/* Chaves de Gestão Assimétrica */}
              <div className="space-y-3 pt-2 border-t border-border">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="apex-am" className="text-xs font-medium text-foreground">
                      Anti-Martingale Convexo
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Escala até 1.6x apenas em ganhos seguidos; corta para 0.75x em perdas.
                    </p>
                  </div>
                  <Switch
                    id="apex-am"
                    checked={config.allowAntiMartingale}
                    onCheckedChange={(checked) => updateConfig('allowAntiMartingale', checked)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="apex-hwm" className="text-xs font-medium text-foreground">
                      Trava High-Water-Mark (HWM)
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Protege 50% do lucro máximo assim que atingir 40% da meta diária.
                    </p>
                  </div>
                  <Switch
                    id="apex-hwm"
                    checked={config.hwmLockEnabled}
                    onCheckedChange={(checked) => updateConfig('hwmLockEnabled', checked)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <Label htmlFor="apex-corr" className="text-xs font-medium text-foreground">
                      Trava de Correlação Cruzada
                    </Label>
                    <p className="text-[11px] text-muted-foreground">
                      Evita empilhar entradas na mesma direção em ativos correlacionados (≥ 72%).
                    </p>
                  </div>
                  <Switch
                    id="apex-corr"
                    checked={correlationGuardEnabled}
                    onCheckedChange={setCorrelationGuardEnabled}
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-border flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="text-muted-foreground">Próximo stake validado:</span>
                <span className="font-semibold text-foreground">
                  ${decision.recommendedStake.toFixed(2)} ({decision.stakeMultiplier.toFixed(2)}x)
                </span>
              </div>
            </div>
          </section>

          {/* Replay Histórico Multi-Ativo sobre Velas Reais da Deriv */}
          <section
            data-tip="apex-hft-backtest"
            className="bg-card border border-border rounded-xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-primary shrink-0" />
                <h2 className="text-sm font-semibold font-headline text-foreground">
                  Replay Histórico ({studyGranularity === 'ticks' ? 'Ticks Reais' : '1.200 velas 1m'})
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <ToggleGroup
                  type="single"
                  value={studyGranularity}
                  onValueChange={(v) => {
                    if (v === 'ticks' || v === '1m') setStudyGranularity(v);
                  }}
                  size="sm"
                  className="border border-border rounded-md p-0.5"
                >
                  <ToggleGroupItem value="ticks" className="h-6 px-2 text-[11px]">
                    Ticks
                  </ToggleGroupItem>
                  <ToggleGroupItem value="1m" className="h-6 px-2 text-[11px]">
                    1m
                  </ToggleGroupItem>
                </ToggleGroup>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => runInstantBacktest(focusedAssetState.symbol)}
                  disabled={isBacktesting || !isConnected}
                  className="h-7 text-xs whitespace-nowrap"
                >
                  {isBacktesting && backtestProgressLabel?.startsWith(focusedAssetState.symbol)
                    ? backtestProgressLabel
                    : `Testar ${focusedAssetState.symbol}`}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={runAllBacktests}
                  disabled={isBacktesting || !isConnected || selectedSymbols.length === 0}
                  className="h-7 text-xs whitespace-nowrap"
                >
                  {isBacktesting ? backtestProgressLabel || 'Testando...' : `Todos (${selectedSymbols.length})`}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="default"
                  onClick={() => runAdaptiveStudy(focusedAssetState.symbol)}
                  disabled={isStudying || !isConnected}
                  className="h-7 text-xs whitespace-nowrap"
                >
                  {isStudying ? studyProgressLabel || 'Estudando...' : 'Estudar 70/30'}
                </Button>
              </div>
            </div>

            <div className="p-4 space-y-3">
              {backtestError && (
                <p role="alert" className="text-xs text-destructive">
                  {backtestError}
                </p>
              )}

              {rankedBacktests.length > 1 && (
                <div className="divide-y divide-border border border-border rounded-lg text-xs">
                  {rankedBacktests.map((res) => (
                    <button
                      key={res.symbol}
                      type="button"
                      onClick={() => focusSymbol(res.symbol)}
                      className={cn(
                        'w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-accent/50 transition-colors',
                        res.symbol === focusedAssetState.symbol && 'bg-primary/[0.04]'
                      )}
                    >
                      <span className="font-mono font-semibold text-foreground">{res.symbol}</span>
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {res.totalTrades}t · {formatPct(res.winRate, 0)} ·{' '}
                        <span
                          className={
                            res.netPnL >= 0
                              ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                              : 'text-destructive font-semibold'
                          }
                        >
                          {formatSignedUsd(res.netPnL)}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {!backtestResult ? (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Valide o ativo em foco (<strong className="text-foreground">{focusedAssetState.symbol}</strong>) ou rode em lote sobre os <strong className="text-foreground">{selectedSymbols.length} ativos</strong> do radar para descobrir quais têm edge líquido antes de operar ao vivo.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-foreground">
                      {backtestResult.symbol} · {backtestResult.barsAnalyzed}{' '}
                      {backtestResult.sourceGranularity === 'ticks' ? 'ticks reais' : 'velas 1m'}
                    </span>
                    <span
                      className={cn(
                        'font-mono font-semibold',
                        backtestResult.verdict === 'EDGE_DETECTADO'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : backtestResult.verdict === 'AMOSTRA_INSUFICIENTE'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-destructive'
                      )}
                    >
                      {backtestResult.verdict === 'EDGE_DETECTADO'
                        ? 'Edge Líquido'
                        : backtestResult.verdict === 'AMOSTRA_INSUFICIENTE'
                          ? 'Amostra Curta'
                          : 'Sem Edge Líquido'}
                    </span>
                  </div>

                  <p className="text-xs text-muted-foreground leading-snug">
                    {backtestResult.verdictSummary}
                  </p>

                  <div className="grid grid-cols-2 gap-px bg-border rounded-lg overflow-hidden border border-border text-xs">
                    <div className="bg-card p-2.5">
                      <p className="text-[11px] text-muted-foreground">Trades · Acerto</p>
                      <p className="font-mono tabular-nums font-semibold text-foreground mt-0.5">
                        {backtestResult.totalTrades} · {formatPct(backtestResult.winRate)}
                      </p>
                    </div>
                    <div className="bg-card p-2.5">
                      <p className="text-[11px] text-muted-foreground">Wilson 95% vs BE</p>
                      <p className="font-mono tabular-nums font-semibold text-foreground mt-0.5">
                        {formatPct(backtestResult.wilsonLower95)} / {formatPct(backtestResult.breakevenWinRate)}
                      </p>
                    </div>
                    <div className="bg-card p-2.5">
                      <p className="text-[11px] text-muted-foreground">P&amp;L Líquido · PF</p>
                      <p
                        className={cn(
                          'font-mono tabular-nums font-semibold mt-0.5',
                          backtestResult.netPnL >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-destructive'
                        )}
                      >
                        {formatSignedUsd(backtestResult.netPnL)} · {backtestResult.profitFactor.toFixed(2)}
                      </p>
                    </div>
                    <div className="bg-card p-2.5">
                      <p className="text-[11px] text-muted-foreground">Drawdown Máx.</p>
                      <p className="font-mono tabular-nums font-semibold text-foreground mt-0.5">
                        -${backtestResult.maxDrawdown.toFixed(2)}
                      </p>
                    </div>
                  </div>

                  <div className="divide-y divide-border border border-border rounded-lg text-xs">
                    {backtestResult.byRegime.map((rb) => (
                      <div key={rb.regime} className="px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-muted-foreground truncate">{rb.label}</span>
                        <span className="font-mono tabular-nums text-foreground shrink-0">
                          {rb.trades}t · {formatPct(rb.winRate, 0)} ·{' '}
                          <span
                            className={
                              rb.pnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-destructive'
                            }
                          >
                            {formatSignedUsd(rb.pnl)}
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>

                  {backtestResult.equityCurve.length > 2 && (
                    <div className="h-[110px] w-full pt-1">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={backtestResult.equityCurve} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                          <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" strokeDasharray="3 3" />
                          <Area
                            type="monotone"
                            dataKey="equity"
                            stroke={backtestResult.netPnL >= 0 ? '#16a34a' : '#dc2626'}
                            fill={backtestResult.netPnL >= 0 ? '#16a34a' : '#dc2626'}
                            fillOpacity={0.12}
                            strokeWidth={1.75}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Laboratório de Autópsia & Auto-Regulação (70/30 Walk-Forward) */}
      <ApexAutopsyPanel
        symbol={focusedAssetState.symbol}
        baseProfile={config.profile}
        learningProfile={focusedLearningProfile}
        autoRegulationEnabled={autoRegulationEnabled}
        onToggleAutoRegulation={toggleAutoRegulation}
        studyGranularity={studyGranularity}
        onChangeStudyGranularity={setStudyGranularity}
        onToggleStrategy={setAssetStrategyEnabled}
        onRunStudy={(sym) => void runAdaptiveStudy(sym)}
        onRunAllStudies={() => void runAllAdaptiveStudies()}
        onRevertToBaseline={revertAssetLearningToBaseline}
        onResetAssetLearning={resetAssetLearning}
        onResetAllLearning={resetAllLearning}
        onExportJson={exportAutopsiesJson}
        isStudying={isStudying}
        studyProgressLabel={studyProgressLabel}
        studyError={studyError}
        isConnected={isConnected}
        watchedCount={selectedSymbols.length}
        activeAdaptiveAssetsCount={activeAdaptiveAssetsCount}
      />

      {/* Livro de Execuções da Sessão */}
      <section
        data-tip="apex-hft-ledger"
        className="bg-card border border-border rounded-xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h2 className="text-sm font-semibold font-headline text-foreground">
              Livro de Execuções Apex HFT
            </h2>
            <span className="text-xs text-muted-foreground font-mono tabular-nums">
              {filteredLedger.length} de {ledger.length} registros
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ToggleGroup
              type="single"
              value={ledgerSymbolScope}
              onValueChange={(v) => {
                if (v === 'all' || v === 'focused') setLedgerSymbolScope(v);
              }}
              size="sm"
              className="border border-border rounded-lg p-0.5"
            >
              <ToggleGroupItem value="all" className="text-xs px-2.5 h-7">
                Todos Ativos
              </ToggleGroupItem>
              <ToggleGroupItem value="focused" className="text-xs px-2.5 h-7 font-mono">
                {focusedAssetState.symbol}
              </ToggleGroupItem>
            </ToggleGroup>

            <ToggleGroup
              type="single"
              value={ledgerFilter}
              onValueChange={(v) => {
                if (v === 'all' || v === 'won' || v === 'lost' || v === 'open') setLedgerFilter(v);
              }}
              size="sm"
              className="border border-border rounded-lg p-0.5"
            >
              <ToggleGroupItem value="all" className="text-xs px-2.5 h-7">
                Todos
              </ToggleGroupItem>
              <ToggleGroupItem value="won" className="text-xs px-2.5 h-7">
                Ganhos
              </ToggleGroupItem>
              <ToggleGroupItem value="lost" className="text-xs px-2.5 h-7">
                Perdas
              </ToggleGroupItem>
              <ToggleGroupItem value="open" className="text-xs px-2.5 h-7">
                Abertos
              </ToggleGroupItem>
            </ToggleGroup>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={exportLedgerCsv}
              disabled={ledger.length === 0}
              className="h-8 text-xs"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </Button>

            <Button type="button" size="sm" variant="outline" onClick={exportLedgerCsv} disabled={ledger.length === 0} className="h-8 text-xs">
              <Download className="h-3.5 w-3.5" />
              CSV
            </Button>

            <Button type="button" size="sm" variant="outline" onClick={handleCopySummary} className="h-8 text-xs">
              {copiedSummary ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copiedSummary ? 'Copiado' : 'Copiar Resumo'}
            </Button>

            <Button type="button" size="sm" variant="ghost" onClick={resetSession} className="h-8 text-xs">
              <RotateCcw className="h-3.5 w-3.5" />
              Zerar Sessão
            </Button>
          </div>
        </div>

        {filteredLedger.length === 0 ? (
          <div className="px-4 py-10 text-center space-y-1.5">
            <p className="text-sm font-medium text-foreground">Nenhuma execução registrada neste filtro</p>
            <p className="text-xs text-muted-foreground">
              Ligue o motor em Modo Shadow para monitorar e operar todos os ativos selecionados em tempo real sem arriscar capital.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile compact execution cards */}
            <div className="sm:hidden divide-y divide-border">
              {filteredLedger.map((row) => (
                <div key={row.id} className="px-3.5 py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => focusSymbol(row.symbol)}
                        className="font-mono text-xs font-semibold text-foreground hover:text-primary"
                      >
                        {row.symbol}
                      </button>
                      <span
                        className={cn(
                          'font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-muted',
                          row.direction === 'CALL'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-destructive'
                        )}
                      >
                        {row.direction}
                      </span>
                      <span className="text-[11px] text-muted-foreground">
                        {row.mode === 'SHADOW' ? 'Shadow' : 'Demo'}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-xs font-semibold shrink-0">
                      {row.status === 'open' ? (
                        <span className="text-primary">Em curso</span>
                      ) : row.status === 'won' ? (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {formatSignedUsd(row.pnl)}
                        </span>
                      ) : row.status === 'draw' ? (
                        <span className="text-muted-foreground">$0.00</span>
                      ) : (
                        <span className="text-destructive">{formatSignedUsd(row.pnl)}</span>
                      )}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="truncate">{row.strategyLabel}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      Stake ${row.stake.toFixed(2)} · EV +{(row.evAtEntry * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-muted-foreground">
                    <span>{new Date(row.timestamp).toLocaleTimeString('pt-BR', { hour12: false })}</span>
                    <span>
                      {row.entryPrice.toFixed(4)} → {row.exitPrice !== undefined ? row.exitPrice.toFixed(4) : '…'}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop table */}
            <div className="hidden sm:block overflow-x-auto touch-scroll-x">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground text-left bg-muted/30">
                    <th className="py-2.5 px-4 font-medium">Hora</th>
                    <th className="py-2.5 px-3 font-medium">Modo</th>
                    <th className="py-2.5 px-3 font-medium">Ativo</th>
                    <th className="py-2.5 px-3 font-medium">Direção</th>
                    <th className="py-2.5 px-3 font-medium">Estratégia</th>
                    <th className="py-2.5 px-3 font-medium text-right">EV Est.</th>
                    <th className="py-2.5 px-3 font-medium text-right">Stake</th>
                    <th className="py-2.5 px-3 font-medium text-right">Entrada → Saída</th>
                    <th className="py-2.5 px-4 font-medium text-right">Resultado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredLedger.map((row) => (
                    <tr key={row.id} className="hover:bg-accent/40 transition-colors">
                      <td className="py-2.5 px-4 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                        {new Date(row.timestamp).toLocaleTimeString('pt-BR', { hour12: false })}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap text-muted-foreground">
                        {row.mode === 'SHADOW' ? 'Shadow' : 'Demo'}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-medium text-foreground whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => focusSymbol(row.symbol)}
                          className="hover:text-primary hover:underline"
                        >
                          {row.symbol}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">
                        <span
                          className={
                            row.direction === 'CALL'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-destructive'
                          }
                        >
                          {row.direction}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-foreground whitespace-nowrap">
                        {row.strategyLabel}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-right text-muted-foreground whitespace-nowrap">
                        +{(row.evAtEntry * 100).toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-right text-foreground whitespace-nowrap">
                        ${row.stake.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-right text-muted-foreground whitespace-nowrap">
                        {row.entryPrice.toFixed(4)} → {row.exitPrice !== undefined ? row.exitPrice.toFixed(4) : '…'}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-right whitespace-nowrap">
                        {row.status === 'open' ? (
                          <span className="text-primary">Em curso</span>
                        ) : row.status === 'won' ? (
                          <span className="text-emerald-600 dark:text-emerald-400">
                            {formatSignedUsd(row.pnl)}
                          </span>
                        ) : row.status === 'draw' ? (
                          <span className="text-muted-foreground">$0.00</span>
                        ) : (
                          <span className="text-destructive">{formatSignedUsd(row.pnl)}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

export default function ApexHftLabPage() {
  return (
    <DerivApiProviderV2>
      <ApexHftWorkspace />
    </DerivApiProviderV2>
  );
}
