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
  Flame,
  Gauge,
  History,
  Lock,
  OctagonX,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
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
import { DerivApiProviderV2, useDerivApiV2 } from '@/features/trading/hooks/use-deriv-api-v2';
import { AssetSelectorV2 } from '@/features/trading/components/deriv-trader/asset-selector-v2';
import { ApiStatusIndicatorV2 } from '@/features/trading/components/deriv-trader/ApiStatusIndicatorV2';
import { MarketChart } from '@/features/trading/components/deriv-trader/market-chart';
import {
  useApexHftDesk,
  type ApexExecutionMode,
} from '@/features/trading/hooks/use-apex-hft-desk';
import type { ApexProfile } from '@/features/trading/services/apex-hft-engine';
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
    accountBalance,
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
    activeShadowPosition,
    backtestResult,
    isBacktesting,
    backtestError,
    runInstantBacktest,
  } = useApexHftDesk();

  const [telemetryView, setTelemetryView] = useState<'micro' | 'equity'>('micro');
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'won' | 'lost' | 'open'>('all');
  const [copiedSummary, setCopiedSummary] = useState(false);

  const winRate =
    sessionStats.totalTrades > 0 ? sessionStats.wins / sessionStats.totalTrades : 0;

  const filteredLedger = useMemo(() => {
    if (ledgerFilter === 'all') return ledger;
    return ledger.filter((entry) => entry.status === ledgerFilter);
  }, [ledger, ledgerFilter]);

  const handleCopySummary = async () => {
    const lines = [
      `Apex HFT Desk · ${activeSymbol || 'N/A'} (${mode})`,
      `Sessão: ${sessionStats.totalTrades} trades | Acerto ${formatPct(winRate)} (Wilson 95%: ${formatPct(decision.wilsonLower95)}) | P&L ${formatSignedUsd(sessionStats.sessionPnL)}`,
      `Regime Atual: ${snapshot.regimeLabel} | VR(4)=${snapshot.vr4.toFixed(2)} | ρ1=${snapshot.lag1Autocorr.toFixed(2)} | OFI=${snapshot.ofiScore.toFixed(2)} | Z=${snapshot.zStretch.toFixed(2)}`,
      backtestResult
        ? `Replay (${backtestResult.barsAnalyzed} velas 1m): ${backtestResult.totalTrades} trades | WR ${formatPct(backtestResult.winRate)} | PF ${backtestResult.profitFactor.toFixed(2)} | P&L ${formatSignedUsd(backtestResult.netPnL)} | Veredito: ${backtestResult.verdict}`
        : 'Replay Histórico: não executado nesta sessão.',
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // ignora erro de permissão de clipboard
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

  const directionColorClass =
    decision.direction === 'CALL'
      ? 'text-emerald-600 dark:text-emerald-400'
      : decision.direction === 'PUT'
        ? 'text-destructive'
        : 'text-muted-foreground';

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5">
      {/* Cabeçalho Institucional */}
      <header
        data-tip="apex-hft-header"
        className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-4 border-b border-border/80"
      >
        <div className="space-y-1 min-w-0">
          <p className="text-xs text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span>Suíte Quant Oficial</span>
            <span>·</span>
            <span>Microestrutura &amp; Convexidade HFT</span>
            <span>·</span>
            <span className="font-mono tabular-nums">{dataSourceLabel}</span>
          </p>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
              Apex HFT Desk
            </h1>
            {isRunning && isConnected && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                {mode === 'SHADOW' ? 'Shadow Ativo' : 'Demo Live'}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <AssetSelectorV2
            selectedAsset={activeSymbol || ''}
            onAssetChange={(asset) => setActiveSymbol(asset)}
            assetGroups={assetGroups}
            isAssetsLoading={isAssetsLoading}
          />

          <ApiStatusIndicatorV2 />

          <ToggleGroup
            type="single"
            value={accountType}
            onValueChange={(v) => {
              if (v === 'demo' || v === 'real') setAccountType(v);
            }}
            size="sm"
            aria-label="Conta Deriv"
            className="border border-border rounded-lg p-0.5 bg-card"
          >
            <ToggleGroupItem value="demo" className="text-xs px-2.5 h-8">
              Demo
            </ToggleGroupItem>
            <ToggleGroupItem value="real" className="text-xs px-2.5 h-8">
              Real
            </ToggleGroupItem>
          </ToggleGroup>

          <div className="hidden sm:block text-right pl-1">
            <p className="text-[11px] text-muted-foreground leading-none">
              {mode === 'SHADOW' ? 'Banca Ref.' : `Saldo ${accountType.toUpperCase()}`}
            </p>
            <p className="text-sm font-semibold font-mono tabular-nums text-foreground mt-1">
              {effectiveBalance !== null
                ? `$${effectiveBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                : '—'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={toggleRunning}
              disabled={!isConnected || !activeSymbol}
              className="whitespace-nowrap shrink-0"
              variant={isRunning ? 'secondary' : 'default'}
            >
              {isRunning ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {isRunning ? 'Pausar Motor' : mode === 'SHADOW' ? 'Iniciar Shadow' : 'Iniciar Demo'}
            </Button>

            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={emergencyStop}
              disabled={!isRunning && !activeShadowPosition}
              className="whitespace-nowrap shrink-0"
              title="Parada imediata do motor e cancelamento de posição Shadow"
            >
              <OctagonX className="h-4 w-4" />
              Kill-Switch
            </Button>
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

      {/* Faixa de KPIs (Single Elevation, Tabular Numerals) */}
      <section
        aria-label="Indicadores da sessão Apex HFT"
        data-tip="apex-hft-kpis"
        className="bg-card border border-border rounded-xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border"
      >
        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">P&amp;L da Sessão ({mode === 'SHADOW' ? 'Shadow' : 'Demo'})</p>
          <p
            className={cn(
              'text-2xl font-bold font-mono tabular-nums tracking-tight',
              sessionStats.sessionPnL > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : sessionStats.sessionPnL < 0
                  ? 'text-destructive'
                  : 'text-foreground'
            )}
          >
            {formatSignedUsd(sessionStats.sessionPnL)}
          </p>
          <p className="text-xs text-muted-foreground font-mono tabular-nums">
            Pico {formatSignedUsd(sessionStats.peakPnL)} ·{' '}
            {decision.hwmFloor !== null
              ? `Piso HWM ${formatSignedUsd(decision.hwmFloor)}`
              : `HWM arma em +$${(config.dailyProfitTarget * 0.4).toFixed(2)}`}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Acerto Empírico &amp; Wilson 95%</p>
          <p className="text-2xl font-bold font-mono tabular-nums tracking-tight text-foreground">
            {sessionStats.totalTrades > 0 ? formatPct(winRate) : '—'}
          </p>
          <p className="text-xs text-muted-foreground font-mono tabular-nums">
            {sessionStats.wins}W / {sessionStats.losses}L · Wilson {formatPct(decision.wilsonLower95)} · BE{' '}
            {formatPct(decision.breakevenWinProb)}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Decisão &amp; EV Líquido / $1</p>
          <div className="flex items-baseline gap-2">
            <p className={cn('text-2xl font-bold font-mono tabular-nums tracking-tight', directionColorClass)}>
              {decision.direction}
            </p>
            <span className="text-xs font-mono tabular-nums text-muted-foreground">
              {decision.direction === 'HOLD'
                ? 'Sem edge'
                : `EV ${decision.netExpectedValuePerDollar >= 0 ? '+' : ''}${(decision.netExpectedValuePerDollar * 100).toFixed(2)}%`}
            </span>
          </div>
          <p className="text-xs text-muted-foreground truncate">
            {decision.strategyLabel} · Stake ${decision.recommendedStake.toFixed(2)} ({decision.stakeMultiplier.toFixed(2)}x)
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Regime Microestrutural</p>
          <p className={cn('text-lg font-bold font-headline tracking-tight truncate', regimeColorClass)}>
            {snapshot.regimeLabel}
          </p>
          <p className="text-xs text-muted-foreground font-mono tabular-nums">
            VR4 {snapshot.vr4.toFixed(2)} · ρ1 {snapshot.lag1Autocorr.toFixed(2)} · H {snapshot.signEntropy.toFixed(2)} · Vol {snapshot.volRatio.toFixed(2)}x
          </p>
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
                  Fluxo de Mercado · {activeSymbol || 'Selecione um ativo'}
                </h2>
              </div>
              <p className="text-xs text-muted-foreground truncate max-w-full sm:max-w-md">
                {statusMessage}
              </p>
            </div>

            {activeShadowPosition && (
              <div className="px-4 py-2.5 bg-primary/5 border-b border-border flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
                <span className="font-semibold text-foreground flex items-center gap-1.5">
                  {activeShadowPosition.direction === 'CALL' ? (
                    <ArrowUpRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <ArrowDownRight className="h-4 w-4 text-destructive" />
                  )}
                  Posição Shadow Aberta: {activeShadowPosition.direction} · {activeShadowPosition.strategyLabel}
                </span>
                <span className="text-muted-foreground">
                  Entrada {activeShadowPosition.entryPrice.toFixed(4)} · Stake ${activeShadowPosition.stake.toFixed(2)} · Restam{' '}
                  <strong className="text-foreground">{activeShadowPosition.ticksRemaining}/{activeShadowPosition.targetTicks} ticks</strong>
                </span>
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
                  Motor Estatístico &amp; Curva de Capital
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
                      Portões Determinísticos Pré-Execução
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
                      Inicie o motor em Modo Shadow ou execute o Replay Histórico ao lado para visualizar a evolução da curva.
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
                Cap ≤ 5% banca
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
                      ? 'Simulação em tempo real sobre ticks da Deriv com haircut de latência.'
                      : 'Envia contratos CALL/PUT reais apenas na Conta Demo Deriv sob todas as travas.'}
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
                    Payout Ref. (%)
                  </Label>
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
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="apex-drag" className="text-xs text-muted-foreground">
                    Drag Latência (%)
                  </Label>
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
                  />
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
              </div>

              {/* Resumo do Stake Efetivo */}
              <div className="pt-2 border-t border-border flex items-center justify-between text-xs font-mono tabular-nums">
                <span className="text-muted-foreground">Próximo stake validado:</span>
                <span className="font-semibold text-foreground">
                  ${decision.recommendedStake.toFixed(2)} ({decision.stakeMultiplier.toFixed(2)}x)
                </span>
              </div>
            </div>
          </section>

          {/* Replay Histórico Instantâneo sobre Velas Reais da Deriv */}
          <section
            data-tip="apex-hft-backtest"
            className="bg-card border border-border rounded-xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-primary shrink-0" />
                <h2 className="text-sm font-semibold font-headline text-foreground">
                  Replay Histórico Determinístico
                </h2>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={runInstantBacktest}
                disabled={isBacktesting || !isConnected || !activeSymbol}
                className="h-7 text-xs whitespace-nowrap"
              >
                {isBacktesting ? 'Testando...' : 'Testar 1.200 velas'}
              </Button>
            </div>

            <div className="p-4 space-y-3">
              {backtestError && (
                <p role="alert" className="text-xs text-destructive">
                  {backtestError}
                </p>
              )}

              {!backtestResult ? (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Valide se <strong className="text-foreground">{activeSymbol || 'o ativo atual'}</strong> realmente apresenta persistência ou reversão explorável nas últimas 1.200 velas de 1m antes de ligar o motor ao vivo.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-foreground">
                      {backtestResult.symbol} · {backtestResult.barsAnalyzed} velas 1m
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

                  {/* Quebra por Regime */}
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
              {ledger.length} registros
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
              Ligue o motor em Modo Shadow para validar entradas em tempo real sobre os ticks da Deriv sem arriscar capital.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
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
                      {row.symbol}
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
