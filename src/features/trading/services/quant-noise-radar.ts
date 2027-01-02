// src/features/trading/services/quant-noise-radar.ts
import type { CandleData, DurationUnit, Operation, TickData } from '@/lib/types';
import type {
  BrokerContractCapabilities,
  MicrostructureSnapshot,
} from './quant-strike-orchestrator';
import { computeMicrostructure } from './quant-strike-orchestrator';

export type NoiseOpportunityType =
  | 'NOISE_MEAN_REVERT'
  | 'NOISE_BREAKOUT'
  | 'NOISE_SQUEEZE'
  | 'PURE_RANDOM_WALK';

export type NoiseFilterMode =
  | 'balanced'
  | 'noise_reversion'
  | 'breakout_only'
  | 'strict_anti_random';

export type MultiContractSpacingMode =
  | 'free'
  | 'ladder_horizons'
  | 'price_step'
  | 'hedge_allowed';

export interface NoiseRadarAssetSnapshot {
  symbol: string;
  label: string;
  category: string;
  lastPrice: number | null;
  tickCount: number;
  candleCount: number;
  /** Expoente de Hurst estimado (<0.45 reversão no ruído, >0.55 persistência, ~0.50 passeio aleatório) */
  hurstExponent: number;
  /** Lo-MacKinlay Variance Ratio VR(4) */
  varianceRatio4: number;
  /** Autocorrelação lag-1 dos retornos [-1..1] */
  autocorrLag1: number;
  /** Z-score do teste de corridas de Wald-Wolfowitz */
  runsZ: number;
  /** Z-score robusto baseado em Mediana/MAD (imune a outliers isolados) */
  madZ: number;
  /** Entropia de Shannon dos sinais de retorno [0..1] */
  signEntropy: number;
  /** Signal-to-Noise Ratio [0..1] */
  snr: number;
  /** ATR aproximado em basis points */
  atrBps: number;
  /** RSI(14) */
  rsi14: number;
  /** Kaufman ER */
  kaufmanER: number;
  /** Classificação estatística da oportunidade dentro do ruído */
  opportunityType: NoiseOpportunityType;
  opportunityLabel: string;
  /** Direção estatística sugerida */
  recommendedDirection: 'rise' | 'fall' | 'neutral';
  /** Horizonte ótimo sugerido para micro-contrato */
  recommendedDuration: number;
  recommendedDurationUnit: DurationUnit;
  horizonLabel: string;
  /** Score composto de oportunidade estatística no ruído (0..100) */
  noiseEdgeScore: number;
  /** Payout ao vivo se já cotado na Deriv */
  livePayoutPct: number | null;
  /** Explicação estatística concisa */
  rationale: string;
  /** Últimos 24 pontos normalizados para mini-sparkline */
  sparkline: number[];
  /** Microestrutura completa */
  micro: MicrostructureSnapshot;
}

export interface MultiAssetMonitorConfig {
  /** Quantos ativos do topo do ranking monitorar simultaneamente em tempo real (1..8) */
  topN: number;
  /** Se true, atualiza automaticamente os ativos monitorados para o Top-N do ranking */
  autoSelectTopRanked: boolean;
  /** Se true, permite Auto-Arena/Piloto disparar ordens nos ativos monitorados do Radar (além do gráfico ativo) */
  autoTradeMonitoredAssets: boolean;
  /** Ativos fixados manualmente pelo usuário */
  pinnedSymbols: string[];
  /** Filtro estatístico de oportunidades no ruído */
  noiseFilterMode: NoiseFilterMode;
  /** Score mínimo estatístico de ruído para destacar/operar (45..90) */
  minNoiseEdgeScore: number;
  /** Intervalo de re-ranqueamento automático em segundos (15..120) */
  autoRescanSec: number;
}

export const DEFAULT_MULTI_ASSET_MONITOR_CONFIG: MultiAssetMonitorConfig = {
  topN: 4,
  autoSelectTopRanked: true,
  autoTradeMonitoredAssets: false,
  pinnedSymbols: [],
  noiseFilterMode: 'balanced',
  minNoiseEdgeScore: 62,
  autoRescanSec: 45,
};

