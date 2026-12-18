import { describe, expect, it } from 'vitest';
import {
  analyzeMicrostructure,
  computeHwmFloor,
  computeLag1Autocorr,
  computeSignEntropy,
  computeVarianceRatio,
  computeWilsonLowerBound,
  createEmptyApexSessionStats,
  DEFAULT_APEX_HFT_CONFIG,
  evaluateApexSignal,
  runApexMicroBacktest,
} from '../apex-hft-engine';
import type { CandleData, TickData } from '@/lib/types';

function makeTrendingTicks(count = 90): TickData[] {
  const ticks: TickData[] = [];
  let price = 100;
  // Persistência forte: retornos com autocorrelação positiva (ar1 = 0.72)
  let step = 0.04;
  for (let i = 0; i < count; i++) {
    const wave = i % 18 < 12 ? 0.025 : -0.008;
    step = 0.65 * step + wave;
    price += step;
    ticks.push({ epoch: 1_700_000_000 + i, price: Number(price.toFixed(5)) });
  }
  return ticks;
}

function makeMeanRevertingTicks(count = 90): TickData[] {
  const ticks: TickData[] = [];
  const base = 100;
  for (let i = 0; i < count - 4; i++) {
    // Oscilação alternada clássica (anti-persistente, VR(4) < 1, ρ1 < 0)
    const sign = i % 2 === 0 ? 1 : -1;
    const amp = 0.25 + (i % 5) * 0.04;
    ticks.push({ epoch: 1_700_000_000 + i, price: Number((base + sign * amp).toFixed(5)) });
  }
  // Adiciona esticamento positivo final com leve desaceleração
  const tailPrices = [100.45, 100.85, 101.25, 101.18];
  tailPrices.forEach((p, idx) => {
    ticks.push({ epoch: 1_700_000_000 + (count - 4 + idx), price: p });
  });
  return ticks;
}

