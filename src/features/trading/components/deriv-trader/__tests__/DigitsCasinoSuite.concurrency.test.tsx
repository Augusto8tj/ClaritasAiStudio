import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DigitsCasinoSuite } from '../DigitsCasinoSuite';
import {
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  createInitialCasinoSessionState,
} from '@/engines/deriv-digits-casino-engine';
import {
  handleHistorianWorkerMessage,
  type HistorianWorkerRequest,
} from '@/engines/deriv-digits-historian.worker';
import {
  setHistorianWorkerFactory,
  terminateAllHistorianWorkers,
  type HistorianWorkerLike,
} from '@/engines/deriv-digits-historian-worker-client';
import type { DerivApiContextTypeDigits } from '@/features/trading/hooks/use-deriv-api-digits';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockUseDerivApiDigits = vi.fn<() => DerivApiContextTypeDigits>();
const mockToast = vi.fn();

vi.mock('@/features/trading/hooks/use-deriv-api-digits', () => ({
  useDerivApiDigits: () => mockUseDerivApiDigits(),
}));

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

class ControllableMockWorker implements HistorianWorkerLike {
  public terminated = false;
  public pendingRequests: HistorianWorkerRequest[] = [];
  private listeners: Record<'message' | 'error', Set<(ev: any) => void>> = {
    message: new Set(),
    error: new Set(),
  };

  addEventListener(type: 'message' | 'error', listener: (ev: any) => void): void {
    this.listeners[type].add(listener);
  }

  removeEventListener(type: 'message' | 'error', listener: (ev: any) => void): void {
    this.listeners[type].delete(listener);
  }

  postMessage(message: HistorianWorkerRequest): void {
    this.pendingRequests.push(message);
  }

