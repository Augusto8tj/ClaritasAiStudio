/**
 * Apex Omni-Desk v10 — Motor Puro de "Backtest em Lote" (Somente Leitura)
 *
 * Regras rigorosas:
 * 1. Somente leitura — nunca envia ordens, não altera parâmetros, limite de custo (10%) nem gates.
 * 2. Executa o MESMO motor de entrada e saída do ao vivo (`runUnifiedStrategyReplay`,
 *    `computeOmniV10Telemetry`, `evaluateOmniV10Signal`, `stepUnifiedPositionOnBar`),
 *    com multiplicadores reais (`contracts_for`), spread p75, comissão medida e slippage.
 * 3. Holdout final de 30% estritamente intocado por qualquer ajuste de parâmetros.
 * 4. Correção para múltiplos testes (Holm-Bonferroni + alfa ajustado no bootstrap circular por blocos
 *    + Deflated Sharpe Ratio) sobre todas as hipóteses `(ativo × timeframe × estratégia)` testadas.
 * 5. Gera tabela consolidada e CSV por ativo, timeframe e estratégia.
 */

import {
  assertUniformTimeframeCandles,
  clamp,
  computeCircularBlockBootstrapLowerCi,
  computeDeflatedSharpeProbability,
  computeHurstExponent,
  computeReturnEntropy,
  createSeededRng,
  enrichOmniV10Candles,
  formatProfitFactorLabel,
  resolveOmniV10AssetSpec,
  runUnifiedStrategyReplay,
  toUnitStakeSimulationConfig,
} from '@/engines/omni-v10-quant-engine';
import { resolveEffectiveAssetSpecWithRealCosts } from '@/engines/omni-v10-real-costs';
import { hasValidLiveMultipliers, type RawOhlcCandle } from '@/services/omni-v10-deriv-bridge';
import type {
  DerivActiveSymbolItem,
  OmniV10AssetClass,
  OmniV10ClosedTrade,
  OmniV10ExecutableStrategy,
  OmniV10RiskConfig,
  OmniV10Timeframe,
  RealCostStore,
} from '@/types/omni-desk-v10';

export const BATCH_BACKTEST_TIMEFRAMES = ['M15', 'H1', 'H4'] as const;
export type BatchBacktestTimeframe = (typeof BATCH_BACKTEST_TIMEFRAMES)[number];

/** Fração fixa do holdout final que nunca entra em nenhum ajuste. */
export const BATCH_BACKTEST_HOLDOUT_RATIO = 0.3;

export const BATCH_BACKTEST_STRATEGIES: readonly OmniV10ExecutableStrategy[] = [
  'TREND_KALMAN_BREAKOUT',
  'MEAN_REV_KELTNER_OU',
] as const;

/** Mínimo obrigatório de trades no holdout final (30%) e total para aprovação estatística. */
export const BATCH_MIN_TOTAL_TRADES = 200;
export const BATCH_MIN_HOLDOUT_TRADES = 200;

export type BatchBacktestRowStatus =
  | 'APROVADO'
  | 'SEM_VANTAGEM'
  | 'AMOSTRA_INSUFICIENTE'
  | 'CUSTO_NAO_MEDIDO'
  | 'SEM_MULTIPLIER'
  | 'ERRO_DADOS';

export interface BatchBacktestRow {
  id: string;
  symbol: string;
  label: string;
  shortLabel: string;
  assetClass: OmniV10AssetClass;
  timeframe: BatchBacktestTimeframe;
  strategy: OmniV10ExecutableStrategy;
  status: BatchBacktestRowStatus;
  /** Período completo obtido da Deriv (ms UTC). */
  periodFromTs: number | null;
  periodToTs: number | null;
  periodSpanDays: number;
  candlesCount: number;
  fromCache: boolean;
  /** Período do holdout final de 30% (ms UTC). */
  holdoutFromTs: number | null;
  holdoutToTs: number | null;
  holdoutSpanDays: number;
  holdoutCandlesCount: number;
  /** Custos e multiplicadores reais efetivamente usados no motor. */
  realMultipliers: number[];
  effectiveSpreadBps: number;
  spreadSource: 'MEASURED_P75' | 'ESTIMATED';
  effectiveCommissionBps: number;
  commissionSource: 'MEASURED_DERIV' | 'ESTIMATED';
  slippageBps: number;
  /** Métricas no período completo (70% dev + 30% holdout, sem reajuste). */
  trades: number;
  devTrades: number;
  devExpectancyR: number;
  netExpectancyR: number;
  netTotalR: number;
  winRatePct: number;
  profitFactor: number | null;
  profitFactorLabel: string;
  maxDrawdownR: number;
  /** Limite inferior (bootstrap circular por blocos) bruto (95%) e corrigido para múltiplos testes. */
  rawBootstrapLowerCiR: number;
  correctedBootstrapLowerCiR: number;
  /** Métricas exclusivas do Holdout final de 30% intocado. */
  holdoutTrades: number;
  holdoutExpectancyR: number;
  holdoutNetR: number;
  holdoutWinRatePct: number;
  holdoutMaxDrawdownR: number;
  holdoutRawLowerCiR: number;
  holdoutCorrectedLowerCiR: number;
  /** Estatísticas de correção de múltiplos testes sobre o lote completo. */
  rawPValue: number;
  holmAdjustedPValue: number;
  deflatedSharpeProb: number;
  totalHypothesesTested: number;
  bootstrapResamplesForM: number;
  blockReason: string | null;
  /** Vetores internos de R usados apenas para recalcular correção de múltiplos testes no lote. */
  _allR?: number[];
  _holdoutR?: number[];
}

