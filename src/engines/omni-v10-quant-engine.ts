// /src/engines/omni-v10-quant-engine.ts
// Motor matemático e estatístico institucional do Apex Omni-Desk v10:
// - Filtro de Kalman 1D (posição + velocidade / inclinação normalizada por ATR + inovação Z-Score)
// - Expoente de Hurst via Rescaled Range (R/S) com correção Anis-Lloyd EXATA via log-gamma (Lanczos)
//   + banda de significância nula Monte Carlo (ruído branco)
// - Entropia Normalizada de Retornos (Shannon + Padrões Ordinais Bandt-Pompe)
// - Eficiência Fractal de Kaufman (ER) + Wilder ATR(14) + VWAP + Bandas de Keltner
// - R Líquido (incluindo comissão e slippage ida/volta), filtro estrito cost_R <= 0.10,
//   validação de clamp de stop (<= 5% de desvio), conversão real Break-Even/Trailing para USD
// - Kelly Bayesiano Fracionário sobre limite inferior da expectância líquida convertido de risco para stake
// - Simulador de execução ÚNICO compartilhado (paridade estrita backtest === replay === paper)
// - Validador Walk-Forward OOS verdadeiro (folds treino/teste rolantes + holdout 20% intocado)
//   com Bootstrap Circular por Blocos, correção de múltiplos testes (Holm) e Deflated Sharpe.

import type {
  BacktestBlockDiagnostics,
  BacktestBlockReasonCount,
  BayesianKellySnapshot,
  DerivActiveSymbolItem,
  HunterAssetScanResult,
  OmniV10AssetClass,
  OmniV10AssetSpec,
  OmniV10BlockCategory,
  OmniV10Candle,
  OmniV10ClosedTrade,
  OmniV10DataSource,
  OmniV10ExecutableStrategy,
  OmniV10HunterStatus,
  OmniV10HunterVerdict,
  OmniV10ExecutionMode,
  OmniV10Position,
  OmniV10QuantTelemetry,
  OmniV10Regime,
  OmniV10RiskConfig,
  OmniV10ShadowVariant,
  OmniV10Side,
  OmniV10SignalDecision,
  OmniV10SizingMode,
  OmniV10StakeMode,
  OmniV10StrategyTag,
  OmniV10Tick,
  OmniV10Timeframe,
  RealCostStore,
  StrategyOosValidationReport,
  TimeframeCostRow,
} from '@/types/omni-desk-v10';
import { resolveEffectiveAssetSpecWithRealCosts } from './omni-v10-real-costs';

export const OMNI_V10_TIMEFRAMES: readonly OmniV10Timeframe[] = ['M1', 'M5', 'M15', 'H1', 'H4'] as const;

export const OMNI_V10_TIMEFRAME_SECONDS: Record<OmniV10Timeframe, number> = {
  M1: 60,
  M5: 300,
  M15: 900,
  H1: 3600,
  H4: 14400,
};

export function getTimeframeBarDurationMs(timeframe: OmniV10Timeframe): number {
  return OMNI_V10_TIMEFRAME_SECONDS[timeframe] * 1000;
}

/**
 * Fase B: Cooldown mínimo após fechamento ajustado ao timeframe (sempre combinado com trava de 1 entrada por vela fechada).
 * Em M1: 25s; em M5..H4: fração proporcional limitada a 120s (além da trava de mesma barra fechada).
 */
export function getMinPostCloseCooldownMs(timeframe: OmniV10Timeframe): number {
  switch (timeframe) {
    case 'M1':
      return 25_000;
    case 'M5':
      return 45_000;
    case 'M15':
      return 60_000;
    case 'H1':
      return 90_000;
    case 'H4':
      return 120_000;
  }
}

/**
 * Fase B: Valida que uma série de velas pertence uniformemente ao timeframe declarado
 * (rejeita velas de timeframe menor enxertadas, timestamps fora de ordem ou duplicados).
 */
export function assertUniformTimeframeCandles(
  candles: Array<{ timestamp: number; timeframe?: OmniV10Timeframe }>,
  expectedTimeframe: OmniV10Timeframe
): { valid: boolean; reason: string | null } {
  if (candles.length < 2) {
    if (candles.length === 1 && candles[0].timeframe && candles[0].timeframe !== expectedTimeframe) {
      return {
        valid: false,
        reason: `Vela marcada como ${candles[0].timeframe} recebida em série ${expectedTimeframe}.`,
      };
    }
    return { valid: true, reason: null };
  }

  const stepMs = getTimeframeBarDurationMs(expectedTimeframe);
  const minAllowedDeltaMs = stepMs * 0.5;

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    if (c.timeframe && c.timeframe !== expectedTimeframe) {
      return {
        valid: false,
        reason: `Mistura de timeframes detectada: vela ${c.timeframe} dentro de série ${expectedTimeframe}.`,
      };
    }
    if (i > 0) {
      const delta = c.timestamp - candles[i - 1].timestamp;
      if (delta <= 0) {
        return {
          valid: false,
          reason: `Timestamp fora de ordem ou duplicado na série ${expectedTimeframe} (delta=${delta}ms).`,
        };
      }
      if (delta < minAllowedDeltaMs) {
        return {
          valid: false,
          reason: `Mistura de timeframes detectada em ${expectedTimeframe}: intervalo de ${Math.round(delta / 1000)}s < mínimo esperado ${Math.round(minAllowedDeltaMs / 1000)}s.`,
        };
      }
    }
  }
  return { valid: true, reason: null };
}

export const OMNI_V10_ASSET_UNIVERSE: OmniV10AssetSpec[] = [
  {
    symbol: '1HZ10V',
    label: 'Volatility 10 (1s) Index',
    shortLabel: 'V10 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [40, 100, 200, 300, 400],
    defaultMultiplier: 100,
    estimatedCommissionBps: 1.0,
    estimatedSpreadBps: 1.5,
    fallbackBasePrice: 9120.4,
    fallbackBarVolPct: 0.00055,
  },
  {
    symbol: '1HZ25V',
    label: 'Volatility 25 (1s) Index',
    shortLabel: 'V25 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [160, 400, 800, 1200, 1600],
    defaultMultiplier: 160,
    estimatedCommissionBps: 1.0,
    estimatedSpreadBps: 2.0,
    fallbackBasePrice: 486250.0,
    fallbackBarVolPct: 0.0011,
  },
  {
    symbol: '1HZ50V',
    label: 'Volatility 50 (1s) Index',
    shortLabel: 'V50 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [80, 200, 400, 600, 800],
    defaultMultiplier: 80,
    estimatedCommissionBps: 1.5,
    estimatedSpreadBps: 2.5,
    fallbackBasePrice: 281450.0,
    fallbackBarVolPct: 0.0018,
  },
  {
    symbol: '1HZ75V',
    label: 'Volatility 75 (1s) Index',
    shortLabel: 'V75 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [50, 100, 200, 300, 500],
    defaultMultiplier: 50,
    estimatedCommissionBps: 2.0,
    estimatedSpreadBps: 3.0,
    fallbackBasePrice: 5420.8,
    fallbackBarVolPct: 0.0026,
  },
  {
    symbol: '1HZ100V',
    label: 'Volatility 100 (1s) Index',
    shortLabel: 'V100 (1s)',
    assetClass: 'SYNTH_1S',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [40, 100, 200, 300, 400],
    defaultMultiplier: 40,
    estimatedCommissionBps: 2.5,
    estimatedSpreadBps: 3.5,
    fallbackBasePrice: 1440.25,
    fallbackBarVolPct: 0.0034,
  },
  {
    symbol: 'R_10',
    label: 'Volatility 10 Index',
    shortLabel: 'V10',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 3,
    pipSize: 0.001,
    is24x7: true,
    supportedMultipliers: [40, 100, 200, 300, 400],
    defaultMultiplier: 100,
    estimatedCommissionBps: 1.5,
    estimatedSpreadBps: 1.5,
    fallbackBasePrice: 6320.125,
    fallbackBarVolPct: 0.0005,
  },
  {
    symbol: 'R_25',
    label: 'Volatility 25 Index',
    shortLabel: 'V25',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 3,
    pipSize: 0.001,
    is24x7: true,
    supportedMultipliers: [20, 40, 100, 200],
    defaultMultiplier: 40,
    estimatedCommissionBps: 2.0,
    estimatedSpreadBps: 2.0,
    fallbackBasePrice: 2154.45,
    fallbackBarVolPct: 0.0011,
  },
  {
    symbol: 'R_50',
    label: 'Volatility 50 Index',
    shortLabel: 'V50',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 4,
    pipSize: 0.0001,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 40,
    estimatedCommissionBps: 2.5,
    estimatedSpreadBps: 2.5,
    fallbackBasePrice: 168.425,
    fallbackBarVolPct: 0.0018,
  },
  {
    symbol: 'R_75',
    label: 'Volatility 75 Index',
    shortLabel: 'V75',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 4,
    pipSize: 0.0001,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 20,
    estimatedCommissionBps: 3.0,
    estimatedSpreadBps: 3.0,
    fallbackBasePrice: 125420.5,
    fallbackBarVolPct: 0.0026,
  },
  {
    symbol: 'R_100',
    label: 'Volatility 100 Index',
    shortLabel: 'V100',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [20, 40, 60, 100],
    defaultMultiplier: 20,
    estimatedCommissionBps: 3.5,
    estimatedSpreadBps: 3.5,
    fallbackBasePrice: 1185.6,
    fallbackBarVolPct: 0.0033,
  },
  {
    symbol: 'stpRNG',
    label: 'Step Index (24/7)',
    shortLabel: 'STEP',
    assetClass: 'SYNTH_CLASSIC',
    decimals: 2,
    pipSize: 0.1,
    is24x7: true,
    supportedMultipliers: [100, 200, 400, 750],
    defaultMultiplier: 200,
    estimatedCommissionBps: 1.5,
    estimatedSpreadBps: 1.0,
    fallbackBasePrice: 8425.3,
    fallbackBarVolPct: 0.00035,
  },
  {
    symbol: 'frxEURUSD',
    label: 'EUR / USD',
    shortLabel: 'EUR/USD',
    assetClass: 'FOREX',
    decimals: 5,
    pipSize: 0.00001,
    is24x7: false,
    supportedMultipliers: [50, 100, 200, 500],
    defaultMultiplier: 200,
    estimatedCommissionBps: 1.5,
    estimatedSpreadBps: 1.0,
    fallbackBasePrice: 1.08425,
    fallbackBarVolPct: 0.00032,
  },
  {
    symbol: 'frxGBPUSD',
    label: 'GBP / USD',
    shortLabel: 'GBP/USD',
    assetClass: 'FOREX',
    decimals: 5,
    pipSize: 0.00001,
    is24x7: false,
    supportedMultipliers: [50, 100, 200, 500],
    defaultMultiplier: 200,
    estimatedCommissionBps: 1.8,
    estimatedSpreadBps: 1.3,
    fallbackBasePrice: 1.2714,
    fallbackBarVolPct: 0.00038,
  },
  {
    symbol: 'frxUSDJPY',
    label: 'USD / JPY',
    shortLabel: 'USD/JPY',
    assetClass: 'FOREX',
    decimals: 3,
    pipSize: 0.001,
    is24x7: false,
    supportedMultipliers: [50, 100, 200, 500],
    defaultMultiplier: 200,
    estimatedCommissionBps: 1.6,
    estimatedSpreadBps: 1.2,
    fallbackBasePrice: 152.84,
    fallbackBarVolPct: 0.00036,
  },
  {
    symbol: 'frxXAUUSD',
    label: 'Ouro (XAU / USD)',
    shortLabel: 'XAU/USD',
    assetClass: 'METALS_CRYPTO',
    decimals: 2,
    pipSize: 0.01,
    is24x7: false,
    supportedMultipliers: [20, 50, 100, 200],
    defaultMultiplier: 100,
    estimatedCommissionBps: 2.5,
    estimatedSpreadBps: 1.8,
    fallbackBasePrice: 2685.4,
    fallbackBarVolPct: 0.00065,
  },
  {
    symbol: 'cryBTCUSD',
    label: 'Bitcoin (BTC / USD)',
    shortLabel: 'BTC/USD',
    assetClass: 'METALS_CRYPTO',
    decimals: 2,
    pipSize: 0.01,
    is24x7: true,
    supportedMultipliers: [20, 50, 100],
    defaultMultiplier: 50,
    estimatedCommissionBps: 6.0,
    estimatedSpreadBps: 4.5,
    fallbackBasePrice: 92450.0,
    fallbackBarVolPct: 0.0016,
  },
];

export const OMNI_V10_BANKROLL_PRESETS = [
  { label: '$10 Micro', bankrollUsd: 10, fixedStakeUsd: 1.0, dailyMaxLossUsd: 3.0, dailyProfitTargetUsd: 5.0, hwmLockMinProfitUsd: 2.0 },
  { label: '$25 Starter', bankrollUsd: 25, fixedStakeUsd: 1.5, dailyMaxLossUsd: 6.0, dailyProfitTargetUsd: 12.0, hwmLockMinProfitUsd: 4.0 },
  { label: '$50 Padrão', bankrollUsd: 50, fixedStakeUsd: 2.0, dailyMaxLossUsd: 10.0, dailyProfitTargetUsd: 20.0, hwmLockMinProfitUsd: 6.0 },
  { label: '$100 Quant', bankrollUsd: 100, fixedStakeUsd: 3.0, dailyMaxLossUsd: 18.0, dailyProfitTargetUsd: 35.0, hwmLockMinProfitUsd: 10.0 },
  { label: '$500 Desk', bankrollUsd: 500, fixedStakeUsd: 10.0, dailyMaxLossUsd: 60.0, dailyProfitTargetUsd: 120.0, hwmLockMinProfitUsd: 30.0 },
] as const;

export const DERIV_MIN_MULTIPLIER_STAKE_USD = 1.0;
export const DEFAULT_COLLECTION_MIN_TRADES = 30;

export const DEFAULT_OMNI_V10_RISK_CONFIG: OmniV10RiskConfig = {
  bankrollUsd: 50,
  stakeMode: 'FIXED_STAKE',
  fixedStakeUsd: 2.0,
  maxKellyRiskPct: 5.0,
  collectionMinTrades: DEFAULT_COLLECTION_MIN_TRADES,
  multiplierOverride: 0,
  maxConcurrentPositions: 1,
  dailyMaxLossUsd: 10.0,
  dailyProfitTargetUsd: 20.0,
  hwmProfitLockEnabled: true,
  hwmLockMinProfitUsd: 6.0,
  consecutiveLossLimit: 3,
  cooldownMinutes: 5,
  erTrendThreshold: 0.48,
  erRangeThreshold: 0.3,
  entropyMaxThreshold: 0.97,
  maxSpreadToAtrRatio: 0.24,
  atrStopMult: 1.35,
  atrTakeProfitMult: 2.05,
  trailingAtrMult: 0.85,
  breakEvenTriggerR: 0.9,
  paperSlippageBps: 1.5,
  autoRotateToBestAsset: false,
  autoScanIntervalMin: 0,
};

export const MAX_ALLOWED_COST_TO_STOP_RATIO = 0.1; // Fase 1.3: bloqueia se cost_R > 0.10
export const MAX_ALLOWED_STOP_CLAMP_DRIFT = 0.05; // Fase 0.5: recusa ordem se clamp alterar risco > 5%

function decimalsFromPipSize(pipSize: number): number {
  if (!Number.isFinite(pipSize) || pipSize <= 0) return 2;
  const exp = Math.round(-Math.log10(pipSize));
  return Math.max(0, Math.min(6, exp));
}

function inferAssetClassFromSymbol(symbol: string, market?: string): OmniV10AssetClass {
  const m = (market || '').toLowerCase();
  if (m === 'forex' || /^frx(?!XAU|XAG|XPD|XPT)/i.test(symbol)) return 'FOREX';
  if (m === 'cryptocurrency' || m === 'commodities' || /^cry|^frxX(AU|AG|PD|PT)|^WLD/i.test(symbol)) {
    return 'METALS_CRYPTO';
  }
  if (/^1HZ/i.test(symbol)) return 'SYNTH_1S';
  if (
    m === 'synthetic_index' ||
    /^(R_|JD|BOOM|CRASH|stpRNG|RDBEAR|RDBULL|MULT)/i.test(symbol)
  ) {
    return 'SYNTH_CLASSIC';
  }
  return 'INDICES_OTHER';
}

/**
 * Resolve dinamicamente as especificações de QUALQUER ativo da Deriv (catálogo live ou código digitado),
 * sem jamais cair silenciosamente em 1HZ25V quando um símbolo novo é escolhido.
 */
export function resolveOmniV10AssetSpec(
  rawSymbol: string,
  catalogItem?: DerivActiveSymbolItem,
  liveMultipliers?: number[]
): OmniV10AssetSpec {
  const symbol = rawSymbol.trim() || '1HZ25V';
  const preset = OMNI_V10_ASSET_UNIVERSE.find(
    (a) => a.symbol.toLowerCase() === symbol.toLowerCase()
  );

  const mults =
    liveMultipliers && liveMultipliers.length > 0
      ? [...liveMultipliers].sort((a, b) => a - b)
      : preset?.supportedMultipliers;

  if (preset) {
    const pipSize =
      catalogItem && catalogItem.pipSize > 0 ? catalogItem.pipSize : preset.pipSize;
    const decimals = catalogItem ? decimalsFromPipSize(pipSize) : preset.decimals;
    const supportedMultipliers = mults ?? preset.supportedMultipliers;
    const defaultMultiplier = supportedMultipliers.includes(preset.defaultMultiplier)
      ? preset.defaultMultiplier
      : supportedMultipliers[0] ?? preset.defaultMultiplier;

    return {
      ...preset,
      label: catalogItem?.displayName || preset.label,
      pipSize,
      decimals,
      supportedMultipliers,
      defaultMultiplier,
    };
  }

  const assetClass = inferAssetClassFromSymbol(symbol, catalogItem?.market);
  const pipSize =
    catalogItem && catalogItem.pipSize > 0
      ? catalogItem.pipSize
      : assetClass === 'FOREX'
      ? /JPY/i.test(symbol)
        ? 0.001
        : 0.00001
      : 0.01;
  const decimals = decimalsFromPipSize(pipSize);
  const supportedMultipliers =
    mults ??
    (assetClass === 'FOREX'
      ? [50, 100, 200, 500]
      : assetClass === 'METALS_CRYPTO'
      ? [20, 50, 100]
      : [20, 40, 60, 100, 200]);

  const label = catalogItem?.displayName || symbol;
  const shortLabel =
    label.length <= 12
      ? label
      : symbol.length <= 10
      ? symbol
      : label.slice(0, 11).trim();

  return {
    symbol,
    label,
    shortLabel,
    assetClass,
    decimals,
    pipSize,
    is24x7: assetClass === 'SYNTH_1S' || assetClass === 'SYNTH_CLASSIC' || /^cry/i.test(symbol),
    supportedMultipliers,
    defaultMultiplier: supportedMultipliers[0] ?? 40,
    estimatedCommissionBps: assetClass === 'FOREX' ? 1.8 : assetClass === 'METALS_CRYPTO' ? 5.0 : 2.0,
    estimatedSpreadBps: assetClass === 'FOREX' ? 1.2 : assetClass === 'METALS_CRYPTO' ? 4.0 : 2.5,
    fallbackBasePrice: assetClass === 'FOREX' ? 1.0 : 1000.0,
    fallbackBarVolPct: assetClass === 'FOREX' ? 0.0004 : 0.0012,
  };
}

