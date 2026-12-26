// /src/engines/omni-v10-quant-engine.ts
// Motor matemático e estatístico institucional do Apex Omni-Desk v10:
// - Filtro de Kalman 1D (posição + velocidade / inclinação normalizada por ATR + inovação Z-Score)
// - Expoente de Hurst via Rescaled Range (R/S multi-escala)
// - Entropia Normalizada de Retornos (Shannon + Padrões Ordinais Bandt-Pompe)
// - Eficiência Fractal de Kaufman (ER) + Wilder ATR(14) + VWAP + Bandas de Keltner
// - Validador Walk-Forward Out-of-Sample (OOS) com Bootstrap por Bloco (mulberry32)
// - Dimensionamento Kelly Bayesiano Fracionário (Beta-Binomial + Quarter-Kelly)
// - Economia exata de Deriv Multipliers (MULTUP/MULTDOWN, seleção segura de multiplicador,
//   Break-Even 1R e Trailing Stop ATR)

import type {
  BayesianKellySnapshot,
  HunterAssetScanResult,
  OmniV10AssetSpec,
  OmniV10Candle,
  OmniV10ClosedTrade,
  OmniV10HunterVerdict,
  OmniV10Position,
  OmniV10QuantTelemetry,
  OmniV10Regime,
  OmniV10RiskConfig,
  OmniV10ShadowVariant,
  OmniV10Side,
  OmniV10SignalDecision,
  OmniV10StrategyTag,
  OmniV10Tick,
} from '@/types/omni-desk-v10';

export const OMNI_V10_ASSET_UNIVERSE: OmniV10AssetSpec[] = [
  {
    symbol: '1HZ10V',
    label: 'Volatility 10 (1s) Index',
    shortLabel: 'V10 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [40, 100, 200, 300, 400],
    defaultMultiplier: 100,
    estimatedCommissionBps: 3.5,
    estimatedSpreadBps: 1.5,
    fallbackBasePrice: 9120.4,
    fallbackBarVolPct: 0.00055,
  },
  {
    symbol: '1HZ25V',
    label: 'Volatility 25 (1s) Index',
    shortLabel: 'V25 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [20, 40, 100, 200],
    defaultMultiplier: 40,
    estimatedCommissionBps: 4.5,
    estimatedSpreadBps: 2.0,
    fallbackBasePrice: 486250.0,
    fallbackBarVolPct: 0.0011,
  },
  {
    symbol: '1HZ50V',
    label: 'Volatility 50 (1s) Index',
    shortLabel: 'V50 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 40,
    estimatedCommissionBps: 5.5,
    estimatedSpreadBps: 2.5,
    fallbackBasePrice: 281450.0,
    fallbackBarVolPct: 0.0018,
  },
  {
    symbol: '1HZ75V',
    label: 'Volatility 75 (1s) Index',
    shortLabel: 'V75 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 20,
    estimatedCommissionBps: 6.5,
    estimatedSpreadBps: 3.0,
    fallbackBasePrice: 5420.8,
    fallbackBarVolPct: 0.0026,
  },
  {
    symbol: '1HZ100V',
    label: 'Volatility 100 (1s) Index',
    shortLabel: 'V100 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 20,
    estimatedCommissionBps: 7.5,
    estimatedSpreadBps: 3.5,
    fallbackBasePrice: 1440.25,
    fallbackBarVolPct: 0.0034,
  },
  {
    symbol: 'R_10',
    label: 'Volatility 10 Index',
    shortLabel: 'V10',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 3,
    pipSize: 0.001,
    is24x7: true,
    supportedMultipliers: [40, 100, 200, 300, 400],
    defaultMultiplier: 100,
    estimatedCommissionBps: 3.5,
    estimatedSpreadBps: 1.5,
    fallbackBasePrice: 6320.125,
    fallbackBarVolPct: 0.0005,
  },
  {
    symbol: 'R_25',
    label: 'Volatility 25 Index',
    shortLabel: 'V25',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 3,
    pipSize: 0.001,
    is24x7: true,
    supportedMultipliers: [20, 40, 100, 200],
    defaultMultiplier: 40,
    estimatedCommissionBps: 4.5,
    estimatedSpreadBps: 2.0,
    fallbackBasePrice: 2154.45,
    fallbackBarVolPct: 0.0011,
  },
  {
    symbol: 'R_50',
    label: 'Volatility 50 Index',
    shortLabel: 'V50',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 4,
    pipSize: 0.0001,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 40,
    estimatedCommissionBps: 5.5,
    estimatedSpreadBps: 2.5,
    fallbackBasePrice: 168.425,
    fallbackBarVolPct: 0.0018,
  },
  {
    symbol: 'R_75',
    label: 'Volatility 75 Index',
    shortLabel: 'V75',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 4,
    pipSize: 0.0001,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 20,
    estimatedCommissionBps: 6.5,
    estimatedSpreadBps: 3.0,
    fallbackBasePrice: 125420.5,
    fallbackBarVolPct: 0.0026,
  },
  {
    symbol: 'R_100',
    label: 'Volatility 100 Index',
    shortLabel: 'V100',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 20,
    estimatedCommissionBps: 7.5,
    estimatedSpreadBps: 3.5,
    fallbackBasePrice: 1185.6,
    fallbackBarVolPct: 0.0033,
  },
  {
    symbol: 'stpRNG',
    label: 'Step Index (24/7)',
    shortLabel: 'STEP',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 2,
    pipSize: 0.1,
    is24x7: true,
    supportedMultipliers: [100, 200, 400, 750],
    defaultMultiplier: 200,
    estimatedCommissionBps: 2.5,
    estimatedSpreadBps: 1.0,
    fallbackBasePrice: 8425.3,
    fallbackBarVolPct: 0.00035,
  },
  {
    symbol: 'frxEURUSD',
    label: 'EUR / USD',
    shortLabel: 'EUR/USD',
    assetClass: 'FOREX',
    decimals: 5,
    pipSize: 0.00001,
    is24x7: false,
    supportedMultipliers: [50, 100, 200, 500],
    defaultMultiplier: 200,
    estimatedCommissionBps: 1.8,
    estimatedSpreadBps: 1.0,
    fallbackBasePrice: 1.08425,
    fallbackBarVolPct: 0.00032,
  },
  {
    symbol: 'frxGBPUSD',
    label: 'GBP / USD',
    shortLabel: 'GBP/USD',
    assetClass: 'FOREX',
    decimals: 5,
    pipSize: 0.00001,
    is24x7: false,
    supportedMultipliers: [50, 100, 200, 500],
    defaultMultiplier: 200,
    estimatedCommissionBps: 2.1,
    estimatedSpreadBps: 1.3,
    fallbackBasePrice: 1.2714,
    fallbackBarVolPct: 0.00038,
  },
  {
    symbol: 'frxUSDJPY',
    label: 'USD / JPY',
    shortLabel: 'USD/JPY',
    assetClass: 'FOREX',
    decimals: 3,
    pipSize: 0.001,
    is24x7: false,
    supportedMultipliers: [50, 100, 200, 500],
    defaultMultiplier: 200,
    estimatedCommissionBps: 2.0,
    estimatedSpreadBps: 1.2,
    fallbackBasePrice: 152.84,
    fallbackBarVolPct: 0.00036,
  },
  {
    symbol: 'frxXAUUSD',
    label: 'Ouro (XAU / USD)',
    shortLabel: 'XAU/USD',
    assetClass: 'METALS_CRYPTO',
    decimals: 2,
    pipSize: 0.01,
    is24x7: false,
    supportedMultipliers: [20, 50, 100, 200],
    defaultMultiplier: 100,
    estimatedCommissionBps: 3.0,
    estimatedSpreadBps: 1.8,
    fallbackBasePrice: 2685.4,
    fallbackBarVolPct: 0.00065,
  },
  {
    symbol: 'cryBTCUSD',
    label: 'Bitcoin (BTC / USD)',
    shortLabel: 'BTC/USD',
    assetClass: 'METALS_CRYPTO',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [20, 50, 100],
    defaultMultiplier: 50,
    estimatedCommissionBps: 8.0,
    estimatedSpreadBps: 4.5,
    fallbackBasePrice: 92450.0,
    fallbackBarVolPct: 0.0016,
  },
];

export const OMNI_V10_BANKROLL_PRESETS = [
  { label: '$10 Micro', bankrollUsd: 10, fixedStakeUsd: 1.0, dailyMaxLossUsd: 3.0, dailyProfitTargetUsd: 5.0, hwmLockMinProfitUsd: 2.0 },
  { label: '$25 Starter', bankrollUsd: 25, fixedStakeUsd: 1.5, dailyMaxLossUsd: 6.0, dailyProfitTargetUsd: 12.0, hwmLockMinProfitUsd: 4.0 },
  { label: '$50 Padrão', bankrollUsd: 50, fixedStakeUsd: 2.0, dailyMaxLossUsd: 10.0, dailyProfitTargetUsd: 20.0, hwmLockMinProfitUsd: 6.0 },
  { label: '$100 Quant', bankrollUsd: 100, fixedStakeUsd: 3.0, dailyMaxLossUsd: 18.0, dailyProfitTargetUsd: 35.0, hwmLockMinProfitUsd: 10.0 },
  { label: '$500 Desk', bankrollUsd: 500, fixedStakeUsd: 10.0, dailyMaxLossUsd: 60.0, dailyProfitTargetUsd: 120.0, hwmLockMinProfitUsd: 30.0 },
] as const;

export const DEFAULT_OMNI_V10_RISK_CONFIG: OmniV10RiskConfig = {
  bankrollUsd: 50,
  stakeMode: 'FIXED_STAKE',
  fixedStakeUsd: 2.0,
  maxKellyRiskPct: 5.0,
  multiplierOverride: 0, // 0 = seleção automática segura por ATR
  maxConcurrentPositions: 1,
  dailyMaxLossUsd: 10.0,
  dailyProfitTargetUsd: 20.0,
  hwmProfitLockEnabled: true,
  hwmLockMinProfitUsd: 6.0,
  consecutiveLossLimit: 3,
  cooldownMinutes: 5,
  erTrendThreshold: 0.48,
  erRangeThreshold: 0.3,
  entropyMaxThreshold: 0.97,
  maxSpreadToAtrRatio: 0.24,
  atrStopMult: 1.35,
  atrTakeProfitMult: 2.05,
  trailingAtrMult: 0.85,
  breakEvenTriggerR: 0.9,
  paperSlippageBps: 1.5,
  autoRotateToBestAsset: false,
  autoScanIntervalMin: 0,
};

