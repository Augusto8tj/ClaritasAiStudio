// src/features/trading/services/digit-indicators.ts
'use client';

import type { TickData } from '@/lib/types';
import type { Digit, DigitFrequency } from './digits-analysis';
import { timingMonitor } from '../utils/timing-monitor';

// ============================================================================
// 1. MOMENTUM INDICATORS
// ============================================================================

export interface MomentumIndicators {
  digitMomentum: number;      // -1 a +1 (bear to bull)
  trendStrength: number;       // 0 a 1
  movingAverage: number;       // MA do último dígito
  rateOfChange: number;        // ROC do último dígito
}

/**
 * Calcula momentum do último dígito nas últimas N observações
 */
export function calculateMomentum(
  ticks: TickData[], 
  shortPeriod: number = 10,
  longPeriod: number = 50,
  decimalPlaces: number = 2
): MomentumIndicators {
  if (ticks.length < longPeriod) {
    return { digitMomentum: 0, trendStrength: 0, movingAverage: 5, rateOfChange: 0 };
  }

  const getLastDigit = (price: number): number => {
    if (isNaN(price) || !Number.isFinite(price)) return 0;
    const priceString = price.toFixed(decimalPlaces);
    return parseInt(priceString.slice(-1), 10);
  };

  const recentTicks = ticks.slice(-shortPeriod);
  const historicTicks = ticks.slice(-longPeriod);

  const recentDigits = recentTicks.map(t => getLastDigit(t.price));
  const historicDigits = historicTicks.map(t => getLastDigit(t.price));

  const smaRecent = recentDigits.reduce((a, b) => a + b, 0) / recentDigits.length;

  // Use unwrapped price progression in pip units so monotonic trends crossing 9->0
  // do not cancel out to zero momentum.
  const pip = Math.pow(10, -decimalPlaces);
  const smaRecentPrice = recentTicks.reduce((a, t) => a + t.price, 0) / recentTicks.length;
  const smaHistoricPrice = historicTicks.reduce((a, t) => a + t.price, 0) / historicTicks.length;
  const normalizer = Math.max(1, (longPeriod - shortPeriod) / 2);
  const rawMomentum = ((smaRecentPrice - smaHistoricPrice) / pip) / normalizer;
  const digitMomentum = Math.max(-1, Math.min(1, rawMomentum));

  let upMoves = 0;
  let downMoves = 0;
  for (let i = 1; i < recentTicks.length; i++) {
    if (recentTicks[i].price > recentTicks[i - 1].price) upMoves++;
    else if (recentTicks[i].price < recentTicks[i - 1].price) downMoves++;
  }
  const totalMoves = upMoves + downMoves;
  const trendStrength = totalMoves > 0 ? Math.max(upMoves, downMoves) / totalMoves : 0;

  const oldDigit = historicDigits[0];
  const newDigit = recentDigits[recentDigits.length - 1];
  const rateOfChange = oldDigit !== 0 ? (newDigit - oldDigit) / oldDigit : 0;

  return {
    digitMomentum,
    trendStrength,
    movingAverage: smaRecent,
    rateOfChange,
  };
}

// ============================================================================
// 2. VOLATILITY INDICATORS
// ============================================================================

export interface VolatilityIndicators {
  digitVolatility: number;
  volatilityRegime: 'LOW' | 'MEDIUM' | 'HIGH';
  atr: number;
  isExpanding: boolean;
}

