// /src/components/labs/ApexOmniDeskV10.tsx
// Apex Omni-Desk v10 — Suíte Quantitativa Nativa Deriv.com Multipliers (Sem MT5/Python)
// Une a mecânica de preço (ATR SL/TP + Break-Even 1R + Trailing ATR) do Omni-Desk v9.1
// com o Caçador Multi-Ativos Walk-Forward OOS do Apex HFT Desk + Filtro de Kalman 1D,
// Expoente de Hurst (R/S), Entropia Bandt-Pompe/Shannon e Kelly Bayesiano Fracionário.
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Crosshair,
  Download,
  Flame,
  Layers,
  Play,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Terminal,
  Trophy,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { OmniV10Chart } from '@/components/labs/OmniV10Chart';
import {
  computeBayesianKellySnapshot,
  computeHurstExponent,
  computeMultiplierOrderUsdLimits,
  computeMultiplierPnlUsd,
  computeOmniV10Telemetry,
  computeReturnEntropy,
  createInitialV10ShadowVariants,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  enrichOmniV10Candles,
  evaluateOmniV10Signal,
  evaluatePositionProtection,
  formatUsd,
  formatV10Price,
  getOmniV10AssetSpec,
  OMNI_V10_ASSET_UNIVERSE,
  OMNI_V10_BANKROLL_PRESETS,
  recomputeShadowVariantMetrics,
  selectOptimalMultiplier,
  warmStartShadowVariants,
} from '@/engines/omni-v10-quant-engine';
import {
  checkClaritasDerivCredentials,
  OmniV10DerivBridge,
  scanDerivUniverseOos,
  type DerivAuthCheckStatus,
  type DerivOpenContractUpdate,
  type RawOhlcCandle,
} from '@/services/omni-v10-deriv-bridge';
import type {
  HunterAssetScanResult,
  OmniV10AccountState,
  OmniV10AssetClass,
  OmniV10Candle,
  OmniV10ClosedTrade,
  OmniV10ConnectionState,
  OmniV10DecisionLog,
  OmniV10EquityPoint,
  OmniV10ExecutionMode,
  OmniV10Position,
  OmniV10RiskConfig,
  OmniV10ShadowVariant,
  OmniV10Side,
  OmniV10Tick,
} from '@/types/omni-desk-v10';
import { cn } from '@/lib/utils';

type WorkspaceTab = 'HUNTER' | 'POSITIONS' | 'ARENA' | 'GOVERNANCE' | 'LOGS';
type HunterFilterClass = 'ALL' | 'SYNTH_24X7' | OmniV10AssetClass;

const MAX_LOGS = 200;
const MAX_TICKS = 90;
const STORAGE_CONFIG_KEY = 'claritas_apex_omni_v10_config_v3';
const LEGACY_STORAGE_KEYS = [
  'claritas_apex_omni_v10_config_v2',
  'claritas_apex_omni_v10_config_v1',
];