export interface BatchBacktestSummary {
  startedAt: number;
  completedAt: number;
  timeframes: BatchBacktestTimeframe[];
  holdoutRatio: number;
  totalMultiplierAssets: number;
  totalSymbolTimeframePairs: number;
  cacheHits: number;
  networkDownloads: number;
  totalHypothesesTested: number;
  approvedRows: number;
  noEdgeRows: number;
  insufficientSampleRows: number;
  unmeasuredCostRows: number;
  errorRows: number;
  globalPeriodFromTs: number | null;
  globalPeriodToTs: number | null;
  rows: BatchBacktestRow[];
}

function computeTradeSeriesStats(trades: OmniV10ClosedTrade[]): {
  count: number;
  rValues: number[];
  expectancyR: number;
  netR: number;
  winRatePct: number;
  profitFactor: number | null;
  profitFactorLabel: string;
  maxDrawdownR: number;
} {
  const count = trades.length;
  const rValues = trades.map((t) => t.rMultiple);
  let wins = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let cumR = 0;
  let peakR = 0;
  let maxDdR = 0;

  for (const t of trades) {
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

  const expectancyR = count > 0 ? cumR / count : 0;
  const winRatePct = count > 0 ? (wins / count) * 100 : 0;
  const profitFactor = grossLossR > 1e-6 ? Number((grossWinR / grossLossR).toFixed(2)) : null;
  const profitFactorLabel = formatProfitFactorLabel(profitFactor, count, grossWinR);

  return {
    count,
    rValues,
    expectancyR,
    netR: cumR,
    winRatePct,
    profitFactor,
    profitFactorLabel,
    maxDrawdownR: maxDdR,
  };
}

/**
 * Calcula a quantidade de reamostragens `B` proporcional ao número de hipóteses `M`
 * para que a resolução mínima do p-valor `1 / (B + 1)` seja bem menor que `alpha / M`
 * (10x mais fina que o corte de Bonferroni `alpha / M`, evitando travar aprovações reais).
 */
export function computeBatchBootstrapResamplesForM(
  totalHypotheses: number,
  familyAlpha = 0.05
): number {
  const m = Math.max(1, Math.floor(totalHypotheses));
  const alpha = clamp(familyAlpha, 0.001, 0.1);
  return Math.max(500, Math.ceil((10 * m) / alpha));
}

export interface CircularBlockBootstrapStats {
  pValue: number;
  lowerCiR: number;
  resamplesUsed: number;
}

/**
 * Bootstrap circular por blocos otimizado com soma de blocos pré-computada (O(n) setup + O(B · n/b)):
 * - Calcula em uma única passagem:
 *   1) p-valor unilateral exato sob H0 centrada (`x_i - mean(x)`):
 *      `mean(x* - mean) >= mean` <=> `mean(x*) >= 2 * mean`, com correção de Phipson-Smyth `(geCount + 1)/(B + 1)`.
 *   2) Limite inferior da cauda (`alphaLowerCi`) com seleção exata sem ordenação cara quando `k <= 64`.
 * - Quando `allowEarlyNullStop` está ativo e `B > 500`, interrompe cedo em 500 reamostragens apenas para
 *   hipóteses claramente nulas (`mean <= 0` ou `>= 60` excedências em 500, onde `P(p <= 0.05) < 1e-10`),
 *   preservando resolução total `1/(B+1)` para toda hipótese potencialmente significativa.
 */
export function computeCircularBlockBootstrapStats(
  values: number[],
  blockSize = 5,
  resamples = 500,
  alphaLowerCi = 0.05,
  seed = 4242,
  options?: { allowEarlyNullStop?: boolean }
): CircularBlockBootstrapStats {
  const n = values.length;
  if (n < 6) {
    return { pValue: 1, lowerCiR: -1, resamplesUsed: 0 };
  }
  let total = 0;
  for (let i = 0; i < n; i += 1) total += values[i];
  const mean = total / n;
  if (!Number.isFinite(mean)) {
    return { pValue: 1, lowerCiR: -1, resamplesUsed: 0 };
  }

  const bLen = Math.max(1, Math.min(blockSize, Math.floor(n / 2)));
  const numFullBlocks = Math.floor(n / bLen);
  const rem = n - numFullBlocks * bLen;

  const blockSums = new Float64Array(n);
  let windowSum = 0;
  for (let k = 0; k < bLen; k += 1) windowSum += values[k];
  blockSums[0] = windowSum;
  for (let i = 1; i < n; i += 1) {
    windowSum += values[(i + bLen - 1) % n] - values[i - 1];
    blockSums[i] = windowSum;
  }

  let tailSums: Float64Array | null = null;
  if (rem > 0) {
    tailSums = new Float64Array(n);
    let tailWin = 0;
    for (let k = 0; k < rem; k += 1) tailWin += values[k];
    tailSums[0] = tailWin;
    for (let i = 1; i < n; i += 1) {
      tailWin += values[(i + rem - 1) % n] - values[i - 1];
      tailSums[i] = tailWin;
    }
  }

  const B = Math.max(100, Math.floor(resamples));
  const clampedAlpha = clamp(alphaLowerCi, 1e-7, 0.5);
  const invN = 1 / n;
  const twoMean = 2 * mean;
  const testPositiveMean = mean > 0;
  const rng = createSeededRng(seed + n * 31);

  const earlyStopEnabled = Boolean(options?.allowEarlyNullStop) && B > 500;
  const targetK = Math.max(0, Math.min(B - 1, Math.floor(clampedAlpha * (B - 1))));
  const keepSmall = targetK <= 64;

  const smallest = keepSmall ? new Float64Array(targetK + 1).fill(Infinity) : null;
  let smallestMax = Infinity;
  const allMeans = !keepSmall ? new Float64Array(B) : null;

  let geCount = 0;
  let completed = 0;

  const computeLowerCiAtCompleted = (count: number): number => {
    const kNow = Math.max(0, Math.min(count - 1, Math.floor(clampedAlpha * (count - 1))));
    if (smallest !== null) {
      return smallest[kNow];
    }
    const sub = allMeans!.subarray(0, count).slice();
    sub.sort();
    return sub[kNow];
  };

  for (let rep = 0; rep < B; rep += 1) {
    let sum = 0;
    for (let blk = 0; blk < numFullBlocks; blk += 1) {
      const start = Math.floor(rng() * n);
      sum += blockSums[start];
    }
    if (tailSums !== null) {
      const start = Math.floor(rng() * n);
      sum += tailSums[start];
    }
    const bootMean = sum * invN;
    completed += 1;

    if (testPositiveMean && bootMean >= twoMean) {
      geCount += 1;
    }

    if (smallest !== null) {
      if (bootMean < smallestMax) {
        let pos = targetK;
        while (pos > 0 && bootMean < smallest[pos - 1]) {
          smallest[pos] = smallest[pos - 1];
          pos -= 1;
        }
        smallest[pos] = bootMean;
        smallestMax = smallest[targetK];
      }
    } else if (allMeans !== null) {
      allMeans[rep] = bootMean;
    }

    // Parada antecipada multi-estágio apenas para hipóteses claramente nulas
    // (probabilidade de true p <= 0.05 nos cortes abaixo é < 10^-7; preserva resolução 1/(B+1) nas candidatas).
    if (
      earlyStopEnabled &&
      ((completed === 500 && (!testPositiveMean || geCount >= 60)) ||
        (completed === 2000 && geCount >= 160) ||
        (completed === 6000 && geCount >= 380))
    ) {
      return {
        pValue: testPositiveMean ? (geCount + 1) / (completed + 1) : 1,
        lowerCiR: computeLowerCiAtCompleted(completed),
        resamplesUsed: completed,
      };
    }
  }

  return {
    pValue: testPositiveMean ? (geCount + 1) / (completed + 1) : 1,
    lowerCiR: computeLowerCiAtCompleted(completed),
    resamplesUsed: completed,
  };
}

/**
 * Calcula p-valor unilateral (H0: E[R] <= 0 vs H1: E[R] > 0) via Bootstrap Circular por Blocos
 * centrado na hipótese nula (`x_i - mean(x)`), preservando autocorrelação de curto prazo.
 */
export function computeCircularBlockBootstrapPValue(
  values: number[],
  blockSize = 5,
  resamples = 500,
  seed = 4242
): number {
  return computeCircularBlockBootstrapStats(values, blockSize, resamples, 0.05, seed, {
    allowEarlyNullStop: false,
  }).pValue;
}

function stableSeedForRow(symbol: string, timeframe: string, strategy: string): number {
  const key = `${symbol}::${timeframe}::${strategy}`;
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h % 1_000_000) + 17;
}

