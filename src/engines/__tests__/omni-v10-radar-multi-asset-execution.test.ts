import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RADAR_MAX_OPEN_PER_CLASS,
  evaluateDemoPositionProtectionFromRadarTick,
  evaluateRadarExecutionGuard,
} from '@/engines/omni-v10-radar';
import {
  DEFAULT_OMNI_V10_RISK_CONFIG,
  resolveOmniV10AssetSpec,
} from '@/engines/omni-v10-quant-engine';
import {
  createInitialAdaptiveGovernanceState,
  recordClosedTradeInGovernance,
  recordOosValidationOnChampion,
} from '@/engines/omni-v10-governance';
import {
  createDefaultRealPilotState,
  REAL_PILOT_FIXED_MAX_POSITIONS,
  REAL_PILOT_FIXED_STAKE_USD,
  recordDemoAutoClosedTrade,
} from '@/engines/omni-v10-real-pilot';
import { evaluateDailyRiskWithOpenExposure } from '@/engines/omni-v10-risk-persistence';
import { isRealAccountMode } from '@/services/omni-v10-deriv-bridge';
import type {
  AdaptiveGovernanceState,
  OmniV10ClosedTrade,
  OmniV10ExecutionMode,
  OmniV10Position,
  OmniV10RadarSlotState,
  OmniV10RiskConfig,
  PersistedRealPilotState,
} from '@/types/omni-desk-v10';

const EIGHT_DEMO_SYMBOLS = [
  '1HZ10V',
  '1HZ25V',
  '1HZ50V',
  '1HZ75V',
  '1HZ100V',
  'R_10',
  'R_50',
  'R_75',
] as const;

function makeReadySlot(
  symbol: string,
  overrides?: {
    plannedRiskUsd?: number;
    stakeUsd?: number;
    stopLossUsd?: number;
    sizingMode?: 'COLETA' | 'PADRAO';
    barTimestamp?: number;
  }
): OmniV10RadarSlotState {
  const spec = resolveOmniV10AssetSpec(symbol);
  const stakeUsd = overrides?.stakeUsd ?? 1.0;
  const stopLossUsd = overrides?.stopLossUsd ?? 0.8;
  const plannedRiskUsd = overrides?.plannedRiskUsd ?? 0.85;
  const barTimestamp = overrides?.barTimestamp ?? 1_750_000_000_000;

  return {
    symbol: spec.symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass: spec.assetClass,
    timeframe: 'H1',
    status: 'SIGNAL_READY',
    dataSource: 'DERIV_WS',
    closedCandlesCount: 180,
    lastBarTimestamp: barTimestamp,
    lastPrice: 1000,
    lastUpdatedAt: barTimestamp + 100,
    regime: 'TREND_PERSISTENT',
    regimeLabel: 'Tendência Persistente',
    recommendedStrategy: 'TREND_KALMAN_BREAKOUT',
    hurstExponent: 0.67,
    returnEntropy: 0.81,
    kaufmanEr: 0.61,
    estimatedCostToStopPct: 3.5,
    effectiveSpreadBps: 1.5,
    spreadSource: 'MEASURED_P75',
    approvedForExecution: true,
    hunterStatus: 'APROVADO',
    hunterScore: 82,
    pendingAction: 'BUY_MULTUP',
    statusReason: 'ALTA (MULTUP) confirmado · cost_R 3.5%',
    lastAutoExecResult: null,
    decision: {
      action: 'BUY_MULTUP',
      strategy: 'TREND_KALMAN_BREAKOUT',
      regime: 'TREND_PERSISTENT',
      confidence: 0.86,
      entryPrice: 1000,
      stopLossPrice: 980,
      takeProfitPrice: 1035,
      stopDistancePts: 20,
      rewardRiskRatio: 1.75,
      multiplier: 40,
      stakeUsd,
      stopLossUsd,
      takeProfitUsd: 1.4,
      plannedRiskUsd,
      commissionUsd: 0.05,
      costToStopRatio: 0.035,
      clampDriftPct: 0.01,
      sizingMode: overrides?.sizingMode ?? 'COLETA',
      timeframe: 'H1',
      reason: 'Rompimento Kalman confirmado em H1',
      blockedBy: null,
    },
  };
}

