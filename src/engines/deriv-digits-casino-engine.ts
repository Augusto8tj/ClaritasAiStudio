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
  | 'SNIPER_80_TO_60'
  | 'EVEN_ODD_50'
  | 'HISTORIADORA_25';

export type CasinoDirectionMode = 'UNDER_7' | 'OVER_2' | 'AUTO_BALANCE';

export type LimitReachedBehavior = 'RESET_CYCLE' | 'PAUSE_SESSION';

export interface LiveDigitPayoutMap {
  /** Retorno líquido por $1 apostado em contrato ~70% (OVER 2 / UNDER 7) no stake base atual. Ex: 0.39 = +39%. */
  payout70: number;
  /** Retorno líquido por $1 apostado em contrato ~80% (OVER 1 / UNDER 8) no stake base atual. Ex: 0.22 = +22%. */
  payout80: number;
  /** Retorno líquido por $1 apostado em contrato ~60% (OVER 3 / UNDER 6) no stake base atual. Ex: 0.62 = +62%. */
  payout60: number;
  /** Retorno líquido por $1 apostado em contrato ~50% (OVER 4 / UNDER 5) no stake base atual. Ex: 0.95 = +95%. */
  payout50: number;
  /** Retorno líquido por $1 apostado em contrato Par/Ímpar (DIGITEVEN / DIGITODD) no stake base atual. Ex: 0.95 = +95%. */
  payoutEvenOdd?: number;
  /** Retorno líquido por $1 apostado em contrato Combina (DIGITMATCH, 10% teórico). Ex: 7.90 = +790%. */
  payoutMatch?: number;
  /** Retorno líquido por $1 apostado em contrato Difere (DIGITDIFF, 90% teórico). Ex: 0.09 = +9%. */
  payoutDiff?: number;
  /** Stake USD usado na cotação ao vivo dos contratos de entrada (captura arredondamento de centavos da Deriv). */
  quotedStakeUsd?: number;
  /** Payouts de referência em stake maior ($10) sem distorção de arredondamento de centavos (usados em passos de recuperação e diagnóstico). */
  benchmarkPayout70?: number;
  benchmarkPayout80?: number;
  benchmarkPayout60?: number;
  benchmarkPayout50?: number;
  benchmarkPayoutEvenOdd?: number;
  benchmarkPayoutMatch?: number;
  benchmarkPayoutDiff?: number;
  /** Origem da calibração: cotação ao vivo da Deriv ou estimativa padrão inicial. */
  source: 'DERIV_LIVE_PROPOSAL' | 'DEFAULT_ESTIMATE';
  updatedAtMs: number | null;
}

export const DEFAULT_LIVE_DIGIT_PAYOUTS: LiveDigitPayoutMap = {
  payout70: 0.39,
  payout80: 0.22,
  payout60: 0.62,
  payout50: 0.95,
  payoutEvenOdd: 0.95,
  payoutMatch: 7.9,
  payoutDiff: 0.09,
  quotedStakeUsd: 1.0,
  benchmarkPayout70: 0.39,
  benchmarkPayout80: 0.22,
  benchmarkPayout60: 0.62,
  benchmarkPayout50: 0.95,
  benchmarkPayoutEvenOdd: 0.95,
  benchmarkPayoutMatch: 7.9,
  benchmarkPayoutDiff: 0.09,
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
  /** Ativa o Trailing Stop de lucro travado em % do pico máximo obtido na sessão. */
  trailingProfitLockEnabled?: boolean;
  /** Fração do pico máximo de lucro protegida (padrão 0.70 = 70% do pico). */
  trailingProfitLockRatio?: number;
  /** Gatilho mínimo de ativação como fração do Stop-Win (padrão 0.40 = 40% do Stop-Win, respeitando folga para G0). */
  trailingProfitActivationPct?: number;
  /** ID da hipótese ativa na estratégia Historiadora (ou MARKOV_TRAINED_10X10). */
  historianRuleId?: string | null;
  /** Perfil de operação da Historiadora v2 (AUTO_TOURNAMENT coloca os 3 perfis em concorrência automática; Conta Real sempre respeita a Trava Científica). */
  historianProfile?: 'AUTO_TOURNAMENT' | 'STRICT_SCIENTIFIC' | 'ADAPTIVE_PULSE_DEMO' | 'RULE_REPLAY_DEMO';
  /** Sensibilidade do Pulso Adaptativo Multi-Contrato em Demo (CONSERVATIVE | BALANCED | ACTIVE). */
  historianSensitivity?: 'CONSERVATIVE' | 'BALANCED' | 'ACTIVE';
  /** Famílias de contrato habilitadas no Pulso Adaptativo Multi-Contrato (todo o leque Deriv.com). */
  historianEnabledBuckets?: Array<'EVEN_ODD' | 'OU_50' | 'OU_60' | 'OU_70' | 'OU_80' | 'DIFF' | 'MATCH'>;
  /** Retrocompatibilidade: libera modo exploratório em Demo (espelhado com historianProfile). */
  historianAllowDemoOverride?: boolean;
  /** Em Demo com entrada dinâmica (HISTORIADORA_25): recuperação G1+ desligada por padrão (false). Em Conta Real é sempre proibida. */
  historianDemoRecoveryEnabled?: boolean;
  /** Meta fixa em USD do ciclo quando a recuperação Demo em entrada dinâmica estiver ligada (padrão $0.35). */
  historianDemoRecoveryTargetUsd?: number;
  /** Teto rígido de margem da casa (%) no stake efetivo da Historiadora, idêntico nos 3 perfis (padrão 4.0%). */
  historianMaxHouseEdgePct?: number;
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
  trailingProfitLockEnabled: true,
  trailingProfitLockRatio: 0.7,
  trailingProfitActivationPct: 0.4,
  historianRuleId: 'MARKOV_TRAINED_10X10',
  historianProfile: 'AUTO_TOURNAMENT',
  historianSensitivity: 'BALANCED',
  historianEnabledBuckets: ['EVEN_ODD', 'OU_50', 'OU_60', 'OU_70', 'OU_80', 'DIFF', 'MATCH'],
  historianAllowDemoOverride: true,
  historianDemoRecoveryEnabled: false,
  historianDemoRecoveryTargetUsd: 0.35,
  historianMaxHouseEdgePct: 4.0,
};

export interface CasinoSessionState {
  cycleStep: number; // 0 = Entrada (G0), 1..maxMartingaleSteps = Recuperação
  cycleDebtUsd: number; // Déficit acumulado no ciclo atual (>= 0)
  cycleTargetProfitUsd: number; // Lucro alvo do ciclo atual
  lockedCycleSide: 'OVER' | 'UNDER' | null; // Trava o lado (OVER/UNDER) durante o ciclo no modo AUTO_BALANCE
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
  stopReason:
    | 'STOP_WIN'
    | 'TRAILING_PROFIT_LOCK'
    | 'STOP_LOSS'
    | 'MAX_GALE_PAUSE'
    | 'MAX_ALTERNATION_PAUSE'
    | null;
  lastEventNote: string | null;
  /** Custo esperado acumulado da sessão em USD (soma de stake * margem da casa de cada operação liquidada). */
  expectedSessionCostUsd: number;
  /** IDs de contratos já aplicados ao estado da sessão (garante idempotência na reconciliação). */
  appliedContractIds?: number[];
}

export interface SignalEconomicsSnapshot {
  winProb: number;
  winProbPct: number;
  payoutRatio: number;
  payoutPct: number;
  evPerUsd: number;
  evUsd: number;
  houseEdgePct: number;
  expectedCostUsd: number;
}

export interface TrailingProfitLockStatus {
  enabled: boolean;
  armed: boolean;
  lockRatio: number;
  activationThresholdUsd: number;
  peakPnlUsd: number;
  floorPnlUsd: number | null;
  roomAboveFloorUsd: number | null;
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
  /** Verdadeiro quando o risco acumulado do ciclo ultrapassa o Stop-Loss configurado (degrau nunca enviado a partir de PnL $0). */
  blockedByStopLoss: boolean;
}

export interface HistorianOrderSignal {
  contractType: DigitContractCode;
  barrier?: number;
  contractLabel: string;
  reason: string;
}

export interface HistorianOrderInput {
  /** Verdadeiro se a hipótese foi APROVADA no holdout 30% + Holm-Bonferroni (FWER <= 5%) ou liberada explicitamente em Demo exploratório. */
  gateOpen: boolean;
  /** Mensagem explicativa quando a Trava de Honestidade bloqueia a ordem. */
  gateMessage: string;
  /** Nome curto da hipótese ativa. */
  ruleName?: string;
  /** Sinal vivo calculado no bloco atual dos últimos 25 dígitos (null = aguardando gatilho). */
  liveSignal: HistorianOrderSignal | null;
  /** Conta ativa ('real' impõe trava rígida: stake fixo, sem G1+, só contrato do modelo aprovado). */
  accountType?: 'demo' | 'real';
  /** Quando verdadeiro (ou accountType === 'real'), proíbe G1+ e exige aprovação em TODA ordem. */
  strictRealAccountLock?: boolean;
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
  insufficientBalance?: boolean;
  cycleExposureCapped?: boolean;
  historianGateBlocked?: boolean;
}

export interface SettledDigitTradeInput {
  won: boolean;
  stakeUsd: number;
  profitUsd: number; // líquido (+lucro se ganhou, -stake se perdeu)
  exitDigit: number;
  contractId?: number;
  /** Contrato realmente enviado na operação (usado para calcular a meta real da G0 dinâmica em vez de Par/Ímpar). */
  contractType?: DigitContractCode;
  /** Barreira do contrato realmente enviado (quando aplicável: Over/Under/Match/Diff). */
  barrier?: number;
  /** Payout líquido cotado/esperado do contrato realmente enviado (sobrescreve estimativa se fornecido). */
  expectedPayoutRatio?: number;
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
  trailingLockHitRatePct: number;
  trailingLockArmedRatePct: number;
  stopLossHitRatePct: number;
  timeoutRatePct: number;
  positiveCloseRatePct: number;
  positiveCloseCi95LowPct: number;
  positiveCloseCi95HighPct: number;
  avgFinalPnlUsd: number;
  expectedValueUsd: number;
  evCi95LowUsd: number;
  evCi95HighUsd: number;
  avgVolumeStakedUsd: number;
  expectedRoiOnVolumePct: number;
  cvar5Usd: number;
  medianFinalPnlUsd: number;
  p10PnlUsd: number;
  p90PnlUsd: number;
  p75PeakPnlUsd: number;
  p90PeakPnlUsd: number;
  avgTradesToFinish: number;
  avgWinRatePct: number;
  avgMaxDrawdownUsd: number;
  worstDrawdownUsd: number;
  pctSessionsWithin3Gales: number;
  pctSessionsWithin3Alternations: number;
  maxExposure4StepsUsd: number;
  cycleSurvivalPct: number;
  isConditional: boolean;
  startingPnlUsd: number;
  startingCycleStep: number;
  startingDebtUsd: number;
}

