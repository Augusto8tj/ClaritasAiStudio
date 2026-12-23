// /src/features/trading/services/apex-market-adapter.ts
/**
 * Adaptador Universal de Mercados para o Apex HFT Desk (v8.2).
 * Unifica:
 *  1) Interface plugável de corretoras (Deriv WS, CSV/ZIP externo, futura API BMV / corretora externa).
 *  2) Calendário NY 17:00 com horário de verão (DST) reaproveitado do Forex Lab para filtrar janelas de rollover.
 *  3) Importador universal de velas 1m (CSV/ZIP: Dukascopy, HistData, MetaTrader, Binance, Yahoo/BMV)
 *     com diagnóstico de qualidade e fusível de fim de semana.
 *  4) Especificação adaptativa por classe de ativo e regras reais da corretora (contracts_for).
 */

import type { CandleData, TickData } from '@/lib/types';
import {
  readCandlesFromFile,
  parseKlinesCsv,
  mergeCandles,
  assessQuality,
  type FileLike,
  type QualityReport,
} from '@/features/trading/services/candle-csv-import';
import {
  parseForexCsv,
  detectPairFromFilename,
  fillShortGaps,
  weekendFuseDiagnostics,
  type WeekendDiag,
} from '@/features/trading/services/forex-import';
import {
  rolloverUtcHour,
  ROLL_BEFORE_MIN,
  ROLL_AFTER_MIN,
} from '@/features/trading/services/fx-calendar';

export type ApexMarketDataSource = 'DERIV_WS' | 'EXTERNAL_CSV' | 'CUSTOM_BROKER_API';

export type ApexScannerMarketFocus = 'REAL_MARKETS' | 'ALL' | 'SYNTHETICS';

export interface ApexExternalMarketDataset {
  id: string;
  symbol: string;
  label: string;
  source: ApexMarketDataSource;
  assetKind: 'FOREX_COMMODITY' | 'CRYPTO' | 'EQUITY_INDEX' | 'SYNTHETIC';
  candles: CandleData[];
  candleCount: number;
  fromEpoch: number;
  toEpoch: number;
  medianStepSeconds: number;
  detectedFormat: string;
  sourceFiles: string[];
  gapsFilled: number;
  quality: QualityReport;
  weekendFuse: WeekendDiag | null;
  importedAt: string;
  /** Horizonte mínimo em segundos para estudo 70/30 (ex.: 900s = 15m Forex Deriv; 300s/900s para BMV/Ações). */
  studyMinHorizonSeconds: number;
  /** Payout equivalente para simulação de EV quando fora da Deriv (padrão 85% ou 92% em simulação spot). */
  simulatedPayoutPct: number;
}

export interface ApexMarketDataAdapter {
  readonly id: string;
  readonly name: string;
  readonly source: ApexMarketDataSource;
  readonly supportsLiveExecution: boolean;
  readonly supportsTicks: boolean;
  readonly supportsCandles1m: boolean;
  fetchCandles1m?: (symbol: string, count: number) => Promise<CandleData[]>;
  fetchTicks?: (symbol: string, count: number) => Promise<TickData[]>;
}

const KNOWN_BMV_AND_INDEX_TOKENS = [
  'WALMEX',
  'AMXL',
  'FEMSAUBD',
  'GFNORTEO',
  'BIMBOA',
  'CEMEXCPO',
  'GMEXICOB',
  'TLEVISACPO',
  'ASURB',
  'GAPB',
  'OMAB',
  'KIMBERA',
  'GRUMAB',
  'ORBIA',
  'ALFAA',
  'PINFRA',
  'IPC',
  'MXX',
  'NAFTRAC',
  'SPX',
  'US500',
  'NAS100',
  'US30',
  'IBOV',
  'WIN',
  'WDO',
] as const;

/**
 * Converte um nome de arquivo (Dukascopy, HistData, MT4, Binance, Yahoo/BMV) em um símbolo padronizado.
 */
