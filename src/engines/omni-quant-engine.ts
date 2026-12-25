// /src/engines/omni-quant-engine.ts
// Motor Matemático Institucional do Apex MT5 Omni-Desk v9.0:
// - Eficiência Fractal de Kaufman (ER)
// - Volatilidade Relativa (Wilder ATR14 + ATR Z-Score)
// - VWAP + Bandas de Keltner + Z-Score de Preço
// - Radar de Microestrutura (Tick Imbalance, Aggression Delta, Spread-to-ATR Efficiency Ratio)
// - Matriz Adaptativa Multi-Regime (Tendência Limpa, Reversão à Média, Exaustão/Spike)
// - Position Sizing Dinâmico (Deriv fracionado & B3 lotes inteiros 1 / 100)
// - Gestão de Break-Even (1R) e Trailing Stop Dinâmico por ATR
// - Arena Competitiva Shadow (3 variantes simultâneas em memória)

import {
  SHADOW_VARIANT_PRESETS,
  type MarketRegime,
  type MicrostructureSnapshot,
  type Mt5Candle,
  type Mt5Position,
  type Mt5SymbolSpec,
  type Mt5Tick,
  type OrderSide,
  type PositionSizeCalculation,
  type RegimeTelemetry,
  type RiskGovernorConfig,
  type ShadowVariantConfig,
  type ShadowVariantState,
} from '@/types/mt5-omni-desk';

export function roundToTick(price: number, spec: Mt5SymbolSpec): number {
  if (!Number.isFinite(price)) return spec.basePrice;
  const step = spec.tickSize > 0 ? spec.tickSize : spec.point;
  const snapped = Math.round(price / step) * step;
  return Number(snapped.toFixed(spec.digits));
}

export function formatMt5Price(price: number, spec: Mt5SymbolSpec): string {
  if (!Number.isFinite(price)) return '—';
  return price.toFixed(spec.digits);
}

export function formatMt5Currency(amount: number, currency: 'USD' | 'BRL'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe).toLocaleString(currency === 'BRL' ? 'pt-BR' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency === 'BRL' ? `${sign}R$ ${abs}` : `${sign}$${abs}`;
}

export function formatMt5Volume(volume: number, spec: Mt5SymbolSpec): string {
  if (!Number.isFinite(volume)) return '0';
  if (spec.volumeStep >= 1) return Math.round(volume).toString();
  const decimals = spec.volumeStep < 0.01 ? 3 : 2;
  return volume.toFixed(decimals);
}

/**
 * Calcula PnL monetário exato usando tickSize e tickValue da especificação MT5.
 */
export function calculatePnlForPriceMove(
  side: OrderSide,
  openPrice: number,
  currentPrice: number,
  volume: number,
  spec: Mt5SymbolSpec
): number {
  const diff = side === 'BUY' ? currentPrice - openPrice : openPrice - currentPrice;
  const tickSize = spec.tickSize > 0 ? spec.tickSize : spec.point;
  const ticks = diff / tickSize;
  return ticks * spec.tickValue * volume;
}

/**
 * Avalia o horário de pregão e bloqueio de leilões para ativos B3 (fuso America/Sao_Paulo),
 * liberando 24/7 para Deriv MT5.
 */
export function evaluateMarketSession(
  spec: Mt5SymbolSpec,
  nowMs: number,
  enableB3SessionGuard: boolean
): {
  sessionOpen: boolean;
  sessionStatusLabel: string;
  sessionBlockReason: string | null;
} {
  if (spec.trading24x7 || !spec.b3Schedule) {
    return {
      sessionOpen: true,
      sessionStatusLabel: '24/7 Contínuo',
      sessionBlockReason: null,
    };
  }

  if (!enableB3SessionGuard) {
    return {
      sessionOpen: true,
      sessionStatusLabel: 'Pregão B3 (Override Lab)',
      sessionBlockReason: null,
    };
  }

  const date = new Date(nowMs);
  let weekday = 'Mon';
  let hour = 12;
  let minute = 0;

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    weekday = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    hour = Number(parts.find((p) => p.type === 'hour')?.value || '12') % 24;
    minute = Number(parts.find((p) => p.type === 'minute')?.value || '0');
  } catch {
    // fallback UTC-3 caso Intl tz falhe
    const brt = new Date(nowMs - 3 * 3600 * 1000);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    weekday = days[brt.getUTCDay()];
    hour = brt.getUTCHours();
    minute = brt.getUTCMinutes();
  }

  if (weekday === 'Sat' || weekday === 'Sun') {
    return {
      sessionOpen: false,
      sessionStatusLabel: 'B3 Fechada (Fim de semana)',
      sessionBlockReason: 'Pregão B3 encerrado no fim de semana (desative Trava B3 para testar em simulação).',
    };
  }

  const currentMin = hour * 60 + minute;
  for (const win of spec.b3Schedule.auctionWindows) {
    if (currentMin >= win.startMinute && currentMin < win.endMinute) {
      return {
        sessionOpen: false,
        sessionStatusLabel: `Leilão B3 · ${win.label}`,
        sessionBlockReason: `Bloqueio automático de leilão B3 (${win.label}).`,
      };
    }
  }

  if (currentMin < spec.b3Schedule.openMinute || currentMin >= spec.b3Schedule.closeMinute) {
    return {
      sessionOpen: false,
      sessionStatusLabel: 'Fora do Pregão B3',
      sessionBlockReason: 'Fora da janela regular de pregão B3/CVM (09:00–18:25 BRT).',
    };
  }

  return {
    sessionOpen: true,
    sessionStatusLabel: 'Pregão B3 Regular',
    sessionBlockReason: null,
  };
}

