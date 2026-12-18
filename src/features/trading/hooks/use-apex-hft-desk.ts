// /src/features/trading/hooks/use-apex-hft-desk.ts
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDerivApiV2 } from '@/features/trading/hooks/use-deriv-api-v2';
import {
  analyzeMicrostructure,
  createEmptyApexSessionStats,
  DEFAULT_APEX_HFT_CONFIG,
  evaluateApexSignal,
  runApexMicroBacktest,
  type ApexBacktestResult,
  type ApexHftConfig,
  type ApexRegime,
  type ApexSessionStats,
  type ApexSignalDecision,
  type ApexStrategyId,
  type MicrostructureSnapshot,
} from '@/features/trading/services/apex-hft-engine';
import { evaluatePreTradeSafety } from '@/features/trading/services/execution-safety-guard';
import type { CandleData, TickData } from '@/lib/types';

export type ApexExecutionMode = 'SHADOW' | 'DEMO_LIVE';

export const DEFAULT_APEX_WATCHLIST = ['1HZ10V', '1HZ25V', '1HZ50V', 'R_100'];
export const MAX_APEX_WATCHED_ASSETS = 8;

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
  exitPrice?: number;
  status: 'open' | 'won' | 'lost' | 'draw';
  pnl: number;
  contractId?: number;
  ticksElapsed?: number;
  targetTicks: number;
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
}

export interface AssetLossPauseRule {
  enabled: boolean;
  maxConsecutiveLosses: number;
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
  isPausedByLossStreak: boolean;
}

interface PersistedApexState {
  config: ApexHftConfig;
  selectedSymbols: string[];
  armedSymbols: string[];
  maxConcurrentPositions: number;
  lossPauseBySymbol: Record<string, AssetLossPauseRule>;
  consecutiveLossesBySymbol: Record<string, number>;
  stats: ApexSessionStats;
  ledger: ApexLedgerEntry[];
  equityHistory: ApexEquityPoint[];
}

const STORAGE_KEY = 'claritas_apex_hft_desk_v2';

