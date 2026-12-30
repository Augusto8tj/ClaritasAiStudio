import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyBatchMultipleTestingCorrection,
  BATCH_BACKTEST_HOLDOUT_RATIO,
  BATCH_BACKTEST_TIMEFRAMES,
  BATCH_MIN_HOLDOUT_TRADES,
  BATCH_MIN_TOTAL_TRADES,
  buildBatchBacktestCsv,
  buildBatchBacktestSummary,
  computeBatchBootstrapResamplesForM,
  computeCircularBlockBootstrapPValue,
  evaluateBatchSymbolTimeframe,
  type BatchBacktestRow,
  type BatchBacktestTimeframe,
} from '@/engines/omni-v10-batch-backtest';
import {
  clearBatchHistoryCache,
  getBatchHistoryCacheStats,
  runBatchBacktestOverDeriv,
} from '@/services/omni-v10-batch-history-service';
import {
  createSeededRng,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  MAX_ALLOWED_COST_TO_STOP_RATIO,
  OMNI_V10_TIMEFRAME_SECONDS,
} from '@/engines/omni-v10-quant-engine';
import {
  createEmptyRealCostStore,
  recordMeasuredCommission,
  recordMeasuredSpread,
} from '@/engines/omni-v10-real-costs';
import {
  REAL_PILOT_FIXED_MAX_POSITIONS,
  REAL_PILOT_FIXED_STAKE_USD,
  REAL_PILOT_MAX_CUMULATIVE_LOSS_USD,
  REAL_PILOT_MAX_TRADES,
} from '@/engines/omni-v10-real-pilot';
import type { RawOhlcCandle } from '@/services/omni-v10-deriv-bridge';
import type { DerivActiveSymbolItem } from '@/types/omni-desk-v10';

