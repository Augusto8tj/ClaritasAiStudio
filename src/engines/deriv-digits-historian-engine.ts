/**
 * Motor Quantitativo "Historiadora v2" — Laboratório Forense Multi-Horizonte,
 * Matriz de Markov 10×10, Blocos Contínuos de 25 Dígitos e Motor Adaptativo de Contratos.
 *
 * Reformulação completa:
 * 1. Bateria Forense de 6 Testes (Uniformidade χ², Independência Markov 10×10, Runs Par/Ímpar,
 *    Repetições Seriais, Gaps Geométricos e Entropia de Shannon) + Índice Forense (0–100%).
 * 2. 18 Arquétipos Ortogonais + Modelo Preditivo de Markov 10×10 aprendido ESTRITAMENTE nos
 *    70% de treino (zero vazamento) e validado no Holdout Cego de 30% com curva de equity.
 * 3. Auditoria Econômica Real dos 6 contratos da Deriv no stake configurado (ranking de menor custo).
 * 4. Motor Multi-Horizonte ao Vivo (10 / 25 / 50 / 100 ticks) + Timeline de Blocos de 25 dígitos +
 *    Monitor de Gap Geométrico (0–9) + Motor de Pulso Adaptativo responsivo com 3 níveis de
 *    sensibilidade (Conservador, Equilibrado, Ativo) e Trava de Honestidade inviolável em Conta Real.
 */

import type { DigitContractCode, LiveDigitPayoutMap } from './deriv-digits-casino-engine';
import {
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  formatDigitContractLabel,
  getWinLossDigitsForContract,
} from './deriv-digits-casino-engine';

export type HistorianCategory =
  | 'MODELO_MARKOV'
  | 'MULTI_HORIZONTE'
  | 'PARIDADE_FLUXO'
  | 'ZONA_OVER_UNDER'
  | 'MATCH_DIFF';

export type HistorianExecutionProfile =
  | 'AUTO_TOURNAMENT'
  | 'STRICT_SCIENTIFIC'
  | 'ADAPTIVE_PULSE_DEMO'
  | 'RULE_REPLAY_DEMO';

export type HistorianArenaCompetitorId =
  | 'STRICT_SCIENTIFIC'
  | 'ADAPTIVE_PULSE_DEMO'
  | 'RULE_REPLAY_DEMO';

export type HistorianSensitivity = 'CONSERVATIVE' | 'BALANCED' | 'ACTIVE';

export type HistorianContractBucket =
  | 'EVEN_ODD'
  | 'OU_50'
  | 'OU_60'
  | 'OU_70'
  | 'OU_80'
  | 'DIFF'
  | 'MATCH';

export const ALL_HISTORIAN_CONTRACT_BUCKETS: readonly HistorianContractBucket[] = [
  'EVEN_ODD',
  'OU_50',
  'OU_60',
  'OU_70',
  'OU_80',
  'DIFF',
  'MATCH',
];

export interface DerivDigitContractSpec {
  contractType: DigitContractCode;
  barrier?: number;
  bucket: HistorianContractBucket;
}

/**
 * Leque completo de TODOS os 40 contratos oficiais de dígitos da Deriv.com:
 * - 2 Par/Ímpar (DIGITEVEN, DIGITODD)
 * - 9 Acima de 0..8 (DIGITOVER 0..8)
 * - 9 Abaixo de 1..9 (DIGITUNDER 1..9)
 * - 10 Difere de 0..9 (DIGITDIFF 0..9)
 * - 10 Combina com 0..9 (DIGITMATCH 0..9)
 */
export const DERIV_DIGIT_CONTRACT_UNIVERSE: readonly DerivDigitContractSpec[] = [
  { contractType: 'DIGITEVEN', bucket: 'EVEN_ODD' },
  { contractType: 'DIGITODD', bucket: 'EVEN_ODD' },
  { contractType: 'DIGITOVER', barrier: 0, bucket: 'OU_80' },
  { contractType: 'DIGITOVER', barrier: 1, bucket: 'OU_80' },
  { contractType: 'DIGITOVER', barrier: 2, bucket: 'OU_70' },
  { contractType: 'DIGITOVER', barrier: 3, bucket: 'OU_60' },
  { contractType: 'DIGITOVER', barrier: 4, bucket: 'OU_50' },
  { contractType: 'DIGITOVER', barrier: 5, bucket: 'OU_50' },
  { contractType: 'DIGITOVER', barrier: 6, bucket: 'OU_60' },
  { contractType: 'DIGITOVER', barrier: 7, bucket: 'OU_70' },
  { contractType: 'DIGITOVER', barrier: 8, bucket: 'OU_80' },
  { contractType: 'DIGITUNDER', barrier: 1, bucket: 'OU_80' },
  { contractType: 'DIGITUNDER', barrier: 2, bucket: 'OU_70' },
  { contractType: 'DIGITUNDER', barrier: 3, bucket: 'OU_60' },
  { contractType: 'DIGITUNDER', barrier: 4, bucket: 'OU_50' },
  { contractType: 'DIGITUNDER', barrier: 5, bucket: 'OU_50' },
  { contractType: 'DIGITUNDER', barrier: 6, bucket: 'OU_60' },
  { contractType: 'DIGITUNDER', barrier: 7, bucket: 'OU_70' },
  { contractType: 'DIGITUNDER', barrier: 8, bucket: 'OU_80' },
  { contractType: 'DIGITUNDER', barrier: 9, bucket: 'OU_80' },
  ...Array.from({ length: 10 }, (_, d) => ({
    contractType: 'DIGITDIFF' as const,
    barrier: d,
    bucket: 'DIFF' as const,
  })),
  ...Array.from({ length: 10 }, (_, d) => ({
    contractType: 'DIGITMATCH' as const,
    barrier: d,
    bucket: 'MATCH' as const,
  })),
];

export interface HistorianTickSample {
  epoch: number;
  price: number;
  quoteStr?: string;
  lastDigit: number;
}

export interface HistorianSignal {
  contractType: DigitContractCode;
  barrier?: number;
  contractLabel: string;
  reason: string;
  bucket?: HistorianContractBucket;
}

export interface MarkovTransitionMatrix {
  sampleTransitions: number;
  counts: number[][]; // 10x10
  probs: number[][]; // 10x10 com suavização Laplace (alpha = 1)
  rowTotals: number[];
  chiSquareMarkov: number;
  pValueMarkov: number;
  strongestTransition: { from: number; to: number; probPct: number; count: number } | null;
  weakestTransition: { from: number; to: number; probPct: number; count: number } | null;
}

export interface LearnedMarkovDigitPolicy {
  digit: number;
  trainSamples: number;
  bestContractType: DigitContractCode;
  bestBarrier?: number;
  bestContractLabel: string;
  trainWinRatePct: number;
  trainNetEvPerUsd: number;
}

export interface HistorianHypothesisDefinition {
  id: string;
  name: string;
  shortName: string;
  category: HistorianCategory;
  description: string;
  contractFamily: DigitContractCode;
  defaultBarrier?: number;
  evaluate: (recentDigits: readonly number[]) => HistorianSignal | null;
}

export interface HistorianHypothesisResult {
  id: string;
  name: string;
  shortName: string;
  category: HistorianCategory;
  description: string;
  contractFamily: DigitContractCode;
  sampleContractLabel: string;
  payoutRatioUsed: number;
  breakEvenWinRatePct: number;
  trainTrades: number;
  trainWins: number;
  trainWinRatePct: number;
  trainNetEvPerUsd: number;
  holdoutTrades: number;
  holdoutWins: number;
  holdoutWinRatePct: number;
  holdoutWinRateCi95LowPct: number;
  holdoutWinRateCi95HighPct: number;
  holdoutNetEvPerUsd: number;
  holdoutEvCi95LowUsd: number;
  holdoutEvCi95HighUsd: number;
  holdoutMaxDrawdownR: number;
  holdoutFinalEquityR: number;
  holdoutEquityCurve: number[];
  holdoutPValueRaw: number;
  holdoutQValueBH: number;
  holdoutPValueHolm: number;
  /** Menor EV líquido por $1 detectável com 80% de potência (Holm α = 0,05/M) no número atual de sinais do holdout. */
  holdoutMinDetectableEvUsd: number;
  status: 'APROVADA' | 'REPROVADA' | 'AMOSTRA_INSUFICIENTE';
  rejectionReasons: string[];
}

export interface ForensicRandomnessBattery {
  sampleSize: number;
  digitCounts: number[];
  chiSquareUniform: number;
  chiSquarePValue: number;
  markovChiSquare: number;
  markovPValue: number;
  evenPct: number;
  oddPct: number;
  observedAlternationPct: number;
  expectedAlternationPct: number;
  runsZScore: number;
  runsPValue: number;
  serialRepeatPct: number; // teórico = 10.0%
  serialRepeatZScore: number;
  serialRepeatPValue: number;
  meanGapTicks: number; // teórico ≈ 10.0
  shannonEntropyBits: number;
  maxEntropyBits: number;
  entropyEfficiencyPct: number;
  lag1Autocorr: number;
  randomnessIndexPct: number; // 0..100 (quanto mais perto de 100, mais fiel a um CSPRNG puro)
  verdict: 'INDISTINGUIVEL_ALEATORIO' | 'DESVIO_LEVE_ATENCAO' | 'ANOMALIA_ESTATISTICA';
  verdictSummary: string;
}

export interface ContractEconomicsRow {
  bucket: HistorianContractBucket;
  label: string;
  contractType: DigitContractCode;
  barrier?: number;
  winProbPct: number;
  livePayoutPct: number;
  benchmarkPayoutPct: number;
  breakEvenWinRatePct: number;
  liveHouseEdgePct: number;
  benchmarkHouseEdgePct: number;
  roundingPenaltyPct: number;
  expectedCostPer100Usd: number;
}

export interface MinimumDetectableEvRow {
  bucket: HistorianContractBucket;
  label: string;
  winProbPct: number;
  payoutRatio: number;
  breakEvenWinRatePct: number;
  liveHouseEdgePct: number;
  holdoutTradesBasis: number;
  minDetectableEvUsd: number;
  minDetectableEvPct: number;
  minDetectableWinRatePct: number;
  requiredEdgeAboveFairPct: number;
}

export interface MinimumDetectableEvSummary {
  holdoutTicks: number;
  hypothesesTested: number;
  alphaFamilyWise: number;
  alphaPerTestBonferroni: number;
  targetPowerPct: number;
  headlineEvenOddEvPct: number;
  byContract: MinimumDetectableEvRow[];
}

export interface HistorianControlTestResult {
  trials: number;
  sampleSizePerTrial: number;
  hypothesesPerTrial: number;
  trialsWithAnyApproval: number;
  falsePositiveRatePct: number;
  falsePositiveCi95LowPct: number;
  falsePositiveCi95HighPct: number;
  payoutMode: 'FAIR_ZERO_EV' | 'LIVE_DERIV';
  passed: boolean;
}

export type HistorianPowerBiasType =
  | 'PARITY_ALTERNATION'
  | 'DIGIT_REPEAT_AVOID'
  | 'HIGH_ZONE_BIAS';

export interface HistorianPowerTestResult {
  trials: number;
  sampleSizePerTrial: number;
  biasType: HistorianPowerBiasType;
  biasStrength: number;
  detectedTrials: number;
  detectionRatePct: number;
  detectionCi95LowPct: number;
  detectionCi95HighPct: number;
  theoreticalMdeEvPct: number;
}

export interface HistorianAuditReport {
  symbol: string;
  generatedAtIso: string;
  totalTicks: number;
  trainTicks: number;
  holdoutTicks: number;
  startEpoch: number | null;
  endEpoch: number | null;
  payoutSource: LiveDigitPayoutMap['source'];
  hypothesesTested: number;
  minHoldoutTrades: number;
  diagnostics: ForensicRandomnessBattery;
  markovTrainMatrix: MarkovTransitionMatrix;
  markovFullMatrix: MarkovTransitionMatrix;
  learnedMarkovPolicy: LearnedMarkovDigitPolicy[];
  contractEconomics: ContractEconomicsRow[];
  minimumDetectableEv: MinimumDetectableEvSummary;
  results: HistorianHypothesisResult[];
  approvedResults: HistorianHypothesisResult[];
  bestByHoldoutEv: HistorianHypothesisResult | null;
  honestyGatePassed: boolean;
  honestyGateMessage: string;
  controlTest?: HistorianControlTestResult;
}

export interface Block25Snapshot {
  blockIndex: number; // 0 = bloco atual, 1 = bloco anterior, etc.
  label: string;
  digits: number[];
  size: number;
  evenCount: number;
  oddCount: number;
  evenPct: number;
  parityZScore: number;
  lowCount: number; // 0..4
  highCount: number; // 5..9
  highPct: number;
  lowExtremeCount: number; // 0..2
  midCount: number; // 3..6
  highExtremeCount: number; // 7..9
  alternationCount: number;
  alternationPct: number;
  currentParityStreakType: 'PAR' | 'IMPAR';
  currentParityStreakLen: number;
  hottestDigit: number;
  hottestCount: number;
  coldestDigit: number;
  coldestCount: number;
  chiSquare: number;
  klDivergenceBits: number;
  runsZScore: number;
  dominantRegime: 'ALTERNANCIA' | 'SEQUENCIA_PAR' | 'SEQUENCIA_IMPAR' | 'EXTREMO_ALTO' | 'EXTREMO_BAIXO' | 'EQUILIBRADO';
}

export interface HorizonScaleSummary {
  windowSize: number;
  availableTicks: number;
  evenPct: number;
  highPct: number;
  alternationPct: number;
  entropyPct: number;
  biasLabel: string;
}

export interface DigitGapMetric {
  digit: number;
  ticksSinceLastSeen: number; // 0 = saiu no último tick
  hazardPercentilePct: number; // (1 - 0.9^gap) * 100
  count25: number;
  count100: number;
  zScore25: number;
}

export interface MultiHorizonMonitorState {
  totalLiveTicks: number;
  hasFullBlock25: boolean;
  latestDigit: number | null;
  currentBlock: Block25Snapshot | null;
  /** Blocos consecutivos não sobrepostos ordenados do mais antigo para o mais recente (esquerda → direita). */
  blockTimeline: Block25Snapshot[];
  horizons: HorizonScaleSummary[];
  digitGaps: DigitGapMetric[];
  liveMarkov: MarkovTransitionMatrix;
  mostOverdueDigit: DigitGapMetric | null;
  hottestLiveDigit: DigitGapMetric | null;
}

export interface AdaptivePulseCandidate {
  bucket: HistorianContractBucket;
  signal: HistorianSignal;
  payoutRatio: number;
  houseEdgePct: number;
  /** Verdadeiro se a margem da casa no stake efetivo passa no filtro rígido configurado (<= maxHouseEdgePct). */
  passesHouseEdgeFilter: boolean;
  block25Score: number; // 0..40
  multiHorizonScore: number; // 0..25
  markovGapScore: number; // 0..20
  costEfficiencyScore: number; // 0..15
  totalScore: number; // 0..100
}

export interface AdaptivePulseDecision {
  shouldFire: boolean;
  sensitivity: HistorianSensitivity;
  thresholdRequired: number;
  maxHouseEdgePct: number;
  topScore: number;
  selected: AdaptivePulseCandidate | null;
  candidates: AdaptivePulseCandidate[];
  summary: string;
}

export interface ArenaCompetitorShadowStats {
  hits: number;
  misses: number;
  totalEvaluated: number;
  shadowNetR: number;
  recentOutcomes: Array<0 | 1>;
  recentWinRatePct: number;
  /** Soma das probabilidades teóricas dos sinais avaliados em sombra (acertos esperados pelo acaso). */
  expectedHitsSum: number;
  /** Soma de p*(1-p) dos sinais avaliados em sombra (variância Poisson-binomial sob o acaso). */
  expectedVarianceSum: number;
  /** Mantido em 0 por rigor estatístico: placar em sombra é apenas informativo e não altera a escolha do perfil. */
  momentumBonusPts: number;
}

export interface ShadowVsChanceComparison {
  totalEvaluated: number;
  observedHits: number;
  observedWinRatePct: number;
  expectedHits: number;
  expectedWinRatePct: number;
  chanceCi95LowHits: number;
  chanceCi95HighHits: number;
  chanceCi95LowPct: number;
  chanceCi95HighPct: number;
  zScoreVsChance: number;
  withinChance95: boolean;
}

export interface HistorianArenaScoreboard {
  roundsEvaluated: number;
  lastEvaluatedEpoch: number | null;
  byProfile: Record<HistorianArenaCompetitorId, ArenaCompetitorShadowStats>;
  lastRoundSignals: Partial<Record<HistorianArenaCompetitorId, HistorianSignal>>;
}

export interface HistorianArenaCompetitorDecision {
  profileId: HistorianArenaCompetitorId;
  label: string;
  shortLabel: string;
  modelName: string;
  eligibleForExecution: boolean;
  signal: HistorianSignal | null;
  baseScore: number; // 0..100
  /** Sempre 0: bônus de forma removido da escolha do perfil (placar em sombra é apenas informativo). */
  shadowBonusPts: number;
  finalScore: number; // 0..100 (estritamente igual ao baseScore quando elegível)
  payoutRatio: number | null;
  houseEdgePct: number | null;
  statusNote: string;
  shadowStats: ArenaCompetitorShadowStats;
  isWinner: boolean;
}

export interface HistorianArenaDecision {
  totalDerivContractsScanned: number;
  maxHouseEdgePct: number;
  blockedByHouseEdgeFilter: boolean;
  autoSensitivity: HistorianSensitivity;
  autoSelectedModelId: string;
  autoSelectedModelName: string;
  competitors: HistorianArenaCompetitorDecision[];
  winner: HistorianArenaCompetitorDecision | null;
  gateOpen: boolean;
  gateMessage: string;
  liveSignal: HistorianSignal | null;
  roundSummary: string;
}

// ============================================================================
// FUNÇÕES MATEMÁTICAS & ESTATÍSTICAS
// ============================================================================

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export function normalUpperTail(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.max(0, Math.min(1, 1 - normalCdf(z)));
}

export function chiSquareUpperTail(chi2: number, df: number): number {
  if (!Number.isFinite(chi2) || chi2 <= 0 || df <= 0) return 1;
  const k = Math.max(1, df);
  const z = (Math.pow(chi2 / k, 1 / 3) - (1 - 2 / (9 * k))) / Math.sqrt(2 / (9 * k));
  return normalUpperTail(z);
}

export function wilsonInterval95(wins: number, total: number): { low: number; high: number } {
  if (total <= 0) return { low: 0, high: 1 };
  const z = 1.95996398454;
  const p = Math.max(0, Math.min(1, wins / total));
  const denom = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denom;
  return {
    low: Math.max(0, center - margin),
    high: Math.min(1, center + margin),
  };
}

function logFactorial(n: number): number {
  if (n <= 1) return 0;
  if (n <= 120) {
    let s = 0;
    for (let i = 2; i <= n; i += 1) s += Math.log(i);
    return s;
  }
  return n * Math.log(n) - n + 0.5 * Math.log(2 * Math.PI * n) + 1 / (12 * n);
}

export function binomialUpperTailPValue(wins: number, total: number, p0: number): number {
  if (total <= 0 || !Number.isFinite(p0) || p0 <= 0 || p0 >= 1) return 1;
  if (wins <= 0) return 1;
  if (wins > total) return 0;

  if (total <= 100) {
    const logP = Math.log(p0);
    const logQ = Math.log(1 - p0);
    const logNFact = logFactorial(total);
    let sum = 0;
    for (let k = wins; k <= total; k += 1) {
      const logComb = logNFact - logFactorial(k) - logFactorial(total - k);
      sum += Math.exp(logComb + k * logP + (total - k) * logQ);
    }
    return Math.max(0, Math.min(1, sum));
  }

  const mean = total * p0;
  const sd = Math.sqrt(total * p0 * (1 - p0));
  if (sd <= 0) return 1;
  const z = (wins - 0.5 - mean) / sd;
  return normalUpperTail(z);
}

/** Limite rígido padrão de margem da casa no stake efetivo, igual nos 3 perfis (4,0%). */
export const DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT = 4.0;

/**
 * Mapa de payouts matematicamente justos (EV = 0 em todos os contratos de dígitos)
 * para o Teste de Controle de taxa de falsos positivos sob a hipótese nula exata.
 */
