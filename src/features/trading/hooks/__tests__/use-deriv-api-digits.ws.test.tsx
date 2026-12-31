import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DerivApiProviderDigits,
  useDerivApiDigits,
  isExplicitBuyValidationRejection,
  isUncertainBuyTransportError,
  type DerivApiContextTypeDigits,
} from '../use-deriv-api-digits';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('../../services/deriv-connection-helper', () => ({
  getCachedDerivServerSecrets: vi.fn(async () => ({
    hasApiKey: false,
    hasDemoToken: false,
    hasRealToken: false,
  })),
  hasDerivServerSecret: vi.fn(() => false),
  resolveUnifiedDerivWsUrl: vi.fn(async () => ({
    success: true,
    url: 'wss://mock.deriv.test/websockets/v3?app_id=1089',
    authMode: 'authorize',
    resolvedAccountId: 'VRTC999999',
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

async function flushMicrotasks(rounds = 10) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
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
        history: { times: [1700000000], prices: [1000.12] },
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
    if (payload.portfolio) {
      ws.emitMessage({
        msg_type: 'portfolio',
        req_id: payload.req_id,
        portfolio: { contracts: [] },
      });
      return;
    }
    if (payload.profit_table) {
      ws.emitMessage({
        msg_type: 'profit_table',
        req_id: payload.req_id,
        profit_table: { transactions: [] },
      });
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

  const ws = MockDerivWebSocket.instances[MockDerivWebSocket.instances.length - 1];
  expect(ws).toBeDefined();

  await act(async () => {
    ws!.open();
    await flushMicrotasks(16);
  });

  return {
    getApi: () => latestApi,
    ws: ws!,
  };
}

describe('useDerivApiDigits — WebSocket safety (duplicate buy prevention & reconciliation)', () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    localStorage.setItem('derivDemoApiToken', 'demo-token-test');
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

  it('classifica corretamente rejeições de validação vs erros incertos de transporte/timeout', () => {
    expect(isExplicitBuyValidationRejection({ code: 'InputValidationFailed' })).toBe(true);
    expect(isExplicitBuyValidationRejection({ code: 'ContractBuyValidationError' })).toBe(true);
    expect(isExplicitBuyValidationRejection({ code: 'Timeout' })).toBe(false);
    expect(isExplicitBuyValidationRejection({ code: 'InsufficientBalance' })).toBe(false);

    expect(isUncertainBuyTransportError({ code: 'Timeout', message: 'O pedido expirou.' })).toBe(true);
    expect(isUncertainBuyTransportError({ message: 'WebSocket fechado.' })).toBe(true);
    expect(isUncertainBuyTransportError({ code: 'ContractBuyValidationError', message: 'Invalid' })).toBe(false);
    expect(isUncertainBuyTransportError({ code: 'InsufficientBalance', message: 'No funds' })).toBe(false);
  });

  it('NUNCA envia segundo buy ou proposal após Timeout e reconcilia via portfolio/profit_table', async () => {
    const buyMessages: SentPayload[] = [];
    const proposalMessages: SentPayload[] = [];
    const portfolioRequests: SentPayload[] = [];
    const profitTableRequests: SentPayload[] = [];

    const { getApi } = await mountConnectedHook((socket, payload) => {
      if (payload.buy !== undefined) {
        buyMessages.push(payload);
        // Simula timeout: Deriv executou mas a resposta do buy nunca chega em 15s
        return true;
      }
      if (payload.proposal !== undefined) {
        proposalMessages.push(payload);
        socket.emitMessage({
          msg_type: 'proposal',
          req_id: payload.req_id,
          proposal: { id: 'prop-bg', ask_price: payload.amount ?? 0.35, payout: 0.49 },
        });
        return true;
      }
      if (payload.portfolio) {
        portfolioRequests.push(payload);
        socket.emitMessage({
          msg_type: 'portfolio',
          req_id: payload.req_id,
          portfolio: { contracts: [] },
        });
        return true;
      }
      if (payload.profit_table) {
        profitTableRequests.push(payload);
        const nowEpoch = Math.floor(Date.now() / 1000);
        socket.emitMessage({
          msg_type: 'profit_table',
          req_id: payload.req_id,
          profit_table: {
            transactions: [
              {
                contract_id: 88001122,
                buy_price: 0.35,
                sell_price: 0.0,
                purchase_time: nowEpoch - 2,
                sell_time: nowEpoch - 1,
                shortcode: 'DIGITUNDER_1HZ10V_0.35_1700000000_1T_7_0',
              },
            ],
          },
        });
        return true;
      }
      return false;
    });

    // Ignora proposals iniciais de refreshLivePayouts no onopen
    proposalMessages.length = 0;

    let tradePromise!: Promise<any>;
    act(() => {
      tradePromise = getApi().executeAndAwaitDigitTrade({
        contractType: 'DIGITUNDER',
        stake: 0.35,
        symbol: '1HZ10V',
        duration: 1,
        initiator: 'Piloto',
        barrier: 7,
        strategy: 'HYBRID_70_TO_50 · G0',
      });
    });

    // Avança 15s para disparar o timeout do buy
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15500);
      await flushMicrotasks(16);
    });

    const result = await tradePromise;
    expect(result.success).toBe(false);
    expect(result.unknownState).toBe(true);
    expect(result.executionState).toBe('unknown');

    // Crítico: APENAS 1 buy enviado e ZERO proposal fallback após timeout!
    expect(buyMessages).toHaveLength(1);
    expect(proposalMessages).toHaveLength(0);

    // Reconciliação via portfolio + profit_table disparada e contrato recuperado no operationsLog
    expect(portfolioRequests.length).toBeGreaterThanOrEqual(1);
    expect(profitTableRequests.length).toBeGreaterThanOrEqual(1);
    const recoveredOp = getApi().operationsLog.find((op) => op.id === 88001122);
    expect(recoveredOp).toBeDefined();
    expect(recoveredOp?.status).toBe('lost');
    expect(recoveredOp?.result).toBe(-0.35);
    expect(getApi().hasUnknownOrderState).toBe(false);
  });

  it('NUNCA envia segundo buy após queda de WebSocket durante compra e mantém hasUnknownOrderState=true', async () => {
    const buyMessages: SentPayload[] = [];
    const proposalMessages: SentPayload[] = [];

    const { getApi, ws } = await mountConnectedHook((socket, payload) => {
      if (payload.buy !== undefined) {
        buyMessages.push(payload);
        return true;
      }
      if (payload.proposal !== undefined) {
        proposalMessages.push(payload);
        socket.emitMessage({
          msg_type: 'proposal',
          req_id: payload.req_id,
          proposal: { id: 'prop-bg', ask_price: payload.amount ?? 0.35, payout: 0.49 },
        });
        return true;
      }
      return false;
    });

    proposalMessages.length = 0;

    let tradePromise!: Promise<any>;
    act(() => {
      tradePromise = getApi().executeAndAwaitDigitTrade({
        contractType: 'DIGITUNDER',
        stake: 0.35,
        symbol: '1HZ10V',
        duration: 1,
        initiator: 'Piloto',
        barrier: 7,
      });
    });

    await act(async () => {
      await flushMicrotasks(4);
      // Simula queda súbita do WebSocket antes da resposta do buy
      ws.close(false);
      await flushMicrotasks(12);
    });

    const result = await tradePromise;
    expect(result.success).toBe(false);
    expect(result.unknownState).toBe(true);
    expect(result.executionState).toBe('unknown');
    expect(buyMessages).toHaveLength(1);
    expect(proposalMessages).toHaveLength(0);
    expect(getApi().hasUnknownOrderState).toBe(true);
  });

  it('NUNCA envia fallback proposal -> buy quando a rejeição é InsufficientBalance (não-validação)', async () => {
    const buyMessages: SentPayload[] = [];
    const proposalMessages: SentPayload[] = [];

    const { getApi } = await mountConnectedHook((socket, payload) => {
      if (payload.buy !== undefined) {
        buyMessages.push(payload);
        socket.emitMessage({
          msg_type: 'buy',
          req_id: payload.req_id,
          error: {
            code: 'InsufficientBalance',
            message: 'Your account balance is insufficient.',
          },
        });
        return true;
      }
      if (payload.proposal !== undefined) {
        proposalMessages.push(payload);
        socket.emitMessage({
          msg_type: 'proposal',
          req_id: payload.req_id,
          proposal: { id: 'prop-bg', ask_price: 0.35, payout: 0.49 },
        });
        return true;
      }
      return false;
    });

    proposalMessages.length = 0;

    let result: any;
    await act(async () => {
      result = await getApi().executeAndAwaitDigitTrade({
        contractType: 'DIGITUNDER',
        stake: 0.35,
        symbol: '1HZ10V',
        duration: 1,
        initiator: 'Manual',
        barrier: 7,
      });
    });

    expect(result.success).toBe(false);
    expect(result.unknownState).toBe(false);
    expect(result.executionState).toBe('rejected');
    expect(buyMessages).toHaveLength(1);
    expect(proposalMessages).toHaveLength(0);
    expect(getApi().hasUnknownOrderState).toBe(false);
  });

  it('executa fallback proposal -> buy APENAS quando a Deriv rejeita explicitamente por ContractBuyValidationError', async () => {
    const buyMessages: SentPayload[] = [];
    const proposalMessages: SentPayload[] = [];

    const { getApi } = await mountConnectedHook((socket, payload) => {
      if (payload.buy === 1) {
        buyMessages.push(payload);
        socket.emitMessage({
          msg_type: 'buy',
          req_id: payload.req_id,
          error: {
            code: 'ContractBuyValidationError',
            message: 'Please purchase via proposal id.',
          },
        });
        return true;
      }
      if (payload.proposal !== undefined) {
        proposalMessages.push(payload);
        socket.emitMessage({
          msg_type: 'proposal',
          req_id: payload.req_id,
          proposal: { id: 'prop-fallback-1', ask_price: 0.35, payout: 0.49 },
        });
        return true;
      }
      if (payload.buy === 'prop-fallback-1') {
        buyMessages.push(payload);
        socket.emitMessage({
          msg_type: 'buy',
          req_id: payload.req_id,
          buy: {
            contract_id: 99004455,
            buy_price: 0.35,
            purchase_time: Math.floor(Date.now() / 1000),
          },
        });
        socket.emitMessage({
          msg_type: 'proposal_open_contract',
          proposal_open_contract: {
            contract_id: 99004455,
            contract_type: 'DIGITUNDER',
            is_sold: 1,
            status: 'won',
            buy_price: 0.35,
            payout: 0.49,
            profit: 0.14,
            exit_tick_display_value: '1000.13',
            exit_tick_time: Math.floor(Date.now() / 1000),
          },
        });
        return true;
      }
      return false;
    });

    proposalMessages.length = 0;

    let result: any;
    await act(async () => {
      result = await getApi().executeAndAwaitDigitTrade({
        contractType: 'DIGITUNDER',
        stake: 0.35,
        symbol: '1HZ10V',
        duration: 1,
        initiator: 'Manual',
        barrier: 7,
      });
    });

    expect(result.success).toBe(true);
    expect(result.verifiedByDeriv).toBe(true);
    expect(result.contractId).toBe(99004455);
    expect(result.won).toBe(true);
    expect(result.profitUsd).toBe(0.14);
    expect(buyMessages).toHaveLength(2);
    expect(proposalMessages).toHaveLength(1);
    expect(getApi().hasUnknownOrderState).toBe(false);
  });

  it('resolve corretamente liquidação fora de ordem (proposal_open_contract chega ANTES do ack do buy)', async () => {
    const { getApi } = await mountConnectedHook((socket, payload) => {
      if (payload.buy === 1) {
        // 1) Push de liquidação chega ANTES do buy ack!
        socket.emitMessage({
          msg_type: 'proposal_open_contract',
          proposal_open_contract: {
            contract_id: 55112233,
            contract_type: 'DIGITUNDER',
            is_sold: 1,
            status: 'won',
            buy_price: 0.35,
            payout: 0.49,
            profit: 0.14,
            exit_tick_display_value: '1000.14',
            exit_tick_time: Math.floor(Date.now() / 1000),
          },
        });
        // 2) Só depois chega a resposta do buy
        socket.emitMessage({
          msg_type: 'buy',
          req_id: payload.req_id,
          buy: {
            contract_id: 55112233,
            buy_price: 0.35,
            purchase_time: Math.floor(Date.now() / 1000),
          },
        });
        return true;
      }
      return false;
    });

    let result: any;
    await act(async () => {
      result = await getApi().executeAndAwaitDigitTrade({
        contractType: 'DIGITUNDER',
        stake: 0.35,
        symbol: '1HZ10V',
        duration: 1,
        initiator: 'Manual',
        barrier: 7,
      });
    });

    expect(result.success).toBe(true);
    expect(result.verifiedByDeriv).toBe(true);
    expect(result.contractId).toBe(55112233);
    expect(result.won).toBe(true);
    expect(result.exitDigit).toBe(4);
    const matchingOps = getApi().operationsLog.filter((op) => op.id === 55112233);
    expect(matchingOps).toHaveLength(1);
    expect(matchingOps[0]?.status).toBe('won');
  });
});
