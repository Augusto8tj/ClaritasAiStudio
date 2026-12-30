// /src/services/omni-v10-deriv-bridge.ts
// Ponte nativa Deriv.com WebSocket para o Apex Omni-Desk v10:
// 1. Caçador Multi-Ativos OOS: baixa velas M1 reais de 16 ativos da Deriv via WS público
//    e executa validação Walk-Forward OOS (Kalman + Hurst + Entropia + Break-Even 1R + Trailing).
// 2. Feed em Tempo Real (ticks + velas M1 reais da Deriv) sem precisar de Python/MT5.
// 3. Execução nativa de Deriv Multipliers (MULTUP / MULTDOWN) com limit_order (SL/TP),
//    contract_update (Break-Even / Trailing) e sell (Kill Switch / HWM Lock) reaproveitando
//    as credenciais já configuradas no Claritas (deriv-connection-helper).
'use client';

import {
  authorizeDerivSocketIfNeeded,
  getCachedDerivServerSecrets,
  hasDerivServerSecret,
  resolveUnifiedDerivWsUrl,
  type DerivAccountType,
} from '@/features/trading/services/deriv-connection-helper';
import {
  generateFallbackSeedCandles,
  OMNI_V10_ASSET_UNIVERSE,
  OMNI_V10_TIMEFRAMES,
  OMNI_V10_TIMEFRAME_SECONDS,
  resolveOmniV10AssetSpec,
  runWalkForwardOosValidation,
} from '@/engines/omni-v10-quant-engine';
import type {
  DerivActiveSymbolItem,
  HunterAssetScanResult,
  HunterCatalogAvailability,
  OmniV10AssetClass,
  OmniV10AssetSpec,
  OmniV10ConnectionState,
  OmniV10DataSource,
  OmniV10ExecutionMode,
  OmniV10RiskConfig,
  OmniV10Side,
  OmniV10Tick,
  OmniV10Timeframe,
  RealCostStore,
} from '@/types/omni-desk-v10';

export function isBrokerExecutionMode(mode: OmniV10ExecutionMode): boolean {
  return (
    mode === 'DERIV_API_DEMO' ||
    mode === 'DERIV_API_REAL_PILOT' ||
    mode === 'DERIV_API_REAL'
  );
}

export function isRealAccountMode(mode: OmniV10ExecutionMode): boolean {
  return mode === 'DERIV_API_REAL_PILOT' || mode === 'DERIV_API_REAL';
}

/** Endpoint público oficial da Deriv Options API v1 (o legado ws.derivws.com?app_id=1089 retorna HTTP 530). */
export const PUBLIC_DERIV_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

/** Builders puros e testáveis alinhados ao contrato real da Deriv Options API v1. */
export function buildDerivActiveSymbolsRequest(): { active_symbols: 'brief' } {
  return { active_symbols: 'brief' };
}

export function buildDerivContractsForRequest(symbol: string): { contracts_for: string } {
  return { contracts_for: symbol };
}

/** Retorna true somente quando há lista real não-vazia de multiplicadores carregados via contracts_for. */
export function hasValidLiveMultipliers(
  multipliers?: readonly number[] | null
): multipliers is readonly number[] {
  return (
    Array.isArray(multipliers) &&
    multipliers.length > 0 &&
    multipliers.some((m) => Number.isFinite(m) && m > 0)
  );
}

export interface SingleFlightContractSellGuard {
  tryClaim: (contractId: number) => boolean;
  markSold: (contractId: number) => void;
  releaseOnFailure: (contractId: number) => void;
  hasPendingOrSold: (contractId: number) => boolean;
  clear: () => void;
}

/**
 * Guarda atômica de envio único de `sell` por `contract_id`:
 * garante que um mesmo contrato nunca receba dois comandos `sell` concorrentes ou duplicados.
 * Só libera o `contract_id` caso a Deriv rejeite/falhe o `sell` para permitir retry explícito.
 */
export function createSingleFlightContractSellGuard(): SingleFlightContractSellGuard {
  const inFlight = new Set<number>();
  const sold = new Set<number>();
  return {
    tryClaim(contractId: number): boolean {
      if (!Number.isFinite(contractId) || contractId <= 0) return false;
      if (inFlight.has(contractId) || sold.has(contractId)) return false;
      inFlight.add(contractId);
      return true;
    },
    markSold(contractId: number): void {
      inFlight.delete(contractId);
      if (Number.isFinite(contractId) && contractId > 0) {
        sold.add(contractId);
      }
    },
    releaseOnFailure(contractId: number): void {
      inFlight.delete(contractId);
    },
    hasPendingOrSold(contractId: number): boolean {
      return inFlight.has(contractId) || sold.has(contractId);
    },
    clear(): void {
      inFlight.clear();
      sold.clear();
    },
  };
}

export function buildDerivMultiplierProposalRequest(params: {
  symbol: string;
  side: OmniV10Side;
  stakeUsd: number;
  multiplier: number;
  currency: string;
  stopLossUsd?: number;
  takeProfitUsd?: number;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    proposal: 1,
    amount: Number(params.stakeUsd.toFixed(2)),
    basis: 'stake',
    contract_type: params.side,
    currency: params.currency || 'USD',
    underlying_symbol: params.symbol,
    multiplier: params.multiplier,
  };
  const limitOrder: Record<string, number> = {};
  if (typeof params.stopLossUsd === 'number' && Number.isFinite(params.stopLossUsd) && params.stopLossUsd > 0) {
    limitOrder.stop_loss = Number(Math.max(0.1, Math.min(params.stopLossUsd, params.stakeUsd * 0.95)).toFixed(2));
  }
  if (typeof params.takeProfitUsd === 'number' && Number.isFinite(params.takeProfitUsd) && params.takeProfitUsd > 0) {
    limitOrder.take_profit = Number(Math.max(0.1, params.takeProfitUsd).toFixed(2));
  }
  if (Object.keys(limitOrder).length > 0) {
    payload.limit_order = limitOrder;
  }
  return payload;
}

export interface RawOhlcCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume?: number;
}

export interface DerivOpenContractUpdate {
  contractId: number;
  symbol: string;
  currentSpot: number;
  profitUsd: number;
  isSold: boolean;
  status: string;
  sellSpot?: number;
  buyPrice?: number;
  entrySpot?: number;
  commissionUsd?: number;
  contractType?: OmniV10Side;
  multiplier?: number;
  stakeUsd?: number;
  stopLossUsd?: number;
  takeProfitUsd?: number;
}

export interface DerivProposalQuote {
  ok: boolean;
  proposalId?: string;
  askPrice?: number;
  spot?: number;
  commissionUsd?: number;
  minStopLossUsd?: number;
  maxStopLossUsd?: number;
  minTakeProfitUsd?: number;
  maxTakeProfitUsd?: number;
  error?: string;
}

export interface SellWithRetryResult {
  ok: boolean;
  soldPrice?: number;
  profitUsd?: number;
  attempts: number;
  error?: string;
}

/**
 * Fase 0.3: Retry determinístico com backoff exponencial para fechamento (`sell`) na corretora.
 * Nunca assume fechamento local em caso de erro — retorna o erro real e o número de tentativas.
 */
export async function sellWithRetry(
  attemptFn: () => Promise<{ ok: boolean; soldPrice?: number; profitUsd?: number; error?: string }>,
  options?: { maxAttempts?: number; baseDelayMs?: number }
): Promise<SellWithRetryResult> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? 3);
  const baseDelayMs = Math.max(0, options?.baseDelayMs ?? 350);
  let lastError = 'Falha desconhecida ao enviar sell na corretora.';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await attemptFn();
      if (res.ok) {
        return {
          ok: true,
          soldPrice: res.soldPrice,
          profitUsd: res.profitUsd,
          attempts: attempt,
        };
      }
      lastError = res.error || lastError;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < maxAttempts && baseDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * Math.pow(2, attempt - 1)));
    }
  }

  return {
    ok: false,
    attempts: maxAttempts,
    error: lastError,
  };
}

export interface DerivAuthCheckStatus {
  hasDemoCreds: boolean;
  hasRealCreds: boolean;
}

export async function checkClaritasDerivCredentials(): Promise<DerivAuthCheckStatus> {
  let demoLocal = false;
  let realLocal = false;
  if (typeof window !== 'undefined') {
    try {
      demoLocal = Boolean(window.localStorage.getItem('derivDemoApiToken')?.trim());
      realLocal = Boolean(window.localStorage.getItem('derivRealApiToken')?.trim());
    } catch {
      // Ignore storage restrictions
    }
  }
  const serverSecrets = await getCachedDerivServerSecrets().catch(() => ({
    hasApiKey: false,
    hasDemoToken: false,
    hasRealToken: false,
  }));
  return {
    hasDemoCreds: demoLocal || hasDerivServerSecret(serverSecrets, 'demo'),
    hasRealCreds: realLocal || hasDerivServerSecret(serverSecrets, 'real'),
  };
}

function readStoredDerivToken(accountType: DerivAccountType): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const key = accountType === 'real' ? 'derivRealApiToken' : 'derivDemoApiToken';
    const raw = window.localStorage.getItem(key);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export interface RateLimitedQueueOptions {
  /** Máximo de requisições simultâneas em voo (padrão: 2). */
  concurrency?: number;
  /** Intervalo mínimo em ms entre inícios consecutivos de tarefas (padrão: 180ms). */
  minIntervalMs?: number;
  signal?: AbortSignal;
}

/**
 * Fila assíncrona com limite estrito de concorrência e cadência mínima entre disparos
 * para respeitar o rate limit do WebSocket Deriv em varreduras do catálogo completo.
 */
