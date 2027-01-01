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
} from '@/features/trading/services/quant-strike-orchestrator';

export type ArenaEngineId =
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

export interface ArenaEngineVote {
  id: ArenaEngineId;
  name: string;
  shortName: string;
  vote: ArenaVoteDirection;
  confidence: number; // 0..100
  baseWeight: number;
  adaptiveMultiplier: number; // 0.70..1.25
  effectiveWeight: number;
  score: number; // 0..100 contribution score
  status: 'voted' | 'abstained' | 'veto';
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
  minQuorum: number; // 2..5 (default 3)
  autoSwitchAsset: boolean;
  cycleIntervalSec: number; // 4..30 (default 6)
  refreshBacktestEverySec: number; // default 180
  scanRadarEverySec: number; // default 45
}

export const DEFAULT_ARENA_CONFIG: ArenaConfig = {
  minConsensusPct: 62,
  minQuorum: 3,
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
  hf_ensemble: { wins: 0, losses: 0 },
  microstructure: { wins: 0, losses: 0 },
  backtest_arena: { wins: 0, losses: 0 },
  radar_forex: { wins: 0, losses: 0 },
  research_ev: { wins: 0, losses: 0 },
};

export interface ArenaRoundResult {
  roundId: string;
  timestamp: string;
  symbol: string;
  direction: ArenaVoteDirection;
  consensusPct: number; // 0..100
  quorumCount: number; // agreeing engines
  activeVoters: number;
  verdict: 'EXECUTE' | 'WAIT' | 'VETO';
  verdictReason: string;
  winningEngine: ArenaEngineId | null;
  championStrategyLabel: string | null;
  recommendedAsset: ArenaAssetCandidate | null;
  votes: ArenaEngineVote[];
  executionPlan: QuantExecutionPlan;
  liveQuote?: {
    payoutPct: number;
    evPct: number;
    valid: boolean;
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

export function extractBacktestChampion(
  symbol: string,
  results: Record<string, InstitutionalBacktestResult> | null
): ArenaBacktestChampion | null {
  if (!results) return null;

  let best: ArenaBacktestChampion | null = null;
  let bestRankScore = -Infinity;

  for (const [key, res] of Object.entries(results)) {
    if (key === '_optimalDurations' || !res || !res.metrics) continue;
    const m = res.metrics;
    const totalTrades = Number(res.totalTrades) || 0;
    if (totalTrades < 5) continue;

    const rawWinRate = Number(res.winRate) || 0;
    const winRatePct = rawWinRate <= 1 ? rawWinRate * 100 : rawWinRate;
    const sharpe = Number.isFinite(Number(m.sharpeRatio)) ? Number(m.sharpeRatio) : 0;
    const pf = Number.isFinite(Number(m.profitFactor)) ? Math.min(5, Number(m.profitFactor)) : 1;

    // Score composto favorece consistência (WinRate + ProfitFactor + Sharpe) e penaliza amostra minúscula
    const sampleBonus = Math.min(1, totalTrades / 25);
    const rankScore = ((winRatePct - 48) * 1.4 + sharpe * 8 + (pf - 1) * 14) * sampleBonus;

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
  liveQuote?: {
    payoutPct: number;
    evPct: number;
    valid: boolean;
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
    liveQuote,
  } = input;

  const votes: ArenaEngineVote[] = [];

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
  // ENGINE 3: Competição de Backtesting Recente (peso base 0.20)
  // ---------------------------------------------------------------------------
  {
    let vote: ArenaVoteDirection = 'neutral';
    let confidence = 0;
    let championTag: string | undefined;
    let rationale = 'Backtest rápido ainda não sincronizado para este ativo.';

    if (backtestChampion && backtestChampion.symbol === symbol) {
      championTag = `${backtestChampion.strategyLabel} (${backtestChampion.winRatePct}%)`;
      const championLiveSignal = allSignals.find(
        (s) => s && s.strategy === backtestChampion.strategyKey && s.type !== 'NEUTRAL'
      );

      if (championLiveSignal && championLiveSignal.type !== 'NEUTRAL') {
        vote = championLiveSignal.type === 'LONG_ENTRY' ? 'rise' : 'fall';
        const btQuality = clamp(
          backtestChampion.winRatePct * 0.65 +
            Math.max(0, backtestChampion.sharpe) * 8 +
            Math.min(18, Math.max(0, backtestChampion.profitFactor - 0.8) * 14),
          54,
          92
        );
        confidence = Math.round((btQuality + championLiveSignal.confidence) / 2);
        rationale = `Campeã ${backtestChampion.strategyLabel} (WR ${backtestChampion.winRatePct}% · PF ${backtestChampion.profitFactor}) confirmou sinal ao vivo.`;
      } else if (backtestChampion.winRatePct >= 54 && backtestChampion.profitFactor >= 1.05) {
        // Quando a campeã validou edge positivo no regime, apoia a direção do fluxo dominante se houver clareza
        if (Math.abs(micro.candleSlopeBps) >= 0.45) {
          vote = micro.candleSlopeBps > 0 ? 'rise' : 'fall';
          confidence = clamp(Math.round(backtestChampion.winRatePct + 6), 54, 78);
          rationale = `Campeã ${backtestChampion.strategyLabel} validou edge (WR ${backtestChampion.winRatePct}% · ${backtestChampion.totalTrades} trades) alinhado ao slope.`;
        } else {
          rationale = `Campeã ${backtestChampion.strategyLabel} (WR ${backtestChampion.winRatePct}% · PF ${backtestChampion.profitFactor}) aguardando gatilho direcional.`;
        }
      } else {
        rationale = `Backtest sem vantagem clara (${backtestChampion.strategyLabel}: WR ${backtestChampion.winRatePct}% · PF ${backtestChampion.profitFactor}).`;
      }
    }

    const baseWeight = 0.20;
    const adaptiveMultiplier = computeAdaptiveMultiplier(performance.backtest_arena);
    votes.push({
      id: 'backtest_arena',
      name: 'Torneio de Backtesting (Sharpe · PF)',
      shortName: 'Backtest Arena',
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
  // ENGINE 4: Radar Multi-Ativos & Forex Lab (peso base 0.14)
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
  // ENGINE 5: Pesquisa Promovida & Árbitro de Payout/EV Deriv (peso base 0.14)
  // ---------------------------------------------------------------------------
  {
    let vote: ArenaVoteDirection = 'neutral';
    let confidence = 0;
    let status: ArenaEngineVote['status'] = 'abstained';
    let championTag: string | undefined;
    let rationale = 'Valida edge promovido e payout real na Deriv.';

    // Verifica direção preliminar dos 4 primeiros motores para o árbitro de EV validar
    let preRise = 0;
    let preFall = 0;
    for (const v of votes) {
      if (v.vote === 'rise') preRise += v.effectiveWeight * v.confidence;
      if (v.vote === 'fall') preFall += v.effectiveWeight * v.confidence;
    }
    const prelimDir: ArenaVoteDirection =
      preRise > preFall ? 'rise' : preFall > preRise ? 'fall' : 'neutral';

    if (liveQuote && !liveQuote.valid) {
      status = 'veto';
      championTag = 'VETO DERIV';
      rationale = liveQuote.reason;
    } else if (liveQuote && liveQuote.evPct < risk.minEvPct) {
      status = 'veto';
      championTag = `EV ${liveQuote.evPct.toFixed(1)}%`;
      rationale = `EV ao vivo (${liveQuote.evPct.toFixed(1)}%) abaixo do piso (${risk.minEvPct}%).`;
    } else if (promotedEdge && promotedEdge.symbol === symbol && promotedEdge.evPct > 0) {
      vote =
        promotedEdge.directionBias && promotedEdge.directionBias !== 'both'
          ? promotedEdge.directionBias
          : prelimDir;
      if (vote !== 'neutral') {
        confidence = clamp(Math.round(promotedEdge.winRate * 100 + Math.min(12, promotedEdge.evPct)), 58, 92);
        status = 'voted';
        championTag = `Edge +${promotedEdge.evPct.toFixed(1)}% EV`;
        rationale = `Pesquisa ${promotedEdge.source.toUpperCase()} (${promotedEdge.ruleLabel}) valida entrada com payout ${promotedEdge.measuredPayoutPct.toFixed(0)}%.`;
      }
    } else if (liveQuote && liveQuote.valid && prelimDir !== 'neutral') {
      vote = prelimDir;
      confidence = clamp(Math.round(60 + liveQuote.evPct * 2.2), 58, 90);
      status = 'voted';
      championTag = `Payout ${liveQuote.payoutPct.toFixed(0)}% · EV +${liveQuote.evPct.toFixed(1)}%`;
      rationale = liveQuote.reason;
    } else if (prelimDir !== 'neutral' && (capabilities.supportsRiseFall || capabilities.supportsMultiplier)) {
      vote = prelimDir;
      confidence = 62;
      status = 'voted';
      championTag = capabilities.supportsMultiplier ? 'Scalp/Mult OK' : 'Rise/Fall OK';
      rationale = 'Ativo compatível com contratos 5–10 ticks / 15s–15m; EV será confirmado antes do disparo.';
    }

    const baseWeight = 0.14;
    const adaptiveMultiplier = computeAdaptiveMultiplier(performance.research_ev);
    votes.push({
      id: 'research_ev',
      name: 'Pesquisa Promovida & Árbitro EV Deriv',
      shortName: 'Payout & EV',
      vote,
      confidence: Math.round(confidence),
      baseWeight,
      adaptiveMultiplier,
      effectiveWeight: Number((baseWeight * adaptiveMultiplier).toFixed(3)),
      score: vote === 'neutral' ? 0 : Math.round(confidence),
      status,
      championTag,
      rationale,
    });
  }

  // ---------------------------------------------------------------------------
  // CONSOLIDAÇÃO DO CONSENSO PONDERADO & DESEMPATE COMPETITIVO
  // ---------------------------------------------------------------------------
  let risePower = 0;
  let fallPower = 0;
  let totalWeightAll = 0;
  let riseCount = 0;
  let fallCount = 0;
  const hardVetoVote = votes.find((v) => v.status === 'veto') ?? null;

  for (const v of votes) {
    totalWeightAll += v.effectiveWeight;
    if (v.vote === 'rise') {
      risePower += v.effectiveWeight * v.confidence;
      riseCount += 1;
    } else if (v.vote === 'fall') {
      fallPower += v.effectiveWeight * v.confidence;
      fallCount += 1;
    }
  }

  let winningDir: ArenaVoteDirection = 'neutral';
  let quorumCount = 0;
  let consensusPct = 0;

  if (risePower > fallPower && riseCount > 0) {
    winningDir = 'rise';
    quorumCount = riseCount;
    const netPower = Math.max(0, risePower - fallPower * 0.65);
    consensusPct = clamp(Math.round(netPower / Math.max(0.01, totalWeightAll)), 0, 96);
  } else if (fallPower > risePower && fallCount > 0) {
    winningDir = 'fall';
    quorumCount = fallCount;
    const netPower = Math.max(0, fallPower - risePower * 0.65);
    consensusPct = clamp(Math.round(netPower / Math.max(0.01, totalWeightAll)), 0, 96);
  }

  const agreeingVotes = votes.filter((v) => v.vote === winningDir && winningDir !== 'neutral');
  const winningEngineVote =
    agreeingVotes.length > 0
      ? agreeingVotes.reduce((a, b) =>
          b.effectiveWeight * b.confidence > a.effectiveWeight * a.confidence ? b : a
        )
      : null;

  // Constrói o ExecutionPlan final unificado com o veredito da Arena
  const executionPlan = buildExecutionPlan({
    symbol,
    signal:
      winningDir !== 'neutral'
        ? {
            direction: winningDir,
            confidence: Math.max(consensusPct, winningEngineVote?.confidence ?? consensusPct),
            strategyName:
              backtestChampion?.strategyLabel ||
              winningEngineVote?.championTag ||
              'Consenso Auto-Arena',
            recommendedDurationSec: activeStrikeZone?.duration,
          }
        : null,
    micro,
    capabilities,
    risk,
    scalp,
    promotedEdge,
  });

  // Veredito final
  let verdict: ArenaRoundResult['verdict'] = 'WAIT';
  let verdictReason = 'Aguardando alinhamento entre os motores.';

  if (hardVetoVote) {
    verdict = 'VETO';
    verdictReason = `${hardVetoVote.shortName} vetou: ${hardVetoVote.rationale}`;
  } else if (winningDir === 'neutral' || quorumCount < arenaConfig.minQuorum) {
    verdict = 'WAIT';
    verdictReason = `Quórum insuficiente (${quorumCount}/${arenaConfig.minQuorum} motores alinhados).`;
  } else if (consensusPct < arenaConfig.minConsensusPct) {
    verdict = 'WAIT';
    verdictReason = `Consenso em ${consensusPct}% (mínimo configurado: ${arenaConfig.minConsensusPct}%).`;
  } else {
    verdict = 'EXECUTE';
    verdictReason = `Consenso ${consensusPct}% (${quorumCount}/5 motores) em ${winningDir === 'rise' ? 'ALTA' : 'QUEDA'} · ${executionPlan.contractType} ${executionPlan.horizonLabel}.`;
  }

  return {
    roundId: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toLocaleTimeString('pt-BR'),
    symbol,
    direction: winningDir,
    consensusPct,
    quorumCount,
    activeVoters: riseCount + fallCount,
    verdict,
    verdictReason,
    winningEngine: winningEngineVote?.id ?? null,
    championStrategyLabel: backtestChampion?.strategyLabel ?? winningEngineVote?.championTag ?? null,
    recommendedAsset: topCandidate,
    votes,
    executionPlan,
    liveQuote,
  };
}
