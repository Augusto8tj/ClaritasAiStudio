import { describe, expect, it } from 'vitest';
import type { CandleData, TickData } from '@/lib/types';
import {
  analyzeMicrostructure,
  classifyApexAssetClass,
  computeEmpiricalLatencyDragPct,
  computePathExcursionsBps,
  computeReturnCorrelation,
  createEmptyApexSessionStats,
  DEFAULT_APEX_HFT_CONFIG,
  evaluateApexSignal,
  formatSecondsAsDurationPair,
  getAllowedStudyHorizons,
  getAllowedStudyTimeHorizonsSeconds,
  getUtcSessionFromEpoch,
  parseDerivSymbolContractRules,
  recordDurationRejectionOnRules,
  resampleSeriesForHorizon,
  resolveAdaptiveDurationForSymbol,
  runApexTickBacktest,
  type ApexEntryFingerprint,
} from '@/features/trading/services/apex-hft-engine';
import {
  ADAPTIVE_OFFSET_BOUNDS,
  APEX_CAUSE_CATALOG,
  applyAutopsyToProfile,
  applyBatchHolmBonferroni,
  applyHolmBonferroni,
  buildProfitLossDiagnosticReport,
  clampAdaptiveOffsets,
  computeEmpiricalPriorByStrategy,
  computeOneSidedBinomialPValue,
  computePortfolioAllocationFactor,
  createEmptyAssetLearningProfile,
  evaluateProfileDrift,
  formatProfitLossReportCsv,
  formatProfitLossReportMarkdown,
  getEffectiveThresholds,
  isStudyOosNegativeForAutoDisarm,
  mergeLiveAutopsiesIntoStudyProfile,
  normalizeLearningProfile,
  runAdaptiveTickWalkForwardStudy,
  runAdaptiveWalkForwardStudy,
  runTradeAutopsy,
  scoreWalkForwardCandidateForRanking,
  type ApexWalkForwardStudy,
} from '@/features/trading/services/apex-adaptive-engine';
import {
  computeAdaptiveAssetStudySpec,
  detectAnyMarketSymbolFromFilename,
  importExternalOhlcvFiles,
} from '@/features/trading/services/apex-market-adapter';

function makeFingerprint(overrides?: Partial<ApexEntryFingerprint>): ApexEntryFingerprint {
  return {
    vr2: 1.15,
    vr4: 1.24,
    vr8: 1.32,
    lag1Autocorr: 0.14,
    ofiScore: 0.68,
    zStretch: 1.35,
    volRatio: 1.05,
    signEntropy: 0.85,
    regime: 'TREND_PERSISTENT',
    strategy: 'IMPULSE_CONTINUATION',
    direction: 'CALL',
    evAtEntry: 0.04,
    durationTicks: 5,
    ...overrides,
  };
}

function buildDeterministicCandles(count: number): CandleData[] {
  const candles: CandleData[] = [];
  let price = 1000;
  let prevStep = 0.2;
  for (let i = 0; i < count; i++) {
    const phase = Math.floor(i / 140) % 2;
    const wave = Math.sin(i * 0.23) * 0.65;
    const step =
      phase === 0
        ? 0.55 * prevStep + 0.55 * wave + (i % 7 === 0 ? 0.35 : -0.1)
        : -0.45 * prevStep + 0.4 * Math.sin(i * 0.9);
    prevStep = step;
    const open = price;
    price = Math.max(100, price + step);
    candles.push({
      epoch: 1700000000 + i * 60,
      open,
      high: Math.max(open, price) + 0.2,
      low: Math.min(open, price) - 0.2,
      close: Number(price.toFixed(4)),
    });
  }
  return candles;
}

function buildDeterministicTicks(count: number): TickData[] {
  return buildDeterministicCandles(count).map((c, idx) => ({
    epoch: 1700000000 + idx,
    price: c.close,
  }));
}

