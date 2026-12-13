// /src/features/trading/services/crypto-shadow-engine.ts
'use client';

import { getRecord, listRecords, upsertRecord, type BaseEntityRecord } from '@/services/gasStore';
import { sanitizeData } from '@/services/utils/sanitize-data';
import type { CryptoShadowTrade } from '../types/council';

let pendingCache: CryptoShadowTrade[] = [];
let lastCacheFetch = 0;
let cacheUserId: string | null = null;
let settling = false;
const CACHE_TTL = 10000;

export const CryptoShadowEngine = {
  getPendingFromCache: () => pendingCache,

  logTrade: async (userId: string, trade: Omit<CryptoShadowTrade, 'status'>) => {
    if (cacheUserId !== userId) {
      pendingCache = [];
      lastCacheFetch = 0;
      cacheUserId = userId;
    }
    const id = `shadow_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const tradeData = sanitizeData({
      ...trade,
      id,
      userId,
      status: 'pending' as const,
    });

    try {
      await upsertRecord('Trades_Shadow_Crypto', userId, tradeData, { immediate: true });
      const newTrade = { ...tradeData, id } as CryptoShadowTrade;
      pendingCache.push(newTrade);
      return { id };
    } catch (e) {
      console.error('[ShadowEngine] Falha ao logar trade:', e);
      return null;
    }
  },

  liquidate: async (
    userId: string,
    tradeId: string,
    exitPrice: number,
    result: 'won' | 'lost' | 'draw',
    pnl: number,
    exitTs: number,
    settleDelayMs: number,
    lateSettle: boolean
  ) => {
    try {
      const existing = await getRecord<BaseEntityRecord>('Trades_Shadow_Crypto', userId, tradeId);
      await upsertRecord(
        'Trades_Shadow_Crypto',
        userId,
        {
          ...(existing || {}),
          id: tradeId,
          userId,
          exitPrice,
          result,
          pnl,
          status: 'completed',
          exitTs,
          settleDelayMs,
          lateSettle,
          closedAt: new Date().toISOString(),
        },
        { immediate: true }
      );
    } catch (e) {
      console.error('[ShadowEngine] Falha ao liquidar trade:', e);
    }
  },

  settlePending: async (
    userId: string,
    getPrice: (symbol: string) => number | null,
    onResult: (symbol: string, win: boolean, pnl: number, trade: CryptoShadowTrade) => void
  ) => {
    if (!userId || settling) return;
    settling = true;
    try {
      const now = Date.now();

      if (cacheUserId !== userId) {
        pendingCache = [];
        lastCacheFetch = 0;
        cacheUserId = userId;
      }

      if (now - lastCacheFetch > CACHE_TTL) {
        try {
          const pending = await listRecords<BaseEntityRecord>('Trades_Shadow_Crypto', userId, {
            predicate: (r) => String(r.status || '') === 'pending',
          });
          pendingCache = pending as unknown as CryptoShadowTrade[];
          lastCacheFetch = now;
        } catch (e) {
          lastCacheFetch = now;
          console.error('[ShadowEngine] Erro ao sincronizar cache de shadow trades:', e);
        }
      }

      if (pendingCache.length === 0) return;

      const toSettle = pendingCache.filter((t) => {
        const entryTime = t.entryTs || new Date(t.timestamp).getTime();
        return now >= entryTime + t.duration * 1000;
      });

      for (const trade of toSettle) {
        const exitPrice = getPrice(trade.symbol);
        if (exitPrice !== null && exitPrice > 0) {
          const entryPrice = trade.entryPrice;
          let result: 'won' | 'lost' | 'draw';
          let win = false;

          if (exitPrice === entryPrice) {
            result = 'draw';
          } else {
            const isCall = trade.direction === 'CALL';
            win = isCall ? exitPrice > entryPrice : exitPrice < entryPrice;
            result = win ? 'won' : 'lost';
          }

          const stake = trade.stake || 1.0;
          const pnl =
            result === 'won'
              ? stake * (trade.payoutRatio / 100)
              : result === 'lost'
              ? -stake
              : 0;

          const exitTs = Date.now();
          const entryTs = trade.entryTs || new Date(trade.timestamp).getTime();
          const targetExpiry = entryTs + trade.duration * 1000;
          const settleDelayMs = exitTs - targetExpiry;
          const lateSettle = settleDelayMs > trade.duration * 1000 * 0.5;

          await CryptoShadowEngine.liquidate(
            userId,
            trade.id!,
            exitPrice,
            result,
            pnl,
            exitTs,
            settleDelayMs,
            lateSettle
          );

          pendingCache = pendingCache.filter((t) => t.id !== trade.id);

          if (result !== 'draw') {
            onResult(trade.symbol, win, pnl, {
              ...trade,
              result,
              pnl,
              exitPrice,
              exitTs,
              settleDelayMs,
              lateSettle,
            });
          }
        }
      }
    } finally {
      settling = false;
    }
  },
};
