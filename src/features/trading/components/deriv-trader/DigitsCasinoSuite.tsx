// src/features/trading/components/deriv-trader/DigitsCasinoSuite.tsx
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Dice5,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Trash2,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { useDerivApiDigits } from '@/features/trading/hooks/use-deriv-api-digits';
import { AssetSelectorDigits } from '@/features/trading/components/deriv-trader/asset-selector-digits';
import {
  applySettledTradeToCasinoState,
  CASINO_STRATEGY_PROFILES,
  computeDigitDistribution,
  computeNextCasinoOrder,
  createInitialCasinoSessionState,
  DEFAULT_DIGITS_CASINO_CONFIG,
  MIN_DERIV_DIGIT_STAKE_USD,
  previewRecoveryLadder,
  runDigitsMonteCarloSimulation,
  type CasinoDirectionMode,
  type CasinoRecoveryMode,
  type CasinoSessionState,
  type DigitsCasinoConfig,
} from '@/engines/deriv-digits-casino-engine';

const QUICK_SYNTHETIC_SYMBOLS = [
  { symbol: '1HZ10V', label: 'V10 (1s)' },
  { symbol: '1HZ25V', label: 'V25 (1s)' },
  { symbol: '1HZ50V', label: 'V50 (1s)' },
  { symbol: '1HZ75V', label: 'V75 (1s)' },
  { symbol: '1HZ100V', label: 'V100 (1s)' },
  { symbol: 'R_100', label: 'V100' },
] as const;

const STAKE_PRESETS = [0.35, 0.5, 1.0, 2.0] as const;

function formatUsd(val: number): string {
  const abs = Math.abs(val).toFixed(2);
  if (val > 0) return `+$${abs}`;
  if (val < 0) return `-$${abs}`;
  return `$0.00`;
}

