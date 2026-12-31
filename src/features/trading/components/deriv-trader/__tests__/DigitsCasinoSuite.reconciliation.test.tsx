import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DigitsCasinoSuite } from '../DigitsCasinoSuite';
import {
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  createInitialCasinoSessionState,
} from '@/engines/deriv-digits-casino-engine';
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

function buildMockApiState(
  overrides: Partial<DerivApiContextTypeDigits> = {}
): DerivApiContextTypeDigits {
  return {
    ws: null,
    isConnected: true,
    isConnecting: false,
    connectionError: null,
    demoToken: 'demo-tok',
    realToken: null,
    activeToken: 'demo-tok',
    accountType: 'demo',
    resolvedAccountId: 'VRTC12345',
    accountBalance: { balance: 100, currency: 'USD', loading: false },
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
          } as any,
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
    } as any,
    livePipSize: 2,
    setActiveSymbol: vi.fn(),
    priceTicks: [{ epoch: 1700000001, price: 1000.12 }],
    liveDigitTicks: [
      {
        epoch: 1700000001,
        price: 1000.12,
        quoteStr: '1000.12',
        lastDigit: 2,
        pipSize: 2,
        receivedAtMs: Date.now(),
        tickLagMs: 40,
        source: 'DERIV_WS',
      },
    ],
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
    executeTrade: vi.fn(async () => ({ success: true, message: 'ok', contractId: 1 })),
    executeAndAwaitDigitTrade: vi.fn(async () => ({
      success: true,
      message: 'ok',
      contractId: 1,
      won: true,
      profitUsd: 0.14,
      verifiedByDeriv: true,
      executionState: 'settled' as const,
      unknownState: false,
    })),
    livePayouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
    symbolSupportsDigits: true,
    refreshLivePayouts: vi.fn(async () => DEFAULT_LIVE_DIGIT_PAYOUTS),
    reconcilePendingContracts: vi.fn(async () => 1),
    hasUnknownOrderState: false,
    unknownOrderMessage: null,
    executionTelemetry: {
      wsRttMs: 40,
      avgWsRttMs: 40,
      lastBuyAckMs: 120,
      avgBuyAckMs: 120,
      lastSettlementMs: 1400,
      avgSettlementMs: 1400,
      lastTickLagMs: 40,
      avgTickLagMs: 40,
      confirmedContracts: 0,
      pendingContracts: 0,
      lastVerifiedContractId: null,
      lastVerifiedExitQuote: null,
      lastVerifiedExitDigit: null,
      lastVerifiedAtIso: null,
    },
    sellContract: vi.fn(async () => ({ success: false, message: 'auto' })),
    tradeAnnotations: [],
    durationLimits: null,
    clearActiveContracts: vi.fn(),
    getHistoricalData: vi.fn(async () => []),
    connectionEvents: [],
    ...overrides,
  };
}

function findButtonByText(container: HTMLElement, pattern: RegExp): HTMLButtonElement | undefined {
  const buttons = Array.from(container.querySelectorAll('button'));
  return buttons.find((b) => pattern.test(b.textContent || ''));
}

