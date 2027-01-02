// /src/features/trading/services/quant-strike-orchestrator.ts
/**
 * Motor unificado de decisão estatística, seleção adaptativa de contrato/duração
 * (5–10 ticks ou 15s–15m) e saída antecipada por scalp (mark-to-market).
 *
 * Não promete lucro garantido: exige edge/consenso verificável, valida limites
 * reais da corretora (`contracts_for`) e payout ao vivo (`proposal`), e aplica
 * travas rígidas de gestão de risco (especialmente em conta Real).
 */

import type { CandleData, DurationLimits, DurationUnit, Operation, TickData } from '@/lib/types';
import { wilsonInterval } from '@/features/trading/services/leadlag-backtest';
import { evaluateGoLiveGate, type GoLiveStatus } from '@/features/trading/services/go-live-gate';
import type { RuleEdgeStats } from '@/features/trading/types/council';

export const DEFAULT_MIN_EV_SAMPLE = 30;
export const DEFAULT_REAL_GO_LIVE_MIN_SAMPLE = 200;
export const DEFAULT_BINARY_PAYOUT_RATIO = 0.89;
export const DEFAULT_SESSION_TIMEZONE = 'America/Sao_Paulo';
export const EXPECTED_COST_DISCLAIMER = 'sem vantagem comprovada · custo esperado desta ordem';

/**
 * Custo esperado honesto para Rise/Fall assumindo p = 0,50 (sem vantagem comprovada):
 * Custo = stake * (1 - 0,5 * (1 + payoutRatio))
 */
export function computeExpectedOrderCost(
  stakeUsd: number,
  payoutRatio: number = DEFAULT_BINARY_PAYOUT_RATIO
): number {
  const safeStake = Math.max(0, Number.isFinite(stakeUsd) ? stakeUsd : 0);
  const safePayout = Math.max(0, Number.isFinite(payoutRatio) ? payoutRatio : DEFAULT_BINARY_PAYOUT_RATIO);
  return Math.max(0, safeStake * (1 - 0.5 * (1 + safePayout)));
}

export function formatExpectedOrderCostNotice(
  stakeUsd: number,
  payoutRatio: number = DEFAULT_BINARY_PAYOUT_RATIO
): string {
  const cost = computeExpectedOrderCost(stakeUsd, payoutRatio);
  const payoutPct = (payoutRatio * 100).toFixed(1);
  return `${EXPECTED_COST_DISCLAIMER}: -$${cost.toFixed(3)} (stake $${stakeUsd.toFixed(2)} · payout ${payoutPct}%)`;
}

export interface HorizonPayoutQuote {
  horizonId: string;
  duration: number;
  durationUnit: DurationUnit;
  payoutPct: number;
  askPrice: number;
  proposalId?: string;
  valid: boolean;
}

/**
 * Compara cotações reais (`proposal`) entre durações aceitas e seleciona a de maior payout.
 */
export function selectBestHorizonByPayout(
  quotes: HorizonPayoutQuote[],
  options?: { minPayoutPct?: number; enforceFloor?: boolean }
): HorizonPayoutQuote | null {
  const minFloor = options?.minPayoutPct ?? 0;
  const enforceFloor = Boolean(options?.enforceFloor);

  const eligible = quotes.filter((q) => {
    if (!q.valid || !Number.isFinite(q.payoutPct) || q.payoutPct <= 0) return false;
    if (enforceFloor && q.payoutPct < minFloor) return false;
    return true;
  });

  if (eligible.length === 0) return null;
  return eligible.reduce((best, curr) => (curr.payoutPct > best.payoutPct ? curr : best), eligible[0]);
}

export function isSessionEndTimeReached(
  sessionEndTimeLocal: string | undefined,
  now: Date = new Date(),
  timeZone: string = DEFAULT_SESSION_TIMEZONE
): boolean {
  if (!sessionEndTimeLocal || !/^\d{1,2}:\d{2}$/.test(sessionEndTimeLocal.trim())) return false;
  const [targetH, targetM] = sessionEndTimeLocal.trim().split(':').map((n) => parseInt(n, 10));
  if (!Number.isFinite(targetH) || !Number.isFinite(targetM)) return false;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const curH = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
  const curM = parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
  return curH * 60 + curM >= targetH * 60 + targetM;
}

export interface ShadowEvidenceInput {
  wins: number;
  total: number;
  pnl?: number;
  payoutRatio?: number;
  minSample?: number;
  sourceLabel?: string;
}

export type ExecutionWindowMode = 'auto' | 'ticks_5_10' | 'timed_15s_15m';
export type ContractSelectionMode = 'auto' | 'rise_fall' | 'multiplier' | 'reset';

export type SupportedQuantContract =
  | 'CALL'
  | 'PUT'
  | 'MULTUP'
  | 'MULTDOWN'
  | 'RESETCALL'
  | 'RESETPUT';

export type QuantRegime =
  | 'IMPULSE_TREND'
  | 'STEADY_TREND'
  | 'MEAN_REVERT'
  | 'COMPRESSION'
  | 'NOISE';

export interface PromotedResearchEdge {
  id: string;
  source: 'backtest' | 'forex' | 'hf_calibrator';
  symbol: string;
  displayLabel: string;
  ruleLabel: string;
  directionBias: 'rise' | 'fall' | 'both';
  /** Duração recomendada pela pesquisa (em minutos, ex: 1, 5, 15) */
  recommendedMinutes: number;
  /** Taxa de acerto observada/validada (0..1) */
  winRate: number;
  /** Payout medido em % (ex: 88) */
  measuredPayoutPct: number;
  /** EV estimado em % por trade */
  evPct: number;
  sampleSize: number;
  promotedAt: string;
}

export interface BrokerContractCapabilities {
  symbol: string;
  supportsRiseFall: boolean;
  supportsReset: boolean;
  supportsMultiplier: boolean;
  multiplierRange: number[];
  ticksRange: { min: number; max: number } | null;
  secondsRange: { min: number; max: number } | null;
  minutesRange: { min: number; max: number } | null;
  rawCount: number;
}

export interface MicrostructureSnapshot {
  regime: QuantRegime;
  kaufmanER: number;
  varianceRatio4: number;
  rsi14: number;
  atrBps: number;
  bbWidthPct: number;
  tickImpulseZ: number;
  candleSlopeBps: number;
  tickDirection: 'rise' | 'fall' | 'neutral';
  tickCount: number;
  candleCount: number;
}

export interface QuantStrikeSignalInput {
  direction: 'rise' | 'fall';
  confidence: number;
  score?: number;
  strategyName?: string;
  recommendedDurationSec?: number;
  recommendedDuration?: number;
  recommendedDurationUnit?: DurationUnit;
}

