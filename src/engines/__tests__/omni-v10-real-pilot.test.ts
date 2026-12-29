import { describe, expect, it } from 'vitest';
import {
  applyGovernedConfigChange,
  createInitialAdaptiveGovernanceState,
  DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL,
  evaluateRealModeGate,
  validateOrderExecutionGate,
} from '@/engines/omni-v10-governance';
import {
  DEFAULT_OMNI_V10_RISK_CONFIG,
  MAX_ALLOWED_COST_TO_STOP_RATIO,
  OMNI_V10_BANKROLL_PRESETS,
} from '@/engines/omni-v10-quant-engine';
import {
  createDefaultRealPilotState,
  DEFAULT_REAL_PILOT_CONFIG,
  evaluateRealPilotGate,
  loadPersistedRealPilotState,
  REAL_PILOT_MAX_CUMULATIVE_LOSS_USD,
  REAL_PILOT_MAX_TRADES,
  REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES,
  recordDemoAutoClosedTrade,
  recordDemoAutoExecutionError,
  recordRealPilotClosedTrade,
  savePersistedRealPilotState,
  updateRealPilotConfig,
  validateRealPilotOrder,
  type RealPilotStorageLike,
} from '@/engines/omni-v10-real-pilot';
import {
  buildRiskAccountKey,
  getUtcDayKey,
  loadPersistedRiskState,
  savePersistedRiskState,
} from '@/engines/omni-v10-risk-persistence';

function createMemoryStorage(): RealPilotStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function buildUnlockedPilotState(storage: RealPilotStorageLike) {
  let state = createDefaultRealPilotState(1_700_000_000_000);
  for (let i = 1; i <= REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES; i += 1) {
    state = recordDemoAutoClosedTrade(
      state,
      {
        id: `demo-auto-${i}`,
        mode: 'DERIV_API_DEMO',
        strategyAtEntry: i % 2 === 0 ? 'TREND_KALMAN_BREAKOUT' : 'MEAN_REV_KELTNER_OU',
        dataSource: 'DERIV_WS',
      },
      storage,
      1_700_000_000_000 + i * 60_000
    );
  }
  return state;
}

