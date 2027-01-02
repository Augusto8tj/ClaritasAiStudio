// src/features/trading/services/hf-strike-logic.ts
'use client';

import type { TickData, CandleData, MicrostructureFeatures } from '@/lib/types';
import type { Indicators } from './indicator-service';
import { extractMicrostructureFeatures as extractMicrostructureFeaturesFromService } from './advanced-trading-services';
import { recordSignal, recordVeto } from './strategy-metrics';
import { getGBMParams } from './gbm-calibrator';


import { normalCdf } from './window-comparison';

// ============================================================================
// DETECÇÃO DE ATIVO RANDÔMICO (Teste Variance Ratio de Lo-MacKinlay — independe de volume)
// ============================================================================

export function isRandomAsset(candles: CandleData[], indicators: Indicators): boolean {
  if (candles.length < 50) return false;
  const recentCandles = candles.slice(-80);
  const logReturns: number[] = [];
  for (let i = 1; i < recentCandles.length; i++) {
    const prev = recentCandles[i - 1].close;
    const curr = recentCandles[i].close;
    if (prev > 0 && curr > 0) {
      logReturns.push(Math.log(curr / prev));
    }
  }
  if (logReturns.length < 30) return false;

  // Variance Ratio VR(k=4): para um passeio aleatório puro (ex.: Índices Sintéticos), VR(k) ≈ 1
  const n = logReturns.length;
  const mean1 = logReturns.reduce((a, b) => a + b, 0) / n;
  const var1 = logReturns.reduce((s, r) => s + (r - mean1) ** 2, 0) / (n - 1);
  if (!(var1 > 0)) return false;

  const k = 4;
  const kReturns: number[] = [];
  for (let i = k; i <= n; i++) {
    let sumK = 0;
    for (let j = i - k; j < i; j++) sumK += logReturns[j];
    kReturns.push(sumK);
  }
  const meanK = kReturns.reduce((a, b) => a + b, 0) / kReturns.length;
  const varK = kReturns.reduce((s, r) => s + (r - meanK) ** 2, 0) / Math.max(1, kReturns.length - 1);
  const vr = varK / (k * var1);

  const varianceRatioNearOne = vr >= 0.78 && vr <= 1.22;
  const adxBelowThreshold = (indicators.adx ?? 30) < 22;
  const rsi = indicators.rsi ?? 50;
  const rsiNeutral = rsi > 35 && rsi < 65;

  // Se VR está na zona de passeio aleatório E o mercado não mostra tendência forte, trata como randômico
  return varianceRatioNearOne && (adxBelowThreshold || rsiNeutral);
}

export function getRandomAssetParams() {
  return {
    HF_MEAN_REVERSION: { rsiThreshold: 35, tolerance: 0.005 },
    STD_TREND_FOLLOW: { adxStrength: 15, rsiMomentum: 52 },
    BOLLINGER_SQUEEZE: { bbwThreshold: 1.5, breakoutMargin: 0.01 },
    VOLUME_ABSORPTION: { climaxMultiplier: 1.5, absorptionFactor: 0.7, atrMultiplier: 1.2 },
    MICROSTRUCTURE_SCALP: { velocityThreshold: 1.2 },
  };
}

// ============================================================================
// TIPOS E INTERFACES REUTILIZÁVEIS
// ============================================================================
export type StrategyType =
  | 'HF_MEAN_REVERSION'
  | 'STD_TREND_FOLLOW'
  | 'BOLLINGER_SQUEEZE'
  | 'VOLUME_ABSORPTION'
  | 'MICROSTRUCTURE_SCALP'
  | 'GBM_20S'
  | 'GBM_40S'
  | 'RANDOM_WALK'
  | 'ENSEMBLE';
  
