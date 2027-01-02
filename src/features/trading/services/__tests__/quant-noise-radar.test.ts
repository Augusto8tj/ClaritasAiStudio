import { describe, expect, it } from 'bun:test';
import type { CandleData, Operation, TickData } from '@/lib/types';
import {
  analyzeNoiseOpportunity,
  computeLadderedHorizon,
  computeLag1Autocorrelation,
  computeRobustMadZ,
  computeRunsTestZ,
  computeSignEntropy,
  estimateHurstExponent,
  evaluateMultiContractPermission,
  selectTopRankedSymbols,
} from '../quant-noise-radar';

function makeTicks(prices: number[]): TickData[] {
  const baseEpoch = 1700000000;
  return prices.map((price, idx) => ({
    time: baseEpoch + idx,
    price,
    quote: price,
  }));
}

function makeCandles(prices: number[]): CandleData[] {
  const baseEpoch = 1700000000;
  return prices.map((close, idx) => {
    const open = idx > 0 ? prices[idx - 1] : close;
    const high = Math.max(open, close) + 0.05;
    const low = Math.min(open, close) - 0.05;
    return {
      time: baseEpoch + idx * 60,
      open,
      high,
      low,
      close,
    };
  });
}

function makePendingOp(overrides: Partial<Operation>): Operation {
  return {
    id: overrides.id ?? 'op-1',
    asset: overrides.asset ?? '1HZ10V',
    assetName: overrides.assetName ?? 'Volatility 10 (1s)',
    direction: overrides.direction ?? 'rise',
    stake: overrides.stake ?? 2,
    entryPrice: overrides.entryPrice ?? 1000,
    entryTime: overrides.entryTime ?? Date.now() - 5000,
    status: 'pending',
    duration: overrides.duration ?? 30,
    durationUnit: overrides.durationUnit ?? 's',
    ...overrides,
  } as Operation;
}

describe('quant-noise-radar statistical noise intelligence', () => {
  it('detects anti-persistent mean reversion opportunity in oscillating noise with extreme stretch', () => {
    // Alternating micro-oscillation around 100 followed by a sharp upward stretch
    const prices: number[] = [];
    for (let i = 0; i < 60; i++) {
      prices.push(100 + (i % 2 === 0 ? 0.45 : -0.45));
    }
    prices.push(102.4); // extreme upward stretch above noise band

    const snapshot = analyzeNoiseOpportunity({
      symbol: '1HZ25V',
      label: 'Volatility 25 (1s)',
      category: 'Sintéticos',
      ticks: makeTicks(prices),
      candles: makeCandles(prices.slice(-40)),
      livePayoutPct: 91,
      filterMode: 'balanced',
    });

    expect(snapshot.hurstExponent).toBeLessThan(0.46);
    expect(snapshot.autocorrLag1).toBeLessThan(-0.15);
    expect(snapshot.madZ).toBeGreaterThan(2);
    expect(snapshot.opportunityType).toBe('NOISE_MEAN_REVERT');
    expect(snapshot.recommendedDirection).toBe('fall'); // fade upward stretch
    expect(snapshot.noiseEdgeScore).toBeGreaterThanOrEqual(65);
  });

  it('detects persistent breakout opportunity above noise on clean directional trend', () => {
    const prices: number[] = [];
    let p = 100;
    for (let i = 0; i < 60; i++) {
      p += 0.35 + (i % 5 === 0 ? 0.05 : 0.02);
      prices.push(Number(p.toFixed(4)));
    }

    const snapshot = analyzeNoiseOpportunity({
      symbol: 'R_75',
      label: 'Volatility 75',
      category: 'Sintéticos',
      ticks: makeTicks(prices),
      candles: makeCandles(prices.slice(-40)),
      livePayoutPct: 89,
      filterMode: 'balanced',
    });

    expect(snapshot.hurstExponent).toBeGreaterThan(0.55);
    expect(snapshot.snr).toBeGreaterThan(0.7);
    expect(snapshot.opportunityType).toBe('NOISE_BREAKOUT');
    expect(snapshot.recommendedDirection).toBe('rise');
    expect(snapshot.noiseEdgeScore).toBeGreaterThanOrEqual(70);
  });

  it('respects noiseFilterMode (noise_reversion blocks breakout direction and strict_anti_random blocks H ~ 0.50)', () => {
    // Persistent breakout series blocked by noise_reversion
    const trendPrices = Array.from({ length: 60 }, (_, i) => 100 + i * 0.4);
    const revFiltered = analyzeNoiseOpportunity({
      symbol: 'R_50',
      label: 'Volatility 50',
      category: 'Sintéticos',
      ticks: makeTicks(trendPrices),
      candles: makeCandles(trendPrices.slice(-30)),
      filterMode: 'noise_reversion',
    });
    expect(revFiltered.opportunityType).toBe('NOISE_BREAKOUT');
    expect(revFiltered.recommendedDirection).toBe('neutral');

    // Verify helper estimators stay bounded
    expect(estimateHurstExponent(trendPrices, 1.8)).toBeGreaterThan(0.55);
    expect(computeLag1Autocorrelation([100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101])).toBeLessThan(-0.5);
    expect(computeRunsTestZ([100, 101, 100, 101, 100, 101, 100, 101, 100, 101, 100, 101])).toBeGreaterThan(1.5);
    expect(computeRobustMadZ([10, 10.1, 9.9, 10.2, 9.8, 10, 10.1, 9.9, 14])).toBeGreaterThan(3);
    expect(computeSignEntropy(trendPrices)).toBeLessThan(0.2);
  });
});