describe('apex-hft-engine', () => {
  it('calculates Variance Ratio > 1 for persistent returns and < 1 for alternating returns', () => {
    const persistent = Array.from({ length: 80 }, (_, i) => (i % 20 < 10 ? 0.01 : -0.01));
    const alternating = Array.from({ length: 80 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01));

    expect(computeVarianceRatio(persistent, 4)).toBeGreaterThan(1.3);
    expect(computeVarianceRatio(alternating, 4)).toBeLessThan(0.5);
    expect(computeLag1Autocorr(persistent)).toBeGreaterThan(0.4);
    expect(computeLag1Autocorr(alternating)).toBeLessThan(-0.7);
  });

  it('computes sign entropy and Wilson 95% lower bound conservatively', () => {
    const balanced = [0.01, -0.01, 0.02, -0.02, 0.01, -0.01, 0.01, -0.01];
    const oneSided = [0.01, 0.02, 0.01, 0.03, 0.01, 0.02, 0.01, 0.01];

    expect(computeSignEntropy(balanced)).toBeCloseTo(1.0, 2);
    expect(computeSignEntropy(oneSided)).toBe(0);

    // 3/3 acertos não deve reportar 100% no limite inferior de Wilson 95%
    expect(computeWilsonLowerBound(3, 3)).toBeLessThan(0.5);
    expect(computeWilsonLowerBound(65, 100)).toBeGreaterThan(0.54);
  });

  it('classifies TREND_PERSISTENT and emits directional CALL in aligned uptrend', () => {
    const ticks = makeTrendingTicks(90);
    const snap = analyzeMicrostructure(ticks);
    expect(snap.regime).toBe('TREND_PERSISTENT');
    expect(snap.vr4).toBeGreaterThan(1.12);

    const decision = evaluateApexSignal(
      snap,
      { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' },
      createEmptyApexSessionStats(),
      500
    );
    expect(decision.strategy).toBe('IMPULSE_CONTINUATION');
    expect(decision.direction).toBe('CALL');
    expect(decision.netExpectedValuePerDollar).toBeGreaterThan(0);
  });

  it('classifies MEAN_REVERTING and fades over-extended snapback with PUT', () => {
    const ticks = makeMeanRevertingTicks(90);
    const snap = analyzeMicrostructure(ticks);
    expect(snap.regime).toBe('MEAN_REVERTING');
    expect(snap.vr4).toBeLessThan(0.88);
    expect(snap.zStretch).toBeGreaterThan(1.65);

    const decision = evaluateApexSignal(
      snap,
      { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' },
      createEmptyApexSessionStats(),
      500
    );
    expect(decision.strategy).toBe('SNAPBACK_REVERSION');
    expect(decision.direction).toBe('PUT');
  });

  it('scales stake asymmetrically on winning streaks (Anti-Martingale), throttles on losses, and respects 5% cap', () => {
    const ticks = makeTrendingTicks(90);
    const snap = analyzeMicrostructure(ticks);
    const cfg = {
      ...DEFAULT_APEX_HFT_CONFIG,
      baseStake: 10,
      dailyLossLimit: 50,
      profile: 'aggressive' as const,
    };

    const winSession = createEmptyApexSessionStats();
    winSession.consecutiveWins = 3;
    const winDecision = evaluateApexSignal(snap, cfg, winSession, 1000);
    expect(winDecision.stakeMultiplier).toBe(1.6);
    expect(winDecision.recommendedStake).toBe(16);

    // Respeita também o orçamento restante do Stop-Loss diário (dailyLossLimit = 15 -> stake <= 15)
    const tightStopDecision = evaluateApexSignal(
      snap,
      { ...cfg, dailyLossLimit: 15 },
      winSession,
      1000
    );
    expect(tightStopDecision.recommendedStake).toBe(15);

    // Teto de 5% da banca (banca $100 -> máximo $5 mesmo com baseStake $10)
    const smallBankrollDecision = evaluateApexSignal(snap, cfg, winSession, 100);
    expect(smallBankrollDecision.recommendedStake).toBeLessThanOrEqual(5);

    // Nunca dobra em perda — reduz para 0.75x após 2 perdas seguidas
    const lossSession = createEmptyApexSessionStats();
    lossSession.consecutiveLosses = 2;
    const lossDecision = evaluateApexSignal(snap, cfg, lossSession, 1000);
    expect(lossDecision.stakeMultiplier).toBe(0.75);
    expect(lossDecision.recommendedStake).toBe(7.5);
  });

  it('locks profits via High-Water-Mark floor once peak PnL reaches 40% of daily target', () => {
    expect(computeHwmFloor(8, 25, true)).toBeNull(); // < 10
    expect(computeHwmFloor(12, 25, true)).toBe(6); // 50% de 12

    const ticks = makeTrendingTicks(90);
    const snap = analyzeMicrostructure(ticks);
    const session = createEmptyApexSessionStats();
    session.peakPnL = 16; // >= 40% de 25 -> piso = 8
    session.sessionPnL = 7.5; // caiu abaixo do piso

    const decision = evaluateApexSignal(snap, DEFAULT_APEX_HFT_CONFIG, session, 500);
    expect(decision.hwmLocked).toBe(true);
    expect(decision.direction).toBe('HOLD');
    expect(decision.vetoReason).toContain('High-Water-Mark');
  });

  it('runs deterministic microstructure backtest over historical candles', () => {
    const candles: CandleData[] = [];
    let price = 1000;
    for (let i = 0; i < 400; i++) {
      // Alterna regimes: blocos persistentes e blocos reversivos
      const block = Math.floor(i / 80) % 2;
      if (block === 0) {
        price += i % 16 < 11 ? 0.65 : -0.25;
      } else {
        price += i % 2 === 0 ? 0.8 : -0.78;
      }
      candles.push({
        epoch: 1_700_000_000 + i * 60,
        open: price - 0.1,
        high: price + 0.3,
        low: price - 0.3,
        close: Number(price.toFixed(4)),
      });
    }

    const resA = runApexMicroBacktest('R_100', candles, {
      ...DEFAULT_APEX_HFT_CONFIG,
      profile: 'aggressive',
    });
    const resB = runApexMicroBacktest('R_100', candles, {
      ...DEFAULT_APEX_HFT_CONFIG,
      profile: 'aggressive',
    });

    expect(resA.barsAnalyzed).toBe(400);
    expect(resA.totalTrades).toBeGreaterThan(0);
    expect(resA.netPnL).toBe(resB.netPnL);
    expect(resA.equityCurve.length).toBe(resA.totalTrades + 1);
  });
});