  resolveNext(): void {
    if (this.terminated) return;
    const req = this.pendingRequests.shift();
    if (!req) return;
    const response = handleHistorianWorkerMessage(req);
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

function buildAlternatingTicks(count = 2200, endEpochSec = Math.floor(Date.now() / 1000)) {
  const start = endEpochSec - (count - 1);
  return Array.from({ length: count }, (_, i) => {
    const isEven = i % 2 === 0;
    const d = isEven ? [0, 2, 4, 6, 8][i % 5]! : [1, 3, 5, 7, 9][i % 5]!;
    return {
      epoch: start + i,
      price: 1000 + d / 100,
      quoteStr: (1000 + d / 100).toFixed(2),
      lastDigit: d,
    };
  });
}

function buildLiveDigitTicks(digits: number[], baseEpoch = 1700010000) {
  return digits.map((d, idx) => ({
    epoch: baseEpoch + idx,
    price: 1000 + d / 100,
    quoteStr: (1000 + d / 100).toFixed(2),
    lastDigit: d,
    pipSize: 2,
    receivedAtMs: Date.now(),
    tickLagMs: 30,
    source: 'DERIV_WS' as const,
  }));
}

function buildMockApiState(
  overrides: Partial<DerivApiContextTypeDigits> = {}
): DerivApiContextTypeDigits {
  return {
    ws: null,
    isConnected: true,
    isConnecting: false,
    connectionError: null,
    demoToken: 'demo-tok',
    realToken: 'real-tok',
    activeToken: 'demo-tok',
    accountType: 'demo',
    resolvedAccountId: 'VRTC999999',
    accountBalance: { balance: 250, currency: 'USD', loading: false },
    operationsLog: [],
    assetGroups: [
      {
        label: 'Índices Sintéticos (Dígitos)',
        options: [
          {
            value: '1HZ10V',
            label: 'Volatility 10 (1s) Index',
            market: 'synthetic_index',
            submarket: 'random_index',
            pip: 0.01,
            minDuration: '1t',
          },
          {
            value: '1HZ25V',
            label: 'Volatility 25 (1s) Index',
            market: 'synthetic_index',
            submarket: 'random_index',
            pip: 0.01,
            minDuration: '1t',
          },
        ],
      },
    ],
    isAssetsLoading: false,
    activeSymbol: '1HZ10V',
    activeAsset: {
      value: '1HZ10V',
      label: 'Volatility 10 (1s) Index',
      market: 'synthetic_index',
      submarket: 'random_index',
      pip: 0.01,
      minDuration: '1t',
    },
    livePipSize: 2,
    setActiveSymbol: vi.fn(),
    priceTicks: [],
    liveDigitTicks: buildLiveDigitTicks([
      2, 1, 4, 3, 6, 5, 8, 7, 0, 9, 2, 1, 4, 3, 6, 5, 8, 7, 0, 9, 2, 1, 4, 3, 6, 5,
    ]),
    chartData: [],
    isChartLoading: false,
    chartError: null,
    chartType: 'Area',
    setChartType: vi.fn(),
    timePeriod: '1m',
    setTimePeriod: vi.fn(),
    dataVersion: 1,
    setAccountType: vi.fn(),
    setTokens: vi.fn(),
    disconnect: vi.fn(),
    reconnect: vi.fn(async () => true),
    executeTrade: vi.fn(async () => ({ success: false, message: 'unused' })),
    executeAndAwaitDigitTrade: vi.fn(async () => ({
      success: false,
      message: 'unused',
      executionState: 'rejected' as const,
      unknownState: false,
    })),
    livePayouts: { ...DEFAULT_LIVE_DIGIT_PAYOUTS, source: 'DERIV_LIVE_PROPOSAL', quotedStakeUsd: 1.0 },
    symbolSupportsDigits: true,
    refreshLivePayouts: vi.fn(async () => ({
      ...DEFAULT_LIVE_DIGIT_PAYOUTS,
      source: 'DERIV_LIVE_PROPOSAL' as const,
      quotedStakeUsd: 1.0,
    })),
    reconcilePendingContracts: vi.fn(async () => 0),
    hasUnknownOrderState: false,
    unknownOrderMessage: null,
    executionTelemetry: {
      wsRttMs: 35,
      avgWsRttMs: 35,
      lastBuyAckMs: 90,
      avgBuyAckMs: 90,
      lastSettlementMs: 1100,
      avgSettlementMs: 1100,
      lastTickLagMs: 30,
      avgTickLagMs: 30,
      confirmedContracts: 0,
      pendingContracts: 0,
      lastVerifiedContractId: null,
      lastVerifiedExitQuote: null,
      lastVerifiedExitDigit: null,
      lastVerifiedAtIso: null,
    },
    sellContract: vi.fn(async () => ({ success: false, message: 'unused' })),
    tradeAnnotations: [],
    durationLimits: null,
    clearActiveContracts: vi.fn(),
    getHistoricalData: vi.fn(async () => []),
    fetchPaginatedDigitTicksHistory: vi.fn(async () => ({
      ticks: buildAlternatingTicks(2200),
      fromCache: false,
      pipSize: 2,
    })),
    connectionEvents: [],
    ...overrides,
  };
}

async function flushMicrotasks(rounds = 14) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe('FASE 4 — DigitsCasinoSuite (liquidação durante auditoria & cancelamento por troca de ativo/conta)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    localStorage.clear();
    mockToast.mockReset();
    mockUseDerivApiDigits.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
    }
    if (container) container.remove();
    root = null;
    container = null;
    setHistorianWorkerFactory(null);
    terminateAllHistorianWorkers();
  });

  it('liquidação de contrato durante auditoria em Web Worker é reconciliada imediatamente sem aguardar nem perder estado', async () => {
    const workers: ControllableMockWorker[] = [];
    setHistorianWorkerFactory(() => {
      const w = new ControllableMockWorker();
      workers.push(w);
      return w;
    });

    const sessionStart = Date.now();
    localStorage.setItem(
      'derivDigitsCasinoSuite_v1_demo',
      JSON.stringify({
        config: {
          ...DEFAULT_DIGITS_CASINO_CONFIG,
          mode: 'HISTORIADORA_25',
          baseStakeUsd: 1.0,
        },
        sessionState: createInitialCasinoSessionState(),
        sessionStartedAtMs: sessionStart,
      })
    );

    const apiBeforeSettlement = buildMockApiState({
      accountType: 'demo',
      activeSymbol: '1HZ10V',
      operationsLog: [],
    });
    mockUseDerivApiDigits.mockReturnValue(apiBeforeSettlement);

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
      await flushMicrotasks(16);
    });

    // Auditoria está EM ANDAMENTO no Web Worker (ainda não resolveu)
    expect(workers.length).toBe(1);
    expect(workers[0]!.pendingRequests.length).toBe(1);
    expect(workers[0]!.pendingRequests[0]!.type).toBe('RUN_AUDIT');

    // ENQUANTO a auditoria está rodando no Worker, um contrato liquida na Deriv!
    const settledOp: any = {
      id: 77112233,
      asset: '1HZ10V',
      direction: 'rise',
      stake: 1.0,
      status: 'won',
      result: 0.95,
      timestamp: new Date(sessionStart + 2000).toISOString(),
      exitTimestamp: new Date(sessionStart + 3000).toISOString(),
      duration: 1,
      durationUnit: 't',
      initiator: 'Piloto',
      entryPrice: 1000.12,
      exitPrice: 1000.14,
      isSellable: false,
      expirationTime: sessionStart + 3000,
      contractType: 'DIGITEVEN',
      accountType: 'demo',
      validationLog: { exitDigit: 4, exitTickDisplay: '1000.14' },
    };

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        accountType: 'demo',
        activeSymbol: '1HZ10V',
        operationsLog: [settledOp],
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
      await flushMicrotasks(12);
    });

    // Estado da sessão já refletiu a liquidação IMEDIATAMENTE com a auditoria ainda em curso!
    const persistedMidAudit = JSON.parse(
      localStorage.getItem('derivDigitsCasinoSuite_v1_demo') || '{}'
    );
    expect(persistedMidAudit.sessionState.totalTrades).toBe(1);
    expect(persistedMidAudit.sessionState.totalWins).toBe(1);
    expect(persistedMidAudit.sessionState.sessionPnlUsd).toBe(0.95);
    expect(persistedMidAudit.sessionState.appliedContractIds).toContain(77112233);
    expect(workers[0]!.pendingRequests.length).toBe(1);

    // Agora o Worker termina a auditoria e o teste de controle
    await act(async () => {
      workers[0]!.resolveNext();
      await flushMicrotasks(16);
    });
    if (workers[1]?.pendingRequests.length) {
      await act(async () => {
        workers[1]!.resolveNext();
        await flushMicrotasks(16);
      });
    }

    // Após a conclusão da auditoria, a liquidação continua preservada e idempotente (não duplicada nem apagada)
    const persistedAfterAudit = JSON.parse(
      localStorage.getItem('derivDigitsCasinoSuite_v1_demo') || '{}'
    );
    expect(persistedAfterAudit.sessionState.totalTrades).toBe(1);
    expect(persistedAfterAudit.sessionState.sessionPnlUsd).toBe(0.95);
    expect(persistedAfterAudit.sessionState.appliedContractIds).toEqual([77112233]);
  });

  it('troca de conta durante o download aborta o AbortSignal e descarta resultados obsoletos (nunca aprova a nova conta)', async () => {
    const workers: ControllableMockWorker[] = [];
    setHistorianWorkerFactory(() => {
      const w = new ControllableMockWorker();
      workers.push(w);
      return w;
    });

    localStorage.setItem(
      'derivDigitsCasinoSuite_v1_demo',
      JSON.stringify({
        config: { ...DEFAULT_DIGITS_CASINO_CONFIG, mode: 'HISTORIADORA_25', baseStakeUsd: 1.0 },
        sessionState: createInitialCasinoSessionState(),
        sessionStartedAtMs: Date.now(),
      })
    );
    localStorage.setItem(
      'derivDigitsCasinoSuite_v1_real',
      JSON.stringify({
        config: {
          ...DEFAULT_DIGITS_CASINO_CONFIG,
          mode: 'HISTORIADORA_25',
          baseStakeUsd: 1.0,
          historianProfile: 'STRICT_SCIENTIFIC',
        },
        sessionState: createInitialCasinoSessionState(),
        sessionStartedAtMs: Date.now(),
      })
    );

    let capturedDemoSignal: AbortSignal | undefined;
    let resolveDemoDownload!: (val: {
      ticks: ReturnType<typeof buildAlternatingTicks>;
      fromCache: boolean;
      pipSize: number;
    }) => void;

    const demoFetchMock = vi.fn(
      (params: { signal?: AbortSignal }) =>
        new Promise<{
          ticks: ReturnType<typeof buildAlternatingTicks>;
          fromCache: boolean;
          pipSize: number;
        }>((resolve) => {
          capturedDemoSignal = params.signal;
          resolveDemoDownload = resolve;
        })
    );

    // 1) Monta em Demo -> inicia download paginado
    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        accountType: 'demo',
        activeSymbol: '1HZ10V',
        fetchPaginatedDigitTicksHistory: demoFetchMock,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
      await flushMicrotasks(16);
    });

    expect(demoFetchMock).toHaveBeenCalledTimes(1);
    expect(capturedDemoSignal).toBeDefined();
    expect(capturedDemoSignal!.aborted).toBe(false);

    // 2) Usuário troca para Conta Real enquanto o download Demo ainda está em voo (e Real ainda não baixou ticks)
    const realFetchMock = vi.fn(
      () => new Promise<never>(() => { /* fica pendente para testar que o resultado Demo não vaza */ })
    );
    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        accountType: 'real',
        activeSymbol: '1HZ10V',
        resolvedAccountId: 'CR888888',
        fetchPaginatedDigitTicksHistory: realFetchMock,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
      await flushMicrotasks(16);
    });

    // AbortSignal do download Demo foi abortado imediatamente na troca de conta!
    expect(capturedDemoSignal!.aborted).toBe(true);

    // Mesmo se a promise antiga de Demo resolver tardiamente com ticks alternantes aprovados, é 100% descartada
    await act(async () => {
      resolveDemoDownload({
        ticks: buildAlternatingTicks(2200),
        fromCache: false,
        pipSize: 2,
      });
      await flushMicrotasks(16);
    });

    // Nenhum worker foi disparado para o resultado obsoleto de Demo e a Conta Real permanece travada
    expect(workers.length).toBe(0);
    expect(container!.textContent).toMatch(/Trava de Conta Real|Sem aprovação científica/i);
  });

  it('troca de ativo durante a auditoria encerra o Web Worker anterior, descarta o resultado antigo e calibra o novo ativo', async () => {
    const workers: ControllableMockWorker[] = [];
    setHistorianWorkerFactory(() => {
      const w = new ControllableMockWorker();
      workers.push(w);
      return w;
    });

    localStorage.setItem(
      'derivDigitsCasinoSuite_v1_demo',
      JSON.stringify({
        config: { ...DEFAULT_DIGITS_CASINO_CONFIG, mode: 'HISTORIADORA_25', baseStakeUsd: 1.0 },
        sessionState: createInitialCasinoSessionState(),
        sessionStartedAtMs: Date.now(),
      })
    );

    const fetchBySymbol = vi.fn(async ({ symbol }: { symbol: string }) => ({
      ticks: buildAlternatingTicks(2200),
      fromCache: false,
      pipSize: symbol === '1HZ25V' ? 3 : 2,
    }));

    // 1) Inicia calibração no ativo 1HZ10V -> Worker #1 recebe RUN_AUDIT(1HZ10V)
    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        accountType: 'demo',
        activeSymbol: '1HZ10V',
        fetchPaginatedDigitTicksHistory: fetchBySymbol,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
      await flushMicrotasks(16);
    });

    expect(workers.length).toBe(1);
    expect(workers[0]!.pendingRequests[0]?.type).toBe('RUN_AUDIT');
    expect(
      workers[0]!.pendingRequests[0]?.type === 'RUN_AUDIT' &&
        workers[0]!.pendingRequests[0]!.payload.symbol
    ).toBe('1HZ10V');

    // 2) Troca para 1HZ25V NO MEIO da auditoria de 1HZ10V
    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        accountType: 'demo',
        activeSymbol: '1HZ25V',
        activeAsset: {
          value: '1HZ25V',
          label: 'Volatility 25 (1s) Index',
          market: 'synthetic_index',
          submarket: 'random_index',
          pip: 0.001,
          minDuration: '1t',
        },
        fetchPaginatedDigitTicksHistory: fetchBySymbol,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
      await flushMicrotasks(16);
    });

    // Worker antigo (1HZ10V) foi encerrado imediatamente; Worker #2 já iniciou auditoria de 1HZ25V
    expect(workers[0]!.terminated).toBe(true);
    expect(workers.length).toBe(2);
    expect(workers[1]!.terminated).toBe(false);
    expect(
      workers[1]!.pendingRequests[0]?.type === 'RUN_AUDIT' &&
        workers[1]!.pendingRequests[0]!.payload.symbol
    ).toBe('1HZ25V');

    // Conclui auditoria e controle do novo ativo 1HZ25V
    await act(async () => {
      workers[1]!.resolveNext();
      await flushMicrotasks(16);
    });
    if (workers[2]?.pendingRequests.length) {
      await act(async () => {
        workers[2]!.resolveNext();
        await flushMicrotasks(16);
      });
    }

    expect(fetchBySymbol).toHaveBeenCalledWith(expect.objectContaining({ symbol: '1HZ25V' }));
  });
});
