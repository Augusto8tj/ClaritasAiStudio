// /src/features/trading/services/apex-adaptive-engine.ts
// Motor de Autópsia Pós-Trade (Win/Loss Forensics) & Auto-Regulação Bayesiana
// com MFE/MAE, Holm-Bonferroni, Detecção de Drift (auto-rebaixamento sticky),
// Priors Empíricos e Validação Walk-Forward 70/30 (ticks reais ou velas 1m).

import type { CandleData, TickData } from '@/lib/types';
import {
  analyzeMicrostructure,
  buildEntryFingerprint,
  classifyApexAssetClass,
  computeMicrostructureDistribution,
  computePathExcursionsBps,
  computeWilsonLowerBound,
  createEmptyApexSessionStats,
  evaluateApexSignal,
  formatApexDuration,
  formatSecondsAsDurationPair,
  getUtcSessionFromEpoch,
  precomputeSeriesSnapshots,
  resampleSeriesForHorizon,
  runApexSeriesBacktest,
  type ApexAdaptiveOffsets,
  type ApexAssetClass,
  type ApexBacktestResult,
  type ApexDirectionToggle,
  type ApexDurationUnit,
  type ApexEntryFingerprint,
  type ApexHftConfig,
  type ApexMicrostructureDistribution,
  type ApexProfile,
  type ApexRegime,
  type ApexStrategyId,
  type ApexStrategyToggle,
  type ApexUtcSession,
  type MicrostructureSnapshot,
} from '@/features/trading/services/apex-hft-engine';

export type ApexWinCauseId =
  | 'ALIGNED_IMPULSE'
  | 'STRONG_OFI_CONVICTION'
  | 'CLEAN_EXHAUSTION'
  | 'CALM_REGIME_WIN'
  | 'DISCIPLINED_EDGE_WIN';

export type ApexLossCauseId =
  | 'SLIPPAGE_EXECUTION_LOSS'
  | 'COMPRESSED_VOL_TRAP'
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
  direction?: Record<'CALL' | 'PUT', ApexBucketStats>;
  utcSession: Record<ApexUtcSession, ApexBucketStats>;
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

export interface ApexWalkForwardCandidateSummary {
  label: string;
  isTrades: number;
  isWins: number;
  isWinRate: number;
  isPnL: number;
  oosTrades?: number;
  oosWins?: number;
  oosWinRate?: number;
  oosPnL?: number;
  oosMaxDrawdown?: number;
  durationLabel: string;
  enabledStrategies: ApexStrategyToggle;
  selectedAsBest: boolean;
  promoted: boolean;
  rejectionReason?: string;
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
  batchHolmAdjustedPValue?: number;
  batchMultipleTestsCount?: number;
  recommendedStrategies?: ApexStrategyToggle;
  autoDisabledStrategy?: Exclude<ApexStrategyId, 'NONE'> | null;
  recommendedDirections?: ApexDirectionToggle;
  autoDisabledDirection?: 'CALL' | 'PUT' | null;
  recommendedDurationTicks?: number;
  recommendedDurationUnit?: ApexDurationUnit;
  recommendedDurationValue?: number;
  baselineDurationUnit?: ApexDurationUnit;
  baselineDurationValue?: number;
  recommendedBlockedUtcSessions?: ApexUtcSession[];
  portfolioScore?: number;
  allocationMultiplier?: number;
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
  microstructureProfile?: ApexMicrostructureDistribution;
  evaluatedCandidates?: ApexWalkForwardCandidateSummary[];
  /** Veredito v8.2 de viabilidade OOS para auto-desarme e triagem de mercados reais */
  viabilityStatus?: 'VIABLE_OOS' | 'MARGINAL' | 'NO_EDGE_DISARM';
  /** Quantas barras foram filtradas pela janela de rollover NY 17h ET (Forex/Ouro) */
  rolloverBarsExcluded?: number;
}

export interface ApexAssetLearningProfile {
  symbol: string;
  status: 'BASELINE' | 'LEARNING_LIVE' | 'OOS_VALIDATED' | 'DRIFT_PAUSED';
  offsets: ApexAdaptiveOffsets;
  enabledStrategies: ApexStrategyToggle;
  enabledDirections?: ApexDirectionToggle;
  optimalDurationTicks?: number;
  optimalDurationUnit?: ApexDurationUnit;
  optimalDurationValue?: number;
  blockedUtcSessions?: ApexUtcSession[];
  portfolioScore?: number;
  allocationMultiplier?: number;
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
  zRevertMinOffset: { min: -0.1, max: 0.2, label: '|Z| Rev. Mín.', unit: 'σ' },
  volRatioMaxOffset: { min: -0.45, max: 0.1, label: 'Vol-of-Vol Máx.', unit: 'x' },
  vrEdgeMinOffset: { min: -0.02, max: 0.08, label: 'Borda VR4', unit: '' },
};

const CAUSE_LABELS: Record<ApexCauseId, { label: string; polarity: 'WIN' | 'LOSS' | 'DRAW' }> = {
  ALIGNED_IMPULSE: { label: 'Impulso Alinhado', polarity: 'WIN' },
  STRONG_OFI_CONVICTION: { label: 'Fluxo OFI Forte', polarity: 'WIN' },
  CLEAN_EXHAUSTION: { label: 'Exaustão Limpa', polarity: 'WIN' },
  CALM_REGIME_WIN: { label: 'Volatilidade Equilibrada', polarity: 'WIN' },
  DISCIPLINED_EDGE_WIN: { label: 'Edge Estatístico', polarity: 'WIN' },
  SLIPPAGE_EXECUTION_LOSS: { label: 'Slippage / Latência Exec.', polarity: 'LOSS' },
  COMPRESSED_VOL_TRAP: { label: 'Volatilidade Comprimida', polarity: 'LOSS' },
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
  // Rodada 4: Snapback Reversivo ativo por padrão; Impulso só ativa se promovido no Walk-Forward OOS (ou via toggle manual)
  return {
    IMPULSE_CONTINUATION: false,
    SNAPBACK_REVERSION: true,
  };
}

export function createDefaultDirectionToggle(): ApexDirectionToggle {
  return {
    CALL: true,
    PUT: true,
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
    direction: {
      CALL: emptyBucket(),
      PUT: emptyBucket(),
    },
    utcSession: {
      ASIA: emptyBucket(),
      LONDON: emptyBucket(),
      NY_OVERLAP: emptyBucket(),
      OFF_HOURS: emptyBucket(),
    },
  };
}

