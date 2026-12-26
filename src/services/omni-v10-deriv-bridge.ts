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
  getOmniV10AssetSpec,
  OMNI_V10_ASSET_UNIVERSE,
  runWalkForwardOosValidation,
} from '@/engines/omni-v10-quant-engine';
import type {
  HunterAssetScanResult,
  OmniV10AssetClass,
  OmniV10AssetSpec,
  OmniV10ConnectionState,
  OmniV10ExecutionMode,
  OmniV10RiskConfig,
  OmniV10Side,
  OmniV10Tick,
} from '@/types/omni-desk-v10';

const PUBLIC_DERIV_WS_URL = 'wss://ws.derivws.com/websockets/v3?app_id=1089';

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

/**
 * CAÇADOR MULTI-ATIVOS OOS v10
 * Abre uma conexão WebSocket efêmera na Deriv, consulta 180 velas M1 reais para cada ativo
 * do universo selecionado e roda o validador Walk-Forward OOS sem look-ahead.
 */
export async function scanDerivUniverseOos(params: {
  config: OmniV10RiskConfig;
  filterClass: 'ALL' | 'SYNTH_24X7' | OmniV10AssetClass;
  signal?: AbortSignal;
  onProgress?: (completed: number, total: number, result: HunterAssetScanResult) => void;
}): Promise<HunterAssetScanResult[]> {
  const { config, filterClass, signal, onProgress } = params;

  const assets = OMNI_V10_ASSET_UNIVERSE.filter((asset) => {
    if (filterClass === 'ALL') return true;
    if (filterClass === 'SYNTH_24X7') {
      return asset.assetClass === 'SYNTH_1S' || asset.assetClass === 'SYNTH_CLASSIC';
    }
    return asset.assetClass === filterClass;
  });

  if (assets.length === 0) return [];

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

  const requestCandles = (symbol: string): Promise<RawOhlcCandle[] | null> => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return Promise.resolve(null);
    const reqId = nextReqId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(reqId);
        resolve(null);
      }, 6500);

      pending.set(reqId, {
        resolve: (msg) => {
          clearTimeout(timer);
          const rawList = Array.isArray(msg.candles)
            ? (msg.candles as Array<Record<string, unknown>>)
            : null;
          if (!rawList || rawList.length < 40) {
            resolve(null);
            return;
          }
          const mapped: RawOhlcCandle[] = rawList.map((c) => ({
            timestamp: Number(c.epoch) * 1000,
            open: Number(c.open),
            high: Number(c.high),
            low: Number(c.low),
            close: Number(c.close),
          }));
          resolve(mapped);
        },
        reject: () => {
          clearTimeout(timer);
          resolve(null);
        },
      });

      try {
        ws?.send(
          JSON.stringify({
            ticks_history: symbol,
            adjust_start_time: 1,
            count: 180,
            end: 'latest',
            granularity: 60,
            style: 'candles',
            req_id: reqId,
          })
        );
      } catch {
        clearTimeout(timer);
        pending.delete(reqId);
        resolve(null);
      }
    });
  };

  wsAvailable = await openPublicWs();

  const results: HunterAssetScanResult[] = [];
  let completed = 0;
  const BATCH_SIZE = 3;

  try {
    for (let i = 0; i < assets.length; i += BATCH_SIZE) {
      if (signal?.aborted) break;
      const batch = assets.slice(i, i + BATCH_SIZE);
      const batchResults = await Promise.all(
        batch.map(async (spec) => {
          let candles: RawOhlcCandle[] | null = null;
          let source: 'DERIV_WS' | 'FALLBACK_SIM' = 'DERIV_WS';
          if (wsAvailable) {
            candles = await requestCandles(spec.symbol);
          }
          if (!candles) {
            candles = generateFallbackSeedCandles(spec, 160);
            source = 'FALLBACK_SIM';
          }
          const report = runWalkForwardOosValidation({
            rawCandles: candles,
            spec,
            config,
            dataSource: source,
          });
          completed += 1;
          onProgress?.(completed, assets.length, report);
          return report;
        })
      );
      results.push(...batchResults);
    }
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

  // Ordena: ELITE > APROVADO > OBSERVAR > BLOQUEADO, e depois por compositeScore + oosExpectancyR
  const verdictRank: Record<HunterAssetScanResult['verdict'], number> = {
    ELITE: 4,
    APROVADO: 3,
    OBSERVAR: 2,
    BLOQUEADO: 1,
  };

  return results.sort((a, b) => {
    const vDiff = verdictRank[b.verdict] - verdictRank[a.verdict];
    if (vDiff !== 0) return vDiff;
    if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
    return b.oosExpectancyR - a.oosExpectancyR;
  });
}