export async function runRateLimitedQueue<T, R>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<R>,
  options?: RateLimitedQueueOptions
): Promise<R[]> {
  if (items.length === 0) return [];
  const concurrency = Math.max(1, Math.floor(options?.concurrency ?? 2));
  const minIntervalMs = Math.max(0, Math.floor(options?.minIntervalMs ?? 180));
  const signal = options?.signal;

  const results: Array<R | undefined> = new Array(items.length);
  let cursor = 0;
  let nextDispatchAt = 0;
  let dispatchChain: Promise<void> = Promise.resolve();

  const waitRateSlot = async (): Promise<void> => {
    if (minIntervalMs <= 0) return;
    const prev = dispatchChain;
    let release!: () => void;
    dispatchChain = new Promise<void>((res) => {
      release = res;
    });
    await prev;
    try {
      const now = Date.now();
      const waitMs = Math.max(0, nextDispatchAt - now);
      if (waitMs > 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, waitMs));
      }
      nextDispatchAt = Date.now() + minIntervalMs;
    } finally {
      release();
    }
  };

  const runWorker = async (): Promise<void> => {
    while (true) {
      if (signal?.aborted) return;
      const idx = cursor;
      if (idx >= items.length) return;
      cursor += 1;

      await waitRateSlot();
      if (signal?.aborted) return;
      results[idx] = await worker(items[idx], idx);
    }
  };

  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return results.filter((item): item is R => item !== undefined);
}

export interface ContractsForMultiplierProbe {
  symbol: string;
  status: HunterCatalogAvailability;
  hasMultiplier: boolean;
  supportedMultipliers: number[];
  reason: string | null;
}

const CONTRACTS_FOR_CACHE_TTL_MS = 5 * 60_000;
const contractsForMultiplierCache = new Map<
  string,
  { probe: ContractsForMultiplierProbe; cachedAt: number }
>();

export function clearContractsForMultiplierCache(): void {
  contractsForMultiplierCache.clear();
}

/**
 * Interpreta a resposta bruta de `contracts_for` da Deriv para identificar suporte real
 * a contratos MULTUP/MULTDOWN, mercado fechado ou ativo sem Multiplier.
 */
export function parseDerivContractsForMultipliers(
  symbol: string,
  response: Record<string, unknown>
): ContractsForMultiplierProbe {
  if (response.error) {
    const errObj = response.error as Record<string, unknown>;
    const code = String(errObj.code ?? '').toLowerCase();
    const message = String(errObj.message ?? '').toLowerCase();
    if (
      code.includes('marketisclosed') ||
      code.includes('market_is_closed') ||
      message.includes('closed') ||
      message.includes('suspended') ||
      message.includes('fechado')
    ) {
      return {
        symbol,
        status: 'MARKET_CLOSED',
        hasMultiplier: false,
        supportedMultipliers: [],
        reason: 'Mercado fechado',
      };
    }
    return {
      symbol,
      status: 'NO_MULTIPLIER',
      hasMultiplier: false,
      supportedMultipliers: [],
      reason: 'Sem Multiplier',
    };
  }

  const cf = response.contracts_for as Record<string, unknown> | undefined;
  const available = Array.isArray(cf?.available)
    ? (cf.available as Array<Record<string, unknown>>)
    : [];

  let hasMultUp = false;
  let hasMultDown = false;
  const multSet = new Set<number>();

  for (const item of available) {
    const cType = String(item.contract_type ?? '');
    if (cType === 'MULTUP' || cType === 'MULTDOWN') {
      if (cType === 'MULTUP') hasMultUp = true;
      if (cType === 'MULTDOWN') hasMultDown = true;
      const range = Array.isArray(item.multiplier_range) ? item.multiplier_range : [];
      for (const m of range) {
        const num = Number(m);
        if (Number.isFinite(num) && num > 0) multSet.add(num);
      }
    }
  }

  const sorted = Array.from(multSet).sort((a, b) => a - b);
  if (hasMultUp || hasMultDown) {
    return {
      symbol,
      status: 'MULTIPLIER_READY',
      hasMultiplier: true,
      supportedMultipliers: sorted,
      reason: null,
    };
  }

  return {
    symbol,
    status: 'NO_MULTIPLIER',
    hasMultiplier: false,
    supportedMultipliers: [],
    reason: 'Sem Multiplier',
  };
}

function buildUnavailableHunterScanResult(params: {
  spec: OmniV10AssetSpec;
  timeframe: OmniV10Timeframe;
  catalogStatus: 'MARKET_CLOSED' | 'NO_MULTIPLIER';
  blockReason: string;
  scannedAt?: number;
}): HunterAssetScanResult {
  const { spec, timeframe, catalogStatus, blockReason, scannedAt = Date.now() } = params;
  return {
    symbol: spec.symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass: spec.assetClass,
    candlesAnalyzed: 0,
    currentPrice: 0,
    hurstExponent: 0.5,
    returnEntropy: 1,
    kaufmanEr: 0,
    kalmanSlopeNormalized: 0,
    atrPct: 0,
    oosTrades: 0,
    oosWinRate: 0,
    oosProfitFactor: null,
    oosProfitFactorLabel: 'N/A',
    oosExpectancyR: 0,
    oosTStat: 0,
    oosMaxDrawdownR: 0,
    oosNetR: 0,
    bootstrapLowerCiR: 0,
    rawBlockBootstrapLowerCiR: 0,
    deflatedSharpeProb: 0,
    walkForwardFolds: 0,
    holdoutTrades: 0,
    holdoutExpectancyR: 0,
    holdoutLowerCiR: 0,
    passedDeepValidation: false,
    compositeScore: 0,
    verdict: 'BLOQUEADO',
    hunterStatus: 'AMOSTRA_INSUFICIENTE',
    timeframe,
    deliveredCandles: 0,
    deliveredFromTs: null,
    deliveredToTs: null,
    deliveredSpanDays: 0,
    totalHypothesesTested: 0,
    spreadSource: 'ESTIMATED',
    effectiveSpreadBps: spec.estimatedSpreadBps,
    recommendedStrategy: 'WAIT',
    approvedStrategies: [],
    recommendedMultiplier: 0,
    blockReason,
    catalogStatus,
    exchangeIsOpen: catalogStatus === 'NO_MULTIPLIER',
    hasMultiplierContracts: false,
    discoveredMultipliers: [],
    dataSource: 'DERIV_WS',
    scannedAt,
  };
}

/**
 * CAÇADOR MULTI-ATIVOS OOS v10 (CATÁLOGO COMPLETO + FILA COM RATE LIMIT):
 * - Lista TODOS os ativos do catálogo Deriv (sem corte `.slice(0, 28)`).
 * - Identifica ativos com mercado fechado / suspenso como `"Mercado fechado"`.
 * - Consulta `contracts_for` via fila com limite de taxa para confirmar `MULTUP`/`MULTDOWN`,
 *   classificando os demais como `"Sem Multiplier"`.
 * - Baixa histórico paginado real no timeframe escolhido apenas para os ativos com Multiplier
 *   e executa validação Walk-Forward OOS + Holdout + correção Holm/DSR.
 */
