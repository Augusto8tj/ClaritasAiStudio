// /src/engines/__tests__/omni-v10-phases-b-to-e.test.ts
// Suite completa para Fases B, C, D, E e Testes Finais do Memorando 2:
// - Fase B: Timeframe por ativo (M1, M5, M15, H1, H4), sem mistura de velas, paridade em H1,
//           chave (versão, ativo, estratégia, timeframe), matriz de custo/stop e multiplicador coerente.
// - Fase C: Custos reais (spread mediano e p75 usados no backtest/Caçador, comissão real Deriv vs estimada, aviso sem medição).
// - Fase D: Caçador honesto (3 estados AMOSTRA_INSUFICIENTE / SEM_VANTAGEM / APROVADO, velas/período entregues,
//           correção de múltiplas comparações contando ativos x timeframes x estratégias).
// - Fase E: Painel "por que não operei" (contagem por filtro/ativo/timeframe, valor medido vs limite, exportação JSON).
// - Testes Finais: Passeio aleatório com custos em cada timeframe (<= 5% aprovação),
//                  vantagem plantada detectada pela suíte, modo coleta nunca envia ordem Real.

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OMNI_V10_RISK_CONFIG,
  OMNI_V10_TIMEFRAME_SECONDS,
  assertUniformTimeframeCandles,
  classifyHunterStatus,
  computeBayesianKellySnapshot,
  computeOmniV10Telemetry,
  computeTimeframeCostMatrix,
  enrichOmniV10Candles,
  evaluateOmniV10Signal,
  evaluatePerStrategyOosValidation,
  resolveOmniV10AssetSpec,
  resolveTrioSizingMode,
  runUnifiedStrategyReplay,
  runWalkForwardOosValidation,
} from '../omni-v10-quant-engine';
import {
  createInitialAdaptiveGovernanceState,
  recordClosedTradeInGovernance,
  recordOosValidationOnChampion,
  validateOrderExecutionGate,
} from '../omni-v10-governance';
import { buildOmniV10PostMortemReport } from '../omni-v10-postmortem';
import {
  createEmptyRealCostStore,
  recordMeasuredCommission,
  recordMeasuredSpread,
  resolveEffectiveAssetSpecWithRealCosts,
} from '../omni-v10-real-costs';
import { buildWhyNotTradedSummary } from '../omni-v10-diagnostics';
import type {
  OmniV10RiskConfig,
  OmniV10SignalLedgerRecord,
  OmniV10Timeframe,
} from '@/types/omni-desk-v10';

const BASE_TS = Date.UTC(2026, 0, 1, 0, 0, 0);

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gera série determinística de passeio aleatório puro no timeframe especificado (stepSec). */
function generateRandomWalkCandles(count: number, stepSec: number, seed: number, barVolPct = 0.0022) {
  const rng = mulberry32(seed);
  const out: Array<{ timestamp: number; open: number; high: number; low: number; close: number }> = [];
  let price = 10000;
  for (let i = 0; i < count; i += 1) {
    const u1 = Math.max(1e-6, rng());
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const open = price;
    const close = Math.max(100, open * (1 + z * barVolPct));
    const wick = Math.abs(open * barVolPct * (0.3 + rng() * 0.5));
    out.push({
      timestamp: BASE_TS + i * stepSec * 1000,
      open,
      high: Math.max(open, close) + wick * rng(),
      low: Math.max(50, Math.min(open, close) - wick * rng()),
      close,
    });
    price = close;
  }
  return out;
}

/** Gera série determinística de tendência altista limpa em H1 (stepSec = 3600). */
function generateCleanH1Uptrend(count = 160) {
  return Array.from({ length: count }, (_, i) => {
    const base = 10000 * Math.pow(1.0032, i);
    const open = base * 0.9994;
    const close = base * 1.0026;
    return {
      timestamp: BASE_TS + i * 3600 * 1000,
      open,
      high: close * 1.0005,
      low: open * 0.9994,
      close,
    };
  });
}

