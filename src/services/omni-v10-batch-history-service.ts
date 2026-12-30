/**
 * Apex Omni-Desk v10 — Serviço de Download Paginado, Limite de Taxa e Cache Local
 * para o "Backtest em Lote" (Somente Leitura — NÃO envia ordens).
 *
 * Responsabilidades:
 * 1. Descobrir TODOS os ativos do catálogo Deriv com suporte real a Multipliers via `contracts_for`.
 * 2. Baixar TODO o histórico que a Deriv entregar para cada par `(ativo, timeframe)` em M15, H1 e H4,
 *    com paginação reversa em `ticks_history`, limite de taxa conservador e retry em `RateLimit`.
 * 3. Persistir localmente em IndexedDB (com fallback em memória em ambientes sem IndexedDB) tanto as
 *    séries históricas de velas quanto os resultados de `contracts_for` e comissão medida via `proposal`.
 * 4. Nunca autenticar, nunca assinar contratos e nunca enviar `buy`/`sell` — somente leitura pública
 *    (incluindo cotação `proposal` pontual apenas para medir a comissão real de cada ativo).
 */

import {
  BATCH_BACKTEST_TIMEFRAMES,
  buildBatchBacktestSummary,
  evaluateBatchSymbolTimeframe,
  type BatchBacktestRow,
  type BatchBacktestSummary,
  type BatchBacktestTimeframe,
} from '@/engines/omni-v10-batch-backtest';
import {
  OMNI_V10_ASSET_UNIVERSE,
  OMNI_V10_TIMEFRAME_SECONDS,
  resolveOmniV10AssetSpec,
} from '@/engines/omni-v10-quant-engine';
import {
  createEmptyRealCostStore,
  getRealCommissionStats,
  recordMeasuredCommission,
} from '@/engines/omni-v10-real-costs';
import {
  buildDerivActiveSymbolsRequest,
  buildDerivContractsForRequest,
  buildDerivMultiplierProposalRequest,
  hasValidLiveMultipliers,
  parseDerivContractsForMultipliers,
  PUBLIC_DERIV_WS_URL,
  type ContractsForMultiplierProbe,
  type RawOhlcCandle,
} from '@/services/omni-v10-deriv-bridge';
import type {
  DerivActiveSymbolItem,
  OmniV10AssetClass,
  OmniV10RiskConfig,
  RealCostStore,
} from '@/types/omni-desk-v10';

const IDB_NAME = 'apex_omni_v10_batch_history_cache_v1';
const IDB_VERSION = 2;
const STORE_CANDLES = 'candle_series';
const STORE_CONTRACTS_FOR = 'contracts_for_cache';
const STORE_PROPOSAL_COMMISSION = 'proposal_commission_cache';

/** TTL padrão do cache local: 6 horas (pode ser ignorado pelo usuário com "Forçar redownload"). */
export const DEFAULT_BATCH_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
/** Máximo de velas por página na API Deriv `ticks_history` (máximo oficial é 5000). */
export const DERIV_HISTORY_PAGE_SIZE = 5000;
/** Teto de segurança de páginas por par (~125.000 velas = anos de histórico M15/H1/H4). */
export const DEFAULT_MAX_PAGES_PER_PAIR = 25;
/** Intervalo mínimo padrão entre requisições WS públicas para respeitar rate-limit da Deriv. */
export const DEFAULT_MIN_REQUEST_INTERVAL_MS = 260;

export interface CachedCandleSeriesRecord {
  key: string;
  symbol: string;
  timeframe: BatchBacktestTimeframe;
  candles: RawOhlcCandle[];
  fetchedAt: number;
  fromTs: number | null;
  toTs: number | null;
  spanDays: number;
  pagesFetched: number;
}

export interface CachedContractsForRecord {
  symbol: string;
  probe: ContractsForMultiplierProbe;
  fetchedAt: number;
}

export interface CachedProposalCommissionRecord {
  symbol: string;
  multiplier: number;
  stakeUsd: number;
  commissionUsd: number;
  fetchedAt: number;
}

export interface BatchHistoryCacheStats {
  candleSeriesCount: number;
  contractsForCount: number;
  totalCachedCandles: number;
}

export type BatchBacktestProgressPhase =
  | 'DISCOVERING_CATALOG'
  | 'CHECKING_MULTIPLIERS'
  | 'DOWNLOADING_AND_EVALUATING'
  | 'APPLYING_CORRECTION'
  | 'DONE';