/**
 * Kaufman Efficiency Ratio (ER): mede eficiência direcional vs ruído em [0, 1].
 * ER próximo de 1 indica tendência limpa; ER próximo de 0 indica ruído/consolidação.
 */
export function computeKaufmanER(closes: number[], period = 10): number {
  if (closes.length <= period) return 0.5;
  const end = closes.length - 1;
  const start = end - period;
  const netChange = Math.abs(closes[end] - closes[start]);
  let volatilitySum = 0;
  for (let i = start + 1; i <= end; i += 1) {
    volatilitySum += Math.abs(closes[i] - closes[i - 1]);
  }
  if (volatilitySum <= 1e-12) return 0;
  return Math.min(1, Math.max(0, netChange / volatilitySum));
}

/**
 * Calcula Wilder ATR(14) e Z-Score relativo do ATR contra janela recente.
 */
export function computeAtrAndZScore(
  candles: Mt5Candle[],
  atrPeriod = 14,
  zWindow = 20
): { atr14: number; atrZScore: number; trSeries: number[] } {
  if (candles.length < 2) {
    const fallback = candles[0] ? Math.max(candles[0].high - candles[0].low, 1e-6) : 0;
    return { atr14: fallback, atrZScore: 0, trSeries: [] };
  }

  const trSeries: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const c = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    trSeries.push(tr);
  }

  const atrSeries: number[] = [];
  const initLen = Math.min(atrPeriod, trSeries.length);
  let atr =
    trSeries.slice(0, initLen).reduce((acc, v) => acc + v, 0) / Math.max(1, initLen);
  atrSeries.push(atr);

  for (let i = initLen; i < trSeries.length; i += 1) {
    atr = (atr * (atrPeriod - 1) + trSeries[i]) / atrPeriod;
    atrSeries.push(atr);
  }

  const currentAtr = atrSeries[atrSeries.length - 1] || 0;
  const recent = atrSeries.slice(-zWindow);
  if (recent.length < 5) {
    return { atr14: currentAtr, atrZScore: 0, trSeries };
  }

  const mean = recent.reduce((a, b) => a + b, 0) / recent.length;
  const variance =
    recent.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / recent.length;
  const std = Math.sqrt(variance);
  const atrZScore = std > 1e-12 ? (currentAtr - mean) / std : 0;

  return { atr14: currentAtr, atrZScore, trSeries };
}

/**
 * Enriquece série de velas com VWAP de sessão e canal de Keltner (EMA20 ± 1.8 * ATR14).
 */
export function enrichCandlesWithBands(
  rawCandles: Mt5Candle[],
  emaPeriod = 20,
  keltnerMult = 1.8
): Mt5Candle[] {
  if (rawCandles.length === 0) return [];
  const alpha = 2 / (emaPeriod + 1);
  let cumPv = 0;
  let cumVol = 0;
  let ema = rawCandles[0].close;
  let rollingAtr = Math.max(rawCandles[0].high - rawCandles[0].low, rawCandles[0].close * 0.0005);

  return rawCandles.map((c, idx) => {
    const typical = (c.high + c.low + c.close) / 3;
    const vol = Math.max(1, c.realVolume || c.tickVolume || 1);
    cumPv += typical * vol;
    cumVol += vol;
    const vwap = cumVol > 0 ? cumPv / cumVol : typical;

    if (idx === 0) {
      ema = c.close;
    } else {
      ema = alpha * c.close + (1 - alpha) * ema;
      const prevClose = rawCandles[idx - 1].close;
      const tr = Math.max(
        c.high - c.low,
        Math.abs(c.high - prevClose),
        Math.abs(c.low - prevClose)
      );
      rollingAtr = (rollingAtr * 13 + tr) / 14;
    }

    return {
      ...c,
      vwap,
      keltnerMid: ema,
      keltnerUpper: ema + keltnerMult * rollingAtr,
      keltnerLower: ema - keltnerMult * rollingAtr,
    };
  });
}

/**
 * Calcula Z-Score do fechamento atual em relação à média móvel de N períodos.
 */
