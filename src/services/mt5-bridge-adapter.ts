// /src/services/mt5-bridge-adapter.ts
// Camada de abstração Universal Broker Bridge (Node.js/Browser <-> MetaTrader 5 via Ponte Python FastAPI/WebSocket)
// Inclui simulador de microestrutura institucional integrado caso o terminal MT5 local ainda não esteja conectado.

import {
  OMNI_MAGIC_NUMBER,
  findSymbolSpec,
  type Mt5AccountTelemetry,
  type Mt5BridgeConfig,
  type Mt5BridgeStatus,
  type Mt5Candle,
  type Mt5ClosedTrade,
  type Mt5Environment,
  type Mt5ModifyPositionRequest,
  type Mt5OrderRequest,
  type Mt5OrderResult,
  type Mt5Position,
  type Mt5SymbolSpec,
  type Mt5Tick,
  type TradeExitReason,
} from '@/types/mt5-omni-desk';
import {
  calculatePnlForPriceMove,
  enrichCandlesWithBands,
  roundToTick,
} from '@/engines/omni-quant-engine';

export interface BridgeCallbacks {
  onStatusChange: (status: Mt5BridgeStatus, note: string) => void;
  onTick: (tick: Mt5Tick, candles: Mt5Candle[], account: Mt5AccountTelemetry, positions: Mt5Position[]) => void;
  onPositionClosed: (trade: Mt5ClosedTrade) => void;
  onSymbolSpecUpdated?: (spec: Mt5SymbolSpec) => void;
}

interface SimPhase {
  mode: 'TREND_UP' | 'TREND_DOWN' | 'RANGE' | 'SPIKE';
  remainingTicks: number;
  driftPerTick: number;
  volMultiplier: number;
  spreadMultiplier: number;
}

const CANDLE_INTERVAL_MS = 60_000;
const MAX_STORED_CANDLES = 120;
const DERIV_PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';

export class MT5BridgeAdapter {
  private config: Mt5BridgeConfig;
  private spec: Mt5SymbolSpec;
  private callbacks: BridgeCallbacks;

  private status: Mt5BridgeStatus = 'DISCONNECTED';
  private ws: WebSocket | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private derivPingTimer: ReturnType<typeof setInterval> | null = null;
  private derivPingSentMs = 0;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempts = 0;
  private disposed = false;

  // Idempotência: evita ordens duplicadas em reconexões
  private executedOrderIds = new Set<string>();

  // Estado em memória (espelho do MT5 real ou estado autoritativo no paper/simulador)
  private candles: Mt5Candle[] = [];
  private positions: Mt5Position[] = [];
  private account: Mt5AccountTelemetry;
  private nextTicketId = 900101;
  private lastPrice: number;
  private customPaperBalance: number | undefined;
  private simPhase: SimPhase = {
    mode: 'RANGE',
    remainingTicks: 30,
    driftPerTick: 0,
    volMultiplier: 1.0,
    spreadMultiplier: 1.0,
  };

  constructor(
    initialSymbol: string,
    config: Mt5BridgeConfig,
    callbacks: BridgeCallbacks,
    initialPaperBalance?: number
  ) {
    this.spec = findSymbolSpec(initialSymbol);
    this.config = { ...config };
    this.callbacks = callbacks;
    this.customPaperBalance =
      typeof initialPaperBalance === 'number' && initialPaperBalance > 0
        ? initialPaperBalance
        : undefined;
    this.lastPrice = this.spec.basePrice;
    this.account = this.createInitialAccount(this.spec, this.customPaperBalance);
    this.seedInitialCandles();
  }

  private createInitialAccount(
    spec: Mt5SymbolSpec,
    overrideBalance?: number
  ): Mt5AccountTelemetry {
    const startBalance =
      typeof overrideBalance === 'number' && overrideBalance > 0
        ? overrideBalance
        : spec.currency === 'BRL'
          ? 2500
          : 50;
    const isLivePaper = this.config.mode === 'DERIV_LIVE_PAPER' && Boolean(spec.derivWsSymbol);
    return {
      environment: spec.environment,
      serverName:
        spec.environment === 'DERIV_MT5'
          ? isLivePaper
            ? 'Deriv.com Live Feed (Paper MT5)'
            : 'Deriv-Server-02 (Simulador)'
          : 'B3-PRD-MT5 (Simulador)',
      accountLogin: spec.environment === 'DERIV_MT5' ? 'MICRO-USD' : 'B3-LAB',
      currency: spec.currency,
      balance: startBalance,
      equity: startBalance,
      margin: 0,
      freeMargin: startBalance,
      marginLevelPct: 0,
      floatingPnl: 0,
      dailyRealizedPnl: 0,
      dailyStartBalance: startBalance,
      pingMs: isLivePaper ? 45 : 12,
      lastHeartbeatMs: Date.now(),
      isDemo: true,
    };
  }

  public setPaperCapital(amount: number): Mt5AccountTelemetry {
    const safeAmount = Math.max(10, Number.isFinite(amount) ? amount : 50);
    this.customPaperBalance = safeAmount;
    if (this.config.mode !== 'BRIDGE_LIVE') {
      this.positions = [];
      this.account = this.createInitialAccount(this.spec, safeAmount);
    }
    return { ...this.account };
  }

  private seedInitialCandles(): void {
    const now = Date.now();
    const currentBucket = Math.floor(now / CANDLE_INTERVAL_MS) * CANDLE_INTERVAL_MS;
    const raw: Mt5Candle[] = [];
    let price = this.spec.basePrice;
    const barVol = Math.max(this.spec.tickSize * 3, price * this.spec.simBarVolatility);

    // Gera 85 velas históricas realistas com fases alternadas de tendência e consolidação
    for (let i = 85; i >= 0; i -= 1) {
      const time = currentBucket - i * CANDLE_INTERVAL_MS;
      const phaseWave = Math.sin(i / 11);
      const drift = phaseWave * barVol * 0.24;
      const noise = (Math.random() - 0.5) * barVol * 1.45;
      const open = roundToTick(price, this.spec);
      const close = roundToTick(Math.max(this.spec.tickSize * 10, open + drift + noise), this.spec);
      const wickUp = Math.abs(Math.random() * barVol * 0.65);
      const wickDown = Math.abs(Math.random() * barVol * 0.65);
      const high = roundToTick(Math.max(open, close) + wickUp, this.spec);
      const low = roundToTick(Math.max(this.spec.tickSize * 5, Math.min(open, close) - wickDown), this.spec);
      const tickVolume = Math.round(35 + Math.random() * 95);
      const realVolume =
        this.spec.environment === 'B3_CVM'
          ? Math.round(120 + Math.random() * 680)
          : tickVolume;

      raw.push({
        time,
        open,
        high,
        low,
        close,
        tickVolume,
        realVolume,
        spreadPoints: this.spec.defaultSpreadPoints,
        vwap: close,
        keltnerMid: close,
        keltnerUpper: close,
        keltnerLower: close,
      });
      price = close;
    }

    this.lastPrice = price;
    this.candles = enrichCandlesWithBands(raw);
  }

