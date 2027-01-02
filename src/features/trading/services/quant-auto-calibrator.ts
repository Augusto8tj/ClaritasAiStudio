// /src/features/trading/services/quant-auto-calibrator.ts
/**
 * Calibrador Autônomo de Frequência + Detector de Desvio Estatístico (Wilson 95% + Holm-Bonferroni).
 */

import { holmAdjust } from '@/features/trading/services/leadlag-backtest';
import {
  DEFAULT_SPECIALIST_PARAMS,
  SPECIALIST_BY_ID,
  SPECIALIST_PARAM_BOUNDS,
  type HorizonId,
  type SpecialistId,
  type SpecialistParams,
  type SpecialistSignal,
} from '@/features/trading/services/quant-specialists';
import type { HorizonCellStats } from '@/features/trading/services/quant-shadow-ledger';

export const RECALIBRATION_CADENCE_TICKS = 200;
export const TARGET_FIRE_RATE_MIN = 0.02;
export const TARGET_FIRE_RATE_MAX = 0.05;
export const DEFAULT_DEVIATION_MIN_SAMPLE = 200;
export const DEFAULT_DEVIATION_ALPHA = 0.05;

export interface CalibratorAdjustmentLog {
  specialistId: SpecialistId;
  parameter: string;
  previousValue: number;
  nextValue: number;
  observedFireRate: number;
  reason: string;
  timestamp: number;
}

export interface SpecialistFireTracker {
  ticksSeen: number;
  triggersSeen: number;
  lastFireRate: number;
}

export interface AutoCalibratorState {
  params: SpecialistParams;
  trackers: Record<SpecialistId, SpecialistFireTracker>;
  lastAdjustments: CalibratorAdjustmentLog[];
}

export function createInitialAutoCalibratorState(
  initialParams: SpecialistParams = DEFAULT_SPECIALIST_PARAMS
): AutoCalibratorState {
  const ids: SpecialistId[] = [
    'tick_streak',
    'impulse_exhaustion',
    'volatility_compression',
    'donchian_breakout',
    'micro_pullback',
    'level_rejection',
    'multi_scale_trend',
    'zscore_vwap_elastic',
    'hurst_entropy_pulse',
    'tick_cadence_burst',
    'atr_regime_shift',
    'micro_double_sweep',
    'random_control',
  ];
  const trackers = {} as Record<SpecialistId, SpecialistFireTracker>;
  for (const id of ids) {
    trackers[id] = { ticksSeen: 0, triggersSeen: 0, lastFireRate: 0 };
  }
  return {
    params: { ...initialParams },
    trackers,
    lastAdjustments: [],
  };
}