export function detectAnyMarketSymbolFromFilename(filename: string): {
  symbol: string;
  assetKind: ApexExternalMarketDataset['assetKind'];
  label: string;
} {
  const upper = String(filename || '').toUpperCase();

  // 1. Par de Forex (reaproveita detector do Forex Lab)
  const fxPair = detectPairFromFilename(filename);
  if (fxPair) {
    return {
      symbol: `frx${fxPair}`,
      assetKind: 'FOREX_COMMODITY',
      label: `${fxPair.slice(0, 3)}/${fxPair.slice(3)} (CSV)`,
    };
  }

  // 2. Ouro / Prata
  if (/XAUUSD|GOLD|OURO/.test(upper)) {
    return { symbol: 'frxXAUUSD', assetKind: 'FOREX_COMMODITY', label: 'XAU/USD Ouro (CSV)' };
  }
  if (/XAGUSD|SILVER|PRATA/.test(upper)) {
    return { symbol: 'frxXAGUSD', assetKind: 'FOREX_COMMODITY', label: 'XAG/USD Prata (CSV)' };
  }

  // 3. Criptomoedas comuns
  const cryptoMap: Array<[RegExp, string, string]> = [
    [/BTCUSDT?|BITCOIN/, 'cryBTCUSD', 'BTC/USD (CSV)'],
    [/ETHUSDT?|ETHEREUM/, 'cryETHUSD', 'ETH/USD (CSV)'],
    [/SOLUSDT?/, 'crySOLUSD', 'SOL/USD (CSV)'],
    [/XRPUSDT?/, 'cryXRPUSD', 'XRP/USD (CSV)'],
    [/BNBUSDT?/, 'cryBNBUSD', 'BNB/USD (CSV)'],
  ];
  for (const [rx, sym, label] of cryptoMap) {
    if (rx.test(upper)) {
      return { symbol: sym, assetKind: 'CRYPTO', label };
    }
  }

  // 4. Ações e Índices da BMV (Bolsa Mexicana de Valores) e Índices Globais
  for (const token of KNOWN_BMV_AND_INDEX_TOKENS) {
    const rx = new RegExp(`(^|[^A-Z0-9])${token}(\\.MX)?([^A-Z0-9]|$)`);
    if (rx.test(upper)) {
      const isGlobalIdx = ['SPX', 'US500', 'NAS100', 'US30', 'IBOV', 'WIN', 'WDO'].includes(token);
      const prefix = isGlobalIdx ? 'IDX_' : 'BMV_';
      return {
        symbol: `${prefix}${token}`,
        assetKind: 'EQUITY_INDEX',
        label: isGlobalIdx ? `${token} Índice (CSV)` : `${token}.MX BMV (CSV)`,
      };
    }
  }

  // 5. Fallback genérico: usa o stem sanitizado do arquivo
  const stem = upper
    .replace(/\.(CSV|TXT|ZIP)$/i, '')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 18);
  const safeStem = stem || 'EXT_ASSET';
  return {
    symbol: `EXT_${safeStem}`,
    assetKind: 'EQUITY_INDEX',
    label: `${safeStem} (CSV)`,
  };
}

/**
 * Verifica se um timestamp UTC (em segundos) cai dentro da janela diária de rollover NY 17:00 ET
 * (com ajuste automático de horário de verão americano DST: 21:00 UTC no verão, 22:00 UTC no inverno).
 * Janela padrão: 15 min antes até 30 min depois do rollover.
 */
export function isWithinForexRolloverWindow(
  epochSec: number,
  beforeMin = ROLL_BEFORE_MIN,
  afterMin = ROLL_AFTER_MIN
): boolean {
  if (!Number.isFinite(epochSec) || epochSec <= 0) return false;
  const rollHourUtc = rolloverUtcHour(epochSec);
  const dt = new Date(epochSec * 1000);
  const minuteOfDay = dt.getUTCHours() * 60 + dt.getUTCMinutes();
  const rollMinuteOfDay = rollHourUtc * 60;
  let diff = minuteOfDay - rollMinuteOfDay;
  if (diff > 720) diff -= 1440;
  if (diff < -720) diff += 1440;
  return diff >= -beforeMin && diff <= afterMin;
}

function estimateMedianStepSeconds(candles: CandleData[]): number {
  if (candles.length < 2) return 60;
  const diffs: number[] = [];
  const step = Math.max(1, Math.floor(candles.length / 400));
  for (let i = step; i < candles.length; i += step) {
    const d = candles[i].epoch - candles[i - 1].epoch;
    if (d > 0 && d <= 3600) diffs.push(d);
  }
  if (diffs.length === 0) return 60;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] || 60;
}