export interface BatchBacktestProgress {
  phase: BatchBacktestProgressPhase;
  message: string;
  completedSteps: number;
  totalSteps: number;
  currentSymbol: string | null;
  currentTimeframe: BatchBacktestTimeframe | null;
  multiplierAssetsFound: number;
  cacheHits: number;
  networkDownloads: number;
  partialRowsCount: number;
}

// Fallback em memória quando IndexedDB não está disponível (SSR / Vitest)
const memoryCandleCache = new Map<string, CachedCandleSeriesRecord>();
const memoryContractsCache = new Map<string, CachedContractsForRecord>();
const memoryProposalCommissionCache = new Map<string, CachedProposalCommissionRecord>();

function openBatchCacheDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_CANDLES)) {
          db.createObjectStore(STORE_CANDLES, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_CONTRACTS_FOR)) {
          db.createObjectStore(STORE_CONTRACTS_FOR, { keyPath: 'symbol' });
        }
        if (!db.objectStoreNames.contains(STORE_PROPOSAL_COMMISSION)) {
          db.createObjectStore(STORE_PROPOSAL_COMMISSION, { keyPath: 'symbol' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function buildBatchCandleCacheKey(symbol: string, timeframe: BatchBacktestTimeframe): string {
  return `${symbol}::${timeframe}`;
}

export async function getCachedBatchCandles(
  symbol: string,
  timeframe: BatchBacktestTimeframe,
  ttlMs = DEFAULT_BATCH_CACHE_TTL_MS
): Promise<CachedCandleSeriesRecord | null> {
  const key = buildBatchCandleCacheKey(symbol, timeframe);
  const now = Date.now();
  const memHit = memoryCandleCache.get(key);
  if (memHit && now - memHit.fetchedAt <= ttlMs) {
    return memHit;
  }

  const db = await openBatchCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_CANDLES, 'readonly');
      const store = tx.objectStore(STORE_CANDLES);
      const req = store.get(key);
      req.onsuccess = () => {
        const rec = req.result as CachedCandleSeriesRecord | undefined;
        if (rec && Array.isArray(rec.candles) && now - rec.fetchedAt <= ttlMs) {
          memoryCandleCache.set(key, rec);
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedBatchCandles(record: CachedCandleSeriesRecord): Promise<void> {
  memoryCandleCache.set(record.key, record);
  const db = await openBatchCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CANDLES, 'readwrite');
      tx.objectStore(STORE_CANDLES).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedBatchContractsFor(
  symbol: string,
  ttlMs = DEFAULT_BATCH_CACHE_TTL_MS
): Promise<ContractsForMultiplierProbe | null> {
  const now = Date.now();
  const memHit = memoryContractsCache.get(symbol);
  if (memHit && now - memHit.fetchedAt <= ttlMs) {
    return memHit.probe;
  }

  const db = await openBatchCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_CONTRACTS_FOR, 'readonly');
      const req = tx.objectStore(STORE_CONTRACTS_FOR).get(symbol);
      req.onsuccess = () => {
        const rec = req.result as CachedContractsForRecord | undefined;
        if (rec && rec.probe && now - rec.fetchedAt <= ttlMs) {
          memoryContractsCache.set(symbol, rec);
          resolve(rec.probe);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedBatchContractsFor(
  symbol: string,
  probe: ContractsForMultiplierProbe
): Promise<void> {
  const rec: CachedContractsForRecord = {
    symbol,
    probe,
    fetchedAt: Date.now(),
  };
  memoryContractsCache.set(symbol, rec);
  const db = await openBatchCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_CONTRACTS_FOR, 'readwrite');
      tx.objectStore(STORE_CONTRACTS_FOR).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getCachedBatchProposalCommission(
  symbol: string,
  ttlMs = DEFAULT_BATCH_CACHE_TTL_MS
): Promise<CachedProposalCommissionRecord | null> {
  const now = Date.now();
  const memHit = memoryProposalCommissionCache.get(symbol);
  if (memHit && now - memHit.fetchedAt <= ttlMs) {
    return memHit;
  }

  const db = await openBatchCacheDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      if (!db.objectStoreNames.contains(STORE_PROPOSAL_COMMISSION)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(STORE_PROPOSAL_COMMISSION, 'readonly');
      const req = tx.objectStore(STORE_PROPOSAL_COMMISSION).get(symbol);
      req.onsuccess = () => {
        const rec = req.result as CachedProposalCommissionRecord | undefined;
        if (
          rec &&
          Number.isFinite(rec.commissionUsd) &&
          rec.commissionUsd >= 0 &&
          now - rec.fetchedAt <= ttlMs
        ) {
          memoryProposalCommissionCache.set(symbol, rec);
          resolve(rec);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putCachedBatchProposalCommission(
  record: CachedProposalCommissionRecord
): Promise<void> {
  memoryProposalCommissionCache.set(record.symbol, record);
  const db = await openBatchCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      if (!db.objectStoreNames.contains(STORE_PROPOSAL_COMMISSION)) {
        resolve();
        return;
      }
      const tx = db.transaction(STORE_PROPOSAL_COMMISSION, 'readwrite');
      tx.objectStore(STORE_PROPOSAL_COMMISSION).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearBatchHistoryCache(): Promise<void> {
  memoryCandleCache.clear();
  memoryContractsCache.clear();
  memoryProposalCommissionCache.clear();
  const db = await openBatchCacheDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const stores = [STORE_CANDLES, STORE_CONTRACTS_FOR];
      if (db.objectStoreNames.contains(STORE_PROPOSAL_COMMISSION)) {
        stores.push(STORE_PROPOSAL_COMMISSION);
      }
      const tx = db.transaction(stores, 'readwrite');
      for (const s of stores) {
        tx.objectStore(s).clear();
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getBatchHistoryCacheStats(): Promise<BatchHistoryCacheStats> {
  const db = await openBatchCacheDb();
  if (!db) {
    let totalCachedCandles = 0;
    for (const rec of memoryCandleCache.values()) {
      totalCachedCandles += rec.candles.length;
    }
    return {
      candleSeriesCount: memoryCandleCache.size,
      contractsForCount: memoryContractsCache.size,
      totalCachedCandles,
    };
  }

  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE_CANDLES, STORE_CONTRACTS_FOR], 'readonly');
      const candlesReq = tx.objectStore(STORE_CANDLES).getAll();
      const cfReq = tx.objectStore(STORE_CONTRACTS_FOR).count();

      let candleSeriesCount = 0;
      let totalCachedCandles = 0;
      let contractsForCount = 0;

      candlesReq.onsuccess = () => {
        const list = (candlesReq.result as CachedCandleSeriesRecord[]) ?? [];
        candleSeriesCount = list.length;
        for (const r of list) {
          totalCachedCandles += Array.isArray(r.candles) ? r.candles.length : 0;
        }
      };
      cfReq.onsuccess = () => {
        contractsForCount = Number(cfReq.result ?? 0);
      };
      tx.oncomplete = () => {
        resolve({ candleSeriesCount, contractsForCount, totalCachedCandles });
      };
      tx.onerror = () => {
        resolve({
          candleSeriesCount: memoryCandleCache.size,
          contractsForCount: memoryContractsCache.size,
          totalCachedCandles: 0,
        });
      };
    } catch {
      resolve({
        candleSeriesCount: memoryCandleCache.size,
        contractsForCount: memoryContractsCache.size,
        totalCachedCandles: 0,
      });
    }
  });
}

/**
 * Cliente WebSocket público somente-leitura com limitador de taxa estrito, reconexão automática
 * e backoff para erros `RateLimit` da Deriv.
 */
class ReadOnlyDerivBatchClient {
  private ws: WebSocket | null = null;
  private nextReqId = 2000;
  private lastRequestAt = 0;
  private minIntervalMs: number;
  private pending = new Map<
    number,
    { resolve: (msg: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();

  constructor(minIntervalMs = DEFAULT_MIN_REQUEST_INTERVAL_MS) {
    this.minIntervalMs = Math.max(0, minIntervalMs);
  }

  private async ensureConnected(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return false;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return true;
    if (typeof WebSocket === 'undefined') return false;

    this.close();

    return new Promise((resolve) => {
      try {
        const socket = new WebSocket(PUBLIC_DERIV_WS_URL);
        this.ws = socket;
        const timer = setTimeout(() => {
          try {
            socket.close();
          } catch {
            // ignore
          }
          resolve(false);
        }, 10000);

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
            if (reqId !== null && this.pending.has(reqId)) {
              const handler = this.pending.get(reqId)!;
              this.pending.delete(reqId);
              handler.resolve(msg);
            }
          } catch {
            // ignore malformed frames
          }
        };
        socket.onclose = () => {
          for (const [, h] of this.pending) {
            h.reject(new Error('Conexão pública Deriv fechada'));
          }
          this.pending.clear();
          if (this.ws === socket) {
            this.ws = null;
          }
        };
      } catch {
        resolve(false);
      }
    });
  }

  public async sendReadOnlyRequest(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
    timeoutMs = 10000
  ): Promise<Record<string, unknown> | null> {
    // Trava estrutural de segurança: esta classe JAMAIS pode enviar ordens, autenticação ou assinaturas
    // (permite apenas cotação `proposal` pontual somente leitura para medir comissão real por ativo).
    if (
      'buy' in payload ||
      'sell' in payload ||
      'authorize' in payload ||
      'contract_update' in payload ||
      ('subscribe' in payload && Boolean(payload.subscribe))
    ) {
      throw new Error('Operação proibida: cliente de Backtest em Lote é estritamente somente leitura.');
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (signal?.aborted) return null;

      // Limitador de taxa global entre quaisquer duas chamadas
      const now = Date.now();
      const waitMs = Math.max(0, this.lastRequestAt + this.minIntervalMs - now);
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      if (signal?.aborted) return null;

      const connected = await this.ensureConnected(signal);
      if (!connected || !this.ws) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        continue;
      }

      this.lastRequestAt = Date.now();
      const reqId = this.nextReqId++;

      const response = await new Promise<Record<string, unknown> | null>((resolve) => {
        const timer = setTimeout(() => {
          this.pending.delete(reqId);
          resolve(null);
        }, timeoutMs);

        this.pending.set(reqId, {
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
          this.ws?.send(JSON.stringify({ ...payload, req_id: reqId }));
        } catch {
          clearTimeout(timer);
          this.pending.delete(reqId);
          resolve(null);
        }
      });

      if (!response) {
        await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        continue;
      }

      const errObj = response.error as Record<string, unknown> | undefined;
      const errCode = String(errObj?.code ?? '').toLowerCase();
      if (errCode.includes('ratelimit') || errCode.includes('rate_limit')) {
        // Backoff explícito ao receber RateLimit da Deriv
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }

      return response;
    }

    return null;
  }

  public close(): void {
    try {
      if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
        this.ws.close();
      }
    } catch {
      // ignore
    }
    this.ws = null;
    for (const [, h] of this.pending) {
      h.reject(new Error('Cliente de Backtest em Lote encerrado'));
    }
    this.pending.clear();
  }
}

function parseRawActiveSymbols(msg: Record<string, unknown> | null): DerivActiveSymbolItem[] {
  if (!msg || !Array.isArray(msg.active_symbols)) return [];
  const items: DerivActiveSymbolItem[] = [];
  for (const raw of msg.active_symbols as Array<Record<string, unknown>>) {
    const symbol = String(raw.symbol ?? '').trim();
    if (!symbol) continue;
    items.push({
      symbol,
      displayName: String(raw.display_name ?? symbol),
      market: String(raw.market ?? 'other'),
      submarket: String(raw.submarket ?? 'other'),
      pipSize: Number(raw.pip ?? 0.01) || 0.01,
      exchangeIsOpen: Boolean(raw.exchange_is_open ?? true),
      isTradingSuspended: Boolean(raw.is_trading_suspended ?? false),
    });
  }
  return items;
}

function parseRawCandlesFromResponse(msg: Record<string, unknown> | null): RawOhlcCandle[] {
  if (!msg || msg.error || !Array.isArray(msg.candles)) return [];
  return (msg.candles as Array<Record<string, unknown>>)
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
        c.timestamp > 0 &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close)
    );
}

function parseProposalCommissionUsd(msg: Record<string, unknown> | null): number | null {
  if (!msg || msg.error || !msg.proposal || typeof msg.proposal !== 'object') return null;
  const proposal = msg.proposal as Record<string, unknown>;
  if (!proposal.id || proposal.commission === undefined || proposal.commission === null) {
    return null;
  }
  const comm = Number(proposal.commission);
  return Number.isFinite(comm) && comm >= 0 ? comm : null;
}

/**
 * Executa o "Backtest em Lote" completo (SOMENTE LEITURA):
 * 1. Descobre todos os ativos com Multiplier via `active_symbols` + `contracts_for` (com cache + rate-limit).
 * 2. Mede a comissão real de cada ativo via cotação `proposal` somente-leitura (com cache local);
 *    quando indisponível, o motor marca a linha como `CUSTO_NAO_MEDIDO` e nunca a aprova.
 * 3. Para cada ativo com Multiplier × timeframe (`M15`, `H1`, `H4`), baixa TODO o histórico que a Deriv
 *    entregar via paginação reversa (`ticks_history`), salvando no cache local IndexedDB.
 * 4. Roda o mesmo motor do ao vivo com multiplicadores reais, spread p75, comissão medida e slippage,
 *    com holdout final de 30% intocado, bootstrap por blocos e correção para múltiplos testes.
 */
export async function runBatchBacktestOverDeriv(params: {
  config: OmniV10RiskConfig;
  realCostStore?: RealCostStore;
  activeSymbols?: DerivActiveSymbolItem[];
  filterClass?: 'ALL' | 'SYNTH_24X7' | OmniV10AssetClass;
  timeframes?: readonly BatchBacktestTimeframe[];
  ignoreCache?: boolean;
  cacheTtlMs?: number;
  maxPagesPerPair?: number;
  minRequestIntervalMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: BatchBacktestProgress) => void;
  onPairEvaluated?: (rows: BatchBacktestRow[]) => void;
  onRealCostStoreUpdated?: (store: RealCostStore) => void;
  /** Injetáveis opcionais para testes determinísticos sem rede externa. */
  activeSymbolsFetcher?: () => Promise<DerivActiveSymbolItem[]>;
  contractsForFetcher?: (symbol: string) => Promise<ContractsForMultiplierProbe>;
  proposalCommissionFetcher?: (args: {
    symbol: string;
    multiplier: number;
    stakeUsd: number;
  }) => Promise<number | null>;
  candlesPageFetcher?: (args: {
    symbol: string;
    timeframe: BatchBacktestTimeframe;
    endCursor: 'latest' | number;
    pageSize: number;
  }) => Promise<RawOhlcCandle[]>;
}): Promise<BatchBacktestSummary> {
  const {
    config,
    realCostStore,
    activeSymbols: providedActiveSymbols,
    filterClass = 'ALL',
    timeframes = BATCH_BACKTEST_TIMEFRAMES,
    ignoreCache = false,
    cacheTtlMs = DEFAULT_BATCH_CACHE_TTL_MS,
    maxPagesPerPair = DEFAULT_MAX_PAGES_PER_PAIR,
    minRequestIntervalMs = DEFAULT_MIN_REQUEST_INTERVAL_MS,
    signal,
    onProgress,
    onPairEvaluated,
    onRealCostStoreUpdated,
    activeSymbolsFetcher,
    contractsForFetcher,
    proposalCommissionFetcher,
    candlesPageFetcher,
  } = params;

  const startedAt = Date.now();
  const needsWs =
    (!providedActiveSymbols?.length && !activeSymbolsFetcher) ||
    !contractsForFetcher ||
    !candlesPageFetcher;
  const client = needsWs ? new ReadOnlyDerivBatchClient(minRequestIntervalMs) : null;

  let workingRealCostStore: RealCostStore = realCostStore
    ? {
        spreadsBySymbol: { ...realCostStore.spreadsBySymbol },
        commissionsBySymbol: { ...realCostStore.commissionsBySymbol },
      }
    : createEmptyRealCostStore();

  let cacheHits = 0;
  let networkDownloads = 0;
  const allRawRows: BatchBacktestRow[] = [];

  try {
    // Passo 1: Obter catálogo completo de símbolos
    onProgress?.({
      phase: 'DISCOVERING_CATALOG',
      message: 'Consultando catálogo completo de ativos da Deriv (somente leitura)...',
      completedSteps: 0,
      totalSteps: 1,
      currentSymbol: null,
      currentTimeframe: null,
      multiplierAssetsFound: 0,
      cacheHits,
      networkDownloads,
      partialRowsCount: 0,
    });

    let catalog: DerivActiveSymbolItem[] = providedActiveSymbols ? [...providedActiveSymbols] : [];
    if (catalog.length === 0) {
      if (activeSymbolsFetcher) {
        catalog = await activeSymbolsFetcher();
      } else if (client) {
        const res = await client.sendReadOnlyRequest(buildDerivActiveSymbolsRequest(), signal);
        catalog = parseRawActiveSymbols(res);
      }
    }

    if (catalog.length === 0) {
      // Fallback apenas para lista de códigos conhecidos caso o catálogo inicial ainda não tenha respondido
      catalog = OMNI_V10_ASSET_UNIVERSE.map((spec) => ({
        symbol: spec.symbol,
        displayName: spec.label,
        market: spec.assetClass,
        submarket: spec.assetClass,
        pipSize: spec.pipSize,
        exchangeIsOpen: true,
        isTradingSuspended: false,
      }));
    }

    // Deduplica e aplica filtro de classe
    const uniqueCatalog = new Map<string, DerivActiveSymbolItem>();
    for (const item of catalog) {
      if (!uniqueCatalog.has(item.symbol)) {
        const spec = resolveOmniV10AssetSpec(item.symbol, item);
        const matchesClass =
          filterClass === 'ALL'
            ? true
            : filterClass === 'SYNTH_24X7'
            ? spec.assetClass === 'SYNTH_1S' || spec.assetClass === 'SYNTH_CLASSIC'
            : spec.assetClass === filterClass;
        if (matchesClass) {
          uniqueCatalog.set(item.symbol, item);
        }
      }
    }
    const candidateItems = Array.from(uniqueCatalog.values());

    // Passo 2: Descobrir TODOS os ativos com Multiplier via `contracts_for` (com cache local e limite de taxa)
    interface MultiplierAssetEntry {
      meta: DerivActiveSymbolItem;
      multipliers: number[];
    }
    const multiplierAssets: MultiplierAssetEntry[] = [];

    for (let idx = 0; idx < candidateItems.length; idx += 1) {
      if (signal?.aborted) break;
      const item = candidateItems[idx];

      onProgress?.({
        phase: 'CHECKING_MULTIPLIERS',
        message: `Verificando contracts_for (${idx + 1}/${candidateItems.length}): ${item.symbol}...`,
        completedSteps: idx,
        totalSteps: candidateItems.length,
        currentSymbol: item.symbol,
        currentTimeframe: null,
        multiplierAssetsFound: multiplierAssets.length,
        cacheHits,
        networkDownloads,
        partialRowsCount: 0,
      });

      let probe: ContractsForMultiplierProbe | null = !ignoreCache
        ? await getCachedBatchContractsFor(item.symbol, cacheTtlMs)
        : null;

      if (!probe) {
        if (contractsForFetcher) {
          probe = await contractsForFetcher(item.symbol);
        } else if (client) {
          const cfRes = await client.sendReadOnlyRequest(
            buildDerivContractsForRequest(item.symbol),
            signal
          );
          probe = cfRes
            ? parseDerivContractsForMultipliers(item.symbol, cfRes)
            : {
                symbol: item.symbol,
                status: 'NO_MULTIPLIER',
                hasMultiplier: false,
                supportedMultipliers: [],
                reason: 'Sem resposta de contracts_for',
              };
        }
        if (probe) {
          await putCachedBatchContractsFor(item.symbol, probe);
        }
      }

      if (
        probe &&
        probe.hasMultiplier &&
        probe.status === 'MULTIPLIER_READY' &&
        hasValidLiveMultipliers(probe.supportedMultipliers)
      ) {
        multiplierAssets.push({
          meta: item,
          multipliers: [...probe.supportedMultipliers],
        });
      }
    }

    // Passo 3: Baixar TODO o histórico paginado (M15, H1, H4) com cache local e rodar o motor único do ao vivo
    const totalPairs = multiplierAssets.length * timeframes.length;
    let completedPairs = 0;

    for (const entry of multiplierAssets) {
      if (signal?.aborted) break;

      // Passo 2.5: Obter comissão real do ativo via cotação `proposal` (somente leitura) caso ainda não medida.
      // Se indisponível, o motor marca a linha como `CUSTO_NAO_MEDIDO` e impede qualquer aprovação.
      const baseSpec = resolveOmniV10AssetSpec(entry.meta.symbol, entry.meta, entry.multipliers);
      const existingComm = getRealCommissionStats(
        workingRealCostStore,
        entry.meta.symbol,
        baseSpec.estimatedCommissionBps
      );
      if (!existingComm) {
        const cachedComm = !ignoreCache
          ? await getCachedBatchProposalCommission(entry.meta.symbol, cacheTtlMs)
          : null;
        if (cachedComm) {
          workingRealCostStore = recordMeasuredCommission(workingRealCostStore, {
            symbol: entry.meta.symbol,
            stakeUsd: cachedComm.stakeUsd,
            multiplier: cachedComm.multiplier,
            measuredCommissionUsd: cachedComm.commissionUsd,
            estimatedCommissionBps: baseSpec.estimatedCommissionBps,
            timestamp: cachedComm.fetchedAt,
          });
          onRealCostStoreUpdated?.(workingRealCostStore);
        } else {
          const probeStakeUsd = 10;
          const probeMultiplier = entry.multipliers[0];
          let measuredCommissionUsd: number | null = null;
          if (proposalCommissionFetcher) {
            measuredCommissionUsd = await proposalCommissionFetcher({
              symbol: entry.meta.symbol,
              multiplier: probeMultiplier,
              stakeUsd: probeStakeUsd,
            });
          } else if (client) {
            const propRes = await client.sendReadOnlyRequest(
              buildDerivMultiplierProposalRequest({
                symbol: entry.meta.symbol,
                side: 'MULTUP',
                stakeUsd: probeStakeUsd,
                multiplier: probeMultiplier,
                currency: 'USD',
              }),
              signal
            );
            measuredCommissionUsd = parseProposalCommissionUsd(propRes);
          }

          if (
            measuredCommissionUsd !== null &&
            Number.isFinite(measuredCommissionUsd) &&
            measuredCommissionUsd >= 0
          ) {
            const fetchedAt = Date.now();
            await putCachedBatchProposalCommission({
              symbol: entry.meta.symbol,
              multiplier: probeMultiplier,
              stakeUsd: probeStakeUsd,
              commissionUsd: measuredCommissionUsd,
              fetchedAt,
            });
            workingRealCostStore = recordMeasuredCommission(workingRealCostStore, {
              symbol: entry.meta.symbol,
              stakeUsd: probeStakeUsd,
              multiplier: probeMultiplier,
              measuredCommissionUsd,
              estimatedCommissionBps: baseSpec.estimatedCommissionBps,
              timestamp: fetchedAt,
            });
            onRealCostStoreUpdated?.(workingRealCostStore);
          }
        }
      }

      for (const tf of timeframes) {
        if (signal?.aborted) break;

        onProgress?.({
          phase: 'DOWNLOADING_AND_EVALUATING',
          message: `Baixando/avaliando ${entry.meta.symbol} ${tf} (${completedPairs + 1}/${totalPairs})...`,
          completedSteps: completedPairs,
          totalSteps: Math.max(1, totalPairs),
          currentSymbol: entry.meta.symbol,
          currentTimeframe: tf,
          multiplierAssetsFound: multiplierAssets.length,
          cacheHits,
          networkDownloads,
          partialRowsCount: allRawRows.length,
        });

        let candles: RawOhlcCandle[] = [];
        let fromCache = false;
        let dataError: string | null = null;

        const cachedSeries = !ignoreCache
          ? await getCachedBatchCandles(entry.meta.symbol, tf, cacheTtlMs)
          : null;

        if (cachedSeries && cachedSeries.candles.length > 0) {
          candles = cachedSeries.candles;
          fromCache = true;
          cacheHits += 1;
        } else {
          // Download paginado reverso completo até a Deriv esgotar o histórico disponível
          const byEpoch = new Map<number, RawOhlcCandle>();
          let endCursor: 'latest' | number = 'latest';
          let pagesFetched = 0;
          const granularitySec = OMNI_V10_TIMEFRAME_SECONDS[tf];

          for (let page = 0; page < maxPagesPerPair; page += 1) {
            if (signal?.aborted) break;

            let chunk: RawOhlcCandle[] = [];
            if (candlesPageFetcher) {
              chunk = await candlesPageFetcher({
                symbol: entry.meta.symbol,
                timeframe: tf,
                endCursor,
                pageSize: DERIV_HISTORY_PAGE_SIZE,
              });
            } else if (client) {
              const res = await client.sendReadOnlyRequest(
                {
                  ticks_history: entry.meta.symbol,
                  adjust_start_time: 1,
                  count: DERIV_HISTORY_PAGE_SIZE,
                  end: endCursor,
                  granularity: granularitySec,
                  style: 'candles',
                },
                signal,
                12000
              );
              chunk = parseRawCandlesFromResponse(res);
            }

            if (chunk.length === 0) break;

            pagesFetched += 1;
            let oldestTs = Infinity;
            let added = 0;
            for (const c of chunk) {
              if (!byEpoch.has(c.timestamp)) {
                byEpoch.set(c.timestamp, c);
                added += 1;
              }
              if (c.timestamp < oldestTs) oldestTs = c.timestamp;
            }

            onProgress?.({
              phase: 'DOWNLOADING_AND_EVALUATING',
              message: `${entry.meta.symbol} ${tf}: pág. ${pagesFetched} (${byEpoch.size.toLocaleString('pt-BR')} velas)...`,
              completedSteps: completedPairs,
              totalSteps: Math.max(1, totalPairs),
              currentSymbol: entry.meta.symbol,
              currentTimeframe: tf,
              multiplierAssetsFound: multiplierAssets.length,
              cacheHits,
              networkDownloads,
              partialRowsCount: allRawRows.length,
            });

            if (added === 0 || !Number.isFinite(oldestTs)) break;
            // Se a página retornou bem menos que o solicitado, chegamos ao início do histórico da Deriv
            if (chunk.length < Math.floor(DERIV_HISTORY_PAGE_SIZE * 0.5) && page >= 1) {
              endCursor = Math.floor(oldestTs / 1000) - 1;
              // Faz no máximo mais uma checagem se o servidor devolveu chunk parcial, depois para naturalmente quando added===0
              if (chunk.length < 100) break;
            } else {
              endCursor = Math.floor(oldestTs / 1000) - 1;
            }
          }

          candles = Array.from(byEpoch.values()).sort((a, b) => a.timestamp - b.timestamp);
          networkDownloads += 1;

          if (candles.length > 0) {
            const fromTs = candles[0].timestamp;
            const toTs = candles[candles.length - 1].timestamp;
            const spanDays =
              toTs > fromTs ? Number(((toTs - fromTs) / 86_400_000).toFixed(2)) : 0;
            await putCachedBatchCandles({
              key: buildBatchCandleCacheKey(entry.meta.symbol, tf),
              symbol: entry.meta.symbol,
              timeframe: tf,
              candles,
              fetchedAt: Date.now(),
              fromTs,
              toTs,
              spanDays,
              pagesFetched,
            });
          } else {
            dataError = `A Deriv não retornou velas ${tf} para ${entry.meta.symbol}.`;
          }
        }

        // Cede o event loop brevemente antes de avaliar para manter a UI fluida
        await new Promise((r) => setTimeout(r, 0));

        const pairRows = evaluateBatchSymbolTimeframe({
          symbol: entry.meta.symbol,
          timeframe: tf,
          rawCandles: candles,
          realMultipliers: entry.multipliers,
          config,
          realCostStore: workingRealCostStore,
          activeSymbolMeta: entry.meta,
          fromCache,
          dataError,
        });

        allRawRows.push(...pairRows);
        onPairEvaluated?.(pairRows);
        completedPairs += 1;
      }
    }

    onProgress?.({
      phase: 'APPLYING_CORRECTION',
      message: `Aplicando bootstrap por blocos e correção para ${allRawRows.length} hipóteses testadas...`,
      completedSteps: totalPairs,
      totalSteps: Math.max(1, totalPairs),
      currentSymbol: null,
      currentTimeframe: null,
      multiplierAssetsFound: multiplierAssets.length,
      cacheHits,
      networkDownloads,
      partialRowsCount: allRawRows.length,
    });

    const summary = buildBatchBacktestSummary({
      startedAt,
      completedAt: Date.now(),
      timeframes: [...timeframes],
      totalMultiplierAssets: multiplierAssets.length,
      totalSymbolTimeframePairs: completedPairs,
      cacheHits,
      networkDownloads,
      rawRows: allRawRows,
    });

    onProgress?.({
      phase: 'DONE',
      message: `Concluído: ${summary.totalMultiplierAssets} ativos Multiplier, ${summary.totalHypothesesTested} hipóteses avaliadas (${summary.approvedRows} aprovadas após correção).`,
      completedSteps: totalPairs,
      totalSteps: Math.max(1, totalPairs),
      currentSymbol: null,
      currentTimeframe: null,
      multiplierAssetsFound: multiplierAssets.length,
      cacheHits,
      networkDownloads,
      partialRowsCount: summary.rows.length,
    });

    return summary;
  } finally {
    client?.close();
  }
}
