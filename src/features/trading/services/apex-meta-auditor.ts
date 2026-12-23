// /src/features/trading/services/apex-meta-auditor.ts
import type { TickData } from '@/lib/types';
import {
  APEX_DESK_RELEASE_NAME,
  APEX_DESK_VERSION,
  analyzeMicrostructure,
  computeLag1Autocorr,
  computeVarianceRatio,
  computeWilsonLowerBound,
  runApexTickBacktest,
  sanitizeContiguousTickSegment,
  type ApexAdaptiveOffsets,
  type ApexDirectionToggle,
  type ApexDroughtRelaxationState,
  type ApexHftConfig,
  type ApexSessionStats,
  type ApexStrategyToggle,
  type ApexVetoCode,
  type MicrostructureSnapshot,
} from '@/features/trading/services/apex-hft-engine';
import {
  clampAdaptiveOffsets,
  computeOneSidedBinomialPValue,
  getEffectiveThresholds,
  normalizeLearningProfile,
  type ApexAssetLearningProfile,
  type ApexAutopsyRecord,
  type ApexProfitLossDiagnosticReport,
} from '@/features/trading/services/apex-adaptive-engine';

export type ApexRegimeShiftSeverity = 'STABLE' | 'TRANSITION' | 'SHIFT_DETECTED';

export type ApexRegimeShiftType =
  | 'NONE'
  | 'TREND_BREAKOUT'
  | 'REVERSION_FLIP'
  | 'VOL_REGIME_JUMP'
  | 'VOL_REGIME_COLLAPSE'
  | 'EDGE_DECAY_FAST';

export type ApexRegimeShiftAction =
  | 'NONE'
  | 'RECALIBRATE_TICKS'
  | 'DEFENSIVE_STAKE'
  | 'TEST_STRATEGY_SWITCH';

export interface ApexRegimeShiftState {
  symbol: string;
  severity: ApexRegimeShiftSeverity;
  shiftType: ApexRegimeShiftType;
  confidence: number; // 0..1
  summary: string;
  recommendedAction: ApexRegimeShiftAction;
  detectedAt: string;
  metrics: {
    baseVr4: number;
    recentVr4: number;
    deltaVr4: number;
    volExpansionRatio: number;
    baseLag1: number;
    recentLag1: number;
    recentLiveWins: number;
    recentLiveTotal: number;
    pageHinkleyScore: number;
  };
}

export interface ApexWinningFingerprintMemory {
  winCount: number;
  avgWinAbsZ: number;
  avgWinAbsOfi: number;
  avgWinVolRatio: number;
  avgWinVr4: number;
  dominantStrategy: 'SNAPBACK_REVERSION' | 'IMPULSE_CONTINUATION' | 'MIXED';
}

export interface ApexSliceStat {
  key: string;
  label: string;
  wins: number;
  losses: number;
  total: number;
  winRate: number;
  wilsonLower95: number;
  pnl: number;
  avgStake: number;
}

export interface ApexStarvationAlert {
  symbol: string;
  totalVetoes: number;
  liveTrades: number;
  topVetoCode: ApexVetoCode | 'NONE';
  topVetoCount: number;
  topVetoShare: number;
  droughtFactor: number;
  diagnosis: string;
}

export type ApexMetaProposalKind =
  | 'RELAX_STARVED_OFFSET'
  | 'TIGHTEN_BLEEDING_OFFSET'
  | 'DISABLE_BLEEDING_DIRECTION'
  | 'ENABLE_TREND_IMPULSE_CANDIDATE'
  | 'DISABLE_IMPULSE_ON_REVERSION'
  | 'NORMALIZE_WINNING_OFFSETS'
  | 'TRIGGER_REGIME_RECALIBRATION'
  | 'SWAP_DEAD_ASSET';

export type ApexMetaProposalStatus = 'PROPOSED' | 'APPLIED' | 'REJECTED_OOS' | 'ADVISORY';

export interface ApexMetaAuditProposal {
  id: string;
  symbol: string;
  kind: ApexMetaProposalKind;
  title: string;
  evidence: string;
  status: ApexMetaProposalStatus;
  validationSummary?: string;
  offsetDelta?: Partial<ApexAdaptiveOffsets>;
  strategyTogglePatch?: Partial<ApexStrategyToggle>;
  directionTogglePatch?: Partial<ApexDirectionToggle>;
  requestRecalibration?: boolean;
  swapReplacementSymbol?: string;
}

export interface ApexCrossAssetSliceMatrix {
  byStrategy: ApexSliceStat[];
  byDirection: ApexSliceStat[];
  byZBand: ApexSliceStat[];
  byOfiBand: ApexSliceStat[];
  byVolBand: ApexSliceStat[];
  byEvBand: ApexSliceStat[];
  byStakeBand: ApexSliceStat[];
  byPrimaryCause: ApexSliceStat[];
}

export interface ApexMetaAuditReport {
  id: string;
  timestamp: string;
  trigger: 'AUTO_BLOCK' | 'REGIME_SHIFT' | 'STARVATION' | 'MANUAL';
  healthScore: number; // 0..100
  liveTradesAnalyzed: number;
  replayTradesAnalyzed: number;
  liveWinRate: number;
  liveWilson95: number;
  liveNetPnL: number;
  summary: string;
  keyFindings: string[];
  starvationAlerts: ApexStarvationAlert[];
  regimeShifts: ApexRegimeShiftState[];
  slices: ApexCrossAssetSliceMatrix;
  proposals: ApexMetaAuditProposal[];
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeStd(values: number[]): number {
  if (values.length < 2) return 0;
  let mean = 0;
  for (let i = 0; i < values.length; i++) mean += values[i];
  mean /= values.length;
  let ss = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - mean;
    ss += d * d;
  }
  return Math.sqrt(ss / (values.length - 1));
}

/**
 * Calcula a memória de assinatura vencedora (centro empírico de |Z|, |OFI|, Vol e VR4 das vitórias)
 * para que cada ativo saiba qual assinatura microestrutural realmente funciona nele.
 */
export function computeWinningFingerprintMemory(
  autopsies: ApexAutopsyRecord[]
): ApexWinningFingerprintMemory {
  const wins = autopsies.filter((a) => a.outcome === 'WON' && a.fingerprint);
  if (wins.length === 0) {
    return {
      winCount: 0,
      avgWinAbsZ: 0,
      avgWinAbsOfi: 0,
      avgWinVolRatio: 0,
      avgWinVr4: 0,
      dominantStrategy: 'MIXED',
    };
  }
  let sumZ = 0;
  let sumOfi = 0;
  let sumVol = 0;
  let sumVr4 = 0;
  let sbCount = 0;
  let impCount = 0;
  for (const w of wins) {
    sumZ += Math.abs(w.fingerprint.zStretch);
    sumOfi += Math.abs(w.fingerprint.ofiScore);
    sumVol += w.fingerprint.volRatio;
    sumVr4 += w.fingerprint.vr4;
    if (w.strategy === 'SNAPBACK_REVERSION') sbCount += 1;
    else impCount += 1;
  }
  const n = wins.length;
  return {
    winCount: n,
    avgWinAbsZ: Number((sumZ / n).toFixed(3)),
    avgWinAbsOfi: Number((sumOfi / n).toFixed(3)),
    avgWinVolRatio: Number((sumVol / n).toFixed(3)),
    avgWinVr4: Number((sumVr4 / n).toFixed(3)),
    dominantStrategy:
      sbCount > impCount * 1.5
        ? 'SNAPBACK_REVERSION'
        : impCount > sbCount * 1.5
          ? 'IMPULSE_CONTINUATION'
          : 'MIXED',
  };
}

