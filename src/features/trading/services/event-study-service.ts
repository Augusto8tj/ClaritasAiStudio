// /src/features/trading/services/event-study-service.ts
'use client';

import { upsertRecord } from '@/services/gasStore';
import { sanitizeData } from '@/services/utils/sanitize-data';

export interface EventStudyEntry {
  symbol: string;
  btcZScore: number;
  btcDirection: 'UP' | 'DOWN';
  timestamp: number;
  altPriceT0: number;
  horizons: {
    seconds: number;
    altPriceTN?: number;
    returns?: number;
    directionMatch?: boolean;
  }[];
}

export const EventStudyService = {
  async recordImpulseEvent(userId: string, entry: EventStudyEntry) {
    if (!userId) return;
    try {
      await upsertRecord(
        'Estudo_Eventos',
        userId,
        sanitizeData({
          ...entry,
          id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          userId,
          status: 'captured',
          timestamp: new Date().toISOString(),
        }),
        { immediate: false }
      );
    } catch (e) {
      console.error('[EventStudy] Erro ao gravar evento:', e);
    }
  },
};
