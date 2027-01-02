// /src/features/trading/services/quant-martingale-engine.ts
/**
 * Motor Martingale Adaptativo (Quant Stake Lab)
 *
 * Projetado para controle transparente de progressão de stake em DEMO/Laboratório,
 * com 4 arquiteturas matemáticas além do martingale ingênuo 2×:
 *  1. `payout_exact`   — Calibrado pelo payout real da Deriv (evita o erro do 2× em payout < 100%)
 *  2. `soros_gale`     — Soros-Gale 2 Tiros (divide a recuperação em 2 vitórias compostas, reduzindo drasticamente o pico de risco)
 *  3. `dalembert_quant`— D'Alembert Linear Suave (+passo na perda, -passo no ganho)
 *  4. `anti_martingale`— Soros de Impulso (mantém base na perda; compõe lucros na sequência de ganhos)
 *
 * Escudos integrados:
 *  - Bloqueio automático em Conta REAL (preserva regra de stake fixo obrigatório)
 *  - Teto rígido de degraus (`maxSteps`), teto de stake (`maxStakeUsd`) e teto de orçamento restante do Stop Diário
 *  - Escudo Anti-Ruído: eleva o score mínimo exigido e aplica respiro extra de cooldown nos degraus de recuperação
 *  - Transparência matemática total: exibe exposição acumulada, custo esperado 50/50 e probabilidade de bater o teto
 */

import type { Operation } from '@/lib/types';
import {
  computeExpectedOrderCost,
  DEFAULT_BINARY_PAYOUT_RATIO,
} from '@/features/trading/services/quant-strike-orchestrator';

export type MartingaleMode =
  | 'payout_exact'
  | 'soros_gale'
  | 'dalembert_quant'
  | 'anti_martingale';

export type MartingaleTargetMode = 'recover_plus_base' | 'recover_only';
export type MartingaleMaxStepAction = 'reset_to_base' | 'pause_session';

export interface MartingalePolicy {
  enabled: boolean;
  mode: MartingaleMode;
  /** Número máximo de degraus de progressão acima da entrada base (1..6) */
  maxSteps: number;
  /** Teto absoluto de stake em USD por ordem */
  maxStakeUsd: number;
  /** Para `payout_exact` e `soros_gale`: recuperar + lucro base ou apenas empatar o ciclo */
  targetMode: MartingaleTargetMode;
  /** Fator de passo linear do D'Alembert (ex: 0.5 = +50% do stake base por perda) */
  dalembertStepRatio: number;
  /** Percentual do lucro reinvestido no Anti-Martingale / Soros (ex: 0.8 = 80%) */
  antiMartingaleReinvestRatio: number;
  /** Escudo Anti-Ruído: pontos extras no score mínimo a cada degrau de recuperação (ex: +4 pts/degrau) */
  recoveryScoreBoostPerStep: number;
  /** Multiplicador de cooldown em degraus de recuperação (ex: 1.5 = +50% de respiro entre tiros) */
  recoveryCooldownMultiplier: number;
  /** Limita automaticamente o stake ao saldo restante do Stop Diário */
  respectDailyStopBudget: boolean;
  /** O que fazer se perder no último degrau permitido */
  onMaxSteps: MartingaleMaxStepAction;
}

export const DEFAULT_MARTINGALE_POLICY: MartingalePolicy = {
  enabled: false,
  mode: 'soros_gale',
  maxSteps: 3,
  maxStakeUsd: 15,
  targetMode: 'recover_only',
  dalembertStepRatio: 0.5,
  antiMartingaleReinvestRatio: 0.8,
  recoveryScoreBoostPerStep: 4,
  recoveryCooldownMultiplier: 1.5,
  respectDailyStopBudget: true,
  onMaxSteps: 'reset_to_base',
};

export const MARTINGALE_MODE_META: Record<
  MartingaleMode,
  {
    label: string;
    shortLabel: string;
    tagline: string;
    riskProfile: 'Moderado' | 'Suave' | 'Agressivo' | 'Defensivo';
  }