export function getOmniV10AssetSpec(symbol: string): OmniV10AssetSpec {
  return resolveOmniV10AssetSpec(symbol);
}

export function formatV10Price(price: number, decimals: number): string {
  if (!Number.isFinite(price)) return '—';
  return price.toFixed(Math.max(0, Math.min(6, decimals)));
}

export function formatUsd(value: number, showSign = false): string {
  if (!Number.isFinite(value)) return '$0.00';
  const abs = Math.abs(value).toFixed(2);
  if (value < 0) return `-$${abs}`;
  if (showSign && value > 0) return `+$${abs}`;
  return `$${abs}`;
}

/** Fase 1.6: nunca exibe PF artificial (ex.: 3.50) quando não houve perdas na amostra. */
export function formatProfitFactorLabel(
  profitFactor: number | null,
  sampleSize: number,
  grossWin = 0
): string {
  if (profitFactor === null) {
    if (sampleSize > 0 && grossWin > 0) return `sem perdas (n=${sampleSize})`;
    return '—';
  }
  return profitFactor.toFixed(2);
}

export function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

/** PRNG determinístico Mulberry32 para reprodutibilidade estatística. */
export function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Aproximação Lanczos de ln(Γ(z)) com precisão ~15 dígitos para z > 0 (Fase 1.1). */
export function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const zm1 = z - 1;
  let x = p[0];
  for (let i = 1; i < p.length; i += 1) {
    x += p[i] / (zm1 + i);
  }
  const t = zm1 + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm1 + 0.5) * Math.log(t) - t + Math.log(x);
}

/**
 * Fórmula exata de Anis-Lloyd (1976) para E[R/S]_n em ruído branco gaussiano:
 * E[R/S]_n = [Γ((n-1)/2) / (√π · Γ(n/2))] · Σ_{r=1..n-1} √((n-r)/r)
 */
const ANIS_LLOYD_CACHE = new Map<number, number>();
export function expectedAnisLloydRS(n: number): number {
  const cached = ANIS_LLOYD_CACHE.get(n);
  if (cached !== undefined) return cached;

  let sum = 0;
  for (let r = 1; r < n; r += 1) {
    sum += Math.sqrt((n - r) / r);
  }
  const logCoeff = logGamma((n - 1) / 2) - logGamma(n / 2) - 0.5 * Math.log(Math.PI);
  const value = Math.max(1e-8, Math.exp(logCoeff) * sum);
  ANIS_LLOYD_CACHE.set(n, value);
  return value;
}

/**
 * Banda de significância nula (95% bilateral, calibrada via Monte Carlo em ruído branco puro)
 * para o estimador de Hurst Anis-Lloyd em função do tamanho da janela N.
 * Qualquer H dentro de [lower, upper] é estatisticamente indistinguível de passeio aleatório.
 */
export function getHurstNoiseBand(sampleLength: number): { lower: number; upper: number } {
  const nEff = Math.max(40, sampleLength);
  const halfWidth = clamp(1.38 / Math.sqrt(nEff), 0.045, 0.14);
  return {
    lower: Number((0.5 - halfWidth).toFixed(3)),
    upper: Number((0.5 + halfWidth).toFixed(3)),
  };
}

/** Função de distribuição acumulada normal padrão Φ(z). */
function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const poly =
    t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const p = 1 - d * poly;
  return z >= 0 ? p : 1 - p;
}

/** Quantil aproximado Φ⁻¹(p) (Beasley-Springer-Moro) para α ajustado por Holm-Bonferroni. */
function normalInvCdf(p: number): number {
  const clamped = clamp(p, 1e-6, 1 - 1e-6);
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2,
    -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1,
    -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734,
    4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416,
  ];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

/**
 * Bootstrap Circular por Blocos (Fase 1.6):
 * Preserva dependência serial de curto prazo entre trades consecutivos ao calcular
 * o limite inferior (quantil `alpha`) da média de R líquido.
 */
export function computeCircularBlockBootstrapLowerCi(
  values: number[],
  blockSize = 5,
  resamples = 300,
  alpha = 0.05,
  seed = 1337
): number {
  const n = values.length;
  if (n === 0) return 0;
  if (n < 4) return Math.min(...values);

  const bLen = Math.max(1, Math.min(blockSize, Math.floor(n / 2)));
  const rng = createSeededRng(seed + n * 17);
  const means: number[] = [];

  for (let rep = 0; rep < resamples; rep += 1) {
    let sum = 0;
    let filled = 0;
    while (filled < n) {
      const start = Math.floor(rng() * n);
      for (let k = 0; k < bLen && filled < n; k += 1) {
        sum += values[(start + k) % n];
        filled += 1;
      }
    }
    means.push(sum / n);
  }

  means.sort((a, b) => a - b);
  const idx = clamp(Math.floor(means.length * alpha), 0, means.length - 1);
  return means[idx];
}

/**
 * Probabilidade de Sharpe Deflacionado (Bailey & López de Prado, aproximação padrão sob retornos R):
 * Penaliza explicitamente o viés de seleção por testar `numTrials` ativos/variantes.
 */
export function computeDeflatedSharpeProbability(
  returns: number[],
  numTrials = 1
): number {
  const n = returns.length;
  if (n < 10) return 0;
  const mean = returns.reduce((s, r) => s + r, 0) / n;
  const variance = returns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (n - 1);
  const std = Math.sqrt(variance);
  if (std <= 1e-8) return 0;

  const sr = mean / std; // Sharpe por trade
  let m3 = 0;
  let m4 = 0;
  for (const r of returns) {
    const z = (r - mean) / std;
    m3 += z * z * z;
    m4 += z * z * z * z;
  }
  const skew = m3 / n;
  const kurt = m4 / n;

  // Sharpe esperado máximo sob hipótese nula de M tentativas independentes (Euler-Mascheroni γ ≈ 0.5772)
  const trials = Math.max(1, numTrials);
  const sr0 =
    trials <= 1
      ? 0
      : (1 / Math.sqrt(n)) *
        ((1 - 0.57721566) * normalInvCdf(1 - 1 / trials) +
          0.57721566 * normalInvCdf(1 - 1 / (trials * Math.E)));

  const denomVar = Math.max(1e-6, 1 - skew * sr + ((kurt - 1) / 4) * sr * sr);
  const zStat = ((sr - sr0) * Math.sqrt(n - 1)) / Math.sqrt(denomVar);
  return clamp(normalCdf(zStat), 0, 1);
}

/**
 * 1. FILTRO DE KALMAN 1D (MODELO DE VELOCIDADE CONSTANTE)
 */
export interface KalmanPoint {
  price: number;
  velocity: number;
  innovationZ: number;
}

export function computeKalmanSeries(closes: number[], atrs: number[]): KalmanPoint[] {
  if (closes.length === 0) return [];
  let x = closes[0];
  let v = 0;
  let p00 = 1.0;
  let p01 = 0.0;
  let p11 = 0.25;

  const out: KalmanPoint[] = [];

  for (let i = 0; i < closes.length; i += 1) {
    const z = closes[i];
    const atr = Math.max(atrs[i] || Math.abs(z) * 0.0005, 1e-8);
    const rObs = atr * atr * 1.15;
    const qPos = atr * atr * 0.14;
    const qVel = atr * atr * 0.035;

    const decay = 0.92;
    const xPred = x + v;
    const vPred = v * decay;

    const pp00 = p00 + 2 * p01 + p11 + qPos;
    const pp01 = (p01 + p11) * decay;
    const pp11 = p11 * decay * decay + qVel;

    const innovation = z - xPred;
    const sVar = Math.max(pp00 + rObs, 1e-12);
    const k0 = pp00 / sVar;
    const k1 = pp01 / sVar;

    x = xPred + k0 * innovation;
    v = vPred + k1 * innovation;

    p00 = Math.max(1e-12, (1 - k0) * pp00);
    p01 = (1 - k0) * pp01;
    p11 = Math.max(1e-12, pp11 - k1 * pp01);

    const innovationZ = clamp(innovation / Math.sqrt(sVar), -6, 6);
    out.push({ price: x, velocity: v, innovationZ });
  }

  return out;
}

/**
 * 2. EXPOENTE DE HURST (R/S MULTI-ESCALA COM ANIS-LLOYD EXATO VIA LOG-GAMMA — FASE 1.1)
 * Em ruído branco puro a média converge para 0.50 ± 0.02.
 */
export function computeHurstExponent(closes: number[]): number {
  if (closes.length < 28) return 0.5;
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i += 1) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      returns.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  const nTotal = returns.length;
  if (nTotal < 24) return 0.5;

  const candidateScales = [8, 12, 16, 24, 32, 48, 64, 96, 128].filter(
    (s) => s <= Math.floor(nTotal / 2)
  );
  if (candidateScales.length < 2) return 0.5;

  const logX: number[] = [];
  const logY: number[] = [];
  const expectedLogY: number[] = [];

  for (const scale of candidateScales) {
    const blocks = Math.floor(nTotal / scale);
    let rsSum = 0;
    let validBlocks = 0;

    for (let b = 0; b < blocks; b += 1) {
      const start = b * scale;
      let mean = 0;
      for (let k = 0; k < scale; k += 1) mean += returns[start + k];
      mean /= scale;

      let cum = 0;
      let minCum = 0;
      let maxCum = 0;
      let sqDiff = 0;

      for (let k = 0; k < scale; k += 1) {
        const diff = returns[start + k] - mean;
        cum += diff;
        if (cum < minCum) minCum = cum;
        if (cum > maxCum) maxCum = cum;
        sqDiff += diff * diff;
      }

      // Desvio padrão amostral não-enviesado (n - 1) alinhado com Anis-Lloyd (1976)
      const std = Math.sqrt(sqDiff / Math.max(1, scale - 1));
      const range = maxCum - minCum;
      if (std > 1e-12 && range > 0) {
        rsSum += range / std;
        validBlocks += 1;
      }
    }

    if (validBlocks > 0) {
      logX.push(Math.log(scale));
      logY.push(Math.log(rsSum / validBlocks));
      expectedLogY.push(Math.log(expectedAnisLloydRS(scale)));
    }
  }

  if (logX.length < 2) return 0.5;

  const olsSlope = (xs: number[], ys: number[]): number => {
    const mX = xs.reduce((s, v) => s + v, 0) / xs.length;
    const mY = ys.reduce((s, v) => s + v, 0) / ys.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < xs.length; i += 1) {
      const dx = xs[i] - mX;
      num += dx * (ys[i] - mY);
      den += dx * dx;
    }
    return den <= 1e-12 ? 0.5 : num / den;
  };

  const rawSlope = olsSlope(logX, logY);
  const expectedSlope = olsSlope(logX, expectedLogY);
  return clamp(0.5 + (rawSlope - expectedSlope), 0.15, 0.85);
}

/**
 * 3. ENTROPIA NORMALIZADA DE RETORNOS (SHANNON + PERMUTAÇÃO BANDT-POMPE ORDEM 3)
 */
export function computeReturnEntropy(closes: number[], window = 64): number {
  const slice = closes.slice(-Math.max(20, window));
  if (slice.length < 16) return 0.5;

  const returns: number[] = [];
  for (let i = 1; i < slice.length; i += 1) {
    returns.push(slice[i] - slice[i - 1]);
  }

  const mean = returns.reduce((s, v) => s + v, 0) / returns.length;
  const variance =
    returns.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(1, returns.length);
  const std = Math.sqrt(variance);
  if (std <= 1e-12) return 0.2;

  const bins = [0, 0, 0, 0, 0];
  for (const r of returns) {
    const z = (r - mean) / std;
    if (z < -1.1) bins[0] += 1;
    else if (z < -0.35) bins[1] += 1;
    else if (z <= 0.35) bins[2] += 1;
    else if (z <= 1.1) bins[3] += 1;
    else bins[4] += 1;
  }

  let shannon = 0;
  for (const count of bins) {
    if (count > 0) {
      const p = count / returns.length;
      shannon -= p * Math.log2(p);
    }
  }
  const shannonNorm = clamp(shannon / Math.log2(5), 0, 1);

  const patternCounts = new Map<string, number>();
  const totalPatterns = Math.max(1, slice.length - 2);
  for (let i = 0; i < slice.length - 2; i += 1) {
    const triple = [
      { v: slice[i], idx: 0 },
      { v: slice[i + 1], idx: 1 },
      { v: slice[i + 2], idx: 2 },
    ].sort((a, b) => a.v - b.v || a.idx - b.idx);
    const key = `${triple[0].idx}${triple[1].idx}${triple[2].idx}`;
    patternCounts.set(key, (patternCounts.get(key) ?? 0) + 1);
  }

  let permEntropy = 0;
  for (const count of patternCounts.values()) {
    const p = count / totalPatterns;
    permEntropy -= p * Math.log2(p);
  }
  const permNorm = clamp(permEntropy / Math.log2(6), 0, 1);

  return clamp(shannonNorm * 0.45 + permNorm * 0.55, 0, 1);
}

/** 4. EFICIÊNCIA FRACTAL DE KAUFMAN (ER) */
export function computeKaufmanER(closes: number[], period = 14): number {
  if (closes.length <= period) return 0.5;
  const end = closes.length - 1;
  const change = Math.abs(closes[end] - closes[end - period]);
  let volatility = 0;
  for (let i = end - period + 1; i <= end; i += 1) {
    volatility += Math.abs(closes[i] - closes[i - 1]);
  }
  if (volatility <= 1e-12) return 0;
  return clamp(change / volatility, 0, 1);
}

/** 5. ENRIQUECIMENTO DE VELAS COM ATR, VWAP, KELTNER, KALMAN E KAUFMAN ER */
export function enrichOmniV10Candles(
  rawCandles: Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    tickVolume?: number;
  }>,
  atrPeriod = 14,
  emaPeriod = 20,
  keltnerMult = 1.8,
  timeframe?: OmniV10Timeframe
): OmniV10Candle[] {
  if (rawCandles.length === 0) return [];

  const trs: number[] = [];
  const atrs: number[] = [];
  const closes: number[] = [];
  const emaAlpha = 2 / (emaPeriod + 1);

  let ema = rawCandles[0].close;
  let cumPv = 0;
  let cumVol = 0;

  for (let i = 0; i < rawCandles.length; i += 1) {
    const c = rawCandles[i];
    closes.push(c.close);

    const prevClose = i > 0 ? rawCandles[i - 1].close : c.open;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    trs.push(tr);

    if (i === 0) {
      atrs.push(Math.max(tr, Math.abs(c.close) * 0.0004));
    } else if (i < atrPeriod) {
      const avg = trs.reduce((s, v) => s + v, 0) / trs.length;
      atrs.push(Math.max(avg, Math.abs(c.close) * 0.0002));
    } else {
      const nextAtr = (atrs[i - 1] * (atrPeriod - 1) + tr) / atrPeriod;
      atrs.push(Math.max(nextAtr, Math.abs(c.close) * 0.0001));
    }
  }

  const kalman = computeKalmanSeries(closes, atrs);
  const out: OmniV10Candle[] = [];

  for (let i = 0; i < rawCandles.length; i += 1) {
    const c = rawCandles[i];
    const vol = Math.max(1, c.tickVolume ?? Math.round(((c.high - c.low) / Math.max(atrs[i], 1e-8)) * 18 + 8));
    const typical = (c.high + c.low + c.close) / 3;

    if (i % 120 === 0) {
      cumPv = typical * vol;
      cumVol = vol;
    } else {
      cumPv += typical * vol;
      cumVol += vol;
    }
    const vwap = cumVol > 0 ? cumPv / cumVol : c.close;

    ema = i === 0 ? c.close : emaAlpha * c.close + (1 - emaAlpha) * ema;
    const atr = atrs[i];
    const erWindow = closes.slice(Math.max(0, i - 14), i + 1);
    const kaufmanEr = erWindow.length >= 15 ? computeKaufmanER(erWindow, 14) : 0.5;

    out.push({
      timestamp: c.timestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tickVolume: vol,
      vwap,
      keltnerMid: ema,
      keltnerUpper: ema + atr * keltnerMult,
      keltnerLower: ema - atr * keltnerMult,
      atr,
      kalmanPrice: kalman[i].price,
      kalmanVelocity: kalman[i].velocity,
      kalmanInnovationZ: kalman[i].innovationZ,
      kaufmanEr,
      ...(timeframe ? { timeframe } : {}),
    });
  }

  return out;
}

/** 6. SELEÇÃO AUTOMÁTICA E SEGURA DE MULTIPLICADOR DERIV BASEADA NA DISTÂNCIA DO STOP ATR */
export function selectOptimalMultiplier(
  spec: OmniV10AssetSpec,
  entryPrice: number,
  stopDistancePts: number,
  overrideMultiplier: number
): number {
  if (overrideMultiplier > 0 && spec.supportedMultipliers.includes(overrideMultiplier)) {
    return overrideMultiplier;
  }
  if (entryPrice <= 0 || stopDistancePts <= 0) {
    return spec.defaultMultiplier;
  }
  const stopPct = stopDistancePts / entryPrice;
  const maxSafeMultiplier = 0.52 / Math.max(stopPct, 1e-6);

  const sorted = [...spec.supportedMultipliers].sort((a, b) => a - b);
  let chosen = sorted[0];
  for (const m of sorted) {
    if (m <= maxSafeMultiplier) {
      chosen = m;
    }
  }
  return chosen;
}

/**
 * Fase B: Seleciona o maior multiplicador suportado que mantém o stop coerente (desvio de clamp <= 5%
 * e perda planejada <= 95% do stake). Retorna `null` se nenhum multiplicador suportado servir.
 */
export function findCoherentMultiplier(params: {
  spec: OmniV10AssetSpec;
  entryPrice: number;
  stopDistancePts: number;
  takeProfitDistancePts: number;
  stakeUsd: number;
  overrideMultiplier: number;
  minBrokerStopLossUsd?: number;
}): { multiplier: number | null; reason: string | null } {
  const {
    spec,
    entryPrice,
    stopDistancePts,
    takeProfitDistancePts,
    stakeUsd,
    overrideMultiplier,
    minBrokerStopLossUsd = 0.1,
  } = params;
  if (entryPrice <= 0 || stopDistancePts <= 0 || stakeUsd <= 0) {
    return { multiplier: null, reason: 'Parâmetros inválidos para seleção de multiplicador.' };
  }

  const candidates =
    overrideMultiplier > 0 && spec.supportedMultipliers.includes(overrideMultiplier)
      ? [overrideMultiplier]
      : [...spec.supportedMultipliers].sort((a, b) => a - b);

  // Primeiro tenta o alvo ideal (<= 52% do stake); depois qualquer multiplicador coerente (<= 95% do stake, clamp <= 5%)
  const preferred = selectOptimalMultiplier(spec, entryPrice, stopDistancePts, overrideMultiplier);
  const ordered = [preferred, ...candidates.filter((m) => m !== preferred)];

  for (const mult of ordered) {
    const estComm = Number((stakeUsd * mult * (spec.estimatedCommissionBps / 10000)).toFixed(3));
    const check = computeCoherentMultiplierLimits({
      stakeUsd,
      multiplier: mult,
      entryPrice,
      stopDistancePts,
      takeProfitDistancePts,
      commissionUsd: estComm,
      minStopLossUsd: minBrokerStopLossUsd,
    });
    if (check.accepted) {
      return { multiplier: mult, reason: null };
    }
  }

  return {
    multiplier: null,
    reason: `Nenhum multiplicador suportado em ${spec.symbol} ([${candidates.join(', ')}]) mantém risco coerente para stop de ${((stopDistancePts / entryPrice) * 100).toFixed(2)}% com stake $${stakeUsd.toFixed(2)} — não operar.`,
  };
}

