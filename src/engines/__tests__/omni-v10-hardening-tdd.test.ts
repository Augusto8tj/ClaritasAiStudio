// /src/engines/__tests__/omni-v10-hardening-tdd.test.ts
// Testes TDD (Red -> Green) para os 6 requisitos de endurecimento:
// 1. openOrder exige realModeGate.eligible e realModeConfirmed em DERIV_API_REAL, inclusive MANUAL.
// 2. Qualquer mudança em parâmetro de estratégia ou risco cria nova versão não validada e desarma o motor.
// 3. O gate Real confere ativo (symbol) e estratégia (strategy) iguais aos validados.
// 4. Trades MANUAL não contam para o gate Demo nem para o CUSUM.
// 5. Backtest, Shadow e ao vivo usam a mesma regra de direção (sem diferença de hasLiveTicks).
// 6. Gerador de candles determinístico (sem Date.now no gerador nem nos testes).

import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  computeBayesianKellySnapshot,
  computeOmniV10Telemetry,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  enrichOmniV10Candles,
  evaluateOmniV10Signal,
  generateFallbackSeedCandles,
  getOmniV10AssetSpec,
} from '../omni-v10-quant-engine';
import * as governanceModule from '../omni-v10-governance';
import type { OmniV10ParamVersion, OmniV10RiskConfig } from '@/types/omni-desk-v10';

const FIXED_BASE_TS = Date.UTC(2026, 0, 1, 0, 0, 0);

function buildValidatedVersion(
  config: OmniV10RiskConfig,
  symbol = '1HZ25V',
  strategy: 'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU' = 'TREND_KALMAN_BREAKOUT'
): OmniV10ParamVersion {
  const gov0 = governanceModule.createInitialAdaptiveGovernanceState(config, 1200);
  const demoSeries = Array.from({ length: 1200 }, (_, i) => (i % 3 === 0 ? -0.8 : 0.7));
  return {
    ...gov0.versions[0],
    oosValidated: true,
    oosSymbol: symbol,
    oosStrategy: strategy,
    oosTrades: 240,
    oosLowerCiR: 0.08,
    holdoutLowerCiR: 0.05,
    demoTradesCount: 1200,
    demoNetRSeries: demoSeries,
    demoLowerCiR: 0.11,
  } as OmniV10ParamVersion;
}