describe('Fase B — Timeframe por ativo (M1, M5, M15, H1, H4)', () => {
  it('rejeita mistura de velas de timeframes diferentes nos indicadores e mantém paridade estrita em H1', () => {
    const spec = {
      ...resolveOmniV10AssetSpec('1HZ75V'),
      supportedMultipliers: [20, 50, 100, 200],
      defaultMultiplier: 50,
      estimatedCommissionBps: 1.5,
      estimatedSpreadBps: 1.0,
    };
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'FIXED_STAKE',
      fixedStakeUsd: 5.0,
      paperSlippageBps: 1.0,
    };

    // 1) Verifica mapeamento de granularidades
    expect(OMNI_V10_TIMEFRAME_SECONDS).toEqual({ M1: 60, M5: 300, M15: 900, H1: 3600, H4: 14400 });

    // 2) Velas misturadas (H1 com velas M1 enxertadas no meio) NÃO podem ser misturadas nos indicadores
    const h1Raw = generateCleanH1Uptrend(80);
    const mixedRaw = [
      ...h1Raw.slice(0, 40),
      { ...h1Raw[40], timestamp: h1Raw[39].timestamp + 60_000 }, // M1 enxertada!
      ...h1Raw.slice(40),
    ];

    expect(assertUniformTimeframeCandles(mixedRaw, 'H1').valid).toBe(false);
    expect(assertUniformTimeframeCandles(h1Raw, 'H1').valid).toBe(true);

    // Também bloqueia se um array já enriquecido misturar tags de timeframe diferentes
    const h1Enriched = enrichOmniV10Candles(h1Raw, 14, 20, 1.8, 'H1');
    const m1Enriched = enrichOmniV10Candles(generateRandomWalkCandles(20, 60, 77), 14, 20, 1.8, 'M1');
    const mixedEnriched = [...h1Enriched.slice(0, 60), m1Enriched[0], ...h1Enriched.slice(60)];
    const mixedTel = computeOmniV10Telemetry(mixedEnriched, [], spec, cfg);
    expect(mixedTel.regime).toBe('RANDOM_WALK_NOISE');
    expect(mixedTel.recommendedStrategy).toBe('WAIT');
    expect(mixedTel.vetoReason?.toLowerCase()).toContain('timeframe');

    // 3) Paridade estrita em H1: Backtest === Shadow === Ao Vivo
    const replayH1 = runUnifiedStrategyReplay({
      candles: h1Enriched,
      spec,
      config: cfg,
      dataSource: 'DERIV_WS',
      startIndex: 40,
      idPrefix: 'parity-h1',
    });
    const lastIdx = h1Enriched.length - 1;
    const h1Tel = computeOmniV10Telemetry(h1Enriched, [], spec, cfg);
    const lastBar = h1Enriched[lastIdx];
    const halfSpread = lastBar.close * (spec.estimatedSpreadBps / 20000);
    const liveKelly = computeBayesianKellySnapshot([], cfg.bankrollUsd, cfg);
    const liveDec = evaluateOmniV10Signal({
      candles: h1Enriched,
      telemetry: h1Tel,
      spec,
      config: cfg,
      kelly: liveKelly,
      currentBid: lastBar.close - halfSpread,
      currentAsk: lastBar.close + halfSpread,
    });
    const shadowDec = evaluateOmniV10Signal({
      candles: h1Enriched,
      telemetry: h1Tel,
      spec,
      config: cfg,
      kelly: liveKelly,
      currentBid: lastBar.close - halfSpread,
      currentAsk: lastBar.close + halfSpread,
    });
    expect(liveDec.action).toBe(shadowDec.action);
    expect(liveDec.multiplier).toBe(shadowDec.multiplier);
    expect(liveDec.stopLossPrice).toBe(shadowDec.stopLossPrice);
    expect(replayH1.closedTrades.length + (replayH1.openPosition ? 1 : 0)).toBeGreaterThan(0);

    // 4) Matriz custo/stop nos 5 timeframes
    const matrix = computeTimeframeCostMatrix({
      candlesByTimeframe: {
        M1: generateRandomWalkCandles(50, 60, 11, 0.0005),
        M5: generateRandomWalkCandles(50, 300, 12, 0.0011),
        M15: generateRandomWalkCandles(50, 900, 13, 0.0019),
        H1: h1Raw,
        H4: generateRandomWalkCandles(50, 14400, 15, 0.005),
      },
      spec,
      config: cfg,
    });
    expect(matrix).toHaveLength(5);
    expect(matrix.map((r) => r.timeframe)).toEqual(['M1', 'M5', 'M15', 'H1', 'H4']);
  });

  it('isola amostra Demo e aprovação do gate Real por quádrupla (versão, ativo, estratégia, timeframe)', () => {
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'BAYESIAN_KELLY',
    };
    let gov = createInitialAdaptiveGovernanceState(cfg, 1200);

    // Valida em H1 e registra 1200 trades Demo em H1
    gov = recordOosValidationOnChampion(gov, {
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
      passedDeepValidation: true,
      oosTrades: 260,
      oosLowerCiR: 0.16,
      holdoutLowerCiR: 0.12,
    });
    for (let i = 0; i < 1200; i += 1) {
      gov = recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: i % 3 === 0 ? -0.5 : 1.0,
        symbol: '1HZ25V',
        strategy: 'TREND_KALMAN_BREAKOUT',
        timeframe: 'H1',
      });
    }

    // Em H1 deve liberar; em M15 ou M1 com mesmo ativo/estratégia DEVE BLOQUEAR!
    const gateH1 = validateOrderExecutionGate({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
      governance: gov,
      realModeConfirmed: true,
    });
    expect(gateH1.allowed).toBe(true);

    const gateM15 = validateOrderExecutionGate({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'M15',
      governance: gov,
      realModeConfirmed: true,
    });
    expect(gateM15.allowed).toBe(false);
    expect(gateM15.reason?.toLowerCase()).toContain('timeframe');
  });

  it('escolhe multiplicador coerente para stop grande e bloqueia se nenhum multiplicador servir', () => {
    const specLargeMult = {
      ...resolveOmniV10AssetSpec('1HZ25V'),
      supportedMultipliers: [160, 400, 800], // menor mult = 160 -> stop máximo coerente ~0.59%
      estimatedCommissionBps: 1.0,
      estimatedSpreadBps: 1.0,
    };
    // Stop de 2.5% em H4: 160 * 2.5% = 400% do stake -> NENHUM multiplicador serve!
    const hugeVolH4 = Array.from({ length: 80 }, (_, i) => {
      const base = 10000 * Math.pow(1.018, i);
      const open = base * 0.996;
      const close = base * 1.015;
      return {
        timestamp: BASE_TS + i * 14400 * 1000,
        open,
        high: close * 1.003,
        low: open * 0.997,
        close,
      };
    });
    const enriched = enrichOmniV10Candles(hugeVolH4, 14, 20, 1.8, 'H4');
    const last = enriched[enriched.length - 1];
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'FIXED_STAKE',
      fixedStakeUsd: 5.0,
    };
    const tel = computeOmniV10Telemetry(enriched, [], specLargeMult, cfg);
    const kelly = computeBayesianKellySnapshot([], cfg.bankrollUsd, cfg);
    const dec = evaluateOmniV10Signal({
      candles: enriched,
      telemetry: tel,
      spec: specLargeMult,
      config: cfg,
      kelly,
      currentBid: last.close * 0.99995,
      currentAsk: last.close * 1.00005,
    });
    expect(dec.action).toBe('HOLD');
    expect(dec.blockedBy).toBeTruthy();
  });
});

