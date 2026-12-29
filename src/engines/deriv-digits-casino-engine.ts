/**
 * Motor Matemático e Simulador Monte Carlo — Deriv Digits Casino Suite
 *
 * Princípios:
 * 1. Transparência estatística: os dígitos finais dos Índices Sintéticos da Deriv são
 *    independentes e uniformemente distribuídos (0..9, 10% cada).
 * 2. Recuperação inteligente calibrada pelo payout REAL retornado pela Deriv (`proposal`),
 *    com stake mínimo de US$ 0.35, teto rígido de martingales (padrão 3) e trava de alternância
 *    W/L (padrão 3) para impedir escalada descontrolada em mercados laterais/chop.
 * 3. Simulador Monte Carlo determinístico (semente opcional) para validar risco real antes de operar.
 */

export const MIN_DERIV_DIGIT_STAKE_USD = 0.35;

export type DigitContractCode =
  | 'DIGITOVER'
  | 'DIGITUNDER'
  | 'DIGITEVEN'
  | 'DIGITODD'
  | 'DIGITMATCH'
  | 'DIGITDIFF';

export type CasinoRecoveryMode =
  | 'HYBRID_70_TO_50'
  | 'AMORTIZED_70_SPLIT'
  | 'CLASSIC_70_TURBO'
  | 'SNIPER_80_TO_60';

export type CasinoDirectionMode = 'UNDER_7' | 'OVER_2' | 'AUTO_BALANCE';

export type LimitReachedBehavior = 'RESET_CYCLE' | 'PAUSE_SESSION';

export interface LiveDigitPayoutMap {
  /** Retorno líquido por $1 apostado em contrato ~70% (OVER 2 / UNDER 7). Ex: 0.39 = +39%. */
  payout70: number;
  /** Retorno líquido por $1 apostado em contrato ~80% (OVER 1 / UNDER 8). Ex: 0.22 = +22%. */
  payout80: number;
  /** Retorno líquido por $1 apostado em contrato ~60% (OVER 3 / UNDER 6). Ex: 0.62 = +62%. */
  payout60: number;
  /** Retorno líquido por $1 apostado em contrato ~50% (OVER 4 / UNDER 5 / EVEN / ODD). Ex: 0.95 = +95%. */
  payout50: number;
  /** Origem da calibração: cotação ao vivo da Deriv ou estimativa padrão inicial. */
  source: 'DERIV_LIVE_PROPOSAL' | 'DEFAULT_ESTIMATE';
  updatedAtMs: number | null;
}

export const DEFAULT_LIVE_DIGIT_PAYOUTS: LiveDigitPayoutMap = {
  payout70: 0.39,
  payout80: 0.22,
  payout60: 0.62,
  payout50: 0.95,
  source: 'DEFAULT_ESTIMATE',
  updatedAtMs: null,
};

export interface DigitsCasinoConfig {
  mode: CasinoRecoveryMode;
  direction: CasinoDirectionMode;
  baseStakeUsd: number;
  maxMartingaleSteps: number; // padrão 3 (G0 + G1 + G2 + G3)
  maxAlternations: number; // padrão 3 (máx alternâncias W/L dentro do ciclo de recuperação)
  virtualOppositeFilter: number; // 0 = entra todo tick; 1..3 = aguarda X dígitos fora da zona alvo
  stopWinUsd: number;
  stopLossUsd: number;
  onMaxGaleReached: LimitReachedBehavior;
  /** Duração do contrato em ticks (padrão 1 tick para execução ágil). */
  durationTicks: number;
}

export const DEFAULT_DIGITS_CASINO_CONFIG: DigitsCasinoConfig = {
  mode: 'HYBRID_70_TO_50',
  direction: 'UNDER_7',
  baseStakeUsd: MIN_DERIV_DIGIT_STAKE_USD,
  maxMartingaleSteps: 3,
  maxAlternations: 3,
  virtualOppositeFilter: 0,
  stopWinUsd: 3.0,
  stopLossUsd: 8.0,
  onMaxGaleReached: 'RESET_CYCLE',
  durationTicks: 1,
};

export interface CasinoSessionState {
  cycleStep: number; // 0 = Entrada (G0), 1..maxMartingaleSteps = Recuperação
  cycleDebtUsd: number; // Déficit acumulado no ciclo atual (>= 0)
  cycleTargetProfitUsd: number; // Lucro alvo do ciclo atual
  alternationCount: number; // Contagem de alternâncias W<->L enquanto o ciclo ainda tem déficit
  lastOutcomeInCycle: 'won' | 'lost' | null;
  sessionPnlUsd: number;
  peakPnlUsd: number;
  maxDrawdownUsd: number;
  totalTrades: number;
  totalWins: number;
  totalLosses: number;
  completedCycles: number;
  bustedCycles: number;
  alternationStops: number;
  maxGaleHit: number;
  maxAlternationHit: number;
  currentWinStreak: number;
  currentLossStreak: number;
  bestWinStreak: number;
  worstLossStreak: number;
  stopReason: 'STOP_WIN' | 'STOP_LOSS' | 'MAX_GALE_PAUSE' | 'MAX_ALTERNATION_PAUSE' | null;
  lastEventNote: string | null;
}

