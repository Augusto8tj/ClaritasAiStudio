import { describe, expect, it } from 'vitest';
import {
  buildRadarSlotKey,
  computeTotalOpenRiskUsd,
  evaluateDemoPositionProtectionFromRadarTick,
  evaluateRadarExecutionGuard,
  evaluateRadarSlotSnapshot,
  isMultiTimeframeRadarAllowed,
  MAX_RADAR_MULTI_TF_SLOTS,
  RADAR_MULTI_TF_ALLOWED_TIMEFRAMES,
  resolveEffectiveMaxOpenRiskUsd,
  resolvePositionTimeframeAtr,
  selectMultiTimeframeRadarSlots,
  shouldRunRadarDemoProtectionForSymbol,
} from '@/engines/omni-v10-radar';
import {
  MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS,
  planMultiTimeframeSubscriptions,
} from '@/services/omni-v10-radar-feed';
import {
  createSingleFlightContractSellGuard,
  hasValidLiveMultipliers,
  OmniV10DerivBridge,
  parseDerivContractsForMultipliers,
} from '@/services/omni-v10-deriv-bridge';
import {
  buildLiveConstraintSnapshots,
  buildWhyNotTradedSummary,
  classifySignalBlock,
  normalizeBlockReasonForStudy,
} from '@/engines/omni-v10-diagnostics';
import {
  buildAssetTimeframePerformanceTable,
  buildOmniV10PostMortemReport,
} from '@/engines/omni-v10-postmortem';
import {
  DEFAULT_OMNI_V10_RISK_CONFIG,
  MAX_ALLOWED_COST_TO_STOP_RATIO,
  computeBayesianKellySnapshot,
  computeOmniV10Telemetry,
  enrichOmniV10Candles,
  resolveOmniV10AssetSpec,
  selectOptimalMultiplier,
} from '@/engines/omni-v10-quant-engine';
import { createInitialAdaptiveGovernanceState } from '@/engines/omni-v10-governance';
import { createEmptyRealCostStore } from '@/engines/omni-v10-real-costs';
import {
  createDefaultRealPilotState,
  evaluateRealPilotGate,
  REAL_PILOT_FIXED_MAX_POSITIONS,
  REAL_PILOT_FIXED_STAKE_USD,
  REAL_PILOT_MAX_CUMULATIVE_LOSS_USD,
  REAL_PILOT_MAX_TRADES,
} from '@/engines/omni-v10-real-pilot';
import type {
  OmniV10Candle,
  OmniV10ClosedTrade,
  OmniV10DecisionLog,
  OmniV10Position,
  OmniV10RadarSlotState,
  OmniV10RiskConfig,
  OmniV10SignalLedgerRecord,
  OmniV10Timeframe,
} from '@/types/omni-desk-v10';

function makeTrendingCandles(
  count: number,
  stepMs: number,
  startPrice: number,
  stepPrice: number
): OmniV10Candle[] {
  const baseTs = Date.UTC(2026, 2, 1, 0, 0, 0);
  const candles: OmniV10Candle[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i += 1) {
    const open = price;
    const wiggle = Math.sin(i * 0.7) * stepPrice * 0.12;
    const close = open + stepPrice + wiggle;
    const high = Math.max(open, close) + Math.abs(stepPrice) * 0.35;
    const low = Math.min(open, close) - Math.abs(stepPrice) * 0.25;
    price = close;
    candles.push({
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
    });
  }
  return candles;
}

function makeReadySlot(
  symbol: string,
  timeframe: OmniV10Timeframe,
  plannedRiskUsd = 6,
  overrides: Partial<OmniV10RadarSlotState> = {}
): OmniV10RadarSlotState {
  const spec = resolveOmniV10AssetSpec(symbol);
  return {
    slotKey: buildRadarSlotKey(symbol, timeframe),
    symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass: spec.assetClass,
    timeframe,
    status: 'SIGNAL_READY',
    dataSource: 'DERIV_WS',
    closedCandlesCount: 150,
    lastBarTimestamp: 1_700_003_600_000,
    lastClosedBarTimestamp: 1_700_003_600_000,
    lastPrice: 1000,
    lastUpdatedAt: 1_700_003_601_000,
    regime: 'TREND_PERSISTENT',
    regimeLabel: 'Tendência Persistente',
    recommendedStrategy: 'TREND_KALMAN_BREAKOUT',
    hurstExponent: 0.64,
    returnEntropy: 0.72,
    kaufmanEr: 0.68,
    atr: 12,
    trioSampleCount: 150,
    estimatedCostToStopPct: 4.2,
    effectiveSpreadBps: 2.0,
    spreadSource: 'MEASURED_P75',
    approvedForExecution: true,
    hunterStatus: 'APROVADO',
    hunterScore: 80,
    pendingAction: 'BUY_MULTUP',
    statusReason: `ALTA (MULTUP) confirmado em ${timeframe} · cost_R 4.2%`,
    lastAutoExecResult: null,
    decision: {
      action: 'BUY_MULTUP',
      strategy: 'TREND_KALMAN_BREAKOUT',
      regime: 'TREND_PERSISTENT',
      confidence: 0.85,
      entryPrice: 1000,
      stopLossPrice: 980,
      takeProfitPrice: 1040,
      stopDistancePts: 20,
      rewardRiskRatio: 2.0,
      multiplier: 20,
      stakeUsd: 10,
      stopLossUsd: Math.max(0.5, plannedRiskUsd - 0.12),
      takeProfitUsd: plannedRiskUsd * 2,
      plannedRiskUsd,
      commissionUsd: 0.12,
      costToStopRatio: 0.042,
      clampDriftPct: 0.01,
      sizingMode: 'COLETA',
      timeframe,
      reason: `Rompimento Kalman confirmado em ${timeframe}`,
      blockedBy: null,
    },
    ...overrides,
  };
}

