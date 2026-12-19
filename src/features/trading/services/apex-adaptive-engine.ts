// /src/features/trading/services/apex-adaptive-engine.ts
// Motor de Autópsia Pós-Trade (Win/Loss Forensics) & Auto-Regulação Bayesiana
// com MFE/MAE, Holm-Bonferroni, Detecção de Drift (auto-rebaixamento sticky),
// Priors Empíricos e Validação Walk-Forward 70/30 (ticks reais ou velas 1m).

import type { CandleData, TickData } from '@/lib/types';
import {
  analyzeMicrostructure,
  buildEntryFingerprint,
  computePathExcursionsBps,
  computeWilsonLowerBound,
  createEmptyApexSessionStats,
  evaluateApexSignal,
  runApexSeriesBacktest,
  type ApexAdaptiveOffsets,
  type ApexBacktestResult,
  type ApexEntryFingerprint,
  type ApexHftConfig,
  type ApexProfile,
  type ApexRegime,
  type ApexStrategyId,
  type ApexStrategyToggle,
} from '@/features/trading/services/apex-hft-engine';

export type ApexWinCauseId =
  | 'ALIGNED_IMPULSE'
  | 'STRONG_OFI_CONVICTION'
  | 'CLEAN_EXHAUSTION'
  | 'CALM_REGIME_WIN'
  | 'DISCIPLINED_EDGE_WIN';

export type ApexLossCauseId =
  | 'EXPIRED_TOO_LATE'
  | 'ADVERSE_FROM_START'
  | 'LATE_OVERSTRETCH'
  | 'WEAK_OFI_DRIFT'
  | 'FALSE_EXHAUSTION'
  | 'VOL_EXPANSION'
  | 'MARGINAL_REGIME'
  | 'NOISY_ENTROPY'
  | 'COUNTER_DRIFT_EXPIRY';

export type ApexCauseId = ApexWinCauseId | ApexLossCauseId | 'TIE_SCRATCH';

export interface ApexCauseStat {
  id: ApexCauseId;
  label: string;
  polarity: 'WIN' | 'LOSS' | 'DRAW';
  count: number;
  pnl: number;
}

export interface ApexBucketStats {
  wins: number;
  total: number;
  pnl: number;
}

export interface ApexFeatureBuckets {
  ofiBand: {
    fraco: ApexBucketStats;
    moderado: ApexBucketStats;
    forte: ApexBucketStats;
  };
  zBand: {
    curto: ApexBucketStats;
    otimo: ApexBucketStats;
    esticado: ApexBucketStats;
  };
  volBand: {
    calmo: ApexBucketStats;
    normal: ApexBucketStats;
    elevado: ApexBucketStats;
  };
  strategy: Record<Exclude<ApexStrategyId, 'NONE'>, ApexBucketStats>;
}

export interface ApexAutopsyRecord {
  id: string;
  timestamp: string;
  source: 'LIVE' | 'REPLAY';
  symbol: string;
  outcome: 'WON' | 'LOST' | 'DRAW';
  pnl: number;
  strategy: Exclude<ApexStrategyId, 'NONE'>;
  direction: 'CALL' | 'PUT';
  regime: ApexRegime;
  entryPrice: number;
  exitPrice: number;
  mfeBps?: number;
  maeBps?: number;
  slippageBps?: number;
  fingerprint: ApexEntryFingerprint;
  primaryCauseId: ApexCauseId;
  primaryCauseLabel: string;
  secondaryCauseLabels: string[];
  lesson: string;
  adjustmentSummary: string;
  suggestedDelta: Partial<ApexAdaptiveOffsets>;
}

export interface ApexDriftAssessment {
  status: 'HEALTHY' | 'INSUFFICIENT_DATA' | 'DRIFT_WARNING' | 'DRIFT_DEMOTED';
  recentSample: number;
  recentWins: number;
  recentWinRate: number;
  breakevenWinRate: number;
  pValueVsBreakeven: number;
  message: string;
  checkedAt: string;
}

export interface ApexWalkForwardStudy {
  symbol: string;
  granularity: 'ticks' | '1m';
  analyzedAt: string;
  totalBars: number;
  inSampleBars: number;
  outOfSampleBars: number;
  promoted: boolean;
  promotionReason: string;
  binomialPValue: number;
  holmAdjustedPValue: number;
  multipleTestsCount: number;
  empiricalPriorByStrategy: Partial<Record<Exclude<ApexStrategyId, 'NONE'>, number>>;
  baselineIS: ApexBacktestResult;
  adaptiveIS: ApexBacktestResult;
  baselineOOS: ApexBacktestResult;
  adaptiveOOS: ApexBacktestResult;
  candidateOffsets: ApexAdaptiveOffsets;
  candidateLabel: string;
  causeStats: Record<string, ApexCauseStat>;
  featureBuckets: ApexFeatureBuckets;
  autopsiesSample: ApexAutopsyRecord[];
}

export interface ApexAssetLearningProfile {
  symbol: string;
  status: 'BASELINE' | 'LEARNING_LIVE' | 'OOS_VALIDATED' | 'DRIFT_PAUSED';
  offsets: ApexAdaptiveOffsets;
  enabledStrategies: ApexStrategyToggle;
  empiricalPriorByStrategy?: Partial<Record<Exclude<ApexStrategyId, 'NONE'>, number>>;
  featureBuckets: ApexFeatureBuckets;
  causeStats: Record<string, ApexCauseStat>;
  totalAutopsies: number;
  wins: number;
  losses: number;
  draws: number;
  lastStudy: ApexWalkForwardStudy | null;
  driftAssessment: ApexDriftAssessment | null;
  recentAutopsies: ApexAutopsyRecord[];
  updatedAt: string | null;
}

export const ADAPTIVE_OFFSET_BOUNDS: Record<
  keyof ApexAdaptiveOffsets,
  { min: number; max: number; label: string; unit: string }
> = {
  ofiMinOffset: { min: -0.08, max: 0.16, label: 'OFI Mín.', unit: '' },
  zTrendMinOffset: { min: -0.1, max: 0.25, label: '|Z| Tend. Mín.', unit: 'σ' },
  zTrendMaxOffset: { min: -0.45, max: 0.15, label: '|Z| Tend. Máx.', unit: 'σ' },
  zRevertMinOffset: { min: -0.15, max: 0.55, label: '|Z| Rev. Mín.', unit: 'σ' },
  volRatioMaxOffset: { min: -0.45, max: 0.1, label: 'Vol-of-Vol Máx.', unit: 'x' },
  vrEdgeMinOffset: { min: -0.02, max: 0.08, label: 'Borda VR4', unit: '' },
};

