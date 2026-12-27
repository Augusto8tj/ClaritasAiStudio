// /src/engines/__tests__/omni-v10-governance-oos-v2.test.ts
// Testes TDD para:
// 1. Trades Demo guardados por trio (versão, ativo, estratégia); 1200 trades em R_10 + validação em 1HZ50V deve BLOQUEAR.
// 2. Validação profunda avalia cada estratégia separadamente pelos próprios trades, sem usar o regime da última vela.
// 3. Criar versão só ao confirmar campo (blur ou Enter), reutilizar versão com parâmetros idênticos e nunca descartar versões validadas.
// 4. Relatório post-mortem JSON completo para auditoria, pesquisa e calibração futura.

import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as governanceModule from '../omni-v10-governance';
import * as quantModule from '../omni-v10-quant-engine';
import type { OmniV10ClosedTrade, OmniV10RiskConfig } from '@/types/omni-desk-v10';

const FIXED_TS = Date.UTC(2026, 0, 1, 0, 0, 0);

function makeSyntheticTrade(params: {
  id: string;
  symbol: string;
  strategy: 'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU';
  rMultiple: number;
  idx: number;
}): OmniV10ClosedTrade {
  const pnlUsd = Number((params.rMultiple * 2.0).toFixed(2));
  return {
    id: params.id,
    contractId: null,
    symbol: params.symbol,
    side: 'MULTUP',
    mode: 'DERIV_LIVE_PAPER',
    dataSource: 'DERIV_WS',
    stakeUsd: 5,
    multiplier: 40,
    entryPrice: 1000,
    exitPrice: params.rMultiple >= 0 ? 1005 : 995,
    openedAt: FIXED_TS + params.idx * 60_000,
    closedAt: FIXED_TS + (params.idx + 1) * 60_000,
    pnlUsd,
    plannedRiskUsd: 2.0,
    commissionUsd: 0.04,
    slippageBps: 1.5,
    rMultiple: params.rMultiple,
    grossRMultiple: params.rMultiple + 0.02,
    costR: 0.02,
    maxFavorableR: Math.max(0, params.rMultiple),
    maxAdverseR: Math.min(0, params.rMultiple),
    closeReason: pnlUsd > 0 ? 'TAKE_PROFIT' : 'STOP_LOSS',
    regimeAtEntry:
      params.strategy === 'TREND_KALMAN_BREAKOUT' ? 'TREND_PERSISTENT' : 'MEAN_REVERSION',
    strategyAtEntry: params.strategy,
  };
}