export const QUANT_RADAR_UNIVERSE: Array<{
  symbol: string;
  label: string;
  category: string;
}> = [
  { symbol: '1HZ10V', label: 'Volatility 10 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ25V', label: 'Volatility 25 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ50V', label: 'Volatility 50 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ75V', label: 'Volatility 75 (1s)', category: 'Sintéticos' },
  { symbol: '1HZ100V', label: 'Volatility 100 (1s)', category: 'Sintéticos' },
  { symbol: 'R_25', label: 'Volatility 25', category: 'Sintéticos' },
  { symbol: 'R_50', label: 'Volatility 50', category: 'Sintéticos' },
  { symbol: 'R_75', label: 'Volatility 75', category: 'Sintéticos' },
  { symbol: 'R_100', label: 'Volatility 100', category: 'Sintéticos' },
  { symbol: 'frxEURUSD', label: 'EUR/USD', category: 'Forex' },
  { symbol: 'frxGBPUSD', label: 'GBP/USD', category: 'Forex' },
  { symbol: 'frxUSDJPY', label: 'USD/JPY', category: 'Forex' },
  { symbol: 'frxXAUUSD', label: 'Ouro (XAU/USD)', category: 'Metais' },
  { symbol: 'cryBTCUSD', label: 'BTC/USD', category: 'Cripto' },
  { symbol: 'cryETHUSD', label: 'ETH/USD', category: 'Cripto' },
];

export const NOISE_FILTER_LABELS: Record<NoiseFilterMode, string> = {
  balanced: 'Balanceado (Reversão + Rompimento)',
  noise_reversion: 'Caçador de Reversão no Ruído (H < 0.46)',
  breakout_only: 'Rompimento Acima do Ruído (H > 0.54)',
  strict_anti_random: 'Anti-Ruído Estrito (Bloqueia H ≈ 0.50)',
};

export const MULTI_CONTRACT_SPACING_LABELS: Record<MultiContractSpacingMode, string> = {
  free: 'Livre (até o teto por ativo)',
  ladder_horizons: 'Escada de Durações (diversifica vencimentos)',
  price_step: 'Escalonamento por Preço (exige melhor ponto)',
  hedge_allowed: 'Hedge Estatístico (permite CALL + PUT)',
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/**
 * Estima o Expoente de Hurst via R/S simplificado combinado com Variance Ratio VR(4).
 * Robusto para séries curtas de micro-ticks (30–240 pontos) e velas 1m.
 */
export function estimateHurstExponent(prices: number[], varianceRatio4: number): number {
  if (prices.length < 16) return 0.5;
  const returns: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    if (prices[i - 1] > 0 && prices[i] > 0) {
      returns.push(Math.log(prices[i] / prices[i - 1]));
    }
  }
  const n = returns.length;
  if (n < 12) return 0.5;

  const mean = returns.reduce((a, b) => a + b, 0) / n;
  let cumDev = 0;
  let maxDev = -Infinity;
  let minDev = Infinity;
  let sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = returns[i] - mean;
    cumDev += d;
    if (cumDev > maxDev) maxDev = cumDev;
    if (cumDev < minDev) minDev = cumDev;
    sumSq += d * d;
  }
  const range = maxDev - minDev;
  const std = Math.sqrt(sumSq / n);
  let hRs = 0.5;
  if (std > 1e-12 && range > 0) {
    const rs = range / std;
    hRs = Math.log(rs) / Math.log(n);
  }
  // Relação teórica aproximada: VR(4) ≈ 4^(2H - 1) => H_vr ≈ 0.5 + log(VR(4)) / (2 * log(4))
  const safeVr = clamp(varianceRatio4, 0.25, 2.8);
  const hVr = 0.5 + Math.log(safeVr) / (2 * Math.log(4));

  // Combinação ponderada para baixa variância em amostras curtas
  return clamp(0.45 * clamp(hRs, 0.15, 0.85) + 0.55 * clamp(hVr, 0.15, 0.85), 0.15, 0.85);
}

/**
 * Autocorrelação lag-1 dos retornos (mede reversão imediata vs continuidade tick-a-tick).
 */
export function computeLag1Autocorrelation(prices: number[]): number {
  if (prices.length < 10) return 0;
  const rets: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    rets.push(prices[i] - prices[i - 1]);
  }
  const n = rets.length;
  const mean = rets.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    const d = rets[i] - mean;
    den += d * d;
    if (i > 0) {
      num += d * (rets[i - 1] - mean);
    }
  }
  if (den <= 1e-12) return 0;
  return clamp(num / den, -1, 1);
}

/**
 * Teste de Corridas de Wald-Wolfowitz (Runs Test) sobre o sinal dos retornos.
 * Z < -1.5 indica agrupamento (sequência persistente); Z > +1.5 indica zigue-zague/reversão rápida.
 */
