// /src/features/trading/services/apex-hft-engine.ts
// Motor quantitativo determinístico do Apex HFT Desk (autoria original Claritas).
// Arquitetura de 4 camadas:
//  1) Gate Estatístico de Microestrutura (Variance Ratio VR(k), Autocorrelação ρ1, Entropia de Sinais, Vol-of-Vol)
//  2) Sinais Ortogonais por Regime (Impulse Continuation vs Snapback Reversion; HOLD estrito em Ruído Puro)
//  3) Dimensionamento Assimétrico Convexo (Anti-Martingale limitado em ganhos, corte em perdas, teto 5% e Trava HWM)
//  4) Replay Histórico Determinístico com custo de latência/payout e IC de Wilson 95%.

import type { CandleData, TickData } from '@/lib/types';
import { clampSafeStake } from '@/features/trading/services/execution-safety-guard';
import { isWithinForexRolloverWindow } from '@/features/trading/services/apex-market-adapter';

export const APEX_DESK_VERSION = 'v8.2';
export const APEX_DESK_RELEASE_NAME = 'Mercados Reais 20k, Regras Dinâmicas & Cirúrgico';
export const APEX_PERSISTED_SCHEMA_VERSION = 10;

export type ApexRegime =
  | 'TREND_PERSISTENT'
  | 'MEAN_REVERTING'
  | 'VOL_COMPRESSED'
  | 'VOL_SHOCK'
  | 'PURE_NOISE';

export type ApexStrategyId = 'IMPULSE_CONTINUATION' | 'SNAPBACK_REVERSION' | 'NONE';

export type ApexDirection = 'CALL' | 'PUT' | 'HOLD';

export type ApexProfile = 'balanced' | 'aggressive';

export type ApexAssetClass = 'SYNTHETIC' | 'CRYPTO' | 'FOREX_COMMODITY' | 'EQUITY_INDEX';

export type ApexUtcSession = 'ASIA' | 'LONDON' | 'NY_OVERLAP' | 'OFF_HOURS';

export type ApexVetoCode =
  | 'NONE'
  | 'WARMUP'
  | 'RISK_LIMIT'
  | 'HWM_LOCKED'
  | 'VOL_SHOCK'
  | 'VOL_COMPRESSED'
  | 'HIGH_ENTROPY'
  | 'LOW_PAYOUT'
  | 'SESSION_WINDOW'
  | 'ROLLOVER_WINDOW'
  | 'REGIME_NOISE'
  | 'REGIME_EDGE'
  | 'STRATEGY_DISABLED'
  | 'OVERSTRETCH'
  | 'OFI_WEAK'
  | 'NO_EXHAUSTION'
  | 'LOW_EV'
  | 'CORRELATION_GUARD'
  | 'LOSS_PAUSE'
  | 'EXPOSURE_CAP'
  | 'UNSUPPORTED_CONTRACT'
  | 'DRIFT_PAUSED'
  | 'DIRECTION_DISABLED'
  | 'SLIPPAGE_GUARD'
  | 'GLOBAL_COOLDOWN';

export interface ApexStrategyToggle {
  IMPULSE_CONTINUATION: boolean;
  SNAPBACK_REVERSION: boolean;
}

export interface ApexDirectionToggle {
  CALL: boolean;
  PUT: boolean;
}

export type ApexDurationUnit = 't' | 's' | 'm';

export interface ApexSignalOptions {
  enabledStrategies?: Partial<ApexStrategyToggle>;
  enabledDirections?: Partial<ApexDirectionToggle>;
  empiricalPriorByStrategy?: Partial<Record<Exclude<ApexStrategyId, 'NONE'>, number>>;
  payoutPctOverride?: number;
  callPayoutPctOverride?: number;
  putPayoutPctOverride?: number;
  latencyDragPctOverride?: number;
  conservativePrior?: boolean;
  portfolioStakeMultiplier?: number;
  blockedUtcSessions?: ApexUtcSession[];
  assetClass?: ApexAssetClass;
  sessionFilterEnabled?: boolean;
  /** Quando false, trava Anti-Martingale e multiplicador de portfólio em <= 1.0x até validação OOS */
  isOosValidated?: boolean;
  /** Piso mínimo de payout direcional real aceito pela corretora (padrão 65%) */
  minDirectionalPayoutPct?: number;
  /** Filtro de rollover diário NY 17:00 ET (DST automático) para Forex & Ouro */
  rolloverFilterEnabled?: boolean;
  /**
   * Relaxamento progressivo por ativo (0 = Modo Sniper restritivo, 1 = relaxamento máximo seguro)
   * usado após seca prolongada de entradas para desbloquear o primeiro trade e alimentar aprendizado ao vivo.
   */
  droughtRelaxFactor?: number;
}

export interface ApexHftConfig {
  baseStake: number;
  payoutPct: number; // ex.: 88.5 significa lucro de 0.885 * stake no ganho (padrão real Deriv Volatility)
  durationTicks: number; // horizonte de expiração em ticks (ou barras no backtest)
  dailyLossLimit: number;
  dailyProfitTarget: number;
  maxConsecutiveLosses: number;
  profile: ApexProfile;
  allowAntiMartingale: boolean;
  hwmLockEnabled: boolean;
  latencyDragPct: number; // penalidade conservadora de latência/slippage sobre o payout (ex.: 2.5%)
}

export const DEFAULT_APEX_HFT_CONFIG: ApexHftConfig = {
  baseStake: 2,
  payoutPct: 88.5,
  durationTicks: 10,
  dailyLossLimit: 15,
  dailyProfitTarget: 25,
  maxConsecutiveLosses: 3,
  profile: 'balanced',
  allowAntiMartingale: true,
  hwmLockEnabled: true,
  latencyDragPct: 2.5,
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
  vetoCode: ApexVetoCode;
  /** Relaxamento progressivo aplicado nesta avaliação (0 = Sniper, até 1 = Exploração Segura) */
  droughtRelaxFactor?: number;
}

export interface ApexDroughtRelaxationState {
  factor: number; // 0..1
  stageLabel: string;
  idleSeconds: number;
  idleTicks: number;
}

/**
 * Calcula o relaxamento progressivo de seletividade por ativo quando há seca de entradas.
 * - Primeiros 35s / 35 ticks: Modo Sniper puro (factor = 0)
 * - De 35s a 210s (ou 35 a 210 ticks): rampa suave até 1.0 dentro dos pisos matemáticos de segurança
 * - Zera instantaneamente para 0 assim que o ativo executa um trade ao vivo.
 */