export interface StakeEfficiencyAnalysis {
  baseStakeUsd: number;
  entryContractLabel: string;
  entryWinProbPct: number;
  actualEntryPayoutPct: number;
  benchmarkEntryPayoutPct: number;
  actualHouseEdgePct: number;
  benchmarkHouseEdgePct: number;
  roundingPenaltyPct: number;
  expectedNetProfitPerWinUsd: number;
  expectedEvPerEntryUsd: number;
  hasSignificantRoundingPenalty: boolean;
  recommendedMinStakeUsd: number | null;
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
      'Mantém 70% de chance em todos os ticks, dividindo a recuperação do déficit em 2 acertos menores. Como vitórias parciais alongam o ciclo, o risco real de estouro é maior que 4 perdas seguidas puras (ex.: ~1,5% em vez de 0,81%).',
    highlight: '70% em todo tick · Recuperação em 2 acertos (~98,5% ciclo)',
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
    id: 'EVEN_ODD_50',
    name: 'Par / Ímpar 50% (Even/Odd)',
    shortName: 'Par / Ímpar 50%',
    entryWinProbPct: 50,
    recoveryWinProbPct: 50,
    summary:
      'Opera Par (0,2,4,6,8) ou Ímpar (1,3,5,7,9) com payout ~95%. Sofre muito menos arredondamento de centavos em stakes pequenos ($0.35) e fecha metas em menos trades, mas tem maior variância (6,25% de 4 perdas seguidas).',
    highlight: 'Menor margem em $0,35 · Payout ~95% · 93,75% em 3 gales',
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
  {
    id: 'HISTORIADORA_25',
    name: 'Historiadora Quant v2 — Arena Autônoma (3 Perfis · 40 Contratos)',
    shortName: 'Historiadora v2',
    entryWinProbPct: 50,
    recoveryWinProbPct: 50,
    summary:
      'Totalmente autônoma: ao selecionar, calibra automaticamente 10.000 ticks reais, Markov 10×10, controle aleatório e coloca os 3 perfis (Científico, Pulso Adaptativo e Modelo Estatístico) em concorrência a cada rodada sobre todos os 40 contratos de dígitos da Deriv.com. Basta clicar em Iniciar Piloto.',
    highlight: 'Arena 3 Perfis · Auto-Calibração · 40 Contratos Deriv',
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
 * Verifica se um ativo da Deriv suporta contratos de Dígitos (`DIGITOVER`/`DIGITUNDER` etc.).
 * A Deriv oferece Dígitos exclusivamente nos Índices Sintéticos Contínuos e Diários (Volatilidade 1s/clássicos e Bull/Bear),
 * não em Forex, Cripto, Commodities, Cestas, Ações, Crash/Boom, Step Index ou Jump/DEX.
 */
export function isDerivDigitsEligibleSymbol(asset: {
  value: string;
  market?: string;
  submarket?: string;
}): boolean {
  const sym = String(asset.value || '').trim().toUpperCase();
  if (!sym) return false;
  if (/^(1HZ\d+V|R_\d+|RDBEAR|RDBULL)$/.test(sym)) return true;
  if (
    /^(BOOM|CRASH|STPRNG|STP|JD\d|RDB|RB|DEX|DRIFT|FRX|CRY|WLD|OTC_|WLDAUD|WLDEUR|WLDGBP|WLDUSD|WLDXAU)/.test(
      sym
    )
  ) {
    return false;
  }
  const market = String(asset.market || '').toLowerCase();
  const submarket = String(asset.submarket || '').toLowerCase();
  return market === 'synthetic_index' && (submarket === 'random_index' || submarket === 'random_daily');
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
  stepIndex: number,
  lockedCycleSide?: 'OVER' | 'UNDER' | null,
  mode?: CasinoRecoveryMode
): 'OVER' | 'UNDER' {
  if (direction === 'OVER_2') return 'OVER';
  if (direction === 'UNDER_7') return 'UNDER';

  // AUTO_BALANCE: trava o lado durante o ciclo ativo para evitar oscilação visual e manter coerência na recuperação
  if (lockedCycleSide) return lockedCycleSide;

  const sample = recentDigits.slice(-25);
  if (sample.length < 5) {
    return stepIndex % 2 === 0 ? 'UNDER' : 'OVER';
  }
  if (mode === 'EVEN_ODD_50') {
    const evenCount = sample.filter((d) => d % 2 === 0).length;
    const oddCount = sample.length - evenCount;
    // 'UNDER' mapeia para Par (DIGITEVEN) e 'OVER' para Ímpar (DIGITODD)
    return oddCount >= evenCount ? 'UNDER' : 'OVER';
  }
  // Em G0, observa últimos 25 ticks e escolhe a ponta com menor concentração recente nos extremos (0-2 vs 7-9)
  const lowExtremes = sample.filter((d) => d <= 2).length;
  const highExtremes = sample.filter((d) => d >= 7).length;
  return highExtremes >= lowExtremes ? 'UNDER' : 'OVER';
}

function resolveStepContractSpec(
  mode: CasinoRecoveryMode,
  direction: CasinoDirectionMode,
  stepIndex: number,
  payouts: LiveDigitPayoutMap,
  recentDigits: readonly number[],
  lockedCycleSide?: 'OVER' | 'UNDER' | null
): {
  contractType: DigitContractCode;
  barrier?: number;
  payoutRatio: number;
  benchmarkPayoutRatio: number;
  winProb: number;
  recoveryFraction: number;
  side: 'OVER' | 'UNDER';
} {
  const side = resolveSidePreference(direction, recentDigits, stepIndex, lockedCycleSide, mode);
  const p70Entry = Math.max(0.25, payouts.payout70);
  const p70Rec = Math.max(0.25, payouts.benchmarkPayout70 ?? payouts.payout70);
  const p80Entry = Math.max(0.15, payouts.payout80);
  const p80Rec = Math.max(0.15, payouts.benchmarkPayout80 ?? payouts.payout80);
  const p60Entry = Math.max(0.45, payouts.payout60);
  const p60Rec = Math.max(0.45, payouts.benchmarkPayout60 ?? payouts.payout60);
  const p50Entry = Math.max(0.8, payouts.payout50);
  const p50Rec = Math.max(0.8, payouts.benchmarkPayout50 ?? payouts.payout50);
  const pEvenOddEntry = Math.max(0.8, payouts.payoutEvenOdd ?? payouts.payout50);
  const pEvenOddRec = Math.max(
    0.8,
    payouts.benchmarkPayoutEvenOdd ?? payouts.payoutEvenOdd ?? payouts.benchmarkPayout50 ?? payouts.payout50
  );

  if (mode === 'EVEN_ODD_50' || mode === 'HISTORIADORA_25') {
    const payoutRatio = stepIndex === 0 ? pEvenOddEntry : pEvenOddRec;
    return side === 'UNDER'
      ? {
          contractType: 'DIGITEVEN',
          payoutRatio,
          benchmarkPayoutRatio: pEvenOddRec,
          winProb: 0.5,
          recoveryFraction: 1,
          side,
        }
      : {
          contractType: 'DIGITODD',
          payoutRatio,
          benchmarkPayoutRatio: pEvenOddRec,
          winProb: 0.5,
          recoveryFraction: 1,
          side,
        };
  }

  if (mode === 'HYBRID_70_TO_50') {
    if (stepIndex === 0) {
      return side === 'UNDER'
        ? { contractType: 'DIGITUNDER', barrier: 7, payoutRatio: p70Entry, benchmarkPayoutRatio: p70Rec, winProb: 0.7, recoveryFraction: 1, side }
        : { contractType: 'DIGITOVER', barrier: 2, payoutRatio: p70Entry, benchmarkPayoutRatio: p70Rec, winProb: 0.7, recoveryFraction: 1, side };
    }
    return side === 'UNDER'
      ? { contractType: 'DIGITUNDER', barrier: 5, payoutRatio: p50Rec, benchmarkPayoutRatio: p50Rec, winProb: 0.5, recoveryFraction: 1, side }
      : { contractType: 'DIGITOVER', barrier: 4, payoutRatio: p50Rec, benchmarkPayoutRatio: p50Rec, winProb: 0.5, recoveryFraction: 1, side };
  }

  if (mode === 'AMORTIZED_70_SPLIT') {
    const payoutRatio = stepIndex === 0 ? p70Entry : p70Rec;
    // Mantém 70% em todos os passos, amortizando o déficit em 2 acertos (55% do déficit por vitória)
    return side === 'UNDER'
      ? {
          contractType: 'DIGITUNDER',
          barrier: 7,
          payoutRatio,
          benchmarkPayoutRatio: p70Rec,
          winProb: 0.7,
          recoveryFraction: stepIndex === 0 ? 1 : 0.55,
          side,
        }
      : {
          contractType: 'DIGITOVER',
          barrier: 2,
          payoutRatio,
          benchmarkPayoutRatio: p70Rec,
          winProb: 0.7,
          recoveryFraction: stepIndex === 0 ? 1 : 0.55,
          side,
        };
  }

  if (mode === 'SNIPER_80_TO_60') {
    if (stepIndex === 0) {
      return side === 'UNDER'
        ? { contractType: 'DIGITUNDER', barrier: 8, payoutRatio: p80Entry, benchmarkPayoutRatio: p80Rec, winProb: 0.8, recoveryFraction: 1, side }
        : { contractType: 'DIGITOVER', barrier: 1, payoutRatio: p80Entry, benchmarkPayoutRatio: p80Rec, winProb: 0.8, recoveryFraction: 1, side };
    }
    return side === 'UNDER'
      ? { contractType: 'DIGITUNDER', barrier: 6, payoutRatio: p60Rec, benchmarkPayoutRatio: p60Rec, winProb: 0.6, recoveryFraction: 1, side }
      : { contractType: 'DIGITOVER', barrier: 3, payoutRatio: p60Rec, benchmarkPayoutRatio: p60Rec, winProb: 0.6, recoveryFraction: 1, side };
  }

  // CLASSIC_70_TURBO
  const payoutRatio = stepIndex === 0 ? p70Entry : p70Rec;
  return side === 'UNDER'
    ? { contractType: 'DIGITUNDER', barrier: 7, payoutRatio, benchmarkPayoutRatio: p70Rec, winProb: 0.7, recoveryFraction: 1, side }
    : { contractType: 'DIGITOVER', barrier: 2, payoutRatio, benchmarkPayoutRatio: p70Rec, winProb: 0.7, recoveryFraction: 1, side };
}

/**
 * Mede a vantagem real da casa (house edge) na entrada G0 considerando o arredondamento de centavos
 * da Deriv em stakes pequenos (ex.: $0,35 em 70% paga +$0,12 = 34,3% em vez de 39%, elevando a margem da casa).
 */
export function analyzeStakeEfficiency(
  config: DigitsCasinoConfig,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS
): StakeEfficiencyAnalysis {
  const baseStake = clampStake(config.baseStakeUsd);
  const g0Spec = resolveStepContractSpec(config.mode, config.direction, 0, payouts, []);
  const actualRatio = g0Spec.payoutRatio;
  const benchmarkRatio = Math.max(actualRatio, g0Spec.benchmarkPayoutRatio);
  const actualHouseEdgePct = Number(((1 - g0Spec.winProb * (1 + actualRatio)) * 100).toFixed(2));
  const benchmarkHouseEdgePct = Number(((1 - g0Spec.winProb * (1 + benchmarkRatio)) * 100).toFixed(2));
  const roundingPenaltyPct = Number(Math.max(0, actualHouseEdgePct - benchmarkHouseEdgePct).toFixed(2));
  const expectedNetProfitPerWinUsd = roundCents(baseStake * actualRatio);
  const expectedEvPerEntryUsd = Number(
    (baseStake * (g0Spec.winProb * (1 + actualRatio) - 1)).toFixed(4)
  );
  const hasSignificantRoundingPenalty = roundingPenaltyPct >= 1.2;
  const recommendedMinStakeUsd = hasSignificantRoundingPenalty
    ? baseStake < 1
      ? 1.0
      : roundCents(baseStake * 2)
    : null;

  return {
    baseStakeUsd: baseStake,
    entryContractLabel: formatDigitContractLabel(g0Spec.contractType, g0Spec.barrier),
    entryWinProbPct: Math.round(g0Spec.winProb * 100),
    actualEntryPayoutPct: Number((actualRatio * 100).toFixed(1)),
    benchmarkEntryPayoutPct: Number((benchmarkRatio * 100).toFixed(1)),
    actualHouseEdgePct,
    benchmarkHouseEdgePct,
    roundingPenaltyPct,
    expectedNetProfitPerWinUsd,
    expectedEvPerEntryUsd,
    hasSignificantRoundingPenalty,
    recommendedMinStakeUsd,
  };
}

export function createInitialCasinoSessionState(): CasinoSessionState {
  return {
    cycleStep: 0,
    cycleDebtUsd: 0,
    cycleTargetProfitUsd: 0,
    lockedCycleSide: null,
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
    expectedSessionCostUsd: 0,
    appliedContractIds: [],
  };
}

/**
 * Calcula a economia transparente de qualquer sinal de dígitos (FASE 6):
 * probabilidade teórica (distribuição uniforme 0..9), payout ao vivo, EV em USD e margem da casa.
 */
export function computeSignalEconomics(params: {
  contractType: DigitContractCode;
  barrier?: number;
  stakeUsd: number;
  payouts?: LiveDigitPayoutMap;
  payoutRatioOverride?: number | null;
}): SignalEconomicsSnapshot {
  const { winProb } = getWinLossDigitsForContract(params.contractType, params.barrier);
  const payouts = params.payouts ?? DEFAULT_LIVE_DIGIT_PAYOUTS;
  const stake = Math.max(0, Number.isFinite(params.stakeUsd) ? params.stakeUsd : 0);
  const payoutRatio =
    typeof params.payoutRatioOverride === 'number' &&
    Number.isFinite(params.payoutRatioOverride) &&
    params.payoutRatioOverride > 0
      ? params.payoutRatioOverride
      : resolveDynamicContractPayout(params.contractType, params.barrier, payouts);

  const evPerUsd = winProb * (1 + payoutRatio) - 1;
  const evUsd = Number((stake * evPerUsd).toFixed(4));
  const houseEdgePct = Number(((1 - winProb * (1 + payoutRatio)) * 100).toFixed(2));
  const expectedCostUsd = Number((stake * Math.max(0, -evPerUsd)).toFixed(4));

  return {
    winProb,
    winProbPct: Number((winProb * 100).toFixed(1)),
    payoutRatio: Number(payoutRatio.toFixed(4)),
    payoutPct: Number((payoutRatio * 100).toFixed(1)),
    evPerUsd: Number(evPerUsd.toFixed(4)),
    evUsd,
    houseEdgePct,
    expectedCostUsd,
  };
}

/**
 * Calcula o estado da Trava de Lucro (Trailing Stop sobre o pico máximo de lucro da sessão).
 * Só arma após atingir o gatilho mínimo para que a folga (1 - lockRatio) comporte ao menos o stake base G0
 * sem encerrar a sessão prematuramente nas primeiras vitórias.
 */
export function computeTrailingProfitLockStatus(
  state: Pick<CasinoSessionState, 'sessionPnlUsd' | 'peakPnlUsd'>,
  config: DigitsCasinoConfig
): TrailingProfitLockStatus {
  const enabled = Boolean(config.trailingProfitLockEnabled);
  const lockRatio = Math.max(0.1, Math.min(0.95, config.trailingProfitLockRatio ?? 0.7));
  const activationPct = Math.max(0.1, Math.min(0.95, config.trailingProfitActivationPct ?? 0.4));
  const baseStake = clampStake(config.baseStakeUsd);

  // Garante que ao armar a trava, a folga (1 - lockRatio) * pico cubra ao menos o stake base G0
  const minPeakForBaseStake = roundCents(baseStake / Math.max(0.05, 1 - lockRatio));
  const configuredThreshold =
    config.stopWinUsd > 0 ? roundCents(config.stopWinUsd * activationPct) : minPeakForBaseStake;
  const activationThresholdUsd =
    config.stopWinUsd > 0
      ? roundCents(
          Math.min(config.stopWinUsd * 0.92, Math.max(minPeakForBaseStake, configuredThreshold))
        )
      : minPeakForBaseStake;

  const armed = enabled && activationThresholdUsd > 0 && state.peakPnlUsd >= activationThresholdUsd;
  const floorPnlUsd = armed ? roundCents(state.peakPnlUsd * lockRatio) : null;
  const roomAboveFloorUsd =
    floorPnlUsd !== null ? roundCents(state.sessionPnlUsd - floorPnlUsd) : null;

  return {
    enabled,
    armed,
    lockRatio,
    activationThresholdUsd,
    peakPnlUsd: state.peakPnlUsd,
    floorPnlUsd,
    roomAboveFloorUsd,
  };
}

function buildRecoveryLadderCore(
  config: DigitsCasinoConfig,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS
): {
  rows: RecoveryLadderRow[];
  totalMaxExposureUsd: number;
  effectiveMaxReachableStep: number;
  effectiveMaxExposureUsd: number;
  hasStopLossBlockedSteps: boolean;
  consecutiveLossProb: number;
} {
  const baseStake = clampStake(config.baseStakeUsd);
  const isHistorianDynamic = config.mode === 'HISTORIADORA_25';
  const isHistorianRecoveryActive = isHistorianDynamic && Boolean(config.historianDemoRecoveryEnabled);
  const maxSteps =
    isHistorianDynamic && !isHistorianRecoveryActive
      ? 0
      : Math.max(0, Math.min(5, Math.round(config.maxMartingaleSteps)));
  const g0Spec = resolveStepContractSpec(config.mode, config.direction, 0, payouts, []);
  const fixedDemoTarget =
    isHistorianRecoveryActive &&
    typeof config.historianDemoRecoveryTargetUsd === 'number' &&
    Number.isFinite(config.historianDemoRecoveryTargetUsd) &&
    config.historianDemoRecoveryTargetUsd > 0
      ? roundCents(config.historianDemoRecoveryTargetUsd)
      : null;
  const baseTargetProfit = fixedDemoTarget ?? roundCents(baseStake * g0Spec.payoutRatio);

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
    const blockedByStopLoss = config.stopLossUsd > 0 && cumulativeRisk > config.stopLossUsd + 0.005;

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
      blockedByStopLoss,
    });
  }

  const reachableRows = rows.filter((r) => !r.blockedByStopLoss);
  const effectiveMaxReachableStep =
    reachableRows.length > 0 ? reachableRows[reachableRows.length - 1]!.step : -1;
  const effectiveMaxExposureUsd =
    reachableRows.length > 0 ? reachableRows[reachableRows.length - 1]!.cumulativeRiskUsd : 0;
  const hasStopLossBlockedSteps = rows.some((r) => r.blockedByStopLoss);

  return {
    rows,
    totalMaxExposureUsd: cumulativeRisk,
    effectiveMaxReachableStep,
    effectiveMaxExposureUsd,
    hasStopLossBlockedSteps,
    consecutiveLossProb,
  };
}

