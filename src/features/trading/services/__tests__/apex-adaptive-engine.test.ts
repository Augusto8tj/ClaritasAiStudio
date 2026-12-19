import { describe, expect, it } from 'vitest';
import type { CandleData, TickData } from '@/lib/types';
import {
  analyzeMicrostructure,
  computePathExcursionsBps,
  computeReturnCorrelation,
  createEmptyApexSessionStats,
  DEFAULT_APEX_HFT_CONFIG,
  evaluateApexSignal,
  runApexTickBacktest,
  type ApexEntryFingerprint,
} from '@/features/trading/services/apex-hft-engine';
import {
  ADAPTIVE_OFFSET_BOUNDS,
  applyAutopsyToProfile,
  applyHolmBonferroni,
  clampAdaptiveOffsets,
  computeEmpiricalPriorByStrategy,
  computeOneSidedBinomialPValue,
  createEmptyAssetLearningProfile,
  evaluateProfileDrift,
  getEffectiveThresholds,
  runAdaptiveTickWalkForwardStudy,
  runAdaptiveWalkForwardStudy,
  runTradeAutopsy,
} from '@/features/trading/services/apex-adaptive-engine';

function makeFingerprint(overrides?: Partial<ApexEntryFingerprint>): ApexEntryFingerprint {
  return {
    vr2: 1.15,
    vr4: 1.24,
    vr8: 1.32,
    lag1Autocorr: 0.14,
    ofiScore: 0.68,
    zStretch: 1.35,
    volRatio: 1.05,
    signEntropy: 0.85,
    regime: 'TREND_PERSISTENT',
    strategy: 'IMPULSE_CONTINUATION',
    direction: 'CALL',
    evAtEntry: 0.04,
    durationTicks: 5,
    ...overrides,
  };
}

function buildDeterministicCandles(count: number): CandleData[] {
  const candles: CandleData[] = [];
  let price = 1000;
  let prevStep = 0.2;
  for (let i = 0; i < count; i++) {
    const phase = Math.floor(i / 140) % 2;
    const wave = Math.sin(i * 0.23) * 0.65;
    const step =
      phase === 0
        ? 0.55 * prevStep + 0.55 * wave + (i % 7 === 0 ? 0.35 : -0.1)
        : -0.45 * prevStep + 0.4 * Math.sin(i * 0.9);
    prevStep = step;
    const open = price;
    price = Math.max(100, price + step);
    candles.push({
      epoch: 1700000000 + i * 60,
      open,
      high: Math.max(open, price) + 0.2,
      low: Math.min(open, price) - 0.2,
      close: Number(price.toFixed(4)),
    });
  }
  return candles;
}

function buildDeterministicTicks(count: number): TickData[] {
  return buildDeterministicCandles(count).map((c, idx) => ({
    epoch: 1700000000 + idx,
    price: c.close,
  }));
}

