// /src/lib/derivMarketSnapshot.ts
// Serviço server-side leve que consulta dados de mercado AO VIVO da corretora Deriv
// via WebSocket público (active_symbols + velas 1m recentes) com cache curto de 20s.
// Não requer token privado e fornece telemetria real de preço, volatilidade e regime VR(4)
// para a Ajuda IA Claritas.

import WebSocket from 'ws';
import { isWithinForexRolloverWindow } from '@/features/trading/services/apex-market-adapter';

const DERIV_PUBLIC_WS_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const CACHE_TTL_MS = 20_000;
const WS_TIMEOUT_MS = 6_500;

export type MarketPulseCategory = 'FOREX' | 'OURO' | 'CRIPTO' | 'SINTETICO' | 'OUTRO';
export type MarketPulseRegime = 'PERSISTENTE' | 'REVERSIVO' | 'ALEATORIO' | 'INDISPONIVEL';

export interface DerivMarketAssetPulse {
  symbol: string;
  label: string;
  category: MarketPulseCategory;
  isOpen: boolean;
  spot: number | null;
  change15mPct: number | null;
  change60mPct: number | null;
  volatility1mBps: number | null;
  atr14Bps: number | null;
  vr4: number | null;
  regime: MarketPulseRegime;
  recommendedLab: string;
  candlesCount: number;
}

export interface DerivMarketPulse {
  ok: boolean;
  fetchedAtIso: string;
  source: 'DERIV_PUBLIC_WS';
  cached: boolean;
  openMarketsSummary: {
    totalActiveSymbols: number;
    openForex: number;
    openCommodities: number;
    openCrypto: number;
    openSynthetics: number;
  };
  nyRolloverWarning: {
    active: boolean;
    message: string;
  };
  assets: DerivMarketAssetPulse[];
  focusedSymbol?: string;
  error?: string;
}

interface CoreBasketItem {
  symbol: string;
  label: string;
  category: MarketPulseCategory;
}

const CORE_BASKET: CoreBasketItem[] = [
  { symbol: 'frxEURUSD', label: 'EUR/USD', category: 'FOREX' },
  { symbol: 'frxGBPUSD', label: 'GBP/USD', category: 'FOREX' },
  { symbol: 'frxUSDJPY', label: 'USD/JPY', category: 'FOREX' },
  { symbol: 'frxXAUUSD', label: 'Ouro (XAU/USD)', category: 'OURO' },
  { symbol: 'cryBTCUSD', label: 'Bitcoin (BTC/USD)', category: 'CRIPTO' },
  { symbol: 'cryETHUSD', label: 'Ethereum (ETH/USD)', category: 'CRIPTO' },
  { symbol: 'R_100', label: 'Volatility 100', category: 'SINTETICO' },
  { symbol: '1HZ100V', label: 'Volatility 100 (1s)', category: 'SINTETICO' },
];

const pulseCache = new Map<string, { ts: number; data: DerivMarketPulse }>();

function inferCategory(symbol: string): MarketPulseCategory {
  if (/^frxXAU|^frxXAG|^WLDAU/i.test(symbol)) return 'OURO';
  if (/^frx/i.test(symbol)) return 'FOREX';
  if (/^cry/i.test(symbol)) return 'CRIPTO';
  if (/^(R_|1HZ|JD|BOOM|CRASH|stpRNG)/i.test(symbol)) return 'SINTETICO';
  return 'OUTRO';
}

function round(val: number, decimals = 4): number {
  const f = Math.pow(10, decimals);
  return Math.round(val * f) / f;
}

interface RawCandle {
  epoch: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

function computeCandleMetrics(
  candles: RawCandle[],
  category: MarketPulseCategory,
  isOpen: boolean
): Omit<DerivMarketAssetPulse, 'symbol' | 'label' | 'category' | 'isOpen'> {
  if (!candles || candles.length < 16) {
    return {
      spot: candles.length > 0 ? candles[candles.length - 1].close : null,
      change15mPct: null,
      change60mPct: null,
      volatility1mBps: null,
      atr14Bps: null,
      vr4: null,
      regime: 'INDISPONIVEL',
      recommendedLab: isOpen ? 'Coletando histórico 1m' : 'Mercado fechado',
      candlesCount: candles.length,
    };
  }

  const last = candles[candles.length - 1];
  const prev15 = candles[Math.max(0, candles.length - 16)];
  const first = candles[0];

  const spot = last.close;
  const change15mPct = prev15.close > 0 ? round(((spot - prev15.close) / prev15.close) * 100, 3) : null;
  const change60mPct = first.close > 0 ? round(((spot - first.close) / first.close) * 100, 3) : null;

  // Retornos logarítmicos de 1m
  const rets: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const c0 = candles[i - 1].close;
    const c1 = candles[i].close;
    if (c0 > 0 && c1 > 0) {
      rets.push(Math.log(c1 / c0));
    }
  }