export const FAIR_ZERO_EV_DIGIT_PAYOUTS: LiveDigitPayoutMap = {
  source: 'DEFAULT_ESTIMATE',
  quotedStakeUsd: 1.0,
  payout80: 0.25, // 0.8 * 1.25 - 1 = 0
  payout70: 3 / 7, // 0.7 * (10/7) - 1 = 0
  payout60: 2 / 3, // 0.6 * (5/3) - 1 = 0
  payout50: 1.0, // 0.5 * 2.0 - 1 = 0
  payoutEvenOdd: 1.0, // 0.5 * 2.0 - 1 = 0
  payoutDiff: 1 / 9, // 0.9 * (10/9) - 1 = 0
  payoutMatch: 9.0, // 0.1 * 10.0 - 1 = 0
  benchmarkPayout80: 0.25,
  benchmarkPayout70: 3 / 7,
  benchmarkPayout60: 2 / 3,
  benchmarkPayout50: 1.0,
  benchmarkPayoutEvenOdd: 1.0,
  benchmarkPayoutDiff: 1 / 9,
  benchmarkPayoutMatch: 9.0,
  updatedAtMs: 0,
};

/**
 * Aproximação racional de Acklam para a inversa da CDF normal padrão Φ⁻¹(p),
 * precisão < 1.15e-9 em (0, 1). Usada no cálculo do Menor EV Detectável (MDE).
 */
