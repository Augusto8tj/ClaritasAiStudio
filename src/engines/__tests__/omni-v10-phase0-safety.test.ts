// /src/engines/__tests__/omni-v10-phase0-safety.test.ts
// Testes de segurança completos da Fase 0 (Itens 0.1 a 0.7) + Suporte Universal a Qualquer Ativo Deriv.

import { describe, expect, it } from 'bun:test';
import {
  computeBayesianKellySnapshot,
  computeBrokerStopLossUsdFromPrice,
  computeCoherentMultiplierLimits,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  enrichOmniV10Candles,
  generateFallbackSeedCandles,
  resolveOmniV10AssetSpec,
  runWalkForwardOosValidation,
  warmStartShadowVariants,
} from '../omni-v10-quant-engine';
import {
  buildDerivActiveSymbolsRequest,
  buildDerivContractsForRequest,
  buildDerivMultiplierProposalRequest,
  PUBLIC_DERIV_WS_URL,
  sellWithRetry,
} from '@/services/omni-v10-deriv-bridge';
import {
  buildRiskAccountKey,
  evaluateDailyRiskWithOpenExposure,
  getUtcDayKey,
  loadPersistedRiskState,
  savePersistedRiskState,
  type StorageLike,
} from '../omni-v10-risk-persistence';
import type { OmniV10ClosedTrade, OmniV10Position } from '@/types/omni-desk-v10';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

