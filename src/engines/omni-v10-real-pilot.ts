// /src/engines/omni-v10-real-pilot.ts
// Modo "Piloto Real" (DERIV_API_REAL_PILOT):
// - Stake padrão US$ 1 (ou escolhida pelo usuário, >= $1)
// - 1 posição por vez por padrão (ou definida pelo usuário, >= 1)
// - Tetos duros e imutáveis: máximo de 30 trades e perda acumulada máxima de US$ 10
// - Contadores persistentes que NUNCA zeram por dia UTC, recarga (F5), troca de preset ou troca de versão
// - Desbloqueio exclusivo após 30 trades AUTOMÁTICOS em DERIV_API_DEMO sem erro de execução
// - Confirmação explícita obrigatória a cada sessão (nunca persistida em localStorage)

import type {
  OmniV10ClosedTrade,
  OmniV10DataSource,
  OmniV10Position,
  OmniV10SizingMode,
  PersistedRealPilotState,
  RealPilotConfig,
  RealPilotDemoExecutionError,
  RealPilotGateStatus,
} from '@/types/omni-desk-v10';

export const REAL_PILOT_STORAGE_KEY = 'claritas_omni_v10_real_pilot_v1';
export const REAL_PILOT_MAX_TRADES = 30;
export const REAL_PILOT_MAX_CUMULATIVE_LOSS_USD = 10;
export const REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES = 30;

export const DEFAULT_REAL_PILOT_CONFIG: RealPilotConfig = {
  stakeUsd: 1,
  maxConcurrentPositions: 1,
};

export interface RealPilotStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): RealPilotStorageLike | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function normalizeRealPilotConfig(
  input?: Partial<RealPilotConfig> | null
): RealPilotConfig {
  const rawStake = Number(input?.stakeUsd);
  const stakeUsd =
    Number.isFinite(rawStake) && rawStake >= 1
      ? Number(rawStake.toFixed(2))
      : DEFAULT_REAL_PILOT_CONFIG.stakeUsd;

  const rawMaxPos = Number(input?.maxConcurrentPositions);
  const maxConcurrentPositions =
    Number.isFinite(rawMaxPos) && rawMaxPos >= 1
      ? Math.max(1, Math.min(20, Math.round(rawMaxPos)))
      : DEFAULT_REAL_PILOT_CONFIG.maxConcurrentPositions;

  return {
    stakeUsd,
    maxConcurrentPositions,
  };
}

export function createDefaultRealPilotState(nowMs: number = Date.now()): PersistedRealPilotState {
  return {
    schemaVersion: 1,
    pilotTradesCount: 0,
    pilotCumulativeNetPnlUsd: 0,
    pilotCumulativeLossUsd: 0,
    pilotGrossLossUsd: 0,
    recordedPilotTradeIds: [],
    demoAutoCleanTradesCount: 0,
    demoAutoExecutionErrorsCount: 0,
    lastDemoAutoExecutionError: null,
    recordedDemoAutoTradeIds: [],
    config: { ...DEFAULT_REAL_PILOT_CONFIG },
    updatedAt: nowMs,
  };
}