export interface QuantRiskPolicy {
  stakeUsd: number;
  maxDailyLossUsd: number;
  dailyProfitTargetUsd: number;
  maxDailyOrders: number;
  maxConsecutiveLosses: number;
  maxConcurrentTrades: number;
  /** Máximo de contratos simultâneos permitidos no MESMO ativo (1..5) */
  maxContractsPerSymbol?: number;
  /** Teto total de capital simultaneamente aberto em contratos ativos (0 = sem limite extra) */
  maxOpenExposureUsd?: number;
  /** Espaçamento mínimo em segundos entre contratos no mesmo ativo */
  sameAssetCooldownSec?: number;
  /** Estratégia de espaçamento para múltiplos contratos no mesmo ativo */
  multiContractSpacingMode?: 'free' | 'ladder_horizons' | 'price_step' | 'hedge_allowed';
  /** Permite abrir CALL e PUT simultâneos no mesmo ativo (hedge estatístico) */
  allowOppositeDirectionSameSymbol?: boolean;
  /** Deslocamento mínimo em bps para modo price_step */
  minPriceStepBps?: number;
  cooldownSeconds: number;
  minConfidence: number;
  minScore: number;
  minEvPct: number;
  minPayoutPct: number;
  sessionEndTimeLocal: string;
  windowMode: ExecutionWindowMode;
  contractMode: ContractSelectionMode;
  preferScalpable: boolean;
}

export interface ScalpPolicy {
  enabled: boolean;
  /** Encerra no lucro quando profit/stake >= takeProfitPct (ex: 35%) */
  takeProfitPct: number;
  /** Arma trailing quando profit/stake >= trailingArmPct (ex: 20%) */
  trailingArmPct: number;
  /** Fecha se devolver trailingStepPct a partir do pico (ex: 10%) */
  trailingStepPct: number;
  /** Corte protetor antecipado em contratos vendáveis (ex: 45%) */
  protectiveStopEnabled: boolean;
  protectiveStopPct: number;
  /** Teto de duração para Multipliers (sempre <= 900s = 15 min) */
  maxMultiplierHoldSec: number;
}

export interface QuantExecutionPlan {
  ready: boolean;
  gateReason: string;
  symbol: string;
  direction: 'rise' | 'fall';
  contractType: SupportedQuantContract;
  duration: number;
  durationUnit: DurationUnit;
  multiplier?: number;
  confidence: number;
  /** Score técnico (0..100) — NÃO é probabilidade de ganho. */
  score: number;
  /** Sempre null sem evidência externa verificada (nunca sai de heurística). */
  estimatedWinProb: number | null;
  evCalibrated: boolean;
  evStatus: 'calibrated' | 'uncalibrated';
  evLabel: string;
  expectedOrderCostUsd: number;
  expectedCostLabel: string;
  wilsonLowerProb: number | null;
  wilsonUpperProb: number | null;
  evidenceSampleSize: number;
  scalpable: boolean;
  maxHoldSeconds: number;
  regime: QuantRegime;
  edgeSource: 'live_hf' | 'promoted_research' | 'hybrid_confluence';
  rationale: string;
  horizonLabel: string;
}

export interface ScalpDecision {
  action: 'HOLD' | 'SELL';
  reasonCode:
    | 'HOLD'
    | 'NOT_SELLABLE'
    | 'SCALP_TAKE_PROFIT'
    | 'SCALP_TRAILING_LOCK'
    | 'SCALP_PROTECTIVE_CUT'
    | 'SCALP_TIME_CAP';
  message: string;
  profitPct: number;
  peakProfitPct: number;
}

export interface LiveContractMonitorItem {
  contractId: number;
  symbol: string;
  contractType: string;
  direction: 'rise' | 'fall';
  stake: number;
  openedAtMs: number;
  expirationTimeMs?: number;
  maxHoldSeconds: number;
  isValidToSell: boolean;
  bidPrice: number | null;
  profit: number | null;
  profitPct: number;
  peakProfitPct: number;
  status: 'open' | 'won' | 'lost';
  lastCheckedAt: number;
  selling?: boolean;
  scalpReason?: string;
}

export const DEFAULT_QUANT_RISK_POLICY: QuantRiskPolicy = {
  stakeUsd: 1,
  maxDailyLossUsd: 15,
  dailyProfitTargetUsd: 25,
  maxDailyOrders: 40,
  maxConsecutiveLosses: 3,
  maxConcurrentTrades: 3,
  maxContractsPerSymbol: 2,
  maxOpenExposureUsd: 15,
  sameAssetCooldownSec: 8,
  multiContractSpacingMode: 'ladder_horizons',
  allowOppositeDirectionSameSymbol: false,
  minPriceStepBps: 4,
  cooldownSeconds: 20,
  minConfidence: 60,
  minScore: 60,
  minEvPct: 0,
  minPayoutPct: 82,
  sessionEndTimeLocal: '23:30',
  windowMode: 'auto',
  contractMode: 'auto',
  preferScalpable: true,
};

export const DEFAULT_SCALP_POLICY: ScalpPolicy = {
  enabled: true,
  takeProfitPct: 38,
  trailingArmPct: 22,
  trailingStepPct: 10,
  protectiveStopEnabled: true,
  protectiveStopPct: 48,
  maxMultiplierHoldSec: 300, // 5 min padrão (máximo permitido: 900s = 15 min)
};

function parseDurationToken(raw?: string): { value: number; unit: DurationUnit } | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d+)([tsmhd])$/i);
  if (!match) return null;
  return {
    value: parseInt(match[1], 10),
    unit: match[2].toLowerCase() as DurationUnit,
  };
}

function durationToSeconds(value: number, unit: DurationUnit): number {
  switch (unit) {
    case 't':
      return value * 1.5;
    case 's':
      return value;
    case 'm':
      return value * 60;
    case 'h':
      return value * 3600;
    case 'd':
      return value * 86400;
    default:
      return value;
  }
}

/**
 * Extrai capacidades reais do ativo a partir da resposta `contracts_for` da Deriv
 * + `durationLimits` já carregados no hook.
 */
