import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  applySettledTradeToCasinoState,
  computeNextCasinoOrder,
  createInitialCasinoSessionState,
  type DigitsCasinoConfig,
  type HistorianOrderInput,
  type LiveDigitPayoutMap,
} from '../deriv-digits-casino-engine';
import {
  HISTORIAN_APPROVAL_TTL_MS,
  MARKOV_MODEL_RULE_ID,
  computeHistorianPayoutFingerprint,
  createHistorianApprovalSnapshot,
  runHistorianAudit,
  validateHistorianApproval,
  type HistorianAuditReport,
  type HistoricalDigitTick,
} from '../deriv-digits-historian-engine';

function buildApprovedAuditReport(
  symbol: string,
  payouts: LiveDigitPayoutMap = DEFAULT_LIVE_DIGIT_PAYOUTS,
  endEpochSec = 1_700_004_000
): HistorianAuditReport {
  // Série sintética fortemente alternada (Par -> Ímpar -> Par) que supera holdout 30% + BH + Holm
  const count = 4000;
  const startEpochSec = endEpochSec - (count - 1);
  const ticks: HistoricalDigitTick[] = [];
  for (let i = 0; i < count; i += 1) {
    const isEven = i % 2 === 0;
    const digit = isEven ? [0, 2, 4, 6, 8][i % 5]! : [1, 3, 5, 7, 9][i % 5]!;
    ticks.push({
      epoch: startEpochSec + i,
      quote: 1000 + digit / 100,
      lastDigit: digit,
    });
  }
  const report = runHistorianAudit({
    symbol,
    ticks,
    payouts,
    minHoldoutTrades: 40,
  });
  expect(report.honestyGatePassed).toBe(true);
  expect(report.approvedResults.length).toBeGreaterThan(0);
  expect(report.endEpoch).toBe(endEpochSec);
  return report;
}