function sanitizePersistedState(
  raw: Partial<PersistedRealPilotState> | null | undefined,
  nowMs: number = Date.now()
): PersistedRealPilotState {
  const base = createDefaultRealPilotState(nowMs);
  if (!raw || typeof raw !== 'object') return base;

  const pilotTradesCount =
    typeof raw.pilotTradesCount === 'number' && Number.isFinite(raw.pilotTradesCount)
      ? Math.max(0, Math.floor(raw.pilotTradesCount))
      : 0;
  const pilotCumulativeNetPnlUsd =
    typeof raw.pilotCumulativeNetPnlUsd === 'number' && Number.isFinite(raw.pilotCumulativeNetPnlUsd)
      ? Number(raw.pilotCumulativeNetPnlUsd.toFixed(2))
      : 0;
  const derivedLoss = Number(Math.max(0, -pilotCumulativeNetPnlUsd).toFixed(2));
  const storedLoss =
    typeof raw.pilotCumulativeLossUsd === 'number' && Number.isFinite(raw.pilotCumulativeLossUsd)
      ? Number(Math.max(0, raw.pilotCumulativeLossUsd).toFixed(2))
      : 0;
  const pilotCumulativeLossUsd = Math.max(derivedLoss, storedLoss);
  const pilotGrossLossUsd =
    typeof raw.pilotGrossLossUsd === 'number' && Number.isFinite(raw.pilotGrossLossUsd)
      ? Number(Math.max(0, raw.pilotGrossLossUsd).toFixed(2))
      : pilotCumulativeLossUsd;

  const demoAutoCleanTradesCount =
    typeof raw.demoAutoCleanTradesCount === 'number' && Number.isFinite(raw.demoAutoCleanTradesCount)
      ? Math.max(0, Math.floor(raw.demoAutoCleanTradesCount))
      : 0;
  const demoAutoExecutionErrorsCount =
    typeof raw.demoAutoExecutionErrorsCount === 'number' && Number.isFinite(raw.demoAutoExecutionErrorsCount)
      ? Math.max(0, Math.floor(raw.demoAutoExecutionErrorsCount))
      : 0;

  const rawErr = raw.lastDemoAutoExecutionError;
  const lastDemoAutoExecutionError: RealPilotDemoExecutionError | null =
    rawErr &&
    typeof rawErr === 'object' &&
    typeof rawErr.message === 'string' &&
    typeof rawErr.symbol === 'string' &&
    typeof rawErr.timestamp === 'number'
      ? {
          timestamp: rawErr.timestamp,
          symbol: rawErr.symbol,
          stage:
            rawErr.stage === 'QUOTE' ||
            rawErr.stage === 'BUY' ||
            rawErr.stage === 'SELL' ||
            rawErr.stage === 'CONTRACT'
              ? rawErr.stage
              : 'BUY',
          message: rawErr.message,
        }
      : null;

  const recordedPilotTradeIds = Array.isArray(raw.recordedPilotTradeIds)
    ? raw.recordedPilotTradeIds.filter((id): id is string => typeof id === 'string').slice(-100)
    : [];
  const recordedDemoAutoTradeIds = Array.isArray(raw.recordedDemoAutoTradeIds)
    ? raw.recordedDemoAutoTradeIds.filter((id): id is string => typeof id === 'string').slice(-200)
    : [];

  return {
    schemaVersion: 1,
    pilotTradesCount,
    pilotCumulativeNetPnlUsd,
    pilotCumulativeLossUsd,
    pilotGrossLossUsd,
    recordedPilotTradeIds,
    demoAutoCleanTradesCount,
    demoAutoExecutionErrorsCount,
    lastDemoAutoExecutionError,
    recordedDemoAutoTradeIds,
    config: normalizeRealPilotConfig(raw.config),
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : nowMs,
  };
}

/**
 * Carrega o estado persistente do Piloto Real.
 * Os contadores NUNCA zeram por virada de dia UTC, recarga de página, troca de preset ou versão.
 */
export function loadPersistedRealPilotState(
  storage?: RealPilotStorageLike | null,
  nowMs: number = Date.now()
): PersistedRealPilotState {
  const store = storage ?? getDefaultStorage();
  if (!store) return createDefaultRealPilotState(nowMs);
  try {
    const raw = store.getItem(REAL_PILOT_STORAGE_KEY);
    if (!raw) return createDefaultRealPilotState(nowMs);
    const parsed = JSON.parse(raw) as Partial<PersistedRealPilotState>;
    return sanitizePersistedState(parsed, nowMs);
  } catch {
    return createDefaultRealPilotState(nowMs);
  }
}

/**
 * Persiste o estado do Piloto Real preservando monotonicidade dos contadores do piloto
 * (impede qualquer zeragem acidental por dia, recarga, preset ou troca de versão).
 */