function makeOpenPosition(overrides: Partial<OmniV10Position> = {}): OmniV10Position {
  return {
    id: 'pos-1',
    symbol: 'JD100',
    timeframe: 'H1',
    side: 'MULTUP',
    mode: 'DERIV_API_DEMO',
    dataSource: 'DERIV_WS',
    stakeUsd: 10,
    multiplier: 20,
    entryPrice: 1000,
    currentPrice: 1000,
    stopLossPrice: 970,
    initialStopLossPrice: 970,
    takeProfitPrice: 1090,
    entryAtr: 20,
    stopLossUsd: 5.88,
    takeProfitUsd: 18,
    plannedRiskUsd: 6,
    commissionUsd: 0.12,
    slippageBps: 1.5,
    openedAt: 1_700_003_600_000,
    floatingPnlUsd: 0,
    rMultiple: 0,
    maxFavorableR: 0,
    maxAdverseR: 0,
    breakEvenArmed: false,
    trailingUpdates: 0,
    brokerStopMode: 'BROKER_LIMIT',
    pendingClose: false,
    regimeAtEntry: 'TREND_PERSISTENT',
    strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    sizingMode: 'COLETA',
    hurstAtEntry: 0.65,
    entropyAtEntry: 0.72,
    kalmanSlopeAtEntry: 0.3,
    ...overrides,
  };
}

