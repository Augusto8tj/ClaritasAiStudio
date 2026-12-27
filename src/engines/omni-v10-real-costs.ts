// /src/engines/omni-v10-real-costs.ts
// Fase C — Rastreamento de Custos Reais por Ativo (Deriv.com Multipliers):
// - Mede spread real ao vivo (mediana e percentil 75) e usa o p75 no backtest e no Caçador.
// - Lê a comissão real retornada pela Deriv (`proposal` / `buy` / `proposal_open_contract`),
//   compara com a comissão estimada e registra a diferença em bps e USD.
// - Sem medição real, mantém a estimativa atual e gera aviso explícito para a tela.

import type {
  AssetRealCostProfile,
  OmniV10AssetSpec,
  RealCommissionStats,
  RealCostStore,
  RealSpreadStats,
} from '@/types/omni-desk-v10';

const REAL_COSTS_STORAGE_KEY = 'claritas_apex_omni_v10_real_costs_v1';
const MAX_SPREAD_SAMPLES_PER_ASSET = 500;
const MAX_COMMISSION_SAMPLES_PER_ASSET = 150;

export function createEmptyRealCostStore(): RealCostStore {
  return {
    spreadsBySymbol: {},
    commissionsBySymbol: {},
  };
}

export function loadRealCostStore(): RealCostStore {
  if (typeof window === 'undefined') return createEmptyRealCostStore();
  try {
    const raw = window.localStorage.getItem(REAL_COSTS_STORAGE_KEY);
    if (!raw) return createEmptyRealCostStore();
    const parsed = JSON.parse(raw) as Partial<RealCostStore>;
    return {
      spreadsBySymbol: parsed.spreadsBySymbol && typeof parsed.spreadsBySymbol === 'object' ? parsed.spreadsBySymbol : {},
      commissionsBySymbol:
        parsed.commissionsBySymbol && typeof parsed.commissionsBySymbol === 'object'
          ? parsed.commissionsBySymbol
          : {},
    };
  } catch {
    return createEmptyRealCostStore();
  }
}

export function saveRealCostStore(store: RealCostStore): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REAL_COSTS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // ignore storage limits
  }
}

/** Calcula percentil exato com interpolação linear (p em [0, 1]). */
export function computePercentile(values: number[], p: number): number {
  const clean = values.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
  if (clean.length === 0) return 0;
  if (clean.length === 1) return clean[0];
  const clampedP = Math.min(1, Math.max(0, p));
  const rank = clampedP * (clean.length - 1);
  const low = Math.floor(rank);
  const high = Math.ceil(rank);
  const frac = rank - low;
  return clean[low] + (clean[high] - clean[low]) * frac;
}

/** Registra uma amostra de spread real (bps) medido de cotação Deriv (`bid`/`ask` reais). */
export function recordMeasuredSpread(
  store: RealCostStore,
  symbol: string,
  spreadBps: number,
  timestamp: number = Date.now()
): RealCostStore {
  if (!symbol || !Number.isFinite(spreadBps) || spreadBps < 0 || spreadBps > 500) {
    return store;
  }
  const prev = store.spreadsBySymbol[symbol]?.samples ?? [];
  const nextSamples = [...prev, Number(spreadBps.toFixed(4))].slice(-MAX_SPREAD_SAMPLES_PER_ASSET);
  return {
    ...store,
    spreadsBySymbol: {
      ...store.spreadsBySymbol,
      [symbol]: {
        samples: nextSamples,
        updatedAt: timestamp,
      },
    },
  };
}

/** Registra a comissão real retornada pela Deriv e compara com a comissão estimada. */
export function recordMeasuredCommission(
  store: RealCostStore,
  params: {
    symbol: string;
    stakeUsd: number;
    multiplier: number;
    measuredCommissionUsd: number;
    estimatedCommissionBps: number;
    timestamp?: number;
  }
): RealCostStore {
  const {
    symbol,
    stakeUsd,
    multiplier,
    measuredCommissionUsd,
    estimatedCommissionBps,
    timestamp = Date.now(),
  } = params;

  const notional = stakeUsd * multiplier;
  if (!symbol || !Number.isFinite(notional) || notional <= 0) return store;
  if (!Number.isFinite(measuredCommissionUsd) || measuredCommissionUsd < 0) return store;

  const measuredBps = Number(((measuredCommissionUsd / notional) * 10000).toFixed(4));
  const lastEstimatedUsd = Number((notional * (estimatedCommissionBps / 10000)).toFixed(4));
  const prev = store.commissionsBySymbol[symbol]?.bpsSamples ?? [];
  const nextSamples = [...prev, measuredBps].slice(-MAX_COMMISSION_SAMPLES_PER_ASSET);

  return {
    ...store,
    commissionsBySymbol: {
      ...store.commissionsBySymbol,
      [symbol]: {
        bpsSamples: nextSamples,
        estimatedBps: estimatedCommissionBps,
        lastCommissionUsd: Number(measuredCommissionUsd.toFixed(4)),
        lastEstimatedUsd,
        updatedAt: timestamp,
      },
    },
  };
}