export const strategyMetadata: Record<StrategyType, { label: string; description: string; isHF: boolean; }> = {
  HF_MEAN_REVERSION: { label: 'Alta Frequência (Reversão)', description: 'Otimizado para reversão à média em 15-45s.', isHF: true },
  STD_TREND_FOLLOW: { label: 'Padrão (Tendência)', description: 'Segue tendências em velas de 15m.', isHF: false },
  BOLLINGER_SQUEEZE: { label: 'Rompimento (Squeeze)', description: 'Opera na explosão de volatilidade.', isHF: true },
  VOLUME_ABSORPTION: { label: 'Absorção de Volume', description: 'Analisa o clímax e absorção de volume.', isHF: false },
  MICROSTRUCTURE_SCALP: { label: 'Scalping de Fluxo', description: 'Opera o fluxo de ordens para trades de 5 ticks.', isHF: true },
  GBM_20S: { label: 'Preditivo (GBM 20s)', description: 'Usa Movimento Browniano Geométrico para prever o preço em 20s.', isHF: true },
  GBM_40S: { label: 'Preditivo (GBM 40s)', description: 'Usa Movimento Browniano Geométrico para prever o preço em 40s.', isHF: true },
  RANDOM_WALK: { label: 'Random Walk', description: 'Estratégia para ativos com comportamento aleatório.', isHF: true },
  ENSEMBLE: { label: 'Consenso de Especialistas', description: 'Fusão de múltiplos sinais técnicos.', isHF: true },
};

export interface StrikeZone {
  type: 'LONG_ENTRY' | 'SHORT_ENTRY' | 'NEUTRAL';
  confidence: number;
  triggers: string[];
  entry: { price: number; timestamp: number; };
  targets: { takeProfit: number; stopLoss: number; riskReward: number; };
  indicators: { rsi: number; bbPosition: number; bbWidth: number; volumeSpike: boolean; divergence: 'bullish' | 'bearish' | null; };
  strategy: StrategyType;
  duration: number;
  gbmParams?: {
    drift: number;
    volatility: number;
    probUp: number;
  };
  gbmRawConfidence?: number;
}

export interface MeanReversionParams { rsiThreshold: number; tolerance: number; }
export interface TrendFollowParams { adxStrength: number; rsiMomentum: number; }
export interface SqueezeParams { bbwThreshold: number; breakoutMargin: number; }
export interface AbsorptionParams { climaxMultiplier: number; absorptionFactor: number; atrMultiplier: number; }
export interface ScalpParams { velocityThreshold: number; }
export interface StrategyParams {
  HF_MEAN_REVERSION: MeanReversionParams;
  STD_TREND_FOLLOW: TrendFollowParams;
  BOLLINGER_SQUEEZE: SqueezeParams;
  VOLUME_ABSORPTION: AbsorptionParams;
  MICROSTRUCTURE_SCALP: ScalpParams;
  RANDOM_WALK?: any;
  GBM_20S?: any;
  GBM_40S?: any;
  ENSEMBLE?: any;
}


// ============================================================================
// GBM ANALÍTICO EXATO — SEM RUÍDO DE MONTE CARLO E COM FILTRO DE SIGNIFICÂNCIA
// ============================================================================
function computeAnalyticalGBMPrediction(
  startPrice: number,
  durationSeconds: number,
  drift: number,
  volatility: number
): { probUp: number; probDown: number; meanPrice: number } {
  const denom = volatility * Math.sqrt(durationSeconds);
  if (!(denom > 0) || !Number.isFinite(denom)) {
    return { probUp: 0.5, probDown: 0.5, meanPrice: startPrice };
  }
  // Solução fechada exata: P(S_T > S_0) = Φ(((μ - 0.5 σ²) * T) / (σ * √T))
  const d2 = ((drift - 0.5 * volatility * volatility) * durationSeconds) / denom;
  const probUp = Math.max(0.001, Math.min(0.999, normalCdf(d2)));
  const probDown = 1 - probUp;
  const meanPrice = startPrice * Math.exp(drift * durationSeconds);
  return { probUp, probDown, meanPrice };
}

