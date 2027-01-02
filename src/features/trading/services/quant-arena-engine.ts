// /src/features/trading/services/quant-arena-engine.ts
import type {
  CandleData,
  InstitutionalBacktestResult,
  TickData,
} from '@/lib/types';
import {
  strategyMetadata,
  type StrategyType,
  type StrikeZone,
} from '@/features/trading/services/hf-strike-logic';
import {
  buildExecutionPlan,
  computeMicrostructure,
  type BrokerContractCapabilities,
  type MicrostructureSnapshot,
  type PromotedResearchEdge,
  type QuantExecutionPlan,
  type QuantRiskPolicy,
  type ScalpPolicy,
  type ShadowEvidenceInput,
} from '@/features/trading/services/quant-strike-orchestrator';
import {
  computeConsensusHorizon,
  HORIZON_BY_ID,
  SPECIALIST_BY_ID,
  type AllSpecialistsEvaluation,
  type HorizonId,
  type SpecialistDirection,
  type SpecialistId,
} from '@/features/trading/services/quant-specialists';

export type ArenaEngineId =
  | 'specialists_council'
  | 'hf_ensemble'
  | 'microstructure'
  | 'backtest_arena'
  | 'radar_forex'
  | 'research_ev';

export type ArenaVoteDirection = 'rise' | 'fall' | 'neutral';

export type ArenaPhase =
  | 'idle'
  | 'scanning_assets'
  | 'competing_backtest'
  | 'evaluating_consensus'
  | 'verifying_broker_ev'
  | 'executing'
  | 'monitoring_scalp'
  | 'waiting_consensus';

export type ArenaCorrelationGroup =
  | 'specialists_council'
  | 'hf_signals'
  | 'micro_regime'
  | 'external_research'
  | 'arbiter';

export interface ArenaEngineVote {
  id: ArenaEngineId;
  name: string;
  shortName: string;
  role: 'voter' | 'arbiter';
  correlationGroup: ArenaCorrelationGroup;
  vote: ArenaVoteDirection;
  confidence: number; // 0..100
  baseWeight: number;
  adaptiveMultiplier: number; // 0.70..1.25
  effectiveWeight: number;
  score: number; // 0..100 contribution score
  status: 'voted' | 'abstained' | 'veto' | 'approved';
  championTag?: string;
  rationale: string;
}

export interface ArenaBacktestChampion {
  symbol: string;
  strategyKey: string;
  strategyLabel: string;
  winRatePct: number;
  sharpe: number;
  profitFactor: number;
  totalTrades: number;
  computedAt: number;
  oosValidated: boolean;
  oosTrades?: number;
  oosWinRatePct?: number;
  oosWilsonLowerPct?: number;
  holmPValue?: number;
}

export interface ArenaAssetCandidate {
  symbol: string;
  label: string;
  category: string;
  regime: MicrostructureSnapshot['regime'];
  direction: ArenaVoteDirection;
  kaufmanER: number;
  rsi14: number;
  varianceRatio4: number;
  score: number;
  bestContract: string;
  bestHorizon: string;
}

export interface ArenaConfig {
  minConsensusPct: number; // 55..90 (default 62)
  minQuorum: number; // 1..3 grupos independentes (default 2)
  autoSwitchAsset: boolean;
  cycleIntervalSec: number; // 4..30 (default 6)
  refreshBacktestEverySec: number; // default 180
  scanRadarEverySec: number; // default 45
}

export const DEFAULT_ARENA_CONFIG: ArenaConfig = {
  minConsensusPct: 62,
  minQuorum: 2,
  autoSwitchAsset: false,
  cycleIntervalSec: 6,
  refreshBacktestEverySec: 180,
  scanRadarEverySec: 45,
};

export interface ArenaEnginePerformance {
  wins: number;
  losses: number;
}

export type ArenaPerformanceMap = Record<ArenaEngineId, ArenaEnginePerformance>;

export const INITIAL_ARENA_PERFORMANCE: ArenaPerformanceMap = {
  specialists_council: { wins: 0, losses: 0 },
  hf_ensemble: { wins: 0, losses: 0 },
  microstructure: { wins: 0, losses: 0 },
  backtest_arena: { wins: 0, losses: 0 },
  radar_forex: { wins: 0, losses: 0 },
  research_ev: { wins: 0, losses: 0 },
};

export interface ArenaSpecialistSummaryItem {
  id: SpecialistId;
  shortName: string;
  triggered: boolean;
  direction: SpecialistDirection | null;
  score: number;
  horizons: HorizonId[];
  dataReady: boolean;
  blockedByRegime: boolean;
  reason: string;
}

export interface ArenaSpecialistSummary {
  totalActiveSpecialists: number;
  triggeredCount: number;
  callCount: number;
  putCount: number;
  recommendedHorizonId: HorizonId | null;
  candidateHorizons: HorizonId[];
  horizonRationale: string;
  arbiterReason: string;
  regimeTag: string;
  specialists: ArenaSpecialistSummaryItem[];
}