/**
 * Detector Rápido de Mudança de Regime por Ativo (Two-Window Structural Break + Mini Page-Hinkley):
 * Detecta quebras de estrutura na série de ticks (VR4/Vol/ρ1) OU deterioração precoce em 4–8 trades ao vivo,
 * muito antes do limiar clássico de 12 trades do drift estatístico.
 */
export function detectFastRegimeShift(
  symbol: string,
  ticks: TickData[],
  recentAutopsies: ApexAutopsyRecord[],
  breakevenWinRate = 0.535
): ApexRegimeShiftState {
  const nowIso = new Date().toISOString();
  const clean = sanitizeContiguousTickSegment(ticks, 160);

  let baseVr4 = 1;
  let recentVr4 = 1;
  let deltaVr4 = 0;
  let volExpansionRatio = 1;
  let baseLag1 = 0;
  let recentLag1 = 0;

  // Janela anti-ruído (Rodada 6): 45+ ticks recentes vs 45+ ticks base (reduz falsos REVERSION_FLIP em série curta)
  if (clean.length >= 90) {
    const returns: number[] = [];
    for (let i = 1; i < clean.length; i++) {
      returns.push(Math.log(clean[i].price / clean[i - 1].price));
    }
    const splitIdx = Math.max(44, returns.length - 45);
    const baseReturns = returns.slice(0, splitIdx);
    const recentReturns = returns.slice(splitIdx);

    baseVr4 = computeVarianceRatio(baseReturns, 4);
    recentVr4 = computeVarianceRatio(recentReturns, 4);
    deltaVr4 = Number((recentVr4 - baseVr4).toFixed(3));
    baseLag1 = computeLag1Autocorr(baseReturns);
    recentLag1 = computeLag1Autocorr(recentReturns);

    const baseStd = computeStd(baseReturns);
    const recentStd = computeStd(recentReturns);
    volExpansionRatio =
      baseStd > 1e-12 ? Number(clamp(recentStd / baseStd, 0.2, 5).toFixed(3)) : 1;
  }

  // Mini Page-Hinkley nos últimos 4..8 trades LIVE resolvidos (detecção rápida de quebra de edge)
  const recentLive = recentAutopsies
    .filter((a) => a.source === 'LIVE' && a.outcome !== 'DRAW')
    .slice(0, 8);
  const recentLiveTotal = recentLive.length;
  const recentLiveWins = recentLive.filter((a) => a.outcome === 'WON').length;

  let phScore = 0;
  let consecutiveRecentLosses = 0;
  for (let i = 0; i < recentLive.length; i++) {
    const won = recentLive[i].outcome === 'WON' ? 1 : 0;
    if (i === consecutiveRecentLosses && won === 0) {
      consecutiveRecentLosses += 1;
    }
    // Acumula déficit em relação ao breakeven com margem de tolerância 0.04
    phScore = Math.max(0, phScore + (breakevenWinRate - won - 0.04));
  }
  phScore = Number(phScore.toFixed(3));

  let severity: ApexRegimeShiftSeverity = 'STABLE';
  let shiftType: ApexRegimeShiftType = 'NONE';
  let confidence = 0;
  let summary = `Regime estrutural estável (VR4 ${baseVr4.toFixed(2)} → ${recentVr4.toFixed(2)}, Vol ${volExpansionRatio.toFixed(2)}x).`;
  let recommendedAction: ApexRegimeShiftAction = 'NONE';

  // Prioridade 1: Quebra rápida de performance ao vivo (4+ trades com forte déficit ou 3 perdas seguidas)
  if (
    (recentLiveTotal >= 4 && recentLiveWins / recentLiveTotal <= 0.25 && phScore >= 1.25) ||
    (consecutiveRecentLosses >= 3 && recentLiveTotal >= 4 && phScore >= 1.35)
  ) {
    severity = 'SHIFT_DETECTED';
    shiftType = 'EDGE_DECAY_FAST';
    confidence = Number(clamp(0.62 + (phScore - 1.2) * 0.22, 0.62, 0.96).toFixed(2));
    summary = `Queda rápida de edge ao vivo (${recentLiveWins}/${recentLiveTotal} recentes · PH=${phScore.toFixed(2)}). Recalibragem em Ticks recomendada.`;
    recommendedAction = 'RECALIBRATE_TICKS';
  } else if (deltaVr4 >= 0.34 && recentVr4 >= 1.15 && baseVr4 <= 0.96) {
    severity = 'SHIFT_DETECTED';
    shiftType = 'TREND_BREAKOUT';
    confidence = Number(clamp(0.6 + (deltaVr4 - 0.34) * 0.65, 0.6, 0.95).toFixed(2));
    summary = `Ruptura sustentada para persistência direcional (VR4 saltou ${baseVr4.toFixed(2)} → ${recentVr4.toFixed(2)}). Avaliar Impulso ou recalibrar.`;
    recommendedAction = 'TEST_STRATEGY_SWITCH';
  } else if (deltaVr4 <= -0.34 && recentVr4 <= 0.8 && baseVr4 >= 1.06 && recentLag1 <= -0.08) {
    severity = 'SHIFT_DETECTED';
    shiftType = 'REVERSION_FLIP';
    confidence = Number(clamp(0.6 + (Math.abs(deltaVr4) - 0.34) * 0.65, 0.6, 0.95).toFixed(2));
    summary = `Virada estrutural para regime elástico reversivo (VR4 ${baseVr4.toFixed(2)} → ${recentVr4.toFixed(2)}, ρ1=${recentLag1.toFixed(2)}). Favorece Snapback.`;
    recommendedAction = 'RECALIBRATE_TICKS';
  } else if (volExpansionRatio >= 1.85) {
    severity = 'SHIFT_DETECTED';
    shiftType = 'VOL_REGIME_JUMP';
    confidence = Number(clamp(0.62 + (volExpansionRatio - 1.85) * 0.25, 0.62, 0.95).toFixed(2));
    summary = `Salto abrupto de volatilidade (${volExpansionRatio.toFixed(2)}x vs base). Proteger stake e recalibrar.`;
    recommendedAction = 'DEFENSIVE_STAKE';
  } else if (volExpansionRatio <= 0.5 && clean.length >= 90) {
    severity = 'TRANSITION';
    shiftType = 'VOL_REGIME_COLLAPSE';
    confidence = Number(clamp(0.55 + (0.5 - volExpansionRatio) * 0.9, 0.55, 0.88).toFixed(2));
    summary = `Compressão súbita de volatilidade (${volExpansionRatio.toFixed(2)}x vs base). Aguardando retomada de amplitude.`;
    recommendedAction = 'NONE';
  } else if (Math.abs(deltaVr4) >= 0.22 || (recentLiveTotal >= 4 && phScore >= 0.9)) {
    severity = 'TRANSITION';
    shiftType =
      recentLiveTotal >= 4 && phScore >= 0.9
        ? 'EDGE_DECAY_FAST'
        : deltaVr4 > 0
          ? 'TREND_BREAKOUT'
          : 'REVERSION_FLIP';
    confidence = 0.45;
    summary = `Transição moderada de microestrutura (ΔVR4=${deltaVr4 >= 0 ? '+' : ''}${deltaVr4.toFixed(2)}, Vol=${volExpansionRatio.toFixed(2)}x).`;
    recommendedAction = 'NONE';
  }

  return {
    symbol,
    severity,
    shiftType,
    confidence,
    summary,
    recommendedAction,
    detectedAt: nowIso,
    metrics: {
      baseVr4,
      recentVr4,
      deltaVr4,
      volExpansionRatio,
      baseLag1,
      recentLag1,
      recentLiveWins,
      recentLiveTotal,
      pageHinkleyScore: phScore,
    },
  };
}

