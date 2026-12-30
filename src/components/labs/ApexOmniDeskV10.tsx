// /src/components/labs/ApexOmniDeskV10.tsx
// Apex Omni-Desk v10 — Suíte Quantitativa Nativa Deriv.com Multipliers (Sem MT5/Python)
// Une a mecânica de preço (ATR SL/TP + Break-Even 1R + Trailing ATR) do Omni-Desk v9.1
// com o Caçador Multi-Ativos Walk-Forward OOS do Apex HFT Desk + Filtro de Kalman 1D,
// Expoente de Hurst (R/S), Entropia Bandt-Pompe/Shannon e Kelly Bayesiano Fracionário.
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Download,
  Layers,
  Play,
  Radar,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Terminal,
  Trophy,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OmniV10Chart } from '@/components/labs/OmniV10Chart';
import { GovernedNumberInput } from '@/components/labs/GovernedNumberInput';
import { OmniV10RadarTop8Panel } from '@/components/labs/OmniV10RadarTop8Panel';
import { OmniV10BatchBacktestPanel } from '@/components/labs/OmniV10BatchBacktestPanel';
import {
  closeUnifiedSimulatedPosition,
  computeBayesianKellySnapshot,
  computeBrokerStopLossUsdFromPrice,
  computeCoherentMultiplierLimits,
  computeFixedStakeRiskUsd,
  computeHurstExponent,
  computeMultiplierPnlUsd,
  computeNetRMultiple,
  computeOmniV10Telemetry,
  computeReturnEntropy,
  computeTimeframeCostMatrix,
  countEligibleTestedTrials,
  createInitialV10ShadowVariants,
  DEFAULT_COLLECTION_MIN_TRADES,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  DERIV_MIN_MULTIPLIER_STAKE_USD,
  enrichOmniV10Candles,
  evaluateOmniV10Signal,
  evaluatePositionProtection,
  evaluateShadowVariantOnClosedBar,
  findCoherentMultiplier,
  formatProfitFactorLabel,
  formatUsd,
  formatV10Price,
  getMinPostCloseCooldownMs,
  getOmniV10AssetSpec,
  getTimeframeBarDurationMs,
  MAX_ALLOWED_COST_TO_STOP_RATIO,
  OMNI_V10_ASSET_UNIVERSE,
  OMNI_V10_BANKROLL_PRESETS,
  OMNI_V10_TIMEFRAMES,
  openUnifiedSimulatedPosition,
  recomputeShadowVariantMetrics,
  resolveOmniV10AssetSpec,
  resolveTrioSizingMode,
  runWalkForwardOosValidation,
  selectOptimalMultiplier,
  warmStartShadowVariants,
} from '@/engines/omni-v10-quant-engine';
import {
  buildRiskAccountKey,
  evaluateDailyRiskWithOpenExposure,
  getUtcDayKey,
  loadPersistedRiskState,
  savePersistedRiskState,
} from '@/engines/omni-v10-risk-persistence';
import {
  applyGovernedConfigChange,
  evaluateChampionPromotion,
  evaluateRealModeGate,
  extractStrategyParamsSnapshot,
  getDemoTrioStats,
  getTrioSampleForSizing,
  isProtectedParamVersion,
  loadAdaptiveGovernanceState,
  omniV10SignalLedger,
  recordClosedTradeInGovernance,
  recordOosValidationOnChampion,
  registerParamVersion,
  rollbackToParamVersion,
  saveAdaptiveGovernanceState,
  validateOrderExecutionGate,
} from '@/engines/omni-v10-governance';
import {
  loadRealCostStore,
  recordMeasuredCommission,
  recordMeasuredSpread,
  resolveEffectiveAssetSpecWithRealCosts,
  saveRealCostStore,
} from '@/engines/omni-v10-real-costs';
import {
  BLOCK_CATEGORY_LABELS,
  buildLiveConstraintSnapshots,
  buildWhyNotTradedSummary,
  fmtPtBr,
} from '@/engines/omni-v10-diagnostics';
import {
  buildAssetTimeframePerformanceTable,
  buildOmniV10PostMortemReport,
} from '@/engines/omni-v10-postmortem';
import {
  enforceFixedRealPilotConfig,
  evaluateRealPilotGate,
  loadPersistedRealPilotState,
  REAL_PILOT_FIXED_MAX_POSITIONS,
  REAL_PILOT_FIXED_STAKE_USD,
  REAL_PILOT_MAX_CUMULATIVE_LOSS_USD,
  REAL_PILOT_MAX_TRADES,
  REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES,
  reconcilePendingRealPilotContracts,
  reconcileUnknownBuyOrderWithPortfolio,
  recordDemoAutoClosedTrade,
  recordDemoAutoExecutionError,
  recordRealPilotClosedTrade,
  reserveRealPilotContract,
  type UnknownBuyPortfolioVerificationPending,
} from '@/engines/omni-v10-real-pilot';
import {
  buildRadarSlotKey,
  computeTotalOpenRiskUsd,
  createSyncingRadarSlot,
  DEFAULT_RADAR_MAX_OPEN_PER_CLASS,
  DEFAULT_RADAR_MULTI_TF_TIMEFRAMES,
  evaluateDemoPositionProtectionFromRadarTick,
  evaluateRadarExecutionGuard,
  evaluateRadarSlotSnapshot,
  isMultiTimeframeRadarAllowed,
  MAX_RADAR_MULTI_TF_SLOTS,
  MAX_RADAR_WATCHLIST_SLOTS,
  RADAR_MULTI_TF_ALLOWED_TIMEFRAMES,
  resolveEffectiveMaxOpenRiskUsd,
  resolvePositionTimeframeAtr,
  sanitizeMultiTfTimeframes,
  selectMultiTimeframeRadarSlots,
  selectTopPromisingRadarAssets,
  shouldRunRadarDemoProtectionForSymbol,
} from '@/engines/omni-v10-radar';
import {
  OmniV10MultiAssetRadarFeed,
  type RadarFeedConnectionState,
  type RadarFeedSubscriptionStats,
  type RadarLiveFormingBar,
  type RadarSymbolTickEvent,
} from '@/services/omni-v10-radar-feed';
import {
  checkClaritasDerivCredentials,
  createSingleFlightContractSellGuard,
  fetchMultiTimeframeCandlesSnapshot,
  fetchPaginatedDerivCandles,
  hasValidLiveMultipliers,
  isBrokerExecutionMode,
  isRealAccountMode,
  OmniV10DerivBridge,
  scanDerivUniverseOos,
  type DerivAuthCheckStatus,
  type DerivOpenContractUpdate,
  type RawOhlcCandle,
} from '@/services/omni-v10-deriv-bridge';
import type {
  AdaptiveGovernanceState,
  DerivActiveSymbolItem,
  HunterAssetScanResult,
  OmniV10AccountState,
  OmniV10AssetClass,
  OmniV10BlockCategory,
  OmniV10Candle,
  OmniV10ClosedTrade,
  OmniV10ConnectionState,
  OmniV10DataSource,
  OmniV10DecisionLog,
  OmniV10EquityPoint,
  OmniV10ExecutionMode,
  OmniV10HunterStatus,
  OmniV10Position,
  OmniV10RadarSlotSpec,
  OmniV10RadarSlotState,
  OmniV10RiskConfig,
  OmniV10ShadowVariant,
  OmniV10Side,
  OmniV10SignalLedgerRecord,
  OmniV10SizingMode,
  OmniV10Tick,
  OmniV10Timeframe,
  PersistedRealPilotState,
  RealCostStore,
} from '@/types/omni-desk-v10';
import { cn } from '@/lib/utils';

export type WorkspaceTab =
  | 'HUNTER'
  | 'BATCH_BACKTEST'
  | 'RADAR'
  | 'POSITIONS'
  | 'ARENA'
  | 'GOVERNANCE'
  | 'LOGS';
type HunterFilterClass = 'ALL' | 'SYNTH_24X7' | OmniV10AssetClass;

export interface ApexOmniDeskV10Props {
  initialTab?: WorkspaceTab;
  initialSymbol?: string;
  initialTimeframe?: OmniV10Timeframe;
  initialExecutionMode?: OmniV10ExecutionMode;
  initialRiskConfig?: OmniV10RiskConfig;
  initialGovernanceState?: AdaptiveGovernanceState;
  initialRealCostStore?: RealCostStore;
  initialLedgerRecords?: OmniV10SignalLedgerRecord[];
  initialRealPilotState?: PersistedRealPilotState;
}

const MAX_LOGS = 1000;
const MAX_TICKS = 90;
const STORAGE_CONFIG_KEY = 'claritas_apex_omni_v10_config_v3';
const STORAGE_RADAR_SYMBOLS_KEY = 'claritas_apex_omni_v10_radar_symbols_v1';
const STORAGE_RADAR_MULTI_TF_TFS_KEY = 'claritas_apex_omni_v10_radar_mtf_tfs_v1';
const STORAGE_RADAR_MULTI_TF_SLOTS_KEY = 'claritas_apex_omni_v10_radar_mtf_slots_v1';
const STORAGE_TF_BY_SYMBOL_KEY = 'claritas_apex_omni_v10_tf_by_symbol_v1';
const LEGACY_STORAGE_KEYS = [
  'claritas_apex_omni_v10_config_v2',
  'claritas_apex_omni_v10_config_v1',
];

const DEEP_VALIDATION_TARGET_BY_TF: Record<OmniV10Timeframe, number> = {
  M1: 20000,
  M5: 12000,
  M15: 8000,
  H1: 5000,
  H4: 3000,
};

const HUNTER_SCAN_TARGET_BY_TF: Record<OmniV10Timeframe, number> = {
  M1: 2000,
  M5: 1200,
  M15: 900,
  H1: 720,
  H4: 480,
};