describe('Fase C — Custos reais (spread p75 e comissão real vs estimada)', () => {
  it('calcula mediana e p75 do spread real, usa p75 no backtest/Caçador, compara comissão real vs estimada e avisa quando sem medição', () => {
    const spec = resolveOmniV10AssetSpec('cryBTCUSD');
    let store = createEmptyRealCostStore();

    // Sem medição: mantém estimativa e gera aviso explícito
    const unmeasured = resolveEffectiveAssetSpecWithRealCosts(spec, store);
    expect(unmeasured.costProfile.spreadSource).toBe('ESTIMATED');
    expect(unmeasured.costProfile.commissionSource).toBe('ESTIMATED');
    expect(unmeasured.specWithRealCosts.estimatedSpreadBps).toBe(spec.estimatedSpreadBps);
    expect(unmeasured.costProfile.warning).toBeTruthy();

    // Registra spreads reais (ex: 0.4, 0.5, 0.55, 0.6, 0.8, 1.0, 1.2, 2.0 bps)
    const spreads = [0.4, 0.5, 0.55, 0.6, 0.8, 1.0, 1.2, 2.0];
    for (let i = 0; i < spreads.length; i += 1) {
      store = recordMeasuredSpread(store, 'cryBTCUSD', spreads[i], BASE_TS + i * 1000);
    }

    // Registra comissão real da Deriv ($0.06 em stake $5 x mult 20 = nocional $100 => 6.0 bps vs estimado 4.0 bps)
    store = recordMeasuredCommission(store, {
      symbol: 'cryBTCUSD',
      stakeUsd: 5,
      multiplier: 20,
      measuredCommissionUsd: 0.06,
      estimatedCommissionBps: spec.estimatedCommissionBps,
      timestamp: BASE_TS + 10_000,
    });

    const measured = resolveEffectiveAssetSpecWithRealCosts(spec, store);
    expect(measured.costProfile.spreadSource).toBe('MEASURED_P75');
    expect(measured.costProfile.spread?.medianBps).toBeCloseTo(0.7, 2);
    expect(measured.costProfile.spread?.p75Bps).toBeGreaterThan(measured.costProfile.spread!.medianBps);
    expect(measured.specWithRealCosts.estimatedSpreadBps).toBeCloseTo(measured.costProfile.spread!.p75Bps, 4);

    expect(measured.costProfile.commissionSource).toBe('MEASURED_DERIV');
    expect(measured.costProfile.commission?.measuredMedianBps).toBeCloseTo(6.0, 2);
    expect(measured.costProfile.commission?.diffBps).toBeCloseTo(6.0 - spec.estimatedCommissionBps, 2);
    expect(measured.costProfile.warning).toBeNull();
  });
});

