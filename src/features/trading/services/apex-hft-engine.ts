// /src/features/trading/services/apex-hft-engine.ts
// Motor quantitativo determinístico do Apex HFT Desk (autoria original Claritas).
// Arquitetura de 4 camadas:
//  1) Gate Estatístico de Microestrutura (Variance Ratio VR(k), Autocorrelação ρ1, Entropia de Sinais, Vol-of-Vol)
//  2) Sinais Ortogonais por Regime (Impulse Continuation vs Snapback Reversion; HOLD estrito em Ruído Puro)
//  3) Dimensionamento Assimétrico Convexo (Anti-Martingale limitado em ganhos, corte em perdas, teto 5% e Trava HWM)
//  4) Replay Histórico Determinístico com custo de latência/payout e IC de Wilson 95%.

import type { CandleData, TickData } from '@/lib/types';
import { clampSafeStake } from '@/features/trading/services/execution-safety-guard';

export type ApexRegime =
  | 'TREND_PERSISTENT'
  | 'MEAN_REVERTING'
  | 'VOL_COMPRESSED'
  | 'VOL_SHOCK'
  | 'PURE_NOISE';

export type ApexStrategyId = 'IMPULSE_CONTINUATION' | 'SNAPBACK_REVERSION' | 'NONE';

export type ApexDirection = 'CALL' | 'PUT' | 'HOLD';

export type ApexProfile = 'balanced' | 'aggressive';

export type ApexVetoCode =
  | 'NONE'
  | 'WARMUP'
  | 'RISK_LIMIT'
  | 'HWM_LOCKED'
  | 'VOL_SHOCK'
  | 'REGIME_NOISE'
  | 'REGIME_EDGE'
  | 'STRATEGY_DISABLED'
  | 'OVERSTRETCH'
  | 'OFI_WEAK'
  | 'NO_EXHAUSTION'
  | 'LOW_EV'
  | 'CORRELATION_GUARD'
  | 'LOSS_PAUSE'
  | 'EXPOSURE_CAP';

export interface ApexStrategyToggle {
  IMPULSE_CONTINUATION: boolean;
  SNAPBACK_REVERSION: boolean;
}

export interface ApexSignalOptions {
  enabledStrategies?: Partial<ApexStrategyToggle>;
  empiricalPriorByStrategy?: Partial<Record<Exclude<ApexStrategyId, 'NONE'>, number>>;
  payoutPctOverride?: number;
  conservativePrior?: boolean;
}

export interface ApexHftConfig {
  baseStake: number;
  payoutPct: number; // ex.: 92 significa lucro de 0.92 * stake no ganho
  durationTicks: number; // horizonte de expiração em ticks (ou barras no backtest)
  dailyLossLimit: number;
  dailyProfitTarget: number;
  maxConsecutiveLosses: number;
  profile: ApexProfile;
  allowAntiMartingale: boolean;
  hwmLockEnabled: boolean;
  latencyDragPct: number; // penalidade conservadora de latência/slippage sobre o payout (ex.: 2.0%)
}

export const DEFAULT_APEX_HFT_CONFIG: ApexHftConfig = {
  baseStake: 2,
  payoutPct: 92,
  durationTicks: 5,
  dailyLossLimit: 15,
  dailyProfitTarget: 25,
  maxConsecutiveLosses: 3,
  profile: 'balanced',
  allowAntiMartingale: true,
  hwmLockEnabled: true,
  latencyDragPct: 2.0,
};

export interface MicrostructureSnapshot {
  sampleSize: number;
  lastPrice: number;
  lastEpoch: number;
  vr2: number;
  vr4: number;
  vr8: number;
  lag1Autocorr: number;
  signEntropy: number;
  tickRatePerSec: number;
  ofiScore: number; // -1..+1 (Order-Flow Imbalance proxy)
  ofiPrevScore: number;
  zStretch: number; // desvio normalizado vs EMA-30
  volRatio: number; // vol rápida (10) / vol base (60)
  regime: ApexRegime;
  regimeLabel: string;
  regimeReason: string;
}

export interface ApexSessionStats {
  totalTrades: number;
  wins: number;
  losses: number;
  sessionPnL: number;
  peakPnL: number;
  consecutiveWins: number;
  consecutiveLosses: number;
  strategyStats: Record<
    Exclude<ApexStrategyId, 'NONE'>,
    { wins: number; total: number; pnl: number }
  >;
}

