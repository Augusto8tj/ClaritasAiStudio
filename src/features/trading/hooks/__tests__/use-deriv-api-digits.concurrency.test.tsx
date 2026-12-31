import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DerivApiProviderDigits,
  useDerivApiDigits,
  type DerivApiContextTypeDigits,
} from '../use-deriv-api-digits';
import { isHistorianCancelledError } from '@/engines/deriv-digits-historian-worker-client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('../../services/deriv-connection-helper', () => ({
  getCachedDerivServerSecrets: vi.fn(async () => ({
    hasApiKey: true,
    hasDemoToken: true,
    hasRealToken: true,
  })),
  hasDerivServerSecret: vi.fn(() => true),
  resolveUnifiedDerivWsUrl: vi.fn(async ({ accountType }: { accountType: 'demo' | 'real' }) => ({
    success: true,
    url: `wss://mock.deriv.test/websockets/v3?app_id=1089&acc=${accountType}`,
    authMode: 'authorize',
    resolvedAccountId: accountType === 'real' ? 'CR888888' : 'VRTC999999',
  })),
  authorizeDerivSocketIfNeeded: vi.fn(async () => ({
    ok: true,
    viaOtp: false,
  })),
  normalizeDerivActiveSymbol: vi.fn((raw: any) => ({
    value: raw.symbol,
    label: raw.display_name,
    market: raw.market,
    submarket: raw.submarket,
    pip: raw.pip ?? 0.01,
  })),
  resolveDerivDecimalPlaces: vi.fn((pipSize?: number) => pipSize ?? 2),
}));

interface SentPayload {
  req_id?: number;
  [key: string]: any;
}

class MockDerivWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockDerivWebSocket[] = [];
  static onSendHandler: ((ws: MockDerivWebSocket, payload: SentPayload) => void) | null = null;

  public readyState = MockDerivWebSocket.CONNECTING;
  public onopen: ((ev?: any) => void) | null = null;
  public onmessage: ((ev: { data: string }) => void) | null = null;
  public onclose: ((ev: { wasClean: boolean }) => void) | null = null;
  public onerror: ((ev: any) => void) | null = null;
  public sentMessages: SentPayload[] = [];

  constructor(public url: string) {
    MockDerivWebSocket.instances.push(this);
  }

  open() {
    this.readyState = MockDerivWebSocket.OPEN;
    this.onopen?.({});
  }

  emitMessage(data: Record<string, any>) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  send(raw: string) {
    if (this.readyState !== MockDerivWebSocket.OPEN) {
      throw new Error('WebSocket is not open');
    }
    const parsed = JSON.parse(raw) as SentPayload;
    this.sentMessages.push(parsed);
    MockDerivWebSocket.onSendHandler?.(this, parsed);
  }

  close(wasClean = true) {
    this.readyState = MockDerivWebSocket.CLOSED;
    this.onclose?.({ wasClean });
  }
}

async function flushMicrotasks(rounds = 12) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

function buildTicksPage(startEpoch: number, count: number): { times: number[]; prices: string[] } {
  const times: number[] = [];
  const prices: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const epoch = startEpoch + i;
    const digit = i % 10;
    times.push(epoch);
    prices.push(`1000.1${digit}`);
  }
  return { times, prices };
}

let activeRoots: Array<{ root: Root; container: HTMLDivElement }> = [];