function clampAndRound(val: number, min: number, max: number, decimals = 2): number {
  const clamped = Math.max(min, Math.min(max, val));
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

export function stepAutoCalibrator(
  state: AutoCalibratorState,
  signals: SpecialistSignal[],
  nowMs = Date.now()
): AutoCalibratorState {
  const nextParams: SpecialistParams = { ...state.params };
  const nextTrackers: Record<SpecialistId, SpecialistFireTracker> = { ...state.trackers };
  const newAdjustments: CalibratorAdjustmentLog[] = [];

  for (const sig of signals) {
    const id = sig.specialistId;
    const prev = nextTrackers[id] ?? { ticksSeen: 0, triggersSeen: 0, lastFireRate: 0 };
    if (!sig.dataReady) continue;

    const ticksSeen = prev.ticksSeen + 1;
    const triggersSeen = prev.triggersSeen + (sig.triggered ? 1 : 0);
    let lastFireRate = prev.lastFireRate;

    if (ticksSeen >= RECALIBRATION_CADENCE_TICKS) {
      const fireRate = triggersSeen / ticksSeen;
      lastFireRate = Number(fireRate.toFixed(4));

      if (id !== 'random_control') {
        const tooLow = fireRate < TARGET_FIRE_RATE_MIN;
        const tooHigh = fireRate > TARGET_FIRE_RATE_MAX;

        if (tooLow || tooHigh) {
          const adj = adjustSpecialistParam(id, nextParams, tooHigh ? 'tighten' : 'loosen', fireRate, nowMs);
          if (adj) {
            newAdjustments.push(adj);
          }
        }
      }

      nextTrackers[id] = { ticksSeen: 0, triggersSeen: 0, lastFireRate };
    } else {
      nextTrackers[id] = {
        ticksSeen,
        triggersSeen,
        lastFireRate: ticksSeen >= 20 ? Number((triggersSeen / ticksSeen).toFixed(4)) : lastFireRate,
      };
    }
  }

  return {
    params: nextParams,
    trackers: nextTrackers,
    lastAdjustments:
      newAdjustments.length > 0
        ? [...state.lastAdjustments, ...newAdjustments].slice(-30)
        : state.lastAdjustments,
  };
}

function adjustSpecialistParam(
  id: SpecialistId,
  params: SpecialistParams,
  direction: 'tighten' | 'loosen',
  fireRate: number,
  nowMs: number
): CalibratorAdjustmentLog | null {
  const b = SPECIALIST_PARAM_BOUNDS;
  const sign = direction === 'tighten' ? 1 : -1;
  const ratePct = (fireRate * 100).toFixed(1);

  switch (id) {
    case 'tick_streak': {
      const prev = params.tickStreakK;
      const next = clampAndRound(prev + sign * b.tickStreakK.step, b.tickStreakK.min, b.tickStreakK.max, 0);
      if (next === prev) return null;
      params.tickStreakK = next;
      return {
        specialistId: id,
        parameter: 'tickStreakK',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: k ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'impulse_exhaustion': {
      const prev = params.impulseZThreshold;
      const next = clampAndRound(
        prev + sign * b.impulseZThreshold.step,
        b.impulseZThreshold.min,
        b.impulseZThreshold.max,
        2
      );
      if (next === prev) return null;
      params.impulseZThreshold = next;
      return {
        specialistId: id,
        parameter: 'impulseZThreshold',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: Z ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'volatility_compression': {
      const prev = params.compressionPercentile;
      const next = clampAndRound(
        prev - sign * b.compressionPercentile.step,
        b.compressionPercentile.min,
        b.compressionPercentile.max,
        0
      );
      if (next === prev) return null;
      params.compressionPercentile = next;
      return {
        specialistId: id,
        parameter: 'compressionPercentile',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: percentil TR ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'donchian_breakout': {
      const prev = params.donchianPeriod;
      const next = clampAndRound(
        prev + sign * b.donchianPeriod.step,
        b.donchianPeriod.min,
        b.donchianPeriod.max,
        0
      );
      if (next === prev) return null;
      params.donchianPeriod = next;
      return {
        specialistId: id,
        parameter: 'donchianPeriod',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: canal Donchian ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'micro_pullback': {
      const prev = params.microPullbackErMin;
      const next = clampAndRound(prev + sign * b.erMin.step, b.erMin.min, b.erMin.max, 2);
      if (next === prev) return null;
      params.microPullbackErMin = next;
      return {
        specialistId: id,
        parameter: 'microPullbackErMin',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: ER mín ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'level_rejection': {
      const prev = params.levelWickRatio;
      const next = clampAndRound(
        prev + sign * b.levelWickRatio.step,
        b.levelWickRatio.min,
        b.levelWickRatio.max,
        2
      );
      if (next === prev) return null;
      params.levelWickRatio = next;
      return {
        specialistId: id,
        parameter: 'levelWickRatio',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: pavio mín ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'multi_scale_trend': {
      const prev = params.multiScaleErMin;
      const next = clampAndRound(prev + sign * b.erMin.step, b.erMin.min, b.erMin.max, 2);
      if (next === prev) return null;
      params.multiScaleErMin = next;
      return {
        specialistId: id,
        parameter: 'multiScaleErMin',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: ER Multi-Escala ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'zscore_vwap_elastic': {
      const prev = params.elasticZMin;
      const next = clampAndRound(prev + sign * b.elasticZMin.step, b.elasticZMin.min, b.elasticZMin.max, 2);
      if (next === prev) return null;
      params.elasticZMin = next;
      return {
        specialistId: id,
        parameter: 'elasticZMin',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: Z Elástico ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'hurst_entropy_pulse': {
      const prev = params.entropyMax;
      // tighten = entropia máxima menor (mais exigente)
      const next = clampAndRound(prev - sign * b.entropyMax.step, b.entropyMax.min, b.entropyMax.max, 2);
      if (next === prev) return null;
      params.entropyMax = next;
      return {
        specialistId: id,
        parameter: 'entropyMax',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: Entropia máx ajustada ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'tick_cadence_burst': {
      const prev = params.cadenceImbalanceMin;
      const next = clampAndRound(
        prev + sign * b.cadenceImbalanceMin.step,
        b.cadenceImbalanceMin.min,
        b.cadenceImbalanceMin.max,
        4
      );
      if (next === prev) return null;
      params.cadenceImbalanceMin = next;
      return {
        specialistId: id,
        parameter: 'cadenceImbalanceMin',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: Desequilíbrio Cadência ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'atr_regime_shift': {
      const prev = params.atrShiftRatioMin;
      const next = clampAndRound(
        prev + sign * b.atrShiftRatioMin.step,
        b.atrShiftRatioMin.min,
        b.atrShiftRatioMin.max,
        2
      );
      if (next === prev) return null;
      params.atrShiftRatioMin = next;
      return {
        specialistId: id,
        parameter: 'atrShiftRatioMin',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: Razão ATR ajustada ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    case 'micro_double_sweep': {
      const prev = params.sweepSigmaMin;
      const next = clampAndRound(
        prev + sign * b.sweepSigmaMin.step,
        b.sweepSigmaMin.min,
        b.sweepSigmaMin.max,
        2
      );
      if (next === prev) return null;
      params.sweepSigmaMin = next;
      return {
        specialistId: id,
        parameter: 'sweepSigmaMin',
        previousValue: prev,
        nextValue: next,
        observedFireRate: fireRate,
        reason: `Frequência ${ratePct}% fora de 2%–5%: Excesso Varredura ajustado ${prev} → ${next}.`,
        timestamp: nowMs,
      };
    }
    default:
      return null;
  }
}

function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zz = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) {
    x += p[i] / (zz + i);
  }
  const t = zz + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

export function binomialUpperTailPValue(k: number, n: number, p0: number): number {
  if (n <= 0) return 1;
  if (k <= 0) return 1;
  if (k > n) return 0;
  if (p0 <= 0) return 0;
  if (p0 >= 1) return 1;

  const logN = logGamma(n + 1);
  const logP = Math.log(p0);
  const logQ = Math.log(1 - p0);
  let sum = 0;

  for (let i = k; i <= n; i++) {
    const logProb = logN - logGamma(i + 1) - logGamma(n - i + 1) + i * logP + (n - i) * logQ;
    sum += Math.exp(logProb);
  }
  return Math.min(1, Math.max(0, sum));
}

export interface DeviationAlertItem {
  specialistId: SpecialistId;
  specialistName: string;
  symbol: string;
  horizonId: HorizonId;
  wins: number;
  total: number;
  winRate: number;
  wilsonLow: number;
  breakevenWinRate: number;
  rawPValue: number;
  holmAdjustedPValue: number;
  triggered: boolean;
  note: string;
}

export interface DeviationAlertsReport {
  minSample: number;
  alpha: number;
  testedCells: number;
  alerts: DeviationAlertItem[];
  allEvaluated: DeviationAlertItem[];
}

export function evaluateDeviationAlerts(
  cells: HorizonCellStats[],
  options?: { minSample?: number; alpha?: number }
): DeviationAlertsReport {
  const minSample = options?.minSample ?? DEFAULT_DEVIATION_MIN_SAMPLE;
  const alpha = options?.alpha ?? DEFAULT_DEVIATION_ALPHA;

  const eligible = cells.filter(
    (c) => c.specialistId !== 'random_control' && c.total >= minSample
  );

  if (eligible.length === 0) {
    return {
      minSample,
      alpha,
      testedCells: 0,
      alerts: [],
      allEvaluated: [],
    };
  }

  const rawPs = eligible.map((c) =>
    binomialUpperTailPValue(c.wins, c.total, c.breakevenWinRate)
  );
  const adjustedPs = holmAdjust(rawPs);

  const allEvaluated: DeviationAlertItem[] = eligible.map((c, idx) => {
    const rawPValue = rawPs[idx];
    const holmAdjustedPValue = adjustedPs[idx];
    const triggered = c.wilsonLow > c.breakevenWinRate && holmAdjustedPValue < alpha;
    const specialistName = SPECIALIST_BY_ID[c.specialistId]?.name ?? c.specialistId;

    return {
      specialistId: c.specialistId,
      specialistName,
      symbol: c.symbol,
      horizonId: c.horizonId,
      wins: c.wins,
      total: c.total,
      winRate: c.winRate,
      wilsonLow: c.wilsonLow,
      breakevenWinRate: c.breakevenWinRate,
      rawPValue: Number(rawPValue.toFixed(6)),
      holmAdjustedPValue: Number(holmAdjustedPValue.toFixed(6)),
      triggered,
      note: triggered
        ? `Desvio estatístico informativo: Wilson 95% inf. (${(c.wilsonLow * 100).toFixed(1)}%) > breakeven (${(c.breakevenWinRate * 100).toFixed(1)}%), p-Holm=${holmAdjustedPValue.toFixed(4)}. Validar fora da amostra antes de qualquer uso real.`
        : `Sem desvio significativo (p-Holm=${holmAdjustedPValue.toFixed(3)}, Wilson inf. ${(c.wilsonLow * 100).toFixed(1)}%).`,
    };
  });

  const alerts = allEvaluated
    .filter((item) => item.triggered)
    .sort((a, b) => a.holmAdjustedPValue - b.holmAdjustedPValue);

  return {
    minSample,
    alpha,
    testedCells: eligible.length,
    alerts,
    allEvaluated,
  };
}