export function computeRunsTestZ(prices: number[]): number {
  const signs: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1];
    if (diff > 0) signs.push(1);
    else if (diff < 0) signs.push(-1);
  }
  const n = signs.length;
  if (n < 10) return 0;

  let nPos = 0;
  let nNeg = 0;
  let runs = 1;
  for (let i = 0; i < n; i++) {
    if (signs[i] > 0) nPos++;
    else nNeg++;
    if (i > 0 && signs[i] !== signs[i - 1]) runs++;
  }
  if (nPos === 0 || nNeg === 0) return 0;

  const expectedRuns = (2 * nPos * nNeg) / n + 1;
  const variance =
    (2 * nPos * nNeg * (2 * nPos * nNeg - n)) / (n * n * Math.max(1, n - 1));
  if (variance <= 1e-9) return 0;
  return clamp((runs - expectedRuns) / Math.sqrt(variance), -5, 5);
}

/**
 * Z-Score robusto via Mediana e MAD (Median Absolute Deviation).
 * Detecta deslocamentos extremos dentro do ruído sem ser distorcido por 1 spike isolado.
 */
export function computeRobustMadZ(prices: number[], window = 28): number {
  if (prices.length < 8) return 0;
  const slice = prices.slice(-Math.min(window, prices.length));
  const med = median(slice);
  const absDevs = slice.map((p) => Math.abs(p - med));
  const mad = median(absDevs);
  const last = slice[slice.length - 1];
  const scale = mad * 1.4826;
  if (scale <= 1e-9) {
    // Fallback para desvio padrão da janela se a mediana tiver muitos empates
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const std = Math.sqrt(
      slice.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / slice.length
    );
    return std > 1e-9 ? clamp((last - mean) / std, -6, 6) : 0;
  }
  return clamp((last - med) / scale, -6, 6);
}

/**
 * Entropia de Shannon normalizada [0..1] dos sinais de movimento (+ / -).
 * Próximo de 1 = equilíbrio 50/50 (ruído simétrico); menor = assimetria direcional.
 */
export function computeSignEntropy(prices: number[]): number {
  let pos = 0;
  let neg = 0;
  for (let i = 1; i < prices.length; i++) {
    const d = prices[i] - prices[i - 1];
    if (d > 0) pos++;
    else if (d < 0) neg++;
  }
  const total = pos + neg;
  if (total < 6) return 1;
  const pPos = pos / total;
  const pNeg = neg / total;
  let h = 0;
  if (pPos > 0) h -= pPos * Math.log2(pPos);
  if (pNeg > 0) h -= pNeg * Math.log2(pNeg);
  return clamp(h, 0, 1);
}

/**
 * Avalia um ativo em tempo real com inteligência estatística voltada a oportunidades no ruído.
 */
