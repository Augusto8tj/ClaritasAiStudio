// /src/engines/__tests__/omni-v10-phase-a-collection-mode.test.ts
// Testes TDD (Red -> Green) da Fase A — Modo Coleta (Paper e Demo)
// - Sem amostra suficiente no trio (versão, ativo, estratégia), usa stake mínimo Deriv ($1.00) sem bloqueio por Kelly.
// - Mantém ativos: filtro de custo (<= 0.10), regime, perda diária, cooldown, risco coerente e DERIV_WS.
// - Marca trades com sizingMode: 'COLETA' e exibe selo na tela.
// - NUNCA disponível em DERIV_API_REAL.
// - Kelly assume após collectionMinTrades (padrão 30); se Kelly = 0, para de operar esse trio.

import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApexOmniDeskV10 } from '@/components/labs/ApexOmniDeskV10';
import {
  closeUnifiedSimulatedPosition,
  computeBayesianKellySnapshot,
  computeOmniV10Telemetry,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  enrichOmniV10Candles,
  evaluateOmniV10Signal,
  openUnifiedSimulatedPosition,
  resolveOmniV10AssetSpec,
} from '../omni-v10-quant-engine';
import {
  createInitialAdaptiveGovernanceState,
  getTrioSampleForSizing,
  recordClosedTradeInGovernance,
  recordOosValidationOnChampion,
  validateOrderExecutionGate,
} from '../omni-v10-governance';
import type { OmniV10ClosedTrade, OmniV10RiskConfig } from '@/types/omni-desk-v10';

const FIXED_BASE_TS = Date.UTC(2026, 0, 1, 12, 0, 0);

/** Gera série determinística de tendência altista limpa compatível com 1HZ25V (cost_R <= 0.10 e stop coerente no mult x160). */
function buildCleanUptrendCandles(count = 120) {
  return Array.from({ length: count }, (_, i) => {
    const base = 10000 * Math.pow(1.0028, i);
    const open = base * 0.9995;
    const close = base * 1.0022;
    return {
      timestamp: FIXED_BASE_TS + i * 60_000,
      open,
      high: close * 1.0005,
      low: open * 0.9994,
      close,
    };
  });
}

function buildValidSignalFixture() {
  const spec = {
    ...resolveOmniV10AssetSpec('1HZ25V'),
    estimatedCommissionBps: 1.5,
    estimatedSpreadBps: 1.0,
  };
  const enriched = enrichOmniV10Candles(buildCleanUptrendCandles(120));
  const last = enriched[enriched.length - 1];
  const cfg: OmniV10RiskConfig = {
    ...DEFAULT_OMNI_V10_RISK_CONFIG,
    stakeMode: 'BAYESIAN_KELLY',
    bankrollUsd: 50,
    fixedStakeUsd: 5.0,
    paperSlippageBps: 1.0,
  };
  const telemetry = computeOmniV10Telemetry(enriched, [], spec, cfg);
  const currentBid = last.close * (1 - 0.00005);
  const currentAsk = last.close * (1 + 0.00005);
  return { spec, enriched, cfg, telemetry, currentBid, currentAsk };
}

