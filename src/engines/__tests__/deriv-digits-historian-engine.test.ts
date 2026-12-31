import { describe, expect, it } from 'vitest';
import {
  CASINO_STRATEGY_PROFILES,
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  computeNextCasinoOrder,
  createInitialCasinoSessionState,
} from '../deriv-digits-casino-engine';
import {
  ALL_HISTORIAN_CONTRACT_BUCKETS,
  DERIV_DIGIT_CONTRACT_UNIVERSE,
  HISTORIAN_HYPOTHESIS_CATALOG,
  MARKOV_MODEL_RULE_ID,
  analyzeMultiHorizonDigits,
  computeContractEconomics,
  createInitialArenaScoreboard,
  evaluateAdaptiveHistorianPulse,
  evaluateHistorianArenaRound,
  evaluateLearnedMarkovPolicySignal,
  exportHistorianReportToCsv,
  generateSyntheticUniformDigitTicks,
  runHistorianAudit,
  runHistorianControlTest,
  updateArenaScoreboardWithTick,
  type HistorianTickSample,
} from '../deriv-digits-historian-engine';

describe('deriv-digits-historian-engine v2 — Auditoria Forense, Markov 10×10 & Pulso Adaptativo', () => {
  it('cobre todas as 6 famílias de contratos Deriv com 18 arquétipos ortogonais + modelo Markov 10×10', () => {
    const families = new Set(HISTORIAN_HYPOTHESIS_CATALOG.map((h) => h.contractFamily));
    expect(families.has('DIGITEVEN')).toBe(true);
    expect(families.has('DIGITODD')).toBe(true);
    expect(families.has('DIGITOVER')).toBe(true);
    expect(families.has('DIGITUNDER')).toBe(true);
    expect(families.has('DIGITMATCH')).toBe(true);
    expect(families.has('DIGITDIFF')).toBe(true);
    expect(HISTORIAN_HYPOTHESIS_CATALOG.length).toBe(18);
    expect(ALL_HISTORIAN_CONTRACT_BUCKETS).toHaveLength(7);
    expect(DERIV_DIGIT_CONTRACT_UNIVERSE).toHaveLength(40);
    expect(CASINO_STRATEGY_PROFILES.some((p) => p.id === 'HISTORIADORA_25')).toBe(true);
  });

  it('APROVA vantagem plantada forte no holdout cego de 30% (incluindo Modelo Markov 10×10 treinado sem vazamento)', () => {
    // Sequência determinística de 10.000 ticks com 64% de alternância Par↔Ímpar
    let seed = 1337;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const ticks: HistorianTickSample[] = [];
    let prevParity = 0;
    for (let i = 0; i < 10000; i += 1) {
      const shouldAlternate = rng() < 0.64;
      const parity = shouldAlternate ? 1 - prevParity : prevParity;
      const bucket = Math.floor(rng() * 5);
      const digit = parity === 0 ? bucket * 2 : bucket * 2 + 1;
      prevParity = parity;
      ticks.push({ epoch: 1700000000 + i, price: 1000 + digit / 100, lastDigit: digit });
    }

    const report = runHistorianAudit({
      symbol: 'PLANTED_ALT_10K',
      ticks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      minHoldoutTrades: 100,
    });

    expect(report.totalTicks).toBe(10000);
    expect(report.trainTicks).toBe(7000);
    expect(report.holdoutTicks).toBe(3000);
    expect(report.hypothesesTested).toBe(HISTORIAN_HYPOTHESIS_CATALOG.length + 1);
    expect(report.honestyGatePassed).toBe(true);
    expect(report.approvedResults.some((r) => r.id === 'PARITY_REV_S1')).toBe(true);
    expect(report.approvedResults.some((r) => r.id === MARKOV_MODEL_RULE_ID)).toBe(true);

    const revS1 = report.results.find((r) => r.id === 'PARITY_REV_S1')!;
    expect(revS1.status).toBe('APROVADA');
    expect(revS1.holdoutWinRatePct).toBeGreaterThan(58);
    expect(revS1.holdoutNetEvPerUsd).toBeGreaterThan(0.1);
    expect(revS1.holdoutEvCi95LowUsd).toBeGreaterThan(0);
    expect(revS1.holdoutQValueBH).toBeLessThan(0.05);
    expect(revS1.holdoutEquityCurve.length).toBeGreaterThan(2);

    // Política aprendida nos 70% de treino deve produzir sinal válido em tempo real
    expect(report.learnedMarkovPolicy).toHaveLength(10);
    const liveMarkovSignal = evaluateLearnedMarkovPolicySignal([4], report.learnedMarkovPolicy);
    expect(liveMarkovSignal).not.toBeNull();
    expect(liveMarkovSignal!.contractType).toBe('DIGITODD');

    // Bateria forense detecta anomalia (runs + Markov)
    expect(report.diagnostics.runsPValue).toBeLessThan(0.005);
    expect(report.diagnostics.markovPValue).toBeLessThan(0.005);
    expect(report.diagnostics.verdict).toBe('ANOMALIA_ESTATISTICA');
    expect(report.diagnostics.randomnessIndexPct).toBeLessThan(70);

    const csv = exportHistorianReportToCsv(report);
    expect(csv.split('\n').length).toBe(report.results.length + 1);
    expect(csv).toContain('PARITY_REV_S1');
    expect(csv).toContain(MARKOV_MODEL_RULE_ID);
  });

  it('Teste de Controle: passeio aleatório uniforme aprova no máximo 5% dos lotes', () => {
    const control = runHistorianControlTest({
      trials: 20,
      sampleSizePerTrial: 3000,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      seedBase: 20261230,
    });

    expect(control.trials).toBe(20);
    expect(control.hypothesesPerTrial).toBe(HISTORIAN_HYPOTHESIS_CATALOG.length + 1);
    expect(control.falsePositiveRatePct).toBeLessThanOrEqual(5.0);
    expect(control.passed).toBe(true);
  });

  it('mantém Trava de Honestidade fechada em série uniforme de 10.000 ticks', () => {
    const randomTicks = generateSyntheticUniformDigitTicks(10000, 998877);
    const report = runHistorianAudit({
      symbol: '1HZ10V_RANDOM',
      ticks: randomTicks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      minHoldoutTrades: 100,
    });

    expect(report.honestyGatePassed).toBe(false);
    expect(report.approvedResults).toHaveLength(0);
    expect(report.diagnostics.verdict).toBe('INDISTINGUIVEL_ALEATORIO');
    expect(report.diagnostics.randomnessIndexPct).toBeGreaterThan(75);
  });

  it('calcula o ranking econômico real dos 7 contratos core da Deriv ordenado por menor custo da casa', () => {
    const econ = computeContractEconomics(DEFAULT_LIVE_DIGIT_PAYOUTS);
    expect(econ).toHaveLength(7);
    for (let i = 1; i < econ.length; i += 1) {
      expect(econ[i]!.liveHouseEdgePct).toBeGreaterThanOrEqual(econ[i - 1]!.liveHouseEdgePct);
    }
    for (const row of econ) {
      expect(row.expectedCostPer100Usd).toBeGreaterThan(0);
      expect(row.breakEvenWinRatePct).toBeGreaterThan(row.winProbPct);
    }
  });

  it('monitora multi-horizonte (10/25/50/100 ticks), timeline de blocos de 25, gaps 0–9 e Markov ao vivo', () => {
    // 100 dígitos: últimos 25 fortemente alternados (2 e 7)
    const older75 = Array.from({ length: 75 }, (_, i) => i % 10);
    const last25 = Array.from({ length: 25 }, (_, i) => (i % 2 === 0 ? 2 : 7));
    const all100 = [...older75, ...last25];

    const monitor = analyzeMultiHorizonDigits(all100, 6);
    expect(monitor.totalLiveTicks).toBe(100);
    expect(monitor.hasFullBlock25).toBe(true);
    expect(monitor.latestDigit).toBe(2);
    expect(monitor.blockTimeline).toHaveLength(4);
    expect(monitor.horizons.map((h) => h.windowSize)).toEqual([10, 25, 50, 100]);
    expect(monitor.digitGaps).toHaveLength(10);
    expect(monitor.liveMarkov.sampleTransitions).toBe(99);
    expect(monitor.currentBlock).not.toBeNull();
    expect(monitor.currentBlock!.size).toBe(25);
    expect(monitor.currentBlock!.alternationCount).toBe(24);
    expect(monitor.currentBlock!.alternationPct).toBe(100);
    expect(monitor.currentBlock!.dominantRegime).toBe('ALTERNANCIA');
    expect(monitor.currentBlock!.klDivergenceBits).toBeGreaterThan(1.5);
  });

  it('Pulso Adaptativo funciona a partir de 3 ticks, respeita sensibilidade e filtro de contratos', () => {
    // Menos de 3 ticks -> aguarda
    const tooFew = evaluateAdaptiveHistorianPulse({
      recentDigits: [2, 7],
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      sensitivity: 'ACTIVE',
    });
    expect(tooFew.shouldFire).toBe(false);
    expect(tooFew.candidates).toHaveLength(0);

    // 5 ticks com modo ACTIVE -> dispara imediatamente com todos os 7 buckets ranqueados
    const activePulse = evaluateAdaptiveHistorianPulse({
      recentDigits: [2, 4, 6, 8, 0],
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      sensitivity: 'ACTIVE',
    });
    expect(activePulse.shouldFire).toBe(true);
    expect(activePulse.selected).not.toBeNull();
    expect(activePulse.candidates).toHaveLength(7);
    for (let i = 1; i < activePulse.candidates.length; i += 1) {
      expect(activePulse.candidates[i - 1]!.totalScore).toBeGreaterThanOrEqual(
        activePulse.candidates[i]!.totalScore
      );
    }

    // Filtro restrito apenas a DIFF e MATCH -> retorna apenas esses 2 buckets
    const filtered = evaluateAdaptiveHistorianPulse({
      recentDigits: [9, 9, 9, 9, 9],
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      sensitivity: 'BALANCED',
      enabledBuckets: ['DIFF', 'MATCH'],
    });
    expect(filtered.candidates.map((c) => c.bucket).sort()).toEqual(['DIFF', 'MATCH']);
    expect(filtered.selected?.signal.contractType).toBe('DIGITDIFF');
    expect(filtered.selected?.signal.barrier).toBe(9);
  });

  it('respeita Trava de Honestidade e executa contratos dinâmicos + recuperação na estratégia HISTORIADORA_25', () => {
    const cfg = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HISTORIADORA_25' as const,
      historianRuleId: MARKOV_MODEL_RULE_ID,
    };
    const state0 = createInitialCasinoSessionState();

    // 1) Gate fechado -> bloqueia entrada G0
    const blocked = computeNextCasinoOrder(state0, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3], 100, {
      gateOpen: false,
      gateMessage: 'Trava de Honestidade ativa',
      ruleName: 'Modelo Markov 10×10',
      liveSignal: {
        contractType: 'DIGITDIFF',
        barrier: 7,
        contractLabel: 'Diferente de 7',
        reason: 'Dígito 7 saturado',
      },
    });
    expect(blocked.shouldTrade).toBe(false);
    expect(blocked.historianGateBlocked).toBe(true);

    // 2) Gate aberto mas sem gatilho -> aguarda
    const waiting = computeNextCasinoOrder(state0, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3], 100, {
      gateOpen: true,
      gateMessage: '',
      ruleName: 'Pulso Adaptativo',
      liveSignal: null,
    });
    expect(waiting.shouldTrade).toBe(false);
    expect(waiting.historianGateBlocked).toBeUndefined();

    // 3) Gate aberto + sinal DIGITDIFF 7 -> dispara exatamente DIGITDIFF com barreira 7
    const fired = computeNextCasinoOrder(state0, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [7, 7, 7, 7, 7], 100, {
      gateOpen: true,
      gateMessage: '',
      ruleName: 'Pulso Adaptativo',
      liveSignal: {
        contractType: 'DIGITDIFF',
        barrier: 7,
        contractLabel: 'Diferente de 7',
        reason: 'Dupla repetição 7-7 → Diferente de 7',
      },
    });
    expect(fired.shouldTrade).toBe(true);
    expect(fired.contractType).toBe('DIGITDIFF');
    expect(fired.barrier).toBe(7);

    // 4) Em recuperação (G1 com déficit) quando recuperação Demo estiver ligada, recupera com contrato 50% (Par/Ímpar) sem travar o ciclo
    const recoveryState = {
      ...state0,
      cycleStep: 1,
      cycleDebtUsd: 0.35,
      cycleTargetProfitUsd: 0.33,
    };
    const recPlan = computeNextCasinoOrder(
      recoveryState,
      { ...cfg, historianDemoRecoveryEnabled: true },
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [7, 7, 7],
      100,
      {
        gateOpen: false,
        gateMessage: 'Trava ativa',
        ruleName: 'Modelo Markov 10×10',
        liveSignal: null,
      }
    );
    expect(recPlan.shouldTrade).toBe(true);
    expect(recPlan.stepIndex).toBe(1);
    expect(['DIGITEVEN', 'DIGITODD']).toContain(recPlan.contractType);
    expect(recPlan.stakeUsd).toBeGreaterThan(0.35);
  });

  it('Arena Autônoma coloca os 3 perfis em concorrência sobre 40 contratos Deriv, pontua em sombra e protege Conta Real', () => {
    const recent = [2, 4, 6, 8, 0, 2, 4, 6, 8, 0, 2, 4, 6, 8, 0];

    // 1) Em Demo sem auditoria concluída ainda -> os 3 perfis competem e elegem imediatamente um Campeão da Rodada
    const sb0 = createInitialArenaScoreboard();
    const demoRound = evaluateHistorianArenaRound({
      recentDigits: recent,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      accountType: 'demo',
      auditReport: null,
      scoreboard: sb0,
    });
    expect(demoRound.totalDerivContractsScanned).toBe(40);
    expect(demoRound.competitors).toHaveLength(3);
    expect(demoRound.gateOpen).toBe(true);
    expect(demoRound.winner).not.toBeNull();
    expect(demoRound.liveSignal).not.toBeNull();
    expect(demoRound.competitors.filter((c) => c.isWinner)).toHaveLength(1);

    // 2) Placar em sombra pontua cada competidor no novo dígito e ignora epoch duplicado
    const sb1 = updateArenaScoreboardWithTick(sb0, 1, 1700000100, DEFAULT_LIVE_DIGIT_PAYOUTS, {
      STRICT_SCIENTIFIC: null,
      ADAPTIVE_PULSE_DEMO: demoRound.competitors[1]!.signal,
      RULE_REPLAY_DEMO: demoRound.competitors[2]!.signal,
    });
    const sb2 = updateArenaScoreboardWithTick(sb1, 3, 1700000101, DEFAULT_LIVE_DIGIT_PAYOUTS);
    expect(sb2.roundsEvaluated).toBe(1);
    expect(sb2.byProfile.ADAPTIVE_PULSE_DEMO.totalEvaluated).toBe(1);
    expect(sb2.byProfile.RULE_REPLAY_DEMO.totalEvaluated).toBe(1);
    const sbDup = updateArenaScoreboardWithTick(sb2, 5, 1700000101, DEFAULT_LIVE_DIGIT_PAYOUTS);
    expect(sbDup).toBe(sb2);

    // 3) Em Conta Real sem modelo aprovado no Holdout 30% -> Trava Científica bloqueia execução real
    const realBlocked = evaluateHistorianArenaRound({
      recentDigits: recent,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      accountType: 'real',
      auditReport: null,
      scoreboard: sb2,
    });
    expect(realBlocked.gateOpen).toBe(false);
    expect(realBlocked.liveSignal).toBeNull();

    // 4) Quando existe edge real aprovado no Holdout 30% -> Científico Estrito vence a Arena com prioridade máxima (inclusive em Conta Real)
    let seed = 4242;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const plantedTicks: HistorianTickSample[] = [];
    let p = 0;
    for (let i = 0; i < 6000; i += 1) {
      p = rng() < 0.66 ? 1 - p : p;
      const d = p === 0 ? Math.floor(rng() * 5) * 2 : Math.floor(rng() * 5) * 2 + 1;
      plantedTicks.push({ epoch: 1700000000 + i, price: 100 + d / 100, lastDigit: d });
    }
    const approvedReport = runHistorianAudit({
      symbol: 'PLANTED_REAL_TEST',
      ticks: plantedTicks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      minHoldoutTrades: 80,
    });
    expect(approvedReport.honestyGatePassed).toBe(true);

    const realApproved = evaluateHistorianArenaRound({
      recentDigits: recent,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      accountType: 'real',
      auditReport: approvedReport,
      scoreboard: sb2,
    });
    expect(realApproved.gateOpen).toBe(true);
    expect(realApproved.winner?.profileId).toBe('STRICT_SCIENTIFIC');
    expect(realApproved.liveSignal).not.toBeNull();
  });
});