/**
 * Calcula a probabilidade EXATA de estouro de um ciclo individual considerando vitórias parciais,
 * recuo de degrau (`cycleStep - 1`), teto de martingales, teto de exposição e trava de alternâncias W/L.
 * Para modos sem amortização parcial, reduz-se exatamente ao produto das probabilidades de perda consecutiva.
 */
function computeExactSingleCycleOutcomeProbabilities(
  config: DigitsCasinoConfig,
  payouts: LiveDigitPayoutMap,
  ladderCap: number,
  naiveConsecutiveLossProb: number
): { bustProb: number; alternationStopProb: number } {
  if (config.mode !== 'AMORTIZED_70_SPLIT') {
    return { bustProb: naiveConsecutiveLossProb, alternationStopProb: 0 };
  }

  const baseStake = clampStake(config.baseStakeUsd);
  const maxSteps = Math.max(0, Math.min(5, Math.round(config.maxMartingaleSteps)));
  const maxAlternations = Math.max(1, Math.round(config.maxAlternations));
  const g0Spec = resolveStepContractSpec(config.mode, config.direction, 0, payouts, []);
  const baseTargetProfit = roundCents(baseStake * g0Spec.payoutRatio);

  const memo = new Map<string, { bustProb: number; altProb: number }>();
  const MAX_DEPTH = 32;

  const solve = (
    cycleStep: number,
    debtCents: number,
    altCount: number,
    lastOutcome: 'won' | 'lost' | null,
    depth: number
  ): { bustProb: number; altProb: number } => {
    if (debtCents <= 0 && depth > 0) return { bustProb: 0, altProb: 0 };
    if (depth >= MAX_DEPTH) return { bustProb: 0, altProb: 0 };

    const key = `${cycleStep}|${debtCents}|${altCount}|${lastOutcome ?? 'n'}|${depth}`;
    const cached = memo.get(key);
    if (cached !== undefined) return cached;

    const cycleDebtUsd = debtCents / 100;
    const stepIndex = Math.max(0, Math.min(maxSteps, cycleStep));
    const spec = resolveStepContractSpec(config.mode, config.direction, stepIndex, payouts, []);

    let stakeUsd = baseStake;
    if (cycleDebtUsd > 0.005) {
      const desiredGain =
        spec.recoveryFraction < 1
          ? cycleDebtUsd * spec.recoveryFraction + baseTargetProfit * 0.65
          : cycleDebtUsd + baseTargetProfit;
      stakeUsd = clampStake(desiredGain / spec.payoutRatio);
      const maxAllowedCycleRisk = roundCents(ladderCap + 0.05);
      if (roundCents(cycleDebtUsd + stakeUsd) > maxAllowedCycleRisk) {
        if (config.onMaxGaleReached === 'PAUSE_SESSION') {
          const hit = { bustProb: 1, altProb: 0 };
          memo.set(key, hit);
          return hit;
        }
        const remainingRoom = roundCents(ladderCap - cycleDebtUsd);
        stakeUsd = remainingRoom >= MIN_DERIV_DIGIT_STAKE_USD ? clampStake(remainingRoom) : baseStake;
      }
    }

    const pWin = spec.winProb;
    const pLoss = 1 - pWin;
    const wasInRecovery = cycleDebtUsd > 0.005 || cycleStep > 0;

    // Ramo de vitória
    const winAltCount =
      wasInRecovery && lastOutcome === 'lost' ? altCount + 1 : altCount;
    const winProfit = roundCents(stakeUsd * spec.payoutRatio);
    const debtAfterWin = roundCents(cycleDebtUsd - winProfit);
    let winRes = { bustProb: 0, altProb: 0 };
    if (debtAfterWin > 0.005) {
      if (winAltCount >= maxAlternations) {
        // Trava de alternância encerra o ciclo sem estourar a escada (alternationStops)
        winRes = { bustProb: 0, altProb: 1 };
      } else {
        winRes = solve(
          Math.max(1, cycleStep - 1),
          Math.round(debtAfterWin * 100),
          winAltCount,
          'won',
          depth + 1
        );
      }
    }

    // Ramo de derrota
    const lossAltCount =
      wasInRecovery && lastOutcome === 'won' ? altCount + 1 : altCount;
    const debtAfterLoss = roundCents(cycleDebtUsd + stakeUsd);
    const nextStep = cycleStep + 1;
    let lossRes = { bustProb: 0, altProb: 0 };
    if (nextStep > maxSteps || debtAfterLoss >= roundCents(ladderCap - 0.02)) {
      // Estouro real do ciclo (bustedCycles: maxMartingaleSteps ou ladderCap)
      lossRes = { bustProb: 1, altProb: 0 };
    } else if (lossAltCount >= maxAlternations) {
      lossRes = { bustProb: 0, altProb: 1 };
    } else {
      lossRes = solve(
        nextStep,
        Math.round(debtAfterLoss * 100),
        lossAltCount,
        'lost',
        depth + 1
      );
    }

    const result = {
      bustProb: pWin * winRes.bustProb + pLoss * lossRes.bustProb,
      altProb: pWin * winRes.altProb + pLoss * lossRes.altProb,
    };
    memo.set(key, result);
    return result;
  };

  const out = solve(0, 0, 0, null, 0);
  return { bustProb: out.bustProb, alternationStopProb: out.altProb };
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
  effectiveMaxReachableStep: number;
  effectiveMaxExposureUsd: number;
  hasStopLossBlockedSteps: boolean;
  cycleSurvivalPct: number;
  bustProbabilityPct: number;
  naiveConsecutiveBustPct: number;
  alternationStopProbPct: number;
} {
  const core = buildRecoveryLadderCore(config, payouts);
  const { bustProb, alternationStopProb } = computeExactSingleCycleOutcomeProbabilities(
    config,
    payouts,
    core.totalMaxExposureUsd,
    core.consecutiveLossProb
  );
  const bustProbabilityPct = Number((bustProb * 100).toFixed(2));
  const cycleSurvivalPct = Number(((1 - bustProb) * 100).toFixed(2));
  const naiveConsecutiveBustPct = Number((core.consecutiveLossProb * 100).toFixed(2));
  const alternationStopProbPct = Number((alternationStopProb * 100).toFixed(2));

  return {
    rows: core.rows,
    totalMaxExposureUsd: core.totalMaxExposureUsd,
    effectiveMaxReachableStep: core.effectiveMaxReachableStep,
    effectiveMaxExposureUsd: core.effectiveMaxExposureUsd,
    hasStopLossBlockedSteps: core.hasStopLossBlockedSteps,
    cycleSurvivalPct,
    bustProbabilityPct,
    naiveConsecutiveBustPct,
    alternationStopProbPct,
  };
}

export function resolveDynamicContractPayout(
  contractType: DigitContractCode,
  barrier: number | undefined,
  payouts: LiveDigitPayoutMap
): number {
  const { winProb } = getWinLossDigitsForContract(contractType, barrier);
  if (contractType === 'DIGITEVEN' || contractType === 'DIGITODD') {
    return Math.max(0.75, payouts.payoutEvenOdd ?? payouts.payout50 ?? 0.95);
  }
  if (contractType === 'DIGITMATCH') {
    return Math.max(5.0, payouts.payoutMatch ?? payouts.benchmarkPayoutMatch ?? 7.9);
  }
  if (contractType === 'DIGITDIFF') {
    return Math.max(0.05, payouts.payoutDiff ?? payouts.benchmarkPayoutDiff ?? 0.09);
  }
  const bucket = Math.round(winProb * 10);
  if (bucket === 9) return Math.max(0.01, payouts.payoutDiff ?? payouts.benchmarkPayoutDiff ?? 0.09);
  if (bucket === 8) return Math.max(0.05, payouts.payout80);
  if (bucket === 7) return Math.max(0.15, payouts.payout70);
  if (bucket === 6) return Math.max(0.3, payouts.payout60);
  if (bucket === 5) return Math.max(0.5, payouts.payout50);
  if (bucket === 1) return Math.max(4.0, payouts.payoutMatch ?? payouts.benchmarkPayoutMatch ?? 7.9);
  const evenOdd = payouts.payoutEvenOdd ?? payouts.payout50 ?? 0.95;
  const impliedEdge = Math.max(0, 1 - 0.5 * (1 + evenOdd));
  return Math.max(0.01, Number(((1 - impliedEdge) / Math.max(0.1, winProb) - 1).toFixed(4)));
}