export interface RecoveryLadderRow {
  step: number;
  label: string;
  contractType: DigitContractCode;
  barrier?: number;
  contractLabel: string;
  winProbPct: number;
  payoutPct: number;
  stakeUsd: number;
  cumulativeRiskUsd: number;
  netProfitIfWinUsd: number;
  remainingDebtIfWinUsd: number;
}

export interface NextCasinoOrderPlan {
  shouldTrade: boolean;
  reason: string;
  contractType: DigitContractCode;
  barrier?: number;
  contractLabel: string;
  stakeUsd: number;
  stepIndex: number;
  expectedWinProb: number;
  expectedPayoutRatio: number;
  winDigits: number[];
  lossDigits: number[];
  stopTriggered: CasinoSessionState['stopReason'];
}

export interface SettledDigitTradeInput {
  won: boolean;
  stakeUsd: number;
  profitUsd: number; // líquido (+lucro se ganhou, -stake se perdeu)
  exitDigit: number;
  contractId?: number;
}

export interface DigitFrequencyStat {
  digit: number;
  count: number;
  pct: number;
  deviationPct: number;
  isHot: boolean;
  isCold: boolean;
}

export interface MonteCarloSimulationResult {
  sessions: number;
  maxTradesPerSession: number;
  stopWinHitRatePct: number;
  stopLossHitRatePct: number;
  timeoutRatePct: number;
  avgFinalPnlUsd: number;
  medianFinalPnlUsd: number;
  p10PnlUsd: number;
  p90PnlUsd: number;
  avgTradesToFinish: number;
  avgWinRatePct: number;
  avgMaxDrawdownUsd: number;
  worstDrawdownUsd: number;
  pctSessionsWithin3Gales: number;
  pctSessionsWithin3Alternations: number;
  maxExposure4StepsUsd: number;
  cycleSurvivalPct: number;
}

export interface StrategyProfileMeta {
  id: CasinoRecoveryMode;
  name: string;
  shortName: string;
  entryWinProbPct: number;
  recoveryWinProbPct: number;
  summary: string;
  highlight: string;
}

export const CASINO_STRATEGY_PROFILES: StrategyProfileMeta[] = [
  {
    id: 'HYBRID_70_TO_50',
    name: 'Escada Híbrida 70% → 50%',
    shortName: 'Híbrida 70→50',
    entryWinProbPct: 70,
    recoveryWinProbPct: 50,
    summary:
      'Entra com 70% de chance (Over 2 / Under 7) a partir de $0.35. Só quando erra, migra a recuperação para 50% (~95% payout), derrubando o risco de 3 martingales em mais de 5x.',
    highlight: 'Menor exposição em 3 martingales (~$4.13)',
  },
  {
    id: 'AMORTIZED_70_SPLIT',
    name: 'Amortizado 70% (2 Vitórias)',
    shortName: 'Amortizado 70%',
    entryWinProbPct: 70,
    recoveryWinProbPct: 70,
    summary:
      'Mantém 70% de probabilidade em TODOS os ticks (chance de 4 erros seguidos de apenas 0,81%), dividindo a recuperação do déficit em 2 acertos suaves sem explodir o stake.',
    highlight: '70% em todo tick · 99,19% sobrevivência',
  },
  {
    id: 'SNIPER_80_TO_60',
    name: 'Sniper 80% → 60%',
    shortName: 'Sniper 80→60',
    entryWinProbPct: 80,
    recoveryWinProbPct: 60,
    summary:
      'Dispara na zona de 80% (Over 1 / Under 8) e recupera em 60% (Over 3 / Under 6, ~62% payout), combinando taxa altíssima de acerto direto com recuperação controlada.',
    highlight: '80% no 1º tick · 98,72% em 3 gales',
  },
  {
    id: 'CLASSIC_70_TURBO',
    name: 'Clássico 70% Direto',
    shortName: 'Clássico 70%',
    entryWinProbPct: 70,
    recoveryWinProbPct: 70,
    summary:
      'Recupera 100% do ciclo em 1 único acerto mantendo 70% (Over 2 / Under 7). Maior retorno por ciclo, porém exige banca maior para sustentar até G3 (~$22).',
    highlight: 'Recuperação em 1 tiro · Exige banca maior',
  },
];