export interface ArenaRoundResult {
  roundId: string;
  timestamp: string;
  symbol: string;
  direction: ArenaVoteDirection;
  consensusPct: number; // 0..100
  /** Número de grupos independentes (descorrelacionados) alinhados na direção vencedora. */
  quorumCount: number;
  /** Total de grupos votantes independentes disponíveis nesta rodada. */
  independentGroupTotal: number;
  /** Contagem bruta de motores votantes individuais (antes do agrupamento por correlação). */
  rawAgreeingVoters: number;
  activeVoters: number;
  verdict: 'EXECUTE' | 'WAIT' | 'VETO';
  verdictReason: string;
  winningEngine: ArenaEngineId | null;
  championStrategyLabel: string | null;
  recommendedAsset: ArenaAssetCandidate | null;
  votes: ArenaEngineVote[];
  executionPlan: QuantExecutionPlan;
  specialistSummary?: ArenaSpecialistSummary;
  liveQuote?: {
    payoutPct: number;
    evPct: number | null;
    valid: boolean;
    calibrated?: boolean;
    reason: string;
    proposalId?: string;
    askPrice?: number;
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function computeAdaptiveMultiplier(perf?: ArenaEnginePerformance): number {
  if (!perf) return 1.0;
  const total = perf.wins + perf.losses;
  if (total < 2) return 1.0;
  const winRate = perf.wins / total;
  // Escala suave centrada em 55%: 0.70 (frio) até 1.25 (quente)
  const delta = (winRate - 0.55) * 0.9;
  return Number(clamp(1 + delta, 0.7, 1.25).toFixed(2));
}

/**
 * Seleciona a estratégia campeã EXCLUSIVAMENTE entre estratégias escolhidas em treino
 * e confirmadas fora da amostra (OOS) com correção de múltiplos testes (Holm-Bonferroni)
 * e limite inferior de Wilson > breakeven. Resultados apenas in-sample são rejeitados.
 */
export function extractBacktestChampion(
  symbol: string,
  results: Record<string, InstitutionalBacktestResult> | null
): ArenaBacktestChampion | null {
  if (!results) return null;

  let best: ArenaBacktestChampion | null = null;
  let bestRankScore = -Infinity;

  for (const [key, res] of Object.entries(results)) {
    if (key === '_optimalDurations' || !res || !res.metrics) continue;
    const oos = res.oosValidation;
    // Bloqueia promoção sem confirmação fora da amostra + correção de Holm
    if (!oos || !oos.passed) continue;

    const totalTrades = oos.oosTrades;
    const winRatePct = oos.oosWinRatePct;
    const sharpe = Number.isFinite(Number(res.metrics.sharpeRatio)) ? Number(res.metrics.sharpeRatio) : 0;
    const pf = Number.isFinite(Number(res.metrics.profitFactor))
      ? Math.min(5, Number(res.metrics.profitFactor))
      : 1;

    // Classifica pelo excesso do limite inferior de Wilson OOS acima do breakeven + p-valor de Holm
    const wilsonEdge = (oos.oosWilsonLower - oos.breakeven) * 100;
    const rankScore = wilsonEdge * 4 + (1 - oos.holmPValue) * 10 + Math.min(10, oos.oosPnl);

    if (rankScore > bestRankScore) {
      bestRankScore = rankScore;
      const meta = strategyMetadata[key as StrategyType];
      best = {
        symbol,
        strategyKey: key,
        strategyLabel: meta?.label || key,
        winRatePct: Number(winRatePct.toFixed(1)),
        sharpe: Number(sharpe.toFixed(2)),
        profitFactor: Number(pf.toFixed(2)),
        totalTrades,
        computedAt: Date.now(),
        oosValidated: true,
        oosTrades: oos.oosTrades,
        oosWinRatePct: Number(oos.oosWinRatePct.toFixed(1)),
        oosWilsonLowerPct: Number((oos.oosWilsonLower * 100).toFixed(1)),
        holmPValue: Number(oos.holmPValue.toFixed(4)),
      };
    }
  }

  return best;
}

export function scoreAssetCandidate(params: {
  symbol: string;
  label: string;
  category: string;
  candles: CandleData[];
  ticks?: TickData[];
  capabilities: BrokerContractCapabilities;
  risk: QuantRiskPolicy;
  scalp: ScalpPolicy;
}): ArenaAssetCandidate {
  const { symbol, label, category, candles, ticks = [], capabilities, risk, scalp } = params;
  const micro = computeMicrostructure(ticks, candles);

  let direction: ArenaVoteDirection = 'neutral';
  if (micro.regime === 'IMPULSE_TREND' || micro.regime === 'STEADY_TREND') {
    if (micro.candleSlopeBps > 0.35 || micro.tickImpulseZ > 0.45) direction = 'rise';
    else if (micro.candleSlopeBps < -0.35 || micro.tickImpulseZ < -0.45) direction = 'fall';
  } else if (micro.regime === 'MEAN_REVERT') {
    if (micro.rsi14 <= 38) direction = 'rise';
    else if (micro.rsi14 >= 62) direction = 'fall';
  } else if (Math.abs(micro.candleSlopeBps) >= 0.8) {
    direction = micro.candleSlopeBps > 0 ? 'rise' : 'fall';
  }

  const plan = buildExecutionPlan({
    symbol,
    signal:
      direction !== 'neutral'
        ? {
            direction,
            confidence: Math.round(clamp(56 + micro.kaufmanER * 36, 55, 86)),
          }
        : null,
    micro,
    capabilities,
    risk,
    scalp,
  });

  const regimeBonus =
    micro.regime === 'IMPULSE_TREND'
      ? 24
      : micro.regime === 'STEADY_TREND'
        ? 20
        : micro.regime === 'MEAN_REVERT'
          ? 16
          : micro.regime === 'COMPRESSION'
            ? 4
            : 8;

  const rsiExtremity =
    micro.regime === 'MEAN_REVERT' ? Math.min(18, Math.abs(50 - micro.rsi14) * 0.7) : 6;
  const capabilityBonus =
    (capabilities.supportsRiseFall ? 10 : 0) +
    (plan.scalpable ? 10 : 5) +
    (capabilities.ticksRange && capabilities.ticksRange.max >= 5 ? 6 : 0);

  const rawScore = Math.round(
    clamp(
      micro.kaufmanER * 42 +
        regimeBonus +
        rsiExtremity +
        capabilityBonus +
        (direction === 'neutral' ? -18 : 6),
      10,
      98
    )
  );

  return {
    symbol,
    label,
    category,
    regime: micro.regime,
    direction,
    kaufmanER: micro.kaufmanER,
    rsi14: micro.rsi14,
    varianceRatio4: micro.varianceRatio4,
    score: rawScore,
    bestContract: plan.contractType,
    bestHorizon: plan.horizonLabel,
  };
}

export interface EvaluateArenaInput {
  symbol: string;
  allSignals: (StrikeZone | null)[];
  activeStrikeZone: StrikeZone | null;
  micro: MicrostructureSnapshot;
  backtestChampion: ArenaBacktestChampion | null;
  radarCandidates: ArenaAssetCandidate[];
  promotedEdge: PromotedResearchEdge | null;
  capabilities: BrokerContractCapabilities;
  risk: QuantRiskPolicy;
  scalp: ScalpPolicy;
  arenaConfig: ArenaConfig;
  performance: ArenaPerformanceMap;
  specialistEvaluation?: AllSpecialistsEvaluation | null;
  accountType?: 'demo' | 'real';
  shadowEvidence?: ShadowEvidenceInput | null;
  liveQuote?: {
    payoutPct: number;
    evPct: number | null;
    valid: boolean;
    calibrated?: boolean;
    reason: string;
    proposalId?: string;
    askPrice?: number;
  };
}

export function resolveArenaConsensus(input: EvaluateArenaInput): ArenaRoundResult {
  const {
    symbol,
    allSignals,
    activeStrikeZone,
    micro,
    backtestChampion,
    radarCandidates,
    promotedEdge,
    capabilities,
    risk,
    scalp,
    arenaConfig,
    performance,
    specialistEvaluation,
    accountType = 'demo',
    shadowEvidence,
    liveQuote,
  } = input;

  const votes: ArenaEngineVote[] = [];

  // ---------------------------------------------------------------------------
  // ENGINE 0: Conselho dos 12 Especialistas de Micro-Contratos (peso base 0.30)
  // ---------------------------------------------------------------------------
  let specialistSummary: ArenaSpecialistSummary | undefined;
  let councilRecommendedHorizonId: HorizonId | null = null;
  let councilVoteDir: ArenaVoteDirection = 'neutral';

  if (specialistEvaluation) {
    const activeNonShadow = specialistEvaluation.signals.filter((s) => !s.shadowOnly);
    const triggered = activeNonShadow.filter((s) => s.triggered && s.direction && !s.blockedByRegime);
    const calls = triggered.filter((s) => s.direction === 'CALL');
    const puts = triggered.filter((s) => s.direction === 'PUT');

    let vote: ArenaVoteDirection = 'neutral';
    let confidence = 0;
    let championTag: string | undefined;
    let rationale = `0/${activeNonShadow.length} especialistas disparados (${specialistEvaluation.regime.regime}).`;

    const callPower = calls.reduce((acc, s) => acc + s.score, 0);
    const putPower = puts.reduce((acc, s) => acc + s.score, 0);
    const winner = specialistEvaluation.arbiter.winner;

    if (winner && !specialistEvaluation.arbiter.abstained && winner.direction) {
      vote = winner.direction === 'CALL' ? 'rise' : 'fall';
      const agreeing = winner.direction === 'CALL' ? calls : puts;
      const opposing = winner.direction === 'CALL' ? puts : calls;
      const avgScore = agreeing.reduce((acc, s) => acc + s.score, 0) / Math.max(1, agreeing.length);
      const agreementBoost = Math.min(14, Math.max(0, agreeing.length - 1) * 5);
      const conflictPenalty = opposing.length * 6;
      confidence = clamp(Math.round(Math.max(winner.score, avgScore) + agreementBoost - conflictPenalty), 54, 94);
      championTag = `${SPECIALIST_BY_ID[winner.specialistId]?.shortName ?? winner.name}`;
    } else if (specialistEvaluation.arbiter.abstained) {
      rationale = specialistEvaluation.arbiter.reason;
      championTag = 'CONFLITO';
    } else if (triggered.length > 0 && Math.abs(callPower - putPower) > 10) {
      vote = callPower > putPower ? 'rise' : 'fall';
      const agreeing = vote === 'rise' ? calls : puts;
      const lead = agreeing.reduce((a, b) => (b.score > a.score ? b : a), agreeing[0]);
      confidence = clamp(Math.round(lead.score + Math.min(10, (agreeing.length - 1) * 4)), 54, 90);
      championTag = SPECIALIST_BY_ID[lead.specialistId]?.shortName ?? lead.name;
    }

    const targetSpecDir: SpecialistDirection | null =
      vote === 'rise' ? 'CALL' : vote === 'fall' ? 'PUT' : null;
    const horizonConsensus = computeConsensusHorizon(activeNonShadow, targetSpecDir);
    councilRecommendedHorizonId = horizonConsensus.recommendedHorizonId;
    councilVoteDir = vote;

    if (vote !== 'neutral') {
      const hLabel = councilRecommendedHorizonId
        ? HORIZON_BY_ID[councilRecommendedHorizonId].label
        : 'auto';
      rationale = `${triggered.length}/${activeNonShadow.length} especialistas ativos (${calls.length} CALL / ${puts.length} PUT) · Líder: ${championTag} · Duração: ${hLabel}.`;
    }

    specialistSummary = {
      totalActiveSpecialists: activeNonShadow.length,
      triggeredCount: triggered.length,
      callCount: calls.length,
      putCount: puts.length,
      recommendedHorizonId: councilRecommendedHorizonId,
      candidateHorizons: horizonConsensus.candidateHorizons,
      horizonRationale: horizonConsensus.rationale,
      arbiterReason: specialistEvaluation.arbiter.reason,
      regimeTag: specialistEvaluation.regime.regime,
      specialists: activeNonShadow.map((s) => ({
        id: s.specialistId,
        shortName: SPECIALIST_BY_ID[s.specialistId]?.shortName ?? s.name,
        triggered: s.triggered && !s.blockedByRegime,
        direction: s.direction,
        score: s.score,
        horizons: s.horizons,
        dataReady: s.dataReady,
        blockedByRegime: s.blockedByRegime,
        reason: s.reason,
      })),
    };

    const baseWeight = 0.30;
    const adaptiveMultiplier = computeAdaptiveMultiplier(performance.specialists_council);
    votes.push({
      id: 'specialists_council',
      name: `Conselho dos ${activeNonShadow.length} Especialistas`,
      shortName: `${activeNonShadow.length} Especialistas`,
      role: 'voter',
      correlationGroup: 'specialists_council',
      vote,
      confidence: Math.round(confidence),
      baseWeight,
      adaptiveMultiplier,
      effectiveWeight: Number((baseWeight * adaptiveMultiplier).toFixed(3)),
      score: vote === 'neutral' ? 0 : Math.round(confidence),
      status: vote === 'neutral' ? 'abstained' : 'voted',
      championTag,
      rationale,
    });
  }

  // ---------------------------------------------------------------------------
  // ENGINE 1: HF Strike Multi-Strategy Ensemble (peso base 0.28)
  // ---------------------------------------------------------------------------
  {
    const active = allSignals.filter(
      (s): s is StrikeZone => Boolean(s && s.type !== 'NEUTRAL' && s.confidence > 0)
    );
    const longs = active.filter((s) => s.type === 'LONG_ENTRY');
    const shorts = active.filter((s) => s.type === 'SHORT_ENTRY');
    const longSum = longs.reduce((acc, s) => acc + s.confidence, 0);
    const shortSum = shorts.reduce((acc, s) => acc + s.confidence, 0);

    let vote: ArenaVoteDirection = 'neutral';
    let confidence = 0;
    let championTag: string | undefined;
    let rationale = 'Aguardando disparo de alguma das 8 estratégias HF.';

    if (activeStrikeZone && activeStrikeZone.type !== 'NEUTRAL') {
      vote = activeStrikeZone.type === 'LONG_ENTRY' ? 'rise' : 'fall';
      confidence = clamp(activeStrikeZone.confidence, 52, 92);
      championTag = activeStrikeZone.triggers?.[0] || 'Ensemble HF';
      rationale = `${active.length} sinal(is) ativo(s) · Líder: ${championTag} (${confidence.toFixed(0)}%).`;
    } else if (longSum > shortSum && longs.length > 0) {
      vote = 'rise';
      const lead = longs.reduce((a, b) => (b.confidence > a.confidence ? b : a), longs[0]);
      const dominance = longSum / Math.max(1, longSum + shortSum);
      confidence = clamp(lead.confidence * (0.72 + dominance * 0.28), 50, 88);
      championTag = strategyMetadata[lead.strategy]?.label || lead.strategy;
      rationale = `${longs.length} alta vs ${shorts.length} queda · Líder: ${championTag}.`;
    } else if (shortSum > longSum && shorts.length > 0) {
      vote = 'fall';
      const lead = shorts.reduce((a, b) => (b.confidence > a.confidence ? b : a), shorts[0]);
      const dominance = shortSum / Math.max(1, longSum + shortSum);
      confidence = clamp(lead.confidence * (0.72 + dominance * 0.28), 50, 88);
      championTag = strategyMetadata[lead.strategy]?.label || lead.strategy;
      rationale = `${shorts.length} queda vs ${longs.length} alta · Líder: ${championTag}.`;
    }

    const baseWeight = 0.28;
    const adaptiveMultiplier = computeAdaptiveMultiplier(performance.hf_ensemble);
    votes.push({
      id: 'hf_ensemble',
      name: 'HF Strike Ensemble (8 Estratégias)',
      shortName: 'HF Strike',
      role: 'voter',
      correlationGroup: 'hf_signals',
      vote,
      confidence: Math.round(confidence),
      baseWeight,
      adaptiveMultiplier,
      effectiveWeight: Number((baseWeight * adaptiveMultiplier).toFixed(3)),
      score: vote === 'neutral' ? 0 : Math.round(confidence),
      status: vote === 'neutral' ? 'abstained' : 'voted',
      championTag,
      rationale,
    });
  }

  // ---------------------------------------------------------------------------
  // ENGINE 2: Microestrutura & Regime Estatístico (peso base 0.24)
  // ---------------------------------------------------------------------------
  {
    let vote: ArenaVoteDirection = 'neutral';
    let confidence = 0;
    let status: ArenaEngineVote['status'] = 'abstained';
    let rationale = `Regime ${micro.regime} · ER ${micro.kaufmanER.toFixed(2)} · VR(4) ${micro.varianceRatio4.toFixed(2)} · RSI ${micro.rsi14.toFixed(0)}.`;

    if (micro.regime === 'COMPRESSION' && Math.abs(micro.tickImpulseZ) < 1.1) {
      status = 'veto';
      rationale = `Mercado comprimido (ATR ${micro.atrBps.toFixed(1)} bps · Z ${micro.tickImpulseZ.toFixed(2)}). Evita falso rompimento.`;
    } else if (micro.regime === 'IMPULSE_TREND' || micro.regime === 'STEADY_TREND') {
      const impulseScore = micro.candleSlopeBps * 0.65 + micro.tickImpulseZ * 1.4;
      if (impulseScore > 0.35) {
        vote = 'rise';
        confidence = clamp(58 + micro.kaufmanER * 34 + Math.min(10, Math.abs(micro.tickImpulseZ) * 4), 56, 90);
        status = 'voted';
        rationale = `Tendência de alta (ER ${micro.kaufmanER.toFixed(2)} · VR4 ${micro.varianceRatio4.toFixed(2)} · Z +${micro.tickImpulseZ.toFixed(2)}).`;
      } else if (impulseScore < -0.35) {
        vote = 'fall';
        confidence = clamp(58 + micro.kaufmanER * 34 + Math.min(10, Math.abs(micro.tickImpulseZ) * 4), 56, 90);
        status = 'voted';
        rationale = `Tendência de baixa (ER ${micro.kaufmanER.toFixed(2)} · VR4 ${micro.varianceRatio4.toFixed(2)} · Z ${micro.tickImpulseZ.toFixed(2)}).`;
      }
    } else if (micro.regime === 'MEAN_REVERT') {
      if (micro.rsi14 <= 36 || micro.tickImpulseZ <= -1.35) {
        vote = 'rise';
        confidence = clamp(58 + (40 - Math.min(40, micro.rsi14)) * 1.25, 56, 86);
        status = 'voted';
        rationale = `Sobrevenda em reversão à média (RSI ${micro.rsi14.toFixed(0)} · VR4 ${micro.varianceRatio4.toFixed(2)}).`;
      } else if (micro.rsi14 >= 64 || micro.tickImpulseZ >= 1.35) {
        vote = 'fall';
        confidence = clamp(58 + (Math.max(60, micro.rsi14) - 60) * 1.25, 56, 86);
        status = 'voted';
        rationale = `Sobrecompra em reversão à média (RSI ${micro.rsi14.toFixed(0)} · VR4 ${micro.varianceRatio4.toFixed(2)}).`;
      }
    } else if (Math.abs(micro.tickImpulseZ) >= 1.45 && Math.abs(micro.candleSlopeBps) >= 0.4) {
      vote = micro.tickImpulseZ > 0 ? 'rise' : 'fall';
      confidence = clamp(54 + Math.abs(micro.tickImpulseZ) * 8, 54, 74);
      status = 'voted';
      rationale = `Impulso instantâneo de ticks (Z ${micro.tickImpulseZ.toFixed(2)} · Slope ${micro.candleSlopeBps.toFixed(1)} bps).`;
    }

    const baseWeight = 0.24;
    const adaptiveMultiplier = computeAdaptiveMultiplier(performance.microstructure);
    votes.push({
      id: 'microstructure',
      name: 'Microestrutura & Regime (ER · VR4 · Z)',
      shortName: 'Microestrutura',
      role: 'voter',
      correlationGroup: 'micro_regime',
      vote,
      confidence: Math.round(confidence),
      baseWeight,
      adaptiveMultiplier,
      effectiveWeight: Number((baseWeight * adaptiveMultiplier).toFixed(3)),
      score: vote === 'neutral' ? 0 : Math.round(confidence),
      status,
      championTag: micro.regime,
      rationale,
    });
  }

  // ---------------------------------------------------------------------------
  // ENGINE 3: Competição de Backtesting OOS + Holm (correlacionado à fonte usada)
  // ---------------------------------------------------------------------------
  {
    let vote: ArenaVoteDirection = 'neutral';
    let confidence = 0;
    let championTag: string | undefined;
    let correlationGroup: ArenaCorrelationGroup = 'hf_signals';
    let rationale = 'Nenhuma campeã confirmada fora da amostra (OOS + Holm) para este ativo.';

    if (backtestChampion && backtestChampion.symbol === symbol && backtestChampion.oosValidated) {
      championTag = `${backtestChampion.strategyLabel} OOS (${backtestChampion.winRatePct}%)`;
      const championLiveSignal = allSignals.find(
        (s) => s && s.strategy === backtestChampion.strategyKey && s.type !== 'NEUTRAL'
      );

      if (championLiveSignal && championLiveSignal.type !== 'NEUTRAL') {
        correlationGroup = 'hf_signals';
        vote = championLiveSignal.type === 'LONG_ENTRY' ? 'rise' : 'fall';
        const btQuality = clamp(
          backtestChampion.winRatePct * 0.65 +
            Math.max(0, backtestChampion.sharpe) * 8 +
            Math.min(18, Math.max(0, backtestChampion.profitFactor - 0.8) * 14),
          54,
          92
        );
        confidence = Math.round((btQuality + championLiveSignal.confidence) / 2);
        rationale = `Campeã OOS ${backtestChampion.strategyLabel} (WR ${backtestChampion.winRatePct}% · Holm p=${backtestChampion.holmPValue ?? '—'}) confirmou sinal ao vivo.`;
      } else if (backtestChampion.winRatePct >= 54 && backtestChampion.profitFactor >= 1.05) {
        correlationGroup = 'micro_regime';
        if (Math.abs(micro.candleSlopeBps) >= 0.45) {
          vote = micro.candleSlopeBps > 0 ? 'rise' : 'fall';
          confidence = clamp(Math.round(backtestChampion.winRatePct + 6), 54, 78);
          rationale = `Campeã OOS ${backtestChampion.strategyLabel} validou edge (${backtestChampion.totalTrades} trades OOS) alinhado ao slope.`;
        } else {
          rationale = `Campeã OOS ${backtestChampion.strategyLabel} (WR ${backtestChampion.winRatePct}%) aguardando gatilho direcional.`;
        }
      } else {
        rationale = `Backtest OOS sem vantagem clara (${backtestChampion.strategyLabel}: WR ${backtestChampion.winRatePct}%).`;
      }
    }

    const baseWeight = 0.20;
    const adaptiveMultiplier = computeAdaptiveMultiplier(performance.backtest_arena);
    votes.push({
      id: 'backtest_arena',
      name: 'Torneio de Backtesting OOS (Holm)',
      shortName: 'Backtest Arena',
      role: 'voter',
      correlationGroup,
      vote,
      confidence: Math.round(confidence),
      baseWeight,
      adaptiveMultiplier,
      effectiveWeight: Number((baseWeight * adaptiveMultiplier).toFixed(3)),
      score: vote === 'neutral' ? 0 : Math.round(confidence),
      status: vote === 'neutral' ? 'abstained' : 'voted',
      championTag,
      rationale,
    });
  }

  // ---------------------------------------------------------------------------
  // ENGINE 4: Radar Multi-Ativos & Forex Lab (grupo micro_regime)
  // ---------------------------------------------------------------------------
  const sortedCandidates = [...radarCandidates].sort((a, b) => b.score - a.score);
  const topCandidate = sortedCandidates[0] ?? null;
  const activeCandidate = sortedCandidates.find((c) => c.symbol === symbol) ?? null;

  {
    let vote: ArenaVoteDirection = 'neutral';
    let confidence = 0;
    let championTag: string | undefined;
    let rationale = 'Aguardando varredura multi-ativos (Sintéticos + Forex).';

    if (activeCandidate) {
      championTag = `Score ${activeCandidate.score}/100`;
      if (activeCandidate.direction !== 'neutral' && activeCandidate.score >= 52) {
        vote = activeCandidate.direction;
        confidence = clamp(activeCandidate.score, 52, 88);
        const rank = sortedCandidates.findIndex((c) => c.symbol === symbol) + 1;
        rationale = `Ativo #${rank}/${sortedCandidates.length} no Radar (${activeCandidate.score} pts · ${activeCandidate.bestContract} ${activeCandidate.bestHorizon}).`;
      } else {
        rationale = `Ativo com score moderado (${activeCandidate.score} pts). Melhor no radar: ${topCandidate?.label || symbol} (${topCandidate?.score ?? 0} pts).`;
      }
    } else if (topCandidate) {
      championTag = `Líder: ${topCandidate.symbol}`;
      rationale = `Líder multi-ativos: ${topCandidate.label} (${topCandidate.score} pts · ${topCandidate.bestContract}).`;
    }

    const baseWeight = 0.14;
    const adaptiveMultiplier = computeAdaptiveMultiplier(performance.radar_forex);
    votes.push({
      id: 'radar_forex',
      name: 'Radar Multi-Ativos & Forex Lab',
      shortName: 'Radar / Forex',
      role: 'voter',
      correlationGroup: 'micro_regime',
      vote,
      confidence: Math.round(confidence),
      baseWeight,
      adaptiveMultiplier,
      effectiveWeight: Number((baseWeight * adaptiveMultiplier).toFixed(3)),
      score: vote === 'neutral' ? 0 : Math.round(confidence),
      status: vote === 'neutral' ? 'abstained' : 'voted',
      championTag,
      rationale,
    });
  }

  // ---------------------------------------------------------------------------
  // CONSOLIDAÇÃO DESCORRELACIONADA DOS VOTANTES (Motores 1–4 agrupados por família)
  // ---------------------------------------------------------------------------
  const voterVotes = votes.filter((v) => v.role === 'voter');
  const groups = new Map<ArenaCorrelationGroup, ArenaEngineVote[]>();
  for (const v of voterVotes) {
    const bucket = groups.get(v.correlationGroup) || [];
    bucket.push(v);
    groups.set(v.correlationGroup, bucket);
  }

  let risePower = 0;
  let fallPower = 0;
  let totalGroupWeight = 0;
  let independentRiseGroups = 0;
  let independentFallGroups = 0;
  let rawRiseCount = 0;
  let rawFallCount = 0;

  for (const groupVotes of groups.values()) {
    const groupMaxWeight = groupVotes.reduce((maxW, v) => Math.max(maxW, v.effectiveWeight), 0);
    totalGroupWeight += groupMaxWeight;

    const rVotes = groupVotes.filter((v) => v.vote === 'rise');
    const fVotes = groupVotes.filter((v) => v.vote === 'fall');
    rawRiseCount += rVotes.length;
    rawFallCount += fVotes.length;

    const rAvgConf =
      rVotes.length > 0 ? rVotes.reduce((acc, v) => acc + v.confidence, 0) / rVotes.length : 0;
    const fAvgConf =
      fVotes.length > 0 ? fVotes.reduce((acc, v) => acc + v.confidence, 0) / fVotes.length : 0;

    // Cada família correlacionada contribui no máximo 1 voto independente e peso não duplicado
    if (rAvgConf > fAvgConf && rVotes.length > 0) {
      const netConf = Math.max(0, rAvgConf - fAvgConf * 0.65);
      risePower += groupMaxWeight * netConf;
      independentRiseGroups += 1;
    } else if (fAvgConf > rAvgConf && fVotes.length > 0) {
      const netConf = Math.max(0, fAvgConf - rAvgConf * 0.65);
      fallPower += groupMaxWeight * netConf;
      independentFallGroups += 1;
    }
  }

  const independentGroupTotal = Math.max(1, groups.size);
  let winningDir: ArenaVoteDirection = 'neutral';
  let quorumCount = 0;
  let consensusPct = 0;
  let rawAgreeingVoters = 0;

  if (risePower > fallPower && independentRiseGroups > 0) {
    winningDir = 'rise';
    quorumCount = independentRiseGroups;
    rawAgreeingVoters = rawRiseCount;
    const netPower = Math.max(0, risePower - fallPower * 0.65);
    consensusPct = clamp(Math.round(netPower / Math.max(0.01, totalGroupWeight)), 0, 96);
  } else if (fallPower > risePower && independentFallGroups > 0) {
    winningDir = 'fall';
    quorumCount = independentFallGroups;
    rawAgreeingVoters = rawFallCount;
    const netPower = Math.max(0, fallPower - risePower * 0.65);
    consensusPct = clamp(Math.round(netPower / Math.max(0.01, totalGroupWeight)), 0, 96);
  }

  const agreeingVotes = voterVotes.filter((v) => v.vote === winningDir && winningDir !== 'neutral');
  const winningEngineVote =
    agreeingVotes.length > 0
      ? agreeingVotes.reduce((a, b) =>
          b.effectiveWeight * b.confidence > a.effectiveWeight * a.confidence ? b : a
        )
      : null;

  // Duração de micro-contrato recomendada pelos 12 Especialistas quando alinhados à direção vencedora
  const chosenHorizonSpec =
    winningDir !== 'neutral' &&
    councilVoteDir === winningDir &&
    councilRecommendedHorizonId
      ? HORIZON_BY_ID[councilRecommendedHorizonId]
      : null;

  // Constrói o ExecutionPlan final unificado com custo esperado honesto (sem probabilidade heurística)
  const executionPlan = buildExecutionPlan({
    symbol,
    signal:
      winningDir !== 'neutral'
        ? {
            direction: winningDir,
            confidence: Math.max(consensusPct, winningEngineVote?.confidence ?? consensusPct),
            score: Math.max(consensusPct, winningEngineVote?.score ?? consensusPct),
            strategyName:
              winningEngineVote?.championTag ||
              backtestChampion?.strategyLabel ||
              'Consenso Auto-Arena',
            recommendedDurationSec: chosenHorizonSpec?.durationSec ?? activeStrikeZone?.duration,
            recommendedDuration: chosenHorizonSpec?.duration,
            recommendedDurationUnit: chosenHorizonSpec?.unit,
          }
        : null,
    micro,
    capabilities,
    risk,
    scalp,
    promotedEdge,
    shadowEvidence,
  });

  // ---------------------------------------------------------------------------
  // ENGINE 5: Porteiro de Preço & Payout Deriv (APENAS APROVA OU VETA — NUNCA VOTA)
  // ---------------------------------------------------------------------------
  {
    let status: ArenaEngineVote['status'] = 'approved';
    let championTag: string | undefined;
    let rationale = `Porteiro de preço (não vota direção; ${executionPlan.expectedCostLabel}).`;

    if (!(capabilities.supportsRiseFall || capabilities.supportsMultiplier)) {
      status = 'veto';
      championTag = 'SEM CONTRATO';
      rationale = 'Ativo sem contrato compatível na corretora.';
    } else if (liveQuote && !liveQuote.valid) {
      status = 'veto';
      championTag = 'VETO PREÇO';
      rationale = liveQuote.reason;
    } else if (
      accountType === 'real' &&
      liveQuote &&
      liveQuote.payoutPct < (risk.minPayoutPct ?? 0)
    ) {
      status = 'veto';
      championTag = `PAYOUT ${liveQuote.payoutPct.toFixed(1)}%`;
      rationale = `Payout ao vivo (${liveQuote.payoutPct.toFixed(1)}%) abaixo do piso Real (${risk.minPayoutPct}%).`;
    } else if (liveQuote && liveQuote.valid) {
      status = 'approved';
      championTag = `PAYOUT ${liveQuote.payoutPct.toFixed(1)}%`;
      rationale = liveQuote.reason;
    } else {
      status = 'approved';
      championTag = `CUSTO -$${executionPlan.expectedOrderCostUsd.toFixed(3)}`;
      rationale = `Porteiro de preço pronto (${executionPlan.expectedCostLabel}); validará cotação proposal antes do disparo.`;
    }

    const adaptiveMultiplier = computeAdaptiveMultiplier(performance.research_ev);
    votes.push({
      id: 'research_ev',
      name: 'Porteiro de Preço & Payout Deriv (Sem Voto)',
      shortName: 'Porteiro Preço',
      role: 'arbiter',
      correlationGroup: 'arbiter',
      vote: 'neutral', // NUNCA copia direção nem infla quórum
      confidence: 0,
      baseWeight: 0,
      adaptiveMultiplier,
      effectiveWeight: 0,
      score: 0,
      status,
      championTag,
      rationale,
    });
  }

  const hardVetoVote = votes.find((v) => v.status === 'veto') ?? null;

  // Veredito final — aplica o mesmo portão de score mínimo (DEMO livre, Real com piso/regras)
  let verdict: ArenaRoundResult['verdict'] = 'WAIT';
  let verdictReason = 'Aguardando alinhamento entre os grupos independentes.';

  if (hardVetoVote) {
    verdict = 'VETO';
    verdictReason = `${hardVetoVote.shortName} vetou: ${hardVetoVote.rationale}`;
  } else if (winningDir === 'neutral' || quorumCount < arenaConfig.minQuorum) {
    verdict = 'WAIT';
    verdictReason = `Quórum independente insuficiente (${quorumCount}/${arenaConfig.minQuorum} grupos alinhados; ${rawAgreeingVoters} motores).`;
  } else if (consensusPct < arenaConfig.minConsensusPct) {
    verdict = 'WAIT';
    verdictReason = `Consenso em ${consensusPct}% (mínimo configurado: ${arenaConfig.minConsensusPct}%).`;
  } else if (!executionPlan.ready) {
    verdict = 'WAIT';
    verdictReason = executionPlan.gateReason;
  } else {
    verdict = 'EXECUTE';
    verdictReason = `Consenso ${consensusPct}% (${quorumCount}/${independentGroupTotal} grupos · ${rawAgreeingVoters} motores) em ${winningDir === 'rise' ? 'ALTA' : 'QUEDA'} · ${executionPlan.contractType} ${executionPlan.horizonLabel} · ${executionPlan.expectedCostLabel}.`;
  }

  return {
    roundId: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toLocaleTimeString('pt-BR'),
    symbol,
    direction: winningDir,
    consensusPct,
    quorumCount,
    independentGroupTotal,
    rawAgreeingVoters,
    activeVoters: rawRiseCount + rawFallCount,
    verdict,
    verdictReason,
    winningEngine: winningEngineVote?.id ?? null,
    championStrategyLabel: backtestChampion?.strategyLabel ?? winningEngineVote?.championTag ?? null,
    recommendedAsset: topCandidate,
    votes,
    executionPlan,
    specialistSummary,
    liveQuote,
  };
}