export function computePriceZScore(closes: number[], period = 20): number {
  if (closes.length < Math.min(8, period)) return 0;
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
  const variance =
    slice.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / slice.length;
  const std = Math.sqrt(variance);
  if (std <= 1e-12) return 0;
  return (slice[slice.length - 1] - mean) / std;
}

/**
 * Calcula telemetria de microestrutura sub-vela (Tick Imbalance, Aggression Delta, Spread/ATR).
 */
export function computeMicrostructure(
  ticks: Mt5Tick[],
  atrPrice: number,
  spec: Mt5SymbolSpec,
  config: RiskGovernorConfig,
  nowMs: number,
  windowSize = 40
): MicrostructureSnapshot {
  const recent = ticks.slice(-windowSize);
  let buyTicks = 0;
  let sellTicks = 0;
  let neutralTicks = 0;
  let buyVolume = 0;
  let sellVolume = 0;

  for (const t of recent) {
    if (t.flag === 'BUY_AGGRESSION') {
      buyTicks += 1;
      buyVolume += Math.max(1, t.volumeReal);
    } else if (t.flag === 'SELL_AGGRESSION') {
      sellTicks += 1;
      sellVolume += Math.max(1, t.volumeReal);
    } else {
      neutralTicks += 1;
    }
  }

  const activeTicks = buyTicks + sellTicks;
  const tickImbalanceRatio =
    activeTicks > 0 ? (buyTicks - sellTicks) / activeTicks : 0;
  const aggressionDelta = buyVolume - sellVolume;

  const lastTick = recent[recent.length - 1];
  const spreadPoints = lastTick ? lastTick.spreadPoints : spec.defaultSpreadPoints;
  const spreadPrice = lastTick
    ? Math.max(0, lastTick.ask - lastTick.bid)
    : spec.defaultSpreadPoints * spec.point;

  const safeAtr = Math.max(atrPrice, spec.point * 2);
  const spreadToAtrRatio = spreadPrice / safeAtr;
  const spreadBlocked = spreadToAtrRatio > config.maxSpreadToAtrRatio;

  let ticksPerSecond = 0;
  if (recent.length >= 2) {
    const elapsedSec = Math.max(
      0.5,
      (recent[recent.length - 1].timestamp - recent[0].timestamp) / 1000
    );
    ticksPerSecond = recent.length / elapsedSec;
  }

  const session = evaluateMarketSession(spec, nowMs, config.enableB3SessionGuard);

  return {
    tickWindowSize: recent.length,
    buyTicks,
    sellTicks,
    neutralTicks,
    buyVolume,
    sellVolume,
    tickImbalanceRatio,
    aggressionDelta,
    spreadPoints,
    spreadPrice,
    atrPrice: safeAtr,
    spreadToAtrRatio,
    spreadBlocked,
    ticksPerSecond,
    sessionOpen: session.sessionOpen,
    sessionStatusLabel: session.sessionStatusLabel,
    sessionBlockReason: session.sessionBlockReason,
  };
}

/**
 * Classifica o regime de mercado e avalia sinal direcional adaptado ao regime.
 */