function roundCents(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function clampStake(value: number): number {
  if (!Number.isFinite(value) || value < MIN_DERIV_DIGIT_STAKE_USD) {
    return MIN_DERIV_DIGIT_STAKE_USD;
  }
  return roundCents(value);
}

/**
 * Extrai com 100% de fidelidade o último dígito oficial da Deriv respeitando `pipSize`
 * (evita truncamento de zeros finais como `1234.50` -> `1234.5`).
 */
export function extractOfficialLastDigit(
  quote: number | string,
  pipSize: number = 2
): { quoteStr: string; lastDigit: number } {
  const safePip = Math.max(0, Math.min(8, Math.round(Number.isFinite(pipSize) ? pipSize : 2)));
  if (typeof quote === 'string' && quote.trim().length > 0) {
    const trimmed = quote.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      const hasDot = trimmed.includes('.');
      const decimalsInStr = hasDot ? trimmed.split('.')[1].length : 0;
      const quoteStr = decimalsInStr >= safePip ? trimmed : numeric.toFixed(safePip);
      const digitChar = quoteStr.replace(/[^0-9]/g, '').slice(-1);
      const parsed = parseInt(digitChar, 10);
      return { quoteStr, lastDigit: Number.isFinite(parsed) ? parsed : 0 };
    }
  }
  const num = typeof quote === 'number' ? quote : Number(quote);
  if (!Number.isFinite(num)) {
    return { quoteStr: (0).toFixed(safePip), lastDigit: 0 };
  }
  const quoteStr = num.toFixed(safePip);
  const digitChar = quoteStr.replace(/[^0-9]/g, '').slice(-1);
  const parsed = parseInt(digitChar, 10);
  return { quoteStr, lastDigit: Number.isFinite(parsed) ? parsed : 0 };
}

/**
 * Calcula a distribuição real dos dígitos 0..9 na janela recente (ex.: últimos 25, 100 ou 500 ticks).
 */
export function computeDigitDistribution(
  digits: readonly number[],
  windowSize: number = 100
): DigitFrequencyStat[] {
  const slice = digits.slice(-Math.max(1, windowSize));
  const total = slice.length;
  const counts = new Array<number>(10).fill(0);
  for (const d of slice) {
    if (d >= 0 && d <= 9) counts[d] += 1;
  }

  let maxCount = -1;
  let minCount = Infinity;
  for (let d = 0; d <= 9; d += 1) {
    if (counts[d] > maxCount) maxCount = counts[d];
    if (counts[d] < minCount) minCount = counts[d];
  }

  return counts.map((count, digit) => {
    const pct = total > 0 ? Number(((count / total) * 100).toFixed(1)) : 10;
    return {
      digit,
      count,
      pct,
      deviationPct: Number((pct - 10).toFixed(1)),
      isHot: total >= 20 && count === maxCount && maxCount > minCount,
      isCold: total >= 20 && count === minCount && maxCount > minCount,
    };
  });
}

export function getWinLossDigitsForContract(
  contractType: DigitContractCode,
  barrier?: number
): { winDigits: number[]; lossDigits: number[]; winProb: number } {
  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const winDigits = all.filter((d) => {
    switch (contractType) {
      case 'DIGITOVER':
        return d > (barrier ?? 2);
      case 'DIGITUNDER':
        return d < (barrier ?? 7);
      case 'DIGITEVEN':
        return d % 2 === 0;
      case 'DIGITODD':
        return d % 2 !== 0;
      case 'DIGITMATCH':
        return d === (barrier ?? 0);
      case 'DIGITDIFF':
        return d !== (barrier ?? 0);
    }
  });
  const lossDigits = all.filter((d) => !winDigits.includes(d));
  return { winDigits, lossDigits, winProb: winDigits.length / 10 };
}

export function formatDigitContractLabel(
  contractType: DigitContractCode,
  barrier?: number
): string {
  switch (contractType) {
    case 'DIGITOVER':
      return `Acima de ${barrier ?? 2}`;
    case 'DIGITUNDER':
      return `Abaixo de ${barrier ?? 7}`;
    case 'DIGITEVEN':
      return 'Par (Even)';
    case 'DIGITODD':
      return 'Ímpar (Odd)';
    case 'DIGITMATCH':
      return `Igual a ${barrier ?? 0}`;
    case 'DIGITDIFF':
      return `Diferente de ${barrier ?? 0}`;
  }
}

function resolveSidePreference(
  direction: CasinoDirectionMode,
  recentDigits: readonly number[],
  stepIndex: number
): 'OVER' | 'UNDER' {
  if (direction === 'OVER_2') return 'OVER';
  if (direction === 'UNDER_7') return 'UNDER';

  // AUTO_BALANCE: observa últimos 25 ticks e escolhe a ponta com menor concentração recente nos extremos (0-2 vs 7-9)
  const sample = recentDigits.slice(-25);
  if (sample.length < 5) {
    return stepIndex % 2 === 0 ? 'UNDER' : 'OVER';
  }
  const lowExtremes = sample.filter((d) => d <= 2).length;
  const highExtremes = sample.filter((d) => d >= 7).length;
  // Se saíram mais dígitos baixos (0,1,2), UNDER 7 ganhou menos recentemente ou equilíbrio aponta OVER 2
  return highExtremes >= lowExtremes ? 'UNDER' : 'OVER';
}

