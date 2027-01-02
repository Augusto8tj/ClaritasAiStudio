// /src/components/quant-suite/QuantStrikeSuite.tsx
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  FlaskConical,
  Globe,
  Layers,
  Loader2,
  Play,
  Radar,
  RefreshCw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Swords,
  TestTube,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import {
  DerivApiProviderV2,
  useDerivApiV2,
} from '@/features/trading/hooks/use-deriv-api-v2';
import { AssetSelectorV2 } from '@/features/trading/components/deriv-trader/asset-selector-v2';
import { ApiStatusIndicatorV2 } from '@/features/trading/components/deriv-trader/ApiStatusIndicatorV2';
import { MarketChart } from '@/features/trading/components/deriv-trader/market-chart';
import { useHFStrikeZone } from '@/features/trading/hooks/use-hf-strike-zone';
import { QuantUnifiedLogPanel } from '@/components/quant-suite/QuantUnifiedLogPanel';
import type { HFConfig } from '@/features/trading/components/hf-trader/hf-config-panel';
import { HFAutoCalibrator } from '@/features/trading/components/hf-trader/HFAutoCalibrator';
import { BacktestPanel } from '@/features/trading/components/hf-trader/BacktestPanel';
import { StrategySignalMonitor } from '@/features/trading/components/hf-trader/StrategySignalMonitor';
import {
  runAllStrategiesBacktest,
  runMonteCarloSimulation,
  runWalkForwardAnalysis,
} from '@/features/trading/backtest/hf-backtest-engine';
import type { StrategyType } from '@/features/trading/services/hf-strike-logic';
import type {
  CandleData,
  InstitutionalBacktestResult,
  MonteCarloResult,
  Operation,
  WalkForwardResult,
} from '@/lib/types';
import {
  buildExecutionPlan,
  buildRealAccountGoLiveStatus,
  computeExpectedOrderCost,
  computeMicrostructure,
  computeQuantSessionStats,
  DEFAULT_BINARY_PAYOUT_RATIO,
  DEFAULT_QUANT_RISK_POLICY,
  DEFAULT_SCALP_POLICY,
  DEFAULT_SESSION_TIMEZONE,
  evaluateProposalEv,
  evaluateQuantDispatchGate,
  evaluateScalpDecision,
  EXPECTED_COST_DISCLAIMER,
  parseBrokerCapabilities,
  selectBestHorizonByPayout,
  type BrokerContractCapabilities,
  type ContractSelectionMode,
  type ExecutionWindowMode,
  type HorizonPayoutQuote,
  type LiveContractMonitorItem,
  type PromotedResearchEdge,
  type QuantRiskPolicy,
  type ScalpPolicy,
  type ShadowEvidenceInput,
} from '@/features/trading/services/quant-strike-orchestrator';
import { DEFAULT_GUARDRAILS } from '@/features/trading/services/pilot-guardrails';
import {
  DEFAULT_ARENA_CONFIG,
  extractBacktestChampion,
  INITIAL_ARENA_PERFORMANCE,
  resolveArenaConsensus,
  scoreAssetCandidate,
  type ArenaAssetCandidate,
  type ArenaBacktestChampion,
  type ArenaConfig,
  type ArenaEngineId,
  type ArenaPerformanceMap,
  type ArenaPhase,
  type ArenaRoundResult,
  type ArenaVoteDirection,
} from '@/features/trading/services/quant-arena-engine';
import {
  evaluateAllSpecialists,
  HORIZON_BY_ID,
  SPECIALIST_DEFINITIONS,
  type HorizonId,
  type SpecialistId,
} from '@/features/trading/services/quant-specialists';
import {
  ProposalQuoteCache,
  QuantShadowLedger,
} from '@/features/trading/services/quant-shadow-ledger';
import {
  createInitialAutoCalibratorState,
  evaluateDeviationAlerts,
  stepAutoCalibrator,
  type AutoCalibratorState,
} from '@/features/trading/services/quant-auto-calibrator';
import { QuantSpecialistsPanel } from '@/components/quant-suite/QuantSpecialistsPanel';
import { BacktestingInterface } from '@/components/backtesting/backtesting-interface';
import { ForexLabWorkspace } from '@/components/quant-suite/ForexLabWorkspace';
import {
  mergeOperationsWithAuditRecords,
  QUANT_STUDY_EVENTS_STORAGE_KEY,
  QUANT_STUDY_TRADES_STORAGE_KEY,
  type QuantAuditEvent,
  type QuantAuditEventKind,
  type QuantTradeAuditRecord,
  type QuantTradeEngineVoteSnapshot,
} from '@/features/trading/services/quant-study-report';
import { openAjudaIa } from '@/lib/ajudaIaEvents';
import { registerQuantCommandHandler } from '@/lib/quantCommandBridge';

export type QuantStrikeTab = 'desk' | 'backtest' | 'forex' | 'radar';

interface RadarScanRow {
  symbol: string;
  label: string;
  category: string;
  regime: string;
  supportsTicks: boolean;
  supportsTimed: boolean;
  supportsMultiplier: boolean;
  bestContract: string;
  bestHorizon: string;
  livePayoutPct: number | null;
  rsi14: number;
  kaufmanER: number;
  score: number;
}

const RADAR_WATCHLIST = [
  { symbol: '1HZ100V', label: 'Volatility 100 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ75V', label: 'Volatility 75 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ50V', label: 'Volatility 50 (1s)', category: 'Sintéticos' },
  { symbol: 'R_100', label: 'Volatility 100', category: 'Sintéticos' },
  { symbol: 'R_75', label: 'Volatility 75', category: 'Sintéticos' },
  { symbol: 'frxEURUSD', label: 'EUR/USD', category: 'Forex' },
  { symbol: 'frxGBPUSD', label: 'GBP/USD', category: 'Forex' },
  { symbol: 'frxUSDJPY', label: 'USD/JPY', category: 'Forex' },
  { symbol: 'frxXAUUSD', label: 'Ouro (XAU/USD)', category: 'Metais' },
  { symbol: 'cryBTCUSD', label: 'BTC/USD', category: 'Cripto' },
  { symbol: 'cryETHUSD', label: 'ETH/USD', category: 'Cripto' },
];

const REGIME_LABELS: Record<string, string> = {
  IMPULSE_TREND: 'Tendência Impulsiva',
  STEADY_TREND: 'Tendência Contínua',
  MEAN_REVERT: 'Reversão à Média',
  COMPRESSION: 'Compressão',
  NOISE: 'Ruído / Neutro',
};

const ARENA_PHASE_LABELS: Record<ArenaPhase, string> = {
  idle: 'Em espera',
  scanning_assets: 'Varrendo ativos & Forex',
  competing_backtest: 'Competindo estratégias (Backtest)',
  evaluating_consensus: 'Calculando consenso ponderado',
  verifying_broker_ev: 'Validando payout & EV na Deriv',
  executing: 'Disparando ordem ótima',
  monitoring_scalp: 'Monitorando posição & Auto-Scalp',
  waiting_consensus: 'Aguardando consenso mínimo',
};

const ARENA_FAST_COHORT = [
  { symbol: '1HZ100V', label: 'Volatility 100 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ75V', label: 'Volatility 75 (1s)', category: 'Sintéticos' },
  { symbol: 'R_100', label: 'Volatility 100', category: 'Sintéticos' },
  { symbol: 'frxEURUSD', label: 'EUR/USD', category: 'Forex' },
  { symbol: 'frxGBPUSD', label: 'GBP/USD', category: 'Forex' },
  { symbol: 'frxXAUUSD', label: 'Ouro (XAU/USD)', category: 'Metais' },
];

function formatUsd(val: number, signed = false): string {
  const abs = Math.abs(val);
  const formatted = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  if (signed) {
    return `${val >= 0 ? '+' : '-'}${formatted}`;
  }
  return val < 0 ? `-${formatted}` : formatted;
}