  public getInitialSnapshot(): {
    spec: Mt5SymbolSpec;
    candles: Mt5Candle[];
    account: Mt5AccountTelemetry;
    positions: Mt5Position[];
    status: Mt5BridgeStatus;
  } {
    return {
      spec: this.spec,
      candles: [...this.candles],
      account: { ...this.account },
      positions: this.positions.map((p) => ({ ...p })),
      status: this.status,
    };
  }

  public start(): void {
    this.disposed = false;
    this.stopTimersAndSocket();
    if (this.config.mode === 'BRIDGE_LIVE') {
      void this.connectRealBridge();
    } else if (this.config.mode === 'DERIV_LIVE_PAPER') {
      this.connectDerivLivePaper();
    } else {
      this.startSimulationLoop();
    }
  }

  public updateConfig(nextConfig: Mt5BridgeConfig): void {
    const modeChanged = nextConfig.mode !== this.config.mode;
    const urlChanged =
      nextConfig.wsUrl !== this.config.wsUrl ||
      nextConfig.httpUrl !== this.config.httpUrl ||
      nextConfig.authToken !== this.config.authToken;
    this.config = { ...nextConfig };
    if (modeChanged || (this.config.mode === 'BRIDGE_LIVE' && urlChanged)) {
      if (this.config.mode !== 'BRIDGE_LIVE') {
        this.account = {
          ...this.account,
          serverName:
            this.spec.environment === 'DERIV_MT5'
              ? this.config.mode === 'DERIV_LIVE_PAPER' && this.spec.derivWsSymbol
                ? 'Deriv.com Live Feed (Paper MT5)'
                : 'Deriv-Server-02 (Simulador)'
              : 'B3-PRD-MT5 (Simulador)',
        };
      }
      this.start();
    }
  }

  public switchSymbol(
    nextSymbol: string,
    envFallback?: Mt5Environment,
    nextPaperCapital?: number
  ): {
    spec: Mt5SymbolSpec;
    candles: Mt5Candle[];
    account: Mt5AccountTelemetry;
    positions: Mt5Position[];
  } {
    const nextSpec = findSymbolSpec(nextSymbol, envFallback ?? this.spec.environment);
    const envChanged = nextSpec.environment !== this.spec.environment;
    this.spec = nextSpec;
    this.positions = [];

    if (typeof nextPaperCapital === 'number' && nextPaperCapital > 0) {
      this.customPaperBalance = nextPaperCapital;
    }

    if (envChanged || typeof nextPaperCapital === 'number') {
      this.account = this.createInitialAccount(nextSpec, this.customPaperBalance);
    } else {
      this.account = {
        ...this.account,
        floatingPnl: 0,
        margin: 0,
        freeMargin: this.account.balance,
        equity: this.account.balance,
        marginLevelPct: 0,
        serverName:
          nextSpec.environment === 'DERIV_MT5'
            ? this.config.mode === 'DERIV_LIVE_PAPER' && nextSpec.derivWsSymbol
              ? 'Deriv.com Live Feed (Paper MT5)'
              : 'Deriv-Server-02 (Simulador)'
            : 'B3-PRD-MT5 (Simulador)',
      };
    }

    this.seedInitialCandles();
    this.simPhase = this.pickNextSimPhase();

    if (this.config.mode === 'BRIDGE_LIVE' || this.config.mode === 'DERIV_LIVE_PAPER') {
      this.start();
    }

    return {
      spec: this.spec,
      candles: [...this.candles],
      account: { ...this.account },
      positions: [],
    };
  }