export interface ApexGateCheck {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ApexSignalDecision {
  direction: ApexDirection;
  strategy: ApexStrategyId;
  strategyLabel: string;
  regime: ApexRegime;
  recommendedStake: number;
  stakeMultiplier: number;
  breakevenWinProb: number;
  estimatedWinProb: number;
  wilsonLower95: number;
  netExpectedValuePerDollar: number;
  hwmFloor: number | null;
  hwmLocked: boolean;
  gates: ApexGateCheck[];
  rationale: string;
  vetoReason: string | null;
  vetoCode?: ApexVetoCode;
}

export interface ApexAdaptiveOffsets {
  ofiMinOffset: number;
  zTrendMinOffset: number;
  zTrendMaxOffset: number;
  zRevertMinOffset: number;
  volRatioMaxOffset: number;
  vrEdgeMinOffset: number;
}

export interface ApexEntryFingerprint {
  vr2: number;
  vr4: number;
  vr8: number;
  lag1Autocorr: number;
  ofiScore: number;
  zStretch: number;
  volRatio: number;
  signEntropy: number;
  regime: ApexRegime;
  strategy: Exclude<ApexStrategyId, 'NONE'>;
  direction: 'CALL' | 'PUT';
  evAtEntry: number;
  durationTicks: number;
}

export type ApexVetoCode =
  | 'NONE'
  | 'WARMUP'
  | 'RISK_HWM'
  | 'VOL_SHOCK'
  | 'REGIME_NOISE'
  | 'VR_MARGINAL'
  | 'STRATEGY_DISABLED'
  | 'OVERSTRETCH'
  | 'OFI_WEAK'
  | 'NO_EXHAUSTION'
  | 'LOW_EV'
  | 'CORRELATION';

export interface ApexStrategyToggle {
  IMPULSE_CONTINUATION: boolean;
  SNAPBACK_REVERSION: boolean;
}

export interface ApexSignalOptions {
  enabledStrategies?: Partial<ApexStrategyToggle>;
  empiricalPriorByStrategy?: Partial<Record<Exclude<ApexStrategyId, 'NONE'>, number>>;
  payoutPctOverride?: number;
  conservativePrior?: boolean;
}

export interface ApexBacktestTrade {
  index: number;
  epoch: number;
  direction: 'CALL' | 'PUT';
  strategy: Exclude<ApexStrategyId, 'NONE'>;
  regime: ApexRegime;
  entryPrice: number;
  exitPrice: number;
  stake: number;
  pnl: number;
  won: boolean;
  draw?: boolean;
  /** Excursão máxima favorável (bps >= 0) durante a janela do contrato */
  mfeBps?: number;
  /** Excursão máxima adversa (bps >= 0) durante a janela do contrato */
  maeBps?: number;
  fingerprint?: ApexEntryFingerprint;
}

export interface ApexRegimeBreakdown {
  regime: ApexRegime;
  label: string;
  trades: number;
  wins: number;
  winRate: number;
  pnl: number;
}

export interface ApexBacktestResult {
  symbol: string;
  sourceGranularity?: 'ticks' | '1m';
  barsAnalyzed: number;
  totalTrades: number;
  wins: number;
  losses: number;
  draws?: number;
  winRate: number;
  wilsonLower95: number;
  breakevenWinRate: number;
  netPnL: number;
  profitFactor: number;
  maxDrawdown: number;
  expectancyPerTrade: number;
  verdict: 'EDGE_DETECTADO' | 'AMOSTRA_INSUFICIENTE' | 'SEM_EDGE_LIQUIDO';
  verdictSummary: string;
  byRegime: ApexRegimeBreakdown[];
  equityCurve: Array<{ tradeIndex: number; equity: number; drawdown: number }>;
  recentTrades: ApexBacktestTrade[];
}

export function createEmptyApexSessionStats(): ApexSessionStats {
  return {
    totalTrades: 0,
    wins: 0,
    losses: 0,
    sessionPnL: 0,
    peakPnL: 0,
    consecutiveWins: 0,
    consecutiveLosses: 0,
    strategyStats: {
      IMPULSE_CONTINUATION: { wins: 0, total: 0, pnl: 0 },
      SNAPBACK_REVERSION: { wins: 0, total: 0, pnl: 0 },
    },
  };
}

/**
 * Limite inferior do Intervalo de Confiança de Wilson (95%, z = 1.96).
 * Evita ilusão de amostra pequena (ex.: 3/3 acertos não prova 100% de edge).
 */
export function computeWilsonLowerBound(wins: number, total: number, z = 1.96): number {
  if (total <= 0) return 0;
  const p = Math.max(0, Math.min(1, wins / total));
  const z2 = z * z;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, (center - margin) / denom);
}

/**
 * Razão de Variância de Lo-MacKinlay VR(k) = Var(r_k) / (k * Var(r_1)).
 * - ~1.0: Passeio Aleatório (Ruído Puro)
 * - > 1.0: Persistência / Momentum (tendência)
 * - < 1.0: Anti-persistência / Reversão à média
 */
export function computeVarianceRatio(returns: number[], k: number): number {
  const n = returns.length;
  if (k < 2 || n < k + 8) return 1.0;

  let sum1 = 0;
  for (let i = 0; i < n; i++) sum1 += returns[i];
  const mean1 = sum1 / n;

  let ss1 = 0;
  for (let i = 0; i < n; i++) {
    const d = returns[i] - mean1;
    ss1 += d * d;
  }
  const var1 = ss1 / (n - 1);
  if (var1 <= 1e-18) return 1.0;

  const kReturns: number[] = [];
  let rolling = 0;
  for (let i = 0; i < n; i++) {
    rolling += returns[i];
    if (i >= k) rolling -= returns[i - k];
    if (i >= k - 1) kReturns.push(rolling);
  }

  const m = kReturns.length;
  if (m < 4) return 1.0;

  let sumK = 0;
  for (let i = 0; i < m; i++) sumK += kReturns[i];
  const meanK = sumK / m;

  let ssK = 0;
  for (let i = 0; i < m; i++) {
    const d = kReturns[i] - meanK;
    ssK += d * d;
  }
  const varK = ssK / (m - 1);
  const ratio = varK / (k * var1);
  if (!Number.isFinite(ratio)) return 1.0;
  return Number(Math.max(0.1, Math.min(3.0, ratio)).toFixed(4));
}

/**
 * Autocorrelação amostral de defasagem 1 (ρ1) dos retornos.
 */
export function computeLag1Autocorr(returns: number[]): number {
  const n = returns.length;
  if (n < 6) return 0;

  let sum = 0;
  for (let i = 0; i < n; i++) sum += returns[i];
  const mean = sum / n;

  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const d = returns[i] - mean;
    den += d * d;
    if (i > 0) {
      num += d * (returns[i - 1] - mean);
    }
  }
  if (den <= 1e-18) return 0;
  return Number(Math.max(-1, Math.min(1, num / den)).toFixed(4));
}

/**
 * Entropia binária de Shannon dos sinais de retorno (0 = unidirecional, 1 = 50/50 caótico).
 */
export function computeSignEntropy(returns: number[]): number {
  let pos = 0;
  let neg = 0;
  for (let i = 0; i < returns.length; i++) {
    if (returns[i] > 0) pos++;
    else if (returns[i] < 0) neg++;
  }
  const total = pos + neg;
  if (total < 4) return 1.0;
  const p = pos / total;
  const q = neg / total;
  let h = 0;
  if (p > 0) h -= p * Math.log2(p);
  if (q > 0) h -= q * Math.log2(q);
  return Number(Math.max(0, Math.min(1, h)).toFixed(4));
}

function computeStd(values: number[]): number {
  const n = values.length;
  if (n < 2) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += values[i];
  const mean = sum / n;
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - mean;
    ss += d * d;
  }
  return Math.sqrt(ss / (n - 1));
}

/**
 * Correlação linear de Pearson entre os retornos alinhados de duas séries de ticks.
 * Usada pelo Guardião de Correlação Cruzada para impedir exposição duplicada.
 */