export function getOmniV10AssetSpec(symbol: string): OmniV10AssetSpec {
  return (
    OMNI_V10_ASSET_UNIVERSE.find((a) => a.symbol === symbol) ?? OMNI_V10_ASSET_UNIVERSE[0]
  );
}

export function formatV10Price(price: number, decimals: number): string {
  if (!Number.isFinite(price)) return '—';
  return price.toFixed(Math.max(0, Math.min(6, decimals)));
}

export function formatUsd(value: number, showSign = false): string {
  if (!Number.isFinite(value)) return '$0.00';
  const abs = Math.abs(value).toFixed(2);
  if (value < 0) return `-$${abs}`;
  if (showSign && value > 0) return `+$${abs}`;
  return `$${abs}`;
}

export function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

/** PRNG determinístico Mulberry32 para reprodutibilidade do bootstrap OOS. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 1. FILTRO DE KALMAN 1D (MODELO DE VELOCIDADE CONSTANTE)
 * Estado: [x_t (preço filtrado), v_t (velocidade / drift por barra)]
 * Separa tendência real de ruído de microestrutura com atraso mínimo.
 */
export interface KalmanPoint {
  price: number;
  velocity: number;
  innovationZ: number;
}

export function computeKalmanSeries(closes: number[], atrs: number[]): KalmanPoint[] {
  if (closes.length === 0) return [];
  let x = closes[0];
  let v = 0;
  // Matriz de covariância P 2x2 simétrica
  let p00 = 1.0;
  let p01 = 0.0;
  let p11 = 0.25;

  const out: KalmanPoint[] = [];

  for (let i = 0; i < closes.length; i += 1) {
    const z = closes[i];
    const atr = Math.max(atrs[i] || Math.abs(z) * 0.0005, 1e-8);
    const rObs = atr * atr * 1.15; // Variância de medição escalada por ATR²
    const qPos = atr * atr * 0.14; // Ruído de processo na posição
    const qVel = atr * atr * 0.035; // Ruído de processo na velocidade

    // Predição: x_pred = x + v, v_pred = 0.92 * v (amortecimento suave para evitar overshoot)
    const decay = 0.92;
    const xPred = x + v;
    const vPred = v * decay;

    const pp00 = p00 + 2 * p01 + p11 + qPos;
    const pp01 = (p01 + p11) * decay;
    const pp11 = p11 * decay * decay + qVel;

    // Inovação (resíduo)
    const innovation = z - xPred;
    const sVar = Math.max(pp00 + rObs, 1e-12);
    const k0 = pp00 / sVar;
    const k1 = pp01 / sVar;

    // Atualização Bayesiana
    x = xPred + k0 * innovation;
    v = vPred + k1 * innovation;

    p00 = Math.max(1e-12, (1 - k0) * pp00);
    p01 = (1 - k0) * pp01;
    p11 = Math.max(1e-12, pp11 - k1 * pp01);

    const innovationZ = clamp(innovation / Math.sqrt(sVar), -6, 6);
    out.push({
      price: x,
      velocity: v,
      innovationZ,
    });
  }

  return out;
}

/**
 * 2. EXPOENTE DE HURST (ANÁLISE RESCALED RANGE R/S MULTI-ESCALA)
 * H > 0.55 => Série persistente (tendência)
 * H ~ 0.50 => Passeio aleatório (movimento browniano)
 * H < 0.45 => Anti-persistente (reversão à média / Ornstein-Uhlenbeck)
 */
export function computeHurstExponent(closes: number[]): number {
  if (closes.length < 28) return 0.5;
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i += 1) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      returns.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  const nTotal = returns.length;
  if (nTotal < 24) return 0.5;

  const candidateScales = [8, 12, 16, 24, 32, 48, 64].filter((s) => s <= Math.floor(nTotal / 2));
  if (candidateScales.length < 2) return 0.5;

  const logX: number[] = [];
  const logY: number[] = [];

  for (const scale of candidateScales) {
    const blocks = Math.floor(nTotal / scale);
    let rsSum = 0;
    let validBlocks = 0;

    for (let b = 0; b < blocks; b += 1) {
      const start = b * scale;
      let mean = 0;
      for (let k = 0; k < scale; k += 1) mean += returns[start + k];
      mean /= scale;

      let cum = 0;
      let minCum = 0;
      let maxCum = 0;
      let sqDiff = 0;

      for (let k = 0; k < scale; k += 1) {
        const diff = returns[start + k] - mean;
        cum += diff;
        if (cum < minCum) minCum = cum;
        if (cum > maxCum) maxCum = cum;
        sqDiff += diff * diff;
      }

      const std = Math.sqrt(sqDiff / scale);
      const range = maxCum - minCum;
      if (std > 1e-12 && range > 0) {
        rsSum += range / std;
        validBlocks += 1;
      }
    }

    if (validBlocks > 0) {
      logX.push(Math.log(scale));
      logY.push(Math.log(rsSum / validBlocks));
    }
  }

  if (logX.length < 2) return 0.5;

  // Correção de viés de amostra finita de Anis-Lloyd (1976):
  // Em amostras curtas (N<=120), o R/S clássico de ruído branco tem inclinação esperada ~0.58-0.64 (> 0.50).
  // Subtraímos o E[R/S] teórico do ruído branco em cada escala e recentramos em 0.50!
  const expectedWhiteNoiseLogY = logX.map((lx) => {
    const n = Math.round(Math.exp(lx));
    let sum = 0;
    for (let r = 1; r < n; r += 1) {
      sum += Math.sqrt((n - r) / r);
    }
    const factor =
      n <= 340
        ? (n - 0.5) / n / Math.sqrt((n * Math.PI) / 2)
        : 1 / Math.sqrt((n * Math.PI) / 2);
    const eRs = Math.max(1e-6, factor * sum);
    return Math.log(eRs);
  });

  const olsSlope = (xs: number[], ys: number[]): number => {
    const mX = xs.reduce((s, v) => s + v, 0) / xs.length;
    const mY = ys.reduce((s, v) => s + v, 0) / ys.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i += 1) {
      const dx = xs[i] - mX;
      num += dx * (ys[i] - mY);
      den += dx * dx;
    }
    return den <= 1e-12 ? 0.5 : num / den;
  };

  const rawSlope = olsSlope(logX, logY);
  const expectedSlope = olsSlope(logX, expectedWhiteNoiseLogY);
  const correctedHurst = 0.5 + (rawSlope - expectedSlope);
  return clamp(correctedHurst, 0.15, 0.85);
}

/**
 * 3. ENTROPIA NORMALIZADA DE RETORNOS (SHANNON + PERMUTAÇÃO BANDT-POMPE ORDEM 3)
 * Valor próximo de 1.0 indica ruído máximo / imprevisibilidade (bloqueia entradas).
 */
export function computeReturnEntropy(closes: number[], window = 64): number {
  const slice = closes.slice(-Math.max(20, window));
  if (slice.length < 16) return 0.5;

  const returns: number[] = [];
  for (let i = 1; i < slice.length; i += 1) {
    returns.push(slice[i] - slice[i - 1]);
  }

  // Parte A: Entropia de Shannon em 5 faixas normalizadas por desvio-padrão
  const mean = returns.reduce((s, v) => s + v, 0) / returns.length;
  const variance =
    returns.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(1, returns.length);
  const std = Math.sqrt(variance);
  if (std <= 1e-12) return 0.2;

  const bins = [0, 0, 0, 0, 0];
  for (const r of returns) {
    const z = (r - mean) / std;
    if (z < -1.1) bins[0] += 1;
    else if (z < -0.35) bins[1] += 1;
    else if (z <= 0.35) bins[2] += 1;
    else if (z <= 1.1) bins[3] += 1;
    else bins[4] += 1;
  }

  let shannon = 0;
  for (const count of bins) {
    if (count > 0) {
      const p = count / returns.length;
      shannon -= p * Math.log2(p);
    }
  }
  const shannonNorm = clamp(shannon / Math.log2(5), 0, 1);

  // Parte B: Entropia de Permutação (Bandt-Pompe d=3 -> 6 padrões ordinais possíveis)
  const patternCounts = new Map<string, number>();
  const totalPatterns = Math.max(1, slice.length - 2);
  for (let i = 0; i < slice.length - 2; i += 1) {
    const triple = [
      { v: slice[i], idx: 0 },
      { v: slice[i + 1], idx: 1 },
      { v: slice[i + 2], idx: 2 },
    ].sort((a, b) => a.v - b.v || a.idx - b.idx);
    const key = `${triple[0].idx}${triple[1].idx}${triple[2].idx}`;
    patternCounts.set(key, (patternCounts.get(key) ?? 0) + 1);
  }

  let permEntropy = 0;
  for (const count of patternCounts.values()) {
    const p = count / totalPatterns;
    permEntropy -= p * Math.log2(p);
  }
  const permNorm = clamp(permEntropy / Math.log2(6), 0, 1);

  return clamp(shannonNorm * 0.45 + permNorm * 0.55, 0, 1);
}

/** 4. EFICIÊNCIA FRACTAL DE KAUFMAN (ER) */
export function computeKaufmanER(closes: number[], period = 14): number {
  if (closes.length <= period) return 0.5;
  const end = closes.length - 1;
  const change = Math.abs(closes[end] - closes[end - period]);
  let volatility = 0;
  for (let i = end - period + 1; i <= end; i += 1) {
    volatility += Math.abs(closes[i] - closes[i - 1]);
  }
  if (volatility <= 1e-12) return 0;
  return clamp(change / volatility, 0, 1);
}

