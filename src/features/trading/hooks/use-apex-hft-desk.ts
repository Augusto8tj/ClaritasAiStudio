// /src/features/trading/hooks/use-apex-hft-desk.ts
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDerivApiV2 } from '@/features/trading/hooks/use-deriv-api-v2';
import {
  analyzeMicrostructure,
  buildEntryFingerprint,
  computeHwmFloor,
  computePathExcursionsBps,
  computeReturnCorrelation,
  createEmptyApexSessionStats,
  DEFAULT_APEX_HFT_CONFIG,
  evaluateApexSignal,
  runApexMicroBacktest,
  runApexTickBacktest,
  type ApexBacktestResult,
  type ApexEntryFingerprint,
  type ApexHftConfig,
  type ApexRegime,
  type ApexSessionStats,
  type ApexSignalDecision,
  type ApexStrategyId,
  type ApexStrategyToggle,
  type ApexVetoCode,
  type MicrostructureSnapshot,
} from '@/features/trading/services/apex-hft-engine';
import {
  applyAutopsyToProfile,
  createDefaultStrategyToggle,
  createEmptyAdaptiveOffsets,
  createEmptyAssetLearningProfile,
  hasActiveAdaptiveOffsets,
  normalizeLearningProfile,
  runAdaptiveTickWalkForwardStudy,
  runAdaptiveWalkForwardStudy,
  runTradeAutopsy,
  type ApexAssetLearningProfile,
  type ApexAutopsyRecord,
} from '@/features/trading/services/apex-adaptive-engine';
import { evaluatePreTradeSafety } from '@/features/trading/services/execution-safety-guard';
import type { CandleData, TickData } from '@/lib/types';

export type ApexExecutionMode = 'SHADOW' | 'DEMO_LIVE';
export type ApexStudyGranularity = 'ticks' | '1m';

export const DEFAULT_APEX_WATCHLIST = ['1HZ10V', '1HZ25V', '1HZ50V', 'R_100'];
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
  latencyMs?: number;
  slippageBps?: number;
  mfeBps?: number;
  maeBps?: number;
  payoutPctUsed?: number;
  shadowComparisonNote?: string;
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
  evAtEntry: number;
  payoutPctUsed: number;
  pathPrices: number[];
  mfeBps: number;
  maeBps: number;
  fingerprint?: ApexEntryFingerprint;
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
  enabledStrategies: ApexStrategyToggle;
  payoutQuote: ApexPayoutQuote | null;
  effectivePayoutPct: number;
  maxCorrelationWithOpen: number;
  correlatedWithSymbol: string | null;
  executionMetrics: ApexExecutionMetrics;
  vetoCounts: Partial<Record<ApexVetoCode, number>>;
}

interface PersistedApexState {
  config: ApexHftConfig;
  selectedSymbols: string[];
  armedSymbols: string[];
  maxConcurrentPositions: number;
  correlationGuardEnabled: boolean;
  studyGranularity: ApexStudyGranularity;
  lossPauseBySymbol: Record<string, AssetLossPauseRule>;
  consecutiveLossesBySymbol: Record<string, number>;
  perSymbolStats: Record<string, ApexPerSymbolStats>;
  autoRegulationEnabled: boolean;
  learningProfilesBySymbol: Record<string, ApexAssetLearningProfile>;
  stats: ApexSessionStats;
  ledger: ApexLedgerEntry[];
  equityHistory: ApexEquityPoint[];
}

const STORAGE_KEY = 'claritas_apex_hft_desk_v3';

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