export function savePersistedRealPilotState(
  state: PersistedRealPilotState,
  storage?: RealPilotStorageLike | null
): PersistedRealPilotState {
  const store = storage ?? getDefaultStorage();
  let safeState = sanitizePersistedState(state, state.updatedAt);

  if (store) {
    try {
      const existingRaw = store.getItem(REAL_PILOT_STORAGE_KEY);
      if (existingRaw) {
        const existing = sanitizePersistedState(
          JSON.parse(existingRaw) as Partial<PersistedRealPilotState>,
          safeState.updatedAt
        );
        // Contadores do piloto e histórico de erros são estritamente não-decrescentes
        const mergedPilotIds = Array.from(
          new Set([...existing.recordedPilotTradeIds, ...safeState.recordedPilotTradeIds])
        ).slice(-100);
        const mergedDemoIds = Array.from(
          new Set([...existing.recordedDemoAutoTradeIds, ...safeState.recordedDemoAutoTradeIds])
        ).slice(-200);
        safeState = {
          ...safeState,
          pilotTradesCount: Math.max(existing.pilotTradesCount, safeState.pilotTradesCount),
          pilotCumulativeLossUsd: Math.max(
            existing.pilotCumulativeLossUsd,
            safeState.pilotCumulativeLossUsd
          ),
          pilotGrossLossUsd: Math.max(existing.pilotGrossLossUsd, safeState.pilotGrossLossUsd),
          demoAutoExecutionErrorsCount: Math.max(
            existing.demoAutoExecutionErrorsCount,
            safeState.demoAutoExecutionErrorsCount
          ),
          recordedPilotTradeIds: mergedPilotIds,
          recordedDemoAutoTradeIds: mergedDemoIds,
        };
      }
      store.setItem(REAL_PILOT_STORAGE_KEY, JSON.stringify(safeState));
    } catch {
      // ignore storage quota errors
    }
  }

  return safeState;
}

/**
 * Atualiza stake e posições simultâneas escolhidas pelo usuário para o Piloto Real,
 * preservando integralmente todos os contadores persistidos.
 */
export function updateRealPilotConfig(
  state: PersistedRealPilotState,
  partialConfig: Partial<RealPilotConfig>,
  storage?: RealPilotStorageLike | null,
  nowMs: number = Date.now()
): PersistedRealPilotState {
  const next: PersistedRealPilotState = {
    ...state,
    config: normalizeRealPilotConfig({ ...state.config, ...partialConfig }),
    updatedAt: nowMs,
  };
  return savePersistedRealPilotState(next, storage);
}

/**
 * Contabiliza um trade fechado em Demo para o pré-requisito do Piloto Real.
 * Conta SOMENTE trades AUTOMÁTICOS em DERIV_API_DEMO com feed DERIV_WS.
 * Trades manuais (MANUAL), Paper (DERIV_LIVE_PAPER) e FALLBACK_SIM são ignorados.
 */
export function recordDemoAutoClosedTrade(
  state: PersistedRealPilotState,
  trade: Pick<OmniV10ClosedTrade, 'id' | 'mode' | 'strategyAtEntry' | 'dataSource'>,
  storage?: RealPilotStorageLike | null,
  nowMs: number = Date.now()
): PersistedRealPilotState {
  if (
    trade.mode !== 'DERIV_API_DEMO' ||
    trade.strategyAtEntry === 'MANUAL' ||
    trade.dataSource !== 'DERIV_WS'
  ) {
    return state;
  }
  if (state.recordedDemoAutoTradeIds.includes(trade.id)) {
    return state;
  }

  const next: PersistedRealPilotState = {
    ...state,
    demoAutoCleanTradesCount: state.demoAutoCleanTradesCount + 1,
    recordedDemoAutoTradeIds: [...state.recordedDemoAutoTradeIds, trade.id].slice(-200),
    updatedAt: nowMs,
  };
  return savePersistedRealPilotState(next, storage);
}

/**
 * Registra erro de execução em ordem AUTOMÁTICA na conta Demo.
 * Reinicia a sequência limpa de 30 trades automáticos em Demo sem erro de execução,
 * garantindo que o Piloto Real só libere após 30 trades automáticos consecutivos sem erro.
 */
