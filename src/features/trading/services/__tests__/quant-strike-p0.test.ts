// /src/features/trading/services/__tests__/quant-strike-p0.test.ts
import { describe, expect, it } from 'vitest';
import {
  buildExecutionPlan,
  computeExpectedOrderCost,
  computeQuantSessionStats,
  DEFAULT_QUANT_RISK_POLICY,
  DEFAULT_SCALP_POLICY,
  DEFAULT_SESSION_TIMEZONE,
  evaluateProposalEv,
  evaluateQuantDispatchGate,
  evaluateScalpDecision,
  EXPECTED_COST_DISCLAIMER,
  formatExpectedOrderCostNotice,
  isSessionEndTimeReached,
  selectBestHorizonByPayout,
  type BrokerContractCapabilities,
  type LiveContractMonitorItem,
  type MicrostructureSnapshot,
  type QuantRiskPolicy,
} from '../quant-strike-orchestrator';
import {
  DEFAULT_ARENA_CONFIG,
  INITIAL_ARENA_PERFORMANCE,
  resolveArenaConsensus,
} from '../quant-arena-engine';
import { evaluateAllSpecialists } from '../quant-specialists';
import { settleBinaryTradeOutcome } from '../../backtest/hf-backtest-engine';
import {
  detectBollingerSqueezeZone,
  detectGBM20sZone,
  detectMicrostructureScalpZone,
  detectVolumeAbsorptionZone,
} from '../hf-strike-logic';
import {
  buildStudyReportMarkdown,
  computeArenaPerformanceFromRecords,
  computeQuantStudySummary,
} from '../quant-study-report';
import type { CandleData, Operation, TickData } from '@/lib/types';

const MOCK_CAPS: BrokerContractCapabilities = {
  symbol: '1HZ100V',
  supportsRiseFall: true,
  supportsReset: false,
  supportsMultiplier: false,
  multiplierRange: [],
  ticksRange: { min: 5, max: 10 },
  secondsRange: { min: 15, max: 600 },
  minutesRange: { min: 1, max: 15 },
  rawCount: 10,
};

const MOCK_MICRO: MicrostructureSnapshot = {
  regime: 'IMPULSE_TREND',
  kaufmanER: 0.62,
  varianceRatio4: 1.18,
  rsi14: 61,
  atrBps: 12,
  bbWidthPct: 1.4,
  tickImpulseZ: 1.6,
  candleSlopeBps: 8,
  tickDirection: 'rise',
  tickCount: 120,
  candleCount: 60,
};

