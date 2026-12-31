import type { LiveDigitPayoutMap } from './deriv-digits-casino-engine';
import {
  runHistorianAudit,
  runHistorianControlTest,
  type HistorianAuditReport,
  type HistorianControlTestResult,
  type HistorianTickSample,
} from './deriv-digits-historian-engine';

export interface HistorianAuditWorkerPayload {
  symbol: string;
  ticks: readonly HistorianTickSample[];
  payouts?: LiveDigitPayoutMap;
  minHoldoutTrades?: number;
  trainRatio?: number;
  maxHouseEdgePct?: number;
}

export interface HistorianControlTestWorkerPayload {
  trials?: number;
  sampleSizePerTrial?: number;
  payouts?: LiveDigitPayoutMap;
  fairZeroEv?: boolean;
  minHoldoutTrades?: number;
  seedBase?: number;
}

export type HistorianWorkerRequest =
  | {
      id: number;
      type: 'RUN_AUDIT';
      payload: HistorianAuditWorkerPayload;
    }
  | {
      id: number;
      type: 'RUN_CONTROL_TEST';
      payload: HistorianControlTestWorkerPayload;
    };

export type HistorianWorkerResponse =
  | {
      id: number;
      type: 'AUDIT_RESULT';
      report: HistorianAuditReport;
    }
  | {
      id: number;
      type: 'CONTROL_RESULT';
      result: HistorianControlTestResult;
    }
  | {
      id: number;
      type: 'ERROR';
      error: string;
    };

/**
 * Manipulador puro das mensagens do Web Worker da Historiadora.
 * Exportado para permitir testes unitários e de protocolo determinísticos.
 */
export function handleHistorianWorkerMessage(
  request: HistorianWorkerRequest
): HistorianWorkerResponse {
  try {
    if (request.type === 'RUN_AUDIT') {
      const report = runHistorianAudit({
        symbol: request.payload.symbol,
        ticks: request.payload.ticks,
        payouts: request.payload.payouts,
        minHoldoutTrades: request.payload.minHoldoutTrades,
        trainRatio: request.payload.trainRatio,
        maxHouseEdgePct: request.payload.maxHouseEdgePct,
      });
      return { id: request.id, type: 'AUDIT_RESULT', report };
    }

    if (request.type === 'RUN_CONTROL_TEST') {
      const result = runHistorianControlTest({
        trials: request.payload.trials,
        sampleSizePerTrial: request.payload.sampleSizePerTrial,
        payouts: request.payload.payouts,
        fairZeroEv: request.payload.fairZeroEv,
        minHoldoutTrades: request.payload.minHoldoutTrades,
        seedBase: request.payload.seedBase,
      });
      return { id: request.id, type: 'CONTROL_RESULT', result };
    }

    return {
      id: (request as { id?: number }).id ?? 0,
      type: 'ERROR',
      error: 'Tipo de mensagem desconhecido no worker da Historiadora.',
    };
  } catch (err) {
    return {
      id: request.id,
      type: 'ERROR',
      error: err instanceof Error ? err.message : 'Erro interno no worker da Historiadora.',
    };
  }
}

interface WorkerGlobalScopeLike {
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<HistorianWorkerRequest>) => void
  ) => void;
  postMessage: (message: HistorianWorkerResponse) => void;
}

const maybeWorkerGlobal = globalThis as unknown as Partial<WorkerGlobalScopeLike> & {
  document?: unknown;
};

if (
  typeof maybeWorkerGlobal.document === 'undefined' &&
  typeof maybeWorkerGlobal.addEventListener === 'function' &&
  typeof maybeWorkerGlobal.postMessage === 'function'
) {
  maybeWorkerGlobal.addEventListener('message', (event: MessageEvent<HistorianWorkerRequest>) => {
    if (!event?.data || typeof event.data.type !== 'string') return;
    const response = handleHistorianWorkerMessage(event.data);
    maybeWorkerGlobal.postMessage?.(response);
  });
}
