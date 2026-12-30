/**
 * Apex Omni-Desk v10 — Feed WebSocket Multiplexado do Radar Simultâneo
 * (Top 8 Single-TF em Real/Piloto · Até 16 vagas Multi-Timeframe M5/M15/H1/H4 em Paper/Demo)
 *
 * Arquitetura respeitando o limite de assinaturas da Deriv:
 * 1. Mantém UMA ÚNICA conexão WebSocket pública oficial com a Deriv (`PUBLIC_DERIV_WS_URL`).
 * 2. Deduplica assinaturas ao vivo por SÍMBOLO ÚNICO: abre no máximo 1 stream `ticks` por ativo único
 *    (ex.: 4 ativos × 4 TFs = 16 vagas usando apenas 4 assinaturas Deriv; 8 ativos × 2 TFs = 8 assinaturas;
 *    teto rígido `MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS = 16`).
 * 3. Carrega o histórico OHLC de cada par `(symbol, timeframe)` com `ticks_history` avulso (sem abrir
 *    assinatura duplicada de `candles`), cadenciado a 280ms para respeitar rate-limit da Deriv.
 * 4. Cada vaga `(symbol, timeframe)` possui buffer de velas fechadas, vela em formação e detecção de
 *    fechamento 100% isolados, atualizados pelo tick oficial do ativo no instante exato da virada de barra.
 */

import { getTimeframeBarDurationMs } from '@/engines/omni-v10-quant-engine';
import {
  buildRadarSlotKey,
  MAX_RADAR_MULTI_TF_SLOTS,
  MAX_RADAR_WATCHLIST_SLOTS,
} from '@/engines/omni-v10-radar';
import {
  buildDerivContractsForRequest,
  hasValidLiveMultipliers,
  parseDerivContractsForMultipliers,
  PUBLIC_DERIV_WS_URL,
} from '@/services/omni-v10-deriv-bridge';
import type {
  OmniV10Candle,
  OmniV10RadarSlotSpec,
  OmniV10Timeframe,
} from '@/types/omni-desk-v10';

const RADAR_MAX_CLOSED_CANDLES = 240;
const RADAR_INITIAL_CANDLE_COUNT = 160;
const RADAR_REQ_PACING_MS = 280;

/** Limite conservador de assinaturas `ticks` simultâneas na conexão pública Deriv do Radar. */
export const MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS = 16;

export type RadarFeedConnectionState = 'IDLE' | 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'ERROR';

export interface RadarLiveFormingBar {
  slotKey: string;
  symbol: string;
  timeframe: OmniV10Timeframe;
  openTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  epochMs: number;
}

export interface RadarSymbolTickEvent {
  symbol: string;
  price: number;
  epochMs: number;
}

export interface RadarFeedSubscriptionStats {
  activeSlotsCount: number;
  uniqueSymbolsCount: number;
  activeLiveSubscriptionsCount: number;
  maxDerivSubscriptions: number;
  droppedSlotsCount: number;
}

export interface MultiTimeframeSubscriptionPlan {
  acceptedSlots: OmniV10RadarSlotSpec[];
  uniqueSymbols: string[];
  droppedSlots: OmniV10RadarSlotSpec[];
  maxSlots: number;
  maxLiveSubscriptions: number;
}

/**
 * Planeja as assinaturas multi-timeframe respeitando simultaneamente:
 * - teto de vagas (`maxSlots`, até 16),
 * - deduplicação de pares `(symbol, timeframe)`,
 * - teto de assinaturas únicas de `ticks` na Deriv (`maxLiveSubscriptions`).
 */