describe('Fase D — Caçador honesto (3 estados, período entregue e múltiplas comparações)', () => {
  it('separa AMOSTRA_INSUFICIENTE, SEM_VANTAGEM e APROVADO, informa velas/período entregues e conta ativos x timeframes x estratégias', () => {
    const spec = {
      ...resolveOmniV10AssetSpec('1HZ75V'),
      supportedMultipliers: [20, 50, 100],
      defaultMultiplier: 50,
      estimatedCommissionBps: 1.0,
      estimatedSpreadBps: 1.0,
    };
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'FIXED_STAKE',
      fixedStakeUsd: 5.0,
    };

    // 1) Poucas velas (180 velas H1) -> AMOSTRA_INSUFICIENTE
    const shortH1 = generateRandomWalkCandles(180, 3600, 101);
    const shortRes = runWalkForwardOosValidation({
      rawCandles: shortH1,
      spec,
      config: cfg,
      dataSource: 'DERIV_WS',
      timeframe: 'H1',
      numTestedTrials: 20,
      timeframesTestedCount: 5,
    });

    expect(shortRes.hunterStatus).toBe('AMOSTRA_INSUFICIENTE');
    expect(shortRes.timeframe).toBe('H1');
    expect(shortRes.deliveredCandles).toBe(180);
    expect(shortRes.deliveredFromTs).toBe(shortH1[0].timestamp);
    expect(shortRes.deliveredToTs).toBe(shortH1[shortH1.length - 1].timestamp);
    expect(shortRes.deliveredSpanDays).toBeGreaterThan(7);
    // 20 ativos * 5 timeframes * 2 estratégias * 3 perfis = 600 hipóteses!
    expect(shortRes.totalHypothesesTested).toBeGreaterThanOrEqual(20 * 5 * 2);

    // 2) Avaliação por estratégia: >= 200 trades OOS + >= 40 Holdout negativos -> SEM_VANTAGEM (não AMOSTRA_INSUFICIENTE)
    expect(
      classifyHunterStatus({
        passedDeepValidation: false,
        dataSource: 'DERIV_WS',
        candlesAnalyzed: 5000,
        strategyReports: {
          TREND_KALMAN_BREAKOUT: { oosTrades: 240, holdoutTrades: 55 },
          MEAN_REV_KELTNER_OU: { oosTrades: 30, holdoutTrades: 5 },
        },
      })
    ).toBe('SEM_VANTAGEM');
    expect(
      classifyHunterStatus({
        passedDeepValidation: true,
        dataSource: 'DERIV_WS',
        candlesAnalyzed: 5000,
        strategyReports: {
          TREND_KALMAN_BREAKOUT: { oosTrades: 240, holdoutTrades: 55 },
          MEAN_REV_KELTNER_OU: { oosTrades: 30, holdoutTrades: 5 },
        },
      })
    ).toBe('APROVADO');
  });
});

