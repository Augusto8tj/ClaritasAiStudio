// /src/features/trading/services/quant-specialists.ts
/**
 * 12 Especialistas de Direção/Momento + Controle Aleatório (somente sombra) +
 * Roteador de Regime opcional + Consenso de Duração para Micro-Contratos +
 * Árbitro por score com rodízio em empate e abstenção em conflito de direção.
 *
 * Premissa operacional:
 * - Os especialistas decidem direção, momento e duração (5t–10t e 15s–600s) por critérios técnicos claros;
 * - NENHUM score é apresentado como probabilidade de ganho;
 * - Especialistas baseados em candles usam ESTRITAMENTE candles fechados;
 * - O Controle Aleatório roda apenas na sombra como benchmark nulo.
 */

import type { CandleData, DurationUnit, TickData } from '@/lib/types';

export type SpecialistId =
  | 'tick_streak'
  | 'impulse_exhaustion'
  | 'volatility_compression'
  | 'donchian_breakout'
  | 'micro_pullback'
  | 'level_rejection'
  | 'multi_scale_trend'
  | 'zscore_vwap_elastic'
  | 'hurst_entropy_pulse'
  | 'tick_cadence_burst'
  | 'atr_regime_shift'
  | 'micro_double_sweep'
  | 'random_control';

export type HorizonId =
  | '5t'
  | '7t'
  | '10t'
  | '15s'
  | '30s'
  | '60s'
  | '120s'
  | '180s'
  | '300s'
  | '600s';

export interface HorizonSpec {
  id: HorizonId;
  label: string;
  duration: number;
  unit: DurationUnit;
  ticksCount: number | null;
  durationSec: number | null;
}

export const ALL_HORIZONS: readonly HorizonSpec[] = [
  { id: '5t', label: '5 ticks', duration: 5, unit: 't', ticksCount: 5, durationSec: null },
  { id: '7t', label: '7 ticks', duration: 7, unit: 't', ticksCount: 7, durationSec: null },
  { id: '10t', label: '10 ticks', duration: 10, unit: 't', ticksCount: 10, durationSec: null },
  { id: '15s', label: '15s', duration: 15, unit: 's', ticksCount: null, durationSec: 15 },
  { id: '30s', label: '30s', duration: 30, unit: 's', ticksCount: null, durationSec: 30 },
  { id: '60s', label: '1m', duration: 60, unit: 's', ticksCount: null, durationSec: 60 },
  { id: '120s', label: '2m', duration: 2, unit: 'm', ticksCount: null, durationSec: 120 },
  { id: '180s', label: '3m', duration: 3, unit: 'm', ticksCount: null, durationSec: 180 },
  { id: '300s', label: '5m', duration: 5, unit: 'm', ticksCount: null, durationSec: 300 },
  { id: '600s', label: '10m', duration: 10, unit: 'm', ticksCount: null, durationSec: 600 },
] as const;

export const HORIZON_BY_ID: Record<HorizonId, HorizonSpec> = Object.fromEntries(
  ALL_HORIZONS.map((h) => [h.id, h])
) as Record<HorizonId, HorizonSpec>;

export type SpecialistDirection = 'CALL' | 'PUT';
export type SpecialistRegimeTag = 'DIRECIONAL' | 'REVERSAO' | 'NEUTRO';

export interface SpecialistDefinition {
  id: SpecialistId;
  name: string;
  shortName: string;
  description: string;
  regimeAffinity: 'directional' | 'reversion' | 'neutral';
  needsClosedCandles: boolean;
  shadowOnly: boolean;
  horizons: HorizonId[];
}

export const SPECIALIST_DEFINITIONS: readonly SpecialistDefinition[] = [
  {
    id: 'tick_streak',
    name: 'Sequência de Ticks',
    shortName: 'Seq. Ticks',
    description: 'Detecta sequências de k ticks consecutivos na mesma direção (fade padrão).',
    regimeAffinity: 'reversion',
    needsClosedCandles: false,
    shadowOnly: false,
    horizons: ['5t', '7t', '10t'],
  },
  {
    id: 'impulse_exhaustion',
    name: 'Exaustão de Impulso',
    shortName: 'Exaustão',
    description: 'Retorno de 10 ticks acima de Z-score limiar sem ER(30) extremo.',
    regimeAffinity: 'reversion',
    needsClosedCandles: false,
    shadowOnly: false,
    horizons: ['15s', '30s'],
  },
  {
    id: 'volatility_compression',
    name: 'Compressão de Volatilidade',
    shortName: 'Compressão',
    description: 'Dois candles 1m fechados em baixa amplitude seguidos de rompimento.',
    regimeAffinity: 'directional',
    needsClosedCandles: true,
    shadowOnly: false,
    horizons: ['15s', '30s', '60s'],
  },
  {
    id: 'donchian_breakout',
    name: 'Rompimento de Canal',
    shortName: 'Canal Donchian',
    description: 'Rompimento de canal Donchian em candles 1m fechados com ER(30) direcional.',
    regimeAffinity: 'directional',
    needsClosedCandles: true,
    shadowOnly: false,
    horizons: ['30s', '60s', '180s'],
  },
  {
    id: 'micro_pullback',
    name: 'Micro Pullback',
    shortName: 'Micro Pullback',
    description: 'Tendência em 60 ticks, recuo controlado de 5–10 ticks e retomada.',
    regimeAffinity: 'directional',
    needsClosedCandles: false,
    shadowOnly: false,
    horizons: ['30s', '60s', '180s'],
  },
  {
    id: 'level_rejection',
    name: 'Rejeição de Nível',
    shortName: 'Rejeição',
    description: 'Candle 1m fechado toca máxima/mínima recente e deixa pavio dominante.',
    regimeAffinity: 'reversion',
    needsClosedCandles: true,
    shadowOnly: false,
    horizons: ['60s', '180s', '300s'],
  },
  {
    id: 'multi_scale_trend',
    name: 'Tendência Multi-Escala',
    shortName: 'Multi-Escala',
    description: 'Alinhamento de EMAs em candles fechados de 1m e 5m com ER confirmado.',
    regimeAffinity: 'directional',
    needsClosedCandles: true,
    shadowOnly: false,
    horizons: ['180s', '300s', '600s'],
  },
  {
    id: 'zscore_vwap_elastic',
    name: 'Elástico Micro-Média',
    shortName: 'Elástico EWMA',
    description: 'Estiramento >= 2.1σ da EWMA-20 de ticks com desaceleração de passo → retorno elástico.',
    regimeAffinity: 'reversion',
    needsClosedCandles: false,
    shadowOnly: false,
    horizons: ['5t', '7t', '10t', '15s'],
  },
  {
    id: 'hurst_entropy_pulse',
    name: 'Pulso Entropia & Hurst',
    shortName: 'Entropia/Hurst',
    description: 'Baixa entropia binária H(24) + expoente de Hurst R/S(40) filtrando bolsões ordenados no ruído.',
    regimeAffinity: 'neutral',
    needsClosedCandles: false,
    shadowOnly: false,
    horizons: ['15s', '30s', '60s'],
  },
  {
    id: 'tick_cadence_burst',
    name: 'Aceleração de Cadência',
    shortName: 'Cadência Burst',
    description: 'Rajada de ritmo/amplitude normalizada do ativo + desequilíbrio direcional >= 75% em 8 ticks.',
    regimeAffinity: 'directional',
    needsClosedCandles: false,
    shadowOnly: false,
    horizons: ['5t', '7t', '10t'],
  },
  {
    id: 'atr_regime_shift',
    name: 'Virada de Regime ATR',
    shortName: 'Virada ATR',
    description: 'Transição ATR(5)/ATR(20) de compressão para expansão com corpo forte em candles 1m fechados.',
    regimeAffinity: 'directional',
    needsClosedCandles: true,
    shadowOnly: false,
    horizons: ['30s', '60s', '120s', '180s'],
  },
  {
    id: 'micro_double_sweep',
    name: 'Varredura Dupla (Stop-Hunt)',
    shortName: 'Stop-Hunt',
    description: 'Varredura além da máxima/mínima de 40 ticks que falha em 2–5 ticks e fecha de volta na faixa.',
    regimeAffinity: 'reversion',
    needsClosedCandles: false,
    shadowOnly: false,
    horizons: ['15s', '30s', '60s'],
  },
  {
    id: 'random_control',
    name: 'Controle Aleatório',
    shortName: 'Controle (Nulo)',
    description: 'Referência nula na sombra (~3,5% dos ticks, 50/50 CALL/PUT). Nunca opera.',
    regimeAffinity: 'neutral',
    needsClosedCandles: false,
    shadowOnly: true,
    horizons: ['5t', '7t', '10t', '15s', '30s', '60s', '120s', '180s', '300s', '600s'],
  },
] as const;