function buildSliceArray(
  items: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }>
): ApexSliceStat[] {
  const map = new Map<
    string,
    { key: string; label: string; wins: number; losses: number; pnl: number; stakeSum: number }
  >();
  for (const item of items) {
    const curr = map.get(item.key) ?? {
      key: item.key,
      label: item.label,
      wins: 0,
      losses: 0,
      pnl: 0,
      stakeSum: 0,
    };
    if (item.won) curr.wins += 1;
    else curr.losses += 1;
    curr.pnl += item.pnl;
    curr.stakeSum += item.stake;
    map.set(item.key, curr);
  }
  return Array.from(map.values()).map((b) => {
    const total = b.wins + b.losses;
    return {
      key: b.key,
      label: b.label,
      wins: b.wins,
      losses: b.losses,
      total,
      winRate: total > 0 ? Number((b.wins / total).toFixed(4)) : 0,
      wilsonLower95: Number(computeWilsonLowerBound(b.wins, total).toFixed(4)),
      pnl: Number(b.pnl.toFixed(2)),
      avgStake: total > 0 ? Number((b.stakeSum / total).toFixed(2)) : 0,
    };
  });
}

/**
 * Constroi a matriz fina multi-dimensional das autópsias LIVE (ou ALL quando não há LIVE suficiente),
 * exatamente no formato que usamos para dissecar relatórios pós-mortem.
 */
export function buildCrossAssetSliceMatrix(
  autopsies: ApexAutopsyRecord[],
  stakeLookupByAutopsyId?: Record<string, number>
): ApexCrossAssetSliceMatrix {
  const resolved = autopsies.filter((a) => a.outcome !== 'DRAW' && a.fingerprint);
  const inferStake = (a: ApexAutopsyRecord): number => {
    if (stakeLookupByAutopsyId && stakeLookupByAutopsyId[a.id] !== undefined) {
      return stakeLookupByAutopsyId[a.id];
    }
    if (a.outcome === 'LOST') return Math.max(0.35, Math.abs(a.pnl));
    return Math.max(0.35, Number((Math.abs(a.pnl) / 0.89).toFixed(2)));
  };

  const stratItems: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }> = [];
  const dirItems: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }> = [];
  const zItems: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }> = [];
  const ofiItems: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }> = [];
  const volItems: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }> = [];
  const evItems: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }> = [];
  const stakeItems: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }> = [];
  const causeItems: Array<{ key: string; label: string; won: boolean; pnl: number; stake: number }> = [];

  for (const a of resolved) {
    const won = a.outcome === 'WON';
    const stake = inferStake(a);
    const absZ = Math.abs(a.fingerprint.zStretch);
    const absOfi = Math.abs(a.fingerprint.ofiScore);
    const vol = a.fingerprint.volRatio;
    const ev = a.fingerprint.evAtEntry;

    stratItems.push({
      key: a.strategy,
      label: a.strategy === 'SNAPBACK_REVERSION' ? 'Snapback Reversivo' : 'Continuação de Impulso',
      won,
      pnl: a.pnl,
      stake,
    });
    dirItems.push({ key: a.direction, label: a.direction, won, pnl: a.pnl, stake });

    const zKey =
      absZ < 1.92
        ? 'z_lt_1.92'
        : absZ < 2.25
          ? 'z_1.92_2.25'
          : absZ < 2.4
            ? 'z_2.25_2.40'
            : 'z_gte_2.40';
    const zLabel =
      absZ < 1.92
        ? '|Z| < 1.92σ'
        : absZ < 2.25
          ? '1.92–2.25σ (Sweet Spot)'
          : absZ < 2.4
            ? '2.25–2.40σ (Borda Alta)'
            : '|Z| >= 2.40σ (Ruptura)';
    zItems.push({ key: zKey, label: zLabel, won, pnl: a.pnl, stake });

    const ofiKey =
      absOfi < 0.2
        ? 'ofi_lt_0.20'
        : absOfi < 0.38
          ? 'ofi_0.20_0.38'
          : absOfi < 0.55
            ? 'ofi_0.38_0.55'
            : 'ofi_gte_0.55';
    const ofiLabel =
      absOfi < 0.2
        ? '|OFI| < 0.20 (Ruído)'
        : absOfi < 0.38
          ? '0.20–0.38 (Sweet Spot)'
          : absOfi < 0.55
            ? '0.38–0.55'
            : '|OFI| >= 0.55';
    ofiItems.push({ key: ofiKey, label: ofiLabel, won, pnl: a.pnl, stake });

    const volKey =
      vol < 0.9 ? 'vol_lt_0.90' : vol < 1.35 ? 'vol_0.90_1.35' : vol < 1.58 ? 'vol_1.35_1.58' : 'vol_gte_1.58';
    const volLabel =
      vol < 0.9
        ? 'Vol < 0.90x'
        : vol < 1.35
          ? '0.90–1.35x'
          : vol < 1.58
            ? '1.35–1.58x'
            : 'Vol >= 1.58x';
    volItems.push({ key: volKey, label: volLabel, won, pnl: a.pnl, stake });

    const evKey = ev < 0.015 ? 'ev_lt_1.5' : ev < 0.03 ? 'ev_1.5_3.0' : 'ev_gte_3.0';
    const evLabel = ev < 0.015 ? 'EV < 1.5%' : ev < 0.03 ? 'EV 1.5–3.0%' : 'EV >= 3.0%';
    evItems.push({ key: evKey, label: evLabel, won, pnl: a.pnl, stake });

    const stakeKey = stake <= 1.05 ? 'stake_le_1' : stake <= 1.55 ? 'stake_1_1.5' : 'stake_gt_1.5';
    const stakeLabel = stake <= 1.05 ? 'Stake <= $1.00' : stake <= 1.55 ? 'Stake $1.01–$1.50' : 'Stake > $1.50';
    stakeItems.push({ key: stakeKey, label: stakeLabel, won, pnl: a.pnl, stake });

    causeItems.push({
      key: a.primaryCauseId,
      label: a.primaryCauseLabel,
      won,
      pnl: a.pnl,
      stake,
    });
  }

  return {
    byStrategy: buildSliceArray(stratItems),
    byDirection: buildSliceArray(dirItems),
    byZBand: buildSliceArray(zItems),
    byOfiBand: buildSliceArray(ofiItems),
    byVolBand: buildSliceArray(volItems),
    byEvBand: buildSliceArray(evItems),
    byStakeBand: buildSliceArray(stakeItems),
    byPrimaryCause: buildSliceArray(causeItems).sort((a, b) => a.pnl - b.pnl),
  };
}

/**
 * Valida uma proposta de ajuste do Meta-Auditor nos últimos 40% da série de ticks (OOS rápido),
 * garantindo que o sistema só auto-promova mudanças que não destruam a expectativa fora da amostra.
 */