function loadInitialTimeframeBySymbol(): Record<string, OmniV10Timeframe> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_TF_BY_SYMBOL_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const clean: Record<string, OmniV10Timeframe> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && (OMNI_V10_TIMEFRAMES as readonly string[]).includes(v)) {
        clean[k] = v as OmniV10Timeframe;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function hunterStatusLabel(status: OmniV10HunterStatus | undefined): string {
  switch (status) {
    case 'APROVADO':
      return 'APROVADO';
    case 'SEM_VANTAGEM':
      return 'SEM VANTAGEM';
    default:
      return 'AMOSTRA INSUFICIENTE';
  }
}

function hunterStatusStyle(status: OmniV10HunterStatus | undefined): string {
  switch (status) {
    case 'APROVADO':
      return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    case 'SEM_VANTAGEM':
      return 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300';
    default:
      return 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  }
}

function loadInitialRiskConfig(): OmniV10RiskConfig {
  if (typeof window === 'undefined') return DEFAULT_OMNI_V10_RISK_CONFIG;
  try {
    const savedV3 = window.localStorage.getItem(STORAGE_CONFIG_KEY);
    if (savedV3) {
      return { ...DEFAULT_OMNI_V10_RISK_CONFIG, ...(JSON.parse(savedV3) as Partial<OmniV10RiskConfig>) };
    }
    for (const key of LEGACY_STORAGE_KEYS) {
      const savedLegacy = window.localStorage.getItem(key);
      if (savedLegacy) {
        const legacy = JSON.parse(savedLegacy) as Partial<OmniV10RiskConfig>;
        return {
          ...DEFAULT_OMNI_V10_RISK_CONFIG,
          bankrollUsd: legacy.bankrollUsd ?? DEFAULT_OMNI_V10_RISK_CONFIG.bankrollUsd,
          fixedStakeUsd: legacy.fixedStakeUsd ?? DEFAULT_OMNI_V10_RISK_CONFIG.fixedStakeUsd,
          stakeMode: legacy.stakeMode ?? DEFAULT_OMNI_V10_RISK_CONFIG.stakeMode,
          dailyMaxLossUsd: legacy.dailyMaxLossUsd ?? DEFAULT_OMNI_V10_RISK_CONFIG.dailyMaxLossUsd,
          dailyProfitTargetUsd:
            legacy.dailyProfitTargetUsd ?? DEFAULT_OMNI_V10_RISK_CONFIG.dailyProfitTargetUsd,
          hwmLockMinProfitUsd:
            legacy.hwmLockMinProfitUsd ?? DEFAULT_OMNI_V10_RISK_CONFIG.hwmLockMinProfitUsd,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_OMNI_V10_RISK_CONFIG;
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds()
  ).padStart(2, '0')}`;
}

function verdictStyle(verdict: HunterAssetScanResult['verdict']): string {
  switch (verdict) {
    case 'ELITE':
      return 'text-emerald-600 dark:text-emerald-400 font-semibold';
    case 'APROVADO':
      return 'text-sky-600 dark:text-sky-400 font-medium';
    case 'OBSERVAR':
      return 'text-amber-600 dark:text-amber-400';
    case 'BLOQUEADO':
      return 'text-rose-600 dark:text-rose-400';
  }
}

export function ApexOmniDeskV10({
  initialTab = 'HUNTER',
  initialSymbol = '1HZ25V',
  initialTimeframe,
  initialExecutionMode = 'DERIV_LIVE_PAPER',
  initialRiskConfig,
  initialGovernanceState,
  initialRealCostStore,
  initialLedgerRecords,
  initialRealPilotState,
}: ApexOmniDeskV10Props = {}) {
  // ---- Estado Principal ----
  const [executionMode, setExecutionMode] = useState<OmniV10ExecutionMode>(initialExecutionMode);
  const [realModeConfirmed, setRealModeConfirmed] = useState(false);
  // Piloto Real: estado persistente (nunca zera por dia, recarga, preset ou versão) + confirmação explícita por sessão (nunca persistida)
  // Fixa stake US$ 1 e 1 posição simultânea (preservando integralmente os contadores persistidos)
  const [realPilotState, setRealPilotState] = useState<PersistedRealPilotState>(() =>
    enforceFixedRealPilotConfig(initialRealPilotState ?? loadPersistedRealPilotState())
  );
  const [realPilotConfirmed, setRealPilotConfirmed] = useState(false);
  const [pendingPortfolioVerification, setPendingPortfolioVerification] =
    useState<UnknownBuyPortfolioVerificationPending | null>(null);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(initialSymbol);
  const [timeframeBySymbol, setTimeframeBySymbol] = useState<Record<string, OmniV10Timeframe>>(() =>
    loadInitialTimeframeBySymbol()
  );
  const [selectedTimeframe, setSelectedTimeframe] = useState<OmniV10Timeframe>(
    () => initialTimeframe ?? loadInitialTimeframeBySymbol()[initialSymbol] ?? 'M1'
  );
  const [mtfCandlesByTf, setMtfCandlesByTf] = useState<
    Partial<Record<OmniV10Timeframe, RawOhlcCandle[]>>
  >({});
  const [mtfLoading, setMtfLoading] = useState(false);
  const [customSymbolInput, setCustomSymbolInput] = useState<string>('');
  const [liveActiveSymbols, setLiveActiveSymbols] = useState<DerivActiveSymbolItem[]>([]);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialTab);
  const [armed, setArmed] = useState(false);
  const [dataSource, setDataSource] = useState<OmniV10DataSource>('DERIV_WS');
  const [credsStatus, setCredsStatus] = useState<DerivAuthCheckStatus>({
    hasDemoCreds: false,
    hasRealCreds: false,
  });

  // ---- Fase C: Custos reais medidos (spread mediano/p75 + comissão real Deriv) ----
  const [realCostStore, setRealCostStore] = useState<RealCostStore>(
    () => initialRealCostStore ?? loadRealCostStore()
  );

  useEffect(() => {
    saveRealCostStore(realCostStore);
  }, [realCostStore]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_TF_BY_SYMBOL_KEY, JSON.stringify(timeframeBySymbol));
    } catch {
      // ignore storage errors
    }
  }, [timeframeBySymbol]);

  // ---- Overlays do Gráfico ----
  const [showKalman, setShowKalman] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showKeltner, setShowKeltner] = useState(true);
  const [showBreakouts, setShowBreakouts] = useState(true);

  // ---- Configuração de Risco & Governança ----
  const [riskConfig, setRiskConfig] = useState<OmniV10RiskConfig>(
    () => initialRiskConfig ?? loadInitialRiskConfig()
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(riskConfig));
    } catch {
      // ignore
    }
  }, [riskConfig]);

  // ---- Fase 2: Estado de Governança Adaptativa (Campeão/CUSUM/Versionamento/Gate Real) ----
  const [governanceState, setGovernanceState] = useState<AdaptiveGovernanceState>(
    () => initialGovernanceState ?? loadAdaptiveGovernanceState(initialRiskConfig ?? loadInitialRiskConfig())
  );
  const [ledgerCount, setLedgerCount] = useState<number>(initialLedgerRecords?.length ?? 0);
  const [recentLedgerRecords, setRecentLedgerRecords] = useState<OmniV10SignalLedgerRecord[]>(
    () => initialLedgerRecords ?? []
  );

  useEffect(() => {
    saveAdaptiveGovernanceState(governanceState);
  }, [governanceState]);

  useEffect(() => {
    void omniV10SignalLedger.count().then(setLedgerCount).catch(() => {});
    if (!initialLedgerRecords) {
      void omniV10SignalLedger
        .exportRecent(500)
        .then((recs) => {
          if (recs.length > 0) setRecentLedgerRecords(recs);
        })
        .catch(() => {});
    }
  }, [initialLedgerRecords]);

  // ---- Fase 0.3: Alertas críticos de contratos que falharam no sell ----
  const [unclosedBrokerAlerts, setUnclosedBrokerAlerts] = useState<
    Array<{ contractId: number; symbol: string; error: string }>
  >([]);

  // ---- Dados de Mercado ----
  const [rawCandles, setRawCandles] = useState<RawOhlcCandle[]>([]);
  const [recentTicks, setRecentTicks] = useState<OmniV10Tick[]>([]);
  const [lastTick, setLastTick] = useState<OmniV10Tick | null>(null);
  const lastTickRef = useRef<OmniV10Tick | null>(null);

  // ---- Conta, Posições, Histórico, Arena & Logs ----
  const [account, setAccount] = useState<OmniV10AccountState>(() => {
    const initialBankroll = riskConfig.bankrollUsd;
    const persisted = loadPersistedRiskState(buildRiskAccountKey(executionMode, null));
    return {
      mode: executionMode,
      connectionState: 'CONNECTING',
      loginId: null,
      currency: 'USD',
      balanceUsd: initialBankroll,
      equityUsd: initialBankroll,
      floatingPnlUsd: 0,
      realizedDailyPnlUsd: persisted.realizedDailyPnlUsd,
      sessionPeakPnlUsd: persisted.sessionPeakPnlUsd,
      hwmFloorUsd: persisted.hwmFloorUsd,
      pingMs: 0,
      lastError: null,
    };
  });

  const [positions, setPositions] = useState<OmniV10Position[]>([]);
  const [closedTrades, setClosedTrades] = useState<OmniV10ClosedTrade[]>([]);
  const [equityCurve, setEquityCurve] = useState<OmniV10EquityPoint[]>(() => [
    {
      step: 0,
      timestamp: Date.now(),
      equityUsd: riskConfig.bankrollUsd,
      hwmFloorUsd: null,
    },
  ]);
  const [shadowVariants, setShadowVariants] = useState<OmniV10ShadowVariant[]>(() =>
    createInitialV10ShadowVariants('1HZ25V')
  );
  const [liveMultipliersBySymbol, setLiveMultipliersBySymbol] = useState<Record<string, number[]>>({});
  const [logs, setLogs] = useState<OmniV10DecisionLog[]>([]);
  const [logFilter, setLogFilter] = useState<'ALL' | OmniV10DecisionLog['level']>('ALL');

  // ---- Fase 0.6: Governador de Cooldown & Travas Persistentes por Conta/Dia UTC ----
  const initialPersistedRisk = useMemo(
    () => loadPersistedRiskState(buildRiskAccountKey('DERIV_LIVE_PAPER', null)),
    []
  );
  const [consecutiveLosses, setConsecutiveLosses] = useState(initialPersistedRisk.consecutiveLosses);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(initialPersistedRisk.cooldownUntil);
  const [cooldownNowMs, setCooldownNowMs] = useState<number>(() => Date.now());
  const [hardLockReason, setHardLockReason] = useState<string | null>(initialPersistedRisk.hardLockReason);
  const [activeUtcDay, setActiveUtcDay] = useState<string>(() => getUtcDayKey());

  const currentAccountKey = useMemo(
    () => buildRiskAccountKey(executionMode, account.loginId),
    [executionMode, account.loginId]
  );

  // Recarrega travas persistidas quando a conta/modo ou o dia UTC muda (NUNCA zera no mesmo dia UTC!)
  useEffect(() => {
    const loaded = loadPersistedRiskState(currentAccountKey);
    setAccount((prev) => ({
      ...prev,
      realizedDailyPnlUsd: loaded.realizedDailyPnlUsd,
      sessionPeakPnlUsd: loaded.sessionPeakPnlUsd,
      hwmFloorUsd: loaded.hwmFloorUsd,
    }));
    setHardLockReason(loaded.hardLockReason);
    setConsecutiveLosses(loaded.consecutiveLosses);
    setCooldownUntil(loaded.cooldownUntil);
  }, [currentAccountKey, activeUtcDay]);

  // Verifica virada de dia UTC a cada 30s
  useEffect(() => {
    const id = setInterval(() => {
      const today = getUtcDayKey();
      setActiveUtcDay((prev) => (prev !== today ? today : prev));
    }, 30_000);
    return () => clearInterval(id);
  }, []);

  // Ticker de 1 segundo ativo SOMENTE durante cooldown
  useEffect(() => {
    if (!cooldownUntil) return;
    setCooldownNowMs(Date.now());
    const id = setInterval(() => {
      const now = Date.now();
      setCooldownNowMs(now);
      if (now >= cooldownUntil) {
        setCooldownUntil(null);
        setConsecutiveLosses(0);
      }
    }, 1000);
    return () => clearInterval(id);
  }, [cooldownUntil]);

  // ---- Estado do Caçador Multi-Ativos OOS & Validação Profunda 20k M1 (Fase 1.6) ----
  const [hunterFilter, setHunterFilter] = useState<HunterFilterClass>('SYNTH_24X7');
  const [hunterResults, setHunterResults] = useState<HunterAssetScanResult[]>([]);
  const [hunterScanning, setHunterScanning] = useState(false);
  const [hunterProgress, setHunterProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [hunterSearch, setHunterSearch] = useState('');
  const [deepValidation, setDeepValidation] = useState<{
    running: boolean;
    loaded: number;
    target: number;
    result: HunterAssetScanResult | null;
    error: string | null;
  }>({ running: false, loaded: 0, target: 20000, result: null, error: null });
  const [manualOrderFeedback, setManualOrderFeedback] = useState<{
    tone: 'error' | 'success';
    message: string;
  } | null>(null);

  // ---- Radar Simultâneo (Top 8 Single-TF em Real/Piloto · Multi-Timeframe até 16 vagas em Paper/Demo) ----
  const [radarSymbols, setRadarSymbols] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(STORAGE_RADAR_SYMBOLS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const cleaned = Array.from(
              new Set(parsed.filter((s): s is string => typeof s === 'string' && s.trim().length > 0))
            ).slice(0, MAX_RADAR_WATCHLIST_SLOTS);
            if (cleaned.length > 0) return cleaned;
          }
        }
      } catch {
        // fallback para defaults diversificados
      }
    }
    return selectTopPromisingRadarAssets({ hunterResults: [] });
  });
  const [radarMultiTimeframes, setRadarMultiTimeframes] = useState<OmniV10Timeframe[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(STORAGE_RADAR_MULTI_TF_TFS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            return sanitizeMultiTfTimeframes(parsed as OmniV10Timeframe[]);
          }
        }
      } catch {
        // fallback padrão
      }
    }
    return [...DEFAULT_RADAR_MULTI_TF_TIMEFRAMES];
  });
  const [radarMultiTfSlots, setRadarMultiTfSlots] = useState<OmniV10RadarSlotSpec[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = window.localStorage.getItem(STORAGE_RADAR_MULTI_TF_SLOTS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            const valid: OmniV10RadarSlotSpec[] = [];
            const seen = new Set<string>();
            for (const item of parsed) {
              if (
                item &&
                typeof item === 'object' &&
                typeof (item as { symbol?: unknown }).symbol === 'string' &&
                RADAR_MULTI_TF_ALLOWED_TIMEFRAMES.includes(
                  (item as { timeframe?: OmniV10Timeframe }).timeframe as OmniV10Timeframe
                )
              ) {
                const sym = (item as { symbol: string }).symbol.trim();
                const tf = (item as { timeframe: OmniV10Timeframe }).timeframe;
                const key = buildRadarSlotKey(sym, tf);
                if (sym && !seen.has(key)) {
                  seen.add(key);
                  valid.push({ symbol: sym, timeframe: tf });
                }
              }
            }
            if (valid.length > 0) return valid.slice(0, MAX_RADAR_MULTI_TF_SLOTS);
          }
        }
      } catch {
        // fallback padrão
      }
    }
    return selectMultiTimeframeRadarSlots({
      hunterResults: [],
      timeframes: DEFAULT_RADAR_MULTI_TF_TIMEFRAMES,
      maxSlots: MAX_RADAR_MULTI_TF_SLOTS,
    });
  });
  const [radarMonitoringEnabled, setRadarMonitoringEnabled] = useState<boolean>(
    typeof WebSocket !== 'undefined'
  );
  // Segurança: execução orquestrada SEMPRE inicia desligada em nova sessão
  const [radarAutoExecute, setRadarAutoExecute] = useState<boolean>(false);
  const [radarFeedState, setRadarFeedState] = useState<RadarFeedConnectionState>('IDLE');
  const [radarSubscriptionStats, setRadarSubscriptionStats] =
    useState<RadarFeedSubscriptionStats | null>(null);
  const [radarSlotsByKey, setRadarSlotsByKey] = useState<Record<string, OmniV10RadarSlotState>>({});

  const isRadarMultiTfActive = isMultiTimeframeRadarAllowed(executionMode);

  const effectiveRadarSlotSpecs = useMemo<OmniV10RadarSlotSpec[]>(() => {
    if (isRadarMultiTfActive) {
      return radarMultiTfSlots.slice(0, MAX_RADAR_MULTI_TF_SLOTS);
    }
    return radarSymbols
      .slice(0, MAX_RADAR_WATCHLIST_SLOTS)
      .map((symbol) => ({ symbol, timeframe: selectedTimeframe }));
  }, [isRadarMultiTfActive, radarMultiTfSlots, radarSymbols, selectedTimeframe]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_RADAR_SYMBOLS_KEY, JSON.stringify(radarSymbols));
    } catch {
      // ignora quota de localStorage
    }
  }, [radarSymbols]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        STORAGE_RADAR_MULTI_TF_TFS_KEY,
        JSON.stringify(radarMultiTimeframes)
      );
    } catch {
      // ignora quota de localStorage
    }
  }, [radarMultiTimeframes]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        STORAGE_RADAR_MULTI_TF_SLOTS_KEY,
        JSON.stringify(radarMultiTfSlots)
      );
    } catch {
      // ignora quota de localStorage
    }
  }, [radarMultiTfSlots]);

  useEffect(() => {
    setManualOrderFeedback(null);
  }, [selectedSymbol, selectedTimeframe, executionMode]);

  // ---- Refs estáveis para callbacks de alta frequência ----
  const bridgeRef = useRef<OmniV10DerivBridge | null>(null);
  const radarFeedRef = useRef<OmniV10MultiAssetRadarFeed | null>(null);
  const radarAutoExecuteRef = useRef(radarAutoExecute);
  const radarInFlightSymbolsRef = useRef<Set<string>>(new Set());
  const radarInFlightTimeframeBySymbolRef = useRef<Map<string, OmniV10Timeframe>>(new Map());
  const radarInFlightRiskBySymbolRef = useRef<Map<string, number>>(new Map());
  const radarInFlightClassesRef = useRef<Map<string, OmniV10AssetClass>>(new Map());
  const lastExecutedBarBySymbolRef = useRef<Map<string, string>>(new Map());
  const lastCloseAtBySymbolRef = useRef<Map<string, number>>(new Map());
  const activeRadarSlotKeysRef = useRef<Set<string>>(new Set());
  const latestChartAtrRef = useRef<number | null>(null);
  const hunterResultsRef = useRef(hunterResults);
  const riskConfigRef = useRef(riskConfig);
  const governanceRef = useRef(governanceState);
  const armedRef = useRef(armed);
  const realModeConfirmedRef = useRef(realModeConfirmed);
  const realPilotStateRef = useRef(realPilotState);
  const realPilotConfirmedRef = useRef(realPilotConfirmed);
  const executionModeRef = useRef(executionMode);
  const selectedSymbolRef = useRef(selectedSymbol);
  const selectedTimeframeRef = useRef(selectedTimeframe);
  const timeframeBySymbolRef = useRef(timeframeBySymbol);
  const realCostStoreRef = useRef(realCostStore);
  const testedTimeframesRef = useRef<Set<OmniV10Timeframe>>(new Set([selectedTimeframe]));
  const spreadSampleTickCounterRef = useRef(0);
  const recordedContractCommissionIdsRef = useRef<Set<number>>(new Set());
  const positionsRef = useRef(positions);
  const closedTradesRef = useRef(closedTrades);
  const accountRef = useRef(account);
  const hardLockRef = useRef(hardLockReason);
  const cooldownUntilRef = useRef(cooldownUntil);
  const consecutiveLossesRef = useRef(consecutiveLosses);
  const rawCandlesRef = useRef(rawCandles);
  const recentTicksRef = useRef(recentTicks);
  const liveMultipliersRef = useRef(liveMultipliersBySymbol);
  const liveActiveSymbolsRef = useRef(liveActiveSymbols);
  const dataSourceRef = useRef<OmniV10DataSource>(dataSource);
  const lastEntryBarRef = useRef<number>(0);
  const lastEvaluatedClosedBarTsRef = useRef<number>(0);
  const lastCloseAtRef = useRef<number>(0);
  const lastCloseBarTsRef = useRef<number>(0);
  const closingPositionIdsRef = useRef<Set<string>>(new Set());
  const contractSellGuardRef = useRef(createSingleFlightContractSellGuard());
  const hunterAbortRef = useRef<AbortController | null>(null);
  const deepAbortRef = useRef<AbortController | null>(null);
  const mtfAbortRef = useRef<AbortController | null>(null);
  const orderInFlightRef = useRef(false);
  // Fila do Radar: velas fecham juntas; cada sinal espera a ordem anterior em vez de ser descartado
  const radarQueueRef = useRef<Promise<void>>(Promise.resolve());
  const radarAtrBySlotRef = useRef<Map<string, number>>(new Map());
  const pendingPortfolioVerificationRef = useRef<UnknownBuyPortfolioVerificationPending | null>(
    pendingPortfolioVerification
  );
  const reconcilingPilotContractsRef = useRef(false);
  const verifyingUnknownBuyRef = useRef(false);
  const verifyUnknownBuyCallbackRef = useRef<() => Promise<void>>(async () => {});

  radarAutoExecuteRef.current = radarAutoExecute;
  hunterResultsRef.current = hunterResults;
  riskConfigRef.current = riskConfig;
  governanceRef.current = governanceState;
  armedRef.current = armed;
  realModeConfirmedRef.current = realModeConfirmed;
  realPilotStateRef.current = realPilotState;
  realPilotConfirmedRef.current = realPilotConfirmed;
  pendingPortfolioVerificationRef.current = pendingPortfolioVerification;
  executionModeRef.current = executionMode;
  selectedSymbolRef.current = selectedSymbol;
  selectedTimeframeRef.current = selectedTimeframe;
  timeframeBySymbolRef.current = timeframeBySymbol;
  realCostStoreRef.current = realCostStore;
  positionsRef.current = positions;
  closedTradesRef.current = closedTrades;
  accountRef.current = account;
  hardLockRef.current = hardLockReason;
  cooldownUntilRef.current = cooldownUntil;
  consecutiveLossesRef.current = consecutiveLosses;
  rawCandlesRef.current = rawCandles;
  recentTicksRef.current = recentTicks;
  liveMultipliersRef.current = liveMultipliersBySymbol;
  liveActiveSymbolsRef.current = liveActiveSymbols;
  dataSourceRef.current = dataSource;

  const activeSymbolsByCode = useMemo(() => {
    const map = new Map<string, DerivActiveSymbolItem>();
    for (const item of liveActiveSymbols) {
      map.set(item.symbol, item);
    }
    return map;
  }, [liveActiveSymbols]);

  const baseSpec = useMemo(
    () =>
      resolveOmniV10AssetSpec(
        selectedSymbol,
        activeSymbolsByCode.get(selectedSymbol),
        liveMultipliersBySymbol[selectedSymbol]
      ),
    [selectedSymbol, activeSymbolsByCode, liveMultipliersBySymbol]
  );

  // Fase C: aplica spread p75 real e comissão real medida quando disponíveis; caso contrário mantém estimativa com aviso
  const resolvedCostInfo = useMemo(
    () => resolveEffectiveAssetSpecWithRealCosts(baseSpec, realCostStore),
    [baseSpec, realCostStore]
  );
  const spec = resolvedCostInfo.specWithRealCosts;
  const activeAssetCostProfile = resolvedCostInfo.costProfile;

  // Catálogo agrupado para o seletor universal (todos os ativos reais Deriv ou universo padrão)
  const groupedAssetOptions = useMemo(() => {
    const specs =
      liveActiveSymbols.length > 0
        ? liveActiveSymbols
            .filter((item) => !item.isTradingSuspended)
            .map((item) => resolveOmniV10AssetSpec(item.symbol, item, liveMultipliersBySymbol[item.symbol]))
        : OMNI_V10_ASSET_UNIVERSE;

    const groups: Array<{ label: string; assetClass: OmniV10AssetClass; items: typeof specs }> = [
      { label: 'Sintéticos 1s (24/7)', assetClass: 'SYNTH_1S', items: [] },
      { label: 'Sintéticos Clássicos (24/7)', assetClass: 'SYNTH_CLASSIC', items: [] },
      { label: 'Forex', assetClass: 'FOREX', items: [] },
      { label: 'Ouro, Commodities & Cripto', assetClass: 'METALS_CRYPTO', items: [] },
      { label: 'Índices & Outros Deriv', assetClass: 'INDICES_OTHER', items: [] },
    ];

    for (const item of specs) {
      const target = groups.find((g) => g.assetClass === item.assetClass) ?? groups[groups.length - 1];
      target.items.push(item);
    }

    if (!specs.some((s) => s.symbol === selectedSymbol)) {
      groups[groups.length - 1].items.unshift(spec);
    }

    return groups.filter((g) => g.items.length > 0);
  }, [liveActiveSymbols, liveMultipliersBySymbol, selectedSymbol, spec]);

  const availableRadarSymbols = useMemo(
    () =>
      groupedAssetOptions.flatMap((group) =>
        group.items.map((item) => ({
          symbol: item.symbol,
          shortLabel: item.shortLabel,
        }))
      ),
    [groupedAssetOptions]
  );

  const enrichedCandles: OmniV10Candle[] = useMemo(
    () => enrichOmniV10Candles(rawCandles.slice(-260), 14, 20, 1.8, selectedTimeframe),
    [rawCandles, selectedTimeframe]
  );

  const telemetry = useMemo(
    () => computeOmniV10Telemetry(enrichedCandles, recentTicks, spec, riskConfig),
    [enrichedCandles, recentTicks, spec, riskConfig]
  );

  // Fase B: Matriz custo/stop nos 5 timeframes (M1, M5, M15, H1, H4) — apenas diagnóstica, NUNCA troca timeframe automaticamente
  const timeframeCostMatrix = useMemo(() => {
    const merged: Partial<Record<OmniV10Timeframe, RawOhlcCandle[]>> = {
      ...mtfCandlesByTf,
      ...(rawCandles.length >= 22 ? { [selectedTimeframe]: rawCandles } : {}),
    };
    return computeTimeframeCostMatrix({
      candlesByTimeframe: merged,
      spec: baseSpec,
      config: riskConfig,
      realCostStore,
    });
  }, [mtfCandlesByTf, rawCandles, selectedTimeframe, baseSpec, riskConfig, realCostStore]);

  // Fase B: Seleção de multiplicador coerente para stops maiores (bloqueia se nenhum couber)
  const coherentMultiplierCheck = useMemo(() => {
    const refPrice = Math.max(lastTick?.mid ?? spec.fallbackBasePrice, 1e-6);
    const stopDist = telemetry.atr * riskConfig.atrStopMult;
    const tpDist = telemetry.atr * riskConfig.atrTakeProfitMult;
    const refStake = Math.max(DERIV_MIN_MULTIPLIER_STAKE_USD, riskConfig.fixedStakeUsd);
    if (riskConfig.multiplierOverride > 0) {
      const estComm = refStake * riskConfig.multiplierOverride * (spec.estimatedCommissionBps / 10000);
      const coh = computeCoherentMultiplierLimits({
        stakeUsd: refStake,
        multiplier: riskConfig.multiplierOverride,
        entryPrice: refPrice,
        stopDistancePts: stopDist,
        takeProfitDistancePts: tpDist,
        commissionUsd: estComm,
      });
      return {
        multiplier: riskConfig.multiplierOverride,
        coherent: coh.accepted,
        rejectReason: coh.rejectReason,
      };
    }
    const found = findCoherentMultiplier({
      spec,
      stakeUsd: refStake,
      entryPrice: refPrice,
      stopDistancePts: stopDist,
      takeProfitDistancePts: tpDist,
      overrideMultiplier: 0,
    });
    if (found.multiplier !== null) {
      return { multiplier: found.multiplier, coherent: true, rejectReason: null };
    }
    return {
      multiplier: selectOptimalMultiplier(spec, refPrice, stopDist, 0),
      coherent: false,
      rejectReason:
        found.reason ?? 'Nenhum multiplicador suportado mantém o stop coerente neste timeframe.',
    };
  }, [
    lastTick?.mid,
    spec,
    telemetry.atr,
    riskConfig.atrStopMult,
    riskConfig.atrTakeProfitMult,
    riskConfig.fixedStakeUsd,
    riskConfig.multiplierOverride,
  ]);

  const currentRecommendedMultiplier = coherentMultiplierCheck.multiplier;

  // Fase 2: Versão campeã ativa (necessária para contagem por quarteto e Gate Real)
  const activeChampionVersion = useMemo(
    () =>
      governanceState.versions.find((v) => v.versionId === governanceState.championVersionId) ??
      governanceState.versions[0],
    [governanceState.versions, governanceState.championVersionId]
  );

  // Fase A + Fase B: Amostra isolada do quarteto (versão, ativo, estratégia, timeframe) para Modo Coleta vs. Kelly
  const activeStrategyForSizing = useMemo(() => {
    if (telemetry.recommendedStrategy !== 'WAIT') return telemetry.recommendedStrategy;
    if (activeChampionVersion?.oosStrategy) return activeChampionVersion.oosStrategy;
    return 'TREND_KALMAN_BREAKOUT' as const;
  }, [telemetry.recommendedStrategy, activeChampionVersion?.oosStrategy]);

  const activeTrioSample = useMemo(
    () =>
      getTrioSampleForSizing({
        executionMode,
        version: activeChampionVersion,
        closedTrades,
        symbol: selectedSymbol,
        strategy: activeStrategyForSizing,
        timeframe: selectedTimeframe,
      }),
    [executionMode, activeChampionVersion, closedTrades, selectedSymbol, activeStrategyForSizing, selectedTimeframe]
  );

  const kellySnapshot = useMemo(() => {
    const refPrice = Math.max(lastTick?.mid ?? spec.fallbackBasePrice, 1e-6);
    const stopPct = (telemetry.atr * riskConfig.atrStopMult) / refPrice;
    const commPct = spec.estimatedCommissionBps / 10000;
    return computeBayesianKellySnapshot(closedTrades, account.balanceUsd, riskConfig, {
      multiplier: currentRecommendedMultiplier,
      stopPct,
      commissionPct: commPct,
      netRSeriesOverride: activeTrioSample.trioNetRSeries,
    });
  }, [
    closedTrades,
    account.balanceUsd,
    riskConfig,
    lastTick?.mid,
    spec.fallbackBasePrice,
    spec.estimatedCommissionBps,
    telemetry.atr,
    currentRecommendedMultiplier,
    activeTrioSample.trioNetRSeries,
  ]);

  const activeTrioSizing = useMemo(() => {
    const refPrice = Math.max(lastTick?.mid ?? spec.fallbackBasePrice, 1e-6);
    const stopPct = (telemetry.atr * riskConfig.atrStopMult) / refPrice;
    const commPct = spec.estimatedCommissionBps / 10000;
    return resolveTrioSizingMode({
      executionMode,
      stakeMode: riskConfig.stakeMode,
      trioSampleCount: activeTrioSample.sampleCount,
      collectionMinTrades: riskConfig.collectionMinTrades ?? DEFAULT_COLLECTION_MIN_TRADES,
      kellyQuarterFraction: kellySnapshot.quarterKellyFraction,
      bankrollUsd: account.balanceUsd,
      fixedStakeUsd: riskConfig.fixedStakeUsd,
      multiplier: currentRecommendedMultiplier,
      stopPct,
      commissionPct: commPct,
      minDerivStakeUsd: DERIV_MIN_MULTIPLIER_STAKE_USD,
    });
  }, [
    executionMode,
    riskConfig.stakeMode,
    riskConfig.collectionMinTrades,
    riskConfig.fixedStakeUsd,
    riskConfig.atrStopMult,
    activeTrioSample.sampleCount,
    kellySnapshot.quarterKellyFraction,
    account.balanceUsd,
    currentRecommendedMultiplier,
    lastTick?.mid,
    spec.fallbackBasePrice,
    spec.estimatedCommissionBps,
    telemetry.atr,
  ]);

  // Fase 1.4: Exposição real em USD no modo Stake Fixo (incluindo comissão estimada/medida)
  const fixedStakeRealRiskUsd = useMemo(() => {
    const refPrice = Math.max(lastTick?.mid ?? spec.fallbackBasePrice, 1e-6);
    const stopDist = telemetry.atr * riskConfig.atrStopMult;
    const estCommissionUsd =
      riskConfig.fixedStakeUsd * currentRecommendedMultiplier * (spec.estimatedCommissionBps / 10000);
    return computeFixedStakeRiskUsd({
      stakeUsd: riskConfig.fixedStakeUsd,
      multiplier: currentRecommendedMultiplier,
      entryPrice: refPrice,
      stopDistancePts: stopDist,
      commissionUsd: estCommissionUsd,
    });
  }, [
    riskConfig.fixedStakeUsd,
    riskConfig.atrStopMult,
    currentRecommendedMultiplier,
    lastTick?.mid,
    spec.fallbackBasePrice,
    spec.estimatedCommissionBps,
    telemetry.atr,
  ]);

  // Fase 1.3 + Fase C: Estimativa em tempo real da razão custo / stop no painel Raio-X
  const liveCostToStopRatio = useMemo(() => {
    const refPrice = Math.max(lastTick?.mid ?? spec.fallbackBasePrice, 1e-6);
    const stopPct = (telemetry.atr * riskConfig.atrStopMult) / refPrice;
    if (stopPct <= 0) return 0;
    const commPct = spec.estimatedCommissionBps / 10000;
    const spreadPct = telemetry.spreadBps / 10000;
    const slipRoundTripPct = (riskConfig.paperSlippageBps * 2) / 10000;
    return (commPct + spreadPct + slipRoundTripPct) / stopPct;
  }, [
    lastTick?.mid,
    spec.fallbackBasePrice,
    spec.estimatedCommissionBps,
    telemetry.atr,
    telemetry.spreadBps,
    riskConfig.atrStopMult,
    riskConfig.paperSlippageBps,
  ]);

  const openRiskSummary = useMemo(() => computeTotalOpenRiskUsd(positions), [positions]);
  const effectiveMaxOpenRiskUsd = useMemo(
    () => resolveEffectiveMaxOpenRiskUsd(riskConfig),
    [riskConfig]
  );
  const assetTimeframePerformance = useMemo(
    () => buildAssetTimeframePerformanceTable(closedTrades),
    [closedTrades]
  );
  const openPositionTimeframeBySymbol = useMemo(() => {
    const out: Record<string, OmniV10Timeframe> = {};
    for (const p of positions) {
      if (p.timeframe) out[p.symbol] = p.timeframe;
    }
    return out;
  }, [positions]);

  // Fase E: Painel "Por que não operei" (histórico do ledger + restrições medidas ao vivo)
  const whyNotTradedSummary = useMemo(
    () => buildWhyNotTradedSummary(recentLedgerRecords, riskConfig),
    [recentLedgerRecords, riskConfig]
  );

  const liveConstraints = useMemo(
    () =>
      buildLiveConstraintSnapshots({
        telemetry,
        liveCostToStopRatio,
        activeTrioSizing,
        kellySnapshot,
        hardLockReason,
        connectionState: account.connectionState,
        dataSource,
        config: riskConfig,
        armed,
        championStatus: governanceState.championStatus,
        totalOpenRiskUsd: openRiskSummary.totalOpenRiskUsd,
        maxOpenRiskUsd: effectiveMaxOpenRiskUsd,
        openPositionsCount: positions.length,
        effectiveMaxPositions:
          executionMode === 'DERIV_API_REAL_PILOT'
            ? REAL_PILOT_FIXED_MAX_POSITIONS
            : riskConfig.maxConcurrentPositions,
      }),
    [
      telemetry,
      liveCostToStopRatio,
      activeTrioSizing,
      kellySnapshot,
      hardLockReason,
      account.connectionState,
      dataSource,
      riskConfig,
      armed,
      governanceState.championStatus,
      openRiskSummary.totalOpenRiskUsd,
      effectiveMaxOpenRiskUsd,
      positions.length,
      executionMode,
    ]
  );

  const realModeGate = useMemo(() => {
    const targetStrategy =
      telemetry.recommendedStrategy === 'WAIT' ? undefined : telemetry.recommendedStrategy;
    const check = evaluateRealModeGate(activeChampionVersion, governanceState.demoTradesRequired, {
      symbol: selectedSymbol,
      strategy: targetStrategy,
      timeframe: selectedTimeframe,
    });
    const trioStats = getDemoTrioStats(
      activeChampionVersion,
      selectedSymbol,
      targetStrategy ?? activeChampionVersion?.oosStrategy ?? undefined,
      selectedTimeframe
    );
    return {
      eligible: check.eligible,
      reason: check.reason,
      demoTradesCompleted: trioStats.tradesCount,
      demoTradesRequired: governanceState.demoTradesRequired,
      oosValidated: Boolean(activeChampionVersion?.oosValidated),
      oosSymbol: activeChampionVersion?.oosSymbol ?? null,
      oosStrategy: activeChampionVersion?.oosStrategy ?? null,
      oosTimeframe: activeChampionVersion?.oosTimeframe ?? null,
      demoLowerCiR: trioStats.lowerCiR,
    };
  }, [
    activeChampionVersion,
    governanceState.demoTradesRequired,
    selectedSymbol,
    selectedTimeframe,
    telemetry.recommendedStrategy,
  ]);

  // Fase 0.1 + 1.2 + 1.6: Métricas de sessão computam ESTRITAMENTE trades em dados reais (DERIV_WS),
  // vitória estritamente pnlUsd > 0 e PF honesto (nunca 3.50 inventado).
  const sessionMetrics = useMemo(() => {
    const realTrades = closedTrades.filter((t) => t.dataSource === 'DERIV_WS');
    const total = realTrades.length;
    if (total === 0) {
      return {
        total: 0,
        wins: 0,
        winRate: 0,
        profitFactor: null as number | null,
        profitFactorLabel: 'sem trades (n=0)',
        expectancyR: 0,
        totalPnl: 0,
      };
    }
    let wins = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let sumR = 0;
    let totalPnl = 0;
    for (const t of realTrades) {
      if (t.pnlUsd > 0) {
        wins += 1;
        grossWin += t.pnlUsd;
      } else if (t.pnlUsd < 0) {
        grossLoss += Math.abs(t.pnlUsd);
      }
      sumR += t.rMultiple;
      totalPnl += t.pnlUsd;
    }
    const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : null;
    const profitFactorLabel = formatProfitFactorLabel(profitFactor, total, grossWin);
    return {
      total,
      wins,
      winRate: (wins / total) * 100,
      profitFactor,
      profitFactorLabel,
      expectancyR: sumR / total,
      totalPnl,
    };
  }, [closedTrades]);

  const pushLog = useCallback(
    (level: OmniV10DecisionLog['level'], symbol: string, message: string, meta?: string) => {
      const entry: OmniV10DecisionLog = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: Date.now(),
        level,
        symbol,
        message,
        meta,
      };
      setLogs((prev) => [entry, ...prev].slice(0, MAX_LOGS));
    },
    []
  );

  // ---- Verifica credenciais Deriv já configuradas no Claritas ----
  useEffect(() => {
    void checkClaritasDerivCredentials().then(setCredsStatus);
  }, []);

  // ---- Fechamento unificado de posição (Fase 0.3 + 0.6 + 1.2 + Fase 2) ----
  const finalizeClosedPosition = useCallback(
    (
      pos: OmniV10Position,
      exitPrice: number,
      reason: OmniV10ClosedTrade['closeReason'],
      brokerPnlOverride?: number
    ) => {
      // Proteção anti-duplicação contra rajadas de ticks WebSocket em milissegundos
      if (closingPositionIdsRef.current.has(pos.id)) return;
      closingPositionIdsRef.current.add(pos.id);
      positionsRef.current = positionsRef.current.filter((p) => p.id !== pos.id);
      const closedNow = Date.now();
      const posTimeframe: OmniV10Timeframe = pos.timeframe ?? selectedTimeframeRef.current;
      const posBarMs = getTimeframeBarDurationMs(posTimeframe);
      lastCloseAtRef.current = closedNow;
      lastCloseBarTsRef.current = Math.floor(closedNow / posBarMs) * posBarMs;

      const cfg = riskConfigRef.current;
      let finalPnl: number;
      let effectiveExitPrice = exitPrice;
      let rMultiple: number;
      let grossRMultiple: number | undefined;
      let costR: number | undefined;

      if (pos.mode === 'DERIV_LIVE_PAPER') {
        // Fase 1.5: Fechamento unificado com slippage de saída e R líquido idêntico ao Walk-Forward OOS
        const simClosed = closeUnifiedSimulatedPosition({
          position: pos,
          rawExitPrice: exitPrice,
          closedAt: closedNow,
          closeReason: reason,
          config: cfg,
        });
        finalPnl = simClosed.pnlUsd;
        effectiveExitPrice = simClosed.exitPrice;
        rMultiple = simClosed.rMultiple;
        grossRMultiple = simClosed.grossRMultiple;
        costR = simClosed.costR;
      } else {
        const computed = computeMultiplierPnlUsd({
          side: pos.side,
          stakeUsd: pos.stakeUsd,
          multiplier: pos.multiplier,
          entryPrice: pos.entryPrice,
          currentPrice: exitPrice,
          commissionUsd: pos.commissionUsd,
        });
        finalPnl =
          typeof brokerPnlOverride === 'number' && Number.isFinite(brokerPnlOverride)
            ? Number(brokerPnlOverride.toFixed(2))
            : computed.pnlUsd;
        // Fase 1.2: R líquido real = pnlUsd / plannedRiskUsd (incluindo comissão)
        rMultiple = computeNetRMultiple({ pnlUsd: finalPnl, plannedRiskUsd: pos.plannedRiskUsd });
        const denom = Math.max(pos.plannedRiskUsd, 1e-6);
        costR = Number((pos.commissionUsd / denom).toFixed(4));
        grossRMultiple = Number(((finalPnl + pos.commissionUsd) / denom).toFixed(4));
      }

      if (pos.contractId) {
        setUnclosedBrokerAlerts((prev) => prev.filter((a) => a.contractId !== pos.contractId));
      }

      const closed: OmniV10ClosedTrade = {
        id: pos.id,
        contractId: pos.contractId,
        symbol: pos.symbol,
        timeframe: posTimeframe,
        side: pos.side,
        mode: pos.mode,
        dataSource: pos.dataSource,
        stakeUsd: pos.stakeUsd,
        multiplier: pos.multiplier,
        entryPrice: pos.entryPrice,
        exitPrice: effectiveExitPrice,
        openedAt: pos.openedAt,
        closedAt: closedNow,
        pnlUsd: finalPnl,
        plannedRiskUsd: pos.plannedRiskUsd,
        commissionUsd: pos.commissionUsd,
        slippageBps: pos.slippageBps,
        rMultiple,
        grossRMultiple,
        costR,
        maxFavorableR: pos.maxFavorableR,
        maxAdverseR: pos.maxAdverseR,
        closeReason: reason,
        regimeAtEntry: pos.regimeAtEntry,
        strategyAtEntry: pos.strategyAtEntry,
        sizingMode: pos.sizingMode,
        paramVersionId: pos.paramVersionId ?? governanceRef.current.championVersionId,
        ledgerRecordId: pos.ledgerRecordId,
      };

      setPositions((prev) => prev.filter((p) => p.id !== pos.id));
      setClosedTrades((prev) => [closed, ...prev].slice(0, 200));
      lastCloseAtBySymbolRef.current.set(pos.symbol, closedNow);

      // Fase 2: Atualiza desfecho real no Ledger IndexedDB
      if (pos.ledgerRecordId) {
        void omniV10SignalLedger
          .updateSignalOutcome(pos.ledgerRecordId, {
            outcomePnlUsd: finalPnl,
            outcomeNetR: rMultiple,
            closeReason: reason,
          })
          .catch(() => {});
      }

      // Fase 2 + Item 3 + Item 4 + Fase B: Atualiza Governança Adaptativa por (versão, ativo, estratégia, timeframe)
      setGovernanceState((prevGov) => {
        const nextGov = recordClosedTradeInGovernance(prevGov, {
          mode: closed.mode,
          dataSource: closed.dataSource,
          netR: closed.rMultiple,
          symbol: closed.symbol,
          strategy: closed.strategyAtEntry,
          timeframe: posTimeframe,
        });
        if (
          prevGov.championStatus !== 'DEMOTED_NO_TRADE' &&
          nextGov.championStatus === 'DEMOTED_NO_TRADE'
        ) {
          setArmed(false);
          setRadarAutoExecute(false);
          pushLog(
            'RISK',
            pos.symbol,
            `CUSUM DRIFT: Campeão rebaixado automaticamente para NÃO OPERAR (${nextGov.demotionReason ?? 'degradação estatística'}). Motor desarmado.`
          );
        }
        return nextGov;
      });

      // Piloto Real: contabiliza trades AUTOMÁTICOS em Demo (pré-requisito 30 sem erro) e trades do Piloto Real (tetos persistentes 30 trades / US$ 10)
      if (
        closed.mode === 'DERIV_API_DEMO' &&
        closed.strategyAtEntry !== 'MANUAL' &&
        closed.dataSource === 'DERIV_WS'
      ) {
        setRealPilotState((prevPilot) => {
          const nextPilot = recordDemoAutoClosedTrade(prevPilot, closed);
          realPilotStateRef.current = nextPilot;
          return nextPilot;
        });
      } else if (closed.mode === 'DERIV_API_REAL_PILOT') {
        setRealPilotState((prevPilot) => {
          const nextPilot = recordRealPilotClosedTrade(prevPilot, closed);
          realPilotStateRef.current = nextPilot;
          const nextGate = evaluateRealPilotGate(nextPilot);
          if (nextGate.pilotExhausted) {
            setArmed(false);
            setRadarAutoExecute(false);
            pushLog('RISK', pos.symbol, nextGate.reason);
          }
          return nextPilot;
        });
      }

      // Fase 0.6: Calcula novo estado diário + travas + cooldown e PERSISTE por conta/dia UTC
      const nextLosses = finalPnl < -0.05 ? consecutiveLossesRef.current + 1 : finalPnl > 0.05 ? 0 : consecutiveLossesRef.current;
      let nextCooldown = cooldownUntilRef.current;
      if (finalPnl < -0.05 && nextLosses >= cfg.consecutiveLossLimit) {
        nextCooldown = closedNow + cfg.cooldownMinutes * 60_000;
        pushLog(
          'GUARD',
          pos.symbol,
          `Cooldown de ${cfg.cooldownMinutes} min ativado após ${nextLosses} stops seguidos.`
        );
      }
      setConsecutiveLosses(nextLosses);
      setCooldownUntil(nextCooldown);

      const acctKey = buildRiskAccountKey(executionModeRef.current, accountRef.current.loginId);
      setAccount((prev) => {
        const nextRealized = Number((prev.realizedDailyPnlUsd + finalPnl).toFixed(2));
        const nextBalance =
          pos.mode === 'DERIV_LIVE_PAPER'
            ? Number(Math.max(0, prev.balanceUsd + finalPnl).toFixed(2))
            : prev.balanceUsd;
        const nextPeak = Math.max(prev.sessionPeakPnlUsd, nextRealized);
        const nextHwmFloor =
          cfg.hwmProfitLockEnabled && nextPeak >= cfg.hwmLockMinProfitUsd
            ? Number((nextPeak * 0.5).toFixed(2))
            : prev.hwmFloorUsd;
        const baseBankroll = Number((nextBalance - nextRealized).toFixed(2));

        setEquityCurve((curvePrev) => [
          ...curvePrev.slice(-79),
          {
            step: curvePrev.length,
            timestamp: closedNow,
            equityUsd: nextBalance,
            hwmFloorUsd:
              nextHwmFloor !== null ? Number((baseBankroll + nextHwmFloor).toFixed(2)) : null,
          },
        ]);

        let nextHardLock = hardLockRef.current;
        if (nextRealized <= -cfg.dailyMaxLossUsd) {
          setArmed(false);
          nextHardLock = `Daily Max Drawdown Lock atingido (${formatUsd(nextRealized, true)})`;
          setHardLockReason(nextHardLock);
          pushLog(
            'RISK',
            pos.symbol,
            `TRAVA DIÁRIA PERSISTIDA (UTC): perda ${formatUsd(nextRealized, true)} atingiu limite -$${cfg.dailyMaxLossUsd.toFixed(2)}.`
          );
        } else if (cfg.dailyProfitTargetUsd > 0 && nextRealized >= cfg.dailyProfitTargetUsd) {
          setArmed(false);
          nextHardLock = `Meta diária atingida (${formatUsd(nextRealized, true)})`;
          setHardLockReason(nextHardLock);
          pushLog(
            'RISK',
            pos.symbol,
            `META DIÁRIA ATINGIDA: ${formatUsd(nextRealized, true)} >= +$${cfg.dailyProfitTargetUsd.toFixed(2)}. Robô desarmado.`
          );
        } else if (nextHwmFloor !== null && nextRealized <= nextHwmFloor && finalPnl < 0) {
          setArmed(false);
          nextHardLock = `High-Water Mark Lock acionado (piso ${formatUsd(nextHwmFloor, true)} sobre pico ${formatUsd(nextPeak, true)})`;
          setHardLockReason(nextHardLock);
          pushLog(
            'RISK',
            pos.symbol,
            `HWM LOCK ACIONADO: lucro protegido em ${formatUsd(nextRealized, true)} (50% do pico ${formatUsd(nextPeak, true)}).`
          );
        }

        // Persiste travas por conta e dia UTC (sobrevive a F5, presets e troca de modo)
        savePersistedRiskState({
          accountKey: acctKey,
          utcDay: getUtcDayKey(closedNow),
          realizedDailyPnlUsd: nextRealized,
          sessionPeakPnlUsd: nextPeak,
          hwmFloorUsd: nextHwmFloor,
          hardLockReason: nextHardLock,
          consecutiveLosses: nextLosses,
          cooldownUntil: nextCooldown,
          updatedAt: closedNow,
        });

        const nextFloating = Number(
          positionsRef.current.reduce((s, p) => s + p.floatingPnlUsd, 0).toFixed(2)
        );

        return {
          ...prev,
          balanceUsd: nextBalance,
          floatingPnlUsd: nextFloating,
          equityUsd: Number((nextBalance + nextFloating).toFixed(2)),
          realizedDailyPnlUsd: nextRealized,
          sessionPeakPnlUsd: nextPeak,
          hwmFloorUsd: nextHwmFloor,
        };
      });

      pushLog(
        'EXEC',
        pos.symbol,
        `CLOSE ${pos.side} x${pos.multiplier} @ ${formatV10Price(effectiveExitPrice, getOmniV10AssetSpec(pos.symbol).decimals)} | ${reason} | ${rMultiple >= 0 ? '+' : ''}${rMultiple.toFixed(2)}R líq | ${formatUsd(finalPnl, true)}`
      );
    },
    [pushLog]
  );

  // ---- Execução de nova ordem (Manual ou Automática — Fases 0.1, 0.3, 0.5, 0.6, 1.3, 1.5) ----
  const openOrder = useCallback(
    async (params: {
      symbol?: string;
      dataSourceOverride?: OmniV10DataSource;
      enforceAssetClassDiversity?: boolean;
      side: OmniV10Side;
      strategy: OmniV10Position['strategyAtEntry'];
      entryPrice: number;
      stopLossPrice: number;
      takeProfitPrice: number;
      multiplier: number;
      stakeUsd: number;
      stopLossUsd: number;
      takeProfitUsd: number;
      plannedRiskUsd: number;
      regime: OmniV10Position['regimeAtEntry'];
      hurst: number;
      entropy: number;
      kalmanSlope: number;
      reason: string;
      sizingMode?: OmniV10SizingMode;
      timeframe?: OmniV10Timeframe;
      ledgerRecordId?: string;
    }): Promise<{ ok: boolean; message?: string }> => {
      if (orderInFlightRef.current) {
        return { ok: false, message: 'Já existe uma ordem em envio — aguarde a confirmação da corretora.' };
      }
      if (pendingPortfolioVerificationRef.current) {
        const pending = pendingPortfolioVerificationRef.current;
        const msg = `Ordem bloqueada: compra anterior em ${pending.symbol} teve resposta desconhecida (${pending.reason}) — conferindo portfólio na Deriv antes de liberar nova ordem.`;
        pushLog('RISK', pending.symbol, msg);
        return { ok: false, message: msg };
      }
      const cfg = riskConfigRef.current;
      const mode = executionModeRef.current;
      const currentDataSource = params.dataSourceOverride ?? dataSourceRef.current;
      const sym = params.symbol ?? selectedSymbolRef.current;
      const activeTf: OmniV10Timeframe = params.timeframe ?? selectedTimeframeRef.current;
      let liveMultsForSym = liveMultipliersRef.current[sym];
      if (currentDataSource === 'DERIV_WS' && !hasValidLiveMultipliers(liveMultsForSym) && bridgeRef.current) {
        const fetchedMults = await bridgeRef.current.fetchMultipliersForSymbol(sym);
        if (hasValidLiveMultipliers(fetchedMults)) {
          const multsCopy = [...fetchedMults];
          liveMultsForSym = multsCopy;
          liveMultipliersRef.current = {
            ...liveMultipliersRef.current,
            [sym]: multsCopy,
          };
          setLiveMultipliersBySymbol((prev) => ({ ...prev, [sym]: multsCopy }));
        }
      }
      if (currentDataSource === 'DERIV_WS' && !hasValidLiveMultipliers(liveMultsForSym)) {
        const msg = `Ordem bloqueada: multiplicadores reais (contracts_for) de ${sym} ainda não carregados — não operar sem a lista real da Deriv.`;
        pushLog('RISK', sym, msg);
        return { ok: false, message: msg };
      }
      if (
        currentDataSource === 'DERIV_WS' &&
        hasValidLiveMultipliers(liveMultsForSym) &&
        !liveMultsForSym.includes(params.multiplier)
      ) {
        const msg = `Ordem bloqueada: multiplicador x${params.multiplier} não pertence à lista real contracts_for de ${sym} (${liveMultsForSym.join(', ')}).`;
        pushLog('RISK', sym, msg);
        return { ok: false, message: msg };
      }
      const catalogEntry = liveActiveSymbolsRef.current.find((item) => item.symbol === sym);
      const baseActiveSpec = resolveOmniV10AssetSpec(sym, catalogEntry, liveMultsForSym);
      const activeSpec = resolveEffectiveAssetSpecWithRealCosts(
        baseActiveSpec,
        realCostStoreRef.current
      ).specWithRealCosts;
      const effectiveStakeUsd =
        mode === 'DERIV_API_REAL_PILOT' ? REAL_PILOT_FIXED_STAKE_USD : params.stakeUsd;
      const effectivePilotState =
        mode === 'DERIV_API_REAL_PILOT'
          ? enforceFixedRealPilotConfig(realPilotStateRef.current)
          : realPilotStateRef.current;

      // Item 1 + Item 3 + Fase A + Fase B + Piloto Real:
      // - Em DERIV_API_REAL exige realModeGate.eligible + realModeConfirmed === true e bloqueia COLETA.
      // - Em DERIV_API_REAL_PILOT exige 30 trades automáticos Demo sem erro, confirmação na sessão, teto de 30 trades e US$ 10 perda acumulada (fixo em US$ 1 e 1 posição).
      const realGateCheck = validateOrderExecutionGate({
        mode,
        symbol: activeSpec.symbol,
        strategy: params.strategy,
        timeframe: activeTf,
        governance: governanceRef.current,
        realModeConfirmed: realModeConfirmedRef.current,
        sizingMode: params.sizingMode,
        realPilotState: effectivePilotState,
        realPilotConfirmed: realPilotConfirmedRef.current,
        openPositions: positionsRef.current,
        proposedStakeUsd: effectiveStakeUsd,
        proposedNewRiskUsd: params.plannedRiskUsd,
        dataSource: currentDataSource,
      });
      if (!realGateCheck.allowed) {
        const msg = realGateCheck.reason ?? 'Ordem bloqueada pelo Gate de Conta Real.';
        pushLog('RISK', activeSpec.symbol, msg);
        return { ok: false, message: msg };
      }

      // Fase 0.1: nunca dispara ordens automáticas ou em conta Demo/Real com feed FALLBACK_SIM
      if (currentDataSource !== 'DERIV_WS' && (params.strategy !== 'MANUAL' || mode !== 'DERIV_LIVE_PAPER')) {
        const msg =
          'Ordem bloqueada (Fase 0.1): feed atual está em FALLBACK_SIM. Aguarde reconexão ao WebSocket real da Deriv.';
        pushLog('RISK', activeSpec.symbol, msg);
        return { ok: false, message: msg };
      }

      // Fase 2: Campeão rebaixado pelo CUSUM bloqueia entradas automáticas
      if (params.strategy !== 'MANUAL' && governanceRef.current.championStatus === 'DEMOTED_NO_TRADE') {
        const msg = 'Ordem automática bloqueada (Fase 2 CUSUM): campeão rebaixado para NÃO OPERAR.';
        pushLog('RISK', activeSpec.symbol, msg);
        return { ok: false, message: msg };
      }

      // Fase 0.6: Trava diária persistida + verificação de risco aberto somado ao realizado
      if (hardLockRef.current) {
        const msg = `Ordem bloqueada por trava diária: ${hardLockRef.current}`;
        pushLog('RISK', activeSpec.symbol, msg);
        return { ok: false, message: msg };
      }
      // Regra 4: Limite global de risco aberto total em USD (somando todas as posições abertas + nova ordem)
      if (
        typeof cfg.maxTotalOpenRiskUsd === 'number' &&
        Number.isFinite(cfg.maxTotalOpenRiskUsd) &&
        cfg.maxTotalOpenRiskUsd > 0
      ) {
        const openRiskNow = computeTotalOpenRiskUsd(positionsRef.current).totalOpenRiskUsd;
        const projectedOpenRisk = openRiskNow + params.plannedRiskUsd;
        if (projectedOpenRisk > cfg.maxTotalOpenRiskUsd + 1e-9) {
          const msg = `Ordem bloqueada: limite de risco aberto total excedido ($${projectedOpenRisk.toFixed(2)} > $${cfg.maxTotalOpenRiskUsd.toFixed(2)}; aberto $${openRiskNow.toFixed(2)} + nova $${params.plannedRiskUsd.toFixed(2)}).`;
          pushLog('RISK', activeSpec.symbol, msg);
          return { ok: false, message: msg };
        }
      }

      const dailyExposure = evaluateDailyRiskWithOpenExposure({
        realizedDailyPnlUsd: accountRef.current.realizedDailyPnlUsd,
        openPositions: positionsRef.current,
        proposedNewRiskUsd: params.plannedRiskUsd,
        dailyMaxLossUsd: cfg.dailyMaxLossUsd,
      });
      if (dailyExposure.exceedsDailyLimit) {
        const msg = `Ordem bloqueada (Fase 0.6): perda potencial total (-$${dailyExposure.totalPotentialLossUsd.toFixed(2)}, incluindo risco aberto $${dailyExposure.openRiskUsd.toFixed(2)} + nova ordem $${params.plannedRiskUsd.toFixed(2)}) excede limite diário -$${cfg.dailyMaxLossUsd.toFixed(2)}.`;
        pushLog('RISK', activeSpec.symbol, msg);
        return { ok: false, message: msg };
      }

      const existingSameAsset = positionsRef.current.find((p) => p.symbol === sym);
      if (params.strategy !== 'MANUAL' && existingSameAsset) {
        const msg =
          existingSameAsset.timeframe && existingSameAsset.timeframe !== activeTf
            ? `Conflito multi-timeframe em ${sym}: posição já aberta em ${existingSameAsset.timeframe} — sinal ${activeTf} bloqueado (máx 1 posição/ativo).`
            : `Já existe posição aberta em ${sym}.`;
        return { ok: false, message: msg };
      }

      const effectiveMaxConcurrent =
        mode === 'DERIV_API_REAL_PILOT'
          ? REAL_PILOT_FIXED_MAX_POSITIONS
          : cfg.maxConcurrentPositions;
      if (positionsRef.current.length >= effectiveMaxConcurrent) {
        const msg = `Ordem bloqueada: limite de ${effectiveMaxConcurrent} posição(ões) simultânea(s) atingido.`;
        pushLog('GUARD', activeSpec.symbol, msg);
        return { ok: false, message: msg };
      }

      if (params.enforceAssetClassDiversity) {
        const sameClassOpen = positionsRef.current.filter(
          (p) => resolveOmniV10AssetSpec(p.symbol).assetClass === activeSpec.assetClass
        ).length;
        if (sameClassOpen >= DEFAULT_RADAR_MAX_OPEN_PER_CLASS) {
          const msg = `Ordem bloqueada (anti-correlação): já existe ${sameClassOpen} posição aberta na classe ${activeSpec.assetClass}.`;
          pushLog('GUARD', activeSpec.symbol, msg);
          return { ok: false, message: msg };
        }
      }

      if (accountRef.current.balanceUsd < Math.max(1, effectiveStakeUsd)) {
        const msg = `Saldo insuficiente ($${accountRef.current.balanceUsd.toFixed(2)}) para stake $${effectiveStakeUsd.toFixed(2)}.`;
        pushLog('RISK', activeSpec.symbol, msg);
        return { ok: false, message: msg };
      }

      orderInFlightRef.current = true;
      try {
        const slDist = Math.abs(params.entryPrice - params.stopLossPrice);
        const tpDist = Math.abs(params.takeProfitPrice - params.entryPrice);

        if (mode === 'DERIV_LIVE_PAPER') {
          // Fase 1.5: Paper usa exatamente o mesmo simulador unificado do Walk-Forward OOS e da Arena Shadow
          const estCommUsd = Number(
            (params.stakeUsd * params.multiplier * (activeSpec.estimatedCommissionBps / 10000)).toFixed(3)
          );
          const simPos = openUnifiedSimulatedPosition({
            id: `v10-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            decision: {
              action: params.side === 'MULTUP' ? 'BUY_MULTUP' : 'BUY_MULTDOWN',
              strategy: params.strategy,
              regime: params.regime,
              confidence: 1,
              entryPrice: params.entryPrice,
              stopLossPrice: params.stopLossPrice,
              takeProfitPrice: params.takeProfitPrice,
              stopDistancePts: slDist,
              rewardRiskRatio: slDist > 0 ? tpDist / slDist : 1.5,
              multiplier: params.multiplier,
              stakeUsd: params.stakeUsd,
              stopLossUsd: params.stopLossUsd,
              takeProfitUsd: params.takeProfitUsd,
              plannedRiskUsd: params.plannedRiskUsd,
              commissionUsd: estCommUsd,
              costToStopRatio: 0,
              clampDriftPct: 0,
              sizingMode: params.sizingMode,
              timeframe: activeTf,
              reason: params.reason,
              blockedBy: null,
            },
            spec: activeSpec,
            config: cfg,
            openedAt: Date.now(),
            dataSource: currentDataSource,
            telemetry: {
              ...telemetry,
              hurstExponent: params.hurst,
              returnEntropy: params.entropy,
              kalmanSlopeNormalized: params.kalmanSlope,
            },
          });
          simPos.timeframe = activeTf;
          simPos.entryAtr = slDist > 0 ? slDist / Math.max(cfg.atrStopMult, 0.5) : undefined;
          simPos.paramVersionId = governanceRef.current.championVersionId;
          simPos.ledgerRecordId = params.ledgerRecordId;
          positionsRef.current = [simPos, ...positionsRef.current];
          setPositions((prev) => [simPos, ...prev]);
          const paperMsg = `OPEN PAPER [${activeTf}]${params.sizingMode === 'COLETA' ? ' [COLETA]' : ''} ${params.side} $${simPos.stakeUsd.toFixed(2)} x${simPos.multiplier} @ ${formatV10Price(simPos.entryPrice, activeSpec.decimals)} | Risco $${simPos.plannedRiskUsd.toFixed(2)} (SL $${simPos.stopLossUsd.toFixed(2)} + Com. $${simPos.commissionUsd.toFixed(2)})`;
          pushLog('EXEC', activeSpec.symbol, paperMsg, params.reason);
          return { ok: true, message: paperMsg };
        }

        // Demo / Real API: Fase 0.5, 1.3 & Fase C — consulta `proposal` real, mede comissão Deriv vs estimada e valida clamp <= 5%
        if (!bridgeRef.current) {
          const msg = 'Ponte Deriv API não conectada.';
          pushLog('RISK', activeSpec.symbol, msg);
          return { ok: false, message: msg };
        }

        const quote = await bridgeRef.current.quoteMultiplierProposal({
          symbol: activeSpec.symbol,
          side: params.side,
          stakeUsd: effectiveStakeUsd,
          multiplier: params.multiplier,
          stopLossUsd: params.stopLossUsd,
          takeProfitUsd: params.takeProfitUsd,
        });

        if (!quote.ok) {
          const msg = `Cotação Deriv falhou: ${quote.error ?? 'Erro desconhecido'}`;
          if (mode === 'DERIV_API_DEMO' && params.strategy !== 'MANUAL') {
            setRealPilotState((prevPilot) => {
              const nextPilot = recordDemoAutoExecutionError(prevPilot, {
                symbol: activeSpec.symbol,
                stage: 'QUOTE',
                message: quote.error ?? 'Cotação Deriv falhou',
              });
              realPilotStateRef.current = nextPilot;
              return nextPilot;
            });
          }
          pushLog('RISK', activeSpec.symbol, msg);
          return { ok: false, message: msg };
        }

        // Fase C: Registra comissão real retornada pela Deriv (`proposal`) comparada à estimada
        if (typeof quote.commissionUsd === 'number' && Number.isFinite(quote.commissionUsd)) {
          setRealCostStore((prev) => {
            const next = recordMeasuredCommission(prev, {
              symbol: activeSpec.symbol,
              stakeUsd: effectiveStakeUsd,
              multiplier: params.multiplier,
              measuredCommissionUsd: quote.commissionUsd!,
              estimatedCommissionBps: baseActiveSpec.estimatedCommissionBps,
            });
            realCostStoreRef.current = next;
            return next;
          });
        }

        const realCommissionUsd = quote.commissionUsd ?? 0;
        const refSpot = quote.spot && quote.spot > 0 ? quote.spot : params.entryPrice;
        const stopPct = slDist / Math.max(refSpot, 1e-8);
        const commPct = realCommissionUsd / Math.max(effectiveStakeUsd * params.multiplier, 1e-6);
        const latestTick =
          lastTickRef.current?.symbol === activeSpec.symbol ? lastTickRef.current : null;
        const latestSpreadPct = latestTick
          ? Math.max(0, latestTick.ask - latestTick.bid) / Math.max(latestTick.mid, 1e-8)
          : activeSpec.estimatedSpreadBps / 10000;
        const realCostR = (commPct + latestSpreadPct) / Math.max(stopPct, 1e-8);

        if (params.strategy !== 'MANUAL' && realCostR > MAX_ALLOWED_COST_TO_STOP_RATIO) {
          const msg = `Ordem recusada na cotação Deriv (Fase 1.3): comissão real $${realCommissionUsd.toFixed(2)} gera cost_R=${(realCostR * 100).toFixed(1)}% > 10.0% do stop.`;
          pushLog('RISK', activeSpec.symbol, msg);
          return { ok: false, message: msg };
        }

        const coherent = computeCoherentMultiplierLimits({
          stakeUsd: effectiveStakeUsd,
          multiplier: params.multiplier,
          entryPrice: refSpot,
          stopDistancePts: slDist,
          takeProfitDistancePts: tpDist,
          commissionUsd: realCommissionUsd,
          minStopLossUsd: quote.minStopLossUsd ?? 0.1,
        });

        if (params.strategy !== 'MANUAL' && !coherent.accepted) {
          const msg = `Ordem recusada na corretora (Fase 0.5): ${coherent.rejectReason ?? 'clamp alterou risco > 5%'}`;
          pushLog('RISK', activeSpec.symbol, msg);
          return { ok: false, message: msg };
        }

        const knownContractIdsBeforeBuy = positionsRef.current
          .map((p) => p.contractId)
          .filter((id): id is number => typeof id === 'number' && id > 0);

        const res = await bridgeRef.current.executeMultiplierOrder({
          symbol: activeSpec.symbol,
          side: params.side,
          stakeUsd: effectiveStakeUsd,
          multiplier: params.multiplier,
          stopLossUsd: coherent.stopLossUsd,
          takeProfitUsd: coherent.takeProfitUsd,
        });

        if (!res.ok || !res.contractId) {
          const errText = res.error ?? 'Erro desconhecido';
          if (mode === 'DERIV_API_DEMO' && params.strategy !== 'MANUAL') {
            setRealPilotState((prevPilot) => {
              const nextPilot = recordDemoAutoExecutionError(prevPilot, {
                symbol: activeSpec.symbol,
                stage: 'BUY',
                message: errText,
              });
              realPilotStateRef.current = nextPilot;
              return nextPilot;
            });
          }

          if (res.outcomeUnknown && isBrokerExecutionMode(mode)) {
            const pendingVerification: UnknownBuyPortfolioVerificationPending = {
              symbol: activeSpec.symbol,
              mode,
              plannedRiskUsd: coherent.plannedRiskUsd,
              knownContractIdsBeforeBuy,
              reason: errText,
              triggeredAt: Date.now(),
            };
            pendingPortfolioVerificationRef.current = pendingVerification;
            setPendingPortfolioVerification(pendingVerification);
            const msg = `Compra com resposta desconhecida (${errText}): novas ordens bloqueadas até conferir o portfólio na Deriv.`;
            pushLog('RISK', activeSpec.symbol, msg);
            void verifyUnknownBuyCallbackRef.current();
            return { ok: false, message: msg };
          }

          const msg = `Deriv rejeitou ordem: ${errText}`;
          pushLog('RISK', activeSpec.symbol, msg);
          return { ok: false, message: msg };
        }

        // Piloto: reserva o risco antes de qualquer outra coisa, para sobreviver a recarga/aba fechada
        if (mode === 'DERIV_API_REAL_PILOT') {
          const reserved = reserveRealPilotContract(realPilotStateRef.current, res.contractId, coherent.plannedRiskUsd);
          realPilotStateRef.current = reserved;
          setRealPilotState(reserved);
        }

        const fillPrice = res.entrySpot && res.entrySpot > 0 ? res.entrySpot : refSpot;
        const finalComm =
          typeof res.commissionUsd === 'number' && Number.isFinite(res.commissionUsd)
            ? res.commissionUsd
            : realCommissionUsd;
        if (typeof res.commissionUsd === 'number' && Number.isFinite(res.commissionUsd)) {
          recordedContractCommissionIdsRef.current.add(res.contractId);
          setRealCostStore((prev) => {
            const next = recordMeasuredCommission(prev, {
              symbol: activeSpec.symbol,
              stakeUsd: res.buyPrice ?? effectiveStakeUsd,
              multiplier: params.multiplier,
              measuredCommissionUsd: res.commissionUsd!,
              estimatedCommissionBps: baseActiveSpec.estimatedCommissionBps,
            });
            realCostStoreRef.current = next;
            return next;
          });
        }
        const adjustedSl = params.side === 'MULTUP' ? fillPrice - slDist : fillPrice + slDist;
        const adjustedTp = params.side === 'MULTUP' ? fillPrice + tpDist : fillPrice - tpDist;

        const newPos: OmniV10Position = {
          id: `v10-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          contractId: res.contractId,
          symbol: activeSpec.symbol,
          timeframe: activeTf,
          side: params.side,
          mode,
          dataSource: currentDataSource,
          stakeUsd: res.buyPrice ?? effectiveStakeUsd,
          multiplier: params.multiplier,
          entryPrice: fillPrice,
          currentPrice: fillPrice,
          stopLossPrice: adjustedSl,
          initialStopLossPrice: adjustedSl,
          takeProfitPrice: adjustedTp,
          stopLossUsd: coherent.stopLossUsd,
          takeProfitUsd: coherent.takeProfitUsd,
          plannedRiskUsd: coherent.plannedRiskUsd,
          commissionUsd: finalComm,
          slippageBps: 0,
          openedAt: Date.now(),
          floatingPnlUsd: -finalComm,
          rMultiple: computeNetRMultiple({ pnlUsd: -finalComm, plannedRiskUsd: coherent.plannedRiskUsd }),
          maxFavorableR: 0,
          maxAdverseR: 0,
          breakEvenArmed: false,
          trailingUpdates: 0,
          brokerStopMode: 'BROKER_LIMIT',
          pendingClose: false,
          regimeAtEntry: params.regime,
          strategyAtEntry: params.strategy,
          sizingMode: params.sizingMode,
          hurstAtEntry: params.hurst,
          entropyAtEntry: params.entropy,
          kalmanSlopeAtEntry: params.kalmanSlope,
          paramVersionId: governanceRef.current.championVersionId,
          ledgerRecordId: params.ledgerRecordId,
          entryAtr: slDist > 0 ? slDist / Math.max(cfg.atrStopMult, 0.5) : undefined,
        };

        positionsRef.current = [newPos, ...positionsRef.current];

        setPositions((prev) => [newPos, ...prev]);
        const modeTag =
          mode === 'DERIV_API_REAL'
            ? 'REAL'
            : mode === 'DERIV_API_REAL_PILOT'
            ? 'PILOTO REAL'
            : 'DEMO';
        const brokerMsg = `OPEN ${modeTag} [${activeTf}]${params.sizingMode === 'COLETA' ? ' [COLETA]' : ''} #${res.contractId} ${params.side} $${newPos.stakeUsd.toFixed(2)} x${params.multiplier} @ ${formatV10Price(fillPrice, activeSpec.decimals)} | SL $${coherent.stopLossUsd.toFixed(2)} | Com. $${finalComm.toFixed(2)}`;
        pushLog('EXEC', activeSpec.symbol, brokerMsg, params.reason);
        return { ok: true, message: brokerMsg };
      } finally {
        orderInFlightRef.current = false;
      }
    },
    [pushLog]
  );

  // ---- Encerrar posição manualmente ou Kill Switch (Fase 0.3: corretora é única fonte da verdade!) ----
  const closePositionManually = useCallback(
    async (pos: OmniV10Position, reason: OmniV10ClosedTrade['closeReason'] = 'MANUAL') => {
      if (isBrokerExecutionMode(pos.mode) && pos.contractId && bridgeRef.current) {
        if (!contractSellGuardRef.current.tryClaim(pos.contractId)) {
          return false;
        }
        setPositions((prev) =>
          prev.map((p) => (p.id === pos.id ? { ...p, pendingClose: true } : p))
        );
        const sellRes = await bridgeRef.current.sellMultiplierContract(pos.contractId);
        if (!sellRes.ok) {
          contractSellGuardRef.current.releaseOnFailure(pos.contractId);
          // Fase 0.3: NUNCA remove localmente se o sell falhou! Alerta crítico persistente.
          setPositions((prev) =>
            prev.map((p) => (p.id === pos.id ? { ...p, pendingClose: false } : p))
          );
          const errText = sellRes.error ?? 'Deriv não confirmou fechamento';
          if (pos.mode === 'DERIV_API_DEMO' && pos.strategyAtEntry !== 'MANUAL') {
            setRealPilotState((prevPilot) => {
              const nextPilot = recordDemoAutoExecutionError(prevPilot, {
                symbol: pos.symbol,
                stage: 'SELL',
                message: errText,
              });
              realPilotStateRef.current = nextPilot;
              return nextPilot;
            });
          }
          setUnclosedBrokerAlerts((prev) => [
            ...prev.filter((a) => a.contractId !== pos.contractId),
            { contractId: pos.contractId!, symbol: pos.symbol, error: errText },
          ]);
          pushLog(
            'RISK',
            pos.symbol,
            `FALHA CRÍTICA NO SELL (#${pos.contractId}, ${sellRes.attempts} tentativas): ${errText}. Contrato PERMANECE ABERTO na corretora — verifique sua conta Deriv!`
          );
          return false;
        }
        contractSellGuardRef.current.markSold(pos.contractId);
        // Sell confirmado pela corretora: aguarda `proposal_open_contract.is_sold` para P&L exato,
        // com fallback seguro caso o frame de venda já tenha chegado antes.
        pushLog(
          'EXEC',
          pos.symbol,
          `Sell confirmado na Deriv (#${pos.contractId}, ${sellRes.attempts}x) — aguardando liquidação final is_sold.`
        );
        return true;
      }
      finalizeClosedPosition(pos, pos.currentPrice, reason);
      return true;
    },
    [finalizeClosedPosition, pushLog]
  );

  const triggerKillSwitch = useCallback(async () => {
    setArmed(false);
    setRadarAutoExecute(false);
    const openList = [...positionsRef.current];
    let failedCount = 0;
    for (const p of openList) {
      const ok = await closePositionManually(p, 'KILL_SWITCH');
      if (!ok) failedCount += 1;
    }
    pushLog(
      'RISK',
      selectedSymbolRef.current,
      failedCount > 0
        ? `KILL SWITCH: motor desarmado, mas ${failedCount}/${openList.length} contrato(s) NÃO fecharam na corretora — alerta crítico ativo!`
        : `KILL SWITCH ACIONADO: ${openList.length} contrato(s) enviado(s) para fechamento e motor desarmado.`
    );
  }, [closePositionManually, pushLog]);

  // ---- Ordem Manual Rápida (MULTUP / MULTDOWN) ----
  const handleManualTrade = useCallback(
    async (side: OmniV10Side) => {
      setManualOrderFeedback(null);
      if (!lastTick) {
        setManualOrderFeedback({
          tone: 'error',
          message: 'Aguardando primeira cotação ao vivo do ativo.',
        });
        return;
      }
      if (enrichedCandles.length < 10) {
        const msg = `Aguardando histórico mínimo (${enrichedCandles.length}/10 velas ${selectedTimeframe}) para calcular stop ATR.`;
        pushLog('GUARD', spec.symbol, msg);
        setManualOrderFeedback({ tone: 'error', message: msg });
        return;
      }
      const entry = side === 'MULTUP' ? lastTick.ask : lastTick.bid;
      const atr = Math.max(telemetry.atr, entry * 0.0004);
      const stopDist = atr * riskConfig.atrStopMult;
      const tpDist = atr * riskConfig.atrTakeProfitMult;
      const stopLossPrice = side === 'MULTUP' ? entry - stopDist : entry + stopDist;
      const takeProfitPrice = side === 'MULTUP' ? entry + tpDist : entry - tpDist;
      if (!coherentMultiplierCheck.coherent) {
        const msg = `Ordem manual bloqueada (${selectedTimeframe}): ${coherentMultiplierCheck.rejectReason ?? 'Nenhum multiplicador coerente para o stop atual.'}`;
        pushLog('GUARD', spec.symbol, msg);
        setManualOrderFeedback({ tone: 'error', message: msg });
        return;
      }
      const multiplier = coherentMultiplierCheck.multiplier;

      let stakeUsd =
        executionMode === 'DERIV_API_REAL_PILOT'
          ? REAL_PILOT_FIXED_STAKE_USD
          : Math.max(DERIV_MIN_MULTIPLIER_STAKE_USD, riskConfig.fixedStakeUsd);
      let sizingMode: OmniV10SizingMode = 'FIXED_STAKE';
      if (executionMode !== 'DERIV_API_REAL_PILOT' && riskConfig.stakeMode === 'BAYESIAN_KELLY') {
        if (activeTrioSizing.isCollectionMode && !isRealAccountMode(executionMode)) {
          stakeUsd = activeTrioSizing.stakeUsd;
          sizingMode = 'COLETA';
        } else if (activeTrioSizing.shouldSkip || kellySnapshot.shouldSkipTrade) {
          const msg = `Ordem manual bloqueada no modo Kelly: ${activeTrioSizing.skipReason ?? kellySnapshot.skipReason ?? 'f* <= 0 (não operar)'}. Troque para Stake Fixo se desejar operar manualmente.`;
          pushLog('GUARD', spec.symbol, msg);
          setManualOrderFeedback({ tone: 'error', message: msg });
          return;
        } else {
          stakeUsd = activeTrioSizing.stakeUsd;
          sizingMode = 'KELLY';
        }
      }

      const estComm = Number((stakeUsd * multiplier * (spec.estimatedCommissionBps / 10000)).toFixed(3));
      const coherent = computeCoherentMultiplierLimits({
        stakeUsd,
        multiplier,
        entryPrice: entry,
        stopDistancePts: stopDist,
        takeProfitDistancePts: tpDist,
        commissionUsd: estComm,
      });

      const outcome = await openOrder({
        side,
        strategy: 'MANUAL',
        entryPrice: entry,
        stopLossPrice,
        takeProfitPrice,
        multiplier,
        stakeUsd,
        stopLossUsd: coherent.stopLossUsd,
        takeProfitUsd: coherent.takeProfitUsd,
        plannedRiskUsd: coherent.plannedRiskUsd,
        regime: telemetry.regime,
        hurst: telemetry.hurstExponent,
        entropy: telemetry.returnEntropy,
        kalmanSlope: telemetry.kalmanSlopeNormalized,
        sizingMode,
        timeframe: selectedTimeframe,
        reason: `Ordem manual ${side} (${selectedTimeframe}) protegida por SL ATR (${riskConfig.atrStopMult}x) + Break-Even ${riskConfig.breakEvenTriggerR}R`,
      });
      if (outcome.message) {
        setManualOrderFeedback({
          tone: outcome.ok ? 'success' : 'error',
          message: outcome.message,
        });
      }
    },
    [
      lastTick,
      enrichedCandles.length,
      telemetry,
      riskConfig,
      spec,
      kellySnapshot,
      activeTrioSizing,
      executionMode,
      coherentMultiplierCheck,
      selectedTimeframe,
      openOrder,
      pushLog,
    ]
  );

  // ---- Processamento de cada Tick em Tempo Real (Velas + Custos Reais + Proteção + Paridade + Ledger) ----
  const processIncomingTick = useCallback(
    (tick: OmniV10Tick) => {
      if (tick.symbol !== selectedSymbolRef.current) return;
      lastTickRef.current = tick;
      setLastTick(tick);

      const nextTicks = [...recentTicksRef.current, tick].slice(-MAX_TICKS);
      recentTicksRef.current = nextTicks;
      setRecentTicks(nextTicks);

      // Fase C: Mede spread real ao vivo quando a Deriv entrega bid/ask reais
      if (tick.dataSource === 'DERIV_WS' && tick.bidAskSource === 'DERIV_QUOTE' && tick.mid > 0) {
        const measuredSpreadBps = (Math.max(0, tick.ask - tick.bid) / tick.mid) * 10000;
        const updatedStore = recordMeasuredSpread(
          realCostStoreRef.current,
          tick.symbol,
          measuredSpreadBps,
          tick.timestamp
        );
        realCostStoreRef.current = updatedStore;
        spreadSampleTickCounterRef.current += 1;
        const currentCount = updatedStore.spreadsBySymbol[tick.symbol]?.samples.length ?? 0;
        if (currentCount <= 10 || spreadSampleTickCounterRef.current % 3 === 0) {
          setRealCostStore(updatedStore);
        }
      }

      // Fase B: Atualiza a vela no timeframe ativo do ativo ou abre nova barra (NUNCA mistura timeframes)
      const activeTf = selectedTimeframeRef.current;
      const barMs = getTimeframeBarDurationMs(activeTf);
      const bucketTs = Math.floor(tick.timestamp / barMs) * barMs;
      const prevRaw = rawCandlesRef.current;
      const openedNewBar = prevRaw.length > 0 && prevRaw[prevRaw.length - 1].timestamp < bucketTs;
      let nextRaw: RawOhlcCandle[];
      if (prevRaw.length > 0 && prevRaw[prevRaw.length - 1].timestamp === bucketTs) {
        const last = prevRaw[prevRaw.length - 1];
        nextRaw = [
          ...prevRaw.slice(0, -1),
          {
            ...last,
            high: Math.max(last.high, tick.mid),
            low: Math.min(last.low, tick.mid),
            close: tick.mid,
            tickVolume: (last.tickVolume ?? 1) + 1,
          },
        ];
      } else {
        const openPrice = prevRaw.length > 0 ? prevRaw[prevRaw.length - 1].close : tick.mid;
        nextRaw = [
          ...prevRaw,
          {
            timestamp: bucketTs,
            open: openPrice,
            high: Math.max(openPrice, tick.mid),
            low: Math.min(openPrice, tick.mid),
            close: tick.mid,
            tickVolume: 1,
          },
        ].slice(-260);
      }
      rawCandlesRef.current = nextRaw;
      setRawCandles(nextRaw);

      if (nextRaw.length < 22) return;

      const cfg = riskConfigRef.current;
      const tickSource: OmniV10DataSource = tick.dataSource ?? dataSourceRef.current;
      const catalogEntry = liveActiveSymbolsRef.current.find((item) => item.symbol === tick.symbol);
      const baseActiveSpec = resolveOmniV10AssetSpec(
        tick.symbol,
        catalogEntry,
        liveMultipliersRef.current[tick.symbol]
      );
      const activeSpec = resolveEffectiveAssetSpecWithRealCosts(
        baseActiveSpec,
        realCostStoreRef.current
      ).specWithRealCosts;

      const candles = enrichOmniV10Candles(nextRaw.slice(-260), 14, 20, 1.8, activeTf);
      const latestAtr = candles[candles.length - 1].atr;
      if (Number.isFinite(latestAtr) && latestAtr > 0) {
        latestChartAtrRef.current = latestAtr;
      }

      // 1. Atualiza posições abertas (Fase 0.3 & 0.4: Broker Truth em Demo/Real; Unificado em Paper)
      if (positionsRef.current.length > 0) {
        let totalFloating = 0;
        const stillOpen: OmniV10Position[] = [];
        const paperToClose: Array<{ pos: OmniV10Position; exitPrice: number; reason: OmniV10ClosedTrade['closeReason'] }> = [];

        for (const pos of positionsRef.current) {
          if (closingPositionIdsRef.current.has(pos.id)) continue;
          if (pos.symbol !== tick.symbol) {
            stillOpen.push(pos);
            totalFloating += pos.floatingPnlUsd;
            continue;
          }
          const isBrokerMode = isBrokerExecutionMode(pos.mode);
          const markPrice = pos.side === 'MULTUP' ? tick.bid : tick.ask;
          // Regra 5: Em Paper/Demo usa estritamente o ATR do timeframe da posição (nunca de outro timeframe do gráfico!)
          const protectionAtr = isMultiTimeframeRadarAllowed(pos.mode)
            ? resolvePositionTimeframeAtr({
                position: pos,
                atrBySlotKey: radarAtrBySlotRef.current,
                chartSymbol: tick.symbol,
                chartTimeframe: activeTf,
                chartAtr: latestAtr,
                config: cfg,
                referencePrice: markPrice,
              }).atr
            : latestAtr;
          const evalRes = evaluatePositionProtection({
            position: pos,
            currentPrice: markPrice,
            atr: protectionAtr,
            config: cfg,
          });
          let nextPos = evalRes.updatedPosition;
          // Em Demo/Real preserva P&L real reportado pela corretora até próximo frame `proposal_open_contract`
          if (isBrokerMode) {
            nextPos = {
              ...nextPos,
              floatingPnlUsd: pos.floatingPnlUsd,
              rMultiple: computeNetRMultiple({ pnlUsd: pos.floatingPnlUsd, plannedRiskUsd: pos.plannedRiskUsd }),
            };
          }

          if (evalRes.stopLossMoved && evalRes.protectionEvent) {
            pushLog('GUARD', pos.symbol, evalRes.protectionEvent);
            if (isBrokerMode && pos.contractId && bridgeRef.current) {
              // Fase 0.4: Converte preço de stop para USD real; se stop já está no lucro, usa trailing local via sell
              const conv = computeBrokerStopLossUsdFromPrice({
                side: pos.side,
                stakeUsd: pos.stakeUsd,
                multiplier: pos.multiplier,
                entryPrice: pos.entryPrice,
                stopLossPrice: nextPos.stopLossPrice,
                commissionUsd: pos.commissionUsd,
              });
              nextPos = { ...nextPos, brokerStopMode: conv.mode };
              if (conv.canUpdateBrokerStop && conv.stopLossUsd !== null) {
                void bridgeRef.current.updateMultiplierLimits({
                  contractId: pos.contractId,
                  stopLossUsd: conv.stopLossUsd,
                });
              } else {
                pushLog('GUARD', pos.symbol, conv.reason);
              }
            }
          }

          if (evalRes.shouldClose && evalRes.closeReason) {
            if (isBrokerMode) {
              // Fase 0.3: EM DEMO/REAL NUNCA FECHA LOCALMENTE!
              // Apenas dispara `sell` com retry se for proteção local no lucro (BREAK_EVEN / TRAILING_STOP).
              // SL / TP / STOP_OUT são encerrados exclusivamente pelo `proposal_open_contract.is_sold` da corretora!
              if (
                (evalRes.closeReason === 'BREAK_EVEN' || evalRes.closeReason === 'TRAILING_STOP') &&
                pos.contractId &&
                !pos.pendingClose &&
                bridgeRef.current &&
                contractSellGuardRef.current.tryClaim(pos.contractId)
              ) {
                nextPos = { ...nextPos, pendingClose: true };
                const cId = pos.contractId;
                const pSym = pos.symbol;
                const pId = pos.id;
                void bridgeRef.current.sellMultiplierContract(cId).then((sellRes) => {
                  if (!sellRes.ok) {
                    contractSellGuardRef.current.releaseOnFailure(cId);
                    setPositions((prev) =>
                      prev.map((p) => (p.id === pId ? { ...p, pendingClose: false } : p))
                    );
                    const errText = sellRes.error ?? 'Deriv rejeitou sell de trailing local';
                    setUnclosedBrokerAlerts((prev) => [
                      ...prev.filter((a) => a.contractId !== cId),
                      { contractId: cId, symbol: pSym, error: errText },
                    ]);
                    pushLog(
                      'RISK',
                      pSym,
                      `FALHA NO TRAILING SELL (#${cId}): ${errText}. Posição continua aberta na Deriv!`
                    );
                  } else {
                    contractSellGuardRef.current.markSold(cId);
                  }
                });
              }
              stillOpen.push(nextPos);
              totalFloating += nextPos.floatingPnlUsd;
            } else {
              paperToClose.push({ pos: nextPos, exitPrice: markPrice, reason: evalRes.closeReason });
            }
          } else {
            stillOpen.push(nextPos);
            totalFloating += nextPos.floatingPnlUsd;
          }
        }

        if (paperToClose.length > 0) {
          for (const item of paperToClose) {
            finalizeClosedPosition(item.pos, item.exitPrice, item.reason);
          }
        } else {
          setPositions(stillOpen);
        }

        setAccount((prev) => ({
          ...prev,
          floatingPnlUsd: Number(totalFloating.toFixed(2)),
          equityUsd: Number((prev.balanceUsd + totalFloating).toFixed(2)),
        }));
      }

      // Fase 0.1: em FALLBACK_SIM, não atualiza Arena Shadow nem dispara auto-trading!
      if (tickSource !== 'DERIV_WS' || dataSourceRef.current !== 'DERIV_WS') {
        return;
      }

      // 2. Atualiza posições abertas da Arena Shadow em tempo real (usando motor unificado de saída!)
      setShadowVariants((prevVariants) =>
        prevVariants.map((variant) => {
          const vCfg: OmniV10RiskConfig = { ...cfg, ...variant.overrides };
          if (variant.openPosition && variant.openPosition.symbol === tick.symbol) {
            const mark = variant.openPosition.side === 'MULTUP' ? tick.bid : tick.ask;
            const evalRes = evaluatePositionProtection({
              position: variant.openPosition,
              currentPrice: mark,
              atr: latestAtr,
              config: vCfg,
            });
            if (evalRes.shouldClose && evalRes.closeReason) {
              const closed = closeUnifiedSimulatedPosition({
                position: evalRes.updatedPosition,
                rawExitPrice: mark,
                closedAt: Date.now(),
                closeReason: evalRes.closeReason,
                config: vCfg,
              });
              return recomputeShadowVariantMetrics({
                ...variant,
                openPosition: null,
                liveTradesCount: variant.liveTradesCount + 1,
                closedTrades: [closed, ...variant.closedTrades].slice(0, 120),
              });
            }
            return { ...variant, openPosition: evalRes.updatedPosition };
          }
          return variant;
        })
      );

      // 3. FASE 1.5 + FASE B — PARIDADE ESTRITA BACKTEST === LIVE NO TIMEFRAME ATIVO:
      // Avaliação de novos sinais (Arena Shadow + Motor Principal + Ledger) ocorre SOMENTE
      // no fechamento confirmado de uma barra no timeframe ativo (`candles.slice(0, -1)`), nunca intra-barra!
      if (!openedNewBar || bucketTs <= lastEvaluatedClosedBarTsRef.current) {
        return;
      }
      lastEvaluatedClosedBarTsRef.current = bucketTs;

      const closedBars = candles.slice(0, -1);
      if (closedBars.length < 22) return;
      const closedPrices = closedBars.map((c) => c.close);
      const hurstSlice = closedPrices.slice(-256);
      const sharedClosedStructural = {
        hurstExponent: computeHurstExponent(hurstSlice),
        hurstSampleLength: hurstSlice.length,
        returnEntropy: computeReturnEntropy(closedPrices, 64),
      };
      const closedTel = computeOmniV10Telemetry(
        closedBars,
        nextTicks,
        activeSpec,
        cfg,
        sharedClosedStructural
      );

      // 3a. Avalia novas entradas da Arena Shadow na barra fechada com stake unitário (independente de Kelly/stakeMode)
      const shadowOpenedAt = Date.now();
      setShadowVariants((prevVariants) =>
        prevVariants.map((variant) =>
          evaluateShadowVariantOnClosedBar({
            variant,
            closedBars,
            recentTicks: nextTicks,
            spec: activeSpec,
            config: cfg,
            currentBid: tick.bid,
            currentAsk: tick.ask,
            bucketTs,
            timeframe: activeTf,
            openedAt: shadowOpenedAt,
            sharedStructural: sharedClosedStructural,
          })
        )
      );

      // 3b. Avalia sinal do Motor Principal na barra fechada + GRAVA NO LEDGER (inclusive HOLDs!)
      const refPrice = Math.max(tick.mid, 1e-6);
      const estMult = selectOptimalMultiplier(
        activeSpec,
        refPrice,
        closedTel.atr * cfg.atrStopMult,
        cfg.multiplierOverride
      );
      const activeChamp =
        governanceRef.current.versions.find((v) => v.versionId === governanceRef.current.championVersionId) ??
        governanceRef.current.versions[0];
      const liveTrioSample = getTrioSampleForSizing({
        executionMode: executionModeRef.current,
        version: activeChamp,
        closedTrades: closedTradesRef.current,
        symbol: activeSpec.symbol,
        strategy: closedTel.recommendedStrategy,
        timeframe: activeTf,
      });
      const liveKelly = computeBayesianKellySnapshot(
        closedTradesRef.current,
        accountRef.current.balanceUsd,
        cfg,
        {
          multiplier: estMult,
          stopPct: (closedTel.atr * cfg.atrStopMult) / refPrice,
          commissionPct: activeSpec.estimatedCommissionBps / 10000,
          netRSeriesOverride: liveTrioSample.trioNetRSeries,
        }
      );
      const activeMode = executionModeRef.current;
      const isPilotMode = activeMode === 'DERIV_API_REAL_PILOT';
      const effectiveSignalCfg: OmniV10RiskConfig = isPilotMode
        ? {
            ...cfg,
            stakeMode: 'FIXED_STAKE',
            fixedStakeUsd: REAL_PILOT_FIXED_STAKE_USD,
            maxConcurrentPositions: REAL_PILOT_FIXED_MAX_POSITIONS,
          }
        : cfg;

      const signal = evaluateOmniV10Signal({
        candles: closedBars,
        telemetry: closedTel,
        spec: activeSpec,
        config: effectiveSignalCfg,
        kelly: liveKelly,
        currentBid: tick.bid,
        currentAsk: tick.ask,
        executionMode: activeMode,
        trioSampleCount: liveTrioSample.sampleCount,
        minDerivStakeUsd: DERIV_MIN_MULTIPLIER_STAKE_USD,
        timeframe: activeTf,
      });

      const minPostCloseCooldownMs = getMinPostCloseCooldownMs(activeTf);
      const effectiveMaxPos = isPilotMode ? REAL_PILOT_FIXED_MAX_POSITIONS : cfg.maxConcurrentPositions;
      const pilotReadyForAuto = !isPilotMode
        ? true
        : evaluateRealPilotGate(realPilotStateRef.current).eligibleToConfirm &&
          realPilotConfirmedRef.current;
      const lastClosedBarTs = closedBars[closedBars.length - 1]?.timestamp ?? bucketTs;
      const barDedupeKey = `${activeTf}:${lastClosedBarTs}`;
      const mainSlotKey = buildRadarSlotKey(activeSpec.symbol, activeTf);
      const canAutoExecute =
        armedRef.current &&
        pilotReadyForAuto &&
        !pendingPortfolioVerificationRef.current &&
        !hardLockRef.current &&
        governanceRef.current.championStatus === 'ACTIVE' &&
        !(cooldownUntilRef.current && Date.now() < cooldownUntilRef.current) &&
        positionsRef.current.length < effectiveMaxPos &&
        lastEntryBarRef.current !== bucketTs &&
        lastCloseBarTsRef.current !== bucketTs &&
        lastExecutedBarBySymbolRef.current.get(mainSlotKey) !== barDedupeKey &&
        lastExecutedBarBySymbolRef.current.get(activeSpec.symbol) !== barDedupeKey &&
        !radarInFlightSymbolsRef.current.has(activeSpec.symbol) &&
        Date.now() - lastCloseAtRef.current >= minPostCloseCooldownMs;

      const ledgerId = `sig-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const willExecute = signal.action !== 'HOLD' && canAutoExecute;

      const ledgerRecord: OmniV10SignalLedgerRecord = {
        id: ledgerId,
        timestamp: Date.now(),
        symbol: activeSpec.symbol,
        timeframe: activeTf,
        mode: executionModeRef.current,
        dataSource: tickSource,
        paramVersionId: governanceRef.current.championVersionId,
        action: signal.action,
        sizingMode: signal.sizingMode,
        blockedBy:
          signal.blockedBy ??
          (!armedRef.current
            ? 'Motor desarmado'
            : governanceRef.current.championStatus === 'DEMOTED_NO_TRADE'
            ? 'Campeão rebaixado pelo CUSUM'
            : hardLockRef.current
            ? hardLockRef.current
            : !canAutoExecute
            ? 'Cooldown ou limite de posição'
            : null),
        strategy: signal.strategy,
        regime: closedTel.regime,
        hurstExponent: closedTel.hurstExponent,
        returnEntropy: closedTel.returnEntropy,
        kaufmanEr: closedTel.kaufmanEr,
        kalmanSlopeNormalized: closedTel.kalmanSlopeNormalized,
        costToStopRatio: signal.costToStopRatio,
        plannedRiskUsd: signal.plannedRiskUsd,
      };

      setRecentLedgerRecords((prev) => [ledgerRecord, ...prev].slice(0, 2000));
      void omniV10SignalLedger
        .recordSignal(ledgerRecord)
        .then(() => omniV10SignalLedger.count().then(setLedgerCount))
        .catch(() => {});

      if (willExecute) {
        lastEntryBarRef.current = bucketTs;
        lastExecutedBarBySymbolRef.current.set(mainSlotKey, barDedupeKey);
        lastExecutedBarBySymbolRef.current.set(activeSpec.symbol, barDedupeKey);
        void openOrder({
          symbol: activeSpec.symbol,
          side: signal.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN',
          strategy: signal.strategy,
          entryPrice: signal.entryPrice,
          stopLossPrice: signal.stopLossPrice,
          takeProfitPrice: signal.takeProfitPrice,
          multiplier: signal.multiplier,
          stakeUsd: signal.stakeUsd,
          stopLossUsd: signal.stopLossUsd,
          takeProfitUsd: signal.takeProfitUsd,
          plannedRiskUsd: signal.plannedRiskUsd,
          regime: signal.regime,
          hurst: closedTel.hurstExponent,
          entropy: closedTel.returnEntropy,
          kalmanSlope: closedTel.kalmanSlopeNormalized,
          sizingMode: signal.sizingMode,
          timeframe: activeTf,
          reason: signal.reason,
          ledgerRecordId: ledgerId,
        });
      }
    },
    [finalizeClosedPosition, openOrder, pushLog]
  );

  // ---- Atualização de Contrato Real via WebSocket Deriv (Fase 0.3 + Fase C comissão real) ----
  const handleBrokerContractUpdate = useCallback(
    (upd: DerivOpenContractUpdate) => {
      const target = positionsRef.current.find((p) => p.contractId === upd.contractId);
      if (!target) return;
      if (
        typeof upd.commissionUsd === 'number' &&
        Number.isFinite(upd.commissionUsd) &&
        !recordedContractCommissionIdsRef.current.has(upd.contractId)
      ) {
        recordedContractCommissionIdsRef.current.add(upd.contractId);
        const cat = liveActiveSymbolsRef.current.find((i) => i.symbol === target.symbol);
        const targetBaseSpec = resolveOmniV10AssetSpec(
          target.symbol,
          cat,
          liveMultipliersRef.current[target.symbol]
        );
        setRealCostStore((prev) => {
          const next = recordMeasuredCommission(prev, {
            symbol: target.symbol,
            stakeUsd: target.stakeUsd,
            multiplier: target.multiplier,
            measuredCommissionUsd: upd.commissionUsd!,
            estimatedCommissionBps: targetBaseSpec.estimatedCommissionBps,
          });
          realCostStoreRef.current = next;
          return next;
        });
      }
      if (upd.isSold) {
        const reason: OmniV10ClosedTrade['closeReason'] =
          upd.profitUsd > 0 ? 'TAKE_PROFIT' : target.breakEvenArmed ? 'BREAK_EVEN' : 'STOP_LOSS';
        finalizeClosedPosition(
          target,
          upd.sellSpot ?? upd.currentSpot ?? target.currentPrice,
          reason,
          upd.profitUsd
        );
      } else {
        setPositions((prev) =>
          prev.map((p) => {
            if (p.contractId !== upd.contractId) return p;
            const profit = Number(upd.profitUsd.toFixed(2));
            return {
              ...p,
              entryPrice: upd.entrySpot ?? p.entryPrice,
              commissionUsd: upd.commissionUsd ?? p.commissionUsd,
              currentPrice: upd.currentSpot || p.currentPrice,
              floatingPnlUsd: profit,
              rMultiple: computeNetRMultiple({ pnlUsd: profit, plannedRiskUsd: p.plannedRiskUsd }),
            };
          })
        );
      }
    },
    [finalizeClosedPosition]
  );

  // ---- Fase 0.3: Reconciliação automática de contratos abertos na corretora após reload/reconexão ----
  const handleRecoveredPortfolio = useCallback(
    (contracts: DerivOpenContractUpdate[]) => {
      if (contracts.length === 0) return;
      setPositions((prev) => {
        const existingIds = new Set(prev.map((p) => p.contractId).filter((id): id is number => id !== null));
        const restored: OmniV10Position[] = [];
        for (const c of contracts) {
          if (existingIds.has(c.contractId) || c.isSold) continue;
          const side: OmniV10Side = c.contractType ?? 'MULTUP';
          const stake = c.stakeUsd ?? c.buyPrice ?? 1;
          const mult = c.multiplier ?? 40;
          const entry = c.entrySpot ?? c.currentSpot ?? 1;
          const slUsd = c.stopLossUsd ?? stake * 0.5;
          const tpUsd = c.takeProfitUsd ?? stake;
          const comm = c.commissionUsd ?? 0;
          const stopPct = slUsd / Math.max(stake * mult, 1e-6);
          const tpPct = tpUsd / Math.max(stake * mult, 1e-6);
          const slPrice = side === 'MULTUP' ? entry * (1 - stopPct) : entry * (1 + stopPct);
          const tpPrice = side === 'MULTUP' ? entry * (1 + tpPct) : entry * (1 - tpPct);
          const plannedRisk = Math.max(0.05, Number((slUsd + comm).toFixed(3)));
          restored.push({
            id: `recovered-${c.contractId}`,
            contractId: c.contractId,
            symbol: c.symbol,
            side,
            mode:
              String(c.contractId) in (realPilotStateRef.current.pendingPilotRiskByContract ?? {})
                ? 'DERIV_API_REAL_PILOT'
                : executionModeRef.current,
            dataSource: 'DERIV_WS',
            stakeUsd: stake,
            multiplier: mult,
            entryPrice: entry,
            currentPrice: c.currentSpot || entry,
            stopLossPrice: slPrice,
            initialStopLossPrice: slPrice,
            takeProfitPrice: tpPrice,
            stopLossUsd: slUsd,
            takeProfitUsd: tpUsd,
            plannedRiskUsd: plannedRisk,
            commissionUsd: comm,
            slippageBps: 0,
            openedAt: Date.now(),
            floatingPnlUsd: Number(c.profitUsd.toFixed(2)),
            rMultiple: computeNetRMultiple({ pnlUsd: c.profitUsd, plannedRiskUsd: plannedRisk }),
            maxFavorableR: 0,
            maxAdverseR: 0,
            breakEvenArmed: false,
            trailingUpdates: 0,
            brokerStopMode: 'BROKER_LIMIT',
            pendingClose: false,
            regimeAtEntry: 'TREND_PERSISTENT',
            strategyAtEntry: 'MANUAL',
            hurstAtEntry: 0.5,
            entropyAtEntry: 0.5,
            kalmanSlopeAtEntry: 0,
          });
        }
        if (restored.length > 0) {
          pushLog(
            'GUARD',
            selectedSymbolRef.current,
            `Portfólio Deriv reconciliado (Fase 0.3): ${restored.length} contrato(s) aberto(s) recuperado(s) da corretora (${restored.map((r) => `#${r.contractId}`).join(', ')}).`
          );
        }
        return restored.length > 0 ? [...restored, ...prev] : prev;
      });
    },
    [pushLog]
  );

  // ---- Piloto Real: ao reconectar em conta Real, consulta na Deriv (`proposal_open_contract`) cada contrato pendente e registra resultado real ----
  const reconcilePendingPilotOnReconnect = useCallback(async () => {
    const bridge = bridgeRef.current;
    if (!bridge || reconcilingPilotContractsRef.current) return;
    const pendingMap = realPilotStateRef.current.pendingPilotRiskByContract ?? {};
    if (Object.keys(pendingMap).length === 0) return;

    reconcilingPilotContractsRef.current = true;
    try {
      const outcome = await reconcilePendingRealPilotContracts({
        state: realPilotStateRef.current,
        fetchContractStatus: (contractId) =>
          bridge.fetchOpenContract(contractId, { subscribe: true }),
      });

      realPilotStateRef.current = outcome.nextState;
      setRealPilotState(outcome.nextState);

      if (outcome.settledContracts.length > 0) {
        const settledIdSet = new Set(outcome.settledContracts.map((s) => s.contractId));
        setPositions((prev) =>
          prev.filter((p) => !(p.contractId !== null && settledIdSet.has(p.contractId)))
        );
        for (const item of outcome.settledContracts) {
          pushLog(
            'GUARD',
            item.symbol ?? selectedSymbolRef.current,
            `Piloto Real reconciliado na reconexão (#${item.contractId}): liquidado na Deriv com resultado real ${item.pnlUsd >= 0 ? '+' : ''}$${item.pnlUsd.toFixed(2)}. Reserva liberada.`
          );
        }
        const nextGate = evaluateRealPilotGate(outcome.nextState);
        if (nextGate.pilotExhausted) {
          setArmed(false);
          setRadarAutoExecute(false);
          pushLog('RISK', selectedSymbolRef.current, nextGate.reason);
        }
      }

      if (outcome.unresolvedContractIds.length > 0) {
        pushLog(
          'RISK',
          selectedSymbolRef.current,
          `Piloto Real: contrato(s) pendente(s) sem resposta da Deriv (${outcome.unresolvedContractIds.map((id) => `#${id}`).join(', ')}) — reserva mantida por segurança.`
        );
      }
    } finally {
      reconcilingPilotContractsRef.current = false;
    }
  }, [pushLog]);

  // ---- Timeout / Resposta Desconhecida em Compra: confere `{ portfolio: 1 }` na Deriv antes de liberar nova ordem ----
  const verifyUnknownBuyWithPortfolio = useCallback(async () => {
    const pending = pendingPortfolioVerificationRef.current;
    const bridge = bridgeRef.current;
    if (!pending || !bridge || verifyingUnknownBuyRef.current) return;

    verifyingUnknownBuyRef.current = true;
    try {
      const result = await reconcileUnknownBuyOrderWithPortfolio({
        pending,
        pilotState: realPilotStateRef.current,
        fetchPortfolio: () => bridge.reconcileOpenPortfolioStrict(),
      });

      if (!result.verified) {
        pushLog(
          'RISK',
          pending.symbol,
          `Conferência de portfólio após timeout falhou (${result.error ?? 'sem conexão'}): novas ordens permanecem bloqueadas até reconectar e conferir o portfólio.`
        );
        return;
      }

      if (pending.mode === 'DERIV_API_REAL_PILOT') {
        realPilotStateRef.current = result.nextPilotState;
        setRealPilotState(result.nextPilotState);
        if (result.discoveredContractIds.length > 0) {
          const discoveredSet = new Set(result.discoveredContractIds);
          setPositions((prev) =>
            prev.map((p) =>
              p.contractId !== null && discoveredSet.has(p.contractId)
                ? { ...p, mode: 'DERIV_API_REAL_PILOT' }
                : p
            )
          );
        }
      }

      pendingPortfolioVerificationRef.current = null;
      setPendingPortfolioVerification(null);

      if (result.discoveredContractIds.length > 0) {
        pushLog(
          'GUARD',
          pending.symbol,
          `Portfólio Deriv conferido após timeout: contrato(s) aberto(s) encontrado(s) (${result.discoveredContractIds.map((id) => `#${id}`).join(', ')}) e reconciliado(s) antes de liberar novas ordens.`
        );
      } else {
        pushLog(
          'GUARD',
          pending.symbol,
          `Portfólio Deriv conferido após timeout em ${pending.symbol}: nenhuma nova posição aberta na corretora. Fila de ordens liberada.`
        );
      }
    } finally {
      verifyingUnknownBuyRef.current = false;
    }
  }, [pushLog]);

  // Refs estáveis para callbacks da ponte WebSocket — impede reconexão a cada tick ou re-render
  const onTickCallbackRef = useRef(processIncomingTick);
  onTickCallbackRef.current = processIncomingTick;
  const onContractUpdateCallbackRef = useRef(handleBrokerContractUpdate);
  onContractUpdateCallbackRef.current = handleBrokerContractUpdate;
  const onRecoveredPortfolioCallbackRef = useRef(handleRecoveredPortfolio);
  onRecoveredPortfolioCallbackRef.current = handleRecoveredPortfolio;
  const reconcilePendingPilotCallbackRef = useRef(reconcilePendingPilotOnReconnect);
  reconcilePendingPilotCallbackRef.current = reconcilePendingPilotOnReconnect;
  verifyUnknownBuyCallbackRef.current = verifyUnknownBuyWithPortfolio;
  const pushLogCallbackRef = useRef(pushLog);
  pushLogCallbackRef.current = pushLog;

  // ---- Ciclo de Vida da Ponte Deriv WebSocket ----
  useEffect(() => {
    const bridge = new OmniV10DerivBridge({
      onConnectionChange: (state: OmniV10ConnectionState, detail?: string) => {
        if (state === 'FALLBACK_SIM' || state === 'ERROR' || state === 'DISCONNECTED') {
          setArmed(false);
        }
        if (state === 'FALLBACK_SIM') {
          setDataSource('FALLBACK_SIM');
          dataSourceRef.current = 'FALLBACK_SIM';
        }
        if (state === 'AUTHORIZED_REAL') {
          void reconcilePendingPilotCallbackRef.current();
        }
        if (
          (state === 'AUTHORIZED_REAL' || state === 'AUTHORIZED_DEMO') &&
          pendingPortfolioVerificationRef.current
        ) {
          void verifyUnknownBuyCallbackRef.current();
        }
        setAccount((prev) => ({
          ...prev,
          mode: executionModeRef.current,
          connectionState: state,
          lastError: state === 'ERROR' ? detail ?? 'Erro na conexão Deriv' : null,
        }));
        if (detail) {
          pushLogCallbackRef.current(
            state === 'ERROR' || state === 'FALLBACK_SIM' ? 'RISK' : 'INFO',
            selectedSymbolRef.current,
            detail
          );
        }
      },
      onAccountInfo: (info) => {
        setAccount((prev) => ({
          ...prev,
          loginId: info.loginId,
          balanceUsd: info.balanceUsd,
          equityUsd: Number((info.balanceUsd + prev.floatingPnlUsd).toFixed(2)),
          currency: info.currency,
        }));
      },
      onActiveSymbols: (symbols) => {
        setLiveActiveSymbols(symbols);
        liveActiveSymbolsRef.current = symbols;
        pushLogCallbackRef.current(
          'INFO',
          selectedSymbolRef.current,
          `Catálogo Deriv sincronizado: ${symbols.length} ativos reais disponíveis para operação.`
        );
      },
      onHistoryCandles: (sym, candles, source, tf) => {
        if (sym !== selectedSymbolRef.current) return;
        const activeTf = selectedTimeframeRef.current;
        // Fase B: Nunca mistura velas de timeframes diferentes
        if (tf && tf !== activeTf) return;
        setDataSource(source);
        dataSourceRef.current = source;
        if (source !== 'DERIV_WS') {
          setArmed(false);
        }
        rawCandlesRef.current = candles;
        setRawCandles(candles);
        recentTicksRef.current = [];
        setRecentTicks([]);
        lastEvaluatedClosedBarTsRef.current =
          candles.length > 0 ? candles[candles.length - 1].timestamp : 0;

        // Pré-aquecimento da Arena Shadow APENAS com dados reais DERIV_WS (Fase 0.1 + 1.5 + Fase B)
        const catalogEntry = liveActiveSymbolsRef.current.find((item) => item.symbol === sym);
        const baseActiveSpec = resolveOmniV10AssetSpec(sym, catalogEntry, liveMultipliersRef.current[sym]);
        const activeSpec = resolveEffectiveAssetSpecWithRealCosts(
          baseActiveSpec,
          realCostStoreRef.current
        ).specWithRealCosts;
        const enriched = enrichOmniV10Candles(candles.slice(-260), 14, 20, 1.8, activeTf);
        const warmed = warmStartShadowVariants({
          candles: enriched,
          spec: activeSpec,
          config: riskConfigRef.current,
          dataSource: source,
          timeframe: activeTf,
        });
        setShadowVariants(warmed);

        const totalWarmTrades = warmed.reduce((acc, v) => acc + v.warmupTradesCount, 0);
        pushLogCallbackRef.current(
          source === 'DERIV_WS' ? 'INFO' : 'RISK',
          sym,
          source === 'DERIV_WS'
            ? `Histórico real carregado: ${candles.length} velas ${activeTf} (Deriv.com Ao Vivo) · Arena Shadow pré-aquecida (${totalWarmTrades} trades nos 3 modelos).`
            : `AVISO (Fase 0.1): ${candles.length} velas ${activeTf} em FALLBACK_SIM (dados sintéticos). Arena Shadow zerada e auto-trading bloqueado até reconexão Deriv.`
        );
      },
      onTick: (tick) => onTickCallbackRef.current(tick),
      onPing: (pingMs) => {
        setAccount((prev) => ({ ...prev, pingMs }));
      },
      onContractUpdate: (upd) => onContractUpdateCallbackRef.current(upd),
      onRecoveredPortfolio: (contracts) => onRecoveredPortfolioCallbackRef.current(contracts),
      onLiveMultipliers: (sym, multipliers) => {
        if (!hasValidLiveMultipliers(multipliers)) return;
        liveMultipliersRef.current = {
          ...liveMultipliersRef.current,
          [sym]: multipliers,
        };
        setLiveMultipliersBySymbol((prev) => {
          const cur = prev[sym];
          if (cur && cur.length === multipliers.length && cur.every((v, idx) => v === multipliers[idx])) {
            return prev;
          }
          return { ...prev, [sym]: multipliers };
        });
      },
    });

    bridgeRef.current = bridge;
    void bridge.connect(executionMode, selectedSymbolRef.current, selectedTimeframeRef.current);

    return () => {
      bridge.disconnect();
      bridgeRef.current = null;
    };
  }, [executionMode]);

  // ---- Radar Simultâneo (Top 8 Real/Piloto · Multi-Timeframe até 16 vagas Paper/Demo) ----
  const handleRadarHistoryLoaded = useCallback(
    (
      symbol: string,
      timeframe: OmniV10Timeframe,
      closedCandles: OmniV10Candle[],
      formingBar: RadarLiveFormingBar | null
    ) => {
      const slotKey = buildRadarSlotKey(symbol, timeframe);
      if (!activeRadarSlotKeysRef.current.has(slotKey)) return;
      if (closedCandles.length >= 22) {
        const enrichedForAtr = enrichOmniV10Candles(closedCandles, 14, 20, 1.8, timeframe);
        const latestAtr = enrichedForAtr[enrichedForAtr.length - 1]?.atr;
        if (typeof latestAtr === 'number' && Number.isFinite(latestAtr) && latestAtr > 0) {
          radarAtrBySlotRef.current.set(slotKey, latestAtr);
        }
      }
      const catalogItem = liveActiveSymbolsRef.current.find((item) => item.symbol === symbol);
      const hunterMatch = hunterResultsRef.current.find(
        (r) => r.symbol === symbol && (r.timeframe ?? 'M1') === timeframe
      );
      setRadarSlotsByKey((prev) => {
        const prevSlot = prev[slotKey];
        const evaluated = evaluateRadarSlotSnapshot({
          symbol,
          timeframe,
          closedCandles,
          latestPrice: formingBar?.close ?? closedCandles[closedCandles.length - 1]?.close ?? null,
          dataSource: 'DERIV_WS',
          catalogItem,
          liveMultipliers: liveMultipliersRef.current[symbol],
          riskConfig: riskConfigRef.current,
          realCostStore: realCostStoreRef.current,
          governance: governanceRef.current,
          closedTrades: closedTradesRef.current,
          accountBalanceUsd: accountRef.current.balanceUsd,
          executionMode: executionModeRef.current,
          realModeConfirmed: realModeConfirmedRef.current,
          realPilotState: realPilotStateRef.current,
          realPilotConfirmed: realPilotConfirmedRef.current,
          openPositions: positionsRef.current,
          hunterMatch,
          previousAutoExecResult: prevSlot?.lastAutoExecResult ?? null,
        });
        return {
          ...prev,
          [slotKey]: {
            ...evaluated,
            signalOrigin: 'HISTORY',
          },
        };
      });
    },
    []
  );

  const handleRadarLiveBarUpdate = useCallback((bar: RadarLiveFormingBar) => {
    const slotKey = bar.slotKey || buildRadarSlotKey(bar.symbol, bar.timeframe);
    if (!activeRadarSlotKeysRef.current.has(slotKey)) return;
    setRadarSlotsByKey((prev) => {
      const existing = prev[slotKey];
      if (!existing || existing.lastPrice === bar.close) return prev;
      return {
        ...prev,
        [slotKey]: {
          ...existing,
          lastPrice: bar.close,
          lastUpdatedAt: bar.epochMs,
        },
      };
    });
  }, []);

  /**
   * Tick consolidado por ativo único do Radar: aplica Break-Even e Trailing ATR usando
   * estritamente o ATR do timeframe da própria posição (`position.timeframe`), somente em Paper e Demo
   * (sem jamais alterar Conta Real nem Piloto Real).
   */
  const handleRadarSymbolTick = useCallback(
    (tick: RadarSymbolTickEvent) => {
      // Regra 2: A proteção do Radar (Demo e Paper) NUNCA roda para o ativo exibido no gráfico principal.
      if (!shouldRunRadarDemoProtectionForSymbol(tick.symbol, selectedSymbolRef.current)) {
        return;
      }

      const hasPaperNonFocused = positionsRef.current.some(
        (p) => p.mode === 'DERIV_LIVE_PAPER' && p.symbol === tick.symbol
      );
      const hasDemoForSymbol = positionsRef.current.some(
        (p) => p.mode === 'DERIV_API_DEMO' && p.symbol === tick.symbol
      );
      if (!hasPaperNonFocused && !hasDemoForSymbol) return;

      const catalogItem = liveActiveSymbolsRef.current.find((item) => item.symbol === tick.symbol);
      const baseActiveSpec = resolveOmniV10AssetSpec(
        tick.symbol,
        catalogItem,
        liveMultipliersRef.current[tick.symbol]
      );
      const activeSpec = resolveEffectiveAssetSpecWithRealCosts(
        baseActiveSpec,
        realCostStoreRef.current
      ).specWithRealCosts;
      const halfSpread = tick.price * (activeSpec.estimatedSpreadBps / 20000);
      const cfg = riskConfigRef.current;

      const stillOpen: OmniV10Position[] = [];
      const paperToClose: Array<{
        pos: OmniV10Position;
        exitPrice: number;
        reason: OmniV10ClosedTrade['closeReason'];
      }> = [];
      let changed = false;

      for (const pos of positionsRef.current) {
        if (closingPositionIdsRef.current.has(pos.id)) continue;

        if (pos.mode === 'DERIV_API_DEMO' && pos.symbol === tick.symbol) {
          // Regra 5: Resolve estritamente o ATR do timeframe da posição (nunca de outro timeframe!)
          const demoStep = evaluateDemoPositionProtectionFromRadarTick({
            position: pos,
            radarPrice: tick.price,
            estimatedSpreadBps: activeSpec.estimatedSpreadBps,
            atrBySlotKey: radarAtrBySlotRef.current,
            chartSymbol: selectedSymbolRef.current,
            chartTimeframe: selectedTimeframeRef.current,
            chartAtr: latestChartAtrRef.current,
            config: cfg,
          });
          let nextPos = demoStep.updatedPosition;
          if (
            demoStep.stopLossMoved ||
            demoStep.shouldTriggerLocalSell ||
            nextPos.currentPrice !== pos.currentPrice ||
            nextPos.maxFavorableR !== pos.maxFavorableR ||
            nextPos.maxAdverseR !== pos.maxAdverseR
          ) {
            changed = true;
          }

          if (demoStep.stopLossMoved && demoStep.protectionEvent) {
            pushLog(
              'GUARD',
              pos.symbol,
              `[Radar Demo ${pos.timeframe ?? ''}] ${demoStep.protectionEvent}`
            );
            if (demoStep.brokerStopUpdateUsd !== null && pos.contractId && bridgeRef.current) {
              void bridgeRef.current.updateMultiplierLimits({
                contractId: pos.contractId,
                stopLossUsd: demoStep.brokerStopUpdateUsd,
              });
            } else if (demoStep.brokerStopNotice) {
              pushLog(
                'GUARD',
                pos.symbol,
                `[Radar Demo ${pos.timeframe ?? ''}] ${demoStep.brokerStopNotice}`
              );
            }
          }

          if (demoStep.shouldTriggerLocalSell && pos.contractId && bridgeRef.current) {
            const cId = pos.contractId;
            if (contractSellGuardRef.current.tryClaim(cId)) {
              const pSym = pos.symbol;
              const pId = pos.id;
              const wasAuto = pos.strategyAtEntry !== 'MANUAL';
              void bridgeRef.current.sellMultiplierContract(cId).then((sellRes) => {
                if (!sellRes.ok) {
                  contractSellGuardRef.current.releaseOnFailure(cId);
                  setPositions((prev) =>
                    prev.map((p) => (p.id === pId ? { ...p, pendingClose: false } : p))
                  );
                  const errText = sellRes.error ?? 'Deriv rejeitou sell de trailing local (Radar Demo)';
                  if (wasAuto) {
                    setRealPilotState((prevPilot) => {
                      const nextPilot = recordDemoAutoExecutionError(prevPilot, {
                        symbol: pSym,
                        stage: 'SELL',
                        message: errText,
                      });
                      realPilotStateRef.current = nextPilot;
                      return nextPilot;
                    });
                  }
                  setUnclosedBrokerAlerts((prev) => [
                    ...prev.filter((a) => a.contractId !== cId),
                    { contractId: cId, symbol: pSym, error: errText },
                  ]);
                  pushLog(
                    'RISK',
                    pSym,
                    `FALHA NO TRAILING SELL [Radar Demo] (#${cId}): ${errText}. Posição continua aberta na Deriv!`
                  );
                } else {
                  contractSellGuardRef.current.markSold(cId);
                }
              });
            } else {
              nextPos = { ...nextPos, pendingClose: true };
            }
          }

          stillOpen.push(nextPos);
          continue;
        }

        if (
          pos.mode !== 'DERIV_LIVE_PAPER' ||
          pos.symbol !== tick.symbol ||
          tick.symbol === selectedSymbolRef.current
        ) {
          stillOpen.push(pos);
          continue;
        }
        changed = true;
        const markPrice = pos.side === 'MULTUP' ? tick.price - halfSpread : tick.price + halfSpread;
        // Regra 5: Em Paper também usa estritamente o ATR do timeframe próprio da posição
        const posAtr = resolvePositionTimeframeAtr({
          position: pos,
          atrBySlotKey: radarAtrBySlotRef.current,
          chartSymbol: selectedSymbolRef.current,
          chartTimeframe: selectedTimeframeRef.current,
          chartAtr: latestChartAtrRef.current,
          config: cfg,
          referencePrice: markPrice,
        }).atr;
        const evalRes = evaluatePositionProtection({
          position: pos,
          currentPrice: markPrice,
          atr: posAtr,
          config: cfg,
        });
        if (evalRes.shouldClose && evalRes.closeReason) {
          closingPositionIdsRef.current.add(pos.id);
          paperToClose.push({
            pos: evalRes.updatedPosition,
            exitPrice: markPrice,
            reason: evalRes.closeReason,
          });
        } else {
          stillOpen.push(evalRes.updatedPosition);
        }
      }

      if (changed) {
        positionsRef.current = stillOpen;
        setPositions(stillOpen);
        for (const item of paperToClose) {
          finalizeClosedPosition(item.pos, item.exitPrice, item.reason);
        }
      }
    },
    [finalizeClosedPosition, pushLog]
  );

  const handleRadarClosedBar = useCallback(
    (params: {
      symbol: string;
      timeframe: OmniV10Timeframe;
      closedCandles: OmniV10Candle[];
      closedBar: OmniV10Candle;
      latestPrice: number;
    }) => {
      const { symbol, timeframe, closedCandles, closedBar, latestPrice } = params;
      const slotKey = buildRadarSlotKey(symbol, timeframe);
      if (!activeRadarSlotKeysRef.current.has(slotKey)) return;

      if (closedCandles.length >= 22) {
        const enrichedForAtr = enrichOmniV10Candles(closedCandles, 14, 20, 1.8, timeframe);
        const latestAtr = enrichedForAtr[enrichedForAtr.length - 1]?.atr;
        if (typeof latestAtr === 'number' && Number.isFinite(latestAtr) && latestAtr > 0) {
          radarAtrBySlotRef.current.set(slotKey, latestAtr);
        }
      }

      const catalogItem = liveActiveSymbolsRef.current.find((item) => item.symbol === symbol);
      const hunterMatch = hunterResultsRef.current.find(
        (r) => r.symbol === symbol && (r.timeframe ?? 'M1') === timeframe
      );

      const evaluated = evaluateRadarSlotSnapshot({
        symbol,
        timeframe,
        closedCandles,
        latestPrice,
        dataSource: 'DERIV_WS',
        catalogItem,
        liveMultipliers: liveMultipliersRef.current[symbol],
        riskConfig: riskConfigRef.current,
        realCostStore: realCostStoreRef.current,
        governance: governanceRef.current,
        closedTrades: closedTradesRef.current,
        accountBalanceUsd: accountRef.current.balanceUsd,
        executionMode: executionModeRef.current,
        realModeConfirmed: realModeConfirmedRef.current,
        realPilotState: realPilotStateRef.current,
        realPilotConfirmed: realPilotConfirmedRef.current,
        openPositions: positionsRef.current,
        hunterMatch,
      });

      setRadarSlotsByKey((prev) => ({
        ...prev,
        [slotKey]: {
          ...evaluated,
          signalOrigin: 'LIVE_CLOSE',
          lastAutoExecResult: prev[slotKey]?.lastAutoExecResult ?? null,
        },
      }));

      const dec = evaluated.decision;
      const isFocusedPair =
        symbol === selectedSymbolRef.current && timeframe === selectedTimeframeRef.current;

      // Auditoria completa "Por que não operei": grava avaliações HOLD do Radar (sem duplicar o par já gravado pelo gráfico principal)
      if (!dec || dec.action === 'HOLD') {
        if (!isFocusedPair && dec) {
          const holdLedger: OmniV10SignalLedgerRecord = {
            id: `radar-hold-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: Date.now(),
            symbol,
            timeframe,
            mode: executionModeRef.current,
            dataSource: 'DERIV_WS',
            paramVersionId: governanceRef.current.championVersionId,
            action: 'HOLD',
            sizingMode: dec.sizingMode,
            blockedBy: dec.blockedBy ?? evaluated.statusReason ?? 'Sem gatilho confirmado',
            strategy: dec.strategy,
            regime: evaluated.regime,
            hurstExponent: evaluated.hurstExponent,
            returnEntropy: evaluated.returnEntropy,
            kaufmanEr: evaluated.kaufmanEr,
            kalmanSlopeNormalized: 0,
            costToStopRatio: dec.costToStopRatio,
            plannedRiskUsd: dec.plannedRiskUsd,
          };
          setRecentLedgerRecords((prev) => [holdLedger, ...prev].slice(0, 2000));
          void omniV10SignalLedger
            .recordSignal(holdLedger)
            .then(() => omniV10SignalLedger.count().then(setLedgerCount))
            .catch(() => {});
        }
        return;
      }

      // Avalia execução orquestrada sob trava global atômica (1 pos/ativo, limite global pos + risco aberto, filtro <=10%, Real/Piloto intactos)
      const runSignal = async () => {
        for (let i = 0; i < 80 && orderInFlightRef.current; i++) {
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
        const guard = evaluateRadarExecutionGuard({
          slot: evaluated,
          barTimestamp: closedBar.timestamp,
          engineArmed: armedRef.current,
          radarAutoExecute: radarAutoExecuteRef.current,
          hardLock: hardLockRef.current,
          executionMode: executionModeRef.current,
          riskConfig: riskConfigRef.current,
          governance: governanceRef.current,
          realModeConfirmed: realModeConfirmedRef.current,
          realPilotState: realPilotStateRef.current,
          realPilotConfirmed: realPilotConfirmedRef.current,
          realizedDailyPnlUsd: accountRef.current.realizedDailyPnlUsd,
          openPositions: positionsRef.current,
          inFlightSymbols: radarInFlightSymbolsRef.current,
          inFlightTimeframeBySymbol: radarInFlightTimeframeBySymbolRef.current,
          inFlightRiskBySymbol: radarInFlightRiskBySymbolRef.current,
          inFlightAssetClasses: radarInFlightClassesRef.current,
          orderInFlight: orderInFlightRef.current,
          pendingPortfolioVerification: pendingPortfolioVerificationRef.current !== null,
          liveMultipliersBySymbol: liveMultipliersRef.current,
          lastExecutedBarKeyBySymbol: lastExecutedBarBySymbolRef.current,
          lastExecutedBarKeyBySlot: lastExecutedBarBySymbolRef.current,
          lastCloseAtBySymbol: lastCloseAtBySymbolRef.current,
          maxPositionsPerAssetClass: isRealAccountMode(executionModeRef.current)
            ? DEFAULT_RADAR_MAX_OPEN_PER_CLASS
            : riskConfigRef.current.maxConcurrentPositions,
        });

        if (!guard.allowed) {
          if (guard.blockCode === 'MISSING_LIVE_MULTIPLIERS' && bridgeRef.current) {
            void bridgeRef.current.fetchMultipliersForSymbol(symbol);
          }
          const blockedReason = guard.reason ?? 'Sinal bloqueado pelas travas globais do Radar';
          // Regra 3 + Auditoria: registra sempre sinais bloqueados (incluindo conflito multi-TF no mesmo ativo e limite de risco aberto)
          const blockedLedger: OmniV10SignalLedgerRecord = {
            id: `radar-blk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            timestamp: Date.now(),
            symbol,
            timeframe,
            mode: executionModeRef.current,
            dataSource: 'DERIV_WS',
            paramVersionId: governanceRef.current.championVersionId,
            action: dec.action,
            sizingMode: dec.sizingMode,
            blockedBy: blockedReason,
            strategy: dec.strategy,
            regime: evaluated.regime,
            hurstExponent: evaluated.hurstExponent,
            returnEntropy: evaluated.returnEntropy,
            kaufmanEr: evaluated.kaufmanEr,
            kalmanSlopeNormalized: 0,
            costToStopRatio: dec.costToStopRatio,
            plannedRiskUsd: dec.plannedRiskUsd,
          };
          setRecentLedgerRecords((prev) => [blockedLedger, ...prev].slice(0, 2000));
          void omniV10SignalLedger
            .recordSignal(blockedLedger)
            .then(() => omniV10SignalLedger.count().then(setLedgerCount))
            .catch(() => {});

          if (
            guard.blockCode === 'MISSING_LIVE_MULTIPLIERS' ||
            guard.blockCode === 'SAME_ASSET_MULTI_TF_CONFLICT' ||
            guard.blockCode === 'TOTAL_OPEN_RISK_LIMIT' ||
            (radarAutoExecuteRef.current && armedRef.current)
          ) {
            pushLog('GUARD', symbol, `[Radar ${timeframe}] Bloqueado: ${blockedReason}`);
          }

          if (radarAutoExecuteRef.current && armedRef.current && guard.reason) {
            setRadarSlotsByKey((prev) => {
              const cur = prev[slotKey];
              if (!cur) return prev;
              return {
                ...prev,
                [slotKey]: {
                  ...cur,
                  blockedBySameAssetConflict:
                    guard.blockCode === 'SAME_ASSET_MULTI_TF_CONFLICT',
                  lastAutoExecResult: `Retido: ${guard.reason}`,
                },
              };
            });
          }
          return;
        }

        // Lock síncrono ANTES de qualquer await — garante 1 posição por ativo e soma atômica do risco em voo
        radarInFlightSymbolsRef.current.add(symbol);
        radarInFlightTimeframeBySymbolRef.current.set(symbol, timeframe);
        radarInFlightRiskBySymbolRef.current.set(symbol, dec.plannedRiskUsd);
        radarInFlightClassesRef.current.set(symbol, evaluated.assetClass);
        lastExecutedBarBySymbolRef.current.set(slotKey, guard.barKey);
        lastExecutedBarBySymbolRef.current.set(symbol, guard.barKey);

        const ledgerId = `radar-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const ledgerRecord: OmniV10SignalLedgerRecord = {
          id: ledgerId,
          timestamp: Date.now(),
          symbol,
          timeframe,
          mode: executionModeRef.current,
          dataSource: 'DERIV_WS',
          paramVersionId: governanceRef.current.championVersionId,
          action: dec.action,
          sizingMode: dec.sizingMode,
          blockedBy: null,
          strategy: dec.strategy,
          regime: evaluated.regime,
          hurstExponent: evaluated.hurstExponent,
          returnEntropy: evaluated.returnEntropy,
          kaufmanEr: evaluated.kaufmanEr,
          kalmanSlopeNormalized: 0,
          costToStopRatio: dec.costToStopRatio,
          plannedRiskUsd: dec.plannedRiskUsd,
        };
        setRecentLedgerRecords((prev) => [ledgerRecord, ...prev].slice(0, 2000));
        void omniV10SignalLedger
          .recordSignal(ledgerRecord)
          .then(() => omniV10SignalLedger.count().then(setLedgerCount))
          .catch(() => {});

        await openOrder({
          symbol,
          dataSourceOverride: 'DERIV_WS',
          enforceAssetClassDiversity: isRealAccountMode(executionModeRef.current),
          side: dec.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN',
          strategy: dec.strategy,
          entryPrice: dec.entryPrice,
          stopLossPrice: dec.stopLossPrice,
          takeProfitPrice: dec.takeProfitPrice,
          multiplier: dec.multiplier,
          stakeUsd: dec.stakeUsd,
          stopLossUsd: dec.stopLossUsd,
          takeProfitUsd: dec.takeProfitUsd,
          plannedRiskUsd: dec.plannedRiskUsd,
          regime: dec.regime,
          hurst: evaluated.hurstExponent,
          entropy: evaluated.returnEntropy,
          kalmanSlope: 0,
          sizingMode: dec.sizingMode,
          timeframe,
          reason: `[Radar ${timeframe}] ${dec.reason}`,
          ledgerRecordId: ledgerId,
        })
          .then((res) => {
            setRadarSlotsByKey((prev) => {
              const cur = prev[slotKey];
              if (!cur) return prev;
              return {
                ...prev,
                [slotKey]: {
                  ...cur,
                  lastAutoExecResult: res.ok
                    ? `Executado (${timeframe}): ${dec.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN'} x${dec.multiplier}`
                    : `Recusado: ${res.message ?? 'gate bloqueou ordem'}`,
                },
              };
            });
          })
          .finally(() => {
            radarInFlightSymbolsRef.current.delete(symbol);
            radarInFlightTimeframeBySymbolRef.current.delete(symbol);
            radarInFlightRiskBySymbolRef.current.delete(symbol);
            radarInFlightClassesRef.current.delete(symbol);
          });
      };
      radarQueueRef.current = radarQueueRef.current.then(runSignal).catch((err) => {
        pushLog('RISK', symbol, `Radar ${timeframe}: falha ao processar sinal (${String(err)})`);
      });
    },
    [openOrder, pushLog]
  );

  const handleRadarSymbolError = useCallback(
    (symbol: string, message: string, timeframe?: OmniV10Timeframe) => {
      setRadarSlotsByKey((prev) => {
        const next = { ...prev };
        let mutated = false;
        for (const [key, slot] of Object.entries(prev)) {
          if (slot.symbol === symbol && (!timeframe || slot.timeframe === timeframe)) {
            next[key] = {
              ...slot,
              status: 'ERROR',
              statusReason: message,
            };
            mutated = true;
          }
        }
        return mutated ? next : prev;
      });
    },
    []
  );

  const handleRadarSymbolMultipliersLoaded = useCallback(
    (symbol: string, multipliers: number[]) => {
      if (!hasValidLiveMultipliers(multipliers)) return;
      liveMultipliersRef.current = {
        ...liveMultipliersRef.current,
        [symbol]: multipliers,
      };
      setLiveMultipliersBySymbol((prev) => {
        const cur = prev[symbol];
        if (cur && cur.length === multipliers.length && cur.every((v, idx) => v === multipliers[idx])) {
          return prev;
        }
        return { ...prev, [symbol]: multipliers };
      });
      setRadarSlotsByKey((prev) => {
        const next = { ...prev };
        let mutated = false;
        for (const [key, slot] of Object.entries(prev)) {
          if (slot.symbol === symbol) {
            next[key] = {
              ...slot,
              liveMultipliersLoaded: true,
              liveMultipliers: [...multipliers],
            };
            mutated = true;
          }
        }
        return mutated ? next : prev;
      });
    },
    []
  );

  // Instancia UMA ÚNICA vez o feed multiplexado do Radar (sem reconectar a cada re-render)
  useEffect(() => {
    const feed = new OmniV10MultiAssetRadarFeed({
      onConnectionChange: setRadarFeedState,
      onSubscriptionStatsChange: setRadarSubscriptionStats,
      onSymbolMultipliersLoaded: handleRadarSymbolMultipliersLoaded,
      onHistoryLoaded: handleRadarHistoryLoaded,
      onLiveBarUpdate: handleRadarLiveBarUpdate,
      onSymbolTick: handleRadarSymbolTick,
      onClosedBar: handleRadarClosedBar,
      onSymbolError: handleRadarSymbolError,
    });
    radarFeedRef.current = feed;
    return () => {
      feed.dispose();
      radarFeedRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    radarFeedRef.current?.updateCallbacks({
      onConnectionChange: setRadarFeedState,
      onSubscriptionStatsChange: setRadarSubscriptionStats,
      onSymbolMultipliersLoaded: handleRadarSymbolMultipliersLoaded,
      onHistoryLoaded: handleRadarHistoryLoaded,
      onLiveBarUpdate: handleRadarLiveBarUpdate,
      onSymbolTick: handleRadarSymbolTick,
      onClosedBar: handleRadarClosedBar,
      onSymbolError: handleRadarSymbolError,
    });
  }, [
    handleRadarSymbolMultipliersLoaded,
    handleRadarHistoryLoaded,
    handleRadarLiveBarUpdate,
    handleRadarSymbolTick,
    handleRadarClosedBar,
    handleRadarSymbolError,
  ]);

  // Pré-carrega multiplicadores reais (`contracts_for`) via ponte principal para o ativo focado e todos os ativos únicos do Radar
  useEffect(() => {
    if (dataSource !== 'DERIV_WS' || !bridgeRef.current) return;
    const uniqueSymbols = Array.from(
      new Set<string>([selectedSymbol, ...effectiveRadarSlotSpecs.map((s) => s.symbol)])
    );
    for (const sym of uniqueSymbols) {
      if (!hasValidLiveMultipliers(liveMultipliersRef.current[sym])) {
        void bridgeRef.current.fetchMultipliersForSymbol(sym);
      }
    }
  }, [dataSource, selectedSymbol, effectiveRadarSlotSpecs]);

  // Atualiza assinaturas quando mudam as vagas (até 16 em Paper/Demo Multi-TF ou Top 8 em Real/Piloto) ou o botão Ativar/Pausar
  useEffect(() => {
    const nextKeySet = new Set(
      effectiveRadarSlotSpecs.map((s) => buildRadarSlotKey(s.symbol, s.timeframe))
    );
    activeRadarSlotKeysRef.current = nextKeySet;

    setRadarSlotsByKey((prev) => {
      const next: Record<string, OmniV10RadarSlotState> = {};
      for (const specItem of effectiveRadarSlotSpecs) {
        const key = buildRadarSlotKey(specItem.symbol, specItem.timeframe);
        const existing = prev[key];
        if (existing && existing.timeframe === specItem.timeframe) {
          next[key] = existing;
        } else {
          next[key] = createSyncingRadarSlot({
            symbol: specItem.symbol,
            timeframe: specItem.timeframe,
            catalogItem: liveActiveSymbolsRef.current.find((item) => item.symbol === specItem.symbol),
            liveMultipliers: liveMultipliersRef.current[specItem.symbol],
            realCostStore: realCostStoreRef.current,
            hunterMatch: hunterResultsRef.current.find(
              (r) => r.symbol === specItem.symbol && (r.timeframe ?? 'M1') === specItem.timeframe
            ),
          });
        }
      }
      return next;
    });

    if (!radarMonitoringEnabled || effectiveRadarSlotSpecs.length === 0) {
      radarFeedRef.current?.stop();
      return;
    }

    if (isRadarMultiTfActive) {
      radarFeedRef.current?.startSlots(effectiveRadarSlotSpecs, MAX_RADAR_MULTI_TF_SLOTS);
    } else {
      radarFeedRef.current?.start(radarSymbols, selectedTimeframe);
    }
  }, [
    effectiveRadarSlotSpecs,
    isRadarMultiTfActive,
    radarSymbols,
    selectedTimeframe,
    radarMonitoringEnabled,
  ]);

  const orderedRadarSlots = useMemo<OmniV10RadarSlotState[]>(
    () =>
      effectiveRadarSlotSpecs.map((specItem) => {
        const key = buildRadarSlotKey(specItem.symbol, specItem.timeframe);
        return (
          radarSlotsByKey[key] ??
          createSyncingRadarSlot({
            symbol: specItem.symbol,
            timeframe: specItem.timeframe,
            catalogItem: activeSymbolsByCode.get(specItem.symbol),
            liveMultipliers: liveMultipliersBySymbol[specItem.symbol],
            realCostStore,
            hunterMatch: hunterResults.find(
              (r) => r.symbol === specItem.symbol && (r.timeframe ?? 'M1') === specItem.timeframe
            ),
          })
        );
      }),
    [
      effectiveRadarSlotSpecs,
      radarSlotsByKey,
      activeSymbolsByCode,
      liveMultipliersBySymbol,
      realCostStore,
      hunterResults,
    ]
  );

  const hunterEligibleCount = useMemo(
    () =>
      hunterResults.filter(
        (r) =>
          r.catalogStatus !== 'MARKET_CLOSED' &&
          r.catalogStatus !== 'NO_MULTIPLIER' &&
          r.hasMultiplierContracts !== false
      ).length,
    [hunterResults]
  );

  const handleLoadTop8FromHunter = useCallback(() => {
    if (isMultiTimeframeRadarAllowed(executionModeRef.current)) {
      const slots = selectMultiTimeframeRadarSlots({
        hunterResults: hunterResultsRef.current,
        timeframes: radarMultiTimeframes,
        maxSlots: MAX_RADAR_MULTI_TF_SLOTS,
      });
      setRadarMultiTfSlots(slots);
      setRadarMonitoringEnabled(true);
      setActiveTab('RADAR');
      const uniqueSyms = Array.from(new Set(slots.map((s) => s.symbol)));
      pushLog(
        'INFO',
        selectedSymbolRef.current,
        `Radar Multi-TF carregado (${slots.length} vagas em ${radarMultiTimeframes.join('/')} · ${uniqueSyms.length} ativos únicos): ${uniqueSyms.join(', ')}.`
      );
      return;
    }

    const picked = selectTopPromisingRadarAssets({
      hunterResults: hunterResultsRef.current,
      maxSlots: MAX_RADAR_WATCHLIST_SLOTS,
    });
    setRadarSymbols(picked);
    setRadarMonitoringEnabled(true);
    setActiveTab('RADAR');
    pushLog(
      'INFO',
      selectedSymbolRef.current,
      `Radar Top 8 carregado (${picked.length} ativos diversificados em ${selectedTimeframeRef.current}): ${picked.join(', ')}.`
    );
  }, [pushLog, radarMultiTimeframes]);

  const handleToggleMultiTimeframe = useCallback(
    (tf: OmniV10Timeframe) => {
      if (!isMultiTimeframeRadarAllowed(executionModeRef.current)) return;
      setRadarMultiTimeframes((prev) => {
        const exists = prev.includes(tf);
        if (exists && prev.length <= 1) return prev; // mantém ao menos 1 timeframe ativo
        const nextTfs = sanitizeMultiTfTimeframes(
          exists ? prev.filter((item) => item !== tf) : [...prev, tf]
        );
        const currentUniqueSymbols = Array.from(
          new Set(radarMultiTfSlots.map((s) => s.symbol))
        );
        const rebuilt = selectMultiTimeframeRadarSlots({
          hunterResults: hunterResultsRef.current,
          timeframes: nextTfs,
          preferredSymbols: currentUniqueSymbols.length > 0 ? currentUniqueSymbols : undefined,
          maxSlots: MAX_RADAR_MULTI_TF_SLOTS,
        });
        setRadarMultiTfSlots(rebuilt);
        pushLog(
          'INFO',
          selectedSymbolRef.current,
          `Radar Multi-TF atualizado para [${nextTfs.join(', ')}] (${rebuilt.length} vagas ativas).`
        );
        return nextTfs;
      });
    },
    [pushLog, radarMultiTfSlots]
  );

  const handleAddRadarSlot = useCallback(
    (sym: string, tf: OmniV10Timeframe) => {
      if (!isMultiTimeframeRadarAllowed(executionModeRef.current)) return;
      const cleanSym = sym.trim();
      if (!cleanSym || !RADAR_MULTI_TF_ALLOWED_TIMEFRAMES.includes(tf)) return;
      setRadarMultiTfSlots((prev) => {
        const key = buildRadarSlotKey(cleanSym, tf);
        if (prev.some((s) => buildRadarSlotKey(s.symbol, s.timeframe) === key)) {
          return prev;
        }
        if (prev.length >= MAX_RADAR_MULTI_TF_SLOTS) {
          return prev;
        }
        return [...prev, { symbol: cleanSym, timeframe: tf }];
      });
      setRadarMultiTimeframes((prev) =>
        prev.includes(tf) ? prev : sanitizeMultiTfTimeframes([...prev, tf])
      );
      setRadarMonitoringEnabled(true);
    },
    []
  );

  const handleToggleSymbolInRadar = useCallback(
    (sym: string) => {
      if (isMultiTimeframeRadarAllowed(executionModeRef.current)) {
        setRadarMultiTfSlots((prev) => {
          const alreadyHas = prev.some((s) => s.symbol === sym);
          if (alreadyHas) {
            return prev.filter((s) => s.symbol !== sym);
          }
          const next = [...prev];
          for (const tf of radarMultiTimeframes) {
            if (next.length >= MAX_RADAR_MULTI_TF_SLOTS) break;
            const key = buildRadarSlotKey(sym, tf);
            if (!next.some((s) => buildRadarSlotKey(s.symbol, s.timeframe) === key)) {
              next.push({ symbol: sym, timeframe: tf });
            }
          }
          return next;
        });
        return;
      }

      setRadarSymbols((prev) => {
        if (prev.includes(sym)) {
          return prev.filter((s) => s !== sym);
        }
        if (prev.length >= MAX_RADAR_WATCHLIST_SLOTS) {
          // Substitui o último slot mantendo no máximo 8 ativos simultâneos
          return [...prev.slice(0, MAX_RADAR_WATCHLIST_SLOTS - 1), sym];
        }
        return [...prev, sym];
      });
    },
    [radarMultiTimeframes]
  );

  const handleRemoveSymbolFromRadar = useCallback((symbolOrSlotKey: string) => {
    if (isMultiTimeframeRadarAllowed(executionModeRef.current)) {
      setRadarMultiTfSlots((prev) =>
        prev.filter((s) => {
          const key = buildRadarSlotKey(s.symbol, s.timeframe);
          return key !== symbolOrSlotKey && s.symbol !== symbolOrSlotKey;
        })
      );
      return;
    }
    setRadarSymbols((prev) => prev.filter((s) => s !== symbolOrSlotKey));
  }, []);

  // ---- Fase B: Atualiza matriz custo/stop nos 5 timeframes (M1, M5, M15, H1, H4) sem trocar timeframe automaticamente ----
  const refreshTimeframeMatrix = useCallback(async (sym: string) => {
    if (mtfAbortRef.current) {
      mtfAbortRef.current.abort();
    }
    const controller = new AbortController();
    mtfAbortRef.current = controller;
    setMtfLoading(true);
    try {
      const snap = await fetchMultiTimeframeCandlesSnapshot({
        symbol: sym,
        countPerTimeframe: 120,
      });
      if (!controller.signal.aborted && sym === selectedSymbolRef.current) {
        setMtfCandlesByTf(snap);
      }
    } catch {
      // ignora abort/offline; a matriz mantém o timeframe ativo
    } finally {
      if (!controller.signal.aborted) {
        setMtfLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setMtfCandlesByTf({});
    const timer = setTimeout(() => {
      void refreshTimeframeMatrix(selectedSymbol);
    }, 900);
    return () => {
      clearTimeout(timer);
      mtfAbortRef.current?.abort();
    };
  }, [selectedSymbol, refreshTimeframeMatrix]);

  // ---- Fase 0.7 + Fase B: Troca de ativo protegida contra posições órfãs ----
  const handleSelectSymbol = useCallback(
    (rawSymbol: string) => {
      const nextSymbol = rawSymbol.trim();
      if (!nextSymbol || nextSymbol === selectedSymbolRef.current) return;

      // Bloqueia troca se houver posição aberta no Paper (evita posição órfã congelada)
      const openPaper = positionsRef.current.filter((p) => p.mode === 'DERIV_LIVE_PAPER');
      if (openPaper.length > 0) {
        pushLog(
          'GUARD',
          selectedSymbolRef.current,
          `Troca de ativo bloqueada (Fase 0.7): feche a(s) ${openPaper.length} posição(ões) Paper aberta(s) em ${openPaper[0].symbol} antes de trocar para ${nextSymbol}.`
        );
        return;
      }

      const openBroker = positionsRef.current.filter((p) => isBrokerExecutionMode(p.mode));
      if (openBroker.length > 0) {
        pushLog(
          'GUARD',
          nextSymbol,
          `Aviso (Fase 0.7): ${openBroker.length} contrato(s) Deriv aberto(s) continuam assinados via proposal_open_contract enquanto o gráfico exibe ${nextSymbol}.`
        );
      }

      const nextTf: OmniV10Timeframe =
        timeframeBySymbolRef.current[nextSymbol] ?? selectedTimeframeRef.current;
      testedTimeframesRef.current.add(nextTf);

      setSelectedSymbol(nextSymbol);
      selectedSymbolRef.current = nextSymbol;
      setSelectedTimeframe(nextTf);
      selectedTimeframeRef.current = nextTf;
      lastEntryBarRef.current = 0;
      lastEvaluatedClosedBarTsRef.current = 0;
      rawCandlesRef.current = [];
      setRawCandles([]);
      recentTicksRef.current = [];
      setRecentTicks([]);
      lastTickRef.current = null;
      setLastTick(null);
      setShadowVariants(createInitialV10ShadowVariants(nextSymbol));
      const catalogEntry = liveActiveSymbolsRef.current.find((item) => item.symbol === nextSymbol);
      const nextSpec = resolveOmniV10AssetSpec(nextSymbol, catalogEntry, liveMultipliersRef.current[nextSymbol]);
      void bridgeRef.current?.switchSymbol(nextSymbol, nextTf);
      pushLog('HUNTER', nextSymbol, `Mesa sintonizada em ${nextSpec.label} (${nextSymbol} · ${nextTf}).`);
    },
    [pushLog]
  );

  // ---- Fase B: Troca manual explícita de timeframe por ativo (NUNCA automática!) ----
  const handleSelectTimeframe = useCallback(
    (nextTf: OmniV10Timeframe) => {
      if (nextTf === selectedTimeframeRef.current) return;

      const openPaper = positionsRef.current.filter((p) => p.mode === 'DERIV_LIVE_PAPER');
      if (openPaper.length > 0) {
        pushLog(
          'GUARD',
          selectedSymbolRef.current,
          `Troca de timeframe bloqueada: feche a(s) ${openPaper.length} posição(ões) Paper aberta(s) antes de trocar de ${selectedTimeframeRef.current} para ${nextTf}.`
        );
        return;
      }

      const sym = selectedSymbolRef.current;
      testedTimeframesRef.current.add(nextTf);
      setArmed(false);
      setRealModeConfirmed(false);
      setSelectedTimeframe(nextTf);
      selectedTimeframeRef.current = nextTf;
      setTimeframeBySymbol((prev) => ({ ...prev, [sym]: nextTf }));
      lastEntryBarRef.current = 0;
      lastEvaluatedClosedBarTsRef.current = 0;
      rawCandlesRef.current = [];
      setRawCandles([]);
      recentTicksRef.current = [];
      setRecentTicks([]);
      setShadowVariants(createInitialV10ShadowVariants(sym));
      void bridgeRef.current?.switchTimeframe(nextTf);
      pushLog(
        'GUARD',
        sym,
        `Timeframe alterado manualmente para ${nextTf} em ${sym}. Motor desarmado — histórico, validação e amostra isolados por (${sym}, ${nextTf}).`
      );
    },
    [pushLog]
  );

  // ---- Caçador Multi-Ativos Walk-Forward OOS (Fase D: paginado no TF ativo + correção completa + 3 estados honestos) ----
  const runHunterScan = useCallback(
    async (filterOverride?: HunterFilterClass) => {
      if (hunterAbortRef.current) {
        hunterAbortRef.current.abort();
      }
      const controller = new AbortController();
      hunterAbortRef.current = controller;

      const filterToUse = filterOverride ?? hunterFilter;
      const activeTf = selectedTimeframeRef.current;
      testedTimeframesRef.current.add(activeTf);
      const targetCandles = HUNTER_SCAN_TARGET_BY_TF[activeTf];

      setHunterScanning(true);
      setHunterProgress({ done: 0, total: 0 });

      // Catálogo completo sem truncamento: inclui TODOS os ativos Deriv (abertos, fechados e sem Multiplier)
      // para consulta via `contracts_for` em fila com limite de taxa.
      const fullCatalogSymbols: DerivActiveSymbolItem[] =
        liveActiveSymbolsRef.current.length > 0
          ? (() => {
              const seen = new Set<string>();
              const list: DerivActiveSymbolItem[] = [];
              for (const item of liveActiveSymbolsRef.current) {
                if (seen.has(item.symbol)) continue;
                seen.add(item.symbol);
                list.push(item);
              }
              for (const preset of OMNI_V10_ASSET_UNIVERSE) {
                if (seen.has(preset.symbol)) continue;
                seen.add(preset.symbol);
                list.push({
                  symbol: preset.symbol,
                  displayName: preset.label,
                  market: preset.assetClass.toLowerCase(),
                  submarket: '',
                  pipSize: preset.pipSize,
                  exchangeIsOpen: true,
                  isTradingSuspended: false,
                });
              }
              return list;
            })()
          : [];

      pushLog(
        'HUNTER',
        selectedSymbolRef.current,
        `Triagem OOS do catálogo completo iniciada (${filterToUse} · ${activeTf} · ${fullCatalogSymbols.length || OMNI_V10_ASSET_UNIVERSE.length} ativos) — verificando MULTUP/MULTDOWN via contracts_for com fila limitada e baixando até ${targetCandles.toLocaleString()} velas reais/ativo...`
      );

      try {
        const results = await scanDerivUniverseOos({
          config: riskConfigRef.current,
          filterClass: filterToUse,
          activeSymbols: fullCatalogSymbols.length > 0 ? fullCatalogSymbols : undefined,
          timeframe: activeTf,
          targetCandles,
          timeframesTestedCount: testedTimeframesRef.current.size,
          realCostStore: realCostStoreRef.current,
          signal: controller.signal,
          onProgress: (done, total) => {
            setHunterProgress({ done, total });
          },
        });
        if (controller.signal.aborted) return;
        setHunterResults(results);

        const readyList = results.filter((r) => (r.catalogStatus ?? 'MULTIPLIER_READY') === 'MULTIPLIER_READY');
        const closedCount = results.filter((r) => r.catalogStatus === 'MARKET_CLOSED').length;
        const noMultCount = results.filter((r) => r.catalogStatus === 'NO_MULTIPLIER').length;
        const top = readyList[0] ?? results[0];
        if (top) {
          pushLog(
            'HUNTER',
            top.symbol,
            `Triagem OOS ${activeTf} concluída (${results.length} ativos no catálogo · ${readyList.length} com Multiplier · ${closedCount} mercado fechado · ${noMultCount} sem Multiplier): #1 ${top.shortLabel} [${hunterStatusLabel(top.hunterStatus)}] | ${top.deliveredCandles ?? 0} velas (${(top.deliveredSpanDays ?? 0).toFixed(1)}d) | E(R) ${top.oosExpectancyR >= 0 ? '+' : ''}${top.oosExpectancyR.toFixed(2)}R`
          );

          if (
            riskConfigRef.current.autoRotateToBestAsset &&
            top.dataSource === 'DERIV_WS' &&
            top.hunterStatus === 'APROVADO' &&
            (top.catalogStatus ?? 'MULTIPLIER_READY') === 'MULTIPLIER_READY' &&
            positionsRef.current.length === 0 &&
            top.symbol !== selectedSymbolRef.current
          ) {
            handleSelectSymbol(top.symbol);
          }
        }
      } finally {
        if (!controller.signal.aborted) {
          setHunterScanning(false);
        }
      }
    },
    [hunterFilter, handleSelectSymbol, pushLog]
  );

  // ---- Fase 1.6 + Fase B/C/D: Validação Walk-Forward Profunda Paginada no Timeframe Escolhido ----
  const runDeepValidation20k = useCallback(async () => {
    if (deepAbortRef.current) {
      deepAbortRef.current.abort();
    }
    const controller = new AbortController();
    deepAbortRef.current = controller;

    const sym = selectedSymbolRef.current;
    const activeTf = selectedTimeframeRef.current;
    testedTimeframesRef.current.add(activeTf);
    const catalogEntry = liveActiveSymbolsRef.current.find((item) => item.symbol === sym);
    const activeSpec = resolveOmniV10AssetSpec(sym, catalogEntry, liveMultipliersRef.current[sym]);
    const targetCount = DEEP_VALIDATION_TARGET_BY_TF[activeTf];

    setDeepValidation({ running: true, loaded: 0, target: targetCount, result: null, error: null });
    pushLog(
      'HUNTER',
      sym,
      `Iniciando Validação Profunda (${activeTf}): baixando até ${targetCount.toLocaleString()} velas ${activeTf} reais de ${sym} na Deriv...`
    );

    try {
      const fetched = await fetchPaginatedDerivCandles({
        symbol: sym,
        timeframe: activeTf,
        targetCount,
        signal: controller.signal,
        onProgress: (loaded, target) => {
          setDeepValidation((prev) => ({ ...prev, loaded, target }));
        },
      });
      if (controller.signal.aborted) return;

      if (fetched.source !== 'DERIV_WS' || fetched.candles.length < 200) {
        const err = fetched.error ?? `Histórico profundo ${activeTf} insuficiente (${fetched.candles.length} velas entregues).`;
        setDeepValidation({ running: false, loaded: fetched.candles.length, target: targetCount, result: null, error: err });
        pushLog('RISK', sym, `Validação Profunda ${activeTf} falhou: ${err}`);
        return;
      }

      const report = runWalkForwardOosValidation({
        rawCandles: fetched.candles,
        spec: activeSpec,
        config: riskConfigRef.current,
        dataSource: 'DERIV_WS',
        numTestedTrials: countEligibleTestedTrials(hunterResults, 16),
        timeframe: activeTf,
        timeframesTestedCount: testedTimeframesRef.current.size,
        realCostStore: realCostStoreRef.current,
      });

      setDeepValidation({
        running: false,
        loaded: fetched.candles.length,
        target: targetCount,
        result: report,
        error: null,
      });

      // Atualiza resultado no ranking e grava na Governança Adaptativa com o timeframe exato
      setHunterResults((prev) => {
        const rest = prev.filter((r) => !(r.symbol === sym && (r.timeframe ?? 'M1') === activeTf));
        return [report, ...rest];
      });
      setGovernanceState((prevGov) =>
        recordOosValidationOnChampion(prevGov, {
          symbol: sym,
          strategy: report.recommendedStrategy,
          timeframe: activeTf,
          passedDeepValidation: report.passedDeepValidation,
          oosTrades: report.oosTrades,
          oosLowerCiR: report.bootstrapLowerCiR,
          holdoutLowerCiR: report.holdoutLowerCiR,
        })
      );

      pushLog(
        report.passedDeepValidation ? 'HUNTER' : 'RISK',
        sym,
        `Validação Profunda ${activeTf} (${fetched.deliveredCandles} velas · ${fetched.deliveredSpanDays.toFixed(1)}d · ${report.totalHypothesesTested ?? 6} hipóteses): [${hunterStatusLabel(report.hunterStatus)}] | OOS ${report.oosTrades}t | E(R) ${report.oosExpectancyR >= 0 ? '+' : ''}${report.oosExpectancyR.toFixed(3)}R | IC inf ${report.bootstrapLowerCiR.toFixed(3)}R | DSR ${(report.deflatedSharpeProb * 100).toFixed(0)}% | ${report.passedDeepValidation ? 'APROVADO EM VALIDAÇÃO PROFUNDA' : report.blockReason ?? 'NÃO OPERAR'}`
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        const msg = err instanceof Error ? err.message : 'Erro na validação profunda.';
        setDeepValidation((prev) => ({ ...prev, running: false, error: msg }));
      }
    }
  }, [hunterResults.length, pushLog]);

  // Dispara o primeiro scan do Caçador automaticamente na abertura (Sintéticos 24/7)
  useEffect(() => {
    const timer = setTimeout(() => {
      void runHunterScan('SYNTH_24X7');
    }, 600);
    return () => {
      clearTimeout(timer);
      hunterAbortRef.current?.abort();
      deepAbortRef.current?.abort();
      mtfAbortRef.current?.abort();
    };
  }, []);

  // Re-scan automático periódico se configurado
  useEffect(() => {
    if (!riskConfig.autoScanIntervalMin) return;
    const id = setInterval(() => {
      void runHunterScan();
    }, riskConfig.autoScanIntervalMin * 60_000);
    return () => clearInterval(id);
  }, [riskConfig.autoScanIntervalMin, runHunterScan]);

  // ---- Item 2: Qualquer mudança em parâmetro de estratégia ou risco cria nova versão não validada e desarma o motor ----
  const updateGovernedRiskConfig = useCallback(
    (updater: (prev: OmniV10RiskConfig) => OmniV10RiskConfig, reasonLabel?: string) => {
      const prevConfig = riskConfigRef.current;
      const nextConfig = updater(prevConfig);
      const res = applyGovernedConfigChange({
        prevConfig,
        nextConfig,
        governance: governanceRef.current,
        armed: armedRef.current,
        realModeConfirmed: realModeConfirmedRef.current,
        reasonLabel,
      });
      setRiskConfig(res.config);
      if (res.versionCreated || res.versionReused) {
        setGovernanceState(res.governance);
        setArmed(false);
        setRealModeConfirmed(false);
        pushLog(
          'GUARD',
          selectedSymbolRef.current,
          res.versionReused
            ? `Parâmetro confirmado (${reasonLabel ?? 'estratégia/risco'}): versão existente ${res.governance.championVersionId} reutilizada com seu histórico preservado e motor desarmado.`
            : `Parâmetro confirmado (${reasonLabel ?? 'estratégia/risco'}): nova versão não validada ${res.governance.championVersionId} criada e motor desarmado.`
        );
      }
    },
    [pushLog]
  );

  // ---- Aplicar Preset de Banca ($10–$500) — FASE 0.6 + Item 2: preserva travas diárias, cria nova versão e desarma ----
  const applyBankrollPreset = useCallback(
    (preset: (typeof OMNI_V10_BANKROLL_PRESETS)[number]) => {
      updateGovernedRiskConfig(
        (prev) => ({
          ...prev,
          bankrollUsd: preset.bankrollUsd,
          fixedStakeUsd: preset.fixedStakeUsd,
          dailyMaxLossUsd: preset.dailyMaxLossUsd,
          dailyProfitTargetUsd: preset.dailyProfitTargetUsd,
          hwmLockMinProfitUsd: preset.hwmLockMinProfitUsd,
        }),
        `Preset Banca ${preset.label}`
      );
      if (executionModeRef.current === 'DERIV_LIVE_PAPER') {
        setAccount((prev) => {
          const nextBal = Number(Math.max(0, preset.bankrollUsd + prev.realizedDailyPnlUsd).toFixed(2));
          return {
            ...prev,
            balanceUsd: nextBal,
            equityUsd: Number((nextBal + prev.floatingPnlUsd).toFixed(2)),
          };
        });
      }
      pushLog(
        'RISK',
        selectedSymbolRef.current,
        `Preset ${preset.label} aplicado (Banca $${preset.bankrollUsd}, Stake $${preset.fixedStakeUsd.toFixed(2)}, Stop -$${preset.dailyMaxLossUsd}). Travas diárias UTC e P&L realizado do dia permanecem intactos (Fase 0.6).`
      );
    },
    [pushLog, updateGovernedRiskConfig]
  );

  // ---- Fase 2: Promoção estatística Campeão x Desafiante (nunca cega!) + Versionamento ----
  const promoteShadowVariant = useCallback(
    (variant: OmniV10ShadowVariant) => {
      const championTrades = closedTradesRef.current.filter((t) => t.dataSource === 'DERIV_WS');
      const challengerTrades = variant.closedTrades.filter((t) => t.dataSource === 'DERIV_WS');
      const check = evaluateChampionPromotion({
        championNetR: championTrades.map((t) => t.rMultiple),
        challengerNetR: challengerTrades.map((t) => t.rMultiple),
        minSampleSize: 30,
      });

      if (!check.shouldPromote) {
        pushLog(
          'GUARD',
          selectedSymbolRef.current,
          `Promoção de "${variant.name}" RECUSADA (Fase 2): ${check.reason}`
        );
        return;
      }

      const nextConfig: OmniV10RiskConfig = {
        ...riskConfigRef.current,
        ...variant.overrides,
      };
      setRiskConfig(nextConfig);
      setArmed(false);
      setRealModeConfirmed(false);
      setGovernanceState((prevGov) =>
        registerParamVersion(prevGov, {
          label: variant.name,
          source: 'SHADOW_PROMOTION',
          params: extractStrategyParamsSnapshot(nextConfig),
          note: `Promoção estatística aprovada: ${check.reason}`,
        })
      );
      pushLog(
        'INFO',
        selectedSymbolRef.current,
        `Modelo "${variant.name}" promovido e versionado (Fase 2): ${check.reason}. Motor desarmado — nova versão requer revalidação OOS+Demo antes de liberar Conta Real.`
      );
    },
    [pushLog]
  );

  // ---- Fase 2: Rollback de versão de parâmetros em 1 clique ----
  const handleRollbackVersion = useCallback(
    (versionId: string) => {
      const nextGov = rollbackToParamVersion(governanceRef.current, versionId);
      const restored = nextGov.versions.find((v) => v.versionId === versionId);
      if (!restored) return;
      setGovernanceState(nextGov);
      setArmed(false);
      setRealModeConfirmed(false);
      setRiskConfig((prev) => ({
        ...prev,
        ...restored.params,
      }));
      pushLog(
        'GUARD',
        selectedSymbolRef.current,
        `Rollback concluído para versão ${versionId} (${restored.label}). Motor desarmado.`
      );
    },
    [pushLog]
  );

  // ---- Exportar Ledger Completo de Sinais (Fase 2) ----
  const exportSignalLedger = useCallback(async () => {
    const records = await omniV10SignalLedger.exportRecent(5000);
    const blob = new Blob([JSON.stringify({ suite: 'Apex Omni-Desk v10 Signal Ledger', count: records.length, records }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex-omni-v10-signal-ledger-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const realPilotGate = useMemo(() => evaluateRealPilotGate(realPilotState), [realPilotState]);

  const handleFocusRadarSlot = useCallback(
    (sym: string, tf?: OmniV10Timeframe) => {
      const cleanSym = sym.trim();
      if (!cleanSym) return;
      if (cleanSym === selectedSymbolRef.current) {
        if (tf && tf !== selectedTimeframeRef.current) {
          handleSelectTimeframe(tf);
        }
        return;
      }
      if (tf) {
        timeframeBySymbolRef.current = {
          ...timeframeBySymbolRef.current,
          [cleanSym]: tf,
        };
        setTimeframeBySymbol((prev) => ({ ...prev, [cleanSym]: tf }));
      }
      handleSelectSymbol(cleanSym);
    },
    [handleSelectSymbol, handleSelectTimeframe]
  );

  // ---- Exportar Relatório Post-Mortem JSON Completo (schema omni-v10-postmortem-2.0) ----
  const exportPostMortem = useCallback(async () => {
    const idbLedger = await omniV10SignalLedger.exportRecent(2000).catch(() => []);
    const signalLedger = idbLedger.length > 0 ? idbLedger : recentLedgerRecords;
    const payload = buildOmniV10PostMortemReport({
      exportedAtIso: new Date().toISOString(),
      executionMode,
      dataSource,
      symbol: selectedSymbol,
      timeframe: selectedTimeframe,
      assetSpec: spec,
      account,
      riskConfig,
      riskLocks: {
        armed,
        realModeConfirmed,
        hardLockReason,
        consecutiveLosses,
        cooldownUntil,
        activeUtcDay,
        accountKey: currentAccountKey,
        liveCostToStopRatio: Number(liveCostToStopRatio.toFixed(4)),
        fixedStakeRealRiskUsd: Number(fixedStakeRealRiskUsd.toFixed(2)),
        currentRecommendedMultiplier,
      },
      telemetry,
      kellySnapshot,
      sessionMetrics,
      governanceState,
      realModeGate,
      realPilot: {
        state: realPilotState,
        gate: realPilotGate,
        sessionConfirmed: realPilotConfirmed,
      },
      deepValidationResult: deepValidation.result,
      hunterResults,
      openPositions: positions,
      unclosedBrokerAlerts,
      closedTrades,
      equityCurve,
      shadowVariants,
      recentCandles: enrichedCandles,
      logs,
      signalLedger,
      activeAssetCostProfile,
      timeframeCostMatrix,
      liveConstraints,
      radarSlots: orderedRadarSlots,
      radarSubscriptionStats,
      radarMultiTfEnabled: isRadarMultiTfActive,
    });
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex-omni-desk-v10-${selectedSymbol}-${selectedTimeframe}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [
    executionMode,
    dataSource,
    selectedSymbol,
    selectedTimeframe,
    spec,
    account,
    riskConfig,
    armed,
    realModeConfirmed,
    hardLockReason,
    consecutiveLosses,
    cooldownUntil,
    activeUtcDay,
    currentAccountKey,
    liveCostToStopRatio,
    fixedStakeRealRiskUsd,
    currentRecommendedMultiplier,
    telemetry,
    kellySnapshot,
    sessionMetrics,
    governanceState,
    realModeGate,
    realPilotState,
    realPilotGate,
    realPilotConfirmed,
    deepValidation.result,
    hunterResults,
    positions,
    unclosedBrokerAlerts,
    closedTrades,
    equityCurve,
    shadowVariants,
    enrichedCandles,
    logs,
    recentLedgerRecords,
    activeAssetCostProfile,
    timeframeCostMatrix,
    liveConstraints,
    orderedRadarSlots,
    radarSubscriptionStats,
    isRadarMultiTfActive,
  ]);

  // ---- Exportar Estudo Completo "Por que não operei & Auditoria" JSON ----
  const exportAuditStudyJson = useCallback(async () => {
    const idbLedger = await omniV10SignalLedger.exportRecent(2000).catch(() => []);
    const signalLedger = idbLedger.length > 0 ? idbLedger : recentLedgerRecords;
    const fullPostMortem = buildOmniV10PostMortemReport({
      exportedAtIso: new Date().toISOString(),
      executionMode,
      dataSource,
      symbol: selectedSymbol,
      timeframe: selectedTimeframe,
      assetSpec: spec,
      account,
      riskConfig,
      riskLocks: {
        armed,
        realModeConfirmed,
        hardLockReason,
        consecutiveLosses,
        cooldownUntil,
        activeUtcDay,
        accountKey: currentAccountKey,
        liveCostToStopRatio: Number(liveCostToStopRatio.toFixed(4)),
        fixedStakeRealRiskUsd: Number(fixedStakeRealRiskUsd.toFixed(2)),
        currentRecommendedMultiplier,
      },
      telemetry,
      kellySnapshot,
      sessionMetrics,
      governanceState,
      realModeGate,
      realPilot: {
        state: realPilotState,
        gate: realPilotGate,
        sessionConfirmed: realPilotConfirmed,
      },
      deepValidationResult: deepValidation.result,
      hunterResults,
      openPositions: positions,
      unclosedBrokerAlerts,
      closedTrades,
      equityCurve,
      shadowVariants,
      recentCandles: enrichedCandles,
      logs,
      signalLedger,
      activeAssetCostProfile,
      timeframeCostMatrix,
      liveConstraints,
      radarSlots: orderedRadarSlots,
      radarSubscriptionStats,
      radarMultiTfEnabled: isRadarMultiTfActive,
    });
    const studyBundle = {
      schemaVersion: 'omni-v10-audit-study-1.0',
      exportedAt: fullPostMortem.exportedAt,
      executionMode,
      activeFocus: { symbol: selectedSymbol, timeframe: selectedTimeframe },
      auditStudyReport: fullPostMortem.auditStudyReport,
      blockedSignalsSummary: fullPostMortem.blockedSignalsSummary,
      performanceBySymbol: fullPostMortem.performanceBreakdown.bySymbol,
      performanceByTimeframe: fullPostMortem.performanceBreakdown.byTimeframe,
      performanceByAssetAndTimeframe: fullPostMortem.performanceBreakdown.assetTimeframeTable,
      realCostsSummary: fullPostMortem.realCostsSummary,
      signalLedger: fullPostMortem.signalLedger,
      logs: fullPostMortem.logs,
    };
    const blob = new Blob([JSON.stringify(studyBundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex-omni-v10-estudo-auditoria-${selectedSymbol}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [
    executionMode,
    dataSource,
    selectedSymbol,
    selectedTimeframe,
    spec,
    account,
    riskConfig,
    armed,
    realModeConfirmed,
    hardLockReason,
    consecutiveLosses,
    cooldownUntil,
    activeUtcDay,
    currentAccountKey,
    liveCostToStopRatio,
    fixedStakeRealRiskUsd,
    currentRecommendedMultiplier,
    telemetry,
    kellySnapshot,
    sessionMetrics,
    governanceState,
    realModeGate,
    realPilotState,
    realPilotGate,
    realPilotConfirmed,
    deepValidation.result,
    hunterResults,
    positions,
    unclosedBrokerAlerts,
    closedTrades,
    equityCurve,
    shadowVariants,
    enrichedCandles,
    logs,
    recentLedgerRecords,
    activeAssetCostProfile,
    timeframeCostMatrix,
    liveConstraints,
    orderedRadarSlots,
    radarSubscriptionStats,
    isRadarMultiTfActive,
  ]);

  const hunterCatalogStats = useMemo(() => {
    let multiplierReady = 0;
    let marketClosed = 0;
    let noMultiplier = 0;
    for (const r of hunterResults) {
      if (r.catalogStatus === 'MARKET_CLOSED') marketClosed += 1;
      else if (r.catalogStatus === 'NO_MULTIPLIER') noMultiplier += 1;
      else multiplierReady += 1;
    }
    return {
      total: hunterResults.length,
      multiplierReady,
      marketClosed,
      noMultiplier,
    };
  }, [hunterResults]);

  const filteredHunterResults = useMemo(() => {
    const q = hunterSearch.trim().toLowerCase();
    if (!q) return hunterResults;
    return hunterResults.filter(
      (r) =>
        r.symbol.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q) ||
        r.verdict.toLowerCase().includes(q) ||
        (r.blockReason ?? '').toLowerCase().includes(q) ||
        (r.catalogStatus === 'MARKET_CLOSED' && 'mercado fechado'.includes(q)) ||
        (r.catalogStatus === 'NO_MULTIPLIER' && 'sem multiplier'.includes(q))
    );
  }, [hunterResults, hunterSearch]);

  const filteredLogs = useMemo(() => {
    if (logFilter === 'ALL') return logs;
    return logs.filter((l) => l.level === logFilter);
  }, [logs, logFilter]);

  const activeCooldownSec =
    cooldownUntil && cooldownUntil > cooldownNowMs
      ? Math.ceil((cooldownUntil - cooldownNowMs) / 1000)
      : 0;

  const shadowLeaderId = useMemo(() => {
    const withTrades = shadowVariants.filter((v) => v.closedTrades.length > 0);
    if (withTrades.length === 0) return null;
    const sorted = [...withTrades].sort((a, b) => {
      if (b.expectancyR !== a.expectancyR) return b.expectancyR - a.expectancyR;
      return b.netPnlUsd - a.netPnlUsd;
    });
    return sorted[0].id;
  }, [shadowVariants]);

  const topHunterPodium = useMemo(
    () => hunterResults.filter((r) => r.verdict !== 'BLOQUEADO').slice(0, 3),
    [hunterResults]
  );

  const connectionLabel =
    account.connectionState === 'LIVE_DERIV'
      ? 'Deriv Ao Vivo (Paper Realista)'
      : account.connectionState === 'AUTHORIZED_DEMO'
      ? `Deriv Demo API (${account.loginId ?? 'Conectado'})`
      : account.connectionState === 'AUTHORIZED_REAL'
      ? `Deriv Real API (${account.loginId ?? 'Conectado'})`
      : account.connectionState === 'FALLBACK_SIM'
      ? 'Fallback Local (Offline)'
      : account.connectionState === 'CONNECTING'
      ? 'Conectando Deriv WS...'
      : account.connectionState === 'ERROR'
      ? 'Erro de Conexão'
      : 'Desconectado';

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-4 pb-8">
      {/* ==================== HEADER INSTITUCIONAL ==================== */}
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-foreground">
                Apex Omni-Desk v10
              </h1>
              <span className="text-xs font-mono text-muted-foreground">
                Deriv Multipliers Nativo · Kalman + Hurst + Entropia + Caçador OOS
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span
                className={cn(
                  'font-medium',
                  account.connectionState === 'LIVE_DERIV' ||
                    account.connectionState === 'AUTHORIZED_DEMO' ||
                    account.connectionState === 'AUTHORIZED_REAL'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : account.connectionState === 'ERROR'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-amber-600 dark:text-amber-400'
                )}
              >
                {connectionLabel}
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">
                {spec.label} ({spec.symbol} · {selectedTimeframe})
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">
                Mult x{currentRecommendedMultiplier}
                {!coherentMultiplierCheck.coherent ? ' (incoerente)' : ''} ·{' '}
                {executionMode === 'DERIV_API_REAL_PILOT'
                  ? `Piloto Real $${REAL_PILOT_FIXED_STAKE_USD.toFixed(2)} (${realPilotState.pilotTradesCount}/${REAL_PILOT_MAX_TRADES}t · perda $${realPilotState.pilotCumulativeLossUsd.toFixed(2)}/$${REAL_PILOT_MAX_CUMULATIVE_LOSS_USD.toFixed(0)})`
                  : riskConfig.stakeMode === 'BAYESIAN_KELLY'
                  ? activeTrioSizing.isCollectionMode
                    ? `Stake $${activeTrioSizing.stakeUsd.toFixed(2)} (Coleta)`
                    : activeTrioSizing.shouldSkip
                    ? 'Não operar (f* ≤ 0)'
                    : `Stake $${activeTrioSizing.stakeUsd.toFixed(2)}`
                  : `Stake $${riskConfig.fixedStakeUsd.toFixed(2)} (Risco $${fixedStakeRealRiskUsd.toFixed(2)})`}
              </span>
              {activeTrioSizing.isCollectionMode && !isRealAccountMode(executionMode) && (
                <>
                  <span>·</span>
                  <span
                    data-testid="omni-v10-collection-badge"
                    className="inline-flex items-center rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide text-sky-700 dark:text-sky-300"
                    title="Sem amostra suficiente no quarteto (versão, ativo, estratégia, timeframe): usa stake mínimo Deriv ($1.00) em Paper/Demo mantendo todos os filtros de risco ativos. Nunca disponível em Conta Real."
                  >
                    MODO COLETA ({activeTrioSizing.trioSampleCount}/{activeTrioSizing.collectionMinTrades} · $
                    {activeTrioSizing.stakeUsd.toFixed(2)})
                  </span>
                </>
              )}
              <span>·</span>
              <span className="font-mono tabular-nums">
                Feed {dataSource === 'DERIV_WS' ? 'Deriv.com' : 'Local'} · Ping {account.pingMs}ms
              </span>
              {(account.connectionState === 'FALLBACK_SIM' ||
                account.connectionState === 'DISCONNECTED' ||
                account.connectionState === 'ERROR') && (
                <button
                  type="button"
                  onClick={() => {
                    pushLog('INFO', selectedSymbolRef.current, 'Tentando reconexão direta ao WebSocket Deriv.com...');
                    void bridgeRef.current?.connect(
                      executionModeRef.current,
                      selectedSymbolRef.current,
                      selectedTimeframeRef.current
                    );
                  }}
                  className="inline-flex items-center gap-1 rounded border border-border bg-muted/40 px-2 py-0.5 text-[11px] font-medium text-foreground hover:bg-muted transition-colors whitespace-nowrap"
                >
                  <RefreshCw className="h-3 w-3" />
                  Reconectar Deriv
                </button>
              )}
            </div>
          </div>

          {/* Controles Mestres (Armar / Kill Switch) */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              data-tip="omni-v10-hunter-btn"
              variant="outline"
              size="sm"
              onClick={() => {
                setActiveTab('HUNTER');
                void runHunterScan();
              }}
              disabled={hunterScanning}
              className="whitespace-nowrap shrink-0"
            >
              <Radar className={cn('mr-1.5 h-3.5 w-3.5', hunterScanning && 'animate-spin')} />
              {hunterScanning
                ? `Caçando (${hunterProgress.done}/${hunterProgress.total || '?'})`
                : 'Caçar Melhor Ativo'}
            </Button>

            <Button
              data-tip="omni-v10-arm-btn"
              size="sm"
              variant={armed ? 'secondary' : 'default'}
              disabled={
                Boolean(hardLockReason) ||
                governanceState.championStatus === 'DEMOTED_NO_TRADE' ||
                (executionMode === 'DERIV_API_REAL' && (!realModeConfirmed || !realModeGate.eligible)) ||
                (executionMode === 'DERIV_API_REAL_PILOT' &&
                  (!realPilotConfirmed || !realPilotGate.eligibleToConfirm)) ||
                dataSource !== 'DERIV_WS' ||
                account.connectionState === 'FALLBACK_SIM' ||
                account.connectionState === 'ERROR' ||
                account.connectionState === 'DISCONNECTED'
              }
              onClick={() => {
                if (dataSource !== 'DERIV_WS' || account.connectionState === 'FALLBACK_SIM') {
                  setArmed(false);
                  return;
                }
                setArmed((prev) => {
                  const next = !prev;
                  pushLog(
                    'GUARD',
                    selectedSymbol,
                    next
                      ? `MOTOR ARMADO em ${selectedSymbol} (${executionMode}) — aguardando gatilho Kalman/Hurst em feed real Deriv.`
                      : 'Motor desarmado manualmente.'
                  );
                  return next;
                });
              }}
              className={cn(
                'whitespace-nowrap shrink-0',
                armed && 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20'
              )}
            >
              {armed ? <Square className="mr-1.5 h-3.5 w-3.5" /> : <Play className="mr-1.5 h-3.5 w-3.5" />}
              {armed ? 'Motor Armado' : 'Armar Robô'}
            </Button>

            <Button
              data-tip="omni-v10-kill-btn"
              size="sm"
              variant="destructive"
              onClick={() => void triggerKillSwitch()}
              className="whitespace-nowrap shrink-0"
            >
              <ShieldAlert className="mr-1.5 h-3.5 w-3.5" />
              Kill Switch
            </Button>
          </div>
        </div>

        {/* Banner Crítico Fase 0.1: Alerta explícito quando em DADOS SIMULADOS (FALLBACK_SIM) */}
        {(dataSource === 'FALLBACK_SIM' || account.connectionState === 'FALLBACK_SIM') && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/60 bg-rose-500/15 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <div className="flex items-center gap-2 font-medium">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                DADOS SIMULADOS (FALLBACK LOCAL) — Auto-trading, Arena Shadow, Kelly e Caçador estão bloqueados para evitar métricas falsas. Reconectando automaticamente ao feed real da Deriv...
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                pushLog('INFO', selectedSymbolRef.current, 'Tentando reconexão direta ao WebSocket Deriv.com...');
                void bridgeRef.current?.connect(
                  executionModeRef.current,
                  selectedSymbolRef.current,
                  selectedTimeframeRef.current
                );
              }}
              className="h-7 border-rose-500/40 text-xs whitespace-nowrap"
            >
              <RefreshCw className="mr-1.5 h-3 w-3" />
              Reconectar Agora
            </Button>
          </div>
        )}

        {/* Banner Crítico Fase 0.3: Contrato ainda aberto na corretora após falha no sell */}
        {unclosedBrokerAlerts.length > 0 && (
          <div className="flex flex-col gap-2 rounded-md border border-rose-600 bg-rose-600/15 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-200">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>
                  ALERTA CRÍTICO DE CORRETORA: {unclosedBrokerAlerts.length} contrato(s) permanece(m) ABERTO(S) na Deriv após 3 tentativas de sell!
                </span>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void bridgeRef.current?.reconcileOpenPortfolio()}
                className="h-7 border-rose-500/50 text-xs whitespace-nowrap"
              >
                <RefreshCw className="mr-1.5 h-3 w-3" />
                Reconciliar Portfólio
              </Button>
            </div>
            <div className="flex flex-col gap-1.5">
              {unclosedBrokerAlerts.map((alert) => {
                const openMatch = positions.find((p) => p.contractId === alert.contractId);
                return (
                  <div
                    key={alert.contractId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-rose-500/30 bg-background/60 px-2.5 py-1.5 font-mono text-[11px]"
                  >
                    <span>
                      #{alert.contractId} ({alert.symbol}) — {alert.error}
                    </span>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => {
                        if (openMatch) {
                          void closePositionManually(openMatch, 'MANUAL');
                        } else if (
                          bridgeRef.current &&
                          contractSellGuardRef.current.tryClaim(alert.contractId)
                        ) {
                          const retryContractId = alert.contractId;
                          void bridgeRef.current.sellMultiplierContract(retryContractId).then((res) => {
                            if (res.ok) {
                              contractSellGuardRef.current.markSold(retryContractId);
                              setUnclosedBrokerAlerts((prev) =>
                                prev.filter((a) => a.contractId !== retryContractId)
                              );
                            } else {
                              contractSellGuardRef.current.releaseOnFailure(retryContractId);
                            }
                          });
                        }
                      }}
                      className="h-6 px-2 text-[11px] whitespace-nowrap"
                    >
                      Tentar Fechar Novamente
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Banner Fase 2: Campeão rebaixado automaticamente pelo CUSUM */}
        {governanceState.championStatus === 'DEMOTED_NO_TRADE' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <span>
              <strong>Campeão rebaixado pelo CUSUM ({governanceState.cusumScore.toFixed(2)})</strong> — Não operar é um resultado válido. O motor automático está suspenso até recalibração/rollback validado na aba Governança.
            </span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setActiveTab('GOVERNANCE')}
              className="h-7 border-amber-500/40 text-xs whitespace-nowrap"
            >
              Abrir Governança
            </Button>
          </div>
        )}

        {/* Barra de Modo de Execução + Seletor Universal de Ativo Deriv + Presets de Banca */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2" data-tip="omni-v10-mode-selector">
            <div className="inline-flex flex-wrap rounded-md border border-border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  { id: 'DERIV_LIVE_PAPER', label: 'Deriv Ao Vivo (Paper Realista)' },
                  { id: 'DERIV_API_DEMO', label: 'Deriv API Demo' },
                  { id: 'DERIV_API_REAL_PILOT', label: 'Piloto Real' },
                  { id: 'DERIV_API_REAL', label: 'Deriv API Real' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setArmed(false);
                    setRealModeConfirmed(false);
                    setRealPilotConfirmed(false);
                    setExecutionMode(m.id);
                    if (m.id === 'DERIV_LIVE_PAPER') {
                      setAccount((prev) => ({
                        ...prev,
                        balanceUsd: riskConfig.bankrollUsd,
                        equityUsd: riskConfig.bankrollUsd,
                      }));
                    }
                  }}
                  className={cn(
                    'rounded px-2.5 py-1 font-medium whitespace-nowrap transition-colors',
                    executionMode === m.id
                      ? m.id === 'DERIV_API_REAL'
                        ? 'bg-rose-600 text-white'
                        : m.id === 'DERIV_API_REAL_PILOT'
                        ? 'bg-amber-600 text-white'
                        : 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Selecionar qualquer ativo Deriv"
              value={selectedSymbol}
              onChange={(e) => handleSelectSymbol(e.target.value)}
              className="h-8 max-w-[270px] rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {groupedAssetOptions.map((group) => (
                <optgroup key={group.label} label={`${group.label} (${group.items.length})`}>
                  {group.items.map((asset) => {
                    const liveMeta = activeSymbolsByCode.get(asset.symbol);
                    const closedTag = liveMeta && !liveMeta.exchangeIsOpen ? ' [Fechado]' : '';
                    return (
                      <option key={asset.symbol} value={asset.symbol}>
                        {asset.shortLabel} — {asset.label} ({asset.symbol}){closedTag}
                      </option>
                    );
                  })}
                </optgroup>
              ))}
            </select>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const code = customSymbolInput.trim();
                if (!code) return;
                handleSelectSymbol(code);
                setCustomSymbolInput('');
              }}
              className="inline-flex items-center gap-1"
            >
              <input
                type="text"
                value={customSymbolInput}
                onChange={(e) => setCustomSymbolInput(e.target.value)}
                placeholder="Qualquer ativo (ex: JD100, BOOM500)"
                aria-label="Código de qualquer ativo Deriv"
                className="h-8 w-44 rounded-md border border-border bg-background px-2 text-xs font-mono text-foreground placeholder:font-sans placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={!customSymbolInput.trim()}
                className="h-8 px-2 text-xs whitespace-nowrap"
              >
                Sintonizar
              </Button>
            </form>

            {/* Fase B: Seletor explícito de Timeframe por ativo (NUNCA troca sozinho!) */}
            <div
              data-testid="omni-v10-timeframe-selector"
              className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5 text-xs"
              role="group"
              aria-label="Selecionar timeframe do ativo"
            >
              {OMNI_V10_TIMEFRAMES.map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => handleSelectTimeframe(tf)}
                  className={cn(
                    'rounded px-2 py-1 font-mono text-[11px] font-medium whitespace-nowrap transition-colors',
                    selectedTimeframe === tf
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {tf}
                </button>
              ))}
            </div>
          </div>

          {/* Presets rápidos de Banca ($10–$500) */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs" data-tip="omni-v10-bankroll-presets">
            <span className="text-muted-foreground mr-1">Banca:</span>
            {OMNI_V10_BANKROLL_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  applyBankrollPreset(preset);
                  setEquityCurve([
                    {
                      step: 0,
                      timestamp: Date.now(),
                      equityUsd: preset.bankrollUsd,
                      hwmFloorUsd: null,
                    },
                  ]);
                }}
                className={cn(
                  'rounded border px-2 py-1 font-mono tabular-nums whitespace-nowrap transition-colors',
                  riskConfig.bankrollUsd === preset.bankrollUsd
                    ? 'border-primary bg-primary/10 text-primary font-semibold'
                    : 'border-border bg-background text-muted-foreground hover:text-foreground'
                )}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        {/* Fase B: Matriz Custo/Stop nos 5 Timeframes (diagnóstica — marca > 0,10; NUNCA troca timeframe automaticamente) */}
        <div
          data-testid="omni-v10-tf-cost-matrix"
          className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-muted-foreground mr-1">
              Matriz Custo/Stop ({spec.symbol}, teto 0,10):
            </span>
            {timeframeCostMatrix.map((row) => {
              const isSelected = row.timeframe === selectedTimeframe;
              const hasData = row.candlesCount >= 15;
              const hasValidMult = row.multiplierCoherent && row.recommendedMultiplier !== null;
              return (
                <button
                  key={row.timeframe}
                  type="button"
                  onClick={() => handleSelectTimeframe(row.timeframe)}
                  title={
                    hasData
                      ? `${row.timeframe}: custo ${fmtPtBr(row.costToStopRatio, 2)} / máx 0,10 · mult ${hasValidMult ? `x${row.recommendedMultiplier}` : 'nenhum coerente'} · spread ${row.effectiveSpreadBps.toFixed(2)} bps (${row.spreadSource === 'MEASURED_P75' ? 'p75 real' : 'est.'})`
                      : `${row.timeframe}: aguardando velas para medir custo/stop`
                  }
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums whitespace-nowrap transition-colors',
                    isSelected ? 'ring-1 ring-primary' : '',
                    !hasData
                      ? 'border-border bg-muted/30 text-muted-foreground'
                      : row.exceedsCostLimit || !hasValidMult
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  )}
                >
                  <span className="font-semibold">{row.timeframe}</span>
                  <span>
                    {hasData
                      ? `custo ${fmtPtBr(row.costToStopRatio, 2)}`
                      : 'sem dados'}
                  </span>
                  {hasData && row.exceedsCostLimit && (
                    <span className="text-[10px] font-semibold">&gt;0,10</span>
                  )}
                  {hasData && (
                    <span className="text-[10px] opacity-80">
                      {hasValidMult ? `x${row.recommendedMultiplier}` : 'sem mult.'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void refreshTimeframeMatrix(selectedSymbol)}
            disabled={mtfLoading}
            className="inline-flex items-center gap-1 rounded border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground whitespace-nowrap"
          >
            <RefreshCw className={cn('h-3 w-3', mtfLoading && 'animate-spin')} />
            {mtfLoading ? 'Medindo 5 TFs...' : 'Atualizar Matriz'}
          </button>
        </div>

        {/* Fase C: Custos Reais Medidos (Spread mediano/p75 + Comissão real Deriv vs estimada + Aviso explícito) */}
        <div
          data-testid="omni-v10-real-cost-strip"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/25 px-3 py-1.5 text-[11px]"
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums text-muted-foreground">
            <span>
              <strong className="font-sans text-foreground">Spread ({spec.symbol}):</strong>{' '}
              {activeAssetCostProfile.spread
                ? `med ${fmtPtBr(activeAssetCostProfile.spread.medianBps, 2)} bps · p75 ${fmtPtBr(activeAssetCostProfile.spread.p75Bps, 2)} bps (${activeAssetCostProfile.spread.samplesCount} amostras · p75 ativo)`
                : `estimado ${fmtPtBr(activeAssetCostProfile.effectiveSpreadBps, 2)} bps`}
            </span>
            <span>·</span>
            <span>
              <strong className="font-sans text-foreground">Comissão Deriv:</strong>{' '}
              {activeAssetCostProfile.commission
                ? `real ${fmtPtBr(activeAssetCostProfile.commission.measuredMedianBps, 2)} bps vs est. ${fmtPtBr(activeAssetCostProfile.commission.estimatedCommissionBps, 2)} bps (Δ ${activeAssetCostProfile.commission.diffBps >= 0 ? '+' : ''}${fmtPtBr(activeAssetCostProfile.commission.diffBps, 2)} bps · Δ ${formatUsd(activeAssetCostProfile.commission.diffUsd, true)})`
                : `estimada ${fmtPtBr(activeAssetCostProfile.effectiveCommissionBps, 2)} bps (aguardando proposal)`}
            </span>
          </div>
          {activeAssetCostProfile.warning && (
            <span
              data-testid="omni-v10-real-cost-warning"
              className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 font-sans text-[11px] font-medium text-amber-800 dark:text-amber-300"
            >
              Aviso Custo Real: {activeAssetCostProfile.warning}
            </span>
          )}
        </div>

        {/* Pódio Rápido do Caçador OOS (Top 3 Ativos Validados — Troca em 1 clique) */}
        {topHunterPodium.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-2.5 text-xs">
            <span className="text-muted-foreground font-medium">Pódio Caçador OOS:</span>
            {topHunterPodium.map((item, idx) => {
              const isCurrent = item.symbol === selectedSymbol;
              return (
                <button
                  key={item.symbol}
                  type="button"
                  onClick={() => handleSelectSymbol(item.symbol)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-[11px] tabular-nums whitespace-nowrap transition-colors',
                    isCurrent
                      ? 'border-primary bg-primary/10 text-primary font-semibold'
                      : 'border-border bg-background text-foreground hover:bg-muted/50'
                  )}
                >
                  <span className="text-muted-foreground">#{idx + 1}</span>
                  <span>{item.shortLabel}</span>
                  <span className={verdictStyle(item.verdict)}>· {item.compositeScore}</span>
                  <span
                    className={
                      item.oosExpectancyR >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    }
                  >
                    {item.oosExpectancyR >= 0 ? '+' : ''}
                    {item.oosExpectancyR.toFixed(2)}R
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Avisos Contextuais (Credenciais Deriv, Piloto Real, Confirmação Real, Travas) */}
        {(executionMode === 'DERIV_API_DEMO' && !credsStatus.hasDemoCreds) ||
        (isRealAccountMode(executionMode) && !credsStatus.hasRealCreds) ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            <span>
              Nenhum token Deriv ({isRealAccountMode(executionMode) ? 'REAL' : 'DEMO'}) foi encontrado nas configurações do Claritas.
            </span>
            <Link href="/settings" className="font-semibold underline whitespace-nowrap">
              Configurar conta Deriv em Configurações
            </Link>
          </div>
        ) : null}

        {executionMode === 'DERIV_API_REAL_PILOT' && (
          <div
            data-testid="omni-v10-real-pilot-panel"
            className={cn(
              'flex flex-col gap-2 rounded-md border px-3 py-2.5 text-xs',
              realPilotGate.pilotExhausted
                ? 'border-rose-500/50 bg-rose-500/10 text-rose-800 dark:text-rose-200'
                : realPilotConfirmed && realPilotGate.eligibleToConfirm
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="font-semibold">
                  Modo Piloto Real — Demo Automático: {realPilotGate.demoAutoCleanTradesCount}/
                  {REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES} sem erro
                  {realPilotGate.demoAutoExecutionErrorsCount > 0
                    ? ` (${realPilotGate.demoAutoExecutionErrorsCount} erro(s) registrados)`
                    : ''}{' '}
                  · Trades Piloto: {realPilotGate.pilotTradesCount}/{REAL_PILOT_MAX_TRADES} · Perda acumulada: US${' '}
                  {realPilotGate.pilotCumulativeLossUsd.toFixed(2)} / US$ {REAL_PILOT_MAX_CUMULATIVE_LOSS_USD.toFixed(2)}
                </span>
                <span className="text-[11px] opacity-90">
                  {realPilotGate.reason} Contadores persistentes (não zeram por dia, recarga, preset ou versão). Filtro de custo (≤10%), travas, Kill Switch e Gate Real normal permanecem intactos.
                </span>
              </div>

              {!realPilotConfirmed ? (
                <Button
                  size="sm"
                  variant={realPilotGate.eligibleToConfirm ? 'destructive' : 'outline'}
                  disabled={!realPilotGate.eligibleToConfirm || !credsStatus.hasRealCreds}
                  onClick={() => {
                    setRealPilotConfirmed(true);
                    pushLog(
                      'GUARD',
                      selectedSymbolRef.current,
                      `Piloto Real confirmado explicitamente para esta sessão (stake fixa US$ ${REAL_PILOT_FIXED_STAKE_USD.toFixed(2)}, máx ${REAL_PILOT_FIXED_MAX_POSITIONS} posição fixa, saldo ${realPilotGate.pilotTradesRemaining}/${REAL_PILOT_MAX_TRADES} trades e US$ ${realPilotGate.pilotRemainingLossBudgetUsd.toFixed(2)} de perda).`
                    );
                  }}
                  className="h-7 text-xs whitespace-nowrap"
                >
                  {realPilotGate.pilotExhausted
                    ? 'Piloto Real Encerrado (Limite Atingido)'
                    : realPilotGate.eligibleToConfirm
                    ? 'Confirmar Piloto Real nesta Sessão'
                    : `Bloqueado (${realPilotGate.demoAutoCleanTradesCount}/${REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES} Demo Auto)`}
                </Button>
              ) : (
                <span className="inline-flex items-center rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold">
                  Sessão Piloto Real Confirmada
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-4 border-t border-current/15 pt-2 font-mono text-[11px]">
              <span className="font-semibold">
                Stake Piloto: US$ {REAL_PILOT_FIXED_STAKE_USD.toFixed(2)} (fixo)
              </span>
              <span className="font-semibold">
                Posições simultâneas: {REAL_PILOT_FIXED_MAX_POSITIONS} (fixo)
              </span>
              <span className="opacity-85">
                Teto permanente: {REAL_PILOT_MAX_TRADES} trades · US$ {REAL_PILOT_MAX_CUMULATIVE_LOSS_USD.toFixed(2)} perda acumulada
              </span>
              {Object.keys(realPilotState.pendingPilotRiskByContract ?? {}).length > 0 && (
                <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold">
                  Contratos pendentes reservados: {Object.keys(realPilotState.pendingPilotRiskByContract ?? {}).length}
                </span>
              )}
            </div>
          </div>
        )}

        {pendingPortfolioVerification && (
          <div
            data-testid="omni-v10-pending-portfolio-verification-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-xs text-rose-800 dark:text-rose-200"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                <strong>Novas ordens bloqueadas:</strong> compra em{' '}
                <span className="font-mono">{pendingPortfolioVerification.symbol}</span> teve resposta
                desconhecida ({pendingPortfolioVerification.reason}). Conferindo{' '}
                <span className="font-mono">portfolio</span> na Deriv antes de liberar nova ordem.
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void verifyUnknownBuyWithPortfolio()}
              className="h-7 text-xs whitespace-nowrap"
            >
              Conferir Portfólio Agora
            </Button>
          </div>
        )}

        {executionMode === 'DERIV_API_REAL' && credsStatus.hasRealCreds && !realModeConfirmed && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <div className="flex flex-col gap-0.5">
              <span className="font-medium">
                Gate Conta REAL (Fase 2): Demo {realModeGate.demoTradesCompleted}/{realModeGate.demoTradesRequired} trades · Deep OOS+Holdout:{' '}
                {realModeGate.oosValidated ? 'Aprovado' : 'Pendente'} · Stop Diário -${riskConfig.dailyMaxLossUsd.toFixed(2)}
              </span>
              {!realModeGate.eligible && (
                <span className="text-[11px] opacity-90">
                  {realModeGate.reason}
                </span>
              )}
            </div>
            <Button
              size="sm"
              variant="destructive"
              disabled={!realModeGate.eligible}
              onClick={() => setRealModeConfirmed(true)}
              className="h-7 text-xs whitespace-nowrap"
            >
              {realModeGate.eligible ? 'Confirmar Operação Real' : 'Conta Real Bloqueada pelo Gate'}
            </Button>
          </div>
        )}

        {(hardLockReason || activeCooldownSec > 0 || account.lastError) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <span>
              {hardLockReason
                ? `${hardLockReason} — Trava diária UTC (${activeUtcDay}) persistida; zera automaticamente às 00:00 UTC.`
                : account.lastError ??
                  `Cooldown ativo após stops consecutivos — retomada em ${activeCooldownSec}s.`}
            </span>
          </div>
        )}
      </div>

      {/* ==================== FAIXA DE TELEMETRIA KPI (6 COLUNAS) ==================== */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <div className="rounded-lg border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">Banca / Saldo</div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground">
            {formatUsd(account.balanceUsd)}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            Equity {formatUsd(account.equityUsd)}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">PnL Sessão / Flutuante</div>
          <div
            className={cn(
              'mt-1 font-mono text-base font-semibold tabular-nums',
              account.realizedDailyPnlUsd >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            )}
          >
            {formatUsd(account.realizedDailyPnlUsd, true)}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            Flut. {formatUsd(account.floatingPnlUsd, true)} · {positions.length} aberta(s)
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">Expectância E(R) / PF</div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground">
            {sessionMetrics.expectancyR >= 0 ? '+' : ''}
            {sessionMetrics.expectancyR.toFixed(2)}R
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            PF {sessionMetrics.profitFactorLabel} · Win {sessionMetrics.winRate.toFixed(0)}% ({sessionMetrics.total})
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">Regime Matemático v10</div>
          <div
            className={cn(
              'mt-1 text-sm font-semibold truncate',
              telemetry.regime === 'TREND_PERSISTENT'
                ? 'text-emerald-600 dark:text-emerald-400'
                : telemetry.regime === 'MEAN_REVERSION'
                ? 'text-sky-600 dark:text-sky-400'
                : telemetry.regime === 'EXHAUSTION_SPIKE' || telemetry.regime === 'ENTROPY_BLOCK'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-600 dark:text-amber-400'
            )}
          >
            {telemetry.regimeLabel}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            Conf. {(telemetry.regimeConfidence * 100).toFixed(0)}% · ER {telemetry.kaufmanEr.toFixed(2)}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">Hurst (H) / Entropia</div>
          <div className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground">
            H {telemetry.hurstExponent.toFixed(2)} · {(telemetry.returnEntropy * 100).toFixed(0)}%
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            {telemetry.hurstSignificant
              ? telemetry.hurstExponent > telemetry.hurstNoiseUpper
                ? 'Persistente (> banda nula)'
                : 'Anti-Persistente (< banda nula)'
              : `Banda nula [${telemetry.hurstNoiseLower.toFixed(2)}–${telemetry.hurstNoiseUpper.toFixed(2)}]`}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3">
          <div className="text-[11px] text-muted-foreground">Blindagem Diária / HWM</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-foreground">
            Stop -${riskConfig.dailyMaxLossUsd.toFixed(0)} / Meta +${riskConfig.dailyProfitTargetUsd.toFixed(0)}
          </div>
          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            {account.hwmFloorUsd !== null
              ? `Piso HWM ${formatUsd(account.hwmFloorUsd, true)}`
              : `HWM ativa em +$${riskConfig.hwmLockMinProfitUsd.toFixed(0)}`}
          </div>
        </div>
      </div>

      {/* ==================== CORPO CENTRAL: GRÁFICO (8 COLS) + RAIO-X QUANT (4 COLS) ==================== */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Gráfico + Controles de Overlay + Boleta Manual */}
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 xl:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="font-semibold text-foreground">
                Gráfico {selectedTimeframe} + Filtro de Kalman
              </span>
              {(
                [
                  { label: 'Kalman 1D', active: showKalman, toggle: () => setShowKalman((v) => !v) },
                  { label: 'VWAP', active: showVwap, toggle: () => setShowVwap((v) => !v) },
                  { label: 'Keltner', active: showKeltner, toggle: () => setShowKeltner((v) => !v) },
                  { label: 'Breakout', active: showBreakouts, toggle: () => setShowBreakouts((v) => !v) },
                ] as const
              ).map((ov) => (
                <button
                  key={ov.label}
                  type="button"
                  onClick={ov.toggle}
                  className={cn(
                    'rounded border px-2 py-0.5 text-[11px] transition-colors',
                    ov.active
                      ? 'border-primary/50 bg-primary/10 text-primary font-medium'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  )}
                >
                  {ov.label}
                </button>
              ))}
            </div>

            {/* Boleta de Execução Manual MULTUP / MULTDOWN */}
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={
                  !lastTick ||
                  pendingPortfolioVerification !== null ||
                  positions.length >=
                    (executionMode === 'DERIV_API_REAL_PILOT'
                      ? REAL_PILOT_FIXED_MAX_POSITIONS
                      : riskConfig.maxConcurrentPositions) ||
                  (executionMode === 'DERIV_API_REAL' && (!realModeGate.eligible || !realModeConfirmed)) ||
                  (executionMode === 'DERIV_API_REAL_PILOT' &&
                    (!realPilotGate.eligibleToConfirm || !realPilotConfirmed))
                }
                title={
                  pendingPortfolioVerification
                    ? 'Aguardando conferência do portfólio na Deriv após timeout de compra'
                    : !lastTick
                    ? 'Aguardando cotação do ativo'
                    : positions.length >=
                      (executionMode === 'DERIV_API_REAL_PILOT'
                        ? REAL_PILOT_FIXED_MAX_POSITIONS
                        : riskConfig.maxConcurrentPositions)
                    ? `Limite de ${executionMode === 'DERIV_API_REAL_PILOT' ? REAL_PILOT_FIXED_MAX_POSITIONS : riskConfig.maxConcurrentPositions} posição(ões) simultânea(s) atingido`
                    : executionMode === 'DERIV_API_REAL' && (!realModeGate.eligible || !realModeConfirmed)
                    ? 'Conta Real bloqueada pelo Gate de Governança'
                    : executionMode === 'DERIV_API_REAL_PILOT' &&
                      (!realPilotGate.eligibleToConfirm || !realPilotConfirmed)
                    ? realPilotGate.reason
                    : !coherentMultiplierCheck.coherent
                    ? coherentMultiplierCheck.rejectReason ?? 'Nenhum multiplicador coerente neste timeframe'
                    : executionMode === 'DERIV_API_REAL_PILOT'
                    ? `Abrir MULTUP no Piloto Real ($${REAL_PILOT_FIXED_STAKE_USD.toFixed(2)} fixo · x${currentRecommendedMultiplier})`
                    : riskConfig.stakeMode === 'BAYESIAN_KELLY' && activeTrioSizing.isCollectionMode && !isRealAccountMode(executionMode)
                    ? `Abrir MULTUP manual em Modo Coleta ($${activeTrioSizing.stakeUsd.toFixed(2)} · x${currentRecommendedMultiplier})`
                    : `Abrir MULTUP manual (x${currentRecommendedMultiplier})`
                }
                onClick={() => void handleManualTrade('MULTUP')}
                className="h-7 border-emerald-500/40 text-xs text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 whitespace-nowrap"
              >
                <ArrowUpRight className="mr-1 h-3.5 w-3.5" />
                MULTUP x{currentRecommendedMultiplier}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={
                  !lastTick ||
                  pendingPortfolioVerification !== null ||
                  positions.length >=
                    (executionMode === 'DERIV_API_REAL_PILOT'
                      ? REAL_PILOT_FIXED_MAX_POSITIONS
                      : riskConfig.maxConcurrentPositions) ||
                  (executionMode === 'DERIV_API_REAL' && (!realModeGate.eligible || !realModeConfirmed)) ||
                  (executionMode === 'DERIV_API_REAL_PILOT' &&
                    (!realPilotGate.eligibleToConfirm || !realPilotConfirmed))
                }
                title={
                  pendingPortfolioVerification
                    ? 'Aguardando conferência do portfólio na Deriv após timeout de compra'
                    : !lastTick
                    ? 'Aguardando cotação do ativo'
                    : positions.length >=
                      (executionMode === 'DERIV_API_REAL_PILOT'
                        ? REAL_PILOT_FIXED_MAX_POSITIONS
                        : riskConfig.maxConcurrentPositions)
                    ? `Limite de ${executionMode === 'DERIV_API_REAL_PILOT' ? REAL_PILOT_FIXED_MAX_POSITIONS : riskConfig.maxConcurrentPositions} posição(ões) simultânea(s) atingido`
                    : executionMode === 'DERIV_API_REAL' && (!realModeGate.eligible || !realModeConfirmed)
                    ? 'Conta Real bloqueada pelo Gate de Governança'
                    : executionMode === 'DERIV_API_REAL_PILOT' &&
                      (!realPilotGate.eligibleToConfirm || !realPilotConfirmed)
                    ? realPilotGate.reason
                    : !coherentMultiplierCheck.coherent
                    ? coherentMultiplierCheck.rejectReason ?? 'Nenhum multiplicador coerente neste timeframe'
                    : executionMode === 'DERIV_API_REAL_PILOT'
                    ? `Abrir MULTDOWN no Piloto Real ($${REAL_PILOT_FIXED_STAKE_USD.toFixed(2)} fixo · x${currentRecommendedMultiplier})`
                    : riskConfig.stakeMode === 'BAYESIAN_KELLY' && activeTrioSizing.isCollectionMode && !isRealAccountMode(executionMode)
                    ? `Abrir MULTDOWN manual em Modo Coleta ($${activeTrioSizing.stakeUsd.toFixed(2)} · x${currentRecommendedMultiplier})`
                    : `Abrir MULTDOWN manual (x${currentRecommendedMultiplier})`
                }
                onClick={() => void handleManualTrade('MULTDOWN')}
                className="h-7 border-rose-500/40 text-xs text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 whitespace-nowrap"
              >
                <ArrowDownRight className="mr-1 h-3.5 w-3.5" />
                MULTDOWN x{currentRecommendedMultiplier}
              </Button>
            </div>
          </div>

          {manualOrderFeedback && (
            <div
              role="status"
              data-testid="omni-v10-manual-order-feedback"
              className={cn(
                'flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-xs',
                manualOrderFeedback.tone === 'error'
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
              )}
            >
              <span>{manualOrderFeedback.message}</span>
              <button
                type="button"
                onClick={() => setManualOrderFeedback(null)}
                aria-label="Fechar aviso da ordem manual"
                className="shrink-0 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <OmniV10Chart
            candles={enrichedCandles}
            positions={positions.filter((p) => p.symbol === selectedSymbol)}
            lastTick={lastTick}
            telemetry={telemetry}
            spec={spec}
            showKalman={showKalman}
            showVwap={showVwap}
            showKeltner={showKeltner}
            showBreakouts={showBreakouts}
          />
        </div>

        {/* Raio-X Quantitativo v10 */}
        <div
          data-tip="omni-v10-xray-panel"
          className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-card p-4 xl:col-span-4"
        >
          <div>
            <div className="flex items-center justify-between border-b border-border pb-2">
              <span className="text-sm font-semibold text-foreground">Raio-X Quantitativo v10</span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                {lastTick ? formatV10Price(lastTick.mid, spec.decimals) : '—'}
              </span>
            </div>

            <div className="mt-3 flex flex-col gap-3 text-xs">
              {/* 1. Expoente de Hurst */}
              <div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Hurst Anis-Lloyd (n={telemetry.hurstSampleLength})</span>
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    H = {telemetry.hurstExponent.toFixed(3)} · nula [{telemetry.hurstNoiseLower.toFixed(2)}–{telemetry.hurstNoiseUpper.toFixed(2)}]
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      'h-full transition-all',
                      telemetry.hurstSignificant && telemetry.hurstExponent > telemetry.hurstNoiseUpper
                        ? 'bg-emerald-500'
                        : telemetry.hurstSignificant && telemetry.hurstExponent < telemetry.hurstNoiseLower
                        ? 'bg-sky-500'
                        : 'bg-amber-500'
                    )}
                    style={{ width: `${Math.min(100, Math.max(8, telemetry.hurstExponent * 100))}%` }}
                  />
                </div>
              </div>

              {/* 2. Entropia Bandt-Pompe / Shannon */}
              <div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Entropia de Retornos (Teto {(riskConfig.entropyMaxThreshold * 100).toFixed(0)}%)</span>
                  <span
                    className={cn(
                      'font-mono font-semibold tabular-nums',
                      telemetry.returnEntropy >= riskConfig.entropyMaxThreshold
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-foreground'
                    )}
                  >
                    {(telemetry.returnEntropy * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      'h-full transition-all',
                      telemetry.returnEntropy >= riskConfig.entropyMaxThreshold
                        ? 'bg-rose-500'
                        : 'bg-indigo-500'
                    )}
                    style={{ width: `${Math.min(100, telemetry.returnEntropy * 100)}%` }}
                  />
                </div>
              </div>

              {/* 3. Kaufman ER */}
              <div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Eficiência Fractal (Kaufman ER)</span>
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    {telemetry.kaufmanEr.toFixed(2)}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-cyan-500 transition-all"
                    style={{ width: `${Math.min(100, telemetry.kaufmanEr * 100)}%` }}
                  />
                </div>
              </div>

              {/* 4. Velocidade Kalman & Microestrutura */}
              <div className="grid grid-cols-2 gap-2 border-t border-border pt-2.5 font-mono tabular-nums">
                <div>
                  <div className="text-[10px] font-sans text-muted-foreground">Velocidade Kalman</div>
                  <div
                    className={cn(
                      'text-xs font-semibold',
                      telemetry.kalmanSlopeNormalized >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    )}
                  >
                    {telemetry.kalmanSlopeNormalized >= 0 ? '+' : ''}
                    {telemetry.kalmanSlopeNormalized.toFixed(2)} ATR
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-muted-foreground">Inovação Z / Preço Z</div>
                  <div className="text-xs font-semibold text-foreground">
                    {telemetry.kalmanInnovationZ.toFixed(2)} / {telemetry.priceZScore.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-muted-foreground">Direção dos Ticks (24t)</div>
                  <div
                    className={cn(
                      'text-xs font-semibold',
                      telemetry.tickImbalance >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    )}
                  >
                    {telemetry.tickImbalance >= 0 ? '+' : ''}
                    {(telemetry.tickImbalance * 100).toFixed(0)}% (Δ{telemetry.aggressionDelta})
                  </div>
                </div>
                <div>
                  <div className="text-[10px] font-sans text-muted-foreground">
                    Spread / ATR {telemetry.bidAskEstimated ? '(estimado)' : ''} · Custo/Stop
                  </div>
                  <div
                    className={cn(
                      'text-xs font-semibold',
                      telemetry.spreadBlocked || liveCostToStopRatio > MAX_ALLOWED_COST_TO_STOP_RATIO
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-foreground'
                    )}
                  >
                    {(telemetry.spreadToAtrRatio * 100).toFixed(1)}% · {(liveCostToStopRatio * 100).toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* 5. Kelly Bayesiano Fracionário / Modo Coleta & Risco Real */}
              <div className="rounded-md border border-border bg-muted/30 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">
                    {riskConfig.stakeMode === 'BAYESIAN_KELLY'
                      ? activeTrioSizing.isCollectionMode
                        ? 'Modo Coleta (Paper/Demo · Stake mín. Deriv)'
                        : 'Kelly Bayesiano (0.25x f* sobre IC inf.)'
                      : 'Stake Fixo & Risco Real (com comissão)'}
                  </span>
                  <span
                    className={cn(
                      'font-mono text-xs font-semibold tabular-nums',
                      activeTrioSizing.isCollectionMode
                        ? 'text-sky-600 dark:text-sky-400'
                        : riskConfig.stakeMode === 'BAYESIAN_KELLY' && activeTrioSizing.shouldSkip
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-primary'
                    )}
                  >
                    {riskConfig.stakeMode === 'BAYESIAN_KELLY'
                      ? activeTrioSizing.isCollectionMode
                        ? `MODO COLETA · $${activeTrioSizing.stakeUsd.toFixed(2)}`
                        : activeTrioSizing.shouldSkip
                        ? 'Não operar (f* ≤ 0)'
                        : `Stake $${activeTrioSizing.stakeUsd.toFixed(2)}`
                      : `Risco $${fixedStakeRealRiskUsd.toFixed(2)}`}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                  <span>p_post {(kellySnapshot.posteriorWinRate * 100).toFixed(1)}%</span>
                  <span>·</span>
                  <span>
                    IC inf {kellySnapshot.lowerCiExpectancyR >= 0 ? '+' : ''}
                    {kellySnapshot.lowerCiExpectancyR.toFixed(2)}R
                  </span>
                  <span>·</span>
                  <span>f* {(kellySnapshot.quarterKellyFraction * 100).toFixed(1)}%</span>
                </div>
                {activeTrioSizing.isCollectionMode && !isRealAccountMode(executionMode) && (
                  <div className="mt-1 font-mono text-[10px] tabular-nums text-sky-700 dark:text-sky-300">
                    Amostra do trio: {activeTrioSizing.trioSampleCount}/{activeTrioSizing.collectionMinTrades} trades — Kelly assume após{' '}
                    {activeTrioSizing.collectionMinTrades} (indisponível em Conta Real).
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Diagnóstico do Gatilho Atual */}
          <div className="border-t border-border pt-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">Diagnóstico em Tempo Real</span>
              <span
                className={cn(
                  'font-mono text-[11px] font-medium',
                  hardLockReason
                    ? 'text-rose-600 dark:text-rose-400'
                    : armed
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                )}
              >
                {hardLockReason
                  ? 'TRAVA ATIVA'
                  : armed
                  ? 'AUTOMÁTICO ARMADO'
                  : 'DESARMADO'}
              </span>
            </div>
            <div className="mt-0.5 text-foreground">
              {hardLockReason
                ? `Bloqueado: ${hardLockReason}`
                : governanceState.championStatus === 'DEMOTED_NO_TRADE'
                ? 'Campeão rebaixado pelo CUSUM — Não operar é um resultado válido.'
                : activeCooldownSec > 0
                ? `Em cooldown de proteção (${activeCooldownSec}s restantes).`
                : positions.length >= riskConfig.maxConcurrentPositions
                ? `Posição ativa (${positions.length}/${riskConfig.maxConcurrentPositions}) — gerenciando BE/Trailing ATR.`
                : telemetry.vetoReason
                ? `Aguardando gatilho (barra ${selectedTimeframe} fechada): ${telemetry.vetoReason}`
                : !armed
                ? `Sinal liberado em barra ${selectedTimeframe} fechada (${
                    telemetry.recommendedStrategy === 'TREND_KALMAN_BREAKOUT'
                      ? 'Kalman Trend'
                      : 'Keltner OU'
                  }) — clique em "Armar Robô" para disparar no automático.`
                : `Pronto para disparo automático em barra ${selectedTimeframe} fechada (paridade OOS): ${
                    telemetry.recommendedStrategy === 'TREND_KALMAN_BREAKOUT'
                      ? 'Kalman Breakout / Pullback + Trailing ATR'
                      : 'Reversão Keltner OU + Alvo VWAP'
                  }`}
            </div>

            {/* Fase E: Mini-resumo ao vivo "Por que não operei" (medido vs limite) */}
            <div className="mt-2.5 flex flex-col gap-1 border-t border-border/70 pt-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Filtros Ao Vivo (Medido / Limite)
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('LOGS')}
                  className="text-[10px] font-medium text-primary hover:underline"
                >
                  Por que não operei ({whyNotTradedSummary.totalBlocked})
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1 font-mono text-[10px] tabular-nums">
                {liveConstraints.slice(0, 5).map((item) => (
                  <div
                    key={item.category}
                    className="flex items-center justify-between gap-2 rounded bg-muted/35 px-2 py-0.5"
                  >
                    <span className="text-muted-foreground">{item.label}</span>
                    <span
                      className={cn(
                        'truncate font-medium',
                        item.isBlocking
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      )}
                      title={item.comparisonText}
                    >
                      {item.comparisonText}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ==================== ABAS OPERACIONAIS INFERIORES ==================== */}
      <div className="flex flex-col rounded-lg border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <div className="flex flex-wrap items-center gap-1 text-xs">
            {(
              [
                { id: 'HUNTER', label: `Caçador OOS ${selectedTimeframe} (${hunterResults.length})`, icon: Radar },
                { id: 'BATCH_BACKTEST', label: 'Backtest em Lote', icon: BarChart3 },
                {
                  id: 'RADAR',
                  label: isRadarMultiTfActive
                    ? `Radar Multi-TF (${orderedRadarSlots.length}/${MAX_RADAR_MULTI_TF_SLOTS}${radarAutoExecute && armed ? ' · Auto' : ''})`
                    : `Radar Top 8 (${radarSymbols.length}/${MAX_RADAR_WATCHLIST_SLOTS}${radarAutoExecute && armed ? ' · Auto' : ''})`,
                  icon: Radar,
                },
                { id: 'POSITIONS', label: `Posições & Histórico (${positions.length}/${closedTrades.length})`, icon: Layers },
                { id: 'ARENA', label: 'Arena Shadow (3 Modelos)', icon: Trophy },
                { id: 'GOVERNANCE', label: 'Governança & Matemática', icon: SlidersHorizontal },
                {
                  id: 'LOGS',
                  label: `Por que não operei & Auditoria (${whyNotTradedSummary.totalBlocked}/${logs.length})`,
                  icon: Terminal,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-medium whitespace-nowrap transition-colors',
                  activeTab === tab.id
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                )}
              >
                <tab.icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            ))}
          </div>

          <Button
            size="sm"
            variant="ghost"
            onClick={() => void exportPostMortem()}
            className="h-7 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Exportar Post-Mortem JSON
          </Button>
        </div>

        {/* ---------- ABA: BACKTEST EM LOTE (SOMENTE LEITURA · M15/H1/H4 · HOLDOUT 30%) ---------- */}
        {activeTab === 'BATCH_BACKTEST' && (
          <OmniV10BatchBacktestPanel
            config={riskConfig}
            realCostStore={realCostStore}
            liveActiveSymbols={liveActiveSymbols}
            onSelectSymbolAndTimeframe={(sym, tf) => {
              handleSelectSymbol(sym);
              handleSelectTimeframe(tf);
            }}
          />
        )}

        {/* ---------- ABA 1: CAÇADOR MULTI-ATIVOS WALK-FORWARD OOS ---------- */}
        {activeTab === 'HUNTER' && (
          <div className="p-4" data-tip="omni-v10-hunter-table">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    { id: 'SYNTH_24X7', label: 'Sintéticos 24/7' },
                    { id: 'ALL', label: liveActiveSymbols.length > 0 ? 'Todos Abertos' : 'Todos (16)' },
                    { id: 'FOREX', label: 'Forex' },
                    { id: 'METALS_CRYPTO', label: 'Ouro & Cripto' },
                    { id: 'INDICES_OTHER', label: 'Índices & Outros' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setHunterFilter(f.id);
                      void runHunterScan(f.id);
                    }}
                    className={cn(
                      'rounded border px-2.5 py-1 font-medium whitespace-nowrap transition-colors',
                      hunterFilter === f.id
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={riskConfig.autoRotateToBestAsset}
                    onChange={(e) =>
                      setRiskConfig((prev) => ({ ...prev, autoRotateToBestAsset: e.target.checked }))
                    }
                    className="rounded border-border"
                  />
                  Auto-Rotação para Ativo #1
                </label>

                <input
                  type="text"
                  value={hunterSearch}
                  onChange={(e) => setHunterSearch(e.target.value)}
                  placeholder="Filtrar ativo ou status..."
                  className="h-8 w-44 rounded-md border border-border bg-background px-2.5 text-xs focus:outline-none focus:ring-1 focus:ring-primary"
                />

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void runHunterScan()}
                  disabled={hunterScanning}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', hunterScanning && 'animate-spin')} />
                  Re-Escanear OOS
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleLoadTop8FromHunter}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  <Radar className="mr-1.5 h-3.5 w-3.5" />
                  Enviar Top 8 → Radar
                </Button>

                <Button
                  size="sm"
                  variant="default"
                  onClick={() => void runDeepValidation20k()}
                  disabled={deepValidation.running}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  <Radar className={cn('mr-1.5 h-3.5 w-3.5', deepValidation.running && 'animate-spin')} />
                  {deepValidation.running
                    ? `Deep ${selectedTimeframe} (${deepValidation.loaded}/${deepValidation.target})`
                    : `Validação Profunda ${selectedTimeframe} (${spec.shortLabel})`}
                </Button>
              </div>
            </div>

            {(deepValidation.running || deepValidation.result || deepValidation.error) && (
              <div className="mb-3 rounded-md border border-border bg-muted/30 p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-foreground">
                    Validação Profunda Walk-Forward + Holdout 20% ({spec.symbol} · {selectedTimeframe})
                  </span>
                  {deepValidation.running ? (
                    <span className="font-mono tabular-nums text-muted-foreground">
                      Baixando histórico {selectedTimeframe} Deriv: {deepValidation.loaded}/{deepValidation.target} velas
                    </span>
                  ) : deepValidation.result ? (
                    <span
                      className={cn(
                        'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold',
                        hunterStatusStyle(deepValidation.result.hunterStatus)
                      )}
                    >
                      {hunterStatusLabel(deepValidation.result.hunterStatus)}
                    </span>
                  ) : null}
                </div>
                {deepValidation.running && (
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(5, Math.round((deepValidation.loaded / Math.max(1, deepValidation.target)) * 100)))}%`,
                      }}
                    />
                  </div>
                )}
                {deepValidation.error && (
                  <div className="mt-1 text-rose-600 dark:text-rose-400">{deepValidation.error}</div>
                )}
                {deepValidation.result && !deepValidation.running && (
                  <div className="mt-1.5 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                      <span>Timeframe: {deepValidation.result.timeframe ?? selectedTimeframe}</span>
                      <span>
                        Histórico: {(deepValidation.result.deliveredCandles ?? 0).toLocaleString()} velas (
                        {fmtPtBr(deepValidation.result.deliveredSpanDays ?? 0, 1)}d)
                      </span>
                      <span>
                        Spread: {fmtPtBr(deepValidation.result.effectiveSpreadBps ?? spec.estimatedSpreadBps, 2)} bps (
                        {deepValidation.result.spreadSource === 'MEASURED_P75' ? 'p75 real' : 'estimado'})
                      </span>
                      <span>Hipóteses Holm/DSR: {deepValidation.result.totalHypothesesTested ?? 6}</span>
                      <span>Estratégia: {deepValidation.result.recommendedStrategy}</span>
                      <span>Folds WF: {deepValidation.result.walkForwardFolds}</span>
                      <span>OOS: {deepValidation.result.oosTrades}t</span>
                      <span>E(R) OOS: {deepValidation.result.oosExpectancyR >= 0 ? '+' : ''}{deepValidation.result.oosExpectancyR.toFixed(3)}R</span>
                      <span>IC inf. OOS: {deepValidation.result.bootstrapLowerCiR >= 0 ? '+' : ''}{deepValidation.result.bootstrapLowerCiR.toFixed(3)}R</span>
                      <span>Holdout: {deepValidation.result.holdoutTrades}t (IC inf. {deepValidation.result.holdoutLowerCiR >= 0 ? '+' : ''}{deepValidation.result.holdoutLowerCiR.toFixed(3)}R)</span>
                      <span>DSR: {(deepValidation.result.deflatedSharpeProb * 100).toFixed(1)}%</span>
                      <span>PF: {deepValidation.result.oosProfitFactorLabel}</span>
                      {deepValidation.result.blockReason && (
                        <span className="font-sans text-rose-600 dark:text-rose-400">
                          Motivo: {deepValidation.result.blockReason}
                        </span>
                      )}
                    </div>
                    {deepValidation.result.strategyReports && (
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {(['TREND_KALMAN_BREAKOUT', 'MEAN_REV_KELTNER_OU'] as const).map((stratKey) => {
                          const sr = deepValidation.result?.strategyReports?.[stratKey];
                          if (!sr) return null;
                          return (
                            <div
                              key={stratKey}
                              className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/70 bg-background/60 px-2 py-1 font-mono text-[10px] tabular-nums"
                            >
                              <span className="font-semibold text-foreground">{stratKey}</span>
                              <span className="text-muted-foreground">
                                OOS {sr.oosTrades}t (IC {sr.bootstrapLowerCiR >= 0 ? '+' : ''}{sr.bootstrapLowerCiR.toFixed(3)}R) · HO {sr.holdoutTrades}t (IC {sr.holdoutLowerCiR >= 0 ? '+' : ''}{sr.holdoutLowerCiR.toFixed(3)}R) · DSR {(sr.deflatedSharpeProb * 100).toFixed(0)}%
                              </span>
                              <span
                                className={cn(
                                  'font-semibold',
                                  sr.passedDeepValidation
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                )}
                              >
                                {sr.passedDeepValidation ? 'APROVADA' : 'REPROVADA'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {deepValidation.result.backtestBlocks &&
                      deepValidation.result.backtestBlocks.totalBlockedBars > 0 && (() => {
                        const bb = deepValidation.result.backtestBlocks;
                        const categorySummary = (
                          Object.entries(bb.byCategory) as Array<[OmniV10BlockCategory, number]>
                        )
                          .filter(([, count]) => count > 0)
                          .sort((a, b) => b[1] - a[1]);
                        return (
                          <div className="rounded border border-border/70 bg-background/60 px-2.5 py-2 text-[10px]">
                            <div className="flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums text-muted-foreground">
                              <span className="font-sans font-semibold text-foreground">
                                Diagnóstico de bloqueios no backtest (stake unitário):
                              </span>
                              <span>
                                {bb.totalBlockedBars.toLocaleString()} /{' '}
                                {bb.totalEvaluatedBars.toLocaleString()} barras bloqueadas
                                {(bb.otherStrategyRegimeBars ?? 0) > 0 && (
                                  <>
                                    {' '}
                                    · {(bb.otherStrategyRegimeBars ?? 0).toLocaleString()} de outro
                                    regime
                                  </>
                                )}
                              </span>
                            </div>
                            {categorySummary.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-[10px] tabular-nums">
                                {categorySummary.map(([cat, count]) => {
                                  const isExecVeto =
                                    cat === 'CUSTO' || cat === 'STOP_CLAMP' || cat === 'KELLY';
                                  const pct =
                                    bb.totalBlockedBars > 0
                                      ? ((count / bb.totalBlockedBars) * 100).toFixed(1)
                                      : '0.0';
                                  return (
                                    <span
                                      key={cat}
                                      className={cn(
                                        'rounded border px-1.5 py-0.5',
                                        isExecVeto
                                          ? 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold'
                                          : 'border-border/70 bg-muted/40 text-muted-foreground'
                                      )}
                                      title={BLOCK_CATEGORY_LABELS[cat]}
                                    >
                                      {cat}: {count.toLocaleString()} ({pct}%)
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                            <div className="mt-1.5 flex flex-col gap-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                              {bb.topReasons.slice(0, 4).map((entry) => (
                                <span key={`${entry.category}-${entry.reason}`}>
                                  [{entry.category}] {entry.count.toLocaleString()}x — {entry.reason}
                                </span>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                  </div>
                )}
              </div>
            )}

            {hunterScanning && (
              <div className="mb-3 rounded-md border border-border bg-muted/30 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span>
                    Varrendo catálogo completo Deriv em {selectedTimeframe} (verificação MULTUP/MULTDOWN via contracts_for em fila limitada + download paginado + Holm/DSR)...
                  </span>
                  <span className="font-mono tabular-nums">
                    {hunterProgress.done}/{hunterProgress.total || '...'}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full bg-primary transition-all"
                    style={{
                      width: `${
                        hunterProgress.total > 0
                          ? Math.round((hunterProgress.done / hunterProgress.total) * 100)
                          : 15
                      }%`,
                    }}
                  />
                </div>
              </div>
            )}

            {hunterCatalogStats.total > 0 && (
              <div
                data-testid="hunter-catalog-summary"
                className="mb-2 flex flex-wrap items-center gap-3 rounded-md border border-border/70 bg-muted/20 px-3 py-1.5 font-mono text-[11px] tabular-nums text-muted-foreground"
              >
                <span className="font-sans font-medium text-foreground">
                  Catálogo completo ({hunterCatalogStats.total} ativos):
                </span>
                <span className="text-emerald-700 dark:text-emerald-400">
                  Com Multiplier: {hunterCatalogStats.multiplierReady}
                </span>
                <span>·</span>
                <span className="text-slate-600 dark:text-slate-400">
                  Mercado fechado: {hunterCatalogStats.marketClosed}
                </span>
                <span>·</span>
                <span className="text-amber-700 dark:text-amber-400">
                  Sem Multiplier: {hunterCatalogStats.noMultiplier}
                </span>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Ativo / TF</th>
                    <th className="py-2 px-2 text-right font-medium">Score</th>
                    <th className="py-2 px-2 font-medium">Estado Honesto</th>
                    <th className="py-2 px-2 text-right font-medium">Histórico Entregue</th>
                    <th className="py-2 px-2 text-right font-medium">Hurst / ER</th>
                    <th className="py-2 px-2 text-right font-medium">OOS Trades</th>
                    <th className="py-2 px-2 text-right font-medium">OOS Win%</th>
                    <th className="py-2 px-2 text-right font-medium">OOS E(R)</th>
                    <th className="py-2 px-2 text-right font-medium">OOS PF</th>
                    <th className="py-2 px-2 font-medium">Estratégia / Mult</th>
                    <th className="py-2 pl-2 text-right font-medium">Ação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {filteredHunterResults.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-8 text-center text-muted-foreground">
                        {hunterScanning
                          ? `Aguardando verificação contracts_for e velas ${selectedTimeframe} da Deriv...`
                          : `Clique em "Re-Escanear OOS" para varrer todos os ativos da Deriv em ${selectedTimeframe}.`}
                      </td>
                    </tr>
                  ) : (
                    filteredHunterResults.map((row) => {
                      const isActive = row.symbol === selectedSymbol;
                      const rowTf = row.timeframe ?? selectedTimeframe;
                      const isMarketClosed = row.catalogStatus === 'MARKET_CLOSED';
                      const isNoMultiplier = row.catalogStatus === 'NO_MULTIPLIER';
                      const isUnavailable = isMarketClosed || isNoMultiplier;
                      return (
                        <tr
                          key={`${row.symbol}-${rowTf}`}
                          className={cn(
                            'h-10 transition-colors hover:bg-muted/40',
                            isActive && 'bg-primary/5',
                            isUnavailable && 'opacity-75'
                          )}
                        >
                          <td className="py-2 pr-3">
                            <div className="font-medium text-foreground">
                              {row.shortLabel} <span className="font-mono text-[10px] text-primary">({rowTf})</span>
                            </div>
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {row.symbol} · {row.dataSource === 'DERIV_WS' ? 'Deriv' : 'Sim'} ·{' '}
                              {isMarketClosed
                                ? 'mercado fechado'
                                : isNoMultiplier
                                ? 'sem Multiplier'
                                : row.spreadSource === 'MEASURED_P75'
                                ? 'p75 real'
                                : 'spread est.'}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums text-foreground">
                            {isUnavailable ? '—' : row.compositeScore}
                          </td>
                          <td className="py-2 px-2">
                            {isMarketClosed ? (
                              <span
                                data-testid="hunter-status-badge"
                                className="inline-flex items-center rounded border border-slate-500/40 bg-slate-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
                              >
                                MERCADO FECHADO
                              </span>
                            ) : isNoMultiplier ? (
                              <span
                                data-testid="hunter-status-badge"
                                className="inline-flex items-center rounded border border-zinc-500/40 bg-zinc-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-zinc-700 dark:text-zinc-300 whitespace-nowrap"
                              >
                                SEM MULTIPLIER
                              </span>
                            ) : (
                              <span
                                data-testid="hunter-status-badge"
                                className={cn(
                                  'inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap',
                                  hunterStatusStyle(row.hunterStatus)
                                )}
                              >
                                {hunterStatusLabel(row.hunterStatus)}
                              </span>
                            )}
                            {row.blockReason && (
                              <div className="mt-0.5 max-w-[210px] truncate text-[10px] font-normal text-muted-foreground" title={row.blockReason}>
                                {row.blockReason}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                            {isUnavailable ? (
                              <span>—</span>
                            ) : (
                              <>
                                <div>{(row.deliveredCandles ?? 0).toLocaleString()} velas</div>
                                <div className="text-[10px]">
                                  {fmtPtBr(row.deliveredSpanDays ?? 0, 1)}d · {row.totalHypothesesTested ?? 6} hip.
                                </div>
                              </>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {isUnavailable ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              <>
                                <div>H {row.hurstExponent.toFixed(2)}</div>
                                <div className="text-[10px] text-muted-foreground">ER {row.kaufmanEr.toFixed(2)}</div>
                              </>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {isUnavailable ? '—' : row.oosTrades}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {isUnavailable ? '—' : `${row.oosWinRate.toFixed(0)}%`}
                          </td>
                          <td
                            className={cn(
                              'py-2 px-2 text-right font-mono font-semibold tabular-nums',
                              isUnavailable
                                ? 'text-muted-foreground'
                                : row.oosExpectancyR >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {isUnavailable ? (
                              <span>—</span>
                            ) : (
                              <>
                                <div>
                                  {row.oosExpectancyR >= 0 ? '+' : ''}
                                  {row.oosExpectancyR.toFixed(2)}R
                                </div>
                                <div className="text-[10px] font-normal text-muted-foreground">
                                  IC≥{row.bootstrapLowerCiR.toFixed(2)} · DSR {(row.deflatedSharpeProb * 100).toFixed(0)}%
                                </div>
                              </>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {isUnavailable ? '—' : row.oosProfitFactorLabel}
                          </td>
                          <td className="py-2 px-2 text-muted-foreground">
                            {isMarketClosed ? (
                              <span>Mercado fechado</span>
                            ) : isNoMultiplier ? (
                              <span>Sem Multiplier</span>
                            ) : (
                              <>
                                {row.recommendedStrategy === 'TREND_KALMAN_BREAKOUT'
                                  ? 'Kalman Breakout'
                                  : row.recommendedStrategy === 'MEAN_REV_KELTNER_OU'
                                  ? 'Keltner OU'
                                  : 'Não operar'}{' '}
                                · <span className="font-mono">x{row.recommendedMultiplier}</span>
                              </>
                            )}
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              {!isUnavailable && (() => {
                                const inRadar = effectiveRadarSlotSpecs.some(
                                  (s) => s.symbol === row.symbol
                                );
                                return (
                                  <Button
                                    size="sm"
                                    variant={inRadar ? 'secondary' : 'ghost'}
                                    onClick={() => handleToggleSymbolInRadar(row.symbol)}
                                    className="h-7 px-2 text-[10px] whitespace-nowrap"
                                    title={
                                      inRadar
                                        ? isRadarMultiTfActive
                                          ? 'Remover todas as vagas deste ativo no Radar Multi-TF'
                                          : 'Remover do Radar Top 8'
                                        : isRadarMultiTfActive
                                        ? `Adicionar ${row.symbol} nos timeframes [${radarMultiTimeframes.join(', ')}] do Radar Multi-TF (máx ${MAX_RADAR_MULTI_TF_SLOTS} vagas)`
                                        : 'Adicionar ao Radar Top 8 (máx 8 ativos simultâneos)'
                                    }
                                  >
                                    {inRadar ? 'No Radar' : '+ Radar'}
                                  </Button>
                                );
                              })()}
                              <Button
                                size="sm"
                                variant={isActive ? 'secondary' : 'outline'}
                                onClick={() => handleSelectSymbol(row.symbol)}
                                className="h-7 text-[11px] whitespace-nowrap"
                              >
                                {isActive ? 'Ativo' : 'Selecionar'}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ---------- ABA 1B: RADAR MULTI-TIMEFRAME (PAPER/DEMO) / TOP 8 (REAL/PILOTO) ---------- */}
        {activeTab === 'RADAR' && (
          <>
          <div className="flex flex-wrap items-center gap-4 px-4 pt-3 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-muted-foreground">Posições simultâneas (uma por ativo)</span>
              <select
                value={riskConfig.maxConcurrentPositions}
                disabled={executionMode === 'DERIV_API_REAL_PILOT'}
                onChange={(e) =>
                  updateGovernedRiskConfig((prev) => ({
                    ...prev,
                    maxConcurrentPositions: Number(e.target.value),
                  }))
                }
                className="h-7 rounded border border-border bg-background px-2 font-mono"
                aria-label="Máximo de posições simultâneas"
              >
                {(isRadarMultiTfActive
                  ? [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16]
                  : [1, 2, 3, 4, 5, 6, 7, 8]
                ).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>

            {isRadarMultiTfActive && (
              <label className="flex items-center gap-2">
                <span className="text-muted-foreground">Risco aberto máx. total (USD)</span>
                <input
                  type="number"
                  min={1}
                  max={10000}
                  step={1}
                  value={riskConfig.maxTotalOpenRiskUsd ?? ''}
                  placeholder={String(riskConfig.dailyMaxLossUsd)}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    if (!raw) {
                      updateGovernedRiskConfig((prev) => ({
                        ...prev,
                        maxTotalOpenRiskUsd: undefined,
                      }));
                      return;
                    }
                    const parsed = Number(raw);
                    if (Number.isFinite(parsed) && parsed > 0) {
                      updateGovernedRiskConfig((prev) => ({
                        ...prev,
                        maxTotalOpenRiskUsd: parsed,
                      }));
                    }
                  }}
                  className="h-7 w-24 rounded border border-border bg-background px-2 font-mono text-xs"
                  aria-label="Limite total de risco aberto em dólares"
                />
                <span className="font-mono text-[11px] text-muted-foreground">
                  Atual: ${fmtPtBr(openRiskSummary.totalOpenRiskUsd, 2)} / $
                  {fmtPtBr(effectiveMaxOpenRiskUsd, 2)}
                </span>
              </label>
            )}
          </div>

          <OmniV10RadarTop8Panel
            slots={orderedRadarSlots}
            selectedSymbol={selectedSymbol}
            timeframe={selectedTimeframe}
            feedState={radarFeedState}
            monitoringEnabled={radarMonitoringEnabled}
            onToggleMonitoring={() => setRadarMonitoringEnabled((v) => !v)}
            radarAutoExecute={radarAutoExecute}
            onToggleAutoExecute={(enabled) => {
              setRadarAutoExecute(enabled);
              pushLog(
                enabled ? 'GUARD' : 'INFO',
                selectedSymbolRef.current,
                enabled
                  ? isRadarMultiTfActive
                    ? `Execução Orquestrada do Radar Multi-TF HABILITADA (máx ${riskConfig.maxConcurrentPositions} pos., risco aberto máx $${effectiveMaxOpenRiskUsd.toFixed(2)}, 1 pos/ativo entre TFs, filtro custo <= 10%).`
                    : `Execução Orquestrada do Radar Top 8 HABILITADA (limite global ${
                        executionMode === 'DERIV_API_REAL_PILOT'
                          ? REAL_PILOT_FIXED_MAX_POSITIONS
                          : riskConfig.maxConcurrentPositions
                      } pos., anti-correlação máx 1/classe, filtro custo <= 10%).`
                  : isRadarMultiTfActive
                  ? 'Execução Orquestrada do Radar Multi-TF DESATIVADA (apenas monitoramento visual).'
                  : 'Execução Orquestrada do Radar Top 8 DESATIVADA (apenas monitoramento visual).'
              );
            }}
            engineArmed={armed}
            executionMode={executionMode}
            openPositionsCount={positions.length}
            effectiveMaxConcurrent={
              executionMode === 'DERIV_API_REAL_PILOT'
                ? REAL_PILOT_FIXED_MAX_POSITIONS
                : riskConfig.maxConcurrentPositions
            }
            totalOpenRiskUsd={openRiskSummary.totalOpenRiskUsd}
            maxTotalOpenRiskUsd={effectiveMaxOpenRiskUsd}
            hunterEligibleCount={hunterEligibleCount}
            onLoadTop8FromHunter={handleLoadTop8FromHunter}
            onFocusSymbol={handleFocusRadarSlot}
            onRemoveSymbol={handleRemoveSymbolFromRadar}
            multiTfEnabled={isRadarMultiTfActive}
            activeMultiTimeframes={radarMultiTimeframes}
            onToggleMultiTimeframe={handleToggleMultiTimeframe}
            onAddSlot={handleAddRadarSlot}
            subscriptionStats={radarSubscriptionStats}
            availableSymbols={availableRadarSymbols}
            openPositionTimeframeBySymbol={openPositionTimeframeBySymbol}
          />
          </>
        )}

        {/* ---------- ABA 2: POSIÇÕES ABERTAS, CURVA DE CAPITAL & HISTÓRICO ---------- */}
        {activeTab === 'POSITIONS' && (
          <div className="flex flex-col gap-5 p-4">
            {/* Curva de Capital da Sessão + Piso High-Water Mark */}
            {equityCurve.length >= 2 && (() => {
              const vals = equityCurve.flatMap((pt) =>
                pt.hwmFloorUsd !== null ? [pt.equityUsd, pt.hwmFloorUsd] : [pt.equityUsd]
              );
              const lo = Math.min(...vals);
              const hi = Math.max(...vals);
              const span = Math.max(hi - lo, 0.5);
              const W = 720;
              const H = 84;
              const toX = (idx: number) =>
                10 + ((W - 20) * idx) / Math.max(1, equityCurve.length - 1);
              const toY = (val: number) => 10 + (H - 20) * (1 - (val - lo) / span);
              const linePath = equityCurve
                .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(pt.equityUsd).toFixed(1)}`)
                .join(' ');
              const latestHwm = equityCurve[equityCurve.length - 1]?.hwmFloorUsd;
              return (
                <div className="rounded-md border border-border bg-background p-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px] font-mono tabular-nums">
                    <span className="font-sans font-semibold text-foreground">
                      Curva de Capital da Sessão ({equityCurve.length - 1} trades)
                    </span>
                    <span className="text-muted-foreground">
                      Min {formatUsd(lo)} · Atual {formatUsd(account.balanceUsd)} · Pico {formatUsd(hi)}
                      {latestHwm !== null ? ` · Piso HWM ${formatUsd(latestHwm)}` : ''}
                    </span>
                  </div>
                  <svg viewBox={`0 0 ${W} ${H}`} className="h-[84px] w-full">
                    {latestHwm !== null && (
                      <line
                        x1={10}
                        y1={toY(latestHwm)}
                        x2={W - 10}
                        y2={toY(latestHwm)}
                        stroke="#f59e0b"
                        strokeWidth="1.1"
                        strokeDasharray="4 3"
                      />
                    )}
                    <path
                      d={linePath}
                      fill="none"
                      stroke={account.realizedDailyPnlUsd >= 0 ? '#10b981' : '#f43f5e'}
                      strokeWidth="2"
                    />
                  </svg>
                </div>
              );
            })()}

            <div>
              <h3 className="mb-2 text-xs font-semibold text-foreground">
                Contratos Multiplier Abertos ({positions.length})
              </h3>
              {positions.length === 0 ? (
                <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  Nenhum contrato aberto. Arme o robô ou use os botões MULTUP / MULTDOWN acima do gráfico.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Ativo / Lado</th>
                        <th className="py-2 px-2 text-right font-medium">Stake / Mult</th>
                        <th className="py-2 px-2 text-right font-medium">Entrada → Atual</th>
                        <th className="py-2 px-2 font-medium">Proteção</th>
                        <th className="py-2 px-2 text-right font-medium">R Atual</th>
                        <th className="py-2 px-2 text-right font-medium">PnL Flutuante</th>
                        <th className="py-2 pl-2 text-right font-medium">Encerrar</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {positions.map((pos) => {
                        const pSpec = getOmniV10AssetSpec(pos.symbol);
                        return (
                          <tr key={pos.id} className="h-10">
                            <td className="py-2 pr-3">
                              <span
                                className={cn(
                                  'font-semibold',
                                  pos.side === 'MULTUP'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                )}
                              >
                                {pos.side}
                              </span>{' '}
                              <span className="font-mono text-muted-foreground">{pos.symbol}</span>
                              {pos.sizingMode === 'COLETA' && (
                                <span className="ml-1.5 inline-flex items-center rounded border border-sky-500/40 bg-sky-500/10 px-1 py-0.5 font-mono text-[9px] font-semibold text-sky-700 dark:text-sky-300">
                                  COLETA
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">
                              ${pos.stakeUsd.toFixed(2)} · x{pos.multiplier}
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">
                              {formatV10Price(pos.entryPrice, pSpec.decimals)} →{' '}
                              {formatV10Price(pos.currentPrice, pSpec.decimals)}
                            </td>
                            <td className="py-2 px-2 text-muted-foreground">
                              <div>
                                {pos.pendingClose
                                  ? 'Fechando na corretora...'
                                  : pos.trailingUpdates > 0
                                  ? `Trailing ATR #${pos.trailingUpdates}`
                                  : pos.breakEvenArmed
                                  ? 'Break-Even 1R Armado'
                                  : `SL -$${pos.stopLossUsd.toFixed(2)} / TP +$${pos.takeProfitUsd.toFixed(2)}`}
                              </div>
                              <div className="font-mono text-[10px]">
                                Risco ${pos.plannedRiskUsd.toFixed(2)}
                                {pos.mode !== 'DERIV_LIVE_PAPER'
                                  ? pos.brokerStopMode === 'LOCAL_TRAILING_SELL'
                                    ? ' · Trailing Local via sell'
                                    : ' · Limite na Corretora'
                                  : ''}
                              </div>
                            </td>
                            <td
                              className={cn(
                                'py-2 px-2 text-right font-mono font-semibold tabular-nums',
                                pos.rMultiple >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              )}
                            >
                              {pos.rMultiple >= 0 ? '+' : ''}
                              {pos.rMultiple.toFixed(2)}R
                            </td>
                            <td
                              className={cn(
                                'py-2 px-2 text-right font-mono font-semibold tabular-nums',
                                pos.floatingPnlUsd >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              )}
                            >
                              {formatUsd(pos.floatingPnlUsd, true)}
                            </td>
                            <td className="py-2 pl-2 text-right">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => void closePositionManually(pos, 'MANUAL')}
                                className="h-7 px-2 text-xs text-rose-600 hover:text-rose-500"
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Relatório de Resultado Líquido por Ativo e Timeframe */}
            {assetTimeframePerformance.length > 0 && (() => {
              const totalNetUsd = assetTimeframePerformance.reduce((a, r) => a + r.netPnlUsd, 0);
              const fmtSigned = (val: number) => `${val >= 0 ? '+' : '-'}$${fmtPtBr(Math.abs(val), 2)}`;
              return (
              <div
                data-testid="omni-v10-net-result-by-asset-tf"
                className="rounded-md border border-border bg-background/60 p-3"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-foreground">
                    Resultado Líquido por Ativo e Timeframe ({assetTimeframePerformance.length} pares)
                  </h3>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    Total líquido:{' '}
                    <span
                      className={cn(
                        'font-semibold',
                        totalNetUsd >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      )}
                    >
                      {fmtSigned(totalNetUsd)}
                    </span>
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-muted-foreground">
                        <th className="py-1.5 pr-3 font-medium">Ativo / TF</th>
                        <th className="py-1.5 px-2 text-right font-medium">Trades (W/L)</th>
                        <th className="py-1.5 px-2 text-right font-medium">Win Rate</th>
                        <th className="py-1.5 px-2 text-right font-medium">Expectância</th>
                        <th className="py-1.5 px-2 text-right font-medium">Profit Factor</th>
                        <th className="py-1.5 px-2 text-right font-medium">Comissões</th>
                        <th className="py-1.5 px-2 text-right font-medium">Custo R Médio</th>
                        <th className="py-1.5 pl-2 text-right font-medium">Resultado Líquido</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70 font-mono tabular-nums">
                      {assetTimeframePerformance.map((row) => (
                        <tr key={row.key} className="h-8 hover:bg-muted/30">
                          <td className="py-1.5 pr-3 font-semibold text-foreground">
                            {row.symbol}{' '}
                            <span className="rounded border border-primary/30 bg-primary/10 px-1 py-0.5 text-[10px] text-primary">
                              {row.timeframe}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right text-muted-foreground">
                            {row.trades} ({row.wins}/{row.losses ?? row.trades - row.wins})
                          </td>
                          <td className="py-1.5 px-2 text-right">
                            {fmtPtBr(row.winRate * 100, 1)}%
                          </td>
                          <td
                            className={cn(
                              'py-1.5 px-2 text-right',
                              row.expectancyR >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {row.expectancyR >= 0 ? '+' : ''}
                            {fmtPtBr(row.expectancyR, 2)}R
                          </td>
                          <td className="py-1.5 px-2 text-right text-muted-foreground">
                            {row.profitFactorLabel}
                          </td>
                          <td className="py-1.5 px-2 text-right text-muted-foreground">
                            ${fmtPtBr(row.totalCommissionUsd ?? row.avgCommissionUsd * row.trades, 2)}
                          </td>
                          <td className="py-1.5 px-2 text-right text-muted-foreground">
                            {row.avgCostR !== null && row.avgCostR !== undefined
                              ? `${fmtPtBr(row.avgCostR * 100, 2)}%`
                              : '—'}
                          </td>
                          <td
                            className={cn(
                              'py-1.5 pl-2 text-right font-semibold',
                              row.netPnlUsd >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {fmtSigned(row.netPnlUsd)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              );
            })()}

            <div>
              <h3 className="mb-2 text-xs font-semibold text-foreground">
                Histórico da Sessão ({closedTrades.length})
              </h3>
              {closedTrades.length === 0 ? (
                <div className="rounded-md border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
                  Nenhuma operação encerrada ainda nesta sessão.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border text-[11px] text-muted-foreground">
                        <th className="py-2 pr-3 font-medium">Hora</th>
                        <th className="py-2 px-2 font-medium">Ativo / Lado</th>
                        <th className="py-2 px-2 text-right font-medium">Stake / Mult</th>
                        <th className="py-2 px-2 text-right font-medium">Entrada → Saída</th>
                        <th className="py-2 px-2 font-medium">Motivo</th>
                        <th className="py-2 px-2 text-right font-medium">R Líq.</th>
                        <th className="py-2 pl-2 text-right font-medium">Realizado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/70">
                      {closedTrades.map((t) => {
                        const tSpec = getOmniV10AssetSpec(t.symbol);
                        return (
                          <tr key={t.id} className="h-9 hover:bg-muted/30">
                            <td className="py-1.5 pr-3 font-mono tabular-nums text-muted-foreground">
                              {formatClock(t.closedAt)}
                            </td>
                            <td className="py-1.5 px-2">
                              <span
                                className={cn(
                                  'font-semibold',
                                  t.side === 'MULTUP'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                )}
                              >
                                {t.side}
                              </span>{' '}
                              <span className="font-mono text-muted-foreground">{t.symbol}</span>
                              {t.sizingMode === 'COLETA' && (
                                <span className="ml-1.5 inline-flex items-center rounded border border-sky-500/40 bg-sky-500/10 px-1 py-0.5 font-mono text-[9px] font-semibold text-sky-700 dark:text-sky-300">
                                  COLETA
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                              ${t.stakeUsd.toFixed(2)} · x{t.multiplier}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono tabular-nums">
                              {formatV10Price(t.entryPrice, tSpec.decimals)} →{' '}
                              {formatV10Price(t.exitPrice, tSpec.decimals)}
                            </td>
                            <td className="py-1.5 px-2 font-mono text-[11px] text-muted-foreground">
                              {t.closeReason}
                            </td>
                            <td
                              className={cn(
                                'py-1.5 px-2 text-right font-mono tabular-nums',
                                t.pnlUsd > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              )}
                            >
                              {t.rMultiple >= 0 ? '+' : ''}
                              {t.rMultiple.toFixed(2)}R
                            </td>
                            <td
                              className={cn(
                                'py-1.5 pl-2 text-right font-mono font-semibold tabular-nums',
                                t.pnlUsd > 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-rose-600 dark:text-rose-400'
                              )}
                            >
                              {formatUsd(t.pnlUsd, true)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ---------- ABA 3: ARENA SHADOW (3 MODELOS EM PARALELO COM PRÉ-AQUECIMENTO OOS) ---------- */}
        {activeTab === 'ARENA' && (
          <div className="flex flex-col gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-muted-foreground">
                Competição paralela em <span className="font-mono font-semibold text-foreground">{spec.symbol}</span>{' '}
                (pré-aquecida nas velas {selectedTimeframe} reais da Deriv + atualizada a cada tick ao vivo com slippage, Break-Even 1R e trava de 1 entrada/barra).
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const warmed = warmStartShadowVariants({
                    candles: enrichedCandles,
                    spec,
                    config: riskConfig,
                    dataSource,
                    timeframe: selectedTimeframe,
                  });
                  setShadowVariants(warmed);
                  pushLog(
                    'INFO',
                    spec.symbol,
                    `Arena Shadow recalibrada manualmente nas ${enrichedCandles.length} velas ${selectedTimeframe} atuais.`
                  );
                }}
                className="h-7 text-xs whitespace-nowrap"
              >
                <RefreshCw className="mr-1.5 h-3 w-3" />
                Recalibrar Arena
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              {shadowVariants.map((variant) => {
                const isLeader = shadowLeaderId === variant.id;
                return (
                  <div
                    key={variant.id}
                    className={cn(
                      'flex flex-col justify-between gap-3 rounded-lg border bg-background p-4',
                      isLeader ? 'border-emerald-500/60' : 'border-border'
                    )}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-foreground">{variant.name}</span>
                        <span
                          className={cn(
                            'font-mono text-xs tabular-nums',
                            isLeader
                              ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                              : 'text-muted-foreground'
                          )}
                        >
                          {isLeader ? 'Líder · ' : ''}
                          {variant.closedTrades.length}t ({variant.warmupTradesCount} OOS / {variant.liveTradesCount} vivo)
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{variant.description}</p>

                      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3 font-mono text-xs tabular-nums">
                        <div>
                          <div className="font-sans text-[10px] text-muted-foreground">PnL Líquido</div>
                          <div
                            className={cn(
                              'font-semibold',
                              variant.netPnlUsd >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {formatUsd(variant.netPnlUsd, true)}
                          </div>
                        </div>
                        <div>
                          <div className="font-sans text-[10px] text-muted-foreground">Expectância E(R)</div>
                          <div className="font-semibold text-foreground">
                            {variant.expectancyR >= 0 ? '+' : ''}
                            {variant.expectancyR.toFixed(2)}R
                          </div>
                        </div>
                        <div>
                          <div className="font-sans text-[10px] text-muted-foreground">Win Rate / PF</div>
                          <div>
                            {variant.winRate.toFixed(0)}% · PF {variant.profitFactorLabel}
                          </div>
                        </div>
                        <div>
                          <div className="font-sans text-[10px] text-muted-foreground">Max DD / Ao Vivo</div>
                          <div className="truncate">
                            -{formatUsd(variant.maxDrawdownUsd)} ·{' '}
                            {variant.openPosition
                              ? `${variant.openPosition.side} (${formatUsd(variant.openPosition.floatingPnlUsd, true)})`
                              : 'Monitorando'}
                          </div>
                        </div>
                      </div>
                    </div>

                    <Button
                      size="sm"
                      variant={isLeader ? 'default' : 'outline'}
                      onClick={() => promoteShadowVariant(variant)}
                      className="w-full text-xs"
                    >
                      Validar &amp; Promover (Bootstrap CI &gt; 0)
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ---------- ABA 4: GOVERNANÇA & PARÂMETROS MATEMÁTICOS ---------- */}
        {activeTab === 'GOVERNANCE' && (
          <div className="flex flex-col gap-4 p-4 text-xs">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {/* Coluna 1: Capital & Dimensionamento */}
              <div className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4">
                <div className="font-semibold text-foreground">Capital & Dimensionamento ($1+ Deriv)</div>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Modo de Stake</span>
                <select
                  value={riskConfig.stakeMode}
                  onChange={(e) =>
                    updateGovernedRiskConfig(
                      (p) => ({
                        ...p,
                        stakeMode: e.target.value as OmniV10RiskConfig['stakeMode'],
                      }),
                      'Modo de Stake'
                    )
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono"
                >
                  <option value="FIXED_STAKE">Stake Fixo em USD ($1.00+)</option>
                  <option value="BAYESIAN_KELLY">Kelly Bayesiano Fracionário (0.25x f*)</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Stake Fixo (USD, mín $1.00)</span>
                <GovernedNumberInput
                  min={1}
                  step={0.5}
                  value={riskConfig.fixedStakeUsd}
                  parse={(raw) => Math.max(1, Number(raw) || 1)}
                  onCommit={(nextVal) =>
                    updateGovernedRiskConfig((p) => ({ ...p, fixedStakeUsd: nextVal }), 'Stake Fixo')
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">
                  Amostra mínima para Kelly assumir (trades/trio · Paper/Demo)
                </span>
                <GovernedNumberInput
                  min={1}
                  max={500}
                  step={1}
                  value={riskConfig.collectionMinTrades ?? DEFAULT_COLLECTION_MIN_TRADES}
                  parse={(raw) => Math.min(500, Math.max(1, Math.round(Number(raw) || DEFAULT_COLLECTION_MIN_TRADES)))}
                  onCommit={(nextVal) =>
                    updateGovernedRiskConfig(
                      (p) => ({ ...p, collectionMinTrades: nextVal }),
                      'Amostra Mínima Modo Coleta'
                    )
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                />
                <span className="font-mono text-[10px] text-muted-foreground">
                  {isRealAccountMode(executionMode)
                    ? 'Modo Coleta bloqueado em Conta Real / Piloto Real.'
                    : activeTrioSizing.isCollectionMode
                    ? `Coleta ativa no trio: ${activeTrioSizing.trioSampleCount}/${activeTrioSizing.collectionMinTrades} trades ($${DERIV_MIN_MULTIPLIER_STAKE_USD.toFixed(2)} fixo)`
                    : `Trio atual: ${activeTrioSizing.trioSampleCount}/${activeTrioSizing.collectionMinTrades} trades (Kelly no controle)`}
                </span>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Multiplicador (0 = Automático Seguro por ATR)</span>
                <select
                  value={riskConfig.multiplierOverride}
                  onChange={(e) =>
                    updateGovernedRiskConfig(
                      (p) => ({ ...p, multiplierOverride: Number(e.target.value) }),
                      'Multiplicador'
                    )
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono"
                >
                  <option value={0}>Automático Seguro (atual: x{currentRecommendedMultiplier})</option>
                  {spec.supportedMultipliers.map((m) => (
                    <option key={m} value={m}>
                      Fixo x{m}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Slippage Simulado no Paper (bps)</span>
                <GovernedNumberInput
                  min={0}
                  max={25}
                  step={0.5}
                  value={riskConfig.paperSlippageBps}
                  parse={(raw) => Math.max(0, Number(raw) || 0)}
                  onCommit={(nextVal) =>
                    updateGovernedRiskConfig((p) => ({ ...p, paperSlippageBps: nextVal }), 'Slippage Paper')
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                />
              </label>
            </div>

            {/* Coluna 2: Blindagem de Banca & Travas */}
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4">
              <div className="font-semibold text-foreground">Blindagem Diária & HWM Lock</div>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Stop Diário Máximo (USD)</span>
                <GovernedNumberInput
                  min={1}
                  step={1}
                  value={riskConfig.dailyMaxLossUsd}
                  parse={(raw) => Math.max(1, Number(raw) || 1)}
                  onCommit={(nextVal) =>
                    updateGovernedRiskConfig((p) => ({ ...p, dailyMaxLossUsd: nextVal }), 'Stop Diário')
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Meta de Lucro Diária (USD, 0 desliga)</span>
                <GovernedNumberInput
                  min={0}
                  step={1}
                  value={riskConfig.dailyProfitTargetUsd}
                  parse={(raw) => Math.max(0, Number(raw) || 0)}
                  onCommit={(nextVal) =>
                    updateGovernedRiskConfig((p) => ({ ...p, dailyProfitTargetUsd: nextVal }), 'Meta Diária')
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                />
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  checked={riskConfig.hwmProfitLockEnabled}
                  onChange={(e) =>
                    updateGovernedRiskConfig(
                      (p) => ({ ...p, hwmProfitLockEnabled: e.target.checked }),
                      'HWM Lock'
                    )
                  }
                />
                <span>Ativar High-Water Mark Lock (protege 50% do pico)</span>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Cooldown após N stops seguidos</span>
                <div className="grid grid-cols-2 gap-2">
                  <GovernedNumberInput
                    min={1}
                    max={10}
                    value={riskConfig.consecutiveLossLimit}
                    parse={(raw) => Math.max(1, Number(raw) || 3)}
                    onCommit={(nextVal) =>
                      updateGovernedRiskConfig(
                        (p) => ({ ...p, consecutiveLossLimit: nextVal }),
                        'Limite Perdas Seguidas'
                      )
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                  <GovernedNumberInput
                    min={1}
                    max={60}
                    value={riskConfig.cooldownMinutes}
                    parse={(raw) => Math.max(1, Number(raw) || 5)}
                    onCommit={(nextVal) =>
                      updateGovernedRiskConfig((p) => ({ ...p, cooldownMinutes: nextVal }), 'Cooldown (min)')
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </div>
              </label>
            </div>

            {/* Coluna 3: Filtros Matemáticos & ATR */}
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4">
              <div className="font-semibold text-foreground">Filtros Kalman / ER / Entropia / ATR</div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">ER Tendência (&gt;)</span>
                  <GovernedNumberInput
                    min={0.35}
                    max={0.85}
                    step={0.02}
                    value={riskConfig.erTrendThreshold}
                    parse={(raw) => Number(raw) || 0.56}
                    onCommit={(nextVal) =>
                      updateGovernedRiskConfig((p) => ({ ...p, erTrendThreshold: nextVal }), 'ER Tendência')
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">ER Reversão (&lt;)</span>
                  <GovernedNumberInput
                    min={0.15}
                    max={0.5}
                    step={0.02}
                    value={riskConfig.erRangeThreshold}
                    parse={(raw) => Number(raw) || 0.34}
                    onCommit={(nextVal) =>
                      updateGovernedRiskConfig((p) => ({ ...p, erRangeThreshold: nextVal }), 'ER Reversão')
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Stop Loss (x ATR)</span>
                  <GovernedNumberInput
                    min={0.6}
                    max={3.5}
                    step={0.05}
                    value={riskConfig.atrStopMult}
                    parse={(raw) => Number(raw) || 1.35}
                    onCommit={(nextVal) =>
                      updateGovernedRiskConfig((p) => ({ ...p, atrStopMult: nextVal }), 'Stop Loss ATR')
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Take Profit (x ATR)</span>
                  <GovernedNumberInput
                    min={1.0}
                    max={5.0}
                    step={0.05}
                    value={riskConfig.atrTakeProfitMult}
                    parse={(raw) => Number(raw) || 2.15}
                    onCommit={(nextVal) =>
                      updateGovernedRiskConfig((p) => ({ ...p, atrTakeProfitMult: nextVal }), 'Take Profit ATR')
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Teto Entropia</span>
                  <GovernedNumberInput
                    min={0.85}
                    max={0.995}
                    step={0.005}
                    value={riskConfig.entropyMaxThreshold}
                    parse={(raw) => Number(raw) || 0.965}
                    onCommit={(nextVal) =>
                      updateGovernedRiskConfig((p) => ({ ...p, entropyMaxThreshold: nextVal }), 'Teto Entropia')
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Auto-Scan Caçador</span>
                  <select
                    value={riskConfig.autoScanIntervalMin}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        autoScanIntervalMin: Number(e.target.value) as OmniV10RiskConfig['autoScanIntervalMin'],
                      }))
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono"
                  >
                    <option value={0}>Manual</option>
                    <option value={5}>A cada 5 min</option>
                    <option value={15}>A cada 15 min</option>
                    <option value={30}>A cada 30 min</option>
                  </select>
                </label>
              </div>
            </div>
            </div>

            {/* Fase 2: Governança Adaptativa, CUSUM Drift, Gate Demo -> Real & Signal Ledger */}
            <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 md:grid-cols-3">
              {/* Card 1: Campeão & CUSUM Drift */}
              <div className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-background p-4">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">Campeão &amp; Monitor CUSUM (Fase 2)</span>
                    <span
                      className={cn(
                        'font-mono text-[11px] font-semibold',
                        governanceState.championStatus === 'ACTIVE'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      )}
                    >
                      {governanceState.championStatus === 'ACTIVE' ? 'ATIVO' : 'REBAIXADO — NÃO OPERAR'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums text-muted-foreground">
                    <div>Versão: {governanceState.championVersionId}</div>
                    <div>Drift CUSUM: {governanceState.cusumScore.toFixed(2)}</div>
                    <div>Trades Demo (trio): {realModeGate.demoTradesCompleted}</div>
                    <div>Limite Rebaix.: {governanceState.cusumThreshold.toFixed(2)}</div>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Se o CUSUM detectar queda persistente em R líquido, o campeão é rebaixado automaticamente para &ldquo;não operar&rdquo;.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setGovernanceState((prev) =>
                      registerParamVersion(prev, {
                        label: `Snapshot Manual (${spec.shortLabel})`,
                        source: 'MANUAL_EDIT',
                        params: extractStrategyParamsSnapshot(riskConfig),
                        note: 'Nova versão registrada manualmente pelo operador',
                      })
                    );
                    pushLog('GUARD', spec.symbol, 'Nova versão de parâmetros registrada (requer revalidação OOS+Demo para Real).');
                  }}
                  className="h-8 text-xs"
                >
                  Registrar Versão Atual como Novo Campeão
                </Button>
              </div>

              {/* Card 2: Gate Demo -> Real */}
              <div className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-background p-4">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">Gate Demo → Conta Real</span>
                    <span
                      className={cn(
                        'font-mono text-[11px] font-semibold',
                        realModeGate.eligible
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      )}
                    >
                      {realModeGate.eligible ? 'LIBERADO' : 'BLOQUEADO'}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    <div>
                      Quarteto ativo: {selectedSymbol} · {selectedTimeframe}
                    </div>
                    <div>
                      Demo API: {realModeGate.demoTradesCompleted} / {realModeGate.demoTradesRequired} trades
                    </div>
                    <div>
                      Deep OOS + Holdout 20%:{' '}
                      {realModeGate.oosValidated
                        ? `Aprovado (${realModeGate.oosSymbol ?? '—'} · ${realModeGate.oosTimeframe ?? 'M1'})`
                        : 'Pendente'}
                    </div>
                    <div>
                      IC inf. Demo: {realModeGate.demoLowerCiR >= 0 ? '+' : ''}
                      {realModeGate.demoLowerCiR.toFixed(3)}R
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            (realModeGate.demoTradesCompleted / Math.max(1, realModeGate.demoTradesRequired)) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">{realModeGate.reason}</p>
                </div>
              </div>

              {/* Card 3: Versionamento, Rollback & Signal Ledger IndexedDB */}
              <div className="flex flex-col justify-between gap-3 rounded-lg border border-border bg-background p-4">
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">Versões &amp; Signal Ledger</span>
                    <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                      {ledgerCount} sinais gravados
                    </span>
                  </div>
                  <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                    {governanceState.versions
                      .filter(
                        (v, idx) =>
                          idx < 6 ||
                          v.versionId === governanceState.championVersionId ||
                          isProtectedParamVersion(v)
                      )
                      .map((v) => {
                        const isActiveVer = v.versionId === governanceState.championVersionId;
                        const totalBucketTrades = Object.values(v.demoBuckets ?? {}).reduce(
                          (acc, b) => acc + b.tradesCount,
                          0
                        );
                        const displayedDemoCount = Math.max(v.demoTradesCount, totalBucketTrades);
                        return (
                          <div
                            key={v.versionId}
                            className="flex items-center justify-between gap-2 rounded border border-border px-2 py-1 text-[11px]"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-foreground">
                                {v.label} {isActiveVer ? '(Atual)' : ''}
                              </div>
                              <div className="font-mono text-[10px] text-muted-foreground">
                                {v.versionId} · Demo {displayedDemoCount}t · OOS{' '}
                                {v.oosValidated && v.oosSymbol
                                  ? `OK (${v.oosSymbol}) · ${v.oosTimeframe ?? 'M1'}`
                                  : '—'}
                              </div>
                            </div>
                            {!isActiveVer && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => handleRollbackVersion(v.versionId)}
                                className="h-6 px-2 text-[11px] whitespace-nowrap"
                              >
                                <RotateCcw className="mr-1 h-3 w-3" />
                                Rollback
                              </Button>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void exportSignalLedger()}
                  className="h-8 text-xs"
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" />
                  Exportar Signal Ledger IndexedDB (JSON)
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* ---------- ABA 5: PAINEL "POR QUE NÃO OPEREI" (FASE E) + AUDITORIA ---------- */}
        {activeTab === 'LOGS' && (
          <div className="flex flex-col gap-4 p-4">
            {/* Painel Estruturado Fase E: Por que não operei */}
            <div
              data-testid="omni-v10-why-not-traded-panel"
              className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Por que não operei & Auditoria Completa ({selectedSymbol} · {selectedTimeframe})
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Diagnóstico quantitativo completo por filtro, causa raiz normalizada, conflito multi-TF, ativo e timeframe (salvo no Post-Mortem e no Estudo JSON).
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums text-muted-foreground">
                  <span>Avaliações: {whyNotTradedSummary.totalEvaluations}</span>
                  <span className="text-rose-600 dark:text-rose-400">
                    Bloqueios: {whyNotTradedSummary.totalBlocked}
                  </span>
                  <span className="text-emerald-600 dark:text-emerald-400">
                    Executados: {whyNotTradedSummary.totalExecuted}
                  </span>
                  <span className="text-amber-600 dark:text-amber-400">
                    Conflitos TF: {whyNotTradedSummary.multiTfConflicts?.count ?? 0}
                  </span>
                  <span className="text-rose-600 dark:text-rose-400">
                    Teto Risco: {whyNotTradedSummary.openRiskLimitBlocksCount ?? 0}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void exportAuditStudyJson()}
                    className="h-7 gap-1 px-2 text-[11px] font-sans"
                  >
                    <Download className="h-3 w-3" />
                    Exportar Estudo JSON
                  </Button>
                </div>
              </div>

              {/* 1. Estado Ao Vivo: Valor Medido vs Limite */}
              <div>
                <div className="mb-1.5 text-[11px] font-semibold text-foreground">
                  Estado Atual dos Filtros (Valor Medido / Limite)
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {liveConstraints.map((c) => (
                    <div
                      key={c.category}
                      className={cn(
                        'flex flex-col gap-0.5 rounded-md border px-2.5 py-2',
                        c.isBlocking
                          ? 'border-rose-500/40 bg-rose-500/5'
                          : 'border-emerald-500/30 bg-emerald-500/5'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground">{c.label}</span>
                        <span
                          className={cn(
                            'font-mono text-[10px] font-semibold',
                            c.isBlocking
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          )}
                        >
                          {c.isBlocking ? 'BLOQUEANDO' : 'OK'}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {c.comparisonText}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* 2. Contagem Histórica por Categoria de Filtro */}
              <div>
                <div className="mb-1.5 text-[11px] font-semibold text-foreground">
                  Bloqueios Acumulados por Filtro (Signal Ledger)
                </div>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                  {(
                    [
                      'CUSTO',
                      'REGIME',
                      'KELLY',
                      'ENTROPIA',
                      'SPIKE',
                      'TRAVA_RISCO',
                      'CONEXAO',
                      'STOP_CLAMP',
                      'COOLDOWN_LIMITE',
                      'DESARMADO',
                      'OUTROS',
                    ] as readonly OmniV10BlockCategory[]
                  ).map((cat) => {
                    const entry = whyNotTradedSummary.byFilter[cat];
                    return (
                      <div
                        key={cat}
                        className="flex flex-col gap-0.5 rounded border border-border bg-card px-2.5 py-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-foreground">{BLOCK_CATEGORY_LABELS[cat]}</span>
                          <span className="font-mono font-semibold tabular-nums text-foreground">
                            {entry.count} ({fmtPtBr(entry.pct, 1)}%)
                          </span>
                        </div>
                        <div className="truncate font-mono text-[10px] text-muted-foreground">
                          {entry.lastMeasuredVsLimit ?? 'Sem ocorrências registradas'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 2B. Resumo Consolidado por Timeframe */}
              {(whyNotTradedSummary.byTimeframe?.length ?? 0) > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold text-foreground">
                    Resumo Consolidado por Timeframe (Estudo Multi-TF)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground">
                          <th className="py-1.5 pr-3 font-medium">TF</th>
                          <th className="py-1.5 px-2 text-right font-medium">Avaliações</th>
                          <th className="py-1.5 px-2 text-right font-medium">Bloqueios</th>
                          <th className="py-1.5 px-2 text-right font-medium">Executados</th>
                          <th className="py-1.5 px-2 text-right font-medium">Taxa Exec.</th>
                          <th className="py-1.5 px-2 text-right font-medium">Bloq. Custo</th>
                          <th className="py-1.5 px-2 text-right font-medium">Conflitos Ativo</th>
                          <th className="py-1.5 pl-2 font-medium">Principal Bloqueio</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70 font-mono tabular-nums">
                        {(whyNotTradedSummary.byTimeframe ?? []).map((row) => (
                          <tr key={row.timeframe}>
                            <td className="py-1.5 pr-3 font-semibold text-foreground">{row.timeframe}</td>
                            <td className="py-1.5 px-2 text-right text-muted-foreground">{row.totalEvaluations}</td>
                            <td className="py-1.5 px-2 text-right text-rose-600 dark:text-rose-400">{row.totalBlocked}</td>
                            <td className="py-1.5 px-2 text-right text-emerald-600 dark:text-emerald-400">{row.totalExecuted}</td>
                            <td className="py-1.5 px-2 text-right text-muted-foreground">
                              {fmtPtBr(row.executionRatePct, 1)}%
                            </td>
                            <td className="py-1.5 px-2 text-right text-rose-600 dark:text-rose-400">
                              {row.costBlockedCount}
                            </td>
                            <td className="py-1.5 px-2 text-right text-amber-600 dark:text-amber-400">
                              {row.sameAssetConflictCount}
                            </td>
                            <td className="py-1.5 pl-2 font-sans text-muted-foreground">
                              {row.topBlocker ? BLOCK_CATEGORY_LABELS[row.topBlocker] : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 2C. Top Causas Raiz Normalizadas (Estudo) */}
              {(whyNotTradedSummary.normalizedReasons?.length ?? 0) > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold text-foreground">
                    Principais Causas Raiz Normalizadas (Top 10 para Estudo)
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground">
                          <th className="py-1.5 pr-3 font-medium">Causa Normalizada</th>
                          <th className="py-1.5 px-2 font-medium">Categoria</th>
                          <th className="py-1.5 px-2 text-right font-medium">Ocorrências</th>
                          <th className="py-1.5 px-2 font-medium">Pares Afetados</th>
                          <th className="py-1.5 pl-2 font-medium">Último Exemplo Real</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {(whyNotTradedSummary.normalizedReasons ?? []).slice(0, 10).map((item) => (
                          <tr key={`${item.category}::${item.key}`}>
                            <td className="py-1.5 pr-3 font-sans text-[11px] text-foreground">
                              {item.label}
                            </td>
                            <td className="py-1.5 px-2 text-muted-foreground whitespace-nowrap">
                              {BLOCK_CATEGORY_LABELS[item.category]}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400 whitespace-nowrap">
                              {item.count} ({fmtPtBr(item.pct, 1)}%)
                            </td>
                            <td className="py-1.5 px-2 font-mono text-[10px] text-muted-foreground">
                              {item.affectedPairs.slice(0, 3).join(', ')}
                              {item.affectedPairs.length > 3 ? ` +${item.affectedPairs.length - 3}` : ''}
                            </td>
                            <td className="py-1.5 pl-2 max-w-[280px] truncate font-mono text-[10px] text-muted-foreground" title={item.sampleRawReason}>
                              {item.sampleRawReason}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 2D. Conflitos Multi-Timeframe no Mesmo Ativo */}
              {(whyNotTradedSummary.multiTfConflicts?.count ?? 0) > 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                    <span>
                      Conflitos Multi-TF no Mesmo Ativo (Regra 1 posição/ativo — {whyNotTradedSummary.multiTfConflicts?.count ?? 0} bloqueios)
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 font-mono text-[10px] text-muted-foreground">
                    {(whyNotTradedSummary.multiTfConflicts?.events ?? []).slice(0, 8).map((ev, idx) => (
                      <div key={`${ev.timestamp}-${ev.symbol}-${ev.blockedTimeframe}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/15 pb-1 last:border-0 last:pb-0">
                        <span className="text-foreground">
                          [{formatClock(ev.timestamp)}] <strong>{ev.symbol}</strong> ·{' '}
                          <span className="text-amber-700 dark:text-amber-300">{ev.blockedTimeframe}</span> bloqueado
                        </span>
                        <span className="truncate max-w-[460px]">{ev.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 3. Agrupamento por Ativo e Timeframe */}
              {whyNotTradedSummary.byAssetAndTimeframe.length > 0 && (
                <div>
                  <div className="mb-1.5 text-[11px] font-semibold text-foreground">
                    Bloqueios e Telemetria Média por Ativo e Timeframe
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead>
                        <tr className="border-b border-border text-muted-foreground">
                          <th className="py-1.5 pr-3 font-medium">Ativo / TF</th>
                          <th className="py-1.5 px-2 text-right font-medium">Avaliações</th>
                          <th className="py-1.5 px-2 text-right font-medium">Bloqueios</th>
                          <th className="py-1.5 px-2 text-right font-medium">Executados</th>
                          <th className="py-1.5 px-2 text-right font-medium">Taxa Exec.</th>
                          <th className="py-1.5 px-2 text-right font-medium">Custo/Stop Méd.</th>
                          <th className="py-1.5 px-2 text-right font-medium">Confl. TF</th>
                          <th className="py-1.5 px-2 font-medium">Principal Filtro</th>
                          <th className="py-1.5 pl-2 font-medium">Último Medido / Limite</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70 font-mono tabular-nums">
                        {whyNotTradedSummary.byAssetAndTimeframe.map((row) => (
                          <tr key={row.key}>
                            <td className="py-1.5 pr-3 font-semibold text-foreground">
                              {row.symbol} · {row.timeframe}
                            </td>
                            <td className="py-1.5 px-2 text-right text-muted-foreground">
                              {row.totalEvaluations ?? row.totalBlocked + row.totalExecuted}
                            </td>
                            <td className="py-1.5 px-2 text-right text-rose-600 dark:text-rose-400">
                              {row.totalBlocked}
                            </td>
                            <td className="py-1.5 px-2 text-right text-emerald-600 dark:text-emerald-400">
                              {row.totalExecuted}
                            </td>
                            <td className="py-1.5 px-2 text-right text-muted-foreground">
                              {fmtPtBr(row.executionRatePct ?? 0, 1)}%
                            </td>
                            <td className="py-1.5 px-2 text-right text-muted-foreground">
                              {row.avgCostToStopRatio != null
                                ? `${fmtPtBr(row.avgCostToStopRatio * 100, 2)}%`
                                : '—'}
                            </td>
                            <td className="py-1.5 px-2 text-right text-amber-600 dark:text-amber-400">
                              {row.sameAssetConflictCount ?? 0}
                            </td>
                            <td className="py-1.5 px-2 font-sans text-muted-foreground">
                              {row.topBlocker ? BLOCK_CATEGORY_LABELS[row.topBlocker] : '—'}
                            </td>
                            <td className="py-1.5 pl-2 text-muted-foreground">
                              {row.latestDetail ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Log Estruturado de Eventos */}
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
                {(['ALL', 'EXEC', 'HUNTER', 'GUARD', 'RISK', 'INFO'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLogFilter(lvl)}
                    className={cn(
                      'rounded border px-2 py-0.5 font-mono text-[11px]',
                      logFilter === lvl
                        ? 'border-primary bg-primary/10 text-primary font-semibold'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {lvl}
                  </button>
                ))}
              </div>

              <div className="max-h-72 overflow-y-auto rounded-md border border-border bg-slate-950 p-3 font-mono text-[11px] text-slate-200">
                {filteredLogs.length === 0 ? (
                  <div className="py-6 text-center text-slate-500">Nenhum evento registrado para este filtro.</div>
                ) : (
                  filteredLogs.map((l) => (
                    <div key={l.id} className="border-b border-slate-800/70 py-1.5 last:border-0">
                      <span className="text-slate-500">[{formatClock(l.timestamp)}]</span>{' '}
                      <span
                        className={cn(
                          'font-semibold',
                          l.level === 'EXEC'
                            ? 'text-emerald-400'
                            : l.level === 'RISK'
                            ? 'text-rose-400'
                            : l.level === 'HUNTER'
                            ? 'text-cyan-400'
                            : l.level === 'GUARD'
                            ? 'text-amber-400'
                            : 'text-slate-300'
                        )}
                      >
                        {l.level}
                      </span>{' '}
                      <span className="text-slate-400">{l.symbol}</span> — <span>{l.message}</span>
                      {l.meta && <div className="mt-0.5 pl-4 text-slate-400">{l.meta}</div>}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