/**
 * Avalia UM par `(ativo, timeframe)` nas duas estratégias oficiais usando o motor único do ao vivo,
 * separando estritamente os 70% iniciais dos 30% finais de holdout (sem ajuste de parâmetros).
 *
 * Observação: os p-valores corrigidos para múltiplos testes (`holmAdjustedPValue`,
 * `correctedBootstrapLowerCiR` e `deflatedSharpeProb`) são finalizados em lote via
 * `applyBatchMultipleTestingCorrection` após coletar todas as hipóteses testadas.
 */
export function evaluateBatchSymbolTimeframe(params: {
  symbol: string;
  timeframe: BatchBacktestTimeframe;
  rawCandles: RawOhlcCandle[];
  realMultipliers: number[];
  config: OmniV10RiskConfig;
  realCostStore?: RealCostStore;
  activeSymbolMeta?: DerivActiveSymbolItem;
  fromCache?: boolean;
  dataError?: string | null;
}): BatchBacktestRow[] {
  const {
    symbol,
    timeframe,
    rawCandles,
    realMultipliers,
    config,
    realCostStore,
    activeSymbolMeta,
    fromCache = false,
    dataError = null,
  } = params;

  const hasMults = hasValidLiveMultipliers(realMultipliers);
  const baseSpec = resolveOmniV10AssetSpec(
    symbol,
    activeSymbolMeta,
    hasMults ? realMultipliers : undefined
  );
  const resolvedCosts = realCostStore
    ? resolveEffectiveAssetSpecWithRealCosts(baseSpec, realCostStore)
    : {
        specWithRealCosts: baseSpec,
        costProfile: {
          spreadSource: 'ESTIMATED' as const,
          effectiveSpreadBps: baseSpec.estimatedSpreadBps,
          commissionSource: 'ESTIMATED' as const,
          effectiveCommissionBps: baseSpec.estimatedCommissionBps,
        },
      };
  const spec = resolvedCosts.specWithRealCosts;

  const periodFromTs = rawCandles.length > 0 ? rawCandles[0].timestamp : null;
  const periodToTs = rawCandles.length > 0 ? rawCandles[rawCandles.length - 1].timestamp : null;
  const periodSpanDays =
    periodFromTs !== null && periodToTs !== null && periodToTs > periodFromTs
      ? Number(((periodToTs - periodFromTs) / 86_400_000).toFixed(2))
      : 0;

  const makeEmptyRow = (
    strategy: OmniV10ExecutableStrategy,
    status: BatchBacktestRowStatus,
    reason: string
  ): BatchBacktestRow => ({
    id: `${symbol}::${timeframe}::${strategy}`,
    symbol,
    label: spec.label,
    shortLabel: spec.shortLabel,
    assetClass: spec.assetClass,
    timeframe,
    strategy,
    status,
    periodFromTs,
    periodToTs,
    periodSpanDays,
    candlesCount: rawCandles.length,
    fromCache,
    holdoutFromTs: null,
    holdoutToTs: null,
    holdoutSpanDays: 0,
    holdoutCandlesCount: 0,
    realMultipliers: hasMults ? [...realMultipliers] : [],
    effectiveSpreadBps: Number(resolvedCosts.costProfile.effectiveSpreadBps.toFixed(2)),
    spreadSource: resolvedCosts.costProfile.spreadSource,
    effectiveCommissionBps: Number(resolvedCosts.costProfile.effectiveCommissionBps.toFixed(2)),
    commissionSource: resolvedCosts.costProfile.commissionSource,
    slippageBps: config.paperSlippageBps,
    trades: 0,
    devTrades: 0,
    devExpectancyR: 0,
    netExpectancyR: 0,
    netTotalR: 0,
    winRatePct: 0,
    profitFactor: null,
    profitFactorLabel: '—',
    maxDrawdownR: 0,
    rawBootstrapLowerCiR: 0,
    correctedBootstrapLowerCiR: 0,
    holdoutTrades: 0,
    holdoutExpectancyR: 0,
    holdoutNetR: 0,
    holdoutWinRatePct: 0,
    holdoutMaxDrawdownR: 0,
    holdoutRawLowerCiR: 0,
    holdoutCorrectedLowerCiR: 0,
    rawPValue: 1,
    holmAdjustedPValue: 1,
    deflatedSharpeProb: 0,
    totalHypothesesTested: 1,
    bootstrapResamplesForM: 500,
    blockReason: reason,
    _allR: [],
    _holdoutR: [],
  });

  if (!hasMults) {
    return BATCH_BACKTEST_STRATEGIES.map((strategy) =>
      makeEmptyRow(
        strategy,
        'SEM_MULTIPLIER',
        `Multiplicadores reais (contracts_for) indisponíveis para ${symbol}.`
      )
    );
  }

  if (dataError) {
    return BATCH_BACKTEST_STRATEGIES.map((strategy) =>
      makeEmptyRow(strategy, 'ERRO_DADOS', dataError)
    );
  }

  if (rawCandles.length < 180) {
    return BATCH_BACKTEST_STRATEGIES.map((strategy) =>
      makeEmptyRow(
        strategy,
        'AMOSTRA_INSUFICIENTE',
        `Histórico insuficiente (${rawCandles.length}/180 velas ${timeframe}).`
      )
    );
  }

  const enriched = enrichOmniV10Candles(rawCandles, 14, 20, 1.8, timeframe);
  const uniformCheck = assertUniformTimeframeCandles(enriched, timeframe);
  if (!uniformCheck.valid) {
    return BATCH_BACKTEST_STRATEGIES.map((strategy) =>
      makeEmptyRow(
        strategy,
        'ERRO_DADOS',
        uniformCheck.reason ?? `Velas com espaçamento irregular em ${timeframe}.`
      )
    );
  }

  // Separação estrutural: 70% desenvolvimento (sem ajuste) + 30% holdout final intocado
  const holdoutSplitIdx = Math.floor(enriched.length * (1 - BATCH_BACKTEST_HOLDOUT_RATIO));
  const holdoutSlice = enriched.slice(holdoutSplitIdx);
  const holdoutFromTs = holdoutSlice.length > 0 ? holdoutSlice[0].timestamp : null;
  const holdoutToTs =
    holdoutSlice.length > 0 ? holdoutSlice[holdoutSlice.length - 1].timestamp : null;
  const holdoutSpanDays =
    holdoutFromTs !== null && holdoutToTs !== null && holdoutToTs > holdoutFromTs
      ? Number(((holdoutToTs - holdoutFromTs) / 86_400_000).toFixed(2))
      : 0;

  // Pré-computa Hurst e Entropia causalmente na mesma janela de 121 velas usada pelo motor ao vivo
  const closesAll = enriched.map((c) => c.close);
  const startIndex = 60;
  const preHurst = new Map<number, number>();
  const preEntropy = new Map<number, number>();
  for (let i = startIndex; i < enriched.length; i += 1) {
    const sliceCloses = closesAll.slice(Math.max(0, i - 120), i + 1);
    preHurst.set(i, computeHurstExponent(sliceCloses));
    preEntropy.set(i, computeReturnEntropy(sliceCloses, 64));
  }

  const simConfig = toUnitStakeSimulationConfig(config);

  const rows: BatchBacktestRow[] = [];
  for (const strategy of BATCH_BACKTEST_STRATEGIES) {
    // 1. Janela inicial (70%): estritamente isolada [startIndex, holdoutSplitIdx)
    const devReplay = runUnifiedStrategyReplay({
      candles: enriched,
      spec,
      config: simConfig,
      dataSource: 'DERIV_WS',
      startIndex,
      endIndex: holdoutSplitIdx,
      idPrefix: `batch-dev-${symbol}-${timeframe}-${strategy}`,
      allowedStrategy: strategy,
      precomputedHurst: preHurst,
      precomputedEntropy: preEntropy,
    });

    // 2. Holdout final de 30%: estritamente isolado [holdoutSplitIdx, enriched.length),
    // nunca entra em qualquer ajuste e nunca carrega posição aberta do bloco anterior.
    const holdoutReplay = runUnifiedStrategyReplay({
      candles: enriched,
      spec,
      config: simConfig,
      dataSource: 'DERIV_WS',
      startIndex: holdoutSplitIdx,
      endIndex: enriched.length,
      idPrefix: `batch-ho-${symbol}-${timeframe}-${strategy}`,
      allowedStrategy: strategy,
      precomputedHurst: preHurst,
      precomputedEntropy: preEntropy,
    });

    const devTrades = devReplay.closedTrades;
    const holdoutTrades = holdoutReplay.closedTrades;
    const allTrades = [...devTrades, ...holdoutTrades];

    const devStats = computeTradeSeriesStats(devTrades);
    const holdoutStats = computeTradeSeriesStats(holdoutTrades);
    const allStats = computeTradeSeriesStats(allTrades);

    const seed = stableSeedForRow(symbol, timeframe, strategy);
    const allBlockSize = Math.max(3, Math.round(Math.pow(Math.max(1, allStats.count), 1 / 3)));
    const hoBlockSize = Math.max(2, Math.round(Math.pow(Math.max(1, holdoutStats.count), 1 / 3)));

    const rawBootstrapLowerCiR =
      allStats.count >= 8
        ? computeCircularBlockBootstrapLowerCi(allStats.rValues, allBlockSize, 350, 0.05, seed)
        : -1;
    const holdoutRawLowerCiR =
      holdoutStats.count >= 8
        ? computeCircularBlockBootstrapLowerCi(
            holdoutStats.rValues,
            hoBlockSize,
            350,
            0.05,
            seed + 307
          )
        : -1;

    // P-valor bruto inicial (B=500); na correção do lote é recalculado com B proporcional a M
    const pAll =
      allStats.count >= BATCH_MIN_TOTAL_TRADES
        ? computeCircularBlockBootstrapPValue(allStats.rValues, allBlockSize, 500, seed + 701)
        : 1;
    const pHo =
      holdoutStats.count >= BATCH_MIN_HOLDOUT_TRADES
        ? computeCircularBlockBootstrapPValue(holdoutStats.rValues, hoBlockSize, 500, seed + 911)
        : 1;
    const rawPValue = Math.max(pAll, pHo);
    const hasMeasuredCommission = resolvedCosts.costProfile.commissionSource === 'MEASURED_DERIV';
    const initialStatus: BatchBacktestRowStatus = !hasMeasuredCommission
      ? 'CUSTO_NAO_MEDIDO'
      : allStats.count >= BATCH_MIN_TOTAL_TRADES && holdoutStats.count >= BATCH_MIN_HOLDOUT_TRADES
      ? 'SEM_VANTAGEM'
      : 'AMOSTRA_INSUFICIENTE';

    rows.push({
      id: `${symbol}::${timeframe}::${strategy}`,
      symbol,
      label: spec.label,
      shortLabel: spec.shortLabel,
      assetClass: spec.assetClass,
      timeframe,
      strategy,
      status: initialStatus,
      periodFromTs,
      periodToTs,
      periodSpanDays,
      candlesCount: enriched.length,
      fromCache,
      holdoutFromTs,
      holdoutToTs,
      holdoutSpanDays,
      holdoutCandlesCount: holdoutSlice.length,
      realMultipliers: [...realMultipliers],
      effectiveSpreadBps: Number(resolvedCosts.costProfile.effectiveSpreadBps.toFixed(2)),
      spreadSource: resolvedCosts.costProfile.spreadSource,
      effectiveCommissionBps: Number(resolvedCosts.costProfile.effectiveCommissionBps.toFixed(2)),
      commissionSource: resolvedCosts.costProfile.commissionSource,
      slippageBps: config.paperSlippageBps,
      trades: allStats.count,
      devTrades: devStats.count,
      devExpectancyR: Number(devStats.expectancyR.toFixed(3)),
      netExpectancyR: Number(allStats.expectancyR.toFixed(3)),
      netTotalR: Number(allStats.netR.toFixed(2)),
      winRatePct: Number(allStats.winRatePct.toFixed(1)),
      profitFactor: allStats.profitFactor,
      profitFactorLabel: allStats.profitFactorLabel,
      maxDrawdownR: Number(allStats.maxDrawdownR.toFixed(2)),
      rawBootstrapLowerCiR: Number(rawBootstrapLowerCiR.toFixed(3)),
      correctedBootstrapLowerCiR: Number(rawBootstrapLowerCiR.toFixed(3)),
      holdoutTrades: holdoutStats.count,
      holdoutExpectancyR: Number(holdoutStats.expectancyR.toFixed(3)),
      holdoutNetR: Number(holdoutStats.netR.toFixed(2)),
      holdoutWinRatePct: Number(holdoutStats.winRatePct.toFixed(1)),
      holdoutMaxDrawdownR: Number(holdoutStats.maxDrawdownR.toFixed(2)),
      holdoutRawLowerCiR: Number(holdoutRawLowerCiR.toFixed(3)),
      holdoutCorrectedLowerCiR: Number(holdoutRawLowerCiR.toFixed(3)),
      rawPValue: Number(rawPValue.toFixed(6)),
      holmAdjustedPValue: Number(rawPValue.toFixed(6)),
      deflatedSharpeProb: 0,
      totalHypothesesTested: 1,
      bootstrapResamplesForM: 500,
      blockReason: !hasMeasuredCommission
        ? 'Custo não medido: comissão real via proposal Deriv indisponível — linha não pode ser aprovada com estimativa.'
        : null,
      _allR: allStats.rValues,
      _holdoutR: holdoutStats.rValues,
    });
  }

  return rows;
}