export function computeDroughtRelaxation(
  idleSeconds: number,
  idleTicks: number,
  enabled = true
): ApexDroughtRelaxationState {
  const safeSec = Number.isFinite(idleSeconds) ? Math.max(0, Math.round(idleSeconds)) : 0;
  const safeTicks = Number.isFinite(idleTicks) ? Math.max(0, Math.round(idleTicks)) : 0;
  if (!enabled) {
    return { factor: 0, stageLabel: 'Sniper Fixo', idleSeconds: safeSec, idleTicks: safeTicks };
  }
  const progressUnit = Math.max(safeSec, safeTicks);
  const startThreshold = 35;
  const fullThreshold = 210;
  if (progressUnit <= startThreshold) {
    return { factor: 0, stageLabel: 'Sniper', idleSeconds: safeSec, idleTicks: safeTicks };
  }
  const raw = (progressUnit - startThreshold) / (fullThreshold - startThreshold);
  const factor = Number(Math.max(0, Math.min(1, raw)).toFixed(3));
  const stageLabel =
    factor < 0.4 ? 'Flexível I' : factor < 0.8 ? 'Flexível II' : 'Exploração Segura';
  return { factor, stageLabel, idleSeconds: safeSec, idleTicks: safeTicks };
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
  durationUnit?: ApexDurationUnit;
  utcSession?: ApexUtcSession;
  assetClass?: ApexAssetClass;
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
  /** Excursão máxima adversa (bps <= 0) durante a janela do contrato */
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

export interface ApexQuantileTriple {
  p10: number;
  p50: number;
  p90: number;
}

export interface ApexMicrostructureDistribution {
  sampleBars: number;
  vr4: ApexQuantileTriple;
  lag1Autocorr: ApexQuantileTriple;
  absZ: ApexQuantileTriple;
  absOfi: ApexQuantileTriple;
  volRatio: ApexQuantileTriple;
  signEntropy: ApexQuantileTriple;
  regimeSharePct: {
    MEAN_REVERTING: number;
    TREND_PERSISTENT: number;
    PURE_NOISE: number;
    VOL_SHOCK: number;
  };
}

export interface ApexBacktestResult {
  symbol: string;
  granularity?: 'ticks' | '1m';
  barsAnalyzed: number;
  totalEvaluatedBars?: number;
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
  vetoFunnel?: Partial<Record<ApexVetoCode, number>>;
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
 * Reamostra uma série de ticks para buckets de tempo compatíveis com contratos em segundos/minutos
 * (ex.: para 60s usa buckets de ~10–12s), garantindo alinhamento entre a escala da microestrutura
 * (VR4/VR8/OFI/Z) e o horizonte real de expiração. Faz fallback para os ticks brutos se a série
 * reamostrada tiver menos de 32 barras (durante aquecimento).
 */
export function resampleSeriesForHorizon(
  series: TickData[],
  horizonSeconds?: number | null
): TickData[] {
  if (!horizonSeconds || !Number.isFinite(horizonSeconds) || horizonSeconds < 15) {
    return series;
  }
  const bucketSec = Math.max(2, Math.min(30, Math.round(horizonSeconds / 5)));
  const buckets: TickData[] = [];
  let currentBucketKey = -1;

  for (let i = 0; i < series.length; i++) {
    const pt = series[i];
    if (!Number.isFinite(pt.price) || pt.price <= 0 || !Number.isFinite(pt.epoch)) continue;
    const key = Math.floor(pt.epoch / bucketSec);
    if (key === currentBucketKey && buckets.length > 0) {
      buckets[buckets.length - 1] = pt;
    } else {
      currentBucketKey = key;
      buckets.push(pt);
    }
  }

  return buckets.length >= 32 ? buckets : series;
}

/**
 * Isola o segmento contíguo mais recente de uma série de ticks/velas, descartando saltos
 * temporais anômalos (ex.: reconexão WebSocket ou pausa de aba do navegador) que de outra forma
 * injetariam um retorno sintético gigante corrompendo Vol-of-Vol, VR4, Z-Stretch e taxa de ticks.
 */
export function sanitizeContiguousTickSegment(series: TickData[], maxWindow = 120): TickData[] {
  const valid = series
    .filter((pt) => Number.isFinite(pt.price) && pt.price > 0 && Number.isFinite(pt.epoch))
    .slice(-maxWindow);

  if (valid.length <= 2) return valid;

  // Garante ordenação estritamente crescente de epoch (remove duplicados/fora de ordem)
  const monotonic: TickData[] = [valid[0]];
  for (let i = 1; i < valid.length; i++) {
    const prev = monotonic[monotonic.length - 1];
    if (valid[i].epoch > prev.epoch) {
      monotonic.push(valid[i]);
    } else if (valid[i].epoch === prev.epoch) {
      monotonic[monotonic.length - 1] = valid[i];
    }
  }
  if (monotonic.length <= 2) return monotonic;

  const dts: number[] = [];
  for (let i = 1; i < monotonic.length; i++) {
    const dt = monotonic[i].epoch - monotonic[i - 1].epoch;
    if (dt > 0) dts.push(dt);
  }
  if (dts.length === 0) return monotonic;

  const sortedDts = [...dts].sort((a, b) => a - b);
  const medianDt = sortedDts[Math.floor(sortedDts.length / 2)] || 1;
  // Limiar adaptativo: 15s mínimo para ticks 1s, 24s para ticks 2s, 720s (12m) para velas 1m
  const gapThresholdSec = Math.max(15, medianDt * 12);

  let segmentStart = 0;
  for (let i = monotonic.length - 1; i >= 1; i--) {
    const dt = monotonic[i].epoch - monotonic[i - 1].epoch;
    if (dt > gapThresholdSec) {
      segmentStart = i;
      break;
    }
  }

  return segmentStart > 0 ? monotonic.slice(segmentStart) : monotonic;
}

/**
 * Camada 1: Analisa a janela deslizante de ticks (ou fechamentos) e classifica o regime real.
 */
export function analyzeMicrostructure(series: TickData[], maxWindow = 120): MicrostructureSnapshot {
  const clean = sanitizeContiguousTickSegment(series, maxWindow);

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
 * - Quando `baseStake` é informado (modo progressivo Rodada 6), o escudo já arma cedo em
 *   `min(40% da meta, max(2.5x baseStake, $4))` travando 50% do lucro de pico (e 60% acima de 60% da meta).
 * - Sem `baseStake` (compatibilidade clássica), arma em 40% da meta diária travando 50% do pico.
 */
export function computeHwmActivationThreshold(
  dailyProfitTarget: number,
  baseStake?: number
): number {
  if (dailyProfitTarget <= 0) return 0;
  const classicThreshold = dailyProfitTarget * 0.4;
  return typeof baseStake === 'number' && Number.isFinite(baseStake) && baseStake > 0
    ? Number(Math.min(classicThreshold, Math.max(baseStake * 2.5, 4.0)).toFixed(2))
    : Number(classicThreshold.toFixed(2));
}

export function computeHwmFloor(
  peakPnL: number,
  dailyProfitTarget: number,
  hwmLockEnabled: boolean,
  baseStake?: number
): number | null {
  if (!hwmLockEnabled || dailyProfitTarget <= 0) return null;
  const progressiveThreshold = computeHwmActivationThreshold(dailyProfitTarget, baseStake);
  if (peakPnL < progressiveThreshold) return null;
  const lockRatio =
    typeof baseStake === 'number' &&
    Number.isFinite(baseStake) &&
    baseStake > 0 &&
    peakPnL >= dailyProfitTarget * 0.6
      ? 0.6
      : 0.5;
  return Number((peakPnL * lockRatio).toFixed(2));
}

/**
 * Identifica cotações de payout assimétrico extremo (ex.: Crash/Boom pagando 400% CALL / 15% PUT)
 * incompatíveis com HFT Rise/Fall simétrico.
 */
export function isAsymmetricPayoutQuote(
  callPayoutPct?: number | null,
  putPayoutPct?: number | null,
  avgPayoutPct?: number | null
): boolean {
  const vals = [callPayoutPct, putPayoutPct, avgPayoutPct].filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  if (vals.length === 0) return false;
  if (vals.some((v) => v < 65 || v > 115)) return true;
  if (
    typeof callPayoutPct === 'number' &&
    Number.isFinite(callPayoutPct) &&
    typeof putPayoutPct === 'number' &&
    Number.isFinite(putPayoutPct) &&
    Math.abs(callPayoutPct - putPayoutPct) > 25
  ) {
    return true;
  }
  return false;
}

export function classifyApexAssetClass(symbol: string): ApexAssetClass {
  const s = (symbol || '').trim();
  const upper = s.toUpperCase();
  if (
    s.startsWith('cry') ||
    upper.startsWith('CRY') ||
    upper.includes('BTC') ||
    upper.includes('ETH') ||
    upper.includes('SOLUSD') ||
    upper.includes('LTCUSD') ||
    upper.includes('XRPUSD')
  ) {
    return 'CRYPTO';
  }
  if (
    upper.startsWith('BMV_') ||
    upper.startsWith('IDX_') ||
    upper.startsWith('EXT_') ||
    upper.startsWith('OTC_') ||
    upper.endsWith('.MX')
  ) {
    return 'EQUITY_INDEX';
  }
  if (
    s.startsWith('frx') ||
    upper.startsWith('FRX') ||
    upper.startsWith('WLD') ||
    upper.includes('XAUUSD') ||
    upper.includes('XAGUSD')
  ) {
    return 'FOREX_COMMODITY';
  }
  return 'SYNTHETIC';
}

export function getUtcSessionFromEpoch(epochSec: number): ApexUtcSession {
  const safeEpoch =
    Number.isFinite(epochSec) && epochSec > 0 ? epochSec : Math.floor(Date.now() / 1000);
  const hour = new Date(safeEpoch * 1000).getUTCHours();
  if (hour <= 6) return 'ASIA';
  if (hour <= 12) return 'LONDON';
  if (hour <= 17) return 'NY_OVERLAP';
  return 'OFF_HOURS';
}

export function getUtcSessionLabel(session: ApexUtcSession): string {
  switch (session) {
    case 'ASIA':
      return 'Ásia (00–06 UTC)';
    case 'LONDON':
      return 'Londres (07–12 UTC)';
    case 'NY_OVERLAP':
      return 'NY/Londres (13–17 UTC)';
    case 'OFF_HOURS':
      return 'Pós-NY (18–23 UTC)';
  }
}

export function buildEntryFingerprint(
  snapshot: MicrostructureSnapshot,
  strategy: Exclude<ApexStrategyId, 'NONE'>,
  direction: 'CALL' | 'PUT',
  evAtEntry: number,
  durationTicks: number,
  symbol?: string,
  durationUnit: ApexDurationUnit = 't'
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
    durationUnit,
    utcSession: getUtcSessionFromEpoch(snapshot.lastEpoch),
    assetClass: symbol ? classifyApexAssetClass(symbol) : undefined,
  };
}

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Camadas 2 e 3: Avalia sinal direcional, expectativa líquida (EV) e stake assimétrico Anti-Martingale.
 * Aceita offsets adaptativos opcionais e opções de payout real (CALL/PUT separados), prior empírico e estratégias/direções ativas.
 */
export function evaluateApexSignal(
  snapshot: MicrostructureSnapshot,
  config: ApexHftConfig,
  session: ApexSessionStats,
  accountBalance: number | null,
  adaptiveOffsets?: Partial<ApexAdaptiveOffsets>,
  options?: ApexSignalOptions
): ApexSignalDecision {
  const basePayoutPct =
    options?.payoutPctOverride !== undefined &&
    Number.isFinite(options.payoutPctOverride) &&
    options.payoutPctOverride >= 3 &&
    options.payoutPctOverride <= 2000
      ? options.payoutPctOverride
      : config.payoutPct;
  const callPayoutPct =
    options?.callPayoutPctOverride !== undefined &&
    Number.isFinite(options.callPayoutPctOverride) &&
    options.callPayoutPctOverride >= 3 &&
    options.callPayoutPctOverride <= 2000
      ? options.callPayoutPctOverride
      : basePayoutPct;
  const putPayoutPct =
    options?.putPayoutPctOverride !== undefined &&
    Number.isFinite(options.putPayoutPctOverride) &&
    options.putPayoutPctOverride >= 3 &&
    options.putPayoutPctOverride <= 2000
      ? options.putPayoutPctOverride
      : basePayoutPct;
  const minDirectionalPayoutPct =
    options?.minDirectionalPayoutPct !== undefined &&
    Number.isFinite(options.minDirectionalPayoutPct)
      ? clampVal(options.minDirectionalPayoutPct, 10, 95)
      : 65;
  const effectiveLatencyDragPct =
    options?.latencyDragPctOverride !== undefined &&
    Number.isFinite(options.latencyDragPctOverride) &&
    options.latencyDragPctOverride >= 0
      ? clampVal(options.latencyDragPctOverride, 0.25, 16)
      : config.latencyDragPct;
  const impulseEnabled = options?.enabledStrategies?.IMPULSE_CONTINUATION ?? true;
  const snapbackEnabled = options?.enabledStrategies?.SNAPBACK_REVERSION ?? true;
  const callEnabled = options?.enabledDirections?.CALL ?? true;
  const putEnabled = options?.enabledDirections?.PUT ?? true;

  const hwmFloor = computeHwmFloor(
    session.peakPnL,
    config.dailyProfitTarget,
    config.hwmLockEnabled,
    config.baseStake
  );
  const hwmLocked = hwmFloor !== null && session.sessionPnL <= hwmFloor;

  // Relaxamento progressivo por ativo (0 = Sniper restritivo -> 1 = exploração segura dentro de pisos rígidos)
  const relax = clampVal(options?.droughtRelaxFactor ?? 0, 0, 1);

  // Thresholds calibrados empiricamente (v8.1 — Distribuição Empírica Real dos Sintéticos sem Overfitting):
  //  - Quantis reais observados (Relatório Mestre v3): volRatio P10=0.69 / P50=0.97; |Z| P90=1.87; signEntropy P10=0.934 / P50=0.993
  //  - Piso Vol-of-Vol >= 0.78x (bloqueia compressão morta no fundo ~18% sem matar 37% das barras saudáveis)
  //  - Banda FECHADA de Snapback |Z| ∈ [1.76, 2.42] e |OFI| ∈ [0.18, 0.42] (preserva teto anti-rompimento com 2–3x mais amostras OOS)
  //  - Impulso calibrado à entropia real (H <= 0.975, VR4 >= 1.14, |OFI| ∈ [0.44, 0.82], |Z| ∈ [0.84, 2.05])
  const baseOfiMin = (config.profile === 'aggressive' ? 0.4 : 0.44) - relax * 0.05;
  const impulseOfiMax = config.profile === 'aggressive' ? 0.86 : 0.82;
  const baseZTrendMin = (config.profile === 'aggressive' ? 0.78 : 0.84) - relax * 0.08;
  const baseZTrendMax = (config.profile === 'aggressive' ? 2.25 : 2.05) + relax * 0.12;
  const baseZRevertMin = (config.profile === 'aggressive' ? 1.68 : 1.76) - relax * 0.08;
  const zRevertMax = config.profile === 'aggressive' ? 2.55 : 2.42;
  const snapbackOfiMin = Number(
    clampVal((config.profile === 'aggressive' ? 0.14 : 0.18) - relax * 0.04, 0.12, 0.22).toFixed(3)
  );
  const snapbackOfiMax = config.profile === 'aggressive' ? 0.46 : 0.42;
  const impulseVolMin = Number(
    clampVal((config.profile === 'aggressive' ? 0.74 : 0.78) - relax * 0.04, 0.72, 0.86).toFixed(2)
  );
  const snapbackVolMin = Number(
    clampVal((config.profile === 'aggressive' ? 0.74 : 0.78) - relax * 0.04, 0.72, 0.86).toFixed(2)
  );
  const baseVolMin = snapshot.regime === 'MEAN_REVERTING' ? snapbackVolMin : impulseVolMin;
  const baseVolMax = (config.profile === 'aggressive' ? 1.75 : 1.6) + relax * 0.12;
  const baseVrTrendFloor = (config.profile === 'aggressive' ? 1.12 : 1.14) - relax * 0.025;
  const impulseEntropyMax = Number(
    clampVal((config.profile === 'aggressive' ? 0.985 : 0.975) + relax * 0.01, 0.94, 0.99).toFixed(3)
  );
  // v8.2 Cirúrgico: protege ρ1 <= -0.10 e VR4 <= 0.78 em modo balanced (não relaxa para passeio aleatório)
  const snapbackLag1Max = Number(
    (config.profile === 'aggressive' ? -0.06 : -0.10).toFixed(3)
  );
  const snapbackEntropyMax = config.profile === 'aggressive' ? 0.996 : 0.99;

  const ofiMinOffset = clampVal(adaptiveOffsets?.ofiMinOffset ?? 0, -0.08, 0.16);
  const zTrendMinOffset = clampVal(adaptiveOffsets?.zTrendMinOffset ?? 0, -0.1, 0.25);
  const zTrendMaxOffset = clampVal(adaptiveOffsets?.zTrendMaxOffset ?? 0, -0.45, 0.15);
  const zRevertMinOffset = clampVal(adaptiveOffsets?.zRevertMinOffset ?? 0, -0.1, 0.2);
  const volRatioMaxOffset = clampVal(adaptiveOffsets?.volRatioMaxOffset ?? 0, -0.35, 0.15);
  const vrEdgeMinOffset = clampVal(adaptiveOffsets?.vrEdgeMinOffset ?? 0, -0.02, 0.08);

  const ofiMin = Number(clampVal(baseOfiMin + ofiMinOffset, 0.3, 0.74).toFixed(3));
  const zTrendMin = Number(clampVal(baseZTrendMin + zTrendMinOffset, 0.65, 1.45).toFixed(3));
  const zTrendMax = Number(
    clampVal(baseZTrendMax + zTrendMaxOffset, Math.max(zTrendMin + 0.35, 1.55), 2.75).toFixed(3)
  );
  const zRevertMin = Number(clampVal(baseZRevertMin + zRevertMinOffset, 1.62, 2.18).toFixed(3));
  const volMin = baseVolMin;
  const volMax = Number(clampVal(baseVolMax + volRatioMaxOffset, 1.25, 1.88).toFixed(2));
  const vrTrendFloor = Number(clampVal(baseVrTrendFloor + vrEdgeMinOffset, 1.09, 1.3).toFixed(3));
  const vrRevertCeiling = Number(
    (
      config.profile === 'aggressive'
        ? clampVal(0.82 - vrEdgeMinOffset, 0.72, 0.84)
        : clampVal(0.78 - vrEdgeMinOffset, 0.68, 0.78)
    ).toFixed(3)
  );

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

  // Gate 2: Trava de Regime (Anti-Ruído e Anti-Choque) com seletividade VR4 + ρ1 rigorosa
  const revertLag1Ok = snapshot.lag1Autocorr <= snapbackLag1Max;
  const regimeMatchesVrEdge =
    (snapshot.regime === 'TREND_PERSISTENT' && snapshot.vr4 >= vrTrendFloor) ||
    (snapshot.regime === 'MEAN_REVERTING' && snapshot.vr4 <= vrRevertCeiling && revertLag1Ok);
  const regimeTradable =
    (snapshot.regime === 'TREND_PERSISTENT' || snapshot.regime === 'MEAN_REVERTING') &&
    regimeMatchesVrEdge;
  gates.push({
    id: 'regime',
    label: adaptiveActive ? 'Filtro de Regime (Adapt.)' : 'Filtro de Regime (VR4/ρ1)',
    passed: regimeTradable,
    detail: `${snapshot.regimeLabel} · VR4 ${snapshot.vr4.toFixed(2)} · ρ1 ${snapshot.lag1Autocorr.toFixed(2)}${
      snapshot.regime === 'TREND_PERSISTENT'
        ? ` (mín ${vrTrendFloor.toFixed(2)})`
        : snapshot.regime === 'MEAN_REVERTING'
          ? ` (máx ${vrRevertCeiling.toFixed(2)} / ρ1<=${snapbackLag1Max.toFixed(2)})`
          : ''
    }`,
  });

  // Gate 3: Banda saudável de Vol-of-Vol (bloqueia tanto choque > volMax quanto compressão < volMin)
  const volTooLow = snapshot.volRatio < volMin;
  const volTooHigh = snapshot.volRatio > volMax;
  const volOk = !volTooLow && !volTooHigh;
  gates.push({
    id: 'vol',
    label: 'Banda Vol-of-Vol',
    passed: volOk,
    detail: volTooLow
      ? `${snapshot.volRatio.toFixed(2)}x < piso ${volMin.toFixed(2)}x (comprimida)`
      : `${snapshot.volRatio.toFixed(2)}x (banda ${volMin.toFixed(2)}–${volMax.toFixed(2)}x)`,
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

  // Gate 4b: Filtro de Janela Horária UTC (exclusivo para Cripto & Forex/Commodities)
  const currentUtcSession = getUtcSessionFromEpoch(snapshot.lastEpoch);
  const appliesSessionFilter = Boolean(
    options?.sessionFilterEnabled &&
      options?.assetClass &&
      options.assetClass !== 'SYNTHETIC' &&
      (options.blockedUtcSessions?.length ?? 0) > 0
  );
  const sessionWindowOk =
    !appliesSessionFilter || !options!.blockedUtcSessions!.includes(currentUtcSession);

  if (appliesSessionFilter) {
    gates.push({
      id: 'session',
      label: 'Sessão UTC (Cripto/Forex)',
      passed: sessionWindowOk,
      detail: sessionWindowOk
        ? `${getUtcSessionLabel(currentUtcSession)} liberada`
        : `${getUtcSessionLabel(currentUtcSession)} bloqueada pelo estudo`,
    });
  }

  // Gate 4c: Proteção de Rollover Diário NY 17:00 ET (DST automático via Forex Lab)
  const appliesRolloverGuard = Boolean(
    options?.assetClass === 'FOREX_COMMODITY' &&
      options?.rolloverFilterEnabled !== false &&
      snapshot.lastEpoch > 0
  );
  const inRolloverWindow = appliesRolloverGuard && isWithinForexRolloverWindow(snapshot.lastEpoch);
  if (appliesRolloverGuard) {
    gates.push({
      id: 'rollover',
      label: 'Rollover NY (17h ET)',
      passed: !inRolloverWindow,
      detail: inRolloverWindow
        ? 'Janela de rollover NY (spread dilatado) — entrada vetada'
        : 'Fora da janela de rollover diário',
    });
  }

  // Cálculo do stake assimétrico (Anti-Martingale travado a ativos OOS_VALIDATED e vol saudável >= 0.90x)
  // + Ponderação por Qualidade OOS de Portfólio (limitada a <= 1.0x quando não validado no OOS)
  const oosValidatedForScaling = options?.isOosValidated ?? true;
  const volHealthyForScaling = snapshot.volRatio >= 0.85;
  let baseStreakMultiplier = 1.0;
  if (session.consecutiveLosses >= 2) {
    baseStreakMultiplier = 0.75;
  } else if (
    config.allowAntiMartingale &&
    session.consecutiveWins >= 1 &&
    oosValidatedForScaling &&
    volHealthyForScaling
  ) {
    if (session.consecutiveWins === 1) baseStreakMultiplier = 1.15;
    else if (session.consecutiveWins === 2) baseStreakMultiplier = 1.3;
    else baseStreakMultiplier = 1.45;
  }

  const rawPortfolioMultiplier =
    options?.portfolioStakeMultiplier !== undefined &&
    Number.isFinite(options.portfolioStakeMultiplier)
      ? clampVal(options.portfolioStakeMultiplier, 0.5, 1.25)
      : 1.0;
  const portfolioMultiplier =
    options?.isOosValidated === false
      ? Math.min(1.0, rawPortfolioMultiplier)
      : rawPortfolioMultiplier;
  const stakeMultiplier = Number((baseStreakMultiplier * portfolioMultiplier).toFixed(3));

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
    vetoCode = hwmLocked ? 'HWM_LOCKED' : 'RISK_LIMIT';
    vetoReason = hwmLocked
      ? `Trava High-Water-Mark acionada (P&L $${session.sessionPnL.toFixed(2)} <= piso $${hwmFloor?.toFixed(2)}).`
      : 'Limite de risco diário ou circuit breaker de perdas consecutivas atingido.';
  } else if (inRolloverWindow) {
    vetoCode = 'ROLLOVER_WINDOW';
    vetoReason = 'Janela de rollover diário NY 17:00 ET (spread alargado / liquidez reduzida) — entrada Forex/Ouro vetada.';
  } else if (!sessionWindowOk) {
    vetoCode = 'SESSION_WINDOW';
    vetoReason = `Janela ${getUtcSessionLabel(currentUtcSession)} bloqueada para este ativo (${options?.assetClass === 'CRYPTO' ? 'Cripto' : options?.assetClass === 'EQUITY_INDEX' ? 'BMV/Índice' : 'Forex/Commodities'}).`;
  } else if (volTooLow) {
    vetoCode = 'VOL_COMPRESSED';
    vetoReason = `Volatilidade comprimida (${snapshot.volRatio.toFixed(2)}x < piso ${volMin.toFixed(2)}x) — amplitude insuficiente para superar latência e ruído.`;
  } else if (volTooHigh) {
    vetoCode = 'VOL_SHOCK';
    vetoReason = `Choque de volatilidade (${snapshot.volRatio.toFixed(2)}x > ${volMax.toFixed(2)}x) bloqueia execução HFT.`;
  } else if (snapshot.regime === 'TREND_PERSISTENT' && !regimeMatchesVrEdge) {
    vetoCode = 'REGIME_EDGE';
    vetoReason = `Persistência marginal (VR4=${snapshot.vr4.toFixed(2)} < ${vrTrendFloor.toFixed(2)}) filtrada pela auto-regulação.`;
  } else if (snapshot.regime === 'MEAN_REVERTING' && !regimeMatchesVrEdge) {
    vetoCode = 'REGIME_EDGE';
    vetoReason = !revertLag1Ok
      ? `Anti-persistência fraca (ρ1=${snapshot.lag1Autocorr.toFixed(2)} > ${snapbackLag1Max.toFixed(2)}) — reversão insuficientemente elástica.`
      : `Reversão marginal (VR4=${snapshot.vr4.toFixed(2)} > teto ${vrRevertCeiling.toFixed(2)}) filtrada contra passeio aleatório.`;
  } else if (snapshot.regime === 'TREND_PERSISTENT') {
    strategy = 'IMPULSE_CONTINUATION';
    if (!impulseEnabled) {
      vetoCode = 'STRATEGY_DISABLED';
      vetoReason = 'Estratégia Continuação de Impulso desativada para este ativo.';
    } else {
      const absOfi = Math.abs(snapshot.ofiScore);
      const absZ = Math.abs(snapshot.zStretch);
      const aligned = Math.sign(snapshot.ofiScore) === Math.sign(snapshot.zStretch);
      const entropyOk = snapshot.signEntropy <= impulseEntropyMax;
      // Confirmação multi-escala (VR8): veta impulso quando o horizonte maior está fortemente anti-persistente
      const multiScaleOk = config.profile === 'aggressive' ? snapshot.vr8 >= 0.84 : snapshot.vr8 >= 0.92;
      const ofiInBand = absOfi >= ofiMin && absOfi <= impulseOfiMax;

      if (ofiInBand && absZ >= zTrendMin && absZ <= zTrendMax && aligned && entropyOk && multiScaleOk) {
        const candidateDir: 'CALL' | 'PUT' = snapshot.ofiScore > 0 ? 'CALL' : 'PUT';
        if ((candidateDir === 'CALL' && !callEnabled) || (candidateDir === 'PUT' && !putEnabled)) {
          vetoCode = 'DIRECTION_DISABLED';
          vetoReason = `Direção ${candidateDir} desativada para este ativo pelo estudo de assimetria.`;
        } else {
          direction = candidateDir;
          const vrExcess = Math.min(0.35, Math.max(0, snapshot.vr4 - 1.12));
          const vr8Bonus = snapshot.vr8 >= 1.1 ? Math.min(0.014, (snapshot.vr8 - 1.1) * 0.04) : -0.004;
          const entropyBonus = snapshot.signEntropy < 0.95 ? (0.95 - snapshot.signEntropy) * 0.05 : 0;
          // Curva em sino para |OFI|: zona ótima [0.48, 0.70]; penaliza exaustão extrema (> 0.74) em Volatility
          const ofiDistanceFromSweetSpot = Math.abs(absOfi - 0.58);
          const ofiBellBonus =
            absOfi <= 0.74
              ? Math.max(0, 0.016 - ofiDistanceFromSweetSpot * 0.07)
              : -Math.min(0.022, (absOfi - 0.74) * 0.085);
          // Bônus para volatilidade ativa equilibrada [0.92, 1.38] e neutro em [0.78, 0.92)
          const volQualityAdj =
            snapshot.volRatio >= 0.92 && snapshot.volRatio <= 1.38
              ? 0.009
              : snapshot.volRatio >= 0.78
                ? 0.003
                : -0.008;
          const ratePenalty = snapshot.tickRatePerSec > 0 && snapshot.tickRatePerSec < 0.08 ? -0.008 : 0;
          const rawBoost =
            0.032 + vrExcess * 0.06 + ofiBellBonus + vr8Bonus + entropyBonus + volQualityAdj + ratePenalty;
          structuralEdgeBoost = options?.conservativePrior
            ? clampVal(rawBoost * 0.6, 0.008, 0.05)
            : clampVal(rawBoost, 0.012, 0.072);
          rationale = `Impulso persistente validado (v8.1): VR4=${snapshot.vr4.toFixed(2)}, VR8=${snapshot.vr8.toFixed(2)}, OFI=${snapshot.ofiScore.toFixed(2)}, Z=${snapshot.zStretch.toFixed(2)}, H=${snapshot.signEntropy.toFixed(2)}.`;
        }
      } else if (!entropyOk) {
        vetoCode = 'HIGH_ENTROPY';
        vetoReason = `Entropia de sinais alta (${snapshot.signEntropy.toFixed(2)} > ${impulseEntropyMax.toFixed(2)}) — disputa ruidosa de ticks vetada.`;
      } else if (!multiScaleOk) {
        vetoCode = 'REGIME_EDGE';
        vetoReason = `Divergência multi-escala: VR4=${snapshot.vr4.toFixed(2)} vs VR8=${snapshot.vr8.toFixed(2)} (anti-persistência no horizonte maior).`;
      } else if (absZ > zTrendMax || absOfi > impulseOfiMax) {
        vetoCode = 'OVERSTRETCH';
        vetoReason =
          absOfi > impulseOfiMax
            ? `Fluxo extremo de exaustão (|OFI|=${absOfi.toFixed(2)} > ${impulseOfiMax}) — entrada tardia em pico vetada.`
            : `Impulso já esticado demais (|Z|=${absZ.toFixed(2)} > ${zTrendMax}) — entrada tardia vetada.`;
      } else {
        vetoCode = 'OFI_WEAK';
        vetoReason = `Tendência detectada, aguardando alinhamento OFI em [${ofiMin}, ${impulseOfiMax}] e |Z| em [${zTrendMin}, ${zTrendMax}].`;
      }
    }
  } else if (snapshot.regime === 'MEAN_REVERTING') {
    strategy = 'SNAPBACK_REVERSION';
    if (!snapbackEnabled) {
      vetoCode = 'STRATEGY_DISABLED';
      vetoReason = 'Estratégia Snapback Reversivo desativada para este ativo.';
    } else {
      const absZ = Math.abs(snapshot.zStretch);
      const absOfi = Math.abs(snapshot.ofiScore);
      const decelerating =
        (snapshot.zStretch > 0 && snapshot.ofiScore <= snapshot.ofiPrevScore + 0.06) ||
        (snapshot.zStretch < 0 && snapshot.ofiScore >= snapshot.ofiPrevScore - 0.06);
      // v8.2 Cirúrgico: Exaustão real |OFI| ∈ [snapbackOfiMin, snapbackOfiMax], banda FECHADA |Z| ∈ [zRevertMin, zRevertMax]
      // + bloqueio de alta entropia H >= 0.99 em balanced (e H >= 0.996 com VR4 > 0.55 em aggressive)
      const ofiTooWeak = absOfi < snapbackOfiMin;
      const ofiTooStrong = absOfi > snapbackOfiMax;
      const ofiFadingOk = !ofiTooWeak && !ofiTooStrong;
      const zInClosedBand = absZ >= zRevertMin && absZ <= zRevertMax;
      const snapbackHighEntropy =
        config.profile === 'aggressive'
          ? snapshot.signEntropy >= snapbackEntropyMax && snapshot.vr4 > 0.55
          : snapshot.signEntropy >= snapbackEntropyMax;
      // Confirmação multi-escala (VR8): evita apostar contra tendência estrutural forte
      const multiScaleOk = config.profile === 'aggressive' ? snapshot.vr8 <= 1.22 : snapshot.vr8 <= 1.12;

      if (zInClosedBand && decelerating && multiScaleOk && ofiFadingOk && !snapbackHighEntropy) {
        const candidateDir: 'CALL' | 'PUT' = snapshot.zStretch > 0 ? 'PUT' : 'CALL';
        if ((candidateDir === 'CALL' && !callEnabled) || (candidateDir === 'PUT' && !putEnabled)) {
          vetoCode = 'DIRECTION_DISABLED';
          vetoReason = `Direção ${candidateDir} desativada para este ativo pelo estudo de assimetria.`;
        } else {
          direction = candidateDir;
          const vrDeficit = Math.min(0.28, Math.max(0, 0.85 - snapshot.vr4));
          const vr8Bonus = snapshot.vr8 <= 0.9 ? Math.min(0.014, (0.9 - snapshot.vr8) * 0.04) : -0.004;
          const lag1Bonus = snapshot.lag1Autocorr <= -0.12 ? 0.008 : 0;
          const ofiExhaustionBonus =
            absOfi >= 0.22 && absOfi <= 0.36
              ? 0.016
              : absOfi >= 0.18 && absOfi <= 0.42
                ? 0.009
                : -0.01;
          const volQualityAdj =
            snapshot.volRatio >= 0.92 && snapshot.volRatio <= 1.45
              ? 0.012
              : snapshot.volRatio >= 0.78
                ? 0.005
                : -0.012;
          const zSweetSpotBonus = Number(
            Math.max(-0.004, 0.015 - Math.abs(absZ - 2.05) * 0.042).toFixed(4)
          );
          const ratePenalty = snapshot.tickRatePerSec > 0 && snapshot.tickRatePerSec < 0.08 ? -0.008 : 0;
          const rawBoost =
            0.02 +
            vrDeficit * 0.075 +
            zSweetSpotBonus +
            ofiExhaustionBonus +
            lag1Bonus +
            vr8Bonus +
            volQualityAdj +
            ratePenalty;
          structuralEdgeBoost = options?.conservativePrior
            ? clampVal(rawBoost * 0.65, 0.008, 0.056)
            : clampVal(rawBoost, 0.012, 0.082);
          rationale = `Snapback cirúrgico validado (v8.2): VR4=${snapshot.vr4.toFixed(2)}, ρ1=${snapshot.lag1Autocorr.toFixed(2)}, |Z|=${absZ.toFixed(2)}∈[${zRevertMin},${zRevertMax}], |OFI|=${absOfi.toFixed(2)}∈[${snapbackOfiMin},${snapbackOfiMax}], H=${snapshot.signEntropy.toFixed(3)}, Vol=${snapshot.volRatio.toFixed(2)}x.`;
        }
      } else if (snapbackHighEntropy) {
        vetoCode = 'HIGH_ENTROPY';
        vetoReason = `Entropia cirúrgica excedida no Snapback (H=${snapshot.signEntropy.toFixed(3)} ≥ ${snapbackEntropyMax.toFixed(2)}) — ruído 50/50 vetado.`;
      } else if (!multiScaleOk) {
        vetoCode = 'REGIME_EDGE';
        vetoReason = `Tendência estrutural no horizonte maior (VR8=${snapshot.vr8.toFixed(2)}) — Snapback contra-tendência vetado.`;
      } else if (absZ > zRevertMax) {
        vetoCode = 'OVERSTRETCH';
        vetoReason = `Esticamento extremo de ruptura (|Z|=${absZ.toFixed(2)} > teto ${zRevertMax.toFixed(2)}σ) — armadilha contra-tendência vetada.`;
      } else if (ofiTooStrong) {
        vetoCode = 'OVERSTRETCH';
        vetoReason = `Fluxo direcional ativo contra o snapback (|OFI|=${absOfi.toFixed(2)} > teto ${snapbackOfiMax.toFixed(2)}) — risco de falsa exaustão vetado.`;
      } else if (ofiTooWeak) {
        vetoCode = 'OFI_WEAK';
        vetoReason = `Fluxo prévio raso demais (|OFI|=${absOfi.toFixed(2)} < piso ${snapbackOfiMin.toFixed(2)}) — sem exaustão direcional real para reversão.`;
      } else {
        vetoCode = 'NO_EXHAUSTION';
        vetoReason = `Regime reversivo ativo, aguardando banda elástica |Z| em [${zRevertMin}, ${zRevertMax}] com desaceleração real de fluxo.`;
      }
    }
  } else {
    vetoCode = 'REGIME_NOISE';
    vetoReason = snapshot.regimeReason;
  }

  // Payout real específico da direção escolhida (fundamental em ativos assimétricos como Crash/Boom)
  const effectivePayoutPct =
    direction === 'CALL'
      ? callPayoutPct
      : direction === 'PUT'
        ? putPayoutPct
        : basePayoutPct;
  const effectivePayoutRate = Math.max(
    0.05,
    (effectivePayoutPct - effectiveLatencyDragPct) / 100
  );
  const breakevenWinProb = 1 / (1 + effectivePayoutRate);

  // Encolhimento Bayesiano Não-Tautológico com proteção de assimetria extrema:
  // Em contratos simétricos (<= 105%), âncora neutra em 0.50 + qualidade estrutural.
  // Em contratos assimétricos de spike (> 105%, ex.: Crash/Boom pagando 200%-500%), âncora na probabilidade
  // implícita de mercado (~0.96 / (1 + payout)) — elimina EV falso de +200% no Scanner e Backtest.
  const maxSymmetricPayoutPct = 115;
  const grossPayoutRate = effectivePayoutPct / 100;
  const neutralAnchorProb =
    effectivePayoutPct > 105
      ? clampVal(0.96 / (1 + grossPayoutRate), 0.05, 0.49)
      : 0.5;
  const priorWeight = 20;
  const stratBucket =
    strategy !== 'NONE' ? session.strategyStats[strategy] : { wins: 0, total: 0, pnl: 0 };
  const empiricalPrior =
    strategy !== 'NONE' ? options?.empiricalPriorByStrategy?.[strategy] : undefined;
  const structuralPrior = clampVal(
    neutralAnchorProb + structuralEdgeBoost,
    Math.max(0.04, neutralAnchorProb - 0.02),
    Math.min(0.585, neutralAnchorProb + 0.085)
  );
  const priorMean =
    effectivePayoutPct <= 105 && empiricalPrior !== undefined && Number.isFinite(empiricalPrior)
      ? clampVal(empiricalPrior * 0.85 + structuralPrior * 0.15, 0.38, 0.65)
      : structuralPrior;
  const estimatedWinProb =
    direction === 'HOLD'
      ? breakevenWinProb
      : (priorMean * priorWeight + stratBucket.wins) / (priorWeight + stratBucket.total);

  const netExpectedValuePerDollar = Number(
    (estimatedWinProb * effectivePayoutRate - (1 - estimatedWinProb)).toFixed(4)
  );

  // Gate 5: Banda de Payout Direcional Simétrico [65%, 115%] + Piso de EV Líquido (1.8% Sniper -> 0.6% após seca prolongada)
  const payoutTooLow = direction !== 'HOLD' && effectivePayoutPct < minDirectionalPayoutPct;
  const payoutTooAsymmetric = direction !== 'HOLD' && effectivePayoutPct > maxSymmetricPayoutPct;
  const payoutAdequate = !payoutTooLow && !payoutTooAsymmetric;
  const baseMinNetEv = config.profile === 'aggressive' ? 0.008 : 0.014;
  const floorMinNetEv = config.profile === 'aggressive' ? 0.003 : 0.005;
  const minNetEv = Number(
    Math.max(floorMinNetEv, baseMinNetEv - relax * (baseMinNetEv - floorMinNetEv)).toFixed(4)
  );
  const hasEmpiricalDrag =
    options?.latencyDragPctOverride !== undefined &&
    Math.abs(effectiveLatencyDragPct - config.latencyDragPct) >= 0.15;
  const evPositive =
    direction !== 'HOLD' && payoutAdequate && netExpectedValuePerDollar >= minNetEv;
  gates.push({
    id: 'ev',
    label: !payoutAdequate
      ? 'Payout Direcional Real'
      : hasEmpiricalDrag
        ? 'EV Líquido (Drag Empírico)'
        : empiricalPrior !== undefined
          ? 'EV Líquido (Prior Empírico)'
          : `Expectativa Líquida (EV >= ${(minNetEv * 100).toFixed(1)}%)`,
    passed: evPositive,
    detail:
      direction === 'HOLD'
        ? `Aguardando gatilho · Payout ${effectivePayoutPct.toFixed(1)}% · Drag ${effectiveLatencyDragPct.toFixed(1)}%`
        : payoutTooLow
          ? `Payout ${direction} ${effectivePayoutPct.toFixed(1)}% < mínimo ${minDirectionalPayoutPct}% (BE ${(breakevenWinProb * 100).toFixed(1)}%)`
          : payoutTooAsymmetric
            ? `Payout ${direction} ${effectivePayoutPct.toFixed(1)}% > teto simétrico ${maxSymmetricPayoutPct}% (spike assimétrico bloqueado)`
            : `EV ${(netExpectedValuePerDollar * 100).toFixed(2)}% (mín ${(minNetEv * 100).toFixed(1)}% · p̂ ${(estimatedWinProb * 100).toFixed(1)}% vs BE ${(breakevenWinProb * 100).toFixed(1)}% · Payout ${effectivePayoutPct.toFixed(1)}% · Drag ${effectiveLatencyDragPct.toFixed(1)}%)`,
  });

  if (direction !== 'HOLD' && payoutTooLow) {
    vetoCode = 'LOW_PAYOUT';
    vetoReason = `Payout real insuficiente em ${direction} (${effectivePayoutPct.toFixed(1)}% < mínimo ${minDirectionalPayoutPct}% · BE ${(breakevenWinProb * 100).toFixed(1)}%) — assimetria desfavorável bloqueada.`;
    direction = 'HOLD';
  } else if (direction !== 'HOLD' && payoutTooAsymmetric) {
    vetoCode = 'LOW_PAYOUT';
    vetoReason = `Payout assimétrico extremo em ${direction} (${effectivePayoutPct.toFixed(1)}% > teto simétrico ${maxSymmetricPayoutPct}%) — contrato de spike incompatível com HFT simétrico.`;
    direction = 'HOLD';
  } else if (direction !== 'HOLD' && !evPositive) {
    vetoCode = 'LOW_EV';
    vetoReason = `EV líquido abaixo do piso de segurança (${(netExpectedValuePerDollar * 100).toFixed(2)}% < ${(minNetEv * 100).toFixed(1)}%, p̂ ${(estimatedWinProb * 100).toFixed(1)}% vs BE ${(breakevenWinProb * 100).toFixed(1)}%) com payout ${effectivePayoutPct.toFixed(1)}% e drag ${effectiveLatencyDragPct.toFixed(1)}%.`;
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
    droughtRelaxFactor: relax,
  };
}

/**
 * Motor interno compartilhado de replay determinístico (suporta ticks reais ou fechamentos de velas 1m).
 */
export function runApexSeriesBacktest(
  symbol: string,
  rawSeries: TickData[],
  config: ApexHftConfig,
  initialBankroll = 500,
  adaptiveOffsets?: Partial<ApexAdaptiveOffsets>,
  signalOptions?: ApexSignalOptions & {
    granularity?: 'ticks' | '1m';
    horizonSeconds?: number;
    entryDelayTicks?: number;
    precomputedSnapshots?: MicrostructureSnapshot[];
  }
): ApexBacktestResult {
  const granularity = signalOptions?.granularity ?? '1m';
  const horizonSeconds =
    signalOptions?.horizonSeconds &&
    Number.isFinite(signalOptions.horizonSeconds) &&
    signalOptions.horizonSeconds > 0
      ? Math.round(signalOptions.horizonSeconds)
      : null;
  // Simulação realista de +1 tick de latência de preenchimento em séries de ticks reais (Deriv entra no próximo tick)
  const entryDelayTicks =
    signalOptions?.entryDelayTicks !== undefined
      ? Math.max(0, Math.min(3, Math.round(signalOptions.entryDelayTicks)))
      : granularity === 'ticks'
        ? 1
        : 0;
  const basePayoutPct =
    signalOptions?.payoutPctOverride !== undefined &&
    Number.isFinite(signalOptions.payoutPctOverride) &&
    signalOptions.payoutPctOverride >= 3 &&
    signalOptions.payoutPctOverride <= 2000
      ? signalOptions.payoutPctOverride
      : config.payoutPct;
  const callPayoutPct =
    signalOptions?.callPayoutPctOverride !== undefined &&
    Number.isFinite(signalOptions.callPayoutPctOverride) &&
    signalOptions.callPayoutPctOverride >= 3 &&
    signalOptions.callPayoutPctOverride <= 2000
      ? signalOptions.callPayoutPctOverride
      : basePayoutPct;
  const putPayoutPct =
    signalOptions?.putPayoutPctOverride !== undefined &&
    Number.isFinite(signalOptions.putPayoutPctOverride) &&
    signalOptions.putPayoutPctOverride >= 3 &&
    signalOptions.putPayoutPctOverride <= 2000
      ? signalOptions.putPayoutPctOverride
      : basePayoutPct;
  const effectiveLatencyDragPct =
    signalOptions?.latencyDragPctOverride !== undefined &&
    Number.isFinite(signalOptions.latencyDragPctOverride) &&
    signalOptions.latencyDragPctOverride >= 0
      ? clampVal(signalOptions.latencyDragPctOverride, 0.25, 16)
      : config.latencyDragPct;
  const basePayoutRate = Math.max(
    0.05,
    (basePayoutPct - effectiveLatencyDragPct) / 100
  );
  const callPayoutRate = Math.max(
    0.05,
    (callPayoutPct - effectiveLatencyDragPct) / 100
  );
  const putPayoutRate = Math.max(
    0.05,
    (putPayoutPct - effectiveLatencyDragPct) / 100
  );
  const breakevenWinRate = 1 / (1 + basePayoutRate);

  const series: TickData[] = rawSeries.filter(
    (pt) => Number.isFinite(pt.price) && pt.price > 0 && Number.isFinite(pt.epoch)
  );

  const horizon = Math.max(1, Math.min(15, Math.round(config.durationTicks)));
  const durationPair = horizonSeconds ? formatSecondsAsDurationPair(horizonSeconds) : null;
  const fingerprintDurationValue = durationPair ? durationPair.duration : horizon;
  const fingerprintDurationUnit: ApexDurationUnit = durationPair ? durationPair.durationUnit : 't';
  const lookback = horizonSeconds && granularity === 'ticks' ? Math.min(360, Math.max(80, Math.round(horizonSeconds * 6))) : 80;
  const minStartIdx = Math.min(80, Math.max(30, series.length - 20));
  const resetStride = granularity === 'ticks' ? 600 : 240;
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
  let totalEvaluatedBars = 0;
  const vetoFunnel: Partial<Record<ApexVetoCode, number>> = {};
  const precomputed = signalOptions?.precomputedSnapshots;

  const lastStartIdx = horizonSeconds
    ? series.length - 2 - entryDelayTicks
    : series.length - horizon - 1 - entryDelayTicks;
  for (let i = minStartIdx; i <= lastStartIdx; i++) {
    if ((i - minStartIdx) % resetStride === 0 && i > minStartIdx) {
      session.sessionPnL = 0;
      session.peakPnL = 0;
      session.consecutiveLosses = 0;
      session.consecutiveWins = 0;
    }

    let snap: MicrostructureSnapshot;
    if (precomputed && precomputed[i]) {
      snap = precomputed[i];
    } else {
      const sliceStart = Math.max(0, i - lookback);
      const rawWindowSlice = series.slice(sliceStart, i + 1);
      const analysisSeries =
        horizonSeconds && granularity === 'ticks'
          ? resampleSeriesForHorizon(rawWindowSlice, horizonSeconds)
          : rawWindowSlice;
      snap = analyzeMicrostructure(analysisSeries, 120);
    }
    const assetClass = signalOptions?.assetClass ?? classifyApexAssetClass(symbol);
    const decision = evaluateApexSignal(
      snap,
      config,
      session,
      bankroll,
      adaptiveOffsets,
      { ...signalOptions, assetClass }
    );
    totalEvaluatedBars += 1;

    if (decision.direction === 'HOLD' || decision.strategy === 'NONE') {
      if (decision.vetoCode && decision.vetoCode !== 'NONE') {
        vetoFunnel[decision.vetoCode] = (vetoFunnel[decision.vetoCode] ?? 0) + 1;
      }
      continue;
    }

    const fillIdx = Math.min(series.length - 1, i + entryDelayTicks);
    let exitIdx = fillIdx + horizon;
    if (horizonSeconds !== null) {
      const targetEpoch = series[fillIdx].epoch + horizonSeconds;
      let j = fillIdx + 1;
      while (j < series.length && series[j].epoch < targetEpoch) {
        j += 1;
      }
      if (j >= series.length) break;
      exitIdx = j;
    }
    if (exitIdx >= series.length) break;

    const entryPrice = series[fillIdx].price;
    const exitPrice = series[exitIdx].price;
    const pathPrices: number[] = [];
    for (let stepIdx = fillIdx + 1; stepIdx <= exitIdx; stepIdx++) {
      pathPrices.push(series[stepIdx].price);
    }
    const { mfeBps, maeBps } = computePathExcursionsBps(
      entryPrice,
      decision.direction,
      pathPrices
    );

    const won =
      decision.direction === 'CALL' ? exitPrice > entryPrice : exitPrice < entryPrice;
    const draw = exitPrice === entryPrice;
    const tradePayoutRate = decision.direction === 'CALL' ? callPayoutRate : putPayoutRate;
    const pnl = draw
      ? 0
      : won
        ? Number((decision.recommendedStake * tradePayoutRate).toFixed(2))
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
      epoch: series[fillIdx].epoch,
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
        fingerprintDurationValue,
        symbol,
        fingerprintDurationUnit
      ),
    });

    equityCurve.push({
      tradeIndex: trades.length,
      equity: runningEquity,
      drawdown: dd,
    });

    i = exitIdx;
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
    granularity,
    barsAnalyzed: series.length,
    totalEvaluatedBars,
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
    vetoFunnel,
    equityCurve,
    recentTrades: trades.slice(-40).reverse(),
  };
}