  public async testBridgeHealth(
    httpUrl: string,
    authToken: string
  ): Promise<{ ok: boolean; latencyMs: number; detail: string; serverName?: string }> {
    const t0 = performance.now();
    try {
      const cleanBase = httpUrl.replace(/\/+$/, '');
      const headers: Record<string, string> = {};
      if (authToken.trim()) {
        headers.Authorization = `Bearer ${authToken.trim()}`;
      }
      const res = await fetch(`${cleanBase}/health`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(4500),
      });
      const latencyMs = Math.round(performance.now() - t0);
      if (!res.ok) {
        return {
          ok: false,
          latencyMs,
          detail: `Ponte respondeu HTTP ${res.status}. Verifique o token e o terminal MT5.`,
        };
      }
      const data = (await res.json()) as {
        mt5_connected?: boolean;
        server?: string;
        account?: number;
      };
      return {
        ok: Boolean(data.mt5_connected),
        latencyMs,
        serverName: data.server,
        detail: data.mt5_connected
          ? `Conectado ao MT5 (${data.server || 'Local'} · Conta ${data.account || '—'}) em ${latencyMs}ms.`
          : 'Servidor Python ativo, mas o terminal MetaTrader 5 ainda não está logado.',
      };
    } catch {
      const latencyMs = Math.round(performance.now() - t0);
      return {
        ok: false,
        latencyMs,
        detail:
          'Ponte local inacessível em 127.0.0.1:8765. Execute mt5_bridge_server.py no Windows com o MT5 aberto.',
      };
    }
  }

  private setStatus(status: Mt5BridgeStatus, note: string) {
    this.status = status;
    this.callbacks.onStatusChange(status, note);
  }

  private buildAuthHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.config.authToken.trim()) {
      headers.Authorization = `Bearer ${this.config.authToken.trim()}`;
    }
    return headers;
  }

  private async connectRealBridge(): Promise<void> {
    if (this.disposed) return;
    this.setStatus('CONNECTING', `Conectando à ponte Python MT5 (${this.config.wsUrl})...`);

    const cleanHttp = this.config.httpUrl.replace(/\/+$/, '');
    const t0 = performance.now();

    // 1) Hidrata especificação real do símbolo e velas iniciais do MT5 via REST
    try {
      const encodedSym = encodeURIComponent(this.spec.symbol);
      const [specRes, candlesRes, accRes] = await Promise.all([
        fetch(`${cleanHttp}/api/symbol/${encodedSym}`, {
          headers: this.buildAuthHeaders(),
          signal: AbortSignal.timeout(4500),
        }),
        fetch(`${cleanHttp}/api/candles/${encodedSym}?timeframe=M1&count=90`, {
          headers: this.buildAuthHeaders(),
          signal: AbortSignal.timeout(4500),
        }),
        fetch(`${cleanHttp}/api/account`, {
          headers: this.buildAuthHeaders(),
          signal: AbortSignal.timeout(4500),
        }),
      ]);

      if (specRes.ok) {
        const s = (await specRes.json()) as Partial<Mt5SymbolSpec>;
        this.spec = {
          ...this.spec,
          digits: typeof s.digits === 'number' ? s.digits : this.spec.digits,
          point: typeof s.point === 'number' && s.point > 0 ? s.point : this.spec.point,
          tickSize: typeof s.tickSize === 'number' && s.tickSize > 0 ? s.tickSize : this.spec.tickSize,
          tickValue: typeof s.tickValue === 'number' && s.tickValue > 0 ? s.tickValue : this.spec.tickValue,
          volumeMin: typeof s.volumeMin === 'number' && s.volumeMin > 0 ? s.volumeMin : this.spec.volumeMin,
          volumeMax: typeof s.volumeMax === 'number' && s.volumeMax > 0 ? s.volumeMax : this.spec.volumeMax,
          volumeStep: typeof s.volumeStep === 'number' && s.volumeStep > 0 ? s.volumeStep : this.spec.volumeStep,
          contractSize: typeof s.contractSize === 'number' && s.contractSize > 0 ? s.contractSize : this.spec.contractSize,
        };
        this.callbacks.onSymbolSpecUpdated?.(this.spec);
      }

      if (candlesRes.ok) {
        const raw = (await candlesRes.json()) as { candles?: Mt5Candle[] };
        if (Array.isArray(raw.candles) && raw.candles.length >= 20) {
          this.candles = enrichCandlesWithBands(raw.candles.slice(-MAX_STORED_CANDLES));
          this.lastPrice = this.candles[this.candles.length - 1].close;
        }
      }

      if (accRes.ok) {
        const a = (await accRes.json()) as Partial<Mt5AccountTelemetry>;
        this.account = {
          ...this.account,
          ...a,
          pingMs: Math.round(performance.now() - t0),
          lastHeartbeatMs: Date.now(),
        };
      }
    } catch {
      this.setStatus(
        'DEGRADED',
        'Ponte local Python MT5 não encontrada. Verifique mt5_bridge_server.py ou alterne para Simulador.'
      );
      this.scheduleReconnect();
      return;
    }

    // 2) Abre stream WebSocket de ticks de baixa latência
    try {
      const cleanWs = this.config.wsUrl.replace(/\/+$/, '');
      const tokenQs = this.config.authToken.trim()
        ? `?token=${encodeURIComponent(this.config.authToken.trim())}`
        : '';
      const ws = new WebSocket(`${cleanWs}/${encodeURIComponent(this.spec.symbol)}${tokenQs}`);
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.setStatus('CONNECTED', `Ponte MT5 conectada · ${this.account.serverName}`);
      };

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            type?: string;
            tick?: Mt5Tick;
            account?: Partial<Mt5AccountTelemetry>;
            positions?: Mt5Position[];
            pingMs?: number;
          };
          if (payload.account) {
            this.account = {
              ...this.account,
              ...payload.account,
              pingMs: typeof payload.pingMs === 'number' ? payload.pingMs : this.account.pingMs,
              lastHeartbeatMs: Date.now(),
            };
          }
          if (Array.isArray(payload.positions)) {
            this.positions = payload.positions;
          }
          if (payload.tick) {
            this.ingestTickIntoCandles(payload.tick);
            this.callbacks.onTick(
              payload.tick,
              [...this.candles],
              { ...this.account },
              this.positions.map((p) => ({ ...p }))
            );
          }
        } catch {
          // ignora frames malformados
        }
      };

      ws.onerror = () => {
        if (!this.disposed) {
          this.setStatus('DEGRADED', 'Oscilação no WebSocket da ponte MT5. Reconectando...');
        }
      };

      ws.onclose = () => {
        if (!this.disposed && this.config.mode === 'BRIDGE_LIVE') {
          this.setStatus('DISCONNECTED', 'WebSocket MT5 desconectado. Tentando reconexão automática...');
          this.scheduleReconnect();
        }
      };
    } catch {
      this.setStatus('DEGRADED', 'Falha ao abrir WebSocket local da ponte MT5.');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect() {
    if (this.disposed || this.config.mode !== 'BRIDGE_LIVE') return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectAttempts += 1;
    const delay = Math.min(15_000, 1500 * Math.pow(1.6, Math.min(6, this.reconnectAttempts)));
    this.reconnectTimer = setTimeout(() => {
      if (!this.disposed && this.config.mode === 'BRIDGE_LIVE') {
        void this.connectRealBridge();
      }
    }, delay);
  }

  // ===================== FEED OFICIAL DERIV.COM AO VIVO (PAPER MT5) =====================

  private connectDerivLivePaper(): void {
    if (this.disposed) return;

    const derivSym = this.spec.derivWsSymbol;
    if (!derivSym) {
      this.startSimulationLoop(
        `Ativo ${this.spec.symbol} sem feed público Deriv WS · executando no simulador local`
      );
      return;
    }

    this.setStatus(
      'CONNECTING',
      `Conectando ao feed real Deriv.com (${derivSym}) em modo Paper MT5...`
    );

    try {
      const ws = new WebSocket(DERIV_PUBLIC_WS_URL);
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed || this.ws !== ws) return;
        this.reconnectAttempts = 0;
        this.account = {
          ...this.account,
          serverName: `Deriv.com Live Feed (${derivSym})`,
          lastHeartbeatMs: Date.now(),
        };
        this.setStatus(
          'LIVE_PAPER',
          `Deriv.com Ao Vivo (Paper MT5) · Cotações reais de ${this.spec.displayName}`
        );

        // 1) Busca 90 velas M1 reais da Deriv.com
        ws.send(
          JSON.stringify({
            ticks_history: derivSym,
            adjust_start_time: 1,
            count: 90,
            end: 'latest',
            granularity: 60,
            style: 'candles',
          })
        );

        // 2) Assina ticks reais em tempo real
        ws.send(
          JSON.stringify({
            ticks: derivSym,
            subscribe: 1,
          })
        );

        // 3) Keepalive + medição real de ping com a Deriv
        this.derivPingSentMs = performance.now();
        ws.send(JSON.stringify({ ping: 1 }));
        this.derivPingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            this.derivPingSentMs = performance.now();
            ws.send(JSON.stringify({ ping: 1 }));
          }
        }, 25_000);
      };

      ws.onmessage = (event) => {
        if (this.disposed || this.ws !== ws) return;
        try {
          const msg = JSON.parse(String(event.data)) as {
            msg_type?: string;
            error?: { code?: string; message?: string };
            pong?: number;
            candles?: Array<{
              epoch: number;
              open: number;
              high: number;
              low: number;
              close: number;
            }>;
            tick?: {
              epoch: number;
              quote: number;
              ask?: number;
              bid?: number;
              symbol?: string;
            };
          };

          if (msg.error) {
            const errCode = msg.error.code || 'DERIV_ERR';
            const errMsg = msg.error.message || 'Erro retornado pela API Deriv.';
            const isClosed =
              errCode === 'MarketIsClosed' || /closed|fechado/i.test(errMsg);
            this.setStatus(
              'DEGRADED',
              isClosed
                ? `Mercado ${this.spec.displayName} fechado agora na Deriv. Troque para Volatility 10 (1s), Volatility 25 (1s) ou Step Index (24/7).`
                : `Deriv WS (${errCode}): ${errMsg}`
            );
            return;
          }

          if (msg.msg_type === 'ping' || msg.pong) {
            if (this.derivPingSentMs > 0) {
              const rtt = Math.max(5, Math.round(performance.now() - this.derivPingSentMs));
              this.account = {
                ...this.account,
                pingMs: rtt,
                lastHeartbeatMs: Date.now(),
              };
            }
            return;
          }

          if (msg.msg_type === 'candles' && Array.isArray(msg.candles) && msg.candles.length >= 10) {
            const mapped: Mt5Candle[] = msg.candles.slice(-MAX_STORED_CANDLES).map((c) => ({
              time: Number(c.epoch) * 1000,
              open: Number(c.open),
              high: Number(c.high),
              low: Number(c.low),
              close: Number(c.close),
              tickVolume: 30,
              realVolume: 30,
              spreadPoints: this.spec.defaultSpreadPoints,
              vwap: Number(c.close),
              keltnerMid: Number(c.close),
              keltnerUpper: Number(c.close),
              keltnerLower: Number(c.close),
            }));
            this.candles = enrichCandlesWithBands(mapped);
            const latest = this.candles[this.candles.length - 1];
            if (latest) {
              this.lastPrice = latest.close;
            }
            return;
          }

          if (msg.msg_type === 'tick' && msg.tick && Number.isFinite(Number(msg.tick.quote))) {
            const quote = Number(msg.tick.quote);
            const prevPrice = this.lastPrice;
            this.lastPrice = quote;

            const halfSpread = (this.spec.defaultSpreadPoints * this.spec.point) / 2;
            const bid =
              typeof msg.tick.bid === 'number' && Number.isFinite(msg.tick.bid)
                ? roundToTick(msg.tick.bid, this.spec)
                : roundToTick(quote - halfSpread, this.spec);
            const ask =
              typeof msg.tick.ask === 'number' && Number.isFinite(msg.tick.ask)
                ? roundToTick(msg.tick.ask, this.spec)
                : roundToTick(Math.max(bid + this.spec.point, quote + halfSpread), this.spec);

            const spreadPoints = Math.max(
              1,
              Math.round((ask - bid) / Math.max(this.spec.point, 1e-9))
            );
            const flag =
              quote > prevPrice
                ? 'BUY_AGGRESSION'
                : quote < prevPrice
                  ? 'SELL_AGGRESSION'
                  : 'NEUTRAL';

            const tick: Mt5Tick = {
              symbol: this.spec.symbol,
              timestamp: Number(msg.tick.epoch) * 1000 || Date.now(),
              bid,
              ask,
              last: quote,
              volumeReal: 1,
              spreadPoints,
              flag,
            };

            this.ingestTickIntoCandles(tick);
            this.updateSimulatedPositionsAndAccount(tick, true);
            this.callbacks.onTick(
              tick,
              [...this.candles],
              { ...this.account },
              this.positions.map((p) => ({ ...p }))
            );
          }
        } catch {
          // ignora frames malformados
        }
      };

      ws.onerror = () => {
        if (!this.disposed && this.ws === ws) {
          this.setStatus(
            'DEGRADED',
            'Oscilação no WebSocket público da Deriv.com. Tentando reconectar...'
          );
        }
      };

      ws.onclose = () => {
        if (!this.disposed && this.config.mode === 'DERIV_LIVE_PAPER' && this.ws === ws) {
          this.scheduleDerivReconnect();
        }
      };
    } catch {
      this.startSimulationLoop(
        'Não foi possível abrir WebSocket da Deriv.com · alternado para simulador local'
      );
    }
  }

  private scheduleDerivReconnect(): void {
    if (this.disposed || this.config.mode !== 'DERIV_LIVE_PAPER') return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > 4) {
      this.startSimulationLoop(
        'WebSocket Deriv indisponível após 4 tentativas · operando em simulador local'
      );
      return;
    }
    const delay = Math.min(10_000, 1500 * this.reconnectAttempts);
    this.reconnectTimer = setTimeout(() => {
      if (!this.disposed && this.config.mode === 'DERIV_LIVE_PAPER') {
        this.connectDerivLivePaper();
      }
    }, delay);
  }

  // ===================== MOTOR DE SIMULAÇÃO REALISTA INTEGRADA =====================

  private pickNextSimPhase(): SimPhase {
    const r = Math.random();
    if (r < 0.34) {
      return {
        mode: 'TREND_UP',
        remainingTicks: 24 + Math.floor(Math.random() * 34),
        driftPerTick: 0.42,
        volMultiplier: 1.05,
        spreadMultiplier: 0.95,
      };
    }
    if (r < 0.68) {
      return {
        mode: 'TREND_DOWN',
        remainingTicks: 24 + Math.floor(Math.random() * 34),
        driftPerTick: -0.42,
        volMultiplier: 1.05,
        spreadMultiplier: 0.95,
      };
    }
    if (r < 0.91) {
      return {
        mode: 'RANGE',
        remainingTicks: 28 + Math.floor(Math.random() * 36),
        driftPerTick: 0,
        volMultiplier: 0.85,
        spreadMultiplier: 1.0,
      };
    }
    // Evento ocasional de Spike + alargamento de spread (testa Z-Score e Spread-to-ATR Guard!)
    const spikeDir =
      this.spec.symbol.includes('Boom')
        ? 1
        : this.spec.symbol.includes('Crash')
          ? -1
          : Math.random() > 0.5
            ? 1
            : -1;
    return {
      mode: 'SPIKE',
      remainingTicks: 5 + Math.floor(Math.random() * 5),
      driftPerTick: spikeDir * 2.1,
      volMultiplier: 2.3,
      spreadMultiplier: 2.8,
    };
  }

  private startSimulationLoop(customNote?: string): void {
    this.setStatus(
      'SIMULATED',
      customNote ||
        `Simulador Microestrutural Ativo · ${this.spec.environment === 'DERIV_MT5' ? 'Deriv MT5' : 'B3/CVM'}`
    );
    this.simPhase = this.pickNextSimPhase();

    this.simTimer = setInterval(() => {
      if (this.disposed) return;
      this.emitSimulatedTick();
    }, 340);
  }

  private emitSimulatedTick(): void {
    this.simPhase.remainingTicks -= 1;
    if (this.simPhase.remainingTicks <= 0) {
      this.simPhase = this.pickNextSimPhase();
    }

    const lastCandle = this.candles[this.candles.length - 1];
    const vwapAnchor = lastCandle?.vwap || this.spec.basePrice;
    const tickVol = Math.max(
      this.spec.tickSize * 1.4,
      (this.lastPrice * this.spec.simBarVolatility) / 5.2
    );

    // Força de reversão à média durante fase RANGE
    const meanRevPull =
      this.simPhase.mode === 'RANGE' ? ((vwapAnchor - this.lastPrice) / Math.max(tickVol * 14, 1e-6)) * 0.35 : 0;

    const gaussianApprox =
      (Math.random() + Math.random() + Math.random() - 1.5) * 1.2;
    const delta =
      (this.simPhase.driftPerTick + meanRevPull) * tickVol * 0.45 +
      gaussianApprox * tickVol * this.simPhase.volMultiplier;

    const nextMid = roundToTick(
      Math.max(this.spec.tickSize * 10, this.lastPrice + delta),
      this.spec
    );
    const prevPrice = this.lastPrice;
    this.lastPrice = nextMid;

    const spreadJitter = 0.8 + Math.random() * 0.45;
    const spreadPoints = Math.max(
      1,
      Math.round(this.spec.defaultSpreadPoints * this.simPhase.spreadMultiplier * spreadJitter)
    );
    const spreadPrice = spreadPoints * this.spec.point;
    const bid = roundToTick(nextMid - spreadPrice / 2, this.spec);
    const ask = roundToTick(Math.max(bid + this.spec.point, nextMid + spreadPrice / 2), this.spec);

    const flag =
      nextMid > prevPrice
        ? 'BUY_AGGRESSION'
        : nextMid < prevPrice
          ? 'SELL_AGGRESSION'
          : 'NEUTRAL';

    const volumeReal =
      this.spec.environment === 'B3_CVM'
        ? Math.max(1, Math.round((5 + Math.random() * 35) * this.simPhase.volMultiplier))
        : Number((1 + Math.random() * 12).toFixed(1));

    const tick: Mt5Tick = {
      symbol: this.spec.symbol,
      timestamp: Date.now(),
      bid,
      ask,
      last: nextMid,
      volumeReal,
      spreadPoints,
      flag,
    };

    this.ingestTickIntoCandles(tick);
    this.updateSimulatedPositionsAndAccount(tick);

    this.callbacks.onTick(
      tick,
      [...this.candles],
      { ...this.account },
      this.positions.map((p) => ({ ...p }))
    );
  }

  private ingestTickIntoCandles(tick: Mt5Tick): void {
    const bucket = Math.floor(tick.timestamp / CANDLE_INTERVAL_MS) * CANDLE_INTERVAL_MS;
    const last = this.candles[this.candles.length - 1];

    if (!last || bucket > last.time) {
      const nextCandle: Mt5Candle = {
        time: bucket,
        open: tick.last,
        high: tick.last,
        low: tick.last,
        close: tick.last,
        tickVolume: 1,
        realVolume: tick.volumeReal,
        spreadPoints: tick.spreadPoints,
        vwap: tick.last,
        keltnerMid: tick.last,
        keltnerUpper: tick.last,
        keltnerLower: tick.last,
      };
      const merged = [...this.candles, nextCandle].slice(-MAX_STORED_CANDLES);
      this.candles = enrichCandlesWithBands(merged);
    } else {
      const updatedLast: Mt5Candle = {
        ...last,
        high: Math.max(last.high, tick.last),
        low: Math.min(last.low, tick.last),
        close: tick.last,
        tickVolume: last.tickVolume + 1,
        realVolume: last.realVolume + tick.volumeReal,
        spreadPoints: tick.spreadPoints,
      };
      const merged = [...this.candles.slice(0, -1), updatedLast];
      this.candles = enrichCandlesWithBands(merged);
    }
  }

  private updateSimulatedPositionsAndAccount(
    tick: Mt5Tick,
    preserveMeasuredPing = false
  ): void {
    const surviving: Mt5Position[] = [];
    let totalFloating = 0;
    let totalMargin = 0;

    for (const pos of this.positions) {
      const mark = pos.side === 'BUY' ? tick.bid : tick.ask;
      const hitSl = pos.side === 'BUY' ? mark <= pos.stopLoss : mark >= pos.stopLoss;
      const hitTp = pos.side === 'BUY' ? mark >= pos.takeProfit : mark <= pos.takeProfit;

      if (hitSl || hitTp) {
        const closePrice = hitTp ? pos.takeProfit : pos.stopLoss;
        const exitReason: TradeExitReason = hitTp
          ? 'TAKE_PROFIT'
          : pos.trailingUpdates > 0
            ? 'TRAILING_STOP'
            : pos.breakEvenArmed
              ? 'BREAK_EVEN'
              : 'STOP_LOSS';
        this.finalizeSimulatedClose(pos, closePrice, exitReason, tick.timestamp);
        continue;
      }

      const unrealizedPnl = calculatePnlForPriceMove(
        pos.side,
        pos.openPrice,
        mark,
        pos.volume,
        this.spec
      );
      const favMove = pos.side === 'BUY' ? mark - pos.openPrice : pos.openPrice - mark;
      const rMultiple = favMove / Math.max(pos.initialRiskPrice, this.spec.tickSize);

      const updated: Mt5Position = {
        ...pos,
        currentPrice: mark,
        unrealizedPnl,
        rMultiple,
      };
      surviving.push(updated);
      totalFloating += unrealizedPnl;
      totalMargin += (pos.volume / this.spec.volumeMin) * this.spec.marginPerMinLot;
    }

    this.positions = surviving;
    const equity = this.account.balance + totalFloating;
    const freeMargin = Math.max(0, equity - totalMargin);
    const marginLevelPct = totalMargin > 0 ? (equity / totalMargin) * 100 : 0;

    this.account = {
      ...this.account,
      equity,
      margin: totalMargin,
      freeMargin,
      marginLevelPct,
      floatingPnl: totalFloating,
      pingMs: preserveMeasuredPing
        ? this.account.pingMs
        : Math.round(9 + Math.random() * 14),
      lastHeartbeatMs: tick.timestamp,
    };
  }

  private finalizeSimulatedClose(
    pos: Mt5Position,
    closePrice: number,
    exitReason: TradeExitReason,
    nowMs: number
  ): void {
    const realizedPnl = calculatePnlForPriceMove(
      pos.side,
      pos.openPrice,
      closePrice,
      pos.volume,
      this.spec
    );
    const favMove =
      pos.side === 'BUY' ? closePrice - pos.openPrice : pos.openPrice - closePrice;
    const rMultiple = favMove / Math.max(pos.initialRiskPrice, this.spec.tickSize);

    this.account.balance += realizedPnl;
    this.account.dailyRealizedPnl += realizedPnl;

    const closed: Mt5ClosedTrade = {
      ticket: pos.ticket,
      magicNumber: pos.magicNumber,
      symbol: pos.symbol,
      side: pos.side,
      volume: pos.volume,
      openPrice: pos.openPrice,
      closePrice,
      realizedPnl,
      rMultiple,
      openTime: pos.openTime,
      closeTime: nowMs,
      durationSec: Math.max(1, Math.round((nowMs - pos.openTime) / 1000)),
      exitReason,
      regimeAtEntry: pos.regimeAtEntry,
      strategyTag: pos.strategyTag,
      comment: pos.comment,
    };

    this.callbacks.onPositionClosed(closed);
  }

  // ===================== EXECUÇÃO DE ORDENS (IDEMPOTENTE) =====================

  public async placeOrder(req: Mt5OrderRequest): Promise<Mt5OrderResult> {
    const t0 = performance.now();
    if (this.executedOrderIds.has(req.clientOrderId)) {
      return {
        ok: false,
        latencyMs: 0,
        duplicateBlocked: true,
        error: `Ordem duplicada bloqueada por idempotência (${req.clientOrderId}).`,
      };
    }

    if (this.config.mode === 'BRIDGE_LIVE') {
      try {
        const cleanHttp = this.config.httpUrl.replace(/\/+$/, '');
        const res = await fetch(`${cleanHttp}/api/order`, {
          method: 'POST',
          headers: this.buildAuthHeaders(),
          body: JSON.stringify({
            client_order_id: req.clientOrderId,
            magic_number: req.magicNumber || OMNI_MAGIC_NUMBER,
            symbol: req.symbol,
            side: req.side,
            volume: req.volume,
            sl: req.stopLoss,
            tp: req.takeProfit,
            comment: req.comment,
          }),
          signal: AbortSignal.timeout(5000),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          ticket?: number;
          price?: number;
          error?: string;
        };
        const latencyMs = Math.round(performance.now() - t0);
        if (res.ok && data.ok) {
          this.executedOrderIds.add(req.clientOrderId);
          return {
            ok: true,
            ticket: data.ticket,
            executedPrice: data.price,
            latencyMs,
          };
        }
        return {
          ok: false,
          latencyMs,
          error: data.error || `MT5 rejeitou ordem (HTTP ${res.status}).`,
        };
      } catch (err) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - t0),
          error: err instanceof Error ? err.message : 'Falha ao enviar ordem à ponte MT5.',
        };
      }
    }

    // Execução no simulador local
    this.executedOrderIds.add(req.clientOrderId);
    const spreadPrice = this.spec.defaultSpreadPoints * this.spec.point;
    const execPrice = roundToTick(
      req.side === 'BUY'
        ? this.lastPrice + spreadPrice / 2
        : this.lastPrice - spreadPrice / 2,
      this.spec
    );

    const ticket = this.nextTicketId++;
    const initialRiskPrice = Math.max(
      this.spec.tickSize * 2,
      Math.abs(execPrice - req.stopLoss)
    );
    const pos: Mt5Position = {
      ticket,
      clientOrderId: req.clientOrderId,
      magicNumber: req.magicNumber || OMNI_MAGIC_NUMBER,
      symbol: req.symbol,
      side: req.side,
      volume: req.volume,
      openPrice: execPrice,
      currentPrice: execPrice,
      stopLoss: req.stopLoss,
      takeProfit: req.takeProfit,
      initialStopLoss: req.stopLoss,
      initialRiskPrice,
      rMultiple: 0,
      breakEvenArmed: false,
      trailingUpdates: 0,
      unrealizedPnl: 0,
      openTime: Date.now(),
      comment: req.comment,
      regimeAtEntry: req.regimeAtEntry,
      strategyTag: req.strategyTag,
    };

    this.positions = [...this.positions, pos];
    return {
      ok: true,
      ticket,
      executedPrice: execPrice,
      latencyMs: Math.round(8 + Math.random() * 11),
    };
  }

  public async modifyPosition(req: Mt5ModifyPositionRequest): Promise<boolean> {
    if (this.config.mode === 'BRIDGE_LIVE') {
      try {
        const cleanHttp = this.config.httpUrl.replace(/\/+$/, '');
        const res = await fetch(`${cleanHttp}/api/position/modify`, {
          method: 'POST',
          headers: this.buildAuthHeaders(),
          body: JSON.stringify({
            ticket: req.ticket,
            symbol: req.symbol,
            sl: req.stopLoss,
            tp: req.takeProfit,
          }),
          signal: AbortSignal.timeout(4000),
        });
        return res.ok;
      } catch {
        return false;
      }
    }

    this.positions = this.positions.map((pos) => {
      if (pos.ticket !== req.ticket) return pos;
      return {
        ...pos,
        stopLoss: req.stopLoss,
        takeProfit: req.takeProfit,
        breakEvenArmed: pos.breakEvenArmed || req.reason === 'BREAK_EVEN',
        trailingUpdates:
          req.reason === 'TRAILING_STOP' ? pos.trailingUpdates + 1 : pos.trailingUpdates,
      };
    });
    return true;
  }

  public async closePosition(
    ticket: number,
    exitReason: TradeExitReason = 'MANUAL'
  ): Promise<boolean> {
    if (this.config.mode === 'BRIDGE_LIVE') {
      try {
        const cleanHttp = this.config.httpUrl.replace(/\/+$/, '');
        const res = await fetch(`${cleanHttp}/api/position/close`, {
          method: 'POST',
          headers: this.buildAuthHeaders(),
          body: JSON.stringify({ ticket, magic_number: OMNI_MAGIC_NUMBER }),
          signal: AbortSignal.timeout(5000),
        });
        return res.ok;
      } catch {
        return false;
      }
    }

    const pos = this.positions.find((p) => p.ticket === ticket);
    if (!pos) return false;
    this.positions = this.positions.filter((p) => p.ticket !== ticket);
    this.finalizeSimulatedClose(pos, pos.currentPrice, exitReason, Date.now());
    const floating = this.positions.reduce((acc, p) => acc + p.unrealizedPnl, 0);
    const margin = this.positions.reduce(
      (acc, p) => acc + (p.volume / this.spec.volumeMin) * this.spec.marginPerMinLot,
      0
    );
    this.account = {
      ...this.account,
      equity: this.account.balance + floating,
      floatingPnl: floating,
      margin,
      freeMargin: Math.max(0, this.account.balance + floating - margin),
      marginLevelPct: margin > 0 ? ((this.account.balance + floating) / margin) * 100 : 0,
    };
    return true;
  }

  public async closeAllPositions(
    exitReason: TradeExitReason = 'KILL_SWITCH'
  ): Promise<number> {
    if (this.config.mode === 'BRIDGE_LIVE') {
      try {
        const cleanHttp = this.config.httpUrl.replace(/\/+$/, '');
        const res = await fetch(`${cleanHttp}/api/positions/close-all`, {
          method: 'POST',
          headers: this.buildAuthHeaders(),
          body: JSON.stringify({ magic_number: OMNI_MAGIC_NUMBER }),
          signal: AbortSignal.timeout(6000),
        });
        if (!res.ok) return 0;
        const data = (await res.json()) as { closed_count?: number };
        return data.closed_count || 0;
      } catch {
        return 0;
      }
    }

    const count = this.positions.length;
    const toClose = [...this.positions];
    this.positions = [];
    const now = Date.now();
    for (const pos of toClose) {
      this.finalizeSimulatedClose(pos, pos.currentPrice, exitReason, now);
    }
    this.account = {
      ...this.account,
      equity: this.account.balance,
      floatingPnl: 0,
      margin: 0,
      freeMargin: this.account.balance,
      marginLevelPct: 0,
    };
    return count;
  }

  private stopTimersAndSocket(): void {
    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
    if (this.derivPingTimer) {
      clearInterval(this.derivPingTimer);
      this.derivPingTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopTimersAndSocket();
  }
}