describe('Fase 0 (0.1 a 0.7) — Segurança, API Deriv v1, Corretora e Travas Persistentes', () => {
  it('0.1: Kelly Bayesiano ignora 100% de trades que não sejam DERIV_WS', () => {
    const fakeTrades: OmniV10ClosedTrade[] = Array.from({ length: 15 }, (_, idx) => ({
      id: `fake-${idx}`,
      contractId: null,
      symbol: '1HZ50V',
      side: 'MULTUP',
      mode: 'DERIV_LIVE_PAPER',
      dataSource: 'FALLBACK_SIM',
      stakeUsd: 10,
      multiplier: 80,
      entryPrice: 260000,
      exitPrice: 264000,
      openedAt: 1000 + idx,
      closedAt: 2000 + idx,
      pnlUsd: 8.5,
      plannedRiskUsd: 5.0,
      commissionUsd: 0.2,
      slippageBps: 1.5,
      rMultiple: 1.7,
      maxFavorableR: 1.8,
      maxAdverseR: -0.1,
      closeReason: 'TAKE_PROFIT',
      regimeAtEntry: 'TREND_PERSISTENT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    }));

    const snap = computeBayesianKellySnapshot(fakeTrades, 500, DEFAULT_OMNI_V10_RISK_CONFIG);
    expect(snap.sampleSize).toBe(0);
    expect(snap.posteriorWinRate).toBeCloseTo(0.5, 4);
  });

  it('0.1: Caçador OOS bloqueia estritamente qualquer scan feito em FALLBACK_SIM (nunca retorna ELITE)', () => {
    const spec = resolveOmniV10AssetSpec('1HZ50V');
    const raw = generateFallbackSeedCandles(spec, 180);
    const report = runWalkForwardOosValidation({
      rawCandles: raw,
      spec,
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      dataSource: 'FALLBACK_SIM',
    });

    expect(report.verdict).toBe('BLOQUEADO');
    expect(report.compositeScore).toBe(0);
    expect(report.blockReason?.toLowerCase()).toContain('simulad');
  });

  it('0.1: Pré-aquecimento da Arena Shadow ignora velas FALLBACK_SIM (0 trades gravados)', () => {
    const spec = resolveOmniV10AssetSpec('1HZ50V');
    const raw = generateFallbackSeedCandles(spec, 160);
    const enriched = enrichOmniV10Candles(raw);

    const warmed = warmStartShadowVariants({
      candles: enriched,
      spec,
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      dataSource: 'FALLBACK_SIM',
    });

    expect(warmed.length).toBe(3);
    for (const v of warmed) {
      expect(v.warmupTradesCount).toBe(0);
      expect(v.closedTrades.length).toBe(0);
      expect(v.netPnlUsd).toBe(0);
    }
  });

  it('0.2: URL pública e payloads Deriv seguem o contrato real da API Options v1', () => {
    expect(PUBLIC_DERIV_WS_URL).toBe('wss://api.derivws.com/trading/v1/options/ws/public');

    const activeReq = buildDerivActiveSymbolsRequest();
    expect(activeReq.active_symbols).toBe('brief');
    expect('product_type' in activeReq).toBe(false);

    const cfReq = buildDerivContractsForRequest('1HZ50V');
    expect(cfReq.contracts_for).toBe('1HZ50V');
    expect('currency' in cfReq).toBe(false);

    const propReq = buildDerivMultiplierProposalRequest({
      symbol: '1HZ50V',
      side: 'MULTUP',
      stakeUsd: 2,
      multiplier: 80,
      currency: 'USD',
      stopLossUsd: 1.0,
      takeProfitUsd: 1.5,
    });
    expect(propReq.underlying_symbol).toBe('1HZ50V');
    expect('symbol' in propReq).toBe(false);
    expect(propReq.contract_type).toBe('MULTUP');
    expect(propReq.multiplier).toBe(80);
  });

  it('0.3: sellWithRetry repete em caso de falha transitória e alerta explicitamente se todas falharem', async () => {
    let attempts = 0;
    const okOnThird = await sellWithRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) return { ok: false, error: 'Network glitch' };
        return { ok: true, soldPrice: 1005.5, profitUsd: 1.25 };
      },
      { maxAttempts: 3, baseDelayMs: 1 }
    );
    expect(okOnThird.ok).toBe(true);
    expect(okOnThird.attempts).toBe(3);
    expect(okOnThird.profitUsd).toBe(1.25);

    const alwaysFails = await sellWithRetry(
      async () => ({ ok: false, error: 'ContractLocked' }),
      { maxAttempts: 3, baseDelayMs: 1 }
    );
    expect(alwaysFails.ok).toBe(false);
    expect(alwaysFails.attempts).toBe(3);
    expect(alwaysFails.error).toContain('ContractLocked');
  });

  it('0.4: Conversão de Break-Even/Trailing para USD calcula o valor exato e sinaliza LOCAL_TRAILING_SELL quando o stop já está no lucro', () => {
    // Stop abaixo da entrada em MULTUP (redução de perda): pode enviar limit_order.stop_loss real em USD
    const reducedLoss = computeBrokerStopLossUsdFromPrice({
      side: 'MULTUP',
      stakeUsd: 10,
      multiplier: 40,
      entryPrice: 1000,
      stopLossPrice: 995, // -0.5% * 40 * $10 = $2.00 + comissão $0.18 = $2.18
      commissionUsd: 0.18,
    });
    expect(reducedLoss.canUpdateBrokerStop).toBe(true);
    expect(reducedLoss.mode).toBe('BROKER_LIMIT');
    expect(reducedLoss.stopLossUsd).toBeCloseTo(2.18, 2);

    // Break-Even / Trailing acima da entrada em MULTUP (stop no lucro): API Deriv stop_loss não aceita lucro
    const profitLock = computeBrokerStopLossUsdFromPrice({
      side: 'MULTUP',
      stakeUsd: 10,
      multiplier: 40,
      entryPrice: 1000,
      stopLossPrice: 1004,
      commissionUsd: 0.18,
    });
    expect(profitLock.canUpdateBrokerStop).toBe(false);
    expect(profitLock.mode).toBe('LOCAL_TRAILING_SELL');
  });

  it('0.5: Stop Loss inclui comissão e RECUSA a ordem se clamp da corretora alterar o risco em mais de 5%', () => {
    // Caso coerente: risco planejado = $10 * 40 * (5/1000) + $0.10 = $2.10 (dentro de [0.25, 9.50])
    const coherent = computeCoherentMultiplierLimits({
      stakeUsd: 10,
      multiplier: 40,
      entryPrice: 1000,
      stopDistancePts: 5,
      takeProfitDistancePts: 10,
      commissionUsd: 0.1,
    });
    expect(coherent.accepted).toBe(true);
    expect(coherent.plannedRiskUsd).toBeCloseTo(2.1, 2);
    expect(coherent.stopLossUsd).toBeCloseTo(2.1, 2);
    expect(coherent.clampDriftPct).toBeLessThanOrEqual(0.05);

    // Caso distorcido pelo clamp mínimo ($0.25): risco planejado = $1 * 20 * 0.005 + $0.01 = $0.11 -> clamp para $0.25 (+127% de desvio!)
    const clampedMin = computeCoherentMultiplierLimits({
      stakeUsd: 1,
      multiplier: 20,
      entryPrice: 1000,
      stopDistancePts: 5,
      takeProfitDistancePts: 10,
      commissionUsd: 0.01,
    });
    expect(clampedMin.accepted).toBe(false);
    expect(clampedMin.clampDriftPct).toBeGreaterThan(0.05);
    expect(clampedMin.rejectReason).toBeTruthy();

    // Caso distorcido pelo clamp máximo (95% do stake): risco planejado = $2 * 100 * 0.015 + $0.10 = $3.10 -> clamp para $1.90 (-38.7%!)
    const clampedMax = computeCoherentMultiplierLimits({
      stakeUsd: 2,
      multiplier: 100,
      entryPrice: 1000,
      stopDistancePts: 15,
      takeProfitDistancePts: 30,
      commissionUsd: 0.1,
    });
    expect(clampedMax.accepted).toBe(false);
    expect(clampedMax.clampDriftPct).toBeGreaterThan(0.05);
  });

  it('0.6: Travas de risco sobrevivem ao recarregamento por conta/dia UTC, incluem risco aberto e só zeram na virada do dia UTC', () => {
    const storage = createMemoryStorage();
    const accountKey = buildRiskAccountKey('DERIV_API_DEMO', 'VRTC12345');
    const day1 = Date.UTC(2026, 11, 27, 14, 0, 0);
    const day1Later = Date.UTC(2026, 11, 27, 23, 55, 0);
    const day2 = Date.UTC(2026, 11, 28, 0, 5, 0);

    expect(getUtcDayKey(day1)).toBe('2026-12-27');
    expect(getUtcDayKey(day2)).toBe('2026-12-28');

    savePersistedRiskState(
      {
        accountKey,
        utcDay: getUtcDayKey(day1),
        realizedDailyPnlUsd: -10.5,
        sessionPeakPnlUsd: 2.0,
        hwmFloorUsd: 1.0,
        hardLockReason: 'Daily Max Drawdown Lock atingido (-$10.50)',
        consecutiveLosses: 3,
        cooldownUntil: day1 + 300_000,
        updatedAt: day1,
      },
      storage
    );

    // Mesmo dia UTC (simulando reload de página): trava DEVE permanecer intacta
    const reloaded = loadPersistedRiskState(accountKey, day1Later, storage);
    expect(reloaded.hardLockReason).toContain('Daily Max Drawdown');
    expect(reloaded.realizedDailyPnlUsd).toBe(-10.5);
    expect(reloaded.consecutiveLosses).toBe(3);

    // Virada do dia UTC: estado zera limpo
    const nextDay = loadPersistedRiskState(accountKey, day2, storage);
    expect(nextDay.hardLockReason).toBeNull();
    expect(nextDay.realizedDailyPnlUsd).toBe(0);
    expect(nextDay.consecutiveLosses).toBe(0);

    // Verifica inclusão do risco aberto no limite diário
    const openPos: OmniV10Position = {
      id: 'p1',
      contractId: null,
      symbol: '1HZ25V',
      side: 'MULTUP',
      mode: 'DERIV_LIVE_PAPER',
      dataSource: 'DERIV_WS',
      stakeUsd: 5,
      multiplier: 40,
      entryPrice: 1000,
      currentPrice: 998,
      stopLossPrice: 990,
      initialStopLossPrice: 990,
      takeProfitPrice: 1020,
      stopLossUsd: 2.0,
      takeProfitUsd: 4.0,
      plannedRiskUsd: 3.5,
      commissionUsd: 0.1,
      slippageBps: 1.5,
      openedAt: day1,
      floatingPnlUsd: -0.5,
      rMultiple: -0.14,
      maxFavorableR: 0,
      maxAdverseR: -0.14,
      breakEvenArmed: false,
      trailingUpdates: 0,
      regimeAtEntry: 'TREND_PERSISTENT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
      hurstAtEntry: 0.62,
      entropyAtEntry: 0.85,
      kalmanSlopeAtEntry: 0.25,
    };

    // Realizado -$7.50 + risco aberto $3.50 = potencial -$11.00 > limite -$10.00 -> deve bloquear novas entradas!
    const riskCheck = evaluateDailyRiskWithOpenExposure({
      realizedDailyPnlUsd: -7.5,
      openPositions: [openPos],
      proposedNewRiskUsd: 0,
      dailyMaxLossUsd: 10.0,
    });
    expect(riskCheck.exceedsDailyLimit).toBe(true);
    expect(riskCheck.totalPotentialLossUsd).toBeCloseTo(11.0, 2);
  });

  it('Universal Asset Support: resolve qualquer ativo Deriv dinamicamente sem cair silenciosamente em 1HZ25V', () => {
    const jumpSpec = resolveOmniV10AssetSpec('JD100', {
      symbol: 'JD100',
      displayName: 'Jump 100 Index',
      market: 'synthetic_index',
      submarket: 'jump_index',
      pipSize: 0.01,
      exchangeIsOpen: true,
      isTradingSuspended: false,
    });
    expect(jumpSpec.symbol).toBe('JD100');
    expect(jumpSpec.label).toBe('Jump 100 Index');
    expect(jumpSpec.decimals).toBe(2);
    expect(jumpSpec.pipSize).toBe(0.01);

    const unknownCustom = resolveOmniV10AssetSpec('BOOM500');
    expect(unknownCustom.symbol).toBe('BOOM500');
    expect(unknownCustom.symbol).not.toBe('1HZ25V');
  });
});