function computeQuantileTriple(values: number[], digits = 3): ApexQuantileTriple {
  if (values.length === 0) return { p10: 0, p50: 0, p90: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q: number) => {
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
    return Number(sorted[idx].toFixed(digits));
  };
  return { p10: pick(0.1), p50: pick(0.5), p90: pick(0.9) };
}

/**
 * Pré-computa snapshots de microestrutura para acelerar Walk-Forward de 15k–20k ticks em 10x+.
 */
export function precomputeSeriesSnapshots(
  rawSeries: TickData[],
  options?: { granularity?: 'ticks' | '1m'; horizonSeconds?: number }
): MicrostructureSnapshot[] {
  const series: TickData[] = rawSeries.filter(
    (pt) => Number.isFinite(pt.price) && pt.price > 0 && Number.isFinite(pt.epoch)
  );
  const granularity = options?.granularity ?? 'ticks';
  const horizonSeconds =
    typeof options?.horizonSeconds === 'number' &&
    Number.isFinite(options.horizonSeconds) &&
    options.horizonSeconds >= 15
      ? Math.round(options.horizonSeconds)
      : null;
  const lookback =
    horizonSeconds && granularity === 'ticks'
      ? Math.min(360, Math.max(80, Math.round(horizonSeconds * 6)))
      : 80;
  const minStartIdx = Math.min(80, Math.max(30, series.length - 20));
  const out: MicrostructureSnapshot[] = new Array(series.length);

  for (let i = minStartIdx; i < series.length; i++) {
    const sliceStart = Math.max(0, i - lookback);
    const rawWindowSlice = series.slice(sliceStart, i + 1);
    const analysisSeries =
      horizonSeconds && granularity === 'ticks'
        ? resampleSeriesForHorizon(rawWindowSlice, horizonSeconds)
        : rawWindowSlice;
    out[i] = analyzeMicrostructure(analysisSeries, 120);
  }
  return out;
}

