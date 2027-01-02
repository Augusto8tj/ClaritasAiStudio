// /src/components/quant-suite/QuantStrikeSuite.tsx
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Bot,
  CheckCircle2,
  Compass,
  FlaskConical,
  Globe,
  Layers,
  Loader2,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  Scissors,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Square,
  Swords,
  TestTube,
  TrendingUp,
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
  computeArenaPerformanceFromRecords,
  mergeOperationsWithAuditRecords,
  QUANT_STUDY_EVENTS_STORAGE_KEY,
  QUANT_STUDY_TRADES_STORAGE_KEY,
  type QuantAuditEvent,
  type QuantAuditEventKind,
  type QuantTradeAuditRecord,
  type QuantTradeEngineVoteSnapshot,
} from '@/features/trading/services/quant-study-report';
import {
  DEFAULT_MARTINGALE_POLICY,
  evaluateMartingaleState,
  MARTINGALE_MODE_META,
  type MartingaleMaxStepAction,
  type MartingaleMode,
  type MartingalePolicy,
  type MartingaleTargetMode,
} from '@/features/trading/services/quant-martingale-engine';
import {
  analyzeNoiseOpportunity,
  computeLadderedHorizon,
  DEFAULT_MULTI_ASSET_MONITOR_CONFIG,
  evaluateMultiContractPermission,
  MULTI_CONTRACT_SPACING_LABELS,
  NOISE_FILTER_LABELS,
  QUANT_QUICK_PRESETS,
  QUANT_RADAR_UNIVERSE,
  selectTopRankedSymbols,
  type MultiAssetMonitorConfig,
  type MultiContractSpacingMode,
  type NoiseFilterMode,
  type NoiseRadarAssetSnapshot,
  type QuantQuickPreset,
} from '@/features/trading/services/quant-noise-radar';
import {
  QuantMultiAssetRadarPanel,
  type RankedRadarTableRow,
} from '@/components/quant-suite/QuantMultiAssetRadarPanel';
import { openAjudaIa } from '@/lib/ajudaIaEvents';
import { registerQuantCommandHandler } from '@/lib/quantCommandBridge';

const QUANT_MARTINGALE_STORAGE_KEY = 'quant_strike_martingale_v1';
const QUANT_MONITOR_CONFIG_STORAGE_KEY = 'quant_strike_multi_monitor_v1';

export type QuantStrikeTab = 'desk' | 'backtest' | 'forex' | 'radar';

type RadarScanRow = RankedRadarTableRow;