async function mountConnectedHook(
  customHandler?: (ws: MockDerivWebSocket, payload: SentPayload) => boolean
) {
  MockDerivWebSocket.onSendHandler = (ws, payload) => {
    if (customHandler && customHandler(ws, payload)) return;

    if (payload.ping) {
      ws.emitMessage({ msg_type: 'ping', ping: 'pong', req_id: payload.req_id });
      return;
    }
    if (payload.active_symbols) {
      ws.emitMessage({
        msg_type: 'active_symbols',
        req_id: payload.req_id,
        active_symbols: [
          {
            symbol: '1HZ10V',
            display_name: 'Volatility 10 (1s) Index',
            market: 'synthetic_index',
            submarket: 'random_index',
            pip: 0.01,
          },
        ],
      });
      return;
    }
    if (payload.ticks_history) {
      ws.emitMessage({
        msg_type: 'history',
        req_id: payload.req_id,
        pip_size: 2,
        history: { times: [1700000000], prices: ['1000.12'] },
      });
      return;
    }
    if (payload.ticks) {
      ws.emitMessage({
        msg_type: 'tick',
        req_id: payload.req_id,
        subscription: { id: 'sub-ticks-1' },
        tick: { symbol: '1HZ10V', epoch: 1700000001, quote: 1000.12, pip_size: 2 },
      });
      return;
    }
    if (payload.proposal) {
      ws.emitMessage({
        msg_type: 'proposal',
        req_id: payload.req_id,
        proposal: { id: 'prop-default', ask_price: payload.amount ?? 0.35, payout: 0.49 },
      });
      return;
    }
  };

  let latestApi!: DerivApiContextTypeDigits;
  function Probe() {
    latestApi = useDerivApiDigits();
    return null;
  }

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  activeRoots.push({ root, container });

  await act(async () => {
    root.render(
      <DerivApiProviderDigits>
        <Probe />
      </DerivApiProviderDigits>
    );
    await flushMicrotasks(12);
  });

  const ws = MockDerivWebSocket.instances[MockDerivWebSocket.instances.length - 1]!;
  await act(async () => {
    ws.open();
    await flushMicrotasks(16);
  });

  return {
    getApi: () => latestApi,
    ws,
  };
}