/** 5. ENRIQUECIMENTO DE VELAS COM ATR, VWAP, KELTNER, KALMAN E KAUFMAN ER */
export function enrichOmniV10Candles(
  rawCandles: Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    tickVolume?: number;
  }>,
  atrPeriod = 14,
  emaPeriod = 20,
  keltnerMult = 1.8
): OmniV10Candle[] {
  if (rawCandles.length === 0) return [];

  const trs: number[] = [];
  const atrs: number[] = [];
  const closes: number[] = [];
  const emaAlpha = 2 / (emaPeriod + 1);

  let ema = rawCandles[0].close;
  let cumPv = 0;
  let cumVol = 0;

  for (let i = 0; i < rawCandles.length; i += 1) {
    const c = rawCandles[i];
    closes.push(c.close);

    const prevClose = i > 0 ? rawCandles[i - 1].close : c.open;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    trs.push(tr);

    if (i === 0) {
      atrs.push(Math.max(tr, Math.abs(c.close) * 0.0004));
    } else if (i < atrPeriod) {
      const avg = trs.reduce((s, v) => s + v, 0) / trs.length;
      atrs.push(Math.max(avg, Math.abs(c.close) * 0.0002));
    } else {
      const nextAtr = (atrs[i - 1] * (atrPeriod - 1) + tr) / atrPeriod;
      atrs.push(Math.max(nextAtr, Math.abs(c.close) * 0.0001));
    }
  }

  const kalman = computeKalmanSeries(closes, atrs);
  const out: OmniV10Candle[] = [];

  for (let i = 0; i < rawCandles.length; i += 1) {
    const c = rawCandles[i];
    const vol = Math.max(1, c.tickVolume ?? Math.round(((c.high - c.low) / Math.max(atrs[i], 1e-8)) * 18 + 8));
    const typical = (c.high + c.low + c.close) / 3;

    // Reseta âncora VWAP a cada bloco de 120 velas (2h rolling) para manter aderência intraday
    if (i % 120 === 0) {
      cumPv = typical * vol;
      cumVol = vol;
    } else {
      cumPv += typical * vol;
      cumVol += vol;
    }
    const vwap = cumVol > 0 ? cumPv / cumVol : c.close;

    ema = i === 0 ? c.close : emaAlpha * c.close + (1 - emaAlpha) * ema;
    const atr = atrs[i];
    const erWindow = closes.slice(Math.max(0, i - 14), i + 1);
    const kaufmanEr = erWindow.length >= 15 ? computeKaufmanER(erWindow, 14) : 0.5;

    out.push({
      timestamp: c.timestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tickVolume: vol,
      vwap,
      keltnerMid: ema,
      keltnerUpper: ema + atr * keltnerMult,
      keltnerLower: ema - atr * keltnerMult,
      atr,
      kalmanPrice: kalman[i].price,
      kalmanVelocity: kalman[i].velocity,
      kalmanInnovationZ: kalman[i].innovationZ,
      kaufmanEr,
    });
  }

  return out;
}

/** 6. SELEÇÃO AUTOMÁTICA E SEGURA DE MULTIPLICADOR DERIV BASEADA NA DISTÂNCIA DO STOP ATR */
export function selectOptimalMultiplier(
  spec: OmniV10AssetSpec,
  entryPrice: number,
  stopDistancePts: number,
  overrideMultiplier: number
): number {
  if (overrideMultiplier > 0 && spec.supportedMultipliers.includes(overrideMultiplier)) {
    return overrideMultiplier;
  }
  if (entryPrice <= 0 || stopDistancePts <= 0) {
    return spec.defaultMultiplier;
  }
  // Distância percentual do Stop ATR. Margem conservadora (~1.9x abaixo do stop-out Deriv) reduz comissão e protege contra spikes.
  const stopPct = stopDistancePts / entryPrice;
  const maxSafeMultiplier = 0.52 / Math.max(stopPct, 1e-6);

  const sorted = [...spec.supportedMultipliers].sort((a, b) => a - b);
  let chosen = sorted[0];
  for (const m of sorted) {
    if (m <= maxSafeMultiplier) {
      chosen = m;
    }
  }
  return chosen;
}

/** 7. CÁLCULO EXATO DE P&L E NÍVEIS USD PARA CONTRATO DERIV MULTIPLIER */
export function computeMultiplierPnlUsd(params: {
  side: OmniV10Side;
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  currentPrice: number;
  commissionUsd: number;
}): { pnlUsd: number; stoppedOut: boolean } {
  const { side, stakeUsd, multiplier, entryPrice, currentPrice, commissionUsd } = params;
  if (entryPrice <= 0 || stakeUsd <= 0) {
    return { pnlUsd: 0, stoppedOut: false };
  }
  const dir = side === 'MULTUP' ? 1 : -1;
  const returnPct = ((currentPrice - entryPrice) / entryPrice) * dir;
  const rawPnl = stakeUsd * multiplier * returnPct - commissionUsd;
  if (rawPnl <= -stakeUsd) {
    return { pnlUsd: -stakeUsd, stoppedOut: true };
  }
  return { pnlUsd: Number(rawPnl.toFixed(2)), stoppedOut: false };
}

export function computeMultiplierOrderUsdLimits(params: {
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  stopDistancePts: number;
  takeProfitDistancePts: number;
}): { stopLossUsd: number; takeProfitUsd: number } {
  const { stakeUsd, multiplier, entryPrice, stopDistancePts, takeProfitDistancePts } = params;
  const slPct = stopDistancePts / Math.max(entryPrice, 1e-8);
  const tpPct = takeProfitDistancePts / Math.max(entryPrice, 1e-8);
  // Stop Loss em USD nunca excede 95% do stake (para ficar antes do stop-out automático da Deriv)
  const stopLossUsd = Number(clamp(stakeUsd * multiplier * slPct, 0.25, stakeUsd * 0.95).toFixed(2));
  const takeProfitUsd = Number(Math.max(0.35, stakeUsd * multiplier * tpPct).toFixed(2));
  return { stopLossUsd, takeProfitUsd };
}

/**
 * 8. TELEMETRIA QUANTITATIVA COMPLETA (HURST + ENTROPIA + KALMAN + ER + MICROESTRUTURA)
 */