export function computeReturnCorrelation(
  seriesA: TickData[],
  seriesB: TickData[],
  maxPoints = 60
): number {
  const cleanA = seriesA
    .filter((pt) => Number.isFinite(pt.price) && pt.price > 0)
    .slice(-maxPoints);
  const cleanB = seriesB
    .filter((pt) => Number.isFinite(pt.price) && pt.price > 0)
    .slice(-maxPoints);

  const len = Math.min(cleanA.length, cleanB.length);
  if (len < 16) return 0;

  const tailA = cleanA.slice(-len);
  const tailB = cleanB.slice(-len);

  const retA: number[] = [];
  const retB: number[] = [];
  for (let i = 1; i < len; i++) {
    retA.push(Math.log(tailA[i].price / tailA[i - 1].price));
    retB.push(Math.log(tailB[i].price / tailB[i - 1].price));
  }

  const n = retA.length;
  if (n < 15) return 0;

  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += retA[i];
    sumB += retB[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;

  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const da = retA[i] - meanA;
    const db = retB[i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }

  const denom = Math.sqrt(varA * varB);
  if (denom <= 1e-18) return 0;
  return Number(Math.max(-1, Math.min(1, cov / denom)).toFixed(3));
}

/**
 * Calcula MFE (Maximum Favorable Excursion) e MAE (Maximum Adverse Excursion)
 * em basis points (bps) ao longo do trajeto do contrato até a expiração.
 */
export function computePathExcursionsBps(
  entryPrice: number,
  direction: 'CALL' | 'PUT',
  pathPrices: number[]
): { mfeBps: number; maeBps: number } {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || pathPrices.length === 0) {
    return { mfeBps: 0, maeBps: 0 };
  }
  const sign = direction === 'CALL' ? 1 : -1;
  let mfe = 0;
  let mae = 0;
  for (const p of pathPrices) {
    if (!Number.isFinite(p) || p <= 0) continue;
    const bps = ((p - entryPrice) / entryPrice) * 10000 * sign;
    if (bps > mfe) mfe = bps;
    if (bps < mae) mae = bps;
  }
  return {
    mfeBps: Number(mfe.toFixed(2)),
    maeBps: Number(mae.toFixed(2)),
  };
}

function computeOFIWindow(returns: number[], endIdx: number, windowLen: number): number {
  const start = Math.max(0, endIdx - windowLen + 1);
  let signedSum = 0;
  let absSum = 0;
  for (let i = start; i <= endIdx; i++) {
    signedSum += returns[i];
    absSum += Math.abs(returns[i]);
  }
  if (absSum <= 1e-18) return 0;
  return Math.max(-1, Math.min(1, signedSum / absSum));
}

export function getRegimeLabel(regime: ApexRegime): string {
  switch (regime) {
    case 'TREND_PERSISTENT':
      return 'Persistência Direcional';
    case 'MEAN_REVERTING':
      return 'Reversão Elástica';
    case 'VOL_COMPRESSED':
      return 'Compressão de Volatilidade';
    case 'VOL_SHOCK':
      return 'Choque de Volatilidade';
    case 'PURE_NOISE':
    default:
      return 'Ruído Aleatório (Hold)';
  }
}

/**
 * Camada 1: Analisa a janela deslizante de ticks (ou fechamentos) e classifica o regime real.
 */
export function analyzeMicrostructure(series: TickData[], maxWindow = 120): MicrostructureSnapshot {
  const clean = series
    .filter((pt) => Number.isFinite(pt.price) && pt.price > 0 && Number.isFinite(pt.epoch))
    .slice(-maxWindow);

  const sampleSize = clean.length;
  const lastPoint = clean[sampleSize - 1] ?? { epoch: 0, price: 0 };

  if (sampleSize < 25) {
    return {
      sampleSize,
      lastPrice: lastPoint.price,
      lastEpoch: lastPoint.epoch,
      vr2: 1,
      vr4: 1,
      vr8: 1,
      lag1Autocorr: 0,
      signEntropy: 1,
      tickRatePerSec: 0,
      ofiScore: 0,
      ofiPrevScore: 0,
      zStretch: 0,
      volRatio: 1,
      regime: 'PURE_NOISE',
      regimeLabel: getRegimeLabel('PURE_NOISE'),
      regimeReason: `Aguardando aquecimento estatístico (${sampleSize}/25 ticks mínimos).`,
    };
  }

  const returns: number[] = [];
  for (let i = 1; i < sampleSize; i++) {
    returns.push(Math.log(clean[i].price / clean[i - 1].price));
  }

  const vr2 = computeVarianceRatio(returns, 2);
  const vr4 = computeVarianceRatio(returns, 4);
  const vr8 = computeVarianceRatio(returns, 8);
  const lag1Autocorr = computeLag1Autocorr(returns);
  const signEntropy = computeSignEntropy(returns.slice(-40));

  // Velocidade de chegada de ticks
  const velSlice = clean.slice(-30);
  const spanSec = Math.max(1, velSlice[velSlice.length - 1].epoch - velSlice[0].epoch);
  const tickRatePerSec = Number(((velSlice.length - 1) / spanSec).toFixed(2));

  // Proxy de Order-Flow Imbalance (rápido 8 vs lento 24)
  const lastRetIdx = returns.length - 1;
  const fastOfi = computeOFIWindow(returns, lastRetIdx, 8);
  const slowOfi = computeOFIWindow(returns, lastRetIdx, 24);
  const ofiScore = Number((0.65 * fastOfi + 0.35 * slowOfi).toFixed(4));
  const ofiPrevScore = Number(
    (
      0.65 * computeOFIWindow(returns, Math.max(0, lastRetIdx - 2), 8) +
      0.35 * computeOFIWindow(returns, Math.max(0, lastRetIdx - 2), 24)
    ).toFixed(4)
  );

  // Micro-EMA-30 e elasticidade Z-Stretch
  const emaPeriod = Math.min(30, sampleSize);
  const alpha = 2 / (emaPeriod + 1);
  let ema = clean[0].price;
  for (let i = 1; i < sampleSize; i++) {
    ema = alpha * clean[i].price + (1 - alpha) * ema;
  }
  const recentPrices = clean.slice(-emaPeriod).map((p) => p.price);
  const priceStd = computeStd(recentPrices);
  const zStretch =
    priceStd > 1e-12
      ? Number(Math.max(-5, Math.min(5, (lastPoint.price - ema) / priceStd)).toFixed(3))
      : 0;

  // Vol-of-Vol: volatilidade rápida (10) vs base (60)
  const fastVol = computeStd(returns.slice(-10));
  const baseVol = computeStd(returns.slice(-Math.min(60, returns.length)));
  const volRatio =
    baseVol > 1e-12 ? Number(Math.max(0.1, Math.min(5, fastVol / baseVol)).toFixed(3)) : 1.0;

  // Classificação determinística do regime
  let regime: ApexRegime = 'PURE_NOISE';
  let regimeReason = `Estrutura próxima de passeio aleatório (VR4=${vr4.toFixed(2)}, ρ1=${lag1Autocorr.toFixed(2)}). Operações vetadas.`;

  if (volRatio >= 2.35) {
    regime = 'VOL_SHOCK';
    regimeReason = `Pico abrupto de volatilidade (${volRatio.toFixed(2)}x a base). Risco elevado de slippage/stop-hunt.`;
  } else if (vr4 >= 1.12 && (lag1Autocorr >= 0.05 || vr2 >= 1.08)) {
    regime = 'TREND_PERSISTENT';
    regimeReason = `Persistência estatística ativa (VR4=${vr4.toFixed(2)}, ρ1=${lag1Autocorr.toFixed(2)}). Favorece continuação de impulso.`;
  } else if (vr4 <= 0.88 && (lag1Autocorr <= -0.05 || vr2 <= 0.92)) {
    regime = 'MEAN_REVERTING';
    regimeReason = `Anti-persistência detectada (VR4=${vr4.toFixed(2)}, ρ1=${lag1Autocorr.toFixed(2)}). Favorece snapback em extremos.`;
  } else if (volRatio <= 0.65 && Math.abs(zStretch) < 1.2) {
    regime = 'VOL_COMPRESSED';
    regimeReason = `Volatilidade comprimida (${volRatio.toFixed(2)}x). Sem impulso nem esticamento para HFT direcional.`;
  }

  return {
    sampleSize,
    lastPrice: lastPoint.price,
    lastEpoch: lastPoint.epoch,
    vr2,
    vr4,
    vr8,
    lag1Autocorr,
    signEntropy,
    tickRatePerSec,
    ofiScore,
    ofiPrevScore,
    zStretch,
    volRatio,
    regime,
    regimeLabel: getRegimeLabel(regime),
    regimeReason,
  };
}