export function validateMetaProposalOnTicks(
  symbol: string,
  ticks: TickData[],
  config: ApexHftConfig,
  currentProfile: ApexAssetLearningProfile,
  proposal: ApexMetaAuditProposal,
  payoutPctOverride?: number
): { accepted: boolean; summary: string } {
  const clean = ticks.filter((t) => Number.isFinite(t.price) && t.price > 0);
  if (proposal.kind === 'SWAP_DEAD_ASSET') {
    return {
      accepted: Boolean(proposal.swapReplacementSymbol),
      summary: proposal.swapReplacementSymbol
        ? `Rodízio aprovado: substituir ativo ruidoso ${symbol} por ${proposal.swapReplacementSymbol}.`
        : 'Nenhum substituto elegível disponível no radar/scanner.',
    };
  }
  if (clean.length < 140) {
    // Sem série longa de ticks para replay OOS: aceita apenas ajustes conservadores de alívio de seca ou aperto por perda real
    const safeWithoutReplay =
      proposal.kind === 'RELAX_STARVED_OFFSET' ||
      proposal.kind === 'TIGHTEN_BLEEDING_OFFSET' ||
      proposal.kind === 'NORMALIZE_WINNING_OFFSETS' ||
      proposal.kind === 'DISABLE_BLEEDING_DIRECTION' ||
      proposal.kind === 'DISABLE_IMPULSE_ON_REVERSION';
    return {
      accepted: safeWithoutReplay,
      summary: safeWithoutReplay
        ? 'Aplicado dentro dos guardrails (amostra de ticks em aquecimento).'
        : 'Aguardando >= 140 ticks para validação OOS.',
    };
  }

  // v7.0: Janela OOS adaptada ao warmup de 80 ticks do backtest (evita fatia vazia de 28 barras!)
  // - Com buffer profundo (>= 300 ticks): usa últimos 50% (150–600 ticks -> 70–520 barras reais!)
  // - Com buffer médio (140–299 ticks): usa a série completa (60–219 barras simuladas após warmup)
  const oosTicks =
    clean.length >= 300 ? clean.slice(Math.floor(clean.length * 0.5)) : clean;
  const candidateOffsets = proposal.offsetDelta
    ? clampAdaptiveOffsets({
        ofiMinOffset: currentProfile.offsets.ofiMinOffset + (proposal.offsetDelta.ofiMinOffset ?? 0),
        zTrendMinOffset:
          currentProfile.offsets.zTrendMinOffset + (proposal.offsetDelta.zTrendMinOffset ?? 0),
        zTrendMaxOffset:
          currentProfile.offsets.zTrendMaxOffset + (proposal.offsetDelta.zTrendMaxOffset ?? 0),
        zRevertMinOffset:
          currentProfile.offsets.zRevertMinOffset + (proposal.offsetDelta.zRevertMinOffset ?? 0),
        volRatioMaxOffset:
          currentProfile.offsets.volRatioMaxOffset + (proposal.offsetDelta.volRatioMaxOffset ?? 0),
        vrEdgeMinOffset:
          currentProfile.offsets.vrEdgeMinOffset + (proposal.offsetDelta.vrEdgeMinOffset ?? 0),
      })
    : currentProfile.offsets;

  const candidateStrategies: ApexStrategyToggle = {
    ...currentProfile.enabledStrategies,
    ...(proposal.strategyTogglePatch ?? {}),
  };
  const candidateDirections: ApexDirectionToggle = {
    ...(currentProfile.enabledDirections ?? { CALL: true, PUT: true }),
    ...(proposal.directionTogglePatch ?? {}),
  };

  const baseBt = runApexTickBacktest(symbol, oosTicks, config, 500, currentProfile.offsets, {
    enabledStrategies: currentProfile.enabledStrategies,
    enabledDirections: currentProfile.enabledDirections,
    payoutPctOverride,
  });
  const candBt = runApexTickBacktest(symbol, oosTicks, config, 500, candidateOffsets, {
    enabledStrategies: candidateStrategies,
    enabledDirections: candidateDirections,
    payoutPctOverride,
  });

  if (proposal.kind === 'RELAX_STARVED_OFFSET') {
    const unlocksFlow = candBt.totalTrades >= baseBt.totalTrades;
    const noSevereDegradation =
      candBt.totalTrades === 0 || candBt.expectancyPerTrade >= baseBt.expectancyPerTrade - 0.12;
    const accepted = unlocksFlow && noSevereDegradation;
    return {
      accepted,
      summary: accepted
        ? `OOS rápido (${oosTicks.length}t): ${baseBt.totalTrades} → ${candBt.totalTrades} trades (WR ${(candBt.winRate * 100).toFixed(0)}%, Exp ${candBt.expectancyPerTrade >= 0 ? '+' : ''}$${candBt.expectancyPerTrade.toFixed(2)}). Aprovado.`
        : `Rejeitado no OOS rápido: degradou expectativa ($${baseBt.expectancyPerTrade.toFixed(2)} → $${candBt.expectancyPerTrade.toFixed(2)}).`,
    };
  }

  if (proposal.kind === 'ENABLE_TREND_IMPULSE_CANDIDATE') {
    const addedTrades = candBt.totalTrades - baseBt.totalTrades;
    const accepted =
      (addedTrades >= 2 || candBt.totalTrades >= 2) &&
      candBt.netPnL > baseBt.netPnL + 0.01 &&
      candBt.winRate >= candBt.breakevenWinRate - 0.01;
    return {
      accepted,
      summary: accepted
        ? `Impulso validado no OOS (${oosTicks.length}t: ${candBt.wins}/${candBt.totalTrades}, +${addedTrades}t, P&L +$${candBt.netPnL.toFixed(2)} vs $${baseBt.netPnL.toFixed(2)}).`
        : `Impulso rejeitado no OOS (${oosTicks.length}t: ${candBt.wins}/${candBt.totalTrades}, P&L $${candBt.netPnL.toFixed(2)} vs $${baseBt.netPnL.toFixed(2)}). Mantido desligado.`,
    };
  }

  if (proposal.kind === 'DISABLE_IMPULSE_ON_REVERSION') {
    const accepted = candBt.totalTrades === 0 || candBt.netPnL >= baseBt.netPnL - 0.05;
    return {
      accepted,
      summary: accepted
        ? `Desativação de Impulso validada no OOS (${oosTicks.length}t: P&L $${candBt.netPnL.toFixed(2)} vs $${baseBt.netPnL.toFixed(2)}).`
        : `Impulso preservado no OOS (P&L cairia de $${baseBt.netPnL.toFixed(2)} para $${candBt.netPnL.toFixed(2)}).`,
    };
  }

  // Para apertos de sangramento, bloqueio de direção ou normalização por vitórias:
  // aceita se expectativa OOS melhorar ou permanecer dentro da margem (-$0.05/trade)
  const accepted =
    candBt.totalTrades === 0
      ? proposal.kind === 'TIGHTEN_BLEEDING_OFFSET' || proposal.kind === 'DISABLE_BLEEDING_DIRECTION'
      : candBt.expectancyPerTrade >= baseBt.expectancyPerTrade - 0.05;

  return {
    accepted,
    summary: accepted
      ? `OOS rápido validado (${oosTicks.length}t: ${candBt.wins}/${candBt.totalTrades}, Exp $${candBt.expectancyPerTrade.toFixed(2)} vs base $${baseBt.expectancyPerTrade.toFixed(2)}).`
      : `Rejeitado no OOS rápido (Exp caiu $${baseBt.expectancyPerTrade.toFixed(2)} → $${candBt.expectancyPerTrade.toFixed(2)}).`,
  };
}

export interface RunAutonomousMetaAuditInput {
  trigger: ApexMetaAuditReport['trigger'];
  symbols: string[];
  profilesBySymbol: Record<string, ApexAssetLearningProfile>;
  vetoFunnelBySymbol: Record<string, Partial<Record<ApexVetoCode, number>>>;
  droughtStateBySymbol: Record<string, ApexDroughtRelaxationState>;
  regimeShiftBySymbol: Record<string, ApexRegimeShiftState>;
  ticksBySymbol: Record<string, TickData[]>;
  payoutPctBySymbol: Record<string, number | undefined>;
  config: ApexHftConfig;
  autoApplyEnabled: boolean;
  autoRotateDeadAssets?: boolean;
  replacementCandidates?: Array<{ symbol: string; rankingScore: number; portfolioScore: number }>;
  openSymbols?: string[];
  stakeLookupByAutopsyId?: Record<string, number>;
}

/**
 * Meta-Auditor Estatístico Autônomo (Cross-Asset):
 * Medita sobre todos os ativos monitorados, identifica gargalos de funil (overfitting/seca),
 * vazamentos por estratégia/direção/faixa de |Z|/|OFI|/Vol e quebras de regime,
 * valida propostas no OOS rápido e retorna ações concretas + diagnóstico executivo.
 */