function loadPersistedState(): Partial<PersistedApexState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw =
      window.localStorage.getItem(STORAGE_KEY) ||
      window.localStorage.getItem('claritas_apex_hft_desk_v2') ||
      window.localStorage.getItem('claritas_apex_hft_desk_v1');
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedApexState>;
    return parsed && typeof parsed === 'object' ? parsed : {};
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
    getProposal,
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

  const [studyGranularity, setStudyGranularity] = useState<ApexStudyGranularity>(() => {
    const saved = loadPersistedState();
    return saved.studyGranularity === '1m' ? '1m' : 'ticks';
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
  >({});

  const [backtestResultsBySymbol, setBacktestResultsBySymbol] = useState<
    Record<string, ApexBacktestResult>
  >({});
  const [isBacktesting, setIsBacktesting] = useState(false);
  const [backtestProgressLabel, setBacktestProgressLabel] = useState<string | null>(null);
  const [backtestError, setBacktestError] = useState<string | null>(null);

  const [isStudying, setIsStudying] = useState(false);
  const [studyProgressLabel, setStudyProgressLabel] = useState<string | null>(null);
  const [studyError, setStudyError] = useState<string | null>(null);

  // Refs por símbolo para execução simultânea estável sem thrashing de useEffect
  const lastProcessedEpochBySymbolRef = useRef<Record<string, number>>({});
  const lastEntryMsBySymbolRef = useRef<Record<string, number>>({});
  const inFlightDemoSymbolsRef = useRef<Set<string>>(new Set());
  const openShadowPositionsRef = useRef<Record<string, ActiveShadowPosition>>({});
  const vetoFunnelRef = useRef<Record<string, Partial<Record<ApexVetoCode, number>>>>({});
  const lastVetoFlushMsRef = useRef<number>(0);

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
  const ledgerRef = useRef(ledger);
  ledgerRef.current = ledger;
  const configRef = useRef(config);
  configRef.current = config;

  const [activeShadowPositions, setActiveShadowPositions] = useState<
    Record<string, ActiveShadowPosition>
  >({});

  // Sincroniza assinatura de ticks multi-ativo na Deriv API V2
  useEffect(() => {
    setWatchedTickSymbols(selectedSymbols);
  }, [selectedSymbols, setWatchedTickSymbols]);

  // Reconciliação de contratos DEMO_LIVE órfãos após reconexão/reload
  useEffect(() => {
    if (!isConnected) return;
    const now = Date.now();
    const staleMs = 10 * 60 * 1000;
    const orphans = ledgerRef.current.filter(
      (e) =>
        e.mode === 'DEMO_LIVE' &&
        e.status === 'open' &&
        now - new Date(e.timestamp).getTime() > staleMs &&
        !operationsLog.some((op) => op.id === e.contractId)
    );
    if (orphans.length === 0) return;

    const orphanIds = new Set(orphans.map((o) => o.id));
    setLedger((prev) =>
      prev.map((item) =>
        orphanIds.has(item.id)
          ? { ...item, status: 'draw', shadowComparisonNote: 'Encerrado por reconciliação (sessão expirada).' }
          : item
      )
    );
  }, [isConnected, operationsLog]);

  // Persistência no localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: PersistedApexState = {
        config,
        selectedSymbols,
        armedSymbols,
        maxConcurrentPositions,
        correlationGuardEnabled,
        studyGranularity,
        lossPauseBySymbol,
        consecutiveLossesBySymbol,
        perSymbolStats,
        autoRegulationEnabled,
        learningProfilesBySymbol,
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
    studyGranularity,
    lossPauseBySymbol,
    consecutiveLossesBySymbol,
    perSymbolStats,
    autoRegulationEnabled,
    learningProfilesBySymbol,
    sessionStats,
    ledger,
    equityHistory,
  ]);

  // Sonda de payout real na Deriv via proposal=1
  const probePayoutForSymbols = useCallback(
    async (symbolsToProbe?: string[]) => {
      if (!isConnected) return;
      const targets = (symbolsToProbe && symbolsToProbe.length > 0 ? symbolsToProbe : selectedSymbols).slice(
        0,
        MAX_APEX_WATCHED_ASSETS
      );
      if (targets.length === 0) return;

      setIsProbingPayout(true);
      const updates: Record<string, ApexPayoutQuote> = {};
      try {
        for (const sym of targets) {
          try {
            const resp = await getProposal({
              amount: Math.max(1, Number(configRef.current.baseStake.toFixed(2))),
              basis: 'stake',
              contract_type: 'CALL',
              currency: 'USD',
              duration: Math.max(1, Math.min(10, Math.round(configRef.current.durationTicks))),
              duration_unit: 't',
              symbol: sym,
            });
            const proposal = resp?.proposal;
            const askPrice = Number(proposal?.ask_price);
            const payoutAmount = Number(proposal?.payout);
            if (Number.isFinite(askPrice) && askPrice > 0 && Number.isFinite(payoutAmount) && payoutAmount > askPrice) {
              const payoutPct = Number((((payoutAmount - askPrice) / askPrice) * 100).toFixed(2));
              if (payoutPct >= 20 && payoutPct <= 99) {
                updates[sym] = {
                  symbol: sym,
                  payoutPct,
                  askPrice,
                  payoutAmount,
                  fetchedAt: new Date().toISOString(),
                  source: 'DERIV_PROPOSAL',
                };
              }
            }
          } catch {
            // mantém payout configurado caso o ativo não aceite CALL tick no momento
          }
        }
        if (Object.keys(updates).length > 0) {
          setPayoutQuotesBySymbol((prev) => ({ ...prev, ...updates }));
        }
      } finally {
        setIsProbingPayout(false);
      }
    },
    [isConnected, selectedSymbols, getProposal]
  );

  // Dispara sonda automática quando conecta ou altera duração/watchlist
  useEffect(() => {
    if (!isConnected || selectedSymbols.length === 0) return;
    const timer = window.setTimeout(() => {
      void probePayoutForSymbols(selectedSymbols);
    }, 1200);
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
        lastShadowVsDemoDiff: b.lastDiff,
      };
    }
    return map;
  }, [ledger]);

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
      const enabledStrategies = symProfile?.enabledStrategies ?? createDefaultStrategyToggle();
      const payoutQuote = payoutQuotesBySymbol[sym] ?? null;
      const effectivePayoutPct = payoutQuote?.payoutPct ?? config.payoutPct;

      const symConfig: ApexHftConfig = {
        ...config,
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

      const symOffsets = autoRegulationEnabled ? symProfile?.offsets : undefined;
      const snap = analyzeMicrostructure(series, 120);
      const dec = evaluateApexSignal(snap, symConfig, symSession, effectiveBalance, symOffsets, {
        enabledStrategies,
        empiricalPriorByStrategy: symProfile?.empiricalPriorByStrategy,
        payoutPctOverride: effectivePayoutPct,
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
      const metrics: ApexExecutionMetrics = executionMetricsBySymbol[sym] ?? {
        symbol: sym,
        sampleCount: 0,
        avgLatencyMs: null,
        avgSlippageBps: null,
        shadowWins: 0,
        shadowTotal: 0,
        demoWins: 0,
        demoTotal: 0,
        lastShadowVsDemoDiff: null,
      };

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
        enabledStrategies,
        payoutQuote,
        effectivePayoutPct,
        maxCorrelationWithOpen: Number(maxCorrelationWithOpen.toFixed(2)),
        correlatedWithSymbol,
        executionMetrics: metrics,
        vetoCounts: vetoFunnelBySymbol[sym] ?? {},
      };
    });
  }, [
    selectedSymbols,
    multiAssetTicks,
    activeSymbol,
    priceTicks,
    botCandleData,
    mode,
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
    executionMetricsBySymbol,
    vetoFunnelBySymbol,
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
    const enabledStrategies = symProfile?.enabledStrategies ?? createDefaultStrategyToggle();
    const payoutQuote = payoutQuotesBySymbol[sym] ?? null;
    const effectivePayoutPct = payoutQuote?.payoutPct ?? config.payoutPct;

    const symConfig: ApexHftConfig = {
      ...config,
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
    const snap = analyzeMicrostructure(fallbackSeries, 120);
    const dec = evaluateApexSignal(snap, symConfig, symSession, effectiveBalance, symOffsets, {
      enabledStrategies,
      empiricalPriorByStrategy: symProfile?.empiricalPriorByStrategy,
      payoutPctOverride: effectivePayoutPct,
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
      enabledStrategies,
      payoutQuote,
      effectivePayoutPct,
      maxCorrelationWithOpen: 0,
      correlatedWithSymbol: null,
      executionMetrics: executionMetricsBySymbol[sym] ?? {
        symbol: sym,
        sampleCount: 0,
        avgLatencyMs: null,
        avgSlippageBps: null,
        shadowWins: 0,
        shadowTotal: 0,
        demoWins: 0,
        demoTotal: 0,
        lastShadowVsDemoDiff: null,
      },
      vetoCounts: vetoFunnelBySymbol[sym] ?? {},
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
    executionMetricsBySymbol,
    vetoFunnelBySymbol,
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

  // Gestão da Watchlist
  const addMonitoredSymbol = useCallback((symbol: string) => {
    const clean = symbol.trim();
    if (!clean) return;
    setSelectedSymbolsState((prev) => {
      if (prev.includes(clean)) return prev;
      if (prev.length >= MAX_APEX_WATCHED_ASSETS) {
        setLastGuardBlock(`Limite máximo de ${MAX_APEX_WATCHED_ASSETS} ativos simultâneos atingido no radar.`);
        return prev;
      }
      return [...prev, clean];
    });
    setArmedSymbols((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
  }, []);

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
    },
    [setActiveSymbol]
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

  // Liquidação de ordens DEMO_LIVE vindas do operationsLog (com fix de hwmFloor e isolamento por ativo!)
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

      const won = matched.status === 'won';
      const parsedResult =
        matched.result !== undefined && matched.result !== null ? Number(matched.result) : NaN;
      const usedPayoutPct = entry.payoutPctUsed ?? configRef.current.payoutPct;
      const fallbackPnL = won ? entry.stake * (usedPayoutPct / 100) : -entry.stake;
      const rawPnL = Number.isFinite(parsedResult) ? parsedResult : fallbackPnL;
      const pnl = Number(rawPnL.toFixed(2));
      const parsedExit =
        matched.exitPrice !== undefined && matched.exitPrice !== null ? Number(matched.exitPrice) : NaN;
      const exitPrice = Number.isFinite(parsedExit) ? parsedExit : undefined;

      // Calcula comparação Shadow teórica (mesmo sinal sem latência/slippage)
      const shadowWon =
        entry.signalSpot !== undefined && exitPrice !== undefined
          ? entry.direction === 'CALL'
            ? exitPrice > entry.signalSpot
            : exitPrice < entry.signalSpot
          : won;
      const shadowComparisonNote =
        shadowWon !== won
          ? `Divergência Shadow×Demo: Shadow=${shadowWon ? 'WIN' : 'LOSS'} vs Demo=${won ? 'WIN' : 'LOSS'}`
          : undefined;

      setLedger((prev) =>
        prev.map((item) =>
          item.id === entry.id
            ? {
                ...item,
                status: won ? 'won' : 'lost',
                pnl,
                exitPrice,
                ticksElapsed: item.targetTicks,
                shadowComparisonNote,
              }
            : item
        )
      );

      // Atualiza estatística global e calcula novo HWM floor a partir do pico atualizado
      const prevGlobal = sessionStatsRef.current;
      const nextGlobalPnL = Number((prevGlobal.sessionPnL + pnl).toFixed(2));
      const nextGlobalPeak = Math.max(prevGlobal.peakPnL, nextGlobalPnL);
      const nextHwmFloor = computeHwmFloor(
        nextGlobalPeak,
        configRef.current.dailyProfitTarget,
        configRef.current.hwmLockEnabled
      );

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
        const beRate = 1 / (1 + Math.max(0.1, (usedPayoutPct - configRef.current.latencyDragPct) / 100));
        const autopsy = runTradeAutopsy({
          id: `aut_${entry.id}`,
          timestamp: new Date().toISOString(),
          source: 'LIVE',
          symbol: entry.symbol,
          entryPrice: entry.entryPrice,
          exitPrice: exitPrice ?? entry.entryPrice,
          pnl,
          outcome: won ? 'WON' : 'LOST',
          fingerprint: entry.fingerprint,
          slippageBps: entry.slippageBps,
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
    }
  }, [operationsLog, ledger, getAssetLossPauseRule, autoRegulationEnabled]);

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

      // 1) Atualiza MFE/MAE tick-a-tick ou liquida posição Shadow aberta
      const openShadow = nextShadowMap[sym];
      if (mode === 'SHADOW' && openShadow) {
        const nextPath = [...openShadow.pathPrices, latestTick.price];
        const { mfeBps, maeBps } = computePathExcursionsBps(
          openShadow.entryPrice,
          openShadow.direction,
          nextPath
        );
        const rem = openShadow.ticksRemaining - 1;
        if (rem > 0) {
          nextShadowMap[sym] = {
            ...openShadow,
            ticksRemaining: rem,
            pathPrices: nextPath,
            mfeBps,
            maeBps,
          };
          shadowMapDirty = true;
        } else {
          const exitPrice = latestTick.price;
          const effRate = Math.max(
            0.1,
            (openShadow.payoutPctUsed - currentConfig.latencyDragPct) / 100
          );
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
          });

          const nextPnL = Number((workingSession.sessionPnL + pnl).toFixed(2));
          const nextPeak = Math.max(workingSession.peakPnL, nextPnL);
          const nextHwm = computeHwmFloor(
            nextPeak,
            currentConfig.dailyProfitTarget,
            currentConfig.hwmLockEnabled
          );

          workingSession = {
            totalTrades: workingSession.totalTrades + 1,
            wins: workingSession.wins + (won ? 1 : 0),
            losses: workingSession.losses + (!won && !draw ? 1 : 0),
            sessionPnL: nextPnL,
            peakPnL: nextPeak,
            consecutiveWins: won ? workingSession.consecutiveWins + 1 : 0,
            consecutiveLosses: !won && !draw ? workingSession.consecutiveLosses + 1 : 0,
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
      const symStats = workingPerSymbol[sym] ?? createEmptyPerSymbolStats();
      const symPayoutPct = payoutQuotesRef.current[sym]?.payoutPct ?? currentConfig.payoutPct;
      const symConfig: ApexHftConfig = {
        ...currentConfig,
        payoutPct: symPayoutPct,
        maxConsecutiveLosses: symLossRule.enabled ? symLossRule.maxConsecutiveLosses : 0,
      };
      const symSession: ApexSessionStats = {
        ...workingSession,
        consecutiveWins: symStats.consecutiveWins,
        consecutiveLosses: symLossCount,
        strategyStats: symStats.strategyStats,
      };
      const symOffsets = autoRegulationEnabled ? symProfile?.offsets : undefined;
      const symSnapshot = analyzeMicrostructure(symTicks.slice(-120), 120);
      const symDecision = evaluateApexSignal(
        symSnapshot,
        symConfig,
        symSession,
        effectiveBalance,
        symOffsets,
        {
          enabledStrategies: symProfile?.enabledStrategies,
          empiricalPriorByStrategy: symProfile?.empiricalPriorByStrategy,
          payoutPctOverride: symPayoutPct,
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

      if (mode === 'SHADOW') {
        const id = `shd_${sym}_${nowMs}`;
        const entryFingerprint = buildEntryFingerprint(
          symSnapshot,
          symDecision.strategy,
          symDecision.direction,
          symDecision.netExpectedValuePerDollar,
          currentConfig.durationTicks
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
          ticksRemaining: currentConfig.durationTicks,
          targetTicks: currentConfig.durationTicks,
          evAtEntry: symDecision.netExpectedValuePerDollar,
          payoutPctUsed: symPayoutPct,
          pathPrices: [],
          mfeBps: 0,
          maeBps: 0,
          fingerprint: entryFingerprint,
        };
        nextShadowMap[sym] = pos;
        shadowMapDirty = true;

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
          targetTicks: currentConfig.durationTicks,
          payoutPctUsed: symPayoutPct,
          fingerprint: entryFingerprint,
        });
        setStatusMessage(
          `Shadow ${symDecision.direction} aberto em ${sym} ($${symDecision.recommendedStake.toFixed(2)}) · ${symDecision.strategyLabel}.`
        );
      } else {
        if (accountType !== 'demo') continue;
        inFlightDemoSymbolsRef.current.add(sym);
        openDemoCount += 1;

        const dir = symDecision.direction;
        const strat = symDecision.strategy;
        const stratLabel = symDecision.strategyLabel;
        const reg = symDecision.regime;
        const stake = symDecision.recommendedStake;
        const ev = symDecision.netExpectedValuePerDollar;
        const entrySpotFallback = latestTick.price;
        const startedAtMs = performance.now();
        const demoFingerprint = buildEntryFingerprint(
          symSnapshot,
          strat,
          dir,
          ev,
          currentConfig.durationTicks
        );

        void executeTrade(
          dir,
          stake,
          sym,
          dir === 'CALL' ? 'rise' : 'fall',
          currentConfig.durationTicks,
          't',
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
              const entry: ApexLedgerEntry = {
                id: `demo_${sym}_${res.contractId ?? Date.now()}`,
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
                targetTicks: currentConfig.durationTicks,
                latencyMs,
                slippageBps,
                payoutPctUsed: symPayoutPct,
                fingerprint: demoFingerprint,
              };
              setLedger((prev) => [entry, ...prev].slice(0, 150));
              setStatusMessage(
                `Demo ${dir} ${sym} (#${res.contractId}) · ${latencyMs}ms · slip ${slippageBps >= 0 ? '+' : ''}${slippageBps.toFixed(1)}bps.`
              );
            } else {
              setLastGuardBlock(`Deriv recusou ordem em ${sym}: ${res.message}`);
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

    if (ledgerUpdates.length > 0 || newLedgerEntries.length > 0) {
      setLedger((prev) => {
        const updated = prev.map((item) => {
          const hit = ledgerUpdates.find((u) => u.id === item.id);
          return hit
            ? {
                ...item,
                exitPrice: hit.exitPrice,
                status: hit.status,
                pnl: hit.pnl,
                ticksElapsed: hit.ticksElapsed,
                mfeBps: hit.mfeBps,
                maeBps: hit.maeBps,
              }
            : item;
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
    getAssetLossPauseRule,
    autoRegulationEnabled,
  ]);

  // Helper paginado para buscar ticks reais na Deriv (usa d.price ?? d.close — NÃO d.quote!)
  const fetchRealTickHistory = useCallback(
    async (symbol: string, targetCount = 2400): Promise<TickData[]> => {
      const collected = new Map<number, TickData>();
      let endEpoch: number | undefined = undefined;
      const maxPages = Math.max(1, Math.ceil(targetCount / 1000));

      for (let page = 0; page < maxPages; page++) {
        const batch = await getHistoricalData(symbol, 'ticks', 1000, undefined, endEpoch);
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
        if (batch.length < 200 || !Number.isFinite(earliestEpoch) || earliestEpoch === Infinity) {
          break;
        }
        endEpoch = earliestEpoch - 1;
        if (collected.size >= targetCount) break;
      }

      return Array.from(collected.values())
        .sort((a, b) => a.epoch - b.epoch)
        .slice(-targetCount);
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
        const payoutOverride = payoutQuotesRef.current[sym]?.payoutPct;
        const btOptions = {
          enabledStrategies: symProfile?.enabledStrategies,
          payoutPctOverride: payoutOverride,
        };

        if (studyGranularity === 'ticks') {
          const ticks = await fetchRealTickHistory(sym, 2400);
          if (ticks.length < 180) {
            setBacktestError(
              `Ticks insuficientes recebidos para ${sym} (${ticks.length}; mínimo 180). Tente alternar para Velas 1m.`
            );
            return;
          }
          const result = runApexTickBacktest(
            sym,
            ticks,
            config,
            accountBalance.balance ?? 500,
            autoRegulationEnabled ? symProfile?.offsets : undefined,
            btOptions
          );
          setBacktestResultsBySymbol((prev) => ({ ...prev, [sym]: result }));
        } else {
          const raw = await getHistoricalData(sym, 'candles', 1200, '1m');
          const candles: CandleData[] = raw
            .filter((d) => typeof d.close === 'number' && typeof d.epoch === 'number')
            .map((d) => ({
              epoch: d.epoch,
              open: d.open ?? d.close!,
              high: d.high ?? d.close!,
              low: d.low ?? d.close!,
              close: d.close!,
            }));
          if (candles.length < 120) {
            setBacktestError(
              `Histórico insuficiente recebido para ${sym} (${candles.length} velas; mínimo 120).`
            );
            return;
          }
          const result = runApexMicroBacktest(
            sym,
            candles,
            config,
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
      getHistoricalData,
      config,
      accountBalance.balance,
      autoRegulationEnabled,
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
        const payoutOverride = payoutQuotesRef.current[sym]?.payoutPct;
        const btOptions = {
          enabledStrategies: symProfile?.enabledStrategies,
          payoutPctOverride: payoutOverride,
        };

        if (studyGranularity === 'ticks') {
          const ticks = await fetchRealTickHistory(sym, 2200);
          if (ticks.length >= 180) {
            results[sym] = runApexTickBacktest(
              sym,
              ticks,
              config,
              accountBalance.balance ?? 500,
              autoRegulationEnabled ? symProfile?.offsets : undefined,
              btOptions
            );
          }
        } else {
          const raw = await getHistoricalData(sym, 'candles', 1200, '1m');
          const candles: CandleData[] = raw
            .filter((d) => typeof d.close === 'number' && typeof d.epoch === 'number')
            .map((d) => ({
              epoch: d.epoch,
              open: d.open ?? d.close!,
              high: d.high ?? d.close!,
              low: d.low ?? d.close!,
              close: d.close!,
            }));
          if (candles.length >= 120) {
            results[sym] = runApexMicroBacktest(
              sym,
              candles,
              config,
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
    getHistoricalData,
    config,
    accountBalance.balance,
    autoRegulationEnabled,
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
            empiricalPriorByStrategy: undefined,
            updatedAt: new Date().toISOString(),
          },
        };
      });
      setStatusMessage(`Parâmetros de ${target} restaurados para o Baseline original.`);
    },
    [focusedAssetState.symbol]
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
    async (targetSymbol?: string) => {
      const sym = targetSymbol || focusedAssetState.symbol;
      if (!sym || !isConnected) {
        setStudyError('Conecte-se à Deriv e selecione um ativo para executar o estudo 70/30.');
        return;
      }
      setIsStudying(true);
      setStudyProgressLabel(
        `Analisando ${sym} (${studyGranularity === 'ticks' ? 'Ticks' : '1m'} 70/30)...`
      );
      setStudyError(null);
      try {
        const existing = normalizeLearningProfile(sym, learningProfilesRef.current[sym]);
        const payoutOverride = payoutQuotesRef.current[sym]?.payoutPct;
        const studyOptions = {
          enabledStrategies: existing.enabledStrategies,
          payoutPctOverride: payoutOverride,
        };

        let study;
        let btResult: ApexBacktestResult;

        if (studyGranularity === 'ticks') {
          const ticks = await fetchRealTickHistory(sym, 2600);
          if (ticks.length < 240) {
            setStudyError(
              `Ticks insuficientes para Walk-Forward 70/30 em ${sym} (${ticks.length}; mínimo 240). Alterne para Velas 1m.`
            );
            return;
          }
          study = runAdaptiveTickWalkForwardStudy(
            sym,
            ticks,
            config,
            accountBalance.balance ?? 500,
            studyOptions
          );
          btResult = runApexTickBacktest(
            sym,
            ticks,
            config,
            accountBalance.balance ?? 500,
            study.promoted ? study.candidateOffsets : undefined,
            studyOptions
          );
        } else {
          const raw = await getHistoricalData(sym, 'candles', 1200, '1m');
          const candles: CandleData[] = raw
            .filter((d) => typeof d.close === 'number' && typeof d.epoch === 'number')
            .map((d) => ({
              epoch: d.epoch,
              open: d.open ?? d.close!,
              high: d.high ?? d.close!,
              low: d.low ?? d.close!,
              close: d.close!,
            }));
          if (candles.length < 180) {
            setStudyError(
              `Histórico insuficiente para Walk-Forward 70/30 em ${sym} (${candles.length} velas; mínimo 180).`
            );
            return;
          }
          study = runAdaptiveWalkForwardStudy(
            sym,
            candles,
            config,
            accountBalance.balance ?? 500,
            studyOptions
          );
          btResult = runApexMicroBacktest(
            sym,
            candles,
            config,
            accountBalance.balance ?? 500,
            study.promoted ? study.candidateOffsets : undefined,
            studyOptions
          );
        }

        setBacktestResultsBySymbol((prev) => ({ ...prev, [sym]: btResult }));
        setLearningProfilesBySymbol((prev) => {
          const prevProfile = normalizeLearningProfile(sym, prev[sym]);
          const liveAutopsies = prevProfile.recentAutopsies.filter((a) => a.source === 'LIVE');
          const mergedRecent = [...liveAutopsies, ...study.autopsiesSample].slice(0, 40);
          return {
            ...prev,
            [sym]: {
              symbol: sym,
              status: study.promoted ? 'OOS_VALIDATED' : 'BASELINE',
              offsets: study.promoted
                ? study.candidateOffsets
                : createEmptyAdaptiveOffsets(),
              enabledStrategies: prevProfile.enabledStrategies,
              empiricalPriorByStrategy: study.empiricalPriorByStrategy,
              featureBuckets: study.featureBuckets,
              causeStats: study.causeStats,
              totalAutopsies: study.baselineIS.totalTrades + liveAutopsies.length,
              wins:
                study.baselineIS.wins +
                liveAutopsies.filter((a) => a.outcome === 'WON').length,
              losses:
                study.baselineIS.losses +
                liveAutopsies.filter((a) => a.outcome === 'LOST').length,
              draws: liveAutopsies.filter((a) => a.outcome === 'DRAW').length,
              lastStudy: study,
              driftAssessment: null,
              recentAutopsies: mergedRecent,
              updatedAt: study.analyzedAt,
            },
          };
        });

        setStatusMessage(study.promotionReason);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao executar estudo adaptativo.';
        setStudyError(msg);
      } finally {
        setIsStudying(false);
        setStudyProgressLabel(null);
      }
    },
    [
      focusedAssetState.symbol,
      isConnected,
      studyGranularity,
      fetchRealTickHistory,
      getHistoricalData,
      config,
      accountBalance.balance,
    ]
  );

  const runAllAdaptiveStudies = useCallback(async () => {
    if (!isConnected || selectedSymbols.length === 0) {
      setStudyError('Conecte-se à Deriv com pelo menos 1 ativo no radar.');
      return;
    }
    setIsStudying(true);
    setStudyError(null);
    let promotedCount = 0;
    try {
      for (let i = 0; i < selectedSymbols.length; i++) {
        const sym = selectedSymbols[i];
        setStudyProgressLabel(`${sym} (${i + 1}/${selectedSymbols.length})...`);
        const existing = normalizeLearningProfile(sym, learningProfilesRef.current[sym]);
        const payoutOverride = payoutQuotesRef.current[sym]?.payoutPct;
        const studyOptions = {
          enabledStrategies: existing.enabledStrategies,
          payoutPctOverride: payoutOverride,
        };

        let study = null;
        let btResult: ApexBacktestResult | null = null;

        if (studyGranularity === 'ticks') {
          const ticks = await fetchRealTickHistory(sym, 2400);
          if (ticks.length < 240) continue;
          study = runAdaptiveTickWalkForwardStudy(
            sym,
            ticks,
            config,
            accountBalance.balance ?? 500,
            studyOptions
          );
          btResult = runApexTickBacktest(
            sym,
            ticks,
            config,
            accountBalance.balance ?? 500,
            study.promoted ? study.candidateOffsets : undefined,
            studyOptions
          );
        } else {
          const raw = await getHistoricalData(sym, 'candles', 1200, '1m');
          const candles: CandleData[] = raw
            .filter((d) => typeof d.close === 'number' && typeof d.epoch === 'number')
            .map((d) => ({
              epoch: d.epoch,
              open: d.open ?? d.close!,
              high: d.high ?? d.close!,
              low: d.low ?? d.close!,
              close: d.close!,
            }));
          if (candles.length < 180) continue;
          study = runAdaptiveWalkForwardStudy(
            sym,
            candles,
            config,
            accountBalance.balance ?? 500,
            studyOptions
          );
          btResult = runApexMicroBacktest(
            sym,
            candles,
            config,
            accountBalance.balance ?? 500,
            study.promoted ? study.candidateOffsets : undefined,
            studyOptions
          );
        }

        if (study.promoted) promotedCount += 1;
        setBacktestResultsBySymbol((prev) => ({ ...prev, [sym]: btResult }));
        setLearningProfilesBySymbol((prev) => {
          const prevProfile = normalizeLearningProfile(sym, prev[sym]);
          const liveAutopsies = prevProfile.recentAutopsies.filter((a) => a.source === 'LIVE');
          return {
            ...prev,
            [sym]: {
              symbol: sym,
              status: study.promoted ? 'OOS_VALIDATED' : 'BASELINE',
              offsets: study.promoted
                ? study.candidateOffsets
                : createEmptyAdaptiveOffsets(),
              enabledStrategies: prevProfile.enabledStrategies,
              empiricalPriorByStrategy: study.empiricalPriorByStrategy,
              featureBuckets: study.featureBuckets,
              causeStats: study.causeStats,
              totalAutopsies: study.baselineIS.totalTrades + liveAutopsies.length,
              wins:
                study.baselineIS.wins +
                liveAutopsies.filter((a) => a.outcome === 'WON').length,
              losses:
                study.baselineIS.losses +
                liveAutopsies.filter((a) => a.outcome === 'LOST').length,
              draws: liveAutopsies.filter((a) => a.outcome === 'DRAW').length,
              lastStudy: study,
              driftAssessment: null,
              recentAutopsies: [...liveAutopsies, ...study.autopsiesSample].slice(0, 40),
              updatedAt: study.analyzedAt,
            },
          };
        });
      }
      setStatusMessage(
        `Estudo 70/30 (${studyGranularity === 'ticks' ? 'Ticks' : '1m'}) concluído em ${selectedSymbols.length} ativo(s): ${promotedCount} promovido(s).`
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
    fetchRealTickHistory,
    getHistoricalData,
    config,
    accountBalance.balance,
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
        escapeCsvCell(e.shadowComparisonNote),
      ].join(',')
    );
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerFileDownload(`apex-hft-ledger-${stamp}.csv`, [header, ...rows].join('\n'), 'text/csv;charset=utf-8');
  }, [ledger]);

  const exportAutopsiesJson = useCallback(
    (targetSymbol?: string) => {
      const sym = targetSymbol || focusedAssetState.symbol;
      const payload = {
        exportedAt: new Date().toISOString(),
        symbol: sym,
        profile: normalizeLearningProfile(sym, learningProfilesBySymbol[sym]),
      };
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      triggerFileDownload(
        `apex-hft-autopsies-${sym}-${stamp}.json`,
        JSON.stringify(payload, null, 2),
        'application/json;charset=utf-8'
      );
    },
    [focusedAssetState.symbol, learningProfilesBySymbol]
  );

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
    lossPauseBySymbol,
    pausedByLossSymbols,
    setAssetLossPauseRule,
    applyLossPauseToAll,
    resumeAssetFromLossPause,
    resumeAllFromLossPause,
    setAssetStrategyEnabled,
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
  };
}