export function parseBrokerCapabilities(
  symbol: string,
  contractsForResponse: any,
  fallbackLimits?: DurationLimits | null
): BrokerContractCapabilities {
  const available: any[] = contractsForResponse?.contracts_for?.available || [];
  let supportsRiseFall = false;
  let supportsReset = false;
  let supportsMultiplier = false;
  const multSet = new Set<number>();

  let ticksRange: { min: number; max: number } | null = null;
  let secondsRange: { min: number; max: number } | null = null;
  let minutesRange: { min: number; max: number } | null = null;

  const mergeRange = (
    current: { min: number; max: number } | null,
    minV: number,
    maxV: number
  ) => {
    if (!current) return { min: minV, max: maxV };
    return { min: Math.min(current.min, minV), max: Math.max(current.max, maxV) };
  };

  for (const c of available) {
    const ct = String(c?.contract_type || '').toUpperCase();
    if (ct === 'CALL' || ct === 'PUT') {
      supportsRiseFall = true;
      const minP = parseDurationToken(c.min_contract_duration);
      const maxP = parseDurationToken(c.max_contract_duration);
      if (minP && maxP) {
        if (minP.unit === 't' && maxP.unit === 't') {
          ticksRange = mergeRange(ticksRange, minP.value, maxP.value);
        } else if (minP.unit === 's' && maxP.unit === 's') {
          secondsRange = mergeRange(secondsRange, minP.value, maxP.value);
        } else if (minP.unit === 'm' && maxP.unit === 'm') {
          minutesRange = mergeRange(minutesRange, minP.value, maxP.value);
        } else {
          // Faixas mistas (ex: min 15s, max 365d): projeta dentro de 15s..15m
          const minSec = durationToSeconds(minP.value, minP.unit);
          const maxSec = durationToSeconds(maxP.value, maxP.unit);
          if (minSec <= 59 && maxSec >= 15) {
            secondsRange = mergeRange(
              secondsRange,
              Math.max(15, Math.ceil(minSec)),
              Math.min(59, Math.floor(maxSec))
            );
          }
          if (maxSec >= 60) {
            minutesRange = mergeRange(
              minutesRange,
              Math.max(1, Math.ceil(minSec / 60)),
              Math.min(15, Math.floor(maxSec / 60))
            );
          }
        }
      }
    } else if (ct === 'RESETCALL' || ct === 'RESETPUT') {
      supportsReset = true;
    } else if (ct === 'MULTUP' || ct === 'MULTDOWN') {
      supportsMultiplier = true;
      if (Array.isArray(c.multiplier_range)) {
        for (const m of c.multiplier_range) {
          const num = Number(m);
          if (Number.isFinite(num) && num > 0) multSet.add(num);
        }
      }
    }
  }

  // Fallback defensivo usando durationLimits do provedor se contracts_for vier vazio
  if (!ticksRange && fallbackLimits?.t) {
    ticksRange = { ...fallbackLimits.t };
    supportsRiseFall = true;
  }
  if (!secondsRange && fallbackLimits?.s) {
    secondsRange = { ...fallbackLimits.s };
    supportsRiseFall = true;
  }
  if (!minutesRange && fallbackLimits?.m) {
    minutesRange = { ...fallbackLimits.m };
    supportsRiseFall = true;
  }

  // Heurística mínima segura apenas se ainda não recebeu resposta da API
  if (available.length === 0 && !supportsRiseFall && !supportsMultiplier) {
    if (symbol.startsWith('1HZ') || symbol.startsWith('R_')) {
      supportsRiseFall = true;
      ticksRange = { min: 1, max: 10 };
      secondsRange = { min: 15, max: 59 };
      minutesRange = { min: 1, max: 15 };
    } else if (symbol.startsWith('frx')) {
      supportsRiseFall = true;
      minutesRange = { min: 15, max: 15 };
    } else if (symbol.startsWith('cry')) {
      supportsMultiplier = true;
      multSet.add(50);
    }
  }

  return {
    symbol,
    supportsRiseFall,
    supportsReset,
    supportsMultiplier,
    multiplierRange: Array.from(multSet).sort((a, b) => a - b),
    ticksRange,
    secondsRange,
    minutesRange,
    rawCount: available.length,
  };
}

/**
 * Calcula microestrutura em tempo real a partir de ticks e velas reais da Deriv.
 */
export function computeMicrostructure(
  ticks: TickData[],
  candles: CandleData[]
): MicrostructureSnapshot {
  const recentTicks = ticks.slice(-60);
  const recentCandles = candles.slice(-60);

  // 1. Tick impulse z-score (últimos 8 ticks vs base de 40)
  let tickImpulseZ = 0;
  let tickDirection: 'rise' | 'fall' | 'neutral' = 'neutral';
  if (recentTicks.length >= 16) {
    const returns: number[] = [];
    for (let i = 1; i < recentTicks.length; i++) {
      const prev = recentTicks[i - 1].price;
      const cur = recentTicks[i].price;
      if (prev > 0) returns.push((cur - prev) / prev);
    }
    const shortSlice = returns.slice(-8);
    const meanAll = returns.reduce((a, b) => a + b, 0) / Math.max(1, returns.length);
    const variance =
      returns.reduce((acc, r) => acc + (r - meanAll) ** 2, 0) / Math.max(1, returns.length);
    const std = Math.sqrt(variance);
    const shortSum = shortSlice.reduce((a, b) => a + b, 0);
    if (std > 1e-12) {
      tickImpulseZ = shortSum / (std * Math.sqrt(shortSlice.length));
    }
    if (tickImpulseZ >= 0.85) tickDirection = 'rise';
    else if (tickImpulseZ <= -0.85) tickDirection = 'fall';
  }

  // 2. Kaufman Efficiency Ratio (ER) em velas (ou ticks se não houver velas)
  const closes =
    recentCandles.length >= 20
      ? recentCandles.map((c) => c.close)
      : recentTicks.map((t) => t.price);

  let kaufmanER = 0.25;
  if (closes.length >= 15) {
    const window = closes.slice(-15);
    const netChange = Math.abs(window[window.length - 1] - window[0]);
    let pathSum = 0;
    for (let i = 1; i < window.length; i++) {
      pathSum += Math.abs(window[i] - window[i - 1]);
    }
    kaufmanER = pathSum > 0 ? Math.min(1, netChange / pathSum) : 0;
  }

  // 3. Variance Ratio VR(4) para distinguir persistência vs reversão à média
  let varianceRatio4 = 1.0;
  if (closes.length >= 25) {
    const r1: number[] = [];
    for (let i = 1; i < closes.length; i++) {
      if (closes[i - 1] > 0) r1.push(Math.log(closes[i] / closes[i - 1]));
    }
    const r4: number[] = [];
    for (let i = 4; i < closes.length; i++) {
      if (closes[i - 4] > 0) r4.push(Math.log(closes[i] / closes[i - 4]));
    }
    const var1 =
      r1.reduce((acc, x) => acc + x * x, 0) / Math.max(1, r1.length);
    const var4 =
      r4.reduce((acc, x) => acc + x * x, 0) / Math.max(1, r4.length);
    if (var1 > 1e-14) {
      varianceRatio4 = var4 / (4 * var1);
    }
  }

  // 4. RSI(14) + ATR(14) bps + Bollinger bandwidth
  let rsi14 = 50;
  let atrBps = 8;
  let bbWidthPct = 0.25;
  let candleSlopeBps = 0;

  if (recentCandles.length >= 20) {
    let gains = 0;
    let losses = 0;
    const rsiSlice = recentCandles.slice(-15);
    for (let i = 1; i < rsiSlice.length; i++) {
      const diff = rsiSlice[i].close - rsiSlice[i - 1].close;
      if (diff > 0) gains += diff;
      else losses += Math.abs(diff);
    }
    const rs = losses === 0 ? 100 : gains / losses;
    rsi14 = 100 - 100 / (1 + rs);

    let trSum = 0;
    for (let i = 1; i < rsiSlice.length; i++) {
      const c = rsiSlice[i];
      const prevClose = rsiSlice[i - 1].close;
      const tr = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
      trSum += tr;
    }
    const lastClose = rsiSlice[rsiSlice.length - 1].close || 1;
    atrBps = ((trSum / Math.max(1, rsiSlice.length - 1)) / lastClose) * 10000;

    const bbSlice = recentCandles.slice(-20).map((c) => c.close);
    const bbMean = bbSlice.reduce((a, b) => a + b, 0) / bbSlice.length;
    const bbStd = Math.sqrt(
      bbSlice.reduce((acc, v) => acc + (v - bbMean) ** 2, 0) / bbSlice.length
    );
    bbWidthPct = bbMean > 0 ? ((4 * bbStd) / bbMean) * 100 : 0.25;

    const firstC = recentCandles[recentCandles.length - 6]?.close || lastClose;
    candleSlopeBps = firstC > 0 ? ((lastClose - firstC) / firstC) * 10000 : 0;
  }

  // Classificação de regime
  let regime: QuantRegime = 'NOISE';
  if (bbWidthPct < 0.08 && kaufmanER < 0.25) {
    regime = 'COMPRESSION';
  } else if (kaufmanER >= 0.45 && (Math.abs(tickImpulseZ) >= 1.3 || varianceRatio4 >= 1.12)) {
    regime = 'IMPULSE_TREND';
  } else if (kaufmanER >= 0.34 && varianceRatio4 >= 1.03) {
    regime = 'STEADY_TREND';
  } else if (varianceRatio4 <= 0.9 || rsi14 >= 68 || rsi14 <= 32) {
    regime = 'MEAN_REVERT';
  }

  return {
    regime,
    kaufmanER,
    varianceRatio4,
    rsi14,
    atrBps,
    bbWidthPct,
    tickImpulseZ,
    candleSlopeBps,
    tickDirection,
    tickCount: ticks.length,
    candleCount: candles.length,
  };
}