describe('Governança por Trio, Validação por Estratégia, Versionamento Seguro & Post-Mortem', () => {
  it('1. Trades Demo são segregados por (versão, ativo, estratégia): 1200 trades em R_10 + validação em 1HZ50V DEVE BLOQUEAR', () => {
    let gov = governanceModule.createInitialAdaptiveGovernanceState(
      quantModule.DEFAULT_OMNI_V10_RISK_CONFIG,
      1200
    );

    // Acumula 1200 trades Demo positivos em R_10 + TREND_KALMAN_BREAKOUT
    for (let i = 0; i < 1200; i += 1) {
      gov = governanceModule.recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: i % 3 === 0 ? -0.7 : 0.9,
        symbol: 'R_10',
        strategy: 'TREND_KALMAN_BREAKOUT',
      });
    }

    // Agora valida OOS+Holdout em OUTRO ativo (1HZ50V) com TREND_KALMAN_BREAKOUT
    gov = governanceModule.recordOosValidationOnChampion(gov, {
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      passedDeepValidation: true,
      oosTrades: 260,
      oosLowerCiR: 0.14,
      holdoutLowerCiR: 0.09,
    });

    const champ = gov.versions.find((v) => v.versionId === gov.championVersionId)!;

    // Gate para 1HZ50V DEVE BLOQUEAR porque os 1200 trades Demo foram em R_10!
    const gate1hz50 = governanceModule.evaluateRealModeGate(champ, 1200, {
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
    });
    expect(gate1hz50.eligible).toBe(false);

    const execCheck1hz50 = governanceModule.validateOrderExecutionGate({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      governance: gov,
      realModeConfirmed: true,
    });
    expect(execCheck1hz50.allowed).toBe(false);

    // Também testa estratégia diferente no MESMO ativo (1200 trades MEAN_REV em 1HZ50V não liberam TREND em 1HZ50V)
    for (let i = 0; i < 1200; i += 1) {
      gov = governanceModule.recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: i % 3 === 0 ? -0.7 : 0.9,
        symbol: '1HZ50V',
        strategy: 'MEAN_REV_KELTNER_OU',
      });
    }
    const champAfterMeanRev = gov.versions.find((v) => v.versionId === gov.championVersionId)!;
    const gateWrongStrategy = governanceModule.evaluateRealModeGate(champAfterMeanRev, 1200, {
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
    });
    expect(gateWrongStrategy.eligible).toBe(false);

    // Agora completa 1200 trades Demo no EXATO trio validado (versão atual, 1HZ50V, TREND_KALMAN_BREAKOUT) -> LIBERA
    for (let i = 0; i < 1200; i += 1) {
      gov = governanceModule.recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: i % 3 === 0 ? -0.7 : 0.9,
        symbol: '1HZ50V',
        strategy: 'TREND_KALMAN_BREAKOUT',
      });
    }
    const champMatchingTrio = gov.versions.find((v) => v.versionId === gov.championVersionId)!;
    const gateMatch = governanceModule.evaluateRealModeGate(champMatchingTrio, 1200, {
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
    });
    expect(gateMatch.eligible).toBe(true);
  });

  it('2. Validação profunda avalia cada estratégia separadamente pelos próprios trades, sem usar o regime da última vela', () => {
    const evaluatePerStrategyOosValidation = (quantModule as Record<string, unknown>)
      .evaluatePerStrategyOosValidation as
      | ((params: {
          oosTradesByStrategy: {
            TREND_KALMAN_BREAKOUT: OmniV10ClosedTrade[];
            MEAN_REV_KELTNER_OU: OmniV10ClosedTrade[];
          };
          holdoutTradesByStrategy: {
            TREND_KALMAN_BREAKOUT: OmniV10ClosedTrade[];
            MEAN_REV_KELTNER_OU: OmniV10ClosedTrade[];
          };
          symbol: string;
          numTestedTrials: number;
          candidateProfileCount: number;
        }) => {
          strategyReports: Record<
            'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU',
            {
              oosTrades: number;
              holdoutTrades: number;
              passedDeepValidation: boolean;
              bootstrapLowerCiR: number;
              holdoutLowerCiR: number;
              deflatedSharpeProb: number;
            }
          >;
          approvedStrategies: Array<'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU'>;
          recommendedStrategy: 'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU' | 'WAIT';
          passedDeepValidation: boolean;
        })
      | undefined;

    expect(typeof evaluatePerStrategyOosValidation).toBe('function');

    // Caso A: TREND passa folgado nos próprios trades (>=220 OOS, >=50 Holdout, edge forte);
    // MEAN_REV tem trades negativos. Mesmo que a última vela fosse MEAN_REVERSION ou WAIT, deve aprovar TREND!
    const trendOos = Array.from({ length: 220 }, (_, i) =>
      makeSyntheticTrade({
        id: `tr-oos-${i}`,
        symbol: '1HZ50V',
        strategy: 'TREND_KALMAN_BREAKOUT',
        rMultiple: i % 4 === 0 ? -0.6 : 1.15,
        idx: i,
      })
    );
    const trendHoldout = Array.from({ length: 50 }, (_, i) =>
      makeSyntheticTrade({
        id: `tr-ho-${i}`,
        symbol: '1HZ50V',
        strategy: 'TREND_KALMAN_BREAKOUT',
        rMultiple: i % 4 === 0 ? -0.6 : 1.1,
        idx: 300 + i,
      })
    );
    const meanOosBad = Array.from({ length: 220 }, (_, i) =>
      makeSyntheticTrade({
        id: `mr-oos-${i}`,
        symbol: '1HZ50V',
        strategy: 'MEAN_REV_KELTNER_OU',
        rMultiple: i % 4 === 0 ? 0.5 : -0.8,
        idx: i,
      })
    );
    const meanHoldoutBad = Array.from({ length: 50 }, (_, i) =>
      makeSyntheticTrade({
        id: `mr-ho-${i}`,
        symbol: '1HZ50V',
        strategy: 'MEAN_REV_KELTNER_OU',
        rMultiple: -0.5,
        idx: 300 + i,
      })
    );

    const evalA = evaluatePerStrategyOosValidation!({
      oosTradesByStrategy: {
        TREND_KALMAN_BREAKOUT: trendOos,
        MEAN_REV_KELTNER_OU: meanOosBad,
      },
      holdoutTradesByStrategy: {
        TREND_KALMAN_BREAKOUT: trendHoldout,
        MEAN_REV_KELTNER_OU: meanHoldoutBad,
      },
      symbol: '1HZ50V',
      numTestedTrials: 16,
      candidateProfileCount: 3,
    });

    expect(evalA.passedDeepValidation).toBe(true);
    expect(evalA.approvedStrategies).toEqual(['TREND_KALMAN_BREAKOUT']);
    expect(evalA.recommendedStrategy).toBe('TREND_KALMAN_BREAKOUT');
    expect(evalA.strategyReports.TREND_KALMAN_BREAKOUT.passedDeepValidation).toBe(true);
    expect(evalA.strategyReports.MEAN_REV_KELTNER_OU.passedDeepValidation).toBe(false);

    // Caso B: Cada estratégia tem apenas 120 trades OOS (240 somados, mas < 200 individualmente) -> NÃO pode aprovar!
    const evalB = evaluatePerStrategyOosValidation!({
      oosTradesByStrategy: {
        TREND_KALMAN_BREAKOUT: trendOos.slice(0, 120),
        MEAN_REV_KELTNER_OU: trendOos.slice(0, 120).map((t, i) => ({
          ...t,
          id: `mr-half-${i}`,
          strategyAtEntry: 'MEAN_REV_KELTNER_OU' as const,
        })),
      },
      holdoutTradesByStrategy: {
        TREND_KALMAN_BREAKOUT: trendHoldout,
        MEAN_REV_KELTNER_OU: trendHoldout.map((t, i) => ({
          ...t,
          id: `mr-ho-half-${i}`,
          strategyAtEntry: 'MEAN_REV_KELTNER_OU' as const,
        })),
      },
      symbol: '1HZ50V',
      numTestedTrials: 16,
      candidateProfileCount: 3,
    });

    expect(evalB.passedDeepValidation).toBe(false);
    expect(evalB.approvedStrategies).toEqual([]);
    expect(evalB.recommendedStrategy).toBe('WAIT');

    // Caso C: runWalkForwardOosValidation NÃO pode copiar latestTelemetry.recommendedStrategy
    const spec = quantModule.resolveOmniV10AssetSpec('1HZ100V');
    const raw = Array.from({ length: 120 }, (_, i) => {
      const base = 10000 * Math.pow(1.004, i);
      return {
        timestamp: FIXED_TS + i * 60_000,
        open: base * 0.999,
        high: base * 1.003,
        low: base * 0.998,
        close: base * 1.0025,
      };
    });
    const scanReport = quantModule.runWalkForwardOosValidation({
      rawCandles: raw,
      spec,
      config: { ...quantModule.DEFAULT_OMNI_V10_RISK_CONFIG, fixedStakeUsd: 10 },
      dataSource: 'DERIV_WS',
    });
    // Como há apenas 120 velas (< 200 trades OOS), nenhuma estratégia passou -> recommendedStrategy deve ser 'WAIT',
    // mesmo que a última vela seja TREND_PERSISTENT!
    expect(scanReport.passedDeepValidation).toBe(false);
    expect(scanReport.recommendedStrategy).toBe('WAIT');
    expect(scanReport.strategyReports).toBeDefined();

    // Confirma que runWalkForwardOosValidation não usa latestTelemetry.recommendedStrategy no retorno
    const engineSrc = readFileSync(
      resolve(process.cwd(), 'src/engines/omni-v10-quant-engine.ts'),
      'utf-8'
    );
    expect(engineSrc).not.toContain('latestTelemetry.recommendedStrategy');
  });

  it('3. Reutiliza versão com parâmetros idênticos, nunca descarta versões validadas e UI confirma campos só em blur/Enter', () => {
    const baseCfg: OmniV10RiskConfig = { ...quantModule.DEFAULT_OMNI_V10_RISK_CONFIG };
    let gov = governanceModule.createInitialAdaptiveGovernanceState(baseCfg, 1200);
    const v1Id = gov.championVersionId;

    // Valida v1 em OOS + Holdout (1HZ25V + TREND) e registra 1200 trades Demo
    gov = governanceModule.recordOosValidationOnChampion(gov, {
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      passedDeepValidation: true,
      oosTrades: 240,
      oosLowerCiR: 0.12,
      holdoutLowerCiR: 0.08,
    });
    for (let i = 0; i < 1200; i += 1) {
      gov = governanceModule.recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: i % 3 === 0 ? -0.7 : 0.85,
        symbol: '1HZ25V',
        strategy: 'TREND_KALMAN_BREAKOUT',
      });
    }

    // 3B: Edita atrStopMult -> cria nova versão v2; volta para valor original -> REUTILIZA v1 sem duplicar!
    const edit1 = governanceModule.applyGovernedConfigChange({
      prevConfig: baseCfg,
      nextConfig: { ...baseCfg, atrStopMult: baseCfg.atrStopMult + 0.25 },
      governance: gov,
      armed: true,
      realModeConfirmed: true,
    });
    expect(edit1.versionCreated).toBe(true);
    expect(edit1.armed).toBe(false);
    expect(edit1.governance.versions.length).toBe(2);

    const editBack = governanceModule.applyGovernedConfigChange({
      prevConfig: edit1.config,
      nextConfig: { ...baseCfg },
      governance: edit1.governance,
      armed: true,
      realModeConfirmed: true,
    });
    expect(editBack.versionCreated).toBe(false);
    expect(editBack.governance.championVersionId).toBe(v1Id);
    expect(editBack.governance.versions.length).toBe(2);
    expect(editBack.armed).toBe(false);
    expect(editBack.realModeConfirmed).toBe(false);

    // Preserva validação OOS e 1200 trades Demo da versão v1 reutilizada
    const reusedV1 = editBack.governance.versions.find((v) => v.versionId === v1Id)!;
    expect(reusedV1.oosValidated).toBe(true);
    expect(
      governanceModule.evaluateRealModeGate(reusedV1, 1200, {
        symbol: '1HZ25V',
        strategy: 'TREND_KALMAN_BREAKOUT',
      }).eligible
    ).toBe(true);

    // 3C: Cria 35 versões não validadas distintas — a versão validada v1 NUNCA pode ser descartada!
    let rollingGov = editBack.governance;
    let rollingCfg = editBack.config;
    for (let k = 1; k <= 35; k += 1) {
      const nextCfg = { ...baseCfg, atrStopMult: Number((1.0 + k * 0.05).toFixed(2)) };
      const step = governanceModule.applyGovernedConfigChange({
        prevConfig: rollingCfg,
        nextConfig: nextCfg,
        governance: rollingGov,
        armed: false,
        realModeConfirmed: false,
        reasonLabel: `Teste #${k}`,
      });
      rollingGov = step.governance;
      rollingCfg = step.config;
    }
    const stillHasV1 = rollingGov.versions.find((v) => v.versionId === v1Id);
    expect(stillHasV1).toBeDefined();
    expect(stillHasV1?.oosValidated).toBe(true);

    // 3A: Verifica que a UI usa GovernedNumberInput (commit apenas em blur ou Enter) nos inputs numéricos da aba Governança
    const uiSrc = readFileSync(
      resolve(process.cwd(), 'src/components/labs/ApexOmniDeskV10.tsx'),
      'utf-8'
    );
    expect(uiSrc).toContain('GovernedNumberInput');
    const inputCompSrc = readFileSync(
      resolve(process.cwd(), 'src/components/labs/GovernedNumberInput.tsx'),
      'utf-8'
    );
    expect(inputCompSrc).toContain('onBlur');
    expect(inputCompSrc).toContain("'Enter'");
  });

  it('4. Relatório Post-Mortem JSON inclui todos os dados necessários para estudos, auditoria e calibração futura', async () => {
    const postMortemMod = await import('../omni-v10-postmortem');
    expect(typeof postMortemMod.buildOmniV10PostMortemReport).toBe('function');

    const spec = quantModule.resolveOmniV10AssetSpec('1HZ50V');
    const cfg = { ...quantModule.DEFAULT_OMNI_V10_RISK_CONFIG };
    const gov = governanceModule.createInitialAdaptiveGovernanceState(cfg, 1200);
    const candles = quantModule.enrichOmniV10Candles(
      quantModule.generateFallbackSeedCandles(spec, 80)
    );
    const telemetry = quantModule.computeOmniV10Telemetry(candles, [], spec, cfg);
    const kelly = quantModule.computeBayesianKellySnapshot([], 100, cfg);
    const sampleTrades = [
      makeSyntheticTrade({
        id: 't1',
        symbol: '1HZ50V',
        strategy: 'TREND_KALMAN_BREAKOUT',
        rMultiple: 1.2,
        idx: 1,
      }),
      makeSyntheticTrade({
        id: 't2',
        symbol: '1HZ50V',
        strategy: 'MEAN_REV_KELTNER_OU',
        rMultiple: -1.0,
        idx: 2,
      }),
    ];

    const report = postMortemMod.buildOmniV10PostMortemReport({
      exportedAtIso: '2026-01-01T12:00:00.000Z',
      executionMode: 'DERIV_API_DEMO',
      dataSource: 'DERIV_WS',
      symbol: '1HZ50V',
      assetSpec: spec,
      account: {
        mode: 'DERIV_API_DEMO',
        connectionState: 'AUTHORIZED_DEMO',
        loginId: 'VRTC99999',
        currency: 'USD',
        balanceUsd: 100,
        equityUsd: 100,
        floatingPnlUsd: 0,
        realizedDailyPnlUsd: 0.4,
        sessionPeakPnlUsd: 2.4,
        hwmFloorUsd: null,
        pingMs: 42,
        lastError: null,
      },
      riskConfig: cfg,
      riskLocks: {
        armed: false,
        realModeConfirmed: false,
        hardLockReason: null,
        consecutiveLosses: 1,
        cooldownUntil: null,
        activeUtcDay: '2026-01-01',
        accountKey: 'DERIV_API_DEMO:VRTC99999',
        liveCostToStopRatio: 0.04,
        fixedStakeRealRiskUsd: 1.2,
        currentRecommendedMultiplier: 80,
      },
      telemetry,
      kellySnapshot: kelly,
      sessionMetrics: {
        total: 2,
        wins: 1,
        winRate: 50,
        profitFactor: 1.2,
        profitFactorLabel: '1.20',
        expectancyR: 0.1,
        totalPnl: 0.4,
      },
      governanceState: gov,
      realModeGate: {
        eligible: false,
        reason: 'Pendente',
        demoTradesCompleted: 0,
        demoTradesRequired: 1200,
        oosValidated: false,
        oosSymbol: null,
        oosStrategy: null,
        demoLowerCiR: 0,
      },
      deepValidationResult: null,
      hunterResults: [],
      openPositions: [],
      unclosedBrokerAlerts: [],
      closedTrades: sampleTrades,
      equityCurve: [{ step: 0, timestamp: FIXED_TS, equityUsd: 100, hwmFloorUsd: null }],
      shadowVariants: quantModule.createInitialV10ShadowVariants('1HZ50V'),
      recentCandles: candles,
      logs: [],
      signalLedger: [
        {
          id: 'sig-1',
          timestamp: FIXED_TS,
          symbol: '1HZ50V',
          mode: 'DERIV_API_DEMO',
          dataSource: 'DERIV_WS',
          paramVersionId: gov.championVersionId,
          action: 'HOLD',
          blockedBy: 'cost_R > 10%',
          strategy: 'TREND_KALMAN_BREAKOUT',
          regime: 'TREND_PERSISTENT',
          hurstExponent: 0.6,
          returnEntropy: 0.88,
          kaufmanEr: 0.55,
          kalmanSlopeNormalized: 0.2,
          costToStopRatio: 0.14,
          plannedRiskUsd: 1.5,
        },
      ],
    });

    expect(report.schemaVersion).toBe('omni-v10-postmortem-2.0');
    expect(report.assetSpec.symbol).toBe('1HZ50V');
    expect(report.riskLocks.accountKey).toBe('DERIV_API_DEMO:VRTC99999');
    expect(report.blockedSignalsSummary.totalSignals).toBe(1);
    expect(report.blockedSignalsSummary.byReason['cost_R > 10%']).toBe(1);
    expect(report.performanceBreakdown.byStrategy.TREND_KALMAN_BREAKOUT.trades).toBe(1);
    expect(report.performanceBreakdown.byStrategy.MEAN_REV_KELTNER_OU.trades).toBe(1);
    expect(report.performanceBreakdown.costDrag.totalCommissionUsd).toBeCloseTo(0.08, 4);
    expect(report.recentCandles.length).toBe(80);
    expect(Array.isArray(report.openPositions)).toBe(true);
    expect(Array.isArray(report.unclosedBrokerAlerts)).toBe(true);
    expect(Array.isArray(report.signalLedger)).toBe(true);
  });
});