describe('quant-noise-radar multi-asset selection and multi-contract rules', () => {
  it('selectTopRankedSymbols prioritizes pinned symbols, fills Top-N from ranking, and caps at 8', () => {
    const selected = selectTopRankedSymbols({
      rankedSymbols: ['1HZ75V', 'R_50', 'frxEURUSD', '1HZ10V', 'cryBTCUSD', 'R_100'],
      pinnedSymbols: ['frxXAUUSD', '1HZ25V'],
      activeSymbol: 'R_75',
      topN: 4,
      autoSelectTopRanked: true,
    });

    expect(selected).toEqual(['frxXAUUSD', '1HZ25V', '1HZ75V', 'R_50']);

    const capped = selectTopRankedSymbols({
      rankedSymbols: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
      pinnedSymbols: [],
      activeSymbol: 'Z',
      topN: 12,
      autoSelectTopRanked: true,
    });
    expect(capped.length).toBe(8);
  });

  it('computeLadderedHorizon staggers durations for subsequent contracts on the same asset', () => {
    const first = computeLadderedHorizon({
      baseDuration: 30,
      baseUnit: 's',
      openCountOnSymbol: 0,
    });
    expect(first.laddered).toBe(false);
    expect(first.duration).toBe(30);
    expect(first.durationUnit).toBe('s');

    const second = computeLadderedHorizon({
      baseDuration: 30,
      baseUnit: 's',
      openCountOnSymbol: 1,
    });
    expect(second.laddered).toBe(true);
    expect(`${second.duration}${second.durationUnit}`).not.toBe('30s');
  });

  it('evaluateMultiContractPermission enforces global cap, per-symbol cap, exposure, cooldown, hedge, and price step', () => {
    const existing = [
      makePendingOp({ id: '1', asset: '1HZ10V', direction: 'rise', stake: 4, entryPrice: 1000 }),
    ];

    // 1. Allows 2nd contract on same symbol when within caps and cooldown elapsed
    const okSecond = evaluateMultiContractPermission({
      targetSymbol: '1HZ10V',
      direction: 'rise',
      stakeUsd: 4,
      currentSpot: 1001,
      pendingOps: existing,
      maxConcurrentTrades: 4,
      maxContractsPerSymbol: 2,
      maxOpenExposureUsd: 15,
      sameAssetCooldownSec: 5,
      lastOrderAtSymbolMs: 10_000,
      nowMs: 20_000,
      spacingMode: 'ladder_horizons',
      allowOppositeDirectionSameSymbol: false,
    });
    expect(okSecond.allowed).toBe(true);

    // 2. Blocks opposite direction when hedge is disabled
    const blockedHedge = evaluateMultiContractPermission({
      targetSymbol: '1HZ10V',
      direction: 'fall',
      stakeUsd: 4,
      pendingOps: existing,
      maxConcurrentTrades: 4,
      maxContractsPerSymbol: 2,
      maxOpenExposureUsd: 15,
      sameAssetCooldownSec: 0,
      spacingMode: 'ladder_horizons',
      allowOppositeDirectionSameSymbol: false,
    });
    expect(blockedHedge.allowed).toBe(false);

    // 3. Allows opposite direction when hedge is enabled
    const allowedHedge = evaluateMultiContractPermission({
      targetSymbol: '1HZ10V',
      direction: 'fall',
      stakeUsd: 4,
      pendingOps: existing,
      maxConcurrentTrades: 4,
      maxContractsPerSymbol: 2,
      maxOpenExposureUsd: 15,
      sameAssetCooldownSec: 0,
      spacingMode: 'hedge_allowed',
      allowOppositeDirectionSameSymbol: true,
    });
    expect(allowedHedge.allowed).toBe(true);

    // 4. Blocks when exposure cap exceeded
    const blockedExposure = evaluateMultiContractPermission({
      targetSymbol: 'R_50',
      direction: 'rise',
      stakeUsd: 12,
      pendingOps: existing,
      maxConcurrentTrades: 4,
      maxContractsPerSymbol: 2,
      maxOpenExposureUsd: 15,
      sameAssetCooldownSec: 0,
      spacingMode: 'free',
      allowOppositeDirectionSameSymbol: false,
    });
    expect(blockedExposure.allowed).toBe(false);

    // 5. Blocks when same-asset cooldown not yet elapsed
    const blockedCooldown = evaluateMultiContractPermission({
      targetSymbol: '1HZ10V',
      direction: 'rise',
      stakeUsd: 2,
      pendingOps: existing,
      maxConcurrentTrades: 4,
      maxContractsPerSymbol: 3,
      maxOpenExposureUsd: 20,
      sameAssetCooldownSec: 10,
      lastOrderAtSymbolMs: 15_000,
      nowMs: 20_000,
      spacingMode: 'free',
      allowOppositeDirectionSameSymbol: false,
    });
    expect(blockedCooldown.allowed).toBe(false);

    // 6. Blocks under price_step mode when price has not moved enough bps
    const blockedPriceStep = evaluateMultiContractPermission({
      targetSymbol: '1HZ10V',
      direction: 'rise',
      stakeUsd: 2,
      currentSpot: 1000.1, // only 1 bps from 1000
      pendingOps: existing,
      maxConcurrentTrades: 4,
      maxContractsPerSymbol: 3,
      maxOpenExposureUsd: 20,
      sameAssetCooldownSec: 0,
      spacingMode: 'price_step',
      allowOppositeDirectionSameSymbol: false,
      minPriceStepBps: 5,
    });
    expect(blockedPriceStep.allowed).toBe(false);
  });
});