> = {
  soros_gale: {
    label: 'Soros-Gale (2 Tiros)',
    shortLabel: 'Soros-Gale',
    tagline: 'Divide a recuperação em 2 ganhos seguidos, cortando o pico de exposição pela metade.',
    riskProfile: 'Moderado',
  },
  payout_exact: {
    label: 'Calibrado pelo Payout',
    shortLabel: 'Payout Exato',
    tagline: 'Calcula o stake exato pelo payout real da Deriv para recuperar em 1 acerto.',
    riskProfile: 'Agressivo',
  },
  dalembert_quant: {
    label: "D'Alembert Linear",
    shortLabel: "D'Alembert",
    tagline: 'Sobe linearmente na perda e recua no ganho. Curva suave sem explosão exponencial.',
    riskProfile: 'Suave',
  },
  anti_martingale: {
    label: 'Anti-Martingale (Soros)',
    shortLabel: 'Anti-Gale',
    tagline: 'Nunca dobra na perda; reinveste parte do lucro apenas em sequências de vitória.',
    riskProfile: 'Defensivo',
  },
};

export interface MartingaleLadderRow {
  step: number;
  label: string;
  stakeUsd: number;
  cumulativeRiskUsd: number;
  winNetCycleUsd: number;
  expectedCostUsd: number;
  capped: boolean;
}

export interface MartingaleEvaluation {
  /** True apenas quando habilitado E conta DEMO (em Real é sempre false por regra de segurança) */
  active: boolean;
  blockedByRealAccount: boolean;
  mode: MartingaleMode;
  /** Degrau atual (0 = entrada base) */
  step: number;
  /** Para Soros-Gale: 0 = aguardando 1º tiro de recuperação, 1 = 2º tiro (mão soros) */
  sorosSubStep: 0 | 1;
  baseStakeUsd: number;
  nextStakeUsd: number;
  wasCapped: boolean;
  capReason: string | null;
  cumulativeCycleLossUsd: number;
  consecutiveLossesInCycle: number;
  consecutiveWinsInCycle: number;
  /** Bônus de score mínimo exigido durante recuperação */
  scoreBoost: number;
  /** Multiplicador de cooldown para respirar durante recuperação */
  cooldownMultiplier: number;
  /** True se atingiu o teto de degraus e a política exige pausar sessão */
  cycleExhausted: boolean;
  badgeText: string;
  statusSummary: string;
  ladder: MartingaleLadderRow[];
  totalLadderExposureUsd: number;
  /** Probabilidade teórica (em 50/50) de perder (maxSteps + 1) vezes seguidas e bater o teto */
  hitMaxStepsProbPct: number;
  /** Custo esperado (50/50) desta próxima ordem */
  nextOrderExpectedCostUsd: number;
}

const MIN_DERIV_STAKE_USD = 0.35;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clampStake(
  rawStake: number,
  policy: MartingalePolicy,
  remainingDailyStopUsd: number | null
): { stake: number; capped: boolean; capReason: string | null } {
  let stake = Math.max(MIN_DERIV_STAKE_USD, round2(rawStake));
  let capped = false;
  let capReason: string | null = null;

  const maxStake = Math.max(MIN_DERIV_STAKE_USD, Number(policy.maxStakeUsd) || 15);
  if (stake > maxStake) {
    stake = round2(maxStake);
    capped = true;
    capReason = `Limitado ao teto de stake ($${maxStake.toFixed(2)}).`;
  }

  if (
    policy.respectDailyStopBudget &&
    remainingDailyStopUsd !== null &&
    Number.isFinite(remainingDailyStopUsd) &&
    remainingDailyStopUsd > 0 &&
    stake > remainingDailyStopUsd
  ) {
    stake = Math.max(MIN_DERIV_STAKE_USD, round2(remainingDailyStopUsd));
    capped = true;
    capReason = `Ajustado ao orçamento restante do Stop Diário ($${remainingDailyStopUsd.toFixed(2)}).`;
  }

  return { stake, capped, capReason };
}

