// /src/features/trading/services/__tests__/quant-specialists-shadow.test.ts
import { describe, expect, it } from 'vitest';
import {
  aggregateClosed5mCandles,
  arbitrateSpecialistSignals,
  computeConsensusHorizon,
  DEFAULT_SPECIALIST_PARAMS,
  evaluateAllSpecialists,
  evaluateAtrRegimeShiftSpecialist,
  evaluateDonchianBreakoutSpecialist,
  evaluateHurstEntropyPulseSpecialist,
  evaluateImpulseExhaustionSpecialist,
  evaluateLevelRejectionSpecialist,
  evaluateMicroDoubleSweepSpecialist,
  evaluateMicroPullbackSpecialist,
  evaluateMultiScaleTrendSpecialist,
  evaluateRandomControlSpecialist,
  evaluateRegimeRouter,
  evaluateTickCadenceBurstSpecialist,
  evaluateTickStreakSpecialist,
  evaluateVolatilityCompressionSpecialist,
  evaluateZScoreVwapElasticSpecialist,
  getClosedCandles,
  SPECIALIST_PARAM_BOUNDS,
  type SpecialistSignal,
} from '../quant-specialists';
import { ProposalQuoteCache, QuantShadowLedger } from '../quant-shadow-ledger';
import {
  createInitialAutoCalibratorState,
  evaluateDeviationAlerts,
  RECALIBRATION_CADENCE_TICKS,
  stepAutoCalibrator,
} from '../quant-auto-calibrator';
import type { CandleData, TickData } from '@/lib/types';

const NEUTRAL_REGIME = {
  enabled: false,
  regime: 'NEUTRO' as const,
  er60: 0.3,
  vr4: 1.0,
  dataReady: true,
  reason: 'Livre',
};