function generateRandomWalkCandles(params: {
  count: number;
  timeframe: BatchBacktestTimeframe;
  seed: number;
  startPrice?: number;
  barVolPct?: number;
}): RawOhlcCandle[] {
  const { count, timeframe, seed, startPrice = 1000, barVolPct = 0.004 } = params;
  const rng = createSeededRng(seed);
  const stepMs = OMNI_V10_TIMEFRAME_SECONDS[timeframe] * 1000;
  const baseTs = Date.UTC(2025, 0, 1, 0, 0, 0);
  const candles: RawOhlcCandle[] = [];
  let price = startPrice;

  const nextNormal = () => {
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  for (let i = 0; i < count; i += 1) {
    const open = price;
    const ret = nextNormal() * barVolPct;
    const close = Math.max(1, open * Math.exp(ret));
    const wickUp = Math.abs(nextNormal()) * barVolPct * 0.45 * Math.max(open, close);
    const wickDn = Math.abs(nextNormal()) * barVolPct * 0.45 * Math.min(open, close);
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(0.5, Math.min(open, close) - wickDn);
    price = close;
    candles.push({
      timestamp: baseTs + i * stepMs,
      open,
      high,
      low,
      close,
    });
  }
  return candles;
}

function generateNormalRSeries(params: {
  count: number;
  mean: number;
  std: number;
  seed: number;
}): number[] {
  const rng = createSeededRng(params.seed);
  const out: number[] = [];
  for (let i = 0; i < params.count; i += 1) {
    const u1 = Math.max(1e-9, rng());
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    out.push(params.mean + z * params.std);
  }
  return out;
}

function makeSyntheticBatchRow(params: {
  template: BatchBacktestRow;
  id: string;
  symbol: string;
  allR: number[];
  holdoutCount: number;
  commissionSource?: 'MEASURED_DERIV' | 'ESTIMATED';
}): BatchBacktestRow {
  const {
    template,
    id,
    symbol,
    allR,
    holdoutCount,
    commissionSource = 'MEASURED_DERIV',
  } = params;
  const hoR = allR.slice(-holdoutCount);
  const netExpectancyR = allR.length > 0 ? allR.reduce((s, v) => s + v, 0) / allR.length : 0;
  const holdoutExpectancyR = hoR.length > 0 ? hoR.reduce((s, v) => s + v, 0) / hoR.length : 0;

  return {
    ...template,
    id,
    symbol,
    status: commissionSource === 'MEASURED_DERIV' ? 'SEM_VANTAGEM' : 'CUSTO_NAO_MEDIDO',
    commissionSource,
    trades: allR.length,
    devTrades: Math.max(0, allR.length - hoR.length),
    holdoutTrades: hoR.length,
    netExpectancyR: Number(netExpectancyR.toFixed(3)),
    holdoutExpectancyR: Number(holdoutExpectancyR.toFixed(3)),
    rawPValue: 0.5, // intencionalmente desatualizado — deve ser recalculado em applyBatchMultipleTestingCorrection
    _allR: allR,
    _holdoutR: hoR,
  };
}

describe('Backtest em Lote (Somente Leitura · M15/H1/H4 · Holdout 30% >= 200 · Múltiplos Testes)', () => {
  beforeEach(async () => {
    await clearBatchHistoryCache();
  });

  it('1. descobre apenas ativos com Multiplier, mede comissão via proposal, pagina todo o histórico (M15/H1/H4) e reutiliza cache local', async () => {
    expect(BATCH_BACKTEST_TIMEFRAMES).toEqual(['M15', 'H1', 'H4']);
    expect(BATCH_BACKTEST_HOLDOUT_RATIO).toBe(0.3);
    expect(BATCH_MIN_HOLDOUT_TRADES).toBe(200);
    expect(BATCH_MIN_TOTAL_TRADES).toBe(200);

    const activeSymbols: DerivActiveSymbolItem[] = [
      {
        symbol: 'JD100',
        displayName: 'Jump 100 Index',
        market: 'synthetic_index',
        submarket: 'random_index',
        pipSize: 0.01,
        exchangeIsOpen: true,
        isTradingSuspended: false,
      },
      {
        symbol: 'NO_MULT_SYM',
        displayName: 'Ativo Sem Multiplier',
        market: 'forex',
        submarket: 'major_pairs',
        pipSize: 0.0001,
        exchangeIsOpen: true,
        isTradingSuspended: false,
      },
    ];

    const seriesByTf: Record<BatchBacktestTimeframe, RawOhlcCandle[]> = {
      M15: generateRandomWalkCandles({ count: 300, timeframe: 'M15', seed: 101 }),
      H1: generateRandomWalkCandles({ count: 300, timeframe: 'H1', seed: 202 }),
      H4: generateRandomWalkCandles({ count: 300, timeframe: 'H4', seed: 303 }),
    };

    let pageFetchCalls = 0;
    let proposalCalls = 0;
    const pageFetcher = async ({
      timeframe,
      endCursor,
    }: {
      symbol: string;
      timeframe: BatchBacktestTimeframe;
      endCursor: 'latest' | number;
      pageSize: number;
    }): Promise<RawOhlcCandle[]> => {
      pageFetchCalls += 1;
      const full = seriesByTf[timeframe];
      if (endCursor === 'latest') {
        return full.slice(150);
      }
      return full.filter((c) => Math.floor(c.timestamp / 1000) <= endCursor);
    };

    const cfFetcher = async (symbol: string) => {
      if (symbol === 'JD100') {
        return {
          symbol,
          status: 'MULTIPLIER_READY' as const,
          hasMultiplier: true,
          supportedMultipliers: [10, 20, 30, 50, 100],
          reason: null,
        };
      }
      return {
        symbol,
        status: 'NO_MULTIPLIER' as const,
        hasMultiplier: false,
        supportedMultipliers: [],
        reason: 'Sem Multiplier',
      };
    };

    // Comissão real do JD100 (~3x a estimativa: $0.045 em stake $10 x10 = 4.5 bps)
    const proposalFetcher = async () => {
      proposalCalls += 1;
      return 0.045;
    };

    // 1ª execução: baixa paginado + mede comissão via proposal + grava cache local
    const firstRun = await runBatchBacktestOverDeriv({
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      activeSymbols,
      timeframes: BATCH_BACKTEST_TIMEFRAMES,
      minRequestIntervalMs: 0,
      contractsForFetcher: cfFetcher,
      proposalCommissionFetcher: proposalFetcher,
      candlesPageFetcher: pageFetcher,
    });

    expect(firstRun.totalMultiplierAssets).toBe(1);
    expect(firstRun.totalSymbolTimeframePairs).toBe(3);
    expect(firstRun.rows).toHaveLength(6);
    expect(firstRun.networkDownloads).toBe(3);
    expect(firstRun.cacheHits).toBe(0);
    expect(pageFetchCalls).toBeGreaterThanOrEqual(6);
    expect(proposalCalls).toBe(1); // uma cotação proposal por ativo Multiplier

    for (const tf of BATCH_BACKTEST_TIMEFRAMES) {
      const tfRows = firstRun.rows.filter((r) => r.timeframe === tf);
      expect(tfRows).toHaveLength(2);
      for (const row of tfRows) {
        expect(row.candlesCount).toBe(300);
        expect(row.holdoutCandlesCount).toBe(90);
        expect(row.periodFromTs).toBe(seriesByTf[tf][0].timestamp);
        expect(row.periodToTs).toBe(seriesByTf[tf][299].timestamp);
        expect(row.periodSpanDays).toBeGreaterThan(0);
        expect(row.holdoutFromTs).toBe(seriesByTf[tf][210].timestamp);
        expect(row.realMultipliers).toEqual([10, 20, 30, 50, 100]);
        expect(row.commissionSource).toBe('MEASURED_DERIV');
        expect(row.effectiveCommissionBps).toBeCloseTo(4.5, 1);
        expect(row.fromCache).toBe(false);
      }
    }

    const cacheStats = await getBatchHistoryCacheStats();
    expect(cacheStats.candleSeriesCount).toBe(3);
    expect(cacheStats.totalCachedCandles).toBe(900);

    // 2ª execução: reutiliza 100% do cache local (velas, contracts_for e comissão proposal)
    pageFetchCalls = 0;
    proposalCalls = 0;
    const secondRun = await runBatchBacktestOverDeriv({
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      activeSymbols,
      timeframes: BATCH_BACKTEST_TIMEFRAMES,
      minRequestIntervalMs: 0,
      contractsForFetcher: cfFetcher,
      proposalCommissionFetcher: proposalFetcher,
      candlesPageFetcher: pageFetcher,
    });

    expect(pageFetchCalls).toBe(0);
    expect(proposalCalls).toBe(0);
    expect(secondRun.cacheHits).toBe(3);
    expect(secondRun.networkDownloads).toBe(0);
    expect(secondRun.rows.every((r) => r.fromCache && r.commissionSource === 'MEASURED_DERIV')).toBe(
      true
    );
  });

  it('2. sem comissão medida via proposal marca a linha como CUSTO_NAO_MEDIDO e nunca aprova (mesmo com vantagem forte e >= 200 trades no holdout)', () => {
    let realCostStore = createEmptyRealCostStore();
    for (const sp of [1.2, 1.5, 2.0, 2.8, 3.2, 4.0, 4.5, 5.0]) {
      realCostStore = recordMeasuredSpread(realCostStore, 'JD100', sp);
    }

    const candles = generateRandomWalkCandles({ count: 300, timeframe: 'H1', seed: 777 });

    // Sem multiplicadores reais -> SEM_MULTIPLIER
    const withoutMults = evaluateBatchSymbolTimeframe({
      symbol: 'JD100',
      timeframe: 'H1',
      rawCandles: candles,
      realMultipliers: [],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore,
    });
    expect(withoutMults.every((r) => r.status === 'SEM_MULTIPLIER')).toBe(true);

    // Com multiplicadores reais mas SEM comissão medida -> CUSTO_NAO_MEDIDO
    const unmeasuredRows = evaluateBatchSymbolTimeframe({
      symbol: 'JD100',
      timeframe: 'H1',
      rawCandles: candles,
      realMultipliers: [10, 20, 30, 50, 100],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore,
    });
    expect(unmeasuredRows.every((r) => r.commissionSource === 'ESTIMATED')).toBe(true);
    expect(unmeasuredRows.every((r) => r.status === 'CUSTO_NAO_MEDIDO')).toBe(true);

    // Mesmo plantando uma vantagem fortíssima com 670 trades (200 no holdout), sem comissão medida NÃO pode aprovar!
    const strongEdgeR = generateNormalRSeries({ count: 670, mean: 0.45, std: 1.1, seed: 4201 });
    const unmeasuredStrong = makeSyntheticBatchRow({
      template: unmeasuredRows[0],
      id: 'JD100_UNMEASURED_STRONG',
      symbol: 'JD100',
      allR: strongEdgeR,
      holdoutCount: 200,
      commissionSource: 'ESTIMATED',
    });

    const summaryUnmeasured = buildBatchBacktestSummary({
      startedAt: 1000,
      completedAt: 2000,
      timeframes: ['H1'],
      totalMultiplierAssets: 1,
      totalSymbolTimeframePairs: 1,
      cacheHits: 0,
      networkDownloads: 1,
      rawRows: [unmeasuredStrong],
    });
    expect(summaryUnmeasured.approvedRows).toBe(0);
    expect(summaryUnmeasured.unmeasuredCostRows).toBe(1);
    expect(summaryUnmeasured.rows[0].status).toBe('CUSTO_NAO_MEDIDO');

    // Agora medindo a comissão real -> a mesma vantagem com 200 trades no holdout APROVA, mas com 199 trades no holdout BLOQUEIA!
    for (let i = 0; i < 6; i += 1) {
      realCostStore = recordMeasuredCommission(realCostStore, {
        symbol: 'JD100',
        stakeUsd: 10,
        multiplier: 10,
        measuredCommissionUsd: 0.04,
        estimatedCommissionBps: 1.5,
      });
    }
    const measuredBase = evaluateBatchSymbolTimeframe({
      symbol: 'JD100',
      timeframe: 'H1',
      rawCandles: candles,
      realMultipliers: [10, 20, 30, 50, 100],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore,
    })[0];
    expect(measuredBase.spreadSource).toBe('MEASURED_P75');
    expect(measuredBase.commissionSource).toBe('MEASURED_DERIV');
    expect(measuredBase.effectiveCommissionBps).toBeCloseTo(4.0, 1);

    const holdout199 = makeSyntheticBatchRow({
      template: measuredBase,
      id: 'JD100_HO_199',
      symbol: 'JD100',
      allR: strongEdgeR,
      holdoutCount: 199,
      commissionSource: 'MEASURED_DERIV',
    });
    const holdout200 = makeSyntheticBatchRow({
      template: measuredBase,
      id: 'JD100_HO_200',
      symbol: 'JD100',
      allR: strongEdgeR,
      holdoutCount: 200,
      commissionSource: 'MEASURED_DERIV',
    });

    const corrected199 = applyBatchMultipleTestingCorrection([holdout199])[0];
    const corrected200 = applyBatchMultipleTestingCorrection([holdout200])[0];
    expect(corrected199.status).toBe('AMOSTRA_INSUFICIENTE');
    expect(corrected200.status).toBe('APROVADO');

    const csv = buildBatchBacktestCsv([corrected200, summaryUnmeasured.rows[0]]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('Ativo,Nome,Classe,Timeframe,Estrategia,Status,Trades,ER_Liquido');
    expect(lines[2]).toContain('CUSTO_NAO_MEDIDO');
  });

  it('3. resolução de p-valor proporcional a M: com M=234, vantagem plantada forte é APROVADA e correção endurece com M', () => {
    const M = 234;
    const B = computeBatchBootstrapResamplesForM(M, 0.05);
    // 1 / (B + 1) precisa ser bem menor que 0.05 / 234
    expect(1 / (B + 1)).toBeLessThan((0.05 / M) / 5);

    let realCostStore = createEmptyRealCostStore();
    realCostStore = recordMeasuredCommission(realCostStore, {
      symbol: 'JD100',
      stakeUsd: 10,
      multiplier: 10,
      measuredCommissionUsd: 0.04,
      estimatedCommissionBps: 1.5,
    });

    const template = evaluateBatchSymbolTimeframe({
      symbol: 'JD100',
      timeframe: 'H1',
      rawCandles: generateRandomWalkCandles({ count: 240, timeframe: 'H1', seed: 55 }),
      realMultipliers: [10, 20, 30, 50, 100],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore,
    })[0];

    // 1 hipótese com vantagem plantada forte + 233 hipóteses nulas (passeio aleatório), total M = 234
    const rowsM234: BatchBacktestRow[] = [];
    const plantedEdgeR = generateNormalRSeries({
      count: 667, // 467 dev + 200 holdout (30%)
      mean: 0.45,
      std: 1.15,
      seed: 8888,
    });
    rowsM234.push(
      makeSyntheticBatchRow({
        template,
        id: 'PLANTED_EDGE_0',
        symbol: 'PLANTED_0',
        allR: plantedEdgeR,
        holdoutCount: 200,
        commissionSource: 'MEASURED_DERIV',
      })
    );

    for (let h = 1; h < M; h += 1) {
      const nullR = generateNormalRSeries({
        count: 667,
        mean: 0,
        std: 1.4,
        seed: 20_000 + h * 73,
      });
      rowsM234.push(
        makeSyntheticBatchRow({
          template,
          id: `NULL_H_${h}`,
          symbol: `NULL_${h}`,
          allR: nullR,
          holdoutCount: 200,
          commissionSource: 'MEASURED_DERIV',
        })
      );
    }

    const correctedM234 = applyBatchMultipleTestingCorrection(rowsM234);
    expect(correctedM234).toHaveLength(M);
    const plantedResult = correctedM234.find((r) => r.id === 'PLANTED_EDGE_0')!;
    expect(plantedResult.totalHypothesesTested).toBe(M);
    expect(plantedResult.bootstrapResamplesForM).toBe(B);
    expect(plantedResult.rawPValue).toBeLessThan(0.05 / M);
    expect(plantedResult.holmAdjustedPValue).toBeLessThanOrEqual(0.05);
    expect(plantedResult.correctedBootstrapLowerCiR).toBeGreaterThan(0);
    expect(plantedResult.holdoutCorrectedLowerCiR).toBeGreaterThan(0);
    expect(plantedResult.status).toBe('APROVADO');

    // Confirma também monotonicidade M=1 vs M=100 numa série moderada
    const moderateR = generateNormalRSeries({ count: 667, mean: 0.14, std: 1.3, seed: 9911 });
    const moderateRow = makeSyntheticBatchRow({
      template,
      id: 'MODERATE_ROW',
      symbol: 'MOD_SYM',
      allR: moderateR,
      holdoutCount: 200,
      commissionSource: 'MEASURED_DERIV',
    });
    const corrM1 = applyBatchMultipleTestingCorrection([moderateRow], { overrideTotalHypotheses: 1 })[0];
    const corrM100 = applyBatchMultipleTestingCorrection([moderateRow], { overrideTotalHypotheses: 100 })[0];
    expect(corrM100.holmAdjustedPValue).toBeGreaterThanOrEqual(corrM1.holmAdjustedPValue);
    expect(corrM100.correctedBootstrapLowerCiR).toBeLessThanOrEqual(corrM1.correctedBootstrapLowerCiR);
    expect(corrM100.deflatedSharpeProb).toBeLessThanOrEqual(corrM1.deflatedSharpeProb);
    expect(computeCircularBlockBootstrapPValue(plantedEdgeR, 5, 500, 123)).toBeLessThan(0.01);
  });

  it('4. teste de controle obrigatório com M=234: passeio aleatório aprova em no máximo 5% dos lotes (20 lotes × 234 hipóteses)', () => {
    const M = 234;
    const TOTAL_BATCHES = 20;

    let realCostStore = createEmptyRealCostStore();
    realCostStore = recordMeasuredCommission(realCostStore, {
      symbol: 'NULL_SYM',
      stakeUsd: 10,
      multiplier: 10,
      measuredCommissionUsd: 0.04,
      estimatedCommissionBps: 1.5,
    });

    const template = evaluateBatchSymbolTimeframe({
      symbol: 'NULL_SYM',
      timeframe: 'H1',
      rawCandles: generateRandomWalkCandles({ count: 240, timeframe: 'H1', seed: 12 }),
      realMultipliers: [10, 20, 30, 50, 100],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore,
    })[0];

    let falsePositiveBatches = 0;

    for (let batch = 0; batch < TOTAL_BATCHES; batch += 1) {
      const batchRows: BatchBacktestRow[] = [];
      for (let h = 0; h < M; h += 1) {
        // 667 trades totais, 200 no holdout (30%), comissão medida -> 100% elegível aos testes estatísticos
        const nullR = generateNormalRSeries({
          count: 667,
          mean: 0,
          std: 1.4,
          seed: 70_000 + batch * 1009 + h * 17,
        });
        batchRows.push(
          makeSyntheticBatchRow({
            template,
            id: `RW_B${batch}_H${h}`,
            symbol: `RW_${h}`,
            allR: nullR,
            holdoutCount: 200,
            commissionSource: 'MEASURED_DERIV',
          })
        );
      }

      const correctedBatch = applyBatchMultipleTestingCorrection(batchRows);
      if (correctedBatch.some((r) => r.status === 'APROVADO')) {
        falsePositiveBatches += 1;
      }
    }

    expect(falsePositiveBatches / TOTAL_BATCHES).toBeLessThanOrEqual(0.05);
  }, 20000);

  it('5. preserva intactos os parâmetros padrão, limite de custo (10%) e limites do Piloto Real', () => {
    expect(MAX_ALLOWED_COST_TO_STOP_RATIO).toBe(0.10);
    expect(REAL_PILOT_MAX_TRADES).toBe(30);
    expect(REAL_PILOT_MAX_CUMULATIVE_LOSS_USD).toBe(10);
    expect(REAL_PILOT_FIXED_STAKE_USD).toBe(1);
    expect(REAL_PILOT_FIXED_MAX_POSITIONS).toBe(1);
  });
});
