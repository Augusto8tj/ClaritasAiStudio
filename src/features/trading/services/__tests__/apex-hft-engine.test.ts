import { describe, expect, it } from 'vitest';
import {
  APEX_DESK_VERSION,
  analyzeMicrostructure,
  computeDroughtRelaxation,
  computeEmpiricalLatencyDragPct,
  computeHwmActivationThreshold,
  computeHwmFloor,
  computeLag1Autocorr,
  computeMicrostructureDistribution,
  computeSignEntropy,
  computeVarianceRatio,
  computeWilsonLowerBound,
  createEmptyApexSessionStats,
  DEFAULT_APEX_HFT_CONFIG,
  evaluateApexSignal,
  isAsymmetricPayoutQuote,
  precomputeSeriesSnapshots,
  runApexMicroBacktest,
  sanitizeContiguousTickSegment,
} from '../apex-hft-engine';
import type { CandleData, TickData } from '@/lib/types';

function makeTrendingTicks(count = 90): TickData[] {
  const ticks: TickData[] = [];
  let price = 100;
  // Persistência forte: retornos com autocorrelação positiva (ar1 = 0.72)
  let step = 0.04;
  for (let i = 0; i < count; i++) {
    const wave = i % 18 < 12 ? 0.025 : -0.008;
    step = 0.65 * step + wave;
    price += step;
    ticks.push({ epoch: 1_700_000_000 + i, price: Number(price.toFixed(5)) });
  }
  return ticks;
}

function makeMeanRevertingTicks(count = 90): TickData[] {
  const ticks: TickData[] = [];
  const base = 100;
  for (let i = 0; i < count - 4; i++) {
    // Oscilação alternada clássica (anti-persistente, VR(4) < 1, ρ1 < 0)
    const sign = i % 2 === 0 ? 1 : -1;
    const amp = 0.25 + (i % 5) * 0.04;
    ticks.push({ epoch: 1_700_000_000 + i, price: Number((base + sign * amp).toFixed(5)) });
  }
  // Adiciona esticamento positivo final com volatilidade ativa (>= 1.0x) e desaceleração de fluxo (|OFI| <= 0.35)
  const tailPrices = [100.3, 101.15, 101.95, 101.52];
  tailPrices.forEach((p, idx) => {
    ticks.push({ epoch: 1_700_000_000 + (count - 4 + idx), price: p });
  });
  return ticks;
}

