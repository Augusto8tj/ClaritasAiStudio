// /src/engines/omni-v10-risk-persistence.ts
// Fase 0.6: Persistência imutável por conta e por dia UTC das travas institucionais de risco.
// Recarregar a página, trocar de modo ou aplicar preset de banca NUNCA pode destravar uma trava diária ativa.
// O estado zera automaticamente apenas na virada do dia UTC (00:00:00Z).

import type {
  OmniV10ExecutionMode,
  OmniV10Position,
  PersistedRiskLockState,
} from '@/types/omni-desk-v10';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const RISK_LOCK_STORAGE_PREFIX = 'claritas_omni_v10_risk_lock_v1:';

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function getUtcDayKey(nowMs: number = Date.now()): string {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function buildRiskAccountKey(
  mode: OmniV10ExecutionMode,
  loginId: string | null | undefined
): string {
  const normalizedLogin = (loginId || '').trim().toUpperCase();
  if (mode === 'DERIV_LIVE_PAPER') {
    return 'DERIV_LIVE_PAPER:LOCAL';
  }
  return `${mode}:${normalizedLogin || 'UNAUTH'}`;
}

export function createEmptyPersistedRiskState(
  accountKey: string,
  nowMs: number = Date.now()
): PersistedRiskLockState {
  return {
    accountKey,
    utcDay: getUtcDayKey(nowMs),
    realizedDailyPnlUsd: 0,
    sessionPeakPnlUsd: 0,
    hwmFloorUsd: null,
    hardLockReason: null,
    consecutiveLosses: 0,
    cooldownUntil: null,
    updatedAt: nowMs,
  };
}

export function loadPersistedRiskState(
  accountKey: string,
  nowMs: number = Date.now(),
  storageOverride?: StorageLike | null
): PersistedRiskLockState {
  const storage = storageOverride !== undefined ? storageOverride : getDefaultStorage();
  const todayUtc = getUtcDayKey(nowMs);
  const fresh = createEmptyPersistedRiskState(accountKey, nowMs);
  if (!storage) return fresh;

  try {
    const raw = storage.getItem(`${RISK_LOCK_STORAGE_PREFIX}${accountKey}`);
    if (!raw) return fresh;
    const parsed = JSON.parse(raw) as Partial<PersistedRiskLockState>;
    // Zera SOMENTE se mudou o dia UTC!
    if (!parsed.utcDay || parsed.utcDay !== todayUtc) {
      return fresh;
    }
    const cooldownUntil =
      typeof parsed.cooldownUntil === 'number' && parsed.cooldownUntil > nowMs
        ? parsed.cooldownUntil
        : null;
    return {
      accountKey,
      utcDay: todayUtc,
      realizedDailyPnlUsd: Number(parsed.realizedDailyPnlUsd ?? 0) || 0,
      sessionPeakPnlUsd: Number(parsed.sessionPeakPnlUsd ?? 0) || 0,
      hwmFloorUsd: typeof parsed.hwmFloorUsd === 'number' ? parsed.hwmFloorUsd : null,
      hardLockReason: typeof parsed.hardLockReason === 'string' && parsed.hardLockReason.length > 0 ? parsed.hardLockReason : null,
      consecutiveLosses: Math.max(0, Math.floor(Number(parsed.consecutiveLosses ?? 0) || 0)),
      cooldownUntil,
      updatedAt: Number(parsed.updatedAt ?? nowMs) || nowMs,
    };
  } catch {
    return fresh;
  }
}

export function savePersistedRiskState(
  state: PersistedRiskLockState,
  storageOverride?: StorageLike | null
): void {
  const storage = storageOverride !== undefined ? storageOverride : getDefaultStorage();
  if (!storage) return;
  try {
    storage.setItem(
      `${RISK_LOCK_STORAGE_PREFIX}${state.accountKey}`,
      JSON.stringify({
        ...state,
        updatedAt: state.updatedAt || Date.now(),
      })
    );
  } catch {
    // ignore quota errors
  }
}

/**
 * Calcula a exposição total de perda diária incluindo:
 * - perda já realizada no dia UTC (`realizedDailyPnlUsd`),
 * - risco aberto planejado de todas as posições abertas (`plannedRiskUsd` ou `stopLossUsd + commissionUsd`),
 * - risco planejado de uma eventual nova ordem (`proposedNewRiskUsd`).
 */
export function evaluateDailyRiskWithOpenExposure(params: {
  realizedDailyPnlUsd: number;
  openPositions: OmniV10Position[];
  proposedNewRiskUsd: number;
  dailyMaxLossUsd: number;
}): {
  openRiskUsd: number;
  totalPotentialLossUsd: number;
  remainingDailyBudgetUsd: number;
  exceedsDailyLimit: boolean;
} {
  const { realizedDailyPnlUsd, openPositions, proposedNewRiskUsd, dailyMaxLossUsd } = params;
  const openRiskUsd = openPositions.reduce((sum, p) => {
    const risk =
      Number.isFinite(p.plannedRiskUsd) && p.plannedRiskUsd > 0
        ? p.plannedRiskUsd
        : p.stopLossUsd + p.commissionUsd;
    return sum + Math.max(0, risk);
  }, 0);

  const realizedLossUsd = Math.max(0, -realizedDailyPnlUsd);
  const totalPotentialLossUsd = Number(
    (realizedLossUsd + openRiskUsd + Math.max(0, proposedNewRiskUsd)).toFixed(2)
  );
  const remainingDailyBudgetUsd = Number(
    Math.max(0, dailyMaxLossUsd - realizedLossUsd - openRiskUsd).toFixed(2)
  );
  const exceedsDailyLimit = totalPotentialLossUsd >= dailyMaxLossUsd - 1e-6;

  return {
    openRiskUsd: Number(openRiskUsd.toFixed(2)),
    totalPotentialLossUsd,
    remainingDailyBudgetUsd,
    exceedsDailyLimit,
  };
}
