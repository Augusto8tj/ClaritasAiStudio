// /src/features/trading/services/execution-safety-guard.ts
// Motor determinístico compartilhado de segurança pré-execução para todos os laboratórios Claritas.
// Garante travas homogêneas contra dados defasados (stale), sobre-exposição de banca,
// estouro de Stop-Loss diário, meta atingida e sequências de perdas consecutivas.

import type { Operation } from '@/lib/types';

export type SafetyBlockCode =
  | 'STALE_FEED'
  | 'INVALID_STAKE'
  | 'INSUFFICIENT_BALANCE'
  | 'STAKE_EXCEEDS_BANKROLL_CAP'
  | 'DAILY_STOP_LOSS'
  | 'DAILY_PROFIT_TARGET'
  | 'CONSECUTIVE_LOSSES'
  | 'MAX_OPEN_POSITIONS';

export interface PreTradeSafetyInput {
  stake: number;
  accountBalance: number | null;
  dailyPnL: number;
  dailyLossLimit: number;
  dailyProfitTarget?: number;
  consecutiveLosses: number;
  maxConsecutiveLosses: number;
  openPositionsCount?: number;
  maxOpenPositions?: number;
  /** Epoch em segundos (formato padrão Deriv ticks/candles) do último dado recebido */
  latestDataEpochSec?: number | null;
  /** Tolerância máxima de atraso do feed em segundos (padrão: 150s para velas 1m, 45s para ticks) */
  maxStaleSeconds?: number;
  /** Teto máximo do stake como fração do saldo da conta (padrão: 0.05 = 5%) */
  maxStakePctOfBalance?: number;
  /** Piso mínimo permitido em USD para contas pequenas (padrão: 1.0) */
  minAllowedStakeFloor?: number;
  /** Timestamp atual opcional para testes determinísticos */
  nowMs?: number;
}

export interface PreTradeSafetyResult {
  allowed: boolean;
  code?: SafetyBlockCode;
  reason?: string;
  shouldPauseAutopilot?: boolean;
}

export function clampSafeStake(
  rawStake: number,
  accountBalance: number | null,
  maxStakePctOfBalance = 0.05,
  minAllowedStakeFloor = 0.35
): number {
  const safeRaw = Number.isFinite(rawStake) ? Math.max(minAllowedStakeFloor, rawStake) : minAllowedStakeFloor;
  if (accountBalance === null || !Number.isFinite(accountBalance) || accountBalance <= 0) {
    return Number(safeRaw.toFixed(2));
  }
  const pctCap = Math.max(minAllowedStakeFloor, accountBalance * maxStakePctOfBalance);
  const hardCap = Math.min(accountBalance, pctCap);
  return Number(Math.max(minAllowedStakeFloor, Math.min(safeRaw, hardCap)).toFixed(2));
}

export function countTodayConsecutiveLosses(operations: Operation[], initiatorFilter?: string): number {
  const today = new Date().toDateString();
  const closedToday = operations
    .filter((op) => {
      if (op.status !== 'won' && op.status !== 'lost') return false;
      if (new Date(op.timestamp).toDateString() !== today) return false;
      if (initiatorFilter && op.initiator !== initiatorFilter) return false;
      return true;
    })
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  let losses = 0;
  for (const op of closedToday) {
    if (op.status === 'lost') losses += 1;
    else break;
  }
  return losses;
}

export function computeTodayPnL(operations: Operation[], initiatorFilter?: string): number {
  const today = new Date().toDateString();
  return operations
    .filter((op) => {
      if (op.status === 'pending') return false;
      if (new Date(op.timestamp).toDateString() !== today) return false;
      if (initiatorFilter && op.initiator !== initiatorFilter) return false;
      return true;
    })
    .reduce((sum, op) => sum + (op.result || 0), 0);
}