export function classifyRegimeAndSignal(
  candles: Mt5Candle[],
  micro: MicrostructureSnapshot,
  config: RiskGovernorConfig,
  cooldownRemainingSec = 0,
  minImbalanceOverride?: number
): RegimeTelemetry {
  if (candles.length < 22) {
    const last = candles[candles.length - 1];
    return {
      regime: 'INSUFFICIENT_DATA',
      kaufmanEr: 0,
      atr14: 0,
      atrZScore: 0,
      priceZScore: 0,
      vwap: last?.close || 0,
      keltnerMid: last?.close || 0,
      keltnerUpper: last?.close || 0,
      keltnerLower: last?.close || 0,
      breakoutHigh: last?.high || 0,
      breakoutLow: last?.low || 0,
      activeStrategyName: 'Aquecimento de Série',
      cooldownRemainingSec,
      signalSide: null,
      signalStrength: 0,
      evaluationReason: 'Aguardando mínimo de 22 velas para cálculo estatístico.',
    };
  }

  const closes = candles.map((c) => c.close);
  const kaufmanEr = computeKaufmanER(closes, 10);
  const { atr14, atrZScore } = computeAtrAndZScore(candles, 14, 20);
  const priceZScore = computePriceZScore(closes, 20);

  const last = candles[candles.length - 1];
  const prevWindow = candles.slice(-11, -1);
  const breakoutHigh = Math.max(...prevWindow.map((c) => c.high));
  const breakoutLow = Math.min(...prevWindow.map((c) => c.low));

  const minImb = minImbalanceOverride ?? 0.16;

  // 1) Regime de Exaustão / Spike (Z-Score > limiar) -> Defensivo
  if (Math.abs(priceZScore) > config.spikeZThreshold || atrZScore > config.spikeZThreshold) {
    return {
      regime: 'EXHAUSTION_SPIKE',
      kaufmanEr,
      atr14,
      atrZScore,
      priceZScore,
      vwap: last.vwap,
      keltnerMid: last.keltnerMid,
      keltnerUpper: last.keltnerUpper,
      keltnerLower: last.keltnerLower,
      breakoutHigh,
      breakoutLow,
      activeStrategyName: 'Modo Defensivo (Cooldown de Spike)',
      cooldownRemainingSec: Math.max(cooldownRemainingSec, 30),
      signalSide: null,
      signalStrength: 0,
      evaluationReason: `Spike/Exaustão detectado (Z-Preço=${priceZScore.toFixed(2)}, Z-ATR=${atrZScore.toFixed(2)} > ${config.spikeZThreshold.toFixed(1)}). Novas entradas bloqueadas.`,
    };
  }

  // Bloqueio global de sessão ou spread antes de emitir sinal
  const gateBlocked = !micro.sessionOpen || micro.spreadBlocked || cooldownRemainingSec > 0;
  const gateReason = !micro.sessionOpen
    ? micro.sessionBlockReason || 'Pregão fechado.'
    : micro.spreadBlocked
      ? `Spread/ATR elevado (${(micro.spreadToAtrRatio * 100).toFixed(1)}% > ${(config.maxSpreadToAtrRatio * 100).toFixed(0)}%).`
      : cooldownRemainingSec > 0
        ? `Cooldown ativo (${cooldownRemainingSec}s restantes).`
        : null;

  // 2) Regime de Tendência Limpa (ER > 0.60) -> Breakout de Micro-Estrutura + Trailing ATR
  if (kaufmanEr > config.erTrendThreshold) {
    let signalSide: OrderSide | null = null;
    let signalStrength = 0;
    let evaluationReason = `Tendência limpa (ER=${kaufmanEr.toFixed(2)}). Monitorando rompimento de ${breakoutHigh.toFixed(2)} / ${breakoutLow.toFixed(2)}.`;

    const bullBreakout =
      last.close >= breakoutHigh - atr14 * 0.12 &&
      last.close > last.vwap &&
      micro.tickImbalanceRatio >= minImb;
    const bearBreakout =
      last.close <= breakoutLow + atr14 * 0.12 &&
      last.close < last.vwap &&
      micro.tickImbalanceRatio <= -minImb;

    if (!gateBlocked && bullBreakout) {
      signalSide = 'BUY';
      signalStrength = Math.min(1, kaufmanEr * 0.65 + Math.abs(micro.tickImbalanceRatio) * 0.5);
      evaluationReason = `Breakout comprador confirmado (ER=${kaufmanEr.toFixed(2)}, Delta +${(micro.tickImbalanceRatio * 100).toFixed(0)}%, acima da VWAP).`;
    } else if (!gateBlocked && bearBreakout) {
      signalSide = 'SELL';
      signalStrength = Math.min(1, kaufmanEr * 0.65 + Math.abs(micro.tickImbalanceRatio) * 0.5);
      evaluationReason = `Breakout vendedor confirmado (ER=${kaufmanEr.toFixed(2)}, Delta ${(micro.tickImbalanceRatio * 100).toFixed(0)}%, abaixo da VWAP).`;
    } else if (gateReason) {
      evaluationReason = `Tendência (ER=${kaufmanEr.toFixed(2)}), mas travado: ${gateReason}`;
    }

    return {
      regime: 'TREND_CLEAN',
      kaufmanEr,
      atr14,
      atrZScore,
      priceZScore,
      vwap: last.vwap,
      keltnerMid: last.keltnerMid,
      keltnerUpper: last.keltnerUpper,
      keltnerLower: last.keltnerLower,
      breakoutHigh,
      breakoutLow,
      activeStrategyName: 'Breakout Micro-Estrutura + Trailing ATR',
      cooldownRemainingSec,
      signalSide,
      signalStrength,
      evaluationReason,
    };
  }

  // 3) Regime de Consolidação / Ruído (ER < 0.30) -> Reversão à Média por Z-Score + Keltner/VWAP
  if (kaufmanEr < config.erRangeThreshold) {
    let signalSide: OrderSide | null = null;
    let signalStrength = 0;
    let evaluationReason = `Consolidação/Ruído (ER=${kaufmanEr.toFixed(2)}). Aguardando desvio em Bandas de Keltner e Z-Score.`;

    const oversoldReversion =
      (last.close <= last.keltnerLower || priceZScore <= -1.45) &&
      micro.tickImbalanceRatio >= -0.05;
    const overboughtReversion =
      (last.close >= last.keltnerUpper || priceZScore >= 1.45) &&
      micro.tickImbalanceRatio <= 0.05;

    if (!gateBlocked && oversoldReversion) {
      signalSide = 'BUY';
      signalStrength = Math.min(1, Math.abs(priceZScore) / 2.5);
      evaluationReason = `Reversão compradora na banda inferior Keltner (Z=${priceZScore.toFixed(2)}, alvo VWAP/EMA).`;
    } else if (!gateBlocked && overboughtReversion) {
      signalSide = 'SELL';
      signalStrength = Math.min(1, Math.abs(priceZScore) / 2.5);
      evaluationReason = `Reversão vendedora na banda superior Keltner (Z=+${priceZScore.toFixed(2)}, alvo VWAP/EMA).`;
    } else if (gateReason) {
      evaluationReason = `Consolidação (ER=${kaufmanEr.toFixed(2)}), mas travado: ${gateReason}`;
    }

    return {
      regime: 'MEAN_REVERSION',
      kaufmanEr,
      atr14,
      atrZScore,
      priceZScore,
      vwap: last.vwap,
      keltnerMid: last.keltnerMid,
      keltnerUpper: last.keltnerUpper,
      keltnerLower: last.keltnerLower,
      breakoutHigh,
      breakoutLow,
      activeStrategyName: 'Reversão à Média (Z-Score + Keltner/VWAP)',
      cooldownRemainingSec,
      signalSide,
      signalStrength,
      evaluationReason,
    };
  }

  // 4) Zona de Transição (0.30 <= ER <= 0.60)
  return {
    regime: 'NEUTRAL_TRANSITION',
    kaufmanEr,
    atr14,
    atrZScore,
    priceZScore,
    vwap: last.vwap,
    keltnerMid: last.keltnerMid,
    keltnerUpper: last.keltnerUpper,
    keltnerLower: last.keltnerLower,
    breakoutHigh,
    breakoutLow,
    activeStrategyName: 'Filtro de Transição (Standby)',
    cooldownRemainingSec,
    signalSide: null,
    signalStrength: 0,
    evaluationReason: gateReason
      ? `Regime em transição (ER=${kaufmanEr.toFixed(2)}) · ${gateReason}`
      : `Zona neutra (ER=${kaufmanEr.toFixed(2)} entre ${config.erRangeThreshold.toFixed(2)} e ${config.erTrendThreshold.toFixed(2)}). Preservando capital até definição clara.`,
  };
}

