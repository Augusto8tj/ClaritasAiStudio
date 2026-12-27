// /src/engines/__tests__/omni-v10-phase1-3-rigor.test.ts
// Testes obrigatórios das Fases 1, 2 e 3 do memorando de auditoria:
// - 1.1 Hurst Anis-Lloyd exato com log-gamma: média em ruído puro 0.50 ± 0.02
// - 1.2 R líquido (com comissão) + vitória estritamente pnl > 0
// - 1.3 Filtro de custo: bloquear se cost_R > 0.10
// - 1.4 Kelly converte fração de risco em stake e NÃO opera quando f <= 0 ou stake < $1
// - 1.5 Paridade exata backtest === replay barra-a-barra em vela fechada
// - 1.6 Bootstrap por blocos, correção de múltiplos testes, holdout e PF sem perdas honesto
// - Fase 2: Governança Adaptativa (Campeão x Desafiante, CUSUM auto-rebaixamento, versionamento/reversão, Gate Demo->Real 1200 trades)
// - Fase 3: Teste do Acaso (passeio aleatório com custos <= 5% aprovação e nunca Real) + Teste de Sinal Plantado

import { describe, expect, it } from 'bun:test';
import {
  computeBayesianKellySnapshot,
  computeCircularBlockBootstrapLowerCi,
  computeHurstExponent,
  computeKellyStakeFromRiskFraction,
  computeNetRMultiple,
  createSeededRng,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  enrichOmniV10Candles,
  evaluateOmniV10Signal,
  formatProfitFactorLabel,
  getHurstNoiseBand,
  resolveOmniV10AssetSpec,
  runUnifiedStrategyReplay,
  runWalkForwardOosValidation,
  stepUnifiedPositionOnBar,
  openUnifiedSimulatedPosition,
  computeOmniV10Telemetry,
} from '../omni-v10-quant-engine';
import {
  createInitialAdaptiveGovernanceState,
  evaluateChampionCusumDrift,
  evaluateChampionPromotion,
  evaluateRealModeGate,
  registerParamVersion,
  rollbackToParamVersion,
} from '../omni-v10-governance';
import type { OmniV10ClosedTrade, OmniV10Position } from '@/types/omni-desk-v10';

/** Gera passeio aleatório gaussiano puro (martingale sem drift nem autocorrelação) com custos realistas. */
function generatePureRandomWalkCandles(seed: number, count: number, startPrice = 1000, barVol = 0.0012) {
  const rng = createSeededRng(seed);
  const out: Array<{ timestamp: number; open: number; high: number; low: number; close: number; tickVolume: number }> = [];
  let price = startPrice;
  const baseTs = Date.UTC(2026, 0, 1, 0, 0, 0);

  for (let i = 0; i < count; i += 1) {
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const open = price;
    const close = Math.max(1, open * Math.exp(z * barVol));
    // Micro-pavios simétricos realistas (sem viés direcional)
    const w1 = Math.abs(Math.sqrt(-2 * Math.log(Math.max(1e-9, rng()))) * Math.cos(2 * Math.PI * rng())) * barVol * 0.35;
    const w2 = Math.abs(Math.sqrt(-2 * Math.log(Math.max(1e-9, rng()))) * Math.cos(2 * Math.PI * rng())) * barVol * 0.35;
    const high = Math.max(open, close) * (1 + w1);
    const low = Math.min(open, close) * (1 - w2);
    out.push({
      timestamp: baseTs + i * 60_000,
      open,
      high,
      low,
      close,
      tickVolume: 20,
    });
    price = close;
  }
  return out;
}