export function recordDemoAutoExecutionError(
  state: PersistedRealPilotState,
  error: Omit<RealPilotDemoExecutionError, 'timestamp'> & { timestamp?: number },
  storage?: RealPilotStorageLike | null
): PersistedRealPilotState {
  const ts = error.timestamp ?? Date.now();
  const next: PersistedRealPilotState = {
    ...state,
    demoAutoCleanTradesCount: 0,
    demoAutoExecutionErrorsCount: state.demoAutoExecutionErrorsCount + 1,
    lastDemoAutoExecutionError: {
      timestamp: ts,
      symbol: error.symbol,
      stage: error.stage,
      message: error.message,
    },
    updatedAt: ts,
  };
  return savePersistedRealPilotState(next, storage);
}

/**
 * Contabiliza um trade fechado no modo Piloto Real (DERIV_API_REAL_PILOT).
 * Os contadores de trades e perda acumulada são persistidos e NUNCA zeram.
 */
export function recordRealPilotClosedTrade(
  state: PersistedRealPilotState,
  trade: Pick<OmniV10ClosedTrade, 'id' | 'mode' | 'pnlUsd'>,
  storage?: RealPilotStorageLike | null,
  nowMs: number = Date.now()
): PersistedRealPilotState {
  if (trade.mode !== 'DERIV_API_REAL_PILOT') {
    return state;
  }
  if (state.recordedPilotTradeIds.includes(trade.id)) {
    return state;
  }

  const pnl = Number.isFinite(trade.pnlUsd) ? trade.pnlUsd : 0;
  const nextNetPnl = Number((state.pilotCumulativeNetPnlUsd + pnl).toFixed(2));
  const netLossNow = Number(Math.max(0, -nextNetPnl).toFixed(2));
  const nextCumulativeLoss = Number(
    Math.max(state.pilotCumulativeLossUsd, netLossNow).toFixed(2)
  );
  const nextGrossLoss = Number(
    (state.pilotGrossLossUsd + (pnl < 0 ? Math.abs(pnl) : 0)).toFixed(2)
  );

  const next: PersistedRealPilotState = {
    ...state,
    pilotTradesCount: state.pilotTradesCount + 1,
    pilotCumulativeNetPnlUsd: nextNetPnl,
    pilotCumulativeLossUsd: nextCumulativeLoss,
    pilotGrossLossUsd: nextGrossLoss,
    recordedPilotTradeIds: [...state.recordedPilotTradeIds, trade.id].slice(-100),
    updatedAt: nowMs,
  };
  return savePersistedRealPilotState(next, storage);
}

/**
 * Avalia o status completo do Gate e dos limites persistentes do Piloto Real.
 */