  let volatility1mBps: number | null = null;
  let vr4: number | null = null;
  let regime: MarketPulseRegime = 'ALEATORIO';

  if (rets.length >= 12) {
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const var1 = rets.reduce((acc, r) => acc + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1);
    const std1 = Math.sqrt(Math.max(0, var1));
    volatility1mBps = round(std1 * 10_000, 2);

    // Lo-MacKinlay Variance Ratio VR(4) sobre retornos agregados de 4 minutos
    const k = 4;
    if (rets.length >= k * 3 && var1 > 1e-14) {
      const kRets: number[] = [];
      for (let i = k; i < candles.length; i += 1) {
        const c0 = candles[i - k].close;
        const c1 = candles[i].close;
        if (c0 > 0 && c1 > 0) kRets.push(Math.log(c1 / c0));
      }
      if (kRets.length >= 8) {
        const meanK = kRets.reduce((a, b) => a + b, 0) / kRets.length;
        const varK = kRets.reduce((acc, r) => acc + (r - meanK) ** 2, 0) / Math.max(1, kRets.length - 1);
        const rawVr4 = varK / (k * var1);
        if (Number.isFinite(rawVr4) && rawVr4 > 0 && rawVr4 < 5) {
          vr4 = round(rawVr4, 2);
          if (vr4 >= 1.15) regime = 'PERSISTENTE';
          else if (vr4 <= 0.85) regime = 'REVERSIVO';
          else regime = 'ALEATORIO';
        }
      }
    }
  }

  // ATR(14) em pontos-base (bps)
  const atrPeriod = Math.min(14, candles.length - 1);
  let trSum = 0;
  for (let i = candles.length - atrPeriod; i < candles.length; i += 1) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prevClose),
      Math.abs(cur.low - prevClose)
    );
    trSum += tr;
  }
  const atr = atrPeriod > 0 ? trSum / atrPeriod : 0;
  const atr14Bps = spot > 0 ? round((atr / spot) * 10_000, 2) : null;

  let recommendedLab = 'Observar (Backtesting OOS)';
  if (!isOpen) {
    recommendedLab = 'Mercado fechado na Deriv';
  } else if (category === 'FOREX' || category === 'OURO') {
    if (regime === 'PERSISTENTE') recommendedLab = 'Apex HFT (15m+) / Multipliers';
    else if (regime === 'REVERSIVO') recommendedLab = 'Apex HFT Snapback (15m+) / Forex Lab';
    else recommendedLab = 'Forex Lab (aguardar regime claro)';
  } else if (category === 'CRIPTO') {
    recommendedLab = regime === 'PERSISTENTE' ? 'Crypto Lab V4 / Deriv Multipliers' : 'Crypto Lab V4 (Shadow / OOS)';
  } else if (category === 'SINTETICO') {
    if (volatility1mBps !== null && volatility1mBps < 8) {
      recommendedLab = 'Deriv Accumulators (baixa vol)';
    } else if (regime !== 'ALEATORIO') {
      recommendedLab = 'Apex HFT (10+ ticks) / Volatilidade';
    } else {
      recommendedLab = 'Ruído alto — preferir mercados reais';
    }
  }

  return {
    spot,
    change15mPct,
    change60mPct,
    volatility1mBps,
    atr14Bps,
    vr4,
    regime,
    recommendedLab,
    candlesCount: candles.length,
  };
}