export function computeOmniV10Telemetry(
  candles: OmniV10Candle[],
  recentTicks: OmniV10Tick[],
  spec: OmniV10AssetSpec,
  config: OmniV10RiskConfig,
  precomputed?: { hurstExponent?: number; returnEntropy?: number }
): OmniV10QuantTelemetry {
  if (candles.length < 18) {
    const lastPrice = candles[candles.length - 1]?.close ?? spec.fallbackBasePrice;
    return {
      regime: 'RANDOM_WALK_NOISE',
      regimeLabel: 'Aguardando Histórico',
      regimeConfidence: 0,
      hurstExponent: 0.5,
      returnEntropy: 0.5,
      kaufmanEr: 0.5,
      kalmanPrice: lastPrice,
      kalmanVelocity: 0,
      kalmanSlopeNormalized: 0,
      kalmanInnovationZ: 0,
      atr: lastPrice * 0.001,
      atrPct: 0.001,
      atrZScore: 0,
      priceZScore: 0,
      spreadBps: spec.estimatedSpreadBps,
      spreadToAtrRatio: 0.1,
      spreadBlocked: false,
      tickImbalance: 0,
      aggressionDelta: 0,
      vwap: lastPrice,
      keltnerUpper: lastPrice,
      keltnerLower: lastPrice,
      breakoutHigh: lastPrice,
      breakoutLow: lastPrice,
      recommendedStrategy: 'WAIT',
      vetoReason: 'Aguardando velas mínimas para calibração estatística',
    };
  }

  const closes = candles.map((c) => c.close);
  const latest = candles[candles.length - 1];
  const hurstExponent =
    typeof precomputed?.hurstExponent === 'number'
      ? precomputed.hurstExponent
      : computeHurstExponent(closes.slice(-120));
  const returnEntropy =
    typeof precomputed?.returnEntropy === 'number'
      ? precomputed.returnEntropy
      : computeReturnEntropy(closes, 64);
  const kaufmanEr = latest.kaufmanEr;

  // ATR Z-Score (volatilidade relativa sobre janela de 30 velas)
  const atrWindow = candles.slice(-30).map((c) => c.atr);
  const atrMean = atrWindow.reduce((s, v) => s + v, 0) / atrWindow.length;
  const atrStd = Math.sqrt(
    atrWindow.reduce((s, v) => s + (v - atrMean) * (v - atrMean), 0) / atrWindow.length
  );
  const atrZScore = atrStd > 1e-10 ? clamp((latest.atr - atrMean) / atrStd, -5, 6) : 0;

  // Price Z-Score verdadeiro em janela móvel de 20 velas (igual ao v9.1 — nunca distorce por tendência longa!)
  const zWin = closes.slice(-20);
  const zMean = zWin.reduce((s, v) => s + v, 0) / zWin.length;
  const zStd = Math.sqrt(
    zWin.reduce((s, v) => s + (v - zMean) * (v - zMean), 0) / zWin.length
  );
  const priceZScore = zStd > 1e-10 ? clamp((latest.close - zMean) / zStd, -5, 5) : 0;

  // Choque instantâneo da última vela (em múltiplos de ATR)
  const lastBarShockAtr = Math.abs(latest.close - latest.open) / Math.max(latest.atr, 1e-8);

  const kalmanSlopeNormalized = clamp(
    latest.kalmanVelocity / Math.max(latest.atr, 1e-8),
    -4,
    4
  );

  // Breakout bounds (últimas 8 velas excluindo a atual)
  const lookback = candles.slice(-9, -1);
  const breakoutHigh = Math.max(...lookback.map((c) => c.high));
  const breakoutLow = Math.min(...lookback.map((c) => c.low));

  // Microestrutura de Ticks (últimos 24 ticks)
  const tickSlice = recentTicks.slice(-24);
  let buyAgg = 0;
  let sellAgg = 0;
  for (const t of tickSlice) {
    if (t.aggressor === 'BUY') buyAgg += 1;
    else if (t.aggressor === 'SELL') sellAgg += 1;
  }
  const totalAgg = buyAgg + sellAgg;
  const tickImbalance = totalAgg > 0 ? (buyAgg - sellAgg) / totalAgg : 0;
  const aggressionDelta = buyAgg - sellAgg;

  const latestTick = tickSlice[tickSlice.length - 1];
  const spreadBps = latestTick ? latestTick.spreadBps : spec.estimatedSpreadBps;
  const atrPct = latest.atr / Math.max(latest.close, 1e-8);
  const spreadPrice = latest.close * (spreadBps / 10000);
  const spreadToAtrRatio = spreadPrice / Math.max(latest.atr, 1e-8);
  const spreadBlocked = spreadToAtrRatio > config.maxSpreadToAtrRatio;

  // Classificação Multi-Regime v10 (Hurst Anis-Lloyd + Entropia + Kaufman ER + Choque real)
  let regime: OmniV10Regime = 'RANDOM_WALK_NOISE';
  let regimeLabel = 'Transição / Monitorando';
  let recommendedStrategy: OmniV10StrategyTag | 'WAIT' = 'WAIT';
  let vetoReason: string | null = null;
  let regimeConfidence = 0.45;

  if (Math.abs(atrZScore) > 3.5 || Math.abs(priceZScore) > 3.15 || lastBarShockAtr > 3.2) {
    regime = 'EXHAUSTION_SPIKE';
    regimeLabel = 'Exaustão / Spike';
    recommendedStrategy = 'WAIT';
    vetoReason = `Spike extremo detectado (ATR-Z ${atrZScore.toFixed(2)}, P-Z ${priceZScore.toFixed(2)})`;
    regimeConfidence = 0.9;
  } else if (returnEntropy >= config.entropyMaxThreshold) {
    regime = 'ENTROPY_BLOCK';
    regimeLabel = 'Bloqueio por Entropia';
    recommendedStrategy = 'WAIT';
    vetoReason = `Entropia ${(returnEntropy * 100).toFixed(1)}% >= teto ${(config.entropyMaxThreshold * 100).toFixed(1)}% (ruído puro)`;
    regimeConfidence = 0.85;
  } else if (
    kaufmanEr >= config.erTrendThreshold &&
    (hurstExponent >= 0.43 || (kaufmanEr >= 0.6 && Math.abs(kalmanSlopeNormalized) >= 0.14))
  ) {
    regime = 'TREND_PERSISTENT';
    regimeLabel = 'Tendência Persistente';
    recommendedStrategy = 'TREND_KALMAN_BREAKOUT';
    regimeConfidence = clamp(
      0.55 + (kaufmanEr - config.erTrendThreshold) * 1.1 + Math.max(0, hurstExponent - 0.5) * 0.85,
      0.54,
      0.98
    );
  } else if (kaufmanEr <= config.erRangeThreshold && hurstExponent <= 0.62) {
    regime = 'MEAN_REVERSION';
    regimeLabel = 'Reversão à Média (OU)';
    recommendedStrategy = 'MEAN_REV_KELTNER_OU';
    regimeConfidence = clamp(
      0.54 + (config.erRangeThreshold - kaufmanEr) * 1.1 + (0.52 - hurstExponent) * 0.85,
      0.52,
      0.96
    );
  } else if (Math.abs(kalmanSlopeNormalized) >= 0.16 && Math.abs(tickImbalance) >= 0.18) {
    regime = 'TREND_PERSISTENT';
    regimeLabel = 'Fluxo Kalman Direcional';
    recommendedStrategy = 'TREND_KALMAN_BREAKOUT';
    regimeConfidence = clamp(
      0.52 + Math.abs(kalmanSlopeNormalized) * 0.35 + Math.abs(tickImbalance) * 0.25,
      0.52,
      0.88
    );
  } else {
    regime = 'RANDOM_WALK_NOISE';
    regimeLabel = 'Zona Neutra (Aguardando Fluxo)';
    recommendedStrategy = 'WAIT';
    vetoReason = `Aguardando confluência direcional (ER=${kaufmanEr.toFixed(2)}, H=${hurstExponent.toFixed(2)}, Kalman=${kalmanSlopeNormalized.toFixed(2)})`;
    regimeConfidence = 0.4;
  }

  if (spreadBlocked && !vetoReason) {
    vetoReason = `Spread/ATR ${(spreadToAtrRatio * 100).toFixed(1)}% acima do teto ${(config.maxSpreadToAtrRatio * 100).toFixed(0)}%`;
  }

  return {
    regime,
    regimeLabel,
    regimeConfidence,
    hurstExponent,
    returnEntropy,
    kaufmanEr,
    kalmanPrice: latest.kalmanPrice,
    kalmanVelocity: latest.kalmanVelocity,
    kalmanSlopeNormalized,
    kalmanInnovationZ: latest.kalmanInnovationZ,
    atr: latest.atr,
    atrPct,
    atrZScore,
    priceZScore,
    spreadBps,
    spreadToAtrRatio,
    spreadBlocked,
    tickImbalance,
    aggressionDelta,
    vwap: latest.vwap,
    keltnerUpper: latest.keltnerUpper,
    keltnerLower: latest.keltnerLower,
    breakoutHigh,
    breakoutLow,
    recommendedStrategy,
    vetoReason,
  };
}

/**
 * 9. DIMENSIONAMENTO KELLY BAYESIANO FRACIONÁRIO (BETA-BINOMIAL + QUARTER-KELLY)
 * Usa prior conservador Beta(6, 6) para evitar super-alavancagem em amostras pequenas.
 */
export function computeBayesianKellySnapshot(
  closedTrades: OmniV10ClosedTrade[],
  bankrollUsd: number,
  config: OmniV10RiskConfig
): BayesianKellySnapshot {
  const priorAlpha = 6;
  const priorBeta = 6;

  let wins = 0;
  let losses = 0;
  let sumWinR = 0;
  let sumLossR = 0;

  for (const t of closedTrades) {
    if (t.rMultiple > 0.05) {
      wins += 1;
      sumWinR += t.rMultiple;
    } else if (t.rMultiple < -0.05) {
      losses += 1;
      sumLossR += Math.abs(t.rMultiple);
    }
  }

  const sampleSize = wins + losses;
  const posteriorWinRate = (priorAlpha + wins) / (priorAlpha + priorBeta + sampleSize);
  const avgWinR = wins > 0 ? sumWinR / wins : 1.35;
  const avgLossR = losses > 0 ? sumLossR / losses : 1.0;
  const payoffRatio = avgWinR / Math.max(avgLossR, 0.25);

  const expectancyR = posteriorWinRate * avgWinR - (1 - posteriorWinRate) * avgLossR;
  const rawKellyFraction = Math.max(0, posteriorWinRate - (1 - posteriorWinRate) / payoffRatio);
  const quarterKellyFraction = rawKellyFraction * 0.25;

  const maxSafeStakeUsd = Number(
    Math.max(1.0, bankrollUsd * (config.maxKellyRiskPct / 100)).toFixed(2)
  );
  const kellyStake = bankrollUsd * quarterKellyFraction;
  const recommendedStakeUsd = Number(
    clamp(kellyStake, 1.0, Math.min(maxSafeStakeUsd, Math.max(1.0, bankrollUsd * 0.15))).toFixed(2)
  );

  return {
    priorAlpha,
    priorBeta,
    sampleSize,
    posteriorWinRate,
    avgWinR,
    avgLossR,
    expectancyR,
    rawKellyFraction,
    quarterKellyFraction,
    recommendedStakeUsd,
    maxSafeStakeUsd,
  };
}

/**
 * 10. AVALIADOR DE SINAL QUANTITATIVO v10 (TENDÊNCIA KALMAN BREAKOUT & REVERSÃO KELTNER-OU)
 */