/**
 * Aplica correção rigorosa para múltiplos testes (Holm-Bonferroni step-down + alfa ajustado no
 * bootstrap circular por blocos + Deflated Sharpe Ratio) sobre TODAS as linhas avaliadas no lote.
 *
 * Controle de FWER <= 5% sob passeio aleatório com resolução proporcional a M:
 * - Recalcula o p-valor bruto de cada hipótese usando `B = computeBatchBootstrapResamplesForM(M, alpha)`,
 *   garantindo `1 / (B + 1) << alpha / M`.
 * - Exige simultaneamente para APROVADO:
 *   1) Comissão real medida (`commissionSource === 'MEASURED_DERIV'`), senão marca `CUSTO_NAO_MEDIDO`,
 *   2) Amostra mínima rigorosa no holdout (`holdoutTrades >= 200` e `trades >= 200`),
 *   3) `correctedBootstrapLowerCiR > 0` no alfa ajustado por M,
 *   4) `holdoutCorrectedLowerCiR > 0` e `holdoutExpectancyR > 0` no holdout final de 30% intocado,
 *   5) `holmAdjustedPValue <= 0.05` (step-down Holm-Bonferroni sem arredondamento precoce),
 *   6) `deflatedSharpeProb >= 0.95` penalizado por M tentativas.
 */
