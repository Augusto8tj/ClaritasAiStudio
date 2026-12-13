// /src/features/trading/services/calibration-service.ts
'use client';

import { getRecord, upsertRecord, type BaseEntityRecord } from '@/services/gasStore';
import type { RuleCalibration } from '../types/council';

/**
 * SERVIÇO DE CALIBRAÇÃO V6.1 (Google Sheets + Apps Script)
 * Persiste e recupera os limiares validados pelo Backtest Lead-Lag.
 * A calibração vale CALIBRATION_MAX_AGE_DAYS dias; vencida ou inválida => null ("NÃO CALIBRADO").
 */
export const CALIBRATION_MAX_AGE_DAYS = 14;

export const CalibrationService = {
  async save(userId: string, calibration: RuleCalibration): Promise<void> {
    if (!userId) return;
    await upsertRecord(
      'Calibracao_Crypto',
      userId,
      {
        ...calibration,
        id: 'rules',
        userId,
        kind: 'rules',
        timestamp: calibration.timestamp || new Date().toISOString(),
        lastRun: new Date().toISOString(),
      },
      { immediate: true }
    );
  },

  async get(userId: string): Promise<RuleCalibration | null> {
    if (!userId) return null;
    try {
      const data = await getRecord<BaseEntityRecord>('Calibracao_Crypto', userId, 'rules');
      if (!data) return null;

      let ts = Date.parse(String(data.timestamp || ''));
      if (!Number.isFinite(ts) && typeof (data.lastRun as any)?.toMillis === 'function') {
        ts = (data.lastRun as any).toMillis();
      } else if (!Number.isFinite(ts) && typeof data.lastRun === 'string') {
        ts = Date.parse(data.lastRun);
      }
      if (!Number.isFinite(ts)) return null;

      const ageDays = (Date.now() - ts) / (1000 * 3600 * 24);
      if (ageDays > CALIBRATION_MAX_AGE_DAYS || ageDays < -1) return null;

      const { lastRun: _l, id: _id, userId: _u, kind: _k, atualizadoEm: _a, ...rest } = data;
      return rest as unknown as RuleCalibration;
    } catch (e) {
      console.error('[CalibrationService] Falha ao ler calibração:', e);
      return null;
    }
  },
};
