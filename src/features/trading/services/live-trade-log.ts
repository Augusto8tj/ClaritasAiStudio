// /src/features/trading/services/live-trade-log.ts
'use client';

import { getRecord, upsertRecord, type BaseEntityRecord } from '@/services/gasStore';
import { sanitizeData } from '@/services/utils/sanitize-data';

export interface LiveTradeEntry {
  symbol: string;
  direction: 'CALL' | 'PUT';
  contract: string;
  stake: number;
  payout: number;
  duration: number;
  durationUnit: string;
  spotAtDecision: number;
  spotAtPurchase: number;
  slippagePips: number;
  decisionLatencyMs: number;
  executionLatencyMs: number;
  totalLatencyMs: number;
  rule: string;
  gravityState: string;
  confidence: number;
  sentinelScore: number;
  entropy: number;
  signalTs: number;
  decisionTs: number;
  purchaseTs: number;
  status: 'pending' | 'won' | 'lost';
  accountType: string;
}

export async function logLiveTrade(userId: string, trade: LiveTradeEntry) {
  if (!userId) return null;
  try {
    const id = `live_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    await upsertRecord(
      'Trades_Live_Crypto',
      userId,
      sanitizeData({
        ...trade,
        id,
        userId,
        profit: 0,
        timestamp: new Date().toISOString(),
      }),
      { immediate: true }
    );
    return id;
  } catch (e) {
    console.error('[LiveLog] Falha ao registrar trade institucional:', e);
    return null;
  }
}

export async function updateLiveTradeResult(
  userId: string,
  docId: string,
  result: { status: 'won' | 'lost'; profit: number; exitSpot: number; closedTs: number }
) {
  if (!userId || !docId) return;
  try {
    const existing = await getRecord<BaseEntityRecord>('Trades_Live_Crypto', userId, docId);
    await upsertRecord(
      'Trades_Live_Crypto',
      userId,
      {
        ...(existing || {}),
        ...result,
        id: docId,
        userId,
        closedAt: new Date().toISOString(),
      },
      { immediate: true }
    );
  } catch (e) {
    console.error('[LiveLog] Falha ao atualizar resultado do trade:', e);
  }
}