export function analyzeNoiseOpportunity(params: {
  symbol: string;
  label: string;
  category: string;
  ticks: TickData[];
  candles: CandleData[];
  livePayoutPct?: number | null;
  filterMode?: NoiseFilterMode;
}): NoiseRadarAssetSnapshot {
  const {
    symbol,
    label,
    category,
    ticks,
    candles,
    livePayoutPct = null,
    filterMode = 'balanced',
  } = params;

  const micro = computeMicrostructure(ticks, candles);
  const priceSeries =
    ticks.length >= 16
      ? ticks.slice(-90).map((t) => t.price)
      : candles.slice(-60).map((c) => c.close);

  const lastPrice =
    priceSeries.length > 0 ? priceSeries[priceSeries.length - 1] : null;

  const hurstExponent = estimateHurstExponent(priceSeries, micro.varianceRatio4);
  const autocorrLag1 = computeLag1Autocorrelation(priceSeries);
  const runsZ = computeRunsTestZ(priceSeries);
  const madZ = computeRobustMadZ(priceSeries, 28);
  const signEntropy = computeSignEntropy(priceSeries.slice(-30));

  // Signal-to-Noise Ratio (Eficiência líquida na janela recente de 20 passos)
  const snrSlice = priceSeries.slice(-21);
  let netMove = 0;
  let pathLength = 0;
  if (snrSlice.length >= 2) {
    netMove = Math.abs(snrSlice[snrSlice.length - 1] - snrSlice[0]);
    for (let i = 1; i < snrSlice.length; i++) {
      pathLength += Math.abs(snrSlice[i] - snrSlice[i - 1]);
    }
  }
  const snr = pathLength > 1e-12 ? clamp(netMove / pathLength, 0, 1) : 0;

  // Classificação estatística de oportunidade dentro do ruído
  const absMadZ = Math.abs(madZ);
  const isAntiPersistent =
    hurstExponent <= 0.45 || micro.varianceRatio4 <= 0.86 || autocorrLag1 <= -0.16;
  const isPersistent =
    hurstExponent >= 0.55 || micro.varianceRatio4 >= 1.15 || autocorrLag1 >= 0.16;
  const isSqueeze = micro.regime === 'COMPRESSION' && micro.bbWidthPct > 0 && micro.bbWidthPct < 0.18;

  let opportunityType: NoiseOpportunityType = 'PURE_RANDOM_WALK';
  let opportunityLabel = 'Ruído Aleatório';
  let recommendedDirection: 'rise' | 'fall' | 'neutral' = 'neutral';
  let recommendedDuration = 30;
  let recommendedDurationUnit: DurationUnit = 's';
  let rawScore = 38;
  let rationale = `Passeio aleatório (H=${hurstExponent.toFixed(2)}, VR=${micro.varianceRatio4.toFixed(2)}): aguardar deslocamento estatístico.`;

  if (isAntiPersistent && absMadZ >= 1.45) {
    opportunityType = 'NOISE_MEAN_REVERT';
    opportunityLabel = 'Reversão no Ruído';
    // Fade o esticamento estatístico (MAD-Z positivo extremo => PUT; negativo extremo => CALL)
    recommendedDirection = madZ > 0 ? 'fall' : 'rise';
    if (absMadZ >= 2.25 && ticks.length >= 20) {
      recommendedDuration = 7;
      recommendedDurationUnit = 't';
    } else if (absMadZ >= 1.85) {
      recommendedDuration = 30;
      recommendedDurationUnit = 's';
    } else {
      recommendedDuration = 1;
      recommendedDurationUnit = 'm';
    }
    const antiPersistBonus = clamp((0.5 - hurstExponent) * 140, 0, 26);
    const stretchBonus = clamp((absMadZ - 1.2) * 16, 0, 26);
    const autocorrBonus = autocorrLag1 < 0 ? clamp(Math.abs(autocorrLag1) * 35, 0, 14) : 0;
    const runsBonus = runsZ > 0.8 ? clamp(runsZ * 4, 0, 8) : 0;
    rawScore = 44 + antiPersistBonus + stretchBonus + autocorrBonus + runsBonus;
    rationale = `Bolsão de reversão no ruído: H=${hurstExponent.toFixed(2)}, VR(4)=${micro.varianceRatio4.toFixed(2)}, MAD-Z=${madZ.toFixed(2)}, ρ₁=${autocorrLag1.toFixed(2)} → ${recommendedDirection === 'rise' ? 'CALL' : 'PUT'}.`;
  } else if (isPersistent && (snr >= 0.30 || absMadZ >= 1.25)) {
    opportunityType = 'NOISE_BREAKOUT';
    opportunityLabel = 'Impulso Acima do Ruído';
    const slopeDir: 'rise' | 'fall' =
      madZ !== 0
        ? madZ > 0
          ? 'rise'
          : 'fall'
        : micro.candleSlopeBps >= 0
          ? 'rise'
          : 'fall';
    recommendedDirection = slopeDir;
    if (snr >= 0.52 && absMadZ >= 1.75 && ticks.length >= 20) {
      recommendedDuration = 5;
      recommendedDurationUnit = 't';
    } else if (snr >= 0.42) {
      recommendedDuration = 30;
      recommendedDurationUnit = 's';
    } else {
      recommendedDuration = 2;
      recommendedDurationUnit = 'm';
    }
    const persistBonus = clamp((hurstExponent - 0.5) * 140, 0, 26);
    const snrBonus = clamp(snr * 34, 0, 22);
    const entropyBonus = clamp((1 - signEntropy) * 28, 0, 14);
    const autocorrBonus = autocorrLag1 > 0 ? clamp(autocorrLag1 * 30, 0, 10) : 0;
    rawScore = 42 + persistBonus + snrBonus + entropyBonus + autocorrBonus;
    rationale = `Rompimento limpo acima do ruído: H=${hurstExponent.toFixed(2)}, SNR=${(snr * 100).toFixed(0)}%, Entropia=${signEntropy.toFixed(2)} → ${recommendedDirection === 'rise' ? 'CALL' : 'PUT'}.`;
  } else if (isSqueeze) {
    opportunityType = 'NOISE_SQUEEZE';
    opportunityLabel = 'Compressão / Squeeze';
    recommendedDirection =
      Math.abs(micro.tickImpulseZ) >= 1.35
        ? micro.tickImpulseZ > 0
          ? 'rise'
          : 'fall'
        : 'neutral';
    recommendedDuration = 1;
    recommendedDurationUnit = 'm';
    rawScore = 48 + (recommendedDirection !== 'neutral' ? 14 : 0);
    rationale = `Volatilidade comprimida (BBW ${micro.bbWidthPct.toFixed(2)}%): monitorando gatilho de expansão.`;
  } else {
    // Ainda calcula uma leve pontuação informativa de distância do passeio aleatório
    const distanceFromRandom = Math.abs(hurstExponent - 0.5) * 100 + absMadZ * 5;
    rawScore = clamp(32 + distanceFromRandom, 20, 56);
    if (absMadZ >= 2.1) {
      // Extremo estatístico mesmo em regime neutro
      recommendedDirection = madZ > 0 ? 'fall' : 'rise';
      recommendedDuration = 30;
      recommendedDurationUnit = 's';
      rawScore = clamp(54 + (absMadZ - 2.0) * 12, 54, 68);
      rationale = `Esticamento extremo (MAD-Z=${madZ.toFixed(2)}) em ruído moderado (H=${hurstExponent.toFixed(2)}).`;
    }
  }

  // Aplica bônus de payout ao vivo (se já cotado)
  if (livePayoutPct !== null && livePayoutPct >= 88) {
    rawScore += 5;
  } else if (livePayoutPct !== null && livePayoutPct < 75) {
    rawScore -= 8;
  }

  // Aplica penalidade/foco conforme NoiseFilterMode escolhido pelo usuário
  if (filterMode === 'noise_reversion') {
    if (opportunityType === 'NOISE_MEAN_REVERT') rawScore += 7;
    else if (opportunityType === 'NOISE_BREAKOUT') {
      rawScore -= 14;
      recommendedDirection = 'neutral';
    }
  } else if (filterMode === 'breakout_only') {
    if (opportunityType === 'NOISE_BREAKOUT') rawScore += 7;
    else if (opportunityType === 'NOISE_MEAN_REVERT') {
      rawScore -= 14;
      recommendedDirection = 'neutral';
    }
  } else if (filterMode === 'strict_anti_random') {
    if (hurstExponent > 0.45 && hurstExponent < 0.55) {
      rawScore = Math.min(rawScore, 48);
      recommendedDirection = 'neutral';
      rationale = `Bloqueado pelo filtro Anti-Ruído Estrito (H=${hurstExponent.toFixed(2)} em zona aleatória 0.45–0.55).`;
    }
  }

  const noiseEdgeScore = Math.round(clamp(rawScore, 10, 98));
  const horizonLabel =
    recommendedDurationUnit === 't'
      ? `${recommendedDuration} ticks`
      : `${recommendedDuration}${recommendedDurationUnit}`;

  // Sparkline normalizada (últimos 24 pontos)
  const sparkRaw = priceSeries.slice(-24);
  let sparkline: number[] = [];
  if (sparkRaw.length >= 2) {
    const minP = Math.min(...sparkRaw);
    const maxP = Math.max(...sparkRaw);
    const span = maxP - minP || 1;
    sparkline = sparkRaw.map((p) => Number((((p - minP) / span) * 100).toFixed(1)));
  }

  return {
    symbol,
    label,
    category,
    lastPrice,
    tickCount: ticks.length,
    candleCount: candles.length,
    hurstExponent: Number(hurstExponent.toFixed(3)),
    varianceRatio4: Number(micro.varianceRatio4.toFixed(2)),
    autocorrLag1: Number(autocorrLag1.toFixed(2)),
    runsZ: Number(runsZ.toFixed(2)),
    madZ: Number(madZ.toFixed(2)),
    signEntropy: Number(signEntropy.toFixed(2)),
    snr: Number(snr.toFixed(2)),
    atrBps: Number(micro.atrBps.toFixed(1)),
    rsi14: Number(micro.rsi14.toFixed(1)),
    kaufmanER: Number(micro.kaufmanER.toFixed(2)),
    opportunityType,
    opportunityLabel,
    recommendedDirection,
    recommendedDuration,
    recommendedDurationUnit,
    horizonLabel,
    noiseEdgeScore,
    livePayoutPct,
    rationale,
    sparkline,
    micro,
  };
}