function createGBMDetector(
  duration: 20 | 40,
): (candles: CandleData[], indicators: Indicators, currentPrice: number, otherSignals: StrikeZone[], params?: { gbmConfidenceThreshold: number; expertProjection?: any }) => StrikeZone | null {
  return (candles: CandleData[], indicators: Indicators, currentPrice: number, otherSignals: StrikeZone[], params: { gbmConfidenceThreshold: number; expertProjection?: any } = { gbmConfidenceThreshold: 15 }): StrikeZone | null => {
    const strategyType = `GBM_${duration}S` as StrategyType;
    
    if (!currentPrice || candles.length < 30) {
      recordVeto(strategyType, 'Dados de candle insuficientes para calibração');
      return null;
    }
    
    const { drift, volatility, driftZScore } = getGBMParams(candles.slice(-100));
    
    if (volatility === 0 || !Number.isFinite(volatility)) {
        recordVeto(strategyType, 'Volatilidade calculada é zero, impossível prever.');
        return null;
    }

    // Limiar baseado em driftZScore calibrado por percentil (evita exigir t >= 3.26 impossível em 20s)
    const minDriftZ = duration === 20 ? 1.35 : 1.25;
    if (Math.abs(driftZScore) < minDriftZ) {
      recordVeto(strategyType, `Drift z-score insuficiente (|t|=${Math.abs(driftZScore).toFixed(2)} < ${minDriftZ})`);
      return null;
    }

    const { probUp } = computeAnalyticalGBMPrediction(
      currentPrice, duration, drift, volatility
    );

    const rawConfidence = Math.abs(probUp - 0.5) * 200;
    const minRaw = Math.min(params.gbmConfidenceThreshold || 8, 8);
    if (rawConfidence < minRaw && Math.abs(driftZScore) < minDriftZ + 0.35) {
      recordVeto(strategyType, `Score GBM insuficiente (${rawConfidence.toFixed(1)} < ${minRaw})`);
      return null;
    }

    const type: StrikeZone['type'] = probUp > 0.5 ? 'LONG_ENTRY' : 'SHORT_ENTRY';
    const confidence = Math.min(88, Math.max(55, Math.round(52 + Math.abs(driftZScore) * 14)));
    
    const atr = indicators.atr || currentPrice * volatility * Math.sqrt(duration);
    
    const zone: StrikeZone = {
      type,
      confidence,
      triggers: [
        `📐 GBM Analítico ${duration}s — P(up)=${(probUp * 100).toFixed(1)}% (t=${driftZScore.toFixed(2)})`,
        `📊 drift=${(drift * 100).toFixed(4)}%/s σ=${(volatility * 100).toFixed(3)}%/√s`
      ],
      entry: { price: currentPrice, timestamp: Date.now() },
      strategy: strategyType,
      targets: {
        takeProfit: type === 'LONG_ENTRY' ? currentPrice + atr * 1.5 : currentPrice - atr * 1.5,
        stopLoss: type === 'LONG_ENTRY' ? currentPrice - atr : currentPrice + atr,
        riskReward: 1.5,
      },
      indicators: {
        rsi: indicators.rsi || 50, bbPosition: 0,
        bbWidth: indicators.bbw || 0, volumeSpike: false, divergence: null
      },
      duration,
      gbmParams: { drift, volatility, probUp },
      gbmRawConfidence: rawConfidence,
    };
    
    recordSignal(zone.strategy, zone.confidence);
    return zone;
  };
}

export const detectGBM20sZone = createGBMDetector(20);
export const detectGBM40sZone = createGBMDetector(40);

// ============================================================================
// FUNÇÕES DE ANÁLISE PURAS
// ============================================================================

