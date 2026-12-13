// /src/services/hf-data-service.ts
'use client';

import type { StrikeZone } from '@/features/trading/hooks/use-hf-strike-zone';
import type { StrategyType } from '@/features/trading/services/hf-strike-logic';
import type { MarketRegime } from '@/features/trading/ml/market-regime-detector';
import {
  deleteRecord,
  listRecords,
  upsertRecord,
  type BaseEntityRecord,
} from './gasStore';
import { sanitizeData } from './utils/sanitize-data';

export interface HFTradeLog {
  id?: string;
  userId: string;
  symbol: string;
  strikeZone: StrikeZone;
  execution: {
    contractId?: string;
    entryPrice: number;
    exitPrice?: number;
    result?: number;
    status: 'pending' | 'won' | 'lost';
    executedAt: string;
    closedAt?: string;
  };
  timestamp: string;
  marketRegime: MarketRegime;
  ensembleParticipants: StrategyType[];
  positionSize: {
    recommended: number;
    actual: number;
    reasoning: string[];
  };
  riskMetrics: {
    sharpeContribution: number;
    portfolioExposure: number;
  };
}

export async function saveHFTradeLog(
  userId: string,
  tradeLog: Omit<HFTradeLog, 'id' | 'userId' | 'timestamp'>
): Promise<string> {
  const id = `hf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await upsertRecord(
    'Trades_HF',
    userId,
    {
      ...sanitizeData(tradeLog),
      id,
      userId,
      status: tradeLog.execution?.status || 'pending',
      timestamp: new Date().toISOString(),
    },
    { immediate: true }
  );
  return id;
}

export async function getHFTradeLogs(
  userId: string,
  limitCount = 50
): Promise<HFTradeLog[]> {
  if (!userId) return [];
  const rows = await listRecords<BaseEntityRecord>('Trades_HF', userId);
  return (rows as unknown as HFTradeLog[])
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limitCount);
}

export async function calculateHFStats(userId: string) {
  const logs = await getHFTradeLogs(userId, 200);
  const finishedTrades = logs.filter((log) => log.execution?.status !== 'pending');

  if (finishedTrades.length === 0) {
    return {
      totalTrades: 0,
      winRate: 0,
      totalPnL: 0,
      avgConfidence: 0,
      sharpeRatio: 0,
    };
  }

  const wins = finishedTrades.filter((t) => t.execution.status === 'won').length;
  const winRate = (wins / finishedTrades.length) * 100;
  const totalPnL = finishedTrades.reduce((sum, t) => sum + (t.execution.result || 0), 0);
  const avgConfidence =
    logs.reduce((sum, t) => sum + (t.strikeZone?.confidence || 0), 0) / logs.length;

  const returns = finishedTrades.map((t) => t.execution.result || 0);
  const avgReturn = returns.reduce((a, b) => a + b, 0) / returns.length;
  const stdDev = Math.sqrt(
    returns.reduce((sq, r) => sq + Math.pow(r - avgReturn, 2), 0) / returns.length
  );
  const sharpeRatio = stdDev > 0 ? avgReturn / stdDev : 0;

  return {
    totalTrades: finishedTrades.length,
    winRate: parseFloat(winRate.toFixed(2)),
    totalPnL: parseFloat(totalPnL.toFixed(2)),
    avgConfidence: parseFloat(avgConfidence.toFixed(1)),
    sharpeRatio: parseFloat(sharpeRatio.toFixed(2)),
  };
}

export async function deleteHFTradeLog(userId: string, logId: string): Promise<void> {
  if (!userId || !logId) return;
  await deleteRecord('Trades_HF', userId, logId);
}