export function DigitsCasinoSuite() {
  const { toast } = useToast();
  const {
    isConnected,
    isConnecting,
    connectionError,
    accountType,
    resolvedAccountId,
    setAccountType,
    accountBalance,
    assetGroups,
    isAssetsLoading,
    activeSymbol,
    activeAsset,
    livePipSize,
    setActiveSymbol,
    liveDigitTicks,
    operationsLog,
    clearActiveContracts,
    reconnect,
    executeAndAwaitDigitTrade,
    livePayouts,
    refreshLivePayouts,
    executionTelemetry,
    isChartLoading,
  } = useDerivApiDigits();

  const [config, setConfig] = useState<DigitsCasinoConfig>(DEFAULT_DIGITS_CASINO_CONFIG);
  const [sessionState, setSessionState] = useState<CasinoSessionState>(() =>
    createInitialCasinoSessionState()
  );
  const [freqWindow, setFreqWindow] = useState<25 | 100 | 500>(100);
  const [isAutopilotOn, setIsAutopilotOn] = useState(false);
  const [isOrderInFlight, setIsOrderInFlight] = useState(false);
  const [realAccountConfirmed, setRealAccountConfirmed] = useState(false);
  const [simSeed, setSimSeed] = useState<number>(20261229);
  const [isRefreshingPayouts, setIsRefreshingPayouts] = useState(false);
  const [lastExecutionBanner, setLastExecutionBanner] = useState<string | null>(null);

  const sessionStateRef = useRef(sessionState);
  sessionStateRef.current = sessionState;
  const configRef = useRef(config);
  configRef.current = config;
  const autopilotRef = useRef(isAutopilotOn);
  autopilotRef.current = isAutopilotOn;
  const orderInFlightRef = useRef(false);
  const lastProcessedEpochRef = useRef<number>(0);

  // Reseta confirmação Real e pausa piloto ao trocar tipo de conta
  useEffect(() => {
    setIsAutopilotOn(false);
    setRealAccountConfirmed(false);
  }, [accountType]);

  const recentDigits = useMemo(
    () => liveDigitTicks.map((t) => t.lastDigit),
    [liveDigitTicks]
  );
  const latestTick = liveDigitTicks.length > 0 ? liveDigitTicks[liveDigitTicks.length - 1] : null;
  const prevTick = liveDigitTicks.length > 1 ? liveDigitTicks[liveDigitTicks.length - 2] : null;
  const last24Ticks = useMemo(() => liveDigitTicks.slice(-24), [liveDigitTicks]);

  const distribution = useMemo(
    () => computeDigitDistribution(recentDigits, freqWindow),
    [recentDigits, freqWindow]
  );

  const ladderPreview = useMemo(
    () => previewRecoveryLadder(config, livePayouts),
    [config, livePayouts]
  );

  const nextPlan = useMemo(
    () => computeNextCasinoOrder(sessionState, config, livePayouts, recentDigits),
    [sessionState, config, livePayouts, recentDigits]
  );

  const monteCarlo = useMemo(
    () =>
      runDigitsMonteCarloSimulation(config, livePayouts, {
        sessions: 1000,
        maxTradesPerSession: 180,
        seed: simSeed,
      }),
    [config, livePayouts, simSeed]
  );

  const strategyComparison = useMemo(() => {
    return CASINO_STRATEGY_PROFILES.map((profile) => {
      const simCfg: DigitsCasinoConfig = { ...config, mode: profile.id };
      const lad = previewRecoveryLadder(simCfg, livePayouts);
      const mc = runDigitsMonteCarloSimulation(simCfg, livePayouts, {
        sessions: 500,
        maxTradesPerSession: 180,
        seed: simSeed,
      });
      return {
        profile,
        maxExposureUsd: lad.totalMaxExposureUsd,
        cycleSurvivalPct: lad.cycleSurvivalPct,
        stopWinHitRatePct: mc.stopWinHitRatePct,
        stopLossHitRatePct: mc.stopLossHitRatePct,
        avgFinalPnlUsd: mc.avgFinalPnlUsd,
        worstDrawdownUsd: mc.worstDrawdownUsd,
      };
    });
  }, [config, livePayouts, simSeed]);

  const executeSingleStep = useCallback(
    async (initiator: 'Manual' | 'Piloto') => {
      if (orderInFlightRef.current) return;
      if (!isConnected || !activeSymbol) {
        toast({
          title: 'Sem conexão com a Deriv',
          description: 'Aguarde o WebSocket da Deriv conectar antes de disparar.',
          variant: 'destructive',
        });
        return;
      }
      if (accountType === 'real' && !realAccountConfirmed) {
        toast({
          title: 'Confirmação obrigatória em Conta Real',
          description: 'Marque a confirmação de risco real antes de enviar ordens.',
          variant: 'destructive',
        });
        setIsAutopilotOn(false);
        return;
      }

      const plan = computeNextCasinoOrder(
        sessionStateRef.current,
        configRef.current,
        livePayouts,
        recentDigits
      );

      if (plan.stopTriggered) {
        setSessionState((prev) => ({
          ...prev,
          stopReason: plan.stopTriggered,
          lastEventNote: plan.reason,
        }));
        setIsAutopilotOn(false);
        setLastExecutionBanner(plan.reason);
        return;
      }

      // Em disparo manual, ignora filtro virtual para responder ao clique imediatamente
      if (!plan.shouldTrade && initiator === 'Piloto') {
        return;
      }

      orderInFlightRef.current = true;
      setIsOrderInFlight(true);
      setLastExecutionBanner(
        `Enviando ${plan.contractLabel} ($${plan.stakeUsd.toFixed(2)}) à Deriv... aguardando liquidação oficial.`
      );

      try {
        const res = await executeAndAwaitDigitTrade({
          contractType: plan.contractType,
          stake: plan.stakeUsd,
          symbol: activeSymbol,
          duration: configRef.current.durationTicks,
          initiator,
          barrier: plan.barrier,
          strategy: `${configRef.current.mode} · G${plan.stepIndex}`,
          cycleStep: plan.stepIndex,
        });

        if (!res.success || !res.verifiedByDeriv) {
          setIsAutopilotOn(false);
          setLastExecutionBanner(`Execução pausada: ${res.message}`);
          toast({
            title: 'Ordem não confirmada pela Deriv',
            description: res.message,
            variant: 'destructive',
          });
          return;
        }

        const nextState = applySettledTradeToCasinoState(
          sessionStateRef.current,
          configRef.current,
          {
            won: Boolean(res.won),
            stakeUsd: res.buyPriceUsd ?? plan.stakeUsd,
            profitUsd: res.profitUsd ?? (res.won ? plan.stakeUsd * plan.expectedPayoutRatio : -plan.stakeUsd),
            exitDigit: res.exitDigit ?? 0,
            contractId: res.contractId,
          },
          livePayouts
        );

        sessionStateRef.current = nextState;
        setSessionState(nextState);
        setLastExecutionBanner(
          `${res.message} · Buy ${res.buyAckMs ?? 0}ms · Liq. ${res.settlementMs ?? 0}ms`
        );

        if (nextState.stopReason) {
          setIsAutopilotOn(false);
          toast({
            title: nextState.stopReason === 'STOP_WIN' ? 'Meta de lucro atingida' : 'Sessão pausada por proteção',
            description: nextState.lastEventNote || res.message,
            variant: nextState.stopReason === 'STOP_WIN' ? 'default' : 'destructive',
          });
        }
      } finally {
        orderInFlightRef.current = false;
        setIsOrderInFlight(false);
      }
    },
    [
      accountType,
      activeSymbol,
      executeAndAwaitDigitTrade,
      isConnected,
      livePayouts,
      realAccountConfirmed,
      recentDigits,
      toast,
    ]
  );

  // Motor do Piloto Automático sincronizado estritamente a cada NOVO tick real recebido da Deriv
  useEffect(() => {
    if (!isAutopilotOn || !isConnected || !latestTick) return;
    if (orderInFlightRef.current) return;
    if (latestTick.epoch <= lastProcessedEpochRef.current) return;

    lastProcessedEpochRef.current = latestTick.epoch;
    void executeSingleStep('Piloto');
  }, [isAutopilotOn, isConnected, latestTick, executeSingleStep]);

  const handleToggleAutopilot = () => {
    if (isAutopilotOn) {
      setIsAutopilotOn(false);
      setLastExecutionBanner('Piloto pausado manualmente.');
      return;
    }
    if (!isConnected) {
      toast({
        title: 'Corretora desconectada',
        description: 'Conecte à Deriv antes de iniciar o piloto.',
        variant: 'destructive',
      });
      return;
    }
    if (accountType === 'real' && !realAccountConfirmed) {
      toast({
        title: 'Confirme o modo Real',
        description: 'Marque a caixa de ciência de risco da Conta Real para iniciar.',
        variant: 'destructive',
      });
      return;
    }
    if (sessionState.stopReason) {
      // Limpa stopReason anterior ao iniciar nova sessão
      const fresh = createInitialCasinoSessionState();
      sessionStateRef.current = fresh;
      setSessionState(fresh);
    }
    lastProcessedEpochRef.current = latestTick?.epoch ?? 0;
    setIsAutopilotOn(true);
    setLastExecutionBanner('Piloto armado — aguardando próximo tick oficial da Deriv...');
  };

  const handleResetSession = () => {
    setIsAutopilotOn(false);
    const fresh = createInitialCasinoSessionState();
    sessionStateRef.current = fresh;
    setSessionState(fresh);
    setLastExecutionBanner('Ciclo e contadores da sessão resetados para Entrada G0.');
  };

  const handleRefreshPayouts = async () => {
    setIsRefreshingPayouts(true);
    const updated = await refreshLivePayouts(activeSymbol || undefined, config.durationTicks);
    setIsRefreshingPayouts(false);
    toast({
      title: 'Payouts atualizados da Deriv',
      description: `70%: +${(updated.payout70 * 100).toFixed(1)}% · 60%: +${(updated.payout60 * 100).toFixed(1)}% · 50%: +${(updated.payout50 * 100).toFixed(1)}%`,
    });
  };

  const winRatePct =
    sessionState.totalTrades > 0
      ? ((sessionState.totalWins / sessionState.totalTrades) * 100).toFixed(1)
      : '0.0';

  const latestInWinZone =
    latestTick !== null ? nextPlan.winDigits.includes(latestTick.lastDigit) : false;

  const priceDelta =
    latestTick && prevTick ? latestTick.price - prevTick.price : 0;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-4 py-5 sm:px-6 lg:px-8">
      {/* ZONA 1: Cabeçalho Operacional + Conexão Real Deriv */}
      <header className="flex flex-col gap-4 border-b border-border/70 pb-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="font-headline text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
              Deriv Digits
            </h1>
            <span className="text-xs text-muted-foreground">
              Mesa Estatística de Dígitos · Stake mín. $0,35 · Alvo 70% · Teto {config.maxMartingaleSteps} Martingales
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              {isConnected ? (
                <>
                  <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />
                  <Wifi className="h-3.5 w-3.5 text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                    Deriv WS Ao Vivo {resolvedAccountId ? `(${resolvedAccountId})` : ''}
                  </span>
                </>
              ) : isConnecting ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-500" />
                  <span className="text-amber-600 dark:text-amber-400">Conectando à Deriv...</span>
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5 text-destructive" />
                  <span className="text-destructive">
                    {connectionError || 'Desconectado da Deriv'}
                  </span>
                </>
              )}
            </span>
            <span aria-hidden="true">·</span>
            <span>pip_size: {livePipSize}</span>
            <span aria-hidden="true">·</span>
            <span>
              Lag tick: {executionTelemetry.lastTickLagMs !== null ? `${executionTelemetry.lastTickLagMs}ms` : '—'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Buy ACK: {executionTelemetry.lastBuyAckMs !== null ? `${executionTelemetry.lastBuyAckMs}ms` : '—'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Liquidação: {executionTelemetry.lastSettlementMs !== null ? `${executionTelemetry.lastSettlementMs}ms` : '—'}
            </span>
            <button
              type="button"
              onClick={() => void reconnect()}
              className="underline-offset-4 hover:underline text-foreground font-sans font-medium"
            >
              Reconectar
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <AssetSelectorDigits
            selectedAsset={activeSymbol || ''}
            onAssetChange={(asset) => setActiveSymbol(asset)}
            assetGroups={assetGroups}
            isAssetsLoading={isAssetsLoading}
          />

          <ToggleGroup
            type="single"
            value={accountType}
            onValueChange={(value: any) => value && setAccountType(value)}
            className="rounded-lg border border-border bg-muted/40 p-0.5"
            aria-label="Tipo de Conta Deriv"
          >
            <ToggleGroupItem
              value="demo"
              className="px-3 text-xs font-medium whitespace-nowrap data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-sm"
            >
              Demo
            </ToggleGroupItem>
            <ToggleGroupItem
              value="real"
              className="px-3 text-xs font-medium whitespace-nowrap data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-600 dark:data-[state=on]:text-amber-400"
            >
              Real
            </ToggleGroupItem>
          </ToggleGroup>

          <div className="flex items-center gap-4 rounded-lg border border-border bg-card px-3.5 py-2">
            <div className="text-right">
              <div className="text-[11px] text-muted-foreground">Saldo ({accountType === 'real' ? 'Real' : 'Demo'})</div>
              {accountBalance.loading || isConnecting ? (
                <Skeleton className="mt-0.5 h-5 w-20" />
              ) : (
                <div className="font-mono text-base font-bold tabular-nums text-foreground">
                  {accountBalance.balance !== null
                    ? new Intl.NumberFormat('en-US', {
                        style: 'currency',
                        currency: accountBalance.currency || 'USD',
                      }).format(accountBalance.balance)
                    : '—'}
                </div>
              )}
            </div>
            <div className="h-7 w-px bg-border" />
            <div className="text-right">
              <div className="text-[11px] text-muted-foreground">Sessão</div>
              <div
                className={cn(
                  'font-mono text-base font-bold tabular-nums',
                  sessionState.sessionPnlUsd > 0 && 'text-emerald-600 dark:text-emerald-400',
                  sessionState.sessionPnlUsd < 0 && 'text-red-600 dark:text-red-400',
                  sessionState.sessionPnlUsd === 0 && 'text-foreground'
                )}
              >
                {formatUsd(sessionState.sessionPnlUsd)}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Atalhos rápidos de Índices Sintéticos 1s / Clássicos */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-muted-foreground">Atalho sintéticos:</span>
          {QUICK_SYNTHETIC_SYMBOLS.map((item) => (
            <button
              key={item.symbol}
              type="button"
              onClick={() => setActiveSymbol(item.symbol)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                activeSymbol === item.symbol
                  ? 'border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                  : 'border-border bg-card text-muted-foreground hover:text-foreground'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground font-mono tabular-nums">
          <span>
            Payouts Deriv ({livePayouts.source === 'DERIV_LIVE_PROPOSAL' ? 'cotação ao vivo' : 'estimativa'}):
            {' '}70% +{(livePayouts.payout70 * 100).toFixed(1)}%
            {' / '}60% +{(livePayouts.payout60 * 100).toFixed(1)}%
            {' / '}50% +{(livePayouts.payout50 * 100).toFixed(1)}%
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRefreshPayouts}
            disabled={!isConnected || isRefreshingPayouts}
            className="h-7 px-2.5 text-xs whitespace-nowrap"
          >
            <RefreshCw className={cn('mr-1.5 h-3 w-3', isRefreshingPayouts && 'animate-spin')} />
            Calibrar Payout
          </Button>
        </div>
      </div>

      {/* ZONA 2: Palco Principal (7 cols Mesa + Escada | 5 cols Console de Execução) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
        {/* COLUNA ESQUERDA (7 cols): Dígito Oficial + Frequência 0-9 + Escada de Recuperação */}
        <section className="space-y-6 xl:col-span-7">
          {/* Painel do Dígito Oficial da Deriv + Fita dos últimos 24 ticks */}
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 flex-1">
                <div className="text-xs text-muted-foreground">
                  Cotação oficial recebida via WebSocket Deriv · {activeAsset?.label || activeSymbol}
                </div>
                {isChartLoading && !latestTick ? (
                  <Skeleton className="mt-2 h-14 w-56" />
                ) : latestTick ? (
                  <div className="mt-1 flex min-h-[56px] flex-wrap items-center gap-3">
                    <div className="font-mono text-4xl font-bold tracking-tight tabular-nums text-foreground whitespace-nowrap sm:text-5xl">
                      <span>{latestTick.quoteStr.slice(0, -1)}</span>
                      <span
                        className={cn(
                          'ml-0.5 inline-flex min-w-[1.35ch] items-center justify-center rounded-lg px-2 py-0.5',
                          latestInWinZone
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : 'bg-red-500/15 text-red-600 dark:text-red-400'
                        )}
                      >
                        {latestTick.lastDigit}
                      </span>
                    </div>
                    <div className="min-w-[140px] text-xs font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                      <div
                        className={cn(
                          'font-medium',
                          priceDelta > 0 && 'text-emerald-600 dark:text-emerald-400',
                          priceDelta < 0 && 'text-red-600 dark:text-red-400'
                        )}
                      >
                        {priceDelta >= 0 ? '+' : ''}
                        {priceDelta.toFixed(livePipSize)}
                      </div>
                      <div>
                        {latestInWinZone ? 'Zona Alvo (Ganho)' : 'Fora da Zona (Perda)'}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="mt-2 flex min-h-[56px] items-center text-sm text-muted-foreground">
                    Aguardando primeiro tick da Deriv...
                  </div>
                )}
              </div>

              <div className="grid shrink-0 grid-cols-2 gap-x-5 gap-y-2 border-t border-border/60 pt-3 text-xs font-mono tabular-nums sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
                <div>
                  <div className="text-[11px] font-sans text-muted-foreground">Passo do Ciclo</div>
                  <div className="text-sm font-semibold text-foreground">
                    {sessionState.cycleStep === 0 ? 'Entrada G0' : `Recuperação G${sessionState.cycleStep}/${config.maxMartingaleSteps}`}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-muted-foreground">Déficit do Ciclo</div>
                  <div className={cn('text-sm font-semibold', sessionState.cycleDebtUsd > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-foreground')}>
                    ${sessionState.cycleDebtUsd.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-muted-foreground">Alternâncias W/L</div>
                  <div className="text-sm font-semibold text-foreground">
                    {sessionState.alternationCount}/{config.maxAlternations}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-sans text-muted-foreground">Taxa de Acerto</div>
                  <div className="text-sm font-semibold text-foreground">
                    {winRatePct}% ({sessionState.totalWins}/{sessionState.totalTrades})
                  </div>
                </div>
              </div>
            </div>

            {/* Fita rolante dos últimos 24 dígitos oficiais da Deriv */}
            <div className="mt-5 border-t border-border/60 pt-4">
              <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
                <span>Últimos 24 dígitos oficiais (mais recente à direita)</span>
                <span className="font-mono tabular-nums">
                  {liveDigitTicks.length} ticks recebidos
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-12">
                {last24Ticks.length > 0 ? (
                  last24Ticks.map((t, idx) => {
                    const isWin = nextPlan.winDigits.includes(t.lastDigit);
                    const isNewest = idx === last24Ticks.length - 1;
                    return (
                      <div
                        key={`${t.epoch}-${idx}`}
                        title={`Cotação: ${t.quoteStr} · Lag: ${t.tickLagMs}ms`}
                        className={cn(
                          'flex h-8 items-center justify-center rounded-md border font-mono text-xs font-bold tabular-nums transition-transform',
                          isWin
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
                          isNewest && 'ring-2 ring-amber-500/80 scale-105'
                        )}
                      >
                        {t.lastDigit}
                      </div>
                    );
                  })
                ) : (
                  <div className="col-span-full py-2 text-xs text-muted-foreground">
                    Carregando histórico de ticks reais da Deriv...
                  </div>
                )}
              </div>
            </div>

            {/* Mapa de Frequência 0..9 com Zona de Ganho vs Perda */}
            <div className="mt-5 border-t border-border/60 pt-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-foreground">
                    Distribuição dos Dígitos 0–9 e Zona Ativa ({nextPlan.contractLabel})
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Verde = vitória ({nextPlan.winDigits.length} dígitos · {Math.round(nextPlan.expectedWinProb * 100)}%) · Vermelho = perda ({nextPlan.lossDigits.length} dígitos)
                  </p>
                </div>
                <div className="flex items-center gap-1 rounded-lg bg-muted/60 p-0.5">
                  {([25, 100, 500] as const).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setFreqWindow(w)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-xs font-mono tabular-nums transition-colors whitespace-nowrap',
                        freqWindow === w
                          ? 'bg-background font-semibold text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {w}t
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-5 gap-2 sm:grid-cols-10">
                {distribution.map((stat) => {
                  const isWinDigit = nextPlan.winDigits.includes(stat.digit);
                  const isCurrent = latestTick?.lastDigit === stat.digit;
                  const barPx = Math.round(Math.min(64, Math.max(5, (stat.pct / 22) * 64)));
                  return (
                    <div
                      key={stat.digit}
                      className={cn(
                        'flex flex-col items-center rounded-lg border px-1.5 py-2.5 transition-colors',
                        isWinDigit
                          ? 'border-emerald-500/25 bg-emerald-500/[0.04]'
                          : 'border-red-500/25 bg-red-500/[0.04]',
                        isCurrent && 'border-amber-500 bg-amber-500/10'
                      )}
                    >
                      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {stat.pct.toFixed(1)}%
                      </span>
                      <svg
                        viewBox="0 0 16 64"
                        className="my-2 h-16 w-4 overflow-hidden rounded-sm bg-muted/60"
                        aria-hidden="true"
                      >
                        <rect
                          x="0"
                          y={64 - barPx}
                          width="16"
                          height={barPx}
                          rx="2"
                          className={cn(
                            'transition-all duration-200',
                            isWinDigit ? 'fill-emerald-500/80' : 'fill-red-500/75'
                          )}
                        />
                      </svg>
                      <span
                        className={cn(
                          'font-mono text-base font-bold tabular-nums',
                          isCurrent ? 'text-amber-600 dark:text-amber-400' : 'text-foreground'
                        )}
                      >
                        {stat.digit}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {isWinDigit ? 'Alvo' : 'Fora'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Escada de Recuperação Exata (G0 -> Gmax) */}
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-foreground">
                  Escada de Recuperação Calibrada ({CASINO_STRATEGY_PROFILES.find((p) => p.id === config.mode)?.name})
                </h2>
                <p className="text-xs text-muted-foreground">
                  Sobrevivência em {config.maxMartingaleSteps} martingales:{' '}
                  <strong className="font-mono tabular-nums text-foreground">
                    {ladderPreview.cycleSurvivalPct.toFixed(2)}%
                  </strong>
                  {' · '}Risco máximo do ciclo:{' '}
                  <strong className="font-mono tabular-nums text-foreground">
                    ${ladderPreview.totalMaxExposureUsd.toFixed(2)}
                  </strong>
                  {' · '}Chance de estourar ciclo:{' '}
                  <span className="font-mono tabular-nums">{ladderPreview.bustProbabilityPct.toFixed(2)}%</span>
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Etapa</th>
                    <th className="py-2 pr-3 font-medium">Contrato</th>
                    <th className="py-2 pr-3 text-right font-medium">Prob.</th>
                    <th className="py-2 pr-3 text-right font-medium">Payout</th>
                    <th className="py-2 pr-3 text-right font-medium">Stake</th>
                    <th className="py-2 pr-3 text-right font-medium">Risco Acum.</th>
                    <th className="py-2 text-right font-medium">Líq. se Acertar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 font-mono tabular-nums">
                  {ladderPreview.rows.map((row) => {
                    const isActiveStep = row.step === sessionState.cycleStep;
                    return (
                      <tr
                        key={row.step}
                        className={cn(
                          'transition-colors',
                          isActiveStep && 'bg-amber-500/10 font-semibold'
                        )}
                      >
                        <td className="py-2.5 pr-3 font-sans text-foreground">
                          {row.label} {isActiveStep ? '← ativo' : ''}
                        </td>
                        <td className="py-2.5 pr-3 font-sans text-muted-foreground">
                          {row.contractLabel}
                        </td>
                        <td className="py-2.5 pr-3 text-right">{row.winProbPct}%</td>
                        <td className="py-2.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">
                          +{row.payoutPct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 pr-3 text-right font-semibold text-foreground">
                          ${row.stakeUsd.toFixed(2)}
                        </td>
                        <td className="py-2.5 pr-3 text-right text-muted-foreground">
                          ${row.cumulativeRiskUsd.toFixed(2)}
                        </td>
                        <td
                          className={cn(
                            'py-2.5 text-right',
                            row.netProfitIfWinUsd >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          )}
                        >
                          {row.netProfitIfWinUsd >= 0
                            ? `+$${row.netProfitIfWinUsd.toFixed(2)}`
                            : `Amortiza (resta $${row.remainingDebtIfWinUsd.toFixed(2)})`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* COLUNA DIREITA (5 cols): Console de Estratégia, Controles e Execução */}
        <aside className="space-y-5 xl:col-span-5">
          <div className="rounded-xl border border-border bg-card p-5 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
                <Dice5 className="h-4 w-4 text-amber-500" />
                Estratégia & Recuperação Inteligente
              </h2>
              <span className="text-xs font-mono tabular-nums text-muted-foreground">
                Ciclos: {sessionState.completedCycles} OK / {sessionState.bustedCycles} teto
              </span>
            </div>

            {/* Seleção das 4 arquiteturas matemáticas */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CASINO_STRATEGY_PROFILES.map((profile) => {
                const selected = config.mode === profile.id;
                return (
                  <button
                    key={profile.id}
                    type="button"
                    disabled={isAutopilotOn}
                    onClick={() =>
                      setConfig((prev) => ({ ...prev, mode: profile.id as CasinoRecoveryMode }))
                    }
                    className={cn(
                      'rounded-lg border p-3 text-left transition-colors disabled:opacity-60',
                      selected
                        ? 'border-amber-500/70 bg-amber-500/[0.08]'
                        : 'border-border bg-background/50 hover:border-foreground/30'
                    )}
                  >
                    <div className="text-xs font-semibold text-foreground">
                      {profile.shortName}
                    </div>
                    <div className="mt-1 text-[11px] leading-snug text-muted-foreground">
                      {profile.highlight}
                    </div>
                  </button>
                );
              })}
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground">
              {CASINO_STRATEGY_PROFILES.find((p) => p.id === config.mode)?.summary}
            </p>

            {/* Parâmetros numéricos */}
            <div className="space-y-4 border-t border-border/60 pt-4">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <Label htmlFor="digits-base-stake" className="text-xs font-medium">
                    Stake Inicial (mín. $0.35)
                  </Label>
                  <div className="flex items-center gap-1">
                    {STAKE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={isAutopilotOn}
                        onClick={() => setConfig((prev) => ({ ...prev, baseStakeUsd: preset }))}
                        className={cn(
                          'rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors disabled:opacity-50',
                          Math.abs(config.baseStakeUsd - preset) < 0.005
                            ? 'border-amber-500/70 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                            : 'border-border text-muted-foreground hover:text-foreground'
                        )}
                      >
                        ${preset.toFixed(2)}
                      </button>
                    ))}
                  </div>
                </div>
                <Input
                  id="digits-base-stake"
                  type="number"
                  step="0.05"
                  min={MIN_DERIV_DIGIT_STAKE_USD}
                  disabled={isAutopilotOn}
                  value={config.baseStakeUsd}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    setConfig((prev) => ({
                      ...prev,
                      baseStakeUsd: Number.isFinite(val) ? Math.max(MIN_DERIV_DIGIT_STAKE_USD, val) : MIN_DERIV_DIGIT_STAKE_USD,
                    }));
                  }}
                  className="h-9 font-mono tabular-nums"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="mb-1.5 block text-xs font-medium">Direção Alvo</Label>
                  <select
                    disabled={isAutopilotOn}
                    value={config.direction}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, direction: e.target.value as CasinoDirectionMode }))
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value="UNDER_7">Abaixo de 7 (0–6)</option>
                    <option value="OVER_2">Acima de 2 (3–9)</option>
                    <option value="AUTO_BALANCE">Equilíbrio Automático</option>
                  </select>
                </div>

                <div>
                  <Label className="mb-1.5 block text-xs font-medium">Ritmo (Filtro Virtual)</Label>
                  <select
                    disabled={isAutopilotOn}
                    value={config.virtualOppositeFilter}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, virtualOppositeFilter: Number(e.target.value) }))
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                  >
                    <option value={0}>Direto (todo tick)</option>
                    <option value={1}>Após 1 dígito fora</option>
                    <option value={2}>Após 2 dígitos fora</option>
                    <option value={3}>Após 3 dígitos fora</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <Label htmlFor="digits-max-gale" className="mb-1.5 block text-xs font-medium">
                    Máx. Gales
                  </Label>
                  <Input
                    id="digits-max-gale"
                    type="number"
                    min={0}
                    max={5}
                    disabled={isAutopilotOn}
                    value={config.maxMartingaleSteps}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        maxMartingaleSteps: Math.max(0, Math.min(5, Math.round(Number(e.target.value) || 0))),
                      }))
                    }
                    className="h-9 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="digits-max-alt" className="mb-1.5 block text-xs font-medium">
                    Máx. Altern. W/L
                  </Label>
                  <Input
                    id="digits-max-alt"
                    type="number"
                    min={1}
                    max={6}
                    disabled={isAutopilotOn}
                    value={config.maxAlternations}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        maxAlternations: Math.max(1, Math.min(6, Math.round(Number(e.target.value) || 1))),
                      }))
                    }
                    className="h-9 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="digits-duration" className="mb-1.5 block text-xs font-medium">
                    Duração (ticks)
                  </Label>
                  <Input
                    id="digits-duration"
                    type="number"
                    min={1}
                    max={5}
                    disabled={isAutopilotOn}
                    value={config.durationTicks}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        durationTicks: Math.max(1, Math.min(5, Math.round(Number(e.target.value) || 1))),
                      }))
                    }
                    className="h-9 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="digits-stop-win" className="mb-1.5 block text-xs font-medium">
                    Meta Stop-Win ($)
                  </Label>
                  <Input
                    id="digits-stop-win"
                    type="number"
                    step="0.5"
                    min={0.5}
                    disabled={isAutopilotOn}
                    value={config.stopWinUsd}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        stopWinUsd: Math.max(0.5, parseFloat(e.target.value) || 0.5),
                      }))
                    }
                    className="h-9 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <Label htmlFor="digits-stop-loss" className="mb-1.5 block text-xs font-medium">
                    Trava Stop-Loss ($)
                  </Label>
                  <Input
                    id="digits-stop-loss"
                    type="number"
                    step="0.5"
                    min={1}
                    disabled={isAutopilotOn}
                    value={config.stopLossUsd}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        stopLossUsd: Math.max(1, parseFloat(e.target.value) || 1),
                      }))
                    }
                    className="h-9 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <Label className="mb-1.5 block text-xs font-medium">
                  Ao atingir teto de {config.maxMartingaleSteps} martingales ou {config.maxAlternations} alternâncias
                </Label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isAutopilotOn}
                    onClick={() => setConfig((prev) => ({ ...prev, onMaxGaleReached: 'RESET_CYCLE' }))}
                    className={cn(
                      'rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50',
                      config.onMaxGaleReached === 'RESET_CYCLE'
                        ? 'border-amber-500/70 bg-amber-500/10 text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Resetar p/ ${config.baseStakeUsd.toFixed(2)}
                  </button>
                  <button
                    type="button"
                    disabled={isAutopilotOn}
                    onClick={() => setConfig((prev) => ({ ...prev, onMaxGaleReached: 'PAUSE_SESSION' }))}
                    className={cn(
                      'rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50',
                      config.onMaxGaleReached === 'PAUSE_SESSION'
                        ? 'border-amber-500/70 bg-amber-500/10 text-foreground'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    Pausar Sessão
                  </button>
                </div>
              </div>
            </div>

            {/* Trava obrigatória de Conta Real */}
            {accountType === 'real' && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="space-y-2">
                    <p className="font-medium text-foreground">
                      Conta REAL selecionada — dígitos são aleatórios com margem da corretora.
                    </p>
                    <label className="flex cursor-pointer items-start gap-2 text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={realAccountConfirmed}
                        onChange={(e) => setRealAccountConfirmed(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        Confirmo operar em Conta Real ciente da exposição de{' '}
                        <strong className="font-mono text-foreground">
                          ${ladderPreview.totalMaxExposureUsd.toFixed(2)}
                        </strong>{' '}
                        por ciclo e Stop-Loss de{' '}
                        <strong className="font-mono text-foreground">
                          ${config.stopLossUsd.toFixed(2)}
                        </strong>.
                      </span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* Botões de Ação */}
            <div className="space-y-2.5 border-t border-border/60 pt-4">
              <Button
                type="button"
                size="lg"
                onClick={handleToggleAutopilot}
                disabled={!isConnected || (accountType === 'real' && !realAccountConfirmed)}
                className={cn(
                  'w-full font-semibold whitespace-nowrap',
                  isAutopilotOn
                    ? 'bg-red-600 text-white hover:bg-red-700'
                    : 'bg-emerald-600 text-white hover:bg-emerald-700'
                )}
              >
                {isAutopilotOn ? (
                  <>
                    <Pause className="mr-2 h-4 w-4" />
                    Pausar Piloto ({isOrderInFlight ? 'Aguardando liquidação...' : `Próximo: $${nextPlan.stakeUsd.toFixed(2)}`})
                  </>
                ) : (
                  <>
                    <Play className="mr-2 h-4 w-4" />
                    Iniciar Piloto ({nextPlan.contractLabel} · ${nextPlan.stakeUsd.toFixed(2)})
                  </>
                )}
              </Button>

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    !isConnected ||
                    isOrderInFlight ||
                    isAutopilotOn ||
                    (accountType === 'real' && !realAccountConfirmed)
                  }
                  onClick={() => void executeSingleStep('Manual')}
                  className="text-xs whitespace-nowrap"
                >
                  <Zap className="mr-1.5 h-3.5 w-3.5 text-amber-500" />
                  Disparo Manual (${nextPlan.stakeUsd.toFixed(2)})
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleResetSession}
                  className="text-xs whitespace-nowrap"
                >
                  <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                  Resetar Ciclo
                </Button>
              </div>
            </div>

            {/* Faixa de confirmação da última ordem / status */}
            <div className="rounded-lg border border-border/70 bg-muted/30 px-3.5 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-foreground flex items-center gap-1.5">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                  Auditoria Deriv
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {executionTelemetry.confirmedContracts} confirmados · {executionTelemetry.pendingContracts} pendentes
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                {lastExecutionBanner ||
                  sessionState.lastEventNote ||
                  nextPlan.reason}
              </p>
            </div>
          </div>
        </aside>
      </div>

      {/* ZONA 3: Simulador Monte Carlo (1.000 Sessões Aleatórias com Payouts Reais) */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <Activity className="h-4 w-4 text-amber-500" />
              Simulador Monte Carlo (1.000 sessões com dígitos aleatórios 0–9)
            </h2>
            <p className="text-xs text-muted-foreground">
              Testa a estratégia atual com os payouts reais da Deriv, Meta +${config.stopWinUsd.toFixed(2)}, Stop-Loss -${config.stopLossUsd.toFixed(2)}, teto {config.maxMartingaleSteps} martingales e {config.maxAlternations} alternâncias — sem ilusão de previsibilidade.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setSimSeed((s) => s + 137)}
            className="whitespace-nowrap self-start sm:self-auto"
          >
            <Shuffle className="mr-1.5 h-3.5 w-3.5" />
            Simular Nova Amostra
          </Button>
        </div>

        {/* 6 KPIs claros do Monte Carlo */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Batem Stop-Win</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {monteCarlo.stopWinHitRatePct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-muted-foreground">Meta +${config.stopWinUsd.toFixed(2)}</div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Batem Stop-Loss</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-red-600 dark:text-red-400">
              {monteCarlo.stopLossHitRatePct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-muted-foreground">Trava -${config.stopLossUsd.toFixed(2)}</div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Mediana / Média</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              {formatUsd(monteCarlo.medianFinalPnlUsd)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Média {formatUsd(monteCarlo.avgFinalPnlUsd)}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Drawdown Médio</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              -${monteCarlo.avgMaxDrawdownUsd.toFixed(2)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Pior -${monteCarlo.worstDrawdownUsd.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Sem Estourar 3 Gales</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              {monteCarlo.pctSessionsWithin3Gales.toFixed(1)}%
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Ciclo {monteCarlo.cycleSurvivalPct.toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">≤ 3 Alternâncias W/L</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              {monteCarlo.pctSessionsWithin3Alternations.toFixed(1)}%
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              ~{monteCarlo.avgTradesToFinish.toFixed(0)} trades/sessão
            </div>
          </div>
        </div>

        {/* Tabela Comparativa das 4 Estratégias */}
        <div className="overflow-x-auto border-t border-border/60 pt-4">
          <div className="mb-2 text-xs font-medium text-muted-foreground">
            Comparativo direto das 4 arquiteturas (mesmo stake ${config.baseStakeUsd.toFixed(2)}, meta +${config.stopWinUsd.toFixed(2)}, stop -${config.stopLossUsd.toFixed(2)})
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Estratégia</th>
                <th className="py-2 pr-3 text-right font-medium">Risco 4 Passos</th>
                <th className="py-2 pr-3 text-right font-medium">Sobrev. Ciclo</th>
                <th className="py-2 pr-3 text-right font-medium">Batem Meta</th>
                <th className="py-2 pr-3 text-right font-medium">Batem Stop</th>
                <th className="py-2 pr-3 text-right font-medium">Pior Drawdown</th>
                <th className="py-2 text-right font-medium">Ação</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50 font-mono tabular-nums">
              {strategyComparison.map((row) => {
                const isSelected = row.profile.id === config.mode;
                return (
                  <tr key={row.profile.id} className={cn(isSelected && 'bg-amber-500/[0.08]')}>
                    <td className="py-2.5 pr-3 font-sans font-medium text-foreground">
                      {row.profile.name}
                    </td>
                    <td className="py-2.5 pr-3 text-right">${row.maxExposureUsd.toFixed(2)}</td>
                    <td className="py-2.5 pr-3 text-right">{row.cycleSurvivalPct.toFixed(2)}%</td>
                    <td className="py-2.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">
                      {row.stopWinHitRatePct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pr-3 text-right text-red-600 dark:text-red-400">
                      {row.stopLossHitRatePct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pr-3 text-right text-muted-foreground">
                      -${row.worstDrawdownUsd.toFixed(2)}
                    </td>
                    <td className="py-2.5 text-right font-sans">
                      <button
                        type="button"
                        disabled={isAutopilotOn || isSelected}
                        onClick={() => setConfig((prev) => ({ ...prev, mode: row.profile.id }))}
                        className="text-xs font-medium text-amber-600 hover:underline disabled:text-muted-foreground disabled:no-underline dark:text-amber-400"
                      >
                        {isSelected ? 'Selecionada' : 'Usar'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ZONA 4: Recibos Confirmados pela Deriv */}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              Recibos Confirmados pela Deriv.com
            </h2>
            <p className="text-xs text-muted-foreground">
              Cada linha exibe o ID oficial do contrato, a cotação de saída com zeros preservados, o dígito final e a latência real medida.
            </p>
          </div>
          {operationsLog.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={clearActiveContracts}
              className="text-xs whitespace-nowrap"
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              Limpar Histórico
            </Button>
          )}
        </div>

        {operationsLog.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border py-10 text-center">
            <p className="text-sm font-medium text-foreground">Nenhum contrato liquidado ainda</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Use &quot;Disparo Manual&quot; ou &quot;Iniciar Piloto&quot; para executar na Deriv e auditar o recibo oficial aqui.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Contrato Deriv</th>
                  <th className="py-2 pr-3 font-medium">Hora</th>
                  <th className="py-2 pr-3 font-medium">Ativo / Tipo</th>
                  <th className="py-2 pr-3 text-right font-medium">Stake</th>
                  <th className="py-2 pr-3 text-right font-medium">Tick Saída (Dígito)</th>
                  <th className="py-2 pr-3 text-right font-medium">Latência</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 text-right font-medium">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50 font-mono tabular-nums">
                {operationsLog.slice(0, 40).map((op) => {
                  const vlog = op.validationLog as any;
                  const exitQuote =
                    vlog?.exitTickDisplay ||
                    (typeof op.exitPrice === 'number' && Number.isFinite(op.exitPrice)
                      ? op.exitPrice.toFixed(livePipSize)
                      : '—');
                  const exitDigit =
                    typeof vlog?.exitDigit === 'number'
                      ? vlog.exitDigit
                      : exitQuote !== '—'
                      ? exitQuote.slice(-1)
                      : '—';
                  const timeStr = op.timestamp
                    ? new Date(op.timestamp).toLocaleTimeString('pt-BR')
                    : '—';
                  const profit = typeof op.result === 'number' ? op.result : 0;

                  return (
                    <tr key={op.id} className="hover:bg-muted/30">
                      <td className="py-2.5 pr-3 text-foreground">#{op.id}</td>
                      <td className="py-2.5 pr-3 text-muted-foreground">{timeStr}</td>
                      <td className="py-2.5 pr-3 font-sans">
                        <span className="font-medium text-foreground">{op.asset}</span>
                        <span className="ml-1.5 text-muted-foreground">
                          {op.contractType || 'DIGIT'}
                          {vlog?.barrier !== undefined ? ` (${vlog.barrier})` : ''}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right">${op.stake.toFixed(2)}</td>
                      <td className="py-2.5 pr-3 text-right">
                        {exitQuote !== '—' ? (
                          <span>
                            {String(exitQuote).slice(0, -1)}
                            <strong className="ml-0.5 text-amber-600 dark:text-amber-400">
                              {exitDigit}
                            </strong>
                          </span>
                        ) : (
                          'Aguardando...'
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-muted-foreground">
                        {vlog?.buyAckMs ? `${vlog.buyAckMs}ms / ` : ''}
                        {op.executionLatency ? `${op.executionLatency}ms` : '—'}
                      </td>
                      <td className="py-2.5 pr-3 font-sans">
                        {op.status === 'pending' ? (
                          <span className="text-amber-600 dark:text-amber-400">Pendente Deriv</span>
                        ) : op.status === 'won' ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            Confirmado · Ganho
                          </span>
                        ) : (
                          <span className="text-red-600 dark:text-red-400 font-medium">
                            Confirmado · Perda
                          </span>
                        )}
                      </td>
                      <td
                        className={cn(
                          'py-2.5 text-right font-semibold',
                          op.status === 'won' && 'text-emerald-600 dark:text-emerald-400',
                          op.status === 'lost' && 'text-red-600 dark:text-red-400',
                          op.status === 'pending' && 'text-muted-foreground'
                        )}
                      >
                        {op.status === 'pending' ? '—' : formatUsd(profit)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