function pickSafeMultiplier(range: number[], symbol: string): number {
  if (!range || range.length === 0) {
    return symbol.startsWith('frx') ? 100 : 40;
  }
  // Escolhe um multiplicador intermediário conservador (~35% da faixa) para viabilizar scalp sem stop-out instantâneo
  const idx = Math.min(range.length - 1, Math.max(0, Math.floor(range.length * 0.35)));
  return range[idx];
}

/**
 * Monta o plano de execução automático respeitando estritamente:
 *  - Ticks: 5 a 10 ticks ('t')
 *  - Tempo: 15 segundos ('s') até no máximo 15 minutos ('m')
 *  - Capacidades reais da corretora para o ativo selecionado
 *  - Preferência por contratos vendáveis no scalp quando vantajoso
 */
export function buildExecutionPlan(args: {
  symbol: string;
  signal: QuantStrikeSignalInput | null;
  micro: MicrostructureSnapshot;
  capabilities: BrokerContractCapabilities;
  risk: QuantRiskPolicy;
  scalp: ScalpPolicy;
  promotedEdge?: PromotedResearchEdge | null;
  shadowEvidence?: ShadowEvidenceInput | null;
  payoutRatio?: number;
}): QuantExecutionPlan {
  const { symbol, signal, micro, capabilities, risk, scalp, promotedEdge, shadowEvidence } = args;
  const effectivePayout =
    args.payoutRatio ?? shadowEvidence?.payoutRatio ?? DEFAULT_BINARY_PAYOUT_RATIO;

  const hasMatchingEdge =
    promotedEdge &&
    promotedEdge.symbol.replace(/^frx/i, '').toUpperCase() ===
      symbol.replace(/^frx/i, '').toUpperCase();

  // 1. Determinar direção e score técnico (NUNCA apresentado como probabilidade de ganho)
  let direction: 'rise' | 'fall' = signal?.direction ?? (micro.tickDirection === 'fall' ? 'fall' : 'rise');
  let score = signal?.score ?? signal?.confidence ?? 0;
  let edgeSource: QuantExecutionPlan['edgeSource'] = 'live_hf';

  if (signal && hasMatchingEdge && promotedEdge) {
    const edgeAgrees =
      promotedEdge.directionBias === 'both' ||
      promotedEdge.directionBias === signal.direction;
    if (edgeAgrees) {
      score = Math.min(96, score + Math.min(10, Math.max(3, promotedEdge.evPct * 1.4)));
      edgeSource = 'hybrid_confluence';
    } else {
      score = Math.max(0, score - 14);
    }
  } else if (!signal && hasMatchingEdge && promotedEdge && promotedEdge.directionBias !== 'both') {
    const microConfirms =
      (promotedEdge.directionBias === 'rise' && (micro.tickImpulseZ > 0.6 || micro.rsi14 < 38)) ||
      (promotedEdge.directionBias === 'fall' && (micro.tickImpulseZ < -0.6 || micro.rsi14 > 62));
    if (microConfirms) {
      direction = promotedEdge.directionBias;
      score = Math.min(86, Math.round(promotedEdge.winRate * 100) + 12);
      edgeSource = 'promoted_research';
    }
  }

  if (!signal && score === 0 && micro.tickDirection !== 'neutral' && Math.abs(micro.tickImpulseZ) >= 1.45) {
    direction = micro.tickDirection;
    score = Math.min(72, Math.round(52 + Math.abs(micro.tickImpulseZ) * 8));
  }

  const confidence = Math.round(score);

  // Estatísticas informativas do ledger de sombra (sem heurística de probabilidade)
  const minSample = Math.max(1, shadowEvidence?.minSample ?? DEFAULT_MIN_EV_SAMPLE);
  let evidenceWins = 0;
  let evidenceTotal = 0;
  if (shadowEvidence && Number.isFinite(shadowEvidence.total) && shadowEvidence.total > 0) {
    evidenceTotal = Math.floor(shadowEvidence.total);
    evidenceWins = Math.max(0, Math.min(evidenceTotal, Math.round(shadowEvidence.wins)));
  }

  const evCalibrated = evidenceTotal >= minSample;
  let wilsonLowerProb: number | null = null;
  let wilsonUpperProb: number | null = null;
  if (evCalibrated) {
    const [lower, upper] = wilsonInterval(evidenceWins, evidenceTotal, 1.96);
    wilsonLowerProb = Number(lower.toFixed(4));
    wilsonUpperProb = Number(upper.toFixed(4));
  }

  const expectedOrderCostUsd = computeExpectedOrderCost(risk.stakeUsd, effectivePayout);
  const expectedCostLabel = formatExpectedOrderCostNotice(risk.stakeUsd, effectivePayout);
  const evLabel = expectedCostLabel;

  // 2. Determinar janela de duração (5–10 ticks OU 15s–15m)
  const canTicks =
    capabilities.supportsRiseFall &&
    capabilities.ticksRange !== null &&
    capabilities.ticksRange.max >= 5 &&
    capabilities.ticksRange.min <= 10;

  const canSeconds =
    capabilities.supportsRiseFall &&
    capabilities.secondsRange !== null &&
    capabilities.secondsRange.max >= 15;

  const canMinutes =
    capabilities.supportsRiseFall &&
    capabilities.minutesRange !== null &&
    capabilities.minutesRange.min <= 15;

  const canTimed = canSeconds || canMinutes;

  let contractType: SupportedQuantContract = direction === 'rise' ? 'CALL' : 'PUT';
  let duration = 60;
  let durationUnit: DurationUnit = 's';
  let multiplier: number | undefined = undefined;
  let scalable = true;
  let maxHoldSeconds = Math.min(900, Math.max(15, scalp.maxMultiplierHoldSec));
  const reasons: string[] = [];

  // Preferência explícita vinda do consenso dos 12 Especialistas (ex: 5t, 7t, 10t, 15s, 30s, 60s, 2m...)
  const explicitUnit = signal?.recommendedDurationUnit;
  const explicitDur = signal?.recommendedDuration;
  const hasExplicitTickHorizon =
    explicitUnit === 't' &&
    typeof explicitDur === 'number' &&
    canTicks &&
    capabilities.ticksRange !== null &&
    explicitDur >= capabilities.ticksRange.min &&
    explicitDur <= capabilities.ticksRange.max;
  const hasExplicitTimedHorizon =
    (explicitUnit === 's' || explicitUnit === 'm') &&
    typeof explicitDur === 'number' &&
    canTimed;

  const wantsMultiplier =
    !hasExplicitTickHorizon &&
    capabilities.supportsMultiplier &&
    (risk.contractMode === 'multiplier' ||
      (risk.contractMode === 'auto' &&
        !hasExplicitTimedHorizon &&
        (!capabilities.supportsRiseFall ||
          (risk.preferScalpable &&
            scalp.enabled &&
            micro.regime === 'IMPULSE_TREND' &&
            risk.windowMode !== 'ticks_5_10'))));

  // RESETCALL/RESETPUT paga ~57% (custo esperado -$0,215/ordem vs -$0,055 em CALL/PUT).
  // No modo automático nunca trocar para RESET; só usar quando o operador escolher explicitamente 'reset'.
  const wantsReset =
    !wantsMultiplier &&
    !hasExplicitTickHorizon &&
    capabilities.supportsReset &&
    canTimed &&
    risk.contractMode === 'reset';

  if (wantsMultiplier) {
    contractType = direction === 'rise' ? 'MULTUP' : 'MULTDOWN';
    multiplier = pickSafeMultiplier(capabilities.multiplierRange, symbol);
    duration = 0;
    durationUnit = 'm';
    scalable = true;
    const researchSec = hasMatchingEdge && promotedEdge ? promotedEdge.recommendedMinutes * 60 : scalp.maxMultiplierHoldSec;
    maxHoldSeconds = Math.min(900, Math.max(30, researchSec));
    reasons.push(
      `Multiplier x${multiplier} selecionado para tendência (${micro.regime}) com saída por scalp (teto ${Math.round(maxHoldSeconds / 60)} min).`
    );
  } else if (hasExplicitTickHorizon && explicitDur && capabilities.ticksRange) {
    contractType = direction === 'rise' ? 'CALL' : 'PUT';
    duration = Math.max(
      Math.max(5, capabilities.ticksRange.min),
      Math.min(10, capabilities.ticksRange.max, Math.round(explicitDur))
    );
    durationUnit = 't';
    scalable = false;
    maxHoldSeconds = Math.round(duration * 2);
    reasons.push(`Micro-contrato de ${duration} ticks definido pelo consenso dos especialistas.`);
  } else if (hasExplicitTimedHorizon && explicitDur && explicitUnit) {
    contractType = wantsReset
      ? direction === 'rise'
        ? 'RESETCALL'
        : 'RESETPUT'
      : direction === 'rise'
        ? 'CALL'
        : 'PUT';
    const desiredSec = explicitUnit === 'm' ? explicitDur * 60 : explicitDur;
    if (desiredSec < 60 && canSeconds && capabilities.secondsRange) {
      durationUnit = 's';
      duration = Math.max(
        Math.max(15, capabilities.secondsRange.min),
        Math.min(59, capabilities.secondsRange.max, desiredSec)
      );
      maxHoldSeconds = duration;
    } else if (canMinutes && capabilities.minutesRange) {
      durationUnit = 'm';
      const targetMin = Math.max(1, Math.min(15, Math.round(desiredSec / 60)));
      duration = Math.max(
        capabilities.minutesRange.min,
        Math.min(15, capabilities.minutesRange.max, targetMin)
      );
      maxHoldSeconds = duration * 60;
    } else if (canSeconds && capabilities.secondsRange) {
      durationUnit = 's';
      duration = Math.max(
        Math.max(15, capabilities.secondsRange.min),
        Math.min(900, capabilities.secondsRange.max, desiredSec)
      );
      maxHoldSeconds = duration;
    }
    scalable = true;
    reasons.push(
      `Micro-contrato ${duration}${durationUnit} definido pelo consenso dos especialistas.`
    );
  } else {
    contractType = wantsReset
      ? direction === 'rise'
        ? 'RESETCALL'
        : 'RESETPUT'
      : direction === 'rise'
        ? 'CALL'
        : 'PUT';

    const useTicks =
      canTicks &&
      !wantsReset &&
      (risk.windowMode === 'ticks_5_10' ||
        (risk.windowMode === 'auto' &&
          !risk.preferScalpable &&
          Math.abs(micro.tickImpulseZ) >= 1.55) ||
        (risk.windowMode === 'auto' && !canTimed && canTicks) ||
        (risk.windowMode === 'auto' &&
          micro.regime === 'IMPULSE_TREND' &&
          Math.abs(micro.tickImpulseZ) >= 1.85 &&
          !hasMatchingEdge));

    if (useTicks && capabilities.ticksRange) {
      const rawTicks = Math.abs(micro.tickImpulseZ) >= 2.1 ? 5 : micro.kaufmanER > 0.5 ? 7 : 9;
      duration = Math.max(
        Math.max(5, capabilities.ticksRange.min),
        Math.min(10, capabilities.ticksRange.max, rawTicks)
      );
      durationUnit = 't';
      scalable = false;
      maxHoldSeconds = Math.round(duration * 2);
      reasons.push(
        `Micro-impulso (Z=${micro.tickImpulseZ.toFixed(2)}): micro-contrato de ${duration} ticks.`
      );
    } else if (canTimed) {
      let desiredSec = hasMatchingEdge && promotedEdge
        ? Math.min(900, Math.max(60, Math.round(promotedEdge.recommendedMinutes * 60)))
        : micro.regime === 'IMPULSE_TREND'
          ? 30
          : micro.regime === 'MEAN_REVERT'
            ? 120
            : micro.regime === 'STEADY_TREND'
              ? 300
              : 60;

      if (signal?.recommendedDurationSec && !hasMatchingEdge) {
        desiredSec = Math.min(900, Math.max(15, signal.recommendedDurationSec));
      }

      if (desiredSec < 60 && canSeconds && capabilities.secondsRange) {
        durationUnit = 's';
        duration = Math.max(
          Math.max(15, capabilities.secondsRange.min),
          Math.min(59, capabilities.secondsRange.max, desiredSec)
        );
        maxHoldSeconds = duration;
      } else if (canMinutes && capabilities.minutesRange) {
        durationUnit = 'm';
        const targetMin = Math.max(1, Math.min(15, Math.round(desiredSec / 60)));
        duration = Math.max(
          capabilities.minutesRange.min,
          Math.min(15, capabilities.minutesRange.max, targetMin)
        );
        maxHoldSeconds = duration * 60;
      } else if (canSeconds && capabilities.secondsRange) {
        durationUnit = 's';
        duration = Math.max(
          Math.max(15, capabilities.secondsRange.min),
          Math.min(900, capabilities.secondsRange.max, desiredSec)
        );
        maxHoldSeconds = duration;
      }

      scalable = true;
      reasons.push(
        `${wantsReset ? 'Reset' : 'Rise/Fall'} de ${duration}${durationUnit} compatível com a corretora.`
      );
    } else if (canTicks && capabilities.ticksRange) {
      durationUnit = 't';
      duration = Math.max(5, Math.min(10, capabilities.ticksRange.max));
      scalable = false;
      maxHoldSeconds = duration * 2;
      reasons.push(`Ativo aceita janela curta de ${duration} ticks.`);
    } else {
      reasons.push('Ativo sem contrato compatível nas janelas de 5–10 ticks ou 15s–15m no momento.');
    }
  }

  const hasValidBrokerContract =
    (contractType.startsWith('MULT') && capabilities.supportsMultiplier) ||
    (contractType.startsWith('RESET') && capabilities.supportsReset && canTimed) ||
    ((contractType === 'CALL' || contractType === 'PUT') && (canTicks || canTimed));

  const requiredScore = Math.max(risk.minScore ?? 0, risk.minConfidence ?? 0);
  let ready = true;
  let gateReason = `Sinal pronto · ${expectedCostLabel}`;

  if (!hasValidBrokerContract) {
    ready = false;
    gateReason = 'Este ativo não oferece contrato compatível na janela de 5–10 ticks ou 15s–15m agora.';
  } else if (score < requiredScore) {
    ready = false;
    gateReason = `Score atual (${score.toFixed(0)}) abaixo do score mínimo exigido (${requiredScore}).`;
  } else if (micro.regime === 'COMPRESSION' && !hasMatchingEdge && !signal) {
    ready = false;
    gateReason = 'Mercado em compressão lateral sem rompimento confirmado.';
  }

  const horizonLabel = contractType.startsWith('MULT')
    ? `Mult x${multiplier} (até ${Math.round(maxHoldSeconds / 60)}m)`
    : `${duration}${durationUnit === 't' ? ' ticks' : durationUnit}`;

  return {
    ready,
    gateReason,
    symbol,
    direction,
    contractType,
    duration,
    durationUnit,
    multiplier,
    confidence,
    score: Math.round(score),
    estimatedWinProb: null,
    evCalibrated,
    evStatus: evCalibrated ? 'calibrated' : 'uncalibrated',
    evLabel,
    expectedOrderCostUsd,
    expectedCostLabel,
    wilsonLowerProb,
    wilsonUpperProb,
    evidenceSampleSize: evidenceTotal,
    scalpable: scalable,
    maxHoldSeconds,
    regime: micro.regime,
    edgeSource,
    rationale: reasons.join(' '),
    horizonLabel,
  };
}

