import { describe, expect, it } from 'vitest';
import type { TickData } from '@/lib/types';
import {
  DEFAULT_APEX_HFT_CONFIG,
  createEmptyApexSessionStats,
  type ApexEntryFingerprint,
} from '@/features/trading/services/apex-hft-engine';
import {
  applyAutopsyToProfile,
  buildProfitLossDiagnosticReport,
  createEmptyAssetLearningProfile,
  runTradeAutopsy,
} from '@/features/trading/services/apex-adaptive-engine';
import {
  buildUnifiedMasterPostMortemReport,
  computeWinningFingerprintMemory,
  detectFastRegimeShift,
  runAutonomousMetaAudit,
} from '@/features/trading/services/apex-meta-auditor';

function makeFp(overrides?: Partial<ApexEntryFingerprint>): ApexEntryFingerprint {
  return {
    vr2: 0.85,
    vr4: 0.72,
    vr8: 0.78,
    lag1Autocorr: -0.18,
    ofiScore: 0.42,
    zStretch: 2.35,
    volRatio: 1.05,
    signEntropy: 0.94,
    regime: 'MEAN_REVERTING',
    strategy: 'SNAPBACK_REVERSION',
    direction: 'PUT',
    evAtEntry: 0.032,
    durationTicks: 5,
    ...overrides,
  };
}

function makeReversionToTrendTicks(): TickData[] {
  const ticks: TickData[] = [];
  let price = 100;
  // 80 ticks anti-persistentes (reversão à média, VR4 < 0.7)
  for (let i = 0; i < 80; i++) {
    const sign = i % 2 === 0 ? 1 : -1;
    price = 100 + sign * (0.2 + (i % 3) * 0.03);
    ticks.push({ epoch: 1_700_000_000 + i, price: Number(price.toFixed(5)) });
  }
  // 45 ticks em forte tendência persistente (VR4 > 1.35)
  let step = 0.06;
  for (let i = 0; i < 45; i++) {
    step = 0.72 * step + 0.04;
    price += step;
    ticks.push({ epoch: 1_700_000_080 + i, price: Number(price.toFixed(5)) });
  }
  return ticks;
}