describe('Apex Omni-Desk v10 — Radar Multi-Timeframe (somente Paper/Demo) & Auditoria Completa', () => {
  it('1. habilita Multi-TF (até 16 vagas em M5/M15/H1/H4) somente em Paper e Demo, preservando Real, Piloto e limite de custo de 10%', () => {
    expect(MAX_RADAR_MULTI_TF_SLOTS).toBe(16);
    expect(RADAR_MULTI_TF_ALLOWED_TIMEFRAMES).toEqual(['M5', 'M15', 'H1', 'H4']);
    expect(MAX_ALLOWED_COST_TO_STOP_RATIO).toBe(0.10);

    // Somente Paper e Demo permitem Multi-TF
    expect(isMultiTimeframeRadarAllowed('DERIV_LIVE_PAPER')).toBe(true);
    expect(isMultiTimeframeRadarAllowed('DERIV_API_DEMO')).toBe(true);
    expect(isMultiTimeframeRadarAllowed('DERIV_API_REAL')).toBe(false);
    expect(isMultiTimeframeRadarAllowed('DERIV_API_REAL_PILOT')).toBe(false);

    // Invariantes do Piloto Real permanecem intocadas
    expect(REAL_PILOT_MAX_TRADES).toBe(30);
    expect(REAL_PILOT_MAX_CUMULATIVE_LOSS_USD).toBe(10);
    expect(REAL_PILOT_FIXED_STAKE_USD).toBe(1);
    expect(REAL_PILOT_FIXED_MAX_POSITIONS).toBe(1);

    // Seleção de até 16 vagas simultâneas distribuídas entre M5, M15, H1 e H4
    const slots = selectMultiTimeframeRadarSlots({
      hunterResults: [],
      timeframes: ['M5', 'M15', 'H1', 'H4'],
      preferredSymbols: ['JD100', '1HZ100V', 'R_75', 'frxEURUSD', 'cryBTCUSD'],
      maxSlots: 16,
    });

    expect(slots).toHaveLength(16);
    const uniqueKeys = new Set(slots.map((s) => buildRadarSlotKey(s.symbol, s.timeframe)));
    expect(uniqueKeys.size).toBe(16);
    const tfsPresent = new Set(slots.map((s) => s.timeframe));
    expect(tfsPresent.has('M5')).toBe(true);
    expect(tfsPresent.has('M15')).toBe(true);
    expect(tfsPresent.has('H1')).toBe(true);
    expect(tfsPresent.has('H4')).toBe(true);

    // Cada vaga (ativo, timeframe) mantém velas, ATR, fechamento e amostra próprios
    const m5Candles = makeTrendingCandles(90, 300_000, 1000, 0.5);
    const h1Candles = makeTrendingCandles(140, 3_600_000, 1000, 5.0);
    const governance = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    const sampleTradeBase: OmniV10ClosedTrade = {
      id: 'st-0',
      symbol: 'JD100',
      timeframe: 'M5',
      strategy: 'TREND_KALMAN_BREAKOUT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
      regime: 'TREND_PERSISTENT',
      regimeAtEntry: 'TREND_PERSISTENT',
      side: 'MULTUP',
      entryPrice: 1000,
      exitPrice: 1020,
      stakeUsd: 10,
      multiplier: 20,
      plannedRiskUsd: 5,
      pnlUsd: 5,
      pnlR: 1,
      costR: 0.04,
      commissionUsd: 0.12,
      slippageBps: 1,
      closeReason: 'TAKE_PROFIT',
      mode: 'DERIV_API_DEMO',
      dataSource: 'DERIV_WS',
      openedAt: 1_700_000_000_000,
      closedAt: 1_700_003_600_000,
      maxFavorableR: 1.2,
      maxAdverseR: -0.1,
      sizingMode: 'COLETA',
      paramVersionId: governance.championVersionId,
    };
    const isolatedTrades: OmniV10ClosedTrade[] = [
      { ...sampleTradeBase, id: 'st-m5-1', timeframe: 'M5' },
      { ...sampleTradeBase, id: 'st-m5-2', timeframe: 'M5' },
      { ...sampleTradeBase, id: 'st-h1-1', timeframe: 'H1' },
      { ...sampleTradeBase, id: 'st-h1-2', timeframe: 'H1' },
      { ...sampleTradeBase, id: 'st-h1-3', timeframe: 'H1' },
      { ...sampleTradeBase, id: 'st-h1-4', timeframe: 'H1' },
      { ...sampleTradeBase, id: 'st-h1-5', timeframe: 'H1' },
    ];
    const commonBase = {
      symbol: 'JD100',
      dataSource: 'DERIV_WS' as const,
      riskConfig: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore: createEmptyRealCostStore(),
      governance,
      closedTrades: isolatedTrades,
      accountBalanceUsd: 1000,
      executionMode: 'DERIV_API_DEMO' as const,
      realModeConfirmed: false,
      realPilotState: createDefaultRealPilotState(),
      realPilotConfirmed: false,
      openPositions: [] as OmniV10Position[],
    };

    const snapM5 = evaluateRadarSlotSnapshot({ ...commonBase, timeframe: 'M5', closedCandles: m5Candles });
    const snapH1 = evaluateRadarSlotSnapshot({ ...commonBase, timeframe: 'H1', closedCandles: h1Candles });

    expect(snapM5.slotKey).toBe('JD100::M5');
    expect(snapH1.slotKey).toBe('JD100::H1');
    expect(snapM5.closedCandlesCount).toBe(90);
    expect(snapH1.closedCandlesCount).toBe(140);
    expect(snapM5.trioSampleCount).toBe(2);
    expect(snapH1.trioSampleCount).toBe(5);
    expect(snapM5.atr).not.toBeNull();
    expect(snapH1.atr).not.toBeNull();
    expect((snapH1.atr ?? 0) > (snapM5.atr ?? 0) * 5).toBe(true);
    expect(snapM5.lastClosedBarTimestamp).not.toBe(snapH1.lastClosedBarTimestamp);
  });

  it('2. respeita limite de assinaturas da Deriv deduplicando 16 vagas em 4 ativos para apenas 4 streams vivos', () => {
    const requested = selectMultiTimeframeRadarSlots({
      hunterResults: [],
      timeframes: ['M5', 'M15', 'H1', 'H4'],
      preferredSymbols: ['JD100', '1HZ100V', 'R_75', 'frxEURUSD'],
      maxSlots: 16,
    });
    expect(requested).toHaveLength(16);

    const plan = planMultiTimeframeSubscriptions({
      slots: requested,
      maxSlots: MAX_RADAR_MULTI_TF_SLOTS,
    });
    expect(plan.acceptedSlots).toHaveLength(16);
    expect(plan.droppedSlots).toHaveLength(0);
    expect(plan.uniqueSymbols).toEqual(['JD100', '1HZ100V', 'R_75', 'frxEURUSD']);
    expect(plan.uniqueSymbols.length).toBe(4);
    expect(plan.maxLiveSubscriptions).toBe(MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS);
    expect(plan.uniqueSymbols.length).toBeLessThanOrEqual(MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS);

    // Excesso acima de 16 vagas é descartado com segurança
    const extraSlots = [
      ...requested,
      { symbol: 'R_100', timeframe: 'M15' as OmniV10Timeframe },
      { symbol: 'R_50', timeframe: 'H1' as OmniV10Timeframe },
    ];
    const cappedPlan = planMultiTimeframeSubscriptions({
      slots: extraSlots,
      maxSlots: MAX_RADAR_MULTI_TF_SLOTS,
    });
    expect(cappedPlan.acceptedSlots).toHaveLength(16);
    expect(cappedPlan.droppedSlots).toHaveLength(2);
  });

  it('3. garante 1 posição por ativo entre timeframes e registra conflito multi-TF como bloqueado', () => {
    const slotM15 = makeReadySlot('JD100', 'M15', 6);
    const slotH1 = makeReadySlot('JD100', 'H1', 6);
    const riskConfig: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxConcurrentPositions: 4,
      maxTotalOpenRiskUsd: 40,
    };
    const governance = createInitialAdaptiveGovernanceState(riskConfig);
    const realPilotState = createDefaultRealPilotState();

    // Primeiro timeframe (M15) entra sem impedimentos
    const firstDecision = evaluateRadarExecutionGuard({
      slot: slotM15,
      radarAutoExecute: true,
      engineArmed: true,
      executionMode: 'DERIV_API_DEMO',
      hardLockReason: null,
      brokerConnected: true,
      governance,
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      openPositions: [],
      inFlightSymbols: new Set(),
      inFlightTimeframeBySymbol: new Map(),
      inFlightRiskBySymbol: new Map(),
      lastExecutedBarKeyBySlot: new Map(),
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
      riskConfig,
      dailyPnlUsd: 0,
      cooldownUntil: null,
      nowMs: 1_700_003_600_500,
    });
    expect(firstDecision.allowed).toBe(true);

    // Segundo timeframe (H1) no mesmo ativo, enquanto M15 já está em voo -> bloqueado com conflito multi-TF
    const inFlightSymbols = new Set(['JD100']);
    const inFlightTfMap = new Map<string, OmniV10Timeframe>([['JD100', 'M15']]);
    const inFlightRiskMap = new Map<string, number>([['JD100', 6]]);

    const secondDecisionInFlight = evaluateRadarExecutionGuard({
      slot: slotH1,
      radarAutoExecute: true,
      engineArmed: true,
      executionMode: 'DERIV_API_DEMO',
      hardLockReason: null,
      brokerConnected: true,
      governance,
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      openPositions: [],
      inFlightSymbols,
      inFlightTimeframeBySymbol: inFlightTfMap,
      inFlightRiskBySymbol: inFlightRiskMap,
      lastExecutedBarKeyBySlot: new Map(),
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
      riskConfig,
      dailyPnlUsd: 0,
      cooldownUntil: null,
      nowMs: 1_700_003_600_600,
    });
    expect(secondDecisionInFlight.allowed).toBe(false);
    expect(secondDecisionInFlight.blockCode).toBe('SAME_ASSET_MULTI_TF_CONFLICT');
    expect(secondDecisionInFlight.reason).toContain('Conflito multi-timeframe');
    expect(secondDecisionInFlight.reason).toContain('M15');

    // Com posição já aberta em M15, H1 também é bloqueado como conflito multi-TF
    const openM15Pos = makeOpenPosition({ symbol: 'JD100', timeframe: 'M15', plannedRiskUsd: 6 });
    const secondDecisionOpen = evaluateRadarExecutionGuard({
      slot: slotH1,
      radarAutoExecute: true,
      engineArmed: true,
      executionMode: 'DERIV_API_DEMO',
      hardLockReason: null,
      brokerConnected: true,
      governance,
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      openPositions: [openM15Pos],
      inFlightSymbols: new Set(),
      inFlightTimeframeBySymbol: new Map(),
      inFlightRiskBySymbol: new Map(),
      lastExecutedBarKeyBySlot: new Map(),
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
      riskConfig,
      dailyPnlUsd: 0,
      cooldownUntil: null,
      nowMs: 1_700_003_601_000,
    });
    expect(secondDecisionOpen.allowed).toBe(false);
    expect(secondDecisionOpen.blockCode).toBe('SAME_ASSET_MULTI_TF_CONFLICT');
    expect(secondDecisionOpen.reason).toContain('Conflito multi-timeframe');
    expect(secondDecisionOpen.reason).toContain('M15');
  });

  it('4. aplica limite global de posições e limite global de risco aberto total somando todos os ativos e TFs', () => {
    const riskConfig: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxConcurrentPositions: 5,
      maxTotalOpenRiskUsd: 22,
    };
    const governance = createInitialAdaptiveGovernanceState(riskConfig);
    const realPilotState = createDefaultRealPilotState();
    const pos1 = makeOpenPosition({
      id: 'p1',
      symbol: 'JD100',
      timeframe: 'H1',
      plannedRiskUsd: 8,
    });
    const pos2 = makeOpenPosition({
      id: 'p2',
      symbol: 'frxEURUSD',
      timeframe: 'M15',
      plannedRiskUsd: 7,
    });
    const inFlightRisk = new Map<string, number>([['cryBTCUSD', 4]]);

    const openRisk = computeTotalOpenRiskUsd([pos1, pos2], inFlightRisk);
    expect(openRisk.openPositionsRiskUsd).toBe(15);
    expect(openRisk.inFlightRiskUsd).toBe(4);
    expect(openRisk.totalOpenRiskUsd).toBe(19);
    expect(resolveEffectiveMaxOpenRiskUsd(riskConfig)).toBe(22);

    // Candidato com risco de $6 levaria risco total aberto para $25 > $22 -> bloqueado
    const candidate = makeReadySlot('1HZ100V', 'H4', 6);
    const blockedByRisk = evaluateRadarExecutionGuard({
      slot: candidate,
      radarAutoExecute: true,
      engineArmed: true,
      executionMode: 'DERIV_API_DEMO',
      hardLockReason: null,
      brokerConnected: true,
      governance,
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      openPositions: [pos1, pos2],
      inFlightSymbols: new Set(['cryBTCUSD']),
      inFlightTimeframeBySymbol: new Map([['cryBTCUSD', 'H1']]),
      inFlightRiskBySymbol: inFlightRisk,
      lastExecutedBarKeyBySlot: new Map(),
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
      riskConfig,
      dailyPnlUsd: 0,
      cooldownUntil: null,
      nowMs: 1_700_003_602_000,
    });
    expect(blockedByRisk.allowed).toBe(false);
    expect(blockedByRisk.blockCode).toBe('TOTAL_OPEN_RISK_LIMIT');
    expect(blockedByRisk.reason?.toLowerCase()).toContain('risco aberto total');

    // Candidato com risco de $2.50 leva risco total para $21.50 <= $22 -> permitido
    const smallerCandidate = makeReadySlot('1HZ100V', 'H4', 2.5);
    const allowedByRisk = evaluateRadarExecutionGuard({
      slot: smallerCandidate,
      radarAutoExecute: true,
      engineArmed: true,
      executionMode: 'DERIV_API_DEMO',
      hardLockReason: null,
      brokerConnected: true,
      governance,
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      openPositions: [pos1, pos2],
      inFlightSymbols: new Set(['cryBTCUSD']),
      inFlightTimeframeBySymbol: new Map([['cryBTCUSD', 'H1']]),
      inFlightRiskBySymbol: inFlightRisk,
      lastExecutedBarKeyBySlot: new Map(),
      lastExecutedBarKeyBySymbol: new Map(),
      lastCloseAtBySymbol: new Map(),
      riskConfig,
      dailyPnlUsd: 0,
      cooldownUntil: null,
      nowMs: 1_700_003_602_500,
    });
    expect(allowedByRisk.allowed).toBe(true);
  });

  it('5. Trailing e Break-Even usam exclusivamente o ATR do timeframe da posição (nunca de outro timeframe)', () => {
    const riskConfig: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      breakEvenAtR: 1.0,
      trailingActivationR: 1.5,
      trailingAtrMult: 1.2,
    };

    const posH1 = makeOpenPosition({
      symbol: 'JD100',
      timeframe: 'H1',
      side: 'MULTUP',
      entryPrice: 1000,
      stopLossPrice: 970,
      initialStopLossPrice: 970,
      entryAtr: 20,
      stakeUsd: 10,
      multiplier: 20,
      mode: 'DERIV_API_DEMO',
    });

    // Mapa com ATR muito menor em M5 (2) e ATR real de H1 (20)
    const atrBySlotKey = new Map<string, number>([
      [buildRadarSlotKey('JD100', 'M5'), 2],
      [buildRadarSlotKey('JD100', 'H1'), 20],
    ]);

    // Mesmo com o gráfico principal focado em JD100 M5 (ATR=2), deve resolver ATR=20 de H1
    const resolved = resolvePositionTimeframeAtr({
      position: posH1,
      atrBySlotKey,
      chartSymbol: 'JD100',
      chartTimeframe: 'M5',
      chartAtr: 2,
      config: riskConfig,
      referencePrice: 1060,
    });
    expect(resolved.atr).toBe(20);
    expect(resolved.source).toBe('POSITION_TF_RADAR_SLOT');

    // Sem vaga de H1 no mapa, cai para entryAtr=20 (NUNCA usa chartAtr=2 de M5)
    const resolvedWithoutH1Slot = resolvePositionTimeframeAtr({
      position: posH1,
      atrBySlotKey: new Map([[buildRadarSlotKey('JD100', 'M5'), 2]]),
      chartSymbol: 'JD100',
      chartTimeframe: 'M5',
      chartAtr: 2,
      config: riskConfig,
      referencePrice: 1060,
    });
    expect(resolvedWithoutH1Slot.atr).toBe(20);
    expect(resolvedWithoutH1Slot.source).toBe('POSITION_ENTRY_ATR');

    // Regra 2: Quando o ativo da posição É o ativo do gráfico principal (`JD100`), a proteção Demo do Radar NÃO roda!
    const skippedOnChartSymbol = evaluateDemoPositionProtectionFromRadarTick({
      position: posH1,
      radarPrice: 1060,
      estimatedSpreadBps: 0,
      atrBySlotKey,
      chartSymbol: 'JD100',
      chartTimeframe: 'M5',
      chartAtr: 2,
      config: riskConfig,
    });
    expect(skippedOnChartSymbol.stopLossMoved).toBe(false);
    expect(skippedOnChartSymbol.shouldTriggerLocalSell).toBe(false);

    // Proteção Demo do Radar para ativo FORA do gráfico principal (gráfico em frxEURUSD, posição em JD100 H1) no tick 1060 (+2R):
    // Com ATR(H1)=20 e trailingAtrMult=1.2 => trailStop = 1060 - 24 = 1036.
    // Se tivesse usado erroneamente ATR(M5)=2, trailStop seria ~1057.6!
    const decision = evaluateDemoPositionProtectionFromRadarTick({
      position: posH1,
      radarPrice: 1060,
      estimatedSpreadBps: 0,
      atrBySlotKey,
      chartSymbol: 'frxEURUSD',
      chartTimeframe: 'M5',
      chartAtr: 2,
      config: riskConfig,
    });

    expect(decision.stopLossMoved).toBe(true);
    expect(decision.atrUsed).toBe(20);
    expect(decision.atrSource).toBe('POSITION_TF_RADAR_SLOT');
    expect(decision.updatedPosition.breakEvenArmed).toBe(true);
    expect(decision.updatedPosition.stopLossPrice).toBeCloseTo(1036, 2);

    // Conta Real e Piloto Real nunca são alteradas por este helper Demo
    const realPos = makeOpenPosition({ ...posH1, mode: 'DERIV_API_REAL' });
    const realPilotPos = makeOpenPosition({ ...posH1, mode: 'DERIV_API_REAL_PILOT' });
    expect(
      evaluateDemoPositionProtectionFromRadarTick({
        position: realPos,
        radarPrice: 1060,
        estimatedSpreadBps: 0,
        atrBySlotKey,
        config: riskConfig,
      }).stopLossMoved
    ).toBe(false);
    expect(
      evaluateDemoPositionProtectionFromRadarTick({
        position: realPilotPos,
        radarPrice: 1060,
        estimatedSpreadBps: 0,
        atrBySlotKey,
        config: riskConfig,
      }).stopLossMoved
    ).toBe(false);
  });

  it('6. gera relatório líquido por ativo/TF e auditoria completa de estudos (Por que não operei)', () => {
    const baseTrade = {
      strategy: 'TREND_KALMAN_BREAKOUT' as const,
      regime: 'TREND_PERSISTENT' as const,
      side: 'MULTUP' as const,
      entryPrice: 1000,
      exitPrice: 1040,
      stakeUsd: 10,
      multiplier: 20,
      plannedRiskUsd: 5,
      commissionUsd: 0.12,
      slippageBps: 1.2,
      closeReason: 'TAKE_PROFIT' as const,
      mode: 'DERIV_API_DEMO' as const,
      dataSource: 'DERIV_WS' as const,
      openedAt: 1_700_000_000_000,
      closedAt: 1_700_003_600_000,
      maxFavorableR: 2.2,
      maxAdverseR: -0.2,
      sizingMode: 'COLETA' as const,
    };

    const closedTrades: OmniV10ClosedTrade[] = [
      { ...baseTrade, id: 't1', symbol: 'JD100', timeframe: 'H1', pnlUsd: 11.64, pnlR: 2.06, costR: 0.021 },
      { ...baseTrade, id: 't2', symbol: 'JD100', timeframe: 'H1', pnlUsd: 6.36, pnlR: 1.2, costR: 0.024 },
      { ...baseTrade, id: 't3', symbol: 'JD100', timeframe: 'M15', pnlUsd: -5.12, pnlR: -1.02, costR: 0.085, closeReason: 'STOP_LOSS' },
      { ...baseTrade, id: 't4', symbol: 'frxEURUSD', timeframe: 'H4', pnlUsd: 8.5, pnlR: 1.7, costR: 0.03 },
    ];

    const assetTfTable = buildAssetTimeframePerformanceTable(closedTrades);
    expect(assetTfTable).toHaveLength(3);
    expect(assetTfTable[0].key).toBe('JD100::H1');
    expect(assetTfTable[0].netPnlUsd).toBeCloseTo(18.0, 2);
    expect(assetTfTable[0].trades).toBe(2);
    expect(assetTfTable[0].wins).toBe(2);
    expect(assetTfTable[1].key).toBe('frxEURUSD::H4');
    expect(assetTfTable[2].key).toBe('JD100::M15');
    expect(assetTfTable[2].netPnlUsd).toBeCloseTo(-5.12, 2);

    const ledger: OmniV10SignalLedgerRecord[] = [
      {
        id: 'l1',
        timestamp: 1_700_003_600_000,
        symbol: 'JD100',
        timeframe: 'H1',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        action: 'BUY_MULTUP',
        strategy: 'TREND_KALMAN_BREAKOUT',
        regime: 'TREND_PERSISTENT',
        hurstExponent: 0.64,
        kaufmanEr: 0.71,
        returnEntropy: 0.68,
        costToStopRatio: 0.044,
        kellyFraction: 0.05,
        blockedBy: null,
        reason: 'Sinal executado em H1',
      },
      {
        id: 'l2',
        timestamp: 1_700_003_605_000,
        symbol: 'JD100',
        timeframe: 'M15',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        action: 'BUY_MULTUP',
        strategy: 'TREND_KALMAN_BREAKOUT',
        regime: 'TREND_PERSISTENT',
        hurstExponent: 0.62,
        kaufmanEr: 0.65,
        returnEntropy: 0.71,
        costToStopRatio: 0.091,
        kellyFraction: 0.04,
        blockedBy: 'Conflito multi-timeframe em JD100: posição já aberta em H1 — sinal M15 bloqueado (máx 1 posição/ativo)',
        reason: 'Breakout Kalman M15',
      },
      {
        id: 'l3',
        timestamp: 1_700_003_610_000,
        symbol: 'R_75',
        timeframe: 'M5',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        action: 'HOLD',
        strategy: 'NONE',
        regime: 'TREND_PERSISTENT',
        hurstExponent: 0.59,
        kaufmanEr: 0.58,
        returnEntropy: 0.74,
        costToStopRatio: 0.168,
        kellyFraction: 0.03,
        blockedBy: 'Filtro de custo bloqueou: cost_R=16.8% > 10.0%',
        reason: 'Filtro de custo bloqueou: cost_R=16.8% > 10.0%',
      },
      {
        id: 'l4',
        timestamp: 1_700_003_620_000,
        symbol: 'cryBTCUSD',
        timeframe: 'H4',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        action: 'BUY_MULTUP',
        strategy: 'TREND_KALMAN_BREAKOUT',
        regime: 'TREND_PERSISTENT',
        hurstExponent: 0.61,
        kaufmanEr: 0.6,
        returnEntropy: 0.7,
        costToStopRatio: 0.035,
        kellyFraction: 0.04,
        blockedBy: 'Risco aberto total ($25.00 = $19.00 aberto + $6.00 novo) excede limite global ($22.00).',
        reason: 'Breakout Kalman H4',
      },
    ];

    expect(normalizeBlockReasonForStudy(ledger[1].blockedBy ?? '').key).toBe('SAME_ASSET_MULTI_TF_CONFLICT');
    expect(normalizeBlockReasonForStudy(ledger[2].blockedBy ?? '').key).toBe('COST_TO_STOP_EXCEEDED');
    expect(normalizeBlockReasonForStudy(ledger[3].blockedBy ?? '').key).toBe('TOTAL_OPEN_RISK_LIMIT');
    expect(classifySignalBlock(ledger[3], DEFAULT_OMNI_V10_RISK_CONFIG).category).toBe('TRAVA_RISCO');

    const whySummary = buildWhyNotTradedSummary(ledger);
    expect(whySummary.totalEvaluations).toBe(4);
    expect(whySummary.totalExecuted).toBe(1);
    expect(whySummary.totalBlocked).toBe(3);
    expect(whySummary.multiTfConflicts?.count).toBe(1);
    expect(whySummary.multiTfConflicts?.events[0]?.symbol).toBe('JD100');
    expect(whySummary.multiTfConflicts?.events[0]?.blockedTimeframe).toBe('M15');
    expect(whySummary.openRiskLimitBlocksCount).toBe(1);
    expect(whySummary.byTimeframe?.length).toBe(4);
    expect(whySummary.normalizedReasons?.length).toBe(3);

    const riskCfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxTotalOpenRiskUsd: 22,
    };
    const spec = resolveOmniV10AssetSpec('JD100');
    const candles = enrichOmniV10Candles(makeTrendingCandles(100, 3_600_000, 1000, 5), 14, 20, 1.8, 'H1');
    const telemetry = computeOmniV10Telemetry(candles, [], spec, riskCfg);
    const kelly = computeBayesianKellySnapshot(closedTrades, 1000, riskCfg);
    const liveConstraints = buildLiveConstraintSnapshots({
      telemetry,
      kellySnapshot: kelly,
      activeTrioSizing: {
        sizingMode: 'COLETA',
        isCollectionMode: true,
        trioSampleCount: 4,
        collectionMinTrades: 30,
        stakeUsd: 10,
        shouldSkip: false,
        reason: 'Modo coleta ativo (4/30)',
      },
      config: riskCfg,
      liveCostToStopRatio: 0.044,
      armed: true,
      hardLockReason: null,
      connectionState: 'LIVE',
      dataSource: 'DERIV_WS',
      championStatus: 'ACTIVE',
      totalOpenRiskUsd: 19,
      maxOpenRiskUsd: 22,
      openPositionsCount: 2,
      effectiveMaxPositions: 4,
    });
    expect(liveConstraints.some((c) => c.label.includes('Risco Aberto'))).toBe(true);

    const logs: OmniV10DecisionLog[] = [
      { id: 'log1', timestamp: 1_700_003_600_000, level: 'EXEC', symbol: 'JD100', message: 'Ordem aberta' },
      { id: 'log2', timestamp: 1_700_003_605_000, level: 'GUARD', symbol: 'JD100', message: 'Conflito multi-timeframe' },
    ];

    const report = buildOmniV10PostMortemReport({
      exportedAtIso: '2026-12-30T04:00:00.000Z',
      executionMode: 'DERIV_API_DEMO',
      dataSource: 'DERIV_WS',
      symbol: 'JD100',
      timeframe: 'H1',
      assetSpec: spec,
      account: {
        initialBalanceUsd: 1000,
        balanceUsd: 1021.38,
        equityUsd: 1021.38,
        dailyPnlUsd: 21.38,
        dailyPeakProfitUsd: 21.38,
        highWaterMarkFloorUsd: null,
        sessionMaxDrawdownUsd: 5.12,
        totalCommissionUsd: 0.48,
      },
      riskConfig: riskCfg,
      riskLocks: {
        armed: true,
        realModeConfirmed: false,
        hardLockReason: null,
        consecutiveLosses: 0,
        cooldownUntil: null,
        activeUtcDay: '2026-12-30',
        accountKey: 'demo:VRTC1',
        liveCostToStopRatio: 0.044,
        fixedStakeRealRiskUsd: 5.0,
        currentRecommendedMultiplier: 20,
      },
      telemetry,
      kellySnapshot: kelly,
      sessionMetrics: {
        trades: 4,
        wins: 3,
        winRate: 0.75,
        netPnlUsd: 21.38,
        expectancyR: 0.985,
        profitFactor: 5.18,
        profitFactorLabel: '5.18',
      },
      governanceState: createInitialAdaptiveGovernanceState(riskCfg),
      realModeGate: { allowed: false, reasons: ['Amostra OOS insuficiente'] },
      realPilot: {
        state: createDefaultRealPilotState(),
        gate: evaluateRealPilotGate(createDefaultRealPilotState()),
        sessionConfirmed: false,
      },
      deepValidationResult: null,
      hunterResults: [],
      openPositions: [makeOpenPosition({ symbol: 'JD100', timeframe: 'H1', plannedRiskUsd: 6 })],
      unclosedBrokerAlerts: [],
      closedTrades,
      equityCurve: [],
      shadowVariants: [],
      recentCandles: candles,
      logs,
      signalLedger: ledger,
      liveConstraints,
      radarSlots: [makeReadySlot('JD100', 'H1'), makeReadySlot('JD100', 'M15')],
      radarSubscriptionStats: {
        activeSlots: 2,
        maxSlots: 16,
        activeLiveTickSubscriptions: 1,
        maxLiveTickSubscriptions: 16,
        droppedSlotsCount: 0,
      },
      radarMultiTfEnabled: true,
    });

    expect(report.performanceBreakdown.bySymbol['JD100']?.netPnlUsd).toBeCloseTo(12.88, 2);
    expect(report.performanceBreakdown.bySymbolAndTimeframe['JD100::H1']?.netPnlUsd).toBeCloseTo(18.0, 2);
    expect(report.performanceBreakdown.assetTimeframeTable).toHaveLength(3);
    expect(report.auditStudyReport.radarMultiTimeframe.enabled).toBe(true);
    expect(report.auditStudyReport.radarMultiTimeframe.activeSlotsCount).toBe(2);
    expect(report.auditStudyReport.radarMultiTimeframe.totalOpenRiskUsd).toBe(6);
    expect(report.auditStudyReport.radarMultiTimeframe.maxTotalOpenRiskUsd).toBe(22);
    expect(report.auditStudyReport.whyNotTraded.multiTfConflicts?.count).toBe(1);
    expect(report.auditStudyReport.logLevelCounts.EXEC).toBe(1);
    expect(report.auditStudyReport.logLevelCounts.GUARD).toBe(1);
    expect(report.auditStudyReport.liveConstraintsSnapshot.length).toBe(liveConstraints.length);
  });

  it('7. exige multiplicadores reais (contracts_for) antes de qualquer ordem do Radar e seleciona x10 para JD100 com stop de 2,77%', () => {
    const riskConfig: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      maxConcurrentPositions: 4,
      maxTotalOpenRiskUsd: 40,
      multiplierOverride: 'AUTO',
    };
    const governance = createInitialAdaptiveGovernanceState(riskConfig);
    const realPilotState = createDefaultRealPilotState();

    // 7a) Sem a lista real contracts_for carregada -> NÃO operar (bloqueio MISSING_LIVE_MULTIPLIERS)
    const slotWithoutContractsFor = makeReadySlot('JD100', 'H1', 6, {
      liveMultipliersLoaded: false,
      liveMultipliers: undefined,
    });
    const blockedNoList = evaluateRadarExecutionGuard({
      slot: slotWithoutContractsFor,
      barTimestamp: 1_700_003_600_000,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_API_DEMO',
      riskConfig,
      governance,
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: [],
      inFlightSymbols: new Set(),
      orderInFlight: false,
      liveMultipliersBySymbol: {},
      lastExecutedBarKeyBySymbol: new Map(),
      lastExecutedBarKeyBySlot: new Map(),
      lastCloseAtBySymbol: new Map(),
      nowMs: 1_700_003_601_000,
    });
    expect(blockedNoList.allowed).toBe(false);
    expect(blockedNoList.blockCode).toBe('MISSING_LIVE_MULTIPLIERS');
    expect(blockedNoList.reason).toContain('contracts_for');

    // 7b) Snapshot do Radar marca liveMultipliersLoaded=false quando contracts_for não foi carregado
    const h1Candles = makeTrendingCandles(120, 3_600_000, 1000, 5.0);
    const snapWithoutList = evaluateRadarSlotSnapshot({
      symbol: 'JD100',
      timeframe: 'H1',
      closedCandles: h1Candles,
      dataSource: 'DERIV_WS',
      liveMultipliers: undefined,
      riskConfig,
      realCostStore: createEmptyRealCostStore(),
      governance,
      closedTrades: [],
      accountBalanceUsd: 1000,
      executionMode: 'DERIV_API_DEMO',
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      openPositions: [],
    });
    expect(snapWithoutList.liveMultipliersLoaded).toBe(false);
    expect(snapWithoutList.liveMultipliers).toBeUndefined();

    // 7c) Carrega resposta real `contracts_for` da Deriv para JD100 -> [10, 20, 30, 50, 100]
    const derivContractsForResponse = {
      contracts_for: {
        available: [
          {
            contract_type: 'MULTUP',
            multiplier_range: [10, 20, 30, 50, 100],
          },
          {
            contract_type: 'MULTDOWN',
            multiplier_range: [10, 20, 30, 50, 100],
          },
        ],
      },
    };
    const parsedProbe = parseDerivContractsForMultipliers('JD100', derivContractsForResponse);
    expect(parsedProbe.status).toBe('MULTIPLIER_READY');
    expect(parsedProbe.hasMultiplier).toBe(true);
    const parsedJd100Mults = parsedProbe.supportedMultipliers;
    expect(parsedJd100Mults).toEqual([10, 20, 30, 50, 100]);
    expect(hasValidLiveMultipliers(parsedJd100Mults)).toBe(true);

    // 7d) Teste obrigatório: JD100 com stop de 2,77% DEVE usar x10 (e nunca o fallback x20)
    const jd100SpecWithContractsFor = resolveOmniV10AssetSpec('JD100', undefined, parsedJd100Mults);
    expect(jd100SpecWithContractsFor.supportedMultipliers).toEqual([10, 20, 30, 50, 100]);

    const entryPrice = 10000;
    const stopDistance277Pct = entryPrice * 0.0277; // exatamente 2,77%
    const selectedMult = selectOptimalMultiplier(
      jd100SpecWithContractsFor,
      entryPrice,
      stopDistance277Pct,
      'AUTO'
    );
    expect(selectedMult).toBe(10);

    // 7e) Com a lista carregada e multiplicador x10 válido na lista -> guard libera; multiplicador fora da lista -> bloqueia
    const slotWithX10 = makeReadySlot('JD100', 'H1', 6, {
      liveMultipliersLoaded: true,
      liveMultipliers: parsedJd100Mults,
      decision: {
        ...makeReadySlot('JD100', 'H1', 6).decision!,
        multiplier: selectedMult,
      },
    });
    const allowedWithRealList = evaluateRadarExecutionGuard({
      slot: slotWithX10,
      barTimestamp: 1_700_003_600_000,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_API_DEMO',
      riskConfig,
      governance,
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: [],
      inFlightSymbols: new Set(),
      orderInFlight: false,
      liveMultipliersBySymbol: { JD100: parsedJd100Mults },
      lastExecutedBarKeyBySymbol: new Map(),
      lastExecutedBarKeyBySlot: new Map(),
      lastCloseAtBySymbol: new Map(),
      nowMs: 1_700_003_601_000,
    });
    expect(allowedWithRealList.allowed).toBe(true);

    const slotWithInvalidMult = makeReadySlot('JD100', 'H1', 6, {
      liveMultipliersLoaded: true,
      liveMultipliers: parsedJd100Mults,
      decision: {
        ...makeReadySlot('JD100', 'H1', 6).decision!,
        multiplier: 40, // não existe em [10, 20, 30, 50, 100]
      },
    });
    const blockedInvalidMult = evaluateRadarExecutionGuard({
      slot: slotWithInvalidMult,
      barTimestamp: 1_700_003_600_000,
      engineArmed: true,
      radarAutoExecute: true,
      hardLock: null,
      executionMode: 'DERIV_API_DEMO',
      riskConfig,
      governance,
      realModeConfirmed: false,
      realPilotState,
      realPilotConfirmed: false,
      realizedDailyPnlUsd: 0,
      openPositions: [],
      inFlightSymbols: new Set(),
      orderInFlight: false,
      liveMultipliersBySymbol: { JD100: parsedJd100Mults },
      lastExecutedBarKeyBySymbol: new Map(),
      lastExecutedBarKeyBySlot: new Map(),
      lastCloseAtBySymbol: new Map(),
      nowMs: 1_700_003_601_000,
    });
    expect(blockedInvalidMult.allowed).toBe(false);
    expect(blockedInvalidMult.blockCode).toBe('MISSING_LIVE_MULTIPLIERS');
  });

  it('8. nunca roda proteção Demo do Radar para o ativo do gráfico e garante que um contrato NUNCA recebe dois sell', async () => {
    // 8a) Regra pura de ownership: ativo do gráfico pertence exclusivamente ao feed do gráfico
    expect(shouldRunRadarDemoProtectionForSymbol('JD100', 'JD100')).toBe(false);
    expect(shouldRunRadarDemoProtectionForSymbol('JD100', 'frxEURUSD')).toBe(true);

    const riskConfig: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      breakEvenAtR: 1.0,
      trailingActivationR: 1.5,
      trailingAtrMult: 1.2,
    };

    // Posição Demo com break-even já armado no lucro (stopLossPrice=1025 > entryPrice=1000)
    // Um tick em 1020 dispararia TRAILING_STOP / BREAK_EVEN local sell
    const demoPosWithTrailingInProfit = makeOpenPosition({
      id: 'pos-demo-single-sell',
      contractId: 9912345,
      symbol: 'JD100',
      timeframe: 'H1',
      mode: 'DERIV_API_DEMO',
      entryPrice: 1000,
      initialStopLossPrice: 970,
      stopLossPrice: 1025,
      breakEvenArmed: true,
      trailingUpdates: 2,
      pendingClose: false,
      entryAtr: 20,
    });

    // Se o gráfico está em JD100, o Radar Demo NÃO dispara sell nem move stop
    const onChartTickFromRadar = evaluateDemoPositionProtectionFromRadarTick({
      position: demoPosWithTrailingInProfit,
      radarPrice: 1020,
      estimatedSpreadBps: 0,
      atr: 20,
      chartSymbol: 'JD100',
      config: riskConfig,
    });
    expect(onChartTickFromRadar.shouldTriggerLocalSell).toBe(false);
    expect(onChartTickFromRadar.stopLossMoved).toBe(false);

    // Se o gráfico está em outro ativo (frxEURUSD), o Radar Demo dispara sell uma única vez
    const offChartTickFromRadar = evaluateDemoPositionProtectionFromRadarTick({
      position: demoPosWithTrailingInProfit,
      radarPrice: 1020,
      estimatedSpreadBps: 0,
      atr: 20,
      chartSymbol: 'frxEURUSD',
      config: riskConfig,
    });
    expect(offChartTickFromRadar.shouldTriggerLocalSell).toBe(true);
    expect(offChartTickFromRadar.updatedPosition.pendingClose).toBe(true);

    // Um segundo tick imediato com a posição já em pendingClose=true não dispara novo sell
    const secondTickSamePos = evaluateDemoPositionProtectionFromRadarTick({
      position: offChartTickFromRadar.updatedPosition,
      radarPrice: 1018,
      estimatedSpreadBps: 0,
      atr: 20,
      chartSymbol: 'frxEURUSD',
      config: riskConfig,
    });
    expect(secondTickSamePos.shouldTriggerLocalSell).toBe(false);

    // 8b) Trava single-flight de sell no guard puro
    const sellGuard = createSingleFlightContractSellGuard();
    expect(sellGuard.tryClaim(9912345)).toBe(true);
    expect(sellGuard.tryClaim(9912345)).toBe(false); // em voo -> bloqueado
    sellGuard.markSold(9912345);
    expect(sellGuard.tryClaim(9912345)).toBe(false); // já vendido -> nunca envia 2º sell

    // Falha transitória libera para retry explícito
    expect(sellGuard.tryClaim(9912346)).toBe(true);
    sellGuard.releaseOnFailure(9912346);
    expect(sellGuard.tryClaim(9912346)).toBe(true);

    // 8c) Teste ponta-a-ponta na ponte Deriv: 3 chamadas simultâneas + 1 chamada posterior para o mesmo contrato enviam APENAS 1 frame `sell`
    const bridge = new OmniV10DerivBridge({
      onConnectionChange: () => {},
      onAccountInfo: () => {},
      onHistoryLoaded: () => {},
      onTick: () => {},
      onPing: () => {},
    });

    const sentFrames: Array<Record<string, unknown>> = [];
    const fakeWs = {
      readyState: 1, // WebSocket.OPEN
      send(raw: string) {
        const payload = JSON.parse(raw) as Record<string, unknown>;
        sentFrames.push(payload);
        // Responde assincronamente como a Deriv após pequeno atraso usando o handleMessage real da ponte
        if (typeof payload.sell === 'number' && typeof payload.req_id === 'number') {
          const reqId = payload.req_id;
          const contractId = payload.sell;
          setTimeout(() => {
            const internalBridge = bridge as unknown as {
              handleMessage: (raw: string) => void;
            };
            internalBridge.handleMessage(
              JSON.stringify({
                msg_type: 'sell',
                req_id: reqId,
                sell: {
                  contract_id: contractId,
                  sold_for: 14.25,
                },
              })
            );
          }, 15);
        }
      },
    };

    // Injeta socket conectado simulado para auditar estritamente o tráfego de frames `sell`
    const internal = bridge as unknown as { ws: unknown; isAuthorized: boolean };
    internal.ws = fakeWs;
    internal.isAuthorized = true;

    const [r1, r2, r3] = await Promise.all([
      bridge.sellMultiplierContract(9912345),
      bridge.sellMultiplierContract(9912345),
      bridge.sellMultiplierContract(9912345),
    ]);
    const r4AfterSettled = await bridge.sellMultiplierContract(9912345);

    const sellFramesForContract = sentFrames.filter((f) => f.sell === 9912345);
    expect(sellFramesForContract).toHaveLength(1);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(true);
    expect(r4AfterSettled.ok).toBe(true);
  });
});