function computeTargetRecoveryProfit(baseStake: number, payoutRatio: number, targetMode: MartingaleTargetMode): number {
  return targetMode === 'recover_plus_base' ? baseStake * payoutRatio : 0;
}

/**
 * Constrói a prévia completa da escada (degraus 0..maxSteps) para transparência total na UI.
 */
export function buildMartingaleLadder(args: {
  baseStakeUsd: number;
  payoutRatio: number;
  policy: MartingalePolicy;
  remainingDailyStopUsd?: number | null;
}): MartingaleLadderRow[] {
  const baseStake = Math.max(MIN_DERIV_STAKE_USD, round2(args.baseStakeUsd || 1));
  const payout = Math.max(0.2, Math.min(2.0, args.payoutRatio || DEFAULT_BINARY_PAYOUT_RATIO));
  const policy = args.policy;
  const maxSteps = Math.max(1, Math.min(6, Math.round(policy.maxSteps || 3)));
  const rows: MartingaleLadderRow[] = [];

  if (policy.mode === 'anti_martingale') {
    let currentStake = baseStake;
    let accumulatedWin = 0;
    for (let step = 0; step <= maxSteps; step++) {
      const clamped = clampStake(currentStake, policy, args.remainingDailyStopUsd ?? null);
      const stepProfit = clamped.stake * payout;
      const winNet = round2(accumulatedWin + stepProfit);
      rows.push({
        step,
        label: step === 0 ? 'Base' : `Soros +${step}`,
        stakeUsd: clamped.stake,
        // No Anti-Martingale, o risco real do bolso é sempre no máximo o stake base!
        cumulativeRiskUsd: baseStake,
        winNetCycleUsd: winNet,
        expectedCostUsd: computeExpectedOrderCost(clamped.stake, payout),
        capped: clamped.capped,
      });
      accumulatedWin = winNet;
      currentStake = baseStake + accumulatedWin * Math.max(0.2, Math.min(1, policy.antiMartingaleReinvestRatio));
    }
    return rows;
  }

  let cumulativeLoss = 0;
  for (let step = 0; step <= maxSteps; step++) {
    let rawStake = baseStake;
    if (step > 0) {
      const targetProfit = computeTargetRecoveryProfit(baseStake, payout, policy.targetMode);
      if (policy.mode === 'payout_exact') {
        rawStake = (cumulativeLoss + targetProfit) / payout;
      } else if (policy.mode === 'soros_gale') {
        // 2 vitórias compostas geram multiplicador líquido ((1 + p)^2 - 1)
        const twoShotNetFactor = (1 + payout) * (1 + payout) - 1;
        rawStake = Math.max(baseStake, (cumulativeLoss + targetProfit) / twoShotNetFactor);
      } else if (policy.mode === 'dalembert_quant') {
        const unit = Math.max(0.1, baseStake * Math.max(0.2, Math.min(2, policy.dalembertStepRatio)));
        rawStake = baseStake + step * unit;
      }
    }

    const clamped = clampStake(rawStake, policy, args.remainingDailyStopUsd ?? null);
    const totalRiskAtStep = round2(cumulativeLoss + clamped.stake);
    const winNet =
      policy.mode === 'soros_gale' && step > 0
        ? round2(clamped.stake * ((1 + payout) * (1 + payout) - 1) - cumulativeLoss)
        : round2(clamped.stake * payout - cumulativeLoss);

    rows.push({
      step,
      label: step === 0 ? 'Base' : `G${step}`,
      stakeUsd: clamped.stake,
      cumulativeRiskUsd: totalRiskAtStep,
      winNetCycleUsd: winNet,
      expectedCostUsd: computeExpectedOrderCost(clamped.stake, payout),
      capped: clamped.capped,
    });

    cumulativeLoss = totalRiskAtStep;
  }

  return rows;
}

/**
 * Avalia o estado atual do ciclo Martingale a partir das operações liquidadas da sessão.
 */