export function planMultiTimeframeSubscriptions(params: {
  slots: ReadonlyArray<OmniV10RadarSlotSpec>;
  maxSlots?: number;
  maxLiveSubscriptions?: number;
}): MultiTimeframeSubscriptionPlan {
  const maxSlots = Math.max(
    1,
    Math.min(MAX_RADAR_MULTI_TF_SLOTS, Math.floor(params.maxSlots ?? MAX_RADAR_MULTI_TF_SLOTS))
  );
  const maxLiveSubscriptions = Math.max(
    1,
    Math.min(
      MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS,
      Math.floor(params.maxLiveSubscriptions ?? MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS)
    )
  );

  const acceptedSlots: OmniV10RadarSlotSpec[] = [];
  const droppedSlots: OmniV10RadarSlotSpec[] = [];
  const seenKeys = new Set<string>();
  const uniqueSymbolSet = new Set<string>();

  for (const raw of params.slots) {
    const symbol = raw.symbol?.trim();
    const timeframe = raw.timeframe;
    if (!symbol) continue;
    const key = buildRadarSlotKey(symbol, timeframe);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    if (acceptedSlots.length >= maxSlots) {
      droppedSlots.push({ symbol, timeframe });
      continue;
    }

    if (!uniqueSymbolSet.has(symbol) && uniqueSymbolSet.size >= maxLiveSubscriptions) {
      droppedSlots.push({ symbol, timeframe });
      continue;
    }

    uniqueSymbolSet.add(symbol);
    acceptedSlots.push({ symbol, timeframe });
  }

  return {
    acceptedSlots,
    uniqueSymbols: Array.from(uniqueSymbolSet),
    droppedSlots,
    maxSlots,
    maxLiveSubscriptions,
  };
}

export interface OmniV10RadarFeedCallbacks {
  onConnectionChange?: (state: RadarFeedConnectionState) => void;
  onSubscriptionStatsChange?: (stats: RadarFeedSubscriptionStats) => void;
  onHistoryLoaded?: (
    symbol: string,
    timeframe: OmniV10Timeframe,
    closedCandles: OmniV10Candle[],
    formingBar: RadarLiveFormingBar | null
  ) => void;
  onLiveBarUpdate?: (bar: RadarLiveFormingBar) => void;
  onSymbolTick?: (tick: RadarSymbolTickEvent) => void;
  onClosedBar?: (params: {
    symbol: string;
    timeframe: OmniV10Timeframe;
    closedCandles: OmniV10Candle[];
    closedBar: OmniV10Candle;
    latestPrice: number;
  }) => void;
  onSymbolMultipliersLoaded?: (symbol: string, multipliers: number[]) => void;
  onSymbolError?: (symbol: string, message: string, timeframe?: OmniV10Timeframe) => void;
}

interface SlotCandleBuffer {
  slotKey: string;
  symbol: string;
  timeframe: OmniV10Timeframe;
  granularityMs: number;
  historyLoaded: boolean;
  closedCandles: OmniV10Candle[];
  formingBar: RadarLiveFormingBar | null;
}

interface SymbolTickSubscription {
  symbol: string;
  subscriptionId: string | null;
  lastPrice: number | null;
}

function makeRawCandle(
  openTimeMs: number,
  open: number,
  high: number,
  low: number,
  close: number,
  timeframe: OmniV10Timeframe
): OmniV10Candle {
  return {
    timestamp: openTimeMs,
    open,
    high,
    low,
    close,
    tickVolume: 1,
    vwap: close,
    keltnerMid: close,
    keltnerUpper: close,
    keltnerLower: close,
    atr: 0,
    kalmanPrice: close,
    kalmanVelocity: 0,
    kalmanInnovationZ: 0,
    kaufmanEr: 0,
    timeframe,
  };
}

export class OmniV10MultiAssetRadarFeed {
  private ws: WebSocket | null = null;
  private disposed = false;
  private activeSlots: OmniV10RadarSlotSpec[] = [];
  private activeSlotKeys = new Set<string>();
  private activeUniqueSymbols: string[] = [];
  private droppedSlotsCount = 0;

  /** Buffers 100% isolados por vaga `${symbol}::${timeframe}`. */
  private slotBuffers = new Map<string, SlotCandleBuffer>();
  /** Assinaturas ao vivo deduplicadas por símbolo único (máx 1 `ticks` por ativo). */
  private symbolTickSubs = new Map<string, SymbolTickSubscription>();

  private reqIdCounter = 90_000;
  private pendingHistoryReqs = new Map<
    number,
    { slotKey: string; symbol: string; timeframe: OmniV10Timeframe }
  >();
  private pendingTickSubReqs = new Map<number, { symbol: string }>();
  private pendingContractsForReqs = new Map<number, { symbol: string }>();
  private loadedMultipliersBySymbol = new Map<string, number[]>();

  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private requestQueueTimers: Array<ReturnType<typeof setTimeout>> = [];
  private reconnectAttempts = 0;
  private callbacks: OmniV10RadarFeedCallbacks;

