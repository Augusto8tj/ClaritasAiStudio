import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RADAR_MAX_OPEN_PER_CLASS,
  evaluateRadarExecutionGuard,
  evaluateRadarSlotSnapshot,
  MAX_RADAR_WATCHLIST_SLOTS,
  selectTopPromisingRadarAssets,
} from '@/engines/omni-v10-radar';
import {
  DEFAULT_OMNI_V10_RISK_CONFIG,
  resolveOmniV10AssetSpec,
} from '@/engines/omni-v10-quant-engine';
import { createInitialAdaptiveGovernanceState } from '@/engines/omni-v10-governance';
import { createEmptyRealCostStore } from '@/engines/omni-v10-real-costs';
import {
  createDefaultRealPilotState,
  recordDemoAutoClosedTrade,
} from '@/engines/omni-v10-real-pilot';
import type {
  HunterAssetScanResult,
  OmniV10AssetClass,
  OmniV10Candle,
  OmniV10ClosedTrade,
  OmniV10Position,
  OmniV10RadarSlotState,
  OmniV10RiskConfig,
  OmniV10Timeframe,
} from '@/types/omni-desk-v10';

function makeHunterRow(overrides: {
  symbol: string;
  assetClass: OmniV10AssetClass;
  compositeScore?: number;
  passedDeepValidation?: boolean;
  catalogStatus?: 'MULTIPLIER_READY' | 'MARKET_CLOSED' | 'NO_MULTIPLIER';
  hasMultiplierContracts?: boolean;
  costBlocks?: number;
  effectiveSpreadBps?: number;
}): HunterAssetScanResult {
  const spec = resolveOmniV10AssetSpec(overrides.symbol);
  return {
    symbol: overrides.symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass: overrides.assetClass,
    candlesAnalyzed: 1000,
    currentPrice: 100,
    hurstExponent: 0.6,
    returnEntropy: 0.85,
    kaufmanEr: 0.5,
    kalmanSlopeNormalized: 0.2,
    atrPct: 0.01,
    oosTrades: overrides.passedDeepValidation ? 250 : 20,
    oosWinRate: 56,
    oosProfitFactor: 1.4,
    oosProfitFactorLabel: '1.40',
    oosExpectancyR: overrides.passedDeepValidation ? 0.22 : 0.05,
    oosTStat: 2.5,
    oosMaxDrawdownR: 4,
    oosNetR: 25,
    bootstrapLowerCiR: 0.05,
    deflatedSharpeProb: 0.96,
    walkForwardFolds: 4,
    holdoutTrades: 50,
    holdoutExpectancyR: 0.18,
    holdoutLowerCiR: 0.03,
    passedDeepValidation: overrides.passedDeepValidation ?? false,
    compositeScore: overrides.compositeScore ?? 40,
    verdict: overrides.passedDeepValidation ? 'APROVADO' : 'OBSERVAR',
    hunterStatus: overrides.passedDeepValidation ? 'APROVADO' : 'AMOSTRA_INSUFICIENTE',
    timeframe: 'H1',
    effectiveSpreadBps: overrides.effectiveSpreadBps ?? 2.0,
    recommendedStrategy: 'TREND_KALMAN_BREAKOUT',
    recommendedMultiplier: 50,
    blockReason: null,
    dataSource: 'DERIV_WS',
    catalogStatus: overrides.catalogStatus ?? 'MULTIPLIER_READY',
    hasMultiplierContracts: overrides.hasMultiplierContracts ?? true,
    backtestBlocks: {
      totalEvaluatedBars: 1000,
      totalBlockedBars: overrides.costBlocks ?? 0,
      totalOpenedTrades: 10,
      byCategory: {
        CUSTO: overrides.costBlocks ?? 0,
        KELLY: 0,
        REGIME: 0,
        ENTROPIA: 0,
        SPIKE: 0,
        TRAVA_RISCO: 0,
        CONEXAO: 0,
        STOP_CLAMP: 0,
        COOLDOWN_LIMITE: 0,
        DESARMADO: 0,
        OUTROS: 0,
      },
      topReasons: [],
    },
  };
}