/**
 * Calcula níveis exatos de Stop Loss e Take Profit ajustados ao regime e ao tickSize do ativo.
 */
export function buildOrderLevels(params: {
  side: OrderSide;
  entryPrice: number;
  regime: MarketRegime;
  atrPrice: number;
  vwap: number;
  keltnerMid: number;
  spec: Mt5SymbolSpec;
  config: RiskGovernorConfig;
}): { stopLoss: number; takeProfit: number; strategyTag: string } {
  const { side, entryPrice, regime, atrPrice, vwap, keltnerMid, spec, config } = params;
  const minStopDist = Math.max(spec.tickSize * 4, spec.defaultSpreadPoints * spec.point * 2.5);
  const safeAtr = Math.max(atrPrice, minStopDist);

  if (regime === 'MEAN_REVERSION') {
    const slDist = Math.max(minStopDist, safeAtr * Math.max(1.0, config.atrSlMultiplier * 0.8));
    const meanTarget = (vwap + keltnerMid) / 2;
    const rawTpDist = Math.abs(meanTarget - entryPrice);
    const tpDist = Math.max(slDist * 1.15, Math.min(safeAtr * 2.0, rawTpDist > minStopDist ? rawTpDist : slDist * 1.4));

    return {
      stopLoss: roundToTick(side === 'BUY' ? entryPrice - slDist : entryPrice + slDist, spec),
      takeProfit: roundToTick(side === 'BUY' ? entryPrice + tpDist : entryPrice - tpDist, spec),
      strategyTag: 'MEAN_REV_KELTNER',
    };
  }

  const slDist = Math.max(minStopDist, safeAtr * config.atrSlMultiplier);
  const tpDist = Math.max(slDist * 1.4, safeAtr * config.atrTpMultiplier);
  return {
    stopLoss: roundToTick(side === 'BUY' ? entryPrice - slDist : entryPrice + slDist, spec),
    takeProfit: roundToTick(side === 'BUY' ? entryPrice + tpDist : entryPrice - tpDist, spec),
    strategyTag: regime === 'TREND_CLEAN' ? 'TREND_BREAKOUT_ATR' : 'MANUAL_OMNI_EXEC',
  };
}

/**
 * Position Sizing Institucional:
 * volume = (Equity * Risk%) / (ticks_at_risk * tick_value)
 * Arredondado ao volumeStep oficial do ativo (0.01/0.001 Deriv ou 1/100 B3) e validado na margem livre.
 */
