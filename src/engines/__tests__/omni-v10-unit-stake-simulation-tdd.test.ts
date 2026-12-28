// /src/engines/__tests__/omni-v10-unit-stake-simulation-tdd.test.ts
// Suite TDD (Red -> Green) para o bug de Kelly=0 no Backtest, Caçador, Validação Profunda e Arena Shadow,
// mais diagnóstico estruturado de bloqueios no backtest (incluindo investigação de 1HZ50V H4).

import { describe, expect, it } from 'vitest';
import {
  createInitialV10ShadowVariants,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  enrichOmniV10Candles,
  evaluateOmniV10Signal,
  evaluateShadowVariantOnClosedBar,
  computeBayesianKellySnapshot,
  computeOmniV10Telemetry,
  resolveOmniV10AssetSpec,
  runUnifiedStrategyReplay,
  runWalkForwardOosValidation,
  warmStartShadowVariants,
} from '../omni-v10-quant-engine';
import type { OmniV10RiskConfig } from '@/types/omni-desk-v10';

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

/**
 * Gera uma tendência forte plantada em H1 (stepSec = 3600) com pullbacks suaves e custo < 10% do stop,
 * para testar paridade exata entre FIXED_STAKE e BAYESIAN_KELLY no backtest, Validação Profunda e Shadow Arena.
 */
function generatePlantedStrongTrendH1(count = 1600, seed = 2026) {
  const rng = mulberry32(seed);
  const out: Array<{ timestamp: number; open: number; high: number; low: number; close: number }> = [];
  let price = 10000;
  for (let i = 0; i < count; i += 1) {
    // Ciclo suave de impulso forte (+0.45%) com micro-respiros a cada 7 velas
    const isPullback = i % 7 === 3;
    const drift = isPullback ? -0.0012 : 0.0042;
    const noise = (rng() - 0.5) * 0.0008;
    const open = price;
    const close = Math.max(100, open * (1 + drift + noise));
    const spreadWick = open * (0.0006 + rng() * 0.0006);
    out.push({
      timestamp: BASE_TS + i * 3600 * 1000,
      open,
      high: Math.max(open, close) + spreadWick * 0.6,
      low: Math.min(open, close) - spreadWick * 0.6,
      close,
    });
    price = close;
  }
  return out;
}

/**
 * Gera série H4 realista para 1HZ50V (volatilidade H4 ~ 2.8% por barra, compatível com V50 1s escalado para 240 min).
 */
function generateRealistic1Hz50vH4(count = 360, seed = 504) {
  const rng = mulberry32(seed);
  const out: Array<{ timestamp: number; open: number; high: number; low: number; close: number }> = [];
  let price = 281450;
  for (let i = 0; i < count; i += 1) {
    const isPullback = i % 6 === 2;
    const drift = isPullback ? -0.012 : 0.028; // ~2.8% por barra H4 -> ATR ~ 2.9% -> stop ~ 3.9%
    const noise = (rng() - 0.5) * 0.008;
    const open = price;
    const close = Math.max(1000, open * (1 + drift + noise));
    const wick = open * (0.005 + rng() * 0.004);
    out.push({
      timestamp: BASE_TS + i * 14400 * 1000,
      open,
      high: Math.max(open, close) + wick,
      low: Math.min(open, close) - wick,
      close,
    });
    price = close;
  }
  return out;
}