export function createEmptyAssetLearningProfile(symbol: string): ApexAssetLearningProfile {
  return {
    symbol,
    status: 'BASELINE',
    offsets: createEmptyAdaptiveOffsets(),
    enabledStrategies: createDefaultStrategyToggle(),
    enabledDirections: createDefaultDirectionToggle(),
    optimalDurationTicks: undefined,
    blockedUtcSessions: [],
    portfolioScore: 50,
    allocationMultiplier: 1.0,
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

function normalizeWalkForwardStudy(
  symbol: string,
  raw?: Partial<ApexWalkForwardStudy> | null
): ApexWalkForwardStudy | null {
  if (!raw || typeof raw !== 'object' || !raw.baselineOOS || !raw.adaptiveOOS) {
    return null;
  }
  const multipleTestsCount =
    typeof raw.multipleTestsCount === 'number' &&
    Number.isFinite(raw.multipleTestsCount) &&
    raw.multipleTestsCount > 0
      ? raw.multipleTestsCount
      : 8;
  const fallbackP =
    raw.adaptiveIS &&
    typeof raw.adaptiveIS.wins === 'number' &&
    typeof raw.adaptiveIS.totalTrades === 'number' &&
    typeof raw.adaptiveIS.breakevenWinRate === 'number'
      ? computeOneSidedBinomialPValue(
          raw.adaptiveIS.wins,
          raw.adaptiveIS.totalTrades,
          raw.adaptiveIS.breakevenWinRate
        )
      : 1;
  const binomialPValue =
    typeof raw.binomialPValue === 'number' && Number.isFinite(raw.binomialPValue)
      ? raw.binomialPValue
      : fallbackP;
  const holmAdjustedPValue =
    typeof raw.holmAdjustedPValue === 'number' && Number.isFinite(raw.holmAdjustedPValue)
      ? raw.holmAdjustedPValue
      : Math.min(1, binomialPValue * multipleTestsCount);

  return {
    symbol: raw.symbol ?? symbol,
    granularity: raw.granularity === 'ticks' ? 'ticks' : '1m',
    analyzedAt: raw.analyzedAt ?? new Date(0).toISOString(),
    totalBars: typeof raw.totalBars === 'number' && Number.isFinite(raw.totalBars) ? raw.totalBars : 0,
    inSampleBars:
      typeof raw.inSampleBars === 'number' && Number.isFinite(raw.inSampleBars) ? raw.inSampleBars : 0,
    outOfSampleBars:
      typeof raw.outOfSampleBars === 'number' && Number.isFinite(raw.outOfSampleBars)
        ? raw.outOfSampleBars
        : 0,
    promoted: Boolean(raw.promoted),
    promotionReason: typeof raw.promotionReason === 'string' ? raw.promotionReason : '',
    binomialPValue,
    holmAdjustedPValue,
    multipleTestsCount,
    batchHolmAdjustedPValue:
      typeof raw.batchHolmAdjustedPValue === 'number' &&
      Number.isFinite(raw.batchHolmAdjustedPValue)
        ? raw.batchHolmAdjustedPValue
        : undefined,
    batchMultipleTestsCount:
      typeof raw.batchMultipleTestsCount === 'number' &&
      Number.isFinite(raw.batchMultipleTestsCount)
        ? raw.batchMultipleTestsCount
        : undefined,
    recommendedStrategies: raw.recommendedStrategies
      ? {
          IMPULSE_CONTINUATION: raw.recommendedStrategies.IMPULSE_CONTINUATION ?? true,
          SNAPBACK_REVERSION: raw.recommendedStrategies.SNAPBACK_REVERSION ?? true,
        }
      : undefined,
    autoDisabledStrategy: raw.autoDisabledStrategy ?? null,
    recommendedDirections: raw.recommendedDirections
      ? {
          CALL: raw.recommendedDirections.CALL ?? true,
          PUT: raw.recommendedDirections.PUT ?? true,
        }
      : undefined,
    autoDisabledDirection: raw.autoDisabledDirection ?? null,
    recommendedDurationTicks:
      typeof raw.recommendedDurationTicks === 'number' &&
      Number.isFinite(raw.recommendedDurationTicks) &&
      raw.recommendedDurationTicks >= 1
        ? Math.round(raw.recommendedDurationTicks)
        : undefined,
    recommendedDurationUnit:
      raw.recommendedDurationUnit === 't' ||
      raw.recommendedDurationUnit === 's' ||
      raw.recommendedDurationUnit === 'm'
        ? raw.recommendedDurationUnit
        : undefined,
    recommendedDurationValue:
      typeof raw.recommendedDurationValue === 'number' &&
      Number.isFinite(raw.recommendedDurationValue) &&
      raw.recommendedDurationValue >= 1
        ? Math.round(raw.recommendedDurationValue)
        : undefined,
    baselineDurationUnit:
      raw.baselineDurationUnit === 't' ||
      raw.baselineDurationUnit === 's' ||
      raw.baselineDurationUnit === 'm'
        ? raw.baselineDurationUnit
        : undefined,
    baselineDurationValue:
      typeof raw.baselineDurationValue === 'number' &&
      Number.isFinite(raw.baselineDurationValue) &&
      raw.baselineDurationValue >= 1
        ? Math.round(raw.baselineDurationValue)
        : undefined,
    recommendedBlockedUtcSessions: Array.isArray(raw.recommendedBlockedUtcSessions)
      ? raw.recommendedBlockedUtcSessions
      : [],
    portfolioScore:
      typeof raw.portfolioScore === 'number' && Number.isFinite(raw.portfolioScore)
        ? Math.round(clamp(raw.portfolioScore, 0, 100))
        : undefined,
    allocationMultiplier:
      typeof raw.allocationMultiplier === 'number' && Number.isFinite(raw.allocationMultiplier)
        ? Number(clamp(raw.allocationMultiplier, 0.5, 1.25).toFixed(2))
        : undefined,
    empiricalPriorByStrategy: raw.empiricalPriorByStrategy ?? {},
    baselineIS: raw.baselineIS ?? raw.baselineOOS,
    adaptiveIS: raw.adaptiveIS ?? raw.adaptiveOOS,
    baselineOOS: raw.baselineOOS,
    adaptiveOOS: raw.adaptiveOOS,
    candidateOffsets: clampAdaptiveOffsets(raw.candidateOffsets),
    candidateLabel: typeof raw.candidateLabel === 'string' ? raw.candidateLabel : 'Baseline',
    causeStats: raw.causeStats ?? {},
    featureBuckets: {
      ...createEmptyFeatureBuckets(),
      ...(raw.featureBuckets ?? {}),
      direction: {
        ...createEmptyFeatureBuckets().direction!,
        ...(raw.featureBuckets?.direction ?? {}),
      },
      utcSession: {
        ...createEmptyFeatureBuckets().utcSession,
        ...(raw.featureBuckets?.utcSession ?? {}),
      },
    },
    autopsiesSample: Array.isArray(raw.autopsiesSample) ? raw.autopsiesSample : [],
    microstructureProfile:
      raw.microstructureProfile && typeof raw.microstructureProfile === 'object'
        ? raw.microstructureProfile
        : undefined,
    evaluatedCandidates: Array.isArray(raw.evaluatedCandidates)
      ? raw.evaluatedCandidates
      : undefined,
    viabilityStatus:
      raw.viabilityStatus === 'VIABLE_OOS' ||
      raw.viabilityStatus === 'MARGINAL' ||
      raw.viabilityStatus === 'NO_EDGE_DISARM'
        ? raw.viabilityStatus
        : undefined,
    rolloverBarsExcluded:
      typeof raw.rolloverBarsExcluded === 'number' && Number.isFinite(raw.rolloverBarsExcluded)
        ? Math.max(0, Math.round(raw.rolloverBarsExcluded))
        : undefined,
  };
}

/**
 * Normaliza perfis persistidos antigos (v1/v2) garantindo novos campos obrigatórios.
 */
export function normalizeLearningProfile(
  symbol: string,
  raw?: Partial<ApexAssetLearningProfile> | null
): ApexAssetLearningProfile {
  if (!raw || typeof raw !== 'object') {
    return createEmptyAssetLearningProfile(symbol);
  }
  const emptyBuckets = createEmptyFeatureBuckets();
  const rawBuckets = raw.featureBuckets;
  const featureBuckets: ApexFeatureBuckets = {
    ofiBand: { ...emptyBuckets.ofiBand, ...(rawBuckets?.ofiBand ?? {}) },
    zBand: { ...emptyBuckets.zBand, ...(rawBuckets?.zBand ?? {}) },
    volBand: { ...emptyBuckets.volBand, ...(rawBuckets?.volBand ?? {}) },
    strategy: { ...emptyBuckets.strategy, ...(rawBuckets?.strategy ?? {}) },
    direction: { ...emptyBuckets.direction!, ...(rawBuckets?.direction ?? {}) },
    utcSession: { ...emptyBuckets.utcSession, ...(rawBuckets?.utcSession ?? {}) },
  };
  const normalizedStudy = normalizeWalkForwardStudy(symbol, raw.lastStudy);
  const baseProfile: ApexAssetLearningProfile = {
    symbol,
    status:
      raw.status === 'OOS_VALIDATED' ||
      raw.status === 'LEARNING_LIVE' ||
      raw.status === 'DRIFT_PAUSED'
        ? raw.status
        : 'BASELINE',
    offsets: clampAdaptiveOffsets(raw.offsets),
    enabledStrategies: {
      IMPULSE_CONTINUATION: raw.enabledStrategies?.IMPULSE_CONTINUATION ?? false,
      SNAPBACK_REVERSION: raw.enabledStrategies?.SNAPBACK_REVERSION ?? true,
    },
    enabledDirections: {
      CALL: raw.enabledDirections?.CALL ?? true,
      PUT: raw.enabledDirections?.PUT ?? true,
    },
    optimalDurationTicks:
      typeof raw.optimalDurationTicks === 'number' &&
      Number.isFinite(raw.optimalDurationTicks) &&
      raw.optimalDurationTicks >= 1
        ? Math.round(raw.optimalDurationTicks)
        : normalizedStudy?.recommendedDurationTicks,
    optimalDurationUnit:
      raw.optimalDurationUnit === 't' ||
      raw.optimalDurationUnit === 's' ||
      raw.optimalDurationUnit === 'm'
        ? raw.optimalDurationUnit
        : normalizedStudy?.recommendedDurationUnit,
    optimalDurationValue:
      typeof raw.optimalDurationValue === 'number' &&
      Number.isFinite(raw.optimalDurationValue) &&
      raw.optimalDurationValue >= 1
        ? Math.round(raw.optimalDurationValue)
        : normalizedStudy?.recommendedDurationValue,
    blockedUtcSessions: Array.isArray(raw.blockedUtcSessions)
      ? raw.blockedUtcSessions
      : normalizedStudy?.recommendedBlockedUtcSessions ?? [],
    portfolioScore:
      typeof raw.portfolioScore === 'number' && Number.isFinite(raw.portfolioScore)
        ? Math.round(clamp(raw.portfolioScore, 0, 100))
        : normalizedStudy?.portfolioScore,
    allocationMultiplier:
      typeof raw.allocationMultiplier === 'number' && Number.isFinite(raw.allocationMultiplier)
        ? Number(clamp(raw.allocationMultiplier, 0.5, 1.25).toFixed(2))
        : normalizedStudy?.allocationMultiplier,
    empiricalPriorByStrategy: raw.empiricalPriorByStrategy,
    featureBuckets,
    causeStats: raw.causeStats ?? {},
    totalAutopsies: Number.isFinite(raw.totalAutopsies) ? (raw.totalAutopsies as number) : 0,
    wins: Number.isFinite(raw.wins) ? (raw.wins as number) : 0,
    losses: Number.isFinite(raw.losses) ? (raw.losses as number) : 0,
    draws: Number.isFinite(raw.draws) ? (raw.draws as number) : 0,
    lastStudy: normalizedStudy,
    driftAssessment: raw.driftAssessment ?? null,
    recentAutopsies: Array.isArray(raw.recentAutopsies)
      ? raw.recentAutopsies
          .filter((a): a is ApexAutopsyRecord => Boolean(a && typeof a === 'object' && a.fingerprint))
          .map((a) => ({
            ...a,
            secondaryCauseLabels: Array.isArray(a.secondaryCauseLabels)
              ? a.secondaryCauseLabels
              : [],
          }))
      : [],
    updatedAt: raw.updatedAt ?? null,
  };

  if (baseProfile.portfolioScore === undefined || baseProfile.allocationMultiplier === undefined) {
    const computed = computePortfolioAllocationFactor(baseProfile, true);
    baseProfile.portfolioScore = computed.portfolioScore;
    baseProfile.allocationMultiplier = computed.allocationMultiplier;
  }

  return baseProfile;
}

export interface ApexPortfolioAllocationResult {
  portfolioScore: number;
  allocationMultiplier: number;
  tierLabel: string;
}

/**
 * Calcula o Score de Portfólio OOS (0..100) e o multiplicador automático de stake (0.50x..1.25x)
 * combinando Profit Factor OOS, Expectativa OOS, limite inferior de Wilson, promoção Holm e ausência de drift.
 */
export function computePortfolioAllocationFactor(
  profile: Partial<ApexAssetLearningProfile> | null | undefined,
  enabled = true
): ApexPortfolioAllocationResult {
  if (
    profile?.status === 'DRIFT_PAUSED' ||
    profile?.driftAssessment?.status === 'DRIFT_DEMOTED'
  ) {
    return {
      portfolioScore: 22,
      allocationMultiplier: enabled ? 0.5 : 1.0,
      tierLabel: 'Drift (0.50x)',
    };
  }

  if (profile?.driftAssessment?.status === 'DRIFT_WARNING') {
    return {
      portfolioScore: 44,
      allocationMultiplier: enabled ? 0.65 : 1.0,
      tierLabel: 'Cautela (0.65x)',
    };
  }

  const study = profile?.lastStudy;
  if (!study) {
    return {
      portfolioScore: 45,
      allocationMultiplier: enabled ? 0.5 : 1.0,
      tierLabel: enabled ? 'Sem Estudo (0.50x)' : 'Fixo (1.00x)',
    };
  }

  const oos = study.promoted ? study.adaptiveOOS : study.baselineOOS;
  const sampleScale = oos.totalTrades >= 6 ? 1 : Math.max(0.25, oos.totalTrades / 6);
  const pfCapped = Math.min(2.6, Number.isFinite(oos.profitFactor) ? oos.profitFactor : 0);
  const pfDelta = clamp((pfCapped - 1.0) * 30 * sampleScale, -24, 30);
  const expDelta = clamp(oos.expectancyPerTrade * 24 * sampleScale, -16, 16);
  const wilsonDelta = clamp((oos.wilsonLower95 - oos.breakevenWinRate) * 110 * sampleScale, -14, 14);
  const promoBonus = study.promoted ? 8 : 0;
  const lowSamplePenalty = oos.totalTrades < 5 ? -10 : 0;

  const portfolioScore = Math.round(
    clamp(48 + pfDelta + expDelta + wilsonDelta + promoBonus + lowSamplePenalty, 0, 100)
  );

  let rawMultiplier = 0.5;
  let tierLabel = 'Base OOS-Pendente (0.50x)';

  // Multiplicadores >= 1.0x são ESTRITAMENTE exclusivos de ativos promovidos no OOS com amostra real (>= 5 trades).
  // Ativos não promovidos ou com amostra insuficiente ficam travados em 0.50x (evita stake invertida em ruído).
  if (study.promoted && oos.totalTrades >= 5) {
    if (portfolioScore >= 80 && oos.profitFactor >= 1.3) {
      rawMultiplier = 1.25;
      tierLabel = 'Elite (1.25x)';
    } else if (portfolioScore >= 68 && oos.profitFactor >= 1.15) {
      rawMultiplier = 1.15;
      tierLabel = 'Forte (1.15x)';
    } else if (portfolioScore >= 58 && oos.profitFactor >= 1.05) {
      rawMultiplier = 1.05;
      tierLabel = 'Sólido (1.05x)';
    } else if (portfolioScore >= 46) {
      rawMultiplier = 1.0;
      tierLabel = 'Neutro OOS (1.00x)';
    } else if (portfolioScore >= 34) {
      rawMultiplier = 0.75;
      tierLabel = 'Reduzido (0.75x)';
    } else {
      rawMultiplier = 0.5;
      tierLabel = 'Defensivo (0.50x)';
    }
  } else {
    rawMultiplier = 0.5;
    tierLabel = oos.totalTrades < 5 ? 'Amostra OOS Baixa (0.50x)' : 'OOS-Pendente (0.50x)';
  }

  return {
    portfolioScore,
    allocationMultiplier: enabled ? rawMultiplier : 1.0,
    tierLabel: enabled ? tierLabel : 'Fixo (1.00x)',
  };
}

/**
 * Pontuação composta determinística para ranquear ativos no Scanner Top 8 da Corretora.
 * Recompensa edge OOS real, Profit Factor, promoção Holm-Bonferroni e amostra consistente.
 */
export function scoreWalkForwardCandidateForRanking(study: ApexWalkForwardStudy): number {
  const oos = study.promoted ? study.adaptiveOOS : study.baselineOOS;
  const isRes = study.promoted ? study.adaptiveIS : study.baselineIS;
  const alloc = computePortfolioAllocationFactor(
    {
      status: study.promoted ? 'OOS_VALIDATED' : 'BASELINE',
      lastStudy: study,
    },
    true
  );

  if (oos.totalTrades < 4) {
    return Number((-60 + oos.totalTrades * 6 + clamp(oos.netPnL, -10, 10)).toFixed(2));
  }

  const pfScore = clamp(oos.profitFactor, 0, 3.0) * 14;
  const pnlScore = clamp(oos.netPnL, -25, 45) * 0.75;
  const wrEdge = clamp((oos.winRate - oos.breakevenWinRate) * 70, -18, 18);
  const wilsonEdge = clamp((oos.wilsonLower95 - oos.breakevenWinRate) * 60, -12, 12);
  const promoBonus = study.promoted ? 12 : 0;
  const verdictBonus = oos.verdict === 'EDGE_DETECTADO' ? 10 : oos.verdict === 'SEM_EDGE_LIQUIDO' ? -4 : -8;
  const isConsistency = clamp(Math.min(2.5, isRes.profitFactor) - 1.0, -0.5, 1.2) * 5;
  const ddPenalty = clamp(oos.maxDrawdown, 0, 30) * 0.35;

  return Number(
    (
      alloc.portfolioScore * 0.65 +
      pfScore +
      pnlScore +
      wrEdge +
      wilsonEdge +
      promoBonus +
      verdictBonus +
      isConsistency -
      ddPenalty
    ).toFixed(2)
  );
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
  offsets?: Partial<ApexAdaptiveOffsets>,
  droughtRelaxFactor = 0
) {
  const safe = clampAdaptiveOffsets(offsets);
  const relax = clamp(droughtRelaxFactor, 0, 1);
  // v8.1: Sincronizado 1:1 com evaluateApexSignal
  const baseOfi = (profile === 'aggressive' ? 0.4 : 0.44) - relax * 0.05;
  const impulseOfiMax = profile === 'aggressive' ? 0.86 : 0.82;
  const baseZMin = (profile === 'aggressive' ? 0.78 : 0.84) - relax * 0.08;
  const baseZMax = (profile === 'aggressive' ? 2.25 : 2.05) + relax * 0.12;
  const baseZRev = (profile === 'aggressive' ? 1.68 : 1.76) - relax * 0.08;
  const zRevertMax = profile === 'aggressive' ? 2.55 : 2.42;
  const snapbackOfiMin = Number(
    clamp((profile === 'aggressive' ? 0.14 : 0.18) - relax * 0.04, 0.12, 0.22).toFixed(2)
  );
  const snapbackOfiMax = profile === 'aggressive' ? 0.46 : 0.42;
  const baseVol = (profile === 'aggressive' ? 1.75 : 1.6) + relax * 0.12;
  const baseVrTrend = (profile === 'aggressive' ? 1.12 : 1.14) - relax * 0.025;
  const volMin = Number(
    clamp((profile === 'aggressive' ? 0.74 : 0.78) - relax * 0.04, 0.72, 0.86).toFixed(2)
  );
  const entropyMax = Number(
    clamp((profile === 'aggressive' ? 0.985 : 0.975) + relax * 0.01, 0.94, 0.99).toFixed(3)
  );
  const snapbackLag1Max = Number((profile === 'aggressive' ? -0.06 : -0.1).toFixed(2));
  const snapbackEntropyMax = profile === 'aggressive' ? 0.996 : 0.99;

  const ofiMin = Number(clamp(baseOfi + safe.ofiMinOffset, 0.3, 0.74).toFixed(2));
  const zTrendMin = Number(clamp(baseZMin + safe.zTrendMinOffset, 0.65, 1.45).toFixed(2));
  const zTrendMax = Number(
    clamp(baseZMax + safe.zTrendMaxOffset, Math.max(zTrendMin + 0.35, 1.55), 2.75).toFixed(2)
  );
  const zRevertMin = Number(clamp(baseZRev + safe.zRevertMinOffset, 1.62, 2.18).toFixed(2));
  const volMax = Number(clamp(baseVol + safe.volRatioMaxOffset, 1.25, 1.88).toFixed(2));
  const vrTrendFloor = Number(clamp(baseVrTrend + safe.vrEdgeMinOffset, 1.09, 1.3).toFixed(2));
  const vrRevertCeiling = Number(
    (
      profile === 'aggressive'
        ? clamp(0.82 - safe.vrEdgeMinOffset, 0.72, 0.84)
        : clamp(0.78 - safe.vrEdgeMinOffset, 0.68, 0.78)
    ).toFixed(2)
  );

  return {
    ofiMin,
    impulseOfiMax,
    zTrendMin,
    zTrendMax,
    zRevertMin,
    zRevertMax,
    snapbackOfiMin,
    snapbackOfiMax,
    volMin,
    volMax,
    entropyMax,
    snapbackEntropyMax,
    vrTrendFloor,
    vrRevertCeiling,
    snapbackLag1Max,
  };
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
  shadowMirrorWon?: boolean;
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
    shadowMirrorWon,
  } = params;

  const absOfi = Math.abs(fingerprint.ofiScore);
  const absZ = Math.abs(fingerprint.zStretch);
  const vrTrendMargin = fingerprint.vr4 - 1.12;
  const vrRevertMargin = 0.88 - fingerprint.vr4;
  const durationLabel = formatApexDuration(
    fingerprint.durationTicks,
    fingerprint.durationUnit ?? 't'
  );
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
    lesson = `Fechamento idêntico à entrada (${entryPrice.toFixed(5)}). Sem viés líquido na janela de ${durationLabel}.`;
    suggestedDelta = {};
  } else if (outcome === 'WON') {
    // Vitórias NUNCA afrouxam limiares (evita auto-sabotagem da seletividade após sequências vencedoras).
    // Elas atribuem a qualidade do acerto e preservam os parâmetros que geraram o edge.
    if (fingerprint.strategy === 'IMPULSE_CONTINUATION') {
      if (absOfi >= 0.62 && fingerprint.vr4 >= 1.18) {
        primaryCauseId = 'STRONG_OFI_CONVICTION';
        lesson = `Fluxo firme (|OFI|=${absOfi.toFixed(2)}) com persistência sólida (VR4=${fingerprint.vr4.toFixed(2)}). Limiares preservados para manter a seletividade.`;
      } else if (absZ >= 1.05 && absZ <= 1.9 && fingerprint.volRatio >= 0.85 && fingerprint.volRatio <= 1.35) {
        primaryCauseId = 'ALIGNED_IMPULSE';
        lesson = `Entrada em zona elástica saudável (|Z|=${absZ.toFixed(2)}, Vol=${fingerprint.volRatio.toFixed(2)}x). Estrutura confirmou continuação sem afrouxar filtros.`;
      } else if (fingerprint.volRatio >= 0.85 && fingerprint.volRatio <= 1.15) {
        primaryCauseId = 'CALM_REGIME_WIN';
        lesson = `Volatilidade ativa equilibrada (Vol=${fingerprint.volRatio.toFixed(2)}x) preservou a direção até a expiração (${durationLabel}).`;
      } else {
        primaryCauseId = 'DISCIPLINED_EDGE_WIN';
        lesson = `Impulso validado (VR4=${fingerprint.vr4.toFixed(2)}, |OFI|=${absOfi.toFixed(2)}) venceu após custo de latência.`;
      }
    } else {
      if (absZ >= 2.05 && fingerprint.vr4 <= 0.82) {
        primaryCauseId = 'CLEAN_EXHAUSTION';
        lesson = `Snapback limpo em esticamento real (|Z|=${absZ.toFixed(2)}, VR4=${fingerprint.vr4.toFixed(2)}). Exigência de esticamento preservada.`;
      } else if (fingerprint.volRatio >= 0.85 && fingerprint.volRatio <= 1.15) {
        primaryCauseId = 'CALM_REGIME_WIN';
        lesson = `Reversão capturada em volatilidade ativa equilibrada (Vol=${fingerprint.volRatio.toFixed(2)}x).`;
      } else {
        primaryCauseId = 'DISCIPLINED_EDGE_WIN';
        lesson = `Reversão elástica (|Z|=${absZ.toFixed(2)}, VR4=${fingerprint.vr4.toFixed(2)}) confirmou vantagem líquida.`;
      }
    }
    suggestedDelta = {};
    if (maeBps !== undefined && maeBps < -3) {
      secondaryCauseLabels.push(`Calor MAE ${maeBps.toFixed(1)}bps`);
    }
    if (fingerprint.volRatio >= 0.85 && fingerprint.volRatio <= 1.15 && primaryCauseId !== 'CALM_REGIME_WIN') {
      secondaryCauseLabels.push('Vol equilibrada');
    }
  } else {
    // Coleta todas as anomalias estruturais secundárias presentes na perda
    const slippageKilledTrade =
      typeof slippageBps === 'number' &&
      Number.isFinite(slippageBps) &&
      ((shadowMirrorWon === true && slippageBps > 0.25) ||
        (slippageBps >= 2.0 && (mfeBps ?? 0) <= 0.3));

    if (slippageKilledTrade) {
      secondaryCauseLabels.push(CAUSE_LABELS.SLIPPAGE_EXECUTION_LOSS.label);
    }
    const compressedVolFloor = 0.78;
    if (fingerprint.volRatio < compressedVolFloor) {
      secondaryCauseLabels.push(CAUSE_LABELS.COMPRESSED_VOL_TRAP.label);
    }
    if (fingerprint.volRatio >= 1.45) secondaryCauseLabels.push(CAUSE_LABELS.VOL_EXPANSION.label);
    if (
      (fingerprint.strategy === 'IMPULSE_CONTINUATION' && absZ >= 2.05) ||
      (fingerprint.strategy === 'SNAPBACK_REVERSION' && absZ >= 2.35)
    ) {
      secondaryCauseLabels.push(CAUSE_LABELS.LATE_OVERSTRETCH.label);
    }
    if (fingerprint.strategy === 'IMPULSE_CONTINUATION' && absOfi < 0.44) {
      secondaryCauseLabels.push(CAUSE_LABELS.WEAK_OFI_DRIFT.label);
    }
    if (
      fingerprint.strategy === 'SNAPBACK_REVERSION' &&
      (absOfi > 0.42 || absZ < 1.76)
    ) {
      secondaryCauseLabels.push(CAUSE_LABELS.FALSE_EXHAUSTION.label);
    }
    if (
      (fingerprint.strategy === 'IMPULSE_CONTINUATION' && vrTrendMargin < 0.04) ||
      (fingerprint.strategy === 'SNAPBACK_REVERSION' &&
        (fingerprint.vr4 > 0.83 || fingerprint.lag1Autocorr > -0.07))
    ) {
      secondaryCauseLabels.push(CAUSE_LABELS.MARGINAL_REGIME.label);
    }
    if (fingerprint.signEntropy >= 0.975) {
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
    const snapbackCoinFlipChop =
      fingerprint.strategy === 'SNAPBACK_REVERSION' &&
      absOfi < 0.2 &&
      fingerprint.signEntropy >= 0.996;

    if (slippageKilledTrade) {
      primaryCauseId = 'SLIPPAGE_EXECUTION_LOSS';
      lesson = `Slippage adverso na execução (+${slippageBps!.toFixed(1)}bps${shadowMirrorWon ? ' · Shadow teria vencido' : ''}) anulou o edge do sinal. Offsets do sinal mantidos intactos; penalidade delegada ao drag empírico do Gate 5.`;
      suggestedDelta = {};
    } else if (fingerprint.volRatio < compressedVolFloor) {
      primaryCauseId = 'COMPRESSED_VOL_TRAP';
      lesson = `Volatilidade comprimida (${fingerprint.volRatio.toFixed(2)}x < ${compressedVolFloor.toFixed(2)}x) gerou amplitude insuficiente frente ao ruído e latência. Bloqueada pelo piso do Gate 3.`;
      suggestedDelta = {};
    } else if (snapbackCoinFlipChop) {
      primaryCauseId = 'NOISY_ENTROPY';
      lesson = `Ruído 50/50 sem fluxo direcional prévio (|OFI|=${absOfi.toFixed(2)} < 0.20, H=${fingerprint.signEntropy.toFixed(2)}). Bloqueado pelo piso de fluxo Snapback v8.1 sem distorcer |Z|.`;
      suggestedDelta = {};
    } else if (fingerprint.volRatio >= 1.45) {
      primaryCauseId = 'VOL_EXPANSION';
      lesson = `Vol-of-Vol elevado (${fingerprint.volRatio.toFixed(2)}x) ampliou ruído de expiração. Teto de volatilidade levemente reduzido.`;
      suggestedDelta = { volRatioMaxOffset: -0.05 };
    } else if (fingerprint.strategy === 'IMPULSE_CONTINUATION' && absZ >= 2.05) {
      primaryCauseId = 'LATE_OVERSTRETCH';
      lesson = `Entrada tardia com tendência já esticada (|Z|=${absZ.toFixed(2)}). Limite superior de |Z| ajustado para evitar topo/fundo.`;
      suggestedDelta = { zTrendMaxOffset: -0.045 };
    } else if (fingerprint.strategy === 'SNAPBACK_REVERSION' && absZ >= 2.35) {
      primaryCauseId = 'LATE_OVERSTRETCH';
      lesson = `Ruptura direcional mascarada de reversão (|Z|=${absZ.toFixed(2)} >= 2.35σ). Filtro de VR4 reforçado sem expulsar |Z| do núcleo ótimo [1.76, 2.25].`;
      suggestedDelta = { vrEdgeMinOffset: 0.006 };
    } else if (fingerprint.strategy === 'IMPULSE_CONTINUATION' && absOfi < 0.44) {
      primaryCauseId = 'WEAK_OFI_DRIFT';
      lesson = `Fluxo OFI insuficiente (|OFI|=${absOfi.toFixed(2)}) não sustentou o impulso. Exigência mínima de OFI elevada.`;
      suggestedDelta = {
        ofiMinOffset: 0.014,
        ...(absZ < 0.85 ? { zTrendMinOffset: 0.012 } : {}),
      };
    } else if (
      fingerprint.strategy === 'SNAPBACK_REVERSION' &&
      (absOfi > 0.42 || absZ < 1.76)
    ) {
      primaryCauseId = 'FALSE_EXHAUSTION';
      lesson =
        absOfi > 0.42
          ? `Falsa exaustão contra fluxo ativo (|OFI|=${absOfi.toFixed(2)} > 0.42). Teto rígido |OFI| <= 0.42 protege novas entradas; borda VR4 reforçada.`
          : `Falsa exaustão em esticamento curto (|Z|=${absZ.toFixed(2)} < 1.76σ). Piso mínimo de |Z| ajustado levemente dentro do sweet spot.`;
      suggestedDelta = absOfi > 0.42 ? { vrEdgeMinOffset: 0.006 } : { zRevertMinOffset: 0.025 };
    } else if (wentPositiveThenReversed) {
      primaryCauseId = 'EXPIRED_TOO_LATE';
      lesson = `Direção correta durante o contrato (MFE +${mfeBps!.toFixed(1)}bps), mas reverteu antes do vencimento em ${durationLabel}. Considere testar expiração menor.`;
      suggestedDelta = { vrEdgeMinOffset: 0.004 };
    } else if (adverseImmediately) {
      primaryCauseId = 'ADVERSE_FROM_START';
      lesson = `Preço correu contra desde o início (MFE ${mfeBps!.toFixed(1)}bps / MAE ${maeBps!.toFixed(1)}bps). Gatilho de fluxo endurecido.`;
      suggestedDelta = {
        ofiMinOffset: 0.01,
        vrEdgeMinOffset: 0.004,
        ...(fingerprint.strategy === 'IMPULSE_CONTINUATION' && absZ < 0.85
          ? { zTrendMinOffset: 0.015 }
          : {}),
      };
    } else if (
      (fingerprint.strategy === 'IMPULSE_CONTINUATION' && vrTrendMargin < 0.04) ||
      (fingerprint.strategy === 'SNAPBACK_REVERSION' &&
        (fingerprint.vr4 > 0.83 || fingerprint.lag1Autocorr > -0.07))
    ) {
      primaryCauseId = 'MARGINAL_REGIME';
      lesson = `Regime limítrofe (VR4=${fingerprint.vr4.toFixed(2)}, ρ1=${fingerprint.lag1Autocorr.toFixed(2)}) próximo ao passeio aleatório. Filtro de distância VR4 endurecido.`;
      suggestedDelta = { vrEdgeMinOffset: 0.008 };
    } else if (fingerprint.signEntropy >= 0.975) {
      primaryCauseId = 'NOISY_ENTROPY';
      lesson = `Entropia elevada (${fingerprint.signEntropy.toFixed(2)}) indicou disputa 50/50 de direção. Reforçando seletividade de fluxo e regime.`;
      suggestedDelta = { vrEdgeMinOffset: 0.005, ofiMinOffset: 0.008 };
    } else {
      primaryCauseId = 'COUNTER_DRIFT_EXPIRY';
      lesson = `Entrada alinhada (VR4=${fingerprint.vr4.toFixed(2)}, |OFI|=${absOfi.toFixed(2)}, |Z|=${absZ.toFixed(2)}), mas deriva aleatória virou antes do vencimento (${durationLabel}). Ajuste mínimo para evitar overfitting.`;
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
  const dirKey: 'CALL' | 'PUT' = autopsy.direction;
  const parsedEpochSec = Number.isFinite(Date.parse(autopsy.timestamp))
    ? Math.floor(Date.parse(autopsy.timestamp) / 1000)
    : Math.floor(Date.now() / 1000);
  const utcSessionKey: ApexUtcSession =
    autopsy.fingerprint.utcSession ?? getUtcSessionFromEpoch(parsedEpochSec);
  const baseDirectionBuckets = buckets.direction ?? createEmptyFeatureBuckets().direction!;
  const baseUtcBuckets = buckets.utcSession ?? createEmptyFeatureBuckets().utcSession;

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
    direction: {
      ...baseDirectionBuckets,
      [dirKey]: bump(baseDirectionBuckets[dirKey] ?? emptyBucket()),
    },
    utcSession: {
      ...baseUtcBuckets,
      [utcSessionKey]: bump(baseUtcBuckets[utcSessionKey] ?? emptyBucket()),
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
 * Aplica o aprendizado de uma autópsia ao perfil adaptativo via EWMA amortecido:
 *  - Protege perfis OOS_VALIDATED contra mutações trade-a-trade ruidosas ao vivo (congela offsets até drift/recalibração)
 *  - Executa verificação automática de drift e rebaixa para DRIFT_PAUSED (sticky) se degradar
 *  - Nunca afrouxa limiares em vitórias nem distorce o sinal em perdas de slippage/execução.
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
  // Blindagem anti-ruído: perfis validados em Walk-Forward 70/30 NÃO têm seus offsets corrompidos
  // por ruído de trades isolados ao vivo (só mudam por Drift ou nova validação Walk-Forward 70/30).
  const freezeValidatedOffsets =
    !shouldStayDemoted && profile.status === 'OOS_VALIDATED' && autopsy.source === 'LIVE';

  // Aprendizado bilateral seguro (erros E acertos):
  // - Em PERDAS: aplica suggestedDelta cirúrgico para endurecer o ponto de falha.
  // - Em VITÓRIAS consecutivas ao vivo (>= 2 vitórias nos últimos 3 trades LIVE): se o ativo estava
  //   excessivamente apertado por perdas antigas (offsets positivos > 0), realiza micro-convergência
  //   limitada de volta em direção à zona vencedora (NUNCA cruzando abaixo de 0 para evitar auto-sabotagem).
  const recentLive3 = nextRecentAutopsies
    .filter((a) => a.source === 'LIVE' && a.outcome !== 'DRAW')
    .slice(0, 3);
  const recentLiveWins = recentLive3.filter((a) => a.outcome === 'WON').length;
  const canRecoverFromWin =
    autopsy.source === 'LIVE' &&
    autopsy.outcome === 'WON' &&
    recentLive3.length >= 2 &&
    recentLiveWins >= 2;

  const recoverPositive = (val: number, step: number): number =>
    val > 0 ? Math.max(0, Number((val - step).toFixed(4))) : val;
  const recoverNegative = (val: number, step: number): number =>
    val < 0 ? Math.min(0, Number((val + step).toFixed(4))) : val;

  const nextOffsets = shouldStayDemoted
    ? createEmptyAdaptiveOffsets()
    : freezeValidatedOffsets
      ? clampAdaptiveOffsets(profile.offsets)
      : canRecoverFromWin
        ? clampAdaptiveOffsets({
            ofiMinOffset: recoverPositive(profile.offsets.ofiMinOffset, 0.008 * clampedRate),
            zTrendMinOffset: recoverPositive(profile.offsets.zTrendMinOffset, 0.015 * clampedRate),
            zTrendMaxOffset: recoverNegative(profile.offsets.zTrendMaxOffset, 0.02 * clampedRate),
            zRevertMinOffset: recoverPositive(profile.offsets.zRevertMinOffset, 0.025 * clampedRate),
            volRatioMaxOffset: recoverNegative(
              profile.offsets.volRatioMaxOffset,
              0.025 * clampedRate
            ),
            vrEdgeMinOffset: recoverPositive(profile.offsets.vrEdgeMinOffset, 0.003 * clampedRate),
          })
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

  const updatedProfile: ApexAssetLearningProfile = {
    ...profile,
    status: nextStatus,
    offsets: nextOffsets,
    enabledStrategies: profile.enabledStrategies ?? createDefaultStrategyToggle(),
    enabledDirections: profile.enabledDirections ?? createDefaultDirectionToggle(),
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
  const alloc = computePortfolioAllocationFactor(updatedProfile, true);
  return {
    ...updatedProfile,
    portfolioScore: alloc.portfolioScore,
    allocationMultiplier: alloc.allocationMultiplier,
  };
}

/**
 * Funde com consistência matemática as autópsias LIVE preservadas com o resultado de um novo Estudo 70/30,
 * garantindo que causeStats, featureBuckets, wins, losses e totalAutopsies permaneçam 100% coerentes.
 */
export function mergeLiveAutopsiesIntoStudyProfile(
  study: ApexWalkForwardStudy,
  liveAutopsies: ApexAutopsyRecord[]
): {
  causeStats: Record<string, ApexCauseStat>;
  featureBuckets: ApexFeatureBuckets;
  totalAutopsies: number;
  wins: number;
  losses: number;
  draws: number;
  recentAutopsies: ApexAutopsyRecord[];
} {
  let causeStats: Record<string, ApexCauseStat> = { ...study.causeStats };
  let featureBuckets: ApexFeatureBuckets = {
    ofiBand: { ...study.featureBuckets.ofiBand },
    zBand: { ...study.featureBuckets.zBand },
    volBand: { ...study.featureBuckets.volBand },
    strategy: { ...study.featureBuckets.strategy },
    direction: {
      ...(study.featureBuckets.direction ?? createEmptyFeatureBuckets().direction!),
    },
    utcSession: { ...study.featureBuckets.utcSession },
  };
  let liveWins = 0;
  let liveLosses = 0;
  let liveDraws = 0;

  for (const aut of liveAutopsies) {
    causeStats = updateCauseStats(causeStats, aut);
    featureBuckets = updateBuckets(featureBuckets, aut);
    if (aut.outcome === 'WON') liveWins += 1;
    else if (aut.outcome === 'LOST') liveLosses += 1;
    else liveDraws += 1;
  }

  return {
    causeStats,
    featureBuckets,
    totalAutopsies: study.baselineIS.totalTrades + liveAutopsies.length,
    wins: study.baselineIS.wins + liveWins,
    losses: study.baselineIS.losses + liveLosses,
    draws: (study.baselineIS.draws ?? 0) + liveDraws,
    recentAutopsies: [...liveAutopsies, ...study.autopsiesSample].slice(0, 40),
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
  payoutPctOverride?: number,
  horizonSeconds?: number,
  latencyDragPctOverride?: number,
  callPayoutPctOverride?: number,
  putPayoutPctOverride?: number,
  enabledDirections?: Partial<ApexDirectionToggle>,
  precomputedSnapshots?: MicrostructureSnapshot[],
  rolloverFilterEnabled?: boolean
): {
  autopsies: ApexAutopsyRecord[];
  causeStats: Record<string, ApexCauseStat>;
  featureBuckets: ApexFeatureBuckets;
  derivedOffsets: ApexAdaptiveOffsets;
} {
  const basePayoutPct =
    payoutPctOverride !== undefined && Number.isFinite(payoutPctOverride)
      ? Math.max(3, Math.min(2000, payoutPctOverride))
      : config.payoutPct;
  const callPayoutPct =
    callPayoutPctOverride !== undefined && Number.isFinite(callPayoutPctOverride)
      ? Math.max(3, Math.min(2000, callPayoutPctOverride))
      : basePayoutPct;
  const putPayoutPct =
    putPayoutPctOverride !== undefined && Number.isFinite(putPayoutPctOverride)
      ? Math.max(3, Math.min(2000, putPayoutPctOverride))
      : basePayoutPct;
  const effectiveDragPct =
    latencyDragPctOverride !== undefined && Number.isFinite(latencyDragPctOverride)
      ? Math.max(0.25, Math.min(16, latencyDragPctOverride))
      : config.latencyDragPct;
  const callPayoutRate = Math.max(0.05, (callPayoutPct - effectiveDragPct) / 100);
  const putPayoutRate = Math.max(0.05, (putPayoutPct - effectiveDragPct) / 100);

  const horizon = Math.max(1, Math.min(15, Math.round(config.durationTicks)));
  const safeHorizonSec =
    horizonSeconds && Number.isFinite(horizonSeconds) && horizonSeconds > 0
      ? Math.round(horizonSeconds)
      : null;
  const durationPair = safeHorizonSec ? formatSecondsAsDurationPair(safeHorizonSec) : null;
  const fpDurationValue = durationPair ? durationPair.duration : horizon;
  const fpDurationUnit: ApexDurationUnit = durationPair ? durationPair.durationUnit : 't';
  const entryDelayTicks = granularity === 'ticks' ? 1 : 0;
  const lookback =
    safeHorizonSec && granularity === 'ticks'
      ? Math.min(360, Math.max(80, Math.round(safeHorizonSec * 6)))
      : 80;
  const minStartIdx = Math.min(80, Math.max(30, series.length - 20));
  const sessionResetInterval = granularity === 'ticks' ? 600 : 240;
  const session = createEmptyApexSessionStats();
  let bankroll = initialBankroll;

  const autopsies: ApexAutopsyRecord[] = [];
  let causeStats: Record<string, ApexCauseStat> = {};
  let featureBuckets = createEmptyFeatureBuckets();
  let derivedOffsets = createEmptyAdaptiveOffsets();

  const lastStartIdx = safeHorizonSec
    ? series.length - 2 - entryDelayTicks
    : series.length - horizon - 1 - entryDelayTicks;
  for (let i = minStartIdx; i <= lastStartIdx; i++) {
    if ((i - minStartIdx) % sessionResetInterval === 0 && i > minStartIdx) {
      session.sessionPnL = 0;
      session.peakPnL = 0;
      session.consecutiveLosses = 0;
      session.consecutiveWins = 0;
    }

    let snap: MicrostructureSnapshot;
    if (precomputedSnapshots && precomputedSnapshots[i]) {
      snap = precomputedSnapshots[i];
    } else {
      const rawWindowSlice = series.slice(Math.max(0, i - lookback), i + 1);
      const analysisSeries =
        safeHorizonSec && granularity === 'ticks'
          ? resampleSeriesForHorizon(rawWindowSlice, safeHorizonSec)
          : rawWindowSlice;
      snap = analyzeMicrostructure(analysisSeries, 120);
    }
    const decision = evaluateApexSignal(snap, config, session, bankroll, offsets, {
      enabledStrategies,
      enabledDirections,
      payoutPctOverride,
      callPayoutPctOverride,
      putPayoutPctOverride,
      latencyDragPctOverride,
      assetClass: classifyApexAssetClass(symbol),
      rolloverFilterEnabled,
    });
    if (decision.direction === 'HOLD' || decision.strategy === 'NONE') continue;

    const fillIdx = Math.min(series.length - 1, i + entryDelayTicks);
    let exitIdx = fillIdx + horizon;
    if (safeHorizonSec !== null) {
      const targetEpoch = series[fillIdx].epoch + safeHorizonSec;
      let j = fillIdx + 1;
      while (j < series.length && series[j].epoch < targetEpoch) {
        j += 1;
      }
      if (j >= series.length) break;
      exitIdx = j;
    }
    if (exitIdx >= series.length) break;

    const entryPrice = series[fillIdx].price;
    const pathPrices: number[] = [];
    for (let stepIdx = fillIdx + 1; stepIdx <= exitIdx; stepIdx++) {
      pathPrices.push(series[stepIdx].price);
    }
    const exitPrice = pathPrices[pathPrices.length - 1];
    const { mfeBps, maeBps } = computePathExcursionsBps(entryPrice, decision.direction, pathPrices);

    const draw = exitPrice === entryPrice;
    const won =
      decision.direction === 'CALL' ? exitPrice > entryPrice : exitPrice < entryPrice;
    const effectivePayoutRate = decision.direction === 'CALL' ? callPayoutRate : putPayoutRate;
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
      fpDurationValue,
      symbol,
      fpDurationUnit
    );

    const autopsy = runTradeAutopsy({
      id: `rep_${symbol}_${series[fillIdx].epoch}_${fillIdx}`,
      timestamp: new Date(series[fillIdx].epoch * 1000).toISOString(),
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

    i = exitIdx;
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
    enabledDirections?: Partial<ApexDirectionToggle>;
    payoutPctOverride?: number;
    callPayoutPctOverride?: number;
    putPayoutPctOverride?: number;
    latencyDragPctOverride?: number;
    allowedDurationTicks?: number[];
    allowedDurationSeconds?: number[];
    rolloverFilterEnabled?: boolean;
  }
): ApexWalkForwardStudy {
  const cleanSeries = rawSeries.filter(
    (pt) => Number.isFinite(pt.price) && pt.price > 0 && Number.isFinite(pt.epoch)
  );
  const totalBars = cleanSeries.length;
  // Split 60/40 em históricos densos (>= 1500 barras, ex.: 5000 ticks -> 3000 IS / 2000 OOS)
  // garante amostra OOS robusta (>= 15–30 trades) para promoção estatística real sem sub-amostragem.
  const isSplitRatio = totalBars >= 1500 ? 0.6 : 0.7;
  const oosSplitPctLabel = Math.round((1 - isSplitRatio) * 100);
  const isSplitPctLabel = Math.round(isSplitRatio * 100);
  const splitIdx = Math.max(120, Math.floor(totalBars * isSplitRatio));
  const inSampleBars = splitIdx;
  const outOfSampleBars = Math.max(0, totalBars - splitIdx);

  const inSampleSeries = cleanSeries.slice(0, splitIdx);
  // 80 pontos puramente causais antes do primeiro trade OOS (sem vazamento futuro)
  const oosSliceStart = Math.max(0, splitIdx - 80);
  const outOfSampleSeries = cleanSeries.slice(oosSliceStart);

  const allowedSecondsClean =
    Array.isArray(options?.allowedDurationSeconds) && options.allowedDurationSeconds.length > 0
      ? Array.from(
          new Set(
            options.allowedDurationSeconds
              .map((s) => Math.max(15, Math.min(7200, Math.round(s))))
              .filter((s) => Number.isFinite(s) && s >= 15)
          )
        ).sort((a, b) => a - b)
      : null;

  const isTimeScaleMode = Boolean(allowedSecondsClean && allowedSecondsClean.length > 0);
  const baseHorizonSeconds = isTimeScaleMode ? allowedSecondsClean![0] : undefined;

  const allowedDurationsClean =
    !isTimeScaleMode &&
    Array.isArray(options?.allowedDurationTicks) &&
    options.allowedDurationTicks.length > 0
      ? Array.from(
          new Set(
            options.allowedDurationTicks
              .map((d) => Math.max(1, Math.min(15, Math.round(d))))
              .filter((d) => Number.isFinite(d) && d >= 1)
          )
        ).sort((a, b) => a - b)
      : null;

  const rawBaseDuration = Math.max(1, Math.min(15, Math.round(config.durationTicks)));
  const baseDuration = allowedDurationsClean
    ? allowedDurationsClean.reduce((best, cand) =>
        Math.abs(cand - rawBaseDuration) < Math.abs(best - rawBaseDuration) ? cand : best
      )
    : rawBaseDuration;
  const effectiveConfig: ApexHftConfig =
    baseDuration === config.durationTicks ? config : { ...config, durationTicks: baseDuration };

  const baselineDurationPair: { duration: number; durationUnit: ApexDurationUnit } =
    isTimeScaleMode && baseHorizonSeconds
      ? formatSecondsAsDurationPair(baseHorizonSeconds)
      : { duration: baseDuration, durationUnit: 't' };

  const baseEnabled: ApexStrategyToggle = {
    IMPULSE_CONTINUATION: options?.enabledStrategies?.IMPULSE_CONTINUATION ?? true,
    SNAPBACK_REVERSION: options?.enabledStrategies?.SNAPBACK_REVERSION ?? true,
  };
  const baseEnabledDirections: ApexDirectionToggle = {
    CALL: options?.enabledDirections?.CALL ?? true,
    PUT: options?.enabledDirections?.PUT ?? true,
  };

  // Pré-computa snapshots de microestrutura 1 única vez (acelera 18k–20k ticks ou 20k velas 1m em ~10x)
  const canPrecomputeBase = !isTimeScaleMode || granularity === '1m';
  const isSnapshots = canPrecomputeBase
    ? precomputeSeriesSnapshots(inSampleSeries, { granularity, horizonSeconds: baseHorizonSeconds })
    : undefined;
  const oosSnapshots = canPrecomputeBase
    ? precomputeSeriesSnapshots(outOfSampleSeries, { granularity, horizonSeconds: baseHorizonSeconds })
    : undefined;
  const microstructureProfile = computeMicrostructureDistribution(cleanSeries);

  const btOpts = {
    granularity,
    enabledStrategies: baseEnabled,
    enabledDirections: baseEnabledDirections,
    payoutPctOverride: options?.payoutPctOverride,
    callPayoutPctOverride: options?.callPayoutPctOverride,
    putPayoutPctOverride: options?.putPayoutPctOverride,
    latencyDragPctOverride: options?.latencyDragPctOverride,
    horizonSeconds: baseHorizonSeconds,
    rolloverFilterEnabled: options?.rolloverFilterEnabled,
  };

  const baselineIS = runApexSeriesBacktest(
    symbol,
    inSampleSeries,
    effectiveConfig,
    initialBankroll,
    undefined,
    { ...btOpts, precomputedSnapshots: isSnapshots }
  );
  const baselineOOS = runApexSeriesBacktest(
    symbol,
    outOfSampleSeries,
    effectiveConfig,
    initialBankroll,
    undefined,
    { ...btOpts, precomputedSnapshots: oosSnapshots }
  );

  const isForensics = collectAutopsiesFromSeries(
    symbol,
    inSampleSeries,
    effectiveConfig,
    initialBankroll,
    granularity,
    undefined,
    baseEnabled,
    options?.payoutPctOverride,
    baseHorizonSeconds,
    options?.latencyDragPctOverride,
    options?.callPayoutPctOverride,
    options?.putPayoutPctOverride,
    baseEnabledDirections,
    isSnapshots,
    options?.rolloverFilterEnabled
  );

  const empiricalPriorByStrategy = computeEmpiricalPriorByStrategy(
    isForensics.featureBuckets,
    baselineIS.breakevenWinRate
  );

  const lossCounts = (id: ApexLossCauseId) => isForensics.causeStats[id]?.count ?? 0;

  const assetClass: ApexAssetClass = classifyApexAssetClass(symbol);

  // Sessões UTC com desempenho consistentemente negativo no In-Sample (somente Cripto / Forex)
  const recommendedBlockedUtcSessions: ApexUtcSession[] = [];
  if (assetClass !== 'SYNTHETIC') {
    const utcSessions: ApexUtcSession[] = ['ASIA', 'LONDON', 'NY_OVERLAP', 'OFF_HOURS'];
    const scoredSessions = utcSessions.map((sess) => {
      const b = isForensics.featureBuckets.utcSession[sess];
      const wr = b.total > 0 ? b.wins / b.total : 1;
      return { sess, total: b.total, pnl: b.pnl, wr };
    });
    const badSessions = scoredSessions.filter(
      (s) => s.total >= 4 && s.pnl < 0 && s.wr < baselineIS.breakevenWinRate - 0.04
    );
    // Nunca bloqueia todas as 4 janelas (mantém ao menos a melhor sessão aberta)
    if (badSessions.length > 0 && badSessions.length < utcSessions.length) {
      for (const s of badSessions) {
        recommendedBlockedUtcSessions.push(s.sess);
      }
    }
  }

  const candidates: Array<{
    label: string;
    offsets: ApexAdaptiveOffsets;
    enabledStrategies: ApexStrategyToggle;
    enabledDirections: ApexDirectionToggle;
    durationTicks: number;
    horizonSeconds?: number;
    blockedUtcSessions?: ApexUtcSession[];
  }> = [
    {
      label: 'Baseline Original',
      offsets: createEmptyAdaptiveOffsets(),
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
    },
    {
      label: 'Autópsia EWMA (IS)',
      offsets: isForensics.derivedOffsets,
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
    },
    {
      label: 'Filtro de Fluxo & Regime',
      offsets: clampAdaptiveOffsets({
        ofiMinOffset: 0.06,
        vrEdgeMinOffset: 0.03,
      }),
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
    },
    {
      label: 'Corte de Esticamento Tardio',
      offsets: clampAdaptiveOffsets({
        zTrendMaxOffset: -0.25,
        zTrendMinOffset: 0.08,
        ofiMinOffset: 0.04,
      }),
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
    },
    {
      label: 'Exaustão Estrita (Snapback)',
      offsets: clampAdaptiveOffsets({
        zRevertMinOffset: 0.12,
        vrEdgeMinOffset: 0.025,
      }),
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
    },
    {
      label: 'Blindagem Vol-of-Vol',
      offsets: clampAdaptiveOffsets({
        volRatioMaxOffset: -0.3,
        vrEdgeMinOffset: 0.02,
      }),
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
    },
    {
      label: 'Seletividade Combinada',
      offsets: clampAdaptiveOffsets({
        ofiMinOffset: lossCounts('WEAK_OFI_DRIFT') + lossCounts('ADVERSE_FROM_START') > 0 ? 0.07 : 0.03,
        zTrendMaxOffset: lossCounts('LATE_OVERSTRETCH') > 0 ? -0.25 : -0.1,
        zRevertMinOffset: lossCounts('FALSE_EXHAUSTION') > 0 ? 0.12 : 0.05,
        volRatioMaxOffset: lossCounts('VOL_EXPANSION') > 0 ? -0.32 : -0.15,
        vrEdgeMinOffset:
          lossCounts('MARGINAL_REGIME') + lossCounts('NOISY_ENTROPY') + lossCounts('EXPIRED_TOO_LATE') > 0
            ? 0.04
            : 0.015,
      }),
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
    },
    {
      label: 'Relaxamento Controlado',
      offsets: clampAdaptiveOffsets({
        ofiMinOffset: -0.04,
        zTrendMinOffset: -0.05,
        zRevertMinOffset: -0.06,
      }),
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
    },
  ];

  // Calibração Dual-Regime automática (v8.0):
  // - Se ambas estão ligadas: testa ablação (Somente Impulso vs Somente Snapback).
  // - Se somente Snapback está ligado (padrão seguro): testa Dual-Regime, Caçador Elástico (Dual-Regime),
  //   Dual-Regime 5t e Somente Impulso sob OOS rigoroso + Holm-Bonferroni.
  if (baseEnabled.IMPULSE_CONTINUATION && baseEnabled.SNAPBACK_REVERSION) {
    candidates.push(
      {
        label: 'Somente Impulso (Snapback OFF)',
        offsets: clampAdaptiveOffsets(isForensics.derivedOffsets),
        enabledStrategies: { IMPULSE_CONTINUATION: true, SNAPBACK_REVERSION: false },
        enabledDirections: baseEnabledDirections,
        durationTicks: baseDuration,
        horizonSeconds: baseHorizonSeconds,
      },
      {
        label: 'Somente Snapback (Impulso OFF)',
        offsets: clampAdaptiveOffsets(isForensics.derivedOffsets),
        enabledStrategies: { IMPULSE_CONTINUATION: false, SNAPBACK_REVERSION: true },
        enabledDirections: baseEnabledDirections,
        durationTicks: baseDuration,
        horizonSeconds: baseHorizonSeconds,
      }
    );
  } else if (!baseEnabled.IMPULSE_CONTINUATION && baseEnabled.SNAPBACK_REVERSION) {
    candidates.push(
      {
        label: 'Dual-Regime (Snapback + Impulso)',
        offsets: clampAdaptiveOffsets(isForensics.derivedOffsets),
        enabledStrategies: { IMPULSE_CONTINUATION: true, SNAPBACK_REVERSION: true },
        enabledDirections: baseEnabledDirections,
        durationTicks: baseDuration,
        horizonSeconds: baseHorizonSeconds,
      },
      {
        label: 'Caçador Elástico (Dual-Regime)',
        offsets: clampAdaptiveOffsets({
          ofiMinOffset: -0.02,
          zRevertMinOffset: -0.04,
        }),
        enabledStrategies: { IMPULSE_CONTINUATION: true, SNAPBACK_REVERSION: true },
        enabledDirections: baseEnabledDirections,
        durationTicks: baseDuration,
        horizonSeconds: baseHorizonSeconds,
      },
      {
        label: 'Somente Impulso (Tendência)',
        offsets: createEmptyAdaptiveOffsets(),
        enabledStrategies: { IMPULSE_CONTINUATION: true, SNAPBACK_REVERSION: false },
        enabledDirections: baseEnabledDirections,
        durationTicks: baseDuration,
        horizonSeconds: baseHorizonSeconds,
      }
    );
    if (
      !isTimeScaleMode &&
      baseDuration !== 5 &&
      (!allowedDurationsClean || allowedDurationsClean.includes(5))
    ) {
      candidates.push({
        label: 'Dual-Regime 5 ticks',
        offsets: createEmptyAdaptiveOffsets(),
        enabledStrategies: { IMPULSE_CONTINUATION: true, SNAPBACK_REVERSION: true },
        enabledDirections: baseEnabledDirections,
        durationTicks: 5,
      });
    }
  }

  // Ablação direcional (CALL vs PUT) — ativada somente se o In-Sample mostrar assimetria forte (ex.: Crash/Boom ou tendência estrutural)
  if (baseEnabledDirections.CALL && baseEnabledDirections.PUT && isForensics.featureBuckets.direction) {
    const callDir = isForensics.featureBuckets.direction.CALL;
    const putDir = isForensics.featureBuckets.direction.PUT;
    const callWr = callDir.total > 0 ? callDir.wins / callDir.total : 0.5;
    const putWr = putDir.total > 0 ? putDir.wins / putDir.total : 0.5;
    if (
      putDir.total >= 6 &&
      putDir.pnl < 0 &&
      putWr < baselineIS.breakevenWinRate - 0.08 &&
      callDir.total >= 4 &&
      callDir.pnl > 0
    ) {
      candidates.push({
        label: 'Somente CALL (PUT OFF)',
        offsets: clampAdaptiveOffsets(isForensics.derivedOffsets),
        enabledStrategies: baseEnabled,
        enabledDirections: { CALL: true, PUT: false },
        durationTicks: baseDuration,
        horizonSeconds: baseHorizonSeconds,
      });
    }
    if (
      callDir.total >= 6 &&
      callDir.pnl < 0 &&
      callWr < baselineIS.breakevenWinRate - 0.08 &&
      putDir.total >= 4 &&
      putDir.pnl > 0
    ) {
      candidates.push({
        label: 'Somente PUT (CALL OFF)',
        offsets: clampAdaptiveOffsets(isForensics.derivedOffsets),
        enabledStrategies: baseEnabled,
        enabledDirections: { CALL: false, PUT: true },
        durationTicks: baseDuration,
        horizonSeconds: baseHorizonSeconds,
      });
    }
  }

  // Otimização automática de horizonte de expiração (ticks OU segundos/minutos conforme regras oficiais da Deriv)
  if (isTimeScaleMode && allowedSecondsClean) {
    const timePool = allowedSecondsClean.filter((sec) => sec !== baseHorizonSeconds);
    for (const sec of timePool) {
      const pair = formatSecondsAsDurationPair(sec);
      candidates.push({
        label: `Horizonte ${formatApexDuration(pair.duration, pair.durationUnit)} (MFE/MAE)`,
        offsets: clampAdaptiveOffsets(isForensics.derivedOffsets),
        enabledStrategies: baseEnabled,
        enabledDirections: baseEnabledDirections,
        durationTicks: baseDuration,
        horizonSeconds: sec,
      });
    }
  } else {
    const horizonPool = (allowedDurationsClean ?? [4, 5, 7, 10]).filter((h) => h !== baseDuration);
    for (const h of horizonPool) {
      candidates.push({
        label: `Horizonte ${h} ticks (MFE/MAE)`,
        offsets: clampAdaptiveOffsets(isForensics.derivedOffsets),
        enabledStrategies: baseEnabled,
        enabledDirections: baseEnabledDirections,
        durationTicks: h,
      });
    }
  }

  // Candidato com filtro de janela horária UTC para Cripto e Forex/Commodities
  if (recommendedBlockedUtcSessions.length > 0) {
    candidates.push({
      label: `Filtro Sessão UTC (${recommendedBlockedUtcSessions.length} bloq.)`,
      offsets: clampAdaptiveOffsets(isForensics.derivedOffsets),
      enabledStrategies: baseEnabled,
      enabledDirections: baseEnabledDirections,
      durationTicks: baseDuration,
      horizonSeconds: baseHorizonSeconds,
      blockedUtcSessions: recommendedBlockedUtcSessions,
    });
  }

  // Avalia candidatos somente no In-Sample (70%) e calcula p-valores para Holm-Bonferroni
  const candidateResults: ApexBacktestResult[] = [baselineIS];
  const rawPValues: number[] = [
    computeOneSidedBinomialPValue(
      baselineIS.wins,
      baselineIS.totalTrades,
      baselineIS.breakevenWinRate
    ),
  ];

  const candidateScores: number[] = [scoreInSampleResult(baselineIS)];
  let bestCandidateIdx = 0;
  let bestISResult = baselineIS;
  let bestISScore = candidateScores[0];

  for (let i = 1; i < candidates.length; i++) {
    const cand = candidates[i];
    const candConfig =
      cand.durationTicks === baseDuration
        ? effectiveConfig
        : { ...effectiveConfig, durationTicks: cand.durationTicks };
    const candBlocked = cand.blockedUtcSessions ?? [];
    const canReuseSnapshots =
      granularity === '1m' || (!isTimeScaleMode && cand.horizonSeconds === baseHorizonSeconds);
    const res = runApexSeriesBacktest(
      symbol,
      inSampleSeries,
      candConfig,
      initialBankroll,
      cand.offsets,
      {
        ...btOpts,
        horizonSeconds: cand.horizonSeconds,
        enabledStrategies: cand.enabledStrategies,
        enabledDirections: cand.enabledDirections,
        assetClass,
        blockedUtcSessions: candBlocked,
        sessionFilterEnabled: candBlocked.length > 0,
        precomputedSnapshots: canReuseSnapshots ? isSnapshots : undefined,
      }
    );
    candidateResults.push(res);
    rawPValues.push(
      computeOneSidedBinomialPValue(res.wins, res.totalTrades, res.breakevenWinRate)
    );
    const score = scoreInSampleResult(res);
    candidateScores.push(score);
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

  const strategyChanged =
    bestCandidate.enabledStrategies.IMPULSE_CONTINUATION !== baseEnabled.IMPULSE_CONTINUATION ||
    bestCandidate.enabledStrategies.SNAPBACK_REVERSION !== baseEnabled.SNAPBACK_REVERSION;
  const directionChanged =
    bestCandidate.enabledDirections.CALL !== baseEnabledDirections.CALL ||
    bestCandidate.enabledDirections.PUT !== baseEnabledDirections.PUT;
  const horizonChanged = isTimeScaleMode
    ? bestCandidate.horizonSeconds !== baseHorizonSeconds
    : bestCandidate.durationTicks !== baseDuration;
  const sessionsBlockedForCandidate =
    bestCandidate.blockedUtcSessions && bestCandidate.blockedUtcSessions.length > 0
      ? bestCandidate.blockedUtcSessions
      : recommendedBlockedUtcSessions;
  const sessionsChanged = sessionsBlockedForCandidate.length > 0 && assetClass !== 'SYNTHETIC';
  const isDifferent =
    hasActiveAdaptiveOffsets(bestCandidate.offsets) ||
    strategyChanged ||
    directionChanged ||
    horizonChanged ||
    Boolean(bestCandidate.blockedUtcSessions && bestCandidate.blockedUtcSessions.length > 0);

  // Prova Real às cegas no Out-of-Sample
  const bestConfig =
    bestCandidate.durationTicks === baseDuration
      ? effectiveConfig
      : { ...effectiveConfig, durationTicks: bestCandidate.durationTicks };
  const canReuseBestOosSnapshots =
    granularity === '1m' || (!isTimeScaleMode && bestCandidate.horizonSeconds === baseHorizonSeconds);
  const adaptiveOOS = isDifferent
    ? runApexSeriesBacktest(
        symbol,
        outOfSampleSeries,
        bestConfig,
        initialBankroll,
        bestCandidate.offsets,
        {
          ...btOpts,
          horizonSeconds: bestCandidate.horizonSeconds,
          enabledStrategies: bestCandidate.enabledStrategies,
          enabledDirections: bestCandidate.enabledDirections,
          assetClass,
          blockedUtcSessions: bestCandidate.blockedUtcSessions ?? [],
          sessionFilterEnabled: Boolean(
            bestCandidate.blockedUtcSessions && bestCandidate.blockedUtcSessions.length > 0
          ),
          precomputedSnapshots: canReuseBestOosSnapshots ? oosSnapshots : undefined,
        }
      )
    : baselineOOS;

  // Portão Anti-Overfitting calibrado para alta seletividade (Rodada 6) + Significância Holm-Bonferroni
  const minRequiredOosTrades = outOfSampleBars >= 1200 ? 6 : 5;
  const enoughOOSTrades = adaptiveOOS.totalTrades >= minRequiredOosTrades;
  const ddSafe = adaptiveOOS.maxDrawdown <= baselineOOS.maxDrawdown * 1.15 + 2.5;
  const pnlBeat = adaptiveOOS.netPnL > baselineOOS.netPnL + 0.01;
  const ddBeat =
    adaptiveOOS.netPnL >= baselineOOS.netPnL - 0.01 &&
    adaptiveOOS.maxDrawdown < baselineOOS.maxDrawdown - 0.5;
  const expBeat =
    baselineOOS.totalTrades >= minRequiredOosTrades &&
    adaptiveOOS.expectancyPerTrade > baselineOOS.expectancyPerTrade + 0.05 &&
    adaptiveOOS.netPnL >= baselineOOS.netPnL - 0.5;

  const oosBeat = pnlBeat || ddBeat || expBeat;
  const strongOosEdge =
    adaptiveOOS.profitFactor >= 1.25 &&
    adaptiveOOS.totalTrades >= minRequiredOosTrades &&
    adaptiveOOS.netPnL > baselineOOS.netPnL + 0.5;
  const holmOk =
    holmAdjustedPValue <= 0.25 ||
    adaptiveOOS.wilsonLower95 >= adaptiveOOS.breakevenWinRate - 0.025 ||
    strongOosEdge;
  const promoted = Boolean(isDifferent && enoughOOSTrades && ddSafe && oosBeat && holmOk);

  const recommendedStrategies: ApexStrategyToggle = promoted
    ? bestCandidate.enabledStrategies
    : baseEnabled;
  const autoDisabledStrategy: Exclude<ApexStrategyId, 'NONE'> | null =
    promoted && !recommendedStrategies.SNAPBACK_REVERSION && baseEnabled.SNAPBACK_REVERSION
      ? 'SNAPBACK_REVERSION'
      : promoted && !recommendedStrategies.IMPULSE_CONTINUATION && baseEnabled.IMPULSE_CONTINUATION
        ? 'IMPULSE_CONTINUATION'
        : null;
  const recommendedDirections: ApexDirectionToggle = promoted
    ? bestCandidate.enabledDirections
    : baseEnabledDirections;
  const autoDisabledDirection: 'CALL' | 'PUT' | null =
    promoted && !recommendedDirections.PUT && baseEnabledDirections.PUT
      ? 'PUT'
      : promoted && !recommendedDirections.CALL && baseEnabledDirections.CALL
        ? 'CALL'
        : null;
  const recommendedDurationTicks = promoted ? bestCandidate.durationTicks : baseDuration;

  const chosenHorizonSeconds =
    isTimeScaleMode
      ? promoted && bestCandidate.horizonSeconds
        ? bestCandidate.horizonSeconds
        : baseHorizonSeconds!
      : undefined;
  const recommendedDurationPair: { duration: number; durationUnit: ApexDurationUnit } =
    isTimeScaleMode && chosenHorizonSeconds
      ? formatSecondsAsDurationPair(chosenHorizonSeconds)
      : { duration: recommendedDurationTicks, durationUnit: 't' };
  const recommendedDurationUnit: ApexDurationUnit = recommendedDurationPair.durationUnit;
  const recommendedDurationValue: number = recommendedDurationPair.duration;

  const finalBlockedUtcSessions: ApexUtcSession[] =
    promoted && sessionsChanged ? sessionsBlockedForCandidate : [];

  let promotionReason = '';
  if (!isDifferent) {
    promotionReason =
      `Baseline original obteve o melhor equilíbrio no treino (${isSplitPctLabel}%). Nenhum ajuste desnecessário aplicado.`;
  } else if (!enoughOOSTrades) {
    promotionReason = `Ajuste "${bestCandidate.label}" gerou apenas ${adaptiveOOS.totalTrades} trades fora da amostra (mín. ${minRequiredOosTrades}). Baseline mantido por segurança.`;
  } else if (!ddSafe) {
    promotionReason = `Ajuste "${bestCandidate.label}" aumentou o drawdown fora da amostra ($${adaptiveOOS.maxDrawdown.toFixed(2)} vs $${baselineOOS.maxDrawdown.toFixed(2)}). Rejeitado contra overfitting.`;
  } else if (oosBeat && !holmOk) {
    promotionReason = `Holm-Bonferroni: "${bestCandidate.label}" superou no OOS, mas p-valor ajustado (${holmAdjustedPValue.toFixed(2)}) entre ${candidates.length} testes ainda sugere risco de acaso.`;
  } else if (promoted) {
    const deltaPnL = adaptiveOOS.netPnL - baselineOOS.netPnL;
    const stratNote = autoDisabledStrategy
      ? ` · Auto-desativado: ${autoDisabledStrategy === 'SNAPBACK_REVERSION' ? 'Snapback' : 'Impulso'}`
      : '';
    const dirNote = autoDisabledDirection
      ? ` · Direção OFF: ${autoDisabledDirection}`
      : '';
    const horizonNote =
      horizonChanged || isTimeScaleMode
        ? ` · Expiração ótima: ${formatApexDuration(recommendedDurationValue, recommendedDurationUnit)}`
        : '';
    const sessionNote =
      finalBlockedUtcSessions.length > 0
        ? ` · UTC bloq.: ${finalBlockedUtcSessions.join('/')}`
        : '';
    promotionReason = `Promovido: "${bestCandidate.label}" validou nas ${oosSplitPctLabel}% barras inéditas (P&L ${deltaPnL >= 0 ? '+' : ''}$${deltaPnL.toFixed(2)}, DD $${adaptiveOOS.maxDrawdown.toFixed(2)}, pHolm ${holmAdjustedPValue.toFixed(2)}${horizonNote}${stratNote}${dirNote}${sessionNote}).`;
  } else {
    promotionReason = `Anti-overfitting: "${bestCandidate.label}" foi bem no treino (${isSplitPctLabel}%), mas não superou o Baseline nas ${oosSplitPctLabel}% barras inéditas ($${adaptiveOOS.netPnL.toFixed(2)} vs $${baselineOOS.netPnL.toFixed(2)}). Baseline preservado.`;
  }

  // Placar completo de candidatos avaliados (com OOS do baseline, do melhor e do 2º colocado IS se distinto)
  let runnerUpIdx = -1;
  let runnerUpScore = -Infinity;
  for (let i = 1; i < candidates.length; i++) {
    if (i === bestCandidateIdx) continue;
    if (candidateScores[i] > runnerUpScore && candidateResults[i].totalTrades > 0) {
      runnerUpScore = candidateScores[i];
      runnerUpIdx = i;
    }
  }
  let runnerUpOOS: ApexBacktestResult | null = null;
  if (runnerUpIdx > 0) {
    const ru = candidates[runnerUpIdx];
    const ruConfig =
      ru.durationTicks === baseDuration
        ? effectiveConfig
        : { ...effectiveConfig, durationTicks: ru.durationTicks };
    const ruReuse =
      granularity === '1m' || (!isTimeScaleMode && ru.horizonSeconds === baseHorizonSeconds);
    runnerUpOOS = runApexSeriesBacktest(
      symbol,
      outOfSampleSeries,
      ruConfig,
      initialBankroll,
      ru.offsets,
      {
        ...btOpts,
        horizonSeconds: ru.horizonSeconds,
        enabledStrategies: ru.enabledStrategies,
        enabledDirections: ru.enabledDirections,
        assetClass,
        blockedUtcSessions: ru.blockedUtcSessions ?? [],
        sessionFilterEnabled: Boolean(ru.blockedUtcSessions && ru.blockedUtcSessions.length > 0),
        precomputedSnapshots: ruReuse ? oosSnapshots : undefined,
      }
    );
  }

  const evaluatedCandidates: ApexWalkForwardCandidateSummary[] = candidates.map((cand, idx) => {
    const isRes = candidateResults[idx];
    const oosRes =
      idx === 0
        ? baselineOOS
        : idx === bestCandidateIdx
          ? adaptiveOOS
          : idx === runnerUpIdx
            ? runnerUpOOS
            : null;
    const durPair =
      isTimeScaleMode && cand.horizonSeconds
        ? formatSecondsAsDurationPair(cand.horizonSeconds)
        : { duration: cand.durationTicks, durationUnit: 't' as ApexDurationUnit };
    const isBest = idx === bestCandidateIdx;
    const isPromotedCand = isBest && promoted;
    let rejectionReason: string | undefined;
    if (isBest && !promoted && idx > 0) {
      rejectionReason = promotionReason;
    } else if (!isBest && idx > 0 && isRes.totalTrades < 8) {
      rejectionReason = `Amostra IS baixa (${isRes.totalTrades}t)`;
    }
    return {
      label: cand.label,
      isTrades: isRes.totalTrades,
      isWins: isRes.wins,
      isWinRate: Number(isRes.winRate.toFixed(4)),
      isPnL: isRes.netPnL,
      oosTrades: oosRes?.totalTrades,
      oosWins: oosRes?.wins,
      oosWinRate: oosRes ? Number(oosRes.winRate.toFixed(4)) : undefined,
      oosPnL: oosRes?.netPnL,
      oosMaxDrawdown: oosRes?.maxDrawdown,
      durationLabel: formatApexDuration(durPair.duration, durPair.durationUnit),
      enabledStrategies: cand.enabledStrategies,
      selectedAsBest: isBest,
      promoted: isPromotedCand,
      rejectionReason,
    };
  });

  const activeOosForViability = promoted ? adaptiveOOS : baselineOOS;
  const viabilityStatus: ApexWalkForwardStudy['viabilityStatus'] =
    activeOosForViability.totalTrades >= 5 &&
    activeOosForViability.netPnL > 0 &&
    activeOosForViability.profitFactor >= 1.08
      ? 'VIABLE_OOS'
      : activeOosForViability.totalTrades >= 3 && activeOosForViability.netPnL >= 0
        ? 'MARGINAL'
        : 'NO_EDGE_DISARM';
  const rolloverBarsExcluded =
    (baselineIS.vetoFunnel?.ROLLOVER_WINDOW ?? 0) +
    (baselineOOS.vetoFunnel?.ROLLOVER_WINDOW ?? 0);

  const draftStudy: ApexWalkForwardStudy = {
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
    recommendedStrategies,
    autoDisabledStrategy,
    recommendedDirections,
    autoDisabledDirection,
    recommendedDurationTicks,
    recommendedDurationUnit,
    recommendedDurationValue,
    baselineDurationUnit: baselineDurationPair.durationUnit,
    baselineDurationValue: baselineDurationPair.duration,
    recommendedBlockedUtcSessions: finalBlockedUtcSessions,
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
    microstructureProfile,
    evaluatedCandidates,
    viabilityStatus,
    rolloverBarsExcluded,
  };

  const alloc = computePortfolioAllocationFactor(
    {
      status: promoted ? 'OOS_VALIDATED' : 'BASELINE',
      lastStudy: draftStudy,
    },
    true
  );

  return {
    ...draftStudy,
    portfolioScore: alloc.portfolioScore,
    allocationMultiplier: alloc.allocationMultiplier,
  };
}

/**
 * Veredito cirúrgico v8.2: retorna `true` se o ativo deve ser desarmado automaticamente
 * por apresentar OOS negativo, Profit Factor < 1.0 ou ausência de edge fora da amostra.
 */
export function isStudyOosNegativeForAutoDisarm(
  study: ApexWalkForwardStudy | null | undefined
): boolean {
  if (!study) return false;
  const oos = study.promoted ? study.adaptiveOOS : study.baselineOOS;
  if (oos.totalTrades < 3) return !study.promoted;
  return oos.netPnL <= 0 || oos.profitFactor < 1.0;
}

/**
 * Aplica correção Holm-Bonferroni cruzada em lote sobre toda a família de testes
 * (ex.: 12 candidatos × N ativos = M testes simultâneos) para barrar falsos positivos
 * ao rodar o Estudo 70/30 sobre todo o Radar Multi-Ativo ou o Scanner Top 8.
 */
export function applyBatchHolmBonferroni(
  studies: ApexWalkForwardStudy[]
): ApexWalkForwardStudy[] {
  if (studies.length <= 1) return studies;

  const totalFamilyTests = studies.reduce(
    (sum, s) => sum + Math.max(1, s.multipleTestsCount || 8),
    0
  );

  // Ordena estudos pelos p-valores brutos crescentes (Holm step-down sobre a família completa M)
  const indexed = studies
    .map((study, idx) => ({
      idx,
      rawP: Number.isFinite(study.binomialPValue) ? study.binomialPValue : 1,
      localTests: Math.max(1, study.multipleTestsCount || 8),
    }))
    .sort((a, b) => a.rawP - b.rawP);

  const batchAdjusted = new Array<number>(studies.length).fill(1);
  let remainingTests = totalFamilyTests;
  let runningMax = 0;

  for (const item of indexed) {
    const candidateAdj = Math.min(1, item.rawP * Math.max(1, remainingTests));
    runningMax = Math.max(runningMax, candidateAdj);
    batchAdjusted[item.idx] = Number(runningMax.toFixed(4));
    remainingTests = Math.max(1, remainingTests - item.localTests);
  }

  return studies.map((study, idx) => {
    const batchP = batchAdjusted[idx];
    const batchOk =
      batchP <= 0.35 || study.adaptiveOOS.wilsonLower95 >= study.adaptiveOOS.breakevenWinRate - 0.025;

    if (study.promoted && !batchOk) {
      const demotedViability: ApexWalkForwardStudy['viabilityStatus'] =
        study.baselineOOS.totalTrades >= 5 &&
        study.baselineOOS.netPnL > 0 &&
        study.baselineOOS.profitFactor >= 1.08
          ? 'VIABLE_OOS'
          : study.baselineOOS.totalTrades >= 3 && study.baselineOOS.netPnL >= 0
            ? 'MARGINAL'
            : 'NO_EDGE_DISARM';
      const demoted: ApexWalkForwardStudy = {
        ...study,
        promoted: false,
        viabilityStatus: demotedViability,
        batchHolmAdjustedPValue: batchP,
        batchMultipleTestsCount: totalFamilyTests,
        candidateOffsets: createEmptyAdaptiveOffsets(),
        candidateLabel: 'Baseline Original (Barrado no Lote)',
        recommendedStrategies: createDefaultStrategyToggle(),
        autoDisabledStrategy: null,
        recommendedDirections: createDefaultDirectionToggle(),
        autoDisabledDirection: null,
        recommendedDurationTicks:
          study.baselineDurationUnit === 't' ? study.baselineDurationValue : undefined,
        recommendedDurationUnit: study.baselineDurationUnit,
        recommendedDurationValue: study.baselineDurationValue,
        recommendedBlockedUtcSessions: [],
        promotionReason: `Holm-Bonferroni em Lote (${totalFamilyTests} testes em ${studies.length} ativos): "${study.candidateLabel}" apresentou pHolm-lote ${batchP.toFixed(2)} — barrado contra falso positivo multi-ativo.`,
      };
      const alloc = computePortfolioAllocationFactor(
        { status: 'BASELINE', lastStudy: demoted },
        true
      );
      return {
        ...demoted,
        portfolioScore: alloc.portfolioScore,
        allocationMultiplier: alloc.allocationMultiplier,
      };
    }

    return {
      ...study,
      batchHolmAdjustedPValue: batchP,
      batchMultipleTestsCount: totalFamilyTests,
    };
  });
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
    enabledDirections?: Partial<ApexDirectionToggle>;
    payoutPctOverride?: number;
    callPayoutPctOverride?: number;
    putPayoutPctOverride?: number;
    latencyDragPctOverride?: number;
    allowedDurationTicks?: number[];
    allowedDurationSeconds?: number[];
    rolloverFilterEnabled?: boolean;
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
    enabledDirections?: Partial<ApexDirectionToggle>;
    payoutPctOverride?: number;
    callPayoutPctOverride?: number;
    putPayoutPctOverride?: number;
    latencyDragPctOverride?: number;
    allowedDurationTicks?: number[];
    allowedDurationSeconds?: number[];
    rolloverFilterEnabled?: boolean;
  }
): ApexWalkForwardStudy {
  return runSeriesWalkForwardStudy(symbol, ticks, config, initialBankroll, 'ticks', options);
}

export interface ApexCauseCatalogEntry {
  id: ApexCauseId;
  label: string;
  polarity: 'WIN' | 'LOSS' | 'DRAW';
  triggerCondition: string;
  marketMeaning: string;
  dynamicAdjustment: string;
  recommendedAction: string;
  parameterTarget: keyof ApexAdaptiveOffsets | 'durationTicks' | 'none';
}

export const APEX_CAUSE_CATALOG: Record<ApexCauseId, ApexCauseCatalogEntry> = {
  STRONG_OFI_CONVICTION: {
    id: 'STRONG_OFI_CONVICTION',
    label: CAUSE_LABELS.STRONG_OFI_CONVICTION.label,
    polarity: 'WIN',
    triggerCondition: 'Impulso vencedor com |OFI| >= 0.62 e VR4 >= 1.18',
    marketMeaning: 'Desequilíbrio direcional intenso aliado a persistência estatística clara sustentou o movimento até a expiração.',
    dynamicAdjustment: 'Preserva os limiares atuais (sem relaxamento paradoxal) — reforça a confiança empírica no setup.',
    recommendedAction: 'Preservar faixa de |OFI| forte (>= 0.62) como âncora principal de qualidade nas entradas de Impulso.',
    parameterTarget: 'ofiMinOffset',
  },
  ALIGNED_IMPULSE: {
    id: 'ALIGNED_IMPULSE',
    label: CAUSE_LABELS.ALIGNED_IMPULSE.label,
    polarity: 'WIN',
    triggerCondition: 'Impulso vencedor com |Z| em [0.85, 1.90] e Vol-of-Vol <= 1.35x',
    marketMeaning: 'Entrada ocorreu na zona elástica saudável — nem cedo demais sem tração, nem tarde demais no topo/fundo.',
    dynamicAdjustment: 'Preserva |Z| Tend. Máx. intacto — evita afrouxar critérios após sequências vencedoras.',
    recommendedAction: 'Manter a janela central de |Z| entre 0.9σ e 1.9σ como padrão de calibração em ativos de tendência.',
    parameterTarget: 'zTrendMaxOffset',
  },
  CLEAN_EXHAUSTION: {
    id: 'CLEAN_EXHAUSTION',
    label: CAUSE_LABELS.CLEAN_EXHAUSTION.label,
    polarity: 'WIN',
    triggerCondition: 'Snapback vencedor com |Z| >= 2.05 e VR4 <= 0.82',
    marketMeaning: 'Regime anti-persistente genuíno combinado a desvio extremo devolveu o preço à média rapidamente.',
    dynamicAdjustment: 'Mantém |Z| Rev. Mín. protegido — evita relaxar a seletividade da reversão em vitórias.',
    recommendedAction: 'Priorizar Snapback apenas em ativos onde VR4 opera abaixo de 0.85 com esticamento >= 2.0σ.',
    parameterTarget: 'zRevertMinOffset',
  },
  CALM_REGIME_WIN: {
    id: 'CALM_REGIME_WIN',
    label: CAUSE_LABELS.CALM_REGIME_WIN.label,
    polarity: 'WIN',
    triggerCondition: 'Vitória em ambiente de volatilidade ativa equilibrada (Vol-of-Vol em 0.85x–1.15x)',
    marketMeaning: 'Amplitude saudável sem choques permitiu que o edge estatístico vencesse a latência de execução.',
    dynamicAdjustment: 'Mantém banda de Vol-of-Vol [0.85x–2.15x] preservada sem relaxar seletividade.',
    recommendedAction: 'Priorizar entradas na faixa de volatilidade ativa normal (0.85x–1.35x) e evitar compressão morta (< 0.85x).',
    parameterTarget: 'volRatioMaxOffset',
  },
  DISCIPLINED_EDGE_WIN: {
    id: 'DISCIPLINED_EDGE_WIN',
    label: CAUSE_LABELS.DISCIPLINED_EDGE_WIN.label,
    polarity: 'WIN',
    triggerCondition: 'Vitória com todos os portões validados e EV líquido positivo após custo de latência',
    marketMeaning: 'Sinal estruturalmente equilibrado venceu sem depender de extremos isolados.',
    dynamicAdjustment: 'Sem alteração nos limiares — confirma que a calibração atual está bem ajustada.',
    recommendedAction: 'Monitorar consistência desse grupo em janela OOS; evita over-tuning desnecessário.',
    parameterTarget: 'none',
  },
  SLIPPAGE_EXECUTION_LOSS: {
    id: 'SLIPPAGE_EXECUTION_LOSS',
    label: CAUSE_LABELS.SLIPPAGE_EXECUTION_LOSS.label,
    polarity: 'LOSS',
    triggerCondition: 'Ordem perdeu no Demo Live com slippage adverso (>= 1.5 bps) ou divergência direta do Espelho Shadow vencedor',
    marketMeaning: 'O sinal estatístico leu corretamente a microestrutura, mas o atraso/slippage na execução degradou o preço de preenchimento.',
    dynamicAdjustment: 'Não altera os limiares do sinal (proteção contra contaminação) — penalidade é absorvida pelo drag empírico do Gate 5.',
    recommendedAction: 'Monitorar latência WS e drag empírico do ativo; considerar horizontes mais longos (ex.: 7t–10t ou 15s/30s) ou desarmar ativos com slippage crônico.',
    parameterTarget: 'none',
  },
  COMPRESSED_VOL_TRAP: {
    id: 'COMPRESSED_VOL_TRAP',
    label: CAUSE_LABELS.COMPRESSED_VOL_TRAP.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda em volatilidade comprimida (Vol-of-Vol < 0.85x na entrada)',
    marketMeaning: 'Mercado sem amplitude suficiente — micro-ruído e latência de rede engoliram a direção antes do vencimento.',
    dynamicAdjustment: 'Protegido diretamente pelo piso de Vol-of-Vol do Gate 3 (>= 0.85x em Equilibrado / >= 0.78x em Arrojado).',
    recommendedAction: 'Manter piso mínimo de volatilidade ativo e evitar operar ativos em consolidação morta.',
    parameterTarget: 'none',
  },
  VOL_EXPANSION: {
    id: 'VOL_EXPANSION',
    label: CAUSE_LABELS.VOL_EXPANSION.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda com Vol-of-Vol >= 1.55x na entrada',
    marketMeaning: 'Aceleração súbita da volatilidade gerou ruído de curto prazo e stop-hunt antes do vencimento.',
    dynamicAdjustment: 'Reduz automaticamente o teto Vol-of-Vol Máx. (-0.06x por ocorrência amortecida).',
    recommendedAction: 'Se recorrente, endurecer o teto de Vol-of-Vol para <= 1.70x ou pausar o ativo durante choques.',
    parameterTarget: 'volRatioMaxOffset',
  },
  LATE_OVERSTRETCH: {
    id: 'LATE_OVERSTRETCH',
    label: CAUSE_LABELS.LATE_OVERSTRETCH.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda em Impulso com |Z| >= 1.95σ na entrada',
    marketMeaning: 'A entrada seguiu um impulso já esticado demais, pegando o pullback imediato logo após o pico.',
    dynamicAdjustment: 'Reduz o limite superior |Z| Tend. Máx. (-0.045σ) para cortar entradas tardias.',
    recommendedAction: 'Reduzir |Z| Tend. Máx. abaixo de 1.95σ nos ativos afetados ou migrar o perfil para Equilibrado.',
    parameterTarget: 'zTrendMaxOffset',
  },
  WEAK_OFI_DRIFT: {
    id: 'WEAK_OFI_DRIFT',
    label: CAUSE_LABELS.WEAK_OFI_DRIFT.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda em Impulso com |OFI| < 0.54 na entrada',
    marketMeaning: 'Pressão direcional de fluxo era fraca demais para sustentar a continuação pelos ticks do contrato.',
    dynamicAdjustment: 'Eleva a exigência mínima OFI Mín. (+0.014) para filtrar fluxos rasos.',
    recommendedAction: 'Exigir |OFI| >= 0.55–0.60 em Impulso; avaliar desativar Impulso se o ativo não sustenta fluxo.',
    parameterTarget: 'ofiMinOffset',
  },
  FALSE_EXHAUSTION: {
    id: 'FALSE_EXHAUSTION',
    label: CAUSE_LABELS.FALSE_EXHAUSTION.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda em Snapback com |Z| < 2.20σ na entrada',
    marketMeaning: 'O motor apostou contra o movimento cedo demais; o preço continuou esticando antes de reverter.',
    dynamicAdjustment: 'Eleva |Z| Rev. Mín. (+0.05σ) para exigir esticamento mais extremo antes do snapback.',
    recommendedAction: 'Subir o gatilho de Snapback para >= 2.20σ ou desativar Snapback em ativos persistentemente direcionais.',
    parameterTarget: 'zRevertMinOffset',
  },
  EXPIRED_TOO_LATE: {
    id: 'EXPIRED_TOO_LATE',
    label: CAUSE_LABELS.EXPIRED_TOO_LATE.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda onde MFE >= +0.8 bps durante o contrato, mas virou negativo na expiração',
    marketMeaning: 'A leitura direcional acertou o movimento inicial, porém o horizonte de expiração foi longo demais e devolveu o ganho.',
    dynamicAdjustment: 'Endurece levemente Borda VR4 (+0.004) para exigir persistência mais durável.',
    recommendedAction: 'Testar redução de Expiração (durationTicks) em 1–2 ticks (ex.: 5t -> 3t ou 4t) no Replay de Ticks Reais.',
    parameterTarget: 'durationTicks',
  },
  ADVERSE_FROM_START: {
    id: 'ADVERSE_FROM_START',
    label: CAUSE_LABELS.ADVERSE_FROM_START.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda com MFE <= +0.1 bps e MAE <= -1.2 bps (contra desde o 1º tick)',
    marketMeaning: 'O preço correu imediatamente contra a entrada, sugerindo atraso de gatilho, slippage ou falso rompimento.',
    dynamicAdjustment: 'Endurece OFI Mín. (+0.010) e Borda VR4 (+0.004) para exigir confirmação mais limpa.',
    recommendedAction: 'Conferir latência WS/slippage no painel de Execução Real e verificar se a estratégia está desalinhada com o ativo.',
    parameterTarget: 'ofiMinOffset',
  },
  MARGINAL_REGIME: {
    id: 'MARGINAL_REGIME',
    label: CAUSE_LABELS.MARGINAL_REGIME.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda com margem VR4 < 0.06 além da fronteira de ruído (1.12 / 0.88)',
    marketMeaning: 'O ativo estava muito próximo de passeio aleatório (VR4 ≈ 1.00), sem vantagem estrutural suficiente.',
    dynamicAdjustment: 'Aumenta Borda VR4 (+0.008) afastando o motor da zona de ruído.',
    recommendedAction: 'Elevar seletividade de VR4 ou priorizar ativos do Radar com VR4 mais distante de 1.00.',
    parameterTarget: 'vrEdgeMinOffset',
  },
  NOISY_ENTROPY: {
    id: 'NOISY_ENTROPY',
    label: CAUSE_LABELS.NOISY_ENTROPY.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda com Entropia de Sinais >= 0.94 (disputa quase 50/50 de ticks)',
    marketMeaning: 'Alternância caótica de ticks para cima e para baixo descaracterizou a direção esperada.',
    dynamicAdjustment: 'Reforça Borda VR4 (+0.005) e OFI Mín. (+0.008) contra microestrutura ruidosa.',
    recommendedAction: 'Evitar operar o ativo em janelas de entropia alta; usar Estudo 70/30 para validar se há edge líquido.',
    parameterTarget: 'vrEdgeMinOffset',
  },
  COUNTER_DRIFT_EXPIRY: {
    id: 'COUNTER_DRIFT_EXPIRY',
    label: CAUSE_LABELS.COUNTER_DRIFT_EXPIRY.label,
    polarity: 'LOSS',
    triggerCondition: 'Perda com todos os indicadores saudáveis, revertida por deriva aleatória normal',
    marketMeaning: 'Variância estatística natural de contratos curtos — mesmo setups com edge positivo perdem ~40–45% das vezes.',
    dynamicAdjustment: 'Sem ajuste automático (proteção anti-overfitting para não perseguir ruído).',
    recommendedAction: 'Não endurecer filtros por causa deste motivo isolado; avaliar apenas se a taxa de acerto global cair abaixo do breakeven.',
    parameterTarget: 'none',
  },
  TIE_SCRATCH: {
    id: 'TIE_SCRATCH',
    label: CAUSE_LABELS.TIE_SCRATCH.label,
    polarity: 'DRAW',
    triggerCondition: 'Preço de saída exatamente igual ao preço de entrada (P&L = $0.00)',
    marketMeaning: 'Micro-oscilação terminou neutra no tick de expiração.',
    dynamicAdjustment: 'Sem alteração nos offsets e sem contagem de perda sequencial.',
    recommendedAction: 'Monitorar apenas se empates frequentes indicarem ativos com baixa granularidade de preço.',
    parameterTarget: 'none',
  },
};

export interface ApexCauseDiagnosticRow {
  id: ApexCauseId;
  label: string;
  polarity: 'WIN' | 'LOSS' | 'DRAW';
  triggerCondition: string;
  marketMeaning: string;
  dynamicAdjustment: string;
  recommendedAction: string;
  parameterTarget: ApexCauseCatalogEntry['parameterTarget'];
  count: number;
  liveCount: number;
  replayCount: number;
  shareWithinPolarityPct: number;
  shareOfAllPct: number;
  totalPnL: number;
  avgPnL: number;
  affectedSymbols: Array<{ symbol: string; count: number; pnl: number }>;
  sampleSizeWithMetrics: number;
  avgVr4: number | null;
  avgAbsOfi: number | null;
  avgAbsZ: number | null;
  avgVolRatio: number | null;
  avgMfeBps: number | null;
  avgMaeBps: number | null;
}

export interface ApexAssetDiagnosticSummary {
  symbol: string;
  status: ApexAssetLearningProfile['status'];
  totalAutopsies: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  netPnL: number;
  topWinCause: { id: ApexCauseId; label: string; count: number; pnl: number } | null;
  topLossCause: { id: ApexCauseId; label: string; count: number; pnl: number } | null;
  activeOffsetsCount: number;
  driftStatus: ApexDriftAssessment['status'] | null;
  oosPromoted: boolean;
  impulseEnabled: boolean;
  snapbackEnabled: boolean;
}

export interface ApexDiagnosticRecommendation {
  id: string;
  priority: 'ALTA' | 'MEDIA' | 'MANTER';
  title: string;
  evidence: string;
  action: string;
  targetSymbol?: string;
}

export interface ApexProfitLossDiagnosticReport {
  generatedAt: string;
  scope: 'ALL_RADAR' | 'FOCUSED';
  scopeLabel: string;
  sourceFilter: 'ALL' | 'LIVE' | 'REPLAY';
  symbolsCovered: string[];
  assetsWithDataCount: number;
  totalAutopsies: number;
  totalWins: number;
  totalLosses: number;
  totalDraws: number;
  overallWinRate: number;
  grossProfit: number;
  grossLoss: number;
  netPnL: number;
  profitFactor: number;
  liveAutopsiesCount: number;
  replayAutopsiesCount: number;
  winCauses: ApexCauseDiagnosticRow[];
  lossCauses: ApexCauseDiagnosticRow[];
  drawCauses: ApexCauseDiagnosticRow[];
  featureBuckets: ApexFeatureBuckets;
  byAsset: ApexAssetDiagnosticSummary[];
  recommendations: ApexDiagnosticRecommendation[];
}

function mergeBucketStats(a: ApexBucketStats, b: ApexBucketStats): ApexBucketStats {
  return {
    wins: a.wins + b.wins,
    total: a.total + b.total,
    pnl: Number((a.pnl + b.pnl).toFixed(2)),
  };
}

function mergeFeatureBuckets(
  a: ApexFeatureBuckets,
  b: ApexFeatureBuckets
): ApexFeatureBuckets {
  const emptyUtc = createEmptyFeatureBuckets().utcSession;
  const aUtc = a.utcSession ?? emptyUtc;
  const bUtc = b.utcSession ?? emptyUtc;
  const aDir = a.direction ?? { CALL: emptyBucket(), PUT: emptyBucket() };
  const bDir = b.direction ?? { CALL: emptyBucket(), PUT: emptyBucket() };
  return {
    ofiBand: {
      fraco: mergeBucketStats(a.ofiBand.fraco, b.ofiBand.fraco),
      moderado: mergeBucketStats(a.ofiBand.moderado, b.ofiBand.moderado),
      forte: mergeBucketStats(a.ofiBand.forte, b.ofiBand.forte),
    },
    zBand: {
      curto: mergeBucketStats(a.zBand.curto, b.zBand.curto),
      otimo: mergeBucketStats(a.zBand.otimo, b.zBand.otimo),
      esticado: mergeBucketStats(a.zBand.esticado, b.zBand.esticado),
    },
    volBand: {
      calmo: mergeBucketStats(a.volBand.calmo, b.volBand.calmo),
      normal: mergeBucketStats(a.volBand.normal, b.volBand.normal),
      elevado: mergeBucketStats(a.volBand.elevado, b.volBand.elevado),
    },
    strategy: {
      IMPULSE_CONTINUATION: mergeBucketStats(
        a.strategy.IMPULSE_CONTINUATION,
        b.strategy.IMPULSE_CONTINUATION
      ),
      SNAPBACK_REVERSION: mergeBucketStats(
        a.strategy.SNAPBACK_REVERSION,
        b.strategy.SNAPBACK_REVERSION
      ),
    },
    direction: {
      CALL: mergeBucketStats(aDir.CALL ?? emptyBucket(), bDir.CALL ?? emptyBucket()),
      PUT: mergeBucketStats(aDir.PUT ?? emptyBucket(), bDir.PUT ?? emptyBucket()),
    },
    utcSession: {
      ASIA: mergeBucketStats(aUtc.ASIA ?? emptyBucket(), bUtc.ASIA ?? emptyBucket()),
      LONDON: mergeBucketStats(aUtc.LONDON ?? emptyBucket(), bUtc.LONDON ?? emptyBucket()),
      NY_OVERLAP: mergeBucketStats(
        aUtc.NY_OVERLAP ?? emptyBucket(),
        bUtc.NY_OVERLAP ?? emptyBucket()
      ),
      OFF_HOURS: mergeBucketStats(
        aUtc.OFF_HOURS ?? emptyBucket(),
        bUtc.OFF_HOURS ?? emptyBucket()
      ),
    },
  };
}

/**
 * Constrói o Relatório Completo de Diagnóstico de Lucros & Prejuízos
 * consolidando todos os ativos do Radar Multi-Ativo ou isolando um ativo específico.
 */
export function buildProfitLossDiagnosticReport(
  radarSymbols: string[],
  profilesBySymbol: Record<string, ApexAssetLearningProfile>,
  options?: {
    scopeSymbol?: string | null;
    sourceFilter?: 'ALL' | 'LIVE' | 'REPLAY';
  }
): ApexProfitLossDiagnosticReport {
  const sourceFilter = options?.sourceFilter ?? 'ALL';
  const scopeSymbol = options?.scopeSymbol ?? null;
  const scope: 'ALL_RADAR' | 'FOCUSED' = scopeSymbol ? 'FOCUSED' : 'ALL_RADAR';

  const uniqueRadar = Array.from(new Set(radarSymbols.filter(Boolean)));
  const symbolsCovered = scopeSymbol ? [scopeSymbol] : uniqueRadar;

  const allCauseIds = Object.keys(APEX_CAUSE_CATALOG) as ApexCauseId[];

  interface CauseAcc {
    count: number;
    pnl: number;
    liveCount: number;
    replayCount: number;
    bySymbol: Record<string, { count: number; pnl: number }>;
    sampleWithMetrics: number;
    vr4Sum: number;
    ofiSum: number;
    zSum: number;
    volSum: number;
    mfeCount: number;
    mfeSum: number;
    maeCount: number;
    maeSum: number;
  }

  const causeAccMap: Record<ApexCauseId, CauseAcc> = {} as Record<ApexCauseId, CauseAcc>;
  for (const id of allCauseIds) {
    causeAccMap[id] = {
      count: 0,
      pnl: 0,
      liveCount: 0,
      replayCount: 0,
      bySymbol: {},
      sampleWithMetrics: 0,
      vr4Sum: 0,
      ofiSum: 0,
      zSum: 0,
      volSum: 0,
      mfeCount: 0,
      mfeSum: 0,
      maeCount: 0,
      maeSum: 0,
    };
  }

  let totalAutopsies = 0;
  let totalWins = 0;
  let totalLosses = 0;
  let totalDraws = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let liveAutopsiesCount = 0;
  let replayAutopsiesCount = 0;
  let assetsWithDataCount = 0;
  let featureBuckets = createEmptyFeatureBuckets();
  const byAsset: ApexAssetDiagnosticSummary[] = [];

  for (const sym of symbolsCovered) {
    const profile = normalizeLearningProfile(sym, profilesBySymbol[sym]);

    // Deduplica autópsias detalhadas entre recentAutopsies e a amostra do último estudo
    const seenIds = new Set<string>();
    const detailedPool: ApexAutopsyRecord[] = [];
    for (const item of [
      ...profile.recentAutopsies,
      ...(profile.lastStudy?.autopsiesSample ?? []),
    ]) {
      if (!item || !item.id || seenIds.has(item.id)) continue;
      seenIds.add(item.id);
      detailedPool.push(item);
    }

    const filteredDetailed =
      sourceFilter === 'ALL'
        ? detailedPool
        : detailedPool.filter((a) => a.source === sourceFilter);

    for (const aut of filteredDetailed) {
      if (aut.source === 'LIVE') liveAutopsiesCount += 1;
      else replayAutopsiesCount += 1;

      const acc = causeAccMap[aut.primaryCauseId];
      if (!acc) continue;
      if (aut.source === 'LIVE') acc.liveCount += 1;
      else acc.replayCount += 1;

      if (aut.fingerprint) {
        acc.sampleWithMetrics += 1;
        acc.vr4Sum += aut.fingerprint.vr4;
        acc.ofiSum += Math.abs(aut.fingerprint.ofiScore);
        acc.zSum += Math.abs(aut.fingerprint.zStretch);
        acc.volSum += aut.fingerprint.volRatio;
      }
      if (typeof aut.mfeBps === 'number' && Number.isFinite(aut.mfeBps)) {
        acc.mfeCount += 1;
        acc.mfeSum += aut.mfeBps;
      }
      if (typeof aut.maeBps === 'number' && Number.isFinite(aut.maeBps)) {
        acc.maeCount += 1;
        acc.maeSum += aut.maeBps;
      }
    }

    let symTotal = 0;
    let symWins = 0;
    let symLosses = 0;
    let symDraws = 0;
    let symNetPnL = 0;
    const symCauseCounts: Record<string, { id: ApexCauseId; label: string; polarity: 'WIN' | 'LOSS' | 'DRAW'; count: number; pnl: number }> = {};

    if (sourceFilter === 'ALL') {
      symTotal = profile.totalAutopsies;
      symWins = profile.wins;
      symLosses = profile.losses;
      symDraws = profile.draws;
      featureBuckets = mergeFeatureBuckets(featureBuckets, profile.featureBuckets);

      for (const rawStat of Object.values(profile.causeStats)) {
        if (!rawStat || rawStat.count <= 0) continue;
        const acc = causeAccMap[rawStat.id];
        if (!acc) continue;
        acc.count += rawStat.count;
        acc.pnl = Number((acc.pnl + rawStat.pnl).toFixed(2));
        acc.bySymbol[sym] = {
          count: (acc.bySymbol[sym]?.count ?? 0) + rawStat.count,
          pnl: Number(((acc.bySymbol[sym]?.pnl ?? 0) + rawStat.pnl).toFixed(2)),
        };
        symNetPnL = Number((symNetPnL + rawStat.pnl).toFixed(2));
        if (rawStat.pnl > 0) grossProfit += rawStat.pnl;
        else if (rawStat.pnl < 0) grossLoss += Math.abs(rawStat.pnl);
        symCauseCounts[rawStat.id] = {
          id: rawStat.id,
          label: rawStat.label,
          polarity: rawStat.polarity,
          count: rawStat.count,
          pnl: rawStat.pnl,
        };
      }
    } else {
      for (const aut of filteredDetailed) {
        symTotal += 1;
        if (aut.outcome === 'WON') symWins += 1;
        else if (aut.outcome === 'LOST') symLosses += 1;
        else symDraws += 1;
        symNetPnL = Number((symNetPnL + aut.pnl).toFixed(2));
        if (aut.pnl > 0) grossProfit += aut.pnl;
        else if (aut.pnl < 0) grossLoss += Math.abs(aut.pnl);
        featureBuckets = updateBuckets(featureBuckets, aut);

        const acc = causeAccMap[aut.primaryCauseId];
        if (acc) {
          acc.count += 1;
          acc.pnl = Number((acc.pnl + aut.pnl).toFixed(2));
          acc.bySymbol[sym] = {
            count: (acc.bySymbol[sym]?.count ?? 0) + 1,
            pnl: Number(((acc.bySymbol[sym]?.pnl ?? 0) + aut.pnl).toFixed(2)),
          };
        }

        const meta = APEX_CAUSE_CATALOG[aut.primaryCauseId];
        const prev = symCauseCounts[aut.primaryCauseId] ?? {
          id: aut.primaryCauseId,
          label: meta?.label ?? aut.primaryCauseLabel,
          polarity: meta?.polarity ?? 'LOSS',
          count: 0,
          pnl: 0,
        };
        symCauseCounts[aut.primaryCauseId] = {
          ...prev,
          count: prev.count + 1,
          pnl: Number((prev.pnl + aut.pnl).toFixed(2)),
        };
      }
    }

    if (symTotal > 0) assetsWithDataCount += 1;
    totalAutopsies += symTotal;
    totalWins += symWins;
    totalLosses += symLosses;
    totalDraws += symDraws;

    const symCauses = Object.values(symCauseCounts);
    const topWin =
      symCauses
        .filter((c) => c.polarity === 'WIN' && c.count > 0)
        .sort((a, b) => b.count - a.count || b.pnl - a.pnl)[0] ?? null;
    const topLoss =
      symCauses
        .filter((c) => c.polarity === 'LOSS' && c.count > 0)
        .sort((a, b) => b.count - a.count || a.pnl - b.pnl)[0] ?? null;

    const activeOffsetsCount = (
      Object.keys(ADAPTIVE_OFFSET_BOUNDS) as Array<keyof ApexAdaptiveOffsets>
    ).filter((k) => Math.abs(profile.offsets[k] ?? 0) >= 0.001).length;

    const symDecisive = symWins + symLosses;
    byAsset.push({
      symbol: sym,
      status: profile.status,
      totalAutopsies: symTotal,
      wins: symWins,
      losses: symLosses,
      draws: symDraws,
      winRate: symDecisive > 0 ? symWins / symDecisive : 0,
      netPnL: symNetPnL,
      topWinCause: topWin
        ? { id: topWin.id, label: topWin.label, count: topWin.count, pnl: topWin.pnl }
        : null,
      topLossCause: topLoss
        ? { id: topLoss.id, label: topLoss.label, count: topLoss.count, pnl: topLoss.pnl }
        : null,
      activeOffsetsCount,
      driftStatus: profile.driftAssessment?.status ?? null,
      oosPromoted: Boolean(profile.lastStudy?.promoted),
      impulseEnabled: profile.enabledStrategies.IMPULSE_CONTINUATION,
      snapbackEnabled: profile.enabledStrategies.SNAPBACK_REVERSION,
    });
  }

  byAsset.sort((a, b) => b.totalAutopsies - a.totalAutopsies || b.netPnL - a.netPnL);

  const buildRow = (id: ApexCauseId, polarityTotal: number): ApexCauseDiagnosticRow => {
    const meta = APEX_CAUSE_CATALOG[id];
    const acc = causeAccMap[id];
    const affectedSymbols = Object.entries(acc.bySymbol)
      .map(([symbol, data]) => ({ symbol, count: data.count, pnl: data.pnl }))
      .sort((a, b) => b.count - a.count || Math.abs(b.pnl) - Math.abs(a.pnl));

    return {
      id,
      label: meta.label,
      polarity: meta.polarity,
      triggerCondition: meta.triggerCondition,
      marketMeaning: meta.marketMeaning,
      dynamicAdjustment: meta.dynamicAdjustment,
      recommendedAction: meta.recommendedAction,
      parameterTarget: meta.parameterTarget,
      count: acc.count,
      liveCount: acc.liveCount,
      replayCount: acc.replayCount,
      shareWithinPolarityPct: polarityTotal > 0 ? Number(((acc.count / polarityTotal) * 100).toFixed(1)) : 0,
      shareOfAllPct: totalAutopsies > 0 ? Number(((acc.count / totalAutopsies) * 100).toFixed(1)) : 0,
      totalPnL: acc.pnl,
      avgPnL: acc.count > 0 ? Number((acc.pnl / acc.count).toFixed(2)) : 0,
      affectedSymbols,
      sampleSizeWithMetrics: acc.sampleWithMetrics,
      avgVr4:
        acc.sampleWithMetrics > 0 ? Number((acc.vr4Sum / acc.sampleWithMetrics).toFixed(2)) : null,
      avgAbsOfi:
        acc.sampleWithMetrics > 0 ? Number((acc.ofiSum / acc.sampleWithMetrics).toFixed(2)) : null,
      avgAbsZ:
        acc.sampleWithMetrics > 0 ? Number((acc.zSum / acc.sampleWithMetrics).toFixed(2)) : null,
      avgVolRatio:
        acc.sampleWithMetrics > 0 ? Number((acc.volSum / acc.sampleWithMetrics).toFixed(2)) : null,
      avgMfeBps: acc.mfeCount > 0 ? Number((acc.mfeSum / acc.mfeCount).toFixed(1)) : null,
      avgMaeBps: acc.maeCount > 0 ? Number((acc.maeSum / acc.maeCount).toFixed(1)) : null,
    };
  };

  const winCauses = allCauseIds
    .filter((id) => APEX_CAUSE_CATALOG[id].polarity === 'WIN')
    .map((id) => buildRow(id, totalWins))
    .sort((a, b) => b.count - a.count || b.totalPnL - a.totalPnL);

  const lossCauses = allCauseIds
    .filter((id) => APEX_CAUSE_CATALOG[id].polarity === 'LOSS')
    .map((id) => buildRow(id, totalLosses))
    .sort((a, b) => b.count - a.count || a.totalPnL - b.totalPnL);

  const drawCauses = allCauseIds
    .filter((id) => APEX_CAUSE_CATALOG[id].polarity === 'DRAW')
    .map((id) => buildRow(id, totalDraws));

  const decisiveTrades = totalWins + totalLosses;
  const overallWinRate = decisiveTrades > 0 ? totalWins / decisiveTrades : 0;
  const netPnL = Number((grossProfit - grossLoss).toFixed(2));
  const profitFactor =
    grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(2)) : grossProfit > 0 ? 9.99 : 0;

  // Recomendações determinísticas baseadas nos dados reais
  const recommendations: ApexDiagnosticRecommendation[] = [];

  const topLossRow = lossCauses.find((c) => c.count > 0);
  if (topLossRow && topLossRow.count >= 2) {
    const topSym = topLossRow.affectedSymbols[0]?.symbol;
    recommendations.push({
      id: `rec_top_loss_${topLossRow.id}`,
      priority: 'ALTA',
      title: `Principal dreno de capital: ${topLossRow.label}`,
      evidence: `${topLossRow.count} ocorrências (${topLossRow.shareWithinPolarityPct.toFixed(0)}% das perdas · ${topLossRow.totalPnL.toFixed(2)} USD${topSym ? ` · maior peso em ${topSym}` : ''}).`,
      action: topLossRow.recommendedAction,
      targetSymbol: topSym,
    });
  }

  const expiredLate = lossCauses.find((c) => c.id === 'EXPIRED_TOO_LATE');
  if (expiredLate && expiredLate.count >= 2 && expiredLate.id !== topLossRow?.id) {
    const topSym = expiredLate.affectedSymbols[0]?.symbol;
    recommendations.push({
      id: 'rec_expired_late',
      priority: 'ALTA',
      title: 'Trades corretos revertendo antes da expiração',
      evidence: `${expiredLate.count} perdas tiveram MFE positivo${expiredLate.avgMfeBps !== null ? ` (média +${expiredLate.avgMfeBps.toFixed(1)} bps)` : ''} antes de fechar negativas.`,
      action: expiredLate.recommendedAction,
      targetSymbol: topSym,
    });
  }

  const volElev = featureBuckets.volBand.elevado;
  if (volElev.total >= 5 && volElev.wins / volElev.total < 0.48) {
    recommendations.push({
      id: 'rec_high_vol_band',
      priority: 'MEDIA',
      title: 'Faixa Vol-of-Vol Elevado (>= 1.4x) com baixa eficiência',
      evidence: `${volElev.wins}/${volElev.total} acertos (${((volElev.wins / volElev.total) * 100).toFixed(1)}% · ${volElev.pnl >= 0 ? '+' : ''}$${volElev.pnl.toFixed(2)}).`,
      action: 'Reduza o teto de Vol-of-Vol via Estudo 70/30 ou mantenha a Auto-Regulação ativa para filtrar choques.',
    });
  }

  const impulseBucket = featureBuckets.strategy.IMPULSE_CONTINUATION;
  const snapBucket = featureBuckets.strategy.SNAPBACK_REVERSION;
  if (impulseBucket.total >= 8 && impulseBucket.pnl < -2 && impulseBucket.wins / impulseBucket.total < 0.48) {
    recommendations.push({
      id: 'rec_impulse_drag',
      priority: 'MEDIA',
      title: 'Estratégia Impulso abaixo do ponto de equilíbrio',
      evidence: `Impulso registra ${((impulseBucket.wins / impulseBucket.total) * 100).toFixed(1)}% em ${impulseBucket.total}t ($${impulseBucket.pnl.toFixed(2)}).`,
      action: 'Desative "Impulso" individualmente nos ativos onde o prejuízo se concentra e valide novamente no Replay.',
    });
  }
  if (snapBucket.total >= 8 && snapBucket.pnl < -2 && snapBucket.wins / snapBucket.total < 0.48) {
    recommendations.push({
      id: 'rec_snapback_drag',
      priority: 'MEDIA',
      title: 'Estratégia Snapback abaixo do ponto de equilíbrio',
      evidence: `Snapback registra ${((snapBucket.wins / snapBucket.total) * 100).toFixed(1)}% em ${snapBucket.total}t ($${snapBucket.pnl.toFixed(2)}).`,
      action: 'Desative "Snapback" nos ativos de tendência forte ou eleve |Z| Rev. Mín. via estudo OOS.',
    });
  }

  const driftAssets = byAsset.filter((a) => a.status === 'DRIFT_PAUSED');
  if (driftAssets.length > 0) {
    recommendations.push({
      id: 'rec_drift_assets',
      priority: 'ALTA',
      title: `${driftAssets.length} ativo(s) pausado(s) por Drift estatístico`,
      evidence: `Ativos rebaixados ao Baseline: ${driftAssets.map((a) => a.symbol).join(', ')}.`,
      action: 'Re-execute o Estudo 70/30 em "Ticks Reais" para validar se o regime atual ainda tem edge líquido.',
      targetSymbol: driftAssets[0].symbol,
    });
  }

  const topWinRow = winCauses.find((c) => c.count > 0);
  if (topWinRow && topWinRow.count >= 2) {
    recommendations.push({
      id: `rec_top_win_${topWinRow.id}`,
      priority: 'MANTER',
      title: `Principal gerador de lucro: ${topWinRow.label}`,
      evidence: `${topWinRow.count} vitórias (${topWinRow.shareWithinPolarityPct.toFixed(0)}% dos lucros · +$${topWinRow.totalPnL.toFixed(2)}).`,
      action: topWinRow.recommendedAction,
      targetSymbol: topWinRow.affectedSymbols[0]?.symbol,
    });
  }

  return {
    generatedAt: new Date().toISOString(),
    scope,
    scopeLabel: scope === 'ALL_RADAR' ? `Todo o Radar (${symbolsCovered.length} ativos)` : scopeSymbol!,
    sourceFilter,
    symbolsCovered,
    assetsWithDataCount,
    totalAutopsies,
    totalWins,
    totalLosses,
    totalDraws,
    overallWinRate,
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number(grossLoss.toFixed(2)),
    netPnL,
    profitFactor,
    liveAutopsiesCount,
    replayAutopsiesCount,
    winCauses,
    lossCauses,
    drawCauses,
    featureBuckets,
    byAsset,
    recommendations,
  };
}

/**
 * Formata o relatório completo de Diagnóstico de Lucros & Prejuízos em Markdown estruturado para estudo.
 */
export function formatProfitLossReportMarkdown(report: ApexProfitLossDiagnosticReport): string {
  const fmtMoney = (v: number) => `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(2)}`;
  const fmtOpt = (v: number | null, digits = 2, suffix = '') =>
    v !== null && Number.isFinite(v) ? `${v.toFixed(digits)}${suffix}` : '—';

  const lines: string[] = [
    `# Relatório Completo — Diagnóstico de Lucros & Prejuízos (Apex HFT Desk)`,
    ``,
    `- **Gerado em:** ${new Date(report.generatedAt).toLocaleString('pt-BR')}`,
    `- **Escopo:** ${report.scopeLabel}`,
    `- **Origem dos Dados:** ${report.sourceFilter === 'ALL' ? 'Todas (Ao Vivo + Replay)' : report.sourceFilter === 'LIVE' ? 'Somente Ao Vivo' : 'Somente Replay'}`,
    `- **Cobertura do Radar:** ${report.assetsWithDataCount}/${report.symbolsCovered.length} ativos com autópsias (${report.symbolsCovered.join(', ')})`,
    ``,
    `## 1. Resumo Executivo`,
    `| Métrica | Valor |`,
    `| --- | --- |`,
    `| Total de Autópsias | ${report.totalAutopsies} (${report.totalWins}W / ${report.totalLosses}L / ${report.totalDraws}D) |`,
    `| Taxa de Acerto | ${(report.overallWinRate * 100).toFixed(1)}% |`,
    `| Lucro Bruto / Prejuízo Bruto | +$${report.grossProfit.toFixed(2)} / -$${report.grossLoss.toFixed(2)} |`,
    `| P&L Líquido | ${fmtMoney(report.netPnL)} |`,
    `| Profit Factor | ${report.profitFactor.toFixed(2)} |`,
    ``,
  ];

  if (report.recommendations.length > 0) {
    lines.push(`## 2. Recomendações de Ajuste Dinâmico`);
    for (const rec of report.recommendations) {
      lines.push(`- **[${rec.priority}] ${rec.title}**: ${rec.evidence} -> *Ação:* ${rec.action}`);
    }
    lines.push(``);
  }

  lines.push(`## 3. Motivos de Prejuízo (Análise Profunda)`);
  const activeLosses = report.lossCauses.filter((c) => c.count > 0);
  if (activeLosses.length === 0) {
    lines.push(`Nenhuma perda registrada neste escopo.`);
  } else {
    lines.push(`| Motivo | Ocorr. | % Perdas | P&L Total | Média/Trade | VR4 | |OFI| | |Z| | Vol | MFE / MAE | Ativos Principais |`);
    lines.push(`| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |`);
    for (const row of activeLosses) {
      const syms = row.affectedSymbols.slice(0, 3).map((s) => `${s.symbol}(${s.count})`).join(', ') || '—';
      lines.push(
        `| ${row.label} | ${row.count} | ${row.shareWithinPolarityPct.toFixed(1)}% | ${fmtMoney(row.totalPnL)} | ${fmtMoney(row.avgPnL)} | ${fmtOpt(row.avgVr4)} | ${fmtOpt(row.avgAbsOfi)} | ${fmtOpt(row.avgAbsZ)} | ${fmtOpt(row.avgVolRatio, 2, 'x')} | ${fmtOpt(row.avgMfeBps, 1)} / ${fmtOpt(row.avgMaeBps, 1)} bps | ${syms} |`
      );
    }
    lines.push(``);
    for (const row of activeLosses) {
      lines.push(`### ${row.label} (${row.count}x · ${fmtMoney(row.totalPnL)})`);
      lines.push(`- **Gatilho:** ${row.triggerCondition}`);
      lines.push(`- **Leitura Microestrutural:** ${row.marketMeaning}`);
      lines.push(`- **Ajuste Automático do Motor:** ${row.dynamicAdjustment}`);
      lines.push(`- **Recomendação de Calibração:** ${row.recommendedAction}`);
      lines.push(``);
    }
  }

  lines.push(`## 4. Motivos de Lucro (O que Gera Edge)`);
  const activeWins = report.winCauses.filter((c) => c.count > 0);
  if (activeWins.length === 0) {
    lines.push(`Nenhuma vitória registrada neste escopo.`);
  } else {
    lines.push(`| Motivo | Ocorr. | % Lucros | P&L Total | Média/Trade | VR4 | |OFI| | |Z| | Vol | Ativos Principais |`);
    lines.push(`| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |`);
    for (const row of activeWins) {
      const syms = row.affectedSymbols.slice(0, 3).map((s) => `${s.symbol}(${s.count})`).join(', ') || '—';
      lines.push(
        `| ${row.label} | ${row.count} | ${row.shareWithinPolarityPct.toFixed(1)}% | ${fmtMoney(row.totalPnL)} | ${fmtMoney(row.avgPnL)} | ${fmtOpt(row.avgVr4)} | ${fmtOpt(row.avgAbsOfi)} | ${fmtOpt(row.avgAbsZ)} | ${fmtOpt(row.avgVolRatio, 2, 'x')} | ${syms} |`
      );
    }
    lines.push(``);
  }

  lines.push(`## 5. Matriz por Ativo do Radar Multi-Ativo`);
  lines.push(`| Ativo | Status | Autópsias | Acerto | P&L | Principal Lucro | Principal Prejuízo | Offsets Ativos |`);
  lines.push(`| --- | --- | ---: | ---: | ---: | --- | --- | ---: |`);
  for (const a of report.byAsset) {
    lines.push(
      `| ${a.symbol} | ${a.status} | ${a.totalAutopsies} (${a.wins}W/${a.losses}L) | ${a.totalAutopsies > 0 ? `${(a.winRate * 100).toFixed(1)}%` : '—'} | ${fmtMoney(a.netPnL)} | ${a.topWinCause ? `${a.topWinCause.label} (${a.topWinCause.count}x)` : '—'} | ${a.topLossCause ? `${a.topLossCause.label} (${a.topLossCause.count}x)` : '—'} | ${a.activeOffsetsCount}/6 |`
    );
  }

  return lines.join('\n');
}

/**
 * Formata a tabela completa de motivos em CSV para análise externa em planilhas.
 */
export function formatProfitLossReportCsv(report: ApexProfitLossDiagnosticReport): string {
  const esc = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const headers = [
    'polaridade',
    'cause_id',
    'motivo',
    'ocorrencias',
    'pct_na_polaridade',
    'pct_total',
    'pnl_total_usd',
    'pnl_medio_usd',
    'vr4_medio',
    'ofi_medio',
    'z_medio',
    'vol_ratio_medio',
    'mfe_medio_bps',
    'mae_medio_bps',
    'ativos_afetados',
    'gatilho',
    'ajuste_automatico_motor',
    'recomendacao',
  ];

  const rows = [...report.lossCauses, ...report.winCauses, ...report.drawCauses].map((r) => [
    r.polarity,
    r.id,
    r.label,
    r.count,
    r.shareWithinPolarityPct,
    r.shareOfAllPct,
    r.totalPnL,
    r.avgPnL,
    r.avgVr4 ?? '',
    r.avgAbsOfi ?? '',
    r.avgAbsZ ?? '',
    r.avgVolRatio ?? '',
    r.avgMfeBps ?? '',
    r.avgMaeBps ?? '',
    r.affectedSymbols.map((s) => `${s.symbol}:${s.count}`).join('; '),
    r.triggerCondition,
    r.dynamicAdjustment,
    r.recommendedAction,
  ]);

  return [headers.map(esc).join(','), ...rows.map((line) => line.map(esc).join(','))].join('\n');
}

export { computeWilsonLowerBound };