/**
 * Script Python completo pronto para produção no Windows (MetaTrader5 + FastAPI + WebSockets)
 * para conectar o Claritas Apex MT5 Omni-Desk v9.1 ao terminal MT5 (Deriv Micro/Real ou B3 Clear/XP/BTG).
 */
export const MT5_PYTHON_BRIDGE_SCRIPT = `# mt5_bridge_server.py
# Ponte Institucional de Ultrabaixa Latência: Claritas Apex MT5 Omni-Desk v9.1 <-> MetaTrader 5
# Compatível com Deriv MT5 (Contas Micro $10-$100, Sintéticos/Forex/Cripto) e Corretoras B3/CVM (Clear, XP, BTG).
#
# Instalação no Windows (Python 3.10+):
#   pip install MetaTrader5 fastapi uvicorn websockets pydantic
#
# Execução:
#   set OMNI_BRIDGE_TOKEN=sua_senha_local_opcional
#   python mt5_bridge_server.py

import asyncio
import os
import time
from typing import Dict, List, Optional, Set

import MetaTrader5 as mt5
import uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

MAGIC_NUMBER_DEFAULT = 900820
BRIDGE_HOST = os.getenv("OMNI_BRIDGE_HOST", "127.0.0.1")
BRIDGE_PORT = int(os.getenv("OMNI_BRIDGE_PORT", "8765"))
BRIDGE_TOKEN = os.getenv("OMNI_BRIDGE_TOKEN", "").strip()

app = FastAPI(title="Claritas Apex MT5 Omni-Bridge v9.0", version="9.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Cache de idempotência em memória para bloquear duplicidade de ordens em reconexões
PROCESSED_CLIENT_ORDER_IDS: Set[str] = set()


def verify_auth(authorization: Optional[str] = Header(default=None)) -> None:
    if not BRIDGE_TOKEN:
        return
    if not authorization or authorization.strip() != f"Bearer {BRIDGE_TOKEN}":
        raise HTTPException(status_code=401, detail="Token Bearer inválido para a ponte MT5.")


def ensure_mt5_ready() -> None:
    if mt5.terminal_info() is None:
        if not mt5.initialize():
            raise HTTPException(
                status_code=503,
                detail=f"Falha ao inicializar MetaTrader 5: {mt5.last_error()}",
            )


def detect_filling_mode(symbol_info) -> int:
    """Detecta automaticamente o modo de preenchimento exigido pela corretora (Deriv FOK/IOC vs B3 RETURN)."""
    filling = getattr(symbol_info, "filling_mode", 0)
    if filling & 2:  # SYMBOL_FILLING_IOC
        return mt5.ORDER_FILLING_IOC
    if filling & 1:  # SYMBOL_FILLING_FOK
        return mt5.ORDER_FILLING_FOK
    return mt5.ORDER_FILLING_RETURN


def normalize_volume(volume: float, info) -> float:
    step = info.volume_step or 0.01
    clamped = max(info.volume_min, min(info.volume_max, volume))
    steps = round(clamped / step)
    digits = 0 if step >= 1 else (3 if step < 0.01 else 2)
    return round(max(info.volume_min, steps * step), digits)


class OrderPayload(BaseModel):
    client_order_id: str = Field(..., min_length=4, max_length=64)
    magic_number: int = Field(default=MAGIC_NUMBER_DEFAULT)
    symbol: str
    side: str  # "BUY" ou "SELL"
    volume: float
    sl: float
    tp: float
    comment: str = "OMNI_V9"


class ModifyPayload(BaseModel):
    ticket: int
    symbol: str
    sl: float
    tp: float


class ClosePayload(BaseModel):
    ticket: int
    magic_number: int = Field(default=MAGIC_NUMBER_DEFAULT)


class CloseAllPayload(BaseModel):
    magic_number: int = Field(default=MAGIC_NUMBER_DEFAULT)


@app.on_event("startup")
def on_startup() -> None:
    mt5.initialize()


@app.on_event("shutdown")
def on_shutdown() -> None:
    mt5.shutdown()


@app.get("/health")
def health(_: None = Depends(verify_auth)) -> Dict:
    ok = mt5.terminal_info() is not None or mt5.initialize()
    acc = mt5.account_info() if ok else None
    return {
        "ok": True,
        "mt5_connected": bool(ok and acc is not None),
        "server": acc.server if acc else None,
        "account": acc.login if acc else None,
        "currency": acc.currency if acc else None,
        "timestamp": int(time.time() * 1000),
    }


@app.get("/api/account")
def get_account(_: None = Depends(verify_auth)) -> Dict:
    ensure_mt5_ready()
    acc = mt5.account_info()
    if acc is None:
        raise HTTPException(status_code=503, detail="Conta MT5 não autenticada.")
    env = "B3_CVM" if acc.currency == "BRL" else "DERIV_MT5"
    return {
        "environment": env,
        "serverName": acc.server,
        "accountLogin": str(acc.login),
        "currency": "BRL" if acc.currency == "BRL" else "USD",
        "balance": float(acc.balance),
        "equity": float(acc.equity),
        "margin": float(acc.margin),
        "freeMargin": float(acc.margin_free),
        "marginLevelPct": float(acc.margin_level),
        "floatingPnl": float(acc.profit),
        "isDemo": acc.trade_mode == mt5.ACCOUNT_TRADE_MODE_DEMO,
    }


@app.get("/api/symbol/{symbol}")
def get_symbol_spec(symbol: str, _: None = Depends(verify_auth)) -> Dict:
    ensure_mt5_ready()
    if not mt5.symbol_select(symbol, True):
        raise HTTPException(status_code=404, detail=f"Símbolo {symbol} indisponível no Market Watch.")
    info = mt5.symbol_info(symbol)
    if info is None:
        raise HTTPException(status_code=404, detail=f"Sem especificação para {symbol}.")
    return {
        "symbol": info.name,
        "digits": int(info.digits),
        "point": float(info.point),
        "tickSize": float(info.trade_tick_size or info.point),
        "tickValue": float(info.trade_tick_value or 1.0),
        "volumeMin": float(info.volume_min),
        "volumeMax": float(info.volume_max),
        "volumeStep": float(info.volume_step),
        "contractSize": float(info.trade_contract_size),
        "defaultSpreadPoints": int(info.spread),
    }


@app.get("/api/candles/{symbol}")
def get_candles(symbol: str, count: int = 90, _: None = Depends(verify_auth)) -> Dict:
    ensure_mt5_ready()
    mt5.symbol_select(symbol, True)
    rates = mt5.copy_rates_from_pos(symbol, mt5.TIMEFRAME_M1, 0, min(500, max(20, count)))
    if rates is None:
        return {"candles": []}
    candles: List[Dict] = []
    for r in rates:
        candles.append({
            "time": int(r["time"]) * 1000,
            "open": float(r["open"]),
            "high": float(r["high"]),
            "low": float(r["low"]),
            "close": float(r["close"]),
            "tickVolume": int(r["tick_volume"]),
            "realVolume": int(r["real_volume"]),
            "spreadPoints": int(r["spread"]),
            "vwap": float(r["close"]),
            "keltnerMid": float(r["close"]),
            "keltnerUpper": float(r["close"]),
            "keltnerLower": float(r["close"]),
        })
    return {"candles": candles}


@app.post("/api/order")
def place_order(payload: OrderPayload, _: None = Depends(verify_auth)) -> Dict:
    ensure_mt5_ready()
    if payload.client_order_id in PROCESSED_CLIENT_ORDER_IDS:
        return {"ok": False, "error": "Ordem duplicada bloqueada (idempotência)."}

    mt5.symbol_select(payload.symbol, True)
    info = mt5.symbol_info(payload.symbol)
    tick = mt5.symbol_info_tick(payload.symbol)
    if info is None or tick is None:
        raise HTTPException(status_code=404, detail="Ativo ou cotação indisponível no MT5.")

    is_buy = payload.side.upper() == "BUY"
    order_type = mt5.ORDER_TYPE_BUY if is_buy else mt5.ORDER_TYPE_SELL
    price = float(tick.ask if is_buy else tick.bid)
    volume = normalize_volume(payload.volume, info)

    request = {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": payload.symbol,
        "volume": volume,
        "type": order_type,
        "price": price,
        "sl": round(payload.sl, info.digits),
        "tp": round(payload.tp, info.digits),
        "deviation": 20,
        "magic": payload.magic_number,
        "comment": payload.comment[:31],
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": detect_filling_mode(info),
    }

    result = mt5.order_send(request)
    if result is None or result.retcode != mt5.TRADE_RETCODE_DONE:
        return {
            "ok": False,
            "error": f"Retcode {getattr(result, 'retcode', 'NONE')}: {getattr(result, 'comment', mt5.last_error())}",
        }

    PROCESSED_CLIENT_ORDER_IDS.add(payload.client_order_id)
    return {
        "ok": True,
        "ticket": int(result.order),
        "price": float(result.price or price),
        "volume": volume,
    }


@app.post("/api/position/modify")
def modify_position(payload: ModifyPayload, _: None = Depends(verify_auth)) -> Dict:
    ensure_mt5_ready()
    info = mt5.symbol_info(payload.symbol)
    digits = info.digits if info else 2
    request = {
        "action": mt5.TRADE_ACTION_SLTP,
        "position": payload.ticket,
        "symbol": payload.symbol,
        "sl": round(payload.sl, digits),
        "tp": round(payload.tp, digits),
    }
    res = mt5.order_send(request)
    return {"ok": bool(res and res.retcode == mt5.TRADE_RETCODE_DONE)}


@app.post("/api/position/close")
def close_position(payload: ClosePayload, _: None = Depends(verify_auth)) -> Dict:
    ensure_mt5_ready()
    positions = mt5.positions_get(ticket=payload.ticket)
    if not positions:
        return {"ok": False, "error": "Posição não encontrada."}
    pos = positions[0]
    info = mt5.symbol_info(pos.symbol)
    tick = mt5.symbol_info_tick(pos.symbol)
    is_buy_pos = pos.type == mt5.POSITION_TYPE_BUY
    close_type = mt5.ORDER_TYPE_SELL if is_buy_pos else mt5.ORDER_TYPE_BUY
    price = float(tick.bid if is_buy_pos else tick.ask)

    res = mt5.order_send({
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": pos.symbol,
        "position": pos.ticket,
        "volume": pos.volume,
        "type": close_type,
        "price": price,
        "deviation": 30,
        "magic": payload.magic_number,
        "comment": "OMNI_CLOSE",
        "type_time": mt5.ORDER_TIME_GTC,
        "type_filling": detect_filling_mode(info),
    })
    return {"ok": bool(res and res.retcode == mt5.TRADE_RETCODE_DONE)}


@app.post("/api/positions/close-all")
def close_all(payload: CloseAllPayload, _: None = Depends(verify_auth)) -> Dict:
    """KILL SWITCH INSTITUCIONAL: encerra todas as posições abertas da suíte (magic_number)."""
    ensure_mt5_ready()
    positions = mt5.positions_get() or []
    closed = 0
    for pos in positions:
        if payload.magic_number and pos.magic != payload.magic_number:
            continue
        res = close_position(ClosePayload(ticket=pos.ticket, magic_number=payload.magic_number))
        if res.get("ok"):
            closed += 1
    return {"ok": True, "closed_count": closed}


@app.websocket("/ws/{symbol}")
async def stream_symbol(websocket: WebSocket, symbol: str, token: str = "") -> None:
    if BRIDGE_TOKEN and token.strip() != BRIDGE_TOKEN:
        await websocket.close(code=4401)
        return
    await websocket.accept()
    ensure_mt5_ready()
    mt5.symbol_select(symbol, True)
    last_mid = 0.0

    try:
        while True:
            t0 = time.perf_counter()
            tick = mt5.symbol_info_tick(symbol)
            info = mt5.symbol_info(symbol)
            acc = mt5.account_info()
            raw_positions = mt5.positions_get(symbol=symbol) or []

            if tick and info:
                mid = float(tick.last if tick.last > 0 else (tick.bid + tick.ask) / 2)
                flag = (
                    "BUY_AGGRESSION" if mid > last_mid
                    else "SELL_AGGRESSION" if mid < last_mid
                    else "NEUTRAL"
                )
                last_mid = mid
                spread_pts = int(round((tick.ask - tick.bid) / max(info.point, 1e-9)))

                pos_list = []
                for p in raw_positions:
                    if p.magic != MAGIC_NUMBER_DEFAULT:
                        continue
                    side = "BUY" if p.type == mt5.POSITION_TYPE_BUY else "SELL"
                    risk_dist = max(abs(p.price_open - p.sl), info.point * 2) if p.sl > 0 else info.point * 10
                    fav = (p.price_current - p.price_open) if side == "BUY" else (p.price_open - p.price_current)
                    pos_list.append({
                        "ticket": int(p.ticket),
                        "clientOrderId": f"mt5-{p.ticket}",
                        "magicNumber": int(p.magic),
                        "symbol": p.symbol,
                        "side": side,
                        "volume": float(p.volume),
                        "openPrice": float(p.price_open),
                        "currentPrice": float(p.price_current),
                        "stopLoss": float(p.sl),
                        "takeProfit": float(p.tp),
                        "initialStopLoss": float(p.sl),
                        "initialRiskPrice": float(risk_dist),
                        "rMultiple": float(fav / risk_dist),
                        "breakEvenArmed": bool((side == "BUY" and p.sl >= p.price_open) or (side == "SELL" and p.sl > 0 and p.sl <= p.price_open)),
                        "trailingUpdates": 0,
                        "unrealizedPnl": float(p.profit),
                        "openTime": int(p.time) * 1000,
                        "comment": str(p.comment or ""),
                        "regimeAtEntry": "TREND_CLEAN",
                        "strategyTag": "MT5_LIVE",
                    })

                ping_ms = max(1, int((time.perf_counter() - t0) * 1000))
                await websocket.send_json({
                    "type": "tick",
                    "pingMs": ping_ms,
                    "tick": {
                        "symbol": symbol,
                        "timestamp": int(tick.time_msc or time.time() * 1000),
                        "bid": float(tick.bid),
                        "ask": float(tick.ask),
                        "last": mid,
                        "volumeReal": float(tick.volume_real or tick.volume or 1),
                        "spreadPoints": spread_pts,
                        "flag": flag,
                    },
                    "account": {
                        "balance": float(acc.balance),
                        "equity": float(acc.equity),
                        "margin": float(acc.margin),
                        "freeMargin": float(acc.margin_free),
                        "marginLevelPct": float(acc.margin_level),
                        "floatingPnl": float(acc.profit),
                        "serverName": acc.server,
                        "accountLogin": str(acc.login),
                    } if acc else None,
                    "positions": pos_list,
                })

            await asyncio.sleep(0.25)
    except WebSocketDisconnect:
        return


if __name__ == "__main__":
    print(f"[Claritas MT5 Bridge v9.0] Escutando em http://{BRIDGE_HOST}:{BRIDGE_PORT}")
    uvicorn.run(app, host=BRIDGE_HOST, port=BRIDGE_PORT, log_level="info")
`;