export function runAutonomousMetaAudit(input: RunAutonomousMetaAuditInput): ApexMetaAuditReport {
  const timestamp = new Date().toISOString();
  const id = `meta_${Date.now()}`;

  const allLiveAutopsies: ApexAutopsyRecord[] = [];
  const allReplayAutopsies: ApexAutopsyRecord[] = [];
  const starvationAlerts: ApexStarvationAlert[] = [];
  const regimeShifts: ApexRegimeShiftState[] = [];
  const proposals: ApexMetaAuditProposal[] = [];
  const keyFindings: string[] = [];

  const openSymbolsSet = new Set(input.openSymbols ?? []);
  const activeSymbolsSet = new Set(input.symbols);
  let swapProposedThisCycle = false;
  const availableReplacements = (input.replacementCandidates ?? []).filter(
    (c) => !activeSymbolsSet.has(c.symbol) && !/^(BOOM|CRASH)/i.test(c.symbol)
  );

  for (const sym of input.symbols) {
    const profile = normalizeLearningProfile(sym, input.profilesBySymbol[sym]);
    const live = profile.recentAutopsies.filter((a) => a.source === 'LIVE');
    const replay = profile.recentAutopsies.filter((a) => a.source !== 'LIVE');
    allLiveAutopsies.push(...live);
    allReplayAutopsies.push(...replay);

    const shift = input.regimeShiftBySymbol[sym];
    if (shift && shift.severity !== 'STABLE') {
      regimeShifts.push(shift);
    }

    // 1) Checagem de funil estrangulado (seca / overfitting de filtros) e ativos mortos/ruidosos
    const funnel = input.vetoFunnelBySymbol[sym] ?? {};
    let totalVetoes = 0;
    let topVetoCode: ApexVetoCode | 'NONE' = 'NONE';
    let topVetoCount = 0;
    for (const [code, count] of Object.entries(funnel)) {
      const c = count ?? 0;
      totalVetoes += c;
      if (c > topVetoCount) {
        topVetoCount = c;
        topVetoCode = code as ApexVetoCode;
      }
    }
    const drought = input.droughtStateBySymbol[sym];
    const isAsymmetricPayoutSymbol =
      (input.payoutPctBySymbol[sym] !== undefined &&
        (input.payoutPctBySymbol[sym]! < 65 || input.payoutPctBySymbol[sym]! > 115)) ||
      /^(BOOM|CRASH)/i.test(sym);

    // 1b) Auto-Rodízio de ativo morto/ruidoso (v8.0): >= 350 vetos, 0 trades LIVE e >= 45% REGIME_NOISE ou >= 75% seca estrutural
    const noiseShare = totalVetoes > 0 ? (funnel.REGIME_NOISE ?? 0) / totalVetoes : 0;
    const starvationShare =
      totalVetoes > 0
        ? ((funnel.REGIME_NOISE ?? 0) +
            (funnel.NO_EXHAUSTION ?? 0) +
            (funnel.OFI_WEAK ?? 0) +
            (funnel.VOL_COMPRESSED ?? 0)) /
          totalVetoes
        : 0;
    if (
      !swapProposedThisCycle &&
      !isAsymmetricPayoutSymbol &&
      !openSymbolsSet.has(sym) &&
      totalVetoes >= 350 &&
      live.length === 0 &&
      (noiseShare >= 0.45 || starvationShare >= 0.75) &&
      availableReplacements.length > 0
    ) {
      const replacement = availableReplacements[0];
      swapProposedThisCycle = true;
      proposals.push({
        id: `${id}_swap_${sym}`,
        symbol: sym,
        kind: 'SWAP_DEAD_ASSET',
        title: `Rodízio automático: ${sym} → ${replacement.symbol}`,
        evidence: `${sym} acumulou ${totalVetoes} vetos com 0 trades (${Math.round(noiseShare * 100)}% REGIME_NOISE · ${Math.round(starvationShare * 100)}% seca). Substituto ${replacement.symbol} tem score ${replacement.portfolioScore}.`,
        status: 'PROPOSED',
        swapReplacementSymbol: replacement.symbol,
      });
    }

    if (totalVetoes >= 90 && live.length === 0 && !isAsymmetricPayoutSymbol) {
      const share = totalVetoes > 0 ? Number((topVetoCount / totalVetoes).toFixed(3)) : 0;
      const diag =
        topVetoCode === 'NO_EXHAUSTION'
          ? `Funil estreito: ${topVetoCount} vetos sem exaustão (|Z| fora da banda elástica em ${sym}).`
          : topVetoCode === 'OFI_WEAK'
            ? `Funil estreito: ${topVetoCount} vetos por |OFI| fraco em ${sym}.`
            : topVetoCode === 'LOW_EV'
              ? `Funil estreito: ${topVetoCount} sinais barrados pelo piso de EV líquido em ${sym}.`
              : `Ativo sem trades após ${totalVetoes} vetos (principal: ${topVetoCode}).`;
      starvationAlerts.push({
        symbol: sym,
        totalVetoes,
        liveTrades: live.length,
        topVetoCode,
        topVetoCount,
        topVetoShare: share,
        droughtFactor: drought?.factor ?? 0,
        diagnosis: diag,
      });

      // Propõe alívio cirúrgico de offset quando há estrangulamento claro de |Z| ou |OFI|
      if (
        (topVetoCode === 'NO_EXHAUSTION' || topVetoCode === 'OFI_WEAK') &&
        (profile.offsets.zRevertMinOffset > -0.06 || profile.offsets.ofiMinOffset > -0.04)
      ) {
        proposals.push({
          id: `${id}_starve_${sym}`,
          symbol: sym,
          kind: 'RELAX_STARVED_OFFSET',
          title: `Destravar funil de ${sym} (${topVetoCode})`,
          evidence: `${totalVetoes} vetos e 0 trades ao vivo (${Math.round(share * 100)}% em ${topVetoCode}).`,
          status: 'PROPOSED',
          offsetDelta:
            topVetoCode === 'NO_EXHAUSTION'
              ? { zRevertMinOffset: -0.04 }
              : { ofiMinOffset: -0.02, zRevertMinOffset: -0.03 },
        });
      }
    }

    // 2) Análise por ativo dos erros e acertos reais ao vivo
    const resolvedLive = live.filter((a) => a.outcome !== 'DRAW');
    const liveLosses = resolvedLive.filter((a) => a.outcome === 'LOST');
    const liveWins = resolvedLive.filter((a) => a.outcome === 'WON');

    // v8.1: só eleva zRevertMinOffset em perdas de exaustão CURTA (|Z| < 1.76), jamais expulsando do sweet spot [1.76, 2.25]!
    const shallowFalseExhaustionLosses = liveLosses.filter(
      (a) => a.primaryCauseId === 'FALSE_EXHAUSTION' && Math.abs(a.fingerprint.zStretch) < 1.76
    );
    if (shallowFalseExhaustionLosses.length >= 2 && profile.offsets.zRevertMinOffset < 0.14) {
      proposals.push({
        id: `${id}_fe_${sym}`,
        symbol: sym,
        kind: 'TIGHTEN_BLEEDING_OFFSET',
        title: `Ajustar piso |Z| de Snapback em ${sym}`,
        evidence: `${shallowFalseExhaustionLosses.length} perdas ao vivo por Falsa Exaustão curta (|Z| < 1.76σ) em ${sym}.`,
        status: 'PROPOSED',
        offsetDelta: { zRevertMinOffset: 0.03 },
      });
    }

    const volLosses = liveLosses.filter((a) => a.primaryCauseId === 'VOL_EXPANSION');
    if (volLosses.length >= 2 && profile.offsets.volRatioMaxOffset > -0.25) {
      proposals.push({
        id: `${id}_vol_${sym}`,
        symbol: sym,
        kind: 'TIGHTEN_BLEEDING_OFFSET',
        title: `Reduzir teto Vol-of-Vol em ${sym}`,
        evidence: `${volLosses.length} perdas ao vivo por expansão de volatilidade em ${sym}.`,
        status: 'PROPOSED',
        offsetDelta: { volRatioMaxOffset: -0.06 },
      });
    }

    // Assimetria direcional CALL vs PUT comprovada no ativo
    for (const dir of ['CALL', 'PUT'] as const) {
      const dirTrades = resolvedLive.filter((a) => a.direction === dir);
      const oppDir = dir === 'CALL' ? 'PUT' : 'CALL';
      const oppTrades = resolvedLive.filter((a) => a.direction === oppDir);
      const dirWins = dirTrades.filter((a) => a.outcome === 'WON').length;
      const oppWins = oppTrades.filter((a) => a.outcome === 'WON').length;
      const isCurrentlyEnabled = (profile.enabledDirections ?? { CALL: true, PUT: true })[dir];
      if (
        isCurrentlyEnabled &&
        dirTrades.length >= 5 &&
        dirWins / dirTrades.length <= 0.25 &&
        oppTrades.length >= 3 &&
        oppWins / oppTrades.length >= 0.55
      ) {
        const pLoss = computeOneSidedBinomialPValue(dirTrades.length - dirWins, dirTrades.length, 0.47);
        if (pLoss <= 0.15) {
          proposals.push({
            id: `${id}_dir_${sym}_${dir}`,
            symbol: sym,
            kind: 'DISABLE_BLEEDING_DIRECTION',
            title: `Desativar ${dir} em ${sym} (assimetria comprovada)`,
            evidence: `${dir} em ${dirWins}/${dirTrades.length} (${Math.round((dirWins / dirTrades.length) * 100)}%) vs ${oppDir} em ${oppWins}/${oppTrades.length}.`,
            status: 'PROPOSED',
            directionTogglePatch: { [dir]: false },
          });
        }
      }
    }

    // Vitórias consistentes em ativo excessivamente travado -> normalização segura
    if (
      resolvedLive.length >= 4 &&
      liveWins.length / resolvedLive.length >= 0.65 &&
      (profile.offsets.zRevertMinOffset >= 0.06 || profile.offsets.ofiMinOffset >= 0.03)
    ) {
      proposals.push({
        id: `${id}_win_norm_${sym}`,
        symbol: sym,
        kind: 'NORMALIZE_WINNING_OFFSETS',
        title: `Consolidar ritmo vencedor em ${sym}`,
        evidence: `${liveWins.length}/${resolvedLive.length} (${Math.round((liveWins.length / resolvedLive.length) * 100)}%) ao vivo com offsets ainda travados.`,
        status: 'PROPOSED',
        offsetDelta: {
          zRevertMinOffset: profile.offsets.zRevertMinOffset > 0 ? -0.04 : 0,
          ofiMinOffset: profile.offsets.ofiMinOffset > 0 ? -0.015 : 0,
        },
      });
    }

    // Auto-Desativação de Impulso quando o regime vira para reversão OU Impulso sangra ao vivo (v7.0 Dual-Regime)
    const impulseLive = resolvedLive.filter((a) => a.strategy === 'IMPULSE_CONTINUATION');
    const impulseLiveWins = impulseLive.filter((a) => a.outcome === 'WON').length;
    const impulseBleeding =
      impulseLive.length >= 4 && impulseLiveWins / impulseLive.length <= 0.35;
    if (
      profile.enabledStrategies.IMPULSE_CONTINUATION &&
      (impulseBleeding ||
        (shift?.severity === 'SHIFT_DETECTED' && shift.shiftType === 'REVERSION_FLIP'))
    ) {
      proposals.push({
        id: `${id}_imp_off_${sym}`,
        symbol: sym,
        kind: 'DISABLE_IMPULSE_ON_REVERSION',
        title: `Desligar Impulso em ${sym} (${impulseBleeding ? 'baixo acerto' : 'virada reversiva'})`,
        evidence: impulseBleeding
          ? `Impulso em ${impulseLiveWins}/${impulseLive.length} (${Math.round((impulseLiveWins / impulseLive.length) * 100)}%) ao vivo. Retornando foco para Snapback.`
          : shift!.summary,
        status: 'PROPOSED',
        strategyTogglePatch: { IMPULSE_CONTINUATION: false, SNAPBACK_REVERSION: true },
      });
    }

    // Quebra estrutural para tendência persistente OU acúmulo de vetos STRATEGY_DISABLED (>= 20) -> testar liberação de Impulso via OOS profundo
    const trendBreakoutDetected =
      shift?.severity === 'SHIFT_DETECTED' && shift.shiftType === 'TREND_BREAKOUT';
    const impulseStarvedInTrend =
      (funnel.STRATEGY_DISABLED ?? 0) >= 20 && (input.ticksBySymbol[sym]?.length ?? 0) >= 140;
    if (
      !profile.enabledStrategies.IMPULSE_CONTINUATION &&
      (trendBreakoutDetected || impulseStarvedInTrend)
    ) {
      proposals.push({
        id: `${id}_trend_${sym}`,
        symbol: sym,
        kind: 'ENABLE_TREND_IMPULSE_CANDIDATE',
        title: trendBreakoutDetected
          ? `Avaliar Impulso em ${sym} após ruptura de tendência`
          : `Avaliar Impulso em ${sym} (${funnel.STRATEGY_DISABLED ?? 0} vetos STRATEGY_DISABLED)`,
        evidence: trendBreakoutDetected
          ? shift!.summary
          : `${sym} registrou ${funnel.STRATEGY_DISABLED ?? 0} oportunidades de tendência vetadas por Impulso desligado.`,
        status: 'PROPOSED',
        strategyTogglePatch: { IMPULSE_CONTINUATION: true },
      });
    } else if (
      shift?.severity === 'SHIFT_DETECTED' &&
      shift.recommendedAction === 'RECALIBRATE_TICKS'
    ) {
      proposals.push({
        id: `${id}_recal_${sym}`,
        symbol: sym,
        kind: 'TRIGGER_REGIME_RECALIBRATION',
        title: `Recalibrar Walk-Forward em Ticks para ${sym}`,
        evidence: shift.summary,
        status: 'PROPOSED',
        requestRecalibration: true,
      });
    }
  }

  // Valida todas as propostas no OOS rápido (guardrail anti-overfitting)
  const validatedProposals = proposals.map((prop) => {
    if (prop.kind === 'TRIGGER_REGIME_RECALIBRATION') {
      return {
        ...prop,
        status: (input.autoApplyEnabled ? 'APPLIED' : 'ADVISORY') as ApexMetaProposalStatus,
        validationSummary: input.autoApplyEnabled
          ? 'Recalibragem em Ticks agendada automaticamente.'
          : 'Modo consultivo: clique em Estudar 70/30 no ativo.',
      };
    }
    if (prop.kind === 'SWAP_DEAD_ASSET') {
      const canAutoSwap = Boolean(
        input.autoApplyEnabled && (input.autoRotateDeadAssets ?? true) && prop.swapReplacementSymbol
      );
      return {
        ...prop,
        status: (canAutoSwap ? 'APPLIED' : 'ADVISORY') as ApexMetaProposalStatus,
        validationSummary: canAutoSwap
          ? `Auto-rodízio executado: ${prop.symbol} substituído por ${prop.swapReplacementSymbol}.`
          : `Sugestão de rodízio: trocar ${prop.symbol} por ${prop.swapReplacementSymbol ?? 'outro Volatility'}.`,
      };
    }
    const profile = normalizeLearningProfile(prop.symbol, input.profilesBySymbol[prop.symbol]);
    const check = validateMetaProposalOnTicks(
      prop.symbol,
      input.ticksBySymbol[prop.symbol] ?? [],
      input.config,
      profile,
      prop,
      input.payoutPctBySymbol[prop.symbol]
    );
    const status: ApexMetaProposalStatus = check.accepted
      ? input.autoApplyEnabled
        ? 'APPLIED'
        : 'ADVISORY'
      : 'REJECTED_OOS';
    return {
      ...prop,
      status,
      validationSummary: check.summary,
    };
  });

  // Matriz global (prioriza LIVE; se ainda 0 LIVE, usa Replay para dar visibilidade imediata)
  const matrixSource = allLiveAutopsies.length > 0 ? allLiveAutopsies : allReplayAutopsies;
  const slices = buildCrossAssetSliceMatrix(matrixSource, input.stakeLookupByAutopsyId);

  const liveResolved = allLiveAutopsies.filter((a) => a.outcome !== 'DRAW');
  const liveWinsCount = liveResolved.filter((a) => a.outcome === 'WON').length;
  const liveWinRate = liveResolved.length > 0 ? Number((liveWinsCount / liveResolved.length).toFixed(4)) : 0;
  const liveWilson95 = Number(computeWilsonLowerBound(liveWinsCount, liveResolved.length).toFixed(4));
  const liveNetPnL = Number(liveResolved.reduce((s, a) => s + a.pnl, 0).toFixed(2));

  // Achados executivos automáticos
  if (starvationAlerts.length > 0) {
    keyFindings.push(
      `Seca de entradas detectada em ${starvationAlerts.length} ativo(s) (${starvationAlerts
        .slice(0, 3)
        .map((s) => `${s.symbol}:${s.topVetoCode}`)
        .join(', ')}). Relaxamento progressivo e alívio cirúrgico ativos.`
    );
  }
  if (regimeShifts.length > 0) {
    keyFindings.push(
      `${regimeShifts.length} ativo(s) em transição/quebra de regime (${regimeShifts
        .slice(0, 3)
        .map((r) => `${r.symbol}:${r.shiftType}`)
        .join(', ')}).`
    );
  }
  const bestZ = slices.byZBand.filter((b) => b.total >= 3).sort((a, b) => b.winRate - a.winRate)[0];
  if (bestZ) {
    keyFindings.push(
      `Melhor zona de elasticidade: ${bestZ.label} (${bestZ.wins}/${bestZ.total} · ${(bestZ.winRate * 100).toFixed(1)}%, P&L ${bestZ.pnl >= 0 ? '+' : ''}$${bestZ.pnl.toFixed(2)}).`
    );
  }
  const worstCause = slices.byPrimaryCause.filter((c) => c.pnl < 0)[0];
  if (worstCause) {
    keyFindings.push(
      `Principal dreno identificado: ${worstCause.label} (${worstCause.total}x · $${worstCause.pnl.toFixed(2)}).`
    );
  }
  const slippageLosses = liveResolved.filter(
    (a) => a.outcome === 'LOST' && a.primaryCauseId === 'SLIPPAGE_EXECUTION_LOSS'
  );
  if (slippageLosses.length >= 2) {
    const slipPnL = slippageLosses.reduce((s, a) => s + a.pnl, 0);
    keyFindings.push(
      `Imposto de slippage/latência: ${slippageLosses.length} perda(s) por preenchimento adverso ($${slipPnL.toFixed(2)}). Guardião de Slippage e horizonte 10t+ / 15m+ ativos.`
    );
  }
  if (keyFindings.length === 0) {
    keyFindings.push(
      'Desk equilibrado: monitorando microestrutura dos ativos e coletando amostra ao vivo para calibração fina.'
    );
  }

  // Score de saúde do Desk (0..100)
  const wrComponent = liveResolved.length >= 4 ? clamp((liveWinRate - 0.45) * 140, -25, 35) : 0;
  const starvationPenalty = Math.min(25, starvationAlerts.length * 6);
  const shiftPenalty = Math.min(
    20,
    regimeShifts.filter((r) => r.severity === 'SHIFT_DETECTED').length * 8
  );
  const healthScore = Math.round(clamp(68 + wrComponent - starvationPenalty - shiftPenalty, 10, 100));

  const appliedCount = validatedProposals.filter((p) => p.status === 'APPLIED').length;
  const rejectedCount = validatedProposals.filter((p) => p.status === 'REJECTED_OOS').length;

  const summary =
    liveResolved.length > 0
      ? `Meta-Auditoria (${liveResolved.length} trades LIVE · WR ${(liveWinRate * 100).toFixed(1)}% · P&L ${liveNetPnL >= 0 ? '+' : ''}$${liveNetPnL.toFixed(2)}): ${appliedCount} ajuste(s) promovido(s), ${rejectedCount} rejeitado(s) no OOS, ${starvationAlerts.length} alerta(s) de funil e ${regimeShifts.length} mudança(s) de regime.`
      : `Meta-Auditoria inicial (0 trades LIVE · ${allReplayAutopsies.length} replay): ${starvationAlerts.length} alerta(s) de funil estreito, ${regimeShifts.length} transição(ões) de regime e ${appliedCount} ajuste(s) aplicado(s).`;

  return {
    id,
    timestamp,
    trigger: input.trigger,
    healthScore,
    liveTradesAnalyzed: liveResolved.length,
    replayTradesAnalyzed: allReplayAutopsies.length,
    liveWinRate,
    liveWilson95,
    liveNetPnL,
    summary,
    keyFindings,
    starvationAlerts,
    regimeShifts,
    slices,
    proposals: validatedProposals,
  };
}

