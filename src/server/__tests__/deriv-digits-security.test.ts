// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DerivDigitsLedgerDb } from '../deriv-digits-db';
import {
  authenticateOrClaimOperator,
  getOperatorAuthStatus,
  issueOperatorBearerToken,
  verifyOperatorBearerToken,
} from '../deriv-digits-auth';
import {
  DerivDigitsServerGateway,
  type DerivOrderExecutor,
} from '../deriv-digits-gateway';
import { validateDerivTokenScopes } from '../deriv-digits-policy';

describe('FASE 5 — Segurança do Servidor (Auth, Política, Escopos, Kill Switch e Idempotência)', () => {
  let db: DerivDigitsLedgerDb;
  const originalEnvPasscode = process.env.DERIV_DIGITS_OPERATOR_PASSCODE;

  beforeEach(() => {
    delete process.env.DERIV_DIGITS_OPERATOR_PASSCODE;
    db = new DerivDigitsLedgerDb(':memory:');
  });

  afterEach(() => {
    db.close();
    if (originalEnvPasscode === undefined) {
      delete process.env.DERIV_DIGITS_OPERATOR_PASSCODE;
    } else {
      process.env.DERIV_DIGITS_OPERATOR_PASSCODE = originalEnvPasscode;
    }
  });

  it('suporta bootstrap atômico com scrypt, rejeita senha errada e valida Bearer HMAC-SHA256 com expiração e proteção contra adulteração', () => {
    expect(getOperatorAuthStatus(db)).toEqual({
      envPasscodeConfigured: false,
      requiresBootstrapClaim: true,
    });

    // Login antes de configurar senha inicial falha com 409
    const preLogin = authenticateOrClaimOperator({ db, passcode: 'minhasenha123', mode: 'login' });
    expect(preLogin.ok).toBe(false);
    expect(preLogin.status).toBe(409);

    // Reivindicação inicial exige >= 6 caracteres
    const shortClaim = authenticateOrClaimOperator({ db, passcode: '1234', mode: 'claim' });
    expect(shortClaim.ok).toBe(false);
    expect(shortClaim.status).toBe(400);

    // Reivindicação válida salva hash scrypt e retorna Bearer
    const claimed = authenticateOrClaimOperator({ db, passcode: 'SegredoOperador#2026', mode: 'claim' });
    expect(claimed.ok).toBe(true);
    expect(claimed.claimed).toBe(true);
    expect(claimed.token).toBeTruthy();

    expect(getOperatorAuthStatus(db).requiresBootstrapClaim).toBe(false);

    // Token Bearer válido passa; adulterado ou expirado falha
    const validCheck = verifyOperatorBearerToken(`Bearer ${claimed.token!}`);
    expect(validCheck.valid).toBe(true);

    const tampered = `${claimed.token!.slice(0, -3)}xxx`;
    expect(verifyOperatorBearerToken(`Bearer ${tampered}`).valid).toBe(false);

    const shortLived = issueOperatorBearerToken(60_000);
    expect(verifyOperatorBearerToken(shortLived.token, Date.now() + 120_000).valid).toBe(false);

    // Senha errada falha com 401
    const wrongLogin = authenticateOrClaimOperator({ db, passcode: 'SenhaErrada999', mode: 'login' });
    expect(wrongLogin.ok).toBe(false);
    expect(wrongLogin.status).toBe(401);

    // DERIV_DIGITS_OPERATOR_PASSCODE no ambiente tem precedência absoluta
    process.env.DERIV_DIGITS_OPERATOR_PASSCODE = 'EnvPasscodeMaster!';
    expect(getOperatorAuthStatus(db).envPasscodeConfigured).toBe(true);
    expect(authenticateOrClaimOperator({ db, passcode: 'SegredoOperador#2026', mode: 'login' }).ok).toBe(false);
    expect(authenticateOrClaimOperator({ db, passcode: 'EnvPasscodeMaster!', mode: 'login' }).ok).toBe(true);
  });

  it('valida escopos mínimos da Deriv (exige read + trade e bloqueia admin/payments em Conta Real)', () => {
    expect(validateDerivTokenScopes(['read', 'trade'], 'real').valid).toBe(true);
    expect(validateDerivTokenScopes(['read'], 'demo').valid).toBe(false);
    expect(validateDerivTokenScopes(['read', 'trade', 'admin'], 'real').valid).toBe(false);
    expect(validateDerivTokenScopes(['read', 'trade', 'payments'], 'real').valid).toBe(false);
    expect(validateDerivTokenScopes(['read', 'trade', 'admin'], 'demo').valid).toBe(true);
  });

  it('impõe idempotência estrita em banco SQLite: reenvio da mesma idempotencyKey executa na Deriv apenas UMA vez', async () => {
    const executeTrade = vi.fn<DerivOrderExecutor['executeTrade']>(async () => ({
      status: 'won',
      contractId: 901001,
      profitUsd: 0.95,
      exitDigit: 4,
      balanceAfter: 100.95,
    }));

    const gateway = new DerivDigitsServerGateway({
      db,
      executor: { executeTrade },
      tokenCheck: () => true,
    });

    const intent = {
      idempotencyKey: 'idem-order-key-0001',
      accountType: 'demo' as const,
      symbol: '1HZ10V',
      contractType: 'DIGITEVEN' as const,
      stakeUsd: 1.0,
      durationTicks: 1,
      initiator: 'Manual' as const,
    };

    const first = await gateway.submitOrderIntent(intent);
    const second = await gateway.submitOrderIntent(intent);

    expect(first.ok).toBe(true);
    expect(first.idempotentReplay).toBe(false);
    expect(first.record?.contractId).toBe(901001);

    expect(second.ok).toBe(true);
    expect(second.idempotentReplay).toBe(true);
    expect(second.record?.contractId).toBe(901001);

    // O executor da Deriv foi chamado exatamente UMA única vez
    expect(executeTrade).toHaveBeenCalledTimes(1);
  });

  it('impõe ativos permitidos, stake máximo, perda diária, Conta Real sem token e botão de parada (Kill Switch)', async () => {
    let tradeIdx = 0;
    const executeTrade = vi.fn<DerivOrderExecutor['executeTrade']>(async (intent) => {
      tradeIdx += 1;
      return {
        status: 'lost',
        contractId: 800000 + tradeIdx,
        profitUsd: -intent.stakeUsd,
        exitDigit: 9,
      };
    });

    const gateway = new DerivDigitsServerGateway({
      db,
      executor: { executeTrade },
      tokenCheck: (acc) => acc === 'demo', // Conta Real SEM token no servidor
    });

    gateway.updatePolicy({ maxStakeUsd: 5.0, dailyLossLimitUsd: 6.0 });

    // 1) Conta Real sem DERIV_REAL_TOKEN é bloqueada
    const realBlocked = await gateway.submitOrderIntent({
      idempotencyKey: 'idem-real-disabled-1',
      accountType: 'real',
      symbol: '1HZ10V',
      contractType: 'DIGITEVEN',
      stakeUsd: 1.0,
      durationTicks: 1,
      initiator: 'Manual',
    });
    expect(realBlocked.ok).toBe(false);
    expect(realBlocked.policyCode).toBe('REAL_ACCOUNT_DISABLED');

    // 2) Ativo fora da whitelist é bloqueado
    const badSymbol = await gateway.submitOrderIntent({
      idempotencyKey: 'idem-bad-symbol-1',
      accountType: 'demo',
      symbol: 'frxEURUSD',
      contractType: 'DIGITEVEN',
      stakeUsd: 1.0,
      durationTicks: 1,
      initiator: 'Manual',
    });
    expect(badSymbol.ok).toBe(false);
    expect(badSymbol.policyCode).toBe('SYMBOL_NOT_ALLOWED');

    // 3) Barreira impossível (DIGITOVER 9) é bloqueada
    const badBarrier = await gateway.submitOrderIntent({
      idempotencyKey: 'idem-bad-barrier-1',
      accountType: 'demo',
      symbol: '1HZ10V',
      contractType: 'DIGITOVER',
      barrier: 9,
      stakeUsd: 1.0,
      durationTicks: 1,
      initiator: 'Manual',
    });
    expect(badBarrier.ok).toBe(false);
    expect(badBarrier.policyCode).toBe('INVALID_BARRIER');

    // 4) Stake acima do teto do servidor ($5.00) é bloqueado
    const overStake = await gateway.submitOrderIntent({
      idempotencyKey: 'idem-over-stake-1',
      accountType: 'demo',
      symbol: '1HZ10V',
      contractType: 'DIGITEVEN',
      stakeUsd: 5.5,
      durationTicks: 1,
      initiator: 'Manual',
    });
    expect(overStake.ok).toBe(false);
    expect(overStake.policyCode).toBe('STAKE_EXCEEDS_MAX');

    // 5) Perda diária: perde $4.00, depois tenta apostar $3.00 (pior caso -$7.00 < -$6.00) -> bloqueado!
    const loss1 = await gateway.submitOrderIntent({
      idempotencyKey: 'idem-loss-1',
      accountType: 'demo',
      symbol: '1HZ10V',
      contractType: 'DIGITEVEN',
      stakeUsd: 4.0,
      durationTicks: 1,
      initiator: 'Piloto',
    });
    expect(loss1.ok).toBe(true);

    const overDaily = await gateway.submitOrderIntent({
      idempotencyKey: 'idem-over-daily-2',
      accountType: 'demo',
      symbol: '1HZ10V',
      contractType: 'DIGITEVEN',
      stakeUsd: 3.0,
      durationTicks: 1,
      initiator: 'Piloto',
    });
    expect(overDaily.ok).toBe(false);
    expect(overDaily.policyCode).toBe('DAILY_LOSS_LIMIT_EXCEEDED');

    // 6) Kill Switch ativo bloqueia até aposta dentro do limite ($1.00)
    gateway.setKillSwitch({ active: true, reason: 'Teste de parada imediata' });
    const killed = await gateway.submitOrderIntent({
      idempotencyKey: 'idem-kill-switch-1',
      accountType: 'demo',
      symbol: '1HZ10V',
      contractType: 'DIGITEVEN',
      stakeUsd: 1.0,
      durationTicks: 1,
      initiator: 'Manual',
    });
    expect(killed.ok).toBe(false);
    expect(killed.httpStatus).toBe(423);
    expect(killed.policyCode).toBe('KILL_SWITCH_ACTIVE');

    // Apenas a ordem válida #5 atingiu a Deriv
    expect(executeTrade).toHaveBeenCalledTimes(1);

    // Ledger em banco registrou tanto as ordens bloqueadas quanto os eventos de auditoria
    const status = gateway.getStatus('demo');
    expect(status.dailyRisk.realizedPnlUsd).toBe(-4.0);
    expect(status.recentIntents.length).toBeGreaterThanOrEqual(5);
    expect(status.recentAuditEvents.some((e) => e.eventType === 'KILL_SWITCH_ON')).toBe(true);
  });
});