export const SPECIALIST_BY_ID: Record<SpecialistId, SpecialistDefinition> = Object.fromEntries(
  SPECIALIST_DEFINITIONS.map((s) => [s.id, s])
) as Record<SpecialistId, SpecialistDefinition>;

export interface SpecialistParamBounds {
  tickStreakK: { min: number; max: number; step: number };
  impulseZThreshold: { min: number; max: number; step: number };
  compressionPercentile: { min: number; max: number; step: number };
  donchianPeriod: { min: number; max: number; step: number };
  erMin: { min: number; max: number; step: number };
  levelWickRatio: { min: number; max: number; step: number };
  elasticZMin: { min: number; max: number; step: number };
  entropyMax: { min: number; max: number; step: number };
  cadenceImbalanceMin: { min: number; max: number; step: number };
  atrShiftRatioMin: { min: number; max: number; step: number };
  sweepSigmaMin: { min: number; max: number; step: number };
}

export const SPECIALIST_PARAM_BOUNDS: SpecialistParamBounds = {
  tickStreakK: { min: 4, max: 7, step: 1 },
  impulseZThreshold: { min: 1.5, max: 3.0, step: 0.15 },
  compressionPercentile: { min: 15, max: 35, step: 3 },
  donchianPeriod: { min: 10, max: 30, step: 2 },
  erMin: { min: 0.25, max: 0.55, step: 0.03 },
  levelWickRatio: { min: 0.50, max: 0.75, step: 0.03 },
  elasticZMin: { min: 1.7, max: 3.0, step: 0.15 },
  entropyMax: { min: 0.65, max: 0.90, step: 0.03 },
  cadenceImbalanceMin: { min: 0.625, max: 0.875, step: 0.0625 },
  atrShiftRatioMin: { min: 1.05, max: 1.50, step: 0.05 },
  sweepSigmaMin: { min: 0.35, max: 1.15, step: 0.10 },
};

export interface SpecialistParams {
  tickStreakK: number;
  tickStreakMode: 'fade' | 'follow';
  impulseZThreshold: number;
  compressionPercentile: number;
  donchianPeriod: number;
  donchianErMin: number;
  microPullbackErMin: number;
  levelWickRatio: number;
  multiScaleErMin: number;
  elasticZMin: number;
  entropyMax: number;
  cadenceImbalanceMin: number;
  atrShiftRatioMin: number;
  sweepSigmaMin: number;
}

export const DEFAULT_SPECIALIST_PARAMS: SpecialistParams = {
  tickStreakK: 5,
  tickStreakMode: 'fade',
  impulseZThreshold: 2.0,
  compressionPercentile: 25,
  donchianPeriod: 15,
  donchianErMin: 0.35,
  microPullbackErMin: 0.38,
  levelWickRatio: 0.60,
  multiScaleErMin: 0.35,
  elasticZMin: 2.1,
  entropyMax: 0.80,
  cadenceImbalanceMin: 0.75,
  atrShiftRatioMin: 1.15,
  sweepSigmaMin: 0.55,
};

export interface SpecialistSignal {
  specialistId: SpecialistId;
  name: string;
  triggered: boolean;
  direction: SpecialistDirection | null;
  score: number;
  horizons: HorizonId[];
  shadowOnly: boolean;
  blockedByRegime: boolean;
  dataReady: boolean;
  reason: string;
  metrics?: Record<string, number>;
}

export interface RegimeRouterState {
  enabled: boolean;
  regime: SpecialistRegimeTag;
  er60: number;
  vr4: number;
  dataReady: boolean;
  reason: string;
}

export interface ConsensusHorizonResult {
  recommendedHorizonId: HorizonId | null;
  candidateHorizons: HorizonId[];
  horizonScores: Partial<Record<HorizonId, number>>;
  rationale: string;
}

export interface SpecialistArbiterDecision {
  winner: SpecialistSignal | null;
  abstained: boolean;
  reason: string;
  nextRoundRobinCursor: number;
  activeCandidatesCount: number;
}

export interface AllSpecialistsEvaluation {
  symbol: string;
  epoch: number;
  regime: RegimeRouterState;
  signals: SpecialistSignal[];
  arbiter: SpecialistArbiterDecision;
  consensusHorizon: ConsensusHorizonResult;
  closed1mCount: number;
  closed5mCount: number;
}

export function computeKaufmanER(values: number[], period: number): number {
  if (values.length < period + 1 || period <= 0) return 0;
  const startIdx = values.length - 1 - period;
  const netChange = Math.abs(values[values.length - 1] - values[startIdx]);
  let pathLen = 0;
  for (let i = startIdx + 1; i < values.length; i++) {
    pathLen += Math.abs(values[i] - values[i - 1]);
  }
  if (pathLen <= 1e-12) return 0;
  return Math.min(1, Math.max(0, netChange / pathLen));
}

export function computeVarianceRatio(values: number[], q = 4, lookback = 60): number {
  if (values.length < Math.max(lookback, q * 4) + 1) return 1;
  const slice = values.slice(-(lookback + 1));
  const r1: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    r1.push(slice[i] - slice[i - 1]);
  }
  const rq: number[] = [];
  for (let i = q; i < slice.length; i++) {
    rq.push(slice[i] - slice[i - q]);
  }
  if (r1.length < 4 || rq.length < 4) return 1;
  const mean1 = r1.reduce((a, b) => a + b, 0) / r1.length;
  const var1 = r1.reduce((acc, v) => acc + (v - mean1) ** 2, 0) / (r1.length - 1);
  if (var1 <= 1e-14) return 1;
  const meanQ = rq.reduce((a, b) => a + b, 0) / rq.length;
  const varQ = rq.reduce((acc, v) => acc + (v - meanQ) ** 2, 0) / (rq.length - 1);
  return varQ / (q * var1);
}

export function computePercentileRank(values: number[], target: number): number {
  if (values.length === 0) return 50;
  let belowOrEqual = 0;
  for (const v of values) {
    if (v <= target) belowOrEqual++;
  }
  return (belowOrEqual / values.length) * 100;
}