export function evaluateRealPilotGate(state: PersistedRealPilotState): RealPilotGateStatus {
  const tradesRemaining = Math.max(0, REAL_PILOT_MAX_TRADES - state.pilotTradesCount);
  const remainingLossBudgetUsd = Number(
    Math.max(0, REAL_PILOT_MAX_CUMULATIVE_LOSS_USD - state.pilotCumulativeLossUsd).toFixed(2)
  );

  if (state.pilotTradesCount >= REAL_PILOT_MAX_TRADES) {
    return {
      eligibleToConfirm: false,
      pilotExhausted: true,
      demoAutoCleanTradesCount: state.demoAutoCleanTradesCount,
      demoAutoTradesRequired: REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES,
      demoAutoExecutionErrorsCount: state.demoAutoExecutionErrorsCount,
      lastDemoAutoExecutionError: state.lastDemoAutoExecutionError,
      pilotTradesCount: state.pilotTradesCount,
      pilotMaxTrades: REAL_PILOT_MAX_TRADES,
      pilotTradesRemaining: 0,
      pilotCumulativeLossUsd: state.pilotCumulativeLossUsd,
      pilotMaxCumulativeLossUsd: REAL_PILOT_MAX_CUMULATIVE_LOSS_USD,
      pilotRemainingLossBudgetUsd: remainingLossBudgetUsd,
      reason: `Piloto Real encerrado: limite permanente de ${REAL_PILOT_MAX_TRADES}/${REAL_PILOT_MAX_TRADES} trades atingido (contadores não zeram).`,
    };
  }

  if (state.pilotCumulativeLossUsd >= REAL_PILOT_MAX_CUMULATIVE_LOSS_USD) {
    return {
      eligibleToConfirm: false,
      pilotExhausted: true,
      demoAutoCleanTradesCount: state.demoAutoCleanTradesCount,
      demoAutoTradesRequired: REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES,
      demoAutoExecutionErrorsCount: state.demoAutoExecutionErrorsCount,
      lastDemoAutoExecutionError: state.lastDemoAutoExecutionError,
      pilotTradesCount: state.pilotTradesCount,
      pilotMaxTrades: REAL_PILOT_MAX_TRADES,
      pilotTradesRemaining: tradesRemaining,
      pilotCumulativeLossUsd: state.pilotCumulativeLossUsd,
      pilotMaxCumulativeLossUsd: REAL_PILOT_MAX_CUMULATIVE_LOSS_USD,
      pilotRemainingLossBudgetUsd: 0,
      reason: `Piloto Real encerrado: perda acumulada de US$ ${state.pilotCumulativeLossUsd.toFixed(2)} atingiu o teto permanente de US$ ${REAL_PILOT_MAX_CUMULATIVE_LOSS_USD.toFixed(2)} (contadores não zeram).`,
    };
  }

  if (state.demoAutoCleanTradesCount < REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES) {
    const errSuffix = state.lastDemoAutoExecutionError
      ? ` Último erro de execução em Demo (${state.lastDemoAutoExecutionError.stage} · ${state.lastDemoAutoExecutionError.symbol}): ${state.lastDemoAutoExecutionError.message}.`
      : '';
    return {
      eligibleToConfirm: false,
      pilotExhausted: false,
      demoAutoCleanTradesCount: state.demoAutoCleanTradesCount,
      demoAutoTradesRequired: REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES,
      demoAutoExecutionErrorsCount: state.demoAutoExecutionErrorsCount,
      lastDemoAutoExecutionError: state.lastDemoAutoExecutionError,
      pilotTradesCount: state.pilotTradesCount,
      pilotMaxTrades: REAL_PILOT_MAX_TRADES,
      pilotTradesRemaining: tradesRemaining,
      pilotCumulativeLossUsd: state.pilotCumulativeLossUsd,
      pilotMaxCumulativeLossUsd: REAL_PILOT_MAX_CUMULATIVE_LOSS_USD,
      pilotRemainingLossBudgetUsd: remainingLossBudgetUsd,
      reason: `Piloto Real bloqueado: ${state.demoAutoCleanTradesCount}/${REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES} trades AUTOMÁTICOS em Demo sem erro de execução concluídos.${errSuffix}`,
    };
  }

  return {
    eligibleToConfirm: true,
    pilotExhausted: false,
    demoAutoCleanTradesCount: state.demoAutoCleanTradesCount,
    demoAutoTradesRequired: REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES,
    demoAutoExecutionErrorsCount: state.demoAutoExecutionErrorsCount,
    lastDemoAutoExecutionError: state.lastDemoAutoExecutionError,
    pilotTradesCount: state.pilotTradesCount,
    pilotMaxTrades: REAL_PILOT_MAX_TRADES,
    pilotTradesRemaining: tradesRemaining,
    pilotCumulativeLossUsd: state.pilotCumulativeLossUsd,
    pilotMaxCumulativeLossUsd: REAL_PILOT_MAX_CUMULATIVE_LOSS_USD,
    pilotRemainingLossBudgetUsd: remainingLossBudgetUsd,
    reason: `Piloto Real liberado para confirmação nesta sessão (${state.demoAutoCleanTradesCount}/${REAL_PILOT_REQUIRED_AUTO_DEMO_TRADES} trades automáticos Demo sem erro · saldo do piloto: ${tradesRemaining} trades e US$ ${remainingLossBudgetUsd.toFixed(2)} de margem de perda).`,
  };
}

/**
 * Validação obrigatória antes de enviar qualquer ordem no modo DERIV_API_REAL_PILOT.
 * Mantém intactos filtro de custo, travas diárias/HWM/CUSUM e Kill Switch (validados no motor).
 */
