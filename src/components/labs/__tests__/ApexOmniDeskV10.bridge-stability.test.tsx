import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { OmniV10Tick } from '@/types/omni-desk-v10';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bridgeTracker = {
  connectCalls: 0,
  disconnectCalls: 0,
  onTick: null as ((tick: OmniV10Tick) => void) | null,
};

vi.mock('@/services/omni-v10-deriv-bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/services/omni-v10-deriv-bridge')>();
  class MockOmniV10DerivBridge {
    private callbacks: {
      onConnectionChange: (state: 'LIVE_DERIV' | 'CONNECTING', detail?: string) => void;
      onTick: (tick: OmniV10Tick) => void;
    };
    constructor(callbacks: {
      onConnectionChange: (state: 'LIVE_DERIV' | 'CONNECTING', detail?: string) => void;
      onTick: (tick: OmniV10Tick) => void;
    }) {
      this.callbacks = callbacks;
      bridgeTracker.onTick = callbacks.onTick;
    }
    public async connect(): Promise<void> {
      bridgeTracker.connectCalls += 1;
      this.callbacks.onConnectionChange('LIVE_DERIV');
    }
    public disconnect(): void {
      bridgeTracker.disconnectCalls += 1;
    }
    public async switchSymbol(): Promise<void> {}
    public async switchTimeframe(): Promise<void> {}
    public async reconcileOpenPortfolio(): Promise<void> {}
    public getCachedMultipliers(): number[] | undefined {
      return [10, 20, 30, 50, 100];
    }
    public async fetchMultipliersForSymbol(): Promise<number[] | null> {
      return [10, 20, 30, 50, 100];
    }
  }

  return {
    ...actual,
    OmniV10DerivBridge: MockOmniV10DerivBridge,
    checkClaritasDerivCredentials: vi.fn().mockResolvedValue({
      hasDemoCreds: false,
      hasRealCreds: false,
    }),
    fetchMultiTimeframeCandlesSnapshot: vi.fn().mockResolvedValue({}),
    scanDerivUniverseOos: vi.fn().mockResolvedValue([]),
  };
});

import { ApexOmniDeskV10 } from '@/components/labs/ApexOmniDeskV10';

describe('ApexOmniDeskV10 — Estabilidade da conexão WebSocket e faixa de status', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
      container = null;
    }
    bridgeTracker.connectCalls = 0;
    bridgeTracker.disconnectCalls = 0;
    bridgeTracker.onTick = null;
  });

  it('NÃO desconecta nem reconecta a ponte Deriv WebSocket quando chegam ticks ao vivo', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(<ApexOmniDeskV10 initialSymbol="1HZ25V" initialTimeframe="M1" />);
    });

    expect(bridgeTracker.connectCalls).toBe(1);
    expect(bridgeTracker.disconnectCalls).toBe(0);
    expect(bridgeTracker.onTick).not.toBeNull();

    const baseTs = Date.UTC(2026, 0, 1, 12, 0, 0);
    for (let i = 0; i < 6; i += 1) {
      const mid = 1000 + i * 0.15;
      await act(async () => {
        bridgeTracker.onTick!({
          symbol: '1HZ25V',
          timestamp: baseTs + i * 1000,
          mid,
          bid: mid - 0.05,
          ask: mid + 0.05,
          dataSource: 'DERIV_WS',
          bidAskSource: 'DERIV_QUOTE',
        });
      });
    }

    // Antes da correção, cada tick recriava openOrder -> processIncomingTick -> derrubava o WS!
    expect(bridgeTracker.connectCalls).toBe(1);
    expect(bridgeTracker.disconnectCalls).toBe(0);
    expect(container.textContent).toContain('Deriv Ao Vivo (Paper Realista)');
    expect(container.textContent).not.toContain('Conectando Deriv WS...');
  });
});