function makeReadySlot(
  symbol: string,
  assetClass: OmniV10AssetClass,
  overrides?: Partial<OmniV10RadarSlotState>
): OmniV10RadarSlotState {
  const spec = resolveOmniV10AssetSpec(symbol);
  return {
    symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass,
    timeframe: 'H1',
    status: 'SIGNAL_READY',
    dataSource: 'DERIV_WS',
    closedCandlesCount: 150,
    lastBarTimestamp: 1_700_000_000_000,
    lastPrice: 100,
    lastUpdatedAt: 1_700_000_001_000,
    regime: 'TREND_PERSISTENT',
    regimeLabel: 'Tendência Persistente',
    recommendedStrategy: 'TREND_KALMAN_BREAKOUT',
    hurstExponent: 0.68,
    returnEntropy: 0.82,
    kaufmanEr: 0.62,
    estimatedCostToStopPct: 4.5,
    effectiveSpreadBps: 2.0,
    spreadSource: 'MEASURED_P75',
    approvedForExecution: true,
    hunterStatus: 'APROVADO',
    hunterScore: 80,
    pendingAction: 'BUY_MULTUP',
    statusReason: 'ALTA (MULTUP) confirmado · cost_R 4.5%',
    lastAutoExecResult: null,
    decision: {
      action: 'BUY_MULTUP',
      strategy: 'TREND_KALMAN_BREAKOUT',
      regime: 'TREND_PERSISTENT',
      confidence: 0.85,
      entryPrice: 100,
      stopLossPrice: 98,
      takeProfitPrice: 103.5,
      stopDistancePts: 2,
      rewardRiskRatio: 1.75,
      multiplier: 40,
      stakeUsd: 10,
      stopLossUsd: 8,
      takeProfitUsd: 14,
      plannedRiskUsd: 8.2,
      commissionUsd: 0.2,
      costToStopRatio: 0.045,
      clampDriftPct: 0.01,
      sizingMode: 'COLETA',
      timeframe: 'H1',
      reason: 'Rompimento Kalman confirmado em H1',
      blockedBy: null,
    },
    ...overrides,
  };
}

function makeOpenPosition(symbol: string): OmniV10Position {
  return {
    id: `pos-${symbol}`,
    symbol,
    timeframe: 'H1',
    side: 'MULTUP',
    mode: 'DERIV_LIVE_PAPER',
    dataSource: 'DERIV_WS',
    stakeUsd: 10,
    multiplier: 40,
    entryPrice: 100,
    currentPrice: 100.5,
    stopLossPrice: 98,
    initialStopLossPrice: 98,
    takeProfitPrice: 103.5,
    stopLossUsd: 8,
    takeProfitUsd: 14,
    plannedRiskUsd: 8.2,
    commissionUsd: 0.2,
    slippageBps: 1.5,
    openedAt: 1_700_000_000_000,
    floatingPnlUsd: 1.8,
    rMultiple: 0.22,
    maxFavorableR: 0.22,
    maxAdverseR: 0,
    breakEvenArmed: false,
    trailingUpdates: 0,
    brokerStopMode: 'BROKER_LIMIT',
    pendingClose: false,
    regimeAtEntry: 'TREND_PERSISTENT',
    strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    sizingMode: 'COLETA',
    hurstAtEntry: 0.65,
    entropyAtEntry: 0.82,
    kalmanSlopeAtEntry: 0.3,
  };
}

function generateCandles(
  count: number,
  timeframe: OmniV10Timeframe,
  drift: number,
  barRangePct: number
): OmniV10Candle[] {
  const stepMs = timeframe === 'M1' ? 60_000 : 3_600_000;
  const baseTs = Date.UTC(2026, 2, 1, 0, 0, 0);
  const out: OmniV10Candle[] = [];
  let price = 1000;
  for (let i = 0; i < count; i += 1) {
    const open = price;
    const close = Number((open * (1 + drift)).toFixed(4));
    const high = Number((Math.max(open, close) * (1 + barRangePct)).toFixed(4));
    const low = Number((Math.min(open, close) * (1 - barRangePct)).toFixed(4));
    price = close;
    out.push({
      timestamp: baseTs + i * stepMs,
      open,
      high,
      low,
      close,
      tickVolume: 100,
      vwap: close,
      keltnerMid: close,
      keltnerUpper: close,
      keltnerLower: close,
      atr: 0,
      kalmanPrice: close,
      kalmanVelocity: 0,
      kalmanInnovationZ: 0,
      kaufmanEr: 0,
      timeframe,
    });
  }
  return out;
}

