import { describe, expect, it } from 'vitest';
import {
  clampSafeStake,
  computeTodayPnL,
  countTodayConsecutiveLosses,
  evaluatePreTradeSafety,
  LAB_READINESS_MATRIX,
} from '../execution-safety-guard';
import type { Operation } from '@/lib/types';

const nowIso = () => new Date().toISOString();

describe('execution-safety-guard', () => {
  it('blocks execution when daily stop-loss is reached and requests autopilot pause', () => {
    const res = evaluatePreTradeSafety({
      stake: 1,
      accountBalance: 100,
      dailyPnL: -10,
      dailyLossLimit: 10,
      dailyProfitTarget: 20,
      consecutiveLosses: 1,
      maxConsecutiveLosses: 3,
      latestDataEpochSec: Math.floor(Date.now() / 1000) - 5,
    });
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('DAILY_STOP_LOSS');
    expect(res.shouldPauseAutopilot).toBe(true);
  });

  it('blocks execution when daily profit target is reached', () => {
    const res = evaluatePreTradeSafety({
      stake: 1,
      accountBalance: 120,
      dailyPnL: 20,
      dailyLossLimit: 10,
      dailyProfitTarget: 20,
      consecutiveLosses: 0,
      maxConsecutiveLosses: 3,
    });
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('DAILY_PROFIT_TARGET');
    expect(res.shouldPauseAutopilot).toBe(true);
  });

  it('blocks execution when feed data is stale beyond tolerance', () => {
    const nowMs = 1_700_000_000_000;
    const res = evaluatePreTradeSafety({
      stake: 1,
      accountBalance: 100,
      dailyPnL: 0,
      dailyLossLimit: 10,
      consecutiveLosses: 0,
      maxConsecutiveLosses: 3,
      latestDataEpochSec: Math.floor(nowMs / 1000) - 200,
      maxStaleSeconds: 150,
      nowMs,
    });
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('STALE_FEED');
  });

  it('blocks execution when stake exceeds 5% bankroll cap or account balance', () => {
    const capRes = evaluatePreTradeSafety({
      stake: 12,
      accountBalance: 100,
      dailyPnL: 0,
      dailyLossLimit: 10,
      consecutiveLosses: 0,
      maxConsecutiveLosses: 3,
      maxStakePctOfBalance: 0.05,
    });
    expect(capRes.allowed).toBe(false);
    expect(capRes.code).toBe('STAKE_EXCEEDS_BANKROLL_CAP');

    const balRes = evaluatePreTradeSafety({
      stake: 150,
      accountBalance: 100,
      dailyPnL: 0,
      dailyLossLimit: 10,
      consecutiveLosses: 0,
      maxConsecutiveLosses: 3,
    });
    expect(balRes.allowed).toBe(false);
    expect(balRes.code).toBe('INSUFFICIENT_BALANCE');
  });

  it('blocks execution after max consecutive losses', () => {
    const res = evaluatePreTradeSafety({
      stake: 1,
      accountBalance: 100,
      dailyPnL: -3,
      dailyLossLimit: 10,
      consecutiveLosses: 3,
      maxConsecutiveLosses: 3,
    });
    expect(res.allowed).toBe(false);
    expect(res.code).toBe('CONSECUTIVE_LOSSES');
    expect(res.shouldPauseAutopilot).toBe(true);
  });

  it('allows execution when all risk and freshness checks pass', () => {
    const nowMs = 1_700_000_000_000;
    const res = evaluatePreTradeSafety({
      stake: 2,
      accountBalance: 100,
      dailyPnL: 1.5,
      dailyLossLimit: 10,
      dailyProfitTarget: 20,
      consecutiveLosses: 1,
      maxConsecutiveLosses: 3,
      openPositionsCount: 0,
      maxOpenPositions: 1,
      latestDataEpochSec: Math.floor(nowMs / 1000) - 10,
      maxStaleSeconds: 150,
      nowMs,
    });
    expect(res.allowed).toBe(true);
  });

  it('clamps stake strictly within 5% bankroll cap and account balance', () => {
    expect(clampSafeStake(50, 100, 0.05)).toBe(5);
    expect(clampSafeStake(2, 100, 0.05)).toBe(2);
    expect(clampSafeStake(10, 4, 0.05, 0.35)).toBe(0.35);
  });

  it('counts today consecutive losses and daily PnL accurately', () => {
    const ops: Operation[] = [
      { id: 1, timestamp: new Date(Date.now() - 30_000).toISOString(), asset: 'R_100', type: 'CALL', stake: 1, status: 'won', result: 0.85, initiator: 'Piloto' },
      { id: 2, timestamp: new Date(Date.now() - 20_000).toISOString(), asset: 'R_100', type: 'CALL', stake: 1, status: 'lost', result: -1, initiator: 'Piloto' },
      { id: 3, timestamp: nowIso(), asset: 'R_100', type: 'CALL', stake: 1, status: 'lost', result: -1, initiator: 'Piloto' },
    ];
    expect(countTodayConsecutiveLosses(ops, 'Piloto')).toBe(2);
    expect(computeTodayPnL(ops, 'Piloto')).toBeCloseTo(-1.15, 2);
  });

  it('exposes complete audited readiness matrix across core labs', () => {
    expect(LAB_READINESS_MATRIX.length).toBeGreaterThanOrEqual(10);
    expect(LAB_READINESS_MATRIX.some((l) => l.route === '/backtesting')).toBe(true);
    expect(LAB_READINESS_MATRIX.some((l) => l.route === '/deriv-trader-multipliers')).toBe(true);
  });
});
