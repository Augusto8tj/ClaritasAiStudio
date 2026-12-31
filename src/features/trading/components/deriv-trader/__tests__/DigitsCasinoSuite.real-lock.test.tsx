import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DigitsCasinoSuite } from '../DigitsCasinoSuite';
import {
  DEFAULT_DIGITS_CASINO_CONFIG,
  DEFAULT_LIVE_DIGIT_PAYOUTS,
  createInitialCasinoSessionState,
  type LiveDigitPayoutMap,
} from '@/engines/deriv-digits-casino-engine';
import type { HistoricalDigitTick } from '@/engines/deriv-digits-historian-engine';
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

function buildAlternatingBiasedTicks(
  count = 2500,
  endEpochSec = Math.floor(Date.now() / 1000)
): HistoricalDigitTick[] {
  const startEpochSec = endEpochSec - (count - 1);
  const ticks: HistoricalDigitTick[] = [];
  for (let i = 0; i < count; i += 1) {
    const isEven = i % 2 === 0;
    const digit = isEven ? [0, 2, 4, 6, 8][i % 5]! : [1, 3, 5, 7, 9][i % 5]!;
    ticks.push({
      epoch: startEpochSec + i,
      quote: 1000 + digit / 100,
      lastDigit: digit,
    });
  }
  return ticks;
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
  const defaultLiveTicks = buildLiveDigitTicks([
    2, 1, 4, 3, 6, 5, 8, 7, 0, 9, 2, 1, 4, 3, 6, 5, 8, 7, 0, 9, 2, 1, 4, 3, 6, 5, 8, 7, 0, 9, 2,
  ]);
  return {
    ws: null,
    isConnected: true,
    isConnecting: false,
    connectionError: null,
    demoToken: 'demo-tok',
    realToken: 'real-tok',
    activeToken: 'real-tok',
    accountType: 'real',
    resolvedAccountId: 'CR999999',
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
          } as any,
          {
            value: '1HZ25V',
            label: 'Volatility 25 (1s) Index',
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
    priceTicks: defaultLiveTicks.map((t) => ({ epoch: t.epoch, price: t.price })),
    liveDigitTicks: defaultLiveTicks,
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
      won: false,
      buyPriceUsd: 1.0,
      profitUsd: -1.0,
      exitDigit: 2,
      verifiedByDeriv: true,
      executionState: 'settled' as const,
      unknownState: false,
    })),
    livePayouts: DEFAULT_LIVE_DIGIT_PAYOUTS,
    symbolSupportsDigits: true,
    refreshLivePayouts: vi.fn(async () => DEFAULT_LIVE_DIGIT_PAYOUTS),
    reconcilePendingContracts: vi.fn(async () => 0),
    fetchPaginatedDigitTicksHistory: vi.fn(async () => ({
      ticks: [],
      fromCache: false,
    })),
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

function confirmRealAccountCheckbox(container: HTMLElement) {
  const labels = Array.from(container.querySelectorAll('label'));
  const realLabel = labels.find((l) => /Confirmo operar em Conta Real/i.test(l.textContent || ''));
  const checkbox = realLabel?.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
  expect(checkbox).not.toBeNull();
  if (!checkbox!.checked) {
    checkbox!.click();
  }
}

