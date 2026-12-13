// /src/services/financial-data-service-v3.ts
'use client';

/**
 * Serviço de dados V3 (IA Lab) migrado para Google Sheets + Apps Script (gasStore).
 */
import type { EnhancedRobotPerformance, TradeDecisionLog } from '@/lib/types';
import type { EvolutionEvent } from '@/features/trading/hooks/use-strategy-evolution-v3';
import {
  deleteRecord,
  getRecord,
  listRecords,
  upsertRecord,
  type BaseEntityRecord,
} from './gasStore';
import { sanitizeData } from './utils/sanitize-data';

// --- Trading Robot Performance V3 ---

export async function saveRobotPerformanceV3(
  userId: string,
  performance: EnhancedRobotPerformance[]
): Promise<void> {
  if (!userId) return;
  await upsertRecord(
    'Performance_Robos',
    userId,
    {
      id: 'robot_council_v3',
      userId,
      version: 'v3',
      robotsJSON: sanitizeData(performance),
    },
    { immediate: false }
  );
}

export async function loadRobotPerformanceV3(
  userId: string
): Promise<EnhancedRobotPerformance[] | null> {
  if (!userId) return null;
  const doc = await getRecord<BaseEntityRecord>(
    'Performance_Robos',
    userId,
    'robot_council_v3'
  );
  if (!doc) return null;
  const robots = Array.isArray(doc.robotsJSON) ? doc.robotsJSON : [];
  return robots.map((robot: any) => ({
    ...robot,
    tradeHistory: robot.tradeHistory || [],
  }));
}

// --- Trading Decision Log V3 ---

export async function saveTradeDecisionV3(userId: string, log: TradeDecisionLog): Promise<void> {
  if (!userId) return;
  await upsertRecord(
    'Logs_Decisoes',
    userId,
    {
      ...sanitizeData(log),
      id: log.id || `dec_v3_${Date.now()}`,
      userId,
      version: 'v3',
    },
    { immediate: true }
  );
}

export async function getTradeDecisionLogsV3(userId: string): Promise<TradeDecisionLog[]> {
  if (!userId) return [];
  const rows = await listRecords<BaseEntityRecord>('Logs_Decisoes', userId, {
    predicate: (r) => String(r.version || '') === 'v3',
  });
  return (rows as unknown as TradeDecisionLog[]).sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

// --- Evolution History V3 ---

export async function saveEvolutionHistoryV3(
  userId: string,
  history: EvolutionEvent[],
  assetSymbol: string
): Promise<void> {
  if (!userId || !history || !assetSymbol) return;
  const serialized = history.map((event) => ({
    ...event,
    timestamp:
      event.timestamp instanceof Date ? event.timestamp.toISOString() : String(event.timestamp),
  }));
  await upsertRecord(
    'Historico_Evolucao',
    userId,
    {
      id: `v3_${assetSymbol}`,
      userId,
      version: 'v3',
      assetSymbol,
      historyJSON: sanitizeData(serialized),
    },
    { immediate: false }
  );
}

export async function loadEvolutionHistoryV3(
  userId: string,
  assetSymbol: string
): Promise<EvolutionEvent[]> {
  if (!userId || !assetSymbol) return [];
  const doc = await getRecord<BaseEntityRecord>(
    'Historico_Evolucao',
    userId,
    `v3_${assetSymbol}`
  );
  if (!doc || !Array.isArray(doc.historyJSON)) return [];
  return doc.historyJSON
    .map((event: any) => ({
      ...event,
      timestamp: new Date(event.timestamp),
    }))
    .sort((a: EvolutionEvent, b: EvolutionEvent) => b.timestamp.getTime() - a.timestamp.getTime());
}

export async function clearEvolutionHistoryV3(
  userId: string,
  assetSymbol: string
): Promise<void> {
  if (!userId || !assetSymbol) return;
  await deleteRecord('Historico_Evolucao', userId, `v3_${assetSymbol}`);
}

export async function deleteEvolutionEventV3(
  userId: string,
  eventTimestamp: string,
  assetSymbol: string
): Promise<void> {
  if (!userId || !assetSymbol) return;
  const currentHistory = await loadEvolutionHistoryV3(userId, assetSymbol);
  const newHistory = currentHistory.filter(
    (event) => event.timestamp.toISOString() !== eventTimestamp
  );
  if (newHistory.length < currentHistory.length) {
    await saveEvolutionHistoryV3(userId, newHistory, assetSymbol);
  }
}