export function evaluatePreTradeSafety(input: PreTradeSafetyInput): PreTradeSafetyResult {
  const {
    stake,
    accountBalance,
    dailyPnL,
    dailyLossLimit,
    dailyProfitTarget,
    consecutiveLosses,
    maxConsecutiveLosses,
    openPositionsCount = 0,
    maxOpenPositions = 1,
    latestDataEpochSec,
    maxStaleSeconds = 150,
    maxStakePctOfBalance = 0.05,
    minAllowedStakeFloor = 1.0,
    nowMs = Date.now(),
  } = input;

  // 1. Limite de Perda Diária (Kill-Switch prioritário)
  if (dailyLossLimit > 0 && dailyPnL <= -dailyLossLimit) {
    return {
      allowed: false,
      code: 'DAILY_STOP_LOSS',
      reason: `Stop-Loss diário atingido (P&L $${dailyPnL.toFixed(2)} <= -$${dailyLossLimit.toFixed(2)}).`,
      shouldPauseAutopilot: true,
    };
  }

  // 2. Meta Diária de Lucro
  if (dailyProfitTarget !== undefined && dailyProfitTarget > 0 && dailyPnL >= dailyProfitTarget) {
    return {
      allowed: false,
      code: 'DAILY_PROFIT_TARGET',
      reason: `Meta diária de lucro atingida (P&L +$${dailyPnL.toFixed(2)} >= +$${dailyProfitTarget.toFixed(2)}).`,
      shouldPauseAutopilot: true,
    };
  }

  // 3. Circuit Breaker de Perdas Consecutivas
  if (maxConsecutiveLosses > 0 && consecutiveLosses >= maxConsecutiveLosses) {
    return {
      allowed: false,
      code: 'CONSECUTIVE_LOSSES',
      reason: `Pausa de proteção: ${consecutiveLosses} perdas consecutivas atingiram o limite (${maxConsecutiveLosses}).`,
      shouldPauseAutopilot: true,
    };
  }

  // 4. Exposição Simultânea
  if (openPositionsCount >= maxOpenPositions) {
    return {
      allowed: false,
      code: 'MAX_OPEN_POSITIONS',
      reason: `Limite de posições simultâneas (${maxOpenPositions}) já atingido.`,
      shouldPauseAutopilot: false,
    };
  }

  // 5. Proteção Anti-Stale (Feed defasado ou mercado fechado)
  if (latestDataEpochSec !== undefined && latestDataEpochSec !== null) {
    const ageSeconds = Math.floor(nowMs / 1000) - latestDataEpochSec;
    if (ageSeconds > maxStaleSeconds) {
      return {
        allowed: false,
        code: 'STALE_FEED',
        reason: `Feed de mercado defasado há ${ageSeconds}s (limite: ${maxStaleSeconds}s). Execução bloqueada.`,
        shouldPauseAutopilot: false,
      };
    }
  }

  // 6. Validação de Stake vs Saldo e Teto de Banca (<= 5% por padrão)
  if (!Number.isFinite(stake) || stake <= 0) {
    return {
      allowed: false,
      code: 'INVALID_STAKE',
      reason: 'Stake inválido para execução.',
      shouldPauseAutopilot: false,
    };
  }

  if (accountBalance !== null && Number.isFinite(accountBalance)) {
    if (stake > accountBalance) {
      return {
        allowed: false,
        code: 'INSUFFICIENT_BALANCE',
        reason: `Stake ($${stake.toFixed(2)}) excede o saldo disponível ($${accountBalance.toFixed(2)}).`,
        shouldPauseAutopilot: true,
      };
    }
    const maxSafeStake = Math.max(minAllowedStakeFloor, accountBalance * maxStakePctOfBalance);
    if (stake > maxSafeStake + 0.001) {
      return {
        allowed: false,
        code: 'STAKE_EXCEEDS_BANKROLL_CAP',
        reason: `Stake ($${stake.toFixed(2)}) excede o teto de segurança (${(maxStakePctOfBalance * 100).toFixed(0)}% da banca = $${maxSafeStake.toFixed(2)}).`,
        shouldPauseAutopilot: false,
      };
    }
  }

  return { allowed: true };
}

export type LabReadinessTier = 'PRODUCTION_RESEARCH' | 'DEMO_READY' | 'EXPERIMENTAL_ONLY';

export interface LabReadinessItem {
  route: string;
  name: string;
  category: 'Suíte Quant' | 'Laboratórios Deriv' | 'Experimental';
  tier: LabReadinessTier;
  tierLabel: string;
  liveCapitalAllowed: boolean;
  summary: string;
  prerequisites: string;
}

/**
 * Matriz auditada de prontidão operacional dos laboratórios do Claritas.
 * Transparente sobre o que é pronto para pesquisa, pronto para validação em Demo
 * e o que exige validação estatística prévia antes de qualquer capital real.
 */