export function detectHFMeanReversionZone(indicators: Indicators, currentPrice: number, params: MeanReversionParams): StrikeZone | null {
  const startTime = performance.now();
  const { bb, rsi: rsiValue } = indicators;
  
  if (!bb || !bb.upper || !bb.lower || rsiValue === null) {
    recordVeto('HF_MEAN_REVERSION', 'Indicadores ausentes (BB/RSI)');
    return null;
  }
  
  const bbAnalysis = {
    upper: bb.upper!,
    lower: bb.lower!,
    middle: bb.middle!,
    width: indicators.bbw!,
    position: (currentPrice - bb.lower!) / (bb.upper! - bb.lower! || 1),
    isSqueezed: (indicators.bbw || 100) < 1.0,
    touchingLower: currentPrice <= bb.lower! * (1 + params.tolerance),
    touchingUpper: currentPrice >= bb.upper! * (1 - params.tolerance),
  };
  
  const rsiThresholdUpper = 100 - params.rsiThreshold;
  const rsiAnalysis = { value: rsiValue, oversold: rsiValue < params.rsiThreshold, overbought: rsiValue > rsiThresholdUpper, divergence: null };
  
  const triggers: string[] = [];
  let confidence = 0;
  let type: StrikeZone['type'] = 'NEUTRAL';
  
  if (bbAnalysis.touchingLower && rsiAnalysis.oversold) {
    type = 'LONG_ENTRY';
    triggers.push(`📉 Preço na Banda Inferior`, `📊 RSI Oversold (${rsiAnalysis.value.toFixed(1)})`);
    confidence = bbAnalysis.isSqueezed ? 85 : 75;
    if (bbAnalysis.isSqueezed) triggers.push('Squeeze Ativo');
  } else if (bbAnalysis.touchingUpper && rsiAnalysis.overbought) {
    type = 'SHORT_ENTRY';
    triggers.push(`📈 Preço na Banda Superior`, `📊 RSI Overbought (${rsiAnalysis.value.toFixed(1)})`);
    confidence = bbAnalysis.isSqueezed ? 85 : 75;
     if (bbAnalysis.isSqueezed) triggers.push('Squeeze Ativo');
  }
  
  if (type === 'NEUTRAL') {
    recordVeto('HF_MEAN_REVERSION', 'Preço não em extremo OU RSI neutro');
    return null;
  }
  
  const atr = bbAnalysis.upper - bbAnalysis.lower;
  
  const zone: StrikeZone = {
    type,
    confidence: Math.min(100, confidence),
    triggers,
    entry: { price: currentPrice, timestamp: Date.now() },
    strategy: 'HF_MEAN_REVERSION',
    targets: {
      takeProfit: type === 'LONG_ENTRY' ? currentPrice + atr * 0.75 : currentPrice - atr * 0.75,
      stopLoss: type === 'LONG_ENTRY' ? currentPrice - atr * 0.5 : currentPrice + atr * 0.5,
      riskReward: 1.5
    },
    indicators: { rsi: rsiAnalysis.value, bbPosition: bbAnalysis.position, bbWidth: bbAnalysis.width, volumeSpike: false, divergence: null },
    duration: bbAnalysis.isSqueezed ? 30 : 20
  };
  
  recordSignal(zone.strategy, zone.confidence);
  
  const executionTime = performance.now() - startTime;
  if (executionTime > 5) console.warn('[PERFORMANCE] HF Mean Reversion took', executionTime.toFixed(2), 'ms');

  return zone;
}

export function detectStandardTrendZone(indicators: Indicators, currentPrice: number, prevRsi: number, params: TrendFollowParams): StrikeZone | null {
  const startTime = performance.now();
  if (!indicators.adx || !indicators.ma.long || !indicators.rsi || !indicators.atr) {
    recordVeto('STD_TREND_FOLLOW', 'Indicadores ausentes (ADX/MA/RSI/ATR)');
    return null;
  }
  
  const { adx, ma: { long: ema100 }, rsi, atr } = indicators;
  
  if (adx < params.adxStrength) {
    recordVeto('STD_TREND_FOLLOW', `ADX ${adx.toFixed(1)} < ${params.adxStrength}`);
    return null;
  }
  
  const isUpTrend = currentPrice > ema100!;
  const isDownTrend = currentPrice < ema100!;
  
  const rsiMomentumThresholdUp = params.rsiMomentum;
  const rsiMomentumThresholdDown = 100 - params.rsiMomentum;
  
  const rsiCrossedUp = rsi > rsiMomentumThresholdUp && prevRsi <= rsiMomentumThresholdUp;
  const rsiCrossedDown = rsi < rsiMomentumThresholdDown && prevRsi >= rsiMomentumThresholdDown;
  
  let type: StrikeZone['type'] = 'NEUTRAL';
  const triggers: string[] = [];
  let confidence = 0;
  
  if (isUpTrend && rsiCrossedUp) { 
    type = 'LONG_ENTRY'; 
    triggers.push(`📈 Tendência de Alta (ADX: ${adx.toFixed(1)})`, `🐂 RSI cruzou UP (${rsi.toFixed(1)})`); 
    confidence = 75; 
  }
  else if (isDownTrend && rsiCrossedDown) { 
    type = 'SHORT_ENTRY'; 
    triggers.push(`📉 Tendência de Baixa (ADX: ${adx.toFixed(1)})`, `🐻 RSI cruzou DOWN (${rsi.toFixed(1)})`); 
    confidence = 75; 
  }
  
  if (type === 'NEUTRAL') {
    recordVeto('STD_TREND_FOLLOW', 'Sem cruzamento de RSI em tendência');
    return null;
  }
  
  const zone: StrikeZone = {
    type,
    confidence,
    triggers,
    entry: { price: currentPrice, timestamp: Date.now() },
    strategy: 'STD_TREND_FOLLOW',
    targets: {
      takeProfit: type === 'LONG_ENTRY' ? currentPrice + atr * 2.0 : currentPrice - atr * 2.0,
      stopLoss: type === 'LONG_ENTRY' ? currentPrice - atr * 1.5 : currentPrice + atr * 1.5,
      riskReward: 2.0 / 1.5,
    },
    indicators: { rsi: rsi, bbPosition: 0, bbWidth: 0, volumeSpike: false, divergence: null },
    duration: 180,
  };
  
  recordSignal(zone.strategy, zone.confidence);
  const executionTime = performance.now() - startTime;
  if (executionTime > 5) console.warn('[PERFORMANCE] STD Trend Follow took', executionTime.toFixed(2), 'ms');

  return zone;
}