export function evaluateOmniV10Signal(params: {
  candles: OmniV10Candle[];
  telemetry: OmniV10QuantTelemetry;
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  kelly: BayesianKellySnapshot;
  currentBid: number;
  currentAsk: number;
}): OmniV10SignalDecision {
  const { candles, telemetry, spec, config, kelly, currentBid, currentAsk } = params;
  const mid = (currentBid + currentAsk) / 2;

  const hold = (blockedBy: string): OmniV10SignalDecision => ({
    action: 'HOLD',
    strategy: 'TREND_KALMAN_BREAKOUT',
    regime: telemetry.regime,
    confidence: telemetry.regimeConfidence,
    entryPrice: mid,
    stopLossPrice: mid,
    takeProfitPrice: mid,
    stopDistancePts: 0,
    rewardRiskRatio: 0,
    multiplier: spec.defaultMultiplier,
    stakeUsd: config.fixedStakeUsd,
    stopLossUsd: 0,
    takeProfitUsd: 0,
    reason: blockedBy,
    blockedBy,
  });

  if (candles.length < 20) return hold('Aguardando 20 velas M1 para convergência Kalman/ATR');
  if (telemetry.spreadBlocked) return hold(telemetry.vetoReason ?? 'Spread acima do limite');
  if (telemetry.regime === 'EXHAUSTION_SPIKE') return hold(telemetry.vetoReason ?? 'Spike extremo');
  if (telemetry.regime === 'ENTROPY_BLOCK') return hold(telemetry.vetoReason ?? 'Entropia elevada');
  if (telemetry.regime === 'RANDOM_WALK_NOISE') return hold(telemetry.vetoReason ?? 'Regime neutro');

  const latest = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const atr = Math.max(telemetry.atr, mid * 0.0002);

  // Tendência macro da EMA20 nas últimas 8 barras (impede vender reversão contra rali forte ou comprar contra queda livre!)
  const ema8Ago = candles[Math.max(0, candles.length - 9)].keltnerMid;
  const macroEmaSlopeAtr = (latest.keltnerMid - ema8Ago) / atr;
  const hasLiveTicks = telemetry.aggressionDelta !== 0 || telemetry.tickImbalance !== 0;

  let side: OmniV10Side | null = null;
  let strategy: OmniV10StrategyTag = 'TREND_KALMAN_BREAKOUT';
  let reason = '';

  if (telemetry.regime === 'TREND_PERSISTENT') {
    strategy = 'TREND_KALMAN_BREAKOUT';
    const bullishSlope =
      telemetry.kalmanSlopeNormalized >= 0.08 &&
      macroEmaSlopeAtr >= 0.04 &&
      latest.close > latest.keltnerMid &&
      telemetry.priceZScore <= 2.35;
    const bearishSlope =
      telemetry.kalmanSlopeNormalized <= -0.08 &&
      macroEmaSlopeAtr <= -0.04 &&
      latest.close < latest.keltnerMid &&
      telemetry.priceZScore >= -2.35;

    // Caminho 1: Rompimento de micro-estrutura (8 barras) alinhado com EMA20 e Kalman
    const breakoutUp =
      latest.close >= telemetry.breakoutHigh - atr * 0.14 &&
      latest.close > latest.kalmanPrice;
    const breakoutDown =
      latest.close <= telemetry.breakoutLow + atr * 0.14 &&
      latest.close < latest.kalmanPrice;

    // Caminho 2: Continuação / Pullback na curva de Kalman (alta assertividade em tendências limpas)
    const pullbackUp =
      telemetry.kalmanSlopeNormalized >= 0.12 &&
      latest.close > latest.kalmanPrice &&
      latest.close > prev.close &&
      latest.low <= latest.kalmanPrice + atr * 0.65;
    const pullbackDown =
      telemetry.kalmanSlopeNormalized <= -0.12 &&
      latest.close < latest.kalmanPrice &&
      latest.close < prev.close &&
      latest.high >= latest.kalmanPrice - atr * 0.65;

    // Confirmação real de fluxo direcional (igual ao v9.1 quando há ticks ao vivo; corpo da vela em OOS histórico)
    const flowUpOk = hasLiveTicks
      ? telemetry.tickImbalance >= 0.12
      : latest.close >= latest.open;
    const flowDownOk = hasLiveTicks
      ? telemetry.tickImbalance <= -0.12
      : latest.close <= latest.open;

    if (bullishSlope && (breakoutUp || pullbackUp) && flowUpOk) {
      side = 'MULTUP';
      reason = `${breakoutUp ? 'Breakout' : 'Pullback Kalman'} Comprador (ER=${telemetry.kaufmanEr.toFixed(2)}, H=${telemetry.hurstExponent.toFixed(2)}) · Fluxo +${(telemetry.tickImbalance * 100).toFixed(0)}% · Kalman +${telemetry.kalmanSlopeNormalized.toFixed(2)}ATR`;
    } else if (bearishSlope && (breakoutDown || pullbackDown) && flowDownOk) {
      side = 'MULTDOWN';
      reason = `${breakoutDown ? 'Breakout' : 'Pullback Kalman'} Vendedor (ER=${telemetry.kaufmanEr.toFixed(2)}, H=${telemetry.hurstExponent.toFixed(2)}) · Fluxo ${(telemetry.tickImbalance * 100).toFixed(0)}% · Kalman ${telemetry.kalmanSlopeNormalized.toFixed(2)}ATR`;
    } else {
      return hold('Tendência ativa, aguardando rompimento/pullback com fluxo direcional confirmado');
    }
  } else if (telemetry.regime === 'MEAN_REVERSION') {
    strategy = 'MEAN_REV_KELTNER_OU';
    const barRange = Math.max(latest.high - latest.low, atr * 0.1);
    const lowerRejection = (latest.close - latest.low) / barRange >= 0.18 || latest.close > prev.low;
    const upperRejection = (latest.high - latest.close) / barRange >= 0.18 || latest.close < prev.high;

    // Trava Anti-Contra-Tendência: NUNCA vende reversão contra EMA20/Kalman disparando para cima (e vice-versa!)
    const macroNotCrashing = macroEmaSlopeAtr >= -0.35 && telemetry.kalmanSlopeNormalized >= -0.08;
    const macroNotRallied = macroEmaSlopeAtr <= 0.35 && telemetry.kalmanSlopeNormalized <= 0.08;

    const oversoldTouch =
      (latest.close <= latest.keltnerLower || telemetry.priceZScore <= -1.45) &&
      lowerRejection &&
      macroNotCrashing;
    const overboughtTouch =
      (latest.close >= latest.keltnerUpper || telemetry.priceZScore >= 1.45) &&
      upperRejection &&
      macroNotRallied;

    // Exige desaceleração real do fluxo contra a ponta esticada (igual ao v9.1!)
    const revUpFlowOk = hasLiveTicks ? telemetry.tickImbalance >= -0.06 : true;
    const revDownFlowOk = hasLiveTicks ? telemetry.tickImbalance <= 0.06 : true;

    if (oversoldTouch && revUpFlowOk) {
      side = 'MULTUP';
      reason = `Reversão OU Compradora (ER=${telemetry.kaufmanEr.toFixed(2)}, H=${telemetry.hurstExponent.toFixed(2)}) · Keltner Inferior / Z=${telemetry.priceZScore.toFixed(2)} · Fluxo estabilizado`;
    } else if (overboughtTouch && revDownFlowOk) {
      side = 'MULTDOWN';
      reason = `Reversão OU Vendedora (ER=${telemetry.kaufmanEr.toFixed(2)}, H=${telemetry.hurstExponent.toFixed(2)}) · Keltner Superior / Z=+${telemetry.priceZScore.toFixed(2)} · Fluxo estabilizado`;
    } else {
      return hold('Consolidação OU ativa, aguardando esticamento Keltner/Z±1.45 sem contra-fluxo');
    }
  }

  if (!side) return hold('Sem gatilho confirmado');

  const entryPrice = side === 'MULTUP' ? currentAsk : currentBid;
  const slMult = strategy === 'MEAN_REV_KELTNER_OU' ? Math.max(1.0, config.atrStopMult * 0.85) : config.atrStopMult;
  const stopDistancePts = atr * slMult;

  let takeProfitDistancePts: number;
  if (strategy === 'MEAN_REV_KELTNER_OU') {
    // Geometria vencedora do v9.1: alvo ancorado na média local (72% EMA20 + 28% VWAP), CAPADO em 1.15R–1.48R!
    const meanTarget = latest.keltnerMid * 0.72 + latest.vwap * 0.28;
    const rawMeanDist = Math.abs(meanTarget - entryPrice);
    const candidateDist = rawMeanDist > atr * 0.5 ? rawMeanDist : stopDistancePts * 1.32;
    takeProfitDistancePts = clamp(
      candidateDist,
      stopDistancePts * 1.15,
      Math.min(atr * 1.95, stopDistancePts * 1.48)
    );
  } else {
    takeProfitDistancePts = Math.max(stopDistancePts * 1.35, atr * config.atrTakeProfitMult);
  }

  const stopLossPrice =
    side === 'MULTUP' ? entryPrice - stopDistancePts : entryPrice + stopDistancePts;
  const takeProfitPrice =
    side === 'MULTUP' ? entryPrice + takeProfitDistancePts : entryPrice - takeProfitDistancePts;

  const multiplier = selectOptimalMultiplier(
    spec,
    entryPrice,
    stopDistancePts,
    config.multiplierOverride
  );

  const stakeUsd =
    config.stakeMode === 'BAYESIAN_KELLY'
      ? kelly.recommendedStakeUsd
      : Number(Math.max(1.0, config.fixedStakeUsd).toFixed(2));

  const { stopLossUsd, takeProfitUsd } = computeMultiplierOrderUsdLimits({
    stakeUsd,
    multiplier,
    entryPrice,
    stopDistancePts,
    takeProfitDistancePts,
  });

  return {
    action: side === 'MULTUP' ? 'BUY_MULTUP' : 'BUY_MULTDOWN',
    strategy,
    regime: telemetry.regime,
    confidence: telemetry.regimeConfidence,
    entryPrice,
    stopLossPrice,
    takeProfitPrice,
    stopDistancePts,
    rewardRiskRatio: Number((takeProfitDistancePts / Math.max(stopDistancePts, 1e-8)).toFixed(2)),
    multiplier,
    stakeUsd,
    stopLossUsd,
    takeProfitUsd,
    reason,
    blockedBy: null,
  };
}

/**
 * 11. GOVERNADOR DE POSIÇÃO: BREAK-EVEN 1R + TRAILING STOP ATR + CONVERSÃO PARA DERIV CONTRACT_UPDATE
 */
