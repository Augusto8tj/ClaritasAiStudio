import { describe, expect, it } from 'bun:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApexOmniDeskV10 } from '@/components/labs/ApexOmniDeskV10';
import {
  createInitialAdaptiveGovernanceState,
  recordClosedTradeInGovernance,
  recordOosValidationOnChampion,
} from '@/engines/omni-v10-governance';
import { DEFAULT_OMNI_V10_RISK_CONFIG } from '@/engines/omni-v10-quant-engine';

describe('ApexOmniDeskV10 — Renderização da Aba Governança', () => {
  it('renderiza a aba Governança sem trades Demo, sem erro e sem NaN/undefined', () => {
    const emptyGov = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);

    const html = renderToStaticMarkup(
      <ApexOmniDeskV10
        initialTab="GOVERNANCE"
        initialSymbol="1HZ25V"
        initialGovernanceState={emptyGov}
      />
    );

    expect(html).toContain('Campeão &amp; Monitor CUSUM (Fase 2)');
    expect(html).toContain('Gate Demo → Conta Real');
    expect(html).toContain('Versões &amp; Signal Ledger');
    expect(html).toContain('Trades Demo (trio): 0');
    expect(html).toContain('Demo API: 0 / 1200 trades');
    expect(html).toContain('IC inf. Demo: +0.000R');
    expect(html).toContain('Demo 0t');
    expect(html).toContain('BLOQUEADO');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });

  it('renderiza a aba Governança com trades Demo em múltiplos buckets (trio ativo + soma de buckets)', () => {
    let gov = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    gov = recordOosValidationOnChampion(gov, {
      symbol: '1HZ25V',
      strategy: 'TREND_KALMAN_BREAKOUT',
      passedDeepValidation: true,
      oosTrades: 260,
      oosLowerCiR: 0.14,
      holdoutLowerCiR: 0.09,
    });

    // 25 trades Demo no trio validado (1HZ25V · TREND_KALMAN_BREAKOUT)
    for (let i = 0; i < 25; i++) {
      gov = recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: i % 4 === 0 ? -0.35 : 0.95,
        symbol: '1HZ25V',
        strategy: 'TREND_KALMAN_BREAKOUT',
      });
    }

    // 10 trades Demo em outro ativo (R_10 · TREND_KALMAN_BREAKOUT) — não devem inflar o trio 1HZ25V
    for (let i = 0; i < 10; i++) {
      gov = recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: 0.8,
        symbol: 'R_10',
        strategy: 'TREND_KALMAN_BREAKOUT',
      });
    }

    const html = renderToStaticMarkup(
      <ApexOmniDeskV10
        initialTab="GOVERNANCE"
        initialSymbol="1HZ25V"
        initialGovernanceState={gov}
      />
    );

    expect(html).toContain('Trades Demo (trio): 25');
    expect(html).toContain('Demo API: 25 / 1200 trades');
    expect(html).toContain('Deep OOS + Holdout 20%: Aprovado');
    expect(html).toContain('Demo 35t');
    expect(html).toContain('OOS OK (1HZ25V)');
    expect(html).toMatch(/IC inf\. Demo: \+\d+\.\d{3}R/);
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });

  it('renderiza a aba Governança com trades Demo sem OOS validado ainda, sem NaN/undefined', () => {
    let gov = createInitialAdaptiveGovernanceState(DEFAULT_OMNI_V10_RISK_CONFIG);
    for (let i = 0; i < 15; i++) {
      gov = recordClosedTradeInGovernance(gov, {
        mode: 'DERIV_API_DEMO',
        dataSource: 'DERIV_WS',
        netR: 0.6,
        symbol: '1HZ25V',
        strategy: 'MEAN_REV_KELTNER_OU',
      });
    }

    const html = renderToStaticMarkup(
      <ApexOmniDeskV10
        initialTab="GOVERNANCE"
        initialSymbol="1HZ25V"
        initialGovernanceState={gov}
      />
    );

    expect(html).toContain('Trades Demo (trio): 0');
    expect(html).toContain('Demo API: 0 / 1200 trades');
    expect(html).toContain('Demo 15t');
    expect(html).toContain('Deep OOS + Holdout 20%: Pendente');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('undefined');
  });
});