export function calculatePositionSize(params: {
  equity: number;
  freeMargin: number;
  riskPerTradePct: number;
  entryPrice: number;
  stopLossPrice: number;
  spec: Mt5SymbolSpec;
}): PositionSizeCalculation {
  const { equity, freeMargin, riskPerTradePct, entryPrice, stopLossPrice, spec } = params;
  const stopDistancePrice = Math.abs(entryPrice - stopLossPrice);
  const tickSize = spec.tickSize > 0 ? spec.tickSize : spec.point;
  const stopDistancePoints = stopDistancePrice / (spec.point > 0 ? spec.point : tickSize);
  const ticksAtRisk = Math.max(1, stopDistancePrice / tickSize);

  const targetRiskMoney = Math.max(0, equity * (riskPerTradePct / 100));
  const riskPerUnitVolume = ticksAtRisk * spec.tickValue;

  if (riskPerUnitVolume <= 0 || equity <= 0) {
    return {
      volume: spec.volumeMin,
      riskAmount: 0,
      stopDistancePrice,
      stopDistancePoints,
      ticksAtRisk,
      estimatedMargin: spec.marginPerMinLot,
      feasible: false,
      reason: 'Stop Loss inválido ou patrimônio zerado.',
    };
  }

  const rawVolume = targetRiskMoney / riskPerUnitVolume;
  const steps = Math.floor(rawVolume / spec.volumeStep);
  let volume = steps * spec.volumeStep;

  if (volume < spec.volumeMin) {
    volume = spec.volumeMin;
  }
  if (volume > spec.volumeMax) {
    volume = spec.volumeMax;
  }

  // Normaliza precisão flutuante
  const volDecimals = spec.volumeStep >= 1 ? 0 : spec.volumeStep < 0.01 ? 3 : 2;
  volume = Number(volume.toFixed(volDecimals));

  const lotsRatio = volume / spec.volumeMin;
  let estimatedMargin = lotsRatio * spec.marginPerMinLot;

  // Se margem livre for insuficiente, reduz lote até caber com 15% de folga
  if (estimatedMargin > freeMargin * 0.85 && freeMargin > spec.marginPerMinLot) {
    const maxAffordableLots = Math.floor(
      ((freeMargin * 0.85) / spec.marginPerMinLot) * (spec.volumeMin / spec.volumeStep)
    );
    const cappedVolume = Math.max(spec.volumeMin, maxAffordableLots * spec.volumeStep);
    volume = Number(cappedVolume.toFixed(volDecimals));
    estimatedMargin = (volume / spec.volumeMin) * spec.marginPerMinLot;
  }

  const actualRiskAmount = volume * riskPerUnitVolume;
  const feasible = estimatedMargin <= freeMargin && volume >= spec.volumeMin;

  return {
    volume,
    riskAmount: actualRiskAmount,
    stopDistancePrice,
    stopDistancePoints,
    ticksAtRisk,
    estimatedMargin,
    feasible,
    reason: feasible
      ? `Lote ${formatMt5Volume(volume, spec)} dimensionado para risco de ${formatMt5Currency(actualRiskAmount, spec.currency)} (${ticksAtRisk.toFixed(0)} ticks).`
      : `Margem livre insuficiente (requer ${formatMt5Currency(estimatedMargin, spec.currency)}).`,
  };
}

/**
 * Avalia gestão ativa de posição aberta:
 * 1) Break-Even automático ao atingir `config.breakEvenAtR` (ex: 1.0R)
 * 2) Trailing Stop dinâmico por ATR após Break-Even (nunca afrouxa o stop)
 */
export function evaluatePositionManagement(params: {
  position: Mt5Position;
  tick: Mt5Tick;
  atrPrice: number;
  spec: Mt5SymbolSpec;
  config: RiskGovernorConfig;
}): {
  newStopLoss: number;
  reason: 'BREAK_EVEN' | 'TRAILING_STOP';
  logMessage: string;
} | null {
  const { position, tick, atrPrice, spec, config } = params;
  const markPrice = position.side === 'BUY' ? tick.bid : tick.ask;
  const riskPrice = Math.max(position.initialRiskPrice, spec.tickSize * 2);
  const favorableMove =
    position.side === 'BUY'
      ? markPrice - position.openPrice
      : position.openPrice - markPrice;
  const currentR = favorableMove / riskPrice;

  // 1) Break-Even em 1R (protege entrada + 1 tick de folga)
  if (!position.breakEvenArmed && currentR >= config.breakEvenAtR) {
    const beBuffer = spec.tickSize * 2;
    const targetBe = roundToTick(
      position.side === 'BUY'
        ? position.openPrice + beBuffer
        : position.openPrice - beBuffer,
      spec
    );
    const improves =
      position.side === 'BUY'
        ? targetBe > position.stopLoss + spec.tickSize * 0.5
        : targetBe < position.stopLoss - spec.tickSize * 0.5;

    if (improves) {
      return {
        newStopLoss: targetBe,
        reason: 'BREAK_EVEN',
        logMessage: `BREAK-EVEN ARMADO (${currentR.toFixed(2)}R) · Ticket #${position.ticket} · SL movido para ${formatMt5Price(targetBe, spec)}`,
      };
    }
  }

  // 2) Trailing Stop Dinâmico por ATR após Break-Even
  if (position.breakEvenArmed && currentR >= config.breakEvenAtR + 0.35) {
    const trailDist = Math.max(spec.tickSize * 4, atrPrice * config.trailingAtrMultiplier);
    const candidateSl = roundToTick(
      position.side === 'BUY' ? markPrice - trailDist : markPrice + trailDist,
      spec
    );
    const minStepImprove = Math.max(spec.tickSize * 2, atrPrice * 0.15);
    const improves =
      position.side === 'BUY'
        ? candidateSl > position.stopLoss + minStepImprove && candidateSl < markPrice - spec.tickSize
        : candidateSl < position.stopLoss - minStepImprove && candidateSl > markPrice + spec.tickSize;

    if (improves) {
      return {
        newStopLoss: candidateSl,
        reason: 'TRAILING_STOP',
        logMessage: `TRAILING ATR (${currentR.toFixed(2)}R) · Ticket #${position.ticket} · SL ajustado para ${formatMt5Price(candidateSl, spec)}`,
      };
    }
  }

  return null;
}