async function flushCalibrationMicrotasks(ticks = 6) {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('DigitsCasinoSuite — FASE 1 Trava de Conta Real (HISTORIADORA_25)', () => {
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
    vi.useRealTimers();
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

  it('reload com dívida salva em Conta Real bloqueia Piloto e Manual sem aprovação (nunca envia recuperação G2)', async () => {
    const executeMock = vi.fn();
    localStorage.setItem(
      'derivDigitsCasinoSuite_v1_real',
      JSON.stringify({
        config: {
          ...DEFAULT_DIGITS_CASINO_CONFIG,
          mode: 'HISTORIADORA_25',
          baseStakeUsd: 1.0,
          maxMartingaleSteps: 4,
          stopLossUsd: 25,
        },
        sessionState: {
          ...createInitialCasinoSessionState(),
          cycleStep: 2,
          cycleDebtUsd: 4.5,
          sessionPnlUsd: -4.5,
          totalTrades: 2,
          totalLosses: 2,
        },
        sessionStartedAtMs: Date.now() - 60_000,
      })
    );

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        accountType: 'real',
        executeAndAwaitDigitTrade: executeMock,
        // Retorna < 500 ticks para simular ausência de aprovação científica válida
        fetchPaginatedDigitTicksHistory: vi.fn(async () => ({ ticks: [], fromCache: false })),
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });
    await flushCalibrationMicrotasks();

    // Confirma ciência de Conta Real
    await act(async () => {
      confirmRealAccountCheckbox(container!);
    });

    // Aviso de Trava de Conta Real + dívida anterior ignorada presente na UI
    expect(container!.querySelector('[data-testid="real-historian-lock-summary"]')).not.toBeNull();
    expect(container!.textContent).toContain('Dívida de ciclo anterior detectada');

    // Disparo Manual bloqueado (disabled) e stake exibido é o fixo ($1.00), não G2!
    const manualBtn = findButtonByText(container!, /Disparo Manual/i);
    expect(manualBtn).toBeDefined();
    expect(manualBtn!.disabled).toBe(true);
    expect(manualBtn!.textContent).toContain('$1.00');

    // Clicar em Iniciar Piloto também é bloqueado pela Trava (mesmo com cycleStep === 2 salvo!)
    const pilotBtn = findButtonByText(container!, /Iniciar Piloto/i);
    expect(pilotBtn).toBeDefined();
    await act(async () => {
      pilotBtn!.click();
    });

    expect(executeMock).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringMatching(/Trava de Honestidade/i),
        variant: 'destructive',
      })
    );
  });

  it('perda em G0 com modelo aprovado mantém stake fixo $1.00 sem G1+, expira após 10 minutos e invalida ao trocar ativo', async () => {
    vi.useFakeTimers();
    const baseTime = new Date('2026-12-31T12:00:00Z').getTime();
    vi.setSystemTime(baseTime);

    const fetchTicksMock = vi.fn(async (_opts?: any) => ({
      ticks: buildAlternatingBiasedTicks(2400, Math.floor(Date.now() / 1000)),
      fromCache: false,
    }));
    let contractCounter = 500001;
    const executeMock = vi.fn(async (params: any) => ({
      success: true,
      message: `Perda simulada (${params.contractType})`,
      contractId: contractCounter++,
      won: false,
      buyPriceUsd: params.stake,
      profitUsd: -params.stake,
      exitDigit: 2,
      buyAckMs: 90,
      settlementMs: 1100,
      verifiedByDeriv: true,
      executionState: 'settled' as const,
      unknownState: false,
    }));

    localStorage.setItem(
      'derivDigitsCasinoSuite_v1_real',
      JSON.stringify({
        config: {
          ...DEFAULT_DIGITS_CASINO_CONFIG,
          mode: 'HISTORIADORA_25',
          baseStakeUsd: 1.0,
          maxMartingaleSteps: 4,
          stopLossUsd: 25,
          historianProfile: 'STRICT_SCIENTIFIC',
        },
        sessionState: createInitialCasinoSessionState(),
        sessionStartedAtMs: baseTime,
      })
    );

    const apiState1 = buildMockApiState({
      accountType: 'real',
      activeSymbol: '1HZ10V',
      executeAndAwaitDigitTrade: executeMock,
      fetchPaginatedDigitTicksHistory: fetchTicksMock,
    });
    mockUseDerivApiDigits.mockReturnValue(apiState1);

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });
    // Deixa a auto-calibração + setTimeout(25ms) do controle CSPRNG finalizar
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    await flushCalibrationMicrotasks();

    await act(async () => {
      confirmRealAccountCheckbox(container!);
    });

    // 1) Primeiro disparo (G0) com modelo aprovado -> perde -$1.00
    const manualBtn1 = findButtonByText(container!, /Disparo Manual/i);
    expect(manualBtn1).toBeDefined();
    expect(manualBtn1!.disabled).toBe(false);
    expect(manualBtn1!.textContent).toContain('$1.00');

    await act(async () => {
      manualBtn1!.click();
      await Promise.resolve();
    });
    expect(executeMock).toHaveBeenCalledTimes(1);
    expect(executeMock.mock.calls[0]![0]).toMatchObject({
      stake: 1.0,
      cycleStep: 0,
      symbol: '1HZ10V',
    });

    // Estado persistido após perda em G0 NÃO arma G1 nem acumula cycleDebtUsd
    const persistedAfterLoss = JSON.parse(
      localStorage.getItem('derivDigitsCasinoSuite_v1_real') || '{}'
    );
    expect(persistedAfterLoss.sessionState.sessionPnlUsd).toBe(-1.0);
    expect(persistedAfterLoss.sessionState.cycleStep).toBe(0);
    expect(persistedAfterLoss.sessionState.cycleDebtUsd).toBe(0);

    // 2) Segundo disparo após perda em G0 continua em stake fixo $1.00 (sem G1+)
    const manualBtn2 = findButtonByText(container!, /Disparo Manual/i);
    expect(manualBtn2!.disabled).toBe(false);
    expect(manualBtn2!.textContent).toContain('$1.00');
    await act(async () => {
      manualBtn2!.click();
      await Promise.resolve();
    });
    expect(executeMock).toHaveBeenCalledTimes(2);
    expect(executeMock.mock.calls[1]![0]).toMatchObject({
      stake: 1.0,
      cycleStep: 0,
    });

    // 3) Troca de payout invalida aprovação imediatamente (sem precisar expirar 10 min)
    const changedPayouts: LiveDigitPayoutMap = {
      ...DEFAULT_LIVE_DIGIT_PAYOUTS,
      payoutEvenOdd: DEFAULT_LIVE_DIGIT_PAYOUTS.payoutEvenOdd - 0.02,
    };
    mockUseDerivApiDigits.mockReturnValue({
      ...apiState1,
      livePayouts: changedPayouts,
    });
    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });
    const manualAfterPayoutChange = findButtonByText(container!, /Disparo Manual/i);
    expect(manualAfterPayoutChange!.disabled).toBe(true);

    // Restaura payouts originais -> aprovação volta válida enquanto < 10 min
    mockUseDerivApiDigits.mockReturnValue(apiState1);
    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });
    expect(findButtonByText(container!, /Disparo Manual/i)!.disabled).toBe(false);

    // 4) Troca de ativo (1HZ10V -> 1HZ25V) invalida aprovação imediatamente
    mockUseDerivApiDigits.mockReturnValue({
      ...apiState1,
      activeSymbol: '1HZ25V',
      // Simula que nova auditoria no novo ativo ainda não aprovou nada
      fetchPaginatedDigitTicksHistory: vi.fn(async () => ({ ticks: [], fromCache: false })),
    });
    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
      await Promise.resolve();
    });
    expect(findButtonByText(container!, /Disparo Manual/i)!.disabled).toBe(true);

    // Volta para 1HZ10V (ainda dentro dos 10 min)
    mockUseDerivApiDigits.mockReturnValue(apiState1);
    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });
    expect(findButtonByText(container!, /Disparo Manual/i)!.disabled).toBe(false);

    // 5) Avança o relógio além de 10 minutos a partir do último tick auditado -> aprovação EXPIRA e mostra motivo + botão Recalibrar
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 6000);
    });
    const manualAfterExpiry = findButtonByText(container!, /Disparo Manual/i);
    expect(manualAfterExpiry!.disabled).toBe(true);

    const invalidBanner = container!.querySelector('[data-testid="historian-approval-invalid-banner"]');
    expect(invalidBanner).not.toBeNull();
    expect(invalidBanner!.textContent).toMatch(/expirada/i);

    const pilotAfterExpiry = findButtonByText(container!, /Iniciar Piloto/i);
    expect(pilotAfterExpiry).toBeDefined();
    await act(async () => {
      pilotAfterExpiry!.click();
    });
    // Nenhuma ordem adicional foi enviada após a expiração
    expect(executeMock).toHaveBeenCalledTimes(2);
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: expect.stringMatching(/expirada/i),
        variant: 'destructive',
      })
    );

    // 6) Clicar em "Recalibrar" baixa ticks novos ignorando cache (forceRefresh: true) e revalida a aprovação
    const recalibrateBtn = container!.querySelector(
      '[data-testid="historian-recalibrate-btn"]'
    ) as HTMLButtonElement | null;
    expect(recalibrateBtn).not.toBeNull();
    expect(recalibrateBtn!.textContent).toMatch(/Recalibrar/i);
    fetchTicksMock.mockClear();

    await act(async () => {
      recalibrateBtn!.click();
      await vi.advanceTimersByTimeAsync(100);
    });
    await flushCalibrationMicrotasks();

    expect(fetchTicksMock).toHaveBeenCalledWith(
      expect.objectContaining({
        symbol: '1HZ10V',
        forceRefresh: true,
      })
    );
    expect(findButtonByText(container!, /Disparo Manual/i)!.disabled).toBe(false);
  }, 20_000);

  it('FASE 2 (Demo): recuperação desligada por padrão na G0 dinâmica; ao ligar mostra meta fixa em USD, Matches excluído e exposição máxima antes de iniciar', async () => {
    localStorage.setItem(
      'derivDigitsCasinoSuite_v1_demo',
      JSON.stringify({
        config: {
          ...DEFAULT_DIGITS_CASINO_CONFIG,
          mode: 'HISTORIADORA_25',
          baseStakeUsd: 1.0,
          maxMartingaleSteps: 3,
          stopLossUsd: 25,
          historianProfile: 'AUTO_TOURNAMENT',
        },
        sessionState: createInitialCasinoSessionState(),
        sessionStartedAtMs: Date.now(),
      })
    );

    mockUseDerivApiDigits.mockReturnValue(
      buildMockApiState({
        accountType: 'demo',
        resolvedAccountId: 'VRTC123456',
        fetchPaginatedDigitTicksHistory: vi.fn(async () => ({ ticks: [], fromCache: false })),
      })
    );

    await act(async () => {
      root!.render(<DigitsCasinoSuite />);
    });
    await flushCalibrationMicrotasks();

    const recoveryPanel = container!.querySelector('[data-testid="demo-dynamic-recovery-panel"]');
    expect(recoveryPanel).not.toBeNull();

    // Desligada por padrão
    const toggle = container!.querySelector(
      '[data-testid="demo-dynamic-recovery-toggle"]'
    ) as HTMLInputElement | null;
    expect(toggle).not.toBeNull();
    expect(toggle!.checked).toBe(false);
    expect(container!.querySelector('[data-testid="demo-recovery-target-input"]')).toBeNull();

    // Ao ligar: exibe meta fixa em USD, aviso de Matches excluído e exposição máxima antes de iniciar
    await act(async () => {
      toggle!.click();
    });

    expect(toggle!.checked).toBe(true);
    const targetInput = container!.querySelector(
      '[data-testid="demo-recovery-target-input"]'
    ) as HTMLInputElement | null;
    expect(targetInput).not.toBeNull();
    expect(Number(targetInput!.value)).toBeGreaterThan(0);

    const maxExposureBox = container!.querySelector('[data-testid="demo-recovery-max-exposure"]');
    expect(maxExposureBox).not.toBeNull();
    expect(maxExposureBox!.textContent).toMatch(/Exposição máxima/i);
    expect(recoveryPanel!.textContent).toMatch(/Matches.*excluído/i);
  });
});
