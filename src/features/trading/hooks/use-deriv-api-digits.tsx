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
    reconcilePendingContracts: () => Promise<number>;
    executionTelemetry: DigitsExecutionTelemetry;
    sellContract: (contractId: number) => Promise<TradeResult>;
    tradeAnnotations: TradeAnnotation[];
    durationLimits: DurationLimits | null;
    clearActiveContracts: () => void;
    getHistoricalData: (symbol: string, style: 'ticks' | 'candles', count: number, period?: TimePeriod) => Promise<any[]>;
    connectionEvents: ConnectionEvent[];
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
    const [isConnecting, setIsConnecting] = useState(false);
    const [connectionError, setConnectionError] = useState<string | null>(null);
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

    const settleContractFromDeriv = useCallback((contract: any) => {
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
        const buyPriceUsd = Number(contract.buy_price ?? 0);
        const payoutUsd = Number(contract.payout ?? 0);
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
            if (existingOpIndex === -1) return prevLog;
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
            const [r70, r80, r60, r50, rEven, b70, b80, b60, b50, bEven] = await Promise.all([
                fetchRatio('DIGITUNDER', quotedStake, 7),
                fetchRatio('DIGITUNDER', quotedStake, 8),
                fetchRatio('DIGITUNDER', quotedStake, 6),
                fetchRatio('DIGITUNDER', quotedStake, 5),
                fetchRatio('DIGITEVEN', quotedStake),
                needBenchmark ? fetchRatio('DIGITUNDER', 10, 7) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITUNDER', 10, 8) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITUNDER', 10, 6) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITUNDER', 10, 5) : Promise.resolve(null),
                needBenchmark ? fetchRatio('DIGITEVEN', 10) : Promise.resolve(null),
            ]);

            const supported = Boolean(r70 || r50 || r60 || r80 || rEven);
            setSymbolSupportsDigits(supported);
            const current = livePayoutsRef.current;
            const nextPayouts: LiveDigitPayoutMap = {
                payout70: r70 ?? current.payout70,
                payout80: r80 ?? current.payout80,
                payout60: r60 ?? current.payout60,
                payout50: r50 ?? current.payout50,
                payoutEvenOdd: rEven ?? r50 ?? current.payoutEvenOdd ?? current.payout50,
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

    const reconcilePendingContracts = useCallback(async (): Promise<number> => {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return 0;
        const activeAcc = accountTypeRef.current;
        const pendingOps = operationsLogRef.current.filter((op: any) => {
            if (op.status !== 'pending' || !op.id) return false;
            return !op.accountType || op.accountType === activeAcc;
        });
        if (pendingOps.length === 0) return 0;

        let reconciled = 0;
        for (const op of pendingOps.slice(0, 10)) {
            const res: any = await makeRequest({ proposal_open_contract: 1, contract_id: op.id }, 6000);
            if (res?.proposal_open_contract) {
                const poc = res.proposal_open_contract;
                if (poc.is_sold === 1 || poc.status === 'won' || poc.status === 'lost') {
                    settleContractFromDeriv(poc);
                    reconciled += 1;
                }
            }
        }
        return reconciled;
    }, [makeRequest, settleContractFromDeriv]);

    const startConnectionMonitor = useCallback(() => {
        if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
        void measureWsPing();
        pingIntervalRef.current = setInterval(() => {
            void measureWsPing();
        }, 15000);
    }, [measureWsPing]);

    const [serverSecrets, setServerSecrets] = useState<DerivServerSecretsStatus>({ hasApiKey: false, hasDemoToken: false, hasRealToken: false });

    useEffect(() => {
        try {
            const storedDemoToken = localStorage.getItem(DERIV_DEMO_TOKEN_KEY);
            const storedRealToken = localStorage.getItem(DERIV_REAL_TOKEN_KEY);
            const storedAccountType = localStorage.getItem(DERIV_ACCOUNT_TYPE_KEY) as AccountType | null;
            const storedLog = localStorage.getItem(DERIV_DIGITS_LOG_KEY);
            if (storedDemoToken) setDemoToken(storedDemoToken);
            if (storedRealToken) setRealToken(storedRealToken);
            if (storedAccountType) setAccountTypeState(storedAccountType);
            if (storedLog) {
                const parsedLog = JSON.parse(storedLog);
                if (Array.isArray(parsedLog)) setOperationsLog(parsedLog.filter(op => op && op.id));
            }
        } catch (error) { console.error("Failed to access localStorage:", error); }
        getCachedDerivServerSecrets().then(setServerSecrets).finally(() => setIsLoading(false));
    }, []);

    const activeToken = accountType === 'demo' ? demoToken : realToken;
    const canUseServerSecret = !activeToken && hasDerivServerSecret(serverSecrets, accountType);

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
    }> => {
        const buySentAtMs = Date.now();
        const sanitizedStake = Math.max(MIN_DERIV_DIGIT_STAKE_USD, parseFloat(params.stake.toFixed(2)));
        const sanitizedDuration = Math.max(1, Math.round(params.duration));

        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
            return { ok: false, message: "A conexão WebSocket com a Deriv não está ativa.", buySentAtMs, sanitizedStake };
        }

        if (['DIGITMATCH', 'DIGITDIFF', 'DIGITOVER', 'DIGITUNDER'].includes(params.contractType)) {
            if (params.barrier === undefined || params.barrier === null) {
                return {
                    ok: false,
                    message: `O dígito (barreira) é obrigatório para o contrato ${params.contractType}.`,
                    buySentAtMs,
                    sanitizedStake,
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

        // 1) Tenta execução direta em 1 RTT (menor lag possível) com `underlying_symbol` (OTP v3)
        let buyResponse: any = await makeRequest({
            buy: 1,
            price: sanitizedStake,
            parameters: { ...commonParams, underlying_symbol: params.symbol },
        }, 15000);

        // 2) Fallback para `symbol` se o endpoint clássico rejeitar `underlying_symbol`
        if (buyResponse?.error && /underlying_symbol|InputValidationFailed/i.test(String(buyResponse.error.message || buyResponse.error.code || ''))) {
            buyResponse = await makeRequest({
                buy: 1,
                price: sanitizedStake,
                parameters: { ...commonParams, symbol: params.symbol },
            }, 15000);
        }

        // 3) Fallback seguro proposal -> buy caso o contrato exija cotação prévia
        if (buyResponse?.error && !['InsufficientBalance', 'MarketIsClosed', 'RateLimit', 'AuthorizationRequired', 'DisabledClient'].includes(String(buyResponse.error.code || ''))) {
            let propRes: any = await makeRequest({ proposal: 1, ...commonParams, underlying_symbol: params.symbol }, 12000);
            if (propRes?.error && /underlying_symbol|InputValidationFailed/i.test(String(propRes.error.message || propRes.error.code || ''))) {
                propRes = await makeRequest({ proposal: 1, ...commonParams, symbol: params.symbol }, 12000);
            }
            if (!propRes?.error && propRes?.proposal?.id) {
                buyResponse = await makeRequest({ buy: propRes.proposal.id, price: propRes.proposal.ask_price }, 12000);
            }
        }

        if (buyResponse?.error) {
            return {
                ok: false,
                message: buyResponse.error.message || 'Erro ao executar compra na Deriv.',
                buySentAtMs,
                sanitizedStake,
            };
        }

        const buyResult = buyResponse?.buy;
        const contractId = Number(buyResult?.contract_id);
        if (!contractId || !Number.isFinite(contractId)) {
            return { ok: false, message: 'Deriv não retornou contract_id na compra.', buySentAtMs, sanitizedStake };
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
        };
    }, [makeRequest, recordBuyAck, setAndPersistOperationsLog]);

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
    }, [makeRequest, sendBuyOrder, settleContractFromDeriv]);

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
            setAccountTypeState(type);
            allowAutoReconnectRef.current = true;
            setTriggerReconnect(c => c + 1);
        } catch (e) { console.error('Failed to save account type to localStorage:', e); }
    }, []);

    const setTokens = useCallback((tokens: { demo?: string; real?: string }) => {
        try {
            if (tokens.demo) { localStorage.setItem(DERIV_DEMO_TOKEN_KEY, tokens.demo); setDemoToken(tokens.demo); }
            if (tokens.real) { localStorage.setItem(DERIV_REAL_TOKEN_KEY, tokens.real); setRealToken(tokens.real); }
            allowAutoReconnectRef.current = true;
            setTriggerReconnect(c => c + 1);
        } catch (e) { console.error('Failed to save tokens to localStorage:', e); }
    }, []);

    const disconnect = useCallback((type: AccountType) => {
        try {
            if (type === 'demo') { localStorage.removeItem(DERIV_DEMO_TOKEN_KEY); setDemoToken(null); }
            else { localStorage.removeItem(DERIV_REAL_TOKEN_KEY); setRealToken(null); }
        } catch (e) { console.error('Failed to remove token from localStorage:', e); }
    }, []);

    const isConnectedRef = useRef(isConnected);
    isConnectedRef.current = isConnected;
    const connectionErrorRef = useRef(connectionError);
    connectionErrorRef.current = connectionError;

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
        connectionEvents,
    }), [
        isConnected, isConnecting, connectionError, demoToken, realToken, activeToken, accountType, resolvedAccountId,
        accountBalance, operationsLog, assetGroups, isAssetsLoading, activeSymbol, activeAsset, livePipSize,
        priceTicks, liveDigitTicks, setAccountType, setTokens, disconnect, reconnect, executeTrade,
        executeAndAwaitDigitTrade, livePayouts, symbolSupportsDigits, refreshLivePayouts, reconcilePendingContracts,
        executionTelemetry, sellContract, clearActiveContracts,
        chartData, isChartLoading, chartError, chartType, timePeriod, dataVersion, tradeAnnotations,
        durationLimits, getHistoricalData, connectionEvents,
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