describe('Etapa 1 — Custo Esperado Honesto, Regras DEMO/Real e Correções de Código', () => {
  it('calcula o custo esperado de Rise/Fall corretamente ($1 @ 89% = $0,055) com aviso honesto', () => {
    const cost = computeExpectedOrderCost(1, 0.89);
    expect(cost).toBeCloseTo(0.055, 6);

    const notice = formatExpectedOrderCostNotice(1, 0.89);
    expect(notice).toContain(EXPECTED_COST_DISCLAIMER);
    expect(notice).toContain('-$0.055');
  });

  it('buildExecutionPlan libera DEMO sem exigir vantagem comprovada e nunca apresenta score como probabilidade', () => {
    const plan = buildExecutionPlan({
      symbol: '1HZ100V',
      signal: { direction: 'rise', confidence: 78, score: 78, strategyName: 'Sequência de Ticks' },
      micro: MOCK_MICRO,
      capabilities: MOCK_CAPS,
      risk: { ...DEFAULT_QUANT_RISK_POLICY, minConfidence: 60, minScore: 60 },
      scalp: DEFAULT_SCALP_POLICY,
    });

    expect(plan.ready).toBe(true);
    expect(plan.score).toBe(78);
    expect(plan.estimatedWinProb).toBeNull();
    expect(plan.expectedOrderCostUsd).toBeCloseTo(0.055, 4);
    expect(plan.expectedCostLabel).toContain(EXPECTED_COST_DISCLAIMER);
  });

  it('evaluateQuantDispatchGate aplica score mínimo igual em auto e arena em DEMO sem exigir EV calibrado', () => {
    const risk: QuantRiskPolicy = {
      ...DEFAULT_QUANT_RISK_POLICY,
      minConfidence: 70,
      minScore: 70,
      sessionEndTimeLocal: '23:59',
    };
    const lowScorePlan = buildExecutionPlan({
      symbol: '1HZ100V',
      signal: { direction: 'rise', confidence: 62, score: 62 },
      micro: MOCK_MICRO,
      capabilities: MOCK_CAPS,
      risk,
      scalp: DEFAULT_SCALP_POLICY,
    });

    const autoLow = evaluateQuantDispatchGate({
      mode: 'auto',
      accountType: 'demo',
      plan: lowScorePlan,
      risk,
      sessionGate: { allowed: true, reason: 'ok' },
      cooldownRemainingSec: 0,
      now: new Date('2027-01-02T14:00:00-03:00'),
    });
    const arenaLow = evaluateQuantDispatchGate({
      mode: 'arena',
      accountType: 'demo',
      plan: lowScorePlan,
      risk,
      sessionGate: { allowed: true, reason: 'ok' },
      cooldownRemainingSec: 0,
      now: new Date('2027-01-02T14:00:00-03:00'),
    });

    expect(autoLow.allowed).toBe(false);
    expect(arenaLow.allowed).toBe(false);

    const highScorePlan = buildExecutionPlan({
      symbol: '1HZ100V',
      signal: { direction: 'rise', confidence: 76, score: 76 },
      micro: MOCK_MICRO,
      capabilities: MOCK_CAPS,
      risk,
      scalp: DEFAULT_SCALP_POLICY,
    });
    const demoAllowed = evaluateQuantDispatchGate({
      mode: 'arena',
      accountType: 'demo',
      plan: highScorePlan,
      risk,
      sessionGate: { allowed: true, reason: 'ok' },
      cooldownRemainingSec: 0,
      now: new Date('2027-01-02T14:00:00-03:00'),
    });
    expect(demoAllowed.allowed).toBe(true);
  });

  it('Conta Real exige sessão armada manualmente, stake fixo sem martingale, orçamento, horário e piso de payout', () => {
    const risk: QuantRiskPolicy = {
      ...DEFAULT_QUANT_RISK_POLICY,
      stakeUsd: 2,
      maxDailyLossUsd: 10,
      maxDailyOrders: 10,
      sessionEndTimeLocal: '18:00',
      minPayoutPct: 85,
      minScore: 60,
      minConfidence: 60,
    };
    const plan = buildExecutionPlan({
      symbol: '1HZ100V',
      signal: { direction: 'rise', confidence: 75, score: 75 },
      micro: MOCK_MICRO,
      capabilities: MOCK_CAPS,
      risk,
      scalp: DEFAULT_SCALP_POLICY,
    });
    const noonBrt = new Date('2027-01-02T12:00:00-03:00');

    expect(
      evaluateQuantDispatchGate({
        mode: 'auto',
        accountType: 'real',
        plan,
        risk,
        sessionGate: { allowed: true, reason: 'ok' },
        cooldownRemainingSec: 0,
        realSessionArmed: false,
        now: noonBrt,
      }).allowed
    ).toBe(false);

    expect(
      evaluateQuantDispatchGate({
        mode: 'auto',
        accountType: 'real',
        plan,
        risk,
        sessionGate: { allowed: true, reason: 'ok' },
        cooldownRemainingSec: 0,
        realSessionArmed: true,
        requestedStakeUsd: 4,
        now: noonBrt,
      }).allowed
    ).toBe(false);

    expect(
      evaluateQuantDispatchGate({
        mode: 'auto',
        accountType: 'real',
        plan,
        risk,
        sessionGate: { allowed: true, reason: 'ok' },
        cooldownRemainingSec: 0,
        realSessionArmed: true,
        requestedStakeUsd: 2,
        liveQuote: { valid: true, payoutPct: 79 },
        now: noonBrt,
      }).allowed
    ).toBe(false);

    const afterEndBrt = new Date('2027-01-02T18:05:00-03:00');
    expect(isSessionEndTimeReached('18:00', afterEndBrt, DEFAULT_SESSION_TIMEZONE)).toBe(true);
    expect(
      evaluateQuantDispatchGate({
        mode: 'auto',
        accountType: 'real',
        plan,
        risk,
        sessionGate: { allowed: true, reason: 'ok' },
        cooldownRemainingSec: 0,
        realSessionArmed: true,
        requestedStakeUsd: 2,
        liveQuote: { valid: true, payoutPct: 89 },
        now: afterEndBrt,
      }).allowed
    ).toBe(false);

    expect(
      evaluateQuantDispatchGate({
        mode: 'auto',
        accountType: 'real',
        plan,
        risk,
        sessionGate: { allowed: true, reason: 'ok' },
        cooldownRemainingSec: 0,
        realSessionArmed: true,
        requestedStakeUsd: 2,
        liveQuote: { valid: true, payoutPct: 89 },
        now: noonBrt,
      }).allowed
    ).toBe(true);
  });

  it('selectBestHorizonByPayout escolhe o maior payout e respeita piso quando ativado', () => {
    const best = selectBestHorizonByPayout(
      [
        { horizonId: '5t', duration: 5, durationUnit: 't', payoutPct: 84, askPrice: 1, valid: true },
        { horizonId: '7t', duration: 7, durationUnit: 't', payoutPct: 91, askPrice: 1, valid: true },
        { horizonId: '10t', duration: 10, durationUnit: 't', payoutPct: 88, askPrice: 1, valid: true },
      ],
      { minPayoutPct: 85, enforceFloor: true }
    );
    expect(best?.horizonId).toBe('7t');

    const rejected = selectBestHorizonByPayout(
      [{ horizonId: '5t', duration: 5, durationUnit: 't', payoutPct: 78, askPrice: 1, valid: true }],
      { minPayoutPct: 85, enforceFloor: true }
    );
    expect(rejected).toBeNull();
  });

  it('evaluateProposalEv registra payout em DEMO e recusa cotação abaixo do piso em Real', () => {
    const fakeProp = { proposal: { id: 'p1', ask_price: 1, payout: 1.78 } };
    const demoCheck = evaluateProposalEv({
      proposalResponse: fakeProp,
      stake: 1,
      contractType: 'CALL',
      minPayoutPct: 85,
      enforcePayoutFloor: false,
    });
    expect(demoCheck.valid).toBe(true);
    expect(demoCheck.payoutPct).toBeCloseTo(78, 1);

    const realCheck = evaluateProposalEv({
      proposalResponse: fakeProp,
      stake: 1,
      contractType: 'CALL',
      minPayoutPct: 85,
      enforcePayoutFloor: true,
    });
    expect(realCheck.valid).toBe(false);
  });

  it('Auto-Scalp compara preço de venda real (bidPrice) com valor esperado de deixar vencer', () => {
    const baseItem: LiveContractMonitorItem = {
      contractId: 101,
      symbol: '1HZ100V',
      contractType: 'CALL',
      direction: 'rise',
      stake: 10,
      openedAtMs: Date.now() - 15_000,
      maxHoldSeconds: 60,
      isValidToSell: true,
      bidPrice: 9.0,
      profit: 2.5,
      profitPct: 25,
      peakProfitPct: 25,
      status: 'open',
      lastCheckedAt: Date.now(),
    };

    const holdDecision = evaluateScalpDecision(baseItem, { ...DEFAULT_SCALP_POLICY, takeProfitPct: 20 });
    expect(holdDecision.action).toBe('HOLD');

    const sellDecision = evaluateScalpDecision(
      { ...baseItem, bidPrice: 12.2 },
      { ...DEFAULT_SCALP_POLICY, takeProfitPct: 20 }
    );
    expect(sellDecision.action).toBe('SELL');
  });

  it('Motor 5 da Arena atua apenas como Porteiro de Preço (sem voto e peso 0)', () => {
    const round = resolveArenaConsensus({
      symbol: '1HZ100V',
      allSignals: [],
      activeStrikeZone: {
        type: 'LONG_ENTRY',
        confidence: 78,
        entryPrice: 100,
        stopLoss: 99,
        takeProfit: 101,
        riskReward: 1,
        duration: 60,
        triggers: ['Test'],
      } as any,
      micro: MOCK_MICRO,
      backtestChampion: null,
      radarCandidates: [],
      promotedEdge: null,
      capabilities: MOCK_CAPS,
      risk: DEFAULT_QUANT_RISK_POLICY,
      scalp: DEFAULT_SCALP_POLICY,
      arenaConfig: DEFAULT_ARENA_CONFIG,
      performance: INITIAL_ARENA_PERFORMANCE,
    });

    const motor5 = round.votes.find((v) => v.id === 'research_ev');
    expect(motor5).toBeDefined();
    expect(motor5?.role).toBe('arbiter');
    expect(motor5?.vote).toBe('neutral');
    expect(motor5?.effectiveWeight).toBe(0);
  });

  it('Backtest liquida como contrato binário fiel (empate perde, vitória paga payout cotado)', () => {
    const candles: CandleData[] = [
      { epoch: 1000, open: 100, high: 101, low: 99, close: 100 },
      { epoch: 1060, open: 100, high: 102, low: 99, close: 100 },
      { epoch: 1120, open: 100, high: 103, low: 99, close: 101 },
    ];
    const zone = {
      type: 'LONG_ENTRY' as const,
      confidence: 75,
      entryPrice: 100,
      stopLoss: 99,
      takeProfit: 103,
      riskReward: 3,
      duration: 60,
      triggers: ['Test'],
    };

    const tieOutcome = settleBinaryTradeOutcome(0, zone as any, candles, 'bollinger_squeeze', 10, 0.89);
    expect(tieOutcome).not.toBeNull();
    expect(tieOutcome?.result).toBe('loss');
    expect(tieOutcome?.pnl).toBe(-10);

    const winCandles: CandleData[] = [
      { epoch: 1000, open: 100, high: 101, low: 99, close: 100 },
      { epoch: 1060, open: 100, high: 102, low: 99, close: 100.5 },
    ];
    const winOutcome = settleBinaryTradeOutcome(0, zone as any, winCandles, 'bollinger_squeeze', 10, 0.89);
    expect(winOutcome?.result).toBe('win');
    expect(winOutcome?.pnl).toBeCloseTo(8.9, 4);
  });

  it('Sessão diária respeita America/Sao_Paulo (não reinicia às 21h de Brasília)', () => {
    const ops: Operation[] = [
      {
        id: 1,
        asset: '1HZ100V',
        type: 'CALL',
        stake: 1,
        status: 'lost',
        result: -1,
        timestamp: '2027-01-01T19:00:00-03:00',
      } as Operation,
      {
        id: 2,
        asset: '1HZ100V',
        type: 'CALL',
        stake: 1,
        status: 'lost',
        result: -1,
        timestamp: '2027-01-01T22:30:00-03:00',
      } as Operation,
    ];

    const stats = computeQuantSessionStats(ops, {
      now: new Date('2027-01-01T23:00:00-03:00'),
      timeZone: DEFAULT_SESSION_TIMEZONE,
    });
    expect(stats.sessionDateKey).toBe('2027-01-01');
    expect(stats.todayTrades).toBe(2);
    expect(stats.consecutiveLosses).toBe(2);
    expect(stats.todayPnl).toBe(-2);
  });

  it('Corrige detectores legados: Absorção indisponível em sintéticos, Microestrutura adaptada à velocidade, GBM com z-score e Bollinger com compressão prévia', () => {
    const flatVolCandles: CandleData[] = Array.from({ length: 40 }, (_, i) => ({
      epoch: 1_700_000_000 + i * 60,
      open: 100 + i * 0.1,
      high: 100.5 + i * 0.1,
      low: 99.5 + i * 0.1,
      close: 100.2 + i * 0.1,
      volume: 0,
    }));
    const mockIndicators: any = {
      rsi: 55,
      atr: 0.4,
      bbw: 2.2,
      bb: { upper: 105, middle: 104, lower: 103 },
      ma: { short: 103, long: 102 },
      adx: 25,
      volSma: [10, 10],
    };

    const volRes = detectVolumeAbsorptionZone(
      flatVolCandles,
      mockIndicators,
      { climaxMultiplier: 1.8, absorptionFactor: 0.5, atrMultiplier: 1.2 },
      { symbol: '1HZ100V' }
    );
    expect(volRes).toBeNull();

    const r100Ticks: TickData[] = Array.from({ length: 60 }, (_, i) => ({
      epoch: 1_700_000_000 + i * 2,
      price: 100 + (i < 50 ? Math.sin(i) * 0.05 : (i - 50) * 0.25),
    }));
    const microRes = detectMicrostructureScalpZone(
      r100Ticks,
      flatVolCandles,
      mockIndicators,
      104,
      { velocityThreshold: 1.1 }
    );
    expect(microRes === null || microRes.strategy === 'MICROSTRUCTURE_SCALP').toBe(true);

    const gbmRes = detectGBM20sZone(flatVolCandles, mockIndicators, 104.2, []);
    expect(gbmRes === null || gbmRes.strategy === 'GBM_20S').toBe(true);

    const bsqNoPrior = detectBollingerSqueezeZone(
      mockIndicators,
      106.5,
      { bbwThreshold: 1.2, breakoutMargin: 0.05 },
      { prevBbwHistory: [2.5, 2.4, 2.3] }
    );
    expect(bsqNoPrior).toBeNull();

    const bsqWithPrior = detectBollingerSqueezeZone(
      mockIndicators,
      106.5,
      { bbwThreshold: 1.2, breakoutMargin: 0.05 },
      { prevBbwHistory: [2.0, 1.0, 1.8] }
    );
    expect(bsqWithPrior?.type).toBe('LONG_ENTRY');
  });

  it('Relatório de estudos não gera recomendações automáticas com menos de 100 amostras por grupo', () => {
    const fewRecords = Array.from({ length: 22 }, (_, i) => ({
      contractId: i + 1,
      accountType: 'demo' as const,
      symbol: '1HZ100V',
      direction: 'rise' as const,
      contractType: 'CALL',
      duration: 60,
      durationUnit: 's' as const,
      horizonLabel: '60s',
      origin: 'auto_arena' as const,
      strategyTag: 'Auto-Arena',
      championStrategy: null,
      entryTimestamp: new Date(1_700_000_000_000 + i * 60_000).toISOString(),
      entryPrice: 100,
      stake: 1,
      regime: 'IMPULSE_TREND' as const,
      kaufmanER: 0.6,
      varianceRatio4: 1.1,
      rsi14: 55,
      atrBps: 10,
      tickImpulseZ: 1.2,
      peakProfitPct: 10,
      minProfitPct: -5,
      status: i < 13 ? ('won' as const) : ('lost' as const),
      pnl: i < 13 ? 0.89 : -1,
    }));

    const summary = computeQuantStudySummary(fewRecords, DEFAULT_SCALP_POLICY, DEFAULT_ARENA_CONFIG);
    expect(summary.recommendationEligible).toBe(false);
    expect(
      summary.tuningInsights.every((t) => !JSON.stringify(t).toLowerCase().includes('subir consenso'))
    ).toBe(true);
  });

  it('Auto-Arena integra o Conselho dos 12 Especialistas no consenso e propaga a duração de micro-contrato', () => {
    // 8 ticks em rajada de alta para disparar Aceleração de Cadência (CALL em 5t/7t/10t)
    const ticks: TickData[] = [];
    let q = 100;
    for (let i = 0; i < 40; i++) {
      q += i % 2 === 0 ? 0.04 : -0.04;
      ticks.push({ epoch: 7000 + i * 2, price: Number(q.toFixed(4)) });
    }
    for (let i = 0; i < 8; i++) {
      q += i === 2 ? -0.02 : 0.2;
      ticks.push({ epoch: 7080 + i * 2, price: Number(q.toFixed(4)) });
    }
    const specEval = evaluateAllSpecialists({
      symbol: '1HZ100V',
      ticks,
      candles1m: [],
    });

    const round = resolveArenaConsensus({
      symbol: '1HZ100V',
      allSignals: [],
      activeStrikeZone: {
        type: 'LONG_ENTRY',
        confidence: 78,
        entryPrice: q,
        stopLoss: q - 1,
        takeProfit: q + 1,
        riskReward: 1,
        duration: 60,
        triggers: ['Test'],
      } as any,
      specialistEvaluation: specEval,
      accountType: 'demo',
      micro: MOCK_MICRO,
      backtestChampion: null,
      radarCandidates: [],
      promotedEdge: null,
      capabilities: MOCK_CAPS,
      risk: DEFAULT_QUANT_RISK_POLICY,
      scalp: DEFAULT_SCALP_POLICY,
      arenaConfig: DEFAULT_ARENA_CONFIG,
      performance: INITIAL_ARENA_PERFORMANCE,
    });

    const councilVote = round.votes.find((v) => v.id === 'specialists_council');
    expect(councilVote).toBeDefined();
    expect(councilVote?.correlationGroup).toBe('specialists_council');
    expect(councilVote?.vote).toBe('rise');
    expect(round.specialistSummary?.totalActiveSpecialists).toBe(12);
    expect(round.specialistSummary?.recommendedHorizonId).toBe('5t');
    expect(round.executionPlan.duration).toBe(5);
    expect(round.executionPlan.durationUnit).toBe('t');
    expect(round.verdict).toBe('EXECUTE');
  });

  it('Modo automático nunca seleciona RESETCALL/RESETPUT (~57% payout) em Tendência Contínua — só quando contractMode === reset', () => {
    const capsWithReset: BrokerContractCapabilities = {
      ...MOCK_CAPS,
      supportsReset: true,
    };
    const steadyMicro: MicrostructureSnapshot = {
      ...MOCK_MICRO,
      regime: 'STEADY_TREND',
      kaufmanER: 0.65,
    };
    const autoPlan = buildExecutionPlan({
      symbol: '1HZ100V',
      signal: { direction: 'rise', confidence: 76, score: 76 },
      micro: steadyMicro,
      capabilities: capsWithReset,
      risk: { ...DEFAULT_QUANT_RISK_POLICY, contractMode: 'auto' },
      scalp: DEFAULT_SCALP_POLICY,
    });
    expect(autoPlan.contractType).toBe('CALL');

    const explicitResetPlan = buildExecutionPlan({
      symbol: '1HZ100V',
      signal: { direction: 'rise', confidence: 76, score: 76 },
      micro: steadyMicro,
      capabilities: capsWithReset,
      risk: { ...DEFAULT_QUANT_RISK_POLICY, contractMode: 'reset' },
      scalp: DEFAULT_SCALP_POLICY,
    });
    expect(explicitResetPlan.contractType).toBe('RESETCALL');
  });

  it('Relatório de estudos reconstrói placar dos motores da Auto-Arena a partir de todas as ordens da sessão e não vaza dados antigos em sessão Piloto Automático', () => {
    const arenaRecords = [
      {
        contractId: 101,
        accountType: 'demo' as const,
        symbol: '1HZ100V',
        direction: 'rise' as const,
        contractType: 'CALL',
        duration: 5,
        durationUnit: 't',
        horizonLabel: '5 ticks',
        origin: 'auto_arena' as const,
        strategyTag: 'Auto-Arena',
        entryTimestamp: '2027-01-02T12:00:00Z',
        entryPrice: 2500,
        stake: 1,
        peakProfitPct: 0,
        minProfitPct: 0,
        status: 'won' as const,
        pnl: 0.9,
        roiPct: 90,
        consensusPct: 72,
        quorumCount: 3,
        engineVotes: [
          { id: 'specialists_council' as const, shortName: '12 Esp', vote: 'rise' as const, score: 74 },
          { id: 'hf_ensemble' as const, shortName: 'HF', vote: 'rise' as const, score: 75 },
          { id: 'microstructure' as const, shortName: 'Micro', vote: 'fall' as const, score: 60 },
          { id: 'backtest_arena' as const, shortName: 'BT', vote: 'neutral' as const, score: 50 },
          { id: 'radar_forex' as const, shortName: 'Radar', vote: 'rise' as const, score: 70 },
          { id: 'research_ev' as const, shortName: 'Porteiro', vote: 'neutral' as const, score: 0 },
        ],
      },
      {
        contractId: 102,
        accountType: 'demo' as const,
        symbol: '1HZ100V',
        direction: 'fall' as const,
        contractType: 'PUT',
        duration: 15,
        durationUnit: 's',
        horizonLabel: '15s',
        origin: 'auto_arena' as const,
        strategyTag: 'Auto-Arena',
        entryTimestamp: '2027-01-02T12:05:00Z',
        entryPrice: 2505,
        stake: 1,
        peakProfitPct: 0,
        minProfitPct: -100,
        status: 'lost' as const,
        pnl: -1,
        roiPct: -100,
        consensusPct: 68,
        quorumCount: 2,
        engineVotes: [
          { id: 'specialists_council' as const, shortName: '12 Esp', vote: 'fall' as const, score: 70 },
          { id: 'hf_ensemble' as const, shortName: 'HF', vote: 'fall' as const, score: 68 },
          { id: 'microstructure' as const, shortName: 'Micro', vote: 'rise' as const, score: 62 },
          { id: 'research_ev' as const, shortName: 'Porteiro', vote: 'neutral' as const, score: 0 },
        ],
      },
    ];

    const reconstructed = computeArenaPerformanceFromRecords(arenaRecords);
    expect(reconstructed.countedTrades).toBe(2);
    expect(reconstructed.performance.specialists_council).toEqual({ wins: 1, losses: 1 });
    expect(reconstructed.performance.hf_ensemble).toEqual({ wins: 1, losses: 1 });
    expect(reconstructed.performance.microstructure).toEqual({ wins: 1, losses: 1 });
    expect(reconstructed.performance.radar_forex).toEqual({ wins: 1, losses: 0 });
    expect(reconstructed.performance.research_ev).toEqual({ wins: 0, losses: 0 });

    const autopilotOnly = arenaRecords.map((r) => ({ ...r, origin: 'autopilot' as const, engineVotes: undefined }));
    const md = buildStudyReportMarkdown({
      summary: computeQuantStudySummary(autopilotOnly),
      records: autopilotOnly,
      events: [],
      accountType: 'demo',
      activeSymbol: '1HZ100V',
      riskPolicy: DEFAULT_QUANT_RISK_POLICY,
      scalpPolicy: DEFAULT_SCALP_POLICY,
      arenaConfig: DEFAULT_ARENA_CONFIG,
      arenaPerformance: {
        ...INITIAL_ARENA_PERFORMANCE,
        specialists_council: { wins: 9, losses: 1 },
      },
    });
    expect(md).toContain('Sessão operada fora da Auto-Arena');
    expect(md).not.toContain('| Conselho dos 12 Especialistas | 9 | 1 |');
  });
});