export function inverseNormalCdf(p: number): number {
  if (!Number.isFinite(p) || p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;

  const a = [
    -3.969683028665376e1,
    2.209460984245205e2,
    -2.759285104469687e2,
    1.38357751867269e2,
    -3.066479806614716e1,
    2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1,
    1.615858368580409e2,
    -1.556989798598866e2,
    6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3,
    -3.223964580411365e-1,
    -2.400758277161838,
    -2.549732539343734,
    4.374664141464968,
    2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3,
    3.224671290700398e-1,
    2.445134137142996,
    3.754408661907416,
  ];

  const pLow = 0.02425;
  const pHigh = 1 - pLow;

  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (
      (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
      ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
    );
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (
      ((((((a[0]! * r + a[1]!) * r + a[2]!) * r + a[3]!) * r + a[4]!) * r + a[5]!) * q) /
      (((((b[0]! * r + b[1]!) * r + b[2]!) * r + b[3]!) * r + b[4]!) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(
    (((((c[0]! * q + c[1]!) * q + c[2]!) * q + c[3]!) * q + c[4]!) * q + c[5]!) /
    ((((d[0]! * q + d[1]!) * q + d[2]!) * q + d[3]!) * q + 1)
  );
}

/**
 * Calcula o Menor EV Líquido Detectável (MDE) por $1 apostado para o tamanho atual do holdout,
 * sob correção Holm-Bonferroni (nível efetivo α / M) e potência estatística alvo (padrão 80%).
 */
export function computeMinimumDetectableEv(params: {
  holdoutTrades: number;
  payoutRatio: number;
  hypothesesCount: number;
  alpha?: number;
  power?: number;
}): {
  minDetectableEvUsd: number;
  minDetectableEvPct: number;
  minDetectableWinRatePct: number;
  deltaWinProbPct: number;
} {
  const n = Math.max(1, Math.floor(params.holdoutTrades));
  const payout = Math.max(0.01, params.payoutRatio);
  const m = Math.max(1, Math.floor(params.hypothesesCount));
  const alpha = Math.max(1e-6, Math.min(0.5, params.alpha ?? 0.05));
  const power = Math.max(0.5, Math.min(0.99, params.power ?? 0.8));

  const p0 = 1 / (1 + payout);
  const alphaEff = Math.max(1e-9, Math.min(0.5, alpha / m));
  const zAlpha = inverseNormalCdf(1 - alphaEff);
  const zBeta = inverseNormalCdf(power);
  const sd0 = Math.sqrt((p0 * (1 - p0)) / n);

  // Resolve p1 - p0 = zAlpha * sqrt(p0(1-p0)/n) + zBeta * sqrt(p1(1-p1)/n) por ponto fixo
  let p1 = Math.min(0.999999, p0 + (zAlpha + zBeta) * sd0);
  for (let iter = 0; iter < 6; iter += 1) {
    const sd1 = Math.sqrt((p1 * (1 - p1)) / n);
    p1 = Math.min(0.999999, p0 + zAlpha * sd0 + zBeta * sd1);
  }

  const deltaP = Math.max(0, p1 - p0);
  const mdeEv = deltaP * (1 + payout);

  return {
    minDetectableEvUsd: Number(mdeEv.toFixed(4)),
    minDetectableEvPct: Number((mdeEv * 100).toFixed(2)),
    minDetectableWinRatePct: Number((p1 * 100).toFixed(2)),
    deltaWinProbPct: Number((deltaP * 100).toFixed(2)),
  };
}

export function resolveHistorianContractPayoutRatio(
  contractType: DigitContractCode,
  barrier: number | undefined,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS,
  useLiveEntryStake: boolean = false
): number {
  const { winProb } = getWinLossDigitsForContract(contractType, barrier);

  if (contractType === 'DIGITEVEN' || contractType === 'DIGITODD') {
    const v = useLiveEntryStake
      ? payouts.payoutEvenOdd ?? payouts.payout50 ?? 0.95
      : payouts.benchmarkPayoutEvenOdd ?? payouts.payoutEvenOdd ?? payouts.payout50 ?? 0.95;
    return Math.max(0.75, v);
  }
  if (contractType === 'DIGITMATCH') {
    const v = useLiveEntryStake
      ? payouts.payoutMatch ?? payouts.benchmarkPayoutMatch ?? 7.9
      : payouts.benchmarkPayoutMatch ?? payouts.payoutMatch ?? 7.9;
    return Math.max(5.0, v);
  }
  if (contractType === 'DIGITDIFF') {
    const v = useLiveEntryStake
      ? payouts.payoutDiff ?? payouts.benchmarkPayoutDiff ?? 0.09
      : payouts.benchmarkPayoutDiff ?? payouts.payoutDiff ?? 0.09;
    return Math.max(0.05, v);
  }

  const probBucket = Math.round(winProb * 10);
  if (probBucket === 8) {
    return Math.max(0.12, useLiveEntryStake ? payouts.payout80 : payouts.benchmarkPayout80 ?? payouts.payout80 ?? 0.22);
  }
  if (probBucket === 7) {
    return Math.max(0.25, useLiveEntryStake ? payouts.payout70 : payouts.benchmarkPayout70 ?? payouts.payout70 ?? 0.39);
  }
  if (probBucket === 6) {
    return Math.max(0.45, useLiveEntryStake ? payouts.payout60 : payouts.benchmarkPayout60 ?? payouts.payout60 ?? 0.62);
  }
  if (probBucket === 5) {
    return Math.max(0.75, useLiveEntryStake ? payouts.payout50 : payouts.benchmarkPayout50 ?? payouts.payout50 ?? 0.95);
  }
  if (probBucket === 9) {
    const v = useLiveEntryStake
      ? payouts.payoutDiff ?? payouts.benchmarkPayoutDiff ?? 0.09
      : payouts.benchmarkPayoutDiff ?? payouts.payoutDiff ?? 0.09;
    return Math.max(0.05, v);
  }
  if (probBucket === 1) {
    const v = useLiveEntryStake
      ? payouts.payoutMatch ?? payouts.benchmarkPayoutMatch ?? 7.9
      : payouts.benchmarkPayoutMatch ?? payouts.payoutMatch ?? 7.9;
    return Math.max(5.0, v);
  }
  // Para barreiras assimétricas 20%/30%/40%, preserva exatamente a margem implícita de Par/Ímpar (0% se payouts justos)
  const refEvenOdd = useLiveEntryStake
    ? payouts.payoutEvenOdd ?? payouts.payout50 ?? 0.95
    : payouts.benchmarkPayoutEvenOdd ?? payouts.payoutEvenOdd ?? payouts.payout50 ?? 0.95;
  const impliedEdge = Math.max(0, Math.min(0.15, 1 - 0.5 * (1 + refEvenOdd)));
  return Number(Math.max(0.05, (1 - impliedEdge) / Math.max(0.1, winProb) - 1).toFixed(6));
}

/**
 * Calcula a margem real da casa (%) de um contrato no stake efetivo atual (payout ao vivo).
 */
export function computeLiveContractHouseEdgePct(
  contractType: DigitContractCode,
  barrier: number | undefined,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS
): number {
  const { winProb } = getWinLossDigitsForContract(contractType, barrier);
  const livePayout = resolveHistorianContractPayoutRatio(contractType, barrier, payouts, true);
  return Number(((1 - winProb * (1 + livePayout)) * 100).toFixed(2));
}

export function didDigitWinContract(
  exitDigit: number,
  contractType: DigitContractCode,
  barrier?: number
): boolean {
  switch (contractType) {
    case 'DIGITEVEN':
      return exitDigit % 2 === 0;
    case 'DIGITODD':
      return exitDigit % 2 !== 0;
    case 'DIGITOVER':
      return exitDigit > (barrier ?? 2);
    case 'DIGITUNDER':
      return exitDigit < (barrier ?? 7);
    case 'DIGITMATCH':
      return exitDigit === (barrier ?? 0);
    case 'DIGITDIFF':
      return exitDigit !== (barrier ?? 0);
  }
}

export function applyMultipleTestingCorrections(rawPValues: readonly number[]): {
  qValuesBH: number[];
  pValuesHolm: number[];
} {
  const m = rawPValues.length;
  if (m === 0) return { qValuesBH: [], pValuesHolm: [] };

  const indexed = rawPValues.map((p, idx) => ({
    idx,
    p: Number.isFinite(p) ? Math.max(0, Math.min(1, p)) : 1,
  }));
  indexed.sort((a, b) => a.p - b.p);

  const qValuesBH = new Array<number>(m).fill(1);
  let runningMinBH = 1;
  for (let rank = m; rank >= 1; rank -= 1) {
    const item = indexed[rank - 1]!;
    runningMinBH = Math.min(runningMinBH, Math.min(1, (item.p * m) / rank));
    qValuesBH[item.idx] = Number(runningMinBH.toFixed(6));
  }

  const pValuesHolm = new Array<number>(m).fill(1);
  let runningMaxHolm = 0;
  for (let i = 0; i < m; i += 1) {
    const item = indexed[i]!;
    runningMaxHolm = Math.max(runningMaxHolm, Math.min(1, item.p * (m - i)));
    pValuesHolm[item.idx] = Number(runningMaxHolm.toFixed(6));
  }

  return { qValuesBH, pValuesHolm };
}

// ============================================================================
// MATRIZ DE TRANSIÇÃO DE MARKOV 10×10 + POLÍTICA APRENDIDA NO TREINO (ZERO VAZAMENTO)
// ============================================================================

export function computeMarkovTransitionMatrix(digits: readonly number[]): MarkovTransitionMatrix {
  const counts: number[][] = Array.from({ length: 10 }, () => new Array<number>(10).fill(0));
  const rowTotals = new Array<number>(10).fill(0);
  const colTotals = new Array<number>(10).fill(0);
  let total = 0;

  for (let i = 1; i < digits.length; i += 1) {
    const from = digits[i - 1]!;
    const to = digits[i]!;
    if (from >= 0 && from <= 9 && to >= 0 && to <= 9) {
      counts[from]![to]! += 1;
      rowTotals[from]! += 1;
      colTotals[to]! += 1;
      total += 1;
    }
  }

  const alpha = 1;
  const probs: number[][] = Array.from({ length: 10 }, (_, r) =>
    Array.from({ length: 10 }, (_, c) =>
      Number(((counts[r]![c]! + alpha) / (rowTotals[r]! + 10 * alpha)).toFixed(4))
    )
  );

  // Teste de independência Qui-Quadrado na tabela 10×10 (df = 81)
  let chi2 = 0;
  if (total > 0) {
    for (let r = 0; r < 10; r += 1) {
      for (let c = 0; c < 10; c += 1) {
        const expected = (rowTotals[r]! * colTotals[c]!) / total;
        if (expected > 0) {
          const diff = counts[r]![c]! - expected;
          chi2 += (diff * diff) / expected;
        }
      }
    }
  }
  const pVal = total >= 50 ? chiSquareUpperTail(chi2, 81) : 1;

  let strongest: MarkovTransitionMatrix['strongestTransition'] = null;
  let weakest: MarkovTransitionMatrix['weakestTransition'] = null;
  if (total >= 20) {
    for (let r = 0; r < 10; r += 1) {
      if (rowTotals[r]! < 3) continue;
      for (let c = 0; c < 10; c += 1) {
        const pPct = Number((probs[r]![c]! * 100).toFixed(2));
        if (!strongest || pPct > strongest.probPct) {
          strongest = { from: r, to: c, probPct: pPct, count: counts[r]![c]! };
        }
        if (!weakest || pPct < weakest.probPct) {
          weakest = { from: r, to: c, probPct: pPct, count: counts[r]![c]! };
        }
      }
    }
  }

  return {
    sampleTransitions: total,
    counts,
    probs,
    rowTotals,
    chiSquareMarkov: Number(chi2.toFixed(2)),
    pValueMarkov: Number(pVal.toFixed(4)),
    strongestTransition: strongest,
    weakestTransition: weakest,
  };
}

/**
 * Treina uma política de decisão de Markov 10×10 EXCLUSIVAMENTE nos dados de treino (70%),
 * escolhendo para cada dígito anterior (0..9) o contrato de maior EV líquido empírico no treino.
 */
export function trainMarkovPolicyOnSlice(
  trainDigits: readonly number[],
  payouts: LiveDigitPayoutMap,
  maxHouseEdgePct: number = DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT
): { matrix: MarkovTransitionMatrix; policy: LearnedMarkovDigitPolicy[] } {
  const matrix = computeMarkovTransitionMatrix(trainDigits);
  const edgeLimit =
    Number.isFinite(maxHouseEdgePct) && maxHouseEdgePct > 0
      ? maxHouseEdgePct
      : DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT;

  const candidateContracts = DERIV_DIGIT_CONTRACT_UNIVERSE.filter(
    (cand) =>
      computeLiveContractHouseEdgePct(cand.contractType, cand.barrier, payouts) <=
      edgeLimit + 1e-6
  );

  if (candidateContracts.length === 0) {
    return { matrix, policy: [] };
  }

  const policy: LearnedMarkovDigitPolicy[] = [];
  for (let d = 0; d <= 9; d += 1) {
    const rowProbs = matrix.probs[d]!;
    const rowN = matrix.rowTotals[d] ?? 0;
    let bestScore = -Infinity;
    let bestEv = -Infinity;
    let bestWinProb = 0.5;
    let bestSpec: { contractType: DigitContractCode; barrier?: number } = { contractType: 'DIGITEVEN' };

    for (const cand of candidateContracts) {
      let winProb = 0;
      let rawWins = 0;
      for (let nextD = 0; nextD <= 9; nextD += 1) {
        if (didDigitWinContract(nextD, cand.contractType, cand.barrier)) {
          winProb += rowProbs[nextD]!;
          rawWins += matrix.counts[d]![nextD]!;
        }
      }
      const payout = resolveHistorianContractPayoutRatio(cand.contractType, cand.barrier, payouts);
      const ev = winProb * (1 + payout) - 1;
      // Classifica pelo limite inferior de Wilson (95%) do EV para evitar overfitting
      // de contratos de altíssima variância (ex.: DIGITMATCH 10%) por ruído amostral.
      const ci = rowN > 0 ? wilsonInterval95(rawWins, rowN) : { low: winProb, high: winProb };
      const lcbEv = ci.low * (1 + payout) - 1;
      if (lcbEv > bestScore || (lcbEv === bestScore && ev > bestEv)) {
        bestScore = lcbEv;
        bestEv = ev;
        bestWinProb = winProb;
        bestSpec = cand;
      }
    }

    policy.push({
      digit: d,
      trainSamples: rowN,
      bestContractType: bestSpec.contractType,
      bestBarrier: bestSpec.barrier,
      bestContractLabel: formatDigitContractLabel(bestSpec.contractType, bestSpec.barrier),
      trainWinRatePct: Number((bestWinProb * 100).toFixed(2)),
      trainNetEvPerUsd: Number(bestEv.toFixed(4)),
    });
  }

  return { matrix, policy };
}

export function evaluateLearnedMarkovPolicySignal(
  recentDigits: readonly number[],
  policy: readonly LearnedMarkovDigitPolicy[] | null | undefined
): HistorianSignal | null {
  if (!policy || policy.length < 10 || recentDigits.length === 0) return null;
  const last = recentDigits[recentDigits.length - 1]!;
  const rule = policy[last];
  if (!rule) return null;
  return {
    contractType: rule.bestContractType,
    barrier: rule.bestBarrier,
    contractLabel: rule.bestContractLabel,
    reason: `Markov 10×10 (após ${last}) → ${rule.bestContractLabel} (treino ${rule.trainWinRatePct}%)`,
  };
}

// ============================================================================
// AUDITORIA ECONÔMICA REAL DOS 6 CONTRATOS DA DERIV
// ============================================================================

export function computeContractEconomics(
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS
): ContractEconomicsRow[] {
  const specs: Array<{
    bucket: HistorianContractBucket;
    label: string;
    contractType: DigitContractCode;
    barrier?: number;
    winProb: number;
  }> = [
    { bucket: 'EVEN_ODD', label: 'Par / Ímpar (50%)', contractType: 'DIGITEVEN', winProb: 0.5 },
    { bucket: 'OU_50', label: 'Over 4 / Under 5 (50%)', contractType: 'DIGITUNDER', barrier: 5, winProb: 0.5 },
    { bucket: 'OU_60', label: 'Over 3 / Under 6 (60%)', contractType: 'DIGITUNDER', barrier: 6, winProb: 0.6 },
    { bucket: 'OU_70', label: 'Over 2 / Under 7 (70%)', contractType: 'DIGITUNDER', barrier: 7, winProb: 0.7 },
    { bucket: 'OU_80', label: 'Over 1 / Under 8 (80%)', contractType: 'DIGITUNDER', barrier: 8, winProb: 0.8 },
    { bucket: 'DIFF', label: 'Differs (90%)', contractType: 'DIGITDIFF', barrier: 0, winProb: 0.9 },
    { bucket: 'MATCH', label: 'Matches (10%)', contractType: 'DIGITMATCH', barrier: 0, winProb: 0.1 },
  ];

  const rows = specs.map((s) => {
    const liveRatio = resolveHistorianContractPayoutRatio(s.contractType, s.barrier, payouts, true);
    const benchRatio = resolveHistorianContractPayoutRatio(s.contractType, s.barrier, payouts, false);
    const liveHouseEdgePct = Number(((1 - s.winProb * (1 + liveRatio)) * 100).toFixed(2));
    const benchmarkHouseEdgePct = Number(((1 - s.winProb * (1 + benchRatio)) * 100).toFixed(2));
    const roundingPenaltyPct = Number(Math.max(0, liveHouseEdgePct - benchmarkHouseEdgePct).toFixed(2));
    const breakEvenWinRatePct = Number(((1 / (1 + liveRatio)) * 100).toFixed(2));

    return {
      bucket: s.bucket,
      label: s.label,
      contractType: s.contractType,
      barrier: s.barrier,
      winProbPct: Math.round(s.winProb * 100),
      livePayoutPct: Number((liveRatio * 100).toFixed(1)),
      benchmarkPayoutPct: Number((benchRatio * 100).toFixed(1)),
      breakEvenWinRatePct,
      liveHouseEdgePct,
      benchmarkHouseEdgePct,
      roundingPenaltyPct,
      expectedCostPer100Usd: Number(Math.max(0, liveHouseEdgePct).toFixed(2)),
    };
  });

  return rows.sort((a, b) => a.liveHouseEdgePct - b.liveHouseEdgePct);
}

// ============================================================================
// CATÁLOGO ENXUTO DE 18 ARQUÉTIPOS ORTOGONAIS (ALTO PODER ESTATÍSTICO)
// ============================================================================

function makeSig(
  contractType: DigitContractCode,
  reason: string,
  barrier?: number,
  bucket?: HistorianContractBucket
): HistorianSignal {
  return {
    contractType,
    barrier,
    contractLabel: formatDigitContractLabel(contractType, barrier),
    reason,
    bucket,
  };
}

function getTailParityStreak(digits: readonly number[]): { isEven: boolean; length: number } {
  if (digits.length === 0) return { isEven: true, length: 0 };
  const lastEven = digits[digits.length - 1]! % 2 === 0;
  let len = 1;
  for (let i = digits.length - 2; i >= 0; i -= 1) {
    if ((digits[i]! % 2 === 0) === lastEven) len += 1;
    else break;
  }
  return { isEven: lastEven, length: len };
}

function computeGapMap(digits: readonly number[]): number[] {
  const gaps = new Array<number>(10).fill(digits.length);
  for (let d = 0; d <= 9; d += 1) {
    for (let i = digits.length - 1; i >= 0; i -= 1) {
      if (digits[i] === d) {
        gaps[d] = digits.length - 1 - i;
        break;
      }
    }
  }
  return gaps;
}

function buildOrthogonalCatalog(): HistorianHypothesisDefinition[] {
  return [
    // --- PARIDADE & FLUXO (50% Even/Odd) ---
    {
      id: 'PARITY_REV_S1',
      name: 'Alternância Imediata Par ↔ Ímpar',
      shortName: 'Alternância 1x',
      category: 'PARIDADE_FLUXO',
      description: 'Aposta sempre na inversão da paridade do último tick (DIGITEVEN/DIGITODD).',
      contractFamily: 'DIGITEVEN',
      evaluate: (w) => {
        if (w.length < 1) return null;
        const lastEven = w[w.length - 1]! % 2 === 0;
        return lastEven
          ? makeSig('DIGITODD', 'Último Par → alterna para Ímpar', undefined, 'EVEN_ODD')
          : makeSig('DIGITEVEN', 'Último Ímpar → alterna para Par', undefined, 'EVEN_ODD');
      },
    },
    {
      id: 'PARITY_REV_S2',
      name: 'Reversão Par/Ímpar após 2 Iguais',
      shortName: 'Reversão 2x Par/Ímpar',
      category: 'PARIDADE_FLUXO',
      description: 'Após 2 dígitos consecutivos da mesma paridade, aposta na paridade oposta.',
      contractFamily: 'DIGITEVEN',
      evaluate: (w) => {
        const s = getTailParityStreak(w);
        if (s.length < 2) return null;
        return s.isEven
          ? makeSig('DIGITODD', `${s.length} Pares seguidos → Ímpar`, undefined, 'EVEN_ODD')
          : makeSig('DIGITEVEN', `${s.length} Ímpares seguidos → Par`, undefined, 'EVEN_ODD');
      },
    },
    {
      id: 'PARITY_REV_S3',
      name: 'Reversão Par/Ímpar após 3 Iguais',
      shortName: 'Reversão 3x Par/Ímpar',
      category: 'PARIDADE_FLUXO',
      description: 'Após 3 dígitos consecutivos da mesma paridade, aposta na paridade oposta.',
      contractFamily: 'DIGITEVEN',
      evaluate: (w) => {
        const s = getTailParityStreak(w);
        if (s.length < 3) return null;
        return s.isEven
          ? makeSig('DIGITODD', `${s.length} Pares seguidos → Ímpar`, undefined, 'EVEN_ODD')
          : makeSig('DIGITEVEN', `${s.length} Ímpares seguidos → Par`, undefined, 'EVEN_ODD');
      },
    },
    {
      id: 'PARITY_MOMENTUM_S2',
      name: 'Momentum Par/Ímpar após 2 Iguais',
      shortName: 'Momentum 2x Par/Ímpar',
      category: 'PARIDADE_FLUXO',
      description: 'Após 2 dígitos da mesma paridade, segue a sequência em vez de reverter.',
      contractFamily: 'DIGITODD',
      evaluate: (w) => {
        const s = getTailParityStreak(w);
        if (s.length < 2) return null;
        return s.isEven
          ? makeSig('DIGITEVEN', `${s.length} Pares seguidos → continua Par`, undefined, 'EVEN_ODD')
          : makeSig('DIGITODD', `${s.length} Ímpares seguidos → continua Ímpar`, undefined, 'EVEN_ODD');
      },
    },
    {
      id: 'PARITY_ALT3_FOLLOW',
      name: 'Continuação de Zig-Zag (P-I-P / I-P-I)',
      shortName: 'Zig-Zag 3x',
      category: 'PARIDADE_FLUXO',
      description: 'Quando os últimos 3 ticks alternam paridade, segue o padrão de alternância.',
      contractFamily: 'DIGITEVEN',
      evaluate: (w) => {
        if (w.length < 3) return null;
        const a = w[w.length - 3]! % 2;
        const b = w[w.length - 2]! % 2;
        const c = w[w.length - 1]! % 2;
        if (a !== b && b !== c) {
          return c === 0
            ? makeSig('DIGITODD', 'Zig-zag P-I-P → Ímpar', undefined, 'EVEN_ODD')
            : makeSig('DIGITEVEN', 'Zig-zag I-P-I → Par', undefined, 'EVEN_ODD');
        }
        return null;
      },
    },

    // --- MULTI-HORIZONTE (BLOCOS 12 + 25 + 50 TICKS) ---
    {
      id: 'MH_PARITY_REVERSION',
      name: 'Multi-Horizonte (12+25): Reversão de Paridade',
      shortName: 'Multi-Horizonte Par Rev.',
      category: 'MULTI_HORIZONTE',
      description: 'Combina pressão de paridade nos últimos 12 e 25 ticks; dispara quando ambos inclinam para o mesmo lado.',
      contractFamily: 'DIGITEVEN',
      evaluate: (w) => {
        if (w.length < 12) return null;
        const w12 = w.slice(-12);
        const w25 = w.slice(-25);
        const e12 = w12.filter((d) => d % 2 === 0).length / w12.length;
        const e25 = w25.filter((d) => d % 2 === 0).length / w25.length;
        if (e12 >= 0.65 && e25 >= 0.56) {
          return makeSig('DIGITODD', `Pressão Par 12t(${Math.round(e12 * 100)}%) + 25t(${Math.round(e25 * 100)}%) → Ímpar`, undefined, 'EVEN_ODD');
        }
        if (e12 <= 0.35 && e25 <= 0.44) {
          return makeSig('DIGITEVEN', `Pressão Ímpar 12t(${Math.round((1 - e12) * 100)}%) + 25t(${Math.round((1 - e25) * 100)}%) → Par`, undefined, 'EVEN_ODD');
        }
        return null;
      },
    },
    {
      id: 'MH_REGIME_SWITCH_25',
      name: 'Bloco 25: Detector de Regime (Alternância vs. Cluster)',
      shortName: 'Bloco 25 Regime Dinâmico',
      category: 'MULTI_HORIZONTE',
      description: 'Mede a taxa de alternância nos últimos 25 ticks: se ≥62% segue alternância; se ≤38% segue persistência.',
      contractFamily: 'DIGITEVEN',
      evaluate: (w) => {
        if (w.length < 16) return null;
        const blk = w.slice(-25);
        let alts = 0;
        for (let i = 1; i < blk.length; i += 1) {
          if (blk[i]! % 2 !== blk[i - 1]! % 2) alts += 1;
        }
        const rate = alts / (blk.length - 1);
        const lastEven = blk[blk.length - 1]! % 2 === 0;
        if (rate >= 0.62) {
          return lastEven
            ? makeSig('DIGITODD', `Bloco 25 alternando (${Math.round(rate * 100)}%) → Ímpar`, undefined, 'EVEN_ODD')
            : makeSig('DIGITEVEN', `Bloco 25 alternando (${Math.round(rate * 100)}%) → Par`, undefined, 'EVEN_ODD');
        }
        if (rate <= 0.38) {
          return lastEven
            ? makeSig('DIGITEVEN', `Bloco 25 persistente (${Math.round(rate * 100)}% alt.) → Par`, undefined, 'EVEN_ODD')
            : makeSig('DIGITODD', `Bloco 25 persistente (${Math.round(rate * 100)}% alt.) → Ímpar`, undefined, 'EVEN_ODD');
        }
        return null;
      },
    },
    {
      id: 'MH_HIGHLOW_REVERSION',
      name: 'Multi-Horizonte (12+25): Reversão Over 4 / Under 5',
      shortName: 'Multi-Horizonte O4/U5',
      category: 'MULTI_HORIZONTE',
      description: 'Alinha desequilíbrio Alto(5–9)/Baixo(0–4) nos últimos 12 e 25 ticks e dispara Over 4 ou Under 5.',
      contractFamily: 'DIGITOVER',
      defaultBarrier: 4,
      evaluate: (w) => {
        if (w.length < 12) return null;
        const w12 = w.slice(-12);
        const w25 = w.slice(-25);
        const h12 = w12.filter((d) => d >= 5).length / w12.length;
        const h25 = w25.filter((d) => d >= 5).length / w25.length;
        if (h12 >= 0.65 && h25 >= 0.56) {
          return makeSig('DIGITUNDER', `Altos 12t(${Math.round(h12 * 100)}%) + 25t → Abaixo de 5`, 5, 'OU_50');
        }
        if (h12 <= 0.35 && h25 <= 0.44) {
          return makeSig('DIGITOVER', `Baixos 12t(${Math.round((1 - h12) * 100)}%) + 25t → Acima de 4`, 4, 'OU_50');
        }
        return null;
      },
    },

    // --- ZONAS OVER / UNDER (50%, 60%, 70%, 80%) ---
    {
      id: 'OU50_REV_S2',
      name: 'Over 4 / Under 5 após 2 na Mesma Metade',
      shortName: 'O4/U5 após 2x',
      category: 'ZONA_OVER_UNDER',
      description: 'Após 2 dígitos em 0–4 entra Over 4; após 2 dígitos em 5–9 entra Under 5.',
      contractFamily: 'DIGITOVER',
      defaultBarrier: 4,
      evaluate: (w) => {
        if (w.length < 2) return null;
        const a = w[w.length - 2]!;
        const b = w[w.length - 1]!;
        if (a <= 4 && b <= 4) return makeSig('DIGITOVER', '2 dígitos em 0–4 → Acima de 4', 4, 'OU_50');
        if (a >= 5 && b >= 5) return makeSig('DIGITUNDER', '2 dígitos em 5–9 → Abaixo de 5', 5, 'OU_50');
        return null;
      },
    },
    {
      id: 'OU60_REV_S2',
      name: 'Over 3 / Under 6 (60%) após 2 Extremos',
      shortName: 'O3/U6 (60%) 2x',
      category: 'ZONA_OVER_UNDER',
      description: 'Após 2 dígitos em 0–3 dispara Over 3; após 2 em 6–9 dispara Under 6.',
      contractFamily: 'DIGITOVER',
      defaultBarrier: 3,
      evaluate: (w) => {
        if (w.length < 2) return null;
        const a = w[w.length - 2]!;
        const b = w[w.length - 1]!;
        if (a <= 3 && b <= 3) return makeSig('DIGITOVER', '2 extremos 0–3 → Acima de 3', 3, 'OU_70');
        if (a >= 6 && b >= 6) return makeSig('DIGITUNDER', '2 extremos 6–9 → Abaixo de 6', 6, 'OU_70');
        return null;
      },
    },
    {
      id: 'OU70_BALANCE_EXTREME1',
      name: 'Over 2 / Under 7 (70%) Dinâmico após Extremo',
      shortName: 'O2/U7 após Extremo',
      category: 'ZONA_OVER_UNDER',
      description: 'Após dígito 7–9 dispara Under 7; após dígito 0–2 dispara Over 2 (70% teórico).',
      contractFamily: 'DIGITUNDER',
      defaultBarrier: 7,
      evaluate: (w) => {
        if (w.length < 1) return null;
        const last = w[w.length - 1]!;
        if (last >= 7) return makeSig('DIGITUNDER', `Extremo alto (${last}) → Abaixo de 7`, 7, 'OU_70');
        if (last <= 2) return makeSig('DIGITOVER', `Extremo baixo (${last}) → Acima de 2`, 2, 'OU_70');
        return null;
      },
    },
    {
      id: 'OU70_EXTREME_PAIR',
      name: 'Over 2 / Under 7 (70%) após 2 Extremos Seguidos',
      shortName: 'O2/U7 após 2 Extremos',
      category: 'ZONA_OVER_UNDER',
      description: 'Após 2 dígitos consecutivos em 7–9 dispara Under 7; após 2 em 0–2 dispara Over 2.',
      contractFamily: 'DIGITUNDER',
      defaultBarrier: 7,
      evaluate: (w) => {
        if (w.length < 2) return null;
        const a = w[w.length - 2]!;
        const b = w[w.length - 1]!;
        if (a >= 7 && b >= 7) return makeSig('DIGITUNDER', `Duplo extremo [${a},${b}] → Abaixo de 7`, 7, 'OU_70');
        if (a <= 2 && b <= 2) return makeSig('DIGITOVER', `Duplo extremo [${a},${b}] → Acima de 2`, 2, 'OU_70');
        return null;
      },
    },
    {
      id: 'OU80_SNIPER_EXTREME1',
      name: 'Over 1 / Under 8 (80%) após Ponta (0–1 ou 8–9)',
      shortName: 'O1/U8 Sniper 80%',
      category: 'ZONA_OVER_UNDER',
      description: 'Após sair 8 ou 9 dispara Under 8; após sair 0 ou 1 dispara Over 1 (80% teórico).',
      contractFamily: 'DIGITUNDER',
      defaultBarrier: 8,
      evaluate: (w) => {
        if (w.length < 1) return null;
        const last = w[w.length - 1]!;
        if (last >= 8) return makeSig('DIGITUNDER', `Ponta alta (${last}) → Abaixo de 8`, 8, 'OU_80');
        if (last <= 1) return makeSig('DIGITOVER', `Ponta baixa (${last}) → Acima de 1`, 1, 'OU_80');
        return null;
      },
    },

    // --- DIFFERS (90%) & MATCHES (10%) ---
    {
      id: 'DIFF_ANTI_REPEAT',
      name: 'Differs (90%): Anti-Repetição do Último Dígito',
      shortName: 'Differs ≠ Último',
      category: 'MATCH_DIFF',
      description: 'Aposta DIGITDIFF contra a repetição imediata do último dígito sorteado.',
      contractFamily: 'DIGITDIFF',
      defaultBarrier: 0,
      evaluate: (w) => {
        if (w.length < 1) return null;
        const last = w[w.length - 1]!;
        return makeSig('DIGITDIFF', `Anti-repetição → Diferente de ${last}`, last, 'DIFF');
      },
    },
    {
      id: 'DIFF_AFTER_DOUBLE',
      name: 'Differs (90%): Quebra de Dupla Repetição',
      shortName: 'Differs após 2x Igual',
      category: 'MATCH_DIFF',
      description: 'Quando o mesmo dígito se repete 2 vezes seguidas, aposta DIGITDIFF contra a 3ª.',
      contractFamily: 'DIGITDIFF',
      defaultBarrier: 0,
      evaluate: (w) => {
        if (w.length < 2) return null;
        const a = w[w.length - 2]!;
        const b = w[w.length - 1]!;
        if (a === b) return makeSig('DIGITDIFF', `Dupla ${b}-${b} → Diferente de ${b}`, b, 'DIFF');
        return null;
      },
    },
    {
      id: 'DIFF_HOT_ZSCORE',
      name: 'Differs (90%): Exaustão de Dígito Quente (Bloco 25)',
      shortName: 'Differs Dígito Quente',
      category: 'MATCH_DIFF',
      description: 'Quando um dígito atinge ≥5 aparições no bloco de 25 (Z ≥ 1,67), aposta DIGITDIFF nele.',
      contractFamily: 'DIGITDIFF',
      defaultBarrier: 0,
      evaluate: (w) => {
        if (w.length < 20) return null;
        const blk = w.slice(-25);
        const counts = new Array<number>(10).fill(0);
        for (const d of blk) counts[d]! += 1;
        let hot = 0;
        for (let d = 1; d <= 9; d += 1) if (counts[d]! > counts[hot]!) hot = d;
        if (counts[hot]! < 5) return null;
        return makeSig('DIGITDIFF', `Dígito ${hot} quente (${counts[hot]}/${blk.length}) → Diferente de ${hot}`, hot, 'DIFF');
      },
    },
    {
      id: 'MATCH_EXTREME_GAP',
      name: 'Matches (10%): Dígito em Atraso Extremo (Gap ≥ 18)',
      shortName: 'Matches Gap ≥ 18',
      category: 'MATCH_DIFF',
      description: 'Quando um dígito fica ausente por ≥18 ticks (percentil 85% geométrico), aposta DIGITMATCH nele.',
      contractFamily: 'DIGITMATCH',
      defaultBarrier: 0,
      evaluate: (w) => {
        if (w.length < 18) return null;
        const gaps = computeGapMap(w.slice(-40));
        let overdue = 0;
        for (let d = 1; d <= 9; d += 1) if (gaps[d]! > gaps[overdue]!) overdue = d;
        if (gaps[overdue]! < 18) return null;
        return makeSig('DIGITMATCH', `Dígito ${overdue} ausente há ${gaps[overdue]} ticks → Igual a ${overdue}`, overdue, 'MATCH');
      },
    },
    {
      id: 'MATCH_IMMEDIATE_ECHO',
      name: 'Matches (10%): Eco Imediato do Último Dígito',
      shortName: 'Matches = Último',
      category: 'MATCH_DIFF',
      description: 'Aposta DIGITMATCH na repetição imediata do último dígito sorteado (payout ~790%).',
      contractFamily: 'DIGITMATCH',
      defaultBarrier: 0,
      evaluate: (w) => {
        if (w.length < 1) return null;
        const last = w[w.length - 1]!;
        return makeSig('DIGITMATCH', `Eco imediato → Igual a ${last}`, last, 'MATCH');
      },
    },
  ];
}

export const HISTORIAN_HYPOTHESIS_CATALOG: readonly HistorianHypothesisDefinition[] =
  buildOrthogonalCatalog();

export const MARKOV_MODEL_RULE_ID = 'MARKOV_TRAINED_10X10';

export function getHistorianHypothesisById(id: string | null | undefined): HistorianHypothesisDefinition | null {
  if (!id) return null;
  return HISTORIAN_HYPOTHESIS_CATALOG.find((h) => h.id === id) ?? null;
}

// ============================================================================
// BATERIA FORENSE DE ALEATORIEDADE (6 TESTES INDEPENDENTES)
// ============================================================================

export function computeForensicRandomnessBattery(
  digits: readonly number[],
  precomputedMarkov?: MarkovTransitionMatrix
): ForensicRandomnessBattery {
  const n = digits.length;
  const counts = new Array<number>(10).fill(0);
  let evenCount = 0;
  for (const d of digits) {
    if (d >= 0 && d <= 9) {
      counts[d]! += 1;
      if (d % 2 === 0) evenCount += 1;
    }
  }
  const oddCount = n - evenCount;

  // 1) Uniformidade Qui-Quadrado (df = 9)
  const expected = n / 10;
  let chi2 = 0;
  if (expected > 0) {
    for (let d = 0; d <= 9; d += 1) {
      const diff = counts[d]! - expected;
      chi2 += (diff * diff) / expected;
    }
  }
  const chiSquarePValue = n >= 10 ? chiSquareUpperTail(chi2, 9) : 1;

  // 2) Independência de Markov 1ª Ordem (df = 81)
  const markov = precomputedMarkov ?? computeMarkovTransitionMatrix(digits);

  // 3) Runs de Paridade (Wald-Wolfowitz) + 4) Repetições Seriais (d_t == d_{t-1})
  let runs = n > 0 ? 1 : 0;
  let alternations = 0;
  let serialRepeats = 0;
  for (let i = 1; i < n; i += 1) {
    if (digits[i]! % 2 !== digits[i - 1]! % 2) {
      runs += 1;
      alternations += 1;
    }
    if (digits[i] === digits[i - 1]) {
      serialRepeats += 1;
    }
  }

  let runsZScore = 0;
  let runsPValue = 1;
  let expectedAltPct = 50;
  if (n > 1 && evenCount > 0 && oddCount > 0) {
    const mu = 1 + (2 * evenCount * oddCount) / n;
    const vr = (2 * evenCount * oddCount * (2 * evenCount * oddCount - n)) / (n * n * (n - 1));
    expectedAltPct = ((mu - 1) / (n - 1)) * 100;
    if (vr > 0) {
      runsZScore = (runs - mu) / Math.sqrt(vr);
      runsPValue = Math.min(1, 2 * normalUpperTail(Math.abs(runsZScore)));
    }
  }
  const observedAltPct = n > 1 ? (alternations / (n - 1)) * 100 : 50;

  const transCount = Math.max(0, n - 1);
  const serialRepeatPct = transCount > 0 ? (serialRepeats / transCount) * 100 : 10;
  const serialSd = transCount > 0 ? Math.sqrt(transCount * 0.1 * 0.9) : 1;
  const serialRepeatZScore = transCount > 0 ? (serialRepeats - transCount * 0.1) / serialSd : 0;
  const serialRepeatPValue = transCount > 10 ? Math.min(1, 2 * normalUpperTail(Math.abs(serialRepeatZScore))) : 1;

  // 5) Gap médio observado entre aparições do mesmo dígito (teórico = 10.0)
  const lastSeen = new Array<number>(10).fill(-1);
  let gapSum = 0;
  let gapCount = 0;
  for (let i = 0; i < n; i += 1) {
    const d = digits[i]!;
    if (d >= 0 && d <= 9) {
      if (lastSeen[d]! >= 0) {
        gapSum += i - lastSeen[d]!;
        gapCount += 1;
      }
      lastSeen[d] = i;
    }
  }
  const meanGapTicks = gapCount > 0 ? gapSum / gapCount : 10;

  // 6) Entropia de Shannon & Autocorrelação lag-1
  let entropy = 0;
  if (n > 0) {
    for (let d = 0; d <= 9; d += 1) {
      const p = counts[d]! / n;
      if (p > 0) entropy -= p * Math.log2(p);
    }
  }
  const maxEntropyBits = Math.log2(10);
  const entropyEfficiencyPct = maxEntropyBits > 0 ? (entropy / maxEntropyBits) * 100 : 100;

  let mean = 0;
  for (const d of digits) mean += d;
  mean = n > 0 ? mean / n : 4.5;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const dev = digits[i]! - mean;
    den += dev * dev;
    if (i > 0) num += (digits[i - 1]! - mean) * dev;
  }
  const lag1Autocorr = den > 0 ? num / den : 0;

  // Índice Forense de Aleatoriedade (0..100): combina os 4 p-valores + eficiência de entropia
  const pValues = [chiSquarePValue, markov.pValueMarkov, runsPValue, serialRepeatPValue];
  const minP = Math.min(...pValues);
  const avgScore =
    pValues.reduce((acc, p) => acc + Math.min(1, p / 0.15), 0) / pValues.length;
  const randomnessIndexPct = Number(
    Math.max(0, Math.min(100, avgScore * 85 + (entropyEfficiencyPct / 100) * 15)).toFixed(1)
  );

  let verdict: ForensicRandomnessBattery['verdict'] = 'INDISTINGUIVEL_ALEATORIO';
  let verdictSummary =
    'Os 6 testes forenses (uniformidade, Markov 10×10, runs, repetições, gaps e entropia) confirmam comportamento indistinguível de um gerador criptográfico uniforme.';

  if (minP < 0.005) {
    verdict = 'ANOMALIA_ESTATISTICA';
    verdictSummary =
      'Anomalia estatística detectada em ao menos um teste forense (p < 0,005). Verifique se o padrão sobrevive ao Holdout Cego de 30% com EV líquido > 0.';
  } else if (minP < 0.05) {
    verdict = 'DESVIO_LEVE_ATENCAO';
    verdictSummary =
      'Pequena flutuação amostral (p < 0,05), esperada ao rodar 6 testes simultâneos. Só há vantagem real se alguma estratégia passar no Holdout Cego de 30%.';
  }

  return {
    sampleSize: n,
    digitCounts: counts,
    chiSquareUniform: Number(chi2.toFixed(2)),
    chiSquarePValue: Number(chiSquarePValue.toFixed(4)),
    markovChiSquare: markov.chiSquareMarkov,
    markovPValue: markov.pValueMarkov,
    evenPct: n > 0 ? Number(((evenCount / n) * 100).toFixed(2)) : 50,
    oddPct: n > 0 ? Number(((oddCount / n) * 100).toFixed(2)) : 50,
    observedAlternationPct: Number(observedAltPct.toFixed(2)),
    expectedAlternationPct: Number(expectedAltPct.toFixed(2)),
    runsZScore: Number(runsZScore.toFixed(2)),
    runsPValue: Number(runsPValue.toFixed(4)),
    serialRepeatPct: Number(serialRepeatPct.toFixed(2)),
    serialRepeatZScore: Number(serialRepeatZScore.toFixed(2)),
    serialRepeatPValue: Number(serialRepeatPValue.toFixed(4)),
    meanGapTicks: Number(meanGapTicks.toFixed(2)),
    shannonEntropyBits: Number(entropy.toFixed(4)),
    maxEntropyBits: Number(maxEntropyBits.toFixed(4)),
    entropyEfficiencyPct: Number(entropyEfficiencyPct.toFixed(2)),
    lag1Autocorr: Number(lag1Autocorr.toFixed(4)),
    randomnessIndexPct,
    verdict,
    verdictSummary,
  };
}

// ============================================================================
// AUDITORIA COMPLETA 70% TREINO / 30% HOLDOUT CEGO + CURVA DE EQUITY + BH/HOLM
// ============================================================================

interface SegmentEvalStats {
  trades: number;
  wins: number;
  totalNetReturnR: number;
  totalNetReturnRSq: number;
  totalPayoutRatioSum: number;
  totalBreakEvenProbSum: number;
  minPayoutRatio: number;
  maxPayoutRatio: number;
  maxDrawdownR: number;
  finalEquityR: number;
  equityCurve: number[];
  lastContractLabel: string;
}

function downsampleCurve(values: number[], maxPoints: number = 64): number[] {
  if (values.length <= maxPoints) return values.map((v) => Number(v.toFixed(2)));
  const out: number[] = [];
  const step = (values.length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i += 1) {
    out.push(Number(values[Math.round(i * step)]!.toFixed(2)));
  }
  return out;
}

function evaluateRuleOnSlice(
  evaluator: (windowDigits: readonly number[]) => HistorianSignal | null,
  defaultLabel: string,
  allDigits: readonly number[],
  startIdx: number,
  endIdxExclusive: number,
  payouts: LiveDigitPayoutMap,
  recordCurve: boolean
): SegmentEvalStats {
  let trades = 0;
  let wins = 0;
  let totalNetReturnR = 0;
  let totalNetReturnRSq = 0;
  let totalPayoutRatioSum = 0;
  let totalBreakEvenProbSum = 0;
  let minPayoutRatio = Infinity;
  let maxPayoutRatio = -Infinity;
  let equityR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;
  let lastContractLabel = defaultLabel;
  const rawCurve: number[] = recordCurve ? [0] : [];

  const safeStart = Math.max(40, startIdx);
  const safeEnd = Math.min(allDigits.length - 1, endIdxExclusive);

  for (let t = safeStart; t < safeEnd; t += 1) {
    const windowDigits = allDigits.slice(t - 39, t + 1);
    const signal = evaluator(windowDigits);
    if (!signal) continue;

    const nextDigit = allDigits[t + 1]!;
    const won = didDigitWinContract(nextDigit, signal.contractType, signal.barrier);
    const payoutRatio = resolveHistorianContractPayoutRatio(
      signal.contractType,
      signal.barrier,
      payouts,
      false
    );
    const netR = won ? payoutRatio : -1;

    trades += 1;
    if (won) wins += 1;
    totalNetReturnR += netR;
    totalNetReturnRSq += netR * netR;
    totalPayoutRatioSum += payoutRatio;
    totalBreakEvenProbSum += 1 / (1 + payoutRatio);
    if (payoutRatio < minPayoutRatio) minPayoutRatio = payoutRatio;
    if (payoutRatio > maxPayoutRatio) maxPayoutRatio = payoutRatio;
    equityR += netR;
    if (equityR > peakR) peakR = equityR;
    const dd = peakR - equityR;
    if (dd > maxDrawdownR) maxDrawdownR = dd;
    if (recordCurve) rawCurve.push(equityR);
    lastContractLabel = signal.contractLabel;
  }

  return {
    trades,
    wins,
    totalNetReturnR,
    totalNetReturnRSq,
    totalPayoutRatioSum,
    totalBreakEvenProbSum,
    minPayoutRatio: trades > 0 ? minPayoutRatio : 0,
    maxPayoutRatio: trades > 0 ? maxPayoutRatio : 0,
    maxDrawdownR,
    finalEquityR: equityR,
    equityCurve: recordCurve ? downsampleCurve(rawCurve, 64) : [],
    lastContractLabel,
  };
}

export function runHistorianAudit(params: {
  symbol: string;
  ticks: readonly HistorianTickSample[];
  payouts?: LiveDigitPayoutMap;
  minHoldoutTrades?: number;
  trainRatio?: number;
  catalog?: readonly HistorianHypothesisDefinition[];
  maxHouseEdgePct?: number;
}): HistorianAuditReport {
  const payouts = params.payouts ?? DEFAULT_LIVE_DIGIT_PAYOUTS;
  const baseCatalog = params.catalog ?? HISTORIAN_HYPOTHESIS_CATALOG;
  const minHoldoutTrades = Math.max(20, Math.round(params.minHoldoutTrades ?? 100));
  const trainRatio = Math.max(0.5, Math.min(0.85, params.trainRatio ?? 0.7));
  const maxHouseEdgePct =
    typeof params.maxHouseEdgePct === 'number' &&
    Number.isFinite(params.maxHouseEdgePct) &&
    params.maxHouseEdgePct > 0
      ? params.maxHouseEdgePct
      : DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT;

  const digits = params.ticks.map((t) => t.lastDigit);
  const totalTicks = digits.length;
  const splitIdx = Math.max(50, Math.floor(totalTicks * trainRatio));
  const trainTicks = Math.min(splitIdx, totalTicks);
  const holdoutTicks = Math.max(0, totalTicks - splitIdx);

  // 1) Matrizes de Markov: uma só nos 70% de treino (para política zero-leakage) e outra completa para o heatmap
  const { matrix: markovTrainMatrix, policy: learnedMarkovPolicy } = trainMarkovPolicyOnSlice(
    digits.slice(0, splitIdx),
    payouts,
    maxHouseEdgePct
  );
  const markovFullMatrix = computeMarkovTransitionMatrix(digits);
  const diagnostics = computeForensicRandomnessBattery(digits, markovFullMatrix);
  const contractEconomics = computeContractEconomics(payouts);

  // 2) Constrói a hipótese dinâmica do Modelo de Markov 10×10 treinado nos 70%
  const markovLearnedHypothesis: HistorianHypothesisDefinition = {
    id: MARKOV_MODEL_RULE_ID,
    name: 'Modelo Preditivo Markov 10×10 (Treinado nos 70%)',
    shortName: 'Markov 10×10 Treinado',
    category: 'MODELO_MARKOV',
    description:
      'Aprende a matriz de transição 10×10 exclusivamente nos 70% iniciais e escolhe para cada dígito o contrato de maior EV líquido, validando no holdout cego de 30%.',
    contractFamily: 'DIGITEVEN',
    evaluate: (w) => evaluateLearnedMarkovPolicySignal(w, learnedMarkovPolicy),
  };

  const fullCatalog: HistorianHypothesisDefinition[] = [markovLearnedHypothesis, ...baseCatalog];

  const rawEntries = fullCatalog.map((hyp) => {
    const defaultLabel = formatDigitContractLabel(hyp.contractFamily, hyp.defaultBarrier);
    const train = evaluateRuleOnSlice(hyp.evaluate, defaultLabel, digits, 40, splitIdx, payouts, false);
    const holdout = evaluateRuleOnSlice(
      hyp.evaluate,
      defaultLabel,
      digits,
      splitIdx,
      totalTicks - 1,
      payouts,
      true
    );

    const avgPayout =
      holdout.trades > 0
        ? holdout.totalPayoutRatioSum / holdout.trades
        : train.trades > 0
        ? train.totalPayoutRatioSum / train.trades
        : resolveHistorianContractPayoutRatio(hyp.contractFamily, hyp.defaultBarrier, payouts, false);

    const breakEvenProb =
      holdout.trades > 0
        ? holdout.totalBreakEvenProbSum / holdout.trades
        : 1 / (1 + avgPayout);
    const trainWinRate = train.trades > 0 ? train.wins / train.trades : 0;
    const trainEv = train.trades > 0 ? train.totalNetReturnR / train.trades : 0;
    const holdoutWinRate = holdout.trades > 0 ? holdout.wins / holdout.trades : 0;
    const holdoutEv = holdout.trades > 0 ? holdout.totalNetReturnR / holdout.trades : 0;
    const ci = wilsonInterval95(holdout.wins, holdout.trades);

    // Se a hipótese mistura contratos de payouts diferentes (ex.: Markov 10×10 sobre 40 contratos),
    // usa a variância empírica exata de netR por trade (elimina distorção da desigualdade de Jensen).
    const isMixedPayout =
      holdout.trades > 0 && holdout.maxPayoutRatio - holdout.minPayoutRatio > 0.02;

    let holdoutEvCi95Low: number;
    let holdoutEvCi95High: number;
    let pValueRaw: number;

    if (holdout.trades === 0) {
      holdoutEvCi95Low = -1;
      holdoutEvCi95High = 0;
      pValueRaw = 1;
    } else if (isMixedPayout) {
      const meanSq = holdout.totalNetReturnRSq / holdout.trades;
      const varianceR = Math.max(1e-6, meanSq - holdoutEv * holdoutEv);
      const seR = Math.sqrt(varianceR / holdout.trades);
      holdoutEvCi95Low = holdoutEv - 1.96 * seR;
      holdoutEvCi95High = holdoutEv + 1.96 * seR;
      pValueRaw = seR > 0 ? normalUpperTail(holdoutEv / seR) : 1;
    } else {
      holdoutEvCi95Low = ci.low * (1 + avgPayout) - 1;
      holdoutEvCi95High = ci.high * (1 + avgPayout) - 1;
      pValueRaw = binomialUpperTailPValue(holdout.wins, holdout.trades, breakEvenProb);
    }

    return {
      hyp,
      train,
      holdout,
      avgPayout,
      breakEvenProb,
      trainWinRate,
      trainEv,
      holdoutWinRate,
      holdoutEv,
      ci,
      holdoutEvCi95Low,
      holdoutEvCi95High,
      pValueRaw,
    };
  });

  const { qValuesBH, pValuesHolm } = applyMultipleTestingCorrections(
    rawEntries.map((e) => e.pValueRaw)
  );

  const results: HistorianHypothesisResult[] = rawEntries.map((entry, i) => {
    const qVal = qValuesBH[i] ?? 1;
    const pHolm = pValuesHolm[i] ?? 1;
    const rejectionReasons: string[] = [];

    if (entry.holdout.trades < minHoldoutTrades) {
      rejectionReasons.push(`Amostra insuficiente no holdout (${entry.holdout.trades} < ${minHoldoutTrades}).`);
    }
    if (entry.trainEv <= 0) {
      rejectionReasons.push(`EV negativo no treino 70% (${(entry.trainEv * 100).toFixed(2)}%).`);
    }
    if (entry.holdoutEv <= 0) {
      rejectionReasons.push(`EV negativo no holdout cego 30% (${(entry.holdoutEv * 100).toFixed(2)}%).`);
    }
    if (entry.holdoutEvCi95Low <= 0) {
      rejectionReasons.push(`IC95% inferior de EV não supera zero (${(entry.holdoutEvCi95Low * 100).toFixed(2)}%).`);
    }
    // Regra alinhada ao texto: correção Holm-Bonferroni (FWER ≤ 5%) decide a aprovação; q-BH reportado em paralelo
    if (pHolm >= 0.05 || qVal >= 0.05) {
      rejectionReasons.push(
        `Reprovado na correção Holm-Bonferroni de múltiplos testes (p_Holm = ${pHolm.toFixed(4)} ≥ 0,05; q_BH = ${qVal.toFixed(4)}).`
      );
    }

    const status: HistorianHypothesisResult['status'] =
      entry.holdout.trades < minHoldoutTrades
        ? 'AMOSTRA_INSUFICIENTE'
        : rejectionReasons.length === 0
        ? 'APROVADA'
        : 'REPROVADA';

    const mdeForModel = computeMinimumDetectableEv({
      holdoutTrades: Math.max(1, entry.holdout.trades || holdoutTicks),
      payoutRatio: entry.avgPayout,
      hypothesesCount: fullCatalog.length,
      alpha: 0.05,
      power: 0.8,
    });

    return {
      id: entry.hyp.id,
      name: entry.hyp.name,
      shortName: entry.hyp.shortName,
      category: entry.hyp.category,
      description: entry.hyp.description,
      contractFamily: entry.hyp.contractFamily,
      sampleContractLabel: entry.holdout.lastContractLabel || entry.train.lastContractLabel,
      payoutRatioUsed: Number(entry.avgPayout.toFixed(4)),
      breakEvenWinRatePct: Number((entry.breakEvenProb * 100).toFixed(2)),
      trainTrades: entry.train.trades,
      trainWins: entry.train.wins,
      trainWinRatePct: Number((entry.trainWinRate * 100).toFixed(2)),
      trainNetEvPerUsd: Number(entry.trainEv.toFixed(4)),
      holdoutTrades: entry.holdout.trades,
      holdoutWins: entry.holdout.wins,
      holdoutWinRatePct: Number((entry.holdoutWinRate * 100).toFixed(2)),
      holdoutWinRateCi95LowPct: Number((entry.ci.low * 100).toFixed(2)),
      holdoutWinRateCi95HighPct: Number((entry.ci.high * 100).toFixed(2)),
      holdoutNetEvPerUsd: Number(entry.holdoutEv.toFixed(4)),
      holdoutEvCi95LowUsd: Number(entry.holdoutEvCi95Low.toFixed(4)),
      holdoutEvCi95HighUsd: Number(entry.holdoutEvCi95High.toFixed(4)),
      holdoutMaxDrawdownR: Number(entry.holdout.maxDrawdownR.toFixed(2)),
      holdoutFinalEquityR: Number(entry.holdout.finalEquityR.toFixed(2)),
      holdoutEquityCurve: entry.holdout.equityCurve,
      holdoutPValueRaw: Number(entry.pValueRaw.toFixed(6)),
      holdoutQValueBH: qVal,
      holdoutPValueHolm: pHolm,
      holdoutMinDetectableEvUsd: mdeForModel.minDetectableEvUsd,
      status,
      rejectionReasons,
    };
  });

  results.sort((a, b) => {
    const rank = (s: HistorianHypothesisResult['status']) =>
      s === 'APROVADA' ? 0 : s === 'REPROVADA' ? 1 : 2;
    const rs = rank(a.status) - rank(b.status);
    if (rs !== 0) return rs;
    return b.holdoutNetEvPerUsd - a.holdoutNetEvPerUsd;
  });

  const approvedResults = results.filter((r) => r.status === 'APROVADA');
  const bestByHoldoutEv =
    results.find((r) => r.holdoutTrades >= Math.min(30, minHoldoutTrades)) ?? results[0] ?? null;

  // Menor EV detectável (MDE) para o tamanho atual do holdout (80% de potência, Holm α = 0,05 / M)
  const mdeHoldoutN = Math.max(1, holdoutTicks);
  const mdeByContract: MinimumDetectableEvRow[] = contractEconomics.map((econ) => {
    const payoutRatio = resolveHistorianContractPayoutRatio(
      econ.contractType,
      econ.barrier,
      payouts,
      false
    );
    const mde = computeMinimumDetectableEv({
      holdoutTrades: mdeHoldoutN,
      payoutRatio,
      hypothesesCount: results.length,
      alpha: 0.05,
      power: 0.8,
    });
    const requiredEdgeAboveFairPct = Number(
      Math.max(0, mde.minDetectableWinRatePct - econ.winProbPct).toFixed(2)
    );
    return {
      bucket: econ.bucket,
      label: econ.label,
      winProbPct: econ.winProbPct,
      payoutRatio: Number(payoutRatio.toFixed(4)),
      breakEvenWinRatePct: econ.breakEvenWinRatePct,
      liveHouseEdgePct: econ.liveHouseEdgePct,
      holdoutTradesBasis: mdeHoldoutN,
      minDetectableEvUsd: mde.minDetectableEvUsd,
      minDetectableEvPct: mde.minDetectableEvPct,
      minDetectableWinRatePct: mde.minDetectableWinRatePct,
      requiredEdgeAboveFairPct,
    };
  });
  const evenOddMde =
    mdeByContract.find((r) => r.bucket === 'EVEN_ODD') ?? mdeByContract[0];
  const minimumDetectableEv: MinimumDetectableEvSummary = {
    holdoutTicks: mdeHoldoutN,
    hypothesesTested: results.length,
    alphaFamilyWise: 0.05,
    alphaPerTestBonferroni: Number((0.05 / Math.max(1, results.length)).toFixed(6)),
    targetPowerPct: 80,
    headlineEvenOddEvPct: evenOddMde?.minDetectableEvPct ?? 0,
    byContract: mdeByContract,
  };

  const honestyGatePassed = approvedResults.length > 0;
  const honestyGateMessage = honestyGatePassed
    ? `${approvedResults.length} modelo(s) superaram a margem da Deriv no Holdout Cego de 30% após correção Holm-Bonferroni (p_Holm < 0,05; FWER ≤ 5%).`
    : `Nenhuma das ${results.length} estratégias ortogonais (incluindo o Modelo de Markov 10×10) passou na correção Holm-Bonferroni (p_Holm < 0,05) no Holdout Cego de 30%. Conta Real permanece protegida; em Conta Demo você pode testar o Pulso Adaptativo Multi-Contrato.`;

  return {
    symbol: params.symbol,
    generatedAtIso: new Date().toISOString(),
    totalTicks,
    trainTicks,
    holdoutTicks,
    startEpoch: params.ticks.length > 0 ? params.ticks[0]!.epoch : null,
    endEpoch: params.ticks.length > 0 ? params.ticks[params.ticks.length - 1]!.epoch : null,
    payoutSource: payouts.source,
    hypothesesTested: results.length,
    minHoldoutTrades,
    diagnostics,
    markovTrainMatrix,
    markovFullMatrix,
    learnedMarkovPolicy,
    contractEconomics,
    minimumDetectableEv,
    results,
    approvedResults,
    bestByHoldoutEv,
    honestyGatePassed,
    honestyGateMessage,
  };
}

// ============================================================================
// TESTE DE CONTROLE (CSPRNG UNIFORME — FALSOS POSITIVOS <= 5% COM IC 95%)
// E TESTE DE POTÊNCIA (INJEÇÃO DE VIESES CONHECIDOS)
// ============================================================================

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateSyntheticUniformDigitTicks(
  count: number,
  seed: number
): HistorianTickSample[] {
  const rng = mulberry32(seed);
  const baseEpoch = 1700000000;
  const ticks: HistorianTickSample[] = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const d = Math.floor(rng() * 10);
    ticks[i] = { epoch: baseEpoch + i, price: 1000 + d / 100, lastDigit: d };
  }
  return ticks;
}

/**
 * Gera uma série sintética de dígitos com viés controlado e conhecido para Teste de Potência.
 */
export function generateBiasedDigitTicks(params: {
  count: number;
  seed: number;
  biasType: HistorianPowerBiasType;
  biasStrength: number;
}): HistorianTickSample[] {
  const { count, seed, biasType, biasStrength } = params;
  const rng = mulberry32(seed);
  const baseEpoch = 1700000000;
  const ticks: HistorianTickSample[] = new Array(count);
  let prevDigit = Math.floor(rng() * 10);

  for (let i = 0; i < count; i += 1) {
    let d: number;
    if (biasType === 'PARITY_ALTERNATION') {
      const pAlt = Math.max(0.05, Math.min(0.95, 0.5 + biasStrength));
      const prevParity = prevDigit % 2;
      const nextParity = rng() < pAlt ? 1 - prevParity : prevParity;
      const idx = Math.floor(rng() * 5);
      d = nextParity === 0 ? idx * 2 : idx * 2 + 1;
    } else if (biasType === 'DIGIT_REPEAT_AVOID') {
      const pRepeat = Math.max(0.0, Math.min(0.5, 0.1 - biasStrength));
      if (rng() < pRepeat) {
        d = prevDigit;
      } else {
        const pick = Math.floor(rng() * 9);
        d = pick >= prevDigit ? pick + 1 : pick;
      }
    } else {
      // HIGH_ZONE_BIAS: probabilidade de 5..9 = 0.5 + biasStrength
      const pHigh = Math.max(0.05, Math.min(0.95, 0.5 + biasStrength));
      const isHigh = rng() < pHigh;
      const idx = Math.floor(rng() * 5);
      d = isHigh ? 5 + idx : idx;
    }
    prevDigit = d;
    ticks[i] = { epoch: baseEpoch + i, price: 1000 + d / 100, lastDigit: d };
  }

  return ticks;
}

export function runHistorianControlTest(params?: {
  trials?: number;
  sampleSizePerTrial?: number;
  payouts?: LiveDigitPayoutMap;
  fairZeroEv?: boolean;
  minHoldoutTrades?: number;
  seedBase?: number;
}): HistorianControlTestResult {
  const trials = Math.max(5, Math.min(5000, Math.round(params?.trials ?? 20)));
  const sampleSizePerTrial = Math.max(500, Math.round(params?.sampleSizePerTrial ?? 3500));
  const seedBase = params?.seedBase ?? 20261230;
  const useFair = Boolean(params?.fairZeroEv);
  const payouts = useFair
    ? FAIR_ZERO_EV_DIGIT_PAYOUTS
    : params?.payouts ?? DEFAULT_LIVE_DIGIT_PAYOUTS;
  const minHoldoutTrades =
    params?.minHoldoutTrades ?? Math.min(100, Math.max(40, Math.floor(sampleSizePerTrial * 0.02)));

  let trialsWithAnyApproval = 0;
  for (let k = 0; k < trials; k += 1) {
    const ticks = generateSyntheticUniformDigitTicks(sampleSizePerTrial, seedBase + k * 7919);
    const report = runHistorianAudit({
      symbol: `CONTROL_${k + 1}`,
      ticks,
      payouts,
      minHoldoutTrades,
    });
    if (report.approvedResults.length > 0) trialsWithAnyApproval += 1;
  }

  const falsePositiveRatePct = Number(((trialsWithAnyApproval / trials) * 100).toFixed(2));
  const ci = wilsonInterval95(trialsWithAnyApproval, trials);
  const falsePositiveCi95LowPct = Number((ci.low * 100).toFixed(2));
  const falsePositiveCi95HighPct = Number((ci.high * 100).toFixed(2));
  const isFairPayout =
    useFair ||
    Math.abs((payouts.benchmarkPayoutEvenOdd ?? payouts.payoutEvenOdd ?? payouts.payout50) - 1.0) <
      1e-6;

  return {
    trials,
    sampleSizePerTrial,
    hypothesesPerTrial: HISTORIAN_HYPOTHESIS_CATALOG.length + 1,
    trialsWithAnyApproval,
    falsePositiveRatePct,
    falsePositiveCi95LowPct,
    falsePositiveCi95HighPct,
    payoutMode: isFairPayout ? 'FAIR_ZERO_EV' : 'LIVE_DERIV',
    passed: falsePositiveRatePct <= 5.0,
  };
}

/**
 * Teste de Potência: injeta vieses conhecidos em séries sintéticas e mede a taxa de detecção
 * (com intervalo de confiança Wilson 95%) do motor de auditoria completo.
 */
export function runHistorianPowerTest(params: {
  trials?: number;
  sampleSizePerTrial?: number;
  biasType: HistorianPowerBiasType;
  biasStrength: number;
  payouts?: LiveDigitPayoutMap;
  minHoldoutTrades?: number;
  seedBase?: number;
}): HistorianPowerTestResult {
  const trials = Math.max(5, Math.min(1000, Math.round(params.trials ?? 40)));
  const sampleSizePerTrial = Math.max(1000, Math.round(params.sampleSizePerTrial ?? 4000));
  const seedBase = params.seedBase ?? 20261299;
  const payouts = params.payouts ?? FAIR_ZERO_EV_DIGIT_PAYOUTS;
  const minHoldoutTrades =
    params.minHoldoutTrades ?? Math.min(100, Math.max(40, Math.floor(sampleSizePerTrial * 0.02)));

  let detectedTrials = 0;
  for (let k = 0; k < trials; k += 1) {
    const ticks = generateBiasedDigitTicks({
      count: sampleSizePerTrial,
      seed: seedBase + k * 6151,
      biasType: params.biasType,
      biasStrength: params.biasStrength,
    });
    const report = runHistorianAudit({
      symbol: `POWER_${params.biasType}_${k + 1}`,
      ticks,
      payouts,
      minHoldoutTrades,
    });
    if (report.approvedResults.length > 0) detectedTrials += 1;
  }

  const detectionRatePct = Number(((detectedTrials / trials) * 100).toFixed(2));
  const ci = wilsonInterval95(detectedTrials, trials);
  const refPayout =
    params.biasType === 'DIGIT_REPEAT_AVOID'
      ? resolveHistorianContractPayoutRatio('DIGITDIFF', 0, payouts, false)
      : resolveHistorianContractPayoutRatio('DIGITEVEN', undefined, payouts, false);
  const holdoutTicksEst = Math.max(1, Math.floor(sampleSizePerTrial * 0.3));
  const mde = computeMinimumDetectableEv({
    holdoutTrades: holdoutTicksEst,
    payoutRatio: refPayout,
    hypothesesCount: HISTORIAN_HYPOTHESIS_CATALOG.length + 1,
  });

  return {
    trials,
    sampleSizePerTrial,
    biasType: params.biasType,
    biasStrength: params.biasStrength,
    detectedTrials,
    detectionRatePct,
    detectionCi95LowPct: Number((ci.low * 100).toFixed(2)),
    detectionCi95HighPct: Number((ci.high * 100).toFixed(2)),
    theoreticalMdeEvPct: mde.minDetectableEvPct,
  };
}

// ============================================================================
// MONITOR MULTI-HORIZONTE (10 / 25 / 50 / 100) + TIMELINE DE BLOCOS DE 25 + GAPS
// ============================================================================

function computeBlock25Snapshot(
  digits: readonly number[],
  blockIndex: number,
  label: string
): Block25Snapshot {
  const size = digits.length;
  const counts = new Array<number>(10).fill(0);
  let evenCount = 0;
  let lowCount = 0;
  let lowExtremeCount = 0;
  let midCount = 0;
  let highExtremeCount = 0;

  for (const d of digits) {
    if (d >= 0 && d <= 9) {
      counts[d]! += 1;
      if (d % 2 === 0) evenCount += 1;
      if (d <= 4) lowCount += 1;
      if (d <= 2) lowExtremeCount += 1;
      else if (d <= 6) midCount += 1;
      else highExtremeCount += 1;
    }
  }

  const oddCount = size - evenCount;
  const highCount = size - lowCount;
  const parityZScore = size > 0 ? Number(((evenCount - size * 0.5) / Math.sqrt(size * 0.25)).toFixed(2)) : 0;

  let alternationCount = 0;
  let runs = size > 0 ? 1 : 0;
  for (let i = 1; i < size; i += 1) {
    if (digits[i]! % 2 !== digits[i - 1]! % 2) {
      alternationCount += 1;
      runs += 1;
    }
  }

  const alternationPct = size > 1 ? Number(((alternationCount / (size - 1)) * 100).toFixed(1)) : 50;
  const streak = getTailParityStreak(digits);

  let hottestDigit = 0;
  let coldestDigit = 0;
  for (let d = 1; d <= 9; d += 1) {
    if (counts[d]! > counts[hottestDigit]!) hottestDigit = d;
    if (counts[d]! < counts[coldestDigit]!) coldestDigit = d;
  }

  const expected = size / 10;
  let chiSquare = 0;
  let klDivergence = 0;
  if (size > 0) {
    for (let d = 0; d <= 9; d += 1) {
      const diff = counts[d]! - expected;
      chiSquare += (diff * diff) / expected;
      const p = counts[d]! / size;
      if (p > 0) klDivergence += p * Math.log2(p / 0.1);
    }
  }

  let runsZScore = 0;
  if (size > 2 && evenCount > 0 && oddCount > 0) {
    const mu = 1 + (2 * evenCount * oddCount) / size;
    const variance = (2 * evenCount * oddCount * (2 * evenCount * oddCount - size)) / (size * size * (size - 1));
    if (variance > 0) runsZScore = (runs - mu) / Math.sqrt(variance);
  }

  let dominantRegime: Block25Snapshot['dominantRegime'] = 'EQUILIBRADO';
  if (alternationPct >= 66) dominantRegime = 'ALTERNANCIA';
  else if (evenCount >= Math.ceil(size * 0.64)) dominantRegime = 'SEQUENCIA_PAR';
  else if (oddCount >= Math.ceil(size * 0.64)) dominantRegime = 'SEQUENCIA_IMPAR';
  else if (highExtremeCount >= Math.ceil(size * 0.44)) dominantRegime = 'EXTREMO_ALTO';
  else if (lowExtremeCount >= Math.ceil(size * 0.44)) dominantRegime = 'EXTREMO_BAIXO';

  return {
    blockIndex,
    label,
    digits: [...digits],
    size,
    evenCount,
    oddCount,
    evenPct: size > 0 ? Number(((evenCount / size) * 100).toFixed(1)) : 50,
    parityZScore,
    lowCount,
    highCount,
    highPct: size > 0 ? Number(((highCount / size) * 100).toFixed(1)) : 50,
    lowExtremeCount,
    midCount,
    highExtremeCount,
    alternationCount,
    alternationPct,
    currentParityStreakType: streak.isEven ? 'PAR' : 'IMPAR',
    currentParityStreakLen: streak.length,
    hottestDigit,
    hottestCount: counts[hottestDigit] ?? 0,
    coldestDigit,
    coldestCount: counts[coldestDigit] ?? 0,
    chiSquare: Number(chiSquare.toFixed(2)),
    klDivergenceBits: Number(klDivergence.toFixed(3)),
    runsZScore: Number(runsZScore.toFixed(2)),
    dominantRegime,
  };
}

export function analyzeMultiHorizonDigits(
  recentDigits: readonly number[],
  maxBlocks: number = 8
): MultiHorizonMonitorState {
  const totalLiveTicks = recentDigits.length;
  const liveMarkov = computeMarkovTransitionMatrix(recentDigits);

  if (totalLiveTicks === 0) {
    return {
      totalLiveTicks: 0,
      hasFullBlock25: false,
      latestDigit: null,
      currentBlock: null,
      blockTimeline: [],
      horizons: [10, 25, 50, 100].map((w) => ({
        windowSize: w,
        availableTicks: 0,
        evenPct: 50,
        highPct: 50,
        alternationPct: 50,
        entropyPct: 100,
        biasLabel: 'Aguardando ticks',
      })),
      digitGaps: Array.from({ length: 10 }, (_, d) => ({
        digit: d,
        ticksSinceLastSeen: 0,
        hazardPercentilePct: 0,
        count25: 0,
        count100: 0,
        zScore25: 0,
      })),
      liveMarkov,
      mostOverdueDigit: null,
      hottestLiveDigit: null,
    };
  }

  const latestDigit = recentDigits[totalLiveTicks - 1]!;
  const currentSlice = recentDigits.slice(-25);
  const currentBlock = computeBlock25Snapshot(
    currentSlice,
    0,
    currentSlice.length === 25 ? 'Atual' : `Atual (${currentSlice.length}/25)`
  );

  // Timeline de blocos não sobrepostos de 25 dígitos (do mais antigo para o mais recente)
  const reverseBlocks: Block25Snapshot[] = [];
  for (let b = 0; b < maxBlocks; b += 1) {
    const end = totalLiveTicks - b * 25;
    const start = end - 25;
    if (start < 0) break;
    const slice = recentDigits.slice(start, end);
    reverseBlocks.push(computeBlock25Snapshot(slice, b, b === 0 ? 'Atual' : `-${b}`));
  }
  const blockTimeline = reverseBlocks.reverse();

  // Resumo multi-horizonte (10, 25, 50, 100 ticks)
  const horizons: HorizonScaleSummary[] = [10, 25, 50, 100].map((w) => {
    const sl = recentDigits.slice(-w);
    const len = sl.length;
    if (len === 0) {
      return {
        windowSize: w,
        availableTicks: 0,
        evenPct: 50,
        highPct: 50,
        alternationPct: 50,
        entropyPct: 100,
        biasLabel: 'Sem dados',
      };
    }
    let ev = 0;
    let hi = 0;
    let alts = 0;
    const cnt = new Array<number>(10).fill(0);
    for (let i = 0; i < len; i += 1) {
      const d = sl[i]!;
      cnt[d]! += 1;
      if (d % 2 === 0) ev += 1;
      if (d >= 5) hi += 1;
      if (i > 0 && d % 2 !== sl[i - 1]! % 2) alts += 1;
    }
    let ent = 0;
    for (let d = 0; d <= 9; d += 1) {
      const p = cnt[d]! / len;
      if (p > 0) ent -= p * Math.log2(p);
    }
    const evenPct = Number(((ev / len) * 100).toFixed(1));
    const highPct = Number(((hi / len) * 100).toFixed(1));
    const alternationPct = len > 1 ? Number(((alts / (len - 1)) * 100).toFixed(1)) : 50;
    const entropyPct = Number(((ent / Math.log2(10)) * 100).toFixed(1));

    let biasLabel = 'Equilibrado';
    if (Math.abs(evenPct - 50) >= 12) biasLabel = evenPct > 50 ? 'Mais Par' : 'Mais Ímpar';
    else if (Math.abs(highPct - 50) >= 12) biasLabel = highPct > 50 ? 'Mais Alto (5–9)' : 'Mais Baixo (0–4)';
    else if (alternationPct >= 62) biasLabel = 'Alternando';
    else if (alternationPct <= 38) biasLabel = 'Em blocos';

    return {
      windowSize: w,
      availableTicks: len,
      evenPct,
      highPct,
      alternationPct,
      entropyPct,
      biasLabel,
    };
  });

  // Gaps geométricos e contagens por dígito 0..9
  const gapsRaw = computeGapMap(recentDigits);
  const w25 = recentDigits.slice(-25);
  const w100 = recentDigits.slice(-100);
  const c25 = new Array<number>(10).fill(0);
  const c100 = new Array<number>(10).fill(0);
  for (const d of w25) c25[d]! += 1;
  for (const d of w100) c100[d]! += 1;

  const digitGaps: DigitGapMetric[] = Array.from({ length: 10 }, (_, d) => {
    const gap = gapsRaw[d] ?? 0;
    const hazard = (1 - Math.pow(0.9, gap)) * 100;
    const expected25 = w25.length * 0.1;
    const sd25 = Math.sqrt(Math.max(0.1, w25.length * 0.1 * 0.9));
    return {
      digit: d,
      ticksSinceLastSeen: gap,
      hazardPercentilePct: Number(hazard.toFixed(1)),
      count25: c25[d] ?? 0,
      count100: c100[d] ?? 0,
      zScore25: Number(((c25[d]! - expected25) / sd25).toFixed(2)),
    };
  });

  const mostOverdueDigit = [...digitGaps].sort((a, b) => b.ticksSinceLastSeen - a.ticksSinceLastSeen)[0] ?? null;
  const hottestLiveDigit = [...digitGaps].sort((a, b) => b.count25 - a.count25 || b.count100 - a.count100)[0] ?? null;

  return {
    totalLiveTicks,
    hasFullBlock25: totalLiveTicks >= 25,
    latestDigit,
    currentBlock,
    blockTimeline,
    horizons,
    digitGaps,
    liveMarkov,
    mostOverdueDigit,
    hottestLiveDigit,
  };
}

// ============================================================================
// MOTOR DE PULSO ADAPTATIVO MULTI-CONTRATO (RESPONSIVO A CADA TICK EM DEMO)
// ============================================================================

const SENSITIVITY_THRESHOLDS: Record<HistorianSensitivity, number> = {
  CONSERVATIVE: 66,
  BALANCED: 48,
  ACTIVE: 0, // Dispara sempre no contrato de maior score a cada tick
};

/**
 * Avalia em tempo real TODOS os contratos habilitados combinando:
 * - Pressão do Bloco de 25 dígitos (0..40 pts)
 * - Alinhamento Multi-Horizonte 10/25/50 (0..25 pts)
 * - Matriz de Markov 10×10 + Gap Geométrico (0..20 pts)
 * - Eficiência de Custo Real da Deriv no stake atual (0..15 pts)
 *
 * Funciona a partir de 3 ticks (não fica congelado esperando 25 ticks ou extremos raros).
 */
export function evaluateAdaptiveHistorianPulse(params: {
  recentDigits: readonly number[];
  payouts: LiveDigitPayoutMap;
  sensitivity: HistorianSensitivity;
  enabledBuckets?: readonly HistorianContractBucket[];
  referenceMarkov?: MarkovTransitionMatrix | null;
  /** Filtro rígido de margem da casa (%) no stake efetivo (padrão 4,0%). */
  maxHouseEdgePct?: number;
}): AdaptivePulseDecision {
  const { recentDigits, payouts, sensitivity } = params;
  const thresholdRequired = SENSITIVITY_THRESHOLDS[sensitivity];
  const maxHouseEdgePct =
    typeof params.maxHouseEdgePct === 'number' && Number.isFinite(params.maxHouseEdgePct)
      ? Math.max(0, params.maxHouseEdgePct)
      : DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT;
  const enabledSet = new Set<HistorianContractBucket>(
    params.enabledBuckets && params.enabledBuckets.length > 0
      ? params.enabledBuckets
      : ALL_HISTORIAN_CONTRACT_BUCKETS
  );

  if (recentDigits.length < 3) {
    return {
      shouldFire: false,
      sensitivity,
      thresholdRequired,
      maxHouseEdgePct,
      topScore: 0,
      selected: null,
      candidates: [],
      summary: `Aguardando mínimo de 3 ticks ao vivo (${recentDigits.length}/3) para calibrar o Pulso Adaptativo.`,
    };
  }

  const monitor = analyzeMultiHorizonDigits(recentDigits, 4);
  const economics = computeContractEconomics(payouts);
  const econMap = new Map(economics.map((e) => [e.bucket, e]));
  const markov =
    params.referenceMarkov && params.referenceMarkov.sampleTransitions >= 500
      ? params.referenceMarkov
      : monitor.liveMarkov;

  const latest = recentDigits[recentDigits.length - 1]!;
  const rowProbs = markov.probs[latest] ?? new Array<number>(10).fill(0.1);
  const blk = monitor.currentBlock!;
  const h10 = monitor.horizons[0]!;
  const h25 = monitor.horizons[1]!;
  const h50 = monitor.horizons[2]!;
  const streak = getTailParityStreak(recentDigits);

  const costScoreFor = (bucket: HistorianContractBucket): { score: number; houseEdgePct: number } => {
    const row = econMap.get(bucket);
    const he = row?.liveHouseEdgePct ?? 3.5;
    // Quanto menor a margem da corretora (ex.: 2.4%), mais pontos de eficiência (até 15)
    const score = Math.max(0, Math.min(15, 15 - Math.max(0, he - 2.0) * 2.5));
    return { score: Number(score.toFixed(1)), houseEdgePct: he };
  };

  const candidates: AdaptivePulseCandidate[] = [];

  // 1) EVEN_ODD (Par / Ímpar 50%)
  if (enabledSet.has('EVEN_ODD')) {
    const markovEvenProb = rowProbs[0]! + rowProbs[2]! + rowProbs[4]! + rowProbs[6]! + rowProbs[8]!;
    const preferEven =
      blk.alternationPct >= 62
        ? latest % 2 !== 0
        : blk.evenPct <= 50;
    const contractType: DigitContractCode = preferEven ? 'DIGITEVEN' : 'DIGITODD';
    const payoutRatio = resolveHistorianContractPayoutRatio(contractType, undefined, payouts, true);

    const parityImbalance = Math.abs(blk.evenPct - 50); // 0..50
    const altStrength = Math.abs(blk.alternationPct - 50); // 0..50
    const block25Score = Math.min(40, Math.max(parityImbalance * 1.4, altStrength * 1.3) + streak.length * 4);
    const alignedMulti =
      (preferEven && h10.evenPct <= 50 && h25.evenPct <= 50) ||
      (!preferEven && h10.evenPct >= 50 && h25.evenPct >= 50);
    const multiHorizonScore = Math.min(
      25,
      (alignedMulti ? 14 : 6) + Math.abs(h10.evenPct - 50) * 0.35 + (h50.availableTicks >= 30 ? 4 : 0)
    );
    const markovEdge = preferEven ? markovEvenProb - 0.5 : 0.5 - markovEvenProb;
    const markovGapScore = Math.max(0, Math.min(20, 8 + markovEdge * 120));
    const { score: costEfficiencyScore, houseEdgePct } = costScoreFor('EVEN_ODD');

    const totalScore = Number(
      Math.min(100, block25Score + multiHorizonScore + markovGapScore + costEfficiencyScore).toFixed(1)
    );
    const reason =
      blk.alternationPct >= 62
        ? `Bloco 25 em alternância (${blk.alternationPct}%) · último ${latest} → ${preferEven ? 'Par' : 'Ímpar'}`
        : `Bloco 25 (${blk.evenCount}P/${blk.oddCount}I) + streak ${streak.length}x → ${preferEven ? 'Par' : 'Ímpar'}`;

    candidates.push({
      bucket: 'EVEN_ODD',
      signal: makeSig(contractType, reason, undefined, 'EVEN_ODD'),
      payoutRatio,
      houseEdgePct,
      passesHouseEdgeFilter: houseEdgePct <= maxHouseEdgePct + 1e-6,
      block25Score: Number(block25Score.toFixed(1)),
      multiHorizonScore: Number(multiHorizonScore.toFixed(1)),
      markovGapScore: Number(markovGapScore.toFixed(1)),
      costEfficiencyScore,
      totalScore,
    });
  }

  // 2) OU_50 (Over 4 / Under 5)
  if (enabledSet.has('OU_50')) {
    const preferOver4 = blk.highPct <= 50;
    const contractType: DigitContractCode = preferOver4 ? 'DIGITOVER' : 'DIGITUNDER';
    const barrier = preferOver4 ? 4 : 5;
    const payoutRatio = resolveHistorianContractPayoutRatio(contractType, barrier, payouts, true);

    const hlImbalance = Math.abs(blk.highPct - 50);
    const block25Score = Math.min(40, hlImbalance * 1.45 + (latest <= 4 === preferOver4 ? 7 : 2));
    const aligned =
      (preferOver4 && h10.highPct <= 50 && h25.highPct <= 50) ||
      (!preferOver4 && h10.highPct >= 50 && h25.highPct >= 50);
    const multiHorizonScore = Math.min(25, (aligned ? 14 : 6) + Math.abs(h10.highPct - 50) * 0.35);
    const markovHighProb = rowProbs[5]! + rowProbs[6]! + rowProbs[7]! + rowProbs[8]! + rowProbs[9]!;
    const markovEdge = preferOver4 ? markovHighProb - 0.5 : 0.5 - markovHighProb;
    const markovGapScore = Math.max(0, Math.min(20, 8 + markovEdge * 120));
    const { score: costEfficiencyScore, houseEdgePct } = costScoreFor('OU_50');

    const totalScore = Number(
      Math.min(100, block25Score + multiHorizonScore + markovGapScore + costEfficiencyScore).toFixed(1)
    );
    candidates.push({
      bucket: 'OU_50',
      signal: makeSig(
        contractType,
        `Bloco 25 (${blk.lowCount} baixos / ${blk.highCount} altos) → ${preferOver4 ? 'Acima de 4' : 'Abaixo de 5'}`,
        barrier,
        'OU_50'
      ),
      payoutRatio,
      houseEdgePct,
      passesHouseEdgeFilter: houseEdgePct <= maxHouseEdgePct + 1e-6,
      block25Score: Number(block25Score.toFixed(1)),
      multiHorizonScore: Number(multiHorizonScore.toFixed(1)),
      markovGapScore: Number(markovGapScore.toFixed(1)),
      costEfficiencyScore,
      totalScore,
    });
  }

  // 2.5) OU_60 (Over 3 / Under 6 — 60% teórico, mais flexível com barreiras 0..9 da Deriv)
  if (enabledSet.has('OU_60')) {
    const low60Count = blk.digits.filter((d) => d <= 3).length;
    const high60Count = blk.digits.filter((d) => d >= 6).length;
    const preferUnder6 = high60Count >= low60Count;
    const contractType: DigitContractCode = preferUnder6 ? 'DIGITUNDER' : 'DIGITOVER';
    const barrier = preferUnder6 ? 6 : 3;
    const payoutRatio = resolveHistorianContractPayoutRatio(contractType, barrier, payouts, true);

    const extDiff = Math.abs(high60Count - low60Count);
    const lastHitSide = (preferUnder6 && latest >= 6) || (!preferUnder6 && latest <= 3);
    const block25Score = Math.min(40, extDiff * 4.2 + (lastHitSide ? 15 : 6));
    const multiHorizonScore = Math.min(25, (lastHitSide ? 13 : 7) + extDiff * 1.4);
    const markovWinProb = preferUnder6
      ? rowProbs.slice(0, 6).reduce((a, b) => a + b, 0)
      : rowProbs.slice(4, 10).reduce((a, b) => a + b, 0);
    const markovGapScore = Math.max(0, Math.min(20, 8 + (markovWinProb - 0.6) * 130));
    const { score: costEfficiencyScore, houseEdgePct } = costScoreFor('OU_60');

    const totalScore = Number(
      Math.min(100, block25Score + multiHorizonScore + markovGapScore + costEfficiencyScore).toFixed(1)
    );
    candidates.push({
      bucket: 'OU_60',
      signal: makeSig(
        contractType,
        `Zona 60% (${low60Count} em 0–3 vs ${high60Count} em 6–9) → ${preferUnder6 ? 'Abaixo de 6' : 'Acima de 3'}`,
        barrier,
        'OU_60'
      ),
      payoutRatio,
      houseEdgePct,
      passesHouseEdgeFilter: houseEdgePct <= maxHouseEdgePct + 1e-6,
      block25Score: Number(block25Score.toFixed(1)),
      multiHorizonScore: Number(multiHorizonScore.toFixed(1)),
      markovGapScore: Number(markovGapScore.toFixed(1)),
      costEfficiencyScore,
      totalScore,
    });
  }

  // 3) OU_70 (Over 2 / Under 7)
  if (enabledSet.has('OU_70')) {
    const preferUnder7 = blk.highExtremeCount >= blk.lowExtremeCount;
    const contractType: DigitContractCode = preferUnder7 ? 'DIGITUNDER' : 'DIGITOVER';
    const barrier = preferUnder7 ? 7 : 2;
    const payoutRatio = resolveHistorianContractPayoutRatio(contractType, barrier, payouts, true);

    const extDiff = Math.abs(blk.highExtremeCount - blk.lowExtremeCount);
    const lastHitExtreme = (preferUnder7 && latest >= 7) || (!preferUnder7 && latest <= 2);
    const block25Score = Math.min(40, extDiff * 4.5 + (lastHitExtreme ? 16 : 6));
    const multiHorizonScore = Math.min(25, (lastHitExtreme ? 13 : 8) + extDiff * 1.5);
    const markovWinProb = preferUnder7
      ? rowProbs.slice(0, 7).reduce((a, b) => a + b, 0)
      : rowProbs.slice(3, 10).reduce((a, b) => a + b, 0);
    const markovGapScore = Math.max(0, Math.min(20, 8 + (markovWinProb - 0.7) * 140));
    const { score: costEfficiencyScore, houseEdgePct } = costScoreFor('OU_70');

    const totalScore = Number(
      Math.min(100, block25Score + multiHorizonScore + markovGapScore + costEfficiencyScore).toFixed(1)
    );
    candidates.push({
      bucket: 'OU_70',
      signal: makeSig(
        contractType,
        `Extremos Bloco 25 (${blk.lowExtremeCount} em 0–2 vs ${blk.highExtremeCount} em 7–9) → ${preferUnder7 ? 'Abaixo de 7' : 'Acima de 2'}`,
        barrier,
        'OU_70'
      ),
      payoutRatio,
      houseEdgePct,
      passesHouseEdgeFilter: houseEdgePct <= maxHouseEdgePct + 1e-6,
      block25Score: Number(block25Score.toFixed(1)),
      multiHorizonScore: Number(multiHorizonScore.toFixed(1)),
      markovGapScore: Number(markovGapScore.toFixed(1)),
      costEfficiencyScore,
      totalScore,
    });
  }

  // 4) OU_80 (Over 1 / Under 8)
  if (enabledSet.has('OU_80')) {
    const preferUnder8 = latest >= 8 || blk.highExtremeCount >= blk.lowExtremeCount;
    const contractType: DigitContractCode = preferUnder8 ? 'DIGITUNDER' : 'DIGITOVER';
    const barrier = preferUnder8 ? 8 : 1;
    const payoutRatio = resolveHistorianContractPayoutRatio(contractType, barrier, payouts, true);

    const lastHitTail = (preferUnder8 && latest >= 8) || (!preferUnder8 && latest <= 1);
    const block25Score = Math.min(40, (lastHitTail ? 24 : 9) + Math.abs(blk.highExtremeCount - blk.lowExtremeCount) * 2.5);
    const multiHorizonScore = Math.min(25, lastHitTail ? 14 : 7);
    const markovWinProb = preferUnder8
      ? rowProbs.slice(0, 8).reduce((a, b) => a + b, 0)
      : rowProbs.slice(2, 10).reduce((a, b) => a + b, 0);
    const markovGapScore = Math.max(0, Math.min(20, 7 + (markovWinProb - 0.8) * 140));
    const { score: costEfficiencyScore, houseEdgePct } = costScoreFor('OU_80');

    const totalScore = Number(
      Math.min(100, block25Score + multiHorizonScore + markovGapScore + costEfficiencyScore).toFixed(1)
    );
    candidates.push({
      bucket: 'OU_80',
      signal: makeSig(
        contractType,
        `Ponta 80% (último ${latest}) → ${preferUnder8 ? 'Abaixo de 8' : 'Acima de 1'}`,
        barrier,
        'OU_80'
      ),
      payoutRatio,
      houseEdgePct,
      passesHouseEdgeFilter: houseEdgePct <= maxHouseEdgePct + 1e-6,
      block25Score: Number(block25Score.toFixed(1)),
      multiHorizonScore: Number(multiHorizonScore.toFixed(1)),
      markovGapScore: Number(markovGapScore.toFixed(1)),
      costEfficiencyScore,
      totalScore,
    });
  }

  // 5) DIFF (90% — evita dígito mais quente ou repetição dupla)
  if (enabledSet.has('DIFF')) {
    const isDouble = recentDigits.length >= 2 && recentDigits[recentDigits.length - 2] === latest;
    const targetDigit = isDouble ? latest : monitor.hottestLiveDigit?.digit ?? latest;
    const targetMetric = monitor.digitGaps[targetDigit]!;
    const payoutRatio = resolveHistorianContractPayoutRatio('DIGITDIFF', targetDigit, payouts, true);

    const block25Score = Math.min(40, (isDouble ? 24 : 8) + Math.max(0, targetMetric.zScore25) * 10);
    const multiHorizonScore = Math.min(25, targetMetric.count25 >= 4 ? 14 : 6);
    const avoidProb = 1 - (rowProbs[targetDigit] ?? 0.1);
    const markovGapScore = Math.max(0, Math.min(20, 8 + (avoidProb - 0.9) * 150));
    const { score: costEfficiencyScore, houseEdgePct } = costScoreFor('DIFF');

    const totalScore = Number(
      Math.min(100, block25Score + multiHorizonScore + markovGapScore + costEfficiencyScore).toFixed(1)
    );
    candidates.push({
      bucket: 'DIFF',
      signal: makeSig(
        'DIGITDIFF',
        isDouble
          ? `Dupla repetição ${targetDigit}-${targetDigit} → Diferente de ${targetDigit}`
          : `Dígito ${targetDigit} saturado (${targetMetric.count25}/25) → Diferente de ${targetDigit}`,
        targetDigit,
        'DIFF'
      ),
      payoutRatio,
      houseEdgePct,
      passesHouseEdgeFilter: houseEdgePct <= maxHouseEdgePct + 1e-6,
      block25Score: Number(block25Score.toFixed(1)),
      multiHorizonScore: Number(multiHorizonScore.toFixed(1)),
      markovGapScore: Number(markovGapScore.toFixed(1)),
      costEfficiencyScore,
      totalScore,
    });
  }

  // 6) MATCH (10% — dígito de maior Gap geométrico ou maior transição Markov)
  if (enabledSet.has('MATCH')) {
    const overdue = monitor.mostOverdueDigit ?? monitor.digitGaps[0]!;
    const targetDigit = overdue.digit;
    const payoutRatio = resolveHistorianContractPayoutRatio('DIGITMATCH', targetDigit, payouts, true);

    const block25Score = Math.min(40, overdue.ticksSinceLastSeen >= 18 ? 24 : overdue.ticksSinceLastSeen * 0.9);
    const multiHorizonScore = Math.min(25, (overdue.hazardPercentilePct / 100) * 18);
    const markovProb = rowProbs[targetDigit] ?? 0.1;
    const markovGapScore = Math.max(0, Math.min(20, 5 + (markovProb - 0.1) * 180));
    const { score: costEfficiencyScore, houseEdgePct } = costScoreFor('MATCH');

    const totalScore = Number(
      Math.min(100, block25Score + multiHorizonScore + markovGapScore + costEfficiencyScore).toFixed(1)
    );
    candidates.push({
      bucket: 'MATCH',
      signal: makeSig(
        'DIGITMATCH',
        `Dígito ${targetDigit} com Gap de ${overdue.ticksSinceLastSeen} ticks (p${Math.round(overdue.hazardPercentilePct)}) → Igual a ${targetDigit}`,
        targetDigit,
        'MATCH'
      ),
      payoutRatio,
      houseEdgePct,
      passesHouseEdgeFilter: houseEdgePct <= maxHouseEdgePct + 1e-6,
      block25Score: Number(block25Score.toFixed(1)),
      multiHorizonScore: Number(multiHorizonScore.toFixed(1)),
      markovGapScore: Number(markovGapScore.toFixed(1)),
      costEfficiencyScore,
      totalScore,
    });
  }

  candidates.sort((a, b) => b.totalScore - a.totalScore);
  const eligibleCandidates = candidates.filter((c) => c.passesHouseEdgeFilter);
  const selected = eligibleCandidates[0] ?? null;
  const topScore = selected?.totalScore ?? 0;
  const shouldFire = Boolean(selected && topScore >= thresholdRequired);

  const summary = selected
    ? shouldFire
      ? `Pulso DISPARADO (${topScore.toFixed(0)}/100 ≥ ${thresholdRequired}): ${selected.signal.contractLabel} (margem ${selected.houseEdgePct.toFixed(2)}% ≤ ${maxHouseEdgePct.toFixed(1)}%) — ${selected.signal.reason}`
      : `Pulso monitorando (${topScore.toFixed(0)}/${thresholdRequired}): líder atual ${selected.signal.contractLabel} (${selected.signal.reason})`
    : candidates.length > 0
    ? `Nenhum contrato passou no filtro rígido de margem da casa (≤ ${maxHouseEdgePct.toFixed(1)}%) no stake efetivo — sem operação.`
    : 'Nenhum contrato habilitado para o Pulso Adaptativo.';

  return {
    shouldFire,
    sensitivity,
    thresholdRequired,
    maxHouseEdgePct,
    topScore,
    selected,
    candidates,
    summary,
  };
}

// ============================================================================
// ARENA AUTÔNOMA — CONCORRÊNCIA EM TEMPO REAL DOS 3 PERFIS (40 CONTRATOS DERIV)
// ============================================================================

function createEmptyShadowStats(): ArenaCompetitorShadowStats {
  return {
    hits: 0,
    misses: 0,
    totalEvaluated: 0,
    shadowNetR: 0,
    recentOutcomes: [],
    recentWinRatePct: 0,
    expectedHitsSum: 0,
    expectedVarianceSum: 0,
    momentumBonusPts: 0,
  };
}

/**
 * Compara os acertos em sombra de um perfil com o número de acertos esperado pelo acaso
 * (soma das probabilidades teóricas dos contratos previstos) e seu intervalo de 95% (Poisson-binomial).
 */
export function evaluateShadowVsChance(
  stats: ArenaCompetitorShadowStats
): ShadowVsChanceComparison {
  const n = Math.max(0, stats.totalEvaluated);
  if (n === 0) {
    return {
      totalEvaluated: 0,
      observedHits: 0,
      observedWinRatePct: 0,
      expectedHits: 0,
      expectedWinRatePct: 0,
      chanceCi95LowHits: 0,
      chanceCi95HighHits: 0,
      chanceCi95LowPct: 0,
      chanceCi95HighPct: 0,
      zScoreVsChance: 0,
      withinChance95: true,
    };
  }

  const hasExactExpected =
    typeof stats.expectedHitsSum === 'number' &&
    Number.isFinite(stats.expectedHitsSum) &&
    stats.expectedHitsSum > 0;
  const meanHits = hasExactExpected ? stats.expectedHitsSum : n * 0.5;
  const varHits =
    hasExactExpected &&
    typeof stats.expectedVarianceSum === 'number' &&
    Number.isFinite(stats.expectedVarianceSum)
      ? Math.max(0, stats.expectedVarianceSum)
      : n * 0.25;
  const sd = Math.sqrt(varHits);

  const lowHits = Math.max(0, meanHits - 1.96 * sd);
  const highHits = Math.min(n, meanHits + 1.96 * sd);
  const zScore = sd > 1e-6 ? (stats.hits - meanHits) / sd : 0;

  return {
    totalEvaluated: n,
    observedHits: stats.hits,
    observedWinRatePct: Number(((stats.hits / n) * 100).toFixed(1)),
    expectedHits: Number(meanHits.toFixed(1)),
    expectedWinRatePct: Number(((meanHits / n) * 100).toFixed(1)),
    chanceCi95LowHits: Number(lowHits.toFixed(1)),
    chanceCi95HighHits: Number(highHits.toFixed(1)),
    chanceCi95LowPct: Number(((lowHits / n) * 100).toFixed(1)),
    chanceCi95HighPct: Number(((highHits / n) * 100).toFixed(1)),
    zScoreVsChance: Number(zScore.toFixed(2)),
    withinChance95: stats.hits >= lowHits - 1e-6 && stats.hits <= highHits + 1e-6,
  };
}

export function createInitialArenaScoreboard(): HistorianArenaScoreboard {
  return {
    roundsEvaluated: 0,
    lastEvaluatedEpoch: null,
    byProfile: {
      STRICT_SCIENTIFIC: createEmptyShadowStats(),
      ADAPTIVE_PULSE_DEMO: createEmptyShadowStats(),
      RULE_REPLAY_DEMO: createEmptyShadowStats(),
    },
    lastRoundSignals: {},
  };
}

/**
 * Pontua automaticamente os sinais da rodada anterior dos 3 perfis contra o novo dígito oficial
 * recebido da Deriv, construindo um placar real em sombra (shadow R e forma recente).
 */
export function updateArenaScoreboardWithTick(
  prev: HistorianArenaScoreboard,
  exitDigit: number,
  epoch: number,
  payouts: LiveDigitPayoutMap,
  nextRoundSignals?: Partial<Record<HistorianArenaCompetitorId, HistorianSignal | null>>
): HistorianArenaScoreboard {
  if (prev.lastEvaluatedEpoch !== null && epoch <= prev.lastEvaluatedEpoch) {
    return prev;
  }

  const profiles: HistorianArenaCompetitorId[] = [
    'STRICT_SCIENTIFIC',
    'ADAPTIVE_PULSE_DEMO',
    'RULE_REPLAY_DEMO',
  ];

  const nextByProfile: Record<HistorianArenaCompetitorId, ArenaCompetitorShadowStats> = {
    STRICT_SCIENTIFIC: { ...prev.byProfile.STRICT_SCIENTIFIC },
    ADAPTIVE_PULSE_DEMO: { ...prev.byProfile.ADAPTIVE_PULSE_DEMO },
    RULE_REPLAY_DEMO: { ...prev.byProfile.RULE_REPLAY_DEMO },
  };

  let gradedAny = false;
  for (const pid of profiles) {
    const prevSig = prev.lastRoundSignals[pid];
    if (!prevSig) continue;
    gradedAny = true;
    const won = didDigitWinContract(exitDigit, prevSig.contractType, prevSig.barrier);
    const payout = resolveHistorianContractPayoutRatio(
      prevSig.contractType,
      prevSig.barrier,
      payouts,
      true
    );
    const deltaR = won ? payout : -1;
    const old = nextByProfile[pid];
    const recentOutcomes = [...old.recentOutcomes, (won ? 1 : 0) as 0 | 1].slice(-25);
    const totalEvaluated = old.totalEvaluated + 1;
    const hits = old.hits + (won ? 1 : 0);
    const misses = old.misses + (won ? 0 : 1);
    const shadowNetR = Number((old.shadowNetR + deltaR).toFixed(2));
    const recentHits = recentOutcomes.reduce<number>((acc, v) => acc + v, 0);
    const recentWinRatePct =
      recentOutcomes.length > 0 ? Number(((recentHits / recentOutcomes.length) * 100).toFixed(1)) : 0;

    const { winProb: theoreticalProb } = getWinLossDigitsForContract(
      prevSig.contractType,
      prevSig.barrier
    );
    const expectedHitsSum = Number(((old.expectedHitsSum ?? 0) + theoreticalProb).toFixed(4));
    const expectedVarianceSum = Number(
      ((old.expectedVarianceSum ?? 0) + theoreticalProb * (1 - theoreticalProb)).toFixed(4)
    );

    // Placar em sombra é mantido estritamente como informação (bônus de forma removido da escolha do perfil)
    const momentumBonusPts = 0;

    nextByProfile[pid] = {
      hits,
      misses,
      totalEvaluated,
      shadowNetR,
      recentOutcomes,
      recentWinRatePct,
      expectedHitsSum,
      expectedVarianceSum,
      momentumBonusPts,
    };
  }

  const nextSignals: Partial<Record<HistorianArenaCompetitorId, HistorianSignal>> = {};
  if (nextRoundSignals) {
    for (const pid of profiles) {
      const s = nextRoundSignals[pid];
      if (s) nextSignals[pid] = s;
    }
  }

  return {
    roundsEvaluated: prev.roundsEvaluated + (gradedAny ? 1 : 0),
    lastEvaluatedEpoch: epoch,
    byProfile: nextByProfile,
    lastRoundSignals: nextSignals,
  };
}

/**
 * Varre TODOS os 40 contratos oficiais da Deriv.com na matriz de Markov (auditada ou ao vivo)
 * para encontrar o contrato de maior LCB-EV empírico dado o último dígito atual.
 */
function pickBestFullUniverseMarkovSignal(
  recentDigits: readonly number[],
  payouts: LiveDigitPayoutMap,
  referenceMatrix: MarkovTransitionMatrix,
  excludeMatches = false,
  maxHouseEdgePct = DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT
): { signal: HistorianSignal; score: number; houseEdgePct: number; payoutRatio: number } | null {
  if (recentDigits.length === 0) return null;
  const last = recentDigits[recentDigits.length - 1]!;
  const rowProbs = referenceMatrix.probs[last];
  const rowCounts = referenceMatrix.counts[last];
  const rowN = referenceMatrix.rowTotals[last] ?? 0;
  if (!rowProbs || !rowCounts) return null;

  let bestSpec: DerivDigitContractSpec | null = null;
  let bestScore = -Infinity;
  let bestPayout = 0.95;
  let bestHouseEdge = 3.0;
  let bestWinPct = 50;

  for (const spec of DERIV_DIGIT_CONTRACT_UNIVERSE) {
    if (excludeMatches && (spec.contractType === 'DIGITMATCH' || spec.bucket === 'MATCH')) {
      continue;
    }
    const { winProb: theoreticalProb } = getWinLossDigitsForContract(spec.contractType, spec.barrier);
    const payout = resolveHistorianContractPayoutRatio(spec.contractType, spec.barrier, payouts, true);
    const houseEdgePct = Number(((1 - theoreticalProb * (1 + payout)) * 100).toFixed(2));
    // Filtro rígido de margem da casa no stake efetivo
    if (houseEdgePct > maxHouseEdgePct + 1e-6) {
      continue;
    }
    let empWinProb = 0;
    let rawWins = 0;
    for (let nextD = 0; nextD <= 9; nextD += 1) {
      if (didDigitWinContract(nextD, spec.contractType, spec.barrier)) {
        empWinProb += rowProbs[nextD]!;
        rawWins += rowCounts[nextD]!;
      }
    }
    const ci = rowN > 0 ? wilsonInterval95(rawWins, rowN) : { low: empWinProb, high: empWinProb };
    const lcbEv = ci.low * (1 + payout) - 1;
    const edgeAboveFair = empWinProb - theoreticalProb;
    // Score heurístico (0..100): combina LCB-EV empírico, desvio Markov e eficiência de custo da Deriv
    const score = Math.max(
      15,
      Math.min(92, 54 + lcbEv * 160 + edgeAboveFair * 120 - Math.max(0, houseEdgePct - 2.3) * 3.5)
    );
    if (score > bestScore) {
      bestScore = score;
      bestSpec = spec;
      bestPayout = payout;
      bestHouseEdge = houseEdgePct;
      bestWinPct = Number((empWinProb * 100).toFixed(1));
    }
  }

  if (!bestSpec) return null;
  const label = formatDigitContractLabel(bestSpec.contractType, bestSpec.barrier);
  return {
    signal: {
      contractType: bestSpec.contractType,
      barrier: bestSpec.barrier,
      contractLabel: label,
      reason: `Markov 40-contratos (após ${last}, n=${rowN}) → ${label} (${bestWinPct}% empírico · custo ${bestHouseEdge.toFixed(1)}%)`,
      bucket: bestSpec.bucket,
    },
    score: Number(bestScore.toFixed(1)),
    houseEdgePct: bestHouseEdge,
    payoutRatio: bestPayout,
  };
}

/**
 * Executa a ARENA AUTÔNOMA dos 3 perfis em concorrência simultânea na rodada atual:
 * 1) Científico Estrito (Holdout Cego 30% + Holm-Bonferroni — máxima prioridade quando aprovado; único liberado em Conta Real).
 * 2) Pulso Adaptativo Multi-Contrato (varredura dinâmica dos contratos Deriv com filtro rígido de margem da casa).
 * 3) Modelo Estatístico Dinâmico (Markov 10×10 + melhor dos 18 arquétipos ortogonais dentro da margem da casa).
 *
 * Rigor estatístico (Fase 3):
 * - Placar em sombra é apenas informativo (zero bônus de forma na escolha do perfil).
 * - Filtro rígido e configurável de margem da casa no stake efetivo (padrão 4%), igual nos 3 perfis.
 *   Se nenhum contrato passar, não opera.
 */
export function evaluateHistorianArenaRound(params: {
  recentDigits: readonly number[];
  payouts: LiveDigitPayoutMap;
  accountType: 'demo' | 'real';
  auditReport: HistorianAuditReport | null;
  multiHorizon?: MultiHorizonMonitorState | null;
  scoreboard?: HistorianArenaScoreboard | null;
  /** Quando verdadeiro (ex.: recuperação Demo ligada na G0 dinâmica), exclui contratos Matches (DIGITMATCH). */
  excludeMatches?: boolean;
  /** Limite rígido de margem da casa (%) no stake efetivo, igual nos 3 perfis (padrão 4,0%). */
  maxHouseEdgePct?: number;
}): HistorianArenaDecision {
  const { recentDigits, payouts, accountType, auditReport } = params;
  const excludeMatches = Boolean(params.excludeMatches);
  const maxHouseEdgePct =
    typeof params.maxHouseEdgePct === 'number' && Number.isFinite(params.maxHouseEdgePct)
      ? Math.max(0, params.maxHouseEdgePct)
      : DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT;
  const monitor = params.multiHorizon ?? analyzeMultiHorizonDigits(recentDigits, 6);
  const sb = params.scoreboard ?? createInitialArenaScoreboard();
  const blk = monitor.currentBlock;
  const eligibleBuckets: HistorianContractBucket[] = excludeMatches
    ? ALL_HISTORIAN_CONTRACT_BUCKETS.filter((b) => b !== 'MATCH')
    : [...ALL_HISTORIAN_CONTRACT_BUCKETS];

  // Auto-calibração dinâmica de sensibilidade conforme regime do bloco atual
  const autoSensitivity: HistorianSensitivity =
    !blk || recentDigits.length < 15
      ? 'ACTIVE'
      : blk.klDivergenceBits >= 0.45
      ? 'CONSERVATIVE'
      : blk.klDivergenceBits >= 0.22
      ? 'BALANCED'
      : 'ACTIVE';

  // --- COMPETIDOR 1: CIENTÍFICO ESTRITO (HOLDOUT CEGO 30% + HOLM-BONFERRONI) ---
  const approvedList = auditReport?.approvedResults ?? [];
  const approvedTop = approvedList[0] ?? null;
  let strictSelectedModel = approvedTop;
  let strictSignal: HistorianSignal | null = null;
  let strictPayout: number | null = null;
  let strictHouseEdge: number | null = null;
  let strictBaseScore = 0;
  let strictBlockedByHouseEdge = false;
  let strictRejectedEdgeDetail = '';
  let strictNote = !auditReport
    ? 'Calibrando auditoria forense de 10.000 ticks reais em segundo plano...'
    : `Nenhum modelo passou na correção Holm-Bonferroni (p_Holm < 0,05) no holdout 30% (${auditReport.hypothesesTested} testados).`;

  if (approvedList.length > 0 && auditReport) {
    for (const candidateModel of approvedList) {
      let candSig: HistorianSignal | null = null;
      if (candidateModel.id === MARKOV_MODEL_RULE_ID) {
        candSig = evaluateLearnedMarkovPolicySignal(
          recentDigits.slice(-40),
          auditReport.learnedMarkovPolicy
        );
      } else {
        const def = getHistorianHypothesisById(candidateModel.id);
        candSig = def ? def.evaluate(recentDigits.slice(-40)) : null;
      }

      if (!candSig) continue;
      if (excludeMatches && candSig.contractType === 'DIGITMATCH') continue;

      const candPayout = resolveHistorianContractPayoutRatio(
        candSig.contractType,
        candSig.barrier,
        payouts,
        true
      );
      const candHouseEdge = Number(
        (
          (1 -
            getWinLossDigitsForContract(candSig.contractType, candSig.barrier).winProb *
              (1 + candPayout)) *
          100
        ).toFixed(2)
      );

      // Mesmo filtro rígido de margem da casa no stake efetivo aplicado aos 3 perfis
      if (candHouseEdge > maxHouseEdgePct + 1e-6) {
        strictBlockedByHouseEdge = true;
        strictRejectedEdgeDetail = `${candSig.contractLabel} (${candHouseEdge.toFixed(2)}% > ${maxHouseEdgePct.toFixed(1)}%)`;
        continue;
      }

      strictSelectedModel = candidateModel;
      strictSignal = candSig;
      strictPayout = candPayout;
      strictHouseEdge = candHouseEdge;
      break;
    }

    if (strictSignal && strictSelectedModel) {
      // Edge validado cientificamente no Holdout 30% + Holm-Bonferroni recebe prioridade máxima (92..100)
      strictBaseScore = Number(
        Math.min(100, 92 + Math.max(0, strictSelectedModel.holdoutNetEvPerUsd) * 40).toFixed(1)
      );
      strictNote = `APROVADO no Holdout 30% (EV +$${strictSelectedModel.holdoutNetEvPerUsd.toFixed(3)} · p_Holm=${strictSelectedModel.holdoutPValueHolm.toFixed(3)} · q_BH=${strictSelectedModel.holdoutQValueBH.toFixed(3)})`;
    } else if (strictBlockedByHouseEdge) {
      strictBaseScore = 0;
      strictNote = `Bloqueado pelo filtro de margem da casa (≤ ${maxHouseEdgePct.toFixed(1)}%): ${strictRejectedEdgeDetail}.`;
    } else if (approvedTop) {
      strictBaseScore = 10;
      strictNote = `Modelo "${approvedTop.shortName}" aprovado no Holdout 30% — aguardando gatilho no próximo tick.`;
    }
  }

  // --- COMPETIDOR 2: PULSO ADAPTATIVO MULTI-CONTRATO (FILTRO RÍGIDO DE MARGEM DA CASA) ---
  const pulse = evaluateAdaptiveHistorianPulse({
    recentDigits,
    payouts,
    sensitivity: 'ACTIVE',
    enabledBuckets: eligibleBuckets,
    referenceMarkov: auditReport?.markovFullMatrix ?? null,
    maxHouseEdgePct,
  });

  const refMatrix =
    auditReport && auditReport.markovFullMatrix.sampleTransitions >= 500
      ? auditReport.markovFullMatrix
      : monitor.liveMarkov;
  const universePick = recentDigits.length >= 3
    ? pickBestFullUniverseMarkovSignal(
        recentDigits,
        payouts,
        refMatrix,
        excludeMatches,
        maxHouseEdgePct
      )
    : null;

  const pulseCand = pulse.selected;
  const useUniverseOverride =
    universePick !== null &&
    (!pulseCand || universePick.score > pulseCand.totalScore + 4);

  const adaptiveSignal: HistorianSignal | null =
    recentDigits.length < 3
      ? null
      : useUniverseOverride
      ? universePick!.signal
      : pulseCand?.signal ?? null;
  const adaptiveBaseScore =
    recentDigits.length < 3
      ? 0
      : useUniverseOverride
      ? universePick!.score
      : pulseCand?.totalScore ?? 0;
  const adaptivePayout =
    adaptiveSignal === null
      ? null
      : useUniverseOverride
      ? universePick!.payoutRatio
      : pulseCand?.payoutRatio ?? null;
  const adaptiveHouseEdge =
    adaptiveSignal === null
      ? null
      : useUniverseOverride
      ? universePick!.houseEdgePct
      : pulseCand?.houseEdgePct ?? null;
  const adaptiveBlockedByHouseEdge = recentDigits.length >= 3 && adaptiveSignal === null;
  const adaptiveNote =
    recentDigits.length < 3
      ? `Calibrando pulso multi-contrato (${recentDigits.length}/3 ticks ao vivo)...`
      : adaptiveBlockedByHouseEdge
      ? `Nenhum contrato passou no filtro rígido de margem da casa (≤ ${maxHouseEdgePct.toFixed(1)}%) no stake efetivo.`
      : useUniverseOverride
      ? `Leque Deriv (margem ≤ ${maxHouseEdgePct.toFixed(1)}%) · ${universePick!.signal.contractLabel} (auto-${autoSensitivity.toLowerCase()})`
      : `Líder multi-horizonte (margem ≤ ${maxHouseEdgePct.toFixed(1)}%, auto-${autoSensitivity.toLowerCase()})`;

  // --- COMPETIDOR 3: MODELO ESTATÍSTICO DINÂMICO (MARKOV 10×10 + MELHOR ARQUÉTIPO COM MESMO FILTRO DE MARGEM) ---
  let bestModelId = MARKOV_MODEL_RULE_ID;
  let bestModelName = auditReport ? 'Markov 10×10 (Treino 70%)' : 'Markov 10×10 (Ao Vivo)';
  let modelSignal: HistorianSignal | null = null;
  let modelBaseScore = 0;
  let modelBlockedByHouseEdge = false;
  let modelNote = 'Aguardando 3 ticks para calibrar modelo estatístico...';

  if (recentDigits.length >= 3) {
    type ModelCandidate = {
      id: string;
      name: string;
      signal: HistorianSignal;
      score: number;
      note: string;
    };
    const modelCandidates: ModelCandidate[] = [];
    let rejectedAnyByHouseEdge = false;

    // 3a) Política Markov 10×10 (auditada nos 70% ou treinada on-the-fly nos ticks ao vivo)
    const markovPolicy =
      auditReport?.learnedMarkovPolicy ??
      (recentDigits.length >= 12 ? trainMarkovPolicyOnSlice(recentDigits, payouts).policy : null);
    if (markovPolicy) {
      const mSig = evaluateLearnedMarkovPolicySignal(recentDigits.slice(-40), markovPolicy);
      if (mSig && (!excludeMatches || mSig.contractType !== 'DIGITMATCH')) {
        const mHePct = computeLiveContractHouseEdgePct(mSig.contractType, mSig.barrier, payouts);
        if (mHePct > maxHouseEdgePct + 1e-6) {
          rejectedAnyByHouseEdge = true;
        } else {
          const auditRow = auditReport?.results.find((r) => r.id === MARKOV_MODEL_RULE_ID);
          const holdoutAdj = auditRow ? Math.max(-18, Math.min(28, auditRow.holdoutNetEvPerUsd * 180)) : 4;
          const mScore = Number(Math.max(20, Math.min(88, 56 + holdoutAdj)).toFixed(1));
          modelCandidates.push({
            id: MARKOV_MODEL_RULE_ID,
            name: auditReport ? 'Markov 10×10 (Treino 70%)' : 'Markov 10×10 (Ao Vivo)',
            signal: mSig,
            score: mScore,
            note: auditRow
              ? `Markov 10×10 · Holdout EV ${auditRow.holdoutNetEvPerUsd >= 0 ? '+' : ''}$${auditRow.holdoutNetEvPerUsd.toFixed(3)} · ${auditRow.holdoutWinRatePct}% acerto`
              : `Markov 10×10 online calibrado em ${recentDigits.length} ticks ao vivo`,
          });
        }
      }
    }

    // 3b) Varredura dinâmica dos 18 arquétipos ortogonais com o mesmo filtro rígido de margem da casa
    for (const def of HISTORIAN_HYPOTHESIS_CATALOG) {
      const sig = def.evaluate(recentDigits.slice(-40));
      if (!sig) continue;
      if (excludeMatches && sig.contractType === 'DIGITMATCH') continue;
      const hePct = computeLiveContractHouseEdgePct(sig.contractType, sig.barrier, payouts);
      if (hePct > maxHouseEdgePct + 1e-6) {
        rejectedAnyByHouseEdge = true;
        continue;
      }
      const auditRow = auditReport?.results.find((r) => r.id === def.id);
      const holdoutAdj = auditRow ? Math.max(-20, Math.min(30, auditRow.holdoutNetEvPerUsd * 190)) : 0;
      const costAdj = Math.max(-10, Math.min(10, (3.2 - hePct) * 3));
      const score = Number(Math.max(18, Math.min(89, 55 + holdoutAdj + costAdj)).toFixed(1));
      modelCandidates.push({
        id: def.id,
        name: def.shortName,
        signal: sig,
        score,
        note: auditRow
          ? `${def.shortName} · Holdout ${auditRow.holdoutWinRatePct}% (EV ${auditRow.holdoutNetEvPerUsd >= 0 ? '+' : ''}$${auditRow.holdoutNetEvPerUsd.toFixed(3)})`
          : `${def.shortName} ativo no fluxo ao vivo · custo ${hePct.toFixed(1)}%`,
      });
    }

    modelCandidates.sort((a, b) => b.score - a.score);
    const topModel = modelCandidates[0];
    if (topModel) {
      bestModelId = topModel.id;
      bestModelName = topModel.name;
      modelSignal = topModel.signal;
      modelBaseScore = topModel.score;
      modelNote = topModel.note;
    } else if (rejectedAnyByHouseEdge) {
      modelBlockedByHouseEdge = true;
      modelNote = `Nenhum modelo passou no filtro rígido de margem da casa (≤ ${maxHouseEdgePct.toFixed(1)}%) no stake efetivo.`;
    }
  }

  const modelPayout = modelSignal
    ? resolveHistorianContractPayoutRatio(modelSignal.contractType, modelSignal.barrier, payouts, true)
    : null;
  const modelHouseEdge = modelSignal && modelPayout !== null
    ? Number(
        ((1 - getWinLossDigitsForContract(modelSignal.contractType, modelSignal.barrier).winProb * (1 + modelPayout)) * 100).toFixed(2)
      )
    : null;

  // Monta os 3 competidores SEM bônus de forma em sombra (placar em sombra é apenas informativo)
  const rawCompetitors: Array<Omit<HistorianArenaCompetitorDecision, 'isWinner'>> = [
    {
      profileId: 'STRICT_SCIENTIFIC',
      label: 'Científico Estrito (Holdout 30%)',
      shortLabel: 'Científico 30%',
      modelName: strictSelectedModel ? strictSelectedModel.shortName : 'Trava Científica',
      eligibleForExecution: Boolean(strictSelectedModel && strictSignal),
      signal: strictSignal,
      baseScore: strictBaseScore,
      shadowBonusPts: 0,
      finalScore: strictSignal ? Number(Math.max(0, Math.min(100, strictBaseScore)).toFixed(1)) : 0,
      payoutRatio: strictPayout,
      houseEdgePct: strictHouseEdge,
      statusNote: strictNote,
      shadowStats: sb.byProfile.STRICT_SCIENTIFIC,
    },
    {
      profileId: 'ADAPTIVE_PULSE_DEMO',
      label: 'Pulso Adaptativo (40 Contratos)',
      shortLabel: 'Pulso 40-Contratos',
      modelName: adaptiveSignal ? adaptiveSignal.contractLabel : 'Pulso Multi-Horizonte',
      eligibleForExecution: accountType === 'demo' && Boolean(adaptiveSignal),
      signal: adaptiveSignal,
      baseScore: adaptiveBaseScore,
      shadowBonusPts: 0,
      finalScore: adaptiveSignal
        ? Number(Math.max(0, Math.min(100, adaptiveBaseScore)).toFixed(1))
        : 0,
      payoutRatio: adaptivePayout,
      houseEdgePct: adaptiveHouseEdge,
      statusNote: adaptiveNote,
      shadowStats: sb.byProfile.ADAPTIVE_PULSE_DEMO,
    },
    {
      profileId: 'RULE_REPLAY_DEMO',
      label: 'Modelo Estatístico Dinâmico',
      shortLabel: 'Modelo Estatístico',
      modelName: bestModelName,
      eligibleForExecution: accountType === 'demo' && Boolean(modelSignal),
      signal: modelSignal,
      baseScore: modelBaseScore,
      shadowBonusPts: 0,
      finalScore: modelSignal
        ? Number(Math.max(0, Math.min(100, modelBaseScore)).toFixed(1))
        : 0,
      payoutRatio: modelPayout,
      houseEdgePct: modelHouseEdge,
      statusNote: modelNote,
      shadowStats: sb.byProfile.RULE_REPLAY_DEMO,
    },
  ];

  // Elege o líder entre os competidores elegíveis para execução (sem bônus de sombra)
  const eligible = rawCompetitors
    .filter((c) => c.eligibleForExecution && c.signal !== null)
    .sort((a, b) => b.finalScore - a.finalScore);

  const winnerProfileId = eligible[0]?.profileId ?? null;
  const competitors: HistorianArenaCompetitorDecision[] = rawCompetitors.map((c) => ({
    ...c,
    isWinner: c.profileId === winnerProfileId,
  }));
  const winner = competitors.find((c) => c.isWinner) ?? null;

  const blockedByHouseEdgeFilter =
    recentDigits.length >= 3 &&
    winner === null &&
    (accountType === 'real'
      ? strictBlockedByHouseEdge
      : adaptiveBlockedByHouseEdge && modelBlockedByHouseEdge);

  const gateOpen =
    blockedByHouseEdgeFilter
      ? false
      : accountType === 'real'
      ? Boolean(approvedTop && strictSignal)
      : true;

  const gateMessage = blockedByHouseEdgeFilter
    ? `Filtro de margem da casa (≤ ${maxHouseEdgePct.toFixed(1)}% no stake efetivo): nenhum contrato passou nos 3 perfis — sem operação.`
    : accountType === 'real' && !approvedTop
    ? !auditReport
      ? 'Trava de Honestidade (Conta Real): auditoria automática de 10.000 ticks reais em andamento. Execução real só libera se algum modelo passar no Holdout Cego de 30% com correção Holm-Bonferroni (p_Holm < 0,05).'
      : `Trava de Honestidade (Conta Real): os 3 perfis competem em modo leitura, mas nenhum dos ${auditReport.hypothesesTested} modelos passou na correção Holm-Bonferroni no Holdout Cego de 30%. Execução real protegida.`
    : '';

  const liveSignal = gateOpen && winner ? winner.signal : null;
  const roundSummary = winner && liveSignal
    ? `Selecionado para teste: ${winner.shortLabel} (${winner.finalScore.toFixed(0)} pts · heurística, não é probabilidade · margem ${winner.houseEdgePct?.toFixed(2) ?? '—'}%) → ${liveSignal.contractLabel} · ${liveSignal.reason}`
    : !gateOpen
    ? gateMessage
    : `Arena calibrando (${recentDigits.length}/3 ticks ao vivo) — pronta assim que o fluxo estabilizar.`;

  return {
    totalDerivContractsScanned: excludeMatches
      ? DERIV_DIGIT_CONTRACT_UNIVERSE.filter((c) => c.contractType !== 'DIGITMATCH').length
      : DERIV_DIGIT_CONTRACT_UNIVERSE.length,
    maxHouseEdgePct,
    blockedByHouseEdgeFilter,
    autoSensitivity,
    autoSelectedModelId: bestModelId,
    autoSelectedModelName: bestModelName,
    competitors,
    winner,
    gateOpen,
    gateMessage,
    liveSignal,
    roundSummary,
  };
}

// ============================================================================
// VALIDADE & EXPIRAÇÃO DA APROVAÇÃO CIENTÍFICA (FASE 1 — TRAVA DE CONTA REAL)
// ============================================================================

/** Validade máxima de uma aprovação científica antes de exigir nova auditoria: 10 minutos. */
export const HISTORIAN_APPROVAL_TTL_MS = 10 * 60 * 1000;

export interface HistorianApprovalSnapshot {
  symbol: string;
  accountType: 'demo' | 'real';
  baseStakeUsd: number;
  payoutFingerprint: string;
  approvedAtMs: number;
  /** Epoch (em segundos Unix) do último tick auditado (report.endEpoch). A validade de 10 min conta a partir daqui. */
  lastAuditedTickEpoch?: number | null;
}

export type HistorianApprovalReasonCode =
  | 'VALID'
  | 'NO_AUDIT'
  | 'NO_APPROVED_MODEL'
  | 'NO_SNAPSHOT'
  | 'EXPIRED'
  | 'SYMBOL_CHANGED'
  | 'ACCOUNT_CHANGED'
  | 'STAKE_CHANGED'
  | 'PAYOUT_CHANGED';

export interface HistorianApprovalValidationResult {
  valid: boolean;
  reasonCode: HistorianApprovalReasonCode;
  message: string;
  remainingMs: number;
  expiresAtMs: number | null;
}

function fmtPayoutKey(val: number | undefined): string {
  return typeof val === 'number' && Number.isFinite(val) ? val.toFixed(4) : 'na';
}

function normalizeEpochToMs(epoch: number | null | undefined): number | null {
  if (typeof epoch !== 'number' || !Number.isFinite(epoch) || epoch <= 0) return null;
  return epoch > 1e11 ? Math.round(epoch) : Math.round(epoch * 1000);
}

/**
 * Gera uma impressão digital determinística de todos os payouts relevantes da Deriv.
 * Qualquer mudança de payout (ou troca entre FALLBACK e DERIV_LIVE) altera o fingerprint.
 */
export function computeHistorianPayoutFingerprint(payouts: LiveDigitPayoutMap): string {
  return [
    payouts.source,
    `s=${fmtPayoutKey(payouts.quotedStakeUsd)}`,
    `80=${fmtPayoutKey(payouts.payout80)}`,
    `70=${fmtPayoutKey(payouts.payout70)}`,
    `60=${fmtPayoutKey(payouts.payout60)}`,
    `50=${fmtPayoutKey(payouts.payout50)}`,
    `eo=${fmtPayoutKey(payouts.payoutEvenOdd)}`,
    `df=${fmtPayoutKey(payouts.payoutDiff)}`,
    `mt=${fmtPayoutKey(payouts.payoutMatch)}`,
    `b80=${fmtPayoutKey(payouts.benchmarkPayout80)}`,
    `b70=${fmtPayoutKey(payouts.benchmarkPayout70)}`,
    `b60=${fmtPayoutKey(payouts.benchmarkPayout60)}`,
    `b50=${fmtPayoutKey(payouts.benchmarkPayout50)}`,
    `beo=${fmtPayoutKey(payouts.benchmarkPayoutEvenOdd)}`,
    `bdf=${fmtPayoutKey(payouts.benchmarkPayoutDiff)}`,
    `bmt=${fmtPayoutKey(payouts.benchmarkPayoutMatch)}`,
  ].join('|');
}

export function createHistorianApprovalSnapshot(params: {
  symbol: string;
  accountType: 'demo' | 'real';
  baseStakeUsd: number;
  payouts: LiveDigitPayoutMap;
  approvedAtMs?: number;
  lastAuditedTickEpoch?: number | null;
}): HistorianApprovalSnapshot {
  const tickMs = normalizeEpochToMs(params.lastAuditedTickEpoch);
  return {
    symbol: params.symbol,
    accountType: params.accountType,
    baseStakeUsd: Number(Number(params.baseStakeUsd).toFixed(4)),
    payoutFingerprint: computeHistorianPayoutFingerprint(params.payouts),
    approvedAtMs: params.approvedAtMs ?? tickMs ?? Date.now(),
    lastAuditedTickEpoch: params.lastAuditedTickEpoch ?? null,
  };
}

/**
 * Valida se uma aprovação científica da Historiadora continua válida no instante atual.
 * A validade de 10 minutos é contada a partir do último tick auditado (report.endEpoch),
 * e invalida imediatamente se mudar ativo, conta, stake base ou qualquer payout.
 */
export function validateHistorianApproval(params: {
  report: HistorianAuditReport | null;
  snapshot: HistorianApprovalSnapshot | null;
  currentSymbol: string | null;
  currentAccountType: 'demo' | 'real';
  currentBaseStakeUsd: number;
  currentPayouts: LiveDigitPayoutMap;
  nowMs?: number;
  ttlMs?: number;
}): HistorianApprovalValidationResult {
  const {
    report,
    snapshot,
    currentSymbol,
    currentAccountType,
    currentBaseStakeUsd,
    currentPayouts,
    nowMs = Date.now(),
    ttlMs = HISTORIAN_APPROVAL_TTL_MS,
  } = params;

  if (!report) {
    return {
      valid: false,
      reasonCode: 'NO_AUDIT',
      message:
        currentAccountType === 'real'
          ? 'Trava de Conta Real (Historiadora): nenhuma auditoria científica válida encontrada. Execute a auditoria no ativo, stake e payouts atuais.'
          : 'Trava de Honestidade: nenhuma auditoria científica concluída para o ativo atual.',
      remainingMs: 0,
      expiresAtMs: null,
    };
  }

  if (!report.honestyGatePassed || report.approvedResults.length === 0) {
    return {
      valid: false,
      reasonCode: 'NO_APPROVED_MODEL',
      message:
        currentAccountType === 'real'
          ? `Trava de Conta Real (Historiadora): nenhum dos ${report.hypothesesTested} modelos superou a margem da Deriv no Holdout Cego de 30%. Execução real bloqueada.`
          : `Trava de Honestidade: nenhum dos ${report.hypothesesTested} modelos passou no Holdout Cego de 30%.`,
      remainingMs: 0,
      expiresAtMs: null,
    };
  }

  if (!snapshot) {
    return {
      valid: false,
      reasonCode: 'NO_SNAPSHOT',
      message:
        'Trava de Conta Real (Historiadora): aprovação sem contexto auditado (ativo/conta/stake/payout). Recalibre antes de operar.',
      remainingMs: 0,
      expiresAtMs: null,
    };
  }

  if (!currentSymbol || report.symbol !== currentSymbol || snapshot.symbol !== currentSymbol) {
    return {
      valid: false,
      reasonCode: 'SYMBOL_CHANGED',
      message: `Aprovação invalidada: o ativo mudou (${snapshot.symbol} → ${currentSymbol ?? 'indefinido'}). Clique em "Recalibrar" para baixar ticks novos e validar.`,
      remainingMs: 0,
      expiresAtMs: null,
    };
  }

  if (snapshot.accountType !== currentAccountType) {
    return {
      valid: false,
      reasonCode: 'ACCOUNT_CHANGED',
      message: `Aprovação invalidada: a conta mudou (${snapshot.accountType.toUpperCase()} → ${currentAccountType.toUpperCase()}). Clique em "Recalibrar" antes de operar.`,
      remainingMs: 0,
      expiresAtMs: null,
    };
  }

  if (Math.abs(Number(snapshot.baseStakeUsd) - Number(currentBaseStakeUsd)) > 0.0001) {
    return {
      valid: false,
      reasonCode: 'STAKE_CHANGED',
      message: `Aprovação invalidada: o stake base mudou ($${snapshot.baseStakeUsd.toFixed(2)} → $${Number(currentBaseStakeUsd).toFixed(2)}). Clique em "Recalibrar" para validar no novo stake.`,
      remainingMs: 0,
      expiresAtMs: null,
    };
  }

  const currentFingerprint = computeHistorianPayoutFingerprint(currentPayouts);
  if (snapshot.payoutFingerprint !== currentFingerprint) {
    return {
      valid: false,
      reasonCode: 'PAYOUT_CHANGED',
      message:
        'Aprovação invalidada: os payouts da Deriv mudaram desde a auditoria. Clique em "Recalibrar" para validar com os payouts atuais.',
      remainingMs: 0,
      expiresAtMs: null,
    };
  }

  // Validade de 10 minutos contada a partir do último tick auditado (report.endEpoch)
  const lastAuditedTickMs = normalizeEpochToMs(report.endEpoch);
  if (lastAuditedTickMs === null) {
    return {
      valid: false,
      reasonCode: 'EXPIRED',
      message:
        'Aprovação inválida: a auditoria não possui timestamp do último tick (endEpoch). Clique em "Recalibrar" para baixar ticks novos.',
      remainingMs: 0,
      expiresAtMs: null,
    };
  }

  const rawElapsedMs = nowMs - lastAuditedTickMs;
  const expiresAtMs = lastAuditedTickMs + ttlMs;
  // Permite pequena diferença de relógio cliente/servidor (até 60s), mas expira estritamente em >= 10 min
  if (!Number.isFinite(rawElapsedMs) || rawElapsedMs < -60_000 || rawElapsedMs >= ttlMs) {
    return {
      valid: false,
      reasonCode: 'EXPIRED',
      message:
        'Aprovação expirada (mais de 10 minutos desde o último tick auditado). Clique em "Recalibrar" para baixar ticks novos sem cache.',
      remainingMs: 0,
      expiresAtMs,
    };
  }

  const effectiveElapsedMs = Math.max(0, rawElapsedMs);
  return {
    valid: true,
    reasonCode: 'VALID',
    message: '',
    remainingMs: Math.max(0, ttlMs - effectiveElapsedMs),
    expiresAtMs,
  };
}

// ============================================================================
// EXPORTAÇÃO CSV
// ============================================================================

export function exportHistorianReportToCsv(report: HistorianAuditReport): string {
  const header = [
    'id',
    'nome',
    'categoria',
    'contrato',
    'payout_usado',
    'breakeven_pct',
    'treino_sinais',
    'treino_acerto_pct',
    'treino_ev_usd',
    'holdout_sinais',
    'holdout_acerto_pct',
    'holdout_ev_usd',
    'holdout_ev_ci95_low_usd',
    'holdout_equity_r',
    'holdout_dd_max_r',
    'holdout_p_raw',
    'holdout_q_bh',
    'holdout_p_holm',
    'status',
  ];

  const escape = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const rows = report.results.map((r) =>
    [
      r.id,
      r.name,
      r.category,
      r.sampleContractLabel,
      r.payoutRatioUsed,
      r.breakEvenWinRatePct,
      r.trainTrades,
      r.trainWinRatePct,
      r.trainNetEvPerUsd,
      r.holdoutTrades,
      r.holdoutWinRatePct,
      r.holdoutNetEvPerUsd,
      r.holdoutEvCi95LowUsd,
      r.holdoutFinalEquityR,
      r.holdoutMaxDrawdownR,
      r.holdoutPValueRaw,
      r.holdoutQValueBH,
      r.holdoutPValueHolm,
      r.status,
    ]
      .map(escape)
      .join(',')
  );

  return [header.join(','), ...rows].join('\n');
}
