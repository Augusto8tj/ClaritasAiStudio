// /src/app/apex-hft-lab/page.tsx
'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Brain,
  Compass,
  Download,
  FlaskConical,
  LayoutGrid,
  Minus,
  OctagonX,
  Pause,
  Play,
  Plus,
  Radar,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { DerivApiProviderV2, useDerivApiV2 } from '@/features/trading/hooks/use-deriv-api-v2';
import { AssetSelectorV2 } from '@/features/trading/components/deriv-trader/asset-selector-v2';
import { ApiStatusIndicatorV2 } from '@/features/trading/components/deriv-trader/ApiStatusIndicatorV2';
import { MarketChart } from '@/features/trading/components/deriv-trader/market-chart';
import { useApexHftDesk } from '@/features/trading/hooks/use-apex-hft-desk';
import { ApexMultiAssetRadar } from '@/features/trading/components/apex-hft/apex-multi-asset-radar';
import { ApexTelemetryPanel } from '@/features/trading/components/apex-hft/apex-telemetry-panel';
import { ApexControlsAndReplay } from '@/features/trading/components/apex-hft/apex-controls-and-replay';
import { ApexAutopsyPanel } from '@/features/trading/components/apex-hft/apex-autopsy-panel';
import { ApexMetaAuditorPanel } from '@/features/trading/components/apex-hft/apex-meta-auditor-panel';
import { ApexExecutionLedger } from '@/features/trading/components/apex-hft/apex-execution-ledger';
import {
  APEX_DESK_RELEASE_NAME,
  APEX_DESK_VERSION,
  computeHwmActivationThreshold,
} from '@/features/trading/services/apex-hft-engine';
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
    clearAllApexData,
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
    sessionFilterEnabled,
    setSessionFilterEnabled,
    portfolioAllocationEnabled,
    setPortfolioAllocationEnabled,
    autoRecalibrationIntervalMin,
    setAutoRecalibrationIntervalMin,
    autoRecalibrateOnDrift,
    setAutoRecalibrateOnDrift,
    autoCalibrateOnAssetSelect,
    setAutoCalibrateOnAssetSelect,
    empiricalSlippageFeedbackEnabled,
    setEmpiricalSlippageFeedbackEnabled,
    lastAutoRecalibrationAt,
    nextAutoRecalibrationAt,
    autoStartAfterTop8Scan,
    setAutoStartAfterTop8Scan,
    isScanningBroker,
    brokerScanProgress,
    brokerScanResults,
    brokerScanError,
    runBrokerTop8Scanner,
    cancelBrokerScan,
    studyGranularity,
    setStudyGranularity,
    studyHistoryDepth,
    setStudyHistoryDepth,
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
    resumeAssetFromDrift,
    setAssetStrategyEnabled,
    setAssetDirectionEnabled,
    toggleAssetBlockedUtcSession,
    isProbingPayout,
    probePayoutForSymbols,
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
    learningProfilesBySymbol,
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
    exportAllAutopsiesJson,
    droughtRelaxationEnabled,
    setDroughtRelaxationEnabled,
    autoDisarmNegativeOos,
    setAutoDisarmNegativeOos,
    rolloverGuardEnabled,
    setRolloverGuardEnabled,
    scannerMarketFocus,
    setScannerMarketFocus,
    externalDatasets,
    isImportingExternal,
    externalImportError,
    importExternalMarketFiles,
    runExternalDatasetStudy,
    removeExternalDataset,
    metaAuditorAutoApply,
    setMetaAuditorAutoApply,
    autoRotateDeadAssets,
    setAutoRotateDeadAssets,
    opportunityHunterEnabled,
    setOpportunityHunterEnabled,
    isHuntingOpportunities,
    lastOpportunityHuntAt,
    runOpportunityHuntNow,
    latestMetaAudit,
    metaAuditHistory,
    runMetaAuditNow,
    exportUnifiedMasterReport,
  } = useApexHftDesk();

  const [copiedSummary, setCopiedSummary] = useState(false);
  const [lossPauseOpen, setLossPauseOpen] = useState(false);
  const [activeWorkspaceTab, setActiveWorkspaceTab] = useState<
    'cockpit' | 'auditor' | 'calibration' | 'ledger' | 'all'
  >('cockpit');

  const enabledLossPauseCount = useMemo(
    () => assetStates.filter((a) => a.lossPauseRule.enabled).length,
    [assetStates]
  );

  const activeRegimeShiftsCount = useMemo(
    () => assetStates.filter((a) => a.regimeShift.severity === 'SHIFT_DETECTED').length,
    [assetStates]
  );

  const winRate =
    sessionStats.totalTrades > 0 ? sessionStats.wins / sessionStats.totalTrades : 0;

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
      `Apex HFT Desk ${APEX_DESK_VERSION} Multi-Ativo · ${selectedSymbols.join(', ')} (${mode})`,
      `Sessão Global: ${sessionStats.totalTrades} trades | Acerto ${formatPct(winRate)} (Wilson 95%: ${formatPct(decision.wilsonLower95)}) | P&L ${formatSignedUsd(sessionStats.sessionPnL)}`,
      `Foco (${focusedAssetState.symbol}): ${snapshot.regimeLabel} | VR(4)=${snapshot.vr4.toFixed(2)} | ρ1=${snapshot.lag1Autocorr.toFixed(2)} | OFI=${snapshot.ofiScore.toFixed(2)} | Z=${snapshot.zStretch.toFixed(2)}`,
      backtestResult
        ? `Replay ${backtestResult.symbol} (${backtestResult.barsAnalyzed} ${backtestResult.granularity === 'ticks' ? 'ticks' : 'velas 1m'}): ${backtestResult.totalTrades} trades | WR ${formatPct(backtestResult.winRate)} | PF ${backtestResult.profitFactor.toFixed(2)} | P&L ${formatSignedUsd(backtestResult.netPnL)} | Veredito: ${backtestResult.verdict}`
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
      {/* Cabeçalho Institucional — 2 Faixas Simétricas, Responsivas e Amigáveis */}
      <header
        data-tip="apex-hft-header"
        className="rounded-xl border border-border bg-card overflow-hidden"
      >
        {/* Faixa 1: Identidade do Desk + Conta/Banca + Ações Primárias de Execução */}
        <div className="p-4 sm:px-5 sm:py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          {/* Bloco Esquerdo: Identidade & Status */}
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              <span className="truncate">Suíte Quant Oficial</span>
              <span className="h-3 w-px bg-border shrink-0" aria-hidden="true" />
              <span className="truncate">Convexidade HFT Multi-Ativo</span>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight font-headline text-foreground leading-none">
                Apex HFT Desk
              </h1>
              <span
                title={`${APEX_DESK_VERSION} — ${APEX_DESK_RELEASE_NAME}`}
                className="text-xs font-mono font-semibold text-primary leading-none"
              >
                {APEX_DESK_VERSION}
              </span>
              <span
                role="status"
                className={cn(
                  'text-xs font-mono font-medium',
                  isRunning && isConnected
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-muted-foreground'
                )}
              >
                ·{' '}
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

          {/* Bloco Direito: Conta/Saldo + Controles de Execução */}
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center lg:justify-end gap-2.5 lg:shrink-0">
            <div className="flex items-center justify-between sm:justify-start gap-2">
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

              <div className="inline-flex items-center gap-2 h-9 px-3 rounded-lg border border-border bg-muted/35 shrink-0">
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

            <span className="hidden xl:block h-6 w-px bg-border shrink-0" aria-hidden="true" />

            <div className="grid grid-cols-2 sm:inline-flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                onClick={toggleRunning}
                disabled={!isConnected || selectedSymbols.length === 0}
                className="h-9 px-3.5 w-full sm:w-auto whitespace-nowrap shrink-0"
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
                className="h-9 px-3.5 w-full sm:w-auto whitespace-nowrap shrink-0"
                title="Parada imediata do motor e cancelamento das posições Shadow abertas"
              >
                <OctagonX className="h-4 w-4" />
                Kill-Switch
              </Button>
            </div>
          </div>
        </div>

        {/* Faixa 2: Ativo em Foco + Conexão (Esquerda) | Utilitários de Sessão (Direita) */}
        <div className="px-4 py-3 sm:px-5 border-t border-border/70 bg-muted/20 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Ativo & Status de Conexão */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 min-w-0">
            <div className="flex items-center gap-2 min-w-0 w-full sm:w-auto">
              <div className="flex-1 sm:flex-none sm:w-[260px] min-w-0">
                <AssetSelectorV2
                  selectedAsset={activeSymbol || ''}
                  onAssetChange={(asset) => setActiveSymbol(asset)}
                  assetGroups={assetGroups}
                  isAssetsLoading={isAssetsLoading}
                  className="w-full sm:w-full h-9 text-xs bg-background"
                />
              </div>
              {activeSymbol && !isFocusedInRadar && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => addMonitoredSymbol(activeSymbol)}
                  className="h-9 text-xs whitespace-nowrap shrink-0 bg-background"
                  title={`Adicionar ${activeSymbol} ao Radar Multi-Ativo`}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Fixar no Radar
                </Button>
              )}
            </div>

            <div className="flex items-center justify-start shrink-0">
              <ApiStatusIndicatorV2 />
            </div>
          </div>

          {/* Utilitários da Sessão: Pausa Perdas, Relatório Mestre e Limpar Dados */}
          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 xl:justify-end shrink-0">
            {/* Controle de Pausa por Prejuízo Sequencial (Por Ativo) */}
            <Popover open={lossPauseOpen} onOpenChange={setLossPauseOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-tip="apex-hft-loss-pause"
                  className={cn(
                    'h-8 sm:h-9 gap-1.5 text-xs whitespace-nowrap shrink-0 justify-center bg-background',
                    pausedByLossSymbols.length > 0 &&
                      'border-amber-500/50 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15 dark:text-amber-300'
                  )}
                  title="Configurar pausa automática por prejuízo sequencial para cada ativo"
                >
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                  <span>Pausa Perdas</span>
                  <span
                    className={cn(
                      'font-mono tabular-nums text-[11px] font-semibold',
                      pausedByLossSymbols.length > 0
                        ? 'text-amber-800 dark:text-amber-200'
                        : enabledLossPauseCount > 0
                          ? 'text-foreground'
                          : 'text-muted-foreground'
                    )}
                  >
                    ·{' '}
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

            <div className="grid grid-cols-2 sm:inline-flex items-center gap-2">
              {/* Exportação do Relatório Mestre Unificado (.json) */}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={exportUnifiedMasterReport}
                data-tip="apex-hft-master-report"
                className="h-8 sm:h-9 gap-1.5 text-xs whitespace-nowrap shrink-0 justify-center bg-background border-primary/40 text-primary hover:bg-primary/10"
                title="Baixar o Relatório Mestre Unificado (.json) com Ledger, Autópsias, Estudos 70/30, Funis de Veto, Meta-Auditor, Regime-Shifts e Sumário Executivo"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>Relatório Mestre</span>
              </Button>

              {/* Limpeza Total para Estudo Comparativo Sem Contaminação */}
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    data-tip="apex-hft-clear-all-data"
                    className="h-8 sm:h-9 gap-1.5 text-xs whitespace-nowrap shrink-0 justify-center bg-background text-muted-foreground hover:text-destructive hover:border-destructive/40"
                    title="Zerar todos os relatórios, autópsias, estudos 70/30, replays e métricas para iniciar um estudo limpo"
                  >
                    <Trash2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Limpar Dados</span>
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Limpar todos os dados do Apex HFT Desk?</AlertDialogTitle>
                    <AlertDialogDescription>
                      Esta ação zera completamente o Livro de Execuções, Curva de Equity, Funil de
                      Vetos, métricas empíricas de latência/slippage, Autópsias, Relatórios de Lucros
                      &amp; Prejuízos, Estudos Walk-Forward 70/30, Replays históricos, Ranking Top 8 e
                      pausas por drift/perdas. Sua conexão com a Deriv, a lista de ativos do Radar e
                      as configurações base de risco serão preservadas.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={clearAllApexData}
                      className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                      Sim, zerar tudo
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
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
              : `HWM arma em +$${computeHwmActivationThreshold(config.dailyProfitTarget, config.baseStake).toFixed(2)}`}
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

      {/* Barra de Navegação Segmentada do Cockpit (Responsiva e Sem Rolagem Excessiva) */}
      <nav
        aria-label="Seções do Apex HFT Desk"
        data-tip="apex-hft-workspace-tabs"
        className="flex items-center justify-between gap-3 overflow-x-auto pb-0.5"
      >
        <div className="inline-flex items-center gap-1 rounded-xl border border-border bg-card p-1 shrink-0">
          {[
            {
              id: 'cockpit' as const,
              label: 'Operação & Radar',
              icon: Radar,
              meta: `${armedSymbols.length}/${selectedSymbols.length}`,
            },
            {
              id: 'auditor' as const,
              label: 'Meta-Auditor & Caçador',
              icon: Brain,
              meta: latestMetaAudit
                ? `${latestMetaAudit.healthScore}/100`
                : activeRegimeShiftsCount > 0
                  ? `${activeRegimeShiftsCount} shift`
                  : undefined,
            },
            {
              id: 'calibration' as const,
              label: 'Calibração 20k & Autópsia',
              icon: FlaskConical,
              meta: `${activeAdaptiveAssetsCount}/${selectedSymbols.length}`,
            },
            {
              id: 'ledger' as const,
              label: 'Livro & Relatórios',
              icon: BookOpen,
              meta: ledger.length > 0 ? String(ledger.length) : undefined,
            },
            {
              id: 'all' as const,
              label: 'Visão Completa',
              icon: LayoutGrid,
              meta: undefined,
            },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeWorkspaceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveWorkspaceTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors shrink-0',
                  isActive
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
                {tab.meta && (
                  <span
                    className={cn(
                      'font-mono text-[11px] tabular-nums',
                      isActive ? 'text-primary-foreground/85' : 'text-muted-foreground'
                    )}
                  >
                    · {tab.meta}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="hidden xl:flex items-center gap-2 text-xs font-mono tabular-nums text-muted-foreground shrink-0">
          <span>
            Profundidade:{' '}
            <strong className="text-foreground">
              {studyHistoryDepth === 'deep' ? '20k 1m / 18k t' : '6k 1m / 8k t'}
            </strong>
          </span>
          <span>·</span>
          <span>
            Foco:{' '}
            <strong className="text-foreground">
              {scannerMarketFocus === 'REAL_MARKETS'
                ? 'Reais'
                : scannerMarketFocus === 'SYNTHETICS'
                  ? 'Sintéticos'
                  : 'Todos'}
            </strong>
          </span>
        </div>
      </nav>

      {/* ABA 1: Operação & Radar */}
      {(activeWorkspaceTab === 'cockpit' || activeWorkspaceTab === 'all') && (
        <>
          {/* Radar Multi-Ativo Simultâneo */}
          <ApexMultiAssetRadar
            assetStates={assetStates}
            selectedSymbols={selectedSymbols}
            assetGroups={assetGroups}
            isAssetsLoading={isAssetsLoading}
            isConnected={isConnected}
            isScanningBroker={isScanningBroker}
            brokerScanProgress={brokerScanProgress}
            brokerScanResults={brokerScanResults}
            brokerScanError={brokerScanError}
            autoStartAfterTop8Scan={autoStartAfterTop8Scan}
            onSetAutoStartAfterTop8Scan={setAutoStartAfterTop8Scan}
            scannerMarketFocus={scannerMarketFocus}
            onSetScannerMarketFocus={setScannerMarketFocus}
            onRunBrokerTop8Scanner={() => void runBrokerTop8Scanner()}
            onCancelBrokerScan={cancelBrokerScan}
            onApplyWatchlistPreset={applyWatchlistPreset}
            onAddMonitoredSymbol={addMonitoredSymbol}
            onRemoveMonitoredSymbol={removeMonitoredSymbol}
            onToggleSymbolArmed={toggleSymbolArmed}
            onFocusSymbol={focusSymbol}
            onResumeAssetFromLossPause={resumeAssetFromLossPause}
            onResumeAssetFromDrift={resumeAssetFromDrift}
          />

          {/* Workspace Principal 12 colunas */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Coluna Esquerda (8 cols): Gráfico + Telemetria/Equity */}
            <div className="lg:col-span-8 space-y-5 min-w-0">
              {/* Gráfico Deriv Ao Vivo */}
              <section className="bg-card border border-border rounded-xl overflow-hidden">
                <div className="p-4 sm:px-5 sm:py-3.5 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
                      aria-hidden="true"
                    >
                      <Activity className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-semibold font-headline tracking-tight text-foreground truncate">
                        Gráfico em Foco · {focusedAssetState.label}{' '}
                        <span className="font-mono text-xs text-muted-foreground">
                          ({focusedAssetState.symbol})
                        </span>
                      </h2>
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground truncate max-w-full sm:max-w-md pl-10 sm:pl-0">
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
                              {pos.symbol} {pos.direction} (
                              {pos.durationUnit === 't'
                                ? `${pos.ticksRemaining}/${pos.targetTicks}t`
                                : `${pos.ticksRemaining}s`}{' '}
                              · ${pos.stake.toFixed(2)})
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
              <ApexTelemetryPanel
                focusedAssetState={focusedAssetState}
                snapshot={snapshot}
                decision={decision}
                equityHistory={equityHistory}
                isProbingPayout={isProbingPayout}
                isConnected={isConnected}
                correlationGuardEnabled={correlationGuardEnabled}
                onProbePayout={() => void probePayoutForSymbols()}
              />
            </div>

            {/* Coluna Direita (4 cols): Controle de Risco + Replay Histórico */}
            <ApexControlsAndReplay
              mode={mode}
              onSetMode={setMode}
              accountType={accountType}
              config={config}
              onUpdateConfig={updateConfig}
              maxConcurrentPositions={maxConcurrentPositions}
              onSetMaxConcurrentPositions={setMaxConcurrentPositions}
              correlationGuardEnabled={correlationGuardEnabled}
              onSetCorrelationGuardEnabled={setCorrelationGuardEnabled}
              portfolioAllocationEnabled={portfolioAllocationEnabled}
              onSetPortfolioAllocationEnabled={setPortfolioAllocationEnabled}
              sessionFilterEnabled={sessionFilterEnabled}
              onSetSessionFilterEnabled={setSessionFilterEnabled}
              rolloverGuardEnabled={rolloverGuardEnabled}
              onSetRolloverGuardEnabled={setRolloverGuardEnabled}
              autoDisarmNegativeOos={autoDisarmNegativeOos}
              onSetAutoDisarmNegativeOos={setAutoDisarmNegativeOos}
              autoRecalibrationIntervalMin={autoRecalibrationIntervalMin}
              onSetAutoRecalibrationIntervalMin={setAutoRecalibrationIntervalMin}
              autoRecalibrateOnDrift={autoRecalibrateOnDrift}
              onSetAutoRecalibrateOnDrift={setAutoRecalibrateOnDrift}
              autoCalibrateOnAssetSelect={autoCalibrateOnAssetSelect}
              onSetAutoCalibrateOnAssetSelect={setAutoCalibrateOnAssetSelect}
              empiricalSlippageFeedbackEnabled={empiricalSlippageFeedbackEnabled}
              onSetEmpiricalSlippageFeedbackEnabled={setEmpiricalSlippageFeedbackEnabled}
              nextAutoRecalibrationAt={nextAutoRecalibrationAt}
              decision={decision}
              focusedSymbol={focusedAssetState.symbol}
              selectedSymbolsCount={selectedSymbols.length}
              studyGranularity={studyGranularity}
              onSetStudyGranularity={setStudyGranularity}
              studyHistoryDepth={studyHistoryDepth}
              onSetStudyHistoryDepth={setStudyHistoryDepth}
              isConnected={isConnected}
              isBacktesting={isBacktesting}
              backtestProgressLabel={backtestProgressLabel}
              backtestError={backtestError}
              backtestResult={backtestResult}
              rankedBacktests={rankedBacktests}
              isStudying={isStudying}
              studyProgressLabel={studyProgressLabel}
              onRunInstantBacktest={(sym) => void runInstantBacktest(sym)}
              onRunAllBacktests={() => void runAllBacktests()}
              onRunAllAdaptiveStudies={() => void runAllAdaptiveStudies()}
              onFocusSymbol={focusSymbol}
            />
          </div>

          {/* Faixa Resumo de Inteligência & Atalho Rápido quando no modo Cockpit focado */}
          {activeWorkspaceTab === 'cockpit' && (
            <section className="rounded-xl border border-border bg-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs min-w-0">
                <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                  <Brain className="h-4 w-4 text-primary shrink-0" />
                  Meta-Auditor {APEX_DESK_VERSION}
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  Saúde:{' '}
                  <strong className="text-foreground">
                    {latestMetaAudit ? `${latestMetaAudit.healthScore}/100` : 'Aguardando ciclo'}
                  </strong>
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  Quebras de Regime:{' '}
                  <strong className="text-foreground">{activeRegimeShiftsCount}</strong>
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  Calibrados 20k:{' '}
                  <strong className="text-foreground">
                    {activeAdaptiveAssetsCount}/{selectedSymbols.length}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums text-muted-foreground">
                  <Compass className="h-3.5 w-3.5 text-primary shrink-0" />
                  Caçador: <strong className="text-foreground">{opportunityHunterEnabled ? 'Ativo' : 'Off'}</strong>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setActiveWorkspaceTab('auditor')}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  Abrir Meta-Auditor
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setActiveWorkspaceTab('calibration')}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  Abrir Calibração 20k
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setActiveWorkspaceTab('ledger')}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  Livro ({ledger.length})
                </Button>
              </div>
            </section>
          )}
        </>
      )}

      {/* ABA 2: Meta-Auditor & Caçador de Oportunidades */}
      {(activeWorkspaceTab === 'auditor' || activeWorkspaceTab === 'all') && (
        <ApexMetaAuditorPanel
          assetStates={assetStates}
          droughtRelaxationEnabled={droughtRelaxationEnabled}
          onToggleDroughtRelaxation={setDroughtRelaxationEnabled}
          metaAuditorAutoApply={metaAuditorAutoApply}
          onToggleMetaAuditorAutoApply={setMetaAuditorAutoApply}
          autoRotateDeadAssets={autoRotateDeadAssets}
          onToggleAutoRotateDeadAssets={setAutoRotateDeadAssets}
          opportunityHunterEnabled={opportunityHunterEnabled}
          onToggleOpportunityHunter={setOpportunityHunterEnabled}
          isHuntingOpportunities={isHuntingOpportunities}
          lastOpportunityHuntAt={lastOpportunityHuntAt}
          onRunOpportunityHuntNow={() => void runOpportunityHuntNow()}
          isConnected={isConnected}
          latestMetaAudit={latestMetaAudit}
          metaAuditHistory={metaAuditHistory}
          onRunMetaAuditNow={() => runMetaAuditNow('MANUAL')}
          onExportUnifiedMasterReport={exportUnifiedMasterReport}
          onFocusSymbol={focusSymbol}
        />
      )}

      {/* ABA 3: Laboratório de Autópsia & Calibração Profunda 20k */}
      {(activeWorkspaceTab === 'calibration' || activeWorkspaceTab === 'all') && (
        <ApexAutopsyPanel
          symbol={focusedAssetState.symbol}
          baseProfile={config.profile}
          learningProfile={focusedLearningProfile}
          radarSymbols={selectedSymbols}
          assetStates={assetStates}
          learningProfilesBySymbol={learningProfilesBySymbol}
          onFocusSymbol={focusSymbol}
          autoRegulationEnabled={autoRegulationEnabled}
          onToggleAutoRegulation={toggleAutoRegulation}
          studyGranularity={studyGranularity}
          onChangeStudyGranularity={setStudyGranularity}
          studyHistoryDepth={studyHistoryDepth}
          onChangeStudyHistoryDepth={setStudyHistoryDepth}
          onToggleStrategy={setAssetStrategyEnabled}
          onToggleDirection={setAssetDirectionEnabled}
          onResumeFromDrift={resumeAssetFromDrift}
          onToggleBlockedUtcSession={toggleAssetBlockedUtcSession}
          portfolioAllocationEnabled={portfolioAllocationEnabled}
          sessionFilterEnabled={sessionFilterEnabled}
          autoRecalibrationIntervalMin={autoRecalibrationIntervalMin}
          lastAutoRecalibrationAt={lastAutoRecalibrationAt}
          onRunStudy={(sym) => void runAdaptiveStudy(sym)}
          onRunAllStudies={() => void runAllAdaptiveStudies()}
          onRevertToBaseline={revertAssetLearningToBaseline}
          onResetAssetLearning={resetAssetLearning}
          onResetAllLearning={resetAllLearning}
          onExportJson={exportAutopsiesJson}
          onExportAllJson={exportAllAutopsiesJson}
          isStudying={isStudying}
          studyProgressLabel={studyProgressLabel}
          studyError={studyError}
          isConnected={isConnected}
          watchedCount={selectedSymbols.length}
          activeAdaptiveAssetsCount={activeAdaptiveAssetsCount}
          externalDatasets={externalDatasets}
          isImportingExternal={isImportingExternal}
          externalImportError={externalImportError}
          onImportExternalFiles={(files) => void importExternalMarketFiles(files)}
          onRunExternalDatasetStudy={runExternalDatasetStudy}
          onRemoveExternalDataset={removeExternalDataset}
        />
      )}

      {/* ABA 4: Livro de Execuções & Central de Relatórios */}
      {(activeWorkspaceTab === 'ledger' || activeWorkspaceTab === 'all') && (
        <div className="space-y-4">
          {activeWorkspaceTab === 'ledger' && (
            <section className="rounded-xl border border-border bg-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <h2 className="text-sm font-semibold font-headline text-foreground">
                  Central de Auditoria &amp; Exportação ({APEX_DESK_VERSION})
                </h2>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  O Relatório Mestre v3 reúne Ledger completo, Autópsias, Estudos Walk-Forward 20k, Placar de Candidatos, Assinatura Microestrutural P10/P50/P90 e Funil de Vetos (Live + Backtest) em um único arquivo JSON.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={exportUnifiedMasterReport}
                className="h-9 gap-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                Baixar Relatório Mestre v3 (.json)
              </Button>
            </section>
          )}

          <ApexExecutionLedger
            ledger={ledger}
            focusedSymbol={focusedAssetState.symbol}
            copiedSummary={copiedSummary}
            onFocusSymbol={focusSymbol}
            onExportCsv={exportLedgerCsv}
            onCopySummary={() => void handleCopySummary()}
            onResetSession={resetSession}
          />
        </div>
      )}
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