/**
 * Calcula a meta de lucro do ciclo a partir do contrato REALMENTE enviado na G0
 * (ou da meta fixa em USD configurada pelo usuário quando a recuperação Demo estiver ligada).
 * Nunca substitui silenciosamente Differs/Matches/Over/Under pelo payout de Par/Ímpar.
 */
export function computeG0CycleTargetProfitUsd(params: {
  config: DigitsCasinoConfig;
  payouts: LiveDigitPayoutMap;
  settledContractType?: DigitContractCode;
  settledBarrier?: number;
  settledExpectedPayoutRatio?: number;
  settledStakeUsd?: number;
  useFixedDemoTarget?: boolean;
}): number {
  const {
    config,
    payouts,
    settledContractType,
    settledBarrier,
    settledExpectedPayoutRatio,
    settledStakeUsd,
    useFixedDemoTarget = false,
  } = params;

  if (
    useFixedDemoTarget &&
    typeof config.historianDemoRecoveryTargetUsd === 'number' &&
    Number.isFinite(config.historianDemoRecoveryTargetUsd) &&
    config.historianDemoRecoveryTargetUsd > 0
  ) {
    return roundCents(config.historianDemoRecoveryTargetUsd);
  }

  const stakeBasis =
    typeof settledStakeUsd === 'number' && Number.isFinite(settledStakeUsd) && settledStakeUsd > 0
      ? clampStake(settledStakeUsd)
      : clampStake(config.baseStakeUsd);

  let payoutRatio: number;
  if (
    typeof settledExpectedPayoutRatio === 'number' &&
    Number.isFinite(settledExpectedPayoutRatio) &&
    settledExpectedPayoutRatio > 0
  ) {
    payoutRatio = settledExpectedPayoutRatio;
  } else if (settledContractType) {
    payoutRatio = resolveDynamicContractPayout(settledContractType, settledBarrier, payouts);
  } else {
    const g0Spec = resolveStepContractSpec(config.mode, config.direction, 0, payouts, []);
    payoutRatio = g0Spec.payoutRatio;
  }

  return roundCents(stakeBasis * payoutRatio);
}

/**
 * Calcula a próxima ordem exata respeitando Stop-Win, Stop-Loss (incluindo risco da próxima aposta),
 * teto de Martingale, trava de alternância, Trava de Honestidade da Historiadora e filtro opcional de ritmo.
 */
export function computeNextCasinoOrder(
  state: CasinoSessionState,
  config: DigitsCasinoConfig,
  payouts: LiveDigitPayoutMap,
  recentDigits: readonly number[],
  availableBalanceUsd?: number | null,
  historianInput?: HistorianOrderInput | null
): NextCasinoOrderPlan {
  const baseStake = clampStake(config.baseStakeUsd);
  const isHistorianRealLocked =
    config.mode === 'HISTORIADORA_25' &&
    (historianInput?.accountType === 'real' || historianInput?.strictRealAccountLock === true);
  // Em Demo na HISTORIADORA_25, recuperação G1+ é desligada por padrão (só ativa se o usuário ligar)
  const isHistorianDemoRecoveryEnabled =
    config.mode === 'HISTORIADORA_25' &&
    !isHistorianRealLocked &&
    Boolean(config.historianDemoRecoveryEnabled);
  const isHistorianFixedStakeOnly =
    config.mode === 'HISTORIADORA_25' && (isHistorianRealLocked || !isHistorianDemoRecoveryEnabled);

  const g0Spec = resolveStepContractSpec(
    config.mode,
    config.direction,
    0,
    payouts,
    recentDigits,
    state.lockedCycleSide
  );
  const fixedDemoTargetProfit =
    isHistorianDemoRecoveryEnabled &&
    typeof config.historianDemoRecoveryTargetUsd === 'number' &&
    Number.isFinite(config.historianDemoRecoveryTargetUsd) &&
    config.historianDemoRecoveryTargetUsd > 0
      ? roundCents(config.historianDemoRecoveryTargetUsd)
      : null;
  const baseTargetProfit = fixedDemoTargetProfit ?? roundCents(baseStake * g0Spec.payoutRatio);
  // Em Conta Real ou em Demo com recuperação desligada na HISTORIADORA_25: proibido G1+ mesmo com dívida salva
  const stepIndex = isHistorianFixedStakeOnly
    ? 0
    : Math.max(0, Math.min(config.maxMartingaleSteps, state.cycleStep));
  let spec = resolveStepContractSpec(
    config.mode,
    config.direction,
    stepIndex,
    payouts,
    recentDigits,
    state.lockedCycleSide
  );

  // No modo HISTORIADORA_25, sobrescreve o contrato pelo sinal vivo da hipótese (em Real ou stake fixo, SEMPRE somente o sinal vivo)
  if (
    config.mode === 'HISTORIADORA_25' &&
    (isHistorianFixedStakeOnly || stepIndex === 0) &&
    historianInput?.gateOpen &&
    historianInput.liveSignal
  ) {
    const sig = historianInput.liveSignal;
    const dynInfo = getWinLossDigitsForContract(sig.contractType, sig.barrier);
    const dynPayout = resolveDynamicContractPayout(sig.contractType, sig.barrier, payouts);
    spec = {
      ...spec,
      contractType: sig.contractType,
      barrier: sig.barrier,
      payoutRatio: dynPayout,
      benchmarkPayoutRatio: dynPayout,
      winProb: dynInfo.winProb,
    };
  }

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

  const trailingStatus = computeTrailingProfitLockStatus(state, config);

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

  if (
    trailingStatus.armed &&
    trailingStatus.floorPnlUsd !== null &&
    state.sessionPnlUsd <= trailingStatus.floorPnlUsd + 0.0001
  ) {
    return {
      shouldTrade: false,
      reason: `Trava de lucro ${Math.round(trailingStatus.lockRatio * 100)}% atingida (+$${state.sessionPnlUsd.toFixed(2)} ≤ piso +$${trailingStatus.floorPnlUsd.toFixed(2)} sobre pico +$${trailingStatus.peakPnlUsd.toFixed(2)}).`,
      contractType: spec.contractType,
      barrier: spec.barrier,
      contractLabel,
      stakeUsd: baseStake,
      stepIndex,
      expectedWinProb: spec.winProb,
      expectedPayoutRatio: spec.payoutRatio,
      winDigits,
      lossDigits,
      stopTriggered: 'TRAILING_PROFIT_LOCK',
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

  // 1b. Trava de Conta Real na HISTORIADORA_25: verifica aprovação em TODA ordem (nunca depende de stepIndex === 0)
  // e impede que qualquer dívida/passo salvo anteriormente dispare ordem ou recuperação G1+.
  if (isHistorianRealLocked) {
    if (!historianInput?.gateOpen) {
      return {
        shouldTrade: false,
        reason:
          historianInput?.gateMessage ||
          'Trava de Conta Real (Historiadora): aprovação científica inválida ou expirada.',
        contractType: spec.contractType,
        barrier: spec.barrier,
        contractLabel,
        stakeUsd: baseStake,
        stepIndex: 0,
        expectedWinProb: spec.winProb,
        expectedPayoutRatio: spec.payoutRatio,
        winDigits,
        lossDigits,
        stopTriggered: null,
        historianGateBlocked: true,
      };
    }
    if (!historianInput.liveSignal) {
      return {
        shouldTrade: false,
        reason: `Conta Real (Historiadora · Stake Fixo $${baseStake.toFixed(2)}): aguardando sinal do modelo aprovado "${historianInput.ruleName || 'selecionado'}" — sem recuperação G1+.`,
        contractType: spec.contractType,
        barrier: spec.barrier,
        contractLabel,
        stakeUsd: baseStake,
        stepIndex: 0,
        expectedWinProb: spec.winProb,
        expectedPayoutRatio: spec.payoutRatio,
        winDigits,
        lossDigits,
        stopTriggered: null,
      };
    }
  }

  // 2. Calcula stake exato para o passo atual (em Conta Real ou Demo com recuperação desligada na HISTORIADORA_25: SEMPRE stake fixo)
  let stakeUsd = baseStake;
  let cycleExposureCapped = false;
  const hasEffectiveCycleDebt = !isHistorianFixedStakeOnly && state.cycleDebtUsd > 0.005;
  if (hasEffectiveCycleDebt) {
    const targetProfit = state.cycleTargetProfitUsd > 0 ? state.cycleTargetProfitUsd : baseTargetProfit;
    const desiredGain =
      spec.recoveryFraction < 1
        ? state.cycleDebtUsd * spec.recoveryFraction + targetProfit * 0.65
        : state.cycleDebtUsd + targetProfit;
    stakeUsd = clampStake(desiredGain / spec.payoutRatio);

    // Teto rígido de exposição por ciclo (protege contra escalada em zigue-zague W/L no modo Amortizado)
    const ladder = buildRecoveryLadderCore(config, payouts);
    const maxAllowedCycleRisk = roundCents(ladder.totalMaxExposureUsd + 0.05);
    if (roundCents(state.cycleDebtUsd + stakeUsd) > maxAllowedCycleRisk) {
      cycleExposureCapped = true;
      if (config.onMaxGaleReached === 'PAUSE_SESSION') {
        return {
          shouldTrade: false,
          reason: `Teto de exposição do ciclo ($${ladder.totalMaxExposureUsd.toFixed(2)}) atingido — sessão pausada para preservar a banca.`,
          contractType: spec.contractType,
          barrier: spec.barrier,
          contractLabel,
          stakeUsd: baseStake,
          stepIndex: 0,
          expectedWinProb: g0Spec.winProb,
          expectedPayoutRatio: g0Spec.payoutRatio,
          winDigits: getWinLossDigitsForContract(g0Spec.contractType, g0Spec.barrier).winDigits,
          lossDigits: getWinLossDigitsForContract(g0Spec.contractType, g0Spec.barrier).lossDigits,
          stopTriggered: 'MAX_GALE_PAUSE',
          cycleExposureCapped: true,
        };
      }
      // Em modo RESET_CYCLE, limita o stake ao teto restante do ciclo ou reinicia em G0
      const remainingCycleRoom = roundCents(ladder.totalMaxExposureUsd - state.cycleDebtUsd);
      stakeUsd = remainingCycleRoom >= MIN_DERIV_DIGIT_STAKE_USD ? clampStake(remainingCycleRoom) : baseStake;
    }
  }

  // 3a. Proteção rígida da Trava de Lucro (Trailing Stop 70% do pico):
  // Se armada e a próxima aposta (ex.: G1/G2) puder romper o piso travado de lucro, encerra no positivo sem Martingale pesado
  if (
    trailingStatus.armed &&
    trailingStatus.floorPnlUsd !== null &&
    trailingStatus.roomAboveFloorUsd !== null &&
    stakeUsd > trailingStatus.roomAboveFloorUsd + 0.005
  ) {
    return {
      shouldTrade: false,
      reason: `Lucro protegido (+$${state.sessionPnlUsd.toFixed(2)}): próxima entrada ($${stakeUsd.toFixed(2)}) ultrapassaria a folga ($${Math.max(0, trailingStatus.roomAboveFloorUsd).toFixed(2)}) até o piso de ${Math.round(trailingStatus.lockRatio * 100)}% do pico (+$${trailingStatus.floorPnlUsd.toFixed(2)}) — sessão encerrada no verde.`,
      contractType: spec.contractType,
      barrier: spec.barrier,
      contractLabel,
      stakeUsd,
      stepIndex,
      expectedWinProb: spec.winProb,
      expectedPayoutRatio: spec.payoutRatio,
      winDigits,
      lossDigits,
      stopTriggered: 'TRAILING_PROFIT_LOCK',
      cycleExposureCapped,
    };
  }

  // 3b. Proteção rígida de Stop-Loss ANTES de enviar: nunca envia aposta que ultrapasse Stop-Loss
  // nem envia recuperação parcial mutilada que não recuperaria o ciclo
  if (config.stopLossUsd > 0) {
    const remainingBudget = roundCents(config.stopLossUsd + state.sessionPnlUsd);
    if (remainingBudget < MIN_DERIV_DIGIT_STAKE_USD || stakeUsd > remainingBudget + 0.005) {
      return {
        shouldTrade: false,
        reason:
          hasEffectiveCycleDebt
            ? `Orçamento restante do Stop-Loss ($${Math.max(0, remainingBudget).toFixed(2)}) insuficiente para G${stepIndex} ($${stakeUsd.toFixed(2)}) — sessão encerrada para proteger a banca.`
            : `Orçamento restante do Stop-Loss ($${Math.max(0, remainingBudget).toFixed(2)}) menor que o stake inicial ($${stakeUsd.toFixed(2)}).`,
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
        cycleExposureCapped,
      };
    }
  }

  // 4. Checagem de saldo real/demo disponível ANTES de acionar a corretora
  if (
    availableBalanceUsd !== null &&
    availableBalanceUsd !== undefined &&
    Number.isFinite(availableBalanceUsd) &&
    availableBalanceUsd < stakeUsd
  ) {
    return {
      shouldTrade: false,
      reason: `Saldo disponível ($${availableBalanceUsd.toFixed(2)}) insuficiente para o stake de $${stakeUsd.toFixed(2)}.`,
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
      insufficientBalance: true,
      cycleExposureCapped,
    };
  }

  // 4b. Trava de Honestidade e gatilho de bloco de 25 dígitos para a estratégia HISTORIADORA_25 (apenas entrada G0)
  if (config.mode === 'HISTORIADORA_25' && stepIndex === 0 && historianInput) {
    if (!historianInput.gateOpen) {
      return {
        shouldTrade: false,
        reason: historianInput.gateMessage,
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
        cycleExposureCapped,
        historianGateBlocked: true,
      };
    }
    if (!historianInput.liveSignal) {
      return {
        shouldTrade: false,
        reason: `Historiadora (Bloco 25): aguardando gatilho da hipótese "${historianInput.ruleName || 'selecionada'}" nos últimos 25 dígitos.`,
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
        cycleExposureCapped,
      };
    }
    if (isHistorianDemoRecoveryEnabled && historianInput.liveSignal.contractType === 'DIGITMATCH') {
      return {
        shouldTrade: false,
        reason:
          'Recuperação Demo ativa (entrada dinâmica): contratos Matches (DIGITMATCH) são excluídos da G0 devido à variância extrema (10%). Aguardando contrato elegível.',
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
        cycleExposureCapped,
      };
    }
    const maxHouseEdgePct =
      typeof config.historianMaxHouseEdgePct === 'number' &&
      Number.isFinite(config.historianMaxHouseEdgePct) &&
      config.historianMaxHouseEdgePct > 0
        ? config.historianMaxHouseEdgePct
        : 4.0;
    const liveHouseEdgePct = Number(((1 - spec.winProb * (1 + spec.payoutRatio)) * 100).toFixed(2));
    if (liveHouseEdgePct > maxHouseEdgePct + 1e-6) {
      return {
        shouldTrade: false,
        reason: `Filtro de margem da casa: ${contractLabel} tem custo real de ${liveHouseEdgePct.toFixed(2)}% no stake efetivo (acima do limite de ${maxHouseEdgePct.toFixed(2)}%). Operação bloqueada.`,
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
        cycleExposureCapped,
        historianGateBlocked: true,
      };
    }
  }

  // 5. Filtro opcional de ritmo / virtual opposite filter (só aplicado na entrada G0 para não travar recuperação)
  const filterTicks = Math.max(0, Math.min(3, Math.round(config.virtualOppositeFilter)));
  if (stepIndex === 0 && filterTicks > 0 && config.mode !== 'HISTORIADORA_25') {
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
        cycleExposureCapped,
      };
    }
  }

  const entryReason =
    config.mode === 'HISTORIADORA_25' && isHistorianRealLocked && historianInput?.liveSignal
      ? `Historiadora Real (Stake Fixo $${stakeUsd.toFixed(2)}) · ${historianInput.liveSignal.reason}`
      : config.mode === 'HISTORIADORA_25' && stepIndex === 0 && historianInput?.liveSignal
      ? `Historiadora G0 · ${historianInput.liveSignal.reason}`
      : stepIndex === 0
      ? `Entrada G0 · ${contractLabel} (${Math.round(spec.winProb * 100)}%)`
      : `Recuperação G${stepIndex} · ${contractLabel} (déficit $${state.cycleDebtUsd.toFixed(2)})`;

  return {
    shouldTrade: true,
    reason: entryReason,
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
    cycleExposureCapped,
  };
}

