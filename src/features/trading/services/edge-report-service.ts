// /src/features/trading/services/edge-report-service.ts
'use client';

import { getRecord, upsertRecord, type BaseEntityRecord } from '@/services/gasStore';
import type { RuleEdgeStats } from '../types/council';

export const getRuleEdgeStats = async (
  userId: string,
  rule: string,
  gravity: string,
  symbol: string
): Promise<RuleEdgeStats> => {
  const key = `${rule}_${gravity}_${symbol}`.replace(/\//g, '_');

  try {
    const doc = await getRecord<BaseEntityRecord>('Estatisticas_Edge', userId, key);
    if (doc) {
      return {
        rule: String(doc.rule || rule),
        gravityState: String(doc.gravityState || gravity),
        symbol: String(doc.symbol || symbol),
        n: Number(doc.n || 0),
        wins: Number(doc.wins || 0),
        pnl: Number(doc.pnl || 0),
        posteriorMean: Number(doc.posteriorMean ?? 0.5),
        lowerBound: Number(doc.lowerBound || 0),
        avgProfit: Number(doc.avgProfit || 0),
        avgLoss: Number(doc.avgLoss || 0),
        profitFactor: Number(doc.profitFactor || 0),
        maxDrawdown: Number(doc.maxDrawdown || 0),
      };
    }
  } catch (e) {
    console.error(`[EdgeReport] Falha ao ler stats para ${key}:`, e);
  }

  return {
    rule,
    gravityState: gravity,
    symbol,
    n: 0,
    wins: 0,
    pnl: 0,
    posteriorMean: 0.5,
    lowerBound: 0,
    avgProfit: 0,
    avgLoss: 0,
    profitFactor: 0,
    maxDrawdown: 0,
  };
};

export const updateRuleEdgeStats = async (
  userId: string,
  symbol: string,
  rule: string,
  gravity: string,
  win: boolean,
  pnl: number
) => {
  if (!userId) return;

  const stats = await getRuleEdgeStats(userId, rule, gravity, symbol);
  const newN = stats.n + 1;
  const newWins = stats.wins + (win ? 1 : 0);
  const newPnL = stats.pnl + pnl;

  // Wilson Lower Bound (95% confiança)
  const p = newWins / newN;
  const z = 1.96;
  const denominator = 1 + (z * z) / newN;
  const centerProbability = p + (z * z) / (2 * newN);
  const spread = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * newN)) / newN);
  const lowerBound = (centerProbability - spread) / denominator;

  const updated: RuleEdgeStats = {
    ...stats,
    n: newN,
    wins: newWins,
    pnl: newPnL,
    posteriorMean: p,
    lowerBound: Math.max(0, lowerBound),
  };

  const key = `${rule}_${gravity}_${symbol}`.replace(/\//g, '_');

  try {
    await upsertRecord(
      'Estatisticas_Edge',
      userId,
      {
        ...updated,
        id: key,
        key,
        userId,
        lastUpdate: new Date().toISOString(),
      },
      { immediate: false }
    );
  } catch (e) {
    console.error('[EdgeReport] Falha ao atualizar stats:', e);
  }
};