describe('Fase A — Modo Coleta (Paper e Demo)', () => {
  it('Aceite principal: em Demo com 0 trades e sinal válido sob BAYESIAN_KELLY, a ordem abre em modo COLETA com stake mínimo Deriv ($1.00); em Real, NÃO abre', () => {
    const { spec, enriched, cfg, telemetry, currentBid, currentAsk } = buildValidSignalFixture();
    const zeroKelly = computeBayesianKellySnapshot([], cfg.bankrollUsd, cfg);
    expect(zeroKelly.shouldSkipTrade).toBe(true);
    expect(zeroKelly.recommendedStakeUsd).toBe(0);

    // 1) Em DERIV_API_DEMO com 0 trades no trio -> ABRE em modo COLETA com stake mínimo ($1.00)
    const demoDecision = evaluateOmniV10Signal({
      candles: enriched,
      telemetry,
      spec,
      config: cfg,
      kelly: zeroKelly,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_API_DEMO',
      trioSampleCount: 0,
    });

    expect(demoDecision.action).toBe('BUY_MULTUP');
    expect(demoDecision.blockedBy).toBeNull();
    expect(demoDecision.stakeUsd).toBe(1.0);
    expect(demoDecision.sizingMode).toBe('COLETA');

    // 2) Em DERIV_LIVE_PAPER com 0 trades no trio -> também ABRE em modo COLETA e propaga sizingMode para posição/trade
    const paperDecision = evaluateOmniV10Signal({
      candles: enriched,
      telemetry,
      spec,
      config: cfg,
      kelly: zeroKelly,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_LIVE_PAPER',
      trioSampleCount: 0,
    });

    expect(paperDecision.action).toBe('BUY_MULTUP');
    expect(paperDecision.stakeUsd).toBe(1.0);
    expect(paperDecision.sizingMode).toBe('COLETA');

    const simPos = openUnifiedSimulatedPosition({
      id: 'col-1',
      decision: paperDecision,
      spec,
      config: cfg,
      openedAt: FIXED_BASE_TS,
      dataSource: 'DERIV_WS',
      telemetry,
    });
    expect(simPos.sizingMode).toBe('COLETA');

    const simClosed = closeUnifiedSimulatedPosition({
      position: simPos,
      rawExitPrice: simPos.takeProfitPrice,
      closedAt: FIXED_BASE_TS + 60_000,
      closeReason: 'TAKE_PROFIT',
      config: cfg,
    });
    expect(simClosed.sizingMode).toBe('COLETA');

    // 3) Em DERIV_API_REAL com 0 trades no trio -> NUNCA entra em modo COLETA e NÃO abre!
    const realDecision = evaluateOmniV10Signal({
      candles: enriched,
      telemetry,
      spec,
      config: cfg,
      kelly: zeroKelly,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_API_REAL',
      trioSampleCount: 0,
    });

    expect(realDecision.action).toBe('HOLD');
    expect(realDecision.sizingMode).not.toBe('COLETA');
    expect(realDecision.blockedBy).toBeTruthy();

    // 4) Defesa em profundidade: validateOrderExecutionGate bloqueia COLETA em DERIV_API_REAL mesmo com trio validado + realModeConfirmed
    let gov = createInitialAdaptiveGovernanceState(cfg, 1200);
    gov = recordOosValidationOnChampion(gov, {
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      passedDeepValidation: true,
      oosTrades: 260,
      oosLowerCiR: 0.15,
      holdoutLowerCiR: 0.1,
    });
    for (let i = 0; i < 1200; i++) {
      gov = recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: i % 3 === 0 ? -0.5 : 1.0,
        symbol: '1HZ25V',
        strategy: 'TREND_KALMAN_BREAKOUT',
      });
    }

    const realGateWithColeta = validateOrderExecutionGate({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      governance: gov,
      realModeConfirmed: true,
      sizingMode: 'COLETA',
    });

    expect(realGateWithColeta.allowed).toBe(false);
    expect(realGateWithColeta.reason?.toLowerCase()).toContain('coleta');
  });

  it('Filtros obrigatórios (custo <= 0.10, regime e stop coerente <= 5%) continuam bloqueando mesmo em modo COLETA', () => {
    const { spec, enriched, cfg, telemetry, currentBid, currentAsk } = buildValidSignalFixture();
    const zeroKelly = computeBayesianKellySnapshot([], cfg.bankrollUsd, cfg);

    // 1) Filtro de custo (cost_R > 0.10) continua bloqueando em COLETA
    const expensiveSpec = { ...spec, estimatedCommissionBps: 45 };
    const costBlocked = evaluateOmniV10Signal({
      candles: enriched,
      telemetry,
      spec: expensiveSpec,
      config: cfg,
      kelly: zeroKelly,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_API_DEMO',
      trioSampleCount: 0,
    });
    expect(costBlocked.action).toBe('HOLD');
    expect(costBlocked.costToStopRatio).toBeGreaterThan(0.1);
    expect(costBlocked.blockedBy?.toLowerCase()).toContain('custo');

    // 2) Filtro de regime (RANDOM_WALK_NOISE) continua bloqueando em COLETA
    const noisyTelemetry = {
      ...telemetry,
      regime: 'RANDOM_WALK_NOISE' as const,
      vetoReason: 'Regime neutro',
    };
    const regimeBlocked = evaluateOmniV10Signal({
      candles: enriched,
      telemetry: noisyTelemetry,
      spec,
      config: cfg,
      kelly: zeroKelly,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_API_DEMO',
      trioSampleCount: 0,
    });
    expect(regimeBlocked.action).toBe('HOLD');

    // 3) Coerência de stop (clamp > 5%) continua bloqueando em COLETA
    const clampBlocked = evaluateOmniV10Signal({
      candles: enriched,
      telemetry,
      spec,
      config: cfg,
      kelly: zeroKelly,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_API_DEMO',
      trioSampleCount: 0,
      minBrokerStopLossUsd: 0.95, // força clamp severo sobre stake $1.00
    });
    expect(clampBlocked.action).toBe('HOLD');
  });

  it('Kelly assume após collectionMinTrades (padrão 30) no trio: se Kelly = 0 para esse trio, PARA de operar; se outro trio tem 0 trades, continua em COLETA', () => {
    const { spec, enriched, cfg, telemetry, currentBid, currentAsk } = buildValidSignalFixture();
    // Padrão configurado deve ser 30
    expect(cfg.collectionMinTrades).toBe(30);

    // 29 trades negativos no trio -> ainda em coleta (< 30)
    const losingTrades29: OmniV10ClosedTrade[] = Array.from({ length: 29 }, (_, i) => ({
      id: `l-${i}`,
      contractId: i + 1,
      symbol: '1HZ25V',
      side: 'MULTUP',
      mode: 'DERIV_API_DEMO',
      dataSource: 'DERIV_WS',
      stakeUsd: 1.0,
      multiplier: 40,
      entryPrice: 10000,
      exitPrice: 9990,
      openedAt: FIXED_BASE_TS + i * 60_000,
      closedAt: FIXED_BASE_TS + (i + 1) * 60_000,
      pnlUsd: i % 2 === 0 ? -0.5 : 0.3,
      plannedRiskUsd: 0.5,
      commissionUsd: 0.01,
      slippageBps: 0,
      rMultiple: i % 2 === 0 ? -1.0 : 0.6,
      maxFavorableR: 0.6,
      maxAdverseR: -1.0,
      closeReason: i % 2 === 0 ? 'STOP_LOSS' : 'TAKE_PROFIT',
      regimeAtEntry: 'TREND_PERSISTENT',
      strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
    }));

    const kelly29 = computeBayesianKellySnapshot(losingTrades29, cfg.bankrollUsd, cfg);
    expect(kelly29.shouldSkipTrade).toBe(true);

    const decAt29 = evaluateOmniV10Signal({
      candles: enriched,
      telemetry,
      spec,
      config: cfg,
      kelly: kelly29,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_API_DEMO',
      trioSampleCount: 29,
    });
    expect(decAt29.action).toBe('BUY_MULTUP');
    expect(decAt29.sizingMode).toBe('COLETA');
    expect(decAt29.stakeUsd).toBe(1.0);

    // 30 trades negativos no trio -> Kelly assume e PARA de operar esse trio!
    const decAt30ZeroKelly = evaluateOmniV10Signal({
      candles: enriched,
      telemetry,
      spec,
      config: cfg,
      kelly: kelly29,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_API_DEMO',
      trioSampleCount: 30,
    });
    expect(decAt30ZeroKelly.action).toBe('HOLD');
    expect(decAt30ZeroKelly.sizingMode).toBe('KELLY');

    // 30 trades fortemente positivos no trio -> Kelly assume e opera com sizingMode = 'KELLY'
    const winningTrades30: OmniV10ClosedTrade[] = Array.from({ length: 30 }, (_, i) => ({
      ...losingTrades29[0],
      id: `w-${i}`,
      pnlUsd: i % 5 === 0 ? -0.4 : 1.0,
      rMultiple: i % 5 === 0 ? -0.8 : 2.0,
    }));
    const kellyWin30 = computeBayesianKellySnapshot(winningTrades30, 500, cfg, {
      multiplier: 40,
      stopPct: 0.005,
      commissionPct: 0.00015,
    });
    expect(kellyWin30.shouldSkipTrade).toBe(false);

    const decAt30WinKelly = evaluateOmniV10Signal({
      candles: enriched,
      telemetry,
      spec,
      config: { ...cfg, bankrollUsd: 500 },
      kelly: kellyWin30,
      currentBid,
      currentAsk,
      executionMode: 'DERIV_API_DEMO',
      trioSampleCount: 30,
    });
    expect(decAt30WinKelly.action).toBe('BUY_MULTUP');
    expect(decAt30WinKelly.sizingMode).toBe('KELLY');
    expect(decAt30WinKelly.stakeUsd).toBeGreaterThanOrEqual(1.0);

    // Isolamento por trio via getTrioSampleForSizing: 30 trades em R_10 não encerram coleta em 1HZ25V
    let gov = createInitialAdaptiveGovernanceState(cfg, 1200);
    for (let i = 0; i < 30; i++) {
      gov = recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: -0.5,
        symbol: 'R_10',
        strategy: 'TREND_KALMAN_BREAKOUT',
      });
    }
    const champ = gov.versions.find((v) => v.versionId === gov.championVersionId);

    const sampleR10 = getTrioSampleForSizing({
      executionMode: 'DERIV_API_DEMO',
      version: champ,
      closedTrades: [],
      symbol: 'R_10',
      strategy: 'TREND_KALMAN_BREAKOUT',
    });
    const sample1HZ25V = getTrioSampleForSizing({
      executionMode: 'DERIV_API_DEMO',
      version: champ,
      closedTrades: [],
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
    });
    expect(sampleR10.sampleCount).toBe(30);
    expect(sample1HZ25V.sampleCount).toBe(0);
  });

  it('UI exibe selo MODO COLETA em Paper/Demo quando em coleta sob BAYESIAN_KELLY e nunca exibe em DERIV_API_REAL', () => {
    const kellyCfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      stakeMode: 'BAYESIAN_KELLY',
    };
    const emptyGov = createInitialAdaptiveGovernanceState(kellyCfg);

    const htmlDemo = renderToStaticMarkup(
      React.createElement(ApexOmniDeskV10, {
        initialTab: 'GOVERNANCE',
        initialSymbol: '1HZ25V',
        initialExecutionMode: 'DERIV_API_DEMO',
        initialRiskConfig: kellyCfg,
        initialGovernanceState: emptyGov,
      })
    );
    expect(htmlDemo).toContain('MODO COLETA');
    expect(htmlDemo).not.toContain('NaN');

    const htmlReal = renderToStaticMarkup(
      React.createElement(ApexOmniDeskV10, {
        initialTab: 'GOVERNANCE',
        initialSymbol: '1HZ25V',
        initialExecutionMode: 'DERIV_API_REAL',
        initialRiskConfig: kellyCfg,
        initialGovernanceState: emptyGov,
      })
    );
    expect(htmlReal).not.toContain('MODO COLETA (');
  });
});
