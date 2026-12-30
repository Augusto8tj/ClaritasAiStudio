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

/** Mínimo de trades para avaliar significância estatística sem cair em ruído de micro-amostra. */
export const BATCH_MIN_TOTAL_TRADES = 30;
export const BATCH_MIN_HOLDOUT_TRADES = 15;

export type BatchBacktestRowStatus =
  | 'APROVADO'
  | 'SEM_VANTAGEM'
  | 'AMOSTRA_INSUFICIENTE'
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
 * Calcula p-valor unilateral (H0: E[R] <= 0 vs H1: E[R] > 0) via Bootstrap Circular por Blocos
 * centrado na hipótese nula (`x_i - mean(x)`), preservando autocorrelação de curto prazo.
 */
export function computeCircularBlockBootstrapPValue(
  values: number[],
  blockSize = 5,
  resamples = 500,
  seed = 4242
): number {
  const n = values.length;
  if (n < 6) return 1;
  const mean = values.reduce((s, v) => s + v, 0) / n;
  if (!Number.isFinite(mean) || mean <= 0) return 1;

  const centered = values.map((v) => v - mean);
  const bLen = Math.max(1, Math.min(blockSize, Math.floor(n / 2)));
  const rng = createSeededRng(seed + n * 31);

  let geCount = 0;
  for (let rep = 0; rep < resamples; rep += 1) {
    let sum = 0;
    let filled = 0;
    while (filled < n) {
      const start = Math.floor(rng() * n);
      for (let k = 0; k < bLen && filled < n; k += 1) {
        sum += centered[(start + k) % n];
        filled += 1;
      }
    }
    if (sum / n >= mean) {
      geCount += 1;
    }
  }

  // Correção de Phipson-Smyth (+1)/(B+1) evita p-valor artificialmente 0
  return (geCount + 1) / (resamples + 1);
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

    // P-valor bruto do holdout combinado com amostra completa (toma o pior dos dois para não passar sorte em uma ponta)
    const pAll =
      allStats.count >= BATCH_MIN_TOTAL_TRADES
        ? computeCircularBlockBootstrapPValue(allStats.rValues, allBlockSize, 500, seed + 701)
        : 1;
    const pHo =
      holdoutStats.count >= BATCH_MIN_HOLDOUT_TRADES
        ? computeCircularBlockBootstrapPValue(holdoutStats.rValues, hoBlockSize, 500, seed + 911)
        : 1;
    const rawPValue = Math.max(pAll, pHo);

    rows.push({
      id: `${symbol}::${timeframe}::${strategy}`,
      symbol,
      label: spec.label,
      shortLabel: spec.shortLabel,
      assetClass: spec.assetClass,
      timeframe,
      strategy,
      status:
        allStats.count >= BATCH_MIN_TOTAL_TRADES && holdoutStats.count >= BATCH_MIN_HOLDOUT_TRADES
          ? 'SEM_VANTAGEM'
          : 'AMOSTRA_INSUFICIENTE',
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
      rawPValue: Number(rawPValue.toFixed(4)),
      holmAdjustedPValue: Number(rawPValue.toFixed(4)),
      deflatedSharpeProb: 0,
      totalHypothesesTested: 1,
      blockReason: null,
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
 * Controle de FWER <= 5% sob passeio aleatório:
 * - Considera M = total de hipóteses testadas (`ativo × timeframe × estratégia` avaliadas).
 * - Exige simultaneamente:
 *   1) Amostra mínima (`trades >= 30` e `holdoutTrades >= 15`),
 *   2) `correctedBootstrapLowerCiR > 0` no alfa ajustado por M,
 *   3) `holdoutCorrectedLowerCiR > 0` no holdout final de 30% intocado,
 *   4) `holmAdjustedPValue <= 0.05` (step-down Holm-Bonferroni),
 *   5) `deflatedSharpeProb >= 0.95` penalizado por M tentativas.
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

  // Ordena todas as hipóteses testadas por rawPValue crescente para Holm-Bonferroni step-down
  const rankedIndices = rawRows
    .map((row, idx) => ({ row, idx }))
    .filter(({ row }) => row.status !== 'SEM_MULTIPLIER' && row.status !== 'ERRO_DADOS')
    .sort((a, b) => a.row.rawPValue - b.row.rawPValue);

  const holmByIdx = new Map<number, number>();
  let runningMax = 0;
  for (let rank = 0; rank < rankedIndices.length; rank += 1) {
    const { row, idx } = rankedIndices[rank];
    const remaining = Math.max(1, totalHypotheses - rank);
    const adjusted = Math.min(1, Math.max(runningMax, row.rawPValue * remaining));
    runningMax = adjusted;
    holmByIdx.set(idx, adjusted);
  }

  // Alfa conservador corrigido para o limite inferior do bootstrap por blocos (Šidák / Bonferroni)
  const alphaCorrected = clamp(
    1 - Math.pow(1 - familyAlpha, 1 / totalHypotheses),
    0.0005,
    familyAlpha
  );
  // Quantidade de reamostragens suficiente para estabilizar a cauda inferior em alphaCorrected
  const correctedResamples = Math.min(1600, Math.max(400, Math.ceil(4 / alphaCorrected)));

  return rawRows.map((row, idx) => {
    if (row.status === 'SEM_MULTIPLIER' || row.status === 'ERRO_DADOS') {
      return {
        ...row,
        totalHypothesesTested: totalHypotheses,
      };
    }

    const allR = row._allR ?? [];
    const holdoutR = row._holdoutR ?? [];
    const seed = stableSeedForRow(row.symbol, row.timeframe, row.strategy);
    const allBlockSize = Math.max(3, Math.round(Math.pow(Math.max(1, allR.length), 1 / 3)));
    const hoBlockSize = Math.max(2, Math.round(Math.pow(Math.max(1, holdoutR.length), 1 / 3)));

    const correctedBootstrapLowerCiR =
      allR.length >= 8
        ? computeCircularBlockBootstrapLowerCi(
            allR,
            allBlockSize,
            correctedResamples,
            alphaCorrected,
            seed + 131
          )
        : -1;

    const holdoutCorrectedLowerCiR =
      holdoutR.length >= 8
        ? computeCircularBlockBootstrapLowerCi(
            holdoutR,
            hoBlockSize,
            correctedResamples,
            alphaCorrected,
            seed + 523
          )
        : -1;

    const deflatedSharpeProb = computeDeflatedSharpeProbability(allR, totalHypotheses);
    const holmAdjustedPValue = holmByIdx.get(idx) ?? 1;

    const hasMinSample =
      row.trades >= BATCH_MIN_TOTAL_TRADES && row.holdoutTrades >= BATCH_MIN_HOLDOUT_TRADES;

    let status: BatchBacktestRowStatus;
    let blockReason: string | null = null;

    if (!hasMinSample) {
      status = 'AMOSTRA_INSUFICIENTE';
      blockReason = `Amostra insuficiente (total ${row.trades}/${BATCH_MIN_TOTAL_TRADES}, holdout 30% ${row.holdoutTrades}/${BATCH_MIN_HOLDOUT_TRADES})`;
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
        blockReason = `Holm-Bonferroni p=${holmAdjustedPValue.toFixed(3)} > ${familyAlpha}`;
      } else {
        blockReason = `Deflated Sharpe ${(deflatedSharpeProb * 100).toFixed(1)}% < 95% (M=${totalHypotheses})`;
      }
    }

    return {
      ...row,
      status,
      correctedBootstrapLowerCiR: Number(correctedBootstrapLowerCiR.toFixed(3)),
      holdoutCorrectedLowerCiR: Number(holdoutCorrectedLowerCiR.toFixed(3)),
      holmAdjustedPValue: Number(holmAdjustedPValue.toFixed(4)),
      deflatedSharpeProb: Number(deflatedSharpeProb.toFixed(3)),
      totalHypothesesTested: totalHypotheses,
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
      APROVADO: 4,
      SEM_VANTAGEM: 3,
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
      r.holmAdjustedPValue.toFixed(4),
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