function resolveStepContractSpec(
  mode: CasinoRecoveryMode,
  direction: CasinoDirectionMode,
  stepIndex: number,
  payouts: LiveDigitPayoutMap,
  recentDigits: readonly number[]
): {
  contractType: DigitContractCode;
  barrier?: number;
  payoutRatio: number;
  winProb: number;
  recoveryFraction: number;
} {
  const side = resolveSidePreference(direction, recentDigits, stepIndex);
  const p70 = Math.max(0.25, payouts.payout70);
  const p80 = Math.max(0.15, payouts.payout80);
  const p60 = Math.max(0.45, payouts.payout60);
  const p50 = Math.max(0.8, payouts.payout50);

  if (mode === 'HYBRID_70_TO_50') {
    if (stepIndex === 0) {
      return side === 'UNDER'
        ? { contractType: 'DIGITUNDER', barrier: 7, payoutRatio: p70, winProb: 0.7, recoveryFraction: 1 }
        : { contractType: 'DIGITOVER', barrier: 2, payoutRatio: p70, winProb: 0.7, recoveryFraction: 1 };
    }
    return side === 'UNDER'
      ? { contractType: 'DIGITUNDER', barrier: 5, payoutRatio: p50, winProb: 0.5, recoveryFraction: 1 }
      : { contractType: 'DIGITOVER', barrier: 4, payoutRatio: p50, winProb: 0.5, recoveryFraction: 1 };
  }

  if (mode === 'AMORTIZED_70_SPLIT') {
    // Mantém 70% em todos os passos, amortizando o déficit em 2 acertos (55% do déficit por vitória)
    return side === 'UNDER'
      ? {
          contractType: 'DIGITUNDER',
          barrier: 7,
          payoutRatio: p70,
          winProb: 0.7,
          recoveryFraction: stepIndex === 0 ? 1 : 0.55,
        }
      : {
          contractType: 'DIGITOVER',
          barrier: 2,
          payoutRatio: p70,
          winProb: 0.7,
          recoveryFraction: stepIndex === 0 ? 1 : 0.55,
        };
  }

  if (mode === 'SNIPER_80_TO_60') {
    if (stepIndex === 0) {
      return side === 'UNDER'
        ? { contractType: 'DIGITUNDER', barrier: 8, payoutRatio: p80, winProb: 0.8, recoveryFraction: 1 }
        : { contractType: 'DIGITOVER', barrier: 1, payoutRatio: p80, winProb: 0.8, recoveryFraction: 1 };
    }
    return side === 'UNDER'
      ? { contractType: 'DIGITUNDER', barrier: 6, payoutRatio: p60, winProb: 0.6, recoveryFraction: 1 }
      : { contractType: 'DIGITOVER', barrier: 3, payoutRatio: p60, winProb: 0.6, recoveryFraction: 1 };
  }

  // CLASSIC_70_TURBO
  return side === 'UNDER'
    ? { contractType: 'DIGITUNDER', barrier: 7, payoutRatio: p70, winProb: 0.7, recoveryFraction: 1 }
    : { contractType: 'DIGITOVER', barrier: 2, payoutRatio: p70, winProb: 0.7, recoveryFraction: 1 };
}

export function createInitialCasinoSessionState(): CasinoSessionState {
  return {
    cycleStep: 0,
    cycleDebtUsd: 0,
    cycleTargetProfitUsd: 0,
    alternationCount: 0,
    lastOutcomeInCycle: null,
    sessionPnlUsd: 0,
    peakPnlUsd: 0,
    maxDrawdownUsd: 0,
    totalTrades: 0,
    totalWins: 0,
    totalLosses: 0,
    completedCycles: 0,
    bustedCycles: 0,
    alternationStops: 0,
    maxGaleHit: 0,
    maxAlternationHit: 0,
    currentWinStreak: 0,
    currentLossStreak: 0,
    bestWinStreak: 0,
    worstLossStreak: 0,
    stopReason: null,
    lastEventNote: null,
  };
}

/**
 * Calcula exatamente a escada completa (G0 até Gmax) para exibição transparente na interface
 * e análise de exposição máxima antes de arriscar qualquer centavo.
 */
