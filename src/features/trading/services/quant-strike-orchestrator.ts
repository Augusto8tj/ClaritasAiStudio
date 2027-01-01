// /src/features/trading/services/quant-strike-orchestrator.ts
/**
 * Motor unificado de decisão estatística, seleção adaptativa de contrato/duração
 * (5–10 ticks ou 15s–15m) e saída antecipada por scalp (mark-to-market).
 *
 * Não promete lucro garantido: exige edge/consenso verificável, valida limites
 * reais da corretora (`contracts_for`) e payout ao vivo (`proposal`), e aplica
 * travas rígidas de gestão de risco (especialmente em conta Real).
 */

import type { CandleData, DurationLimits, DurationUnit, TickData } from '@/lib/types';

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
  strategyName?: string;
  recommendedDurationSec?: number;
}

export interface QuantRiskPolicy {
  stakeUsd: number;
  maxDailyLossUsd: number;
  dailyProfitTargetUsd: number;
  maxConsecutiveLosses: number;
  maxConcurrentTrades: number;
  cooldownSeconds: number;
  minConfidence: number;
  minEvPct: number;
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
  estimatedWinProb: number;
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
  maxConsecutiveLosses: 3,
  maxConcurrentTrades: 1,
  cooldownSeconds: 20,
  minConfidence: 68,
  minEvPct: 1.5,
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
}): QuantExecutionPlan {
  const { symbol, signal, micro, capabilities, risk, scalp, promotedEdge } = args;

  const hasMatchingEdge =
    promotedEdge &&
    promotedEdge.symbol.replace(/^frx/i, '').toUpperCase() ===
      symbol.replace(/^frx/i, '').toUpperCase();

  // 1. Determinar direção e confiança combinando HF + Microestrutura + Edge Promovido
  let direction: 'rise' | 'fall' = signal?.direction ?? (micro.tickDirection === 'fall' ? 'fall' : 'rise');
  let confidence = signal?.confidence ?? 0;
  let edgeSource: QuantExecutionPlan['edgeSource'] = 'live_hf';

  if (signal && hasMatchingEdge && promotedEdge) {
    const edgeAgrees =
      promotedEdge.directionBias === 'both' ||
      promotedEdge.directionBias === signal.direction;
    if (edgeAgrees) {
      confidence = Math.min(96, signal.confidence + Math.min(10, Math.max(3, promotedEdge.evPct * 1.4)));
      edgeSource = 'hybrid_confluence';
    } else {
      confidence = Math.max(0, signal.confidence - 14);
    }
  } else if (!signal && hasMatchingEdge && promotedEdge && promotedEdge.directionBias !== 'both') {
    // Se existe edge promovido com viés direcional e microestrutura confirma
    const microConfirms =
      (promotedEdge.directionBias === 'rise' && (micro.tickImpulseZ > 0.6 || micro.rsi14 < 38)) ||
      (promotedEdge.directionBias === 'fall' && (micro.tickImpulseZ < -0.6 || micro.rsi14 > 62));
    if (microConfirms) {
      direction = promotedEdge.directionBias;
      confidence = Math.min(86, Math.round(promotedEdge.winRate * 100) + 12);
      edgeSource = 'promoted_research';
    }
  }

  // Fallback de sinal de microestrutura puro (apenas para leitura no card — gate de confiança continua protegendo)
  if (!signal && confidence === 0 && micro.tickDirection !== 'neutral' && Math.abs(micro.tickImpulseZ) >= 1.45) {
    direction = micro.tickDirection;
    confidence = Math.min(72, Math.round(52 + Math.abs(micro.tickImpulseZ) * 8));
  }

  // Probabilidade estimada conservadora (evita superestimação irreal)
  const baseProbFromConf = 0.49 + Math.min(0.14, Math.max(0, (confidence - 55) * 0.0032));
  const estimatedWinProb =
    hasMatchingEdge && promotedEdge
      ? Math.min(0.68, Math.max(0.5, (baseProbFromConf + promotedEdge.winRate) / 2))
      : baseProbFromConf;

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

  // Escolha automática do tipo de contrato
  const wantsMultiplier =
    capabilities.supportsMultiplier &&
    (risk.contractMode === 'multiplier' ||
      (risk.contractMode === 'auto' &&
        (!capabilities.supportsRiseFall ||
          (risk.preferScalpable &&
            scalp.enabled &&
            micro.regime === 'IMPULSE_TREND' &&
            risk.windowMode !== 'ticks_5_10'))));

  const wantsReset =
    !wantsMultiplier &&
    capabilities.supportsReset &&
    canTimed &&
    (risk.contractMode === 'reset' ||
      (risk.contractMode === 'auto' && micro.regime === 'STEADY_TREND' && micro.kaufmanER > 0.42));

  if (wantsMultiplier) {
    contractType = direction === 'rise' ? 'MULTUP' : 'MULTDOWN';
    multiplier = pickSafeMultiplier(capabilities.multiplierRange, symbol);
    duration = 0;
    durationUnit = 'm';
    scalable = true;
    // Teto rígido de 15 minutos (900s) conforme especificação
    const researchSec = hasMatchingEdge && promotedEdge ? promotedEdge.recommendedMinutes * 60 : scalp.maxMultiplierHoldSec;
    maxHoldSeconds = Math.min(900, Math.max(30, researchSec));
    reasons.push(
      `Multiplier x${multiplier} selecionado para capturar tendência forte (${micro.regime}) com saída instantânea por scalp (teto ${Math.round(maxHoldSeconds / 60)} min).`
    );
  } else {
    contractType = wantsReset
      ? direction === 'rise'
        ? 'RESETCALL'
        : 'RESETPUT'
      : direction === 'rise'
        ? 'CALL'
        : 'PUT';

    // Seleciona duração entre 5-10 ticks ou 15s-15m
    const useTicks =
      canTicks &&
      !wantsReset &&
      (risk.windowMode === 'ticks_5_10' ||
        (risk.windowMode === 'auto' &&
          !risk.preferScalpable &&
          Math.abs(micro.tickImpulseZ) >= 1.55) ||
        (risk.windowMode === 'auto' &&
          !canTimed &&
          canTicks) ||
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
        `Explosão de micro-impulso (Z=${micro.tickImpulseZ.toFixed(2)}): minicontrato rápido de ${duration} ticks.`
      );
    } else if (canTimed) {
      // Escolhe entre 15s..59s (se suportado e regime ágil) ou 1m..15m (máximo 15 minutos)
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
        `${wantsReset ? 'Reset' : 'Rise/Fall'} de ${duration}${durationUnit} compatível com a corretora e habilitado para saída antecipada no scalp.`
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

  if (hasMatchingEdge && promotedEdge) {
    reasons.push(
      `Reforçado por pesquisa validada (${promotedEdge.ruleLabel} · EV ${promotedEdge.evPct >= 0 ? '+' : ''}${promotedEdge.evPct.toFixed(1)}%).`
    );
  }

  const hasValidBrokerContract =
    (contractType.startsWith('MULT') && capabilities.supportsMultiplier) ||
    (contractType.startsWith('RESET') && capabilities.supportsReset && canTimed) ||
    ((contractType === 'CALL' || contractType === 'PUT') && (canTicks || canTimed));

  let ready = true;
  let gateReason = 'Sinal aprovado para execução.';

  if (!hasValidBrokerContract) {
    ready = false;
    gateReason = 'Este ativo não oferece contrato compatível na janela de 5–10 ticks ou 15s–15m agora.';
  } else if (confidence < risk.minConfidence) {
    ready = false;
    gateReason = `Confiança atual (${confidence.toFixed(0)}%) abaixo do mínimo exigido (${risk.minConfidence}%).`;
  } else if (micro.regime === 'COMPRESSION' && !hasMatchingEdge) {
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
    estimatedWinProb,
    scalpable: scalable,
    maxHoldSeconds,
    regime: micro.regime,
    edgeSource,
    rationale: reasons.join(' '),
    horizonLabel,
  };
}

/**
 * Avalia cotação real (`proposal`) da Deriv antes de disparar ordem automática.
 */
export function evaluateProposalEv(args: {
  proposalResponse: any;
  stake: number;
  estimatedWinProb: number;
  contractType: SupportedQuantContract;
}): {
  valid: boolean;
  payoutPct: number;
  evPct: number;
  askPrice: number;
  reason: string;
} {
  const { proposalResponse, stake, estimatedWinProb, contractType } = args;
  if (!proposalResponse || proposalResponse.error || !proposalResponse.proposal) {
    return {
      valid: false,
      payoutPct: 0,
      evPct: -100,
      askPrice: stake,
      reason: proposalResponse?.error?.message || 'Cotação indisponível na Deriv.',
    };
  }

  const prop = proposalResponse.proposal;
  const askPrice = Number(prop.ask_price) || stake;

  if (contractType.startsWith('MULT')) {
    const commission = Number(prop.commission) || 0;
    const costPct = askPrice > 0 ? (commission / askPrice) * 100 : 0;
    // Para Multipliers, avaliamos edge líquido contra comissão de abertura
    const edgeApproxPct = (estimatedWinProb - 0.5) * 200 - costPct;
    return {
      valid: costPct <= 6,
      payoutPct: Math.max(0, 100 - costPct),
      evPct: edgeApproxPct,
      askPrice,
      reason:
        costPct <= 6
          ? `Multiplier cotado (comissão ${costPct.toFixed(2)}%).`
          : `Comissão elevada (${costPct.toFixed(2)}%) para scalp.`,
    };
  }

  const payout = Number(prop.payout) || 0;
  const netProfit = Math.max(0, payout - askPrice);
  const payoutRatio = askPrice > 0 ? netProfit / askPrice : 0;
  const payoutPct = payoutRatio * 100;
  const evRatio = estimatedWinProb * payoutRatio - (1 - estimatedWinProb);
  const evPct = evRatio * 100;

  return {
    valid: payoutPct >= 55,
    payoutPct,
    evPct,
    askPrice,
    reason: `Payout ao vivo ${payoutPct.toFixed(1)}% · EV estimado ${evPct >= 0 ? '+' : ''}${evPct.toFixed(2)}%.`,
  };
}

/**
 * Decide em tempo real se um contrato aberto vendável deve sair antecipadamente no scalp.
 */
export function evaluateScalpDecision(
  item: LiveContractMonitorItem,
  policy: ScalpPolicy,
  nowMs = Date.now()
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

  // 1. Alvo direto de scalp atingido
  if (profitPct >= policy.takeProfitPct) {
    return {
      action: 'SELL',
      reasonCode: 'SCALP_TAKE_PROFIT',
      message: `Alvo de scalp atingido (+${profitPct.toFixed(1)}% >= +${policy.takeProfitPct}%). Lucro garantido.`,
      profitPct,
      peakProfitPct,
    };
  }

  // 2. Trailing scalp: armou lucro e começou a devolver
  if (
    peakProfitPct >= policy.trailingArmPct &&
    profitPct > 5 &&
    peakProfitPct - profitPct >= policy.trailingStepPct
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
      peakProfitPct >= policy.trailingArmPct
        ? `Trailing armado (pico +${peakProfitPct.toFixed(1)}%, piso +${(peakProfitPct - policy.trailingStepPct).toFixed(1)}%).`
        : `Monitorando scalp (atual ${profitPct >= 0 ? '+' : ''}${profitPct.toFixed(1)}% · alvo +${policy.takeProfitPct}%).`,
    profitPct,
    peakProfitPct,
  };
}
