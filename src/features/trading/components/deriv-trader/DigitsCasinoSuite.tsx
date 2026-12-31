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
  KeyRound,
  Lock,
  OctagonAlert,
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
import { DigitsHistorianPanel } from '@/features/trading/components/deriv-trader/DigitsHistorianPanel';
import {
  analyzeStakeEfficiency,
  applySettledTradeToCasinoState,
  buildDigitsSessionStudyReport,
  CASINO_STRATEGY_PROFILES,
  computeDigitDistribution,
  computeNextCasinoOrder,
  computeSignalEconomics,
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
  type HistorianOrderInput,
} from '@/engines/deriv-digits-casino-engine';
import {
  ALL_HISTORIAN_CONTRACT_BUCKETS,
  HISTORIAN_HYPOTHESIS_CATALOG,
  MARKOV_MODEL_RULE_ID,
  analyzeMultiHorizonDigits,
  createHistorianApprovalSnapshot,
  createInitialArenaScoreboard,
  DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT,
  computeLiveContractHouseEdgePct,
  evaluateAdaptiveHistorianPulse,
  evaluateHistorianArenaRound,
  evaluateLearnedMarkovPolicySignal,
  getHistorianHypothesisById,
  updateArenaScoreboardWithTick,
  validateHistorianApproval,
  type HistorianApprovalSnapshot,
  type HistorianArenaDecision,
  type HistorianArenaScoreboard,
  type HistorianAuditReport,
  type HistorianContractBucket,
  type HistorianControlTestResult,
  type HistorianExecutionProfile,
  type HistorianSensitivity,
} from '@/engines/deriv-digits-historian-engine';
import {
  isHistorianCancelledError,
  runHistorianAuditInWorker,
  runHistorianControlTestInWorker,
  terminateAllHistorianWorkers,
} from '@/engines/deriv-digits-historian-worker-client';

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
      appliedContractIds: Array.isArray(parsed?.sessionState?.appliedContractIds)
        ? parsed.sessionState.appliedContractIds
            .map((id: unknown) => Number(id))
            .filter((id: number) => Number.isFinite(id))
        : [],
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
    hasUnknownOrderState,
    unknownOrderMessage,
    executionTelemetry,
    isChartLoading,
    fetchPaginatedDigitTicksHistory,
    operatorAuthStatus,
    isOperatorAuthenticated = false,
    loginOrClaimOperator,
    logoutOperator,
    serverGatewayStatus = null,
    toggleServerKillSwitch,
    updateServerRiskPolicy,
    serverKillSwitchActive = false,
    realAccountServerReady,
  } = useDerivApiDigits();

  const [operatorPasscodeInput, setOperatorPasscodeInput] = useState('');
  const [operatorAuthBusy, setOperatorAuthBusy] = useState(false);
  const [operatorAuthError, setOperatorAuthError] = useState<string | null>(null);
  const [killSwitchBusy, setKillSwitchBusy] = useState(false);
  const [policyMaxStakeInput, setPolicyMaxStakeInput] = useState('10');
  const [policyDailyLossInput, setPolicyDailyLossInput] = useState('25');
  const [policySaving, setPolicySaving] = useState(false);

  useEffect(() => {
    if (serverGatewayStatus?.policy) {
      setPolicyMaxStakeInput(String(serverGatewayStatus.policy.maxStakeUsd));
      setPolicyDailyLossInput(String(serverGatewayStatus.policy.dailyLossLimitUsd));
    }
  }, [serverGatewayStatus?.policy]);

  const isRealAccountGatewayBlocked =
    accountType === 'real' && (realAccountServerReady === false || serverKillSwitchActive);

  const [config, setConfig] = useState<DigitsCasinoConfig>(DEFAULT_DIGITS_CASINO_CONFIG);
  const [sessionState, setSessionState] = useState<CasinoSessionState>(() =>
    createInitialCasinoSessionState()
  );
  const [sessionStartedAtMs, setSessionStartedAtMs] = useState<number | null>(null);
  const [hasHydratedAccount, setHasHydratedAccount] = useState<'demo' | 'real' | null>(null);
  const [freqWindow, setFreqWindow] = useState<25 | 100 | 500>(100);
  const [isAutopilotOn, setIsAutopilotOn] = useState(false);

  useEffect(() => {
    if (serverKillSwitchActive && isAutopilotOn) {
      setIsAutopilotOn(false);
      setLastExecutionBanner('Botão de parada de emergência do servidor ativo — piloto interrompido.');
    }
  }, [serverKillSwitchActive, isAutopilotOn]);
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
  const [historianAuditReport, setHistorianAuditReport] = useState<HistorianAuditReport | null>(null);
  const [historianApprovalSnapshot, setHistorianApprovalSnapshot] =
    useState<HistorianApprovalSnapshot | null>(null);
  const [approvalClockMs, setApprovalClockMs] = useState<number>(() => Date.now());
  const [historianControlResult, setHistorianControlResult] =
    useState<HistorianControlTestResult | null>(null);
  const [historianAutoStatus, setHistorianAutoStatus] = useState<
    'idle' | 'calibrating_ticks' | 'calibrating_control' | 'ready' | 'error'
  >('idle');
  const [historianAutoProgress, setHistorianAutoProgress] = useState<{
    fetched: number;
    target: number;
    page: number;
    totalPages: number;
  } | null>(null);
  const [historianLastFromCache, setHistorianLastFromCache] = useState<boolean>(false);
  const [arenaScoreboard, setArenaScoreboard] = useState<HistorianArenaScoreboard>(() =>
    createInitialArenaScoreboard()
  );
  const autoCalibratedKeyRef = useRef<string | null>(null);
  const autoCalibratingRef = useRef<boolean>(false);
  const calibrationAbortRef = useRef<AbortController | null>(null);
  const calibrationRunIdRef = useRef<number>(0);
  const calibrationContextKeyRef = useRef<string | null>(null);
  const controlTestAbortRef = useRef<AbortController | null>(null);
  const historianAuditReportRef = useRef<HistorianAuditReport | null>(null);
  historianAuditReportRef.current = historianAuditReport;
  const historianApprovalSnapshotRef = useRef<HistorianApprovalSnapshot | null>(null);
  historianApprovalSnapshotRef.current = historianApprovalSnapshot;
  const activeSymbolRef = useRef<string | null>(activeSymbol);
  activeSymbolRef.current = activeSymbol;
  const accountTypeRef = useRef<'demo' | 'real'>(accountType);
  accountTypeRef.current = accountType;

  // Relógio leve (5s) para expirar automaticamente a aprovação de 10 minutos da Historiadora na UI e no piloto
  useEffect(() => {
    if (config.mode !== 'HISTORIADORA_25' || !historianApprovalSnapshot) return;
    setApprovalClockMs(Date.now());
    const id = setInterval(() => {
      setApprovalClockMs(Date.now());
    }, 5000);
    return () => clearInterval(id);
  }, [config.mode, historianApprovalSnapshot]);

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
  const mountedAtMsRef = useRef<number>(Date.now());
  const seenPendingContractIdsRef = useRef<Set<number>>(new Set());
  const ignoredPreSessionIdsRef = useRef<Set<number>>(new Set());

  const pendingSessionOps = useMemo(() => {
    return operationsLog.filter((op: any) => {
      if (op.status !== 'pending' || !op.id) return false;
      if (op.accountType && op.accountType !== accountType) return false;
      return true;
    });
  }, [accountType, operationsLog]);

  const pendingContractsCount = Math.max(
    pendingSessionOps.length,
    executionTelemetry.pendingContracts
  );
  // Uma ordem em voo iniciada agora (`isOrderInFlight`) fica normalmente `pending` por ~1–2s até o tick liquidar;
  // ela NÃO é pendência órfã e não deve derrubar o piloto automático.
  const unmanagedPendingCount = Math.max(0, pendingContractsCount - (isOrderInFlight ? 1 : 0));
  const hasBlockingExecutionState = hasUnknownOrderState || unmanagedPendingCount > 0;
  const hasBlockingExecutionStateRef = useRef(hasBlockingExecutionState);
  hasBlockingExecutionStateRef.current = hasBlockingExecutionState;
  const pendingContractsCountRef = useRef(unmanagedPendingCount);
  pendingContractsCountRef.current = unmanagedPendingCount;
  const hasUnknownOrderStateRef = useRef(hasUnknownOrderState);
  hasUnknownOrderStateRef.current = hasUnknownOrderState;

  // Registra contratos vistos como pendentes nesta sessão para garantir reconciliação mesmo com desvio de relógio
  useEffect(() => {
    for (const op of pendingSessionOps) {
      const cid = Number(op.id);
      if (Number.isFinite(cid)) seenPendingContractIdsRef.current.add(cid);
    }
  }, [pendingSessionOps]);

  // Carrega estado persistido (ciclo, déficit, Stop-Loss/Stop-Win e appliedContractIds) separado por conta Demo vs Real
  useEffect(() => {
    setIsAutopilotOn(false);
    setRealAccountConfirmed(false);
    setHistorianApprovalSnapshot(null);
    historianApprovalSnapshotRef.current = null;
    autoCalibratedKeyRef.current = null;
    const loaded = loadPersistedDigitsState(accountType);
    setConfig(loaded.config);
    setDebouncedSimConfig(loaded.config);
    setSessionState(loaded.sessionState);
    setSessionStartedAtMs(loaded.sessionStartedAtMs);
    sessionStateRef.current = loaded.sessionState;
    configRef.current = loaded.config;
    seenPendingContractIdsRef.current.clear();
    ignoredPreSessionIdsRef.current.clear();
    setHasHydratedAccount(accountType);
  }, [accountType]);

  // Persiste estado da sessão e configuração sempre que mudar (nunca perde ciclo/Stop-Loss/appliedContractIds no F5)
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

  // Bloqueia/pausa imediatamente o piloto sempre que houver contrato pendente órfão ou compra em estado desconhecido
  useEffect(() => {
    if (hasBlockingExecutionState && isAutopilotOn) {
      setIsAutopilotOn(false);
      setLastExecutionBanner(
        hasUnknownOrderState
          ? unknownOrderMessage ||
              'Piloto bloqueado: compra em estado desconhecido — reconcilie portfolio/profit_table antes de continuar.'
          : `Piloto bloqueado: ${unmanagedPendingCount} contrato(s) pendente(s) aguardando confirmação oficial da Deriv.`
      );
    }
  }, [
    hasBlockingExecutionState,
    hasUnknownOrderState,
    isAutopilotOn,
    unmanagedPendingCount,
    unknownOrderMessage,
  ]);

  // Reconciliação idempotente: aplica ao CasinoSessionState TODO contrato liquidado (inclusive reconciliados
  // via proposal_open_contract / portfolio / profit_table) exatamente UMA VEZ por contract_id.
  useEffect(() => {
    if (hasHydratedAccount !== accountType) return;
    if (operationsLog.length === 0) return;

    const current = sessionStateRef.current;
    const alreadyApplied = new Set<number>(
      Array.isArray(current.appliedContractIds) ? current.appliedContractIds : []
    );
    const boundaryMs = sessionStartedAtMs ?? mountedAtMsRef.current;

    const settledCandidates = operationsLog
      .filter((op: any) => {
        if (!op || (op.status !== 'won' && op.status !== 'lost')) return false;
        const cid = Number(op.id);
        if (!Number.isFinite(cid)) return false;
        if (alreadyApplied.has(cid)) return false;
        if (ignoredPreSessionIdsRef.current.has(cid)) return false;
        if (op.accountType && op.accountType !== accountType) return false;
        if (seenPendingContractIdsRef.current.has(cid)) return true;
        const ts =
          parseOperationTimestampMs(op.timestamp) ?? parseOperationTimestampMs(op.exitTimestamp);
        if (ts !== null && ts < boundaryMs - 15000) return false;
        return true;
      })
      .sort((a: any, b: any) => {
        const ta = parseOperationTimestampMs(a.timestamp) ?? parseOperationTimestampMs(a.exitTimestamp) ?? 0;
        const tb = parseOperationTimestampMs(b.timestamp) ?? parseOperationTimestampMs(b.exitTimestamp) ?? 0;
        if (ta !== tb) return ta - tb;
        return Number(a.id) - Number(b.id);
      });

    if (settledCandidates.length === 0) return;

    let nextState = current;
    let appliedCount = 0;
    let hadLoss = false;
    let lastAppliedId: number | null = null;

    for (const op of settledCandidates as any[]) {
      const cid = Number(op.id);
      const stakeUsd = Number.isFinite(Number(op.stake))
        ? Number(op.stake)
        : configRef.current.baseStakeUsd;
      const won = op.status === 'won';
      const profitUsd =
        typeof op.result === 'number' && Number.isFinite(op.result)
          ? op.result
          : won
          ? stakeUsd * livePayoutsRef.current.payout70
          : -stakeUsd;
      const vlog = op.validationLog as any;
      const exitDigit =
        typeof vlog?.exitDigit === 'number' && Number.isFinite(vlog.exitDigit)
          ? vlog.exitDigit
          : 0;

      const opContractType =
        typeof op.contractType === 'string' &&
        ['DIGITOVER', 'DIGITUNDER', 'DIGITEVEN', 'DIGITODD', 'DIGITMATCH', 'DIGITDIFF'].includes(
          op.contractType
        )
          ? (op.contractType as
              | 'DIGITOVER'
              | 'DIGITUNDER'
              | 'DIGITEVEN'
              | 'DIGITODD'
              | 'DIGITMATCH'
              | 'DIGITDIFF')
          : undefined;
      const opBarrier =
        typeof vlog?.barrier === 'number' && Number.isFinite(vlog.barrier)
          ? vlog.barrier
          : undefined;

      const updated = applySettledTradeToCasinoState(
        nextState,
        configRef.current,
        {
          won,
          stakeUsd,
          profitUsd,
          exitDigit,
          contractId: cid,
          contractType: opContractType,
          barrier: opBarrier,
        },
        livePayoutsRef.current,
        { accountType }
      );

      if (updated !== nextState) {
        nextState = updated;
        appliedCount += 1;
        lastAppliedId = cid;
        if (!won) hadLoss = true;
        seenPendingContractIdsRef.current.delete(cid);
      }
    }

    if (appliedCount === 0) return;

    sessionStateRef.current = nextState;
    setSessionState(nextState);
    if (hadLoss) {
      setLossResampleOffset((prev) => prev + 97);
    }

    setLastExecutionBanner(
      appliedCount === 1
        ? `Contrato #${lastAppliedId} reconciliado e aplicado ao estado da sessão (PnL ${formatUsd(nextState.sessionPnlUsd)}).`
        : `${appliedCount} contratos reconciliados e aplicados ao estado da sessão (PnL ${formatUsd(nextState.sessionPnlUsd)}).`
    );

    if (nextState.stopReason) {
      setIsAutopilotOn(false);
      const isPositiveStop =
        nextState.stopReason === 'STOP_WIN' || nextState.stopReason === 'TRAILING_PROFIT_LOCK';
      toast({
        title:
          nextState.stopReason === 'STOP_WIN'
            ? 'Meta de lucro atingida (reconciliação)'
            : nextState.stopReason === 'TRAILING_PROFIT_LOCK'
            ? 'Lucro travado após reconciliação'
            : 'Sessão pausada por proteção após reconciliação',
        description: nextState.lastEventNote || `PnL atualizado: ${formatUsd(nextState.sessionPnlUsd)}.`,
        variant: isPositiveStop ? 'default' : 'destructive',
      });
    }
  }, [accountType, hasHydratedAccount, operationsLog, sessionStartedAtMs, toast]);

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

  const isRealHistorianLocked = accountType === 'real' && config.mode === 'HISTORIADORA_25';

  const ladderPreview = useMemo(
    () =>
      previewRecoveryLadder(
        isRealHistorianLocked ? { ...config, maxMartingaleSteps: 0 } : config,
        livePayouts
      ),
    [config, isRealHistorianLocked, livePayouts]
  );

  const stakeEfficiency = useMemo(
    () => analyzeStakeEfficiency(config, livePayouts),
    [config, livePayouts]
  );

  const trailingStatus = useMemo(
    () => computeTrailingProfitLockStatus(sessionState, config),
    [config, sessionState]
  );

  // Descarta auditoria Historiadora de outro ativo ao trocar de símbolo
  const activeAuditForSymbol = useMemo(() => {
    if (!historianAuditReport || !activeSymbol) return null;
    return historianAuditReport.symbol === activeSymbol ? historianAuditReport : null;
  }, [activeSymbol, historianAuditReport]);

  // Validação estrita de aprovação (expira em 10 min ou ao mudar ativo, conta, stake base ou payout)
  const historianApprovalStatus = useMemo(
    () =>
      validateHistorianApproval({
        report: historianAuditReport,
        snapshot: historianApprovalSnapshot,
        currentSymbol: activeSymbol,
        currentAccountType: accountType,
        currentBaseStakeUsd: config.baseStakeUsd,
        currentPayouts: livePayouts,
        nowMs: approvalClockMs,
      }),
    [
      accountType,
      activeSymbol,
      approvalClockMs,
      config.baseStakeUsd,
      historianApprovalSnapshot,
      historianAuditReport,
      livePayouts,
    ]
  );

  const approvedAuditForExecution = historianApprovalStatus.valid ? activeAuditForSymbol : null;

  // Monitoramento Multi-Horizonte (10/25/50/100) + Blocos de 25 + Gaps + Markov ao vivo
  const multiHorizon = useMemo(
    () => analyzeMultiHorizonDigits(recentDigits, 8),
    [recentDigits]
  );

  const isDemoDynamicRecoveryActive =
    accountType === 'demo' &&
    config.mode === 'HISTORIADORA_25' &&
    Boolean(config.historianDemoRecoveryEnabled);

  const historianMaxHouseEdgePct =
    typeof config.historianMaxHouseEdgePct === 'number' &&
    Number.isFinite(config.historianMaxHouseEdgePct) &&
    config.historianMaxHouseEdgePct > 0
      ? config.historianMaxHouseEdgePct
      : DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT;

  // Motor de Pulso Adaptativo Multi-Contrato (score 0–100 atualizado a cada tick)
  const adaptivePulse = useMemo(() => {
    const rawBuckets: HistorianContractBucket[] =
      config.historianEnabledBuckets && config.historianEnabledBuckets.length > 0
        ? (config.historianEnabledBuckets as HistorianContractBucket[])
        : [...ALL_HISTORIAN_CONTRACT_BUCKETS];
    const effectiveBuckets = isDemoDynamicRecoveryActive
      ? rawBuckets.filter((b) => b !== 'MATCH')
      : rawBuckets;

    return evaluateAdaptiveHistorianPulse({
      recentDigits,
      payouts: livePayouts,
      sensitivity: (config.historianSensitivity ?? 'BALANCED') as HistorianSensitivity,
      enabledBuckets:
        effectiveBuckets.length > 0
          ? effectiveBuckets
          : ALL_HISTORIAN_CONTRACT_BUCKETS.filter((b) => b !== 'MATCH'),
      referenceMarkov: activeAuditForSymbol?.markovFullMatrix ?? null,
      maxHouseEdgePct: historianMaxHouseEdgePct,
    });
  }, [
    activeAuditForSymbol,
    config.historianEnabledBuckets,
    config.historianSensitivity,
    historianMaxHouseEdgePct,
    isDemoDynamicRecoveryActive,
    livePayouts,
    recentDigits,
  ]);

  const cancelInFlightCalibration = useCallback(() => {
    calibrationRunIdRef.current += 1;
    if (calibrationAbortRef.current) {
      calibrationAbortRef.current.abort();
      calibrationAbortRef.current = null;
    }
    if (controlTestAbortRef.current) {
      controlTestAbortRef.current.abort();
      controlTestAbortRef.current = null;
    }
    autoCalibratingRef.current = false;
    calibrationContextKeyRef.current = null;
  }, []);

  // Cancela calibração e limpa placar se o ativo OU a conta mudarem no meio do processo
  useEffect(() => {
    cancelInFlightCalibration();
    setArenaScoreboard(createInitialArenaScoreboard());
    autoCalibratedKeyRef.current = null;
    setHistorianAutoStatus('idle');
    setHistorianAutoProgress(null);
  }, [accountType, activeSymbol, cancelInFlightCalibration]);

  // Encerra Web Workers ao desmontar o componente
  useEffect(() => {
    return () => {
      cancelInFlightCalibration();
      terminateAllHistorianWorkers();
    };
  }, [cancelInFlightCalibration]);

  // Orquestrador Zero-Toque da Historiadora v2 (Web Worker + cancelamento seguro):
  // baixa 10.000 ticks reais da Deriv, executa a auditoria completa (Markov 10×10 + 18 arquétipos
  // no holdout cego de 30%) e o Controle Aleatório CSPRNG (EV = 0) em Web Worker dedicado.
  // Se ativo ou conta mudarem durante o processo, cancela e descarta resultados obsoletos.
  const triggerHistorianAutoCalibration = useCallback(
    async (opts?: { targetTicks?: number; forceRefresh?: boolean; silent?: boolean }) => {
      if (!activeSymbol || !isConnected || !fetchPaginatedDigitTicksHistory) return;

      const targetCount = opts?.targetTicks ?? 10000;
      const forceRefresh = Boolean(opts?.forceRefresh);
      const calibrationSymbol = activeSymbol;
      const calibrationAccountType = accountType;
      const contextKey = `${calibrationSymbol}:${calibrationAccountType}:${targetCount}`;

      if (autoCalibratingRef.current) {
        if (!forceRefresh && calibrationContextKeyRef.current === contextKey) {
          return;
        }
        // Nova calibração para outro contexto ou forceRefresh: cancela a execução anterior
        cancelInFlightCalibration();
      }

      const controller = new AbortController();
      const runId = ++calibrationRunIdRef.current;
      calibrationAbortRef.current = controller;
      calibrationContextKeyRef.current = contextKey;
      autoCalibratingRef.current = true;
      setHistorianAutoStatus('calibrating_ticks');
      setHistorianAutoProgress({
        fetched: 0,
        target: targetCount,
        page: 0,
        totalPages: Math.ceil(targetCount / 5000),
      });

      const calibrationStakeUsd = configRef.current.baseStakeUsd;
      const isStale = () =>
        controller.signal.aborted ||
        calibrationRunIdRef.current !== runId ||
        activeSymbolRef.current !== calibrationSymbol ||
        accountTypeRef.current !== calibrationAccountType;

      try {
        // Garante payouts ao vivo atualizados para todos os contratos Deriv no stake atual
        const freshPayouts = await refreshLivePayouts(
          calibrationSymbol,
          configRef.current.durationTicks,
          calibrationStakeUsd
        );
        if (isStale()) return;
        const usedPayouts = freshPayouts ?? livePayoutsRef.current;

        const { ticks, fromCache } = await fetchPaginatedDigitTicksHistory({
          symbol: calibrationSymbol,
          targetCount,
          forceRefresh,
          signal: controller.signal,
          onProgress: (p) => {
            if (!isStale()) setHistorianAutoProgress(p);
          },
        });
        if (isStale()) return;

        if (ticks.length < 500) {
          setHistorianAutoStatus('error');
          return;
        }

        setHistorianLastFromCache(fromCache);
        const report = await runHistorianAuditInWorker(
          {
            symbol: calibrationSymbol,
            ticks,
            payouts: usedPayouts,
            minHoldoutTrades: Math.min(100, Math.max(40, Math.floor(ticks.length * 0.01))),
            maxHouseEdgePct:
              configRef.current.historianMaxHouseEdgePct ?? DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT,
          },
          { signal: controller.signal }
        );
        if (isStale()) return;

        setHistorianAuditReport(report);
        if (report.honestyGatePassed && report.approvedResults.length > 0) {
          const nowMs = Date.now();
          const snap = createHistorianApprovalSnapshot({
            symbol: calibrationSymbol,
            accountType: calibrationAccountType,
            baseStakeUsd: calibrationStakeUsd,
            payouts: usedPayouts,
            approvedAtMs: nowMs,
            lastAuditedTickEpoch: report.endEpoch,
          });
          setHistorianApprovalSnapshot(snap);
          historianApprovalSnapshotRef.current = snap;
          setApprovalClockMs(nowMs);
        } else {
          setHistorianApprovalSnapshot(null);
          historianApprovalSnapshotRef.current = null;
        }

        // Seleciona automaticamente o modelo estatístico mais promissor
        const autoBestId =
          report.approvedResults[0]?.id ?? report.bestByHoldoutEv?.id ?? MARKOV_MODEL_RULE_ID;
        setConfig((prev) => ({
          ...prev,
          historianRuleId: autoBestId,
          historianEnabledBuckets: [...ALL_HISTORIAN_CONTRACT_BUCKETS],
        }));

        // Calibra automaticamente o Teste de Controle CSPRNG em Web Worker (payouts justos EV = 0)
        setHistorianAutoStatus('calibrating_control');
        const ctrl = await runHistorianControlTestInWorker(
          {
            trials: 20,
            sampleSizePerTrial: 3000,
            payouts: usedPayouts,
            fairZeroEv: true,
          },
          { signal: controller.signal }
        );
        if (isStale()) return;

        setHistorianControlResult(ctrl);
        autoCalibratedKeyRef.current = contextKey;
        setHistorianAutoStatus('ready');

        if (!opts?.silent) {
          toast({
            title: report.honestyGatePassed
              ? `Historiadora auto-calibrada: ${report.approvedResults.length} modelo(s) aprovado(s)`
              : 'Historiadora v2 auto-calibrada — Arena pronta',
            description: `${report.totalTicks.toLocaleString('pt-BR')} ticks auditados · Markov 10×10 + 18 arquétipos + Controle EV=0 ${ctrl.falsePositiveRatePct}% (IC 95%: ${ctrl.falsePositiveCi95LowPct}%–${ctrl.falsePositiveCi95HighPct}%).`,
          });
        }
      } catch (err) {
        if (isHistorianCancelledError(err) || isStale()) {
          return;
        }
        setHistorianAutoStatus('error');
      } finally {
        if (calibrationRunIdRef.current === runId) {
          autoCalibratingRef.current = false;
          calibrationAbortRef.current = null;
          calibrationContextKeyRef.current = null;
        }
      }
    },
    [
      accountType,
      activeSymbol,
      cancelInFlightCalibration,
      fetchPaginatedDigitTicksHistory,
      isConnected,
      refreshLivePayouts,
      toast,
    ]
  );

  // Recalibração explícita de aprovação expirada/invalidada: sempre baixa ticks novos (ignora cache)
  const handleRecalibrateHistorian = useCallback(() => {
    void triggerHistorianAutoCalibration({
      targetTicks: 10000,
      forceRefresh: true,
      silent: false,
    });
  }, [triggerHistorianAutoCalibration]);

  // Dispara auto-calibração imediatamente assim que HISTORIADORA_25 for selecionada
  useEffect(() => {
    if (config.mode !== 'HISTORIADORA_25') return;
    if (!isConnected || !activeSymbol) return;
    const key = `${activeSymbol}:${accountType}:10000`;
    if (autoCalibratedKeyRef.current === key && activeAuditForSymbol) return;
    void triggerHistorianAutoCalibration({
      targetTicks: 10000,
      forceRefresh: historianApprovalStatus.reasonCode === 'EXPIRED',
      silent: true,
    });
  }, [
    accountType,
    activeAuditForSymbol,
    activeSymbol,
    config.mode,
    historianApprovalStatus.reasonCode,
    isConnected,
    triggerHistorianAutoCalibration,
  ]);

  // Arena Autônoma: coloca os 3 perfis em concorrência simultânea em tempo real sobre os contratos Deriv
  const arenaDecision = useMemo<HistorianArenaDecision>(
    () =>
      evaluateHistorianArenaRound({
        recentDigits,
        payouts: livePayouts,
        accountType,
        auditReport: accountType === 'real' ? approvedAuditForExecution : activeAuditForSymbol,
        multiHorizon,
        scoreboard: arenaScoreboard,
        excludeMatches: isDemoDynamicRecoveryActive,
        maxHouseEdgePct: historianMaxHouseEdgePct,
      }),
    [
      accountType,
      activeAuditForSymbol,
      approvedAuditForExecution,
      arenaScoreboard,
      historianMaxHouseEdgePct,
      isDemoDynamicRecoveryActive,
      livePayouts,
      multiHorizon,
      recentDigits,
    ]
  );

  // Atualiza automaticamente o placar real em sombra dos 3 competidores a cada novo tick oficial da Deriv
  const arenaDecisionRef = useRef<HistorianArenaDecision>(arenaDecision);
  arenaDecisionRef.current = arenaDecision;
  useEffect(() => {
    if (!latestTick) return;
    if (configRef.current.mode !== 'HISTORIADORA_25') return;
    const currComps = arenaDecisionRef.current.competitors;
    const nextSignals: Partial<
      Record<'STRICT_SCIENTIFIC' | 'ADAPTIVE_PULSE_DEMO' | 'RULE_REPLAY_DEMO', typeof arenaDecision.liveSignal>
    > = {};
    for (const c of currComps) {
      nextSignals[c.profileId] = c.signal;
    }
    setArenaScoreboard((prev) =>
      updateArenaScoreboardWithTick(
        prev,
        latestTick.lastDigit,
        latestTick.epoch,
        livePayoutsRef.current,
        nextSignals
      )
    );
  }, [latestTick]);

  // Entrada da estratégia HISTORIADORA_25 (v2):
  // - Padrão em Demo: AUTO_TOURNAMENT (os 3 perfis competem automaticamente a cada rodada sobre todos os 40 contratos Deriv).
  // - Conta Real: SEMPRE impõe Trava Científica (aprovação válida <= 10 min no ativo/conta/stake/payout atual),
  //   stake fixo, sem G1+ e somente o contrato do modelo aprovado.
  const historianOrderInput = useMemo<HistorianOrderInput>(() => {
    const requestedProfile: HistorianExecutionProfile =
      config.historianProfile ?? 'AUTO_TOURNAMENT';

    if (accountType === 'real' && !historianApprovalStatus.valid) {
      return {
        gateOpen: false,
        gateMessage: historianApprovalStatus.message,
        ruleName: 'Trava de Conta Real',
        liveSignal: null,
        accountType: 'real',
        strictRealAccountLock: true,
      };
    }

    if (requestedProfile === 'AUTO_TOURNAMENT') {
      const winner = arenaDecision.winner;
      return {
        gateOpen: arenaDecision.gateOpen,
        gateMessage: arenaDecision.gateMessage,
        ruleName: winner
          ? `Arena · ${winner.shortLabel} (${winner.finalScore.toFixed(0)} pts)`
          : 'Arena Autônoma (3 Perfis)',
        liveSignal: arenaDecision.liveSignal,
        accountType,
        strictRealAccountLock: accountType === 'real',
      };
    }

    const effectiveProfile: HistorianExecutionProfile =
      accountType === 'real' ? 'STRICT_SCIENTIFIC' : requestedProfile;

    const ruleId = config.historianRuleId || MARKOV_MODEL_RULE_ID;
    const isMarkovRule = ruleId === MARKOV_MODEL_RULE_ID;
    const selectedDef = isMarkovRule
      ? null
      : getHistorianHypothesisById(ruleId) ?? HISTORIAN_HYPOTHESIS_CATALOG[0]!;
    const ruleShortName = isMarkovRule
      ? 'Markov 10×10 Treinado'
      : selectedDef?.shortName ?? 'Historiadora';

    const evaluateRuleLive = () => {
      const rawSig = isMarkovRule
        ? evaluateLearnedMarkovPolicySignal(
            recentDigits.slice(-40),
            activeAuditForSymbol?.learnedMarkovPolicy
          )
        : selectedDef
        ? selectedDef.evaluate(recentDigits.slice(-40))
        : null;
      if (isDemoDynamicRecoveryActive && rawSig?.contractType === 'DIGITMATCH') {
        return null;
      }
      return rawSig;
    };

    if (effectiveProfile === 'ADAPTIVE_PULSE_DEMO') {
      const pulseSig =
        adaptivePulse.shouldFire && adaptivePulse.selected ? adaptivePulse.selected.signal : null;
      const filteredPulseSig =
        isDemoDynamicRecoveryActive && pulseSig?.contractType === 'DIGITMATCH' ? null : pulseSig;
      const pulseEdgeBlocked =
        adaptivePulse.candidates.length > 0 &&
        adaptivePulse.candidates.every((c) => !c.passesHouseEdgeFilter);
      return {
        gateOpen: !pulseEdgeBlocked,
        gateMessage: pulseEdgeBlocked
          ? `Filtro de margem da casa (≤ ${historianMaxHouseEdgePct.toFixed(1)}%): nenhum contrato elegível passou no stake efetivo. Não operar.`
          : '',
        ruleName: `Pulso Adaptativo (${config.historianSensitivity ?? 'BALANCED'})`,
        liveSignal: pulseEdgeBlocked ? null : filteredPulseSig,
        accountType: 'demo',
        strictRealAccountLock: false,
      };
    }

    if (effectiveProfile === 'RULE_REPLAY_DEMO') {
      const replaySig = evaluateRuleLive();
      const replayEdge = replaySig
        ? computeLiveContractHouseEdgePct(replaySig.contractType, replaySig.barrier, livePayouts)
        : null;
      const blockedByEdge =
        replayEdge !== null && replayEdge > historianMaxHouseEdgePct + 1e-6;
      return {
        gateOpen: !blockedByEdge,
        gateMessage: blockedByEdge && replaySig
          ? `Filtro de margem da casa (≤ ${historianMaxHouseEdgePct.toFixed(1)}%): ${replaySig.contractLabel} tem custo real de ${replayEdge.toFixed(2)}% no stake efetivo. Não operar.`
          : '',
        ruleName: ruleShortName,
        liveSignal: blockedByEdge ? null : replaySig,
        accountType: 'demo',
        strictRealAccountLock: false,
      };
    }

    // STRICT_SCIENTIFIC (obrigatório em Conta Real)
    const validAudit = approvedAuditForExecution;
    const approvedIds = validAudit?.approvedResults.map((r) => r.id) ?? [];
    const targetApprovedId = approvedIds.includes(ruleId) ? ruleId : approvedIds[0] ?? null;
    const baseGateOpen = historianApprovalStatus.valid && targetApprovedId !== null;

    let liveSignal = null;
    if (baseGateOpen && targetApprovedId) {
      if (targetApprovedId === MARKOV_MODEL_RULE_ID) {
        liveSignal = evaluateLearnedMarkovPolicySignal(
          recentDigits.slice(-40),
          validAudit?.learnedMarkovPolicy
        );
      } else {
        const def = getHistorianHypothesisById(targetApprovedId);
        liveSignal = def ? def.evaluate(recentDigits.slice(-40)) : null;
      }
      if (isDemoDynamicRecoveryActive && liveSignal?.contractType === 'DIGITMATCH') {
        liveSignal = null;
      }
    }

    const strictEdge = liveSignal
      ? computeLiveContractHouseEdgePct(liveSignal.contractType, liveSignal.barrier, livePayouts)
      : null;
    const blockedByStrictEdge =
      strictEdge !== null && strictEdge > historianMaxHouseEdgePct + 1e-6;
    const gateOpen = baseGateOpen && !blockedByStrictEdge;

    const gateMessage = blockedByStrictEdge && liveSignal
      ? `Filtro de margem da casa (≤ ${historianMaxHouseEdgePct.toFixed(1)}%): ${liveSignal.contractLabel} tem custo real de ${strictEdge!.toFixed(2)}% no stake efetivo. Não operar.`
      : !historianApprovalStatus.valid
      ? historianApprovalStatus.message
      : !validAudit
      ? accountType === 'real'
        ? 'Trava de Honestidade (Conta Real): auditoria automática de 10.000 ticks reais em andamento — aguarde validação EV > 0 no holdout cego de 30% (Holm-Bonferroni < 0,05).'
        : 'Trava de Honestidade ativa no modo Científico Estrito: ative a Arena Autônoma (3 Perfis) para operar imediatamente em Demo.'
      : accountType === 'real'
      ? `Trava de Honestidade (Conta Real): nenhum modelo superou a margem da Deriv com Holm-Bonferroni < 0,05 no Holdout Cego de 30% (${validAudit.hypothesesTested} testados). Execução real bloqueada.`
      : `Trava de Honestidade ativa: nenhum modelo passou no Holdout Cego de 30% (Holm-Bonferroni < 0,05). Volte para a Arena Autônoma (3 Perfis) para operar ao vivo em Demo.`;

    return {
      gateOpen,
      gateMessage,
      ruleName: ruleShortName,
      liveSignal: blockedByStrictEdge ? null : liveSignal,
      accountType,
      strictRealAccountLock: accountType === 'real',
    };
  }, [
    accountType,
    activeAuditForSymbol,
    adaptivePulse,
    approvedAuditForExecution,
    arenaDecision,
    config.historianProfile,
    config.historianRuleId,
    config.historianSensitivity,
    historianApprovalStatus,
    historianMaxHouseEdgePct,
    isDemoDynamicRecoveryActive,
    livePayouts,
    recentDigits,
  ]);

  const historianOrderInputRef = useRef<HistorianOrderInput>(historianOrderInput);
  historianOrderInputRef.current = historianOrderInput;

  // Re-valida aprovação com relógio síncrono (Date.now()) no instante exato do disparo (Piloto ou Manual)
  const getLiveHistorianOrderInput = useCallback((nowMs: number = Date.now()): HistorianOrderInput => {
    const baseInput = historianOrderInputRef.current;
    const currAccount = accountTypeRef.current;
    const currProfile: HistorianExecutionProfile =
      configRef.current.historianProfile ?? 'AUTO_TOURNAMENT';
    const requiresScientificApproval =
      currAccount === 'real' || currProfile === 'STRICT_SCIENTIFIC';

    if (!requiresScientificApproval) {
      return {
        ...baseInput,
        accountType: currAccount,
        strictRealAccountLock: false,
      };
    }

    const liveValidation = validateHistorianApproval({
      report: historianAuditReportRef.current,
      snapshot: historianApprovalSnapshotRef.current,
      currentSymbol: activeSymbolRef.current,
      currentAccountType: currAccount,
      currentBaseStakeUsd: configRef.current.baseStakeUsd,
      currentPayouts: livePayoutsRef.current,
      nowMs,
    });

    if (!liveValidation.valid) {
      return {
        ...baseInput,
        gateOpen: false,
        gateMessage: liveValidation.message,
        liveSignal: null,
        accountType: currAccount,
        strictRealAccountLock: currAccount === 'real',
      };
    }

    return {
      ...baseInput,
      accountType: currAccount,
      strictRealAccountLock: currAccount === 'real',
    };
  }, []);

  // Pausa imediatamente o piloto em Conta Real se a aprovação expirar ou for invalidada (ativo/stake/payout/conta)
  useEffect(() => {
    if (
      isAutopilotOn &&
      config.mode === 'HISTORIADORA_25' &&
      accountType === 'real' &&
      !historianApprovalStatus.valid
    ) {
      setIsAutopilotOn(false);
      setLastExecutionBanner(historianApprovalStatus.message);
    }
  }, [accountType, config.mode, historianApprovalStatus, isAutopilotOn]);

  const nextPlan = useMemo(
    () =>
      computeNextCasinoOrder(
        sessionState,
        config,
        livePayouts,
        recentDigits,
        accountBalance.balance,
        config.mode === 'HISTORIADORA_25' ? historianOrderInput : null
      ),
    [
      accountBalance.balance,
      config,
      historianOrderInput,
      livePayouts,
      recentDigits,
      sessionState,
    ]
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
        effectiveMaxExposureUsd: lad.effectiveMaxExposureUsd,
        effectiveMaxReachableStep: lad.effectiveMaxReachableStep,
        hasStopLossBlockedSteps: lad.hasStopLossBlockedSteps,
        cycleSurvivalPct: lad.cycleSurvivalPct,
        stopWinHitRatePct: mc.stopWinHitRatePct,
        trailingLockHitRatePct: mc.trailingLockHitRatePct,
        positiveCloseRatePct: mc.positiveCloseRatePct,
        stopLossHitRatePct: mc.stopLossHitRatePct,
        avgFinalPnlUsd: mc.avgFinalPnlUsd,
        expectedValueUsd: mc.expectedValueUsd,
        avgVolumeStakedUsd: mc.avgVolumeStakedUsd,
        cvar5Usd: mc.cvar5Usd,
        worstDrawdownUsd: mc.worstDrawdownUsd,
      };
    });
  }, [baselineMonteCarlo, deferredSimConfig, livePayouts, simSeed]);

  const handleManualReconcile = useCallback(async () => {
    setIsReconciling(true);
    try {
      const reconciled = await reconcilePendingContracts({ forceFullCheck: true });
      toast({
        title: 'Reconciliação concluída',
        description:
          reconciled > 0
            ? `${reconciled} contrato(s) confirmado(s) via portfolio/profit_table e aplicados à sessão.`
            : 'Nenhum contrato órfão pendente na Deriv para esta conta.',
      });
    } finally {
      setIsReconciling(false);
    }
  }, [reconcilePendingContracts, toast]);

  const executeSingleStep = useCallback(
    async (initiator: 'Manual' | 'Piloto') => {
      if (orderInFlightRef.current) return;
      if (hasBlockingExecutionStateRef.current) {
        setIsAutopilotOn(false);
        const blockMsg = hasUnknownOrderStateRef.current
          ? unknownOrderMessage ||
            'Execução bloqueada: existe compra em estado desconhecido. Reconcilie portfolio/profit_table antes de operar.'
          : `Execução bloqueada: existem ${pendingContractsCountRef.current} contrato(s) pendente(s) sem liquidação confirmada.`;
        setLastExecutionBanner(blockMsg);
        toast({
          title: 'Execução bloqueada por pendência',
          description: blockMsg,
          variant: 'destructive',
        });
        return;
      }
      if (!isConnected || !activeSymbol) {
        toast({
          title: 'Sem conexão com a Deriv',
          description: 'Aguarde o WebSocket da Deriv conectar antes de disparar.',
          variant: 'destructive',
        });
        return;
      }
      if (serverKillSwitchActive) {
        toast({
          title: 'Botão de parada do servidor ativo',
          description: 'Desarme o botão de parada de emergência do servidor antes de enviar ordens.',
          variant: 'destructive',
        });
        setIsAutopilotOn(false);
        return;
      }
      if (isRealAccountGatewayBlocked) {
        toast({
          title: 'Conta Real bloqueada pelo Gateway de Segurança',
          description:
            'Autentique a sessão do operador no Gateway do Servidor e verifique DERIV_REAL_TOKEN (escopos read + trade) antes de operar em Conta Real.',
          variant: 'destructive',
        });
        setIsAutopilotOn(false);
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

      const liveHistorianInput =
        configRef.current.mode === 'HISTORIADORA_25'
          ? getLiveHistorianOrderInput(Date.now())
          : null;

      const plan = computeNextCasinoOrder(
        sessionStateRef.current,
        configRef.current,
        livePayoutsRef.current,
        recentDigitsRef.current,
        availableBalanceRef.current,
        liveHistorianInput
      );

      if (plan.historianGateBlocked) {
        setIsAutopilotOn(false);
        setLastExecutionBanner(plan.reason);
        toast({
          title: 'Trava de Honestidade (Historiadora)',
          description: plan.reason,
          variant: 'destructive',
        });
        return;
      }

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

      // Em HISTORIADORA_25, nunca dispara (nem no Manual) sem sinal válido do modelo;
      // nos demais modos, o Disparo Manual ignora apenas o filtro virtual de ritmo.
      if (!plan.shouldTrade) {
        if (initiator === 'Manual' && configRef.current.mode === 'HISTORIADORA_25') {
          setLastExecutionBanner(plan.reason);
          toast({
            title: 'Ordem bloqueada (Historiadora)',
            description: plan.reason,
            variant: 'destructive',
          });
          return;
        }
        if (initiator === 'Piloto') {
          return;
        }
      }

      if (sessionStartedAtMs === null) {
        setSessionStartedAtMs(Date.now());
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
          const isUnknown = Boolean(res.unknownState || res.executionState === 'unknown');
          setLastExecutionBanner(
            isUnknown
              ? `Estado desconhecido — piloto bloqueado: ${res.message}`
              : `Execução pausada: ${res.message}`
          );
          toast({
            title: isUnknown
              ? 'Estado desconhecido — reconciliação obrigatória'
              : 'Ordem não confirmada pela Deriv',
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
            contractType: plan.contractType,
            barrier: plan.barrier,
            expectedPayoutRatio: plan.expectedPayoutRatio,
          },
          livePayoutsRef.current,
          { accountType }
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
      getLiveHistorianOrderInput,
      isConnected,
      realAccountConfirmed,
      sessionStartedAtMs,
      symbolSupportsDigits,
      toast,
      unknownOrderMessage,
    ]
  );

  // Motor do Piloto Automático sincronizado estritamente a cada NOVO tick real recebido da Deriv
  useEffect(() => {
    if (!isAutopilotOn || !isConnected || !latestTick) return;
    if (orderInFlightRef.current || hasBlockingExecutionState) return;
    if (latestTick.epoch <= lastProcessedEpochRef.current) return;

    lastProcessedEpochRef.current = latestTick.epoch;
    void executeSingleStep('Piloto');
  }, [isAutopilotOn, isConnected, latestTick, hasBlockingExecutionState, executeSingleStep]);

  const snapshotPreSessionContractIds = useCallback(() => {
    const nextIgnored = new Set<number>();
    for (const op of operationsLog as any[]) {
      if ((op.status === 'won' || op.status === 'lost') && op.id) {
        const cid = Number(op.id);
        if (Number.isFinite(cid)) nextIgnored.add(cid);
      }
    }
    ignoredPreSessionIdsRef.current = nextIgnored;
    seenPendingContractIdsRef.current.clear();
  }, [operationsLog]);

  const handleToggleAutopilot = () => {
    if (isAutopilotOn) {
      setIsAutopilotOn(false);
      setLastExecutionBanner('Piloto pausado manualmente.');
      return;
    }
    if (hasBlockingExecutionState) {
      toast({
        title: 'Piloto bloqueado por pendência',
        description: hasUnknownOrderState
          ? 'Reconcilie portfolio/profit_table antes de religar o piloto.'
          : `Aguarde ou reconcilie os ${unmanagedPendingCount} contrato(s) pendente(s) antes de operar.`,
        variant: 'destructive',
      });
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
    if (serverKillSwitchActive) {
      toast({
        title: 'Botão de parada do servidor ativo',
        description: 'Desarme o kill switch do servidor antes de iniciar o piloto.',
        variant: 'destructive',
      });
      return;
    }
    if (isRealAccountGatewayBlocked) {
      toast({
        title: 'Conta Real bloqueada pelo Gateway do Servidor',
        description:
          'Autentique a sessão do operador no painel de segurança do servidor e configure DERIV_REAL_TOKEN para operar em Conta Real.',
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
    if (config.mode === 'HISTORIADORA_25') {
      const liveHistorianInput = getLiveHistorianOrderInput(Date.now());
      if (!liveHistorianInput.gateOpen) {
        setLastExecutionBanner(liveHistorianInput.gateMessage);
        toast({
          title: 'Trava de Honestidade (Historiadora)',
          description: liveHistorianInput.gateMessage,
          variant: 'destructive',
        });
        document
          .getElementById('digits-historian-lab')
          ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    if (sessionState.stopReason) {
      // Limpa stopReason anterior ao iniciar nova sessão
      snapshotPreSessionContractIds();
      const fresh = createInitialCasinoSessionState();
      sessionStateRef.current = fresh;
      setSessionState(fresh);
      setSessionStartedAtMs(Date.now());
      setLossResampleOffset(0);
    } else if (sessionStartedAtMs === null) {
      setSessionStartedAtMs(Date.now());
    }
    lastProcessedEpochRef.current = latestTick?.epoch ?? 0;
    setIsAutopilotOn(true);
    setLastExecutionBanner('Piloto armado — aguardando próximo tick oficial da Deriv...');
  };

  const handleResetSession = () => {
    setIsAutopilotOn(false);
    snapshotPreSessionContractIds();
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
    setHistorianApprovalSnapshot(null);
    historianApprovalSnapshotRef.current = null;
    snapshotPreSessionContractIds();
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
            <div className="h-7 w-px bg-border" />
            <div className="text-right" title="Custo teórico acumulado da margem da casa nas operações liquidadas desta sessão">
              <div className="text-[11px] text-muted-foreground">Custo Esperado</div>
              <div
                data-testid="session-expected-cost-usd"
                className="font-mono text-sm font-semibold tabular-nums text-amber-600 dark:text-amber-400"
              >
                -${(sessionState.expectedSessionCostUsd ?? 0).toFixed(2)}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* FASE 5: Painel de Segurança do Servidor (Token no Servidor, Sessão Bearer em Memória, Kill Switch e Limites) */}
      <section
        data-testid="server-security-gateway-panel"
        className={cn(
          'rounded-xl border px-4 py-3 text-xs space-y-2.5',
          serverKillSwitchActive
            ? 'border-red-500/70 bg-red-500/[0.09]'
            : isOperatorAuthenticated
            ? 'border-emerald-500/40 bg-emerald-500/[0.04]'
            : 'border-border bg-card'
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {serverKillSwitchActive ? (
              <OctagonAlert className="h-4 w-4 text-red-600 dark:text-red-400" />
            ) : isOperatorAuthenticated ? (
              <ShieldCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            )}
            <span className="font-semibold text-foreground">
              Gateway de Segurança do Servidor
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">
              {serverKillSwitchActive
                ? 'PARADA DE EMERGÊNCIA ATIVA — ORDENS BLOQUEADAS'
                : isOperatorAuthenticated
                ? 'Sessão autenticada (Bearer em memória · 0 tokens no localStorage)'
                : 'Tokens Deriv protegidos somente no servidor (0 tokens no navegador)'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isOperatorAuthenticated && toggleServerKillSwitch && (
              <Button
                type="button"
                size="sm"
                variant={serverKillSwitchActive ? 'outline' : 'destructive'}
                data-testid="server-kill-switch-btn"
                disabled={killSwitchBusy}
                onClick={async () => {
                  setKillSwitchBusy(true);
                  setIsAutopilotOn(false);
                  const res = await toggleServerKillSwitch(
                    !serverKillSwitchActive,
                    !serverKillSwitchActive
                      ? 'Botão de parada de emergência acionado no painel.'
                      : undefined
                  );
                  setKillSwitchBusy(false);
                  if (!res.ok) {
                    toast({
                      title: 'Falha no Kill Switch',
                      description: res.error || 'Erro ao acionar botão de parada.',
                      variant: 'destructive',
                    });
                  }
                }}
                className="h-7 px-2.5 text-xs font-semibold whitespace-nowrap"
              >
                <OctagonAlert className="mr-1.5 h-3.5 w-3.5" />
                {serverKillSwitchActive ? 'Desarmar Parada' : 'Parada de Emergência (Kill Switch)'}
              </Button>
            )}
            {isOperatorAuthenticated && logoutOperator && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={logoutOperator}
                className="h-7 px-2 text-xs text-muted-foreground"
              >
                Encerrar Sessão
              </Button>
            )}
          </div>
        </div>

        {!isOperatorAuthenticated && loginOrClaimOperator ? (
          <form
            className="flex flex-wrap items-center gap-2 pt-1"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!operatorPasscodeInput.trim()) return;
              setOperatorAuthBusy(true);
              setOperatorAuthError(null);
              const mode = operatorAuthStatus?.requiresBootstrapClaim ? 'claim' : 'login';
              const res = await loginOrClaimOperator(operatorPasscodeInput.trim(), mode);
              setOperatorAuthBusy(false);
              if (!res.ok) {
                setOperatorAuthError(res.error || 'Falha na autenticação.');
              } else {
                setOperatorPasscodeInput('');
                toast({
                  title: res.claimed ? 'Senha do operador configurada' : 'Gateway autenticado',
                  description:
                    'Intenções de ordem serão validadas e executadas exclusivamente pelo servidor com chave de idempotência e registro em banco.',
                });
              }
            }}
          >
            <KeyRound className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
            <Input
              type="password"
              data-testid="operator-passcode-input"
              value={operatorPasscodeInput}
              onChange={(e) => setOperatorPasscodeInput(e.target.value)}
              placeholder={
                operatorAuthStatus?.requiresBootstrapClaim
                  ? 'Defina a senha inicial do operador (mín. 6 caracteres)...'
                  : 'Senha do operador (DERIV_DIGITS_OPERATOR_PASSCODE)...'
              }
              className="h-7 w-64 text-xs"
            />
            <Button
              type="submit"
              size="sm"
              variant="secondary"
              disabled={operatorAuthBusy || operatorPasscodeInput.trim().length < 4}
              className="h-7 px-3 text-xs whitespace-nowrap"
            >
              {operatorAuthBusy
                ? 'Validando...'
                : operatorAuthStatus?.requiresBootstrapClaim
                ? 'Configurar Senha & Ativar Gateway'
                : 'Autenticar Gateway'}
            </Button>
            {operatorAuthError && (
              <span className="text-[11px] text-destructive font-medium">{operatorAuthError}</span>
            )}
          </form>
        ) : serverGatewayStatus ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-2 font-mono text-[11px] text-muted-foreground">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                Stake máx.: <strong className="text-foreground">${serverGatewayStatus.policy.maxStakeUsd.toFixed(2)}</strong>
              </span>
              <span>
                Perda diária máx.: <strong className="text-foreground">${serverGatewayStatus.policy.dailyLossLimitUsd.toFixed(2)}</strong>
              </span>
              <span>
                PnL hoje (DB):{' '}
                <strong
                  className={
                    serverGatewayStatus.dailyRisk.realizedPnlUsd >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-red-600 dark:text-red-400'
                  }
                >
                  {formatUsd(serverGatewayStatus.dailyRisk.realizedPnlUsd)}
                </strong>
              </span>
              <span>
                Permitidos: <strong className="text-foreground">{serverGatewayStatus.allowedSymbols.length} ativos / {serverGatewayStatus.allowedContracts.length} contratos</strong>
              </span>
              <span>
                Ledger DB: <strong className="text-foreground">{serverGatewayStatus.recentIntents.length} ordens</strong>
              </span>
              <span>
                Conta Real:{' '}
                <strong className={serverGatewayStatus.realAccountReady ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
                  {serverGatewayStatus.realAccountReady ? 'Pronta (token servidor)' : 'Bloqueada (sem DERIV_REAL_TOKEN)'}
                </strong>
              </span>
            </div>

            {updateServerRiskPolicy && (
              <div className="flex flex-wrap items-center gap-1.5 font-sans">
                <label className="text-[10px] text-muted-foreground">Max $</label>
                <Input
                  type="number"
                  step="0.5"
                  min={0.35}
                  max={50}
                  value={policyMaxStakeInput}
                  onChange={(e) => setPolicyMaxStakeInput(e.target.value)}
                  className="h-6 w-16 px-1.5 font-mono text-[11px]"
                />
                <label className="text-[10px] text-muted-foreground">Perda/dia $</label>
                <Input
                  type="number"
                  step="1"
                  min={1}
                  max={500}
                  value={policyDailyLossInput}
                  onChange={(e) => setPolicyDailyLossInput(e.target.value)}
                  className="h-6 w-16 px-1.5 font-mono text-[11px]"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={policySaving}
                  onClick={async () => {
                    setPolicySaving(true);
                    const maxStakeUsd = parseFloat(policyMaxStakeInput);
                    const dailyLossLimitUsd = parseFloat(policyDailyLossInput);
                    const res = await updateServerRiskPolicy({
                      maxStakeUsd: Number.isFinite(maxStakeUsd) ? maxStakeUsd : undefined,
                      dailyLossLimitUsd: Number.isFinite(dailyLossLimitUsd) ? dailyLossLimitUsd : undefined,
                    });
                    setPolicySaving(false);
                    if (!res.ok) {
                      toast({
                        title: 'Erro ao salvar limites',
                        description: res.error || 'Valores fora do teto do servidor.',
                        variant: 'destructive',
                      });
                    }
                  }}
                  className="h-6 px-2 text-[11px]"
                >
                  Salvar Limites
                </Button>
              </div>
            )}
          </div>
        ) : null}
      </section>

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
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-foreground">
                  Escada de Recuperação Calibrada ({CASINO_STRATEGY_PROFILES.find((p) => p.id === config.mode)?.name})
                </h2>
                <p className="text-xs text-muted-foreground">
                  Sobrevivência real do ciclo ({config.maxMartingaleSteps} gales):{' '}
                  <strong className="font-mono tabular-nums text-foreground">
                    {ladderPreview.cycleSurvivalPct.toFixed(2)}%
                  </strong>
                  {' · '}Risco da escada:{' '}
                  <strong className="font-mono tabular-nums text-foreground">
                    ${ladderPreview.totalMaxExposureUsd.toFixed(2)}
                  </strong>
                  {' · '}Estouro real:{' '}
                  <span className="font-mono tabular-nums">{ladderPreview.bustProbabilityPct.toFixed(2)}%</span>
                  {config.mode === 'AMORTIZED_70_SPLIT' &&
                    ladderPreview.bustProbabilityPct > ladderPreview.naiveConsecutiveBustPct && (
                      <span className="ml-1 text-[11px] text-muted-foreground">
                        (inclui alongamento por vitórias parciais; {config.maxMartingaleSteps + 1} perdas seguidas puras = {ladderPreview.naiveConsecutiveBustPct.toFixed(2)}%)
                      </span>
                    )}
                </p>
                {ladderPreview.hasStopLossBlockedSteps && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    Stop-Loss atual (<strong className="font-mono">-${config.stopLossUsd.toFixed(2)}</strong>) limita a escada efetiva até{' '}
                    <strong className="font-mono">
                      {ladderPreview.effectiveMaxReachableStep >= 0
                        ? `G${ladderPreview.effectiveMaxReachableStep} ($${ladderPreview.effectiveMaxExposureUsd.toFixed(2)})`
                        : 'nenhum degrau'}
                    </strong>
                    {' — '}degraus acima nunca serão enviados a partir de PnL $0.
                  </p>
                )}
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
                          row.blockedByStopLoss
                            ? 'bg-red-500/[0.04] text-muted-foreground opacity-65'
                            : isActiveStep && 'bg-amber-500/10 font-semibold'
                        )}
                      >
                        <td className="py-2.5 pr-3 font-sans text-foreground">
                          <span className={cn(row.blockedByStopLoss && 'line-through text-muted-foreground')}>
                            {row.label}
                          </span>
                          {isActiveStep && !row.blockedByStopLoss ? ' ← ativo' : ''}
                          {row.blockedByStopLoss && (
                            <span className="ml-1.5 text-[11px] font-medium text-red-600 dark:text-red-400">
                              Bloqueado pelo Stop-Loss
                            </span>
                          )}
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
                        <td
                          className={cn(
                            'py-2.5 pr-3 text-right',
                            row.blockedByStopLoss
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-muted-foreground'
                          )}
                        >
                          ${row.cumulativeRiskUsd.toFixed(2)}
                        </td>
                        <td
                          className={cn(
                            'py-2.5 text-right',
                            row.blockedByStopLoss
                              ? 'font-sans text-red-600 dark:text-red-400'
                              : row.netProfitIfWinUsd >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          )}
                        >
                          {row.blockedByStopLoss
                            ? `Excede -$${config.stopLossUsd.toFixed(2)}`
                            : row.netProfitIfWinUsd >= 0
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

            {/* Seleção das 6 arquiteturas matemáticas */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {CASINO_STRATEGY_PROFILES.map((profile, idx) => {
                const selected = config.mode === profile.id;
                const spanFull = idx === CASINO_STRATEGY_PROFILES.length - 1 && CASINO_STRATEGY_PROFILES.length % 2 === 1;
                const isHistorianBtn = profile.id === 'HISTORIADORA_25';
                return (
                  <button
                    key={profile.id}
                    type="button"
                    disabled={isAutopilotOn}
                    onClick={() => {
                      if (isHistorianBtn) {
                        setConfig((prev) => ({
                          ...prev,
                          mode: 'HISTORIADORA_25',
                          historianProfile: 'AUTO_TOURNAMENT',
                          historianEnabledBuckets: [...ALL_HISTORIAN_CONTRACT_BUCKETS],
                          historianAllowDemoOverride: accountType === 'demo',
                        }));
                      } else {
                        setConfig((prev) => ({ ...prev, mode: profile.id as CasinoRecoveryMode }));
                      }
                    }}
                    className={cn(
                      'rounded-lg border p-3 text-left transition-colors disabled:opacity-60',
                      spanFull && 'sm:col-span-2',
                      selected
                        ? isHistorianBtn
                          ? 'border-indigo-500/80 bg-indigo-500/[0.10]'
                          : 'border-amber-500/70 bg-amber-500/[0.08]'
                        : 'border-border bg-background/50 hover:border-foreground/30'
                    )}
                  >
                    <div className="flex items-center justify-between gap-1.5 text-xs font-semibold text-foreground">
                      <span>{profile.shortName}</span>
                      {isHistorianBtn && selected && (
                        <span className="font-mono text-[10px] font-medium text-indigo-600 dark:text-indigo-400">
                          {historianAutoStatus === 'calibrating_ticks' || historianAutoStatus === 'calibrating_control'
                            ? 'Calibrando...'
                            : 'Arena 3× Auto'}
                        </span>
                      )}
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

            {/* Painel compacto da Arena Autônoma (3 perfis em concorrência) direto no console */}
            {config.mode === 'HISTORIADORA_25' && (
              <div
                data-testid="historian-cockpit-arena-strip"
                className="rounded-lg border border-indigo-500/35 bg-indigo-500/[0.06] p-3 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    Arena Autônoma · {arenaDecision.totalDerivContractsScanned} Contratos Deriv
                  </span>
                  <span className="font-mono text-[10px] text-indigo-600 dark:text-indigo-400">
                    {historianAutoStatus === 'calibrating_ticks' && historianAutoProgress
                      ? `Calibrando ${historianAutoProgress.fetched.toLocaleString('pt-BR')}/${historianAutoProgress.target.toLocaleString('pt-BR')} ticks...`
                      : historianAutoStatus === 'calibrating_control'
                      ? 'Calibrando controle CSPRNG...'
                      : activeAuditForSymbol
                      ? `Auto-calibrada (${activeAuditForSymbol.totalTicks.toLocaleString('pt-BR')}t)`
                      : 'Calibração automática'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px]">
                  {arenaDecision.competitors.map((comp) => (
                    <div
                      key={comp.profileId}
                      className={cn(
                        'rounded border px-2 py-1.5 transition-colors',
                        comp.isWinner
                          ? 'border-emerald-500/60 bg-emerald-500/15 text-foreground'
                          : 'border-border/60 bg-background/60 text-muted-foreground'
                      )}
                    >
                      <div className="flex items-center justify-between gap-1 font-sans font-semibold text-[10px]">
                        <span className="truncate">{comp.shortLabel}</span>
                        <span className="font-mono tabular-nums">{comp.finalScore.toFixed(0)}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[9px] opacity-85">
                        {comp.signal ? comp.signal.contractLabel : 'Sem sinal'}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate text-foreground">
                    {arenaDecision.winner && arenaDecision.liveSignal ? (
                      <>
                        Eleito: <strong className="text-emerald-600 dark:text-emerald-400">{arenaDecision.liveSignal.contractLabel}</strong>{' '}
                        <span className="text-muted-foreground">({arenaDecision.winner.shortLabel})</span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">{arenaDecision.roundSummary}</span>
                    )}
                  </span>
                  {arenaDecision.gateOpen && !isAutopilotOn && (
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                      Pronto p/ Piloto
                    </span>
                  )}
                </div>

                {/* Banner de aprovação expirada ou invalidada + botão Recalibrar (sempre baixa ticks novos sem cache) */}
                {!historianApprovalStatus.valid &&
                  (accountType === 'real' || config.historianProfile === 'STRICT_SCIENTIFIC') && (
                    <div
                      data-testid="historian-approval-invalid-banner"
                      className="rounded-md border border-amber-500/45 bg-amber-500/10 p-2.5 text-[11px] leading-snug space-y-2"
                    >
                      <p className="text-amber-800 dark:text-amber-300">
                        {historianApprovalStatus.message}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="historian-recalibrate-btn"
                        disabled={
                          !isConnected ||
                          historianAutoStatus === 'calibrating_ticks' ||
                          historianAutoStatus === 'calibrating_control'
                        }
                        onClick={handleRecalibrateHistorian}
                        className="h-7 w-full border-amber-500/50 text-xs text-amber-800 hover:bg-amber-500/15 dark:text-amber-200"
                      >
                        <RefreshCw
                          className={cn(
                            'mr-1.5 h-3 w-3',
                            (historianAutoStatus === 'calibrating_ticks' ||
                              historianAutoStatus === 'calibrating_control') &&
                              'animate-spin'
                          )}
                        />
                        {historianAutoStatus === 'calibrating_ticks' ||
                        historianAutoStatus === 'calibrating_control'
                          ? 'Recalibrando com ticks novos...'
                          : 'Recalibrar'}
                      </Button>
                    </div>
                  )}

                {/* Controle de Recuperação com Entrada Dinâmica em Demo (desligada por padrão; Conta Real sempre sem G1+) */}
                {accountType === 'demo' && (
                  <div
                    data-testid="demo-dynamic-recovery-panel"
                    className="rounded-md border border-border/70 bg-background/70 p-2.5 space-y-2 text-[11px]"
                  >
                    <label className="flex cursor-pointer items-start gap-2">
                      <input
                        type="checkbox"
                        data-testid="demo-dynamic-recovery-toggle"
                        disabled={isAutopilotOn}
                        checked={Boolean(config.historianDemoRecoveryEnabled)}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            historianDemoRecoveryEnabled: e.target.checked,
                            historianDemoRecoveryTargetUsd:
                              prev.historianDemoRecoveryTargetUsd && prev.historianDemoRecoveryTargetUsd > 0
                                ? prev.historianDemoRecoveryTargetUsd
                                : 0.35,
                          }))
                        }
                        className="mt-0.5"
                      />
                      <span className="leading-snug">
                        <strong className="text-foreground">
                          Recuperação G1+ na G0 dinâmica (somente Demo)
                        </strong>
                        <span className="block text-muted-foreground">
                          {config.historianDemoRecoveryEnabled
                            ? 'Ligada: meta fixa em USD e contratos Matches (DIGITMATCH) excluídos.'
                            : 'Desligada por padrão: stake fixo por operação (sem Martingale).'}
                        </span>
                      </span>
                    </label>

                    {config.historianDemoRecoveryEnabled && (
                      <div className="space-y-2 border-t border-border/60 pt-2">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="demo-recovery-fixed-target" className="text-[11px] font-medium">
                            Meta fixa do ciclo (USD)
                          </Label>
                          <Input
                            id="demo-recovery-fixed-target"
                            data-testid="demo-recovery-target-input"
                            type="number"
                            step="0.05"
                            min={0.05}
                            disabled={isAutopilotOn}
                            value={config.historianDemoRecoveryTargetUsd ?? 0.35}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              setConfig((prev) => ({
                                ...prev,
                                historianDemoRecoveryTargetUsd:
                                  Number.isFinite(val) && val >= 0.05 ? Number(val.toFixed(2)) : 0.05,
                              }));
                            }}
                            className="h-7 w-24 font-mono text-xs tabular-nums"
                          />
                        </div>
                        <div
                          data-testid="demo-recovery-max-exposure"
                          className="rounded border border-amber-500/35 bg-amber-500/[0.07] px-2 py-1.5 text-[10px] leading-snug text-foreground space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span>Exposição máxima (G0–G{config.maxMartingaleSteps}):</span>
                            <strong className="font-mono tabular-nums">
                              ${ladderPreview.totalMaxExposureUsd.toFixed(2)}
                            </strong>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-muted-foreground">
                            <span>Efetiva no Stop-Loss (${config.stopLossUsd.toFixed(2)}):</span>
                            <strong className="font-mono tabular-nums text-foreground">
                              ${ladderPreview.effectiveMaxExposureUsd.toFixed(2)} (até G
                              {ladderPreview.effectiveMaxReachableStep})
                            </strong>
                          </div>
                          <div className="text-amber-700 dark:text-amber-300">
                            Matches (DIGITMATCH) excluído automaticamente enquanto a recuperação estiver ligada.
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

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
                    {config.mode === 'EVEN_ODD_50'
                      ? 'Paridade Alvo'
                      : config.mode === 'HISTORIADORA_25'
                      ? 'Paridade (Recuperação)'
                      : 'Direção Alvo'}
                  </Label>
                  <select
                    disabled={isAutopilotOn}
                    value={config.direction}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, direction: e.target.value as CasinoDirectionMode }))
                    }
                    className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                  >
                    {config.mode === 'EVEN_ODD_50' || config.mode === 'HISTORIADORA_25' ? (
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

                {config.mode === 'HISTORIADORA_25' ? (
                  <div>
                    <Label className="mb-1.5 block text-xs font-medium">Motor Historiadora v2</Label>
                    <select
                      disabled={isAutopilotOn}
                      value={config.historianProfile ?? 'AUTO_TOURNAMENT'}
                      onChange={(e) => {
                        const nextProfile = e.target.value as HistorianExecutionProfile;
                        setConfig((prev) => ({
                          ...prev,
                          historianProfile: nextProfile,
                          historianAllowDemoOverride:
                            accountType === 'demo' && nextProfile !== 'STRICT_SCIENTIFIC',
                        }));
                      }}
                      className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
                    >
                      <option value="AUTO_TOURNAMENT">Arena Autônoma (3 Perfis · 40 Contratos)</option>
                      <option value="STRICT_SCIENTIFIC">Somente Científico Estrito (Holdout)</option>
                      {accountType === 'demo' && (
                        <>
                          <option value="ADAPTIVE_PULSE_DEMO">Somente Pulso Adaptativo (Demo)</option>
                          <option value="RULE_REPLAY_DEMO">Somente Replay de Regra (Demo)</option>
                        </>
                      )}
                    </select>
                  </div>
                ) : (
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
                )}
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
                    {isRealHistorianLocked && (
                      <div
                        data-testid="real-historian-lock-summary"
                        className="rounded border border-amber-500/30 bg-background/60 px-2.5 py-1.5 text-[11px] leading-snug text-foreground space-y-1"
                      >
                        <p>
                          <strong>Trava de Conta Real (Historiadora):</strong> stake fixo (
                          <span className="font-mono">${config.baseStakeUsd.toFixed(2)}</span>), sem recuperação G1+,
                          somente o contrato do modelo aprovado. Aprovação expira em 10 min ou ao mudar ativo, stake,
                          payout ou conta.
                        </p>
                        {(sessionState.cycleDebtUsd > 0.005 || sessionState.cycleStep > 0) && (
                          <p className="text-amber-700 dark:text-amber-300">
                            Dívida de ciclo anterior detectada ($
                            {sessionState.cycleDebtUsd.toFixed(2)} / G{sessionState.cycleStep}) — ignorada em Conta
                            Real (nenhuma ordem de recuperação será enviada).
                          </p>
                        )}
                      </div>
                    )}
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
                        {isRealHistorianLocked ? 'por operação (stake fixo)' : 'por ciclo'} e Stop-Loss de{' '}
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

            {/* Alerta bloqueante de pendência / estado desconhecido */}
            {hasBlockingExecutionState && (
              <div
                role="alert"
                data-testid="digits-pending-block-banner"
                className="rounded-lg border border-red-500/50 bg-red-500/10 p-3 text-xs space-y-2"
              >
                <div className="flex items-start gap-2 text-red-700 dark:text-red-300">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      {hasUnknownOrderState
                        ? 'Piloto bloqueado: compra em estado desconhecido'
                        : `Piloto bloqueado: ${unmanagedPendingCount} contrato(s) pendente(s)`}
                    </p>
                    <p className="text-[11px] leading-snug">
                      {hasUnknownOrderState
                        ? unknownOrderMessage ||
                          'A resposta do buy não chegou a tempo ou a conexão caiu. Nenhuma segunda ordem foi enviada; confira portfolio e profit_table antes de operar.'
                        : 'Aguardando liquidação confirmada pela Deriv para atualizar P&L, dívida do ciclo e Stop-Loss antes de liberar novas ordens.'}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!isConnected || isReconciling}
                  onClick={() => void handleManualReconcile()}
                  className="h-7 w-full border-red-500/40 text-xs text-red-700 hover:bg-red-500/15 dark:text-red-300"
                >
                  <RefreshCw className={cn('mr-1.5 h-3 w-3', isReconciling && 'animate-spin')} />
                  {isReconciling
                    ? 'Reconciliando na Deriv...'
                    : 'Reconciliar agora (portfolio / profit_table)'}
                </Button>
              </div>
            )}

            {/* FASE 6: Economia transparente do próximo sinal armado (probabilidade teórica, payout ao vivo, EV em USD e margem da casa) */}
            {(() => {
              const nextSignalEcon = computeSignalEconomics({
                contractType: nextPlan.contractType,
                barrier: nextPlan.barrier,
                stakeUsd: nextPlan.stakeUsd,
                payouts: livePayouts,
                payoutRatioOverride: nextPlan.expectedPayoutRatio,
              });
              return (
                <div
                  data-testid="next-signal-economics-card"
                  className="rounded-lg border border-border/70 bg-muted/25 p-3 text-[11px] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      Economia do Próximo Sinal · {nextPlan.contractLabel}
                    </span>
                    <span className="font-mono text-muted-foreground">
                      Stake ${nextPlan.stakeUsd.toFixed(2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
                    <span>
                      Prob. teórica: <strong className="text-foreground">{nextSignalEcon.winProbPct.toFixed(1)}%</strong>
                    </span>
                    <span>
                      Payout ao vivo: <strong className="text-foreground">+{nextSignalEcon.payoutPct.toFixed(1)}%</strong>
                    </span>
                    <span>
                      EV em USD:{' '}
                      <strong
                        className={
                          nextSignalEcon.evUsd >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {nextSignalEcon.evUsd >= 0 ? '+' : '-'}${Math.abs(nextSignalEcon.evUsd).toFixed(3)}
                      </strong>
                    </span>
                    <span>
                      Margem da casa: <strong className="text-foreground">{nextSignalEcon.houseEdgePct.toFixed(2)}%</strong>
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* Botões de Ação */}
            <div className="space-y-2.5 border-t border-border/60 pt-4">
              {isRealAccountGatewayBlocked && (
                <div
                  data-testid="real-account-gateway-block-notice"
                  className="rounded-md border border-red-500/40 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-700 dark:text-red-300"
                >
                  Conta Real desativada até autenticar a sessão no Gateway de Segurança do Servidor (com DERIV_REAL_TOKEN configurado e botão de parada desarmado).
                </div>
              )}
              <Button
                type="button"
                size="lg"
                onClick={handleToggleAutopilot}
                disabled={
                  !isAutopilotOn && (
                    !isConnected ||
                    hasBlockingExecutionState ||
                    serverKillSwitchActive ||
                    isRealAccountGatewayBlocked ||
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
                ) : serverKillSwitchActive ? (
                  <>
                    <OctagonAlert className="mr-2 h-4 w-4" />
                    Piloto Bloqueado (Kill Switch do Servidor)
                  </>
                ) : hasBlockingExecutionState ? (
                  <>
                    <ShieldAlert className="mr-2 h-4 w-4" />
                    Piloto Bloqueado (Reconciliar Pendência)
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
                    hasBlockingExecutionState ||
                    serverKillSwitchActive ||
                    isRealAccountGatewayBlocked ||
                    symbolSupportsDigits === false ||
                    Boolean(nextPlan.insufficientBalance) ||
                    (accountType === 'real' && !realAccountConfirmed) ||
                    (config.mode === 'HISTORIADORA_25' &&
                      (Boolean(nextPlan.historianGateBlocked) ||
                        (accountType === 'real' && !nextPlan.shouldTrade)))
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
                  {executionTelemetry.confirmedContracts} confirmados · {pendingContractsCount} pendentes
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

      {/* ZONA 2.5: Historiadora Quant v2 — Arena Autônoma dos 3 Perfis, Markov 10×10, Auditoria Forense & 40 Contratos Deriv */}
      <DigitsHistorianPanel
        activeSymbol={activeSymbol}
        accountType={accountType}
        isConnected={isConnected}
        isAutopilotOn={isAutopilotOn}
        config={config}
        livePayouts={livePayouts}
        multiHorizon={multiHorizon}
        adaptivePulse={adaptivePulse}
        arenaDecision={arenaDecision}
        arenaScoreboard={arenaScoreboard}
        auditReport={activeAuditForSymbol}
        controlResult={historianControlResult}
        autoCalibrationStatus={historianAutoStatus}
        autoCalibrationProgress={historianAutoProgress}
        lastFromCache={historianLastFromCache}
        historianInput={historianOrderInput}
        onTriggerRecalibration={(targetTicks, forceRefresh) => {
          void triggerHistorianAutoCalibration({ targetTicks, forceRefresh, silent: false });
        }}
        onRunControlTest={() => {
          if (controlTestAbortRef.current) {
            controlTestAbortRef.current.abort();
          }
          const controller = new AbortController();
          controlTestAbortRef.current = controller;
          const startedSymbol = activeSymbolRef.current;
          const startedAccount = accountTypeRef.current;
          setHistorianAutoStatus('calibrating_control');

          void runHistorianControlTestInWorker(
            {
              trials: 20,
              sampleSizePerTrial: 3000,
              payouts: livePayoutsRef.current,
              fairZeroEv: true,
            },
            { signal: controller.signal }
          )
            .then((ctrl) => {
              if (
                controller.signal.aborted ||
                activeSymbolRef.current !== startedSymbol ||
                accountTypeRef.current !== startedAccount
              ) {
                return;
              }
              setHistorianControlResult(ctrl);
              setHistorianAutoStatus('ready');
              toast({
                title: ctrl.passed
                  ? `Controle Aleatório EV=0 APROVADO (${ctrl.falsePositiveRatePct}% falsos positivos)`
                  : `Controle Aleatório EV=0 em alerta (${ctrl.falsePositiveRatePct}%)`,
                description: `${ctrl.trialsWithAnyApproval}/${ctrl.trials} lotes uniformes (payouts justos EV=0) aprovaram algum modelo · IC 95%: [${ctrl.falsePositiveCi95LowPct}% – ${ctrl.falsePositiveCi95HighPct}%] (meta FWER ≤ 5%).`,
              });
            })
            .catch((err) => {
              if (isHistorianCancelledError(err)) return;
              setHistorianAutoStatus('error');
            })
            .finally(() => {
              if (controlTestAbortRef.current === controller) {
                controlTestAbortRef.current = null;
              }
            });
        }}
        onUpdateHistorianConfig={(patch, activateMode) => {
          setConfig((prev) => {
            const safePatch: Partial<DigitsCasinoConfig> =
              accountType === 'real' &&
              patch.historianProfile &&
              patch.historianProfile !== 'AUTO_TOURNAMENT'
                ? {
                    ...patch,
                    historianProfile: 'STRICT_SCIENTIFIC',
                    historianAllowDemoOverride: false,
                  }
                : patch;
            return {
              ...prev,
              ...safePatch,
              mode: activateMode ? 'HISTORIADORA_25' : prev.mode,
            };
          });
          if (activateMode) {
            toast({
              title: 'Historiadora v2 (Arena Autônoma) ativada',
              description: 'Os 3 perfis competem automaticamente sobre todos os 40 contratos da Deriv. Basta iniciar o Piloto.',
            });
          }
        }}
        onNotify={(msg) => toast(msg)}
      />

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

        {/* 6 KPIs transparentes do Monte Carlo (incluindo EV, IC 95%, Volume Médio e CVaR 5%) */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Fecham no Verde</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {activeMonteCarlo.positiveCloseRatePct.toFixed(1)}%
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              IC95% {activeMonteCarlo.positiveCloseCi95LowPct.toFixed(0)}–{activeMonteCarlo.positiveCloseCi95HighPct.toFixed(0)}% · Meta {activeMonteCarlo.stopWinHitRatePct.toFixed(0)}%
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Valor Esperado (EV)</div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-bold tabular-nums',
                activeMonteCarlo.expectedValueUsd > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : activeMonteCarlo.expectedValueUsd < 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-foreground'
              )}
            >
              {formatUsd(activeMonteCarlo.expectedValueUsd)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              IC95% {formatUsd(activeMonteCarlo.evCi95LowUsd)} a {formatUsd(activeMonteCarlo.evCi95HighUsd)}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Volume Médio Apostado</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              ${activeMonteCarlo.avgVolumeStakedUsd.toFixed(2)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Retorno/vol {activeMonteCarlo.expectedRoiOnVolumePct.toFixed(2)}% · ~{activeMonteCarlo.avgTradesToFinish.toFixed(0)} ops
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">CVaR 5% (Pior 5%)</div>
            <div
              className={cn(
                'mt-1 font-mono text-xl font-bold tabular-nums',
                activeMonteCarlo.cvar5Usd < 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-foreground'
              )}
            >
              {formatUsd(activeMonteCarlo.cvar5Usd)}
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Mediana {formatUsd(activeMonteCarlo.medianFinalPnlUsd)} · Pior DD -${activeMonteCarlo.worstDrawdownUsd.toFixed(2)}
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
                : `Trava -$${config.stopLossUsd.toFixed(2)} · Trava +${activeMonteCarlo.trailingLockHitRatePct.toFixed(0)}%`}
            </div>
          </div>
          <div className="rounded-lg border border-border/70 bg-background/60 p-3">
            <div className="text-[11px] text-muted-foreground">Sem Estourar Gales</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
              {activeMonteCarlo.pctSessionsWithin3Gales.toFixed(1)}%
            </div>
            <div className="text-[11px] font-mono tabular-nums text-muted-foreground">
              Ciclo real {activeMonteCarlo.cycleSurvivalPct.toFixed(2)}%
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
                <th className="py-2 pr-3 text-right font-medium">Escada Efetiva</th>
                <th className="py-2 pr-3 text-right font-medium">Sobrev. Ciclo</th>
                <th className="py-2 pr-3 text-right font-medium">Verde</th>
                <th className="py-2 pr-3 text-right font-medium">Batem Stop</th>
                <th className="py-2 pr-3 text-right font-medium">EV Médio</th>
                <th className="py-2 pr-3 text-right font-medium">Vol. Médio</th>
                <th className="py-2 pr-3 text-right font-medium">CVaR 5%</th>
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
                    <td className="py-2.5 pr-3 text-right">
                      {row.hasStopLossBlockedSteps ? (
                        <span className="text-amber-600 dark:text-amber-400" title={`Escada completa $${row.maxExposureUsd.toFixed(2)} bloqueada pelo Stop-Loss`}>
                          G{row.effectiveMaxReachableStep} (${row.effectiveMaxExposureUsd.toFixed(2)})
                        </span>
                      ) : (
                        `$${row.maxExposureUsd.toFixed(2)}`
                      )}
                    </td>
                    <td className="py-2.5 pr-3 text-right">{row.cycleSurvivalPct.toFixed(2)}%</td>
                    <td className="py-2.5 pr-3 text-right text-emerald-600 dark:text-emerald-400">
                      {row.positiveCloseRatePct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 pr-3 text-right text-red-600 dark:text-red-400">
                      {row.stopLossHitRatePct.toFixed(1)}%
                    </td>
                    <td
                      className={cn(
                        'py-2.5 pr-3 text-right',
                        row.expectedValueUsd < 0
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      )}
                    >
                      {formatUsd(row.expectedValueUsd)}
                    </td>
                    <td className="py-2.5 pr-3 text-right text-muted-foreground">
                      ${row.avgVolumeStakedUsd.toFixed(2)}
                    </td>
                    <td className="py-2.5 pr-3 text-right text-red-600 dark:text-red-400">
                      {formatUsd(row.cvar5Usd)}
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