export function evaluatePositionProtection(params: {
  position: OmniV10Position;
  currentPrice: number;
  atr: number;
  config: OmniV10RiskConfig;
}): {
  updatedPosition: OmniV10Position;
  shouldClose: boolean;
  closeReason: OmniV10ClosedTrade['closeReason'] | null;
  stopLossMoved: boolean;
  protectionEvent: string | null;
} {
  const { position, currentPrice, atr, config } = params;
  const dir = position.side === 'MULTUP' ? 1 : -1;
  const initialRiskPts = Math.max(
    Math.abs(position.entryPrice - position.initialStopLossPrice),
    position.entryPrice * 0.0001
  );

  const movePts = (currentPrice - position.entryPrice) * dir;
  const rMultiple = movePts / initialRiskPts;
  const maxFavorableR = Math.max(position.maxFavorableR, rMultiple);
  const maxAdverseR = Math.min(position.maxAdverseR, rMultiple);

  const { pnlUsd, stoppedOut } = computeMultiplierPnlUsd({
    side: position.side,
    stakeUsd: position.stakeUsd,
    multiplier: position.multiplier,
    entryPrice: position.entryPrice,
    currentPrice,
    commissionUsd: position.commissionUsd,
  });

  let stopLossPrice = position.stopLossPrice;
  let breakEvenArmed = position.breakEvenArmed;
  let trailingUpdates = position.trailingUpdates;
  let stopLossMoved = false;
  let protectionEvent: string | null = null;

  // Passo A: Break-Even automático (trava preço na entrada + folga de comissão + 0.08R positivo)
  if (!breakEvenArmed && rMultiple >= config.breakEvenTriggerR) {
    const commissionPts =
      position.entryPrice * (position.commissionUsd / Math.max(position.stakeUsd * position.multiplier, 1));
    const beBuffer = Math.max(commissionPts * 1.4, initialRiskPts * 0.08);
    const bePrice =
      position.side === 'MULTUP'
        ? position.entryPrice + beBuffer
        : position.entryPrice - beBuffer;

    const improves =
      position.side === 'MULTUP' ? bePrice > stopLossPrice : bePrice < stopLossPrice;
    if (improves) {
      stopLossPrice = bePrice;
      breakEvenArmed = true;
      stopLossMoved = true;
      protectionEvent = `Break-Even ${config.breakEvenTriggerR.toFixed(2)}R armado em ${bePrice.toFixed(4)}`;
    }
  }

  // Passo B: Trailing Stop Dinâmico por ATR após Break-Even armado (trava mais justa em Reversão à Média)
  if (breakEvenArmed && rMultiple >= config.breakEvenTriggerR + 0.25 && atr > 0) {
    const effectiveTrailMult =
      position.strategyAtEntry === 'MEAN_REV_KELTNER_OU'
        ? Math.min(config.trailingAtrMult, 0.7)
        : config.trailingAtrMult;
    const trailDist = atr * effectiveTrailMult;
    const candidateSl =
      position.side === 'MULTUP' ? currentPrice - trailDist : currentPrice + trailDist;
    const minStep = atr * 0.12;
    const improves =
      position.side === 'MULTUP'
        ? candidateSl > stopLossPrice + minStep
        : candidateSl < stopLossPrice - minStep;

    if (improves) {
      stopLossPrice = candidateSl;
      trailingUpdates += 1;
      stopLossMoved = true;
      protectionEvent = `Trailing Stop ATR #${trailingUpdates} elevado para ${candidateSl.toFixed(4)} (${rMultiple.toFixed(2)}R)`;
    }
  }

  // Verifica gatilhos de encerramento
  let shouldClose = false;
  let closeReason: OmniV10ClosedTrade['closeReason'] | null = null;

  if (stoppedOut) {
    shouldClose = true;
    closeReason = 'STOP_OUT';
  } else if (
    (position.side === 'MULTUP' && currentPrice >= position.takeProfitPrice) ||
    (position.side === 'MULTDOWN' && currentPrice <= position.takeProfitPrice)
  ) {
    shouldClose = true;
    closeReason = 'TAKE_PROFIT';
  } else if (
    (position.side === 'MULTUP' && currentPrice <= stopLossPrice) ||
    (position.side === 'MULTDOWN' && currentPrice >= stopLossPrice)
  ) {
    shouldClose = true;
    if (trailingUpdates > 0) closeReason = 'TRAILING_STOP';
    else if (breakEvenArmed) closeReason = 'BREAK_EVEN';
    else closeReason = 'STOP_LOSS';
  }

  const updatedPosition: OmniV10Position = {
    ...position,
    currentPrice,
    stopLossPrice,
    floatingPnlUsd: pnlUsd,
    rMultiple: Number(rMultiple.toFixed(2)),
    maxFavorableR: Number(maxFavorableR.toFixed(2)),
    maxAdverseR: Number(maxAdverseR.toFixed(2)),
    breakEvenArmed,
    trailingUpdates,
  };

  return {
    updatedPosition,
    shouldClose,
    closeReason,
    stopLossMoved,
    protectionEvent,
  };
}

/**
 * 12. VALIDADOR WALK-FORWARD OUT-OF-SAMPLE (OOS) PARA O CAÇADOR DE MELHORES ATIVOS
 * Roda a estratégia EXATA v10 (Kalman + Hurst + Entropia + ER + Break-Even 1R + Trailing ATR)
 * na cauda Out-of-Sample das velas M1 reais da Deriv, descontando spread, slippage e comissão!
 */
export function runWalkForwardOosValidation(params: {
  rawCandles: Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    tickVolume?: number;
  }>;
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  dataSource: 'DERIV_WS' | 'FALLBACK_SIM';
}): HunterAssetScanResult {
  const { rawCandles, spec, config, dataSource } = params;
  const enriched = enrichOmniV10Candles(rawCandles);
  const latest = enriched[enriched.length - 1];
  const currentPrice = latest?.close ?? spec.fallbackBasePrice;

  if (enriched.length < 60) {
    return {
      symbol: spec.symbol,
      label: spec.label,
      shortLabel: spec.shortLabel,
      assetClass: spec.assetClass,
      candlesAnalyzed: enriched.length,
      currentPrice,
      hurstExponent: 0.5,
      returnEntropy: 0.5,
      kaufmanEr: 0.5,
      kalmanSlopeNormalized: 0,
      atrPct: 0.001,
      oosTrades: 0,
      oosWinRate: 0,
      oosProfitFactor: 0,
      oosExpectancyR: 0,
      oosSharpe: 0,
      oosMaxDrawdownR: 0,
      oosNetR: 0,
      bootstrapLowerCiR: 0,
      compositeScore: 0,
      verdict: 'BLOQUEADO',
      recommendedStrategy: 'WAIT',
      recommendedMultiplier: spec.defaultMultiplier,
      blockReason: 'Histórico insuficiente (< 60 velas M1)',
      dataSource,
      scannedAt: Date.now(),
    };
  }

  // Warmup nos primeiros 35% e OOS estrito nos últimos 65%
  const oosStart = Math.max(30, Math.floor(enriched.length * 0.35));
  const frictionBps =
    spec.estimatedSpreadBps * 0.5 + config.paperSlippageBps + spec.estimatedCommissionBps;

  const rResults: number[] = [];
  let activeSim: {
    side: OmniV10Side;
    entry: number;
    initialSl: number;
    sl: number;
    tp: number;
    beArmed: boolean;
    trails: number;
    riskPts: number;
  } | null = null;

  for (let i = oosStart; i < enriched.length; i += 1) {
    const bar = enriched[i];
    if (activeSim) {
      const dir = activeSim.side === 'MULTUP' ? 1 : -1;
      // Ordem conservadora dentro da vela: verifica stop antes de alvo se ambos tocados
      const slHit =
        activeSim.side === 'MULTUP' ? bar.low <= activeSim.sl : bar.high >= activeSim.sl;
      const tpHit =
        activeSim.side === 'MULTUP' ? bar.high >= activeSim.tp : bar.low <= activeSim.tp;

      if (slHit) {
        const grossPts = (activeSim.sl - activeSim.entry) * dir;
        const costPts = activeSim.entry * (frictionBps / 10000);
        rResults.push((grossPts - costPts) / activeSim.riskPts);
        activeSim = null;
        continue;
      }

      if (tpHit) {
        const grossPts = (activeSim.tp - activeSim.entry) * dir;
        const costPts = activeSim.entry * (frictionBps / 10000);
        rResults.push((grossPts - costPts) / activeSim.riskPts);
        activeSim = null;
        continue;
      }

      // Simula Break-Even 1R e Trailing Stop ATR na máxima favorável da barra
      const favorablePrice = activeSim.side === 'MULTUP' ? bar.high : bar.low;
      const favR = ((favorablePrice - activeSim.entry) * dir) / activeSim.riskPts;

      if (!activeSim.beArmed && favR >= config.breakEvenTriggerR) {
        const buffer = activeSim.entry * ((frictionBps + 1) / 10000);
        const bePrice =
          activeSim.side === 'MULTUP' ? activeSim.entry + buffer : activeSim.entry - buffer;
        if (
          (activeSim.side === 'MULTUP' && bePrice > activeSim.sl) ||
          (activeSim.side === 'MULTDOWN' && bePrice < activeSim.sl)
        ) {
          activeSim.sl = bePrice;
          activeSim.beArmed = true;
        }
      }

      if (activeSim.beArmed && favR >= config.breakEvenTriggerR + 0.25) {
        const candSl =
          activeSim.side === 'MULTUP'
            ? bar.close - bar.atr * config.trailingAtrMult
            : bar.close + bar.atr * config.trailingAtrMult;
        if (
          (activeSim.side === 'MULTUP' && candSl > activeSim.sl + bar.atr * 0.12) ||
          (activeSim.side === 'MULTDOWN' && candSl < activeSim.sl - bar.atr * 0.12)
        ) {
          activeSim.sl = candSl;
          activeSim.trails += 1;
        }
      }
      continue;
    }

    // Sem posição aberta: avalia sinal OOS usando estritamente velas até i (sem look-ahead!)
    const historySlice = enriched.slice(Math.max(0, i - 80), i + 1);
    const localTel = computeOmniV10Telemetry(historySlice, [], spec, config);
    if (localTel.recommendedStrategy === 'WAIT' || localTel.spreadBlocked) continue;

    const halfSpread = bar.close * (spec.estimatedSpreadBps / 20000);
    const decision = evaluateOmniV10Signal({
      candles: historySlice,
      telemetry: localTel,
      spec,
      config,
      kelly: {
        priorAlpha: 6,
        priorBeta: 6,
        sampleSize: 0,
        posteriorWinRate: 0.5,
        avgWinR: 1.3,
        avgLossR: 1.0,
        expectancyR: 0.15,
        rawKellyFraction: 0.1,
        quarterKellyFraction: 0.025,
        recommendedStakeUsd: config.fixedStakeUsd,
        maxSafeStakeUsd: config.fixedStakeUsd,
      },
      currentBid: bar.close - halfSpread,
      currentAsk: bar.close + halfSpread,
    });

    if (decision.action !== 'HOLD' && decision.stopDistancePts > 0) {
      activeSim = {
        side: decision.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN',
        entry: decision.entryPrice,
        initialSl: decision.stopLossPrice,
        sl: decision.stopLossPrice,
        tp: decision.takeProfitPrice,
        beArmed: false,
        trails: 0,
        riskPts: decision.stopDistancePts,
      };
    }
  }

  // Estatísticas finais da janela OOS
  const latestTelemetry = computeOmniV10Telemetry(enriched.slice(-120), [], spec, config);
  const oosTrades = rResults.length;
  let wins = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let cumR = 0;
  let peakR = 0;
  let maxDdR = 0;

  for (const r of rResults) {
    if (r >= 0) {
      wins += 1;
      grossWinR += r;
    } else {
      grossLossR += Math.abs(r);
    }
    cumR += r;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDdR) maxDdR = dd;
  }

  const oosWinRate = oosTrades > 0 ? (wins / oosTrades) * 100 : 0;
  const oosExpectancyR = oosTrades > 0 ? cumR / oosTrades : 0;
  const oosProfitFactor =
    grossLossR > 1e-6 ? grossWinR / grossLossR : grossWinR > 0 ? 3.5 : 0;

  const rStd =
    oosTrades > 1
      ? Math.sqrt(
          rResults.reduce((s, r) => s + (r - oosExpectancyR) * (r - oosExpectancyR), 0) /
            (oosTrades - 1)
        )
      : 1;
  const oosSharpe = oosTrades >= 3 && rStd > 1e-6 ? (oosExpectancyR / rStd) * Math.sqrt(oosTrades) : 0;

  // Bootstrap determinístico (250 reamostragens) para limite inferior 90% da expectância OOS
  let bootstrapLowerCiR = oosExpectancyR;
  if (oosTrades >= 4) {
    const rng = createSeededRng(
      spec.symbol.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17)
    );
    const bootMeans: number[] = [];
    for (let rep = 0; rep < 250; rep += 1) {
      let sum = 0;
      for (let k = 0; k < oosTrades; k += 1) {
        sum += rResults[Math.floor(rng() * oosTrades)];
      }
      bootMeans.push(sum / oosTrades);
    }
    bootMeans.sort((a, b) => a - b);
    bootstrapLowerCiR = bootMeans[Math.floor(bootMeans.length * 0.1)];
  }

  // Score composto transparente (0..100)
  // Combina qualidade estrutural atual (entropia baixa, distância de H=0.5, ER claro) + OOS Expectancy & PF
  const hurstEdge = Math.abs(latestTelemetry.hurstExponent - 0.5) * 2; // 0..0.7
  const entropyQuality = clamp((1 - latestTelemetry.returnEntropy) / 0.25, 0, 1);
  const erClarity =
    latestTelemetry.kaufmanEr >= config.erTrendThreshold ||
    latestTelemetry.kaufmanEr <= config.erRangeThreshold
      ? 1
      : 0.35;

  const structuralScore = (hurstEdge * 18 + entropyQuality * 14 + erClarity * 10); // até ~42
  const oosScore =
    oosTrades >= 3
      ? clamp(oosExpectancyR * 52, -25, 34) +
        clamp((Math.min(oosProfitFactor, 3.0) - 1.0) * 12, -15, 24)
      : 8; // amostra curta recebe pontuação neutra

  const compositeScore = Math.round(clamp(structuralScore + oosScore, 0, 100));

  // Veredicto disciplinado (auto-bloqueio para ruído ou OOS negativo!)
  let verdict: OmniV10HunterVerdict = 'OBSERVAR';
  let blockReason: string | null = null;

  if (latestTelemetry.returnEntropy >= config.entropyMaxThreshold) {
    verdict = 'BLOQUEADO';
    blockReason = `Entropia ${(latestTelemetry.returnEntropy * 100).toFixed(1)}% (ruído puro)`;
  } else if (oosTrades >= 4 && oosExpectancyR < -0.05) {
    verdict = 'BLOQUEADO';
    blockReason = `Expectância OOS negativa (${oosExpectancyR.toFixed(2)}R em ${oosTrades} trades)`;
  } else if (latestTelemetry.spreadBlocked) {
    verdict = 'BLOQUEADO';
    blockReason = 'Spread alto em relação ao ATR atual';
  } else if (compositeScore >= 66 && oosExpectancyR > 0.12 && oosTrades >= 3) {
    verdict = 'ELITE';
  } else if (compositeScore >= 48 && oosExpectancyR >= 0) {
    verdict = 'APROVADO';
  } else {
    verdict = 'OBSERVAR';
    blockReason =
      oosTrades < 3
        ? `Amostra OOS curta (${oosTrades} trades) — aguarde mais liquidez`
        : 'Edge moderado, observar evolução de regime';
  }

  const recommendedMultiplier = selectOptimalMultiplier(
    spec,
    currentPrice,
    latestTelemetry.atr * config.atrStopMult,
    0
  );

  return {
    symbol: spec.symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass: spec.assetClass,
    candlesAnalyzed: enriched.length,
    currentPrice,
    hurstExponent: Number(latestTelemetry.hurstExponent.toFixed(3)),
    returnEntropy: Number(latestTelemetry.returnEntropy.toFixed(3)),
    kaufmanEr: Number(latestTelemetry.kaufmanEr.toFixed(3)),
    kalmanSlopeNormalized: Number(latestTelemetry.kalmanSlopeNormalized.toFixed(2)),
    atrPct: latestTelemetry.atrPct,
    oosTrades,
    oosWinRate: Number(oosWinRate.toFixed(1)),
    oosProfitFactor: Number(oosProfitFactor.toFixed(2)),
    oosExpectancyR: Number(oosExpectancyR.toFixed(2)),
    oosSharpe: Number(oosSharpe.toFixed(2)),
    oosMaxDrawdownR: Number(maxDdR.toFixed(2)),
    oosNetR: Number(cumR.toFixed(2)),
    bootstrapLowerCiR: Number(bootstrapLowerCiR.toFixed(2)),
    compositeScore,
    verdict,
    recommendedStrategy:
      latestTelemetry.recommendedStrategy === 'TREND_KALMAN_BREAKOUT' ||
      latestTelemetry.recommendedStrategy === 'MEAN_REV_KELTNER_OU'
        ? latestTelemetry.recommendedStrategy
        : 'WAIT',
    recommendedMultiplier,
    blockReason,
    dataSource,
    scannedAt: Date.now(),
  };
}