export function detectBollingerSqueezeZone(
  indicators: Indicators,
  currentPrice: number,
  params: SqueezeParams,
  options?: { prevBbwHistory?: number[] }
): StrikeZone | null {
  const startTime = performance.now();
  if (!indicators.bbw) {
    recordVeto('BOLLINGER_SQUEEZE', 'Indicador BBW ausente');
    return null;
  }

  // Exige compressão prévia (antes do rompimento) quando histórico de BBW é fornecido
  const prevHistory = options?.prevBbwHistory;
  const hadPriorCompression =
    Array.isArray(prevHistory) && prevHistory.length > 0
      ? prevHistory.slice(-5).some((v) => v <= params.bbwThreshold)
      : indicators.bbw <= params.bbwThreshold;

  if (!hadPriorCompression) {
    recordVeto('BOLLINGER_SQUEEZE', `Sem compressão prévia (BBW <= ${params.bbwThreshold} não ocorreu)`);
    return null;
  }

  const { bb } = indicators;
  if (!bb?.upper || !bb.lower) {
    recordVeto('BOLLINGER_SQUEEZE', 'Bandas de Bollinger ausentes');
    return null;
  }

  let type: StrikeZone['type'] = 'NEUTRAL';
  const breakoutMargin = (bb.upper - bb.lower) * params.breakoutMargin;

  if (currentPrice > bb.upper + breakoutMargin) {
    type = 'LONG_ENTRY';
  } else if (currentPrice < bb.lower - breakoutMargin) {
    type = 'SHORT_ENTRY';
  } else {
    recordVeto('BOLLINGER_SQUEEZE', 'Preço não rompeu as bandas com margem');
    return null;
  }

  const zone: StrikeZone = {
    type,
    confidence: 80,
    triggers: [`🎯 Squeeze de Bollinger rompido (${indicators.bbw.toFixed(2)}%)`],
    entry: { price: currentPrice, timestamp: Date.now() },
    strategy: 'BOLLINGER_SQUEEZE',
    targets: {
      takeProfit: type === 'LONG_ENTRY' ? currentPrice + (bb.upper - bb.lower) * 1.5 : currentPrice - (bb.upper - bb.lower) * 1.5,
      stopLoss: bb.middle!,
      riskReward: 3.0,
    },
    indicators: { rsi: indicators.rsi || 50, bbPosition: 0, bbWidth: indicators.bbw, volumeSpike: false, divergence: null },
    duration: 30,
  };

  recordSignal(zone.strategy, zone.confidence);
  const executionTime = performance.now() - startTime;
  if (executionTime > 5) console.warn('[PERFORMANCE] Bollinger Squeeze took', executionTime.toFixed(2), 'ms');

  return zone;
}

