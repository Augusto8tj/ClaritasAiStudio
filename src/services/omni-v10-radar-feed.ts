/**
 * Apex Omni-Desk v10 — Feed WebSocket Multiplexado do Radar Simultâneo Top 8
 *
 * Mantém UMA ÚNICA conexão WebSocket pública oficial com a Deriv (`PUBLIC_DERIV_WS_URL`)
 * assinando até 8 ativos simultâneos com fila limitada (280ms entre requisições), buffers 100% isolados por símbolo
 * e disparo exato em fechamento de vela (`open_time > formingBar.open_time`), sem jamais misturar timeframes.
 */

import { getTimeframeBarDurationMs } from '@/engines/omni-v10-quant-engine';
import { PUBLIC_DERIV_WS_URL } from '@/services/omni-v10-deriv-bridge';
import type { OmniV10Candle, OmniV10Timeframe } from '@/types/omni-desk-v10';

const RADAR_MAX_CLOSED_CANDLES = 240;
const RADAR_INITIAL_CANDLE_COUNT = 160;
const RADAR_SUB_PACING_MS = 280;

export type RadarFeedConnectionState = 'IDLE' | 'CONNECTING' | 'LIVE' | 'RECONNECTING' | 'ERROR';

export interface RadarLiveFormingBar {
  symbol: string;
  timeframe: OmniV10Timeframe;
  openTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  epochMs: number;
}

export interface OmniV10RadarFeedCallbacks {
  onConnectionChange?: (state: RadarFeedConnectionState) => void;
  onHistoryLoaded?: (
    symbol: string,
    timeframe: OmniV10Timeframe,
    closedCandles: OmniV10Candle[],
    formingBar: RadarLiveFormingBar | null
  ) => void;
  onLiveBarUpdate?: (bar: RadarLiveFormingBar) => void;
  onClosedBar?: (params: {
    symbol: string;
    timeframe: OmniV10Timeframe;
    closedCandles: OmniV10Candle[];
    closedBar: OmniV10Candle;
    latestPrice: number;
  }) => void;
  onSymbolError?: (symbol: string, message: string) => void;
}

interface SymbolStreamBuffer {
  symbol: string;
  timeframe: OmniV10Timeframe;
  subscriptionId: string | null;
  closedCandles: OmniV10Candle[];
  formingBar: RadarLiveFormingBar | null;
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
  private activeSymbols: string[] = [];
  private activeTimeframe: OmniV10Timeframe = 'H1';
  private buffers = new Map<string, SymbolStreamBuffer>();
  private reqIdCounter = 90_000;
  private pendingReqMap = new Map<number, { symbol: string; timeframe: OmniV10Timeframe }>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private subscribeQueueTimers: Array<ReturnType<typeof setTimeout>> = [];
  private reconnectAttempts = 0;
  private callbacks: OmniV10RadarFeedCallbacks;

  constructor(callbacks: OmniV10RadarFeedCallbacks) {
    this.callbacks = callbacks;
  }

  public updateCallbacks(callbacks: OmniV10RadarFeedCallbacks): void {
    this.callbacks = callbacks;
  }

  public start(symbols: string[], timeframe: OmniV10Timeframe): void {
    if (this.disposed) return;
    const cleanSymbols = Array.from(new Set(symbols.filter(Boolean))).slice(0, 8);
    const timeframeChanged = this.activeTimeframe !== timeframe;
    const prevSet = new Set(this.activeSymbols);
    const nextSet = new Set(cleanSymbols);

    this.activeSymbols = cleanSymbols;
    this.activeTimeframe = timeframe;

    if (cleanSymbols.length === 0) {
      this.closeSocket();
      this.buffers.clear();
      this.callbacks.onConnectionChange?.('IDLE');
      return;
    }

    if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
      this.buffers.clear();
      this.connect();
      return;
    }

    if (this.ws.readyState === WebSocket.CONNECTING) {
      // Ao abrir, `onopen` assinará `this.activeSymbols` e `this.activeTimeframe`
      if (timeframeChanged) this.buffers.clear();
      return;
    }

    // WS já está OPEN
    if (timeframeChanged) {
      this.clearSubscribeQueue();
      this.pendingReqMap.clear();
      this.buffers.clear();
      this.sendJson({ forget_all: 'candles' });
      this.enqueueSubscriptions(cleanSymbols, timeframe);
      return;
    }