/**
 * Calcula piso dinâmico High-Water-Mark (HWM):
 * Quando o pico de lucro atinge >= 40% da meta diária, trava 50% do lucro de pico.
 */
export function computeHwmFloor(
  peakPnL: number,
  dailyProfitTarget: number,
  hwmLockEnabled: boolean
): number | null {
  if (!hwmLockEnabled || dailyProfitTarget <= 0) return null;
  const activationThreshold = dailyProfitTarget * 0.4;
  if (peakPnL < activationThreshold) return null;
  return Number((peakPnL * 0.5).toFixed(2));
}

export function buildEntryFingerprint(
  snapshot: MicrostructureSnapshot,
  strategy: Exclude<ApexStrategyId, 'NONE'>,
  direction: 'CALL' | 'PUT',
  evAtEntry: number,
  durationTicks: number
): ApexEntryFingerprint {
  return {
    vr2: snapshot.vr2,
    vr4: snapshot.vr4,
    vr8: snapshot.vr8,
    lag1Autocorr: snapshot.lag1Autocorr,
    ofiScore: snapshot.ofiScore,
    zStretch: snapshot.zStretch,
    volRatio: snapshot.volRatio,
    signEntropy: snapshot.signEntropy,
    regime: snapshot.regime,
    strategy,
    direction,
    evAtEntry,
    durationTicks,
  };
}

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Correlação de Pearson entre os retornos alinhados de duas séries de ticks/fechamentos.
 * Retorna valor em [-1, +1] (ou 0 se amostra insuficiente).
 */
