import { describe, expect, it } from 'vitest';
import {
  countEligibleTestedTrials,
  DEFAULT_OMNI_V10_RISK_CONFIG,
  enrichOmniV10Candles,
  mergeBacktestBlockDiagnostics,
  normalizeBacktestBlockReason,
  resolveOmniV10AssetSpec,
  runUnifiedStrategyReplay,
  runWalkForwardOosValidation,
} from '@/engines/omni-v10-quant-engine';
import type { BacktestBlockDiagnostics, OmniV10Candle, OmniV10RiskConfig } from '@/types/omni-desk-v10';

function generateHighCostM1TrendCandles(count: number, seed = 42): OmniV10Candle[] {
  const candles: OmniV10Candle[] = [];
  let s = seed;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
  let price = 1000;
  const baseTs = Date.UTC(2026, 2, 1, 0, 0, 0);
  for (let i = 0; i < count; i += 1) {
    // Tendência clara em M1 com ATR ~0.24% (spread/ATR < teto de 15%),
    // mas onde comissão + spread + slippage ainda excedem o teto de 10% do stop (Fase 1.3).
    const drift = 0.0014;
    const noise = (rand() - 0.45) * 0.0007;
    const open = price;
    const close = Number((open * (1 + drift + noise)).toFixed(4));
    const high = Number((Math.max(open, close) * (1 + 0.0005 + rand() * 0.0003)).toFixed(4));
    const low = Number((Math.min(open, close) * (1 - 0.0005 - rand() * 0.0003)).toFixed(4));
    price = close;
    candles.push({
      timestamp: baseTs + i * 60_000,
      open,
      high,
      low,
      close,
      tickVolume: 100,
      vwap: close,
      keltnerMid: close,
      keltnerUpper: close,
      keltnerLower: close,
      atr: 0,
      kalmanPrice: close,
      kalmanVelocity: 0,
      kalmanInnovationZ: 0,
      kaufmanEr: 0,
      timeframe: 'M1',
    });
  }
  return candles;
}

