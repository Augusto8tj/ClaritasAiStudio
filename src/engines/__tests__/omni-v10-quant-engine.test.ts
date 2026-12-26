// /src/engines/__tests__/omni-v10-quant-engine.test.ts
// Testes matemáticos determinísticos do motor Apex Omni-Desk v10 (executáveis com `bun test`).

import { describe, expect, it } from 'bun:test';
import {
  computeBayesianKellySnapshot,
  computeHurstExponent,
  computeKalmanSeries,
  computeKaufmanER,
  computeMultiplierPnlUsd,
  computeReturnEntropy,
  createInitialV10ShadowVariants,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  enrichOmniV10Candles,
  evaluatePositionProtection,
  generateFallbackSeedCandles,
  getOmniV10AssetSpec,
  recomputeShadowVariantMetrics,
  runWalkForwardOosValidation,
  selectOptimalMultiplier,
  warmStartShadowVariants,
} from '../omni-v10-quant-engine';
import type { OmniV10ClosedTrade, OmniV10Position } from '@/types/omni-desk-v10';

describe('Apex Omni-Desk v10 Quantitative Engine', () => {
  it('computes 1D Kalman Filter tracking a smooth uptrend with positive velocity', () => {
    const closes = Array.from({ length: 40 }, (_, i) => 100 + i * 0.5);
    const atrs = Array.from({ length: 40 }, () => 0.4);
    const series = computeKalmanSeries(closes, atrs);

    expect(series.length).toBe(40);
    const last = series[series.length - 1];
    expect(last.price).toBeGreaterThan(115);
    expect(last.velocity).toBeGreaterThan(0.2);
  });

  it('distinguishes persistent trend vs anti-persistent oscillation with Hurst & Kaufman ER', () => {
    const trendCloses = Array.from({ length: 90 }, (_, i) => 100 + i * 0.8 + Math.sin(i * 0.2) * 0.15);
    const oscCloses = Array.from({ length: 90 }, (_, i) => 100 + (i % 2 === 0 ? 1.2 : -1.2));

    const erTrend = computeKaufmanER(trendCloses, 14);
    const erOsc = computeKaufmanER(oscCloses, 14);
    expect(erTrend).toBeGreaterThan(0.8);
    expect(erOsc).toBeLessThan(0.2);

    const hTrend = computeHurstExponent(trendCloses);
    const hOsc = computeHurstExponent(oscCloses);
    expect(hTrend).toBeGreaterThan(hOsc);
  });

  it('computes bounded normalized return entropy in [0, 1]', () => {
    const spec = getOmniV10AssetSpec('1HZ25V');
    const raw = generateFallbackSeedCandles(spec, 120);
    const entropy = computeReturnEntropy(raw.map((c) => c.close));
    expect(entropy).toBeGreaterThanOrEqual(0);
    expect(entropy).toBeLessThanOrEqual(1);
  });

  it('selects safe Multiplier below Deriv stop-out threshold', () => {
    const spec = getOmniV10AssetSpec('1HZ100V');
    // Stop distance = 1.2% -> 0.65 / 0.012 = 54.1 -> should pick 40 from [20, 40, 60, 100]
    const mult = selectOptimalMultiplier(spec, 1000, 12, 0);
    expect(mult).toBe(40);
  });

  it('caps Multiplier loss strictly at -stake (stop-out protection)', () => {
    const res = computeMultiplierPnlUsd({
      side: 'MULTUP',
      stakeUsd: 2.0,
      multiplier: 100,
      entryPrice: 1000,
      currentPrice: 980, // -2% * 100 = -200%, capped at -stake
      commissionUsd: 0.05,
    });
    expect(res.stoppedOut).toBe(true);
    expect(res.pnlUsd).toBe(-2.0);
  });

  it('arms Break-Even 1R and ratchets Trailing Stop ATR on favorable price move', () => {
    const basePos: OmniV10Position = {
      id: 'pos-1',
      contractId: null,
      symbol: '1HZ25V',
      side: 'MULTUP',
      mode: 'DERIV_LIVE_PAPER',
      stakeUsd: 2.0,
      multiplier: 40,
      entryPrice: 1000,
      currentPrice: 1000,
      stopLossPrice: 990,
      initialStopLossPrice: 990,
      takeProfitPrice: 1030,
      stopLossUsd: 0.8,
      takeProfitUsd: 2.4,
      commissionUsd: 0.04,
      slippageBps: 1.5,
      openedAt: Date.now(),
      floatingPnlUsd: -0.04,
      rMultiple: 0,
      maxFavorableR: 0,
      maxAdverseR: 0,
      breakEvenArmed: false,
      trailingUpdates: 0,
      regimeAtEntry: 'TREND_PERSISTENT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
      hurstAtEntry: 0.62,
      entropyAtEntry: 0.84,
      kalmanSlopeAtEntry: 0.35,
    };

    // Move +1.1R (+11 pts) -> must arm Break-Even above entry
    const step1 = evaluatePositionProtection({
      position: basePos,
      currentPrice: 1011,
      atr: 6,
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
    });
    expect(step1.updatedPosition.breakEvenArmed).toBe(true);
    expect(step1.updatedPosition.stopLossPrice).toBeGreaterThan(basePos.entryPrice);

    // Move +2.2R (+22 pts) -> must ratchet Trailing Stop ATR further up
    const step2 = evaluatePositionProtection({
      position: step1.updatedPosition,
      currentPrice: 1022,
      atr: 6,
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
    });
    expect(step2.updatedPosition.trailingUpdates).toBeGreaterThanOrEqual(1);
    expect(step2.updatedPosition.stopLossPrice).toBeGreaterThan(step1.updatedPosition.stopLossPrice);
  });

  it('computes conservative Bayesian Quarter-Kelly stake bounded by $1 minimum', () => {
    const trades: OmniV10ClosedTrade[] = Array.from({ length: 12 }, (_, idx) => ({
      id: `t-${idx}`,
      contractId: null,
      symbol: '1HZ25V',
      side: 'MULTUP',
      mode: 'DERIV_LIVE_PAPER',
      stakeUsd: 2,
      multiplier: 40,
      entryPrice: 1000,
      exitPrice: idx % 3 === 0 ? 990 : 1015,
      openedAt: 0,
      closedAt: 1,
      pnlUsd: idx % 3 === 0 ? -0.8 : 1.2,
      commissionUsd: 0.04,
      slippageBps: 1.5,
      rMultiple: idx % 3 === 0 ? -1.0 : 1.5,
      maxFavorableR: 1.5,
      maxAdverseR: -0.5,
      closeReason: idx % 3 === 0 ? 'STOP_LOSS' : 'TAKE_PROFIT',
      regimeAtEntry: 'TREND_PERSISTENT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    }));

    const snap = computeBayesianKellySnapshot(trades, 50, DEFAULT_OMNI_V10_RISK_CONFIG);
    expect(snap.posteriorWinRate).toBeGreaterThan(0.5);
    expect(snap.expectancyR).toBeGreaterThan(0);
    expect(snap.recommendedStakeUsd).toBeGreaterThanOrEqual(1.0);
    expect(snap.recommendedStakeUsd).toBeLessThanOrEqual(snap.maxSafeStakeUsd);
  });

  it('runs Walk-Forward OOS validation cleanly without NaN values', () => {
    const spec = getOmniV10AssetSpec('1HZ25V');
    const raw = generateFallbackSeedCandles(spec, 180);
    const enriched = enrichOmniV10Candles(raw);
    expect(enriched.length).toBe(180);

    const report = runWalkForwardOosValidation({
      rawCandles: raw,
      spec,
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      dataSource: 'FALLBACK_SIM',
    });

    expect(Number.isFinite(report.compositeScore)).toBe(true);
    expect(report.compositeScore).toBeGreaterThanOrEqual(0);
    expect(report.compositeScore).toBeLessThanOrEqual(100);
    expect(['ELITE', 'APROVADO', 'OBSERVAR', 'BLOQUEADO']).toContain(report.verdict);
  });

  it('warm-starts all 3 Shadow Arena variants cleanly with finite metrics', () => {
    const spec = getOmniV10AssetSpec('1HZ25V');
    const raw = generateFallbackSeedCandles(spec, 160);
    const enriched = enrichOmniV10Candles(raw);
    const warmed = warmStartShadowVariants({
      candles: enriched,
      spec,
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
    });

    expect(warmed.length).toBe(3);
    for (const v of warmed) {
      expect(v.symbol).toBe('1HZ25V');
      expect(v.liveTradesCount).toBe(0);
      expect(Number.isFinite(v.netPnlUsd)).toBe(true);
      expect(Number.isFinite(v.maxDrawdownUsd)).toBe(true);
      expect(v.maxDrawdownUsd).toBeGreaterThanOrEqual(0);
    }
  });

  it('computes chronological max drawdown accurately on newest-first trade list', () => {
    const base = createInitialV10ShadowVariants('1HZ25V')[0];
    // Chronological sequence: +5.0 -> -2.0 -> -1.5 -> +4.0
    // Peak=5.0, trough=1.5 => exact chronological Max DD = 3.50
    const mk = (id: string, pnl: number): OmniV10ClosedTrade => ({
      id,
      contractId: null,
      symbol: '1HZ25V',
      side: 'MULTUP',
      mode: 'DERIV_LIVE_PAPER',
      stakeUsd: 2,
      multiplier: 40,
      entryPrice: 1000,
      exitPrice: pnl >= 0 ? 1010 : 990,
      openedAt: 0,
      closedAt: 1,
      pnlUsd: pnl,
      commissionUsd: 0.04,
      slippageBps: 1.5,
      rMultiple: pnl >= 0 ? 1.5 : -1.0,
      maxFavorableR: 1.5,
      maxAdverseR: -1.0,
      closeReason: pnl >= 0 ? 'TAKE_PROFIT' : 'STOP_LOSS',
      regimeAtEntry: 'TREND_PERSISTENT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    });

    // Stored newest-first: [+4.0, -1.5, -2.0, +5.0]
    const updated = recomputeShadowVariantMetrics({
      ...base,
      closedTrades: [mk('4', 4.0), mk('3', -1.5), mk('2', -2.0), mk('1', 5.0)],
    });
    expect(updated.netPnlUsd).toBe(5.5);
    expect(updated.maxDrawdownUsd).toBe(3.5);
  });
});