function QuantStrikeSuiteInner({ initialTab = 'desk' }: { initialTab?: QuantStrikeTab }) {
  const { toast } = useToast();
  const {
    isConnected,
    isConnecting,
    activeSymbol,
    setActiveSymbol,
    assetGroups,
    isAssetsLoading,
    accountType,
    setAccountType,
    accountBalance,
    chartData,
    botCandleData,
    priceTicks,
    isChartLoading,
    chartError,
    chartType,
    setChartType,
    timePeriod,
    setTimePeriod,
    operationsLog,
    tradeAnnotations,
    durationLimits,
    executeTrade,
    sellContract,
    clearActiveContracts,
    getHistoricalData,
    getContractsFor,
    getProposal,
    liveContractSnapshots,
    getContractSnapshot,
  } = useDerivApiV2();

  const [activeTab, setActiveTab] = useState<QuantStrikeTab>(initialTab);

  // Políticas de Risco & Auto-Scalp
  const [riskPolicy, setRiskPolicy] = useState<QuantRiskPolicy>(DEFAULT_QUANT_RISK_POLICY);
  const [scalpPolicy, setScalpPolicy] = useState<ScalpPolicy>(DEFAULT_SCALP_POLICY);

  // Piloto Automático, Auto-Arena Unificada & Segurança Real
  const [autoPilotEnabled, setAutoPilotEnabled] = useState(false);
  const [autoArenaEnabled, setAutoArenaEnabled] = useState(false);
  const [arenaPhase, setArenaPhase] = useState<ArenaPhase>('idle');
  const [arenaConfig, setArenaConfig] = useState<ArenaConfig>(DEFAULT_ARENA_CONFIG);
  const [arenaRound, setArenaRound] = useState<ArenaRoundResult | null>(null);
  const [arenaPerformance, setArenaPerformance] = useState<ArenaPerformanceMap>(
    INITIAL_ARENA_PERFORMANCE
  );
  const [arenaCandidates, setArenaCandidates] = useState<ArenaAssetCandidate[]>([]);
  const [arenaRoundCount, setArenaRoundCount] = useState(0);
  const [pendingRealArmMode, setPendingRealArmMode] = useState<'pilot' | 'arena' | 'session'>('pilot');
  const [realSessionArmed, setRealSessionArmed] = useState(false);

  // 12 Especialistas + Sombra + Calibrador Autônomo + Roteador de Regime
  const [regimeRouterEnabled, setRegimeRouterEnabled] = useState(false);
  const [enabledSpecialists, setEnabledSpecialists] = useState<Partial<Record<SpecialistId, boolean>>>({});
  const [calibratorState, setCalibratorState] = useState<AutoCalibratorState>(() =>
    createInitialAutoCalibratorState()
  );
  const [shadowTickVersion, setShadowTickVersion] = useState(0);
  const shadowLedgerRef = useRef<QuantShadowLedger | null>(null);
  const proposalQuoteCacheRef = useRef<ProposalQuoteCache>(new ProposalQuoteCache(60_000));
  const lastProcessedShadowTickRef = useRef<string>('');
  const specialistRoundRobinRef = useRef<number>(0);

  if (shadowLedgerRef.current === null) {
    shadowLedgerRef.current = QuantShadowLedger.fromLocalStorage();
  }

  const [realConfirmOpen, setRealConfirmOpen] = useState(false);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [lastOrderAtMs, setLastOrderAtMs] = useState(0);

  // Edge promovido de Backtesting / Forex Lab / Auto-Calibrador
  const [promotedEdge, setPromotedEdge] = useState<PromotedResearchEdge | null>(null);

  // Capacidades reais do ativo via `contracts_for`
  const [capabilities, setCapabilities] = useState<BrokerContractCapabilities | null>(null);
  const [liveQuoteInfo, setLiveQuoteInfo] = useState<{
    payoutPct: number;
    evPct: number | null;
    valid: boolean;
    calibrated?: boolean;
    reason: string;
    checkedAt: string;
  } | null>(null);

  // Monitor em tempo real de contratos abertos (Push-first Auto-Scalp)
  const [liveContracts, setLiveContracts] = useState<Record<number, LiveContractMonitorItem>>({});
  const liveContractsRef = useRef<Record<number, LiveContractMonitorItem>>({});
  liveContractsRef.current = liveContracts;
  const sellingContractIdsRef = useRef<Set<number>>(new Set());
  const contractMetaRef = useRef<Record<number, { maxHoldSeconds: number; openedAtMs: number }>>({});
  const isFallbackPollingRef = useRef(false);

  // Caches & locks da Auto-Arena (nunca bloqueia UI nem causa storm de WS)
  const arenaBacktestCacheRef = useRef<Record<string, ArenaBacktestChampion>>({});
  const arenaLastRadarScanRef = useRef<number>(0);
  const arenaCycleInFlightRef = useRef<boolean>(false);
  const autoArenaEnabledRef = useRef<boolean>(false);
  autoArenaEnabledRef.current = autoArenaEnabled;
  const contractArenaVotesRef = useRef<
    Record<number, { direction: ArenaVoteDirection; votes: { id: ArenaEngineId; vote: ArenaVoteDirection }[] }>
  >({});
  const processedSettledArenaIdsRef = useRef<Set<number>>(new Set());

  // Diário Forense Persistido (Entradas, Saídas, MFE/MAE, Votos dos Motores & Linha do Tempo de Estudos)
  const [studyAuditRecords, setStudyAuditRecords] = useState<Record<number, QuantTradeAuditRecord>>({});
  const [studyEvents, setStudyEvents] = useState<QuantAuditEvent[]>([]);
  const studyAuditRecordsRef = useRef<Record<number, QuantTradeAuditRecord>>({});
  studyAuditRecordsRef.current = studyAuditRecords;
  const processedExitEventIdsRef = useRef<Set<number>>(new Set());

  // Carrega histórico persistido de estudos ao montar
  useEffect(() => {
    try {
      const rawTrades = localStorage.getItem(QUANT_STUDY_TRADES_STORAGE_KEY);
      if (rawTrades) {
        const parsed = JSON.parse(rawTrades);
        if (parsed && typeof parsed === 'object') {
          setStudyAuditRecords(parsed);
          for (const rec of Object.values(parsed) as QuantTradeAuditRecord[]) {
            if (rec && (rec.status === 'won' || rec.status === 'lost')) {
              processedExitEventIdsRef.current.add(rec.contractId);
            }
          }
        }
      }
      const rawEvents = localStorage.getItem(QUANT_STUDY_EVENTS_STORAGE_KEY);
      if (rawEvents) {
        const parsed = JSON.parse(rawEvents);
        if (Array.isArray(parsed)) setStudyEvents(parsed.slice(0, 200));
      }
    } catch {
      // Ignora storage indisponível
    }
  }, []);

  const persistStudyTradeRecord = useCallback(
    (contractId: number, updater: (prev?: QuantTradeAuditRecord) => QuantTradeAuditRecord | null) => {
      setStudyAuditRecords((prev) => {
        const nextRec = updater(prev[contractId]);
        if (!nextRec) return prev;
        const nextMap = { ...prev, [contractId]: nextRec };
        // Mantém até 250 registros mais recentes para nunca pesar no localStorage
        const keys = Object.keys(nextMap);
        if (keys.length > 250) {
          const sorted = Object.values(nextMap)
            .sort((a, b) => (Date.parse(b.entryTimestamp) || 0) - (Date.parse(a.entryTimestamp) || 0))
            .slice(0, 250);
          const trimmed: Record<number, QuantTradeAuditRecord> = {};
          for (const item of sorted) trimmed[item.contractId] = item;
          try {
            localStorage.setItem(QUANT_STUDY_TRADES_STORAGE_KEY, JSON.stringify(trimmed));
          } catch { /* ignore */ }
          return trimmed;
        }
        try {
          localStorage.setItem(QUANT_STUDY_TRADES_STORAGE_KEY, JSON.stringify(nextMap));
        } catch { /* ignore */ }
        return nextMap;
      });
    },
    []
  );

  const pushDecision = useCallback(
    (kind: QuantAuditEventKind, summary: string, detail: string, meta?: { symbol?: string; contractId?: number }) => {
      const now = new Date();
      const entry: QuantAuditEvent = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: now.toISOString(),
        timeLabel: now.toLocaleTimeString('pt-BR'),
        kind,
        symbol: meta?.symbol,
        contractId: meta?.contractId,
        summary,
        detail,
      };
      setStudyEvents((prev) => {
        const next = [entry, ...prev].slice(0, 200);
        try {
          localStorage.setItem(QUANT_STUDY_EVENTS_STORAGE_KEY, JSON.stringify(next));
        } catch { /* ignore */ }
        return next;
      });
    },
    []
  );

  // Configuração compatível com o motor HF Strike Zone (mantemos autoExecute: false lá pois a execução agora é centralizada e protegida aqui!)
  const [hfConfig, setHFConfig] = useState<HFConfig>({
    enabled: true,
    minConfidence: 66,
    autoExecute: false,
    maxConcurrentTrades: 1,
    preferredDuration: 30,
    minConsensusSignals: 1,
    martingaleMultiplier: 1.0,
    maxConsecutiveLosses: 3,
    cooldownSeconds: 20,
  });

  // Backtesting rápido do HF Strike
  const [isHfBacktesting, setIsHfBacktesting] = useState(false);
  const [hfBacktestData, setHfBacktestData] = useState<CandleData[]>([]);
  const [hfBacktestResults, setHfBacktestResults] =
    useState<Record<string, InstitutionalBacktestResult> | null>(null);
  const [hfWalkForward, setHfWalkForward] = useState<WalkForwardResult[] | null>(null);
  const [hfMonteCarlo, setHfMonteCarlo] = useState<MonteCarloResult | null>(null);

  // Radar multi-ativos
  const [isScanningRadar, setIsScanningRadar] = useState(false);
  const [radarRows, setRadarRows] = useState<RadarScanRow[]>([]);

  // Desarma piloto e Auto-Arena automaticamente ao alternar Demo <-> Real
  const prevAccountTypeRef = useRef(accountType);
  useEffect(() => {
    if (prevAccountTypeRef.current !== accountType) {
      prevAccountTypeRef.current = accountType;
      if (autoPilotEnabled || autoArenaEnabled) {
        setAutoPilotEnabled(false);
        setAutoArenaEnabled(false);
        setArenaPhase('idle');
        toast({
          title: 'Automação pausada por segurança',
          description: `Alternou para conta ${accountType === 'real' ? 'REAL' : 'DEMO'}. Revise os limites antes de reativar.`,
        });
      }
    }
  }, [accountType, autoPilotEnabled, autoArenaEnabled, toast]);

  // Busca `contracts_for` real apenas quando o ativo ou conexão mudam (evita duplicação por durationLimits)
  const durationLimitsRef = useRef(durationLimits);
  durationLimitsRef.current = durationLimits;
  useEffect(() => {
    if (!activeSymbol || !isConnected) {
      setCapabilities(
        activeSymbol ? parseBrokerCapabilities(activeSymbol, null, durationLimitsRef.current) : null
      );
      return;
    }
    let cancelled = false;
    getContractsFor(activeSymbol)
      .then((res) => {
        if (cancelled) return;
        setCapabilities(parseBrokerCapabilities(activeSymbol, res, durationLimitsRef.current));
      })
      .catch(() => {
        if (!cancelled) {
          setCapabilities(parseBrokerCapabilities(activeSymbol, null, durationLimitsRef.current));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSymbol, isConnected, getContractsFor]);

  // Operações filtradas da suíte
  const suiteOperations = useMemo(
    () =>
      (operationsLog as Operation[]).filter(
        (op) => op.initiator === 'HF_Strike' || op.initiator === 'Piloto' || op.initiator === 'Manual'
      ),
    [operationsLog]
  );

  // Métricas da sessão diária com fuso explícito (America/Sao_Paulo — evita reset UTC às 21h BRT)
  const sessionStats = useMemo(() => {
    const computed = computeQuantSessionStats(suiteOperations, {
      timeZone: DEFAULT_SESSION_TIMEZONE,
    });
    const todaySettled = suiteOperations.filter(
      (op) =>
        (op.status === 'won' || op.status === 'lost') &&
        computed.sessionDateKey ===
          new Intl.DateTimeFormat('en-CA', {
            timeZone: DEFAULT_SESSION_TIMEZONE,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date(op.timestamp))
    );
    const pending = suiteOperations.filter((op) => op.status === 'pending');
    const wins = todaySettled.filter((op) => op.status === 'won').length;

    return {
      totalToday: todaySettled.length,
      wins,
      winRate: todaySettled.length > 0 ? (wins / todaySettled.length) * 100 : 0,
      netPnl: computed.todayPnl,
      pendingOps: pending,
      consecutiveLosses: computed.consecutiveLosses,
      sessionDateKey: computed.sessionDateKey,
      timeZone: computed.timeZone,
    };
  }, [suiteOperations]);

  // Callbacks e configs memoizados para evitar re-render storm no useHFStrikeZone
  const handleHFConfigChange = useCallback((updates: Partial<HFConfig>) => {
    setHFConfig((prev) => ({ ...prev, ...updates }));
  }, []);

  const hfSessionConfig = useMemo(
    () => ({
      dailyBalance: riskPolicy.maxDailyLossUsd,
      dailyTarget: riskPolicy.dailyProfitTargetUsd,
      operationsLog: suiteOperations,
      manualStake: riskPolicy.stakeUsd,
    }),
    [
      riskPolicy.maxDailyLossUsd,
      riskPolicy.dailyProfitTargetUsd,
      riskPolicy.stakeUsd,
      suiteOperations,
    ]
  );

  // Motor de sinais HF Strike Zone (em tempo real)
  const {
    activeStrikeZone,
    fullIndicators,
    allSignals,
    strategyCounts,
    strategyParams,
    lastCalibrationTime,
    isCalibrating,
    calibrationProgress,
    triggerAutoCalibration,
    calibrationResults,
    setCalibrationResults,
  } = useHFStrikeZone(
    activeSymbol,
    priceTicks,
    botCandleData,
    timePeriod,
    hfConfig,
    handleHFConfigChange,
    hfSessionConfig
  );

  // Microestrutura em tempo real
  const microstructure = useMemo(
    () => computeMicrostructure(priceTicks, botCandleData),
    [priceTicks, botCandleData]
  );

  // Capacidades efetivas
  const effectiveCapabilities = useMemo(
    () =>
      capabilities ??
      parseBrokerCapabilities(activeSymbol || '1HZ100V', null, durationLimits),
    [capabilities, activeSymbol, durationLimits]
  );

  // Evidência estatística de sombra / pesquisa validada disponível para o ativo atual
  const shadowEvidence = useMemo<ShadowEvidenceInput | null>(() => {
    const sym = activeSymbol || '';
    if (
      promotedEdge &&
      sym &&
      promotedEdge.symbol.replace(/^frx/i, '').toUpperCase() ===
        sym.replace(/^frx/i, '').toUpperCase() &&
      promotedEdge.sampleSize > 0
    ) {
      const wins = Math.round(promotedEdge.winRate * promotedEdge.sampleSize);
      const payoutRatio =
        promotedEdge.measuredPayoutPct > 0
          ? promotedEdge.measuredPayoutPct / 100
          : DEFAULT_BINARY_PAYOUT_RATIO;
      return {
        wins,
        total: promotedEdge.sampleSize,
        payoutRatio,
        sourceLabel: promotedEdge.ruleLabel,
      };
    }
    return null;
  }, [activeSymbol, promotedEdge]);

  // Go-Live Gate + Pilot Guardrails obrigatórios para Conta Real
  const realGoLiveStatus = useMemo(
    () =>
      buildRealAccountGoLiveStatus(
        shadowEvidence,
        liveQuoteInfo?.payoutPct
          ? liveQuoteInfo.payoutPct / 100
          : DEFAULT_BINARY_PAYOUT_RATIO
      ),
    [shadowEvidence, liveQuoteInfo?.payoutPct]
  );

  const pilotGuardrailStatus = useMemo(() => {
    if (sessionStats.totalToday >= DEFAULT_GUARDRAILS.maxDailyTrades) {
      return {
        allowed: false,
        reason: `LIMITE_DIARIO: Cota de ${DEFAULT_GUARDRAILS.maxDailyTrades} trades atingida (${sessionStats.sessionDateKey}).`,
      };
    }
    const maxLossGuard = riskPolicy.stakeUsd * DEFAULT_GUARDRAILS.maxDailyLossMulti;
    if (sessionStats.netPnl <= -maxLossGuard) {
      return {
        allowed: false,
        reason: `STOP_LOSS_GUARDRAIL: Perda diária excedeu ${DEFAULT_GUARDRAILS.maxDailyLossMulti}x stake ($${maxLossGuard.toFixed(2)}).`,
      };
    }
    if (sessionStats.consecutiveLosses >= DEFAULT_GUARDRAILS.maxConsecutiveLosses) {
      return {
        allowed: false,
        reason: `COOLDOWN_GUARDRAIL: ${sessionStats.consecutiveLosses} perdas consecutivas na sessão.`,
      };
    }
    return { allowed: true };
  }, [sessionStats, riskPolicy.stakeUsd]);

  // Desarma sessão Real automaticamente se o usuário trocar para DEMO
  useEffect(() => {
    if (accountType !== 'real' && realSessionArmed) {
      setRealSessionArmed(false);
    }
  }, [accountType, realSessionArmed]);

  // Avaliação ao vivo dos 12 Especialistas + Controle Aleatório + Consenso de Duração
  const specialistEvaluation = useMemo(
    () =>
      evaluateAllSpecialists({
        symbol: activeSymbol || '1HZ100V',
        ticks: priceTicks,
        candles1m: botCandleData,
        params: calibratorState.params,
        regimeRouterEnabled,
        roundRobinCursor: specialistRoundRobinRef.current,
        enabledSpecialists,
      }),
    [
      activeSymbol,
      priceTicks,
      botCandleData,
      calibratorState.params,
      regimeRouterEnabled,
      enabledSpecialists,
    ]
  );

  // Atualiza Shadow Ledger + Calibrador Autônomo a cada tick novo
  useEffect(() => {
    if (!activeSymbol || priceTicks.length === 0) return;
    const latestTick = priceTicks[priceTicks.length - 1];
    const tickKey = `${activeSymbol}:${latestTick.epoch}:${latestTick.price}`;
    if (lastProcessedShadowTickRef.current === tickKey) return;
    lastProcessedShadowTickRef.current = tickKey;

    if (specialistEvaluation.arbiter.nextRoundRobinCursor !== specialistRoundRobinRef.current) {
      specialistRoundRobinRef.current = specialistEvaluation.arbiter.nextRoundRobinCursor;
    }

    const ledger = shadowLedgerRef.current;
    if (ledger) {
      ledger.processTick(activeSymbol, latestTick);
      ledger.recordSignals(
        activeSymbol,
        latestTick.epoch,
        specialistEvaluation.signals,
        proposalQuoteCacheRef.current
      );
      ledger.saveToLocalStorage();
      setShadowTickVersion((v) => v + 1);
    }

    setCalibratorState((prev) => stepAutoCalibrator(prev, specialistEvaluation.signals));
  }, [activeSymbol, priceTicks, specialistEvaluation]);

  const shadowSummaries = useMemo(() => {
    void shadowTickVersion;
    const ledger = shadowLedgerRef.current;
    return ledger
      ? ledger.getAllSpecialistSummaries(activeSymbol || undefined)
      : ({} as Record<SpecialistId, ReturnType<QuantShadowLedger['getSpecialistShadowSummary']>>);
  }, [activeSymbol, shadowTickVersion]);

  const deviationReport = useMemo(() => {
    void shadowTickVersion;
    const ledger = shadowLedgerRef.current;
    const cells = ledger ? ledger.getAllHorizonStats(activeSymbol || undefined) : [];
    return evaluateDeviationAlerts(cells);
  }, [activeSymbol, shadowTickVersion]);

  const handleToggleSpecialist = useCallback((id: SpecialistId, enabled: boolean) => {
    setEnabledSpecialists((prev) => ({ ...prev, [id]: enabled }));
  }, []);

  const handleResetShadowLedger = useCallback(() => {
    const ledger = shadowLedgerRef.current;
    if (ledger) {
      ledger.reset();
      ledger.saveToLocalStorage();
      setShadowTickVersion((v) => v + 1);
    }
    toast({
      title: 'Livro-razão de sombra limpo',
      description: 'Contadores de sombra dos 12 especialistas e do controle aleatório reiniciados.',
    });
  }, [toast]);

  // Plano adaptativo de execução (custo esperado honesto + duração consensual dos especialistas)
  const executionPlan = useMemo(() => {
    const specialistWinner = specialistEvaluation.arbiter.winner;
    const consensusH = specialistEvaluation.consensusHorizon.recommendedHorizonId
      ? HORIZON_BY_ID[specialistEvaluation.consensusHorizon.recommendedHorizonId]
      : null;

    const chosenSignal =
      activeStrikeZone && activeStrikeZone.type !== 'NEUTRAL'
        ? {
            direction: (activeStrikeZone.type === 'LONG_ENTRY' ? 'rise' : 'fall') as 'rise' | 'fall',
            confidence: activeStrikeZone.confidence,
            score: activeStrikeZone.confidence,
            strategyName: activeStrikeZone.triggers?.[0],
            recommendedDurationSec: activeStrikeZone.duration,
          }
        : specialistWinner && specialistWinner.direction
          ? {
              direction: (specialistWinner.direction === 'CALL' ? 'rise' : 'fall') as 'rise' | 'fall',
              confidence: specialistWinner.score,
              score: specialistWinner.score,
              strategyName: specialistWinner.name,
              recommendedDurationSec: consensusH?.durationSec ?? undefined,
              recommendedDuration: consensusH?.duration,
              recommendedDurationUnit: consensusH?.unit,
            }
          : null;

    return buildExecutionPlan({
      symbol: activeSymbol || '1HZ100V',
      signal: chosenSignal,
      micro: microstructure,
      capabilities: effectiveCapabilities,
      risk: riskPolicy,
      scalp: scalpPolicy,
      promotedEdge,
      shadowEvidence,
      payoutRatio: liveQuoteInfo?.payoutPct
        ? liveQuoteInfo.payoutPct / 100
        : DEFAULT_BINARY_PAYOUT_RATIO,
    });
  }, [
    activeSymbol,
    activeStrikeZone,
    specialistEvaluation,
    microstructure,
    effectiveCapabilities,
    riskPolicy,
    scalpPolicy,
    promotedEdge,
    shadowEvidence,
    liveQuoteInfo?.payoutPct,
  ]);

  // Verifica travas de sessão antes de qualquer ordem
  const sessionGate = useMemo(() => {
    if (!isConnected) return { allowed: false, reason: 'Conecte-se à corretora Deriv.' };
    if (!activeSymbol) return { allowed: false, reason: 'Selecione um ativo.' };
    if (sessionStats.netPnl <= -Math.abs(riskPolicy.maxDailyLossUsd)) {
      return {
        allowed: false,
        reason: `Stop-loss diário atingido (${formatUsd(sessionStats.netPnl, true)}).`,
      };
    }
    if (sessionStats.netPnl >= Math.abs(riskPolicy.dailyProfitTargetUsd)) {
      return {
        allowed: false,
        reason: `Meta diária alcançada (${formatUsd(sessionStats.netPnl, true)}). Sessão protegida.`,
      };
    }
    if (riskPolicy.maxDailyOrders > 0 && sessionStats.totalToday >= riskPolicy.maxDailyOrders) {
      return {
        allowed: false,
        reason: `Limite de ${riskPolicy.maxDailyOrders} ordens na sessão atingido.`,
      };
    }
    if (sessionStats.consecutiveLosses >= riskPolicy.maxConsecutiveLosses) {
      return {
        allowed: false,
        reason: `Limite de ${riskPolicy.maxConsecutiveLosses} perdas seguidas atingido.`,
      };
    }
    if (sessionStats.pendingOps.length >= riskPolicy.maxConcurrentTrades) {
      return {
        allowed: false,
        reason: `${sessionStats.pendingOps.length}/${riskPolicy.maxConcurrentTrades} contrato(s) aberto(s).`,
      };
    }
    return { allowed: true, reason: 'Liberado para execução.' };
  }, [isConnected, activeSymbol, sessionStats, riskPolicy]);

  // Promover edge de pesquisa (Backtesting / Forex Lab) para o Desk
  const handlePromoteEdge = useCallback(
    (edge: PromotedResearchEdge) => {
      setPromotedEdge(edge);
      if (edge.symbol && edge.symbol !== activeSymbol) {
        setActiveSymbol(edge.symbol);
      }
      setActiveTab('desk');
      pushDecision(
        'research',
        `Edge promovido: ${edge.displayLabel}`,
        `${edge.ruleLabel} · WinRate ${(edge.winRate * 100).toFixed(1)}% · EV ${edge.evPct >= 0 ? '+' : ''}${edge.evPct.toFixed(1)}% · Horizonte ${edge.recommendedMinutes}m.`
      );
      toast({
        title: 'Pesquisa promovida ao Desk!',
        description: `${edge.displayLabel} carregado com horizonte ${edge.recommendedMinutes}m.`,
      });
    },
    [activeSymbol, setActiveSymbol, pushDecision, toast]
  );

  // Atualiza pontuação adaptativa dos 5 motores da Arena E registra evento de saída no Diário de Estudos quando uma ordem liquida
  useEffect(() => {
    for (const op of suiteOperations) {
      if (op.status !== 'won' && op.status !== 'lost') continue;

      if (!processedExitEventIdsRef.current.has(op.id)) {
        processedExitEventIdsRef.current.add(op.id);
        const numericPnl =
          op.result !== undefined && Number.isFinite(Number(op.result))
            ? Number(op.result)
            : op.status === 'lost'
              ? -(Number(op.stake) || 0)
              : 0;
        const audit = studyAuditRecordsRef.current[op.id];
        const entryMs = Date.parse(audit?.entryTimestamp || op.timestamp || '') || Date.now();
        const exitMs = op.exitTimestamp ? Date.parse(op.exitTimestamp) : Date.now();
        const holdSec = Math.max(1, Math.round((exitMs - entryMs) / 1000));
        const exitReason =
          audit?.exitReason ||
          (op.resolvedBy === 'timeout'
            ? 'Expiração / Timeout'
            : op.status === 'won'
              ? 'Liquidação Deriv (Ganho)'
              : 'Liquidação Deriv (Perda)');

        persistStudyTradeRecord(op.id, (prev) => {
          if (!prev) return null;
          return {
            ...prev,
            status: op.status,
            exitTimestamp: op.exitTimestamp || new Date().toISOString(),
            exitPrice: op.exitPrice !== undefined ? Number(op.exitPrice) : prev.exitPrice,
            holdSeconds: holdSec,
            exitReason,
            pnl: numericPnl,
            roiPct: prev.stake > 0 ? Number(((numericPnl / prev.stake) * 100).toFixed(1)) : 0,
          };
        });

        pushDecision(
          'exit',
          `SAÍDA ${op.status === 'won' ? 'GANHO' : 'PERDA'} #${op.id} · ${op.asset} (${formatUsd(numericPnl, true)})`,
          `${exitReason} · Duração ${holdSec}s · Preço ${op.entryPrice ? Number(op.entryPrice).toFixed(4) : '—'} → ${op.exitPrice ? Number(op.exitPrice).toFixed(4) : '—'}${audit ? ` · MFE +${audit.peakProfitPct.toFixed(1)}% / MAE ${audit.minProfitPct.toFixed(1)}%` : ''}`,
          { symbol: op.asset, contractId: op.id }
        );
      }

      if (processedSettledArenaIdsRef.current.has(op.id)) continue;
      const recorded = contractArenaVotesRef.current[op.id];
      if (!recorded) continue;

      processedSettledArenaIdsRef.current.add(op.id);
      const tradeWon = op.status === 'won';
      setArenaPerformance((prev) => {
        const next: ArenaPerformanceMap = { ...prev };
        for (const v of recorded.votes) {
          if (v.vote === 'neutral') continue;
          const agreedWithTrade = v.vote === recorded.direction;
          const engineWasRight = agreedWithTrade ? tradeWon : !tradeWon;
          const cur = next[v.id] || { wins: 0, losses: 0 };
          next[v.id] = {
            wins: cur.wins + (engineWasRight ? 1 : 0),
            losses: cur.losses + (engineWasRight ? 0 : 1),
          };
        }
        return next;
      });
    }
  }, [suiteOperations, persistStudyTradeRecord, pushDecision]);

  // Função central de execução real (Manual, Piloto ou Auto-Arena) com reuso de proposalId em 1 RTT
  const dispatchOrder = useCallback(
    async (
      mode: 'manual' | 'auto' | 'arena',
      override?: {
        plan?: typeof executionPlan;
        proposalId?: string;
        askPrice?: number;
        evSummary?: string;
        quotedPayoutPct?: number;
        quotedEvPct?: number | null;
        consensusPct?: number;
        quorumCount?: number;
        arenaVotes?: { id: ArenaEngineId; vote: ArenaVoteDirection }[];
        engineVoteSnapshots?: QuantTradeEngineVoteSnapshot[];
        championLabel?: string | null;
        directionOverride?: 'rise' | 'fall';
        stakeOverride?: number;
      }
    ): Promise<boolean> => {
      if (isPlacingOrder) return false;
      if (!activeSymbol || !isConnected) {
        if (mode === 'manual') {
          toast({
            title: 'Sem conexão Deriv',
            description: 'Conecte sua conta Demo ou Real para enviar ordens.',
            variant: 'destructive',
          });
        }
        return false;
      }

      const basePlan = override?.plan ?? executionPlan;
      const plan = override?.directionOverride
        ? {
            ...basePlan,
            direction: override.directionOverride,
            contractType: (basePlan.contractType.startsWith('MULT')
              ? override.directionOverride === 'rise'
                ? 'MULTUP'
                : 'MULTDOWN'
              : basePlan.contractType.startsWith('RESET')
                ? override.directionOverride === 'rise'
                  ? 'RESETCALL'
                  : 'RESETPUT'
                : override.directionOverride === 'rise'
                  ? 'CALL'
                  : 'PUT') as typeof basePlan.contractType,
          }
        : basePlan;

      const now = Date.now();
      const cooldownRemainingSec = Math.max(
        0,
        Math.ceil((riskPolicy.cooldownSeconds * 1000 - (now - lastOrderAtMs)) / 1000)
      );

      const safeStake = Math.max(
        0.35,
        Number(override?.stakeOverride ?? riskPolicy.stakeUsd) || 1
      );

      // Portão único compartilhado para `auto`, `arena` e Conta Real
      const dispatchGate = evaluateQuantDispatchGate({
        mode,
        accountType,
        plan,
        risk: riskPolicy,
        sessionGate,
        cooldownRemainingSec,
        realSessionArmed,
        requestedStakeUsd: safeStake,
        realGoLiveStatus,
        pilotGuardrail: pilotGuardrailStatus,
        liveQuote: override?.proposalId
          ? {
              valid: true,
              calibrated: false,
              payoutPct: override?.quotedPayoutPct,
              evPct: override?.quotedEvPct ?? null,
              reason: override?.evSummary,
            }
          : null,
      });

      if (!dispatchGate.allowed) {
        pushDecision('gate', `Disparo bloqueado (${mode.toUpperCase()})`, dispatchGate.reason, {
          symbol: activeSymbol,
        });
        if (mode === 'manual') {
          toast({
            title: 'Execução bloqueada',
            description: dispatchGate.reason,
            variant: 'destructive',
          });
        }
        return false;
      }

      setIsPlacingOrder(true);

      try {
        let proposalId = override?.proposalId;
        let askPrice = override?.askPrice;
        let evReason = override?.evSummary || '';
        let quotedPayoutPct = override?.quotedPayoutPct;
        let quotedEvPct: number | undefined =
          override?.quotedEvPct !== null && override?.quotedEvPct !== undefined
            ? override.quotedEvPct
            : undefined;

        // 1. Se não veio proposta pré-validada da Arena, consulta cotação real ao vivo (`proposal`)
        if (!proposalId) {
          const proposalParams: Record<string, any> = {
            amount: safeStake,
            basis: 'stake',
            contract_type: plan.contractType,
            currency: accountBalance.currency || 'USD',
            underlying_symbol: activeSymbol,
          };
          if (plan.contractType.startsWith('MULT')) {
            proposalParams.multiplier = plan.multiplier || 40;
          } else {
            proposalParams.duration = plan.duration;
            proposalParams.duration_unit = plan.durationUnit;
          }

          const propRes = await getProposal(proposalParams);
          const evCheck = evaluateProposalEv({
            proposalResponse: propRes,
            stake: safeStake,
            contractType: plan.contractType,
            minPayoutPct: riskPolicy.minPayoutPct,
            enforcePayoutFloor: accountType === 'real',
          });

          if (evCheck.valid && evCheck.payoutPct > 0 && (plan.contractType === 'CALL' || plan.contractType === 'PUT')) {
            proposalQuoteCacheRef.current.set(
              activeSymbol,
              plan.contractType,
              plan.duration,
              plan.durationUnit,
              evCheck.payoutPct / 100
            );
          }

          setLiveQuoteInfo({
            payoutPct: evCheck.payoutPct,
            evPct: evCheck.evPct,
            valid: evCheck.valid,
            calibrated: evCheck.calibrated,
            reason: evCheck.reason,
            checkedAt: new Date().toLocaleTimeString('pt-BR'),
          });

          if (mode !== 'manual' && !evCheck.valid) {
            pushDecision('gate', `Ordem vetada (${activeSymbol})`, evCheck.reason, { symbol: activeSymbol });
            return false;
          }

          if (mode === 'manual' && (!propRes || propRes.error || !propRes.proposal)) {
            pushDecision('gate', `Cotação recusada (${activeSymbol})`, evCheck.reason, { symbol: activeSymbol });
            toast({
              title: 'Cotação recusada pela Deriv',
              description: evCheck.reason,
              variant: 'destructive',
            });
            return false;
          }

          proposalId = propRes?.proposal?.id;
          askPrice = Number(propRes?.proposal?.ask_price) || safeStake;
          evReason = evCheck.reason;
          quotedPayoutPct = evCheck.payoutPct;
          quotedEvPct = evCheck.evPct ?? undefined;
        }

        // 2. Dispara ordem real em 1 RTT reaproveitando proposalId validado (evita duplicação no WS)
        const extraParams: Record<string, any> = {};
        if (plan.contractType.startsWith('MULT')) {
          extraParams.multiplier = plan.multiplier || 40;
        }
        if (proposalId) {
          extraParams.__proposalId = proposalId;
          extraParams.__askPrice = askPrice || safeStake;
        }

        const strategyTag =
          mode === 'arena'
            ? `Auto-Arena (${override?.championLabel || plan.contractType} · ${plan.horizonLabel})`
            : mode === 'auto'
              ? `QuantStrike Auto (${plan.contractType} · ${plan.horizonLabel})`
              : `QuantStrike Manual (${plan.contractType} · ${plan.horizonLabel})`;

        const result = await executeTrade(
          plan.contractType,
          safeStake,
          activeSymbol,
          plan.direction,
          plan.duration,
          plan.durationUnit,
          mode === 'manual' ? 'HF_Strike' : 'Piloto',
          strategyTag,
          Object.keys(extraParams).length > 0 ? extraParams : undefined
        );

        if (result.success && result.contractId) {
          const cid = result.contractId;
          setLastOrderAtMs(Date.now());
          contractMetaRef.current[cid] = {
            maxHoldSeconds: plan.maxHoldSeconds,
            openedAtMs: Date.now(),
          };
          if (override?.arenaVotes && override.arenaVotes.length > 0) {
            contractArenaVotesRef.current[cid] = {
              direction: plan.direction,
              votes: override.arenaVotes,
            };
          }

          // Registra ficha forense completa de entrada no Diário de Estudos
          const microNow = microstructure;
          persistStudyTradeRecord(cid, () => ({
            contractId: cid,
            accountType,
            symbol: activeSymbol,
            direction: plan.direction,
            contractType: plan.contractType,
            duration: plan.duration,
            durationUnit: plan.durationUnit,
            horizonLabel: plan.horizonLabel,
            origin: mode === 'arena' ? 'auto_arena' : mode === 'auto' ? 'autopilot' : 'manual',
            strategyTag,
            championStrategy: override?.championLabel ?? null,
            entryTimestamp: new Date().toISOString(),
            entryPrice: result.entryPrice || 0,
            stake: safeStake,
            regime: microNow.regime,
            kaufmanER: microNow.kaufmanER,
            varianceRatio4: microNow.varianceRatio4,
            rsi14: microNow.rsi14,
            atrBps: microNow.atrBps,
            tickImpulseZ: microNow.tickImpulseZ,
            consensusPct: override?.consensusPct,
            quorumCount: override?.quorumCount,
            quotedPayoutPct,
            quotedEvPct,
            engineVotes: override?.engineVoteSnapshots,
            peakProfitPct: 0,
            minProfitPct: 0,
            status: 'pending',
          }));

          const badge = mode === 'arena' ? 'AUTO-ARENA' : mode === 'auto' ? 'AUTO' : 'MANUAL';
          pushDecision(
            'entry',
            `${badge} ${plan.contractType} · ${activeSymbol} (${plan.horizonLabel}) #${cid}`,
            `Conta ${accountType.toUpperCase()} · Stake ${formatUsd(safeStake)} · ${evReason || plan.rationale}`,
            { symbol: activeSymbol, contractId: cid }
          );
          toast({
            title: `Ordem ${badge} enviada (${accountType === 'real' ? 'REAL' : 'DEMO'})`,
            description: `${plan.contractType} em ${activeSymbol} (${plan.horizonLabel}) · Stake ${formatUsd(safeStake)}`,
          });
          return true;
        } else {
          pushDecision(
            'gate',
            `Falha na execução (${activeSymbol})`,
            result.message || 'Corretora recusou a ordem.'
          );
          toast({
            title: 'Ordem não executada',
            description: result.message || 'A corretora retornou um erro.',
            variant: 'destructive',
          });
          return false;
        }
      } catch (err: any) {
        const msg = err?.message || 'Erro inesperado ao enviar ordem.';
        pushDecision('gate', 'Erro de execução', msg);
        toast({ title: 'Erro de execução', description: msg, variant: 'destructive' });
        return false;
      } finally {
        setIsPlacingOrder(false);
      }
    },
    [
      isPlacingOrder,
      activeSymbol,
      isConnected,
      sessionGate,
      executionPlan,
      lastOrderAtMs,
      riskPolicy,
      accountBalance.currency,
      accountType,
      realSessionArmed,
      microstructure,
      realGoLiveStatus,
      pilotGuardrailStatus,
      getProposal,
      executeTrade,
      persistStudyTradeRecord,
      pushDecision,
      toast,
    ]
  );

  // Refs estáveis para o ciclo assíncrono da Auto-Arena (nunca reinicia a cada tick)
  const arenaDepsRef = useRef({
    activeSymbol,
    accountType,
    isConnected,
    isPlacingOrder,
    allSignals,
    activeStrikeZone,
    specialistEvaluation,
    microstructure,
    botCandleData,
    hfConfig,
    strategyParams,
    promotedEdge,
    shadowEvidence,
    effectiveCapabilities,
    riskPolicy,
    scalpPolicy,
    arenaConfig,
    arenaPerformance,
    arenaCandidates,
    sessionGate,
    sessionStats,
    accountBalance,
    lastOrderAtMs,
    dispatchOrder,
    getContractsFor,
    getHistoricalData,
    getProposal,
    setActiveSymbol,
    pushDecision,
  });
  arenaDepsRef.current = {
    activeSymbol,
    accountType,
    isConnected,
    isPlacingOrder,
    allSignals,
    activeStrikeZone,
    specialistEvaluation,
    microstructure,
    botCandleData,
    hfConfig,
    strategyParams,
    promotedEdge,
    shadowEvidence,
    effectiveCapabilities,
    riskPolicy,
    scalpPolicy,
    arenaConfig,
    arenaPerformance,
    arenaCandidates,
    sessionGate,
    sessionStats,
    accountBalance,
    lastOrderAtMs,
    dispatchOrder,
    getContractsFor,
    getHistoricalData,
    getProposal,
    setActiveSymbol,
    pushDecision,
  };

  // Ciclo Unificado da Auto-Arena: Varredura Multi-Ativos -> Torneio Backtest -> Consenso 5 Motores -> Validação EV Deriv -> Execução + Auto-Scalp
  const runArenaCycle = useCallback(async (allowAutoExecute: boolean) => {
    if (arenaCycleInFlightRef.current) return;
    const deps = arenaDepsRef.current;
    if (!deps.isConnected || !deps.activeSymbol) return;

    arenaCycleInFlightRef.current = true;
    const symbol = deps.activeSymbol;

    try {
      // Se já há posição aberta no limite, apenas acompanha Auto-Scalp sem bombardear a Deriv
      if (deps.sessionStats.pendingOps.length >= deps.riskPolicy.maxConcurrentTrades) {
        setArenaPhase('monitoring_scalp');
        return;
      }

      // ETAPA 1: Radar Multi-Ativos & Forex (a cada 45s, espaçado para respeitar rate-limit)
      let candidates = deps.arenaCandidates;
      const now = Date.now();
      if (
        candidates.length === 0 ||
        now - arenaLastRadarScanRef.current >= deps.arenaConfig.scanRadarEverySec * 1000
      ) {
        setArenaPhase('scanning_assets');
        arenaLastRadarScanRef.current = now;
        const cohort = [...ARENA_FAST_COHORT];
        if (!cohort.some((c) => c.symbol === symbol)) {
          cohort.unshift({ symbol, label: symbol, category: 'Ativo Atual' });
        }
        const scored: ArenaAssetCandidate[] = [];
        for (const item of cohort.slice(0, 6)) {
          if (allowAutoExecute && !autoArenaEnabledRef.current) return;
          try {
            const [cfRes, candlesRaw] = await Promise.all([
              deps.getContractsFor(item.symbol),
              deps.getHistoricalData(item.symbol, 'candles', 48, '1m'),
            ]);
            const caps = parseBrokerCapabilities(item.symbol, cfRes, null);
            const candles = (candlesRaw as CandleData[]) || [];
            if (candles.length >= 16) {
              scored.push(
                scoreAssetCandidate({
                  symbol: item.symbol,
                  label: item.label,
                  category: item.category,
                  candles,
                  capabilities: caps,
                  risk: deps.riskPolicy,
                  scalp: deps.scalpPolicy,
                })
              );
            }
          } catch {
            // Ignora ativo fechado no momento
          }
          // Pausa breve entre ativos para manter WS fluido e zero rate-limit
          await new Promise((r) => setTimeout(r, 120));
        }
        if (scored.length > 0) {
          scored.sort((a, b) => b.score - a.score);
          candidates = scored;
          setArenaCandidates(scored);

          // Rotação automática opcional para o ativo com edge claramente superior (+12 pts)
          const top = scored[0];
          const current = scored.find((c) => c.symbol === symbol);
          if (
            deps.arenaConfig.autoSwitchAsset &&
            top &&
            top.symbol !== symbol &&
            top.direction !== 'neutral' &&
            top.score >= (current?.score ?? 0) + 12 &&
            deps.sessionStats.pendingOps.length === 0
          ) {
            deps.pushDecision(
              'research',
              `Auto-Arena rotacionou para ${top.label} (${top.score} pts)`,
              `Superou ${symbol} (${current?.score ?? 0} pts) · ${top.bestContract} ${top.bestHorizon}.`
            );
            deps.setActiveSymbol(top.symbol);
            setArenaPhase('waiting_consensus');
            return;
          }
        }
      }

      // ETAPA 2: Torneio de Backtesting Rápido (cache 180s por ativo, cedendo frame para nunca travar a UI)
      let champion = arenaBacktestCacheRef.current[symbol] ?? null;
      const cacheExpired =
        !champion ||
        Date.now() - champion.computedAt >= deps.arenaConfig.refreshBacktestEverySec * 1000;

      if (cacheExpired) {
        setArenaPhase('competing_backtest');
        let sampleCandles = deps.botCandleData;
        if (sampleCandles.length < 180) {
          try {
            const fetched = (await deps.getHistoricalData(symbol, 'candles', 360, '1m')) as CandleData[];
            if (fetched.length >= 120) sampleCandles = fetched;
          } catch {
            // segue com velas já em buffer
          }
        }
        if (sampleCandles.length >= 120) {
          // Cede controle ao navegador antes do cálculo estatístico para garantir 0ms de congelamento
          await new Promise((r) => setTimeout(r, 16));
          const sliced = sampleCandles.length > 360 ? sampleCandles.slice(-360) : sampleCandles;
          try {
            const btRes = runAllStrategiesBacktest(sliced, deps.hfConfig, symbol, deps.strategyParams);
            const extracted = extractBacktestChampion(symbol, btRes);
            if (extracted) {
              arenaBacktestCacheRef.current[symbol] = extracted;
              champion = extracted;
              setHfBacktestResults(btRes);
            }
          } catch (btErr) {
            console.warn('[Auto-Arena] Backtest rápido ignorado nesta rodada:', btErr);
          }
        }
      }

      // ETAPA 3: Consenso Preliminar dos Motores + Conselho dos 12 Especialistas
      setArenaPhase('evaluating_consensus');
      const fresh = arenaDepsRef.current;
      const prelimRound = resolveArenaConsensus({
        symbol,
        allSignals: fresh.allSignals,
        activeStrikeZone: fresh.activeStrikeZone,
        specialistEvaluation: fresh.specialistEvaluation,
        accountType: fresh.accountType,
        micro: fresh.microstructure,
        backtestChampion: champion,
        radarCandidates: candidates,
        promotedEdge: fresh.promotedEdge,
        shadowEvidence: fresh.shadowEvidence,
        capabilities: fresh.effectiveCapabilities,
        risk: fresh.riskPolicy,
        scalp: fresh.scalpPolicy,
        arenaConfig: fresh.arenaConfig,
        performance: fresh.arenaPerformance,
      });

      let finalRound = prelimRound;

      // ETAPA 4: Cotação `proposal` & Comparação de Payout entre Durações Consensuais na Deriv
      if (
        prelimRound.direction !== 'neutral' &&
        (prelimRound.verdict === 'EXECUTE' || !allowAutoExecute)
      ) {
        setArenaPhase('verifying_broker_ev');
        const safeStake = Math.max(0.35, Number(fresh.riskPolicy.stakeUsd) || 1);
        const plan = prelimRound.executionPlan;
        const enforceFloor = fresh.accountType === 'real';

        let chosenDuration = plan.duration;
        let chosenUnit = plan.durationUnit;
        let chosenPropRes: any = null;
        let chosenEvCheck: ReturnType<typeof evaluateProposalEv> | null = null;

        const candidateHorizonIds =
          !plan.contractType.startsWith('MULT') &&
          prelimRound.specialistSummary &&
          prelimRound.specialistSummary.candidateHorizons.length > 1
            ? prelimRound.specialistSummary.candidateHorizons.slice(0, 3)
            : [];

        if (candidateHorizonIds.length > 1 && (plan.contractType === 'CALL' || plan.contractType === 'PUT')) {
          const quoteEntries: {
            quote: HorizonPayoutQuote;
            propRes: any;
            evCheck: ReturnType<typeof evaluateProposalEv>;
          }[] = [];

          for (const hId of candidateHorizonIds) {
            const spec = HORIZON_BY_ID[hId as HorizonId];
            if (!spec) continue;
            try {
              const propRes = await fresh.getProposal({
                amount: safeStake,
                basis: 'stake',
                contract_type: plan.contractType,
                currency: fresh.accountBalance.currency || 'USD',
                underlying_symbol: symbol,
                duration: spec.duration,
                duration_unit: spec.unit,
              });
              const evCheck = evaluateProposalEv({
                proposalResponse: propRes,
                stake: safeStake,
                contractType: plan.contractType,
                minPayoutPct: fresh.riskPolicy.minPayoutPct,
                enforcePayoutFloor: enforceFloor,
              });
              if (evCheck.valid && evCheck.payoutPct > 0) {
                proposalQuoteCacheRef.current.set(
                  symbol,
                  plan.contractType,
                  spec.duration,
                  spec.unit,
                  evCheck.payoutPct / 100
                );
              }
              quoteEntries.push({
                quote: {
                  horizonId: hId,
                  duration: spec.duration,
                  durationUnit: spec.unit,
                  payoutPct: evCheck.payoutPct,
                  askPrice: evCheck.askPrice,
                  proposalId: propRes?.proposal?.id,
                  valid: evCheck.valid,
                },
                propRes,
                evCheck,
              });
            } catch {
              // ignora horizonte não suportado pelo ativo
            }
          }

          const best = selectBestHorizonByPayout(
            quoteEntries.map((e) => e.quote),
            { minPayoutPct: fresh.riskPolicy.minPayoutPct, enforceFloor }
          );
          if (best) {
            const match = quoteEntries.find((e) => e.quote.horizonId === best.horizonId);
            if (match) {
              chosenDuration = best.duration;
              chosenUnit = best.durationUnit;
              chosenPropRes = match.propRes;
              chosenEvCheck = match.evCheck;
            }
          }
        }

        if (!chosenEvCheck) {
          const pParams: Record<string, any> = {
            amount: safeStake,
            basis: 'stake',
            contract_type: plan.contractType,
            currency: fresh.accountBalance.currency || 'USD',
            underlying_symbol: symbol,
          };
          if (plan.contractType.startsWith('MULT')) {
            pParams.multiplier = plan.multiplier || 40;
          } else {
            pParams.duration = chosenDuration;
            pParams.duration_unit = chosenUnit;
          }

          chosenPropRes = await fresh.getProposal(pParams);
          chosenEvCheck = evaluateProposalEv({
            proposalResponse: chosenPropRes,
            stake: safeStake,
            contractType: plan.contractType,
            minPayoutPct: fresh.riskPolicy.minPayoutPct,
            enforcePayoutFloor: enforceFloor,
          });
          if (
            chosenEvCheck.valid &&
            chosenEvCheck.payoutPct > 0 &&
            (plan.contractType === 'CALL' || plan.contractType === 'PUT')
          ) {
            proposalQuoteCacheRef.current.set(
              symbol,
              plan.contractType,
              chosenDuration,
              chosenUnit,
              chosenEvCheck.payoutPct / 100
            );
          }
        }

        setLiveQuoteInfo({
          payoutPct: chosenEvCheck.payoutPct,
          evPct: chosenEvCheck.evPct,
          valid: chosenEvCheck.valid,
          calibrated: chosenEvCheck.calibrated,
          reason: chosenEvCheck.reason,
          checkedAt: new Date().toLocaleTimeString('pt-BR'),
        });

        finalRound = resolveArenaConsensus({
          symbol,
          allSignals: fresh.allSignals,
          activeStrikeZone: fresh.activeStrikeZone,
          specialistEvaluation: fresh.specialistEvaluation,
          accountType: fresh.accountType,
          micro: fresh.microstructure,
          backtestChampion: champion,
          radarCandidates: candidates,
          promotedEdge: fresh.promotedEdge,
          shadowEvidence: fresh.shadowEvidence,
          capabilities: fresh.effectiveCapabilities,
          risk: fresh.riskPolicy,
          scalp: fresh.scalpPolicy,
          arenaConfig: fresh.arenaConfig,
          performance: fresh.arenaPerformance,
          liveQuote: {
            payoutPct: chosenEvCheck.payoutPct,
            evPct: chosenEvCheck.evPct,
            valid: chosenEvCheck.valid,
            calibrated: chosenEvCheck.calibrated,
            reason: chosenEvCheck.reason,
            proposalId: chosenPropRes?.proposal?.id,
            askPrice: Number(chosenPropRes?.proposal?.ask_price) || safeStake,
          },
        });

        // Aplica a duração vencedora por payout ao plano final
        if (
          !finalRound.executionPlan.contractType.startsWith('MULT') &&
          (chosenDuration !== finalRound.executionPlan.duration ||
            chosenUnit !== finalRound.executionPlan.durationUnit)
        ) {
          finalRound = {
            ...finalRound,
            executionPlan: {
              ...finalRound.executionPlan,
              duration: chosenDuration,
              durationUnit: chosenUnit,
              horizonLabel: `${chosenDuration}${chosenUnit === 't' ? ' ticks' : chosenUnit}`,
            },
          };
        }
      }

      setArenaRound(finalRound);
      setArenaRoundCount((c) => c + 1);

      // ETAPA 5: Execução Automática Unificada (aplica o mesmo portão de score mínimo; DEMO livre, Real armado)
      const latest = arenaDepsRef.current;
      const cooldownOk =
        Date.now() - latest.lastOrderAtMs >= latest.riskPolicy.cooldownSeconds * 1000;

      if (
        allowAutoExecute &&
        autoArenaEnabledRef.current &&
        finalRound.verdict === 'EXECUTE' &&
        finalRound.executionPlan.ready &&
        latest.sessionGate.allowed &&
        cooldownOk &&
        !latest.isPlacingOrder
      ) {
        setArenaPhase('executing');
        const executed = await latest.dispatchOrder('arena', {
          plan: finalRound.executionPlan,
          proposalId: finalRound.liveQuote?.proposalId,
          askPrice: finalRound.liveQuote?.askPrice,
          evSummary: finalRound.liveQuote?.reason || finalRound.verdictReason,
          quotedPayoutPct: finalRound.liveQuote?.payoutPct,
          quotedEvPct: finalRound.liveQuote?.evPct,
          consensusPct: finalRound.consensusPct,
          quorumCount: finalRound.quorumCount,
          arenaVotes: finalRound.votes.map((v) => ({ id: v.id, vote: v.vote })),
          engineVoteSnapshots: finalRound.votes.map((v) => ({
            id: v.id,
            shortName: v.shortName,
            vote: v.vote,
            score: v.score,
          })),
          championLabel: finalRound.championStrategyLabel,
        });
        setArenaPhase(executed ? 'monitoring_scalp' : 'waiting_consensus');
      } else {
        setArenaPhase(
          latest.sessionStats.pendingOps.length > 0 ? 'monitoring_scalp' : 'waiting_consensus'
        );
      }
    } catch (err) {
      console.error('[Auto-Arena] Erro no ciclo:', err);
      setArenaPhase('waiting_consensus');
    } finally {
      arenaCycleInFlightRef.current = false;
    }
  }, []);

  // Scheduler limpo e estável da Auto-Arena (sem depender de priceTicks!)
  useEffect(() => {
    if (!autoArenaEnabled || !isConnected) {
      if (!autoArenaEnabled) setArenaPhase('idle');
      return;
    }
    void runArenaCycle(true);
    const intervalMs = Math.max(4000, arenaConfig.cycleIntervalSec * 1000);
    const id = setInterval(() => {
      void runArenaCycle(true);
    }, intervalMs);
    return () => clearInterval(id);
  }, [autoArenaEnabled, isConnected, arenaConfig.cycleIntervalSec, runArenaCycle]);

  // Loop do Piloto Automático clássico (somente quando Auto-Arena NÃO está no comando)
  useEffect(() => {
    if (!autoPilotEnabled || autoArenaEnabled || !isConnected || isPlacingOrder) return;
    if (!sessionGate.allowed || !executionPlan.ready) return;

    const timer = setTimeout(() => {
      void dispatchOrder('auto');
    }, 900);
    return () => clearTimeout(timer);
  }, [
    autoPilotEnabled,
    autoArenaEnabled,
    isConnected,
    isPlacingOrder,
    sessionGate.allowed,
    executionPlan.ready,
    executionPlan.direction,
    executionPlan.confidence,
    dispatchOrder,
  ]);

  // Motor de Auto-Scalp em tempo real (PUSH-FIRST via liveContractSnapshots — elimina polling storm no WebSocket!)
  const handleManualScalpSell = useCallback(
    async (contractId: number, reasonLabel = 'Scalp manual acionado pelo usuário') => {
      if (sellingContractIdsRef.current.has(contractId)) return;
      sellingContractIdsRef.current.add(contractId);
      setLiveContracts((prev) =>
        prev[contractId] ? { ...prev, [contractId]: { ...prev[contractId], selling: true } } : prev
      );
      try {
        const res = await sellContract(contractId);
        if (res.success) {
          persistStudyTradeRecord(contractId, (prev) =>
            prev ? { ...prev, exitReason: `Scalp: ${reasonLabel}` } : null
          );
          pushDecision('scalp', `Saída Scalp #${contractId}`, `${reasonLabel} · ${res.message}`, {
            contractId,
          });
          toast({
            title: 'Saída antecipada (Scalp)',
            description: res.message,
          });
        } else {
          toast({
            title: 'Não foi possível vender no scalp',
            description: res.message,
            variant: 'destructive',
          });
        }
      } finally {
        sellingContractIdsRef.current.delete(contractId);
        setLiveContracts((prev) =>
          prev[contractId] ? { ...prev, [contractId]: { ...prev[contractId], selling: false } } : prev
        );
      }
    },
    [sellContract, persistStudyTradeRecord, pushDecision, toast]
  );

  // Chave estável dos contratos abertos (evita recriar effect quando operationsLog muda por outros motivos)
  const pendingOpsRef = useRef(sessionStats.pendingOps);
  pendingOpsRef.current = sessionStats.pendingOps;
  const pendingIdsKey = useMemo(
    () => sessionStats.pendingOps.map((op) => op.id).join(','),
    [sessionStats.pendingOps]
  );

  // Aplica snapshot (push ou fallback) e avalia Auto-Scalp de forma determinística (sem bug de batching React 18)
  const applyContractTelemetryAndEvaluateScalp = useCallback(
    (
      op: Operation,
      snap: {
        status: 'open' | 'won' | 'lost';
        profit: number | null;
        isValidToSell?: boolean;
        bidPrice?: number | null;
        buyPrice?: number | null;
        dateExpiry?: number | null;
        contractType?: string | null;
      }
    ) => {
      const stake = snap.buyPrice && snap.buyPrice > 0 ? snap.buyPrice : op.stake || 1;
      const profit = snap.profit ?? 0;
      const profitPct = stake > 0 ? (profit / stake) * 100 : 0;
      const meta = contractMetaRef.current[op.id];
      const openedAtMs = meta?.openedAtMs ?? (Date.parse(op.timestamp) || Date.now());
      const maxHoldSeconds = meta?.maxHoldSeconds ?? scalpPolicy.maxMultiplierHoldSec;

      const existing = liveContractsRef.current[op.id];
      const peakProfitPct = Math.max(existing?.peakProfitPct ?? profitPct, profitPct);

      const candidateItem: LiveContractMonitorItem = {
        contractId: op.id,
        symbol: op.asset,
        contractType: snap.contractType || op.contractType || 'CALL',
        direction: op.direction,
        stake,
        openedAtMs,
        expirationTimeMs: snap.dateExpiry ? snap.dateExpiry * 1000 : op.expirationTime,
        maxHoldSeconds,
        isValidToSell: Boolean(snap.isValidToSell),
        bidPrice: snap.bidPrice ?? null,
        profit: snap.profit,
        profitPct,
        peakProfitPct,
        status: snap.status,
        lastCheckedAt: Date.now(),
        selling: existing?.selling,
      };

      let scalpReason = existing?.scalpReason;
      if (snap.status === 'open') {
        const decision = evaluateScalpDecision(candidateItem, scalpPolicy, Date.now());
        scalpReason = decision.message;
        if (decision.action === 'SELL' && !sellingContractIdsRef.current.has(op.id)) {
          void handleManualScalpSell(op.id, decision.message);
        }
      }

      // Atualiza MFE (pico favorável) e MAE (pior drawdown) na ficha forense apenas quando há novo extremo (>= 0.5%)
      const auditRec = studyAuditRecordsRef.current[op.id];
      if (auditRec && snap.status === 'open') {
        const nextPeak = Math.max(auditRec.peakProfitPct, peakProfitPct);
        const nextMin = Math.min(auditRec.minProfitPct, profitPct);
        if (
          nextPeak - auditRec.peakProfitPct >= 0.5 ||
          auditRec.minProfitPct - nextMin >= 0.5
        ) {
          persistStudyTradeRecord(op.id, (prev) =>
            prev
              ? {
                  ...prev,
                  peakProfitPct: Number(nextPeak.toFixed(1)),
                  minProfitPct: Number(nextMin.toFixed(1)),
                }
              : null
          );
        }
      }

      const finalItem: LiveContractMonitorItem = { ...candidateItem, scalpReason };
      setLiveContracts((prev) => ({ ...prev, [op.id]: finalItem }));
    },
    [scalpPolicy, handleManualScalpSell, persistStudyTradeRecord]
  );

  // 1) Reage instantaneamente aos pushes globais de `proposal_open_contract` (zero requisições extras!)
  useEffect(() => {
    const openOps = pendingOpsRef.current;
    if (openOps.length === 0) {
      if (Object.keys(liveContractsRef.current).length > 0) {
        setLiveContracts({});
      }
      return;
    }

    // Remove contratos já liquidados do monitor
    const openIds = new Set(openOps.map((o) => o.id));
    setLiveContracts((prev) => {
      let changed = false;
      const next: Record<number, LiveContractMonitorItem> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (openIds.has(Number(k))) next[Number(k)] = v;
        else changed = true;
      }
      return changed ? next : prev;
    });

    for (const op of openOps) {
      const pushSnap = liveContractSnapshots[op.id];
      if (pushSnap) {
        applyContractTelemetryAndEvaluateScalp(op, pushSnap);
      }
    }
  }, [pendingIdsKey, liveContractSnapshots, applyContractTelemetryAndEvaluateScalp]);

  // 2) Fallback leve (a cada 4.5s) SOMENTE para contratos que não receberam push recente
  const liveContractSnapshotsRef = useRef(liveContractSnapshots);
  liveContractSnapshotsRef.current = liveContractSnapshots;
  useEffect(() => {
    if (!isConnected || !pendingIdsKey) return;

    let cancelled = false;
    const runFallback = async () => {
      if (isFallbackPollingRef.current || cancelled) return;
      isFallbackPollingRef.current = true;
      try {
        const now = Date.now();
        for (const op of pendingOpsRef.current) {
          if (cancelled) return;
          const push = liveContractSnapshotsRef.current[op.id];
          if (push && now - push.updatedAt < 4500) continue;
          const snap = await getContractSnapshot(op.id);
          if (!snap || cancelled) continue;
          applyContractTelemetryAndEvaluateScalp(op, snap);
        }
      } finally {
        isFallbackPollingRef.current = false;
      }
    };

    const intervalId = setInterval(() => {
      void runFallback();
    }, 4500);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [isConnected, pendingIdsKey, getContractSnapshot, applyContractTelemetryAndEvaluateScalp]);

  // Toggle Auto-Arena Unificada com armamento manual obrigatório em Conta Real
  const handleToggleAutoArena = (checked: boolean) => {
    if (!checked) {
      setAutoArenaEnabled(false);
      setArenaPhase('idle');
      pushDecision('research', 'Auto-Arena pausada', 'Competição e execução unificada desarmadas.');
      return;
    }
    if (!isConnected) {
      toast({
        title: 'Conecte-se primeiro',
        description: 'A conexão WebSocket com a Deriv precisa estar ativa para iniciar a Auto-Arena.',
        variant: 'destructive',
      });
      return;
    }
    if (accountType === 'real' && !realSessionArmed) {
      setPendingRealArmMode('arena');
      setRealConfirmOpen(true);
      return;
    }
    setAutoPilotEnabled(false);
    setAutoArenaEnabled(true);
    pushDecision(
      'research',
      `Auto-Arena Unificada iniciada (${accountType === 'real' ? 'REAL' : 'DEMO'})`,
      `Competindo Motores + 12 Especialistas · Quórum ${arenaConfig.minQuorum} · Consenso ≥ ${arenaConfig.minConsensusPct}% · Auto-Scalp ${scalpPolicy.enabled ? `ON (+${scalpPolicy.takeProfitPct}%)` : 'OFF'}.`
    );
    toast({
      title: 'Auto-Arena Unificada iniciada',
      description: 'Motores e Conselho dos 12 Especialistas competindo ao vivo por direção e melhor duração de micro-contrato.',
    });
  };

  // Toggle Piloto Automático clássico com armamento manual obrigatório em Conta Real
  const handleToggleAutoPilot = (checked: boolean) => {
    if (!checked) {
      setAutoPilotEnabled(false);
      return;
    }
    if (!isConnected) {
      toast({
        title: 'Conecte-se primeiro',
        description: 'A conexão WebSocket com a Deriv precisa estar ativa.',
        variant: 'destructive',
      });
      return;
    }
    if (accountType === 'real' && !realSessionArmed) {
      setPendingRealArmMode('pilot');
      setRealConfirmOpen(true);
      return;
    }
    setAutoArenaEnabled(false);
    setAutoPilotEnabled(true);
    pushDecision(
      'research',
      `Piloto Automático armado (${accountType === 'real' ? 'REAL' : 'DEMO'})`,
      `Janela ${riskPolicy.windowMode} · Contrato ${riskPolicy.contractMode} · Auto-Scalp ${scalpPolicy.enabled ? `ON (+${scalpPolicy.takeProfitPct}%)` : 'OFF'}.`
    );
  };

  // Backtesting rápido integrado (motor HF)
  const handleRunHfBacktest = useCallback(async () => {
    if (!activeSymbol) {
      toast({ title: 'Selecione um ativo', variant: 'destructive' });
      return;
    }
    setIsHfBacktesting(true);
    setHfBacktestResults(null);
    setHfWalkForward(null);
    setHfMonteCarlo(null);
    try {
      const historicalData = (await getHistoricalData(activeSymbol, 'candles', 1200, '1m')) as CandleData[];
      setHfBacktestData(historicalData);
      if (historicalData.length < 100) {
        throw new Error('Dados históricos insuficientes para o backtest rápido.');
      }
      const results = runAllStrategiesBacktest(historicalData, hfConfig, activeSymbol, strategyParams);
      setHfBacktestResults(results);
      toast({ title: 'Backtest HF concluído!', description: `${historicalData.length} velas analisadas.` });
    } catch (e: any) {
      toast({ title: 'Erro no Backtest HF', description: e.message, variant: 'destructive' });
    } finally {
      setIsHfBacktesting(false);
    }
  }, [activeSymbol, getHistoricalData, hfConfig, strategyParams, toast]);

  const handleRunHfWalkForward = useCallback(async () => {
    if (!activeSymbol || hfBacktestData.length < 600) {
      toast({ title: 'Execute o Backtest Rápido primeiro', variant: 'destructive' });
      return;
    }
    setIsHfBacktesting(true);
    try {
      const results = runWalkForwardAnalysis(
        hfBacktestData,
        hfConfig,
        'STD_TREND_FOLLOW',
        activeSymbol,
        strategyParams
      );
      setHfWalkForward(results);
      toast({ title: 'Walk-Forward concluído!' });
    } catch (e: any) {
      toast({ title: 'Erro no Walk-Forward', description: e.message, variant: 'destructive' });
    } finally {
      setIsHfBacktesting(false);
    }
  }, [activeSymbol, hfBacktestData, hfConfig, strategyParams, toast]);

  const handleRunHfMonteCarlo = useCallback(async () => {
    if (!hfBacktestResults || hfBacktestData.length === 0) {
      toast({ title: 'Execute o Backtest Rápido primeiro', variant: 'destructive' });
      return;
    }
    const sorted = Object.entries(hfBacktestResults)
      .filter(([k]) => k !== '_optimalDurations')
      .sort(([, a], [, b]) => (b.metrics?.sharpeRatio || 0) - (a.metrics?.sharpeRatio || 0));
    const bestKey = sorted[0]?.[0];
    if (!bestKey) return;
    setIsHfBacktesting(true);
    try {
      const mc = runMonteCarloSimulation(
        hfBacktestResults[bestKey as StrategyType],
        hfBacktestData,
        1000
      );
      setHfMonteCarlo(mc);
      toast({ title: 'Monte Carlo concluído!' });
    } catch (e: any) {
      toast({ title: 'Erro no Monte Carlo', description: e.message, variant: 'destructive' });
    } finally {
      setIsHfBacktesting(false);
    }
  }, [hfBacktestResults, hfBacktestData, toast]);

  // Scanner real multi-ativos (Tab 4: Radar & Fusão)
  const handleRunOpportunityScan = useCallback(async () => {
    if (!isConnected) {
      toast({
        title: 'Conecte-se à Deriv',
        description: 'A varredura consulta contratos, velas e payouts reais ao vivo.',
        variant: 'destructive',
      });
      return;
    }
    setIsScanningRadar(true);
    const rows: RadarScanRow[] = [];
    try {
      for (const item of RADAR_WATCHLIST) {
        try {
          const [cfRes, candlesRaw] = await Promise.all([
            getContractsFor(item.symbol),
            getHistoricalData(item.symbol, 'candles', 60, '1m'),
          ]);
          const caps = parseBrokerCapabilities(item.symbol, cfRes, null);
          const candles = (candlesRaw as CandleData[]) || [];
          const micro = computeMicrostructure([], candles);
          const plan = buildExecutionPlan({
            symbol: item.symbol,
            signal: {
              direction: micro.candleSlopeBps >= 0 ? 'rise' : 'fall',
              confidence: Math.min(82, Math.round(58 + micro.kaufmanER * 35)),
            },
            micro,
            capabilities: caps,
            risk: riskPolicy,
            scalp: scalpPolicy,
          });

          let livePayoutPct: number | null = null;
          if (caps.supportsRiseFall || caps.supportsMultiplier) {
            const pParams: Record<string, any> = {
              amount: Math.max(1, riskPolicy.stakeUsd),
              basis: 'stake',
              contract_type: plan.contractType,
              currency: accountBalance.currency || 'USD',
              underlying_symbol: item.symbol,
            };
            if (plan.contractType.startsWith('MULT')) {
              pParams.multiplier = plan.multiplier || 40;
            } else {
              pParams.duration = plan.duration;
              pParams.duration_unit = plan.durationUnit;
            }
            const propRes = await getProposal(pParams);
            if (!propRes?.error && propRes?.proposal) {
              const ev = evaluateProposalEv({
                proposalResponse: propRes,
                stake: Math.max(1, riskPolicy.stakeUsd),
                estimatedWinProb: plan.estimatedWinProb,
                contractType: plan.contractType,
              });
              livePayoutPct = ev.payoutPct;
            }
          }

          const score =
            Math.round(
              micro.kaufmanER * 45 +
                (livePayoutPct ? Math.min(35, livePayoutPct * 0.35) : 10) +
                (plan.scalpable ? 15 : 5)
            );

          rows.push({
            symbol: item.symbol,
            label: item.label,
            category: item.category,
            regime: REGIME_LABELS[micro.regime] || micro.regime,
            supportsTicks: Boolean(caps.ticksRange && caps.ticksRange.max >= 5),
            supportsTimed: Boolean(caps.secondsRange || caps.minutesRange),
            supportsMultiplier: caps.supportsMultiplier,
            bestContract: plan.contractType,
            bestHorizon: plan.horizonLabel,
            livePayoutPct,
            rsi14: micro.rsi14,
            kaufmanER: micro.kaufmanER,
            score,
          });
        } catch {
          // Ignora ativo fechado/indisponível no momento
        }
      }
      rows.sort((a, b) => b.score - a.score);
      setRadarRows(rows);
      toast({
        title: 'Varredura concluída',
        description: `${rows.length} ativos auditados com contratos e payouts ao vivo.`,
      });
    } finally {
      setIsScanningRadar(false);
    }
  }, [
    isConnected,
    getContractsFor,
    getHistoricalData,
    getProposal,
    riskPolicy,
    scalpPolicy,
    accountBalance.currency,
    toast,
  ]);

  const liveOpenList = useMemo(() => Object.values(liveContracts), [liveContracts]);
  const totalOpenUnrealized = useMemo(
    () => liveOpenList.reduce((acc, c) => acc + (c.profit ?? 0), 0),
    [liveOpenList]
  );

  const unifiedStudyRecords = useMemo(
    () => mergeOperationsWithAuditRecords(suiteOperations, studyAuditRecords, accountType),
    [suiteOperations, studyAuditRecords, accountType]
  );

  const liveSpotsByContract = useMemo(() => {
    const map: Record<number, number | null> = {};
    for (const [id, snap] of Object.entries(liveContractSnapshots)) {
      map[Number(id)] = snap.currentSpot ?? null;
    }
    return map;
  }, [liveContractSnapshots]);

  const activeSpotPrice = useMemo(
    () => (priceTicks.length > 0 ? priceTicks[priceTicks.length - 1].price : null),
    [priceTicks]
  );

  const handleClearAllStudyData = useCallback(() => {
    clearActiveContracts();
    setStudyAuditRecords({});
    setStudyEvents([]);
    processedExitEventIdsRef.current.clear();
    try {
      localStorage.removeItem(QUANT_STUDY_TRADES_STORAGE_KEY);
      localStorage.removeItem(QUANT_STUDY_EVENTS_STORAGE_KEY);
    } catch {
      // Ignora storage indisponível
    }
    toast({
      title: 'Diário de estudos limpo',
      description: 'Ordens gravadas e linha do tempo foram reiniciadas para nova sessão.',
    });
  }, [clearActiveContracts, toast]);

  // Ponte direta com a Ajuda IA Claritas (altera estado React, abas, contas, Auto-Arena e executa ordens Demo com segurança)
  const quantBridgeLatestRef = useRef({
    accountType,
    isConnected,
    activeSymbol,
    dispatchOrder,
    handleToggleAutoArena,
    handleToggleAutoPilot,
    handleManualScalpSell,
    handleRunOpportunityScan,
    handleRunHfBacktest,
    liveContracts,
    setActiveSymbol,
    setAccountType,
    setActiveTab,
    setRiskPolicy,
    setScalpPolicy,
    setArenaConfig,
    setPendingRealArmMode,
    setRealConfirmOpen,
    pushDecision,
    toast,
  });
  quantBridgeLatestRef.current = {
    accountType,
    isConnected,
    activeSymbol,
    dispatchOrder,
    handleToggleAutoArena,
    handleToggleAutoPilot,
    handleManualScalpSell,
    handleRunOpportunityScan,
    handleRunHfBacktest,
    liveContracts,
    setActiveSymbol,
    setAccountType,
    setActiveTab,
    setRiskPolicy,
    setScalpPolicy,
    setArenaConfig,
    setPendingRealArmMode,
    setRealConfirmOpen,
    pushDecision,
    toast,
  };

  useEffect(() => {
    return registerQuantCommandHandler(async (req) => {
      const ctx = quantBridgeLatestRef.current;
      const p = req.params || {};
      const changes: string[] = [];

      // Aplica ajustes de parâmetros (antes de qualquer execução)
      if (p.tab) {
        ctx.setActiveTab(p.tab);
        changes.push(`aba ${p.tab}`);
      }
      if (p.symbol) {
        ctx.setActiveSymbol(p.symbol);
        changes.push(`ativo ${p.symbol}`);
      }
      if (p.accountType && p.accountType !== ctx.accountType) {
        ctx.setAccountType(p.accountType);
        changes.push(`conta ${p.accountType.toUpperCase()}`);
      }

      const riskUpdates: Partial<QuantRiskPolicy> = {};
      if (typeof p.stakeUsd === 'number') {
        riskUpdates.stakeUsd = Math.max(0.35, p.stakeUsd);
        changes.push(`stake $${riskUpdates.stakeUsd}`);
      }
      if (typeof p.minConfidence === 'number') {
        riskUpdates.minConfidence = Math.max(50, Math.min(95, p.minConfidence));
        changes.push(`confiança ≥ ${riskUpdates.minConfidence}%`);
      }
      if (typeof p.maxDailyLossUsd === 'number') {
        riskUpdates.maxDailyLossUsd = Math.max(1, p.maxDailyLossUsd);
        changes.push(`stop diário $${riskUpdates.maxDailyLossUsd}`);
      }
      if (typeof p.dailyProfitTargetUsd === 'number') {
        riskUpdates.dailyProfitTargetUsd = Math.max(1, p.dailyProfitTargetUsd);
        changes.push(`alvo diário $${riskUpdates.dailyProfitTargetUsd}`);
      }
      if (typeof p.minEvPct === 'number') {
        riskUpdates.minEvPct = p.minEvPct;
        changes.push(`EV mín ${riskUpdates.minEvPct}%`);
      }
      if (typeof p.cooldownSeconds === 'number') {
        riskUpdates.cooldownSeconds = Math.max(5, Math.min(300, p.cooldownSeconds));
        changes.push(`cooldown ${riskUpdates.cooldownSeconds}s`);
      }
      if (p.windowMode) {
        riskUpdates.windowMode = p.windowMode;
        changes.push(`janela ${p.windowMode}`);
      }
      if (p.contractMode) {
        riskUpdates.contractMode = p.contractMode;
        changes.push(`contrato ${p.contractMode}`);
      }
      if (typeof p.preferScalpable === 'boolean') {
        riskUpdates.preferScalpable = p.preferScalpable;
        changes.push(`priorizar scalp ${p.preferScalpable ? 'ON' : 'OFF'}`);
      }
      if (Object.keys(riskUpdates).length > 0) {
        ctx.setRiskPolicy((prev) => ({ ...prev, ...riskUpdates }));
      }

      const scalpUpdates: Partial<ScalpPolicy> = {};
      if (typeof p.scalpEnabled === 'boolean') {
        scalpUpdates.enabled = p.scalpEnabled;
        changes.push(`auto-scalp ${p.scalpEnabled ? 'ON' : 'OFF'}`);
      }
      if (typeof p.takeProfitPct === 'number') {
        scalpUpdates.takeProfitPct = Math.max(5, Math.min(200, p.takeProfitPct));
        changes.push(`alvo scalp ${scalpUpdates.takeProfitPct}%`);
      }
      if (typeof p.trailingArmPct === 'number') {
        scalpUpdates.trailingArmPct = Math.max(5, Math.min(100, p.trailingArmPct));
        changes.push(`arma trailing ${scalpUpdates.trailingArmPct}%`);
      }
      if (typeof p.trailingStepPct === 'number') {
        scalpUpdates.trailingStepPct = Math.max(3, Math.min(50, p.trailingStepPct));
        changes.push(`recuo trailing ${scalpUpdates.trailingStepPct}%`);
      }
      if (typeof p.maxMultiplierHoldSec === 'number') {
        scalpUpdates.maxMultiplierHoldSec = Math.max(30, Math.min(900, p.maxMultiplierHoldSec));
        changes.push(`teto mult ${Math.round(scalpUpdates.maxMultiplierHoldSec / 60)} min`);
      }
      if (Object.keys(scalpUpdates).length > 0) {
        ctx.setScalpPolicy((prev) => ({ ...prev, ...scalpUpdates }));
      }

      const arenaUpdates: Partial<typeof DEFAULT_ARENA_CONFIG> = {};
      if (typeof p.minConsensusPct === 'number') {
        arenaUpdates.minConsensusPct = Math.max(50, Math.min(90, p.minConsensusPct));
        changes.push(`consenso ≥ ${arenaUpdates.minConsensusPct}%`);
      }
      if (typeof p.minQuorum === 'number') {
        arenaUpdates.minQuorum = Math.max(2, Math.min(5, p.minQuorum));
        changes.push(`quórum ${arenaUpdates.minQuorum}/5`);
      }
      if (typeof p.cycleIntervalSec === 'number') {
        arenaUpdates.cycleIntervalSec = Math.max(4, Math.min(30, p.cycleIntervalSec));
        changes.push(`intervalo ${arenaUpdates.cycleIntervalSec}s`);
      }
      if (typeof p.autoSwitchAsset === 'boolean') {
        arenaUpdates.autoSwitchAsset = p.autoSwitchAsset;
        changes.push(`auto-trocar ativo ${p.autoSwitchAsset ? 'ON' : 'OFF'}`);
      }
      if (Object.keys(arenaUpdates).length > 0) {
        ctx.setArenaConfig((prev) => ({ ...prev, ...arenaUpdates }));
      }

      const effectiveAccount = p.accountType || ctx.accountType;
      const summaryPrefix = changes.length > 0 ? `Ajustado (${changes.join(', ')}). ` : '';

      if (req.op === 'set_params') {
        if (changes.length > 0) {
          ctx.pushDecision('research', 'Parâmetros ajustados pela Ajuda IA', changes.join(' · '));
        }
        return {
          ok: true,
          message:
            changes.length > 0
              ? `Quant Strike Suite atualizada: ${changes.join(', ')}.`
              : 'Nenhum parâmetro alterado.',
        };
      }

      if (req.op === 'run_radar_scan') {
        if (!ctx.isConnected) {
          return { ok: false, message: 'Conecte-se à Deriv para varrer oportunidades ao vivo.' };
        }
        ctx.setActiveTab('radar');
        void ctx.handleRunOpportunityScan();
        return { ok: true, message: `${summaryPrefix}Varredura multi-ativos iniciada ao vivo na Deriv.` };
      }

      if (req.op === 'run_backtest') {
        void ctx.handleRunHfBacktest();
        return { ok: true, message: `${summaryPrefix}Backtest rápido HF iniciado para ${p.symbol || ctx.activeSymbol || 'ativo atual'}.` };
      }

      if (req.op === 'close_open_positions') {
        const ids = Object.keys(ctx.liveContracts).map(Number).filter(Boolean);
        if (ids.length === 0) {
          return { ok: true, message: 'Nenhuma posição aberta para encerrar no scalp agora.' };
        }
        for (const cid of ids) {
          void ctx.handleManualScalpSell(cid);
        }
        return { ok: true, message: `Solicitada saída imediata no scalp para ${ids.length} posição(ões).` };
      }

      if (req.op === 'stop_auto_arena') {
        ctx.handleToggleAutoArena(false);
        return { ok: true, message: `${summaryPrefix}Auto-Arena pausada.` };
      }

      if (req.op === 'stop_autopilot') {
        ctx.handleToggleAutoPilot(false);
        return { ok: true, message: `${summaryPrefix}Piloto Automático pausado.` };
      }

      if (req.op === 'start_auto_arena') {
        if (!ctx.isConnected) {
          return { ok: false, message: 'Conecte sua conta Deriv primeiro para iniciar a Auto-Arena.' };
        }
        ctx.setActiveTab('desk');
        if (effectiveAccount === 'real') {
          ctx.setPendingRealArmMode('arena');
          ctx.setRealConfirmOpen(true);
          return {
            ok: true,
            message: `${summaryPrefix}Por segurança em Conta REAL, abri a confirmação manual da Auto-Arena na tela.`,
          };
        }
        ctx.handleToggleAutoArena(true);
        return { ok: true, message: `${summaryPrefix}Auto-Arena Unificada iniciada em conta DEMO.` };
      }

      if (req.op === 'start_autopilot') {
        if (!ctx.isConnected) {
          return { ok: false, message: 'Conecte sua conta Deriv primeiro para iniciar o Piloto Automático.' };
        }
        ctx.setActiveTab('desk');
        if (effectiveAccount === 'real') {
          ctx.setPendingRealArmMode('pilot');
          ctx.setRealConfirmOpen(true);
          return {
            ok: true,
            message: `${summaryPrefix}Por segurança em Conta REAL, abri a confirmação manual do Piloto Automático na tela.`,
          };
        }
        ctx.handleToggleAutoPilot(true);
        return { ok: true, message: `${summaryPrefix}Piloto Automático armado em conta DEMO.` };
      }

      if (req.op === 'execute_order') {
        if (!ctx.isConnected) {
          return {
            ok: false,
            message: `${summaryPrefix}Conecte sua conta Deriv (Demo ou Real) para enviar a ordem.`,
          };
        }
        if (effectiveAccount === 'real') {
          ctx.setActiveTab('desk');
          ctx.toast({
            title: 'Confirmação manual necessária (REAL)',
            description: 'Parâmetros prontos na Quant Strike Suite. Clique em "Executar Ordem Agora (REAL)" para enviar.',
          });
          return {
            ok: true,
            message: `${summaryPrefix}Parâmetros prontos em conta REAL. Por segurança, dê o clique final em "Executar Ordem Agora (REAL)".`,
          };
        }
        ctx.setActiveTab('desk');
        // Aguarda um instante se trocou de ativo/conta antes de cotar a proposta
        if (p.symbol || p.accountType) {
          await new Promise((r) => window.setTimeout(r, 450));
        }
        const ok = await ctx.dispatchOrder('manual', {
          directionOverride:
            p.direction === 'rise' || p.direction === 'fall' ? p.direction : undefined,
          stakeOverride: typeof p.stakeUsd === 'number' ? p.stakeUsd : undefined,
        });
        return ok
          ? {
              ok: true,
              message: `${summaryPrefix}Ordem executada com sucesso em conta DEMO (${p.direction === 'rise' ? 'ALTA/CALL' : p.direction === 'fall' ? 'QUEDA/PUT' : 'direção automática'})!`,
            }
          : {
              ok: false,
              message: `${summaryPrefix}A Deriv recusou ou não foi possível enviar a ordem agora. Verifique o log de auditoria na tela.`,
            };
      }

      return { ok: false, message: 'Comando não reconhecido pela Quant Strike Suite.' };
    });
  }, []);

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-5">
      {/* Cabeçalho Executivo */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-border/70">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight font-headline text-foreground">
              Quant Strike Suite
            </h1>
            <span className="text-xs font-medium text-muted-foreground">
              Pesquisa Estatística · Forex Lab · Auto-Execução &amp; Scalp
            </span>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl">
            Unifica backtesting rigoroso, pesquisa Forex e execução adaptativa na Deriv (5–10 ticks ou 15s–15m) com saída antecipada inteligente em contas Demo e Real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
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
            className="border border-border/80 rounded-xl p-0.5 bg-muted/40"
          >
            <ToggleGroupItem
              value="demo"
              className="h-8 px-3 text-xs font-medium rounded-lg data-[state=on]:bg-card data-[state=on]:text-foreground data-[state=on]:shadow-xs"
            >
              Demo
            </ToggleGroupItem>
            <ToggleGroupItem
              value="real"
              className="h-8 px-3 text-xs font-medium rounded-lg data-[state=on]:bg-rose-600 data-[state=on]:text-white"
            >
              Real
            </ToggleGroupItem>
          </ToggleGroup>

          <div className="text-right min-w-[92px]">
            {accountBalance.loading || isConnecting ? (
              <div className="space-y-1">
                <Skeleton className="h-3 w-14 ml-auto" />
                <Skeleton className="h-5 w-20 ml-auto" />
              </div>
            ) : accountBalance.balance !== null ? (
              <div>
                <p className="text-[11px] text-muted-foreground">
                  Saldo ·{' '}
                  <span
                    className={
                      accountType === 'real'
                        ? 'text-rose-600 dark:text-rose-400 font-semibold'
                        : 'text-emerald-600 dark:text-emerald-400 font-medium'
                    }
                  >
                    {accountType === 'real' ? 'REAL' : 'DEMO'}
                  </span>
                </p>
                <p className="text-base font-bold font-headline tabular-nums">
                  {new Intl.NumberFormat('en-US', {
                    style: 'currency',
                    currency: accountBalance.currency || 'USD',
                  }).format(accountBalance.balance)}
                </p>
              </div>
            ) : null}
          </div>

          <Button
            type="button"
            size="sm"
            variant={autoArenaEnabled ? 'destructive' : 'default'}
            className={cn(
              'h-9 rounded-xl font-semibold gap-1.5 shadow-sm',
              !autoArenaEnabled &&
                'bg-emerald-600 hover:bg-emerald-700 text-white dark:bg-emerald-600 dark:hover:bg-emerald-500'
            )}
            disabled={!isConnected}
            onClick={() => handleToggleAutoArena(!autoArenaEnabled)}
          >
            {autoArenaEnabled ? (
              <>
                <Square className="h-3.5 w-3.5" />
                Pausar Auto-Arena
              </>
            ) : (
              <>
                <Swords className="h-3.5 w-3.5" />
                Iniciar Auto-Arena
              </>
            )}
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-9 rounded-xl"
            onClick={() =>
              openAjudaIa({
                prefill:
                  'Explique como funciona a Auto-Arena Unificada da Quant Strike Suite, como os 5 motores competem por consenso e como ajustar quórum, EV mínimo e Auto-Scalp com segurança.',
              })
            }
          >
            <Sparkles className="h-3.5 w-3.5 mr-1.5 text-primary" />
            Ajuda IA
          </Button>
        </div>
      </header>

      {/* Faixa de KPIs Executivos (4 células) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 border border-border/80 rounded-2xl bg-card shadow-sm divide-y lg:divide-y-0 lg:divide-x divide-border/70 overflow-hidden">
        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Regime &amp; Consenso Ao Vivo</p>
          <p className="text-base sm:text-lg font-semibold font-headline flex items-center gap-1.5">
            {(arenaRound?.direction || executionPlan.direction) === 'rise' ? (
              <ArrowUpRight className="h-4 w-4 text-emerald-500 shrink-0" />
            ) : (
              <ArrowDownRight className="h-4 w-4 text-rose-500 shrink-0" />
            )}
            <span className="truncate">{REGIME_LABELS[microstructure.regime]}</span>
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {arenaRound
              ? `Consenso ${arenaRound.consensusPct}% (${arenaRound.quorumCount}/${arenaRound.independentGroupTotal} grupos) · ER ${microstructure.kaufmanER.toFixed(2)}`
              : `Confiança ${executionPlan.confidence.toFixed(0)}% · EV ${executionPlan.evLabel} · ER ${microstructure.kaufmanER.toFixed(2)}`}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Contrato &amp; Duração (Auto)</p>
          <p className="text-base sm:text-lg font-semibold font-headline tabular-nums truncate">
            {(arenaRound?.executionPlan ?? executionPlan).contractType} ·{' '}
            {(arenaRound?.executionPlan ?? executionPlan).horizonLabel}
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {(arenaRound?.executionPlan ?? executionPlan).scalpable
              ? 'Scalp antecipado ativo'
              : 'Minicontrato rápido (ticks)'}
            {liveQuoteInfo
              ? ` · Payout ${liveQuoteInfo.payoutPct.toFixed(0)}% · ${liveQuoteInfo.evPct !== null ? `EV ${liveQuoteInfo.evPct >= 0 ? '+' : ''}${liveQuoteInfo.evPct.toFixed(1)}%` : 'EV não calibrado'}`
              : ` · ${(arenaRound?.executionPlan ?? executionPlan).evLabel}`}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Resultado da Sessão (Hoje)</p>
          <p
            className={cn(
              'text-base sm:text-lg font-semibold font-headline tabular-nums',
              sessionStats.netPnl > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : sessionStats.netPnl < 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-foreground'
            )}
          >
            {formatUsd(sessionStats.netPnl, true)}
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {sessionStats.totalToday} ordens · Acerto {sessionStats.winRate.toFixed(0)}% · Limite -$
            {riskPolicy.maxDailyLossUsd}
          </p>
        </div>

        <div className="p-4 space-y-1">
          <p className="text-xs text-muted-foreground">Automação &amp; Auto-Scalp</p>
          <p className="text-base sm:text-lg font-semibold font-headline tabular-nums">
            {sessionStats.pendingOps.length > 0
              ? `${sessionStats.pendingOps.length} aberto · ${formatUsd(totalOpenUnrealized, true)}`
              : autoArenaEnabled
                ? 'Auto-Arena Ativa'
                : autoPilotEnabled
                  ? 'Piloto Armado'
                  : 'Em Espera'}
          </p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            Alvo +{scalpPolicy.takeProfitPct}% · Trail +{scalpPolicy.trailingArmPct}% / -{scalpPolicy.trailingStepPct}%
          </p>
        </div>
      </section>

      {/* Navegação por Abas Unificadas */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as QuantStrikeTab)}
        className="space-y-5"
      >
        <div className="overflow-x-auto pb-1">
          <TabsList className="inline-flex w-max sm:w-auto h-11 p-1 rounded-xl bg-muted/60 border border-border/70">
            <TabsTrigger value="desk" className="rounded-lg px-3.5 text-xs sm:text-sm gap-1.5">
              <Zap className="h-3.5 w-3.5" />
              Desk &amp; Auto-Execução
            </TabsTrigger>
            <TabsTrigger value="backtest" className="rounded-lg px-3.5 text-xs sm:text-sm gap-1.5">
              <FlaskConical className="h-3.5 w-3.5" />
              Pesquisa &amp; Backtesting
            </TabsTrigger>
            <TabsTrigger value="forex" className="rounded-lg px-3.5 text-xs sm:text-sm gap-1.5">
              <Globe className="h-3.5 w-3.5" />
              Forex Lab
            </TabsTrigger>
            <TabsTrigger value="radar" className="rounded-lg px-3.5 text-xs sm:text-sm gap-1.5">
              <Radar className="h-3.5 w-3.5" />
              Radar &amp; Fusão de Suítes
            </TabsTrigger>
          </TabsList>
        </div>

        {/* ================================================================= */}
        {/* ABA 1: DESK & AUTO-EXECUÇÃO (HF STRIKE + AUTO-SCALP + DEMO/REAL) */}
        {/* ================================================================= */}
        <TabsContent value="desk" className="space-y-5 mt-0">
          {promotedEdge && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border border-primary/30 bg-primary/5 px-4 py-3">
              <div className="space-y-0.5 text-xs">
                <p className="font-semibold text-foreground flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                  Pesquisa promovida ativa: {promotedEdge.displayLabel} · {promotedEdge.ruleLabel}
                </p>
                <p className="text-muted-foreground tabular-nums">
                  Origem: {promotedEdge.source.toUpperCase()} · WinRate {(promotedEdge.winRate * 100).toFixed(1)}% ·
                  Payout {promotedEdge.measuredPayoutPct.toFixed(0)}% · EV {promotedEdge.evPct >= 0 ? '+' : ''}
                  {promotedEdge.evPct.toFixed(1)}% · Horizonte {promotedEdge.recommendedMinutes}m
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="self-start sm:self-center h-8 px-2.5 text-xs"
                onClick={() => setPromotedEdge(null)}
              >
                <X className="h-3.5 w-3.5 mr-1" />
                Desvincular
              </Button>
            </div>
          )}

          {accountType === 'real' && (
            <div className="flex items-start gap-3 rounded-2xl border border-rose-500/35 bg-rose-500/5 px-4 py-3 text-xs">
              <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <p className="font-semibold text-rose-700 dark:text-rose-400">
                  Conta REAL selecionada — ordens usam saldo real na Deriv
                </p>
                <p className="text-muted-foreground">
                  Travas ativas: Stop-Loss diário de {formatUsd(riskPolicy.maxDailyLossUsd)}, limite de{' '}
                  {riskPolicy.maxConsecutiveLosses} perdas seguidas e checagem obrigatória de EV &ge;{' '}
                  {riskPolicy.minEvPct}% antes de qualquer disparo automático.
                </p>
              </div>
            </div>
          )}

          {/* PAINEL UNIFICADO: AUTO-ARENA DE CONSENSO & COMPETIÇÃO ENTRE OS 5 MOTORES */}
          <Card
            className={cn(
              'rounded-2xl bg-card shadow-sm transition-colors',
              autoArenaEnabled
                ? 'border-emerald-500/50 ring-1 ring-emerald-500/20'
                : 'border-border/80'
            )}
          >
            <CardHeader className="pb-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1">
                  <CardTitle className="text-base sm:text-lg font-headline flex flex-wrap items-center gap-2">
                    <Swords className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    Auto-Arena Unificada · Motores &amp; Conselho dos 12 Especialistas
                    {specialistEvaluation.consensusHorizon.recommendedHorizonId && (
                      <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Micro-contrato: {specialistEvaluation.consensusHorizon.recommendedHorizonId}
                      </span>
                    )}
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Unifica os 12 Especialistas de micro-contratos (5t–10t e 15s–600s) com HF Strike, Microestrutura, Backtest OOS, Radar Forex e Porteiro de Preço Deriv — selecionando direção, duração ótima por payout e Auto-Scalp. {EXPECTED_COST_DISCLAIMER}: -$
                    {computeExpectedOrderCost(
                      riskPolicy.stakeUsd,
                      liveQuoteInfo?.payoutPct ? liveQuoteInfo.payoutPct / 100 : DEFAULT_BINARY_PAYOUT_RATIO
                    ).toFixed(3)}
                    /ordem.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-9 rounded-xl text-xs"
                    disabled={!isConnected || arenaCycleInFlightRef.current}
                    onClick={() => void runArenaCycle(false)}
                  >
                    <RefreshCw
                      className={cn(
                        'h-3.5 w-3.5 mr-1.5',
                        arenaPhase !== 'idle' &&
                          arenaPhase !== 'waiting_consensus' &&
                          arenaPhase !== 'monitoring_scalp' &&
                          'animate-spin'
                      )}
                    />
                    Competir Agora
                  </Button>

                  <Button
                    type="button"
                    size="sm"
                    variant={autoArenaEnabled ? 'destructive' : 'default'}
                    className={cn(
                      'h-9 rounded-xl text-xs font-semibold gap-1.5',
                      !autoArenaEnabled &&
                        'bg-emerald-600 hover:bg-emerald-700 text-white dark:bg-emerald-600 dark:hover:bg-emerald-500'
                    )}
                    disabled={!isConnected}
                    onClick={() => handleToggleAutoArena(!autoArenaEnabled)}
                  >
                    {autoArenaEnabled ? (
                      <>
                        <Square className="h-3.5 w-3.5" />
                        Pausar Auto-Arena
                      </>
                    ) : (
                      <>
                        <Swords className="h-3.5 w-3.5" />
                        Automação Total ({accountType === 'real' ? 'REAL' : 'DEMO'})
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="space-y-4">
              {/* Barra de Estado & Consenso da Rodada */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-3 rounded-xl border border-border/75 bg-muted/20 p-3.5">
                <div className="md:col-span-5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground font-medium">
                      Fase: <strong className="text-foreground">{ARENA_PHASE_LABELS[arenaPhase]}</strong>
                    </span>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      Rodada #{arenaRoundCount}
                      {arenaRound ? ` · ${arenaRound.timestamp}` : ''}
                    </span>
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-muted-foreground">
                        Consenso Ponderado (Quórum {arenaRound?.quorumCount ?? 0}/{arenaConfig.minQuorum})
                      </span>
                      <span
                        className={cn(
                          'font-bold',
                          (arenaRound?.consensusPct ?? 0) >= arenaConfig.minConsensusPct
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-foreground'
                        )}
                      >
                        {arenaRound?.consensusPct ?? 0}% / mín {arenaConfig.minConsensusPct}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                      <div
                        className={cn(
                          'h-full transition-all duration-300',
                          arenaRound?.verdict === 'EXECUTE'
                            ? 'bg-emerald-500'
                            : arenaRound?.verdict === 'VETO'
                              ? 'bg-rose-500'
                              : 'bg-primary/70'
                        )}
                        style={{ width: `${Math.min(100, arenaRound?.consensusPct ?? 0)}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="md:col-span-4 flex flex-col justify-center space-y-1 text-xs border-t md:border-t-0 md:border-l border-border/60 pt-2.5 md:pt-0 md:pl-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">Veredito</span>
                    <span
                      className={cn(
                        'font-bold tabular-nums',
                        arenaRound?.verdict === 'EXECUTE'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : arenaRound?.verdict === 'VETO'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                      )}
                    >
                      {arenaRound?.verdict === 'EXECUTE'
                        ? `EXECUTAR ${arenaRound.direction === 'rise' ? 'ALTA' : 'QUEDA'}`
                        : arenaRound?.verdict === 'VETO'
                          ? 'VETADO'
                          : 'AGUARDANDO CONSENSO'}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    {arenaRound?.verdictReason ||
                      'Clique em Competir Agora ou Iniciar Auto-Arena para unificar e disputar todos os motores ao vivo.'}
                  </p>
                </div>

                <div className="md:col-span-3 flex flex-col justify-center space-y-1 text-xs border-t md:border-t-0 md:border-l border-border/60 pt-2.5 md:pt-0 md:pl-3.5">
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Trophy className="h-3.5 w-3.5 text-amber-500 shrink-0" />
                    <span className="truncate font-medium text-foreground">
                      {arenaRound?.championStrategyLabel || 'Sem campeã ainda'}
                    </span>
                  </div>
                  {arenaRound?.recommendedAsset ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground truncate">
                        Radar #1: <strong>{arenaRound.recommendedAsset.label}</strong> ({arenaRound.recommendedAsset.score})
                      </span>
                      {arenaRound.recommendedAsset.symbol !== activeSymbol && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-[11px] text-primary"
                          onClick={() => setActiveSymbol(arenaRound.recommendedAsset!.symbol)}
                        >
                          Trocar
                        </Button>
                      )}
                    </div>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">
                      Radar multi-ativos pronto para varredura.
                    </span>
                  )}
                </div>
              </div>

              {/* Placar Competitivo dos 5 Motores */}
              {arenaRound && (
                <div className="overflow-x-auto rounded-xl border border-border/70">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/70 bg-muted/30 text-left text-[11px] text-muted-foreground">
                        <th className="py-2 px-3 font-medium">Motor Competidor</th>
                        <th className="py-2 px-2.5 font-medium">Voto</th>
                        <th className="py-2 px-2.5 font-medium text-right">Score</th>
                        <th className="py-2 px-2.5 font-medium text-right">Peso</th>
                        <th className="py-2 px-3 font-medium">Diagnóstico em Tempo Real</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {arenaRound.votes.map((v) => {
                        const perf = arenaPerformance[v.id];
                        const totalCalls = (perf?.wins ?? 0) + (perf?.losses ?? 0);
                        return (
                          <tr
                            key={v.id}
                            className={cn(
                              'hover:bg-muted/20',
                              arenaRound.winningEngine === v.id && 'bg-emerald-500/[0.04]'
                            )}
                          >
                            <td className="py-2 px-3 font-medium text-foreground whitespace-nowrap">
                              {v.shortName}
                              {arenaRound.winningEngine === v.id && (
                                <span className="ml-1.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  LÍDER
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2.5 font-semibold whitespace-nowrap">
                              {v.status === 'veto' ? (
                                <span className="text-rose-600 dark:text-rose-400">VETO</span>
                              ) : v.status === 'approved' ? (
                                <span className="text-emerald-600 dark:text-emerald-400">APROVADO</span>
                              ) : v.vote === 'rise' ? (
                                <span className="text-emerald-600 dark:text-emerald-400">ALTA</span>
                              ) : v.vote === 'fall' ? (
                                <span className="text-rose-600 dark:text-rose-400">QUEDA</span>
                              ) : (
                                <span className="text-muted-foreground font-normal">NEUTRO</span>
                              )}
                            </td>
                            <td className="py-2 px-2.5 text-right tabular-nums font-semibold">
                              {v.role === 'arbiter' ? 'Árbitro' : v.score > 0 ? `${v.score}%` : '—'}
                            </td>
                            <td className="py-2 px-2.5 text-right tabular-nums text-muted-foreground whitespace-nowrap">
                              {v.role === 'arbiter'
                                ? 'Veto/OK'
                                : `${(v.effectiveWeight * 100).toFixed(0)}%${totalCalls > 0 ? ` (${perf.wins}V/${perf.losses}D)` : ''}`}
                            </td>
                            <td className="py-2 px-3 text-[11px] text-muted-foreground min-w-[220px]">
                              {v.rationale}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Conselho dos 12 Especialistas na Arena (Voto + Duração de Micro-Contrato ao Vivo) */}
              <div className="rounded-xl border border-border/70 bg-muted/15 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-foreground">
                      Conselho dos 12 Especialistas na Arena
                    </span>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      ({specialistEvaluation.signals.filter((s) => !s.shadowOnly && s.triggered && !s.blockedByRegime).length}/12 ativos · Regime {specialistEvaluation.regime.regime})
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {specialistEvaluation.consensusHorizon.recommendedHorizonId
                      ? `Duração consensual: ${specialistEvaluation.consensusHorizon.recommendedHorizonId} (${specialistEvaluation.consensusHorizon.candidateHorizons.join(' · ')})`
                      : 'Aguardando consenso de micro-contrato'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  {SPECIALIST_DEFINITIONS.filter((d) => !d.shadowOnly).map((def) => {
                    const sig = specialistEvaluation.signals.find((s) => s.specialistId === def.id);
                    const isDisabled = enabledSpecialists[def.id] === false;
                    const activeDir = sig?.triggered && !sig.blockedByRegime && !isDisabled ? sig.direction : null;
                    return (
                      <div
                        key={def.id}
                        title={sig?.reason || def.description}
                        className={cn(
                          'rounded-lg border px-2.5 py-1.5 text-[11px] transition-colors',
                          activeDir === 'CALL'
                            ? 'border-emerald-500/50 bg-emerald-500/10'
                            : activeDir === 'PUT'
                              ? 'border-rose-500/50 bg-rose-500/10'
                              : 'border-border/60 bg-background/50',
                          isDisabled && 'opacity-45'
                        )}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-medium truncate text-foreground">{def.shortName}</span>
                          {activeDir ? (
                            <span
                              className={cn(
                                'font-mono text-[10px] font-bold shrink-0',
                                activeDir === 'CALL'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              )}
                            >
                              {activeDir} {sig?.score}
                            </span>
                          ) : (
                            <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                              {isDisabled ? 'OFF' : sig?.dataReady ? '—' : '...'}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-muted-foreground truncate">
                          {def.horizons.slice(0, 3).join('·')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Ajustes Rápidos da Competição */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1 items-end">
                <div className="space-y-1">
                  <Label htmlFor="quant-arena-consensus" className="text-[11px] text-muted-foreground">Consenso Mín (%)</Label>
                  <Input
                    id="quant-arena-consensus"
                    type="number"
                    min={50}
                    max={90}
                    value={arenaConfig.minConsensusPct}
                    onChange={(e) =>
                      setArenaConfig((p) => ({
                        ...p,
                        minConsensusPct: Math.max(50, Math.min(90, Number(e.target.value) || 62)),
                      }))
                    }
                    className="h-9 text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="quant-arena-quorum" className="text-[11px] text-muted-foreground">Quórum Mín (grupos)</Label>
                  <Input
                    id="quant-arena-quorum"
                    type="number"
                    min={1}
                    max={4}
                    value={arenaConfig.minQuorum}
                    onChange={(e) =>
                      setArenaConfig((p) => ({
                        ...p,
                        minQuorum: Math.max(1, Math.min(4, Number(e.target.value) || 2)),
                      }))
                    }
                    className="h-9 text-xs tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="quant-arena-interval" className="text-[11px] text-muted-foreground">Intervalo Rodada (s)</Label>
                  <Input
                    id="quant-arena-interval"
                    type="number"
                    min={4}
                    max={30}
                    value={arenaConfig.cycleIntervalSec}
                    onChange={(e) =>
                      setArenaConfig((p) => ({
                        ...p,
                        cycleIntervalSec: Math.max(4, Math.min(30, Number(e.target.value) || 6)),
                      }))
                    }
                    className="h-9 text-xs tabular-nums"
                  />
                </div>
                <div className="flex items-center justify-between gap-2 h-9 px-3 rounded-lg border border-border/70 bg-muted/20">
                  <Label
                    htmlFor="arena-auto-switch"
                    className="text-[11px] text-muted-foreground cursor-pointer"
                  >
                    Auto-trocar ativo
                  </Label>
                  <Switch
                    id="arena-auto-switch"
                    checked={arenaConfig.autoSwitchAsset}
                    onCheckedChange={(v) => setArenaConfig((p) => ({ ...p, autoSwitchAsset: v }))}
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* PAINEL DEDICADO DOS 12 ESPECIALISTAS, SOMBRA & CONTROLE DE SESSÃO */}
          <QuantSpecialistsPanel
            accountType={accountType}
            realSessionArmed={realSessionArmed}
            onRequestArmReal={() => {
              setPendingRealArmMode('session');
              setRealConfirmOpen(true);
            }}
            onDisarmReal={() => {
              setRealSessionArmed(false);
              setAutoArenaEnabled(false);
              setAutoPilotEnabled(false);
              pushDecision('gate', 'Sessão Real desarmada', 'Execução em Conta Real desabilitada manualmente.');
            }}
            riskPolicy={riskPolicy}
            livePayoutRatio={
              liveQuoteInfo?.payoutPct
                ? liveQuoteInfo.payoutPct / 100
                : DEFAULT_BINARY_PAYOUT_RATIO
            }
            sessionOrdersCount={sessionStats.totalToday}
            sessionNetPnl={sessionStats.netPnl}
            evaluation={specialistEvaluation}
            shadowSummaries={shadowSummaries}
            calibratorState={calibratorState}
            deviationReport={deviationReport}
            enabledSpecialists={enabledSpecialists}
            onToggleSpecialist={handleToggleSpecialist}
            regimeRouterEnabled={regimeRouterEnabled}
            onToggleRegimeRouter={setRegimeRouterEnabled}
            onResetShadowLedger={handleResetShadowLedger}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Coluna Principal (Gráfico + Monitor de Scalp + Log) */}
            <div className="lg:col-span-8 space-y-5">
              {/* Gráfico ao Vivo */}
              <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base font-headline flex items-center gap-2">
                        <Activity className="h-4 w-4 text-primary" />
                        Gráfico em Tempo Real · {activeSymbol || 'Selecione um ativo'}
                      </CardTitle>
                      <CardDescription className="text-xs tabular-nums">
                        Ticks: {microstructure.tickCount} · Velas 1m: {microstructure.candleCount} · VR(4){' '}
                        {microstructure.varianceRatio4.toFixed(2)} · ATR {microstructure.atrBps.toFixed(1)} bps ·
                        Impulso Z {microstructure.tickImpulseZ.toFixed(2)}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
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
                    indicators={fullIndicators}
                    tradeAnnotations={tradeAnnotations}
                    supplyDemandZones={(fullIndicators as any)?.supplyDemandZones}
                  />
                </CardContent>
              </Card>

              {/* Painel de Posições Abertas & Auto-Scalp em Tempo Real */}
              <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <CardTitle className="text-base font-headline flex items-center gap-2">
                        <Scissors className="h-4 w-4 text-primary" />
                        Monitor de Posições &amp; Saída Antecipada (Scalp)
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Recebe marcação `proposal_open_contract` via push em tempo real (com fallback leve) e encerra automaticamente no lucro-alvo, trailing ou proteção.
                      </CardDescription>
                    </div>
                    <div className="flex items-center gap-2">
                      <Label htmlFor="auto-scalp-switch" className="text-xs text-muted-foreground">
                        Auto-Scalp
                      </Label>
                      <Switch
                        id="auto-scalp-switch"
                        checked={scalpPolicy.enabled}
                        onCheckedChange={(v) => setScalpPolicy((p) => ({ ...p, enabled: v }))}
                      />
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {liveOpenList.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border/80 py-6 px-4 text-center text-xs text-muted-foreground">
                      Nenhuma posição aberta no momento. Contratos temporizados (15s–15m) e Multipliers aparecem aqui com saída antecipada em tempo real.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {liveOpenList.map((item) => (
                        <div
                          key={item.contractId}
                          className="rounded-xl border border-border/80 bg-muted/20 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 text-xs font-semibold">
                              <span>{item.symbol}</span>
                              <span className="text-muted-foreground">·</span>
                              <span>{item.contractType}</span>
                              <span className="text-muted-foreground">·</span>
                              <span className="tabular-nums">Stake {formatUsd(item.stake)}</span>
                              <span className="text-muted-foreground">·</span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                #{item.contractId}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {item.scalpReason || 'Acompanhando marcação a mercado...'}
                            </p>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                            <div className="text-right tabular-nums">
                              <p
                                className={cn(
                                  'text-sm font-bold',
                                  (item.profit ?? 0) >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                )}
                              >
                                {formatUsd(item.profit ?? 0, true)} ({item.profitPct >= 0 ? '+' : ''}
                                {item.profitPct.toFixed(1)}%)
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                Pico +{item.peakProfitPct.toFixed(1)}%
                                {item.bidPrice !== null ? ` · Bid $${item.bidPrice.toFixed(2)}` : ''}
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant={item.profitPct > 0 ? 'default' : 'outline'}
                              disabled={!item.isValidToSell || item.selling}
                              onClick={() => handleManualScalpSell(item.contractId)}
                              className="h-9"
                            >
                              {item.selling ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <>
                                  <Scissors className="h-3.5 w-3.5 mr-1.5" />
                                  Sair Scalp
                                </>
                              )}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Parâmetros compactos do Auto-Scalp */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-border/60">
                    <div className="space-y-1">
                      <Label htmlFor="quant-scalp-tp" className="text-[11px] text-muted-foreground">Alvo Scalp (%)</Label>
                      <Input
                        id="quant-scalp-tp"
                        type="number"
                        min={10}
                        max={200}
                        value={scalpPolicy.takeProfitPct}
                        onChange={(e) =>
                          setScalpPolicy((p) => ({
                            ...p,
                            takeProfitPct: Math.max(10, Number(e.target.value) || 38),
                          }))
                        }
                        className="h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quant-scalp-arm" className="text-[11px] text-muted-foreground">Arma Trailing (%)</Label>
                      <Input
                        id="quant-scalp-arm"
                        type="number"
                        min={5}
                        max={100}
                        value={scalpPolicy.trailingArmPct}
                        onChange={(e) =>
                          setScalpPolicy((p) => ({
                            ...p,
                            trailingArmPct: Math.max(5, Number(e.target.value) || 22),
                          }))
                        }
                        className="h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quant-scalp-step" className="text-[11px] text-muted-foreground">Recuo Trailing (%)</Label>
                      <Input
                        id="quant-scalp-step"
                        type="number"
                        min={3}
                        max={50}
                        value={scalpPolicy.trailingStepPct}
                        onChange={(e) =>
                          setScalpPolicy((p) => ({
                            ...p,
                            trailingStepPct: Math.max(3, Number(e.target.value) || 10),
                          }))
                        }
                        className="h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quant-scalp-maxhold" className="text-[11px] text-muted-foreground">Teto Mult (min ≤ 15)</Label>
                      <Input
                        id="quant-scalp-maxhold"
                        type="number"
                        min={1}
                        max={15}
                        value={Math.round(scalpPolicy.maxMultiplierHoldSec / 60)}
                        onChange={(e) => {
                          const mins = Math.max(1, Math.min(15, Number(e.target.value) || 5));
                          setScalpPolicy((p) => ({ ...p, maxMultiplierHoldSec: mins * 60 }));
                        }}
                        className="h-9 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* Diário Unificado, Monitor Visual de Ordens em Tempo Real & Relatório de Estudos */}
              <QuantUnifiedLogPanel
                records={unifiedStudyRecords}
                events={studyEvents}
                liveContracts={liveContracts}
                liveSpotsByContract={liveSpotsByContract}
                activeSymbol={activeSymbol}
                activeSpotPrice={activeSpotPrice}
                accountType={accountType}
                riskPolicy={riskPolicy}
                scalpPolicy={scalpPolicy}
                arenaConfig={arenaConfig}
                arenaPerformance={arenaPerformance}
                onManualScalpSell={handleManualScalpSell}
                onClearAll={handleClearAllStudyData}
              />

              {/* Backtesting HF Rápido + Auto-Calibrador (retrátil para manter a tela limpa) */}
              <Collapsible>
                <CollapsibleTrigger asChild>
                  <Button variant="outline" className="w-full h-10 rounded-xl" type="button">
                    <TestTube className="mr-2 h-4 w-4" />
                    Laboratório Rápido HF (Backtest 1200 velas · Walk-Forward · Monte Carlo · Auto-Calibrador)
                  </Button>
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-4 space-y-4">
                  <BacktestPanel
                    results={hfBacktestResults}
                    walkForwardResults={hfWalkForward}
                    monteCarloResult={hfMonteCarlo}
                    onRunBacktest={handleRunHfBacktest}
                    isBacktesting={isHfBacktesting}
                    onRunWalkForward={handleRunHfWalkForward}
                    onRunMonteCarlo={handleRunHfMonteCarlo}
                  />
                  <HFAutoCalibrator
                    isCalibrating={isCalibrating}
                    calibrationProgress={calibrationProgress}
                    onCalibrate={triggerAutoCalibration}
                    calibrationResults={calibrationResults}
                    setCalibrationResults={setCalibrationResults}
                    lastCalibrationTime={lastCalibrationTime}
                  />
                </CollapsibleContent>
              </Collapsible>
            </div>

            {/* Coluna Lateral de Comando & Gestão de Risco */}
            <div className="lg:col-span-4 space-y-5">
              {/* Card de Comando: Piloto Automático + Strike Manual */}
              <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base font-headline flex items-center gap-2">
                      <Bot className="h-4 w-4 text-primary" />
                      Central de Execução
                    </CardTitle>
                    <div className="flex items-center gap-2">
                      <Label htmlFor="autopilot-switch" className="text-xs font-medium">
                        {autoPilotEnabled ? 'Piloto ON' : 'Piloto OFF'}
                      </Label>
                      <Switch
                        id="autopilot-switch"
                        checked={autoPilotEnabled}
                        onCheckedChange={handleToggleAutoPilot}
                      />
                    </div>
                  </div>
                  <CardDescription className="text-xs">
                    Escolhe automaticamente contrato, direção e duração (5–10 ticks ou 15s–15m) conforme regime e capacidades do ativo.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Resumo do Plano Atual */}
                  <div className="rounded-xl border border-border/80 bg-muted/25 p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Contrato sugerido</span>
                      <span className="font-semibold font-mono text-foreground">
                        {executionPlan.contractType} · {executionPlan.horizonLabel}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Direção / Confiança</span>
                      <span
                        className={cn(
                          'font-semibold tabular-nums',
                          executionPlan.direction === 'rise'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        )}
                      >
                        {executionPlan.direction === 'rise' ? 'ALTA (CALL/UP)' : 'QUEDA (PUT/DOWN)'} ·{' '}
                        {executionPlan.confidence.toFixed(0)}%
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Capacidades do ativo</span>
                      <span className="text-[11px] text-muted-foreground">
                        {[
                          effectiveCapabilities.ticksRange ? '5–10t' : null,
                          effectiveCapabilities.secondsRange || effectiveCapabilities.minutesRange
                            ? '15s–15m'
                            : null,
                          effectiveCapabilities.supportsMultiplier ? 'Mult' : null,
                          effectiveCapabilities.supportsReset ? 'Reset' : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Carregando...'}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground pt-1 border-t border-border/60 leading-relaxed">
                      {executionPlan.rationale}
                    </p>
                    <p
                      className={cn(
                        'text-[11px] font-medium',
                        executionPlan.ready && sessionGate.allowed
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      )}
                    >
                      {!sessionGate.allowed ? sessionGate.reason : executionPlan.gateReason}
                    </p>
                  </div>

                  {/* Ações de Execução */}
                  <div className="grid grid-cols-1 gap-2.5">
                    <Button
                      type="button"
                      size="lg"
                      className="w-full h-11 rounded-xl font-semibold"
                      disabled={!isConnected || isPlacingOrder || !activeSymbol}
                      onClick={() => void dispatchOrder('manual')}
                    >
                      {isPlacingOrder ? (
                        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                      ) : (
                        <Zap className="h-4 w-4 mr-2" />
                      )}
                      Executar Ordem Agora ({accountType === 'real' ? 'REAL' : 'DEMO'})
                    </Button>

                    {autoPilotEnabled ? (
                      <Button
                        type="button"
                        variant="destructive"
                        className="w-full h-10 rounded-xl"
                        onClick={() => setAutoPilotEnabled(false)}
                      >
                        <Square className="h-3.5 w-3.5 mr-2" />
                        Pausar Piloto Automático
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full h-10 rounded-xl"
                        disabled={!isConnected}
                        onClick={() => handleToggleAutoPilot(true)}
                      >
                        <Play className="h-3.5 w-3.5 mr-2" />
                        Armar Piloto Automático ({accountType === 'real' ? 'REAL' : 'DEMO'})
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>

              {/* Controles de Janela, Contrato e Risco */}
              <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
                <CardHeader className="pb-3">
                  <CardTitle className="text-base font-headline flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    Regras de Contrato &amp; Risco
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="quant-window-mode" className="text-xs">Janela de Duração Permitida</Label>
                    <select
                      id="quant-window-mode"
                      value={riskPolicy.windowMode}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({
                          ...p,
                          windowMode: e.target.value as ExecutionWindowMode,
                        }))
                      }
                      className="w-full h-10 sm:h-9 rounded-lg border border-input bg-background px-3 text-xs"
                    >
                      <option value="auto">Automático (5–10 ticks ou 15s–15m)</option>
                      <option value="ticks_5_10">Somente Minicontratos Rápidos (5–10 ticks)</option>
                      <option value="timed_15s_15m">Somente Temporizados / Scalp (15s–15m)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="quant-contract-mode" className="text-xs">Seleção de Tipo de Contrato</Label>
                    <select
                      id="quant-contract-mode"
                      value={riskPolicy.contractMode}
                      onChange={(e) =>
                        setRiskPolicy((p) => ({
                          ...p,
                          contractMode: e.target.value as ContractSelectionMode,
                        }))
                      }
                      className="w-full h-10 sm:h-9 rounded-lg border border-input bg-background px-3 text-xs"
                    >
                      <option value="auto">Automático (Rise/Fall · Multiplier · Reset)</option>
                      <option value="rise_fall">Rise / Fall (CALL / PUT)</option>
                      <option value="multiplier">Multipliers (MULTUP / MULTDOWN · Scalp)</option>
                      <option value="reset">Reset Call / Reset Put</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label htmlFor="quant-stake-usd" className="text-xs">Stake (USD)</Label>
                      <Input
                        id="quant-stake-usd"
                        type="number"
                        step="0.5"
                        min={0.35}
                        value={riskPolicy.stakeUsd}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            stakeUsd: Math.max(0.35, Number(e.target.value) || 1),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quant-min-confidence" className="text-xs">Confiança Mín (%)</Label>
                      <Input
                        id="quant-min-confidence"
                        type="number"
                        min={50}
                        max={95}
                        value={riskPolicy.minConfidence}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            minConfidence: Math.max(50, Math.min(95, Number(e.target.value) || 68)),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quant-max-daily-loss" className="text-xs">Stop Diário ($)</Label>
                      <Input
                        id="quant-max-daily-loss"
                        type="number"
                        min={1}
                        value={riskPolicy.maxDailyLossUsd}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            maxDailyLossUsd: Math.max(1, Number(e.target.value) || 15),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quant-daily-profit-target" className="text-xs">Alvo Diário ($)</Label>
                      <Input
                        id="quant-daily-profit-target"
                        type="number"
                        min={1}
                        value={riskPolicy.dailyProfitTargetUsd}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            dailyProfitTargetUsd: Math.max(1, Number(e.target.value) || 25),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quant-min-ev" className="text-xs">EV Mín Auto (%)</Label>
                      <Input
                        id="quant-min-ev"
                        type="number"
                        step="0.5"
                        value={riskPolicy.minEvPct}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            minEvPct: Number(e.target.value) || 0,
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="quant-cooldown-sec" className="text-xs">Cooldown (seg)</Label>
                      <Input
                        id="quant-cooldown-sec"
                        type="number"
                        min={5}
                        max={300}
                        value={riskPolicy.cooldownSeconds}
                        onChange={(e) =>
                          setRiskPolicy((p) => ({
                            ...p,
                            cooldownSeconds: Math.max(5, Number(e.target.value) || 20),
                          }))
                        }
                        className="h-10 sm:h-9 text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <Label htmlFor="prefer-scalpable" className="text-xs text-muted-foreground">
                      Priorizar contratos vendáveis no scalp
                    </Label>
                    <Switch
                      id="prefer-scalpable"
                      checked={riskPolicy.preferScalpable}
                      onCheckedChange={(v) => setRiskPolicy((p) => ({ ...p, preferScalpable: v }))}
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Monitor de Sinais das Estratégias HF */}
              <StrategySignalMonitor
                signals={allSignals}
                counts={strategyCounts}
                lastCalibrationTime={lastCalibrationTime}
              />
            </div>
          </div>
        </TabsContent>

        {/* ================================================================= */}
        {/* ABA 2: PESQUISA ESTATÍSTICA & BACKTESTING                         */}
        {/* ================================================================= */}
        <TabsContent value="backtest" className="mt-0">
          <BacktestingInterface onPromoteEdge={handlePromoteEdge} />
        </TabsContent>

        {/* ================================================================= */}
        {/* ABA 3: FOREX LAB                                                  */}
        {/* ================================================================= */}
        <TabsContent value="forex" className="mt-0">
          <ForexLabWorkspace onPromoteEdge={handlePromoteEdge} />
        </TabsContent>

        {/* ================================================================= */}
        {/* ABA 4: RADAR MULTI-ATIVOS & AUDITORIA DE FUSÃO DE SUÍTES          */}
        {/* ================================================================= */}
        <TabsContent value="radar" className="space-y-5 mt-0">
          <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
            <CardHeader className="pb-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-base font-headline flex items-center gap-2">
                    <Radar className="h-4 w-4 text-primary" />
                    Radar de Oportunidades Deriv (Sintéticos · Forex · Ouro · Cripto)
                  </CardTitle>
                  <CardDescription className="text-xs mt-0.5">
                    Varre contratos reais (`contracts_for`), velas 1m e payout ao vivo (`proposal`) para descobrir onde há melhor relação tendência × payout × scalp.
                  </CardDescription>
                </div>
                <Button
                  size="sm"
                  onClick={() => void handleRunOpportunityScan()}
                  disabled={isScanningRadar || !isConnected}
                  className="h-10 sm:h-9 w-full sm:w-auto"
                >
                  {isScanningRadar ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4 mr-2" />
                  )}
                  {isScanningRadar ? 'Varrendo Deriv...' : 'Varrer Oportunidades Ao Vivo'}
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {radarRows.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border/80 py-10 px-4 text-center text-xs text-muted-foreground">
                  Clique em <strong>Varrer Oportunidades Ao Vivo</strong> para inspecionar 11 ativos reais da Deriv e ranquear automaticamente os melhores contratos (5–10 ticks ou 15s–15m).
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/70 text-left text-muted-foreground">
                        <th className="py-2.5 pr-3 font-medium">Ativo</th>
                        <th className="py-2.5 px-3 font-medium">Regime</th>
                        <th className="py-2.5 px-3 font-medium">Contrato Auto</th>
                        <th className="py-2.5 px-3 font-medium text-right">Payout</th>
                        <th className="py-2.5 px-3 font-medium text-right">ER / RSI</th>
                        <th className="py-2.5 px-3 font-medium text-right">Score</th>
                        <th className="py-2.5 pl-3 font-medium text-right">Ação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {radarRows.map((r) => (
                        <tr key={r.symbol} className="hover:bg-muted/20">
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold text-foreground">{r.label}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {r.category} · {r.symbol}
                            </p>
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground">{r.regime}</td>
                          <td className="py-2.5 px-3 font-mono">
                            {r.bestContract} · {r.bestHorizon}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums">
                            {r.livePayoutPct !== null ? `${r.livePayoutPct.toFixed(1)}%` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums text-muted-foreground">
                            {r.kaufmanER.toFixed(2)} / {r.rsi14.toFixed(0)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                            {r.score}
                          </td>
                          <td className="py-2.5 pl-3 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-8 text-xs"
                              onClick={() => {
                                setActiveSymbol(r.symbol);
                                setActiveTab('desk');
                                toast({
                                  title: `${r.label} carregado no Desk`,
                                  description: `Contrato sugerido: ${r.bestContract} (${r.bestHorizon}).`,
                                });
                              }}
                            >
                              Abrir no Desk
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Mapa Transparente da Fusão e Recomendações de Próximas Unificações */}
          <Card className="rounded-2xl border-border/80 bg-card shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-base font-headline flex items-center gap-2">
                <Layers className="h-4 w-4 text-primary" />
                Auditoria de Arquitetura · Suítes Unificadas &amp; Ecossistema
              </CardTitle>
              <CardDescription className="text-xs">
                Resumo da fusão concluída e das demais suítes do aplicativo que complementam ou podem ser unificadas futuramente.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-xl border border-border/80 p-4 space-y-2">
                <p className="font-semibold text-foreground">Já unificadas nesta suíte</p>
                <ul className="space-y-1.5 text-muted-foreground">
                  <li>
                    <strong className="text-foreground">Backtesting Estatístico</strong> — Super Relatório Holm, OOS, Monte Carlo e MQL5, agora com botão <em>Promover ao Desk</em>.
                  </li>
                  <li>
                    <strong className="text-foreground">Forex Lab</strong> — Cesta USD, 190 regras, varredura de payout e coletor de assimetria conectados ao mesmo WebSocket Deriv.
                  </li>
                  <li>
                    <strong className="text-foreground">HF Strike Zone</strong> — Motor corrigido (antes não disparava ordens!), agora com execução real Demo/Real e Auto-Scalp.
                  </li>
                </ul>
              </div>

              <div className="rounded-xl border border-border/80 p-4 space-y-2.5">
                <p className="font-semibold text-foreground">Candidatas para futuras fusões (mantidas ativas)</p>
                <ul className="space-y-1.5 text-muted-foreground">
                  <li>
                    <Link href="/ai-quant-terminal-v4" className="font-medium text-primary hover:underline">
                      Crypto Lab V4
                    </Link>{' '}
                    — compartilha o mesmo motor estatístico de pesquisa (pode virar aba Cripto Lab aqui).
                  </li>
                  <li>
                    <Link href="/ai-quant-terminal-v3" className="font-medium text-primary hover:underline">
                      Quant Radar V3
                    </Link>{' '}
                    — monitoramento multi-ativo complementar ao Radar desta suíte.
                  </li>
                  <li>
                    <Link href="/apex-omni-desk-v10" className="font-medium text-primary hover:underline">
                      Apex Omni-Desk v10
                    </Link>{' '}
                    e{' '}
                    <Link href="/deriv-trader-digits" className="font-medium text-primary hover:underline">
                      Deriv Digits
                    </Link>{' '}
                    — motores especializados independentes (recomendado manter separados pela mecânica própria).
                  </li>
                </ul>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Modal de Confirmação & Armamento Manual Obrigatório para CONTA REAL */}
      <AlertDialog open={realConfirmOpen} onOpenChange={setRealConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="h-5 w-5" />
              {pendingRealArmMode === 'arena'
                ? 'Armar Auto-Arena Unificada em Conta REAL'
                : pendingRealArmMode === 'pilot'
                  ? 'Armar Piloto Automático em Conta REAL'
                  : 'Armar Sessão em Conta REAL'}
            </AlertDialogTitle>
            <AlertDialogDescription className="space-y-2 text-xs leading-relaxed">
              <p>
                Você está prestes a armar esta sessão com <strong>dinheiro real</strong> na Deriv.{' '}
                <strong>Sem vantagem estatística comprovada:</strong> cada ordem tem custo esperado negativo proporcional ao spread/payout.
              </p>
              <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1 text-foreground tabular-nums">
                <p>
                  Ativo: <strong>{activeSymbol}</strong> · Stake fixo (sem martingale):{' '}
                  <strong>{formatUsd(riskPolicy.stakeUsd)}</strong>
                </p>
                <p>
                  Perda Máxima: <strong>{formatUsd(riskPolicy.maxDailyLossUsd)}</strong> · Máx Ordens:{' '}
                  <strong>{riskPolicy.maxDailyOrders}</strong> · Término:{' '}
                  <strong>{riskPolicy.sessionEndTimeLocal} ({DEFAULT_SESSION_TIMEZONE})</strong>
                </p>
                <p>
                  Piso de Payout Real: <strong>{riskPolicy.minPayoutPct}%</strong> · Custo esperado/ordem:{' '}
                  <strong>
                    -${computeExpectedOrderCost(riskPolicy.stakeUsd, DEFAULT_BINARY_PAYOUT_RATIO).toFixed(3)}
                  </strong>
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 hover:bg-rose-700 text-white"
              onClick={() => {
                setRealSessionArmed(true);
                if (pendingRealArmMode === 'arena') {
                  setAutoPilotEnabled(false);
                  setAutoArenaEnabled(true);
                  pushDecision(
                    'research',
                    'Auto-Arena Unificada armada em CONTA REAL',
                    `Consenso ≥ ${arenaConfig.minConsensusPct}% · Quórum ${arenaConfig.minQuorum} grupos · Stake fixo ${formatUsd(riskPolicy.stakeUsd)} · Stop ${formatUsd(riskPolicy.maxDailyLossUsd)} · Piso payout ${riskPolicy.minPayoutPct}%.`
                  );
                } else if (pendingRealArmMode === 'pilot') {
                  setAutoArenaEnabled(false);
                  setAutoPilotEnabled(true);
                  pushDecision(
                    'research',
                    'Piloto Automático armado em CONTA REAL',
                    `Stake fixo ${formatUsd(riskPolicy.stakeUsd)} · Stop ${formatUsd(riskPolicy.maxDailyLossUsd)} · Piso payout ${riskPolicy.minPayoutPct}%.`
                  );
                } else {
                  pushDecision(
                    'research',
                    'Sessão em CONTA REAL armada manualmente',
                    `Stake fixo ${formatUsd(riskPolicy.stakeUsd)} · Máx ${riskPolicy.maxDailyOrders} ordens · Fim ${riskPolicy.sessionEndTimeLocal}.`
                  );
                }
              }}
            >
              Armar Sessão Real
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function QuantStrikeSuite({ initialTab = 'desk' }: { initialTab?: QuantStrikeTab }) {
  return (
    <DerivApiProviderV2>
      <QuantStrikeSuiteInner initialTab={initialTab} />
    </DerivApiProviderV2>
  );
}