export interface UnifiedMasterPostMortemInput {
  mode: string;
  studyGranularity: 'ticks' | '1m';
  config: ApexHftConfig;
  selectedSymbols: string[];
  armedSymbols: string[];
  sessionStats: ApexSessionStats;
  learningProfilesBySymbol: Record<string, ApexAssetLearningProfile>;
  consolidatedDiagnostic: ApexProfitLossDiagnosticReport;
  ledger: Array<Record<string, unknown>>;
  executionMetricsBySymbol: Record<string, unknown>;
  vetoFunnelBySymbol: Record<string, Partial<Record<ApexVetoCode, number>>>;
  droughtStateBySymbol: Record<string, ApexDroughtRelaxationState>;
  regimeShiftBySymbol: Record<string, ApexRegimeShiftState>;
  snapshotsBySymbol: Record<string, MicrostructureSnapshot | undefined>;
  payoutQuotesBySymbol: Record<string, unknown>;
  contractRulesBySymbol?: Record<string, unknown>;
  externalDatasetsSummary?: Array<Record<string, unknown>>;
  surgicalOptions?: {
    droughtRelaxationEnabled: boolean;
    autoDisarmNegativeOos: boolean;
    rolloverGuardEnabled: boolean;
    scannerMarketFocus: string;
  };
  brokerScanResults: unknown[];
  latestMetaAudit: ApexMetaAuditReport | null;
  metaAuditHistory: ApexMetaAuditReport[];
}

