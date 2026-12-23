// /src/features/trading/hooks/use-apex-hft-desk.ts
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDerivApiV2 } from '@/features/trading/hooks/use-deriv-api-v2';
import {
  APEX_DESK_VERSION,
  APEX_PERSISTED_SCHEMA_VERSION,
  analyzeMicrostructure,
  buildEntryFingerprint,
  classifyApexAssetClass,
  computeDroughtRelaxation,
  computeEmpiricalLatencyDragPct,
  computeHwmFloor,
  computePathExcursionsBps,
  computeReturnCorrelation,
  createEmptyApexSessionStats,
  DEFAULT_APEX_HFT_CONFIG,
  evaluateApexSignal,
  formatApexDuration,
  getAllowedStudyHorizons,
  getAllowedStudyTimeHorizonsSeconds,
  getUtcSessionFromEpoch,
  isAsymmetricPayoutQuote,
  parseDerivSymbolContractRules,
  recordDurationRejectionOnRules,
  resampleSeriesForHorizon,
  resolveAdaptiveDurationForSymbol,
  runApexMicroBacktest,
  runApexTickBacktest,
  type ApexAssetClass,
  type ApexBacktestResult,
  type ApexDirectionToggle,
  type ApexDroughtRelaxationState,
  type ApexDurationUnit,
  type ApexEntryFingerprint,
  type ApexHftConfig,
  type ApexRegime,
  type ApexSessionStats,
  type ApexSignalDecision,
  type ApexStrategyId,
  type ApexStrategyToggle,
  type ApexSymbolContractRules,
  type ApexUtcSession,
  type ApexVetoCode,
  type MicrostructureSnapshot,
} from '@/features/trading/services/apex-hft-engine';
import {
  applyAutopsyToProfile,
  applyBatchHolmBonferroni,
  buildProfitLossDiagnosticReport,
  clampAdaptiveOffsets,
  computePortfolioAllocationFactor,
  createDefaultDirectionToggle,
  createDefaultStrategyToggle,
  createEmptyAdaptiveOffsets,
  createEmptyAssetLearningProfile,
  hasActiveAdaptiveOffsets,
  isStudyOosNegativeForAutoDisarm,
  mergeLiveAutopsiesIntoStudyProfile,
  normalizeLearningProfile,
  runAdaptiveTickWalkForwardStudy,
  runAdaptiveWalkForwardStudy,
  runTradeAutopsy,
  scoreWalkForwardCandidateForRanking,
  type ApexAssetLearningProfile,
  type ApexAutopsyRecord,
  type ApexWalkForwardStudy,
} from '@/features/trading/services/apex-adaptive-engine';
import {
  computeAdaptiveAssetStudySpec,
  importExternalOhlcvFiles,
  type ApexExternalMarketDataset,
  type ApexScannerMarketFocus,
} from '@/features/trading/services/apex-market-adapter';
import {
  buildUnifiedMasterPostMortemReport,
  detectFastRegimeShift,
  runAutonomousMetaAudit,
  type ApexMetaAuditReport,
  type ApexRegimeShiftState,
} from '@/features/trading/services/apex-meta-auditor';
import { evaluatePreTradeSafety } from '@/features/trading/services/execution-safety-guard';
import type { CandleData, TickData } from '@/lib/types';

export type ApexExecutionMode = 'SHADOW' | 'DEMO_LIVE';
export type ApexStudyGranularity = 'ticks' | '1m';
export type ApexStudyHistoryDepth = 'standard' | 'deep';
export type ApexRecalibrationIntervalMin = 0 | 30 | 45 | 60;

export interface ApexBrokerScanResult {
  symbol: string;
  label: string;
  assetClass: ApexAssetClass;
  rankingScore: number;
  portfolioScore: number;
  allocationMultiplier: number;
  promoted: boolean;
  oosTrades: number;
  oosWinRate: number;
  oosProfitFactor: number;
  oosNetPnL: number;
  recommendedDurationTicks: number;
  recommendedDurationUnit?: ApexDurationUnit;
  recommendedDurationValue?: number;
  autoDisabledStrategy: Exclude<ApexStrategyId, 'NONE'> | null;
  autoDisabledDirection?: 'CALL' | 'PUT' | null;
  blockedUtcSessions: ApexUtcSession[];
  selectedForTop8: boolean;
}

export const DEFAULT_APEX_WATCHLIST = ['frxEURUSD', 'frxGBPUSD', 'frxUSDJPY', 'frxXAUUSD'];
export const MAX_APEX_WATCHED_ASSETS = 8;
export const CORRELATION_GUARD_THRESHOLD = 0.72;

export interface ApexLedgerEntry {
  id: string;
  timestamp: string;
  mode: ApexExecutionMode;
  symbol: string;
  direction: 'CALL' | 'PUT';
  strategy: Exclude<ApexStrategyId, 'NONE'>;
  strategyLabel: string;
  regime: ApexRegime;
  stake: number;
  evAtEntry: number;
  entryPrice: number;
  signalSpot?: number;
  exitPrice?: number;
  status: 'open' | 'won' | 'lost' | 'draw';
  pnl: number;
  contractId?: number;
  ticksElapsed?: number;
  targetTicks: number;
  durationUnit?: ApexDurationUnit;
  latencyMs?: number;
  slippageBps?: number;
  mfeBps?: number;
  maeBps?: number;
  payoutPctUsed?: number;
  shadowComparisonNote?: string;
  shadowMirrorExitPrice?: number;
  shadowMirrorWon?: boolean;
  shadowMirrorPnL?: number;
  wsGapCompensatedTicks?: number;
  fingerprint?: ApexEntryFingerprint;
}

export interface ApexEquityPoint {
  step: number;
  time: string;
  equity: number;
  hwmFloor: number | null;
}

export interface ActiveShadowPosition {
  id: string;
  symbol: string;
  direction: 'CALL' | 'PUT';
  strategy: Exclude<ApexStrategyId, 'NONE'>;
  strategyLabel: string;
  regime: ApexRegime;
  stake: number;
  entryPrice: number;
  ticksRemaining: number;
  targetTicks: number;
  durationUnit: ApexDurationUnit;
  targetEpochSec?: number;
  evAtEntry: number;
  payoutPctUsed: number;
  effectiveLatencyDragPct?: number;
  pathPrices: number[];
  mfeBps: number;
  maeBps: number;
  lastTickEpoch: number;
  expectedTickIntervalSec: number;
  wsGapCompensatedTicks: number;
  fingerprint?: ApexEntryFingerprint;
}

interface OpenDemoExcursionTracker {
  entryPrice: number;
  direction: 'CALL' | 'PUT';
  pathPrices: number[];
  mfeBps: number;
  maeBps: number;
}

interface OpenDemoShadowMirror {
  id: string;
  symbol: string;
  direction: 'CALL' | 'PUT';
  signalSpot: number;
  stake: number;
  payoutPctUsed: number;
  effectiveLatencyDragPct?: number;
  ticksRemaining: number;
  durationUnit: ApexDurationUnit;
  targetEpochSec?: number;
  lastTickEpoch: number;
  expectedTickIntervalSec: number;
  wsGapCompensatedTicks: number;
}

export interface AssetLossPauseRule {
  enabled: boolean;
  maxConsecutiveLosses: number;
}

export interface ApexPerSymbolStats {
  totalTrades: number;
  wins: number;
  losses: number;
  pnl: number;
  consecutiveWins: number;
  consecutiveLosses: number;
  strategyStats: ApexSessionStats['strategyStats'];
}

export interface ApexPayoutQuote {
  symbol: string;
  payoutPct: number;
  callPayoutPct?: number;
  putPayoutPct?: number;
  askPrice: number;
  payoutAmount: number;
  fetchedAt: string;
  source: 'DERIV_PROPOSAL';
}

export interface ApexExecutionMetrics {
  symbol: string;
  sampleCount: number;
  avgLatencyMs: number | null;
  avgSlippageBps: number | null;
  shadowWins: number;
  shadowTotal: number;
  demoWins: number;
  demoTotal: number;
  demoMirrorWins: number;
  demoMirrorTotal: number;
  lastShadowVsDemoDiff: string | null;
}

export interface ApexMonitoredAssetState {
  symbol: string;
  label: string;
  marketIsOpen: boolean;
  isArmed: boolean;
  isFocused: boolean;
  tickCount: number;
  snapshot: MicrostructureSnapshot;
  decision: ApexSignalDecision;
  openShadowPosition: ActiveShadowPosition | null;
  openDemoEntry: ApexLedgerEntry | null;
  sessionTrades: number;
  sessionWins: number;
  sessionPnL: number;
  lossPauseRule: AssetLossPauseRule;
  consecutiveLosses: number;
  consecutiveWins: number;
  isPausedByLossStreak: boolean;
  isDriftPaused: boolean;
  enabledStrategies: ApexStrategyToggle;
  enabledDirections: ApexDirectionToggle;
  payoutQuote: ApexPayoutQuote | null;
  effectivePayoutPct: number;
  assetClass: ApexAssetClass;
  effectiveDurationTicks: number;
  effectiveDurationUnit: ApexDurationUnit;
  effectiveDurationLabel: string;
  effectiveLatencyDragPct: number;
  empiricalDragExtraPct: number;
  empiricalDragActive: boolean;
  isCalibrating: boolean;
  contractRules: ApexSymbolContractRules | null;
  portfolioScore: number;
  allocationMultiplier: number;
  allocationTierLabel: string;
  blockedUtcSessions: ApexUtcSession[];
  currentUtcSession: ApexUtcSession;
  maxCorrelationWithOpen: number;
  correlatedWithSymbol: string | null;
  executionMetrics: ApexExecutionMetrics;
  vetoCounts: Partial<Record<ApexVetoCode, number>>;
  droughtRelaxation: ApexDroughtRelaxationState;
  regimeShift: ApexRegimeShiftState;
}

interface PersistedApexState {
  schemaVersion?: number;
  config: ApexHftConfig;
  selectedSymbols: string[];
  armedSymbols: string[];
  maxConcurrentPositions: number;
  correlationGuardEnabled: boolean;
  sessionFilterEnabled: boolean;
  portfolioAllocationEnabled: boolean;
  autoRecalibrationIntervalMin: ApexRecalibrationIntervalMin;
  autoRecalibrateOnDrift: boolean;
  autoCalibrateOnAssetSelect: boolean;
  empiricalSlippageFeedbackEnabled: boolean;
  autoStartAfterTop8Scan: boolean;
  droughtRelaxationEnabled?: boolean;
  autoDisarmNegativeOos?: boolean;
  rolloverGuardEnabled?: boolean;
  scannerMarketFocus?: ApexScannerMarketFocus;
  metaAuditorAutoApply?: boolean;
  autoRotateDeadAssets?: boolean;
  opportunityHunterEnabled?: boolean;
  studyGranularity: ApexStudyGranularity;
  studyHistoryDepth?: ApexStudyHistoryDepth;
  lossPauseBySymbol: Record<string, AssetLossPauseRule>;
  consecutiveLossesBySymbol: Record<string, number>;
  perSymbolStats: Record<string, ApexPerSymbolStats>;
  autoRegulationEnabled: boolean;
  learningProfilesBySymbol: Record<string, ApexAssetLearningProfile>;
  vetoFunnelBySymbol?: Record<string, Partial<Record<ApexVetoCode, number>>>;
  brokerScanResults?: ApexBrokerScanResult[];
  lastBrokerScanAt?: string | null;
  stats: ApexSessionStats;
  ledger: ApexLedgerEntry[];
  equityHistory: ApexEquityPoint[];
}

const STORAGE_KEY = 'claritas_apex_hft_desk_v3';
const CLEAN_VOLATILITY_FALLBACK_POOL = [
  '1HZ10V',
  '1HZ25V',
  '1HZ50V',
  '1HZ75V',
  '1HZ90V',
  '1HZ100V',
  'R_10',
  'R_25',
  'R_50',
  'R_75',
  'R_100',
];

function createEmptyPerSymbolStats(): ApexPerSymbolStats {
  return {
    totalTrades: 0,
    wins: 0,
    losses: 0,
    pnl: 0,
    consecutiveWins: 0,
    consecutiveLosses: 0,
    strategyStats: {
      IMPULSE_CONTINUATION: { wins: 0, total: 0, pnl: 0 },
      SNAPBACK_REVERSION: { wins: 0, total: 0, pnl: 0 },
    },
  };
}

function isAsymmetricSpikeSymbol(sym: string): boolean {
  return /^(BOOM|CRASH)/i.test((sym || '').trim());
}

/**
 * Migração automática única para schema v7.0:
 *  - Remove símbolos assimétricos BOOM/CRASH do radar salvo (substituindo por Volatility limpo)
 *  - Migra duração legada intocada 5t -> 7t (mantém qualquer escolha manual futura após salvar v7)
 *  - Re-clampa offsets legados (ex.: zRevertMinOffset > 0.20) para dentro da banda elástica v7.0
 */
function migratePersistedState(raw: Partial<PersistedApexState>): Partial<PersistedApexState> {
  const prevVersion = typeof raw.schemaVersion === 'number' ? raw.schemaVersion : 0;
  if (prevVersion >= APEX_PERSISTED_SCHEMA_VERSION) {
    return raw;
  }

  const migrated: Partial<PersistedApexState> = { ...raw };

  // Migração v8.2 (schema 10): modo cirúrgico + especialização em mercados reais
  if (prevVersion < 10) {
    migrated.droughtRelaxationEnabled = false;
    migrated.autoDisarmNegativeOos = true;
    migrated.rolloverGuardEnabled = true;
    if (!migrated.scannerMarketFocus) {
      migrated.scannerMarketFocus = 'REAL_MARKETS';
    }
  }

  // Migração v8.1 (schema 9): garante retorno ao estudo em Ticks para sintéticos
  if (prevVersion < 9 && migrated.studyGranularity === '1m') {
    migrated.studyGranularity = 'ticks';
  }

  if (
    migrated.config &&
    (migrated.config.durationTicks === 5 || migrated.config.durationTicks === 7)
  ) {
    migrated.config = { ...migrated.config, durationTicks: DEFAULT_APEX_HFT_CONFIG.durationTicks };
  }

  if (Array.isArray(migrated.selectedSymbols) && migrated.selectedSymbols.length > 0) {
    const cleaned = Array.from(new Set(migrated.selectedSymbols)).filter(
      (s) => !isAsymmetricSpikeSymbol(s)
    );
    const desiredLen = Math.min(MAX_APEX_WATCHED_ASSETS, Math.max(4, migrated.selectedSymbols.length));
    for (const candidate of CLEAN_VOLATILITY_FALLBACK_POOL) {
      if (cleaned.length >= desiredLen) break;
      if (!cleaned.includes(candidate)) cleaned.push(candidate);
    }
    migrated.selectedSymbols = cleaned.slice(0, MAX_APEX_WATCHED_ASSETS);

    if (Array.isArray(migrated.armedSymbols)) {
      const cleanedArmed = migrated.armedSymbols.filter(
        (s) => !isAsymmetricSpikeSymbol(s) && migrated.selectedSymbols!.includes(s)
      );
      // Arma automaticamente eventuais substitutos adicionados no lugar de BOOM/CRASH
      for (const s of migrated.selectedSymbols) {
        if (!raw.selectedSymbols?.includes(s) && !cleanedArmed.includes(s)) {
          cleanedArmed.push(s);
        }
      }
      migrated.armedSymbols = cleanedArmed;
    }
  }

  if (migrated.learningProfilesBySymbol && typeof migrated.learningProfilesBySymbol === 'object') {
    const clampedProfiles: Record<string, ApexAssetLearningProfile> = {};
    for (const [sym, prof] of Object.entries(migrated.learningProfilesBySymbol)) {
      if (isAsymmetricSpikeSymbol(sym)) continue;
      const norm = normalizeLearningProfile(sym, prof);
      clampedProfiles[sym] = {
        ...norm,
        offsets: clampAdaptiveOffsets(norm.offsets),
      };
    }
    migrated.learningProfilesBySymbol = clampedProfiles;
  }

  return migrated;
}