function loadInitialRiskConfig(): OmniV10RiskConfig {
  if (typeof window === 'undefined') return DEFAULT_OMNI_V10_RISK_CONFIG;
  try {
    const savedV3 = window.localStorage.getItem(STORAGE_CONFIG_KEY);
    if (savedV3) {
      return { ...DEFAULT_OMNI_V10_RISK_CONFIG, ...(JSON.parse(savedV3) as Partial<OmniV10RiskConfig>) };
    }
    // Migra banca e metas do usuário de versões anteriores, adotando os novos limiares matemáticos calibrados (v10.2)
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

export function ApexOmniDeskV10() {
  // ---- Estado Principal ----
  const [executionMode, setExecutionMode] = useState<OmniV10ExecutionMode>('DERIV_LIVE_PAPER');
  const [realModeConfirmed, setRealModeConfirmed] = useState(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string>('1HZ25V');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('HUNTER');
  const [armed, setArmed] = useState(false);
  const [dataSource, setDataSource] = useState<'DERIV_WS' | 'FALLBACK_SIM'>('DERIV_WS');
  const [credsStatus, setCredsStatus] = useState<DerivAuthCheckStatus>({
    hasDemoCreds: false,
    hasRealCreds: false,
  });

  // ---- Overlays do Gráfico ----
  const [showKalman, setShowKalman] = useState(true);
  const [showVwap, setShowVwap] = useState(true);
  const [showKeltner, setShowKeltner] = useState(true);
  const [showBreakouts, setShowBreakouts] = useState(true);

  // ---- Configuração de Risco & Governança ----
  const [riskConfig, setRiskConfig] = useState<OmniV10RiskConfig>(() => loadInitialRiskConfig());

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(riskConfig));
    } catch {
      // ignore
    }
  }, [riskConfig]);

  // ---- Dados de Mercado ----
  const [rawCandles, setRawCandles] = useState<RawOhlcCandle[]>([]);
  const [recentTicks, setRecentTicks] = useState<OmniV10Tick[]>([]);
  const [lastTick, setLastTick] = useState<OmniV10Tick | null>(null);

  // ---- Conta, Posições, Histórico, Arena & Logs ----
  const [account, setAccount] = useState<OmniV10AccountState>(() => {
    const initialBankroll = riskConfig.bankrollUsd;
    return {
      mode: 'DERIV_LIVE_PAPER',
      connectionState: 'CONNECTING',
      loginId: null,
      currency: 'USD',
      balanceUsd: initialBankroll,
      equityUsd: initialBankroll,
      floatingPnlUsd: 0,
      realizedDailyPnlUsd: 0,
      sessionPeakPnlUsd: 0,
      hwmFloorUsd: null,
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

  // ---- Governador de Cooldown & Travas ----
  const [consecutiveLosses, setConsecutiveLosses] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState<number | null>(null);
  const [cooldownNowMs, setCooldownNowMs] = useState<number>(() => Date.now());
  const [hardLockReason, setHardLockReason] = useState<string | null>(null);

  // Ticker de 1 segundo ativo SOMENTE durante cooldown (evita contador congelado sem ticks)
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

  // ---- Estado do Caçador Multi-Ativos OOS ----
  const [hunterFilter, setHunterFilter] = useState<HunterFilterClass>('SYNTH_24X7');
  const [hunterResults, setHunterResults] = useState<HunterAssetScanResult[]>([]);
  const [hunterScanning, setHunterScanning] = useState(false);
  const [hunterProgress, setHunterProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 0,
  });
  const [hunterSearch, setHunterSearch] = useState('');

  // ---- Refs estáveis para callbacks de alta frequência ----
  const bridgeRef = useRef<OmniV10DerivBridge | null>(null);
  const riskConfigRef = useRef(riskConfig);
  const armedRef = useRef(armed);
  const executionModeRef = useRef(executionMode);
  const selectedSymbolRef = useRef(selectedSymbol);
  const positionsRef = useRef(positions);
  const closedTradesRef = useRef(closedTrades);
  const accountRef = useRef(account);
  const hardLockRef = useRef(hardLockReason);
  const cooldownUntilRef = useRef(cooldownUntil);
  const consecutiveLossesRef = useRef(consecutiveLosses);
  const rawCandlesRef = useRef(rawCandles);
  const recentTicksRef = useRef(recentTicks);
  const liveMultipliersRef = useRef(liveMultipliersBySymbol);
  const lastEntryBarRef = useRef<number>(0);
  const lastCloseAtRef = useRef<number>(0);
  const lastCloseBarTsRef = useRef<number>(0);
  const closingPositionIdsRef = useRef<Set<string>>(new Set());
  const hunterAbortRef = useRef<AbortController | null>(null);
  const orderInFlightRef = useRef(false);

  riskConfigRef.current = riskConfig;
  armedRef.current = armed;
  executionModeRef.current = executionMode;
  selectedSymbolRef.current = selectedSymbol;
  positionsRef.current = positions;
  closedTradesRef.current = closedTrades;
  accountRef.current = account;
  hardLockRef.current = hardLockReason;
  cooldownUntilRef.current = cooldownUntil;
  consecutiveLossesRef.current = consecutiveLosses;
  rawCandlesRef.current = rawCandles;
  recentTicksRef.current = recentTicks;
  liveMultipliersRef.current = liveMultipliersBySymbol;

  const spec = useMemo(() => {
    const base = getOmniV10AssetSpec(selectedSymbol);
    const liveMults = liveMultipliersBySymbol[selectedSymbol];
    if (liveMults && liveMults.length > 0) {
      return { ...base, supportedMultipliers: liveMults };
    }
    return base;
  }, [selectedSymbol, liveMultipliersBySymbol]);

  const enrichedCandles: OmniV10Candle[] = useMemo(
    () => enrichOmniV10Candles(rawCandles.slice(-160)),
    [rawCandles]
  );

  const telemetry = useMemo(
    () => computeOmniV10Telemetry(enrichedCandles, recentTicks, spec, riskConfig),
    [enrichedCandles, recentTicks, spec, riskConfig]
  );

  const kellySnapshot = useMemo(
    () => computeBayesianKellySnapshot(closedTrades, account.balanceUsd, riskConfig),
    [closedTrades, account.balanceUsd, riskConfig]
  );

  const sessionMetrics = useMemo(() => {
    const total = closedTrades.length;
    if (total === 0) {
      return { total: 0, wins: 0, winRate: 0, profitFactor: 0, expectancyR: 0, totalPnl: 0 };
    }
    let wins = 0;
    let grossWin = 0;
    let grossLoss = 0;
    let sumR = 0;
    let totalPnl = 0;
    for (const t of closedTrades) {
      if (t.pnlUsd >= 0) {
        wins += 1;
        grossWin += t.pnlUsd;
      } else {
        grossLoss += Math.abs(t.pnlUsd);
      }
      sumR += t.rMultiple;
      totalPnl += t.pnlUsd;
    }
    return {
      total,
      wins,
      winRate: (wins / total) * 100,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 0,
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

  // ---- Fechamento unificado de posição ----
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
      lastCloseAtRef.current = closedNow;
      lastCloseBarTsRef.current = Math.floor(closedNow / 60_000) * 60_000;

      const cfg = riskConfigRef.current;
      const dir = pos.side === 'MULTUP' ? 1 : -1;
      const initialRiskPts = Math.max(
        Math.abs(pos.entryPrice - pos.initialStopLossPrice),
        pos.entryPrice * 0.0001
      );
      const rMultiple = Number((((exitPrice - pos.entryPrice) * dir) / initialRiskPts).toFixed(2));
      const computed = computeMultiplierPnlUsd({
        side: pos.side,
        stakeUsd: pos.stakeUsd,
        multiplier: pos.multiplier,
        entryPrice: pos.entryPrice,
        currentPrice: exitPrice,
        commissionUsd: pos.commissionUsd,
      });
      const finalPnl =
        typeof brokerPnlOverride === 'number' && Number.isFinite(brokerPnlOverride)
          ? Number(brokerPnlOverride.toFixed(2))
          : computed.pnlUsd;

      const closed: OmniV10ClosedTrade = {
        id: pos.id,
        contractId: pos.contractId,
        symbol: pos.symbol,
        side: pos.side,
        mode: pos.mode,
        stakeUsd: pos.stakeUsd,
        multiplier: pos.multiplier,
        entryPrice: pos.entryPrice,
        exitPrice,
        openedAt: pos.openedAt,
        closedAt: Date.now(),
        pnlUsd: finalPnl,
        commissionUsd: pos.commissionUsd,
        slippageBps: pos.slippageBps,
        rMultiple,
        maxFavorableR: pos.maxFavorableR,
        maxAdverseR: pos.maxAdverseR,
        closeReason: reason,
        regimeAtEntry: pos.regimeAtEntry,
        strategyAtEntry: pos.strategyAtEntry,
      };

      setPositions((prev) => prev.filter((p) => p.id !== pos.id));
      setClosedTrades((prev) => [closed, ...prev].slice(0, 150));

      // Atualiza saldo paper, curva de capital e governança diária / HWM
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
            timestamp: Date.now(),
            equityUsd: nextBalance,
            hwmFloorUsd:
              nextHwmFloor !== null ? Number((baseBankroll + nextHwmFloor).toFixed(2)) : null,
          },
        ]);

        // Dispara travas institucionais se violadas
        if (nextRealized <= -cfg.dailyMaxLossUsd) {
          setArmed(false);
          setHardLockReason(`Daily Max Drawdown Lock atingido (${formatUsd(nextRealized, true)})`);
          pushLog('RISK', pos.symbol, `TRAVA DIÁRIA ATIVADA: perda ${formatUsd(nextRealized, true)} atingiu limite -$${cfg.dailyMaxLossUsd.toFixed(2)}.`);
        } else if (cfg.dailyProfitTargetUsd > 0 && nextRealized >= cfg.dailyProfitTargetUsd) {
          setArmed(false);
          setHardLockReason(`Meta diária atingida (${formatUsd(nextRealized, true)}) — lucros protegidos!`);
          pushLog('RISK', pos.symbol, `META DIÁRIA ATINGIDA: ${formatUsd(nextRealized, true)} >= +$${cfg.dailyProfitTargetUsd.toFixed(2)}. Robô desarmado.`);
        } else if (nextHwmFloor !== null && nextRealized <= nextHwmFloor && finalPnl < 0) {
          setArmed(false);
          setHardLockReason(`High-Water Mark Lock acionado (piso ${formatUsd(nextHwmFloor, true)} sobre pico ${formatUsd(nextPeak, true)})`);
          pushLog('RISK', pos.symbol, `HWM LOCK ACIONADO: lucro protegido em ${formatUsd(nextRealized, true)} (50% do pico ${formatUsd(nextPeak, true)}).`);
        }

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

      // Cooldown de stops consecutivos
      if (finalPnl < -0.05) {
        const nextLosses = consecutiveLossesRef.current + 1;
        setConsecutiveLosses(nextLosses);
        if (nextLosses >= cfg.consecutiveLossLimit) {
          const until = Date.now() + cfg.cooldownMinutes * 60_000;
          setCooldownUntil(until);
          pushLog(
            'GUARD',
            pos.symbol,
            `Cooldown de ${cfg.cooldownMinutes} min ativado após ${nextLosses} stops seguidos.`
          );
        }
      } else if (finalPnl > 0.05) {
        setConsecutiveLosses(0);
      }

      pushLog(
        'EXEC',
        pos.symbol,
        `CLOSE ${pos.side} x${pos.multiplier} @ ${formatV10Price(exitPrice, getOmniV10AssetSpec(pos.symbol).decimals)} | ${reason} | ${rMultiple >= 0 ? '+' : ''}${rMultiple.toFixed(2)}R | ${formatUsd(finalPnl, true)}`
      );
    },
    [pushLog]
  );

  // ---- Execução de nova ordem (Manual ou Automática) ----
  const openOrder = useCallback(
    async (params: {
      side: OmniV10Side;
      strategy: OmniV10Position['strategyAtEntry'];
      entryPrice: number;
      stopLossPrice: number;
      takeProfitPrice: number;
      multiplier: number;
      stakeUsd: number;
      stopLossUsd: number;
      takeProfitUsd: number;
      regime: OmniV10Position['regimeAtEntry'];
      hurst: number;
      entropy: number;
      kalmanSlope: number;
      reason: string;
    }) => {
      if (orderInFlightRef.current) return;
      const cfg = riskConfigRef.current;
      const mode = executionModeRef.current;
      const activeSpec = getOmniV10AssetSpec(selectedSymbolRef.current);

      if (positionsRef.current.length >= cfg.maxConcurrentPositions) {
        pushLog('GUARD', activeSpec.symbol, 'Ordem bloqueada: limite de posições simultâneas atingido.');
        return;
      }

      if (accountRef.current.balanceUsd < Math.max(1, params.stakeUsd)) {
        pushLog('RISK', activeSpec.symbol, `Saldo insuficiente ($${accountRef.current.balanceUsd.toFixed(2)}) para stake $${params.stakeUsd.toFixed(2)}.`);
        return;
      }

      orderInFlightRef.current = true;
      try {
        // Fricção realista no Paper Mode (slippage configurável + comissão de abertura)
        const slippageFactor =
          mode === 'DERIV_LIVE_PAPER'
            ? (params.side === 'MULTUP' ? 1 : -1) * (cfg.paperSlippageBps / 10000)
            : 0;
        let fillPrice = params.entryPrice * (1 + slippageFactor);
        const commissionUsd = Number(
          (params.stakeUsd * params.multiplier * (activeSpec.estimatedCommissionBps / 10000)).toFixed(3)
        );
        let contractId: number | null = null;

        if (mode === 'DERIV_API_DEMO' || mode === 'DERIV_API_REAL') {
          if (!bridgeRef.current) {
            pushLog('RISK', activeSpec.symbol, 'Ponte Deriv API não conectada.');
            return;
          }
          const res = await bridgeRef.current.executeMultiplierOrder({
            symbol: activeSpec.symbol,
            side: params.side,
            stakeUsd: params.stakeUsd,
            multiplier: params.multiplier,
            stopLossUsd: params.stopLossUsd,
            takeProfitUsd: params.takeProfitUsd,
          });
          if (!res.ok || !res.contractId) {
            pushLog('RISK', activeSpec.symbol, `Deriv rejeitou ordem: ${res.error ?? 'Erro desconhecido'}`);
            return;
          }
          contractId = res.contractId;
          if (res.entrySpot && res.entrySpot > 0) fillPrice = res.entrySpot;
        }

        const slDist = Math.abs(params.entryPrice - params.stopLossPrice);
        const tpDist = Math.abs(params.takeProfitPrice - params.entryPrice);
        const adjustedSl = params.side === 'MULTUP' ? fillPrice - slDist : fillPrice + slDist;
        const adjustedTp = params.side === 'MULTUP' ? fillPrice + tpDist : fillPrice - tpDist;

        const newPos: OmniV10Position = {
          id: `v10-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          contractId,
          symbol: activeSpec.symbol,
          side: params.side,
          mode,
          stakeUsd: params.stakeUsd,
          multiplier: params.multiplier,
          entryPrice: fillPrice,
          currentPrice: fillPrice,
          stopLossPrice: adjustedSl,
          initialStopLossPrice: adjustedSl,
          takeProfitPrice: adjustedTp,
          stopLossUsd: params.stopLossUsd,
          takeProfitUsd: params.takeProfitUsd,
          commissionUsd,
          slippageBps: mode === 'DERIV_LIVE_PAPER' ? cfg.paperSlippageBps : 0,
          openedAt: Date.now(),
          floatingPnlUsd: -commissionUsd,
          rMultiple: 0,
          maxFavorableR: 0,
          maxAdverseR: 0,
          breakEvenArmed: false,
          trailingUpdates: 0,
          regimeAtEntry: params.regime,
          strategyAtEntry: params.strategy,
          hurstAtEntry: params.hurst,
          entropyAtEntry: params.entropy,
          kalmanSlopeAtEntry: params.kalmanSlope,
        };

        setPositions((prev) => [newPos, ...prev]);
        pushLog(
          'EXEC',
          activeSpec.symbol,
          `OPEN ${params.side} $${params.stakeUsd.toFixed(2)} x${params.multiplier} @ ${formatV10Price(fillPrice, activeSpec.decimals)} | SL $${params.stopLossUsd.toFixed(2)} | TP $${params.takeProfitUsd.toFixed(2)}`,
          params.reason
        );
      } finally {
        orderInFlightRef.current = false;
      }
    },
    [pushLog]
  );

  // ---- Encerrar posição manualmente ou Kill Switch ----
  const closePositionManually = useCallback(
    async (pos: OmniV10Position, reason: OmniV10ClosedTrade['closeReason'] = 'MANUAL') => {
      if ((pos.mode === 'DERIV_API_DEMO' || pos.mode === 'DERIV_API_REAL') && pos.contractId && bridgeRef.current) {
        await bridgeRef.current.sellMultiplierContract(pos.contractId);
      }
      finalizeClosedPosition(pos, pos.currentPrice, reason);
    },
    [finalizeClosedPosition]
  );

  const triggerKillSwitch = useCallback(async () => {
    setArmed(false);
    const openList = [...positionsRef.current];
    for (const p of openList) {
      await closePositionManually(p, 'KILL_SWITCH');
    }
    pushLog('RISK', selectedSymbolRef.current, `KILL SWITCH ACIONADO: ${openList.length} contrato(s) encerrado(s) e motor desarmado.`);
  }, [closePositionManually, pushLog]);

  // ---- Ordem Manual Rápida (MULTUP / MULTDOWN) ----
  const handleManualTrade = useCallback(
    (side: OmniV10Side) => {
      if (!lastTick || enrichedCandles.length < 10) return;
      const entry = side === 'MULTUP' ? lastTick.ask : lastTick.bid;
      const atr = Math.max(telemetry.atr, entry * 0.0004);
      const stopDist = atr * riskConfig.atrStopMult;
      const tpDist = atr * riskConfig.atrTakeProfitMult;
      const stopLossPrice = side === 'MULTUP' ? entry - stopDist : entry + stopDist;
      const takeProfitPrice = side === 'MULTUP' ? entry + tpDist : entry - tpDist;
      const multiplier = selectOptimalMultiplier(spec, entry, stopDist, riskConfig.multiplierOverride);
      const stakeUsd =
        riskConfig.stakeMode === 'BAYESIAN_KELLY'
          ? kellySnapshot.recommendedStakeUsd
          : Math.max(1.0, riskConfig.fixedStakeUsd);
      const { stopLossUsd, takeProfitUsd } = computeMultiplierOrderUsdLimits({
        stakeUsd,
        multiplier,
        entryPrice: entry,
        stopDistancePts: stopDist,
        takeProfitDistancePts: tpDist,
      });

      void openOrder({
        side,
        strategy: 'MANUAL',
        entryPrice: entry,
        stopLossPrice,
        takeProfitPrice,
        multiplier,
        stakeUsd,
        stopLossUsd,
        takeProfitUsd,
        regime: telemetry.regime,
        hurst: telemetry.hurstExponent,
        entropy: telemetry.returnEntropy,
        kalmanSlope: telemetry.kalmanSlopeNormalized,
        reason: `Ordem manual ${side} protegida por SL ATR (${riskConfig.atrStopMult}x) + Break-Even ${riskConfig.breakEvenTriggerR}R`,
      });
    },
    [lastTick, enrichedCandles.length, telemetry, riskConfig, spec, kellySnapshot, openOrder]
  );

  // ---- Processamento de cada Tick em Tempo Real (Velas + Proteção + Arena Shadow + Auto-Trade) ----
  const processIncomingTick = useCallback(
    (tick: OmniV10Tick) => {
      if (tick.symbol !== selectedSymbolRef.current) return;
      setLastTick(tick);

      const nextTicks = [...recentTicksRef.current, tick].slice(-MAX_TICKS);
      recentTicksRef.current = nextTicks;
      setRecentTicks(nextTicks);

      // Atualiza a vela M1 atual ou abre nova barra
      const bucketTs = Math.floor(tick.timestamp / 60000) * 60000;
      const prevRaw = rawCandlesRef.current;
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
        ].slice(-220);
      }
      rawCandlesRef.current = nextRaw;
      setRawCandles(nextRaw);

      if (nextRaw.length < 20) return;

      const cfg = riskConfigRef.current;
      const baseSpec = getOmniV10AssetSpec(tick.symbol);
      const liveMults = liveMultipliersRef.current[tick.symbol];
      const activeSpec =
        liveMults && liveMults.length > 0 ? { ...baseSpec, supportedMultipliers: liveMults } : baseSpec;

      // Calcula enriquecimento + Hurst + Entropia 1 ÚNICA VEZ por tick (reduz ~75% de CPU!)
      const candles = enrichOmniV10Candles(nextRaw.slice(-160));
      const closes = candles.map((c) => c.close);
      const sharedStructural = {
        hurstExponent: computeHurstExponent(closes.slice(-120)),
        returnEntropy: computeReturnEntropy(closes, 64),
      };
      const liveTel = computeOmniV10Telemetry(candles, nextTicks, activeSpec, cfg, sharedStructural);
      const currentAtr = liveTel.atr;

      // 1. Atualiza posições abertas (Break-Even 1R + Trailing Stop ATR + P&L Flutuante)
      if (positionsRef.current.length > 0) {
        let totalFloating = 0;
        const stillOpen: OmniV10Position[] = [];
        const toClose: Array<{ pos: OmniV10Position; exitPrice: number; reason: OmniV10ClosedTrade['closeReason'] }> = [];

        for (const pos of positionsRef.current) {
          if (closingPositionIdsRef.current.has(pos.id)) continue;
          if (pos.symbol !== tick.symbol) {
            stillOpen.push(pos);
            totalFloating += pos.floatingPnlUsd;
            continue;
          }
          const markPrice = pos.side === 'MULTUP' ? tick.bid : tick.ask;
          const evalRes = evaluatePositionProtection({
            position: pos,
            currentPrice: markPrice,
            atr: currentAtr,
            config: cfg,
          });

          if (evalRes.stopLossMoved && evalRes.protectionEvent) {
            pushLog('GUARD', pos.symbol, evalRes.protectionEvent);
            if (
              (pos.mode === 'DERIV_API_DEMO' || pos.mode === 'DERIV_API_REAL') &&
              pos.contractId &&
              bridgeRef.current
            ) {
              void bridgeRef.current.updateMultiplierLimits({
                contractId: pos.contractId,
                stopLossUsd: Math.max(0.2, Number((pos.stakeUsd * 0.1).toFixed(2))),
              });
            }
          }

          if (evalRes.shouldClose && evalRes.closeReason) {
            if (
              (pos.mode === 'DERIV_API_DEMO' || pos.mode === 'DERIV_API_REAL') &&
              pos.contractId &&
              bridgeRef.current &&
              (evalRes.closeReason === 'BREAK_EVEN' || evalRes.closeReason === 'TRAILING_STOP')
            ) {
              void bridgeRef.current.sellMultiplierContract(pos.contractId);
            }
            toClose.push({ pos: evalRes.updatedPosition, exitPrice: markPrice, reason: evalRes.closeReason });
          } else {
            stillOpen.push(evalRes.updatedPosition);
            totalFloating += evalRes.updatedPosition.floatingPnlUsd;
          }
        }

        if (toClose.length > 0) {
          for (const item of toClose) {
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

      // 2. Atualiza Arena Shadow (3 modelos em paralelo — trava 1 entrada/barra + SL/TP pós-slippage)
      setShadowVariants((prevVariants) =>
        prevVariants.map((variant) => {
          const vCfg: OmniV10RiskConfig = { ...cfg, ...variant.overrides };
          if (variant.openPosition && variant.openPosition.symbol === tick.symbol) {
            const mark = variant.openPosition.side === 'MULTUP' ? tick.bid : tick.ask;
            const evalRes = evaluatePositionProtection({
              position: variant.openPosition,
              currentPrice: mark,
              atr: currentAtr,
              config: vCfg,
            });
            if (evalRes.shouldClose && evalRes.closeReason) {
              const p = evalRes.updatedPosition;
              const dir = p.side === 'MULTUP' ? 1 : -1;
              const riskPts = Math.max(Math.abs(p.entryPrice - p.initialStopLossPrice), p.entryPrice * 0.0001);
              const rMult = Number((((mark - p.entryPrice) * dir) / riskPts).toFixed(2));
              const closed: OmniV10ClosedTrade = {
                id: p.id,
                contractId: null,
                symbol: p.symbol,
                side: p.side,
                mode: 'DERIV_LIVE_PAPER',
                stakeUsd: p.stakeUsd,
                multiplier: p.multiplier,
                entryPrice: p.entryPrice,
                exitPrice: mark,
                openedAt: p.openedAt,
                closedAt: Date.now(),
                pnlUsd: p.floatingPnlUsd,
                commissionUsd: p.commissionUsd,
                slippageBps: cfg.paperSlippageBps,
                rMultiple: rMult,
                maxFavorableR: p.maxFavorableR,
                maxAdverseR: p.maxAdverseR,
                closeReason: evalRes.closeReason,
                regimeAtEntry: p.regimeAtEntry,
                strategyAtEntry: p.strategyAtEntry,
              };
              return recomputeShadowVariantMetrics({
                ...variant,
                openPosition: null,
                liveTradesCount: variant.liveTradesCount + 1,
                closedTrades: [closed, ...variant.closedTrades].slice(0, 80),
              });
            }
            return { ...variant, openPosition: evalRes.updatedPosition };
          }

          // Trava de 1 entrada por barra M1 idêntica ao Motor Principal!
          if (!variant.openPosition && variant.lastEntryBarTs !== bucketTs) {
            const vTel = computeOmniV10Telemetry(candles, nextTicks, activeSpec, vCfg, sharedStructural);
            const vKelly = computeBayesianKellySnapshot(variant.closedTrades, cfg.bankrollUsd, vCfg);
            const vDec = evaluateOmniV10Signal({
              candles,
              telemetry: vTel,
              spec: activeSpec,
              config: vCfg,
              kelly: vKelly,
              currentBid: tick.bid,
              currentAsk: tick.ask,
            });
            if (vDec.action !== 'HOLD') {
              const side: OmniV10Side = vDec.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN';
              const slip = (side === 'MULTUP' ? 1 : -1) * (cfg.paperSlippageBps / 10000);
              const fill = vDec.entryPrice * (1 + slip);
              const slDist = Math.abs(vDec.entryPrice - vDec.stopLossPrice);
              const tpDist = Math.abs(vDec.takeProfitPrice - vDec.entryPrice);
              const adjSl = side === 'MULTUP' ? fill - slDist : fill + slDist;
              const adjTp = side === 'MULTUP' ? fill + tpDist : fill - tpDist;
              const comm = Number(
                (vDec.stakeUsd * vDec.multiplier * (activeSpec.estimatedCommissionBps / 10000)).toFixed(3)
              );
              const shadowPos: OmniV10Position = {
                id: `sh-${variant.id}-${Date.now()}`,
                contractId: null,
                symbol: activeSpec.symbol,
                side,
                mode: 'DERIV_LIVE_PAPER',
                stakeUsd: vDec.stakeUsd,
                multiplier: vDec.multiplier,
                entryPrice: fill,
                currentPrice: fill,
                stopLossPrice: adjSl,
                initialStopLossPrice: adjSl,
                takeProfitPrice: adjTp,
                stopLossUsd: vDec.stopLossUsd,
                takeProfitUsd: vDec.takeProfitUsd,
                commissionUsd: comm,
                slippageBps: cfg.paperSlippageBps,
                openedAt: Date.now(),
                floatingPnlUsd: -comm,
                rMultiple: 0,
                maxFavorableR: 0,
                maxAdverseR: 0,
                breakEvenArmed: false,
                trailingUpdates: 0,
                regimeAtEntry: vDec.regime,
                strategyAtEntry: vDec.strategy,
                hurstAtEntry: vTel.hurstExponent,
                entropyAtEntry: vTel.returnEntropy,
                kalmanSlopeAtEntry: vTel.kalmanSlopeNormalized,
              };
              return { ...variant, openPosition: shadowPos, lastEntryBarTs: bucketTs };
            }
          }
          return variant;
        })
      );

      // 3. Execução Automática do Motor Principal (quando ARMADO e sem travas)
      if (!armedRef.current) return;
      if (hardLockRef.current) return;
      if (cooldownUntilRef.current && Date.now() < cooldownUntilRef.current) return;
      if (positionsRef.current.length >= cfg.maxConcurrentPositions) return;
      if (lastEntryBarRef.current === bucketTs) return; // Máx 1 entrada por barra M1
      // Período refratário pós-fechamento: impede reentrada imediata no mesmo topo/fundo do TP ou SL!
      if (lastCloseBarTsRef.current === bucketTs || Date.now() - lastCloseAtRef.current < 25_000) {
        return;
      }

      const liveKelly = computeBayesianKellySnapshot(
        closedTradesRef.current,
        accountRef.current.balanceUsd,
        cfg
      );
      const signal = evaluateOmniV10Signal({
        candles,
        telemetry: liveTel,
        spec: activeSpec,
        config: cfg,
        kelly: liveKelly,
        currentBid: tick.bid,
        currentAsk: tick.ask,
      });

      if (signal.action !== 'HOLD') {
        lastEntryBarRef.current = bucketTs;
        void openOrder({
          side: signal.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN',
          strategy: signal.strategy,
          entryPrice: signal.entryPrice,
          stopLossPrice: signal.stopLossPrice,
          takeProfitPrice: signal.takeProfitPrice,
          multiplier: signal.multiplier,
          stakeUsd: signal.stakeUsd,
          stopLossUsd: signal.stopLossUsd,
          takeProfitUsd: signal.takeProfitUsd,
          regime: signal.regime,
          hurst: liveTel.hurstExponent,
          entropy: liveTel.returnEntropy,
          kalmanSlope: liveTel.kalmanSlopeNormalized,
          reason: signal.reason,
        });
      }
    },
    [finalizeClosedPosition, openOrder, pushLog]
  );

  // ---- Atualização de Contrato Real via WebSocket Deriv (Demo/Real) ----
  const handleBrokerContractUpdate = useCallback(
    (upd: DerivOpenContractUpdate) => {
      const target = positionsRef.current.find((p) => p.contractId === upd.contractId);
      if (!target) return;
      if (upd.isSold) {
        const reason: OmniV10ClosedTrade['closeReason'] =
          upd.profitUsd >= 0 ? 'TAKE_PROFIT' : target.breakEvenArmed ? 'BREAK_EVEN' : 'STOP_LOSS';
        finalizeClosedPosition(
          target,
          upd.sellSpot ?? upd.currentSpot ?? target.currentPrice,
          reason,
          upd.profitUsd
        );
      } else {
        setPositions((prev) =>
          prev.map((p) =>
            p.contractId === upd.contractId
              ? {
                  ...p,
                  currentPrice: upd.currentSpot || p.currentPrice,
                  floatingPnlUsd: Number(upd.profitUsd.toFixed(2)),
                }
              : p
          )
        );
      }
    },
    [finalizeClosedPosition]
  );

  // ---- Ciclo de Vida da Ponte Deriv WebSocket ----
  useEffect(() => {
    const bridge = new OmniV10DerivBridge({
      onConnectionChange: (state: OmniV10ConnectionState, detail?: string) => {
        setAccount((prev) => ({
          ...prev,
          mode: executionModeRef.current,
          connectionState: state,
          lastError: state === 'ERROR' ? detail ?? 'Erro na conexão Deriv' : null,
        }));
        if (detail) {
          pushLog(state === 'ERROR' ? 'RISK' : 'INFO', selectedSymbolRef.current, detail);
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
      onHistoryCandles: (sym, candles, source) => {
        if (sym !== selectedSymbolRef.current) return;
        setDataSource(source);
        rawCandlesRef.current = candles;
        setRawCandles(candles);
        recentTicksRef.current = [];
        setRecentTicks([]);

        // Pré-aquecimento instantâneo da Arena Shadow nas 160 velas M1 reais carregadas
        const activeSpec = getOmniV10AssetSpec(sym);
        const enriched = enrichOmniV10Candles(candles.slice(-160));
        const warmed = warmStartShadowVariants({
          candles: enriched,
          spec: activeSpec,
          config: riskConfigRef.current,
        });
        setShadowVariants(warmed);

        const totalWarmTrades = warmed.reduce((acc, v) => acc + v.warmupTradesCount, 0);
        pushLog(
          'INFO',
          sym,
          `Histórico carregado: ${candles.length} velas M1 (${source === 'DERIV_WS' ? 'Deriv.com Ao Vivo' : 'Fallback Local'}) · Arena Shadow pré-aquecida (${totalWarmTrades} trades OOS nos 3 modelos).`
        );
      },
      onTick: processIncomingTick,
      onPing: (pingMs) => {
        setAccount((prev) => ({ ...prev, pingMs }));
      },
      onContractUpdate: handleBrokerContractUpdate,
      onLiveMultipliers: (sym, multipliers) => {
        setLiveMultipliersBySymbol((prev) => ({ ...prev, [sym]: multipliers }));
      },
    });

    bridgeRef.current = bridge;
    void bridge.connect(executionMode, selectedSymbolRef.current);

    return () => {
      bridge.disconnect();
      bridgeRef.current = null;
    };
  }, [executionMode, processIncomingTick, handleBrokerContractUpdate, pushLog]);

  // ---- Troca de ativo sem reconectar o socket ----
  const handleSelectSymbol = useCallback(
    (nextSymbol: string) => {
      if (nextSymbol === selectedSymbolRef.current) return;
      setSelectedSymbol(nextSymbol);
      selectedSymbolRef.current = nextSymbol;
      lastEntryBarRef.current = 0;
      setLastTick(null);
      setShadowVariants(createInitialV10ShadowVariants(nextSymbol));
      void bridgeRef.current?.switchSymbol(nextSymbol);
      pushLog('HUNTER', nextSymbol, `Mesa sintonizada em ${getOmniV10AssetSpec(nextSymbol).label} (${nextSymbol}).`);
    },
    [pushLog]
  );

  // ---- Caçador Multi-Ativos Walk-Forward OOS ----
  const runHunterScan = useCallback(
    async (filterOverride?: HunterFilterClass) => {
      if (hunterAbortRef.current) {
        hunterAbortRef.current.abort();
      }
      const controller = new AbortController();
      hunterAbortRef.current = controller;

      const filterToUse = filterOverride ?? hunterFilter;
      setHunterScanning(true);
      setHunterProgress({ done: 0, total: 0 });
      pushLog('HUNTER', selectedSymbolRef.current, `Caçador OOS iniciado (${filterToUse}) — baixando 180 velas M1 reais da Deriv...`);

      try {
        const results = await scanDerivUniverseOos({
          config: riskConfigRef.current,
          filterClass: filterToUse,
          signal: controller.signal,
          onProgress: (done, total) => {
            setHunterProgress({ done, total });
          },
        });
        if (controller.signal.aborted) return;
        setHunterResults(results);

        const top = results[0];
        if (top) {
          pushLog(
            'HUNTER',
            top.symbol,
            `Caçador OOS concluído (${results.length} ativos): #1 ${top.shortLabel} — Score ${top.compositeScore}/100 | ${top.verdict} | OOS E(R) ${top.oosExpectancyR >= 0 ? '+' : ''}${top.oosExpectancyR.toFixed(2)}R | PF ${top.oosProfitFactor.toFixed(2)}`
          );

          if (
            riskConfigRef.current.autoRotateToBestAsset &&
            (top.verdict === 'ELITE' || top.verdict === 'APROVADO') &&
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

  // Dispara o primeiro scan do Caçador automaticamente na abertura (Sintéticos 24/7)
  useEffect(() => {
    const timer = setTimeout(() => {
      void runHunterScan('SYNTH_24X7');
    }, 600);
    return () => {
      clearTimeout(timer);
      hunterAbortRef.current?.abort();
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

  // ---- Aplicar Preset de Banca ($10–$500) ----
  const applyBankrollPreset = useCallback(
    (preset: (typeof OMNI_V10_BANKROLL_PRESETS)[number]) => {
      setRiskConfig((prev) => ({
        ...prev,
        bankrollUsd: preset.bankrollUsd,
        fixedStakeUsd: preset.fixedStakeUsd,
        dailyMaxLossUsd: preset.dailyMaxLossUsd,
        dailyProfitTargetUsd: preset.dailyProfitTargetUsd,
        hwmLockMinProfitUsd: preset.hwmLockMinProfitUsd,
      }));
      if (executionModeRef.current === 'DERIV_LIVE_PAPER') {
        setAccount((prev) => ({
          ...prev,
          balanceUsd: preset.bankrollUsd,
          equityUsd: Number((preset.bankrollUsd + prev.floatingPnlUsd).toFixed(2)),
          realizedDailyPnlUsd: 0,
          sessionPeakPnlUsd: 0,
          hwmFloorUsd: null,
        }));
      }
      setHardLockReason(null);
      setCooldownUntil(null);
      setConsecutiveLosses(0);
      pushLog(
        'RISK',
        selectedSymbolRef.current,
        `Preset ${preset.label} aplicado: Banca $${preset.bankrollUsd} | Stake $${preset.fixedStakeUsd.toFixed(2)} | Stop Diário -$${preset.dailyMaxLossUsd} | Meta +$${preset.dailyProfitTargetUsd}`
      );
    },
    [pushLog]
  );

  // ---- Promover modelo vencedor da Arena Shadow ----
  const promoteShadowVariant = useCallback(
    (variant: OmniV10ShadowVariant) => {
      setRiskConfig((prev) => ({
        ...prev,
        ...variant.overrides,
      }));
      pushLog(
        'INFO',
        selectedSymbolRef.current,
        `Modelo "${variant.name}" promovido para o Motor Principal (ER Trend ${variant.overrides.erTrendThreshold}, SL ${variant.overrides.atrStopMult}x ATR, TP ${variant.overrides.atrTakeProfitMult}x ATR).`
      );
    },
    [pushLog]
  );

  // ---- Exportar Relatório Post-Mortem JSON ----
  const exportPostMortem = useCallback(() => {
    const payload = {
      suite: 'Apex Omni-Desk v10',
      exportedAt: new Date().toISOString(),
      executionMode,
      symbol: selectedSymbol,
      account,
      riskConfig,
      telemetry,
      kellySnapshot,
      sessionMetrics,
      hunterTop5: hunterResults.slice(0, 5),
      closedTrades,
      shadowArena: shadowVariants.map((v) => ({
        id: v.id,
        name: v.name,
        trades: v.closedTrades.length,
        winRate: v.winRate,
        profitFactor: v.profitFactor,
        expectancyR: v.expectancyR,
        netPnlUsd: v.netPnlUsd,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex-omni-desk-v10-${selectedSymbol}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [
    executionMode,
    selectedSymbol,
    account,
    riskConfig,
    telemetry,
    kellySnapshot,
    sessionMetrics,
    hunterResults,
    closedTrades,
    shadowVariants,
  ]);

  const filteredHunterResults = useMemo(() => {
    const q = hunterSearch.trim().toLowerCase();
    if (!q) return hunterResults;
    return hunterResults.filter(
      (r) =>
        r.symbol.toLowerCase().includes(q) ||
        r.label.toLowerCase().includes(q) ||
        r.verdict.toLowerCase().includes(q)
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

  // Líder atual da Arena Shadow (melhor Expectância E(R), desempate por PnL Líquido)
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

  const currentRecommendedMultiplier = useMemo(
    () =>
      selectOptimalMultiplier(
        spec,
        lastTick?.mid ?? spec.fallbackBasePrice,
        telemetry.atr * riskConfig.atrStopMult,
        riskConfig.multiplierOverride
      ),
    [spec, lastTick?.mid, telemetry.atr, riskConfig.atrStopMult, riskConfig.multiplierOverride]
  );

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
                {spec.label} ({spec.symbol})
              </span>
              <span>·</span>
              <span className="font-mono tabular-nums">
                Mult x{currentRecommendedMultiplier} · Stake $
                {(riskConfig.stakeMode === 'BAYESIAN_KELLY'
                  ? kellySnapshot.recommendedStakeUsd
                  : riskConfig.fixedStakeUsd
                ).toFixed(2)}
              </span>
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
                    void bridgeRef.current?.connect(executionModeRef.current, selectedSymbolRef.current);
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
                (executionMode === 'DERIV_API_REAL' && !realModeConfirmed) ||
                account.connectionState === 'ERROR'
              }
              onClick={() => {
                setArmed((prev) => {
                  const next = !prev;
                  pushLog(
                    'GUARD',
                    selectedSymbol,
                    next
                      ? `MOTOR ARMADO em ${selectedSymbol} (${executionMode}) — aguardando gatilho Kalman/Hurst.`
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

        {/* Barra de Modo de Execução + Seletor de Ativo + Presets de Banca */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <div className="flex flex-wrap items-center gap-2" data-tip="omni-v10-mode-selector">
            <div className="inline-flex rounded-md border border-border bg-muted/40 p-0.5 text-xs">
              {(
                [
                  { id: 'DERIV_LIVE_PAPER', label: 'Deriv Ao Vivo (Paper Realista)' },
                  { id: 'DERIV_API_DEMO', label: 'Deriv API Demo' },
                  { id: 'DERIV_API_REAL', label: 'Deriv API Real' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setArmed(false);
                    setRealModeConfirmed(false);
                    setExecutionMode(m.id);
                    if (m.id === 'DERIV_LIVE_PAPER') {
                      setAccount((prev) => ({
                        ...prev,
                        balanceUsd: riskConfig.bankrollUsd,
                        equityUsd: riskConfig.bankrollUsd,
                        realizedDailyPnlUsd: 0,
                        sessionPeakPnlUsd: 0,
                        hwmFloorUsd: null,
                      }));
                    }
                  }}
                  className={cn(
                    'rounded px-2.5 py-1 font-medium whitespace-nowrap transition-colors',
                    executionMode === m.id
                      ? m.id === 'DERIV_API_REAL'
                        ? 'bg-rose-600 text-white'
                        : 'bg-background text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <select
              aria-label="Selecionar ativo Deriv"
              value={selectedSymbol}
              onChange={(e) => handleSelectSymbol(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              {OMNI_V10_ASSET_UNIVERSE.map((asset) => (
                <option key={asset.symbol} value={asset.symbol}>
                  {asset.shortLabel} — {asset.label} ({asset.symbol})
                </option>
              ))}
            </select>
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

        {/* Avisos Contextuais (Credenciais Deriv, Confirmação Real, Travas) */}
        {(executionMode === 'DERIV_API_DEMO' && !credsStatus.hasDemoCreds) ||
        (executionMode === 'DERIV_API_REAL' && !credsStatus.hasRealCreds) ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
            <span>
              Nenhum token Deriv ({executionMode === 'DERIV_API_REAL' ? 'REAL' : 'DEMO'}) foi encontrado nas configurações do Claritas.
            </span>
            <Link href="/settings" className="font-semibold underline whitespace-nowrap">
              Configurar conta Deriv em Configurações
            </Link>
          </div>
        ) : null}

        {executionMode === 'DERIV_API_REAL' && credsStatus.hasRealCreds && !realModeConfirmed && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <span>
              Modo Conta REAL selecionado: as ordens MULTUP/MULTDOWN serão executadas com capital real na Deriv (Stop Diário -$
              {riskConfig.dailyMaxLossUsd.toFixed(2)}).
            </span>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setRealModeConfirmed(true)}
              className="h-7 text-xs whitespace-nowrap"
            >
              Confirmar Operação Real
            </Button>
          </div>
        )}

        {(hardLockReason || activeCooldownSec > 0 || account.lastError) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <span>
              {hardLockReason ??
                account.lastError ??
                `Cooldown ativo após stops consecutivos — retomada em ${activeCooldownSec}s.`}
            </span>
            {hardLockReason && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setHardLockReason(null);
                  setConsecutiveLosses(0);
                  setCooldownUntil(null);
                }}
                className="h-7 text-xs whitespace-nowrap"
              >
                Destravar Sessão
              </Button>
            )}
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
            PF {sessionMetrics.profitFactor.toFixed(2)} · Win {sessionMetrics.winRate.toFixed(0)}% ({sessionMetrics.total})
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
            {telemetry.hurstExponent > 0.55
              ? 'Persistente'
              : telemetry.hurstExponent < 0.45
              ? 'Anti-Persistente'
              : 'Passeio Aleatório'}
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
              <span className="font-semibold text-foreground">Gráfico M1 + Filtro de Kalman</span>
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
                disabled={!lastTick || positions.length >= riskConfig.maxConcurrentPositions}
                onClick={() => handleManualTrade('MULTUP')}
                className="h-7 border-emerald-500/40 text-xs text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 whitespace-nowrap"
              >
                <ArrowUpRight className="mr-1 h-3.5 w-3.5" />
                MULTUP x{currentRecommendedMultiplier}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!lastTick || positions.length >= riskConfig.maxConcurrentPositions}
                onClick={() => handleManualTrade('MULTDOWN')}
                className="h-7 border-rose-500/40 text-xs text-rose-600 hover:bg-rose-500/10 dark:text-rose-400 whitespace-nowrap"
              >
                <ArrowDownRight className="mr-1 h-3.5 w-3.5" />
                MULTDOWN x{currentRecommendedMultiplier}
              </Button>
            </div>
          </div>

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
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Expoente de Hurst (R/S)</span>
                  <span className="font-mono font-semibold tabular-nums text-foreground">
                    H = {telemetry.hurstExponent.toFixed(3)}
                  </span>
                </div>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      'h-full transition-all',
                      telemetry.hurstExponent > 0.55
                        ? 'bg-emerald-500'
                        : telemetry.hurstExponent < 0.45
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
                  <div className="text-[10px] font-sans text-muted-foreground">Tick Imbalance (24t)</div>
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
                  <div className="text-[10px] font-sans text-muted-foreground">Spread / ATR</div>
                  <div
                    className={cn(
                      'text-xs font-semibold',
                      telemetry.spreadBlocked
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-foreground'
                    )}
                  >
                    {(telemetry.spreadToAtrRatio * 100).toFixed(1)}% ({telemetry.spreadBps.toFixed(1)} bps)
                  </div>
                </div>
              </div>

              {/* 5. Kelly Bayesiano Fracionário */}
              <div className="rounded-md border border-border bg-muted/30 p-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">Kelly Bayesiano (0.25x f*)</span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-primary">
                    Stake ${kellySnapshot.recommendedStakeUsd.toFixed(2)}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                  <span>p_post {(kellySnapshot.posteriorWinRate * 100).toFixed(1)}%</span>
                  <span>·</span>
                  <span>f* {(kellySnapshot.quarterKellyFraction * 100).toFixed(1)}%</span>
                  <span>·</span>
                  <span>
                    E(R) {kellySnapshot.expectancyR >= 0 ? '+' : ''}
                    {kellySnapshot.expectancyR.toFixed(2)}R
                  </span>
                </div>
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
                : activeCooldownSec > 0
                ? `Em cooldown de proteção (${activeCooldownSec}s restantes).`
                : positions.length >= riskConfig.maxConcurrentPositions
                ? `Posição ativa (${positions.length}/${riskConfig.maxConcurrentPositions}) — gerenciando BE/Trailing ATR.`
                : telemetry.vetoReason
                ? `Aguardando gatilho: ${telemetry.vetoReason}`
                : !armed
                ? `Sinal liberado (${
                    telemetry.recommendedStrategy === 'TREND_KALMAN_BREAKOUT'
                      ? 'Kalman Trend'
                      : 'Keltner OU'
                  }) — clique em "Armar Robô" para disparar no automático.`
                : `Pronto para disparo automático: ${
                    telemetry.recommendedStrategy === 'TREND_KALMAN_BREAKOUT'
                      ? 'Kalman Breakout / Pullback + Trailing ATR'
                      : 'Reversão Keltner OU + Alvo VWAP'
                  }`}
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
                { id: 'HUNTER', label: `Caçador OOS (${hunterResults.length})`, icon: Radar },
                { id: 'POSITIONS', label: `Posições & Histórico (${positions.length}/${closedTrades.length})`, icon: Layers },
                { id: 'ARENA', label: 'Arena Shadow (3 Modelos)', icon: Trophy },
                { id: 'GOVERNANCE', label: 'Governança & Matemática', icon: SlidersHorizontal },
                { id: 'LOGS', label: `Auditoria (${logs.length})`, icon: Terminal },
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
            onClick={exportPostMortem}
            className="h-7 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Exportar Post-Mortem JSON
          </Button>
        </div>

        {/* ---------- ABA 1: CAÇADOR MULTI-ATIVOS WALK-FORWARD OOS ---------- */}
        {activeTab === 'HUNTER' && (
          <div className="p-4" data-tip="omni-v10-hunter-table">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    { id: 'SYNTH_24X7', label: 'Sintéticos 24/7' },
                    { id: 'ALL', label: 'Todos (16)' },
                    { id: 'FOREX', label: 'Forex' },
                    { id: 'METALS_CRYPTO', label: 'Ouro & Cripto' },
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
              </div>
            </div>

            {hunterScanning && (
              <div className="mb-3 rounded-md border border-border bg-muted/30 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span>
                    Executando Validação Walk-Forward Out-of-Sample (180 velas M1 reais por ativo + Bootstrap)...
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

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[11px] text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Ativo</th>
                    <th className="py-2 px-2 text-right font-medium">Score</th>
                    <th className="py-2 px-2 font-medium">Veredicto</th>
                    <th className="py-2 px-2 text-right font-medium">Hurst (H)</th>
                    <th className="py-2 px-2 text-right font-medium">Entropia</th>
                    <th className="py-2 px-2 text-right font-medium">ER</th>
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
                      <td colSpan={12} className="py-8 text-center text-muted-foreground">
                        {hunterScanning
                          ? 'Aguardando velas M1 da Deriv...'
                          : 'Clique em "Re-Escanear OOS" para ranquear os melhores ativos da Deriv em tempo real.'}
                      </td>
                    </tr>
                  ) : (
                    filteredHunterResults.map((row) => {
                      const isActive = row.symbol === selectedSymbol;
                      return (
                        <tr
                          key={row.symbol}
                          className={cn(
                            'h-10 transition-colors hover:bg-muted/40',
                            isActive && 'bg-primary/5'
                          )}
                        >
                          <td className="py-2 pr-3">
                            <div className="font-medium text-foreground">{row.shortLabel}</div>
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {row.symbol} · {row.dataSource === 'DERIV_WS' ? 'Deriv' : 'Sim'}
                            </div>
                          </td>
                          <td className="py-2 px-2 text-right font-mono font-semibold tabular-nums text-foreground">
                            {row.compositeScore}
                          </td>
                          <td className={cn('py-2 px-2', verdictStyle(row.verdict))}>
                            <div>{row.verdict}</div>
                            {row.blockReason && (
                              <div className="max-w-[190px] truncate text-[10px] font-normal text-muted-foreground" title={row.blockReason}>
                                {row.blockReason}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {row.hurstExponent.toFixed(2)}
                          </td>
                          <td
                            className={cn(
                              'py-2 px-2 text-right font-mono tabular-nums',
                              row.returnEntropy >= riskConfig.entropyMaxThreshold
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-foreground'
                            )}
                          >
                            {(row.returnEntropy * 100).toFixed(0)}%
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {row.kaufmanEr.toFixed(2)}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {row.oosTrades}
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {row.oosWinRate.toFixed(0)}%
                          </td>
                          <td
                            className={cn(
                              'py-2 px-2 text-right font-mono font-semibold tabular-nums',
                              row.oosExpectancyR >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {row.oosExpectancyR >= 0 ? '+' : ''}
                            {row.oosExpectancyR.toFixed(2)}R
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums">
                            {row.oosProfitFactor.toFixed(2)}
                          </td>
                          <td className="py-2 px-2 text-muted-foreground">
                            {row.recommendedStrategy === 'TREND_KALMAN_BREAKOUT'
                              ? 'Kalman Breakout'
                              : row.recommendedStrategy === 'MEAN_REV_KELTNER_OU'
                              ? 'Keltner OU'
                              : 'Aguardar'}{' '}
                            · <span className="font-mono">x{row.recommendedMultiplier}</span>
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <Button
                              size="sm"
                              variant={isActive ? 'secondary' : 'outline'}
                              onClick={() => handleSelectSymbol(row.symbol)}
                              className="h-7 text-[11px] whitespace-nowrap"
                            >
                              {isActive ? 'Ativo' : 'Operar'}
                            </Button>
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
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">
                              ${pos.stakeUsd.toFixed(2)} · x{pos.multiplier}
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums">
                              {formatV10Price(pos.entryPrice, pSpec.decimals)} →{' '}
                              {formatV10Price(pos.currentPrice, pSpec.decimals)}
                            </td>
                            <td className="py-2 px-2 text-muted-foreground">
                              {pos.trailingUpdates > 0
                                ? `Trailing ATR #${pos.trailingUpdates}`
                                : pos.breakEvenArmed
                                ? 'Break-Even 1R Armado'
                                : `SL -$${pos.stopLossUsd.toFixed(2)} / TP +$${pos.takeProfitUsd.toFixed(2)}`}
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
                        <th className="py-2 px-2 text-right font-medium">R</th>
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
                                t.rMultiple >= 0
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
                                t.pnlUsd >= 0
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
                (pré-aquecida nas 160 velas M1 reais da Deriv + atualizada a cada tick ao vivo com slippage, Break-Even 1R e trava de 1 entrada/barra).
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const warmed = warmStartShadowVariants({
                    candles: enrichedCandles,
                    spec,
                    config: riskConfig,
                  });
                  setShadowVariants(warmed);
                  pushLog('INFO', spec.symbol, `Arena Shadow recalibrada manualmente nas ${enrichedCandles.length} velas M1 atuais.`);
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
                            {variant.winRate.toFixed(0)}% · PF {variant.profitFactor.toFixed(2)}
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
                      {isLeader ? 'Promover Líder para Motor Principal' : 'Promover Parâmetros para Motor Principal'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ---------- ABA 4: GOVERNANÇA & PARÂMETROS MATEMÁTICOS ---------- */}
        {activeTab === 'GOVERNANCE' && (
          <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-3 text-xs">
            {/* Coluna 1: Capital & Dimensionamento */}
            <div className="flex flex-col gap-3 rounded-lg border border-border bg-background p-4">
              <div className="font-semibold text-foreground">Capital & Dimensionamento ($1+ Deriv)</div>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Modo de Stake</span>
                <select
                  value={riskConfig.stakeMode}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      stakeMode: e.target.value as OmniV10RiskConfig['stakeMode'],
                    }))
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono"
                >
                  <option value="FIXED_STAKE">Stake Fixo em USD ($1.00+)</option>
                  <option value="BAYESIAN_KELLY">Kelly Bayesiano Fracionário (0.25x f*)</option>
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Stake Fixo (USD, mín $1.00)</span>
                <input
                  type="number"
                  min={1}
                  step={0.5}
                  value={riskConfig.fixedStakeUsd}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      fixedStakeUsd: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Multiplicador (0 = Automático Seguro por ATR)</span>
                <select
                  value={riskConfig.multiplierOverride}
                  onChange={(e) =>
                    setRiskConfig((p) => ({ ...p, multiplierOverride: Number(e.target.value) }))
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
                <input
                  type="number"
                  min={0}
                  max={25}
                  step={0.5}
                  value={riskConfig.paperSlippageBps}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      paperSlippageBps: Math.max(0, Number(e.target.value) || 0),
                    }))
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
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={riskConfig.dailyMaxLossUsd}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      dailyMaxLossUsd: Math.max(1, Number(e.target.value) || 1),
                    }))
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Meta de Lucro Diária (USD, 0 desliga)</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={riskConfig.dailyProfitTargetUsd}
                  onChange={(e) =>
                    setRiskConfig((p) => ({
                      ...p,
                      dailyProfitTargetUsd: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                  className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                />
              </label>

              <label className="inline-flex cursor-pointer items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  checked={riskConfig.hwmProfitLockEnabled}
                  onChange={(e) =>
                    setRiskConfig((p) => ({ ...p, hwmProfitLockEnabled: e.target.checked }))
                  }
                />
                <span>Ativar High-Water Mark Lock (protege 50% do pico)</span>
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-muted-foreground">Cooldown após N stops seguidos</span>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={riskConfig.consecutiveLossLimit}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        consecutiveLossLimit: Math.max(1, Number(e.target.value) || 3),
                      }))
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={riskConfig.cooldownMinutes}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        cooldownMinutes: Math.max(1, Number(e.target.value) || 5),
                      }))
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
                  <input
                    type="number"
                    min={0.35}
                    max={0.85}
                    step={0.02}
                    value={riskConfig.erTrendThreshold}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        erTrendThreshold: Number(e.target.value) || 0.56,
                      }))
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">ER Reversão (&lt;)</span>
                  <input
                    type="number"
                    min={0.15}
                    max={0.5}
                    step={0.02}
                    value={riskConfig.erRangeThreshold}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        erRangeThreshold: Number(e.target.value) || 0.34,
                      }))
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Stop Loss (x ATR)</span>
                  <input
                    type="number"
                    min={0.6}
                    max={3.5}
                    step={0.05}
                    value={riskConfig.atrStopMult}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        atrStopMult: Number(e.target.value) || 1.35,
                      }))
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Take Profit (x ATR)</span>
                  <input
                    type="number"
                    min={1.0}
                    max={5.0}
                    step={0.05}
                    value={riskConfig.atrTakeProfitMult}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        atrTakeProfitMult: Number(e.target.value) || 2.15,
                      }))
                    }
                    className="h-8 rounded border border-border bg-card px-2 font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1">
                  <span className="text-muted-foreground">Teto Entropia</span>
                  <input
                    type="number"
                    min={0.85}
                    max={0.995}
                    step={0.005}
                    value={riskConfig.entropyMaxThreshold}
                    onChange={(e) =>
                      setRiskConfig((p) => ({
                        ...p,
                        entropyMaxThreshold: Number(e.target.value) || 0.965,
                      }))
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
        )}

        {/* ---------- ABA 5: LOGS ESTRUTURADOS & AUDITORIA ---------- */}
        {activeTab === 'LOGS' && (
          <div className="p-4">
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
        )}
      </div>
    </div>
  );
}