/**
 * Arena Competitiva Shadow em memória:
 * Roda 3 variantes de parâmetros em paralelo sobre o mesmo fluxo de mercado para
 * validar qual perfil entrega melhor Profit Factor e Expectância antes da promoção.
 */
export class ShadowArenaEngine {
  private states: ShadowVariantState[];
  private initialEquity: number;

  constructor(initialEquity = 10000) {
    this.initialEquity = initialEquity;
    this.states = this.createFreshStates(initialEquity);
  }

  private createFreshStates(initialEquity: number): ShadowVariantState[] {
    return SHADOW_VARIANT_PRESETS.map((cfg) => ({
      config: cfg,
      tradesCount: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      grossProfit: 0,
      grossLoss: 0,
      netPnl: 0,
      profitFactor: 0,
      expectancyR: 0,
      maxDrawdown: 0,
      peakEquity: initialEquity,
      equity: initialEquity,
      openPosition: null,
      lastActionNote: 'Aguardando sinal de regime',
    }));
  }

  public reset(initialEquity = this.initialEquity): ShadowVariantState[] {
    this.initialEquity = initialEquity;
    this.states = this.createFreshStates(initialEquity);
    return this.getSnapshot();
  }

  public getSnapshot(): ShadowVariantState[] {
    return this.states.map((s) => ({
      ...s,
      openPosition: s.openPosition ? { ...s.openPosition } : null,
    }));
  }