describe('FASE 1 — Trava de Conta Real (HISTORIADORA_25)', () => {
  const realHistorianCfg: DigitsCasinoConfig = {
    ...DEFAULT_DIGITS_CASINO_CONFIG,
    mode: 'HISTORIADORA_25',
    baseStakeUsd: 1.0,
    maxMartingaleSteps: 4,
    stopLossUsd: 20.0,
    stopWinUsd: 15.0,
    historianRuleId: MARKOV_MODEL_RULE_ID,
    historianProfile: 'STRICT_SCIENTIFIC',
  };

  it('perda em G0 em Conta Real mantém stake fixo, zera dívida/ciclo (sem G1+) e só usa o contrato do modelo aprovado', () => {
    const state0 = createInitialCasinoSessionState();
    const approvedInput: HistorianOrderInput = {
      gateOpen: true,
      gateMessage: '',
      ruleName: 'Markov 10×10 Aprovado',
      accountType: 'real',
      strictRealAccountLock: true,
      liveSignal: {
        contractType: 'DIGITDIFF',
        barrier: 7,
        contractLabel: 'Diferente de 7',
        reason: 'Modelo aprovado → Diferente de 7',
      },
    };

    // 1) Entrada G0 usa exatamente o contrato do modelo aprovado com stake fixo $1.00
    const order1 = computeNextCasinoOrder(
      state0,
      realHistorianCfg,
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [7, 7, 7],
      100,
      approvedInput
    );
    expect(order1.shouldTrade).toBe(true);
    expect(order1.stepIndex).toBe(0);
    expect(order1.stakeUsd).toBe(1.0);
    expect(order1.contractType).toBe('DIGITDIFF');
    expect(order1.barrier).toBe(7);

    // 2) Perda em G0 registra PnL e totalLosses, mas NÃO arma G1 nem acumula dívida de ciclo
    const afterLoss = applySettledTradeToCasinoState(
      state0,
      realHistorianCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 7,
        contractId: 90001,
      },
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      { accountType: 'real' }
    );
    expect(afterLoss.sessionPnlUsd).toBe(-1.0);
    expect(afterLoss.totalTrades).toBe(1);
    expect(afterLoss.totalLosses).toBe(1);
    expect(afterLoss.cycleStep).toBe(0);
    expect(afterLoss.cycleDebtUsd).toBe(0);
    expect(afterLoss.maxGaleHit).toBe(0);

    // 3) Próxima ordem após perda em G0 continua em stake fixo $1.00, stepIndex 0, contrato do modelo aprovado
    const order2 = computeNextCasinoOrder(
      afterLoss,
      realHistorianCfg,
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [2, 4, 6],
      99,
      {
        ...approvedInput,
        liveSignal: {
          contractType: 'DIGITOVER',
          barrier: 3,
          contractLabel: 'Over 3',
          reason: 'Modelo aprovado → Over 3',
        },
      }
    );
    expect(order2.shouldTrade).toBe(true);
    expect(order2.stepIndex).toBe(0);
    expect(order2.stakeUsd).toBe(1.0);
    expect(order2.contractType).toBe('DIGITOVER');
    expect(order2.barrier).toBe(3);

    // 4) Se a aprovação cair após a perda em G0, a próxima ordem é bloqueada imediatamente
    const blockedAfterLoss = computeNextCasinoOrder(
      afterLoss,
      realHistorianCfg,
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [2, 4, 6],
      99,
      {
        ...approvedInput,
        gateOpen: false,
        gateMessage: 'Aprovação expirada',
        liveSignal: null,
      }
    );
    expect(blockedAfterLoss.shouldTrade).toBe(false);
    expect(blockedAfterLoss.historianGateBlocked).toBe(true);
  });

  it('dívida de ciclo salva de antes (reload) NÃO gera ordem de recuperação nem ignora aprovação em Conta Real', () => {
    const hydratedWithDebt = {
      ...createInitialCasinoSessionState(),
      cycleStep: 2,
      cycleDebtUsd: 4.5,
      cycleTargetProfitUsd: 0.95,
      sessionPnlUsd: -4.5,
      totalTrades: 2,
      totalLosses: 2,
    };

    // 1) Sem aprovação válida: BLOQUEIA mesmo com cycleStep === 2 e cycleDebtUsd === 4.50
    const blocked = computeNextCasinoOrder(
      hydratedWithDebt,
      realHistorianCfg,
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [1, 3, 5],
      100,
      {
        gateOpen: false,
        gateMessage: 'Trava de Conta Real: sem aprovação válida',
        ruleName: 'Trava de Conta Real',
        liveSignal: null,
        accountType: 'real',
        strictRealAccountLock: true,
      }
    );
    expect(blocked.shouldTrade).toBe(false);
    expect(blocked.historianGateBlocked).toBe(true);
    expect(blocked.stepIndex).toBe(0);
    expect(blocked.stakeUsd).toBe(1.0);

    // 2) Com aprovação válida mas sem sinal do modelo aprovado: AGUARDA (não faz fallback para Par/Ímpar G2)
    const waiting = computeNextCasinoOrder(
      hydratedWithDebt,
      realHistorianCfg,
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [1, 3, 5],
      100,
      {
        gateOpen: true,
        gateMessage: '',
        ruleName: 'Markov 10×10 Aprovado',
        liveSignal: null,
        accountType: 'real',
        strictRealAccountLock: true,
      }
    );
    expect(waiting.shouldTrade).toBe(false);
    expect(waiting.stepIndex).toBe(0);
    expect(waiting.stakeUsd).toBe(1.0);

    // 3) Com aprovação válida + sinal do modelo aprovado: ignora dívida salva, usa stake fixo $1.00 e contrato aprovado
    const fixedOrder = computeNextCasinoOrder(
      hydratedWithDebt,
      realHistorianCfg,
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [1, 3, 5],
      100,
      {
        gateOpen: true,
        gateMessage: '',
        ruleName: 'Markov 10×10 Aprovado',
        liveSignal: {
          contractType: 'DIGITUNDER',
          barrier: 6,
          contractLabel: 'Under 6',
          reason: 'Sinal aprovado Under 6',
        },
        accountType: 'real',
        strictRealAccountLock: true,
      }
    );
    expect(fixedOrder.shouldTrade).toBe(true);
    expect(fixedOrder.stepIndex).toBe(0);
    expect(fixedOrder.stakeUsd).toBe(1.0);
    expect(fixedOrder.contractType).toBe('DIGITUNDER');
    expect(fixedOrder.barrier).toBe(6);

    // 4) Liquidação em Conta Real também limpa dívida residual salva anteriormente
    const afterSettle = applySettledTradeToCasinoState(
      hydratedWithDebt,
      realHistorianCfg,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 9,
        contractId: 90002,
      },
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      { accountType: 'real' }
    );
    expect(afterSettle.cycleStep).toBe(0);
    expect(afterSettle.cycleDebtUsd).toBe(0);
    expect(afterSettle.sessionPnlUsd).toBe(-5.5);
  });

  it('expira aprovação exatamente aos 10 minutos a partir do último tick auditado (report.endEpoch) e invalida ao mudar ativo, stake, payout ou conta', () => {
    const t0 = 1_700_000_000_000;
    const t0Sec = Math.floor(t0 / 1000);
    const report = buildApprovedAuditReport('1HZ10V', DEFAULT_LIVE_DIGIT_PAYOUTS, t0Sec);
    const snapshot = createHistorianApprovalSnapshot({
      symbol: '1HZ10V',
      accountType: 'real',
      baseStakeUsd: 1.0,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      approvedAtMs: t0 + 30_000, // auditoria terminou 30s após o último tick
      lastAuditedTickEpoch: report.endEpoch,
    });

    // Válida em report.endEpoch + 9min 59s (mesmo que approvedAtMs tenha sido 30s depois)
    const validJustBefore = validateHistorianApproval({
      report,
      snapshot,
      currentSymbol: '1HZ10V',
      currentAccountType: 'real',
      currentBaseStakeUsd: 1.0,
      currentPayouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      nowMs: t0 + HISTORIAN_APPROVAL_TTL_MS - 1000,
    });
    expect(validJustBefore.valid).toBe(true);
    expect(validJustBefore.reasonCode).toBe('VALID');
    expect(validJustBefore.remainingMs).toBe(1000);

    // Expirada exatamente em report.endEpoch + 10min (NÃO espera approvedAtMs + 10min!)
    const expiredAtLimit = validateHistorianApproval({
      report,
      snapshot,
      currentSymbol: '1HZ10V',
      currentAccountType: 'real',
      currentBaseStakeUsd: 1.0,
      currentPayouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      nowMs: t0 + HISTORIAN_APPROVAL_TTL_MS,
    });
    expect(expiredAtLimit.valid).toBe(false);
    expect(expiredAtLimit.reasonCode).toBe('EXPIRED');
    expect(expiredAtLimit.remainingMs).toBe(0);
    expect(expiredAtLimit.message).toMatch(/último tick auditado/i);

    // Auditoria concluída AGORA usando ticks em cache antigos (>= 10 min atrás) já nasce EXPIRADA
    const staleNowMs = t0 + HISTORIAN_APPROVAL_TTL_MS + 15_000;
    const staleSnapshot = createHistorianApprovalSnapshot({
      symbol: '1HZ10V',
      accountType: 'real',
      baseStakeUsd: 1.0,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      approvedAtMs: staleNowMs,
      lastAuditedTickEpoch: report.endEpoch,
    });
    const expiredFromCache = validateHistorianApproval({
      report,
      snapshot: staleSnapshot,
      currentSymbol: '1HZ10V',
      currentAccountType: 'real',
      currentBaseStakeUsd: 1.0,
      currentPayouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      nowMs: staleNowMs,
    });
    expect(expiredFromCache.valid).toBe(false);
    expect(expiredFromCache.reasonCode).toBe('EXPIRED');
    expect(expiredFromCache.remainingMs).toBe(0);

    // Troca de ativo invalida
    const symbolChanged = validateHistorianApproval({
      report,
      snapshot,
      currentSymbol: '1HZ25V',
      currentAccountType: 'real',
      currentBaseStakeUsd: 1.0,
      currentPayouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      nowMs: t0 + 5000,
    });
    expect(symbolChanged.valid).toBe(false);
    expect(symbolChanged.reasonCode).toBe('SYMBOL_CHANGED');

    // Troca de conta invalida
    const accountChanged = validateHistorianApproval({
      report,
      snapshot,
      currentSymbol: '1HZ10V',
      currentAccountType: 'demo',
      currentBaseStakeUsd: 1.0,
      currentPayouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      nowMs: t0 + 5000,
    });
    expect(accountChanged.valid).toBe(false);
    expect(accountChanged.reasonCode).toBe('ACCOUNT_CHANGED');

    // Troca de stake invalida
    const stakeChanged = validateHistorianApproval({
      report,
      snapshot,
      currentSymbol: '1HZ10V',
      currentAccountType: 'real',
      currentBaseStakeUsd: 2.0,
      currentPayouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      nowMs: t0 + 5000,
    });
    expect(stakeChanged.valid).toBe(false);
    expect(stakeChanged.reasonCode).toBe('STAKE_CHANGED');

    // Troca de payout invalida
    const shiftedPayouts: LiveDigitPayoutMap = {
      ...DEFAULT_LIVE_DIGIT_PAYOUTS,
      payoutEvenOdd: DEFAULT_LIVE_DIGIT_PAYOUTS.payoutEvenOdd - 0.015,
    };
    expect(computeHistorianPayoutFingerprint(shiftedPayouts)).not.toBe(
      computeHistorianPayoutFingerprint(DEFAULT_LIVE_DIGIT_PAYOUTS)
    );
    const payoutChanged = validateHistorianApproval({
      report,
      snapshot,
      currentSymbol: '1HZ10V',
      currentAccountType: 'real',
      currentBaseStakeUsd: 1.0,
      currentPayouts: shiftedPayouts,
      nowMs: t0 + 5000,
    });
    expect(payoutChanged.valid).toBe(false);
    expect(payoutChanged.reasonCode).toBe('PAYOUT_CHANGED');
  });

  it('preserva stop-loss rígido mesmo em stake fixo na Conta Real', () => {
    const nearStopLoss = {
      ...createInitialCasinoSessionState(),
      sessionPnlUsd: -19.5,
      totalTrades: 19,
      totalLosses: 19,
    };

    const plan = computeNextCasinoOrder(
      nearStopLoss,
      realHistorianCfg,
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [2, 4, 6],
      100,
      {
        gateOpen: true,
        gateMessage: '',
        ruleName: 'Markov 10×10 Aprovado',
        accountType: 'real',
        strictRealAccountLock: true,
        liveSignal: {
          contractType: 'DIGITODD',
          contractLabel: 'Ímpar (Odd)',
          reason: 'Sinal aprovado',
        },
      }
    );
    expect(plan.shouldTrade).toBe(false);
    expect(plan.stopTriggered).toBe('STOP_LOSS');
  });
});