/**
 * Importa múltiplos arquivos CSV ou ZIP (Dukascopy, HistData, MT4, Binance, Yahoo/BMV),
 * deduplica velas, preenche micro-gaps de até 5 min, avalia qualidade e diagnósticos de fim de semana.
 */
export async function importExternalOhlcvFiles(
  files: FileLike[],
  options?: { overrideSymbol?: string; tzOffsetHours?: number }
): Promise<{ datasets: ApexExternalMarketDataset[]; errors: string[] }> {
  const errors: string[] = [];
  const buckets = new Map<
    string,
    {
      meta: { symbol: string; assetKind: ApexExternalMarketDataset['assetKind']; label: string };
      candles: CandleData[];
      skipped: number;
      formats: Set<string>;
      files: string[];
    }
  >();

  for (const file of files) {
    try {
      const detected = options?.overrideSymbol
        ? {
            symbol: options.overrideSymbol.trim(),
            assetKind: (
              /^frx/i.test(options.overrideSymbol)
                ? 'FOREX_COMMODITY'
                : /^cry/i.test(options.overrideSymbol)
                  ? 'CRYPTO'
                  : 'EQUITY_INDEX'
            ) as ApexExternalMarketDataset['assetKind'],
            label: `${options.overrideSymbol.trim()} (CSV)`,
          }
        : detectAnyMarketSymbolFromFilename(file.name);

      let detectedFmt = 'csv';
      const parsed = await readCandlesFromFile(file, (text) => {
        const fx = parseForexCsv(text, { tzOffsetHours: options?.tzOffsetHours ?? 0 });
        const generic = parseKlinesCsv(text);
        if (fx.candles.length >= generic.candles.length && fx.candles.length > 0) {
          const topFmt = Object.entries(fx.formats).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0];
          detectedFmt = topFmt || 'forex_csv';
          return fx;
        }
        detectedFmt = 'ohlcv_csv';
        return generic;
      });

      if (parsed.candles.length === 0) {
        errors.push(`${file.name}: nenhuma vela OHLCV válida encontrada.`);
        continue;
      }

      const existing = buckets.get(detected.symbol);
      if (existing) {
        existing.candles.push(...parsed.candles);
        existing.skipped += parsed.skipped;
        existing.formats.add(detectedFmt);
        existing.files.push(file.name);
      } else {
        buckets.set(detected.symbol, {
          meta: detected,
          candles: [...parsed.candles],
          skipped: parsed.skipped,
          formats: new Set([detectedFmt]),
          files: [file.name],
        });
      }
    } catch (err) {
      errors.push(`${file.name}: ${err instanceof Error ? err.message : 'erro ao ler arquivo'}`);
    }
  }

  const nowIso = new Date().toISOString();
  const datasets: ApexExternalMarketDataset[] = [];

  for (const [symbol, bucket] of buckets.entries()) {
    const merged = mergeCandles(bucket.candles);
    const filled =
      bucket.meta.assetKind === 'FOREX_COMMODITY' || bucket.meta.assetKind === 'EQUITY_INDEX'
        ? fillShortGaps(merged.candles, 5)
        : { candles: merged.candles, filled: 0 };

    if (filled.candles.length < 150) {
      errors.push(
        `${symbol}: apenas ${filled.candles.length} velas após deduplicação (mínimo 150 para Walk-Forward).`
      );
      continue;
    }

    const quality = assessQuality(symbol, merged, bucket.skipped);
    const weekendFuse =
      bucket.meta.assetKind === 'FOREX_COMMODITY'
        ? weekendFuseDiagnostics(filled.candles)
        : null;
    const medianStep = estimateMedianStepSeconds(filled.candles);
    const studyMinHorizonSeconds =
      bucket.meta.assetKind === 'FOREX_COMMODITY'
        ? 900
        : bucket.meta.assetKind === 'EQUITY_INDEX'
          ? Math.max(300, medianStep * 5)
          : Math.max(300, medianStep * 5);

    datasets.push({
      id: `ext_${symbol}_${Date.now()}`,
      symbol,
      label: bucket.meta.label,
      source: 'EXTERNAL_CSV',
      assetKind: bucket.meta.assetKind,
      candles: filled.candles,
      candleCount: filled.candles.length,
      fromEpoch: filled.candles[0]?.epoch ?? 0,
      toEpoch: filled.candles[filled.candles.length - 1]?.epoch ?? 0,
      medianStepSeconds: medianStep,
      detectedFormat: Array.from(bucket.formats).join('+') || 'csv',
      sourceFiles: bucket.files,
      gapsFilled: filled.filled,
      quality,
      weekendFuse,
      importedAt: nowIso,
      studyMinHorizonSeconds,
      simulatedPayoutPct: bucket.meta.assetKind === 'EQUITY_INDEX' ? 92 : 85,
    });
  }

  return { datasets, errors };
}

