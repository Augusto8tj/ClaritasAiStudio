import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyBatchMultipleTestingCorrection,
  BATCH_BACKTEST_HOLDOUT_RATIO,
  BATCH_BACKTEST_TIMEFRAMES,
  buildBatchBacktestCsv,
  buildBatchBacktestSummary,
  computeCircularBlockBootstrapPValue,
  evaluateBatchSymbolTimeframe,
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

describe('Backtest em Lote (Somente Leitura · M15/H1/H4 · Holdout 30% · Múltiplos Testes)', () => {
  beforeEach(async () => {
    await clearBatchHistoryCache();
  });

  it('1. descobre apenas ativos com Multiplier, pagina todo o histórico (M15/H1/H4), informa período obtido e reutiliza cache local', async () => {
    expect(BATCH_BACKTEST_TIMEFRAMES).toEqual(['M15', 'H1', 'H4']);
    expect(BATCH_BACKTEST_HOLDOUT_RATIO).toBe(0.3);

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

    // Gera série de 300 velas por TF e divide em 2 páginas na simulação da API paginada
    const seriesByTf: Record<BatchBacktestTimeframe, RawOhlcCandle[]> = {
      M15: generateRandomWalkCandles({ count: 300, timeframe: 'M15', seed: 101 }),
      H1: generateRandomWalkCandles({ count: 300, timeframe: 'H1', seed: 202 }),
      H4: generateRandomWalkCandles({ count: 300, timeframe: 'H4', seed: 303 }),
    };

    let pageFetchCalls = 0;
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
        return full.slice(150); // página 1: mais recentes (150 velas)
      }
      const older = full.filter((c) => Math.floor(c.timestamp / 1000) <= endCursor);
      return older; // página 2: mais antigas (150 velas), página 3: []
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

    // 1ª execução: baixa paginado da rede e grava no cache local
    const firstRun = await runBatchBacktestOverDeriv({
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      activeSymbols,
      timeframes: BATCH_BACKTEST_TIMEFRAMES,
      minRequestIntervalMs: 0,
      contractsForFetcher: cfFetcher,
      candlesPageFetcher: pageFetcher,
    });

    expect(firstRun.totalMultiplierAssets).toBe(1); // apenas JD100 (NO_MULT_SYM descartado)
    expect(firstRun.totalSymbolTimeframePairs).toBe(3); // M15, H1, H4
    expect(firstRun.rows).toHaveLength(6); // 1 ativo × 3 TFs × 2 estratégias
    expect(firstRun.networkDownloads).toBe(3);
    expect(firstRun.cacheHits).toBe(0);
    expect(pageFetchCalls).toBeGreaterThanOrEqual(6); // >= 2 páginas por TF

    // Verifica que todas as 300 velas paginadas foram unidas, o período foi informado e o holdout é 30% (90 velas)
    for (const tf of BATCH_BACKTEST_TIMEFRAMES) {
      const tfRows = firstRun.rows.filter((r) => r.timeframe === tf);
      expect(tfRows).toHaveLength(2);
      for (const row of tfRows) {
        expect(row.candlesCount).toBe(300);
        expect(row.holdoutCandlesCount).toBe(90); // 30% de 300
        expect(row.periodFromTs).toBe(seriesByTf[tf][0].timestamp);
        expect(row.periodToTs).toBe(seriesByTf[tf][299].timestamp);
        expect(row.periodSpanDays).toBeGreaterThan(0);
        expect(row.holdoutFromTs).toBe(seriesByTf[tf][210].timestamp);
        expect(row.realMultipliers).toEqual([10, 20, 30, 50, 100]);
        expect(row.fromCache).toBe(false);
      }
    }

    const cacheStats = await getBatchHistoryCacheStats();
    expect(cacheStats.candleSeriesCount).toBe(3);
    expect(cacheStats.totalCachedCandles).toBe(900);

    // 2ª execução: reutiliza 100% do cache local sem nenhuma chamada de página na rede
    pageFetchCalls = 0;
    const secondRun = await runBatchBacktestOverDeriv({
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      activeSymbols,
      timeframes: BATCH_BACKTEST_TIMEFRAMES,
      minRequestIntervalMs: 0,
      contractsForFetcher: cfFetcher,
      candlesPageFetcher: pageFetcher,
    });

    expect(pageFetchCalls).toBe(0);
    expect(secondRun.cacheHits).toBe(3);
    expect(secondRun.networkDownloads).toBe(0);
    expect(secondRun.rows.every((r) => r.fromCache)).toBe(true);
  });

  it('2. usa spread p75, comissão medida, slippage e exige multiplicadores reais (contracts_for), além de gerar CSV completo', () => {
    let realCostStore = createEmptyRealCostStore();
    for (const sp of [1.2, 1.5, 2.0, 2.8, 3.2, 4.0, 4.5, 5.0]) {
      realCostStore = recordMeasuredSpread(realCostStore, 'JD100', sp);
    }
    for (let i = 0; i < 6; i += 1) {
      realCostStore = recordMeasuredCommission(realCostStore, {
        symbol: 'JD100',
        stakeUsd: 10,
        multiplier: 10,
        measuredCommissionUsd: 0.04, // 4 bps
        estimatedCommissionBps: 1.5,
      });
    }

    const candles = generateRandomWalkCandles({ count: 300, timeframe: 'H1', seed: 777 });

    // Sem multiplicadores reais -> bloqueia sem operar
    const withoutMults = evaluateBatchSymbolTimeframe({
      symbol: 'JD100',
      timeframe: 'H1',
      rawCandles: candles,
      realMultipliers: [],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore,
    });
    expect(withoutMults.every((r) => r.status === 'SEM_MULTIPLIER')).toBe(true);

    // Com multiplicadores reais -> aplica spread p75 medido, comissão medida e slippage
    const withRealCosts = evaluateBatchSymbolTimeframe({
      symbol: 'JD100',
      timeframe: 'H1',
      rawCandles: candles,
      realMultipliers: [10, 20, 30, 50, 100],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
      realCostStore,
    });

    expect(withRealCosts).toHaveLength(2);
    for (const row of withRealCosts) {
      expect(row.spreadSource).toBe('MEASURED_P75');
      expect(row.effectiveSpreadBps).toBeGreaterThan(3.5);
      expect(row.commissionSource).toBe('MEASURED_DERIV');
      expect(row.effectiveCommissionBps).toBeCloseTo(4.0, 1);
      expect(row.slippageBps).toBe(DEFAULT_OMNI_V10_RISK_CONFIG.paperSlippageBps);
      expect(row.realMultipliers).toEqual([10, 20, 30, 50, 100]);
    }

    const summary = buildBatchBacktestSummary({
      startedAt: 1000,
      completedAt: 2000,
      timeframes: ['H1'],
      totalMultiplierAssets: 1,
      totalSymbolTimeframePairs: 1,
      cacheHits: 0,
      networkDownloads: 1,
      rawRows: withRealCosts,
    });

    const csv = buildBatchBacktestCsv(summary.rows);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const lines = csv.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines).toHaveLength(3); // cabeçalho + 2 estratégias
    expect(lines[0]).toContain('Ativo,Nome,Classe,Timeframe,Estrategia,Status,Trades,ER_Liquido,Limite_Inferior_Corrigido_R');
    expect(lines[0]).toContain('Drawdown_Max_R,Holdout_30_Trades,Holdout_30_ER_Liquido');
    expect(lines[1]).toContain('JD100');
  });

  it('3. correção para múltiplos testes (Holm-Bonferroni + bootstrap por blocos) penaliza corretamente ao aumentar M', () => {
    const rng = createSeededRng(9911);
    // Cria série moderadamente positiva que parece significativa com M=1 mas deve endurecer com M=100
    const mockR: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      mockR.push(0.18 + (rng() - 0.5) * 1.6);
    }
    const mockHoldoutR = mockR.slice(-20);
    const pSingle = computeCircularBlockBootstrapPValue(mockR, 4, 500, 123);

    const baseRow = evaluateBatchSymbolTimeframe({
      symbol: 'JD100',
      timeframe: 'H1',
      rawCandles: generateRandomWalkCandles({ count: 240, timeframe: 'H1', seed: 55 }),
      realMultipliers: [10, 20, 30, 50, 100],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
    })[0];

    const syntheticRow = {
      ...baseRow,
      trades: mockR.length,
      holdoutTrades: mockHoldoutR.length,
      holdoutExpectancyR: mockHoldoutR.reduce((s, v) => s + v, 0) / mockHoldoutR.length,
      rawPValue: pSingle,
      _allR: mockR,
      _holdoutR: mockHoldoutR,
    };

    const corrM1 = applyBatchMultipleTestingCorrection([syntheticRow], { overrideTotalHypotheses: 1 })[0];
    const corrM100 = applyBatchMultipleTestingCorrection([syntheticRow], { overrideTotalHypotheses: 100 })[0];

    expect(corrM100.holmAdjustedPValue).toBeGreaterThanOrEqual(corrM1.holmAdjustedPValue);
    expect(corrM100.correctedBootstrapLowerCiR).toBeLessThanOrEqual(corrM1.correctedBootstrapLowerCiR);
    expect(corrM100.deflatedSharpeProb).toBeLessThanOrEqual(corrM1.deflatedSharpeProb);
  });

  it('4. teste de controle obrigatório: passeio aleatório aprova no máximo 5% das execuções (M15, H1 e H4)', () => {
    const TOTAL_RANDOM_WALK_RUNS = 40;
    const timeframes: BatchBacktestTimeframe[] = ['M15', 'H1', 'H4'];
    let approvedRuns = 0;

    for (let run = 0; run < TOTAL_RANDOM_WALK_RUNS; run += 1) {
      const tf = timeframes[run % timeframes.length];
      const rwCandles = generateRandomWalkCandles({
        count: 600,
        timeframe: tf,
        seed: 10_000 + run * 97,
        startPrice: 2500,
        barVolPct: 0.006,
      });
      const rawRows = evaluateBatchSymbolTimeframe({
        symbol: `RW_${run}`,
        timeframe: tf,
        rawCandles: rwCandles,
        realMultipliers: [10, 20, 30, 50, 100],
        config: DEFAULT_OMNI_V10_RISK_CONFIG,
      });
      const corrected = applyBatchMultipleTestingCorrection(rawRows);
      if (corrected.some((r) => r.status === 'APROVADO')) {
        approvedRuns += 1;
      }
    }

    const approvalRate = approvedRuns / TOTAL_RANDOM_WALK_RUNS;
    expect(approvalRate).toBeLessThanOrEqual(0.05);

    // Também verifica FWER em lote multi-ativos/TFs sob hipótese nula de retornos aleatórios puros (20 lotes × 18 hipóteses)
    let falsePositiveBatches = 0;
    const baseRowTemplate = evaluateBatchSymbolTimeframe({
      symbol: 'NULL_SYM',
      timeframe: 'H1',
      rawCandles: generateRandomWalkCandles({ count: 240, timeframe: 'H1', seed: 12 }),
      realMultipliers: [10, 20, 30, 50, 100],
      config: DEFAULT_OMNI_V10_RISK_CONFIG,
    })[0];

    for (let batch = 0; batch < 20; batch += 1) {
      const rng = createSeededRng(70_000 + batch * 131);
      const batchRows = [];
      for (let h = 0; h < 18; h += 1) {
        const allR: number[] = [];
        for (let t = 0; t < 120; t += 1) {
          const u1 = Math.max(1e-9, rng());
          const u2 = rng();
          const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
          allR.push(z * 1.4); // média 0, desvio 1.4R (passeio aleatório sem vantagem)
        }
        const hoR = allR.slice(-36); // 30% holdout
        const pAll = computeCircularBlockBootstrapPValue(allR, 5, 300, 500 + batch * 31 + h);
        const pHo = computeCircularBlockBootstrapPValue(hoR, 3, 300, 900 + batch * 31 + h);
        batchRows.push({
          ...baseRowTemplate,
          id: `NULL_${batch}_${h}`,
          symbol: `NULL_${h}`,
          trades: allR.length,
          holdoutTrades: hoR.length,
          netExpectancyR: allR.reduce((s, v) => s + v, 0) / allR.length,
          holdoutExpectancyR: hoR.reduce((s, v) => s + v, 0) / hoR.length,
          rawPValue: Math.max(pAll, pHo),
          _allR: allR,
          _holdoutR: hoR,
        });
      }
      const correctedBatch = applyBatchMultipleTestingCorrection(batchRows);
      if (correctedBatch.some((r) => r.status === 'APROVADO')) {
        falsePositiveBatches += 1;
      }
    }

    expect(falsePositiveBatches / 20).toBeLessThanOrEqual(0.05);
  });

  it('5. preserva intactos os parâmetros padrão, limite de custo (10%) e limites do Piloto Real', () => {
    expect(MAX_ALLOWED_COST_TO_STOP_RATIO).toBe(0.10);
    expect(REAL_PILOT_MAX_TRADES).toBe(30);
    expect(REAL_PILOT_MAX_CUMULATIVE_LOSS_USD).toBe(10);
    expect(REAL_PILOT_FIXED_STAKE_USD).toBe(1);
    expect(REAL_PILOT_FIXED_MAX_POSITIONS).toBe(1);
  });
});