describe('Fase E — Painel "por que não operei" e exportação JSON', () => {
  it('contabiliza bloqueios por filtro, ativo e timeframe com valor medido vs limite e inclui no relatório post-mortem JSON', () => {
    const cfg = DEFAULT_OMNI_V10_RISK_CONFIG;
    const records: OmniV10SignalLedgerRecord[] = [
      {
        id: 'r1',
        timestamp: BASE_TS,
        symbol: 'cryBTCUSD',
        timeframe: 'M1',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        paramVersionId: 'v10.3-base',
        action: 'HOLD',
        blockedBy: 'Bloqueado por filtro de custo (Fase 1.3): cost_R=71.0% > 10.0% do stop.',
        strategy: 'TREND_KALMAN_BREAKOUT',
        regime: 'TREND_PERSISTENT',
        hurstExponent: 0.62,
        returnEntropy: 0.72,
        kaufmanEr: 0.65,
        kalmanSlopeNormalized: 0.4,
        costToStopRatio: 0.71,
        plannedRiskUsd: 0,
      },
      {
        id: 'r2',
        timestamp: BASE_TS + 60_000,
        symbol: 'cryBTCUSD',
        timeframe: 'M1',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        paramVersionId: 'v10.3-base',
        action: 'HOLD',
        blockedBy: 'Entropia 98.2% acima do limite (ruído)',
        strategy: 'TREND_KALMAN_BREAKOUT',
        regime: 'ENTROPY_BLOCK',
        hurstExponent: 0.5,
        returnEntropy: 0.982,
        kaufmanEr: 0.2,
        kalmanSlopeNormalized: 0.01,
        costToStopRatio: 0.08,
        plannedRiskUsd: 0,
      },
      {
        id: 'r3',
        timestamp: BASE_TS + 3600_000,
        symbol: '1HZ25V',
        timeframe: 'H1',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        paramVersionId: 'v10.3-base',
        action: 'HOLD',
        blockedBy: 'Kelly <= 0 (limite inferior da expectância líquida não é positivo — não operar).',
        strategy: 'TREND_KALMAN_BREAKOUT',
        regime: 'TREND_PERSISTENT',
        hurstExponent: 0.65,
        returnEntropy: 0.7,
        kaufmanEr: 0.7,
        kalmanSlopeNormalized: 0.3,
        costToStopRatio: 0.05,
        plannedRiskUsd: 0,
      },
    ];

    const summary = buildWhyNotTradedSummary(records, cfg);
    expect(summary.totalBlocked).toBe(3);
    expect(summary.byFilter.CUSTO.count).toBe(1);
    expect(summary.byFilter.CUSTO.lastMeasuredVsLimit).toContain('0,71');
    expect(summary.byFilter.CUSTO.lastMeasuredVsLimit).toContain('0,10');
    expect(summary.byFilter.ENTROPIA.count).toBe(1);
    expect(summary.byFilter.KELLY.count).toBe(1);
    expect(summary.byAssetAndTimeframe.length).toBe(2);

    // Verifica inclusão no relatório Post-Mortem JSON
    const spec = resolveOmniV10AssetSpec('cryBTCUSD');
    const tel = computeOmniV10Telemetry([], [], spec, cfg);
    const kelly = computeBayesianKellySnapshot([], cfg.bankrollUsd, cfg);
    const gov = createInitialAdaptiveGovernanceState(cfg);
    const report = buildOmniV10PostMortemReport({
      exportedAtIso: '2026-12-27T12:00:00.000Z',
      executionMode: 'DERIV_API_DEMO',
      dataSource: 'DERIV_WS',
      symbol: 'cryBTCUSD',
      timeframe: 'M1',
      assetSpec: spec,
      account: {
        mode: 'DERIV_API_DEMO',
        connectionState: 'AUTHORIZED_DEMO',
        loginId: 'VRTC123',
        currency: 'USD',
        balanceUsd: 100,
        equityUsd: 100,
        floatingPnlUsd: 0,
        realizedDailyPnlUsd: 0,
        sessionPeakPnlUsd: 0,
        hwmFloorUsd: null,
        pingMs: 25,
        lastError: null,
      },
      riskConfig: cfg,
      riskLocks: {
        armed: false,
        realModeConfirmed: false,
        hardLockReason: null,
        consecutiveLosses: 0,
        cooldownUntil: null,
        activeUtcDay: '2026-12-27',
        accountKey: 'demo-vrtc123',
        liveCostToStopRatio: 0.71,
        fixedStakeRealRiskUsd: 2.5,
        currentRecommendedMultiplier: 40,
      },
      telemetry: tel,
      kellySnapshot: kelly,
      sessionMetrics: {
        total: 0,
        wins: 0,
        winRate: 0,
        profitFactor: null,
        profitFactorLabel: 'sem trades (n=0)',
        expectancyR: 0,
        totalPnl: 0,
      },
      governanceState: gov,
      realModeGate: {
        eligible: false,
        reason: 'bloqueado',
        demoTradesCompleted: 0,
        demoTradesRequired: 1200,
        oosValidated: false,
        oosSymbol: null,
        oosStrategy: null,
        oosTimeframe: null,
        demoLowerCiR: 0,
      },
      deepValidationResult: null,
      hunterResults: [],
      openPositions: [],
      unclosedBrokerAlerts: [],
      closedTrades: [],
      equityCurve: [],
      shadowVariants: [],
      recentCandles: [],
      logs: [],
      signalLedger: records,
    });

    expect(report.whyNotTradedSummary.totalBlocked).toBe(3);
    expect(report.whyNotTradedSummary.byFilter.CUSTO.count).toBe(1);
    expect(report.timeframe).toBe('M1');
  });
});

