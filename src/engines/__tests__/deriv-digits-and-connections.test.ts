import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  authorizeDerivSocketIfNeeded,
  normalizeDerivActiveSymbol,
  resolveDerivDecimalPlaces,
} from '@/features/trading/services/deriv-connection-helper';
import {
  applySettledTradeToCasinoState,
  CASINO_STRATEGY_PROFILES,
  computeDigitDistribution,
  computeNextCasinoOrder,
  createInitialCasinoSessionState,
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  extractOfficialLastDigit,
  MIN_DERIV_DIGIT_STAKE_USD,
  previewRecoveryLadder,
  runDigitsMonteCarloSimulation,
  type DigitsCasinoConfig,
} from '@/engines/deriv-digits-casino-engine';

describe('Deriv Connection Helper & Wiring (V1, V3, Digits)', () => {
  it('converte corretamente pip decimal (0.01/0.001/0.0001) e pip_size inteiro em casas decimais', () => {
    expect(resolveDerivDecimalPlaces(undefined, 0.01)).toBe(2);
    expect(resolveDerivDecimalPlaces(undefined, 0.001)).toBe(3);
    expect(resolveDerivDecimalPlaces(undefined, 0.0001)).toBe(4);
    expect(resolveDerivDecimalPlaces(3, 0.001)).toBe(3);
    expect(resolveDerivDecimalPlaces(2, undefined)).toBe(2);
    expect(resolveDerivDecimalPlaces(undefined, undefined)).toBe(2);
  });

  it('normaliza active_symbols tanto no formato OTP (underlying_symbol) quanto no clássico (symbol)', () => {
    const otpItem = normalizeDerivActiveSymbol({
      underlying_symbol: '1HZ100V',
      underlying_symbol_name: 'Volatility 100 (1s) Index',
      exchange_is_open: 1,
      market: 'synthetic_index',
      submarket: 'random_index',
      pip_size: 2,
      min_contract_duration: '1t',
    });
    expect(otpItem).toEqual({
      value: '1HZ100V',
      label: 'Volatility 100 (1s) Index',
      marketIsOpen: true,
      submarket: 'random_index',
      market: 'synthetic_index',
      minDuration: '1t',
      pip: 2,
    });

    const classicItem = normalizeDerivActiveSymbol({
      symbol: 'R_10',
      display_name: 'Volatility 10 Index',
      exchange_is_open: 1,
      market: 'synthetic_index',
      submarket: 'basket_index',
      pip: 0.001,
    });
    expect(classicItem).toEqual({
      value: 'R_10',
      label: 'Volatility 10 Index',
      marketIsOpen: true,
      submarket: 'basket_index',
      market: 'basket_index',
      minDuration: '5t',
      pip: 3,
    });

    expect(normalizeDerivActiveSymbol(null)).toBeNull();
    expect(normalizeDerivActiveSymbol({})).toBeNull();
  });

  it('pula authorize em túneis OTP ou tokens pat_ e envia authorize apenas em tokens clássicos', async () => {
    const sent: any[] = [];
    const mockRequest = async (req: any) => {
      sent.push(req);
      return { authorize: { loginid: 'VRTC12345' } };
    };

    const resOtp = await authorizeDerivSocketIfNeeded(mockRequest, 'legacyToken123', 'otp');
    expect(resOtp).toEqual({ ok: true, viaOtp: true });
    expect(sent).toHaveLength(0);

    const resPat = await authorizeDerivSocketIfNeeded(mockRequest, 'pat_secret_123', 'classic');
    expect(resPat).toEqual({ ok: true, viaOtp: true });
    expect(sent).toHaveLength(0);

    const resClassic = await authorizeDerivSocketIfNeeded(mockRequest, 'classicToken123', 'classic');
    expect(resClassic).toEqual({ ok: true, viaOtp: false, loginid: 'VRTC12345' });
    expect(sent).toEqual([{ authorize: 'classicToken123' }]);

    const resUnknown = await authorizeDerivSocketIfNeeded(
      async () => ({ error: { message: 'no recognized method in request' } }),
      'classicToken123',
      'classic'
    );
    expect(resUnknown).toEqual({ ok: true, viaOtp: true });
  });

  it('garante que V1, V3 e Digits usam normalização OTP, activeSymbolRef e underlying_symbol', () => {
    const root = process.cwd();
    const v1 = fs.readFileSync(
      path.join(root, 'src/features/trading/hooks/use-deriv-api-v1.tsx'),
      'utf8'
    );
    const v3 = fs.readFileSync(
      path.join(root, 'src/features/trading/hooks/use-deriv-api-v3.tsx'),
      'utf8'
    );
    const digits = fs.readFileSync(
      path.join(root, 'src/features/trading/hooks/use-deriv-api-digits.tsx'),
      'utf8'
    );

    for (const src of [v1, v3]) {
      expect(src).toContain('normalizeDerivActiveSymbol');
      expect(src).toContain('activeSymbolRef');
      expect(src).toContain('otpResult.authMode');
      expect(src).toContain('underlying_symbol');
    }

    expect(digits).toContain('extractOfficialLastDigit');
    expect(digits).toContain('resolveDerivDecimalPlaces');
    expect(digits).toContain('executeAndAwaitDigitTrade');
    expect(digits).toContain('proposal_open_contract');
    expect(digits).toContain('underlying_symbol');
    // Garante que refreshLivePayouts usa refs estáveis e não causa loop infinito de re-subscrição
    expect(digits).toContain('livePayoutsRef');
    expect(digits).not.toMatch(/\[\s*accountBalance\.currency\s*,\s*livePayouts\s*,\s*makeRequest\s*\]/);
  });
});