export async function scanDerivUniverseOos(params: {
  config: OmniV10RiskConfig;
  filterClass: 'ALL' | 'SYNTH_24X7' | OmniV10AssetClass;
  timeframe?: OmniV10Timeframe;
  targetCandles?: number;
  timeframesTestedCount?: number;
  realCostStore?: RealCostStore;
  /** Catálogo completo de ativos retornado por `active_symbols` da Deriv (incluindo fechados). */
  activeSymbols?: DerivActiveSymbolItem[];
  /** Lista explícita opcional de especificações (usada caso activeSymbols não seja fornecido). */
  customAssets?: OmniV10AssetSpec[];
  /** Limites de taxa e concorrência da fila de `contracts_for` e `ticks_history`. */
  rateLimitOptions?: { concurrency?: number; minIntervalMs?: number };
  /** Injetável para testes determinísticos de `contracts_for`. */
  contractsForFetcher?: (symbol: string) => Promise<ContractsForMultiplierProbe>;
  /** Injetável para testes determinísticos de histórico OHLC. */
  candlesFetcher?: (symbol: string, spec: OmniV10AssetSpec) => Promise<RawOhlcCandle[] | null>;
  bypassContractsCache?: boolean;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number, result: HunterAssetScanResult) => void;
}): Promise<HunterAssetScanResult[]> {
  const {
    config,
    filterClass,
    timeframe = 'M1',
    targetCandles,
    timeframesTestedCount = 1,
    realCostStore,
    activeSymbols,
    customAssets,
    rateLimitOptions,
    contractsForFetcher,
    candlesFetcher,
    bypassContractsCache = false,
    signal,
    onProgress,
  } = params;
  const granularitySec = OMNI_V10_TIMEFRAME_SECONDS[timeframe];
  const resolvedTargetCandles = Math.max(
    400,
    Math.min(6000, targetCandles ?? (timeframe === 'M1' || timeframe === 'M5' ? 3000 : 2000))
  );
  const queueConcurrency = Math.max(1, Math.floor(rateLimitOptions?.concurrency ?? 2));
  const queueMinIntervalMs = Math.max(0, Math.floor(rateLimitOptions?.minIntervalMs ?? 180));

  // Constrói o catálogo completo sem truncar em 28 ativos
  interface CatalogCandidate {
    spec: OmniV10AssetSpec;
    activeMeta?: DerivActiveSymbolItem;
  }

  const candidateMap = new Map<string, CatalogCandidate>();
  const activeByCode = new Map<string, DerivActiveSymbolItem>();
  if (activeSymbols && activeSymbols.length > 0) {
    for (const item of activeSymbols) {
      activeByCode.set(item.symbol, item);
    }
  }

  if (customAssets && customAssets.length > 0) {
    for (const asset of customAssets) {
      candidateMap.set(asset.symbol, {
        spec: asset,
        activeMeta: activeByCode.get(asset.symbol),
      });
    }
  } else if (activeSymbols && activeSymbols.length > 0) {
    for (const item of activeSymbols) {
      if (!candidateMap.has(item.symbol)) {
        candidateMap.set(item.symbol, {
          spec: resolveOmniV10AssetSpec(item.symbol, item),
          activeMeta: item,
        });
      }
    }
  } else {
    for (const asset of OMNI_V10_ASSET_UNIVERSE) {
      candidateMap.set(asset.symbol, {
        spec: asset,
        activeMeta: activeByCode.get(asset.symbol),
      });
    }
  }

  const candidates = Array.from(candidateMap.values()).filter(({ spec }) => {
    if (filterClass === 'ALL') return true;
    if (filterClass === 'SYNTH_24X7') {
      return spec.assetClass === 'SYNTH_1S' || spec.assetClass === 'SYNTH_CLASSIC';
    }
    return spec.assetClass === filterClass;
  });

  if (candidates.length === 0) return [];

  const needsPublicWs = !contractsForFetcher || !candlesFetcher;
  let ws: WebSocket | null = null;
  let wsAvailable = false;
  let nextReqId = 100;
  const pending = new Map<
    number,
    { resolve: (data: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();

  const openPublicWs = (): Promise<boolean> =>
    new Promise((resolve) => {
      if (typeof WebSocket === 'undefined') {
        resolve(false);
        return;
      }
      try {
        const socket = new WebSocket(PUBLIC_DERIV_WS_URL);
        ws = socket;
        const timer = setTimeout(() => {
          try {
            socket.close();
          } catch {
            // ignore
          }
          resolve(false);
        }, 9000);

        socket.onopen = () => {
          clearTimeout(timer);
          resolve(true);
        };
        socket.onerror = () => {
          clearTimeout(timer);
          resolve(false);
        };
        socket.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
            const reqId = typeof msg.req_id === 'number' ? msg.req_id : null;
            if (reqId !== null && pending.has(reqId)) {
              const handler = pending.get(reqId)!;
              pending.delete(reqId);
              handler.resolve(msg);
            }
          } catch {
            // ignore malformed frames
          }
        };
        socket.onclose = () => {
          for (const [, handler] of pending) {
            handler.reject(new Error('WebSocket Deriv encerrado durante o scan'));
          }
          pending.clear();
        };
      } catch {
        resolve(false);
      }
    });

  const sendPublicRequest = (
    payload: Record<string, unknown>,
    timeoutMs = 7500
  ): Promise<Record<string, unknown> | null> => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.resolve(null);
    const reqId = nextReqId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(reqId);
        resolve(null);
      }, timeoutMs);

      pending.set(reqId, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: () => {
          clearTimeout(timer);
          resolve(null);
        },
      });

      try {
        ws?.send(JSON.stringify({ ...payload, req_id: reqId }));
      } catch {
        clearTimeout(timer);
        pending.delete(reqId);
        resolve(null);
      }
    });
  };

  const probeContractsForLive = async (symbol: string): Promise<ContractsForMultiplierProbe> => {
    if (!bypassContractsCache) {
      const cached = contractsForMultiplierCache.get(symbol);
      if (cached && Date.now() - cached.cachedAt < CONTRACTS_FOR_CACHE_TTL_MS) {
        return cached.probe;
      }
    }
    if (!wsAvailable) {
      return {
        symbol,
        status: 'MULTIPLIER_READY',
        hasMultiplier: true,
        supportedMultipliers: resolveOmniV10AssetSpec(symbol, activeByCode.get(symbol)).supportedMultipliers,
        reason: null,
      };
    }
    const msg = await sendPublicRequest(buildDerivContractsForRequest(symbol), 7500);
    if (!msg) {
      return {
        symbol,
        status: 'NO_MULTIPLIER',
        hasMultiplier: false,
        supportedMultipliers: [],
        reason: 'Sem Multiplier (contracts_for indisponível)',
      };
    }
    const probe = parseDerivContractsForMultipliers(symbol, msg);
    if (!bypassContractsCache) {
      contractsForMultiplierCache.set(symbol, { probe, cachedAt: Date.now() });
    }
    return probe;
  };

  const requestCandlesPage = async (
    symbol: string,
    endParam: string | number,
    pageSize: number
  ): Promise<RawOhlcCandle[] | null> => {
    const msg = await sendPublicRequest(
      {
        ticks_history: symbol,
        adjust_start_time: 1,
        count: pageSize,
        end: endParam,
        granularity: granularitySec,
        style: 'candles',
      },
      7500
    );
    if (!msg || msg.error) return null;
    const rawList = Array.isArray(msg.candles)
      ? (msg.candles as Array<Record<string, unknown>>)
      : null;
    if (!rawList || rawList.length === 0) return [];
    return rawList
      .map((c) => ({
        timestamp: Number(c.epoch) * 1000,
        open: Number(c.open),
        high: Number(c.high),
        low: Number(c.low),
        close: Number(c.close),
      }))
      .filter(
        (c) =>
          Number.isFinite(c.timestamp) &&
          Number.isFinite(c.open) &&
          Number.isFinite(c.close)
      );
  };

  /** Fase D: Baixa histórico paginado real no timeframe escolhido (até `resolvedTargetCandles`). */
  const requestPaginatedAssetCandles = async (symbol: string): Promise<RawOhlcCandle[] | null> => {
    const PAGE_SIZE = 1500;
    const maxPages = Math.min(4, Math.ceil(resolvedTargetCandles / PAGE_SIZE));
    const byEpoch = new Map<number, RawOhlcCandle>();
    let endCursor: string | number = 'latest';
    let anySuccess = false;

    for (let page = 0; page < maxPages; page += 1) {
      if (signal?.aborted) break;
      const chunk = await requestCandlesPage(symbol, endCursor, PAGE_SIZE);
      if (chunk === null) break;
      anySuccess = true;
      if (chunk.length === 0) break;

      let oldestTs = Infinity;
      let added = 0;
      for (const c of chunk) {
        if (!byEpoch.has(c.timestamp)) {
          byEpoch.set(c.timestamp, c);
          added += 1;
        }
        if (c.timestamp < oldestTs) oldestTs = c.timestamp;
      }
      if (byEpoch.size >= resolvedTargetCandles || added === 0 || !Number.isFinite(oldestTs)) break;
      endCursor = Math.floor(oldestTs / 1000) - 1;
    }

    if (!anySuccess || byEpoch.size === 0) return null;
    return Array.from(byEpoch.values())
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-resolvedTargetCandles);
  };

  if (needsPublicWs) {
    wsAvailable = await openPublicWs();
  }

  const results: HunterAssetScanResult[] = [];
  let completed = 0;
  const totalCandidates = candidates.length;

  try {
    // 1. Classifica imediatamente mercados fechados / suspensos sem desperdiçar chamadas
    const openCandidates: CatalogCandidate[] = [];
    for (const candidate of candidates) {
      if (signal?.aborted) break;
      const meta = candidate.activeMeta;
      if (meta && (!meta.exchangeIsOpen || meta.isTradingSuspended)) {
        const closedRow = buildUnavailableHunterScanResult({
          spec: candidate.spec,
          timeframe,
          catalogStatus: 'MARKET_CLOSED',
          blockReason: meta.isTradingSuspended ? 'Mercado fechado (negociação suspensa)' : 'Mercado fechado',
        });
        results.push(closedRow);
        completed += 1;
        onProgress?.(completed, totalCandidates, closedRow);
      } else {
        openCandidates.push(candidate);
      }
    }

    // 2. Consulta `contracts_for` via fila com limite de taxa para todos os ativos abertos
    const eligibleEntries: Array<{
      spec: OmniV10AssetSpec;
      discoveredMultipliers: number[];
    }> = [];

    const effectiveContractsFetcher = contractsForFetcher ?? probeContractsForLive;

    await runRateLimitedQueue(
      openCandidates,
      async (candidate) => {
        const probe = await effectiveContractsFetcher(candidate.spec.symbol);
        if (probe.status === 'MARKET_CLOSED') {
          const closedRow = buildUnavailableHunterScanResult({
            spec: candidate.spec,
            timeframe,
            catalogStatus: 'MARKET_CLOSED',
            blockReason: probe.reason ?? 'Mercado fechado',
          });
          results.push(closedRow);
          completed += 1;
          onProgress?.(completed, totalCandidates, closedRow);
          return;
        }
        if (probe.status === 'NO_MULTIPLIER' || !probe.hasMultiplier) {
          const noMultRow = buildUnavailableHunterScanResult({
            spec: candidate.spec,
            timeframe,
            catalogStatus: 'NO_MULTIPLIER',
            blockReason: probe.reason ?? 'Sem Multiplier',
          });
          results.push(noMultRow);
          completed += 1;
          onProgress?.(completed, totalCandidates, noMultRow);
          return;
        }

        const enrichedSpec: OmniV10AssetSpec =
          probe.supportedMultipliers.length > 0
            ? {
                ...candidate.spec,
                supportedMultipliers: probe.supportedMultipliers,
                defaultMultiplier: probe.supportedMultipliers.includes(candidate.spec.defaultMultiplier)
                  ? candidate.spec.defaultMultiplier
                  : probe.supportedMultipliers[0],
              }
            : candidate.spec;

        eligibleEntries.push({
          spec: enrichedSpec,
          discoveredMultipliers:
            probe.supportedMultipliers.length > 0
              ? probe.supportedMultipliers
              : enrichedSpec.supportedMultipliers,
        });
      },
      {
        concurrency: queueConcurrency,
        minIntervalMs: queueMinIntervalMs,
        signal,
      }
    );

    // 3. Executa Walk-Forward OOS apenas nos ativos confirmados com MULTUP/MULTDOWN via fila com limite de taxa
    const eligibleTrialsCount = Math.max(1, eligibleEntries.length);

    await runRateLimitedQueue(
      eligibleEntries,
      async ({ spec, discoveredMultipliers }) => {
        let candles: RawOhlcCandle[] | null = null;
        let source: 'DERIV_WS' | 'FALLBACK_SIM' = 'DERIV_WS';
        if (candlesFetcher) {
          candles = await candlesFetcher(spec.symbol, spec);
        } else if (wsAvailable) {
          candles = await requestPaginatedAssetCandles(spec.symbol);
        }
        if (!candles) {
          candles = generateFallbackSeedCandles(spec, 160, { timeframe });
          source = 'FALLBACK_SIM';
        }
        const baseReport = runWalkForwardOosValidation({
          rawCandles: candles,
          spec,
          config,
          dataSource: source,
          numTestedTrials: eligibleTrialsCount,
          timeframe,
          timeframesTestedCount,
          realCostStore,
        });
        const report: HunterAssetScanResult = {
          ...baseReport,
          catalogStatus: 'MULTIPLIER_READY',
          exchangeIsOpen: true,
          hasMultiplierContracts: true,
          discoveredMultipliers,
        };
        results.push(report);
        completed += 1;
        onProgress?.(completed, totalCandidates, report);
      },
      {
        concurrency: queueConcurrency,
        minIntervalMs: queueMinIntervalMs,
        signal,
      }
    );
  } finally {
    try {
      const socketToClose = ws as WebSocket | null;
      if (socketToClose && socketToClose.readyState === WebSocket.OPEN) {
        socketToClose.close();
      }
    } catch {
      // ignore
    }
  }

  // Ordena: MULTIPLIER_READY primeiro (ELITE > APROVADO > OBSERVAR > BLOQUEADO, score, E(R)),
  // depois MARKET_CLOSED e NO_MULTIPLIER em ordem alfabética para inspeção transparente do catálogo.
  const catalogRank: Record<HunterCatalogAvailability, number> = {
    MULTIPLIER_READY: 3,
    MARKET_CLOSED: 2,
    NO_MULTIPLIER: 1,
  };
  const verdictRank: Record<HunterAssetScanResult['verdict'], number> = {
    ELITE: 4,
    APROVADO: 3,
    OBSERVAR: 2,
    BLOQUEADO: 1,
  };

  return results.sort((a, b) => {
    const cDiff =
      catalogRank[b.catalogStatus ?? 'MULTIPLIER_READY'] -
      catalogRank[a.catalogStatus ?? 'MULTIPLIER_READY'];
    if (cDiff !== 0) return cDiff;
    const vDiff = verdictRank[b.verdict] - verdictRank[a.verdict];
    if (vDiff !== 0) return vDiff;
    if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
    if (b.oosExpectancyR !== a.oosExpectancyR) return b.oosExpectancyR - a.oosExpectancyR;
    return a.shortLabel.localeCompare(b.shortLabel);
  });
}

