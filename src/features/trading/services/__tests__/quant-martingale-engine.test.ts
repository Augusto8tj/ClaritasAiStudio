// /src/features/trading/services/__tests__/quant-martingale-engine.test.ts
import { describe, expect, it } from 'vitest';
import {
  buildMartingaleLadder,
  DEFAULT_MARTINGALE_POLICY,
  evaluateMartingaleState,
  type MartingalePolicy,
} from '../quant-martingale-engine';
import type { Operation } from '@/lib/types';

function makeOp(
  id: number,
  status: 'won' | 'lost',
  stake: number,
  result: number,
  tsMs: number
): Operation {
  return {
    id,
    asset: '1HZ100V',
    type: 'CALL',
    stake,
    status,
    result,
    timestamp: new Date(tsMs).toISOString(),
    exitTimestamp: new Date(tsMs + 5000).toISOString(),
  } as Operation;
}

describe('Motor Martingale Adaptativo (Quant Stake Lab)', () => {
  it('bloqueia Martingale automaticamente em Conta Real preservando stake fixo', () => {
    const policy: MartingalePolicy = {
      ...DEFAULT_MARTINGALE_POLICY,
      enabled: true,
      mode: 'payout_exact',
    };
    const ops = [makeOp(1, 'lost', 2, -2, 1_700_000_000_000)];
    const state = evaluateMartingaleState({
      settledSessionOps: ops,
      baseStakeUsd: 2,
      payoutRatio: 0.89,
      policy,
      accountType: 'real',
    });

    expect(state.active).toBe(false);
    expect(state.blockedByRealAccount).toBe(true);
    expect(state.nextStakeUsd).toBe(2);
    expect(state.scoreBoost).toBe(0);
    expect(state.cooldownMultiplier).toBe(1);
  });

  it('modo payout_exact calibra stake pelo payout real (89%) para empatar ou lucrar base em 1 acerto', () => {
    const policyRecoverOnly: MartingalePolicy = {
      ...DEFAULT_MARTINGALE_POLICY,
      enabled: true,
      mode: 'payout_exact',
      targetMode: 'recover_only',
      maxSteps: 3,
      maxStakeUsd: 50,
    };

    const ops1Loss = [makeOp(1, 'lost', 1, -1, 1_700_000_000_000)];
    const s1 = evaluateMartingaleState({
      settledSessionOps: ops1Loss,
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy: policyRecoverOnly,
      accountType: 'demo',
    });

    // 1 / 0.89 = 1.1235 -> $1.12
    expect(s1.step).toBe(1);
    expect(s1.nextStakeUsd).toBeCloseTo(1.12, 2);
    expect(s1.scoreBoost).toBe(4);
    expect(s1.cooldownMultiplier).toBe(1.5);

    const policyPlusBase: MartingalePolicy = {
      ...policyRecoverOnly,
      targetMode: 'recover_plus_base',
    };
    const s1Plus = evaluateMartingaleState({
      settledSessionOps: ops1Loss,
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy: policyPlusBase,
      accountType: 'demo',
    });
    // (1 + 0.89) / 0.89 = $2.12
    expect(s1Plus.nextStakeUsd).toBeCloseTo(2.12, 2);
  });

  it('modo soros_gale divide a recuperação em 2 tiros compostos com menor pico de exposição', () => {
    const policy: MartingalePolicy = {
      ...DEFAULT_MARTINGALE_POLICY,
      enabled: true,
      mode: 'soros_gale',
      targetMode: 'recover_only',
      maxSteps: 3,
      maxStakeUsd: 50,
    };

    // Perdeu 3 vezes seguidas ($1 + $1 + $1 = $3 acumulados no ciclo de teste)
    const after3Losses = [
      makeOp(1, 'lost', 1, -1, 1_700_000_000_000),
      makeOp(2, 'lost', 1, -1, 1_700_000_060_000),
      makeOp(3, 'lost', 1, -1, 1_700_000_120_000),
    ];
    const shot1 = evaluateMartingaleState({
      settledSessionOps: after3Losses,
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
    });
    expect(shot1.step).toBe(3);
    expect(shot1.sorosSubStep).toBe(0);
    // 3 / ((1.89^2) - 1) = 3 / 2.5721 = $1.17 (muito menor que $3.37 do payout_exact!)
    expect(shot1.nextStakeUsd).toBeCloseTo(1.17, 2);

    // Ganhou o 1º tiro ($1.17 * 0.89 = +$1.04) -> arma 2º tiro Soros
    const afterShot1Win = [
      ...after3Losses,
      makeOp(4, 'won', 1.17, 1.04, 1_700_000_180_000),
    ];
    const shot2 = evaluateMartingaleState({
      settledSessionOps: afterShot1Win,
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
    });
    expect(shot2.sorosSubStep).toBe(1);
    expect(shot2.nextStakeUsd).toBeCloseTo(2.2, 1);

    // Ganhou o 2º tiro -> zera o ciclo e volta para a base
    const afterShot2Win = [
      ...afterShot1Win,
      makeOp(5, 'won', 2.2, 1.96, 1_700_000_240_000),
    ];
    const resetState = evaluateMartingaleState({
      settledSessionOps: afterShot2Win,
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
    });
    expect(resetState.step).toBe(0);
    expect(resetState.sorosSubStep).toBe(0);
    expect(resetState.nextStakeUsd).toBe(1);
  });

  it("modo dalembert_quant sobe linearmente na perda e recua no ganho", () => {
    const policy: MartingalePolicy = {
      ...DEFAULT_MARTINGALE_POLICY,
      enabled: true,
      mode: 'dalembert_quant',
      dalembertStepRatio: 0.5,
      maxSteps: 4,
      maxStakeUsd: 20,
    };

    const ops = [
      makeOp(1, 'lost', 2, -2, 1_700_000_000_000),
      makeOp(2, 'lost', 3, -3, 1_700_000_060_000),
      makeOp(3, 'won', 4, 3.56, 1_700_000_120_000),
    ];
    const state = evaluateMartingaleState({
      settledSessionOps: ops,
      baseStakeUsd: 2,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
    });

    // 2 perdas -> degrau 2; 1 ganho -> recua para degrau 1 (2 + 1*1 = $3)
    expect(state.step).toBe(1);
    expect(state.nextStakeUsd).toBe(3);
  });

  it('modo anti_martingale mantém base na perda e compõe lucros nas vitórias até maxSteps', () => {
    const policy: MartingalePolicy = {
      ...DEFAULT_MARTINGALE_POLICY,
      enabled: true,
      mode: 'anti_martingale',
      antiMartingaleReinvestRatio: 0.8,
      maxSteps: 2,
      maxStakeUsd: 50,
    };

    const afterLoss = evaluateMartingaleState({
      settledSessionOps: [makeOp(1, 'lost', 1, -1, 1_700_000_000_000)],
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
    });
    expect(afterLoss.step).toBe(0);
    expect(afterLoss.nextStakeUsd).toBe(1);
    expect(afterLoss.scoreBoost).toBe(0);

    const afterWin1 = evaluateMartingaleState({
      settledSessionOps: [makeOp(1, 'won', 1, 0.89, 1_700_000_000_000)],
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
    });
    expect(afterWin1.step).toBe(1);
    // 1 + 0.89 * 0.8 = $1.71
    expect(afterWin1.nextStakeUsd).toBeCloseTo(1.71, 2);

    // Após completar 3 vitórias (Base + Soros +1 + Soros +2), trava o lucro e volta para Base
    const afterFullRun = evaluateMartingaleState({
      settledSessionOps: [
        makeOp(1, 'won', 1, 0.89, 1_700_000_000_000),
        makeOp(2, 'won', 1.71, 1.52, 1_700_000_060_000),
        makeOp(3, 'won', 2.93, 2.61, 1_700_000_120_000),
      ],
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
    });
    expect(afterFullRun.step).toBe(0);
    expect(afterFullRun.nextStakeUsd).toBe(1);
  });

  it('respeita teto de stake, orçamento do Stop Diário, pausa no teto e reset manual por âncora', () => {
    const policy: MartingalePolicy = {
      ...DEFAULT_MARTINGALE_POLICY,
      enabled: true,
      mode: 'payout_exact',
      targetMode: 'recover_plus_base',
      maxSteps: 2,
      maxStakeUsd: 10,
      respectDailyStopBudget: true,
      onMaxSteps: 'pause_session',
    };

    const ops2Losses = [
      makeOp(1, 'lost', 2, -2, 1_700_000_000_000),
      makeOp(2, 'lost', 4.25, -4.25, 1_700_000_060_000),
    ];

    // Orçamento restante do Stop Diário = $3.50 -> stake limitado a $3.50
    const cappedByBudget = evaluateMartingaleState({
      settledSessionOps: ops2Losses,
      baseStakeUsd: 2,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
      remainingDailyStopUsd: 3.5,
    });
    expect(cappedByBudget.wasCapped).toBe(true);
    expect(cappedByBudget.nextStakeUsd).toBe(3.5);

    // Perde no último degrau (3ª perda) -> cycleExhausted = true
    const ops3Losses = [...ops2Losses, makeOp(3, 'lost', 3.5, -3.5, 1_700_000_120_000)];
    const exhausted = evaluateMartingaleState({
      settledSessionOps: ops3Losses,
      baseStakeUsd: 2,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
    });
    expect(exhausted.cycleExhausted).toBe(true);

    // Reset manual via cycleAnchorMs restaura para Base sem apagar histórico
    const resetByAnchor = evaluateMartingaleState({
      settledSessionOps: ops3Losses,
      baseStakeUsd: 2,
      payoutRatio: 0.89,
      policy,
      accountType: 'demo',
      cycleAnchorMs: 1_700_000_200_000,
    });
    expect(resetByAnchor.cycleExhausted).toBe(false);
    expect(resetByAnchor.step).toBe(0);
    expect(resetByAnchor.nextStakeUsd).toBe(2);

    // Escada gera corretamente Base + maxSteps linhas
    const ladder = buildMartingaleLadder({
      baseStakeUsd: 1,
      payoutRatio: 0.89,
      policy,
    });
    expect(ladder).toHaveLength(3);
    expect(ladder[0].label).toBe('Base');
    expect(ladder[2].label).toBe('G2');
  });
});