/**
 * Avalia cotação real (`proposal`) da Deriv:
 * - Em DEMO (`enforcePayoutFloor: false`): registra o payout e o custo esperado, liberando o disparo.
 * - Em Real (`enforcePayoutFloor: true`): recusa cotação abaixo de `minPayoutPct`.
 */
export function evaluateProposalEv(args: {
  proposalResponse: any;
  stake: number;
  contractType: SupportedQuantContract;
  estimatedWinProb?: number | null;
  evCalibrated?: boolean;
  minPayoutPct?: number;
  enforcePayoutFloor?: boolean;
}): {
  valid: boolean;
  calibrated: boolean;
  payoutPct: number;
  evPct: number | null;
  expectedCostUsd: number;
  askPrice: number;
  reason: string;
} {
  const {
    proposalResponse,
    stake,
    contractType,
    minPayoutPct = 0,
    enforcePayoutFloor = false,
  } = args;

  if (!proposalResponse || proposalResponse.error || !proposalResponse.proposal) {
    return {
      valid: false,
      calibrated: false,
      payoutPct: 0,
      evPct: null,
      expectedCostUsd: computeExpectedOrderCost(stake, DEFAULT_BINARY_PAYOUT_RATIO),
      askPrice: stake,
      reason: proposalResponse?.error?.message || 'Cotação indisponível na Deriv.',
    };
  }

  const prop = proposalResponse.proposal;
  const askPrice = Number(prop.ask_price) || stake;

  if (contractType.startsWith('MULT')) {
    const commission = Number(prop.commission) || 0;
    const costPct = askPrice > 0 ? (commission / askPrice) * 100 : 0;
    const payoutPct = Math.max(0, 100 - costPct);
    const valid = !enforcePayoutFloor || costPct <= 6;
    return {
      valid,
      calibrated: false,
      payoutPct,
      evPct: null,
      expectedCostUsd: commission,
      askPrice,
      reason: valid
        ? `Multiplier cotado (comissão ${costPct.toFixed(2)}% · ${EXPECTED_COST_DISCLAIMER}).`
        : `Comissão elevada (${costPct.toFixed(2)}%) acima do limite.`,
    };
  }

  const payout = Number(prop.payout) || 0;
  const netProfit = Math.max(0, payout - askPrice);
  const payoutRatio = askPrice > 0 ? netProfit / askPrice : 0;
  const payoutPct = payoutRatio * 100;
  const expectedCostUsd = computeExpectedOrderCost(askPrice, payoutRatio);
  const meetsFloor = !enforcePayoutFloor || payoutPct >= minPayoutPct;

  return {
    valid: payout > 0 && meetsFloor,
    calibrated: false,
    payoutPct,
    evPct: null,
    expectedCostUsd,
    askPrice,
    reason: meetsFloor
      ? `Payout ao vivo ${payoutPct.toFixed(1)}% · ${formatExpectedOrderCostNotice(askPrice, payoutRatio)}`
      : `Payout ao vivo (${payoutPct.toFixed(1)}%) abaixo do piso da sessão Real (${minPayoutPct}%).`,
  };
}