describe('apex-adaptive-engine & upgrades', () => {
  it('classifies strong trend win correctly', () => {
    const autopsy = runTradeAutopsy({
      id: 't1',
      timestamp: '2026-12-19T12:00:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 101,
      pnl: 1.8,
      outcome: 'WON',
      fingerprint: makeFingerprint({ ofiScore: 0.72, vr4: 1.25 }),
    });

    expect(autopsy.primaryCauseId).toBe('STRONG_OFI_CONVICTION');
    expect(autopsy.outcome).toBe('WON');
    expect(autopsy.lesson.length).toBeGreaterThan(10);
  });

  it('classifies loss drivers deterministically including secondary causes and MFE/MAE', () => {
    const volAndLate = runTradeAutopsy({
      id: 'l1',
      timestamp: '2026-12-19T12:01:00.000Z',
      source: 'LIVE',
      symbol: 'R_100',
      entryPrice: 100,
      exitPrice: 99,
      pnl: -2,
      outcome: 'LOST',
      fingerprint: makeFingerprint({ volRatio: 1.82, zStretch: 2.25 }),
    });
    expect(volAndLate.primaryCauseId).toBe('VOL_EXPANSION');
    expect(volAndLate.secondaryCauseLabels?.some((s) => s.includes('Tardia'))).toBe(true);
    expect(volAndLate.suggestedDelta.volRatioMaxOffset).toBeLessThan(0);
    expect(volAndLate.suggestedDelta.zTrendMaxOffset).toBeLessThan(0);

    const lateExpired = runTradeAutopsy({
      id: 'l_mfe',
      timestamp: '2026-12-19T12:02:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 99.8,
      pnl: -2,
      outcome: 'LOST',
      mfeBps: 12,
      maeBps: 10,
      fingerprint: makeFingerprint({ ofiScore: 0.65, zStretch: 1.2, volRatio: 1.0, vr4: 1.25 }),
    });
    expect(lateExpired.primaryCauseId).toBe('EXPIRED_TOO_LATE');

    const adverseStart = runTradeAutopsy({
      id: 'l_mae',
      timestamp: '2026-12-19T12:03:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 99.5,
      pnl: -2,
      outcome: 'LOST',
      mfeBps: 0.2,
      maeBps: 9.5,
      fingerprint: makeFingerprint({ ofiScore: 0.65, zStretch: 1.2, volRatio: 1.0, vr4: 1.25 }),
    });
    expect(adverseStart.primaryCauseId).toBe('ADVERSE_FROM_START');
  });

  it('classifies tie/draw without mutating adaptive offsets', () => {
    const drawAutopsy = runTradeAutopsy({
      id: 'd1',
      timestamp: '2026-12-19T12:05:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 100,
      pnl: 0,
      outcome: 'DRAW',
      fingerprint: makeFingerprint(),
    });
    expect(drawAutopsy.primaryCauseId).toBe('TIE_SCRATCH');
    expect(Object.keys(drawAutopsy.suggestedDelta).length).toBe(0);
  });

  it('strictly clamps adaptive offsets within anti-overfitting bounds', () => {
    const clamped = clampAdaptiveOffsets({
      ofiMinOffset: 5,
      zTrendMinOffset: -9,
      zTrendMaxOffset: -10,
      zRevertMinOffset: 10,
      volRatioMaxOffset: -10,
      vrEdgeMinOffset: 3,
    });

    expect(clamped.ofiMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.ofiMinOffset.max);
    expect(clamped.zTrendMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.zTrendMinOffset.min);
    expect(clamped.zTrendMaxOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.zTrendMaxOffset.min);
    expect(clamped.zRevertMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.zRevertMinOffset.max);
    expect(clamped.volRatioMaxOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.volRatioMaxOffset.min);
    expect(clamped.vrEdgeMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.vrEdgeMinOffset.max);
  });

  it('computes Holm-Bonferroni correction and binomial one-sided p-values accurately', () => {
    const pStrong = computeOneSidedBinomialPValue(68, 100, 0.52);
    const pWeak = computeOneSidedBinomialPValue(50, 100, 0.52);
    expect(pStrong).toBeLessThan(0.01);
    expect(pWeak).toBeGreaterThan(0.5);

    const adj = applyHolmBonferroni([0.01, 0.04, 0.2]);
    expect(adj[0]).toBeCloseTo(0.03, 2);
    expect(adj[1]).toBeCloseTo(0.08, 2);
    expect(adj[2]).toBeCloseTo(0.2, 2);
  });

  it('detects concept drift and auto-demotes an OOS_VALIDATED profile under persistent live losses', () => {
    let profile = createEmptyAssetLearningProfile('1HZ10V');
    profile.status = 'OOS_VALIDATED';
    profile.offsets.ofiMinOffset = 0.05;

    for (let i = 0; i < 14; i++) {
      const autopsy = runTradeAutopsy({
        id: `dr_${i}`,
        timestamp: `2026-12-19T12:${String(i).padStart(2, '0')}:00.000Z`,
        source: 'LIVE',
        symbol: '1HZ10V',
        entryPrice: 100,
        exitPrice: 99,
        pnl: -2,
        outcome: 'LOST',
        fingerprint: makeFingerprint(),
      });
      profile = applyAutopsyToProfile(profile, autopsy, 0.8, 0.526);
    }

    const drift = evaluateProfileDrift(profile, 0.526);
    expect(drift.status).toBe('DRIFT_DEMOTED');
    expect(profile.status).toBe('DRIFT_PAUSED');
    expect(profile.offsets.ofiMinOffset).toBe(0);
  });

  it('computes return correlation and MFE/MAE excursions accurately', () => {
    const base = buildDeterministicTicks(60);
    const identical = base.map((pt) => ({ ...pt }));
    const inverted = base.map((pt, i) => ({
      epoch: pt.epoch,
      price: i === 0 ? 1000 : 1000 * (1000 / pt.price),
    }));

    expect(computeReturnCorrelation(base, identical, 60)).toBeGreaterThan(0.99);
    expect(computeReturnCorrelation(base, inverted, 60)).toBeLessThan(-0.98);

    const callExc = computePathExcursionsBps(100, 'CALL', [100.5, 99.8, 100.2]);
    expect(callExc.mfeBps).toBeCloseTo(50, 1);
    expect(callExc.maeBps).toBeCloseTo(20, 1);

    const putExc = computePathExcursionsBps(100, 'PUT', [99.4, 100.3, 99.9]);
    expect(putExc.mfeBps).toBeCloseTo(60, 1);
    expect(putExc.maeBps).toBeCloseTo(30, 1);
  });

  it('respects per-strategy disable toggles and empirical priors in evaluateApexSignal', () => {
    const trendTicks: TickData[] = [];
    let price = 100;
    let step = 0.04;
    for (let i = 0; i < 90; i++) {
      const wave = i % 18 < 12 ? 0.025 : -0.008;
      step = 0.65 * step + wave;
      price += step;
      trendTicks.push({ epoch: 1_700_000_000 + i, price: Number(price.toFixed(5)) });
    }
    const snap = analyzeMicrostructure(trendTicks);
    const blocked = evaluateApexSignal(
      snap,
      { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' },
      createEmptyApexSessionStats(),
      500,
      undefined,
      {
        enabledStrategies: { IMPULSE_CONTINUATION: false, SNAPBACK_REVERSION: true },
      }
    );
    expect(blocked.direction).toBe('HOLD');
    expect(blocked.vetoCode).toBe('STRATEGY_DISABLED');

    const profile = createEmptyAssetLearningProfile('1HZ10V');
    profile.featureBuckets.strategy.IMPULSE_CONTINUATION = { wins: 2, total: 20, pnl: -15 };
    const priors = computeEmpiricalPriorByStrategy(profile, 0.526);
    expect(priors.IMPULSE_CONTINUATION).toBeLessThan(0.4);
  });

  it('updates learning profile buckets, cause stats, and offsets monotonically', () => {
    let profile = createEmptyAssetLearningProfile('1HZ10V');
    for (let i = 0; i < 40; i++) {
      const autopsy = runTradeAutopsy({
        id: `seq_${i}`,
        timestamp: `2026-12-19T12:${String(i).padStart(2, '0')}:00.000Z`,
        source: 'LIVE',
        symbol: '1HZ10V',
        entryPrice: 100,
        exitPrice: 99,
        pnl: -2,
        outcome: 'LOST',
        fingerprint: makeFingerprint({ ofiScore: 0.49, zStretch: 1.1, volRatio: 1.0 }),
      });
      profile = applyAutopsyToProfile(profile, autopsy, 1.0);
    }

    expect(profile.totalAutopsies).toBe(40);
    expect(profile.losses).toBe(40);
    expect(profile.status).toBe('LEARNING_LIVE');
    expect(profile.offsets.ofiMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.ofiMinOffset.max);
    const eff = getEffectiveThresholds('balanced', profile.offsets);
    expect(eff.ofiMin).toBeCloseTo(0.64, 2);
  });

  it('runs deterministic 70/30 Walk-Forward study on both 1m candles and real tick series', () => {
    const candles = buildDeterministicCandles(1000);
    const candleStudy = runAdaptiveWalkForwardStudy('SYNTH_1M', candles, DEFAULT_APEX_HFT_CONFIG, 500);
    expect(candleStudy.sourceGranularity).toBe('1m');
    expect(candleStudy.totalBars).toBe(1000);
    expect(candleStudy.inSampleBars).toBe(700);
    expect(candleStudy.outOfSampleBars).toBe(300);
    expect(candleStudy.holmAdjustedPValue).toBeDefined();

    const ticks = buildDeterministicTicks(1200);
    const tickBt = runApexTickBacktest('SYNTH_T', ticks, DEFAULT_APEX_HFT_CONFIG, 500);
    expect(tickBt.sourceGranularity).toBe('ticks');
    expect(tickBt.barsAnalyzed).toBe(1200);

    const tickStudy = runAdaptiveTickWalkForwardStudy('SYNTH_T', ticks, DEFAULT_APEX_HFT_CONFIG, 500);
    expect(tickStudy.sourceGranularity).toBe('ticks');
    expect(tickStudy.inSampleBars).toBe(840);
    expect(tickStudy.outOfSampleBars).toBe(360);
    expect(tickStudy.candidateStrategies).toBeDefined();
  });
});