export function validateRealPilotOrder(params: {
  state: PersistedRealPilotState;
  pilotSessionConfirmed: boolean;
  openPositions: ReadonlyArray<
    Pick<OmniV10Position, 'mode' | 'plannedRiskUsd' | 'stopLossUsd' | 'commissionUsd' | 'stakeUsd'>
  >;
  proposedStakeUsd: number;
  proposedNewRiskUsd: number;
  dataSource: OmniV10DataSource;
  sizingMode?: OmniV10SizingMode;
}): { allowed: boolean; reason: string | null } {
  const {
    state,
    pilotSessionConfirmed,
    openPositions,
    proposedStakeUsd,
    proposedNewRiskUsd,
    dataSource,
    sizingMode,
  } = params;

  if (dataSource !== 'DERIV_WS') {
    return {
      allowed: false,
      reason: 'Piloto Real bloqueado: exige feed real Deriv (DERIV_WS).',
    };
  }

  if (sizingMode === 'COLETA') {
    return {
      allowed: false,
      reason: 'Piloto Real bloqueado: modo coleta (COLETA) nunca é permitido em conta real.',
    };
  }

  const gate = evaluateRealPilotGate(state);
  if (!gate.eligibleToConfirm) {
    return { allowed: false, reason: gate.reason };
  }

  if (!pilotSessionConfirmed) {
    return {
      allowed: false,
      reason:
        'Piloto Real bloqueado: confirmação explícita nesta sessão é obrigatória antes de operar.',
    };
  }

  const openPilotPositions = openPositions.filter((p) => p.mode === 'DERIV_API_REAL_PILOT');
  if (openPilotPositions.length >= state.config.maxConcurrentPositions) {
    return {
      allowed: false,
      reason: `Piloto Real bloqueado: limite de ${state.config.maxConcurrentPositions} posição(ões) simultânea(s) atingido.`,
    };
  }

  if (state.pilotTradesCount + openPilotPositions.length >= REAL_PILOT_MAX_TRADES) {
    return {
      allowed: false,
      reason: `Piloto Real bloqueado: ${state.pilotTradesCount} trade(s) concluído(s) + ${openPilotPositions.length} aberto(s) atingem o limite permanente de ${REAL_PILOT_MAX_TRADES} trades.`,
    };
  }

  if (!Number.isFinite(proposedStakeUsd) || proposedStakeUsd < 1) {
    return {
      allowed: false,
      reason: 'Piloto Real bloqueado: stake mínima da Deriv é US$ 1,00.',
    };
  }

  const openRiskUsd = openPilotPositions.reduce((sum, p) => {
    const posRisk =
      typeof p.plannedRiskUsd === 'number' && Number.isFinite(p.plannedRiskUsd) && p.plannedRiskUsd > 0
        ? p.plannedRiskUsd
        : Math.max(0, (p.stopLossUsd ?? 0) + (p.commissionUsd ?? 0));
    return sum + Math.min(Math.max(p.stakeUsd, posRisk), posRisk);
  }, 0);

  const newRisk = Math.max(0, Number.isFinite(proposedNewRiskUsd) ? proposedNewRiskUsd : proposedStakeUsd);
  const projectedCumulativeLoss = Number(
    (state.pilotCumulativeLossUsd + openRiskUsd + newRisk).toFixed(2)
  );
  if (projectedCumulativeLoss > REAL_PILOT_MAX_CUMULATIVE_LOSS_USD) {
    return {
      allowed: false,
      reason: `Piloto Real bloqueado: perda potencial acumulada (US$ ${projectedCumulativeLoss.toFixed(2)} = realizada US$ ${state.pilotCumulativeLossUsd.toFixed(2)} + aberta US$ ${openRiskUsd.toFixed(2)} + nova ordem US$ ${newRisk.toFixed(2)}) excede o teto permanente de US$ ${REAL_PILOT_MAX_CUMULATIVE_LOSS_USD.toFixed(2)}.`,
    };
  }

  return { allowed: true, reason: null };
}
