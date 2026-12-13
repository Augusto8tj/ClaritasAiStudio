// /src/features/trading/services/trade-memory-service.ts
'use client';

import { deleteRecord, getRecord, upsertRecord, type BaseEntityRecord } from '@/services/gasStore';
import type { TradeMemoryBuffer, TradePostMortem } from '../types/council';

export class TradeMemoryManager {
  private static MAX_BUFFER_SIZE = 20;

  public static async getBuffer(
    userId: string,
    symbol = 'default'
  ): Promise<TradeMemoryBuffer> {
    if (!userId) return { wins: [], losses: [] };
    const doc = await getRecord<BaseEntityRecord>('Memoria_Quant', userId, `v3_${symbol}`);
    if (!doc) return { wins: [], losses: [] };
    return {
      wins: Array.isArray(doc.winsJSON) ? doc.winsJSON : [],
      losses: Array.isArray(doc.lossesJSON) ? doc.lossesJSON : [],
    };
  }

  public static async addTrade(
    userId: string,
    symbol: string,
    trade: TradePostMortem
  ): Promise<void> {
    if (!userId) return;
    const buffer = await this.getBuffer(userId, symbol);
    const isWin = trade.result === 'WIN';
    const targetArray = isWin ? [...buffer.wins] : [...buffer.losses];

    if (targetArray.some((t) => t.id === trade.id)) return;

    targetArray.push(trade);
    if (targetArray.length > this.MAX_BUFFER_SIZE) {
      targetArray.shift();
    }

    await upsertRecord(
      'Memoria_Quant',
      userId,
      {
        id: `v3_${symbol}`,
        userId,
        version: 'v3',
        symbol,
        winsJSON: isWin ? targetArray : buffer.wins,
        lossesJSON: isWin ? buffer.losses : targetArray,
      },
      { immediate: false }
    );
  }

  public static async clearBuffer(userId: string, symbol = 'default'): Promise<void> {
    if (!userId) return;
    await deleteRecord('Memoria_Quant', userId, `v3_${symbol}`);
  }

  public static formatBufferForPrompt(buffer: TradeMemoryBuffer): string {
    const recentLosses = buffer.losses
      .slice(-5)
      .map(
        (l) =>
          `- [LOSS] ${l.contract} | Vol: ${l.volatilityYangZhang.toFixed(2)} | Causa: ${l.failureDiagnosis || 'Anomalia detectada'}`
      )
      .join('\n');

    const recentWins = buffer.wins
      .slice(-5)
      .map(
        (w) =>
          `- [WIN] ${w.contract} | RSI: ${w.rsi.toFixed(1)} | Padrão: ${w.candlePattern}`
      )
      .join('\n');

    return `
### HISTÓRICO DE APRENDIZADO RECENTE (CONTEXTO)
PADRÕES DE ERRO A EVITAR (Últimos Losses):
${recentLosses || 'Nenhum erro registrado ainda.'}

PADRÕES DE SUCESSO A REPETIR (Últimos Wins):
${recentWins || 'Nenhuma vitória registrada ainda.'}
`;
  }
}