export function applyBatchMultipleTestingCorrection(
  rawRows: BatchBacktestRow[],
  options?: { alpha?: number; overrideTotalHypotheses?: number }
): BatchBacktestRow[] {
  const familyAlpha = clamp(options?.alpha ?? 0.05, 0.001, 0.1);
  const testedCandidates = rawRows.filter(
    (r) => r.status !== 'SEM_MULTIPLIER' && r.status !== 'ERRO_DADOS'
  );
  const totalHypotheses = Math.max(
    1,
    options?.overrideTotalHypotheses ?? testedCandidates.length
  );

  // Alfa conservador corrigido por Šidák (sem piso artificial 0.0005 que afrouxaria M grande)
  const alphaCorrected = clamp(
    1 - Math.pow(1 - familyAlpha, 1 / totalHypotheses),
    1e-6,
    familyAlpha
  );
  // B proporcional a M para garantir resolução 1/(B+1) bem abaixo de alpha/M (10x mais fino)
  const bootstrapResamplesForM = computeBatchBootstrapResamplesForM(totalHypotheses, familyAlpha);

  interface RecomputedRowMetrics {
    rawPValue: number;
    correctedBootstrapLowerCiR: number;
    holdoutCorrectedLowerCiR: number;
    deflatedSharpeProb: number;
  }

  const recomputedByIdx = new Map<number, RecomputedRowMetrics>();

  // Passo 1: Recalcula p-valor e CIs corrigidos com B proporcional a M para todas as hipóteses testadas.
  // Avalia o holdout primeiro: se o holdout já reprovou (p > alpha ou CI <= 0), a série completa só precisa
  // de 500 reamostragens para exibir o CI sem alterar p_Holm <= alpha nem qualquer aprovação.
  for (let idx = 0; idx < rawRows.length; idx += 1) {
    const row = rawRows[idx];
    if (row.status === 'SEM_MULTIPLIER' || row.status === 'ERRO_DADOS') continue;

    const allR = row._allR ?? [];
    const holdoutR = row._holdoutR ?? [];
    const seed = stableSeedForRow(row.symbol, row.timeframe, row.strategy);
    const allBlockSize = Math.max(3, Math.round(Math.pow(Math.max(1, allR.length), 1 / 3)));
    const hoBlockSize = Math.max(2, Math.round(Math.pow(Math.max(1, holdoutR.length), 1 / 3)));
    const hasSampleForP =
      allR.length >= BATCH_MIN_TOTAL_TRADES && holdoutR.length >= BATCH_MIN_HOLDOUT_TRADES;
    const eligibleForFullB =
      hasSampleForP && row.commissionSource === 'MEASURED_DERIV';

    const hoBoot =
      holdoutR.length >= 8
        ? computeCircularBlockBootstrapStats(
            holdoutR,
            hoBlockSize,
            eligibleForFullB ? bootstrapResamplesForM : Math.min(500, bootstrapResamplesForM),
            alphaCorrected,
            seed + 523,
            { allowEarlyNullStop: true }
          )
        : { pValue: 1, lowerCiR: -1, resamplesUsed: 0 };

    const holdoutStillCandidate =
      eligibleForFullB && hoBoot.pValue <= familyAlpha && hoBoot.lowerCiR > 0;

    const allBoot =
      allR.length >= 8
        ? computeCircularBlockBootstrapStats(
            allR,
            allBlockSize,
            holdoutStillCandidate ? bootstrapResamplesForM : Math.min(500, bootstrapResamplesForM),
            alphaCorrected,
            seed + 131,
            { allowEarlyNullStop: true }
          )
        : { pValue: 1, lowerCiR: -1, resamplesUsed: 0 };

    const rawPValue =
      allR.length > 0 && holdoutR.length > 0
        ? hasSampleForP
          ? Math.max(allBoot.pValue, hoBoot.pValue)
          : 1
        : row.rawPValue;

    const deflatedSharpeProb = computeDeflatedSharpeProbability(allR, totalHypotheses);

    recomputedByIdx.set(idx, {
      rawPValue,
      correctedBootstrapLowerCiR: allBoot.lowerCiR,
      holdoutCorrectedLowerCiR: hoBoot.lowerCiR,
      deflatedSharpeProb,
    });
  }

  // Passo 2: Ordena todas as hipóteses testadas pelo rawPValue recalculado (precisão total) para Holm-Bonferroni
  const rankedIndices = rawRows
    .map((row, idx) => ({ row, idx, rawPValue: recomputedByIdx.get(idx)?.rawPValue ?? 1 }))
    .filter(({ row }) => row.status !== 'SEM_MULTIPLIER' && row.status !== 'ERRO_DADOS')
    .sort((a, b) => a.rawPValue - b.rawPValue);

  const holmByIdx = new Map<number, number>();
  let runningMax = 0;
  for (let rank = 0; rank < rankedIndices.length; rank += 1) {
    const { rawPValue, idx } = rankedIndices[rank];
    const remaining = Math.max(1, totalHypotheses - rank);
    const adjusted = Math.min(1, Math.max(runningMax, rawPValue * remaining));
    runningMax = adjusted;
    holmByIdx.set(idx, adjusted);
  }

  return rawRows.map((row, idx) => {
    if (row.status === 'SEM_MULTIPLIER' || row.status === 'ERRO_DADOS') {
      return {
        ...row,
        totalHypothesesTested: totalHypotheses,
        bootstrapResamplesForM,
      };
    }

    const metrics = recomputedByIdx.get(idx)!;
    const {
      rawPValue,
      correctedBootstrapLowerCiR,
      holdoutCorrectedLowerCiR,
      deflatedSharpeProb,
    } = metrics;
    const holmAdjustedPValue = holmByIdx.get(idx) ?? 1;

    const hasMeasuredCommission = row.commissionSource === 'MEASURED_DERIV';
    const hasMinSample =
      row.trades >= BATCH_MIN_TOTAL_TRADES && row.holdoutTrades >= BATCH_MIN_HOLDOUT_TRADES;

    let status: BatchBacktestRowStatus;
    let blockReason: string | null = null;

    if (!hasMeasuredCommission) {
      status = 'CUSTO_NAO_MEDIDO';
      blockReason =
        'Custo não medido: comissão real via proposal Deriv indisponível — linha não pode ser aprovada com estimativa.';
    } else if (!hasMinSample) {
      status = 'AMOSTRA_INSUFICIENTE';
      blockReason = `Amostra insuficiente no holdout 30% (${row.holdoutTrades}/${BATCH_MIN_HOLDOUT_TRADES} trades; total ${row.trades}/${BATCH_MIN_TOTAL_TRADES})`;
    } else if (
      correctedBootstrapLowerCiR > 0 &&
      holdoutCorrectedLowerCiR > 0 &&
      row.holdoutExpectancyR > 0 &&
      holmAdjustedPValue <= familyAlpha &&
      deflatedSharpeProb >= 0.95
    ) {
      status = 'APROVADO';
      blockReason = null;
    } else {
      status = 'SEM_VANTAGEM';
      if (correctedBootstrapLowerCiR <= 0) {
        blockReason = `CI inferior corrigido (${correctedBootstrapLowerCiR.toFixed(3)}R) <= 0 (M=${totalHypotheses})`;
      } else if (holdoutCorrectedLowerCiR <= 0 || row.holdoutExpectancyR <= 0) {
        blockReason = `Holdout 30% não confirmou vantagem líquida (E[R]=${row.holdoutExpectancyR.toFixed(3)}R, CI=${holdoutCorrectedLowerCiR.toFixed(3)}R)`;
      } else if (holmAdjustedPValue > familyAlpha) {
        blockReason = `Holm-Bonferroni p=${holmAdjustedPValue.toFixed(4)} > ${familyAlpha}`;
      } else {
        blockReason = `Deflated Sharpe ${(deflatedSharpeProb * 100).toFixed(1)}% < 95% (M=${totalHypotheses})`;
      }
    }

    return {
      ...row,
      status,
      rawPValue: Number(rawPValue.toFixed(6)),
      correctedBootstrapLowerCiR: Number(correctedBootstrapLowerCiR.toFixed(3)),
      holdoutCorrectedLowerCiR: Number(holdoutCorrectedLowerCiR.toFixed(3)),
      holmAdjustedPValue: Number(holmAdjustedPValue.toFixed(6)),
      deflatedSharpeProb: Number(deflatedSharpeProb.toFixed(3)),
      totalHypothesesTested: totalHypotheses,
      bootstrapResamplesForM,
      blockReason,
    };
  });
}