/** 13. MODELOS COMPETITIVOS DA ARENA SHADOW (3 PERFIS PARALELOS AO VIVO + PRÉ-AQUECIMENTO OOS) */
export function createInitialV10ShadowVariants(symbol = '1HZ25V'): OmniV10ShadowVariant[] {
  return [
    {
      id: 'KALMAN_ALPHA',
      name: 'Kalman Alpha v10 (Balanceado)',
      description: 'Multi-Regime equilibrado: Hurst + Kalman Breakout + Keltner OU com Break-Even 1R.',
      symbol,
      overrides: {
        erTrendThreshold: 0.48,
        erRangeThreshold: 0.3,
        atrStopMult: 1.35,
        atrTakeProfitMult: 2.05,
        trailingAtrMult: 0.85,
        entropyMaxThreshold: 0.97,
      },
      openPosition: null,
      closedTrades: [],
      lastEntryBarTs: 0,
      warmupTradesCount: 0,
      liveTradesCount: 0,
      netPnlUsd: 0,
      winRate: 0,
      profitFactor: 0,
      expectancyR: 0,
      maxDrawdownUsd: 0,
      peakPnlUsd: 0,
    },
    {
      id: 'TREND_SURFER',
      name: 'Hurst Trend Surfer',
      description: 'Especialista em tendências persistentes (H > 0.55) com alvo longo 2.6x ATR e trailing solto.',
      symbol,
      overrides: {
        erTrendThreshold: 0.44,
        erRangeThreshold: 0.25,
        atrStopMult: 1.45,
        atrTakeProfitMult: 2.6,
        trailingAtrMult: 1.1,
        entropyMaxThreshold: 0.975,
      },
      openPosition: null,
      closedTrades: [],
      lastEntryBarTs: 0,
      warmupTradesCount: 0,
      liveTradesCount: 0,
      netPnlUsd: 0,
      winRate: 0,
      profitFactor: 0,
      expectancyR: 0,
      maxDrawdownUsd: 0,
      peakPnlUsd: 0,
    },
    {
      id: 'MEAN_SNIPER',
      name: 'Keltner OU Sniper',
      description: 'Focado em reversão à média anti-persistente com stops curtos e realização ágil na EMA/VWAP.',
      symbol,
      overrides: {
        erTrendThreshold: 0.56,
        erRangeThreshold: 0.34,
        atrStopMult: 1.15,
        atrTakeProfitMult: 1.75,
        trailingAtrMult: 0.7,
        entropyMaxThreshold: 0.965,
      },
      openPosition: null,
      closedTrades: [],
      lastEntryBarTs: 0,
      warmupTradesCount: 0,
      liveTradesCount: 0,
      netPnlUsd: 0,
      winRate: 0,
      profitFactor: 0,
      expectancyR: 0,
      maxDrawdownUsd: 0,
      peakPnlUsd: 0,
    },
  ];
}

export function recomputeShadowVariantMetrics(variant: OmniV10ShadowVariant): OmniV10ShadowVariant {
  const trades = variant.closedTrades;
  if (trades.length === 0) {
    return {
      ...variant,
      netPnlUsd: 0,
      winRate: 0,
      profitFactor: 0,
      expectancyR: 0,
      maxDrawdownUsd: 0,
      peakPnlUsd: 0,
    };
  }

  // `closedTrades` é armazenado do mais recente para o mais antigo; percorre em ordem cronológica para drawdown exato!
  const chronological = [...trades].reverse();
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let sumR = 0;
  let cumPnl = 0;
  let peakPnl = 0;
  let maxDd = 0;

  for (const t of chronological) {
    if (t.pnlUsd >= 0) {
      wins += 1;
      grossWin += t.pnlUsd;
    } else {
      grossLoss += Math.abs(t.pnlUsd);
    }
    sumR += t.rMultiple;
    cumPnl += t.pnlUsd;
    if (cumPnl > peakPnl) peakPnl = cumPnl;
    const dd = peakPnl - cumPnl;
    if (dd > maxDd) maxDd = dd;
  }

  return {
    ...variant,
    netPnlUsd: Number(cumPnl.toFixed(2)),
    winRate: Number(((wins / trades.length) * 100).toFixed(1)),
    profitFactor: Number((grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 3.5 : 0).toFixed(2)),
    expectancyR: Number((sumR / trades.length).toFixed(2)),
    maxDrawdownUsd: Number(maxDd.toFixed(2)),
    peakPnlUsd: Number(peakPnl.toFixed(2)),
  };
}