export function sanitizeBrokerSymbol(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!/^[A-Za-z0-9_]{2,24}$/.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Busca um snapshot em tempo real dos mercados na Deriv via WebSocket público.
 */
export async function fetchDerivMarketPulse(options?: {
  focusSymbol?: string | null;
  forceRefresh?: boolean;
}): Promise<DerivMarketPulse> {
  const focusSymbol = sanitizeBrokerSymbol(options?.focusSymbol);
  const cacheKey = focusSymbol || '__default__';
  const now = Date.now();

  if (!options?.forceRefresh) {
    const hit = pulseCache.get(cacheKey);
    if (hit && now - hit.ts < CACHE_TTL_MS) {
      return { ...hit.data, cached: true };
    }
  }

  const nowEpochSec = Math.floor(now / 1000);
  const inRollover = isWithinForexRolloverWindow(nowEpochSec);
  const nyRolloverWarning = {
    active: inRollover,
    message: inRollover
      ? 'Janela de rollover NY 17h ET ativa agora: spreads de Forex e Ouro ficam alargados; evite novas entradas em FX.'
      : 'Fora da janela de rollover diário de NY (17h ET).',
  };

  const basket: CoreBasketItem[] = [...CORE_BASKET];
  if (focusSymbol && !basket.some((item) => item.symbol === focusSymbol)) {
    basket.unshift({
      symbol: focusSymbol,
      label: focusSymbol,
      category: inferCategory(focusSymbol),
    });
  }

  try {
    const result = await new Promise<DerivMarketPulse>((resolve, reject) => {
      const ws = new WebSocket(DERIV_PUBLIC_WS_URL);
      let settled = false;
      let nextReqId = 1;

      const openMap = new Map<string, { isOpen: boolean; displayName: string }>();
      const candlesMap = new Map<string, RawCandle[]>();
      const openSummary = {
        totalActiveSymbols: 0,
        openForex: 0,
        openCommodities: 0,
        openCrypto: 0,
        openSynthetics: 0,
      };

      const pendingHistoryReqIds = new Map<number, string>();
      let activeSymbolsDone = false;

      const finish = (payload: DerivMarketPulse) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        try {
          ws.close();
        } catch {
          // ignore
        }
        resolve(payload);
      };

      const buildFinalPayload = (): DerivMarketPulse => {
        const assets: DerivMarketAssetPulse[] = basket.map((item) => {
          const meta = openMap.get(item.symbol);
          const isOpen = meta ? meta.isOpen : true;
          const label = meta?.displayName || item.label;
          const candles = candlesMap.get(item.symbol) || [];
          const metrics = computeCandleMetrics(candles, item.category, isOpen);
          return {
            symbol: item.symbol,
            label,
            category: item.category,
            isOpen,
            ...metrics,
          };
        });

        return {
          ok: true,
          fetchedAtIso: new Date().toISOString(),
          source: 'DERIV_PUBLIC_WS',
          cached: false,
          openMarketsSummary: openSummary,
          nyRolloverWarning,
          assets,
          focusedSymbol: focusSymbol,
        };
      };

      const maybeResolve = () => {
        if (activeSymbolsDone && pendingHistoryReqIds.size === 0) {
          finish(buildFinalPayload());
        }
      };

      const timeout = setTimeout(() => {
        // Se já obtivemos dados parciais úteis, devolve o que chegou em vez de falhar
        if (candlesMap.size > 0 || activeSymbolsDone) {
          finish(buildFinalPayload());
        } else {
          settled = true;
          try {
            ws.close();
          } catch {
            // ignore
          }
          reject(new Error('Tempo esgotado ao consultar o feed público da Deriv.'));
        }
      }, WS_TIMEOUT_MS);

      ws.on('open', () => {
        // 1. Pede lista de símbolos ativos para status real de mercado aberto/fechado
        const activeReqId = nextReqId++;
        ws.send(
          JSON.stringify({
            active_symbols: 'brief',
            req_id: activeReqId,
          })
        );

        // 2. Pede 60 velas de 1m de cada ativo da cesta em paralelo
        for (const item of basket) {
          const reqId = nextReqId++;
          pendingHistoryReqIds.set(reqId, item.symbol);
          ws.send(
            JSON.stringify({
              ticks_history: item.symbol,
              end: 'latest',
              count: 60,
              style: 'candles',
              granularity: 60,
              req_id: reqId,
            })
          );
        }
      });

      ws.on('message', (rawBuf) => {
        try {
          const msg = JSON.parse(rawBuf.toString('utf-8')) as Record<string, unknown>;
          const reqId = typeof msg.req_id === 'number' ? msg.req_id : -1;

          if (msg.msg_type === 'active_symbols') {
            activeSymbolsDone = true;
            const list = Array.isArray(msg.active_symbols) ? msg.active_symbols : [];
            openSummary.totalActiveSymbols = list.length;
            for (const entry of list) {
              if (!entry || typeof entry !== 'object') continue;
              const rec = entry as Record<string, unknown>;
              const sym = String(rec.underlying_symbol || rec.symbol || '');
              const isOpen = rec.exchange_is_open === 1 || rec.exchange_is_open === true;
              const displayName = String(rec.underlying_symbol_name || rec.display_name || sym);
              const market = String(rec.market || '').toLowerCase();
              if (sym) openMap.set(sym, { isOpen, displayName });
              if (isOpen) {
                if (market === 'forex') openSummary.openForex += 1;
                else if (market === 'commodities') openSummary.openCommodities += 1;
                else if (market === 'cryptocurrency') openSummary.openCrypto += 1;
                else if (market === 'synthetic_index') openSummary.openSynthetics += 1;
              }
            }
            maybeResolve();
            return;
          }

          if (pendingHistoryReqIds.has(reqId)) {
            const sym = pendingHistoryReqIds.get(reqId)!;
            pendingHistoryReqIds.delete(reqId);
            if (Array.isArray(msg.candles)) {
              const parsed: RawCandle[] = [];
              for (const c of msg.candles) {
                if (!c || typeof c !== 'object') continue;
                const rec = c as Record<string, unknown>;
                const epoch = Number(rec.epoch);
                const open = Number(rec.open);
                const high = Number(rec.high);
                const low = Number(rec.low);
                const close = Number(rec.close);
                if (
                  Number.isFinite(epoch) &&
                  Number.isFinite(open) &&
                  Number.isFinite(high) &&
                  Number.isFinite(low) &&
                  Number.isFinite(close)
                ) {
                  parsed.push({ epoch, open, high, low, close });
                }
              }
              candlesMap.set(sym, parsed);
            }
            maybeResolve();
          }
        } catch {
          // ignora mensagem malformada
        }
      });

      ws.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          reject(err);
        }
      });
    });

    pulseCache.set(cacheKey, { ts: Date.now(), data: result });
    return result;
  } catch (err) {
    return {
      ok: false,
      fetchedAtIso: new Date().toISOString(),
      source: 'DERIV_PUBLIC_WS',
      cached: false,
      openMarketsSummary: {
        totalActiveSymbols: 0,
        openForex: 0,
        openCommodities: 0,
        openCrypto: 0,
        openSynthetics: 0,
      },
      nyRolloverWarning,
      assets: [],
      focusedSymbol: focusSymbol,
      error: err instanceof Error ? err.message : 'Feed de mercado Deriv temporariamente indisponível.',
    };
  }
}