export function computeEMA(values: number[], period: number): number[] {
  if (values.length === 0 || period <= 0) return [];
  const k = 2 / (period + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i++) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

export function getClosedCandles(
  candles: CandleData[],
  referenceEpochSec?: number,
  granularitySec = 60
): CandleData[] {
  if (!candles || candles.length === 0) return [];
  const sorted = [...candles].sort((a, b) => a.epoch - b.epoch);
  if (typeof referenceEpochSec === 'number' && Number.isFinite(referenceEpochSec)) {
    return sorted.filter((c) => c.epoch + granularitySec <= referenceEpochSec);
  }
  return sorted.slice(0, -1);
}

export function aggregateClosed5mCandles(closed1mCandles: CandleData[]): CandleData[] {
  if (closed1mCandles.length < 5) return [];
  const buckets = new Map<number, CandleData[]>();
  for (const c of closed1mCandles) {
    const bucketEpoch = Math.floor(c.epoch / 300) * 300;
    const list = buckets.get(bucketEpoch);
    if (list) {
      list.push(c);
    } else {
      buckets.set(bucketEpoch, [c]);
    }
  }
  const result: CandleData[] = [];
  const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  for (const bucketEpoch of sortedKeys) {
    const group = buckets.get(bucketEpoch)!;
    const uniqueEpochs = new Set(group.map((g) => g.epoch));
    if (uniqueEpochs.size < 5) continue;
    const ordered = [...group].sort((a, b) => a.epoch - b.epoch);
    result.push({
      epoch: bucketEpoch,
      open: ordered[0].open,
      high: Math.max(...ordered.map((g) => g.high)),
      low: Math.min(...ordered.map((g) => g.low)),
      close: ordered[ordered.length - 1].close,
      volume: ordered.reduce((acc, g) => acc + (g.volume ?? 0), 0),
    });
  }
  return result;
}

export function evaluateRegimeRouter(
  ticks: TickData[],
  enabled: boolean
): RegimeRouterState {
  if (ticks.length < 65) {
    return {
      enabled,
      regime: 'NEUTRO',
      er60: 0,
      vr4: 1,
      dataReady: false,
      reason: `Aguardando histórico de ticks (${ticks.length}/65).`,
    };
  }
  const quotes = ticks.map((t) => t.price);
  const er60 = computeKaufmanER(quotes, 60);
  const vr4 = computeVarianceRatio(quotes, 4, 60);

  let regime: SpecialistRegimeTag = 'NEUTRO';
  let reason = `Regime neutro (ER60=${er60.toFixed(2)}, VR4=${vr4.toFixed(2)}).`;

  if (er60 >= 0.48 || (er60 >= 0.35 && vr4 >= 1.05)) {
    regime = 'DIRECIONAL';
    reason = `Regime direcional (ER60=${er60.toFixed(2)}, VR4=${vr4.toFixed(2)}).`;
  } else if (er60 <= 0.25 && vr4 <= 0.92) {
    regime = 'REVERSAO';
    reason = `Regime de reversão (ER60=${er60.toFixed(2)}, VR4=${vr4.toFixed(2)}).`;
  }

  return {
    enabled,
    regime,
    er60: Number(er60.toFixed(4)),
    vr4: Number(vr4.toFixed(4)),
    dataReady: true,
    reason,
  };
}

function isBlockedByRegimeRouter(
  def: SpecialistDefinition,
  regime: RegimeRouterState
): boolean {
  if (!regime.enabled || !regime.dataReady || def.shadowOnly) return false;
  if (regime.regime === 'DIRECIONAL' && def.regimeAffinity === 'reversion') return true;
  if (regime.regime === 'REVERSAO' && def.regimeAffinity === 'directional') return true;
  return false;
}

function clampScore(v: number): number {
  return Math.round(Math.max(0, Math.min(100, v)));
}

function buildIdleSignal(
  def: SpecialistDefinition,
  dataReady: boolean,
  reason: string,
  blockedByRegime = false,
  metrics?: Record<string, number>
): SpecialistSignal {
  return {
    specialistId: def.id,
    name: def.name,
    triggered: false,
    direction: null,
    score: 0,
    horizons: def.horizons,
    shadowOnly: def.shadowOnly,
    blockedByRegime,
    dataReady,
    reason,
    metrics,
  };
}

export function evaluateTickStreakSpecialist(
  ticks: TickData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.tick_streak;
  const k = Math.max(4, Math.min(7, Math.round(params.tickStreakK)));
  if (ticks.length < k + 2) {
    return buildIdleSignal(def, false, `Aguardando ticks (${ticks.length}/${k + 2}).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);

  let upStreak = 0;
  let downStreak = 0;
  for (let i = ticks.length - 1; i > 0; i--) {
    const diff = ticks[i].price - ticks[i - 1].price;
    if (diff > 0) {
      if (downStreak > 0) break;
      upStreak++;
    } else if (diff < 0) {
      if (upStreak > 0) break;
      downStreak++;
    } else {
      break;
    }
  }

  const streakLen = Math.max(upStreak, downStreak);
  const streakDir: SpecialistDirection | null =
    upStreak >= k ? 'CALL' : downStreak >= k ? 'PUT' : null;

  if (!streakDir) {
    return buildIdleSignal(
      def,
      true,
      `Sequência atual: ${streakLen}/${k} ticks.`,
      blocked,
      { streakLen, k }
    );
  }

  const direction: SpecialistDirection =
    params.tickStreakMode === 'follow'
      ? streakDir
      : streakDir === 'CALL'
      ? 'PUT'
      : 'CALL';

  const score = clampScore(58 + (streakLen - k) * 9 + (k - 4) * 3);
  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Sequência ${streakLen} ticks (${direction}) filtrada pelo Roteador (${regime.regime}).`
      : `Sequência de ${streakLen} ticks consecutivos → ${params.tickStreakMode === 'fade' ? 'fade' : 'seguir'} ${direction} (score ${score}).`,
    metrics: { streakLen, k },
  };
}

export function evaluateImpulseExhaustionSpecialist(
  ticks: TickData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.impulse_exhaustion;
  if (ticks.length < 130) {
    return buildIdleSignal(def, false, `Aguardando 130 ticks (${ticks.length}/130).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);
  const quotes = ticks.map((t) => t.price);

  const returns10: number[] = [];
  const startIdx = Math.max(10, quotes.length - 120);
  for (let i = startIdx; i < quotes.length; i++) {
    returns10.push(quotes[i] - quotes[i - 10]);
  }
  const currentRet10 = returns10[returns10.length - 1];
  const prevReturns = returns10.slice(0, -1);
  const mean = prevReturns.reduce((a, b) => a + b, 0) / prevReturns.length;
  const variance =
    prevReturns.reduce((acc, v) => acc + (v - mean) ** 2, 0) / Math.max(1, prevReturns.length - 1);
  const std = Math.sqrt(variance);
  const z10 = std > 1e-12 ? (currentRet10 - mean) / std : 0;

  const erHistory: number[] = [];
  const erStart = Math.max(31, quotes.length - 80);
  for (let i = erStart; i <= quotes.length; i++) {
    erHistory.push(computeKaufmanER(quotes.slice(0, i), 30));
  }
  const currentEr30 = erHistory[erHistory.length - 1];
  const erPercentile = computePercentileRank(erHistory.slice(0, -1), currentEr30);

  const absZ = Math.abs(z10);
  const zMin = params.impulseZThreshold;
  const triggeredCondition = absZ >= zMin && erPercentile <= 90;

  if (!triggeredCondition) {
    return buildIdleSignal(
      def,
      true,
      `Z(10)=${z10.toFixed(2)} (limiar ±${zMin.toFixed(2)}), ER30 p${Math.round(erPercentile)}.`,
      blocked,
      { z10: Number(z10.toFixed(3)), er30: Number(currentEr30.toFixed(3)), erPercentile: Math.round(erPercentile) }
    );
  }

  const direction: SpecialistDirection = z10 > 0 ? 'PUT' : 'CALL';
  const score = clampScore(58 + (absZ - zMin) * 18 + (90 - erPercentile) * 0.15);

  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Exaustão Z(10)=${z10.toFixed(2)} filtrada pelo Roteador (${regime.regime}).`
      : `Impulso extremo Z(10)=${z10.toFixed(2)} com ER30 p${Math.round(erPercentile)} → ${direction} (score ${score}).`,
    metrics: { z10: Number(z10.toFixed(3)), er30: Number(currentEr30.toFixed(3)), erPercentile: Math.round(erPercentile) },
  };
}

export function evaluateVolatilityCompressionSpecialist(
  closed1m: CandleData[],
  latestTick: TickData | null,
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.volatility_compression;
  if (closed1m.length < 32 || !latestTick) {
    return buildIdleSignal(def, false, `Aguardando 32 candles 1m fechados (${closed1m.length}/32).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);

  const window30 = closed1m.slice(-30);
  const trueRanges = window30.map((c, idx) => {
    const prevClose = idx > 0 ? window30[idx - 1].close : c.open;
    return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  });

  const trLast1 = trueRanges[trueRanges.length - 1];
  const trLast2 = trueRanges[trueRanges.length - 2];
  const baselineTr = trueRanges.slice(0, -2);
  const pct1 = computePercentileRank(baselineTr, trLast1);
  const pct2 = computePercentileRank(baselineTr, trLast2);

  const isCompressed =
    pct1 <= params.compressionPercentile && pct2 <= params.compressionPercentile;
  const lastClosed = closed1m[closed1m.length - 1];

  let direction: SpecialistDirection | null = null;
  if (isCompressed) {
    if (latestTick.price > lastClosed.high) direction = 'CALL';
    else if (latestTick.price < lastClosed.low) direction = 'PUT';
  }

  if (!direction) {
    return buildIdleSignal(
      def,
      true,
      isCompressed
        ? `Compressão ativa (p${Math.round(pct1)}/p${Math.round(pct2)}), aguardando rompimento.`
        : `Sem compressão (TR p${Math.round(pct1)}/p${Math.round(pct2)} > p${params.compressionPercentile}).`,
      blocked,
      { pct1: Math.round(pct1), pct2: Math.round(pct2) }
    );
  }

  const compressionTightness = Math.max(0, params.compressionPercentile - Math.max(pct1, pct2));
  const score = clampScore(60 + compressionTightness * 1.2);

  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Compressão + rompimento ${direction} filtrado pelo Roteador (${regime.regime}).`
      : `Compressão (p${Math.round(pct1)}/p${Math.round(pct2)}) rompida em ${direction} (score ${score}).`,
    metrics: { pct1: Math.round(pct1), pct2: Math.round(pct2) },
  };
}

export function evaluateDonchianBreakoutSpecialist(
  closed1m: CandleData[],
  latestTick: TickData | null,
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.donchian_breakout;
  const period = Math.max(10, Math.min(30, Math.round(params.donchianPeriod)));
  const minCandles = Math.max(period + 2, 32);
  if (closed1m.length < minCandles) {
    return buildIdleSignal(def, false, `Aguardando ${minCandles} candles 1m fechados (${closed1m.length}/${minCandles}).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);

  const lastClosed = closed1m[closed1m.length - 1];
  const channelWindow = closed1m.slice(-(period + 1), -1);
  const channelHigh = Math.max(...channelWindow.map((c) => c.high));
  const channelLow = Math.min(...channelWindow.map((c) => c.low));

  const closes = closed1m.map((c) => c.close);
  const er30 = computeKaufmanER(closes, 30);

  const probePrice = latestTick ? latestTick.price : lastClosed.close;
  let direction: SpecialistDirection | null = null;
  if (er30 >= params.donchianErMin) {
    if (lastClosed.close > channelHigh || probePrice > channelHigh) direction = 'CALL';
    else if (lastClosed.close < channelLow || probePrice < channelLow) direction = 'PUT';
  }

  if (!direction) {
    return buildIdleSignal(
      def,
      true,
      `Canal ${period}m [${channelLow.toFixed(2)}, ${channelHigh.toFixed(2)}], ER30=${er30.toFixed(2)}.`,
      blocked,
      { er30: Number(er30.toFixed(3)), period }
    );
  }

  const score = clampScore(58 + (er30 - params.donchianErMin) * 75);
  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Rompimento Donchian(${period}) ${direction} filtrado pelo Roteador (${regime.regime}).`
      : `Rompimento Donchian(${period}) em ${direction} com ER30=${er30.toFixed(2)} (score ${score}).`,
    metrics: { er30: Number(er30.toFixed(3)), period },
  };
}

export function evaluateMicroPullbackSpecialist(
  ticks: TickData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.micro_pullback;
  if (ticks.length < 75) {
    return buildIdleSignal(def, false, `Aguardando 75 ticks (${ticks.length}/75).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);
  const quotes = ticks.map((t) => t.price);

  const preResume = quotes.slice(0, -1);
  const er60 = computeKaufmanER(preResume, 60);
  const trendChange = preResume[preResume.length - 1] - preResume[preResume.length - 61];
  const trendDir: SpecialistDirection = trendChange >= 0 ? 'CALL' : 'PUT';

  if (er60 < params.microPullbackErMin || Math.abs(trendChange) <= 1e-12) {
    return buildIdleSignal(
      def,
      true,
      `ER60=${er60.toFixed(2)} abaixo de ${params.microPullbackErMin.toFixed(2)}.`,
      blocked,
      { er60: Number(er60.toFixed(3)) }
    );
  }

  const stepReturns: number[] = [];
  for (let i = quotes.length - 60; i < quotes.length; i++) {
    stepReturns.push(quotes[i] - quotes[i - 1]);
  }
  const meanStep = stepReturns.reduce((a, b) => a + b, 0) / stepReturns.length;
  const sigma = Math.sqrt(
    stepReturns.reduce((acc, r) => acc + (r - meanStep) ** 2, 0) / Math.max(1, stepReturns.length - 1)
  );
  if (sigma <= 1e-12) {
    return buildIdleSignal(def, true, 'Volatilidade de tick nula.', blocked);
  }

  const lastStep = quotes[quotes.length - 1] - quotes[quotes.length - 2];
  const resumed = trendDir === 'CALL' ? lastStep > 0 : lastStep < 0;
  if (!resumed) {
    return buildIdleSignal(def, true, `Sem tick de retomada em ${trendDir}.`, blocked, {
      er60: Number(er60.toFixed(3)),
    });
  }

  let matchedPullbackLen = 0;
  let matchedNormalizedDepth = 0;
  for (let len = 5; len <= 10; len++) {
    const startVal = preResume[preResume.length - 1 - len];
    const endVal = preResume[preResume.length - 1];
    const pbMove = trendDir === 'CALL' ? startVal - endVal : endVal - startVal;
    const expectedScale = sigma * Math.sqrt(len);
    const normDepth = expectedScale > 0 ? pbMove / expectedScale : 0;
    if (normDepth >= 0.5 && normDepth <= 1.5) {
      matchedPullbackLen = len;
      matchedNormalizedDepth = normDepth;
      break;
    }
  }

  if (matchedPullbackLen === 0) {
    return buildIdleSignal(
      def,
      true,
      `Tendência ${trendDir} (ER60=${er60.toFixed(2)}), sem recuo 0,5–1,5σ.`,
      blocked,
      { er60: Number(er60.toFixed(3)) }
    );
  }

  const score = clampScore(60 + (er60 - params.microPullbackErMin) * 65 + (1 - Math.abs(matchedNormalizedDepth - 1)) * 12);
  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction: trendDir,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Micro Pullback ${trendDir} filtrado pelo Roteador (${regime.regime}).`
      : `Recuo de ${matchedPullbackLen}t (${matchedNormalizedDepth.toFixed(2)}σ) com retomada ${trendDir} (score ${score}).`,
    metrics: {
      er60: Number(er60.toFixed(3)),
      pullbackLen: matchedPullbackLen,
      normDepth: Number(matchedNormalizedDepth.toFixed(2)),
    },
  };
}

export function evaluateLevelRejectionSpecialist(
  closed1m: CandleData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.level_rejection;
  if (closed1m.length < 32) {
    return buildIdleSignal(def, false, `Aguardando 32 candles 1m fechados (${closed1m.length}/32).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);

  const last = closed1m[closed1m.length - 1];
  const refWindow = closed1m.slice(-31, -1);
  const refHigh = Math.max(...refWindow.map((c) => c.high));
  const refLow = Math.min(...refWindow.map((c) => c.low));

  const range = last.high - last.low;
  if (range <= 1e-12) {
    return buildIdleSignal(def, true, 'Candle fechado sem amplitude.', blocked);
  }

  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;
  const upperRatio = upperWick / range;
  const lowerRatio = lowerWick / range;

  const touchedResistance = last.high >= refHigh && last.close < refHigh;
  const touchedSupport = last.low <= refLow && last.close > refLow;

  let direction: SpecialistDirection | null = null;
  let dominantRatio = 0;

  if (touchedResistance && upperRatio >= params.levelWickRatio) {
    direction = 'PUT';
    dominantRatio = upperRatio;
  } else if (touchedSupport && lowerRatio >= params.levelWickRatio) {
    direction = 'CALL';
    dominantRatio = lowerRatio;
  }

  if (!direction) {
    return buildIdleSignal(
      def,
      true,
      `Sem rejeição em nível 30m (pavio sup ${(upperRatio * 100).toFixed(0)}%, inf ${(lowerRatio * 100).toFixed(0)}%).`,
      blocked,
      { upperRatio: Number(upperRatio.toFixed(2)), lowerRatio: Number(lowerRatio.toFixed(2)) }
    );
  }

  const score = clampScore(58 + (dominantRatio - params.levelWickRatio) * 110);
  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Rejeição de nível ${direction} filtrada pelo Roteador (${regime.regime}).`
      : `Rejeição de ${direction === 'PUT' ? 'resistência' : 'suporte'} com pavio ${(dominantRatio * 100).toFixed(0)}% (score ${score}).`,
    metrics: { dominantRatio: Number(dominantRatio.toFixed(3)) },
  };
}

export function evaluateMultiScaleTrendSpecialist(
  closed1m: CandleData[],
  closed5m: CandleData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.multi_scale_trend;
  if (closed1m.length < 32 || closed5m.length < 22) {
    return buildIdleSignal(
      def,
      false,
      `Aguardando candles fechados (1m: ${closed1m.length}/32, 5m: ${closed5m.length}/22).`
    );
  }
  const blocked = isBlockedByRegimeRouter(def, regime);

  const closes1m = closed1m.map((c) => c.close);
  const closes5m = closed5m.map((c) => c.close);

  const emaFast1m = computeEMA(closes1m, 9);
  const emaSlow1m = computeEMA(closes1m, 21);
  const emaFast5m = computeEMA(closes5m, 8);
  const emaSlow5m = computeEMA(closes5m, 21);

  const f1 = emaFast1m[emaFast1m.length - 1];
  const s1 = emaSlow1m[emaSlow1m.length - 1];
  const f5 = emaFast5m[emaFast5m.length - 1];
  const s5 = emaSlow5m[emaSlow5m.length - 1];
  const er1m = computeKaufmanER(closes1m, 30);

  const alignedUp = f1 > s1 && f5 > s5 && closes1m[closes1m.length - 1] > f1;
  const alignedDown = f1 < s1 && f5 < s5 && closes1m[closes1m.length - 1] < f1;

  let direction: SpecialistDirection | null = null;
  if (er1m >= params.multiScaleErMin) {
    if (alignedUp) direction = 'CALL';
    else if (alignedDown) direction = 'PUT';
  }

  if (!direction) {
    return buildIdleSignal(
      def,
      true,
      `1m/5m sem alinhamento confirmado (ER1m=${er1m.toFixed(2)}).`,
      blocked,
      { er1m: Number(er1m.toFixed(3)) }
    );
  }

  const score = clampScore(60 + (er1m - params.multiScaleErMin) * 75);
  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Tendência 1m+5m ${direction} filtrada pelo Roteador (${regime.regime}).`
      : `EMAs 1m e 5m alinhadas em ${direction} com ER1m=${er1m.toFixed(2)} (score ${score}).`,
    metrics: { er1m: Number(er1m.toFixed(3)) },
  };
}

export function evaluateZScoreVwapElasticSpecialist(
  ticks: TickData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.zscore_vwap_elastic;
  if (ticks.length < 40) {
    return buildIdleSignal(def, false, `Aguardando 40 ticks (${ticks.length}/40).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);
  const quotes = ticks.slice(-60).map((t) => t.price);
  const ewma = computeEMA(quotes, 20);
  const residuals: number[] = [];
  for (let i = 10; i < quotes.length; i++) {
    residuals.push(quotes[i] - ewma[i]);
  }
  const currentResid = residuals[residuals.length - 1];
  const prevResiduals = residuals.slice(0, -1);
  const meanR = prevResiduals.reduce((a, b) => a + b, 0) / Math.max(1, prevResiduals.length);
  const varianceR =
    prevResiduals.reduce((acc, v) => acc + (v - meanR) ** 2, 0) / Math.max(1, prevResiduals.length - 1);
  const sigmaR = Math.sqrt(varianceR);
  const zStretch = sigmaR > 1e-12 ? (currentResid - meanR) / sigmaR : 0;

  // Verifica desaceleração de passo nos últimos 5 ticks (perda de tração do estiramento)
  const steps: number[] = [];
  for (let i = quotes.length - 5; i < quotes.length; i++) {
    steps.push(quotes[i] - quotes[i - 1]);
  }
  const lastStep = steps[steps.length - 1];
  const priorPeakStep = Math.max(...steps.slice(0, -1).map((s) => Math.abs(s)), 1e-12);
  const decelerated =
    Math.abs(lastStep) <= priorPeakStep * 0.45 ||
    (zStretch > 0 && lastStep <= 0) ||
    (zStretch < 0 && lastStep >= 0);

  const absZ = Math.abs(zStretch);
  const zMin = params.elasticZMin;

  if (absZ < zMin || !decelerated) {
    return buildIdleSignal(
      def,
      true,
      `Estiramento EWMA Z=${zStretch.toFixed(2)} (limiar ±${zMin.toFixed(2)})${decelerated ? ', desacelerado' : ', ainda acelerando'}.`,
      blocked,
      { zStretch: Number(zStretch.toFixed(3)), decelerated: decelerated ? 1 : 0 }
    );
  }

  const direction: SpecialistDirection = zStretch > 0 ? 'PUT' : 'CALL';
  const score = clampScore(60 + (absZ - zMin) * 20 + (Math.abs(lastStep) <= priorPeakStep * 0.25 ? 6 : 0));

  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Elástico EWMA Z=${zStretch.toFixed(2)} filtrado pelo Roteador (${regime.regime}).`
      : `Estiramento EWMA-20 Z=${zStretch.toFixed(2)} com desaceleração → retorno elástico ${direction} (score ${score}).`,
    metrics: { zStretch: Number(zStretch.toFixed(3)) },
  };
}

export function evaluateHurstEntropyPulseSpecialist(
  ticks: TickData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.hurst_entropy_pulse;
  if (ticks.length < 48) {
    return buildIdleSignal(def, false, `Aguardando 48 ticks (${ticks.length}/48).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);
  const slice = ticks.slice(-45).map((t) => t.price);

  // Entropia de Shannon binária dos últimos 24 passos direcionais (0 = ordem total, 1 = ruído 50/50)
  let ups = 0;
  let downs = 0;
  for (let i = slice.length - 24; i < slice.length; i++) {
    const d = slice[i] - slice[i - 1];
    if (d > 0) ups++;
    else if (d < 0) downs++;
  }
  const nonZero = ups + downs;
  if (nonZero < 12) {
    return buildIdleSignal(def, true, 'Ticks estacionários sem variação suficiente.', blocked);
  }
  const pUp = ups / nonZero;
  const pDown = downs / nonZero;
  const entropy =
    -(pUp > 0 ? pUp * Math.log2(pUp) : 0) - (pDown > 0 ? pDown * Math.log2(pDown) : 0);

  // Expoente de Hurst generalizado H(2) comparando escala q=8 passos vs 1 passo nos últimos 40 ticks
  // Passeio aleatório ≈ 0.50 · Persistente > 0.57 · Anti-persistente < 0.43
  const qLag = 8;
  const startIdx = slice.length - 41;
  let sumSq1 = 0;
  let count1 = 0;
  for (let i = startIdx + 1; i < slice.length; i++) {
    const d1 = slice[i] - slice[i - 1];
    sumSq1 += d1 * d1;
    count1++;
  }
  let sumSqQ = 0;
  let countQ = 0;
  for (let i = startIdx + qLag; i < slice.length; i++) {
    const dq = slice[i] - slice[i - qLag];
    sumSqQ += dq * dq;
    countQ++;
  }
  const rms1 = count1 > 0 ? Math.sqrt(sumSq1 / count1) : 0;
  const rmsQ = countQ > 0 ? Math.sqrt(sumSqQ / countQ) : 0;
  const ratioH = rms1 > 1e-12 ? Math.max(1e-6, rmsQ / rms1) : Math.sqrt(qLag);
  const hurst = Math.max(0.1, Math.min(0.95, Math.log(ratioH) / Math.log(qLag)));
  const netMove24 = slice[slice.length - 1] - slice[slice.length - 25];

  let direction: SpecialistDirection | null = null;
  let modeLabel = '';

  if (entropy <= params.entropyMax && Math.abs(netMove24) > 1e-12) {
    if (hurst >= 0.57) {
      direction = netMove24 > 0 ? 'CALL' : 'PUT';
      modeLabel = 'persistência';
    } else if (hurst <= 0.43) {
      direction = netMove24 > 0 ? 'PUT' : 'CALL';
      modeLabel = 'anti-persistência';
    }
  }

  if (!direction) {
    return buildIdleSignal(
      def,
      true,
      `Entropia H=${entropy.toFixed(2)} (máx ${params.entropyMax.toFixed(2)}), Hurst=${hurst.toFixed(2)}.`,
      blocked,
      { entropy: Number(entropy.toFixed(3)), hurst: Number(hurst.toFixed(3)) }
    );
  }

  const orderGain = Math.max(0, params.entropyMax - entropy) * 55;
  const hurstGain = Math.abs(hurst - 0.5) * 85;
  const score = clampScore(58 + orderGain + hurstGain);

  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Pulso Entropia/Hurst filtrado pelo Roteador (${regime.regime}).`
      : `Bolsão ordenado H=${entropy.toFixed(2)} · Hurst=${hurst.toFixed(2)} (${modeLabel}) → ${direction} (score ${score}).`,
    metrics: { entropy: Number(entropy.toFixed(3)), hurst: Number(hurst.toFixed(3)) },
  };
}

export function evaluateTickCadenceBurstSpecialist(
  ticks: TickData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.tick_cadence_burst;
  if (ticks.length < 48) {
    return buildIdleSignal(def, false, `Aguardando 48 ticks (${ticks.length}/48).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);
  const recent = ticks.slice(-45);

  // Normaliza velocidade e amplitude pelo ritmo típico do próprio ativo (adapta 1s e R_)
  const allDt: number[] = [];
  const allAbsSteps: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    allDt.push(Math.max(0.1, recent[i].epoch - recent[i - 1].epoch));
    allAbsSteps.push(Math.abs(recent[i].price - recent[i - 1].price));
  }

  const baseDt = allDt.slice(0, -8);
  const curDt = allDt.slice(-8);
  const avgBaseDt = baseDt.reduce((a, b) => a + b, 0) / Math.max(1, baseDt.length);
  const avgCurDt = curDt.reduce((a, b) => a + b, 0) / Math.max(1, curDt.length);
  const speedRatio = avgCurDt > 0 ? avgBaseDt / avgCurDt : 1;

  const baseSteps = allAbsSteps.slice(0, -8);
  const curSteps = allAbsSteps.slice(-8);
  const avgBaseStep = baseSteps.reduce((a, b) => a + b, 0) / Math.max(1, baseSteps.length);
  const avgCurStep = curSteps.reduce((a, b) => a + b, 0) / Math.max(1, curSteps.length);
  const amplitudeRatio = avgBaseStep > 1e-12 ? avgCurStep / avgBaseStep : 1;

  let ups = 0;
  let downs = 0;
  for (let i = recent.length - 8; i < recent.length; i++) {
    const d = recent[i].price - recent[i - 1].price;
    if (d > 0) ups++;
    else if (d < 0) downs++;
  }
  const imbalance = Math.max(ups, downs) / 8;
  const burstStrength = Math.max(speedRatio, amplitudeRatio);

  const triggeredCond = imbalance >= params.cadenceImbalanceMin && burstStrength >= 1.25;
  if (!triggeredCond) {
    return buildIdleSignal(
      def,
      true,
      `Desequilíbrio ${(imbalance * 100).toFixed(0)}% (mín ${(params.cadenceImbalanceMin * 100).toFixed(0)}%), burst ${burstStrength.toFixed(2)}x.`,
      blocked,
      {
        imbalance: Number(imbalance.toFixed(3)),
        burstStrength: Number(burstStrength.toFixed(2)),
      }
    );
  }

  const direction: SpecialistDirection = ups > downs ? 'CALL' : 'PUT';
  const score = clampScore(58 + (imbalance - params.cadenceImbalanceMin) * 80 + (burstStrength - 1.25) * 20);

  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Cadência Burst ${direction} filtrada pelo Roteador (${regime.regime}).`
      : `Rajada normalizada ${burstStrength.toFixed(2)}x com ${Math.max(ups, downs)}/8 ticks em ${direction} (score ${score}).`,
    metrics: {
      imbalance: Number(imbalance.toFixed(3)),
      burstStrength: Number(burstStrength.toFixed(2)),
    },
  };
}

export function evaluateAtrRegimeShiftSpecialist(
  closed1m: CandleData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.atr_regime_shift;
  if (closed1m.length < 28) {
    return buildIdleSignal(def, false, `Aguardando 28 candles 1m fechados (${closed1m.length}/28).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);

  const slice = closed1m.slice(-26);
  const trs: number[] = slice.map((c, idx) => {
    const prevClose = idx > 0 ? slice[idx - 1].close : c.open;
    return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  });

  const meanArr = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / Math.max(1, arr.length);
  const atr20Now = meanArr(trs.slice(-20));
  const atr5Now = meanArr(trs.slice(-5));
  const atr20Prior = meanArr(trs.slice(0, 20));
  const atr5Prior = meanArr(trs.slice(-10, -5));

  const ratioNow = atr20Now > 1e-12 ? atr5Now / atr20Now : 1;
  const ratioPrior = atr20Prior > 1e-12 ? atr5Prior / atr20Prior : 1;

  const last = slice[slice.length - 1];
  const range = last.high - last.low;
  const body = Math.abs(last.close - last.open);
  const bodyRatio = range > 1e-12 ? body / range : 0;

  const shiftedFromCompression = ratioPrior <= 0.88 && ratioNow >= params.atrShiftRatioMin;
  const strongBody = bodyRatio >= 0.60 && last.close !== last.open;

  if (!shiftedFromCompression || !strongBody) {
    return buildIdleSignal(
      def,
      true,
      `ATR5/ATR20: ${ratioPrior.toFixed(2)} → ${ratioNow.toFixed(2)} (alvo ≥${params.atrShiftRatioMin.toFixed(2)}), corpo ${(bodyRatio * 100).toFixed(0)}%.`,
      blocked,
      {
        ratioPrior: Number(ratioPrior.toFixed(2)),
        ratioNow: Number(ratioNow.toFixed(2)),
        bodyRatio: Number(bodyRatio.toFixed(2)),
      }
    );
  }

  const direction: SpecialistDirection = last.close > last.open ? 'CALL' : 'PUT';
  const score = clampScore(60 + (ratioNow - params.atrShiftRatioMin) * 32 + (bodyRatio - 0.6) * 35);

  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Virada ATR ${direction} filtrada pelo Roteador (${regime.regime}).`
      : `Expansão ATR5/ATR20 (${ratioPrior.toFixed(2)}→${ratioNow.toFixed(2)}) com corpo ${(bodyRatio * 100).toFixed(0)}% em ${direction} (score ${score}).`,
    metrics: {
      ratioPrior: Number(ratioPrior.toFixed(2)),
      ratioNow: Number(ratioNow.toFixed(2)),
      bodyRatio: Number(bodyRatio.toFixed(2)),
    },
  };
}

export function evaluateMicroDoubleSweepSpecialist(
  ticks: TickData[],
  params: SpecialistParams,
  regime: RegimeRouterState
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.micro_double_sweep;
  if (ticks.length < 52) {
    return buildIdleSignal(def, false, `Aguardando 52 ticks (${ticks.length}/52).`);
  }
  const blocked = isBlockedByRegimeRouter(def, regime);
  const quotes = ticks.slice(-52).map((t) => t.price);

  // Faixa de referência = 40 ticks anteriores à janela de varredura dos últimos 5 ticks
  const refWindow = quotes.slice(0, -5);
  const sweepWindow = quotes.slice(-5);
  const refHigh = Math.max(...refWindow);
  const refLow = Math.min(...refWindow);

  const steps: number[] = [];
  for (let i = 1; i < refWindow.length; i++) {
    steps.push(refWindow[i] - refWindow[i - 1]);
  }
  const meanStep = steps.reduce((a, b) => a + b, 0) / Math.max(1, steps.length);
  const sigma = Math.sqrt(
    steps.reduce((acc, s) => acc + (s - meanStep) ** 2, 0) / Math.max(1, steps.length - 1)
  );
  if (sigma <= 1e-12) {
    return buildIdleSignal(def, true, 'Volatilidade de referência nula.', blocked);
  }

  const latest = sweepWindow[sweepWindow.length - 1];
  const sweepPeak = Math.max(...sweepWindow.slice(0, -1));
  const sweepTrough = Math.min(...sweepWindow.slice(0, -1));

  const highOvershootSigma = (sweepPeak - refHigh) / sigma;
  const lowOvershootSigma = (refLow - sweepTrough) / sigma;

  let direction: SpecialistDirection | null = null;
  let overshootSigma = 0;

  if (highOvershootSigma >= params.sweepSigmaMin && latest < refHigh) {
    direction = 'PUT';
    overshootSigma = highOvershootSigma;
  } else if (lowOvershootSigma >= params.sweepSigmaMin && latest > refLow) {
    direction = 'CALL';
    overshootSigma = lowOvershootSigma;
  }

  if (!direction) {
    return buildIdleSignal(
      def,
      true,
      `Sem varredura falhada (excesso sup ${Math.max(0, highOvershootSigma).toFixed(2)}σ, inf ${Math.max(0, lowOvershootSigma).toFixed(2)}σ).`,
      blocked,
      {
        highOvershootSigma: Number(Math.max(0, highOvershootSigma).toFixed(2)),
        lowOvershootSigma: Number(Math.max(0, lowOvershootSigma).toFixed(2)),
      }
    );
  }

  const score = clampScore(60 + (overshootSigma - params.sweepSigmaMin) * 24);
  return {
    specialistId: def.id,
    name: def.name,
    triggered: !blocked,
    direction,
    score: blocked ? 0 : score,
    horizons: def.horizons,
    shadowOnly: false,
    blockedByRegime: blocked,
    dataReady: true,
    reason: blocked
      ? `Varredura Dupla ${direction} filtrada pelo Roteador (${regime.regime}).`
      : `Varredura de ${overshootSigma.toFixed(2)}σ rejeitada de volta na faixa 40t → ${direction} (score ${score}).`,
    metrics: { overshootSigma: Number(overshootSigma.toFixed(2)) },
  };
}

export function evaluateRandomControlSpecialist(
  latestTick: TickData | null,
  fireProbability = 0.035
): SpecialistSignal {
  const def = SPECIALIST_BY_ID.random_control;
  if (!latestTick) {
    return buildIdleSignal(def, false, 'Sem tick ativo.');
  }
  const seedRaw = Math.floor(latestTick.epoch * 2654435761) ^ Math.round(latestTick.price * 10000);
  let x = (seedRaw || 1) >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  const u1 = (x >>> 0) / 4294967296;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  const u2 = (x >>> 0) / 4294967296;

  if (u1 >= fireProbability) {
    return buildIdleSignal(def, true, 'Controle aleatório em silêncio neste tick.');
  }

  const direction: SpecialistDirection = u2 < 0.5 ? 'CALL' : 'PUT';
  return {
    specialistId: def.id,
    name: def.name,
    triggered: true,
    direction,
    score: 50,
    horizons: def.horizons,
    shadowOnly: true,
    blockedByRegime: false,
    dataReady: true,
    reason: `Controle aleatório (sombra apenas) → ${direction}.`,
  };
}

/**
 * Calcula o consenso de duração (micro-contrato: 5t–10t ou 15s–600s) ponderado
 * pelo score de todos os especialistas ativos que concordam com a direção alvo.
 */
export function computeConsensusHorizon(
  signals: SpecialistSignal[],
  targetDirection?: SpecialistDirection | null,
  enabledSpecialists?: Partial<Record<SpecialistId, boolean>>
): ConsensusHorizonResult {
  const matching = signals.filter((s) => {
    if (s.shadowOnly || !s.triggered || !s.direction || s.blockedByRegime) return false;
    if (enabledSpecialists && enabledSpecialists[s.specialistId] === false) return false;
    if (targetDirection && s.direction !== targetDirection) return false;
    return true;
  });

  if (matching.length === 0) {
    return {
      recommendedHorizonId: null,
      candidateHorizons: [],
      horizonScores: {},
      rationale: 'Sem especialistas ativos para voto de duração.',
    };
  }

  const horizonScores: Partial<Record<HorizonId, number>> = {};
  for (const sig of matching) {
    const baseWeight = Math.max(1, sig.score);
    sig.horizons.forEach((hId, idx) => {
      // Leve preferência pelos horizontes primários de cada especialista (1.0, 0.92, 0.85...)
      const rankFactor = Math.max(0.75, 1 - idx * 0.08);
      horizonScores[hId] = Number(((horizonScores[hId] ?? 0) + baseWeight * rankFactor).toFixed(1));
    });
  }

  const ranked = (Object.entries(horizonScores) as [HorizonId, number][])
    .sort((a, b) => b[1] - a[1]);

  const candidateHorizons = ranked.slice(0, 3).map(([hId]) => hId);
  const recommendedHorizonId = candidateHorizons[0] ?? null;

  return {
    recommendedHorizonId,
    candidateHorizons,
    horizonScores,
    rationale: recommendedHorizonId
      ? `Duração consensual: ${HORIZON_BY_ID[recommendedHorizonId].label} (candidatos: ${candidateHorizons.join(', ')}) por ${matching.length} especialista(s).`
      : 'Sem consenso de duração.',
  };
}

export interface ArbitrateOptions {
  roundRobinCursor?: number;
  conflictMargin?: number;
  enabledSpecialists?: Partial<Record<SpecialistId, boolean>>;
}

export function arbitrateSpecialistSignals(
  signals: SpecialistSignal[],
  options?: ArbitrateOptions
): SpecialistArbiterDecision {
  const cursor = options?.roundRobinCursor ?? 0;
  const conflictMargin = options?.conflictMargin ?? 5;
  const enabledMap = options?.enabledSpecialists;

  const candidates = signals.filter((s) => {
    if (s.shadowOnly) return false;
    if (!s.triggered || !s.direction || s.blockedByRegime) return false;
    if (enabledMap && enabledMap[s.specialistId] === false) return false;
    return true;
  });

  if (candidates.length === 0) {
    return {
      winner: null,
      abstained: false,
      reason: 'Nenhum especialista disparou sinal neste ciclo.',
      nextRoundRobinCursor: cursor,
      activeCandidatesCount: 0,
    };
  }

  const bestCall = candidates
    .filter((c) => c.direction === 'CALL')
    .sort((a, b) => b.score - a.score)[0];
  const bestPut = candidates
    .filter((c) => c.direction === 'PUT')
    .sort((a, b) => b.score - a.score)[0];

  if (bestCall && bestPut && Math.abs(bestCall.score - bestPut.score) <= conflictMargin) {
    return {
      winner: null,
      abstained: true,
      reason: `Abstenção por conflito: ${bestCall.name} (CALL ${bestCall.score}) vs ${bestPut.name} (PUT ${bestPut.score}).`,
      nextRoundRobinCursor: cursor,
      activeCandidatesCount: candidates.length,
    };
  }

  const maxScore = Math.max(...candidates.map((c) => c.score));
  const tiedTop = candidates.filter((c) => c.score === maxScore);

  if (tiedTop.length === 1) {
    return {
      winner: tiedTop[0],
      abstained: false,
      reason: `Vencedor: ${tiedTop[0].name} (${tiedTop[0].direction}, score ${tiedTop[0].score}).`,
      nextRoundRobinCursor: cursor,
      activeCandidatesCount: candidates.length,
    };
  }

  const pickedIndex = ((cursor % tiedTop.length) + tiedTop.length) % tiedTop.length;
  const winner = tiedTop[pickedIndex];
  return {
    winner,
    abstained: false,
    reason: `Empate de score (${maxScore}) resolvido por rodízio: ${winner.name} (${winner.direction}).`,
    nextRoundRobinCursor: cursor + 1,
    activeCandidatesCount: candidates.length,
  };
}

export interface EvaluateAllSpecialistsInput {
  symbol: string;
  ticks: TickData[];
  candles1m: CandleData[];
  params?: SpecialistParams;
  regimeRouterEnabled?: boolean;
  roundRobinCursor?: number;
  conflictMargin?: number;
  enabledSpecialists?: Partial<Record<SpecialistId, boolean>>;
  referenceEpochSec?: number;
}

export function evaluateAllSpecialists(
  input: EvaluateAllSpecialistsInput
): AllSpecialistsEvaluation {
  const params = input.params ?? DEFAULT_SPECIALIST_PARAMS;
  const ticks = input.ticks ?? [];
  const latestTick = ticks.length > 0 ? ticks[ticks.length - 1] : null;
  const refEpoch = input.referenceEpochSec ?? latestTick?.epoch;

  const closed1m = getClosedCandles(input.candles1m ?? [], refEpoch, 60);
  const closed5m = aggregateClosed5mCandles(closed1m);
  const regime = evaluateRegimeRouter(ticks, Boolean(input.regimeRouterEnabled));

  const signals: SpecialistSignal[] = [
    evaluateTickStreakSpecialist(ticks, params, regime),
    evaluateImpulseExhaustionSpecialist(ticks, params, regime),
    evaluateVolatilityCompressionSpecialist(closed1m, latestTick, params, regime),
    evaluateDonchianBreakoutSpecialist(closed1m, latestTick, params, regime),
    evaluateMicroPullbackSpecialist(ticks, params, regime),
    evaluateLevelRejectionSpecialist(closed1m, params, regime),
    evaluateMultiScaleTrendSpecialist(closed1m, closed5m, params, regime),
    evaluateZScoreVwapElasticSpecialist(ticks, params, regime),
    evaluateHurstEntropyPulseSpecialist(ticks, params, regime),
    evaluateTickCadenceBurstSpecialist(ticks, params, regime),
    evaluateAtrRegimeShiftSpecialist(closed1m, params, regime),
    evaluateMicroDoubleSweepSpecialist(ticks, params, regime),
    evaluateRandomControlSpecialist(latestTick),
  ];

  const arbiter = arbitrateSpecialistSignals(signals, {
    roundRobinCursor: input.roundRobinCursor,
    conflictMargin: input.conflictMargin,
    enabledSpecialists: input.enabledSpecialists,
  });

  const consensusHorizon = computeConsensusHorizon(
    signals,
    arbiter.winner?.direction ?? null,
    input.enabledSpecialists
  );

  return {
    symbol: input.symbol,
    epoch: refEpoch ?? Math.floor(Date.now() / 1000),
    regime,
    signals,
    arbiter,
    consensusHorizon,
    closed1mCount: closed1m.length,
    closed5mCount: closed5m.length,
  };
}