describe('Radar Simultâneo Top 8 — Seleção Diversificada, Isolamento e Travas Globais', () => {
  it('1. Seleciona até 8 ativos elegíveis excluindo mercado fechado e sem Multiplier, diversificando por classe', () => {
    const hunterRows: HunterAssetScanResult[] = [
      // 5 sintéticos de score alto
      makeHunterRow({ symbol: '1HZ50V', assetClass: 'VOLATILITY', compositeScore: 85, passedDeepValidation: true }),
      makeHunterRow({ symbol: '1HZ75V', assetClass: 'VOLATILITY', compositeScore: 80 }),
      makeHunterRow({ symbol: '1HZ100V', assetClass: 'VOLATILITY', compositeScore: 78 }),
      makeHunterRow({ symbol: 'R_50', assetClass: 'VOLATILITY', compositeScore: 77 }),
      makeHunterRow({ symbol: 'R_75', assetClass: 'VOLATILITY', compositeScore: 76 }),
      // 3 cripto/metais
      makeHunterRow({ symbol: 'cryBTCUSD', assetClass: 'METALS_CRYPTO', compositeScore: 74, passedDeepValidation: true }),
      makeHunterRow({ symbol: 'cryETHUSD', assetClass: 'METALS_CRYPTO', compositeScore: 70 }),
      makeHunterRow({ symbol: 'frxXAUUSD', assetClass: 'METALS_CRYPTO', compositeScore: 68 }),
      // 3 forex
      makeHunterRow({ symbol: 'frxEURUSD', assetClass: 'FOREX', compositeScore: 66 }),
      makeHunterRow({ symbol: 'frxGBPUSD', assetClass: 'FOREX', compositeScore: 64 }),
      makeHunterRow({ symbol: 'frxUSDJPY', assetClass: 'FOREX', compositeScore: 62 }),
      // Indisponíveis com score artificialmente alto — NUNCA podem entrar!
      makeHunterRow({
        symbol: 'OTC_DJI',
        assetClass: 'INDICES_OTHER',
        compositeScore: 99,
        passedDeepValidation: true,
        catalogStatus: 'MARKET_CLOSED',
        hasMultiplierContracts: false,
      }),
      makeHunterRow({
        symbol: 'WLDAUD',
        assetClass: 'FOREX',
        compositeScore: 98,
        passedDeepValidation: true,
        catalogStatus: 'NO_MULTIPLIER',
        hasMultiplierContracts: false,
      }),
    ];

    const top8 = selectTopPromisingRadarAssets({ hunterResults: hunterRows });
    expect(top8).toHaveLength(MAX_RADAR_WATCHLIST_SLOTS);
    expect(top8).not.toContain('OTC_DJI');
    expect(top8).not.toContain('WLDAUD');

    // Diversificação: não monopoliza com 5 VOLATILITY — limita a 3 na primeira passada
    const volCount = top8.filter((s) =>
      ['1HZ50V', '1HZ75V', '1HZ100V', 'R_50', 'R_75'].includes(s)
    ).length;
    expect(volCount).toBe(3);
    expect(top8).toContain('cryBTCUSD');
    expect(top8).toContain('frxEURUSD');

    // Sem resultados do Caçador, retorna 8 padrões diversificados
    const fallback8 = selectTopPromisingRadarAssets({ hunterResults: [] });
    expect(fallback8).toHaveLength(MAX_RADAR_WATCHLIST_SLOTS);
  });

  it('2. Corrida em fechamento simultâneo H1/H4: lock síncrono inFlight bloqueia 2ª ordem quando limite global é 1', () => {
    const gov = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    const pilot = createDefaultRealPilotState();
    const cfg: OmniV10RiskConfig = { ...DEFAULT_OMNI_V10_RISK_CONFIG, maxConcurrentPositions: 1 };
    const barTs = 1_700_000_000_000;

    const btcSlot = makeReadySlot('cryBTCUSD', 'METALS_CRYPTO');
    const eurSlot = makeReadySlot('frxEURUSD', 'FOREX');
    const inFlight = new Set<string>();
    const inFlightClasses = new Map<string, OmniV10AssetClass>();

    // 1º ativo (BTCUSD) passa na trava global
    const guard1 = evaluateRadarExecutionGuard({
      slot: btcSlot,
      barTimestamp: barTs,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_LIVE_PAPER',
      riskConfig: cfg,
      governance: gov,
      realModeConfirmed: false,
      realPilotState: pilot,
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: [],
      inFlightSymbols: inFlight,
      inFlightAssetClasses: inFlightClasses,
      orderInFlight: false,
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
    });
    expect(guard1.allowed).toBe(true);

    // Simula lock síncrono aplicado imediatamente antes do await openOrder()
    inFlight.add(btcSlot.symbol);
    inFlightClasses.set(btcSlot.symbol, btcSlot.assetClass);

    // 2º ativo (EURUSD) chegando 50ms depois no mesmo fechamento H1 DEVE ser bloqueado!
    const guard2 = evaluateRadarExecutionGuard({
      slot: eurSlot,
      barTimestamp: barTs,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_LIVE_PAPER',
      riskConfig: cfg,
      governance: gov,
      realModeConfirmed: false,
      realPilotState: pilot,
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: [],
      inFlightSymbols: inFlight,
      inFlightAssetClasses: inFlightClasses,
      orderInFlight: false,
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
    });
    expect(guard2.allowed).toBe(false);
    expect(guard2.reason).toContain('Limite global');
  });

  it('3. Trava anti-correlação: com limite global 2, EURUSD aberto bloqueia GBPUSD (mesma classe FOREX), mas libera BTCUSD (METALS_CRYPTO)', () => {
    const gov = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    const pilot = createDefaultRealPilotState();
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxConcurrentPositions: 2,
      dailyMaxLossUsd: 50,
    };
    const openEur = [makeOpenPosition('frxEURUSD')];

    const gbpSlot = makeReadySlot('frxGBPUSD', 'FOREX');
    const btcSlot = makeReadySlot('cryBTCUSD', 'METALS_CRYPTO');

    const gbpGuard = evaluateRadarExecutionGuard({
      slot: gbpSlot,
      barTimestamp: 1_700_000_000_000,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_LIVE_PAPER',
      riskConfig: cfg,
      governance: gov,
      realModeConfirmed: false,
      realPilotState: pilot,
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: openEur,
      inFlightSymbols: new Set(),
      orderInFlight: false,
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
      maxPositionsPerAssetClass: DEFAULT_RADAR_MAX_OPEN_PER_CLASS,
    });
    expect(gbpGuard.allowed).toBe(false);
    expect(gbpGuard.reason).toContain('Anti-correlação');

    const btcGuard = evaluateRadarExecutionGuard({
      slot: btcSlot,
      barTimestamp: 1_700_000_000_000,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_LIVE_PAPER',
      riskConfig: cfg,
      governance: gov,
      realModeConfirmed: false,
      realPilotState: pilot,
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: openEur,
      inFlightSymbols: new Set(),
      orderInFlight: false,
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
      maxPositionsPerAssetClass: DEFAULT_RADAR_MAX_OPEN_PER_CLASS,
    });
    expect(btcGuard.allowed).toBe(true);
  });

  it('4. Deduplicação por barra, preservação do Piloto Real, filtro de custo <= 10% e bloqueio de FALLBACK_SIM', () => {
    const gov = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    const cfg: OmniV10RiskConfig = { ...DEFAULT_OMNI_V10_RISK_CONFIG, maxConcurrentPositions: 2 };
    const barTs = 1_700_000_000_000;
    const btcSlot = makeReadySlot('cryBTCUSD', 'METALS_CRYPTO');

    // A) Deduplicação de barra já executada pelo gráfico principal
    const dedupeGuard = evaluateRadarExecutionGuard({
      slot: btcSlot,
      barTimestamp: barTs,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_LIVE_PAPER',
      riskConfig: cfg,
      governance: gov,
      realModeConfirmed: false,
      realPilotState: createDefaultRealPilotState(),
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: [],
      inFlightSymbols: new Set(),
      orderInFlight: false,
      lastExecutedBarKeyBySymbol: new Map([['cryBTCUSD', `H1:${barTs}`]]),
      lastCloseAtBySymbol: new Map(),
    });
    expect(dedupeGuard.allowed).toBe(false);
    expect(dedupeGuard.reason).toContain('já processada');

    // B) FALLBACK_SIM nunca executa
    const simGuard = evaluateRadarExecutionGuard({
      slot: makeReadySlot('cryBTCUSD', 'METALS_CRYPTO', { dataSource: 'FALLBACK_SIM' }),
      barTimestamp: barTs,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_LIVE_PAPER',
      riskConfig: cfg,
      governance: gov,
      realModeConfirmed: false,
      realPilotState: createDefaultRealPilotState(),
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: [],
      inFlightSymbols: new Set(),
      orderInFlight: false,
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
    });
    expect(simGuard.allowed).toBe(false);

    // C) Piloto Real bloqueado sem 30 trades automáticos Demo sem erro (mesmo com Radar ligado)
    let pilotUnder30 = createDefaultRealPilotState();
    for (let i = 0; i < 10; i += 1) {
      pilotUnder30 = recordDemoAutoClosedTrade(pilotUnder30, {
        id: `demo-auto-${i}`,
        symbol: 'cryBTCUSD',
        timeframe: 'H1',
        side: 'MULTUP',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        stakeUsd: 1,
        multiplier: 20,
        entryPrice: 100,
        exitPrice: 101,
        openedAt: barTs - 100_000,
        closedAt: barTs - 50_000,
        pnlUsd: 0.5,
        plannedRiskUsd: 1,
        commissionUsd: 0.05,
        slippageBps: 0,
        rMultiple: 0.5,
        maxFavorableR: 0.5,
        maxAdverseR: 0,
        closeReason: 'TAKE_PROFIT',
        regimeAtEntry: 'TREND_PERSISTENT',
        strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
      } as OmniV10ClosedTrade);
    }

    const pilotGuard = evaluateRadarExecutionGuard({
      slot: makeReadySlot('cryBTCUSD', 'METALS_CRYPTO', {
        decision: {
          ...btcSlot.decision!,
          stakeUsd: 1,
          stopLossUsd: 0.9,
          plannedRiskUsd: 0.95,
          sizingMode: 'PADRAO',
        },
      }),
      barTimestamp: barTs,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_API_REAL_PILOT',
      riskConfig: cfg,
      governance: gov,
      realModeConfirmed: false,
      realPilotState: pilotUnder30,
      realPilotConfirmed: true,
      realizedDailyPnlUsd: 0,
      openPositions: [],
      inFlightSymbols: new Set(),
      orderInFlight: false,
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
    });
    expect(pilotGuard.allowed).toBe(false);
    expect(pilotGuard.reason).toContain('Piloto Real');
  });

  it('5. Avaliação por slot classifica corretamente bloqueio de custo em M1 vs custo saudável em H1', () => {
    const gov = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    const costStore = createEmptyRealCostStore();
    const pilot = createDefaultRealPilotState();

    // M1 com velas minúsculas: custo excede 10% do stop -> BLOCKED_COST_OR_CLAMP
    const m1Candles = generateCandles(80, 'M1', 0.00025, 0.00015);
    const m1Slot = evaluateRadarSlotSnapshot({
      symbol: '1HZ90V',
      timeframe: 'M1',
      closedCandles: m1Candles,
      dataSource: 'DERIV_WS',
      riskConfig: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore: costStore,
      governance: gov,
      closedTrades: [],
      accountBalanceUsd: 1000,
      executionMode: 'DERIV_LIVE_PAPER',
      realModeConfirmed: false,
      realPilotState: pilot,
      realPilotConfirmed: false,
      openPositions: [],
    });
    expect(m1Slot.estimatedCostToStopPct).not.toBeNull();
    expect(m1Slot.estimatedCostToStopPct!).toBeGreaterThan(10);
    expect(m1Slot.status).toBe('BLOCKED_COST_OR_CLAMP');
    expect(m1Slot.pendingAction).toBe('HOLD');

    // H1 em BTCUSD com ATR saudável (~1.2% por vela): custo/stop bem abaixo de 10%
    const h1Candles = generateCandles(80, 'H1', 0.006, 0.004);
    const h1Slot = evaluateRadarSlotSnapshot({
      symbol: 'cryBTCUSD',
      timeframe: 'H1',
      closedCandles: h1Candles,
      dataSource: 'DERIV_WS',
      riskConfig: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore: costStore,
      governance: gov,
      closedTrades: [],
      accountBalanceUsd: 1000,
      executionMode: 'DERIV_LIVE_PAPER',
      realModeConfirmed: false,
      realPilotState: pilot,
      realPilotConfirmed: false,
      openPositions: [],
    });
    expect(h1Slot.estimatedCostToStopPct).not.toBeNull();
    expect(h1Slot.estimatedCostToStopPct!).toBeLessThan(10);
    expect(['SIGNAL_READY', 'ARMED_WATCHING']).toContain(h1Slot.status);
  });
});