/**
 * Seleciona os ativos monitorados simultaneamente combinando fixados + Top-N pelo ranking,
 * respeitando o limite seguro de 8 subscrições WebSocket da Deriv.
 */
export function selectTopRankedSymbols(params: {
  rankedSymbols: string[];
  pinnedSymbols: string[];
  activeSymbol: string | null;
  topN: number;
  autoSelectTopRanked: boolean;
  maxLimit?: number;
}): string[] {
  const cap = clamp(params.topN, 1, params.maxLimit ?? 8);
  const selected: string[] = [];

  const add = (sym?: string | null) => {
    if (!sym) return;
    if (selected.includes(sym)) return;
    if (selected.length >= cap) return;
    selected.push(sym);
  };

  // 1) Sempre preserva ativos fixados pelo usuário
  for (const sym of params.pinnedSymbols) {
    add(sym);
  }
  // 2) Preenche com os melhores do ranking (se autoSelectTopRanked ativo)
  if (params.autoSelectTopRanked) {
    for (const sym of params.rankedSymbols) {
      add(sym);
    }
  }
  // 3) Garante o ativo atual se ainda houver vaga
  add(params.activeSymbol);

  return selected;
}

/**
 * Calcula o horizonte escalonado ("Escada de Durações") ao abrir múltiplos contratos
 * simultâneos no mesmo ativo, diversificando o ponto de vencimento no ruído.
 */