export function computeReturnCorrelation(
  seriesA: TickData[],
  seriesB: TickData[],
  maxPoints = 60
): number {
  const len = Math.min(seriesA.length, seriesB.length, maxPoints);
  if (len < 16) return 0;

  const a = seriesA.slice(-len);
  const b = seriesB.slice(-len);
  const retA: number[] = [];
  const retB: number[] = [];
  for (let i = 1; i < len; i++) {
    if (a[i - 1].price > 0 && a[i].price > 0 && b[i - 1].price > 0 && b[i].price > 0) {
      retA.push(Math.log(a[i].price / a[i - 1].price));
      retB.push(Math.log(b[i].price / b[i - 1].price));
    }
  }
  const n = retA.length;
  if (n < 12) return 0;

  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += retA[i];
    sumB += retB[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;

  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i++) {
    const da = retA[i] - meanA;
    const db = retB[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const denom = Math.sqrt(denA * denB);
  if (denom <= 1e-18) return 0;
  return Number(Math.max(-1, Math.min(1, num / denom)).toFixed(3));
}

/**
 * Calcula excursão máxima favorável e adversa (em bps >= 0) ao longo do caminho de preços.
 */
export function computePathExcursionsBps(
  entryPrice: number,
  direction: 'CALL' | 'PUT',
  pathPrices: number[]
): { mfeBps: number; maeBps: number } {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || pathPrices.length === 0) {
    return { mfeBps: 0, maeBps: 0 };
  }
  const sign = direction === 'CALL' ? 1 : -1;
  let best = 0;
  let worst = 0;
  for (const p of pathPrices) {
    if (!Number.isFinite(p)) continue;
    const signedBps = ((p - entryPrice) / entryPrice) * 10000 * sign;
    if (signedBps > best) best = signedBps;
    if (signedBps < worst) worst = signedBps;
  }
  return {
    mfeBps: Number(best.toFixed(2)),
    maeBps: Number(Math.abs(worst).toFixed(2)),
  };
}

/**
 * Camadas 2 e 3: Avalia sinal direcional, expectativa líquida (EV) e stake assimétrico Anti-Martingale.
 * Aceita offsets adaptativos opcionais e opções de payout real / prior empírico / estratégias ativas.
 */
export function evaluateApexSignal(
  snapshot: MicrostructureSnapshot,
  config: ApexHftConfig,
  session: ApexSessionStats,
  accountBalance: number | null,
  adaptiveOffsets?: Partial<ApexAdaptiveOffsets>,
  options?: ApexSignalOptions
): ApexSignalDecision {
  const effectivePayoutPct =
    options?.payoutPctOverride && Number.isFinite(options.payoutPctOverride) && options.payoutPctOverride >= 40
      ? options.payoutPctOverride
      : config.payoutPct;
  const effectivePayoutRate = Math.max(
    0.1,
    (effectivePayoutPct - config.latencyDragPct) / 100
  );
  const breakevenWinProb = 1 / (1 + effectivePayoutRate);
  const impulseEnabled = options?.enabledStrategies?.IMPULSE_CONTINUATION ?? true;
  const snapbackEnabled = options?.enabledStrategies?.SNAPBACK_REVERSION ?? true;

  const hwmFloor = computeHwmFloor(
    session.peakPnL,
    config.dailyProfitTarget,
    config.hwmLockEnabled
  );
  const hwmLocked = hwmFloor !== null && session.sessionPnL <= hwmFloor;

  // Thresholds por perfil (equilibrado vs arrojado) + offsets adaptativos limitados
  const baseOfiMin = config.profile === 'aggressive' ? 0.38 : 0.48;
  const baseZTrendMin = config.profile === 'aggressive' ? 0.55 : 0.75;
  const baseZTrendMax = config.profile === 'aggressive' ? 2.55 : 2.25;
  const baseZRevertMin = config.profile === 'aggressive' ? 1.65 : 1.95;
  const baseVolMax = 2.15;

  const ofiMinOffset = clampVal(adaptiveOffsets?.ofiMinOffset ?? 0, -0.08, 0.16);
  const zTrendMinOffset = clampVal(adaptiveOffsets?.zTrendMinOffset ?? 0, -0.1, 0.25);
  const zTrendMaxOffset = clampVal(adaptiveOffsets?.zTrendMaxOffset ?? 0, -0.45, 0.15);
  const zRevertMinOffset = clampVal(adaptiveOffsets?.zRevertMinOffset ?? 0, -0.15, 0.55);
  const volRatioMaxOffset = clampVal(adaptiveOffsets?.volRatioMaxOffset ?? 0, -0.45, 0.1);
  const vrEdgeMinOffset = clampVal(adaptiveOffsets?.vrEdgeMinOffset ?? 0, -0.02, 0.08);

  const ofiMin = Number(clampVal(baseOfiMin + ofiMinOffset, 0.28, 0.76).toFixed(3));
  const zTrendMin = Number(clampVal(baseZTrendMin + zTrendMinOffset, 0.4, 1.35).toFixed(3));
  const zTrendMax = Number(
    clampVal(baseZTrendMax + zTrendMaxOffset, Math.max(zTrendMin + 0.35, 1.45), 3.0).toFixed(3)
  );
  const zRevertMin = Number(clampVal(baseZRevertMin + zRevertMinOffset, 1.4, 2.85).toFixed(3));
  const volMax = Number(clampVal(baseVolMax + volRatioMaxOffset, 1.45, 2.35).toFixed(2));
  const vrTrendFloor = Number(clampVal(1.12 + vrEdgeMinOffset, 1.08, 1.26).toFixed(3));
  const vrRevertCeiling = Number(clampVal(0.88 - vrEdgeMinOffset, 0.74, 0.92).toFixed(3));

  const adaptiveActive =
    Math.abs(ofiMinOffset) > 0.001 ||
    Math.abs(zTrendMinOffset) > 0.001 ||
    Math.abs(zTrendMaxOffset) > 0.001 ||
    Math.abs(zRevertMinOffset) > 0.001 ||
    Math.abs(volRatioMaxOffset) > 0.001 ||
    Math.abs(vrEdgeMinOffset) > 0.001;

  const gates: ApexGateCheck[] = [];

  // Gate 1: Aquecimento estatístico
  const warmupOk = snapshot.sampleSize >= 30;
  gates.push({
    id: 'warmup',
    label: 'Janela Estatística',
    passed: warmupOk,
    detail: `${snapshot.sampleSize}/30 ticks`,
  });

  // Gate 2: Trava de Regime (Anti-Ruído e Anti-Choque) com seletividade VR4 adaptativa
  const regimeMatchesVrEdge =
    (snapshot.regime === 'TREND_PERSISTENT' && snapshot.vr4 >= vrTrendFloor) ||
    (snapshot.regime === 'MEAN_REVERTING' && snapshot.vr4 <= vrRevertCeiling);
  const regimeTradable =
    (snapshot.regime === 'TREND_PERSISTENT' || snapshot.regime === 'MEAN_REVERTING') &&
    regimeMatchesVrEdge;
  gates.push({
    id: 'regime',
    label: adaptiveActive ? 'Filtro de Regime (Adapt.)' : 'Filtro de Regime (VR4/ρ1)',
    passed: regimeTradable,
    detail: `${snapshot.regimeLabel} · VR4 ${snapshot.vr4.toFixed(2)}${
      adaptiveActive
        ? snapshot.regime === 'TREND_PERSISTENT'
          ? ` (mín ${vrTrendFloor.toFixed(2)})`
          : snapshot.regime === 'MEAN_REVERTING'
            ? ` (máx ${vrRevertCeiling.toFixed(2)})`
            : ''
        : ''
    }`,
  });

  // Gate 3: Vol-of-Vol sob controle
  const volOk = snapshot.volRatio <= volMax;
  gates.push({
    id: 'vol',
    label: 'Estabilidade Vol-of-Vol',
    passed: volOk,
    detail: `${snapshot.volRatio.toFixed(2)}x (limite ${volMax.toFixed(2)}x)`,
  });

  // Gate 4: Trava HWM & Limites de Sessão
  const sessionRiskOk =
    !hwmLocked &&
    (config.dailyLossLimit <= 0 || session.sessionPnL > -config.dailyLossLimit) &&
    (config.dailyProfitTarget <= 0 || session.sessionPnL < config.dailyProfitTarget) &&
    (config.maxConsecutiveLosses <= 0 ||
      session.consecutiveLosses < config.maxConsecutiveLosses);
  gates.push({
    id: 'risk',
    label: 'Risco & Trava HWM',
    passed: sessionRiskOk,
    detail: hwmLocked
      ? `Lucro protegido no piso $${hwmFloor?.toFixed(2)}`
      : config.maxConsecutiveLosses <= 0
        ? 'Pausa por perdas desativada neste ativo'
        : `Perdas seguidas: ${session.consecutiveLosses}/${config.maxConsecutiveLosses}`,
  });

  // Cálculo do stake assimétrico (Anti-Martingale limitado em vitórias; corte em perdas)
  let stakeMultiplier = 1.0;
  if (session.consecutiveLosses >= 2) {
    stakeMultiplier = 0.75;
  } else if (config.allowAntiMartingale && session.consecutiveWins >= 1) {
    if (session.consecutiveWins === 1) stakeMultiplier = 1.2;
    else if (session.consecutiveWins === 2) stakeMultiplier = 1.4;
    else stakeMultiplier = 1.6;
  }

  let rawStake = config.baseStake * stakeMultiplier;
  if (config.dailyLossLimit > 0) {
    const remainingLossBudget = Math.max(0.35, config.dailyLossLimit + session.sessionPnL);
    rawStake = Math.min(rawStake, remainingLossBudget);
  }
  if (hwmFloor !== null && session.sessionPnL > hwmFloor) {
    const bufferAboveFloor = Math.max(0.35, session.sessionPnL - hwmFloor);
    rawStake = Math.min(rawStake, bufferAboveFloor);
  }
  const recommendedStake = clampSafeStake(rawStake, accountBalance, 0.05, 0.35);

  const overallWilson = computeWilsonLowerBound(session.wins, session.totalTrades);

  // Avaliar gatilho de estratégia conforme o regime
  let direction: ApexDirection = 'HOLD';
  let strategy: ApexStrategyId = 'NONE';
  let structuralEdgeBoost = 0;
  let vetoReason: string | null = null;
  let vetoCode: ApexVetoCode = 'NONE';
  let rationale = snapshot.regimeReason;

  if (!warmupOk) {
    vetoCode = 'WARMUP';
    vetoReason = 'Amostra de ticks abaixo do mínimo estatístico (30 ticks).';
  } else if (!sessionRiskOk) {
    vetoCode = 'RISK_HWM';
    vetoReason = hwmLocked
      ? `Trava High-Water-Mark acionada (P&L $${session.sessionPnL.toFixed(2)} <= piso $${hwmFloor?.toFixed(2)}).`
      : 'Limite de risco diário ou circuit breaker de perdas consecutivas atingido.';
  } else if (!volOk) {
    vetoCode = 'VOL_SHOCK';
    vetoReason = `Choque de volatilidade (${snapshot.volRatio.toFixed(2)}x > ${volMax.toFixed(2)}x) bloqueia execução HFT.`;
  } else if (snapshot.regime === 'TREND_PERSISTENT' && !regimeMatchesVrEdge) {
    vetoCode = 'VR_MARGINAL';
    vetoReason = `Persistência marginal (VR4=${snapshot.vr4.toFixed(2)} < ${vrTrendFloor.toFixed(2)}) filtrada pela auto-regulação.`;
  } else if (snapshot.regime === 'MEAN_REVERTING' && !regimeMatchesVrEdge) {
    vetoCode = 'VR_MARGINAL';
    vetoReason = `Reversão marginal (VR4=${snapshot.vr4.toFixed(2)} > ${vrRevertCeiling.toFixed(2)}) filtrada pela auto-regulação.`;
  } else if (snapshot.regime === 'TREND_PERSISTENT') {
    strategy = 'IMPULSE_CONTINUATION';
    if (!impulseEnabled) {
      vetoCode = 'STRATEGY_DISABLED';
      vetoReason = 'Estratégia Continuação de Impulso desativada para este ativo.';
    } else {
      const absOfi = Math.abs(snapshot.ofiScore);
      const absZ = Math.abs(snapshot.zStretch);
      const aligned = Math.sign(snapshot.ofiScore) === Math.sign(snapshot.zStretch);
      const entropyOk = snapshot.signEntropy <= 0.99;

      if (absOfi >= ofiMin && absZ >= zTrendMin && absZ <= zTrendMax && aligned && entropyOk) {
        direction = snapshot.ofiScore > 0 ? 'CALL' : 'PUT';
        const vrExcess = Math.min(0.4, Math.max(0, snapshot.vr4 - 1.12));
        structuralEdgeBoost = options?.conservativePrior
          ? Math.min(0.032, 0.008 + vrExcess * 0.04 + (absOfi - ofiMin) * 0.025)
          : Math.min(0.065, 0.02 + vrExcess * 0.08 + (absOfi - ofiMin) * 0.05);
        rationale = `Impulso persistente validado: VR4=${snapshot.vr4.toFixed(2)}, OFI=${snapshot.ofiScore.toFixed(2)}, Z=${snapshot.zStretch.toFixed(2)}.`;
      } else if (absZ > zTrendMax) {
        vetoCode = 'OVERSTRETCH';
        vetoReason = `Impulso já esticado demais (|Z|=${absZ.toFixed(2)} > ${zTrendMax}) — entrada tardia vetada.`;
      } else {
        vetoCode = 'OFI_WEAK';
        vetoReason = `Tendência detectada, aguardando alinhamento OFI (>= ${ofiMin}) e |Z| em [${zTrendMin}, ${zTrendMax}].`;
      }
    }
  } else if (snapshot.regime === 'MEAN_REVERTING') {
    strategy = 'SNAPBACK_REVERSION';
    if (!snapbackEnabled) {
      vetoCode = 'STRATEGY_DISABLED';
      vetoReason = 'Estratégia Snapback Reversivo desativada para este ativo.';
    } else {
      const absZ = Math.abs(snapshot.zStretch);
      const decelerating =
        (snapshot.zStretch > 0 && snapshot.ofiScore <= snapshot.ofiPrevScore + 0.08) ||
        (snapshot.zStretch < 0 && snapshot.ofiScore >= snapshot.ofiPrevScore - 0.08);

      if (absZ >= zRevertMin && decelerating) {
        direction = snapshot.zStretch > 0 ? 'PUT' : 'CALL';
        const vrDeficit = Math.min(0.35, Math.max(0, 0.88 - snapshot.vr4));
        structuralEdgeBoost = options?.conservativePrior
          ? Math.min(0.032, 0.009 + vrDeficit * 0.045 + (absZ - zRevertMin) * 0.01)
          : Math.min(0.065, 0.022 + vrDeficit * 0.09 + (absZ - zRevertMin) * 0.02);
        rationale = `Snapback elástico validado: VR4=${snapshot.vr4.toFixed(2)}, Z=${snapshot.zStretch.toFixed(2)} com desaceleração de fluxo.`;
      } else {
        vetoCode = 'NO_EXHAUSTION';
        vetoReason = `Regime reversivo ativo, aguardando esticamento |Z| >= ${zRevertMin} com exaustão de fluxo.`;
      }
    }
  } else {
    vetoCode = 'REGIME_NOISE';
    vetoReason = snapshot.regimeReason;
  }

  // Encolhimento Bayesiano Empírico:
  // Quando há prior empírico do Replay/OOS para o ativo/estratégia, ancora nele (muito mais honesto);
  // caso contrário usa prior centrado no breakeven + boost estrutural.
  const priorWeight = 20;
  const stratBucket =
    strategy !== 'NONE' ? session.strategyStats[strategy] : { wins: 0, total: 0, pnl: 0 };
  const empiricalPrior =
    strategy !== 'NONE' ? options?.empiricalPriorByStrategy?.[strategy] : undefined;
  const priorMean =
    empiricalPrior !== undefined && Number.isFinite(empiricalPrior)
      ? Math.max(0.38, Math.min(0.66, empiricalPrior * 0.8 + (breakevenWinProb + structuralEdgeBoost * 0.5) * 0.2))
      : Math.min(0.62, breakevenWinProb + structuralEdgeBoost);
  const estimatedWinProb =
    direction === 'HOLD'
      ? breakevenWinProb
      : (priorMean * priorWeight + stratBucket.wins) / (priorWeight + stratBucket.total);

  const netExpectedValuePerDollar = Number(
    (estimatedWinProb * effectivePayoutRate - (1 - estimatedWinProb)).toFixed(4)
  );

  // Gate 5: EV Líquido Positivo após custo de latência/payout
  const evPositive = direction !== 'HOLD' && netExpectedValuePerDollar > 0.005;
  gates.push({
    id: 'ev',
    label: empiricalPrior !== undefined ? 'EV Líquido (Prior Empírico)' : 'Expectativa Líquida (EV > 0)',
    passed: evPositive,
    detail:
      direction === 'HOLD'
        ? 'Aguardando gatilho'
        : `EV ${(netExpectedValuePerDollar * 100).toFixed(2)}% (BE ${(breakevenWinProb * 100).toFixed(1)}%)`,
  });

  if (direction !== 'HOLD' && !evPositive) {
    vetoCode = 'LOW_EV';
    vetoReason = `EV líquido insuficiente (${(netExpectedValuePerDollar * 100).toFixed(2)}%) após ajuste empírico e latência.`;
    direction = 'HOLD';
  }

  const strategyLabel =
    strategy === 'IMPULSE_CONTINUATION'
      ? 'Continuação de Impulso'
      : strategy === 'SNAPBACK_REVERSION'
        ? 'Snapback Reversivo'
        : 'Standby (Anti-Ruído)';

  return {
    direction,
    strategy,
    strategyLabel,
    regime: snapshot.regime,
    recommendedStake,
    stakeMultiplier,
    breakevenWinProb: Number(breakevenWinProb.toFixed(4)),
    estimatedWinProb: Number(estimatedWinProb.toFixed(4)),
    wilsonLower95: Number(overallWilson.toFixed(4)),
    netExpectedValuePerDollar,
    hwmFloor,
    hwmLocked,
    gates,
    rationale: vetoReason ?? rationale,
    vetoReason,
    vetoCode: direction === 'HOLD' ? vetoCode : 'NONE',
  };
}

/**
 * Motor interno compartilhado de replay determinístico (suporta ticks reais ou fechamentos de velas 1m).
 */
export function runApexSeriesBacktest(
  symbol: string,
  rawSeries: TickData[],
  sourceGranularity: 'ticks' | '1m',
  config: ApexHftConfig,
  initialBankroll = 500,
  adaptiveOffsets?: Partial<ApexAdaptiveOffsets>,
  signalOptions?: ApexSignalOptions
): ApexBacktestResult {
  const effectivePayoutPct =
    signalOptions?.payoutPctOverride &&
    Number.isFinite(signalOptions.payoutPctOverride) &&
    signalOptions.payoutPctOverride >= 40
      ? signalOptions.payoutPctOverride
      : config.payoutPct;
  const effectivePayoutRate = Math.max(
    0.1,
    (effectivePayoutPct - config.latencyDragPct) / 100
  );
  const breakevenWinRate = 1 / (1 + effectivePayoutRate);

  const series: TickData[] = rawSeries.filter(
    (pt) => Number.isFinite(pt.price) && pt.price > 0 && Number.isFinite(pt.epoch)
  );

  const horizon = Math.max(1, Math.min(15, Math.round(config.durationTicks)));
  const lookback = 80;
  const resetStride = sourceGranularity === 'ticks' ? 600 : 240;
  const session = createEmptyApexSessionStats();
  const trades: ApexBacktestTrade[] = [];
  const equityCurve: Array<{ tradeIndex: number; equity: number; drawdown: number }> = [
    { tradeIndex: 0, equity: 0, drawdown: 0 },
  ];

  const regimeMap: Record<ApexRegime, { trades: number; wins: number; pnl: number }> = {
    TREND_PERSISTENT: { trades: 0, wins: 0, pnl: 0 },
    MEAN_REVERTING: { trades: 0, wins: 0, pnl: 0 },
    VOL_COMPRESSED: { trades: 0, wins: 0, pnl: 0 },
    VOL_SHOCK: { trades: 0, wins: 0, pnl: 0 },
    PURE_NOISE: { trades: 0, wins: 0, pnl: 0 },
  };

  let bankroll = initialBankroll;
  let runningEquity = 0;
  let runningPeak = 0;
  let maxDrawdown = 0;
  let grossProfit = 0;
  let grossLoss = 0;

  for (let i = lookback; i < series.length - horizon; i++) {
    if ((i - lookback) % resetStride === 0 && i > lookback) {
      session.sessionPnL = 0;
      session.peakPnL = 0;
      session.consecutiveLosses = 0;
      session.consecutiveWins = 0;
    }

    const windowSlice = series.slice(i - lookback, i + 1);
    const snap = analyzeMicrostructure(windowSlice, lookback + 1);
    const decision = evaluateApexSignal(
      snap,
      config,
      session,
      bankroll,
      adaptiveOffsets,
      signalOptions
    );

    if (decision.direction === 'HOLD' || decision.strategy === 'NONE') {
      continue;
    }

    const entryPrice = series[i].price;
    const exitPrice = series[i + horizon].price;
    const pathPrices: number[] = [];
    for (let step = 1; step <= horizon; step++) {
      pathPrices.push(series[i + step].price);
    }
    const { mfeBps, maeBps } = computePathExcursionsBps(
      entryPrice,
      decision.direction,
      pathPrices
    );

    const won =
      decision.direction === 'CALL' ? exitPrice > entryPrice : exitPrice < entryPrice;
    const draw = exitPrice === entryPrice;
    const pnl = draw
      ? 0
      : won
        ? Number((decision.recommendedStake * effectivePayoutRate).toFixed(2))
        : Number((-decision.recommendedStake).toFixed(2));

    bankroll = Math.max(1, bankroll + pnl);
    runningEquity = Number((runningEquity + pnl).toFixed(2));
    runningPeak = Math.max(runningPeak, runningEquity);
    const dd = Number((runningPeak - runningEquity).toFixed(2));
    maxDrawdown = Math.max(maxDrawdown, dd);

    if (pnl > 0) grossProfit += pnl;
    else if (pnl < 0) grossLoss += Math.abs(pnl);

    session.totalTrades += 1;
    session.sessionPnL = Number((session.sessionPnL + pnl).toFixed(2));
    session.peakPnL = Math.max(session.peakPnL, session.sessionPnL);

    if (won) {
      session.wins += 1;
      session.consecutiveWins += 1;
      session.consecutiveLosses = 0;
      session.strategyStats[decision.strategy].wins += 1;
    } else if (!draw) {
      session.losses += 1;
      session.consecutiveLosses += 1;
      session.consecutiveWins = 0;
    }
    session.strategyStats[decision.strategy].total += 1;
    session.strategyStats[decision.strategy].pnl = Number(
      (session.strategyStats[decision.strategy].pnl + pnl).toFixed(2)
    );

    regimeMap[decision.regime].trades += 1;
    if (won) regimeMap[decision.regime].wins += 1;
    regimeMap[decision.regime].pnl = Number((regimeMap[decision.regime].pnl + pnl).toFixed(2));

    trades.push({
      index: trades.length + 1,
      epoch: series[i].epoch,
      direction: decision.direction,
      strategy: decision.strategy,
      regime: decision.regime,
      entryPrice,
      exitPrice,
      stake: decision.recommendedStake,
      pnl,
      won,
      draw,
      mfeBps,
      maeBps,
      fingerprint: buildEntryFingerprint(
        snap,
        decision.strategy,
        decision.direction,
        decision.netExpectedValuePerDollar,
        horizon
      ),
    });

    equityCurve.push({
      tradeIndex: trades.length,
      equity: runningEquity,
      drawdown: dd,
    });

    i += horizon;
  }

  const totalTrades = trades.length;
  const wins = trades.filter((t) => t.won).length;
  const draws = trades.filter((t) => t.draw).length;
  const losses = totalTrades - wins - draws;
  const decisiveTrades = wins + losses;
  const winRate = decisiveTrades > 0 ? wins / decisiveTrades : 0;
  const wilsonLower95 = computeWilsonLowerBound(wins, decisiveTrades);
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 9.99 : 0;
  const expectancyPerTrade =
    totalTrades > 0 ? Number((runningEquity / totalTrades).toFixed(3)) : 0;

  const byRegime: ApexRegimeBreakdown[] = (
    ['TREND_PERSISTENT', 'MEAN_REVERTING'] as ApexRegime[]
  ).map((r) => ({
    regime: r,
    label: getRegimeLabel(r),
    trades: regimeMap[r].trades,
    wins: regimeMap[r].wins,
    winRate: regimeMap[r].trades > 0 ? regimeMap[r].wins / regimeMap[r].trades : 0,
    pnl: regimeMap[r].pnl,
  }));

  let verdict: ApexBacktestResult['verdict'] = 'SEM_EDGE_LIQUIDO';
  let verdictSummary =
    'Sem vantagem estatística líquida nesta janela após custo de payout e latência. Mantenha em Shadow ou teste outro ativo/horizonte.';

  if (totalTrades < 15) {
    verdict = 'AMOSTRA_INSUFICIENTE';
    verdictSummary = `Apenas ${totalTrades} entradas filtradas (mínimo recomendado: 15). O filtro anti-ruído bloqueou grande parte da janela.`;
  } else if (runningEquity > 0 && wilsonLower95 >= breakevenWinRate - 0.03 && profitFactor >= 1.08) {
    verdict = 'EDGE_DETECTADO';
    verdictSummary = `Expectativa líquida positiva (+$${expectancyPerTrade.toFixed(2)}/trade, PF ${profitFactor.toFixed(2)}). Apto para validação em Shadow/Demo.`;
  }

  return {
    symbol,
    sourceGranularity,
    barsAnalyzed: series.length,
    totalTrades,
    wins,
    losses,
    draws,
    winRate,
    wilsonLower95,
    breakevenWinRate,
    netPnL: runningEquity,
    profitFactor,
    maxDrawdown,
    expectancyPerTrade,
    verdict,
    verdictSummary,
    byRegime,
    equityCurve,
    recentTrades: trades.slice(-40).reverse(),
  };
}

/**
 * Camada 4a: Replay histórico determinístico sobre velas 1m reais da Deriv.
 */
export function runApexMicroBacktest(
  symbol: string,
  candles: CandleData[],
  config: ApexHftConfig,
  initialBankroll = 500,
  adaptiveOffsets?: Partial<ApexAdaptiveOffsets>,
  signalOptions?: ApexSignalOptions
): ApexBacktestResult {
  const series: TickData[] = candles
    .filter((c) => Number.isFinite(c.close) && c.close > 0)
    .map((c) => ({ epoch: c.epoch, price: c.close }));
  return runApexSeriesBacktest(
    symbol,
    series,
    '1m',
    config,
    initialBankroll,
    adaptiveOffsets,
    signalOptions
  );
}

/**
 * Camada 4b: Replay histórico fiel em escala de ticks reais (mesma escala da execução ao vivo).
 */
export function runApexTickBacktest(
  symbol: string,
  ticks: TickData[],
  config: ApexHftConfig,
  initialBankroll = 500,
  adaptiveOffsets?: Partial<ApexAdaptiveOffsets>,
  signalOptions?: ApexSignalOptions
): ApexBacktestResult {
  return runApexSeriesBacktest(
    symbol,
    ticks,
    'ticks',
    config,
    initialBankroll,
    adaptiveOffsets,
    signalOptions
  );
}
