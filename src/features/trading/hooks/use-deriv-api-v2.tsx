// /src/features/trading/hooks/use-deriv-api-v2.tsx
'use client';

import { createContext, useContext, useState, useEffect, type ReactNode, useCallback, useRef, useMemo } from 'react';
import type { TradeResult, Operation, OperationInitiator, DurationUnit, ChartType, TimePeriod, ChartData, CandleData, TradeAnnotation, TickData, DurationLimits, Asset } from '@/lib/types';
import { useAuth } from '@/features/auth/hooks/use-auth';
import { useToast } from '@/hooks/use-toast';

const DERIV_DEMO_TOKEN_KEY = 'derivDemoApiToken';
const DERIV_REAL_TOKEN_KEY = 'derivRealApiToken';
const DERIV_ACCOUNT_TYPE_KEY = 'derivAccountType';
const DERIV_V2_LOG_KEY = 'derivV2OperationsLog_v2.5';
const DERIV_APP_ID = "34lwuJiPbEzxjgEdnEhbX"; 

const ACCOUNT_IDS = {
    demo: 'DOT93059550',
    real: 'ROT91769363'
};

export type AccountType = 'demo' | 'real';

export interface AccountBalance {
  balance: number | null;
  currency: string | null;
  loading: boolean;
}

export type PromiseCallbacks = { 
  resolve: (value: any) => void; 
  reject: (reason?: any) => void 
};

export interface AssetGroup {
  label: string;
  options: Asset[];
}

export type ApiHistoricalData = {
    epoch: number;
    price?: number;
    open?: number;
    high?: number;
    low?: number;
    close?: number;
    volume?: number;
};

export interface ConnectionEvent {
    timestamp: string;
    message: string;
    type: 'success' | 'error' | 'warning' | 'info';
}

export interface DerivApiContextTypeV2 {
  ws: WebSocket | null;
  isConnected: boolean;
  isConnecting: boolean;
  connectionError: string | null;
  demoToken: string | null;
  realToken: string | null;
  activeToken: string | null;
  accountType: AccountType;
  accountBalance: AccountBalance;
  operationsLog: Operation[];
  assetGroups: AssetGroup[];
  isAssetsLoading: boolean;
  activeSymbol: string | null;
  setActiveSymbol: (symbol: string | null) => void;
  chartData: ChartData[];
  botCandleData: CandleData[];
  priceTicks: TickData[]; 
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
    contractType: string,
    stake: number,
    symbol: string,
    tradeDirection: 'rise' | 'fall',
    duration: number,
    durationUnit: DurationUnit,
    initiator: OperationInitiator,
    strategy?: string,
    extraParams?: Record<string, any>
  ) => Promise<TradeResult>;
  sellContract: (contractId: number) => Promise<TradeResult>;
  getHistoricalData: (symbol: string, style: 'ticks' | 'candles', count: number, period?: TimePeriod, endEpoch?: number) => Promise<ApiHistoricalData[]>;
  clearActiveContracts: () => void;
  tradeAnnotations: TradeAnnotation[];
  durationLimits: DurationLimits | null;
  connectionEvents: ConnectionEvent[];
  rawErrorCode: string | null;
  tokenSource: 'local' | 'default' | 'secrets';
  maskedToken: string | null;
  appId: string;
  hookVersion: string;
  watchedSymbols: string[];
  setWatchedSymbols: (symbols: string[]) => void;
  multiAssetCandles: Record<string, CandleData[]>;
  watchedTickSymbols: string[];
  setWatchedTickSymbols: (symbols: string[]) => void;
  multiAssetTicks: Record<string, TickData[]>;
  
  // V4.2 New Helpers
  makeRequest: <T>(request: object, noResponse?: boolean) => Promise<T>;
  getContractsFor: (symbol: string) => Promise<any>;
  getProposal: (params: any) => Promise<any>;
  liveContractSnapshots: Record<number, {
    contractId: number;
    isSold: boolean;
    status: 'open' | 'won' | 'lost';
    profit: number | null;
    entrySpot: number | null;
    exitSpot: number | null;
    isValidToSell?: boolean;
    bidPrice?: number | null;
    buyPrice?: number | null;
    payout?: number | null;
    currentSpot?: number | null;
    dateExpiry?: number | null;
    contractType?: string | null;
    updatedAt: number;
  }>;
  getContractSnapshot: (contractId: number) => Promise<{
    contractId: number;
    isSold: boolean;
    status: 'open' | 'won' | 'lost';
    profit: number | null;
    entrySpot: number | null;
    exitSpot: number | null;
    isValidToSell?: boolean;
    bidPrice?: number | null;
    buyPrice?: number | null;
    payout?: number | null;
    currentSpot?: number | null;
    dateExpiry?: number | null;
    contractType?: string | null;
  } | null>;
}

export const DerivApiContextV2 = createContext<DerivApiContextTypeV2 | undefined>(undefined);

const marketNameMapping: Record<string, string> = {
    'synthetic_index': 'Índices Sintéticos',
    'forex': 'Forex',
    'commodities': 'Matérias-Primas',
    'stock_index': 'Índices de Ações',
    'cryptocurrency': 'Criptomoedas',
    'basket_index': 'Cestas de Moedas e Matérias-Primas'
};

const getGranularityForTimePeriod = (timePeriod: TimePeriod): number => {
    switch(timePeriod) {
        case '1m': return 60;
        case '2m': return 120;
        case '3m': return 180;
        case '5m': return 300;
        case '10m': return 600;
        case '15m': return 900;
        case '30m': return 1800;
        case '1h': return 3600;
        case '8h': return 28800;
        case '1d': return 86400;
        default: return 60;
    }
}

const MAX_DATA_POINTS = 5000;

const isCandle = (d: ChartData): d is CandleData => d != null && 'close' in d;

const addDataPoint = (prevData: ChartData[], newPoint: ChartData): ChartData[] => {
    const data = [...prevData];
    if (data.length > 0) {
        const last = data[data.length - 1];
        if (newPoint.epoch < last.epoch) {
            return prevData;
        }
        if (isCandle(newPoint) && last.epoch === newPoint.epoch) {
            data[data.length - 1] = newPoint;
            return data;
        }
    }
    data.push(newPoint);
    if (data.length > MAX_DATA_POINTS) {
        return data.slice(data.length - MAX_DATA_POINTS);
    }
    return data;
};

const getDurationInSeconds = (duration: number, unit: DurationUnit, symbol?: string): number => {
    switch (unit) {
        case 't':
          const tickSec = (symbol && symbol.startsWith('1HZ')) ? 1 : 2;
          return duration * tickSec;
        case 's': return duration;
        case 'm': return duration * 60;
        case 'h': return duration * 3600;
        case 'd': return duration * 86400;
        default: return duration * 2;
    }
};