export function getRealSpreadStats(store: RealCostStore, symbol: string): RealSpreadStats | null {
  const entry = store.spreadsBySymbol[symbol];
  if (!entry || entry.samples.length === 0) return null;
  const clean = entry.samples.filter((v) => Number.isFinite(v) && v >= 0);
  if (clean.length === 0) return null;
  const sorted = [...clean].sort((a, b) => a - b);
  return {
    symbol,
    samplesCount: clean.length,
    medianBps: Number(computePercentile(sorted, 0.5).toFixed(4)),
    p75Bps: Number(computePercentile(sorted, 0.75).toFixed(4)),
    minBps: Number(sorted[0].toFixed(4)),
    maxBps: Number(sorted[sorted.length - 1].toFixed(4)),
    lastBps: Number(clean[clean.length - 1].toFixed(4)),
    updatedAt: entry.updatedAt,
  };
}

export function getRealCommissionStats(
  store: RealCostStore,
  symbol: string,
  fallbackEstimatedBps: number
): RealCommissionStats | null {
  const entry = store.commissionsBySymbol[symbol];
  if (!entry || entry.bpsSamples.length === 0) return null;
  const clean = entry.bpsSamples.filter((v) => Number.isFinite(v) && v >= 0);
  if (clean.length === 0) return null;
  const estBps = Number.isFinite(entry.estimatedBps) ? entry.estimatedBps : fallbackEstimatedBps;
  const measuredMedianBps = Number(computePercentile(clean, 0.5).toFixed(4));
  const measuredMeanBps = Number((clean.reduce((s, v) => s + v, 0) / clean.length).toFixed(4));
  return {
    symbol,
    samplesCount: clean.length,
    estimatedCommissionBps: estBps,
    measuredMedianBps,
    measuredMeanBps,
    diffBps: Number((measuredMedianBps - estBps).toFixed(4)),
    lastCommissionUsd: entry.lastCommissionUsd,
    lastEstimatedUsd: entry.lastEstimatedUsd,
    diffUsd: Number((entry.lastCommissionUsd - entry.lastEstimatedUsd).toFixed(4)),
    updatedAt: entry.updatedAt,
  };
}

/**
 * Resolve o perfil efetivo de custos de um ativo para Backtest, Caçador e Raio-X:
 * - Usa spread p75 medido quando disponível; senão mantém estimado e emite aviso.
 * - Usa comissão mediana medida da Deriv quando disponível; senão mantém estimada e emite aviso.
 */
export function resolveEffectiveAssetSpecWithRealCosts(
  spec: OmniV10AssetSpec,
  store: RealCostStore
): {
  specWithRealCosts: OmniV10AssetSpec;
  costProfile: AssetRealCostProfile;
} {
  const spread = getRealSpreadStats(store, spec.symbol);
  const commission = getRealCommissionStats(store, spec.symbol, spec.estimatedCommissionBps);

  const spreadSource: 'MEASURED_P75' | 'ESTIMATED' = spread ? 'MEASURED_P75' : 'ESTIMATED';
  const commissionSource: 'MEASURED_DERIV' | 'ESTIMATED' = commission ? 'MEASURED_DERIV' : 'ESTIMATED';

  const effectiveSpreadBps = spread ? spread.p75Bps : spec.estimatedSpreadBps;
  const effectiveCommissionBps = commission ? commission.measuredMedianBps : spec.estimatedCommissionBps;

  let warning: string | null = null;
  if (!spread && !commission) {
    warning = `Sem medição real para ${spec.symbol}: usando spread (${spec.estimatedSpreadBps.toFixed(2)} bps) e comissão (${spec.estimatedCommissionBps.toFixed(2)} bps) estimados.`;
  } else if (!spread) {
    warning = `Spread sem medição real para ${spec.symbol}: usando estimativa (${spec.estimatedSpreadBps.toFixed(2)} bps).`;
  } else if (!commission) {
    warning = `Comissão ainda não medida via proposal Deriv para ${spec.symbol}: usando estimativa (${spec.estimatedCommissionBps.toFixed(2)} bps).`;
  }

  return {
    specWithRealCosts: {
      ...spec,
      estimatedSpreadBps: effectiveSpreadBps,
      estimatedCommissionBps: effectiveCommissionBps,
    },
    costProfile: {
      symbol: spec.symbol,
      spread,
      commission,
      effectiveSpreadBps,
      spreadSource,
      effectiveCommissionBps,
      commissionSource,
      warning,
    },
  };
}

export function summarizeAllRealCosts(
  store: RealCostStore,
  specs: OmniV10AssetSpec[]
): Record<string, AssetRealCostProfile> {
  const out: Record<string, AssetRealCostProfile> = {};
  const seen = new Set<string>();
  for (const s of specs) {
    seen.add(s.symbol);
    out[s.symbol] = resolveEffectiveAssetSpecWithRealCosts(s, store).costProfile;
  }
  for (const sym of Object.keys(store.spreadsBySymbol)) {
    if (seen.has(sym)) continue;
    const spread = getRealSpreadStats(store, sym);
    const commission = getRealCommissionStats(store, sym, 0);
    out[sym] = {
      symbol: sym,
      spread,
      commission,
      effectiveSpreadBps: spread?.p75Bps ?? 0,
      spreadSource: spread ? 'MEASURED_P75' : 'ESTIMATED',
      effectiveCommissionBps: commission?.measuredMedianBps ?? 0,
      commissionSource: commission ? 'MEASURED_DERIV' : 'ESTIMATED',
      warning: spread && commission ? null : 'Medição parcial de custos reais.',
    };
  }
  return out;
}