/**
 * Fase 1.6 + Fase B/D: Download paginado de histórico profundo real na Deriv no timeframe escolhido
 * (M1, M5, M15, H1, H4) via paginação reversa de 2.000 velas por chamada em `ticks_history`.
 */
export async function fetchPaginatedDerivCandles(params: {
  symbol: string;
  timeframe?: OmniV10Timeframe;
  targetCount?: number;
  signal?: AbortSignal;
  onProgress?: (loaded: number, target: number) => void;
}): Promise<{
  candles: RawOhlcCandle[];
  timeframe: OmniV10Timeframe;
  deliveredCandles: number;
  deliveredFromTs: number | null;
  deliveredToTs: number | null;
  deliveredSpanDays: number;
  source: 'DERIV_WS' | 'ERROR';
  error?: string;
}> {
  const timeframe: OmniV10Timeframe = params.timeframe ?? 'M1';
  const granularitySec = OMNI_V10_TIMEFRAME_SECONDS[timeframe];
  const targetCount = Math.max(500, Math.min(25000, params.targetCount ?? 20000));
  const PAGE_SIZE = 2000;

  if (typeof WebSocket === 'undefined') {
    return {
      candles: [],
      timeframe,
      deliveredCandles: 0,
      deliveredFromTs: null,
      deliveredToTs: null,
      deliveredSpanDays: 0,
      source: 'ERROR',
      error: 'WebSocket indisponível neste ambiente.',
    };
  }

  let ws: WebSocket | null = null;
  let nextReqId = 500;
  const pending = new Map<
    number,
    { resolve: (data: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();

  const opened = await new Promise<boolean>((resolve) => {
    try {
      const socket = new WebSocket(PUBLIC_DERIV_WS_URL);
      ws = socket;
      const timer = setTimeout(() => {
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve(false);
      }, 9000);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve(true);
      };
      socket.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      socket.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const reqId = typeof msg.req_id === 'number' ? msg.req_id : null;
          if (reqId !== null && pending.has(reqId)) {
            const handler = pending.get(reqId)!;
            pending.delete(reqId);
            handler.resolve(msg);
          }
        } catch {
          // ignore
        }
      };
      socket.onclose = () => {
        for (const [, h] of pending) {
          h.reject(new Error('WebSocket fechado durante download paginado'));
        }
        pending.clear();
      };
    } catch {
      resolve(false);
    }
  });

  if (!opened || !ws) {
    return {
      candles: [],
      timeframe,
      deliveredCandles: 0,
      deliveredFromTs: null,
      deliveredToTs: null,
      deliveredSpanDays: 0,
      source: 'ERROR',
      error: 'Não foi possível abrir WebSocket público da Deriv.',
    };
  }

  const requestPage = (endParam: string | number): Promise<RawOhlcCandle[]> => {
    const reqId = nextReqId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(reqId);
        resolve([]);
      }, 9000);

      pending.set(reqId, {
        resolve: (msg) => {
          clearTimeout(timer);
          if (msg.error || !Array.isArray(msg.candles)) {
            resolve([]);
            return;
          }
          const mapped: RawOhlcCandle[] = (msg.candles as Array<Record<string, unknown>>)
            .map((c) => ({
              timestamp: Number(c.epoch) * 1000,
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
            }))
            .filter(
              (c) =>
                Number.isFinite(c.timestamp) &&
                Number.isFinite(c.open) &&
                Number.isFinite(c.close)
            );
          resolve(mapped);
        },
        reject: () => {
          clearTimeout(timer);
          resolve([]);
        },
      });

      try {
        ws?.send(
          JSON.stringify({
            ticks_history: params.symbol,
            adjust_start_time: 1,
            count: PAGE_SIZE,
            end: endParam,
            granularity: granularitySec,
            style: 'candles',
            req_id: reqId,
          })
        );
      } catch {
        clearTimeout(timer);
        pending.delete(reqId);
        resolve([]);
      }
    });
  };

  const byEpoch = new Map<number, RawOhlcCandle>();
  let endCursor: string | number = 'latest';
  const maxPages = Math.ceil(targetCount / PAGE_SIZE) + 2;

  try {
    for (let page = 0; page < maxPages; page += 1) {
      if (params.signal?.aborted) break;
      const chunk = await requestPage(endCursor);
      if (chunk.length === 0) break;

      let oldestTs = Infinity;
      let added = 0;
      for (const c of chunk) {
        if (!byEpoch.has(c.timestamp)) {
          byEpoch.set(c.timestamp, c);
          added += 1;
        }
        if (c.timestamp < oldestTs) oldestTs = c.timestamp;
      }

      params.onProgress?.(Math.min(targetCount, byEpoch.size), targetCount);
      if (byEpoch.size >= targetCount || added === 0 || !Number.isFinite(oldestTs)) break;

      endCursor = Math.floor(oldestTs / 1000) - 1;
      await new Promise((r) => setTimeout(r, 140));
    }
  } finally {
    try {
      const sock = ws as WebSocket | null;
      if (sock && sock.readyState === WebSocket.OPEN) sock.close();
    } catch {
      // ignore
    }
  }

  const sorted = Array.from(byEpoch.values()).sort((a, b) => a.timestamp - b.timestamp);
  const sliced = sorted.slice(-targetCount);
  const fromTs = sliced.length > 0 ? sliced[0].timestamp : null;
  const toTs = sliced.length > 0 ? sliced[sliced.length - 1].timestamp : null;
  const spanDays =
    fromTs !== null && toTs !== null && toTs > fromTs
      ? Number(((toTs - fromTs) / 86_400_000).toFixed(2))
      : 0;

  if (sliced.length < 200) {
    return {
      candles: sliced,
      timeframe,
      deliveredCandles: sliced.length,
      deliveredFromTs: fromTs,
      deliveredToTs: toTs,
      deliveredSpanDays: spanDays,
      source: 'ERROR',
      error: `A Deriv retornou apenas ${sliced.length} velas ${timeframe} para ${params.symbol}.`,
    };
  }
  return {
    candles: sliced,
    timeframe,
    deliveredCandles: sliced.length,
    deliveredFromTs: fromTs,
    deliveredToTs: toTs,
    deliveredSpanDays: spanDays,
    source: 'DERIV_WS',
  };
}

/**
 * Fase B: Consulta uma amostra rápida (~100 velas reais) nos 5 timeframes (M1..H4) para um ativo
 * para calcular a matriz custo/stop de cada timeframe na tela sem trocar o timeframe ativo.
 */