const RADAR_WATCHLIST = QUANT_RADAR_UNIVERSE;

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
    watchedSymbols,
    setWatchedSymbols,
    multiAssetCandles,
    watchedTickSymbols,
    setWatchedTickSymbols,
    multiAssetTicks,
  } = useDerivApiV2();

  const [activeTab, setActiveTab] = useState<QuantStrikeTab>(initialTab);

  // Políticas de Risco, Martingale Adaptativo & Auto-Scalp
  const [riskPolicy, setRiskPolicy] = useState<QuantRiskPolicy>(DEFAULT_QUANT_RISK_POLICY);
  const [scalpPolicy, setScalpPolicy] = useState<ScalpPolicy>(DEFAULT_SCALP_POLICY);
  const [martingalePolicy, setMartingalePolicy] = useState<MartingalePolicy>(
    DEFAULT_MARTINGALE_POLICY
  );
  const [martingaleCycleAnchorMs, setMartingaleCycleAnchorMs] = useState<number>(0);
  const [streakResetAtMs, setStreakResetAtMs] = useState<number>(0);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(QUANT_MARTINGALE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setMartingalePolicy((prev) => ({ ...prev, ...parsed }));
        }
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(QUANT_MARTINGALE_STORAGE_KEY, JSON.stringify(martingalePolicy));
    } catch { /* ignore */ }
  }, [martingalePolicy]);

  // Piloto Automático, Auto-Arena Unificada & Segurança Real
  const [autoPilotEnabled, setAutoPilotEnabled] = useState(false);
  const [autoArenaEnabled, setAutoArenaEnabled] = useState(false);
  const [commandMode, setCommandMode] = useState<'manual' | 'pilot' | 'arena'>('arena');
  const [railSettingsTab, setRailSettingsTab] = useState<
    'risk' | 'multi' | 'martingale' | 'arena' | 'scalp'
  >('risk');
  const [monitorConfig, setMonitorConfig] = useState<MultiAssetMonitorConfig>(
    DEFAULT_MULTI_ASSET_MONITOR_CONFIG
  );
  const lastOrderAtBySymbolRef = useRef<Record<string, number>>({});
  const cachedCapabilitiesBySymbolRef = useRef<Record<string, BrokerContractCapabilities>>({});
  const cachedPayoutBySymbolRef = useRef<Record<string, number>>({});
  const lastSyncedWatchKeyRef = useRef<string>('');

  useEffect(() => {
    try {
      const raw = localStorage.getItem(QUANT_MONITOR_CONFIG_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          setMonitorConfig((prev) => ({ ...prev, ...parsed }));
        }
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(QUANT_MONITOR_CONFIG_STORAGE_KEY, JSON.stringify(monitorConfig));
    } catch { /* ignore */ }
  }, [monitorConfig]);

  const [workspacePanel, setWorkspacePanel] = useState<
    'journal' | 'arena' | 'specialists' | 'signals'
  >('arena');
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
          const loadedRecords = Object.values(parsed) as QuantTradeAuditRecord[];
          for (const rec of loadedRecords) {
            if (rec && (rec.status === 'won' || rec.status === 'lost')) {
              processedExitEventIdsRef.current.add(rec.contractId);
              processedSettledArenaIdsRef.current.add(rec.contractId);
            }
          }
          const reconstructed = computeArenaPerformanceFromRecords(loadedRecords);
          if (reconstructed.countedTrades > 0) {
            setArenaPerformance(reconstructed.performance);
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

    // Respeita reinício manual da contagem de perdas seguidas (sem apagar o histórico da sessão)
    const streakOps =
      streakResetAtMs > 0
        ? todaySettled.filter(
            (op) => (Date.parse(op.exitTimestamp || op.timestamp || '') || 0) >= streakResetAtMs
          )
        : todaySettled;
    const sortedStreakOps = [...streakOps].sort(
      (a, b) =>
        (Date.parse(b.exitTimestamp || b.timestamp || '') || 0) -
        (Date.parse(a.exitTimestamp || a.timestamp || '') || 0)
    );
    let consecutiveLosses = 0;
    for (const op of sortedStreakOps) {
      if (op.status === 'lost') consecutiveLosses += 1;
      else if (op.status === 'won') break;
    }

    return {
      totalToday: todaySettled.length,
      todaySettledOps: todaySettled,
      wins,
      winRate: todaySettled.length > 0 ? (wins / todaySettled.length) * 100 : 0,
      netPnl: computed.todayPnl,
      pendingOps: pending,
      consecutiveLosses,
      sessionDateKey: computed.sessionDateKey,
      timeZone: computed.timeZone,
    };
  }, [suiteOperations, streakResetAtMs]);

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

  // Estado ao vivo do Motor Martingale Adaptativo (bloqueado automaticamente em Conta Real)
  const martingaleState = useMemo(() => {
    const remainingDailyStopUsd = Math.max(
      0,
      Math.abs(riskPolicy.maxDailyLossUsd) + sessionStats.netPnl
    );
    return evaluateMartingaleState({
      settledSessionOps: sessionStats.todaySettledOps,
      baseStakeUsd: riskPolicy.stakeUsd,
      payoutRatio: liveQuoteInfo?.payoutPct
        ? liveQuoteInfo.payoutPct / 100
        : DEFAULT_BINARY_PAYOUT_RATIO,
      policy: martingalePolicy,
      accountType,
      remainingDailyStopUsd,
      cycleAnchorMs: martingaleCycleAnchorMs,
    });
  }, [
    sessionStats.todaySettledOps,
    sessionStats.netPnl,
    riskPolicy.stakeUsd,
    riskPolicy.maxDailyLossUsd,
    liveQuoteInfo?.payoutPct,
    martingalePolicy,
    accountType,
    martingaleCycleAnchorMs,
  ]);

  const effectiveNextStake = martingaleState.active
    ? martingaleState.nextStakeUsd
    : riskPolicy.stakeUsd;
  const effectiveCooldownSec = Math.max(
    1,
    Math.round(riskPolicy.cooldownSeconds * martingaleState.cooldownMultiplier)
  );
  const effectiveMinScore = Math.min(
    95,
    Math.max(riskPolicy.minScore ?? 0, riskPolicy.minConfidence ?? 0) + martingaleState.scoreBoost
  );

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
    if (
      riskPolicy.maxConsecutiveLosses > 0 &&
      sessionStats.consecutiveLosses >= riskPolicy.maxConsecutiveLosses
    ) {
      return {
        allowed: false,
        reason: `Stop por perdas seguidas atingido (${sessionStats.consecutiveLosses}/${riskPolicy.maxConsecutiveLosses}).`,
      };
    }
    if (martingaleState.active && martingaleState.cycleExhausted) {
      return {
        allowed: false,
        reason: `Teto do Martingale atingido (${martingalePolicy.maxSteps} degraus). Resete o ciclo em Ajustes Rápidos.`,
      };
    }
    if (sessionStats.pendingOps.length >= riskPolicy.maxConcurrentTrades) {
      return {
        allowed: false,
        reason: `${sessionStats.pendingOps.length}/${riskPolicy.maxConcurrentTrades} contrato(s) aberto(s).`,
      };
    }
    return { allowed: true, reason: 'Liberado para execução.' };
  }, [isConnected, activeSymbol, sessionStats, riskPolicy, martingaleState, martingalePolicy.maxSteps]);

  // Contagem de contratos abertos por ativo (para múltiplos contratos no mesmo ativo e multi-ativo)
  const openCountBySymbol = useMemo<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const op of sessionStats.pendingOps) {
      map[op.asset] = (map[op.asset] || 0) + 1;
    }
    return map;
  }, [sessionStats.pendingOps]);

  const openExposureUsd = useMemo(
    () => sessionStats.pendingOps.reduce((sum, op) => sum + (Number(op.stake) || 0), 0),
    [sessionStats.pendingOps]
  );

  // Lista de símbolos monitorados simultaneamente (fixados + Top-N pelo ranking)
  const monitoredSymbols = useMemo(() => {
    const rankedOrder =
      radarRows.length > 0
        ? radarRows.map((r) => r.symbol)
        : arenaCandidates.length > 0
          ? arenaCandidates.map((c) => c.symbol)
          : QUANT_RADAR_UNIVERSE.map((u) => u.symbol);

    return selectTopRankedSymbols({
      rankedSymbols: rankedOrder,
      pinnedSymbols: monitorConfig.pinnedSymbols,
      activeSymbol,
      topN: monitorConfig.topN,
      autoSelectTopRanked: monitorConfig.autoSelectTopRanked,
      maxLimit: 8,
    });
  }, [
    radarRows,
    arenaCandidates,
    monitorConfig.pinnedSymbols,
    monitorConfig.topN,
    monitorConfig.autoSelectTopRanked,
    activeSymbol,
  ]);

  // Mantém assinaturas simultâneas de ticks + velas 1m sincronizadas com a Deriv (sem loop)
  useEffect(() => {
    if (!isConnected || monitoredSymbols.length === 0) return;
    const key = monitoredSymbols.join(',');
    if (lastSyncedWatchKeyRef.current === key) return;
    lastSyncedWatchKeyRef.current = key;
    setWatchedTickSymbols(monitoredSymbols);
    setWatchedSymbols(monitoredSymbols);
  }, [isConnected, monitoredSymbols, setWatchedTickSymbols, setWatchedSymbols]);

  // Matriz estatística ao vivo de oportunidades no ruído para cada ativo monitorado simultaneamente
  const monitoredSnapshots = useMemo<NoiseRadarAssetSnapshot[]>(() => {
    const metaBySymbol = new Map<string, { label: string; category: string }>();
    for (const u of QUANT_RADAR_UNIVERSE) {
      metaBySymbol.set(u.symbol, { label: u.label, category: u.category });
    }
    for (const r of radarRows) {
      metaBySymbol.set(r.symbol, { label: r.label, category: r.category });
    }

    const list = monitoredSymbols.map((sym) => {
      const meta = metaBySymbol.get(sym) || { label: sym, category: 'Monitorado' };
      const ticks =
        sym === activeSymbol && priceTicks.length >= (multiAssetTicks[sym]?.length || 0)
          ? priceTicks
          : multiAssetTicks[sym] || [];
      const candles =
        sym === activeSymbol && botCandleData.length >= (multiAssetCandles[sym]?.length || 0)
          ? botCandleData
          : multiAssetCandles[sym] || [];
      const radarMatch = radarRows.find((r) => r.symbol === sym);
      const payout = radarMatch?.livePayoutPct ?? cachedPayoutBySymbolRef.current[sym] ?? null;

      return analyzeNoiseOpportunity({
        symbol: sym,
        label: meta.label,
        category: meta.category,
        ticks,
        candles,
        livePayoutPct: payout,
        filterMode: monitorConfig.noiseFilterMode,
      });
    });

    return list.sort((a, b) => b.noiseEdgeScore - a.noiseEdgeScore);
  }, [
    monitoredSymbols,
    radarRows,
    activeSymbol,
    priceTicks,
    botCandleData,
    multiAssetTicks,
    multiAssetCandles,
    monitorConfig.noiseFilterMode,
  ]);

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
            entryPrice:
              op.entryPrice !== undefined && Number(op.entryPrice) > 0
                ? Number(op.entryPrice)
                : prev.entryPrice,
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
        symbolOverride?: string;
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
        skipSameAssetCooldown?: boolean;
      }
    ): Promise<boolean> => {
      if (isPlacingOrder) return false;
      const targetSymbol = override?.symbolOverride || activeSymbol;
      if (!targetSymbol || !isConnected) {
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
      let plan = override?.directionOverride
        ? {
            ...basePlan,
            symbol: targetSymbol,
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
        : { ...basePlan, symbol: targetSymbol };

      const now = Date.now();
      const targetLastAt = lastOrderAtBySymbolRef.current[targetSymbol] || 0;
      const effectiveGlobalCooldown =
        override?.symbolOverride && override.symbolOverride !== activeSymbol
          ? Math.max(3, Math.floor(effectiveCooldownSec * 0.5))
          : effectiveCooldownSec;
      const cooldownRemainingSec = override?.skipSameAssetCooldown
        ? 0
        : Math.max(0, Math.ceil((effectiveGlobalCooldown * 1000 - (now - lastOrderAtMs)) / 1000));

      const safeStake = Math.max(
        0.35,
        Number(override?.stakeOverride ?? effectiveNextStake) || 1
      );

      // Portão Multi-Contrato (global, por ativo, exposição aberta, hedge e escalonamento)
      const currentSpotForTarget =
        targetSymbol === activeSymbol
          ? (priceTicks.length > 0 ? priceTicks[priceTicks.length - 1].price : null)
          : (multiAssetTicks[targetSymbol]?.[multiAssetTicks[targetSymbol].length - 1]?.price ?? null);

      const multiGate = evaluateMultiContractPermission({
        targetSymbol,
        direction: plan.direction,
        stakeUsd: safeStake,
        currentSpot: currentSpotForTarget,
        pendingOps: sessionStats.pendingOps,
        maxConcurrentTrades: riskPolicy.maxConcurrentTrades,
        maxContractsPerSymbol: riskPolicy.maxContractsPerSymbol ?? 1,
        maxOpenExposureUsd: riskPolicy.maxOpenExposureUsd ?? 0,
        sameAssetCooldownSec: override?.skipSameAssetCooldown
          ? 0
          : (riskPolicy.sameAssetCooldownSec ?? 8),
        lastOrderAtSymbolMs: targetLastAt,
        spacingMode: riskPolicy.multiContractSpacingMode ?? 'free',
        allowOppositeDirectionSameSymbol: Boolean(riskPolicy.allowOppositeDirectionSameSymbol),
        minPriceStepBps: riskPolicy.minPriceStepBps ?? 4,
        nowMs: now,
      });

      if (!multiGate.allowed) {
        pushDecision('gate', `Multi-Contrato vetado (${targetSymbol})`, multiGate.reason, {
          symbol: targetSymbol,
        });
        if (mode === 'manual') {
          toast({
            title: 'Limite Multi-Contrato',
            description: multiGate.reason,
            variant: 'destructive',
          });
        }
        return false;
      }

      // Escada automática de durações ao abrir contratos adicionais no MESMO ativo
      let proposalId = override?.proposalId;
      let askPrice = override?.askPrice;
      if (
        (riskPolicy.multiContractSpacingMode ?? 'free') === 'ladder_horizons' &&
        multiGate.openSymbolCount > 0 &&
        !plan.contractType.startsWith('MULT')
      ) {
        const capsForTarget =
          targetSymbol === activeSymbol
            ? effectiveCapabilities
            : cachedCapabilitiesBySymbolRef.current[targetSymbol] || null;
        const laddered = computeLadderedHorizon({
          baseDuration: plan.duration,
          baseUnit: plan.durationUnit,
          openCountOnSymbol: multiGate.openSymbolCount,
          capabilities: capsForTarget,
        });
        if (laddered.laddered) {
          plan = {
            ...plan,
            duration: laddered.duration,
            durationUnit: laddered.durationUnit,
            horizonLabel: `${laddered.horizonLabel} (Escada #${multiGate.openSymbolCount + 1})`,
          };
          // Re-cota na Deriv pois a duração foi escalonada
          proposalId = undefined;
          askPrice = undefined;
        }
      }

      const effectiveRiskForDispatch =
        martingaleState.active && martingaleState.scoreBoost > 0
          ? { ...riskPolicy, minScore: effectiveMinScore, minConfidence: effectiveMinScore }
          : riskPolicy;

      // Portão único compartilhado para `auto`, `arena` e Conta Real
      const dispatchGate = evaluateQuantDispatchGate({
        mode,
        accountType,
        plan,
        risk: effectiveRiskForDispatch,
        sessionGate,
        cooldownRemainingSec,
        realSessionArmed,
        requestedStakeUsd: safeStake,
        realGoLiveStatus,
        pilotGuardrail: pilotGuardrailStatus,
        liveQuote: proposalId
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
          symbol: targetSymbol,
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
            underlying_symbol: targetSymbol,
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
              targetSymbol,
              plan.contractType,
              plan.duration,
              plan.durationUnit,
              evCheck.payoutPct / 100
            );
            cachedPayoutBySymbolRef.current[targetSymbol] = evCheck.payoutPct;
          }

          if (targetSymbol === activeSymbol) {
            setLiveQuoteInfo({
              payoutPct: evCheck.payoutPct,
              evPct: evCheck.evPct,
              valid: evCheck.valid,
              calibrated: evCheck.calibrated,
              reason: evCheck.reason,
              checkedAt: new Date().toLocaleTimeString('pt-BR'),
            });
          }

          if (mode !== 'manual' && !evCheck.valid) {
            pushDecision('gate', `Ordem vetada (${targetSymbol})`, evCheck.reason, { symbol: targetSymbol });
            return false;
          }

          if (mode === 'manual' && (!propRes || propRes.error || !propRes.proposal)) {
            pushDecision('gate', `Cotação recusada (${targetSymbol})`, evCheck.reason, { symbol: targetSymbol });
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
          targetSymbol,
          plan.direction,
          plan.duration,
          plan.durationUnit,
          mode === 'manual' ? 'HF_Strike' : 'Piloto',
          strategyTag,
          Object.keys(extraParams).length > 0 ? extraParams : undefined
        );

        if (result.success && result.contractId) {
          const cid = result.contractId;
          const executedAt = Date.now();
          setLastOrderAtMs(executedAt);
          lastOrderAtBySymbolRef.current[targetSymbol] = executedAt;
          contractMetaRef.current[cid] = {
            maxHoldSeconds: plan.maxHoldSeconds,
            openedAtMs: executedAt,
          };
          if (override?.arenaVotes && override.arenaVotes.length > 0) {
            contractArenaVotesRef.current[cid] = {
              direction: plan.direction,
              votes: override.arenaVotes,
            };
          }

          // Registra ficha forense completa de entrada no Diário de Estudos
          const snapForTarget = monitoredSnapshots.find((s) => s.symbol === targetSymbol);
          const microNow = targetSymbol === activeSymbol ? microstructure : (snapForTarget?.micro ?? microstructure);
          persistStudyTradeRecord(cid, () => ({
            contractId: cid,
            accountType,
            symbol: targetSymbol,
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
            `${badge} ${plan.contractType} · ${targetSymbol} (${plan.horizonLabel}) #${cid}`,
            `Conta ${accountType.toUpperCase()} · Stake ${formatUsd(safeStake)} · ${evReason || plan.rationale}`,
            { symbol: targetSymbol, contractId: cid }
          );
          toast({
            title: `Ordem ${badge} enviada (${accountType === 'real' ? 'REAL' : 'DEMO'})`,
            description: `${plan.contractType} em ${targetSymbol} (${plan.horizonLabel}) · Stake ${formatUsd(safeStake)}`,
          });
          return true;
        } else {
          pushDecision(
            'gate',
            `Falha na execução (${targetSymbol})`,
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
      sessionStats.pendingOps,
      executionPlan,
      effectiveCapabilities,
      priceTicks,
      multiAssetTicks,
      monitoredSnapshots,
      lastOrderAtMs,
      riskPolicy,
      effectiveNextStake,
      effectiveCooldownSec,
      effectiveMinScore,
      martingaleState.active,
      martingaleState.scoreBoost,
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
    effectiveNextStake,
    effectiveCooldownSec,
    scalpPolicy,
    arenaConfig,
    arenaPerformance,
    arenaCandidates,
    monitoredSnapshots,
    monitorConfig,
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
    effectiveNextStake,
    effectiveCooldownSec,
    scalpPolicy,
    arenaConfig,
    arenaPerformance,
    arenaCandidates,
    monitoredSnapshots,
    monitorConfig,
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
        const safeStake = Math.max(0.35, Number(fresh.effectiveNextStake) || 1);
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
        Date.now() - latest.lastOrderAtMs >= latest.effectiveCooldownSec * 1000;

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
      } else if (
        allowAutoExecute &&
        autoArenaEnabledRef.current &&
        latest.monitorConfig.autoTradeMonitoredAssets &&
        latest.sessionGate.allowed &&
        cooldownOk &&
        !latest.isPlacingOrder
      ) {
        // Caçador Multi-Ativo de Ruído: se o ativo principal não disparou, verifica os ativos monitorados simultaneamente
        const candidateSnap = latest.monitoredSnapshots.find((s) => {
          if (s.symbol === symbol) return false;
          if (s.recommendedDirection === 'neutral') return false;
          if (s.noiseEdgeScore < latest.monitorConfig.minNoiseEdgeScore) return false;
          const mg = evaluateMultiContractPermission({
            targetSymbol: s.symbol,
            direction: s.recommendedDirection,
            stakeUsd: latest.effectiveNextStake,
            currentSpot: s.lastPrice,
            pendingOps: latest.sessionStats.pendingOps,
            maxConcurrentTrades: latest.riskPolicy.maxConcurrentTrades,
            maxContractsPerSymbol: latest.riskPolicy.maxContractsPerSymbol ?? 1,
            maxOpenExposureUsd: latest.riskPolicy.maxOpenExposureUsd ?? 0,
            sameAssetCooldownSec: latest.riskPolicy.sameAssetCooldownSec ?? 8,
            lastOrderAtSymbolMs: lastOrderAtBySymbolRef.current[s.symbol] || 0,
            spacingMode: latest.riskPolicy.multiContractSpacingMode ?? 'free',
            allowOppositeDirectionSameSymbol: Boolean(latest.riskPolicy.allowOppositeDirectionSameSymbol),
            minPriceStepBps: latest.riskPolicy.minPriceStepBps ?? 4,
          });
          return mg.allowed;
        });

        if (candidateSnap && candidateSnap.recommendedDirection !== 'neutral') {
          setArenaPhase('executing');
          let caps = cachedCapabilitiesBySymbolRef.current[candidateSnap.symbol];
          if (!caps) {
            try {
              const cfRes = await latest.getContractsFor(candidateSnap.symbol);
              caps = parseBrokerCapabilities(candidateSnap.symbol, cfRes, null);
              cachedCapabilitiesBySymbolRef.current[candidateSnap.symbol] = caps;
            } catch {
              caps = parseBrokerCapabilities(candidateSnap.symbol, null, null);
            }
          }
          const remotePlan = buildExecutionPlan({
            symbol: candidateSnap.symbol,
            signal: {
              direction: candidateSnap.recommendedDirection,
              confidence: candidateSnap.noiseEdgeScore,
              score: candidateSnap.noiseEdgeScore,
              strategyName: `Radar Ruído · ${candidateSnap.opportunityLabel}`,
              recommendedDuration: candidateSnap.recommendedDuration,
              recommendedDurationUnit: candidateSnap.recommendedDurationUnit,
            },
            micro: candidateSnap.micro,
            capabilities: caps,
            risk: latest.riskPolicy,
            scalp: latest.scalpPolicy,
          });
          const fired = await latest.dispatchOrder('arena', {
            symbolOverride: candidateSnap.symbol,
            plan: remotePlan,
            championLabel: `Radar Ruído (${candidateSnap.opportunityLabel})`,
          });
          setArenaPhase(fired ? 'monitoring_scalp' : 'waiting_consensus');
        } else {
          setArenaPhase(
            latest.sessionStats.pendingOps.length > 0 ? 'monitoring_scalp' : 'waiting_consensus'
          );
        }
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

    const cooldownRemainingMs = Math.max(
      0,
      effectiveCooldownSec * 1000 - (Date.now() - lastOrderAtMs)
    );
    const delayMs = Math.max(900, cooldownRemainingMs + 150);

    const timer = setTimeout(() => {
      void dispatchOrder('auto');
    }, delayMs);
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
    effectiveCooldownSec,
    lastOrderAtMs,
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

      // Atualiza MFE (pico favorável) e MAE (pior drawdown) na ficha forense APENAS com lucro realizável (`bidPrice` vendável).
      // Contratos de ticks / não-vendáveis retornam `profit = payout - stake` indicativo na Deriv, que NÃO é lucro realizável.
      const auditRec = studyAuditRecordsRef.current[op.id];
      const hasRealizableBid =
        snap.status === 'open' &&
        Boolean(snap.isValidToSell) &&
        snap.bidPrice !== null &&
        snap.bidPrice !== undefined &&
        Number.isFinite(snap.bidPrice) &&
        stake > 0;
      if (auditRec && hasRealizableBid) {
        const realizablePct = ((snap.bidPrice! - stake) / stake) * 100;
        const nextPeak = Math.max(auditRec.peakProfitPct, realizablePct);
        const nextMin = Math.min(auditRec.minProfitPct, realizablePct);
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
    setCommandMode('arena');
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
    setCommandMode('pilot');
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
            getHistoricalData(item.symbol, 'candles', 72, '1m'),
          ]);
          const caps = parseBrokerCapabilities(item.symbol, cfRes, null);
          cachedCapabilitiesBySymbolRef.current[item.symbol] = caps;
          const candles = (candlesRaw as CandleData[]) || [];
          const ticksForItem =
            item.symbol === activeSymbol ? priceTicks : multiAssetTicks[item.symbol] || [];

          const noiseSnap = analyzeNoiseOpportunity({
            symbol: item.symbol,
            label: item.label,
            category: item.category,
            ticks: ticksForItem,
            candles,
            filterMode: monitorConfig.noiseFilterMode,
          });
          const micro = noiseSnap.micro;
          const planDir: 'rise' | 'fall' =
            noiseSnap.recommendedDirection !== 'neutral'
              ? noiseSnap.recommendedDirection
              : micro.candleSlopeBps >= 0
                ? 'rise'
                : 'fall';

          const plan = buildExecutionPlan({
            symbol: item.symbol,
            signal: {
              direction: planDir,
              confidence: noiseSnap.noiseEdgeScore,
              score: noiseSnap.noiseEdgeScore,
              recommendedDuration: noiseSnap.recommendedDuration,
              recommendedDurationUnit: noiseSnap.recommendedDurationUnit,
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
              if (ev.payoutPct > 0) {
                cachedPayoutBySymbolRef.current[item.symbol] = ev.payoutPct;
              }
            }
          }

          const payoutBonus = livePayoutPct !== null ? Math.min(12, Math.max(-6, (livePayoutPct - 80) * 0.6)) : 0;
          const score = Math.min(
            99,
            Math.max(10, Math.round(noiseSnap.noiseEdgeScore * 0.85 + payoutBonus + (plan.scalpable ? 5 : 0)))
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
            hurstExponent: noiseSnap.hurstExponent,
            varianceRatio4: noiseSnap.varianceRatio4,
            madZ: noiseSnap.madZ,
            autocorrLag1: noiseSnap.autocorrLag1,
            opportunityLabel: noiseSnap.opportunityLabel,
            recommendedDirection: noiseSnap.recommendedDirection,
          });
        } catch {
          // Ignora ativo fechado/indisponível no momento
        }
      }
      rows.sort((a, b) => b.score - a.score);
      setRadarRows(rows);
      toast({
        title: 'Varredura estatística concluída',
        description: `${rows.length} ativos ranqueados por ruído (Hurst/VR/MAD-Z) e payout ao vivo.${monitorConfig.autoSelectTopRanked ? ` Top-${monitorConfig.topN} promovido ao monitoramento simultâneo.` : ''}`,
      });
    } finally {
      setIsScanningRadar(false);
    }
  }, [
    isConnected,
    activeSymbol,
    priceTicks,
    multiAssetTicks,
    monitorConfig.noiseFilterMode,
    monitorConfig.autoSelectTopRanked,
    monitorConfig.topN,
    getContractsFor,
    getHistoricalData,
    getProposal,
    riskPolicy,
    scalpPolicy,
    accountBalance.currency,
    toast,
  ]);

  const handleTogglePinSymbol = useCallback((sym: string) => {
    setMonitorConfig((prev) => {
      const exists = prev.pinnedSymbols.includes(sym);
      const nextPinned = exists
        ? prev.pinnedSymbols.filter((s) => s !== sym)
        : [...prev.pinnedSymbols, sym].slice(0, 8);
      return { ...prev, pinnedSymbols: nextPinned };
    });
  }, []);

  const handleApplyTopNNow = useCallback(() => {
    if (radarRows.length === 0) return;
    const topList = radarRows.slice(0, monitorConfig.topN).map((r) => r.symbol);
    setMonitorConfig((prev) => ({
      ...prev,
      autoSelectTopRanked: true,
      pinnedSymbols: [],
    }));
    lastSyncedWatchKeyRef.current = '';
    setWatchedTickSymbols(topList);
    setWatchedSymbols(topList);
    toast({
      title: `Top-${topList.length} aplicado ao monitoramento`,
      description: `Streaming simultâneo ativado para: ${topList.join(', ')}.`,
    });
  }, [radarRows, monitorConfig.topN, setWatchedTickSymbols, setWatchedSymbols, toast]);

  const handleQuickDispatchRadarAsset = useCallback(
    async (snap: NoiseRadarAssetSnapshot) => {
      if (snap.recommendedDirection === 'neutral') return;
      let caps = cachedCapabilitiesBySymbolRef.current[snap.symbol];
      if (!caps) {
        try {
          const cfRes = await getContractsFor(snap.symbol);
          caps = parseBrokerCapabilities(snap.symbol, cfRes, null);
          cachedCapabilitiesBySymbolRef.current[snap.symbol] = caps;
        } catch {
          caps = parseBrokerCapabilities(snap.symbol, null, null);
        }
      }
      const plan = buildExecutionPlan({
        symbol: snap.symbol,
        signal: {
          direction: snap.recommendedDirection,
          confidence: snap.noiseEdgeScore,
          score: snap.noiseEdgeScore,
          strategyName: `Radar Ruído · ${snap.opportunityLabel}`,
          recommendedDuration: snap.recommendedDuration,
          recommendedDurationUnit: snap.recommendedDurationUnit,
        },
        micro: snap.micro,
        capabilities: caps,
        risk: riskPolicy,
        scalp: scalpPolicy,
      });
      await dispatchOrder('manual', {
        symbolOverride: snap.symbol,
        plan,
        championLabel: `Radar Ruído (${snap.opportunityLabel})`,
      });
    },
    [getContractsFor, riskPolicy, scalpPolicy, dispatchOrder]
  );

  const handleManualLadderBatch = useCallback(
    async (count: number) => {
      if (!activeSymbol || !isConnected || isPlacingOrder) return;
      const maxHere = Math.max(1, riskPolicy.maxContractsPerSymbol ?? 1);
      const openHere = openCountBySymbol[activeSymbol] || 0;
      const remainingSlots = Math.min(
        count,
        Math.max(0, maxHere - openHere),
        Math.max(0, riskPolicy.maxConcurrentTrades - sessionStats.pendingOps.length)
      );
      if (remainingSlots <= 0) {
        toast({
          title: 'Sem vagas multi-contrato',
          description: `Já há ${openHere}/${maxHere} contrato(s) aberto(s) em ${activeSymbol}.`,
          variant: 'destructive',
        });
        return;
      }
      for (let i = 0; i < remainingSlots; i++) {
        const ok = await dispatchOrder('manual', {
          skipSameAssetCooldown: i > 0,
        });
        if (!ok) break;
        if (i < remainingSlots - 1) {
          await new Promise((r) => setTimeout(r, 350));
        }
      }
    },
    [
      activeSymbol,
      isConnected,
      isPlacingOrder,
      riskPolicy.maxContractsPerSymbol,
      riskPolicy.maxConcurrentTrades,
      openCountBySymbol,
      sessionStats.pendingOps.length,
      dispatchOrder,
      toast,
    ]
  );

  const handleApplyQuickPreset = useCallback(
    (preset: QuantQuickPreset) => {
      setRiskPolicy((prev) => ({ ...prev, ...preset.riskPatch }));
      setMonitorConfig((prev) => ({ ...prev, ...preset.monitorPatch }));
      pushDecision(
        'gate',
        `Perfil rápido aplicado: ${preset.label}`,
        preset.tagline
      );
      toast({
        title: `Perfil "${preset.label}" ativado`,
        description: preset.tagline,
      });
    },
    [pushDecision, toast]
  );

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
    setArenaPerformance(INITIAL_ARENA_PERFORMANCE);
    contractArenaVotesRef.current = {};
    processedExitEventIdsRef.current.clear();
    processedSettledArenaIdsRef.current.clear();
    try {
      localStorage.removeItem(QUANT_STUDY_TRADES_STORAGE_KEY);
      localStorage.removeItem(QUANT_STUDY_EVENTS_STORAGE_KEY);
    } catch {
      // Ignora storage indisponível
    }
    toast({
      title: 'Diário de estudos limpo',
      description: 'Ordens gravadas, placar dos motores e linha do tempo foram reiniciados para nova sessão.',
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
    setCommandMode,
    setWorkspacePanel,
    setRailSettingsTab,
    setRiskPolicy,
    setScalpPolicy,
    setArenaConfig,
    setMartingalePolicy,
    setMartingaleCycleAnchorMs,
    setStreakResetAtMs,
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
    setCommandMode,
    setWorkspacePanel,
    setRailSettingsTab,
    setRiskPolicy,
    setScalpPolicy,
    setArenaConfig,
    setMartingalePolicy,
    setMartingaleCycleAnchorMs,
    setStreakResetAtMs,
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
      if (p.commandMode) {
        ctx.setCommandMode(p.commandMode);
        changes.push(`modo ${p.commandMode}`);
      }
      if (p.workspacePanel) {
        ctx.setWorkspacePanel(p.workspacePanel);
        changes.push(`painel ${p.workspacePanel}`);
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
        const score = Math.max(50, Math.min(95, Math.round(p.minConfidence)));
        riskUpdates.minConfidence = score;
        riskUpdates.minScore = score;
        changes.push(`score mín ≥ ${score}%`);
      }
      if (typeof p.maxDailyLossUsd === 'number') {
        riskUpdates.maxDailyLossUsd = Math.max(1, p.maxDailyLossUsd);
        changes.push(`stop diário $${riskUpdates.maxDailyLossUsd}`);
      }
      if (typeof p.dailyProfitTargetUsd === 'number') {
        riskUpdates.dailyProfitTargetUsd = Math.max(1, p.dailyProfitTargetUsd);
        changes.push(`alvo diário $${riskUpdates.dailyProfitTargetUsd}`);
      }
      if (typeof p.maxConsecutiveLosses === 'number') {
        riskUpdates.maxConsecutiveLosses = Math.max(0, Math.min(20, Math.round(p.maxConsecutiveLosses)));
        changes.push(
          riskUpdates.maxConsecutiveLosses === 0
            ? 'stop perdas seguidas OFF'
            : `stop ${riskUpdates.maxConsecutiveLosses} perdas seguidas`
        );
      }
      if (typeof p.maxDailyOrders === 'number') {
        riskUpdates.maxDailyOrders = Math.max(1, Math.min(500, Math.round(p.maxDailyOrders)));
        changes.push(`máx ${riskUpdates.maxDailyOrders} ordens/dia`);
      }
      if (typeof p.minPayoutPct === 'number') {
        riskUpdates.minPayoutPct = Math.max(50, Math.min(98, Math.round(p.minPayoutPct)));
        changes.push(`piso payout ${riskUpdates.minPayoutPct}%`);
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
        arenaUpdates.minQuorum = Math.max(1, Math.min(4, Math.round(p.minQuorum)));
        changes.push(`quórum ${arenaUpdates.minQuorum}/4`);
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

      const martingaleUpdates: Partial<MartingalePolicy> = {};
      if (typeof p.martingaleEnabled === 'boolean') {
        martingaleUpdates.enabled = p.martingaleEnabled;
        changes.push(`martingale ${p.martingaleEnabled ? 'ON' : 'OFF'}`);
      }
      if (p.martingaleMode) {
        martingaleUpdates.mode = p.martingaleMode;
        changes.push(`modo martingale ${MARTINGALE_MODE_META[p.martingaleMode].shortLabel}`);
      }
      if (typeof p.martingaleMaxSteps === 'number') {
        martingaleUpdates.maxSteps = Math.max(1, Math.min(6, Math.round(p.martingaleMaxSteps)));
        changes.push(`máx ${martingaleUpdates.maxSteps} degraus`);
      }
      if (typeof p.martingaleMaxStakeUsd === 'number') {
        martingaleUpdates.maxStakeUsd = Math.max(1, Math.min(500, p.martingaleMaxStakeUsd));
        changes.push(`teto stake $${martingaleUpdates.maxStakeUsd}`);
      }
      if (p.martingaleTargetMode) {
        martingaleUpdates.targetMode = p.martingaleTargetMode;
        changes.push(
          p.martingaleTargetMode === 'recover_only' ? 'meta empatar ciclo' : 'meta recuperar+lucro'
        );
      }
      if (typeof p.martingaleScoreBoost === 'number') {
        martingaleUpdates.recoveryScoreBoostPerStep = Math.max(0, Math.min(15, Math.round(p.martingaleScoreBoost)));
        changes.push(`escudo +${martingaleUpdates.recoveryScoreBoostPerStep}pts/degrau`);
      }
      if (typeof p.martingaleCooldownMultiplier === 'number') {
        martingaleUpdates.recoveryCooldownMultiplier = Math.max(1, Math.min(3, Number(p.martingaleCooldownMultiplier.toFixed(2))));
        changes.push(`respiro ${martingaleUpdates.recoveryCooldownMultiplier}x`);
      }
      if (p.martingaleOnMaxSteps) {
        martingaleUpdates.onMaxSteps = p.martingaleOnMaxSteps;
        changes.push(
          p.martingaleOnMaxSteps === 'pause_session' ? 'ao teto pausar' : 'ao teto voltar base'
        );
      }
      if (typeof p.martingaleRespectDailyStop === 'boolean') {
        martingaleUpdates.respectDailyStopBudget = p.martingaleRespectDailyStop;
        changes.push(`teto stop diário ${p.martingaleRespectDailyStop ? 'ON' : 'OFF'}`);
      }
      if (Object.keys(martingaleUpdates).length > 0) {
        ctx.setMartingalePolicy((prev) => ({ ...prev, ...martingaleUpdates }));
        ctx.setRailSettingsTab('martingale');
      }

      if (p.resetStreak === true) {
        ctx.setStreakResetAtMs(Date.now());
        changes.push('sequência de perdas zerada');
      }
      if (p.resetMartingaleCycle === true) {
        ctx.setMartingaleCycleAnchorMs(Date.now());
        changes.push('ciclo martingale resetado para base');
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

  const activePlanPreview =
    commandMode === 'arena' && arenaRound ? arenaRound.executionPlan : executionPlan;
  const activeSpecialistsTriggeredCount = specialistEvaluation.signals.filter(
    (s) => !s.shadowOnly && s.triggered && !s.blockedByRegime
  ).length;
  const expectedCostPerOrder = computeExpectedOrderCost(
    effectiveNextStake,
    liveQuoteInfo?.payoutPct ? liveQuoteInfo.payoutPct / 100 : DEFAULT_BINARY_PAYOUT_RATIO
  );
  const settledRecordsCount = unifiedStudyRecords.filter(
    (r) => r.status === 'won' || r.status === 'lost'
  ).length;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-5 space-y-5">
      {/* Cabeçalho Responsivo em 2 Faixas — Evita qualquer sobreposição em telas médias ou com menu lateral aberto */}
      <header
        data-tip="quant-suite-header"
        className="space-y-3.5 pb-4 border-b border-border/75"
      >
        {/* Faixa 1: Identidade + Saldo + Conta + Ajuda IA */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-[26px] font-bold tracking-[-0.02em] font-headline text-foreground leading-tight">
              Quant Strike Suite
            </h1>
            <p className="text-[13px] text-foreground/75 mt-1">
              Desk Quantitativo
              <span aria-hidden="true" className="mx-1.5 text-border">·</span>
              12 Especialistas
              <span aria-hidden="true" className="mx-1.5 text-border">·</span>
              Micro-contratos 5–10t e 15s–15m
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3.5">
            <div className="text-right min-w-[96px] shrink-0">
              {accountBalance.loading || isConnecting ? (
                <div className="space-y-1.5">
                  <Skeleton className="h-3.5 w-16 ml-auto" />
                  <Skeleton className="h-5 w-24 ml-auto" />
                </div>
              ) : accountBalance.balance !== null ? (
                <div>
                  <p className="text-xs font-medium text-foreground/70 leading-none">
                    Saldo
                    <span aria-hidden="true" className="mx-1.5 text-border">·</span>
                    <span
                      className={
                        accountType === 'real'
                          ? 'text-rose-700 dark:text-rose-400 font-semibold'
                          : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                      }
                    >
                      {accountType === 'real' ? 'REAL' : 'DEMO'}
                    </span>
                  </p>
                  <p className="text-lg font-bold font-mono tabular-nums tracking-[-0.01em] text-foreground mt-1">
                    {new Intl.NumberFormat('en-US', {
                      style: 'currency',
                      currency: accountBalance.currency || 'USD',
                    }).format(accountBalance.balance)}
                  </p>
                </div>
              ) : null}
            </div>

            <ToggleGroup
              type="single"
              value={accountType}
              onValueChange={(v) => {
                if (v === 'demo' || v === 'real') setAccountType(v);
              }}
              className="shrink-0 border border-border/75 rounded-xl p-1 bg-muted/55 gap-1"
            >
              <ToggleGroupItem
                value="demo"
                className="h-8 px-3.5 text-xs font-headline font-semibold rounded-lg whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:shadow-xs"
              >
                Demo
              </ToggleGroupItem>
              <ToggleGroupItem
                value="real"
                className="h-8 px-3.5 text-xs font-headline font-semibold rounded-lg whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=on]:bg-rose-600 data-[state=on]:text-white data-[state=on]:shadow-xs"
              >
                Real
              </ToggleGroupItem>
            </ToggleGroup>

            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-10 px-3.5 rounded-xl font-headline font-semibold text-xs border-border/80 whitespace-nowrap shrink-0"
              onClick={() =>
                openAjudaIa({
                  prefill:
                    'Quais são os melhores ajustes para a Quant Strike Suite hoje (Manual, Piloto ou Auto-Arena, 12 Especialistas, Stop por Perdas Seguidas, Auto-Scalp e Martingale Adaptativo em DEMO)?',
                })
              }
            >
              <Sparkles className="h-3.5 w-3.5 mr-1.5 text-primary" />
              Ajuda IA
            </Button>
          </div>
        </div>

        {/* Faixa 2: Seletor de Ativo + Status de Conexões */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border/50">
          <AssetSelectorV2
            selectedAsset={activeSymbol || ''}
            onAssetChange={(asset) => setActiveSymbol(asset)}
            assetGroups={assetGroups}
            isAssetsLoading={isAssetsLoading}
            className="w-full sm:w-[290px] h-10 shrink-0"
          />
          <ApiStatusIndicatorV2 />
        </div>
      </header>

      {/* Faixa Executiva Compacta (4 métricas-chave com separadores sutis, zero pílulas) */}
      <section
        data-tip="quant-suite-kpis"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-border/75 rounded-xl bg-card divide-y sm:divide-y-0 lg:divide-x divide-border/65 overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 space-y-1 sm:border-r lg:border-r-0 sm:border-b lg:border-b-0 border-border/65">
          <p className="text-xs font-medium text-foreground/70">Resultado da Sessão (Hoje)</p>
          <p
            className={cn(
              'text-xl font-bold font-mono tracking-[-0.015em] tabular-nums',
              sessionStats.netPnl > 0
                ? 'text-emerald-700 dark:text-emerald-400'
                : sessionStats.netPnl < 0
                  ? 'text-rose-700 dark:text-rose-400'
                  : 'text-foreground'
            )}
          >
            {formatUsd(sessionStats.netPnl, true)}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums truncate">
            {sessionStats.totalToday} ordens · Acerto {sessionStats.winRate.toFixed(0)}% · Stop -$
            {riskPolicy.maxDailyLossUsd}
          </p>
        </div>

        <div className="px-4 sm:px-5 py-3.5 sm:py-4 space-y-1 sm:border-b lg:border-b-0 border-border/65">
          <p className="text-xs font-medium text-foreground/70">Próximo Contrato</p>
          <p className="text-lg sm:text-xl font-bold font-headline tracking-[-0.015em] tabular-nums truncate flex items-center gap-1.5">
            {activePlanPreview.direction === 'rise' ? (
              <ArrowUpRight className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <ArrowDownRight className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span className="truncate">
              {activePlanPreview.contractType} · {activePlanPreview.horizonLabel}
            </span>
          </p>
          <p className="text-xs text-muted-foreground tabular-nums truncate">
            {liveQuoteInfo ? `Payout ${liveQuoteInfo.payoutPct.toFixed(0)}% · ` : ''}
            Custo{' '}
            <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
              -${expectedCostPerOrder.toFixed(3)}/ordem
            </span>
          </p>
        </div>

        <div className="px-4 sm:px-5 py-3.5 sm:py-4 space-y-1 sm:border-r lg:border-r-0 border-border/65">
          <p className="text-xs font-medium text-foreground/70">Modo &amp; Posições</p>
          <p
            className={cn(
              'text-lg sm:text-xl font-bold font-headline tracking-[-0.015em] tabular-nums truncate',
              autoArenaEnabled || autoPilotEnabled
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-foreground'
            )}
          >
            {autoArenaEnabled
              ? 'Auto-Arena Ativa'
              : autoPilotEnabled
                ? 'Piloto Ativo'
                : 'Modo Manual'}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums truncate">
            {sessionStats.pendingOps.length > 0
              ? `${sessionStats.pendingOps.length} aberta · ${formatUsd(totalOpenUnrealized, true)}`
              : `0 abertas · Scalp ${scalpPolicy.enabled ? `ON (+${scalpPolicy.takeProfitPct}%)` : 'OFF'}`}
          </p>
        </div>

        <div className="px-4 sm:px-5 py-3.5 sm:py-4 space-y-1">
          <p className="text-xs font-medium text-foreground/70">Regime &amp; Especialistas</p>
          <p className="text-lg sm:text-xl font-bold font-headline tracking-[-0.015em] truncate">
            {REGIME_LABELS[microstructure.regime]}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums truncate">
            <span className="font-mono font-semibold text-foreground/85">
              {activeSpecialistsTriggeredCount}/12
            </span>{' '}
            ativos · ER {microstructure.kaufmanER.toFixed(2)}
            {specialistEvaluation.consensusHorizon.recommendedHorizonId
              ? ` · Micro ${specialistEvaluation.consensusHorizon.recommendedHorizonId}`
              : ''}
          </p>
        </div>
      </section>

      {/* Navegação Principal da Suíte (mesmo estilo nítido em grade responsiva) */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as QuantStrikeTab)}
        className="space-y-5"
      >
        <TabsList className="grid grid-cols-2 lg:grid-cols-4 h-auto w-full gap-1.5 p-1.5 rounded-xl bg-muted/55 border border-border/75">
          <TabsTrigger
            value="desk"
            className="min-h-[42px] rounded-lg px-3.5 py-2 text-[13px] font-headline font-semibold tracking-[-0.01em] gap-2 whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-xs"
          >
            <Zap className="h-4 w-4 shrink-0" />
            <span className="truncate">Desk Operacional</span>
          </TabsTrigger>
          <TabsTrigger
            value="backtest"
            className="min-h-[42px] rounded-lg px-3.5 py-2 text-[13px] font-headline font-semibold tracking-[-0.01em] gap-2 whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-xs"
          >
            <FlaskConical className="h-4 w-4 shrink-0" />
            <span className="truncate">Backtesting</span>
          </TabsTrigger>
          <TabsTrigger
            value="forex"
            className="min-h-[42px] rounded-lg px-3.5 py-2 text-[13px] font-headline font-semibold tracking-[-0.01em] gap-2 whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-xs"
          >
            <Globe className="h-4 w-4 shrink-0" />
            <span className="truncate">Forex Lab</span>
          </TabsTrigger>
          <TabsTrigger
            value="radar"
            className="min-h-[42px] rounded-lg px-3.5 py-2 text-[13px] font-headline font-semibold tracking-[-0.01em] gap-2 whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-xs"
          >
            <Radar className="h-4 w-4 shrink-0" />
            <span className="truncate">Radar Multi-Ativos</span>
          </TabsTrigger>
        </TabsList>

        {/* ================================================================= */}
        {/* ABA 1: DESK OPERACIONAL (COCKPIT ACIMA DA DOBRA + WORKSPACE ABAS) */}
        {/* ================================================================= */}
        <TabsContent value="desk" className="space-y-5 mt-0">
          {/* Avisos Contextuais (aparecem somente quando relevantes) */}
          {promotedEdge && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-primary/30 bg-primary/5 px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                <span className="font-semibold text-foreground">
                  Pesquisa promovida: {promotedEdge.displayLabel}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  · {promotedEdge.ruleLabel} · WinRate {(promotedEdge.winRate * 100).toFixed(1)}% · Horizonte {promotedEdge.recommendedMinutes}m
                </span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                className="self-start sm:self-center h-7 px-2 text-xs shrink-0"
                onClick={() => setPromotedEdge(null)}
              >
                <X className="h-3.5 w-3.5 mr-1" />
                Desvincular
              </Button>
            </div>
          )}

          {accountType === 'real' && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-rose-500/35 bg-rose-500/5 px-4 py-3 text-xs">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-rose-700 dark:text-rose-400">
                    Conta REAL ativa — {realSessionArmed ? 'Sessão armada manualmente' : 'Aguardando armamento manual'}
                  </p>
                  <p className="text-muted-foreground tabular-nums">
                    Stake fixo {formatUsd(riskPolicy.stakeUsd)} · Stop -{formatUsd(riskPolicy.maxDailyLossUsd)} · Máx {riskPolicy.maxDailyOrders} ordens · Término {riskPolicy.sessionEndTimeLocal} · Piso payout {riskPolicy.minPayoutPct}%
                  </p>
                </div>
              </div>
              {realSessionArmed ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 px-3 text-xs border-rose-500/40 text-rose-700 dark:text-rose-400 whitespace-nowrap shrink-0"
                  onClick={() => {
                    setRealSessionArmed(false);
                    setAutoArenaEnabled(false);
                    setAutoPilotEnabled(false);
                    pushDecision('gate', 'Sessão Real desarmada', 'Execução em Conta Real desabilitada manualmente.');
                  }}
                >
                  Desarmar Real
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="destructive"
                  className="h-8 px-3 text-xs whitespace-nowrap shrink-0"
                  onClick={() => {
                    setPendingRealArmMode('session');
                    setRealConfirmOpen(true);
                  }}
                >
                  Armar Sessão Real
                </Button>
              )}
            </div>
          )}

          {/* Faixa Compacta de Monitoramento Multi-Ativo Simultâneo no Desk */}
          {monitoredSnapshots.length > 0 && (
            <section className="rounded-xl border border-border/75 bg-card px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <Radar className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span className="font-headline font-bold text-foreground">
                    Monitor Simultâneo ({monitoredSnapshots.length} ativos · Top-{monitorConfig.topN})
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    · Contratos {sessionStats.pendingOps.length}/{riskPolicy.maxConcurrentTrades} (até {riskPolicy.maxContractsPerSymbol ?? 1}/ativo)
                    {monitorConfig.autoTradeMonitoredAssets ? ' · Auto Multi-Ativo ON' : ''}
                  </span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2.5 text-xs font-headline font-semibold text-primary"
                  onClick={() => setActiveTab('radar')}
                >
                  Abrir Radar Completo →
                </Button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2">
                {monitoredSnapshots.slice(0, 6).map((snap, idx) => {
                  const isCurrent = snap.symbol === activeSymbol;
                  const openHere = openCountBySymbol[snap.symbol] || 0;
                  const strong =
                    snap.recommendedDirection !== 'neutral' &&
                    snap.noiseEdgeScore >= monitorConfig.minNoiseEdgeScore;
                  return (
                    <button
                      key={snap.symbol}
                      type="button"
                      onClick={() => setActiveSymbol(snap.symbol)}
                      className={cn(
                        'text-left rounded-lg border px-2.5 py-1.5 transition-colors hover:bg-muted/40 min-w-0',
                        isCurrent
                          ? 'border-primary bg-primary/8'
                          : strong
                            ? 'border-emerald-500/45 bg-emerald-500/5'
                            : 'border-border/70 bg-muted/20'
                      )}
                    >
                      <div className="flex items-center justify-between gap-1 text-[11px]">
                        <span className="font-headline font-bold text-foreground truncate">
                          #{idx + 1} {snap.symbol}
                        </span>
                        <span
                          className={cn(
                            'font-mono font-bold tabular-nums shrink-0',
                            strong ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground'
                          )}
                        >
                          {snap.noiseEdgeScore}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1 mt-0.5 text-[10px] font-mono tabular-nums text-muted-foreground">
                        <span>H={snap.hurstExponent.toFixed(2)} Z={snap.madZ >= 0 ? '+' : ''}{snap.madZ.toFixed(1)}</span>
                        <span
                          className={cn(
                            'font-semibold',
                            snap.recommendedDirection === 'rise'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : snap.recommendedDirection === 'fall'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-muted-foreground'
                          )}
                        >
                          {snap.recommendedDirection === 'rise'
                            ? 'CALL'
                            : snap.recommendedDirection === 'fall'
                              ? 'PUT'
                              : '—'}
                          {openHere > 0 ? ` · ${openHere}` : ''}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* =============================================================== */}
          {/* COCKPIT PRINCIPAL (GRÁFICO + POSIÇÕES À ESQUERDA · COMANDO À DIR)*/}
          {/* =============================================================== */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* COLUNA PRINCIPAL (8 cols): Gráfico em Tempo Real + Posições Abertas */}
            <div data-tip="quant-suite-chart" className="xl:col-span-8 space-y-4 min-w-0">
              <Card className="rounded-xl border-border/75 bg-card">
                <CardHeader className="pb-3 pt-4 px-4 sm:px-5 border-b border-border/60 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle className="text-base sm:text-lg font-bold font-headline tracking-[-0.01em] flex items-center gap-2">
                      <Activity className="h-4 w-4 text-primary shrink-0" />
                      <span>{activeSymbol || 'Selecione um ativo'}</span>
                      <span className="text-xs font-medium text-foreground/65 font-sans">
                        · Gráfico ao vivo
                      </span>
                    </CardTitle>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-muted-foreground tabular-nums">
                    <span>
                      Ticks <strong className="text-foreground/90">{microstructure.tickCount}</strong>
                    </span>
                    <span aria-hidden="true" className="text-border">·</span>
                    <span>
                      1m <strong className="text-foreground/90">{microstructure.candleCount}</strong>
                    </span>
                    <span aria-hidden="true" className="text-border">·</span>
                    <span>
                      VR(4) <strong className="text-foreground/90">{microstructure.varianceRatio4.toFixed(2)}</strong>
                    </span>
                    <span aria-hidden="true" className="text-border">·</span>
                    <span>
                      ATR <strong className="text-foreground/90">{microstructure.atrBps.toFixed(1)} bps</strong>
                    </span>
                    <span aria-hidden="true" className="text-border">·</span>
                    <span>
                      Z <strong className="text-foreground/90">{microstructure.tickImpulseZ.toFixed(2)}</strong>
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="px-3 sm:px-4 pt-3 pb-4">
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
                    liveContracts={liveContracts}
                    onManualScalpSell={handleManualScalpSell}
                  />
                </CardContent>
              </Card>

              {/* Faixa Compacta de Posições Abertas & Saída Antecipada (Auto-Scalp) */}
              <section className="rounded-xl border border-border/75 bg-card">
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-border/65">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    <Scissors className="h-4 w-4 text-primary shrink-0" />
                    <span className="text-sm font-headline font-semibold text-foreground">
                      Posições Abertas ({liveOpenList.length})
                    </span>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      · Alvo +{scalpPolicy.takeProfitPct}% · Trail +{scalpPolicy.trailingArmPct}% / -{scalpPolicy.trailingStepPct}%
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <Label htmlFor="auto-scalp-switch" className="text-xs font-medium text-foreground/80 cursor-pointer">
                      Auto-Scalp
                    </Label>
                    <Switch
                      id="auto-scalp-switch"
                      checked={scalpPolicy.enabled}
                      onCheckedChange={(v) => setScalpPolicy((p) => ({ ...p, enabled: v }))}
                    />
                  </div>
                </div>

                <div className="p-4">
                  {liveOpenList.length === 0 ? (
                    <p className="text-xs text-foreground/70 text-center py-2 leading-relaxed">
                      Nenhuma ordem em andamento. Contratos temporizados (15s–15m) e Multipliers aparecem aqui com marcação ao vivo e botão de saída antecipada.
                    </p>
                  ) : (
                    <div className="divide-y divide-border/60">
                      {liveOpenList.map((item) => (
                        <div
                          key={item.contractId}
                          className="py-2.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 text-xs font-semibold">
                              <span>{item.symbol}</span>
                              <span className="text-muted-foreground">·</span>
                              <span>{item.contractType}</span>
                              <span className="text-muted-foreground">·</span>
                              <span className="tabular-nums">Stake {formatUsd(item.stake)}</span>
                              <span className="text-muted-foreground">·</span>
                              <span className="font-mono text-[11px] font-normal text-muted-foreground">
                                #{item.contractId}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {item.scalpReason || 'Acompanhando cotação em tempo real...'}
                            </p>
                          </div>

                          <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                            <div className="text-right tabular-nums">
                              <p
                                className={cn(
                                  'text-sm font-bold',
                                  (item.profit ?? 0) >= 0
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-rose-700 dark:text-rose-400'
                                )}
                              >
                                {formatUsd(item.profit ?? 0, true)} ({item.profitPct >= 0 ? '+' : ''}
                                {item.profitPct.toFixed(1)}%)
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {item.isValidToSell && item.bidPrice !== null
                                  ? `Bid $${item.bidPrice.toFixed(2)} · Pico +${item.peakProfitPct.toFixed(1)}%`
                                  : 'Aguardando liquidação'}
                              </p>
                            </div>
                            <Button
                              size="sm"
                              variant={item.profitPct > 0 ? 'default' : 'outline'}
                              disabled={!item.isValidToSell || item.selling}
                              onClick={() => handleManualScalpSell(item.contractId)}
                              className="h-9 px-3 whitespace-nowrap"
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
                </div>
              </section>
            </div>

            {/* COLUNA LATERAL DE COMANDO (4 cols, sticky no desktop): UM ÚNICO CONTROLE UNIFICADO */}
            <aside
              data-tip="quant-suite-command-center"
              className="xl:col-span-4 xl:sticky xl:top-4 space-y-4"
            >
              <Card className="rounded-xl border-border/75 bg-card overflow-hidden">
                <CardHeader className="pb-3.5 pt-4 px-4 sm:px-5 space-y-3 border-b border-border/60">
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="text-base sm:text-lg font-bold font-headline tracking-[-0.01em] flex items-center gap-2">
                      <Bot className="h-4 w-4 text-primary shrink-0" />
                      Central de Comando
                    </CardTitle>
                    <span className="text-xs font-mono font-semibold text-foreground/85 tabular-nums whitespace-nowrap">
                      {accountType === 'real' ? 'REAL' : 'DEMO'} · ${effectiveNextStake.toFixed(2)}
                      {martingaleState.active && martingaleState.step > 0
                        ? ` (${martingaleState.badgeText})`
                        : ''}
                    </span>
                  </div>

                  {/* Seletor Único de Modo (mesmo estilo em bandeja nítida) */}
                  <div
                    role="tablist"
                    aria-label="Modo de operação"
                    className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-muted/55 border border-border/75"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={commandMode === 'manual'}
                      onClick={() => setCommandMode('manual')}
                      className={cn(
                        'min-h-[38px] py-1.5 px-2 rounded-lg text-xs font-headline font-semibold tracking-[-0.01em] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                        commandMode === 'manual'
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'text-foreground/80 hover:text-foreground hover:bg-card/85'
                      )}
                    >
                      Manual
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={commandMode === 'pilot'}
                      onClick={() => setCommandMode('pilot')}
                      className={cn(
                        'min-h-[38px] py-1.5 px-2 rounded-lg text-xs font-headline font-semibold tracking-[-0.01em] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                        commandMode === 'pilot'
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'text-foreground/80 hover:text-foreground hover:bg-card/85'
                      )}
                    >
                      Piloto{autoPilotEnabled ? ' · ON' : ''}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={commandMode === 'arena'}
                      onClick={() => setCommandMode('arena')}
                      className={cn(
                        'min-h-[38px] py-1.5 px-2 rounded-lg text-xs font-headline font-semibold tracking-[-0.01em] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                        commandMode === 'arena'
                          ? 'bg-primary text-primary-foreground shadow-xs'
                          : 'text-foreground/80 hover:text-foreground hover:bg-card/85'
                      )}
                    >
                      Auto-Arena{autoArenaEnabled ? ' · ON' : ''}
                    </button>
                  </div>

                  <p className="text-xs text-foreground/75 leading-relaxed">
                    {commandMode === 'manual'
                      ? 'Você decide o momento do clique usando o contrato e a direção sugeridos abaixo.'
                      : commandMode === 'pilot'
                        ? 'Opera automaticamente no ativo atual sempre que o sinal principal atinge o score mínimo.'
                        : 'Coloca os motores + 12 Especialistas em consenso e compara até 3 durações pelo maior payout.'}
                  </p>
                </CardHeader>

                <CardContent className="px-4 sm:px-5 pt-4 pb-5 space-y-4">
                  {/* Resumo Limpo da Próxima Ordem (linhas com hairline, sem card aninhado) */}
                  <div className="divide-y divide-border/65 border-y border-border/65 text-[13px]">
                    <div className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-foreground/70 font-medium">Contrato &amp; Duração</span>
                      <span className="font-mono font-semibold text-foreground tabular-nums">
                        {activePlanPreview.contractType} · {activePlanPreview.horizonLabel}
                      </span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-foreground/70 font-medium">
                        {commandMode === 'arena' ? 'Direção & Consenso' : 'Direção & Score'}
                      </span>
                      <span
                        className={cn(
                          'font-headline font-bold tabular-nums',
                          activePlanPreview.direction === 'rise'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-rose-700 dark:text-rose-400'
                        )}
                      >
                        {activePlanPreview.direction === 'rise' ? 'ALTA (CALL)' : 'QUEDA (PUT)'} ·{' '}
                        {commandMode === 'arena' && arenaRound
                          ? `${arenaRound.consensusPct}% (${arenaRound.quorumCount}/${arenaConfig.minQuorum})`
                          : `${activePlanPreview.confidence.toFixed(0)}%`}
                      </span>
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-foreground/70 font-medium">Custo Esperado</span>
                      <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400 font-semibold">
                        -${expectedCostPerOrder.toFixed(3)}/ordem
                      </span>
                    </div>
                    {martingalePolicy.enabled && (
                      <div className="py-2.5 flex items-center justify-between gap-2">
                        <span className="text-foreground/70 font-medium">Gestão Martingale</span>
                        <span
                          className={cn(
                            'font-mono text-xs font-semibold tabular-nums text-right',
                            martingaleState.blockedByRealAccount
                              ? 'text-rose-700 dark:text-rose-400'
                              : martingaleState.step > 0
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          )}
                        >
                          {martingaleState.blockedByRealAccount
                            ? 'Bloqueado (REAL · Fixo)'
                            : `${MARTINGALE_MODE_META[martingalePolicy.mode].shortLabel} · ${martingaleState.badgeText} · $${effectiveNextStake.toFixed(2)}`}
                        </span>
                      </div>
                    )}
                    <div className="py-2.5 flex items-center justify-between gap-2">
                      <span className="text-foreground/70 font-medium">Portão</span>
                      <span
                        className={cn(
                          'text-xs font-semibold text-right truncate max-w-[65%]',
                          activePlanPreview.ready && sessionGate.allowed
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        )}
                        title={!sessionGate.allowed ? sessionGate.reason : activePlanPreview.gateReason}
                      >
                        {!sessionGate.allowed ? sessionGate.reason : activePlanPreview.gateReason}
                      </span>
                    </div>
                  </div>

                  {/* UM ÚNICO BOTÃO PRINCIPAL CLARO PARA O MODO SELECIONADO */}
                  <div className="space-y-2">
                    {commandMode === 'manual' && (
                      <>
                        <Button
                          type="button"
                          size="lg"
                          className="w-full h-11 rounded-lg font-semibold"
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
                        {(riskPolicy.maxContractsPerSymbol ?? 1) > 1 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="w-full h-9 rounded-lg text-xs font-headline font-semibold"
                            disabled={!isConnected || isPlacingOrder || !activeSymbol}
                            onClick={() =>
                              void handleManualLadderBatch(
                                Math.min(3, riskPolicy.maxContractsPerSymbol ?? 2)
                              )
                            }
                          >
                            <Layers className="h-3.5 w-3.5 mr-1.5 text-primary" />
                            Disparar Escada Multi-Contrato (×{Math.min(3, riskPolicy.maxContractsPerSymbol ?? 2)}) em {activeSymbol}
                          </Button>
                        )}
                      </>
                    )}

                    {commandMode === 'pilot' && (
                      <>
                        {autoPilotEnabled ? (
                          <Button
                            type="button"
                            size="lg"
                            variant="destructive"
                            className="w-full h-11 rounded-lg font-semibold"
                            onClick={() => handleToggleAutoPilot(false)}
                          >
                            <Square className="h-4 w-4 mr-2" />
                            Pausar Piloto Automático
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="lg"
                            className="w-full h-11 rounded-lg font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                            disabled={!isConnected}
                            onClick={() => handleToggleAutoPilot(true)}
                          >
                            <Play className="h-4 w-4 mr-2" />
                            Iniciar Piloto Automático ({accountType === 'real' ? 'REAL' : 'DEMO'})
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="w-full h-9 rounded-lg text-xs"
                          disabled={!isConnected || isPlacingOrder || !activeSymbol}
                          onClick={() => void dispatchOrder('manual')}
                        >
                          <Zap className="h-3.5 w-3.5 mr-1.5" />
                          Disparar 1 Ordem Manual Agora
                        </Button>
                      </>
                    )}

                    {commandMode === 'arena' && (
                      <>
                        {autoArenaEnabled ? (
                          <Button
                            type="button"
                            size="lg"
                            variant="destructive"
                            className="w-full h-11 rounded-lg font-semibold"
                            onClick={() => handleToggleAutoArena(false)}
                          >
                            <Square className="h-4 w-4 mr-2" />
                            Pausar Auto-Arena
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            size="lg"
                            className="w-full h-11 rounded-lg font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                            disabled={!isConnected}
                            onClick={() => handleToggleAutoArena(true)}
                          >
                            <Swords className="h-4 w-4 mr-2" />
                            Iniciar Auto-Arena ({accountType === 'real' ? 'REAL' : 'DEMO'})
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="w-full h-9 rounded-lg text-xs"
                          disabled={!isConnected || arenaCycleInFlightRef.current}
                          onClick={() => {
                            setWorkspacePanel('arena');
                            void runArenaCycle(false);
                          }}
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
                          Testar Consenso Agora (sem disparar)
                        </Button>
                      </>
                    )}
                  </div>

                  {/* Ajustes Rápidos Integrados em 5 Abas (Risco · Multi · Gale · Arena · Scalp) */}
                  <div
                    data-tip="quant-suite-quick-settings"
                    className="pt-4 border-t border-border/75 space-y-3.5"
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-headline font-bold text-foreground flex items-center gap-1.5">
                          <SlidersHorizontal className="h-4 w-4 text-primary" />
                          Ajustes Rápidos
                        </span>
                        <span className="text-xs font-mono font-medium text-foreground/75 tabular-nums">
                          Seq. perdas: <strong className="text-foreground">{sessionStats.consecutiveLosses}/
                          {riskPolicy.maxConsecutiveLosses > 0 ? riskPolicy.maxConsecutiveLosses : '∞'}</strong>
                        </span>
                      </div>
                      <div
                        role="tablist"
                        aria-label="Categorias de ajustes rápidos"
                        className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-muted/55 border border-border/75"
                      >
                        {(['risk', 'multi', 'martingale', 'arena', 'scalp'] as const).map((tab) => (
                          <button
                            key={tab}
                            type="button"
                            role="tab"
                            aria-selected={railSettingsTab === tab}
                            onClick={() => setRailSettingsTab(tab)}
                            className={cn(
                              'min-h-[34px] px-1 py-1.5 rounded-lg text-[11px] font-headline font-semibold tracking-[-0.01em] transition-colors whitespace-nowrap truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                              railSettingsTab === tab
                                ? 'bg-primary text-primary-foreground shadow-xs'
                                : 'text-foreground/80 hover:text-foreground hover:bg-card/85'
                            )}
                          >
                            {tab === 'risk'
                              ? 'Risco'
                              : tab === 'multi'
                                ? 'Multi'
                                : tab === 'martingale'
                                  ? martingalePolicy.enabled
                                    ? 'Gale·ON'
                                    : 'Gale'
                                  : tab === 'arena'
                                    ? 'Arena'
                                    : 'Scalp'}
                          </button>
                        ))}
                      </div>
                    </div>

                    {railSettingsTab === 'risk' && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2.5">
                          <div className="space-y-1">
                            <Label htmlFor="quant-window-mode" className="text-xs font-medium text-foreground/80">
                              Janela de Duração
                            </Label>
                            <select
                              id="quant-window-mode"
                              value={riskPolicy.windowMode}
                              onChange={(e) =>
                                setRiskPolicy((p) => ({
                                  ...p,
                                  windowMode: e.target.value as ExecutionWindowMode,
                                }))
                              }
                              className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs"
                            >
                              <option value="auto">Automático (5–10 ticks ou 15s–15m)</option>
                              <option value="ticks_5_10">Somente Ticks (5–10t)</option>
                              <option value="timed_15s_15m">Somente Temporizados (15s–15m)</option>
                            </select>
                          </div>

                          <div className="space-y-1">
                            <Label htmlFor="quant-contract-mode" className="text-xs font-medium text-foreground/80">
                              Tipo de Contrato
                            </Label>
                            <select
                              id="quant-contract-mode"
                              value={riskPolicy.contractMode}
                              onChange={(e) =>
                                setRiskPolicy((p) => ({
                                  ...p,
                                  contractMode: e.target.value as ContractSelectionMode,
                                }))
                              }
                              className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs"
                            >
                              <option value="auto">Automático (CALL/PUT de maior payout)</option>
                              <option value="rise_fall">Rise / Fall (CALL / PUT)</option>
                              <option value="multiplier">Multipliers (MULTUP / MULTDOWN)</option>
                              <option value="reset">Reset Call / Reset Put (~57% payout)</option>
                            </select>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <Label htmlFor="quant-stake-usd" className="text-xs font-medium text-foreground/80">
                              Stake Base ($)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-min-confidence" className="text-xs font-medium text-foreground/80">
                              Score Mín (%)
                            </Label>
                            <Input
                              id="quant-min-confidence"
                              type="number"
                              min={50}
                              max={95}
                              value={riskPolicy.minConfidence}
                              onChange={(e) => {
                                const v = Math.max(50, Math.min(95, Number(e.target.value) || 68));
                                setRiskPolicy((p) => ({ ...p, minConfidence: v, minScore: v }));
                              }}
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-max-daily-loss" className="text-xs font-medium text-foreground/80">
                              Stop Diário ($)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-daily-profit-target" className="text-xs font-medium text-foreground/80">
                              Alvo Diário ($)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-max-consecutive-losses" className="text-xs font-medium text-foreground/80">
                              Stop Perdas Seguidas (0=off)
                            </Label>
                            <Input
                              id="quant-max-consecutive-losses"
                              type="number"
                              min={0}
                              max={20}
                              value={riskPolicy.maxConsecutiveLosses}
                              onChange={(e) => {
                                const raw = Number(e.target.value);
                                const safe = Number.isFinite(raw) ? Math.max(0, Math.min(20, Math.round(raw))) : 3;
                                setRiskPolicy((p) => ({
                                  ...p,
                                  maxConsecutiveLosses: safe,
                                }));
                              }}
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-max-daily-orders" className="text-xs font-medium text-foreground/80">
                              Máx Ordens/Dia
                            </Label>
                            <Input
                              id="quant-max-daily-orders"
                              type="number"
                              min={1}
                              max={500}
                              value={riskPolicy.maxDailyOrders}
                              onChange={(e) =>
                                setRiskPolicy((p) => ({
                                  ...p,
                                  maxDailyOrders: Math.max(1, Math.min(500, Math.round(Number(e.target.value) || 40))),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-cooldown-sec" className="text-xs font-medium text-foreground/80">
                              Cooldown (s)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-min-ev" className="text-xs font-medium text-foreground/80">
                              Piso Payout Real (%)
                            </Label>
                            <Input
                              id="quant-min-ev"
                              type="number"
                              min={50}
                              max={98}
                              value={riskPolicy.minPayoutPct}
                              onChange={(e) =>
                                setRiskPolicy((p) => ({
                                  ...p,
                                  minPayoutPct: Math.max(50, Math.min(98, Number(e.target.value) || 85)),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-max-concurrent" className="text-xs font-medium text-foreground/80">
                              Máx Simultâneos (Global)
                            </Label>
                            <Input
                              id="quant-max-concurrent"
                              type="number"
                              min={1}
                              max={10}
                              value={riskPolicy.maxConcurrentTrades}
                              onChange={(e) =>
                                setRiskPolicy((p) => ({
                                  ...p,
                                  maxConcurrentTrades: Math.max(1, Math.min(10, Math.round(Number(e.target.value) || 1))),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-max-exposure" className="text-xs font-medium text-foreground/80">
                              Exposição Máx Aberta ($)
                            </Label>
                            <Input
                              id="quant-max-exposure"
                              type="number"
                              min={0}
                              step="1"
                              value={riskPolicy.maxOpenExposureUsd ?? 15}
                              onChange={(e) =>
                                setRiskPolicy((p) => ({
                                  ...p,
                                  maxOpenExposureUsd: Math.max(0, Number(e.target.value) || 0),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1 col-span-2">
                            <Label htmlFor="quant-session-end" className="text-xs font-medium text-foreground/80">
                              Horário Limite Sessão (HH:MM)
                            </Label>
                            <Input
                              id="quant-session-end"
                              type="time"
                              value={riskPolicy.sessionEndTimeLocal}
                              onChange={(e) =>
                                setRiskPolicy((p) => ({
                                  ...p,
                                  sessionEndTimeLocal: e.target.value || '23:30',
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                        </div>

                        {sessionStats.consecutiveLosses > 0 && (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-2 text-[11px]">
                            <span
                              className={cn(
                                'tabular-nums font-medium',
                                riskPolicy.maxConsecutiveLosses > 0 &&
                                  sessionStats.consecutiveLosses >= riskPolicy.maxConsecutiveLosses
                                  ? 'text-rose-700 dark:text-rose-400'
                                  : 'text-muted-foreground'
                              )}
                            >
                              Sequência atual: {sessionStats.consecutiveLosses} perda(s) seguida(s)
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-6 px-2 text-[11px]"
                              onClick={() => {
                                setStreakResetAtMs(Date.now());
                                pushDecision(
                                  'gate',
                                  'Sequência de perdas zerada manualmente',
                                  'Contador de perdas consecutivas reiniciado para retomar a sessão.'
                                );
                              }}
                            >
                              <RotateCcw className="h-3 w-3 mr-1" />
                              Zerar
                            </Button>
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-1">
                          <Label htmlFor="prefer-scalpable" className="text-xs font-medium text-foreground/80 cursor-pointer">
                            Priorizar contratos vendáveis no scalp
                          </Label>
                          <Switch
                            id="prefer-scalpable"
                            checked={riskPolicy.preferScalpable}
                            onCheckedChange={(v) => setRiskPolicy((p) => ({ ...p, preferScalpable: v }))}
                          />
                        </div>
                      </div>
                    )}

                    {railSettingsTab === 'multi' && (
                      <div className="space-y-3">
                        {/* Perfis Rápidos 1-Clique */}
                        <div className="space-y-1.5">
                          <Label className="text-xs font-medium text-foreground/80">
                            Perfis Rápidos Multi-Ativo &amp; Ruído
                          </Label>
                          <div className="grid grid-cols-2 gap-1.5">
                            {QUANT_QUICK_PRESETS.map((preset) => (
                              <button
                                key={preset.id}
                                type="button"
                                onClick={() => handleApplyQuickPreset(preset)}
                                title={preset.tagline}
                                className="rounded-lg border border-border/75 bg-muted/30 hover:bg-primary/10 hover:border-primary/45 px-2.5 py-2 text-left transition-colors"
                              >
                                <p className="text-xs font-headline font-semibold text-foreground truncate">
                                  {preset.label}
                                </p>
                                <p className="text-[10px] text-muted-foreground line-clamp-1">
                                  {preset.tagline}
                                </p>
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <Label htmlFor="qs-multi-topn" className="text-xs font-medium text-foreground/80">
                              Ativos Top-N (1–8)
                            </Label>
                            <Input
                              id="qs-multi-topn"
                              type="number"
                              min={1}
                              max={8}
                              value={monitorConfig.topN}
                              onChange={(e) =>
                                setMonitorConfig((p) => ({
                                  ...p,
                                  topN: Math.max(1, Math.min(8, Math.round(Number(e.target.value) || 4))),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="qs-multi-per-symbol" className="text-xs font-medium text-foreground/80">
                              Máx/Ativo (1–5)
                            </Label>
                            <Input
                              id="qs-multi-per-symbol"
                              type="number"
                              min={1}
                              max={5}
                              value={riskPolicy.maxContractsPerSymbol ?? 2}
                              onChange={(e) => {
                                const val = Math.max(1, Math.min(5, Math.round(Number(e.target.value) || 1)));
                                setRiskPolicy((p) => ({
                                  ...p,
                                  maxContractsPerSymbol: val,
                                  maxConcurrentTrades: Math.max(p.maxConcurrentTrades, val),
                                }));
                              }}
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="qs-same-cd" className="text-xs font-medium text-foreground/80">
                              Espaço Ativo (s)
                            </Label>
                            <Input
                              id="qs-same-cd"
                              type="number"
                              min={2}
                              max={120}
                              value={riskPolicy.sameAssetCooldownSec ?? 8}
                              onChange={(e) =>
                                setRiskPolicy((p) => ({
                                  ...p,
                                  sameAssetCooldownSec: Math.max(2, Math.min(120, Math.round(Number(e.target.value) || 8))),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="qs-noise-score" className="text-xs font-medium text-foreground/80">
                              Score Mín Ruído
                            </Label>
                            <Input
                              id="qs-noise-score"
                              type="number"
                              min={45}
                              max={90}
                              value={monitorConfig.minNoiseEdgeScore}
                              onChange={(e) =>
                                setMonitorConfig((p) => ({
                                  ...p,
                                  minNoiseEdgeScore: Math.max(45, Math.min(90, Math.round(Number(e.target.value) || 62))),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <Label htmlFor="qs-spacing-mode" className="text-xs font-medium text-foreground/80">
                            Modo Multi-Contrato no Mesmo Ativo
                          </Label>
                          <select
                            id="qs-spacing-mode"
                            value={riskPolicy.multiContractSpacingMode ?? 'ladder_horizons'}
                            onChange={(e) =>
                              setRiskPolicy((p) => ({
                                ...p,
                                multiContractSpacingMode: e.target.value as MultiContractSpacingMode,
                              }))
                            }
                            className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs"
                          >
                            {(Object.keys(MULTI_CONTRACT_SPACING_LABELS) as MultiContractSpacingMode[]).map((m) => (
                              <option key={m} value={m}>
                                {MULTI_CONTRACT_SPACING_LABELS[m]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <Label htmlFor="qs-noise-filter" className="text-xs font-medium text-foreground/80">
                            Filtro Estatístico de Ruído
                          </Label>
                          <select
                            id="qs-noise-filter"
                            value={monitorConfig.noiseFilterMode}
                            onChange={(e) =>
                              setMonitorConfig((p) => ({
                                ...p,
                                noiseFilterMode: e.target.value as NoiseFilterMode,
                              }))
                            }
                            className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs"
                          >
                            {(Object.keys(NOISE_FILTER_LABELS) as NoiseFilterMode[]).map((mode) => (
                              <option key={mode} value={mode}>
                                {NOISE_FILTER_LABELS[mode]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-2 pt-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor="qs-auto-top" className="text-xs font-medium text-foreground/80 cursor-pointer">
                              Auto-selecionar Top-N pelo Ranking
                            </Label>
                            <Switch
                              id="qs-auto-top"
                              checked={monitorConfig.autoSelectTopRanked}
                              onCheckedChange={(v) =>
                                setMonitorConfig((p) => ({ ...p, autoSelectTopRanked: v }))
                              }
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor="qs-auto-multi-trade" className="text-xs font-medium text-foreground/80 cursor-pointer">
                              Auto-Arena disparar em múltiplos ativos
                            </Label>
                            <Switch
                              id="qs-auto-multi-trade"
                              checked={monitorConfig.autoTradeMonitoredAssets}
                              onCheckedChange={(v) =>
                                setMonitorConfig((p) => ({ ...p, autoTradeMonitoredAssets: v }))
                              }
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor="qs-allow-hedge" className="text-xs font-medium text-foreground/80 cursor-pointer">
                              Permitir CALL + PUT simultâneos (Hedge)
                            </Label>
                            <Switch
                              id="qs-allow-hedge"
                              checked={Boolean(riskPolicy.allowOppositeDirectionSameSymbol)}
                              onCheckedChange={(v) =>
                                setRiskPolicy((p) => ({ ...p, allowOppositeDirectionSameSymbol: v }))
                              }
                            />
                          </div>
                        </div>

                        <div className="rounded-lg border border-border/70 bg-muted/35 px-2.5 py-2 text-[11px] font-mono tabular-nums flex items-center justify-between">
                          <span className="text-foreground/80">
                            Abertos: <strong>{sessionStats.pendingOps.length}/{riskPolicy.maxConcurrentTrades}</strong> · Exp.{' '}
                            <strong>${openExposureUsd.toFixed(2)}</strong>
                          </span>
                          <span className="text-primary font-semibold">
                            {monitoredSnapshots.length} ativos live
                          </span>
                        </div>
                      </div>
                    )}

                    {railSettingsTab === 'martingale' && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <Label
                              htmlFor="quant-martingale-enabled"
                              className="text-xs font-semibold text-foreground flex items-center gap-1.5 cursor-pointer"
                            >
                              <TrendingUp className="h-3.5 w-3.5 text-primary shrink-0" />
                              Martingale Adaptativo
                            </Label>
                            <p className="text-xs font-medium text-foreground/80">
                              {accountType === 'real'
                                ? 'Bloqueado em REAL (stake fixo obrigatório)'
                                : 'Ativo apenas em DEMO · Escudo anti-ruído'}
                            </p>
                          </div>
                          <Switch
                            id="quant-martingale-enabled"
                            checked={martingalePolicy.enabled}
                            onCheckedChange={(v) =>
                              setMartingalePolicy((p) => ({ ...p, enabled: v }))
                            }
                          />
                        </div>

                        {martingaleState.blockedByRealAccount && (
                          <div className="rounded-lg border border-rose-500/35 bg-rose-500/5 px-2.5 py-2 text-[11px] text-rose-700 dark:text-rose-400 leading-relaxed">
                            Em <strong>Conta REAL</strong>, o sistema mantém stake fixo de{' '}
                            <strong>${riskPolicy.stakeUsd.toFixed(2)}</strong> por segurança. Alterne para{' '}
                            <strong>DEMO</strong> para testar progressões.
                          </div>
                        )}

                        <div className="space-y-1">
                          <Label htmlFor="quant-martingale-mode" className="text-xs font-medium text-foreground/80">
                            Arquitetura de Progressão
                          </Label>
                          <select
                            id="quant-martingale-mode"
                            value={martingalePolicy.mode}
                            onChange={(e) =>
                              setMartingalePolicy((p) => ({
                                ...p,
                                mode: e.target.value as MartingaleMode,
                              }))
                            }
                            className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs"
                          >
                            <option value="soros_gale">Soros-Gale 2 Tiros (Moderado · Recomendado)</option>
                            <option value="payout_exact">Calibrado pelo Payout (Recupera em 1 acerto)</option>
                            <option value="dalembert_quant">D&apos;Alembert Quantitativo (Linear Suave)</option>
                            <option value="anti_martingale">Anti-Martingale / Soros (Apenas em vitórias)</option>
                          </select>
                          <p className="text-[11px] text-muted-foreground leading-snug">
                            {MARTINGALE_MODE_META[martingalePolicy.mode].tagline}
                          </p>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <Label htmlFor="quant-martingale-steps" className="text-xs font-medium text-foreground/80">
                              Degraus Máx (1–6)
                            </Label>
                            <Input
                              id="quant-martingale-steps"
                              type="number"
                              min={1}
                              max={6}
                              value={martingalePolicy.maxSteps}
                              onChange={(e) =>
                                setMartingalePolicy((p) => ({
                                  ...p,
                                  maxSteps: Math.max(1, Math.min(6, Math.round(Number(e.target.value) || 3))),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-martingale-cap" className="text-xs font-medium text-foreground/80">
                              Teto Stake ($)
                            </Label>
                            <Input
                              id="quant-martingale-cap"
                              type="number"
                              min={1}
                              step="1"
                              value={martingalePolicy.maxStakeUsd}
                              onChange={(e) =>
                                setMartingalePolicy((p) => ({
                                  ...p,
                                  maxStakeUsd: Math.max(1, Number(e.target.value) || 15),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>

                          {(martingalePolicy.mode === 'soros_gale' ||
                            martingalePolicy.mode === 'payout_exact') && (
                            <div className="space-y-1 col-span-2">
                              <Label htmlFor="quant-martingale-target" className="text-xs font-medium text-foreground/80">
                                Alvo da Recuperação
                              </Label>
                              <select
                                id="quant-martingale-target"
                                value={martingalePolicy.targetMode}
                                onChange={(e) =>
                                  setMartingalePolicy((p) => ({
                                    ...p,
                                    targetMode: e.target.value as MartingaleTargetMode,
                                  }))
                                }
                                className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs"
                              >
                                <option value="recover_only">Só Empatar o Ciclo (Menor Risco)</option>
                                <option value="recover_plus_base">Recuperar + Lucro Base</option>
                              </select>
                            </div>
                          )}

                          {martingalePolicy.mode === 'dalembert_quant' && (
                            <div className="space-y-1 col-span-2">
                              <Label htmlFor="quant-martingale-dalembert" className="text-xs font-medium text-foreground/80">
                                Passo Linear (% do Stake Base)
                              </Label>
                              <Input
                                id="quant-martingale-dalembert"
                                type="number"
                                min={20}
                                max={200}
                                step={10}
                                value={Math.round(martingalePolicy.dalembertStepRatio * 100)}
                                onChange={(e) =>
                                  setMartingalePolicy((p) => ({
                                    ...p,
                                    dalembertStepRatio:
                                      Math.max(20, Math.min(200, Number(e.target.value) || 50)) / 100,
                                  }))
                                }
                                className="h-9 text-[13px] font-mono tabular-nums"
                              />
                            </div>
                          )}

                          {martingalePolicy.mode === 'anti_martingale' && (
                            <div className="space-y-1 col-span-2">
                              <Label htmlFor="quant-martingale-reinvest" className="text-xs font-medium text-foreground/80">
                                Reinvestir Lucro no Soros (%)
                              </Label>
                              <Input
                                id="quant-martingale-reinvest"
                                type="number"
                                min={20}
                                max={100}
                                step={5}
                                value={Math.round(martingalePolicy.antiMartingaleReinvestRatio * 100)}
                                onChange={(e) =>
                                  setMartingalePolicy((p) => ({
                                    ...p,
                                    antiMartingaleReinvestRatio:
                                      Math.max(20, Math.min(100, Number(e.target.value) || 80)) / 100,
                                  }))
                                }
                                className="h-9 text-[13px] font-mono tabular-nums"
                              />
                            </div>
                          )}

                          {martingalePolicy.mode !== 'anti_martingale' && (
                            <>
                              <div className="space-y-1">
                                <Label htmlFor="quant-martingale-boost" className="text-xs font-medium text-foreground/80">
                                  Escudo Score (+pts/gale)
                                </Label>
                                <Input
                                  id="quant-martingale-boost"
                                  type="number"
                                  min={0}
                                  max={10}
                                  value={martingalePolicy.recoveryScoreBoostPerStep}
                                  onChange={(e) =>
                                    setMartingalePolicy((p) => ({
                                      ...p,
                                      recoveryScoreBoostPerStep: Math.max(
                                        0,
                                        Math.min(10, Math.round(Number(e.target.value) || 0))
                                      ),
                                    }))
                                  }
                                  className="h-9 text-[13px] font-mono tabular-nums"
                                />
                              </div>
                              <div className="space-y-1">
                                <Label htmlFor="quant-martingale-cd" className="text-xs font-medium text-foreground/80">
                                  Respiro Cooldown (×)
                                </Label>
                                <Input
                                  id="quant-martingale-cd"
                                  type="number"
                                  min={1}
                                  max={3}
                                  step={0.25}
                                  value={martingalePolicy.recoveryCooldownMultiplier}
                                  onChange={(e) =>
                                    setMartingalePolicy((p) => ({
                                      ...p,
                                      recoveryCooldownMultiplier: Math.max(
                                        1,
                                        Math.min(3, Number(e.target.value) || 1.5)
                                      ),
                                    }))
                                  }
                                  className="h-9 text-[13px] font-mono tabular-nums"
                                />
                              </div>
                              <div className="space-y-1 col-span-2">
                                <Label htmlFor="quant-martingale-onmax" className="text-xs font-medium text-foreground/80">
                                  Ao perder no último degrau
                                </Label>
                                <select
                                  id="quant-martingale-onmax"
                                  value={martingalePolicy.onMaxSteps}
                                  onChange={(e) =>
                                    setMartingalePolicy((p) => ({
                                      ...p,
                                      onMaxSteps: e.target.value as MartingaleMaxStepAction,
                                    }))
                                  }
                                  className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs"
                                >
                                  <option value="reset_to_base">Assumir perda e voltar ao Stake Base</option>
                                  <option value="pause_session">Pausar sessão automaticamente</option>
                                </select>
                              </div>
                            </>
                          )}
                        </div>

                        <div className="flex items-center justify-between pt-0.5">
                          <Label
                            htmlFor="quant-martingale-budget"
                            className="text-xs font-medium text-foreground/80 cursor-pointer"
                          >
                            Limitar stake ao saldo do Stop Diário
                          </Label>
                          <Switch
                            id="quant-martingale-budget"
                            checked={martingalePolicy.respectDailyStopBudget}
                            onCheckedChange={(v) =>
                              setMartingalePolicy((p) => ({ ...p, respectDailyStopBudget: v }))
                            }
                          />
                        </div>

                        {/* Alerta de sincronia entre Stop por Perdas Seguidas e Degraus do Martingale */}
                        {martingalePolicy.enabled &&
                          martingalePolicy.mode !== 'anti_martingale' &&
                          riskPolicy.maxConsecutiveLosses > 0 &&
                          riskPolicy.maxConsecutiveLosses <= martingalePolicy.maxSteps && (
                            <div className="flex items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/5 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300">
                              <span>
                                Stop de {riskPolicy.maxConsecutiveLosses} perdas seguidas pausa antes do G
                                {martingalePolicy.maxSteps}.
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-[11px] shrink-0 text-amber-800 dark:text-amber-300"
                                onClick={() =>
                                  setRiskPolicy((p) => ({
                                    ...p,
                                    maxConsecutiveLosses: martingalePolicy.maxSteps + 1,
                                  }))
                                }
                              >
                                Ajustar p/ {martingalePolicy.maxSteps + 1}
                              </Button>
                            </div>
                          )}

                        {/* Status ao Vivo do Ciclo + Reset */}
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/35 px-2.5 py-2 text-[11px]">
                          <div className="min-w-0">
                            <p className="font-semibold text-foreground truncate">
                              {martingaleState.badgeText} · Próx. ${effectiveNextStake.toFixed(2)}
                            </p>
                            <p className="text-muted-foreground truncate" title={martingaleState.statusSummary}>
                              {martingaleState.statusSummary}
                            </p>
                          </div>
                          {martingaleState.active &&
                            (martingaleState.step > 0 || martingaleState.cycleExhausted) && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-[11px] shrink-0"
                                onClick={() => {
                                  setMartingaleCycleAnchorMs(Date.now());
                                  pushDecision(
                                    'gate',
                                    'Ciclo Martingale resetado',
                                    `Stake restaurado para a base ($${riskPolicy.stakeUsd.toFixed(2)}).`
                                  );
                                }}
                              >
                                <RotateCcw className="h-3 w-3 mr-1" />
                                Resetar
                              </Button>
                            )}
                        </div>

                        {/* Escada Transparente do Ciclo (calculada com payout real da Deriv) */}
                        <div className="rounded-xl border border-border/75 overflow-hidden">
                          <div className="px-3 py-2 bg-muted/50 border-b border-border/65 flex items-center justify-between text-xs font-headline font-semibold text-foreground/85">
                            <span>
                              Escada (Payout{' '}
                              {(
                                (liveQuoteInfo?.payoutPct
                                  ? liveQuoteInfo.payoutPct
                                  : DEFAULT_BINARY_PAYOUT_RATIO * 100)
                              ).toFixed(0)}
                              %)
                            </span>
                            <span className="font-mono tabular-nums text-foreground">
                              Risco máx ${martingaleState.totalLadderExposureUsd.toFixed(2)}
                            </span>
                          </div>
                          <div className="divide-y divide-border/55 text-xs font-mono tabular-nums">
                            <div className="grid grid-cols-4 px-3 py-1.5 text-[11px] font-headline font-semibold text-foreground/70 bg-muted/20">
                              <span>Nível</span>
                              <span className="text-right">Stake</span>
                              <span className="text-right">Risco</span>
                              <span className="text-right">Se ganhar</span>
                            </div>
                            {martingaleState.ladder.map((row) => {
                              const isCurrent = martingaleState.active && martingaleState.step === row.step;
                              return (
                                <div
                                  key={row.step}
                                  className={cn(
                                    'grid grid-cols-4 px-3 py-2 items-center',
                                    isCurrent && 'bg-primary/12 font-bold text-foreground'
                                  )}
                                >
                                  <span className="truncate font-semibold">
                                    {row.label}
                                    {row.capped ? '*' : ''}
                                  </span>
                                  <span className="text-right">${row.stakeUsd.toFixed(2)}</span>
                                  <span className="text-right text-muted-foreground">
                                    ${row.cumulativeRiskUsd.toFixed(2)}
                                  </span>
                                  <span
                                    className={cn(
                                      'text-right font-semibold',
                                      row.winNetCycleUsd >= 0
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                    )}
                                  >
                                    {row.winNetCycleUsd >= 0 ? '+' : ''}${row.winNetCycleUsd.toFixed(2)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                          <div className="px-3 py-2 bg-muted/30 border-t border-border/65 text-[11px] text-foreground/75 leading-relaxed">
                            Em 50/50 sem edge: chance de bater o teto ({martingalePolicy.maxSteps + 1} perdas) ={' '}
                            <strong className="font-mono text-foreground tabular-nums">
                              {martingaleState.hitMaxStepsProbPct.toFixed(1)}%
                            </strong>
                            . Progressão gerencia variância, não altera o custo esperado.
                          </div>
                        </div>
                      </div>
                    )}

                    {railSettingsTab === 'arena' && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-3 gap-2">
                          <div className="space-y-1">
                            <Label htmlFor="quant-arena-consensus" className="text-xs font-medium text-foreground/80">
                              Consenso (%)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-arena-quorum" className="text-xs font-medium text-foreground/80">
                              Quórum (1–4)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-arena-interval" className="text-xs font-medium text-foreground/80">
                              Ciclo (s)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <Label htmlFor="quant-arena-radar-sec" className="text-xs font-medium text-foreground/80">
                              Varredura Radar (s)
                            </Label>
                            <Input
                              id="quant-arena-radar-sec"
                              type="number"
                              min={15}
                              max={180}
                              value={arenaConfig.scanRadarEverySec}
                              onChange={(e) =>
                                setArenaConfig((p) => ({
                                  ...p,
                                  scanRadarEverySec: Math.max(15, Math.min(180, Number(e.target.value) || 45)),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-arena-bt-sec" className="text-xs font-medium text-foreground/80">
                              Cache Backtest (s)
                            </Label>
                            <Input
                              id="quant-arena-bt-sec"
                              type="number"
                              min={60}
                              max={600}
                              value={arenaConfig.refreshBacktestEverySec}
                              onChange={(e) =>
                                setArenaConfig((p) => ({
                                  ...p,
                                  refreshBacktestEverySec: Math.max(60, Math.min(600, Number(e.target.value) || 180)),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                        </div>

                        <div className="space-y-2 pt-1">
                          <div className="flex items-center justify-between">
                            <Label htmlFor="arena-auto-switch" className="text-xs font-medium text-foreground/80 cursor-pointer">
                              Auto-trocar ativo pelo Radar
                            </Label>
                            <Switch
                              id="arena-auto-switch"
                              checked={arenaConfig.autoSwitchAsset}
                              onCheckedChange={(v) => setArenaConfig((p) => ({ ...p, autoSwitchAsset: v }))}
                            />
                          </div>
                          <div className="flex items-center justify-between">
                            <Label htmlFor="arena-regime-router" className="text-xs font-medium text-foreground/80 cursor-pointer">
                              Roteador adaptativo de regime
                            </Label>
                            <Switch
                              id="arena-regime-router"
                              checked={regimeRouterEnabled}
                              onCheckedChange={setRegimeRouterEnabled}
                            />
                          </div>
                        </div>

                        {arenaRound?.recommendedAsset && (
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60 text-[11px]">
                            <span className="text-muted-foreground truncate">
                              Radar #1: <strong className="text-foreground">{arenaRound.recommendedAsset.label}</strong> ({arenaRound.recommendedAsset.score})
                            </span>
                            {arenaRound.recommendedAsset.symbol !== activeSymbol && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs text-primary shrink-0"
                                onClick={() => setActiveSymbol(arenaRound.recommendedAsset!.symbol)}
                              >
                                Trocar
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {railSettingsTab === 'scalp' && (
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <Label htmlFor="quant-scalp-tp" className="text-xs font-medium text-foreground/80">
                              Alvo Scalp (%)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-scalp-arm" className="text-xs font-medium text-foreground/80">
                              Arma Trailing (%)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-scalp-step" className="text-xs font-medium text-foreground/80">
                              Recuo Trailing (%)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="quant-scalp-maxhold" className="text-xs font-medium text-foreground/80">
                              Teto Mult (min)
                            </Label>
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
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                          <div className="space-y-1 col-span-2">
                            <Label htmlFor="quant-scalp-stop-pct" className="text-xs font-medium text-foreground/80">
                              Corte Protetor Antecipado (%)
                            </Label>
                            <Input
                              id="quant-scalp-stop-pct"
                              type="number"
                              min={15}
                              max={90}
                              value={scalpPolicy.protectiveStopPct}
                              onChange={(e) =>
                                setScalpPolicy((p) => ({
                                  ...p,
                                  protectiveStopPct: Math.max(15, Math.min(90, Number(e.target.value) || 48)),
                                }))
                              }
                              className="h-9 text-[13px] font-mono tabular-nums"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between pt-0.5">
                          <Label htmlFor="quant-scalp-prot-toggle" className="text-xs font-medium text-foreground/80 cursor-pointer">
                            Ativar corte protetor antecipado
                          </Label>
                          <Switch
                            id="quant-scalp-prot-toggle"
                            checked={scalpPolicy.protectiveStopEnabled}
                            onCheckedChange={(v) =>
                              setScalpPolicy((p) => ({ ...p, protectiveStopEnabled: v }))
                            }
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </aside>
          </div>

          {/* =============================================================== */}
          {/* WORKSPACE INFERIOR EM 4 ABAS (ZERO PAREDE VERTICAL DE CARDS)    */}
          {/* =============================================================== */}
          <section data-tip="quant-suite-workspace-tabs" className="space-y-4 pt-1">
            <div className="space-y-3 border-b border-border/75 pb-3.5">
              <div
                role="tablist"
                aria-label="Painéis de análise da Quant Strike Suite"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-1.5 p-1.5 rounded-xl bg-muted/55 border border-border/75"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={workspacePanel === 'arena'}
                  onClick={() => setWorkspacePanel('arena')}
                  className={cn(
                    'min-h-[42px] inline-flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg text-[13px] font-headline font-semibold tracking-[-0.01em] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                    workspacePanel === 'arena'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-foreground/80 hover:text-foreground hover:bg-card/85'
                  )}
                >
                  <span className="inline-flex items-center gap-2 min-w-0 truncate">
                    <Swords className="h-4 w-4 shrink-0" />
                    <span className="truncate">Auto-Arena &amp; Motores</span>
                  </span>
                  <span
                    className={cn(
                      'font-mono text-xs font-semibold tabular-nums shrink-0',
                      workspacePanel === 'arena'
                        ? 'text-primary-foreground/90'
                        : 'text-muted-foreground'
                    )}
                  >
                    {activeSpecialistsTriggeredCount}/12
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={workspacePanel === 'journal'}
                  onClick={() => setWorkspacePanel('journal')}
                  className={cn(
                    'min-h-[42px] inline-flex items-center justify-between gap-2 px-3.5 py-2 rounded-lg text-[13px] font-headline font-semibold tracking-[-0.01em] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                    workspacePanel === 'journal'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-foreground/80 hover:text-foreground hover:bg-card/85'
                  )}
                >
                  <span className="inline-flex items-center gap-2 min-w-0 truncate">
                    <BookOpen className="h-4 w-4 shrink-0" />
                    <span className="truncate">Diário &amp; Relatórios</span>
                  </span>
                  <span
                    className={cn(
                      'font-mono text-xs font-semibold tabular-nums shrink-0',
                      workspacePanel === 'journal'
                        ? 'text-primary-foreground/90'
                        : 'text-muted-foreground'
                    )}
                  >
                    {settledRecordsCount}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={workspacePanel === 'specialists'}
                  onClick={() => setWorkspacePanel('specialists')}
                  className={cn(
                    'min-h-[42px] inline-flex items-center justify-start gap-2 px-3.5 py-2 rounded-lg text-[13px] font-headline font-semibold tracking-[-0.01em] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                    workspacePanel === 'specialists'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-foreground/80 hover:text-foreground hover:bg-card/85'
                  )}
                >
                  <Compass className="h-4 w-4 shrink-0" />
                  <span className="truncate">12 Especialistas &amp; Sombra</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={workspacePanel === 'signals'}
                  onClick={() => setWorkspacePanel('signals')}
                  className={cn(
                    'min-h-[42px] inline-flex items-center justify-start gap-2 px-3.5 py-2 rounded-lg text-[13px] font-headline font-semibold tracking-[-0.01em] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50',
                    workspacePanel === 'signals'
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-foreground/80 hover:text-foreground hover:bg-card/85'
                  )}
                >
                  <TestTube className="h-4 w-4 shrink-0" />
                  <span className="truncate">Sinais HF &amp; Lab Rápido</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-0.5 text-xs">
                <p className="text-foreground/75 font-medium">
                  Painéis de Análise, Auditoria &amp; Estudos Estatísticos
                </p>
                <p className="text-muted-foreground tabular-nums">
                  <span>{EXPECTED_COST_DISCLAIMER}</span>
                  <span aria-hidden="true" className="mx-1.5 text-border">·</span>
                  <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                    -${expectedCostPerOrder.toFixed(3)}/ordem
                  </span>
                </p>
              </div>
            </div>

            {/* SUB-ABA 1: AUTO-ARENA & MOTORES (Limpo, sem caixas aninhadas) */}
            {workspacePanel === 'arena' && (
              <Card className="rounded-xl border-border/75 bg-card">
                <CardHeader className="pb-3.5 border-b border-border/60">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <CardTitle className="text-base sm:text-lg font-bold font-headline tracking-[-0.01em]">
                        Placar dos Motores &amp; Conselho dos 12 Especialistas
                      </CardTitle>
                      <CardDescription className="text-xs text-foreground/75 tabular-nums">
                        Fase: <strong className="text-foreground">{ARENA_PHASE_LABELS[arenaPhase]}</strong> · Rodada{' '}
                        <span className="font-mono font-semibold text-foreground">#{arenaRoundCount}</span>
                        {arenaRound ? ` · ${arenaRound.timestamp}` : ''}
                        {specialistEvaluation.consensusHorizon.recommendedHorizonId
                          ? ` · Micro-contrato consensual: ${specialistEvaluation.consensusHorizon.recommendedHorizonId}`
                          : ''}
                      </CardDescription>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-9 px-3.5 rounded-xl text-xs font-headline font-semibold self-start sm:self-center whitespace-nowrap"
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
                      Atualizar Rodada
                    </Button>
                  </div>
                </CardHeader>

                <CardContent className="pt-4 space-y-5">
                  {/* Resumo Horizontal do Consenso (3 colunas separadas por hairline) */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4 py-3.5 border-b border-border/65">
                    <div className="md:col-span-5 space-y-2">
                      <div className="flex items-center justify-between text-[13px] tabular-nums">
                        <span className="font-medium text-foreground/75">
                          Consenso (Quórum {arenaRound?.quorumCount ?? 0}/{arenaConfig.minQuorum})
                        </span>
                        <span
                          className={cn(
                            'font-mono font-bold',
                            (arenaRound?.consensusPct ?? 0) >= arenaConfig.minConsensusPct
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-foreground'
                          )}
                        >
                          {arenaRound?.consensusPct ?? 0}% / mín {arenaConfig.minConsensusPct}%
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className={cn(
                            'h-full transition-all duration-300',
                            arenaRound?.verdict === 'EXECUTE'
                              ? 'bg-emerald-500'
                              : arenaRound?.verdict === 'VETO'
                                ? 'bg-rose-500'
                                : 'bg-primary/75'
                          )}
                          style={{ width: `${Math.min(100, arenaRound?.consensusPct ?? 0)}%` }}
                        />
                      </div>
                    </div>

                    <div className="md:col-span-4 space-y-1 text-xs md:border-l md:border-border/65 md:pl-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground/75">Veredito</span>
                        <span
                          className={cn(
                            'font-headline font-bold tabular-nums',
                            arenaRound?.verdict === 'EXECUTE'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : arenaRound?.verdict === 'VETO'
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-amber-700 dark:text-amber-400'
                          )}
                        >
                          {arenaRound?.verdict === 'EXECUTE'
                            ? `EXECUTAR ${arenaRound.direction === 'rise' ? 'ALTA' : 'QUEDA'}`
                            : arenaRound?.verdict === 'VETO'
                              ? 'VETADO'
                              : 'AGUARDANDO CONSENSO'}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {arenaRound?.verdictReason ||
                          'Clique em Atualizar Rodada ou inicie a Auto-Arena na Central de Comando.'}
                      </p>
                    </div>

                    <div className="md:col-span-3 space-y-1 text-xs md:border-l md:border-border/65 md:pl-4">
                      <div className="flex items-center gap-1.5">
                        <Trophy className="h-4 w-4 text-amber-500 shrink-0" />
                        <span className="truncate font-headline font-semibold text-foreground">
                          {arenaRound?.championStrategyLabel || 'Sem campeã OOS ainda'}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {arenaRound?.recommendedAsset
                          ? `Radar #1: ${arenaRound.recommendedAsset.label} (${arenaRound.recommendedAsset.score})`
                          : 'Radar pronto para varredura.'}
                      </p>
                    </div>
                  </div>

                  {/* Tabela Limpa dos Motores */}
                  {arenaRound && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-[13px]">
                        <thead>
                          <tr className="border-b border-border/75 text-left text-xs font-headline text-foreground/75">
                            <th className="py-2.5 pr-3 font-semibold">Motor</th>
                            <th className="py-2.5 px-3 font-semibold">Voto</th>
                            <th className="py-2.5 px-3 font-semibold text-right">Score</th>
                            <th className="py-2.5 px-3 font-semibold text-right">Peso / Placar</th>
                            <th className="py-2.5 pl-3 font-semibold">Diagnóstico</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border/65">
                          {arenaRound.votes.map((v) => {
                            const perf = arenaPerformance[v.id];
                            const totalCalls = (perf?.wins ?? 0) + (perf?.losses ?? 0);
                            return (
                              <tr
                                key={v.id}
                                className={cn(
                                  'hover:bg-muted/30 transition-colors',
                                  arenaRound.winningEngine === v.id && 'bg-emerald-500/[0.05]'
                                )}
                              >
                                <td className="py-3 pr-3 font-headline font-semibold text-foreground whitespace-nowrap">
                                  {v.shortName}
                                  {arenaRound.winningEngine === v.id && (
                                    <span className="ml-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                                      · Líder
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3 font-headline font-bold whitespace-nowrap">
                                  {v.status === 'veto' ? (
                                    <span className="text-rose-700 dark:text-rose-400">VETO</span>
                                  ) : v.status === 'approved' ? (
                                    <span className="text-emerald-700 dark:text-emerald-400">APROVADO</span>
                                  ) : v.vote === 'rise' ? (
                                    <span className="text-emerald-700 dark:text-emerald-400">ALTA</span>
                                  ) : v.vote === 'fall' ? (
                                    <span className="text-rose-700 dark:text-rose-400">QUEDA</span>
                                  ) : (
                                    <span className="text-muted-foreground font-medium">Neutro</span>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                                  {v.role === 'arbiter' ? 'Porteiro' : v.score > 0 ? `${v.score}%` : '—'}
                                </td>
                                <td className="py-3 px-3 text-right font-mono tabular-nums text-foreground/75 whitespace-nowrap">
                                  {v.role === 'arbiter'
                                    ? 'Sem voto'
                                    : `${(v.effectiveWeight * 100).toFixed(0)}%${totalCalls > 0 ? ` · ${perf.wins}V/${perf.losses}D` : ''}`}
                                </td>
                                <td className="py-3 pl-3 text-xs text-foreground/75 min-w-[220px] leading-relaxed">
                                  {v.rationale}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Grade Compacta dos 12 Especialistas no Consenso */}
                  <div className="space-y-3 pt-3 border-t border-border/65">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-sm font-headline font-bold text-foreground">
                        Voto dos 12 Especialistas ({activeSpecialistsTriggeredCount}/12 ativos · {specialistEvaluation.regime.regime})
                      </span>
                      <span className="font-mono text-xs text-foreground/75 tabular-nums">
                        {specialistEvaluation.consensusHorizon.recommendedHorizonId
                          ? `Duração consensual: ${specialistEvaluation.consensusHorizon.recommendedHorizonId} (${specialistEvaluation.consensusHorizon.candidateHorizons.join(' · ')})`
                          : 'Sem consenso de duração no momento'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2.5">
                      {SPECIALIST_DEFINITIONS.filter((d) => !d.shadowOnly).map((def) => {
                        const sig = specialistEvaluation.signals.find((s) => s.specialistId === def.id);
                        const isDisabled = enabledSpecialists[def.id] === false;
                        const activeDir = sig?.triggered && !sig.blockedByRegime && !isDisabled ? sig.direction : null;
                        return (
                          <div
                            key={def.id}
                            title={sig?.reason || def.description}
                            className={cn(
                              'rounded-xl border px-3 py-2.5 text-xs transition-colors',
                              activeDir === 'CALL'
                                ? 'border-emerald-500/45 bg-emerald-500/[0.08]'
                                : activeDir === 'PUT'
                                  ? 'border-rose-500/45 bg-rose-500/[0.08]'
                                  : 'border-border/70 bg-muted/25',
                              isDisabled && 'opacity-45'
                            )}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="font-headline font-semibold truncate text-foreground">
                                {def.shortName}
                              </span>
                              {activeDir ? (
                                <span
                                  className={cn(
                                    'font-mono text-[11px] font-bold shrink-0 tabular-nums',
                                    activeDir === 'CALL'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : 'text-rose-700 dark:text-rose-400'
                                  )}
                                >
                                  {activeDir} {sig?.score}
                                </span>
                              ) : (
                                <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                                  {isDisabled ? 'OFF' : sig?.dataReady ? '—' : '...'}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 font-mono text-[11px] text-muted-foreground truncate">
                              {def.horizons.slice(0, 3).join(' · ')}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* SUB-ABA 2: DIÁRIO & RELATÓRIOS DE ESTUDO */}
            {workspacePanel === 'journal' && (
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
            )}

            {/* SUB-ABA 3: 12 ESPECIALISTAS, SOMBRA & CALIBRAÇÃO AUTÔNOMA */}
            {workspacePanel === 'specialists' && (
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
            )}

            {/* SUB-ABA 4: SINAIS HF & LABORATÓRIO RÁPIDO */}
            {workspacePanel === 'signals' && (
              <div className="space-y-4">
                <StrategySignalMonitor
                  signals={allSignals}
                  counts={strategyCounts}
                  lastCalibrationTime={lastCalibrationTime}
                />
                <Collapsible defaultOpen>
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
            )}
          </section>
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
        {/* ABA 4: RADAR MULTI-ATIVOS & MONITORAMENTO SIMULTÂNEO NO RUÍDO     */}
        {/* ================================================================= */}
        <TabsContent value="radar" className="space-y-5 mt-0">
          <QuantMultiAssetRadarPanel
            isConnected={isConnected}
            isScanningRadar={isScanningRadar}
            activeSymbol={activeSymbol}
            monitoredSnapshots={monitoredSnapshots}
            radarRows={radarRows}
            monitorConfig={monitorConfig}
            setMonitorConfig={setMonitorConfig}
            openCountBySymbol={openCountBySymbol}
            totalOpenContracts={sessionStats.pendingOps.length}
            maxConcurrentTrades={riskPolicy.maxConcurrentTrades}
            maxContractsPerSymbol={riskPolicy.maxContractsPerSymbol ?? 1}
            isPlacingOrder={isPlacingOrder}
            onRunScan={() => void handleRunOpportunityScan()}
            onSelectSymbolToDesk={(sym, label, hint) => {
              setActiveSymbol(sym);
              setActiveTab('desk');
              toast({
                title: `${label} carregado no Desk`,
                description: hint || 'Ativo aberto no gráfico principal.',
              });
            }}
            onTogglePinSymbol={handleTogglePinSymbol}
            onApplyTopNNow={handleApplyTopNNow}
            onQuickDispatchAsset={(snap) => void handleQuickDispatchRadarAsset(snap)}
          />

          {/* Ecossistema & Links Rápidos */}
          <Card className="rounded-xl border-border/75 bg-card">
            <CardHeader className="pb-3.5 border-b border-border/60">
              <CardTitle className="text-base sm:text-lg font-bold font-headline tracking-[-0.01em] flex items-center gap-2">
                <Layers className="h-4 w-4 text-primary shrink-0" />
                Ecossistema de Laboratórios
              </CardTitle>
              <CardDescription className="text-xs text-foreground/75">
                Módulos integrados nesta suíte e laboratórios especializados complementares.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4 grid grid-cols-1 md:grid-cols-2 gap-6 text-[13px] leading-relaxed">
              <div className="space-y-2.5">
                <p className="font-headline font-bold text-foreground">Integrados nesta suíte</p>
                <ul className="space-y-2 text-foreground/75">
                  <li>
                    <strong className="text-foreground">Backtesting Estatístico</strong> — Super Relatório Holm, OOS, Monte Carlo e MQL5 com promoção ao Desk.
                  </li>
                  <li>
                    <strong className="text-foreground">Forex Lab</strong> — Cesta USD, 190 regras, varredura de payout e coletor de assimetria.
                  </li>
                  <li>
                    <strong className="text-foreground">12 Especialistas &amp; Sombra</strong> — Avaliação contínua contra Controle Aleatório e calibração autônoma.
                  </li>
                </ul>
              </div>

              <div className="space-y-2.5">
                <p className="font-headline font-bold text-foreground">Outros laboratórios disponíveis</p>
                <ul className="space-y-2 text-foreground/75">
                  <li>
                    <Link href="/ai-quant-terminal-v4" className="font-headline font-semibold text-primary hover:underline">
                      Crypto Lab V4
                    </Link>{' '}
                    — pesquisa estatística dedicada para criptoativos.
                  </li>
                  <li>
                    <Link href="/ai-quant-terminal-v3" className="font-headline font-semibold text-primary hover:underline">
                      Quant Radar V3
                    </Link>{' '}
                    — monitoramento multi-ativo complementar.
                  </li>
                  <li>
                    <Link href="/apex-omni-desk-v10" className="font-headline font-semibold text-primary hover:underline">
                      Apex Omni-Desk v10
                    </Link>{' '}
                    e{' '}
                    <Link href="/deriv-trader-digits" className="font-headline font-semibold text-primary hover:underline">
                      Deriv Digits
                    </Link>{' '}
                    — mesas independentes com mecânicas específicas.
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
                ? 'Armar Auto-Arena em Conta REAL'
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
                  setCommandMode('arena');
                  pushDecision(
                    'research',
                    'Auto-Arena Unificada armada em CONTA REAL',
                    `Consenso ≥ ${arenaConfig.minConsensusPct}% · Quórum ${arenaConfig.minQuorum} grupos · Stake fixo ${formatUsd(riskPolicy.stakeUsd)} · Stop ${formatUsd(riskPolicy.maxDailyLossUsd)} · Piso payout ${riskPolicy.minPayoutPct}%.`
                  );
                } else if (pendingRealArmMode === 'pilot') {
                  setAutoArenaEnabled(false);
                  setAutoPilotEnabled(true);
                  setCommandMode('pilot');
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