function loadPersistedState(): Partial<PersistedApexState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY) || window.localStorage.getItem('claritas_apex_hft_desk_v1');
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedApexState>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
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

  const [backtestResultsBySymbol, setBacktestResultsBySymbol] = useState<
    Record<string, ApexBacktestResult>
  >({});
  const [isBacktesting, setIsBacktesting] = useState(false);
  const [backtestProgressLabel, setBacktestProgressLabel] = useState<string | null>(null);
  const [backtestError, setBacktestError] = useState<string | null>(null);

  // Refs por símbolo para execução simultânea sem colisões
  const lastProcessedEpochBySymbolRef = useRef<Record<string, number>>({});
  const lastEntryMsBySymbolRef = useRef<Record<string, number>>({});
  const inFlightDemoSymbolsRef = useRef<Set<string>>(new Set());
  const openShadowPositionsRef = useRef<Record<string, ActiveShadowPosition>>({});
  const [activeShadowPositions, setActiveShadowPositions] = useState<
    Record<string, ActiveShadowPosition>
  >({});

  // Sincroniza a assinatura de ticks multi-ativo na Deriv API V2
  useEffect(() => {
    setWatchedTickSymbols(selectedSymbols);
  }, [selectedSymbols, setWatchedTickSymbols]);

  // Persistência no localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: PersistedApexState = {
        config,
        selectedSymbols,
        armedSymbols,
        maxConcurrentPositions,
        lossPauseBySymbol,
        consecutiveLossesBySymbol,
        stats: sessionStats,
        ledger: ledger.slice(0, 120),
        equityHistory: equityHistory.slice(-150),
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
    lossPauseBySymbol,
    consecutiveLossesBySymbol,
    sessionStats,
    ledger,
    equityHistory,
  ]);

  // Índice rápido de metadados de ativos (label, marketIsOpen)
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

  // Monta séries de ticks e calcula microestrutura + sinal para cada ativo monitorado
  const assetStates: ApexMonitoredAssetState[] = useMemo(() => {
    return selectedSymbols.map((sym) => {
      const multiTicks = multiAssetTicks[sym] || [];
      let series: TickData[] = multiTicks;
      if (sym === activeSymbol && priceTicks.length > series.length) {
        series = priceTicks.slice(-200);
      } else if (series.length < 25 && sym === activeSymbol && botCandleData.length >= 30) {
        series = botCandleData.slice(-120).map((c) => ({ epoch: c.epoch, price: c.close }));
      }

      const lossPauseRule = getAssetLossPauseRule(sym);
      const symConsecutiveLosses = consecutiveLossesBySymbol[sym] ?? 0;
      const isPausedByLossStreak =
        lossPauseRule.enabled && symConsecutiveLosses >= lossPauseRule.maxConsecutiveLosses;

      const symConfig: ApexHftConfig = {
        ...config,
        maxConsecutiveLosses: lossPauseRule.enabled ? lossPauseRule.maxConsecutiveLosses : 0,
      };
      const symSession: ApexSessionStats = {
        ...sessionStats,
        consecutiveLosses: symConsecutiveLosses,
      };

      const snap = analyzeMicrostructure(series, 120);
      const dec = evaluateApexSignal(snap, symConfig, symSession, effectiveBalance);
      const openDemoEntry =
        ledger.find((e) => e.mode === 'DEMO_LIVE' && e.status === 'open' && e.symbol === sym) ?? null;

      let symTrades = 0;
      let symWins = 0;
      let symPnL = 0;
      for (const row of ledger) {
        if (row.symbol !== sym || row.status === 'open') continue;
        symTrades += 1;
        if (row.status === 'won') symWins += 1;
        symPnL += row.pnl;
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
        sessionTrades: symTrades,
        sessionWins: symWins,
        sessionPnL: Number(symPnL.toFixed(2)),
        lossPauseRule,
        consecutiveLosses: symConsecutiveLosses,
        isPausedByLossStreak,
      };
    });
  }, [
    selectedSymbols,
    multiAssetTicks,
    activeSymbol,
    priceTicks,
    botCandleData,
    config,
    sessionStats,
    effectiveBalance,
    ledger,
    assetMetaMap,
    armedSymbols,
    activeShadowPositions,
    getAssetLossPauseRule,
    consecutiveLossesBySymbol,
  ]);

  // Ativo focado no gráfico principal (pode ser um da watchlist ou outro selecionado no AssetSelectorV2)
  const focusedAssetState = useMemo(() => {
    const inRadar = assetStates.find((a) => a.symbol === activeSymbol);
    if (inRadar) return inRadar;

    const sym = activeSymbol || '1HZ10V';
    const lossPauseRule = getAssetLossPauseRule(sym);
    const symConsecutiveLosses = consecutiveLossesBySymbol[sym] ?? 0;
    const isPausedByLossStreak =
      lossPauseRule.enabled && symConsecutiveLosses >= lossPauseRule.maxConsecutiveLosses;
    const symConfig: ApexHftConfig = {
      ...config,
      maxConsecutiveLosses: lossPauseRule.enabled ? lossPauseRule.maxConsecutiveLosses : 0,
    };
    const symSession: ApexSessionStats = {
      ...sessionStats,
      consecutiveLosses: symConsecutiveLosses,
    };

    const fallbackSeries: TickData[] =
      priceTicks.length >= 25
        ? priceTicks.slice(-160)
        : botCandleData.length >= 30
          ? botCandleData.slice(-120).map((c) => ({ epoch: c.epoch, price: c.close }))
          : priceTicks;
    const snap = analyzeMicrostructure(fallbackSeries, 120);
    const dec = evaluateApexSignal(snap, symConfig, symSession, effectiveBalance);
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
      sessionTrades: 0,
      sessionWins: 0,
      sessionPnL: 0,
      lossPauseRule,
      consecutiveLosses: symConsecutiveLosses,
      isPausedByLossStreak,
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
  ]);

  const pausedByLossSymbols = useMemo(
    () => assetStates.filter((a) => a.isPausedByLossStreak).map((a) => a.symbol),
    [assetStates]
  );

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
    return `${selectedSymbols.length} ativos no radar (${warmed} prontos) · ${totalOpenPositionsCount}/${maxConcurrentPositions} posições`;
  }, [assetStates, selectedSymbols.length, totalOpenPositionsCount, maxConcurrentPositions]);

  // Gestão da Watchlist pelo usuário
  const addMonitoredSymbol = useCallback(
    (symbol: string) => {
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
    },
    []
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

  const applyWatchlistPreset = useCallback((presetSymbols: string[]) => {
    const clean = Array.from(new Set(presetSymbols)).slice(0, MAX_APEX_WATCHED_ASSETS);
    if (clean.length === 0) return;
    setSelectedSymbolsState(clean);
    setArmedSymbols(clean);
    setActiveSymbol(clean[0]);
    setLastGuardBlock(null);
  }, [setActiveSymbol]);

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
    setLastGuardBlock(null);
    setStatusMessage(`Pausa por prejuízo sequencial removida em ${symbol}. Ativo liberado para operar.`);
  }, []);

  const resumeAllFromLossPause = useCallback(() => {
    setConsecutiveLossesBySymbol({});
    setLastGuardBlock(null);
    setStatusMessage('Todas as pausas por prejuízo sequencial foram liberadas.');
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

  // Proteção automática se usuário alternar para conta Real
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

  // Liquidação de ordens reais na Conta Demo vindas do operationsLog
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
      const fallbackPnL = won ? entry.stake * (config.payoutPct / 100) : -entry.stake;
      const rawPnL = Number.isFinite(parsedResult) ? parsedResult : fallbackPnL;
      const pnl = Number(rawPnL.toFixed(2));
      const parsedExit =
        matched.exitPrice !== undefined && matched.exitPrice !== null ? Number(matched.exitPrice) : NaN;
      const exitPrice = Number.isFinite(parsedExit) ? parsedExit : undefined;

      setLedger((prev) =>
        prev.map((item) =>
          item.id === entry.id
            ? {
                ...item,
                status: won ? 'won' : 'lost',
                pnl,
                exitPrice,
                ticksElapsed: item.targetTicks,
              }
            : item
        )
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
            hwmFloor: decision.hwmFloor,
          },
        ];
      });
    }
  }, [operationsLog, ledger, config.payoutPct, decision.hwmFloor, getAssetLossPauseRule]);

  // Loop reativo Multi-Ativo: processa novos ticks de TODOS os ativos simultaneamente
  useEffect(() => {
    if (!isRunning || !isConnected || selectedSymbols.length === 0) return;

    let workingSession = {
      ...sessionStats,
      strategyStats: {
        IMPULSE_CONTINUATION: { ...sessionStats.strategyStats.IMPULSE_CONTINUATION },
        SNAPBACK_REVERSION: { ...sessionStats.strategyStats.SNAPBACK_REVERSION },
      },
    };
    let sessionDirty = false;
    let shadowMapDirty = false;
    let lossStreakDirty = false;
    const workingLossStreaks: Record<string, number> = { ...consecutiveLossesBySymbol };
    const nextShadowMap: Record<string, ActiveShadowPosition> = {
      ...openShadowPositionsRef.current,
    };
    const ledgerUpdates: Array<{
      id: string;
      exitPrice: number;
      status: 'won' | 'lost' | 'draw';
      pnl: number;
      ticksElapsed: number;
    }> = [];
    const newLedgerEntries: ApexLedgerEntry[] = [];
    const newEquityDeltas: number[] = [];

    let openDemoCount = ledger.filter(
      (l) => l.mode === 'DEMO_LIVE' && l.status === 'open'
    ).length;

    const nowMs = Date.now();
    const effectiveRate = Math.max(0.1, (config.payoutPct - config.latencyDragPct) / 100);

    for (const sym of selectedSymbols) {
      const symTicks =
        sym === activeSymbol && priceTicks.length > (multiAssetTicks[sym]?.length ?? 0)
          ? priceTicks
          : multiAssetTicks[sym] || [];
      if (symTicks.length === 0) continue;

      const latestTick = symTicks[symTicks.length - 1];
      if (!latestTick || latestTick.epoch === lastProcessedEpochBySymbolRef.current[sym]) {
        continue;
      }
      lastProcessedEpochBySymbolRef.current[sym] = latestTick.epoch;

      // 1) Se há posição Shadow aberta neste símbolo específico, avança tick ou liquida
      const openShadow = nextShadowMap[sym];
      if (mode === 'SHADOW' && openShadow) {
        const rem = openShadow.ticksRemaining - 1;
        if (rem > 0) {
          nextShadowMap[sym] = { ...openShadow, ticksRemaining: rem };
          shadowMapDirty = true;
        } else {
          const exitPrice = latestTick.price;
          const draw = exitPrice === openShadow.entryPrice;
          const won =
            openShadow.direction === 'CALL'
              ? exitPrice > openShadow.entryPrice
              : exitPrice < openShadow.entryPrice;
          const pnl = draw
            ? 0
            : won
              ? Number((openShadow.stake * effectiveRate).toFixed(2))
              : Number((-openShadow.stake).toFixed(2));

          delete nextShadowMap[sym];
          shadowMapDirty = true;

          ledgerUpdates.push({
            id: openShadow.id,
            exitPrice,
            status: draw ? 'draw' : won ? 'won' : 'lost',
            pnl,
            ticksElapsed: openShadow.targetTicks,
          });

          const nextPnL = Number((workingSession.sessionPnL + pnl).toFixed(2));
          workingSession = {
            totalTrades: workingSession.totalTrades + 1,
            wins: workingSession.wins + (won ? 1 : 0),
            losses: workingSession.losses + (!won && !draw ? 1 : 0),
            sessionPnL: nextPnL,
            peakPnL: Math.max(workingSession.peakPnL, nextPnL),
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
          newEquityDeltas.push(pnl);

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
                  ? `Shadow WIN (+$${pnl.toFixed(2)}) em ${sym} (${openShadow.strategyLabel}).`
                  : `Shadow LOSS (-$${Math.abs(pnl).toFixed(2)}) em ${sym}. Stake reduzido.`
              );
            }
          } else {
            setStatusMessage(`Shadow EMPATE ($0.00) em ${sym}.`);
          }
        }
        continue;
      }

      // 2) Se este ativo não está armado para operar, apenas monitora
      if (!armedSymbols.includes(sym)) continue;

      // 2b) Verifica pausa por prejuízo sequencial INDIVIDUAL deste ativo
      const symLossRule = getAssetLossPauseRule(sym);
      const symLossCount = workingLossStreaks[sym] ?? 0;
      if (symLossRule.enabled && symLossCount >= symLossRule.maxConsecutiveLosses) {
        continue;
      }

      // Verifica se já há posição Demo aberta ou em submissão neste ativo
      const hasOpenDemoOnSymbol =
        inFlightDemoSymbolsRef.current.has(sym) ||
        ledger.some((l) => l.mode === 'DEMO_LIVE' && l.status === 'open' && l.symbol === sym);
      if (hasOpenDemoOnSymbol) continue;

      // Analisa o sinal atualizado para este símbolo com sua regra individual de perdas
      const symConfig: ApexHftConfig = {
        ...config,
        maxConsecutiveLosses: symLossRule.enabled ? symLossRule.maxConsecutiveLosses : 0,
      };
      const symSession: ApexSessionStats = {
        ...workingSession,
        consecutiveLosses: symLossCount,
      };
      const symSnapshot = analyzeMicrostructure(symTicks.slice(-120), 120);
      const symDecision = evaluateApexSignal(
        symSnapshot,
        symConfig,
        symSession,
        effectiveBalance
      );

      if (symDecision.hwmLocked) {
        setIsRunning(false);
        setLastGuardBlock(symDecision.vetoReason);
        setStatusMessage(
          `Trava High-Water-Mark acionada: lucro preservado em $${workingSession.sessionPnL.toFixed(2)}.`
        );
        break;
      }

      const openCount =
        mode === 'SHADOW'
          ? Object.keys(nextShadowMap).length
          : openDemoCount + inFlightDemoSymbolsRef.current.size;

      // A pausa por perdas seguidas é controlada individualmente por ativo acima;
      // aqui o guard global continua protegendo stop-loss diário, meta, banca, exposição e latência.
      const safety = evaluatePreTradeSafety({
        stake: symDecision.recommendedStake,
        accountBalance: effectiveBalance,
        dailyPnL: workingSession.sessionPnL,
        dailyLossLimit: config.dailyLossLimit,
        dailyProfitTarget: config.dailyProfitTarget,
        consecutiveLosses: 0,
        maxConsecutiveLosses: 0,
        openPositionsCount: openCount,
        maxOpenPositions: maxConcurrentPositions,
        latestDataEpochSec: latestTick.epoch,
        maxStaleSeconds: 45,
        maxStakePctOfBalance: 0.05,
      });

      if (!safety.allowed) {
        if (safety.shouldPauseAutopilot) {
          setLastGuardBlock(safety.reason ?? 'Bloqueado pelo Execution Safety Guard.');
          setIsRunning(false);
          setStatusMessage(safety.reason ?? 'Motor pausado por trava de risco.');
          break;
        }
        continue;
      }

      // Trava adicional de exposição simultânea agregada (máximo 25% da banca aberta ao mesmo tempo)
      const currentOpenExposure =
        mode === 'SHADOW'
          ? Object.values(nextShadowMap).reduce((sum, p) => sum + p.stake, 0)
          : ledger
              .filter((l) => l.mode === 'DEMO_LIVE' && l.status === 'open')
              .reduce((sum, l) => sum + l.stake, 0);
      if (
        effectiveBalance !== null &&
        currentOpenExposure + symDecision.recommendedStake > effectiveBalance * 0.25
      ) {
        continue;
      }

      // Cooldown de 4s por símbolo
      const lastEntryMs = lastEntryMsBySymbolRef.current[sym] ?? 0;
      if (nowMs - lastEntryMs < 4000) continue;

      if (symDecision.direction === 'HOLD' || symDecision.strategy === 'NONE') {
        continue;
      }

      // 3) Dispara entrada no símbolo!
      lastEntryMsBySymbolRef.current[sym] = nowMs;
      setLastGuardBlock(null);

      if (mode === 'SHADOW') {
        const id = `shd_${sym}_${nowMs}`;
        const pos: ActiveShadowPosition = {
          id,
          symbol: sym,
          direction: symDecision.direction,
          strategy: symDecision.strategy,
          strategyLabel: symDecision.strategyLabel,
          regime: symDecision.regime,
          stake: symDecision.recommendedStake,
          entryPrice: latestTick.price,
          ticksRemaining: config.durationTicks,
          targetTicks: config.durationTicks,
          evAtEntry: symDecision.netExpectedValuePerDollar,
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
          status: 'open',
          pnl: 0,
          ticksElapsed: 0,
          targetTicks: config.durationTicks,
        });
        setStatusMessage(
          `Shadow ${symDecision.direction} aberto em ${sym} ($${symDecision.recommendedStake.toFixed(2)}) · ${symDecision.strategyLabel}.`
        );
      } else {
        // DEMO_LIVE (protegido)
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

        void executeTrade(
          dir,
          stake,
          sym,
          dir === 'CALL' ? 'rise' : 'fall',
          config.durationTicks,
          't',
          'HF_Strike',
          `Apex HFT · ${stratLabel}`
        )
          .then((res) => {
            if (res.success) {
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
                entryPrice: res.entryPrice ?? entrySpotFallback,
                status: 'open',
                pnl: 0,
                contractId: res.contractId,
                ticksElapsed: 0,
                targetTicks: config.durationTicks,
              };
              setLedger((prev) => [entry, ...prev].slice(0, 120));
              setStatusMessage(
                `Ordem Demo ${dir} enviada em ${sym} (#${res.contractId}) · $${stake.toFixed(2)}.`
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
              }
            : item;
        });
        return [...newLedgerEntries.reverse(), ...updated].slice(0, 120);
      });
    }

    if (sessionDirty) {
      setSessionStats(workingSession);
    }

    if (lossStreakDirty) {
      setConsecutiveLossesBySymbol(workingLossStreaks);
    }

    if (newEquityDeltas.length > 0) {
      setEquityHistory((prev) => {
        let runningEq = prev[prev.length - 1]?.equity ?? 0;
        const appended: ApexEquityPoint[] = newEquityDeltas.map((delta, idx) => {
          runningEq = Number((runningEq + delta).toFixed(2));
          return {
            step: prev.length + idx,
            time: new Date().toLocaleTimeString('pt-BR', { hour12: false }),
            equity: runningEq,
            hwmFloor: decision.hwmFloor,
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
    config,
    effectiveBalance,
    sessionStats,
    ledger,
    maxConcurrentPositions,
    accountType,
    executeTrade,
    decision.hwmFloor,
    consecutiveLossesBySymbol,
    getAssetLossPauseRule,
  ]);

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
      setBacktestProgressLabel(`Testando ${sym}...`);
      setBacktestError(null);
      try {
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
          accountBalance.balance ?? 500
        );
        setBacktestResultsBySymbol((prev) => ({ ...prev, [sym]: result }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro ao baixar velas da Deriv.';
        setBacktestError(msg);
      } finally {
        setIsBacktesting(false);
        setBacktestProgressLabel(null);
      }
    },
    [focusedAssetState.symbol, isConnected, getHistoricalData, config, accountBalance.balance]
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
            accountBalance.balance ?? 500
          );
        }
      }
      if (Object.keys(results).length === 0) {
        setBacktestError('Nenhum ativo retornou histórico mínimo de 120 velas.');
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
  }, [isConnected, selectedSymbols, getHistoricalData, config, accountBalance.balance]);

  const backtestResult = backtestResultsBySymbol[focusedAssetState.symbol] ?? null;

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
    activeShadowPositions,
    totalOpenPositionsCount,
    backtestResult,
    backtestResultsBySymbol,
    isBacktesting,
    backtestProgressLabel,
    backtestError,
    runInstantBacktest,
    runAllBacktests,
  };
}