export async function fetchMultiTimeframeCandlesSnapshot(params: {
  symbol: string;
  countPerTimeframe?: number;
}): Promise<Partial<Record<OmniV10Timeframe, RawOhlcCandle[]>>> {
  const count = Math.max(30, Math.min(200, params.countPerTimeframe ?? 80));
  if (typeof WebSocket === 'undefined') return {};

  let ws: WebSocket | null = null;
  let nextReqId = 900;
  const pending = new Map<
    number,
    { resolve: (data: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();

  const opened = await new Promise<boolean>((resolve) => {
    try {
      const socket = new WebSocket(PUBLIC_DERIV_WS_URL);
      ws = socket;
      const timer = setTimeout(() => {
        try {
          socket.close();
        } catch {
          // ignore
        }
        resolve(false);
      }, 7000);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve(true);
      };
      socket.onerror = () => {
        clearTimeout(timer);
        resolve(false);
      };
      socket.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          const reqId = typeof msg.req_id === 'number' ? msg.req_id : null;
          if (reqId !== null && pending.has(reqId)) {
            const h = pending.get(reqId)!;
            pending.delete(reqId);
            h.resolve(msg);
          }
        } catch {
          // ignore
        }
      };
      socket.onclose = () => {
        for (const [, h] of pending) h.reject(new Error('WS fechado'));
        pending.clear();
      };
    } catch {
      resolve(false);
    }
  });

  if (!opened || !ws) return {};

  const requestTf = (tf: OmniV10Timeframe): Promise<RawOhlcCandle[]> =>
    new Promise((resolve) => {
      const reqId = nextReqId++;
      const timer = setTimeout(() => {
        pending.delete(reqId);
        resolve([]);
      }, 5000);
      pending.set(reqId, {
        resolve: (msg) => {
          clearTimeout(timer);
          if (msg.error || !Array.isArray(msg.candles)) {
            resolve([]);
            return;
          }
          resolve(
            (msg.candles as Array<Record<string, unknown>>).map((c) => ({
              timestamp: Number(c.epoch) * 1000,
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
            }))
          );
        },
        reject: () => {
          clearTimeout(timer);
          resolve([]);
        },
      });
      try {
        ws?.send(
          JSON.stringify({
            ticks_history: params.symbol,
            adjust_start_time: 1,
            count,
            end: 'latest',
            granularity: OMNI_V10_TIMEFRAME_SECONDS[tf],
            style: 'candles',
            req_id: reqId,
          })
        );
      } catch {
        clearTimeout(timer);
        pending.delete(reqId);
        resolve([]);
      }
    });

  const out: Partial<Record<OmniV10Timeframe, RawOhlcCandle[]>> = {};
  try {
    const entries = await Promise.all(
      OMNI_V10_TIMEFRAMES.map(async (tf) => [tf, await requestTf(tf)] as const)
    );
    for (const [tf, list] of entries) {
      if (list.length > 0) out[tf] = list;
    }
  } finally {
    try {
      const sock = ws as WebSocket | null;
      if (sock && sock.readyState === WebSocket.OPEN) sock.close();
    } catch {
      // ignore
    }
  }
  return out;
}

export interface OmniV10BridgeCallbacks {
  onConnectionChange: (state: OmniV10ConnectionState, detail?: string) => void;
  onAccountInfo: (info: { loginId: string | null; balanceUsd: number; currency: string }) => void;
  onHistoryCandles: (
    symbol: string,
    candles: RawOhlcCandle[],
    source: OmniV10DataSource,
    timeframe?: OmniV10Timeframe
  ) => void;
  onTick: (tick: OmniV10Tick) => void;
  onPing: (pingMs: number) => void;
  onContractUpdate: (update: DerivOpenContractUpdate) => void;
  onRecoveredPortfolio?: (contracts: DerivOpenContractUpdate[]) => void;
  onLiveMultipliers?: (symbol: string, multipliers: number[]) => void;
  onActiveSymbols?: (symbols: DerivActiveSymbolItem[]) => void;
}

/**
 * PONTE PRINCIPAL AO VIVO DO APEX OMNI-DESK v10
 * Suporta:
 * - DERIV_LIVE_PAPER: WebSocket público da Deriv (velas no timeframe escolhido + ticks 100% reais) sem token
 * - DERIV_API_DEMO / DERIV_API_REAL: WebSocket autenticado via deriv-connection-helper (OTP/Token)
 *   com execução real de MULTUP / MULTDOWN, limit_order, contract_update, sell e reconexão automática.
 */
export class OmniV10DerivBridge {
  private ws: WebSocket | null = null;
  private mode: OmniV10ExecutionMode = 'DERIV_LIVE_PAPER';
  private symbol = '1HZ25V';
  private timeframe: OmniV10Timeframe = 'M1';
  private callbacks: OmniV10BridgeCallbacks;
  private reqIdCounter = 1000;
  private pending = new Map<
    number,
    { resolve: (msg: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();
  private tickSubscriptionId: string | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;
  private fallbackRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private lastMidBySymbol = new Map<string, number>();
  private currency = 'USD';
  private disposed = false;

  constructor(callbacks: OmniV10BridgeCallbacks) {
    this.callbacks = callbacks;
  }

  public async connect(
    mode: OmniV10ExecutionMode,
    symbol: string,
    timeframe: OmniV10Timeframe = this.timeframe
  ): Promise<void> {
    this.disconnect();
    this.disposed = false;
    this.mode = mode;
    this.symbol = symbol;
    this.timeframe = timeframe;
    this.callbacks.onConnectionChange('CONNECTING');

    let wsUrl = PUBLIC_DERIV_WS_URL;
    let activeToken: string | null = null;

    if (isBrokerExecutionMode(mode)) {
      const accountType: DerivAccountType = isRealAccountMode(mode) ? 'real' : 'demo';
      activeToken = readStoredDerivToken(accountType);
      const resolved = await resolveUnifiedDerivWsUrl({
        activeToken,
        accountType,
      });

      if (!resolved.success || !resolved.url) {
        this.callbacks.onConnectionChange(
          'ERROR',
          resolved.error ||
            `Conecte seu token Deriv (${accountType.toUpperCase()}) em Configurações para operar via API.`
        );
        return;
      }
      wsUrl = resolved.url;
    }

    if (typeof WebSocket === 'undefined') {
      this.startFallbackSim(symbol);
      return;
    }

    try {
      const socket = new WebSocket(wsUrl);
      this.ws = socket;

      const connectTimeout = setTimeout(() => {
        if (socket.readyState !== WebSocket.OPEN) {
          try {
            socket.close();
          } catch {
            // ignore
          }
          const timeoutMsg = `Timeout (10s) ao conectar em ${wsUrl.split('?')[0]}.`;
          if (this.mode === 'DERIV_LIVE_PAPER') {
            this.startFallbackSim(this.symbol, timeoutMsg);
          } else {
            this.callbacks.onConnectionChange('ERROR', timeoutMsg);
          }
        }
      }, 10000);

      socket.onopen = async () => {
        clearTimeout(connectTimeout);
        if (this.disposed || this.ws !== socket) return;
        this.reconnectAttempts = 0;

        if (isBrokerExecutionMode(this.mode)) {
          const auth = await authorizeDerivSocketIfNeeded(
            (req) => this.sendRequest(req as Record<string, unknown>),
            activeToken
          );
          if (!auth.ok) {
            this.callbacks.onConnectionChange('ERROR', auth.error || 'Falha na autenticação Deriv.');
            return;
          }

          // Busca saldo inicial + assinatura de saldo
          try {
            const balRes = await this.sendRequest({ balance: 1, subscribe: 1 });
            const balObj = balRes.balance as Record<string, unknown> | undefined;
            if (balObj) {
              const balanceNum = Number(balObj.balance ?? 0);
              const curr = String(balObj.currency ?? 'USD');
              const loginid = balObj.loginid ? String(balObj.loginid) : null;
              this.currency = curr;
              this.callbacks.onAccountInfo({
                loginId: loginid,
                balanceUsd: Number.isFinite(balanceNum) ? balanceNum : 0,
                currency: curr,
              });
            }
          } catch {
            // Segue mesmo se balance falhar
          }

          this.callbacks.onConnectionChange(
            isRealAccountMode(this.mode) ? 'AUTHORIZED_REAL' : 'AUTHORIZED_DEMO'
          );

          // Fase 0.3: Reconcilia portfólio aberto na corretora ao conectar/reconectar
          void this.reconcileOpenPortfolio();
        } else {
          this.callbacks.onConnectionChange('LIVE_DERIV', `Conectado ao feed real Deriv (${wsUrl.split('?')[0]}).`);
        }

        this.startPingLoop();
        void this.fetchActiveSymbols();
        await this.subscribeSymbol(this.symbol);
      };

      socket.onmessage = (ev) => {
        this.handleMessage(String(ev.data));
      };

      socket.onerror = () => {
        clearTimeout(connectTimeout);
        if (this.disposed) return;
        const errDetail = `Erro de handshake WebSocket em ${wsUrl.split('?')[0]} (rede/proxy/firewall).`;
        if (this.mode === 'DERIV_LIVE_PAPER' && !this.fallbackTimer) {
          this.startFallbackSim(this.symbol, errDetail);
        } else if (this.mode !== 'DERIV_LIVE_PAPER') {
          this.callbacks.onConnectionChange('ERROR', errDetail);
        }
      };

      socket.onclose = (closeEv) => {
        clearTimeout(connectTimeout);
        for (const [, p] of this.pending) {
          p.reject(new Error(`Conexão WebSocket fechada (code=${closeEv.code}${closeEv.reason ? `, reason=${closeEv.reason}` : ''})`));
        }
        this.pending.clear();
        if (!this.disposed && !this.fallbackTimer) {
          if (this.reconnectAttempts < 5) {
            this.reconnectAttempts += 1;
            const delayMs = Math.min(15000, 1800 * Math.pow(2, this.reconnectAttempts - 1));
            this.callbacks.onConnectionChange(
              'CONNECTING',
              `WebSocket Deriv fechado (code=${closeEv.code}${closeEv.reason ? `, ${closeEv.reason}` : ''}) — reconectando em ${Math.round(delayMs / 1000)}s (tentativa ${this.reconnectAttempts}/5)...`
            );
            this.reconnectTimer = setTimeout(() => {
              if (!this.disposed) {
                void this.connect(this.mode, this.symbol, this.timeframe);
              }
            }, delayMs);
          } else {
            this.callbacks.onConnectionChange(
              'DISCONNECTED',
              `WebSocket Deriv encerrado após 5 tentativas (último code=${closeEv.code}).`
            );
          }
        }
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Exceção ao abrir WebSocket Deriv.';
      if (this.mode === 'DERIV_LIVE_PAPER') {
        this.startFallbackSim(symbol, msg);
      } else {
        this.callbacks.onConnectionChange('ERROR', msg);
      }
    }
  }

  public async switchSymbol(nextSymbol: string, nextTimeframe?: OmniV10Timeframe): Promise<void> {
    this.symbol = nextSymbol;
    if (nextTimeframe) {
      this.timeframe = nextTimeframe;
    }
    if (this.fallbackTimer) {
      this.startFallbackSim(nextSymbol);
      return;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      await this.connect(this.mode, nextSymbol, this.timeframe);
      return;
    }
    await this.subscribeSymbol(nextSymbol);
  }

  public async switchTimeframe(nextTimeframe: OmniV10Timeframe): Promise<void> {
    if (this.timeframe === nextTimeframe) return;
    this.timeframe = nextTimeframe;
    await this.switchSymbol(this.symbol, nextTimeframe);
  }

  public disconnect(): void {
    this.disposed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.fallbackRetryTimer) {
      clearTimeout(this.fallbackRetryTimer);
      this.fallbackRetryTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    this.tickSubscriptionId = null;
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    for (const [, p] of this.pending) {
      p.reject(new Error('Desconectado'));
    }
    this.pending.clear();
  }

  private async fetchActiveSymbols(): Promise<void> {
    if (!this.callbacks.onActiveSymbols || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      const res = await this.sendRequest(buildDerivActiveSymbolsRequest());
      const rawList = Array.isArray(res.active_symbols)
        ? (res.active_symbols as Array<Record<string, unknown>>)
        : [];
      const items: DerivActiveSymbolItem[] = [];
      for (const rec of rawList) {
        const sym = String(rec.underlying_symbol ?? rec.symbol ?? '').trim();
        if (!sym) continue;
        items.push({
          symbol: sym,
          displayName: String(rec.underlying_symbol_name ?? rec.display_name ?? sym),
          market: String(rec.market ?? 'other'),
          submarket: String(rec.submarket ?? ''),
          pipSize: Number(rec.pip_size ?? rec.pip ?? 0.01) || 0.01,
          exchangeIsOpen: Number(rec.exchange_is_open ?? 1) === 1,
          isTradingSuspended: Number(rec.is_trading_suspended ?? 0) === 1,
        });
      }
      if (items.length > 0) {
        this.callbacks.onActiveSymbols(items);
      }
    } catch {
      // Mantém lista padrão caso active_symbols falhe transitoriamente
    }
  }

  private async subscribeSymbol(symbol: string): Promise<void> {
    const isRealOrDemo = isBrokerExecutionMode(this.mode);

    // Cancela assinatura anterior de ticks
    if (this.tickSubscriptionId && this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ forget: this.tickSubscriptionId }));
      } catch {
        // ignore
      }
      this.tickSubscriptionId = null;
    }

