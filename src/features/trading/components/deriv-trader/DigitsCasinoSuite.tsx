// src/features/trading/components/deriv-trader/DigitsCasinoSuite.tsx
'use client';

import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Copy,
  Dice5,
  Download,
  FileSpreadsheet,
  FileText,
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
  analyzeStakeEfficiency,
  applySettledTradeToCasinoState,
  buildDigitsSessionStudyReport,
  CASINO_STRATEGY_PROFILES,
  computeDigitDistribution,
  computeNextCasinoOrder,
  computeTrailingProfitLockStatus,
  createInitialCasinoSessionState,
  DEFAULT_DIGITS_CASINO_CONFIG,
  formatDigitsStudyReportCsv,
  formatDigitsStudyReportMarkdown,
  MIN_DERIV_DIGIT_STAKE_USD,
  previewRecoveryLadder,
  runDigitsMonteCarloSimulation,
  type CasinoDirectionMode,
  type CasinoRecoveryMode,
  type CasinoSessionState,
  type DigitsCasinoConfig,
  type DigitsSessionStudyOperation,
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

const CASINO_PERSIST_PREFIX = 'derivDigitsCasinoSuite_v1_';

function parseOperationTimestampMs(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e11 ? raw : raw * 1000;
  }
  if (typeof raw === 'string' && raw.trim().length > 0) {
    const asNum = Number(raw);
    if (Number.isFinite(asNum)) {
      return asNum > 1e11 ? asNum : asNum * 1000;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function loadPersistedDigitsState(accountType: 'demo' | 'real'): {
  config: DigitsCasinoConfig;
  sessionState: CasinoSessionState;
  sessionStartedAtMs: number | null;
} {
  if (typeof window === 'undefined') {
    return {
      config: DEFAULT_DIGITS_CASINO_CONFIG,
      sessionState: createInitialCasinoSessionState(),
      sessionStartedAtMs: null,
    };
  }
  try {
    const raw = localStorage.getItem(`${CASINO_PERSIST_PREFIX}${accountType}`);
    if (!raw) {
      return {
        config: DEFAULT_DIGITS_CASINO_CONFIG,
        sessionState: createInitialCasinoSessionState(),
        sessionStartedAtMs: null,
      };
    }
    const parsed = JSON.parse(raw);
    const config: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      ...(parsed?.config || {}),
      baseStakeUsd: Math.max(
        MIN_DERIV_DIGIT_STAKE_USD,
        Number(parsed?.config?.baseStakeUsd) || DEFAULT_DIGITS_CASINO_CONFIG.baseStakeUsd
      ),
    };
    const sessionState: CasinoSessionState = {
      ...createInitialCasinoSessionState(),
      ...(parsed?.sessionState || {}),
    };
    const sessionStartedAtMs =
      typeof parsed?.sessionStartedAtMs === 'number' && Number.isFinite(parsed.sessionStartedAtMs)
        ? parsed.sessionStartedAtMs
        : null;
    return { config, sessionState, sessionStartedAtMs };
  } catch {
    return {
      config: DEFAULT_DIGITS_CASINO_CONFIG,
      sessionState: createInitialCasinoSessionState(),
      sessionStartedAtMs: null,
    };
  }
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
    symbolSupportsDigits,
    refreshLivePayouts,
    reconcilePendingContracts,
    executionTelemetry,
    isChartLoading,
  } = useDerivApiDigits();

  const [config, setConfig] = useState<DigitsCasinoConfig>(DEFAULT_DIGITS_CASINO_CONFIG);
  const [sessionState, setSessionState] = useState<CasinoSessionState>(() =>
    createInitialCasinoSessionState()
  );
  const [sessionStartedAtMs, setSessionStartedAtMs] = useState<number | null>(null);
  const [hasHydratedAccount, setHasHydratedAccount] = useState<'demo' | 'real' | null>(null);
  const [freqWindow, setFreqWindow] = useState<25 | 100 | 500>(100);
  const [isAutopilotOn, setIsAutopilotOn] = useState(false);
  const [isOrderInFlight, setIsOrderInFlight] = useState(false);
  const [realAccountConfirmed, setRealAccountConfirmed] = useState(false);
  const [simSeed, setSimSeed] = useState<number>(20261229);
  const [lossResampleOffset, setLossResampleOffset] = useState<number>(0);
  const [resampleOnLoss, setResampleOnLoss] = useState<boolean>(true);
  const [monteCarloScope, setMonteCarloScope] = useState<'conditional' | 'baseline'>('conditional');
  const [isRefreshingPayouts, setIsRefreshingPayouts] = useState(false);
  const [isReconciling, setIsReconciling] = useState(false);
  const [receiptAccountFilter, setReceiptAccountFilter] = useState<'active' | 'all'>('active');
  const [lastExecutionBanner, setLastExecutionBanner] = useState<string | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);
  const [showReportPreview, setShowReportPreview] = useState(false);

  // Auto-cancela confirmação de Reset Total após 5s para evitar clique acidental tardio
  useEffect(() => {
    if (!confirmResetAll) return;
    const t = setTimeout(() => setConfirmResetAll(false), 5000);
    return () => clearTimeout(t);
  }, [confirmResetAll]);

  // Debounce + deferred value para Monte Carlo (elimina qualquer travamento ao digitar stake/stop)
  const [debouncedSimConfig, setDebouncedSimConfig] = useState<DigitsCasinoConfig>(
    DEFAULT_DIGITS_CASINO_CONFIG
  );
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSimConfig(config), 220);
    return () => clearTimeout(t);
  }, [config]);
  const deferredSimConfig = useDeferredValue(debouncedSimConfig);
  const deferredSessionState = useDeferredValue(sessionState);

  const sessionStateRef = useRef(sessionState);
  sessionStateRef.current = sessionState;
  const configRef = useRef(config);
  configRef.current = config;
  const autopilotRef = useRef(isAutopilotOn);
  autopilotRef.current = isAutopilotOn;
  const livePayoutsRef = useRef(livePayouts);
  livePayoutsRef.current = livePayouts;
  const availableBalanceRef = useRef<number | null>(accountBalance.balance);
  availableBalanceRef.current = accountBalance.balance;
  const orderInFlightRef = useRef(false);
  const lastProcessedEpochRef = useRef<number>(0);

  // Carrega estado persistido (ciclo, déficit, Stop-Loss/Stop-Win) separado por conta Demo vs Real
  useEffect(() => {
    setIsAutopilotOn(false);
    setRealAccountConfirmed(false);
    const loaded = loadPersistedDigitsState(accountType);
    setConfig(loaded.config);
    setDebouncedSimConfig(loaded.config);
    setSessionState(loaded.sessionState);
    setSessionStartedAtMs(loaded.sessionStartedAtMs);
    sessionStateRef.current = loaded.sessionState;
    configRef.current = loaded.config;
    setHasHydratedAccount(accountType);
  }, [accountType]);

  // Persiste estado da sessão e configuração sempre que mudar (nunca perde ciclo/Stop-Loss no F5)
  useEffect(() => {
    if (hasHydratedAccount !== accountType) return;
    try {
      localStorage.setItem(
        `${CASINO_PERSIST_PREFIX}${accountType}`,
        JSON.stringify({ config, sessionState, sessionStartedAtMs })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [accountType, config, hasHydratedAccount, sessionStartedAtMs, sessionState]);

  // Recalibra payouts automaticamente na Deriv no stake REAL escolhido quando mudar ativo, duração ou stake base
  useEffect(() => {
    if (!isConnected || !activeSymbol) return;
    const t = setTimeout(() => {
      void refreshLivePayouts(activeSymbol, config.durationTicks, config.baseStakeUsd);
    }, 300);
    return () => clearTimeout(t);
  }, [activeSymbol, config.baseStakeUsd, config.durationTicks, isConnected, refreshLivePayouts]);

  const recentDigits = useMemo(
    () => liveDigitTicks.map((t) => t.lastDigit),
    [liveDigitTicks]
  );
  const recentDigitsRef = useRef<number[]>(recentDigits);
  recentDigitsRef.current = recentDigits;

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

  const stakeEfficiency = useMemo(
    () => analyzeStakeEfficiency(config, livePayouts),
    [config, livePayouts]
  );

  const trailingStatus = useMemo(
    () => computeTrailingProfitLockStatus(sessionState, config),
    [config, sessionState]
  );

  const nextPlan = useMemo(
    () =>
      computeNextCasinoOrder(
        sessionState,
        config,
        livePayouts,
        recentDigits,
        accountBalance.balance
      ),
    [accountBalance.balance, config, livePayouts, recentDigits, sessionState]
  );

  const baselineMonteCarlo = useMemo(
    () =>
      runDigitsMonteCarloSimulation(deferredSimConfig, livePayouts, {
        sessions: 1000,
        maxTradesPerSession: 180,
        seed: simSeed,
      }),
    [deferredSimConfig, livePayouts, simSeed]
  );

  const conditionalMonteCarlo = useMemo(() => {
    if (deferredSessionState.totalTrades === 0) {
      return baselineMonteCarlo;
    }
    return runDigitsMonteCarloSimulation(deferredSimConfig, livePayouts, {
      sessions: 800,
      maxTradesPerSession: 180,
      seed: simSeed + (resampleOnLoss ? lossResampleOffset : 0),
      initialState: deferredSessionState,
    });
  }, [
    baselineMonteCarlo,
    deferredSessionState,
    deferredSimConfig,
    livePayouts,
    lossResampleOffset,
    resampleOnLoss,
    simSeed,
  ]);

  const activeMonteCarlo =
    monteCarloScope === 'conditional' && deferredSessionState.totalTrades > 0
      ? conditionalMonteCarlo
      : baselineMonteCarlo;

  const strategyComparison = useMemo(() => {
    return CASINO_STRATEGY_PROFILES.map((profile) => {
      const simCfg: DigitsCasinoConfig = { ...deferredSimConfig, mode: profile.id };
      const lad = previewRecoveryLadder(simCfg, livePayouts);
      // Reaproveita o resultado de 1.000 sessões do modo ativo para evitar simulação duplicada
      const mc =
        profile.id === deferredSimConfig.mode
          ? baselineMonteCarlo
          : runDigitsMonteCarloSimulation(simCfg, livePayouts, {
              sessions: 400,
              maxTradesPerSession: 180,
              seed: simSeed,
            });
      return {
        profile,
        maxExposureUsd: lad.totalMaxExposureUsd,
        cycleSurvivalPct: lad.cycleSurvivalPct,
        stopWinHitRatePct: mc.stopWinHitRatePct,
        trailingLockHitRatePct: mc.trailingLockHitRatePct,
        positiveCloseRatePct: mc.positiveCloseRatePct,
        stopLossHitRatePct: mc.stopLossHitRatePct,
        avgFinalPnlUsd: mc.avgFinalPnlUsd,
        worstDrawdownUsd: mc.worstDrawdownUsd,
      };
    });
  }, [baselineMonteCarlo, deferredSimConfig, livePayouts, simSeed]);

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

      if (symbolSupportsDigits === false) {
        toast({
          title: 'Ativo incompatível com Dígitos',
          description: 'Selecione um Índice Sintético de Volatilidade (ex.: V10 1s, V25 1s, V100 1s).',
          variant: 'destructive',
        });
        setIsAutopilotOn(false);
        return;
      }

      const plan = computeNextCasinoOrder(
        sessionStateRef.current,
        configRef.current,
        livePayoutsRef.current,
        recentDigitsRef.current,
        availableBalanceRef.current
      );

      if (plan.insufficientBalance) {
        setIsAutopilotOn(false);
        setLastExecutionBanner(plan.reason);
        toast({
          title: 'Saldo insuficiente na conta',
          description: plan.reason,
          variant: 'destructive',
        });
        return;
      }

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
          livePayoutsRef.current
        );

        sessionStateRef.current = nextState;
        setSessionState(nextState);
        if (!res.won) {
          // Recalcula a amostra condicional do Monte Carlo a cada perda (mantém a mesma amostra nas vitórias)
          setLossResampleOffset((prev) => prev + 97);
        }
        setLastExecutionBanner(
          `${res.message} · Buy ${res.buyAckMs ?? 0}ms · Liq. ${res.settlementMs ?? 0}ms`
        );

        if (nextState.stopReason) {
          setIsAutopilotOn(false);
          const isPositiveStop =
            nextState.stopReason === 'STOP_WIN' || nextState.stopReason === 'TRAILING_PROFIT_LOCK';
          toast({
            title:
              nextState.stopReason === 'STOP_WIN'
                ? 'Meta de lucro atingida'
                : nextState.stopReason === 'TRAILING_PROFIT_LOCK'
                ? `Lucro travado (${Math.round((configRef.current.trailingProfitLockRatio ?? 0.7) * 100)}% do pico)`
                : 'Sessão pausada por proteção',
            description: nextState.lastEventNote || res.message,
            variant: isPositiveStop ? 'default' : 'destructive',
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
      realAccountConfirmed,
      symbolSupportsDigits,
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
      setSessionStartedAtMs(Date.now());
      setLossResampleOffset(0);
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
    setSessionStartedAtMs(Date.now());
    setLossResampleOffset(0);
    setLastExecutionBanner('Ciclo e contadores da sessão resetados para Entrada G0.');
  };

  const handleResetEverything = () => {
    if (!confirmResetAll) {
      setConfirmResetAll(true);
      return;
    }
    setConfirmResetAll(false);
    setIsAutopilotOn(false);
    setRealAccountConfirmed(false);
    const freshConfig: DigitsCasinoConfig = { ...DEFAULT_DIGITS_CASINO_CONFIG };
    const freshState = createInitialCasinoSessionState();
    configRef.current = freshConfig;
    sessionStateRef.current = freshState;
    setConfig(freshConfig);
    setDebouncedSimConfig(freshConfig);
    setSessionState(freshState);
    setSessionStartedAtMs(Date.now());
    setSimSeed(20261229);
    setLossResampleOffset(0);
    setResampleOnLoss(true);
    setMonteCarloScope('conditional');
    setFreqWindow(100);
    setShowReportPreview(false);
    setLastExecutionBanner('Reset total concluído: parâmetros padrão, ciclo G0 e histórico limpos.');
    try {
      localStorage.removeItem(`${CASINO_PERSIST_PREFIX}${accountType}`);
    } catch {
      // ignore storage errors
    }
    clearActiveContracts();
    toast({
      title: `Tudo resetado (${accountType === 'real' ? 'Conta Real' : 'Conta Demo'})`,
      description: 'Configuração padrão restaurada, sessão zerada e histórico de recibos limpo.',
    });
  };

  const studyOperations = useMemo<DigitsSessionStudyOperation[]>(() => {
    return operationsLog
      .filter((op: any) => {
        if (op.accountType && op.accountType !== accountType) return false;
        if (sessionStartedAtMs !== null) {
          const ts = parseOperationTimestampMs(op.timestamp) ?? parseOperationTimestampMs(op.exitTimestamp);
          if (ts !== null && ts < sessionStartedAtMs - 2000) return false;
        }
        return true;
      })
      .map((op: any) => {
        const vlog = op.validationLog as any;
        const exitQuote =
          vlog?.exitTickDisplay ||
          (typeof op.exitPrice === 'number' && Number.isFinite(op.exitPrice)
            ? op.exitPrice.toFixed(livePipSize)
            : null);
        const exitDigit =
          typeof vlog?.exitDigit === 'number'
            ? vlog.exitDigit
            : exitQuote
            ? Number(String(exitQuote).replace(/[^0-9]/g, '').slice(-1))
            : null;
        const timestampMs =
          parseOperationTimestampMs(op.timestamp) ?? parseOperationTimestampMs(op.exitTimestamp);
        return {
          id: op.id,
          accountType: op.accountType === 'real' ? 'real' : 'demo',
          timestamp: timestampMs,
          asset: String(op.asset || activeSymbol || ''),
          contractType: String(op.contractType || 'DIGIT'),
          barrier: vlog?.barrier ?? (op as any).last_digit_prediction ?? null,
          strategy: op.strategy ?? null,
          stakeUsd: Number(op.stake) || 0,
          status: op.status === 'won' ? 'won' : op.status === 'lost' ? 'lost' : 'pending',
          profitUsd: typeof op.result === 'number' && Number.isFinite(op.result) ? op.result : 0,
          exitQuote: exitQuote ? String(exitQuote) : null,
          exitDigit: exitDigit !== null && Number.isFinite(exitDigit) ? exitDigit : null,
          buyAckMs: typeof vlog?.buyAckMs === 'number' ? vlog.buyAckMs : null,
          settlementMs: typeof op.executionLatency === 'number' ? op.executionLatency : null,
        };
      });
  }, [accountType, activeSymbol, livePipSize, operationsLog, sessionStartedAtMs]);

  const studyReport = useMemo(
    () =>
      buildDigitsSessionStudyReport({
        accountType,
        accountId: resolvedAccountId,
        symbol: activeSymbol || '1HZ10V',
        symbolLabel: activeAsset?.label || activeSymbol || '1HZ10V',
        pipSize: livePipSize,
        config,
        payouts: livePayouts,
        sessionState,
        monteCarloBaseline: baselineMonteCarlo,
        monteCarloConditional: conditionalMonteCarlo,
        recentDigits,
        freqWindow,
        operations: studyOperations,
        telemetry: {
          confirmedContracts: executionTelemetry.confirmedContracts,
          pendingContracts: executionTelemetry.pendingContracts,
          wsRttMs: executionTelemetry.wsRttMs,
          avgWsRttMs: executionTelemetry.avgWsRttMs,
          avgBuyAckMs: executionTelemetry.avgBuyAckMs,
          avgSettlementMs: executionTelemetry.avgSettlementMs,
        },
      }),
    [
      accountType,
      activeAsset?.label,
      activeSymbol,
      baselineMonteCarlo,
      conditionalMonteCarlo,
      config,
      executionTelemetry.avgBuyAckMs,
      executionTelemetry.avgSettlementMs,
      executionTelemetry.avgWsRttMs,
      executionTelemetry.confirmedContracts,
      executionTelemetry.pendingContracts,
      executionTelemetry.wsRttMs,
      freqWindow,
      livePayouts,
      livePipSize,
      recentDigits,
      resolvedAccountId,
      sessionState,
      studyOperations,
    ]
  );

  const downloadStudyFile = (content: string, filename: string, mimeType: string) => {
    try {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast({
        title: 'Erro ao exportar arquivo',
        description: 'Não foi possível iniciar o download neste navegador.',
        variant: 'destructive',
      });
    }
  };

  const studyFilePrefix = `deriv-digits-estudo-${accountType}-${activeSymbol || 'ativo'}-${new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[:T]/g, '-')}`;

  const handleExportCsv = () => {
    const csv = '\uFEFF' + formatDigitsStudyReportCsv(studyReport);
    downloadStudyFile(csv, `${studyFilePrefix}.csv`, 'text/csv;charset=utf-8;');
    toast({
      title: 'Planilha CSV exportada',
      description: `${studyReport.operations.length} operação(ões) + resumo da sessão salvos para estudo.`,
    });
  };

  const handleExportJson = () => {
    const json = JSON.stringify(studyReport, null, 2);
    downloadStudyFile(json, `${studyFilePrefix}.json`, 'application/json;charset=utf-8;');
    toast({
      title: 'Dados JSON exportados',
      description: 'Relatório completo com curva de patrimônio, Monte Carlo e contratos.',
    });
  };

  const handleExportMarkdown = () => {
    const md = formatDigitsStudyReportMarkdown(studyReport);
    downloadStudyFile(md, `${studyFilePrefix}.md`, 'text/markdown;charset=utf-8;');
    toast({
      title: 'Relatório Markdown exportado',
      description: 'Documento completo de estudo salvo em .md.',
    });
  };

  const handleCopyMarkdownReport = async () => {
    const md = formatDigitsStudyReportMarkdown(studyReport);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2500);
      toast({
        title: 'Relatório copiado',
        description: 'Resumo completo da sessão copiado para a área de transferência.',
      });
    } catch {
      setShowReportPreview(true);
      toast({
        title: 'Prévia aberta',
        description: 'Copie o texto diretamente da prévia do relatório abaixo.',
      });
    }
  };

  const handleRefreshPayouts = async () => {
    setIsRefreshingPayouts(true);
    const updated = await refreshLivePayouts(
      activeSymbol || undefined,
      config.durationTicks,
      config.baseStakeUsd
    );
    setIsRefreshingPayouts(false);
    toast({
      title: `Payouts Deriv ($${(updated.quotedStakeUsd ?? config.baseStakeUsd).toFixed(2)})`,
      description: `70%: +${(updated.payout70 * 100).toFixed(1)}% · 60%: +${(updated.payout60 * 100).toFixed(1)}% · Par/Ímpar: +${((updated.payoutEvenOdd ?? updated.payout50) * 100).toFixed(1)}%`,
    });
  };

  const suggestedStopWinUsd = useMemo(() => {
    const baseTarget = Math.max(
      baselineMonteCarlo.p75PeakPnlUsd,
      Math.max(1.5, config.baseStakeUsd * 7)
    );
    const capped = Math.min(config.stopLossUsd, Math.max(1.0, baseTarget));
    return Math.round(capped * 2) / 2;
  }, [baselineMonteCarlo.p75PeakPnlUsd, config.baseStakeUsd, config.stopLossUsd]);

  const hasGoalFeasibilityWarning =
    baselineMonteCarlo.stopWinHitRatePct < 5 ||
    (Boolean(config.trailingProfitLockEnabled) && baselineMonteCarlo.trailingLockArmedRatePct < 15);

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
              RTT Deriv: {executionTelemetry.wsRttMs !== null ? `${executionTelemetry.wsRttMs}ms` : '—'}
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
            disabled={isAutopilotOn || isOrderInFlight}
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
              disabled={isAutopilotOn || isOrderInFlight}
              onClick={() => setActiveSymbol(item.symbol)}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors disabled:opacity-50',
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
            Payouts Deriv ({livePayouts.source === 'DERIV_LIVE_PROPOSAL' ? `ao vivo · $${(livePayouts.quotedStakeUsd ?? config.baseStakeUsd).toFixed(2)}` : 'estimativa'}):
            {' '}70% +{(livePayouts.payout70 * 100).toFixed(1)}%
            {' / '}60% +{(livePayouts.payout60 * 100).toFixed(1)}%
            {' / '}Par/Ímpar +{((livePayouts.payoutEvenOdd ?? livePayouts.payout50) * 100).toFixed(1)}%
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

            {/* Seleção das 5 arquiteturas matemáticas */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CASINO_STRATEGY_PROFILES.map((profile, idx) => {
                const selected = config.mode === profile.id;
                const spanFull = idx === CASINO_STRATEGY_PROFILES.length - 1 && CASINO_STRATEGY_PROFILES.length % 2 === 1;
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
                      spanFull && 'sm:col-span-2',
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
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono tabular-nums text-muted-foreground">
                  <span>
                    G0 paga +${stakeEfficiency.expectedNetProfitPerWinUsd.toFixed(2)} (+{stakeEfficiency.actualEntryPayoutPct.toFixed(1)}%)
                  </span>
                  <span
                    className={cn(
                      stakeEfficiency.hasSignificantRoundingPenalty && 'font-semibold text-amber-600 dark:text-amber-400'
                    )}
                  >
                    Margem casa: {stakeEfficiency.actualHouseEdgePct.toFixed(2)}%
                  </span>
                </div>
                {stakeEfficiency.hasSignificantRoundingPenalty && (
                  <div className="mt-2 rounded-lg border border-amber-500/40 bg-amber-500/[0.08] px-2.5 py-2 text-[11px] leading-snug text-amber-800 dark:text-amber-300">
                    <div>
                      <strong>Arredondamento de centavos na Deriv:</strong> em ${config.baseStakeUsd.toFixed(2)}, o payout real cai de +{stakeEfficiency.benchmarkEntryPayoutPct.toFixed(1)}% para +{stakeEfficiency.actualEntryPayoutPct.toFixed(1)}%, elevando a vantagem da casa de {stakeEfficiency.benchmarkHouseEdgePct.toFixed(2)}% para {stakeEfficiency.actualHouseEdgePct.toFixed(2)}% (+{stakeEfficiency.roundingPenaltyPct.toFixed(2)} p.p.).
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {stakeEfficiency.recommendedMinStakeUsd && (
                        <button
                          type="button"
                          disabled={isAutopilotOn}
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              baseStakeUsd: stakeEfficiency.recommendedMinStakeUsd!,
                            }))
                          }
                          className="font-semibold underline underline-offset-2 hover:opacity-80 disabled:opacity-50"
                        >
                          Usar ${stakeEfficiency.recommendedMinStakeUsd.toFixed(2)} (sem perda)
                        </button>
                      )}
                      {config.mode !== 'EVEN_ODD_50' && (
                        <button
                          type="button"
                          disabled={isAutopilotOn}
                          onClick={() =>
                            setConfig((prev) => ({ ...prev, mode: 'EVEN_ODD_50' }))
                          }
                          className="font-semibold underline underline-offset-2 hover:opacity-80 disabled:opacity-50"
                        >
                          Testar Par/Ímpar 50% em ${config.baseStakeUsd.toFixed(2)}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="mb-1.5 block text-xs font-medium">
                    {config.mode === 'EVEN_ODD_50' ? 'Paridade Alvo' : 'Direção Alvo'}
                  </Label>
                  <select
                    disabled={isAutopilotOn}
                    value={config.direction}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, direction: e.target.value as CasinoDirectionMode }))
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                  >
                    {config.mode === 'EVEN_ODD_50' ? (
                      <>
                        <option value="UNDER_7">Par (0, 2, 4, 6, 8)</option>
                        <option value="OVER_2">Ímpar (1, 3, 5, 7, 9)</option>
                        <option value="AUTO_BALANCE">Equilíbrio Par / Ímpar</option>
                      </>
                    ) : (
                      <>
                        <option value="UNDER_7">Abaixo de 7 (0–6)</option>
                        <option value="OVER_2">Acima de 2 (3–9)</option>
                        <option value="AUTO_BALANCE">Equilíbrio Automático</option>
                      </>
                    )}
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

              {/* Trava de Lucro Dinâmica (Trailing Stop em % do Pico Máximo) */}
              <div className="rounded-lg border border-border/70 bg-muted/25 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-foreground">
                    <input
                      type="checkbox"
                      disabled={isAutopilotOn}
                      checked={Boolean(config.trailingProfitLockEnabled)}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          trailingProfitLockEnabled: e.target.checked,
                        }))
                      }
                    />
                    <span>Trava de Lucro no Pico ({Math.round((config.trailingProfitLockRatio ?? 0.7) * 100)}%)</span>
                  </label>
                  <span
                    className={cn(
                      'font-mono text-[11px] tabular-nums',
                      trailingStatus.armed
                        ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                        : 'text-muted-foreground'
                    )}
                  >
                    {!trailingStatus.enabled
                      ? 'Desligada'
                      : trailingStatus.armed && trailingStatus.floorPnlUsd !== null
                      ? `Armada · Piso +$${trailingStatus.floorPnlUsd.toFixed(2)}`
                      : `Arma em +$${trailingStatus.activationThresholdUsd.toFixed(2)}`}
                  </span>
                </div>

                {config.trailingProfitLockEnabled && (
                  <>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <Label htmlFor="digits-trailing-ratio" className="mb-1 block text-[11px] text-muted-foreground">
                          Proteger (% do pico)
                        </Label>
                        <Input
                          id="digits-trailing-ratio"
                          type="number"
                          min={40}
                          max={90}
                          step={5}
                          disabled={isAutopilotOn}
                          value={Math.round((config.trailingProfitLockRatio ?? 0.7) * 100)}
                          onChange={(e) => {
                            const pct = Math.max(40, Math.min(90, Math.round(Number(e.target.value) || 70)));
                            setConfig((prev) => ({ ...prev, trailingProfitLockRatio: pct / 100 }));
                          }}
                          className="h-8 font-mono text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <Label htmlFor="digits-trailing-act" className="mb-1 block text-[11px] text-muted-foreground">
                          Ativar (% da meta)
                        </Label>
                        <Input
                          id="digits-trailing-act"
                          type="number"
                          min={20}
                          max={85}
                          step={5}
                          disabled={isAutopilotOn}
                          value={Math.round((config.trailingProfitActivationPct ?? 0.4) * 100)}
                          onChange={(e) => {
                            const pct = Math.max(20, Math.min(85, Math.round(Number(e.target.value) || 40)));
                            setConfig((prev) => ({ ...prev, trailingProfitActivationPct: pct / 100 }));
                          }}
                          className="h-8 font-mono text-xs tabular-nums"
                        />
                      </div>
                    </div>
                    <p className="text-[11px] leading-snug text-muted-foreground">
                      {trailingStatus.armed && trailingStatus.floorPnlUsd !== null ? (
                        <>
                          Pico <strong className="font-mono text-foreground">+${trailingStatus.peakPnlUsd.toFixed(2)}</strong>
                          {' · '}Piso protegido <strong className="font-mono text-emerald-600 dark:text-emerald-400">+${trailingStatus.floorPnlUsd.toFixed(2)}</strong>
                          {' · '}Folga <strong className="font-mono text-foreground">${Math.max(0, trailingStatus.roomAboveFloorUsd ?? 0).toFixed(2)}</strong>
                          {' — '}encerra no verde antes de disparar Martingale que rompa o piso.
                        </>
                      ) : (
                        <>
                          Quando o lucro passar de <strong className="font-mono text-foreground">+${trailingStatus.activationThresholdUsd.toFixed(2)}</strong>, o motor protege {Math.round(trailingStatus.lockRatio * 100)}% do pico e recusa Martingale que possa devolver o lucro (arma em <strong className="font-mono text-foreground">{baselineMonteCarlo.trailingLockArmedRatePct.toFixed(0)}%</strong> das sessões simuladas).
                        </>
                      )}
                    </p>
                  </>
                )}

                {hasGoalFeasibilityWarning && (
                  <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-snug text-amber-800 dark:text-amber-300">
                    <div>
                      <strong>Meta distante para o stake atual:</strong> no Monte Carlo, a meta de +${config.stopWinUsd.toFixed(2)} é batida em apenas{' '}
                      <strong className="font-mono">{baselineMonteCarlo.stopWinHitRatePct.toFixed(1)}%</strong> das sessões
                      {config.trailingProfitLockEnabled
                        ? ` e a trava de pico arma em só ${baselineMonteCarlo.trailingLockArmedRatePct.toFixed(1)}%`
                        : ''}
                      {' '}(75% dos picos ficam até +${baselineMonteCarlo.p75PeakPnlUsd.toFixed(2)}).
                    </div>
                    {Math.abs(suggestedStopWinUsd - config.stopWinUsd) >= 0.5 && (
                      <button
                        type="button"
                        disabled={isAutopilotOn}
                        onClick={() =>
                          setConfig((prev) => ({ ...prev, stopWinUsd: suggestedStopWinUsd }))
                        }
                        className="mt-1 font-semibold underline underline-offset-2 hover:opacity-80 disabled:opacity-50"
                      >
                        Ajustar Stop-Win para +${suggestedStopWinUsd.toFixed(2)}
                      </button>
                    )}
                  </div>
                )}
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

            {/* Alerta de saldo abaixo da exposição completa da escada ou ativo incompatível */}
            {symbolSupportsDigits === false && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
                O ativo selecionado não retornou contratos de Dígitos na Deriv. Escolha um Índice Sintético de Volatilidade (ex.: V10 1s, V25 1s, V100 1s).
              </div>
            )}
            {accountBalance.balance !== null &&
              accountBalance.balance < ladderPreview.totalMaxExposureUsd && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
                  Saldo atual (
                  <strong className="font-mono">${accountBalance.balance.toFixed(2)}</strong>) abaixo
                  da exposição completa da escada até G{config.maxMartingaleSteps} (
                  <strong className="font-mono">${ladderPreview.totalMaxExposureUsd.toFixed(2)}</strong>
                  ). Reduza o stake inicial ou o teto de martingales.
                </div>
              )}

            {/* Botões de Ação */}
            <div className="space-y-2.5 border-t border-border/60 pt-4">
              <Button
                type="button"
                size="lg"
                onClick={handleToggleAutopilot}
                disabled={
                  !isAutopilotOn && (
                    !isConnected ||
                    symbolSupportsDigits === false ||
                    Boolean(nextPlan.insufficientBalance) ||
                    (accountType === 'real' && !realAccountConfirmed)
                  )
                }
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
                    symbolSupportsDigits === false ||
                    Boolean(nextPlan.insufficientBalance) ||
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

              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={confirmResetAll ? 'destructive' : 'outline'}
                  disabled={isOrderInFlight}
                  onClick={handleResetEverything}
                  className="text-xs whitespace-nowrap"
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  {confirmResetAll ? 'Confirmar Reset Total?' : 'Resetar Tudo'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    document
                      .getElementById('digits-study-report')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                  className="text-xs whitespace-nowrap"
                >
                  <FileText className="mr-1.5 h-3.5 w-3.5 text-amber-500" />
                  Relatório de Estudo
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

      {/* ZONA 3: Simulador Monte Carlo (Base + Condicional ao Estado Atual da Sessão) */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <Activity className="h-4 w-4 text-amber-500" />
              Simulador Monte Carlo ({activeMonteCarlo.sessions.toLocaleString('pt-BR')} sessões · {activeMonteCarlo.isConditional ? 'Condicional ao Estado Atual' : 'Base do Zero'})
            </h2>
            <p className="text-xs text-muted-foreground">
              Payouts reais da Deriv, Meta +${config.stopWinUsd.toFixed(2)}, Stop-Loss -${config.stopLossUsd.toFixed(2)}
              {config.trailingProfitLockEnabled
                ? `, Trava ${Math.round((config.trailingProfitLockRatio ?? 0.7) * 100)}% do pico (arma em +$${trailingStatus.activationThresholdUsd.toFixed(2)})`
                : ''}
              , teto {config.maxMartingaleSteps} martingales e {config.maxAlternations} alternâncias.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-muted/60 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMonteCarloScope('conditional')}
                className={cn(
                  'rounded-md px-2.5 py-1 transition-colors whitespace-nowrap',
                  monteCarloScope === 'conditional'
                    ? 'bg-background font-semibold text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Condicional (Ao Vivo)
              </button>
              <button
                type="button"
                onClick={() => setMonteCarloScope('baseline')}
                className={cn(
                  'rounded-md px-2.5 py-1 transition-colors whitespace-nowrap',
                  monteCarloScope === 'baseline'
                    ? 'bg-background font-semibold text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Base (Do Zero)
              </button>
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap">
              <input
                type="checkbox"
                checked={resampleOnLoss}
                onChange={(e) => setResampleOnLoss(e.target.checked)}
              />
              <span>Recalcular amostra na perda</span>
            </label>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSimSeed((s) => s + 137)}
              className="whitespace-nowrap"
            >
              <Shuffle className="mr-1.5 h-3.5 w-3.5" />
              Nova Amostra
            </Button>
          </div>
        </div>

        {/* Faixa de contexto quando em modo Condicional com sessão em andamento */}
        {activeMonteCarlo.isConditional && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/[0.06] px-3.5 py-2 text-xs">
            <span className="text-foreground">
              Projeção a partir do estado real atual:{' '}
              <strong className="font-mono tabular-nums">
                Sessão {formatUsd(activeMonteCarlo.startingPnlUsd)}
              </strong>
              {' · '}
              <strong className="font-mono tabular-nums">
                {activeMonteCarlo.startingCycleStep === 0
                  ? 'G0'
                  : `G${activeMonteCarlo.startingCycleStep} (déficit $${activeMonteCarlo.startingDebtUsd.toFixed(2)})`}
              </strong>
              {trailingStatus.armed && trailingStatus.floorPnlUsd !== null && (
                <>
                  {' · '}
                  <strong className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    Piso protegido +${trailingStatus.floorPnlUsd.toFixed(2)} (0% risco de Stop-Loss)
                  </strong>
                </>
              )}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {resampleOnLoss
                ? `Amostra reamostrada a cada perda (${Math.round(lossResampleOffset / 97)}x) · fixa nas vitórias`
                : 'Amostra fixa em ganhos e perdas'}
            </span>
          </div>
        )}

        {/* 6 KPIs claros do Monte Carlo */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Fecham no Verde</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {activeMonteCarlo.positiveCloseRatePct.toFixed(1)}%
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Meta {activeMonteCarlo.stopWinHitRatePct.toFixed(0)}% · Trava {activeMonteCarlo.trailingLockHitRatePct.toFixed(0)}%
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Batem Stop-Loss</div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-bold tabular-nums',
                activeMonteCarlo.stopLossHitRatePct === 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              )}
            >
              {activeMonteCarlo.stopLossHitRatePct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-muted-foreground">
              {trailingStatus.armed && activeMonteCarlo.isConditional
                ? 'Bloqueado pela trava'
                : `Trava -$${config.stopLossUsd.toFixed(2)}`}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Mediana / Média</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              {formatUsd(activeMonteCarlo.medianFinalPnlUsd)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Média {formatUsd(activeMonteCarlo.avgFinalPnlUsd)}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Drawdown Médio</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              -${activeMonteCarlo.avgMaxDrawdownUsd.toFixed(2)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Pior -${activeMonteCarlo.worstDrawdownUsd.toFixed(2)}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Sem Estourar 3 Gales</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              {activeMonteCarlo.pctSessionsWithin3Gales.toFixed(1)}%
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Ciclo {activeMonteCarlo.cycleSurvivalPct.toFixed(1)}%
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">≤ 3 Alternâncias W/L</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              {activeMonteCarlo.pctSessionsWithin3Alternations.toFixed(1)}%
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              ~{activeMonteCarlo.avgTradesToFinish.toFixed(0)} trades rest.
            </div>
          </div>
        </div>

        {/* Tabela Comparativa das 5 Estratégias */}
        <div className="overflow-x-auto border-t border-border/60 pt-4">
          <div className="mb-2 text-xs font-medium text-muted-foreground">
            Comparativo base das {CASINO_STRATEGY_PROFILES.length} arquiteturas (do zero · stake ${config.baseStakeUsd.toFixed(2)}, meta +${config.stopWinUsd.toFixed(2)}, stop -${config.stopLossUsd.toFixed(2)}
            {config.trailingProfitLockEnabled
              ? `, trava ${Math.round((config.trailingProfitLockRatio ?? 0.7) * 100)}% do pico`
              : ''}
            )
          </div>
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Estratégia</th>
                <th className="py-2 pr-3 text-right font-medium">Risco 4 Passos</th>
                <th className="py-2 pr-3 text-right font-medium">Sobrev. Ciclo</th>
                <th className="py-2 pr-3 text-right font-medium">Batem Meta</th>
                <th className="py-2 pr-3 text-right font-medium">Trava Lucro</th>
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
                    <td className="py-2.5 pr-3 text-right text-amber-600 dark:text-amber-400">
                      {row.trailingLockHitRatePct.toFixed(1)}%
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

      {/* ZONA 4: Relatório Completo da Sessão para Estudos & Exportação */}
      <section
        id="digits-study-report"
        className="rounded-xl border border-border bg-card p-5 space-y-5"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <FileText className="h-4 w-4 text-amber-500" />
              Relatório Completo da Sessão (Estudos · Conta {accountType === 'real' ? 'Real' : 'Demo'})
            </h2>
            <p className="text-xs text-muted-foreground">
              Consolida configuração, trava de lucro, curva de patrimônio, métricas de risco, qualidade da execução Deriv, distribuição dos dígitos e Monte Carlo para análise.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyMarkdownReport()}
              className="text-xs whitespace-nowrap"
            >
              {copiedReport ? (
                <Check className="mr-1.5 h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="mr-1.5 h-3.5 w-3.5" />
              )}
              {copiedReport ? 'Copiado' : 'Copiar Resumo'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportCsv}
              className="text-xs whitespace-nowrap"
            >
              <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              CSV (Planilha)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportJson}
              className="text-xs whitespace-nowrap"
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              JSON (Dados)
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleExportMarkdown}
              className="text-xs whitespace-nowrap"
            >
              <FileText className="mr-1.5 h-3.5 w-3.5" />
              Relatório .md
            </Button>
          </div>
        </div>

        {/* 6 Indicadores Analíticos da Sessão */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Volume / ROI Giro</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-foreground">
              ${studyReport.session.totalStakedUsd.toFixed(2)}
            </div>
            <div
              className={cn(
                'text-[11px] font-mono tabular-nums',
                studyReport.session.roiOnTurnoverPct > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : studyReport.session.roiOnTurnoverPct < 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-muted-foreground'
              )}
            >
              ROI {studyReport.session.roiOnTurnoverPct >= 0 ? '+' : ''}
              {studyReport.session.roiOnTurnoverPct.toFixed(2)}%
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Profit Factor</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-foreground">
              {studyReport.session.profitFactor === null
                ? '—'
                : studyReport.session.profitFactor >= 999
                ? '∞'
                : studyReport.session.profitFactor.toFixed(2)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              +${studyReport.session.grossProfitUsd.toFixed(2)} / -${studyReport.session.grossLossUsd.toFixed(2)}
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Pico / Retenção</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              +${studyReport.session.peakPnlUsd.toFixed(2)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              {studyReport.session.profitRetentionPct !== null
                ? `Retenção ${studyReport.session.profitRetentionPct.toFixed(0)}%`
                : 'Drawdown -$' + studyReport.session.maxDrawdownUsd.toFixed(2)}
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Ciclos & Travas</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-foreground">
              {studyReport.session.completedCycles} OK
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              {studyReport.session.bustedCycles} teto · {studyReport.session.alternationStops} altern.
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Sequências / Gale</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-foreground">
              +{studyReport.session.bestWinStreak}W / -{studyReport.session.worstLossStreak}L
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Máx. G{studyReport.session.maxGaleHit} · Altern. {studyReport.session.maxAlternationHit}
            </div>
          </div>

          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Execução Deriv</div>
            <div className="mt-1 font-mono text-lg font-bold tabular-nums text-foreground">
              {studyReport.executionQuality.avgSettlementMs !== null
                ? `${studyReport.executionQuality.avgSettlementMs}ms`
                : '—'}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Buy {studyReport.executionQuality.avgBuyAckMs !== null ? `${studyReport.executionQuality.avgBuyAckMs}ms` : '—'} · RTT{' '}
              {studyReport.executionQuality.avgWsRttMs !== null ? `${studyReport.executionQuality.avgWsRttMs}ms` : '—'}
            </div>
          </div>
        </div>

        {/* Curva de Patrimônio da Sessão (SVG leve e responsivo) */}
        <div className="rounded-lg border border-border/70 bg-background/50 p-4">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground">
              Curva de Patrimônio Acumulado ({studyReport.equityCurve.length} trade{studyReport.equityCurve.length === 1 ? '' : 's'} liquidado{studyReport.equityCurve.length === 1 ? '' : 's'})
            </span>
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums text-muted-foreground">
              <span>Zero ($0.00)</span>
              {trailingStatus.armed && trailingStatus.floorPnlUsd !== null && (
                <span className="text-amber-600 dark:text-amber-400">
                  Piso 70% (+${trailingStatus.floorPnlUsd.toFixed(2)})
                </span>
              )}
              <span>
                Motivo/Estado: <strong className="text-foreground">{studyReport.session.stopReason ?? 'EM ANDAMENTO'}</strong>
              </span>
            </div>
          </div>

          {studyReport.equityCurve.length >= 2 ? (
            (() => {
              const pts = studyReport.equityCurve;
              const values = [0, ...pts.map((p) => p.cumulativePnlUsd)];
              if (trailingStatus.armed && trailingStatus.floorPnlUsd !== null) {
                values.push(trailingStatus.floorPnlUsd);
              }
              const minVal = Math.min(...values);
              const maxVal = Math.max(...values);
              const span = Math.max(0.25, maxVal - minVal);
              const W = 720;
              const H = 132;
              const padX = 14;
              const padY = 14;
              const toX = (idx: number) =>
                padX + (idx / Math.max(1, pts.length)) * (W - padX * 2);
              const toY = (v: number) =>
                H - padY - ((v - minVal) / span) * (H - padY * 2);

              const polylinePoints = [
                `${toX(0).toFixed(1)},${toY(0).toFixed(1)}`,
                ...pts.map((p, i) => `${toX(i + 1).toFixed(1)},${toY(p.cumulativePnlUsd).toFixed(1)}`),
              ].join(' ');
              const zeroY = toY(0);
              const floorY =
                trailingStatus.armed && trailingStatus.floorPnlUsd !== null
                  ? toY(trailingStatus.floorPnlUsd)
                  : null;
              const lastPnl = pts[pts.length - 1]!.cumulativePnlUsd;

              return (
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  className="h-32 w-full overflow-visible"
                  role="img"
                  aria-label="Curva de patrimônio acumulado da sessão Deriv Digits"
                >
                  <line
                    x1={padX}
                    y1={zeroY}
                    x2={W - padX}
                    y2={zeroY}
                    stroke="currentColor"
                    strokeOpacity={0.25}
                    strokeDasharray="4 4"
                  />
                  {floorY !== null && (
                    <line
                      x1={padX}
                      y1={floorY}
                      x2={W - padX}
                      y2={floorY}
                      stroke="#f59e0b"
                      strokeOpacity={0.7}
                      strokeDasharray="3 3"
                    />
                  )}
                  <polyline
                    fill="none"
                    stroke={lastPnl >= 0 ? '#10b981' : '#ef4444'}
                    strokeWidth={2.2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={polylinePoints}
                  />
                  {pts.length <= 60 &&
                    pts.map((p, i) => (
                      <circle
                        key={p.contractId}
                        cx={toX(i + 1)}
                        cy={toY(p.cumulativePnlUsd)}
                        r={2.8}
                        fill={p.won ? '#10b981' : '#ef4444'}
                      >
                        <title>
                          {`#${p.tradeIndex} · ${p.won ? 'Ganho' : 'Perda'} ${formatUsd(p.profitUsd)} · Acumulado ${formatUsd(p.cumulativePnlUsd)}`}
                        </title>
                      </circle>
                    ))}
                </svg>
              );
            })()
          ) : (
            <div className="py-6 text-center text-xs text-muted-foreground">
              Execute ao menos 2 operações nesta sessão para traçar a curva de patrimônio. Você já pode exportar a configuração e o Monte Carlo atual pelos botões acima.
            </div>
          )}
        </div>

        {/* Desempenho por Etapa do Ciclo (G0 / G1 / G2 / G3) */}
        {studyReport.stepBreakdown.length > 0 && (
          <div className="rounded-lg border border-border/70 bg-background/50 p-4">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-foreground">
                Raio-X por Etapa do Ciclo (Payout Real Pago pela Deriv vs Resultado)
              </span>
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                Margem casa G0: {studyReport.stakeEfficiency.actualHouseEdgePct.toFixed(2)}%
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-1.5 pr-3 font-medium">Etapa</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Trades</th>
                    <th className="py-1.5 pr-3 text-right font-medium">V / D</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Acerto</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Payout Real</th>
                    <th className="py-1.5 pr-3 text-right font-medium">Volume</th>
                    <th className="py-1.5 text-right font-medium">Resultado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 font-mono tabular-nums">
                  {studyReport.stepBreakdown.map((row) => (
                    <tr key={row.stepLabel}>
                      <td className="py-1.5 pr-3 font-sans font-medium text-foreground">
                        {row.stepLabel}
                      </td>
                      <td className="py-1.5 pr-3 text-right">{row.trades}</td>
                      <td className="py-1.5 pr-3 text-right text-muted-foreground">
                        {row.wins} / {row.losses}
                      </td>
                      <td className="py-1.5 pr-3 text-right">{row.winRatePct.toFixed(1)}%</td>
                      <td className="py-1.5 pr-3 text-right text-muted-foreground">
                        {row.avgRealWinPayoutPct !== null ? `+${row.avgRealWinPayoutPct.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-1.5 pr-3 text-right">${row.totalStakedUsd.toFixed(2)}</td>
                      <td
                        className={cn(
                          'py-1.5 text-right font-semibold',
                          row.netPnlUsd > 0 && 'text-emerald-600 dark:text-emerald-400',
                          row.netPnlUsd < 0 && 'text-red-600 dark:text-red-400'
                        )}
                      >
                        {formatUsd(row.netPnlUsd)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Prévia expansível do relatório textual completo */}
        <div className="border-t border-border/60 pt-3">
          <button
            type="button"
            onClick={() => setShowReportPreview((v) => !v)}
            className="text-xs font-medium text-amber-600 hover:underline dark:text-amber-400"
          >
            {showReportPreview
              ? 'Ocultar prévia completa do relatório (Markdown)'
              : 'Visualizar relatório completo em texto (Markdown)'}
          </button>
          {showReportPreview && (
            <pre className="mt-3 max-h-80 overflow-auto rounded-lg border border-border bg-muted/40 p-3.5 font-mono text-[11px] leading-relaxed text-foreground whitespace-pre-wrap">
              {formatDigitsStudyReportMarkdown(studyReport)}
            </pre>
          )}
        </div>
      </section>

      {/* ZONA 5: Recibos Confirmados pela Deriv */}
      <section className="rounded-xl border border-border bg-card p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              Recibos Confirmados pela Deriv.com
            </h2>
            <p className="text-xs text-muted-foreground">
              Cada linha exibe a conta (Demo/Real), o ID oficial do contrato, a cotação de saída com zeros preservados, o dígito final e a latência real medida.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-muted/60 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setReceiptAccountFilter('active')}
                className={cn(
                  'rounded-md px-2.5 py-1 transition-colors whitespace-nowrap',
                  receiptAccountFilter === 'active'
                    ? 'bg-background font-semibold text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Conta {accountType === 'real' ? 'Real' : 'Demo'}
              </button>
              <button
                type="button"
                onClick={() => setReceiptAccountFilter('all')}
                className={cn(
                  'rounded-md px-2.5 py-1 transition-colors whitespace-nowrap',
                  receiptAccountFilter === 'all'
                    ? 'bg-background font-semibold text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                Todos ({operationsLog.length})
              </button>
            </div>
            {operationsLog.some((op) => op.status === 'pending') && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!isConnected || isReconciling}
                onClick={async () => {
                  setIsReconciling(true);
                  const count = await reconcilePendingContracts();
                  setIsReconciling(false);
                  toast({
                    title: count > 0 ? `${count} contrato(s) reconciliado(s)` : 'Nenhum contrato pendente liquidado',
                    description: 'Consulta direta via proposal_open_contract concluída na Deriv.',
                  });
                }}
                className="text-xs whitespace-nowrap"
              >
                <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', isReconciling && 'animate-spin')} />
                Reconciliar Pendentes
              </Button>
            )}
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
        </div>

        {(() => {
          const visibleOps = operationsLog.filter((op: any) => {
            if (receiptAccountFilter === 'all') return true;
            return !op.accountType || op.accountType === accountType;
          });

          if (visibleOps.length === 0) {
            return (
              <div className="rounded-lg border border-dashed border-border py-10 text-center">
                <p className="text-sm font-medium text-foreground">
                  Nenhum contrato liquidado na conta {accountType === 'real' ? 'Real' : 'Demo'} ainda
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Use &quot;Disparo Manual&quot; ou &quot;Iniciar Piloto&quot; para executar na Deriv e auditar o recibo oficial aqui.
                </p>
              </div>
            );
          }

          return (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Conta / Contrato</th>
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
                  {visibleOps.slice(0, 40).map((op: any) => {
                    const vlog = op.validationLog as any;
                    const opAcc: 'demo' | 'real' = op.accountType === 'real' ? 'real' : 'demo';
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
                        <td className="py-2.5 pr-3 text-foreground whitespace-nowrap">
                          <span
                            className={cn(
                              'mr-1.5 inline-block rounded px-1.5 py-0.5 font-sans text-[10px] font-semibold uppercase',
                              opAcc === 'real'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-muted text-muted-foreground'
                            )}
                          >
                            {opAcc}
                          </span>
                          #{op.id}
                        </td>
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
          );
        })()}
      </section>
    </div>
  );
}