describe('Fase 1, 2 e 3 — Rigor Matemático, Governança Adaptativa e Testes de Placebo', () => {
  it('1.1 & Fase 3: Hurst Anis-Lloyd exato (log-gamma) tem média 0.50 ± 0.02 em ruído branco puro', () => {
    const trials = 160;
    let sumH = 0;
    for (let t = 0; t < trials; t += 1) {
      const candles = generatePureRandomWalkCandles(7000 + t * 13, 256, 1000, 0.0015);
      const h = computeHurstExponent(candles.map((c) => c.close));
      sumH += h;
    }
    const meanH = sumH / trials;
    expect(meanH).toBeGreaterThanOrEqual(0.48);
    expect(meanH).toBeLessThanOrEqual(0.52);

    const band120 = getHurstNoiseBand(120);
    const band256 = getHurstNoiseBand(256);
    expect(band120.upper - band120.lower).toBeGreaterThan(band256.upper - band256.lower);
  });

  it('1.2: R líquido inclui comissão no denominador e vitória exige estritamente pnlUsd > 0', () => {
    const netRWin = computeNetRMultiple({ pnlUsd: 1.5, plannedRiskUsd: 1.25 });
    expect(netRWin).toBeCloseTo(1.2, 2);

    const netRLoss = computeNetRMultiple({ pnlUsd: -1.25, plannedRiskUsd: 1.25 });
    expect(netRLoss).toBeCloseTo(-1.0, 2);

    // Zero PnL NÃO é vitória!
    const zeroTrade: OmniV10ClosedTrade = {
      id: 'z1',
      contractId: null,
      symbol: '1HZ25V',
      side: 'MULTUP',
      mode: 'DERIV_LIVE_PAPER',
      dataSource: 'DERIV_WS',
      stakeUsd: 5,
      multiplier: 40,
      entryPrice: 1000,
      exitPrice: 1000,
      openedAt: 0,
      closedAt: 1,
      pnlUsd: 0,
      plannedRiskUsd: 1.5,
      commissionUsd: 0.05,
      slippageBps: 1.5,
      rMultiple: 0,
      maxFavorableR: 0,
      maxAdverseR: 0,
      closeReason: 'BREAK_EVEN',
      regimeAtEntry: 'TREND_PERSISTENT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    };
    const kelly = computeBayesianKellySnapshot([zeroTrade], 100, DEFAULT_OMNI_V10_RISK_CONFIG);
    // 0 vitórias reais -> sampleSize de vitórias/perdas = 0 (prior neutro 0.50)
    expect(kelly.posteriorWinRate).toBeCloseTo(0.5, 4);
  });

  it('1.3: Bloqueia qualquer entrada quando cost_R = (comissão + spread + slippage) / stop > 0.10', () => {
    const spec = {
      ...resolveOmniV10AssetSpec('1HZ25V'),
      multipliers: [40, 80, 160],
      defaultMultiplier: 40,
      estimatedCommissionBps: 35, // Comissão propositalmente alta -> cost_R > 0.10 mesmo com spread normal
      estimatedSpreadBps: 1.0,
    };
    const now = Date.UTC(2026, 0, 1, 12, 0, 0);
    // Tendência altista limpa com ATR amplo (spread/ATR < 0.05) para isolar especificamente o filtro cost_R > 0.10
    const raw = Array.from({ length: 120 }, (_, i) => {
      const base = 10000 * Math.pow(1.0045, i);
      return {
        timestamp: now - (120 - i) * 60_000,
        open: base * 0.999,
        high: base * 1.0035,
        low: base * 0.998,
        close: base * 1.003,
      };
    });
    const enriched = enrichOmniV10Candles(raw);
    const tel = computeOmniV10Telemetry(enriched, [], spec, DEFAULT_OMNI_V10_RISK_CONFIG);
    const kelly = computeBayesianKellySnapshot([], 200, DEFAULT_OMNI_V10_RISK_CONFIG);
    const last = enriched[enriched.length - 1];

    const dec = evaluateOmniV10Signal({
      candles: enriched,
      telemetry: tel,
      spec,
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      kelly,
      currentBid: last.close * (1 - 0.00005),
      currentAsk: last.close * (1 + 0.00005),
    });

    expect(dec.action).toBe('HOLD');
    expect(dec.costToStopRatio).toBeGreaterThan(0.1);
    expect(dec.blockedBy?.toLowerCase()).toContain('custo');
  });

  it('1.4: Kelly converte fração de risco em stake por perda_frac e recusa operar quando f <= 0 ou stake < $1', () => {
    // Caso positivo: f = 0.02, banca = $500 -> risco $10; mult=40, stopPct=0.005, commPct=0.0005 -> lossFrac = 0.22 -> stake = $45.45
    const okStake = computeKellyStakeFromRiskFraction({
      riskFraction: 0.02,
      bankrollUsd: 500,
      multiplier: 40,
      stopPct: 0.005,
      commissionPct: 0.0005,
    });
    expect(okStake.shouldSkip).toBe(false);
    expect(okStake.stakeUsd).toBeCloseTo(45.45, 1);

    // Caso f <= 0: NÃO pode aplicar piso de $1 — deve recusar operar!
    const zeroKelly = computeKellyStakeFromRiskFraction({
      riskFraction: 0,
      bankrollUsd: 500,
      multiplier: 40,
      stopPct: 0.005,
      commissionPct: 0.0005,
    });
    expect(zeroKelly.shouldSkip).toBe(true);
    expect(zeroKelly.stakeUsd).toBe(0);

    // Caso stake calculado < $1.00 (banca pequena): deve recusar operar!
    const tooSmall = computeKellyStakeFromRiskFraction({
      riskFraction: 0.002,
      bankrollUsd: 50,
      multiplier: 40,
      stopPct: 0.005,
      commissionPct: 0.0005,
    });
    expect(tooSmall.shouldSkip).toBe(true);
    expect(tooSmall.stakeUsd).toBe(0);
  });

  it('1.5 & Fase 3: Paridade exata — os mesmos dados geram exatamente os mesmos trades no backtest unificado e no replay barra-a-barra', () => {
    const spec = resolveOmniV10AssetSpec('1HZ25V');
    // Série longa com tendência suave e oscilações realistas
    const raw = generatePureRandomWalkCandles(4242, 320, 10000, 0.0014);
    const enriched = enrichOmniV10Candles(raw);

    // Execução A: motor unificado em lote
    const batch = runUnifiedStrategyReplay({
      candles: enriched,
      spec,
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      dataSource: 'DERIV_WS',
      startIndex: 60,
    });

    // Execução B: replay incremental vela-a-vela (fechamento de barra idêntico ao ao-vivo)
    const closedReplay: OmniV10ClosedTrade[] = [];
    let openPos: OmniV10Position | null = null;
    let lastEntryBarTs = 0;

    for (let i = 60; i < enriched.length; i += 1) {
      const bar = enriched[i];
      if (openPos) {
        const stepped = stepUnifiedPositionOnBar({
          position: openPos,
          bar,
          config: DEFAULT_OMNI_V10_RISK_CONFIG,
        });
        if (stepped.closedTrade) {
          closedReplay.push(stepped.closedTrade);
          openPos = null;
        } else {
          openPos = stepped.updatedPosition;
        }
        continue;
      }

      if (lastEntryBarTs === bar.timestamp) continue;
      const slice = enriched.slice(Math.max(0, i - 120), i + 1);
      const tel = computeOmniV10Telemetry(slice, [], spec, DEFAULT_OMNI_V10_RISK_CONFIG);
      if (tel.recommendedStrategy === 'WAIT' || tel.spreadBlocked) continue;
      const halfSpread = bar.close * (spec.estimatedSpreadBps / 20000);
      const kelly = computeBayesianKellySnapshot(closedReplay, DEFAULT_OMNI_V10_RISK_CONFIG.bankrollUsd, DEFAULT_OMNI_V10_RISK_CONFIG);
      const dec = evaluateOmniV10Signal({
        candles: slice,
        telemetry: tel,
        spec,
        config: DEFAULT_OMNI_V10_RISK_CONFIG,
        kelly,
        currentBid: bar.close - halfSpread,
        currentAsk: bar.close + halfSpread,
      });
      if (dec.action !== 'HOLD') {
        lastEntryBarTs = bar.timestamp;
        openPos = openUnifiedSimulatedPosition({
          id: `replay-${bar.timestamp}`,
          decision: dec,
          spec,
          config: DEFAULT_OMNI_V10_RISK_CONFIG,
          openedAt: bar.timestamp,
          dataSource: 'DERIV_WS',
          telemetry: tel,
        });
      }
    }

    expect(closedReplay.length).toBe(batch.closedTrades.length);
    for (let k = 0; k < closedReplay.length; k += 1) {
      expect(closedReplay[k].side).toBe(batch.closedTrades[k].side);
      expect(closedReplay[k].entryPrice).toBeCloseTo(batch.closedTrades[k].entryPrice, 6);
      expect(closedReplay[k].exitPrice).toBeCloseTo(batch.closedTrades[k].exitPrice, 6);
      expect(closedReplay[k].rMultiple).toBeCloseTo(batch.closedTrades[k].rMultiple, 4);
      expect(closedReplay[k].pnlUsd).toBeCloseTo(batch.closedTrades[k].pnlUsd, 4);
      expect(closedReplay[k].closeReason).toBe(batch.closedTrades[k].closeReason);
    }
  });

  it('1.6: PF sem perdas nunca exibe 3.50 — exibe "sem perdas (amostra n)" e bootstrap por blocos preserva autocorrelação', () => {
    expect(formatProfitFactorLabel(null, 5, 12.4)).toBe('sem perdas (n=5)');
    expect(formatProfitFactorLabel(1.42, 20, 10)).toBe('1.42');

    const series = Array.from({ length: 60 }, (_, i) => (i % 2 === 0 ? 1.2 : -0.6));
    const lo = computeCircularBlockBootstrapLowerCi(series, 5, 300, 0.05, 123);
    expect(Number.isFinite(lo)).toBe(true);
    expect(lo).toBeGreaterThan(0);
  });

  it('Fase 2: Campeão x Desafiante promove só com amostra + CI > 0, CUSUM rebaixa em degradação, versionamento reverte e Gate Demo→Real exige 1200 trades', () => {
    const gov0 = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    expect(gov0.realModeEligible).toBe(false);
    expect(gov0.demoTradesRequired).toBe(1200);

    // Promoção rejeitada com amostra insuficiente
    const tooFew = evaluateChampionPromotion({
      championNetR: [0.1, -0.5, 0.2],
      challengerNetR: [1.0, 1.0, 1.0],
      minSampleSize: 30,
    });
    expect(tooFew.shouldPromote).toBe(false);

    // Promoção aprovada quando desafiante supera claramente com amostra >= 30 e CI inferior > 0
    const strongPromo = evaluateChampionPromotion({
      championNetR: Array.from({ length: 35 }, () => -0.15),
      challengerNetR: Array.from({ length: 35 }, (_, i) => (i % 4 === 0 ? -0.4 : 0.9)),
      minSampleSize: 30,
    });
    expect(strongPromo.shouldPromote).toBe(true);
    expect(strongPromo.diffLowerCiR).toBeGreaterThan(0);

    // CUSUM detecta deterioração contínua do campeão e rebaixa para "não operar"
    const degraded = evaluateChampionCusumDrift(
      Array.from({ length: 24 }, () => -0.55),
      { referenceExpectancyR: 0.05, slackK: 0.15, thresholdH: 4.5 }
    );
    expect(degraded.shouldDemote).toBe(true);

    // Versionamento e rollback
    const gov1 = registerParamVersion(gov0, {
      label: 'V2 Teste',
      source: 'MANUAL_EDIT',
      params: { ...gov0.versions[0].params, atrStopMult: 1.8 },
    });
    expect(gov1.versions.length).toBe(2);
    const govRolled = rollbackToParamVersion(gov1, gov0.versions[0].versionId);
    expect(govRolled.championVersionId).toBe(gov0.versions[0].versionId);

    // Gate Demo -> Real bloqueia sem OOS validado e sem 1200 trades Demo
    const gateBlocked = evaluateRealModeGate(gov0.versions[0], 1200);
    expect(gateBlocked.eligible).toBe(false);
    expect(gateBlocked.reason).toContain('1200');

    // Gate libera somente se a MESMA versão passou em OOS + Holdout (mesmo ativo + estratégia) E >= 1200 trades Demo com CI > 0
    const validatedVersion = {
      ...gov0.versions[0],
      oosValidated: true,
      oosSymbol: '1HZ25V',
      oosStrategy: 'TREND_KALMAN_BREAKOUT' as const,
      oosTrades: 240,
      oosLowerCiR: 0.08,
      holdoutLowerCiR: 0.05,
      demoTradesCount: 1200,
      demoNetRSeries: Array.from({ length: 1200 }, (_, i) => (i % 3 === 0 ? -0.8 : 0.7)),
      demoLowerCiR: 0.11,
    };
    const gatePassed = evaluateRealModeGate(validatedVersion, 1200, {
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
    });
    expect(gatePassed.eligible).toBe(true);
  });

  it('Fase 3 — Teste do Acaso (Placebo): em passeio aleatório puro com custos, aprova no máximo 5% das execuções e nunca libera Real', () => {
    const spec = resolveOmniV10AssetSpec('1HZ50V');
    const runs = 20;
    let approvedCount = 0;

    for (let r = 0; r < runs; r += 1) {
      const rw = generatePureRandomWalkCandles(90000 + r * 97, 900, 10000, 0.0014);
      const report = runWalkForwardOosValidation({
        rawCandles: rw,
        spec,
        config: DEFAULT_OMNI_V10_RISK_CONFIG,
        dataSource: 'DERIV_WS',
        numTestedTrials: 16,
      });
      if (report.verdict === 'ELITE' || report.verdict === 'APROVADO' || report.passedDeepValidation) {
        approvedCount += 1;
      }
    }

    expect(approvedCount / runs).toBeLessThanOrEqual(0.05);
  });

  it('Fase 3 — Teste de Sinal Plantado: com tendência conhecida injetada, o motor detecta e opera na direção correta', () => {
    const spec = {
      ...resolveOmniV10AssetSpec('1HZ100V'),
      multipliers: [20, 40, 80],
      defaultMultiplier: 40,
      estimatedCommissionBps: 1.0,
      estimatedSpreadBps: 1.0,
    };
    const rng = createSeededRng(314159);
    const baseTs = Date.UTC(2026, 5, 1, 0, 0, 0);
    // Tendência altista persistente claramente plantada com volatilidade operável (cost_R <= 0.10)
    const raw: Array<{ timestamp: number; open: number; high: number; low: number; close: number; tickVolume: number }> = [];
    let price = 10000;
    for (let i = 0; i < 160; i += 1) {
      const open = price;
      const noise = (rng() - 0.5) * 0.0012;
      const close = open * (1 + 0.0042 + noise);
      const high = Math.max(open, close) * 1.0012;
      const low = Math.min(open, close) * 0.9988;
      raw.push({
        timestamp: baseTs + i * 60_000,
        open,
        high,
        low,
        close,
        tickVolume: 25,
      });
      price = close;
    }

    const enriched = enrichOmniV10Candles(raw);
    const replay = runUnifiedStrategyReplay({
      candles: enriched,
      spec,
      config: {
        ...DEFAULT_OMNI_V10_RISK_CONFIG,
        fixedStakeUsd: 10,
        paperSlippageBps: 1.0,
      },
      dataSource: 'DERIV_WS',
      startIndex: 45,
    });

    const longTrades = replay.closedTrades.filter((t) => t.side === 'MULTUP');
    expect(longTrades.length).toBeGreaterThanOrEqual(2);
    const avgNetR =
      replay.closedTrades.reduce((s, t) => s + t.rMultiple, 0) / Math.max(1, replay.closedTrades.length);
    expect(avgNetR).toBeGreaterThan(0);
  });
});