export function detectVolumeAbsorptionZone(
  candles: CandleData[],
  indicators: Indicators,
  params: AbsorptionParams,
  options?: { symbol?: string }
): StrikeZone | null {
  const startTime = performance.now();

  // Indisponível em índices sintéticos Deriv (sem volume real de livro)
  const sym = options?.symbol || '';
  if (/^(1HZ|R_|BOOM|CRASH|JD|STPIDX|WLDAUD|WLDEUR|WLDGBP|WLDUSD|WLDXAU)/i.test(sym)) {
    recordVeto('VOLUME_ABSORPTION', 'Indisponível em índices sintéticos (sem volume real)');
    return null;
  }

  if (candles.length < 20) {
    return null;
  }

  // Verifica se existe volume real variável nos candles
  const nonZeroVols = candles.slice(-20).filter((c) => typeof c.volume === 'number' && c.volume > 1);
  if (nonZeroVols.length < 5) {
    recordVeto('VOLUME_ABSORPTION', 'Volume real indisponível nos candles');
    return null;
  }

  if (!indicators.atr) {
    return null;
  }

  if (!indicators.volSma || indicators.volSma.length === 0) {
    return null;
  }

  const lookbackPeriod = 20;
  const searchWindow = candles.slice(-lookbackPeriod);
  
  const avgVolume = indicators.volSma[indicators.volSma.length - 1] || 1;
  
  let climaxCandle: CandleData | null = null;
  let climaxIndex = -1;
  let maxVolume = 0;

  for (let i = 0; i < searchWindow.length - 1; i++) {
    const candle = searchWindow[i];
    if (candle && candle.volume && candle.volume > avgVolume * params.climaxMultiplier) {
      if (candle.volume > maxVolume) {
        maxVolume = candle.volume;
        climaxCandle = candle;
        climaxIndex = candles.length - lookbackPeriod + i;
      }
    }
  }
  
  if (!climaxCandle || climaxIndex === -1) {
    return null;
  }
  
  const climaxRange = climaxCandle.high - climaxCandle.low;
  const isWideRangeClimax = climaxRange > (indicators.atr || 0.001) * params.atrMultiplier;
  
  if (!isWideRangeClimax) {
    return null;
  }

  const absorptionWindowStart = climaxIndex + 1;
  const absorptionWindowEnd = Math.min(climaxIndex + 5, candles.length);
  const absorptionWindow = candles.slice(absorptionWindowStart, absorptionWindowEnd);
  
  if (absorptionWindow.length < 1) {
    return null;
  }

  let absorptionCount = 0;
  for (const c of absorptionWindow) {
    const volumeAbsorbed = (c.volume || 0) < climaxCandle.volume! * params.absorptionFactor;
    const rangeSmall = Math.abs(c.close - c.open) < climaxRange * params.absorptionFactor;
    
    if (volumeAbsorbed && rangeSmall) {
      absorptionCount++;
    }
  }
  
  const hasAbsorption = absorptionCount >= Math.ceil(absorptionWindow.length / 2);

  if (!hasAbsorption) {
    return null;
  }

  const isSellClimax = climaxCandle.close < climaxCandle.open;
  const isBuyClimax = climaxCandle.close > climaxCandle.open;
  
  let type: StrikeZone['type'] = 'NEUTRAL';
  if (isSellClimax) {
    type = 'LONG_ENTRY';
  } else if (isBuyClimax) {
    type = 'SHORT_ENTRY'
  }

  if (type === 'NEUTRAL') {
    return null;
  }

  const currentPrice = candles[candles.length - 1].close;

  const zone: StrikeZone = { 
    type, 
    confidence: 80,
    triggers: [
      `📊 Clímax de Volume (${(climaxCandle.volume! / avgVolume).toFixed(1)}x média)`,
      `✅ Absorção pós-clímax detectada`
    ], 
    strategy: 'VOLUME_ABSORPTION',
    entry: { price: currentPrice, timestamp: Date.now() },
    targets: {
      takeProfit: type === 'LONG_ENTRY' ? currentPrice + climaxRange : currentPrice - climaxRange,
      stopLoss: type === 'LONG_ENTRY' ? climaxCandle.low : climaxCandle.high,
      riskReward: (() => {
        const risk = Math.abs(currentPrice - (type === 'LONG_ENTRY' ? climaxCandle.low : climaxCandle.high));
        return risk > 0 ? climaxRange / risk : 2.0;
      })(),
    },
    indicators: { 
      rsi: indicators.rsi || 50, 
      bbPosition: 0, 
      bbWidth: indicators.bbw || 0, 
      volumeSpike: true, 
      divergence: null 
    },
    duration: 120,
  };
  
  const executionTime = performance.now() - startTime;
  if (executionTime > 5) console.warn('[PERFORMANCE] Volume Absorption took', executionTime.toFixed(2), 'ms');

  return zone;
}