const CAUSE_LABELS: Record<ApexCauseId, { label: string; polarity: 'WIN' | 'LOSS' | 'DRAW' }> = {
  ALIGNED_IMPULSE: { label: 'Impulso Alinhado', polarity: 'WIN' },
  STRONG_OFI_CONVICTION: { label: 'Fluxo OFI Forte', polarity: 'WIN' },
  CLEAN_EXHAUSTION: { label: 'Exaustão Limpa', polarity: 'WIN' },
  CALM_REGIME_WIN: { label: 'Volatilidade Calma', polarity: 'WIN' },
  DISCIPLINED_EDGE_WIN: { label: 'Edge Estatístico', polarity: 'WIN' },
  EXPIRED_TOO_LATE: { label: 'Expirou Tarde (MFE>0)', polarity: 'LOSS' },
  ADVERSE_FROM_START: { label: 'Contra Desde o Início', polarity: 'LOSS' },
  LATE_OVERSTRETCH: { label: 'Entrada Tardia (|Z| Alto)', polarity: 'LOSS' },
  WEAK_OFI_DRIFT: { label: 'Fluxo OFI Fraco', polarity: 'LOSS' },
  FALSE_EXHAUSTION: { label: 'Falsa Exaustão', polarity: 'LOSS' },
  VOL_EXPANSION: { label: 'Expansão Vol-of-Vol', polarity: 'LOSS' },
  MARGINAL_REGIME: { label: 'Regime Limítrofe (VR4)', polarity: 'LOSS' },
  NOISY_ENTROPY: { label: 'Entropia Alta (Ruído)', polarity: 'LOSS' },
  COUNTER_DRIFT_EXPIRY: { label: 'Deriva na Expiração', polarity: 'LOSS' },
  TIE_SCRATCH: { label: 'Empate Técnico', polarity: 'DRAW' },
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function roundOffset(v: number): number {
  return Number(v.toFixed(4));
}

export function createDefaultStrategyToggle(): ApexStrategyToggle {
  return {
    IMPULSE_CONTINUATION: true,
    SNAPBACK_REVERSION: true,
  };
}

export function createEmptyAdaptiveOffsets(): ApexAdaptiveOffsets {
  return {
    ofiMinOffset: 0,
    zTrendMinOffset: 0,
    zTrendMaxOffset: 0,
    zRevertMinOffset: 0,
    volRatioMaxOffset: 0,
    vrEdgeMinOffset: 0,
  };
}

export function clampAdaptiveOffsets(
  input?: Partial<ApexAdaptiveOffsets>
): ApexAdaptiveOffsets {
  const keys = Object.keys(ADAPTIVE_OFFSET_BOUNDS) as Array<keyof ApexAdaptiveOffsets>;
  const out = createEmptyAdaptiveOffsets();
  for (const key of keys) {
    const raw = input?.[key] ?? 0;
    const finite = Number.isFinite(raw) ? raw : 0;
    const bounds = ADAPTIVE_OFFSET_BOUNDS[key];
    out[key] = roundOffset(clamp(finite, bounds.min, bounds.max));
  }
  return out;
}

export function hasActiveAdaptiveOffsets(offsets?: Partial<ApexAdaptiveOffsets>): boolean {
  if (!offsets) return false;
  return (Object.keys(ADAPTIVE_OFFSET_BOUNDS) as Array<keyof ApexAdaptiveOffsets>).some(
    (k) => Math.abs(offsets[k] ?? 0) >= 0.001
  );
}

function emptyBucket(): ApexBucketStats {
  return { wins: 0, total: 0, pnl: 0 };
}

export function createEmptyFeatureBuckets(): ApexFeatureBuckets {
  return {
    ofiBand: {
      fraco: emptyBucket(),
      moderado: emptyBucket(),
      forte: emptyBucket(),
    },
    zBand: {
      curto: emptyBucket(),
      otimo: emptyBucket(),
      esticado: emptyBucket(),
    },
    volBand: {
      calmo: emptyBucket(),
      normal: emptyBucket(),
      elevado: emptyBucket(),
    },
    strategy: {
      IMPULSE_CONTINUATION: emptyBucket(),
      SNAPBACK_REVERSION: emptyBucket(),
    },
  };
}

export function createEmptyAssetLearningProfile(symbol: string): ApexAssetLearningProfile {
  return {
    symbol,
    status: 'BASELINE',
    offsets: createEmptyAdaptiveOffsets(),
    enabledStrategies: createDefaultStrategyToggle(),
    empiricalPriorByStrategy: undefined,
    featureBuckets: createEmptyFeatureBuckets(),
    causeStats: {},
    totalAutopsies: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    lastStudy: null,
    driftAssessment: null,
    recentAutopsies: [],
    updatedAt: null,
  };
}

/**
 * Normaliza perfis persistidos antigos (v1) garantindo novos campos obrigatórios.
 */
export function normalizeLearningProfile(
  symbol: string,
  raw?: Partial<ApexAssetLearningProfile> | null
): ApexAssetLearningProfile {
  if (!raw || typeof raw !== 'object') {
    return createEmptyAssetLearningProfile(symbol);
  }
  return {
    symbol,
    status:
      raw.status === 'OOS_VALIDATED' ||
      raw.status === 'LEARNING_LIVE' ||
      raw.status === 'DRIFT_PAUSED'
        ? raw.status
        : 'BASELINE',
    offsets: clampAdaptiveOffsets(raw.offsets),
    enabledStrategies: {
      IMPULSE_CONTINUATION: raw.enabledStrategies?.IMPULSE_CONTINUATION ?? true,
      SNAPBACK_REVERSION: raw.enabledStrategies?.SNAPBACK_REVERSION ?? true,
    },
    empiricalPriorByStrategy: raw.empiricalPriorByStrategy,
    featureBuckets: raw.featureBuckets ?? createEmptyFeatureBuckets(),
    causeStats: raw.causeStats ?? {},
    totalAutopsies: Number.isFinite(raw.totalAutopsies) ? (raw.totalAutopsies as number) : 0,
    wins: Number.isFinite(raw.wins) ? (raw.wins as number) : 0,
    losses: Number.isFinite(raw.losses) ? (raw.losses as number) : 0,
    draws: Number.isFinite(raw.draws) ? (raw.draws as number) : 0,
    lastStudy: raw.lastStudy ?? null,
    driftAssessment: raw.driftAssessment ?? null,
    recentAutopsies: Array.isArray(raw.recentAutopsies)
      ? raw.recentAutopsies.map((a) => ({
          ...a,
          secondaryCauseLabels: Array.isArray(a.secondaryCauseLabels)
            ? a.secondaryCauseLabels
            : [],
        }))
      : [],
    updatedAt: raw.updatedAt ?? null,
  };
}

function logGamma(z: number): number {
  // Aproximação de Lanczos (precisão ~1e-7) para coeficientes binomiais estáveis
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
  let x = p[0];
  const zm = z - 1;
  for (let i = 1; i < g + 2; i++) {
    x += p[i] / (zm + i);
  }
  const t = zm + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

function logBinomProb(k: number, n: number, p: number): number {
  if (p <= 0) return k === 0 ? 0 : -Infinity;
  if (p >= 1) return k === n ? 0 : -Infinity;
  const logC = logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1);
  return logC + k * Math.log(p) + (n - k) * Math.log(1 - p);
}

/**
 * p-valor binomial exato unilateral: P(X >= wins | n = total, p = p0).
 * Testa se a taxa de acerto supera a hipótese nula (breakeven ou baseline) além da sorte.
 */
export function computeOneSidedBinomialPValue(wins: number, total: number, p0: number): number {
  const n = Math.max(0, Math.round(total));
  const w = Math.max(0, Math.min(n, Math.round(wins)));
  if (n === 0) return 1;
  const prob = clamp(p0, 1e-6, 1 - 1e-6);
  let sum = 0;
  for (let k = w; k <= n; k++) {
    sum += Math.exp(logBinomProb(k, n, prob));
  }
  return Number(clamp(sum, 0, 1).toFixed(4));
}

/**
 * Correção step-down de Holm-Bonferroni para múltiplos testes (FWER).
 * Recebe array de p-valores brutos e retorna os p-valores ajustados na ordem original.
 */
export function applyHolmBonferroni(rawPValues: number[]): number[] {
  const m = rawPValues.length;
  if (m === 0) return [];
  const indexed = rawPValues.map((p, idx) => ({
    idx,
    p: clamp(Number.isFinite(p) ? p : 1, 0, 1),
  }));
  indexed.sort((a, b) => a.p - b.p);

  const adjusted = new Array<number>(m).fill(1);
  let runningMax = 0;
  for (let i = 0; i < m; i++) {
    const scaled = Math.min(1, indexed[i].p * (m - i));
    runningMax = Math.max(runningMax, scaled);
    adjusted[indexed[i].idx] = Number(runningMax.toFixed(4));
  }
  return adjusted;
}

/**
 * Calcula priors bayesianos empíricos por estratégia a partir de resultados In-Sample,
 * com encolhimento conservador em direção ao breakeven (peso M=30).
 */
export function computeEmpiricalPriorByStrategy(
  buckets: ApexFeatureBuckets,
  breakevenWinRate: number,
  shrinkageWeight = 30
): Partial<Record<Exclude<ApexStrategyId, 'NONE'>, number>> {
  const out: Partial<Record<Exclude<ApexStrategyId, 'NONE'>, number>> = {};
  const strategies: Array<Exclude<ApexStrategyId, 'NONE'>> = [
    'IMPULSE_CONTINUATION',
    'SNAPBACK_REVERSION',
  ];
  for (const s of strategies) {
    const b = buckets.strategy[s];
    if (b.total >= 6) {
      const prior = (breakevenWinRate * shrinkageWeight + b.wins) / (shrinkageWeight + b.total);
      out[s] = Number(clamp(prior, 0.35, 0.7).toFixed(4));
    }
  }
  return out;
}

/**
 * Avalia degradação estatística (drift) nas últimas operações AO VIVO do ativo.
 * Rebaixa automaticamente o perfil para DRIFT_PAUSED se houver queda significativa abaixo do breakeven.
 */
export function evaluateProfileDrift(
  recentAutopsies: ApexAutopsyRecord[],
  breakevenWinRate = 0.526,
  windowSize = 18
): ApexDriftAssessment {
  const liveResolved = recentAutopsies
    .filter((a) => a.source === 'LIVE' && a.outcome !== 'DRAW')
    .slice(0, windowSize);
  const n = liveResolved.length;
  const checkedAt = new Date().toISOString();

  if (n < 10) {
    const wins = liveResolved.filter((a) => a.outcome === 'WON').length;
    return {
      status: 'INSUFFICIENT_DATA',
      recentSample: n,
      recentWins: wins,
      recentWinRate: n > 0 ? Number((wins / n).toFixed(4)) : 0,
      breakevenWinRate: Number(breakevenWinRate.toFixed(4)),
      pValueVsBreakeven: 1,
      message: `Aguardando amostra ao vivo (${n}/10 trades resolvidos) para monitorar drift.`,
      checkedAt,
    };
  }

  const wins = liveResolved.filter((a) => a.outcome === 'WON').length;
  const losses = n - wins;
  const winRate = wins / n;
  // Teste unilateral de perda excessiva: P(losses >= observado | p_loss = 1 - breakeven)
  const pLossExcess = computeOneSidedBinomialPValue(losses, n, 1 - breakevenWinRate);
  const pBeatBe = computeOneSidedBinomialPValue(wins, n, breakevenWinRate);

  if (n >= 12 && winRate <= breakevenWinRate - 0.12 && pLossExcess <= 0.15) {
    return {
      status: 'DRIFT_DEMOTED',
      recentSample: n,
      recentWins: wins,
      recentWinRate: Number(winRate.toFixed(4)),
      breakevenWinRate: Number(breakevenWinRate.toFixed(4)),
      pValueVsBreakeven: pBeatBe,
      message: `Drift severo detectado: ${(winRate * 100).toFixed(1)}% em ${n} trades ao vivo (BE ${(breakevenWinRate * 100).toFixed(1)}%). Perfil rebaixado para Baseline até novo estudo.`,
      checkedAt,
    };
  }

  if (winRate < breakevenWinRate - 0.06) {
    return {
      status: 'DRIFT_WARNING',
      recentSample: n,
      recentWins: wins,
      recentWinRate: Number(winRate.toFixed(4)),
      breakevenWinRate: Number(breakevenWinRate.toFixed(4)),
      pValueVsBreakeven: pBeatBe,
      message: `Atenção: acerto recente (${(winRate * 100).toFixed(1)}% em ${n} trades) está abaixo do breakeven (${(breakevenWinRate * 100).toFixed(1)}%).`,
      checkedAt,
    };
  }

  return {
    status: 'HEALTHY',
    recentSample: n,
    recentWins: wins,
    recentWinRate: Number(winRate.toFixed(4)),
    breakevenWinRate: Number(breakevenWinRate.toFixed(4)),
    pValueVsBreakeven: pBeatBe,
    message: `Desempenho ao vivo estável (${(winRate * 100).toFixed(1)}% em ${n} trades vs BE ${(breakevenWinRate * 100).toFixed(1)}%).`,
    checkedAt,
  };
}

export function getEffectiveThresholds(
  profile: ApexProfile,
  offsets?: Partial<ApexAdaptiveOffsets>
) {
  const safe = clampAdaptiveOffsets(offsets);
  const baseOfi = profile === 'aggressive' ? 0.38 : 0.48;
  const baseZMin = profile === 'aggressive' ? 0.55 : 0.75;
  const baseZMax = profile === 'aggressive' ? 2.55 : 2.25;
  const baseZRev = profile === 'aggressive' ? 1.65 : 1.95;
  const baseVol = 2.15;

  const ofiMin = Number(clamp(baseOfi + safe.ofiMinOffset, 0.28, 0.76).toFixed(2));
  const zTrendMin = Number(clamp(baseZMin + safe.zTrendMinOffset, 0.4, 1.35).toFixed(2));
  const zTrendMax = Number(
    clamp(baseZMax + safe.zTrendMaxOffset, Math.max(zTrendMin + 0.35, 1.45), 3.0).toFixed(2)
  );
  const zRevertMin = Number(clamp(baseZRev + safe.zRevertMinOffset, 1.4, 2.85).toFixed(2));
  const volMax = Number(clamp(baseVol + safe.volRatioMaxOffset, 1.45, 2.35).toFixed(2));
  const vrTrendFloor = Number(clamp(1.12 + safe.vrEdgeMinOffset, 1.08, 1.26).toFixed(2));
  const vrRevertCeiling = Number(clamp(0.88 - safe.vrEdgeMinOffset, 0.74, 0.92).toFixed(2));

  return { ofiMin, zTrendMin, zTrendMax, zRevertMin, volMax, vrTrendFloor, vrRevertCeiling };
}

function summarizeDelta(delta: Partial<ApexAdaptiveOffsets>): string {
  const parts: string[] = [];
  if (delta.ofiMinOffset) {
    parts.push(`OFI ${delta.ofiMinOffset > 0 ? '+' : ''}${delta.ofiMinOffset.toFixed(3)}`);
  }
  if (delta.zTrendMinOffset) {
    parts.push(`Z-Tend mín ${delta.zTrendMinOffset > 0 ? '+' : ''}${delta.zTrendMinOffset.toFixed(2)}`);
  }
  if (delta.zTrendMaxOffset) {
    parts.push(`Z-Tend máx ${delta.zTrendMaxOffset > 0 ? '+' : ''}${delta.zTrendMaxOffset.toFixed(2)}`);
  }
  if (delta.zRevertMinOffset) {
    parts.push(`Z-Rev ${delta.zRevertMinOffset > 0 ? '+' : ''}${delta.zRevertMinOffset.toFixed(2)}`);
  }
  if (delta.volRatioMaxOffset) {
    parts.push(`Vol máx ${delta.volRatioMaxOffset > 0 ? '+' : ''}${delta.volRatioMaxOffset.toFixed(2)}x`);
  }
  if (delta.vrEdgeMinOffset) {
    parts.push(`VR4 ${delta.vrEdgeMinOffset > 0 ? '+' : ''}${delta.vrEdgeMinOffset.toFixed(3)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Parâmetros mantidos';
}

/**
 * Autópsia Forense Determinística Multi-Fator:
 * Combina impressão digital de microestrutura com excursão real MFE/MAE até a expiração.
 */
export function runTradeAutopsy(params: {
  id: string;
  timestamp: string;
  source: 'LIVE' | 'REPLAY';
  symbol: string;
  entryPrice: number;
  exitPrice: number;
  pnl: number;
  outcome: 'WON' | 'LOST' | 'DRAW';
  fingerprint: ApexEntryFingerprint;
  mfeBps?: number;
  maeBps?: number;
  slippageBps?: number;
}): ApexAutopsyRecord {
  const {
    id,
    timestamp,
    source,
    symbol,
    entryPrice,
    exitPrice,
    pnl,
    outcome,
    fingerprint,
    mfeBps,
    maeBps,
    slippageBps,
  } = params;

  const absOfi = Math.abs(fingerprint.ofiScore);
  const absZ = Math.abs(fingerprint.zStretch);
  const vrTrendMargin = fingerprint.vr4 - 1.12;
  const vrRevertMargin = 0.88 - fingerprint.vr4;
  const finalReturnBps =
    entryPrice > 0
      ? ((exitPrice - entryPrice) / entryPrice) *
        10000 *
        (fingerprint.direction === 'CALL' ? 1 : -1)
      : 0;

  let primaryCauseId: ApexCauseId = 'COUNTER_DRIFT_EXPIRY';
  const secondaryCauseLabels: string[] = [];
  let lesson = '';
  let suggestedDelta: Partial<ApexAdaptiveOffsets> = {};

  if (outcome === 'DRAW') {
    primaryCauseId = 'TIE_SCRATCH';
    lesson = `Fechamento idêntico à entrada (${entryPrice.toFixed(5)}). Sem viés líquido na janela de ${fingerprint.durationTicks} ticks.`;
    suggestedDelta = {};
  } else if (outcome === 'WON') {
    if (fingerprint.strategy === 'IMPULSE_CONTINUATION') {
      if (absOfi >= 0.62 && fingerprint.vr4 >= 1.18) {
        primaryCauseId = 'STRONG_OFI_CONVICTION';
        lesson = `Fluxo firme (|OFI|=${absOfi.toFixed(2)}) com forte persistência (VR4=${fingerprint.vr4.toFixed(2)}). Reforçando zona rentável.`;
        suggestedDelta = { ofiMinOffset: -0.004, vrEdgeMinOffset: -0.001 };
      } else if (absZ >= 0.85 && absZ <= 1.9 && fingerprint.volRatio <= 1.35) {
        primaryCauseId = 'ALIGNED_IMPULSE';
        lesson = `Entrada em zona elástica saudável (|Z|=${absZ.toFixed(2)}, Vol=${fingerprint.volRatio.toFixed(2)}x). Estrutura confirmou continuação.`;
        suggestedDelta = { zTrendMaxOffset: 0.01 };
      } else if (fingerprint.volRatio <= 0.95) {
        primaryCauseId = 'CALM_REGIME_WIN';
        lesson = `Ambiente estável (Vol=${fingerprint.volRatio.toFixed(2)}x) preservou a direção até a expiração.`;
        suggestedDelta = { volRatioMaxOffset: 0.005 };
      } else {
        primaryCauseId = 'DISCIPLINED_EDGE_WIN';
        lesson = `Impulso validado (VR4=${fingerprint.vr4.toFixed(2)}, |OFI|=${absOfi.toFixed(2)}) venceu após custo de latência.`;
        suggestedDelta = {};
      }
    } else {
      if (absZ >= 2.05 && fingerprint.vr4 <= 0.82) {
        primaryCauseId = 'CLEAN_EXHAUSTION';
        lesson = `Snapback limpo em esticamento real (|Z|=${absZ.toFixed(2)}, VR4=${fingerprint.vr4.toFixed(2)}). Elasticidade retornou à média.`;
        suggestedDelta = { zRevertMinOffset: -0.01 };
      } else if (fingerprint.volRatio <= 1.0) {
        primaryCauseId = 'CALM_REGIME_WIN';
        lesson = `Reversão capturada sem choque de volatilidade (Vol=${fingerprint.volRatio.toFixed(2)}x).`;
        suggestedDelta = { volRatioMaxOffset: 0.005 };
      } else {
        primaryCauseId = 'DISCIPLINED_EDGE_WIN';
        lesson = `Reversão elástica (|Z|=${absZ.toFixed(2)}, VR4=${fingerprint.vr4.toFixed(2)}) confirmou vantagem líquida.`;
        suggestedDelta = {};
      }
    }
    if (maeBps !== undefined && maeBps < -3) {
      secondaryCauseLabels.push(`Calor MAE ${maeBps.toFixed(1)}bps`);
    }
    if (fingerprint.volRatio <= 0.95 && primaryCauseId !== 'CALM_REGIME_WIN') {
      secondaryCauseLabels.push('Vol baixa');
    }
  } else {
    // Coleta todas as anomalias estruturais secundárias presentes na perda
    if (fingerprint.volRatio >= 1.55) secondaryCauseLabels.push(CAUSE_LABELS.VOL_EXPANSION.label);
    if (fingerprint.strategy === 'IMPULSE_CONTINUATION' && absZ >= 1.95) {
      secondaryCauseLabels.push(CAUSE_LABELS.LATE_OVERSTRETCH.label);
    }
    if (fingerprint.strategy === 'IMPULSE_CONTINUATION' && absOfi < 0.54) {
      secondaryCauseLabels.push(CAUSE_LABELS.WEAK_OFI_DRIFT.label);
    }
    if (fingerprint.strategy === 'SNAPBACK_REVERSION' && absZ < 2.2) {
      secondaryCauseLabels.push(CAUSE_LABELS.FALSE_EXHAUSTION.label);
    }
    if (
      (fingerprint.strategy === 'IMPULSE_CONTINUATION' && vrTrendMargin < 0.06) ||
      (fingerprint.strategy === 'SNAPBACK_REVERSION' && vrRevertMargin < 0.06)
    ) {
      secondaryCauseLabels.push(CAUSE_LABELS.MARGINAL_REGIME.label);
    }
    if (fingerprint.signEntropy >= 0.94) {
      secondaryCauseLabels.push(CAUSE_LABELS.NOISY_ENTROPY.label);
    }

    const wentPositiveThenReversed =
      mfeBps !== undefined &&
      mfeBps >= 0.8 &&
      finalReturnBps < 0 &&
      Math.abs(maeBps ?? 0) <= Math.max(mfeBps * 2.5, 4);
    const adverseImmediately =
      mfeBps !== undefined &&
      maeBps !== undefined &&
      mfeBps <= 0.1 &&
      maeBps <= -1.2;

    if (fingerprint.volRatio >= 1.55) {
      primaryCauseId = 'VOL_EXPANSION';
      lesson = `Vol-of-Vol elevado (${fingerprint.volRatio.toFixed(2)}x) ampliou ruído de expiração. Teto de volatilidade levemente reduzido.`;
      suggestedDelta = { volRatioMaxOffset: -0.06 };
    } else if (fingerprint.strategy === 'IMPULSE_CONTINUATION' && absZ >= 1.95) {
      primaryCauseId = 'LATE_OVERSTRETCH';
      lesson = `Entrada tardia com tendência já esticada (|Z|=${absZ.toFixed(2)}). Limite superior de |Z| ajustado para evitar topo/fundo.`;
      suggestedDelta = { zTrendMaxOffset: -0.045 };
    } else if (fingerprint.strategy === 'IMPULSE_CONTINUATION' && absOfi < 0.54) {
      primaryCauseId = 'WEAK_OFI_DRIFT';
      lesson = `Fluxo OFI insuficiente (|OFI|=${absOfi.toFixed(2)}) não sustentou o impulso. Exigência mínima de OFI elevada.`;
      suggestedDelta = { ofiMinOffset: 0.014 };
    } else if (fingerprint.strategy === 'SNAPBACK_REVERSION' && absZ < 2.2) {
      primaryCauseId = 'FALSE_EXHAUSTION';
      lesson = `Falsa exaustão: preço continuou esticando além de |Z|=${absZ.toFixed(2)}. Exigência de esticamento para snapback elevada.`;
      suggestedDelta = { zRevertMinOffset: 0.05 };
    } else if (wentPositiveThenReversed) {
      primaryCauseId = 'EXPIRED_TOO_LATE';
      lesson = `Direção correta durante o contrato (MFE +${mfeBps!.toFixed(1)}bps), mas reverteu antes do vencimento em ${fingerprint.durationTicks}t. Considere testar expiração menor.`;
      suggestedDelta = { vrEdgeMinOffset: 0.004 };
    } else if (adverseImmediately) {
      primaryCauseId = 'ADVERSE_FROM_START';
      lesson = `Preço correu contra desde o início (MFE ${mfeBps!.toFixed(1)}bps / MAE ${maeBps!.toFixed(1)}bps). Gatilho de fluxo endurecido.`;
      suggestedDelta = { ofiMinOffset: 0.01, vrEdgeMinOffset: 0.004 };
    } else if (
      (fingerprint.strategy === 'IMPULSE_CONTINUATION' && vrTrendMargin < 0.06) ||
      (fingerprint.strategy === 'SNAPBACK_REVERSION' && vrRevertMargin < 0.06)
    ) {
      primaryCauseId = 'MARGINAL_REGIME';
      lesson = `Regime limítrofe (VR4=${fingerprint.vr4.toFixed(2)}) próximo ao passeio aleatório (1.00). Filtro de distância VR4 endurecido.`;
      suggestedDelta = { vrEdgeMinOffset: 0.008 };
    } else if (fingerprint.signEntropy >= 0.94) {
      primaryCauseId = 'NOISY_ENTROPY';
      lesson = `Entropia elevada (${fingerprint.signEntropy.toFixed(2)}) indicou disputa 50/50 de direção. Reforçando seletividade de fluxo e regime.`;
      suggestedDelta = { vrEdgeMinOffset: 0.005, ofiMinOffset: 0.008 };
    } else {
      primaryCauseId = 'COUNTER_DRIFT_EXPIRY';
      lesson = `Entrada alinhada (VR4=${fingerprint.vr4.toFixed(2)}, |OFI|=${absOfi.toFixed(2)}, |Z|=${absZ.toFixed(2)}), mas deriva aleatória virou antes do vencimento. Ajuste mínimo para evitar overfitting.`;
      suggestedDelta = {};
    }
  }

  const primaryLabel = CAUSE_LABELS[primaryCauseId].label;
  const dedupedSecondary = secondaryCauseLabels.filter((lbl) => lbl !== primaryLabel).slice(0, 3);

  return {
    id,
    timestamp,
    source,
    symbol,
    outcome,
    pnl: Number(pnl.toFixed(2)),
    strategy: fingerprint.strategy,
    direction: fingerprint.direction,
    regime: fingerprint.regime,
    entryPrice,
    exitPrice,
    mfeBps,
    maeBps,
    slippageBps,
    fingerprint,
    primaryCauseId,
    primaryCauseLabel: primaryLabel,
    secondaryCauseLabels: dedupedSecondary,
    lesson,
    adjustmentSummary: summarizeDelta(suggestedDelta),
    suggestedDelta,
  };
}

function updateBuckets(
  buckets: ApexFeatureBuckets,
  autopsy: ApexAutopsyRecord
): ApexFeatureBuckets {
  const won = autopsy.outcome === 'WON';
  const countAsTrade = autopsy.outcome !== 'DRAW';
  const absOfi = Math.abs(autopsy.fingerprint.ofiScore);
  const absZ = Math.abs(autopsy.fingerprint.zStretch);
  const vol = autopsy.fingerprint.volRatio;

  const ofiKey: keyof ApexFeatureBuckets['ofiBand'] =
    absOfi < 0.48 ? 'fraco' : absOfi < 0.62 ? 'moderado' : 'forte';
  const zKey: keyof ApexFeatureBuckets['zBand'] =
    absZ < 1.1 ? 'curto' : absZ < 2.0 ? 'otimo' : 'esticado';
  const volKey: keyof ApexFeatureBuckets['volBand'] =
    vol < 0.9 ? 'calmo' : vol < 1.4 ? 'normal' : 'elevado';
  const stratKey = autopsy.strategy;

  const bump = (b: ApexBucketStats): ApexBucketStats => ({
    wins: b.wins + (won ? 1 : 0),
    total: b.total + (countAsTrade ? 1 : 0),
    pnl: Number((b.pnl + autopsy.pnl).toFixed(2)),
  });

  return {
    ofiBand: {
      ...buckets.ofiBand,
      [ofiKey]: bump(buckets.ofiBand[ofiKey]),
    },
    zBand: {
      ...buckets.zBand,
      [zKey]: bump(buckets.zBand[zKey]),
    },
    volBand: {
      ...buckets.volBand,
      [volKey]: bump(buckets.volBand[volKey]),
    },
    strategy: {
      ...buckets.strategy,
      [stratKey]: bump(buckets.strategy[stratKey]),
    },
  };
}

function updateCauseStats(
  prevStats: Record<string, ApexCauseStat>,
  autopsy: ApexAutopsyRecord
): Record<string, ApexCauseStat> {
  const id = autopsy.primaryCauseId;
  const meta = CAUSE_LABELS[id];
  const existing = prevStats[id] ?? {
    id,
    label: meta.label,
    polarity: meta.polarity,
    count: 0,
    pnl: 0,
  };
  return {
    ...prevStats,
    [id]: {
      ...existing,
      count: existing.count + 1,
      pnl: Number((existing.pnl + autopsy.pnl).toFixed(2)),
    },
  };
}

/**
 * Aplica o aprendizado de uma autópsia ao perfil adaptativo via EWMA amortecido,
 * executa verificação automática de drift e rebaixa para DRIFT_PAUSED (sticky) se degradar.
 */
export function applyAutopsyToProfile(
  profile: ApexAssetLearningProfile,
  autopsy: ApexAutopsyRecord,
  learningRate = 1.0,
  breakevenWinRate = 0.526
): ApexAssetLearningProfile {
  const clampedRate = clamp(learningRate, 0.1, 1.5);
  const nextRecentAutopsies = [autopsy, ...profile.recentAutopsies].slice(0, 40);
  const driftAssessment =
    autopsy.source === 'LIVE'
      ? evaluateProfileDrift(nextRecentAutopsies, breakevenWinRate)
      : profile.driftAssessment;

  const isAlreadyDriftPaused = profile.status === 'DRIFT_PAUSED';
  const triggeredDriftDemotion =
    autopsy.source === 'LIVE' &&
    driftAssessment?.status === 'DRIFT_DEMOTED' &&
    (profile.status === 'OOS_VALIDATED' || profile.status === 'LEARNING_LIVE');

  const shouldStayDemoted = isAlreadyDriftPaused || triggeredDriftDemotion;

  const nextOffsets = shouldStayDemoted
    ? createEmptyAdaptiveOffsets()
    : clampAdaptiveOffsets({
        ofiMinOffset:
          profile.offsets.ofiMinOffset + (autopsy.suggestedDelta.ofiMinOffset ?? 0) * clampedRate,
        zTrendMinOffset:
          profile.offsets.zTrendMinOffset +
          (autopsy.suggestedDelta.zTrendMinOffset ?? 0) * clampedRate,
        zTrendMaxOffset:
          profile.offsets.zTrendMaxOffset +
          (autopsy.suggestedDelta.zTrendMaxOffset ?? 0) * clampedRate,
        zRevertMinOffset:
          profile.offsets.zRevertMinOffset +
          (autopsy.suggestedDelta.zRevertMinOffset ?? 0) * clampedRate,
        volRatioMaxOffset:
          profile.offsets.volRatioMaxOffset +
          (autopsy.suggestedDelta.volRatioMaxOffset ?? 0) * clampedRate,
        vrEdgeMinOffset:
          profile.offsets.vrEdgeMinOffset +
          (autopsy.suggestedDelta.vrEdgeMinOffset ?? 0) * clampedRate,
      });

  const nextStatus: ApexAssetLearningProfile['status'] = shouldStayDemoted
    ? 'DRIFT_PAUSED'
    : profile.status === 'OOS_VALIDATED'
      ? 'OOS_VALIDATED'
      : hasActiveAdaptiveOffsets(nextOffsets)
        ? 'LEARNING_LIVE'
        : 'BASELINE';

  return {
    ...profile,
    status: nextStatus,
    offsets: nextOffsets,
    enabledStrategies: profile.enabledStrategies ?? createDefaultStrategyToggle(),
    featureBuckets: updateBuckets(profile.featureBuckets, autopsy),
    causeStats: updateCauseStats(profile.causeStats, autopsy),
    totalAutopsies: profile.totalAutopsies + 1,
    wins: profile.wins + (autopsy.outcome === 'WON' ? 1 : 0),
    losses: profile.losses + (autopsy.outcome === 'LOST' ? 1 : 0),
    draws: profile.draws + (autopsy.outcome === 'DRAW' ? 1 : 0),
    driftAssessment,
    recentAutopsies: nextRecentAutopsies,
    updatedAt: autopsy.timestamp,
  };
}

function collectAutopsiesFromSeries(
  symbol: string,
  series: TickData[],
  config: ApexHftConfig,
  initialBankroll: number,
  granularity: 'ticks' | '1m',
  offsets?: Partial<ApexAdaptiveOffsets>,
  enabledStrategies?: Partial<ApexStrategyToggle>,
  payoutPctOverride?: number
): {
  autopsies: ApexAutopsyRecord[];
  causeStats: Record<string, ApexCauseStat>;
  featureBuckets: ApexFeatureBuckets;
  derivedOffsets: ApexAdaptiveOffsets;
} {
  const effectivePayoutPct =
    payoutPctOverride !== undefined && Number.isFinite(payoutPctOverride)
      ? Math.max(20, Math.min(99, payoutPctOverride))
      : config.payoutPct;
  const effectivePayoutRate = Math.max(0.1, (effectivePayoutPct - config.latencyDragPct) / 100);

  const horizon = Math.max(1, Math.min(15, Math.round(config.durationTicks)));
  const lookback = 80;
  const sessionResetInterval = granularity === 'ticks' ? 600 : 240;
  const session = createEmptyApexSessionStats();
  let bankroll = initialBankroll;

  const autopsies: ApexAutopsyRecord[] = [];
  let causeStats: Record<string, ApexCauseStat> = {};
  let featureBuckets = createEmptyFeatureBuckets();
  let derivedOffsets = createEmptyAdaptiveOffsets();

  for (let i = lookback; i < series.length - horizon; i++) {
    if ((i - lookback) % sessionResetInterval === 0 && i > lookback) {
      session.sessionPnL = 0;
      session.peakPnL = 0;
      session.consecutiveLosses = 0;
      session.consecutiveWins = 0;
    }

    const windowSlice = series.slice(i - lookback, i + 1);
    const snap = analyzeMicrostructure(windowSlice, lookback + 1);
    const decision = evaluateApexSignal(snap, config, session, bankroll, offsets, {
      enabledStrategies,
      payoutPctOverride,
    });
    if (decision.direction === 'HOLD' || decision.strategy === 'NONE') continue;

    const entryPrice = series[i].price;
    const pathPrices: number[] = [];
    for (let k = 1; k <= horizon; k++) {
      pathPrices.push(series[i + k].price);
    }
    const exitPrice = pathPrices[pathPrices.length - 1];
    const { mfeBps, maeBps } = computePathExcursionsBps(entryPrice, decision.direction, pathPrices);

    const draw = exitPrice === entryPrice;
    const won =
      decision.direction === 'CALL' ? exitPrice > entryPrice : exitPrice < entryPrice;
    const pnl = draw
      ? 0
      : won
        ? Number((decision.recommendedStake * effectivePayoutRate).toFixed(2))
        : Number((-decision.recommendedStake).toFixed(2));

    bankroll = Math.max(1, bankroll + pnl);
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

    const fp = buildEntryFingerprint(
      snap,
      decision.strategy,
      decision.direction,
      decision.netExpectedValuePerDollar,
      horizon
    );

    const autopsy = runTradeAutopsy({
      id: `rep_${symbol}_${series[i].epoch}_${i}`,
      timestamp: new Date(series[i].epoch * 1000).toISOString(),
      source: 'REPLAY',
      symbol,
      entryPrice,
      exitPrice,
      pnl,
      outcome: draw ? 'DRAW' : won ? 'WON' : 'LOST',
      fingerprint: fp,
      mfeBps,
      maeBps,
    });

    autopsies.push(autopsy);
    causeStats = updateCauseStats(causeStats, autopsy);
    featureBuckets = updateBuckets(featureBuckets, autopsy);

    derivedOffsets = clampAdaptiveOffsets({
      ofiMinOffset: derivedOffsets.ofiMinOffset + (autopsy.suggestedDelta.ofiMinOffset ?? 0) * 0.65,
      zTrendMinOffset:
        derivedOffsets.zTrendMinOffset + (autopsy.suggestedDelta.zTrendMinOffset ?? 0) * 0.65,
      zTrendMaxOffset:
        derivedOffsets.zTrendMaxOffset + (autopsy.suggestedDelta.zTrendMaxOffset ?? 0) * 0.65,
      zRevertMinOffset:
        derivedOffsets.zRevertMinOffset + (autopsy.suggestedDelta.zRevertMinOffset ?? 0) * 0.65,
      volRatioMaxOffset:
        derivedOffsets.volRatioMaxOffset + (autopsy.suggestedDelta.volRatioMaxOffset ?? 0) * 0.65,
      vrEdgeMinOffset:
        derivedOffsets.vrEdgeMinOffset + (autopsy.suggestedDelta.vrEdgeMinOffset ?? 0) * 0.65,
    });

    i += horizon;
  }

  return { autopsies, causeStats, featureBuckets, derivedOffsets };
}

function scoreInSampleResult(res: ApexBacktestResult): number {
  if (res.totalTrades < 8) {
    return -999 + res.totalTrades * 2 + res.netPnL;
  }
  const ddPenalty = res.maxDrawdown * 0.45;
  const pfBonus = Math.min(2.5, res.profitFactor) * 1.5;
  const expBonus = res.expectancyPerTrade * 6;
  return res.netPnL - ddPenalty + pfBonus + expBonus;
}

/**
 * Estudo Walk-Forward 70/30 unificado (ticks reais ou velas 1m) com:
 *  - Autópsias MFE/MAE nos 70% In-Sample
 *  - Correção de múltiplos testes via Holm-Bonferroni
 *  - Priors bayesianos empíricos calibrados no In-Sample
 *  - Portão anti-overfitting às cegas nos 30% Out-of-Sample
 */
export function runSeriesWalkForwardStudy(
  symbol: string,
  rawSeries: TickData[],
  config: ApexHftConfig,
  initialBankroll = 500,
  granularity: 'ticks' | '1m' = '1m',
  options?: {
    enabledStrategies?: Partial<ApexStrategyToggle>;
    payoutPctOverride?: number;
  }
): ApexWalkForwardStudy {
  const cleanSeries = rawSeries.filter(
    (pt) => Number.isFinite(pt.price) && pt.price > 0 && Number.isFinite(pt.epoch)
  );
  const totalBars = cleanSeries.length;
  const splitIdx = Math.max(120, Math.floor(totalBars * 0.7));
  const inSampleBars = splitIdx;
  const outOfSampleBars = Math.max(0, totalBars - splitIdx);

  const inSampleSeries = cleanSeries.slice(0, splitIdx);
  // 80 pontos puramente causais antes do primeiro trade OOS (sem vazamento futuro)
  const oosSliceStart = Math.max(0, splitIdx - 80);
  const outOfSampleSeries = cleanSeries.slice(oosSliceStart);

  const btOpts = {
    granularity,
    enabledStrategies: options?.enabledStrategies,
    payoutPctOverride: options?.payoutPctOverride,
  };

  const baselineIS = runApexSeriesBacktest(
    symbol,
    inSampleSeries,
    config,
    initialBankroll,
    undefined,
    btOpts
  );
  const baselineOOS = runApexSeriesBacktest(
    symbol,
    outOfSampleSeries,
    config,
    initialBankroll,
    undefined,
    btOpts
  );

  const isForensics = collectAutopsiesFromSeries(
    symbol,
    inSampleSeries,
    config,
    initialBankroll,
    granularity,
    undefined,
    options?.enabledStrategies,
    options?.payoutPctOverride
  );

  const empiricalPriorByStrategy = computeEmpiricalPriorByStrategy(
    isForensics.featureBuckets,
    baselineIS.breakevenWinRate
  );

  const lossCounts = (id: ApexLossCauseId) => isForensics.causeStats[id]?.count ?? 0;

  const candidates: Array<{ label: string; offsets: ApexAdaptiveOffsets }> = [
    { label: 'Baseline Original', offsets: createEmptyAdaptiveOffsets() },
    { label: 'Autópsia EWMA (IS)', offsets: isForensics.derivedOffsets },
    {
      label: 'Filtro de Fluxo & Regime',
      offsets: clampAdaptiveOffsets({
        ofiMinOffset: 0.06,
        vrEdgeMinOffset: 0.03,
      }),
    },
    {
      label: 'Corte de Esticamento Tardio',
      offsets: clampAdaptiveOffsets({
        zTrendMaxOffset: -0.25,
        zTrendMinOffset: 0.08,
        ofiMinOffset: 0.04,
      }),
    },
    {
      label: 'Exaustão Estrita (Snapback)',
      offsets: clampAdaptiveOffsets({
        zRevertMinOffset: 0.25,
        vrEdgeMinOffset: 0.025,
      }),
    },
    {
      label: 'Blindagem Vol-of-Vol',
      offsets: clampAdaptiveOffsets({
        volRatioMaxOffset: -0.3,
        vrEdgeMinOffset: 0.02,
      }),
    },
    {
      label: 'Seletividade Combinada',
      offsets: clampAdaptiveOffsets({
        ofiMinOffset: lossCounts('WEAK_OFI_DRIFT') + lossCounts('ADVERSE_FROM_START') > 0 ? 0.07 : 0.03,
        zTrendMaxOffset: lossCounts('LATE_OVERSTRETCH') > 0 ? -0.28 : -0.1,
        zRevertMinOffset: lossCounts('FALSE_EXHAUSTION') > 0 ? 0.28 : 0.1,
        volRatioMaxOffset: lossCounts('VOL_EXPANSION') > 0 ? -0.32 : -0.15,
        vrEdgeMinOffset:
          lossCounts('MARGINAL_REGIME') + lossCounts('NOISY_ENTROPY') + lossCounts('EXPIRED_TOO_LATE') > 0
            ? 0.04
            : 0.015,
      }),
    },
    {
      label: 'Relaxamento Controlado',
      offsets: clampAdaptiveOffsets({
        ofiMinOffset: -0.05,
        zTrendMinOffset: -0.06,
        zRevertMinOffset: -0.1,
      }),
    },
  ];

  // Avalia candidatos somente no In-Sample (70%) e calcula p-valores para Holm-Bonferroni
  const candidateResults: ApexBacktestResult[] = [baselineIS];
  const rawPValues: number[] = [
    computeOneSidedBinomialPValue(
      baselineIS.wins,
      baselineIS.totalTrades,
      baselineIS.breakevenWinRate
    ),
  ];

  let bestCandidateIdx = 0;
  let bestISResult = baselineIS;
  let bestISScore = scoreInSampleResult(baselineIS);

  for (let i = 1; i < candidates.length; i++) {
    const res = runApexSeriesBacktest(
      symbol,
      inSampleSeries,
      config,
      initialBankroll,
      candidates[i].offsets,
      btOpts
    );
    candidateResults.push(res);
    rawPValues.push(
      computeOneSidedBinomialPValue(res.wins, res.totalTrades, res.breakevenWinRate)
    );
    const score = scoreInSampleResult(res);
    if (score > bestISScore) {
      bestISScore = score;
      bestISResult = res;
      bestCandidateIdx = i;
    }
  }

  const holmAdjusted = applyHolmBonferroni(rawPValues);
  const bestCandidate = candidates[bestCandidateIdx];
  const binomialPValue = rawPValues[bestCandidateIdx];
  const holmAdjustedPValue = holmAdjusted[bestCandidateIdx];

  // Prova Real às cegas no Out-of-Sample (30%)
  const adaptiveOOS = hasActiveAdaptiveOffsets(bestCandidate.offsets)
    ? runApexSeriesBacktest(
        symbol,
        outOfSampleSeries,
        config,
        initialBankroll,
        bestCandidate.offsets,
        btOpts
      )
    : baselineOOS;

  // Portão Anti-Overfitting + Significância Holm-Bonferroni moderada
  const isDifferent = hasActiveAdaptiveOffsets(bestCandidate.offsets);
  const enoughOOSTrades = adaptiveOOS.totalTrades >= 5;
  const ddSafe = adaptiveOOS.maxDrawdown <= baselineOOS.maxDrawdown * 1.15 + 2.5;
  const pnlBeat = adaptiveOOS.netPnL > baselineOOS.netPnL + 0.01;
  const ddBeat =
    adaptiveOOS.netPnL >= baselineOOS.netPnL - 0.01 &&
    adaptiveOOS.maxDrawdown < baselineOOS.maxDrawdown - 0.5;
  const expBeat =
    baselineOOS.totalTrades >= 8 &&
    adaptiveOOS.expectancyPerTrade > baselineOOS.expectancyPerTrade + 0.05 &&
    adaptiveOOS.netPnL >= baselineOOS.netPnL - 0.5;

  const oosBeat = pnlBeat || ddBeat || expBeat;
  const holmOk = holmAdjustedPValue <= 0.35 || adaptiveOOS.wilsonLower95 >= adaptiveOOS.breakevenWinRate - 0.03;
  const promoted = Boolean(isDifferent && enoughOOSTrades && ddSafe && oosBeat && holmOk);

  let promotionReason = '';
  if (!isDifferent) {
    promotionReason =
      'Baseline original obteve o melhor equilíbrio no treino (70%). Nenhum ajuste desnecessário aplicado.';
  } else if (!enoughOOSTrades) {
    promotionReason = `Ajuste "${bestCandidate.label}" gerou apenas ${adaptiveOOS.totalTrades} trades fora da amostra (mín. 5). Baseline mantido por segurança.`;
  } else if (!ddSafe) {
    promotionReason = `Ajuste "${bestCandidate.label}" aumentou o drawdown fora da amostra ($${adaptiveOOS.maxDrawdown.toFixed(2)} vs $${baselineOOS.maxDrawdown.toFixed(2)}). Rejeitado contra overfitting.`;
  } else if (oosBeat && !holmOk) {
    promotionReason = `Holm-Bonferroni: "${bestCandidate.label}" superou no OOS, mas p-valor ajustado (${holmAdjustedPValue.toFixed(2)}) entre ${candidates.length} testes ainda sugere risco de acaso.`;
  } else if (promoted) {
    const deltaPnL = adaptiveOOS.netPnL - baselineOOS.netPnL;
    promotionReason = `Promovido: "${bestCandidate.label}" validou nas 30% barras inéditas (P&L ${deltaPnL >= 0 ? '+' : ''}$${deltaPnL.toFixed(2)}, DD $${adaptiveOOS.maxDrawdown.toFixed(2)}, pHolm ${holmAdjustedPValue.toFixed(2)}).`;
  } else {
    promotionReason = `Anti-overfitting: "${bestCandidate.label}" foi bem no treino (70%), mas não superou o Baseline nas 30% barras inéditas ($${adaptiveOOS.netPnL.toFixed(2)} vs $${baselineOOS.netPnL.toFixed(2)}). Baseline preservado.`;
  }

  return {
    symbol,
    granularity,
    analyzedAt: new Date().toISOString(),
    totalBars,
    inSampleBars,
    outOfSampleBars,
    promoted,
    promotionReason,
    binomialPValue,
    holmAdjustedPValue,
    multipleTestsCount: candidates.length,
    empiricalPriorByStrategy,
    baselineIS,
    adaptiveIS: bestISResult,
    baselineOOS,
    adaptiveOOS,
    candidateOffsets: promoted ? bestCandidate.offsets : createEmptyAdaptiveOffsets(),
    candidateLabel: promoted ? bestCandidate.label : 'Baseline Original (Protegido)',
    causeStats: isForensics.causeStats,
    featureBuckets: isForensics.featureBuckets,
    autopsiesSample: isForensics.autopsies.slice(-24).reverse(),
  };
}

/**
 * Wrapper compatível para Estudo Walk-Forward 70/30 sobre velas 1m da Deriv.
 */
export function runAdaptiveWalkForwardStudy(
  symbol: string,
  candles: CandleData[],
  config: ApexHftConfig,
  initialBankroll = 500,
  options?: {
    enabledStrategies?: Partial<ApexStrategyToggle>;
    payoutPctOverride?: number;
  }
): ApexWalkForwardStudy {
  const series: TickData[] = candles
    .filter((c) => Number.isFinite(c.close) && c.close > 0)
    .map((c) => ({ epoch: c.epoch, price: c.close }));
  return runSeriesWalkForwardStudy(symbol, series, config, initialBankroll, '1m', options);
}

/**
 * Estudo Walk-Forward 70/30 fiel sobre ticks reais da Deriv.
 */
export function runAdaptiveTickWalkForwardStudy(
  symbol: string,
  ticks: TickData[],
  config: ApexHftConfig,
  initialBankroll = 500,
  options?: {
    enabledStrategies?: Partial<ApexStrategyToggle>;
    payoutPctOverride?: number;
  }
): ApexWalkForwardStudy {
  return runSeriesWalkForwardStudy(symbol, ticks, config, initialBankroll, 'ticks', options);
}

export { computeWilsonLowerBound };