describe('Endurecimento TDD (Itens 1 a 6)', () => {
  it('1. openOrder exige realModeGate.eligible e realModeConfirmed em DERIV_API_REAL, inclusive para ordens MANUAL', () => {
    const validateOrderExecutionGate = (governanceModule as Record<string, unknown>)
      .validateOrderExecutionGate as
      | ((params: {
          mode: 'DERIV_LIVE_PAPER' | 'DERIV_API_DEMO' | 'DERIV_API_REAL';
          symbol: string;
          strategy: 'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU' | 'MANUAL';
          governance: ReturnType<typeof governanceModule.createInitialAdaptiveGovernanceState>;
          realModeConfirmed: boolean;
        }) => { allowed: boolean; reason: string | null })
      | undefined;

    expect(typeof validateOrderExecutionGate).toBe('function');

    const unvalidatedGov = governanceModule.createInitialAdaptiveGovernanceState(
      DEFAULT_OMNI_V10_RISK_CONFIG,
      1200
    );

    // Mesmo com realModeConfirmed=true, ordem MANUAL em DERIV_API_REAL sem gate elegível DEVE ser bloqueada
    const manualBlockedNoGate = validateOrderExecutionGate!({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ25V',
      strategy: 'MANUAL',
      governance: unvalidatedGov,
      realModeConfirmed: true,
    });
    expect(manualBlockedNoGate.allowed).toBe(false);

    // Versão validada para 1HZ25V + TREND_KALMAN_BREAKOUT
    const validatedVer = buildValidatedVersion(
      DEFAULT_OMNI_V10_RISK_CONFIG,
      '1HZ25V',
      'TREND_KALMAN_BREAKOUT'
    );
    const validatedGov = {
      ...unvalidatedGov,
      championVersionId: validatedVer.versionId,
      realModeEligible: true,
      demoTradesCompleted: 1200,
      versions: [validatedVer],
    };

    // Mesmo com gate elegível, sem realModeConfirmed=true, ordem MANUAL em DERIV_API_REAL DEVE ser bloqueada
    const manualBlockedNoConfirm = validateOrderExecutionGate!({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ25V',
      strategy: 'MANUAL',
      governance: validatedGov,
      realModeConfirmed: false,
    });
    expect(manualBlockedNoConfirm.allowed).toBe(false);

    // Com gate elegível no ativo validado E realModeConfirmed=true, ordem é liberada
    const manualAllowed = validateOrderExecutionGate!({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ25V',
      strategy: 'MANUAL',
      governance: validatedGov,
      realModeConfirmed: true,
    });
    expect(manualAllowed.allowed).toBe(true);

    // Ordem MANUAL em DERIV_API_REAL em outro ativo (1HZ50V != 1HZ25V validado) DEVE ser bloqueada
    const manualWrongSymbol = validateOrderExecutionGate!({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ50V',
      strategy: 'MANUAL',
      governance: validatedGov,
      realModeConfirmed: true,
    });
    expect(manualWrongSymbol.allowed).toBe(false);

    // Confirma que openOrder no componente realmente usa validateOrderExecutionGate
    const uiSrc = readFileSync(
      resolve(process.cwd(), 'src/components/labs/ApexOmniDeskV10.tsx'),
      'utf-8'
    );
    expect(uiSrc).toContain('validateOrderExecutionGate(');
  });

  it('2. Qualquer mudança em parâmetro de estratégia ou risco cria nova versão não validada e desarma o motor', () => {
    const applyGovernedConfigChange = (governanceModule as Record<string, unknown>)
      .applyGovernedConfigChange as
      | ((params: {
          prevConfig: OmniV10RiskConfig;
          nextConfig: OmniV10RiskConfig;
          governance: ReturnType<typeof governanceModule.createInitialAdaptiveGovernanceState>;
          armed: boolean;
          realModeConfirmed: boolean;
          reasonLabel?: string;
        }) => {
          config: OmniV10RiskConfig;
          governance: ReturnType<typeof governanceModule.createInitialAdaptiveGovernanceState>;
          armed: boolean;
          realModeConfirmed: boolean;
          versionCreated: boolean;
        })
      | undefined;

    expect(typeof applyGovernedConfigChange).toBe('function');

    const baseConfig = { ...DEFAULT_OMNI_V10_RISK_CONFIG };
    const validatedVer = buildValidatedVersion(baseConfig, '1HZ25V', 'TREND_KALMAN_BREAKOUT');
    const validatedGov = {
      ...governanceModule.createInitialAdaptiveGovernanceState(baseConfig, 1200),
      championVersionId: validatedVer.versionId,
      realModeEligible: true,
      demoTradesCompleted: 1200,
      versions: [validatedVer],
    };

    // Caso A: alteração em parâmetro de ESTRATÉGIA (atrStopMult)
    const afterStrategyEdit = applyGovernedConfigChange!({
      prevConfig: baseConfig,
      nextConfig: { ...baseConfig, atrStopMult: baseConfig.atrStopMult + 0.15 },
      governance: validatedGov,
      armed: true,
      realModeConfirmed: true,
    });
    expect(afterStrategyEdit.versionCreated).toBe(true);
    expect(afterStrategyEdit.armed).toBe(false);
    expect(afterStrategyEdit.realModeConfirmed).toBe(false);
    expect(afterStrategyEdit.governance.championVersionId).not.toBe(validatedVer.versionId);
    expect(afterStrategyEdit.governance.realModeEligible).toBe(false);
    expect(afterStrategyEdit.governance.versions[0].oosValidated).toBe(false);
    expect(afterStrategyEdit.governance.versions[0].demoTradesCount).toBe(0);

    // Caso B: alteração em parâmetro de RISCO (dailyMaxLossUsd / fixedStakeUsd)
    const afterRiskEdit = applyGovernedConfigChange!({
      prevConfig: baseConfig,
      nextConfig: { ...baseConfig, dailyMaxLossUsd: baseConfig.dailyMaxLossUsd + 5 },
      governance: validatedGov,
      armed: true,
      realModeConfirmed: true,
    });
    expect(afterRiskEdit.versionCreated).toBe(true);
    expect(afterRiskEdit.armed).toBe(false);
    expect(afterRiskEdit.realModeConfirmed).toBe(false);
    expect(afterRiskEdit.governance.championVersionId).not.toBe(validatedVer.versionId);
    expect(afterRiskEdit.governance.realModeEligible).toBe(false);
    expect(afterRiskEdit.governance.versions[0].oosValidated).toBe(false);
    expect(afterRiskEdit.governance.versions[0].demoTradesCount).toBe(0);
  });

  it('3. O gate Real confere ativo e estratégia iguais aos validados', () => {
    const validatedVer = buildValidatedVersion(
      DEFAULT_OMNI_V10_RISK_CONFIG,
      '1HZ25V',
      'TREND_KALMAN_BREAKOUT'
    );

    const evaluateGate = governanceModule.evaluateRealModeGate as (
      version: OmniV10ParamVersion | undefined,
      demoTradesRequired?: number,
      target?: { symbol?: string; strategy?: 'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU' | 'MANUAL' | 'WAIT' }
    ) => { eligible: boolean; reason: string };

    // Mesmo ativo + mesma estratégia validada -> elegível
    const okMatch = evaluateGate(validatedVer, 1200, {
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
    });
    expect(okMatch.eligible).toBe(true);

    // Ativo diferente do validado -> bloqueado
    const wrongAsset = evaluateGate(validatedVer, 1200, {
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
    });
    expect(wrongAsset.eligible).toBe(false);

    // Estratégia diferente da validada -> bloqueado
    const wrongStrategy = evaluateGate(validatedVer, 1200, {
      symbol: '1HZ25V',
      strategy: 'MEAN_REV_KELTNER_OU',
    });
    expect(wrongStrategy.eligible).toBe(false);
  });

  it('4. Trades MANUAL não contam para o gate Demo nem para o CUSUM', () => {
    let gov = governanceModule.createInitialAdaptiveGovernanceState(
      DEFAULT_OMNI_V10_RISK_CONFIG,
      1200
    );

    const recordTrade = governanceModule.recordClosedTradeInGovernance as (
      state: typeof gov,
      trade: {
        mode: 'DERIV_LIVE_PAPER' | 'DERIV_API_DEMO' | 'DERIV_API_REAL';
        dataSource: 'DERIV_WS' | 'FALLBACK_SIM';
        netR: number;
        symbol?: string;
        strategy?: 'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU' | 'MANUAL';
      }
    ) => typeof gov;

    // 10 perdas pesadas em trades MANUAL no modo DERIV_API_DEMO
    for (let i = 0; i < 10; i += 1) {
      gov = recordTrade(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: -2.0,
        symbol: '1HZ25V',
        strategy: 'MANUAL',
      });
    }

    expect(gov.demoTradesCompleted).toBe(0);
    expect(gov.versions[0].demoTradesCount).toBe(0);
    expect(gov.versions[0].demoNetRSeries.length).toBe(0);
    expect(gov.cusumScore).toBe(0);
    expect(gov.championStatus).toBe('ACTIVE');
  });

  it('5. Backtest, Shadow e ao vivo usam a mesma regra de direção (sem divergência por hasLiveTicks)', () => {
    const spec = {
      ...getOmniV10AssetSpec('1HZ100V'),
      multipliers: [20, 40, 80],
      defaultMultiplier: 40,
      estimatedCommissionBps: 1.0,
      estimatedSpreadBps: 1.0,
    };

    const raw = Array.from({ length: 90 }, (_, i) => {
      const base = 10000 * Math.pow(0.9965, i) + Math.sin(i * 0.9) * 4;
      const open = base * 1.0012;
      const close = base * 0.9978;
      return {
        timestamp: FIXED_BASE_TS + i * 60_000,
        open,
        high: Math.max(open, close) * 1.0012,
        low: Math.min(open, close) * 0.9988,
        close,
      };
    });
    const enriched = enrichOmniV10Candles(raw);
    const lastClose = enriched[enriched.length - 1].close;
    const cfg = { ...DEFAULT_OMNI_V10_RISK_CONFIG, fixedStakeUsd: 10, paperSlippageBps: 1.0 };
    const kelly = computeBayesianKellySnapshot([], 100, cfg);

    // Backtest/Warmup: sem ticks (ticks = [])
    const telBacktest = computeOmniV10Telemetry(enriched, [], spec, cfg);
    const decBacktest = evaluateOmniV10Signal({
      candles: enriched,
      telemetry: telBacktest,
      spec,
      config: cfg,
      kelly,
      currentBid: lastClose * (1 - 0.00005),
      currentAsk: lastClose * (1 + 0.00005),
    });

    // Ao vivo: com 24 ticks de alta contraditórios (tickImbalance = +1.0, aggressionDelta = +24)
    const conflictingLiveTicks = Array.from({ length: 24 }, (_, idx) => {
      const p = lastClose + idx * 0.2;
      return {
        symbol: spec.symbol,
        timestamp: FIXED_BASE_TS + 90 * 60_000 + idx * 1000,
        bid: p * (1 - 0.00005),
        ask: p * (1 + 0.00005),
        mid: p,
        spreadBps: 1.0,
        aggressor: 'BUY' as const,
        bidAskSource: 'DERIV_QUOTE' as const,
      };
    });
    const telLive = computeOmniV10Telemetry(enriched, conflictingLiveTicks, spec, cfg);
    const decLive = evaluateOmniV10Signal({
      candles: enriched,
      telemetry: telLive,
      spec,
      config: cfg,
      kelly,
      currentBid: lastClose * (1 - 0.00005),
      currentAsk: lastClose * (1 + 0.00005),
    });

    expect(decBacktest.action).toBe('BUY_MULTDOWN');
    expect(decLive.action).toBe(decBacktest.action);

    // Também garante que hasLiveTicks foi completamente removido do motor
    const engineSrc = readFileSync(
      resolve(process.cwd(), 'src/engines/omni-v10-quant-engine.ts'),
      'utf-8'
    );
    expect(engineSrc).not.toContain('hasLiveTicks');
  });

  it('6. Gerador de candles e testes são determinísticos (sem dependência de Date.now)', () => {
    const spec = getOmniV10AssetSpec('1HZ25V');
    const origDateNow = Date.now;
    try {
      Date.now = () => Date.UTC(2026, 3, 10, 12, 0, 0);
      const run1 = generateFallbackSeedCandles(spec, 80);

      Date.now = () => Date.UTC(2026, 3, 10, 12, 5, 0);
      const run2 = generateFallbackSeedCandles(spec, 80);

      expect(run1).toEqual(run2);
    } finally {
      Date.now = origDateNow;
    }

    // Garante que os arquivos de teste do v10 não chamam Date.now()
    const t1 = readFileSync(
      resolve(process.cwd(), 'src/engines/__tests__/omni-v10-quant-engine.test.ts'),
      'utf-8'
    );
    const t2 = readFileSync(
      resolve(process.cwd(), 'src/engines/__tests__/omni-v10-phase1-3-rigor.test.ts'),
      'utf-8'
    );
    const t3 = readFileSync(
      resolve(process.cwd(), 'src/engines/__tests__/omni-v10-phase0-safety.test.ts'),
      'utf-8'
    );
    expect(t1).not.toContain('Date.now');
    expect(t2).not.toContain('Date.now');
    expect(t3).not.toContain('Date.now');
  });
});