describe('Etapas 2–5 — 7 Especialistas, Candles Fechados, Sombra, Calibração e Alertas Holm', () => {
  it('filtra estritamente candles fechados (1m e 5m completos)', () => {
    const raw1m: CandleData[] = Array.from({ length: 12 }, (_, i) => ({
      epoch: 1_700_000_100 + i * 60,
      open: 100 + i,
      high: 101 + i,
      low: 99 + i,
      close: 100.5 + i,
    }));

    const refEpoch = raw1m[raw1m.length - 1].epoch + 30;
    const closed1m = getClosedCandles(raw1m, refEpoch, 60);
    expect(closed1m.length).toBe(11);
    expect(closed1m[closed1m.length - 1].epoch).toBe(raw1m[10].epoch);

    const closed5m = aggregateClosed5mCandles(closed1m);
    expect(closed5m.length).toBe(2);
  });

  it('Especialista 1 (Sequência de Ticks) dispara fade após k ticks consecutivos', () => {
    const ticks: TickData[] = [
      { epoch: 100, price: 100.0 },
      { epoch: 101, price: 99.9 },
      { epoch: 102, price: 100.0 },
      { epoch: 103, price: 100.1 },
      { epoch: 104, price: 100.2 },
      { epoch: 105, price: 100.3 },
      { epoch: 106, price: 100.4 },
      { epoch: 107, price: 100.5 },
    ];
    const sig = evaluateTickStreakSpecialist(ticks, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('PUT');
    expect(sig.horizons).toEqual(['5t', '7t', '10t']);
  });

  it('Especialista 2 (Exaustão de Impulso) dispara contra impulso extremo com ER(30) abaixo de p90', () => {
    const ticks: TickData[] = [];
    let q = 100;
    for (let i = 0; i < 120; i++) {
      q += i < 60 ? 0.15 : -0.15;
      ticks.push({ epoch: 1000 + i, price: Number(q.toFixed(4)) });
    }
    for (let i = 0; i < 20; i++) {
      q += i % 2 === 0 ? -0.35 : 0.1;
      ticks.push({ epoch: 1120 + i, price: Number(q.toFixed(4)) });
    }
    for (let i = 0; i < 10; i++) {
      q += 0.65;
      ticks.push({ epoch: 1140 + i, price: Number(q.toFixed(4)) });
    }

    const sig = evaluateImpulseExhaustionSpecialist(ticks, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('PUT');
  });

  it('Especialista 3 (Compressão de Volatilidade) usa candles fechados e dispara no rompimento', () => {
    const closed1m: CandleData[] = Array.from({ length: 34 }, (_, i) => {
      const compressed = i >= 32;
      const spread = compressed ? 0.08 : 1.5;
      return {
        epoch: 1_700_000_000 + i * 60,
        open: 100,
        high: 100 + spread,
        low: 100 - spread,
        close: 100,
      };
    });
    const breakoutTick: TickData = { epoch: 1_700_000_000 + 34 * 60 + 5, price: 100.3 };
    const sig = evaluateVolatilityCompressionSpecialist(
      closed1m,
      breakoutTick,
      DEFAULT_SPECIALIST_PARAMS,
      NEUTRAL_REGIME
    );
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('CALL');
  });

  it('Especialista 4 (Rompimento de Canal Donchian) dispara na quebra direcional', () => {
    const closed1m: CandleData[] = Array.from({ length: 35 }, (_, i) => ({
      epoch: 1_700_000_000 + i * 60,
      open: 100 + i * 0.4,
      high: 100.5 + i * 0.4,
      low: 99.8 + i * 0.4,
      close: 100.3 + i * 0.4,
    }));
    const sig = evaluateDonchianBreakoutSpecialist(
      closed1m,
      { epoch: 1_700_000_000 + 35 * 60 + 5, price: 116 },
      DEFAULT_SPECIALIST_PARAMS,
      NEUTRAL_REGIME
    );
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('CALL');
  });

  it('Especialista 5 (Micro Pullback) dispara em tendência 60t + recuo controlado + retomada', () => {
    const ticks: TickData[] = [];
    let q = 100;
    for (let i = 0; i < 72; i++) {
      q += i % 4 === 0 ? -0.02 : 0.14;
      ticks.push({ epoch: 2000 + i, price: Number(q.toFixed(4)) });
    }
    for (let i = 0; i < 5; i++) {
      q -= 0.044;
      ticks.push({ epoch: 2072 + i, price: Number(q.toFixed(4)) });
    }
    q += 0.12;
    ticks.push({ epoch: 2077, price: Number(q.toFixed(4)) });

    const sig = evaluateMicroPullbackSpecialist(ticks, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('CALL');
  });

  it('Especialista 6 (Rejeição de Nível) dispara quando pavio dominante rejeita resistência 30m', () => {
    const closed1m: CandleData[] = Array.from({ length: 32 }, (_, i) => ({
      epoch: 1_700_000_000 + i * 60,
      open: 100,
      high: 101.0,
      low: 99.0,
      close: 100.2,
    }));
    closed1m.push({
      epoch: 1_700_000_000 + 32 * 60,
      open: 100.3,
      high: 101.4,
      low: 100.1,
      close: 100.2,
    });
    const sig = evaluateLevelRejectionSpecialist(closed1m, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('PUT');
  });

  it('Especialista 7 (Tendência Multi-Escala) exige alinhamento de candles fechados 1m e 5m', () => {
    const baseEpoch = 1_700_000_100;
    const closed1m: CandleData[] = Array.from({ length: 120 }, (_, i) => ({
      epoch: baseEpoch + i * 60,
      open: 100 + i * 0.25,
      high: 100.3 + i * 0.25,
      low: 99.9 + i * 0.25,
      close: 100.2 + i * 0.25,
    }));
    const closed5m = aggregateClosed5mCandles(closed1m);
    expect(closed5m.length).toBe(24);

    const sig = evaluateMultiScaleTrendSpecialist(
      closed1m,
      closed5m,
      DEFAULT_SPECIALIST_PARAMS,
      NEUTRAL_REGIME
    );
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('CALL');
  });

  it('Controle Aleatório é somente sombra e nunca vence o árbitro', () => {
    const ctrl = evaluateRandomControlSpecialist({ epoch: 123456, price: 100.123 }, 1.0);
    expect(ctrl.shadowOnly).toBe(true);
    expect(ctrl.triggered).toBe(true);

    const arbiter = arbitrateSpecialistSignals([ctrl]);
    expect(arbiter.winner).toBeNull();
  });

  it('Roteador de Regime classifica DIRECIONAL/REVERSAO e Árbitro resolve empate por rodízio e conflito por abstenção', () => {
    const linearTicks: TickData[] = Array.from({ length: 80 }, (_, i) => ({
      epoch: 1000 + i,
      price: 100 + i * 0.5 + (i % 2 === 0 ? 0.02 : -0.02),
    }));
    const dirRegime = evaluateRegimeRouter(linearTicks, true);
    expect(dirRegime.regime).toBe('DIRECIONAL');

    const oscTicks: TickData[] = Array.from({ length: 80 }, (_, i) => ({
      epoch: 1000 + i,
      price: 100 + (i % 2 === 0 ? 0.5 : -0.5),
    }));
    const revRegime = evaluateRegimeRouter(oscTicks, true);
    expect(revRegime.regime).toBe('REVERSAO');

    const sigA: SpecialistSignal = {
      specialistId: 'tick_streak',
      name: 'Seq. Ticks',
      triggered: true,
      direction: 'CALL',
      score: 72,
      horizons: ['5t'],
      shadowOnly: false,
      blockedByRegime: false,
      dataReady: true,
      reason: 'A',
    };
    const sigB: SpecialistSignal = {
      ...sigA,
      specialistId: 'micro_pullback',
      name: 'Micro Pullback',
      direction: 'CALL',
      score: 72,
    };

    const rr0 = arbitrateSpecialistSignals([sigA, sigB], { roundRobinCursor: 0 });
    const rr1 = arbitrateSpecialistSignals([sigA, sigB], { roundRobinCursor: rr0.nextRoundRobinCursor });
    expect(rr0.winner?.specialistId).toBe('tick_streak');
    expect(rr1.winner?.specialistId).toBe('micro_pullback');

    const sigOpposite: SpecialistSignal = { ...sigB, direction: 'PUT', score: 70 };
    const conflict = arbitrateSpecialistSignals([sigA, sigOpposite], { conflictMargin: 5 });
    expect(conflict.winner).toBeNull();
    expect(conflict.abstained).toBe(true);
  });

  it('Shadow Ledger entra no próximo tick, deduplica posições abertas, trata empate como perda e calcula delta vs Controle Aleatório', () => {
    const ledger = new QuantShadowLedger();
    const cache = new ProposalQuoteCache(60_000);
    cache.set('1HZ100V', 'CALL', 5, 't', 0.90);

    const callSig: SpecialistSignal = {
      specialistId: 'tick_streak',
      name: 'Seq. Ticks',
      triggered: true,
      direction: 'CALL',
      score: 75,
      horizons: ['5t'],
      shadowOnly: false,
      blockedByRegime: false,
      dataReady: true,
      reason: 'test',
    };

    const opened1 = ledger.recordSignals('1HZ100V', 100, [callSig], cache);
    expect(opened1.length).toBe(1);
    const openedDup = ledger.recordSignals('1HZ100V', 101, [callSig], cache);
    expect(openedDup.length).toBe(0);

    ledger.processTick('1HZ100V', { epoch: 100, price: 500 });
    expect(ledger.getPendingEntries()[0].status).toBe('awaiting_entry');

    ledger.processTick('1HZ100V', { epoch: 101, price: 100.0 });
    expect(ledger.getPendingEntries()[0].status).toBe('open');
    expect(ledger.getPendingEntries()[0].entryPrice).toBe(100.0);

    for (let t = 1; t <= 4; t++) {
      expect(ledger.processTick('1HZ100V', { epoch: 101 + t, price: 100.5 }).length).toBe(0);
    }
    const settledTie = ledger.processTick('1HZ100V', { epoch: 106, price: 100.0 });
    expect(settledTie.length).toBe(1);
    expect(settledTie[0].status).toBe('lost');
    expect(settledTie[0].pnlR).toBe(-1);

    ledger.recordSignals('1HZ100V', 200, [callSig], cache);
    ledger.processTick('1HZ100V', { epoch: 201, price: 100.0 });
    for (let t = 1; t <= 4; t++) {
      ledger.processTick('1HZ100V', { epoch: 201 + t, price: 100.2 });
    }
    const settledWin = ledger.processTick('1HZ100V', { epoch: 206, price: 101.0 });
    expect(settledWin[0].status).toBe('won');
    expect(settledWin[0].pnlR).toBeCloseTo(0.90, 4);

    const restored = new QuantShadowLedger(ledger.toSnapshot());
    const sum = restored.getSpecialistShadowSummary('tick_streak', '1HZ100V');
    expect(sum.wins).toBe(1);
    expect(sum.losses).toBe(1);
    expect(sum.netR).toBeCloseTo(-0.10, 4);
  });

  it('Calibrador Autônomo ajusta parâmetros a cada 200 ticks respeitando faixas e Alertas Holm detectam apenas desvios reais (n >= 200)', () => {
    let cal = createInitialAutoCalibratorState();
    const hotSignal: SpecialistSignal = {
      specialistId: 'tick_streak',
      name: 'Seq. Ticks',
      triggered: true,
      direction: 'CALL',
      score: 70,
      horizons: ['5t'],
      shadowOnly: false,
      blockedByRegime: false,
      dataReady: true,
      reason: 'hot',
    };
    for (let i = 0; i < RECALIBRATION_CADENCE_TICKS; i++) {
      cal = stepAutoCalibrator(cal, [hotSignal], 1000 + i);
    }
    expect(cal.params.tickStreakK).toBe(6);
    expect(cal.params.tickStreakK).toBeLessThanOrEqual(SPECIALIST_PARAM_BOUNDS.tickStreakK.max);

    const smallReport = evaluateDeviationAlerts([
      {
        specialistId: 'tick_streak',
        horizonId: '5t',
        symbol: '1HZ100V',
        wins: 120,
        losses: 30,
        total: 150,
        winRate: 0.8,
        wilsonLow: 0.72,
        wilsonHigh: 0.86,
        netR: 76.8,
        avgPayoutRatio: 0.89,
        breakevenWinRate: 1 / 1.89,
      },
    ]);
    expect(smallReport.alerts.length).toBe(0);

    const report = evaluateDeviationAlerts([
      {
        specialistId: 'tick_streak',
        horizonId: '5t',
        symbol: '1HZ100V',
        wins: 150,
        losses: 150,
        total: 300,
        winRate: 0.5,
        wilsonLow: 0.443,
        wilsonHigh: 0.556,
        netR: -16.5,
        avgPayoutRatio: 0.89,
        breakevenWinRate: 1 / 1.89,
      },
      {
        specialistId: 'micro_pullback',
        horizonId: '30s',
        symbol: '1HZ100V',
        wins: 195,
        losses: 105,
        total: 300,
        winRate: 0.65,
        wilsonLow: 0.594,
        wilsonHigh: 0.702,
        netR: 68.55,
        avgPayoutRatio: 0.89,
        breakevenWinRate: 1 / 1.89,
      },
      {
        specialistId: 'random_control',
        horizonId: '5t',
        symbol: '1HZ100V',
        wins: 210,
        losses: 90,
        total: 300,
        winRate: 0.7,
        wilsonLow: 0.646,
        wilsonHigh: 0.749,
        netR: 96.9,
        avgPayoutRatio: 0.89,
        breakevenWinRate: 1 / 1.89,
      },
    ]);
    expect(report.testedCells).toBe(2);
    expect(report.alerts.length).toBe(1);
    expect(report.alerts[0].specialistId).toBe('micro_pullback');
    expect(report.alerts[0].holmAdjustedPValue).toBeLessThan(0.05);
  });

  it('Especialista 8 (Elástico Micro-Média) dispara retorno elástico quando estiramento EWMA-20 desacelera', () => {
    const ticks: TickData[] = [];
    let q = 100;
    for (let i = 0; i < 45; i++) {
      q = 100 + Math.sin(i * 0.7) * 0.08;
      ticks.push({ epoch: 3000 + i, price: Number(q.toFixed(4)) });
    }
    // Estiramento forte para cima seguido de desaceleração no último tick
    ticks.push({ epoch: 3045, price: 100.35 });
    ticks.push({ epoch: 3046, price: 100.70 });
    ticks.push({ epoch: 3047, price: 101.05 });
    ticks.push({ epoch: 3048, price: 101.35 });
    ticks.push({ epoch: 3049, price: 101.38 }); // passo desacelerado (0.03 << 0.35)

    const sig = evaluateZScoreVwapElasticSpecialist(ticks, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('PUT');
    expect(sig.horizons).toContain('5t');
  });

  it('Especialista 9 (Pulso Entropia & Hurst) detecta bolsão ordenado de baixa entropia com Hurst persistente', () => {
    const ticks: TickData[] = [];
    let q = 100;
    for (let i = 0; i < 55; i++) {
      q += i % 9 === 0 ? -0.02 : 0.12;
      ticks.push({ epoch: 4000 + i, price: Number(q.toFixed(4)) });
    }
    const sig = evaluateHurstEntropyPulseSpecialist(ticks, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('CALL');
    expect(sig.horizons).toEqual(['15s', '30s', '60s']);
  });

  it('Especialista 10 (Aceleração de Cadência) detecta rajada normalizada + desequilíbrio direcional em 8 ticks', () => {
    const ticks: TickData[] = [];
    let q = 100;
    for (let i = 0; i < 40; i++) {
      q += i % 2 === 0 ? 0.04 : -0.04;
      ticks.push({ epoch: 5000 + i * 2, price: Number(q.toFixed(4)) });
    }
    // Últimos 8 ticks: passos maiores e 7/8 para cima (desequilíbrio 87.5%)
    for (let i = 0; i < 8; i++) {
      q += i === 3 ? -0.02 : 0.18;
      ticks.push({ epoch: 5080 + i * 2, price: Number(q.toFixed(4)) });
    }
    const sig = evaluateTickCadenceBurstSpecialist(ticks, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('CALL');
    expect(sig.horizons).toEqual(['5t', '7t', '10t']);
  });

  it('Especialista 11 (Virada de Regime ATR) usa candles 1m fechados e dispara na transição compressão → expansão', () => {
    const closed1m: CandleData[] = [];
    for (let i = 0; i < 30; i++) {
      const epoch = 1_700_000_000 + i * 60;
      if (i < 20) {
        closed1m.push({ epoch, open: 100, high: 100.6, low: 99.4, close: 100.1 });
      } else if (i < 25) {
        // Compressão prévia (TR = 0.2)
        closed1m.push({ epoch, open: 100, high: 100.1, low: 99.9, close: 100.0 });
      } else {
        // Expansão com corpo dominante de alta
        closed1m.push({ epoch, open: 100, high: 102.2, low: 99.9, close: 102.0 });
      }
    }
    const sig = evaluateAtrRegimeShiftSpecialist(closed1m, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('CALL');
    expect(sig.horizons).toContain('60s');
  });

  it('Especialista 12 (Varredura Dupla / Stop-Hunt) dispara fade quando varredura acima da máxima 40t falha e fecha na faixa', () => {
    const ticks: TickData[] = [];
    for (let i = 0; i < 47; i++) {
      const price = 100 + Math.sin(i * 0.5) * 0.4;
      ticks.push({ epoch: 6000 + i, price: Number(price.toFixed(4)) });
    }
    // Últimos 5 ticks: rompe máxima (~100.40) até 100.95 e volta a fechar dentro (<100.40)
    ticks.push({ epoch: 6047, price: 100.55 });
    ticks.push({ epoch: 6048, price: 100.95 });
    ticks.push({ epoch: 6049, price: 100.70 });
    ticks.push({ epoch: 6050, price: 100.45 });
    ticks.push({ epoch: 6051, price: 100.15 });

    const sig = evaluateMicroDoubleSweepSpecialist(ticks, DEFAULT_SPECIALIST_PARAMS, NEUTRAL_REGIME);
    expect(sig.triggered).toBe(true);
    expect(sig.direction).toBe('PUT');
    expect(sig.horizons).toEqual(['15s', '30s', '60s']);
  });

  it('computeConsensusHorizon escolhe o micro-contrato de maior peso entre especialistas concordantes', () => {
    const sig1: SpecialistSignal = {
      specialistId: 'tick_streak',
      name: 'Seq. Ticks',
      triggered: true,
      direction: 'CALL',
      score: 76,
      horizons: ['5t', '7t', '10t'],
      shadowOnly: false,
      blockedByRegime: false,
      dataReady: true,
      reason: 's1',
    };
    const sig2: SpecialistSignal = {
      specialistId: 'zscore_vwap_elastic',
      name: 'Elástico EWMA',
      triggered: true,
      direction: 'CALL',
      score: 82,
      horizons: ['5t', '7t', '10t', '15s'],
      shadowOnly: false,
      blockedByRegime: false,
      dataReady: true,
      reason: 's2',
    };
    const ch = computeConsensusHorizon([sig1, sig2], 'CALL');
    expect(ch.recommendedHorizonId).toBe('5t');
    expect(ch.candidateHorizons).toEqual(['5t', '7t', '10t']);
  });

  it('evaluateAllSpecialists integra todos os 12 especialistas + controle aleatório (13 sinais) e consenso de duração sem erro', () => {
    const ticks: TickData[] = Array.from({ length: 140 }, (_, i) => ({
      epoch: 1_700_000_000 + i,
      price: 100 + Math.sin(i / 5) * 0.5,
    }));
    const candles: CandleData[] = Array.from({ length: 40 }, (_, i) => ({
      epoch: 1_700_000_100 + i * 60,
      open: 100,
      high: 101,
      low: 99,
      close: 100.2,
    }));
    const ev = evaluateAllSpecialists({
      symbol: '1HZ100V',
      ticks,
      candles1m: candles,
    });
    expect(ev.signals.length).toBe(13);
    expect(ev.consensusHorizon).toBeDefined();
  });
});
