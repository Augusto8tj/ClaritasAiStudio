import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIVE_DIGIT_PAYOUTS } from '../deriv-digits-casino-engine';
import { generateSyntheticUniformDigitTicks } from '../deriv-digits-historian-engine';
import {
  handleHistorianWorkerMessage,
  type HistorianWorkerRequest,
  type HistorianWorkerResponse,
} from '../deriv-digits-historian.worker';
import {
  HistorianCancelledError,
  isHistorianCancelledError,
  runHistorianAuditInWorker,
  runHistorianControlTestInWorker,
  setHistorianWorkerFactory,
  terminateAllHistorianWorkers,
  type HistorianWorkerLike,
} from '../deriv-digits-historian-worker-client';

class InMemoryHistorianWorker implements HistorianWorkerLike {
  public terminated = false;
  public postedRequests: HistorianWorkerRequest[] = [];
  private listeners: Record<'message' | 'error', Set<(ev: any) => void>> = {
    message: new Set(),
    error: new Set(),
  };

  constructor(private readonly mode: 'async-auto' | 'manual' = 'async-auto') {}

  addEventListener(type: 'message' | 'error', listener: (ev: any) => void): void {
    this.listeners[type].add(listener);
  }

  removeEventListener(type: 'message' | 'error', listener: (ev: any) => void): void {
    this.listeners[type].delete(listener);
  }

  postMessage(message: HistorianWorkerRequest): void {
    this.postedRequests.push(message);
    if (this.mode === 'async-auto') {
      queueMicrotask(() => {
        if (this.terminated) return;
        const response = handleHistorianWorkerMessage(message);
        this.emitResponse(response);
      });
    }
  }

  emitResponse(response: HistorianWorkerResponse): void {
    if (this.terminated) return;
    for (const listener of this.listeners.message) {
      listener({ data: response });
    }
  }

  terminate(): void {
    this.terminated = true;
    this.listeners.message.clear();
    this.listeners.error.clear();
  }
}

describe('FASE 4 — Web Worker da Historiadora (auditoria e teste de controle)', () => {
  afterEach(() => {
    setHistorianWorkerFactory(null);
    terminateAllHistorianWorkers();
  });

  it('executa auditoria e teste de controle via protocolo de mensagens do Web Worker fora da thread principal', async () => {
    const createdWorkers: InMemoryHistorianWorker[] = [];
    setHistorianWorkerFactory(() => {
      const w = new InMemoryHistorianWorker('async-auto');
      createdWorkers.push(w);
      return w;
    });

    const ticks = generateSyntheticUniformDigitTicks(1500, 424242);
    const report = await runHistorianAuditInWorker({
      symbol: '1HZ10V',
      ticks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      minHoldoutTrades: 40,
      maxHouseEdgePct: 4.0,
    });

    expect(report.symbol).toBe('1HZ10V');
    expect(report.totalTicks).toBe(1500);
    expect(report.minimumDetectableEv.holdoutTicks).toBe(report.holdoutTicks);
    expect(createdWorkers.length).toBe(1);
    expect(createdWorkers[0]!.postedRequests[0]?.type).toBe('RUN_AUDIT');

    const ctrl = await runHistorianControlTestInWorker({
      trials: 10,
      sampleSizePerTrial: 1000,
      fairZeroEv: true,
      seedBase: 4001,
    });

    expect(ctrl.trials).toBe(10);
    expect(ctrl.payoutMode).toBe('FAIR_ZERO_EV');
    expect(ctrl.falsePositiveCi95LowPct).toBeLessThanOrEqual(ctrl.falsePositiveRatePct);
    expect(ctrl.falsePositiveCi95HighPct).toBeGreaterThanOrEqual(ctrl.falsePositiveRatePct);
    // Canal separado para teste de controle (não bloqueia nem compete com o canal de auditoria)
    expect(createdWorkers.length).toBe(2);
    expect(createdWorkers[1]!.postedRequests[0]?.type).toBe('RUN_CONTROL_TEST');
  });

  it('encerra (terminate) o Web Worker imediatamente ao cancelar via AbortSignal e permite novo trabalho limpo', async () => {
    const workers: InMemoryHistorianWorker[] = [];
    setHistorianWorkerFactory(() => {
      const mode = workers.length === 0 ? 'manual' : 'async-auto';
      const w = new InMemoryHistorianWorker(mode);
      workers.push(w);
      return w;
    });

    const controller = new AbortController();
    const ticks = generateSyntheticUniformDigitTicks(1200, 777);

    const pendingPromise = runHistorianAuditInWorker(
      {
        symbol: '1HZ10V',
        ticks,
        payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
      },
      { signal: controller.signal }
    );

    expect(workers.length).toBe(1);
    expect(workers[0]!.terminated).toBe(false);

    // Cancela a auditoria no meio da execução
    controller.abort();

    await expect(pendingPromise).rejects.toThrow(HistorianCancelledError);
    expect(workers[0]!.terminated).toBe(true);

    // Mesmo que o worker antigo tentasse responder tarde, foi terminado; novo job cria um worker limpo
    const freshReport = await runHistorianAuditInWorker({
      symbol: '1HZ25V',
      ticks,
      payouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
    });
    expect(workers.length).toBe(2);
    expect(workers[1]!.terminated).toBe(false);
    expect(freshReport.symbol).toBe('1HZ25V');
  });

  it('rejeita imediatamente com AbortError quando chamado com AbortSignal já abortado', async () => {
    const factorySpy = vi.fn(() => new InMemoryHistorianWorker('async-auto'));
    setHistorianWorkerFactory(factorySpy);

    const controller = new AbortController();
    controller.abort();

    let caught: unknown = null;
    try {
      await runHistorianControlTestInWorker(
        { trials: 5, sampleSizePerTrial: 500, fairZeroEv: true },
        { signal: controller.signal }
      );
    } catch (err) {
      caught = err;
    }
    expect(isHistorianCancelledError(caught)).toBe(true);
    expect(factorySpy).not.toHaveBeenCalled();
  });
});