/**
 * Pré-aquecimento instantâneo da Arena Shadow nas velas M1 reais carregadas da Deriv.
 * Roda os 3 perfis em paralelo na cauda Out-of-Sample (últimos 65%) com slippage,
 * comissão, Break-Even 1R, Trailing ATR e trava estrita de 1 entrada por vela M1.
 */
export function warmStartShadowVariants(params: {
  candles: OmniV10Candle[];
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
}): OmniV10ShadowVariant[] {
  const { candles, spec, config } = params;
  const baseVariants = createInitialV10ShadowVariants(spec.symbol);
  if (candles.length < 45) return baseVariants;

  const startIdx = Math.max(24, Math.floor(candles.length * 0.35));

  // Pré-calcula Hurst e Entropia por barra 1 única vez para os 3 modelos (3x mais rápido!)
  const closes = candles.map((c) => c.close);
  const barHurst = new Map<number, number>();
  const barEntropy = new Map<number, number>();
  for (let i = startIdx; i < candles.length; i += 1) {
    const winStart = Math.max(0, i - 119);
    const slice = closes.slice(winStart, i + 1);
    barHurst.set(i, computeHurstExponent(slice));
    barEntropy.set(i, computeReturnEntropy(slice, 64));
  }

  return baseVariants.map((variant) => {
    const vCfg: OmniV10RiskConfig = { ...config, ...variant.overrides };
    const closed: OmniV10ClosedTrade[] = [];
    let openPos: OmniV10Position | null = null;
    let lastEntryBarTs = 0;

    for (let i = startIdx; i < candles.length; i += 1) {
      const bar = candles[i];

      if (openPos) {
        // Verifica stop antes de alvo dentro da barra (conservador)
        const slHit =
          openPos.side === 'MULTUP'
            ? bar.low <= openPos.stopLossPrice
            : bar.high >= openPos.stopLossPrice;
        const tpHit =
          openPos.side === 'MULTUP'
            ? bar.high >= openPos.takeProfitPrice
            : bar.low <= openPos.takeProfitPrice;

        if (slHit || tpHit) {
          const exitPrice = slHit ? openPos.stopLossPrice : openPos.takeProfitPrice;
          const dir = openPos.side === 'MULTUP' ? 1 : -1;
          const riskPts = Math.max(
            Math.abs(openPos.entryPrice - openPos.initialStopLossPrice),
            openPos.entryPrice * 0.0001
          );
          const rMult = Number((((exitPrice - openPos.entryPrice) * dir) / riskPts).toFixed(2));
          const pnlRes = computeMultiplierPnlUsd({
            side: openPos.side,
            stakeUsd: openPos.stakeUsd,
            multiplier: openPos.multiplier,
            entryPrice: openPos.entryPrice,
            currentPrice: exitPrice,
            commissionUsd: openPos.commissionUsd,
          });
          const closeReason: OmniV10ClosedTrade['closeReason'] = pnlRes.stoppedOut
            ? 'STOP_OUT'
            : tpHit && !slHit
            ? 'TAKE_PROFIT'
            : openPos.trailingUpdates > 0
            ? 'TRAILING_STOP'
            : openPos.breakEvenArmed
            ? 'BREAK_EVEN'
            : 'STOP_LOSS';

          closed.unshift({
            id: openPos.id,
            contractId: null,
            symbol: spec.symbol,
            side: openPos.side,
            mode: 'DERIV_LIVE_PAPER',
            stakeUsd: openPos.stakeUsd,
            multiplier: openPos.multiplier,
            entryPrice: openPos.entryPrice,
            exitPrice,
            openedAt: openPos.openedAt,
            closedAt: bar.timestamp,
            pnlUsd: pnlRes.pnlUsd,
            commissionUsd: openPos.commissionUsd,
            slippageBps: openPos.slippageBps,
            rMultiple: rMult,
            maxFavorableR: openPos.maxFavorableR,
            maxAdverseR: openPos.maxAdverseR,
            closeReason,
            regimeAtEntry: openPos.regimeAtEntry,
            strategyAtEntry: openPos.strategyAtEntry,
          });
          openPos = null;
          continue;
        }

        // Atualiza Break-Even 1R / Trailing Stop ATR usando o ponto favorável da barra
        const favorable = openPos.side === 'MULTUP' ? bar.high : bar.low;
        const evalFav = evaluatePositionProtection({
          position: openPos,
          currentPrice: favorable,
          atr: bar.atr,
          config: vCfg,
        });
        openPos = {
          ...evalFav.updatedPosition,
          currentPrice: bar.close,
        };
        continue;
      }

      if (lastEntryBarTs === bar.timestamp) continue;

      const historySlice = candles.slice(Math.max(0, i - 80), i + 1);
      const tel = computeOmniV10Telemetry(historySlice, [], spec, vCfg, {
        hurstExponent: barHurst.get(i),
        returnEntropy: barEntropy.get(i),
      });
      if (tel.recommendedStrategy === 'WAIT' || tel.spreadBlocked) continue;

      const halfSpread = bar.close * (spec.estimatedSpreadBps / 20000);
      const kelly = computeBayesianKellySnapshot(closed, vCfg.bankrollUsd, vCfg);
      const dec = evaluateOmniV10Signal({
        candles: historySlice,
        telemetry: tel,
        spec,
        config: vCfg,
        kelly,
        currentBid: bar.close - halfSpread,
        currentAsk: bar.close + halfSpread,
      });

      if (dec.action !== 'HOLD') {
        const side: OmniV10Side = dec.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN';
        const slip = (side === 'MULTUP' ? 1 : -1) * (vCfg.paperSlippageBps / 10000);
        const fill = dec.entryPrice * (1 + slip);
        const slDist = Math.abs(dec.entryPrice - dec.stopLossPrice);
        const tpDist = Math.abs(dec.takeProfitPrice - dec.entryPrice);
        const adjSl = side === 'MULTUP' ? fill - slDist : fill + slDist;
        const adjTp = side === 'MULTUP' ? fill + tpDist : fill - tpDist;
        const comm = Number(
          (dec.stakeUsd * dec.multiplier * (spec.estimatedCommissionBps / 10000)).toFixed(3)
        );
        lastEntryBarTs = bar.timestamp;
        openPos = {
          id: `sh-warm-${variant.id}-${bar.timestamp}`,
          contractId: null,
          symbol: spec.symbol,
          side,
          mode: 'DERIV_LIVE_PAPER',
          stakeUsd: dec.stakeUsd,
          multiplier: dec.multiplier,
          entryPrice: fill,
          currentPrice: fill,
          stopLossPrice: adjSl,
          initialStopLossPrice: adjSl,
          takeProfitPrice: adjTp,
          stopLossUsd: dec.stopLossUsd,
          takeProfitUsd: dec.takeProfitUsd,
          commissionUsd: comm,
          slippageBps: vCfg.paperSlippageBps,
          openedAt: bar.timestamp,
          floatingPnlUsd: -comm,
          rMultiple: 0,
          maxFavorableR: 0,
          maxAdverseR: 0,
          breakEvenArmed: false,
          trailingUpdates: 0,
          regimeAtEntry: dec.regime,
          strategyAtEntry: dec.strategy,
          hurstAtEntry: tel.hurstExponent,
          entropyAtEntry: tel.returnEntropy,
          kalmanSlopeAtEntry: tel.kalmanSlopeNormalized,
        };
      }
    }

    return recomputeShadowVariantMetrics({
      ...variant,
      openPosition: openPos,
      closedTrades: closed.slice(0, 80),
      lastEntryBarTs,
      warmupTradesCount: closed.length,
      liveTradesCount: 0,
    });
  });
}

/** Gerador de velas sintéticas de fallback (usado SOMENTE se Deriv WS estiver offline). */
export function generateFallbackSeedCandles(
  spec: OmniV10AssetSpec,
  count = 160
): Array<{ timestamp: number; open: number; high: number; low: number; close: number; tickVolume: number }> {
  const rng = createSeededRng(
    spec.symbol.split('').reduce((acc, ch) => acc * 37 + ch.charCodeAt(0), 101) +
      Math.floor(Date.now() / 60000)
  );
  const nowMin = Math.floor(Date.now() / 60000) * 60000;
  const out: Array<{ timestamp: number; open: number; high: number; low: number; close: number; tickVolume: number }> = [];

  let price = spec.fallbackBasePrice;
  let regimeDrift = 0.00025;
  for (let i = 0; i < count; i += 1) {
    if (i % 32 === 0) {
      const modePick = rng();
      if (modePick < 0.38) regimeDrift = spec.fallbackBarVolPct * 0.48;
      else if (modePick < 0.72) regimeDrift = -spec.fallbackBarVolPct * 0.48;
      else regimeDrift = 0;
    }
    const u1 = Math.max(1e-6, rng());
    const u2 = rng();
    const gauss = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const meanPull =
      regimeDrift === 0 ? ((spec.fallbackBasePrice - price) / spec.fallbackBasePrice) * 0.08 : 0;

    const open = price;
    const ret = regimeDrift + meanPull + gauss * spec.fallbackBarVolPct;
    const close = Math.max(spec.pipSize * 10, open * (1 + ret));
    const wickSpread = Math.abs(open * spec.fallbackBarVolPct * (0.45 + rng() * 0.85));
    const high = Math.max(open, close) + wickSpread * rng();
    const low = Math.max(spec.pipSize * 5, Math.min(open, close) - wickSpread * rng());
    const ts = nowMin - (count - 1 - i) * 60000;
    out.push({
      timestamp: ts,
      open: Number(open.toFixed(spec.decimals)),
      high: Number(high.toFixed(spec.decimals)),
      low: Number(low.toFixed(spec.decimals)),
      close: Number(close.toFixed(spec.decimals)),
      tickVolume: Math.round(14 + rng() * 32),
    });
    price = close;
  }
  return out;
}