describe('DigitsCasinoSuite — reconciled contract application & pilot locking', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  beforeEach(() => {
    localStorage.clear();
    mockToast.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  it('bloqueia piloto e disparo manual enquanto houver pendência, e aplica contrato reconciliado exatamente uma vez', async () => {
    const reconcileMock = vi.fn(async () => 1);
    const nowIso = new Date().toISOString();

    const pendingOp: any = {
      id: 441001,
      asset: '1HZ10V',
      direction: 'fall',
      stake: 8.5,
      status: 'pending',
      timestamp: nowIso,
      duration: 1,
      durationUnit: 't',
      initiator: 'Piloto',
      entryPrice: 1000.12,
      isSellable: false,
      expirationTime: Date.now() + 2000,
      contractType: 'DIGITUNDER',
      accountType: 'demo',
    };

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        operationsLog: [pendingOp],
        reconcilePendingContracts: reconcileMock,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });

    // Banner de bloqueio presente e botões Iniciar Piloto + Disparo Manual desabilitados
    expect(container!.querySelector('[data-testid="digits-pending-block-banner"]')).not.toBeNull();
    const pilotBtn = findButtonByText(container!, /Piloto Bloqueado/i);
    const manualBtn = findButtonByText(container!, /Disparo Manual/i);
    expect(pilotBtn).toBeDefined();
    expect(manualBtn).toBeDefined();
    expect(pilotBtn!.disabled).toBe(true);
    expect(manualBtn!.disabled).toBe(true);

    // Clicar em "Reconciliar agora" dispara reconcilePendingContracts({ forceFullCheck: true })
    const reconcileBtn = findButtonByText(container!, /Reconciliar agora/i);
    expect(reconcileBtn).toBeDefined();
    await act(async () => {
      reconcileBtn!.click();
    });
    expect(reconcileMock).toHaveBeenCalledWith({ forceFullCheck: true });

    // Agora a Deriv reconcilia #441001 como PERDA de -$8.50 (ultrapassa Stop-Loss de $8.00)
    const settledOp: any = {
      ...pendingOp,
      status: 'lost',
      apiStatus: 'lost',
      result: -8.5,
      exitTimestamp: new Date().toISOString(),
      validationLog: { exitDigit: 9, verifiedByDeriv: true },
    };

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        operationsLog: [settledOp],
        reconcilePendingContracts: reconcileMock,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });

    const persisted1 = JSON.parse(localStorage.getItem('derivDigitsCasinoSuite_v1_demo') || '{}');
    expect(persisted1.sessionState.sessionPnlUsd).toBe(-8.5);
    expect(persisted1.sessionState.totalTrades).toBe(1);
    expect(persisted1.sessionState.stopReason).toBe('STOP_LOSS');
    expect(persisted1.sessionState.appliedContractIds).toEqual([441001]);

    // Banner de bloqueio some após reconciliação
    expect(container!.querySelector('[data-testid="digits-pending-block-banner"]')).toBeNull();

    // Re-render com o mesmo contrato liquidado NUNCA aplica duas vezes
    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        operationsLog: [{ ...settledOp }],
        reconcilePendingContracts: reconcileMock,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });

    const persisted2 = JSON.parse(localStorage.getItem('derivDigitsCasinoSuite_v1_demo') || '{}');
    expect(persisted2.sessionState.sessionPnlUsd).toBe(-8.5);
    expect(persisted2.sessionState.totalTrades).toBe(1);
    expect(persisted2.sessionState.appliedContractIds).toEqual([441001]);
  });

  it('respeita appliedContractIds persistidos no localStorage após reload e só aplica contratos novos', async () => {
    const startedAt = Date.now() - 10_000;
    const prePersisted = {
      config: DEFAULT_DIGITS_CASINO_CONFIG,
      sessionStartedAtMs: startedAt,
      sessionState: {
        ...createInitialCasinoSessionState(),
        sessionPnlUsd: -1.0,
        cycleStep: 1,
        cycleDebtUsd: 1.0,
        totalTrades: 1,
        totalLosses: 1,
        appliedContractIds: [9001],
      },
    };
    localStorage.setItem('derivDigitsCasinoSuite_v1_demo', JSON.stringify(prePersisted));

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        operationsLog: [
          {
            id: 9001,
            asset: '1HZ10V',
            direction: 'fall',
            stake: 1.0,
            status: 'lost',
            result: -1.0,
            timestamp: new Date(startedAt + 1000).toISOString(),
            duration: 1,
            durationUnit: 't',
            initiator: 'Piloto',
            entryPrice: 1000.12,
            isSellable: false,
            expirationTime: startedAt + 3000,
            contractType: 'DIGITUNDER',
            accountType: 'demo',
          } as any,
          {
            id: 9002,
            asset: '1HZ10V',
            direction: 'fall',
            stake: 0.5,
            status: 'lost',
            result: -0.5,
            timestamp: new Date(startedAt + 4000).toISOString(),
            duration: 1,
            durationUnit: 't',
            initiator: 'Piloto',
            entryPrice: 1000.13,
            isSellable: false,
            expirationTime: startedAt + 6000,
            contractType: 'DIGITUNDER',
            accountType: 'demo',
          } as any,
        ],
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });

    const persisted = JSON.parse(localStorage.getItem('derivDigitsCasinoSuite_v1_demo') || '{}');
    // #9001 NÃO foi reaplicado; apenas #9002 entrou (-1.00 + -0.50 = -1.50)
    expect(persisted.sessionState.sessionPnlUsd).toBe(-1.5);
    expect(persisted.sessionState.totalTrades).toBe(2);
    expect(persisted.sessionState.appliedContractIds).toEqual([9001, 9002]);
  });

  it('mantém piloto bloqueado quando hasUnknownOrderState=true mesmo com operationsLog vazio', async () => {
    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        operationsLog: [],
        hasUnknownOrderState: true,
        unknownOrderMessage: 'Estado desconhecido após timeout do buy.',
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });

    const banner = container!.querySelector('[data-testid="digits-pending-block-banner"]');
    expect(banner).not.toBeNull();
    expect(banner!.textContent).toMatch(/compra em estado desconhecido/i);
    expect(findButtonByText(container!, /Piloto Bloqueado/i)!.disabled).toBe(true);
    expect(findButtonByText(container!, /Disparo Manual/i)!.disabled).toBe(true);
  });

  it('NÃO bloqueia nem pausa o piloto durante ordem normal em voo logo após clicar em Iniciar Piloto', async () => {
    let resolveTrade!: (value: any) => void;
    const executeMock = vi.fn(
      () =>
        new Promise<any>((resolve) => {
          resolveTrade = resolve;
        })
    );

    const tick1 = {
      epoch: 1700000001,
      price: 1000.12,
      quoteStr: '1000.12',
      lastDigit: 2,
      pipSize: 2,
      receivedAtMs: Date.now(),
      tickLagMs: 30,
      source: 'DERIV_WS' as const,
    };

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        liveDigitTicks: [tick1],
        operationsLog: [],
        executeAndAwaitDigitTrade: executeMock,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });

    const startBtn = findButtonByText(container!, /Iniciar Piloto/i);
    expect(startBtn).toBeDefined();
    expect(startBtn!.disabled).toBe(false);

    // 1) Usuário clica em "Iniciar Piloto"
    await act(async () => {
      startBtn!.click();
    });
    expect(findButtonByText(container!, /Pausar Piloto/i)).toBeDefined();
    expect(container!.querySelector('[data-testid="digits-pending-block-banner"]')).toBeNull();

    // 2) Chega novo tick oficial -> piloto envia 1 ordem (entra em voo)
    const tick2 = {
      ...tick1,
      epoch: 1700000002,
      price: 1000.15,
      quoteStr: '1000.15',
      lastDigit: 5,
    };
    const inFlightOp: any = {
      id: 77001,
      asset: '1HZ10V',
      direction: 'fall',
      stake: 0.35,
      status: 'pending',
      timestamp: new Date().toISOString(),
      duration: 1,
      durationUnit: 't',
      initiator: 'Piloto',
      entryPrice: 1000.15,
      isSellable: false,
      expirationTime: Date.now() + 2000,
      contractType: 'DIGITUNDER',
      accountType: 'demo',
    };

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        liveDigitTicks: [tick1, tick2],
        operationsLog: [],
        executeAndAwaitDigitTrade: executeMock,
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });

    expect(executeMock).toHaveBeenCalledTimes(1);

    // 3) Enquanto a ordem está em voo, o hook registra 1 contrato pending + telemetry.pendingContracts=1
    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        liveDigitTicks: [tick1, tick2],
        operationsLog: [inFlightOp],
        executeAndAwaitDigitTrade: executeMock,
        executionTelemetry: {
          ...buildMockApiState().executionTelemetry,
          pendingContracts: 1,
        },
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });

    // NÃO deve exibir banner de bloqueio nem pausar o piloto!
    expect(container!.querySelector('[data-testid="digits-pending-block-banner"]')).toBeNull();
    expect(findButtonByText(container!, /Pausar Piloto/i)).toBeDefined();
    expect(findButtonByText(container!, /Piloto Bloqueado/i)).toBeUndefined();

    // 4) Ordem liquida normalmente na Deriv
    const settledOp: any = {
      ...inFlightOp,
      status: 'won',
      apiStatus: 'won',
      result: 0.14,
      exitTimestamp: new Date().toISOString(),
      validationLog: { exitDigit: 4, verifiedByDeriv: true },
    };

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        liveDigitTicks: [tick1, tick2],
        operationsLog: [settledOp],
        executeAndAwaitDigitTrade: executeMock,
        executionTelemetry: {
          ...buildMockApiState().executionTelemetry,
          pendingContracts: 0,
          confirmedContracts: 1,
        },
      })
    );

    await act(async () => {
      resolveTrade({
        success: true,
        message: 'Vitória oficial #77001',
        contractId: 77001,
        won: true,
        buyPriceUsd: 0.35,
        profitUsd: 0.14,
        exitDigit: 4,
        verifiedByDeriv: true,
        executionState: 'settled',
        unknownState: false,
      });
      root!.render(<DigitsCasinoSuite />);
    });

    // Piloto continua armado e sessão registrou exatamente 1 trade
    expect(container!.querySelector('[data-testid="digits-pending-block-banner"]')).toBeNull();
    expect(findButtonByText(container!, /Pausar Piloto/i)).toBeDefined();
    const persisted = JSON.parse(localStorage.getItem('derivDigitsCasinoSuite_v1_demo') || '{}');
    expect(persisted.sessionState.totalTrades).toBe(1);
    expect(persisted.sessionState.appliedContractIds).toEqual([77001]);
  });
});