export function computeLadderedHorizon(params: {
  baseDuration: number;
  baseUnit: DurationUnit;
  openCountOnSymbol: number;
  capabilities?: BrokerContractCapabilities | null;
}): { duration: number; durationUnit: DurationUnit; horizonLabel: string; laddered: boolean } {
  const { baseDuration, baseUnit, openCountOnSymbol, capabilities } = params;
  if (openCountOnSymbol <= 0) {
    return {
      duration: baseDuration,
      durationUnit: baseUnit,
      horizonLabel: baseUnit === 't' ? `${baseDuration} ticks` : `${baseDuration}${baseUnit}`,
      laddered: false,
    };
  }

  const ladderSteps: Array<{ duration: number; unit: DurationUnit }> =
    baseUnit === 't'
      ? [
          { duration: 5, unit: 't' },
          { duration: 8, unit: 't' },
          { duration: 30, unit: 's' },
          { duration: 1, unit: 'm' },
          { duration: 2, unit: 'm' },
        ]
      : [
          { duration: 30, unit: 's' },
          { duration: 1, unit: 'm' },
          { duration: 2, unit: 'm' },
          { duration: 3, unit: 'm' },
          { duration: 5, unit: 'm' },
        ];

  // Escolhe o degrau correspondente ao índice do contrato no mesmo ativo
  for (let offset = 0; offset < ladderSteps.length; offset++) {
    const step = ladderSteps[(openCountOnSymbol + offset) % ladderSteps.length];
    if (step.duration === baseDuration && step.unit === baseUnit && openCountOnSymbol < ladderSteps.length) {
      continue;
    }
    if (!capabilities) {
      return {
        duration: step.duration,
        durationUnit: step.unit,
        horizonLabel: step.unit === 't' ? `${step.duration} ticks` : `${step.duration}${step.unit}`,
        laddered: true,
      };
    }
    const validTicks =
      step.unit === 't' &&
      capabilities.ticksRange &&
      step.duration >= capabilities.ticksRange.min &&
      step.duration <= capabilities.ticksRange.max;
    const validSec =
      step.unit === 's' &&
      capabilities.secondsRange &&
      step.duration >= capabilities.secondsRange.min &&
      step.duration <= capabilities.secondsRange.max;
    const validMin =
      step.unit === 'm' &&
      capabilities.minutesRange &&
      step.duration >= capabilities.minutesRange.min &&
      step.duration <= capabilities.minutesRange.max;

    if (validTicks || validSec || validMin) {
      return {
        duration: step.duration,
        durationUnit: step.unit,
        horizonLabel: step.unit === 't' ? `${step.duration} ticks` : `${step.duration}${step.unit}`,
        laddered: true,
      };
    }
  }

  return {
    duration: baseDuration,
    durationUnit: baseUnit,
    horizonLabel: baseUnit === 't' ? `${baseDuration} ticks` : `${baseDuration}${baseUnit}`,
    laddered: false,
  };
}