export function previewRecoveryLadder(
  config: DigitsCasinoConfig,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS
): {
  rows: RecoveryLadderRow[];
  totalMaxExposureUsd: number;
  cycleSurvivalPct: number;
  bustProbabilityPct: number;
} {
  const baseStake = clampStake(config.baseStakeUsd);
  const maxSteps = Math.max(0, Math.min(5, Math.round(config.maxMartingaleSteps)));
  const g0Spec = resolveStepContractSpec(config.mode, config.direction, 0, payouts, []);
  const baseTargetProfit = roundCents(baseStake * g0Spec.payoutRatio);

  const rows: RecoveryLadderRow[] = [];
  let cumulativeRisk = 0;
  let consecutiveLossProb = 1;

  for (let step = 0; step <= maxSteps; step += 1) {
    const spec = resolveStepContractSpec(config.mode, config.direction, step, payouts, []);
    let stakeUsd = baseStake;
    if (step > 0) {
      const desiredGain =
        spec.recoveryFraction < 1
          ? cumulativeRisk * spec.recoveryFraction + baseTargetProfit * 0.65
          : cumulativeRisk + baseTargetProfit;
      stakeUsd = clampStake(desiredGain / spec.payoutRatio);
    }

    const grossProfitIfWin = roundCents(stakeUsd * spec.payoutRatio);
    const netAfterDebt = roundCents(grossProfitIfWin - cumulativeRisk);
    const remainingDebtIfWinUsd = netAfterDebt < 0 ? roundCents(Math.abs(netAfterDebt)) : 0;

    cumulativeRisk = roundCents(cumulativeRisk + stakeUsd);
    consecutiveLossProb *= 1 - spec.winProb;

    rows.push({
      step,
      label: step === 0 ? 'Entrada (G0)' : `Recuperação G${step}`,
      contractType: spec.contractType,
      barrier: spec.barrier,
      contractLabel: formatDigitContractLabel(spec.contractType, spec.barrier),
      winProbPct: Math.round(spec.winProb * 100),
      payoutPct: Number((spec.payoutRatio * 100).toFixed(1)),
      stakeUsd,
      cumulativeRiskUsd: cumulativeRisk,
      netProfitIfWinUsd: netAfterDebt,
      remainingDebtIfWinUsd,
    });
  }

  const bustProbabilityPct = Number((consecutiveLossProb * 100).toFixed(2));
  const cycleSurvivalPct = Number(((1 - consecutiveLossProb) * 100).toFixed(2));

  return {
    rows,
    totalMaxExposureUsd: cumulativeRisk,
    cycleSurvivalPct,
    bustProbabilityPct,
  };
}

/**
 * Calcula a próxima ordem exata respeitando Stop-Win, Stop-Loss (incluindo risco da próxima aposta),
 * teto de Martingale, trava de alternância e filtro opcional de ritmo (virtual opposite filter).
 */
export function computeNextCasinoOrder(
  state: CasinoSessionState,
  config: DigitsCasinoConfig,
  payouts: LiveDigitPayoutMap,
  recentDigits: readonly number[]
): NextCasinoOrderPlan {
  const baseStake = clampStake(config.baseStakeUsd);
  const g0Spec = resolveStepContractSpec(config.mode, config.direction, 0, payouts, recentDigits);
  const baseTargetProfit = roundCents(baseStake * g0Spec.payoutRatio);
  const stepIndex = Math.max(0, Math.min(config.maxMartingaleSteps, state.cycleStep));
  const spec = resolveStepContractSpec(config.mode, config.direction, stepIndex, payouts, recentDigits);
  const { winDigits, lossDigits } = getWinLossDigitsForContract(spec.contractType, spec.barrier);
  const contractLabel = formatDigitContractLabel(spec.contractType, spec.barrier);

  // 1. Checa travas já disparadas ou metas atingidas
  if (state.stopReason) {
    return {
      shouldTrade: false,
      reason: state.lastEventNote || `Sessão pausada (${state.stopReason})`,
      contractType: spec.contractType,
      barrier: spec.barrier,
      contractLabel,
      stakeUsd: baseStake,
      stepIndex,
      expectedWinProb: spec.winProb,
      expectedPayoutRatio: spec.payoutRatio,
      winDigits,
      lossDigits,
      stopTriggered: state.stopReason,
    };
  }

  if (config.stopWinUsd > 0 && state.sessionPnlUsd >= config.stopWinUsd) {
    return {
      shouldTrade: false,
      reason: `Meta de lucro atingida (+$${state.sessionPnlUsd.toFixed(2)} ≥ +$${config.stopWinUsd.toFixed(2)}).`,
      contractType: spec.contractType,
      barrier: spec.barrier,
      contractLabel,
      stakeUsd: baseStake,
      stepIndex,
      expectedWinProb: spec.winProb,
      expectedPayoutRatio: spec.payoutRatio,
      winDigits,
      lossDigits,
      stopTriggered: 'STOP_WIN',
    };
  }

  if (config.stopLossUsd > 0 && state.sessionPnlUsd <= -config.stopLossUsd) {
    return {
      shouldTrade: false,
      reason: `Limite de perda atingido ($${state.sessionPnlUsd.toFixed(2)} ≤ -$${config.stopLossUsd.toFixed(2)}).`,
      contractType: spec.contractType,
      barrier: spec.barrier,
      contractLabel,
      stakeUsd: baseStake,
      stepIndex,
      expectedWinProb: spec.winProb,
      expectedPayoutRatio: spec.payoutRatio,
      winDigits,
      lossDigits,
      stopTriggered: 'STOP_LOSS',
    };
  }

  // 2. Calcula stake exato para o passo atual
  let stakeUsd = baseStake;
  if (state.cycleDebtUsd > 0.005) {
    const targetProfit = state.cycleTargetProfitUsd > 0 ? state.cycleTargetProfitUsd : baseTargetProfit;
    const desiredGain =
      spec.recoveryFraction < 1
        ? state.cycleDebtUsd * spec.recoveryFraction + targetProfit * 0.65
        : state.cycleDebtUsd + targetProfit;
    stakeUsd = clampStake(desiredGain / spec.payoutRatio);
  }

  // 3. Proteção rígida de Stop-Loss ANTES de enviar: nunca arrisca mais do que o orçamento restante do Stop-Loss
  if (config.stopLossUsd > 0) {
    const remainingBudget = roundCents(config.stopLossUsd + state.sessionPnlUsd);
    if (remainingBudget < MIN_DERIV_DIGIT_STAKE_USD) {
      return {
        shouldTrade: false,
        reason: `Orçamento restante de Stop-Loss ($${remainingBudget.toFixed(2)}) menor que stake mínimo ($0.35).`,
        contractType: spec.contractType,
        barrier: spec.barrier,
        contractLabel,
        stakeUsd,
        stepIndex,
        expectedWinProb: spec.winProb,
        expectedPayoutRatio: spec.payoutRatio,
        winDigits,
        lossDigits,
        stopTriggered: 'STOP_LOSS',
      };
    }
    if (stakeUsd > remainingBudget) {
      // Se o gale excederia o Stop-Loss, limita o stake ao orçamento disponível (se >= $0.35) ou para
      stakeUsd = clampStake(remainingBudget);
    }
  }

  // 4. Filtro opcional de ritmo / virtual opposite filter (só aplicado na entrada G0 para não travar recuperação)
  const filterTicks = Math.max(0, Math.min(3, Math.round(config.virtualOppositeFilter)));
  if (stepIndex === 0 && filterTicks > 0) {
    const tail = recentDigits.slice(-filterTicks);
    const allOpposite =
      tail.length === filterTicks && tail.every((d) => lossDigits.includes(d));
    if (!allOpposite) {
      return {
        shouldTrade: false,
        reason: `Aguardando ${filterTicks} dígito(s) fora da zona alvo (${lossDigits.join(',')}) antes da entrada.`,
        contractType: spec.contractType,
        barrier: spec.barrier,
        contractLabel,
        stakeUsd,
        stepIndex,
        expectedWinProb: spec.winProb,
        expectedPayoutRatio: spec.payoutRatio,
        winDigits,
        lossDigits,
        stopTriggered: null,
      };
    }
  }

  return {
    shouldTrade: true,
    reason:
      stepIndex === 0
        ? `Entrada G0 · ${contractLabel} (${Math.round(spec.winProb * 100)}%)`
        : `Recuperação G${stepIndex} · ${contractLabel} (déficit $${state.cycleDebtUsd.toFixed(2)})`,
    contractType: spec.contractType,
    barrier: spec.barrier,
    contractLabel,
    stakeUsd,
    stepIndex,
    expectedWinProb: spec.winProb,
    expectedPayoutRatio: spec.payoutRatio,
    winDigits,
    lossDigits,
    stopTriggered: null,
  };
}