describe('apex-adaptive-engine & upgrades', () => {
  it('classifies strong trend win correctly', () => {
    const autopsy = runTradeAutopsy({
      id: 't1',
      timestamp: '2026-12-19T12:00:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 101,
      pnl: 1.8,
      outcome: 'WON',
      fingerprint: makeFingerprint({ ofiScore: 0.72, vr4: 1.25 }),
    });

    expect(autopsy.primaryCauseId).toBe('STRONG_OFI_CONVICTION');
    expect(autopsy.outcome).toBe('WON');
    expect(autopsy.lesson.length).toBeGreaterThan(10);
  });

  it('classifies loss drivers deterministically including secondary causes and MFE/MAE', () => {
    const volAndLate = runTradeAutopsy({
      id: 'l1',
      timestamp: '2026-12-19T12:01:00.000Z',
      source: 'LIVE',
      symbol: 'R_100',
      entryPrice: 100,
      exitPrice: 99,
      pnl: -2,
      outcome: 'LOST',
      fingerprint: makeFingerprint({ volRatio: 1.82, zStretch: 2.25 }),
    });
    expect(volAndLate.primaryCauseId).toBe('VOL_EXPANSION');
    expect(volAndLate.secondaryCauseLabels?.some((s) => s.includes('Tardia'))).toBe(true);
    expect(volAndLate.suggestedDelta.volRatioMaxOffset).toBeLessThan(0);

    const lateExpired = runTradeAutopsy({
      id: 'l_mfe',
      timestamp: '2026-12-19T12:02:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 99.8,
      pnl: -2,
      outcome: 'LOST',
      mfeBps: 12,
      maeBps: -10,
      fingerprint: makeFingerprint({ ofiScore: 0.65, zStretch: 1.2, volRatio: 1.0, vr4: 1.25 }),
    });
    expect(lateExpired.primaryCauseId).toBe('EXPIRED_TOO_LATE');

    const adverseStart = runTradeAutopsy({
      id: 'l_mae',
      timestamp: '2026-12-19T12:03:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 99.5,
      pnl: -2,
      outcome: 'LOST',
      mfeBps: 0.05,
      maeBps: -9.5,
      fingerprint: makeFingerprint({ ofiScore: 0.65, zStretch: 1.2, volRatio: 1.0, vr4: 1.25 }),
    });
    expect(adverseStart.primaryCauseId).toBe('ADVERSE_FROM_START');
  });

  it('classifies tie/draw without mutating adaptive offsets', () => {
    const drawAutopsy = runTradeAutopsy({
      id: 'd1',
      timestamp: '2026-12-19T12:05:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 100,
      pnl: 0,
      outcome: 'DRAW',
      fingerprint: makeFingerprint(),
    });
    expect(drawAutopsy.primaryCauseId).toBe('TIE_SCRATCH');
    expect(Object.keys(drawAutopsy.suggestedDelta).length).toBe(0);
  });

  it('strictly clamps adaptive offsets within anti-overfitting bounds', () => {
    const clamped = clampAdaptiveOffsets({
      ofiMinOffset: 5,
      zTrendMinOffset: -9,
      zTrendMaxOffset: -10,
      zRevertMinOffset: 10,
      volRatioMaxOffset: -10,
      vrEdgeMinOffset: 3,
    });

    expect(clamped.ofiMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.ofiMinOffset.max);
    expect(clamped.zTrendMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.zTrendMinOffset.min);
    expect(clamped.zTrendMaxOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.zTrendMaxOffset.min);
    expect(clamped.zRevertMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.zRevertMinOffset.max);
    expect(clamped.volRatioMaxOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.volRatioMaxOffset.min);
    expect(clamped.vrEdgeMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.vrEdgeMinOffset.max);
  });

  it('computes Holm-Bonferroni correction and binomial one-sided p-values accurately', () => {
    const pStrong = computeOneSidedBinomialPValue(68, 100, 0.52);
    const pWeak = computeOneSidedBinomialPValue(50, 100, 0.52);
    expect(pStrong).toBeLessThan(0.01);
    expect(pWeak).toBeGreaterThan(0.5);

    const adj = applyHolmBonferroni([0.01, 0.04, 0.2]);
    expect(adj[0]).toBeCloseTo(0.03, 2);
    expect(adj[1]).toBeCloseTo(0.08, 2);
    expect(adj[2]).toBeCloseTo(0.2, 2);
  });

  it('detects concept drift and auto-demotes an OOS_VALIDATED profile under persistent live losses', () => {
    let profile = createEmptyAssetLearningProfile('1HZ10V');
    profile.status = 'OOS_VALIDATED';
    profile.offsets.ofiMinOffset = 0.05;

    for (let i = 0; i < 14; i++) {
      const autopsy = runTradeAutopsy({
        id: `dr_${i}`,
        timestamp: `2026-12-19T12:${String(i).padStart(2, '0')}:00.000Z`,
        source: 'LIVE',
        symbol: '1HZ10V',
        entryPrice: 100,
        exitPrice: 99,
        pnl: -2,
        outcome: 'LOST',
        fingerprint: makeFingerprint(),
      });
      profile = applyAutopsyToProfile(profile, autopsy, 0.8, 0.526);
    }

    const drift = evaluateProfileDrift(profile.recentAutopsies, 0.526);
    expect(drift.status).toBe('DRIFT_DEMOTED');
    expect(profile.status).toBe('DRIFT_PAUSED');
    expect(profile.offsets.ofiMinOffset).toBe(0);
  });

  it('computes return correlation and MFE/MAE excursions accurately', () => {
    const base = buildDeterministicTicks(60);
    const identical = base.map((pt) => ({ ...pt }));
    const inverted = base.map((pt, i) => ({
      epoch: pt.epoch,
      price: i === 0 ? 1000 : 1000 * (1000 / pt.price),
    }));

    expect(computeReturnCorrelation(base, identical, 60)).toBeGreaterThan(0.99);
    expect(computeReturnCorrelation(base, inverted, 60)).toBeLessThan(-0.98);

    const callExc = computePathExcursionsBps(100, 'CALL', [100.5, 99.8, 100.2]);
    expect(callExc.mfeBps).toBeCloseTo(50, 1);
    expect(callExc.maeBps).toBeCloseTo(-20, 1);

    const putExc = computePathExcursionsBps(100, 'PUT', [99.4, 100.3, 99.9]);
    expect(putExc.mfeBps).toBeCloseTo(60, 1);
    expect(putExc.maeBps).toBeCloseTo(-30, 1);
  });

  it('respects per-strategy disable toggles and empirical priors in evaluateApexSignal', () => {
    const trendTicks: TickData[] = [];
    let price = 100;
    let step = 0.04;
    for (let i = 0; i < 90; i++) {
      const wave = i % 18 < 12 ? 0.025 : -0.008;
      step = 0.65 * step + wave;
      price += step;
      trendTicks.push({ epoch: 1_700_000_000 + i, price: Number(price.toFixed(5)) });
    }
    const snap = analyzeMicrostructure(trendTicks);
    const blocked = evaluateApexSignal(
      snap,
      { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' },
      createEmptyApexSessionStats(),
      500,
      undefined,
      {
        enabledStrategies: { IMPULSE_CONTINUATION: false, SNAPBACK_REVERSION: true },
      }
    );
    expect(blocked.direction).toBe('HOLD');
    expect(blocked.vetoCode).toBe('STRATEGY_DISABLED');

    const profile = createEmptyAssetLearningProfile('1HZ10V');
    profile.featureBuckets.strategy.IMPULSE_CONTINUATION = { wins: 2, total: 20, pnl: -15 };
    const priors = computeEmpiricalPriorByStrategy(profile.featureBuckets, 0.526);
    expect(priors.IMPULSE_CONTINUATION).toBeLessThan(0.45);
  });

  it('updates learning profile buckets, cause stats, and offsets monotonically', () => {
    let profile = createEmptyAssetLearningProfile('1HZ10V');
    for (let i = 0; i < 40; i++) {
      const autopsy = runTradeAutopsy({
        id: `seq_${i}`,
        timestamp: `2026-12-19T12:${String(i).padStart(2, '0')}:00.000Z`,
        source: 'REPLAY',
        symbol: '1HZ10V',
        entryPrice: 100,
        exitPrice: 99,
        pnl: -2,
        outcome: 'LOST',
        fingerprint: makeFingerprint({ ofiScore: 0.41, zStretch: 1.1, volRatio: 1.0 }),
      });
      profile = applyAutopsyToProfile(profile, autopsy, 1.0);
    }

    expect(profile.totalAutopsies).toBe(40);
    expect(profile.losses).toBe(40);
    expect(profile.status).toBe('LEARNING_LIVE');
    expect(profile.offsets.ofiMinOffset).toBe(ADAPTIVE_OFFSET_BOUNDS.ofiMinOffset.max);
    const eff = getEffectiveThresholds('balanced', profile.offsets);
    expect(eff.ofiMin).toBeCloseTo(0.60, 2);
    expect(eff.snapbackOfiMin).toBeCloseTo(0.18, 2);
    expect(eff.snapbackOfiMax).toBeCloseTo(0.42, 2);
    expect(eff.volMin).toBeCloseTo(0.78, 2);
    expect(eff.entropyMax).toBeCloseTo(0.975, 3);
  });

  it('runs deterministic 70/30 Walk-Forward study on both 1m candles and real tick series with P10/P50/P90 signature and candidate scoreboard', () => {
    const candles = buildDeterministicCandles(1000);
    const candleStudy = runAdaptiveWalkForwardStudy('SYNTH_1M', candles, DEFAULT_APEX_HFT_CONFIG, 500);
    expect(candleStudy.granularity).toBe('1m');
    expect(candleStudy.totalBars).toBe(1000);
    expect(candleStudy.inSampleBars).toBe(700);
    expect(candleStudy.outOfSampleBars).toBe(300);
    expect(candleStudy.holmAdjustedPValue).toBeDefined();
    expect(candleStudy.microstructureProfile?.sampleBars).toBeGreaterThan(500);
    expect((candleStudy.evaluatedCandidates?.length ?? 0)).toBeGreaterThanOrEqual(8);

    const ticks = buildDeterministicTicks(1200);
    const tickBt = runApexTickBacktest('SYNTH_T', ticks, DEFAULT_APEX_HFT_CONFIG, 500);
    expect(tickBt.granularity).toBe('ticks');
    expect(tickBt.barsAnalyzed).toBe(1200);

    const tickStudy = runAdaptiveTickWalkForwardStudy('SYNTH_T', ticks, DEFAULT_APEX_HFT_CONFIG, 500);
    expect(tickStudy.granularity).toBe('ticks');
    expect(tickStudy.inSampleBars).toBe(840);
    expect(tickStudy.outOfSampleBars).toBe(360);
    expect(tickStudy.empiricalPriorByStrategy).toBeDefined();
    expect(tickStudy.microstructureProfile?.sampleBars).toBeGreaterThan(800);
    expect((tickStudy.evaluatedCandidates?.length ?? 0)).toBeGreaterThanOrEqual(10);
  });

  it('builds consolidated multi-asset Profit/Loss diagnostic report with Markdown and CSV exports', () => {
    let p1 = createEmptyAssetLearningProfile('1HZ10V');
    let p2 = createEmptyAssetLearningProfile('R_100');

    for (let i = 0; i < 3; i++) {
      const lossVol = runTradeAutopsy({
        id: `rep_loss_${i}`,
        timestamp: `2026-12-19T13:0${i}:00.000Z`,
        source: 'LIVE',
        symbol: '1HZ10V',
        entryPrice: 100,
        exitPrice: 99,
        pnl: -2,
        outcome: 'LOST',
        mfeBps: 0.4,
        maeBps: -8.5,
        fingerprint: makeFingerprint({ volRatio: 1.85, ofiScore: 0.62 }),
      });
      p1 = applyAutopsyToProfile(p1, lossVol, 1.0);
    }

    for (let i = 0; i < 2; i++) {
      const winOfi = runTradeAutopsy({
        id: `rep_win_${i}`,
        timestamp: `2026-12-19T13:1${i}:00.000Z`,
        source: 'REPLAY',
        symbol: 'R_100',
        entryPrice: 200,
        exitPrice: 201,
        pnl: 1.8,
        outcome: 'WON',
        mfeBps: 14,
        maeBps: -1.5,
        fingerprint: makeFingerprint({ ofiScore: 0.74, vr4: 1.28, volRatio: 0.9 }),
      });
      p2 = applyAutopsyToProfile(p2, winOfi, 1.0);
    }

    const report = buildProfitLossDiagnosticReport(
      ['1HZ10V', 'R_100', '1HZ100V'],
      { '1HZ10V': p1, R_100: p2 },
      { scopeSymbol: null, sourceFilter: 'ALL' }
    );

    expect(Object.keys(APEX_CAUSE_CATALOG).length).toBe(17);
    expect(report.scope).toBe('ALL_RADAR');
    expect(report.symbolsCovered).toEqual(['1HZ10V', 'R_100', '1HZ100V']);
    expect(report.assetsWithDataCount).toBe(2);
    expect(report.totalAutopsies).toBe(5);
    expect(report.totalWins).toBe(2);
    expect(report.totalLosses).toBe(3);
    expect(report.lossCauses[0].id).toBe('VOL_EXPANSION');
    expect(report.lossCauses[0].count).toBe(3);
    expect(report.lossCauses[0].avgVolRatio).toBeCloseTo(1.85, 2);
    expect(report.winCauses[0].id).toBe('STRONG_OFI_CONVICTION');
    expect(report.recommendations.length).toBeGreaterThanOrEqual(2);

    const liveOnly = buildProfitLossDiagnosticReport(
      ['1HZ10V', 'R_100'],
      { '1HZ10V': p1, R_100: p2 },
      { scopeSymbol: null, sourceFilter: 'LIVE' }
    );
    expect(liveOnly.totalAutopsies).toBe(3);
    expect(liveOnly.totalLosses).toBe(3);
    expect(liveOnly.totalWins).toBe(0);

    const md = formatProfitLossReportMarkdown(report);
    expect(md).toContain('Relatório Completo — Diagnóstico de Lucros & Prejuízos');
    expect(md).toContain('Expansão Vol-of-Vol');
    expect(md).toContain('1HZ10V');

    const csv = formatProfitLossReportCsv(report);
    expect(csv.split('\n').length).toBe(18);
    expect(csv).toContain('VOL_EXPANSION');
  });

  it('includes per-strategy ablation candidates and enforces cross-asset Batch Holm-Bonferroni correction', () => {
    const ticks = buildDeterministicTicks(1200);
    const baseStudy = runAdaptiveTickWalkForwardStudy('1HZ10V', ticks, DEFAULT_APEX_HFT_CONFIG, 500);
    // Candidatos v8.0 (offsets + ablação + Dual-Regime + horizontes 4t/5t/7t/10t)
    expect(baseStudy.multipleTestsCount).toBeGreaterThanOrEqual(12);
    expect([4, 5, 7, 10]).toContain(baseStudy.recommendedDurationTicks);
    expect(baseStudy.recommendedStrategies).toBeDefined();

    // Simula lote de 4 ativos (40 testes na família):
    // - Ativo A: p=0.001 (Forte -> permanece promovido: 0.001 * 40 = 0.04 <= 0.25)
    // - Ativo B: p=0.015 (Marginal -> rebaixado no lote: 0.015 * 39 = 0.585 > 0.25)
    // - Ativo C & D: não promovidos inicialmente
    const mockStudies: ApexWalkForwardStudy[] = [
      {
        ...baseStudy,
        symbol: 'ASSET_STRONG',
        promoted: true,
        binomialPValue: 0.001,
        holmAdjustedPValue: 0.01,
        multipleTestsCount: 10,
        promotionReason: 'Promovido individualmente.',
      },
      {
        ...baseStudy,
        symbol: 'ASSET_MARGINAL',
        promoted: true,
        binomialPValue: 0.015,
        holmAdjustedPValue: 0.15,
        multipleTestsCount: 10,
        promotionReason: 'Promovido individualmente.',
      },
      {
        ...baseStudy,
        symbol: 'ASSET_BASE_1',
        promoted: false,
        binomialPValue: 0.45,
        holmAdjustedPValue: 1,
        multipleTestsCount: 10,
      },
      {
        ...baseStudy,
        symbol: 'ASSET_BASE_2',
        promoted: false,
        binomialPValue: 0.62,
        holmAdjustedPValue: 1,
        multipleTestsCount: 10,
      },
    ];

    const adjusted = applyBatchHolmBonferroni(mockStudies);
    expect(adjusted).toHaveLength(4);
    expect(adjusted[0].batchMultipleTestsCount).toBe(40);
    expect(adjusted[0].promoted).toBe(true);
    expect(adjusted[0].batchHolmAdjustedPValue).toBeCloseTo(0.04, 3);

    expect(adjusted[1].promoted).toBe(false);
    expect(adjusted[1].batchHolmAdjustedPValue).toBeGreaterThan(0.25);
    expect(adjusted[1].promotionReason).toContain('Holm-Bonferroni');

    // Garante compatibilidade com perfis persistidos que trazem campos de lote e ablação
    const normalized = normalizeLearningProfile('ASSET_STRONG', {
      ...createEmptyAssetLearningProfile('ASSET_STRONG'),
      lastStudy: {
        ...adjusted[0],
        autoDisabledStrategy: 'SNAPBACK_REVERSION',
        recommendedStrategies: { IMPULSE_CONTINUATION: true, SNAPBACK_REVERSION: false },
      },
    });
    expect(normalized.lastStudy?.batchMultipleTestsCount).toBe(40);
    expect(normalized.lastStudy?.batchHolmAdjustedPValue).toBeCloseTo(0.04, 3);
    expect(normalized.lastStudy?.autoDisabledStrategy).toBe('SNAPBACK_REVERSION');
    expect(normalized.lastStudy?.recommendedStrategies?.SNAPBACK_REVERSION).toBe(false);
  });

  it('classifies asset classes and UTC session windows accurately', () => {
    expect(classifyApexAssetClass('1HZ10V')).toBe('SYNTHETIC');
    expect(classifyApexAssetClass('R_100')).toBe('SYNTHETIC');
    expect(classifyApexAssetClass('cryBTCUSD')).toBe('CRYPTO');
    expect(classifyApexAssetClass('cryETHUSD')).toBe('CRYPTO');
    expect(classifyApexAssetClass('frxEURUSD')).toBe('FOREX_COMMODITY');
    expect(classifyApexAssetClass('frxXAUUSD')).toBe('FOREX_COMMODITY');

    const toEpoch = (utcHour: number) => Math.floor(Date.UTC(2026, 11, 19, utcHour, 30, 0) / 1000);
    expect(getUtcSessionFromEpoch(toEpoch(2))).toBe('ASIA');
    expect(getUtcSessionFromEpoch(toEpoch(9))).toBe('LONDON');
    expect(getUtcSessionFromEpoch(toEpoch(15))).toBe('NY_OVERLAP');
    expect(getUtcSessionFromEpoch(toEpoch(21))).toBe('OFF_HOURS');
  });

  it('enforces SESSION_WINDOW veto only on non-synthetics and scales stake by portfolioStakeMultiplier', () => {
    const baseEpoch = Math.floor(Date.UTC(2026, 11, 19, 2, 0, 0) / 1000); // ASIA (02:00 UTC)
    const trendTicks: TickData[] = [];
    let price = 100;
    let step = 0.04;
    for (let i = 0; i < 90; i++) {
      const wave = i % 18 < 12 ? 0.025 : -0.008;
      step = 0.65 * step + wave;
      price += step;
      trendTicks.push({ epoch: baseEpoch + i, price: Number(price.toFixed(5)) });
    }
    const snap = analyzeMicrostructure(trendTicks);
    const cfg = { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' as const, baseStake: 4 };

    // Cripto com ASIA bloqueada -> veta por SESSION_WINDOW
    const vetoedCrypto = evaluateApexSignal(snap, cfg, createEmptyApexSessionStats(), 500, undefined, {
      assetClass: 'CRYPTO',
      sessionFilterEnabled: true,
      blockedUtcSessions: ['ASIA'],
    });
    expect(vetoedCrypto.direction).toBe('HOLD');
    expect(vetoedCrypto.vetoCode).toBe('SESSION_WINDOW');

    // Sintético 24/7 ignora blockedUtcSessions e aplica portfolioStakeMultiplier
    const syntheticLow = evaluateApexSignal(snap, cfg, createEmptyApexSessionStats(), 500, undefined, {
      assetClass: 'SYNTHETIC',
      sessionFilterEnabled: true,
      blockedUtcSessions: ['ASIA'],
      portfolioStakeMultiplier: 0.5,
    });
    const syntheticHigh = evaluateApexSignal(snap, cfg, createEmptyApexSessionStats(), 500, undefined, {
      assetClass: 'SYNTHETIC',
      sessionFilterEnabled: true,
      blockedUtcSessions: ['ASIA'],
      portfolioStakeMultiplier: 1.25,
    });
    expect(syntheticLow.vetoCode).not.toBe('SESSION_WINDOW');
    if (syntheticLow.direction !== 'HOLD' && syntheticHigh.direction !== 'HOLD') {
      expect(syntheticHigh.recommendedStake).toBeGreaterThan(syntheticLow.recommendedStake);
    }
  });

  it('computes OOS portfolio allocation multipliers and ranks Top 8 broker candidates deterministically', () => {
    const ticks = buildDeterministicTicks(1200);
    const baseStudy = runAdaptiveTickWalkForwardStudy('1HZ10V', ticks, DEFAULT_APEX_HFT_CONFIG, 500);

    // Drift Paused -> 0.50x
    const pausedAlloc = computePortfolioAllocationFactor({ status: 'DRIFT_PAUSED' }, true);
    expect(pausedAlloc.allocationMultiplier).toBe(0.5);
    expect(pausedAlloc.portfolioScore).toBeLessThan(35);

    // Drift Warning -> 0.65x
    const warnAlloc = computePortfolioAllocationFactor(
      {
        status: 'OOS_VALIDATED',
        driftAssessment: {
          status: 'DRIFT_WARNING',
          recentTotal: 12,
          recentWinRate: 0.4,
          breakevenWinRate: 0.526,
          recentNetPnL: -4,
          reason: 'Alerta',
        },
      },
      true
    );
    expect(warnAlloc.allocationMultiplier).toBe(0.65);

    // Sem estudo -> defensivo 0.50x (nunca arrisca 2x mais que ativo estudado)
    const unstudied = computePortfolioAllocationFactor(createEmptyAssetLearningProfile('R_100'), true);
    expect(unstudied.allocationMultiplier).toBe(0.5);

    // Estudo NÃO promovido com poucos trades OOS (ex.: 2 trades 100%) continua travado em 0.50x (corrige stake invertida!)
    const unpromotedHighScoreStudy: ApexWalkForwardStudy = {
      ...baseStudy,
      symbol: 'UNPROMOTED_NOISE',
      promoted: false,
      baselineOOS: {
        ...baseStudy.baselineOOS,
        totalTrades: 2,
        wins: 2,
        losses: 0,
        winRate: 1,
        profitFactor: 2.5,
        expectancyPerTrade: 0.88,
        netPnL: 1.76,
      },
    };
    const unpromotedAlloc = computePortfolioAllocationFactor(
      { status: 'BASELINE', lastStudy: unpromotedHighScoreStudy },
      true
    );
    expect(unpromotedAlloc.allocationMultiplier).toBe(0.5);

    // Elite OOS -> 1.25x (quando ligado) e 1.00x (quando desligado)
    const eliteStudy: ApexWalkForwardStudy = {
      ...baseStudy,
      symbol: 'ELITE_1',
      promoted: true,
      adaptiveOOS: {
        ...baseStudy.adaptiveOOS,
        totalTrades: 24,
        wins: 17,
        losses: 7,
        winRate: 17 / 24,
        breakevenWinRate: 0.52,
        wilsonLower95: 0.58,
        profitFactor: 2.1,
        expectancyPerTrade: 0.42,
        netPnL: 16.5,
        maxDrawdown: 3.2,
        verdict: 'EDGE_DETECTADO',
      },
    };
    const weakStudy: ApexWalkForwardStudy = {
      ...baseStudy,
      symbol: 'WEAK_1',
      promoted: false,
      baselineOOS: {
        ...baseStudy.baselineOOS,
        totalTrades: 2,
        wins: 0,
        losses: 2,
        winRate: 0,
        profitFactor: 0,
        expectancyPerTrade: -1,
        netPnL: -4,
        verdict: 'AMOSTRA_INSUFICIENTE',
      },
    };

    const eliteAllocOn = computePortfolioAllocationFactor(
      { status: 'OOS_VALIDATED', lastStudy: eliteStudy },
      true
    );
    const eliteAllocOff = computePortfolioAllocationFactor(
      { status: 'OOS_VALIDATED', lastStudy: eliteStudy },
      false
    );
    expect(eliteAllocOn.allocationMultiplier).toBe(1.25);
    expect(eliteAllocOn.portfolioScore).toBeGreaterThanOrEqual(80);
    expect(eliteAllocOff.allocationMultiplier).toBe(1.0);

    const eliteRankScore = scoreWalkForwardCandidateForRanking(eliteStudy);
    const weakRankScore = scoreWalkForwardCandidateForRanking(weakStudy);
    expect(eliteRankScore).toBeGreaterThan(weakRankScore);
  });

  it('parses Deriv contracts_for rules, adapts tick and seconds/minutes durations, filters multipliers-only, and learns runtime rejections', () => {
    // 1) Volatility 1HZ10V: suporta 1–10t
    const volRules = parseDerivSymbolContractRules('1HZ10V', {
      contracts_for: {
        available: [
          { contract_type: 'CALL', contract_category: 'callput', barrier_category: 'euro_atm', min_contract_duration: '1t', max_contract_duration: '10t' },
          { contract_type: 'PUT', contract_category: 'callput', barrier_category: 'euro_atm', min_contract_duration: '1t', max_contract_duration: '10t' },
        ],
      },
    });
    expect(volRules.supportsRiseFallTicks).toBe(true);
    expect(volRules.minTicks).toBe(1);
    expect(volRules.maxTicks).toBe(10);
    expect(getAllowedStudyHorizons(5, volRules)).toEqual([5, 7, 10]);

    // 2) Forex frxEURUSD: exige 5–10t (ignora Higher/Lower euro_non_atm)
    const fxRules = parseDerivSymbolContractRules('frxEURUSD', {
      contracts_for: {
        available: [
          { contract_type: 'CALL', contract_category: 'callput', barrier_category: 'euro_atm', min_contract_duration: '5t', max_contract_duration: '10t' },
          { contract_type: 'PUT', contract_category: 'callput', barrier_category: 'euro_atm', min_contract_duration: '5t', max_contract_duration: '10t' },
          { contract_type: 'CALL', contract_category: 'callput', barrier_category: 'euro_non_atm', min_contract_duration: '1t', max_contract_duration: '10t' },
        ],
      },
    });
    expect(fxRules.supportsRiseFallTicks).toBe(true);
    expect(fxRules.minTicks).toBe(5);
    const adaptedFx = resolveAdaptiveDurationForSymbol(3, fxRules);
    expect(adaptedFx.eligible).toBe(true);
    expect(adaptedFx.duration).toBe(5);
    expect(adaptedFx.durationUnit).toBe('t');
    expect(adaptedFx.adjusted).toBe(true);
    expect(getAllowedStudyHorizons(3, fxRules)).toEqual([5, 7, 10]);

    // 3) CRASH1000: sem Rise/Fall em ticks, mas com Rise/Fall em segundos >= 15s -> comuta automaticamente para 15s
    const crashRules = parseDerivSymbolContractRules('CRASH1000', {
      contracts_for: {
        available: [
          { contract_type: 'MULTUP', contract_category: 'multiplier', min_contract_duration: '1s', max_contract_duration: '365d' },
          { contract_type: 'CALL', contract_category: 'callput', barrier_category: 'euro_atm', min_contract_duration: '15s', max_contract_duration: '365d' },
          { contract_type: 'PUT', contract_category: 'callput', barrier_category: 'euro_atm', min_contract_duration: '15s', max_contract_duration: '365d' },
        ],
      },
    });
    expect(crashRules.supportsRiseFallTicks).toBe(false);
    expect(crashRules.supportsRiseFallSeconds).toBe(true);
    const resolvedCrash = resolveAdaptiveDurationForSymbol(5, crashRules);
    expect(resolvedCrash.eligible).toBe(true);
    expect(resolvedCrash.duration).toBe(15);
    expect(resolvedCrash.durationUnit).toBe('s');
    expect(resolvedCrash.durationSecondsEstimate).toBe(15);
    expect(getAllowedStudyHorizons(5, crashRules)).toEqual([]);
    const crashTimeHorizons = getAllowedStudyTimeHorizonsSeconds(crashRules);
    expect(crashTimeHorizons).toContain(15);
    expect(crashTimeHorizons).toContain(30);
    expect(formatSecondsAsDurationPair(60)).toEqual({
      duration: 1,
      durationUnit: 'm',
      durationSecondsEstimate: 60,
    });

    // 3b) Ativo Multipliers-only (sem CALL/PUT em ticks nem segundos) -> permanece inelegível
    const multOnlyRules = parseDerivSymbolContractRules('MULT_ONLY', {
      contracts_for: {
        available: [
          { contract_type: 'MULTUP', contract_category: 'multiplier', min_contract_duration: '1s', max_contract_duration: '365d' },
          { contract_type: 'MULTDOWN', contract_category: 'multiplier', min_contract_duration: '1s', max_contract_duration: '365d' },
        ],
      },
    });
    expect(multOnlyRules.supportsRiseFallTicks).toBe(false);
    expect(multOnlyRules.supportsRiseFallSeconds).toBe(false);
    expect(resolveAdaptiveDurationForSymbol(5, multOnlyRules).eligible).toBe(false);

    // 4) Aprendizado dinâmico de rejeição em runtime (ticks e segundos)
    const learned = recordDurationRejectionOnRules(
      fxRules,
      'frxEURUSD',
      5,
      'Trading is not offered for this duration.',
      't'
    );
    expect(learned.rejectedTickDurations).toContain(5);
    const nextTry = resolveAdaptiveDurationForSymbol(5, learned);
    expect(nextTry.eligible).toBe(true);
    expect(nextTry.duration).toBe(6);

    const learnedCrash = recordDurationRejectionOnRules(
      crashRules,
      'CRASH1000',
      15,
      'Trading is not offered for this duration.',
      's'
    );
    expect(learnedCrash.rejectedSecondDurations).toContain(15);
    const nextCrashTry = resolveAdaptiveDurationForSymbol(5, learnedCrash);
    expect(nextCrashTry.eligible).toBe(true);
    expect(nextCrashTry.durationSecondsEstimate).toBeGreaterThan(15);

    // 5) Walk-Forward respeita allowedDurationTicks=[5, 7] e nunca recomenda 3t
    const ticks = buildDeterministicTicks(1200);
    const constrainedStudy = runAdaptiveTickWalkForwardStudy(
      'frxEURUSD',
      ticks,
      { ...DEFAULT_APEX_HFT_CONFIG, durationTicks: 3 },
      500,
      { allowedDurationTicks: [5, 7] }
    );
    expect([5, 7]).toContain(constrainedStudy.recommendedDurationTicks);
  });

  it('calibrates Walk-Forward 70/30 directly on multi-scale time horizons (s/m) for seconds-only assets', () => {
    const ticks = buildDeterministicTicks(1800);
    const timeBt = runApexTickBacktest('CRASH1000', ticks, DEFAULT_APEX_HFT_CONFIG, 500, undefined, {
      horizonSeconds: 15,
    });
    expect(timeBt.granularity).toBe('ticks');
    expect(timeBt.barsAnalyzed).toBe(1800);

    const timeStudy = runAdaptiveTickWalkForwardStudy('CRASH1000', ticks, DEFAULT_APEX_HFT_CONFIG, 500, {
      allowedDurationSeconds: [15, 30, 60],
    });
    expect(timeStudy.granularity).toBe('ticks');
    expect(['s', 'm']).toContain(timeStudy.recommendedDurationUnit);
    expect(timeStudy.recommendedDurationValue).toBeGreaterThan(0);
    if (timeStudy.recommendedDurationUnit === 's') {
      expect([15, 30]).toContain(timeStudy.recommendedDurationValue);
    } else {
      expect(timeStudy.recommendedDurationValue).toBe(1);
    }
  });

  it('computes empirical per-asset latency/slippage drag and enforces it inside Gate 5', () => {
    // Menos de 2 execuções reais no Demo -> mantém exatamente o drag base
    const coldDrag = computeEmpiricalLatencyDragPct(2.0, 900, 8, 1, true);
    expect(coldDrag.empiricalActive).toBe(false);
    expect(coldDrag.extraDragPct).toBe(0);
    expect(coldDrag.effectiveLatencyDragPct).toBeCloseTo(2.0, 2);

    // >= 2 execuções com latência alta + slippage adverso positivo -> eleva drag efetivo
    const hotDrag = computeEmpiricalLatencyDragPct(2.0, 850, 6, 6, true);
    expect(hotDrag.empiricalActive).toBe(true);
    expect(hotDrag.extraDragPct).toBeGreaterThan(2.0);
    expect(hotDrag.effectiveLatencyDragPct).toBeGreaterThan(4.0);
    expect(hotDrag.effectiveLatencyDragPct).toBeLessThanOrEqual(14.0);

    // Slippage favorável (negativo) e latência baixa não penalizam além do base
    const cleanDrag = computeEmpiricalLatencyDragPct(2.0, 120, -2, 6, true);
    expect(cleanDrag.empiricalActive).toBe(true);
    expect(cleanDrag.extraDragPct).toBeLessThanOrEqual(0);
    expect(cleanDrag.effectiveLatencyDragPct).toBeLessThanOrEqual(2.0);

    // Cold-start com RTT global alto (670ms) já aplica amortecedor desde o 1º trade, escalado pela duração
    const coldRtt5s = computeEmpiricalLatencyDragPct(2.5, null, null, 0, true, 670, 5);
    const coldRtt15s = computeEmpiricalLatencyDragPct(2.5, null, null, 0, true, 670, 15);
    expect(coldRtt5s.empiricalActive).toBe(true);
    expect(coldRtt5s.effectiveLatencyDragPct).toBeGreaterThan(2.5);
    expect(coldRtt5s.effectiveLatencyDragPct).toBeGreaterThan(coldRtt15s.effectiveLatencyDragPct);

    // Ativo não promovido no OOS NUNCA recebe multiplicador de portfólio > 1.0x
    const unpromotedStrong = computePortfolioAllocationFactor(
      {
        status: 'BASELINE',
        lastStudy: {
          promoted: false,
          baselineOOS: {
            totalTrades: 6,
            profitFactor: 2.2,
            expectancyPerTrade: 0.65,
            wilsonLower95: 0.6,
            breakevenWinRate: 0.53,
          },
          adaptiveOOS: {
            totalTrades: 6,
            profitFactor: 2.2,
            expectancyPerTrade: 0.65,
            wilsonLower95: 0.6,
            breakevenWinRate: 0.53,
          },
        } as any,
      },
      true
    );
    expect(unpromotedStrong.allocationMultiplier).toBeLessThanOrEqual(1.0);

    // Gate 5 usa latencyDragPctOverride (em pontos percentuais) e reduz EV quando drag empírico sobe
    const trendTicks: TickData[] = [];
    let price = 100;
    let step = 0.04;
    for (let i = 0; i < 90; i++) {
      const wave = i % 18 < 12 ? 0.025 : -0.008;
      step = 0.65 * step + wave;
      price += step;
      trendTicks.push({ epoch: 1_700_000_000 + i, price: Number(price.toFixed(5)) });
    }
    const snap = analyzeMicrostructure(trendTicks);
    const cfg = { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' as const };

    const normalDecision = evaluateApexSignal(snap, cfg, createEmptyApexSessionStats(), 500, undefined, {
      latencyDragPctOverride: 1.0,
    });
    const penalizedDecision = evaluateApexSignal(snap, cfg, createEmptyApexSessionStats(), 500, undefined, {
      latencyDragPctOverride: 9.0,
    });

    expect(normalDecision.netExpectedValuePerDollar).toBeGreaterThan(
      penalizedDecision.netExpectedValuePerDollar
    );
    expect(penalizedDecision.gates[4]?.label).toContain('Empírico');
  });

  it('prevents paradoxical relaxation on WON trades and freezes OOS_VALIDATED offsets under live noise', () => {
    const winAutopsy = runTradeAutopsy({
      id: 'win_no_relax',
      timestamp: '2026-12-20T10:00:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 101,
      pnl: 1.85,
      outcome: 'WON',
      fingerprint: makeFingerprint({ ofiScore: 0.74, vr4: 1.28 }),
    });
    expect(Object.keys(winAutopsy.suggestedDelta).length).toBe(0);

    let validated = createEmptyAssetLearningProfile('1HZ10V');
    validated.status = 'OOS_VALIDATED';
    validated.offsets = {
      ...validated.offsets,
      ofiMinOffset: 0.06,
      volRatioMaxOffset: -0.1,
    };

    const singleLoss = runTradeAutopsy({
      id: 'loss_frozen',
      timestamp: '2026-12-20T10:01:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 99,
      pnl: -2,
      outcome: 'LOST',
      fingerprint: makeFingerprint({ volRatio: 1.85, ofiScore: 0.5 }),
    });

    const updated = applyAutopsyToProfile(validated, singleLoss, 1.0, 0.526);
    expect(updated.status).toBe('OOS_VALIDATED');
    expect(updated.offsets.ofiMinOffset).toBe(0.06);
    expect(updated.offsets.volRatioMaxOffset).toBe(-0.1);
    expect(updated.totalAutopsies).toBe(1);
    expect(updated.featureBuckets.direction.CALL.total).toBe(1);
  });

  it('classifies SLIPPAGE_EXECUTION_LOSS cleanly without mutating signal thresholds', () => {
    const slipAutopsy = runTradeAutopsy({
      id: 'slip_1',
      timestamp: '2026-12-20T10:05:00.000Z',
      source: 'LIVE',
      symbol: 'R_100',
      entryPrice: 100,
      exitPrice: 99.9,
      pnl: -2,
      outcome: 'LOST',
      slippageBps: 2.8,
      shadowMirrorWon: true,
      fingerprint: makeFingerprint({ volRatio: 1.0, ofiScore: 0.7 }),
    });
    expect(slipAutopsy.primaryCauseId).toBe('SLIPPAGE_EXECUTION_LOSS');
    expect(Object.keys(slipAutopsy.suggestedDelta).length).toBe(0);
  });

  it('supports directional CALL/PUT toggles, asymmetric directional payouts, and multi-scale resampling', () => {
    const trendTicks: TickData[] = [];
    let price = 100;
    let step = 0.04;
    for (let i = 0; i < 90; i++) {
      const wave = i % 18 < 12 ? 0.025 : -0.008;
      step = 0.65 * step + wave;
      price += step;
      trendTicks.push({ epoch: 1_700_000_000 + i, price: Number(price.toFixed(5)) });
    }
    const snap = analyzeMicrostructure(trendTicks);
    const cfg = { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' as const };

    const blockedDir = evaluateApexSignal(snap, cfg, createEmptyApexSessionStats(), 500, undefined, {
      enabledDirections: { CALL: false, PUT: true },
    });
    expect(blockedDir.direction).toBe('HOLD');
    expect(blockedDir.vetoCode).toBe('DIRECTION_DISABLED');

    const highCallPayout = evaluateApexSignal(snap, cfg, createEmptyApexSessionStats(), 500, undefined, {
      callPayoutPctOverride: 95,
      putPayoutPctOverride: 60,
    });
    const lowCallPayout = evaluateApexSignal(snap, cfg, createEmptyApexSessionStats(), 500, undefined, {
      callPayoutPctOverride: 60,
      putPayoutPctOverride: 95,
    });
    expect(highCallPayout.netExpectedValuePerDollar).toBeGreaterThan(
      lowCallPayout.netExpectedValuePerDollar
    );

    const longTicks = buildDeterministicTicks(600);
    const resampled15s = resampleSeriesForHorizon(longTicks, 15);
    expect(resampled15s.length).toBeGreaterThan(50);
    expect(resampled15s.length).toBeLessThan(longTicks.length);
  });

  it('merges live autopsies into new study profiles and cleans up duration/direction on Holm batch demotion', () => {
    const liveAutopsy = runTradeAutopsy({
      id: 'live_keep_1',
      timestamp: '2026-12-20T11:00:00.000Z',
      source: 'LIVE',
      symbol: '1HZ10V',
      entryPrice: 100,
      exitPrice: 101,
      pnl: 1.9,
      outcome: 'WON',
      fingerprint: makeFingerprint({ direction: 'CALL' }),
    });

    const ticks = buildDeterministicTicks(1200);
    const study = runAdaptiveTickWalkForwardStudy('1HZ10V', ticks, DEFAULT_APEX_HFT_CONFIG, 500);
    const merged = mergeLiveAutopsiesIntoStudyProfile(study, [liveAutopsy]);
    expect(merged.recentAutopsies.some((a) => a.id === 'live_keep_1')).toBe(true);
    expect(merged.featureBuckets.direction?.CALL.total).toBeGreaterThanOrEqual(1);

    const demotedBatch = applyBatchHolmBonferroni([
      {
        ...study,
        symbol: 'DEMOTE_ME',
        promoted: true,
        binomialPValue: 0.03,
        holmAdjustedPValue: 0.18,
        multipleTestsCount: 12,
        baselineDurationTicks: 5,
        baselineDurationUnit: 't',
        baselineDurationValue: 5,
        recommendedDurationTicks: 7,
        recommendedDurationUnit: 's',
        recommendedDurationValue: 30,
        recommendedDirections: { CALL: true, PUT: false },
        autoDisabledDirection: 'PUT',
      },
      {
        ...study,
        symbol: 'PEER_1',
        promoted: false,
        binomialPValue: 0.5,
        holmAdjustedPValue: 1,
        multipleTestsCount: 12,
      },
    ]);
    expect(demotedBatch[0].promoted).toBe(false);
    expect(demotedBatch[0].recommendedDurationTicks).toBe(5);
    expect(demotedBatch[0].recommendedDurationUnit).toBe('t');
    expect(demotedBatch[0].recommendedDurationValue).toBe(5);
    expect(demotedBatch[0].recommendedDirections).toEqual({ CALL: true, PUT: true });
    expect(demotedBatch[0].autoDisabledDirection).toBeNull();
  });

  it('converges over-tightened LEARNING_LIVE offsets safely toward baseline on consecutive live wins without crossing past zero', () => {
    let profile = createEmptyAssetLearningProfile('1HZ75V');
    profile.status = 'LEARNING_LIVE';
    profile.offsets = {
      ...profile.offsets,
      ofiMinOffset: 0.08,
      zRevertMinOffset: 0.14,
      volRatioMaxOffset: -0.1,
    };

    for (let i = 0; i < 4; i++) {
      const win = runTradeAutopsy({
        id: `bilateral_win_${i}`,
        timestamp: `2026-12-21T12:0${i}:00.000Z`,
        source: 'LIVE',
        symbol: '1HZ75V',
        entryPrice: 100,
        exitPrice: 101,
        pnl: 1.85,
        outcome: 'WON',
        fingerprint: makeFingerprint({
          strategy: 'SNAPBACK_REVERSION',
          regime: 'MEAN_REVERTING',
          zStretch: 2.35,
          ofiScore: 0.42,
          volRatio: 1.05,
        }),
      });
      profile = applyAutopsyToProfile(profile, win, 1.0, 0.53);
    }

    // Converge em direção a 0 sem jamais ultrapassar o baseline seguro
    expect(profile.offsets.ofiMinOffset).toBeLessThan(0.08);
    expect(profile.offsets.ofiMinOffset).toBeGreaterThanOrEqual(0);
    expect(profile.offsets.zRevertMinOffset).toBeLessThan(0.14);
    expect(profile.offsets.zRevertMinOffset).toBeGreaterThanOrEqual(0);
    expect(profile.offsets.volRatioMaxOffset).toBeGreaterThan(-0.1);
    expect(profile.offsets.volRatioMaxOffset).toBeLessThanOrEqual(0);
  });

  it('adapts to Deriv 15m+ Forex rules, detects Multipliers-only Crypto, auto-disarms negative OOS, and imports BMV/Forex CSV files offline (v8.2)', async () => {
    // 1) Forex Deriv com mínimo oficial 15m (900s), ignorando forward-starting
    const fx15mRules = parseDerivSymbolContractRules('frxEURUSD', {
      contracts_for: {
        available: [
          {
            contract_type: 'CALL',
            contract_category: 'callput',
            barrier_category: 'euro_atm',
            start_type: 'spot',
            min_contract_duration: '15m',
            max_contract_duration: '365d',
          },
          {
            contract_type: 'PUT',
            contract_category: 'callput',
            barrier_category: 'euro_atm',
            start_type: 'spot',
            min_contract_duration: '15m',
            max_contract_duration: '365d',
          },
          {
            contract_type: 'CALL',
            contract_category: 'callput',
            barrier_category: 'euro_atm',
            start_type: 'forward',
            min_contract_duration: '1m',
            max_contract_duration: '1d',
          },
        ],
      },
    });
    expect(fx15mRules.supportsRiseFallTicks).toBe(false);
    expect(fx15mRules.supportsRiseFallSeconds).toBe(true);
    expect(fx15mRules.minSeconds).toBe(900);
    expect(getAllowedStudyTimeHorizonsSeconds(fx15mRules)).toEqual([900, 1800, 3600]);
    const fxDur = resolveAdaptiveDurationForSymbol(10, fx15mRules);
    expect(fxDur.eligible).toBe(true);
    expect(fxDur.durationUnit).toBe('m');
    expect(fxDur.duration).toBe(15);

    // 2) Cripto Deriv somente Multipliers (sem Rise/Fall)
    const btcMultRules = parseDerivSymbolContractRules('cryBTCUSD', {
      contracts_for: {
        available: [
          {
            contract_type: 'MULTUP',
            contract_category: 'multiplier',
            multiplier_range: [50, 100, 200],
          },
          {
            contract_type: 'MULTDOWN',
            contract_category: 'multiplier',
            multiplier_range: [50, 100, 200],
          },
        ],
      },
    });
    expect(btcMultRules.supportsRiseFallTicks).toBe(false);
    expect(btcMultRules.supportsRiseFallSeconds).toBe(false);
    expect(btcMultRules.supportsMultiplier).toBe(true);
    expect(btcMultRules.multiplierRange).toEqual([50, 100, 200]);

    // 3) Especificação adaptativa por classe de ativo (20k velas 1m p/ Forex vs 18k ticks p/ Sintéticos)
    const fxSpec = computeAdaptiveAssetStudySpec({
      symbol: 'frxEURUSD',
      assetClass: 'FOREX_COMMODITY',
      supportsRiseFallTicks: false,
      supportsRiseFallSeconds: true,
      minSeconds: 900,
      userGranularity: 'ticks',
    });
    expect(fxSpec.preferredGranularity).toBe('1m');
    expect(fxSpec.deepSampleCount).toBe(20000);
    expect(fxSpec.applyRolloverGuard).toBe(true);

    const synthSpec = computeAdaptiveAssetStudySpec({
      symbol: '1HZ10V',
      assetClass: 'SYNTHETIC',
      supportsRiseFallTicks: true,
      supportsRiseFallSeconds: true,
      userGranularity: 'ticks',
    });
    expect(synthSpec.preferredGranularity).toBe('ticks');
    expect(synthSpec.deepSampleCount).toBe(18000);
    expect(synthSpec.applyRolloverGuard).toBe(false);

    // 4) Auto-desarme cirúrgico de ativos com OOS negativo
    const sampleTicks = buildDeterministicTicks(600);
    const baseStudy = runAdaptiveTickWalkForwardStudy('1HZ10V', sampleTicks, DEFAULT_APEX_HFT_CONFIG, 500);
    const negativeOosStudy: ApexWalkForwardStudy = {
      ...baseStudy,
      promoted: false,
      baselineOOS: {
        ...baseStudy.baselineOOS,
        totalTrades: 12,
        wins: 4,
        losses: 8,
        netPnL: -6.5,
        profitFactor: 0.55,
      },
    };
    const positiveOosStudy: ApexWalkForwardStudy = {
      ...baseStudy,
      promoted: true,
      adaptiveOOS: {
        ...baseStudy.adaptiveOOS,
        totalTrades: 14,
        wins: 10,
        losses: 4,
        netPnL: 8.4,
        profitFactor: 2.1,
      },
    };
    expect(isStudyOosNegativeForAutoDisarm(negativeOosStudy)).toBe(true);
    expect(isStudyOosNegativeForAutoDisarm(positiveOosStudy)).toBe(false);

    // 5) Importação offline de históricos externos (BMV WALMEX & Forex EURUSD)
    expect(detectAnyMarketSymbolFromFilename('WALMEX_1m_2026.csv')).toMatchObject({
      symbol: 'BMV_WALMEX',
      assetKind: 'EQUITY_INDEX',
    });
    expect(detectAnyMarketSymbolFromFilename('EURUSD_M1_2026.csv')).toMatchObject({
      symbol: 'frxEURUSD',
      assetKind: 'FOREX_COMMODITY',
    });

    const csvRows = ['timestamp,open,high,low,close'];
    const baseMs = Date.UTC(2026, 2, 2, 14, 30, 0);
    let px = 64.5;
    for (let i = 0; i < 260; i++) {
      const delta = (i % 2 === 0 ? 0.08 : -0.07) + Math.sin(i / 12) * 0.04;
      const open = px;
      const close = Number((px + delta).toFixed(4));
      const high = Number((Math.max(open, close) + 0.03).toFixed(4));
      const low = Number((Math.min(open, close) - 0.03).toFixed(4));
      px = close;
      csvRows.push(`${new Date(baseMs + i * 60_000).toISOString()},${open},${high},${low},${close}`);
    }
    const bmvCsvBytes = new TextEncoder().encode(csvRows.join('\n')).buffer;
    const fakeFile = {
      name: 'WALMEX_1m_2026.csv',
      size: bmvCsvBytes.byteLength,
      arrayBuffer: async () => bmvCsvBytes,
      text: async () => csvRows.join('\n'),
    };
    const imported = await importExternalOhlcvFiles([fakeFile]);
    expect(imported.errors).toHaveLength(0);
    expect(imported.datasets).toHaveLength(1);
    expect(imported.datasets[0].symbol).toBe('BMV_WALMEX');
    expect(imported.datasets[0].assetKind).toBe('EQUITY_INDEX');
    expect(imported.datasets[0].candles.length).toBe(260);

    const offlineStudy = runAdaptiveWalkForwardStudy(
      imported.datasets[0].symbol,
      imported.datasets[0].candles,
      DEFAULT_APEX_HFT_CONFIG,
      500,
      { allowedDurationSeconds: [900, 1800, 3600] }
    );
    expect(offlineStudy.totalBars).toBe(260);
    expect(offlineStudy.viabilityStatus).toBeDefined();
  });
});
