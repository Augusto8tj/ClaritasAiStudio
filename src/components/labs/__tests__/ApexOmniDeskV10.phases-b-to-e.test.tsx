import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApexOmniDeskV10 } from '@/components/labs/ApexOmniDeskV10';
import {
  createEmptyRealCostStore,
  recordMeasuredCommission,
  recordMeasuredSpread,
} from '@/engines/omni-v10-real-costs';
import { resolveOmniV10AssetSpec } from '@/engines/omni-v10-quant-engine';
import type { OmniV10SignalLedgerRecord } from '@/types/omni-desk-v10';

const BASE_TS = Date.UTC(2026, 0, 1, 12, 0, 0);

describe('ApexOmniDeskV10 — Renderização das Fases B, C, D e E na UI', () => {
  it('renderiza seletor de timeframe (M1..H4), matriz de custo/stop e aviso de custo não medido quando sem medição real', () => {
    const emptyCosts = createEmptyRealCostStore();

    const html = renderToStaticMarkup(
      <ApexOmniDeskV10
        initialTab="HUNTER"
        initialSymbol="cryBTCUSD"
        initialTimeframe="H1"
        initialRealCostStore={emptyCosts}
      />
    );

    expect(html).toContain('data-testid="omni-v10-timeframe-selector"');
    expect(html).toContain('>M1<');
    expect(html).toContain('>M5<');
    expect(html).toContain('>M15<');
    expect(html).toContain('>H1<');
    expect(html).toContain('>H4<');
    expect(html).toContain('data-testid="omni-v10-tf-cost-matrix"');
    expect(html).toContain('data-testid="omni-v10-real-cost-strip"');
    expect(html).toContain('data-testid="omni-v10-real-cost-warning"');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });

  it('oculta aviso de custo não medido quando spread p75 e comissão real da Deriv estão medidos', () => {
    const spec = resolveOmniV10AssetSpec('cryBTCUSD');
    let store = createEmptyRealCostStore();
    for (const bps of [0.8, 1.0, 1.2, 1.5, 2.0]) {
      store = recordMeasuredSpread(store, 'cryBTCUSD', bps, BASE_TS);
    }
    store = recordMeasuredCommission(store, {
      symbol: 'cryBTCUSD',
      stakeUsd: 5,
      multiplier: 20,
      measuredCommissionUsd: 0.05,
      estimatedCommissionBps: spec.estimatedCommissionBps,
      timestamp: BASE_TS,
    });

    const html = renderToStaticMarkup(
      <ApexOmniDeskV10
        initialTab="GOVERNANCE"
        initialSymbol="cryBTCUSD"
        initialTimeframe="H1"
        initialRealCostStore={store}
      />
    );

    expect(html).toContain('data-testid="omni-v10-real-cost-strip"');
    expect(html).not.toContain('data-testid="omni-v10-real-cost-warning"');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });

  it('renderiza painel "Por que não operei" na aba LOGS com valor medido vs limite e contagem por ativo/timeframe', () => {
    const records: OmniV10SignalLedgerRecord[] = [
      {
        id: 'led-1',
        timestamp: BASE_TS,
        symbol: 'cryBTCUSD',
        timeframe: 'M1',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        paramVersionId: 'v10.3-base',
        action: 'HOLD',
        blockedBy: 'Bloqueado por filtro de custo (Fase 1.3): cost_R=71.0% > 10.0% do stop.',
        strategy: 'TREND_KALMAN_BREAKOUT',
        regime: 'TREND_PERSISTENT',
        hurstExponent: 0.61,
        returnEntropy: 0.74,
        kaufmanEr: 0.66,
        kalmanSlopeNormalized: 0.35,
        costToStopRatio: 0.71,
        plannedRiskUsd: 0,
      },
      {
        id: 'led-2',
        timestamp: BASE_TS + 3600_000,
        symbol: '1HZ25V',
        timeframe: 'H1',
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        paramVersionId: 'v10.3-base',
        action: 'HOLD',
        blockedBy: 'Kelly <= 0 (limite inferior da expectância líquida não é positivo — não operar).',
        strategy: 'TREND_KALMAN_BREAKOUT',
        regime: 'TREND_PERSISTENT',
        hurstExponent: 0.64,
        returnEntropy: 0.71,
        kaufmanEr: 0.7,
        kalmanSlopeNormalized: 0.32,
        costToStopRatio: 0.04,
        plannedRiskUsd: 0,
      },
    ];

    const html = renderToStaticMarkup(
      <ApexOmniDeskV10
        initialTab="LOGS"
        initialSymbol="cryBTCUSD"
        initialTimeframe="M1"
        initialLedgerRecords={records}
      />
    );

    expect(html).toContain('data-testid="omni-v10-why-not-traded-panel"');
    expect(html).toContain('Por que não operei');
    expect(html).toContain('custo 0,71 / máximo 0,10');
    expect(html).toContain('cryBTCUSD');
    expect(html).toContain('1HZ25V');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });
});