export interface OmniV10BridgeCallbacks {
  onConnectionChange: (state: OmniV10ConnectionState, detail?: string) => void;
  onAccountInfo: (info: { loginId: string | null; balanceUsd: number; currency: string }) => void;
  onHistoryCandles: (symbol: string, candles: RawOhlcCandle[], source: 'DERIV_WS' | 'FALLBACK_SIM') => void;
  onTick: (tick: OmniV10Tick) => void;
  onPing: (pingMs: number) => void;
  onContractUpdate: (update: DerivOpenContractUpdate) => void;
  onLiveMultipliers?: (symbol: string, multipliers: number[]) => void;
}

/**
 * PONTE PRINCIPAL AO VIVO DO APEX OMNI-DESK v10
 * Suporta:
 * - DERIV_LIVE_PAPER: WebSocket público da Deriv (velas M1 + ticks 100% reais) sem token
 * - DERIV_API_DEMO / DERIV_API_REAL: WebSocket autenticado via deriv-connection-helper (OTP/Token)
 *   com execução real de MULTUP / MULTDOWN, limit_order, contract_update, sell e reconexão automática.
 */
export class OmniV10DerivBridge {
  private ws: WebSocket | null = null;
  private mode: OmniV10ExecutionMode = 'DERIV_LIVE_PAPER';
  private symbol = '1HZ25V';
  private callbacks: OmniV10BridgeCallbacks;
  private reqIdCounter = 1000;
  private pending = new Map<
    number,
    { resolve: (msg: Record<string, unknown>) => void; reject: (err: Error) => void }
  >();
  private tickSubscriptionId: string | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private fallbackTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private lastMidBySymbol = new Map<string, number>();
  private currency = 'USD';
  private disposed = false;

  constructor(callbacks: OmniV10BridgeCallbacks) {
    this.callbacks = callbacks;
  }