function loadPersistedState(): Partial<PersistedApexState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) ||
      window.localStorage.getItem('claritas_apex_hft_desk_v2') ||
      window.localStorage.getItem('claritas_apex_hft_desk_v1');
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedApexState>;
    return parsed && typeof parsed === 'object' ? migratePersistedState(parsed) : {};
  } catch {
    return {};
  }
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  if (typeof window === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function escapeCsvCell(val: string | number | undefined | null): string {
  if (val === undefined || val === null) return '';
  const str = String(val);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function estimateExpectedTickIntervalSec(ticks: TickData[], symbol: string): number {
  const fallback = symbol.startsWith('1HZ') ? 1.0 : 2.0;
  if (ticks.length < 4) return fallback;
  const recent = ticks.slice(-25);
  const deltas: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const dt = recent[i].epoch - recent[i - 1].epoch;
    if (Number.isFinite(dt) && dt > 0 && dt <= 10) {
      deltas.push(dt);
    }
  }
  if (deltas.length < 3) return fallback;
  deltas.sort((a, b) => a - b);
  const median = deltas[Math.floor(deltas.length / 2)];
  return Math.max(0.5, Math.min(5, median));
}

function computeWsGapTicksToConsume(
  deltaSec: number,
  expectedIntervalSec: number,
  ticksRemaining: number
): { ticksToConsume: number; gapExtraTicks: number } {
  const safeInterval = Math.max(0.5, expectedIntervalSec);
  const gapThreshold = Math.max(3, safeInterval * 2.5);
  if (!Number.isFinite(deltaSec) || deltaSec <= gapThreshold) {
    return { ticksToConsume: 1, gapExtraTicks: 0 };
  }
  const estimated = Math.max(1, Math.min(ticksRemaining, Math.round(deltaSec / safeInterval)));
  return {
    ticksToConsume: estimated,
    gapExtraTicks: Math.max(0, estimated - 1),
  };
}

function resolveSymbolDurationWithProfile(
  baseDurationTicks: number,
  symProfile: ApexAssetLearningProfile | undefined,
  symRules: ApexSymbolContractRules | null | undefined,
  autoRegulationEnabled: boolean
) {
  const desiredDurationTicks =
    autoRegulationEnabled &&
    symProfile?.optimalDurationTicks &&
    symProfile.optimalDurationTicks >= 1 &&
    symProfile.optimalDurationTicks <= 10
      ? symProfile.optimalDurationTicks
      : baseDurationTicks;

  const preferredOverride =
    autoRegulationEnabled && symProfile?.optimalDurationUnit && symProfile?.optimalDurationValue
      ? {
          durationValue: symProfile.optimalDurationValue,
          durationUnit: symProfile.optimalDurationUnit,
        }
      : undefined;

  return resolveAdaptiveDurationForSymbol(desiredDurationTicks, symRules, preferredOverride);
}

function getStudyHorizonSeconds(study: ApexWalkForwardStudy): number | undefined {
  if (
    study.recommendedDurationUnit &&
    study.recommendedDurationUnit !== 't' &&
    study.recommendedDurationValue &&
    study.recommendedDurationValue >= 1
  ) {
    return study.recommendedDurationUnit === 'm'
      ? Math.round(study.recommendedDurationValue) * 60
      : Math.round(study.recommendedDurationValue);
  }
  return undefined;
}

export function useApexHftDesk() {
  const {
    activeSymbol,
    setActiveSymbol,
    assetGroups,
    priceTicks,
    botCandleData,
    multiAssetTicks,
    setWatchedTickSymbols,
    isConnected,
    accountType,
    accountBalance,
    executeTrade,
    getHistoricalData,
    getContractsFor,
    getProposal,
    getContractSnapshot,
    operationsLog,
  } = useDerivApiV2();

  const [config, setConfig] = useState<ApexHftConfig>(() => {
    const saved = loadPersistedState();
    return { ...DEFAULT_APEX_HFT_CONFIG, ...(saved.config ?? {}) };
  });

  const [selectedSymbols, setSelectedSymbolsState] = useState<string[]>(() => {
    const saved = loadPersistedState();
    if (Array.isArray(saved.selectedSymbols) && saved.selectedSymbols.length > 0) {
      return Array.from(new Set(saved.selectedSymbols)).slice(0, MAX_APEX_WATCHED_ASSETS);
    }
    return DEFAULT_APEX_WATCHLIST;
  });

  const [armedSymbols, setArmedSymbols] = useState<string[]>(() => {
    const saved = loadPersistedState();
    if (Array.isArray(saved.armedSymbols)) {
      return saved.armedSymbols;
    }
    return DEFAULT_APEX_WATCHLIST;
  });

  const [maxConcurrentPositions, setMaxConcurrentPositionsState] = useState<number>(() => {
    const saved = loadPersistedState();
    const raw = saved.maxConcurrentPositions;
    return typeof raw === 'number' && raw >= 1 && raw <= 8 ? Math.round(raw) : 3;
  });

  const [correlationGuardEnabled, setCorrelationGuardEnabled] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.correlationGuardEnabled === 'boolean' ? saved.correlationGuardEnabled : true;
  });

  const [sessionFilterEnabled, setSessionFilterEnabled] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.sessionFilterEnabled === 'boolean' ? saved.sessionFilterEnabled : true;
  });

  const [portfolioAllocationEnabled, setPortfolioAllocationEnabled] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.portfolioAllocationEnabled === 'boolean'
      ? saved.portfolioAllocationEnabled
      : true;
  });

  const [autoRecalibrationIntervalMin, setAutoRecalibrationIntervalMin] =
    useState<ApexRecalibrationIntervalMin>(() => {
      const saved = loadPersistedState();
      const raw = saved.autoRecalibrationIntervalMin;
      return raw === 0 || raw === 30 || raw === 45 || raw === 60 ? raw : 45;
    });

  const [autoRecalibrateOnDrift, setAutoRecalibrateOnDrift] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.autoRecalibrateOnDrift === 'boolean' ? saved.autoRecalibrateOnDrift : true;
  });

  const [autoCalibrateOnAssetSelect, setAutoCalibrateOnAssetSelect] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.autoCalibrateOnAssetSelect === 'boolean'
      ? saved.autoCalibrateOnAssetSelect
      : true;
  });

  const [empiricalSlippageFeedbackEnabled, setEmpiricalSlippageFeedbackEnabled] = useState<boolean>(
    () => {
      const saved = loadPersistedState();
      return typeof saved.empiricalSlippageFeedbackEnabled === 'boolean'
        ? saved.empiricalSlippageFeedbackEnabled
        : true;
    }
  );

  const [autoStartAfterTop8Scan, setAutoStartAfterTop8Scan] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.autoStartAfterTop8Scan === 'boolean' ? saved.autoStartAfterTop8Scan : true;
  });

  const [droughtRelaxationEnabled, setDroughtRelaxationEnabled] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.droughtRelaxationEnabled === 'boolean'
      ? saved.droughtRelaxationEnabled
      : false;
  });

  const [autoDisarmNegativeOos, setAutoDisarmNegativeOos] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.autoDisarmNegativeOos === 'boolean' ? saved.autoDisarmNegativeOos : true;
  });

  const [rolloverGuardEnabled, setRolloverGuardEnabled] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.rolloverGuardEnabled === 'boolean' ? saved.rolloverGuardEnabled : true;
  });

  const [scannerMarketFocus, setScannerMarketFocus] = useState<ApexScannerMarketFocus>(() => {
    const saved = loadPersistedState();
    return saved.scannerMarketFocus === 'ALL' || saved.scannerMarketFocus === 'SYNTHETICS'
      ? saved.scannerMarketFocus
      : 'REAL_MARKETS';
  });

  const [externalDatasets, setExternalDatasets] = useState<ApexExternalMarketDataset[]>([]);
  const [isImportingExternal, setIsImportingExternal] = useState(false);
  const [externalImportError, setExternalImportError] = useState<string | null>(null);

  const [metaAuditorAutoApply, setMetaAuditorAutoApply] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.metaAuditorAutoApply === 'boolean' ? saved.metaAuditorAutoApply : true;
  });

  const [autoRotateDeadAssets, setAutoRotateDeadAssets] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.autoRotateDeadAssets === 'boolean' ? saved.autoRotateDeadAssets : true;
  });

  const [opportunityHunterEnabled, setOpportunityHunterEnabled] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.opportunityHunterEnabled === 'boolean'
      ? saved.opportunityHunterEnabled
      : true;
  });

  const [latestMetaAudit, setLatestMetaAudit] = useState<ApexMetaAuditReport | null>(null);
  const [metaAuditHistory, setMetaAuditHistory] = useState<ApexMetaAuditReport[]>([]);

  const [studyGranularity, setStudyGranularity] = useState<ApexStudyGranularity>(() => {
    const saved = loadPersistedState();
    return saved.studyGranularity === '1m' ? '1m' : 'ticks';
  });

  const [studyHistoryDepth, setStudyHistoryDepth] = useState<ApexStudyHistoryDepth>(() => {
    const saved = loadPersistedState();
    return saved.studyHistoryDepth === 'standard' ? 'standard' : 'deep';
  });

  const [lossPauseBySymbol, setLossPauseBySymbol] = useState<Record<string, AssetLossPauseRule>>(() => {
    const saved = loadPersistedState();
    if (saved.lossPauseBySymbol && typeof saved.lossPauseBySymbol === 'object') {
      return saved.lossPauseBySymbol;
    }
    return {};
  });

  const [consecutiveLossesBySymbol, setConsecutiveLossesBySymbol] = useState<Record<string, number>>(() => {
    const saved = loadPersistedState();
    if (saved.consecutiveLossesBySymbol && typeof saved.consecutiveLossesBySymbol === 'object') {
      return saved.consecutiveLossesBySymbol;
    }
    return {};
  });

  const [perSymbolStats, setPerSymbolStats] = useState<Record<string, ApexPerSymbolStats>>(() => {
    const saved = loadPersistedState();
    if (saved.perSymbolStats && typeof saved.perSymbolStats === 'object') {
      return saved.perSymbolStats;
    }
    return {};
  });

  const [mode, setModeState] = useState<ApexExecutionMode>('SHADOW');
  const [isRunning, setIsRunning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Standby Multi-Ativo em Modo Shadow (Paper ao vivo). Selecione os ativos desejados e inicie o motor.'
  );
  const [lastGuardBlock, setLastGuardBlock] = useState<string | null>(null);

  const [sessionStats, setSessionStats] = useState<ApexSessionStats>(() => {
    const saved = loadPersistedState();
    return saved.stats ?? createEmptyApexSessionStats();
  });

  const [ledger, setLedger] = useState<ApexLedgerEntry[]>(() => {
    const saved = loadPersistedState();
    return Array.isArray(saved.ledger) ? saved.ledger : [];
  });

  const [equityHistory, setEquityHistory] = useState<ApexEquityPoint[]>(() => {
    const saved = loadPersistedState();
    if (Array.isArray(saved.equityHistory) && saved.equityHistory.length > 0) {
      return saved.equityHistory;
    }
    return [{ step: 0, time: 'Início', equity: 0, hwmFloor: null }];
  });

  const [autoRegulationEnabled, setAutoRegulationEnabled] = useState<boolean>(() => {
    const saved = loadPersistedState();
    return typeof saved.autoRegulationEnabled === 'boolean' ? saved.autoRegulationEnabled : true;
  });

  const [learningProfilesBySymbol, setLearningProfilesBySymbol] = useState<
    Record<string, ApexAssetLearningProfile>
  >(() => {
    const saved = loadPersistedState();
    if (saved.learningProfilesBySymbol && typeof saved.learningProfilesBySymbol === 'object') {
      const normalized: Record<string, ApexAssetLearningProfile> = {};
      for (const [sym, rawProfile] of Object.entries(saved.learningProfilesBySymbol)) {
        normalized[sym] = normalizeLearningProfile(sym, rawProfile);
      }
      return normalized;
    }
    return {};
  });

  const [payoutQuotesBySymbol, setPayoutQuotesBySymbol] = useState<
    Record<string, ApexPayoutQuote>
  >({});
  const [isProbingPayout, setIsProbingPayout] = useState(false);

  const [vetoFunnelBySymbol, setVetoFunnelBySymbol] = useState<
    Record<string, Partial<Record<ApexVetoCode, number>>>
  >(() => {
    const saved = loadPersistedState();
    return saved.vetoFunnelBySymbol && typeof saved.vetoFunnelBySymbol === 'object'
      ? saved.vetoFunnelBySymbol
      : {};
  });

  const [backtestResultsBySymbol, setBacktestResultsBySymbol] = useState<
    Record<string, ApexBacktestResult>
  >({});
  const [isBacktesting, setIsBacktesting] = useState(false);
  const [backtestProgressLabel, setBacktestProgressLabel] = useState<string | null>(null);
  const [backtestError, setBacktestError] = useState<string | null>(null);

  const [isStudying, setIsStudying] = useState(false);
  const [studyProgressLabel, setStudyProgressLabel] = useState<string | null>(null);
  const [studyError, setStudyError] = useState<string | null>(null);

  // Rolling Walk-Forward, Caçador de Oportunidades & Scanner Top 8 da Corretora
  const [lastAutoRecalibrationAt, setLastAutoRecalibrationAt] = useState<string | null>(null);
  const [nextAutoRecalibrationAt, setNextAutoRecalibrationAt] = useState<string | null>(null);
  const [isScanningBroker, setIsScanningBroker] = useState(false);
  const [brokerScanProgress, setBrokerScanProgress] = useState<{
    completed: number;
    total: number;
    currentSymbol: string;
    validCount: number;
    skippedIncompatibleCount: number;
  } | null>(null);
  const [brokerScanResults, setBrokerScanResults] = useState<ApexBrokerScanResult[]>(() => {
    const saved = loadPersistedState();
    return Array.isArray(saved.brokerScanResults) ? saved.brokerScanResults.slice(0, 30) : [];
  });
  const [brokerScanError, setBrokerScanError] = useState<string | null>(null);
  const [lastBrokerScanAt, setLastBrokerScanAt] = useState<string | null>(() => {
    const saved = loadPersistedState();
    return typeof saved.lastBrokerScanAt === 'string' ? saved.lastBrokerScanAt : null;
  });
  const [isHuntingOpportunities, setIsHuntingOpportunities] = useState(false);
  const [lastOpportunityHuntAt, setLastOpportunityHuntAt] = useState<string | null>(null);
  const [symbolContractRules, setSymbolContractRules] = useState<
    Record<string, ApexSymbolContractRules>
  >({});
  const [calibratingSymbols, setCalibratingSymbols] = useState<Record<string, boolean>>({});

  // Refs por símbolo para execução simultânea estável sem thrashing de useEffect
  const lastProcessedEpochBySymbolRef = useRef<Record<string, number>>({});
  const lastEntryMsBySymbolRef = useRef<Record<string, number>>({});
  const inFlightDemoSymbolsRef = useRef<Set<string>>(new Set());
  const inFlightContractRulesRef = useRef<Map<string, Promise<ApexSymbolContractRules>>>(new Map());
  const openShadowPositionsRef = useRef<Record<string, ActiveShadowPosition>>({});
  const openDemoExcursionsRef = useRef<Record<string, OpenDemoExcursionTracker>>({});
  const openDemoShadowMirrorsRef = useRef<Record<string, OpenDemoShadowMirror>>({});
  const reconcilingContractIdsRef = useRef<Set<number>>(new Set());
  const settledDemoLedgerIdsRef = useRef<Set<string>>(new Set());
  const vetoFunnelRef = useRef<Record<string, Partial<Record<ApexVetoCode, number>>>>(
    vetoFunnelBySymbol
  );
  const lastVetoFlushMsRef = useRef<number>(0);
  const isHuntingOpportunitiesRef = useRef<boolean>(false);
  const lastOpportunityHuntMsRef = useRef<number>(0);
  const scannerAbortRef = useRef<boolean>(false);
  const lastAutoRecalMsRef = useRef<number>(Date.now());
  const lastDriftRecalMsBySymbolRef = useRef<Record<string, number>>({});
  const calibratingSymbolsRef = useRef<Record<string, boolean>>({});
  const pendingCalibrationQueueRef = useRef<string[]>([]);
  const isDrainingCalibrationQueueRef = useRef<boolean>(false);
  const autoCalibratedOnceSetRef = useRef<Set<string>>(new Set());
  const executionMetricsBySymbolRef = useRef<Record<string, ApexExecutionMetrics>>({});
  const wsRttMsRef = useRef<number | null>(null);
  const probingPayoutSymbolsRef = useRef<Set<string>>(new Set());
  const runningStartedAtMsRef = useRef<number>(Date.now());
  const lastTradeMsBySymbolRef = useRef<Record<string, number>>({});
  const idleTicksBySymbolRef = useRef<Record<string, number>>({});
  const lastFastShiftRecalMsBySymbolRef = useRef<Record<string, number>>({});
  const lastFastShiftAuditMsBySymbolRef = useRef<Record<string, number>>({});
  const lastFastShiftTradeCountBySymbolRef = useRef<Record<string, number>>({});
  const lastGlobalRegimeShiftAuditMsRef = useRef<number>(0);
  const globalCooldownUntilMsRef = useRef<number>(0);
  const lastMetaAuditLiveCountRef = useRef<number>(0);
  const lastStarvationAuditMsRef = useRef<number>(0);
  const seriesBySymbolRef = useRef<Record<string, TickData[]>>({});
  const deepTickHistoryBySymbolRef = useRef<Record<string, TickData[]>>({});

  const sessionStatsRef = useRef(sessionStats);
  sessionStatsRef.current = sessionStats;
  const perSymbolStatsRef = useRef(perSymbolStats);
  perSymbolStatsRef.current = perSymbolStats;
  const consecutiveLossesRef = useRef(consecutiveLossesBySymbol);
  consecutiveLossesRef.current = consecutiveLossesBySymbol;
  const learningProfilesRef = useRef(learningProfilesBySymbol);
  learningProfilesRef.current = learningProfilesBySymbol;
  const payoutQuotesRef = useRef(payoutQuotesBySymbol);
  payoutQuotesRef.current = payoutQuotesBySymbol;
  const symbolContractRulesRef = useRef(symbolContractRules);
  symbolContractRulesRef.current = symbolContractRules;
  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;
  const configRef = useRef(config);
  configRef.current = config;
  const selectedSymbolsRef = useRef(selectedSymbols);
  selectedSymbolsRef.current = selectedSymbols;

  const [activeShadowPositions, setActiveShadowPositions] = useState<
    Record<string, ActiveShadowPosition>
  >({});

  // Sincroniza assinatura de ticks multi-ativo na Deriv API V2
  useEffect(() => {
    setWatchedTickSymbols(selectedSymbols);
  }, [selectedSymbols, setWatchedTickSymbols]);

  // Persistência no localStorage (versionada com schemaVersion v8)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: PersistedApexState = {
        schemaVersion: APEX_PERSISTED_SCHEMA_VERSION,
        config,
        selectedSymbols,
        armedSymbols,
        maxConcurrentPositions,
        correlationGuardEnabled,
        sessionFilterEnabled,
        portfolioAllocationEnabled,
        autoRecalibrationIntervalMin,
        autoRecalibrateOnDrift,
        autoCalibrateOnAssetSelect,
        empiricalSlippageFeedbackEnabled,
        autoStartAfterTop8Scan,
        droughtRelaxationEnabled,
        autoDisarmNegativeOos,
        rolloverGuardEnabled,
        scannerMarketFocus,
        metaAuditorAutoApply,
        autoRotateDeadAssets,
        opportunityHunterEnabled,
        studyGranularity,
        studyHistoryDepth,
        lossPauseBySymbol,
        consecutiveLossesBySymbol,
        perSymbolStats,
        autoRegulationEnabled,
        learningProfilesBySymbol,
        vetoFunnelBySymbol,
        brokerScanResults: brokerScanResults.slice(0, 30),
        lastBrokerScanAt,
        stats: sessionStats,
        ledger: ledger.slice(0, 150),
        equityHistory: equityHistory.slice(-180),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignora quota excedida silenciosamente
    }
  }, [
    config,
    selectedSymbols,
    armedSymbols,
    maxConcurrentPositions,
    correlationGuardEnabled,
    sessionFilterEnabled,
    portfolioAllocationEnabled,
    autoRecalibrationIntervalMin,
    autoRecalibrateOnDrift,
    autoCalibrateOnAssetSelect,
    empiricalSlippageFeedbackEnabled,
    autoStartAfterTop8Scan,
    droughtRelaxationEnabled,
    autoDisarmNegativeOos,
    rolloverGuardEnabled,
    scannerMarketFocus,
    metaAuditorAutoApply,
    autoRotateDeadAssets,
    opportunityHunterEnabled,
    studyGranularity,
    studyHistoryDepth,
    lossPauseBySymbol,
    consecutiveLossesBySymbol,
    perSymbolStats,
    autoRegulationEnabled,
    learningProfilesBySymbol,
    vetoFunnelBySymbol,
    brokerScanResults,
    lastBrokerScanAt,
    sessionStats,
    ledger,
    equityHistory,
  ]);

  // Consulta e cacheia regras oficiais de contrato (contracts_for) da Deriv antes de estudos/ordens
  const fetchSymbolContractRules = useCallback(
    async (symbol: string, forceRefresh = false): Promise<ApexSymbolContractRules> => {
      const cached = symbolContractRulesRef.current[symbol];
      if (cached && !forceRefresh) return cached;

      const existingPromise = inFlightContractRulesRef.current.get(symbol);
      if (existingPromise && !forceRefresh) return existingPromise;

      const task = (async () => {
        try {
          const resp = await getContractsFor(symbol);
          const parsed = parseDerivSymbolContractRules(symbol, resp);
          // Preserva rejeições aprendidas em runtime caso seja um refresh
          const prevRejected = cached?.rejectedTickDurations ?? [];
          const prevRejectedSec = cached?.rejectedSecondDurations ?? [];
          const merged: ApexSymbolContractRules =
            prevRejected.length > 0 || prevRejectedSec.length > 0
              ? {
                  ...parsed,
                  rejectedTickDurations: prevRejected,
                  rejectedSecondDurations: prevRejectedSec,
                }
              : parsed;
          symbolContractRulesRef.current = {
            ...symbolContractRulesRef.current,
            [symbol]: merged,
          };
          setSymbolContractRules((prev) => ({ ...prev, [symbol]: merged }));
          return merged;
        } catch {
          const fallback: ApexSymbolContractRules = {
            symbol,
            supportsRiseFallTicks: false,
            supportsRiseFallSeconds: false,
            minTicks: null,
            maxTicks: null,
            minSeconds: null,
            maxSeconds: null,
            rejectedTickDurations: [],
            rejectedSecondDurations: [],
            summary: 'Falha ao consultar contracts_for',
            fetchedAt: new Date().toISOString(),
          };
          return fallback;
        } finally {
          inFlightContractRulesRef.current.delete(symbol);
        }
      })();

      inFlightContractRulesRef.current.set(symbol, task);
      return task;
    },
    [getContractsFor]
  );

  // Sonda de payout real na Deriv via proposal=1 para CALL e PUT (pré-validando contracts_for e adaptando t/s/m)
  const probePayoutForSymbols = useCallback(
    async (symbolsToProbe?: string[]): Promise<Record<string, ApexPayoutQuote>> => {
      if (!isConnected) return {};
      const targets = (symbolsToProbe && symbolsToProbe.length > 0 ? symbolsToProbe : selectedSymbols).slice(
        0,
        MAX_APEX_WATCHED_ASSETS
      );
      if (targets.length === 0) return {};

      setIsProbingPayout(true);
      const updates: Record<string, ApexPayoutQuote> = {};
      try {
        for (const sym of targets) {
          try {
            const rules = await fetchSymbolContractRules(sym);
            const symProfile = learningProfilesRef.current[sym];

            let resolved = resolveSymbolDurationWithProfile(
              configRef.current.durationTicks,
              symProfile,
              rules,
              autoRegulationEnabled
            );
            if (!resolved.eligible) continue;

            const probeStake = Math.max(1, Number(configRef.current.baseStake.toFixed(2)));

            const probeCurrency = accountBalance.currency || 'USD';

            for (let attempt = 0; attempt < 2; attempt++) {
              const callStartedAt = performance.now();
              const callResp = await getProposal({
                amount: probeStake,
                basis: 'stake',
                contract_type: 'CALL',
                currency: probeCurrency,
                duration: resolved.duration,
                duration_unit: resolved.durationUnit,
                underlying_symbol: sym,
              });
              const callRtt = performance.now() - callStartedAt;
              if (Number.isFinite(callRtt) && callRtt > 20 && callRtt < 8000) {
                wsRttMsRef.current =
                  wsRttMsRef.current === null
                    ? Math.round(callRtt)
                    : Math.round(wsRttMsRef.current * 0.65 + callRtt * 0.35);
              }

              if (callResp?.error?.message) {
                const updatedRules = recordDurationRejectionOnRules(
                  symbolContractRulesRef.current[sym] ?? rules,
                  sym,
                  resolved.duration,
                  callResp.error.message,
                  resolved.durationUnit
                );
                symbolContractRulesRef.current = {
                  ...symbolContractRulesRef.current,
                  [sym]: updatedRules,
                };
                setSymbolContractRules((prev) => ({ ...prev, [sym]: updatedRules }));
                resolved = resolveSymbolDurationWithProfile(
                  configRef.current.durationTicks,
                  symProfile,
                  updatedRules,
                  autoRegulationEnabled
                );
                if (!resolved.eligible) break;
                continue;
              }

              const callProp = callResp?.proposal;
              const askPrice = Number(callProp?.ask_price);
              const payoutAmount = Number(callProp?.payout);
              let callPayoutPct: number | null = null;
              if (Number.isFinite(askPrice) && askPrice > 0 && Number.isFinite(payoutAmount) && payoutAmount > askPrice) {
                const pct = Number((((payoutAmount - askPrice) / askPrice) * 100).toFixed(2));
                // Aceita payouts assimétricos reais da Deriv (ex.: Crash/Boom PUT ~14% ou CALL ~250%-900%)
                if (pct >= 3 && pct <= 2000) {
                  callPayoutPct = pct;
                }
              }

              // Sonda PUT com o mesmo horizonte resolvido para capturar assimetrias reais de payout (ex.: Crash/Boom)
              let putPayoutPct: number | null = null;
              try {
                const putStartedAt = performance.now();
                const putResp = await getProposal({
                  amount: probeStake,
                  basis: 'stake',
                  contract_type: 'PUT',
                  currency: probeCurrency,
                  duration: resolved.duration,
                  duration_unit: resolved.durationUnit,
                  underlying_symbol: sym,
                });
                const putRtt = performance.now() - putStartedAt;
                if (Number.isFinite(putRtt) && putRtt > 20 && putRtt < 8000) {
                  wsRttMsRef.current =
                    wsRttMsRef.current === null
                      ? Math.round(putRtt)
                      : Math.round(wsRttMsRef.current * 0.65 + putRtt * 0.35);
                }
                const putProp = putResp?.proposal;
                const putAsk = Number(putProp?.ask_price);
                const putPayoutAmt = Number(putProp?.payout);
                if (Number.isFinite(putAsk) && putAsk > 0 && Number.isFinite(putPayoutAmt) && putPayoutAmt > putAsk) {
                  const pct = Number((((putPayoutAmt - putAsk) / putAsk) * 100).toFixed(2));
                  if (pct >= 3 && pct <= 2000) {
                    putPayoutPct = pct;
                  }
                }
              } catch {
                // mantém fallback para CALL caso PUT falhe pontualmente
              }

              const resolvedCall = callPayoutPct ?? putPayoutPct;
              const resolvedPut = putPayoutPct ?? callPayoutPct;
              if (resolvedCall !== null && resolvedPut !== null) {
                const avgPayoutPct = Number(((resolvedCall + resolvedPut) / 2).toFixed(2));
                updates[sym] = {
                  symbol: sym,
                  payoutPct: avgPayoutPct,
                  callPayoutPct: resolvedCall,
                  putPayoutPct: resolvedPut,
                  askPrice: Number.isFinite(askPrice) && askPrice > 0 ? askPrice : probeStake,
                  payoutAmount:
                    Number.isFinite(payoutAmount) && payoutAmount > 0
                      ? payoutAmount
                      : Number((probeStake * (1 + avgPayoutPct / 100)).toFixed(2)),
                  fetchedAt: new Date().toISOString(),
                  source: 'DERIV_PROPOSAL',
                };
              }
              break;
            }
          } catch {
            // mantém payout configurado caso o ativo não aceite CALL/PUT no momento
          }
        }
        if (Object.keys(updates).length > 0) {
          payoutQuotesRef.current = { ...payoutQuotesRef.current, ...updates };
          setPayoutQuotesBySymbol((prev) => ({ ...prev, ...updates }));
        }
        return updates;
      } finally {
        setIsProbingPayout(false);
      }
    },
    [isConnected, selectedSymbols, getProposal, autoRegulationEnabled, fetchSymbolContractRules, accountBalance.currency]
  );

  // Dispara validação de regras + sonda automática quando conecta ou altera duração/watchlist
  useEffect(() => {
    if (!isConnected || selectedSymbols.length === 0) return;
    const timer = window.setTimeout(() => {
      void probePayoutForSymbols(selectedSymbols);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [isConnected, selectedSymbols.join(','), config.durationTicks, probePayoutForSymbols]);

  // Índice rápido de metadados de ativos
  const assetMetaMap = useMemo(() => {
    const map: Record<string, { label: string; marketIsOpen: boolean }> = {};
    for (const group of assetGroups) {
      for (const opt of group.options) {
        map[opt.value] = { label: opt.label, marketIsOpen: opt.marketIsOpen };
      }
    }
    return map;
  }, [assetGroups]);

  const effectiveBalance = useMemo(() => {
    if (mode === 'DEMO_LIVE') {
      return accountBalance.balance;
    }
    const base = accountBalance.balance && accountBalance.balance > 0 ? accountBalance.balance : 500;
    return Math.max(10, Number((base + sessionStats.sessionPnL).toFixed(2)));
  }, [mode, accountBalance.balance, sessionStats.sessionPnL]);

  const getAssetLossPauseRule = useCallback(
    (sym: string): AssetLossPauseRule => {
      const existing = lossPauseBySymbol[sym];
      if (existing) {
        return {
          enabled: Boolean(existing.enabled),
          maxConsecutiveLosses: Math.max(1, Math.min(10, Math.round(existing.maxConsecutiveLosses) || 3)),
        };
      }
      return {
        enabled: config.maxConsecutiveLosses > 0,
        maxConsecutiveLosses: Math.max(1, Math.min(10, Math.round(config.maxConsecutiveLosses) || 3)),
      };
    },
    [lossPauseBySymbol, config.maxConsecutiveLosses]
  );

  const executionMetricsBySymbol = useMemo(() => {
    const map: Record<string, ApexExecutionMetrics> = {};
    const accum: Record<
      string,
      {
        latSum: number;
        latCount: number;
        slipSum: number;
        slipCount: number;
        shdWins: number;
        shdTotal: number;
        demoWins: number;
        demoTotal: number;
        demoMirrorWins: number;
        demoMirrorTotal: number;
        lastDiff: string | null;
      }
    > = {};

    for (const entry of ledger) {
      if (!accum[entry.symbol]) {
        accum[entry.symbol] = {
          latSum: 0,
          latCount: 0,
          slipSum: 0,
          slipCount: 0,
          shdWins: 0,
          shdTotal: 0,
          demoWins: 0,
          demoTotal: 0,
          demoMirrorWins: 0,
          demoMirrorTotal: 0,
          lastDiff: null,
        };
      }
      const b = accum[entry.symbol];
      if (typeof entry.latencyMs === 'number' && Number.isFinite(entry.latencyMs)) {
        b.latSum += entry.latencyMs;
        b.latCount += 1;
      }
      if (typeof entry.slippageBps === 'number' && Number.isFinite(entry.slippageBps)) {
        b.slipSum += entry.slippageBps;
        b.slipCount += 1;
      }
      if (entry.status !== 'open' && entry.status !== 'draw') {
        if (entry.mode === 'SHADOW') {
          b.shdTotal += 1;
          if (entry.status === 'won') b.shdWins += 1;
        } else {
          b.demoTotal += 1;
          if (entry.status === 'won') b.demoWins += 1;
          // Espelho Shadow paralelo mantido em contador separado para não poluir nem duplicar amostra Shadow
          if (typeof entry.shadowMirrorWon === 'boolean') {
            b.demoMirrorTotal += 1;
            if (entry.shadowMirrorWon) b.demoMirrorWins += 1;
          }
        }
      }
      if (!b.lastDiff && entry.shadowComparisonNote) {
        b.lastDiff = entry.shadowComparisonNote;
      }
    }

    for (const sym of Object.keys(accum)) {
      const b = accum[sym];
      map[sym] = {
        symbol: sym,
        sampleCount: b.shdTotal + b.demoTotal,
        avgLatencyMs: b.latCount > 0 ? Number((b.latSum / b.latCount).toFixed(0)) : null,
        avgSlippageBps: b.slipCount > 0 ? Number((b.slipSum / b.slipCount).toFixed(2)) : null,
        shadowWins: b.shdWins,
        shadowTotal: b.shdTotal,
        demoWins: b.demoWins,
        demoTotal: b.demoTotal,
        demoMirrorWins: b.demoMirrorWins,
        demoMirrorTotal: b.demoMirrorTotal,
        lastShadowVsDemoDiff: b.lastDiff,
      };
    }
    return map;
  }, [ledger]);

  executionMetricsBySymbolRef.current = executionMetricsBySymbol;

  // Monta séries de ticks e calcula microestrutura + correlação + sinal por ativo
  const assetStates: ApexMonitoredAssetState[] = useMemo(() => {
    const seriesBySymbol: Record<string, TickData[]> = {};
    for (const sym of selectedSymbols) {
      const multiTicks = multiAssetTicks[sym] || [];
      let series: TickData[] = multiTicks;
      if (sym === activeSymbol && priceTicks.length > series.length) {
        series = priceTicks.slice(-200);
      } else if (series.length < 25 && sym === activeSymbol && botCandleData.length >= 30) {
        series = botCandleData.slice(-120).map((c) => ({ epoch: c.epoch, price: c.close }));
      }
      seriesBySymbol[sym] = series;
    }

    const openSymbols =
      mode === 'SHADOW'
        ? Object.keys(activeShadowPositions)
        : ledger.filter((e) => e.mode === 'DEMO_LIVE' && e.status === 'open').map((e) => e.symbol);

    return selectedSymbols.map((sym) => {
      const series = seriesBySymbol[sym] || [];
      const lossPauseRule = getAssetLossPauseRule(sym);
      const symStats = perSymbolStats[sym] ?? createEmptyPerSymbolStats();
      const symConsecutiveLosses = consecutiveLossesBySymbol[sym] ?? symStats.consecutiveLosses;
      const isPausedByLossStreak =
        lossPauseRule.enabled && symConsecutiveLosses >= lossPauseRule.maxConsecutiveLosses;

      const symProfile = learningProfilesBySymbol[sym];
      const isDriftPaused = symProfile?.status === 'DRIFT_PAUSED';
      const enabledStrategies = symProfile?.enabledStrategies ?? createDefaultStrategyToggle();
      const enabledDirections = symProfile?.enabledDirections ?? createDefaultDirectionToggle();
      const payoutQuote = payoutQuotesBySymbol[sym] ?? null;
      const effectivePayoutPct = payoutQuote?.payoutPct ?? config.payoutPct;
      const callPayoutPct = payoutQuote?.callPayoutPct ?? effectivePayoutPct;
      const putPayoutPct = payoutQuote?.putPayoutPct ?? effectivePayoutPct;
      const assetClass = classifyApexAssetClass(sym);
      const symRules = symbolContractRules[sym] ?? null;
      const resolvedDuration = resolveSymbolDurationWithProfile(
        config.durationTicks,
        symProfile,
        symRules,
        autoRegulationEnabled
      );
      const effectiveDurationTicks = resolvedDuration.duration;
      const effectiveDurationUnit = resolvedDuration.durationUnit;
      const effectiveDurationLabel = formatApexDuration(
        resolvedDuration.duration,
        resolvedDuration.durationUnit
      );
      const alloc = computePortfolioAllocationFactor(symProfile, portfolioAllocationEnabled);
      const blockedUtcSessions = symProfile?.blockedUtcSessions ?? [];

      const metrics: ApexExecutionMetrics = executionMetricsBySymbol[sym] ?? {
        symbol: sym,
        sampleCount: 0,
        avgLatencyMs: null,
        avgSlippageBps: null,
        shadowWins: 0,
        shadowTotal: 0,
        demoWins: 0,
        demoTotal: 0,
        demoMirrorWins: 0,
        demoMirrorTotal: 0,
        lastShadowVsDemoDiff: null,
      };
      const dragInfo = computeEmpiricalLatencyDragPct(
        config.latencyDragPct,
        metrics.avgLatencyMs,
        metrics.avgSlippageBps,
        metrics.demoTotal,
        empiricalSlippageFeedbackEnabled,
        wsRttMsRef.current,
        resolvedDuration.durationSecondsEstimate
      );

      const symConfig: ApexHftConfig = {
        ...config,
        durationTicks: effectiveDurationTicks,
        payoutPct: effectivePayoutPct,
        maxConsecutiveLosses: lossPauseRule.enabled ? lossPauseRule.maxConsecutiveLosses : 0,
      };
      // Isolamento estatístico por ativo: consecutiveWins e strategyStats são individuais!
      const symSession: ApexSessionStats = {
        ...sessionStats,
        consecutiveWins: symStats.consecutiveWins,
        consecutiveLosses: symConsecutiveLosses,
        strategyStats: symStats.strategyStats,
      };

      seriesBySymbolRef.current[sym] = series;
      // Alimenta buffer profundo de ticks (até 2.400 ticks/ativo) para validação OOS real do Meta-Auditor
      if (series.length > 0) {
        const prevDeep = deepTickHistoryBySymbolRef.current[sym] ?? [];
        const lastDeepEpoch = prevDeep.length > 0 ? prevDeep[prevDeep.length - 1].epoch : 0;
        const freshPoints = series.filter((pt) => pt.epoch > lastDeepEpoch);
        if (freshPoints.length > 0) {
          deepTickHistoryBySymbolRef.current[sym] = [...prevDeep, ...freshPoints].slice(-2400);
        } else if (prevDeep.length === 0) {
          deepTickHistoryBySymbolRef.current[sym] = series.slice(-2400);
        }
      }
      const symOffsets = autoRegulationEnabled ? symProfile?.offsets : undefined;
      const analysisSeries =
        effectiveDurationUnit !== 't'
          ? resampleSeriesForHorizon(series, resolvedDuration.durationSecondsEstimate)
          : series;
      const snap = analyzeMicrostructure(analysisSeries, 120);
      const currentUtcSession = getUtcSessionFromEpoch(snap.lastEpoch);
      const lastRefMs = lastTradeMsBySymbolRef.current[sym] ?? runningStartedAtMsRef.current;
      const idleSec = isRunning ? Math.max(0, Math.floor((Date.now() - lastRefMs) / 1000)) : 0;
      const idleTicks = isRunning ? idleTicksBySymbolRef.current[sym] ?? 0 : 0;
      const droughtRelaxation = computeDroughtRelaxation(
        idleSec,
        idleTicks,
        droughtRelaxationEnabled && isRunning
      );
      const effPayoutRate = Math.max(
        0.1,
        (effectivePayoutPct - dragInfo.effectiveLatencyDragPct) / 100
      );
      const symBeRate = 1 / (1 + effPayoutRate);
      const regimeShift = detectFastRegimeShift(
        sym,
        analysisSeries,
        symProfile?.recentAutopsies ?? [],
        symBeRate
      );
      const dec = evaluateApexSignal(snap, symConfig, symSession, effectiveBalance, symOffsets, {
        enabledStrategies,
        enabledDirections,
        empiricalPriorByStrategy: symProfile?.empiricalPriorByStrategy,
        payoutPctOverride: effectivePayoutPct,
        callPayoutPctOverride: callPayoutPct,
        putPayoutPctOverride: putPayoutPct,
        latencyDragPctOverride: dragInfo.effectiveLatencyDragPct,
        portfolioStakeMultiplier: alloc.allocationMultiplier,
        assetClass,
        blockedUtcSessions,
        sessionFilterEnabled,
        rolloverFilterEnabled: rolloverGuardEnabled,
        isOosValidated: symProfile?.status === 'OOS_VALIDATED',
        droughtRelaxFactor: droughtRelaxation.factor,
      });

      const openDemoEntry =
        ledger.find((e) => e.mode === 'DEMO_LIVE' && e.status === 'open' && e.symbol === sym) ?? null;

      // Correlação máxima contra posições abertas em outros símbolos
      let maxCorrelationWithOpen = 0;
      let correlatedWithSymbol: string | null = null;
      for (const other of openSymbols) {
        if (other === sym) continue;
        const otherSeries = seriesBySymbol[other] || multiAssetTicks[other] || [];
        const corr = Math.abs(computeReturnCorrelation(series, otherSeries, 60));
        if (corr > maxCorrelationWithOpen) {
          maxCorrelationWithOpen = corr;
          correlatedWithSymbol = other;
        }
      }

      const meta = assetMetaMap[sym];

      return {
        symbol: sym,
        label: meta?.label || sym,
        marketIsOpen: meta?.marketIsOpen ?? true,
        isArmed: armedSymbols.includes(sym),
        isFocused: sym === activeSymbol,
        tickCount: series.length,
        snapshot: snap,
        decision: dec,
        openShadowPosition: activeShadowPositions[sym] ?? null,
        openDemoEntry,
        sessionTrades: symStats.totalTrades,
        sessionWins: symStats.wins,
        sessionPnL: Number(symStats.pnl.toFixed(2)),
        lossPauseRule,
        consecutiveLosses: symConsecutiveLosses,
        consecutiveWins: symStats.consecutiveWins,
        isPausedByLossStreak,
        isDriftPaused,
        enabledStrategies,
        enabledDirections,
        payoutQuote,
        effectivePayoutPct,
        assetClass,
        effectiveDurationTicks,
        effectiveDurationUnit,
        effectiveDurationLabel,
        effectiveLatencyDragPct: dragInfo.effectiveLatencyDragPct,
        empiricalDragExtraPct: dragInfo.extraDragPct,
        empiricalDragActive: dragInfo.empiricalActive,
        isCalibrating: Boolean(calibratingSymbols[sym]),
        contractRules: symRules,
        portfolioScore: alloc.portfolioScore,
        allocationMultiplier: alloc.allocationMultiplier,
        allocationTierLabel: alloc.tierLabel,
        blockedUtcSessions,
        currentUtcSession,
        maxCorrelationWithOpen: Number(maxCorrelationWithOpen.toFixed(2)),
        correlatedWithSymbol,
        executionMetrics: metrics,
        vetoCounts: vetoFunnelBySymbol[sym] ?? {},
        droughtRelaxation,
        regimeShift,
      };
    });
  }, [
    selectedSymbols,
    multiAssetTicks,
    activeSymbol,
    priceTicks,
    botCandleData,
    mode,
    isRunning,
    droughtRelaxationEnabled,
    config,
    sessionStats,
    effectiveBalance,
    ledger,
    assetMetaMap,
    armedSymbols,
    activeShadowPositions,
    getAssetLossPauseRule,
    consecutiveLossesBySymbol,
    perSymbolStats,
    autoRegulationEnabled,
    learningProfilesBySymbol,
    payoutQuotesBySymbol,
    symbolContractRules,
    calibratingSymbols,
    executionMetricsBySymbol,
    empiricalSlippageFeedbackEnabled,
    vetoFunnelBySymbol,
    portfolioAllocationEnabled,
    sessionFilterEnabled,
    rolloverGuardEnabled,
  ]);

  const focusedAssetState = useMemo(() => {
    const inRadar = assetStates.find((a) => a.symbol === activeSymbol);
    if (inRadar) return inRadar;

    const sym = activeSymbol || '1HZ10V';
    const lossPauseRule = getAssetLossPauseRule(sym);
    const symStats = perSymbolStats[sym] ?? createEmptyPerSymbolStats();
    const symConsecutiveLosses = consecutiveLossesBySymbol[sym] ?? symStats.consecutiveLosses;
    const isPausedByLossStreak =
      lossPauseRule.enabled && symConsecutiveLosses >= lossPauseRule.maxConsecutiveLosses;
    const symProfile = learningProfilesBySymbol[sym];
    const isDriftPaused = symProfile?.status === 'DRIFT_PAUSED';
    const enabledStrategies = symProfile?.enabledStrategies ?? createDefaultStrategyToggle();
    const enabledDirections = symProfile?.enabledDirections ?? createDefaultDirectionToggle();
    const payoutQuote = payoutQuotesBySymbol[sym] ?? null;
    const effectivePayoutPct = payoutQuote?.payoutPct ?? config.payoutPct;
    const callPayoutPct = payoutQuote?.callPayoutPct ?? effectivePayoutPct;
    const putPayoutPct = payoutQuote?.putPayoutPct ?? effectivePayoutPct;
    const assetClass = classifyApexAssetClass(sym);
    const symRules = symbolContractRules[sym] ?? null;
    const resolvedDuration = resolveSymbolDurationWithProfile(
      config.durationTicks,
      symProfile,
      symRules,
      autoRegulationEnabled
    );
    const effectiveDurationTicks = resolvedDuration.duration;
    const effectiveDurationUnit = resolvedDuration.durationUnit;
    const effectiveDurationLabel = formatApexDuration(
      resolvedDuration.duration,
      resolvedDuration.durationUnit
    );
    const alloc = computePortfolioAllocationFactor(symProfile, portfolioAllocationEnabled);
    const blockedUtcSessions = symProfile?.blockedUtcSessions ?? [];

    const metrics: ApexExecutionMetrics = executionMetricsBySymbol[sym] ?? {
      symbol: sym,
      sampleCount: 0,
      avgLatencyMs: null,
      avgSlippageBps: null,
      shadowWins: 0,
      shadowTotal: 0,
      demoWins: 0,
      demoTotal: 0,
      demoMirrorWins: 0,
      demoMirrorTotal: 0,
      lastShadowVsDemoDiff: null,
    };
    const dragInfo = computeEmpiricalLatencyDragPct(
      config.latencyDragPct,
      metrics.avgLatencyMs,
      metrics.avgSlippageBps,
      metrics.demoTotal,
      empiricalSlippageFeedbackEnabled,
      wsRttMsRef.current,
      resolvedDuration.durationSecondsEstimate
    );

    const symConfig: ApexHftConfig = {
      ...config,
      durationTicks: effectiveDurationTicks,
      payoutPct: effectivePayoutPct,
      maxConsecutiveLosses: lossPauseRule.enabled ? lossPauseRule.maxConsecutiveLosses : 0,
    };
    const symSession: ApexSessionStats = {
      ...sessionStats,
      consecutiveWins: symStats.consecutiveWins,
      consecutiveLosses: symConsecutiveLosses,
      strategyStats: symStats.strategyStats,
    };

    const fallbackSeries: TickData[] =
      priceTicks.length >= 25
        ? priceTicks.slice(-160)
        : botCandleData.length >= 30
          ? botCandleData.slice(-120).map((c) => ({ epoch: c.epoch, price: c.close }))
          : priceTicks;
    const symOffsets = autoRegulationEnabled ? symProfile?.offsets : undefined;
    const analysisSeries =
      effectiveDurationUnit !== 't'
        ? resampleSeriesForHorizon(fallbackSeries, resolvedDuration.durationSecondsEstimate)
        : fallbackSeries;
    const snap = analyzeMicrostructure(analysisSeries, 120);
    const currentUtcSession = getUtcSessionFromEpoch(snap.lastEpoch);
    const droughtRelaxation = computeDroughtRelaxation(0, 0, droughtRelaxationEnabled && isRunning);
    const effPayoutRate = Math.max(
      0.1,
      (effectivePayoutPct - dragInfo.effectiveLatencyDragPct) / 100
    );
    const regimeShift = detectFastRegimeShift(
      sym,
      analysisSeries,
      symProfile?.recentAutopsies ?? [],
      1 / (1 + effPayoutRate)
    );
    const dec = evaluateApexSignal(snap, symConfig, symSession, effectiveBalance, symOffsets, {
      enabledStrategies,
      enabledDirections,
      empiricalPriorByStrategy: symProfile?.empiricalPriorByStrategy,
      payoutPctOverride: effectivePayoutPct,
      callPayoutPctOverride: callPayoutPct,
      putPayoutPctOverride: putPayoutPct,
      latencyDragPctOverride: dragInfo.effectiveLatencyDragPct,
      portfolioStakeMultiplier: alloc.allocationMultiplier,
      assetClass,
      blockedUtcSessions,
      sessionFilterEnabled,
      rolloverFilterEnabled: rolloverGuardEnabled,
      isOosValidated: symProfile?.status === 'OOS_VALIDATED',
      droughtRelaxFactor: droughtRelaxation.factor,
    });
    const meta = activeSymbol ? assetMetaMap[activeSymbol] : undefined;

    return {
      symbol: sym,
      label: meta?.label || sym,
      marketIsOpen: meta?.marketIsOpen ?? true,
      isArmed: activeSymbol ? armedSymbols.includes(activeSymbol) : false,
      isFocused: true,
      tickCount: fallbackSeries.length,
      snapshot: snap,
      decision: dec,
      openShadowPosition: activeSymbol ? activeShadowPositions[activeSymbol] ?? null : null,
      openDemoEntry: activeSymbol
        ? ledger.find((e) => e.mode === 'DEMO_LIVE' && e.status === 'open' && e.symbol === activeSymbol) ?? null
        : null,
      sessionTrades: symStats.totalTrades,
      sessionWins: symStats.wins,
      sessionPnL: Number(symStats.pnl.toFixed(2)),
      lossPauseRule,
      consecutiveLosses: symConsecutiveLosses,
      consecutiveWins: symStats.consecutiveWins,
      isPausedByLossStreak,
      isDriftPaused,
      enabledStrategies,
      enabledDirections,
      payoutQuote,
      effectivePayoutPct,
      assetClass,
      effectiveDurationTicks,
      effectiveDurationUnit,
      effectiveDurationLabel,
      effectiveLatencyDragPct: dragInfo.effectiveLatencyDragPct,
      empiricalDragExtraPct: dragInfo.extraDragPct,
      empiricalDragActive: dragInfo.empiricalActive,
      isCalibrating: Boolean(calibratingSymbols[sym]),
      contractRules: symRules,
      portfolioScore: alloc.portfolioScore,
      allocationMultiplier: alloc.allocationMultiplier,
      allocationTierLabel: alloc.tierLabel,
      blockedUtcSessions,
      currentUtcSession,
      maxCorrelationWithOpen: 0,
      correlatedWithSymbol: null,
      executionMetrics: metrics,
      vetoCounts: vetoFunnelBySymbol[sym] ?? {},
      droughtRelaxation,
      regimeShift,
    };
  }, [
    assetStates,
    activeSymbol,
    priceTicks,
    botCandleData,
    config,
    sessionStats,
    effectiveBalance,
    assetMetaMap,
    armedSymbols,
    activeShadowPositions,
    ledger,
    getAssetLossPauseRule,
    consecutiveLossesBySymbol,
    perSymbolStats,
    autoRegulationEnabled,
    learningProfilesBySymbol,
    payoutQuotesBySymbol,
    symbolContractRules,
    calibratingSymbols,
    executionMetricsBySymbol,
    empiricalSlippageFeedbackEnabled,
    vetoFunnelBySymbol,
    portfolioAllocationEnabled,
    sessionFilterEnabled,
    rolloverGuardEnabled,
  ]);

  const pausedByLossSymbols = useMemo(
    () => assetStates.filter((a) => a.isPausedByLossStreak).map((a) => a.symbol),
    [assetStates]
  );

  const totalVetoCounts = useMemo(() => {
    const agg: Partial<Record<ApexVetoCode, number>> = {};
    for (const symMap of Object.values(vetoFunnelBySymbol)) {
      for (const [code, cnt] of Object.entries(symMap)) {
        const k = code as ApexVetoCode;
        agg[k] = (agg[k] ?? 0) + (cnt ?? 0);
      }
    }
    return agg;
  }, [vetoFunnelBySymbol]);

  const snapshot = focusedAssetState.snapshot;
  const decision = focusedAssetState.decision;

  const totalOpenPositionsCount = useMemo(() => {
    if (mode === 'SHADOW') {
      return Object.keys(activeShadowPositions).length;
    }
    return ledger.filter((l) => l.mode === 'DEMO_LIVE' && l.status === 'open').length;
  }, [mode, activeShadowPositions, ledger]);

  const dataSourceLabel = useMemo(() => {
    const warmed = assetStates.filter((a) => a.tickCount >= 30).length;
    const probed = assetStates.filter((a) => Boolean(a.payoutQuote)).length;
    return `${selectedSymbols.length} ativos (${warmed} prontos · ${probed} payout real) · ${totalOpenPositionsCount}/${maxConcurrentPositions} posições`;
  }, [assetStates, selectedSymbols.length, totalOpenPositionsCount, maxConcurrentPositions]);

  // Gestão da Watchlist (com enfileiramento automático para autocalibragem)
  const enqueueAutoCalibration = useCallback((symbols: string[], force = false) => {
    for (const rawSym of symbols) {
      const sym = rawSym.trim();
      if (!sym) continue;
      if (force) {
        autoCalibratedOnceSetRef.current.delete(sym);
      }
      if (!pendingCalibrationQueueRef.current.includes(sym)) {
        pendingCalibrationQueueRef.current.push(sym);
      }
    }
  }, []);

  const addMonitoredSymbol = useCallback(
    (symbol: string) => {
      const clean = symbol.trim();
      if (!clean) return;
      const current = selectedSymbolsRef.current;
      if (current.includes(clean)) {
        if (!learningProfilesRef.current[clean]?.lastStudy) {
          enqueueAutoCalibration([clean], true);
        }
        return;
      }
      if (current.length >= MAX_APEX_WATCHED_ASSETS) {
        setLastGuardBlock(
          `Limite máximo de ${MAX_APEX_WATCHED_ASSETS} ativos simultâneos atingido no radar.`
        );
        return;
      }
      const next = [...current, clean];
      selectedSymbolsRef.current = next;
      setSelectedSymbolsState(next);
      setArmedSymbols((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
      enqueueAutoCalibration([clean], true);
    },
    [enqueueAutoCalibration]
  );

  const removeMonitoredSymbol = useCallback(
    (symbol: string) => {
      setSelectedSymbolsState((prev) => {
        if (prev.length <= 1) {
          setLastGuardBlock('Mantenha pelo menos 1 ativo monitorado no radar do Apex HFT Desk.');
          return prev;
        }
        const next = prev.filter((s) => s !== symbol);
        if (activeSymbol === symbol && next[0]) {
          setActiveSymbol(next[0]);
        }
        return next;
      });
      setArmedSymbols((prev) => prev.filter((s) => s !== symbol));
      if (openShadowPositionsRef.current[symbol]) {
        const nextMap = { ...openShadowPositionsRef.current };
        delete nextMap[symbol];
        openShadowPositionsRef.current = nextMap;
        setActiveShadowPositions(nextMap);
      }
    },
    [activeSymbol, setActiveSymbol]
  );

  const toggleSymbolArmed = useCallback((symbol: string) => {
    setArmedSymbols((prev) =>
      prev.includes(symbol) ? prev.filter((s) => s !== symbol) : [...prev, symbol]
    );
  }, []);

  const applyWatchlistPreset = useCallback(
    (presetSymbols: string[]) => {
      const clean = Array.from(new Set(presetSymbols)).slice(0, MAX_APEX_WATCHED_ASSETS);
      if (clean.length === 0) return;
      setSelectedSymbolsState(clean);
      setArmedSymbols(clean);
      setActiveSymbol(clean[0]);
      setLastGuardBlock(null);
      enqueueAutoCalibration(clean, false);
    },
    [setActiveSymbol, enqueueAutoCalibration]
  );

  const setMaxConcurrentPositions = useCallback((count: number) => {
    const clamped = Math.max(1, Math.min(8, Math.round(count) || 1));
    setMaxConcurrentPositionsState(clamped);
  }, []);

  const focusSymbol = useCallback(
    (symbol: string) => {
      setActiveSymbol(symbol);
    },
    [setActiveSymbol]
  );

  const setAssetLossPauseRule = useCallback(
    (symbol: string, patch: Partial<AssetLossPauseRule>) => {
      setLossPauseBySymbol((prev) => {
        const current = prev[symbol] ?? {
          enabled: config.maxConsecutiveLosses > 0,
          maxConsecutiveLosses: Math.max(1, Math.min(10, Math.round(config.maxConsecutiveLosses) || 3)),
        };
        const nextLimit =
          patch.maxConsecutiveLosses !== undefined
            ? Math.max(1, Math.min(10, Math.round(patch.maxConsecutiveLosses) || 1))
            : current.maxConsecutiveLosses;
        return {
          ...prev,
          [symbol]: {
            enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
            maxConsecutiveLosses: nextLimit,
          },
        };
      });
    },
    [config.maxConsecutiveLosses]
  );

  const applyLossPauseToAll = useCallback(
    (patch: Partial<AssetLossPauseRule>) => {
      setLossPauseBySymbol((prev) => {
        const next = { ...prev };
        for (const sym of selectedSymbols) {
          const current = next[sym] ?? {
            enabled: config.maxConsecutiveLosses > 0,
            maxConsecutiveLosses: Math.max(1, Math.min(10, Math.round(config.maxConsecutiveLosses) || 3)),
          };
          next[sym] = {
            enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
            maxConsecutiveLosses:
              patch.maxConsecutiveLosses !== undefined
                ? Math.max(1, Math.min(10, Math.round(patch.maxConsecutiveLosses) || 1))
                : current.maxConsecutiveLosses,
          };
        }
        return next;
      });
      if (patch.maxConsecutiveLosses !== undefined) {
        const clamped = Math.max(1, Math.min(10, Math.round(patch.maxConsecutiveLosses) || 3));
        setConfig((prev) => ({ ...prev, maxConsecutiveLosses: clamped }));
      }
    },
    [selectedSymbols, config.maxConsecutiveLosses]
  );

  const resumeAssetFromLossPause = useCallback((symbol: string) => {
    setConsecutiveLossesBySymbol((prev) => ({ ...prev, [symbol]: 0 }));
    setPerSymbolStats((prev) => {
      const existing = prev[symbol];
      if (!existing) return prev;
      return { ...prev, [symbol]: { ...existing, consecutiveLosses: 0 } };
    });
    setLastGuardBlock(null);
    setStatusMessage(`Pausa por prejuízo sequencial removida em ${symbol}. Ativo liberado para operar.`);
  }, []);

  const resumeAllFromLossPause = useCallback(() => {
    setConsecutiveLossesBySymbol({});
    setPerSymbolStats((prev) => {
      const next = { ...prev };
      for (const sym of Object.keys(next)) {
        next[sym] = { ...next[sym], consecutiveLosses: 0 };
      }
      return next;
    });
    setLastGuardBlock(null);
    setStatusMessage('Todas as pausas por prejuízo sequencial foram liberadas.');
  }, []);

  // Ativa/desativa Impulso ou Snapback independentemente por ativo
  const setAssetStrategyEnabled = useCallback(
    (symbol: string, strategy: keyof ApexStrategyToggle, enabled: boolean) => {
      setLearningProfilesBySymbol((prev) => {
        const existing = normalizeLearningProfile(symbol, prev[symbol]);
        return {
          ...prev,
          [symbol]: {
            ...existing,
            enabledStrategies: {
              ...existing.enabledStrategies,
              [strategy]: enabled,
            },
            updatedAt: new Date().toISOString(),
          },
        };
      });
      const label = strategy === 'IMPULSE_CONTINUATION' ? 'Impulso' : 'Snapback';
      setStatusMessage(`${label} ${enabled ? 'ativado' : 'desativado'} exclusivamente em ${symbol}.`);
    },
    []
  );

  // Ativa/desativa direção CALL ou PUT independentemente por ativo
  const setAssetDirectionEnabled = useCallback(
    (symbol: string, direction: keyof ApexDirectionToggle, enabled: boolean) => {
      setLearningProfilesBySymbol((prev) => {
        const existing = normalizeLearningProfile(symbol, prev[symbol]);
        return {
          ...prev,
          [symbol]: {
            ...existing,
            enabledDirections: {
              ...(existing.enabledDirections ?? createDefaultDirectionToggle()),
              [direction]: enabled,
            },
            updatedAt: new Date().toISOString(),
          },
        };
      });
      setStatusMessage(`Direção ${direction} ${enabled ? 'ativada' : 'bloqueada'} exclusivamente em ${symbol}.`);
    },
    []
  );

  // Libera manualmente um ativo pausado por drift estatístico (mantendo Baseline seguro)
  const resumeAssetFromDrift = useCallback((symbol: string) => {
    setLearningProfilesBySymbol((prev) => {
      const existing = normalizeLearningProfile(symbol, prev[symbol]);
      return {
        ...prev,
        [symbol]: {
          ...existing,
          status: 'BASELINE',
          offsets: createEmptyAdaptiveOffsets(),
          driftAssessment: null,
          updatedAt: new Date().toISOString(),
        },
      };
    });
    setConsecutiveLossesBySymbol((prev) => ({ ...prev, [symbol]: 0 }));
    setLastGuardBlock(null);
    setStatusMessage(`Pausa por Drift liberada em ${symbol} — retomando em Baseline seguro.`);
  }, []);

  // Troca segura de modo: DEMO_LIVE exige estritamente accountType === 'demo'
  const setMode = useCallback(
    (nextMode: ApexExecutionMode) => {
      if (nextMode === 'DEMO_LIVE' && accountType !== 'demo') {
        setLastGuardBlock(
          'Bloqueio de segurança: o Apex HFT Desk só permite execução automática em Conta Demo. Troque para Demo ou use Shadow Paper.'
        );
        return;
      }
      setIsRunning(false);
      openShadowPositionsRef.current = {};
      setActiveShadowPositions({});
      setLastGuardBlock(null);
      setModeState(nextMode);
      setStatusMessage(
        nextMode === 'SHADOW'
          ? 'Modo Shadow Multi-Ativo ativo — zero risco financeiro.'
          : 'Modo Demo Live Multi-Ativo armado — ordens enviadas apenas na Conta Demo.'
      );
    },
    [accountType]
  );

  useEffect(() => {
    if (mode === 'DEMO_LIVE' && accountType !== 'demo') {
      setIsRunning(false);
      setModeState('SHADOW');
      setLastGuardBlock(
        'Conta Real detectada: o motor retornou automaticamente para Shadow Paper para proteger seu capital.'
      );
      setStatusMessage('Pausado automaticamente por proteção de conta Real.');
    }
  }, [mode, accountType]);

  // Helper compartilhado para liquidação de ordens DEMO_LIVE (operationsLog ou reconciliação real via proposal_open_contract)
  const settleDemoOrder = useCallback(
    (
      entry: ApexLedgerEntry,
      payload: {
        won: boolean;
        rawPnL?: number;
        entryPrice?: number;
        exitPrice?: number;
        reconciled?: boolean;
      }
    ) => {
      if (settledDemoLedgerIdsRef.current.has(entry.id)) return;
      settledDemoLedgerIdsRef.current.add(entry.id);

      const { won, exitPrice, reconciled } = payload;
      const finalEntryPrice =
        payload.entryPrice !== undefined && Number.isFinite(payload.entryPrice) && payload.entryPrice > 0
          ? payload.entryPrice
          : entry.entryPrice;
      const sign = entry.direction === 'CALL' ? 1 : -1;
      const finalSlippageBps =
        entry.signalSpot && entry.signalSpot > 0 && finalEntryPrice > 0
          ? Number((((finalEntryPrice - entry.signalSpot) / entry.signalSpot) * 10000 * sign).toFixed(2))
          : entry.slippageBps;

      const usedPayoutPct = entry.payoutPctUsed ?? configRef.current.payoutPct;
      const fallbackPnL = won ? entry.stake * (usedPayoutPct / 100) : -entry.stake;
      const resolvedRawPnL =
        payload.rawPnL !== undefined && Number.isFinite(payload.rawPnL) ? payload.rawPnL : fallbackPnL;
      const pnl = Number(resolvedRawPnL.toFixed(2));

      // MFE / MAE tick-a-tick acumulado durante a vida do contrato Demo (usando entry_spot real da corretora)
      const excursionTracker = openDemoExcursionsRef.current[entry.id];
      let finalMfeBps = entry.mfeBps;
      let finalMaeBps = entry.maeBps;
      if (excursionTracker) {
        const finalPath =
          exitPrice !== undefined
            ? [...excursionTracker.pathPrices, exitPrice]
            : excursionTracker.pathPrices;
        if (finalPath.length > 0) {
          const calc = computePathExcursionsBps(
            finalEntryPrice > 0 ? finalEntryPrice : excursionTracker.entryPrice,
            excursionTracker.direction,
            finalPath
          );
          finalMfeBps = calc.mfeBps;
          finalMaeBps = calc.maeBps;
        }
        delete openDemoExcursionsRef.current[entry.id];
      } else if (exitPrice !== undefined && finalEntryPrice > 0) {
        const calc = computePathExcursionsBps(finalEntryPrice, entry.direction, [exitPrice]);
        finalMfeBps = calc.mfeBps;
        finalMaeBps = calc.maeBps;
      }

      // Espelho Shadow paralelo (compara execução teórica vs real em resultado e dólar)
      const pendingMirror = openDemoShadowMirrorsRef.current[entry.id];
      let mirrorExitPrice = entry.shadowMirrorExitPrice;
      let mirrorWon = entry.shadowMirrorWon;
      let mirrorPnL = entry.shadowMirrorPnL;
      let mirrorGapTicks = entry.wsGapCompensatedTicks;

      if (pendingMirror) {
        const refExit = exitPrice ?? pendingMirror.signalSpot;
        const mirrorDrag = pendingMirror.effectiveLatencyDragPct ?? configRef.current.latencyDragPct;
        const effRate = Math.max(0.1, (pendingMirror.payoutPctUsed - mirrorDrag) / 100);
        const draw = refExit === pendingMirror.signalSpot;
        const mWon =
          pendingMirror.direction === 'CALL'
            ? refExit > pendingMirror.signalSpot
            : refExit < pendingMirror.signalSpot;
        mirrorExitPrice = refExit;
        mirrorWon = mWon;
        mirrorPnL = draw
          ? 0
          : mWon
            ? Number((pendingMirror.stake * effRate).toFixed(2))
            : Number((-pendingMirror.stake).toFixed(2));
        mirrorGapTicks = pendingMirror.wsGapCompensatedTicks || mirrorGapTicks;
        delete openDemoShadowMirrorsRef.current[entry.id];
      } else if (mirrorWon === undefined && entry.signalSpot !== undefined && exitPrice !== undefined) {
        const effRate = Math.max(
          0.1,
          (usedPayoutPct - configRef.current.latencyDragPct) / 100
        );
        const draw = exitPrice === entry.signalSpot;
        const mWon =
          entry.direction === 'CALL' ? exitPrice > entry.signalSpot : exitPrice < entry.signalSpot;
        mirrorExitPrice = exitPrice;
        mirrorWon = mWon;
        mirrorPnL = draw
          ? 0
          : mWon
            ? Number((entry.stake * effRate).toFixed(2))
            : Number((-entry.stake).toFixed(2));
      }

      let shadowComparisonNote: string | undefined = undefined;
      if (mirrorWon !== undefined && mirrorPnL !== undefined) {
        const fmtS = (v: number) => `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(2)}`;
        const diff = Number((pnl - mirrorPnL).toFixed(2));
        if (mirrorWon !== won) {
          shadowComparisonNote = `Divergência Shadow×Demo: Shadow ${mirrorWon ? 'WIN' : 'LOSS'} (${fmtS(mirrorPnL)}) vs Demo ${won ? 'WIN' : 'LOSS'} (${fmtS(pnl)})`;
        } else if (Math.abs(diff) >= 0.01) {
          shadowComparisonNote = `Shadow ${fmtS(mirrorPnL)} vs Demo ${fmtS(pnl)} (Δ ${fmtS(diff)})`;
        }
      }
      if (reconciled) {
        shadowComparisonNote = shadowComparisonNote
          ? `${shadowComparisonNote} · Reconciliado via Deriv`
          : 'Reconciliado via Deriv (proposal_open_contract)';
      }

      setLedger((prev) =>
        prev.map((item) =>
          item.id === entry.id
            ? {
                ...item,
                entryPrice: finalEntryPrice,
                slippageBps: finalSlippageBps,
                status: won ? 'won' : 'lost',
                pnl,
                exitPrice,
                ticksElapsed: item.targetTicks,
                mfeBps: finalMfeBps,
                maeBps: finalMaeBps,
                shadowMirrorExitPrice: mirrorExitPrice,
                shadowMirrorWon: mirrorWon,
                shadowMirrorPnL: mirrorPnL,
                wsGapCompensatedTicks: mirrorGapTicks,
                shadowComparisonNote,
              }
            : item
        )
      );

      // Atualiza estatística global e calcula novo HWM floor progressivo (arma a partir de 2.5x baseStake)
      const prevGlobal = sessionStatsRef.current;
      const nextGlobalPnL = Number((prevGlobal.sessionPnL + pnl).toFixed(2));
      const nextGlobalPeak = Math.max(prevGlobal.peakPnL, nextGlobalPnL);
      const nextGlobalConsecLosses = won ? 0 : prevGlobal.consecutiveLosses + 1;
      const nextHwmFloor = computeHwmFloor(
        nextGlobalPeak,
        configRef.current.dailyProfitTarget,
        configRef.current.hwmLockEnabled,
        configRef.current.baseStake
      );

      // Circuit-Breaker Global (Rodada 6): 4 perdas consecutivas na mesa inteira disparam cooldown de 3 min + recalibração
      if (!won && nextGlobalConsecLosses >= 4 && nextGlobalConsecLosses % 4 === 0) {
        globalCooldownUntilMsRef.current = Date.now() + 3 * 60_000;
        if (!pendingCalibrationQueueRef.current.includes(entry.symbol)) {
          pendingCalibrationQueueRef.current.push(entry.symbol);
        }
        setLastGuardBlock(
          `Circuit-breaker global: ${nextGlobalConsecLosses} perdas consecutivas na mesa. Cooldown de 3 min + recalibração em ${entry.symbol}.`
        );
        setStatusMessage(
          `Cooldown global ativado (3 min) após ${nextGlobalConsecLosses} perdas seguidas — recalibrando antes de retomar.`
        );
      }

      setSessionStats((prev) => {
        const nextPnL = Number((prev.sessionPnL + pnl).toFixed(2));
        const nextPeak = Math.max(prev.peakPnL, nextPnL);
        const strat = prev.strategyStats[entry.strategy];
        return {
          totalTrades: prev.totalTrades + 1,
          wins: prev.wins + (won ? 1 : 0),
          losses: prev.losses + (won ? 0 : 1),
          sessionPnL: nextPnL,
          peakPnL: nextPeak,
          consecutiveWins: won ? prev.consecutiveWins + 1 : 0,
          consecutiveLosses: won ? 0 : prev.consecutiveLosses + 1,
          strategyStats: {
            ...prev.strategyStats,
            [entry.strategy]: {
              wins: strat.wins + (won ? 1 : 0),
              total: strat.total + 1,
              pnl: Number((strat.pnl + pnl).toFixed(2)),
            },
          },
        };
      });

      setPerSymbolStats((prev) => {
        const existing = prev[entry.symbol] ?? createEmptyPerSymbolStats();
        const strat = existing.strategyStats[entry.strategy];
        return {
          ...prev,
          [entry.symbol]: {
            totalTrades: existing.totalTrades + 1,
            wins: existing.wins + (won ? 1 : 0),
            losses: existing.losses + (won ? 0 : 1),
            pnl: Number((existing.pnl + pnl).toFixed(2)),
            consecutiveWins: won ? existing.consecutiveWins + 1 : 0,
            consecutiveLosses: won ? 0 : existing.consecutiveLosses + 1,
            strategyStats: {
              ...existing.strategyStats,
              [entry.strategy]: {
                wins: strat.wins + (won ? 1 : 0),
                total: strat.total + 1,
                pnl: Number((strat.pnl + pnl).toFixed(2)),
              },
            },
          },
        };
      });

      setConsecutiveLossesBySymbol((prev) => {
        const nextCount = won ? 0 : (prev[entry.symbol] ?? 0) + 1;
        const rule = getAssetLossPauseRule(entry.symbol);
        if (!won && rule.enabled && nextCount >= rule.maxConsecutiveLosses) {
          setStatusMessage(
            `Pausa por prejuízo sequencial acionada em ${entry.symbol} (${nextCount}/${rule.maxConsecutiveLosses} perdas). Demais ativos seguem ativos.`
          );
        }
        return { ...prev, [entry.symbol]: nextCount };
      });

      setEquityHistory((prev) => {
        const lastEq = prev[prev.length - 1]?.equity ?? 0;
        const nextEq = Number((lastEq + pnl).toFixed(2));
        return [
          ...prev,
          {
            step: prev.length,
            time: new Date().toLocaleTimeString('pt-BR', { hour12: false }),
            equity: nextEq,
            hwmFloor: nextHwmFloor,
          },
        ];
      });

      if (entry.fingerprint) {
        const beRate =
          1 / (1 + Math.max(0.1, (usedPayoutPct - configRef.current.latencyDragPct) / 100));
        const autopsy = runTradeAutopsy({
          id: `aut_${entry.id}`,
          timestamp: new Date().toISOString(),
          source: 'LIVE',
          symbol: entry.symbol,
          entryPrice: finalEntryPrice,
          exitPrice: exitPrice ?? finalEntryPrice,
          pnl,
          outcome: won ? 'WON' : 'LOST',
          fingerprint: entry.fingerprint,
          mfeBps: finalMfeBps,
          maeBps: finalMaeBps,
          slippageBps: finalSlippageBps,
          shadowMirrorWon: mirrorWon,
        });
        setLearningProfilesBySymbol((prev) => {
          const base = normalizeLearningProfile(entry.symbol, prev[entry.symbol]);
          const updated = applyAutopsyToProfile(base, autopsy, 0.8, beRate);
          return {
            ...prev,
            [entry.symbol]: autoRegulationEnabled
              ? updated
              : {
                  ...updated,
                  offsets: base.offsets,
                  status: base.status,
                },
          };
        });
      }
    },
    [getAssetLossPauseRule, autoRegulationEnabled]
  );

  // Liquidação de ordens DEMO_LIVE vindas do operationsLog
  useEffect(() => {
    if (ledger.length === 0) return;
    const openDemoEntries = ledger.filter(
      (entry) => entry.mode === 'DEMO_LIVE' && entry.status === 'open' && entry.contractId
    );
    if (openDemoEntries.length === 0) return;

    for (const entry of openDemoEntries) {
      const matched = operationsLog.find(
        (op) => op.id === entry.contractId && (op.status === 'won' || op.status === 'lost')
      );
      if (!matched) continue;

      const parsedResult =
        matched.result !== undefined && matched.result !== null ? Number(matched.result) : NaN;
      const parsedEntry =
        matched.entryPrice !== undefined && matched.entryPrice !== null ? Number(matched.entryPrice) : NaN;
      const parsedExit =
        matched.exitPrice !== undefined && matched.exitPrice !== null ? Number(matched.exitPrice) : NaN;

      settleDemoOrder(entry, {
        won: matched.status === 'won',
        rawPnL: Number.isFinite(parsedResult) ? parsedResult : undefined,
        entryPrice: Number.isFinite(parsedEntry) && parsedEntry > 0 ? parsedEntry : undefined,
        exitPrice: Number.isFinite(parsedExit) ? parsedExit : undefined,
      });
    }
  }, [operationsLog, ledger, settleDemoOrder]);

  // Reconciliação real de contratos DEMO_LIVE abertos via proposal_open_contract (após reload/reconexão)
  useEffect(() => {
    if (!isConnected) return;
    const now = Date.now();
    const candidates = ledger.filter(
      (e) =>
        e.mode === 'DEMO_LIVE' &&
        e.status === 'open' &&
        typeof e.contractId === 'number' &&
        now - new Date(e.timestamp).getTime() > 12_000 &&
        !operationsLog.some(
          (op) => op.id === e.contractId && (op.status === 'won' || op.status === 'lost')
        ) &&
        !reconcilingContractIdsRef.current.has(e.contractId)
    );
    if (candidates.length === 0) return;

    let cancelled = false;
    void (async () => {
      for (const entry of candidates) {
        if (cancelled || !entry.contractId) break;
        const cid = entry.contractId;
        reconcilingContractIdsRef.current.add(cid);
        try {
          const snap = await getContractSnapshot(cid);
          if (cancelled) break;

          if (snap && snap.isSold && (snap.status === 'won' || snap.status === 'lost')) {
            const snapProfit =
              typeof snap.profit === 'number' && Number.isFinite(snap.profit)
                ? snap.profit
                : undefined;
            settleDemoOrder(entry, {
              won: snap.status === 'won',
              rawPnL: snapProfit,
              entryPrice: snap.entrySpot ?? undefined,
              exitPrice: snap.exitSpot ?? undefined,
              reconciled: true,
            });
            const pnlLabel =
              snapProfit !== undefined
                ? ` (${snapProfit >= 0 ? '+' : '-'}$${Math.abs(snapProfit).toFixed(2)})`
                : '';
            setStatusMessage(
              `Contrato #${cid} (${entry.symbol}) reconciliado via Deriv: ${snap.status === 'won' ? 'WIN' : 'LOSS'}${pnlLabel}.`
            );
          } else if (!snap && now - new Date(entry.timestamp).getTime() > 15 * 60 * 1000) {
            setLedger((prev) =>
              prev.map((item) =>
                item.id === entry.id && item.status === 'open'
                  ? {
                      ...item,
                      status: 'draw',
                      shadowComparisonNote: 'Contrato indisponível na reconciliação Deriv (>15m).',
                    }
                  : item
              )
            );
            delete openDemoExcursionsRef.current[entry.id];
            delete openDemoShadowMirrorsRef.current[entry.id];
          } else if (snap && !snap.isSold) {
            // Ainda aberto na Deriv — libera para nova checagem após 10s
            setTimeout(() => {
              reconcilingContractIdsRef.current.delete(cid);
            }, 10_000);
          }
        } catch {
          setTimeout(() => {
            reconcilingContractIdsRef.current.delete(cid);
          }, 15_000);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isConnected, ledger, operationsLog, getContractSnapshot, settleDemoOrder]);

  // Loop reativo Multi-Ativo (usa refs para reduzir recriações do effect em alta frequência)
  useEffect(() => {
    if (!isRunning || !isConnected || selectedSymbols.length === 0) return;

    const currentConfig = configRef.current;
    let workingSession: ApexSessionStats = {
      ...sessionStatsRef.current,
      strategyStats: {
        IMPULSE_CONTINUATION: { ...sessionStatsRef.current.strategyStats.IMPULSE_CONTINUATION },
        SNAPBACK_REVERSION: { ...sessionStatsRef.current.strategyStats.SNAPBACK_REVERSION },
      },
    };
    const workingPerSymbol: Record<string, ApexPerSymbolStats> = { ...perSymbolStatsRef.current };
    const workingLossStreaks: Record<string, number> = { ...consecutiveLossesRef.current };
    const nextShadowMap: Record<string, ActiveShadowPosition> = {
      ...openShadowPositionsRef.current,
    };

    let sessionDirty = false;
    let perSymbolDirty = false;
    let shadowMapDirty = false;
    let lossStreakDirty = false;
    let vetoDirty = false;

    const ledgerUpdates: Array<{
      id: string;
      exitPrice: number;
      status: 'won' | 'lost' | 'draw';
      pnl: number;
      ticksElapsed: number;
      mfeBps: number;
      maeBps: number;
      wsGapCompensatedTicks?: number;
    }> = [];
    const demoMirrorUpdates: Array<{
      id: string;
      shadowMirrorExitPrice: number;
      shadowMirrorWon: boolean;
      shadowMirrorPnL: number;
      wsGapCompensatedTicks?: number;
      mfeBps?: number;
      maeBps?: number;
    }> = [];
    const newLedgerEntries: ApexLedgerEntry[] = [];
    const newEquityDeltas: Array<{ pnl: number; hwmFloor: number | null }> = [];
    const settledAutopsies: Array<{ symbol: string; autopsy: ApexAutopsyRecord; beRate: number }> = [];

    const currentLedger = ledgerRef.current;
    let openDemoCount = currentLedger.filter(
      (l) => l.mode === 'DEMO_LIVE' && l.status === 'open'
    ).length;

    const nowMs = Date.now();
    const recordVeto = (sym: string, code: ApexVetoCode) => {
      if (code === 'NONE') return;
      if (!vetoFunnelRef.current[sym]) vetoFunnelRef.current[sym] = {};
      vetoFunnelRef.current[sym][code] = (vetoFunnelRef.current[sym][code] ?? 0) + 1;
      vetoDirty = true;
    };

    const getSeriesForSym = (sym: string): TickData[] => {
      const mt = multiAssetTicks[sym] || [];
      if (sym === activeSymbol && priceTicks.length > mt.length) {
        return priceTicks;
      }
      return mt;
    };

    for (const sym of selectedSymbols) {
      const symTicks = getSeriesForSym(sym);
      if (symTicks.length === 0) continue;

      const latestTick = symTicks[symTicks.length - 1];
      if (!latestTick || latestTick.epoch === lastProcessedEpochBySymbolRef.current[sym]) {
        continue;
      }
      lastProcessedEpochBySymbolRef.current[sym] = latestTick.epoch;

      // 0) Rastreia MFE/MAE tick-a-tick e Espelho Shadow Paralelo para ordens DEMO_LIVE abertas neste símbolo
      const openDemoForSym = currentLedger.filter(
        (l) => l.mode === 'DEMO_LIVE' && l.status === 'open' && l.symbol === sym
      );
      for (const demoEntry of openDemoForSym) {
        const tracker = openDemoExcursionsRef.current[demoEntry.id];
        if (tracker) {
          tracker.pathPrices.push(latestTick.price);
          const { mfeBps, maeBps } = computePathExcursionsBps(
            tracker.entryPrice,
            tracker.direction,
            tracker.pathPrices
          );
          tracker.mfeBps = mfeBps;
          tracker.maeBps = maeBps;
        }
        const mirror = openDemoShadowMirrorsRef.current[demoEntry.id];
        if (mirror) {
          let mirrorExpired = false;
          if (mirror.durationUnit !== 't' && mirror.targetEpochSec) {
            mirror.lastTickEpoch = latestTick.epoch;
            mirror.ticksRemaining = Math.max(0, Math.ceil(mirror.targetEpochSec - latestTick.epoch));
            mirrorExpired = latestTick.epoch >= mirror.targetEpochSec;
          } else {
            const deltaSec = latestTick.epoch - mirror.lastTickEpoch;
            const { ticksToConsume, gapExtraTicks } = computeWsGapTicksToConsume(
              deltaSec,
              mirror.expectedTickIntervalSec,
              mirror.ticksRemaining
            );
            mirror.lastTickEpoch = latestTick.epoch;
            mirror.wsGapCompensatedTicks += gapExtraTicks;
            mirror.ticksRemaining = Math.max(0, mirror.ticksRemaining - ticksToConsume);
            mirrorExpired = mirror.ticksRemaining <= 0;
          }

          if (mirrorExpired) {
            const mExit = latestTick.price;
            const mirrorDrag = mirror.effectiveLatencyDragPct ?? currentConfig.latencyDragPct;
            const effRate = Math.max(0.1, (mirror.payoutPctUsed - mirrorDrag) / 100);
            const draw = mExit === mirror.signalSpot;
            const mWon =
              mirror.direction === 'CALL'
                ? mExit > mirror.signalSpot
                : mExit < mirror.signalSpot;
            const mPnL = draw
              ? 0
              : mWon
                ? Number((mirror.stake * effRate).toFixed(2))
                : Number((-mirror.stake).toFixed(2));
            demoMirrorUpdates.push({
              id: demoEntry.id,
              shadowMirrorExitPrice: mExit,
              shadowMirrorWon: mWon,
              shadowMirrorPnL: mPnL,
              wsGapCompensatedTicks: mirror.wsGapCompensatedTicks || undefined,
              mfeBps: tracker?.mfeBps,
              maeBps: tracker?.maeBps,
            });
            delete openDemoShadowMirrorsRef.current[demoEntry.id];
          }
        }
      }

      // 1) Atualiza MFE/MAE tick-a-tick (escala em ticks ou segundos/minutos) ou liquida posição Shadow aberta
      const openShadow = nextShadowMap[sym];
      if (mode === 'SHADOW' && openShadow) {
        const nextPath = [...openShadow.pathPrices, latestTick.price];
        const { mfeBps, maeBps } = computePathExcursionsBps(
          openShadow.entryPrice,
          openShadow.direction,
          nextPath
        );
        let rem = 0;
        let nextGapTicks = openShadow.wsGapCompensatedTicks;
        let expired = false;

        if (openShadow.durationUnit !== 't' && openShadow.targetEpochSec) {
          rem = Math.max(0, Math.ceil(openShadow.targetEpochSec - latestTick.epoch));
          expired = latestTick.epoch >= openShadow.targetEpochSec;
        } else {
          const deltaSec = latestTick.epoch - openShadow.lastTickEpoch;
          const { ticksToConsume, gapExtraTicks } = computeWsGapTicksToConsume(
            deltaSec,
            openShadow.expectedTickIntervalSec,
            openShadow.ticksRemaining
          );
          rem = Math.max(0, openShadow.ticksRemaining - ticksToConsume);
          nextGapTicks = openShadow.wsGapCompensatedTicks + gapExtraTicks;
          expired = rem <= 0;
        }

        if (!expired) {
          nextShadowMap[sym] = {
            ...openShadow,
            ticksRemaining: rem,
            pathPrices: nextPath,
            mfeBps,
            maeBps,
            lastTickEpoch: latestTick.epoch,
            wsGapCompensatedTicks: nextGapTicks,
          };
          shadowMapDirty = true;
        } else {
          const exitPrice = latestTick.price;
          const shadowDrag = openShadow.effectiveLatencyDragPct ?? currentConfig.latencyDragPct;
          const effRate = Math.max(0.1, (openShadow.payoutPctUsed - shadowDrag) / 100);
          const beRate = 1 / (1 + effRate);
          const draw = exitPrice === openShadow.entryPrice;
          const won =
            openShadow.direction === 'CALL'
              ? exitPrice > openShadow.entryPrice
              : exitPrice < openShadow.entryPrice;
          const pnl = draw
            ? 0
            : won
              ? Number((openShadow.stake * effRate).toFixed(2))
              : Number((-openShadow.stake).toFixed(2));

          delete nextShadowMap[sym];
          shadowMapDirty = true;

          ledgerUpdates.push({
            id: openShadow.id,
            exitPrice,
            status: draw ? 'draw' : won ? 'won' : 'lost',
            pnl,
            ticksElapsed: openShadow.targetTicks,
            mfeBps,
            maeBps,
            wsGapCompensatedTicks: nextGapTicks > 0 ? nextGapTicks : undefined,
          });

          const nextPnL = Number((workingSession.sessionPnL + pnl).toFixed(2));
          const nextPeak = Math.max(workingSession.peakPnL, nextPnL);
          const nextHwm = computeHwmFloor(
            nextPeak,
            currentConfig.dailyProfitTarget,
            currentConfig.hwmLockEnabled,
            currentConfig.baseStake
          );
          const nextGlobalLossStreak = !won && !draw ? workingSession.consecutiveLosses + 1 : 0;
          if (!won && !draw && nextGlobalLossStreak >= 4 && nextGlobalLossStreak % 4 === 0) {
            globalCooldownUntilMsRef.current = Date.now() + 3 * 60_000;
            if (!pendingCalibrationQueueRef.current.includes(sym)) {
              pendingCalibrationQueueRef.current.push(sym);
            }
            setLastGuardBlock(
              `Circuit-breaker global: ${nextGlobalLossStreak} perdas seguidas na mesa. Cooldown de 3 min ativado.`
            );
          }

          workingSession = {
            totalTrades: workingSession.totalTrades + 1,
            wins: workingSession.wins + (won ? 1 : 0),
            losses: workingSession.losses + (!won && !draw ? 1 : 0),
            sessionPnL: nextPnL,
            peakPnL: nextPeak,
            consecutiveWins: won ? workingSession.consecutiveWins + 1 : 0,
            consecutiveLosses: nextGlobalLossStreak,
            strategyStats: {
              ...workingSession.strategyStats,
              [openShadow.strategy]: {
                wins: workingSession.strategyStats[openShadow.strategy].wins + (won ? 1 : 0),
                total: workingSession.strategyStats[openShadow.strategy].total + 1,
                pnl: Number((workingSession.strategyStats[openShadow.strategy].pnl + pnl).toFixed(2)),
              },
            },
          };
          sessionDirty = true;

          const prevSym = workingPerSymbol[sym] ?? createEmptyPerSymbolStats();
          workingPerSymbol[sym] = {
            totalTrades: prevSym.totalTrades + 1,
            wins: prevSym.wins + (won ? 1 : 0),
            losses: prevSym.losses + (!won && !draw ? 1 : 0),
            pnl: Number((prevSym.pnl + pnl).toFixed(2)),
            consecutiveWins: won ? prevSym.consecutiveWins + 1 : 0,
            consecutiveLosses: !won && !draw ? prevSym.consecutiveLosses + 1 : 0,
            strategyStats: {
              ...prevSym.strategyStats,
              [openShadow.strategy]: {
                wins: prevSym.strategyStats[openShadow.strategy].wins + (won ? 1 : 0),
                total: prevSym.strategyStats[openShadow.strategy].total + 1,
                pnl: Number((prevSym.strategyStats[openShadow.strategy].pnl + pnl).toFixed(2)),
              },
            },
          };
          perSymbolDirty = true;
          newEquityDeltas.push({ pnl, hwmFloor: nextHwm });

          if (openShadow.fingerprint) {
            settledAutopsies.push({
              symbol: sym,
              beRate,
              autopsy: runTradeAutopsy({
                id: `aut_${openShadow.id}`,
                timestamp: new Date().toISOString(),
                source: 'LIVE',
                symbol: sym,
                entryPrice: openShadow.entryPrice,
                exitPrice,
                pnl,
                outcome: draw ? 'DRAW' : won ? 'WON' : 'LOST',
                fingerprint: openShadow.fingerprint,
                mfeBps,
                maeBps,
              }),
            });
          }

          if (!draw) {
            const nextSymLoss = won ? 0 : (workingLossStreaks[sym] ?? 0) + 1;
            workingLossStreaks[sym] = nextSymLoss;
            lossStreakDirty = true;

            const symRule = getAssetLossPauseRule(sym);
            if (!won && symRule.enabled && nextSymLoss >= symRule.maxConsecutiveLosses) {
              setStatusMessage(
                `Pausa por prejuízo sequencial ativada em ${sym} (${nextSymLoss}/${symRule.maxConsecutiveLosses} perdas). Demais ativos continuam operando.`
              );
            } else {
              setStatusMessage(
                won
                  ? `Shadow WIN (+$${pnl.toFixed(2)}) em ${sym} (MFE +${mfeBps.toFixed(1)}bps) — autópsia aplicada.`
                  : `Shadow LOSS (-$${Math.abs(pnl).toFixed(2)}) em ${sym} (MFE +${mfeBps.toFixed(1)} / MAE ${maeBps.toFixed(1)}bps) — autópsia registrada.`
              );
            }
          } else {
            setStatusMessage(`Shadow EMPATE ($0.00) em ${sym}.`);
          }
        }
        continue;
      }

      if (!armedSymbols.includes(sym)) continue;
      // Aguarda conclusão da autocalibragem do ativo antes de abrir novas entradas
      if (calibratingSymbolsRef.current[sym]) continue;

      // Circuit-Breaker Global (Rodada 6): pausa todas as novas entradas durante cooldown após 4 perdas seguidas
      if (Date.now() < globalCooldownUntilMsRef.current) {
        recordVeto(sym, 'GLOBAL_COOLDOWN');
        continue;
      }

      const symLossRule = getAssetLossPauseRule(sym);
      const symLossCount = workingLossStreaks[sym] ?? 0;
      if (symLossRule.enabled && symLossCount >= symLossRule.maxConsecutiveLosses) {
        recordVeto(sym, 'LOSS_PAUSE');
        continue;
      }

      const hasOpenDemoOnSymbol =
        inFlightDemoSymbolsRef.current.has(sym) ||
        currentLedger.some((l) => l.mode === 'DEMO_LIVE' && l.status === 'open' && l.symbol === sym);
      if (hasOpenDemoOnSymbol) continue;

      const symProfile = learningProfilesRef.current[sym];
      // Trava real de Drift: impede novas entradas até recalibração automática ou retomada manual
      if (symProfile?.status === 'DRIFT_PAUSED') {
        recordVeto(sym, 'DRIFT_PAUSED');
        continue;
      }

      const symStats = workingPerSymbol[sym] ?? createEmptyPerSymbolStats();
      const symQuote = payoutQuotesRef.current[sym];
      const symPayoutPct = symQuote?.payoutPct ?? currentConfig.payoutPct;
      const symCallPayoutPct = symQuote?.callPayoutPct ?? symPayoutPct;
      const symPutPayoutPct = symQuote?.putPayoutPct ?? symPayoutPct;
      const symAssetClass = classifyApexAssetClass(sym);
      const cachedRules = symbolContractRulesRef.current[sym] ?? null;
      const symResolvedDuration = resolveSymbolDurationWithProfile(
        currentConfig.durationTicks,
        symProfile,
        cachedRules,
        autoRegulationEnabled
      );
      if (cachedRules && !symResolvedDuration.eligible) {
        recordVeto(sym, 'UNSUPPORTED_CONTRACT');
        setArmedSymbols((prev) => prev.filter((s) => s !== sym));
        setLastGuardBlock(
          `${sym} desarmado automaticamente: ${symResolvedDuration.reason ?? 'Rise/Fall indisponível na Deriv.'}`
        );
        continue;
      }

      const symDurationValue = symResolvedDuration.duration;
      const symDurationUnit = symResolvedDuration.durationUnit;
      const symDurationLabel = formatApexDuration(symDurationValue, symDurationUnit);
      const symAlloc = computePortfolioAllocationFactor(symProfile, portfolioAllocationEnabled);
      const symBlockedUtcSessions = symProfile?.blockedUtcSessions ?? [];

      const symMetrics = executionMetricsBySymbolRef.current[sym];
      // Guardião de Slippage Adverso (Rodada 6): veta temporariamente ativo com slippage sistemático >= 0.75bps nos últimos 3 preenchimentos Demo
      if (mode === 'DEMO_LIVE' && empiricalSlippageFeedbackEnabled && (symMetrics?.demoTotal ?? 0) >= 3) {
        const recentDemoSlips = currentLedger
          .filter(
            (l) =>
              l.mode === 'DEMO_LIVE' &&
              l.symbol === sym &&
              l.status !== 'open' &&
              typeof l.slippageBps === 'number' &&
              Number.isFinite(l.slippageBps)
          )
          .slice(0, 3)
          .map((l) => l.slippageBps as number);
        if (recentDemoSlips.length >= 3) {
          const adverseCount = recentDemoSlips.filter((s) => s >= 0.5).length;
          const avgRecentSlip =
            recentDemoSlips.reduce((sum, v) => sum + v, 0) / recentDemoSlips.length;
          if (adverseCount >= 2 && avgRecentSlip >= 0.75) {
            recordVeto(sym, 'SLIPPAGE_GUARD');
            continue;
          }
        }
      }

      const symDragInfo = computeEmpiricalLatencyDragPct(
        currentConfig.latencyDragPct,
        symMetrics?.avgLatencyMs,
        symMetrics?.avgSlippageBps,
        symMetrics?.demoTotal ?? 0,
        empiricalSlippageFeedbackEnabled,
        wsRttMsRef.current,
        symResolvedDuration.durationSecondsEstimate
      );

      const symConfig: ApexHftConfig = {
        ...currentConfig,
        durationTicks: symDurationValue,
        payoutPct: symPayoutPct,
        maxConsecutiveLosses: symLossRule.enabled ? symLossRule.maxConsecutiveLosses : 0,
      };
      const symSession: ApexSessionStats = {
        ...workingSession,
        consecutiveWins: symStats.consecutiveWins,
        consecutiveLosses: symLossCount,
        strategyStats: symStats.strategyStats,
      };
      // Atualiza contador individual de ticks ociosos e calcula relaxamento progressivo seguro por ativo
      idleTicksBySymbolRef.current[sym] = (idleTicksBySymbolRef.current[sym] ?? 0) + 1;
      const symLastTradeMs = lastTradeMsBySymbolRef.current[sym] ?? runningStartedAtMsRef.current;
      const symIdleSec = Math.max(0, Math.floor((Date.now() - symLastTradeMs) / 1000));
      const symDrought = computeDroughtRelaxation(
        symIdleSec,
        idleTicksBySymbolRef.current[sym],
        droughtRelaxationEnabled
      );

      const symOffsets = autoRegulationEnabled ? symProfile?.offsets : undefined;
      const symAnalysisSeries =
        symDurationUnit !== 't'
          ? resampleSeriesForHorizon(symTicks, symResolvedDuration.durationSecondsEstimate)
          : symTicks.slice(-120);
      const symSnapshot = analyzeMicrostructure(symAnalysisSeries, 120);
      const symDecision = evaluateApexSignal(
        symSnapshot,
        symConfig,
        symSession,
        effectiveBalance,
        symOffsets,
        {
          enabledStrategies: symProfile?.enabledStrategies ?? createDefaultStrategyToggle(),
          enabledDirections: symProfile?.enabledDirections ?? createDefaultDirectionToggle(),
          empiricalPriorByStrategy: symProfile?.empiricalPriorByStrategy,
          payoutPctOverride: symPayoutPct,
          callPayoutPctOverride: symCallPayoutPct,
          putPayoutPctOverride: symPutPayoutPct,
          latencyDragPctOverride: symDragInfo.effectiveLatencyDragPct,
          portfolioStakeMultiplier: symAlloc.allocationMultiplier,
          assetClass: symAssetClass,
          blockedUtcSessions: symBlockedUtcSessions,
          sessionFilterEnabled,
          rolloverFilterEnabled: rolloverGuardEnabled,
          isOosValidated: symProfile?.status === 'OOS_VALIDATED',
          droughtRelaxFactor: symDrought.factor,
        }
      );

      if (symDecision.hwmLocked) {
        recordVeto(sym, 'HWM_LOCKED');
        setIsRunning(false);
        setLastGuardBlock(symDecision.vetoReason);
        setStatusMessage(
          `Trava High-Water-Mark acionada: lucro preservado em $${workingSession.sessionPnL.toFixed(2)}.`
        );
        break;
      }

      const openSymbolsNow =
        mode === 'SHADOW'
          ? Object.keys(nextShadowMap)
          : currentLedger
              .filter((l) => l.mode === 'DEMO_LIVE' && l.status === 'open')
              .map((l) => l.symbol);

      const openCount =
        mode === 'SHADOW'
          ? openSymbolsNow.length
          : openDemoCount + inFlightDemoSymbolsRef.current.size;

      const safety = evaluatePreTradeSafety({
        stake: symDecision.recommendedStake,
        accountBalance: effectiveBalance,
        dailyPnL: workingSession.sessionPnL,
        dailyLossLimit: currentConfig.dailyLossLimit,
        dailyProfitTarget: currentConfig.dailyProfitTarget,
        consecutiveLosses: 0,
        maxConsecutiveLosses: 0,
        openPositionsCount: openCount,
        maxOpenPositions: maxConcurrentPositions,
        latestDataEpochSec: latestTick.epoch,
        maxStaleSeconds: 45,
        maxStakePctOfBalance: 0.05,
      });

      if (!safety.allowed) {
        recordVeto(sym, 'RISK_LIMIT');
        if (safety.shouldPauseAutopilot) {
          setLastGuardBlock(safety.reason ?? 'Bloqueado pelo Execution Safety Guard.');
          setIsRunning(false);
          setStatusMessage(safety.reason ?? 'Motor pausado por trava de risco.');
          break;
        }
        continue;
      }

      const currentOpenExposure =
        mode === 'SHADOW'
          ? Object.values(nextShadowMap).reduce((sum, p) => sum + p.stake, 0)
          : currentLedger
              .filter((l) => l.mode === 'DEMO_LIVE' && l.status === 'open')
              .reduce((sum, l) => sum + l.stake, 0);
      if (
        effectiveBalance !== null &&
        currentOpenExposure + symDecision.recommendedStake > effectiveBalance * 0.25
      ) {
        recordVeto(sym, 'EXPOSURE_CAP');
        continue;
      }

      if (symDecision.direction === 'HOLD' || symDecision.strategy === 'NONE') {
        recordVeto(sym, symDecision.vetoCode);
        continue;
      }

      // Guardião de Correlação Cruzada (impede exposição duplicada em ativos altamente correlacionados)
      if (correlationGuardEnabled && openSymbolsNow.length > 0) {
        let blockedBySym: string | null = null;
        let blockedCorr = 0;
        for (const other of openSymbolsNow) {
          if (other === sym) continue;
          const corr = Math.abs(computeReturnCorrelation(symTicks, getSeriesForSym(other), 60));
          if (corr >= CORRELATION_GUARD_THRESHOLD) {
            blockedBySym = other;
            blockedCorr = corr;
            break;
          }
        }
        if (blockedBySym) {
          recordVeto(sym, 'CORRELATION_GUARD');
          setStatusMessage(
            `Correlação guard: entrada em ${sym} vetada (r=${blockedCorr.toFixed(2)} com ${blockedBySym} aberto).`
          );
          continue;
        }
      }

      const lastEntryMs = lastEntryMsBySymbolRef.current[sym] ?? 0;
      if (nowMs - lastEntryMs < 4000) continue;

      lastEntryMsBySymbolRef.current[sym] = nowMs;
      setLastGuardBlock(null);

      const symDirectionPayoutPct =
        symDecision.direction === 'CALL' ? symCallPayoutPct : symPutPayoutPct;

      if (mode === 'SHADOW') {
        const id = `shd_${sym}_${nowMs}`;
        const expectedTickIntervalSec = estimateExpectedTickIntervalSec(symTicks, sym);
        const isTimeScale = symDurationUnit !== 't';
        const targetEpochSec = isTimeScale
          ? latestTick.epoch + symResolvedDuration.durationSecondsEstimate
          : undefined;
        const entryFingerprint = buildEntryFingerprint(
          symSnapshot,
          symDecision.strategy,
          symDecision.direction,
          symDecision.netExpectedValuePerDollar,
          symDurationValue,
          sym,
          symDurationUnit
        );
        const pos: ActiveShadowPosition = {
          id,
          symbol: sym,
          direction: symDecision.direction,
          strategy: symDecision.strategy,
          strategyLabel: symDecision.strategyLabel,
          regime: symDecision.regime,
          stake: symDecision.recommendedStake,
          entryPrice: latestTick.price,
          ticksRemaining: isTimeScale
            ? symResolvedDuration.durationSecondsEstimate
            : symDurationValue,
          targetTicks: symDurationValue,
          durationUnit: symDurationUnit,
          targetEpochSec,
          evAtEntry: symDecision.netExpectedValuePerDollar,
          payoutPctUsed: symDirectionPayoutPct,
          effectiveLatencyDragPct: symDragInfo.effectiveLatencyDragPct,
          pathPrices: [],
          mfeBps: 0,
          maeBps: 0,
          lastTickEpoch: latestTick.epoch,
          expectedTickIntervalSec,
          wsGapCompensatedTicks: 0,
          fingerprint: entryFingerprint,
        };
        nextShadowMap[sym] = pos;
        shadowMapDirty = true;
        // Reseta seca deste ativo para voltar imediatamente ao Modo Sniper após abrir entrada
        lastTradeMsBySymbolRef.current[sym] = Date.now();
        idleTicksBySymbolRef.current[sym] = 0;

        newLedgerEntries.push({
          id,
          timestamp: new Date().toISOString(),
          mode: 'SHADOW',
          symbol: sym,
          direction: symDecision.direction,
          strategy: symDecision.strategy,
          strategyLabel: symDecision.strategyLabel,
          regime: symDecision.regime,
          stake: symDecision.recommendedStake,
          evAtEntry: symDecision.netExpectedValuePerDollar,
          entryPrice: latestTick.price,
          signalSpot: latestTick.price,
          status: 'open',
          pnl: 0,
          ticksElapsed: 0,
          targetTicks: symDurationValue,
          durationUnit: symDurationUnit,
          payoutPctUsed: symDirectionPayoutPct,
          fingerprint: entryFingerprint,
        });
        setStatusMessage(
          `Shadow ${symDecision.direction} aberto em ${sym} ($${symDecision.recommendedStake.toFixed(2)} · ${symDurationLabel} · ${symAlloc.allocationMultiplier.toFixed(2)}x${symDrought.factor > 0 ? ` · ${symDrought.stageLabel}` : ''}) · ${symDecision.strategyLabel}.`
        );
      } else {
        if (accountType !== 'demo') continue;

        // Pré-validação estrita das regras de contrato e payout real (CALL/PUT) da Deriv antes de ordem Demo Live
        if (!cachedRules) {
          void fetchSymbolContractRules(sym);
          setStatusMessage(`Consultando regras oficiais de contrato da Deriv para ${sym} antes da ordem...`);
          continue;
        }

        if (!symQuote) {
          if (!probingPayoutSymbolsRef.current.has(sym)) {
            probingPayoutSymbolsRef.current.add(sym);
            void probePayoutForSymbols([sym]).finally(() => {
              probingPayoutSymbolsRef.current.delete(sym);
            });
          }
          setStatusMessage(
            `Sondando payout real CALL/PUT da Deriv em ${sym} antes da ordem Demo Live (evita payout fantasma)...`
          );
          continue;
        }

        if (!symResolvedDuration.eligible) {
          recordVeto(sym, 'UNSUPPORTED_CONTRACT');
          setArmedSymbols((prev) => prev.filter((s) => s !== sym));
          setLastGuardBlock(
            `${sym} desarmado automaticamente: ${symResolvedDuration.reason ?? 'Rise/Fall indisponível na Deriv.'}`
          );
          continue;
        }

        inFlightDemoSymbolsRef.current.add(sym);
        openDemoCount += 1;
        // Reseta seca deste ativo para retornar ao Modo Sniper após disparo real
        lastTradeMsBySymbolRef.current[sym] = Date.now();
        idleTicksBySymbolRef.current[sym] = 0;

        const dir = symDecision.direction;
        const strat = symDecision.strategy;
        const stratLabel = symDecision.strategyLabel;
        const reg = symDecision.regime;
        const stake = symDecision.recommendedStake;
        const ev = symDecision.netExpectedValuePerDollar;
        const entrySpotFallback = latestTick.price;
        const signalEpoch = latestTick.epoch;
        const expectedTickIntervalSec = estimateExpectedTickIntervalSec(symTicks, sym);
        const durationValueAtEntry = symResolvedDuration.duration;
        const durationUnitAtEntry = symResolvedDuration.durationUnit;
        const durationSecEstimateAtEntry = symResolvedDuration.durationSecondsEstimate;
        const durationLabelAtEntry = formatApexDuration(durationValueAtEntry, durationUnitAtEntry);
        const dragAtEntry = symDragInfo.effectiveLatencyDragPct;
        const payoutAtEntry = symDirectionPayoutPct;
        const startedAtMs = performance.now();
        const demoFingerprint = buildEntryFingerprint(
          symSnapshot,
          strat,
          dir,
          ev,
          durationValueAtEntry,
          sym,
          durationUnitAtEntry
        );

        void executeTrade(
          dir,
          stake,
          sym,
          dir === 'CALL' ? 'rise' : 'fall',
          durationValueAtEntry,
          durationUnitAtEntry,
          'HF_Strike',
          `Apex HFT · ${stratLabel}`
        )
          .then((res) => {
            const latencyMs = Math.round(performance.now() - startedAtMs);
            if (res.success) {
              const fillPrice = res.entryPrice ?? entrySpotFallback;
              const sign = dir === 'CALL' ? 1 : -1;
              const slippageBps =
                entrySpotFallback > 0
                  ? Number((((fillPrice - entrySpotFallback) / entrySpotFallback) * 10000 * sign).toFixed(2))
                  : 0;
              const entryId = `demo_${sym}_${res.contractId ?? Date.now()}`;
              const entry: ApexLedgerEntry = {
                id: entryId,
                timestamp: new Date().toISOString(),
                mode: 'DEMO_LIVE',
                symbol: sym,
                direction: dir,
                strategy: strat,
                strategyLabel: stratLabel,
                regime: reg,
                stake,
                evAtEntry: ev,
                entryPrice: fillPrice,
                signalSpot: entrySpotFallback,
                status: 'open',
                pnl: 0,
                contractId: res.contractId,
                ticksElapsed: 0,
                targetTicks: durationValueAtEntry,
                durationUnit: durationUnitAtEntry,
                latencyMs,
                slippageBps,
                payoutPctUsed: payoutAtEntry,
                fingerprint: demoFingerprint,
              };
              // Inicia rastreamento MFE/MAE tick-a-tick + Espelho Shadow Paralelo real (ticks ou s/m)
              openDemoExcursionsRef.current[entryId] = {
                entryPrice: fillPrice,
                direction: dir,
                pathPrices: [],
                mfeBps: 0,
                maeBps: 0,
              };
              const isTimeScaleDemo = durationUnitAtEntry !== 't';
              openDemoShadowMirrorsRef.current[entryId] = {
                id: entryId,
                symbol: sym,
                direction: dir,
                signalSpot: entrySpotFallback,
                stake,
                payoutPctUsed: payoutAtEntry,
                effectiveLatencyDragPct: dragAtEntry,
                ticksRemaining: isTimeScaleDemo
                  ? durationSecEstimateAtEntry
                  : durationValueAtEntry,
                durationUnit: durationUnitAtEntry,
                targetEpochSec: isTimeScaleDemo
                  ? signalEpoch + durationSecEstimateAtEntry
                  : undefined,
                lastTickEpoch: signalEpoch,
                expectedTickIntervalSec,
                wsGapCompensatedTicks: 0,
              };

              setLedger((prev) => [entry, ...prev].slice(0, 150));
              setStatusMessage(
                `Demo ${dir} ${sym} (${durationLabelAtEntry} · #${res.contractId}) · ${latencyMs}ms · slip ${slippageBps >= 0 ? '+' : ''}${slippageBps.toFixed(1)}bps.`
              );
            } else {
              const errMsg = res.message || 'Ordem recusada pela Deriv';
              const isRuleError = /duration|not offered|contract|not available/i.test(errMsg);
              if (isRuleError) {
                const learnedRules = recordDurationRejectionOnRules(
                  symbolContractRulesRef.current[sym],
                  sym,
                  durationValueAtEntry,
                  errMsg,
                  durationUnitAtEntry
                );
                symbolContractRulesRef.current = {
                  ...symbolContractRulesRef.current,
                  [sym]: learnedRules,
                };
                setSymbolContractRules((prev) => ({ ...prev, [sym]: learnedRules }));
                const nextResolved = resolveAdaptiveDurationForSymbol(
                  currentConfig.durationTicks,
                  learnedRules
                );
                if (!nextResolved.eligible) {
                  setArmedSymbols((prev) => prev.filter((s) => s !== sym));
                  setLastGuardBlock(
                    `${sym} desarmado automaticamente após regra da Deriv: ${errMsg}`
                  );
                } else {
                  setLastGuardBlock(
                    `${sym}: ${errMsg} — motor adaptado automaticamente para ${formatApexDuration(nextResolved.duration, nextResolved.durationUnit)}.`
                  );
                }
              } else {
                setLastGuardBlock(`Deriv recusou ordem em ${sym}: ${errMsg}`);
              }
            }
          })
          .finally(() => {
            inFlightDemoSymbolsRef.current.delete(sym);
          });
      }
    }

    if (shadowMapDirty) {
      openShadowPositionsRef.current = nextShadowMap;
      setActiveShadowPositions(nextShadowMap);
    }

    if (ledgerUpdates.length > 0 || demoMirrorUpdates.length > 0 || newLedgerEntries.length > 0) {
      setLedger((prev) => {
        const updated = prev.map((item) => {
          const hit = ledgerUpdates.find((u) => u.id === item.id);
          if (hit) {
            return {
              ...item,
              exitPrice: hit.exitPrice,
              status: hit.status,
              pnl: hit.pnl,
              ticksElapsed: hit.ticksElapsed,
              mfeBps: hit.mfeBps,
              maeBps: hit.maeBps,
              wsGapCompensatedTicks: hit.wsGapCompensatedTicks ?? item.wsGapCompensatedTicks,
            };
          }
          const mirrorHit = demoMirrorUpdates.find((m) => m.id === item.id);
          if (mirrorHit) {
            return {
              ...item,
              shadowMirrorExitPrice: mirrorHit.shadowMirrorExitPrice,
              shadowMirrorWon: mirrorHit.shadowMirrorWon,
              shadowMirrorPnL: mirrorHit.shadowMirrorPnL,
              wsGapCompensatedTicks: mirrorHit.wsGapCompensatedTicks ?? item.wsGapCompensatedTicks,
              mfeBps: mirrorHit.mfeBps ?? item.mfeBps,
              maeBps: mirrorHit.maeBps ?? item.maeBps,
            };
          }
          return item;
        });
        return [...newLedgerEntries.reverse(), ...updated].slice(0, 150);
      });
    }

    if (sessionDirty) setSessionStats(workingSession);
    if (perSymbolDirty) setPerSymbolStats(workingPerSymbol);
    if (lossStreakDirty) setConsecutiveLossesBySymbol(workingLossStreaks);

    // Atualiza funil de vetos em lotes (máx 1x por segundo para suavidade de render)
    if (vetoDirty && nowMs - lastVetoFlushMsRef.current > 1000) {
      lastVetoFlushMsRef.current = nowMs;
      const snapshotFunnel: Record<string, Partial<Record<ApexVetoCode, number>>> = {};
      for (const [k, v] of Object.entries(vetoFunnelRef.current)) {
        snapshotFunnel[k] = { ...v };
      }
      setVetoFunnelBySymbol(snapshotFunnel);
    }

    if (settledAutopsies.length > 0) {
      setLearningProfilesBySymbol((prev) => {
        const next = { ...prev };
        for (const item of settledAutopsies) {
          const base = normalizeLearningProfile(item.symbol, next[item.symbol]);
          const updated = applyAutopsyToProfile(base, item.autopsy, 0.85, item.beRate);
          next[item.symbol] = autoRegulationEnabled
            ? updated
            : {
                ...updated,
                offsets: base.offsets,
                status: base.status,
              };
        }
        return next;
      });
    }

    if (newEquityDeltas.length > 0) {
      setEquityHistory((prev) => {
        let runningEq = prev[prev.length - 1]?.equity ?? 0;
        const appended: ApexEquityPoint[] = newEquityDeltas.map((delta, idx) => {
          runningEq = Number((runningEq + delta.pnl).toFixed(2));
          return {
            step: prev.length + idx,
            time: new Date().toLocaleTimeString('pt-BR', { hour12: false }),
            equity: runningEq,
            hwmFloor: delta.hwmFloor,
          };
        });
        return [...prev, ...appended];
      });
    }
  }, [
    isRunning,
    isConnected,
    selectedSymbols,
    armedSymbols,
    multiAssetTicks,
    priceTicks,
    activeSymbol,
    mode,
    effectiveBalance,
    maxConcurrentPositions,
    correlationGuardEnabled,
    accountType,
    executeTrade,
    fetchSymbolContractRules,
    getAssetLossPauseRule,
    autoRegulationEnabled,
    portfolioAllocationEnabled,
    sessionFilterEnabled,
    rolloverGuardEnabled,
    empiricalSlippageFeedbackEnabled,
    droughtRelaxationEnabled,
  ]);

  // Helper paginado profundo v8.0 para buscar até 20.000 ticks reais na Deriv (lotes de 5.000 com pausa anti-RateLimit)
  const fetchRealTickHistory = useCallback(
    async (symbol: string, targetCount = 18000): Promise<TickData[]> => {
      const clampedTarget = Math.max(200, Math.min(20000, Math.round(targetCount)));
      const collected = new Map<number, TickData>();
      let endEpoch: number | undefined = undefined;
      const maxPages = Math.min(6, Math.max(1, Math.ceil(clampedTarget / 4500)));

      for (let page = 0; page < maxPages; page++) {
        if (page > 0) {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
        const remaining = Math.max(100, clampedTarget - collected.size);
        const batchCount = Math.min(5000, remaining);
        const batch = await getHistoricalData(symbol, 'ticks', batchCount, undefined, endEpoch);
        if (!Array.isArray(batch) || batch.length === 0) break;

        let earliestEpoch = Infinity;
        for (const d of batch) {
          const price = Number(d.price ?? d.close);
          const epoch = Number(d.epoch);
          if (Number.isFinite(price) && price > 0 && Number.isFinite(epoch)) {
            collected.set(epoch, { epoch, price });
            if (epoch < earliestEpoch) earliestEpoch = epoch;
          }
        }
        if (collected.size >= clampedTarget) break;
        if (batch.length < 200 || !Number.isFinite(earliestEpoch) || earliestEpoch === Infinity) {
          break;
        }
        endEpoch = earliestEpoch - 1;
      }

      const sorted = Array.from(collected.values())
        .sort((a, b) => a.epoch - b.epoch)
        .slice(-clampedTarget);
      if (sorted.length > 0) {
        // Semeia o buffer profundo do Meta-Auditor com os últimos 2.400 ticks reais da corretora
        deepTickHistoryBySymbolRef.current[symbol] = sorted.slice(-2400);
      }
      return sorted;
    },
    [getHistoricalData]
  );

  // Helper paginado profundo v8.2 para buscar até 20.000 velas 1m reais na Deriv (lotes de 4.500 com pausa anti-RateLimit)
  const fetchRealCandleHistory = useCallback(
    async (
      symbol: string,
      targetCount = 20000,
      onProgress?: (loaded: number, target: number) => void
    ): Promise<CandleData[]> => {
      const clampedTarget = Math.max(180, Math.min(20000, Math.round(targetCount)));
      const collected = new Map<number, CandleData>();
      let endEpoch: number | undefined = undefined;
      const maxPages = Math.min(7, Math.max(1, Math.ceil(clampedTarget / 4000)));

      for (let page = 0; page < maxPages; page++) {
        if (page > 0) {
          await new Promise((resolve) => setTimeout(resolve, 140));
        }
        const remaining = Math.max(200, clampedTarget - collected.size);
        const batchCount = Math.min(4500, remaining);
        const batch = await getHistoricalData(symbol, 'candles', batchCount, '1m', endEpoch);
        if (!Array.isArray(batch) || batch.length === 0) break;

        let earliestEpoch = Infinity;
        let addedInPage = 0;
        for (const d of batch) {
          const close = Number(d.close);
          const epoch = Number(d.epoch);
          if (Number.isFinite(close) && close > 0 && Number.isFinite(epoch)) {
            if (!collected.has(epoch)) addedInPage += 1;
            collected.set(epoch, {
              epoch,
              open: typeof d.open === 'number' && Number.isFinite(d.open) ? d.open : close,
              high: typeof d.high === 'number' && Number.isFinite(d.high) ? d.high : close,
              low: typeof d.low === 'number' && Number.isFinite(d.low) ? d.low : close,
              close,
            });
            if (epoch < earliestEpoch) earliestEpoch = epoch;
          }
        }
        onProgress?.(Math.min(clampedTarget, collected.size), clampedTarget);
        if (collected.size >= clampedTarget || addedInPage === 0) break;
        if (batch.length < 100 || !Number.isFinite(earliestEpoch) || earliestEpoch === Infinity) {
          break;
        }
        if (endEpoch !== undefined && earliestEpoch >= endEpoch) break;
        endEpoch = earliestEpoch - 1;
      }

      return Array.from(collected.values())
        .sort((a, b) => a.epoch - b.epoch)
        .slice(-clampedTarget);
    },
    [getHistoricalData]
  );

  const toggleRunning = useCallback(() => {
    if (!isRunning) {
      if (!isConnected || selectedSymbols.length === 0) {
        setLastGuardBlock('Conecte-se à Deriv e mantenha pelo menos 1 ativo no radar antes de iniciar.');
        return;
      }
      if (armedSymbols.length === 0) {
        setLastGuardBlock('Arme pelo menos 1 ativo no Radar Multi-Ativo para operar.');
        return;
      }
      if (mode === 'DEMO_LIVE' && accountType !== 'demo') {
        setLastGuardBlock('Modo Demo Live bloqueado fora da conta Demo.');
        return;
      }
      runningStartedAtMsRef.current = Date.now();
      idleTicksBySymbolRef.current = {};
      setLastGuardBlock(null);
      setIsRunning(true);
      setStatusMessage(
        mode === 'SHADOW'
          ? `Motor Multi-Ativo Shadow operando ${armedSymbols.length} ativo(s) (máx. ${maxConcurrentPositions} simultâneas).`
          : `Motor Multi-Ativo Demo Live operando ${armedSymbols.length} ativo(s).`
      );
    } else {
      setIsRunning(false);
      setStatusMessage('Motor pausado manualmente.');
    }
  }, [isRunning, isConnected, selectedSymbols.length, armedSymbols.length, mode, accountType, maxConcurrentPositions]);

  const emergencyStop = useCallback(() => {
    setIsRunning(false);
    openShadowPositionsRef.current = {};
    setActiveShadowPositions({});
    setLastGuardBlock('Kill-Switch acionado manualmente. Todas as posições Shadow e execuções foram interrompidas.');
    setStatusMessage('Parada de emergência concluída.');
  }, []);

  const resetSession = useCallback(() => {
    setIsRunning(false);
    openShadowPositionsRef.current = {};
    openDemoExcursionsRef.current = {};
    openDemoShadowMirrorsRef.current = {};
    settledDemoLedgerIdsRef.current.clear();
    reconcilingContractIdsRef.current.clear();
    setActiveShadowPositions({});
    setConsecutiveLossesBySymbol({});
    setPerSymbolStats({});
    vetoFunnelRef.current = {};
    setVetoFunnelBySymbol({});
    setLastGuardBlock(null);
    setSessionStats(createEmptyApexSessionStats());
    setLedger([]);
    setEquityHistory([{ step: 0, time: 'Início', equity: 0, hwmFloor: null }]);
    setStatusMessage('Sessão zerada. Pronto para nova bateria Multi-Ativo.');
  }, []);

  const clearAllApexData = useCallback(() => {
    scannerAbortRef.current = true;
    setIsRunning(false);
    setIsScanningBroker(false);
    setBrokerScanProgress(null);

    openShadowPositionsRef.current = {};
    openDemoExcursionsRef.current = {};
    openDemoShadowMirrorsRef.current = {};
    settledDemoLedgerIdsRef.current.clear();
    reconcilingContractIdsRef.current.clear();
    inFlightDemoSymbolsRef.current.clear();
    lastEntryMsBySymbolRef.current = {};
    lastDriftRecalMsBySymbolRef.current = {};
    lastFastShiftRecalMsBySymbolRef.current = {};
    lastFastShiftAuditMsBySymbolRef.current = {};
    lastFastShiftTradeCountBySymbolRef.current = {};
    lastGlobalRegimeShiftAuditMsRef.current = 0;
    globalCooldownUntilMsRef.current = 0;
    lastTradeMsBySymbolRef.current = {};
    idleTicksBySymbolRef.current = {};
    runningStartedAtMsRef.current = Date.now();
    lastMetaAuditLiveCountRef.current = 0;
    lastStarvationAuditMsRef.current = 0;
    pendingCalibrationQueueRef.current = [];
    autoCalibratedOnceSetRef.current.clear();
    vetoFunnelRef.current = {};

    setActiveShadowPositions({});
    setSessionStats(createEmptyApexSessionStats());
    setPerSymbolStats({});
    setConsecutiveLossesBySymbol({});
    setLedger([]);
    setEquityHistory([{ step: 0, time: 'Início', equity: 0, hwmFloor: null }]);
    setVetoFunnelBySymbol({});
    setLastGuardBlock(null);

    setLearningProfilesBySymbol({});
    setBacktestResultsBySymbol({});
    setBacktestError(null);
    setBacktestProgressLabel(null);
    setStudyError(null);
    setStudyProgressLabel(null);
    setBrokerScanResults([]);
    setBrokerScanError(null);
    setLastBrokerScanAt(null);
    setLastAutoRecalibrationAt(null);
    setNextAutoRecalibrationAt(null);
    setLatestMetaAudit(null);
    setMetaAuditHistory([]);
    setStudyGranularity('ticks');

    // Atualiza referências legadas (92% / 2.0%) para o padrão realista Deriv (88.5% / 2.5%) e re-sonda payouts reais
    setConfig((prev) => ({
      ...prev,
      payoutPct: prev.payoutPct === 92 ? DEFAULT_APEX_HFT_CONFIG.payoutPct : prev.payoutPct,
      latencyDragPct: prev.latencyDragPct === 2 ? DEFAULT_APEX_HFT_CONFIG.latencyDragPct : prev.latencyDragPct,
    }));
    payoutQuotesRef.current = {};
    setPayoutQuotesBySymbol({});
    if (isConnected && selectedSymbolsRef.current.length > 0) {
      void probePayoutForSymbols(selectedSymbolsRef.current);
    }

    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem('claritas_apex_hft_desk_v1');
        window.localStorage.removeItem('claritas_apex_hft_desk_v2');
      } catch {
        // ignora erro de acesso ao localStorage
      }
    }

    setStatusMessage(
      'Todos os dados, relatórios, autópsias, estudos Walk-Forward, replays e métricas foram zerados. Re-sondando payouts reais da Deriv...'
    );
  }, [isConnected, probePayoutForSymbols]);

  const updateConfig = useCallback(<K extends keyof ApexHftConfig>(key: K, value: ApexHftConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  }, []);

  const runInstantBacktest = useCallback(
    async (targetSymbol?: string) => {
      const sym = targetSymbol || focusedAssetState.symbol;
      if (!sym || !isConnected) {
        setBacktestError('Conecte-se à Deriv e selecione um ativo para rodar o replay histórico.');
        return;
      }
      setIsBacktesting(true);
      setBacktestProgressLabel(`Testando ${sym} (${studyGranularity === 'ticks' ? 'ticks' : '1m'})...`);
      setBacktestError(null);
      try {
        const symProfile = learningProfilesRef.current[sym];
        const symRules = await fetchSymbolContractRules(sym);
        const resolved = resolveSymbolDurationWithProfile(
          config.durationTicks,
          symProfile,
          symRules,
          autoRegulationEnabled
        );
        const symMetrics = executionMetricsBySymbolRef.current[sym];
        const symDrag = computeEmpiricalLatencyDragPct(
          config.latencyDragPct,
          symMetrics?.avgLatencyMs,
          symMetrics?.avgSlippageBps,
          symMetrics?.demoTotal ?? 0,
          empiricalSlippageFeedbackEnabled,
          wsRttMsRef.current,
          resolved.durationSecondsEstimate
        );
        let symQuote = payoutQuotesRef.current[sym];
        if (!symQuote) {
          const probed = await probePayoutForSymbols([sym]);
          symQuote = probed[sym] ?? payoutQuotesRef.current[sym];
        }
        const payoutOverride = symQuote?.payoutPct;
        const btConfig =
          resolved.durationUnit === 't' && resolved.duration !== config.durationTicks
            ? { ...config, durationTicks: resolved.duration }
            : config;
        const btOptions = {
          enabledStrategies: symProfile?.enabledStrategies,
          enabledDirections: symProfile?.enabledDirections,
          payoutPctOverride: payoutOverride,
          callPayoutPctOverride: symQuote?.callPayoutPct,
          putPayoutPctOverride: symQuote?.putPayoutPct,
          latencyDragPctOverride: symDrag.effectiveLatencyDragPct,
          assetClass: classifyApexAssetClass(sym),
          blockedUtcSessions: symProfile?.blockedUtcSessions ?? [],
          sessionFilterEnabled,
          horizonSeconds:
            resolved.durationUnit !== 't' ? resolved.durationSecondsEstimate : undefined,
        };

        if (studyGranularity === 'ticks') {
          const ticks = await fetchRealTickHistory(sym, 6000);
          if (ticks.length < 180) {
            setBacktestError(
              `Ticks insuficientes recebidos para ${sym} (${ticks.length}; mínimo 180). Tente alternar para Velas 1m.`
            );
            return;
          }
          const result = runApexTickBacktest(
            sym,
            ticks,
            btConfig,
            accountBalance.balance ?? 500,
            autoRegulationEnabled ? symProfile?.offsets : undefined,
            btOptions
          );
          setBacktestResultsBySymbol((prev) => ({ ...prev, [sym]: result }));
        } else {
          const candles = await fetchRealCandleHistory(sym, 1800);
          if (candles.length < 120) {
            setBacktestError(
              `Histórico insuficiente recebido para ${sym} (${candles.length} velas; mínimo 120).`
            );
            return;
          }
          const result = runApexMicroBacktest(
            sym,
            candles,
            btConfig,
            accountBalance.balance ?? 500,
            autoRegulationEnabled ? symProfile?.offsets : undefined,
            btOptions
          );
          setBacktestResultsBySymbol((prev) => ({ ...prev, [sym]: result }));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao baixar histórico da Deriv.';
        setBacktestError(msg);
      } finally {
        setIsBacktesting(false);
        setBacktestProgressLabel(null);
      }
    },
    [
      focusedAssetState.symbol,
      isConnected,
      studyGranularity,
      fetchRealTickHistory,
      fetchRealCandleHistory,
      fetchSymbolContractRules,
      probePayoutForSymbols,
      config,
      accountBalance.balance,
      autoRegulationEnabled,
      empiricalSlippageFeedbackEnabled,
      sessionFilterEnabled,
    ]
  );

  const runAllBacktests = useCallback(async () => {
    if (!isConnected || selectedSymbols.length === 0) {
      setBacktestError('Conecte-se à Deriv com pelo menos 1 ativo no radar.');
      return;
    }
    setIsBacktesting(true);
    setBacktestError(null);
    const results: Record<string, ApexBacktestResult> = {};
    try {
      for (let i = 0; i < selectedSymbols.length; i++) {
        const sym = selectedSymbols[i];
        setBacktestProgressLabel(`${sym} (${i + 1}/${selectedSymbols.length})...`);
        const symProfile = learningProfilesRef.current[sym];
        const symRules = await fetchSymbolContractRules(sym);
        const resolved = resolveSymbolDurationWithProfile(
          config.durationTicks,
          symProfile,
          symRules,
          autoRegulationEnabled
        );
        const symMetrics = executionMetricsBySymbolRef.current[sym];
        const symDrag = computeEmpiricalLatencyDragPct(
          config.latencyDragPct,
          symMetrics?.avgLatencyMs,
          symMetrics?.avgSlippageBps,
          symMetrics?.demoTotal ?? 0,
          empiricalSlippageFeedbackEnabled
        );
        const symQuote = payoutQuotesRef.current[sym];
        const payoutOverride = symQuote?.payoutPct;
        const btConfig =
          resolved.durationUnit === 't' && resolved.duration !== config.durationTicks
            ? { ...config, durationTicks: resolved.duration }
            : config;
        const btOptions = {
          enabledStrategies: symProfile?.enabledStrategies,
          enabledDirections: symProfile?.enabledDirections,
          payoutPctOverride: payoutOverride,
          callPayoutPctOverride: symQuote?.callPayoutPct,
          putPayoutPctOverride: symQuote?.putPayoutPct,
          latencyDragPctOverride: symDrag.effectiveLatencyDragPct,
          assetClass: classifyApexAssetClass(sym),
          blockedUtcSessions: symProfile?.blockedUtcSessions ?? [],
          sessionFilterEnabled,
          horizonSeconds:
            resolved.durationUnit !== 't' ? resolved.durationSecondsEstimate : undefined,
        };

        if (studyGranularity === 'ticks') {
          const ticks = await fetchRealTickHistory(sym, 4000);
          if (ticks.length >= 180) {
            results[sym] = runApexTickBacktest(
              sym,
              ticks,
              btConfig,
              accountBalance.balance ?? 500,
              autoRegulationEnabled ? symProfile?.offsets : undefined,
              btOptions
            );
          }
        } else {
          const candles = await fetchRealCandleHistory(sym, 1500);
          if (candles.length >= 120) {
            results[sym] = runApexMicroBacktest(
              sym,
              candles,
              btConfig,
              accountBalance.balance ?? 500,
              autoRegulationEnabled ? symProfile?.offsets : undefined,
              btOptions
            );
          }
        }
      }
      if (Object.keys(results).length === 0) {
        setBacktestError('Nenhum ativo retornou histórico mínimo suficiente.');
      } else {
        setBacktestResultsBySymbol((prev) => ({ ...prev, ...results }));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao rodar replay multi-ativo.';
      setBacktestError(msg);
    } finally {
      setIsBacktesting(false);
      setBacktestProgressLabel(null);
    }
  }, [
    isConnected,
    selectedSymbols,
    studyGranularity,
    fetchRealTickHistory,
    fetchRealCandleHistory,
    fetchSymbolContractRules,
    config,
    accountBalance.balance,
    autoRegulationEnabled,
    sessionFilterEnabled,
    empiricalSlippageFeedbackEnabled,
  ]);

  const toggleAutoRegulation = useCallback((enabled: boolean) => {
    setAutoRegulationEnabled(enabled);
    setStatusMessage(
      enabled
        ? 'Auto-regulação ativa: cada autópsia ajustará suavemente os limiares do ativo (com travas anti-overfitting e drift).'
        : 'Auto-regulação em observação: autópsias continuam sendo registradas, mas parâmetros ficam fixos.'
    );
  }, []);

  const revertAssetLearningToBaseline = useCallback(
    (symbol?: string) => {
      const target = symbol || focusedAssetState.symbol;
      setLearningProfilesBySymbol((prev) => {
        const existing = normalizeLearningProfile(target, prev[target]);
        return {
          ...prev,
          [target]: {
            ...existing,
            status: 'BASELINE',
            offsets: createEmptyAdaptiveOffsets(),
            enabledDirections: createDefaultDirectionToggle(),
            optimalDurationTicks: undefined,
            optimalDurationUnit: undefined,
            optimalDurationValue: undefined,
            blockedUtcSessions: [],
            portfolioScore: 50,
            allocationMultiplier: 1.0,
            empiricalPriorByStrategy: undefined,
            driftAssessment: null,
            updatedAt: new Date().toISOString(),
          },
        };
      });
      setStatusMessage(`Parâmetros de ${target} restaurados para o Baseline original.`);
    },
    [focusedAssetState.symbol]
  );

  const toggleAssetBlockedUtcSession = useCallback(
    (symbol: string, session: ApexUtcSession) => {
      setLearningProfilesBySymbol((prev) => {
        const existing = normalizeLearningProfile(symbol, prev[symbol]);
        const current = existing.blockedUtcSessions ?? [];
        const isBlocked = current.includes(session);
        const nextBlocked = isBlocked
          ? current.filter((s) => s !== session)
          : [...current, session];
        return {
          ...prev,
          [symbol]: {
            ...existing,
            blockedUtcSessions: nextBlocked,
            updatedAt: new Date().toISOString(),
          },
        };
      });
    },
    []
  );

  const resetAssetLearning = useCallback(
    (symbol?: string) => {
      const target = symbol || focusedAssetState.symbol;
      setLearningProfilesBySymbol((prev) => {
        const next = { ...prev };
        delete next[target];
        return next;
      });
      setStudyError(null);
      setStatusMessage(`Memória de aprendizado e autópsias de ${target} zerada.`);
    },
    [focusedAssetState.symbol]
  );

  const resetAllLearning = useCallback(() => {
    setLearningProfilesBySymbol({});
    setStudyError(null);
    setStatusMessage('Histórico de autópsias e calibrações adaptativas zerado.');
  }, []);

  const runAdaptiveStudy = useCallback(
    async (targetSymbol?: string, opts?: { silent?: boolean }) => {
      const sym = targetSymbol || focusedAssetState.symbol;
      const silent = Boolean(opts?.silent);
      if (!sym || !isConnected) {
        if (!silent) {
          setStudyError('Conecte-se à Deriv e selecione um ativo para executar o estudo 70/30.');
        }
        return;
      }
      if (!silent) {
        setIsStudying(true);
        setStudyProgressLabel(
          `Analisando ${sym} (${studyGranularity === 'ticks' ? 'Ticks' : '1m'} 70/30)...`
        );
        setStudyError(null);
      }
      try {
        const existing = normalizeLearningProfile(sym, learningProfilesRef.current[sym]);
        const symRules = await fetchSymbolContractRules(sym);
        const symAssetClass = classifyApexAssetClass(sym);
        const studySpec = computeAdaptiveAssetStudySpec({
          symbol: sym,
          assetClass: symAssetClass,
          supportsRiseFallTicks: symRules.supportsRiseFallTicks,
          supportsRiseFallSeconds: symRules.supportsRiseFallSeconds,
          supportsMultiplier: symRules.supportsMultiplier,
          minSeconds: symRules.minSeconds ?? undefined,
          userGranularity: studyGranularity,
        });
        const effectiveStudyGranularity = studySpec.preferredGranularity;
        const allowedDurationTicks =
          effectiveStudyGranularity === 'ticks' && symRules.supportsRiseFallTicks
            ? getAllowedStudyHorizons(config.durationTicks, symRules)
            : undefined;
        const allowedDurationSeconds =
          (!allowedDurationTicks || allowedDurationTicks.length === 0) &&
          symRules.supportsRiseFallSeconds
            ? getAllowedStudyTimeHorizonsSeconds(symRules)
            : !allowedDurationTicks && symRules.supportsMultiplier
              ? [900, 1800, 3600]
              : undefined;
        let symQuote = payoutQuotesRef.current[sym];
        if (!symQuote && (symRules.supportsRiseFallTicks || symRules.supportsRiseFallSeconds)) {
          const probed = await probePayoutForSymbols([sym]);
          symQuote = probed[sym] ?? payoutQuotesRef.current[sym];
        }
        const payoutOverride = symQuote?.payoutPct;
        const symMetrics = executionMetricsBySymbolRef.current[sym];
        const estStudyDurSec =
          allowedDurationSeconds && allowedDurationSeconds.length > 0
            ? allowedDurationSeconds[0]
            : config.durationTicks;
        const symDrag = computeEmpiricalLatencyDragPct(
          Math.min(config.latencyDragPct, studySpec.recommendedLatencyDragPct),
          symMetrics?.avgLatencyMs,
          symMetrics?.avgSlippageBps,
          symMetrics?.demoTotal ?? 0,
          empiricalSlippageFeedbackEnabled,
          wsRttMsRef.current,
          estStudyDurSec
        );
        const studyOptions = {
          enabledStrategies: existing.enabledStrategies,
          enabledDirections: existing.enabledDirections ?? createDefaultDirectionToggle(),
          payoutPctOverride: payoutOverride,
          callPayoutPctOverride: symQuote?.callPayoutPct,
          putPayoutPctOverride: symQuote?.putPayoutPct,
          latencyDragPctOverride: symDrag.effectiveLatencyDragPct,
          rolloverFilterEnabled: rolloverGuardEnabled && studySpec.applyRolloverGuard,
          allowedDurationTicks:
            allowedDurationTicks && allowedDurationTicks.length > 0
              ? allowedDurationTicks
              : undefined,
          allowedDurationSeconds:
            allowedDurationSeconds && allowedDurationSeconds.length > 0
              ? allowedDurationSeconds
              : undefined,
        };

        let study: ApexWalkForwardStudy;
        let btResult: ApexBacktestResult;

        const targetStudyCount =
          studyHistoryDepth === 'deep' ? studySpec.deepSampleCount : studySpec.standardSampleCount;

        if (effectiveStudyGranularity === 'ticks') {
          if (!silent) {
            setStudyProgressLabel(
              `Baixando ${targetStudyCount.toLocaleString('pt-BR')} ticks de ${sym}...`
            );
          }
          const ticks = await fetchRealTickHistory(sym, targetStudyCount);
          if (ticks.length < 240) {
            if (!silent) {
              setStudyError(
                `Ticks insuficientes para Walk-Forward em ${sym} (${ticks.length}; mínimo 240). Alterne para Velas 1m.`
              );
            }
            return;
          }
          if (!silent) {
            setStudyProgressLabel(
              `Calibrando ${sym} (${ticks.length.toLocaleString('pt-BR')} ticks · 60/40)...`
            );
          }
          study = runAdaptiveTickWalkForwardStudy(
            sym,
            ticks,
            config,
            accountBalance.balance ?? 500,
            studyOptions
          );
          const effectiveStrategies =
            study.promoted && study.recommendedStrategies
              ? study.recommendedStrategies
              : existing.enabledStrategies;
          const effectiveDirections =
            study.promoted && study.recommendedDirections
              ? study.recommendedDirections
              : existing.enabledDirections ?? createDefaultDirectionToggle();
          const studyDuration =
            study.promoted && study.recommendedDurationTicks
              ? study.recommendedDurationTicks
              : config.durationTicks;
          const studyConfig =
            studyDuration === config.durationTicks
              ? config
              : { ...config, durationTicks: studyDuration };
          const studyHorizonSec = getStudyHorizonSeconds(study);
          btResult = runApexTickBacktest(
            sym,
            ticks,
            studyConfig,
            accountBalance.balance ?? 500,
            study.promoted ? study.candidateOffsets : undefined,
            {
              ...studyOptions,
              horizonSeconds: studyHorizonSec,
              enabledStrategies: effectiveStrategies,
              enabledDirections: effectiveDirections,
              blockedUtcSessions: study.recommendedBlockedUtcSessions ?? [],
              sessionFilterEnabled,
            }
          );
        } else {
          if (!silent) {
            setStudyProgressLabel(
              `Baixando até ${targetStudyCount.toLocaleString('pt-BR')} velas 1m de ${sym} (${studySpec.executionModeNote})...`
            );
          }
          const candles = await fetchRealCandleHistory(sym, targetStudyCount, (loaded, total) => {
            if (!silent) {
              setStudyProgressLabel(
                `Baixando ${loaded.toLocaleString('pt-BR')}/${total.toLocaleString('pt-BR')} velas 1m de ${sym}...`
              );
            }
          });
          if (candles.length < 180) {
            if (!silent) {
              setStudyError(
                `Histórico insuficiente para Walk-Forward em ${sym} (${candles.length} velas; mínimo 180).`
              );
            }
            return;
          }
          if (!silent) {
            setStudyProgressLabel(
              `Calibrando ${sym} (${candles.length.toLocaleString('pt-BR')} velas 1m · 60/40)...`
            );
          }
          study = runAdaptiveWalkForwardStudy(
            sym,
            candles,
            config,
            accountBalance.balance ?? 500,
            studyOptions
          );
          const effectiveStrategies =
            study.promoted && study.recommendedStrategies
              ? study.recommendedStrategies
              : existing.enabledStrategies;
          const effectiveDirections =
            study.promoted && study.recommendedDirections
              ? study.recommendedDirections
              : existing.enabledDirections ?? createDefaultDirectionToggle();
          const studyDuration =
            study.promoted && study.recommendedDurationTicks
              ? study.recommendedDurationTicks
              : config.durationTicks;
          const studyConfig =
            studyDuration === config.durationTicks
              ? config
              : { ...config, durationTicks: studyDuration };
          const studyHorizonSec = getStudyHorizonSeconds(study);
          btResult = runApexMicroBacktest(
            sym,
            candles,
            studyConfig,
            accountBalance.balance ?? 500,
            study.promoted ? study.candidateOffsets : undefined,
            {
              ...studyOptions,
              horizonSeconds: studyHorizonSec,
              enabledStrategies: effectiveStrategies,
              enabledDirections: effectiveDirections,
              blockedUtcSessions: study.recommendedBlockedUtcSessions ?? [],
              sessionFilterEnabled,
            }
          );
        }

        autoCalibratedOnceSetRef.current.add(sym);
        setBacktestResultsBySymbol((prev) => ({ ...prev, [sym]: btResult }));
        setLearningProfilesBySymbol((prev) => {
          const prevProfile = normalizeLearningProfile(sym, prev[sym]);
          const liveAutopsies = prevProfile.recentAutopsies.filter((a) => a.source === 'LIVE');
          const merged = mergeLiveAutopsiesIntoStudyProfile(study, liveAutopsies);
          const nextStrategies =
            study.promoted && study.recommendedStrategies
              ? study.recommendedStrategies
              : prevProfile.enabledStrategies;
          const nextDirections =
            study.promoted && study.recommendedDirections
              ? study.recommendedDirections
              : prevProfile.enabledDirections ?? createDefaultDirectionToggle();
          const nextOptimalTicks =
            study.promoted &&
            study.recommendedDurationTicks &&
            (!study.recommendedDurationUnit || study.recommendedDurationUnit === 't')
              ? study.recommendedDurationTicks
              : undefined;
          const nextOptimalUnit = study.recommendedDurationUnit;
          const nextOptimalValue =
            study.recommendedDurationUnit && study.recommendedDurationUnit !== 't'
              ? study.recommendedDurationValue
              : study.promoted
                ? study.recommendedDurationValue
                : undefined;
          const nextBlockedSessions =
            study.promoted && study.recommendedBlockedUtcSessions
              ? study.recommendedBlockedUtcSessions
              : prevProfile.blockedUtcSessions ?? [];
          const preserveLiveOffsets = !study.promoted && hasActiveAdaptiveOffsets(prevProfile.offsets);
          return {
            ...prev,
            [sym]: {
              symbol: sym,
              status: study.promoted
                ? 'OOS_VALIDATED'
                : preserveLiveOffsets
                  ? 'LEARNING_LIVE'
                  : 'BASELINE',
              offsets: study.promoted
                ? study.candidateOffsets
                : prevProfile.offsets,
              enabledStrategies: nextStrategies,
              enabledDirections: nextDirections,
              optimalDurationTicks: nextOptimalTicks,
              optimalDurationUnit: nextOptimalUnit,
              optimalDurationValue: nextOptimalValue,
              blockedUtcSessions: nextBlockedSessions,
              portfolioScore: study.portfolioScore ?? 45,
              allocationMultiplier: study.allocationMultiplier ?? 0.5,
              empiricalPriorByStrategy: study.empiricalPriorByStrategy,
              featureBuckets: merged.featureBuckets,
              causeStats: merged.causeStats,
              totalAutopsies: merged.totalAutopsies,
              wins: merged.wins,
              losses: merged.losses,
              draws: merged.draws,
              lastStudy: study,
              driftAssessment: null,
              recentAutopsies: merged.recentAutopsies,
              updatedAt: study.analyzedAt,
            },
          };
        });

        let autoDisarmNote = '';
        if (autoDisarmNegativeOos && isStudyOosNegativeForAutoDisarm(study)) {
          setArmedSymbols((prev) => prev.filter((s) => s !== sym));
          autoDisarmNote = ' · Desarmado auto (OOS negativo)';
        }

        setStatusMessage(
          silent
            ? `Autocalibragem concluída em ${sym} (${formatApexDuration(
                study.recommendedDurationValue ?? config.durationTicks,
                study.recommendedDurationUnit ?? 't'
              )}): ${study.promoted ? 'Parâmetros OOS promovidos' : 'Baseline validado'}${autoDisarmNote}.`
            : `${study.promotionReason}${autoDisarmNote}`
        );
      } catch (err) {
        if (!silent) {
          const msg = err instanceof Error ? err.message : 'Erro ao executar estudo adaptativo.';
          setStudyError(msg);
        }
      } finally {
        if (!silent) {
          setIsStudying(false);
          setStudyProgressLabel(null);
        }
      }
    },
    [
      focusedAssetState.symbol,
      isConnected,
      studyGranularity,
      studyHistoryDepth,
      fetchRealTickHistory,
      fetchRealCandleHistory,
      fetchSymbolContractRules,
      probePayoutForSymbols,
      config,
      accountBalance.balance,
      sessionFilterEnabled,
      rolloverGuardEnabled,
      autoDisarmNegativeOos,
      empiricalSlippageFeedbackEnabled,
    ]
  );

  const runAllAdaptiveStudies = useCallback(async () => {
    if (!isConnected || selectedSymbols.length === 0) {
      setStudyError('Conecte-se à Deriv com pelo menos 1 ativo no radar.');
      return;
    }
    setIsStudying(true);
    setStudyError(null);

    type PendingStudyItem = {
      sym: string;
      rawStudy: ApexWalkForwardStudy;
      ticks?: TickData[];
      candles?: CandleData[];
      studyOptions: {
        enabledStrategies: ApexStrategyToggle;
        enabledDirections: ApexDirectionToggle;
        payoutPctOverride?: number;
        callPayoutPctOverride?: number;
        putPayoutPctOverride?: number;
        latencyDragPctOverride?: number;
      };
    };

    try {
      const pendingItems: PendingStudyItem[] = [];

      // Passo 1: coleta séries e executa Walk-Forward 60/40 individual por ativo (adaptado às regras Deriv)
      for (let i = 0; i < selectedSymbols.length; i++) {
        const sym = selectedSymbols[i];
        setStudyProgressLabel(`${sym} (${i + 1}/${selectedSymbols.length})...`);
        const existing = normalizeLearningProfile(sym, learningProfilesRef.current[sym]);
        const symRules = await fetchSymbolContractRules(sym);
        const symAssetClass = classifyApexAssetClass(sym);
        const studySpec = computeAdaptiveAssetStudySpec({
          symbol: sym,
          assetClass: symAssetClass,
          supportsRiseFallTicks: symRules.supportsRiseFallTicks,
          supportsRiseFallSeconds: symRules.supportsRiseFallSeconds,
          supportsMultiplier: symRules.supportsMultiplier,
          minSeconds: symRules.minSeconds ?? undefined,
          userGranularity: studyGranularity,
        });
        const effectiveStudyGranularity = studySpec.preferredGranularity;
        const allowedDurationTicks =
          effectiveStudyGranularity === 'ticks' && symRules.supportsRiseFallTicks
            ? getAllowedStudyHorizons(config.durationTicks, symRules)
            : undefined;
        const allowedDurationSeconds =
          (!allowedDurationTicks || allowedDurationTicks.length === 0) &&
          symRules.supportsRiseFallSeconds
            ? getAllowedStudyTimeHorizonsSeconds(symRules)
            : !allowedDurationTicks && symRules.supportsMultiplier
              ? [900, 1800, 3600]
              : undefined;
        let symQuote = payoutQuotesRef.current[sym];
        if (!symQuote && (symRules.supportsRiseFallTicks || symRules.supportsRiseFallSeconds)) {
          const probed = await probePayoutForSymbols([sym]);
          symQuote = probed[sym] ?? payoutQuotesRef.current[sym];
        }
        const payoutOverride = symQuote?.payoutPct;
        const symMetrics = executionMetricsBySymbolRef.current[sym];
        const estStudyDurSec =
          allowedDurationSeconds && allowedDurationSeconds.length > 0
            ? allowedDurationSeconds[0]
            : config.durationTicks;
        const symDrag = computeEmpiricalLatencyDragPct(
          Math.min(config.latencyDragPct, studySpec.recommendedLatencyDragPct),
          symMetrics?.avgLatencyMs,
          symMetrics?.avgSlippageBps,
          symMetrics?.demoTotal ?? 0,
          empiricalSlippageFeedbackEnabled,
          wsRttMsRef.current,
          estStudyDurSec
        );
        const studyOptions = {
          enabledStrategies: existing.enabledStrategies,
          enabledDirections: existing.enabledDirections ?? createDefaultDirectionToggle(),
          payoutPctOverride: payoutOverride,
          callPayoutPctOverride: symQuote?.callPayoutPct,
          putPayoutPctOverride: symQuote?.putPayoutPct,
          latencyDragPctOverride: symDrag.effectiveLatencyDragPct,
          rolloverFilterEnabled: rolloverGuardEnabled && studySpec.applyRolloverGuard,
          allowedDurationTicks:
            allowedDurationTicks && allowedDurationTicks.length > 0
              ? allowedDurationTicks
              : undefined,
          allowedDurationSeconds:
            allowedDurationSeconds && allowedDurationSeconds.length > 0
              ? allowedDurationSeconds
              : undefined,
        };

        const batchTargetCount =
          studyHistoryDepth === 'deep' ? studySpec.deepSampleCount : studySpec.standardSampleCount;

        if (effectiveStudyGranularity === 'ticks') {
          setStudyProgressLabel(
            `${sym} (${i + 1}/${selectedSymbols.length}) · ${Math.round(batchTargetCount / 1000)}k ticks...`
          );
          const ticks = await fetchRealTickHistory(sym, batchTargetCount);
          if (ticks.length < 240) continue;
          const rawStudy = runAdaptiveTickWalkForwardStudy(
            sym,
            ticks,
            config,
            accountBalance.balance ?? 500,
            studyOptions
          );
          pendingItems.push({ sym, rawStudy, ticks, studyOptions });
        } else {
          setStudyProgressLabel(
            `${sym} (${i + 1}/${selectedSymbols.length}) · até ${batchTargetCount.toLocaleString('pt-BR')} velas 1m...`
          );
          const candles = await fetchRealCandleHistory(sym, batchTargetCount, (loaded, total) => {
            setStudyProgressLabel(
              `${sym} (${i + 1}/${selectedSymbols.length}) · ${loaded.toLocaleString('pt-BR')}/${total.toLocaleString('pt-BR')} velas 1m...`
            );
          });
          if (candles.length < 180) continue;
          const rawStudy = runAdaptiveWalkForwardStudy(
            sym,
            candles,
            config,
            accountBalance.balance ?? 500,
            studyOptions
          );
          pendingItems.push({ sym, rawStudy, candles, studyOptions });
        }
      }

      if (pendingItems.length === 0) {
        setStudyError('Nenhum ativo possuía histórico suficiente para validação 70/30.');
        return;
      }

      // Passo 2: Correção Holm-Bonferroni em lote sobre a família do Radar (até 8 ativos)
      setStudyProgressLabel('Aplicando correção Holm-Bonferroni global...');
      const batchValidatedStudies = applyBatchHolmBonferroni(
        pendingItems.map((p) => p.rawStudy)
      );

      let promotedCount = 0;
      let totalFamilyTests = 0;
      const nextBacktests: Record<string, ApexBacktestResult> = {};
      const committedPairs: Array<{ sym: string; study: ApexWalkForwardStudy }> = [];

      for (let i = 0; i < pendingItems.length; i++) {
        const item = pendingItems[i];
        const study = batchValidatedStudies[i] ?? item.rawStudy;
        totalFamilyTests = study.batchMultipleTestsCount ?? totalFamilyTests + study.multipleTestsCount;
        if (study.promoted) promotedCount += 1;

        const effectiveStrategies =
          study.promoted && study.recommendedStrategies
            ? study.recommendedStrategies
            : item.studyOptions.enabledStrategies;
        const effectiveDirections =
          study.promoted && study.recommendedDirections
            ? study.recommendedDirections
            : item.studyOptions.enabledDirections;
        const studyDuration =
          study.promoted && study.recommendedDurationTicks
            ? study.recommendedDurationTicks
            : config.durationTicks;
        const studyConfig =
          studyDuration === config.durationTicks
            ? config
            : { ...config, durationTicks: studyDuration };
        const btOpts = {
          ...item.studyOptions,
          horizonSeconds: getStudyHorizonSeconds(study),
          enabledStrategies: effectiveStrategies,
          enabledDirections: effectiveDirections,
          blockedUtcSessions: study.recommendedBlockedUtcSessions ?? [],
          sessionFilterEnabled,
        };

        const btResult = item.ticks
          ? runApexTickBacktest(
              item.sym,
              item.ticks,
              studyConfig,
              accountBalance.balance ?? 500,
              study.promoted ? study.candidateOffsets : undefined,
              btOpts
            )
          : runApexMicroBacktest(
              item.sym,
              item.candles ?? [],
              studyConfig,
              accountBalance.balance ?? 500,
              study.promoted ? study.candidateOffsets : undefined,
              btOpts
            );

        autoCalibratedOnceSetRef.current.add(item.sym);
        nextBacktests[item.sym] = btResult;
        committedPairs.push({ sym: item.sym, study });
      }

      setBacktestResultsBySymbol((prev) => ({ ...prev, ...nextBacktests }));
      setLearningProfilesBySymbol((prev) => {
        const next = { ...prev };
        for (const { sym, study } of committedPairs) {
          const prevProfile = normalizeLearningProfile(sym, next[sym]);
          const liveAutopsies = prevProfile.recentAutopsies.filter((a) => a.source === 'LIVE');
          const merged = mergeLiveAutopsiesIntoStudyProfile(study, liveAutopsies);
          const nextStrategies =
            study.promoted && study.recommendedStrategies
              ? study.recommendedStrategies
              : prevProfile.enabledStrategies;
          const nextDirections =
            study.promoted && study.recommendedDirections
              ? study.recommendedDirections
              : prevProfile.enabledDirections ?? createDefaultDirectionToggle();
          const nextOptimalTicks =
            study.promoted &&
            study.recommendedDurationTicks &&
            (!study.recommendedDurationUnit || study.recommendedDurationUnit === 't')
              ? study.recommendedDurationTicks
              : undefined;
          const nextOptimalUnit = study.recommendedDurationUnit;
          const nextOptimalValue =
            study.recommendedDurationUnit && study.recommendedDurationUnit !== 't'
              ? study.recommendedDurationValue
              : study.promoted
                ? study.recommendedDurationValue
                : undefined;
          const nextBlockedSessions =
            study.promoted && study.recommendedBlockedUtcSessions
              ? study.recommendedBlockedUtcSessions
              : prevProfile.blockedUtcSessions ?? [];
          const preserveLiveOffsets = !study.promoted && hasActiveAdaptiveOffsets(prevProfile.offsets);
          next[sym] = {
            symbol: sym,
            status: study.promoted
              ? 'OOS_VALIDATED'
              : preserveLiveOffsets
                ? 'LEARNING_LIVE'
                : 'BASELINE',
            offsets: study.promoted
              ? study.candidateOffsets
              : prevProfile.offsets,
            enabledStrategies: nextStrategies,
            enabledDirections: nextDirections,
            optimalDurationTicks: nextOptimalTicks,
            optimalDurationUnit: nextOptimalUnit,
            optimalDurationValue: nextOptimalValue,
            blockedUtcSessions: nextBlockedSessions,
            portfolioScore: study.portfolioScore ?? 45,
            allocationMultiplier: study.allocationMultiplier ?? 0.5,
            empiricalPriorByStrategy: study.empiricalPriorByStrategy,
            featureBuckets: merged.featureBuckets,
            causeStats: merged.causeStats,
            totalAutopsies: merged.totalAutopsies,
            wins: merged.wins,
            losses: merged.losses,
            draws: merged.draws,
            lastStudy: study,
            driftAssessment: null,
            recentAutopsies: merged.recentAutopsies,
            updatedAt: study.analyzedAt,
          };
        }
        return next;
      });

      let disarmedCount = 0;
      if (autoDisarmNegativeOos) {
        const negativeSymbols = new Set(
          committedPairs
            .filter(({ study }) => isStudyOosNegativeForAutoDisarm(study))
            .map(({ sym }) => sym)
        );
        if (negativeSymbols.size > 0) {
          disarmedCount = negativeSymbols.size;
          setArmedSymbols((prev) => prev.filter((s) => !negativeSymbols.has(s)));
        }
      }

      const disarmMsg =
        disarmedCount > 0 ? ` · ${disarmedCount} desarmado(s) por OOS negativo` : '';
      setStatusMessage(
        `Estudo 60/40 em lote concluído em ${committedPairs.length} ativo(s) · Holm-Bonferroni global (${totalFamilyTests} testes): ${promotedCount} promovido(s)${disarmMsg}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao executar estudo multi-ativo.';
      setStudyError(msg);
    } finally {
      setIsStudying(false);
      setStudyProgressLabel(null);
    }
  }, [
    isConnected,
    selectedSymbols,
    studyGranularity,
    studyHistoryDepth,
    fetchRealTickHistory,
    fetchRealCandleHistory,
    fetchSymbolContractRules,
    probePayoutForSymbols,
    config,
    accountBalance.balance,
    sessionFilterEnabled,
    rolloverGuardEnabled,
    autoDisarmNegativeOos,
    empiricalSlippageFeedbackEnabled,
  ]);

  // 1) Recalibração Agendada em Segundo Plano (Rolling Walk-Forward 30/45/60m)
  useEffect(() => {
    if (!isConnected || autoRecalibrationIntervalMin <= 0 || selectedSymbols.length === 0) {
      setNextAutoRecalibrationAt(null);
      return;
    }
    const intervalMs = autoRecalibrationIntervalMin * 60_000;
    const updateNextLabel = () => {
      const nextMs = lastAutoRecalMsRef.current + intervalMs;
      setNextAutoRecalibrationAt(new Date(nextMs).toISOString());
    };
    updateNextLabel();

    const timer = window.setInterval(() => {
      if (isStudying || isScanningBroker || isBacktesting) return;
      const now = Date.now();
      if (now - lastAutoRecalMsRef.current >= intervalMs) {
        lastAutoRecalMsRef.current = now;
        setLastAutoRecalibrationAt(new Date(now).toISOString());
        updateNextLabel();
        setStatusMessage(
          `Rolling Walk-Forward (${autoRecalibrationIntervalMin}m): recalibrando ${selectedSymbols.length} ativo(s) em segundo plano...`
        );
        void runAllAdaptiveStudies();
      } else {
        updateNextLabel();
      }
    }, 20_000);

    return () => window.clearInterval(timer);
  }, [
    isConnected,
    autoRecalibrationIntervalMin,
    selectedSymbols.length,
    isStudying,
    isScanningBroker,
    isBacktesting,
    runAllAdaptiveStudies,
  ]);

  // 2) Recalibração Automática imediata ao detectar Drift em qualquer ativo monitorado
  useEffect(() => {
    if (!isConnected || !autoRecalibrateOnDrift || isStudying || isScanningBroker || isBacktesting) {
      return;
    }
    const now = Date.now();
    const cooldownMs = 10 * 60_000;
    const driftedSymbol = selectedSymbols.find((sym) => {
      const p = learningProfilesBySymbol[sym];
      if (!p || p.status !== 'DRIFT_PAUSED') return false;
      const lastAttempt = lastDriftRecalMsBySymbolRef.current[sym] ?? 0;
      return now - lastAttempt >= cooldownMs;
    });
    if (!driftedSymbol) return;

    lastDriftRecalMsBySymbolRef.current[driftedSymbol] = now;
    setLastAutoRecalibrationAt(new Date(now).toISOString());
    setStatusMessage(
      `Drift detectado em ${driftedSymbol}: disparando recalibração Walk-Forward 70/30 automática...`
    );
    void runAdaptiveStudy(driftedSymbol);
  }, [
    isConnected,
    autoRecalibrateOnDrift,
    isStudying,
    isScanningBroker,
    isBacktesting,
    selectedSymbols,
    learningProfilesBySymbol,
    runAdaptiveStudy,
  ]);

  // 2b) Meta-Auditor Estatístico Autônomo v7.0 ("Meditar -> Validar OOS Profundo -> Auto-Promover & Auto-Rodízio")
  const runMetaAuditNow = useCallback(
    (trigger: ApexMetaAuditReport['trigger'] = 'MANUAL') => {
      const droughtMap: Record<string, ApexDroughtRelaxationState> = {};
      const shiftMap: Record<string, ApexRegimeShiftState> = {};
      const payoutMap: Record<string, number | undefined> = {};
      const ticksMap: Record<string, TickData[]> = {};

      for (const st of assetStates) {
        droughtMap[st.symbol] = st.droughtRelaxation;
        shiftMap[st.symbol] = st.regimeShift;
        payoutMap[st.symbol] = st.effectivePayoutPct;
        const deep = deepTickHistoryBySymbolRef.current[st.symbol] ?? [];
        const live = seriesBySymbolRef.current[st.symbol] ?? [];
        ticksMap[st.symbol] = deep.length >= live.length ? deep : live;
      }

      const stakeLookup: Record<string, number> = {};
      for (const row of ledgerRef.current) {
        stakeLookup[`aut_${row.id}`] = row.stake;
      }

      const openSymbols =
        mode === 'SHADOW'
          ? Object.keys(openShadowPositionsRef.current)
          : ledgerRef.current
              .filter((e) => e.mode === 'DEMO_LIVE' && e.status === 'open')
              .map((e) => e.symbol);

      // Candidatos limpos para Auto-Rodízio de ativos mortos/ruidosos (prioriza Scanner Top 8, fallback Volatility)
      const currentSet = new Set(selectedSymbolsRef.current);
      const scannedCandidates = brokerScanResults
        .filter((r) => !currentSet.has(r.symbol) && !isAsymmetricSpikeSymbol(r.symbol))
        .sort((a, b) => b.rankingScore - a.rankingScore)
        .map((r) => ({
          symbol: r.symbol,
          rankingScore: r.rankingScore,
          portfolioScore: r.portfolioScore,
        }));
      const seenCand = new Set(scannedCandidates.map((c) => c.symbol));
      const fallbackCandidates = CLEAN_VOLATILITY_FALLBACK_POOL.filter(
        (sym) => !currentSet.has(sym) && !seenCand.has(sym)
      ).map((sym, idx) => ({
        symbol: sym,
        rankingScore: 40 - idx,
        portfolioScore: 50,
      }));
      const replacementCandidates = [...scannedCandidates, ...fallbackCandidates];

      const report = runAutonomousMetaAudit({
        trigger,
        symbols: selectedSymbolsRef.current,
        profilesBySymbol: learningProfilesRef.current,
        vetoFunnelBySymbol: vetoFunnelRef.current,
        droughtStateBySymbol: droughtMap,
        regimeShiftBySymbol: shiftMap,
        ticksBySymbol: ticksMap,
        payoutPctBySymbol: payoutMap,
        config: configRef.current,
        autoApplyEnabled: metaAuditorAutoApply,
        autoRotateDeadAssets,
        replacementCandidates,
        openSymbols,
        stakeLookupByAutopsyId: stakeLookup,
      });

      const appliedProposals = report.proposals.filter((p) => p.status === 'APPLIED');
      if (appliedProposals.length > 0) {
        const recalTargets: string[] = [];
        const swapProposals = appliedProposals.filter(
          (p) => p.kind === 'SWAP_DEAD_ASSET' && p.swapReplacementSymbol
        );
        const profileProposals = appliedProposals.filter((p) => p.kind !== 'SWAP_DEAD_ASSET');

        if (profileProposals.length > 0) {
          setLearningProfilesBySymbol((prev) => {
            const next = { ...prev };
            for (const prop of profileProposals) {
              const base = normalizeLearningProfile(prop.symbol, next[prop.symbol]);
              const nextOffsets = prop.offsetDelta
                ? clampAdaptiveOffsets({
                    ofiMinOffset: base.offsets.ofiMinOffset + (prop.offsetDelta.ofiMinOffset ?? 0),
                    zTrendMinOffset:
                      base.offsets.zTrendMinOffset + (prop.offsetDelta.zTrendMinOffset ?? 0),
                    zTrendMaxOffset:
                      base.offsets.zTrendMaxOffset + (prop.offsetDelta.zTrendMaxOffset ?? 0),
                    zRevertMinOffset:
                      base.offsets.zRevertMinOffset + (prop.offsetDelta.zRevertMinOffset ?? 0),
                    volRatioMaxOffset:
                      base.offsets.volRatioMaxOffset + (prop.offsetDelta.volRatioMaxOffset ?? 0),
                    vrEdgeMinOffset:
                      base.offsets.vrEdgeMinOffset + (prop.offsetDelta.vrEdgeMinOffset ?? 0),
                  })
                : base.offsets;
              const nextStrategies = prop.strategyTogglePatch
                ? { ...base.enabledStrategies, ...prop.strategyTogglePatch }
                : base.enabledStrategies;
              const nextDirections = prop.directionTogglePatch
                ? {
                    ...(base.enabledDirections ?? createDefaultDirectionToggle()),
                    ...prop.directionTogglePatch,
                  }
                : base.enabledDirections;

              next[prop.symbol] = {
                ...base,
                status:
                  base.status === 'OOS_VALIDATED'
                    ? 'OOS_VALIDATED'
                    : hasActiveAdaptiveOffsets(nextOffsets)
                      ? 'LEARNING_LIVE'
                      : base.status,
                offsets: nextOffsets,
                enabledStrategies: nextStrategies,
                enabledDirections: nextDirections,
                updatedAt: report.timestamp,
              };

              if (prop.requestRecalibration) {
                recalTargets.push(prop.symbol);
              }
            }
            return next;
          });
        }

        // Auto-Rodízio de ativo morto/ruidoso (v7.0): troca o símbolo no Radar e enfileira calibragem do substituto
        for (const swap of swapProposals) {
          const deadSym = swap.symbol;
          const freshSym = swap.swapReplacementSymbol!;
          if (openSymbols.includes(deadSym) || selectedSymbolsRef.current.includes(freshSym)) continue;
          setSelectedSymbolsState((prev) =>
            prev.map((s) => (s === deadSym ? freshSym : s)).slice(0, MAX_APEX_WATCHED_ASSETS)
          );
          setArmedSymbols((prev) =>
            prev.includes(deadSym)
              ? Array.from(new Set([...prev.filter((s) => s !== deadSym), freshSym]))
              : prev
          );
          delete vetoFunnelRef.current[deadSym];
          setVetoFunnelBySymbol({ ...vetoFunnelRef.current });
          lastTradeMsBySymbolRef.current[freshSym] = Date.now();
          idleTicksBySymbolRef.current[freshSym] = 0;
          if (!pendingCalibrationQueueRef.current.includes(freshSym)) {
            pendingCalibrationQueueRef.current.push(freshSym);
          }
        }

        // Dispara recalibragem em Ticks para ativos com quebra rápida de regime (fila real + cooldown independente de 5 min)
        if (isConnected && recalTargets.length > 0) {
          const now = Date.now();
          const eligibleRecals = recalTargets.filter(
            (s) => now - (lastFastShiftRecalMsBySymbolRef.current[s] ?? 0) >= 5 * 60_000
          );
          if (eligibleRecals.length > 0) {
            const firstRecal = eligibleRecals[0];
            for (const extra of eligibleRecals.slice(1)) {
              if (!pendingCalibrationQueueRef.current.includes(extra)) {
                pendingCalibrationQueueRef.current.push(extra);
              }
            }
            if (!isStudying && !isScanningBroker && !isBacktesting) {
              lastFastShiftRecalMsBySymbolRef.current[firstRecal] = now;
              setLastAutoRecalibrationAt(new Date(now).toISOString());
              void runAdaptiveStudy(firstRecal, { silent: true });
            } else if (!pendingCalibrationQueueRef.current.includes(firstRecal)) {
              pendingCalibrationQueueRef.current.push(firstRecal);
            }
          }
        }
      }

      setLatestMetaAudit(report);
      setMetaAuditHistory((prev) => [report, ...prev].slice(0, 12));
      if (trigger === 'MANUAL' || appliedProposals.length > 0) {
        setStatusMessage(report.summary);
      }
      return report;
    },
    [
      assetStates,
      mode,
      brokerScanResults,
      metaAuditorAutoApply,
      autoRotateDeadAssets,
      isConnected,
      isStudying,
      isScanningBroker,
      isBacktesting,
      runAdaptiveStudy,
    ]
  );

  // Auto-disparo 1: Meta-Auditoria a cada bloco de 4 trades resolvidos ao vivo (4, 8, 12...)
  useEffect(() => {
    const totalResolved = sessionStats.totalTrades;
    if (totalResolved >= 4 && totalResolved - lastMetaAuditLiveCountRef.current >= 4) {
      lastMetaAuditLiveCountRef.current = totalResolved;
      runMetaAuditNow('AUTO_BLOCK');
    }
  }, [sessionStats.totalTrades, runMetaAuditNow]);

  // Auto-disparo 2: Resposta rápida a quebra de regime (SHIFT_DETECTED) ou seca prolongada de funil
  // v7.0: Cooldown GLOBAL de 3 min entre auditorias REGIME_SHIFT + 5 min por ativo (elimina spam rotativo entre símbolos)
  useEffect(() => {
    if (!isRunning || !isConnected || isStudying || isScanningBroker || isBacktesting) return;
    const now = Date.now();

    const globalRegimeShiftReady = now - lastGlobalRegimeShiftAuditMsRef.current >= 3 * 60_000;
    const shiftedAsset = globalRegimeShiftReady
      ? assetStates.find((a) => {
          if (!a.isArmed || a.regimeShift.severity !== 'SHIFT_DETECTED') return false;
          const lastAuditMs = lastFastShiftAuditMsBySymbolRef.current[a.symbol] ?? 0;
          if (now - lastAuditMs < 5 * 60_000) return false;
          if (a.regimeShift.shiftType === 'EDGE_DECAY_FAST') {
            const currentSymTrades = a.sessionTrades;
            const prevAuditedTrades = lastFastShiftTradeCountBySymbolRef.current[a.symbol] ?? -1;
            if (currentSymTrades <= prevAuditedTrades) return false;
          }
          return true;
        })
      : undefined;
    if (shiftedAsset) {
      lastGlobalRegimeShiftAuditMsRef.current = now;
      lastFastShiftAuditMsBySymbolRef.current[shiftedAsset.symbol] = now;
      lastFastShiftTradeCountBySymbolRef.current[shiftedAsset.symbol] =
        shiftedAsset.sessionTrades;
      runMetaAuditNow('REGIME_SHIFT');
      return;
    }

    // Checagem de funil estrangulado (seca >= 90s e >= 120 vetos sem trades)
    const runningSec = Math.floor((now - runningStartedAtMsRef.current) / 1000);
    if (
      runningSec >= 90 &&
      sessionStats.totalTrades === 0 &&
      now - lastStarvationAuditMsRef.current >= 3 * 60_000
    ) {
      const anyStarved = assetStates.some((a) => {
        const totalV = Object.values(a.vetoCounts).reduce((s, n) => s + (n ?? 0), 0);
        return a.isArmed && totalV >= 120;
      });
      if (anyStarved) {
        lastStarvationAuditMsRef.current = now;
        runMetaAuditNow('STARVATION');
      }
    }
  }, [
    isRunning,
    isConnected,
    isStudying,
    isScanningBroker,
    isBacktesting,
    assetStates,
    sessionStats.totalTrades,
    runMetaAuditNow,
  ]);

  // 3) Autocalibragem automática ao escolher novos ativos (ou ativos ainda sem estudo 70/30)
  useEffect(() => {
    if (
      !isConnected ||
      !autoCalibrateOnAssetSelect ||
      isStudying ||
      isScanningBroker ||
      isBacktesting ||
      selectedSymbols.length === 0
    ) {
      return;
    }

    const STALE_STUDY_MS = 60 * 60_000;
    const now = Date.now();
    for (const sym of selectedSymbols) {
      if (autoCalibratedOnceSetRef.current.has(sym)) continue;
      const existing = learningProfilesRef.current[sym];
      const studiedAtMs = existing?.lastStudy?.analyzedAt
        ? new Date(existing.lastStudy.analyzedAt).getTime()
        : 0;
      const hasFreshStudy = Number.isFinite(studiedAtMs) && now - studiedAtMs < STALE_STUDY_MS;
      if (!hasFreshStudy && !pendingCalibrationQueueRef.current.includes(sym)) {
        pendingCalibrationQueueRef.current.push(sym);
      } else if (hasFreshStudy) {
        autoCalibratedOnceSetRef.current.add(sym);
      }
    }

    if (
      pendingCalibrationQueueRef.current.length === 0 ||
      isDrainingCalibrationQueueRef.current
    ) {
      return;
    }

    let cancelled = false;
    isDrainingCalibrationQueueRef.current = true;

    void (async () => {
      try {
        while (!cancelled && pendingCalibrationQueueRef.current.length > 0) {
          const sym = pendingCalibrationQueueRef.current.shift();
          if (!sym) continue;
          if (!selectedSymbols.includes(sym)) continue;

          calibratingSymbolsRef.current = { ...calibratingSymbolsRef.current, [sym]: true };
          setCalibratingSymbols((prev) => ({ ...prev, [sym]: true }));
          setStatusMessage(
            `Autocalibrando ${sym}: validando regras Deriv, payout real e estudo Walk-Forward 70/30...`
          );

          try {
            await fetchSymbolContractRules(sym);
            await probePayoutForSymbols([sym]);
            await runAdaptiveStudy(sym, { silent: true });
          } finally {
            autoCalibratedOnceSetRef.current.add(sym);
            const nextMap = { ...calibratingSymbolsRef.current };
            delete nextMap[sym];
            calibratingSymbolsRef.current = nextMap;
            setCalibratingSymbols((prev) => {
              const copy = { ...prev };
              delete copy[sym];
              return copy;
            });
          }
        }
      } finally {
        isDrainingCalibrationQueueRef.current = false;
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    isConnected,
    autoCalibrateOnAssetSelect,
    isStudying,
    isScanningBroker,
    isBacktesting,
    selectedSymbols,
    fetchSymbolContractRules,
    probePayoutForSymbols,
    runAdaptiveStudy,
  ]);

  // 4) Caçador de Oportunidades em Segundo Plano v8.0:
  // Mantém o ranking `brokerScanResults` sempre vivo com candidatos limpos de Volatility fora do Radar atual,
  // garantindo que o Auto-Rodízio (SWAP_DEAD_ASSET) tenha substitutos frescos com score OOS real.
  const runOpportunityHuntNow = useCallback(async () => {
    if (
      !isConnected ||
      isHuntingOpportunitiesRef.current ||
      isScanningBroker ||
      isStudying ||
      isBacktesting
    ) {
      return;
    }
    const currentSet = new Set(selectedSymbolsRef.current);
    const probePool = CLEAN_VOLATILITY_FALLBACK_POOL.filter((s) => !currentSet.has(s)).slice(0, 6);
    if (probePool.length === 0) return;

    isHuntingOpportunitiesRef.current = true;
    lastOpportunityHuntMsRef.current = Date.now();
    setIsHuntingOpportunities(true);
    try {
      const freshSummaries: ApexBrokerScanResult[] = [];
      for (const sym of probePool) {
        try {
          const ticks = await fetchRealTickHistory(sym, 1200);
          if (ticks.length < 240) continue;
          const quote = payoutQuotesRef.current[sym];
          const study = runAdaptiveTickWalkForwardStudy(
            sym,
            ticks,
            configRef.current,
            accountBalance.balance ?? 500,
            {
              enabledStrategies: { IMPULSE_CONTINUATION: true, SNAPBACK_REVERSION: true },
              enabledDirections: createDefaultDirectionToggle(),
              payoutPctOverride: quote?.payoutPct,
              callPayoutPctOverride: quote?.callPayoutPct,
              putPayoutPctOverride: quote?.putPayoutPct,
            }
          );
          const oos = study.promoted ? study.adaptiveOOS : study.baselineOOS;
          const rankingScore = scoreWalkForwardCandidateForRanking(study);
          const meta = assetMetaMap[sym];
          freshSummaries.push({
            symbol: sym,
            label: meta?.label || sym,
            assetClass: classifyApexAssetClass(sym),
            rankingScore,
            portfolioScore: study.portfolioScore ?? 50,
            allocationMultiplier: study.allocationMultiplier ?? 1.0,
            promoted: study.promoted,
            oosTrades: oos.totalTrades,
            oosWinRate: oos.winRate,
            oosProfitFactor: oos.profitFactor,
            oosNetPnL: oos.netPnL,
            recommendedDurationTicks:
              study.promoted && study.recommendedDurationTicks
                ? study.recommendedDurationTicks
                : configRef.current.durationTicks,
            recommendedDurationUnit: study.recommendedDurationUnit ?? 't',
            recommendedDurationValue:
              study.recommendedDurationValue ?? configRef.current.durationTicks,
            autoDisabledStrategy: study.autoDisabledStrategy ?? null,
            autoDisabledDirection: study.autoDisabledDirection ?? null,
            blockedUtcSessions: study.recommendedBlockedUtcSessions ?? [],
            selectedForTop8: false,
          });
          await new Promise((resolve) => setTimeout(resolve, 150));
        } catch {
          // ignora falha pontual de sonda em background
        }
      }

      if (freshSummaries.length > 0) {
        const nowIso = new Date().toISOString();
        setBrokerScanResults((prev) => {
          const bySym = new Map<string, ApexBrokerScanResult>();
          for (const item of prev) bySym.set(item.symbol, item);
          for (const fresh of freshSummaries) bySym.set(fresh.symbol, fresh);
          return Array.from(bySym.values())
            .sort((a, b) => b.rankingScore - a.rankingScore)
            .slice(0, 30);
        });
        setLastBrokerScanAt(nowIso);
        setLastOpportunityHuntAt(nowIso);
      }
    } finally {
      isHuntingOpportunitiesRef.current = false;
      setIsHuntingOpportunities(false);
    }
  }, [
    isConnected,
    isScanningBroker,
    isStudying,
    isBacktesting,
    fetchRealTickHistory,
    accountBalance.balance,
    assetMetaMap,
  ]);

  useEffect(() => {
    if (
      !isRunning ||
      !isConnected ||
      !autoRotateDeadAssets ||
      !opportunityHunterEnabled
    ) {
      return;
    }

    const shouldHuntNow = () => {
      const now = Date.now();
      if (now - lastOpportunityHuntMsRef.current < 10 * 60_000) return false;
      const lastScanMs = lastBrokerScanAt ? new Date(lastBrokerScanAt).getTime() : 0;
      const scanIsStale =
        brokerScanResults.length === 0 ||
        !Number.isFinite(lastScanMs) ||
        now - lastScanMs >= 20 * 60_000;
      return scanIsStale;
    };

    const initialTimer = window.setTimeout(() => {
      if (shouldHuntNow()) {
        void runOpportunityHuntNow();
      }
    }, 45_000);

    const intervalTimer = window.setInterval(() => {
      if (shouldHuntNow()) {
        void runOpportunityHuntNow();
      }
    }, 10 * 60_000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(intervalTimer);
    };
  }, [
    isRunning,
    isConnected,
    autoRotateDeadAssets,
    opportunityHunterEnabled,
    brokerScanResults.length,
    lastBrokerScanAt,
    runOpportunityHuntNow,
  ]);

  // 5) Scanner Top 8 da Corretora — testa ativos abertos da Deriv (escala ticks OU segundos/minutos)
  // via Walk-Forward 70/30, seleciona os 8 mais promissores com Holm-Bonferroni na shortlist Top 8 e coloca em operação.
  const cancelBrokerScan = useCallback(() => {
    scannerAbortRef.current = true;
    setStatusMessage('Cancelando varredura da corretora...');
  }, []);

  const runBrokerTop8Scanner = useCallback(async () => {
    if (!isConnected) {
      setBrokerScanError('Conecte-se à Deriv para escanear os ativos abertos da corretora.');
      return;
    }
    if (isScanningBroker || isStudying) return;

    // Coleta ativos abertos na corretora filtrando e priorizando conforme foco de mercado v8.2
    const allOpen: Array<{ symbol: string; label: string; assetClass: ApexAssetClass; priority: number }> = [];
    const seen = new Set<string>();
    const REAL_MAJOR_PRIORITY = new Set([
      'frxEURUSD',
      'frxGBPUSD',
      'frxUSDJPY',
      'frxAUDUSD',
      'frxXAUUSD',
      'cryBTCUSD',
      'cryETHUSD',
    ]);
    for (const group of assetGroups) {
      for (const opt of group.options) {
        if (!opt.marketIsOpen || !opt.value || seen.has(opt.value)) continue;
        seen.add(opt.value);
        const cls = classifyApexAssetClass(opt.value);
        let priority = 4;
        if (scannerMarketFocus === 'SYNTHETICS') {
          if (opt.value.startsWith('1HZ') || opt.value.startsWith('R_')) priority = 0;
          else if (cls === 'SYNTHETIC') priority = 1;
          else priority = 5;
        } else {
          if (REAL_MAJOR_PRIORITY.has(opt.value)) priority = 0;
          else if (cls === 'FOREX_COMMODITY') priority = 1;
          else if (cls === 'CRYPTO') priority = 2;
          else if (opt.value.startsWith('1HZ') || opt.value.startsWith('R_')) priority = 3;
          else priority = 4;
        }
        allOpen.push({
          symbol: opt.value,
          label: opt.label || opt.value,
          assetClass: cls,
          priority,
        });
      }
    }

    let openCandidates = allOpen.filter((item) => {
      if (scannerMarketFocus === 'REAL_MARKETS') {
        return item.assetClass === 'FOREX_COMMODITY' || item.assetClass === 'CRYPTO';
      }
      if (scannerMarketFocus === 'SYNTHETICS') {
        return item.assetClass === 'SYNTHETIC';
      }
      return true;
    });
    // Fallback gracioso em fim de semana (quando Forex fecha): inclui Cripto/Sintéticos abertos
    if (openCandidates.length === 0 && allOpen.length > 0) {
      openCandidates = allOpen;
    }

    openCandidates.sort((a, b) => a.priority - b.priority || a.symbol.localeCompare(b.symbol));
    const universe = openCandidates.slice(0, 28);

    if (universe.length === 0) {
      setBrokerScanError('Nenhum ativo aberto retornado pela corretora Deriv no momento.');
      return;
    }

    scannerAbortRef.current = false;
    setIsScanningBroker(true);
    setBrokerScanError(null);
    setBrokerScanProgress({
      completed: 0,
      total: universe.length,
      currentSymbol: universe[0].symbol,
      validCount: 0,
      skippedIncompatibleCount: 0,
    });

    type ScannedCandidate = {
      symbol: string;
      label: string;
      assetClass: ApexAssetClass;
      rawStudy: ApexWalkForwardStudy;
      ticks?: TickData[];
      candles?: CandleData[];
    };

    const scanned: ScannedCandidate[] = [];
    const concurrency = 1;
    let completed = 0;
    let skippedIncompatibleCount = 0;

    try {
      for (let i = 0; i < universe.length; i += concurrency) {
        if (scannerAbortRef.current) break;
        const batch = universe.slice(i, i + concurrency);
        setBrokerScanProgress({
          completed,
          total: universe.length,
          currentSymbol: batch[0]?.symbol ?? '',
          validCount: scanned.length,
          skippedIncompatibleCount,
        });

        const batchResults = await Promise.all(
          batch.map(async (item): Promise<ScannedCandidate | null> => {
            if (scannerAbortRef.current) return null;
            try {
              // Filtro automático Rodada 6: exclui instrumentos de spike assimétrico (Crash/Boom) do Scanner HFT simétrico
              if (/^(BOOM|CRASH)/i.test(item.symbol)) {
                skippedIncompatibleCount += 1;
                return null;
              }

              // Pré-validação das regras oficiais da Deriv (contracts_for): aceita ticks (`t`) E segundos/minutos (`s`/`m`, incl. 15m+ Forex)!
              const rules = await fetchSymbolContractRules(item.symbol);
              const studySpec = computeAdaptiveAssetStudySpec({
                symbol: item.symbol,
                assetClass: item.assetClass,
                supportsRiseFallTicks: rules.supportsRiseFallTicks,
                supportsRiseFallSeconds: rules.supportsRiseFallSeconds,
                supportsMultiplier: rules.supportsMultiplier,
                minSeconds: rules.minSeconds ?? undefined,
                userGranularity: studyGranularity,
              });
              const allowedDurationTicks =
                studySpec.preferredGranularity === 'ticks' && rules.supportsRiseFallTicks
                  ? getAllowedStudyHorizons(config.durationTicks, rules)
                  : [];
              const allowedDurationSeconds =
                allowedDurationTicks.length === 0 && rules.supportsRiseFallSeconds
                  ? getAllowedStudyTimeHorizonsSeconds(rules)
                  : [];
              if (allowedDurationTicks.length === 0 && allowedDurationSeconds.length === 0) {
                skippedIncompatibleCount += 1;
                return null;
              }

              // Sonda payout real (CALL/PUT) antes do Walk-Forward caso ainda não esteja cacheado para o ativo
              let symQuote = payoutQuotesRef.current[item.symbol];
              if (!symQuote) {
                const probed = await probePayoutForSymbols([item.symbol]);
                symQuote = probed[item.symbol] ?? payoutQuotesRef.current[item.symbol];
              }
              if (
                symQuote &&
                isAsymmetricPayoutQuote(
                  symQuote.callPayoutPct,
                  symQuote.putPayoutPct,
                  symQuote.payoutPct
                )
              ) {
                skippedIncompatibleCount += 1;
                return null;
              }
              const payoutOverride = symQuote?.payoutPct;
              const symMetrics = executionMetricsBySymbolRef.current[item.symbol];
              const estStudyDurSec =
                allowedDurationSeconds.length > 0 ? allowedDurationSeconds[0] : config.durationTicks;
              const symDrag = computeEmpiricalLatencyDragPct(
                Math.min(config.latencyDragPct, studySpec.recommendedLatencyDragPct),
                symMetrics?.avgLatencyMs,
                symMetrics?.avgSlippageBps,
                symMetrics?.demoTotal ?? 0,
                empiricalSlippageFeedbackEnabled,
                wsRttMsRef.current,
                estStudyDurSec
              );
              const studyOptions = {
                enabledStrategies: { IMPULSE_CONTINUATION: true, SNAPBACK_REVERSION: true },
                enabledDirections: createDefaultDirectionToggle(),
                payoutPctOverride: payoutOverride,
                callPayoutPctOverride: symQuote?.callPayoutPct,
                putPayoutPctOverride: symQuote?.putPayoutPct,
                latencyDragPctOverride: symDrag.effectiveLatencyDragPct,
                rolloverFilterEnabled: rolloverGuardEnabled && studySpec.applyRolloverGuard,
                allowedDurationTicks:
                  allowedDurationTicks.length > 0 ? allowedDurationTicks : undefined,
                allowedDurationSeconds:
                  allowedDurationSeconds.length > 0 ? allowedDurationSeconds : undefined,
              };

              if (studySpec.preferredGranularity === 'ticks') {
                // v8.2: 10.000 ticks paginados (6.000 IS / 4.000 OOS) com aceleração por snapshot pré-computado
                const ticks = await fetchRealTickHistory(item.symbol, 10000);
                if (ticks.length < 240) return null;
                const rawStudy = runAdaptiveTickWalkForwardStudy(
                  item.symbol,
                  ticks,
                  config,
                  accountBalance.balance ?? 500,
                  studyOptions
                );
                return {
                  symbol: item.symbol,
                  label: item.label,
                  assetClass: item.assetClass,
                  rawStudy,
                  ticks,
                };
              } else {
                // v8.2 Mercados Reais: até 6.000 velas 1m (~4–6 dias reais) no scanner rápido para validar 15m/30m/60m
                const candles = await fetchRealCandleHistory(item.symbol, 6000);
                if (candles.length < 180) return null;
                const rawStudy = runAdaptiveWalkForwardStudy(
                  item.symbol,
                  candles,
                  config,
                  accountBalance.balance ?? 500,
                  studyOptions
                );
                return {
                  symbol: item.symbol,
                  label: item.label,
                  assetClass: item.assetClass,
                  rawStudy,
                  candles,
                };
              }
            } catch {
              return null;
            }
          })
        );

        for (const r of batchResults) {
          if (r) scanned.push(r);
        }
        completed = Math.min(universe.length, i + batch.length);
        setBrokerScanProgress({
          completed,
          total: universe.length,
          currentSymbol: batch[batch.length - 1]?.symbol ?? '',
          validCount: scanned.length,
          skippedIncompatibleCount,
        });
      }

      if (scannerAbortRef.current) {
        setStatusMessage(`Scanner da corretora cancelado (${scanned.length} ativo(s) analisados antes da parada).`);
        return;
      }

      if (scanned.length === 0) {
        setBrokerScanError(
          `Nenhum ativo compatível com Rise/Fall (ticks ou s/m) retornou histórico suficiente (${skippedIncompatibleCount} ignorados por regra Deriv).`
        );
        return;
      }

      // 1) Ranqueia todos os candidatos elegíveis usando validação OOS individual primeiro
      const preRanked = scanned
        .map((item) => {
          const study = item.rawStudy;
          const oos = study.promoted ? study.adaptiveOOS : study.baselineOOS;
          const rankingScore = scoreWalkForwardCandidateForRanking(study);
          return { item, study, oos, rankingScore };
        })
        .sort(
          (a, b) =>
            b.rankingScore - a.rankingScore ||
            b.oos.netPnL - a.oos.netPnL ||
            b.oos.profitFactor - a.oos.profitFactor
        );

      // 2) Aplica Holm-Bonferroni em lote APENAS sobre a shortlist Top 8 (evita penalidade de 336 testes
      // que zerava a calibração adaptativa individual de todos os ativos selecionados)
      const topCount = Math.min(MAX_APEX_WATCHED_ASSETS, preRanked.length);
      const topRawEntries = preRanked.slice(0, topCount);
      const validatedTopStudies = applyBatchHolmBonferroni(topRawEntries.map((e) => e.study));

      const topEntries = topRawEntries.map((e, idx) => {
        const finalStudy = validatedTopStudies[idx] ?? e.study;
        const finalOos = finalStudy.promoted ? finalStudy.adaptiveOOS : finalStudy.baselineOOS;
        return {
          ...e,
          study: finalStudy,
          oos: finalOos,
          rankingScore: scoreWalkForwardCandidateForRanking(finalStudy),
        };
      });

      const ranked = [...topEntries, ...preRanked.slice(topCount)];
      const topSymbols = topEntries.map((e) => e.item.symbol);
      const topSet = new Set(topSymbols);

      const summaryList: ApexBrokerScanResult[] = ranked.map((r) => ({
        symbol: r.item.symbol,
        label: r.item.label,
        assetClass: r.item.assetClass,
        rankingScore: r.rankingScore,
        portfolioScore: r.study.portfolioScore ?? 50,
        allocationMultiplier: r.study.allocationMultiplier ?? 1.0,
        promoted: r.study.promoted,
        oosTrades: r.oos.totalTrades,
        oosWinRate: r.oos.winRate,
        oosProfitFactor: r.oos.profitFactor,
        oosNetPnL: r.oos.netPnL,
        recommendedDurationTicks:
          r.study.promoted && r.study.recommendedDurationTicks
            ? r.study.recommendedDurationTicks
            : config.durationTicks,
        recommendedDurationUnit: r.study.recommendedDurationUnit ?? 't',
        recommendedDurationValue:
          r.study.recommendedDurationValue ??
          (r.study.promoted && r.study.recommendedDurationTicks
            ? r.study.recommendedDurationTicks
            : config.durationTicks),
        autoDisabledStrategy: r.study.autoDisabledStrategy ?? null,
        autoDisabledDirection: r.study.autoDisabledDirection ?? null,
        blockedUtcSessions: r.study.recommendedBlockedUtcSessions ?? [],
        selectedForTop8: topSet.has(r.item.symbol),
      }));

      // Calcula backtests finais e grava perfis calibrados do Top 8
      const nextBacktests: Record<string, ApexBacktestResult> = {};
      const nextProfilesToCommit: Record<string, ApexAssetLearningProfile> = {};

      for (const entry of topEntries) {
        const sym = entry.item.symbol;
        const study = entry.study;
        const nextStrategies =
          study.promoted && study.recommendedStrategies
            ? study.recommendedStrategies
            : createDefaultStrategyToggle();
        const nextDirections =
          study.promoted && study.recommendedDirections
            ? study.recommendedDirections
            : createDefaultDirectionToggle();
        const nextDuration =
          study.promoted && study.recommendedDurationTicks
            ? study.recommendedDurationTicks
            : config.durationTicks;
        const studyConfig =
          nextDuration === config.durationTicks
            ? config
            : { ...config, durationTicks: nextDuration };
        const symMetrics = executionMetricsBySymbolRef.current[sym];
        const symDrag = computeEmpiricalLatencyDragPct(
          config.latencyDragPct,
          symMetrics?.avgLatencyMs,
          symMetrics?.avgSlippageBps,
          symMetrics?.demoTotal ?? 0,
          empiricalSlippageFeedbackEnabled
        );
        const symQuote = payoutQuotesRef.current[sym];
        const btOpts = {
          enabledStrategies: nextStrategies,
          enabledDirections: nextDirections,
          payoutPctOverride: symQuote?.payoutPct,
          callPayoutPctOverride: symQuote?.callPayoutPct,
          putPayoutPctOverride: symQuote?.putPayoutPct,
          latencyDragPctOverride: symDrag.effectiveLatencyDragPct,
          horizonSeconds: getStudyHorizonSeconds(study),
          blockedUtcSessions: study.recommendedBlockedUtcSessions ?? [],
          sessionFilterEnabled,
        };
        nextBacktests[sym] = entry.item.ticks
          ? runApexTickBacktest(
              sym,
              entry.item.ticks,
              studyConfig,
              accountBalance.balance ?? 500,
              study.promoted ? study.candidateOffsets : undefined,
              btOpts
            )
          : runApexMicroBacktest(
              sym,
              entry.item.candles ?? [],
              studyConfig,
              accountBalance.balance ?? 500,
              study.promoted ? study.candidateOffsets : undefined,
              btOpts
            );

        const prevProfile = normalizeLearningProfile(sym, learningProfilesRef.current[sym]);
        const liveAutopsies = prevProfile.recentAutopsies.filter((a) => a.source === 'LIVE');
        const merged = mergeLiveAutopsiesIntoStudyProfile(study, liveAutopsies);
        const nextOptimalTicks =
          study.promoted &&
          study.recommendedDurationTicks &&
          (!study.recommendedDurationUnit || study.recommendedDurationUnit === 't')
            ? study.recommendedDurationTicks
            : undefined;
        const nextOptimalUnit = study.recommendedDurationUnit;
        const nextOptimalValue =
          study.recommendedDurationUnit && study.recommendedDurationUnit !== 't'
            ? study.recommendedDurationValue
            : study.promoted
              ? study.recommendedDurationValue
              : undefined;

        const preserveLiveOffsets = !study.promoted && hasActiveAdaptiveOffsets(prevProfile.offsets);
        autoCalibratedOnceSetRef.current.add(sym);
        nextProfilesToCommit[sym] = {
          symbol: sym,
          status: study.promoted
            ? 'OOS_VALIDATED'
            : preserveLiveOffsets
              ? 'LEARNING_LIVE'
              : 'BASELINE',
          offsets: study.promoted ? study.candidateOffsets : prevProfile.offsets,
          enabledStrategies: nextStrategies,
          enabledDirections: nextDirections,
          optimalDurationTicks: nextOptimalTicks,
          optimalDurationUnit: nextOptimalUnit,
          optimalDurationValue: nextOptimalValue,
          blockedUtcSessions: study.recommendedBlockedUtcSessions ?? [],
          portfolioScore: study.portfolioScore ?? 45,
          allocationMultiplier: study.allocationMultiplier ?? 0.5,
          empiricalPriorByStrategy: study.empiricalPriorByStrategy,
          featureBuckets: merged.featureBuckets,
          causeStats: merged.causeStats,
          totalAutopsies: merged.totalAutopsies,
          wins: merged.wins,
          losses: merged.losses,
          draws: merged.draws,
          lastStudy: study,
          driftAssessment: null,
          recentAutopsies: merged.recentAutopsies,
          updatedAt: study.analyzedAt,
        };
      }

      setBrokerScanResults(summaryList);
      setLastBrokerScanAt(new Date().toISOString());
      setBacktestResultsBySymbol((prev) => ({ ...prev, ...nextBacktests }));
      setLearningProfilesBySymbol((prev) => ({ ...prev, ...nextProfilesToCommit }));

      // Carrega o Top 8 no Radar Multi-Ativo e arma somente ativos viáveis se auto-desarme cirúrgico estiver ativo
      const symbolsToArm = autoDisarmNegativeOos
        ? topEntries
            .filter((e) => !isStudyOosNegativeForAutoDisarm(e.study))
            .map((e) => e.item.symbol)
        : topSymbols;
      setSelectedSymbolsState(topSymbols);
      setArmedSymbols(symbolsToArm);
      if (topSymbols[0]) {
        setActiveSymbol(topSymbols[0]);
      }

      // Sonda payout real para os 8 selecionados
      void probePayoutForSymbols(topSymbols);

      // Entra imediatamente em operação se habilitado e houver ao menos 1 ativo armado (respeitando trava da conta Real)
      let launchNote =
        symbolsToArm.length === 0
          ? 'todos os ativos ficaram desarmados por OOS negativo (proteção cirúrgica v8.2).'
          : 'prontos e armados no Radar (aguardando início manual).';
      if (autoStartAfterTop8Scan && symbolsToArm.length > 0) {
        if (mode === 'DEMO_LIVE' && accountType !== 'demo') {
          setModeState('SHADOW');
          setIsRunning(true);
          launchNote = 'em operação imediata em Modo Shadow (conta Real protegida).';
        } else {
          setLastGuardBlock(null);
          setIsRunning(true);
          launchNote =
            mode === 'DEMO_LIVE'
              ? 'em operação imediata no Modo Demo Live.'
              : 'em operação imediata no Modo Shadow (Paper ao vivo).';
        }
      }

      const promotedInTop = topEntries.filter((e) => e.study.promoted).length;
      const timeScaleInTop = topEntries.filter(
        (e) => e.study.recommendedDurationUnit && e.study.recommendedDurationUnit !== 't'
      ).length;
      const skippedNote =
        skippedIncompatibleCount > 0
          ? ` · ${skippedIncompatibleCount} sem Rise/Fall filtrados`
          : '';
      const timeNote = timeScaleInTop > 0 ? ` · ${timeScaleInTop} em escala s/m` : '';
      const armedNote =
        symbolsToArm.length < topSymbols.length
          ? ` · ${symbolsToArm.length}/${topSymbols.length} armados`
          : '';
      setStatusMessage(
        `Top ${topSymbols.length} selecionados entre ${scanned.length} ativos elegíveis (${promotedInTop} promovidos OOS${timeNote}${armedNote}${skippedNote}) — ${launchNote}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao escanear ativos da corretora.';
      setBrokerScanError(msg);
    } finally {
      setIsScanningBroker(false);
      setBrokerScanProgress(null);
    }
  }, [
    isConnected,
    isScanningBroker,
    isStudying,
    assetGroups,
    scannerMarketFocus,
    studyGranularity,
    fetchRealTickHistory,
    fetchRealCandleHistory,
    fetchSymbolContractRules,
    config,
    accountBalance.balance,
    sessionFilterEnabled,
    rolloverGuardEnabled,
    autoDisarmNegativeOos,
    empiricalSlippageFeedbackEnabled,
    setActiveSymbol,
    probePayoutForSymbols,
    autoStartAfterTop8Scan,
    mode,
    accountType,
  ]);

  const exportLedgerCsv = useCallback(() => {
    const header = [
      'id',
      'timestamp',
      'mode',
      'symbol',
      'direction',
      'strategy',
      'regime',
      'stake',
      'ev_at_entry',
      'payout_pct',
      'signal_spot',
      'entry_price',
      'exit_price',
      'status',
      'pnl',
      'latency_ms',
      'slippage_bps',
      'mfe_bps',
      'mae_bps',
      'shadow_mirror_pnl',
      'ws_gap_ticks',
      'shadow_demo_diff',
    ].join(',');
    const rows = ledger.map((e) =>
      [
        escapeCsvCell(e.id),
        escapeCsvCell(e.timestamp),
        escapeCsvCell(e.mode),
        escapeCsvCell(e.symbol),
        escapeCsvCell(e.direction),
        escapeCsvCell(e.strategy),
        escapeCsvCell(e.regime),
        escapeCsvCell(e.stake),
        escapeCsvCell(e.evAtEntry),
        escapeCsvCell(e.payoutPctUsed),
        escapeCsvCell(e.signalSpot),
        escapeCsvCell(e.entryPrice),
        escapeCsvCell(e.exitPrice),
        escapeCsvCell(e.status),
        escapeCsvCell(e.pnl),
        escapeCsvCell(e.latencyMs),
        escapeCsvCell(e.slippageBps),
        escapeCsvCell(e.mfeBps),
        escapeCsvCell(e.maeBps),
        escapeCsvCell(e.shadowMirrorPnL),
        escapeCsvCell(e.wsGapCompensatedTicks),
        escapeCsvCell(e.shadowComparisonNote),
      ].join(',')
    );
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerFileDownload(`apex-hft-ledger-${stamp}.csv`, [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
  }, [ledger]);

  const exportAutopsiesJson = useCallback(
    (targetSymbol?: string) => {
      const sym = targetSymbol || focusedAssetState.symbol;
      const profile = normalizeLearningProfile(sym, learningProfilesBySymbol[sym]);
      const symbolLedger = ledger.filter((entry) => entry.symbol === sym);
      const diagnostic = buildProfitLossDiagnosticReport([sym], learningProfilesBySymbol, {
        scopeSymbol: sym,
        sourceFilter: 'ALL',
      });
      const payload = {
        exportedAt: new Date().toISOString(),
        scope: 'SINGLE_ASSET' as const,
        symbol: sym,
        config,
        summary: {
          totalAutopsies: profile.totalAutopsies,
          recordedAutopsiesCount: profile.recentAutopsies.length,
          wins: profile.wins,
          losses: profile.losses,
          draws: profile.draws,
          ledgerTradesCount: symbolLedger.length,
          status: profile.status,
        },
        executionMetrics: executionMetricsBySymbol[sym] ?? null,
        diagnostic,
        autopsies: profile.recentAutopsies,
        ledger: symbolLedger,
        profile,
      };
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      triggerFileDownload(
        `apex-hft-autopsies-${sym}-${stamp}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8'
      );
    },
    [
      focusedAssetState.symbol,
      learningProfilesBySymbol,
      ledger,
      config,
      executionMetricsBySymbol,
    ]
  );

  const exportAllAutopsiesJson = useCallback(() => {
    const symbolSet = new Set<string>([
      ...selectedSymbols,
      ...Object.keys(learningProfilesBySymbol),
      ...ledger.map((entry) => entry.symbol),
    ]);
    const allSymbols = Array.from(symbolSet).filter(Boolean);

    const profilesBySymbol: Record<string, ApexAssetLearningProfile> = {};
    const allAutopsies: ApexAutopsyRecord[] = [];
    let totalAutopsies = 0;
    let totalWins = 0;
    let totalLosses = 0;
    let totalDraws = 0;

    for (const sym of allSymbols) {
      const prof = normalizeLearningProfile(sym, learningProfilesBySymbol[sym]);
      profilesBySymbol[sym] = prof;
      totalAutopsies += prof.totalAutopsies;
      totalWins += prof.wins;
      totalLosses += prof.losses;
      totalDraws += prof.draws;
      allAutopsies.push(...prof.recentAutopsies);
    }

    allAutopsies.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    const liveCount = allAutopsies.filter((a) => a.source === 'LIVE').length;
    const replayCount = allAutopsies.filter((a) => a.source !== 'LIVE').length;
    const consolidatedDiagnostic = buildProfitLossDiagnosticReport(
      allSymbols,
      learningProfilesBySymbol,
      {
        scopeSymbol: null,
        sourceFilter: 'ALL',
      }
    );

    const payload = {
      exportedAt: new Date().toISOString(),
      scope: 'ALL_ASSETS' as const,
      symbols: allSymbols,
      config,
      summary: {
        totalAssets: allSymbols.length,
        totalAutopsies,
        recordedAutopsiesCount: allAutopsies.length,
        liveAutopsiesCount: liveCount,
        replayAutopsiesCount: replayCount,
        totalWins,
        totalLosses,
        totalDraws,
        totalLedgerTrades: ledger.length,
        sessionStats,
      },
      consolidatedDiagnostic,
      allAutopsies,
      ledger,
      executionMetricsBySymbol,
      profilesBySymbol,
    };

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerFileDownload(
      `apex-hft-autopsies-TODOS-${stamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
  }, [
    selectedSymbols,
    learningProfilesBySymbol,
    ledger,
    config,
    sessionStats,
    executionMetricsBySymbol,
  ]);

  // Importação de históricos externos CSV/ZIP (Forex Lab: Dukascopy, HistData, MT4, Binance, Yahoo/BMV)
  const importExternalMarketFiles = useCallback(async (files: File[]) => {
    if (!files || files.length === 0) return;
    setIsImportingExternal(true);
    setExternalImportError(null);
    try {
      const { datasets, errors } = await importExternalOhlcvFiles(files);
      if (errors.length > 0) {
        setExternalImportError(errors.join(' · '));
      }
      if (datasets.length > 0) {
        setExternalDatasets((prev) => {
          const bySymbol = new Map(prev.map((d) => [d.symbol, d]));
          for (const ds of datasets) {
            bySymbol.set(ds.symbol, ds);
          }
          return Array.from(bySymbol.values());
        });
        const totalCandles = datasets.reduce((sum, d) => sum + d.candles.length, 0);
        setStatusMessage(
          `Importado(s) ${datasets.length} dataset(s) externo(s) (${totalCandles.toLocaleString('pt-BR')} velas 1m) prontos para estudo Walk-Forward OOS offline.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao importar arquivos CSV/ZIP.';
      setExternalImportError(msg);
    } finally {
      setIsImportingExternal(false);
    }
  }, []);

  const runExternalDatasetStudy = useCallback(
    (datasetId: string) => {
      const ds = externalDatasets.find((d) => d.id === datasetId);
      if (!ds) return;
      setIsStudying(true);
      setStudyError(null);
      setStudyProgressLabel(
        `Estudando ${ds.symbol} (${ds.candles.length.toLocaleString('pt-BR')} velas 1m · offline)...`
      );
      try {
        const minH = Math.max(60, ds.studyMinHorizonSeconds || 900);
        const allowedDurationSeconds = [minH, minH * 2, minH * 4].filter((s) => s <= 7200);
        const study = runAdaptiveWalkForwardStudy(
          ds.symbol,
          ds.candles,
          config,
          accountBalance.balance ?? 500,
          {
            enabledStrategies: createDefaultStrategyToggle(),
            enabledDirections: createDefaultDirectionToggle(),
            payoutPctOverride: ds.simulatedPayoutPct,
            latencyDragPctOverride: 0.5,
            allowedDurationSeconds,
            rolloverFilterEnabled: rolloverGuardEnabled && ds.assetKind === 'FOREX_COMMODITY',
          }
        );
        const btResult = runApexMicroBacktest(
          ds.symbol,
          ds.candles,
          config,
          accountBalance.balance ?? 500,
          study.promoted ? study.candidateOffsets : undefined,
          {
            enabledStrategies:
              study.promoted && study.recommendedStrategies
                ? study.recommendedStrategies
                : createDefaultStrategyToggle(),
            enabledDirections:
              study.promoted && study.recommendedDirections
                ? study.recommendedDirections
                : createDefaultDirectionToggle(),
            payoutPctOverride: ds.simulatedPayoutPct,
            latencyDragPctOverride: 0.5,
            horizonSeconds: getStudyHorizonSeconds(study) ?? minH,
            rolloverFilterEnabled: rolloverGuardEnabled && ds.assetKind === 'FOREX_COMMODITY',
            blockedUtcSessions: study.recommendedBlockedUtcSessions ?? [],
            sessionFilterEnabled,
          }
        );
        setBacktestResultsBySymbol((prev) => ({ ...prev, [ds.symbol]: btResult }));
        setLearningProfilesBySymbol((prev) => {
          const prevProfile = normalizeLearningProfile(ds.symbol, prev[ds.symbol]);
          const liveAutopsies = prevProfile.recentAutopsies.filter((a) => a.source === 'LIVE');
          const merged = mergeLiveAutopsiesIntoStudyProfile(study, liveAutopsies);
          return {
            ...prev,
            [ds.symbol]: {
              symbol: ds.symbol,
              status: study.promoted ? 'OOS_VALIDATED' : 'BASELINE',
              offsets: study.promoted ? study.candidateOffsets : prevProfile.offsets,
              enabledStrategies:
                study.promoted && study.recommendedStrategies
                  ? study.recommendedStrategies
                  : createDefaultStrategyToggle(),
              enabledDirections:
                study.promoted && study.recommendedDirections
                  ? study.recommendedDirections
                  : createDefaultDirectionToggle(),
              optimalDurationUnit: study.recommendedDurationUnit ?? 'm',
              optimalDurationValue: study.recommendedDurationValue ?? Math.round(minH / 60),
              blockedUtcSessions: study.recommendedBlockedUtcSessions ?? [],
              portfolioScore: study.portfolioScore ?? 45,
              allocationMultiplier: study.allocationMultiplier ?? 0.5,
              empiricalPriorByStrategy: study.empiricalPriorByStrategy,
              featureBuckets: merged.featureBuckets,
              causeStats: merged.causeStats,
              totalAutopsies: merged.totalAutopsies,
              wins: merged.wins,
              losses: merged.losses,
              draws: merged.draws,
              lastStudy: study,
              driftAssessment: null,
              recentAutopsies: merged.recentAutopsies,
              updatedAt: study.analyzedAt,
            },
          };
        });
        setStatusMessage(
          `Estudo offline concluído em ${ds.label} (${ds.candles.length.toLocaleString('pt-BR')} velas 1m): ${study.viabilityStatus ?? 'ANALISADO'} — ${study.promotionReason}`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao rodar estudo no dataset externo.';
        setStudyError(msg);
      } finally {
        setIsStudying(false);
        setStudyProgressLabel(null);
      }
    },
    [externalDatasets, config, accountBalance.balance, rolloverGuardEnabled, sessionFilterEnabled]
  );

  const removeExternalDataset = useCallback((datasetId: string) => {
    setExternalDatasets((prev) => prev.filter((d) => d.id !== datasetId));
  }, []);

  // Relatório Mestre Unificado Pós-Mortem (1 único arquivo JSON com tudo: ledger, autópsias, estudos, funil de vetos, Meta-Auditor, mudanças de regime e matriz completa)
  const exportUnifiedMasterReport = useCallback(() => {
    const symbolSet = new Set<string>([
      ...selectedSymbols,
      ...Object.keys(learningProfilesBySymbol),
      ...ledger.map((entry) => entry.symbol),
    ]);
    const allSymbols = Array.from(symbolSet).filter(Boolean);
    const consolidatedDiagnostic = buildProfitLossDiagnosticReport(
      allSymbols,
      learningProfilesBySymbol,
      {
        scopeSymbol: null,
        sourceFilter: 'ALL',
      }
    );

    const droughtStateBySymbol: Record<string, ApexDroughtRelaxationState> = {};
    const regimeShiftBySymbol: Record<string, ApexRegimeShiftState> = {};
    const snapshotsBySymbol: Record<string, MicrostructureSnapshot | undefined> = {};
    for (const st of assetStates) {
      droughtStateBySymbol[st.symbol] = st.droughtRelaxation;
      regimeShiftBySymbol[st.symbol] = st.regimeShift;
      snapshotsBySymbol[st.symbol] = st.snapshot;
    }

    // Garante Meta-Auditoria atualizada no instante da exportação
    const freshAudit = latestMetaAudit ?? runMetaAuditNow('MANUAL');

    const masterPayload = buildUnifiedMasterPostMortemReport({
      mode,
      studyGranularity,
      config,
      selectedSymbols,
      armedSymbols,
      sessionStats,
      learningProfilesBySymbol,
      consolidatedDiagnostic,
      ledger: ledger as unknown as Array<Record<string, unknown>>,
      executionMetricsBySymbol,
      vetoFunnelBySymbol: vetoFunnelRef.current,
      droughtStateBySymbol,
      regimeShiftBySymbol,
      snapshotsBySymbol,
      payoutQuotesBySymbol,
      brokerScanResults,
      latestMetaAudit: freshAudit,
      metaAuditHistory: metaAuditHistory.length > 0 ? metaAuditHistory : freshAudit ? [freshAudit] : [],
      contractRulesBySymbol: symbolContractRules,
      externalDatasetsSummary: externalDatasets.map((d) => ({
        symbol: d.symbol,
        label: d.label,
        source: d.source,
        assetClass: d.assetKind,
        candlesCount: d.candles.length,
        detectedFormat: d.detectedFormat,
        importedAt: d.importedAt,
      })),
      surgicalOptions: {
        droughtRelaxationEnabled,
        autoDisarmNegativeOos,
        rolloverGuardEnabled,
        scannerMarketFocus,
      },
    });

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerFileDownload(
      `apex-hft-${APEX_DESK_VERSION}-MASTER-POSTMORTEM-${stamp}.json`,
      JSON.stringify(masterPayload, null, 2),
      'application/json;charset=utf-8'
    );
    setStatusMessage(
      `Relatório Mestre Unificado ${APEX_DESK_VERSION} exportado (${allSymbols.length} ativo(s), ${ledger.length} trades, Meta-Auditor e funil de vetos completos).`
    );
  }, [
    mode,
    studyGranularity,
    config,
    selectedSymbols,
    armedSymbols,
    sessionStats,
    learningProfilesBySymbol,
    ledger,
    executionMetricsBySymbol,
    assetStates,
    payoutQuotesBySymbol,
    brokerScanResults,
    latestMetaAudit,
    metaAuditHistory,
    runMetaAuditNow,
    symbolContractRules,
    externalDatasets,
    droughtRelaxationEnabled,
    autoDisarmNegativeOos,
    rolloverGuardEnabled,
    scannerMarketFocus,
  ]);

  const backtestResult = backtestResultsBySymbol[focusedAssetState.symbol] ?? null;
  const focusedLearningProfile = normalizeLearningProfile(
    focusedAssetState.symbol,
    learningProfilesBySymbol[focusedAssetState.symbol]
  );
  const activeAdaptiveAssetsCount = useMemo(
    () =>
      Object.values(learningProfilesBySymbol).filter((p) => hasActiveAdaptiveOffsets(p.offsets))
        .length,
    [learningProfilesBySymbol]
  );

  return {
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
    calibratingSymbols,
    lastAutoRecalibrationAt,
    nextAutoRecalibrationAt,
    autoStartAfterTop8Scan,
    setAutoStartAfterTop8Scan,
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
    isScanningBroker,
    brokerScanProgress,
    brokerScanResults,
    brokerScanError,
    lastBrokerScanAt,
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
    lossPauseBySymbol,
    pausedByLossSymbols,
    setAssetLossPauseRule,
    applyLossPauseToAll,
    resumeAssetFromLossPause,
    resumeAllFromLossPause,
    resumeAssetFromDrift,
    setAssetStrategyEnabled,
    setAssetDirectionEnabled,
    toggleAssetBlockedUtcSession,
    payoutQuotesBySymbol,
    isProbingPayout,
    probePayoutForSymbols,
    vetoFunnelBySymbol,
    totalVetoCounts,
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
    exportUnifiedMasterReport,
  };
}