describe('FASE 4 — Concorrência do WebSocket (reconexão durante paginação & troca de conta durante download)', () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    MockDerivWebSocket.instances = [];
    MockDerivWebSocket.onSendHandler = null;
    (globalThis as any).WebSocket = MockDerivWebSocket;
  });

  afterEach(async () => {
    for (const item of activeRoots) {
      await act(async () => {
        item.root.unmount();
      });
      item.container.remove();
    }
    activeRoots = [];
    vi.useRealTimers();
    (globalThis as any).WebSocket = originalWebSocket;
  });

  it('reconexão durante a paginação retoma a página interrompida no cursor exato sem perder nem duplicar ticks', async () => {
    const pageRequests: Array<{ end: string | number; count: number; wsUrl: string }> = [];
    let droppedPage2Once = false;

    const { getApi } = await mountConnectedHook((socket, payload) => {
      if (payload.ticks_history && Number(payload.count) >= 5000) {
        pageRequests.push({ end: payload.end, count: payload.count, wsUrl: socket.url });

        if (payload.end === 'latest') {
          // Página 1 (5000 ticks mais recentes: epochs 1700005000..1700009999)
          const p1 = buildTicksPage(1700005000, 5000);
          socket.emitMessage({
            msg_type: 'history',
            req_id: payload.req_id,
            pip_size: 2,
            history: p1,
          });
          return true;
        }

        // Página 2: na primeira tentativa o socket cai abruptamente antes da resposta!
        if (!droppedPage2Once) {
          droppedPage2Once = true;
          setTimeout(() => {
            socket.close(false);
          }, 50);
          return true;
        }

        // Após reconexão, a segunda tentativa no novo socket retorna os 5000 ticks anteriores (1700000000..1700004999)
        const p2 = buildTicksPage(1700000000, 5000);
        socket.emitMessage({
          msg_type: 'history',
          req_id: payload.req_id,
          pip_size: 2,
          history: p2,
        });
        return true;
      }
      return false;
    });

    const progressUpdates: Array<{ fetched: number; page: number }> = [];
    let downloadPromise!: Promise<{
      ticks: Array<{ epoch: number; price: number; quoteStr: string; lastDigit: number }>;
      fromCache: boolean;
      pipSize: number;
    }>;

    act(() => {
      downloadPromise = getApi().fetchPaginatedDigitTicksHistory!({
        symbol: '1HZ10V',
        targetCount: 10000,
        forceRefresh: true,
        onProgress: (p) => progressUpdates.push({ fetched: p.fetched, page: p.page }),
      });
    });

    // Avança 400ms -> página 1 completa, espera 320ms, dispara página 2 e cai em 50ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      await flushMicrotasks(12);
    });
    expect(droppedPage2Once).toBe(true);
    expect(MockDerivWebSocket.instances.length).toBe(1);

    // Avança 3.2s -> auto-reconnect dispara e cria o novo WebSocket (instância #2)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3200);
      await flushMicrotasks(12);
    });
    expect(MockDerivWebSocket.instances.length).toBe(2);

    // Abre o novo WebSocket reconectado
    const reconnectedWs = MockDerivWebSocket.instances[1]!;
    await act(async () => {
      reconnectedWs.open();
      await flushMicrotasks(16);
      await vi.advanceTimersByTimeAsync(300);
      await flushMicrotasks(16);
    });

    const result = await downloadPromise;
    expect(result.fromCache).toBe(false);
    expect(result.ticks).toHaveLength(10000);
    // Ordem cronológica estrita e zero duplicação entre página 2 e página 1
    expect(result.ticks[0]!.epoch).toBe(1700000000);
    expect(result.ticks[9999]!.epoch).toBe(1700009999);

    // Confirma que houve retry da página 2 com o MESMO cursor (1700004999) após reconexão
    expect(pageRequests).toHaveLength(3);
    expect(pageRequests[0]!.end).toBe('latest');
    expect(pageRequests[1]!.end).toBe(1700004999);
    expect(pageRequests[2]!.end).toBe(1700004999);
    expect(progressUpdates.some((p) => p.page === 1 && p.fetched === 5000)).toBe(true);
    expect(progressUpdates.some((p) => p.page === 2 && p.fetched === 10000)).toBe(true);
  });

  it('troca de conta durante o download cancela imediatamente a paginação sem retentar na nova conta nem gravar cache', async () => {
    const pageRequests: Array<{ end: string | number; wsUrl: string }> = [];

    const { getApi } = await mountConnectedHook((socket, payload) => {
      if (payload.ticks_history && Number(payload.count) >= 5000) {
        pageRequests.push({ end: payload.end, wsUrl: socket.url });
        if (payload.end === 'latest') {
          const p1 = buildTicksPage(1700005000, 5000);
          socket.emitMessage({
            msg_type: 'history',
            req_id: payload.req_id,
            pip_size: 2,
            history: p1,
          });
          return true;
        }
        // Página 2 fica em voo (sem responder ainda) enquanto o usuário troca de conta
        return true;
      }
      return false;
    });

    let caughtError: unknown = null;
    let settled = false;

    act(() => {
      void getApi()
        .fetchPaginatedDigitTicksHistory!({
          symbol: '1HZ10V',
          targetCount: 10000,
          forceRefresh: true,
        })
        .catch((err) => {
          caughtError = err;
        })
        .finally(() => {
          settled = true;
        });
    });

    // Deixa página 1 concluir e página 2 entrar em voo
    await act(async () => {
      await vi.advanceTimersByTimeAsync(450);
      await flushMicrotasks(12);
    });
    expect(pageRequests).toHaveLength(2);
    expect(settled).toBe(false);

    // Usuário troca de Demo para Real no meio do download da página 2!
    await act(async () => {
      getApi().setAccountType('real');
      await flushMicrotasks(16);
    });

    // Download cancelado imediatamente (sem esperar 15s de timeout nem retentar no socket Real!)
    expect(settled).toBe(true);
    expect(isHistorianCancelledError(caughtError)).toBe(true);

    // Abre o socket da conta Real e confirma que nenhum retry da paginação antiga foi enviado nele
    const realWs = MockDerivWebSocket.instances[MockDerivWebSocket.instances.length - 1]!;
    expect(realWs.url).toContain('acc=real');
    await act(async () => {
      realWs.open();
      await flushMicrotasks(16);
      await vi.advanceTimersByTimeAsync(500);
      await flushMicrotasks(12);
    });

    const realPaginationCalls = pageRequests.filter((r) => r.wsUrl.includes('acc=real'));
    expect(realPaginationCalls).toHaveLength(0);
  });
});