/**
 * Fase B + C: Calcula a matriz de custo/stop para todos os 5 timeframes (M1, M5, M15, H1, H4)
 * sem trocar automaticamente de timeframe (informativo e transparente para decisão humana).
 */
export function computeTimeframeCostMatrix(params: {
  candlesByTimeframe: Partial<Record<OmniV10Timeframe, Array<{ timestamp: number; open: number; high: number; low: number; close: number }>>>;
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  realCostStore?: RealCostStore;
}): TimeframeCostRow[] {
  const { candlesByTimeframe, spec, config, realCostStore } = params;
  const resolved = realCostStore
    ? resolveEffectiveAssetSpecWithRealCosts(spec, realCostStore)
    : {
        specWithRealCosts: spec,
        costProfile: {
          spreadSource: 'ESTIMATED' as const,
          effectiveSpreadBps: spec.estimatedSpreadBps,
        },
      };
  const effSpec = resolved.specWithRealCosts;
  const commPct = effSpec.estimatedCommissionBps / 10000;
  const spreadPct = effSpec.estimatedSpreadBps / 10000;
  const roundTripSlipPct = (2 * Math.max(0, config.paperSlippageBps)) / 10000;
  const refStake = config.stakeMode === 'FIXED_STAKE' ? Math.max(1, config.fixedStakeUsd) : DERIV_MIN_MULTIPLIER_STAKE_USD;

  return OMNI_V10_TIMEFRAMES.map((tf) => {
    const raw = candlesByTimeframe[tf] ?? [];
    const granularitySec = OMNI_V10_TIMEFRAME_SECONDS[tf];
    if (raw.length < 15) {
      return {
        timeframe: tf,
        granularitySec,
        candlesCount: raw.length,
        atrPct: 0,
        stopPct: 0,
        costToStopRatio: 0,
        exceedsCostLimit: false,
        recommendedMultiplier: null,
        multiplierCoherent: false,
        spreadSource: resolved.costProfile.spreadSource,
        effectiveSpreadBps: resolved.costProfile.effectiveSpreadBps,
      };
    }

    const enriched = enrichOmniV10Candles(raw, 14, 20, 1.8, tf);
    const last = enriched[enriched.length - 1];
    const refPrice = Math.max(last.close, 1e-8);
    const atrPct = last.atr / refPrice;
    const stopPts = last.atr * config.atrStopMult;
    const tpPts = Math.max(stopPts * 1.35, last.atr * config.atrTakeProfitMult);
    const stopPct = stopPts / refPrice;
    const costToStopRatio = Number(((commPct + spreadPct + roundTripSlipPct) / Math.max(stopPct, 1e-8)).toFixed(4));
    const coherentMult = findCoherentMultiplier({
      spec: effSpec,
      entryPrice: refPrice,
      stopDistancePts: stopPts,
      takeProfitDistancePts: tpPts,
      stakeUsd: refStake,
      overrideMultiplier: config.multiplierOverride,
    });

    return {
      timeframe: tf,
      granularitySec,
      candlesCount: enriched.length,
      atrPct: Number(atrPct.toFixed(6)),
      stopPct: Number(stopPct.toFixed(6)),
      costToStopRatio,
      exceedsCostLimit: costToStopRatio > MAX_ALLOWED_COST_TO_STOP_RATIO,
      recommendedMultiplier: coherentMult.multiplier,
      multiplierCoherent: coherentMult.multiplier !== null,
      spreadSource: resolved.costProfile.spreadSource,
      effectiveSpreadBps: resolved.costProfile.effectiveSpreadBps,
    };
  });
}

/** 7. CÁLCULO EXATO DE P&L, R LÍQUIDO, STOP COERENTE (0.5) E BREAK-EVEN/TRAILING USD (0.4) */
export function computeMultiplierPnlUsd(params: {
  side: OmniV10Side;
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  currentPrice: number;
  commissionUsd: number;
}): { pnlUsd: number; stoppedOut: boolean } {
  const { side, stakeUsd, multiplier, entryPrice, currentPrice, commissionUsd } = params;
  if (entryPrice <= 0 || stakeUsd <= 0) {
    return { pnlUsd: 0, stoppedOut: false };
  }
  const dir = side === 'MULTUP' ? 1 : -1;
  const returnPct = ((currentPrice - entryPrice) / entryPrice) * dir;
  const rawPnl = stakeUsd * multiplier * returnPct - commissionUsd;
  if (rawPnl <= -stakeUsd) {
    return { pnlUsd: -stakeUsd, stoppedOut: true };
  }
  return { pnlUsd: Number(rawPnl.toFixed(2)), stoppedOut: false };
}

/** Fase 1.2: R líquido = pnlUsd / perda_planejada_usd (incluindo comissão). */
export function computeNetRMultiple(params: {
  pnlUsd: number;
  plannedRiskUsd: number;
}): number {
  const { pnlUsd, plannedRiskUsd } = params;
  const denom = Math.max(plannedRiskUsd, 0.01);
  return Number((pnlUsd / denom).toFixed(3));
}

/** Fase 1.4: calcula o risco real em USD no modo Stake Fixo (inclui comissão). */
export function computeFixedStakeRiskUsd(params: {
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  stopDistancePts: number;
  commissionUsd: number;
}): number {
  const { stakeUsd, multiplier, entryPrice, stopDistancePts, commissionUsd } = params;
  if (entryPrice <= 0 || stakeUsd <= 0) return 0;
  const slPct = stopDistancePts / entryPrice;
  const rawRisk = stakeUsd * multiplier * slPct + commissionUsd;
  return Number(Math.min(stakeUsd, Math.max(0, rawRisk)).toFixed(2));
}

/**
 * Fase 0.5: Calcula limites de Stop Loss / Take Profit em USD INCLUINDO comissão,
 * e RECUSA a ordem se o clamp da corretora alterar o risco planejado em mais de 5%.
 */
export function computeCoherentMultiplierLimits(params: {
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  stopDistancePts: number;
  takeProfitDistancePts: number;
  commissionUsd: number;
  minStopLossUsd?: number;
  maxStopLossPctOfStake?: number;
  maxAllowedDriftPct?: number;
}): {
  accepted: boolean;
  plannedRiskUsd: number;
  stopLossUsd: number;
  takeProfitUsd: number;
  clampDriftPct: number;
  rejectReason: string | null;
} {
  const {
    stakeUsd,
    multiplier,
    entryPrice,
    stopDistancePts,
    takeProfitDistancePts,
    commissionUsd,
    minStopLossUsd = 0.25,
    maxStopLossPctOfStake = 0.95,
    maxAllowedDriftPct = MAX_ALLOWED_STOP_CLAMP_DRIFT,
  } = params;

  const slPct = stopDistancePts / Math.max(entryPrice, 1e-8);
  const tpPct = takeProfitDistancePts / Math.max(entryPrice, 1e-8);
  const plannedRiskUsd = stakeUsd * multiplier * slPct + Math.max(0, commissionUsd);
  const maxBrokerSl = stakeUsd * maxStopLossPctOfStake;
  const clampedSl = clamp(plannedRiskUsd, minStopLossUsd, Math.max(minStopLossUsd, maxBrokerSl));
  const clampDriftPct =
    plannedRiskUsd > 1e-8 ? Math.abs(clampedSl - plannedRiskUsd) / plannedRiskUsd : 1;

  const plannedTpNet = Math.max(0.1, stakeUsd * multiplier * tpPct - Math.max(0, commissionUsd));
  const accepted = clampDriftPct <= maxAllowedDriftPct && plannedRiskUsd <= stakeUsd;

  let rejectReason: string | null = null;
  if (!accepted) {
    if (plannedRiskUsd < minStopLossUsd) {
      rejectReason = `Stop planejado ($${plannedRiskUsd.toFixed(2)}) ficaria abaixo do mínimo da corretora ($${minStopLossUsd.toFixed(2)}; desvio ${(clampDriftPct * 100).toFixed(1)}% > 5%).`;
    } else {
      rejectReason = `Stop planejado ($${plannedRiskUsd.toFixed(2)}) excede limite seguro do stake ($${maxBrokerSl.toFixed(2)}; desvio ${(clampDriftPct * 100).toFixed(1)}% > 5%).`;
    }
  }

  return {
    accepted,
    plannedRiskUsd: Number(plannedRiskUsd.toFixed(2)),
    stopLossUsd: Number(clampedSl.toFixed(2)),
    takeProfitUsd: Number(plannedTpNet.toFixed(2)),
    clampDriftPct: Number(clampDriftPct.toFixed(4)),
    rejectReason,
  };
}

export function computeMultiplierOrderUsdLimits(params: {
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  stopDistancePts: number;
  takeProfitDistancePts: number;
  commissionUsd?: number;
  minStopLossUsd?: number;
}): { stopLossUsd: number; takeProfitUsd: number; plannedRiskUsd: number } {
  const res = computeCoherentMultiplierLimits({
    ...params,
    commissionUsd: params.commissionUsd ?? 0,
  });
  return {
    stopLossUsd: res.stopLossUsd,
    takeProfitUsd: res.takeProfitUsd,
    plannedRiskUsd: res.plannedRiskUsd,
  };
}

/**
 * Fase 0.4: Converte um nível de preço de Stop Loss (Break-Even ou Trailing) para o valor real em USD.
 * Na API Deriv Multipliers, `limit_order.stop_loss` aceita apenas perda máxima positiva (não aceita travar lucro).
 * Portanto, quando o nível calculado já está no lucro (Break-Even / Trailing favorável), retorna
 * `canUpdateBrokerStop: false, mode: 'LOCAL_TRAILING_SELL'` para manter o trailing local com `sell` confirmado.
 */
export function computeBrokerStopLossUsdFromPrice(params: {
  side: OmniV10Side;
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  stopLossPrice: number;
  commissionUsd: number;
  minStopLossUsd?: number;
}): {
  canUpdateBrokerStop: boolean;
  stopLossUsd: number | null;
  mode: 'BROKER_LIMIT' | 'LOCAL_TRAILING_SELL';
  reason: string;
} {
  const {
    side,
    stakeUsd,
    multiplier,
    entryPrice,
    stopLossPrice,
    commissionUsd,
    minStopLossUsd = 0.1,
  } = params;

  const dir = side === 'MULTUP' ? 1 : -1;
  // Distância adversa positiva significa stop ainda na região de perda; <= 0 significa stop no lucro (BE/Trailing)
  const adversePts = (entryPrice - stopLossPrice) * dir;
  if (adversePts <= 0) {
    return {
      canUpdateBrokerStop: false,
      stopLossUsd: null,
      mode: 'LOCAL_TRAILING_SELL',
      reason:
        'Stop já está na zona de lucro (Break-Even/Trailing): Deriv limit_order.stop_loss não trava lucro — monitorado localmente via sell confirmado.',
    };
  }

  const adversePct = adversePts / Math.max(entryPrice, 1e-8);
  const lossUsd = stakeUsd * multiplier * adversePct + Math.max(0, commissionUsd);
  const maxSl = stakeUsd * 0.95;

  if (lossUsd < minStopLossUsd || lossUsd > maxSl) {
    return {
      canUpdateBrokerStop: false,
      stopLossUsd: null,
      mode: 'LOCAL_TRAILING_SELL',
      reason: `Stop em USD ($${lossUsd.toFixed(2)}) fora da faixa aceita pela corretora [$${minStopLossUsd.toFixed(2)}, $${maxSl.toFixed(2)}] — mantido via sell local confirmado.`,
    };
  }

  return {
    canUpdateBrokerStop: true,
    stopLossUsd: Number(lossUsd.toFixed(2)),
    mode: 'BROKER_LIMIT',
    reason: `limit_order.stop_loss sincronizado na Deriv em $${lossUsd.toFixed(2)}.`,
  };
}

/**
 * 8. TELEMETRIA QUANTITATIVA COMPLETA (HURST ANIS-LLOYD + BANDA NULA + ENTROPIA + KALMAN + ER)
 */
export function computeOmniV10Telemetry(
  candles: OmniV10Candle[],
  recentTicks: OmniV10Tick[],
  spec: OmniV10AssetSpec,
  config: OmniV10RiskConfig,
  precomputed?: { hurstExponent?: number; returnEntropy?: number; hurstSampleLength?: number }
): OmniV10QuantTelemetry {
  // Fase B: Garante que nenhum indicador misture velas de timeframes diferentes
  const taggedTimeframes = new Set<OmniV10Timeframe>();
  for (const c of candles) {
    if (c.timeframe) taggedTimeframes.add(c.timeframe);
  }
  const timeframeMixed = taggedTimeframes.size > 1;
  const uniformCheck =
    !timeframeMixed && taggedTimeframes.size === 1
      ? assertUniformTimeframeCandles(candles, Array.from(taggedTimeframes)[0])
      : { valid: !timeframeMixed, reason: timeframeMixed ? 'Velas de timeframes misturados detectadas — indicadores bloqueados.' : null };

  if (candles.length < 18 || !uniformCheck.valid) {
    const lastPrice = candles[candles.length - 1]?.close ?? spec.fallbackBasePrice;
    const band = getHurstNoiseBand(candles.length);
    return {
      regime: 'RANDOM_WALK_NOISE',
      regimeLabel: !uniformCheck.valid ? 'Erro de Timeframe (Bloqueado)' : 'Aguardando Histórico',
      regimeConfidence: 0,
      hurstExponent: 0.5,
      hurstSampleLength: candles.length,
      hurstNoiseLower: band.lower,
      hurstNoiseUpper: band.upper,
      hurstSignificant: false,
      returnEntropy: 0.5,
      kaufmanEr: 0.5,
      kalmanPrice: lastPrice,
      kalmanVelocity: 0,
      kalmanSlopeNormalized: 0,
      kalmanInnovationZ: 0,
      atr: lastPrice * 0.001,
      atrPct: 0.001,
      atrZScore: 0,
      priceZScore: 0,
      spreadBps: spec.estimatedSpreadBps,
      bidAskEstimated: true,
      spreadToAtrRatio: 0.1,
      spreadBlocked: false,
      tickImbalance: 0,
      aggressionDelta: 0,
      vwap: lastPrice,
      keltnerUpper: lastPrice,
      keltnerLower: lastPrice,
      breakoutHigh: lastPrice,
      breakoutLow: lastPrice,
      recommendedStrategy: 'WAIT',
      vetoReason: !uniformCheck.valid
        ? uniformCheck.reason ?? 'Velas de timeframes misturados detectadas — indicadores bloqueados.'
        : 'Aguardando velas mínimas para calibração estatística',
    };
  }

  const closes = candles.map((c) => c.close);
  const latest = candles[candles.length - 1];
  const hurstSlice = closes.slice(-256);
  const hurstSampleLength = precomputed?.hurstSampleLength ?? hurstSlice.length;
  const hurstExponent =
    typeof precomputed?.hurstExponent === 'number'
      ? precomputed.hurstExponent
      : computeHurstExponent(hurstSlice);
  const hurstBand = getHurstNoiseBand(hurstSampleLength);
  const hurstSignificant =
    hurstExponent > hurstBand.upper || hurstExponent < hurstBand.lower;

  const returnEntropy =
    typeof precomputed?.returnEntropy === 'number'
      ? precomputed.returnEntropy
      : computeReturnEntropy(closes, 64);
  const kaufmanEr = latest.kaufmanEr;

  const atrWindow = candles.slice(-30).map((c) => c.atr);
  const atrMean = atrWindow.reduce((s, v) => s + v, 0) / atrWindow.length;
  const atrStd = Math.sqrt(
    atrWindow.reduce((s, v) => s + (v - atrMean) * (v - atrMean), 0) / atrWindow.length
  );
  const atrZScore = atrStd > 1e-10 ? clamp((latest.atr - atrMean) / atrStd, -5, 6) : 0;

  const zWin = closes.slice(-20);
  const zMean = zWin.reduce((s, v) => s + v, 0) / zWin.length;
  const zStd = Math.sqrt(
    zWin.reduce((s, v) => s + (v - zMean) * (v - zMean), 0) / zWin.length
  );
  const priceZScore = zStd > 1e-10 ? clamp((latest.close - zMean) / zStd, -5, 5) : 0;

  const lastBarShockAtr = Math.abs(latest.close - latest.open) / Math.max(latest.atr, 1e-8);
  const kalmanSlopeNormalized = clamp(
    latest.kalmanVelocity / Math.max(latest.atr, 1e-8),
    -4,
    4
  );

  const lookback = candles.slice(-9, -1);
  const breakoutHigh = Math.max(...lookback.map((c) => c.high));
  const breakoutLow = Math.min(...lookback.map((c) => c.low));

  // Direção dos ticks recentes (Fase 1.7: direção dos ticks, não fluxo de livro de ofertas)
  const tickSlice = recentTicks.slice(-24);
  let upTicks = 0;
  let downTicks = 0;
  for (const t of tickSlice) {
    if (t.aggressor === 'BUY') upTicks += 1;
    else if (t.aggressor === 'SELL') downTicks += 1;
  }
  const totalDirTicks = upTicks + downTicks;
  const tickImbalance = totalDirTicks > 0 ? (upTicks - downTicks) / totalDirTicks : 0;
  const aggressionDelta = upTicks - downTicks;

  const latestTick = tickSlice[tickSlice.length - 1];
  const spreadBps = latestTick ? latestTick.spreadBps : spec.estimatedSpreadBps;
  const bidAskEstimated = !latestTick || latestTick.bidAskSource !== 'DERIV_QUOTE';
  const atrPct = latest.atr / Math.max(latest.close, 1e-8);
  const spreadPrice = latest.close * (spreadBps / 10000);
  const spreadToAtrRatio = spreadPrice / Math.max(latest.atr, 1e-8);
  const spreadBlocked = spreadToAtrRatio > config.maxSpreadToAtrRatio;

  let regime: OmniV10Regime = 'RANDOM_WALK_NOISE';
  let regimeLabel = 'Transição / Monitorando';
  let recommendedStrategy: OmniV10StrategyTag | 'WAIT' = 'WAIT';
  let vetoReason: string | null = null;
  let regimeConfidence = 0.45;

  if (Math.abs(atrZScore) > 3.5 || Math.abs(priceZScore) > 3.15 || lastBarShockAtr > 3.2) {
    regime = 'EXHAUSTION_SPIKE';
    regimeLabel = 'Exaustão / Spike';
    recommendedStrategy = 'WAIT';
    vetoReason = `Spike extremo detectado (ATR-Z ${atrZScore.toFixed(2)}, P-Z ${priceZScore.toFixed(2)})`;
    regimeConfidence = 0.9;
  } else if (returnEntropy >= config.entropyMaxThreshold) {
    regime = 'ENTROPY_BLOCK';
    regimeLabel = 'Bloqueio por Entropia';
    recommendedStrategy = 'WAIT';
    vetoReason = `Entropia ${(returnEntropy * 100).toFixed(1)}% >= teto ${(config.entropyMaxThreshold * 100).toFixed(1)}% (ruído elevado)`;
    regimeConfidence = 0.85;
  } else if (
    kaufmanEr >= config.erTrendThreshold &&
    ((hurstSignificant && hurstExponent > hurstBand.upper) ||
      (kaufmanEr >= 0.56 && Math.abs(kalmanSlopeNormalized) >= 0.14))
  ) {
    regime = 'TREND_PERSISTENT';
    regimeLabel = 'Tendência Persistente';
    recommendedStrategy = 'TREND_KALMAN_BREAKOUT';
    regimeConfidence = clamp(
      0.55 + (kaufmanEr - config.erTrendThreshold) * 1.1 + Math.max(0, hurstExponent - 0.5) * 0.85,
      0.54,
      0.98
    );
  } else if (
    kaufmanEr <= config.erRangeThreshold &&
    ((hurstSignificant && hurstExponent < hurstBand.lower) ||
      (kaufmanEr <= config.erRangeThreshold * 0.85 && Math.abs(kalmanSlopeNormalized) <= 0.08))
  ) {
    regime = 'MEAN_REVERSION';
    regimeLabel = 'Reversão à Média (OU)';
    recommendedStrategy = 'MEAN_REV_KELTNER_OU';
    regimeConfidence = clamp(
      0.54 + (config.erRangeThreshold - kaufmanEr) * 1.1 + Math.max(0, 0.5 - hurstExponent) * 0.85,
      0.52,
      0.96
    );
  } else {
    regime = 'RANDOM_WALK_NOISE';
    regimeLabel = 'Sem Vantagem Clara (Não Operar)';
    recommendedStrategy = 'WAIT';
    vetoReason = `Dentro da banda de ruído (ER=${kaufmanEr.toFixed(2)}, H=${hurstExponent.toFixed(2)} [${hurstBand.lower.toFixed(2)}–${hurstBand.upper.toFixed(2)}], Kalman=${kalmanSlopeNormalized.toFixed(2)})`;
    regimeConfidence = 0.4;
  }

  if (spreadBlocked && !vetoReason) {
    vetoReason = `Spread/ATR ${(spreadToAtrRatio * 100).toFixed(1)}% acima do teto ${(config.maxSpreadToAtrRatio * 100).toFixed(0)}%`;
  }

  return {
    regime,
    regimeLabel,
    regimeConfidence,
    hurstExponent,
    hurstSampleLength,
    hurstNoiseLower: hurstBand.lower,
    hurstNoiseUpper: hurstBand.upper,
    hurstSignificant,
    returnEntropy,
    kaufmanEr,
    kalmanPrice: latest.kalmanPrice,
    kalmanVelocity: latest.kalmanVelocity,
    kalmanSlopeNormalized,
    kalmanInnovationZ: latest.kalmanInnovationZ,
    atr: latest.atr,
    atrPct,
    atrZScore,
    priceZScore,
    spreadBps,
    bidAskEstimated,
    spreadToAtrRatio,
    spreadBlocked,
    tickImbalance,
    aggressionDelta,
    vwap: latest.vwap,
    keltnerUpper: latest.keltnerUpper,
    keltnerLower: latest.keltnerLower,
    breakoutHigh,
    breakoutLow,
    recommendedStrategy,
    vetoReason,
  };
}

