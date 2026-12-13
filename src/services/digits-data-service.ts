// /src/services/digits-data-service.ts
'use client';

import { listRecords, upsertRecord, type BaseEntityRecord } from './gasStore';

export interface HistoricalTick {
  timestamp: number;
  price: number;
}

export function saveLiveTickForDigits(
  userId: string,
  symbol: string,
  tick: HistoricalTick
): void {
  if (!userId || !symbol) return;
  void upsertRecord(
    'Ticks_Digitos',
    userId,
    {
      id: `${symbol}_${tick.timestamp}`,
      userId,
      symbol,
      timestamp: tick.timestamp,
      price: tick.price,
    },
    { immediate: false }
  ).catch((err) => {
    console.error('[DigitsDataService] Falha ao salvar tick:', err);
  });
}

export async function loadHistoricalTicksForDigits(
  userId: string,
  symbol: string,
  options: { limit?: number } = {}
): Promise<HistoricalTick[]> {
  if (!userId || !symbol) return [];
  const { limit: queryLimit = 1000 } = options;
  const rows = await listRecords<BaseEntityRecord>('Ticks_Digitos', userId, {
    predicate: (r) => String(r.symbol || '') === symbol,
  });
  return rows
    .map((r) => ({
      timestamp: Number(r.timestamp || 0),
      price: Number(r.price || 0),
    }))
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-queryLimit);
}