/**
 * Formata o snapshot de mercado ao vivo da Deriv em texto enxuto e legível
 * para injeção direta no prompt da Ajuda IA Claritas.
 */
export function formatMarketPulseForPrompt(pulse: DerivMarketPulse): string {
  if (!pulse.ok || pulse.assets.length === 0) {
    return `Feed ao vivo da corretora Deriv indisponível neste instante (${pulse.error || 'sem resposta'}). ${pulse.nyRolloverWarning.message}`;
  }

  const s = pulse.openMarketsSummary;
  const lines: string[] = [
    `TELEMETRIA AO VIVO DA CORRETORA DERIV (capturada em ${pulse.fetchedAtIso}):`,
    `- Mercados abertos agora: Forex=${s.openForex}, Commodities/Ouro=${s.openCommodities}, Cripto=${s.openCrypto}, Sintéticos=${s.openSynthetics} (total listados=${s.totalActiveSymbols}).`,
    `- Janela Rollover NY 17h ET: ${pulse.nyRolloverWarning.active ? 'ATIVO (CUIDADO: spreads alargados em FX/Ouro)' : 'Normal (fora do rollover)'}.`,
  ];

  for (const a of pulse.assets) {
    const spotStr = a.spot !== null ? a.spot.toString() : 'n/d';
    const c15 = a.change15mPct !== null ? `${a.change15mPct >= 0 ? '+' : ''}${a.change15mPct.toFixed(2)}%` : 'n/d';
    const c60 = a.change60mPct !== null ? `${a.change60mPct >= 0 ? '+' : ''}${a.change60mPct.toFixed(2)}%` : 'n/d';
    const vol = a.volatility1mBps !== null ? `${a.volatility1mBps.toFixed(1)}bps` : 'n/d';
    const atr = a.atr14Bps !== null ? `${a.atr14Bps.toFixed(1)}bps` : 'n/d';
    const vr = a.vr4 !== null ? a.vr4.toFixed(2) : 'n/d';
    lines.push(
      `  • ${a.symbol} (${a.label}, ${a.category}, ${a.isOpen ? 'ABERTO' : 'FECHADO'}): spot=${spotStr}, 15m=${c15}, 1h=${c60}, vol1m=${vol}, ATR14=${atr}, VR4=${vr} [${a.regime}] → Sugestão: ${a.recommendedLab}`
    );
  }

  return lines.join('\n');
}