/**
 * 9. KELLY BAYESIANO FRACIONÁRIO (FASE 1.4):
 * - Ignora 100% de trades que não sejam DERIV_WS (Fase 0.1).
 * - Vitória é estritamente `pnlUsd > 0` (Fase 1.2).
 * - Usa o LIMITE INFERIOR da expectância líquida (não a média).
 * - Converte fração de risco `f` em stake via `perda_frac = mult * (stopPct + commPct)`.
 * - Se `f <= 0` ou `stake < $1.00`, retorna `shouldSkip = true` (NÃO OPERAR — sem piso artificial!).
 */
export function computeKellyStakeFromRiskFraction(params: {
  riskFraction: number;
  bankrollUsd: number;
  multiplier: number;
  stopPct: number;
  commissionPct: number;
  minStakeUsd?: number;
  maxStakeFractionOfBankroll?: number;
}): {
  stakeUsd: number;
  lossFractionOfStake: number;
  shouldSkip: boolean;
  skipReason: string | null;
} {
  const {
    riskFraction,
    bankrollUsd,
    multiplier,
    stopPct,
    commissionPct,
    minStakeUsd = 1.0,
    maxStakeFractionOfBankroll = 0.25,
  } = params;

  if (!Number.isFinite(riskFraction) || riskFraction <= 0) {
    return {
      stakeUsd: 0,
      lossFractionOfStake: 0,
      shouldSkip: true,
      skipReason: 'Kelly <= 0 (limite inferior da expectância líquida não é positivo — não operar).',
    };
  }

  const lossFractionOfStake = Math.min(1.0, Math.max(1e-6, multiplier * (stopPct + commissionPct)));
  const rawStake = (riskFraction * bankrollUsd) / lossFractionOfStake;
  const cappedStake = Math.min(rawStake, bankrollUsd * maxStakeFractionOfBankroll);

  if (cappedStake < minStakeUsd) {
    return {
      stakeUsd: 0,
      lossFractionOfStake,
      shouldSkip: true,
      skipReason: `Stake Kelly calculado ($${cappedStake.toFixed(2)}) abaixo do mínimo Deriv ($${minStakeUsd.toFixed(2)}) — não operar.`,
    };
  }

  return {
    stakeUsd: Number(cappedStake.toFixed(2)),
    lossFractionOfStake,
    shouldSkip: false,
    skipReason: null,
  };
}

export interface TrioSizingResolution {
  sizingMode: OmniV10SizingMode;
  isCollectionMode: boolean;
  trioSampleCount: number;
  collectionMinTrades: number;
  stakeUsd: number;
  shouldSkip: boolean;
  skipReason: string | null;
}

/**
 * Fase A: Resolve dimensionamento por trio (versão, ativo, estratégia).
 * - Em Paper/Demo com `BAYESIAN_KELLY` e `trioSampleCount < collectionMinTrades` (padrão 30),
 *   ativa modo COLETA usando o stake mínimo aceito pela Deriv ($1.00), sem bloqueio por Kelly.
 * - NUNCA ativa COLETA em `DERIV_API_REAL` (nem quando `executionMode` é omitido).
 * - Após atingir `collectionMinTrades`, o Kelly assume; se f* <= 0 ou stake < $1.00, para de operar esse trio.
 */
export function resolveTrioSizingMode(params: {
  executionMode?: OmniV10ExecutionMode;
  stakeMode: OmniV10StakeMode;
  trioSampleCount?: number;
  collectionMinTrades?: number;
  kellyQuarterFraction: number;
  bankrollUsd: number;
  fixedStakeUsd: number;
  multiplier: number;
  stopPct: number;
  commissionPct: number;
  minDerivStakeUsd?: number;
}): TrioSizingResolution {
  const minStake = Number(
    Math.max(DERIV_MIN_MULTIPLIER_STAKE_USD, params.minDerivStakeUsd ?? DERIV_MIN_MULTIPLIER_STAKE_USD).toFixed(2)
  );
  const minTrades = Math.max(
    1,
    Math.round(
      typeof params.collectionMinTrades === 'number' && Number.isFinite(params.collectionMinTrades)
        ? params.collectionMinTrades
        : DEFAULT_COLLECTION_MIN_TRADES
    )
  );
  const sampleCount =
    typeof params.trioSampleCount === 'number' && Number.isFinite(params.trioSampleCount)
      ? Math.max(0, Math.floor(params.trioSampleCount))
      : 0;

  if (params.stakeMode === 'FIXED_STAKE') {
    return {
      sizingMode: 'FIXED_STAKE',
      isCollectionMode: false,
      trioSampleCount: sampleCount,
      collectionMinTrades: minTrades,
      stakeUsd: Number(Math.max(minStake, params.fixedStakeUsd).toFixed(2)),
      shouldSkip: false,
      skipReason: null,
    };
  }

  // Modo COLETA é estritamente restrito a Paper e Demo quando a amostra do trio ainda é menor que collectionMinTrades
  const isPaperOrDemo =
    params.executionMode === 'DERIV_LIVE_PAPER' || params.executionMode === 'DERIV_API_DEMO';
  const hasExplicitSample = typeof params.trioSampleCount === 'number' && Number.isFinite(params.trioSampleCount);

  if (isPaperOrDemo && hasExplicitSample && sampleCount < minTrades) {
    return {
      sizingMode: 'COLETA',
      isCollectionMode: true,
      trioSampleCount: sampleCount,
      collectionMinTrades: minTrades,
      stakeUsd: minStake,
      shouldSkip: false,
      skipReason: null,
    };
  }

  // Conta Real ou amostra >= collectionMinTrades: Kelly assume estritamente
  const kellySizing = computeKellyStakeFromRiskFraction({
    riskFraction: params.kellyQuarterFraction,
    bankrollUsd: params.bankrollUsd,
    multiplier: params.multiplier,
    stopPct: params.stopPct,
    commissionPct: params.commissionPct,
  });

  if (kellySizing.shouldSkip) {
    const reason =
      params.executionMode === 'DERIV_API_REAL' || params.executionMode === 'DERIV_API_REAL_PILOT'
        ? `${kellySizing.skipReason ?? 'Kelly <= 0 — não operar'} (modo coleta indisponível em Conta Real).`
        : hasExplicitSample && sampleCount >= minTrades
        ? `Kelly assumiu após ${sampleCount}/${minTrades} trades no trio e retornou stake zero — parar de operar esse trio (${kellySizing.skipReason ?? 'f* <= 0'}).`
        : kellySizing.skipReason ?? 'Kelly <= 0 — não operar';
    return {
      sizingMode: 'KELLY',
      isCollectionMode: false,
      trioSampleCount: sampleCount,
      collectionMinTrades: minTrades,
      stakeUsd: 0,
      shouldSkip: true,
      skipReason: reason,
    };
  }

  return {
    sizingMode: 'KELLY',
    isCollectionMode: false,
    trioSampleCount: sampleCount,
    collectionMinTrades: minTrades,
    stakeUsd: kellySizing.stakeUsd,
    shouldSkip: false,
    skipReason: null,
  };
}

export function computeBayesianKellySnapshot(
  closedTrades: OmniV10ClosedTrade[],
  bankrollUsd: number,
  config: OmniV10RiskConfig,
  sizingContext?: {
    multiplier?: number;
    stopPct?: number;
    commissionPct?: number;
    /** Série R líquido isolada do trio (versão, ativo, estratégia), ex.: persistida em demoBuckets. */
    netRSeriesOverride?: number[];
  }
): BayesianKellySnapshot {
  const priorAlpha = 6;
  const priorBeta = 6;

  let wins = 0;
  let losses = 0;
  let sumWinR = 0;
  let sumLossR = 0;
  const netRSeries: number[] = [];

  if (sizingContext?.netRSeriesOverride) {
    for (const r of sizingContext.netRSeriesOverride) {
      if (!Number.isFinite(r)) continue;
      if (r > 0) {
        wins += 1;
        sumWinR += r;
        netRSeries.push(r);
      } else if (r < 0) {
        losses += 1;
        sumLossR += Math.abs(r);
        netRSeries.push(r);
      }
    }
  } else {
    // Fase 0.1: somente dados reais DERIV_WS
    const realTrades = closedTrades.filter((t) => t.dataSource === 'DERIV_WS');
    for (const t of realTrades) {
      // Fase 1.2: vitória é estritamente pnlUsd > 0
      if (t.pnlUsd > 0) {
        wins += 1;
        sumWinR += Math.max(0, t.rMultiple);
        netRSeries.push(t.rMultiple);
      } else if (t.pnlUsd < 0) {
        losses += 1;
        sumLossR += Math.abs(t.rMultiple);
        netRSeries.push(t.rMultiple);
      }
    }
  }

  const sampleSize = wins + losses;
  const posteriorWinRate = (priorAlpha + wins) / (priorAlpha + priorBeta + sampleSize);
  const avgWinR = wins > 0 ? sumWinR / wins : 1.0;
  const avgLossR = losses > 0 ? sumLossR / losses : 1.0;

  // Expectância pontual líquida
  const expectancyR =
    sampleSize > 0
      ? netRSeries.reduce((s, r) => s + r, 0) / sampleSize
      : posteriorWinRate * avgWinR - (1 - posteriorWinRate) * avgLossR;

  // Limite inferior conservador (90% unilateral) da expectância líquida
  let lowerCiExpectancyR = 0;
  if (sampleSize >= 12) {
    const blockSize = Math.max(2, Math.round(Math.pow(sampleSize, 1 / 3)));
    lowerCiExpectancyR = computeCircularBlockBootstrapLowerCi(netRSeries, blockSize, 200, 0.1, 777);
  } else if (sampleSize >= 4) {
    const std = Math.sqrt(
      netRSeries.reduce((s, r) => s + (r - expectancyR) * (r - expectancyR), 0) / (sampleSize - 1)
    );
    lowerCiExpectancyR = expectancyR - 1.645 * (std / Math.sqrt(sampleSize));
  } else {
    // Sem amostra suficiente, hipótese padrão é vantagem zero (não inventa edge positivo!)
    lowerCiExpectancyR = 0;
  }

  // Fração Kelly derivada do limite inferior da expectância líquida: f* = max(0, E_lower(R) / avgWinR)
  const rawKellyFraction =
    lowerCiExpectancyR > 0 ? clamp(lowerCiExpectancyR / Math.max(avgWinR, 0.5), 0, 0.5) : 0;
  const maxRiskFraction = clamp(config.maxKellyRiskPct / 100, 0.005, 0.15);
  const quarterKellyFraction = Math.min(rawKellyFraction * 0.25, maxRiskFraction);

  const mult = sizingContext?.multiplier ?? 40;
  const stopPct = sizingContext?.stopPct ?? 0.004;
  const commPct = sizingContext?.commissionPct ?? 0.0002;

  const converted = computeKellyStakeFromRiskFraction({
    riskFraction: quarterKellyFraction,
    bankrollUsd,
    multiplier: mult,
    stopPct,
    commissionPct: commPct,
  });

  const maxSafeStakeUsd = Number(
    Math.max(1.0, (maxRiskFraction * bankrollUsd) / Math.max(0.05, mult * (stopPct + commPct))).toFixed(2)
  );

  return {
    priorAlpha,
    priorBeta,
    sampleSize,
    posteriorWinRate,
    avgWinR,
    avgLossR,
    expectancyR: Number(expectancyR.toFixed(3)),
    lowerCiExpectancyR: Number(lowerCiExpectancyR.toFixed(3)),
    rawKellyFraction: Number(rawKellyFraction.toFixed(4)),
    quarterKellyFraction: Number(quarterKellyFraction.toFixed(4)),
    recommendedStakeUsd: converted.stakeUsd,
    maxSafeStakeUsd,
    shouldSkipTrade: converted.shouldSkip,
    skipReason: converted.skipReason,
  };
}

/**
 * 10. AVALIADOR DE SINAL QUANTITATIVO v10 (FASE 0.5 + 1.3 + 1.4)
 */