export interface MultiContractGateInput {
  targetSymbol: string;
  direction: 'rise' | 'fall';
  stakeUsd: number;
  currentSpot?: number | null;
  pendingOps: Operation[];
  maxConcurrentTrades: number;
  maxContractsPerSymbol: number;
  maxOpenExposureUsd: number;
  sameAssetCooldownSec: number;
  lastOrderAtSymbolMs?: number;
  spacingMode: MultiContractSpacingMode;
  allowOppositeDirectionSameSymbol: boolean;
  minPriceStepBps?: number;
  nowMs?: number;
}

export interface MultiContractGateResult {
  allowed: boolean;
  reason: string;
  openGlobalCount: number;
  openSymbolCount: number;
  openExposureUsd: number;
}

/**
 * Portão unificado de múltiplos contratos (global + por ativo + exposição + espaçamento/hedge).
 */
export function evaluateMultiContractPermission(
  input: MultiContractGateInput
): MultiContractGateResult {
  const {
    targetSymbol,
    direction,
    stakeUsd,
    currentSpot = null,
    pendingOps,
    maxConcurrentTrades,
    maxContractsPerSymbol,
    maxOpenExposureUsd,
    sameAssetCooldownSec,
    lastOrderAtSymbolMs = 0,
    spacingMode,
    allowOppositeDirectionSameSymbol,
    minPriceStepBps = 4,
    nowMs = Date.now(),
  } = input;

  const openGlobalCount = pendingOps.length;
  const symbolOps = pendingOps.filter((o) => o.asset === targetSymbol);
  const openSymbolCount = symbolOps.length;
  const openExposureUsd = pendingOps.reduce((sum, o) => sum + (Number(o.stake) || 0), 0);

  if (openGlobalCount >= Math.max(1, maxConcurrentTrades)) {
    return {
      allowed: false,
      reason: `Limite global de contratos simultâneos atingido (${openGlobalCount}/${maxConcurrentTrades}).`,
      openGlobalCount,
      openSymbolCount,
      openExposureUsd,
    };
  }

  const perSymbolCap = Math.max(1, Math.min(maxConcurrentTrades, maxContractsPerSymbol));
  if (openSymbolCount >= perSymbolCap) {
    return {
      allowed: false,
      reason: `Limite de contratos no ativo ${targetSymbol} atingido (${openSymbolCount}/${perSymbolCap}).`,
      openGlobalCount,
      openSymbolCount,
      openExposureUsd,
    };
  }

  if (maxOpenExposureUsd > 0 && openExposureUsd + stakeUsd > maxOpenExposureUsd + 0.001) {
    return {
      allowed: false,
      reason: `Exposição simultânea ($${(openExposureUsd + stakeUsd).toFixed(2)}) excede o teto ($${maxOpenExposureUsd.toFixed(2)}).`,
      openGlobalCount,
      openSymbolCount,
      openExposureUsd,
    };
  }

  if (openSymbolCount > 0) {
    const canHedge = allowOppositeDirectionSameSymbol || spacingMode === 'hedge_allowed';
    const hasOpposite = symbolOps.some((o) => o.direction !== direction);
    if (hasOpposite && !canHedge) {
      return {
        allowed: false,
        reason: `Direção oposta bloqueada em ${targetSymbol} (ative Hedge em Ajustes Rápidos para CALL + PUT simultâneos).`,
        openGlobalCount,
        openSymbolCount,
        openExposureUsd,
      };
    }

    if (sameAssetCooldownSec > 0 && lastOrderAtSymbolMs > 0) {
      const elapsedSec = (nowMs - lastOrderAtSymbolMs) / 1000;
      if (elapsedSec < sameAssetCooldownSec) {
        const rem = Math.ceil(sameAssetCooldownSec - elapsedSec);
        return {
          allowed: false,
          reason: `Espaçamento no mesmo ativo (${targetSymbol}): aguarde ${rem}s para abrir o próximo contrato.`,
          openGlobalCount,
          openSymbolCount,
          openExposureUsd,
        };
      }
    }

    if (spacingMode === 'price_step' && currentSpot && currentSpot > 0) {
      const lastEntry = symbolOps
        .map((o) => Number(o.entryPrice) || 0)
        .filter((p) => p > 0)
        .pop();
      if (lastEntry && lastEntry > 0) {
        const moveBps = (Math.abs(currentSpot - lastEntry) / lastEntry) * 10_000;
        if (moveBps < minPriceStepBps) {
          return {
            allowed: false,
            reason: `Escalonamento por preço: deslocamento atual (${moveBps.toFixed(1)} bps) abaixo do mínimo (${minPriceStepBps} bps).`,
            openGlobalCount,
            openSymbolCount,
            openExposureUsd,
          };
        }
      }
    }
  }

  return {
    allowed: true,
    reason:
      openSymbolCount > 0
        ? `Multi-contrato liberado em ${targetSymbol} (${openSymbolCount + 1}/${perSymbolCap}).`
        : `Liberado (${openGlobalCount + 1}/${maxConcurrentTrades} global).`,
    openGlobalCount,
    openSymbolCount,
    openExposureUsd,
  };
}

