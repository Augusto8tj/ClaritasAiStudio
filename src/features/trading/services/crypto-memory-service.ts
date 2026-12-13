// /src/features/trading/services/crypto-memory-service.ts
'use client';

import { getRecord, upsertRecord, type BaseEntityRecord } from '@/services/gasStore';
import type { TradeMemoryBuffer } from '../types/council';

const COOLDOWN_MINUTES = 15;

export class CryptoMemoryManager {
  private static MAX_BUFFER_SIZE = 20;

  public static async getBuffer(userId: string, symbol: string): Promise<TradeMemoryBuffer> {
    if (!userId || !symbol) return { wins: [], losses: [] };
    const doc = await getRecord<BaseEntityRecord>('Memoria_Quant', userId, `v4_${symbol}`);
    if (!doc) return { wins: [], losses: [] };
    return {
      wins: Array.isArray(doc.winsJSON) ? doc.winsJSON : [],
      losses: Array.isArray(doc.lossesJSON) ? doc.lossesJSON : [],
    };
  }

  public static checkPatternCooldown(buffer: TradeMemoryBuffer, currentRegime: string) {
    const recentLosses = buffer.losses.slice(-2);
    if (recentLosses.length < 2) return { active: false };

    const allFailuresInRegime = recentLosses.every((l) => (l as any).btcRegime === currentRegime);
    const lastFailureTime = recentLosses[recentLosses.length - 1].timestamp;
    const minutesSince = (Date.now() - lastFailureTime) / 60000;

    if (allFailuresInRegime && minutesSince < COOLDOWN_MINUTES) {
      return {
        active: true,
        reason: `BLOQUEIO_PADRÃO: ${recentLosses.length} falhas em '${currentRegime}' há ${minutesSince.toFixed(0)} min.`,
      };
    }

    if (allFailuresInRegime) {
      return { warning: `CUIDADO: Histórico de falhas frequentes em regime '${currentRegime}'.` };
    }

    return { active: false };
  }

  public static async addTrade(userId: string, symbol: string, trade: any): Promise<void> {
    if (!userId || !symbol) return;
    const buffer = await this.getBuffer(userId, symbol);
    const isWin = trade.result === 'WIN';
    const targetArray = isWin ? [...buffer.wins] : [...buffer.losses];

    targetArray.push(trade);
    if (targetArray.length > this.MAX_BUFFER_SIZE) targetArray.shift();

    await upsertRecord(
      'Memoria_Quant',
      userId,
      {
        id: `v4_${symbol}`,
        userId,
        version: 'v4',
        symbol,
        winsJSON: isWin ? targetArray : buffer.wins,
        lossesJSON: isWin ? buffer.losses : targetArray,
      },
      { immediate: false }
    );
  }

  public static formatBufferForPrompt(buffer: TradeMemoryBuffer): string {
    const recentLosses = buffer.losses
      .slice(-3)
      .map(
        (l) =>
          `- [LOSS] Regime: ${(l as any).btcRegime} | Corr: ${(l as any).gravityCorrelation?.toFixed(2)} | Entropia: ${(l as any).councilEntropy?.toFixed(2)}`
      )
      .join('\n');

    return `
### MEMÓRIA ANTI-ERRO (POST-MORTEM V5)
ÚLTIMAS FALHAS REGISTRADAS (NÃO REPITA ESTES SETUPS):
${recentLosses || 'Nenhum erro fatal registrado.'}
`;
  }
}