export function detectMicrostructureScalpZone(ticks: TickData[], candles: CandleData[], indicators: Indicators, currentPrice: number, params: ScalpParams): StrikeZone | null {
  const startTime = performance.now();
  const micro = extractMicrostructureFeaturesFromService(ticks, candles);
  if (!micro) {
    recordVeto('MICROSTRUCTURE_SCALP', 'Microestrutura indisponível');
    return null;
  }

  // Normaliza velocidade pelo ritmo típico do próprio ativo (resolve R_ ~0.54 ticks/s e 1s ~1.07 ticks/s)
  let baselineVelocity = 1.0;
  if (ticks.length >= 25) {
    const baseSlice = ticks.slice(-50, -10);
    if (baseSlice.length >= 5) {
      const spanSec = Math.max(1, baseSlice[baseSlice.length - 1].epoch - baseSlice[0].epoch);
      baselineVelocity = Math.max(0.2, baseSlice.length / spanSec);
    }
  }
  const normalizedVelocity = micro.tickVelocity / baselineVelocity;

  // Fallback por desequilíbrio direcional dos últimos 10 ticks
  let ups = 0;
  let downs = 0;
  const last10 = ticks.slice(-11);
  for (let i = 1; i < last10.length; i++) {
    if (last10[i].price > last10[i - 1].price) ups++;
    else if (last10[i].price < last10[i - 1].price) downs++;
  }
  const imbalance = (ups + downs) > 0 ? Math.max(ups, downs) / (ups + downs) : 0.5;
  const velocityOk = normalizedVelocity >= Math.min(params.velocityThreshold, 1.05) || imbalance >= 0.75;

  let type: StrikeZone['type'] = 'NEUTRAL';
  if ((micro.pressure === 'buy' || ups >= 7) && velocityOk) type = 'LONG_ENTRY';
  else if ((micro.pressure === 'sell' || downs >= 7) && velocityOk) type = 'SHORT_ENTRY';

  if (type === 'NEUTRAL') {
    recordVeto('MICROSTRUCTURE_SCALP', `Pressão (${micro.pressure}) ou velocidade normalizada (${normalizedVelocity.toFixed(2)}x) insuficiente`);
    return null;
  }

  const atr = indicators.atr || 0.0001;
  const zone: StrikeZone = {
    type,
    confidence: 70,
    triggers: [`⚡ Fluxo Normalizado (${normalizedVelocity.toFixed(2)}x · ${(imbalance * 100).toFixed(0)}% dir)`],
    entry: { price: currentPrice, timestamp: Date.now() },
    strategy: 'MICROSTRUCTURE_SCALP',
    targets: {
      takeProfit: type === 'LONG_ENTRY' ? currentPrice + atr * 0.5 : currentPrice - atr * 0.5,
      stopLoss: type === 'LONG_ENTRY' ? currentPrice - atr * 0.25 : currentPrice + atr * 0.25,
      riskReward: 1.0,
    },
    indicators: { rsi: indicators.rsi || 50, bbPosition: 0, bbWidth: 0, volumeSpike: true, divergence: null },
    duration: 10,
  };

  recordSignal(zone.strategy, zone.confidence);
  const executionTime = performance.now() - startTime;
  if (executionTime > 5) console.warn('[PERFORMANCE] Microstructure Scalp took', executionTime.toFixed(2), 'ms');

  return zone;
}

export function detectRandomWalkZone(
  candles: CandleData[], 
  indicators: Indicators, 
  currentPrice: number
): StrikeZone | null {
  if (!isRandomAsset(candles, indicators)) return null;
  
  const atr = indicators.atr || 0.001;
  const bbw = indicators.bbw || 2.0;
  
  if (bbw < 0.8) return null;
  if (bbw > 3.0) return null;
  
  const rsi = indicators.rsi || 50;
  const type: StrikeZone['type'] = rsi < 50 ? 'LONG_ENTRY' : 'SHORT_ENTRY';
  
  return {
    type,
    confidence: 50,
    triggers: ['🎲 Random Walk Strategy', `RSI: ${rsi.toFixed(1)}`],
    entry: { price: currentPrice, timestamp: Date.now() },
    strategy: 'RANDOM_WALK',
    targets: {
      takeProfit: type === 'LONG_ENTRY' ? currentPrice + atr * 2.0 : currentPrice - atr * 2.0,
      stopLoss: type === 'LONG_ENTRY' ? currentPrice - atr * 1.0 : currentPrice + atr * 1.0,
      riskReward: 2.0,
    },
    indicators: { rsi, bbPosition: 0, bbWidth: bbw, volumeSpike: false, divergence: null },
    duration: 60,
  };
}