export interface AdaptiveAssetStudySpec {
  preferredGranularity: 'ticks' | '1m';
  standardSampleCount: number;
  deepSampleCount: number;
  recommendedLatencyDragPct: number;
  applyRolloverGuard: boolean;
  executionModeNote: string;
}

/**
 * Decide dinamicamente a melhor estratégia de coleta e estudo para cada ativo com base
 * na classe de mercado e nas regras reais retornadas por `contracts_for` da Deriv.
 */
export function computeAdaptiveAssetStudySpec(params: {
  symbol: string;
  assetClass: 'SYNTHETIC' | 'FOREX_COMMODITY' | 'CRYPTO' | 'EQUITY_INDEX';
  supportsRiseFallTicks?: boolean;
  supportsRiseFallSeconds?: boolean;
  supportsMultiplier?: boolean;
  minSeconds?: number;
  userGranularity: 'ticks' | '1m';
}): AdaptiveAssetStudySpec {
  const {
    assetClass,
    supportsRiseFallTicks,
    supportsRiseFallSeconds,
    supportsMultiplier,
    minSeconds,
    userGranularity,
  } = params;

  const isLongTimeOnly =
    supportsRiseFallTicks === false &&
    ((supportsRiseFallSeconds === true && (minSeconds ?? 0) >= 60) || supportsMultiplier === true);

  const isRealMarketCandleNative =
    assetClass === 'FOREX_COMMODITY' ||
    assetClass === 'EQUITY_INDEX' ||
    (assetClass === 'CRYPTO' && supportsRiseFallTicks === false);

  const preferredGranularity: 'ticks' | '1m' =
    isLongTimeOnly || isRealMarketCandleNative ? '1m' : userGranularity;

  if (preferredGranularity === '1m') {
    const minS = minSeconds ?? (assetClass === 'FOREX_COMMODITY' ? 900 : 300);
    // Em horizontes >= 15 min (900s), 300ms de latência WebSocket tem impacto mínimo (~0.35%–0.6%)
    const recommendedLatencyDragPct =
      minS >= 900 ? 0.5 : minS >= 300 ? 0.9 : minS >= 60 ? 1.4 : 2.0;

    let executionModeNote = 'Velas 1m (até 20k velas)';
    if (supportsRiseFallSeconds && minSeconds && minSeconds >= 900) {
      executionModeNote = `Rise/Fall ≥ ${Math.round(minSeconds / 60)}m · Velas 1m (20k)`;
    } else if (!supportsRiseFallTicks && !supportsRiseFallSeconds && supportsMultiplier) {
      executionModeNote = 'Apenas Multiplier na Deriv · Estudo 1m (20k)';
    } else if (assetClass === 'EQUITY_INDEX') {
      executionModeNote = 'Mercado Externo / BMV · Velas 1m';
    }

    return {
      preferredGranularity: '1m',
      standardSampleCount: 6000,
      deepSampleCount: 20000,
      recommendedLatencyDragPct,
      applyRolloverGuard: assetClass === 'FOREX_COMMODITY',
      executionModeNote,
    };
  }

  return {
    preferredGranularity: 'ticks',
    standardSampleCount: 8000,
    deepSampleCount: 18000,
    recommendedLatencyDragPct: 2.5,
    applyRolloverGuard: false,
    executionModeNote: 'Ticks Reais (horizonte 10t+ anti-slippage)',
  };
}