/**
 * Gera o Relatório Mestre Unificado Pós-Mortem em um único objeto JSON auto-contido e ultra-detalhado
 * (substituindo a necessidade de exportar/anexar 4 arquivos separados para auditoria completa).
 */
export function buildUnifiedMasterPostMortemReport(input: UnifiedMasterPostMortemInput) {
  const exportedAt = new Date().toISOString();
  const symbolSet = new Set<string>([
    ...input.selectedSymbols,
    ...Object.keys(input.learningProfilesBySymbol),
    ...input.ledger.map((l) => String(l.symbol ?? '')).filter(Boolean),
  ]);
  const allSymbols = Array.from(symbolSet);

  const allAutopsies: ApexAutopsyRecord[] = [];
  const perAssetDossiers: Record<string, unknown> = {};

  for (const sym of allSymbols) {
    const profile = normalizeLearningProfile(sym, input.learningProfilesBySymbol[sym]);
    allAutopsies.push(...profile.recentAutopsies);
    const drought = input.droughtStateBySymbol[sym] ?? {
      factor: 0,
      stageLabel: 'Sniper',
      idleSeconds: 0,
      idleTicks: 0,
    };
    const effectiveThresholds = getEffectiveThresholds(
      input.config.profile,
      profile.offsets,
      drought.factor
    );
    const funnel = input.vetoFunnelBySymbol[sym] ?? {};
    const totalVetoes = Object.values(funnel).reduce((s, n) => s + (n ?? 0), 0);
    const winningMemory = computeWinningFingerprintMemory(profile.recentAutopsies);

    // Combina funil de vetos do último estudo Walk-Forward (IS + OOS) para diagnóstico completo mesmo após reload
    const backtestVetoBreakdown: Partial<Record<ApexVetoCode, number>> = {};
    let backtestEvaluatedBars = 0;
    if (profile.lastStudy) {
      const isBt = profile.lastStudy.promoted
        ? profile.lastStudy.adaptiveIS
        : profile.lastStudy.baselineIS;
      const oosBt = profile.lastStudy.promoted
        ? profile.lastStudy.adaptiveOOS
        : profile.lastStudy.baselineOOS;
      backtestEvaluatedBars =
        (isBt.totalEvaluatedBars ?? 0) + (oosBt.totalEvaluatedBars ?? 0);
      for (const src of [isBt.vetoFunnel, oosBt.vetoFunnel]) {
        if (!src) continue;
        for (const [k, v] of Object.entries(src)) {
          const code = k as ApexVetoCode;
          backtestVetoBreakdown[code] = (backtestVetoBreakdown[code] ?? 0) + (v ?? 0);
        }
      }
    }
    const backtestTotalVetoes = Object.values(backtestVetoBreakdown).reduce(
      (s, n) => s + (n ?? 0),
      0
    );

    perAssetDossiers[sym] = {
      symbol: sym,
      inActiveRadar: input.selectedSymbols.includes(sym),
      armed: input.armedSymbols.includes(sym),
      status: profile.status,
      portfolioScore: profile.portfolioScore ?? 45,
      allocationMultiplier: profile.allocationMultiplier ?? 0.5,
      enabledStrategies: profile.enabledStrategies,
      enabledDirections: profile.enabledDirections,
      offsets: profile.offsets,
      effectiveThresholds,
      droughtRelaxation: drought,
      fastRegimeShift: input.regimeShiftBySymbol[sym] ?? null,
      liveSnapshot: input.snapshotsBySymbol[sym] ?? null,
      payoutQuote: input.payoutQuotesBySymbol[sym] ?? null,
      contractRules: input.contractRulesBySymbol?.[sym] ?? null,
      viabilityStatus: profile.lastStudy?.viabilityStatus ?? null,
      executionMetrics: input.executionMetricsBySymbol[sym] ?? null,
      vetoFunnel: {
        totalVetoes,
        breakdown: funnel,
      },
      backtestVetoFunnel: {
        evaluatedBars: backtestEvaluatedBars,
        totalVetoes: backtestTotalVetoes,
        breakdown: backtestVetoBreakdown,
      },
      microstructureProfile: profile.lastStudy?.microstructureProfile ?? null,
      evaluatedCandidates: profile.lastStudy?.evaluatedCandidates ?? [],
      winningFingerprintMemory: winningMemory,
      totals: {
        totalAutopsies: profile.totalAutopsies,
        wins: profile.wins,
        losses: profile.losses,
        draws: profile.draws,
      },
      causeStats: profile.causeStats,
      featureBuckets: profile.featureBuckets,
      driftAssessment: profile.driftAssessment,
      lastStudy: profile.lastStudy,
    };
  }

  allAutopsies.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const liveAutopsies = allAutopsies.filter((a) => a.source === 'LIVE');
  const replayAutopsies = allAutopsies.filter((a) => a.source !== 'LIVE');

  const stakeLookup: Record<string, number> = {};
  for (const row of input.ledger) {
    const id = String(row.id ?? '');
    const stake = Number(row.stake ?? 0);
    if (id && Number.isFinite(stake) && stake > 0) {
      stakeLookup[`aut_${id}`] = stake;
    }
  }

  const liveMatrix = buildCrossAssetSliceMatrix(liveAutopsies, stakeLookup);
  const allMatrix = buildCrossAssetSliceMatrix(allAutopsies, stakeLookup);

  const wr =
    input.sessionStats.totalTrades > 0
      ? input.sessionStats.wins / input.sessionStats.totalTrades
      : 0;
  const wilson95 = computeWilsonLowerBound(
    input.sessionStats.wins,
    input.sessionStats.totalTrades
  );

  const mdLines = [
    `# Apex HFT Desk ${APEX_DESK_VERSION} (${APEX_DESK_RELEASE_NAME}) — Relatório Mestre Unificado Pós-Mortem`,
    `- Versão do Motor: ${APEX_DESK_VERSION} · Exportado em: ${exportedAt}`,
    `- Modo: ${input.mode} · Granularidade Estudo: ${input.studyGranularity} · Perfil: ${input.config.profile}`,
    `- Radar Ativo (${input.selectedSymbols.length}): ${input.selectedSymbols.join(', ')}`,
    `- Sessão Global: ${input.sessionStats.totalTrades} trades | ${input.sessionStats.wins}W / ${input.sessionStats.losses}L | WR ${(wr * 100).toFixed(1)}% (Wilson 95%: ${(wilson95 * 100).toFixed(1)}%) | P&L ${input.sessionStats.sessionPnL >= 0 ? '+' : ''}$${input.sessionStats.sessionPnL.toFixed(2)}`,
    `- Autópsias: ${liveAutopsies.length} LIVE + ${replayAutopsies.length} REPLAY = ${allAutopsies.length} registradas`,
    input.latestMetaAudit
      ? `- Última Meta-Auditoria (Saúde ${input.latestMetaAudit.healthScore}/100): ${input.latestMetaAudit.summary}`
      : `- Meta-Auditoria: aguardando primeiro ciclo.`,
  ];

  return {
    schemaVersion: 'apex-master-postmortem-v3' as const,
    deskVersion: APEX_DESK_VERSION,
    deskReleaseName: APEX_DESK_RELEASE_NAME,
    exportedAt,
    sessionOverview: {
      deskVersion: APEX_DESK_VERSION,
      mode: input.mode,
      studyGranularity: input.studyGranularity,
      config: input.config,
      selectedSymbols: input.selectedSymbols,
      armedSymbols: input.armedSymbols,
      totalAssetsTracked: allSymbols.length,
      sessionStats: input.sessionStats,
      surgicalOptions: input.surgicalOptions ?? null,
      externalDatasetsCount: input.externalDatasetsSummary?.length ?? 0,
      winRate: Number(wr.toFixed(4)),
      wilsonLower95: Number(wilson95.toFixed(4)),
      counts: {
        ledgerTrades: input.ledger.length,
        liveAutopsies: liveAutopsies.length,
        replayAutopsies: replayAutopsies.length,
        totalAutopsies: allAutopsies.length,
      },
    },
    executiveSummaryMarkdown: mdLines.join('\n'),
    crossAssetSlices: {
      liveOnly: liveMatrix,
      allSources: allMatrix,
    },
    consolidatedDiagnostic: input.consolidatedDiagnostic,
    metaAuditor: {
      latestReport: input.latestMetaAudit,
      history: input.metaAuditHistory,
    },
    externalDatasetsSummary: input.externalDatasetsSummary ?? [],
    perAssetDossiers,
    brokerScanRanking: input.brokerScanResults,
    completeLedger: input.ledger,
    completeAutopsies: allAutopsies,
  };
}