  public step(params: {
    tick: Mt5Tick;
    candles: Mt5Candle[];
    micro: MicrostructureSnapshot;
    baseConfig: RiskGovernorConfig;
    spec: Mt5SymbolSpec;
  }): { states: ShadowVariantState[]; eventLog: string | null } {
    const { tick, candles, micro, baseConfig, spec } = params;
    let eventLog: string | null = null;

    for (const variant of this.states) {
      const cfg: RiskGovernorConfig = {
        ...baseConfig,
        erTrendThreshold: variant.config.erTrendThreshold,
        erRangeThreshold: variant.config.erRangeThreshold,
        atrSlMultiplier: variant.config.atrSlMultiplier,
        atrTpMultiplier: variant.config.atrTpMultiplier,
        breakEvenAtR: variant.config.breakEvenAtR,
        trailingAtrMultiplier: variant.config.trailingAtrMultiplier,
        riskPerTradePct: variant.config.riskPerTradePct,
      };

      const evalRegime = classifyRegimeAndSignal(
        candles,
        micro,
        cfg,
        0,
        variant.config.minImbalance
      );

      // 1) Atualiza posição shadow aberta (SL / TP / BE / Trailing)
      if (variant.openPosition) {
        const pos = variant.openPosition;
        const mark = pos.side === 'BUY' ? tick.bid : tick.ask;
        const hitSl = pos.side === 'BUY' ? mark <= pos.stopLoss : mark >= pos.stopLoss;
        const hitTp = pos.side === 'BUY' ? mark >= pos.takeProfit : mark <= pos.takeProfit;

        if (hitSl || hitTp) {
          const exitPrice = hitTp ? pos.takeProfit : pos.stopLoss;
          const realized = calculatePnlForPriceMove(
            pos.side,
            pos.entryPrice,
            exitPrice,
            pos.volume,
            spec
          );
          const rMult =
            ((pos.side === 'BUY' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice) /
              Math.max(pos.initialRiskPrice, spec.tickSize));

          this.recordClosedShadowTrade(variant, realized, rMult);
          variant.openPosition = null;
          variant.lastActionNote = `${hitTp ? 'TP' : pos.breakEvenArmed ? 'BE/Trail' : 'SL'} ${realized >= 0 ? '+' : ''}${formatMt5Currency(realized, spec.currency)} (${rMult.toFixed(2)}R)`;
          eventLog = `SHADOW [${variant.config.name}] fechou ${pos.side} em ${formatMt5Price(exitPrice, spec)} (${variant.lastActionNote})`;
          continue;
        }

        // Break-Even & Trailing interno da variante shadow
        const fav = pos.side === 'BUY' ? mark - pos.entryPrice : pos.entryPrice - mark;
        const currR = fav / Math.max(pos.initialRiskPrice, spec.tickSize);
        if (!pos.breakEvenArmed && currR >= cfg.breakEvenAtR) {
          pos.stopLoss = roundToTick(
            pos.side === 'BUY'
              ? pos.entryPrice + spec.tickSize * 2
              : pos.entryPrice - spec.tickSize * 2,
            spec
          );
          pos.breakEvenArmed = true;
          variant.lastActionNote = `Break-Even armado em ${currR.toFixed(2)}R`;
        } else if (pos.breakEvenArmed && currR >= cfg.breakEvenAtR + 0.35) {
          const trail = Math.max(spec.tickSize * 4, evalRegime.atr14 * cfg.trailingAtrMultiplier);
          const candidate = roundToTick(
            pos.side === 'BUY' ? mark - trail : mark + trail,
            spec
          );
          const better =
            pos.side === 'BUY'
              ? candidate > pos.stopLoss + spec.tickSize * 2 && candidate < mark
              : candidate < pos.stopLoss - spec.tickSize * 2 && candidate > mark;
          if (better) {
            pos.stopLoss = candidate;
            variant.lastActionNote = `Trailing SL ajustado p/ ${formatMt5Price(candidate, spec)}`;
          }
        }
        continue;
      }

      // 2) Se sem posição shadow e há sinal claro, abre paper trade em memória
      if (evalRegime.signalSide && !micro.spreadBlocked && micro.sessionOpen) {
        const entryPrice = evalRegime.signalSide === 'BUY' ? tick.ask : tick.bid;
        const levels = buildOrderLevels({
          side: evalRegime.signalSide,
          entryPrice,
          regime: evalRegime.regime,
          atrPrice: evalRegime.atr14,
          vwap: evalRegime.vwap,
          keltnerMid: evalRegime.keltnerMid,
          spec,
          config: cfg,
        });
        const sizing = calculatePositionSize({
          equity: variant.equity,
          freeMargin: variant.equity * 0.9,
          riskPerTradePct: cfg.riskPerTradePct,
          entryPrice,
          stopLossPrice: levels.stopLoss,
          spec,
        });

        if (sizing.feasible) {
          variant.openPosition = {
            side: evalRegime.signalSide,
            entryPrice,
            stopLoss: levels.stopLoss,
            takeProfit: levels.takeProfit,
            initialRiskPrice: Math.abs(entryPrice - levels.stopLoss),
            volume: sizing.volume,
            breakEvenArmed: false,
            regimeAtEntry: evalRegime.regime,
            openTime: tick.timestamp,
          };
          variant.lastActionNote = `${evalRegime.signalSide} ${formatMt5Volume(sizing.volume, spec)} @ ${formatMt5Price(entryPrice, spec)}`;
        }
      }
    }

    return { states: this.getSnapshot(), eventLog };
  }

  private recordClosedShadowTrade(
    variant: ShadowVariantState,
    realizedPnl: number,
    rMultiple: number
  ) {
    variant.tradesCount += 1;
    if (realizedPnl >= 0) {
      variant.wins += 1;
      variant.grossProfit += realizedPnl;
    } else {
      variant.losses += 1;
      variant.grossLoss += Math.abs(realizedPnl);
    }
    variant.netPnl += realizedPnl;
    variant.equity = this.initialEquity + variant.netPnl;
    if (variant.equity > variant.peakEquity) {
      variant.peakEquity = variant.equity;
    }
    const dd = variant.peakEquity - variant.equity;
    if (dd > variant.maxDrawdown) {
      variant.maxDrawdown = dd;
    }
    variant.winRatePct =
      variant.tradesCount > 0 ? (variant.wins / variant.tradesCount) * 100 : 0;
    variant.profitFactor =
      variant.grossLoss > 0
        ? variant.grossProfit / variant.grossLoss
        : variant.grossProfit > 0
          ? 9.99
          : 0;
    // Média incremental de Expectância em R
    variant.expectancyR =
      variant.tradesCount === 1
        ? rMultiple
        : (variant.expectancyR * (variant.tradesCount - 1) + rMultiple) /
          variant.tradesCount;
  }

  public getRecommendedLeader(): ShadowVariantConfig | null {
    const eligible = this.states.filter((s) => s.tradesCount >= 2);
    if (eligible.length === 0) return null;
    const sorted = [...eligible].sort((a, b) => {
      const scoreA = a.expectancyR * 100 + a.netPnl * 0.05 - a.maxDrawdown * 0.03;
      const scoreB = b.expectancyR * 100 + b.netPnl * 0.05 - b.maxDrawdown * 0.03;
      return scoreB - scoreA;
    });
    return sorted[0]?.config || null;
  }
}