describe('Diagnóstico de bloqueios do backtest e contagem de hipóteses elegíveis', () => {
  it('agrupa motivos dinâmicos com percentuais/valores diferentes em buckets únicos sem fragmentação', () => {
    const costA = normalizeBacktestBlockReason(
      'Bloqueado por filtro de custo (Fase 1.3): cost_R=44.2% > 10.0% do stop.'
    );
    const costB = normalizeBacktestBlockReason(
      'Bloqueado por filtro de custo (Fase 1.3): cost_R=18.7% > 10.0% do stop.'
    );
    expect(costA).toBe(costB);
    expect(costA).toContain('10.0%');

    const entA = normalizeBacktestBlockReason('Entropia 97.1% >= teto 97.0% (ruído elevado)');
    const entB = normalizeBacktestBlockReason('Entropia 99.3% >= teto 97.0% (ruído elevado)');
    expect(entA).toBe(entB);

    const clampA = normalizeBacktestBlockReason(
      'Stop planejado ($0.21) ficaria abaixo do mínimo da corretora ($0.50; desvio 58.0% > 5%).'
    );
    const clampB = normalizeBacktestBlockReason(
      'Stop planejado ($0.39) ficaria abaixo do mínimo da corretora ($0.50; desvio 22.0% > 5%).'
    );
    expect(clampA).toBe(clampB);

    const merged = mergeBacktestBlockDiagnostics([
      {
        totalEvaluatedBars: 2,
        totalBlockedBars: 2,
        totalOpenedTrades: 0,
        otherStrategyRegimeBars: 5,
        byCategory: {
          CUSTO: 2,
          KELLY: 0,
          REGIME: 0,
          ENTROPIA: 0,
          SPIKE: 0,
          TRAVA_RISCO: 0,
          CONEXAO: 0,
          STOP_CLAMP: 0,
          COOLDOWN_LIMITE: 0,
          DESARMADO: 0,
          OUTROS: 0,
        },
        topReasons: [
          {
            category: 'CUSTO',
            count: 1,
            reason: 'Bloqueado por filtro de custo (Fase 1.3): cost_R=44.2% > 10.0% do stop.',
          },
          {
            category: 'CUSTO',
            count: 1,
            reason: 'Bloqueado por filtro de custo (Fase 1.3): cost_R=18.7% > 10.0% do stop.',
          },
        ],
      },
      {
        totalEvaluatedBars: 1,
        totalBlockedBars: 1,
        totalOpenedTrades: 0,
        otherStrategyRegimeBars: 3,
        byCategory: {
          CUSTO: 1,
          KELLY: 0,
          REGIME: 0,
          ENTROPIA: 0,
          SPIKE: 0,
          TRAVA_RISCO: 0,
          CONEXAO: 0,
          STOP_CLAMP: 0,
          COOLDOWN_LIMITE: 0,
          DESARMADO: 0,
          OUTROS: 0,
        },
        topReasons: [
          {
            category: 'CUSTO',
            count: 1,
            reason: 'Bloqueado por filtro de custo (Fase 1.3): cost_R=71.5% > 10.0% do stop.',
          },
        ],
      } as BacktestBlockDiagnostics,
    ]);

    expect(merged.topReasons).toHaveLength(1);
    expect(merged.topReasons[0].category).toBe('CUSTO');
    expect(merged.topReasons[0].count).toBe(3);
    expect(merged.otherStrategyRegimeBars).toBe(8);
  });

  it('exclui barras de outro regime do ranking de bloqueios e revela vetos reais de CUSTO em M1', () => {
    const spec = resolveOmniV10AssetSpec('1HZ90V');
    const rawM1 = generateHighCostM1TrendCandles(380, 123);
    const enriched = enrichOmniV10Candles(rawM1, 14, 20, 1.8, 'M1');
    const cfg: OmniV10RiskConfig = {
      ...DEFAULT_OMNI_V10_RISK_CONFIG,
      paperSlippageBps: 1.5,
    };

    // Avaliando apenas MEAN_REV em uma série de tendência: barras de TREND devem ir para otherStrategyRegimeBars,
    // nunca poluir topReasons ou byCategory com "diferente da estratégia avaliada".
    const meanRevReplay = runUnifiedStrategyReplay({
      candles: enriched,
      spec,
      config: cfg,
      dataSource: 'DERIV_WS',
      startIndex: 40,
      allowedStrategy: 'MEAN_REV_KELTNER_OU',
      idPrefix: 'diag-mr',
    });

    expect(
      meanRevReplay.blockDiagnostics.totalBlockedBars +
        meanRevReplay.blockDiagnostics.totalOpenedTrades
    ).toBe(meanRevReplay.blockDiagnostics.totalEvaluatedBars);
    expect(
      meanRevReplay.blockDiagnostics.topReasons.some((r) =>
        r.reason.toLowerCase().includes('diferente da estratégia avaliada')
      )
    ).toBe(false);

    // No Walk-Forward completo em M1 de alto custo, o teto de 10% continua rígido (0 trades),
    // CUSTO aparece consolidado em byCategory e topReasons, e blockReason nunca exibe mismatch de estratégia.
    const wf = runWalkForwardOosValidation({
      rawCandles: rawM1,
      spec,
      config: cfg,
      dataSource: 'DERIV_WS',
      timeframe: 'M1',
      numTestedTrials: 1,
    });

    expect(wf.oosTrades).toBe(0);
    expect(wf.backtestBlocks).toBeDefined();
    expect(wf.backtestBlocks!.byCategory.CUSTO).toBeGreaterThan(0);
    expect(
      wf.backtestBlocks!.topReasons.some((r) =>
        r.reason.toLowerCase().includes('diferente da estratégia avaliada')
      )
    ).toBe(false);
    expect(
      wf.backtestBlocks!.topReasons.some(
        (r) => r.category === 'CUSTO' && r.count === wf.backtestBlocks!.byCategory.CUSTO
      )
    ).toBe(true);
    expect((wf.blockReason ?? '').toLowerCase()).not.toContain('diferente da estratégia avaliada');
    expect(wf.blockReason ?? '').toContain('CUSTO');
  });

  it('conta apenas ativos elegíveis com Multiplier nas hipóteses Holm/DSR da Validação Profunda', () => {
    expect(countEligibleTestedTrials([], 16)).toBe(16);

    const catalogSnapshot = [
      ...Array.from({ length: 62 }, () => ({
        catalogStatus: 'MULTIPLIER_READY' as const,
        hasMultiplierContracts: true,
      })),
      ...Array.from({ length: 18 }, () => ({
        catalogStatus: 'MARKET_CLOSED' as const,
        hasMultiplierContracts: false,
      })),
      ...Array.from({ length: 15 }, () => ({
        catalogStatus: 'NO_MULTIPLIER' as const,
        hasMultiplierContracts: false,
      })),
    ];

    // 95 ativos listados no catálogo, mas apenas 62 efetivamente elegíveis e testados
    expect(catalogSnapshot).toHaveLength(95);
    expect(countEligibleTestedTrials(catalogSnapshot, 16)).toBe(62);
  });
});