/**
 * Formata uma data no fuso explícito da sessão (padrão: America/Sao_Paulo),
 * evitando o reset indevido às 21h de Brasília causado por UTC (`toISOString().slice(0, 10)`).
 */
export function getSessionDateKey(
  dateInput: Date | string | number,
  timeZone: string = DEFAULT_SESSION_TIMEZONE
): string {
  const date = dateInput instanceof Date ? dateInput : new Date(dateInput);
  if (Number.isNaN(date.getTime())) {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export interface QuantSessionStats {
  todayPnl: number;
  consecutiveLosses: number;
  todayTrades: number;
  openTrades: number;
  sessionDateKey: string;
  timeZone: string;
}

/**
 * Calcula estatísticas da sessão diária (stop diário e perdas consecutivas)
 * respeitando o fuso horário explícito da sessão.
 */
export function computeQuantSessionStats(
  operations: Operation[],
  options?: { now?: Date | number; timeZone?: string }
): QuantSessionStats {
  const timeZone = options?.timeZone || DEFAULT_SESSION_TIMEZONE;
  const nowDate = options?.now !== undefined ? new Date(options.now) : new Date();
  const sessionDateKey = getSessionDateKey(nowDate, timeZone);

  const todayOps = operations
    .filter((op) => op && op.timestamp && getSessionDateKey(op.timestamp, timeZone) === sessionDateKey)
    .sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));

  let todayPnl = 0;
  let consecutiveLosses = 0;
  let countingStreak = true;
  let openTrades = 0;

  for (const op of todayOps) {
    if (op.status === 'pending') {
      openTrades += 1;
      continue;
    }
    todayPnl += Number(op.result) || 0;
    if (countingStreak) {
      if (op.status === 'lost') consecutiveLosses += 1;
      else if (op.status === 'won') countingStreak = false;
    }
  }

  return {
    todayPnl,
    consecutiveLosses,
    todayTrades: todayOps.length,
    openTrades,
    sessionDateKey,
    timeZone,
  };
}