export function evaluateOmniV10Signal(params: {
  candles: OmniV10Candle[];
  telemetry: OmniV10QuantTelemetry;
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  kelly: BayesianKellySnapshot;
  currentBid: number;
  currentAsk: number;
  /** Comissão real obtida da resposta `proposal` da Deriv (Fase 1.3), se disponível. */
  realCommissionUsd?: number;
  /** Limite mínimo de stop_loss em USD retornado por `proposal.validation_params.stop_loss.min`. */
  minBrokerStopLossUsd?: number;
  /** Enforce Fase 0.5 stop clamp drift <= 5% (default true). */
  enforceCoherentStop?: boolean;
  /** Fase A: modo de execução atual (COLETA é permitido apenas em Paper e Demo, NUNCA em Real). */
  executionMode?: OmniV10ExecutionMode;
  /** Fase A: número de trades já registrados para o trio (versão, ativo, estratégia). */
  trioSampleCount?: number;
  /** Fase A: stake mínimo aceito pela Deriv para este ativo (padrão $1.00). */
  minDerivStakeUsd?: number;
  /** Fase B: timeframe da série avaliada (evita mistura entre timeframes). */
  timeframe?: OmniV10Timeframe;
}): OmniV10SignalDecision {
  const {
    candles,
    telemetry,
    spec,
    config,
    kelly,
    currentBid,
    currentAsk,
    realCommissionUsd,
    minBrokerStopLossUsd = 0.1,
    enforceCoherentStop = true,
    executionMode,
    trioSampleCount,
    minDerivStakeUsd,
    timeframe,
  } = params;
  const effectiveTimeframe = timeframe ?? candles[candles.length - 1]?.timeframe;
  const mid = (currentBid + currentAsk) / 2;
  const latestEstAtr = Math.max(telemetry.atr, mid * 0.0002);
  const estStopPct = (latestEstAtr * config.atrStopMult) / Math.max(mid, 1e-8);
  const estSpreadPct = Math.max(0, currentAsk - currentBid) / Math.max(mid, 1e-8);
  const estRoundTripSlipPct = (2 * Math.max(0, config.paperSlippageBps)) / 10000;
  const estCommPct = spec.estimatedCommissionBps / 10000;
  const baselineCostToStopRatio = Number(
    ((estCommPct + estSpreadPct + estRoundTripSlipPct) / Math.max(estStopPct, 1e-8)).toFixed(4)
  );

  const hold = (blockedBy: string, extra?: Partial<OmniV10SignalDecision>): OmniV10SignalDecision => ({
    action: 'HOLD',
    strategy: 'TREND_KALMAN_BREAKOUT',
    regime: telemetry.regime,
    confidence: telemetry.regimeConfidence,
    entryPrice: mid,
    stopLossPrice: mid,
    takeProfitPrice: mid,
    stopDistancePts: 0,
    rewardRiskRatio: 0,
    multiplier: spec.defaultMultiplier,
    stakeUsd: config.stakeMode === 'BAYESIAN_KELLY' ? 0 : config.fixedStakeUsd,
    stopLossUsd: 0,
    takeProfitUsd: 0,
    plannedRiskUsd: 0,
    commissionUsd: 0,
    costToStopRatio: baselineCostToStopRatio,
    clampDriftPct: 0,
    ...(effectiveTimeframe ? { timeframe: effectiveTimeframe } : {}),
    reason: blockedBy,
    blockedBy,
    ...extra,
  });

  const tfLabel = effectiveTimeframe ?? 'M1';
  if (candles.length < 20) return hold(`Aguardando 20 velas ${tfLabel} fechadas para convergência Kalman/ATR`);
  if (telemetry.spreadBlocked) return hold(telemetry.vetoReason ?? 'Spread acima do limite');
  if (telemetry.regime === 'EXHAUSTION_SPIKE') return hold(telemetry.vetoReason ?? 'Spike extremo');
  if (telemetry.regime === 'ENTROPY_BLOCK') return hold(telemetry.vetoReason ?? 'Entropia elevada');
  if (telemetry.regime === 'RANDOM_WALK_NOISE') return hold(telemetry.vetoReason ?? 'Regime neutro (não operar)');

  const latest = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const atr = latestEstAtr;

  const ema8Ago = candles[Math.max(0, candles.length - 9)].keltnerMid;
  const macroEmaSlopeAtr = (latest.keltnerMid - ema8Ago) / atr;

  let side: OmniV10Side | null = null;
  let strategy: OmniV10StrategyTag = 'TREND_KALMAN_BREAKOUT';
  let reason = '';

  if (telemetry.regime === 'TREND_PERSISTENT') {
    strategy = 'TREND_KALMAN_BREAKOUT';
    const bullishSlope =
      telemetry.kalmanSlopeNormalized >= 0.08 &&
      macroEmaSlopeAtr >= 0.04 &&
      latest.close > latest.keltnerMid &&
      telemetry.priceZScore <= 2.35;
    const bearishSlope =
      telemetry.kalmanSlopeNormalized <= -0.08 &&
      macroEmaSlopeAtr <= -0.04 &&
      latest.close < latest.keltnerMid &&
      telemetry.priceZScore >= -2.35;

    const breakoutUp =
      latest.close >= telemetry.breakoutHigh - atr * 0.14 &&
      latest.close > latest.kalmanPrice;
    const breakoutDown =
      latest.close <= telemetry.breakoutLow + atr * 0.14 &&
      latest.close < latest.kalmanPrice;

    const pullbackUp =
      telemetry.kalmanSlopeNormalized >= 0.12 &&
      latest.close > latest.kalmanPrice &&
      latest.close > prev.close &&
      latest.low <= latest.kalmanPrice + atr * 0.65;
    const pullbackDown =
      telemetry.kalmanSlopeNormalized <= -0.12 &&
      latest.close < latest.kalmanPrice &&
      latest.close < prev.close &&
      latest.high >= latest.kalmanPrice - atr * 0.65;

    // Item 5: Regra direcional 100% idêntica entre Backtest, Shadow e Ao Vivo (barra fechada no timeframe ativo)
    const dirUpOk = latest.close >= latest.open;
    const dirDownOk = latest.close <= latest.open;

    if (bullishSlope && (breakoutUp || pullbackUp) && dirUpOk) {
      side = 'MULTUP';
      reason = `${breakoutUp ? 'Breakout' : 'Pullback Kalman'} Comprador (ER=${telemetry.kaufmanEr.toFixed(2)}, H=${telemetry.hurstExponent.toFixed(2)}) · Barra ${tfLabel} fechada compradora · Kalman +${telemetry.kalmanSlopeNormalized.toFixed(2)}ATR`;
    } else if (bearishSlope && (breakoutDown || pullbackDown) && dirDownOk) {
      side = 'MULTDOWN';
      reason = `${breakoutDown ? 'Breakout' : 'Pullback Kalman'} Vendedor (ER=${telemetry.kaufmanEr.toFixed(2)}, H=${telemetry.hurstExponent.toFixed(2)}) · Barra ${tfLabel} fechada vendedora · Kalman ${telemetry.kalmanSlopeNormalized.toFixed(2)}ATR`;
    } else {
      return hold(`Tendência ativa, aguardando rompimento/pullback com barra ${tfLabel} fechada na direção`);
    }
  } else if (telemetry.regime === 'MEAN_REVERSION') {
    strategy = 'MEAN_REV_KELTNER_OU';
    const barRange = Math.max(latest.high - latest.low, atr * 0.1);
    const lowerRejection = (latest.close - latest.low) / barRange >= 0.18 || latest.close > prev.low;
    const upperRejection = (latest.high - latest.close) / barRange >= 0.18 || latest.close < prev.high;

    const macroNotCrashing = macroEmaSlopeAtr >= -0.35 && telemetry.kalmanSlopeNormalized >= -0.08;
    const macroNotRallied = macroEmaSlopeAtr <= 0.35 && telemetry.kalmanSlopeNormalized <= 0.08;

    const oversoldTouch =
      (latest.close <= latest.keltnerLower || telemetry.priceZScore <= -1.45) &&
      lowerRejection &&
      macroNotCrashing;
    const overboughtTouch =
      (latest.close >= latest.keltnerUpper || telemetry.priceZScore >= 1.45) &&
      upperRejection &&
      macroNotRallied;

    if (oversoldTouch) {
      side = 'MULTUP';
      reason = `Reversão OU Compradora (ER=${telemetry.kaufmanEr.toFixed(2)}, H=${telemetry.hurstExponent.toFixed(2)}) · Keltner Inferior / Z=${telemetry.priceZScore.toFixed(2)}`;
    } else if (overboughtTouch) {
      side = 'MULTDOWN';
      reason = `Reversão OU Vendedora (ER=${telemetry.kaufmanEr.toFixed(2)}, H=${telemetry.hurstExponent.toFixed(2)}) · Keltner Superior / Z=+${telemetry.priceZScore.toFixed(2)}`;
    } else {
      return hold('Consolidação OU ativa, aguardando esticamento Keltner/Z±1.45');
    }
  }

  if (!side) return hold('Sem gatilho confirmado');

  const entryPrice = side === 'MULTUP' ? currentAsk : currentBid;
  const slMult = strategy === 'MEAN_REV_KELTNER_OU' ? Math.max(1.0, config.atrStopMult * 0.85) : config.atrStopMult;
  const stopDistancePts = atr * slMult;

  let takeProfitDistancePts: number;
  if (strategy === 'MEAN_REV_KELTNER_OU') {
    const meanTarget = latest.keltnerMid * 0.72 + latest.vwap * 0.28;
    const rawMeanDist = Math.abs(meanTarget - entryPrice);
    const candidateDist = rawMeanDist > atr * 0.5 ? rawMeanDist : stopDistancePts * 1.32;
    takeProfitDistancePts = clamp(
      candidateDist,
      stopDistancePts * 1.15,
      Math.min(atr * 1.95, stopDistancePts * 1.48)
    );
  } else {
    takeProfitDistancePts = Math.max(stopDistancePts * 1.35, atr * config.atrTakeProfitMult);
  }

  const stopLossPrice =
    side === 'MULTUP' ? entryPrice - stopDistancePts : entryPrice + stopDistancePts;
  const takeProfitPrice =
    side === 'MULTUP' ? entryPrice + takeProfitDistancePts : entryPrice - takeProfitDistancePts;

  const multiplier = selectOptimalMultiplier(
    spec,
    entryPrice,
    stopDistancePts,
    config.multiplierOverride
  );

  const stopPct = stopDistancePts / Math.max(entryPrice, 1e-8);
  const spreadPct = Math.max(0, currentAsk - currentBid) / Math.max(mid, 1e-8);
  const roundTripSlippagePct = (2 * Math.max(0, config.paperSlippageBps)) / 10000;

  // Fase 1.4 + Fase A: Dimensionamento por trio (Modo Coleta em Paper/Demo < collectionMinTrades; Kelly assume depois e sempre em Real)
  const sizing = resolveTrioSizingMode({
    executionMode,
    stakeMode: config.stakeMode,
    trioSampleCount,
    collectionMinTrades: config.collectionMinTrades,
    kellyQuarterFraction: kelly.quarterKellyFraction,
    bankrollUsd: config.bankrollUsd,
    fixedStakeUsd: config.fixedStakeUsd,
    multiplier,
    stopPct,
    commissionPct: estCommPct,
    minDerivStakeUsd,
  });

  if (sizing.shouldSkip) {
    return hold(sizing.skipReason ?? 'Kelly <= 0 — não operar', {
      sizingMode: sizing.sizingMode,
      multiplier,
      stakeUsd: 0,
    });
  }
  const stakeUsd = sizing.stakeUsd;
  const sizingMode = sizing.sizingMode;

  const commissionUsd =
    typeof realCommissionUsd === 'number' && Number.isFinite(realCommissionUsd) && realCommissionUsd >= 0
      ? Number(realCommissionUsd.toFixed(3))
      : Number((stakeUsd * multiplier * (spec.estimatedCommissionBps / 10000)).toFixed(3));
  const commissionPct = commissionUsd / Math.max(stakeUsd * multiplier, 1e-6);

  // Fase 1.3: Filtro de custo cost_R = (comissão + spread + slippage ida/volta) / stop <= 0.10 (inalterado em COLETA!)
  const costToStopRatio = Number(
    ((commissionPct + spreadPct + roundTripSlippagePct) / Math.max(stopPct, 1e-8)).toFixed(4)
  );
  if (costToStopRatio > MAX_ALLOWED_COST_TO_STOP_RATIO) {
    return hold(
      `Bloqueado por filtro de custo (Fase 1.3): cost_R=${(costToStopRatio * 100).toFixed(1)}% > 10.0% do stop.`,
      { costToStopRatio, commissionUsd, multiplier, stakeUsd, sizingMode }
    );
  }

  // Fase 0.5 + Fase B: Coerência do stop (com comissão) — se o multiplicador escolhido estourar o limite,
  // tenta outro multiplicador suportado (quando override === 0) que mantenha o risco coerente; se nenhum servir, bloqueia.
  let finalMultiplier = multiplier;
  let finalCommissionUsd = commissionUsd;
  let coherent = computeCoherentMultiplierLimits({
    stakeUsd,
    multiplier: finalMultiplier,
    entryPrice,
    stopDistancePts,
    takeProfitDistancePts,
    commissionUsd: finalCommissionUsd,
    minStopLossUsd: minBrokerStopLossUsd,
  });

  if (enforceCoherentStop && !coherent.accepted && config.multiplierOverride === 0) {
    const alt = findCoherentMultiplier({
      spec,
      entryPrice,
      stopDistancePts,
      takeProfitDistancePts,
      stakeUsd,
      overrideMultiplier: 0,
      minBrokerStopLossUsd,
    });
    if (alt.multiplier !== null && alt.multiplier !== finalMultiplier) {
      finalMultiplier = alt.multiplier;
      finalCommissionUsd =
        typeof realCommissionUsd === 'number' && Number.isFinite(realCommissionUsd) && realCommissionUsd >= 0
          ? Number(realCommissionUsd.toFixed(3))
          : Number((stakeUsd * finalMultiplier * (spec.estimatedCommissionBps / 10000)).toFixed(3));
      coherent = computeCoherentMultiplierLimits({
        stakeUsd,
        multiplier: finalMultiplier,
        entryPrice,
        stopDistancePts,
        takeProfitDistancePts,
        commissionUsd: finalCommissionUsd,
        minStopLossUsd: minBrokerStopLossUsd,
      });
    }
  }

  if (enforceCoherentStop && !coherent.accepted) {
    return hold(
      coherent.rejectReason ?? 'Nenhum multiplicador mantém o stop coerente (desvio > 5%) — não operar.',
      {
        costToStopRatio,
        commissionUsd: finalCommissionUsd,
        clampDriftPct: coherent.clampDriftPct,
        plannedRiskUsd: coherent.plannedRiskUsd,
        multiplier: finalMultiplier,
        stakeUsd,
        sizingMode,
      }
    );
  }

  return {
    action: side === 'MULTUP' ? 'BUY_MULTUP' : 'BUY_MULTDOWN',
    strategy,
    regime: telemetry.regime,
    confidence: telemetry.regimeConfidence,
    entryPrice,
    stopLossPrice,
    takeProfitPrice,
    stopDistancePts,
    rewardRiskRatio: Number((takeProfitDistancePts / Math.max(stopDistancePts, 1e-8)).toFixed(2)),
    multiplier: finalMultiplier,
    stakeUsd,
    stopLossUsd: coherent.stopLossUsd,
    takeProfitUsd: coherent.takeProfitUsd,
    plannedRiskUsd: coherent.plannedRiskUsd,
    commissionUsd: finalCommissionUsd,
    costToStopRatio,
    clampDriftPct: coherent.clampDriftPct,
    sizingMode,
    ...(effectiveTimeframe ? { timeframe: effectiveTimeframe } : {}),
    reason,
    blockedBy: null,
  };
}

/**
 * 11. GOVERNADOR DE POSIÇÃO: BREAK-EVEN + TRAILING STOP ATR + R LÍQUIDO
 */
export function evaluatePositionProtection(params: {
  position: OmniV10Position;
  currentPrice: number;
  atr: number;
  config: OmniV10RiskConfig;
}): {
  updatedPosition: OmniV10Position;
  shouldClose: boolean;
  closeReason: OmniV10ClosedTrade['closeReason'] | null;
  stopLossMoved: boolean;
  protectionEvent: string | null;
} {
  const { position, currentPrice, atr, config } = params;
  const dir = position.side === 'MULTUP' ? 1 : -1;
  const initialRiskPts = Math.max(
    Math.abs(position.entryPrice - position.initialStopLossPrice),
    position.entryPrice * 0.0001
  );

  const { pnlUsd, stoppedOut } = computeMultiplierPnlUsd({
    side: position.side,
    stakeUsd: position.stakeUsd,
    multiplier: position.multiplier,
    entryPrice: position.entryPrice,
    currentPrice,
    commissionUsd: position.commissionUsd,
  });

  // Fase 1.2: R líquido = pnlUsd / plannedRiskUsd
  const plannedRiskUsd =
    Number.isFinite(position.plannedRiskUsd) && position.plannedRiskUsd > 0
      ? position.plannedRiskUsd
      : Math.max(0.05, position.stopLossUsd);
  const netR = computeNetRMultiple({ pnlUsd, plannedRiskUsd });
  const priceR = ((currentPrice - position.entryPrice) * dir) / initialRiskPts;
  const maxFavorableR = Math.max(position.maxFavorableR, netR);
  const maxAdverseR = Math.min(position.maxAdverseR, netR);

  let stopLossPrice = position.stopLossPrice;
  let breakEvenArmed = position.breakEvenArmed;
  let trailingUpdates = position.trailingUpdates;
  let stopLossMoved = false;
  let protectionEvent: string | null = null;

  // Passo A: Break-Even automático (trava preço na entrada + folga de comissão + 0.08R positivo)
  if (!breakEvenArmed && priceR >= config.breakEvenTriggerR) {
    const commissionPts =
      position.entryPrice * (position.commissionUsd / Math.max(position.stakeUsd * position.multiplier, 1));
    const beBuffer = Math.max(commissionPts * 1.4, initialRiskPts * 0.08);
    const bePrice =
      position.side === 'MULTUP'
        ? position.entryPrice + beBuffer
        : position.entryPrice - beBuffer;

    const improves =
      position.side === 'MULTUP' ? bePrice > stopLossPrice : bePrice < stopLossPrice;
    if (improves) {
      stopLossPrice = bePrice;
      breakEvenArmed = true;
      stopLossMoved = true;
      protectionEvent = `Break-Even ${config.breakEvenTriggerR.toFixed(2)}R armado em ${bePrice.toFixed(4)}`;
    }
  }

  // Passo B: Trailing Stop Dinâmico por ATR após Break-Even armado
  if (breakEvenArmed && priceR >= config.breakEvenTriggerR + 0.25 && atr > 0) {
    const effectiveTrailMult =
      position.strategyAtEntry === 'MEAN_REV_KELTNER_OU'
        ? Math.min(config.trailingAtrMult, 0.7)
        : config.trailingAtrMult;
    const trailDist = atr * effectiveTrailMult;
    const candidateSl =
      position.side === 'MULTUP' ? currentPrice - trailDist : currentPrice + trailDist;
    const minStep = atr * 0.12;
    const improves =
      position.side === 'MULTUP'
        ? candidateSl > stopLossPrice + minStep
        : candidateSl < stopLossPrice - minStep;

    if (improves) {
      stopLossPrice = candidateSl;
      trailingUpdates += 1;
      stopLossMoved = true;
      protectionEvent = `Trailing Stop ATR #${trailingUpdates} elevado para ${candidateSl.toFixed(4)} (${netR.toFixed(2)}R líq.)`;
    }
  }

  let shouldClose = false;
  let closeReason: OmniV10ClosedTrade['closeReason'] | null = null;

  if (stoppedOut) {
    shouldClose = true;
    closeReason = 'STOP_OUT';
  } else if (
    (position.side === 'MULTUP' && currentPrice >= position.takeProfitPrice) ||
    (position.side === 'MULTDOWN' && currentPrice <= position.takeProfitPrice)
  ) {
    shouldClose = true;
    closeReason = 'TAKE_PROFIT';
  } else if (
    (position.side === 'MULTUP' && currentPrice <= stopLossPrice) ||
    (position.side === 'MULTDOWN' && currentPrice >= stopLossPrice)
  ) {
    shouldClose = true;
    if (trailingUpdates > 0) closeReason = 'TRAILING_STOP';
    else if (breakEvenArmed) closeReason = 'BREAK_EVEN';
    else closeReason = 'STOP_LOSS';
  }

  const updatedPosition: OmniV10Position = {
    ...position,
    currentPrice,
    stopLossPrice,
    plannedRiskUsd,
    floatingPnlUsd: pnlUsd,
    rMultiple: netR,
    maxFavorableR: Number(maxFavorableR.toFixed(3)),
    maxAdverseR: Number(maxAdverseR.toFixed(3)),
    breakEvenArmed,
    trailingUpdates,
  };

  return {
    updatedPosition,
    shouldClose,
    closeReason,
    stopLossMoved,
    protectionEvent,
  };
}

/**
 * 11B. SIMULADOR UNIFICADO ÚNICO (FASE 1.5 — PARIDADE ESTRITA BACKTEST === REPLAY === ARENA === PAPER)
 * Aplica: bid/ask, comissão real/estimada, slippage NA ENTRADA E NA SAÍDA,
 * Break-Even/Trailing idênticos via `evaluatePositionProtection`, e R líquido!
 */
