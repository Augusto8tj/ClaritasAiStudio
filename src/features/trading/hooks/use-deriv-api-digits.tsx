// src/features/trading/hooks/use-deriv-api-digits.tsx
'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo, type ReactNode } from 'react';
import type { TradeResult, Operation, OperationInitiator, DurationUnit, TickData, Asset, ChartData, CandleData, TimePeriod, ChartType, TradeAnnotation, DurationLimits } from '@/lib/types';
import { useToast } from '@/hooks/use-toast';
import { validateAndLogContract } from '@/features/trading/utils/contract-validator';
import { globalLatencyMonitor } from '../utils/latency-monitor';
import {
    getCachedDerivServerSecrets,
    hasDerivServerSecret,
    resolveUnifiedDerivWsUrl,
    authorizeDerivSocketIfNeeded,
    normalizeDerivActiveSymbol,
    resolveDerivDecimalPlaces,
    type DerivServerSecretsStatus,
} from '../services/deriv-connection-helper';
import {
    DEFAULT_LIVE_DIGIT_PAYOUTS,
    extractOfficialLastDigit,
    isDerivDigitsEligibleSymbol,
    MIN_DERIV_DIGIT_STAKE_USD,
    type DigitContractCode,
    type LiveDigitPayoutMap,
} from '@/engines/deriv-digits-casino-engine';
import { HistorianCancelledError } from '@/engines/deriv-digits-historian-worker-client';

// --- CONSTANTS ---
const DERIV_DEMO_TOKEN_KEY = 'derivDemoApiToken';
const DERIV_REAL_TOKEN_KEY = 'derivRealApiToken';
const DERIV_ACCOUNT_TYPE_KEY = 'derivAccountType';
const DERIV_DIGITS_LOG_KEY = 'derivDigitsOperationsLog_v6';

const ACCOUNT_IDS = {
    demo: 'DOT93059550',
    real: 'ROT91769363'
};

const marketNameMapping: Record<string, string> = {
    'synthetic_index': 'Índices Sintéticos (Dígitos)',
    'forex': 'Forex',
    'commodities': 'Matérias-Primas',
    'basket_index': 'Cestas',
    'stock_index': 'Índices de Ações',
    'cryptocurrency': 'Criptomoedas'
};

const MAX_TICKS = 500;

// --- TYPES ---
export type DigitContractType = DigitContractCode;
export type AccountType = 'demo' | 'real';

export interface AccountBalance {
    balance: number | null;
    currency: string | null;
    loading: boolean;
}

export type PromiseCallbacks = {
    resolve: (value: any) => void;
    reject: (reason?: any) => void;
};

export interface AssetGroup {
    label: string;
    options: Asset[];
}

export interface ConnectionEvent {
    timestamp: string;
    message: string;
    type: 'success' | 'error' | 'warning' | 'info';
}

export interface LiveDigitTick {
    epoch: number;
    price: number;
    quoteStr: string;
    lastDigit: number;
    pipSize: number;
    receivedAtMs: number;
    tickLagMs: number;
    source: 'DERIV_WS';
}

export interface DigitsExecutionTelemetry {
    wsRttMs: number | null;
    avgWsRttMs: number | null;
    lastBuyAckMs: number | null;
    avgBuyAckMs: number | null;
    lastSettlementMs: number | null;
    avgSettlementMs: number | null;
    lastTickLagMs: number | null;
    avgTickLagMs: number | null;
    confirmedContracts: number;
    pendingContracts: number;
    lastVerifiedContractId: number | null;
    lastVerifiedExitQuote: string | null;
    lastVerifiedExitDigit: number | null;
    lastVerifiedAtIso: string | null;
}

export interface SettledDigitExecutionResult {
    success: boolean;
    message: string;
    contractId?: number;
    won?: boolean;
    profitUsd?: number;
    payoutUsd?: number;
    buyPriceUsd?: number;
    entryTickDisplay?: string;
    exitTickDisplay?: string;
    exitDigit?: number;
    buyAckMs?: number;
    settlementMs?: number;
    verifiedByDeriv?: boolean;
    executionState?: 'settled' | 'rejected' | 'unknown';
    unknownState?: boolean;
    idempotencyKey?: string;
    viaServerGateway?: boolean;
}

export interface OperatorAuthClientStatus {
    loaded: boolean;
    envPasscodeConfigured: boolean;
    requiresBootstrapClaim: boolean;
}

export interface ServerGatewayClientStatus {
    accountType: 'demo' | 'real';
    policy: {
        killSwitchActive: boolean;
        killSwitchReason: string | null;
        maxStakeUsd: number;
        dailyLossLimitUsd: number;
        updatedAtMs: number;
    };
    dailyRisk: {
        dayKey: string;
        realizedPnlUsd: number;
        pendingExposureUsd: number;
        settledCount: number;
        pendingCount: number;
    };
    allowedSymbols: string[];
    allowedContracts: DigitContractCode[];
    demoTokenConfigured: boolean;
    realTokenConfigured: boolean;
    realAccountReady: boolean;
    wsHealth: {
        connected: boolean;
        accountLoginId: string | null;
        scopes: string[];
        scopesValid: boolean;
        scopesReason: string;
        balance: number | null;
        currency: string | null;
    };
    recentIntents: Array<{
        idempotencyKey: string;
        accountType: 'demo' | 'real';
        symbol: string;
        contractType: string;
        barrier: number | null;
        stakeUsd: number;
        status: string;
        contractId: number | null;
        profitUsd: number | null;
        exitDigit: number | null;
        rejectionReason: string | null;
        createdAtMs: number;
    }>;
    recentAuditEvents: Array<{
        id: number;
        eventType: string;
        accountType: string | null;
        detail: string;
        createdAtMs: number;
    }>;
}

/**
 * Classifica rejeições explícitas de validação da Deriv onde é seguro tentar o fallback `proposal -> buy`
 * (ou troca de `underlying_symbol` -> `symbol`), pois a corretora confirmou que NÃO executou a compra.
 */
export function isExplicitBuyValidationRejection(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const code = String((error as { code?: unknown }).code ?? '').trim();
    return /^(InputValidationFailed|ContractBuyValidationError)$/i.test(code);
}

/**
 * Classifica erros de transporte/timeout em que a ordem `buy` pode ter sido executada na Deriv
 * sem confirmação recebida pelo cliente. Nunca deve reenviar `buy` ou `proposal`.
 */
export function isUncertainBuyTransportError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const err = error as { code?: unknown; message?: unknown };
    const code = String(err.code ?? '').trim();
    const message = String(err.message ?? '').trim();
    if (/^Timeout$/i.test(code)) return true;
    if (!code) return true;
    return /timeout|closed|disconnect|network|socket|fechado|expirou/i.test(message);
}

interface PendingUnknownBuyOrder {
    symbol: string;
    contractType: DigitContractType;
    stakeUsd: number;
    sentAtEpoch: number;
    duration: number;
    durationUnit: DurationUnit;
    initiator: OperationInitiator;
    barrier?: number;
    strategy?: string;
}

function inferDigitContractTypeFromShortcode(shortcode?: string): DigitContractType | undefined {
    const sc = String(shortcode || '').toUpperCase();
    const match = sc.match(/^(DIGITOVER|DIGITUNDER|DIGITEVEN|DIGITODD|DIGITMATCH|DIGITDIFF)_/);
    return match ? (match[1] as DigitContractType) : undefined;
}

function inferSymbolFromShortcode(shortcode?: string): string | undefined {
    const sc = String(shortcode || '').toUpperCase();
    const match = sc.match(/^DIGIT(?:OVER|UNDER|EVEN|ODD|MATCH|DIFF)_([A-Z0-9]+)_/);
    return match ? match[1] : undefined;
}

export interface DerivApiContextTypeDigits {
    ws: WebSocket | null;
    isConnected: boolean;
    isConnecting: boolean;
    connectionError: string | null;
    demoToken: string | null;
    realToken: string | null;
    activeToken: string | null;
    accountType: AccountType;
    resolvedAccountId: string | null;
    accountBalance: AccountBalance;
    operationsLog: Operation[];
    assetGroups: AssetGroup[];
    isAssetsLoading: boolean;
    activeSymbol: string | null;
    activeAsset: Asset | null;
    livePipSize: number;
    setActiveSymbol: (symbol: string | null) => void;
    priceTicks: TickData[];
    liveDigitTicks: LiveDigitTick[];
    chartData: ChartData[];
    isChartLoading: boolean;
    chartError: string | null;
    chartType: ChartType;
    setChartType: (type: ChartType) => void;
    timePeriod: TimePeriod;
    setTimePeriod: (period: TimePeriod) => void;
    dataVersion: number;
    setAccountType: (type: AccountType) => void;
    setTokens: (tokens: { demo?: string; real?: string }) => void;
    disconnect: (type: AccountType) => void;
    reconnect: () => Promise<boolean>;
    executeTrade: (
        contractType: DigitContractType,
        stake: number,
        symbol: string,
        duration: number,
        durationUnit: DurationUnit,
        initiator: OperationInitiator,
        last_digit?: number,
        strategy?: string
    ) => Promise<TradeResult>;
    executeAndAwaitDigitTrade: (params: {
        contractType: DigitContractType;
        stake: number;
        symbol: string;
        duration: number;
        initiator: OperationInitiator;
        barrier?: number;
        strategy?: string;
        cycleStep?: number;
    }) => Promise<SettledDigitExecutionResult>;
    livePayouts: LiveDigitPayoutMap;
    symbolSupportsDigits: boolean | null;
    refreshLivePayouts: (symbol?: string, durationTicks?: number, baseStakeUsd?: number) => Promise<LiveDigitPayoutMap>;
    reconcilePendingContracts: (options?: { forceFullCheck?: boolean }) => Promise<number>;
    hasUnknownOrderState: boolean;
    unknownOrderMessage: string | null;
    executionTelemetry: DigitsExecutionTelemetry;
    sellContract: (contractId: number) => Promise<TradeResult>;
    tradeAnnotations: TradeAnnotation[];
    durationLimits: DurationLimits | null;
    clearActiveContracts: () => void;
    getHistoricalData: (symbol: string, style: 'ticks' | 'candles', count: number, period?: TimePeriod) => Promise<any[]>;
    fetchPaginatedDigitTicksHistory?: (params: {
        symbol: string;
        targetCount: number;
        forceRefresh?: boolean;
        signal?: AbortSignal;
        onProgress?: (progress: { fetched: number; target: number; page: number; totalPages: number }) => void;
    }) => Promise<{
        ticks: Array<{ epoch: number; price: number; quoteStr: string; lastDigit: number }>;
        fromCache: boolean;
        pipSize: number;
    }>;
    connectionEvents: ConnectionEvent[];
    // FASE 5: Gateway de Segurança no Servidor (Bearer apenas em memória, sem tokens no localStorage)
    operatorAuthStatus?: OperatorAuthClientStatus;
    isOperatorAuthenticated?: boolean;
    operatorSessionExpiresAtMs?: number | null;
    loginOrClaimOperator?: (
        passcode: string,
        mode?: 'login' | 'claim'
    ) => Promise<{ ok: boolean; error?: string; claimed?: boolean }>;
    logoutOperator?: () => void;
    serverGatewayStatus?: ServerGatewayClientStatus | null;
    refreshServerGatewayStatus?: () => Promise<ServerGatewayClientStatus | null>;
    toggleServerKillSwitch?: (
        active: boolean,
        reason?: string
    ) => Promise<{ ok: boolean; error?: string }>;
    updateServerRiskPolicy?: (patch: {
        maxStakeUsd?: number;
        dailyLossLimitUsd?: number;
    }) => Promise<{ ok: boolean; error?: string }>;
    serverKillSwitchActive?: boolean;
    realAccountServerReady?: boolean;
}

export const DerivApiContextDigits = createContext<DerivApiContextTypeDigits | undefined>(undefined);

const getGranularityForTimePeriod = (timePeriod: TimePeriod): number => {
    switch (timePeriod) {
        case '1m': return 60;
        case '5m': return 300;
        case '15m': return 900;
        case '30m': return 1800;
        case '1h': return 3600;
        case '8h': return 28800;
        case '1d': return 86400;
        default: return 60;
    }
};

const addDataPoint = (prevData: ChartData[], newPoint: ChartData): ChartData[] => {
    const data = [...prevData, newPoint];
    if (data.length > MAX_TICKS) {
        return data.slice(-MAX_TICKS);
    }
    return data;
};

interface PendingSettlementWaiter {
    resolve: (res: SettledDigitExecutionResult) => void;
    buySentAtMs: number;
    buyAckMs: number;
    stakeUsd: number;
    contractType: DigitContractType;
    barrier?: number;
    pollTimer?: ReturnType<typeof setInterval>;
    hardTimeout?: ReturnType<typeof setTimeout>;
}