describe('apex-meta-auditor', () => {
  it('computes winning fingerprint memory from WON autopsies', () => {
    const win1 = runTradeAutopsy({
      id: 'w1',
      timestamp: '2026-12-21T10:00:00.000Z',
      source: 'LIVE',
      symbol: '1HZ75V',
      entryPrice: 100,
      exitPrice: 99.5,
      pnl: 1.85,
      outcome: 'WON',
      fingerprint: makeFp({ zStretch: 2.4, ofiScore: 0.44, volRatio: 1.0, vr4: 0.7 }),
    });
    const win2 = runTradeAutopsy({
      id: 'w2',
      timestamp: '2026-12-21T10:02:00.000Z',
      source: 'LIVE',
      symbol: '1HZ75V',
      entryPrice: 100,
      exitPrice: 99.4,
      pnl: 1.85,
      outcome: 'WON',
      fingerprint: makeFp({ zStretch: 2.6, ofiScore: 0.56, volRatio: 1.2, vr4: 0.8 }),
    });
    const loss1 = runTradeAutopsy({
      id: 'l1',
      timestamp: '2026-12-21T10:04:00.000Z',
      source: 'LIVE',
      symbol: '1HZ75V',
      entryPrice: 100,
      exitPrice: 100.8,
      pnl: -2,
      outcome: 'LOST',
      fingerprint: makeFp({ zStretch: 1.2, ofiScore: 0.1, volRatio: 2.1, vr4: 1.4 }),
    });

    const memory = computeWinningFingerprintMemory([win1, win2, loss1]);
    expect(memory.winCount).toBe(2);
    expect(memory.avgWinAbsZ).toBeCloseTo(2.5, 2);
    expect(memory.avgWinAbsOfi).toBeCloseTo(0.5, 2);
    expect(memory.avgWinVolRatio).toBeCloseTo(1.1, 2);
    expect(memory.dominantStrategy).toBe('SNAPBACK_REVERSION');
  });

  it('detects structural TREND_BREAKOUT and fast 4-trade EDGE_DECAY_FAST regime shifts', () => {
    const breakoutTicks = makeReversionToTrendTicks();
    const breakoutShift = detectFastRegimeShift('1HZ100V', breakoutTicks, [], 0.535);
    expect(breakoutShift.shiftType).toBe('TREND_BREAKOUT');
    expect(['TRANSITION', 'SHIFT_DETECTED']).toContain(breakoutShift.severity);
    expect(breakoutShift.metrics.deltaVr4).toBeGreaterThan(0.25);

    const rapidLosses = Array.from({ length: 5 }, (_, i) =>
      runTradeAutopsy({
        id: `fast_loss_${i}`,
        timestamp: `2026-12-21T11:0${i}:00.000Z`,
        source: 'LIVE',
        symbol: 'R_100',
        entryPrice: 100,
        exitPrice: 100.5,
        pnl: -2,
        outcome: 'LOST',
        fingerprint: makeFp(),
      })
    );
    const decayShift = detectFastRegimeShift('R_100', [], rapidLosses, 0.535);
    expect(decayShift.shiftType).toBe('EDGE_DECAY_FAST');
    expect(decayShift.severity).toBe('SHIFT_DETECTED');
    expect(decayShift.recommendedAction).toBe('RECALIBRATE_TICKS');

    // Imunidade a gaps temporais (v8.1): salto de 20 min no meio da série não pode gerar falso VOL_REGIME_JUMP 4.5x+
    const gappedSeries: TickData[] = [];
    for (let i = 0; i < 80; i++) {
      gappedSeries.push({ epoch: 1_700_000_000 + i, price: 1000 + (i % 2 === 0 ? 0.2 : -0.2) });
    }
    for (let i = 0; i < 40; i++) {
      gappedSeries.push({ epoch: 1_700_001_500 + i, price: 1025 + (i % 2 === 0 ? 0.2 : -0.2) });
    }
    const gapShift = detectFastRegimeShift('1HZ10V', gappedSeries, [], 0.535);
    expect(gapShift.shiftType).not.toBe('VOL_REGIME_JUMP');
    expect(gapShift.metrics.volExpansionRatio).toBeLessThan(1.5);
  });

  it('detects funnel starvation and directional bleed in runAutonomousMetaAudit and proposes bounded fixes', () => {
    let starvedProfile = createEmptyAssetLearningProfile('1HZ50V');
    starvedProfile.offsets.zRevertMinOffset = 0.16;

    let bleedingProfile = createEmptyAssetLearningProfile('1HZ75V');
    // 6 CALL losses vs 4 PUT wins -> forte assimetria direcional em CALL
    for (let i = 0; i < 6; i++) {
      bleedingProfile = applyAutopsyToProfile(
        bleedingProfile,
        runTradeAutopsy({
          id: `call_loss_${i}`,
          timestamp: `2026-12-21T12:0${i}:00.000Z`,
          source: 'LIVE',
          symbol: '1HZ75V',
          entryPrice: 100,
          exitPrice: 99.5,
          pnl: -1,
          outcome: 'LOST',
          fingerprint: makeFp({ direction: 'CALL', zStretch: -2.4, ofiScore: -0.45 }),
        }),
        0.8,
        0.53
      );
    }
    for (let i = 0; i < 4; i++) {
      bleedingProfile = applyAutopsyToProfile(
        bleedingProfile,
        runTradeAutopsy({
          id: `put_win_${i}`,
          timestamp: `2026-12-21T12:1${i}:00.000Z`,
          source: 'LIVE',
          symbol: '1HZ75V',
          entryPrice: 100,
          exitPrice: 99.5,
          pnl: 0.9,
          outcome: 'WON',
          fingerprint: makeFp({ direction: 'PUT', zStretch: 2.4, ofiScore: 0.45 }),
        }),
        0.8,
        0.53
      );
    }

    const report = runAutonomousMetaAudit({
      trigger: 'STARVATION',
      symbols: ['1HZ50V', '1HZ75V'],
      profilesBySymbol: {
        '1HZ50V': starvedProfile,
        '1HZ75V': bleedingProfile,
      },
      vetoFunnelBySymbol: {
        '1HZ50V': { NO_EXHAUSTION: 180, EV_NEGATIVE: 40 },
        '1HZ75V': { NO_EXHAUSTION: 20 },
      },
      droughtStateBySymbol: {
        '1HZ50V': { factor: 0.75, stageLabel: 'Relaxando', idleSeconds: 160, idleTicks: 160 },
        '1HZ75V': { factor: 0, stageLabel: 'Sniper', idleSeconds: 10, idleTicks: 10 },
      },
      regimeShiftBySymbol: {
        '1HZ50V': detectFastRegimeShift('1HZ50V', [], [], 0.535),
        '1HZ75V': detectFastRegimeShift('1HZ75V', [], bleedingProfile.recentAutopsies, 0.535),
      },
      ticksBySymbol: { '1HZ50V': [], '1HZ75V': [] },
      payoutPctBySymbol: { '1HZ50V': 95, '1HZ75V': 95 },
      config: DEFAULT_APEX_HFT_CONFIG,
      autoApplyEnabled: true,
    });

    expect(report.starvationAlerts.some((a) => a.symbol === '1HZ50V')).toBe(true);
    expect(
      report.proposals.some((p) => p.symbol === '1HZ50V' && p.kind === 'RELAX_STARVED_OFFSET')
    ).toBe(true);
    expect(
      report.proposals.some(
        (p) =>
          p.symbol === '1HZ75V' &&
          p.kind === 'DISABLE_BLEEDING_DIRECTION' &&
          p.directionTogglePatch?.CALL === false
      )
    ).toBe(true);
    expect(report.liveTradesAnalyzed).toBe(10);
    expect(report.slices.byDirection.length).toBeGreaterThanOrEqual(2);
  });

  it('builds a single self-contained Unified Master Post-Mortem Report JSON with executive Markdown', () => {
    const p1 = createEmptyAssetLearningProfile('1HZ10V');
    const consolidated = buildProfitLossDiagnosticReport(['1HZ10V'], { '1HZ10V': p1 });
    const shift = detectFastRegimeShift('1HZ10V', [], [], 0.535);

    const master = buildUnifiedMasterPostMortemReport({
      mode: 'DEMO_LIVE',
      studyGranularity: 'ticks',
      config: DEFAULT_APEX_HFT_CONFIG,
      selectedSymbols: ['1HZ10V'],
      armedSymbols: ['1HZ10V'],
      sessionStats: createEmptyApexSessionStats(),
      learningProfilesBySymbol: { '1HZ10V': p1 },
      consolidatedDiagnostic: consolidated,
      ledger: [],
      executionMetricsBySymbol: {},
      vetoFunnelBySymbol: { '1HZ10V': { NO_EXHAUSTION: 45 } },
      droughtStateBySymbol: {
        '1HZ10V': { factor: 0.25, stageLabel: 'Flexível', idleSeconds: 70, idleTicks: 70 },
      },
      regimeShiftBySymbol: { '1HZ10V': shift },
      snapshotsBySymbol: {},
      payoutQuotesBySymbol: {},
      brokerScanResults: [],
      latestMetaAudit: null,
      metaAuditHistory: [],
    });

    expect(master.schemaVersion).toBe('apex-master-postmortem-v3');
    expect(master.deskVersion).toBe('v8.1');
    expect(master.perAssetDossiers['1HZ10V']).toBeDefined();
    expect('backtestVetoFunnel' in master.perAssetDossiers['1HZ10V']).toBe(true);
    expect('microstructureProfile' in master.perAssetDossiers['1HZ10V']).toBe(true);
    expect(Array.isArray(master.perAssetDossiers['1HZ10V'].evaluatedCandidates)).toBe(true);
    expect(master.crossAssetSlices).toBeDefined();
    expect(master.consolidatedDiagnostic).toBeDefined();
    expect(master.executiveSummaryMarkdown).toContain('Relatório Mestre Unificado Pós-Mortem');
    expect(master.executiveSummaryMarkdown).toContain('v8.1');
  });

  it('proposes SWAP_DEAD_ASSET for noisy zero-trade symbols and DISABLE_IMPULSE_ON_REVERSION when Impulse bleeds', () => {
    const noisyProfile = createEmptyAssetLearningProfile('R_100');
    let impulseBleedProfile = createEmptyAssetLearningProfile('1HZ25V');
    impulseBleedProfile.enabledStrategies = {
      IMPULSE_CONTINUATION: true,
      SNAPBACK_REVERSION: true,
    };
    for (let i = 0; i < 4; i++) {
      impulseBleedProfile = applyAutopsyToProfile(
        impulseBleedProfile,
        runTradeAutopsy({
          id: `imp_loss_${i}`,
          timestamp: `2026-12-22T10:0${i}:00.000Z`,
          source: 'LIVE',
          symbol: '1HZ25V',
          entryPrice: 100,
          exitPrice: 99.6,
          pnl: -1,
          outcome: 'LOST',
          fingerprint: makeFp({
            strategy: 'IMPULSE_CONTINUATION',
            regime: 'TREND_PERSISTENT',
            direction: 'CALL',
            vr4: 1.24,
            ofiScore: 0.6,
            zStretch: 1.35,
          }),
        }),
        0.8,
        0.53
      );
    }

    const report = runAutonomousMetaAudit({
      trigger: 'AUTO_BLOCK',
      symbols: ['R_100', '1HZ25V'],
      profilesBySymbol: {
        R_100: noisyProfile,
        '1HZ25V': impulseBleedProfile,
      },
      vetoFunnelBySymbol: {
        // v8.0: gatilho acelerado a partir de 350 vetos sem trades LIVE
        R_100: { REGIME_NOISE: 240, REGIME_EDGE: 130 },
        '1HZ25V': { NO_EXHAUSTION: 40 },
      },
      droughtStateBySymbol: {
        R_100: { factor: 1, stageLabel: 'Exploração Segura', idleSeconds: 300, idleTicks: 300 },
        '1HZ25V': { factor: 0, stageLabel: 'Sniper', idleSeconds: 10, idleTicks: 10 },
      },
      regimeShiftBySymbol: {
        R_100: detectFastRegimeShift('R_100', [], [], 0.535),
        '1HZ25V': detectFastRegimeShift('1HZ25V', [], impulseBleedProfile.recentAutopsies, 0.535),
      },
      ticksBySymbol: { R_100: [], '1HZ25V': [] },
      payoutPctBySymbol: { R_100: 95, '1HZ25V': 95 },
      config: DEFAULT_APEX_HFT_CONFIG,
      autoApplyEnabled: true,
      autoRotateDeadAssets: true,
      replacementCandidates: [{ symbol: 'R_75', rankingScore: 82, portfolioScore: 76 }],
      openSymbols: [],
    });

    const swapProp = report.proposals.find((p) => p.kind === 'SWAP_DEAD_ASSET');
    expect(swapProp).toBeDefined();
    expect(swapProp?.symbol).toBe('R_100');
    expect(swapProp?.swapReplacementSymbol).toBe('R_75');
    expect(swapProp?.status).toBe('APPLIED');

    const disableImpProp = report.proposals.find((p) => p.kind === 'DISABLE_IMPULSE_ON_REVERSION');
    expect(disableImpProp).toBeDefined();
    expect(disableImpProp?.symbol).toBe('1HZ25V');
    expect(disableImpProp?.strategyTogglePatch?.IMPULSE_CONTINUATION).toBe(false);
    expect(disableImpProp?.status).toBe('APPLIED');
  });
});