  constructor(callbacks: OmniV10RadarFeedCallbacks) {
    this.callbacks = callbacks;
  }

  public updateCallbacks(callbacks: OmniV10RadarFeedCallbacks): void {
    this.callbacks = callbacks;
  }

  public getSubscriptionStats(): RadarFeedSubscriptionStats {
    let activeLiveSubscriptionsCount = 0;
    for (const sub of this.symbolTickSubs.values()) {
      if (sub.subscriptionId) activeLiveSubscriptionsCount += 1;
    }
    return {
      activeSlotsCount: this.activeSlots.length,
      uniqueSymbolsCount: this.activeUniqueSymbols.length,
      activeLiveSubscriptionsCount,
      maxDerivSubscriptions: MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS,
      droppedSlotsCount: this.droppedSlotsCount,
    };
  }

  /** Compatibilidade legada Top 8 Single-TF (usada em Real / Piloto Real). */
  public start(symbols: string[], timeframe: OmniV10Timeframe): void {
    const cleanSymbols = Array.from(new Set(symbols.filter(Boolean))).slice(
      0,
      MAX_RADAR_WATCHLIST_SLOTS
    );
    this.startSlots(
      cleanSymbols.map((symbol) => ({ symbol, timeframe })),
      MAX_RADAR_WATCHLIST_SLOTS
    );
  }

  /** Inicia ou reconcilia até 16 vagas multi-timeframe `(symbol, timeframe)` com 1 assinatura `ticks` por ativo único. */
  public startSlots(
    slots: ReadonlyArray<OmniV10RadarSlotSpec>,
    maxSlots = MAX_RADAR_MULTI_TF_SLOTS
  ): void {
    if (this.disposed) return;

    const plan = planMultiTimeframeSubscriptions({
      slots,
      maxSlots,
      maxLiveSubscriptions: MAX_DERIV_RADAR_LIVE_SUBSCRIPTIONS,
    });

    const nextSlotKeys = new Set(
      plan.acceptedSlots.map((s) => buildRadarSlotKey(s.symbol, s.timeframe))
    );
    const nextUniqueSymbolSet = new Set(plan.uniqueSymbols);

    const prevSlotKeys = new Set(this.activeSlotKeys);
    const prevUniqueSymbols = new Set(this.activeUniqueSymbols);

    this.activeSlots = plan.acceptedSlots;
    this.activeSlotKeys = nextSlotKeys;
    this.activeUniqueSymbols = plan.uniqueSymbols;
    this.droppedSlotsCount = plan.droppedSlots.length;

    if (this.activeSlots.length === 0) {
      this.closeSocket();
      this.slotBuffers.clear();
      this.symbolTickSubs.clear();
      this.pendingHistoryReqs.clear();
      this.pendingTickSubReqs.clear();
      this.callbacks.onConnectionChange?.('IDLE');
      this.emitStats();
      return;
    }

    if (
      !this.ws ||
      this.ws.readyState === WebSocket.CLOSED ||
      this.ws.readyState === WebSocket.CLOSING
    ) {
      this.slotBuffers.clear();
      this.symbolTickSubs.clear();
      this.pendingHistoryReqs.clear();
      this.pendingTickSubReqs.clear();
      this.connect();
      this.emitStats();
      return;
    }

    if (this.ws.readyState === WebSocket.CONNECTING) {
      // Ao abrir, `onopen` inicializará todas as vagas e símbolos únicos atuais
      this.slotBuffers.clear();
      this.symbolTickSubs.clear();
      this.emitStats();
      return;
    }

    // WS já está OPEN — reconcilia incrementalmente sem derrubar assinaturas já ativas
    for (const oldKey of prevSlotKeys) {
      if (!nextSlotKeys.has(oldKey)) {
        this.slotBuffers.delete(oldKey);
      }
    }

    for (const oldSym of prevUniqueSymbols) {
      if (!nextUniqueSymbolSet.has(oldSym)) {
        const sub = this.symbolTickSubs.get(oldSym);
        if (sub?.subscriptionId) {
          this.sendJson({ forget: sub.subscriptionId });
        }
        this.symbolTickSubs.delete(oldSym);
      }
    }

    const newSlots = this.activeSlots.filter(
      (s) => !this.slotBuffers.has(buildRadarSlotKey(s.symbol, s.timeframe))
    );
    const newSymbols = this.activeUniqueSymbols.filter((sym) => !this.symbolTickSubs.has(sym));

    if (newSlots.length > 0 || newSymbols.length > 0) {
      this.enqueueSyncWork(newSlots, newSymbols);
    }
    this.emitStats();
  }