export function evaluateMartingaleState(args: {
  settledSessionOps: Operation[];
  baseStakeUsd: number;
  payoutRatio?: number;
  policy: MartingalePolicy;
  accountType: 'demo' | 'real';
  remainingDailyStopUsd?: number | null;
  cycleAnchorMs?: number;
}): MartingaleEvaluation {
  const baseStake = Math.max(MIN_DERIV_STAKE_USD, round2(args.baseStakeUsd || 1));
  const payout = Math.max(0.2, Math.min(2.0, args.payoutRatio || DEFAULT_BINARY_PAYOUT_RATIO));
  const policy = args.policy;
  const maxSteps = Math.max(1, Math.min(6, Math.round(policy.maxSteps || 3)));
  const remainingBudget = args.remainingDailyStopUsd ?? null;

  const ladder = buildMartingaleLadder({
    baseStakeUsd: baseStake,
    payoutRatio: payout,
    policy,
    remainingDailyStopUsd: remainingBudget,
  });
  const totalLadderExposureUsd =
    ladder.length > 0 ? ladder[ladder.length - 1].cumulativeRiskUsd : baseStake;
  const hitMaxStepsProbPct = Number((Math.pow(0.5, maxSteps + 1) * 100).toFixed(2));

  const blockedByRealAccount = policy.enabled && args.accountType === 'real';
  const active = policy.enabled && args.accountType === 'demo';

  if (!active) {
    return {
      active: false,
      blockedByRealAccount,
      mode: policy.mode,
      step: 0,
      sorosSubStep: 0,
      baseStakeUsd: baseStake,
      nextStakeUsd: baseStake,
      wasCapped: false,
      capReason: null,
      cumulativeCycleLossUsd: 0,
      consecutiveLossesInCycle: 0,
      consecutiveWinsInCycle: 0,
      scoreBoost: 0,
      cooldownMultiplier: 1,
      cycleExhausted: false,
      badgeText: blockedByRealAccount ? 'REAL · Stake Fixo' : 'Fixo',
      statusSummary: blockedByRealAccount
        ? 'Conta Real bloqueia Martingale automaticamente (stake fixo obrigatório).'
        : 'Gestão em stake fixo (Martingale desligado).',
      ladder,
      totalLadderExposureUsd,
      hitMaxStepsProbPct,
      nextOrderExpectedCostUsd: computeExpectedOrderCost(baseStake, payout),
    };
  }

  // Ordenar operações liquidadas da sessão em ordem cronológica (antiga -> recente)
  const anchorMs = args.cycleAnchorMs ?? 0;
  const chronologicalOps = args.settledSessionOps
    .filter((op) => {
      if (op.status !== 'won' && op.status !== 'lost') return false;
      const ts = Date.parse(op.exitTimestamp || op.timestamp || '') || 0;
      return ts >= anchorMs;
    })
    .sort((a, b) => {
      const ta = Date.parse(a.exitTimestamp || a.timestamp || '') || 0;
      const tb = Date.parse(b.exitTimestamp || b.timestamp || '') || 0;
      return ta - tb;
    });

  let step = 0;
  let sorosSubStep: 0 | 1 = 0;
  let cumulativeLoss = 0;
  let consecutiveLosses = 0;
  let consecutiveWins = 0;
  let antiProfitBank = 0;
  let sorosFirstWinProfit = 0;
  let sorosFirstWinStake = baseStake;
  let cycleExhausted = false;

  for (const op of chronologicalOps) {
    const opStake = Math.max(MIN_DERIV_STAKE_USD, Number(op.stake) || baseStake);
    const opPnl =
      op.result !== undefined && Number.isFinite(Number(op.result))
        ? Number(op.result)
        : op.status === 'lost'
          ? -opStake
          : opStake * payout;
    const won = op.status === 'won' && opPnl > 0;

    if (policy.mode === 'anti_martingale') {
      if (won) {
        consecutiveLosses = 0;
        consecutiveWins += 1;
        antiProfitBank += opPnl;
        if (step >= maxSteps) {
          // Completou a sequência vitoriosa de Soros: trava o lucro e volta para a base!
          step = 0;
          antiProfitBank = 0;
          consecutiveWins = 0;
        } else {
          step += 1;
        }
      } else {
        consecutiveWins = 0;
        consecutiveLosses += 1;
        step = 0;
        antiProfitBank = 0;
      }
      continue;
    }

    if (policy.mode === 'dalembert_quant') {
      if (won) {
        consecutiveLosses = 0;
        consecutiveWins += 1;
        step = Math.max(0, step - 1);
        cumulativeLoss = Math.max(0, round2(cumulativeLoss - opPnl));
        cycleExhausted = false;
      } else {
        consecutiveWins = 0;
        consecutiveLosses += 1;
        cumulativeLoss = round2(cumulativeLoss + Math.abs(opPnl));
        if (step >= maxSteps) {
          if (policy.onMaxSteps === 'pause_session') {
            cycleExhausted = true;
          } else {
            step = 0;
            cumulativeLoss = 0;
            cycleExhausted = false;
          }
        } else {
          step += 1;
        }
      }
      continue;
    }

    if (policy.mode === 'soros_gale') {
      if (won) {
        consecutiveLosses = 0;
        consecutiveWins += 1;
        if (step > 0 && sorosSubStep === 0) {
          // Venceu o 1º tiro de recuperação! Agora arma o 2º tiro (mão soros: stake + lucro do 1º tiro)
          const remainingAfterFirst = round2(cumulativeLoss - opPnl);
          if (remainingAfterFirst <= 0.01) {
            // Já recuperou integralmente no 1º tiro!
            step = 0;
            sorosSubStep = 0;
            cumulativeLoss = 0;
            sorosFirstWinProfit = 0;
            cycleExhausted = false;
          } else {
            sorosSubStep = 1;
            sorosFirstWinStake = opStake;
            sorosFirstWinProfit = opPnl;
            cumulativeLoss = remainingAfterFirst;
          }
        } else {
          // Venceu entrada base OU venceu o 2º tiro Soros -> ciclo concluído!
          step = 0;
          sorosSubStep = 0;
          cumulativeLoss = 0;
          sorosFirstWinProfit = 0;
          cycleExhausted = false;
        }
      } else {
        consecutiveWins = 0;
        consecutiveLosses += 1;
        sorosSubStep = 0;
        sorosFirstWinProfit = 0;
        cumulativeLoss = round2(cumulativeLoss + Math.abs(opPnl));
        if (step >= maxSteps) {
          if (policy.onMaxSteps === 'pause_session') {
            cycleExhausted = true;
          } else {
            step = 0;
            cumulativeLoss = 0;
            cycleExhausted = false;
          }
        } else {
          step += 1;
        }
      }
      continue;
    }

    // `payout_exact`
    if (won) {
      consecutiveLosses = 0;
      consecutiveWins += 1;
      step = 0;
      cumulativeLoss = 0;
      cycleExhausted = false;
    } else {
      consecutiveWins = 0;
      consecutiveLosses += 1;
      cumulativeLoss = round2(cumulativeLoss + Math.abs(opPnl));
      if (step >= maxSteps) {
        if (policy.onMaxSteps === 'pause_session') {
          cycleExhausted = true;
        } else {
          step = 0;
          cumulativeLoss = 0;
          cycleExhausted = false;
        }
      } else {
        step += 1;
      }
    }
  }

  // Calcular o próximo stake de acordo com o modo e estado atual
  let rawNextStake = baseStake;
  const targetProfit = computeTargetRecoveryProfit(baseStake, payout, policy.targetMode);

  if (policy.mode === 'anti_martingale') {
    if (step > 0 && antiProfitBank > 0) {
      const ratio = Math.max(0.2, Math.min(1, policy.antiMartingaleReinvestRatio));
      rawNextStake = baseStake + antiProfitBank * ratio;
    }
  } else if (step > 0) {
    if (policy.mode === 'payout_exact') {
      rawNextStake = (cumulativeLoss + targetProfit) / payout;
    } else if (policy.mode === 'soros_gale') {
      if (sorosSubStep === 1) {
        // 2º tiro Soros-Gale: reinveste o stake + lucro do 1º tiro (ou exatamente o necessário para fechar o ciclo)
        const neededToClose = (cumulativeLoss + targetProfit) / payout;
        const sorosCompound = sorosFirstWinStake + sorosFirstWinProfit;
        rawNextStake = Math.max(baseStake, Math.min(sorosCompound, neededToClose));
      } else {
        const twoShotNetFactor = (1 + payout) * (1 + payout) - 1;
        rawNextStake = Math.max(baseStake, (cumulativeLoss + targetProfit) / twoShotNetFactor);
      }
    } else if (policy.mode === 'dalembert_quant') {
      const unit = Math.max(0.1, baseStake * Math.max(0.2, Math.min(2, policy.dalembertStepRatio)));
      rawNextStake = baseStake + step * unit;
    }
  }

  const clamped = clampStake(rawNextStake, policy, remainingBudget);

  // Escudo Anti-Ruído: ativo apenas em recuperação (perdas), não no Anti-Martingale
  const isRecoveryMode = policy.mode !== 'anti_martingale' && step > 0;
  const scoreBoost = isRecoveryMode
    ? Math.min(20, Math.max(0, Math.round(step * (policy.recoveryScoreBoostPerStep || 0))))
    : 0;
  const cooldownMultiplier = isRecoveryMode
    ? Math.max(1, Math.min(4, Number(policy.recoveryCooldownMultiplier) || 1))
    : 1;

  const badgeText = cycleExhausted
    ? `Teto G${maxSteps} · Pausado`
    : policy.mode === 'anti_martingale'
      ? step > 0
        ? `Soros +${step}/${maxSteps}`
        : 'Base'
      : policy.mode === 'soros_gale' && step > 0
        ? sorosSubStep === 1
          ? `G${step} · Tiro 2/2`
          : `G${step} · Tiro 1/2`
        : step > 0
          ? `G${step}/${maxSteps}`
          : 'Base';

  let statusSummary = `Entrada base ($${clamped.stake.toFixed(2)}).`;
  if (cycleExhausted) {
    statusSummary = `Teto de ${maxSteps} degraus atingido (perda ciclo -$${cumulativeLoss.toFixed(2)}). Sessão pausada por proteção.`;
  } else if (policy.mode === 'anti_martingale' && step > 0) {
    statusSummary = `Soros nível +${step}/${maxSteps}: reinvestindo ${(policy.antiMartingaleReinvestRatio * 100).toFixed(0)}% do lucro ($${clamped.stake.toFixed(2)}).`;
  } else if (policy.mode === 'soros_gale' && step > 0) {
    statusSummary =
      sorosSubStep === 1
        ? `Soros-Gale G${step} (Tiro 2/2): usando ganho do 1º tiro ($${clamped.stake.toFixed(2)}) para zerar ciclo.`
        : `Soros-Gale G${step} (Tiro 1/2): perda ciclo -$${cumulativeLoss.toFixed(2)} · próximo stake $${clamped.stake.toFixed(2)}.`;
  } else if (step > 0) {
    statusSummary = `Recuperação G${step}/${maxSteps}: perda ciclo -$${cumulativeLoss.toFixed(2)} · stake $${clamped.stake.toFixed(2)}${scoreBoost > 0 ? ` · Score +${scoreBoost} pts` : ''}.`;
  }

  return {
    active: true,
    blockedByRealAccount: false,
    mode: policy.mode,
    step,
    sorosSubStep,
    baseStakeUsd: baseStake,
    nextStakeUsd: clamped.stake,
    wasCapped: clamped.capped,
    capReason: clamped.capReason,
    cumulativeCycleLossUsd: cumulativeLoss,
    consecutiveLossesInCycle: consecutiveLosses,
    consecutiveWinsInCycle: consecutiveWins,
    scoreBoost,
    cooldownMultiplier,
    cycleExhausted,
    badgeText,
    statusSummary,
    ladder,
    totalLadderExposureUsd,
    hitMaxStepsProbPct,
    nextOrderExpectedCostUsd: computeExpectedOrderCost(clamped.stake, payout),
  };
}