/**
 * Calcula a assinatura estatística (P10 / P50 / P90 + % de regimes) de um ativo sobre o histórico estudado.
 */
export function computeMicrostructureDistribution(
  rawSeries: TickData[],
  precomputedSnapshots?: MicrostructureSnapshot[]
): ApexMicrostructureDistribution {
  const series = rawSeries.filter(
    (pt) => Number.isFinite(pt.price) && pt.price > 0 && Number.isFinite(pt.epoch)
  );
  if (series.length < 40) {
    const z: ApexQuantileTriple = { p10: 0, p50: 0, p90: 0 };
    return {
      sampleBars: 0,
      vr4: { p10: 1, p50: 1, p90: 1 },
      lag1Autocorr: z,
      absZ: z,
      absOfi: z,
      volRatio: { p10: 1, p50: 1, p90: 1 },
      signEntropy: { p10: 1, p50: 1, p90: 1 },
      regimeSharePct: { MEAN_REVERTING: 0, TREND_PERSISTENT: 0, PURE_NOISE: 100, VOL_SHOCK: 0 },
    };
  }

  const vr4s: number[] = [];
  const lag1s: number[] = [];
  const absZs: number[] = [];
  const absOfis: number[] = [];
  const vols: number[] = [];
  const entropies: number[] = [];
  let revCount = 0;
  let trendCount = 0;
  let noiseCount = 0;
  let shockCount = 0;

  // Amostragem uniforme (máx ~1.500 pontos para manter custo O(1) mesmo em 25k ticks)
  const startIdx = Math.min(80, Math.max(30, series.length - 20));
  const usable = Math.max(1, series.length - startIdx);
  const stride = Math.max(1, Math.floor(usable / 1500));

  for (let i = startIdx; i < series.length; i += stride) {
    const snap =
      precomputedSnapshots && precomputedSnapshots[i]
        ? precomputedSnapshots[i]
        : analyzeMicrostructure(series.slice(Math.max(0, i - 80), i + 1), 120);
    if (!snap || snap.sampleSize < 25) continue;
    vr4s.push(snap.vr4);
    lag1s.push(snap.lag1Autocorr);
    absZs.push(Math.abs(snap.zStretch));
    absOfis.push(Math.abs(snap.ofiScore));
    vols.push(snap.volRatio);
    entropies.push(snap.signEntropy);
    if (snap.regime === 'MEAN_REVERTING') revCount += 1;
    else if (snap.regime === 'TREND_PERSISTENT') trendCount += 1;
    else if (snap.regime === 'VOL_SHOCK') shockCount += 1;
    else noiseCount += 1;
  }

  const n = Math.max(1, vr4s.length);
  return {
    sampleBars: vr4s.length,
    vr4: computeQuantileTriple(vr4s, 3),
    lag1Autocorr: computeQuantileTriple(lag1s, 3),
    absZ: computeQuantileTriple(absZs, 2),
    absOfi: computeQuantileTriple(absOfis, 3),
    volRatio: computeQuantileTriple(vols, 2),
    signEntropy: computeQuantileTriple(entropies, 3),
    regimeSharePct: {
      MEAN_REVERTING: Number(((revCount / n) * 100).toFixed(1)),
      TREND_PERSISTENT: Number(((trendCount / n) * 100).toFixed(1)),
      PURE_NOISE: Number(((noiseCount / n) * 100).toFixed(1)),
      VOL_SHOCK: Number(((shockCount / n) * 100).toFixed(1)),
    },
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
  signalOptions?: ApexSignalOptions & { horizonSeconds?: number }
): ApexBacktestResult {
  const series: TickData[] = candles
    .filter((c) => Number.isFinite(c.close) && c.close > 0)
    .map((c) => ({ epoch: c.epoch, price: c.close }));
  return runApexSeriesBacktest(
    symbol,
    series,
    config,
    initialBankroll,
    adaptiveOffsets,
    { ...signalOptions, granularity: '1m' }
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
  signalOptions?: ApexSignalOptions & { horizonSeconds?: number }
): ApexBacktestResult {
  return runApexSeriesBacktest(
    symbol,
    ticks,
    config,
    initialBankroll,
    adaptiveOffsets,
    { ...signalOptions, granularity: 'ticks' }
  );
}

/**
 * Regras oficiais de contrato retornadas por `contracts_for` da Deriv para Rise/Fall (CALL/PUT).
 * Suporta pré-validação multi-escala (Ticks `t`, Segundos `s` e Minutos `m`) antes de qualquer ordem.
 */
export interface ApexSymbolContractRules {
  symbol: string;
  supportsRiseFallTicks: boolean;
  supportsRiseFallSeconds: boolean;
  supportsMultiplier?: boolean;
  multiplierRange?: number[];
  availableCategories?: string[];
  minTicks: number | null;
  maxTicks: number | null;
  minSeconds: number | null;
  maxSeconds: number | null;
  rejectedTickDurations: number[];
  rejectedSecondDurations?: number[];
  summary: string;
  fetchedAt: string;
}

export interface ApexResolvedOrderDuration {
  eligible: boolean;
  duration: number;
  durationUnit: ApexDurationUnit;
  durationSecondsEstimate: number;
  adjusted: boolean;
  reason: string | null;
}

export function formatApexDuration(value: number, unit: ApexDurationUnit = 't'): string {
  const safeVal = Math.max(1, Math.round(value || 1));
  return `${safeVal}${unit}`;
}

export function formatSecondsAsDurationPair(
  totalSeconds: number
): { duration: number; durationUnit: 's' | 'm'; durationSecondsEstimate: number } {
  const safeSec = Math.max(15, Math.round(totalSeconds));
  if (safeSec >= 60 && safeSec % 60 === 0) {
    return {
      duration: Math.round(safeSec / 60),
      durationUnit: 'm',
      durationSecondsEstimate: safeSec,
    };
  }
  return {
    duration: safeSec,
    durationUnit: 's',
    durationSecondsEstimate: safeSec,
  };
}

/**
 * Retroalimentação empírica de latência WS e slippage real (bps adverso > 0) no Gate 5 (EV).
 * - Quando já existem >= 2 fills Demo no ativo, aplica encolhimento progressivo até 5 fills.
 * - No cold-start (< 2 fills), se houver RTT global real da conexão WebSocket (> 300ms),
 *   aplica amortecedor conservador (60% do peso de latência) desde o 1º trade.
 * - Pondera o impacto da latência inversamente pela duração do contrato (5s sofre muito mais que 10s/30s).
 */
export function computeEmpiricalLatencyDragPct(
  baseLatencyDragPct: number,
  avgLatencyMs: number | null | undefined,
  avgSlippageBps: number | null | undefined,
  demoSampleCount: number,
  enabled = true,
  globalRttMs?: number | null,
  durationSecondsEstimate?: number | null
): {
  effectiveLatencyDragPct: number;
  extraDragPct: number;
  empiricalActive: boolean;
} {
  const rawBase = clampVal(Number.isFinite(baseLatencyDragPct) ? baseLatencyDragPct : 2.5, 0.25, 12.0);
  const durSec =
    typeof durationSecondsEstimate === 'number' &&
    Number.isFinite(durationSecondsEstimate) &&
    durationSecondsEstimate > 0
      ? durationSecondsEstimate
      : null;
  // v8.2: contratos >= 15m (900s) diluem drasticamente o impacto de ~300ms de latência WS
  const safeBase =
    durSec !== null && durSec >= 900
      ? Math.min(rawBase, 0.65)
      : durSec !== null && durSec >= 300
        ? Math.min(rawBase, 1.1)
        : rawBase;
  const horizonFactor =
    durSec !== null
      ? durSec >= 900
        ? 0.12
        : durSec >= 300
          ? 0.22
          : clampVal(5 / Math.max(3, durSec), 0.35, 1.25)
      : 1.0;

  if (!enabled) {
    return {
      effectiveLatencyDragPct: Number(safeBase.toFixed(2)),
      extraDragPct: 0,
      empiricalActive: false,
    };
  }

  if (demoSampleCount < 2) {
    const rttMs = typeof globalRttMs === 'number' && Number.isFinite(globalRttMs) ? globalRttMs : 0;
    if (rttMs > 300) {
      const coldLatencyPenalty = Math.min(3.5, ((rttMs - 250) / 100) * 0.4) * horizonFactor * 0.6;
      const effectiveCold = clampVal(safeBase + coldLatencyPenalty, 0.3, 14.0);
      return {
        effectiveLatencyDragPct: Number(effectiveCold.toFixed(2)),
        extraDragPct: Number((effectiveCold - safeBase).toFixed(2)),
        empiricalActive: true,
      };
    }
    return {
      effectiveLatencyDragPct: Number(safeBase.toFixed(2)),
      extraDragPct: 0,
      empiricalActive: false,
    };
  }

  const latMs = typeof avgLatencyMs === 'number' && Number.isFinite(avgLatencyMs) ? avgLatencyMs : 0;
  const slipBps = typeof avgSlippageBps === 'number' && Number.isFinite(avgSlippageBps) ? avgSlippageBps : 0;

  // Cada 100ms acima de 250ms soma +0.40% de drag ponderado pela duração do contrato (máx +4.5%)
  const latencyPenalty =
    latMs > 250 ? Math.min(4.5, ((latMs - 250) / 100) * 0.4 * horizonFactor) : 0;
  // Slippage também é diluído em horizontes longos (15m+ têm amplitude muito maior que 5t)
  const slipScale = durSec !== null && durSec >= 900 ? 0.35 : durSec !== null && durSec >= 300 ? 0.55 : 1.0;
  const slippagePenalty =
    slipBps > 0 ? Math.min(6.0, slipBps * 0.65 * slipScale) : Math.max(-0.5, slipBps * 0.2);

  const sampleWeight = Math.min(1, demoSampleCount / 5);
  const rawExtra = (latencyPenalty + slippagePenalty) * sampleWeight;
  const effective = clampVal(safeBase + rawExtra, 0.3, 14.0);

  return {
    effectiveLatencyDragPct: Number(effective.toFixed(2)),
    extraDragPct: Number((effective - safeBase).toFixed(2)),
    empiricalActive: true,
  };
}

function parseDerivDurationString(
  raw: unknown
): { value: number; unit: 't' | 's' | 'm' | 'h' | 'd' } | null {
  if (typeof raw !== 'string') return null;
  const m = raw.trim().match(/^(\d+)([tsmhd])$/i);
  if (!m) return null;
  const value = Number.parseInt(m[1], 10);
  const unit = m[2].toLowerCase() as 't' | 's' | 'm' | 'h' | 'd';
  if (!Number.isFinite(value) || value <= 0) return null;
  return { value, unit };
}

function durationToSeconds(parsed: { value: number; unit: 't' | 's' | 'm' | 'h' | 'd' }): number | null {
  switch (parsed.unit) {
    case 's':
      return parsed.value;
    case 'm':
      return parsed.value * 60;
    case 'h':
      return parsed.value * 3600;
    case 'd':
      return parsed.value * 86400;
    default:
      return null;
  }
}

/**
 * Interpreta a resposta de `contracts_for` da Deriv e extrai regras exatas de Rise/Fall (CALL & PUT).
 * Ignora contratos Higher/Lower com barreira fixa (`euro_non_atm`) para não confundir com Rise/Fall.
 */
export function parseDerivSymbolContractRules(
  symbol: string,
  contractsForResponse: unknown
): ApexSymbolContractRules {
  const fetchedAt = new Date().toISOString();
  const rawObj = contractsForResponse as
    | {
        error?: { code?: string; message?: string };
        contracts_for?: { available?: Array<Record<string, unknown>> };
      }
    | null
    | undefined;

  if (!rawObj || rawObj.error || !Array.isArray(rawObj.contracts_for?.available)) {
    const errText = rawObj?.error?.message || 'Sem oferta Rise/Fall retornada pela Deriv';
    return {
      symbol,
      supportsRiseFallTicks: false,
      supportsRiseFallSeconds: false,
      minTicks: null,
      maxTicks: null,
      minSeconds: null,
      maxSeconds: null,
      rejectedTickDurations: [],
      rejectedSecondDurations: [],
      summary: errText,
      fetchedAt,
    };
  }

  const available = rawObj.contracts_for.available;
  const categoriesSet = new Set<string>();
  const multiplierRangeSet = new Set<number>();
  let hasMultUp = false;
  let hasMultDown = false;

  for (const c of available) {
    const cat = String(c?.contract_category || '').toLowerCase();
    if (cat) categoriesSet.add(cat);
    const cType = String(c?.contract_type || '').toUpperCase();
    if (cType === 'MULTUP') hasMultUp = true;
    if (cType === 'MULTDOWN') hasMultDown = true;
    if (Array.isArray(c?.multiplier_range)) {
      for (const mv of c.multiplier_range) {
        const n = Number(mv);
        if (Number.isFinite(n) && n > 0) multiplierRangeSet.add(n);
      }
    }
  }
  const supportsMultiplier = hasMultUp && hasMultDown;
  const multiplierRange = Array.from(multiplierRangeSet).sort((a, b) => a - b);
  const availableCategories = Array.from(categoriesSet).sort();

  const riseFall = available.filter((c) => {
    const cType = String(c?.contract_type || '').toUpperCase();
    if (cType !== 'CALL' && cType !== 'PUT') return false;
    const category = String(c?.contract_category || '').toLowerCase();
    const barrierCat = String(c?.barrier_category || '').toLowerCase();
    const startType = String(c?.start_type || '').toLowerCase();
    if (startType === 'forward') return false;
    if (barrierCat === 'euro_non_atm') return false;
    if (category && category !== 'callput') return false;
    return true;
  });

  let callMinT: number | null = null;
  let callMaxT: number | null = null;
  let putMinT: number | null = null;
  let putMaxT: number | null = null;

  let callMinS: number | null = null;
  let callMaxS: number | null = null;
  let putMinS: number | null = null;
  let putMaxS: number | null = null;

  for (const c of riseFall) {
    const cType = String(c?.contract_type || '').toUpperCase();
    const minP = parseDerivDurationString(c?.min_contract_duration);
    const maxP = parseDerivDurationString(c?.max_contract_duration);
    if (!minP || !maxP) continue;

    if (minP.unit === 't') {
      const localMinT = minP.value;
      const localMaxT = maxP.unit === 't' ? maxP.value : 10;
      if (cType === 'CALL') {
        callMinT = callMinT === null ? localMinT : Math.min(callMinT, localMinT);
        callMaxT = callMaxT === null ? localMaxT : Math.max(callMaxT, localMaxT);
      } else if (cType === 'PUT') {
        putMinT = putMinT === null ? localMinT : Math.min(putMinT, localMinT);
        putMaxT = putMaxT === null ? localMaxT : Math.max(putMaxT, localMaxT);
      }
    }

    const minSec = durationToSeconds(minP);
    const maxSec = durationToSeconds(maxP);
    if (minSec !== null && maxSec !== null && maxSec >= minSec) {
      if (cType === 'CALL') {
        callMinS = callMinS === null ? minSec : Math.min(callMinS, minSec);
        callMaxS = callMaxS === null ? maxSec : Math.max(callMaxS, maxSec);
      } else if (cType === 'PUT') {
        putMinS = putMinS === null ? minSec : Math.min(putMinS, minSec);
        putMaxS = putMaxS === null ? maxSec : Math.max(putMaxS, maxSec);
      }
    }
  }

  const hasBothTicks =
    callMinT !== null && callMaxT !== null && putMinT !== null && putMaxT !== null;
  const minTicks = hasBothTicks ? Math.max(callMinT!, putMinT!) : null;
  const maxTicks = hasBothTicks ? Math.min(callMaxT!, putMaxT!) : null;
  const supportsRiseFallTicks =
    minTicks !== null && maxTicks !== null && minTicks <= maxTicks;

  const hasBothSeconds =
    callMinS !== null && callMaxS !== null && putMinS !== null && putMaxS !== null;
  const minSeconds = hasBothSeconds ? Math.max(callMinS!, putMinS!) : null;
  const maxSeconds = hasBothSeconds ? Math.min(callMaxS!, putMaxS!) : null;
  const supportsRiseFallSeconds =
    minSeconds !== null && maxSeconds !== null && minSeconds <= maxSeconds;

  let summary = 'Sem Rise/Fall (CALL/PUT)';
  if (supportsRiseFallTicks) {
    summary = `${minTicks}–${maxTicks}t`;
  } else if (supportsRiseFallSeconds && minSeconds !== null) {
    const pair = formatSecondsAsDurationPair(minSeconds);
    summary = `Escala tempo (mín. ${formatApexDuration(pair.duration, pair.durationUnit)})`;
  } else if (supportsMultiplier) {
    summary =
      multiplierRange.length > 0
        ? `Apenas Multipliers (${multiplierRange[0]}x–${multiplierRange[multiplierRange.length - 1]}x)`
        : 'Apenas Multipliers (sem Rise/Fall)';
  }

  return {
    symbol,
    supportsRiseFallTicks,
    supportsRiseFallSeconds,
    supportsMultiplier,
    multiplierRange: multiplierRange.length > 0 ? multiplierRange : undefined,
    availableCategories,
    minTicks: supportsRiseFallTicks ? minTicks : null,
    maxTicks: supportsRiseFallTicks ? maxTicks : null,
    minSeconds: supportsRiseFallSeconds ? minSeconds : null,
    maxSeconds: supportsRiseFallSeconds ? maxSeconds : null,
    rejectedTickDurations: [],
    rejectedSecondDurations: [],
    summary,
    fetchedAt,
  };
}

/**
 * Retorna os horizontes em segundos candidatos (ex.: [15, 30, 60] ou [900, 1800, 3600] para Forex 15m+)
 * para ativos que a Deriv oferece em escala de tempo (`s`/`m`) em vez de ticks (`t`).
 */
export function getAllowedStudyTimeHorizonsSeconds(
  rules: ApexSymbolContractRules | null | undefined
): number[] {
  if (!rules || !rules.supportsRiseFallSeconds || rules.minSeconds === null || rules.maxSeconds === null) {
    return [];
  }
  const rejected = new Set(rules.rejectedSecondDurations || []);
  const minS = Math.max(15, rules.minSeconds);
  const maxS = Math.min(7200, rules.maxSeconds);
  if (minS > maxS) return [];

  const baseCandidates =
    minS < 60
      ? [minS, Math.max(minS, 30), Math.max(minS, 60), Math.max(minS, 120)]
      : minS < 600
        ? [minS, Math.min(maxS, minS * 2), Math.min(maxS, minS * 3)]
        : [minS, Math.min(maxS, minS * 2), Math.min(maxS, minS * 4)];

  return Array.from(
    new Set(
      baseCandidates
        .map((s) => Math.max(minS, Math.min(maxS, Math.round(s))))
        .filter((s) => s >= minS && s <= maxS && !rejected.has(s))
    )
  ).sort((a, b) => a - b);
}

/**
 * Adapta a duração desejada (ticks ou segundos/minutos) às regras oficiais da Deriv.
 * Quando um ativo não oferece ticks (ex.: Crash/Boom ou pares Forex/Cripto >= 15s/1m),
 * alterna automaticamente para a escala legal de segundos (`s`) ou minutos (`m`).
 */
export function resolveAdaptiveDurationForSymbol(
  desiredTicks: number,
  rules: ApexSymbolContractRules | null | undefined,
  preferredOverride?: { durationValue?: number; durationUnit?: ApexDurationUnit }
): ApexResolvedOrderDuration {
  const safeDesired = Math.max(1, Math.min(10, Math.round(desiredTicks || 5)));

  if (!rules) {
    if (
      preferredOverride?.durationUnit &&
      preferredOverride.durationUnit !== 't' &&
      preferredOverride.durationValue &&
      preferredOverride.durationValue >= 1
    ) {
      const secEst =
        preferredOverride.durationUnit === 'm'
          ? Math.round(preferredOverride.durationValue) * 60
          : Math.round(preferredOverride.durationValue);
      return {
        eligible: true,
        duration: Math.round(preferredOverride.durationValue),
        durationUnit: preferredOverride.durationUnit,
        durationSecondsEstimate: secEst,
        adjusted: false,
        reason: null,
      };
    }
    return {
      eligible: true,
      duration: safeDesired,
      durationUnit: 't',
      durationSecondsEstimate: safeDesired,
      adjusted: false,
      reason: null,
    };
  }

  // 1) Tenta resolver em Ticks (`t`) quando suportado pela Deriv
  if (rules.supportsRiseFallTicks && rules.minTicks !== null && rules.maxTicks !== null) {
    const targetTicks =
      preferredOverride?.durationUnit === 't' &&
      preferredOverride.durationValue &&
      preferredOverride.durationValue >= 1
        ? Math.round(preferredOverride.durationValue)
        : safeDesired;
    const rejected = new Set(rules.rejectedTickDurations || []);
    const clamped = Math.max(rules.minTicks, Math.min(rules.maxTicks, targetTicks));

    if (!rejected.has(clamped)) {
      const adjusted = clamped !== targetTicks;
      return {
        eligible: true,
        duration: clamped,
        durationUnit: 't',
        durationSecondsEstimate: clamped,
        adjusted,
        reason: adjusted
          ? `Duração adaptada em ${rules.symbol}: ${targetTicks}t → ${clamped}t (regra Deriv ${rules.minTicks}–${rules.maxTicks}t).`
          : null,
      };
    }

    let bestCandidate: number | null = null;
    let bestDist = Infinity;
    for (let d = rules.minTicks; d <= rules.maxTicks; d++) {
      if (rejected.has(d)) continue;
      const dist = Math.abs(d - clamped);
      if (dist < bestDist) {
        bestDist = dist;
        bestCandidate = d;
      }
    }
    if (bestCandidate !== null) {
      return {
        eligible: true,
        duration: bestCandidate,
        durationUnit: 't',
        durationSecondsEstimate: bestCandidate,
        adjusted: bestCandidate !== targetTicks,
        reason: `Duração adaptada em ${rules.symbol}: ${targetTicks}t → ${bestCandidate}t após restrição da Deriv.`,
      };
    }
  }

  // 2) Alterna automaticamente para Segundos (`s`) ou Minutos (`m`) (ex.: Crash/Boom >=15s, Forex/Cripto >=1m)
  if (rules.supportsRiseFallSeconds && rules.minSeconds !== null && rules.maxSeconds !== null) {
    const allowedSec = getAllowedStudyTimeHorizonsSeconds(rules);
    if (allowedSec.length > 0) {
      let desiredSec = allowedSec[0];
      if (
        preferredOverride?.durationValue &&
        preferredOverride.durationUnit &&
        preferredOverride.durationUnit !== 't'
      ) {
        const prefSec =
          preferredOverride.durationUnit === 'm'
            ? Math.round(preferredOverride.durationValue) * 60
            : Math.round(preferredOverride.durationValue);
        const rejectedSec = new Set(rules.rejectedSecondDurations || []);
        const clampedSec = Math.max(rules.minSeconds, Math.min(rules.maxSeconds, prefSec));
        desiredSec = !rejectedSec.has(clampedSec)
          ? clampedSec
          : allowedSec.reduce((best, cand) =>
              Math.abs(cand - clampedSec) < Math.abs(best - clampedSec) ? cand : best
            );
      }
      const pair = formatSecondsAsDurationPair(desiredSec);
      return {
        eligible: true,
        duration: pair.duration,
        durationUnit: pair.durationUnit,
        durationSecondsEstimate: pair.durationSecondsEstimate,
        adjusted: true,
        reason: `${rules.symbol} adaptado automaticamente para escala de tempo (${formatApexDuration(pair.duration, pair.durationUnit)} · regra Deriv).`,
      };
    }
  }

  return {
    eligible: false,
    duration: safeDesired,
    durationUnit: 't',
    durationSecondsEstimate: safeDesired,
    adjusted: false,
    reason: `${rules.symbol} não oferece contrato Rise/Fall compatível na Deriv (${rules.summary}).`,
  };
}

/**
 * Retorna os horizontes candidatos em ticks (subset de [5, 7, 10] + base) estritamente aceitos pela Deriv.
 * Prioriza horizontes de 5–10 ticks que absorvem melhor a latência real da rede (~500–700ms).
 */
export function getAllowedStudyHorizons(
  baseDurationTicks: number,
  rules: ApexSymbolContractRules | null | undefined
): number[] {
  const safeBase = Math.max(1, Math.min(10, Math.round(baseDurationTicks || 5)));
  const baseCandidates = safeBase <= 3 ? [safeBase, 5, 7, 10] : [safeBase, 5, 7, 10];
  if (!rules) {
    return Array.from(new Set(baseCandidates)).sort((a, b) => a - b);
  }
  if (!rules.supportsRiseFallTicks || rules.minTicks === null || rules.maxTicks === null) {
    return [];
  }
  const rejected = new Set(rules.rejectedTickDurations || []);
  const pool = baseCandidates
    .map((h) => Math.max(rules.minTicks!, Math.min(rules.maxTicks!, h)))
    .filter((h) => !rejected.has(h));

  const unique = Array.from(new Set(pool)).sort((a, b) => a - b);
  if (unique.length > 0) return unique;

  const fallback = resolveAdaptiveDurationForSymbol(safeBase, rules);
  return fallback.eligible && fallback.durationUnit === 't' ? [fallback.duration] : [];
}

/**
 * Aprende dinamicamente uma rejeição de duração/contrato devolvida pela Deriv (`executeTrade` ou `proposal`)
 * tanto em ticks (`t`) quanto em segundos/minutos (`s`/`m`), permitindo fallback automático imediato.
 */
export function recordDurationRejectionOnRules(
  existing: ApexSymbolContractRules | null | undefined,
  symbol: string,
  rejectedValue: number,
  errorMessage: string,
  rejectedUnit: ApexDurationUnit = 't'
): ApexSymbolContractRules {
  const msg = String(errorMessage || '');
  const isContractUnsupported =
    /offering of this contract|contract type is not|trading is not offered for this (market|symbol|contract)|not available for this/i.test(
      msg
    );
  const isDurationRejected =
    /duration|not offered for this duration|invalid duration/i.test(msg);

  const base: ApexSymbolContractRules = existing ?? {
    symbol,
    supportsRiseFallTicks: !isContractUnsupported && rejectedUnit === 't',
    supportsRiseFallSeconds: !isContractUnsupported && rejectedUnit !== 't',
    minTicks: !isContractUnsupported && rejectedUnit === 't' ? 1 : null,
    maxTicks: !isContractUnsupported && rejectedUnit === 't' ? 10 : null,
    minSeconds: !isContractUnsupported && rejectedUnit !== 't' ? 15 : null,
    maxSeconds: !isContractUnsupported && rejectedUnit !== 't' ? 3600 : null,
    rejectedTickDurations: [],
    rejectedSecondDurations: [],
    summary: isContractUnsupported ? 'Sem Rise/Fall' : '1–10t',
    fetchedAt: new Date().toISOString(),
  };

  if (isContractUnsupported) {
    return {
      ...base,
      supportsRiseFallTicks: false,
      supportsRiseFallSeconds: false,
      minTicks: null,
      maxTicks: null,
      minSeconds: null,
      maxSeconds: null,
      summary: 'Contrato Rise/Fall indisponível',
      fetchedAt: new Date().toISOString(),
    };
  }

  if (!isDurationRejected) return base;

  if (rejectedUnit === 't') {
    const nextRejected = Array.from(
      new Set([...(base.rejectedTickDurations || []), Math.round(rejectedValue)])
    ).sort((a, b) => a - b);

    let remainingValidTicks = false;
    if (base.supportsRiseFallTicks && base.minTicks !== null && base.maxTicks !== null) {
      for (let d = base.minTicks; d <= base.maxTicks; d++) {
        if (!nextRejected.includes(d)) {
          remainingValidTicks = true;
          break;
        }
      }
    }

    return {
      ...base,
      supportsRiseFallTicks: remainingValidTicks,
      rejectedTickDurations: nextRejected,
      summary: remainingValidTicks
        ? `${base.minTicks}–${base.maxTicks}t (exceto ${nextRejected.join(',')}t)`
        : base.supportsRiseFallSeconds && base.minSeconds !== null
          ? `Escala tempo (mín. ${formatSecondsAsDurationPair(base.minSeconds).duration}${formatSecondsAsDurationPair(base.minSeconds).durationUnit})`
          : 'Sem duração aceita',
      fetchedAt: new Date().toISOString(),
    };
  }

  const rejectedSec = rejectedUnit === 'm' ? Math.round(rejectedValue) * 60 : Math.round(rejectedValue);
  const nextRejectedSec = Array.from(
    new Set([...(base.rejectedSecondDurations || []), rejectedSec])
  ).sort((a, b) => a - b);

  const tempRules: ApexSymbolContractRules = {
    ...base,
    rejectedSecondDurations: nextRejectedSec,
  };
  const remainingSec = getAllowedStudyTimeHorizonsSeconds(tempRules);

  return {
    ...tempRules,
    supportsRiseFallSeconds: remainingSec.length > 0,
    summary:
      remainingSec.length > 0
        ? `Escala tempo (${remainingSec.map((s) => {
            const p = formatSecondsAsDurationPair(s);
            return formatApexDuration(p.duration, p.durationUnit);
          }).join('/')})`
        : 'Sem duração aceita',
    fetchedAt: new Date().toISOString(),
  };
}