  public async connect(mode: OmniV10ExecutionMode, symbol: string): Promise<void> {
    this.disconnect();
    this.disposed = false;
    this.mode = mode;
    this.symbol = symbol;
    this.callbacks.onConnectionChange('CONNECTING');

    let wsUrl = PUBLIC_DERIV_WS_URL;
    let activeToken: string | null = null;

    if (mode === 'DERIV_API_DEMO' || mode === 'DERIV_API_REAL') {
      const accountType: DerivAccountType = mode === 'DERIV_API_REAL' ? 'real' : 'demo';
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
          if (this.mode === 'DERIV_LIVE_PAPER') {
            this.startFallbackSim(this.symbol);
          } else {
            this.callbacks.onConnectionChange('ERROR', 'Timeout ao conectar na API WebSocket da Deriv.');
          }
        }
      }, 10000);

      socket.onopen = async () => {
        clearTimeout(connectTimeout);
        if (this.disposed || this.ws !== socket) return;
        this.reconnectAttempts = 0;

        if (this.mode === 'DERIV_API_DEMO' || this.mode === 'DERIV_API_REAL') {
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
            this.mode === 'DERIV_API_REAL' ? 'AUTHORIZED_REAL' : 'AUTHORIZED_DEMO'
          );
        } else {
          this.callbacks.onConnectionChange('LIVE_DERIV');
        }

        this.startPingLoop();
        await this.subscribeSymbol(this.symbol);
      };

      socket.onmessage = (ev) => {
        this.handleMessage(String(ev.data));
      };

      socket.onerror = () => {
        clearTimeout(connectTimeout);
        if (this.disposed) return;
        if (this.mode === 'DERIV_LIVE_PAPER' && !this.fallbackTimer) {
          this.startFallbackSim(this.symbol);
        } else if (this.mode !== 'DERIV_LIVE_PAPER') {
          this.callbacks.onConnectionChange('ERROR', 'Erro de comunicação WebSocket com a Deriv.');
        }
      };

      socket.onclose = () => {
        clearTimeout(connectTimeout);
        for (const [, p] of this.pending) {
          p.reject(new Error('Conexão WebSocket fechada'));
        }
        this.pending.clear();
        if (!this.disposed && !this.fallbackTimer) {
          if (this.reconnectAttempts < 5) {
            this.reconnectAttempts += 1;
            const delayMs = Math.min(15000, 1800 * Math.pow(2, this.reconnectAttempts - 1));
            this.callbacks.onConnectionChange(
              'CONNECTING',
              `Conexão Deriv interrompida — reconectando em ${Math.round(delayMs / 1000)}s (tentativa ${this.reconnectAttempts}/5)...`
            );
            this.reconnectTimer = setTimeout(() => {
              if (!this.disposed) {
                void this.connect(this.mode, this.symbol);
              }
            }, delayMs);
          } else {
            this.callbacks.onConnectionChange('DISCONNECTED', 'WebSocket Deriv encerrado após 5 tentativas de reconexão.');
          }
        }
      };
    } catch {
      if (this.mode === 'DERIV_LIVE_PAPER') {
        this.startFallbackSim(symbol);
      } else {
        this.callbacks.onConnectionChange('ERROR', 'Não foi possível inicializar WebSocket Deriv.');
      }
    }
  }

  public async switchSymbol(nextSymbol: string): Promise<void> {
    this.symbol = nextSymbol;
    if (this.fallbackTimer) {
      this.startFallbackSim(nextSymbol);
      return;
    }
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      await this.connect(this.mode, nextSymbol);
      return;
    }
    await this.subscribeSymbol(nextSymbol);
  }

  public disconnect(): void {
    this.disposed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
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

  private async subscribeSymbol(symbol: string): Promise<void> {
    const spec = getOmniV10AssetSpec(symbol);

    // Cancela assinatura anterior de ticks
    if (this.tickSubscriptionId && this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ forget: this.tickSubscriptionId }));
      } catch {
        // ignore
      }
      this.tickSubscriptionId = null;
    }

    // 1. Baixa histórico de 160 velas M1 reais da Deriv
    try {
      const res = await this.sendRequest({
        ticks_history: symbol,
        adjust_start_time: 1,
        count: 160,
        end: 'latest',
        granularity: 60,
        style: 'candles',
      });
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
        this.callbacks.onHistoryCandles(symbol, mapped, 'DERIV_WS');
      } else {
        const seed = generateFallbackSeedCandles(spec, 160);
        this.lastMidBySymbol.set(symbol, seed[seed.length - 1].close);
        this.callbacks.onHistoryCandles(symbol, seed, 'FALLBACK_SIM');
      }
    } catch {
      const seed = generateFallbackSeedCandles(spec, 160);
      this.lastMidBySymbol.set(symbol, seed[seed.length - 1].close);
      this.callbacks.onHistoryCandles(symbol, seed, 'FALLBACK_SIM');
    }

    // 2. Assina stream de ticks em tempo real
    try {
      const tickRes = await this.sendRequest({ ticks: symbol, subscribe: 1 });
      const sub = tickRes.subscription as Record<string, unknown> | undefined;
      if (sub?.id) {
        this.tickSubscriptionId = String(sub.id);
      }
      if (tickRes.tick) {
        this.emitTickFrame(tickRes.tick as Record<string, unknown>);
      }
    } catch {
      // Se mercado fechado (ex.: Forex fim de semana), avisa mantendo o histórico carregado
    }

    // 3. Descobre multiplicadores reais ativos na Deriv via contracts_for (em paralelo, não bloqueante)
    void this.fetchLiveMultipliers(symbol);
  }

  private async fetchLiveMultipliers(symbol: string): Promise<void> {
    if (!this.callbacks.onLiveMultipliers || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      const res = await this.sendRequest({
        contracts_for: symbol,
        currency: this.currency || 'USD',
      });
      const cf = res.contracts_for as Record<string, unknown> | undefined;
      const available = Array.isArray(cf?.available)
        ? (cf?.available as Array<Record<string, unknown>>)
        : [];
      const multSet = new Set<number>();
      for (const item of available) {
        if (item.contract_type === 'MULTUP' || item.contract_type === 'MULTDOWN') {
          const range = Array.isArray(item.multiplier_range) ? item.multiplier_range : [];
          for (const m of range) {
            const num = Number(m);
            if (Number.isFinite(num) && num > 0) multSet.add(num);
          }
        }
      }
      if (multSet.size > 0 && this.symbol === symbol) {
        const sorted = Array.from(multSet).sort((a, b) => a - b);
        this.callbacks.onLiveMultipliers(symbol, sorted);
      }
    } catch {
      // Mantém tabela padrão de multiplicadores do ativo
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
    error?: string;
  }> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return { ok: false, error: 'WebSocket da Deriv não está conectado.' };
    }

    try {
      const proposalRes = await this.sendRequest({
        proposal: 1,
        amount: Number(params.stakeUsd.toFixed(2)),
        basis: 'stake',
        contract_type: params.side,
        currency: this.currency || 'USD',
        symbol: params.symbol,
        multiplier: params.multiplier,
        limit_order: {
          stop_loss: Number(Math.max(0.2, Math.min(params.stopLossUsd, params.stakeUsd * 0.95)).toFixed(2)),
          take_profit: Number(Math.max(0.3, params.takeProfitUsd).toFixed(2)),
        },
      });

      if (proposalRes.error) {
        const errObj = proposalRes.error as Record<string, unknown>;
        return { ok: false, error: String(errObj.message || 'Proposta rejeitada pela Deriv') };
      }

      const proposal = proposalRes.proposal as Record<string, unknown> | undefined;
      if (!proposal?.id) {
        return { ok: false, error: 'ID da proposta Multiplier ausente.' };
      }

      const buyRes = await this.sendRequest({
        buy: String(proposal.id),
        price: Number(proposal.ask_price ?? params.stakeUsd),
      });

      if (buyRes.error) {
        const errObj = buyRes.error as Record<string, unknown>;
        return { ok: false, error: String(errObj.message || 'Execução rejeitada pela Deriv') };
      }

      const buy = buyRes.buy as Record<string, unknown> | undefined;
      const contractId = Number(buy?.contract_id ?? 0);
      if (!contractId) {
        return { ok: false, error: 'Contrato Multiplier não retornou contract_id.' };
      }

      // Assina atualizações em tempo real do contrato aberto
      this.sendRequest({
        proposal_open_contract: 1,
        contract_id: contractId,
        subscribe: 1,
      }).catch(() => {});

      return {
        ok: true,
        contractId,
        buyPrice: Number(buy?.buy_price ?? params.stakeUsd),
        entrySpot: Number(proposal.spot ?? this.lastMidBySymbol.get(params.symbol) ?? 0),
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao enviar ordem Multiplier.',
      };
    }
  }

  /**
   * Atualiza o Stop Loss / Take Profit de um contrato Multiplier aberto (Break-Even 1R / Trailing).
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

  /** Fecha imediatamente um contrato Multiplier aberto na Deriv (Manual / Kill Switch / HWM Lock). */
  public async sellMultiplierContract(contractId: number): Promise<boolean> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      const res = await this.sendRequest({
        sell: contractId,
        price: 0,
      });
      return !res.error;
    } catch {
      return false;
    }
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
      const poc = msg.proposal_open_contract as Record<string, unknown>;
      const contractId = Number(poc.contract_id ?? 0);
      if (contractId > 0) {
        this.callbacks.onContractUpdate({
          contractId,
          symbol: String(poc.underlying ?? this.symbol),
          currentSpot: Number(poc.current_spot ?? poc.entry_spot ?? 0),
          profitUsd: Number(poc.profit ?? 0),
          isSold: Boolean(poc.is_sold),
          status: String(poc.status ?? 'open'),
          sellSpot: poc.exit_tick ? Number(poc.exit_tick) : undefined,
          buyPrice: poc.buy_price ? Number(poc.buy_price) : undefined,
        });
      }
    }
  }

  private emitTickFrame(tick: Record<string, unknown>): void {
    const symbol = String(tick.symbol ?? this.symbol);
    if (symbol !== this.symbol) return;

    const quote = Number(tick.quote ?? 0);
    if (!Number.isFinite(quote) || quote <= 0) return;

    const spec = getOmniV10AssetSpec(symbol);
    const bid = Number(tick.bid ?? quote - quote * (spec.estimatedSpreadBps / 20000));
    const ask = Number(tick.ask ?? quote + quote * (spec.estimatedSpreadBps / 20000));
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
    });
  }

  private startFallbackSim(symbol: string): void {
    if (this.fallbackTimer) clearInterval(this.fallbackTimer);
    const spec: OmniV10AssetSpec = getOmniV10AssetSpec(symbol);
    const seed = generateFallbackSeedCandles(spec, 160);
    let price = seed[seed.length - 1].close;
    let anchorMean = price;
    let phase: 'RANGE' | 'TREND_UP' | 'TREND_DOWN' = 'RANGE';
    let phaseRemaining = 36;
    let step = 0;

    this.callbacks.onConnectionChange(
      'FALLBACK_SIM',
      'WebSocket Deriv indisponível neste ambiente — operando em fallback sintético local.'
    );
    this.callbacks.onHistoryCandles(symbol, seed, 'FALLBACK_SIM');
    this.callbacks.onPing(12);

    this.fallbackTimer = setInterval(() => {
      if (this.disposed) return;
      step += 1;
      phaseRemaining -= 1;

      // Alterna realisticamente entre consolidação Ornstein-Uhlenbeck e tendências estruturadas (sem explosão linear artificial)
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
        // Força de retorno elástico Ornstein-Uhlenbeck em direção à média local
        const distPct = (price - anchorMean) / Math.max(anchorMean, 1e-6);
        driftPct = -distPct * 0.045;
      } else {
        const dir = phase === 'TREND_UP' ? 1 : -1;
        // Tendência com micro-pullbacks senoidais realistas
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
      });
    }, 900);
  }
}