describe('TDD — Simulação com stake unitário (Backtest, Validação Profunda e Arena Shadow)', () => {
  it('1. Backtest e Validação Profunda: com tendência plantada, FIXED_STAKE e BAYESIAN_KELLY geram exatamente os mesmos trades e o mesmo E[R]', () => {
    const spec = {
      ...resolveOmniV10AssetSpec('cryBTCUSD'),
      supportedMultipliers: [20, 50, 100],
      defaultMultiplier: 50,
      estimatedCommissionBps: 1.0,
      estimatedSpreadBps: 1.0,
    };
    const raw = generatePlantedStrongTrendH1(2400, 2026);
    const enriched = enrichOmniV10Candles(raw, 14, 20, 1.8, 'H1');

    const cfgFixed: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'FIXED_STAKE',
      fixedStakeUsd: 5.0,
      paperSlippageBps: 1.0,
    };
    const cfgKelly: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'BAYESIAN_KELLY',
      fixedStakeUsd: 5.0,
      paperSlippageBps: 1.0,
    };

    // 1a. Replay unificado
    const replayFixed = runUnifiedStrategyReplay({
      candles: enriched,
      spec,
      config: cfgFixed,
      dataSource: 'DERIV_WS',
      startIndex: 60,
      idPrefix: 'tdd-fixed',
    });
    const replayKelly = runUnifiedStrategyReplay({
      candles: enriched,
      spec,
      config: cfgKelly,
      dataSource: 'DERIV_WS',
      startIndex: 60,
      idPrefix: 'tdd-kelly',
    });

    expect(replayFixed.closedTrades.length).toBeGreaterThan(200);
    expect(replayKelly.closedTrades.length).toBe(replayFixed.closedTrades.length);

    const meanR = (trades: typeof replayFixed.closedTrades) =>
      trades.reduce((sum, t) => sum + t.rMultiple, 0) / Math.max(1, trades.length);

    expect(meanR(replayKelly.closedTrades)).toBeCloseTo(meanR(replayFixed.closedTrades), 6);
    for (let i = 0; i < replayFixed.closedTrades.length; i += 1) {
      expect(replayKelly.closedTrades[i].side).toBe(replayFixed.closedTrades[i].side);
      expect(replayKelly.closedTrades[i].entryPrice).toBeCloseTo(replayFixed.closedTrades[i].entryPrice, 6);
      expect(replayKelly.closedTrades[i].exitPrice).toBeCloseTo(replayFixed.closedTrades[i].exitPrice, 6);
      expect(replayKelly.closedTrades[i].rMultiple).toBeCloseTo(replayFixed.closedTrades[i].rMultiple, 6);
    }

    // 1b. Validação Profunda Walk-Forward OOS + Holdout
    const wfFixed = runWalkForwardOosValidation({
      rawCandles: raw,
      spec,
      config: cfgFixed,
      dataSource: 'DERIV_WS',
      timeframe: 'H1',
      numTestedTrials: 1,
    });
    const wfKelly = runWalkForwardOosValidation({
      rawCandles: raw,
      spec,
      config: cfgKelly,
      dataSource: 'DERIV_WS',
      timeframe: 'H1',
      numTestedTrials: 1,
    });

    expect(wfFixed.oosTrades).toBeGreaterThanOrEqual(200);
    expect(wfFixed.passedDeepValidation).toBe(true);
    expect(wfKelly.oosTrades).toBe(wfFixed.oosTrades);
    expect(wfKelly.holdoutTrades).toBe(wfFixed.holdoutTrades);
    expect(wfKelly.oosExpectancyR).toBeCloseTo(wfFixed.oosExpectancyR, 6);
    expect(wfKelly.passedDeepValidation).toBe(wfFixed.passedDeepValidation);
    expect(wfKelly.hunterStatus).toBe('APROVADO');
  });

  it('2. Arena Shadow (pré-aquecimento e avaliação ao vivo): FIXED_STAKE e BAYESIAN_KELLY geram os mesmos trades e E[R]', () => {
    const spec = {
      ...resolveOmniV10AssetSpec('cryBTCUSD'),
      supportedMultipliers: [20, 50, 100],
      defaultMultiplier: 50,
      estimatedCommissionBps: 1.0,
      estimatedSpreadBps: 1.0,
    };
    const raw = generatePlantedStrongTrendH1(260, 777);
    const enriched = enrichOmniV10Candles(raw, 14, 20, 1.8, 'H1');

    const cfgFixed: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'FIXED_STAKE',
      fixedStakeUsd: 5.0,
      paperSlippageBps: 1.0,
    };
    const cfgKelly: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'BAYESIAN_KELLY',
      fixedStakeUsd: 5.0,
      paperSlippageBps: 1.0,
    };

    const warmFixed = warmStartShadowVariants({
      candles: enriched,
      spec,
      config: cfgFixed,
      dataSource: 'DERIV_WS',
      timeframe: 'H1',
    });
    const warmKelly = warmStartShadowVariants({
      candles: enriched,
      spec,
      config: cfgKelly,
      dataSource: 'DERIV_WS',
      timeframe: 'H1',
    });

    const totalFixed = warmFixed.reduce((sum, v) => sum + v.closedTrades.length, 0);
    expect(totalFixed).toBeGreaterThan(0);

    for (let i = 0; i < warmFixed.length; i += 1) {
      expect(warmKelly[i].closedTrades.length).toBe(warmFixed[i].closedTrades.length);
      expect(warmKelly[i].expectancyR).toBeCloseTo(warmFixed[i].expectancyR, 6);
    }

    // 2b. Avaliação ao vivo na barra fechada (Arena Shadow live):
    // Mesmo com 0 trades fechados no histórico, BAYESIAN_KELLY deve abrir a mesma posição que FIXED_STAKE.
    const emptyVariants = createInitialV10ShadowVariants();
    let openedLiveCount = 0;
    for (let barIdx = 60; barIdx < 160 && openedLiveCount === 0; barIdx += 1) {
      const slice = enriched.slice(0, barIdx + 1);
      const last = slice[slice.length - 1];
      const halfSpread = last.close * (spec.estimatedSpreadBps / 20000);
      for (const variant of emptyVariants) {
        const nextFixed = evaluateShadowVariantOnClosedBar({
          variant,
          closedBars: slice,
          recentTicks: [],
          spec,
          config: cfgFixed,
          currentBid: last.close - halfSpread,
          currentAsk: last.close + halfSpread,
          bucketTs: last.timestamp,
          timeframe: 'H1',
          openedAt: last.timestamp,
        });
        const nextKelly = evaluateShadowVariantOnClosedBar({
          variant,
          closedBars: slice,
          recentTicks: [],
          spec,
          config: cfgKelly,
          currentBid: last.close - halfSpread,
          currentAsk: last.close + halfSpread,
          bucketTs: last.timestamp,
          timeframe: 'H1',
          openedAt: last.timestamp,
        });
        if (nextFixed.openPosition || nextKelly.openPosition) {
          expect(nextFixed.openPosition).not.toBeNull();
          expect(nextKelly.openPosition).not.toBeNull();
          expect(nextKelly.openPosition!.side).toBe(nextFixed.openPosition!.side);
          expect(nextKelly.openPosition!.entryPrice).toBeCloseTo(nextFixed.openPosition!.entryPrice, 6);
          expect(nextKelly.openPosition!.stopLossPrice).toBeCloseTo(nextFixed.openPosition!.stopLossPrice, 6);
          expect(nextKelly.openPosition!.multiplier).toBe(nextFixed.openPosition!.multiplier);
          expect(nextKelly.openPosition!.plannedRiskUsd).toBeCloseTo(nextFixed.openPosition!.plannedRiskUsd, 6);
          openedLiveCount += 1;
        }
      }
    }
    expect(openedLiveCount).toBeGreaterThan(0);
  });

  it('3. Motor ao vivo (Real): Kelly continua bloqueando ordens quando f* <= 0 (Kelly dimensiona Paper/Demo/Real)', () => {
    const spec = {
      ...resolveOmniV10AssetSpec('cryBTCUSD'),
      supportedMultipliers: [20, 50, 100],
      defaultMultiplier: 50,
      estimatedCommissionBps: 1.0,
      estimatedSpreadBps: 1.0,
    };
    const raw = generatePlantedStrongTrendH1(120, 99);
    const enriched = enrichOmniV10Candles(raw, 14, 20, 1.8, 'H1');
    const last = enriched[enriched.length - 1];
    const cfgKelly: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'BAYESIAN_KELLY',
      paperSlippageBps: 1.0,
    };
    const tel = computeOmniV10Telemetry(enriched, [], spec, cfgKelly);
    const emptyKelly = computeBayesianKellySnapshot([], cfgKelly.bankrollUsd, cfgKelly);
    const halfSpread = last.close * (spec.estimatedSpreadBps / 20000);

    const decReal = evaluateOmniV10Signal({
      candles: enriched,
      telemetry: tel,
      spec,
      config: cfgKelly,
      kelly: emptyKelly,
      currentBid: last.close - halfSpread,
      currentAsk: last.close + halfSpread,
      executionMode: 'DERIV_API_REAL',
      trioSampleCount: 0,
      timeframe: 'H1',
    });

    expect(decReal.action).toBe('HOLD');
    expect(decReal.blockedBy?.toLowerCase()).toContain('kelly');
  });

  it('4. Diagnóstico de bloqueios no backtest e causa de 0 trades em 1HZ50V H4 (STOP_CLAMP: nenhum multiplicador >= 80 suporta stop H4 ~3.9%)', () => {
    const specV50 = resolveOmniV10AssetSpec('1HZ50V');
    const rawH4 = generateRealistic1Hz50vH4(360, 504);
    const enrichedH4 = enrichOmniV10Candles(rawH4, 14, 20, 1.8, 'H4');
    const cfgKelly: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'BAYESIAN_KELLY',
      paperSlippageBps: 1.5,
    };

    const replayH4 = runUnifiedStrategyReplay({
      candles: enrichedH4,
      spec: specV50,
      config: cfgKelly,
      dataSource: 'DERIV_WS',
      startIndex: 40,
      idPrefix: 'v50-h4-diag',
    });

    // Em 1HZ50V H4, o menor multiplicador da Deriv é x80 (stop máximo coerente = 0.95/80 = 1.19%).
    // Como o ATR H4 é ~2.9% (stop ~3.9%), 100% dos sinais válidos são bloqueados por STOP_CLAMP (não por Kelly nem custo!).
    expect(replayH4.closedTrades.length).toBe(0);
    expect(replayH4.blockDiagnostics).toBeDefined();
    expect(replayH4.blockDiagnostics.totalEvaluatedBars).toBeGreaterThan(200);
    expect(replayH4.blockDiagnostics.totalBlockedBars).toBeGreaterThan(0);
    expect(replayH4.blockDiagnostics.byCategory.KELLY).toBe(0);
    expect(replayH4.blockDiagnostics.byCategory.STOP_CLAMP).toBeGreaterThan(0);
    expect(replayH4.blockDiagnostics.topReasons.length).toBeGreaterThan(0);

    // O mesmo diagnóstico deve aparecer consolidado na Validação Profunda / Caçador
    const wfH4 = runWalkForwardOosValidation({
      rawCandles: rawH4,
      spec: specV50,
      config: cfgKelly,
      dataSource: 'DERIV_WS',
      timeframe: 'H4',
      numTestedTrials: 1,
    });
    expect(wfH4.oosTrades).toBe(0);
    expect(wfH4.backtestBlocks).toBeDefined();
    expect(wfH4.backtestBlocks!.byCategory.STOP_CLAMP).toBeGreaterThan(0);
    expect(wfH4.backtestBlocks!.byCategory.KELLY).toBe(0);
  });
});
