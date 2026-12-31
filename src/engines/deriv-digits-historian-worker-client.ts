import type {
  HistorianAuditReport,
  HistorianControlTestResult,
} from './deriv-digits-historian-engine';
import {
  handleHistorianWorkerMessage,
  type HistorianAuditWorkerPayload,
  type HistorianControlTestWorkerPayload,
  type HistorianWorkerRequest,
  type HistorianWorkerResponse,
} from './deriv-digits-historian.worker';

export class HistorianCancelledError extends Error {
  constructor(message = 'Operação da Historiadora cancelada.') {
    super(message);
    this.name = 'AbortError';
  }
}

export function isHistorianCancelledError(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof HistorianCancelledError) return true;
  if (typeof error === 'object' && 'name' in error && (error as { name?: string }).name === 'AbortError') {
    return true;
  }
  return false;
}

export interface HistorianWorkerLike {
  postMessage: (message: HistorianWorkerRequest) => void;
  terminate: () => void;
  addEventListener: (
    type: 'message' | 'error',
    listener: (event: any) => void
  ) => void;
  removeEventListener: (
    type: 'message' | 'error',
    listener: (event: any) => void
  ) => void;
}

type WorkerChannel = 'audit' | 'control';

interface PendingWorkerJob<T> {
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
  cleanup: () => void;
}

interface WorkerSlot {
  worker: HistorianWorkerLike | null;
  pending: Map<number, PendingWorkerJob<any>>;
}

const slots: Record<WorkerChannel, WorkerSlot> = {
  audit: { worker: null, pending: new Map() },
  control: { worker: null, pending: new Map() },
};

let nextJobId = 1;
let customWorkerFactory: (() => HistorianWorkerLike) | null = null;

/**
 * Permite injetar um factory de Worker em testes automatizados (sem alterar produção).
 */
export function setHistorianWorkerFactory(factory: (() => HistorianWorkerLike) | null): void {
  terminateAllHistorianWorkers();
  customWorkerFactory = factory;
}

function createWorkerInstance(): HistorianWorkerLike | null {
  if (customWorkerFactory) {
    return customWorkerFactory();
  }
  if (typeof Worker === 'undefined') {
    return null;
  }
  try {
    return new Worker(
      new URL('./deriv-digits-historian.worker.ts', import.meta.url),
      { type: 'module' }
    ) as unknown as HistorianWorkerLike;
  } catch {
    return null;
  }
}

function terminateChannelWorker(channel: WorkerChannel, reason?: Error): void {
  const slot = slots[channel];
  const activeWorker = slot.worker;
  slot.worker = null;

  if (activeWorker) {
    try {
      activeWorker.terminate();
    } catch {
      // ignore terminate error
    }
  }

  if (slot.pending.size > 0) {
    const cancelErr = reason ?? new HistorianCancelledError();
    const jobs = Array.from(slot.pending.values());
    slot.pending.clear();
    for (const job of jobs) {
      job.cleanup();
      job.reject(cancelErr);
    }
  }
}

export function terminateAllHistorianWorkers(): void {
  terminateChannelWorker('audit');
  terminateChannelWorker('control');
}

function ensureChannelWorker(channel: WorkerChannel): HistorianWorkerLike | null {
  const slot = slots[channel];
  if (slot.worker) return slot.worker;
  const created = createWorkerInstance();
  if (!created) return null;

  const onMessage = (event: MessageEvent<HistorianWorkerResponse>) => {
    const data = event?.data;
    if (!data || typeof data.id !== 'number') return;
    const job = slot.pending.get(data.id);
    if (!job) return;
    slot.pending.delete(data.id);
    job.cleanup();
    if (data.type === 'ERROR') {
      job.reject(new Error(data.error));
    } else if (data.type === 'AUDIT_RESULT') {
      job.resolve(data.report);
    } else if (data.type === 'CONTROL_RESULT') {
      job.resolve(data.result);
    }
  };

  const onError = (event: ErrorEvent) => {
    const errMsg = event?.message || 'Erro inesperado no Web Worker da Historiadora.';
    terminateChannelWorker(channel, new Error(errMsg));
  };

  created.addEventListener('message', onMessage);
  created.addEventListener('error', onError);
  slot.worker = created;
  return created;
}

function dispatchToWorkerOrYield<T>(
  channel: WorkerChannel,
  requestFactory: (id: number) => HistorianWorkerRequest,
  signal?: AbortSignal
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new HistorianCancelledError());
  }

  const worker = ensureChannelWorker(channel);
  const id = nextJobId++;
  const request = requestFactory(id);

  // Caminho principal (navegador): executa no Web Worker dedicado fora da thread principal
  if (worker) {
    return new Promise<T>((resolve, reject) => {
      const slot = slots[channel];
      const onAbort = () => {
        if (!slot.pending.has(id)) return;
        // Encerra o worker imediatamente para interromper o uso de CPU da auditoria/controle descartados
        terminateChannelWorker(channel, new HistorianCancelledError());
      };

      const cleanup = () => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }

      slot.pending.set(id, { resolve, reject, cleanup });
      try {
        worker.postMessage(request);
      } catch (err) {
        slot.pending.delete(id);
        cleanup();
        reject(err instanceof Error ? err : new Error('Falha ao enviar tarefa ao Web Worker.'));
      }
    });
  }

  // Fallback seguro (SSR / ambiente sem Web Worker): cede a event loop via setTimeout(0)
  // permitindo que ticks e liquidações sejam processados, respeitando AbortSignal antes e depois.
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new HistorianCancelledError());
    };

    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal?.aborted) {
        reject(new HistorianCancelledError());
        return;
      }
      const response = handleHistorianWorkerMessage(request);
      if (signal?.aborted) {
        reject(new HistorianCancelledError());
        return;
      }
      if (response.type === 'ERROR') {
        reject(new Error(response.error));
      } else if (response.type === 'AUDIT_RESULT') {
        resolve(response.report as unknown as T);
      } else {
        resolve(response.result as unknown as T);
      }
    }, 0);

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export function runHistorianAuditInWorker(
  payload: HistorianAuditWorkerPayload,
  options?: { signal?: AbortSignal }
): Promise<HistorianAuditReport> {
  return dispatchToWorkerOrYield<HistorianAuditReport>(
    'audit',
    (id) => ({ id, type: 'RUN_AUDIT', payload }),
    options?.signal
  );
}

export function runHistorianControlTestInWorker(
  payload: HistorianControlTestWorkerPayload = {},
  options?: { signal?: AbortSignal }
): Promise<HistorianControlTestResult> {
  return dispatchToWorkerOrYield<HistorianControlTestResult>(
    'control',
    (id) => ({ id, type: 'RUN_CONTROL_TEST', payload }),
    options?.signal
  );
}