function makeUnlockedPilotState(barTs: number): PersistedRealPilotState {
  let state = createDefaultRealPilotState();
  for (let i = 0; i < 30; i += 1) {
    state = recordDemoAutoClosedTrade(state, {
      id: `demo-auto-clean-${i}`,
      symbol: '1HZ25V',
      timeframe: 'H1',
      side: 'MULTUP',
      mode: 'DERIV_API_DEMO',
      dataSource: 'DERIV_WS',
      stakeUsd: 1,
      multiplier: 20,
      entryPrice: 1000,
      exitPrice: 1015,
      openedAt: barTs - 120_000 - i * 1000,
      closedAt: barTs - 60_000 - i * 1000,
      pnlUsd: 0.5,
      plannedRiskUsd: 0.85,
      commissionUsd: 0.05,
      slippageBps: 0,
      rMultiple: 0.59,
      maxFavorableR: 0.65,
      maxAdverseR: -0.1,
      closeReason: 'TAKE_PROFIT',
      regimeAtEntry: 'TREND_PERSISTENT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    } as OmniV10ClosedTrade);
  }
  return state;
}

function makeApprovedRealGovernanceForSymbol(
  symbol: string,
  cfg: OmniV10RiskConfig
): AdaptiveGovernanceState {
  let gov = createInitialAdaptiveGovernanceState(cfg);
  gov = recordOosValidationOnChampion(gov, {
    symbol,
    strategy: 'TREND_KALMAN_BREAKOUT',
    timeframe: 'H1',
    passedDeepValidation: true,
    oosTrades: 240,
    oosLowerCiR: 0.08,
    holdoutLowerCiR: 0.05,
  });
  for (let i = 0; i < gov.demoTradesRequired; i += 1) {
    gov = recordClosedTradeInGovernance(gov, {
      mode: 'DERIV_API_DEMO',
      dataSource: 'DERIV_WS',
      symbol,
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
      netR: i % 4 === 0 ? -0.4 : 1.1,
    });
  }
  return gov;
}

interface QueuedExecutionHarnessOptions {
  executionMode: OmniV10ExecutionMode;
  riskConfig: OmniV10RiskConfig;
  governance: AdaptiveGovernanceState;
  realModeConfirmed?: boolean;
  realPilotState?: PersistedRealPilotState;
  realPilotConfirmed?: boolean;
  realizedDailyPnlUsd?: number;
  brokerDelayMs?: number;
}

/**
 * Simula exatamente a fila orquestrada de `ApexOmniDeskV10`:
 * - `radarQueue` serializa os fechamentos simultâneos de barra;
 * - `orderInFlight` impede duas chamadas concorrentes à corretora;
 * - `evaluateRadarExecutionGuard` valida limites, anti-correlação (em Real), risco diário e gates;
 * - `positionsRef` é atualizado sincronamente antes de liberar o mutex e resolver o próximo item da fila.
 */
function createQueuedRadarExecutionHarness(options: QueuedExecutionHarnessOptions) {
  const {
    executionMode,
    riskConfig,
    governance,
    realModeConfirmed = false,
    realPilotState = createDefaultRealPilotState(),
    realPilotConfirmed = false,
    realizedDailyPnlUsd = 0,
    brokerDelayMs = 3,
  } = options;

  let radarQueue: Promise<void> = Promise.resolve();
  let orderInFlight = false;
  let activeInFlightCount = 0;
  let maxSimultaneousInFlight = 0;
  let contractSeq = 900_000;

  const openPositions: OmniV10Position[] = [];
  const inFlightSymbols = new Set<string>();
  const inFlightAssetClasses = new Map<string, OmniV10RadarSlotState['assetClass']>();
  const lastExecutedBarKeyBySymbol = new Map<string, string>();
  const lastCloseAtBySymbol = new Map<string, number>();
  const blockedReasons: Array<{ symbol: string; reason: string }> = [];

  async function openOrder(slot: OmniV10RadarSlotState): Promise<{ ok: boolean; message: string }> {
    if (orderInFlight) {
      return { ok: false, message: 'Ordem já em envio' };
    }
    if (openPositions.some((p) => p.symbol === slot.symbol)) {
      return { ok: false, message: `Já existe posição aberta em ${slot.symbol}.` };
    }

    const effectiveMaxConcurrent =
      executionMode === 'DERIV_API_REAL_PILOT'
        ? REAL_PILOT_FIXED_MAX_POSITIONS
        : riskConfig.maxConcurrentPositions;

    if (openPositions.length >= effectiveMaxConcurrent) {
      return {
        ok: false,
        message: `Limite simultâneo (${openPositions.length}/${effectiveMaxConcurrent}) atingido.`,
      };
    }

    const dailyCheck = evaluateDailyRiskWithOpenExposure({
      realizedDailyPnlUsd,
      openPositions,
      proposedNewRiskUsd: slot.decision!.plannedRiskUsd,
      dailyMaxLossUsd: riskConfig.dailyMaxLossUsd,
    });
    if (dailyCheck.exceedsDailyLimit) {
      return {
        ok: false,
        message: `Risco diário excedido (-$${dailyCheck.totalPotentialLossUsd.toFixed(2)} > -$${riskConfig.dailyMaxLossUsd.toFixed(2)})`,
      };
    }

    orderInFlight = true;
    activeInFlightCount += 1;
    maxSimultaneousInFlight = Math.max(maxSimultaneousInFlight, activeInFlightCount);

    try {
      await new Promise((resolve) => setTimeout(resolve, brokerDelayMs));
      contractSeq += 1;
      const decision = slot.decision!;
      const newPos: OmniV10Position = {
        id: `pos-${slot.symbol}-${contractSeq}`,
        contractId: contractSeq,
        symbol: slot.symbol,
        timeframe: slot.timeframe,
        side: decision.action === 'BUY_MULTDOWN' ? 'MULTDOWN' : 'MULTUP',
        mode: executionMode,
        dataSource: slot.dataSource ?? 'DERIV_WS',
        stakeUsd: decision.stakeUsd,
        multiplier: decision.multiplier,
        entryPrice: decision.entryPrice,
        currentPrice: decision.entryPrice,
        stopLossPrice: decision.stopLossPrice,
        initialStopLossPrice: decision.stopLossPrice,
        takeProfitPrice: decision.takeProfitPrice,
        stopLossUsd: decision.stopLossUsd,
        takeProfitUsd: decision.takeProfitUsd,
        plannedRiskUsd: decision.plannedRiskUsd,
        commissionUsd: decision.commissionUsd,
        slippageBps: 0,
        openedAt: slot.lastBarTimestamp ?? Date.now(),
        floatingPnlUsd: -decision.commissionUsd,
        rMultiple: -(decision.commissionUsd / Math.max(decision.plannedRiskUsd, 0.05)),
        maxFavorableR: 0,
        maxAdverseR: 0,
        breakEvenArmed: false,
        trailingUpdates: 0,
        brokerStopMode: 'BROKER_LIMIT',
        pendingClose: false,
        regimeAtEntry: decision.regime,
        strategyAtEntry: decision.strategy,
        sizingMode: decision.sizingMode,
        hurstAtEntry: slot.hurstExponent,
        entropyAtEntry: slot.returnEntropy,
        kalmanSlopeAtEntry: 0.25,
      };
      // Espelha atualização síncrona de positionsRef.current em ApexOmniDeskV10
      openPositions.unshift(newPos);
      return { ok: true, message: `Ordem aberta em ${slot.symbol}` };
    } finally {
      activeInFlightCount -= 1;
      orderInFlight = false;
    }
  }

  function dispatchClosedBar(slot: OmniV10RadarSlotState, barTimestamp: number): Promise<void> {
    const runSignal = async () => {
      for (let i = 0; i < 80 && orderInFlight; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }

      const guard = evaluateRadarExecutionGuard({
        slot,
        barTimestamp,
        engineArmed: true,
        radarAutoExecute: true,
        hardLock: null,
        executionMode,
        riskConfig,
        governance,
        realModeConfirmed,
        realPilotState,
        realPilotConfirmed,
        realizedDailyPnlUsd,
        openPositions,
        inFlightSymbols,
        inFlightAssetClasses,
        orderInFlight,
        lastExecutedBarKeyBySymbol,
        lastCloseAtBySymbol,
        maxPositionsPerAssetClass: isRealAccountMode(executionMode)
          ? DEFAULT_RADAR_MAX_OPEN_PER_CLASS
          : riskConfig.maxConcurrentPositions,
        nowMs: barTimestamp + 1000,
      });

      if (!guard.allowed) {
        blockedReasons.push({
          symbol: slot.symbol,
          reason: guard.reason ?? 'Bloqueado',
        });
        return;
      }

      inFlightSymbols.add(slot.symbol);
      inFlightAssetClasses.set(slot.symbol, slot.assetClass);
      lastExecutedBarKeyBySymbol.set(slot.symbol, guard.barKey);
      try {
        const res = await openOrder(slot);
        if (!res.ok) {
          blockedReasons.push({ symbol: slot.symbol, reason: res.message });
        }
      } finally {
        inFlightSymbols.delete(slot.symbol);
        inFlightAssetClasses.delete(slot.symbol);
      }
    };

    const next = radarQueue.then(runSignal);
    radarQueue = next;
    return next;
  }

  return {
    dispatchClosedBar,
    openPositions,
    blockedReasons,
    getMaxSimultaneousInFlight: () => maxSimultaneousInFlight,
  };
}

function makeDemoPosition(params: {
  symbol: string;
  side: 'MULTUP' | 'MULTDOWN';
  mode?: OmniV10ExecutionMode;
  entryPrice?: number;
  stopLossPrice?: number;
  takeProfitPrice?: number;
  floatingPnlUsd?: number;
  contractId?: number;
}): OmniV10Position {
  const entry = params.entryPrice ?? 1000;
  const sl = params.stopLossPrice ?? (params.side === 'MULTUP' ? 980 : 1020);
  const tp = params.takeProfitPrice ?? (params.side === 'MULTUP' ? 1080 : 920);
  return {
    id: `demo-${params.symbol}-${params.side}`,
    contractId: params.contractId ?? 555001,
    symbol: params.symbol,
    timeframe: 'H1',
    side: params.side,
    mode: params.mode ?? 'DERIV_API_DEMO',
    dataSource: 'DERIV_WS',
    stakeUsd: 10,
    multiplier: 20,
    entryPrice: entry,
    currentPrice: entry,
    stopLossPrice: sl,
    initialStopLossPrice: sl,
    takeProfitPrice: tp,
    stopLossUsd: 4,
    takeProfitUsd: 16,
    plannedRiskUsd: 4.1,
    commissionUsd: 0.1,
    slippageBps: 0,
    openedAt: 1_750_000_000_000,
    floatingPnlUsd: params.floatingPnlUsd ?? 3.8,
    rMultiple: 0.92,
    maxFavorableR: 0.92,
    maxAdverseR: 0,
    breakEvenArmed: false,
    trailingUpdates: 0,
    brokerStopMode: 'BROKER_LIMIT',
    pendingClose: false,
    regimeAtEntry: 'TREND_PERSISTENT',
    strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    sizingMode: 'COLETA',
    hurstAtEntry: 0.66,
    entropyAtEntry: 0.82,
    kalmanSlopeAtEntry: 0.28,
  };
}

describe('Execução simultânea de 8 velas no Radar e proteção Demo (BE + Trailing)', () => {
  it('1. 8 velas fechando juntas em Demo com limite 8 geram exatamente 8 ordens (1 por ativo), serializadas e sem duplicar ativo', async () => {
    const barTs = 1_750_000_000_000;
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxConcurrentPositions: 8,
      dailyMaxLossUsd: 20,
    };
    const gov = createInitialAdaptiveGovernanceState(cfg);
    const harness = createQueuedRadarExecutionHarness({
      executionMode: 'DERIV_API_DEMO',
      riskConfig: cfg,
      governance: gov,
      realizedDailyPnlUsd: 0,
      brokerDelayMs: 3,
    });

    const slots = EIGHT_DEMO_SYMBOLS.map((sym) =>
      makeReadySlot(sym, { plannedRiskUsd: 0.85, stakeUsd: 1, stopLossUsd: 0.8, barTimestamp: barTs })
    );

    // Todas as 8 velas fecham no exato mesmo instante
    await Promise.all(slots.map((slot) => harness.dispatchClosedBar(slot, barTs)));

    expect(harness.openPositions).toHaveLength(8);
    expect(new Set(harness.openPositions.map((p) => p.symbol)).size).toBe(8);
    expect(harness.getMaxSimultaneousInFlight()).toBe(1);
    expect(harness.blockedReasons).toHaveLength(0);

    // Nova vela em ativo que já tem posição aberta NÃO pode abrir 2ª ordem no mesmo ativo
    await harness.dispatchClosedBar(
      makeReadySlot('1HZ25V', { plannedRiskUsd: 0.85, barTimestamp: barTs + 3_600_000 }),
      barTs + 3_600_000
    );
    expect(harness.openPositions).toHaveLength(8);
    expect(harness.openPositions.filter((p) => p.symbol === '1HZ25V')).toHaveLength(1);
    expect(harness.blockedReasons.some((b) => b.symbol === '1HZ25V')).toBe(true);
  });

  it('2. 8 velas fechando juntas respeitam maxConcurrentPositions = 4 (gera 4 ordens, bloqueia 4)', async () => {
    const barTs = 1_750_000_000_000;
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxConcurrentPositions: 4,
      dailyMaxLossUsd: 50,
    };
    const gov = createInitialAdaptiveGovernanceState(cfg);
    const harness = createQueuedRadarExecutionHarness({
      executionMode: 'DERIV_API_DEMO',
      riskConfig: cfg,
      governance: gov,
      brokerDelayMs: 2,
    });

    const slots = EIGHT_DEMO_SYMBOLS.map((sym) =>
      makeReadySlot(sym, { plannedRiskUsd: 1.0, stakeUsd: 1.2, stopLossUsd: 0.95, barTimestamp: barTs })
    );

    await Promise.all(slots.map((slot) => harness.dispatchClosedBar(slot, barTs)));

    expect(harness.openPositions).toHaveLength(4);
    expect(new Set(harness.openPositions.map((p) => p.symbol)).size).toBe(4);
    expect(harness.blockedReasons).toHaveLength(4);
    expect(harness.blockedReasons.every((b) => b.reason.includes('Limite global'))).toBe(true);
  });

  it('3. 8 velas fechando juntas nunca ultrapassam a perda diária máxima (dailyMaxLossUsd)', async () => {
    const barTs = 1_750_000_000_000;
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxConcurrentPositions: 8,
      dailyMaxLossUsd: 3.0,
    };
    const realizedDailyPnlUsd = -0.4; // Já perdeu $0.40 no dia -> restam $2.60
    const plannedRiskUsd = 0.85; // 3 * 0.85 = $2.55 (total $2.95 <= $3.00); 4ª ordem levaria a $3.80 > $3.00

    const gov = createInitialAdaptiveGovernanceState(cfg);
    const harness = createQueuedRadarExecutionHarness({
      executionMode: 'DERIV_API_DEMO',
      riskConfig: cfg,
      governance: gov,
      realizedDailyPnlUsd,
      brokerDelayMs: 2,
    });

    const slots = EIGHT_DEMO_SYMBOLS.map((sym) =>
      makeReadySlot(sym, { plannedRiskUsd, stakeUsd: 1, stopLossUsd: 0.8, barTimestamp: barTs })
    );

    await Promise.all(slots.map((slot) => harness.dispatchClosedBar(slot, barTs)));

    expect(harness.openPositions).toHaveLength(3);
    expect(new Set(harness.openPositions.map((p) => p.symbol)).size).toBe(3);

    const finalExposure = evaluateDailyRiskWithOpenExposure({
      realizedDailyPnlUsd,
      openPositions: harness.openPositions,
      proposedNewRiskUsd: 0,
      dailyMaxLossUsd: cfg.dailyMaxLossUsd,
    });
    expect(finalExposure.totalPotentialLossUsd).toBeCloseTo(2.95, 2);
    expect(finalExposure.totalPotentialLossUsd).toBeLessThanOrEqual(cfg.dailyMaxLossUsd);
    expect(harness.blockedReasons).toHaveLength(5);
    expect(harness.blockedReasons.every((b) => b.reason.includes('Risco diário excedido'))).toBe(true);
  });

  it('4. Conta Real mantém anti-correlação (máx 1/classe) e Piloto Real permanece fixo em 1 posição mesmo com 8 velas juntas', async () => {
    const barTs = 1_750_000_000_000;
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxConcurrentPositions: 8,
      dailyMaxLossUsd: 50,
    };

    // A) Conta Real: mesmo com maxConcurrentPositions = 8 e quádrupla 1HZ25V aprovada,
    // se já houver posição na mesma classe (1HZ10V, mesma classe SYNTH_1S/VOLATILITY), anti-correlação (1/classe) bloqueia.
    const realGov = makeApprovedRealGovernanceForSymbol('1HZ25V', cfg);
    expect(realGov.realModeEligible).toBe(true);

    const openSameClassReal = makeDemoPosition({
      symbol: '1HZ10V',
      side: 'MULTUP',
      mode: 'DERIV_API_REAL',
      contractId: 910001,
    });
    const realGuard = evaluateRadarExecutionGuard({
      slot: makeReadySlot('1HZ25V', {
        stakeUsd: 1,
        stopLossUsd: 0.8,
        plannedRiskUsd: 0.85,
        sizingMode: 'PADRAO',
        barTimestamp: barTs,
      }),
      barTimestamp: barTs,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_API_REAL',
      riskConfig: cfg,
      governance: realGov,
      realModeConfirmed: true,
      realPilotState: createDefaultRealPilotState(),
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: [openSameClassReal],
      inFlightSymbols: new Set(),
      orderInFlight: false,
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
      maxPositionsPerAssetClass: isRealAccountMode('DERIV_API_REAL')
        ? DEFAULT_RADAR_MAX_OPEN_PER_CLASS
        : cfg.maxConcurrentPositions,
      nowMs: barTs + 1000,
    });
    expect(realGuard.allowed).toBe(false);
    expect(realGuard.reason).toContain('Anti-correlação');

    // B) Piloto Real: sempre limitado a 1 posição (REAL_PILOT_FIXED_MAX_POSITIONS = 1) mesmo com 8 velas simultâneas
    const mixedSymbols = [
      '1HZ10V',
      '1HZ25V',
      '1HZ50V',
      'R_50',
      'R_75',
      'frxEURUSD',
      'frxGBPUSD',
      'cryBTCUSD',
    ] as const;
    const unlockedPilot = makeUnlockedPilotState(barTs);
    const pilotHarness = createQueuedRadarExecutionHarness({
      executionMode: 'DERIV_API_REAL_PILOT',
      riskConfig: cfg,
      governance: createInitialAdaptiveGovernanceState(cfg),
      realPilotState: unlockedPilot,
      realPilotConfirmed: true,
      brokerDelayMs: 2,
    });

    await Promise.all(
      mixedSymbols.map((sym) =>
        pilotHarness.dispatchClosedBar(
          makeReadySlot(sym, {
            stakeUsd: REAL_PILOT_FIXED_STAKE_USD,
            stopLossUsd: 0.8,
            plannedRiskUsd: 0.85,
            sizingMode: 'PADRAO',
            barTimestamp: barTs,
          }),
          barTs
        )
      )
    );

    expect(pilotHarness.openPositions).toHaveLength(REAL_PILOT_FIXED_MAX_POSITIONS);
    expect(pilotHarness.blockedReasons).toHaveLength(mixedSymbols.length - 1);
  });

  it('5. Ticks do Radar aplicam Break-Even, Trailing ATR e acionam venda local protegida em todas as posições Demo sem alterar Real ou Piloto', () => {
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      breakEvenTriggerR: 0.9,
      trailingAtrMult: 1.0,
    };

    // Duas posições Demo simultâneas em ativos diferentes (ex.: fora do gráfico principal)
    let posUp = makeDemoPosition({
      symbol: '1HZ25V',
      side: 'MULTUP',
      entryPrice: 1000,
      stopLossPrice: 980, // initialRiskPts = 20
      takeProfitPrice: 1120,
      floatingPnlUsd: 4.2,
      contractId: 700001,
    });

    let posDown = makeDemoPosition({
      symbol: '1HZ50V',
      side: 'MULTDOWN',
      entryPrice: 1000,
      stopLossPrice: 1020, // initialRiskPts = 20
      takeProfitPrice: 880,
      floatingPnlUsd: 4.0,
      contractId: 700002,
    });

    // Passo 1 (MULTUP): tick a +1.0R (1020) arma Break-Even acima da entrada e ativa LOCAL_TRAILING_SELL
    const beUp = evaluateDemoPositionProtectionFromRadarTick({
      position: posUp,
      radarPrice: 1020.5,
      estimatedSpreadBps: 1.5,
      atr: 10,
      config: cfg,
    });
    expect(beUp.stopLossMoved).toBe(true);
    expect(beUp.updatedPosition.breakEvenArmed).toBe(true);
    expect(beUp.updatedPosition.stopLossPrice).toBeGreaterThan(posUp.entryPrice);
    expect(beUp.updatedPosition.brokerStopMode).toBe('LOCAL_TRAILING_SELL');
    expect(beUp.brokerStopUpdateUsd).toBeNull(); // stop em zona de lucro usa proteção local, não contract_update
    expect(beUp.shouldTriggerLocalSell).toBe(false);
    // Preserva P&L real reportado pela corretora
    expect(beUp.updatedPosition.floatingPnlUsd).toBe(4.2);
    posUp = beUp.updatedPosition;

    // Passo 2 (MULTUP): tick forte a +2.0R (1040) avança o Trailing ATR
    const trailUp = evaluateDemoPositionProtectionFromRadarTick({
      position: posUp,
      radarPrice: 1040.5,
      estimatedSpreadBps: 1.5,
      atr: 10,
      config: cfg,
    });
    expect(trailUp.stopLossMoved).toBe(true);
    expect(trailUp.updatedPosition.trailingUpdates).toBe(1);
    expect(trailUp.updatedPosition.stopLossPrice).toBeGreaterThan(1025);
    expect(trailUp.shouldTriggerLocalSell).toBe(false);
    posUp = trailUp.updatedPosition;

    // Passo 3 (MULTUP): recuo rompendo o stop do Trailing dispara venda local e marca pendingClose
    const hitTrailUp = evaluateDemoPositionProtectionFromRadarTick({
      position: posUp,
      radarPrice: posUp.stopLossPrice - 0.5,
      estimatedSpreadBps: 1.5,
      atr: 10,
      config: cfg,
    });
    expect(hitTrailUp.shouldTriggerLocalSell).toBe(true);
    expect(hitTrailUp.localSellReason).toBe('TRAILING_STOP');
    expect(hitTrailUp.updatedPosition.pendingClose).toBe(true);

    // Tick repetido enquanto pendingClose = true NÃO dispara venda duplicada
    const duplicateSellCheck = evaluateDemoPositionProtectionFromRadarTick({
      position: hitTrailUp.updatedPosition,
      radarPrice: posUp.stopLossPrice - 1.0,
      estimatedSpreadBps: 1.5,
      atr: 10,
      config: cfg,
    });
    expect(duplicateSellCheck.shouldTriggerLocalSell).toBe(false);

    // Passo 4 (MULTDOWN em segundo ativo): tick a +1.0R (979.5) arma Break-Even abaixo da entrada e +2.0R (959.5) faz Trailing
    const beDown = evaluateDemoPositionProtectionFromRadarTick({
      position: posDown,
      radarPrice: 979.5,
      estimatedSpreadBps: 1.5,
      atr: 10,
      config: cfg,
    });
    expect(beDown.stopLossMoved).toBe(true);
    expect(beDown.updatedPosition.breakEvenArmed).toBe(true);
    expect(beDown.updatedPosition.stopLossPrice).toBeLessThan(posDown.entryPrice);
    posDown = beDown.updatedPosition;

    const trailDown = evaluateDemoPositionProtectionFromRadarTick({
      position: posDown,
      radarPrice: 959.5,
      estimatedSpreadBps: 1.5,
      atr: 10,
      config: cfg,
    });
    expect(trailDown.stopLossMoved).toBe(true);
    expect(trailDown.updatedPosition.trailingUpdates).toBe(1);
    expect(trailDown.updatedPosition.stopLossPrice).toBeLessThan(975);

    // Passo 5: Conta Real e Piloto Real NUNCA são alterados por esta rotina
    const realPos = makeDemoPosition({
      symbol: '1HZ25V',
      side: 'MULTUP',
      mode: 'DERIV_API_REAL',
      contractId: 800001,
    });
    const pilotPos = makeDemoPosition({
      symbol: '1HZ25V',
      side: 'MULTUP',
      mode: 'DERIV_API_REAL_PILOT',
      contractId: 800002,
    });

    const realRes = evaluateDemoPositionProtectionFromRadarTick({
      position: realPos,
      radarPrice: 1045,
      estimatedSpreadBps: 1.5,
      atr: 10,
      config: cfg,
    });
    expect(realRes.stopLossMoved).toBe(false);
    expect(realRes.shouldTriggerLocalSell).toBe(false);
    expect(realRes.updatedPosition).toBe(realPos);

    const pilotRes = evaluateDemoPositionProtectionFromRadarTick({
      position: pilotPos,
      radarPrice: 1045,
      estimatedSpreadBps: 1.5,
      atr: 10,
      config: cfg,
    });
    expect(pilotRes.stopLossMoved).toBe(false);
    expect(pilotRes.shouldTriggerLocalSell).toBe(false);
    expect(pilotRes.updatedPosition).toBe(pilotPos);
  });
});