export const LAB_READINESS_MATRIX: LabReadinessItem[] = [
  {
    route: '/backtesting',
    name: 'Backtesting Estatístico & Monte Carlo',
    category: 'Suíte Quant',
    tier: 'PRODUCTION_RESEARCH',
    tierLabel: 'Pronto p/ Pesquisa',
    liveCapitalAllowed: false,
    summary: 'Motor 100% determinístico (Holm, IC Wilson 95%, Walk-Forward 70/30, OOS e Monte Carlo V26). Não envia ordens.',
    prerequisites: 'Use sempre como etapa 1 para aprovar qualquer estratégia antes de ir à conta Demo.',
  },
  {
    route: '/forex-lab',
    name: 'Forex Lab',
    category: 'Suíte Quant',
    tier: 'PRODUCTION_RESEARCH',
    tierLabel: 'Pronto p/ Pesquisa',
    liveCapitalAllowed: false,
    summary: 'Pesquisa estrita (nunca envia ordens) com auditoria de fuso/rollover, 190 regras fixas e sondas reais de payout/custo.',
    prerequisites: 'Validar fuso horário, excluir rollover 17h NY e conferir sobreviventes após Holm.',
  },
  {
    route: '/apex-hft-lab',
    name: 'Apex HFT Desk',
    category: 'Suíte Quant',
    tier: 'DEMO_READY',
    tierLabel: 'Pronto p/ Shadow & Demo',
    liveCapitalAllowed: false,
    summary: 'Motor HFT autoral de 4 camadas (Variance Ratio VR(k), OFI, Anti-Martingale limitado a 1.6x, trava HWM 50%, bloqueio de conta Real e replay determinístico).',
    prerequisites: 'Rodar Replay de 1.200 velas com veredito Edge Líquido e acumular amostra em Shadow antes de ativar Demo Live.',
  },
  {
    route: '/ai-quant-terminal-v4',
    name: 'Crypto Lab V4',
    category: 'Suíte Quant',
    tier: 'DEMO_READY',
    tierLabel: 'Pronto p/ Demo',
    liveCapitalAllowed: false,
    summary: 'Guardrails ativos (Shadow Mode, calibração obrigatória, bloqueio de conta Real em código, EV estritamente empírico e HWM).',
    prerequisites: 'Calibrar via backtest Lead-Lag + acumular amostra mínima em Shadow/Demo com EV líquido positivo.',
  },
  {
    route: '/deriv-trader-multipliers',
    name: 'Deriv Multipliers',
    category: 'Laboratórios Deriv',
    tier: 'DEMO_READY',
    tierLabel: 'Pronto p/ Demo',
    liveCapitalAllowed: false,
    summary: 'SL/TP nativos, breakeven verificado, Trailing Stop ATR, anti-stale, circuit breaker de perdas e teto de stake <= 5% da banca.',
    prerequisites: 'Testar custo real de comissão + spread via sonda e validar 100+ operações em conta Demo antes de capital real.',
  },
  {
    route: '/deriv-trader-accumulators',
    name: 'Deriv Accumulators',
    category: 'Laboratórios Deriv',
    tier: 'DEMO_READY',
    tierLabel: 'Pronto p/ Demo',
    liveCapitalAllowed: false,
    summary: 'Probabilidade bilateral First-Passage, Kill-Switch temporal, circuit breaker de perdas, anti-stale e proteção contra trade virtual fantasma.',
    prerequisites: 'Operar somente em baixa volatilidade (ranging) após validar taxa de sobrevivência real em Demo.',
  },
  {
    route: '/deriv-trader-reset',
    name: 'Deriv Reset',
    category: 'Laboratórios Deriv',
    tier: 'DEMO_READY',
    tierLabel: 'Pronto p/ Demo',
    liveCapitalAllowed: false,
    summary: '4 confirmações independentes, Martingale desativado por padrão, stop-loss diário, anti-stale e teto de stake <= 5% da banca.',
    prerequisites: 'Manter Martingale desligado e validar expectativa líquida do payout em conta Demo.',
  },
  {
    route: '/volatility-analysis',
    name: 'Análise de Volatilidade',
    category: 'Laboratórios Deriv',
    tier: 'DEMO_READY',
    tierLabel: 'Pronto p/ Demo',
    liveCapitalAllowed: false,
    summary: 'Diagnóstico de regime estocástico (GBM + Mean Reversion) com Stop-Loss diário, cooldown adaptativo, anti-stale e Kelly fracionado.',
    prerequisites: 'Usar prioritariamente para diagnóstico de regime e backtest por blocos; validar piloto em Demo.',
  },
  {
    route: '/deriv-trader-digits',
    name: 'Deriv Digits',
    category: 'Laboratórios Deriv',
    tier: 'EXPERIMENTAL_ONLY',
    tierLabel: 'Somente Estudo/Demo',
    liveCapitalAllowed: false,
    summary: 'Martingale desligado por padrão em todos os 9 pilotos, trava contra payout assimétrico (DIGITDIFF) e teto de stake <= 5%.',
    prerequisites: 'Dígitos em sintéticos têm independência estatística elevada; nunca usar capital real sem comprovação OOS rigorosa.',
  },
  {
    route: '/ai-quant-terminal-v3',
    name: 'Quant Radar V3',
    category: 'Suíte Quant',
    tier: 'EXPERIMENTAL_ONLY',
    tierLabel: 'Somente Estudo/Demo',
    liveCapitalAllowed: false,
    summary: 'Contratos sem TP/SL automático (Accumulators/Multipliers) agora desligados por padrão; depende de validação local.',
    prerequisites: 'Preferir Crypto Lab V4 ou Backtesting para pesquisa estruturada.',
  },
  {
    route: '/deriv-trader-v2',
    name: 'Deriv Trader 2.5',
    category: 'Laboratórios Deriv',
    tier: 'EXPERIMENTAL_ONLY',
    tierLabel: 'Somente Estudo/Demo',
    liveCapitalAllowed: false,
    summary: 'Terminal Rise/Fall multi-indicador com Arena Virtual. Payout fixo exige acerto consistentemente acima do breakeven (~54%).',
    prerequisites: 'Confirmar breakeven real e rodar validação fora da amostra antes de qualquer uso além de Demo.',
  },
];