    // Mesma granularidade: cancela apenas símbolos removidos e assina apenas os novos
    for (const oldSym of prevSet) {
      if (!nextSet.has(oldSym)) {
        const buf = this.buffers.get(oldSym);
        if (buf?.subscriptionId) {
          this.sendJson({ forget: buf.subscriptionId });
        }
        this.buffers.delete(oldSym);
      }
    }

    const toSubscribe = cleanSymbols.filter((sym) => !this.buffers.has(sym));
    if (toSubscribe.length > 0) {
      this.enqueueSubscriptions(toSubscribe, timeframe);
    }
  }

  public stop(): void {
    this.clearSubscribeQueue();
    this.clearTimers();
    this.closeSocket();
    this.buffers.clear();
    this.pendingReqMap.clear();
    this.callbacks.onConnectionChange?.('IDLE');
  }

  public dispose(): void {
    this.disposed = true;
    this.stop();
  }

  private connect(): void {
    if (this.disposed || typeof WebSocket === 'undefined') return;
    this.clearTimers();
    this.clearSubscribeQueue();
    this.callbacks.onConnectionChange?.(this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING');

    try {
      const ws = new WebSocket(PUBLIC_DERIV_WS_URL);
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed || this.ws !== ws) return;
        this.reconnectAttempts = 0;
        this.callbacks.onConnectionChange?.('LIVE');
        this.startPing();
        if (this.activeSymbols.length > 0) {
          this.enqueueSubscriptions(this.activeSymbols, this.activeTimeframe);
        }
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
        this.clearSubscribeQueue();
        if (this.disposed || this.activeSymbols.length === 0) return;
        this.scheduleReconnect();
      };
    } catch {
      this.callbacks.onConnectionChange?.('ERROR');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.activeSymbols.length === 0) return;
    const delayMs = Math.min(15_000, 2_000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.callbacks.onConnectionChange?.('RECONNECTING');
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.disposed && this.activeSymbols.length > 0) {
        this.connect();
      }
    }, delayMs);
  }

  private enqueueSubscriptions(symbols: string[], timeframe: OmniV10Timeframe): void {
    const granularitySec = Math.round(getTimeframeBarDurationMs(timeframe) / 1000);
    symbols.forEach((symbol, index) => {
      const timer = setTimeout(() => {
        if (this.disposed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
        if (!this.activeSymbols.includes(symbol) || this.activeTimeframe !== timeframe) return;
        const reqId = ++this.reqIdCounter;
        this.pendingReqMap.set(reqId, { symbol, timeframe });
        this.buffers.set(symbol, {
          symbol,
          timeframe,
          subscriptionId: null,
          closedCandles: [],
          formingBar: null,
        });
        this.sendJson({
          ticks_history: symbol,
          adjust_start_time: 1,
          count: RADAR_INITIAL_CANDLE_COUNT,
          end: 'latest',
          granularity: granularitySec,
          style: 'candles',
          subscribe: 1,
          req_id: reqId,
        });
      }, index * RADAR_SUB_PACING_MS);
      this.subscribeQueueTimers.push(timer);
    });
  }

  private handleMessage(msg: Record<string, unknown>): void {
    const reqId = typeof msg.req_id === 'number' ? msg.req_id : null;
    const errorObj = msg.error as { message?: string } | undefined;

    if (errorObj) {
      const pending = reqId !== null ? this.pendingReqMap.get(reqId) : undefined;
      if (reqId !== null) this.pendingReqMap.delete(reqId);
      if (pending && pending.timeframe === this.activeTimeframe) {
        this.callbacks.onSymbolError?.(
          pending.symbol,
          errorObj.message ?? 'Erro na assinatura de velas Deriv'
        );
      }
      return;
    }

    const msgType = typeof msg.msg_type === 'string' ? msg.msg_type : '';
    const subObj = msg.subscription as { id?: string } | undefined;
    const subId = typeof subObj?.id === 'string' ? subObj.id : null;

    if (msgType === 'candles' && Array.isArray(msg.candles)) {
      const echoReq = msg.echo_req as { ticks_history?: string } | undefined;
      const pending = reqId !== null ? this.pendingReqMap.get(reqId) : undefined;
      if (reqId !== null) this.pendingReqMap.delete(reqId);

      const symbol = pending?.symbol ?? (typeof echoReq?.ticks_history === 'string' ? echoReq.ticks_history : null);
      const tf = pending?.timeframe ?? this.activeTimeframe;
      if (!symbol || tf !== this.activeTimeframe || !this.activeSymbols.includes(symbol)) {
        if (subId) this.sendJson({ forget: subId });
        return;
      }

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
        parsed.push(makeRawCandle(epoch * 1000, open, high, low, close, tf));
      }

      // Última vela do snapshot inicial pode ainda estar em formação
      const closedCandles = parsed.length > 1 ? parsed.slice(0, -1).slice(-RADAR_MAX_CLOSED_CANDLES) : [];
      const lastBar = parsed.length > 0 ? parsed[parsed.length - 1] : null;
      const formingBar: RadarLiveFormingBar | null = lastBar
        ? {
            symbol,
            timeframe: tf,
            openTimeMs: lastBar.timestamp,
            open: lastBar.open,
            high: lastBar.high,
            low: lastBar.low,
            close: lastBar.close,
            epochMs: Date.now(),
          }
        : null;

      this.buffers.set(symbol, {
        symbol,
        timeframe: tf,
        subscriptionId: subId,
        closedCandles,
        formingBar,
      });

      this.callbacks.onHistoryLoaded?.(symbol, tf, [...closedCandles], formingBar);
      return;
    }

    if (msgType === 'ohlc' && msg.ohlc && typeof msg.ohlc === 'object') {
      const ohlc = msg.ohlc as {
        id?: string;
        symbol?: string;
        open_time?: number | string;
        epoch?: number | string;
        open?: number | string;
        high?: number | string;
        low?: number | string;
        close?: number | string;
        granularity?: number | string;
      };
      const symbol = typeof ohlc.symbol === 'string' ? ohlc.symbol : null;
      if (!symbol) return;

      const resolvedSubId = subId ?? (typeof ohlc.id === 'string' ? ohlc.id : null);
      const buf = this.buffers.get(symbol);
      if (!buf || buf.timeframe !== this.activeTimeframe) {
        if (resolvedSubId) this.sendJson({ forget: resolvedSubId });
        return;
      }
      if (resolvedSubId && !buf.subscriptionId) {
        buf.subscriptionId = resolvedSubId;
      }

      const expectedGranularitySec = Math.round(getTimeframeBarDurationMs(buf.timeframe) / 1000);
      const frameGranularity = Number(ohlc.granularity);
      if (Number.isFinite(frameGranularity) && frameGranularity !== expectedGranularitySec) {
        return;
      }

      const openTimeMs = Number(ohlc.open_time) * 1000;
      const epochMs = Number(ohlc.epoch) * 1000;
      const open = Number(ohlc.open);
      const high = Number(ohlc.high);
      const low = Number(ohlc.low);
      const close = Number(ohlc.close);

      if (
        !Number.isFinite(openTimeMs) ||
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close)
      ) {
        return;
      }

      const prevForming = buf.formingBar;

      // Detecta virada exata de vela: a vela anterior acabou de fechar!
      if (prevForming && openTimeMs > prevForming.openTimeMs) {
        const alreadyRecorded =
          buf.closedCandles.length > 0 &&
          buf.closedCandles[buf.closedCandles.length - 1].timestamp >= prevForming.openTimeMs;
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

          const nextForming: RadarLiveFormingBar = {
            symbol,
            timeframe: buf.timeframe,
            openTimeMs,
            open,
            high,
            low,
            close,
            epochMs: Number.isFinite(epochMs) ? epochMs : Date.now(),
          };
          buf.formingBar = nextForming;

          this.callbacks.onClosedBar?.({
            symbol,
            timeframe: buf.timeframe,
            closedCandles: [...buf.closedCandles],
            closedBar,
            latestPrice: close,
          });
          this.callbacks.onLiveBarUpdate?.(nextForming);
          return;
        }
      }

      const updatedForming: RadarLiveFormingBar = {
        symbol,
        timeframe: buf.timeframe,
        openTimeMs,
        open,
        high,
        low,
        close,
        epochMs: Number.isFinite(epochMs) ? epochMs : Date.now(),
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

  private clearSubscribeQueue(): void {
    for (const t of this.subscribeQueueTimers) clearTimeout(t);
    this.subscribeQueueTimers = [];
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
        this.ws.send(JSON.stringify({ forget_all: 'candles' }));
      }
      this.ws.close();
    } catch {
      // Ignora erro ao fechar
    }
    this.ws = null;
  }
}
