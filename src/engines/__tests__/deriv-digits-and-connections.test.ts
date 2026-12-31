import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  authorizeDerivSocketIfNeeded,
  normalizeDerivActiveSymbol,
  resolveDerivDecimalPlaces,
} from '@/features/trading/services/deriv-connection-helper';
import {
  analyzeStakeEfficiency,
  applySettledTradeToCasinoState,
  buildDigitsSessionStudyReport,
  CASINO_STRATEGY_PROFILES,
  computeDigitDistribution,
  computeNextCasinoOrder,
  computeTrailingProfitLockStatus,
  createInitialCasinoSessionState,
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  extractOfficialLastDigit,
  formatDigitsStudyReportCsv,
  formatDigitsStudyReportMarkdown,
  isDerivDigitsEligibleSymbol,
  MIN_DERIV_DIGIT_STAKE_USD,
  previewRecoveryLadder,
  runDigitsMonteCarloSimulation,
  type DigitsCasinoConfig,
  type LiveDigitPayoutMap,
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
    // Garante correções da auditoria: sem loop de re-subscrição, sem vazamento de assinatura por contrato,
    // sem priceTicks em sendBuyOrder, com cache de liquidação, RTT via ping e reconciliação de pendentes
    expect(digits).toContain('livePayoutsRef');
    expect(digits).toContain('settledResultsCacheRef');
    expect(digits).toContain('measureWsPing');
    expect(digits).toContain('reconcilePendingContracts');
    expect(digits).toContain('isDerivDigitsEligibleSymbol');
    expect(digits).toContain('exit_spot_display_value');
    expect(digits).toContain('DIGITEVEN');
    expect(digits).toContain('quotedStake');
    expect(digits).not.toMatch(/\[\s*accountBalance\.currency\s*,\s*livePayouts\s*,\s*makeRequest\s*\]/);
    expect(digits).not.toContain('saveLiveTickForDigits');
    expect(digits).not.toContain('contract_id: contractId, subscribe: 1');
    expect(digits).not.toMatch(/\[\s*accountBalance\.currency\s*,\s*makeRequest\s*,\s*priceTicks/);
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

  it('Amortizado 70% em 2 vitórias calcula risco real de estouro acima de 4 perdas seguidas puras (0,81%) devido a vitórias parciais', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'AMORTIZED_70_SPLIT',
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
    };

    const ladder = previewRecoveryLadder(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS);
    expect(ladder.rows).toHaveLength(4);
    expect(ladder.rows.every((r) => r.winProbPct === 70)).toBe(true);
    // Vitórias parciais alongam o ciclo: risco real de estouro (~1,49%+) é estritamente maior que 0,3^4 = 0,81%
    expect(ladder.naiveConsecutiveBustPct).toBeCloseTo(0.81, 2);
    expect(ladder.bustProbabilityPct).toBeGreaterThan(1.1);
    expect(ladder.bustProbabilityPct).toBeLessThan(3.0);
    expect(ladder.cycleSurvivalPct).toBeLessThan(99.0);
    expect(ladder.cycleSurvivalPct).toBeGreaterThan(97.0);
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
    expect(CASINO_STRATEGY_PROFILES).toHaveLength(6);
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

    // Determinismo exato pela semente e soma exata das 4 saídas possíveis (Meta + Trava 70% + Stop + Timeout)
    expect(simA).toEqual(simB);
    expect(simA.sessions).toBe(1000);
    expect(
      simA.stopWinHitRatePct +
        simA.trailingLockHitRatePct +
        simA.stopLossHitRatePct +
        simA.timeoutRatePct
    ).toBeCloseTo(100, 0);
    expect(simA.trailingLockHitRatePct).toBeGreaterThan(0);
    expect(simA.positiveCloseRatePct).toBeGreaterThanOrEqual(
      simA.stopWinHitRatePct + simA.trailingLockHitRatePct - 0.5
    );
    expect(simA.avgWinRatePct).toBeGreaterThan(55);
    expect(simA.avgWinRatePct).toBeLessThan(76);
    expect(simA.worstDrawdownUsd).toBeLessThanOrEqual(cfg.stopLossUsd + 5);
    expect(simA.cycleSurvivalPct).toBeGreaterThan(96);
  });

  it('filtra apenas ativos compatíveis com contratos de Dígitos da Deriv (rejeita Forex, Cripto, Crash/Boom, Step e Jump)', () => {
    expect(isDerivDigitsEligibleSymbol({ value: '1HZ10V', market: 'synthetic_index', submarket: 'random_index' })).toBe(true);
    expect(isDerivDigitsEligibleSymbol({ value: '1HZ100V', market: 'synthetic_index', submarket: 'random_index' })).toBe(true);
    expect(isDerivDigitsEligibleSymbol({ value: 'R_50', market: 'synthetic_index', submarket: 'random_index' })).toBe(true);
    expect(isDerivDigitsEligibleSymbol({ value: 'RDBEAR', market: 'synthetic_index', submarket: 'random_daily' })).toBe(true);
    expect(isDerivDigitsEligibleSymbol({ value: 'RDBULL', market: 'synthetic_index', submarket: 'random_daily' })).toBe(true);

    expect(isDerivDigitsEligibleSymbol({ value: 'frxEURUSD', market: 'forex', submarket: 'major_pairs' })).toBe(false);
    expect(isDerivDigitsEligibleSymbol({ value: 'cryBTCUSD', market: 'cryptocurrency', submarket: 'non_stable_coin' })).toBe(false);
    expect(isDerivDigitsEligibleSymbol({ value: 'BOOM1000', market: 'synthetic_index', submarket: 'crash_index' })).toBe(false);
    expect(isDerivDigitsEligibleSymbol({ value: 'CRASH300N', market: 'synthetic_index', submarket: 'crash_index' })).toBe(false);
    expect(isDerivDigitsEligibleSymbol({ value: 'stpRNG', market: 'synthetic_index', submarket: 'step_index' })).toBe(false);
    expect(isDerivDigitsEligibleSymbol({ value: 'JD100', market: 'synthetic_index', submarket: 'jump_index' })).toBe(false);
  });

  it('bloqueia ordem quando saldo disponível é insuficiente e evita aposta parcial quebrada na borda do Stop-Loss', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      baseStakeUsd: 0.35,
      stopLossUsd: 1.5,
    };

    // Saldo abaixo do stake mínimo -> bloqueia antes de enviar à corretora
    const initial = createInitialCasinoSessionState();
    const lowBalPlan = computeNextCasinoOrder(initial, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3], 0.2);
    expect(lowBalPlan.shouldTrade).toBe(false);
    expect(lowBalPlan.insufficientBalance).toBe(true);

    // Após perder G0 ($0.35) e G1 ($0.52) = -$0.87, restam $0.63 de Stop-Loss, mas G2 precisa ~$1.06
    // Não deve disparar aposta parcial mutilada -> encerra limpo no STOP_LOSS
    let state = applySettledTradeToCasinoState(
      initial,
      cfg,
      { won: false, stakeUsd: 0.35, profitUsd: -0.35, exitDigit: 9 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    state = applySettledTradeToCasinoState(
      state,
      cfg,
      { won: false, stakeUsd: 0.52, profitUsd: -0.52, exitDigit: 8 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    const g2EdgePlan = computeNextCasinoOrder(state, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3], 100);
    expect(g2EdgePlan.shouldTrade).toBe(false);
    expect(g2EdgePlan.stopTriggered).toBe('STOP_LOSS');
  });

  it('trava o lado (OVER/UNDER) durante a recuperação no modo AUTO_BALANCE e impõe teto rígido de exposição por ciclo', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'AMORTIZED_70_SPLIT',
      direction: 'AUTO_BALANCE',
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
      maxAlternations: 6,
      stopLossUsd: 50,
      onMaxGaleReached: 'PAUSE_SESSION',
    };

    const ladder = previewRecoveryLadder(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS);
    // Perde G0 -> trava lado no ciclo
    let state = applySettledTradeToCasinoState(
      createInitialCasinoSessionState(),
      cfg,
      { won: false, stakeUsd: 0.35, profitUsd: -0.35, exitDigit: 9 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    expect(state.lockedCycleSide).not.toBeNull();
    const locked = state.lockedCycleSide;

    // Mesmo recebendo dígitos extremos opostos, o plano mantém o mesmo contrato durante o ciclo ativo
    const planA = computeNextCasinoOrder(state, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [0, 0, 0, 0, 0, 0], 100);
    const planB = computeNextCasinoOrder(state, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [9, 9, 9, 9, 9, 9], 100);
    expect(planA.contractType).toBe(planB.contractType);
    expect(planA.barrier).toBe(planB.barrier);
    expect(state.lockedCycleSide).toBe(locked);

    // Simula déficit alto próximo ao teto da escada -> computeNextCasinoOrder aciona teto rígido sem ultrapassar exposição
    const nearCapState = {
      ...state,
      cycleStep: 2,
      cycleDebtUsd: Number((ladder.totalMaxExposureUsd - 0.5).toFixed(2)),
    };
    const capPlan = computeNextCasinoOrder(nearCapState, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3], 100);
    expect(capPlan.shouldTrade).toBe(false);
    expect(capPlan.cycleExposureCapped).toBe(true);
    expect(capPlan.stopTriggered).toBe('MAX_GALE_PAUSE');
  });

  it('arma a Trava de Lucro 70% do pico apenas após o gatilho mínimo e encerra no verde antes de Martingale que rompa o piso', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      baseStakeUsd: 0.35,
      stopWinUsd: 3.0,
      stopLossUsd: 8.0,
      trailingProfitLockEnabled: true,
      trailingProfitLockRatio: 0.7,
      trailingProfitActivationPct: 0.4, // 40% de $3.00 = $1.20 (folga de 30% = $0.36 >= $0.35 G0)
    };

    // Com pico de $0.80 (< $1.20), a trava ainda NÃO deve estar armada
    const earlyStatus = computeTrailingProfitLockStatus(
      { sessionPnlUsd: 0.8, peakPnlUsd: 0.8 },
      cfg
    );
    expect(earlyStatus.armed).toBe(false);
    expect(earlyStatus.activationThresholdUsd).toBe(1.2);
    expect(earlyStatus.floorPnlUsd).toBeNull();

    // Ao atingir pico de $1.50, a trava ARMA com piso em 70% = +$1.05 (folga $0.45 >= $0.35 G0)
    let state = createInitialCasinoSessionState();
    state = {
      ...state,
      totalTrades: 11,
      totalWins: 11,
      sessionPnlUsd: 1.5,
      peakPnlUsd: 1.5,
    };
    const armedStatus = computeTrailingProfitLockStatus(state, cfg);
    expect(armedStatus.armed).toBe(true);
    expect(armedStatus.floorPnlUsd).toBe(1.05);
    expect(armedStatus.roomAboveFloorUsd).toBe(0.45);

    // G0 ($0.35) cabe na folga ($0.45) -> permitido!
    const g0Plan = computeNextCasinoOrder(state, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3], 100);
    expect(g0Plan.shouldTrade).toBe(true);
    expect(g0Plan.stakeUsd).toBe(0.35);

    // Perde G0 (-$0.35) -> saldo cai para +$1.15 (ainda acima de +$1.05, folga $0.10)
    // Próximo passo seria G1 ($0.52), que romperia o piso de +$1.05 -> bloqueia e encerra no lucro protegido!
    const afterLoss = applySettledTradeToCasinoState(
      state,
      cfg,
      { won: false, stakeUsd: 0.35, profitUsd: -0.35, exitDigit: 9 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    expect(afterLoss.sessionPnlUsd).toBe(1.15);
    expect(afterLoss.stopReason).toBeNull(); // ainda não cruzou $1.05
    const g1Plan = computeNextCasinoOrder(afterLoss, cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, [1, 2, 3], 100);
    expect(g1Plan.shouldTrade).toBe(false);
    expect(g1Plan.stopTriggered).toBe('TRAILING_PROFIT_LOCK');
  });

  it('Monte Carlo Condicional reflete risco real do estado atual (0% Stop-Loss com trava armada; risco elevado após perdas seguidas)', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      baseStakeUsd: 0.35,
      stopWinUsd: 3.0,
      stopLossUsd: 8.0,
      trailingProfitLockEnabled: true,
      trailingProfitLockRatio: 0.7,
      trailingProfitActivationPct: 0.4,
    };

    const baseline = runDigitsMonteCarloSimulation(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, {
      sessions: 500,
      maxTradesPerSession: 180,
      seed: 777,
    });
    expect(baseline.isConditional).toBe(false);

    // Estado 1: Trava 70% já armada (pico $1.80, piso $1.26) -> 0% de chance de bater Stop-Loss e 100% no verde!
    const lockedGreenState = {
      ...createInitialCasinoSessionState(),
      totalTrades: 13,
      totalWins: 13,
      sessionPnlUsd: 1.8,
      peakPnlUsd: 1.8,
    };
    const mcLocked = runDigitsMonteCarloSimulation(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, {
      sessions: 500,
      maxTradesPerSession: 180,
      seed: 777,
      initialState: lockedGreenState,
    });
    expect(mcLocked.isConditional).toBe(true);
    expect(mcLocked.stopLossHitRatePct).toBe(0);
    expect(mcLocked.positiveCloseRatePct).toBe(100);
    expect(mcLocked.trailingLockHitRatePct + mcLocked.stopWinHitRatePct).toBeCloseTo(100, 0);

    // Estado 2: Sessão prejudicada (já perdeu $5.50 em G2) -> chance de Stop-Loss muito maior que na base
    const impairedState = {
      ...createInitialCasinoSessionState(),
      totalTrades: 5,
      totalLosses: 4,
      totalWins: 1,
      sessionPnlUsd: -5.5,
      peakPnlUsd: 0.14,
      cycleStep: 2,
      cycleDebtUsd: 1.4,
    };
    const mcImpaired = runDigitsMonteCarloSimulation(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, {
      sessions: 500,
      maxTradesPerSession: 180,
      seed: 777,
      initialState: impairedState,
    });
    expect(mcImpaired.isConditional).toBe(true);
    expect(mcImpaired.stopLossHitRatePct).toBeGreaterThan(baseline.stopLossHitRatePct);
    expect(mcImpaired.positiveCloseRatePct).toBeLessThan(baseline.positiveCloseRatePct);
  });

  it('gera relatório completo de estudo da sessão com curva cronológica, métricas financeiras e exportação CSV/Markdown', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'HYBRID_70_TO_50',
      baseStakeUsd: 0.35,
      stopWinUsd: 3.0,
      stopLossUsd: 8.0,
      trailingProfitLockEnabled: true,
      trailingProfitLockRatio: 0.7,
      trailingProfitActivationPct: 0.4,
    };

    let state = createInitialCasinoSessionState();
    state = applySettledTradeToCasinoState(
      state,
      cfg,
      { won: true, stakeUsd: 0.35, profitUsd: 0.14, exitDigit: 3 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    state = applySettledTradeToCasinoState(
      state,
      cfg,
      { won: false, stakeUsd: 0.35, profitUsd: -0.35, exitDigit: 9 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    state = applySettledTradeToCasinoState(
      state,
      cfg,
      { won: true, stakeUsd: 0.52, profitUsd: 0.49, exitDigit: 2 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );

    const mcBase = runDigitsMonteCarloSimulation(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, {
      sessions: 100,
      maxTradesPerSession: 80,
      seed: 101,
    });
    const mcCond = runDigitsMonteCarloSimulation(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS, {
      sessions: 100,
      maxTradesPerSession: 80,
      seed: 101,
      initialState: state,
    });

    // Passa operações fora de ordem (mais recente primeiro, igual ao operationsLog) para validar ordenação cronológica
    const report = buildDigitsSessionStudyReport({
      generatedAtIso: '2026-12-29T18:00:00.000Z',
      accountType: 'demo',
      accountId: 'VRTC99999',
      symbol: '1HZ10V',
      symbolLabel: 'Volatility 10 (1s) Index',
      pipSize: 2,
      config: cfg,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      sessionState: state,
      monteCarloBaseline: mcBase,
      monteCarloConditional: mcCond,
      recentDigits: [1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 3, 9, 2],
      freqWindow: 100,
      telemetry: { confirmedContracts: 3, pendingContracts: 0, wsRttMs: 42, avgWsRttMs: 45 },
      operations: [
        {
          id: 3003,
          accountType: 'demo',
          timestamp: 1700000003000,
          asset: '1HZ10V',
          contractType: 'DIGITUNDER',
          barrier: 5,
          strategy: 'HYBRID_70_TO_50 · G1',
          stakeUsd: 0.52,
          status: 'won',
          profitUsd: 0.49,
          exitQuote: '9850.12',
          exitDigit: 2,
          buyAckMs: 90,
          settlementMs: 1120,
        },
        {
          id: 3002,
          accountType: 'demo',
          timestamp: 1700000002000,
          asset: '1HZ10V',
          contractType: 'DIGITUNDER',
          barrier: 7,
          strategy: 'HYBRID_70_TO_50 · G0',
          stakeUsd: 0.35,
          status: 'lost',
          profitUsd: -0.35,
          exitQuote: '9850.09',
          exitDigit: 9,
          buyAckMs: 110,
          settlementMs: 1180,
        },
        {
          id: 3001,
          accountType: 'demo',
          timestamp: 1700000001000,
          asset: '1HZ10V',
          contractType: 'DIGITUNDER',
          barrier: 7,
          strategy: 'HYBRID_70_TO_50 · G0',
          stakeUsd: 0.35,
          status: 'won',
          profitUsd: 0.14,
          exitQuote: '9850.03',
          exitDigit: 3,
          buyAckMs: 100,
          settlementMs: 1060,
        },
      ],
    });

    expect(report.session.totalStakedUsd).toBe(1.22);
    expect(report.session.grossProfitUsd).toBe(0.63);
    expect(report.session.grossLossUsd).toBe(0.35);
    expect(report.session.profitFactor).toBe(1.8);
    expect(report.session.sessionPnlUsd).toBe(0.28);
    expect(report.executionQuality.avgBuyAckMs).toBe(100);
    expect(report.executionQuality.avgSettlementMs).toBe(1120);
    expect(report.executionQuality.maxSettlementMs).toBe(1180);

    // Curva de patrimônio precisa estar ordenada cronologicamente (#3001 -> #3002 -> #3003)
    expect(report.equityCurve.map((p) => p.contractId)).toEqual(['3001', '3002', '3003']);
    expect(report.equityCurve.map((p) => p.cumulativePnlUsd)).toEqual([0.14, -0.21, 0.28]);
    expect(report.equityCurve[1].drawdownFromPeakUsd).toBe(0.35);

    const csv = formatDigitsStudyReportCsv(report);
    expect(csv).toContain('Relatorio,Deriv Digits — Estudo de Sessao');
    expect(csv).toContain('Trade #,Data/Hora (ISO),Conta,Contrato ID');
    expect(csv).toContain('3001');
    expect(csv).toContain('3003');

    const md = formatDigitsStudyReportMarkdown(report);
    expect(md).toContain('# Relatório de Estudo — Deriv Digits');
    expect(md).toContain('VRTC99999');
    expect(md).toContain('Profit Factor:** 1.80');
    expect(md).toContain('### Desempenho por Etapa do Ciclo');
    expect(md).toContain('| G0 | 2 | 1 | 1 |');
    expect(md).toContain('| G1 | 1 | 1 | 0 |');
    expect(md).toContain('| 1 | #3001 |');
    expect(md).toContain('| 3 | #3003 |');
    expect(report.stepBreakdown).toHaveLength(2);
  });

  it('suporta estratégia Par / Ímpar (EVEN_ODD_50), detecta penalidade de arredondamento em $0,35 e ordena curva por contractId quando timestamp é nulo', () => {
    const payoutsAt35c: LiveDigitPayoutMap = {
      payout70: 0.3429, // $0.35 -> +$0.12 real na Deriv
      payout80: 0.2,
      payout60: 0.6,
      payout50: 0.9429, // $0.35 -> +$0.33 real na Deriv
      payoutEvenOdd: 0.9429,
      quotedStakeUsd: 0.35,
      benchmarkPayout70: 0.39,
      benchmarkPayout80: 0.22,
      benchmarkPayout60: 0.62,
      benchmarkPayout50: 0.953,
      benchmarkPayoutEvenOdd: 0.953,
      source: 'DERIV_LIVE_PROPOSAL',
      updatedAtMs: Date.now(),
    };

    // 1. Detector de arredondamento acusa margem da casa saltando de 2.7% para ~6.0% em 70% a $0.35
    const eff70 = analyzeStakeEfficiency(
      { ...DEFAULT_DIGITS_CASINO_CONFIG, mode: 'HYBRID_70_TO_50', baseStakeUsd: 0.35 },
      payoutsAt35c
    );
    expect(eff70.actualHouseEdgePct).toBeCloseTo(6.0, 1);
    expect(eff70.benchmarkHouseEdgePct).toBeCloseTo(2.7, 1);
    expect(eff70.roundingPenaltyPct).toBeGreaterThan(3.0);
    expect(eff70.hasSignificantRoundingPenalty).toBe(true);
    expect(eff70.recommendedMinStakeUsd).toBe(1.0);

    // 2. Par / Ímpar em $0.35 sofre muito menos com arredondamento (~2.86% vs 2.35%)
    const evenOddCfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'EVEN_ODD_50',
      direction: 'UNDER_7', // mapeia para DIGITEVEN (Par)
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
      stopWinUsd: 3.0,
      stopLossUsd: 8.0,
    };
    const effEven = analyzeStakeEfficiency(evenOddCfg, payoutsAt35c);
    expect(effEven.actualHouseEdgePct).toBeLessThan(3.0);
    expect(effEven.hasSignificantRoundingPenalty).toBe(false);

    const evenLadder = previewRecoveryLadder(evenOddCfg, payoutsAt35c);
    expect(evenLadder.rows[0].contractType).toBe('DIGITEVEN');
    expect(evenLadder.rows[0].winProbPct).toBe(50);
    expect(evenLadder.cycleSurvivalPct).toBe(93.75);

    const oddPlan = computeNextCasinoOrder(
      createInitialCasinoSessionState(),
      { ...evenOddCfg, direction: 'OVER_2' },
      payoutsAt35c,
      [2, 4, 6, 8, 0]
    );
    expect(oddPlan.contractType).toBe('DIGITODD');
    expect(oddPlan.winDigits).toEqual([1, 3, 5, 7, 9]);

    const mcEven = runDigitsMonteCarloSimulation(evenOddCfg, payoutsAt35c, {
      sessions: 300,
      maxTradesPerSession: 150,
      seed: 999,
    });
    expect(mcEven.trailingLockArmedRatePct).toBeGreaterThanOrEqual(0);
    expect(mcEven.trailingLockArmedRatePct).toBeLessThanOrEqual(100);
    expect(mcEven.p90PeakPnlUsd).toBeGreaterThanOrEqual(mcEven.p75PeakPnlUsd);

    // 3. Regressão Bug 1: mesmo com timestamp null e entrada mais-recente-primeiro, ordena por contractId crescente
    const reportNullTs = buildDigitsSessionStudyReport({
      accountType: 'demo',
      symbol: '1HZ10V',
      pipSize: 2,
      config: evenOddCfg,
      payouts: payoutsAt35c,
      sessionState: createInitialCasinoSessionState(),
      monteCarloBaseline: mcEven,
      monteCarloConditional: mcEven,
      recentDigits: [0, 1, 2, 3, 4],
      freqWindow: 100,
      operations: [
        {
          id: 25575946999,
          accountType: 'demo',
          timestamp: null,
          asset: '1HZ10V',
          contractType: 'DIGITEVEN',
          strategy: 'EVEN_ODD_50 · G0',
          stakeUsd: 0.35,
          status: 'lost',
          profitUsd: -0.35,
          exitQuote: '1000.01',
          exitDigit: 1,
          buyAckMs: 250,
          settlementMs: 2100,
        },
        {
          id: 25574535219,
          accountType: 'demo',
          timestamp: null,
          asset: '1HZ10V',
          contractType: 'DIGITEVEN',
          strategy: 'EVEN_ODD_50 · G0',
          stakeUsd: 0.35,
          status: 'won',
          profitUsd: 0.33,
          exitQuote: '1000.04',
          exitDigit: 4,
          buyAckMs: 220,
          settlementMs: 1900,
        },
      ],
    });
    expect(reportNullTs.equityCurve.map((p) => p.contractId)).toEqual([
      '25574535219',
      '25575946999',
    ]);
    expect(reportNullTs.equityCurve.map((p) => p.cumulativePnlUsd)).toEqual([0.33, -0.02]);
  });

  it('marca degraus bloqueados pelo Stop-Loss no Clássico 70% (G3 ~$16 nunca enviado com Stop-Loss $8)', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      mode: 'CLASSIC_70_TURBO',
      baseStakeUsd: 0.35,
      maxMartingaleSteps: 3,
      stopLossUsd: 8.0,
    };

    const ladder = previewRecoveryLadder(cfg, DEFAULT_LIVE_DIGIT_PAYOUTS);
    expect(ladder.hasStopLossBlockedSteps).toBe(true);
    expect(ladder.rows[0].blockedByStopLoss).toBe(false);
    expect(ladder.rows[1].blockedByStopLoss).toBe(false);
    expect(ladder.rows[2].blockedByStopLoss).toBe(false);
    expect(ladder.rows[3].blockedByStopLoss).toBe(true);
    expect(ladder.effectiveMaxReachableStep).toBe(2);
    expect(ladder.effectiveMaxExposureUsd).toBeLessThanOrEqual(8.0);
  });

  it('Monte Carlo expõe valor esperado (EV), IC 95%, volume médio apostado e CVaR 5% consistentes', () => {
    const mc = runDigitsMonteCarloSimulation(
      {
        ...DEFAULT_DIGITS_CASINO_CONFIG,
        mode: 'HYBRID_70_TO_50',
        baseStakeUsd: 0.35,
        stopWinUsd: 3.0,
        stopLossUsd: 8.0,
      },
      DEFAULT_LIVE_DIGIT_PAYOUTS,
      { sessions: 1000, maxTradesPerSession: 180, seed: 20261230 }
    );

    expect(mc.avgVolumeStakedUsd).toBeGreaterThan(5);
    expect(mc.evCi95LowUsd).toBeLessThanOrEqual(mc.expectedValueUsd);
    expect(mc.evCi95HighUsd).toBeGreaterThanOrEqual(mc.expectedValueUsd);
    expect(mc.positiveCloseCi95LowPct).toBeLessThanOrEqual(mc.positiveCloseRatePct);
    expect(mc.positiveCloseCi95HighPct).toBeGreaterThanOrEqual(mc.positiveCloseRatePct);
    // CVaR 5% (média dos piores 5%) deve ser <= P10 e negativo
    expect(mc.cvar5Usd).toBeLessThanOrEqual(mc.p10PnlUsd + 0.01);
    expect(mc.cvar5Usd).toBeLessThan(0);
    // Em jogo de margem da casa negativa, o EV médio e ROI sobre volume tendem a ser negativos
    expect(mc.expectedRoiOnVolumePct).toBeLessThan(0);
  });

  it('applySettledTradeToCasinoState é estritamente idempotente por contractId (nunca aplica duas vezes)', () => {
    const cfg: DigitsCasinoConfig = {
      ...DEFAULT_DIGITS_CASINO_CONFIG,
      stopLossUsd: 2.0,
    };
    const s0 = createInitialCasinoSessionState();
    const s1 = applySettledTradeToCasinoState(
      s0,
      cfg,
      { won: false, stakeUsd: 1.0, profitUsd: -1.0, exitDigit: 9, contractId: 777001 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    expect(s1.totalTrades).toBe(1);
    expect(s1.sessionPnlUsd).toBe(-1.0);
    expect(s1.cycleDebtUsd).toBe(1.0);
    expect(s1.appliedContractIds).toEqual([777001]);

    // Reaplicar o mesmo contractId deve devolver o estado idêntico sem alterar PnL nem contadores
    const s1Dup = applySettledTradeToCasinoState(
      s1,
      cfg,
      { won: false, stakeUsd: 1.0, profitUsd: -1.0, exitDigit: 9, contractId: 777001 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    expect(s1Dup).toBe(s1);
    expect(s1Dup.totalTrades).toBe(1);
    expect(s1Dup.sessionPnlUsd).toBe(-1.0);

    // Novo contrato diferente aplica normalmente e dispara STOP_LOSS
    const s2 = applySettledTradeToCasinoState(
      s1Dup,
      cfg,
      { won: false, stakeUsd: 1.1, profitUsd: -1.1, exitDigit: 8, contractId: 777002 },
      DEFAULT_LIVE_DIGIT_PAYOUTS
    );
    expect(s2.totalTrades).toBe(2);
    expect(s2.sessionPnlUsd).toBe(-2.1);
    expect(s2.stopReason).toBe('STOP_LOSS');
    expect(s2.appliedContractIds).toEqual([777001, 777002]);
  });
});