export function useDerivApiDigitsState() {
    const { toast } = useToast();
    const [demoToken, setDemoToken] = useState<string | null>(null);
    const [realToken, setRealToken] = useState<string | null>(null);
    const [accountType, setAccountTypeState] = useState<AccountType>('demo');
    const accountTypeRef = useRef<AccountType>('demo');
    accountTypeRef.current = accountType;
    const accountGenerationRef = useRef<number>(0);
    const [resolvedAccountId, setResolvedAccountId] = useState<string | null>(null);
    const [accountBalance, setAccountBalance] = useState<AccountBalance>({ balance: null, currency: null, loading: true });
    const [isLoading, setIsLoading] = useState(true);
    const [operationsLog, setOperationsLog] = useState<Operation[]>([]);
    const operationsLogRef = useRef<Operation[]>([]);
    operationsLogRef.current = operationsLog;
    const [assetGroups, setAssetGroups] = useState<AssetGroup[]>([]);
    const [isAssetsLoading, setIsAssetsLoading] = useState(true);

    const [activeSymbol, setActiveSymbol] = useState<string | null>('1HZ10V');
    const activeSymbolRef = useRef<string | null>('1HZ10V');
    const [livePipSize, setLivePipSize] = useState<number>(2);
    const livePipSizeRef = useRef<number>(2);
    const [priceTicks, setPriceTicks] = useState<TickData[]>([]);
    const [liveDigitTicks, setLiveDigitTicks] = useState<LiveDigitTick[]>([]);
    const latestTickEpochRef = useRef<number>(0);
    const [chartData, setChartData] = useState<ChartData[]>([]);
    const [isChartLoading, setIsChartLoading] = useState(true);
    const [chartError, setChartError] = useState<string | null>(null);
    const [chartType, setChartType] = useState<ChartType>('Area');
    const [timePeriod, setTimePeriod] = useState<TimePeriod>('1m');
    const [dataVersion, setDataVersion] = useState(0);
    const [durationLimits, setDurationLimits] = useState<DurationLimits | null>(null);
    const [tradeAnnotations, setTradeAnnotations] = useState<TradeAnnotation[]>([]);
    const [connectionEvents, setConnectionEvents] = useState<ConnectionEvent[]>([]);
    const [livePayouts, setLivePayouts] = useState<LiveDigitPayoutMap>(DEFAULT_LIVE_DIGIT_PAYOUTS);
    const [symbolSupportsDigits, setSymbolSupportsDigits] = useState<boolean | null>(null);
    const livePayoutsRef = useRef<LiveDigitPayoutMap>(livePayouts);
    livePayoutsRef.current = livePayouts;
    const lastQuotedStakeRef = useRef<number>(MIN_DERIV_DIGIT_STAKE_USD);
    const currencyRef = useRef<string>(accountBalance.currency || 'USD');
    currencyRef.current = accountBalance.currency || 'USD';

    const [executionTelemetry, setExecutionTelemetry] = useState<DigitsExecutionTelemetry>({
        wsRttMs: null,
        avgWsRttMs: null,
        lastBuyAckMs: null,
        avgBuyAckMs: null,
        lastSettlementMs: null,
        avgSettlementMs: null,
        lastTickLagMs: null,
        avgTickLagMs: null,
        confirmedContracts: 0,
        pendingContracts: 0,
        lastVerifiedContractId: null,
        lastVerifiedExitQuote: null,
        lastVerifiedExitDigit: null,
        lastVerifiedAtIso: null,
    });

    const chartTypeRef = useRef(chartType);
    const timePeriodRef = useRef(timePeriod);
    const activeSubscriptionIdRef = useRef<string | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const [isConnected, setIsConnected] = useState(false);
    const isConnectedRef = useRef(isConnected);
    isConnectedRef.current = isConnected;
    const [isConnecting, setIsConnecting] = useState(false);
    const [connectionError, setConnectionError] = useState<string | null>(null);
    const connectionErrorRef = useRef(connectionError);
    connectionErrorRef.current = connectionError;
    const promisesRef = useRef<Map<string, PromiseCallbacks>>(new Map());
    const settlementWaitersRef = useRef<Map<number, PendingSettlementWaiter>>(new Map());
    const settledResultsCacheRef = useRef<Map<number, SettledDigitExecutionResult>>(new Map());
    const buyAckSamplesRef = useRef<number[]>([]);
    const settlementSamplesRef = useRef<number[]>([]);
    const wsRttSamplesRef = useRef<number[]>([]);
    const [triggerReconnect, setTriggerReconnect] = useState(0);
    const pingIntervalRef = useRef<NodeJS.Timeout | null>(null);
    const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const allowAutoReconnectRef = useRef(true);
    const reconnectInProgressRef = useRef(false);
    const [hasUnknownOrderState, setHasUnknownOrderState] = useState(false);
    const hasUnknownOrderStateRef = useRef(false);
    hasUnknownOrderStateRef.current = hasUnknownOrderState;
    const [unknownOrderMessage, setUnknownOrderMessage] = useState<string | null>(null);
    const pendingUnknownOrdersRef = useRef<PendingUnknownBuyOrder[]>([]);

    // Mantém activeSymbolRef e livePipSizeRef sempre sincronizados (corrige bug onde trocar de ativo parava os ticks)
    useEffect(() => {
        activeSymbolRef.current = activeSymbol;
    }, [activeSymbol]);

    useEffect(() => {
        chartTypeRef.current = chartType;
    }, [chartType]);

    useEffect(() => {
        timePeriodRef.current = timePeriod;
    }, [timePeriod]);

    const addEvent = useCallback((message: string, type: ConnectionEvent['type'] = 'info') => {
        setConnectionEvents(prev => [{ timestamp: new Date().toLocaleTimeString(), message, type }, ...prev].slice(0, 60));
    }, []);

    const setAndPersistOperationsLog = useCallback((updater: React.SetStateAction<Operation[]>) => {
        setOperationsLog(prevLog => {
            const newLogWithPotentialDuplicates = typeof updater === 'function' ? updater(prevLog) : updater;
            const uniqueOpsMap = new Map<number, Operation>();
            for (const op of newLogWithPotentialDuplicates) {
                if (op && op.id) uniqueOpsMap.set(op.id, op);
            }
            const newLog = Array.from(uniqueOpsMap.values()).slice(0, 2000);
            try {
                localStorage.setItem(DERIV_DIGITS_LOG_KEY, JSON.stringify(newLog.slice(0, 1000)));
            } catch {
                try {
                    localStorage.setItem(DERIV_DIGITS_LOG_KEY, JSON.stringify(newLog.slice(0, 400)));
                } catch (error) {
                    console.error("Failed to save Digits operations log to localStorage:", error);
                }
            }
            return newLog;
        });
    }, []);

    const clearActiveContracts = useCallback(() => {
        setAndPersistOperationsLog([]);
        setTradeAnnotations([]);
        settledResultsCacheRef.current.clear();
        pendingUnknownOrdersRef.current = [];
        setHasUnknownOrderState(false);
        setUnknownOrderMessage(null);
        buyAckSamplesRef.current = [];
        settlementSamplesRef.current = [];
        setExecutionTelemetry(prev => ({
            ...prev,
            lastBuyAckMs: null,
            avgBuyAckMs: null,
            lastSettlementMs: null,
            avgSettlementMs: null,
            confirmedContracts: 0,
            pendingContracts: settlementWaitersRef.current.size,
            lastVerifiedContractId: null,
            lastVerifiedExitQuote: null,
            lastVerifiedExitDigit: null,
            lastVerifiedAtIso: null,
        }));
        toast({ title: 'Histórico limpo', description: 'Os recibos da sessão local de dígitos foram limpos.' });
    }, [setAndPersistOperationsLog, toast]);

    const makeRequest = useCallback(<T,>(request: object, timeoutMs = 25000): Promise<T> => {
        return new Promise((resolve) => {
            const ws = wsRef.current;
            if (!ws || ws.readyState !== WebSocket.OPEN) {
                return resolve({ error: { message: "WebSocket não está conectado." } } as any);
            }
            const req_id = Date.now() + Math.floor(Math.random() * 1000000);
            const payload = { ...request, req_id };
            const timeoutId = setTimeout(() => {
                if (promisesRef.current.has(String(req_id))) {
                    const promise = promisesRef.current.get(String(req_id));
                    promise?.resolve({ error: { code: 'Timeout', message: 'O pedido à API da Deriv expirou.' } } as any);
                    promisesRef.current.delete(String(req_id));
                }
            }, timeoutMs);
            promisesRef.current.set(String(req_id), {
                resolve: (value: any) => { clearTimeout(timeoutId); resolve(value); },
                reject: (reason: any) => {
                    clearTimeout(timeoutId);
                    resolve({ error: { message: reason?.message || 'Erro interno na Promise.' } } as any);
                }
            });
            try {
                ws.send(JSON.stringify(payload));
            } catch (sendError) {
                console.error('[Deriv WS Digits] Send failed:', sendError);
                if (promisesRef.current.has(String(req_id))) {
                    const promise = promisesRef.current.get(String(req_id));
                    promise?.resolve({ error: { message: 'Falha ao enviar pedido via WebSocket.' } } as any);
                    promisesRef.current.delete(String(req_id));
                }
            }
        });
    }, []);

    const recordBuyAck = useCallback((ms: number) => {
        buyAckSamplesRef.current = [...buyAckSamplesRef.current.slice(-29), ms];
        const avg = Math.round(buyAckSamplesRef.current.reduce((a, b) => a + b, 0) / buyAckSamplesRef.current.length);
        setExecutionTelemetry(prev => ({
            ...prev,
            lastBuyAckMs: Math.round(ms),
            avgBuyAckMs: avg,
        }));
    }, []);

    const recordWsRtt = useCallback((rttMs: number) => {
        const clamped = Math.max(1, Math.min(10000, Math.round(rttMs)));
        wsRttSamplesRef.current = [...wsRttSamplesRef.current.slice(-19), clamped];
        const avg = Math.round(wsRttSamplesRef.current.reduce((a, b) => a + b, 0) / wsRttSamplesRef.current.length);
        setExecutionTelemetry(prev => ({
            ...prev,
            wsRttMs: clamped,
            avgWsRttMs: avg,
            lastTickLagMs: clamped,
            avgTickLagMs: avg,
        }));
    }, []);

    const measureWsPing = useCallback(async () => {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
        const sentAt = Date.now();
        const res: any = await makeRequest({ ping: 1 }, 6000);
        if (res && !res.error) {
            recordWsRtt(Date.now() - sentAt);
        }
    }, [makeRequest, recordWsRtt]);

    const settleContractFromDeriv = useCallback((
        contract: any,
        options?: {
            insertIfMissing?: boolean;
            fallbackMeta?: Partial<Operation & { last_digit_prediction?: number; accountType?: AccountType }>;
        }
    ) => {
        if (!contract || !contract.contract_id) return;
        const contractId = Number(contract.contract_id);
        const isSold = contract.is_sold === 1 || contract.status === 'won' || contract.status === 'lost';
        if (!isSold) return;

        const auditEndTick = Array.isArray(contract.audit_details?.contract_end)
            ? contract.audit_details.contract_end.find(
                (t: any) =>
                    (t?.tick_display_value !== undefined && t?.tick_display_value !== null) ||
                    (t?.tick !== undefined && t?.tick !== null)
            )
            : undefined;

        const exitDisplayCandidate =
            contract.exit_tick_display_value ??
            contract.exit_spot_display_value ??
            contract.sell_spot_display_value ??
            auditEndTick?.tick_display_value ??
            contract.exit_tick ??
            contract.exit_spot ??
            contract.sell_spot ??
            auditEndTick?.tick ??
            contract.current_spot_display_value ??
            contract.current_spot;

        const exitDisplayRaw =
            exitDisplayCandidate !== undefined && exitDisplayCandidate !== null && String(exitDisplayCandidate).trim() !== ''
                ? String(exitDisplayCandidate)
                : undefined;

        const entryDisplayCandidate =
            contract.entry_tick_display_value ??
            contract.entry_spot_display_value ??
            contract.entry_tick ??
            contract.entry_spot;

        const entryDisplayRaw =
            entryDisplayCandidate !== undefined && entryDisplayCandidate !== null && String(entryDisplayCandidate).trim() !== ''
                ? String(entryDisplayCandidate)
                : undefined;

        const parsedExit = exitDisplayRaw !== undefined
            ? extractOfficialLastDigit(exitDisplayRaw, livePipSizeRef.current)
            : { quoteStr: '', lastDigit: -1 };

        const exitPriceNum = exitDisplayRaw !== undefined ? parseFloat(exitDisplayRaw) : NaN;
        const buyPriceUsd = Number(contract.buy_price ?? options?.fallbackMeta?.stake ?? 0);
        const payoutUsd = Number(contract.payout ?? contract.sell_price ?? 0);
        const rawProfit = Number(contract.profit);
        const apiWon = contract.status === 'won' || (Number.isFinite(rawProfit) && rawProfit > 0);
        const apiStatus: 'won' | 'lost' = apiWon ? 'won' : 'lost';
        const profitUsd = Number.isFinite(rawProfit) ? rawProfit : (apiWon ? Math.max(0, payoutUsd - buyPriceUsd) : -buyPriceUsd);
        const exitEpoch = contract.exit_tick_time || contract.sell_time || Math.floor(Date.now() / 1000);
        const exitTimestamp = new Date(exitEpoch * 1000).toISOString();

        globalLatencyMonitor.recordFullCycle(contractId, exitEpoch);

        // Cache imediato do resultado liquidado (elimina 100% da race condition se a Deriv liquidar antes do waiter ser registrado)
        const waiter = settlementWaitersRef.current.get(contractId);
        let settlementMs: number | undefined;
        if (waiter) {
            settlementMs = Math.max(0, Date.now() - waiter.buySentAtMs);
        }

        const settledPayload: SettledDigitExecutionResult = {
            success: true,
            message: apiWon
                ? `Confirmado Deriv #${contractId}: GANHO +$${profitUsd.toFixed(2)} (dígito ${parsedExit.lastDigit})`
                : `Confirmado Deriv #${contractId}: PERDA -$${Math.abs(profitUsd).toFixed(2)} (dígito ${parsedExit.lastDigit})`,
            contractId,
            won: apiWon,
            profitUsd,
            payoutUsd,
            buyPriceUsd: buyPriceUsd > 0 ? buyPriceUsd : waiter?.stakeUsd,
            entryTickDisplay: entryDisplayRaw,
            exitTickDisplay: parsedExit.quoteStr || exitDisplayRaw,
            exitDigit: parsedExit.lastDigit >= 0 ? parsedExit.lastDigit : undefined,
            buyAckMs: waiter?.buyAckMs,
            settlementMs,
            verifiedByDeriv: true,
            executionState: 'settled',
            unknownState: false,
        };

        settledResultsCacheRef.current.set(contractId, settledPayload);
        if (settledResultsCacheRef.current.size > 100) {
            const firstKey = settledResultsCacheRef.current.keys().next().value;
            if (firstKey !== undefined) settledResultsCacheRef.current.delete(firstKey);
        }

        // Se houver waiter aguardando a liquidação deste contrato, resolve-o imediatamente
        if (waiter) {
            if (waiter.pollTimer) clearInterval(waiter.pollTimer);
            if (waiter.hardTimeout) clearTimeout(waiter.hardTimeout);
            settlementWaitersRef.current.delete(contractId);
            settlementSamplesRef.current = [...settlementSamplesRef.current.slice(-29), settlementMs!];
            const avgSett = Math.round(
                settlementSamplesRef.current.reduce((a, b) => a + b, 0) / settlementSamplesRef.current.length
            );

            setExecutionTelemetry(prev => ({
                ...prev,
                lastSettlementMs: Math.round(settlementMs!),
                avgSettlementMs: avgSett,
                confirmedContracts: prev.confirmedContracts + 1,
                pendingContracts: settlementWaitersRef.current.size,
                lastVerifiedContractId: contractId,
                lastVerifiedExitQuote: parsedExit.quoteStr || null,
                lastVerifiedExitDigit: parsedExit.lastDigit >= 0 ? parsedExit.lastDigit : null,
                lastVerifiedAtIso: exitTimestamp,
            }));

            waiter.resolve(settledPayload);
        } else {
            setExecutionTelemetry(prev => ({
                ...prev,
                lastVerifiedContractId: contractId,
                lastVerifiedExitQuote: parsedExit.quoteStr || prev.lastVerifiedExitQuote,
                lastVerifiedExitDigit: parsedExit.lastDigit >= 0 ? parsedExit.lastDigit : prev.lastVerifiedExitDigit,
                lastVerifiedAtIso: exitTimestamp,
            }));
        }

        // Atualiza histórico de operações preservando 100% o resultado oficial da Deriv
        setAndPersistOperationsLog(prevLog => {
            const existingOpIndex = prevLog.findIndex(op => op.id === contractId);
            if (existingOpIndex === -1) {
                const shouldInsert = Boolean(options?.insertIfMissing) || pendingUnknownOrdersRef.current.length > 0;
                if (!shouldInsert) return prevLog;

                const contractTypeStr = String(
                    contract.contract_type ||
                    options?.fallbackMeta?.contractType ||
                    inferDigitContractTypeFromShortcode(contract.shortcode) ||
                    ''
                );
                if (contractTypeStr && !contractTypeStr.startsWith('DIGIT')) return prevLog;

                const assetStr = String(
                    contract.underlying ||
                    contract.underlying_symbol ||
                    options?.fallbackMeta?.asset ||
                    inferSymbolFromShortcode(contract.shortcode) ||
                    activeSymbolRef.current ||
                    '1HZ10V'
                );
                const barrier = options?.fallbackMeta?.last_digit_prediction !== undefined
                    ? Number(options.fallbackMeta.last_digit_prediction)
                    : contract.barrier !== undefined && contract.barrier !== null && Number.isFinite(Number(contract.barrier))
                        ? Number(contract.barrier)
                        : undefined;
                const purchaseEpoch = Number(contract.date_start || contract.purchase_time || exitEpoch);
                const direction = (contractTypeStr.includes('MATCH') || contractTypeStr.includes('EVEN') || contractTypeStr.includes('OVER')) ? 'rise' : 'fall';
                const validationLog = Number.isFinite(exitPriceNum)
                    ? validateAndLogContract(
                        contractId,
                        contractTypeStr || 'DIGITUNDER',
                        barrier,
                        exitPriceNum,
                        exitEpoch,
                        apiStatus,
                        livePipSizeRef.current
                    )
                    : undefined;

                const insertedOp: Operation & { last_digit_prediction?: number; accountType?: AccountType } = {
                    id: contractId,
                    asset: assetStr,
                    direction,
                    stake: buyPriceUsd > 0 ? buyPriceUsd : MIN_DERIV_DIGIT_STAKE_USD,
                    status: apiStatus,
                    apiStatus,
                    result: profitUsd,
                    timestamp: new Date(purchaseEpoch * 1000).toISOString(),
                    exitTimestamp,
                    duration: options?.fallbackMeta?.duration ?? 1,
                    durationUnit: options?.fallbackMeta?.durationUnit ?? 't',
                    initiator: options?.fallbackMeta?.initiator ?? 'Piloto',
                    entryPrice: entryDisplayRaw ? parseFloat(entryDisplayRaw) : 0,
                    exitPrice: Number.isFinite(exitPriceNum) ? exitPriceNum : undefined,
                    isSellable: false,
                    expirationTime: exitEpoch * 1000,
                    contractType: (contractTypeStr || 'DIGITUNDER') as DigitContractType,
                    strategy: options?.fallbackMeta?.strategy ?? 'Reconciliado (Deriv)',
                    executionLatency: settlementMs,
                    last_digit_prediction: barrier,
                    accountType: options?.fallbackMeta?.accountType ?? accountTypeRef.current,
                    validationLog: {
                        ...validationLog,
                        entryTickDisplay: entryDisplayRaw,
                        exitTickDisplay: parsedExit.quoteStr || exitDisplayRaw,
                        exitDigit: parsedExit.lastDigit >= 0 ? parsedExit.lastDigit : undefined,
                        buyAckMs: waiter?.buyAckMs,
                        settlementMs,
                        verifiedByDeriv: true,
                        barrier,
                    },
                    resolvedBy: 'api',
                };
                return [insertedOp, ...prevLog];
            }
            const op = prevLog[existingOpIndex]!;
            if (op.status !== 'pending') return prevLog;

            const barrier = (op as any).last_digit_prediction !== undefined
                ? Number((op as any).last_digit_prediction)
                : waiter?.barrier;
            const contractTypeStr = String(op.contractType || contract.contract_type || 'DIGITUNDER');
            const validationLog =
                Number.isFinite(exitPriceNum)
                    ? validateAndLogContract(
                        contractId,
                        contractTypeStr,
                        barrier,
                        exitPriceNum,
                        exitEpoch,
                        apiStatus,
                        livePipSizeRef.current
                    )
                    : undefined;

            const updatedLog = [...prevLog];
            updatedLog[existingOpIndex] = {
                ...op,
                status: apiStatus,
                apiStatus,
                result: profitUsd,
                entryPrice: entryDisplayRaw ? parseFloat(entryDisplayRaw) : op.entryPrice,
                exitPrice: Number.isFinite(exitPriceNum) ? exitPriceNum : op.exitPrice,
                exitTimestamp,
                validationLog: {
                    ...validationLog,
                    entryTickDisplay: entryDisplayRaw,
                    exitTickDisplay: parsedExit.quoteStr || exitDisplayRaw,
                    exitDigit: parsedExit.lastDigit >= 0 ? parsedExit.lastDigit : undefined,
                    buyAckMs: waiter?.buyAckMs,
                    settlementMs,
                    verifiedByDeriv: true,
                    barrier,
                },
                executionLatency: settlementMs ?? waiter?.buyAckMs,
                resolvedBy: 'api',
            };
            return updatedLog;
        });

        if (wsRef.current?.readyState === WebSocket.OPEN) {
            try {
                wsRef.current.send(JSON.stringify({ balance: 1 }));
            } catch {
                // ignore
            }
        }
    }, [setAndPersistOperationsLog]);

    const getHistoricalData = useCallback(async (symbol: string, style: 'ticks' | 'candles', count: number, period?: TimePeriod): Promise<any[]> => {
        const request: any = { ticks_history: symbol, end: "latest", count, adjust_start_time: 1, style };
        if (style === 'candles' && period) request.granularity = getGranularityForTimePeriod(period);
        try {
            const response: any = await makeRequest(request);
            if (response.error) throw new Error(response.error.message);
            const pipSize = resolveDerivDecimalPlaces(response.pip_size, livePipSizeRef.current);
            if (typeof response.pip_size === 'number' && Number.isFinite(response.pip_size)) {
                livePipSizeRef.current = pipSize;
                setLivePipSize(pipSize);
            }
            if (response.history) {
                return response.history.times.map((time: number, index: number) => {
                    const price = Number(response.history.prices[index]);
                    const { quoteStr, lastDigit } = extractOfficialLastDigit(price, pipSize);
                    return {
                        epoch: time,
                        price,
                        quoteStr,
                        lastDigit,
                        pipSize,
                        receivedAtMs: time * 1000,
                        tickLagMs: 0,
                        source: 'DERIV_WS' as const,
                    };
                });
            }
            if (response.candles) {
                return response.candles.map((c: any) => ({
                    epoch: c.epoch,
                    open: parseFloat(c.open),
                    high: parseFloat(c.high),
                    low: parseFloat(c.low),
                    close: parseFloat(c.close),
                }));
            }
            return [];
        } catch (error) {
            console.error('[Deriv WS Digits] getHistoricalData error:', error);
            throw error;
        }
    }, [makeRequest]);

    const paginatedTicksCacheRef = useRef<
        Map<string, { fetchedAtMs: number; pipSize: number; ticks: Array<{ epoch: number; price: number; quoteStr: string; lastDigit: number }> }>
    >(new Map());

    const fetchPaginatedDigitTicksHistory = useCallback(async (params: {
        symbol: string;
        targetCount: number;
        forceRefresh?: boolean;
        signal?: AbortSignal;
        onProgress?: (progress: { fetched: number; target: number; page: number; totalPages: number }) => void;
    }): Promise<{
        ticks: Array<{ epoch: number; price: number; quoteStr: string; lastDigit: number }>;
        fromCache: boolean;
        pipSize: number;
    }> => {
        const sym = params.symbol || activeSymbolRef.current;
        const targetCount = Math.max(1000, Math.min(30000, Math.round(params.targetCount || 10000)));
        const startAccountType = accountTypeRef.current;
        const startAccountGeneration = accountGenerationRef.current;
        const signal = params.signal;

        const assertNotCancelled = () => {
            if (signal?.aborted) {
                throw new HistorianCancelledError('Download paginado de ticks cancelado.');
            }
            if (
                accountTypeRef.current !== startAccountType ||
                accountGenerationRef.current !== startAccountGeneration
            ) {
                throw new HistorianCancelledError(
                    'Download paginado de ticks cancelado por troca de conta.'
                );
            }
        };

        const sleepAbortable = (ms: number): Promise<void> =>
            new Promise((resolve, reject) => {
                try {
                    assertNotCancelled();
                } catch (err) {
                    reject(err);
                    return;
                }
                const onAbort = () => {
                    clearTimeout(timer);
                    reject(new HistorianCancelledError('Download paginado de ticks cancelado.'));
                };
                const timer = setTimeout(() => {
                    signal?.removeEventListener('abort', onAbort);
                    try {
                        assertNotCancelled();
                        resolve();
                    } catch (err) {
                        reject(err);
                    }
                }, ms);
                signal?.addEventListener('abort', onAbort, { once: true });
            });

        const waitForSocketReconnect = (maxWaitMs = 12000): Promise<void> =>
            new Promise((resolve, reject) => {
                try {
                    assertNotCancelled();
                } catch (err) {
                    reject(err);
                    return;
                }
                if (wsRef.current?.readyState === WebSocket.OPEN && isConnectedRef.current) {
                    resolve();
                    return;
                }
                const startedAt = Date.now();
                const cleanup = () => {
                    clearInterval(poll);
                    signal?.removeEventListener('abort', onAbort);
                };
                const onAbort = () => {
                    cleanup();
                    reject(new HistorianCancelledError('Download paginado de ticks cancelado.'));
                };
                const poll = setInterval(() => {
                    try {
                        assertNotCancelled();
                    } catch (err) {
                        cleanup();
                        reject(err);
                        return;
                    }
                    if (wsRef.current?.readyState === WebSocket.OPEN && isConnectedRef.current) {
                        cleanup();
                        resolve();
                        return;
                    }
                    if (Date.now() - startedAt >= maxWaitMs) {
                        cleanup();
                        reject(
                            new Error(
                                'WebSocket da Deriv não reconectou a tempo durante a paginação de ticks.'
                            )
                        );
                    }
                }, 100);
                signal?.addEventListener('abort', onAbort, { once: true });
            });

        assertNotCancelled();
        if (!sym) throw new Error('Selecione um ativo elegível para Dígitos antes de baixar ticks.');
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
            throw new Error('WebSocket da Deriv desconectado. Conecte antes de baixar o histórico de ticks.');
        }

        const cacheKey = `${sym}:${targetCount}`;
        const cached = paginatedTicksCacheRef.current.get(cacheKey);
        const CACHE_TTL_MS = 10 * 60 * 1000;
        if (!params.forceRefresh && cached && Date.now() - cached.fetchedAtMs < CACHE_TTL_MS && cached.ticks.length >= targetCount * 0.9) {
            assertNotCancelled();
            params.onProgress?.({ fetched: cached.ticks.length, target: targetCount, page: 1, totalPages: 1 });
            return { ticks: cached.ticks, fromCache: true, pipSize: cached.pipSize };
        }

        const PAGE_SIZE = 5000;
        const MAX_RECONNECT_RETRIES_PER_PAGE = 3;
        const totalPages = Math.ceil(targetCount / PAGE_SIZE);
        let endCursor: string | number = 'latest';
        let resolvedPip = livePipSizeRef.current;
        const collected: Array<{ epoch: number; price: number; quoteStr: string; lastDigit: number }> = [];
        const seenEpochPrice = new Set<string>();

        for (let page = 1; page <= totalPages; page += 1) {
            assertNotCancelled();
            const remaining = targetCount - collected.length;
            if (remaining <= 0) break;
            const count = Math.min(PAGE_SIZE, remaining);

            const req: Record<string, any> = {
                ticks_history: sym,
                end: endCursor,
                count,
                adjust_start_time: 1,
                style: 'ticks',
            };

            let response: any = null;
            for (let attempt = 0; attempt <= MAX_RECONNECT_RETRIES_PER_PAGE; attempt += 1) {
                assertNotCancelled();
                if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
                    await waitForSocketReconnect(12000);
                    assertNotCancelled();
                }

                response = await makeRequest(req, 15000);
                assertNotCancelled();

                if (!response?.error) break;

                const errText = `${String(response.error.code || '')} ${String(response.error.message || '')}`;
                const isTransportDrop =
                    /WebSocket|desconectado|fechado|Timeout|encerrada|closed|disconnect/i.test(errText);

                if (isTransportDrop && attempt < MAX_RECONNECT_RETRIES_PER_PAGE) {
                    addEvent(
                        `Reconexão detectada durante a paginação de ticks (página ${page}/${totalPages}) — aguardando túnel para retomar...`,
                        'warning'
                    );
                    await waitForSocketReconnect(12000);
                    assertNotCancelled();
                    continue;
                }

                throw new Error(response.error.message || 'Erro ao baixar ticks históricos da Deriv.');
            }

            assertNotCancelled();
            if (typeof response?.pip_size === 'number' && Number.isFinite(response.pip_size)) {
                resolvedPip = resolveDerivDecimalPlaces(response.pip_size, resolvedPip);
                livePipSizeRef.current = resolvedPip;
                setLivePipSize(resolvedPip);
            }

            const times: number[] = Array.isArray(response?.history?.times) ? response.history.times : [];
            const prices: any[] = Array.isArray(response?.history?.prices) ? response.history.prices : [];
            if (times.length === 0 || prices.length === 0) break;

            const pageTicks: Array<{ epoch: number; price: number; quoteStr: string; lastDigit: number }> = [];
            for (let i = 0; i < times.length; i += 1) {
                const epoch = Number(times[i]);
                const rawPrice = prices[i];
                const price = Number(rawPrice);
                if (!Number.isFinite(epoch) || !Number.isFinite(price)) continue;
                const { quoteStr, lastDigit } = extractOfficialLastDigit(
                    typeof rawPrice === 'string' ? rawPrice : price,
                    resolvedPip
                );
                const key = `${epoch}|${quoteStr}`;
                if (seenEpochPrice.has(key)) continue;
                seenEpochPrice.add(key);
                pageTicks.push({ epoch, price, quoteStr, lastDigit });
            }

            if (pageTicks.length === 0) break;
            // Cada página retorna ordem cronológica crescente; como paginamos para trás, prefixamos antes do já coletado
            collected.unshift(...pageTicks);
            params.onProgress?.({
                fetched: Math.min(targetCount, collected.length),
                target: targetCount,
                page,
                totalPages,
            });

            const oldestEpoch = Number(times[0]);
            if (!Number.isFinite(oldestEpoch) || times.length < Math.min(count, 200)) break;
            endCursor = oldestEpoch - 1;

            // Respeita limite de taxa da Deriv entre páginas (cancelável imediatamente)
            if (page < totalPages && collected.length < targetCount) {
                await sleepAbortable(320);
            }
        }

        assertNotCancelled();
        // Garante ordem cronológica estrita e recorta ao limite pedido
        collected.sort((a, b) => a.epoch - b.epoch);
        const finalTicks = collected.length > targetCount ? collected.slice(-targetCount) : collected;

        paginatedTicksCacheRef.current.set(cacheKey, {
            fetchedAtMs: Date.now(),
            pipSize: resolvedPip,
            ticks: finalTicks,
        });

        return { ticks: finalTicks, fromCache: false, pipSize: resolvedPip };
    }, [addEvent, makeRequest]);

    const refreshLivePayouts = useCallback(async (
        symbolOverride?: string,
        durationTicks: number = 1,
        baseStakeUsd?: number
    ): Promise<LiveDigitPayoutMap> => {
        const targetSym = symbolOverride || activeSymbolRef.current;
        if (typeof baseStakeUsd === 'number' && Number.isFinite(baseStakeUsd) && baseStakeUsd >= MIN_DERIV_DIGIT_STAKE_USD) {
            lastQuotedStakeRef.current = Math.round(baseStakeUsd * 100) / 100;
        }
        if (!targetSym || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
            return livePayoutsRef.current;
        }

        const quotedStake = Math.max(MIN_DERIV_DIGIT_STAKE_USD, lastQuotedStakeRef.current);
        const currency = currencyRef.current || 'USD';
        const fetchRatio = async (
            contractType: DigitContractType,
            amountUsd: number,
            barrier?: number
        ): Promise<number | null> => {
            const base: Record<string, any> = {
                proposal: 1,
                amount: amountUsd,
                basis: 'stake',
                contract_type: contractType,
                currency,
                duration: Math.max(1, Math.round(durationTicks)),
                duration_unit: 't',
            };
            if (barrier !== undefined) base.barrier = String(barrier);

            let res: any = await makeRequest({ ...base, underlying_symbol: targetSym }, 8000);
            if (res?.error && /underlying_symbol|InputValidationFailed/i.test(String(res.error.message || res.error.code || ''))) {
                res = await makeRequest({ ...base, symbol: targetSym }, 8000);
            }
            const prop = res?.proposal;
            if (!prop || !Number.isFinite(Number(prop.payout)) || !Number.isFinite(Number(prop.ask_price)) || Number(prop.ask_price) <= 0) {
                return null;
            }
            return Number(((Number(prop.payout) - Number(prop.ask_price)) / Number(prop.ask_price)).toFixed(4));
        };

        try {
            const needBenchmark = quotedStake < 5;
            const [r70, r80, r60, r50, rEven, rMatch, rDiff, b70, b80, b60, b50, bEven, bMatch, bDiff] = await Promise.all([
                fetchRatio('DIGITUNDER', quotedStake, 7),
                fetchRatio('DIGITUNDER', quotedStake, 8),
                fetchRatio('DIGITUNDER', quotedStake, 6),
                fetchRatio('DIGITUNDER', quotedStake, 5),
                fetchRatio('DIGITEVEN', quotedStake),
                fetchRatio('DIGITMATCH', quotedStake, 0),
                fetchRatio('DIGITDIFF', quotedStake, 0),
                needBenchmark ? fetchRatio('DIGITUNDER', 10, 7) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITUNDER', 10, 8) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITUNDER', 10, 6) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITUNDER', 10, 5) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITEVEN', 10) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITMATCH', 10, 0) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITDIFF', 10, 0) : Promise.resolve(null),
            ]);

            const supported = Boolean(r70 || r50 || r60 || r80 || rEven || rMatch || rDiff);
            setSymbolSupportsDigits(supported);
            const current = livePayoutsRef.current;
            const nextPayouts: LiveDigitPayoutMap = {
                payout70: r70 ?? current.payout70,
                payout80: r80 ?? current.payout80,
                payout60: r60 ?? current.payout60,
                payout50: r50 ?? current.payout50,
                payoutEvenOdd: rEven ?? r50 ?? current.payoutEvenOdd ?? current.payout50,
                payoutMatch: rMatch ?? current.payoutMatch ?? 7.9,
                payoutDiff: rDiff ?? current.payoutDiff ?? 0.09,
                quotedStakeUsd: quotedStake,
                benchmarkPayout70: (needBenchmark ? b70 : r70) ?? current.benchmarkPayout70 ?? r70 ?? current.payout70,
                benchmarkPayout80: (needBenchmark ? b80 : r80) ?? current.benchmarkPayout80 ?? r80 ?? current.payout80,
                benchmarkPayout60: (needBenchmark ? b60 : r60) ?? current.benchmarkPayout60 ?? r60 ?? current.payout60,
                benchmarkPayout50: (needBenchmark ? b50 : r50) ?? current.benchmarkPayout50 ?? r50 ?? current.payout50,
                benchmarkPayoutEvenOdd:
                    (needBenchmark ? bEven : rEven) ??
                    current.benchmarkPayoutEvenOdd ??
                    rEven ??
                    current.payoutEvenOdd ??
                    current.payout50,
                benchmarkPayoutMatch: (needBenchmark ? bMatch : rMatch) ?? current.benchmarkPayoutMatch ?? rMatch ?? current.payoutMatch ?? 7.9,
                benchmarkPayoutDiff: (needBenchmark ? bDiff : rDiff) ?? current.benchmarkPayoutDiff ?? rDiff ?? current.payoutDiff ?? 0.09,
                source: supported ? 'DERIV_LIVE_PROPOSAL' : current.source,
                updatedAtMs: Date.now(),
            };
            livePayoutsRef.current = nextPayouts;
            setLivePayouts(nextPayouts);
            return nextPayouts;
        } catch {
            return livePayoutsRef.current;
        }
    }, [makeRequest]);

    const reconcilePendingContracts = useCallback(async (options?: { forceFullCheck?: boolean }): Promise<number> => {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return 0;
        const activeAcc = accountTypeRef.current;
        const pendingOps = operationsLogRef.current.filter((op: any) => {
            if (op.status !== 'pending' || !op.id) return false;
            return !op.accountType || op.accountType === activeAcc;
        });
        const hasUnknown = hasUnknownOrderStateRef.current || pendingUnknownOrdersRef.current.length > 0;
        const shouldQueryBrokerTables = hasUnknown || pendingOps.length > 0 || Boolean(options?.forceFullCheck);

        if (!shouldQueryBrokerTables) return 0;

        let reconciled = 0;
        const unrecoverableGhostIds = new Set<number>();

        // 1) Consulta direta aos contratos pendentes já conhecidos
        for (const op of pendingOps.slice(0, 10)) {
            const res: any = await makeRequest({ proposal_open_contract: 1, contract_id: op.id }, 6000);
            if (res?.proposal_open_contract) {
                const poc = res.proposal_open_contract;
                if (poc.is_sold === 1 || poc.is_expired === 1 || poc.status === 'won' || poc.status === 'lost') {
                    settleContractFromDeriv(poc);
                    reconciled += 1;
                }
            } else if (res?.error) {
                const errCode = String(res.error.code || '');
                const errMsg = String(res.error.message || '');
                if (/InvalidContractID|ContractNotFound|NotFound|NoSuchContract|PermissionDenied/i.test(`${errCode} ${errMsg}`)) {
                    unrecoverableGhostIds.add(op.id);
                }
            }
        }

        // 2) Consulta portfolio (contratos abertos) e profit_table (liquidados) para recuperar compras em estado desconhecido
        const [portfolioRes, profitTableRes]: [any, any] = await Promise.all([
            makeRequest({ portfolio: 1 }, 8000),
            makeRequest({ profit_table: 1, description: 1, limit: 50 }, 8000),
        ]);

        const unknownOrders = [...pendingUnknownOrdersRef.current];
        const earliestUnknownEpoch = unknownOrders.length > 0
            ? Math.min(...unknownOrders.map(o => o.sentAtEpoch))
            : null;

        // 2a) Contratos ainda abertos no portfolio da Deriv
        const openPortfolioIds = new Set<number>();
        if (!portfolioRes?.error && Array.isArray(portfolioRes?.portfolio?.contracts)) {
            for (const c of portfolioRes.portfolio.contracts) {
                const cid = Number(c?.contract_id);
                if (Number.isFinite(cid)) openPortfolioIds.add(cid);
            }
            const openDigitContracts = portfolioRes.portfolio.contracts.filter((c: any) =>
                String(c?.contract_type || inferDigitContractTypeFromShortcode(c?.shortcode) || '').startsWith('DIGIT')
            );
            for (const c of openDigitContracts) {
                const cid = Number(c.contract_id);
                if (!Number.isFinite(cid)) continue;
                const alreadyKnown = operationsLogRef.current.some(op => op.id === cid);
                if (!alreadyKnown) {
                    const cType = (String(c.contract_type || inferDigitContractTypeFromShortcode(c.shortcode) || 'DIGITUNDER')) as DigitContractType;
                    const sym = String(c.symbol || c.underlying || inferSymbolFromShortcode(c.shortcode) || activeSymbolRef.current || '1HZ10V');
                    const matchedUnknown = unknownOrders.find(u => u.symbol === sym && u.contractType === cType) ?? unknownOrders[0];
                    const purchaseEpoch = Number(c.date_start || c.purchase_time || Math.floor(Date.now() / 1000));
                    const expiryEpoch = Number(c.expiry_time || purchaseEpoch + 2);
                    const direction = (cType.includes('MATCH') || cType.includes('EVEN') || cType.includes('OVER')) ? 'rise' : 'fall';
                    const pendingOp: Operation & { last_digit_prediction?: number; accountType?: AccountType } = {
                        id: cid,
                        asset: sym,
                        direction,
                        stake: Number(c.buy_price ?? matchedUnknown?.stakeUsd ?? MIN_DERIV_DIGIT_STAKE_USD),
                        status: 'pending',
                        timestamp: new Date(purchaseEpoch * 1000).toISOString(),
                        duration: matchedUnknown?.duration ?? 1,
                        durationUnit: matchedUnknown?.durationUnit ?? 't',
                        initiator: matchedUnknown?.initiator ?? 'Piloto',
                        entryPrice: 0,
                        isSellable: false,
                        expirationTime: expiryEpoch * 1000,
                        contractType: cType,
                        strategy: matchedUnknown?.strategy ?? 'Reconciliado (Portfolio)',
                        last_digit_prediction: matchedUnknown?.barrier,
                        accountType: activeAcc,
                    };
                    setAndPersistOperationsLog(prevLog => [pendingOp, ...prevLog]);
                }
                const pocRes: any = await makeRequest({ proposal_open_contract: 1, contract_id: cid }, 6000);
                if (pocRes?.proposal_open_contract) {
                    const poc = pocRes.proposal_open_contract;
                    if (poc.is_sold === 1 || poc.status === 'won' || poc.status === 'lost') {
                        settleContractFromDeriv(poc, { insertIfMissing: true });
                        reconciled += 1;
                    }
                }
            }
        }

        // 2b) Contratos já liquidados na profit_table da Deriv
        if (!profitTableRes?.error && Array.isArray(profitTableRes?.profit_table?.transactions)) {
            for (const tx of profitTableRes.profit_table.transactions) {
                const cid = Number(tx?.contract_id);
                if (!Number.isFinite(cid)) continue;

                const existing = operationsLogRef.current.find(op => op.id === cid);
                if (existing && existing.status !== 'pending') continue;

                const txType = inferDigitContractTypeFromShortcode(tx.shortcode);
                const txSym = inferSymbolFromShortcode(tx.shortcode);
                const purchaseTime = Number(tx.purchase_time || 0);
                const matchesUnknown =
                    earliestUnknownEpoch !== null &&
                    purchaseTime >= earliestUnknownEpoch - 15 &&
                    Boolean(txType || String(tx.shortcode || '').toUpperCase().includes('DIGIT'));

                if (!existing && !matchesUnknown) continue;

                const matchedUnknown = unknownOrders.find(
                    u => (!txSym || u.symbol === txSym) && (!txType || u.contractType === txType)
                ) ?? unknownOrders[0];

                const buyPrice = Number(tx.buy_price ?? existing?.stake ?? matchedUnknown?.stakeUsd ?? 0);
                const sellPrice = Number(tx.sell_price ?? 0);
                const profit = Number((sellPrice - buyPrice).toFixed(2));
                const won = sellPrice > buyPrice || profit > 0;

                settleContractFromDeriv(
                    {
                        contract_id: cid,
                        is_sold: 1,
                        status: won ? 'won' : 'lost',
                        buy_price: buyPrice,
                        payout: sellPrice,
                        sell_price: sellPrice,
                        profit,
                        purchase_time: purchaseTime || Math.floor(Date.now() / 1000),
                        sell_time: Number(tx.sell_time || purchaseTime || Math.floor(Date.now() / 1000)),
                        contract_type: existing?.contractType || txType || matchedUnknown?.contractType || 'DIGITUNDER',
                        underlying: existing?.asset || txSym || matchedUnknown?.symbol || activeSymbolRef.current,
                        shortcode: tx.shortcode,
                    },
                    {
                        insertIfMissing: true,
                        fallbackMeta: {
                            asset: existing?.asset || txSym || matchedUnknown?.symbol || activeSymbolRef.current || '1HZ10V',
                            contractType: (existing?.contractType || txType || matchedUnknown?.contractType || 'DIGITUNDER') as DigitContractType,
                            stake: buyPrice > 0 ? buyPrice : matchedUnknown?.stakeUsd,
                            duration: matchedUnknown?.duration ?? 1,
                            durationUnit: matchedUnknown?.durationUnit ?? 't',
                            initiator: matchedUnknown?.initiator ?? 'Piloto',
                            strategy: existing?.strategy || matchedUnknown?.strategy || 'Reconciliado (Profit Table)',
                            last_digit_prediction: (existing as any)?.last_digit_prediction ?? matchedUnknown?.barrier,
                            accountType: activeAcc,
                        },
                    }
                );
                reconciled += 1;
            }
        }

        // 2c) Remove pendências fantasma (ex.: contrato antigo/de outra conta rejeitado por InvalidContractID e ausente do portfolio)
        if (!portfolioRes?.error && unrecoverableGhostIds.size > 0) {
            const ghostToRemove = Array.from(unrecoverableGhostIds).filter((id) => !openPortfolioIds.has(id));
            if (ghostToRemove.length > 0) {
                const ghostSet = new Set(ghostToRemove);
                setAndPersistOperationsLog(prevLog =>
                    prevLog.filter(op => !(op.status === 'pending' && ghostSet.has(op.id)))
                );
                addEvent(
                    `${ghostToRemove.length} pendência(s) antiga(s) inválida(s) removida(s) após confirmação da Deriv.`,
                    'info'
                );
            }
        }

        // Só libera o bloqueio de "estado desconhecido" quando portfolio e profit_table responderam sem erro
        if (hasUnknown && !portfolioRes?.error && !profitTableRes?.error) {
            pendingUnknownOrdersRef.current = [];
            setHasUnknownOrderState(false);
            setUnknownOrderMessage(null);
            addEvent(
                reconciled > 0
                    ? `Reconciliação concluída: ${reconciled} contrato(s) confirmado(s) via portfolio/profit_table.`
                    : 'Reconciliação portfolio/profit_table concluída: nenhuma ordem órfã encontrada.',
                'info'
            );
        }

        return reconciled;
    }, [addEvent, makeRequest, setAndPersistOperationsLog, settleContractFromDeriv]);

    const startConnectionMonitor = useCallback(() => {
        if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
        void measureWsPing();
        pingIntervalRef.current = setInterval(() => {
            void measureWsPing();
        }, 15000);
    }, [measureWsPing]);

    const [serverSecrets, setServerSecrets] = useState<DerivServerSecretsStatus>({ hasApiKey: false, hasDemoToken: false, hasRealToken: false });

    // FASE 5: Sessão de operador com Bearer mantido estritamente em memória (nunca em localStorage)
    const [operatorBearerToken, setOperatorBearerToken] = useState<string | null>(null);
    const operatorBearerTokenRef = useRef<string | null>(null);
    operatorBearerTokenRef.current = operatorBearerToken;
    const [operatorSessionExpiresAtMs, setOperatorSessionExpiresAtMs] = useState<number | null>(null);
    const [operatorAuthStatus, setOperatorAuthStatus] = useState<OperatorAuthClientStatus>({
        loaded: false,
        envPasscodeConfigured: false,
        requiresBootstrapClaim: false,
    });
    const [serverGatewayStatus, setServerGatewayStatus] = useState<ServerGatewayClientStatus | null>(null);
    const serverGatewayStatusRef = useRef<ServerGatewayClientStatus | null>(null);
    serverGatewayStatusRef.current = serverGatewayStatus;

    const refreshServerGatewayStatus = useCallback(
        async (tokenOverride?: string | null, accountOverride?: AccountType): Promise<ServerGatewayClientStatus | null> => {
            const bearer = tokenOverride ?? operatorBearerTokenRef.current;
            if (!bearer) return null;
            const targetAcc = accountOverride ?? accountTypeRef.current;
            try {
                const res = await fetch(`/api/deriv/digits/status?accountType=${targetAcc}`, {
                    method: 'GET',
                    headers: { Authorization: `Bearer ${bearer}` },
                    cache: 'no-store',
                });
                if (res.status === 401) {
                    setOperatorBearerToken(null);
                    setOperatorSessionExpiresAtMs(null);
                    setServerGatewayStatus(null);
                    return null;
                }
                if (!res.ok) return null;
                const data = (await res.json()) as ServerGatewayClientStatus;
                setServerGatewayStatus(data);
                return data;
            } catch {
                return null;
            }
        },
        []
    );

    const loginOrClaimOperator = useCallback(
        async (
            passcode: string,
            mode: 'login' | 'claim' = 'login'
        ): Promise<{ ok: boolean; error?: string; claimed?: boolean }> => {
            try {
                const res = await fetch('/api/deriv/digits/auth/session', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ passcode, mode }),
                });
                const payload = await res.json().catch(() => ({}));
                if (!res.ok || !payload?.token) {
                    return { ok: false, error: payload?.error || 'Falha ao autenticar sessão de operador.' };
                }
                setOperatorBearerToken(payload.token);
                operatorBearerTokenRef.current = payload.token;
                setOperatorSessionExpiresAtMs(typeof payload.expiresAtMs === 'number' ? payload.expiresAtMs : null);
                setOperatorAuthStatus((prev) => ({ ...prev, loaded: true, requiresBootstrapClaim: false }));
                addEvent('Sessão de operador autenticada no Gateway do Servidor.', 'success');
                await refreshServerGatewayStatus(payload.token, accountTypeRef.current);
                return { ok: true, claimed: Boolean(payload.claimed) };
            } catch (err: any) {
                return { ok: false, error: err?.message || 'Erro de rede ao autenticar operador.' };
            }
        },
        [addEvent, refreshServerGatewayStatus]
    );

    const logoutOperator = useCallback(() => {
        setOperatorBearerToken(null);
        operatorBearerTokenRef.current = null;
        setOperatorSessionExpiresAtMs(null);
        setServerGatewayStatus(null);
        addEvent('Sessão de operador encerrada.', 'info');
    }, [addEvent]);

    const toggleServerKillSwitch = useCallback(
        async (active: boolean, reason?: string): Promise<{ ok: boolean; error?: string }> => {
            const bearer = operatorBearerTokenRef.current;
            if (!bearer) {
                return { ok: false, error: 'Autentique a sessão do operador para acionar o botão de parada do servidor.' };
            }
            try {
                const res = await fetch('/api/deriv/digits/kill-switch', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${bearer}`,
                    },
                    body: JSON.stringify({ active, reason }),
                });
                const payload = await res.json().catch(() => ({}));
                if (!res.ok) {
                    return { ok: false, error: payload?.error || 'Erro ao atualizar botão de parada.' };
                }
                addEvent(
                    active
                        ? 'BOTÃO DE PARADA DO SERVIDOR ATIVADO — todas as ordens bloqueadas.'
                        : 'Botão de parada do servidor desarmado.',
                    active ? 'warning' : 'success'
                );
                await refreshServerGatewayStatus(bearer, accountTypeRef.current);
                return { ok: true };
            } catch (err: any) {
                return { ok: false, error: err?.message || 'Erro de rede no kill switch.' };
            }
        },
        [addEvent, refreshServerGatewayStatus]
    );

    const updateServerRiskPolicy = useCallback(
        async (patch: {
            maxStakeUsd?: number;
            dailyLossLimitUsd?: number;
        }): Promise<{ ok: boolean; error?: string }> => {
            const bearer = operatorBearerTokenRef.current;
            if (!bearer) {
                return { ok: false, error: 'Autentique a sessão do operador para atualizar limites do servidor.' };
            }
            try {
                const res = await fetch('/api/deriv/digits/policy', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${bearer}`,
                    },
                    body: JSON.stringify(patch),
                });
                const payload = await res.json().catch(() => ({}));
                if (!res.ok) {
                    return { ok: false, error: payload?.error || 'Erro ao atualizar política de risco do servidor.' };
                }
                addEvent('Limites de stake máximo e perda diária atualizados no servidor.', 'info');
                await refreshServerGatewayStatus(bearer, accountTypeRef.current);
                return { ok: true };
            } catch (err: any) {
                return { ok: false, error: err?.message || 'Erro de rede ao salvar limites.' };
            }
        },
        [addEvent, refreshServerGatewayStatus]
    );

    useEffect(() => {
        try {
            // FASE 5: Nunca ler nem manter tokens Deriv no localStorage; remove proativamente chaves legadas
            localStorage.removeItem(DERIV_DEMO_TOKEN_KEY);
            localStorage.removeItem(DERIV_REAL_TOKEN_KEY);
            const storedAccountType = localStorage.getItem(DERIV_ACCOUNT_TYPE_KEY) as AccountType | null;
            const storedLog = localStorage.getItem(DERIV_DIGITS_LOG_KEY);
            if (storedAccountType === 'demo' || storedAccountType === 'real') {
                setAccountTypeState(storedAccountType);
            }
            if (storedLog) {
                const parsedLog = JSON.parse(storedLog);
                if (Array.isArray(parsedLog)) setOperationsLog(parsedLog.filter(op => op && op.id));
            }
        } catch (error) { console.error("Failed to access localStorage:", error); }

        // Consulta status de autenticação do gateway do servidor (sem bloquear ambiente de testes sem backend)
        if (typeof fetch === 'function') {
            fetch('/api/deriv/digits/auth/session', { method: 'GET', cache: 'no-store' })
                .then((res) => (res.ok ? res.json() : null))
                .then((data) => {
                    if (data && typeof data === 'object') {
                        setOperatorAuthStatus({
                            loaded: true,
                            envPasscodeConfigured: Boolean(data.envPasscodeConfigured),
                            requiresBootstrapClaim: Boolean(data.requiresBootstrapClaim),
                        });
                    }
                })
                .catch(() => {
                    // Ambiente sem servidor HTTP ativo (ex.: testes unitários jsdom)
                });
        }

        getCachedDerivServerSecrets().then(setServerSecrets).finally(() => setIsLoading(false));
    }, []);

    useEffect(() => {
        if (operatorBearerToken) {
            void refreshServerGatewayStatus(operatorBearerToken, accountType);
        }
    }, [operatorBearerToken, accountType, refreshServerGatewayStatus]);

    const activeToken = accountType === 'demo' ? demoToken : realToken;
    const canUseServerSecret = !activeToken && hasDerivServerSecret(serverSecrets, accountType);
    const serverKillSwitchActive = Boolean(serverGatewayStatus?.policy.killSwitchActive);
    const realAccountServerReady = Boolean(
        operatorBearerToken &&
            serverGatewayStatus?.realAccountReady &&
            !serverGatewayStatus.policy.killSwitchActive
    );

    useEffect(() => {
        if ((!activeToken && !canUseServerSecret) || isLoading) {
            if (wsRef.current) {
                wsRef.current.onclose = null;
                wsRef.current.close();
                wsRef.current = null;
            }
            return;
        }

        let isCancelled = false;
        allowAutoReconnectRef.current = true;

        const connect = async () => {
            setIsConnecting(true);
            setConnectionError(null);
            setIsAssetsLoading(true);
            addEvent(
                activeToken
                    ? `Conectando à Deriv (${accountType.toUpperCase()})...`
                    : `Conectando via Secrets do Servidor (${accountType.toUpperCase()})...`,
                'info'
            );

            const accountId = ACCOUNT_IDS[accountType];
            const otpResult = await resolveUnifiedDerivWsUrl({ activeToken, accountType, accountId });
            if (isCancelled) return;

            if (!otpResult.success || !otpResult.url) {
                const errMsg = otpResult.error || 'Falha ao obter túnel WebSocket da Deriv.';
                setConnectionError(errMsg);
                addEvent(errMsg, 'error');
                setIsConnecting(false);
                setIsConnected(false);
                setIsAssetsLoading(false);
                return;
            }

            setResolvedAccountId(otpResult.resolvedAccountId || null);

            if (wsRef.current) {
                wsRef.current.onclose = null;
                wsRef.current.close();
                wsRef.current = null;
            }
            const ws = new WebSocket(otpResult.url);
            wsRef.current = ws;

            ws.onmessage = (event) => {
                if (wsRef.current !== ws) return;
                try {
                    const response = JSON.parse(event.data);
                    const reqId = response.req_id;

                    // Atualiza estado de contrato se vier em resposta direta de poll `proposal_open_contract`
                    if (response.msg_type === 'proposal_open_contract' && response.proposal_open_contract) {
                        const poc = response.proposal_open_contract;
                        if (poc.is_sold === 1 || poc.status === 'won' || poc.status === 'lost') {
                            settleContractFromDeriv(poc);
                        }
                    }

                    if (reqId && promisesRef.current.has(String(reqId))) {
                        const promise = promisesRef.current.get(String(reqId));
                        if (promise) {
                            if (response.error) {
                                if (response.error.code === 'AlreadySubscribed') promise.resolve(response);
                                else promise.resolve({ error: { code: response.error.code, message: response.error.message } });
                            } else {
                                promise.resolve(response);
                            }
                            promisesRef.current.delete(String(reqId));
                        }
                        return;
                    }

                    if (response.error && response.error.message) {
                        if (response.error.code !== 'AlreadySubscribed') {
                            console.error(`[Deriv WS Digits] Error:`, response.error.message);
                        }
                        return;
                    }

                    switch (response.msg_type) {
                        case 'balance':
                            setAccountBalance({
                                balance: response.balance.balance,
                                currency: response.balance.currency,
                                loading: false,
                            });
                            break;
                        case 'proposal_open_contract': {
                            const contract = response.proposal_open_contract;
                            if (!contract) return;
                            if (contract.contract_type && !String(contract.contract_type).startsWith('DIGIT')) return;
                            settleContractFromDeriv(contract);
                            break;
                        }
                        case 'tick': {
                            const tick = response.tick;
                            if (tick?.symbol === activeSymbolRef.current) {
                                const receivedAtMs = Date.now();
                                latestTickEpochRef.current = Number(tick.epoch) || Math.floor(receivedAtMs / 1000);
                                const pipSize = resolveDerivDecimalPlaces(tick.pip_size, livePipSizeRef.current);
                                if (typeof tick.pip_size === 'number' && Number.isFinite(tick.pip_size) && tick.pip_size !== livePipSizeRef.current) {
                                    livePipSizeRef.current = pipSize;
                                    setLivePipSize(pipSize);
                                }
                                const price = Number(tick.quote);
                                const { quoteStr, lastDigit } = extractOfficialLastDigit(
                                    tick.quote_display ?? tick.quote,
                                    pipSize
                                );

                                const newTick: TickData = { epoch: tick.epoch, price };
                                const newDigitTick: LiveDigitTick = {
                                    epoch: tick.epoch,
                                    price,
                                    quoteStr,
                                    lastDigit,
                                    pipSize,
                                    receivedAtMs,
                                    tickLagMs: wsRttSamplesRef.current[wsRttSamplesRef.current.length - 1] ?? 0,
                                    source: 'DERIV_WS',
                                };

                                setPriceTicks(prev => {
                                    const data = [...prev, newTick];
                                    return data.length > MAX_TICKS ? data.slice(-MAX_TICKS) : data;
                                });
                                setLiveDigitTicks(prev => {
                                    const data = [...prev, newDigitTick];
                                    return data.length > MAX_TICKS ? data.slice(-MAX_TICKS) : data;
                                });
                            }
                            break;
                        }
                        case 'ohlc': {
                            if (response.ohlc?.symbol === activeSymbolRef.current) {
                                const candle = response.ohlc;
                                const newCandle: CandleData = {
                                    epoch: candle.open_time,
                                    open: parseFloat(candle.open),
                                    high: parseFloat(candle.high),
                                    low: parseFloat(candle.low),
                                    close: parseFloat(candle.close),
                                };
                                setChartData(prev => addDataPoint(prev, newCandle));
                                setPriceTicks(prev => {
                                    const data = [...prev, { epoch: newCandle.epoch, price: newCandle.close }];
                                    return data.length > MAX_TICKS ? data.slice(-MAX_TICKS) : data;
                                });
                                setDataVersion(v => v + 1);
                            }
                            break;
                        }
                    }
                } catch (parseError) {
                    console.error('[Deriv WS Digits] Parse error:', parseError);
                }
            };

            ws.onopen = async () => {
                if (wsRef.current !== ws || isCancelled) return;
                try {
                    reconnectInProgressRef.current = false;
                    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);

                    const authCheck = await authorizeDerivSocketIfNeeded(makeRequest, activeToken, otpResult.authMode);
                    if (wsRef.current !== ws || isCancelled) return;
                    if (!authCheck.ok) throw new Error(authCheck.error || 'Falha na autenticação.');

                    isConnectedRef.current = true;
                    setIsConnected(true);
                    setIsConnecting(false);
                    setConnectionError(null);
                    addEvent(
                        `Conectado à Deriv (${otpResult.resolvedAccountId || accountType.toUpperCase()} · ${authCheck.viaOtp ? 'OTP v3' : 'Classic WS'}).`,
                        'success'
                    );

                    ws.send(JSON.stringify({ proposal_open_contract: 1, subscribe: 1 }));
                    ws.send(JSON.stringify({ balance: 1, subscribe: 1 }));
                    startConnectionMonitor();
                    void reconcilePendingContracts();

                    try {
                        let assetsRes: any = await makeRequest({ active_symbols: 'brief' });
                        if (assetsRes?.error || !Array.isArray(assetsRes?.active_symbols)) {
                            assetsRes = await makeRequest({ active_symbols: 'full' });
                        }
                        if (wsRef.current !== ws || isCancelled) return;
                        if (assetsRes?.error) throw new Error(assetsRes.error.message);

                        const symbols = assetsRes.active_symbols || [];
                        const groupedAssets: { [key: string]: Asset[] } = {};

                        symbols.forEach((raw: any) => {
                            const normalized = normalizeDerivActiveSymbol(raw);
                            if (!normalized) return;
                            // Filtra apenas ativos elegíveis a contratos de Dígitos na Deriv (Sintéticos Contínuos e Diários)
                            if (!isDerivDigitsEligibleSymbol(normalized)) return;
                            const groupName =
                                normalized.submarket === 'random_daily'
                                    ? 'Índices Diários (Bull/Bear)'
                                    : marketNameMapping[normalized.market] || 'Índices Sintéticos (Dígitos)';
                            if (!groupedAssets[groupName]) groupedAssets[groupName] = [];
                            groupedAssets[groupName].push({
                                ...normalized,
                                minDuration: '1t',
                            });
                        });

                        setAssetGroups(
                            Object.keys(groupedAssets)
                                .map(label => ({
                                    label,
                                    options: groupedAssets[label].sort((a, b) => a.label.localeCompare(b.label)),
                                }))
                                .sort((a, b) => a.label.localeCompare(b.label))
                        );
                    } catch (assetErr: any) {
                        console.error('[Deriv WS Digits] Falha parcial ao listar ativos:', assetErr);
                    } finally {
                        setIsAssetsLoading(false);
                    }
                } catch (error: any) {
                    console.error('[Deriv WS Digits] Erro na abertura/autorização WebSocket:', error);
                    reconnectInProgressRef.current = false;
                    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
                    const msg = error instanceof Error ? error.message : 'Erro na abertura do túnel.';
                    setConnectionError(`Falha na autorização: ${msg}`);
                    addEvent(msg, 'error');
                    setIsConnected(false);
                    setIsConnecting(false);
                    setIsAssetsLoading(false);
                    setAccountBalance({ balance: null, currency: null, loading: false });
                    allowAutoReconnectRef.current = false;
                    if (ws.readyState === WebSocket.OPEN) ws.close();
                }
            };

            ws.onclose = (event) => {
                if (wsRef.current !== ws || reconnectInProgressRef.current) return;
                if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
                promisesRef.current.forEach(p => p.reject(new Error("WebSocket fechado.")));
                promisesRef.current.clear();

                // Libera imediatamente qualquer contrato aguardando liquidação para não travar 18s em socket morto
                if (settlementWaitersRef.current.size > 0) {
                    settlementWaitersRef.current.forEach((waiter, contractId) => {
                        if (waiter.pollTimer) clearInterval(waiter.pollTimer);
                        if (waiter.hardTimeout) clearTimeout(waiter.hardTimeout);
                        waiter.resolve({
                            success: false,
                            contractId,
                            message: `Conexão perdida durante o contrato #${contractId} — reconciliação automática ao reconectar.`,
                            buyAckMs: waiter.buyAckMs,
                            verifiedByDeriv: false,
                            executionState: 'unknown',
                            unknownState: true,
                        });
                    });
                    settlementWaitersRef.current.clear();
                    setExecutionTelemetry(prev => ({ ...prev, pendingContracts: 0 }));
                }

                if (!event.wasClean && allowAutoReconnectRef.current) {
                    reconnectInProgressRef.current = true;
                    addEvent('Conexão perdida. Reconectando...', 'warning');
                    if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
                    reconnectTimeoutRef.current = setTimeout(() => {
                        reconnectInProgressRef.current = false;
                        setTriggerReconnect(c => c + 1);
                    }, 3000);
                }
                isConnectedRef.current = false;
                setIsConnected(false);
                setIsConnecting(false);
                setAccountBalance({ balance: null, currency: null, loading: false });
                wsRef.current = null;
            };
            ws.onerror = (error) => { console.error('[Deriv WS Digits] WebSocket error:', error); };
        };

        connect();

        return () => {
            isCancelled = true;
            allowAutoReconnectRef.current = false;
            isConnectedRef.current = false;
            if (promisesRef.current.size > 0) {
                promisesRef.current.forEach((p) =>
                    p.reject(new Error('Conexão encerrada por troca de conta ou reconexão.'))
                );
                promisesRef.current.clear();
            }
            if (wsRef.current) {
                wsRef.current.onclose = null;
                wsRef.current.close();
                wsRef.current = null;
            }
            if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
            if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
            reconnectInProgressRef.current = false;
        };
    }, [activeToken, canUseServerSecret, isLoading, triggerReconnect, accountType, addEvent, makeRequest, startConnectionMonitor, settleContractFromDeriv, reconcilePendingContracts]);

    const sendBuyOrder = useCallback(async (params: {
        contractType: DigitContractType;
        stake: number;
        symbol: string;
        duration: number;
        durationUnit: DurationUnit;
        initiator: OperationInitiator;
        barrier?: number;
        strategy?: string;
    }): Promise<{
        ok: boolean;
        message: string;
        contractId?: number;
        buyAckMs?: number;
        buySentAtMs: number;
        sanitizedStake: number;
        executionState?: 'settled' | 'rejected' | 'unknown';
        unknownState?: boolean;
    }> => {
        const buySentAtMs = Date.now();
        const sanitizedStake = Math.max(MIN_DERIV_DIGIT_STAKE_USD, parseFloat(params.stake.toFixed(2)));
        const sanitizedDuration = Math.max(1, Math.round(params.duration));

        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
            return {
                ok: false,
                message: "A conexão WebSocket com a Deriv não está ativa.",
                buySentAtMs,
                sanitizedStake,
                executionState: 'rejected',
                unknownState: false,
            };
        }

        if (['DIGITMATCH', 'DIGITDIFF', 'DIGITOVER', 'DIGITUNDER'].includes(params.contractType)) {
            if (params.barrier === undefined || params.barrier === null) {
                return {
                    ok: false,
                    message: `O dígito (barreira) é obrigatório para o contrato ${params.contractType}.`,
                    buySentAtMs,
                    sanitizedStake,
                    executionState: 'rejected',
                    unknownState: false,
                };
            }
        }

        const currency = currencyRef.current || 'USD';
        const commonParams: Record<string, any> = {
            amount: sanitizedStake,
            basis: 'stake',
            contract_type: params.contractType,
            currency,
            duration: sanitizedDuration,
            duration_unit: params.durationUnit,
        };
        if (['DIGITMATCH', 'DIGITDIFF', 'DIGITOVER', 'DIGITUNDER'].includes(params.contractType)) {
            commonParams.barrier = String(params.barrier);
        }

        const markUnknownBuyState = (rawErrorMessage?: string) => {
            const detail =
                `Estado desconhecido após envio do buy (${rawErrorMessage || 'timeout ou queda de conexão'}). ` +
                `Nenhuma segunda compra foi enviada — conferindo portfolio e profit_table antes de operar novamente.`;
            pendingUnknownOrdersRef.current = [
                ...pendingUnknownOrdersRef.current,
                {
                    symbol: params.symbol,
                    contractType: params.contractType,
                    stakeUsd: sanitizedStake,
                    sentAtEpoch: Math.floor(buySentAtMs / 1000),
                    duration: sanitizedDuration,
                    durationUnit: params.durationUnit,
                    initiator: params.initiator,
                    barrier: params.barrier,
                    strategy: params.strategy,
                },
            ];
            setHasUnknownOrderState(true);
            setUnknownOrderMessage(detail);
            addEvent(detail, 'warning');
            if (wsRef.current?.readyState === WebSocket.OPEN) {
                void reconcilePendingContracts({ forceFullCheck: true });
            }
            return {
                ok: false,
                message: detail,
                buySentAtMs,
                sanitizedStake,
                executionState: 'unknown' as const,
                unknownState: true,
            };
        };

        // 1) Tenta execução direta em 1 RTT (menor lag possível) com `underlying_symbol` (OTP v3)
        let buyResponse: any = await makeRequest({
            buy: 1,
            price: sanitizedStake,
            parameters: { ...commonParams, underlying_symbol: params.symbol },
        }, 15000);

        if (buyResponse?.error && isUncertainBuyTransportError(buyResponse.error)) {
            return markUnknownBuyState(buyResponse.error.message);
        }

        // 2) Fallback para `symbol` SOMENTE em rejeição explícita de validação sobre `underlying_symbol`
        if (
            buyResponse?.error &&
            isExplicitBuyValidationRejection(buyResponse.error) &&
            /underlying_symbol|InputValidationFailed/i.test(String(buyResponse.error.message || buyResponse.error.code || ''))
        ) {
            buyResponse = await makeRequest({
                buy: 1,
                price: sanitizedStake,
                parameters: { ...commonParams, symbol: params.symbol },
            }, 15000);

            if (buyResponse?.error && isUncertainBuyTransportError(buyResponse.error)) {
                return markUnknownBuyState(buyResponse.error.message);
            }
        }

        // 3) Fallback proposal -> buy SOMENTE quando a Deriv rejeitar explicitamente por validação
        //    (InputValidationFailed | ContractBuyValidationError). Nunca reenvia em timeout/queda.
        if (buyResponse?.error && isExplicitBuyValidationRejection(buyResponse.error)) {
            let propRes: any = await makeRequest({ proposal: 1, ...commonParams, underlying_symbol: params.symbol }, 12000);
            if (
                propRes?.error &&
                isExplicitBuyValidationRejection(propRes.error) &&
                /underlying_symbol|InputValidationFailed/i.test(String(propRes.error.message || propRes.error.code || ''))
            ) {
                propRes = await makeRequest({ proposal: 1, ...commonParams, symbol: params.symbol }, 12000);
            }
            if (!propRes?.error && propRes?.proposal?.id) {
                buyResponse = await makeRequest({ buy: propRes.proposal.id, price: propRes.proposal.ask_price }, 12000);
                if (buyResponse?.error && isUncertainBuyTransportError(buyResponse.error)) {
                    return markUnknownBuyState(buyResponse.error.message);
                }
            }
        }

        if (buyResponse?.error) {
            return {
                ok: false,
                message: buyResponse.error.message || 'Erro ao executar compra na Deriv.',
                buySentAtMs,
                sanitizedStake,
                executionState: 'rejected',
                unknownState: false,
            };
        }

        const buyResult = buyResponse?.buy;
        const contractId = Number(buyResult?.contract_id);
        if (!contractId || !Number.isFinite(contractId)) {
            return markUnknownBuyState('Deriv não retornou contract_id na resposta da compra.');
        }

        const buyAckMs = Math.max(1, Date.now() - buySentAtMs);
        recordBuyAck(buyAckMs);

        const currentTickEpoch = latestTickEpochRef.current || Math.floor(Date.now() / 1000);
        if (params.initiator === 'Piloto') {
            globalLatencyMonitor.startTrade(contractId, currentTickEpoch);
        }

        // Nota: NÃO abrimos nova `subscribe: 1` por contrato para evitar vazamento de assinaturas na Deriv;
        // a assinatura global `proposal_open_contract: 1, subscribe: 1` aberta no onopen já entrega push imediato,
        // e o fallback em `executeAndAwaitDigitTrade` faz poll leve (sem subscribe) caso atrase.

        const purchaseTimeMs = (buyResult.purchase_time || Math.floor(Date.now() / 1000)) * 1000;
        const expirationTimeMs = (buyResult.expiry_time || Math.floor(Date.now() / 1000) + sanitizedDuration * 2) * 1000;
        const direction = (params.contractType.includes('MATCH') || params.contractType.includes('EVEN') || params.contractType.includes('OVER')) ? 'rise' : 'fall';

        const cachedEarly = settledResultsCacheRef.current.get(contractId);
        const earlyExitPrice =
            cachedEarly?.exitTickDisplay && Number.isFinite(parseFloat(cachedEarly.exitTickDisplay))
                ? parseFloat(cachedEarly.exitTickDisplay)
                : undefined;

        const newOperation: Operation & { last_digit_prediction?: number; accountType?: AccountType } = {
            id: contractId,
            asset: params.symbol,
            direction,
            stake: Number(buyResult.buy_price ?? sanitizedStake),
            status: cachedEarly ? (cachedEarly.won ? 'won' : 'lost') : 'pending',
            apiStatus: cachedEarly ? (cachedEarly.won ? 'won' : 'lost') : undefined,
            result: cachedEarly ? cachedEarly.profitUsd : undefined,
            timestamp: new Date(purchaseTimeMs).toISOString(),
            duration: sanitizedDuration,
            durationUnit: params.durationUnit,
            initiator: params.initiator,
            entryPrice: buyResult.entry_tick_display_value
                ? parseFloat(buyResult.entry_tick_display_value)
                : cachedEarly?.entryTickDisplay
                ? parseFloat(cachedEarly.entryTickDisplay)
                : 0,
            exitPrice: earlyExitPrice,
            isSellable: false,
            expirationTime: expirationTimeMs,
            contractType: params.contractType,
            strategy: params.strategy,
            executionLatency: cachedEarly?.settlementMs ?? buyAckMs,
            last_digit_prediction: params.barrier,
            accountType: accountTypeRef.current,
            validationLog: cachedEarly
                ? {
                    entryTickDisplay: cachedEarly.entryTickDisplay,
                    exitTickDisplay: cachedEarly.exitTickDisplay,
                    exitDigit: cachedEarly.exitDigit,
                    buyAckMs,
                    settlementMs: cachedEarly.settlementMs,
                    verifiedByDeriv: true,
                    barrier: params.barrier,
                }
                : undefined,
            resolvedBy: cachedEarly ? 'api' : undefined,
        };

        setAndPersistOperationsLog(prevLog => [newOperation, ...prevLog]);

        return {
            ok: true,
            message: `Contrato #${contractId} aceito pela Deriv em ${buyAckMs}ms.`,
            contractId,
            buyAckMs,
            buySentAtMs,
            sanitizedStake: Number(buyResult.buy_price ?? sanitizedStake),
            executionState: 'settled',
            unknownState: false,
        };
    }, [addEvent, makeRequest, reconcilePendingContracts, recordBuyAck, setAndPersistOperationsLog]);

    const executeTrade = useCallback(async (
        contractType: DigitContractType,
        stake: number,
        symbol: string,
        duration: number,
        durationUnit: DurationUnit,
        initiator: OperationInitiator,
        last_digit?: number,
        strategy?: string
    ): Promise<TradeResult> => {
        const res = await sendBuyOrder({
            contractType,
            stake,
            symbol,
            duration,
            durationUnit,
            initiator,
            barrier: last_digit,
            strategy,
        });
        return {
            success: res.ok,
            message: res.message,
            contractId: res.contractId,
        };
    }, [sendBuyOrder]);

    /**
     * Executa o contrato de dígitos e AGUARDA a liquidação oficial confirmada pela Deriv.com,
     * usando o push da assinatura global + cache instantâneo (zero race condition) + polling sem subscribe (zero vazamento).
     */
    const executeAndAwaitDigitTrade = useCallback(async (params: {
        contractType: DigitContractType;
        stake: number;
        symbol: string;
        duration: number;
        initiator: OperationInitiator;
        barrier?: number;
        strategy?: string;
        cycleStep?: number;
    }): Promise<SettledDigitExecutionResult> => {
        const idempotencyKey = `digits-${accountTypeRef.current}-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 10)}`;

        // FASE 5: Kill switch do servidor bloqueia imediatamente no cliente antes de qualquer envio
        if (serverGatewayStatusRef.current?.policy.killSwitchActive) {
            return {
                success: false,
                message:
                    serverGatewayStatusRef.current.policy.killSwitchReason ||
                    'Botão de parada de emergência do servidor ativo. Novas ordens bloqueadas.',
                verifiedByDeriv: false,
                executionState: 'rejected',
                unknownState: false,
                idempotencyKey,
            };
        }

        // FASE 5: Conta Real exige sessão autenticada no Gateway do Servidor (token protegido exclusivamente no servidor)
        if (accountTypeRef.current === 'real' && !operatorBearerTokenRef.current) {
            return {
                success: false,
                message:
                    'Conta Real bloqueada: autentique a sessão do operador no Gateway do Servidor (FASE 5) antes de enviar ordens reais.',
                verifiedByDeriv: false,
                executionState: 'rejected',
                unknownState: false,
                idempotencyKey,
            };
        }

        // FASE 5: Quando a sessão de operador está ativa, envia intenção autenticada com chave de idempotência ao servidor
        if (operatorBearerTokenRef.current) {
            const startedAtMs = Date.now();
            try {
                const res = await fetch('/api/deriv/digits/intents', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${operatorBearerTokenRef.current}`,
                    },
                    body: JSON.stringify({
                        idempotencyKey,
                        accountType: accountTypeRef.current,
                        symbol: params.symbol,
                        contractType: params.contractType,
                        barrier: params.barrier,
                        stakeUsd: Math.max(MIN_DERIV_DIGIT_STAKE_USD, parseFloat(params.stake.toFixed(2))),
                        durationTicks: Math.max(1, Math.round(params.duration)),
                        initiator: params.initiator,
                        strategy: params.strategy,
                        cycleStep: params.cycleStep ?? 0,
                    }),
                });
                const payload = await res.json().catch(() => ({}));
                const elapsedMs = Math.max(1, Date.now() - startedAtMs);

                if (res.status === 401) {
                    setOperatorBearerToken(null);
                    setOperatorSessionExpiresAtMs(null);
                    return {
                        success: false,
                        message: payload?.error || 'Sessão de operador expirada. Autentique novamente.',
                        verifiedByDeriv: false,
                        executionState: 'rejected',
                        unknownState: false,
                        idempotencyKey,
                        viaServerGateway: true,
                    };
                }

                const rec = payload?.record;
                if (typeof payload?.balanceAfter === 'number') {
                    setAccountBalance((prev) => ({
                        ...prev,
                        balance: payload.balanceAfter,
                        loading: false,
                    }));
                }

                void refreshServerGatewayStatus(operatorBearerTokenRef.current, accountTypeRef.current);

                if (!payload?.ok || !rec || rec.status === 'rejected') {
                    return {
                        success: false,
                        message: payload?.error || rec?.rejectionReason || 'Ordem bloqueada pela política do servidor.',
                        verifiedByDeriv: false,
                        executionState: 'rejected',
                        unknownState: false,
                        idempotencyKey,
                        viaServerGateway: true,
                    };
                }

                if (rec.status === 'unknown' || rec.status === 'pending') {
                    return {
                        success: false,
                        contractId: rec.contractId ?? undefined,
                        message: payload?.error || 'Estado de liquidação pendente no servidor. Confira o ledger antes de prosseguir.',
                        verifiedByDeriv: false,
                        executionState: 'unknown',
                        unknownState: true,
                        idempotencyKey,
                        viaServerGateway: true,
                    };
                }

                const won = rec.status === 'won';
                const profitUsd = Number(rec.profitUsd ?? 0);
                const buyPriceUsd = Number(rec.stakeUsd ?? params.stake);
                const payoutUsd = won ? Number((buyPriceUsd + profitUsd).toFixed(2)) : 0;

                if (rec.contractId) {
                    const direction =
                        params.contractType.includes('MATCH') ||
                        params.contractType.includes('EVEN') ||
                        params.contractType.includes('OVER')
                            ? 'rise'
                            : 'fall';
                    const serverOp: Operation & { last_digit_prediction?: number; accountType?: AccountType } = {
                        id: Number(rec.contractId),
                        asset: params.symbol,
                        direction,
                        stake: buyPriceUsd,
                        status: won ? 'won' : 'lost',
                        apiStatus: won ? 'won' : 'lost',
                        result: profitUsd,
                        timestamp: new Date(rec.createdAtMs || Date.now()).toISOString(),
                        duration: Math.max(1, Math.round(params.duration)),
                        durationUnit: 't',
                        initiator: params.initiator,
                        entryPrice: 0,
                        isSellable: false,
                        expirationTime: Date.now(),
                        contractType: params.contractType,
                        strategy: params.strategy,
                        executionLatency: elapsedMs,
                        last_digit_prediction: params.barrier,
                        accountType: accountTypeRef.current,
                        resolvedBy: 'api',
                    };
                    setAndPersistOperationsLog((prevLog) => [serverOp, ...prevLog]);
                }

                return {
                    success: true,
                    message: won
                        ? `Contrato #${rec.contractId ?? 'SRV'} ganho via Gateway do Servidor (+$${profitUsd.toFixed(2)}).`
                        : `Contrato #${rec.contractId ?? 'SRV'} perdido via Gateway do Servidor ($${profitUsd.toFixed(2)}).`,
                    contractId: rec.contractId ?? undefined,
                    won,
                    profitUsd,
                    payoutUsd,
                    buyPriceUsd,
                    exitDigit: typeof rec.exitDigit === 'number' ? rec.exitDigit : undefined,
                    settlementMs: elapsedMs,
                    verifiedByDeriv: true,
                    executionState: 'settled',
                    unknownState: false,
                    idempotencyKey,
                    viaServerGateway: true,
                };
            } catch (err: any) {
                return {
                    success: false,
                    message: err?.message || 'Erro de comunicação com o Gateway de Segurança do Servidor.',
                    verifiedByDeriv: false,
                    executionState: 'unknown',
                    unknownState: true,
                    idempotencyKey,
                    viaServerGateway: true,
                };
            }
        }

        const buyRes = await sendBuyOrder({
            contractType: params.contractType,
            stake: params.stake,
            symbol: params.symbol,
            duration: params.duration,
            durationUnit: 't',
            initiator: params.initiator,
            barrier: params.barrier,
            strategy: params.strategy,
        });

        if (!buyRes.ok || !buyRes.contractId) {
            return {
                success: false,
                message: buyRes.message,
                verifiedByDeriv: false,
                executionState: buyRes.executionState ?? 'rejected',
                unknownState: Boolean(buyRes.unknownState),
                idempotencyKey,
            };
        }

        const contractId = buyRes.contractId;

        // Se a Deriv já enviou o push de liquidação entre a resposta do buy e esta linha, resolve em 0ms!
        const cachedSettlement = settledResultsCacheRef.current.get(contractId);
        if (cachedSettlement) {
            const settlementMs = Math.max(buyRes.buyAckMs ?? 1, Date.now() - buyRes.buySentAtMs);
            settlementSamplesRef.current = [...settlementSamplesRef.current.slice(-29), settlementMs];
            const avgSett = Math.round(
                settlementSamplesRef.current.reduce((a, b) => a + b, 0) / settlementSamplesRef.current.length
            );
            setExecutionTelemetry(prev => ({
                ...prev,
                lastSettlementMs: Math.round(settlementMs),
                avgSettlementMs: avgSett,
                confirmedContracts: prev.confirmedContracts + 1,
                pendingContracts: settlementWaitersRef.current.size,
            }));
            return {
                ...cachedSettlement,
                buyAckMs: buyRes.buyAckMs,
                settlementMs,
            };
        }

        const durationTicks = Math.max(1, Math.round(params.duration));

        return new Promise<SettledDigitExecutionResult>((resolve) => {
            const waiter: PendingSettlementWaiter = {
                resolve,
                buySentAtMs: buyRes.buySentAtMs,
                buyAckMs: buyRes.buyAckMs ?? 0,
                stakeUsd: buyRes.sanitizedStake,
                contractType: params.contractType,
                barrier: params.barrier,
            };

            // Polling ativo leve (sem `subscribe: 1`) apenas se o push global atrasar
            const pollStartDelayMs = durationTicks * 1100 + 700;
            const startPollingTimer = setTimeout(() => {
                if (!settlementWaitersRef.current.has(contractId)) return;
                const pollNow = async () => {
                    if (!settlementWaitersRef.current.has(contractId)) return;
                    const res: any = await makeRequest({ proposal_open_contract: 1, contract_id: contractId }, 5000);
                    if (res?.proposal_open_contract) {
                        settleContractFromDeriv(res.proposal_open_contract);
                    }
                };
                void pollNow();
                waiter.pollTimer = setInterval(() => {
                    void pollNow();
                }, 900);
            }, pollStartDelayMs);

            // Timeout máximo absoluto: nunca trava a fila para sempre, mas informa explicitamente que não houve confirmação
            waiter.hardTimeout = setTimeout(() => {
                clearTimeout(startPollingTimer);
                if (waiter.pollTimer) clearInterval(waiter.pollTimer);
                if (settlementWaitersRef.current.has(contractId)) {
                    settlementWaitersRef.current.delete(contractId);
                    setExecutionTelemetry(prev => ({
                        ...prev,
                        pendingContracts: settlementWaitersRef.current.size,
                    }));
                    resolve({
                        success: false,
                        contractId,
                        message: `Timeout aguardando confirmação final da Deriv para #${contractId}. Verifique o histórico antes de continuar.`,
                        buyAckMs: buyRes.buyAckMs,
                        verifiedByDeriv: false,
                        executionState: 'unknown',
                        unknownState: true,
                    });
                }
            }, Math.max(14000, durationTicks * 2200 + 10000));

            const origResolve = waiter.resolve;
            waiter.resolve = (finalResult) => {
                clearTimeout(startPollingTimer);
                origResolve(finalResult);
            };

            settlementWaitersRef.current.set(contractId, waiter);
            setExecutionTelemetry(prev => ({
                ...prev,
                pendingContracts: settlementWaitersRef.current.size,
            }));
        });
    }, [makeRequest, refreshServerGatewayStatus, sendBuyOrder, setAndPersistOperationsLog, settleContractFromDeriv]);

    const sellContract = useCallback(async (): Promise<TradeResult> => {
        return { success: false, message: "Contratos de dígitos expiram automaticamente no tick final." };
    }, []);

    const subscribeToMarketData = useCallback(async (symbol: string) => {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
        if (activeSubscriptionIdRef.current) {
            try {
                await makeRequest({ forget: activeSubscriptionIdRef.current }, 5000);
            } catch {
                // ignore
            }
            activeSubscriptionIdRef.current = null;
        }

        setPriceTicks([]);
        setLiveDigitTicks([]);
        setChartData([]);
        setChartError(null);
        setIsChartLoading(true);

        try {
            const history = await getHistoricalData(symbol, 'ticks', MAX_TICKS);
            if (activeSymbolRef.current !== symbol) return;

            setLiveDigitTicks(history as LiveDigitTick[]);
            const ticksOnly = history.map((h: any) => ({ epoch: h.epoch, price: h.price })) as TickData[];
            setPriceTicks(ticksOnly);
            setChartData(ticksOnly);
            setDataVersion(v => v + 1);

            const subResponse: any = await makeRequest({ ticks: symbol, subscribe: 1 }, 10000);
            if (subResponse?.error && subResponse.error.code !== 'AlreadySubscribed') {
                setChartError(`Falha na subscrição de ticks: ${subResponse.error.message}`);
                activeSubscriptionIdRef.current = null;
            } else {
                activeSubscriptionIdRef.current = subResponse?.subscription?.id || null;
            }

            // Atualiza cotações reais de payout da Deriv para este ativo em segundo plano
            void refreshLivePayouts(symbol, 1);
        } catch (error: any) {
            console.error('[Deriv WS Digits] Erro ao carregar dados do mercado:', error);
            setChartError(error.message || 'Falha ao carregar dados do mercado.');
        } finally {
            setIsChartLoading(false);
        }
    }, [makeRequest, getHistoricalData, refreshLivePayouts]);

    useEffect(() => {
        if (isConnected && activeSymbol && !isConnecting) {
            subscribeToMarketData(activeSymbol);
        }
    }, [isConnected, activeSymbol, isConnecting, subscribeToMarketData]);

    const setAccountType = useCallback((type: AccountType) => {
        try {
            localStorage.setItem(DERIV_ACCOUNT_TYPE_KEY, type);
            accountTypeRef.current = type;
            accountGenerationRef.current += 1;
            setAccountTypeState(type);
            allowAutoReconnectRef.current = true;
            setTriggerReconnect(c => c + 1);
        } catch (e) { console.error('Failed to save account type to localStorage:', e); }
    }, []);

    const setTokens = useCallback((_tokens: { demo?: string; real?: string }) => {
        // FASE 5: Tokens Deriv nunca são gravados no navegador/localStorage; ficam exclusivamente no servidor.
        try {
            localStorage.removeItem(DERIV_DEMO_TOKEN_KEY);
            localStorage.removeItem(DERIV_REAL_TOKEN_KEY);
        } catch {
            // ignora erro de storage
        }
        setDemoToken(null);
        setRealToken(null);
        addEvent(
            'Tokens Deriv agora ficam exclusivamente no servidor (DERIV_DEMO_TOKEN / DERIV_REAL_TOKEN). Nenhum token é armazenado no navegador.',
            'info'
        );
    }, [addEvent]);

    const disconnect = useCallback((type: AccountType) => {
        try {
            if (type === 'demo') { localStorage.removeItem(DERIV_DEMO_TOKEN_KEY); setDemoToken(null); }
            else { localStorage.removeItem(DERIV_REAL_TOKEN_KEY); setRealToken(null); }
        } catch (e) { console.error('Failed to remove token from localStorage:', e); }
    }, []);

    const reconnect = useCallback(async (): Promise<boolean> => {
        allowAutoReconnectRef.current = true;
        setTriggerReconnect(c => c + 1);
        return new Promise(resolve => {
            const start = Date.now();
            const interval = setInterval(() => {
                if (isConnectedRef.current) { clearInterval(interval); resolve(true); }
                else if (connectionErrorRef.current || Date.now() - start > 10000) { clearInterval(interval); resolve(false); }
            }, 200);
        });
    }, []);

    const activeAsset = useMemo(() => {
        if (!activeSymbol || assetGroups.length === 0) return null;
        for (const group of assetGroups) {
            const asset = group.options.find(a => a.value === activeSymbol);
            if (asset) return asset;
        }
        return null;
    }, [activeSymbol, assetGroups]);

    useEffect(() => {
        if (activeAsset?.pip !== undefined) {
            const dec = resolveDerivDecimalPlaces(undefined, activeAsset.pip);
            livePipSizeRef.current = dec;
            setLivePipSize(dec);
        }
    }, [activeAsset]);

    const contextValue: DerivApiContextTypeDigits = useMemo(() => ({
        ws: wsRef.current,
        isConnected,
        isConnecting,
        connectionError,
        demoToken,
        realToken,
        activeToken,
        accountType,
        resolvedAccountId,
        accountBalance,
        operationsLog,
        assetGroups,
        isAssetsLoading,
        activeSymbol,
        activeAsset,
        livePipSize,
        setActiveSymbol,
        priceTicks,
        liveDigitTicks,
        setAccountType,
        setTokens,
        disconnect,
        reconnect,
        executeTrade,
        executeAndAwaitDigitTrade,
        livePayouts,
        symbolSupportsDigits,
        refreshLivePayouts,
        reconcilePendingContracts,
        hasUnknownOrderState,
        unknownOrderMessage,
        executionTelemetry,
        sellContract,
        clearActiveContracts,
        chartData,
        isChartLoading,
        chartError,
        chartType,
        setChartType,
        timePeriod,
        setTimePeriod,
        dataVersion,
        tradeAnnotations,
        durationLimits,
        getHistoricalData,
        fetchPaginatedDigitTicksHistory,
        connectionEvents,
        operatorAuthStatus,
        isOperatorAuthenticated: Boolean(operatorBearerToken),
        operatorSessionExpiresAtMs,
        loginOrClaimOperator,
        logoutOperator,
        serverGatewayStatus,
        refreshServerGatewayStatus,
        toggleServerKillSwitch,
        updateServerRiskPolicy,
        serverKillSwitchActive,
        realAccountServerReady,
    }), [
        isConnected, isConnecting, connectionError, demoToken, realToken, activeToken, accountType, resolvedAccountId,
        accountBalance, operationsLog, assetGroups, isAssetsLoading, activeSymbol, activeAsset, livePipSize,
        priceTicks, liveDigitTicks, setAccountType, setTokens, disconnect, reconnect, executeTrade,
        executeAndAwaitDigitTrade, livePayouts, symbolSupportsDigits, refreshLivePayouts, reconcilePendingContracts,
        hasUnknownOrderState, unknownOrderMessage, executionTelemetry, sellContract, clearActiveContracts,
        chartData, isChartLoading, chartError, chartType, timePeriod, dataVersion, tradeAnnotations,
        durationLimits, getHistoricalData, fetchPaginatedDigitTicksHistory, connectionEvents,
        operatorAuthStatus, operatorBearerToken, operatorSessionExpiresAtMs, loginOrClaimOperator, logoutOperator,
        serverGatewayStatus, refreshServerGatewayStatus, toggleServerKillSwitch, updateServerRiskPolicy,
        serverKillSwitchActive, realAccountServerReady,
    ]);

    return contextValue;
}

export function DerivApiProviderDigits({ children }: { children: ReactNode }) {
    const contextValue = useDerivApiDigitsState();
    return (
        <DerivApiContextDigits.Provider value={contextValue}>
            {children}
        </DerivApiContextDigits.Provider>
    );
}

export function useDerivApiDigits() {
    const context = useContext(DerivApiContextDigits);
    if (context === undefined) {
        throw new Error('useDerivApiDigits must be used within a DerivApiProviderDigits');
    }
    return context;
}