describe('Modo Piloto Real (DERIV_API_REAL_PILOT) — limites, pré-requisitos e persistência', () => {
  it('inicia com padrão US$ 1, 1 posição simultânea e bloqueado até 30 trades AUTOMÁTICOS em Demo sem erro', () => {
    const storage = createMemoryStorage();
    let state = createDefaultRealPilotState();

    expect(state.config).toEqual(DEFAULT_REAL_PILOT_CONFIG);
    expect(state.config.stakeUsd).toBe(1);
    expect(state.config.maxConcurrentPositions).toBe(1);

    // Trades manuais em Demo, trades Paper e FALLBACK_SIM NÃO contam
    for (let i = 1; i <= 40; i += 1) {
      state = recordDemoAutoClosedTrade(
        state,
        {
          id: `manual-demo-${i}`,
          mode: 'DERIV_API_DEMO',
          strategyAtEntry: 'MANUAL',
          dataSource: 'DERIV_WS',
        },
        storage
      );
      state = recordDemoAutoClosedTrade(
        state,
        {
          id: `paper-auto-${i}`,
          mode: 'DERIV_LIVE_PAPER',
          strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
          dataSource: 'DERIV_WS',
        },
        storage
      );
      state = recordDemoAutoClosedTrade(
        state,
        {
          id: `demo-sim-${i}`,
          mode: 'DERIV_API_DEMO',
          strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
          dataSource: 'FALLBACK_SIM',
        },
        storage
      );
    }

    const gateStillBlocked = evaluateRealPilotGate(state);
    expect(gateStillBlocked.demoAutoCleanTradesCount).toBe(0);
    expect(gateStillBlocked.eligibleToConfirm).toBe(false);

    // 29 trades automáticos em Demo ainda bloqueiam
    for (let i = 1; i <= 29; i += 1) {
      state = recordDemoAutoClosedTrade(
        state,
        {
          id: `auto-demo-${i}`,
          mode: 'DERIV_API_DEMO',
          strategyAtEntry: 'TREND_KALMAN_BREAKOUT',
          dataSource: 'DERIV_WS',
        },
        storage
      );
    }
    expect(evaluateRealPilotGate(state).eligibleToConfirm).toBe(false);
    expect(evaluateRealPilotGate(state).demoAutoCleanTradesCount).toBe(29);

    // O 30º trade automático sem erro libera para confirmação explícita na sessão
    state = recordDemoAutoClosedTrade(
      state,
      {
        id: 'auto-demo-30',
        mode: 'DERIV_API_DEMO',
        strategyAtEntry: 'MEAN_REV_KELTNER_OU',
        dataSource: 'DERIV_WS',
      },
      storage
    );
    const gateUnlocked = evaluateRealPilotGate(state);
    expect(gateUnlocked.eligibleToConfirm).toBe(true);
    expect(gateUnlocked.demoAutoCleanTradesCount).toBe(30);
  });

  it('erro de execução em ordem automática Demo bloqueia e reinicia a contagem limpa de 30 trades', () => {
    const storage = createMemoryStorage();
    let state = buildUnlockedPilotState(storage);
    expect(evaluateRealPilotGate(state).eligibleToConfirm).toBe(true);

    // Ocorre um erro de execução (ex.: rejeição da Deriv no buy/sell/quote)
    state = recordDemoAutoExecutionError(
      state,
      {
        symbol: '1HZ50V',
        stage: 'BUY',
        message: 'Insufficient balance or contract rejected',
        timestamp: 1_700_100_000_000,
      },
      storage
    );

    const gateAfterError = evaluateRealPilotGate(state);
    expect(gateAfterError.eligibleToConfirm).toBe(false);
    expect(gateAfterError.demoAutoCleanTradesCount).toBe(0);
    expect(gateAfterError.demoAutoExecutionErrorsCount).toBe(1);
    expect(gateAfterError.lastDemoAutoExecutionError?.stage).toBe('BUY');

    const orderCheck = validateRealPilotOrder({
      state,
      pilotSessionConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 1,
      dataSource: 'DERIV_WS',
    });
    expect(orderCheck.allowed).toBe(false);
    expect(orderCheck.reason).toContain('0/30');
  });

  it('exige confirmação explícita a cada sessão e respeita limite de posição simultânea (padrão 1 ou configurável)', () => {
    const storage = createMemoryStorage();
    let state = buildUnlockedPilotState(storage);

    // Sem confirmação na sessão -> bloqueado
    const unconfirmed = validateRealPilotOrder({
      state,
      pilotSessionConfirmed: false,
      openPositions: [],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 1,
      dataSource: 'DERIV_WS',
    });
    expect(unconfirmed.allowed).toBe(false);
    expect(unconfirmed.reason).toContain('confirmação explícita');

    // Com confirmação na sessão -> liberado
    const confirmed = validateRealPilotOrder({
      state,
      pilotSessionConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 1,
      dataSource: 'DERIV_WS',
    });
    expect(confirmed.allowed).toBe(true);

    // Com 1 posição aberta no padrão (maxConcurrentPositions = 1) -> bloqueado
    const secondBlocked = validateRealPilotOrder({
      state,
      pilotSessionConfirmed: true,
      openPositions: [
        {
          mode: 'DERIV_API_REAL_PILOT',
          plannedRiskUsd: 1,
          stopLossUsd: 0.9,
          commissionUsd: 0.1,
          stakeUsd: 1,
        },
      ],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 1,
      dataSource: 'DERIV_WS',
    });
    expect(secondBlocked.allowed).toBe(false);
    expect(secondBlocked.reason).toContain('1 posição(ões) simultânea(s)');

    // Usuário escolhe stake US$ 2,50 e 2 posições simultâneas -> segunda posição passa a ser permitida
    state = updateRealPilotConfig(state, { stakeUsd: 2.5, maxConcurrentPositions: 2 }, storage);
    expect(state.config.stakeUsd).toBe(2.5);
    expect(state.config.maxConcurrentPositions).toBe(2);

    const secondAllowed = validateRealPilotOrder({
      state,
      pilotSessionConfirmed: true,
      openPositions: [
        {
          mode: 'DERIV_API_REAL_PILOT',
          plannedRiskUsd: 2.5,
          stopLossUsd: 2.3,
          commissionUsd: 0.2,
          stakeUsd: 2.5,
        },
      ],
      proposedStakeUsd: 2.5,
      proposedNewRiskUsd: 2.5,
      dataSource: 'DERIV_WS',
    });
    expect(secondAllowed.allowed).toBe(true);
  });

  it('impõe teto permanente de 30 trades e teto permanente de US$ 10 de perda acumulada (incluindo risco aberto)', () => {
    const storage = createMemoryStorage();

    // 1. Cenário de teto de 30 trades
    let state30 = buildUnlockedPilotState(storage);
    for (let i = 1; i <= REAL_PILOT_MAX_TRADES - 1; i += 1) {
      state30 = recordRealPilotClosedTrade(
        state30,
        { id: `pilot-t-${i}`, mode: 'DERIV_API_REAL_PILOT', pnlUsd: 0.15 },
        storage
      );
    }
    expect(state30.pilotTradesCount).toBe(29);
    // Com 29 concluídos + 1 aberto, não pode abrir o 31º (nem mesmo com maxConcurrentPositions = 2)
    state30 = updateRealPilotConfig(state30, { maxConcurrentPositions: 2 }, storage);
    const trade31WithOpen = validateRealPilotOrder({
      state: state30,
      pilotSessionConfirmed: true,
      openPositions: [
        {
          mode: 'DERIV_API_REAL_PILOT',
          plannedRiskUsd: 1,
          stopLossUsd: 0.9,
          commissionUsd: 0.1,
          stakeUsd: 1,
        },
      ],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 1,
      dataSource: 'DERIV_WS',
    });
    expect(trade31WithOpen.allowed).toBe(false);
    expect(trade31WithOpen.reason).toContain('30 trades');

    // Fecha o 30º trade -> piloto encerrado permanentemente
    state30 = recordRealPilotClosedTrade(
      state30,
      { id: 'pilot-t-30', mode: 'DERIV_API_REAL_PILOT', pnlUsd: 0.15 },
      storage
    );
    expect(evaluateRealPilotGate(state30).pilotExhausted).toBe(true);
    expect(evaluateRealPilotGate(state30).eligibleToConfirm).toBe(false);

    // 2. Cenário de teto de perda acumulada US$ 10
    const lossStorage = createMemoryStorage();
    let stateLoss = buildUnlockedPilotState(lossStorage);
    for (let i = 1; i <= 9; i += 1) {
      stateLoss = recordRealPilotClosedTrade(
        stateLoss,
        { id: `loss-t-${i}`, mode: 'DERIV_API_REAL_PILOT', pnlUsd: -1.0 },
        lossStorage
      );
    }
    expect(stateLoss.pilotCumulativeLossUsd).toBe(9);

    // Nova ordem com risco $1.50 faria perda potencial $10.50 > $10 -> bloqueada
    const wouldExceedLoss = validateRealPilotOrder({
      state: stateLoss,
      pilotSessionConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1.5,
      proposedNewRiskUsd: 1.5,
      dataSource: 'DERIV_WS',
    });
    expect(wouldExceedLoss.allowed).toBe(false);
    expect(wouldExceedLoss.reason).toContain('10.00');

    // Nova ordem com risco $1.00 (total $10.00) é permitida
    const fitsExactly = validateRealPilotOrder({
      state: stateLoss,
      pilotSessionConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1.0,
      proposedNewRiskUsd: 1.0,
      dataSource: 'DERIV_WS',
    });
    expect(fitsExactly.allowed).toBe(true);

    // Após fechar perdendo mais -$1.00 -> perda acumulada = $10.00 -> piloto encerrado
    stateLoss = recordRealPilotClosedTrade(
      stateLoss,
      { id: 'loss-t-10', mode: 'DERIV_API_REAL_PILOT', pnlUsd: -1.0 },
      lossStorage
    );
    expect(stateLoss.pilotCumulativeLossUsd).toBe(REAL_PILOT_MAX_CUMULATIVE_LOSS_USD);
    expect(evaluateRealPilotGate(stateLoss).pilotExhausted).toBe(true);
    expect(evaluateRealPilotGate(stateLoss).eligibleToConfirm).toBe(false);
  });

  it('contadores persistem e NUNCA zeram por virada de dia UTC, recarga, troca de preset ou troca de versão', () => {
    const storage = createMemoryStorage();
    const day1Ms = Date.UTC(2026, 5, 1, 23, 55, 0);
    const day2Ms = Date.UTC(2026, 5, 2, 0, 5, 0);

    let state = buildUnlockedPilotState(storage);
    for (let i = 1; i <= 7; i += 1) {
      state = recordRealPilotClosedTrade(
        state,
        { id: `persist-${i}`, mode: 'DERIV_API_REAL_PILOT', pnlUsd: -1.0 },
        storage,
        day1Ms + i * 1000
      );
    }
    expect(state.pilotTradesCount).toBe(7);
    expect(state.pilotCumulativeLossUsd).toBe(7);

    // Simula virada de dia UTC no risco diário (o risco diário zera no dia seguinte, mas o Piloto Real NÃO!)
    const acctKey = buildRiskAccountKey('DERIV_API_REAL_PILOT', 'CR12345');
    savePersistedRiskState({
      accountKey: acctKey,
      utcDay: getUtcDayKey(day1Ms),
      realizedDailyPnlUsd: -7,
      sessionPeakPnlUsd: 0,
      hwmFloorUsd: null,
      hardLockReason: 'Daily lock',
      consecutiveLosses: 3,
      cooldownUntil: null,
      updatedAt: day1Ms,
    });
    const nextDayRisk = loadPersistedRiskState(acctKey, day2Ms);
    expect(nextDayRisk.realizedDailyPnlUsd).toBe(0);

    // Recarga no Dia 2 UTC -> Piloto Real mantém integralmente 7 trades e US$ 7 de perda acumulada
    const reloadedDay2 = loadPersistedRealPilotState(storage, day2Ms);
    expect(reloadedDay2.pilotTradesCount).toBe(7);
    expect(reloadedDay2.pilotCumulativeLossUsd).toBe(7);
    expect(reloadedDay2.demoAutoCleanTradesCount).toBe(30);

    // Troca de preset de banca e criação de nova versão na Governança -> Piloto Real NÃO zera
    const gov0 = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    const preset100 = OMNI_V10_BANKROLL_PRESETS.find((p) => p.bankrollUsd === 100)!;
    const govRes = applyGovernedConfigChange({
      prevConfig: DEFAULT_OMNI_V10_RISK_CONFIG,
      nextConfig: {
        ...DEFAULT_OMNI_V10_RISK_CONFIG,
        bankrollUsd: preset100.bankrollUsd,
        fixedStakeUsd: preset100.fixedStakeUsd,
        dailyMaxLossUsd: preset100.dailyMaxLossUsd,
      },
      governance: gov0,
      armed: true,
      realModeConfirmed: true,
      reasonLabel: `Preset ${preset100.label}`,
    });
    expect(govRes.versionCreated).toBe(true);

    // Mesmo tentando salvar um estado zerado acidentalmente no mesmo storage, a monotonicidade protege os contadores
    savePersistedRealPilotState(createDefaultRealPilotState(day2Ms), storage);
    const afterPresetAndVersion = loadPersistedRealPilotState(storage, day2Ms);
    expect(afterPresetAndVersion.pilotTradesCount).toBe(7);
    expect(afterPresetAndVersion.pilotCumulativeLossUsd).toBe(7);
  });

  it('mantém intactos o filtro de custo (10%), bloqueio CUSUM, bloqueio COLETA e o Gate Real normal (1200 trades Demo)', () => {
    const storage = createMemoryStorage();
    const pilotState = buildUnlockedPilotState(storage);
    const gov = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);

    // 1. Filtro de custo 10% intacto
    expect(MAX_ALLOWED_COST_TO_STOP_RATIO).toBe(0.1);

    // 2. COLETA continua estritamente proibida no Piloto Real
    const coletaBlocked = validateOrderExecutionGate({
      mode: 'DERIV_API_REAL_PILOT',
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
      governance: gov,
      realModeConfirmed: false,
      sizingMode: 'COLETA',
      realPilotState: pilotState,
      realPilotConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 1,
      dataSource: 'DERIV_WS',
    });
    expect(coletaBlocked.allowed).toBe(false);
    expect(coletaBlocked.reason).toContain('COLETA');

    // 3. Rebaixamento CUSUM continua bloqueando o Piloto Real
    const demotedBlocked = validateOrderExecutionGate({
      mode: 'DERIV_API_REAL_PILOT',
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
      governance: { ...gov, championStatus: 'DEMOTED_NO_TRADE' },
      realModeConfirmed: false,
      sizingMode: 'FIXED_STAKE',
      realPilotState: pilotState,
      realPilotConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 1,
      dataSource: 'DERIV_WS',
    });
    expect(demotedBlocked.allowed).toBe(false);
    expect(demotedBlocked.reason).toContain('CUSUM');

    // 4. Piloto Real liberado e confirmado NÃO relaxa o Gate Real normal (continua exigindo OOS + Holdout + 1200 Demo)
    expect(gov.demoTradesRequired).toBe(DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL);
    expect(DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL).toBe(1200);
    const normalRealGate = evaluateRealModeGate(gov.versions[0], gov.demoTradesRequired, {
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
    });
    expect(normalRealGate.eligible).toBe(false);

    const normalRealOrder = validateOrderExecutionGate({
      mode: 'DERIV_API_REAL',
      symbol: '1HZ50V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      timeframe: 'H1',
      governance: gov,
      realModeConfirmed: true,
      sizingMode: 'FIXED_STAKE',
      realPilotState: pilotState,
      realPilotConfirmed: true,
      openPositions: [],
      proposedStakeUsd: 1,
      proposedNewRiskUsd: 1,
      dataSource: 'DERIV_WS',
    });
    expect(normalRealOrder.allowed).toBe(false);
    expect(normalRealOrder.reason).toContain('1200');
  });
});