export interface QuantQuickPreset {
  id: 'conservative' | 'noise_hunter' | 'multi_asset_turbo' | 'same_asset_ladder';
  label: string;
  tagline: string;
  riskPatch: {
    maxConcurrentTrades: number;
    maxContractsPerSymbol: number;
    maxOpenExposureUsd: number;
    sameAssetCooldownSec: number;
    multiContractSpacingMode: MultiContractSpacingMode;
    allowOppositeDirectionSameSymbol: boolean;
    minConfidence: number;
    minScore: number;
    cooldownSeconds: number;
  };
  monitorPatch: {
    topN: number;
    autoSelectTopRanked: boolean;
    autoTradeMonitoredAssets: boolean;
    noiseFilterMode: NoiseFilterMode;
    minNoiseEdgeScore: number;
  };
}

export const QUANT_QUICK_PRESETS: QuantQuickPreset[] = [
  {
    id: 'conservative',
    label: 'Precisão',
    tagline: '1 contrato/ativo · Anti-ruído estrito · 3 ativos monitorados',
    riskPatch: {
      maxConcurrentTrades: 2,
      maxContractsPerSymbol: 1,
      maxOpenExposureUsd: 10,
      sameAssetCooldownSec: 20,
      multiContractSpacingMode: 'free',
      allowOppositeDirectionSameSymbol: false,
      minConfidence: 68,
      minScore: 68,
      cooldownSeconds: 20,
    },
    monitorPatch: {
      topN: 3,
      autoSelectTopRanked: true,
      autoTradeMonitoredAssets: false,
      noiseFilterMode: 'strict_anti_random',
      minNoiseEdgeScore: 68,
    },
  },
  {
    id: 'noise_hunter',
    label: 'Caçador Ruído',
    tagline: 'Reversão no ruído · Top 4 ativos · Até 2 contratos em escada',
    riskPatch: {
      maxConcurrentTrades: 4,
      maxContractsPerSymbol: 2,
      maxOpenExposureUsd: 15,
      sameAssetCooldownSec: 8,
      multiContractSpacingMode: 'ladder_horizons',
      allowOppositeDirectionSameSymbol: false,
      minConfidence: 60,
      minScore: 60,
      cooldownSeconds: 10,
    },
    monitorPatch: {
      topN: 4,
      autoSelectTopRanked: true,
      autoTradeMonitoredAssets: true,
      noiseFilterMode: 'noise_reversion',
      minNoiseEdgeScore: 60,
    },
  },
  {
    id: 'multi_asset_turbo',
    label: 'Multi-Ativo ×6',
    tagline: 'Top 6 ativos simultâneos · Auto-disparo multi-ativo · Até 6 contratos',
    riskPatch: {
      maxConcurrentTrades: 6,
      maxContractsPerSymbol: 2,
      maxOpenExposureUsd: 25,
      sameAssetCooldownSec: 8,
      multiContractSpacingMode: 'ladder_horizons',
      allowOppositeDirectionSameSymbol: true,
      minConfidence: 62,
      minScore: 62,
      cooldownSeconds: 8,
    },
    monitorPatch: {
      topN: 6,
      autoSelectTopRanked: true,
      autoTradeMonitoredAssets: true,
      noiseFilterMode: 'balanced',
      minNoiseEdgeScore: 62,
    },
  },
  {
    id: 'same_asset_ladder',
    label: 'Escada Ativo ×4',
    tagline: 'Até 4 contratos no mesmo ativo com vencimentos escalonados',
    riskPatch: {
      maxConcurrentTrades: 4,
      maxContractsPerSymbol: 4,
      maxOpenExposureUsd: 20,
      sameAssetCooldownSec: 5,
      multiContractSpacingMode: 'ladder_horizons',
      allowOppositeDirectionSameSymbol: true,
      minConfidence: 60,
      minScore: 60,
      cooldownSeconds: 6,
    },
    monitorPatch: {
      topN: 3,
      autoSelectTopRanked: true,
      autoTradeMonitoredAssets: false,
      noiseFilterMode: 'balanced',
      minNoiseEdgeScore: 60,
    },
  },
];