/**
 * Avalia o Go-Live Gate para Conta Real usando `evaluateGoLiveGate` + limite inferior de Wilson 95%.
 */
export function buildRealAccountGoLiveStatus(
  evidence: ShadowEvidenceInput | null | undefined,
  payoutRatio: number = DEFAULT_BINARY_PAYOUT_RATIO,
  minN: number = DEFAULT_REAL_GO_LIVE_MIN_SAMPLE
): GoLiveStatus {
  const safePayout = Number.isFinite(payoutRatio) && payoutRatio > 0 ? payoutRatio : DEFAULT_BINARY_PAYOUT_RATIO;
  const breakeven = 1 / (1 + safePayout);
  const total = Math.max(0, Math.floor(evidence?.total ?? 0));
  const wins = Math.max(0, Math.min(total, Math.round(evidence?.wins ?? 0)));
  const losses = Math.max(0, total - wins);
  const [wilsonLower] = total > 0 ? wilsonInterval(wins, total, 1.96) : [0, 1];
  const posteriorMean = total > 0 ? wins / total : 0;
  const pnl =
    evidence?.pnl !== undefined && Number.isFinite(evidence.pnl)
      ? evidence.pnl
      : wins * safePayout - losses;

  const grossProfit = wins * safePayout;
  const grossLoss = losses;
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;

  const stats: RuleEdgeStats = {
    rule: evidence?.sourceLabel || 'quant_strike_suite',
    gravityState: 'SUITE',
    symbol: 'ACTIVE',
    n: total,
    wins,
    pnl,
    posteriorMean,
    lowerBound: wilsonLower,
    avgProfit: wins > 0 ? safePayout : 0,
    avgLoss: losses > 0 ? 1 : 0,
    profitFactor,
    maxDrawdown: 0,
  };

  return evaluateGoLiveGate(stats, breakeven, minN);
}

export interface QuantDispatchGateInput {
  mode: 'manual' | 'auto' | 'arena';
  accountType: 'demo' | 'real';
  plan: QuantExecutionPlan;
  risk: QuantRiskPolicy;
  sessionGate: { allowed: boolean; reason: string };
  cooldownRemainingSec: number;
  realSessionArmed?: boolean;
  requestedStakeUsd?: number;
  now?: Date;
  timeZone?: string;
  realGoLiveStatus?: GoLiveStatus | null;
  pilotGuardrail?: { allowed: boolean; reason?: string } | null;
  liveQuote?: {
    valid: boolean;
    calibrated?: boolean;
    payoutPct?: number;
    evPct?: number | null;
    reason?: string;
  } | null;
}

/**
 * Portão único de execução compartilhado pelos modos `auto`, `arena` e `manual`:
 * - DEMO: dispara livremente por score mínimo (sem exigir vantagem comprovada).
 * - REAL: exige sessão armada manualmente, stake fixo (sem martingale), orçamento/perda máxima,
 *   horário limite da sessão e piso mínimo de payout definido pelo usuário.
 */
export function evaluateQuantDispatchGate(
  input: QuantDispatchGateInput
): { allowed: boolean; reason: string } {
  const {
    mode,
    accountType,
    plan,
    risk,
    sessionGate,
    cooldownRemainingSec,
    realSessionArmed = false,
    requestedStakeUsd,
    now = new Date(),
    timeZone = DEFAULT_SESSION_TIMEZONE,
    pilotGuardrail,
    liveQuote,
  } = input;

  if (!sessionGate.allowed) {
    return { allowed: false, reason: sessionGate.reason };
  }

  if (accountType === 'real') {
    if (!realSessionArmed) {
      return {
        allowed: false,
        reason: 'Conta Real não armada: arme manualmente esta sessão antes de operar.',
      };
    }
    if (
      typeof requestedStakeUsd === 'number' &&
      Number.isFinite(requestedStakeUsd) &&
      Math.abs(requestedStakeUsd - risk.stakeUsd) > 0.0001
    ) {
      return {
        allowed: false,
        reason: `Stake fixo obrigatório em Conta Real ($${risk.stakeUsd.toFixed(2)}); aumento/martingale ($${requestedStakeUsd.toFixed(2)}) bloqueado.`,
      };
    }
    if (!risk.maxDailyLossUsd || risk.maxDailyLossUsd <= 0 || !risk.maxDailyOrders || risk.maxDailyOrders <= 0) {
      return {
        allowed: false,
        reason: 'Perda máxima e limite de ordens são obrigatórios em Conta Real.',
      };
    }
    if (!risk.sessionEndTimeLocal) {
      return {
        allowed: false,
        reason: 'Horário de término da sessão é obrigatório em Conta Real.',
      };
    }
    if (isSessionEndTimeReached(risk.sessionEndTimeLocal, now, timeZone)) {
      return {
        allowed: false,
        reason: `Horário limite da sessão Real atingido (${risk.sessionEndTimeLocal} · ${timeZone}).`,
      };
    }
    if (pilotGuardrail && !pilotGuardrail.allowed) {
      return {
        allowed: false,
        reason: `Conta Real bloqueada pelos Guardrails: ${pilotGuardrail.reason || 'Critério de segurança não atendido.'}`,
      };
    }
    if (liveQuote) {
      if (!liveQuote.valid) {
        return {
          allowed: false,
          reason: liveQuote.reason || 'Cotação recusada em Conta Real.',
        };
      }
      if (
        typeof liveQuote.payoutPct === 'number' &&
        liveQuote.payoutPct < (risk.minPayoutPct ?? 0)
      ) {
        return {
          allowed: false,
          reason: `Payout ao vivo (${liveQuote.payoutPct.toFixed(1)}%) abaixo do piso Real (${risk.minPayoutPct}%).`,
        };
      }
    }
  }

  if (mode === 'auto' || mode === 'arena') {
    if (cooldownRemainingSec > 0) {
      return {
        allowed: false,
        reason: `Cooldown ativo (${cooldownRemainingSec}s restantes).`,
      };
    }
    const requiredScore = Math.max(risk.minScore ?? 0, risk.minConfidence ?? 0);
    const planScore = plan.score ?? plan.confidence;
    if (planScore < requiredScore) {
      return {
        allowed: false,
        reason: `Score (${planScore.toFixed(0)}) abaixo do score mínimo configurado (${requiredScore}).`,
      };
    }
    if (!plan.ready) {
      return { allowed: false, reason: plan.gateReason };
    }
    if (liveQuote && !liveQuote.valid) {
      return {
        allowed: false,
        reason: liveQuote.reason || 'Cotação indisponível na Deriv.',
      };
    }
  }

  return { allowed: true, reason: `Aprovado · ${plan.expectedCostLabel}` };
}

