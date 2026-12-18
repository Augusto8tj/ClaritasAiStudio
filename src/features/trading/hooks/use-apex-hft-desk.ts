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
  type ApexStrategyId,
} from '@/features/trading/services/apex-hft-engine';
import { evaluatePreTradeSafety } from '@/features/trading/services/execution-safety-guard';
import type { CandleData, TickData } from '@/lib/types';

export type ApexExecutionMode = 'SHADOW' | 'DEMO_LIVE';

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

interface PersistedApexState {
  config: ApexHftConfig;
  stats: ApexSessionStats;
  ledger: ApexLedgerEntry[];
  equityHistory: ApexEquityPoint[];
}

const STORAGE_KEY = 'claritas_apex_hft_desk_v1';

function loadPersistedState(): Partial<PersistedApexState> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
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
    priceTicks,
    botCandleData,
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

  const [mode, setModeState] = useState<ApexExecutionMode>('SHADOW');
  const [isRunning, setIsRunning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Standby em Modo Shadow (Paper ao vivo). Inicie o motor ou rode um Replay Histórico primeiro.'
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

  const [backtestResult, setBacktestResult] = useState<ApexBacktestResult | null>(null);
  const [isBacktesting, setIsBacktesting] = useState(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);

  // Refs para evitar entradas duplicadas no mesmo tick / cooldown entre ordens
  const lastProcessedTickEpochRef = useRef<number>(0);
  const lastEntryMsRef = useRef<number>(0);
  const isSubmittingDemoRef = useRef<boolean>(false);
  const openShadowRef = useRef<{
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
  } | null>(null);

  const [activeShadowPosition, setActiveShadowPosition] = useState<{
    symbol: string;
    direction: 'CALL' | 'PUT';
    entryPrice: number;
    stake: number;
    ticksRemaining: number;
    targetTicks: number;
    strategyLabel: string;
  } | null>(null);

  // Persistência leve no localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: PersistedApexState = {
        config,
        stats: sessionStats,
        ledger: ledger.slice(0, 80),
        equityHistory: equityHistory.slice(-120),
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignora quota excedida silenciosamente
    }
  }, [config, sessionStats, ledger, equityHistory]);

  // Série ao vivo usada para microestrutura: prioriza ticks reais; usa velas 1m apenas durante aquecimento inicial
  const { analysisSeries, dataSourceLabel } = useMemo<{
    analysisSeries: TickData[];
    dataSourceLabel: string;
  }>(() => {
    if (priceTicks.length >= 30) {
      return {
        analysisSeries: priceTicks.slice(-160),
        dataSourceLabel: `Ticks Deriv Ao Vivo (${priceTicks.length})`,
      };
    }
    if (botCandleData.length >= 30) {
      const candleTicks: TickData[] = botCandleData.slice(-120).map((c) => ({
        epoch: c.epoch,
        price: c.close,
      }));
      return {
        analysisSeries: candleTicks,
        dataSourceLabel: `Aquecendo Ticks (${priceTicks.length}/30) · Base Velas 1m`,
      };
    }
    return {
      analysisSeries: priceTicks,
      dataSourceLabel: `Aguardando Ticks (${priceTicks.length}/30)`,
    };
  }, [priceTicks, botCandleData]);

  const effectiveBalance = useMemo(() => {
    if (mode === 'DEMO_LIVE') {
      return accountBalance.balance;
    }
    // Em Shadow Mode, usa banca virtual de referência ($500 + P&L) ou saldo Demo se disponível
    const base = accountBalance.balance && accountBalance.balance > 0 ? accountBalance.balance : 500;
    return Math.max(10, Number((base + sessionStats.sessionPnL).toFixed(2)));
  }, [mode, accountBalance.balance, sessionStats.sessionPnL]);

  const snapshot = useMemo(
    () => analyzeMicrostructure(analysisSeries, 120),
    [analysisSeries]
  );

  const decision = useMemo(
    () => evaluateApexSignal(snapshot, config, sessionStats, effectiveBalance),
    [snapshot, config, sessionStats, effectiveBalance]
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
      openShadowRef.current = null;
      setActiveShadowPosition(null);
      setLastGuardBlock(null);
      setModeState(nextMode);
      setStatusMessage(
        nextMode === 'SHADOW'
          ? 'Modo Shadow (Paper ao vivo) ativo — zero risco financeiro.'
          : 'Modo Demo Live armado — ordens serão enviadas apenas na Conta Demo sob todas as travas.'
      );
    },
    [accountType]
  );

  // Pausa automaticamente se usuário alternar para conta Real enquanto em DEMO_LIVE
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

  // Atualiza resultados de ordens reais na Conta Demo iniciadas pelo Apex_HFT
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
      const pnl = Number((matched.result ?? (won ? entry.stake * (config.payoutPct / 100) : -entry.stake)).toFixed(2));
      const exitPrice = matched.exitPrice;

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
  }, [operationsLog, ledger, config.payoutPct, decision.hwmFloor]);

  // Loop reativo a cada novo tick Deriv quando isRunning === true
  useEffect(() => {
    if (!isRunning || !isConnected || !activeSymbol) return;
    if (priceTicks.length === 0) return;

    const latestTick = priceTicks[priceTicks.length - 1];
    if (!latestTick || latestTick.epoch === lastProcessedTickEpochRef.current) return;
    lastProcessedTickEpochRef.current = latestTick.epoch;

    // 1) Se há posição Shadow aberta, decrementa ticks restantes e liquida no vencimento
    if (mode === 'SHADOW' && openShadowRef.current) {
      const pos = openShadowRef.current;
      const nextRem = pos.ticksRemaining - 1;
      if (nextRem > 0) {
        pos.ticksRemaining = nextRem;
        setActiveShadowPosition({
          symbol: pos.symbol,
          direction: pos.direction,
          entryPrice: pos.entryPrice,
          stake: pos.stake,
          ticksRemaining: nextRem,
          targetTicks: pos.targetTicks,
          strategyLabel: pos.strategyLabel,
        });
        return;
      }

      // Liquidação Shadow realista (payout já com haircut de latência)
      const exitPrice = latestTick.price;
      const draw = exitPrice === pos.entryPrice;
      const won = pos.direction === 'CALL' ? exitPrice > pos.entryPrice : exitPrice < pos.entryPrice;
      const effectiveRate = Math.max(0.1, (config.payoutPct - config.latencyDragPct) / 100);
      const pnl = draw
        ? 0
        : won
          ? Number((pos.stake * effectiveRate).toFixed(2))
          : Number((-pos.stake).toFixed(2));

      openShadowRef.current = null;
      setActiveShadowPosition(null);

      setLedger((prev) =>
        prev.map((item) =>
          item.id === pos.id
            ? {
                ...item,
                exitPrice,
                status: draw ? 'draw' : won ? 'won' : 'lost',
                pnl,
                ticksElapsed: pos.targetTicks,
              }
            : item
        )
      );

      setSessionStats((prev) => {
        const nextPnL = Number((prev.sessionPnL + pnl).toFixed(2));
        const nextPeak = Math.max(prev.peakPnL, nextPnL);
        const strat = prev.strategyStats[pos.strategy];
        return {
          totalTrades: prev.totalTrades + 1,
          wins: prev.wins + (won ? 1 : 0),
          losses: prev.losses + (!won && !draw ? 1 : 0),
          sessionPnL: nextPnL,
          peakPnL: nextPeak,
          consecutiveWins: won ? prev.consecutiveWins + 1 : 0,
          consecutiveLosses: !won && !draw ? prev.consecutiveLosses + 1 : 0,
          strategyStats: {
            ...prev.strategyStats,
            [pos.strategy]: {
              wins: strat.wins + (won ? 1 : 0),
              total: strat.total + 1,
              pnl: Number((strat.pnl + pnl).toFixed(2)),
            },
          },
        };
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

      setStatusMessage(
        won
          ? `Shadow WIN (+$${pnl.toFixed(2)}) em ${pos.symbol} (${pos.strategyLabel}).`
          : draw
            ? `Shadow EMPATE ($0.00) em ${pos.symbol}.`
            : `Shadow LOSS (-$${Math.abs(pnl).toFixed(2)}) em ${pos.symbol}. Stake defensivo ajustado.`
      );
      return;
    }

    // 2) Se trava HWM acionou, pausa automaticamente protegendo o lucro
    if (decision.hwmLocked) {
      setIsRunning(false);
      setLastGuardBlock(decision.vetoReason);
      setStatusMessage(
        `Trava High-Water-Mark acionada: lucro preservado em $${sessionStats.sessionPnL.toFixed(2)}.`
      );
      return;
    }

    // 3) Validação global unificada (Execution Safety Guard)
    const openCount =
      mode === 'SHADOW'
        ? openShadowRef.current
          ? 1
          : 0
        : ledger.filter((l) => l.mode === 'DEMO_LIVE' && l.status === 'open').length;

    const safety = evaluatePreTradeSafety({
      stake: decision.recommendedStake,
      accountBalance: effectiveBalance,
      dailyPnL: sessionStats.sessionPnL,
      dailyLossLimit: config.dailyLossLimit,
      dailyProfitTarget: config.dailyProfitTarget,
      consecutiveLosses: sessionStats.consecutiveLosses,
      maxConsecutiveLosses: config.maxConsecutiveLosses,
      openPositionsCount: openCount,
      maxOpenPositions: 1,
      latestDataEpochSec: latestTick.epoch,
      maxStaleSeconds: 45,
      maxStakePctOfBalance: 0.05,
    });

    if (!safety.allowed) {
      setLastGuardBlock(safety.reason ?? 'Bloqueado pelo Execution Safety Guard.');
      if (safety.shouldPauseAutopilot) {
        setIsRunning(false);
        setStatusMessage(safety.reason ?? 'Motor pausado por trava de risco.');
      }
      return;
    }

    // 4) Cooldown mínimo entre entradas (4s) para evitar rajadas em micro-ruído
    const nowMs = Date.now();
    if (nowMs - lastEntryMsRef.current < 4000) return;

    if (decision.direction === 'HOLD' || decision.strategy === 'NONE') {
      setLastGuardBlock(null);
      setStatusMessage(decision.rationale);
      return;
    }

    // 5) Execução (Shadow ou Demo Live)
    lastEntryMsRef.current = nowMs;
    setLastGuardBlock(null);

    if (mode === 'SHADOW') {
      const id = `shd_${nowMs}`;
      const entry: ApexLedgerEntry = {
        id,
        timestamp: new Date().toISOString(),
        mode: 'SHADOW',
        symbol: activeSymbol,
        direction: decision.direction,
        strategy: decision.strategy,
        strategyLabel: decision.strategyLabel,
        regime: decision.regime,
        stake: decision.recommendedStake,
        evAtEntry: decision.netExpectedValuePerDollar,
        entryPrice: latestTick.price,
        status: 'open',
        pnl: 0,
        ticksElapsed: 0,
        targetTicks: config.durationTicks,
      };
      openShadowRef.current = {
        id,
        symbol: activeSymbol,
        direction: decision.direction,
        strategy: decision.strategy,
        strategyLabel: decision.strategyLabel,
        regime: decision.regime,
        stake: decision.recommendedStake,
        entryPrice: latestTick.price,
        ticksRemaining: config.durationTicks,
        targetTicks: config.durationTicks,
        evAtEntry: decision.netExpectedValuePerDollar,
      };
      setActiveShadowPosition({
        symbol: activeSymbol,
        direction: decision.direction,
        entryPrice: latestTick.price,
        stake: decision.recommendedStake,
        ticksRemaining: config.durationTicks,
        targetTicks: config.durationTicks,
        strategyLabel: decision.strategyLabel,
      });
      setLedger((prev) => [entry, ...prev].slice(0, 80));
      setStatusMessage(
        `Shadow ${decision.direction} aberto ($${decision.recommendedStake.toFixed(2)}) · ${decision.strategyLabel} (${config.durationTicks} ticks).`
      );
      return;
    }

    // DEMO_LIVE (dupla confirmação de conta Demo)
    if (accountType !== 'demo' || isSubmittingDemoRef.current) return;
    isSubmittingDemoRef.current = true;

    const dir = decision.direction;
    const strat = decision.strategy;
    const stratLabel = decision.strategyLabel;
    const reg = decision.regime;
    const stake = decision.recommendedStake;
    const ev = decision.netExpectedValuePerDollar;

    void executeTrade(
      dir,
      stake,
      activeSymbol,
      dir === 'CALL' ? 'rise' : 'fall',
      config.durationTicks,
      't',
      'HF_Strike',
      `Apex HFT · ${stratLabel}`
    )
      .then((res) => {
        if (res.success) {
          const entry: ApexLedgerEntry = {
            id: `demo_${res.contractId ?? Date.now()}`,
            timestamp: new Date().toISOString(),
            mode: 'DEMO_LIVE',
            symbol: activeSymbol,
            direction: dir,
            strategy: strat,
            strategyLabel: stratLabel,
            regime: reg,
            stake,
            evAtEntry: ev,
            entryPrice: res.entryPrice ?? latestTick.price,
            status: 'open',
            pnl: 0,
            contractId: res.contractId,
            ticksElapsed: 0,
            targetTicks: config.durationTicks,
          };
          setLedger((prev) => [entry, ...prev].slice(0, 80));
          setStatusMessage(
            `Ordem Demo ${dir} enviada (#${res.contractId}) · $${stake.toFixed(2)} (${stratLabel}).`
          );
        } else {
          setLastGuardBlock(`Deriv recusou ordem Demo: ${res.message}`);
          setStatusMessage(`Ordem Demo não aceita: ${res.message}`);
        }
      })
      .finally(() => {
        isSubmittingDemoRef.current = false;
      });
  }, [
    isRunning,
    isConnected,
    activeSymbol,
    priceTicks,
    mode,
    config,
    decision,
    effectiveBalance,
    sessionStats,
    ledger,
    accountType,
    executeTrade,
  ]);

  const toggleRunning = useCallback(() => {
    if (!isRunning) {
      if (!isConnected || !activeSymbol) {
        setLastGuardBlock('Conecte-se à Deriv e selecione um ativo antes de iniciar o Apex HFT.');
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
          ? `Motor Apex HFT ativo em Shadow Paper sobre ${activeSymbol}.`
          : `Motor Apex HFT ativo em Conta Demo sobre ${activeSymbol}.`
      );
    } else {
      setIsRunning(false);
      setStatusMessage('Motor pausado manualmente.');
    }
  }, [isRunning, isConnected, activeSymbol, mode, accountType]);

  const emergencyStop = useCallback(() => {
    setIsRunning(false);
    openShadowRef.current = null;
    setActiveShadowPosition(null);
    setLastGuardBlock('Kill-Switch acionado manualmente. Execução interrompida.');
    setStatusMessage('Parada de emergência concluída.');
  }, []);

  const resetSession = useCallback(() => {
    setIsRunning(false);
    openShadowRef.current = null;
    setActiveShadowPosition(null);
    setLastGuardBlock(null);
    setSessionStats(createEmptyApexSessionStats());
    setLedger([]);
    setEquityHistory([{ step: 0, time: 'Início', equity: 0, hwmFloor: null }]);
    setStatusMessage('Sessão zerada. Pronto para nova bateria de validação.');
  }, []);

  const updateConfig = useCallback(<K extends keyof ApexHftConfig>(key: K, value: ApexHftConfig[K]) => {
    setConfig((prev) => ({ ...prev, [key]: value }));
  }, []);

  const runInstantBacktest = useCallback(async () => {
    if (!activeSymbol || !isConnected) {
      setBacktestError('Conecte-se à Deriv e selecione um ativo para rodar o replay histórico.');
      return;
    }
    setIsBacktesting(true);
    setBacktestError(null);
    try {
      const raw = await getHistoricalData(activeSymbol, 'candles', 1200, '1m');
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
          `Histórico insuficiente recebido para ${activeSymbol} (${candles.length} velas; mínimo 120).`
        );
        return;
      }
      const result = runApexMicroBacktest(
        activeSymbol,
        candles,
        config,
        accountBalance.balance ?? 500
      );
      setBacktestResult(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao baixar velas da Deriv.';
      setBacktestError(msg);
    } finally {
      setIsBacktesting(false);
    }
  }, [activeSymbol, isConnected, getHistoricalData, config, accountBalance.balance]);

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
    activeShadowPosition,
    backtestResult,
    isBacktesting,
    backtestError,
    runInstantBacktest,
  };
}