export function openUnifiedSimulatedPosition(params: {
  id: string;
  decision: OmniV10SignalDecision;
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  openedAt: number;
  dataSource: OmniV10DataSource;
  telemetry: OmniV10QuantTelemetry;
}): OmniV10Position {
  const { id, decision, spec, config, openedAt, dataSource, telemetry } = params;
  const side: OmniV10Side = decision.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN';
  const entrySlip = (side === 'MULTUP' ? 1 : -1) * (config.paperSlippageBps / 10000);
  const fillPrice = decision.entryPrice * (1 + entrySlip);
  const slDist = Math.abs(decision.entryPrice - decision.stopLossPrice);
  const tpDist = Math.abs(decision.takeProfitPrice - decision.entryPrice);
  const adjSl = side === 'MULTUP' ? fillPrice - slDist : fillPrice + slDist;
  const adjTp = side === 'MULTUP' ? fillPrice + tpDist : fillPrice - tpDist;
  const plannedRiskUsd =
    decision.plannedRiskUsd > 0
      ? decision.plannedRiskUsd
      : Number(
          (
            decision.stakeUsd * decision.multiplier * (slDist / Math.max(fillPrice, 1e-8)) +
            decision.commissionUsd
          ).toFixed(2)
        );

  return {
    id,
    contractId: null,
    symbol: spec.symbol,
    side,
    mode: 'DERIV_LIVE_PAPER',
    dataSource,
    stakeUsd: decision.stakeUsd,
    multiplier: decision.multiplier,
    entryPrice: fillPrice,
    currentPrice: fillPrice,
    stopLossPrice: adjSl,
    initialStopLossPrice: adjSl,
    takeProfitPrice: adjTp,
    stopLossUsd: decision.stopLossUsd,
    takeProfitUsd: decision.takeProfitUsd,
    plannedRiskUsd,
    commissionUsd: decision.commissionUsd,
    slippageBps: config.paperSlippageBps,
    openedAt,
    floatingPnlUsd: -decision.commissionUsd,
    rMultiple: computeNetRMultiple({ pnlUsd: -decision.commissionUsd, plannedRiskUsd }),
    maxFavorableR: 0,
    maxAdverseR: 0,
    breakEvenArmed: false,
    trailingUpdates: 0,
    brokerStopMode: 'LOCAL_TRAILING_SELL',
    regimeAtEntry: decision.regime,
    strategyAtEntry: decision.strategy,
    hurstAtEntry: telemetry.hurstExponent,
    entropyAtEntry: telemetry.returnEntropy,
    kalmanSlopeAtEntry: telemetry.kalmanSlopeNormalized,
    sizingMode: decision.sizingMode,
    timeframe: decision.timeframe,
  };
}

export function closeUnifiedSimulatedPosition(params: {
  position: OmniV10Position;
  rawExitPrice: number;
  closedAt: number;
  closeReason: OmniV10ClosedTrade['closeReason'];
  config: OmniV10RiskConfig;
}): OmniV10ClosedTrade {
  const { position, rawExitPrice, closedAt, closeReason, config } = params;
  // Slippage adverso na SAÍDA (Fase 1.5!)
  const exitSlip = (position.side === 'MULTUP' ? -1 : 1) * (config.paperSlippageBps / 10000);
  const exitPrice = rawExitPrice * (1 + exitSlip);

  const pnlRes = computeMultiplierPnlUsd({
    side: position.side,
    stakeUsd: position.stakeUsd,
    multiplier: position.multiplier,
    entryPrice: position.entryPrice,
    currentPrice: exitPrice,
    commissionUsd: position.commissionUsd,
  });

  const plannedRiskUsd =
    Number.isFinite(position.plannedRiskUsd) && position.plannedRiskUsd > 0
      ? position.plannedRiskUsd
      : Math.max(0.05, position.stopLossUsd);
  const netR = computeNetRMultiple({ pnlUsd: pnlRes.pnlUsd, plannedRiskUsd });
  const dir = position.side === 'MULTUP' ? 1 : -1;
  const initRiskPts = Math.max(
    Math.abs(position.entryPrice - position.initialStopLossPrice),
    position.entryPrice * 0.0001
  );
  const grossR = Number((((rawExitPrice - position.entryPrice) * dir) / initRiskPts).toFixed(3));

  return {
    id: position.id,
    contractId: position.contractId,
    symbol: position.symbol,
    side: position.side,
    mode: position.mode,
    dataSource: position.dataSource,
    stakeUsd: position.stakeUsd,
    multiplier: position.multiplier,
    entryPrice: position.entryPrice,
    exitPrice,
    openedAt: position.openedAt,
    closedAt,
    pnlUsd: pnlRes.pnlUsd,
    plannedRiskUsd,
    commissionUsd: position.commissionUsd,
    slippageBps: position.slippageBps,
    rMultiple: netR,
    grossRMultiple: grossR,
    maxFavorableR: position.maxFavorableR,
    maxAdverseR: position.maxAdverseR,
    closeReason: pnlRes.stoppedOut ? 'STOP_OUT' : closeReason,
    regimeAtEntry: position.regimeAtEntry,
    strategyAtEntry: position.strategyAtEntry,
    paramVersionId: position.paramVersionId,
    ledgerRecordId: position.ledgerRecordId,
    sizingMode: position.sizingMode,
    timeframe: position.timeframe,
  };
}

/** Avança uma posição simulada 1 barra M1 fechada (conservador: SL antes de TP, com slippage na saída). */
export function stepUnifiedPositionOnBar(params: {
  position: OmniV10Position;
  bar: OmniV10Candle;
  config: OmniV10RiskConfig;
}): { updatedPosition: OmniV10Position | null; closedTrade: OmniV10ClosedTrade | null } {
  const { position, bar, config } = params;
  const slHit =
    position.side === 'MULTUP'
      ? bar.low <= position.stopLossPrice
      : bar.high >= position.stopLossPrice;
  const tpHit =
    position.side === 'MULTUP'
      ? bar.high >= position.takeProfitPrice
      : bar.low <= position.takeProfitPrice;

  if (slHit || tpHit) {
    const rawExit = slHit ? position.stopLossPrice : position.takeProfitPrice;
    const reason: OmniV10ClosedTrade['closeReason'] =
      tpHit && !slHit
        ? 'TAKE_PROFIT'
        : position.trailingUpdates > 0
        ? 'TRAILING_STOP'
        : position.breakEvenArmed
        ? 'BREAK_EVEN'
        : 'STOP_LOSS';
    const closedTrade = closeUnifiedSimulatedPosition({
      position,
      rawExitPrice: rawExit,
      closedAt: bar.timestamp,
      closeReason: reason,
      config,
    });
    return { updatedPosition: null, closedTrade };
  }

  const favorable = position.side === 'MULTUP' ? bar.high : bar.low;
  const evalFav = evaluatePositionProtection({
    position,
    currentPrice: favorable,
    atr: bar.atr,
    config,
  });

  // Atualiza marcação de fechamento da barra sem perder trailing/BE armados
  const closeEval = evaluatePositionProtection({
    position: evalFav.updatedPosition,
    currentPrice: bar.close,
    atr: bar.atr,
    config,
  });

  return {
    updatedPosition: closeEval.updatedPosition,
    closedTrade: null,
  };
}

/** Stake unitário canônico usado em backtest, Caçador, Validação Profunda e Arena Shadow para medir E[R] sem dependência de stakeMode/Kelly. */
export const SIMULATION_UNIT_STAKE_USD = 2.0;

/**
 * Converte qualquer config de risco para avaliação em R com stake unitário fixo.
 * O Kelly Bayesiano dimensiona apenas ordens Paper/Demo/Real — NUNCA decide a amostra do backtest ou Arena Shadow.
 */
export function toUnitStakeSimulationConfig(config: OmniV10RiskConfig): OmniV10RiskConfig {
  return {
    ...config,
    stakeMode: 'FIXED_STAKE',
    fixedStakeUsd: SIMULATION_UNIT_STAKE_USD,
  };
}

function createEmptyBacktestBlockCounts(): Record<OmniV10BlockCategory, number> {
  return {
    CUSTO: 0,
    REGIME: 0,
    KELLY: 0,
    ENTROPIA: 0,
    SPIKE: 0,
    TRAVA_RISCO: 0,
    CONEXAO: 0,
    STOP_CLAMP: 0,
    COOLDOWN_LIMITE: 0,
    DESARMADO: 0,
    OUTROS: 0,
  };
}

export function classifyBacktestBlockReason(
  reason: string,
  regime?: OmniV10Regime
): OmniV10BlockCategory {
  const text = reason.toLowerCase();
  if (
    text.includes('custo') ||
    text.includes('cost_r') ||
    text.includes('spread acima') ||
    text.includes('spread/atr')
  ) {
    return 'CUSTO';
  }
  if (
    text.includes('clamp') ||
    text.includes('multiplicador') ||
    text.includes('stop planejado') ||
    text.includes('stop coerente')
  ) {
    return 'STOP_CLAMP';
  }
  if (text.includes('kelly') || text.includes('f*') || text.includes('stake zero')) {
    return 'KELLY';
  }
  if (text.includes('entropia') || regime === 'ENTROPY_BLOCK') {
    return 'ENTROPIA';
  }
  if (text.includes('spike') || text.includes('exaust') || regime === 'EXHAUSTION_SPIKE') {
    return 'SPIKE';
  }
  if (text.includes('fallback') || text.includes('conex') || text.includes('feed')) {
    return 'CONEXAO';
  }
  if (text.includes('cooldown') || text.includes('simultâne')) {
    return 'COOLDOWN_LIMITE';
  }
  if (
    text.includes('regime') ||
    text.includes('neutro') ||
    text.includes('tendência') ||
    text.includes('consolidação') ||
    text.includes('gatilho') ||
    text.includes('aguardando') ||
    text.includes('timeframe') ||
    text.includes('estratégia avaliada')
  ) {
    return 'REGIME';
  }
  return 'OUTROS';
}

/**
 * Normaliza motivos dinâmicos de bloqueio (que contêm percentuais, valores em USD ou Z-scores
 * diferentes em cada vela) para evitar fragmentação em `topReasons` e revelar o verdadeiro gargalo.
 */
export function normalizeBacktestBlockReason(reason: string): string {
  const trimmed = reason.trim();
  const lower = trimmed.toLowerCase();

  if (lower.includes('filtro de custo') || lower.includes('cost_r=')) {
    return 'Custo estimado excedeu o teto de 10.0% do stop (cost_R > 10%)';
  }
  if (lower.includes('spread/atr')) {
    return 'Spread/ATR acima do teto permitido';
  }
  if (lower.includes('stop planejado') && lower.includes('mínimo da corretora')) {
    return 'Stop planejado abaixo do mínimo da corretora (desvio > 5%)';
  }
  if (lower.includes('stop planejado') && lower.includes('limite seguro do stake')) {
    return 'Stop planejado excede limite seguro do stake (desvio > 5%)';
  }
  if (lower.includes('nenhum multiplicador') && lower.includes('stop coerente')) {
    return 'Nenhum multiplicador mantém o stop coerente (desvio > 5%)';
  }
  if (lower.startsWith('entropia ') && lower.includes('teto')) {
    return 'Entropia acima do teto permitido (ruído elevado)';
  }
  if (lower.startsWith('spike extremo detectado')) {
    return 'Spike extremo detectado (ATR-Z / P-Z / choque de vela)';
  }
  if (lower.startsWith('dentro da banda de ruído')) {
    return 'Dentro da banda de ruído (Hurst / ER / Kalman sem direção estatística)';
  }
  return trimmed;
}

/**
 * Conta quantos ativos do catálogo do Caçador foram efetivamente elegíveis e testados
 * (com MULTUP/MULTDOWN e mercado aberto), evitando inflar as hipóteses Holm/DSR
 * com ativos fechados ou sem Multiplier.
 */
export function countEligibleTestedTrials(
  hunterResults: ReadonlyArray<{
    catalogStatus?: 'MULTIPLIER_READY' | 'MARKET_CLOSED' | 'NO_MULTIPLIER';
    hasMultiplierContracts?: boolean;
  }>,
  fallbackCount = 16
): number {
  if (hunterResults.length === 0) return Math.max(1, fallbackCount);
  const eligibleCount = hunterResults.filter((r) => {
    if (r.catalogStatus === 'MARKET_CLOSED' || r.catalogStatus === 'NO_MULTIPLIER') {
      return false;
    }
    if (r.hasMultiplierContracts === false) {
      return false;
    }
    return true;
  }).length;
  return Math.max(1, eligibleCount);
}