export function buildBatchBacktestSummary(params: {
  startedAt: number;
  completedAt: number;
  timeframes: BatchBacktestTimeframe[];
  totalMultiplierAssets: number;
  totalSymbolTimeframePairs: number;
  cacheHits: number;
  networkDownloads: number;
  rawRows: BatchBacktestRow[];
}): BatchBacktestSummary {
  const correctedRows = applyBatchMultipleTestingCorrection(params.rawRows).sort((a, b) => {
    const rank: Record<BatchBacktestRowStatus, number> = {
      APROVADO: 5,
      SEM_VANTAGEM: 4,
      CUSTO_NAO_MEDIDO: 3,
      AMOSTRA_INSUFICIENTE: 2,
      SEM_MULTIPLIER: 1,
      ERRO_DADOS: 0,
    };
    if (rank[b.status] !== rank[a.status]) return rank[b.status] - rank[a.status];
    if (b.correctedBootstrapLowerCiR !== a.correctedBootstrapLowerCiR) {
      return b.correctedBootstrapLowerCiR - a.correctedBootstrapLowerCiR;
    }
    if (b.holdoutExpectancyR !== a.holdoutExpectancyR) {
      return b.holdoutExpectancyR - a.holdoutExpectancyR;
    }
    return b.netExpectancyR - a.netExpectancyR;
  });

  let globalFrom: number | null = null;
  let globalTo: number | null = null;
  let approvedRows = 0;
  let noEdgeRows = 0;
  let insufficientSampleRows = 0;
  let unmeasuredCostRows = 0;
  let errorRows = 0;

  for (const r of correctedRows) {
    if (r.periodFromTs !== null && (globalFrom === null || r.periodFromTs < globalFrom)) {
      globalFrom = r.periodFromTs;
    }
    if (r.periodToTs !== null && (globalTo === null || r.periodToTs > globalTo)) {
      globalTo = r.periodToTs;
    }
    if (r.status === 'APROVADO') approvedRows += 1;
    else if (r.status === 'SEM_VANTAGEM') noEdgeRows += 1;
    else if (r.status === 'CUSTO_NAO_MEDIDO') unmeasuredCostRows += 1;
    else if (r.status === 'AMOSTRA_INSUFICIENTE') insufficientSampleRows += 1;
    else errorRows += 1;
  }

  const totalHypothesesTested = correctedRows.filter(
    (r) => r.status !== 'SEM_MULTIPLIER' && r.status !== 'ERRO_DADOS'
  ).length;

  return {
    startedAt: params.startedAt,
    completedAt: params.completedAt,
    timeframes: [...params.timeframes],
    holdoutRatio: BATCH_BACKTEST_HOLDOUT_RATIO,
    totalMultiplierAssets: params.totalMultiplierAssets,
    totalSymbolTimeframePairs: params.totalSymbolTimeframePairs,
    cacheHits: params.cacheHits,
    networkDownloads: params.networkDownloads,
    totalHypothesesTested,
    approvedRows,
    noEdgeRows,
    insufficientSampleRows,
    unmeasuredCostRows,
    errorRows,
    globalPeriodFromTs: globalFrom,
    globalPeriodToTs: globalTo,
    rows: correctedRows,
  };
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatUtcIsoOrEmpty(ts: number | null): string {
  if (ts === null || !Number.isFinite(ts)) return '';
  try {
    return new Date(ts).toISOString();
  } catch {
    return '';
  }
}

/**
 * Gera CSV completo por ativo, timeframe e estratégia com todas as métricas obrigatórias
 * (trades, E[R] líquido, limite inferior, drawdown máximo, resultado no holdout 30%, período e custos).
 */
export function buildBatchBacktestCsv(rows: BatchBacktestRow[]): string {
  const headers = [
    'Ativo',
    'Nome',
    'Classe',
    'Timeframe',
    'Estrategia',
    'Status',
    'Trades',
    'ER_Liquido',
    'Limite_Inferior_Corrigido_R',
    'Limite_Inferior_Bruto_R',
    'Drawdown_Max_R',
    'Holdout_30_Trades',
    'Holdout_30_ER_Liquido',
    'Holdout_30_Limite_Inferior_Corrigido_R',
    'Holdout_30_Drawdown_Max_R',
    'Holdout_30_Net_R',
    'Net_Total_R',
    'WinRate_Pct',
    'Profit_Factor',
    'P_Holm',
    'DSR_Prob',
    'Hipoteses_Testadas_M',
    'Periodo_Inicio_UTC',
    'Periodo_Fim_UTC',
    'Periodo_Dias',
    'Velas_Obtidas',
    'Holdout_Inicio_UTC',
    'Holdout_Fim_UTC',
    'Origem_Dados',
    'Multiplicadores_Reais',
    'Spread_Bps_Efetivo',
    'Fonte_Spread',
    'Comissao_Bps_Efetiva',
    'Fonte_Comissao',
    'Slippage_Bps',
    'Motivo_Bloqueio',
  ];

  const lines = [headers.join(',')];
  for (const r of rows) {
    const line = [
      r.symbol,
      r.label,
      r.assetClass,
      r.timeframe,
      r.strategy,
      r.status,
      r.trades,
      r.netExpectancyR.toFixed(3),
      r.correctedBootstrapLowerCiR.toFixed(3),
      r.rawBootstrapLowerCiR.toFixed(3),
      r.maxDrawdownR.toFixed(2),
      r.holdoutTrades,
      r.holdoutExpectancyR.toFixed(3),
      r.holdoutCorrectedLowerCiR.toFixed(3),
      r.holdoutMaxDrawdownR.toFixed(2),
      r.holdoutNetR.toFixed(2),
      r.netTotalR.toFixed(2),
      r.winRatePct.toFixed(1),
      r.profitFactorLabel,
      r.holmAdjustedPValue.toFixed(6),
      r.deflatedSharpeProb.toFixed(3),
      r.totalHypothesesTested,
      formatUtcIsoOrEmpty(r.periodFromTs),
      formatUtcIsoOrEmpty(r.periodToTs),
      r.periodSpanDays.toFixed(2),
      r.candlesCount,
      formatUtcIsoOrEmpty(r.holdoutFromTs),
      formatUtcIsoOrEmpty(r.holdoutToTs),
      r.fromCache ? 'CACHE_LOCAL' : 'DERIV_WS',
      r.realMultipliers.join('|'),
      r.effectiveSpreadBps.toFixed(2),
      r.spreadSource,
      r.effectiveCommissionBps.toFixed(2),
      r.commissionSource,
      r.slippageBps.toFixed(2),
      r.blockReason ?? '',
    ].map(escapeCsvCell);
    lines.push(line.join(','));
  }

  return `\uFEFF${lines.join('\r\n')}`;
}