describe('Deriv Digits Casino Engine — Extração Oficial & Recuperação Inteligente', () => {
  it('preserva zeros finais na extração do último dígito oficial da Deriv', () => {
    expect(extractOfficialLastDigit(1234.5, 2)).toEqual({ quoteStr: '1234.50', lastDigit: 0 });
    expect(extractOfficialLastDigit('1234.50', 2)).toEqual({ quoteStr: '1234.50', lastDigit: 0 });
    expect(extractOfficialLastDigit('100.000', 3)).toEqual({ quoteStr: '100.000', lastDigit: 0 });
    expect(extractOfficialLastDigit(998.47, 2)).toEqual({ quoteStr: '998.47', lastDigit: 7 });
    expect(extractOfficialLastDigit(500, 2)).toEqual({ quoteStr: '500.00', lastDigit: 0 });
    expect(extractOfficialLastDigit('6543.2109', 4)).toEqual({ quoteStr: '6543.2109', lastDigit: 9 });
  });

  it('calcula distribuição real 0–9 na janela recente', () => {
    const sample = [0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 0, 0, 0, 1, 2, 3, 4, 5];
    const dist = computeDigitDistribution(sample, 20);
    expect(dist).toHaveLength(10);
    expect(dist[0].count).toBe(6);
    expect(dist[0].pct).toBe(30);
    expect(dist[0].isHot).toBe(true);
    const totalCount = dist.reduce((acc, item) => acc + item.count, 0);
    expect(totalCount).toBe(20);
  });

  it('Híbrido 70% -> 50% mantém exposição em 4 passos abaixo de US$ 5,00 a partir de US$ 0,35', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      baseStakeUsd: MIN_DERIV_DIGIT_STAKE_USD,
      maxMartingaleSteps: 3,
    };

    const ladder = previewRecoveryLadder(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS);
    expect(ladder.rows).toHaveLength(4);
    expect(ladder.rows[0].stakeUsd).toBe(0.35);
    expect(ladder.rows[0].winProbPct).toBe(70);
    expect(ladder.rows[1].winProbPct).toBe(50);
    expect(ladder.rows[2].winProbPct).toBe(50);
    expect(ladder.rows[3].winProbPct).toBe(50);

    // Exposição total em 4 passos (G0+G1+G2+G3) deve ser radicalmente menor que o clássico 70%
    expect(ladder.totalMaxExposureUsd).toBeLessThan(5.0);
    expect(ladder.cycleSurvivalPct).toBeGreaterThanOrEqual(96.2);

    // Cada passo de recuperação precisa fechar no lucro líquido positivo se vencer
    for (const row of ladder.rows) {
      expect(row.netProfitIfWinUsd).toBeGreaterThan(0);
      expect(row.remainingDebtIfWinUsd).toBe(0);
    }
  });

  it('Amortizado 70% em 2 vitórias atinge >99% de sobrevivência em 3 martingales com risco enxuto', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'AMORTIZED_70_SPLIT',
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
    };

    const ladder = previewRecoveryLadder(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS);
    expect(ladder.rows).toHaveLength(4);
    expect(ladder.rows.every((r) => r.winProbPct === 70)).toBe(true);
    expect(ladder.cycleSurvivalPct).toBeGreaterThan(99.1);
    expect(ladder.totalMaxExposureUsd).toBeLessThan(8.0);

    // Compara exposição com o clássico 70% turbo (muito mais caro)
    const classic = previewRecoveryLadder(
      { ...cfg, mode: 'CLASSIC_70_TURBO' },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    expect(ladder.totalMaxExposureUsd).toBeLessThan(classic.totalMaxExposureUsd * 0.35);
  });

  it('Sniper 80% -> 60% inicia com 80% de probabilidade e recupera com 60% acima de 98.5% de sobrevivência', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'SNIPER_80_TO_60',
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
    };

    const ladder = previewRecoveryLadder(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS);
    expect(ladder.rows[0].winProbPct).toBe(80);
    expect(ladder.rows[1].winProbPct).toBe(60);
    expect(ladder.cycleSurvivalPct).toBeGreaterThan(98.5);
    expect(CASINO_STRATEGY_PROFILES).toHaveLength(4);
  });

  it('respeita estritamente o teto de 3 martingales (RESET_CYCLE e PAUSE_SESSION)', () => {
    const resetCfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
      stopLossUsd: 50,
      onMaxGaleReached: 'RESET_CYCLE',
    };

    let state = createInitialCasinoSessionState();
    for (let step = 0; step <= 3; step += 1) {
      const plan = computeNextCasinoOrder(state, resetCfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3]);
      expect(plan.shouldTrade).toBe(true);
      expect(plan.stepIndex).toBe(step);
      state = applySettledTradeToCasinoState(
        state,
        resetCfg,
        { won: false, stakeUsd: plan.stakeUsd, profitUsd: -plan.stakeUsd, exitDigit: 9 },
        DEFAULT_LIVE_DIGIT_PAYOUTS
      );
    }

    expect(state.bustedCycles).toBe(1);
    expect(state.cycleStep).toBe(0);
    expect(state.cycleDebtUsd).toBe(0);
    expect(state.stopReason).toBeNull();

    // No modo PAUSE_SESSION deve pausar automaticamente ao estourar G3
    const pauseCfg: DigitsCasinoConfig = { ...resetCfg, onMaxGaleReached: 'PAUSE_SESSION' };
    let pauseState = createInitialCasinoSessionState();
    for (let step = 0; step <= 3; step += 1) {
      const plan = computeNextCasinoOrder(pauseState, pauseCfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3]);
      pauseState = applySettledTradeToCasinoState(
        pauseState,
        pauseCfg,
        { won: false, stakeUsd: plan.stakeUsd, profitUsd: -plan.stakeUsd, exitDigit: 9 },
        DEFAULT_LIVE_DIGIT_PAYOUTS
      );
    }
    expect(pauseState.stopReason).toBe('MAX_GALE_PAUSE');
  });

  it('aciona a trava de alternância após 3 transições W/L dentro do ciclo sem liquidar o déficit', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'AMORTIZED_70_SPLIT',
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
      maxAlternations: 3,
      stopLossUsd: 50,
      onMaxGaleReached: 'PAUSE_SESSION',
    };

    let state = createInitialCasinoSessionState();
    // 2 derrotas criam déficit grande o bastante para uma vitória amortizada ser parcial
    for (let i = 0; i < 2; i += 1) {
      const plan = computeNextCasinoOrder(state, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3]);
      state = applySettledTradeToCasinoState(
        state,
        cfg,
        { won: false, stakeUsd: plan.stakeUsd, profitUsd: -plan.stakeUsd, exitDigit: 9 },
        DEFAULT_LIVE_DIGIT_PAYOUTS
      );
    }
    expect(state.cycleDebtUsd).toBeGreaterThan(0.5);

    // Simula alternâncias parciais: W (alt 1) -> L (alt 2) -> W (alt 3 -> dispara trava!)
    const altSequence: Array<{ won: boolean; profit: number }> = [
      { won: true, profit: 0.15 },
      { won: false, profit: -0.35 },
      { won: true, profit: 0.15 },
    ];
    for (const item of altSequence) {
      state = applySettledTradeToCasinoState(
        state,
        cfg,
        { won: item.won, stakeUsd: 0.35, profitUsd: item.profit, exitDigit: item.won ? 3 : 9 },
        DEFAULT_LIVE_DIGIT_PAYOUTS
      );
    }

    expect(state.alternationStops).toBe(1);
    expect(state.stopReason).toBe('MAX_ALTERNATION_PAUSE');
    expect(state.cycleStep).toBe(0);
    expect(state.cycleDebtUsd).toBe(0);
  });

  it('respeita Stop-Win, Stop-Loss e jamais arrisca stake acima do orçamento restante do Stop-Loss', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      baseStakeUsd: 0.35,
      stopWinUsd: 0.5,
      stopLossUsd: 1.0,
    };

    // Stop-Win atingido
    let winState = createInitialCasinoSessionState();
    winState = applySettledTradeToCasinoState(
      winState,
      cfg,
      { won: true, stakeUsd: 0.35, profitUsd: 0.55, exitDigit: 2 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    expect(winState.stopReason).toBe('STOP_WIN');
    const planAfterWin = computeNextCasinoOrder(winState, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2]);
    expect(planAfterWin.shouldTrade).toBe(false);
    expect(planAfterWin.stopTriggered).toBe('STOP_WIN');

    // Orçamento restante de Stop-Loss bloqueia stake maior que o saldo permitido
    let nearLossState = createInitialCasinoSessionState();
    nearLossState = applySettledTradeToCasinoState(
      nearLossState,
      cfg,
      { won: false, stakeUsd: 0.75, profitUsd: -0.75, exitDigit: 9 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    // Restam apenas $0.25 de orçamento (< $0.35 stake mínimo) -> bloqueia entrada!
    const planNearStop = computeNextCasinoOrder(
      nearLossState,
      cfg,
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      [1, 2]
    );
    expect(planNearStop.shouldTrade).toBe(false);
    expect(planNearStop.stopTriggered).toBe('STOP_LOSS');
  });

  it('respeita o filtro virtual de dígitos fora da zona apenas em G0 e executa recuperação imediata', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      direction: 'UNDER_7', // zona de perda = 7, 8, 9
      virtualOppositeFilter: 2,
    };

    const g0State = createInitialCasinoSessionState();
    // Últimos 2 dígitos foram 3, 8 -> apenas 1 fora da zona -> aguarda
    const waitPlan = computeNextCasinoOrder(g0State, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 3, 8]);
    expect(waitPlan.shouldTrade).toBe(false);

    // Últimos 2 dígitos foram 8, 9 -> 2 fora da zona -> libera G0
    const goPlan = computeNextCasinoOrder(g0State, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 8, 9]);
    expect(goPlan.shouldTrade).toBe(true);

    // Em G1 (recuperação), executa imediatamente sem esperar filtro virtual
    const g1State = applySettledTradeToCasinoState(
      g0State,
      cfg,
      { won: false, stakeUsd: 0.35, profitUsd: -0.35, exitDigit: 9 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    const recoveryPlan = computeNextCasinoOrder(g1State, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3]);
    expect(recoveryPlan.shouldTrade).toBe(true);
    expect(recoveryPlan.stepIndex).toBe(1);
  });

  it('executa simulação Monte Carlo determinística em 1.000 sessões com dígitos aleatórios', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
      maxAlternations: 3,
      stopWinUsd: 3.0,
      stopLossUsd: 8.0,
    };

    const simA = runDigitsMonteCarloSimulation(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, {
      sessions: 1000,
      maxTradesPerSession: 200,
      seed: 424242,
    });
    const simB = runDigitsMonteCarloSimulation(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, {
      sessions: 1000,
      maxTradesPerSession: 200,
      seed: 424242,
    });

    // Determinismo exato pela semente
    expect(simA).toEqual(simB);
    expect(simA.sessions).toBe(1000);
    expect(simA.stopWinHitRatePct + simA.stopLossHitRatePct + simA.timeoutRatePct).toBeCloseTo(
      100,
      0
    );
    expect(simA.avgWinRatePct).toBeGreaterThan(55);
    expect(simA.avgWinRatePct).toBeLessThan(76);
    expect(simA.worstDrawdownUsd).toBeLessThanOrEqual(cfg.stopLossUsd + 5);
    expect(simA.cycleSurvivalPct).toBeGreaterThan(96);
  });
});