    // 1. Baixa histórico de 160 velas reais da Deriv no timeframe ativo (Fase 0.1 + Fase B)
    const activeTf = this.timeframe;
    const granularitySec = OMNI_V10_TIMEFRAME_SECONDS[activeTf];
    try {
      const res = await this.sendRequest({
        ticks_history: symbol,
        adjust_start_time: 1,
        count: 160,
        end: 'latest',
        granularity: granularitySec,
        style: 'candles',
      });
      if (res.error) {
        const errObj = res.error as Record<string, unknown>;
        const errMsg = `Deriv ticks_history(${symbol}, ${activeTf}) rejeitado: ${String(errObj.code ?? '')} ${String(errObj.message ?? 'erro desconhecido')}`.trim();
        this.callbacks.onConnectionChange(isRealOrDemo ? 'ERROR' : 'LIVE_DERIV', errMsg);
        this.callbacks.onHistoryCandles(symbol, [], 'DERIV_WS', activeTf);
        return;
      }
      const raw = Array.isArray(res.candles)
        ? (res.candles as Array<Record<string, unknown>>)
        : [];
      if (raw.length >= 20) {
        const mapped: RawOhlcCandle[] = raw.map((c) => ({
          timestamp: Number(c.epoch) * 1000,
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
        }));
        this.lastMidBySymbol.set(symbol, mapped[mapped.length - 1].close);
        this.callbacks.onHistoryCandles(symbol, mapped, 'DERIV_WS', activeTf);
      } else {
        const detail = `Histórico insuficiente da Deriv para ${symbol} em ${activeTf} (${raw.length} velas — ativo pode estar fechado).`;
        this.callbacks.onConnectionChange(isRealOrDemo ? 'ERROR' : 'LIVE_DERIV', detail);
        this.callbacks.onHistoryCandles(symbol, [], 'DERIV_WS', activeTf);
        return;
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : `Falha ao obter histórico ${activeTf} da Deriv.`;
      if (isRealOrDemo) {
        this.callbacks.onConnectionChange('ERROR', `Falha em ticks_history(${symbol}, ${activeTf}): ${errMsg}`);
        this.callbacks.onHistoryCandles(symbol, [], 'DERIV_WS', activeTf);
        return;
      }
      this.startFallbackSim(symbol, `Falha em ticks_history(${symbol}, ${activeTf}): ${errMsg}`);
      return;
    }

    // 2. Assina stream de ticks em tempo real
    try {
      const tickRes = await this.sendRequest({ ticks: symbol, subscribe: 1 });
      if (tickRes.error) {
        const errObj = tickRes.error as Record<string, unknown>;
        this.callbacks.onConnectionChange(
          isRealOrDemo ? 'ERROR' : 'LIVE_DERIV',
          `Deriv ticks(${symbol}) indisponível: ${String(errObj.message ?? 'mercado fechado')}`
        );
      } else {
        const sub = tickRes.subscription as Record<string, unknown> | undefined;
        if (sub?.id) {
          this.tickSubscriptionId = String(sub.id);
        }
        if (tickRes.tick) {
          this.emitTickFrame(tickRes.tick as Record<string, unknown>);
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'erro na assinatura de ticks';
      this.callbacks.onConnectionChange(
        isRealOrDemo ? 'ERROR' : 'LIVE_DERIV',
        `Assinatura ticks(${symbol}) falhou: ${errMsg}`
      );
    }

    // 3. Descobre multiplicadores reais ativos na Deriv via contracts_for (sem `currency`, conforme API Options v1)
    void this.fetchMultipliersForSymbol(symbol);
  }

  private liveMultipliersCache = new Map<string, number[]>();
  private inFlightMultiplierReqs = new Map<string, Promise<number[] | null>>();
  private sellGuard: SingleFlightContractSellGuard = createSingleFlightContractSellGuard();

  public getCachedMultipliers(symbol: string): number[] | undefined {
    const clean = symbol.trim();
    return clean ? this.liveMultipliersCache.get(clean) : undefined;
  }

  /**
   * Carrega via `contracts_for` a lista real de multiplicadores suportados na Deriv para qualquer ativo
   * (ativo principal do gráfico ou ativos do Radar), com cache e deduplicação em voo.
   */
  public async fetchMultipliersForSymbol(symbol: string): Promise<number[] | null> {
    const cleanSymbol = symbol.trim();
    if (!cleanSymbol) return null;

    const cached = this.liveMultipliersCache.get(cleanSymbol);
    if (hasValidLiveMultipliers(cached)) {
      this.callbacks.onLiveMultipliers?.(cleanSymbol, [...cached!]);
      return [...cached!];
    }

    const existingPromise = this.inFlightMultiplierReqs.get(cleanSymbol);
    if (existingPromise) {
      return existingPromise;
    }

    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return null;
    }

    const reqPromise = (async (): Promise<number[] | null> => {
      try {
        const res = await this.sendRequest(buildDerivContractsForRequest(cleanSymbol));
        const probe = parseDerivContractsForMultipliers(cleanSymbol, res);
        if (hasValidLiveMultipliers(probe.supportedMultipliers)) {
          const sorted = [...probe.supportedMultipliers].sort((a, b) => a - b);
          this.liveMultipliersCache.set(cleanSymbol, sorted);
          this.callbacks.onLiveMultipliers?.(cleanSymbol, sorted);
          return sorted;
        }
        return null;
      } catch {
        return null;
      } finally {
        this.inFlightMultiplierReqs.delete(cleanSymbol);
      }
    })();

    this.inFlightMultiplierReqs.set(cleanSymbol, reqPromise);
    return reqPromise;
  }

  /**
   * Consulta o estado real de um contrato específico na Deriv (`proposal_open_contract`),
   * usado para reconciliar contratos pendentes do Piloto Real ao reconectar.
   */
  public async fetchOpenContract(
    contractId: number,
    options?: { subscribe?: boolean }
  ): Promise<DerivOpenContractUpdate | null> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return null;
    if (!isBrokerExecutionMode(this.mode)) return null;
    if (!Number.isFinite(contractId) || contractId <= 0) return null;
    try {
      const payload: Record<string, unknown> = {
        proposal_open_contract: 1,
        contract_id: contractId,
      };
      if (options?.subscribe) {
        payload.subscribe = 1;
      }
      const pocRes = await this.sendRequest(payload);
      if (pocRes.error) return null;
      const poc = pocRes.proposal_open_contract as Record<string, unknown> | undefined;
      if (!poc) return null;
      return this.parseOpenContract(poc);
    } catch {
      return null;
    }
  }

