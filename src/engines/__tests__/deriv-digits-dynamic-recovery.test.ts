import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  applySettledTradeToCasinoState,
  computeG0CycleTargetProfitUsd,
  computeNextCasinoOrder,
  createInitialCasinoSessionState,
  previewRecoveryLadder,
  type DigitsCasinoConfig,
  type LiveDigitPayoutMap,
} from '../deriv-digits-casino-engine';
import { evaluateHistorianArenaRound } from '../deriv-digits-historian-engine';

describe('FASE 2 — Recuperação com entrada dinâmica (HISTORIADORA_25)', () => {
  const payouts: LiveDigitPayoutMap = {
    ...DEFAULT_LIVE_DIGIT_PAYOUTS,
    payout80: 0.22,
    payout70: 0.39,
    payout60: 0.62,
    payout50: 0.95,
    payoutEvenOdd: 0.95,
    payoutDiff: 0.09,
    payoutMatch: 7.9,
  };

  it('usa o payout do contrato REALMENTE enviado na G0 (Differs, Matches, Over/Under e Par/Ímpar), nunca Par/Ímpar por engano', () => {
    // Config com recuperação Demo ativa e sem sobrescrita de meta fixa (para testar o cálculo exato do contrato real de G0)
    const dynCfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HISTORIADORA_25',
      baseStakeUsd: 1.0,
      maxMartingaleSteps: 3,
      stopLossUsd: 50.0,
      historianDemoRecoveryEnabled: true,
      historianDemoRecoveryTargetUsd: 0,
    };
    const state0 = createInitialCasinoSessionState();

    // 1) G0 = Differs (DIGITDIFF 7, payout 0.09 -> meta = $0.09, NÃO $0.95 de Par/Ímpar)
    const diffTarget = computeG0CycleTargetProfitUsd({
      config: dynCfg,
      payouts,
      settledContractType: 'DIGITDIFF',
      settledBarrier: 7,
      settledStakeUsd: 1.0,
    });
    expect(diffTarget).toBe(0.09);

    const afterDiffLoss = applySettledTradeToCasinoState(
      state0,
      dynCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 7,
        contractId: 71001,
        contractType: 'DIGITDIFF',
        barrier: 7,
      },
      payouts,
      { accountType: 'demo' }
    );
    expect(afterDiffLoss.cycleStep).toBe(1);
    expect(afterDiffLoss.cycleDebtUsd).toBe(1.0);
    expect(afterDiffLoss.cycleTargetProfitUsd).toBe(0.09);

    // G1 de recuperação em Par/Ímpar (payout 0.95): (1.00 + 0.09) / 0.95 = 1.1473 -> $1.15 (não $2.05!)
    const g1AfterDiff = computeNextCasinoOrder(afterDiffLoss, dynCfg, payouts, [7, 7, 7], 100);
    expect(g1AfterDiff.shouldTrade).toBe(true);
    expect(g1AfterDiff.stepIndex).toBe(1);
    expect(g1AfterDiff.stakeUsd).toBe(1.15);

    // 2) G0 = Matches (DIGITMATCH 4, payout 7.90 -> meta = $7.90, NÃO $0.95 de Par/Ímpar)
    const matchTarget = computeG0CycleTargetProfitUsd({
      config: dynCfg,
      payouts,
      settledContractType: 'DIGITMATCH',
      settledBarrier: 4,
      settledStakeUsd: 1.0,
    });
    expect(matchTarget).toBe(7.9);

    const afterMatchLoss = applySettledTradeToCasinoState(
      state0,
      dynCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 9,
        contractId: 71002,
        contractType: 'DIGITMATCH',
        barrier: 4,
      },
      payouts,
      { accountType: 'demo' }
    );
    expect(afterMatchLoss.cycleTargetProfitUsd).toBe(7.9);

    // 3) G0 = Over/Under (Over 2 = 70% -> $0.39; Under 6 = 60% -> $0.62; Over 1 = 80% -> $0.22)
    const afterOver2Loss = applySettledTradeToCasinoState(
      state0,
      dynCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 1,
        contractId: 71003,
        contractType: 'DIGITOVER',
        barrier: 2,
      },
      payouts,
      { accountType: 'demo' }
    );
    expect(afterOver2Loss.cycleTargetProfitUsd).toBe(0.39);
    const g1AfterOver2 = computeNextCasinoOrder(afterOver2Loss, dynCfg, payouts, [1, 1], 100);
    // (1.00 + 0.39) / 0.95 = 1.4631 -> $1.46
    expect(g1AfterOver2.stakeUsd).toBe(1.46);

    const afterUnder6Loss = applySettledTradeToCasinoState(
      state0,
      dynCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 8,
        contractId: 71004,
        contractType: 'DIGITUNDER',
        barrier: 6,
      },
      payouts,
      { accountType: 'demo' }
    );
    expect(afterUnder6Loss.cycleTargetProfitUsd).toBe(0.62);
    const g1AfterUnder6 = computeNextCasinoOrder(afterUnder6Loss, dynCfg, payouts, [8, 8], 100);
    // (1.00 + 0.62) / 0.95 = 1.7052 -> $1.71
    expect(g1AfterUnder6.stakeUsd).toBe(1.71);

    const afterOver1Loss = applySettledTradeToCasinoState(
      state0,
      dynCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 0,
        contractId: 71005,
        contractType: 'DIGITOVER',
        barrier: 1,
      },
      payouts,
      { accountType: 'demo' }
    );
    expect(afterOver1Loss.cycleTargetProfitUsd).toBe(0.22);
    const g1AfterOver1 = computeNextCasinoOrder(afterOver1Loss, dynCfg, payouts, [0, 0], 100);
    // (1.00 + 0.22) / 0.95 = 1.2842 -> $1.28
    expect(g1AfterOver1.stakeUsd).toBe(1.28);

    // 4) G0 = Par/Ímpar (DIGITEVEN, payout 0.95 -> meta = $0.95)
    const afterEvenLoss = applySettledTradeToCasinoState(
      state0,
      dynCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 3,
        contractId: 71006,
        contractType: 'DIGITEVEN',
      },
      payouts,
      { accountType: 'demo' }
    );
    expect(afterEvenLoss.cycleTargetProfitUsd).toBe(0.95);
    const g1AfterEven = computeNextCasinoOrder(afterEvenLoss, dynCfg, payouts, [3, 3], 100);
    // (1.00 + 0.95) / 0.95 = 2.0526 -> $2.05
    expect(g1AfterEven.stakeUsd).toBe(2.05);
  });

  it('em Demo, recuperação vem desligada por padrão quando a G0 for dinâmica (stake fixo sem G1+)', () => {
    expect(DEFAULT_DIGITS_CASINO_CONFIG.historianDemoRecoveryEnabled).toBe(false);

    const demoDefaultCfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HISTORIADORA_25',
      baseStakeUsd: 1.0,
      maxMartingaleSteps: 3,
      stopLossUsd: 20.0,
    };

    // Escada exibe apenas G0 ($1.00) quando recuperação está desligada
    const ladderOff = previewRecoveryLadder(demoDefaultCfg, payouts);
    expect(ladderOff.rows).toHaveLength(1);
    expect(ladderOff.totalMaxExposureUsd).toBe(1.0);

    // Perda em G0 em Demo com padrão (desligada) NÃO arma G1 nem acumula dívida
    const afterLoss = applySettledTradeToCasinoState(
      createInitialCasinoSessionState(),
      demoDefaultCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 5,
        contractId: 72001,
        contractType: 'DIGITDIFF',
        barrier: 5,
      },
      payouts,
      { accountType: 'demo' }
    );
    expect(afterLoss.cycleStep).toBe(0);
    expect(afterLoss.cycleDebtUsd).toBe(0);
    expect(afterLoss.sessionPnlUsd).toBe(-1.0);

    // Próxima ordem em Demo continua em stake fixo $1.00 (stepIndex 0)
    const nextOrder = computeNextCasinoOrder(afterLoss, demoDefaultCfg, payouts, [5, 2, 1], 100, {
      gateOpen: true,
      gateMessage: '',
      ruleName: 'Arena Demo',
      accountType: 'demo',
      liveSignal: {
        contractType: 'DIGITOVER',
        barrier: 2,
        contractLabel: 'Over 2',
        reason: 'Sinal Demo',
      },
    });
    expect(nextOrder.shouldTrade).toBe(true);
    expect(nextOrder.stepIndex).toBe(0);
    expect(nextOrder.stakeUsd).toBe(1.0);
  });

  it('quando o usuário liga em Demo: aplica meta fixa em USD, exclui Matches e calcula exposição máxima antes de iniciar', () => {
    const demoRecoveryCfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HISTORIADORA_25',
      baseStakeUsd: 1.0,
      maxMartingaleSteps: 3,
      stopLossUsd: 25.0,
      historianDemoRecoveryEnabled: true,
      historianDemoRecoveryTargetUsd: 0.5,
    };

    // 1) Exposição máxima determinística calculada ANTES de iniciar com meta fixa $0.50:
    // G0 = 1.00; G1 = (1.00 + 0.50)/0.95 = 1.58 (cum 2.58);
    // G2 = (2.58 + 0.50)/0.95 = 3.24 (cum 5.82); G3 = (5.82 + 0.50)/0.95 = 6.65 (cum 12.47)
    const ladderOn = previewRecoveryLadder(demoRecoveryCfg, payouts);
    expect(ladderOn.rows).toHaveLength(4);
    expect(ladderOn.rows[0]!.stakeUsd).toBe(1.0);
    expect(ladderOn.rows[1]!.stakeUsd).toBe(1.58);
    expect(ladderOn.rows[2]!.stakeUsd).toBe(3.24);
    expect(ladderOn.rows[3]!.stakeUsd).toBe(6.65);
    expect(ladderOn.totalMaxExposureUsd).toBe(12.47);

    // 2) Meta fixa em USD ($0.50) prevalece tanto para G0 Differs quanto Over/Under ou Par/Ímpar
    const afterDiffLoss = applySettledTradeToCasinoState(
      createInitialCasinoSessionState(),
      demoRecoveryCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 7,
        contractId: 73001,
        contractType: 'DIGITDIFF',
        barrier: 7,
      },
      payouts,
      { accountType: 'demo' }
    );
    expect(afterDiffLoss.cycleStep).toBe(1);
    expect(afterDiffLoss.cycleTargetProfitUsd).toBe(0.5);
    const g1Plan = computeNextCasinoOrder(afterDiffLoss, demoRecoveryCfg, payouts, [7, 1, 2], 100);
    expect(g1Plan.stakeUsd).toBe(1.58);

    // 3) Matches (DIGITMATCH) é bloqueado em computeNextCasinoOrder quando recuperação Demo está ligada
    const blockedMatch = computeNextCasinoOrder(
      createInitialCasinoSessionState(),
      demoRecoveryCfg,
      payouts,
      [4, 4, 4, 4, 4],
      100,
      {
        gateOpen: true,
        gateMessage: '',
        ruleName: 'Arena Demo',
        accountType: 'demo',
        liveSignal: {
          contractType: 'DIGITMATCH',
          barrier: 4,
          contractLabel: 'Combina 4',
          reason: 'Sinal Match bloqueado',
        },
      }
    );
    expect(blockedMatch.shouldTrade).toBe(false);
    expect(blockedMatch.reason).toMatch(/Matches.*excluídos/i);

    // 4) Arena com excludeMatches: true varre 30 contratos (sem os 10 Matches) e nunca elege DIGITMATCH
    const biasedForMatch = Array.from({ length: 40 }, () => 4);
    const arenaRound = evaluateHistorianArenaRound({
      recentDigits: biasedForMatch,
      payouts,
      accountType: 'demo',
      auditReport: null,
      excludeMatches: true,
    });
    expect(arenaRound.totalDerivContractsScanned).toBe(30);
    for (const comp of arenaRound.competitors) {
      expect(comp.signal?.contractType).not.toBe('DIGITMATCH');
    }
    expect(arenaRound.liveSignal?.contractType).not.toBe('DIGITMATCH');
  });

  it('NÃO altera a trava de Conta Real: mesmo se historianDemoRecoveryEnabled estiver true, Conta Real segue sem G1+', () => {
    const cfgWithDemoRecOn: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HISTORIADORA_25',
      baseStakeUsd: 1.0,
      maxMartingaleSteps: 4,
      stopLossUsd: 25.0,
      historianDemoRecoveryEnabled: true,
      historianDemoRecoveryTargetUsd: 0.5,
    };

    const afterRealLoss = applySettledTradeToCasinoState(
      createInitialCasinoSessionState(),
      cfgWithDemoRecOn,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 2,
        contractId: 74001,
        contractType: 'DIGITOVER',
        barrier: 2,
      },
      payouts,
      { accountType: 'real' }
    );
    expect(afterRealLoss.cycleStep).toBe(0);
    expect(afterRealLoss.cycleDebtUsd).toBe(0);
    expect(afterRealLoss.sessionPnlUsd).toBe(-1.0);

    const nextRealOrder = computeNextCasinoOrder(
      { ...afterRealLoss, cycleStep: 2, cycleDebtUsd: 3.5 },
      cfgWithDemoRecOn,
      payouts,
      [2, 4, 6],
      100,
      {
        gateOpen: true,
        gateMessage: '',
        ruleName: 'Modelo Aprovado',
        accountType: 'real',
        strictRealAccountLock: true,
        liveSignal: {
          contractType: 'DIGITOVER',
          barrier: 3,
          contractLabel: 'Over 3',
          reason: 'Sinal aprovado',
        },
      }
    );
    expect(nextRealOrder.shouldTrade).toBe(true);
    expect(nextRealOrder.stepIndex).toBe(0);
    expect(nextRealOrder.stakeUsd).toBe(1.0);
    expect(nextRealOrder.contractType).toBe('DIGITOVER');
    expect(nextRealOrder.barrier).toBe(3);
  });
});