export function useDerivApiV2State() {
  const [demoToken, setDemoToken] = useState<string | null>(null);
  const [realToken, setRealToken] = useState<string | null>(null);
  const [accountType, setAccountTypeState] = useState<AccountType>('demo');
  const [accountBalance, setAccountBalance] = useState<AccountBalance>({ balance: null, currency: null, loading: true });
  const [isLoading, setIsLoading] = useState(true);
  const [operationsLog, setOperationsLog] = useState<Operation[]>([]);
  const operationsLogRef = useRef(operationsLog);
  const [assetGroups, setAssetGroups] = useState<AssetGroup[]>([]);
  const [isAssetsLoading, setIsAssetsLoading] = useState(true);
  const { toast } = useToast();
  const { user } = useAuth();
  
  const [toastQueue, setToastQueue] = useState<any[]>([]);
  const [tradeAnnotations, setTradeAnnotations] = useState<TradeAnnotation[]>([]);

  const [activeSymbol, setActiveSymbol] = useState<string | null>('1HZ10V');
  const activeSymbolRef = useRef<string | null>('1HZ10V');
  
  const [chartData, setChartData] = useState<ChartData[]>([]);
  const [botCandleData, setBotCandleData] = useState<CandleData[]>([]);
  const [priceTicks, setPriceTicks] = useState<TickData[]>([]); 
  const [isChartLoading, setIsChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);
  const [chartType, setChartTypeState] = useState<ChartType>('Area');
  const chartTypeRef = useRef<ChartType>(chartType);
  const [timePeriod, setTimePeriodState] = useState<TimePeriod>('1m');
  const timePeriodRef = useRef<TimePeriod>(timePeriod);
  const botCandleDataRef = useRef<CandleData[]>([]);
  const activeChartGranularityRef = useRef<number>(60);
  const uiChartRequestSeqRef = useRef<number>(0);
  const lastSubscribedSymbolRef = useRef<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0); 
  const [durationLimits, setDurationLimits] = useState<DurationLimits | null>(null);

  const [connectionEvents, setConnectionEvents] = useState<ConnectionEvent[]>([]);
  const [rawErrorCode, setRawErrorCode] = useState<string | null>(null);
  const [tokenSource, setTokenSource] = useState<'local' | 'default' | 'secrets'>('local');
  const [serverDerivSecrets, setServerDerivSecrets] = useState<{ hasApiKey: boolean; hasDemoToken: boolean; hasRealToken: boolean }>({
    hasApiKey: false,
    hasDemoToken: false,
    hasRealToken: false,
  });

  const WATCHED_SYMBOLS_DEFAULT = ['1HZ10V', '1HZ25V', '1HZ50V', '1HZ75V', '1HZ100V'];
  const [watchedSymbols, setWatchedSymbols] = useState<string[]>(WATCHED_SYMBOLS_DEFAULT);
  const [multiAssetCandles, setMultiAssetCandles] = useState<Record<string, CandleData[]>>({});
  const multiSubscriptionIdsRef = useRef<Record<string, string>>({});

  const [watchedTickSymbols, setWatchedTickSymbolsState] = useState<string[]>([]);
  const watchedTickSymbolsRef = useRef<string[]>([]);
  const [multiAssetTicks, setMultiAssetTicks] = useState<Record<string, TickData[]>>({});
  const multiAssetTicksRef = useRef<Record<string, TickData[]>>({});
  const multiTickSubIdsRef = useRef<Record<string, string>>({});

  const wsRef = useRef<WebSocket | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const promisesRef = useRef<Map<string, PromiseCallbacks>>(new Map());
  const [triggerReconnect, setTriggerReconnect] = useState(0);
  const pingIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const allowAutoReconnectRef = useRef(true);
  const reconnectInProgressRef = useRef(false);

  const recentlyCreatedContractsRef = useRef<Set<number>>(new Set());
  const activeSubscriptionIdRef = useRef<string | null>(null);
  const botSubscriptionIdRef = useRef<string | null>(null);
  const tickSubscriptionIdRef = useRef<string | null>(null);
  const historyQueueRef = useRef<Promise<void>>(Promise.resolve());
  const nextHistoryAllowedAtRef = useRef<number>(0);

  const [liveContractSnapshots, setLiveContractSnapshots] = useState<DerivApiContextTypeV2['liveContractSnapshots']>({});
  const priceTicksRef = useRef<TickData[]>(priceTicks);
  const accountBalanceRef = useRef<AccountBalance>(accountBalance);

  const activeToken = accountType === 'demo' ? demoToken : realToken;
  const hasServerSecretForAccount =
    serverDerivSecrets.hasApiKey ||
    (accountType === 'demo' ? serverDerivSecrets.hasDemoToken : serverDerivSecrets.hasRealToken);

  useEffect(() => {
    activeSymbolRef.current = activeSymbol;
  }, [activeSymbol]);

    useEffect(() => {
        operationsLogRef.current = operationsLog;
    }, [operationsLog]);

    useEffect(() => {
        priceTicksRef.current = priceTicks;
    }, [priceTicks]);

    useEffect(() => {
        accountBalanceRef.current = accountBalance;
    }, [accountBalance]);

    useEffect(() => {
        watchedTickSymbolsRef.current = watchedTickSymbols;
    }, [watchedTickSymbols]);

    useEffect(() => {
        multiAssetTicksRef.current = multiAssetTicks;
    }, [multiAssetTicks]);

    useEffect(() => {
        botCandleDataRef.current = botCandleData;
    }, [botCandleData]);

    useEffect(() => {
        chartTypeRef.current = chartType;
    }, [chartType]);

    useEffect(() => {
        timePeriodRef.current = timePeriod;
    }, [timePeriod]);

    const setChartType = useCallback((type: ChartType) => {
        chartTypeRef.current = type;
        setChartTypeState(type);
    }, []);

    const setTimePeriod = useCallback((period: TimePeriod) => {
        timePeriodRef.current = period;
        setTimePeriodState(period);
    }, []);

    const setWatchedTickSymbols = useCallback((symbols: string[]) => {
        const clean = Array.from(new Set(symbols.map((s) => s.trim()).filter(Boolean))).slice(0, 8);
        watchedTickSymbolsRef.current = clean;
        setWatchedTickSymbolsState(clean);
    }, []);

    const addEvent = useCallback((message: string, type: ConnectionEvent['type'] = 'info') => {
        setConnectionEvents(prev => [{ timestamp: new Date().toLocaleTimeString(), message, type }, ...prev].slice(0, 50));
    }, []);

    const setAndPersistOperationsLog = useCallback((updater: React.SetStateAction<Operation[]>) => {
        setOperationsLog(prevLog => {
            const newLogWithPotentialDuplicates = typeof updater === 'function' ? updater(prevLog) : updater;
            // CRÍTICO: se o updater devolveu a mesma referência (nenhuma alteração real), não aloca nem regrava localStorage!
            if (newLogWithPotentialDuplicates === prevLog) {
                return prevLog;
            }
            const uniqueOpsMap = new Map<number, Operation>();
            for(const op of newLogWithPotentialDuplicates) {
                if(op && op.id) uniqueOpsMap.set(op.id, op);
            }
            const newLog = Array.from(uniqueOpsMap.values()).slice(0, 200);
            try {
                localStorage.setItem(DERIV_V2_LOG_KEY, JSON.stringify(newLog));
            } catch (error) {
                console.error("Failed to save V2 operations log to localStorage:", error);
            }
            return newLog;
        });
    }, []);

    const addTradeAnnotation = useCallback((annotation: Omit<TradeAnnotation, 'id'>) => {
    const newAnnotation: TradeAnnotation = {
      ...annotation,
      id: `annotation-${annotation.contractId}`,
    };
    setTradeAnnotations(prev => [...prev, newAnnotation]);
  }, []);

  const updateTradeAnnotation = useCallback((contractId: string, updates: Partial<TradeAnnotation>) => {
      setTradeAnnotations(prev => prev.map(ann => 
        ann.contractId === contractId ? { ...ann, ...updates } : ann
      ));
  }, []);

  useEffect(() => {
      const interval = setInterval(() => {
          const now = Date.now();
          const GRACE_MS = 8000; 
          let hasChanges = false;

          const updatedOps = (operationsLogRef.current as Operation[]).map(op => {
              if (op.status === 'pending' && op.expirationTime && now > op.expirationTime + GRACE_MS) {
                  hasChanges = true;
                  const fallbackExitEpoch = Math.floor(now / 1000);
                  setTimeout(() => {
                      updateTradeAnnotation(String(op.id), {
                          status: 'lost',
                          profit: -op.stake,
                          exitTime: fallbackExitEpoch,
                          exitPrice: op.entryPrice,
                      });
                  }, 0);
                  return { ...op, status: 'lost' as const, result: -op.stake, exitTimestamp: new Date().toISOString(), resolvedBy: 'timeout' as const };
              }
              return op;
          });

          if (hasChanges) {
              setAndPersistOperationsLog(updatedOps);
          }
      }, 2000);

      return () => clearInterval(interval);
  }, [updateTradeAnnotation, setAndPersistOperationsLog]);
  
  const makeRequest = useCallback(<T,>(request: object, noResponse = false): Promise<T> => {
    return new Promise((resolve) => {
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
            return resolve({ error: { message: "WebSocket não está conectado.", code: 'NotConnected' } } as any);
        }
        
        const req_id = Date.now() + Math.floor(Math.random() * 1000000);
        const payload = { ...request, req_id };
        
        if (!noResponse) {
            const timeoutId = setTimeout(() => {
                if (promisesRef.current.has(String(req_id))) {
                    const promise = promisesRef.current.get(String(req_id));
                    promise?.resolve({ error: { message: `O pedido à API expirou.`, code: 'Timeout' } } as any);
                    promisesRef.current.delete(String(req_id));
                }
            }, 60000);
            
            promisesRef.current.set(String(req_id), {
                resolve: (value: any) => {
                    clearTimeout(timeoutId);
                    resolve(value);
                },
                reject: (reason: any) => {
                    clearTimeout(timeoutId);
                    resolve({ error: { message: reason?.message || 'Erro interno na Promise.', code: 'InternalError' } } as any);
                }
            });
        }
        
        try {
            ws.send(JSON.stringify(payload));
        } catch (sendError) {
            console.error('[Deriv WS V2] Send failed:', sendError);
            if (!noResponse && promisesRef.current.has(String(req_id))) {
                const promise = promisesRef.current.get(String(req_id));
                promise?.resolve({ error: { message: 'Falha ao enviar pedido via WebSocket.', code: 'SendFailed' } } as any);
                promisesRef.current.delete(String(req_id));
            }
        }
        
        if (noResponse) {
            resolve({} as T);
        }
    });
  }, []); 

  const getContractsFor = useCallback(async (symbol: string) => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res: any = await makeRequest({ contracts_for: symbol });
      const errCode = String(res?.error?.code || '');
      const errMsg = String(res?.error?.message || '');
      if ((errCode === 'RateLimit' || /rate limit/i.test(errMsg)) && attempt === 0) {
        await new Promise((resolve) => setTimeout(resolve, 1600));
        continue;
      }
      return res;
    }
    return { error: { code: 'RateLimit', message: 'Rate limit em contracts_for' } };
  }, [makeRequest]);

  const getProposal = useCallback(async (params: any) => {
    const { symbol, underlying_symbol, ...rest } = params ?? {};
    const targetSym = underlying_symbol || symbol;
    const primaryPayload = targetSym
      ? { proposal: 1, ...rest, underlying_symbol: targetSym }
      : { proposal: 1, ...rest };
    const resp: any = await makeRequest(primaryPayload);
    if (
      resp?.error &&
      targetSym &&
      /underlying_symbol|InputValidationFailed/i.test(
        `${resp.error.code || ''} ${resp.error.message || ''}`
      )
    ) {
      // Fallback defensivo caso algum endpoint legado da Deriv exija `symbol` em vez de `underlying_symbol`
      return makeRequest({ proposal: 1, ...rest, symbol: targetSym });
    }
    return resp;
  }, [makeRequest]);

  const getContractSnapshot = useCallback(async (contractId: number) => {
    if (!Number.isFinite(contractId) || contractId <= 0) return null;
    try {
      // Deriv WS API: omitir `subscribe` faz snapshot único sem causar InputValidationFailed
      const resp: any = await makeRequest({
        proposal_open_contract: 1,
        contract_id: contractId,
      });
      if (!resp || resp.error || !resp.proposal_open_contract) {
        return null;
      }
      const poc = resp.proposal_open_contract;
      const isSold = Boolean(poc.is_sold || poc.is_settled || poc.status === 'won' || poc.status === 'lost');
      const rawProfit = poc.profit !== undefined && poc.profit !== null ? Number(poc.profit) : null;
      const status: 'open' | 'won' | 'lost' =
        poc.status === 'won' || (isSold && rawProfit !== null && rawProfit >= 0)
          ? 'won'
          : poc.status === 'lost' || (isSold && rawProfit !== null && rawProfit < 0)
            ? 'lost'
            : 'open';
      return {
        contractId,
        isSold,
        status,
        profit: rawProfit !== null && Number.isFinite(rawProfit) ? rawProfit : null,
        isValidToSell: Boolean(poc.is_valid_to_sell),
        bidPrice:
          poc.bid_price !== undefined && Number.isFinite(Number(poc.bid_price))
            ? Number(poc.bid_price)
            : null,
        buyPrice:
          poc.buy_price !== undefined && Number.isFinite(Number(poc.buy_price))
            ? Number(poc.buy_price)
            : null,
        payout:
          poc.payout !== undefined && Number.isFinite(Number(poc.payout))
            ? Number(poc.payout)
            : null,
        currentSpot:
          poc.current_spot !== undefined && Number.isFinite(Number(poc.current_spot))
            ? Number(poc.current_spot)
            : null,
        dateExpiry:
          poc.date_expiry !== undefined && Number.isFinite(Number(poc.date_expiry))
            ? Number(poc.date_expiry)
            : null,
        contractType: typeof poc.contract_type === 'string' ? poc.contract_type : null,
        entrySpot:
          poc.entry_spot !== undefined && Number.isFinite(Number(poc.entry_spot))
            ? Number(poc.entry_spot)
            : poc.entry_tick_display_value !== undefined && Number.isFinite(Number(poc.entry_tick_display_value))
              ? Number(poc.entry_tick_display_value)
              : poc.entry_tick !== undefined && Number.isFinite(Number(poc.entry_tick))
                ? Number(poc.entry_tick)
                : null,
        exitSpot:
          poc.exit_tick !== undefined && Number.isFinite(Number(poc.exit_tick))
            ? Number(poc.exit_tick)
            : poc.exit_tick_display_value !== undefined && Number.isFinite(Number(poc.exit_tick_display_value))
              ? Number(poc.exit_tick_display_value)
              : poc.sell_spot !== undefined && Number.isFinite(Number(poc.sell_spot))
                ? Number(poc.sell_spot)
                : null,
      };
    } catch {
      return null;
    }
  }, [makeRequest]);

    const getHistoricalData = useCallback(async (symbol: string, style: 'ticks' | 'candles', count: number, period?: TimePeriod, endEpoch?: number): Promise<ApiHistoricalData[]> => {
        const runTask = async (): Promise<ApiHistoricalData[]> => {
            const ws = wsRef.current;
            if (!ws || ws.readyState !== WebSocket.OPEN) {
                return [];
            }

            const request: any = {
                ticks_history: symbol,
                end: endEpoch ?? "latest",
                count: Math.min(5000, Math.max(1, Math.floor(count))),
                adjust_start_time: 1,
                style: style,
            };

            if (style === 'candles' && period) {
                request.granularity = getGranularityForTimePeriod(period);
            }

            const MAX_RETRIES = 2;
            const BASE_PACE_MS = 380;

            for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
                if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
                    return [];
                }

                const waitMs = nextHistoryAllowedAtRef.current - Date.now();
                if (waitMs > 0) {
                    await new Promise((resolve) => setTimeout(resolve, waitMs));
                }

                if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
                    return [];
                }

                nextHistoryAllowedAtRef.current = Date.now() + BASE_PACE_MS;

                try {
                    const response: any = await makeRequest(request);
                    if (response?.error) {
                        const errCode = String(response.error.code || '');
                        const errMsg = String(response.error.message || '');
                        const isRateLimited =
                            errCode === 'RateLimit' || /rate limit/i.test(errMsg);

                        if (isRateLimited && attempt < MAX_RETRIES) {
                            const backoffMs = (attempt + 1) * 2400;
                            nextHistoryAllowedAtRef.current = Date.now() + backoffMs;
                            console.warn(
                                `[getHistoricalData] Rate limit em ${symbol}; aguardando ${backoffMs}ms (tentativa ${attempt + 1}/${MAX_RETRIES}).`
                            );
                            continue;
                        }

                        console.warn(`[getHistoricalData] API notice for ${symbol}:`, errMsg || errCode);
                        return [];
                    }

                    if (response?.history) {
                        return response.history.times.map((time: number, index: number) => ({
                            epoch: time,
                            price: response.history.prices[index],
                            volume: 1,
                        }));
                    }

                    if (response?.candles) {
                        return response.candles.map((candle: any) => ({
                            epoch: candle.epoch,
                            open: parseFloat(candle.open),
                            high: parseFloat(candle.high),
                            low: parseFloat(candle.low),
                            close: parseFloat(candle.close),
                            volume: candle.tick_count || 1
                        }));
                    }

                    return [];
                } catch (error: any) {
                    console.warn('[getHistoricalData] Request warning:', error);
                    return [];
                }
            }

            return [];
        };

        // Serializa chamadas ticks_history na fila global para evitar rajadas de RateLimit na Deriv
        const chained = historyQueueRef.current.then(runTask, runTask);
        historyQueueRef.current = chained.then(
            () => undefined,
            () => undefined
        );
        return chained;
    }, [makeRequest]);

    const subscribeToWatchedSymbols = useCallback(async (symbols: string[]) => {
        if (wsRef.current?.readyState !== WebSocket.OPEN) return;

        for (const [sym, subId] of Object.entries(multiSubscriptionIdsRef.current)) {
            if (!symbols.includes(sym)) {
                try { await makeRequest({ forget: subId }, true); } catch (e) { console.error(`[MultiAsset] Falha ao cancelar subscrição ${sym}:`, e); }
                delete multiSubscriptionIdsRef.current[sym];
            }
        }

        for (const symbol of symbols) {
            if (multiSubscriptionIdsRef.current[symbol]) continue;

            try {
                const history = await getHistoricalData(symbol, 'candles', 200, '1m');
                setMultiAssetCandles(prev => ({ ...prev, [symbol]: history as CandleData[] }));

                const subRequest = {
                    ticks_history: symbol,
                    style: 'candles',
                    granularity: 60,
                    subscribe: 1,
                    end: "latest",
                    count: 1,
                    adjust_start_time: 1
                };
                const subResponse: any = await makeRequest(subRequest);
                if (subResponse.subscription?.id) {
                    multiSubscriptionIdsRef.current[symbol] = subResponse.subscription.id;
                }
            } catch (e) {
                console.error(`[MultiAsset] Falha ao assinar ${symbol}:`, e);
            }
        }
    }, [makeRequest, getHistoricalData]);

    const subscribeToWatchedTickSymbols = useCallback(async (symbols: string[]) => {
        if (wsRef.current?.readyState !== WebSocket.OPEN) return;

        for (const [sym, subId] of Object.entries(multiTickSubIdsRef.current)) {
            if (!symbols.includes(sym)) {
                try {
                    if (subId && subId !== activeSubscriptionIdRef.current) {
                        await makeRequest({ forget: subId }, true);
                    }
                } catch (e) {
                    console.error(`[MultiTicks] Falha ao cancelar subscrição ${sym}:`, e);
                }
                delete multiTickSubIdsRef.current[sym];
            }
        }

        const nowEpochSec = Math.floor(Date.now() / 1000);
        const MAX_STALE_TICK_AGE_SEC = 30;
        const MAX_LIVE_TICK_GAP_SEC = 45;

        for (const symbol of symbols) {
            const existingTicks = multiAssetTicksRef.current[symbol] || [];
            const lastExistingEpoch =
                existingTicks.length > 0 ? existingTicks[existingTicks.length - 1].epoch : 0;
            const isBufferStale =
                existingTicks.length === 0 ||
                nowEpochSec - lastExistingEpoch > MAX_STALE_TICK_AGE_SEC;

            if (existingTicks.length < 30 || isBufferStale) {
                try {
                    const tickHist = await getHistoricalData(symbol, 'ticks', 140);
                    const formatted: TickData[] = tickHist
                        .filter((h) => typeof h.price === 'number' && typeof h.epoch === 'number')
                        .map((h) => ({ epoch: h.epoch, price: h.price! }))
                        .sort((a, b) => a.epoch - b.epoch);
                    if (formatted.length > 0) {
                        const lastHistEpoch = formatted[formatted.length - 1].epoch;
                        setMultiAssetTicks((prev) => {
                            const incoming = (prev[symbol] || []).filter(
                                (t) =>
                                    t.epoch > lastHistEpoch &&
                                    t.epoch - lastHistEpoch <= MAX_LIVE_TICK_GAP_SEC
                            );
                            const merged = [...formatted, ...incoming];
                            return {
                                ...prev,
                                [symbol]: merged.slice(-240),
                            };
                        });
                    }
                } catch (e) {
                    console.error(`[MultiTicks] Falha ao carregar histórico de ticks ${symbol}:`, e);
                }
            }

            if (multiTickSubIdsRef.current[symbol]) continue;
            if (wsRef.current?.readyState !== WebSocket.OPEN) return;

            try {
                const subRes: any = await makeRequest({ ticks: symbol, subscribe: 1 });
                if (subRes.subscription?.id) {
                    multiTickSubIdsRef.current[symbol] = subRes.subscription.id;
                } else if (subRes.error?.code === 'AlreadySubscribed') {
                    multiTickSubIdsRef.current[symbol] = '__shared__';
                }
            } catch (e) {
                console.error(`[MultiTicks] Falha ao assinar ticks ${symbol}:`, e);
            }
        }
    }, [makeRequest, getHistoricalData]);
    
  const loadUiChartStream = useCallback(async (symbol: string, period: TimePeriod) => {
    const reqSeq = ++uiChartRequestSeqRef.current;
    const granularity = getGranularityForTimePeriod(period);
    activeChartGranularityRef.current = granularity;

    try {
        if (wsRef.current?.readyState !== WebSocket.OPEN) return;

        // Cancela apenas a subscrição exclusiva anterior do gráfico UI (sem afetar o stream 1m do Bot)
        if (
            activeSubscriptionIdRef.current &&
            activeSubscriptionIdRef.current !== '__shared_bot__' &&
            activeSubscriptionIdRef.current !== botSubscriptionIdRef.current
        ) {
            const subToForget = activeSubscriptionIdRef.current;
            activeSubscriptionIdRef.current = null;
            try {
                await makeRequest({ forget: subToForget }, true);
            } catch (e) {
                console.error('[Deriv WS V2] Falha ao cancelar subscrição UI:', e);
            }
        } else {
            activeSubscriptionIdRef.current = null;
        }

        if (reqSeq !== uiChartRequestSeqRef.current || activeSymbolRef.current !== symbol) return;

        setIsChartLoading(true);
        setChartError(null);

        // Para 1m, se já temos o histórico do bot do mesmo símbolo, exibe instantaneamente
        if (period === '1m' && botCandleDataRef.current.length > 0 && lastSubscribedSymbolRef.current === symbol) {
            setChartData(botCandleDataRef.current);
            setDataVersion(v => v + 1);
            if (botSubscriptionIdRef.current) {
                activeSubscriptionIdRef.current = '__shared_bot__';
                setIsChartLoading(false);
                return;
            }
        }

        const uiHistory = await getHistoricalData(symbol, 'candles', 500, period);
        if (reqSeq !== uiChartRequestSeqRef.current || activeSymbolRef.current !== symbol) return;

        const candleMap = new Map<number, CandleData>();
        for (const h of uiHistory) {
            if (
                typeof h.epoch === 'number' &&
                typeof h.open === 'number' &&
                typeof h.high === 'number' &&
                typeof h.low === 'number' &&
                typeof h.close === 'number' &&
                Number.isFinite(h.close)
            ) {
                candleMap.set(h.epoch, {
                    epoch: h.epoch,
                    open: h.open,
                    high: h.high,
                    low: h.low,
                    close: h.close,
                    volume: h.volume ?? 1,
                });
            }
        }

        let chartHistory = Array.from(candleMap.values()).sort((a, b) => a.epoch - b.epoch);
        if (chartHistory.length === 0 && period === '1m' && botCandleDataRef.current.length > 0) {
            chartHistory = botCandleDataRef.current;
        }

        setChartData(chartHistory);
        setDataVersion(v => v + 1);

        if (wsRef.current?.readyState !== WebSocket.OPEN) return;

        // Se o timeframe escolhido é 1m (60s) e o stream do bot já está ativo, compartilha sem gerar AlreadySubscribed
        if (granularity === 60 && botSubscriptionIdRef.current) {
            activeSubscriptionIdRef.current = '__shared_bot__';
            return;
        }

        const uiSubRequest = {
            ticks_history: symbol,
            style: 'candles',
            granularity,
            subscribe: 1,
            end: 'latest',
            count: 1,
            adjust_start_time: 1,
        };

        const uiSubResponse: any = await makeRequest(uiSubRequest);
        if (reqSeq !== uiChartRequestSeqRef.current || activeSymbolRef.current !== symbol) {
            if (uiSubResponse?.subscription?.id) {
                try {
                    await makeRequest({ forget: uiSubResponse.subscription.id }, true);
                } catch {
                    /* ignore */
                }
            }
            return;
        }

        if (uiSubResponse.error) {
            if (uiSubResponse.error.code === 'AlreadySubscribed') {
                if (granularity === 60) {
                    activeSubscriptionIdRef.current = '__shared_bot__';
                }
            } else if (uiSubResponse.error.code === 'Timeout') {
                console.warn(`[Market Data] Timeout na subscrição UI (${period}) para ${symbol}.`);
            } else if (uiSubResponse.error.message === 'WS Closed' || uiSubResponse.error.code === 'NotConnected') {
                return;
            } else {
                console.warn(`[Market Data] Aviso UI Sub (${period}): ${uiSubResponse.error.message}`);
            }
        } else if (uiSubResponse.subscription?.id) {
            activeSubscriptionIdRef.current = uiSubResponse.subscription.id;
        }
    } catch (error: any) {
        if (reqSeq === uiChartRequestSeqRef.current) {
            console.error(`[Market Data] Error loading ${symbol} (${period}):`, error);
            setChartError(error.message || 'Falha ao carregar dados do mercado.');
        }
    } finally {
        if (reqSeq === uiChartRequestSeqRef.current) {
            setIsChartLoading(false);
        }
    }
  }, [getHistoricalData, makeRequest]);

  const subscribeToStreams = useCallback(async (symbol: string) => {
    try {
        if (wsRef.current?.readyState !== WebSocket.OPEN) return;

        const prevActiveSymbol = activeSymbolRef.current;

        // 1) Cancela subscrição anterior exclusiva do gráfico UI
        if (
            activeSubscriptionIdRef.current &&
            activeSubscriptionIdRef.current !== '__shared_bot__' &&
            activeSubscriptionIdRef.current !== botSubscriptionIdRef.current
        ) {
            try { await makeRequest({ forget: activeSubscriptionIdRef.current }, true); } catch (e) { console.error('[Deriv WS V2] Falha ao cancelar subscrição UI:', e); }
        }
        // 2) Cancela subscrição anterior de ticks (ou transfere para radar multi-ativo)
        if (tickSubscriptionIdRef.current) {
            const isSharedMultiTick =
                prevActiveSymbol &&
                prevActiveSymbol !== symbol &&
                watchedTickSymbolsRef.current.includes(prevActiveSymbol) &&
                multiTickSubIdsRef.current[prevActiveSymbol] === '__shared__';

            if (isSharedMultiTick && prevActiveSymbol && tickSubscriptionIdRef.current !== '__shared__') {
                multiTickSubIdsRef.current[prevActiveSymbol] = tickSubscriptionIdRef.current;
            } else if (tickSubscriptionIdRef.current !== '__shared__') {
                try { await makeRequest({ forget: tickSubscriptionIdRef.current }, true); } catch (e) { console.error('[Deriv WS V2] Falha ao cancelar subscrição Ticks:', e); }
                if (prevActiveSymbol && multiTickSubIdsRef.current[prevActiveSymbol] === '__shared__') {
                    delete multiTickSubIdsRef.current[prevActiveSymbol];
                }
            }
        }
        // 3) Cancela subscrição anterior do bot 1m
        if (botSubscriptionIdRef.current) {
            try { await makeRequest({ forget: botSubscriptionIdRef.current }, true); } catch (e) { console.error('[Deriv WS V2] Falha ao cancelar subscrição Bot:', e); }
        }
        
        activeSubscriptionIdRef.current = null;
        botSubscriptionIdRef.current = null;
        tickSubscriptionIdRef.current = null;
        activeSymbolRef.current = symbol;
        lastSubscribedSymbolRef.current = null;

        setIsChartLoading(true);
        setChartError(null);
        setChartData([]);
        setBotCandleData([]);
        botCandleDataRef.current = [];
        setPriceTicks([]); 

        const contractsRes: any = await makeRequest({ contracts_for: symbol });
        if (contractsRes.error) {
            if (contractsRes.error.message === 'WS Closed' || contractsRes.error.code === 'NotConnected') return;
            throw new Error(contractsRes.error.message);
        }
        
        if (activeSymbolRef.current !== symbol) return;

        const available: any[] = contractsRes.contracts_for?.available || [];
        const newLimits: DurationLimits = { t: null, s: null, m: null, h: null, d: null };
        
        const parseDuration = (dStr: string): { value: number; unit: DurationUnit } | null => {
          if (!dStr) return null;
          const match = dStr.match(/^(\d+)([tsmhd])$/);
          if (!match) return null;
          return { value: parseInt(match[1], 10), unit: match[2] as DurationUnit };
        };
        
        const riseFallContracts = available.filter(
          (c: any) => c.contract_type === 'CALL' || c.contract_type === 'PUT'
        );
        
        if (riseFallContracts.length > 0) {
          for (const contract of riseFallContracts) {
            const minParsed = parseDuration(contract.min_contract_duration);
            const maxParsed = parseDuration(contract.max_contract_duration);
            
            if (minParsed && maxParsed && minParsed.unit === maxParsed.unit) {
              const unit = minParsed.unit;
              const existing = newLimits[unit];
              
              if (!existing) {
                newLimits[unit] = { min: minParsed.value, max: maxParsed.value };
              } else {
                newLimits[unit] = {
                  min: Math.min(existing.min, minParsed.value),
                  max: Math.max(existing.max, maxParsed.value),
                };
              }
            }
          }
        }
        
        if ((newLimits.s === null || newLimits.t === null) && symbol?.includes('1HZ')) {
            if (newLimits.t === null) newLimits.t = { min: 1, max: 10 };
            if (newLimits.s === null) newLimits.s = { min: 15, max: 3600 };
        }
        
        setDurationLimits(newLimits);

        if (wsRef.current?.readyState !== WebSocket.OPEN) return;

        // Carrega velas 1m para o motor Quant/Bots
        const botHistory = await getHistoricalData(symbol, 'candles', 1000, '1m');
        if (activeSymbolRef.current !== symbol) return;
        const formattedBotCandles = botHistory.filter(
            (h) => typeof h.open === 'number' && typeof h.close === 'number'
        ) as CandleData[];
        botCandleDataRef.current = formattedBotCandles;
        setBotCandleData(formattedBotCandles);
        
        const botSubRequest = { 
            ticks_history: symbol, 
            style: 'candles', 
            granularity: 60,
            subscribe: 1, 
            end: "latest", 
            count: 1, 
            adjust_start_time: 1 
        };
        const botSubResponse: any = await makeRequest(botSubRequest);
        if (botSubResponse.error && botSubResponse.error.code !== 'AlreadySubscribed') {
            if (botSubResponse.error.code === 'Timeout') {
                console.warn(`[Bot Sub] Timeout para ${symbol}. Operação pode ficar lenta.`);
            } else if (botSubResponse.error.message === 'WS Closed' || botSubResponse.error.code === 'NotConnected') {
                return;
            } else {
                throw new Error(`Bot Sub: ${botSubResponse.error.message}`);
            }
        }
        if (activeSymbolRef.current === symbol && botSubResponse.subscription?.id) {
            botSubscriptionIdRef.current = botSubResponse.subscription.id;
        }
        
        if (wsRef.current?.readyState !== WebSocket.OPEN) return;

        // Mantém stream de ticks dedicado para microestrutura/especialistas (independente do gráfico Area/Candle ou Timeframe)
        const tickHistory = await getHistoricalData(symbol, 'ticks', 240);
        if (activeSymbolRef.current !== symbol) return;
        const formattedTicks: TickData[] = tickHistory
            .filter((h) => typeof h.epoch === 'number' && typeof h.price === 'number')
            .map((h) => ({ epoch: h.epoch, price: h.price! }))
            .sort((a, b) => a.epoch - b.epoch);
        setPriceTicks(formattedTicks);

        const tickSubRes: any = await makeRequest({ ticks: symbol, subscribe: 1 });
        if (activeSymbolRef.current === symbol) {
            if (tickSubRes?.subscription?.id) {
                tickSubscriptionIdRef.current = tickSubRes.subscription.id;
            } else if (tickSubRes?.error?.code === 'AlreadySubscribed') {
                tickSubscriptionIdRef.current = '__shared__';
            }
        }

        if (activeSymbolRef.current !== symbol || wsRef.current?.readyState !== WebSocket.OPEN) return;
        lastSubscribedSymbolRef.current = symbol;

        // Carrega dados e subscrição do gráfico UI conforme timePeriod ativo
        await loadUiChartStream(symbol, timePeriodRef.current);

    } catch (error: any) {
        console.error(`[Market Data] Error for ${symbol}:`, error);
        setChartError(error.message || 'Falha ao carregar dados do mercado.');
        setIsChartLoading(false);
    }
  }, [getHistoricalData, makeRequest, loadUiChartStream]);

    const executeTrade = useCallback(async (
        contractType: string,
        stake: number,
        symbol: string,
        tradeDirection: 'rise' | 'fall',
        duration: number,
        durationUnit: DurationUnit,
        initiator: OperationInitiator,
        strategy?: string,
        extraParams?: Record<string, any>
      ): Promise<TradeResult> => {
        try {
          if (!wsRef.current || !isConnected) {
            return { success: false, message: "A conexão com a API da Deriv não está ativa." };
          }

          if (['DIGITOVER', 'DIGITUNDER', 'DIGITDIFF'].includes(contractType) && durationUnit !== 't') {
            return { success: false, message: `Contratos de Dígitos exigem duração em ticks (unit: 't'). Recebido: ${durationUnit}` };
          }

          const sanitizedStake = parseFloat(stake.toFixed(2));
          let buyResult: any = null;
          const activeCurrency = accountBalanceRef.current.currency || 'USD';

          // Se já recebemos um `proposalId` validado (ex.: Quant Strike / Auto-Arena), compramos diretamente em 1 RTT
          const prevalidatedProposalId =
            typeof extraParams?.__proposalId === 'string' && extraParams.__proposalId.trim()
              ? extraParams.__proposalId.trim()
              : null;
          const prevalidatedAskPrice =
            Number.isFinite(Number(extraParams?.__askPrice)) && Number(extraParams?.__askPrice) > 0
              ? Number(extraParams?.__askPrice)
              : sanitizedStake;

          const cleanExtraParams: Record<string, any> = {};
          if (extraParams) {
            for (const [k, v] of Object.entries(extraParams)) {
              if (!k.startsWith('__')) cleanExtraParams[k] = v;
            }
          }

          if (prevalidatedProposalId) {
            const directPropBuy: any = await makeRequest({
              buy: prevalidatedProposalId,
              price: prevalidatedAskPrice,
            });
            if (!directPropBuy?.error && directPropBuy?.buy?.contract_id) {
              buyResult = directPropBuy.buy;
            } else if (directPropBuy?.error) {
              const errCode = String(directPropBuy.error.code || '');
              const fatalCodes = new Set([
                'InsufficientBalance',
                'MarketIsClosed',
                'RateLimit',
                'AuthorizationRequired',
                'DisabledClient',
              ]);
              if (fatalCodes.has(errCode)) {
                throw new Error(directPropBuy.error.message);
              }
              // Se a cotação expirou (ex.: ContractBuyValidationError / PriceMoved), segue para nova proposal limpa
            }
          }

          if (!buyResult) {
            let proposalPayload: any = { 
                "proposal": 1,
                "amount": sanitizedStake,
                "basis": "stake",
                "contract_type": contractType,
                "currency": activeCurrency,
                "underlying_symbol": symbol,
                ...cleanExtraParams
            };

            if (contractType === 'ACCU') {
                proposalPayload.growth_rate = 0.03;
            } else if (contractType.startsWith('MULT')) {
                const defaultMult = symbol.startsWith('frx') ? 40 : 40;
                proposalPayload.multiplier = cleanExtraParams?.multiplier || defaultMult;
            } else {
                proposalPayload.duration = Math.round(duration);
                proposalPayload.duration_unit = durationUnit;
            }

            let proposalResponse: any = await makeRequest(proposalPayload);
            if (
              proposalResponse?.error &&
              /underlying_symbol|InputValidationFailed/i.test(
                `${proposalResponse.error.code || ''} ${proposalResponse.error.message || ''}`
              )
            ) {
              const { underlying_symbol: _u, ...fallbackPayload } = proposalPayload;
              proposalResponse = await makeRequest({ ...fallbackPayload, symbol });
            }
            if (proposalResponse.error) throw new Error(proposalResponse.error.message);

            const proposal = proposalResponse.proposal;
            if (!proposal || !proposal.id) {
              throw new Error("Falha ao obter uma proposta de negociação da API.");
            }
            
            const buyResponse: any = await makeRequest({ "buy": proposal.id, "price": proposal.ask_price });
            if(buyResponse.error) throw new Error(buyResponse.error.message);
            buyResult = buyResponse.buy;
          }
          
          const contractId = buyResult.contract_id;
          if (!contractId) {
            throw new Error("Falha na compra do contrato, ID não retornado.");
          }
          
          recentlyCreatedContractsRef.current.add(contractId);
          setTimeout(() => {
              recentlyCreatedContractsRef.current.delete(contractId);
          }, 5000);

          const symbolTicks = multiAssetTicksRef.current[symbol];
          const currentPriceTicks = priceTicksRef.current;
          const latestSymbolTick =
            symbolTicks && symbolTicks.length > 0
              ? symbolTicks[symbolTicks.length - 1].price
              : currentPriceTicks.length > 0
                ? currentPriceTicks[currentPriceTicks.length - 1].price
                : 0;
          const entryPrice = buyResult.entry_tick_display_value 
            ? parseFloat(buyResult.entry_tick_display_value) 
            : (buyResult.entry_spot_display_value ? parseFloat(buyResult.entry_spot_display_value) : latestSymbolTick);

          const isSellable = durationUnit !== 't' || contractType === 'ACCU' || contractType.startsWith('MULT');
          
          const durationInSeconds = getDurationInSeconds(Math.round(duration), durationUnit, symbol);
          const purchaseTimeMs = (buyResult.purchase_time || Math.floor(Date.now() / 1000)) * 1000;
          const expirationTimeMs = purchaseTimeMs + durationInSeconds * 1000;

          const newOperation: Operation = {
              id: buyResult.contract_id,
              asset: symbol,
              direction: tradeDirection,
              stake: sanitizedStake,
              status: 'pending',
              timestamp: new Date(purchaseTimeMs).toISOString(),
              duration: Math.round(duration),
              durationUnit: durationUnit,
              initiator,
              strategy,
              entryPrice: entryPrice,
              isSellable,
              expirationTime: (contractType === 'ACCU' || contractType.startsWith('MULT')) ? undefined : expirationTimeMs,
              contractType
          };
          setAndPersistOperationsLog(prevLog => [newOperation, ...prevLog]);

          const entryTime = buyResult.purchase_time;
          
          addTradeAnnotation({
              contractId: String(buyResult.contract_id),
              entryTime: entryTime,
              entryPrice: entryPrice,
              direction: tradeDirection,
              status: 'pending',
              stake: sanitizedStake,
              symbol,
              expirationTime: (contractType === 'ACCU' || contractType.startsWith('MULT')) ? undefined : expirationTimeMs,
              contractType: contractType === 'ACCU' ? 'accumulator' : (contractType.startsWith('MULT') ? 'multiplier' : 'option')
          });

          return {
            success: true,
            message: `Ordem executada.`,
            contractId: buyResult.contract_id,
            entryPrice,
          };
        } catch (error) {
           console.error("[Deriv Hook] Erro na execução:", error);
           const message = error instanceof Error ? error.message : "Um erro desconhecido.";
           return { success: false, message };
        }
      }, [isConnected, makeRequest, addTradeAnnotation, setAndPersistOperationsLog]);

  const sellContract = useCallback(async (contractId: number): Promise<TradeResult> => {
    if (!wsRef.current || !isConnected) {
        return { success: false, message: "A conexão não está ativa." };
    }

    const contract = (operationsLogRef.current as Operation[]).find(op => op.id === contractId);
    if (contract && contract.expirationTime) {
      const remainingTime = contract.expirationTime - Date.now();
      if (remainingTime < 1000) { 
        return { success: false, message: `Contrato #${contractId} bloqueado para venda.` };
      }
    }

    try {
        // Deriv WS API exige `price: 0` para venda a mercado (scalp / saída antecipada)
        const sellResponse: any = await makeRequest({ "sell": contractId, "price": 0 });
        if (sellResponse.error) throw new Error(sellResponse.error.message);
        const soldFor = Number(sellResponse.sell?.sold_for);
        return {
          success: true,
          message: Number.isFinite(soldFor)
            ? `Contrato vendido no scalp por $${soldFor.toFixed(2)}.`
            : `Venda antecipada (scalp) executada.`,
          contractId,
        };
    } catch (error: any) {
        console.error("[Deriv Hook V2] Erro ao vender contrato:", error);
        return { success: false, message: error.message };
    }
  }, [isConnected, makeRequest]);
  
  const startConnectionMonitor = useCallback(() => {
    if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
    pingIntervalRef.current = setInterval(() => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
            try {
                wsRef.current.send(JSON.stringify({ ping: 1 }));
            } catch (error) {
                console.error('[Ping] Failed:', error);
            }
        }
    }, 20000);
  }, []);
  
  useEffect(() => {
      try {
          const storedDemoToken = localStorage.getItem(DERIV_DEMO_TOKEN_KEY);
          const storedRealToken = localStorage.getItem(DERIV_REAL_TOKEN_KEY);
          const storedAccountType = localStorage.getItem(DERIV_ACCOUNT_TYPE_KEY) as AccountType | null;
          const storedLog = localStorage.getItem(DERIV_V2_LOG_KEY);
          if (storedDemoToken) setDemoToken(storedDemoToken);
          if (storedRealToken) setRealToken(storedRealToken);
          if (storedAccountType) setAccountTypeState(storedAccountType);
          if (storedLog) {
              const parsedLog = JSON.parse(storedLog);
              if (Array.isArray(parsedLog)) {
                  setAndPersistOperationsLog(parsedLog.filter((op: any) => op && op.id));
              }
          }
      } catch (e) {
          console.error("Failed to access localStorage in V2:", e);
      } finally {
          fetch('/api/deriv/ws-session', { cache: 'no-store' })
            .then((res) => (res.ok ? res.json() : null))
            .then((status) => {
              if (status && typeof status === 'object') {
                setServerDerivSecrets(status);
              }
            })
            .catch(() => undefined)
            .finally(() => {
              setIsLoading(false);
            });
      }
  }, [setAndPersistOperationsLog]);

  useEffect(() => {
    const canUseServerSecret = !activeToken && hasServerSecretForAccount;
    if ((!activeToken && !canUseServerSecret) || isLoading) {
      if (wsRef.current) wsRef.current.close();
      return;
    }

    let isCancelled = false;
    allowAutoReconnectRef.current = true;
    setTokenSource(activeToken ? 'local' : 'secrets');
    
    const connect = async () => {
        setIsConnecting(true);
        addEvent(
          activeToken
            ? 'Iniciando conexão Deriv (token local)...'
            : 'Iniciando conexão via DERIV_API_KEY (Secrets do servidor)...',
          'info'
        );
        setConnectionError(null);
        setIsAssetsLoading(true);

        const accountId = ACCOUNT_IDS[accountType];
        let otpResult: {
          success: boolean;
          url?: string;
          error?: string;
          resolvedAccountId?: string;
          authMode?: 'otp' | 'classic';
        };
        try {
          const resp = await fetch('/api/deriv/ws-session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              token: activeToken ? activeToken.trim() : '',
              accountId,
              accountType,
            }),
            cache: 'no-store',
          });
          otpResult = await resp.json();
        } catch (err) {
          otpResult = {
            success: false,
            error: err instanceof Error ? err.message : 'Falha de rede ao obter URL segura (OTP).',
          };
        }
        
        if (isCancelled) return;

        if (!otpResult.success || !otpResult.url) {
            const errMsg = otpResult.error || 'Falha ao obter URL segura (OTP).';
            setConnectionError(errMsg);
            addEvent(errMsg, 'error');
            setIsConnecting(false);
            setIsConnected(false);
            setIsAssetsLoading(false);
            return;
        }
      
        if (wsRef.current) {
            wsRef.current.onclose = null;
            wsRef.current.close();
            wsRef.current = null;
        }
    
        const ws = new WebSocket(otpResult.url);
        wsRef.current = ws;
        
        ws.onmessage = (event) => {
            try {
                const response = JSON.parse(event.data);
                if (response.msg_type === 'ping' || response.pong) return;
                
                const reqId = response.req_id;
                if (reqId && promisesRef.current.has(String(reqId))) {
                    const promise = promisesRef.current.get(String(reqId));
                    if (promise) {
                        if (response.error) {
                            promise.resolve(response); 
                        } else {
                            promise.resolve(response);
                        }
                        promisesRef.current.delete(String(reqId));
                    }
                    return;
                }

                if (response.error && response.error.message) {
                    if (response.error.code !== 'AlreadySubscribed') {
                        setRawErrorCode(response.error.code || 'UNKNOWN');
                        addEvent(`Erro: ${response.error.message}`, 'error');
                    }
                    return;
                }

                switch (response.msg_type) {
                    case 'balance':
                        setAccountBalance({ balance: response.balance.balance, currency: response.balance.currency, loading: false });
                        break;
                    case 'proposal_open_contract':
                        const contract = response.proposal_open_contract;
                        if (!contract || !contract.contract_id) return;

                        // Atualiza telemetria em tempo real via push global (elimina polling excessivo de Auto-Scalp)
                        {
                            const cid = Number(contract.contract_id);
                            const isSoldPush = Boolean(contract.is_sold === 1 || contract.is_settled === 1 || contract.status === 'won' || contract.status === 'lost');
                            const pushProfit = contract.profit !== undefined && contract.profit !== null && Number.isFinite(Number(contract.profit))
                                ? Number(contract.profit)
                                : null;
                            const pushStatus: 'open' | 'won' | 'lost' =
                                contract.status === 'won' || (isSoldPush && pushProfit !== null && pushProfit >= 0)
                                    ? 'won'
                                    : contract.status === 'lost' || (isSoldPush && pushProfit !== null && pushProfit < 0)
                                        ? 'lost'
                                        : 'open';
                            if (Number.isFinite(cid) && cid > 0) {
                                setLiveContractSnapshots(prev => {
                                    if (isSoldPush) {
                                        if (!(cid in prev)) return prev;
                                        const next = { ...prev };
                                        delete next[cid];
                                        return next;
                                    }
                                    return {
                                        ...prev,
                                        [cid]: {
                                            contractId: cid,
                                            isSold: false,
                                            status: pushStatus,
                                            profit: pushProfit,
                                            isValidToSell: Boolean(contract.is_valid_to_sell),
                                            bidPrice: contract.bid_price !== undefined && Number.isFinite(Number(contract.bid_price)) ? Number(contract.bid_price) : null,
                                            buyPrice: contract.buy_price !== undefined && Number.isFinite(Number(contract.buy_price)) ? Number(contract.buy_price) : null,
                                            payout: contract.payout !== undefined && Number.isFinite(Number(contract.payout)) ? Number(contract.payout) : null,
                                            currentSpot: contract.current_spot !== undefined && Number.isFinite(Number(contract.current_spot)) ? Number(contract.current_spot) : null,
                                            dateExpiry: contract.date_expiry !== undefined && Number.isFinite(Number(contract.date_expiry)) ? Number(contract.date_expiry) : null,
                                            contractType: typeof contract.contract_type === 'string' ? contract.contract_type : null,
                                            entrySpot: contract.entry_spot !== undefined && Number.isFinite(Number(contract.entry_spot)) ? Number(contract.entry_spot) : null,
                                            exitSpot: null,
                                            updatedAt: Date.now(),
                                        },
                                    };
                                });
                            }
                        }

                        setAndPersistOperationsLog(prevLog => {
                            const existingOpIndex = prevLog.findIndex(op => op.id === contract.contract_id);
                            const isSold = contract.is_sold === 1;
                            
                            if (existingOpIndex !== -1) {
                                const updatedLog = [...prevLog];
                                const op = updatedLog[existingOpIndex];
                                const rawEntrySpot =
                                    contract.entry_tick_display_value !== undefined && Number.isFinite(Number(contract.entry_tick_display_value))
                                        ? parseFloat(contract.entry_tick_display_value)
                                        : contract.entry_tick !== undefined && Number.isFinite(Number(contract.entry_tick))
                                            ? Number(contract.entry_tick)
                                            : contract.entry_spot !== undefined && Number.isFinite(Number(contract.entry_spot))
                                                ? Number(contract.entry_spot)
                                                : null;
                                const resolvedEntryPrice =
                                    rawEntrySpot !== null && rawEntrySpot > 0 ? rawEntrySpot : op.entryPrice;

                                if (op.status === 'pending' || op.resolvedBy === 'timeout') {
                                    if (isSold) {
                                        const numericProfit = Number.isFinite(Number(contract.profit)) ? Number(contract.profit) : 0;
                                        const newStatus = numericProfit >= 0 ? 'won' : 'lost';
                                        const rawExitSpot =
                                            contract.exit_tick_display_value !== undefined && Number.isFinite(Number(contract.exit_tick_display_value))
                                                ? parseFloat(contract.exit_tick_display_value)
                                                : contract.exit_tick !== undefined && Number.isFinite(Number(contract.exit_tick))
                                                    ? Number(contract.exit_tick)
                                                    : contract.sell_spot !== undefined && Number.isFinite(Number(contract.sell_spot))
                                                        ? parseFloat(contract.sell_spot)
                                                        : contract.current_spot !== undefined && Number.isFinite(Number(contract.current_spot))
                                                            ? Number(contract.current_spot)
                                                            : undefined;
                                        const exitPrice = rawExitSpot !== undefined && rawExitSpot > 0 ? rawExitSpot : op.exitPrice;
                                        const exitTimeEpoch = contract.sell_time || contract.exit_tick_time;
                                        const sellTimeStr = exitTimeEpoch ? new Date(exitTimeEpoch * 1000).toISOString() : new Date().toISOString();
                                        
                                        setTimeout(() => {
                                            updateTradeAnnotation(String(contract.contract_id), { 
                                                status: newStatus, 
                                                profit: numericProfit, 
                                                entryPrice: resolvedEntryPrice,
                                                exitPrice, 
                                                exitTime: exitTimeEpoch 
                                            });
                                            
                                            setToastQueue(prev => [...prev, { 
                                                title: `Posição Fechada`, 
                                                description: `P&L: ${numericProfit.toFixed(2)}`, 
                                                variant: newStatus === 'won' ? 'default' : 'destructive' 
                                            }]);

                                            if (wsRef.current?.readyState === WebSocket.OPEN) {
                                                wsRef.current.send(JSON.stringify({"balance": 1}));
                                            }
                                        }, 0);
                                        
                                        updatedLog[existingOpIndex] = { ...op, entryPrice: resolvedEntryPrice, status: newStatus, result: numericProfit, exitPrice, exitTimestamp: sellTimeStr, resolvedBy: 'api' };
                                        return updatedLog;
                                    } else if (rawEntrySpot !== null && rawEntrySpot > 0 && rawEntrySpot !== op.entryPrice) {
                                        updatedLog[existingOpIndex] = { ...op, entryPrice: rawEntrySpot };
                                        return updatedLog;
                                    }
                                }
                                return prevLog;
                            } else {
                                if (recentlyCreatedContractsRef.current.has(contract.contract_id)) return prevLog;
                                
                                const direction = (contract.contract_type || '').includes('CALL') || (contract.contract_type || '').includes('MULTUP') ? 'rise' : 'fall';
                                const purchaseTime = contract.purchase_time || Math.floor(Date.now() / 1000);
                                const numericProfit = Number.isFinite(Number(contract.profit)) ? Number(contract.profit) : 0;
                                const numericStake = Number.isFinite(Number(contract.buy_price)) ? Number(contract.buy_price) : 0;
                                const parsedEntrySpot =
                                    contract.entry_spot !== undefined && Number.isFinite(Number(contract.entry_spot))
                                        ? Number(contract.entry_spot)
                                        : contract.entry_tick !== undefined && Number.isFinite(Number(contract.entry_tick))
                                            ? Number(contract.entry_tick)
                                            : undefined;
                                const parsedExitSpot =
                                    contract.exit_tick_display_value !== undefined && Number.isFinite(Number(contract.exit_tick_display_value))
                                        ? parseFloat(contract.exit_tick_display_value)
                                        : contract.exit_tick !== undefined && Number.isFinite(Number(contract.exit_tick))
                                            ? Number(contract.exit_tick)
                                            : contract.sell_spot !== undefined && Number.isFinite(Number(contract.sell_spot))
                                                ? parseFloat(contract.sell_spot)
                                                : contract.current_spot !== undefined && Number.isFinite(Number(contract.current_spot))
                                                    ? Number(contract.current_spot)
                                                    : undefined;
                                
                                const newOp: Operation = {
                                    id: contract.contract_id, 
                                    asset: contract.underlying_symbol || contract.symbol || 'N/A', 
                                    direction, 
                                    stake: numericStake,
                                    status: isSold ? (numericProfit >= 0 ? 'won' : 'lost') : 'pending', 
                                    timestamp: new Date(purchaseTime * 1000).toISOString(), 
                                    duration: 0, 
                                    durationUnit: 's', 
                                    initiator: 'Manual',
                                    entryPrice: parsedEntrySpot,
                                    exitPrice: isSold ? parsedExitSpot : undefined,
                                    result: isSold ? numericProfit : undefined,
                                    contractType: contract.contract_type
                                };
                                
                                if (isSold) {
                                    const exitEpoch = contract.sell_time || contract.exit_tick_time;
                                    const exitPrice = parsedExitSpot ?? 0;
                                    
                                    setTimeout(() => {
                                        addTradeAnnotation({
                                            contractId: String(contract.contract_id),
                                            entryTime: purchaseTime,
                                            entryPrice: parsedEntrySpot ?? 0,
                                            direction,
                                            status: contract.profit >= 0 ? 'won' : 'lost',
                                            stake: contract.buy_price || 0,
                                            symbol: contract.underlying_symbol || contract.symbol || 'N/A',
                                            exitTime: exitEpoch,
                                            exitPrice: exitPrice,
                                            profit: contract.profit,
                                            contractType: (contract.contract_type || '').startsWith('ACCU') ? 'accumulator' : ((contract.contract_type || '').startsWith('MULT') ? 'multiplier' : 'option')
                                        });
                                    }, 0);
                                }

                                return [newOp, ...prevLog];
                            }
                        });
                        break;
                    case 'tick':
                        if (response.tick?.symbol) {
                            const tick = response.tick;
                            const newTick = { epoch: tick.epoch, price: Number(tick.quote) };
                            if (tick.symbol === activeSymbolRef.current) {
                                setPriceTicks(prev => {
                                    const last = prev[prev.length - 1];
                                    if (last && newTick.epoch < last.epoch) return prev;
                                    if (last && newTick.epoch === last.epoch && newTick.price === last.price) return prev;
                                    // Descontinuidade temporal (>45s): descarta cauda obsoleta para evitar falso salto de volatilidade
                                    if (last && newTick.epoch - last.epoch > 45) {
                                        return [newTick];
                                    }
                                    const newTicks = [...prev, newTick];
                                    return newTicks.length > MAX_DATA_POINTS ? newTicks.slice(1) : newTicks;
                                });
                                // Mantém a vela em formação viva em tempo real mesmo se o push ohlc atrasar
                                const gran = activeChartGranularityRef.current || 60;
                                setChartData(prev => {
                                    if (prev.length === 0) return prev;
                                    const last = prev[prev.length - 1];
                                    if (!isCandle(last)) return prev;
                                    const bucketEpoch = Math.floor(newTick.epoch / gran) * gran;
                                    if (bucketEpoch < last.epoch) return prev;
                                    if (bucketEpoch === last.epoch) {
                                        const updated: CandleData = {
                                            ...last,
                                            high: Math.max(last.high, newTick.price),
                                            low: Math.min(last.low, newTick.price),
                                            close: newTick.price,
                                            volume: (last.volume || 0) + 1,
                                        };
                                        const next = prev.slice(0, -1);
                                        next.push(updated);
                                        return next;
                                    }
                                    const opened: CandleData = {
                                        epoch: bucketEpoch,
                                        open: newTick.price,
                                        high: newTick.price,
                                        low: newTick.price,
                                        close: newTick.price,
                                        volume: 1,
                                    };
                                    return addDataPoint(prev, opened);
                                });
                                setDataVersion(v => v + 1);
                            }
                            if (watchedTickSymbolsRef.current.includes(tick.symbol)) {
                                setMultiAssetTicks(prev => {
                                    const curr = prev[tick.symbol] || [];
                                    const last = curr[curr.length - 1];
                                    if (last && newTick.epoch < last.epoch) {
                                        return prev;
                                    }
                                    if (last && last.epoch === newTick.epoch && last.price === newTick.price) {
                                        return prev;
                                    }
                                    // Descontinuidade temporal (>45s): reinicia segmento contíguo em vez de colar preço de minutos atrás
                                    if (last && newTick.epoch - last.epoch > 45) {
                                        return {
                                            ...prev,
                                            [tick.symbol]: [newTick],
                                        };
                                    }
                                    const next = [...curr, newTick];
                                    return {
                                        ...prev,
                                        [tick.symbol]: next.length > 240 ? next.slice(next.length - 240) : next,
                                    };
                                });
                            }
                        }
                        break;
                    case 'ohlc':
                    case 'candles':
                        const candleData = response.ohlc || (response.candles && response.candles[0]);
                        if (candleData) {
                            const newCandle: CandleData = {
                                epoch: Number(candleData.open_time || candleData.epoch),
                                open: parseFloat(candleData.open),
                                high: parseFloat(candleData.high),
                                low: parseFloat(candleData.low),
                                close: parseFloat(candleData.close),
                                volume: candleData.tick_count || 1,
                            };
                            const subId = response.subscription?.id;
                            const incomingGranularity = Number(candleData.granularity || 0);
                            
                            if (candleData.symbol === activeSymbolRef.current) {
                                if (subId && subId === botSubscriptionIdRef.current) {
                                    setBotCandleData(prev => {
                                        const next = addDataPoint(prev, newCandle) as CandleData[];
                                        botCandleDataRef.current = next;
                                        return next;
                                    });
                                }
                                const matchesUiSub =
                                    (subId && subId === activeSubscriptionIdRef.current) ||
                                    (activeSubscriptionIdRef.current === '__shared_bot__' && subId === botSubscriptionIdRef.current) ||
                                    (incomingGranularity > 0 && incomingGranularity === activeChartGranularityRef.current);
                                if (matchesUiSub) {
                                    setChartData(prev => addDataPoint(prev, newCandle));
                                }
                                setDataVersion(v => v + 1);
                            }

                            const matchedSymbol = Object.entries(multiSubscriptionIdsRef.current)
                                .find(([, id]) => id === subId)?.[0];
                            if (matchedSymbol) {
                                setMultiAssetCandles(prev => ({
                                    ...prev,
                                    [matchedSymbol]: addDataPoint(prev[matchedSymbol] || [], newCandle) as CandleData[]
                                }));
                            }
                        }
                        break;
                }
            } catch (e) { console.error('[Deriv WS] Parse error:', e); }
        };
    
        ws.onopen = async () => {
          if (isCancelled || wsRef.current !== ws) {
            try { ws.close(); } catch { /* ignore */ }
            return;
          }
          try {
              reconnectInProgressRef.current = false;
              if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
              
              if (otpResult.authMode === 'classic' && activeToken && activeToken.trim()) {
                const authRes: any = await makeRequest({ "authorize": activeToken.trim() });
                if (authRes.error) {
                  throw new Error(authRes.error.message || 'Falha ao autorizar token Deriv clássico.');
                }
                const loginid = authRes.authorize?.loginid ? ` (${authRes.authorize.loginid})` : '';
                addEvent(`Conexão estabelecida e autenticada via WebSocket v3${loginid}.`, 'success');
              } else {
                const accLabel = otpResult.resolvedAccountId ? ` [${otpResult.resolvedAccountId}]` : '';
                addEvent(
                  activeToken
                    ? `Conexão estabelecida e autenticada via OTP v3${accLabel}.`
                    : `Conexão estabelecida e autenticada via OTP (Secrets do Servidor)${accLabel}.`,
                  'success'
                );
              }

              setIsConnected(true);
              setIsConnecting(false);
              setConnectionError(null);
              
              ws.send(JSON.stringify({ "proposal_open_contract": 1, "subscribe": 1 }));
              ws.send(JSON.stringify({ "balance": 1, "subscribe": 1 }));
              
              startConnectionMonitor();
              
              try {
                  const assetsRes: any = await makeRequest({ active_symbols: 'full' });
                  if (assetsRes.error) throw new Error(assetsRes.error.message);
                  
                  const groupedAssets: { [key: string]: Asset[] } = {};
                  assetsRes.active_symbols.forEach((symbol: any) => {
                      const marketKey = (symbol.market === 'synthetic_index' && symbol.submarket === 'basket_index') ? 'basket_index' : symbol.market;
                      const groupName = marketNameMapping[marketKey] || 'Outros';
                      if (!groupedAssets[groupName]) groupedAssets[groupName] = [];
                      
                      groupedAssets[groupName].push({
                          value: symbol.underlying_symbol || symbol.symbol, 
                          label: symbol.underlying_symbol_name || symbol.display_name, 
                          marketIsOpen: symbol.exchange_is_open === 1,
                          submarket: symbol.submarket, 
                          market: marketKey, 
                          minDuration: symbol.min_contract_duration ?? '5t', 
                          pip: symbol.pip_size || symbol.pip || 2
                      });
                  });
                  
                  setAssetGroups(Object.keys(groupedAssets)
                      .map(label => ({ label, options: groupedAssets[label].sort((a, b) => a.label.localeCompare(b.label)) }))
                      .sort((a, b) => a.label.localeCompare(b.label)));
                  setIsAssetsLoading(false);
              } catch (assetErr: any) {
                  console.error("Falha parcial ao buscar lista de ativos, mas conexão permanece ativa:", assetErr);
                  setIsAssetsLoading(false);
              }
      
          } catch (error: any) {
              console.error("[Deriv WS V2] Erro na abertura/autorização WebSocket:", error);
              addEvent(`Falha na autorização: ${error.message}`, 'error');
              setConnectionError(error.message);
              setIsConnected(false); setIsConnecting(false);
          }
      };
    
        ws.onclose = (event) => {
          if (isCancelled || wsRef.current !== ws || reconnectInProgressRef.current) return;
          if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
          promisesRef.current.forEach((p) => p.reject(new Error("WS Closed")));
          promisesRef.current.clear();
          if (!event.wasClean && allowAutoReconnectRef.current) {
            reconnectInProgressRef.current = true;
            addEvent('Conexão perdida. Tentando reconectar...', 'warning');
            if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
            reconnectTimeoutRef.current = setTimeout(() => {
                reconnectInProgressRef.current = false;
                setTriggerReconnect(c => c + 1);
            }, 3000);
          }
          setIsConnected(false); setIsConnecting(false);
          setAccountBalance({ balance: null, currency: null, loading: false });
          wsRef.current = null;
          multiSubscriptionIdsRef.current = {};
          multiTickSubIdsRef.current = {};
        };
        ws.onerror = (error) => {
          console.error('[Deriv WS V2] WebSocket error:', error);
        };
    };

    connect();
  
    return () => {
      isCancelled = true;
      allowAutoReconnectRef.current = false;
      if (wsRef.current) { wsRef.current.onclose = null; wsRef.current.close(); wsRef.current = null; }
      if (pingIntervalRef.current) clearInterval(pingIntervalRef.current);
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
      reconnectInProgressRef.current = false;
      multiSubscriptionIdsRef.current = {};
      multiTickSubIdsRef.current = {};
    };
  }, [activeToken, hasServerSecretForAccount, isLoading, triggerReconnect, addEvent, accountType, makeRequest, startConnectionMonitor, setAndPersistOperationsLog, updateTradeAnnotation, addTradeAnnotation]);

  
  useEffect(() => {
    if (isConnected && activeSymbol && !isConnecting) subscribeToStreams(activeSymbol);
  }, [isConnected, isConnecting, activeSymbol, subscribeToStreams]);

  useEffect(() => {
    if (
      isConnected &&
      !isConnecting &&
      activeSymbol &&
      lastSubscribedSymbolRef.current === activeSymbol
    ) {
      loadUiChartStream(activeSymbol, timePeriod);
    }
  }, [isConnected, isConnecting, activeSymbol, timePeriod, loadUiChartStream]);

  useEffect(() => {
    if (isConnected) subscribeToWatchedSymbols(watchedSymbols);
  }, [isConnected, watchedSymbols, subscribeToWatchedSymbols]);

  useEffect(() => {
    if (isConnected && watchedTickSymbols.length > 0) subscribeToWatchedTickSymbols(watchedTickSymbols);
  }, [isConnected, watchedTickSymbols, subscribeToWatchedTickSymbols]);

  const maskedToken = useMemo(
    () => (activeToken ? `${activeToken.substring(0, 8)}...` : hasServerSecretForAccount ? 'Secrets (Servidor)' : null),
    [activeToken, hasServerSecretForAccount]
  );

  const contextValue: DerivApiContextTypeV2 = useMemo(() => ({
    ws: wsRef.current, isConnected, isConnecting, connectionError, demoToken, realToken, activeToken,
    accountType, setAccountType: (type: AccountType) => { try { localStorage.setItem(DERIV_ACCOUNT_TYPE_KEY, type); setAccountTypeState(type); setTriggerReconnect(c => c + 1); } catch (e) { console.error("Failed to save account type to localStorage:", e); } },
    setTokens: (t: { demo?: string; real?: string }) => {
      try {
        if (t.demo !== undefined) {
          const cleanDemo = t.demo.trim();
          if (cleanDemo) {
            localStorage.setItem(DERIV_DEMO_TOKEN_KEY, cleanDemo);
            setDemoToken(cleanDemo);
          } else {
            localStorage.removeItem(DERIV_DEMO_TOKEN_KEY);
            setDemoToken(null);
          }
        }
        if (t.real !== undefined) {
          const cleanReal = t.real.trim();
          if (cleanReal) {
            localStorage.setItem(DERIV_REAL_TOKEN_KEY, cleanReal);
            setRealToken(cleanReal);
          } else {
            localStorage.removeItem(DERIV_REAL_TOKEN_KEY);
            setRealToken(null);
          }
        }
        setTriggerReconnect(c => c + 1);
      } catch (e) {
        console.error("Failed to save tokens to localStorage:", e);
      }
    },
    disconnect: (type: AccountType) => {
      try {
        if (type === 'demo') {
          localStorage.removeItem(DERIV_DEMO_TOKEN_KEY);
          setDemoToken(null);
        } else {
          localStorage.removeItem(DERIV_REAL_TOKEN_KEY);
          setRealToken(null);
        }
        setTriggerReconnect(c => c + 1);
      } catch (e) {
        console.error("Failed to remove token from localStorage:", e);
      }
    },
    reconnect: async () => { setTriggerReconnect(c => c + 1); return true; },
    accountBalance, operationsLog, assetGroups, isAssetsLoading, activeSymbol, setActiveSymbol: (s: string | null) => { setActiveSymbol(s); activeSymbolRef.current = s; }, 
    chartData, botCandleData, priceTicks, isChartLoading, chartError, chartType, setChartType, 
    timePeriod, setTimePeriod, dataVersion, executeTrade, sellContract, getHistoricalData, 
    clearActiveContracts: () => { setAndPersistOperationsLog([]); setTradeAnnotations([]); }, tradeAnnotations, durationLimits,
    connectionEvents, rawErrorCode, tokenSource, maskedToken, appId: DERIV_APP_ID, hookVersion: 'v2.5.0-otp',
    watchedSymbols, setWatchedSymbols, multiAssetCandles,
    watchedTickSymbols, setWatchedTickSymbols, multiAssetTicks,
    makeRequest, getContractsFor, getProposal, liveContractSnapshots, getContractSnapshot
  }), [isConnected, isConnecting, connectionError, demoToken, realToken, activeToken, accountType, accountBalance, operationsLog, assetGroups, isAssetsLoading, activeSymbol, chartData, botCandleData, priceTicks, isChartLoading, chartError, chartType, setChartType, timePeriod, setTimePeriod, dataVersion, executeTrade, sellContract, getHistoricalData, setAndPersistOperationsLog, tradeAnnotations, durationLimits, connectionEvents, rawErrorCode, tokenSource, maskedToken, watchedSymbols, multiAssetCandles, watchedTickSymbols, setWatchedTickSymbols, multiAssetTicks, makeRequest, getContractsFor, getProposal, liveContractSnapshots, getContractSnapshot]);

  return contextValue;
}

export function DerivApiProviderV2({ children }: { children: ReactNode }) {
    const contextValue = useDerivApiV2State();
    return (
        <DerivApiContextV2.Provider value={contextValue}>
            {children}
        </DerivApiContextV2.Provider>
    );
}

export function useDerivApiV2() {
  const context = useContext(DerivApiContextV2);
  if (context === undefined) {
    throw new Error('useDerivApiV2 must be used within a DerivApiProviderV2');
  }
  return context;
}