  /**
   * Consulta `{ portfolio: 1 }` retornando explicitamente se a verificação na corretora
   * foi bem-sucedida (`ok: true`) ou falhou (`ok: false`), para liberação segura após timeout de compra.
   */
  public async reconcileOpenPortfolioStrict(): Promise<{
    ok: boolean;
    contracts: DerivOpenContractUpdate[];
    error?: string;
  }> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, contracts: [], error: 'WebSocket da Deriv não está conectado.' };
    }
    if (!isBrokerExecutionMode(this.mode)) {
      return { ok: false, contracts: [], error: 'Modo atual não é conta autenticada Deriv.' };
    }

    try {
      const res = await this.sendRequest({ portfolio: 1 });
      if (res.error) {
        const errObj = res.error as Record<string, unknown>;
        return {
          ok: false,
          contracts: [],
          error: String(errObj.message || errObj.code || 'Deriv rejeitou consulta de portfolio'),
        };
      }
      const portfolio = res.portfolio as Record<string, unknown> | undefined;
      const contracts = Array.isArray(portfolio?.contracts)
        ? (portfolio.contracts as Array<Record<string, unknown>>)
        : [];
      const recovered: DerivOpenContractUpdate[] = [];

      for (const item of contracts) {
        const contractId = Number(item.contract_id ?? 0);
        const cType = String(item.contract_type ?? '');
        if (!contractId || (cType !== 'MULTUP' && cType !== 'MULTDOWN')) continue;

        try {
          const pocRes = await this.sendRequest({
            proposal_open_contract: 1,
            contract_id: contractId,
            subscribe: 1,
          });
          const poc = pocRes.proposal_open_contract as Record<string, unknown> | undefined;
          if (poc) {
            const mapped = this.parseOpenContract(poc);
            if (mapped && !mapped.isSold) {
              recovered.push(mapped);
            }
          }
        } catch {
          // Segue reconciliando os demais contratos
        }
      }

      if (this.callbacks.onRecoveredPortfolio) {
        this.callbacks.onRecoveredPortfolio(recovered);
      }
      return { ok: true, contracts: recovered };
    } catch (err) {
      return {
        ok: false,
        contracts: [],
        error: err instanceof Error ? err.message : 'Falha ao consultar portfolio na Deriv.',
      };
    }
  }

  /**
   * Fase 0.3: Consulta `{ portfolio: 1 }` ao conectar/reconectar em Demo/Real e re-assina
   * `proposal_open_contract` para cada contrato Multiplier aberto, garantindo a corretora
   * como única fonte da verdade.
   */
  public async reconcileOpenPortfolio(): Promise<DerivOpenContractUpdate[]> {
    const res = await this.reconcileOpenPortfolioStrict();
    return res.contracts;
  }

  /**
   * Fase 0.5 & 1.3: Consulta uma cotação `proposal` real antes da compra para ler a comissão
   * exata em USD e os limites `validation_params.stop_loss.{min,max}` reais da Deriv.
   */
  public async quoteMultiplierProposal(params: {
    symbol: string;
    side: OmniV10Side;
    stakeUsd: number;
    multiplier: number;
    stopLossUsd?: number;
    takeProfitUsd?: number;
  }): Promise<DerivProposalQuote> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, error: 'WebSocket da Deriv não está conectado.' };
    }
    try {
      const res = await this.sendRequest(
        buildDerivMultiplierProposalRequest({
          symbol: params.symbol,
          side: params.side,
          stakeUsd: params.stakeUsd,
          multiplier: params.multiplier,
          currency: this.currency || 'USD',
          stopLossUsd: params.stopLossUsd,
          takeProfitUsd: params.takeProfitUsd,
        })
      );
      if (res.error) {
        const errObj = res.error as Record<string, unknown>;
        return { ok: false, error: String(errObj.message || 'Cotação proposal rejeitada pela Deriv') };
      }
      const proposal = res.proposal as Record<string, unknown> | undefined;
      if (!proposal?.id) {
        return { ok: false, error: 'Cotação proposal sem ID.' };
      }
      const valParams = proposal.validation_params as Record<string, Record<string, unknown>> | undefined;
      const slMin = Number(valParams?.stop_loss?.min);
      const slMax = Number(valParams?.stop_loss?.max);
      const tpMin = Number(valParams?.take_profit?.min);
      const tpMax = Number(valParams?.take_profit?.max);
      const commission = Number(proposal.commission);
      return {
        ok: true,
        proposalId: String(proposal.id),
        askPrice: Number(proposal.ask_price ?? params.stakeUsd),
        spot: Number(proposal.spot ?? this.lastMidBySymbol.get(params.symbol) ?? 0),
        commissionUsd: Number.isFinite(commission) ? commission : 0,
        minStopLossUsd: Number.isFinite(slMin) ? slMin : undefined,
        maxStopLossUsd: Number.isFinite(slMax) ? slMax : undefined,
        minTakeProfitUsd: Number.isFinite(tpMin) ? tpMin : undefined,
        maxTakeProfitUsd: Number.isFinite(tpMax) ? tpMax : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao consultar proposal na Deriv.',
      };
    }
  }

  /**
   * Executa ordem nativa Deriv Multiplier (MULTUP / MULTDOWN) via API real/demo.
   */
  public async executeMultiplierOrder(params: {
    symbol: string;
    side: OmniV10Side;
    stakeUsd: number;
    multiplier: number;
    stopLossUsd: number;
    takeProfitUsd: number;
  }): Promise<{
    ok: boolean;
    contractId?: number;
    buyPrice?: number;
    entrySpot?: number;
    commissionUsd?: number;
    outcomeUnknown?: boolean;
    error?: string;
  }> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, outcomeUnknown: false, error: 'WebSocket da Deriv não está conectado.' };
    }

    let proposal: Record<string, unknown> | undefined;
    try {
      // Fase 0.2: usa `underlying_symbol` (contrato real da Deriv Options API v1)
      const proposalRes = await this.sendRequest(
        buildDerivMultiplierProposalRequest({
          symbol: params.symbol,
          side: params.side,
          stakeUsd: params.stakeUsd,
          multiplier: params.multiplier,
          currency: this.currency || 'USD',
          stopLossUsd: params.stopLossUsd,
          takeProfitUsd: params.takeProfitUsd,
        })
      );

      if (proposalRes.error) {
        const errObj = proposalRes.error as Record<string, unknown>;
        return {
          ok: false,
          outcomeUnknown: false,
          error: String(errObj.message || 'Proposta rejeitada pela Deriv'),
        };
      }

      proposal = proposalRes.proposal as Record<string, unknown> | undefined;
      if (!proposal?.id) {
        return { ok: false, outcomeUnknown: false, error: 'ID da proposta Multiplier ausente.' };
      }
    } catch (err) {
      return {
        ok: false,
        outcomeUnknown: false,
        error: err instanceof Error ? err.message : 'Erro ao solicitar proposta Multiplier.',
      };
    }

    // A partir daqui o `buy` é efetivamente transmitido à Deriv:
    // timeout ou queda de WS implica desfecho DESCONHECIDO (`outcomeUnknown: true`)
    // e exige conferência obrigatória do `portfolio` antes de liberar nova ordem.
    let buyRes: Record<string, unknown>;
    try {
      buyRes = await this.sendRequest({
        buy: String(proposal.id),
        price: Number(proposal.ask_price ?? params.stakeUsd),
      });
    } catch (buyErr) {
      return {
        ok: false,
        outcomeUnknown: true,
        error:
          buyErr instanceof Error
            ? buyErr.message
            : 'Timeout ou desconexão após envio de buy (desfecho desconhecido).',
      };
    }

    if (buyRes.error) {
      const errObj = buyRes.error as Record<string, unknown>;
      return {
        ok: false,
        outcomeUnknown: false,
        error: String(errObj.message || 'Execução rejeitada pela Deriv'),
      };
    }

    const buy = buyRes.buy as Record<string, unknown> | undefined;
    const contractId = Number(buy?.contract_id ?? 0);
    if (!contractId) {
      return {
        ok: false,
        outcomeUnknown: true,
        error: 'Resposta de buy da Deriv sem contract_id (desfecho desconhecido).',
      };
    }

    // Assina atualizações em tempo real do contrato aberto (sobrevive a trocas de símbolo)
    this.sendRequest({
      proposal_open_contract: 1,
      contract_id: contractId,
      subscribe: 1,
    }).catch(() => {});

    const realCommission = Number(proposal.commission);
    return {
      ok: true,
      contractId,
      buyPrice: Number(buy?.buy_price ?? params.stakeUsd),
      entrySpot: Number(proposal.spot ?? this.lastMidBySymbol.get(params.symbol) ?? 0),
      commissionUsd: Number.isFinite(realCommission) ? realCommission : undefined,
    };
  }

  /**
   * Atualiza o Stop Loss / Take Profit de um contrato Multiplier aberto (apenas redução de perda;
   * proteção no lucro deve usar fechamento local via `sellMultiplierContract`).
   */
  public async updateMultiplierLimits(params: {
    contractId: number;
    stopLossUsd?: number;
    takeProfitUsd?: number;
  }): Promise<boolean> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      const limitOrder: Record<string, number> = {};
      if (typeof params.stopLossUsd === 'number' && params.stopLossUsd > 0) {
        limitOrder.stop_loss = Number(params.stopLossUsd.toFixed(2));
      }
      if (typeof params.takeProfitUsd === 'number' && params.takeProfitUsd > 0) {
        limitOrder.take_profit = Number(params.takeProfitUsd.toFixed(2));
      }
      const res = await this.sendRequest({
        contract_update: 1,
        contract_id: params.contractId,
        limit_order: limitOrder,
      });
      return !res.error;
    } catch {
      return false;
    }
  }

  /**
   * Fase 0.3 + Guarda single-flight: Fecha contrato Multiplier aberto na Deriv com retry (até 3 tentativas),
   * garantindo que um mesmo `contractId` nunca receba dois comandos `sell` concorrentes ou duplicados.
   */
  public async sellMultiplierContract(contractId: number): Promise<SellWithRetryResult> {
    if (!this.sellGuard.tryClaim(contractId)) {
      return { ok: true, attempts: 0 };
    }

    const result = await sellWithRetry(
      async () => {
        if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
          return { ok: false, error: 'WebSocket da Deriv fechado durante sell.' };
        }
        const res = await this.sendRequest({
          sell: contractId,
          price: 0,
        });
        if (res.error) {
          const errObj = res.error as Record<string, unknown>;
          return {
            ok: false,
            error: String(errObj.message || errObj.code || 'Deriv rejeitou sell'),
          };
        }
        const sellObj = res.sell as Record<string, unknown> | undefined;
        const soldFor = Number(sellObj?.sold_for);
        return {
          ok: true,
          soldPrice: Number.isFinite(soldFor) ? soldFor : undefined,
        };
      },
      { maxAttempts: 3, baseDelayMs: 350 }
    );

    if (result.ok) {
      this.sellGuard.markSold(contractId);
    } else {
      this.sellGuard.releaseOnFailure(contractId);
    }
    return result;
  }

  private sendRequest(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('WebSocket Deriv fechado'));
        return;
      }
      const reqId = this.reqIdCounter++;
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error('Timeout na requisição Deriv'));
      }, 8000);

      this.pending.set(reqId, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      try {
        this.ws.send(JSON.stringify({ ...payload, req_id: reqId }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(reqId);
        reject(err instanceof Error ? err : new Error('Falha ao enviar frame WS'));
      }
    });
  }

  private startPingLoop(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    const runPing = async () => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const t0 = performance.now();
      try {
        await this.sendRequest({ ping: 1 });
        this.callbacks.onPing(Math.max(1, Math.round(performance.now() - t0)));
      } catch {
        // ignore transient ping failure
      }
    };
    void runPing();
    this.pingTimer = setInterval(() => {
      void runPing();
    }, 12000);
  }

  private handleMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    const reqId = typeof msg.req_id === 'number' ? msg.req_id : null;
    if (reqId !== null && this.pending.has(reqId)) {
      const handler = this.pending.get(reqId)!;
      this.pending.delete(reqId);
      handler.resolve(msg);
    }

    if (msg.msg_type === 'tick' && msg.tick) {
      this.emitTickFrame(msg.tick as Record<string, unknown>);
    } else if (msg.msg_type === 'balance' && msg.balance) {
      const bal = msg.balance as Record<string, unknown>;
      const val = Number(bal.balance ?? 0);
      if (Number.isFinite(val)) {
        this.callbacks.onAccountInfo({
          loginId: bal.loginid ? String(bal.loginid) : null,
          balanceUsd: val,
          currency: String(bal.currency ?? this.currency),
        });
      }
    } else if (msg.msg_type === 'proposal_open_contract' && msg.proposal_open_contract) {
      const parsed = this.parseOpenContract(msg.proposal_open_contract as Record<string, unknown>);
      if (parsed) {
        this.callbacks.onContractUpdate(parsed);
      }
    }
  }

  private parseOpenContract(poc: Record<string, unknown>): DerivOpenContractUpdate | null {
    const contractId = Number(poc.contract_id ?? 0);
    if (!contractId || contractId <= 0) return null;
    const limitOrder = poc.limit_order as Record<string, Record<string, unknown>> | undefined;
    const slVal = Number(limitOrder?.stop_loss?.order_amount);
    const tpVal = Number(limitOrder?.take_profit?.order_amount);
    const cType = String(poc.contract_type ?? '');
    const contractType: OmniV10Side | undefined =
      cType === 'MULTUP' || cType === 'MULTDOWN' ? cType : undefined;
    const mult = Number(poc.multiplier);
    const entrySpot = Number(poc.entry_spot);
    const comm = Number(poc.commission);
    const buyPrice = Number(poc.buy_price);
    const sellPrice = Number(poc.sell_price);
    const rawProfit = Number(poc.profit);
    const profitUsd = Number.isFinite(rawProfit)
      ? rawProfit
      : Number.isFinite(sellPrice) && Number.isFinite(buyPrice)
      ? Number((sellPrice - buyPrice).toFixed(2))
      : 0;
    const status = String(poc.status ?? 'open');
    const normalizedStatus = status.toLowerCase();
    const isSold =
      Boolean(poc.is_sold) ||
      normalizedStatus === 'won' ||
      normalizedStatus === 'lost' ||
      normalizedStatus === 'sold';
    return {
      contractId,
      symbol: String(poc.underlying ?? poc.underlying_symbol ?? this.symbol),
      currentSpot: Number(poc.current_spot ?? poc.entry_spot ?? 0),
      profitUsd,
      isSold,
      status,
      sellSpot: poc.exit_tick ? Number(poc.exit_tick) : undefined,
      buyPrice: Number.isFinite(buyPrice) ? buyPrice : undefined,
      entrySpot: Number.isFinite(entrySpot) && entrySpot > 0 ? entrySpot : undefined,
      commissionUsd: Number.isFinite(comm) ? comm : undefined,
      contractType,
      multiplier: Number.isFinite(mult) && mult > 0 ? mult : undefined,
      stakeUsd: Number.isFinite(buyPrice) && buyPrice > 0 ? buyPrice : undefined,
      stopLossUsd: Number.isFinite(slVal) && slVal > 0 ? Math.abs(slVal) : undefined,
      takeProfitUsd: Number.isFinite(tpVal) && tpVal > 0 ? Math.abs(tpVal) : undefined,
    };
  }

  private emitTickFrame(tick: Record<string, unknown>): void {
    const symbol = String(tick.symbol ?? this.symbol);
    if (symbol !== this.symbol) return;

    const quote = Number(tick.quote ?? 0);
    if (!Number.isFinite(quote) || quote <= 0) return;

    const spec = resolveOmniV10AssetSpec(symbol);
    const hasNativeBidAsk =
      tick.bid !== undefined &&
      tick.ask !== undefined &&
      Number.isFinite(Number(tick.bid)) &&
      Number.isFinite(Number(tick.ask));
    const bid = hasNativeBidAsk
      ? Number(tick.bid)
      : quote - quote * (spec.estimatedSpreadBps / 20000);
    const ask = hasNativeBidAsk
      ? Number(tick.ask)
      : quote + quote * (spec.estimatedSpreadBps / 20000);
    const mid = (bid + ask) / 2;
    const prevMid = this.lastMidBySymbol.get(symbol) ?? mid;
    this.lastMidBySymbol.set(symbol, mid);

    const aggressor: OmniV10Tick['aggressor'] =
      mid > prevMid ? 'BUY' : mid < prevMid ? 'SELL' : 'NEUTRAL';
    const spreadBps = Math.max(0.2, ((ask - bid) / Math.max(mid, 1e-8)) * 10000);

    this.callbacks.onTick({
      symbol,
      timestamp: tick.epoch ? Number(tick.epoch) * 1000 : Date.now(),
      bid,
      ask,
      mid,
      spreadBps: Number(spreadBps.toFixed(2)),
      aggressor,
      dataSource: 'DERIV_WS',
      bidAskSource: hasNativeBidAsk ? 'DERIV_QUOTE' : 'ESTIMATED',
    });
  }

  private startFallbackSim(symbol: string, reasonDetail?: string): void {
    // Fase 0.1: NUNCA entra em simulação sintética nos modos Demo ou Real!
    if (this.mode !== 'DERIV_LIVE_PAPER') {
      this.callbacks.onConnectionChange(
        'ERROR',
        reasonDetail || 'Feed Deriv indisponível — modo simulado proibido em conta Demo/Real.'
      );
      return;
    }

    if (this.fallbackTimer) clearInterval(this.fallbackTimer);
    if (this.fallbackRetryTimer) clearTimeout(this.fallbackRetryTimer);

    const spec: OmniV10AssetSpec = resolveOmniV10AssetSpec(symbol);
    const seed = generateFallbackSeedCandles(spec, 160, { timeframe: this.timeframe });
    let price = seed[seed.length - 1].close;
    let anchorMean = price;
    let phase: 'RANGE' | 'TREND_UP' | 'TREND_DOWN' = 'RANGE';
    let phaseRemaining = 36;
    let step = 0;

    this.callbacks.onConnectionChange(
      'FALLBACK_SIM',
      `${reasonDetail ? `${reasonDetail} ` : ''}Entrando em pré-visualização simulada (${this.timeframe}; entradas automáticas bloqueadas; reconexão Deriv em 15s).`
    );
    this.callbacks.onHistoryCandles(symbol, seed, 'FALLBACK_SIM', this.timeframe);
    this.callbacks.onPing(0);

    // Continua tentando reconectar ao WebSocket real da Deriv a cada 15s (nunca fica preso em simulação!)
    this.fallbackRetryTimer = setTimeout(() => {
      if (!this.disposed && this.mode === 'DERIV_LIVE_PAPER' && this.fallbackTimer) {
        void this.connect(this.mode, this.symbol, this.timeframe);
      }
    }, 15000);

    this.fallbackTimer = setInterval(() => {
      if (this.disposed) return;
      step += 1;
      phaseRemaining -= 1;

      if (phaseRemaining <= 0) {
        const pick = Math.random();
        if (phase === 'RANGE') {
          phase = pick < 0.4 ? 'TREND_UP' : pick < 0.8 ? 'TREND_DOWN' : 'RANGE';
          phaseRemaining = phase === 'RANGE' ? 35 : 42 + Math.floor(Math.random() * 28);
        } else {
          phase = pick < 0.65 ? 'RANGE' : phase === 'TREND_UP' ? 'TREND_DOWN' : 'TREND_UP';
          phaseRemaining = phase === 'RANGE' ? 45 + Math.floor(Math.random() * 30) : 35;
          anchorMean = price;
        }
      }

      const prev = price;
      const noise =
        (Math.random() + Math.random() + Math.random() - 1.5) * spec.fallbackBarVolPct * 0.28;
      let driftPct = 0;

      if (phase === 'RANGE') {
        const distPct = (price - anchorMean) / Math.max(anchorMean, 1e-6);
        driftPct = -distPct * 0.045;
      } else {
        const dir = phase === 'TREND_UP' ? 1 : -1;
        const pullbackWave = Math.sin(step * 0.22) * 0.35;
        driftPct = dir * spec.fallbackBarVolPct * (0.065 + pullbackWave * 0.05);
        anchorMean = anchorMean * 0.985 + price * 0.015;
      }

      price = Math.max(spec.pipSize * 10, price * (1 + driftPct + noise));
      const halfSpread = price * (spec.estimatedSpreadBps / 20000);
      const bid = Number((price - halfSpread).toFixed(spec.decimals));
      const ask = Number((price + halfSpread).toFixed(spec.decimals));

      this.callbacks.onTick({
        symbol,
        timestamp: Date.now(),
        bid,
        ask,
        mid: price,
        spreadBps: spec.estimatedSpreadBps,
        aggressor: price > prev ? 'BUY' : price < prev ? 'SELL' : 'NEUTRAL',
        dataSource: 'FALLBACK_SIM',
        bidAskSource: 'ESTIMATED',
      });
    }, 900);
  }
}
