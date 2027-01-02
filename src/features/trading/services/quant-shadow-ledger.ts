// /src/features/trading/services/quant-shadow-ledger.ts
/**
 * Livro-Razão de Sombra (Shadow Ledger) para os 12 Especialistas + Controle Aleatório
 * nos 10 horizontes (5t, 7t, 10t, 15s, 30s, 60s, 120s, 180s, 300s, 600s).
 */

import type { DurationUnit, TickData } from '@/lib/types';
import { wilsonInterval } from '@/features/trading/services/leadlag-backtest';
import { DEFAULT_BINARY_PAYOUT_RATIO } from '@/features/trading/services/quant-strike-orchestrator';
import {
  ALL_HORIZONS,
  HORIZON_BY_ID,
  SPECIALIST_DEFINITIONS,
  type HorizonId,
  type SpecialistDirection,
  type SpecialistId,
  type SpecialistSignal,
} from '@/features/trading/services/quant-specialists';

export const SHADOW_LEDGER_STORAGE_KEY = 'quantStrikeShadowLedger_v1';
const MAX_STORED_SETTLED_ENTRIES = 1200;

export interface ShadowEntry {
  id: string;
  specialistId: SpecialistId;
  symbol: string;
  horizonId: HorizonId;
  direction: SpecialistDirection;
  score: number;
  signalEpoch: number;
  status: 'awaiting_entry' | 'open' | 'won' | 'lost';
  entryEpoch: number | null;
  entryPrice: number | null;
  ticksElapsed: number;
  targetTicks: number | null;
  targetExpiryEpoch: number | null;
  exitEpoch: number | null;
  exitPrice: number | null;
  quotedPayoutRatio: number;
  pnlR: number;
}

export interface HorizonCellStats {
  specialistId: SpecialistId;
  horizonId: HorizonId;
  symbol: string;
  wins: number;
  losses: number;
  total: number;
  winRate: number;
  wilsonLow: number;
  wilsonHigh: number;
  netR: number;
  avgPayoutRatio: number;
  breakevenWinRate: number;
}

export interface SpecialistShadowSummary {
  specialistId: SpecialistId;
  wins: number;
  losses: number;
  total: number;
  openCount: number;
  winRate: number;
  wilsonLow: number;
  wilsonHigh: number;
  netR: number;
  avgPayoutRatio: number;
  deltaVsRandomControlPct: number | null;
  bestHorizonId: HorizonId | null;
}

interface AggregateCounter {
  wins: number;
  losses: number;
  netR: number;
  payoutSum: number;
}

export interface ShadowLedgerSnapshot {
  version: 1;
  updatedAt: number;
  aggregates: Record<string, AggregateCounter>;
  recentSettled: ShadowEntry[];
}

function makeCellKey(specialistId: SpecialistId, symbol: string, horizonId: HorizonId): string {
  return `${specialistId}::${symbol}::${horizonId}`;
}

function parseCellKey(key: string): {
  specialistId: SpecialistId;
  symbol: string;
  horizonId: HorizonId;
} | null {
  const parts = key.split('::');
  if (parts.length !== 3) return null;
  return {
    specialistId: parts[0] as SpecialistId,
    symbol: parts[1],
    horizonId: parts[2] as HorizonId,
  };
}

interface CachedPayoutQuote {
  payoutRatio: number;
  updatedAtMs: number;
}

export class ProposalQuoteCache {
  private readonly ttlMs: number;
  private readonly map = new Map<string, CachedPayoutQuote>();

  constructor(ttlMs = 60_000) {
    this.ttlMs = ttlMs;
  }

  private key(
    symbol: string,
    direction: SpecialistDirection,
    duration: number,
    unit: DurationUnit
  ): string {
    return `${symbol}::${direction}::${duration}${unit}`;
  }

  set(
    symbol: string,
    direction: SpecialistDirection,
    duration: number,
    unit: DurationUnit,
    payoutRatio: number,
    nowMs = Date.now()
  ): void {
    if (!Number.isFinite(payoutRatio) || payoutRatio <= 0 || payoutRatio > 5) return;
    this.map.set(this.key(symbol, direction, duration, unit), {
      payoutRatio,
      updatedAtMs: nowMs,
    });
  }

  get(
    symbol: string,
    direction: SpecialistDirection,
    duration: number,
    unit: DurationUnit,
    nowMs = Date.now()
  ): number | null {
    const item = this.map.get(this.key(symbol, direction, duration, unit));
    if (!item) return null;
    if (nowMs - item.updatedAtMs > this.ttlMs) return null;
    return item.payoutRatio;
  }

  getOrFallback(
    symbol: string,
    direction: SpecialistDirection,
    duration: number,
    unit: DurationUnit,
    fallback = DEFAULT_BINARY_PAYOUT_RATIO,
    nowMs = Date.now()
  ): number {
    return this.get(symbol, direction, duration, unit, nowMs) ?? fallback;
  }

  clear(): void {
    this.map.clear();
  }
}

export class QuantShadowLedger {
  private pending = new Map<string, ShadowEntry>();
  private aggregates = new Map<string, AggregateCounter>();
  private recentSettled: ShadowEntry[] = [];
  private sequence = 0;