export interface ApplySettledTradeOptions {
  /** Conta ativa: em Conta Real no modo HISTORIADORA_25 impõe stake fixo e desativa completamente G1+ / dívida de ciclo. */
  accountType?: 'demo' | 'real';
  /** Desativa explicitamente qualquer recuperação de ciclo (G1+ e acúmulo de cycleDebtUsd). */
  disableCycleRecovery?: boolean;
}

/**
 * Aplica o resultado CONFIRMADO pela Deriv ao estado do ciclo de recuperação,
 * atualizando déficit, alternâncias W/L, drawdown e travas de segurança.
 */
export function applySettledTradeToCasinoState(
  prev: CasinoSessionState,
  config: DigitsCasinoConfig,
  settled: SettledDigitTradeInput,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS,
  options?: ApplySettledTradeOptions
): CasinoSessionState {
  const contractId =
    settled.contractId !== undefined && Number.isFinite(Number(settled.contractId))
      ? Number(settled.contractId)
      : null;
  const prevAppliedIds = Array.isArray(prev.appliedContractIds) ? prev.appliedContractIds : [];
  if (contractId !== null && prevAppliedIds.includes(contractId)) {
    return prev;
  }

  const baseStake = clampStake(config.baseStakeUsd);
  const g0Spec = resolveStepContractSpec(config.mode, config.direction, 0, payouts, []);
  const isRealAccount = options?.accountType === 'real';
  const isHistorianDynamic = config.mode === 'HISTORIADORA_25';
  const isHistorianDemoRecoveryEnabled =
    isHistorianDynamic && !isRealAccount && Boolean(config.historianDemoRecoveryEnabled);
  const disableCycleRecovery = Boolean(
    options?.disableCycleRecovery ||
      (isHistorianDynamic && (isRealAccount || !isHistorianDemoRecoveryEnabled))
  );

  const hasFixedDemoTarget =
    isHistorianDemoRecoveryEnabled &&
    typeof config.historianDemoRecoveryTargetUsd === 'number' &&
    Number.isFinite(config.historianDemoRecoveryTargetUsd) &&
    config.historianDemoRecoveryTargetUsd > 0;
  const resetTargetProfit = isHistorianDynamic
    ? hasFixedDemoTarget
      ? roundCents(config.historianDemoRecoveryTargetUsd!)
      : 0
    : roundCents(baseStake * g0Spec.payoutRatio);

  // Meta real do ciclo para a entrada G0: usa o contrato realmente enviado na G0 (ou meta fixa USD se configurada em Demo)
  const settledG0TargetProfit = computeG0CycleTargetProfitUsd({
    config,
    payouts,
    settledContractType: settled.contractType,
    settledBarrier: settled.barrier,
    settledExpectedPayoutRatio: settled.expectedPayoutRatio,
    settledStakeUsd: settled.stakeUsd,
    useFixedDemoTarget: hasFixedDemoTarget,
  });

  const deltaPnl = roundCents(settled.profitUsd);
  const sessionPnlUsd = roundCents(prev.sessionPnlUsd + deltaPnl);
  const peakPnlUsd = Math.max(prev.peakPnlUsd, sessionPnlUsd);
  const currentDrawdown = roundCents(Math.max(0, peakPnlUsd - sessionPnlUsd));
  const maxDrawdownUsd = Math.max(prev.maxDrawdownUsd, currentDrawdown);

  const settledContractType = settled.contractType ?? g0Spec.contractType;
  const settledBarrier =
    settled.contractType !== undefined ? settled.barrier : g0Spec.barrier;
  const tradeEcon = computeSignalEconomics({
    contractType: settledContractType,
    barrier: settledBarrier,
    stakeUsd: Math.max(0, settled.stakeUsd),
    payouts,
    payoutRatioOverride: settled.expectedPayoutRatio,
  });
  const expectedSessionCostUsd = Number(
    ((prev.expectedSessionCostUsd ?? 0) + tradeEcon.expectedCostUsd).toFixed(4)
  );

  const totalTrades = prev.totalTrades + 1;
  const totalWins = prev.totalWins + (settled.won ? 1 : 0);
  const totalLosses = prev.totalLosses + (settled.won ? 0 : 1);
  const currentWinStreak = settled.won ? prev.currentWinStreak + 1 : 0;
  const currentLossStreak = settled.won ? 0 : prev.currentLossStreak + 1;
  const bestWinStreak = Math.max(prev.bestWinStreak, currentWinStreak);
  const worstLossStreak = Math.max(prev.worstLossStreak, currentLossStreak);

  const wasInG0 = prev.cycleStep === 0 && prev.cycleDebtUsd <= 0.005;
  let cycleStep = prev.cycleStep;
  let cycleDebtUsd = prev.cycleDebtUsd;
  let cycleTargetProfitUsd = wasInG0
    ? settledG0TargetProfit
    : prev.cycleTargetProfitUsd > 0
    ? prev.cycleTargetProfitUsd
    : settledG0TargetProfit;
  let lockedCycleSide: 'OVER' | 'UNDER' | null = prev.lockedCycleSide ?? null;
  let alternationCount = prev.alternationCount;
  let lastOutcomeInCycle: 'won' | 'lost' | null = prev.lastOutcomeInCycle;
  let completedCycles = prev.completedCycles;
  let bustedCycles = prev.bustedCycles;
  let alternationStops = prev.alternationStops;
  let maxGaleHit = prev.maxGaleHit;
  let maxAlternationHit = prev.maxAlternationHit;
  let stopReason: CasinoSessionState['stopReason'] = prev.stopReason;
  let lastEventNote: string | null = null;

  if (disableCycleRecovery) {
    // Em Conta Real (sempre) ou em Demo com recuperação desligada na HISTORIADORA_25: stake fixo, sem G1+
    cycleStep = 0;
    cycleDebtUsd = 0;
    cycleTargetProfitUsd = resetTargetProfit;
    lockedCycleSide = null;
    alternationCount = 0;
    lastOutcomeInCycle = null;
    const scopeLabel = isRealAccount ? 'Conta Real' : 'Demo · recuperação desligada';
    if (settled.won) {
      completedCycles += 1;
      lastEventNote = `Stake fixo (${scopeLabel}): operação liquidada com ganho (+$${deltaPnl.toFixed(2)}).`;
    } else {
      lastEventNote = `Stake fixo (${scopeLabel}): perda de -$${Math.abs(deltaPnl).toFixed(2)} — sem recuperação G1+.`;
    }
  } else {
    const outcome: 'won' | 'lost' = settled.won ? 'won' : 'lost';
    const wasInRecovery = prev.cycleDebtUsd > 0.005 || prev.cycleStep > 0;
    const ladderCap = buildRecoveryLadderCore(config, payouts).totalMaxExposureUsd;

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
        cycleTargetProfitUsd = resetTargetProfit;
        lockedCycleSide = null;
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
      if (!lockedCycleSide && config.direction === 'AUTO_BALANCE') {
        lockedCycleSide = g0Spec.side;
      }
      const nextStep = cycleStep + 1;
      maxGaleHit = Math.max(maxGaleHit, Math.min(nextStep, config.maxMartingaleSteps));
      lastOutcomeInCycle = 'lost';

      if (nextStep > config.maxMartingaleSteps || cycleDebtUsd >= roundCents(ladderCap - 0.02)) {
        // Teto de martingales ou teto de exposição do ciclo atingido -> corta risco imediatamente!
        bustedCycles += 1;
        cycleStep = 0;
        cycleDebtUsd = 0;
        cycleTargetProfitUsd = resetTargetProfit;
        lockedCycleSide = null;
        alternationCount = 0;
        lastOutcomeInCycle = null;
        if (config.onMaxGaleReached === 'PAUSE_SESSION') {
          stopReason = 'MAX_GALE_PAUSE';
          lastEventNote = `Teto de ${config.maxMartingaleSteps} martingales / exposição ($${ladderCap.toFixed(2)}) atingido — sessão pausada.`;
        } else {
          lastEventNote = `Teto de ${config.maxMartingaleSteps} martingales atingido — ciclo resetado para $${baseStake.toFixed(2)} (proteção de banca).`;
        }
      } else {
        cycleStep = nextStep;
        lastEventNote = `G${cycleStep} armado · déficit $${cycleDebtUsd.toFixed(2)} (meta ciclo $${cycleTargetProfitUsd.toFixed(2)}).`;
      }
    }

    // Trava de alternância (máximo 3 transições W/L sem liquidar o ciclo)
    if (!stopReason && cycleDebtUsd > 0.005 && alternationCount >= config.maxAlternations) {
      alternationStops += 1;
      cycleStep = 0;
      cycleDebtUsd = 0;
      cycleTargetProfitUsd = resetTargetProfit;
      lockedCycleSide = null;
      alternationCount = 0;
      lastOutcomeInCycle = null;
      if (config.onMaxGaleReached === 'PAUSE_SESSION') {
        stopReason = 'MAX_ALTERNATION_PAUSE';
        lastEventNote = `Trava de alternância (${config.maxAlternations}x W/L) acionada — sessão pausada.`;
      } else {
        lastEventNote = `Trava de alternância (${config.maxAlternations}x W/L) acionada — ciclo reiniciado em G0.`;
      }
    }
  }

  // Stop-Win / Trava de Lucro 70% do Pico / Stop-Loss finais da sessão
  const trailingAfter = computeTrailingProfitLockStatus({ sessionPnlUsd, peakPnlUsd }, config);
  if (config.stopWinUsd > 0 && sessionPnlUsd >= config.stopWinUsd) {
    stopReason = 'STOP_WIN';
    lastEventNote = `Meta da sessão batida: +$${sessionPnlUsd.toFixed(2)}!`;
  } else if (
    trailingAfter.armed &&
    trailingAfter.floorPnlUsd !== null &&
    sessionPnlUsd <= trailingAfter.floorPnlUsd + 0.0001
  ) {
    stopReason = 'TRAILING_PROFIT_LOCK';
    lastEventNote = `Lucro travado (${Math.round(trailingAfter.lockRatio * 100)}% do pico): encerrado em +$${sessionPnlUsd.toFixed(2)} (pico +$${peakPnlUsd.toFixed(2)}).`;
  } else if (config.stopLossUsd > 0 && sessionPnlUsd <= -config.stopLossUsd) {
    stopReason = 'STOP_LOSS';
    lastEventNote = `Stop-Loss da sessão acionado: $${sessionPnlUsd.toFixed(2)}.`;
  }

  return {
    cycleStep,
    cycleDebtUsd,
    cycleTargetProfitUsd,
    lockedCycleSide,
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
    expectedSessionCostUsd,
    appliedContractIds:
      contractId !== null ? [...prevAppliedIds, contractId].slice(-2000) : prevAppliedIds,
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
 * Suporta tanto simulação base (do zero) quanto simulação CONDICIONAL partindo do estado real atual
 * da sessão (saldo da sessão, pico de lucro para trava de 70%, dívida e passo do ciclo).
 */
export function runDigitsMonteCarloSimulation(
  config: DigitsCasinoConfig,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS,
  options?: {
    sessions?: number;
    maxTradesPerSession?: number;
    seed?: number;
    initialState?: CasinoSessionState;
    recentDigits?: readonly number[];
  }
): MonteCarloSimulationResult {
  const sessions = Math.max(50, Math.min(5000, options?.sessions ?? 1000));
  const maxTradesPerSession = Math.max(20, Math.min(500, options?.maxTradesPerSession ?? 200));
  const rand = createMulberry32(options?.seed ?? 20261229);
  const baseInitialState = options?.initialState ?? null;
  const isConditional = Boolean(baseInitialState && baseInitialState.totalTrades > 0);
  const seedDigits =
    options?.recentDigits && options.recentDigits.length > 0
      ? options.recentDigits.slice(-25)
      : null;

  const ladder = previewRecoveryLadder(config, payouts);

  let stopWinHits = 0;
  let trailingLockHits = 0;
  let trailingLockArmedCount = 0;
  let stopLossHits = 0;
  let timeouts = 0;
  let positiveCloses = 0;
  let totalTradesSum = 0;
  let totalWinsSum = 0;
  let totalExecutedTradesSum = 0;
  let totalVolumeStakedSum = 0;
  let maxDrawdownSum = 0;
  let worstDrawdownUsd = 0;
  let within3Gales = 0;
  let within3Alts = 0;

  const finalPnls: number[] = [];
  const peakPnls: number[] = [];

  for (let s = 0; s < sessions; s += 1) {
    let state: CasinoSessionState = baseInitialState
      ? { ...baseInitialState }
      : createInitialCasinoSessionState();
    const startingTrades = state.totalTrades;
    const recentDigits: number[] = seedDigits ? [...seedDigits] : [];
    // Completa aquecimento até 10 dígitos aleatórios se necessário
    while (recentDigits.length < 10) {
      recentDigits.push(Math.floor(rand() * 10));
    }

    let ticksBudget = maxTradesPerSession * Math.max(1, config.virtualOppositeFilter + 2);
    let sessionVolumeStakedUsd = 0;

    while (
      state.totalTrades - startingTrades < maxTradesPerSession &&
      !state.stopReason &&
      ticksBudget > 0
    ) {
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

      sessionVolumeStakedUsd += plan.stakeUsd;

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

    const finalTrailingStatus = computeTrailingProfitLockStatus(state, config);
    if (finalTrailingStatus.armed) trailingLockArmedCount += 1;

    if (state.stopReason === 'STOP_WIN') stopWinHits += 1;
    else if (state.stopReason === 'TRAILING_PROFIT_LOCK') trailingLockHits += 1;
    else if (state.stopReason === 'STOP_LOSS') stopLossHits += 1;
    else timeouts += 1;

    if (state.sessionPnlUsd > 0) positiveCloses += 1;

    finalPnls.push(state.sessionPnlUsd);
    peakPnls.push(state.peakPnlUsd);
    totalTradesSum += state.totalTrades - startingTrades;
    totalWinsSum += state.totalWins;
    totalExecutedTradesSum += state.totalTrades;
    totalVolumeStakedSum += sessionVolumeStakedUsd;
    maxDrawdownSum += state.maxDrawdownUsd;
    if (state.maxDrawdownUsd > worstDrawdownUsd) worstDrawdownUsd = state.maxDrawdownUsd;
    if (state.maxGaleHit <= 3 && state.bustedCycles === 0) within3Gales += 1;
    if (state.maxAlternationHit <= 3) within3Alts += 1;
  }

  finalPnls.sort((a, b) => a - b);
  peakPnls.sort((a, b) => a - b);
  const rawMeanPnl = finalPnls.reduce((acc, v) => acc + v, 0) / sessions;
  const avgFinalPnlUsd = roundCents(rawMeanPnl);
  const expectedValueUsd = Number(rawMeanPnl.toFixed(3));
  const variancePnl =
    sessions > 1
      ? finalPnls.reduce((acc, v) => acc + (v - rawMeanPnl) ** 2, 0) / (sessions - 1)
      : 0;
  const stdErrPnl = Math.sqrt(Math.max(0, variancePnl) / sessions);
  const evCi95LowUsd = Number((rawMeanPnl - 1.96 * stdErrPnl).toFixed(3));
  const evCi95HighUsd = Number((rawMeanPnl + 1.96 * stdErrPnl).toFixed(3));

  const avgVolumeStakedUsd = roundCents(totalVolumeStakedSum / sessions);
  const expectedRoiOnVolumePct =
    avgVolumeStakedUsd > 0 ? Number(((rawMeanPnl / avgVolumeStakedUsd) * 100).toFixed(2)) : 0;

  const tailCount = Math.max(1, Math.ceil(sessions * 0.05));
  const cvar5Usd = roundCents(
    finalPnls.slice(0, tailCount).reduce((acc, v) => acc + v, 0) / tailCount
  );

  const pPos = positiveCloses / sessions;
  const sePos = Math.sqrt(Math.max(0, pPos * (1 - pPos)) / sessions);
  const positiveCloseCi95LowPct = Number((Math.max(0, pPos - 1.96 * sePos) * 100).toFixed(1));
  const positiveCloseCi95HighPct = Number((Math.min(1, pPos + 1.96 * sePos) * 100).toFixed(1));

  const medianFinalPnlUsd = finalPnls[Math.floor(sessions * 0.5)] ?? 0;
  const p10PnlUsd = finalPnls[Math.floor(sessions * 0.1)] ?? 0;
  const p90PnlUsd = finalPnls[Math.floor(sessions * 0.9)] ?? 0;
  const p75PeakPnlUsd = roundCents(peakPnls[Math.floor(sessions * 0.75)] ?? 0);
  const p90PeakPnlUsd = roundCents(peakPnls[Math.floor(sessions * 0.9)] ?? 0);

  return {
    sessions,
    maxTradesPerSession,
    stopWinHitRatePct: Number(((stopWinHits / sessions) * 100).toFixed(1)),
    trailingLockHitRatePct: Number(((trailingLockHits / sessions) * 100).toFixed(1)),
    trailingLockArmedRatePct: Number(((trailingLockArmedCount / sessions) * 100).toFixed(1)),
    stopLossHitRatePct: Number(((stopLossHits / sessions) * 100).toFixed(1)),
    timeoutRatePct: Number(((timeouts / sessions) * 100).toFixed(1)),
    positiveCloseRatePct: Number(((positiveCloses / sessions) * 100).toFixed(1)),
    positiveCloseCi95LowPct,
    positiveCloseCi95HighPct,
    avgFinalPnlUsd,
    expectedValueUsd,
    evCi95LowUsd,
    evCi95HighUsd,
    avgVolumeStakedUsd,
    expectedRoiOnVolumePct,
    cvar5Usd,
    medianFinalPnlUsd,
    p10PnlUsd,
    p90PnlUsd,
    p75PeakPnlUsd,
    p90PeakPnlUsd,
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
    isConditional,
    startingPnlUsd: baseInitialState?.sessionPnlUsd ?? 0,
    startingCycleStep: baseInitialState?.cycleStep ?? 0,
    startingDebtUsd: baseInitialState?.cycleDebtUsd ?? 0,
  };
}

export interface DigitsSessionStudyOperation {
  id: number | string;
  accountType: 'demo' | 'real';
  timestamp: number | null;
  asset: string;
  contractType: string;
  barrier?: number | string | null;
  strategy?: string | null;
  stakeUsd: number;
  status: 'won' | 'lost' | 'pending';
  profitUsd: number;
  exitQuote: string | null;
  exitDigit: number | null;
  buyAckMs: number | null;
  settlementMs: number | null;
}

export interface DigitsEquityPoint {
  tradeIndex: number;
  timestamp: number | null;
  contractId: string;
  won: boolean;
  stakeUsd: number;
  profitUsd: number;
  cumulativePnlUsd: number;
  peakPnlUsd: number;
  drawdownFromPeakUsd: number;
  exitDigit: number | null;
}

export interface DigitsStepBreakdownRow {
  stepLabel: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  totalStakedUsd: number;
  netPnlUsd: number;
  avgRealWinPayoutPct: number | null;
}

export interface DigitsSessionStudyReport {
  generatedAtIso: string;
  accountType: 'demo' | 'real';
  accountId: string | null;
  symbol: string;
  symbolLabel: string;
  pipSize: number;
  config: DigitsCasinoConfig;
  payouts: LiveDigitPayoutMap;
  stakeEfficiency: StakeEfficiencyAnalysis;
  trailingLock: TrailingProfitLockStatus;
  ladder: ReturnType<typeof previewRecoveryLadder>;
  session: {
    sessionPnlUsd: number;
    peakPnlUsd: number;
    maxDrawdownUsd: number;
    profitRetentionPct: number | null;
    totalTrades: number;
    totalWins: number;
    totalLosses: number;
    winRatePct: number;
    totalStakedUsd: number;
    grossProfitUsd: number;
    grossLossUsd: number;
    profitFactor: number | null;
    roiOnTurnoverPct: number;
    avgStakeUsd: number;
    avgWinUsd: number;
    avgLossUsd: number;
    completedCycles: number;
    bustedCycles: number;
    alternationStops: number;
    maxGaleHit: number;
    maxAlternationHit: number;
    bestWinStreak: number;
    worstLossStreak: number;
    currentWinStreak: number;
    currentLossStreak: number;
    cycleStep: number;
    cycleDebtUsd: number;
    stopReason: CasinoSessionState['stopReason'];
    lastEventNote: string | null;
  };
  stepBreakdown: DigitsStepBreakdownRow[];
  executionQuality: {
    confirmedContracts: number;
    pendingContracts: number;
    wsRttMs: number | null;
    avgWsRttMs: number | null;
    avgBuyAckMs: number | null;
    avgSettlementMs: number | null;
    maxSettlementMs: number | null;
  };
  monteCarloBaseline: MonteCarloSimulationResult;
  monteCarloConditional: MonteCarloSimulationResult;
  digitDistributionWindow: {
    windowSize: number;
    sampleSize: number;
    digits: DigitFrequencyStat[];
  };
  equityCurve: DigitsEquityPoint[];
  operations: DigitsSessionStudyOperation[];
}

export interface BuildDigitsSessionStudyReportInput {
  generatedAtIso?: string;
  accountType: 'demo' | 'real';
  accountId?: string | null;
  symbol: string;
  symbolLabel?: string;
  pipSize: number;
  config: DigitsCasinoConfig;
  payouts: LiveDigitPayoutMap;
  sessionState: CasinoSessionState;
  monteCarloBaseline: MonteCarloSimulationResult;
  monteCarloConditional: MonteCarloSimulationResult;
  recentDigits: readonly number[];
  freqWindow: number;
  operations: readonly DigitsSessionStudyOperation[];
  telemetry?: {
    confirmedContracts?: number;
    pendingContracts?: number;
    wsRttMs?: number | null;
    avgWsRttMs?: number | null;
    avgBuyAckMs?: number | null;
    avgSettlementMs?: number | null;
  };
}

/**
 * Monta o relatório estruturado completo da sessão de Deriv Digits para estudos,
 * incluindo curva de patrimônio, métricas financeiras (volume, ROI, profit factor, retenção de pico),
 * qualidade de execução na Deriv, distribuição de dígitos e comparação Monte Carlo base vs. condicional.
 */
export function buildDigitsSessionStudyReport(
  input: BuildDigitsSessionStudyReportInput
): DigitsSessionStudyReport {
  const generatedAtIso = input.generatedAtIso ?? new Date().toISOString();
  const ladder = previewRecoveryLadder(input.config, input.payouts);
  const stakeEfficiency = analyzeStakeEfficiency(input.config, input.payouts);
  const trailingLock = computeTrailingProfitLockStatus(input.sessionState, input.config);
  const digits = computeDigitDistribution(input.recentDigits, input.freqWindow);

  // Ordena operações cronologicamente (mais antiga -> mais recente), com desempate por contract_id numérico
  const parseNumericId = (id: number | string): number => {
    const n = Number(id);
    return Number.isFinite(n) ? n : 0;
  };
  const orderedOps = [...input.operations].sort((a, b) => {
    const ta = typeof a.timestamp === 'number' && Number.isFinite(a.timestamp) ? a.timestamp : 0;
    const tb = typeof b.timestamp === 'number' && Number.isFinite(b.timestamp) ? b.timestamp : 0;
    if (ta !== tb) return ta - tb;
    return parseNumericId(a.id) - parseNumericId(b.id);
  });
  const settledOps = orderedOps.filter((op) => op.status === 'won' || op.status === 'lost');

  let totalStakedUsd = 0;
  let grossProfitUsd = 0;
  let grossLossUsd = 0;
  let winCountFromOps = 0;
  let lossCountFromOps = 0;
  let cumulativePnlUsd = 0;
  let runningPeakUsd = 0;
  const equityCurve: DigitsEquityPoint[] = [];

  const buyAcks: number[] = [];
  const settlements: number[] = [];
  const stepAgg = new Map<
    string,
    {
      trades: number;
      wins: number;
      losses: number;
      totalStakedUsd: number;
      netPnlUsd: number;
      winPayoutRatios: number[];
    }
  >();

  for (const op of settledOps) {
    const stake = Number.isFinite(op.stakeUsd) ? op.stakeUsd : 0;
    const profit = Number.isFinite(op.profitUsd) ? op.profitUsd : 0;
    totalStakedUsd += stake;
    if (op.status === 'won') {
      grossProfitUsd += Math.max(0, profit);
      winCountFromOps += 1;
    } else {
      grossLossUsd += Math.abs(profit);
      lossCountFromOps += 1;
    }
    cumulativePnlUsd = roundCents(cumulativePnlUsd + profit);
    runningPeakUsd = Math.max(runningPeakUsd, cumulativePnlUsd);
    const drawdownFromPeakUsd = roundCents(Math.max(0, runningPeakUsd - cumulativePnlUsd));

    const stepMatch = String(op.strategy || '').match(/\b(G\d+)\b/i);
    const stepLabel = stepMatch ? stepMatch[1].toUpperCase() : 'Outro';
    const bucket = stepAgg.get(stepLabel) ?? {
      trades: 0,
      wins: 0,
      losses: 0,
      totalStakedUsd: 0,
      netPnlUsd: 0,
      winPayoutRatios: [],
    };
    bucket.trades += 1;
    if (op.status === 'won') {
      bucket.wins += 1;
      if (stake > 0) bucket.winPayoutRatios.push((profit / stake) * 100);
    } else {
      bucket.losses += 1;
    }
    bucket.totalStakedUsd = roundCents(bucket.totalStakedUsd + stake);
    bucket.netPnlUsd = roundCents(bucket.netPnlUsd + profit);
    stepAgg.set(stepLabel, bucket);

    equityCurve.push({
      tradeIndex: equityCurve.length + 1,
      timestamp: op.timestamp,
      contractId: String(op.id),
      won: op.status === 'won',
      stakeUsd: roundCents(stake),
      profitUsd: roundCents(profit),
      cumulativePnlUsd,
      peakPnlUsd: roundCents(runningPeakUsd),
      drawdownFromPeakUsd,
      exitDigit: op.exitDigit,
    });

    if (typeof op.buyAckMs === 'number' && Number.isFinite(op.buyAckMs) && op.buyAckMs >= 0) {
      buyAcks.push(op.buyAckMs);
    }
    if (
      typeof op.settlementMs === 'number' &&
      Number.isFinite(op.settlementMs) &&
      op.settlementMs >= 0
    ) {
      settlements.push(op.settlementMs);
    }
  }

  const stepBreakdown: DigitsStepBreakdownRow[] = Array.from(stepAgg.entries())
    .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([stepLabel, b]) => ({
      stepLabel,
      trades: b.trades,
      wins: b.wins,
      losses: b.losses,
      winRatePct: b.trades > 0 ? Number(((b.wins / b.trades) * 100).toFixed(1)) : 0,
      totalStakedUsd: b.totalStakedUsd,
      netPnlUsd: b.netPnlUsd,
      avgRealWinPayoutPct:
        b.winPayoutRatios.length > 0
          ? Number(
              (
                b.winPayoutRatios.reduce((acc, v) => acc + v, 0) / b.winPayoutRatios.length
              ).toFixed(1)
            )
          : null,
    }));

  totalStakedUsd = roundCents(totalStakedUsd);
  grossProfitUsd = roundCents(grossProfitUsd);
  grossLossUsd = roundCents(grossLossUsd);

  const st = input.sessionState;
  const effectiveTrades = st.totalTrades > 0 ? st.totalTrades : settledOps.length;
  const effectiveWins = st.totalTrades > 0 ? st.totalWins : winCountFromOps;
  const effectiveLosses = st.totalTrades > 0 ? st.totalLosses : lossCountFromOps;
  const winRatePct =
    effectiveTrades > 0 ? Number(((effectiveWins / effectiveTrades) * 100).toFixed(1)) : 0;

  const profitRetentionPct =
    st.peakPnlUsd > 0.005 ? Number(((st.sessionPnlUsd / st.peakPnlUsd) * 100).toFixed(1)) : null;

  const profitFactor =
    grossLossUsd > 0.005
      ? Number((grossProfitUsd / grossLossUsd).toFixed(2))
      : grossProfitUsd > 0.005
      ? 999
      : null;

  const roiOnTurnoverPct =
    totalStakedUsd > 0.005
      ? Number((((st.totalTrades > 0 ? st.sessionPnlUsd : cumulativePnlUsd) / totalStakedUsd) * 100).toFixed(2))
      : 0;

  const avgStakeUsd =
    settledOps.length > 0 ? roundCents(totalStakedUsd / settledOps.length) : clampStake(input.config.baseStakeUsd);
  const avgWinUsd = winCountFromOps > 0 ? roundCents(grossProfitUsd / winCountFromOps) : 0;
  const avgLossUsd = lossCountFromOps > 0 ? roundCents(grossLossUsd / lossCountFromOps) : 0;

  const avgBuyAckMs =
    buyAcks.length > 0
      ? Math.round(buyAcks.reduce((acc, v) => acc + v, 0) / buyAcks.length)
      : input.telemetry?.avgBuyAckMs ?? null;
  const avgSettlementMs =
    settlements.length > 0
      ? Math.round(settlements.reduce((acc, v) => acc + v, 0) / settlements.length)
      : input.telemetry?.avgSettlementMs ?? null;
  const maxSettlementMs = settlements.length > 0 ? Math.max(...settlements) : null;

  return {
    generatedAtIso,
    accountType: input.accountType,
    accountId: input.accountId ?? null,
    symbol: input.symbol,
    symbolLabel: input.symbolLabel || input.symbol,
    pipSize: input.pipSize,
    config: { ...input.config },
    payouts: { ...input.payouts },
    stakeEfficiency,
    trailingLock,
    ladder,
    session: {
      sessionPnlUsd: st.sessionPnlUsd,
      peakPnlUsd: st.peakPnlUsd,
      maxDrawdownUsd: st.maxDrawdownUsd,
      profitRetentionPct,
      totalTrades: effectiveTrades,
      totalWins: effectiveWins,
      totalLosses: effectiveLosses,
      winRatePct,
      totalStakedUsd,
      grossProfitUsd,
      grossLossUsd,
      profitFactor,
      roiOnTurnoverPct,
      avgStakeUsd,
      avgWinUsd,
      avgLossUsd,
      completedCycles: st.completedCycles,
      bustedCycles: st.bustedCycles,
      alternationStops: st.alternationStops,
      maxGaleHit: st.maxGaleHit,
      maxAlternationHit: st.maxAlternationHit,
      bestWinStreak: st.bestWinStreak,
      worstLossStreak: st.worstLossStreak,
      currentWinStreak: st.currentWinStreak,
      currentLossStreak: st.currentLossStreak,
      cycleStep: st.cycleStep,
      cycleDebtUsd: st.cycleDebtUsd,
      stopReason: st.stopReason,
      lastEventNote: st.lastEventNote,
    },
    stepBreakdown,
    executionQuality: {
      confirmedContracts: input.telemetry?.confirmedContracts ?? settledOps.length,
      pendingContracts:
        input.telemetry?.pendingContracts ??
        orderedOps.filter((op) => op.status === 'pending').length,
      wsRttMs: input.telemetry?.wsRttMs ?? null,
      avgWsRttMs: input.telemetry?.avgWsRttMs ?? null,
      avgBuyAckMs,
      avgSettlementMs,
      maxSettlementMs,
    },
    monteCarloBaseline: input.monteCarloBaseline,
    monteCarloConditional: input.monteCarloConditional,
    digitDistributionWindow: {
      windowSize: input.freqWindow,
      sampleSize: Math.min(input.recentDigits.length, input.freqWindow),
      digits,
    },
    equityCurve,
    operations: orderedOps,
  };
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

/**
 * Exporta o relatório da sessão em formato CSV compatível com Excel e Google Sheets,
 * trazendo o bloco de metadados da sessão seguido pela tabela completa de ordens confirmadas.
 */
export function formatDigitsStudyReportCsv(report: DigitsSessionStudyReport): string {
  const strategyName =
    CASINO_STRATEGY_PROFILES.find((p) => p.id === report.config.mode)?.name ?? report.config.mode;

  const lines: string[] = [
    ['Relatorio', 'Deriv Digits — Estudo de Sessao'].map(escapeCsvCell).join(','),
    ['Gerado em (ISO)', report.generatedAtIso].map(escapeCsvCell).join(','),
    ['Conta', `${report.accountType.toUpperCase()}${report.accountId ? ` (${report.accountId})` : ''}`]
      .map(escapeCsvCell)
      .join(','),
    ['Ativo', `${report.symbolLabel} (${report.symbol})`, 'pip_size', report.pipSize]
      .map(escapeCsvCell)
      .join(','),
    [
      'Estrategia',
      strategyName,
      'Direcao',
      report.config.direction,
      'Stake Base USD',
      report.config.baseStakeUsd.toFixed(2),
      'Max Gales',
      report.config.maxMartingaleSteps,
      'Max Alternancias',
      report.config.maxAlternations,
    ]
      .map(escapeCsvCell)
      .join(','),
    [
      'Stop-Win USD',
      report.config.stopWinUsd.toFixed(2),
      'Stop-Loss USD',
      report.config.stopLossUsd.toFixed(2),
      'Trava Pico Ativa',
      report.trailingLock.enabled ? 'SIM' : 'NAO',
      'Trava % Pico',
      `${Math.round(report.trailingLock.lockRatio * 100)}%`,
      'Piso Travado USD',
      report.trailingLock.floorPnlUsd !== null ? report.trailingLock.floorPnlUsd.toFixed(2) : '',
    ]
      .map(escapeCsvCell)
      .join(','),
    [
      'PnL Sessao USD',
      report.session.sessionPnlUsd.toFixed(2),
      'Pico PnL USD',
      report.session.peakPnlUsd.toFixed(2),
      'Max Drawdown USD',
      report.session.maxDrawdownUsd.toFixed(2),
      'Trades',
      report.session.totalTrades,
      'Taxa Acerto %',
      report.session.winRatePct.toFixed(1),
      'Volume Apostado USD',
      report.session.totalStakedUsd.toFixed(2),
      'ROI Giro %',
      report.session.roiOnTurnoverPct.toFixed(2),
      'Profit Factor',
      report.session.profitFactor !== null ? report.session.profitFactor.toFixed(2) : '',
    ]
      .map(escapeCsvCell)
      .join(','),
    '',
    [
      'Trade #',
      'Data/Hora (ISO)',
      'Conta',
      'Contrato ID',
      'Ativo',
      'Tipo Contrato',
      'Barreira',
      'Estrategia/Passo',
      'Status',
      'Stake USD',
      'Resultado USD',
      'PnL Acumulado USD',
      'Drawdown do Pico USD',
      'Cotacao Saida',
      'Digito Saida',
      'Buy ACK (ms)',
      'Liquidacao (ms)',
    ]
      .map(escapeCsvCell)
      .join(','),
  ];

  const equityByContract = new Map<string, DigitsEquityPoint>();
  for (const pt of report.equityCurve) {
    equityByContract.set(pt.contractId, pt);
  }

  report.operations.forEach((op, idx) => {
    const eq = equityByContract.get(String(op.id));
    lines.push(
      [
        idx + 1,
        op.timestamp ? new Date(op.timestamp).toISOString() : '',
        op.accountType.toUpperCase(),
        op.id,
        op.asset,
        op.contractType,
        op.barrier ?? '',
        op.strategy ?? '',
        op.status.toUpperCase(),
        op.stakeUsd.toFixed(2),
        op.status === 'pending' ? '' : op.profitUsd.toFixed(2),
        eq ? eq.cumulativePnlUsd.toFixed(2) : '',
        eq ? eq.drawdownFromPeakUsd.toFixed(2) : '',
        op.exitQuote ?? '',
        op.exitDigit ?? '',
        op.buyAckMs ?? '',
        op.settlementMs ?? '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  });

  return lines.join('\n');
}

/**
 * Formata o relatório completo da sessão em Markdown legível para copiar, arquivar ou revisar estudos.
 */
export function formatDigitsStudyReportMarkdown(report: DigitsSessionStudyReport): string {
  const strategyName =
    CASINO_STRATEGY_PROFILES.find((p) => p.id === report.config.mode)?.name ?? report.config.mode;
  const fmtSigned = (v: number) => `${v > 0 ? '+' : v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`;
  const s = report.session;
  const eq = report.executionQuality;
  const mcBase = report.monteCarloBaseline;
  const mcCond = report.monteCarloConditional;

  const lines: string[] = [
    `# Relatório de Estudo — Deriv Digits`,
    ``,
    `- **Gerado em:** ${report.generatedAtIso}`,
    `- **Conta:** ${report.accountType.toUpperCase()}${report.accountId ? ` (${report.accountId})` : ''}`,
    `- **Ativo:** ${report.symbolLabel} (\`${report.symbol}\`, pip_size=${report.pipSize})`,
    `- **Estratégia:** ${strategyName} · Direção \`${report.config.direction}\` · Stake base $${report.config.baseStakeUsd.toFixed(2)} · Duração ${report.config.durationTicks} tick(s)`,
    `- **Payouts Deriv (${report.payouts.source} · stake $${(report.payouts.quotedStakeUsd ?? report.config.baseStakeUsd).toFixed(2)}):** 70% +${(report.payouts.payout70 * 100).toFixed(1)}% | 60% +${(report.payouts.payout60 * 100).toFixed(1)}% | 50% +${(report.payouts.payout50 * 100).toFixed(1)}% | Par/Ímpar +${((report.payouts.payoutEvenOdd ?? report.payouts.payout50) * 100).toFixed(1)}%`,
    `- **Eficiência do Stake (G0):** Margem real da casa ${report.stakeEfficiency.actualHouseEdgePct.toFixed(2)}% (referência $10: ${report.stakeEfficiency.benchmarkHouseEdgePct.toFixed(2)}%${
      report.stakeEfficiency.roundingPenaltyPct > 0.1
        ? ` · penalidade de arredondamento +${report.stakeEfficiency.roundingPenaltyPct.toFixed(2)} p.p.`
        : ''
    })`,
    `- **Limites:** Stop-Win +$${report.config.stopWinUsd.toFixed(2)} · Stop-Loss -$${report.config.stopLossUsd.toFixed(2)} · Máx. Gales ${report.config.maxMartingaleSteps} (exposição escada $${report.ladder.totalMaxExposureUsd.toFixed(2)}) · Máx. Alternâncias ${report.config.maxAlternations}`,
    `- **Trava de Lucro no Pico:** ${
      report.trailingLock.enabled
        ? `${Math.round(report.trailingLock.lockRatio * 100)}% do pico (gatilho +$${report.trailingLock.activationThresholdUsd.toFixed(2)}) · ${
            report.trailingLock.armed && report.trailingLock.floorPnlUsd !== null
              ? `ARMADA (piso +$${report.trailingLock.floorPnlUsd.toFixed(2)})`
              : 'Aguardando gatilho'
          }`
        : 'Desligada'
    }`,
    ``,
    `## 1. Desempenho Financeiro & Risco da Sessão`,
    `- **Resultado Líquido:** ${fmtSigned(s.sessionPnlUsd)}`,
    `- **Pico Máximo:** +$${s.peakPnlUsd.toFixed(2)}${
      s.profitRetentionPct !== null ? ` (Retenção do pico: ${s.profitRetentionPct.toFixed(1)}%)` : ''
    }`,
    `- **Drawdown Máximo:** -$${s.maxDrawdownUsd.toFixed(2)}`,
    `- **Operações:** ${s.totalTrades} (${s.totalWins} vitórias / ${s.totalLosses} derrotas · Acerto ${s.winRatePct.toFixed(1)}%)`,
    `- **Volume Apostado:** $${s.totalStakedUsd.toFixed(2)} · **ROI sobre Giro:** ${s.roiOnTurnoverPct.toFixed(2)}%`,
    `- **Bruto Ganho / Perdido:** +$${s.grossProfitUsd.toFixed(2)} / -$${s.grossLossUsd.toFixed(2)} · **Profit Factor:** ${
      s.profitFactor !== null ? (s.profitFactor >= 999 ? '∞' : s.profitFactor.toFixed(2)) : '—'
    }`,
    `- **Ciclos:** ${s.completedCycles} concluídos · ${s.bustedCycles} estouraram teto · ${s.alternationStops} travas de alternância`,
    `- **Extremos:** Máx. Gale atingido G${s.maxGaleHit} · Máx. Alternâncias ${s.maxAlternationHit} · Melhor seq. vitórias ${s.bestWinStreak} · Pior seq. derrotas ${s.worstLossStreak}`,
    `- **Status Final / Motivo de Parada:** ${s.stopReason ?? 'EM ANDAMENTO'}${
      s.lastEventNote ? ` — ${s.lastEventNote}` : ''
    }`,
    ...(report.stepBreakdown.length > 0
      ? [
          ``,
          `### Desempenho por Etapa do Ciclo`,
          `| Etapa | Trades | Vitórias | Derrotas | Acerto | Payout Real | Volume | Resultado |`,
          `|---|---:|---:|---:|---:|---:|---:|---:|`,
          ...report.stepBreakdown.map(
            (b) =>
              `| ${b.stepLabel} | ${b.trades} | ${b.wins} | ${b.losses} | ${b.winRatePct.toFixed(1)}% | ${
                b.avgRealWinPayoutPct !== null ? `+${b.avgRealWinPayoutPct.toFixed(1)}%` : '—'
              } | $${b.totalStakedUsd.toFixed(2)} | ${fmtSigned(b.netPnlUsd)} |`
          ),
        ]
      : []),
    ``,
    `## 2. Qualidade de Execução (Deriv WebSocket)`,
    `- **Contratos Confirmados / Pendentes:** ${eq.confirmedContracts} / ${eq.pendingContracts}`,
    `- **RTT WebSocket (Ping Deriv):** atual ${eq.wsRttMs !== null ? `${eq.wsRttMs}ms` : '—'} · média ${eq.avgWsRttMs !== null ? `${eq.avgWsRttMs}ms` : '—'}`,
    `- **Latência Média Buy ACK / Liquidação:** ${eq.avgBuyAckMs !== null ? `${eq.avgBuyAckMs}ms` : '—'} / ${eq.avgSettlementMs !== null ? `${eq.avgSettlementMs}ms` : '—'}${
      eq.maxSettlementMs !== null ? ` (máx. ${eq.maxSettlementMs}ms)` : ''
    }`,
    ``,
    `## 3. Referência Estatística Monte Carlo`,
    `- **Base (do zero, ${mcBase.sessions} sessões):** Verde ${mcBase.positiveCloseRatePct.toFixed(1)}% (IC95% ${mcBase.positiveCloseCi95LowPct.toFixed(1)}%–${mcBase.positiveCloseCi95HighPct.toFixed(1)}% · Meta ${mcBase.stopWinHitRatePct.toFixed(1)}% + Trava ${mcBase.trailingLockHitRatePct.toFixed(1)}%) · Stop-Loss ${mcBase.stopLossHitRatePct.toFixed(1)}% · EV ${fmtSigned(mcBase.expectedValueUsd)} (IC95% ${fmtSigned(mcBase.evCi95LowUsd)} a ${fmtSigned(mcBase.evCi95HighUsd)}) · Volume médio $${mcBase.avgVolumeStakedUsd.toFixed(2)} (${mcBase.expectedRoiOnVolumePct.toFixed(2)}%) · CVaR 5% ${fmtSigned(mcBase.cvar5Usd)} · Mediana ${fmtSigned(mcBase.medianFinalPnlUsd)}`,
    `- **Condicional (estado atual, ${mcCond.sessions} sessões):** Verde ${mcCond.positiveCloseRatePct.toFixed(1)}% (IC95% ${mcCond.positiveCloseCi95LowPct.toFixed(1)}%–${mcCond.positiveCloseCi95HighPct.toFixed(1)}% · Meta ${mcCond.stopWinHitRatePct.toFixed(1)}% + Trava ${mcCond.trailingLockHitRatePct.toFixed(1)}%) · Stop-Loss ${mcCond.stopLossHitRatePct.toFixed(1)}% · EV ${fmtSigned(mcCond.expectedValueUsd)} (IC95% ${fmtSigned(mcCond.evCi95LowUsd)} a ${fmtSigned(mcCond.evCi95HighUsd)}) · Volume médio $${mcCond.avgVolumeStakedUsd.toFixed(2)} (${mcCond.expectedRoiOnVolumePct.toFixed(2)}%) · CVaR 5% ${fmtSigned(mcCond.cvar5Usd)} · Mediana ${fmtSigned(mcCond.medianFinalPnlUsd)}`,
    ``,
    `## 4. Distribuição dos Dígitos (últimos ${report.digitDistributionWindow.sampleSize} ticks)`,
    report.digitDistributionWindow.digits
      .map((d) => `D${d.digit}: ${d.pct.toFixed(1)}% (${d.count})`)
      .join(' · '),
    ``,
    `## 5. Histórico de Operações (${report.operations.length})`,
  ];

  if (report.operations.length === 0) {
    lines.push(`_Nenhuma operação executada nesta sessão até o momento._`);
  } else {
    lines.push(
      `| # | Contrato | Tipo | Stake | Resultado | Acumulado | Dígito | Liquidação |`,
      `|---:|---|---|---:|---:|---:|---:|---:|`
    );
    const equityByContract = new Map<string, DigitsEquityPoint>();
    for (const pt of report.equityCurve) {
      equityByContract.set(pt.contractId, pt);
    }
    report.operations.forEach((op, idx) => {
      const pt = equityByContract.get(String(op.id));
      lines.push(
        `| ${idx + 1} | #${op.id} | ${op.contractType}${op.barrier !== undefined && op.barrier !== null ? ` (${op.barrier})` : ''} | $${op.stakeUsd.toFixed(2)} | ${
          op.status === 'pending' ? 'Pendente' : fmtSigned(op.profitUsd)
        } | ${pt ? fmtSigned(pt.cumulativePnlUsd) : '—'} | ${op.exitDigit ?? '—'} | ${
          op.settlementMs !== null ? `${op.settlementMs}ms` : '—'
        } |`
      );
    });
  }

  return lines.join('\n');
}
