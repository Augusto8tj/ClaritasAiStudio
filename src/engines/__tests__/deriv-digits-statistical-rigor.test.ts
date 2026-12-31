import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  computeNextCasinoOrder,
  createInitialCasinoSessionState,
  type DigitsCasinoConfig,
  type LiveDigitPayoutMap,
} from '../deriv-digits-casino-engine';
import {
  DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT,
  DERIV_DIGIT_CONTRACT_UNIVERSE,
  FAIR_ZERO_EV_DIGIT_PAYOUTS,
  analyzeMultiHorizonDigits,
  applyMultipleTestingCorrections,
  computeLiveContractHouseEdgePct,
  computeMinimumDetectableEv,
  createInitialArenaScoreboard,
  evaluateAdaptiveHistorianPulse,
  evaluateHistorianArenaRound,
  generateBiasedDigitTicks,
  generateSyntheticUniformDigitTicks,
  runHistorianAudit,
  runHistorianControlTest,
  runHistorianPowerTest,
  updateArenaScoreboardWithTick,
  type HistorianArenaScoreboard,
} from '../deriv-digits-historian-engine';

describe('FASE 3 — Rigor estatístico (Laboratório Deriv Digits)', () => {
  it('1) remove o bônus de forma em sombra da escolha do perfil, mantendo o placar em sombra apenas informativo', () => {
    const sampleDigits = generateSyntheticUniformDigitTicks(200, 3001).map((t) => t.lastDigit);
    const multiHorizon = analyzeMultiHorizonDigits(sampleDigits, 8);

    // Simula um placar em sombra com histórico extremo (+50R para um perfil e -50R para outro)
    let scoreboard: HistorianArenaScoreboard = createInitialArenaScoreboard();
    for (let i = 0; i < 20; i += 1) {
      scoreboard = updateArenaScoreboardWithTick(
        scoreboard,
        2, // par
        1700000000 + i,
        DEFAULT_LIVE_DIGIT_PAYOUTS,
        {
          ADAPTIVE_PULSE_DEMO: {
            contractType: 'DIGITEVEN',
            contractLabel: 'Par (DIGITEVEN)',
            reason: 'Teste sombra',
          },
          RULE_REPLAY_DEMO: {
            contractType: 'DIGITODD',
            contractLabel: 'Ímpar (DIGITODD)',
            reason: 'Teste sombra',
          },
        }
      );
    }

    // Placar em sombra avalia a previsão anterior a cada novo tick (20 chamadas = 19 transições avaliadas),
    // mantendo momentumBonusPts SEMPRE em 0 (estritamente informativo)
    expect(scoreboard.byProfile.ADAPTIVE_PULSE_DEMO.totalEvaluated).toBe(19);
    expect(scoreboard.byProfile.ADAPTIVE_PULSE_DEMO.hits).toBe(19);
    expect(scoreboard.byProfile.ADAPTIVE_PULSE_DEMO.shadowNetR).toBeGreaterThan(10);
    expect(scoreboard.byProfile.ADAPTIVE_PULSE_DEMO.momentumBonusPts).toBe(0);
    expect(scoreboard.byProfile.RULE_REPLAY_DEMO.misses).toBe(19);
    expect(scoreboard.byProfile.RULE_REPLAY_DEMO.shadowNetR).toBeLessThan(-10);
    expect(scoreboard.byProfile.RULE_REPLAY_DEMO.momentumBonusPts).toBe(0);

    // Mesmo injetando manualmente um bônus legado extremo no objeto do placar, a Arena ignora completamente
    const tamperedScoreboard: HistorianArenaScoreboard = {
      ...scoreboard,
      byProfile: {
        ...scoreboard.byProfile,
        ADAPTIVE_PULSE_DEMO: {
          ...scoreboard.byProfile.ADAPTIVE_PULSE_DEMO,
          shadowNetR: -80,
          momentumBonusPts: -25,
        },
        RULE_REPLAY_DEMO: {
          ...scoreboard.byProfile.RULE_REPLAY_DEMO,
          shadowNetR: 80,
          momentumBonusPts: 25,
        },
      },
    };

    const roundNeutral = evaluateHistorianArenaRound({
      recentDigits: sampleDigits,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      accountType: 'demo',
      auditReport: null,
      multiHorizon,
      scoreboard: createInitialArenaScoreboard(),
      maxHouseEdgePct: DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT,
    });

    const roundTampered = evaluateHistorianArenaRound({
      recentDigits: sampleDigits,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      accountType: 'demo',
      auditReport: null,
      multiHorizon,
      scoreboard: tamperedScoreboard,
      maxHouseEdgePct: DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT,
    });

    for (let idx = 0; idx < roundTampered.competitors.length; idx += 1) {
      const comp = roundTampered.competitors[idx]!;
      const compNeutral = roundNeutral.competitors[idx]!;
      expect(comp.shadowBonusPts).toBe(0);
      expect(comp.finalScore).toBe(compNeutral.finalScore);
      expect(comp.finalScore).toBe(comp.signal ? comp.baseScore : 0);
    }
    expect(roundTampered.winner?.profileId).toBe(roundNeutral.winner?.profileId);
    expect(roundTampered.liveSignal).toEqual(roundNeutral.liveSignal);
  });

  it('2) impõe filtro rígido e configurável de margem da casa (padrão 4%) igual nos 3 perfis e não opera quando nenhum contrato passa', () => {
    // 2a) Verifica que o padrão é 4.0%
    expect(DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT).toBe(4.0);
    expect(DEFAULT_DIGITS_CASINO_CONFIG.historianMaxHouseEdgePct).toBe(4.0);

    // Gera série com forte alternância para garantir que até o perfil STRICT_SCIENTIFIC tenha modelo aprovado
    const biasedTicks = generateBiasedDigitTicks({
      count: 4000,
      seed: 314159,
      biasType: 'PARITY_ALTERNATION',
      biasStrength: 0.14,
    });
    const auditWithApproval = runHistorianAudit({
      symbol: '1HZ10V',
      ticks: biasedTicks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      minHoldoutTrades: 80,
    });
    expect(auditWithApproval.honestyGatePassed).toBe(true);

    const recentDigits = biasedTicks.slice(-150).map((t) => t.lastDigit);
    const multiHorizon = analyzeMultiHorizonDigits(recentDigits, 8);

    // 2b) Teto configurável restritivo (2.2%): só DIFF (1.90%) passa em DEFAULT_LIVE_DIGIT_PAYOUTS;
    // EVEN_ODD (2.50%), OU_80 (2.40%), OU_70 (2.70%), OU_60 (2.80%) e MATCH (11.00%) são bloqueados nos 3 perfis
    const strictEdgeArena = evaluateHistorianArenaRound({
      recentDigits,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      accountType: 'demo',
      auditReport: auditWithApproval,
      multiHorizon,
      scoreboard: createInitialArenaScoreboard(),
      maxHouseEdgePct: 2.2,
    });
    for (const comp of strictEdgeArena.competitors) {
      if (comp.signal) {
        const edge = computeLiveContractHouseEdgePct(
          comp.signal.contractType,
          comp.signal.barrier,
          DEFAULT_LIVE_DIGIT_PAYOUTS
        );
        expect(edge).toBeLessThanOrEqual(2.2 + 1e-6);
      }
    }
    if (strictEdgeArena.liveSignal) {
      expect(
        computeLiveContractHouseEdgePct(
          strictEdgeArena.liveSignal.contractType,
          strictEdgeArena.liveSignal.barrier,
          DEFAULT_LIVE_DIGIT_PAYOUTS
        )
      ).toBeLessThanOrEqual(2.2 + 1e-6);
    }

    // 2c) Payouts degradados no stake efetivo: TODOS os contratos > 4.0% de margem da casa
    const highEdgePayouts: LiveDigitPayoutMap = {
      ...DEFAULT_LIVE_DIGIT_PAYOUTS,
      payout80: 0.17, // 1 - 0.8 * 1.17 = 6.4%
      payout70: 0.34, // 1 - 0.7 * 1.34 = 6.2%
      payout60: 0.56, // 1 - 0.6 * 1.56 = 6.4%
      payout50: 0.88, // 1 - 0.5 * 1.88 = 6.0%
      payoutEvenOdd: 0.88, // 6.0%
      payoutDiff: 0.05, // 1 - 0.9 * 1.05 = 5.5%
      payoutMatch: 7.5, // 15.0%
    };

    const blockedArenaDemo = evaluateHistorianArenaRound({
      recentDigits,
      payouts: highEdgePayouts,
      accountType: 'demo',
      auditReport: auditWithApproval,
      multiHorizon,
      scoreboard: createInitialArenaScoreboard(),
      maxHouseEdgePct: 4.0,
    });
    expect(blockedArenaDemo.gateOpen).toBe(false);
    expect(blockedArenaDemo.liveSignal).toBeNull();
    expect(blockedArenaDemo.winner).toBeNull();
    expect(blockedArenaDemo.blockedByHouseEdgeFilter).toBe(true);
    for (const comp of blockedArenaDemo.competitors) {
      expect(comp.signal).toBeNull();
      expect(comp.eligibleForExecution).toBe(false);
    }

    const blockedArenaReal = evaluateHistorianArenaRound({
      recentDigits,
      payouts: highEdgePayouts,
      accountType: 'real',
      auditReport: auditWithApproval,
      multiHorizon,
      scoreboard: createInitialArenaScoreboard(),
      maxHouseEdgePct: 4.0,
    });
    expect(blockedArenaReal.gateOpen).toBe(false);
    expect(blockedArenaReal.liveSignal).toBeNull();
    expect(blockedArenaReal.winner).toBeNull();
    expect(blockedArenaReal.blockedByHouseEdgeFilter).toBe(true);

    const blockedPulse = evaluateAdaptiveHistorianPulse({
      recentDigits,
      payouts: highEdgePayouts,
      sensitivity: 'ACTIVE',
      maxHouseEdgePct: 4.0,
    });
    expect(blockedPulse.shouldFire).toBe(false);
    expect(blockedPulse.selected).toBeNull();
    expect(blockedPulse.candidates.every((c) => !c.passesHouseEdgeFilter)).toBe(true);

    // 2d) computeNextCasinoOrder também bloqueia ordem se o contrato exceder historianMaxHouseEdgePct (Real e Demo)
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HISTORIADORA_25',
      baseStakeUsd: 1.0,
      historianMaxHouseEdgePct: 4.0,
    };
    const blockedOrderDemo = computeNextCasinoOrder(
      createInitialCasinoSessionState(),
      cfg,
      highEdgePayouts,
      recentDigits,
      100,
      {
        gateOpen: true,
        gateMessage: '',
        ruleName: 'Par/Ímpar',
        liveSignal: {
          contractType: 'DIGITEVEN',
          contractLabel: 'Par (DIGITEVEN)',
          reason: 'Sinal de teste',
        },
        accountType: 'demo',
      }
    );
    expect(blockedOrderDemo.shouldTrade).toBe(false);
    expect(blockedOrderDemo.historianGateBlocked).toBe(true);
    expect(blockedOrderDemo.reason).toMatch(/margem da casa/i);

    const blockedOrderReal = computeNextCasinoOrder(
      createInitialCasinoSessionState(),
      cfg,
      highEdgePayouts,
      recentDigits,
      100,
      {
        gateOpen: true,
        gateMessage: '',
        ruleName: 'Par/Ímpar',
        liveSignal: {
          contractType: 'DIGITEVEN',
          contractLabel: 'Par (DIGITEVEN)',
          reason: 'Sinal de teste',
        },
        accountType: 'real',
        strictRealAccountLock: true,
      }
    );
    expect(blockedOrderReal.shouldTrade).toBe(false);
    expect(blockedOrderReal.historianGateBlocked).toBe(true);
    expect(blockedOrderReal.reason).toMatch(/margem da casa/i);
  });

  it('3) alinha regra e texto para Holm-Bonferroni (FWER <= 5%) e garante EV = 0 exato em FAIR_ZERO_EV_DIGIT_PAYOUTS', () => {
    // 3a) Caso clássico onde BH < 0.05 mas Holm >= 0.05 (3 p-valores de 0.004 entre 19 testes)
    const rawPs = [0.004, 0.004, 0.004, ...Array(16).fill(0.5)];
    const corr = applyMultipleTestingCorrections(rawPs);
    expect(corr.qValuesBH[0]!).toBeLessThan(0.05); // 0.004 * 19 / 3 = 0.0253 < 0.05
    expect(corr.pValuesHolm[0]!).toBeGreaterThanOrEqual(0.05); // 0.004 * 19 = 0.076 >= 0.05

    // 3b) Todos os 40 contratos Deriv têm margem da casa exatamente 0.00% sob FAIR_ZERO_EV_DIGIT_PAYOUTS
    for (const spec of DERIV_DIGIT_CONTRACT_UNIVERSE) {
      const edge = computeLiveContractHouseEdgePct(
        spec.contractType,
        spec.barrier,
        FAIR_ZERO_EV_DIGIT_PAYOUTS
      );
      expect(Math.abs(edge)).toBeLessThanOrEqual(0.02);
    }

    // 3c) Na auditoria, nenhuma hipótese pode ser APROVADA sem p-Holm < 0.05 e textos citam Holm-Bonferroni
    const uniformTicks = generateSyntheticUniformDigitTicks(3000, 998877);
    const report = runHistorianAudit({
      symbol: '1HZ10V',
      ticks: uniformTicks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      minHoldoutTrades: 50,
    });
    for (const row of report.results) {
      if (row.status === 'APROVADA') {
        expect(row.holdoutPValueHolm).toBeLessThan(0.05);
      }
    }
    expect(report.honestyGateMessage).toMatch(/Holm-Bonferroni/i);
  });

  it('4) calcula e expõe o Menor EV Detectável (MDE) para o tamanho atual do holdout', () => {
    const mde1k = computeMinimumDetectableEv({
      holdoutTrades: 1000,
      payoutRatio: 0.95,
      hypothesesCount: 19,
    });
    const mde3k = computeMinimumDetectableEv({
      holdoutTrades: 3000,
      payoutRatio: 0.95,
      hypothesesCount: 19,
    });
    const mde10k = computeMinimumDetectableEv({
      holdoutTrades: 10000,
      payoutRatio: 0.95,
      hypothesesCount: 19,
    });

    // MDE decresce monotonicamente ~ 1/sqrt(N)
    expect(mde1k.minDetectableEvPct).toBeGreaterThan(mde3k.minDetectableEvPct);
    expect(mde3k.minDetectableEvPct).toBeGreaterThan(mde10k.minDetectableEvPct);
    // Para N=3000, 19 hipóteses (alpha_Holm = 0.05/19 = 0.00263, z_alpha=2.79, z_beta=0.84 -> z_sum=3.63):
    // MDE em Par/Ímpar (~0.95 payout) fica em torno de 6.6%
    expect(mde3k.minDetectableEvPct).toBeGreaterThan(5.0);
    expect(mde3k.minDetectableEvPct).toBeLessThan(8.5);

    // Ordenação por variância do contrato: MATCH > EVEN_ODD > DIFF
    const mdeDiff = computeMinimumDetectableEv({
      holdoutTrades: 3000,
      payoutRatio: 0.09,
      hypothesesCount: 19,
    });
    const mdeMatch = computeMinimumDetectableEv({
      holdoutTrades: 3000,
      payoutRatio: 7.9,
      hypothesesCount: 19,
    });
    expect(mdeMatch.minDetectableEvPct).toBeGreaterThan(mde3k.minDetectableEvPct);
    expect(mde3k.minDetectableEvPct).toBeGreaterThan(mdeDiff.minDetectableEvPct);

    // Presente no relatório completo da auditoria e em cada modelo avaliado
    const ticks = generateSyntheticUniformDigitTicks(4000, 123456);
    const report = runHistorianAudit({
      symbol: '1HZ10V',
      ticks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      minHoldoutTrades: 60,
    });
    expect(report.minimumDetectableEv.holdoutTicks).toBe(report.holdoutTicks);
    expect(report.minimumDetectableEv.hypothesesTested).toBe(report.hypothesesTested);
    expect(report.minimumDetectableEv.byContract.length).toBe(7);
    expect(report.minimumDetectableEv.headlineEvenOddEvPct).toBeGreaterThan(0);

    const evaluatedRows = report.results.filter((r) => r.holdoutTrades > 0);
    expect(evaluatedRows.length).toBeGreaterThan(0);
    for (const row of evaluatedRows) {
      expect(row.holdoutMinDetectableEvUsd).not.toBeNull();
      expect(row.holdoutMinDetectableEvUsd!).toBeGreaterThan(0);
    }
  });

  it(
    '5) executa teste de controle com payouts justos (EV = 0) em 500 lotes e reporta taxa de falsos positivos com IC 95%',
    () => {
      const control = runHistorianControlTest({
        trials: 500,
        sampleSizePerTrial: 2000,
        fairZeroEv: true,
        minHoldoutTrades: 50,
        seedBase: 20260301,
      });

      console.info(
        `[FASE 3 · CONTROLE EV=0] lotes=${control.trials} | ticks/lote=${control.sampleSizePerTrial} | ` +
          `modelos/lote=${control.hypothesesPerTrial} | falsos_positivos=${control.trialsWithAnyApproval}/${control.trials} ` +
          `(${control.falsePositiveRatePct}%) | IC 95% Wilson=[${control.falsePositiveCi95LowPct}%, ${control.falsePositiveCi95HighPct}%]`
      );

      expect(control.trials).toBe(500);
      expect(control.payoutMode).toBe('FAIR_ZERO_EV');
      expect(control.falsePositiveCi95LowPct).toBeLessThanOrEqual(control.falsePositiveRatePct);
      expect(control.falsePositiveCi95HighPct).toBeGreaterThanOrEqual(control.falsePositiveRatePct);
      expect(control.falsePositiveRatePct).toBeLessThanOrEqual(5.0);
      expect(control.passed).toBe(true);
    },
    60_000
  );

  it(
    '6) executa teste de potência injetando vieses conhecidos e mede a taxa de detecção (IC 95%)',
    () => {
      // Viés fraco abaixo do MDE (alternância +2 p.p. em 4000 ticks -> holdout 1200 ticks, MDE ~10%)
      const weakParity = runHistorianPowerTest({
        trials: 40,
        sampleSizePerTrial: 4000,
        biasType: 'PARITY_ALTERNATION',
        biasStrength: 0.02,
        payouts: FAIR_ZERO_EV_DIGIT_PAYOUTS,
        minHoldoutTrades: 60,
        seedBase: 20260401,
      });

      // Viés forte acima do MDE (alternância +12 p.p. -> p_alt = 62%, EV = +24% em EV=0)
      const strongParity = runHistorianPowerTest({
        trials: 40,
        sampleSizePerTrial: 4000,
        biasType: 'PARITY_ALTERNATION',
        biasStrength: 0.12,
        payouts: FAIR_ZERO_EV_DIGIT_PAYOUTS,
        minHoldoutTrades: 60,
        seedBase: 20260451,
      });

      // Viés forte de zona alta (5..9 com 62% em vez de 50%)
      const strongHighZone = runHistorianPowerTest({
        trials: 40,
        sampleSizePerTrial: 4000,
        biasType: 'HIGH_ZONE_BIAS',
        biasStrength: 0.12,
        payouts: FAIR_ZERO_EV_DIGIT_PAYOUTS,
        minHoldoutTrades: 60,
        seedBase: 20260501,
      });

      // Viés forte de anti-repetição (repetição cai de 10% para 4.5% -> Differs acerta 95.5% vs BE 90%)
      const strongRepeatAvoid = runHistorianPowerTest({
        trials: 40,
        sampleSizePerTrial: 4000,
        biasType: 'DIGIT_REPEAT_AVOID',
        biasStrength: 0.055,
        payouts: FAIR_ZERO_EV_DIGIT_PAYOUTS,
        minHoldoutTrades: 60,
        seedBase: 20260551,
      });

      console.info(
        `[FASE 3 · POTÊNCIA]\n` +
          `  - PARITY_ALTERNATION (+2pp, fraco):  ${weakParity.detectedTrials}/${weakParity.trials} (${weakParity.detectionRatePct}%, IC 95% [${weakParity.detectionCi95LowPct}%, ${weakParity.detectionCi95HighPct}%], MDE=${weakParity.theoreticalMdeEvPct}%)\n` +
          `  - PARITY_ALTERNATION (+12pp, forte): ${strongParity.detectedTrials}/${strongParity.trials} (${strongParity.detectionRatePct}%, IC 95% [${strongParity.detectionCi95LowPct}%, ${strongParity.detectionCi95HighPct}%], MDE=${strongParity.theoreticalMdeEvPct}%)\n` +
          `  - HIGH_ZONE_BIAS (+12pp, forte):     ${strongHighZone.detectedTrials}/${strongHighZone.trials} (${strongHighZone.detectionRatePct}%, IC 95% [${strongHighZone.detectionCi95LowPct}%, ${strongHighZone.detectionCi95HighPct}%], MDE=${strongHighZone.theoreticalMdeEvPct}%)\n` +
          `  - DIGIT_REPEAT_AVOID (-5.5pp, forte): ${strongRepeatAvoid.detectedTrials}/${strongRepeatAvoid.trials} (${strongRepeatAvoid.detectionRatePct}%, IC 95% [${strongRepeatAvoid.detectionCi95LowPct}%, ${strongRepeatAvoid.detectionCi95HighPct}%], MDE=${strongRepeatAvoid.theoreticalMdeEvPct}%)`
      );

      // Potência cresce com o tamanho do viés e atinge >= 80% quando o viés supera claramente o MDE
      expect(strongParity.detectionRatePct).toBeGreaterThan(weakParity.detectionRatePct);
      expect(strongParity.detectionRatePct).toBeGreaterThanOrEqual(80);
      expect(strongHighZone.detectionRatePct).toBeGreaterThanOrEqual(80);
      expect(strongRepeatAvoid.detectionRatePct).toBeGreaterThanOrEqual(80);
    },
    60_000
  );
});