/**
 * Decide em tempo real se um contrato aberto vendável deve sair antecipadamente no scalp,
 * comparando o preço real de venda (`bidPrice`) com o valor esperado de deixar vencer.
 */
export function evaluateScalpDecision(
  item: LiveContractMonitorItem,
  policy: ScalpPolicy,
  nowMs = Date.now(),
  payoutRatio: number = DEFAULT_BINARY_PAYOUT_RATIO
): ScalpDecision {
  const profitPct = item.profitPct;
  const peakProfitPct = Math.max(item.peakProfitPct, profitPct);

  if (item.status !== 'open') {
    return {
      action: 'HOLD',
      reasonCode: 'HOLD',
      message: 'Contrato já liquidado.',
      profitPct,
      peakProfitPct,
    };
  }

  if (!item.isValidToSell) {
    return {
      action: 'HOLD',
      reasonCode: 'NOT_SELLABLE',
      message: 'Contrato aguardando expiração (não vendável antecipadamente).',
      profitPct,
      peakProfitPct,
    };
  }

  if (!policy.enabled) {
    return {
      action: 'HOLD',
      reasonCode: 'HOLD',
      message: 'Auto-Scalp pausado.',
      profitPct,
      peakProfitPct,
    };
  }

  const elapsedSec = Math.max(0, (nowMs - item.openedAtMs) / 1000);
  const remainingSec = item.expirationTimeMs
    ? Math.max(0, (item.expirationTimeMs - nowMs) / 1000)
    : Math.max(0, item.maxHoldSeconds - elapsedSec);

  // Valor esperado de deixar vencer sob aleatoriedade (0,5 * stake * (1 + payout))
  const expectedHoldValue = item.stake * 0.5 * (1 + payoutRatio);
  const hasRealBid = typeof item.bidPrice === 'number' && Number.isFinite(item.bidPrice) && item.bidPrice > 0;
  const bidBeatsHold = !hasRealBid || item.bidPrice! > expectedHoldValue;

  // 1. Alvo direto de scalp atingido — só vende se preço de venda real supera deixar vencer
  if (profitPct >= policy.takeProfitPct && bidBeatsHold) {
    return {
      action: 'SELL',
      reasonCode: 'SCALP_TAKE_PROFIT',
      message: `Alvo de scalp atingido (+${profitPct.toFixed(1)}% · bid $${(item.bidPrice ?? item.stake).toFixed(2)} > EV vencimento $${expectedHoldValue.toFixed(2)}).`,
      profitPct,
      peakProfitPct,
    };
  }

  // 2. Trailing scalp: armou lucro e começou a devolver (também exige bid > EV vencimento)
  if (
    peakProfitPct >= policy.trailingArmPct &&
    profitPct > 5 &&
    peakProfitPct - profitPct >= policy.trailingStepPct &&
    bidBeatsHold
  ) {
    return {
      action: 'SELL',
      reasonCode: 'SCALP_TRAILING_LOCK',
      message: `Trailing Scalp disparado (pico +${peakProfitPct.toFixed(1)}%, atual +${profitPct.toFixed(1)}%).`,
      profitPct,
      peakProfitPct,
    };
  }

  // 3. Teto de tempo para Multipliers (sempre <= 15 minutos)
  if (item.contractType.startsWith('MULT') && elapsedSec >= Math.min(900, item.maxHoldSeconds)) {
    return {
      action: 'SELL',
      reasonCode: 'SCALP_TIME_CAP',
      message: `Teto de tempo do Multiplier atingido (${Math.round(elapsedSec)}s). Encerrando posição.`,
      profitPct,
      peakProfitPct,
    };
  }

  // 4. Corte protetor antecipado (apenas após 10s e se ainda houver tempo útil)
  if (
    policy.protectiveStopEnabled &&
    elapsedSec >= 10 &&
    (item.contractType.startsWith('MULT') || remainingSec >= 18) &&
    profitPct <= -Math.abs(policy.protectiveStopPct)
  ) {
    return {
      action: 'SELL',
      reasonCode: 'SCALP_PROTECTIVE_CUT',
      message: `Corte protetor de scalp (${profitPct.toFixed(1)}% <= -${Math.abs(policy.protectiveStopPct)}%). Capital preservado.`,
      profitPct,
      peakProfitPct,
    };
  }

  return {
    action: 'HOLD',
    reasonCode: 'HOLD',
    message:
      profitPct >= policy.takeProfitPct && !bidBeatsHold
        ? `Segurando até vencer: bid real ($${(item.bidPrice ?? 0).toFixed(2)}) <= valor esperado no vencimento ($${expectedHoldValue.toFixed(2)}).`
        : peakProfitPct >= policy.trailingArmPct
          ? `Trailing armado (pico +${peakProfitPct.toFixed(1)}%, piso +${(peakProfitPct - policy.trailingStepPct).toFixed(1)}%).`
          : `Monitorando scalp (atual ${profitPct >= 0 ? '+' : ''}${profitPct.toFixed(1)}% · alvo +${policy.takeProfitPct}%).`,
    profitPct,
    peakProfitPct,
  };
}