  constructor(snapshot?: ShadowLedgerSnapshot | null) {
    if (snapshot && snapshot.version === 1) {
      if (snapshot.aggregates && typeof snapshot.aggregates === 'object') {
        for (const [k, v] of Object.entries(snapshot.aggregates)) {
          if (v && Number.isFinite(v.wins) && Number.isFinite(v.losses)) {
            this.aggregates.set(k, {
              wins: v.wins,
              losses: v.losses,
              netR: Number.isFinite(v.netR) ? v.netR : 0,
              payoutSum: Number.isFinite(v.payoutSum) ? v.payoutSum : (v.wins + v.losses) * DEFAULT_BINARY_PAYOUT_RATIO,
            });
          }
        }
      }
      if (Array.isArray(snapshot.recentSettled)) {
        this.recentSettled = snapshot.recentSettled.slice(-MAX_STORED_SETTLED_ENTRIES);
      }
    }
  }

  static fromLocalStorage(storageKey = SHADOW_LEDGER_STORAGE_KEY): QuantShadowLedger {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        return new QuantShadowLedger();
      }
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return new QuantShadowLedger();
      const parsed = JSON.parse(raw) as ShadowLedgerSnapshot;
      return new QuantShadowLedger(parsed);
    } catch {
      return new QuantShadowLedger();
    }
  }

  saveToLocalStorage(storageKey = SHADOW_LEDGER_STORAGE_KEY): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      window.localStorage.setItem(storageKey, JSON.stringify(this.toSnapshot()));
    } catch {
      // ignore quota errors
    }
  }

  toSnapshot(): ShadowLedgerSnapshot {
    const aggregatesObj: Record<string, AggregateCounter> = {};
    for (const [k, v] of this.aggregates.entries()) {
      aggregatesObj[k] = { ...v };
    }
    return {
      version: 1,
      updatedAt: Date.now(),
      aggregates: aggregatesObj,
      recentSettled: this.recentSettled.slice(-MAX_STORED_SETTLED_ENTRIES),
    };
  }

  reset(): void {
    this.pending.clear();
    this.aggregates.clear();
    this.recentSettled = [];
  }

  recordSignals(
    symbol: string,
    signalEpoch: number,
    signals: SpecialistSignal[],
    quoteCache?: ProposalQuoteCache
  ): ShadowEntry[] {
    const opened: ShadowEntry[] = [];
    for (const sig of signals) {
      if (!sig.triggered || !sig.direction) continue;
      const horizons = sig.horizons.length > 0 ? sig.horizons : ALL_HORIZONS.map((h) => h.id);
      for (const horizonId of horizons) {
        const key = makeCellKey(sig.specialistId, symbol, horizonId);
        if (this.pending.has(key)) continue;

        const spec = HORIZON_BY_ID[horizonId];
        if (!spec) continue;
        const payoutRatio = quoteCache
          ? quoteCache.getOrFallback(symbol, sig.direction, spec.duration, spec.unit)
          : DEFAULT_BINARY_PAYOUT_RATIO;

        this.sequence += 1;
        const entry: ShadowEntry = {
          id: `sh_${signalEpoch}_${this.sequence}`,
          specialistId: sig.specialistId,
          symbol,
          horizonId,
          direction: sig.direction,
          score: sig.score,
          signalEpoch,
          status: 'awaiting_entry',
          entryEpoch: null,
          entryPrice: null,
          ticksElapsed: 0,
          targetTicks: spec.ticksCount,
          targetExpiryEpoch: null,
          exitEpoch: null,
          exitPrice: null,
          quotedPayoutRatio: payoutRatio,
          pnlR: 0,
        };
        this.pending.set(key, entry);
        opened.push(entry);
      }
    }
    return opened;
  }

  processTick(symbol: string, tick: TickData): ShadowEntry[] {
    const newlySettled: ShadowEntry[] = [];

    for (const [key, entry] of this.pending.entries()) {
      if (entry.symbol !== symbol) continue;

      if (entry.status === 'awaiting_entry') {
        if (tick.epoch > entry.signalEpoch) {
          const spec = HORIZON_BY_ID[entry.horizonId];
          entry.status = 'open';
          entry.entryEpoch = tick.epoch;
          entry.entryPrice = tick.price;
          entry.ticksElapsed = 0;
          entry.targetExpiryEpoch =
            spec.durationSec !== null ? tick.epoch + spec.durationSec : null;
        }
        continue;
      }

      if (entry.status === 'open' && entry.entryPrice !== null && entry.entryEpoch !== null) {
        if (tick.epoch <= entry.entryEpoch) continue;
        entry.ticksElapsed += 1;

        const reachedTickHorizon =
          entry.targetTicks !== null && entry.ticksElapsed >= entry.targetTicks;
        const reachedTimeHorizon =
          entry.targetExpiryEpoch !== null && tick.epoch >= entry.targetExpiryEpoch;

        if (reachedTickHorizon || reachedTimeHorizon) {
          entry.exitEpoch = tick.epoch;
          entry.exitPrice = tick.price;

          const won =
            entry.direction === 'CALL'
              ? tick.price > entry.entryPrice
              : tick.price < entry.entryPrice;

          entry.status = won ? 'won' : 'lost';
          entry.pnlR = won ? Number(entry.quotedPayoutRatio.toFixed(6)) : -1;

          this.pending.delete(key);
          this.accumulate(key, won, entry.pnlR, entry.quotedPayoutRatio);
          this.recentSettled.push({ ...entry });
          if (this.recentSettled.length > MAX_STORED_SETTLED_ENTRIES) {
            this.recentSettled.shift();
          }
          newlySettled.push({ ...entry });
        }
      }
    }

    return newlySettled;
  }

  private accumulate(key: string, won: boolean, pnlR: number, payoutRatio: number): void {
    const cur = this.aggregates.get(key) ?? { wins: 0, losses: 0, netR: 0, payoutSum: 0 };
    if (won) cur.wins += 1;
    else cur.losses += 1;
    cur.netR = Number((cur.netR + pnlR).toFixed(6));
    cur.payoutSum = Number((cur.payoutSum + payoutRatio).toFixed(6));
    this.aggregates.set(key, cur);
  }

  getPendingEntries(symbol?: string): ShadowEntry[] {
    const list = Array.from(this.pending.values());
    return symbol ? list.filter((e) => e.symbol === symbol) : list;
  }

  getRecentSettled(limit = 50): ShadowEntry[] {
    return this.recentSettled.slice(-limit);
  }

  getAllHorizonStats(symbolFilter?: string): HorizonCellStats[] {
    const out: HorizonCellStats[] = [];
    for (const [key, agg] of this.aggregates.entries()) {
      const parsed = parseCellKey(key);
      if (!parsed) continue;
      if (symbolFilter && parsed.symbol !== symbolFilter) continue;
      const total = agg.wins + agg.losses;
      if (total <= 0) continue;
      const avgPayoutRatio = agg.payoutSum / total;
      const breakevenWinRate = 1 / (1 + avgPayoutRatio);
      const [wilsonLow, wilsonHigh] = wilsonInterval(agg.wins, total);
      out.push({
        specialistId: parsed.specialistId,
        horizonId: parsed.horizonId,
        symbol: parsed.symbol,
        wins: agg.wins,
        losses: agg.losses,
        total,
        winRate: agg.wins / total,
        wilsonLow,
        wilsonHigh,
        netR: agg.netR,
        avgPayoutRatio,
        breakevenWinRate,
      });
    }
    return out;
  }

  getSpecialistShadowSummary(
    specialistId: SpecialistId,
    symbolFilter?: string
  ): SpecialistShadowSummary {
    const cells = this.getAllHorizonStats(symbolFilter).filter(
      (c) => c.specialistId === specialistId
    );
    const openCount = this.getPendingEntries(symbolFilter).filter(
      (e) => e.specialistId === specialistId
    ).length;

    let wins = 0;
    let losses = 0;
    let netR = 0;
    let payoutWeighted = 0;
    let bestHorizonId: HorizonId | null = null;
    let bestHorizonNet = -Infinity;

    for (const c of cells) {
      wins += c.wins;
      losses += c.losses;
      netR += c.netR;
      payoutWeighted += c.avgPayoutRatio * c.total;
      if (c.total >= 5 && c.netR > bestHorizonNet) {
        bestHorizonNet = c.netR;
        bestHorizonId = c.horizonId;
      }
    }

    const total = wins + losses;
    const winRate = total > 0 ? wins / total : 0;
    const avgPayoutRatio = total > 0 ? payoutWeighted / total : DEFAULT_BINARY_PAYOUT_RATIO;
    const [wilsonLow, wilsonHigh] = total > 0 ? wilsonInterval(wins, total) : [0, 0];

    let deltaVsRandomControlPct: number | null = null;
    if (specialistId !== 'random_control' && total > 0) {
      const randomCells = this.getAllHorizonStats(symbolFilter).filter(
        (c) => c.specialistId === 'random_control'
      );
      const rWins = randomCells.reduce((acc, c) => acc + c.wins, 0);
      const rTotal = randomCells.reduce((acc, c) => acc + c.total, 0);
      if (rTotal > 0) {
        deltaVsRandomControlPct = Number(((winRate - rWins / rTotal) * 100).toFixed(2));
      }
    }

    return {
      specialistId,
      wins,
      losses,
      total,
      openCount,
      winRate,
      wilsonLow,
      wilsonHigh,
      netR: Number(netR.toFixed(4)),
      avgPayoutRatio: Number(avgPayoutRatio.toFixed(4)),
      deltaVsRandomControlPct,
      bestHorizonId,
    };
  }

  getAllSpecialistSummaries(symbolFilter?: string): Record<SpecialistId, SpecialistShadowSummary> {
    const map = {} as Record<SpecialistId, SpecialistShadowSummary>;
    for (const def of SPECIALIST_DEFINITIONS) {
      map[def.id] = this.getSpecialistShadowSummary(def.id, symbolFilter);
    }
    return map;
  }
}