  public stop(): void {
    this.clearRequestQueue();
    this.clearTimers();
    this.closeSocket();
    this.slotBuffers.clear();
    this.symbolTickSubs.clear();
    this.pendingHistoryReqs.clear();
    this.pendingTickSubReqs.clear();
    this.callbacks.onConnectionChange?.('IDLE');
    this.emitStats();
  }

  public dispose(): void {
    this.disposed = true;
    this.stop();
  }

  private emitStats(): void {
    this.callbacks.onSubscriptionStatsChange?.(this.getSubscriptionStats());
  }

  private connect(): void {
    if (this.disposed || typeof WebSocket === 'undefined') return;
    this.clearTimers();
    this.clearRequestQueue();
    this.callbacks.onConnectionChange?.(this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING');

    try {
      const ws = new WebSocket(PUBLIC_DERIV_WS_URL);
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed || this.ws !== ws) return;
        this.reconnectAttempts = 0;
        this.callbacks.onConnectionChange?.('LIVE');
        this.startPing();
        if (this.activeSlots.length > 0) {
          this.enqueueSyncWork(this.activeSlots, this.activeUniqueSymbols);
        }
        this.emitStats();
      };

      ws.onmessage = (event) => {
        if (this.disposed || this.ws !== ws) return;
        try {
          const data = JSON.parse(String(event.data)) as Record<string, unknown>;
          this.handleMessage(data);
        } catch {
          // Ignora frame malformado
        }
      };

      ws.onerror = () => {
        if (this.disposed || this.ws !== ws) return;
        this.callbacks.onConnectionChange?.('ERROR');
      };

      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        this.clearTimers();
        this.clearRequestQueue();
        for (const sub of this.symbolTickSubs.values()) {
          sub.subscriptionId = null;
        }
        this.emitStats();
        if (this.disposed || this.activeSlots.length === 0) return;
        this.scheduleReconnect();
      };
    } catch {
      this.callbacks.onConnectionChange?.('ERROR');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.activeSlots.length === 0) return;
    const delayMs = Math.min(15_000, 2_000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.callbacks.onConnectionChange?.('RECONNECTING');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && this.activeSlots.length > 0) {
        this.connect();
      }
    }, delayMs);
  }

  /**
   * Cadencia requisições de histórico OHLC (1 por par ativo×TF, sem assinatura persistente)
   * e 1 assinatura `ticks` por ativo único (respeitando o limite de assinaturas Deriv).
   */
  private enqueueSyncWork(
    slotsToLoad: ReadonlyArray<OmniV10RadarSlotSpec>,
    symbolsToSubscribe: ReadonlyArray<string>
  ): void {
    let stepIndex = 0;

    // 0. Carrega primeiro os multiplicadores reais (`contracts_for`) de cada ativo único do Radar
    // (sem a lista real da Deriv, o motor recusa operar esse ativo).
    const symbolsNeedingMultipliers = Array.from(
      new Set([
        ...symbolsToSubscribe,
        ...slotsToLoad.map((slot) => slot.symbol),
      ])
    ).filter((symbol) => !hasValidLiveMultipliers(this.loadedMultipliersBySymbol.get(symbol)));

    for (const symbol of symbolsNeedingMultipliers) {
      const delayMs = stepIndex * RADAR_REQ_PACING_MS;
      stepIndex += 1;

      const timer = setTimeout(() => {
        if (this.disposed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        if (!this.activeUniqueSymbols.includes(symbol)) return;
        if (hasValidLiveMultipliers(this.loadedMultipliersBySymbol.get(symbol))) return;

        const reqId = ++this.reqIdCounter;
        this.pendingContractsForReqs.set(reqId, { symbol });
        this.sendJson({
          ...buildDerivContractsForRequest(symbol),
          req_id: reqId,
        });
      }, delayMs);

      this.requestQueueTimers.push(timer);
    }

    // 1. Carrega históricos OHLC de cada par (ativo, timeframe)
    for (const slot of slotsToLoad) {
      const slotKey = buildRadarSlotKey(slot.symbol, slot.timeframe);
      const granularityMs = getTimeframeBarDurationMs(slot.timeframe);
      const granularitySec = Math.round(granularityMs / 1000);
      const delayMs = stepIndex * RADAR_REQ_PACING_MS;
      stepIndex += 1;

      const timer = setTimeout(() => {
        if (this.disposed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        if (!this.activeSlotKeys.has(slotKey)) return;

        const reqId = ++this.reqIdCounter;
        this.pendingHistoryReqs.set(reqId, {
          slotKey,
          symbol: slot.symbol,
          timeframe: slot.timeframe,
        });
        this.slotBuffers.set(slotKey, {
          slotKey,
          symbol: slot.symbol,
          timeframe: slot.timeframe,
          granularityMs,
          historyLoaded: false,
          closedCandles: [],
          formingBar: null,
        });
        this.sendJson({
          ticks_history: slot.symbol,
          adjust_start_time: 1,
          count: RADAR_INITIAL_CANDLE_COUNT,
          end: 'latest',
          granularity: granularitySec,
          style: 'candles',
          req_id: reqId,
        });
      }, delayMs);

      this.requestQueueTimers.push(timer);
    }

    // 2. Assina 1 stream `ticks` por símbolo único (compartilhado por todos os timeframes desse ativo)
    for (const symbol of symbolsToSubscribe) {
      const delayMs = stepIndex * RADAR_REQ_PACING_MS;
      stepIndex += 1;

      const timer = setTimeout(() => {
        if (this.disposed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        if (!this.activeUniqueSymbols.includes(symbol)) return;
        if (this.symbolTickSubs.has(symbol)) return;

        const reqId = ++this.reqIdCounter;
        this.pendingTickSubReqs.set(reqId, { symbol });
        this.symbolTickSubs.set(symbol, {
          symbol,
          subscriptionId: null,
          lastPrice: null,
        });
        this.sendJson({
          ticks: symbol,
          subscribe: 1,
          req_id: reqId,
        });
      }, delayMs);

      this.requestQueueTimers.push(timer);
    }
  }

  private handleMessage(msg: Record<string, unknown>): void {
    const reqId = typeof msg.req_id === 'number' ? msg.req_id : null;
    const errorObj = msg.error as { code?: string; message?: string } | undefined;

    if (errorObj) {
      if (reqId !== null && this.pendingContractsForReqs.has(reqId)) {
        this.pendingContractsForReqs.delete(reqId);
        return;
      }

      if (reqId !== null && this.pendingHistoryReqs.has(reqId)) {
        const pending = this.pendingHistoryReqs.get(reqId)!;
        this.pendingHistoryReqs.delete(reqId);
        if (this.activeSlotKeys.has(pending.slotKey)) {
          this.callbacks.onSymbolError?.(
            pending.symbol,
            errorObj.message ?? 'Erro ao carregar histórico de velas Deriv',
            pending.timeframe
          );
        }
        return;
      }

      if (reqId !== null && this.pendingTickSubReqs.has(reqId)) {
        const pending = this.pendingTickSubReqs.get(reqId)!;
        this.pendingTickSubReqs.delete(reqId);
        if (errorObj.code === 'AlreadySubscribed') {
          // Stream de ticks já está ativo nessa conexão — não marca erro
          return;
        }
        this.symbolTickSubs.delete(pending.symbol);
        this.emitStats();
        if (this.activeUniqueSymbols.includes(pending.symbol)) {
          this.callbacks.onSymbolError?.(
            pending.symbol,
            errorObj.message ?? 'Erro na assinatura de ticks Deriv'
          );
        }
        return;
      }
      return;
    }

    const msgType = typeof msg.msg_type === 'string' ? msg.msg_type : '';
    const subObj = msg.subscription as { id?: string } | undefined;
    const subId = typeof subObj?.id === 'string' ? subObj.id : null;

    // 0. Resposta de multiplicadores reais (`contracts_for`) para um ativo do Radar
    if (msgType === 'contracts_for' || (reqId !== null && this.pendingContractsForReqs.has(reqId))) {
      const pending = reqId !== null ? this.pendingContractsForReqs.get(reqId) : undefined;
      if (reqId !== null) this.pendingContractsForReqs.delete(reqId);
      if (!pending) return;
      const probe = parseDerivContractsForMultipliers(pending.symbol, msg);
      if (hasValidLiveMultipliers(probe.supportedMultipliers)) {
        const sorted = [...probe.supportedMultipliers].sort((a, b) => a - b);
        this.loadedMultipliersBySymbol.set(pending.symbol, sorted);
        this.callbacks.onSymbolMultipliersLoaded?.(pending.symbol, sorted);
      }
      return;
    }

    // 1. Snapshot inicial de velas OHLC para um par (ativo, timeframe)
    if (msgType === 'candles' && Array.isArray(msg.candles)) {
      const pending = reqId !== null ? this.pendingHistoryReqs.get(reqId) : undefined;
      if (reqId !== null) this.pendingHistoryReqs.delete(reqId);
      if (!pending || !this.activeSlotKeys.has(pending.slotKey)) {
        if (subId) this.sendJson({ forget: subId });
        return;
      }

      const { slotKey, symbol, timeframe } = pending;
      const rawList = msg.candles as Array<{
        epoch?: number;
        open?: number | string;
        high?: number | string;
        low?: number | string;
        close?: number | string;
      }>;

      const parsed: OmniV10Candle[] = [];
      for (const c of rawList) {
        const epoch = Number(c.epoch);
        const open = Number(c.open);
        const high = Number(c.high);
        const low = Number(c.low);
        const close = Number(c.close);
        if (
          !Number.isFinite(epoch) ||
          !Number.isFinite(open) ||
          !Number.isFinite(high) ||
          !Number.isFinite(low) ||
          !Number.isFinite(close)
        ) {
          continue;
        }
        parsed.push(makeRawCandle(epoch * 1000, open, high, low, close, timeframe));
      }

      const closedCandles =
        parsed.length > 1 ? parsed.slice(0, -1).slice(-RADAR_MAX_CLOSED_CANDLES) : [];
      const lastBar = parsed.length > 0 ? parsed[parsed.length - 1] : null;
      const formingBar: RadarLiveFormingBar | null = lastBar
        ? {
            slotKey,
            symbol,
            timeframe,
            openTimeMs: lastBar.timestamp,
            open: lastBar.open,
            high: lastBar.high,
            low: lastBar.low,
            close: lastBar.close,
            epochMs: Date.now(),
          }
        : null;

      this.slotBuffers.set(slotKey, {
        slotKey,
        symbol,
        timeframe,
        granularityMs: getTimeframeBarDurationMs(timeframe),
        historyLoaded: true,
        closedCandles,
        formingBar,
      });

      this.callbacks.onHistoryLoaded?.(symbol, timeframe, [...closedCandles], formingBar);
      return;
    }

    // 2. Tick ao vivo único por símbolo -> alimenta todas as vagas (symbol, timeframe) desse ativo
    if (msgType === 'tick' && msg.tick && typeof msg.tick === 'object') {
      const tick = msg.tick as {
        id?: string;
        symbol?: string;
        quote?: number | string;
        epoch?: number | string;
      };
      if (reqId !== null) this.pendingTickSubReqs.delete(reqId);

      const symbol = typeof tick.symbol === 'string' ? tick.symbol : null;
      const quote = Number(tick.quote);
      const epochSec = Number(tick.epoch);
      if (!symbol || !Number.isFinite(quote) || quote <= 0 || !Number.isFinite(epochSec)) {
        return;
      }

      const resolvedSubId = subId ?? (typeof tick.id === 'string' ? tick.id : null);
      const sub = this.symbolTickSubs.get(symbol);
      if (!sub || !this.activeUniqueSymbols.includes(symbol)) {
        if (resolvedSubId) this.sendJson({ forget: resolvedSubId });
        return;
      }

      const hadSubId = Boolean(sub.subscriptionId);
      if (resolvedSubId && !sub.subscriptionId) {
        sub.subscriptionId = resolvedSubId;
        if (!hadSubId) this.emitStats();
      }
      sub.lastPrice = quote;

      const epochMs = epochSec * 1000;

      // Notifica tick consolidado do símbolo 1x (usado para Break-Even/Trailing sem duplicação por TF)
      this.callbacks.onSymbolTick?.({
        symbol,
        price: quote,
        epochMs,
      });

      // Atualiza cada vaga (symbol, timeframe) deste ativo com sua própria vela e fechamento isolado
      for (const buf of this.slotBuffers.values()) {
        if (buf.symbol !== symbol || !buf.historyLoaded) continue;
        this.applyTickToSlotBuffer(buf, quote, epochMs);
      }
    }
  }

  private applyTickToSlotBuffer(
    buf: SlotCandleBuffer,
    price: number,
    epochMs: number
  ): void {
    const bucketOpenMs = Math.floor(epochMs / buf.granularityMs) * buf.granularityMs;
    const prevForming = buf.formingBar;

    if (!prevForming) {
      const nextForming: RadarLiveFormingBar = {
        slotKey: buf.slotKey,
        symbol: buf.symbol,
        timeframe: buf.timeframe,
        openTimeMs: bucketOpenMs,
        open: price,
        high: price,
        low: price,
        close: price,
        epochMs,
      };
      buf.formingBar = nextForming;
      this.callbacks.onLiveBarUpdate?.(nextForming);
      return;
    }

    // Virada exata de vela neste timeframe: a vela anterior acabou de fechar!
    if (bucketOpenMs > prevForming.openTimeMs) {
      const alreadyRecorded =
        buf.closedCandles.length > 0 &&
        buf.closedCandles[buf.closedCandles.length - 1].timestamp >= prevForming.openTimeMs;

      const nextForming: RadarLiveFormingBar = {
        slotKey: buf.slotKey,
        symbol: buf.symbol,
        timeframe: buf.timeframe,
        openTimeMs: bucketOpenMs,
        open: price,
        high: price,
        low: price,
        close: price,
        epochMs,
      };
      buf.formingBar = nextForming;

      if (!alreadyRecorded) {
        const closedBar = makeRawCandle(
          prevForming.openTimeMs,
          prevForming.open,
          prevForming.high,
          prevForming.low,
          prevForming.close,
          buf.timeframe
        );
        buf.closedCandles = [...buf.closedCandles, closedBar].slice(-RADAR_MAX_CLOSED_CANDLES);
        this.callbacks.onClosedBar?.({
          symbol: buf.symbol,
          timeframe: buf.timeframe,
          closedCandles: [...buf.closedCandles],
          closedBar,
          latestPrice: price,
        });
      }

      this.callbacks.onLiveBarUpdate?.(nextForming);
      return;
    }

    // Mesmo bucket de vela: atualiza H/L/C da vela em formação deste timeframe
    if (bucketOpenMs === prevForming.openTimeMs) {
      const updatedForming: RadarLiveFormingBar = {
        ...prevForming,
        high: Math.max(prevForming.high, price),
        low: Math.min(prevForming.low, price),
        close: price,
        epochMs,
      };
      buf.formingBar = updatedForming;
      this.callbacks.onLiveBarUpdate?.(updatedForming);
    }
  }

  private startPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendJson({ ping: 1 });
      }
    }, 25_000);
  }

  private sendJson(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {
      // Ignora erro transitório de envio
    }
  }

  private clearRequestQueue(): void {
    for (const t of this.requestQueueTimers) clearTimeout(t);
    this.requestQueueTimers = [];
  }

  private clearTimers(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocket(): void {
    if (!this.ws) return;
    try {
      if (this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ forget_all: 'ticks' }));
        this.ws.send(JSON.stringify({ forget_all: 'candles' }));
      }
      this.ws.close();
    } catch {
      // Ignora erro ao fechar
    }
    this.ws = null;
  }
}