describe('apex-hft-engine', () => {
  it('calculates Variance Ratio > 1 for persistent returns and < 1 for alternating returns', () => {
    const persistent = Array.from({ length: 80 }, (_, i) => (i % 20 < 10 ? 0.01 : -0.01));
    const alternating = Array.from({ length: 80 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01));

    expect(computeVarianceRatio(persistent, 4)).toBeGreaterThan(1.3);
    expect(computeVarianceRatio(alternating, 4)).toBeLessThan(0.5);
    expect(computeLag1Autocorr(persistent)).toBeGreaterThan(0.4);
    expect(computeLag1Autocorr(alternating)).toBeLessThan(-0.7);
  });

  it('computes sign entropy and Wilson 95% lower bound conservatively', () => {
    const balanced = [0.01, -0.01, 0.02, -0.02, 0.01, -0.01, 0.01, -0.01];
    const oneSided = [0.01, 0.02, 0.01, 0.03, 0.01, 0.02, 0.01, 0.01];

    expect(computeSignEntropy(balanced)).toBeCloseTo(1.0, 2);
    expect(computeSignEntropy(oneSided)).toBe(0);

    // 3/3 acertos não deve reportar 100% no limite inferior de Wilson 95%
    expect(computeWilsonLowerBound(3, 3)).toBeLessThan(0.5);
    expect(computeWilsonLowerBound(65, 100)).toBeGreaterThan(0.54);
  });

  it('classifies TREND_PERSISTENT and emits directional CALL in aligned uptrend', () => {
    const ticks = makeTrendingTicks(90);
    const snap = analyzeMicrostructure(ticks);
    expect(snap.regime).toBe('TREND_PERSISTENT');
    expect(snap.vr4).toBeGreaterThan(1.12);

    const decision = evaluateApexSignal(
      snap,
      { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' },
      createEmptyApexSessionStats(),
      500
    );
    expect(decision.strategy).toBe('IMPULSE_CONTINUATION');
    expect(decision.direction).toBe('CALL');
    expect(decision.netExpectedValuePerDollar).toBeGreaterThan(0);
  });

  it('classifies MEAN_REVERTING and fades over-extended snapback with PUT', () => {
    const ticks = makeMeanRevertingTicks(90);
    const snap = analyzeMicrostructure(ticks);
    expect(snap.regime).toBe('MEAN_REVERTING');
    expect(snap.vr4).toBeLessThan(0.88);
    expect(snap.zStretch).toBeGreaterThan(1.65);

    const decision = evaluateApexSignal(
      snap,
      { ...DEFAULT_APEX_HFT_CONFIG, profile: 'aggressive' },
      createEmptyApexSessionStats(),
      500
    );
    expect(decision.strategy).toBe('SNAPBACK_REVERSION');
    expect(decision.direction).toBe('PUT');
  });

  it('scales stake asymmetrically on winning streaks (Anti-Martingale), throttles on losses, and respects 5% cap', () => {
    const ticks = makeTrendingTicks(90);
    const snap = analyzeMicrostructure(ticks);
    const cfg = {
      ...DEFAULT_APEX_HFT_CONFIG,
      baseStake: 10,
      dailyLossLimit: 50,
      profile: 'aggressive' as const,
    };

    const winSession = createEmptyApexSessionStats();
    winSession.consecutiveWins = 3;
    const winDecision = evaluateApexSignal(snap, cfg, winSession, 1000, undefined, {
      isOosValidated: true,
    });
    expect(winDecision.stakeMultiplier).toBe(1.45);
    expect(winDecision.recommendedStake).toBe(14.5);

    // Ativo NÃO validado no OOS trava Anti-Martingale e multiplicador de portfólio em <= 1.0x
    const unvalidatedDecision = evaluateApexSignal(snap, cfg, winSession, 1000, undefined, {
      isOosValidated: false,
      portfolioStakeMultiplier: 1.2,
    });
    expect(unvalidatedDecision.stakeMultiplier).toBe(1);
    expect(unvalidatedDecision.recommendedStake).toBe(10);

    // Respeita também o orçamento restante do Stop-Loss diário (dailyLossLimit = 12 -> stake <= 12)
    const tightStopDecision = evaluateApexSignal(
      snap,
      { ...cfg, dailyLossLimit: 12 },
      winSession,
      1000,
      undefined,
      { isOosValidated: true }
    );
    expect(tightStopDecision.recommendedStake).toBe(12);

    // Teto de 5% da banca (banca $100 -> máximo $5 mesmo com baseStake $10)
    const smallBankrollDecision = evaluateApexSignal(snap, cfg, winSession, 100);
    expect(smallBankrollDecision.recommendedStake).toBeLessThanOrEqual(5);

    // Nunca dobra em perda — reduz para 0.75x após 2 perdas seguidas
    const lossSession = createEmptyApexSessionStats();
    lossSession.consecutiveLosses = 2;
    const lossDecision = evaluateApexSignal(snap, cfg, lossSession, 1000);
    expect(lossDecision.stakeMultiplier).toBe(0.75);
    expect(lossDecision.recommendedStake).toBe(7.5);
  });

  it('locks profits via High-Water-Mark floor once peak PnL reaches 40% of daily target', () => {
    expect(computeHwmFloor(8, 25, true)).toBeNull(); // < 10
    expect(computeHwmFloor(12, 25, true)).toBe(6); // 50% de 12

    const ticks = makeTrendingTicks(90);
    const snap = analyzeMicrostructure(ticks);
    const session = createEmptyApexSessionStats();
    session.peakPnL = 16; // >= 40% de 25 -> piso = 8
    session.sessionPnL = 7.5; // caiu abaixo do piso

    const decision = evaluateApexSignal(snap, DEFAULT_APEX_HFT_CONFIG, session, 500);
    expect(decision.hwmLocked).toBe(true);
    expect(decision.direction).toBe('HOLD');
    expect(decision.vetoReason).toContain('High-Water-Mark');
  });

  it('runs deterministic microstructure backtest over historical candles', () => {
    const candles: CandleData[] = [];
    let price = 1000;
    for (let i = 0; i < 400; i++) {
      // Alterna regimes: blocos persistentes e blocos reversivos
      const block = Math.floor(i / 80) % 2;
      if (block === 0) {
        price += i % 16 < 11 ? 0.65 : -0.25;
      } else {
        price += i % 2 === 0 ? 0.8 : -0.78;
      }
      candles.push({
        epoch: 1_700_000_000 + i * 60,
        open: price - 0.1,
        high: price + 0.3,
        low: price - 0.3,
        close: Number(price.toFixed(4)),
      });
    }

    const resA = runApexMicroBacktest('R_100', candles, {
      ...DEFAULT_APEX_HFT_CONFIG,
      profile: 'aggressive',
    });
    const resB = runApexMicroBacktest('R_100', candles, {
      ...DEFAULT_APEX_HFT_CONFIG,
      profile: 'aggressive',
    });

    expect(resA.barsAnalyzed).toBe(400);
    expect(resA.totalTrades).toBeGreaterThan(0);
    expect(resA.netPnL).toBe(resB.netPnL);
    expect(resA.equityCurve.length).toBe(resA.totalTrades + 1);
    expect(resA.vetoFunnel).toBeDefined();
    expect(resA.totalEvaluatedBars).toBeGreaterThan(0);

    // Verifica pré-computação de snapshots e distribuição P10/P50/P90
    const candleSeries = candles.map((c) => ({ epoch: c.epoch, price: c.close }));
    const precomputed = precomputeSeriesSnapshots(candleSeries, { granularity: '1m' });
    const dist = computeMicrostructureDistribution(candleSeries, precomputed);
    expect(dist.sampleBars).toBeGreaterThan(300);
    expect(dist.vr4.p10).toBeLessThanOrEqual(dist.vr4.p50);
    expect(dist.vr4.p50).toBeLessThanOrEqual(dist.vr4.p90);
    const shareSum =
      dist.regimeSharePct.MEAN_REVERTING +
      dist.regimeSharePct.TREND_PERSISTENT +
      dist.regimeSharePct.PURE_NOISE +
      dist.regimeSharePct.VOL_SHOCK;
    expect(shareSum).toBeCloseTo(100, 0);
  });

  it('enforces AAA calibration guards: compressed volatility floor, high entropy veto, directional payout floor (<65%), and OFI bell-curve', () => {
    const baseSnap = {
      sampleSize: 90,
      lastPrice: 1000,
      lastEpoch: 1_700_000_090,
      vr2: 1.15,
      vr4: 1.25,
      vr8: 1.2,
      lag1Autocorr: 0.22,
      signEntropy: 0.85,
      tickRatePerSec: 1.0,
      ofiScore: 0.6,
      ofiPrevScore: 0.55,
      zStretch: 1.35,
      volRatio: 1.05,
      regime: 'TREND_PERSISTENT' as const,
      regimeLabel: 'Persistência Direcional',
      regimeReason: 'Persistência ativa',
    };
    const session = createEmptyApexSessionStats();

    // 1) Volatilidade comprimida (< 0.85x) é bloqueada no Gate 3
    const compressed = evaluateApexSignal(
      { ...baseSnap, volRatio: 0.72 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(compressed.direction).toBe('HOLD');
    expect(compressed.vetoCode).toBe('VOL_COMPRESSED');

    // 2) Entropia extrema (> 0.975) em Impulso é bloqueada ativamente com HIGH_ENTROPY
    const highEntropy = evaluateApexSignal(
      { ...baseSnap, signEntropy: 0.99 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(highEntropy.direction).toBe('HOLD');
    expect(highEntropy.vetoCode).toBe('HIGH_ENTROPY');

    // 3) Payout assimétrico baixo (ex.: BOOM150N PUT pagando 14.8%) é vetado com LOW_PAYOUT
    const boomPutTrap = evaluateApexSignal(
      { ...baseSnap, ofiScore: -0.6, zStretch: -1.35 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { callPayoutPctOverride: 240, putPayoutPctOverride: 14.8 }
    );
    expect(boomPutTrap.direction).toBe('HOLD');
    expect(boomPutTrap.vetoCode).toBe('LOW_PAYOUT');

    // 4) Curva em sino do |OFI|: zona ótima (0.60) gera EV superior ao extremo exausto (0.95)
    const sweetSpot = evaluateApexSignal(
      { ...baseSnap, ofiScore: 0.6 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    const exhaustedOfi = evaluateApexSignal(
      { ...baseSnap, ofiScore: 0.95 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(sweetSpot.direction).toBe('CALL');
    expect(sweetSpot.netExpectedValuePerDollar).toBeGreaterThan(
      exhaustedOfi.netExpectedValuePerDollar
    );
  });

  it('enforces v8.2 Empirical Band & Surgical calibration: Snapback |Z| [1.76, 2.42], |OFI| [0.18, 0.42], Vol>=0.78x, coin-flip entropy guard, VR4<=0.78 & ρ1<=-0.10, progressive HWM, and asymmetric payout guard', () => {
    expect(APEX_DESK_VERSION).toBe('v8.2');
    expect(DEFAULT_APEX_HFT_CONFIG.durationTicks).toBe(10);
    const snapbackSnap = {
      sampleSize: 90,
      lastPrice: 1000,
      lastEpoch: 1_700_000_090,
      vr2: 0.82,
      vr4: 0.72,
      vr8: 0.78,
      lag1Autocorr: -0.18,
      signEntropy: 0.96,
      tickRatePerSec: 1.0,
      ofiScore: 0.26,
      ofiPrevScore: 0.33,
      zStretch: 2.04,
      volRatio: 1.08,
      regime: 'MEAN_REVERTING' as const,
      regimeLabel: 'Reversão Elástica',
      regimeReason: 'Anti-persistência ativa',
    };
    const session = createEmptyApexSessionStats();

    // 1) Snapback válido no sweet spot v8.1 (|Z|=2.04 ∈ [1.76, 2.42], Vol>=0.78x, |OFI|=0.26 ∈ [0.18, 0.42], VR4<=0.83, ρ1<=-0.07) -> PUT com EV >= 1.4%
    const validSb = evaluateApexSignal(snapbackSnap, DEFAULT_APEX_HFT_CONFIG, session, 500);
    expect(validSb.strategy).toBe('SNAPBACK_REVERSION');
    expect(validSb.direction).toBe('PUT');
    expect(validSb.netExpectedValuePerDollar).toBeGreaterThanOrEqual(0.014);

    // 1b) Volatilidade normal-baixa (0.84x >= 0.78x) agora passa na v8.1 sem morrer em VOL_COMPRESSED nem LOW_EV
    const normalLowVolSb = evaluateApexSignal(
      { ...snapbackSnap, volRatio: 0.84, zStretch: 1.82 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(normalLowVolSb.strategy).toBe('SNAPBACK_REVERSION');
    expect(normalLowVolSb.direction).toBe('PUT');

    // 2) |Z| < 1.76 em balanced Sniper (relax=0) -> bloqueado por NO_EXHAUSTION
    const prematureZ = evaluateApexSignal(
      { ...snapbackSnap, zStretch: 1.69 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(prematureZ.direction).toBe('HOLD');
    expect(prematureZ.vetoCode).toBe('NO_EXHAUSTION');

    // 2b) |Z| > 2.42 em balanced (ruptura mascarada de reversão) -> bloqueado por OVERSTRETCH mesmo com relax=1.0
    const breakoutTrapZ = evaluateApexSignal(
      { ...snapbackSnap, zStretch: 2.48 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { droughtRelaxFactor: 1.0 }
    );
    expect(breakoutTrapZ.direction).toBe('HOLD');
    expect(breakoutTrapZ.vetoCode).toBe('OVERSTRETCH');

    // 3) |OFI| < 0.18 em Snapback (zona de ruído/cara-ou-coroa) -> bloqueado por OFI_WEAK
    const weakOfiNoise = evaluateApexSignal(
      { ...snapbackSnap, ofiScore: 0.12, ofiPrevScore: 0.2 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(weakOfiNoise.direction).toBe('HOLD');
    expect(weakOfiNoise.vetoCode).toBe('OFI_WEAK');

    // 3b) |OFI| > 0.42 em Snapback balanceado -> bloqueado por OVERSTRETCH mesmo com droughtRelaxFactor=1.0
    const activeFreightTrainOfi = evaluateApexSignal(
      { ...snapbackSnap, ofiScore: 0.45, ofiPrevScore: 0.5 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { droughtRelaxFactor: 1.0 }
    );
    expect(activeFreightTrainOfi.direction).toBe('HOLD');
    expect(activeFreightTrainOfi.vetoCode).toBe('OVERSTRETCH');

    // 3c) Armadilha cara-ou-coroa extrema: |OFI| < 0.20 com Entropia >= 0.996 -> bloqueado por HIGH_ENTROPY
    const coinFlipTrap = evaluateApexSignal(
      { ...snapbackSnap, ofiScore: 0.19, ofiPrevScore: 0.25, signEntropy: 0.998 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(coinFlipTrap.direction).toBe('HOLD');
    expect(coinFlipTrap.vetoCode).toBe('HIGH_ENTROPY');

    // 4) Vol-of-Vol < 0.78x no Snapback -> bloqueado por VOL_COMPRESSED
    const subFloorVol = evaluateApexSignal(
      { ...snapbackSnap, volRatio: 0.71 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(subFloorVol.direction).toBe('HOLD');
    expect(subFloorVol.vetoCode).toBe('VOL_COMPRESSED');

    // 5) Vol-of-Vol > 1.60x em Sniper -> bloqueado por VOL_SHOCK
    const elevatedVol = evaluateApexSignal(
      { ...snapbackSnap, volRatio: 1.68 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(elevatedVol.direction).toBe('HOLD');
    expect(elevatedVol.vetoCode).toBe('VOL_SHOCK');

    // 6) VR4 > 0.85 ou ρ1 fraco (> -0.055) -> bloqueados por REGIME_EDGE (mesmo sob relax=1.0)
    const marginalVr = evaluateApexSignal(
      { ...snapbackSnap, vr4: 0.87 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { droughtRelaxFactor: 1.0 }
    );
    expect(marginalVr.direction).toBe('HOLD');
    expect(marginalVr.vetoCode).toBe('REGIME_EDGE');

    const weakLag1 = evaluateApexSignal(
      { ...snapbackSnap, lag1Autocorr: -0.03 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { droughtRelaxFactor: 1.0 }
    );
    expect(weakLag1.direction).toBe('HOLD');
    expect(weakLag1.vetoCode).toBe('REGIME_EDGE');

    // 7) EV v8.1: sweet spot (|OFI|=0.26, |Z|=2.04) > borda alta |Z|=2.40
    const highTailZ = evaluateApexSignal(
      { ...snapbackSnap, zStretch: 2.4 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(validSb.netExpectedValuePerDollar).toBeGreaterThan(
      highTailZ.netExpectedValuePerDollar
    );

    // 8) HWM progressivo: com baseStake=$2, ativa em $5.00 e protege lucro em peakPnL=$5.05 (piso ~$2.52)
    expect(computeHwmActivationThreshold(25, 2)).toBe(5);
    expect(computeHwmFloor(5.05, 25, true, 2)).toBeCloseTo(2.52, 2);

    // 8b) Detector de payout assimétrico extremo (ex.: BOOM150N 401.5% / 15%)
    expect(isAsymmetricPayoutQuote(401.5, 15, 208.25)).toBe(true);
    expect(isAsymmetricPayoutQuote(95.2, 95.2, 95.2)).toBe(false);

    // 9) Crash/Boom spike com payout extremo (450%) -> bloqueado por LOW_PAYOUT e SEM EV falso
    const boomSpikeTrap = evaluateApexSignal(
      snapbackSnap,
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { callPayoutPctOverride: 14.8, putPayoutPctOverride: 450 }
    );
    expect(boomSpikeTrap.direction).toBe('HOLD');
    expect(boomSpikeTrap.vetoCode).toBe('LOW_PAYOUT');
    expect(boomSpikeTrap.netExpectedValuePerDollar).toBeLessThan(0.5);
  });

  it('progressively relaxes per-asset thresholds during drought while strictly preserving hard safety invariants', () => {
    const sniper = computeDroughtRelaxation(15, 15, true);
    expect(sniper.factor).toBe(0);
    expect(sniper.stageLabel).toBe('Sniper');

    const mid = computeDroughtRelaxation(125, 125, true);
    expect(mid.factor).toBeGreaterThan(0.3);
    expect(mid.factor).toBeLessThan(0.8);

    const maxRelax = computeDroughtRelaxation(240, 240, true);
    expect(maxRelax.factor).toBe(1);
    expect(maxRelax.stageLabel).toBe('Exploração Segura');

    const disabled = computeDroughtRelaxation(240, 240, false);
    expect(disabled.factor).toBe(0);

    const borderlineSnap = {
      sampleSize: 90,
      lastPrice: 1000,
      lastEpoch: 1_700_000_090,
      vr2: 0.85,
      vr4: 0.74,
      vr8: 0.78,
      lag1Autocorr: -0.18,
      signEntropy: 0.95,
      tickRatePerSec: 1.0,
      ofiScore: 0.25,
      ofiPrevScore: 0.30,
      zStretch: 1.72,
      volRatio: 1.06,
      regime: 'MEAN_REVERTING' as const,
      regimeLabel: 'Reversão Elástica',
      regimeReason: 'Anti-persistência ativa',
    };
    const session = createEmptyApexSessionStats();

    // Em Sniper (relax=0), |Z|=1.72 fica bloqueado (< 1.76)
    const blockedAtSniper = evaluateApexSignal(borderlineSnap, DEFAULT_APEX_HFT_CONFIG, session, 500, undefined, {
      droughtRelaxFactor: 0,
    });
    expect(blockedAtSniper.direction).toBe('HOLD');

    // Em Exploração Segura (relax=1.0), o mesmo setup válido (1.72 >= 1.68) é destravado com segurança
    const unlockedAtRelax = evaluateApexSignal(borderlineSnap, DEFAULT_APEX_HFT_CONFIG, session, 500, undefined, {
      droughtRelaxFactor: 1.0,
    });
    expect(unlockedAtRelax.strategy).toBe('SNAPBACK_REVERSION');
    expect(unlockedAtRelax.direction).toBe('PUT');
    expect(unlockedAtRelax.droughtRelaxFactor).toBe(1);

    // Invariantes duros JAMAIS relaxam, mesmo com droughtRelaxFactor = 1.0
    const compressedStillBlocked = evaluateApexSignal(
      { ...borderlineSnap, volRatio: 0.68 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { droughtRelaxFactor: 1.0 }
    );
    expect(compressedStillBlocked.direction).toBe('HOLD');
    expect(compressedStillBlocked.vetoCode).toBe('VOL_COMPRESSED');

    const spikePayoutStillBlocked = evaluateApexSignal(
      borderlineSnap,
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { droughtRelaxFactor: 1.0, callPayoutPctOverride: 15, putPayoutPctOverride: 450 }
    );
    expect(spikePayoutStillBlocked.direction).toBe('HOLD');
    expect(spikePayoutStillBlocked.vetoCode).toBe('LOW_PAYOUT');
  });

  it('isolates contiguous tick segments across WebSocket reconnect gaps so volRatio and tickRatePerSec are never corrupted (v8.1)', () => {
    const stalePreGap: TickData[] = [];
    for (let i = 0; i < 60; i++) {
      const sign = i % 2 === 0 ? 1 : -1;
      stalePreGap.push({
        epoch: 1_700_000_000 + i,
        price: Number((1000 + sign * 0.25).toFixed(4)),
      });
    }
    // Simula pausa/reconexão de 20 minutos (1200s) com deslocamento de +18 pontos de preço
    const freshPostGap: TickData[] = [];
    for (let i = 0; i < 45; i++) {
      const sign = i % 2 === 0 ? 1 : -1;
      freshPostGap.push({
        epoch: 1_700_001_260 + i,
        price: Number((1018 + sign * 0.25).toFixed(4)),
      });
    }

    const combined = [...stalePreGap, ...freshPostGap];
    const sanitized = sanitizeContiguousTickSegment(combined, 120);
    expect(sanitized.length).toBe(45);
    expect(sanitized[0].epoch).toBe(freshPostGap[0].epoch);

    const snap = analyzeMicrostructure(combined, 120);
    // Sem o fix v8.1, volRatio colapsava para ~0.16x e tickRatePerSec podia cair para 0.02/s
    expect(snap.sampleSize).toBe(45);
    expect(snap.volRatio).toBeGreaterThan(0.8);
    expect(snap.volRatio).toBeLessThan(1.3);
    expect(snap.tickRatePerSec).toBeCloseTo(1.0, 1);

    // Logo após reconexão (apenas 10 ticks novos), entra em WARMUP limpo em vez de disparar VOL_SHOCK falso
    const justReconnected = [...stalePreGap, ...freshPostGap.slice(0, 10)];
    const warmingSnap = analyzeMicrostructure(justReconnected, 120);
    expect(warmingSnap.sampleSize).toBe(10);
    expect(warmingSnap.regime).toBe('PURE_NOISE');
    expect(warmingSnap.volRatio).toBe(1);
  });

  it('enforces v8.2 surgical Snapback limits (H < 0.99, VR4 <= 0.78, ρ1 <= -0.10), NY 17h ET DST rollover guard, and 15m+ latency drag scaling', () => {
    const session = createEmptyApexSessionStats();
    const baseSnap = {
      sampleSize: 100,
      lastPrice: 1.085,
      lastEpoch: Math.floor(Date.UTC(2026, 6, 15, 14, 0, 0) / 1000), // 14:00 UTC (fora do rollover)
      vr2: 0.84,
      vr4: 0.72,
      vr8: 0.8,
      lag1Autocorr: -0.16,
      signEntropy: 0.96,
      tickRatePerSec: 1.0,
      ofiScore: 0.28,
      ofiPrevScore: 0.34,
      zStretch: 2.02,
      volRatio: 1.05,
      regime: 'MEAN_REVERTING' as const,
      regimeLabel: 'Reversão Elástica',
      regimeReason: 'Anti-persistência forte',
    };

    // Entropia >= 0.99 bloqueia Snapback em modo balanced (HIGH_ENTROPY)
    const highEntropy = evaluateApexSignal(
      { ...baseSnap, signEntropy: 0.992 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(highEntropy.direction).toBe('HOLD');
    expect(highEntropy.vetoCode).toBe('HIGH_ENTROPY');

    // VR4 = 0.80 (> 0.78) bloqueado por REGIME_EDGE
    const weakVr = evaluateApexSignal(
      { ...baseSnap, vr4: 0.8 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(weakVr.direction).toBe('HOLD');
    expect(weakVr.vetoCode).toBe('REGIME_EDGE');

    // ρ1 = -0.08 (> -0.10) bloqueado por REGIME_EDGE
    const weakLag = evaluateApexSignal(
      { ...baseSnap, lag1Autocorr: -0.08 },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500
    );
    expect(weakLag.direction).toBe('HOLD');
    expect(weakLag.vetoCode).toBe('REGIME_EDGE');

    // Escudo Rollover NY 17h ET (DST automático): verão 21:00 UTC (julho), inverno 22:00 UTC (janeiro)
    const summerRolloverEpoch = Math.floor(Date.UTC(2026, 6, 15, 21, 5, 0) / 1000);
    const winterRolloverEpoch = Math.floor(Date.UTC(2026, 0, 15, 22, 5, 0) / 1000);

    const summerFxVeto = evaluateApexSignal(
      { ...baseSnap, lastEpoch: summerRolloverEpoch },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { assetClass: 'FOREX_COMMODITY', rolloverFilterEnabled: true }
    );
    expect(summerFxVeto.direction).toBe('HOLD');
    expect(summerFxVeto.vetoCode).toBe('ROLLOVER_WINDOW');

    const winterFxVeto = evaluateApexSignal(
      { ...baseSnap, lastEpoch: winterRolloverEpoch },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { assetClass: 'FOREX_COMMODITY', rolloverFilterEnabled: true }
    );
    expect(winterFxVeto.direction).toBe('HOLD');
    expect(winterFxVeto.vetoCode).toBe('ROLLOVER_WINDOW');

    // Sintéticos 24/7 nunca são vetados por rollover NY
    const synthNotBlocked = evaluateApexSignal(
      { ...baseSnap, lastEpoch: summerRolloverEpoch },
      DEFAULT_APEX_HFT_CONFIG,
      session,
      500,
      undefined,
      { assetClass: 'SYNTHETIC', rolloverFilterEnabled: true }
    );
    expect(synthNotBlocked.vetoCode).not.toBe('ROLLOVER_WINDOW');

    // Drag de latência em contratos 15m (900s) é drasticamente menor que em contratos 5s
    const drag5s = computeEmpiricalLatencyDragPct(2.5, 450, 2.5, 5, true, 450, 5);
    const drag15m = computeEmpiricalLatencyDragPct(2.5, 450, 2.5, 5, true, 450, 900);
    expect(drag15m.effectiveLatencyDragPct).toBeLessThanOrEqual(1.5);
    expect(drag15m.effectiveLatencyDragPct).toBeLessThan(drag5s.effectiveLatencyDragPct * 0.5);
  });
});
