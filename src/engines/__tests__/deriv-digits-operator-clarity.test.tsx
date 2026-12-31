import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  applySettledTradeToCasinoState,
  computeSignalEconomics,
  createInitialCasinoSessionState,
} from '../deriv-digits-casino-engine';
import {
  analyzeMultiHorizonDigits,
  computeForensicRandomnessBattery,
  createInitialArenaScoreboard,
  evaluateAdaptiveHistorianPulse,
  evaluateHistorianArenaRound,
  evaluateShadowVsChance,
  runHistorianAudit,
  updateArenaScoreboardWithTick,
} from '../deriv-digits-historian-engine';
import { DigitsHistorianPanel } from '@/features/trading/components/deriv-trader/DigitsHistorianPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('FASE 6 — Clareza para o Operador (Economia do Sinal, Custo Esperado, Sombra vs Acaso e Testes Individuais)', () => {
  it('calcula probabilidade teórica, payout ao vivo, EV em USD e margem da casa com precisão', () => {
    const evenEcon = computeSignalEconomics({
      contractType: 'DIGITEVEN',
      stakeUsd: 2.0,
      payouts: { ...DEFAULT_LIVE_DIGIT_PAYOUTS, payoutEvenOdd: 0.95 },
    });
    expect(evenEcon.winProbPct).toBe(50);
    expect(evenEcon.payoutPct).toBe(95);
    expect(evenEcon.houseEdgePct).toBeCloseTo(2.5, 2);
    expect(evenEcon.evUsd).toBeCloseTo(-0.05, 4);
    expect(evenEcon.expectedCostUsd).toBeCloseTo(0.05, 4);

    const diffEcon = computeSignalEconomics({
      contractType: 'DIGITDIFF',
      barrier: 7,
      stakeUsd: 1.0,
      payouts: { ...DEFAULT_LIVE_DIGIT_PAYOUTS, payoutDiff: 0.09 },
    });
    expect(diffEcon.winProbPct).toBe(90);
    expect(diffEcon.payoutPct).toBe(9);
    expect(diffEcon.houseEdgePct).toBeCloseTo(1.9, 2);
    expect(diffEcon.evUsd).toBeCloseTo(-0.019, 4);
  });

  it('acumula o custo esperado da sessão em USD a cada operação liquidada', () => {
    const payouts = {
      ...DEFAULT_LIVE_DIGIT_PAYOUTS,
      payoutEvenOdd: 0.95, // 2.5% house edge
      payoutDiff: 0.09, // 1.9% house edge
    };
    let state = createInitialCasinoSessionState();
    expect(state.expectedSessionCostUsd).toBe(0);

    // Operação 1: $2.00 em DIGITEVEN -> custo esperado = $0.05
    state = applySettledTradeToCasinoState(
      state,
      DEFAULT_DIGITS_CASINO_CONFIG,
      {
        won: true,
        stakeUsd: 2.0,
        profitUsd: 1.9,
        exitDigit: 2,
        contractId: 101,
        contractType: 'DIGITEVEN',
        expectedPayoutRatio: 0.95,
      },
      payouts
    );
    expect(state.expectedSessionCostUsd).toBeCloseTo(0.05, 4);

    // Operação 2: $1.00 em DIGITDIFF 5 -> custo esperado = $0.019; acumulado = $0.069
    state = applySettledTradeToCasinoState(
      state,
      DEFAULT_DIGITS_CASINO_CONFIG,
      {
        won: false,
        stakeUsd: 1.0,
        profitUsd: -1.0,
        exitDigit: 5,
        contractId: 102,
        contractType: 'DIGITDIFF',
        barrier: 5,
        expectedPayoutRatio: 0.09,
      },
      payouts
    );
    expect(state.expectedSessionCostUsd).toBeCloseTo(0.069, 4);
  });

  it('compara acertos em sombra com o esperado pelo acaso e calcula IC 95% Poisson-binomial', () => {
    let sb = createInitialArenaScoreboard();
    for (let i = 0; i < 20; i += 1) {
      const digit = i % 2 === 0 ? 2 : 3;
      sb = updateArenaScoreboardWithTick(
        sb,
        digit,
        1700000000 + i,
        DEFAULT_LIVE_DIGIT_PAYOUTS,
        {
          ADAPTIVE_PULSE_DEMO: {
            contractType: 'DIGITEVEN',
            contractLabel: 'Par (DIGITEVEN)',
            reason: 'Teste sombra',
            bucket: 'EVEN_ODD',
          },
        }
      );
    }

    const cmp = evaluateShadowVsChance(sb.byProfile.ADAPTIVE_PULSE_DEMO);
    expect(cmp.totalEvaluated).toBe(19);
    expect(cmp.expectedWinRatePct).toBeCloseTo(50.0, 1);
    expect(cmp.expectedHits).toBeCloseTo(9.5, 1);
    expect(cmp.chanceCi95LowHits).toBeLessThan(cmp.expectedHits);
    expect(cmp.chanceCi95HighHits).toBeGreaterThan(cmp.expectedHits);
    expect(cmp.withinChance95).toBe(true);
  });

  it('DigitsHistorianPanel exibe Selecionado para teste, rotula pontuação como heurística e substitui índice único por testes individuais com p-valor', async () => {
    const digits = Array.from({ length: 1200 }, (_, i) => (i * 7 + 3) % 10);
    const ticks = digits.map((d, i) => ({ epoch: 1700000000 + i, lastDigit: d }));
    const auditReport = runHistorianAudit({
      symbol: '1HZ10V',
      ticks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      minHoldoutTrades: 30,
    });
    const multiHorizon = analyzeMultiHorizonDigits(digits.slice(-200), 6);
    const adaptivePulse = evaluateAdaptiveHistorianPulse({
      recentDigits: digits.slice(-200),
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      multiHorizon,
      sensitivity: 'ACTIVE',
      enabledBuckets: ['EVEN_ODD', 'OU_50', 'OU_70', 'DIFF'],
    });
    const scoreboard = createInitialArenaScoreboard();
    const arenaDecision = evaluateHistorianArenaRound({
      recentDigits: digits.slice(-200),
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      accountType: 'demo',
      auditReport,
      multiHorizon,
      scoreboard,
    });

    const diag = computeForensicRandomnessBattery(digits);
    expect(diag.chiSquarePValue).toBeGreaterThanOrEqual(0);
    expect(diag.markovPValue).toBeGreaterThanOrEqual(0);
    expect(diag.runsPValue).toBeGreaterThanOrEqual(0);
    expect(diag.serialRepeatPValue).toBeGreaterThanOrEqual(0);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <DigitsHistorianPanel
          activeSymbol="1HZ10V"
          accountType="demo"
          isConnected={true}
          isAutopilotOn={false}
          config={{ ...DEFAULT_DIGITS_CASINO_CONFIG, mode: 'HISTORIADORA_25' }}
          livePayouts={DEFAULT_LIVE_DIGIT_PAYOUTS}
          multiHorizon={multiHorizon}
          adaptivePulse={adaptivePulse}
          arenaDecision={arenaDecision}
          arenaScoreboard={scoreboard}
          auditReport={auditReport}
          controlResult={null}
          autoCalibrationStatus="ready"
          autoCalibrationProgress={null}
          lastFromCache={false}
          historianInput={{
            gateOpen: true,
            gateMessage: '',
            liveSignal: arenaDecision.liveSignal,
            accountType: 'demo',
          }}
          onTriggerRecalibration={vi.fn()}
          onRunControlTest={vi.fn()}
          onUpdateHistorianConfig={vi.fn()}
          onNotify={vi.fn()}
        />
      );
    });

    const radarText = container.textContent || '';
    expect(radarText).toContain('Selecionado para teste');
    expect(radarText).not.toContain('Campeão da Rodada');
    expect(radarText).toContain('heurística, não é probabilidade');
    expect(radarText).toContain('Prob. teórica');
    expect(radarText).toContain('Payout ao vivo');
    expect(radarText).toContain('EV');
    expect(radarText).toContain('Margem');

    const auditTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      (b.textContent || '').includes('Auditoria Forense')
    );
    expect(auditTabBtn).toBeDefined();

    await act(async () => {
      auditTabBtn!.click();
    });

    const auditText = container.textContent || '';
    expect(auditText).not.toContain('Índice Aleatoriedade');
    expect(auditText).toContain('Uniformidade χ²(9)');
    expect(auditText).toContain('Markov 10×10 χ²(81)');
    expect(auditText).toContain('Teste de Runs (Par/Ímpar)');
    expect(auditText).toContain('Repetições Seriais');
    expect(auditText).toContain('p = ');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