export function calculateVolatility(
  ticks: TickData[],
  period: number = 20,
  decimalPlaces: number = 2
): VolatilityIndicators {
  if (ticks.length < period) {
    return { digitVolatility: 2.87, volatilityRegime: 'MEDIUM', atr: 0, isExpanding: false };
  }

  const getLastDigit = (price: number): number => {
    if (isNaN(price) || !Number.isFinite(price)) return 0;
    return parseInt(price.toFixed(decimalPlaces).slice(-1), 10);
  };

  const computeRmsStep = (seq: number[]): number => {
    if (seq.length < 2) return 0;
    let sqSum = 0;
    for (let i = 1; i < seq.length; i++) {
      const diff = seq[i] - seq[i - 1];
      sqSum += diff * diff;
    }
    return Math.sqrt(sqSum / (seq.length - 1));
  };

  const digits = ticks.slice(-period).map(t => getLastDigit(t.price));
  const digitVolatility = computeRmsStep(digits);

  let atrSum = 0;
  for (let i = 1; i < digits.length; i++) {
    atrSum += Math.abs(digits[i] - digits[i - 1]);
  }
  const atr = digits.length > 1 ? atrSum / (digits.length - 1) : 0;

  let volatilityRegime: 'LOW' | 'MEDIUM' | 'HIGH' = 'MEDIUM';
  if (digitVolatility < 2.5) volatilityRegime = 'LOW';
  else if (digitVolatility > 3.2) volatilityRegime = 'HIGH';

  const halfPeriod = Math.floor(period / 2);
  const recentDigits = digits.slice(-halfPeriod);
  const oldDigits = digits.slice(0, halfPeriod);

  const recentVol = computeRmsStep(recentDigits);
  const oldVol = computeRmsStep(oldDigits);
  const isExpanding = recentVol > oldVol * 1.1;

  return {
    digitVolatility,
    volatilityRegime,
    atr,
    isExpanding,
  };
}

// ============================================================================
// 3. REGIME DETECTION
// ============================================================================

export interface MarketRegime {
  type: 'TRENDING' | 'RANGING' | 'CHAOTIC';
  confidence: number;
  isTrendingUp: boolean;
  isTrendingDown: boolean;
}

export function detectRegime(
  momentum: MomentumIndicators,
  volatility: VolatilityIndicators
): MarketRegime {
  const { digitMomentum, trendStrength } = momentum;
  const { volatilityRegime } = volatility;

  const isTrending = Math.abs(digitMomentum) > 0.3 && trendStrength > 0.6;
  const isChaotic = volatilityRegime === 'HIGH' && !isTrending;
  const isRanging = Math.abs(digitMomentum) < 0.2 && (volatilityRegime === 'LOW' || volatilityRegime === 'MEDIUM');

  let type: 'TRENDING' | 'RANGING' | 'CHAOTIC' = 'RANGING';
  let confidence = 0.5;

  if (isChaotic) {
    type = 'CHAOTIC';
    confidence = 0.3;
  } else if (isTrending) {
    type = 'TRENDING';
    confidence = trendStrength;
  } else if (isRanging) {
    type = 'RANGING';
    confidence = 0.7;
  }

  return {
    type,
    confidence,
    isTrendingUp: digitMomentum > 0.3 && trendStrength > 0.6,
    isTrendingDown: digitMomentum < -0.3 && trendStrength > 0.6,
  };
}

// ============================================================================
// 4. COMBINED INDICATOR (SCORE GERAL)
// ============================================================================

export interface AdvancedSignalScore {
  rawScore: number;
  adjustedScore: number;
  momentum: MomentumIndicators;
  volatility: VolatilityIndicators;
  regime: MarketRegime;
  recommendation: 'STRONG_BUY' | 'BUY' | 'NEUTRAL' | 'AVOID';
  analysisTime: number;
}

export function calculateAdvancedSignalScore(
  ticks: TickData[],
  baseConfidence: number,
  decimalPlaces: number = 2
): AdvancedSignalScore {
  const startTime = performance.now();
  const momentum = calculateMomentum(ticks, 10, 50, decimalPlaces);
  const volatility = calculateVolatility(ticks, 20, decimalPlaces);
  const regime = detectRegime(momentum, volatility);

  let rawScore = baseConfidence * 100;
  let adjustedScore = rawScore;
  
  if (regime.type === 'RANGING') {
    adjustedScore *= 1.15;
  } else if (regime.type === 'TRENDING') {
    adjustedScore *= 0.90;
  } else if (regime.type === 'CHAOTIC') {
    adjustedScore *= 0.70;
  }

  if (volatility.volatilityRegime === 'HIGH') {
    adjustedScore *= 0.85;
  }

  adjustedScore = Math.max(0, Math.min(100, adjustedScore));

  let recommendation: 'STRONG_BUY' | 'BUY' | 'NEUTRAL' | 'AVOID' = 'NEUTRAL';
  if (adjustedScore >= 75) recommendation = 'STRONG_BUY';
  else if (adjustedScore >= 60) recommendation = 'BUY';
  else if (adjustedScore < 45) recommendation = 'AVOID';

  const analysisTime = performance.now() - startTime;

  return {
    rawScore,
    adjustedScore,
    momentum,
    volatility,
    regime,
    recommendation,
    analysisTime,
  };
}