export function mergeBacktestBlockDiagnostics(
  items: BacktestBlockDiagnostics[]
): BacktestBlockDiagnostics {
  const byCategory = createEmptyBacktestBlockCounts();
  const reasonMap = new Map<string, { category: OmniV10BlockCategory; count: number }>();
  let totalEvaluatedBars = 0;
  let totalBlockedBars = 0;
  let totalOpenedTrades = 0;
  let otherStrategyRegimeBars = 0;

  for (const item of items) {
    totalEvaluatedBars += item.totalEvaluatedBars;
    totalBlockedBars += item.totalBlockedBars;
    totalOpenedTrades += item.totalOpenedTrades;
    otherStrategyRegimeBars += item.otherStrategyRegimeBars ?? 0;
    for (const cat of Object.keys(byCategory) as OmniV10BlockCategory[]) {
      byCategory[cat] += item.byCategory[cat] ?? 0;
    }
    for (const r of item.topReasons) {
      const normalized = normalizeBacktestBlockReason(r.reason);
      const prev = reasonMap.get(normalized);
      if (prev) {
        prev.count += r.count;
      } else {
        reasonMap.set(normalized, { category: r.category, count: r.count });
      }
    }
  }

  const topReasons: BacktestBlockReasonCount[] = Array.from(reasonMap.entries())
    .map(([reason, info]) => ({ reason, category: info.category, count: info.count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    totalEvaluatedBars,
    totalBlockedBars,
    totalOpenedTrades,
    otherStrategyRegimeBars,
    byCategory,
    topReasons,
  };
}

const NEUTRAL_SIM_KELLY_SNAPSHOT: BayesianKellySnapshot = {
  priorAlpha: 2,
  priorBeta: 2,
  sampleSize: 0,
  posteriorWinRate: 0.5,
  avgWinR: 1,
  avgLossR: 1,
  expectancyR: 0,
  lowerCiExpectancyR: 0,
  rawKellyFraction: 0,
  quarterKellyFraction: 0,
  recommendedStakeUsd: 0,
  maxSafeStakeUsd: SIMULATION_UNIT_STAKE_USD,
  shouldSkipTrade: true,
  skipReason: 'Simulação em stake unitário — Kelly não utilizado',
};

/**
 * Motor único de replay histórico em velas fechadas (usado por OOS, Holdout, Arena Shadow e Testes de Paridade).
 * Mede a vantagem em R com stake unitário constante, independente de `config.stakeMode`,
 * e registra todos os motivos de bloqueio encontrados durante a simulação.
 */
export function runUnifiedStrategyReplay(params: {
  candles: OmniV10Candle[];
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  dataSource: OmniV10DataSource;
  startIndex: number;
  endIndex?: number;
  idPrefix?: string;
  allowedStrategy?: OmniV10ExecutableStrategy;
  precomputedHurst?: Map<number, number>;
  precomputedEntropy?: Map<number, number>;
}): {
  closedTrades: OmniV10ClosedTrade[];
  openPosition: OmniV10Position | null;
  lastEntryBarTs: number;
  blockDiagnostics: BacktestBlockDiagnostics;
} {
  const {
    candles,
    spec,
    config,
    dataSource,
    startIndex,
    endIndex = candles.length,
    idPrefix = 'replay',
    allowedStrategy,
    precomputedHurst,
    precomputedEntropy,
  } = params;

  // Simulação SEMPRE mede vantagem em R com stake unitário, independente de stakeMode (Kelly nunca zera backtest)
  const simConfig = toUnitStakeSimulationConfig(config);

  const closedTrades: OmniV10ClosedTrade[] = [];
  let openPosition: OmniV10Position | null = null;
  let lastEntryBarTs = 0;

  const byCategory = createEmptyBacktestBlockCounts();
  const reasonMap = new Map<string, { category: OmniV10BlockCategory; count: number }>();
  let totalEvaluatedBars = 0;
  let totalBlockedBars = 0;
  let totalOpenedTrades = 0;
  let otherStrategyRegimeBars = 0;

  const recordBlock = (reason: string, regime?: OmniV10Regime) => {
    totalBlockedBars += 1;
    const category = classifyBacktestBlockReason(reason, regime);
    byCategory[category] += 1;
    const normalized = normalizeBacktestBlockReason(reason);
    const existing = reasonMap.get(normalized);
    if (existing) {
      existing.count += 1;
    } else {
      reasonMap.set(normalized, { category, count: 1 });
    }
  };

  for (let i = Math.max(20, startIndex); i < Math.min(candles.length, endIndex); i += 1) {
    const bar = candles[i];

    if (openPosition) {
      const stepped = stepUnifiedPositionOnBar({
        position: openPosition,
        bar,
        config: simConfig,
      });
      if (stepped.closedTrade) {
        closedTrades.push(stepped.closedTrade);
        openPosition = null;
      } else {
        openPosition = stepped.updatedPosition;
      }
      continue;
    }

    if (lastEntryBarTs === bar.timestamp) continue;

    const historySlice = candles.slice(Math.max(0, i - 120), i + 1);
    const tel = computeOmniV10Telemetry(historySlice, [], spec, simConfig, {
      hurstExponent: precomputedHurst?.get(i),
      returnEntropy: precomputedEntropy?.get(i),
    });

    // Barra pertencente ao regime da outra estratégia não é bloqueio da estratégia avaliada
    if (
      allowedStrategy &&
      tel.recommendedStrategy !== 'WAIT' &&
      tel.recommendedStrategy !== allowedStrategy
    ) {
      otherStrategyRegimeBars += 1;
      continue;
    }

    totalEvaluatedBars += 1;

    if (tel.spreadBlocked) {
      recordBlock(tel.vetoReason ?? 'Spread acima do limite em relação ao ATR', tel.regime);
      continue;
    }
    if (tel.recommendedStrategy === 'WAIT') {
      recordBlock(tel.vetoReason ?? 'Regime neutro (não operar)', tel.regime);
      continue;
    }

    const halfSpread = bar.close * (spec.estimatedSpreadBps / 20000);
    const dec = evaluateOmniV10Signal({
      candles: historySlice,
      telemetry: tel,
      spec,
      config: simConfig,
      kelly: NEUTRAL_SIM_KELLY_SNAPSHOT,
      currentBid: bar.close - halfSpread,
      currentAsk: bar.close + halfSpread,
    });

    if (dec.action !== 'HOLD') {
      lastEntryBarTs = bar.timestamp;
      totalOpenedTrades += 1;
      openPosition = openUnifiedSimulatedPosition({
        id: `${idPrefix}-${bar.timestamp}`,
        decision: dec,
        spec,
        config: simConfig,
        openedAt: bar.timestamp,
        dataSource,
        telemetry: tel,
      });
    } else {
      recordBlock(dec.blockedBy ?? dec.reason ?? 'Sem gatilho confirmado', dec.regime);
    }
  }

  const topReasons: BacktestBlockReasonCount[] = Array.from(reasonMap.entries())
    .map(([reason, info]) => ({ reason, category: info.category, count: info.count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    closedTrades,
    openPosition,
    lastEntryBarTs,
    blockDiagnostics: {
      totalEvaluatedBars,
      totalBlockedBars,
      totalOpenedTrades,
      otherStrategyRegimeBars,
      byCategory,
      topReasons,
    },
  };
}

const EXECUTABLE_STRATEGIES: OmniV10ExecutableStrategy[] = [
  'TREND_KALMAN_BREAKOUT',
  'MEAN_REV_KELTNER_OU',
];

function evaluateSingleStrategyOos(params: {
  strategy: OmniV10ExecutableStrategy;
  oosTradesList: OmniV10ClosedTrade[];
  holdoutTradesList: OmniV10ClosedTrade[];
  symbol: string;
  effectiveTrials: number;
}): StrategyOosValidationReport {
  const { strategy, oosTradesList, holdoutTradesList, symbol, effectiveTrials } = params;
  const rResults = oosTradesList.map((t) => t.rMultiple);
  const holdoutR = holdoutTradesList.map((t) => t.rMultiple);
  const oosTrades = rResults.length;
  const holdoutTrades = holdoutR.length;

  let wins = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let cumR = 0;
  let peakR = 0;
  let maxDdR = 0;

  for (const t of oosTradesList) {
    if (t.pnlUsd > 0) {
      wins += 1;
      grossWinR += Math.max(0, t.rMultiple);
    } else if (t.pnlUsd < 0) {
      grossLossR += Math.abs(t.rMultiple);
    }
    cumR += t.rMultiple;
    if (cumR > peakR) peakR = cumR;
    const dd = peakR - cumR;
    if (dd > maxDdR) maxDdR = dd;
  }

  const oosWinRate = oosTrades > 0 ? (wins / oosTrades) * 100 : 0;
  const oosExpectancyR = oosTrades > 0 ? cumR / oosTrades : 0;
  const oosProfitFactor = grossLossR > 1e-6 ? Number((grossWinR / grossLossR).toFixed(2)) : null;
  const oosProfitFactorLabel = formatProfitFactorLabel(oosProfitFactor, oosTrades, grossWinR);

  const rStd =
    oosTrades > 1
      ? Math.sqrt(
          rResults.reduce((s, r) => s + (r - oosExpectancyR) * (r - oosExpectancyR), 0) /
            (oosTrades - 1)
        )
      : 1;
  const oosTStat =
    oosTrades >= 3 && rStd > 1e-6 ? (oosExpectancyR / rStd) * Math.sqrt(oosTrades) : 0;

  const alphaHolm = clamp(0.05 / Math.max(1, effectiveTrials), 0.001, 0.05);
  const blockSize = Math.max(3, Math.round(Math.pow(Math.max(1, oosTrades), 1 / 3)));
  const stratSeed =
    symbol.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 17) +
    (strategy === 'TREND_KALMAN_BREAKOUT' ? 13 : 97);

  const rawBlockBootstrapLowerCiR =
    oosTrades >= 8
      ? computeCircularBlockBootstrapLowerCi(rResults, blockSize, 300, 0.05, stratSeed)
      : -1;
  const bootstrapLowerCiR =
    oosTrades >= 8
      ? computeCircularBlockBootstrapLowerCi(rResults, blockSize, 400, alphaHolm, stratSeed + 101)
      : -1;
  const deflatedSharpeProb = computeDeflatedSharpeProbability(rResults, effectiveTrials);

  const holdoutExpectancyR =
    holdoutTrades > 0 ? holdoutR.reduce((s, r) => s + r, 0) / holdoutTrades : 0;
  const holdoutLowerCiR =
    holdoutTrades >= 12
      ? computeCircularBlockBootstrapLowerCi(
          holdoutR,
          Math.max(2, Math.round(Math.pow(holdoutTrades, 1 / 3))),
          300,
          0.05,
          stratSeed + 505
        )
      : -1;

  // Critério rigoroso de Validação Profunda (Fase 1.6) avaliado individualmente nos trades desta estratégia
  const passedDeepValidation =
    oosTrades >= 200 &&
    bootstrapLowerCiR > 0 &&
    holdoutTrades >= 40 &&
    holdoutLowerCiR > 0 &&
    deflatedSharpeProb >= 0.95;

  let blockReason: string | null = null;
  if (!passedDeepValidation) {
    if (oosTrades < 200) {
      blockReason = `${strategy}: amostra OOS insuficiente (${oosTrades}/200 trades)`;
    } else if (bootstrapLowerCiR <= 0) {
      blockReason = `${strategy}: CI inferior OOS ${bootstrapLowerCiR.toFixed(3)}R <= 0`;
    } else if (holdoutTrades < 40 || holdoutLowerCiR <= 0) {
      blockReason = `${strategy}: Holdout não confirmou vantagem (${holdoutTrades}t, CI ${holdoutLowerCiR.toFixed(3)}R)`;
    } else {
      blockReason = `${strategy}: Deflated Sharpe ${(deflatedSharpeProb * 100).toFixed(0)}% < 95%`;
    }
  }

  return {
    strategy,
    oosTrades,
    oosWinRate: Number(oosWinRate.toFixed(1)),
    oosProfitFactor,
    oosProfitFactorLabel,
    oosExpectancyR: Number(oosExpectancyR.toFixed(3)),
    oosTStat: Number(oosTStat.toFixed(2)),
    oosMaxDrawdownR: Number(maxDdR.toFixed(2)),
    oosNetR: Number(cumR.toFixed(2)),
    bootstrapLowerCiR: Number(bootstrapLowerCiR.toFixed(3)),
    rawBlockBootstrapLowerCiR: Number(rawBlockBootstrapLowerCiR.toFixed(3)),
    deflatedSharpeProb: Number(deflatedSharpeProb.toFixed(3)),
    holdoutTrades,
    holdoutExpectancyR: Number(holdoutExpectancyR.toFixed(3)),
    holdoutLowerCiR: Number(holdoutLowerCiR.toFixed(3)),
    passedDeepValidation,
    blockReason,
  };
}

/**
 * Avalia cada estratégia separadamente pelos próprios trades OOS + Holdout,
 * aprovando apenas a(s) que passaram nos próprios trades (sem usar o regime da última vela).
 */
export function evaluatePerStrategyOosValidation(params: {
  oosTradesByStrategy: Record<OmniV10ExecutableStrategy, OmniV10ClosedTrade[]>;
  holdoutTradesByStrategy: Record<OmniV10ExecutableStrategy, OmniV10ClosedTrade[]>;
  symbol: string;
  numTestedTrials: number;
  candidateProfileCount: number;
}): {
  strategyReports: Record<OmniV10ExecutableStrategy, StrategyOosValidationReport>;
  approvedStrategies: OmniV10ExecutableStrategy[];
  recommendedStrategy: OmniV10ExecutableStrategy | 'WAIT';
  passedDeepValidation: boolean;
  winningReport: StrategyOosValidationReport | null;
} {
  const { oosTradesByStrategy, holdoutTradesByStrategy, symbol, numTestedTrials, candidateProfileCount } = params;
  const effectiveTrials = Math.max(1, numTestedTrials * candidateProfileCount);

  const trendReport = evaluateSingleStrategyOos({
    strategy: 'TREND_KALMAN_BREAKOUT',
    oosTradesList: oosTradesByStrategy.TREND_KALMAN_BREAKOUT,
    holdoutTradesList: holdoutTradesByStrategy.TREND_KALMAN_BREAKOUT,
    symbol,
    effectiveTrials,
  });
  const meanRevReport = evaluateSingleStrategyOos({
    strategy: 'MEAN_REV_KELTNER_OU',
    oosTradesList: oosTradesByStrategy.MEAN_REV_KELTNER_OU,
    holdoutTradesList: holdoutTradesByStrategy.MEAN_REV_KELTNER_OU,
    symbol,
    effectiveTrials,
  });

  const strategyReports: Record<OmniV10ExecutableStrategy, StrategyOosValidationReport> = {
    TREND_KALMAN_BREAKOUT: trendReport,
    MEAN_REV_KELTNER_OU: meanRevReport,
  };

  const approvedReports = [trendReport, meanRevReport]
    .filter((r) => r.passedDeepValidation)
    .sort((a, b) => {
      if (b.bootstrapLowerCiR !== a.bootstrapLowerCiR) return b.bootstrapLowerCiR - a.bootstrapLowerCiR;
      if (b.oosExpectancyR !== a.oosExpectancyR) return b.oosExpectancyR - a.oosExpectancyR;
      return b.oosTrades - a.oosTrades;
    });

  const approvedStrategies = approvedReports.map((r) => r.strategy);
  const winningReport = approvedReports[0] ?? null;

  return {
    strategyReports,
    approvedStrategies,
    recommendedStrategy: winningReport ? winningReport.strategy : 'WAIT',
    passedDeepValidation: winningReport !== null,
    winningReport,
  };
}

/**
 * Fase D: Classificação honesta em 3 estados obrigatórios do Caçador:
 * - APROVADO: passou na validação profunda OOS + Holdout + DSR >= 95%
 * - AMOSTRA_INSUFICIENTE: menos de 200 trades OOS ou menos de 40 trades Holdout em todas as estratégias (ou dados não DERIV_WS)
 * - SEM_VANTAGEM: atingiu amostra mínima (>= 200 OOS e >= 40 Holdout), mas não provou edge estatístico líquido
 */
export function classifyHunterStatus(params: {
  passedDeepValidation: boolean;
  dataSource: OmniV10DataSource;
  candlesAnalyzed: number;
  strategyReports?: Record<string, { oosTrades: number; holdoutTrades: number }>;
}): OmniV10HunterStatus {
  if (params.passedDeepValidation) return 'APROVADO';
  if (params.dataSource !== 'DERIV_WS' || params.candlesAnalyzed < 200 || !params.strategyReports) {
    return 'AMOSTRA_INSUFICIENTE';
  }
  const hasSufficientSample = Object.values(params.strategyReports).some(
    (r) => r.oosTrades >= 200 && r.holdoutTrades >= 40
  );
  return hasSufficientSample ? 'SEM_VANTAGEM' : 'AMOSTRA_INSUFICIENTE';
}

/**
 * 12. VALIDADOR WALK-FORWARD OUT-OF-SAMPLE VERDADEIRO + HOLDOUT + BOOTSTRAP POR BLOCOS (FASE 1.6 + FASES B/C/D)
 * - Separa holdout final intocado (20% finais)
 * - Avalia CADA estratégia (TREND_KALMAN_BREAKOUT e MEAN_REV_KELTNER_OU) separadamente
 *   em folds treino/teste rolantes + holdout 20% intocado, usando o simulador unificado
 * - Aprova APENAS a estratégia que passou nos próprios trades (>= 200 OOS, holdout >= 40, CI > 0, DSR >= 0.95)
 *   sem jamais usar o regime da última vela para decidir aprovação ou estratégia recomendada.
 * - Fase B/C/D: usa spread p75 real (quando medido), valida uniformidade do timeframe,
 *   classifica em AMOSTRA_INSUFICIENTE / SEM_VANTAGEM / APROVADO e corrige múltiplas comparações
 *   por ativos × timeframes × estratégias × perfis.
 */
export function runWalkForwardOosValidation(params: {
  rawCandles: Array<{
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    tickVolume?: number;
  }>;
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  dataSource: OmniV10DataSource;
  /** Número total de ativos testados para correção de múltiplos testes (Holm / DSR). */
  numTestedTrials?: number;
  /** Fase B: timeframe exato das velas fornecidas (padrão M1). */
  timeframe?: OmniV10Timeframe;
  /** Fase D: quantos timeframes entraram na bateria de testes (multiplica hipóteses Holm/DSR). */
  timeframesTestedCount?: number;
  /** Fase C: banco de custos reais medidos (aplica spread p75 e comissão real no backtest/Caçador). */
  realCostStore?: RealCostStore;
}): HunterAssetScanResult {
  const {
    rawCandles,
    spec: rawSpec,
    config,
    dataSource,
    numTestedTrials = 16,
    timeframe = 'M1',
    timeframesTestedCount = 1,
    realCostStore,
  } = params;

  const resolvedCosts = realCostStore
    ? resolveEffectiveAssetSpecWithRealCosts(rawSpec, realCostStore)
    : {
        specWithRealCosts: rawSpec,
        costProfile: {
          spreadSource: 'ESTIMATED' as const,
          effectiveSpreadBps: rawSpec.estimatedSpreadBps,
        },
      };
  const spec = resolvedCosts.specWithRealCosts;

  const deliveredCandles = rawCandles.length;
  const deliveredFromTs = rawCandles.length > 0 ? rawCandles[0].timestamp : null;
  const deliveredToTs = rawCandles.length > 0 ? rawCandles[rawCandles.length - 1].timestamp : null;
  const deliveredSpanDays =
    deliveredFromTs !== null && deliveredToTs !== null && deliveredToTs > deliveredFromTs
      ? Number(((deliveredToTs - deliveredFromTs) / 86_400_000).toFixed(2))
      : 0;

  const candidateProfiles = createInitialV10ShadowVariants(spec.symbol);
  // Fase D: contabiliza ativos × timeframes × estratégias × perfis na correção de múltiplas comparações
  const totalHypothesesTested =
    Math.max(1, numTestedTrials) *
    Math.max(1, timeframesTestedCount) *
    EXECUTABLE_STRATEGIES.length *
    candidateProfiles.length;
  const effectiveNumTrialsForPerStrategy =
    Math.max(1, numTestedTrials) * Math.max(1, timeframesTestedCount) * EXECUTABLE_STRATEGIES.length;

  const enriched = enrichOmniV10Candles(rawCandles, 14, 20, 1.8, timeframe);
  const latest = enriched[enriched.length - 1];
  const currentPrice = latest?.close ?? spec.fallbackBasePrice;

  const makeBlocked = (reason: string): HunterAssetScanResult => ({
    symbol: spec.symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass: spec.assetClass,
    candlesAnalyzed: enriched.length,
    currentPrice,
    hurstExponent: 0.5,
    returnEntropy: 0.5,
    kaufmanEr: 0.5,
    kalmanSlopeNormalized: 0,
    atrPct: 0.001,
    oosTrades: 0,
    oosWinRate: 0,
    oosProfitFactor: null,
    oosProfitFactorLabel: '—',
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
    deliveredCandles,
    deliveredFromTs,
    deliveredToTs,
    deliveredSpanDays,
    totalHypothesesTested,
    spreadSource: resolvedCosts.costProfile.spreadSource,
    effectiveSpreadBps: resolvedCosts.costProfile.effectiveSpreadBps,
    recommendedStrategy: 'WAIT',
    approvedStrategies: [],
    recommendedMultiplier: spec.defaultMultiplier,
    blockReason: reason,
    dataSource,
    scannedAt: Date.now(),
  });

  // Fase 0.1: dados simulados são bloqueados de imediato
  if (dataSource !== 'DERIV_WS') {
    return makeBlocked('Dados simulados (FALLBACK_SIM) — validação desativada até reconexão à Deriv');
  }

  if (enriched.length < 60) {
    return makeBlocked(`Histórico insuficiente (< 60 velas ${timeframe})`);
  }

  // Fase B: impede validação em velas com timeframes misturados
  const uniformCheck = assertUniformTimeframeCandles(enriched, timeframe);
  if (!uniformCheck.valid) {
    return makeBlocked(uniformCheck.reason ?? `Mistura de timeframes detectada em ${timeframe}`);
  }

  // Separação estrutural: 80% Walk-Forward (folds treino/teste rolantes) + 20% Holdout final intocado
  const holdoutSplit = Math.floor(enriched.length * 0.8);

  // Pré-computa Hurst e Entropia uma única vez na mesma janela de 121 velas usada pelo replay (acelera sem alterar resultados)
  const closesAll = enriched.map((c) => c.close);
  const preStart = holdoutSplit >= 320 ? 60 : Math.max(30, Math.floor(enriched.length * 0.35));
  const preHurst = new Map<number, number>();
  const preEntropy = new Map<number, number>();
  for (let i = preStart; i < enriched.length; i += 1) {
    const sliceCloses = closesAll.slice(Math.max(0, i - 120), i + 1);
    preHurst.set(i, computeHurstExponent(sliceCloses));
    preEntropy.set(i, computeReturnEntropy(sliceCloses, 64));
  }

  const oosTradesByStrategy: Record<OmniV10ExecutableStrategy, OmniV10ClosedTrade[]> = {
    TREND_KALMAN_BREAKOUT: [],
    MEAN_REV_KELTNER_OU: [],
  };
  const holdoutTradesByStrategy: Record<OmniV10ExecutableStrategy, OmniV10ClosedTrade[]> = {
    TREND_KALMAN_BREAKOUT: [],
    MEAN_REV_KELTNER_OU: [],
  };
  const collectedBlockDiagnostics: BacktestBlockDiagnostics[] = [];
  const simBaseConfig = toUnitStakeSimulationConfig(config);

  let walkForwardFolds = 0;

  for (const strategy of EXECUTABLE_STRATEGIES) {
    let selectedBestConfig: OmniV10RiskConfig = simBaseConfig;

    if (holdoutSplit >= 320) {
      const numFolds = Math.min(4, Math.max(2, Math.floor(holdoutSplit / 600)));
      const foldSpan = Math.floor((holdoutSplit - 60) / (numFolds + 1));
      walkForwardFolds = numFolds;

      for (let f = 0; f < numFolds; f += 1) {
        const trainStart = 60 + f * foldSpan;
        const trainEnd = trainStart + foldSpan;
        const testEnd = f === numFolds - 1 ? holdoutSplit : Math.min(holdoutSplit, trainEnd + foldSpan);

        let bestCfg: OmniV10RiskConfig = simBaseConfig;
        let bestTrainExp = -Infinity;
        for (const prof of candidateProfiles) {
          const profCfg: OmniV10RiskConfig = { ...simBaseConfig, ...prof.overrides };
          const trainRun = runUnifiedStrategyReplay({
            candles: enriched,
            spec,
            config: profCfg,
            dataSource,
            startIndex: trainStart,
            endIndex: trainEnd,
            idPrefix: `wf-tr-${strategy}-${f}-${prof.id}`,
            allowedStrategy: strategy,
            precomputedHurst: preHurst,
            precomputedEntropy: preEntropy,
          });
          const trainExp =
            trainRun.closedTrades.length > 0
              ? trainRun.closedTrades.reduce((s, t) => s + t.rMultiple, 0) / trainRun.closedTrades.length
              : -0.01;
          if (trainExp > bestTrainExp) {
            bestTrainExp = trainExp;
            bestCfg = profCfg;
          }
        }
        selectedBestConfig = bestCfg;

        const testRun = runUnifiedStrategyReplay({
          candles: enriched,
          spec,
          config: bestCfg,
          dataSource,
          startIndex: trainEnd,
          endIndex: testEnd,
          idPrefix: `wf-te-${strategy}-${f}`,
          allowedStrategy: strategy,
          precomputedHurst: preHurst,
          precomputedEntropy: preEntropy,
        });
        oosTradesByStrategy[strategy].push(...testRun.closedTrades);
        collectedBlockDiagnostics.push(testRun.blockDiagnostics);
      }

      if (enriched.length - holdoutSplit >= 40) {
        const holdoutRun = runUnifiedStrategyReplay({
          candles: enriched,
          spec,
          config: selectedBestConfig,
          dataSource,
          startIndex: holdoutSplit,
          endIndex: enriched.length,
          idPrefix: `holdout-${strategy}`,
          allowedStrategy: strategy,
          precomputedHurst: preHurst,
          precomputedEntropy: preEntropy,
        });
        holdoutTradesByStrategy[strategy].push(...holdoutRun.closedTrades);
        collectedBlockDiagnostics.push(holdoutRun.blockDiagnostics);
      }
    } else {
      walkForwardFolds = 1;
      const oosStart = Math.max(30, Math.floor(enriched.length * 0.35));
      const singleRun = runUnifiedStrategyReplay({
        candles: enriched,
        spec,
        config: simBaseConfig,
        dataSource,
        startIndex: oosStart,
        endIndex: enriched.length,
        idPrefix: `oos-quick-${strategy}`,
        allowedStrategy: strategy,
        precomputedHurst: preHurst,
        precomputedEntropy: preEntropy,
      });
      oosTradesByStrategy[strategy].push(...singleRun.closedTrades);
      collectedBlockDiagnostics.push(singleRun.blockDiagnostics);
    }
  }

  const backtestBlocks = mergeBacktestBlockDiagnostics(collectedBlockDiagnostics);

  // Avaliação estritamente separada por estratégia (sem jamais usar o regime da última vela)
  const perStrategyEval = evaluatePerStrategyOosValidation({
    oosTradesByStrategy,
    holdoutTradesByStrategy,
    symbol: spec.symbol,
    numTestedTrials: effectiveNumTrialsForPerStrategy,
    candidateProfileCount: candidateProfiles.length,
  });

  const {
    strategyReports,
    approvedStrategies,
    recommendedStrategy,
    passedDeepValidation,
    winningReport,
  } = perStrategyEval;

  // Quando alguma estratégia passa, reporta os números exatos da estratégia vencedora;
  // caso contrário, exibe o consolidado informativo marcando passedDeepValidation = false e recommendedStrategy = 'WAIT'.
  const summaryReport: StrategyOosValidationReport = (() => {
    if (winningReport) return winningReport;
    const allOos = [
      ...oosTradesByStrategy.TREND_KALMAN_BREAKOUT,
      ...oosTradesByStrategy.MEAN_REV_KELTNER_OU,
    ];
    const allHoldout = [
      ...holdoutTradesByStrategy.TREND_KALMAN_BREAKOUT,
      ...holdoutTradesByStrategy.MEAN_REV_KELTNER_OU,
    ];
    const combined = evaluateSingleStrategyOos({
      strategy: 'TREND_KALMAN_BREAKOUT',
      oosTradesList: allOos,
      holdoutTradesList: allHoldout,
      symbol: spec.symbol,
      effectiveTrials: totalHypothesesTested,
    });
    const bestNonPassing =
      strategyReports.TREND_KALMAN_BREAKOUT.oosTrades >= strategyReports.MEAN_REV_KELTNER_OU.oosTrades
        ? strategyReports.TREND_KALMAN_BREAKOUT
        : strategyReports.MEAN_REV_KELTNER_OU;
    return {
      ...combined,
      passedDeepValidation: false,
      blockReason: bestNonPassing.blockReason,
    };
  })();

  const latestTelemetry = computeOmniV10Telemetry(enriched.slice(-256), [], spec, config);

  const sampleConfidence = clamp(summaryReport.oosTrades / 200, 0, 1);
  const statScore =
    summaryReport.oosTrades >= 20
      ? clamp(summaryReport.bootstrapLowerCiR * 120, -30, 45) + summaryReport.deflatedSharpeProb * 35
      : 0;
  const compositeScore = Math.round(
    clamp(statScore * sampleConfidence + (passedDeepValidation ? 20 : 0), 0, 100)
  );

  let verdict: OmniV10HunterVerdict = 'OBSERVAR';
  let blockReason: string | null = null;

  // Aprovação profunda depende EXCLUSIVAMENTE dos trades OOS+Holdout da estratégia aprovada (nunca da última vela)
  if (passedDeepValidation && compositeScore >= 72) {
    verdict = 'ELITE';
  } else if (passedDeepValidation) {
    verdict = 'APROVADO';
  } else if (latestTelemetry.returnEntropy >= config.entropyMaxThreshold) {
    verdict = 'BLOQUEADO';
    blockReason = `Entropia ${(latestTelemetry.returnEntropy * 100).toFixed(1)}% (ruído elevado)`;
  } else if (latestTelemetry.spreadBlocked) {
    verdict = 'BLOQUEADO';
    blockReason = 'Spread alto em relação ao ATR atual';
  } else if (summaryReport.oosTrades >= 20 && summaryReport.oosExpectancyR < 0) {
    verdict = 'BLOQUEADO';
    blockReason = `Expectância líquida OOS negativa (${summaryReport.oosExpectancyR.toFixed(2)}R em ${summaryReport.oosTrades} trades)`;
  } else {
    verdict = 'OBSERVAR';
    const topBlock = backtestBlocks.topReasons[0];
    const baseBlockReason =
      summaryReport.blockReason ??
      'Nenhuma estratégia atingiu aprovação individual (>= 200 trades OOS, Holdout >= 40, CI > 0, DSR >= 95%)';
    if (summaryReport.oosTrades === 0 && topBlock) {
      const executionVetoes: string[] = [];
      if (backtestBlocks.byCategory.CUSTO > 0 && topBlock.category !== 'CUSTO') {
        executionVetoes.push(`CUSTO (${backtestBlocks.byCategory.CUSTO}x)`);
      }
      if (backtestBlocks.byCategory.STOP_CLAMP > 0 && topBlock.category !== 'STOP_CLAMP') {
        executionVetoes.push(`STOP_CLAMP (${backtestBlocks.byCategory.STOP_CLAMP}x)`);
      }
      const vetoSuffix =
        executionVetoes.length > 0 ? ` · Sinais vetados: ${executionVetoes.join(', ')}` : '';
      blockReason = `${baseBlockReason} · Principal bloqueio: ${topBlock.category} (${topBlock.count}x) — ${topBlock.reason}${vetoSuffix}`;
    } else {
      blockReason = baseBlockReason;
    }
  }

  const recommendedMultiplier = selectOptimalMultiplier(
    spec,
    currentPrice,
    latestTelemetry.atr * config.atrStopMult,
    0
  );

  const hunterStatus = classifyHunterStatus({
    passedDeepValidation,
    dataSource,
    candlesAnalyzed: enriched.length,
    strategyReports,
  });

  return {
    symbol: spec.symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass: spec.assetClass,
    candlesAnalyzed: enriched.length,
    currentPrice,
    hurstExponent: Number(latestTelemetry.hurstExponent.toFixed(3)),
    returnEntropy: Number(latestTelemetry.returnEntropy.toFixed(3)),
    kaufmanEr: Number(latestTelemetry.kaufmanEr.toFixed(3)),
    kalmanSlopeNormalized: Number(latestTelemetry.kalmanSlopeNormalized.toFixed(2)),
    atrPct: latestTelemetry.atrPct,
    oosTrades: summaryReport.oosTrades,
    oosWinRate: summaryReport.oosWinRate,
    oosProfitFactor: summaryReport.oosProfitFactor,
    oosProfitFactorLabel: summaryReport.oosProfitFactorLabel,
    oosExpectancyR: summaryReport.oosExpectancyR,
    oosTStat: summaryReport.oosTStat,
    oosMaxDrawdownR: summaryReport.oosMaxDrawdownR,
    oosNetR: summaryReport.oosNetR,
    bootstrapLowerCiR: summaryReport.bootstrapLowerCiR,
    rawBlockBootstrapLowerCiR: summaryReport.rawBlockBootstrapLowerCiR,
    deflatedSharpeProb: summaryReport.deflatedSharpeProb,
    walkForwardFolds,
    holdoutTrades: summaryReport.holdoutTrades,
    holdoutExpectancyR: summaryReport.holdoutExpectancyR,
    holdoutLowerCiR: summaryReport.holdoutLowerCiR,
    passedDeepValidation,
    compositeScore,
    verdict,
    hunterStatus,
    timeframe,
    deliveredCandles,
    deliveredFromTs,
    deliveredToTs,
    deliveredSpanDays,
    totalHypothesesTested,
    spreadSource: resolvedCosts.costProfile.spreadSource,
    effectiveSpreadBps: resolvedCosts.costProfile.effectiveSpreadBps,
    recommendedStrategy,
    strategyReports,
    approvedStrategies,
    recommendedMultiplier,
    blockReason,
    backtestBlocks,
    dataSource,
    scannedAt: Date.now(),
  };
}

/** 13. MODELOS COMPETITIVOS DA ARENA SHADOW (USANDO O MESMO SIMULADOR UNIFICADO) */
export function createInitialV10ShadowVariants(symbol = '1HZ25V'): OmniV10ShadowVariant[] {
  return [
    {
      id: 'KALMAN_ALPHA',
      name: 'Kalman Alpha v10 (Balanceado)',
      description: 'Multi-Regime equilibrado: Hurst Anis-Lloyd + Kalman Breakout + Keltner OU com Break-Even.',
      symbol,
      overrides: {
        erTrendThreshold: 0.48,
        erRangeThreshold: 0.3,
        atrStopMult: 1.35,
        atrTakeProfitMult: 2.05,
        trailingAtrMult: 0.85,
        entropyMaxThreshold: 0.97,
      },
      openPosition: null,
      closedTrades: [],
      lastEntryBarTs: 0,
      warmupTradesCount: 0,
      liveTradesCount: 0,
      netPnlUsd: 0,
      winRate: 0,
      profitFactor: null,
      profitFactorLabel: '—',
      expectancyR: 0,
      maxDrawdownUsd: 0,
      peakPnlUsd: 0,
    },
    {
      id: 'TREND_SURFER',
      name: 'Hurst Trend Surfer',
      description: 'Especialista em tendências persistentes com alvo longo 2.6x ATR e trailing amplo.',
      symbol,
      overrides: {
        erTrendThreshold: 0.44,
        erRangeThreshold: 0.25,
        atrStopMult: 1.45,
        atrTakeProfitMult: 2.6,
        trailingAtrMult: 1.1,
        entropyMaxThreshold: 0.975,
      },
      openPosition: null,
      closedTrades: [],
      lastEntryBarTs: 0,
      warmupTradesCount: 0,
      liveTradesCount: 0,
      netPnlUsd: 0,
      winRate: 0,
      profitFactor: null,
      profitFactorLabel: '—',
      expectancyR: 0,
      maxDrawdownUsd: 0,
      peakPnlUsd: 0,
    },
    {
      id: 'MEAN_SNIPER',
      name: 'Keltner OU Sniper',
      description: 'Focado em reversão à média com stops curtos e realização na EMA/VWAP.',
      symbol,
      overrides: {
        erTrendThreshold: 0.56,
        erRangeThreshold: 0.34,
        atrStopMult: 1.15,
        atrTakeProfitMult: 1.75,
        trailingAtrMult: 0.7,
        entropyMaxThreshold: 0.965,
      },
      openPosition: null,
      closedTrades: [],
      lastEntryBarTs: 0,
      warmupTradesCount: 0,
      liveTradesCount: 0,
      netPnlUsd: 0,
      winRate: 0,
      profitFactor: null,
      profitFactorLabel: '—',
      expectancyR: 0,
      maxDrawdownUsd: 0,
      peakPnlUsd: 0,
    },
  ];
}

export function recomputeShadowVariantMetrics(variant: OmniV10ShadowVariant): OmniV10ShadowVariant {
  // Fase 0.1: somente trades em DERIV_WS contam nas métricas da Arena
  const trades = variant.closedTrades.filter((t) => t.dataSource === 'DERIV_WS');
  if (trades.length === 0) {
    return {
      ...variant,
      netPnlUsd: 0,
      winRate: 0,
      profitFactor: null,
      profitFactorLabel: '—',
      expectancyR: 0,
      maxDrawdownUsd: 0,
      peakPnlUsd: 0,
    };
  }

  const chronological = [...trades].reverse();
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let sumR = 0;
  let cumPnl = 0;
  let peakPnl = 0;
  let maxDd = 0;

  for (const t of chronological) {
    // Fase 1.2: vitória estritamente pnlUsd > 0
    if (t.pnlUsd > 0) {
      wins += 1;
      grossWin += t.pnlUsd;
    } else if (t.pnlUsd < 0) {
      grossLoss += Math.abs(t.pnlUsd);
    }
    sumR += t.rMultiple;
    cumPnl += t.pnlUsd;
    if (cumPnl > peakPnl) peakPnl = cumPnl;
    const dd = peakPnl - cumPnl;
    if (dd > maxDd) maxDd = dd;
  }

  const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : null;

  return {
    ...variant,
    netPnlUsd: Number(cumPnl.toFixed(2)),
    winRate: Number(((wins / trades.length) * 100).toFixed(1)),
    profitFactor,
    profitFactorLabel: formatProfitFactorLabel(profitFactor, trades.length, grossWin),
    expectancyR: Number((sumR / trades.length).toFixed(3)),
    maxDrawdownUsd: Number(maxDd.toFixed(2)),
    peakPnlUsd: Number(peakPnl.toFixed(2)),
  };
}

/**
 * Pré-aquecimento da Arena Shadow usando EXATAMENTE o mesmo simulador unificado (`runUnifiedStrategyReplay`).
 */
export function warmStartShadowVariants(params: {
  candles: OmniV10Candle[];
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  dataSource?: OmniV10DataSource;
  timeframe?: OmniV10Timeframe;
}): OmniV10ShadowVariant[] {
  const { candles, spec, config, dataSource = 'DERIV_WS', timeframe } = params;
  const baseVariants = createInitialV10ShadowVariants(spec.symbol);
  if (dataSource !== 'DERIV_WS' || candles.length < 45) return baseVariants;
  if (timeframe && !assertUniformTimeframeCandles(candles, timeframe).valid) {
    return baseVariants;
  }

  const startIdx = Math.max(24, Math.floor(candles.length * 0.35));
  const closes = candles.map((c) => c.close);
  const barHurst = new Map<number, number>();
  const barEntropy = new Map<number, number>();
  for (let i = startIdx; i < candles.length; i += 1) {
    const slice = closes.slice(Math.max(0, i - 255), i + 1);
    barHurst.set(i, computeHurstExponent(slice));
    barEntropy.set(i, computeReturnEntropy(slice, 64));
  }

  return baseVariants.map((variant) => {
    const vCfg: OmniV10RiskConfig = toUnitStakeSimulationConfig({ ...config, ...variant.overrides });
    const run = runUnifiedStrategyReplay({
      candles,
      spec,
      config: vCfg,
      dataSource,
      startIndex: startIdx,
      idPrefix: `sh-warm-${variant.id}`,
      precomputedHurst: barHurst,
      precomputedEntropy: barEntropy,
    });

    // `closedTrades` na Arena fica do mais recente para o mais antigo
    const newestFirst = [...run.closedTrades].reverse().slice(0, 80);

    return recomputeShadowVariantMetrics({
      ...variant,
      openPosition: run.openPosition,
      closedTrades: newestFirst,
      lastEntryBarTs: run.lastEntryBarTs,
      warmupTradesCount: run.closedTrades.length,
      liveTradesCount: 0,
    });
  });
}

/**
 * Avaliação ao vivo de uma variante da Arena Shadow no fechamento de barra.
 * Usa stake unitário (`toUnitStakeSimulationConfig`), independente de `config.stakeMode`,
 * garantindo paridade exata entre FIXED_STAKE e BAYESIAN_KELLY na Arena Shadow.
 */
export function evaluateShadowVariantOnClosedBar(params: {
  variant: OmniV10ShadowVariant;
  closedBars: OmniV10Candle[];
  recentTicks: OmniV10Tick[];
  spec: OmniV10AssetSpec;
  config: OmniV10RiskConfig;
  currentBid: number;
  currentAsk: number;
  bucketTs: number;
  timeframe: OmniV10Timeframe;
  openedAt?: number;
  sharedStructural?: {
    hurstExponent: number;
    hurstSampleLength: number;
    returnEntropy: number;
  };
}): OmniV10ShadowVariant {
  const {
    variant,
    closedBars,
    recentTicks,
    spec,
    config,
    currentBid,
    currentAsk,
    bucketTs,
    timeframe,
    openedAt = bucketTs,
    sharedStructural,
  } = params;

  if (variant.openPosition || variant.lastEntryBarTs === bucketTs) return variant;

  const vSimCfg = toUnitStakeSimulationConfig({ ...config, ...variant.overrides });
  const vTel = computeOmniV10Telemetry(closedBars, recentTicks, spec, vSimCfg, sharedStructural);
  const vDec = evaluateOmniV10Signal({
    candles: closedBars,
    telemetry: vTel,
    spec,
    config: vSimCfg,
    kelly: NEUTRAL_SIM_KELLY_SNAPSHOT,
    currentBid,
    currentAsk,
    timeframe,
  });
  if (vDec.action === 'HOLD') return variant;

  const shadowPos = openUnifiedSimulatedPosition({
    id: `sh-${variant.id}-${openedAt}`,
    decision: vDec,
    spec,
    config: vSimCfg,
    openedAt,
    dataSource: 'DERIV_WS',
    telemetry: vTel,
  });
  return { ...variant, openPosition: shadowPos, lastEntryBarTs: bucketTs };
}

/** Gerador determinístico de velas sintéticas offline (sem Date.now; NUNCA usado para sinais, ordens, Kelly ou OOS). */
export function generateFallbackSeedCandles(
  spec: OmniV10AssetSpec,
  count = 160,
  options?: { seedOffset?: number; baseTimestampMs?: number; timeframe?: OmniV10Timeframe }
): Array<{ timestamp: number; open: number; high: number; low: number; close: number; tickVolume: number }> {
  const seedOffset = options?.seedOffset ?? 0;
  const timeframe: OmniV10Timeframe = options?.timeframe ?? 'M1';
  const stepMs = getTimeframeBarDurationMs(timeframe);
  const volScale = Math.sqrt(OMNI_V10_TIMEFRAME_SECONDS[timeframe] / 60);
  const barVolPct = spec.fallbackBarVolPct * volScale;
  const rng = createSeededRng(
    spec.symbol.split('').reduce((acc, ch) => acc * 37 + ch.charCodeAt(0), 101) +
      seedOffset +
      OMNI_V10_TIMEFRAME_SECONDS[timeframe]
  );
  const anchorSlot =
    options?.baseTimestampMs !== undefined
      ? Math.floor(options.baseTimestampMs / stepMs) * stepMs
      : Date.UTC(2026, 0, 1, 0, 0, 0) + count * stepMs;
  const out: Array<{ timestamp: number; open: number; high: number; low: number; close: number; tickVolume: number }> = [];

  let price = spec.fallbackBasePrice;
  for (let i = 0; i < count; i += 1) {
    const u1 = Math.max(1e-6, rng());
    const u2 = rng();
    const gauss = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const open = price;
    const close = Math.max(spec.pipSize * 10, open * (1 + gauss * barVolPct));
    const wickSpread = Math.abs(open * barVolPct * (0.4 + rng() * 0.6));
    const high = Math.max(open, close) + wickSpread * rng();
    const low = Math.max(spec.pipSize * 5, Math.min(open, close) - wickSpread * rng());
    const ts = anchorSlot - (count - 1 - i) * stepMs;
    out.push({
      timestamp: ts,
      open: Number(open.toFixed(spec.decimals)),
      high: Number(high.toFixed(spec.decimals)),
      low: Number(low.toFixed(spec.decimals)),
      close: Number(close.toFixed(spec.decimals)),
      tickVolume: Math.round(14 + rng() * 32),
    });
    price = close;
  }
  return out;
}