/**
 * Aplica o resultado CONFIRMADO pela Deriv ao estado do ciclo de recuperação,
 * atualizando déficit, alternâncias W/L, drawdown e travas de segurança.
 */
export function applySettledTradeToCasinoState(
  prev: CasinoSessionState,
  config: DigitsCasinoConfig,
  settled: SettledDigitTradeInput,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS
): CasinoSessionState {
  const baseStake = clampStake(config.baseStakeUsd);
  const g0Spec = resolveStepContractSpec(config.mode, config.direction, 0, payouts, []);
  const baseTargetProfit = roundCents(baseStake * g0Spec.payoutRatio);

  const deltaPnl = roundCents(settled.profitUsd);
  const sessionPnlUsd = roundCents(prev.sessionPnlUsd + deltaPnl);
  const peakPnlUsd = Math.max(prev.peakPnlUsd, sessionPnlUsd);
  const currentDrawdown = roundCents(Math.max(0, peakPnlUsd - sessionPnlUsd));
  const maxDrawdownUsd = Math.max(prev.maxDrawdownUsd, currentDrawdown);

  const totalTrades = prev.totalTrades + 1;
  const totalWins = prev.totalWins + (settled.won ? 1 : 0);
  const totalLosses = prev.totalLosses + (settled.won ? 0 : 1);
  const currentWinStreak = settled.won ? prev.currentWinStreak + 1 : 0;
  const currentLossStreak = settled.won ? 0 : prev.currentLossStreak + 1;
  const bestWinStreak = Math.max(prev.bestWinStreak, currentWinStreak);
  const worstLossStreak = Math.max(prev.worstLossStreak, currentLossStreak);

  let cycleStep = prev.cycleStep;
  let cycleDebtUsd = prev.cycleDebtUsd;
  let cycleTargetProfitUsd = prev.cycleTargetProfitUsd || baseTargetProfit;
  let alternationCount = prev.alternationCount;
  let lastOutcomeInCycle: 'won' | 'lost' | null = prev.lastOutcomeInCycle;
  let completedCycles = prev.completedCycles;
  let bustedCycles = prev.bustedCycles;
  let alternationStops = prev.alternationStops;
  let maxGaleHit = prev.maxGaleHit;
  let maxAlternationHit = prev.maxAlternationHit;
  let stopReason: CasinoSessionState['stopReason'] = prev.stopReason;
  let lastEventNote: string | null = null;

  const outcome: 'won' | 'lost' = settled.won ? 'won' : 'lost';
  const wasInRecovery = prev.cycleDebtUsd > 0.005 || prev.cycleStep > 0;

  if (wasInRecovery && lastOutcomeInCycle && lastOutcomeInCycle !== outcome) {
    alternationCount += 1;
    maxAlternationHit = Math.max(maxAlternationHit, alternationCount);
  }

  if (settled.won) {
    const newDebt = roundCents(cycleDebtUsd - deltaPnl);
    if (newDebt <= 0.005) {
      // Ciclo fechado no positivo (ou empate zero)! Reset limpo para G0
      cycleStep = 0;
      cycleDebtUsd = 0;
      cycleTargetProfitUsd = baseTargetProfit;
      alternationCount = 0;
      lastOutcomeInCycle = null;
      completedCycles += 1;
      lastEventNote = `Ciclo #${completedCycles} fechado com sucesso (+$${deltaPnl.toFixed(2)}).`;
    } else {
      // Vitória parcial (ex.: modo Amortizado 70% em 2 vitórias): déficit encolheu!
      cycleDebtUsd = newDebt;
      cycleStep = Math.max(1, cycleStep - 1);
      lastOutcomeInCycle = 'won';
      lastEventNote = `Amortização parcial (+$${deltaPnl.toFixed(2)}) · déficit restante $${newDebt.toFixed(2)}.`;
    }
  } else {
    // Perda confirmada
    cycleDebtUsd = roundCents(cycleDebtUsd + Math.abs(deltaPnl));
    const nextStep = cycleStep + 1;
    maxGaleHit = Math.max(maxGaleHit, Math.min(nextStep, config.maxMartingaleSteps));
    lastOutcomeInCycle = 'lost';

    if (nextStep > config.maxMartingaleSteps) {
      // Teto de martingales atingido (ex.: perdeu G3) -> corta risco imediatamente!
      bustedCycles += 1;
      cycleStep = 0;
      cycleDebtUsd = 0;
      cycleTargetProfitUsd = baseTargetProfit;
      alternationCount = 0;
      lastOutcomeInCycle = null;
      if (config.onMaxGaleReached === 'PAUSE_SESSION') {
        stopReason = 'MAX_GALE_PAUSE';
        lastEventNote = `Teto de ${config.maxMartingaleSteps} martingales atingido — sessão pausada para preservar a banca.`;
      } else {
        lastEventNote = `Teto de ${config.maxMartingaleSteps} martingales atingido — ciclo resetado para $0.35 (proteção de banca).`;
      }
    } else {
      cycleStep = nextStep;
      lastEventNote = `G${cycleStep} armado · déficit $${cycleDebtUsd.toFixed(2)}.`;
    }
  }

  // Trava de alternância (máximo 3 transições W/L sem liquidar o ciclo)
  if (!stopReason && cycleDebtUsd > 0.005 && alternationCount >= config.maxAlternations) {
    alternationStops += 1;
    cycleStep = 0;
    cycleDebtUsd = 0;
    cycleTargetProfitUsd = baseTargetProfit;
    alternationCount = 0;
    lastOutcomeInCycle = null;
    if (config.onMaxGaleReached === 'PAUSE_SESSION') {
      stopReason = 'MAX_ALTERNATION_PAUSE';
      lastEventNote = `Trava de alternância (${config.maxAlternations}x W/L) acionada — sessão pausada.`;
    } else {
      lastEventNote = `Trava de alternância (${config.maxAlternations}x W/L) acionada — ciclo reiniciado em G0.`;
    }
  }

  // Stop-Win / Stop-Loss finais da sessão
  if (config.stopWinUsd > 0 && sessionPnlUsd >= config.stopWinUsd) {
    stopReason = 'STOP_WIN';
    lastEventNote = `Meta da sessão batida: +$${sessionPnlUsd.toFixed(2)}!`;
  } else if (config.stopLossUsd > 0 && sessionPnlUsd <= -config.stopLossUsd) {
    stopReason = 'STOP_LOSS';
    lastEventNote = `Stop-Loss da sessão acionado: $${sessionPnlUsd.toFixed(2)}.`;
  }

  return {
    cycleStep,
    cycleDebtUsd,
    cycleTargetProfitUsd,
    alternationCount,
    lastOutcomeInCycle,
    sessionPnlUsd,
    peakPnlUsd,
    maxDrawdownUsd,
    totalTrades,
    totalWins,
    totalLosses,
    completedCycles,
    bustedCycles,
    alternationStops,
    maxGaleHit,
    maxAlternationHit,
    currentWinStreak,
    currentLossStreak,
    bestWinStreak,
    worstLossStreak,
    stopReason,
    lastEventNote,
  };
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Simulador Monte Carlo com dígitos puramente aleatórios (uniforme 0..9) e payouts reais da Deriv.
 * Permite validar matematicamente quantas sessões batem Stop-Win, quantas batem Stop-Loss,
 * drawdown máximo e se a estratégia permanece dentro dos tetos de 3 martingales / 3 alternâncias.
 */
export function runDigitsMonteCarloSimulation(
  config: DigitsCasinoConfig,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS,
  options?: {
    sessions?: number;
    maxTradesPerSession?: number;
    seed?: number;
  }
): MonteCarloSimulationResult {
  const sessions = Math.max(50, Math.min(5000, options?.sessions ?? 1000));
  const maxTradesPerSession = Math.max(20, Math.min(500, options?.maxTradesPerSession ?? 200));
  const rand = createMulberry32(options?.seed ?? 20261229);

  const ladder = previewRecoveryLadder(config, payouts);

  let stopWinHits = 0;
  let stopLossHits = 0;
  let timeouts = 0;
  let totalTradesSum = 0;
  let totalWinsSum = 0;
  let totalExecutedTradesSum = 0;
  let maxDrawdownSum = 0;
  let worstDrawdownUsd = 0;
  let within3Gales = 0;
  let within3Alts = 0;

  const finalPnls: number[] = [];

  for (let s = 0; s < sessions; s += 1) {
    let state = createInitialCasinoSessionState();
    const recentDigits: number[] = [];
    // Aquecimento de 10 dígitos aleatórios
    for (let w = 0; w < 10; w += 1) {
      recentDigits.push(Math.floor(rand() * 10));
    }

    let ticksBudget = maxTradesPerSession * Math.max(1, config.virtualOppositeFilter + 2);

    while (state.totalTrades < maxTradesPerSession && !state.stopReason && ticksBudget > 0) {
      ticksBudget -= 1;
      const plan = computeNextCasinoOrder(state, config, payouts, recentDigits);
      if (plan.stopTriggered) {
        state = { ...state, stopReason: plan.stopTriggered };
        break;
      }

      const nextDigit = Math.floor(rand() * 10);
      recentDigits.push(nextDigit);
      if (recentDigits.length > 40) recentDigits.shift();

      if (!plan.shouldTrade) {
        continue;
      }

      const won = plan.winDigits.includes(nextDigit);
      const profitUsd = won
        ? roundCents(plan.stakeUsd * plan.expectedPayoutRatio)
        : -plan.stakeUsd;

      state = applySettledTradeToCasinoState(
        state,
        config,
        { won, stakeUsd: plan.stakeUsd, profitUsd, exitDigit: nextDigit },
        payouts
      );
    }

    if (state.stopReason === 'STOP_WIN') stopWinHits += 1;
    else if (state.stopReason === 'STOP_LOSS') stopLossHits += 1;
    else timeouts += 1;

    finalPnls.push(state.sessionPnlUsd);
    totalTradesSum += state.totalTrades;
    totalWinsSum += state.totalWins;
    totalExecutedTradesSum += state.totalTrades;
    maxDrawdownSum += state.maxDrawdownUsd;
    if (state.maxDrawdownUsd > worstDrawdownUsd) worstDrawdownUsd = state.maxDrawdownUsd;
    if (state.maxGaleHit <= 3 && state.bustedCycles === 0) within3Gales += 1;
    if (state.maxAlternationHit <= 3) within3Alts += 1;
  }

  finalPnls.sort((a, b) => a - b);
  const avgFinalPnlUsd = roundCents(finalPnls.reduce((acc, v) => acc + v, 0) / sessions);
  const medianFinalPnlUsd = finalPnls[Math.floor(sessions * 0.5)] ?? 0;
  const p10PnlUsd = finalPnls[Math.floor(sessions * 0.1)] ?? 0;
  const p90PnlUsd = finalPnls[Math.floor(sessions * 0.9)] ?? 0;

  return {
    sessions,
    maxTradesPerSession,
    stopWinHitRatePct: Number(((stopWinHits / sessions) * 100).toFixed(1)),
    stopLossHitRatePct: Number(((stopLossHits / sessions) * 100).toFixed(1)),
    timeoutRatePct: Number(((timeouts / sessions) * 100).toFixed(1)),
    avgFinalPnlUsd,
    medianFinalPnlUsd,
    p10PnlUsd,
    p90PnlUsd,
    avgTradesToFinish: Number((totalTradesSum / sessions).toFixed(1)),
    avgWinRatePct:
      totalExecutedTradesSum > 0
        ? Number(((totalWinsSum / totalExecutedTradesSum) * 100).toFixed(1))
        : 0,
    avgMaxDrawdownUsd: roundCents(maxDrawdownSum / sessions),
    worstDrawdownUsd: roundCents(worstDrawdownUsd),
    pctSessionsWithin3Gales: Number(((within3Gales / sessions) * 100).toFixed(1)),
    pctSessionsWithin3Alternations: Number(((within3Alts / sessions) * 100).toFixed(1)),
    maxExposure4StepsUsd: ladder.totalMaxExposureUsd,
    cycleSurvivalPct: ladder.cycleSurvivalPct,
  };
}