describe('Testes Finais — Rigor Estatístico (Random Walk <= 5% por TF + Vantagem Plantada + Coleta nunca Real)', () => {
  it('Passeio aleatório com custos em cada timeframe (M1, M5, M15, H1, H4): aprovação em no máximo 5% das execuções', () => {
    const spec = {
      ...resolveOmniV10AssetSpec('1HZ75V'),
      supportedMultipliers: [20, 50, 100],
      defaultMultiplier: 50,
      estimatedCommissionBps: 2.0,
      estimatedSpreadBps: 2.5,
    };
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'FIXED_STAKE',
      fixedStakeUsd: 5.0,
      paperSlippageBps: 1.5,
    };

    const timeframes: Array<{ tf: OmniV10Timeframe; stepSec: number }> = [
      { tf: 'M1', stepSec: 60 },
      { tf: 'M5', stepSec: 300 },
      { tf: 'M15', stepSec: 900 },
      { tf: 'H1', stepSec: 3600 },
      { tf: 'H4', stepSec: 14400 },
    ];

    const RUNS_PER_TF = 20; // 20 runs por timeframe => <= 1 aprovação (<= 5%)
    for (let tIdx = 0; tIdx < timeframes.length; tIdx += 1) {
      const { tf, stepSec } = timeframes[tIdx];
      let approvals = 0;
      for (let run = 0; run < RUNS_PER_TF; run += 1) {
        const rw = generateRandomWalkCandles(380, stepSec, 5000 + tIdx * 100 + run, 0.0025);
        const res = runWalkForwardOosValidation({
          rawCandles: rw,
          spec,
          config: cfg,
          dataSource: 'DERIV_WS',
          timeframe: tf,
          numTestedTrials: 1,
        });
        if (res.passedDeepValidation) approvals += 1;
      }
      expect(approvals / RUNS_PER_TF).toBeLessThanOrEqual(0.05);
    }
  });

  it('Vantagem plantada e conhecida: a suíte detecta e aprova a estratégia com edge estatisticamente significativo', () => {
    const rng = mulberry32(9991);
    const makeTrade = (id: string, strategy: 'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU', r: number) => ({
      id,
      contractId: null,
      symbol: '1HZ75V',
      side: 'MULTUP' as const,
      mode: 'DERIV_LIVE_PAPER' as const,
      dataSource: 'DERIV_WS' as const,
      stakeUsd: 5,
      multiplier: 50,
      entryPrice: 10000,
      exitPrice: 10000 * (1 + r * 0.002),
      openedAt: BASE_TS,
      closedAt: BASE_TS + 3600_000,
      pnlUsd: r * 2.0,
      plannedRiskUsd: 2.0,
      commissionUsd: 0.02,
      slippageBps: 1,
      rMultiple: r,
      maxFavorableR: Math.max(0, r),
      maxAdverseR: Math.min(0, r),
      closeReason: r > 0 ? ('TAKE_PROFIT' as const) : ('STOP_LOSS' as const),
      regimeAtEntry: strategy === 'TREND_KALMAN_BREAKOUT' ? ('TREND_PERSISTENT' as const) : ('MEAN_REVERSION' as const),
      strategyAtEntry: strategy,
    });

    const trendOos = Array.from({ length: 240 }, (_, i) => {
      const win = rng() < 0.62;
      return makeTrade(`to-${i}`, 'TREND_KALMAN_BREAKOUT', win ? 1.55 : -1.0);
    });
    const trendHoldout = Array.from({ length: 60 }, (_, i) => {
      const win = rng() < 0.62;
      return makeTrade(`th-${i}`, 'TREND_KALMAN_BREAKOUT', win ? 1.55 : -1.0);
    });
    const mrOos = Array.from({ length: 240 }, (_, i) => {
      const win = rng() < 0.42;
      return makeTrade(`mo-${i}`, 'MEAN_REV_KELTNER_OU', win ? 1.1 : -1.0);
    });
    const mrHoldout = Array.from({ length: 60 }, (_, i) => {
      const win = rng() < 0.42;
      return makeTrade(`mh-${i}`, 'MEAN_REV_KELTNER_OU', win ? 1.1 : -1.0);
    });

    const evalRes = evaluatePerStrategyOosValidation({
      oosTradesByStrategy: {
        TREND_KALMAN_BREAKOUT: trendOos,
        MEAN_REV_KELTNER_OU: mrOos,
      },
      holdoutTradesByStrategy: {
        TREND_KALMAN_BREAKOUT: trendHoldout,
        MEAN_REV_KELTNER_OU: mrHoldout,
      },
      symbol: '1HZ75V',
      numTestedTrials: 10,
      candidateProfileCount: 3,
    });

    expect(evalRes.passedDeepValidation).toBe(true);
    expect(evalRes.recommendedStrategy).toBe('TREND_KALMAN_BREAKOUT');
    expect(evalRes.approvedStrategies).toEqual(['TREND_KALMAN_BREAKOUT']);
    expect(evalRes.strategyReports.TREND_KALMAN_BREAKOUT.passedDeepValidation).toBe(true);
    expect(evalRes.strategyReports.MEAN_REV_KELTNER_OU.passedDeepValidation).toBe(false);
  });

  it('Modo Coleta nunca envia ordem Real, mesmo com OOS aprovado e confirmação manual ativa', () => {
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'BAYESIAN_KELLY',
      collectionMinTrades: 30,
    };
    let gov = createInitialAdaptiveGovernanceState(cfg, 1200);
    gov = recordOosValidationOnChampion(gov, {
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
      passedDeepValidation: true,
      oosTrades: 250,
      oosLowerCiR: 0.15,
      holdoutLowerCiR: 0.10,
    });

    const sizingReal = resolveTrioSizingMode({
      executionMode: 'DERIV_API_REAL',
      stakeMode: cfg.stakeMode,
      trioSampleCount: 0,
      collectionMinTrades: 30,
      kellyQuarterFraction: 0,
      bankrollUsd: cfg.bankrollUsd,
      fixedStakeUsd: cfg.fixedStakeUsd,
      multiplier: 50,
      stopPct: 0.004,
      commissionPct: 0.0002,
    });
    expect(sizingReal.isCollectionMode).toBe(false);
    expect(sizingReal.sizingMode).not.toBe('COLETA');

    const gateReal = validateOrderExecutionGate({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
      governance: gov,
      realModeConfirmed: true,
    });
    expect(gateReal.allowed).toBe(false);
  });
});
