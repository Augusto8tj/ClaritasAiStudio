import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RISK_CONFIG,
  findSymbolSpec,
  type Mt5Candle,
  type Mt5Position,
  type Mt5Tick,
} from '@/types/mt5-omni-desk';
import {
  ShadowArenaEngine,
  buildOrderLevels,
  calculatePnlForPriceMove,
  calculatePositionSize,
  classifyRegimeAndSignal,
  computeAtrAndZScore,
  computeKaufmanER,
  computeMicrostructure,
  enrichCandlesWithBands,
  evaluateHwmAndDailyTarget,
  evaluateMarketSession,
  evaluatePositionManagement,
} from '@/engines/omni-quant-engine';

function makeTrendingCandles(count: number, startPrice: number, step: number): Mt5Candle[] {
  const raw: Mt5Candle[] = [];
  let price = startPrice;
  const baseTime = 1_766_500_000_000;
  for (let i = 0; i < count; i += 1) {
    const open = price;
    const close = price + step;
    const high = Math.max(open, close) + Math.abs(step) * 0.25;
    const low = Math.min(open, close) - Math.abs(step) * 0.25;
    raw.push({
      time: baseTime + i * 60_000,
      open,
      high,
      low,
      close,
      tickVolume: 50,
      realVolume: 120,
      spreadPoints: 10,
      vwap: close,
      keltnerMid: close,
      keltnerUpper: close,
      keltnerLower: close,
    });
    price = close;
  }
  return enrichCandlesWithBands(raw);
}

function makeRangingCandles(count: number, centerPrice: number, amp: number): Mt5Candle[] {
  const raw: Mt5Candle[] = [];
  const baseTime = 1_766_500_000_000;
  for (let i = 0; i < count; i += 1) {
    const dir = i % 2 === 0 ? 1 : -1;
    const open = centerPrice - dir * amp * 0.5;
    const close = centerPrice + dir * amp * 0.5;
    raw.push({
      time: baseTime + i * 60_000,
      open,
      high: centerPrice + amp,
      low: centerPrice - amp,
      close,
      tickVolume: 45,
      realVolume: 100,
      spreadPoints: 10,
      vwap: centerPrice,
      keltnerMid: centerPrice,
      keltnerUpper: centerPrice,
      keltnerLower: centerPrice,
    });
  }
  return enrichCandlesWithBands(raw);
}

describe('Apex MT5 Omni-Desk v9.0 — Omni Quant Engine', () => {
  it('computes Kaufman ER close to 1.0 on clean trends and close to 0.0 on chop', () => {
    const trendCloses = Array.from({ length: 20 }, (_, i) => 100 + i * 2);
    const chopCloses = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 102));

    expect(computeKaufmanER(trendCloses, 10)).toBeGreaterThan(0.95);
    expect(computeKaufmanER(chopCloses, 10)).toBeLessThan(0.15);
  });

  it('sizes fractional Deriv MT5 lots and integer B3 contracts (WIN 1, PETR4 100) accurately', () => {
    const eurSpec = findSymbolSpec('EURUSD');
    const eurSizing = calculatePositionSize({
      equity: 10000,
      freeMargin: 9500,
      riskPerTradePct: 1.0, // $100 risk
      entryPrice: 1.085,
      stopLossPrice: 1.084, // 100 ticks of 0.00001 -> $100 per 1.0 lot
      spec: eurSpec,
    });
    expect(eurSizing.feasible).toBe(true);
    expect(eurSizing.volume).toBe(1);

    const winSpec = findSymbolSpec('WIN$N');
    const winSizing = calculatePositionSize({
      equity: 25000,
      freeMargin: 24000,
      riskPerTradePct: 1.0, // R$ 250 risk
      entryPrice: 128500,
      stopLossPrice: 128250, // 250 pts = 50 ticks * R$ 1,00 = R$ 50/contrato -> 5 contratos
      spec: winSpec,
    });
    expect(winSizing.feasible).toBe(true);
    expect(winSizing.volume).toBe(5);
    expect(winSizing.volume % 1).toBe(0);

    const petrSpec = findSymbolSpec('PETR4');
    const petrSizing = calculatePositionSize({
      equity: 25000,
      freeMargin: 24000,
      riskPerTradePct: 1.0, // R$ 250 risk
      entryPrice: 38.5,
      stopLossPrice: 38.0, // 50 ticks * R$ 0.01 = R$ 0.50 por ação -> 500 ações (5 lotes de 100)
      spec: petrSpec,
    });
    expect(petrSizing.feasible).toBe(true);
    expect(petrSizing.volume).toBe(500);
    expect(petrSizing.volume % 100).toBe(0);
  });

  it('blocks B3 orders during auctions / weekends while keeping Deriv MT5 24/7 open', () => {
    const derivSpec = findSymbolSpec('Volatility 100 (1s) Index');
    const winSpec = findSymbolSpec('WIN$N');

    // Domingo 14:00 UTC (11:00 BRT)
    const sundayMs = Date.UTC(2026, 11, 27, 14, 0, 0);
    expect(evaluateMarketSession(derivSpec, sundayMs, true).sessionOpen).toBe(true);
    expect(evaluateMarketSession(winSpec, sundayMs, true).sessionOpen).toBe(false);
    expect(evaluateMarketSession(winSpec, sundayMs, false).sessionOpen).toBe(true);

    // Segunda-feira 11:57 UTC = 08:57 BRT (Pré-Abertura BMF: leilão)
    const preOpenBrtMs = Date.UTC(2026, 11, 28, 11, 57, 0);
    const auctionEval = evaluateMarketSession(winSpec, preOpenBrtMs, true);
    expect(auctionEval.sessionOpen).toBe(false);
    expect(auctionEval.sessionStatusLabel).toContain('Leilão');

    // Segunda-feira 14:30 UTC = 11:30 BRT (Pregão Regular)
    const regularBrtMs = Date.UTC(2026, 11, 28, 14, 30, 0);
    expect(evaluateMarketSession(winSpec, regularBrtMs, true).sessionOpen).toBe(true);
  });

  it('classifies TREND_CLEAN and MEAN_REVERSION regimes and blocks entries on wide Spread-to-ATR', () => {
    const spec = findSymbolSpec('Volatility 100 (1s) Index');
    const trendCandles = makeTrendingCandles(40, 1400, 1.8);
    const { atr14 } = computeAtrAndZScore(trendCandles, 14, 20);

    const bullTicks: Mt5Tick[] = Array.from({ length: 25 }, (_, i) => ({
      symbol: spec.symbol,
      timestamp: 1_766_502_400_000 + i * 300,
      bid: 1470.0,
      ask: 1470.2,
      last: 1470.1,
      volumeReal: 10,
      spreadPoints: 20,
      flag: i < 20 ? 'BUY_AGGRESSION' : 'SELL_AGGRESSION',
    }));

    const microOk = computeMicrostructure(bullTicks, atr14, spec, DEFAULT_RISK_CONFIG, bullTicks[24].timestamp);
    expect(microOk.spreadBlocked).toBe(false);
    const trendRegime = classifyRegimeAndSignal(trendCandles, microOk, DEFAULT_RISK_CONFIG, 0);
    expect(trendRegime.regime).toBe('TREND_CLEAN');
    expect(trendRegime.signalSide).toBe('BUY');

    // Wide spread blocks signal
    const wideTicks = bullTicks.map((t) => ({ ...t, ask: t.bid + atr14 * 0.5, spreadPoints: 200 }));
    const microWide = computeMicrostructure(wideTicks, atr14, spec, DEFAULT_RISK_CONFIG, wideTicks[24].timestamp);
    expect(microWide.spreadBlocked).toBe(true);
    const blockedRegime = classifyRegimeAndSignal(trendCandles, microWide, DEFAULT_RISK_CONFIG, 0);
    expect(blockedRegime.signalSide).toBeNull();

    // Choppy market classifies as MEAN_REVERSION
    const rangeCandles = makeRangingCandles(40, 1400, 3.0);
    const rangeRegime = classifyRegimeAndSignal(rangeCandles, microOk, DEFAULT_RISK_CONFIG, 0);
    expect(rangeRegime.regime).toBe('MEAN_REVERSION');
  });

  it('arms Break-Even at 1R and ratchets Dynamic ATR Trailing Stop strictly in favor', () => {
    const spec = findSymbolSpec('Volatility 100 (1s) Index');
    const basePos: Mt5Position = {
      ticket: 900101,
      clientOrderId: 'test-1',
      magicNumber: 900820,
      symbol: spec.symbol,
      side: 'BUY',
      volume: 1,
      openPrice: 1420.0,
      currentPrice: 1430.5,
      stopLoss: 1410.0,
      takeProfit: 1445.0,
      initialStopLoss: 1410.0,
      initialRiskPrice: 10.0,
      rMultiple: 1.05,
      breakEvenArmed: false,
      trailingUpdates: 0,
      unrealizedPnl: 10.5,
      openTime: Date.now() - 30_000,
      comment: 'OMNI',
      regimeAtEntry: 'TREND_CLEAN',
      strategyTag: 'TREND_BREAKOUT_ATR',
    };

    const tickAt1R: Mt5Tick = {
      symbol: spec.symbol,
      timestamp: Date.now(),
      bid: 1430.5,
      ask: 1430.7,
      last: 1430.6,
      volumeReal: 5,
      spreadPoints: 20,
      flag: 'BUY_AGGRESSION',
    };

    const beAction = evaluatePositionManagement({
      position: basePos,
      tick: tickAt1R,
      atrPrice: 6.0,
      spec,
      config: DEFAULT_RISK_CONFIG,
    });
    expect(beAction?.reason).toBe('BREAK_EVEN');
    expect(beAction!.newStopLoss).toBeGreaterThan(basePos.openPrice);

    const trailingPos: Mt5Position = {
      ...basePos,
      breakEvenArmed: true,
      stopLoss: beAction!.newStopLoss,
    };
    const tickAt2R: Mt5Tick = {
      ...tickAt1R,
      bid: 1441.0,
      ask: 1441.2,
      last: 1441.1,
    };
    const trailAction = evaluatePositionManagement({
      position: trailingPos,
      tick: tickAt2R,
      atrPrice: 6.0,
      spec,
      config: DEFAULT_RISK_CONFIG,
    });
    expect(trailAction?.reason).toBe('TRAILING_STOP');
    expect(trailAction!.newStopLoss).toBeGreaterThan(trailingPos.stopLoss);
  });

  it('computes accurate PnL and runs 3 Shadow Arena variants in parallel', () => {
    const winSpec = findSymbolSpec('WIN$N');
    // Compra 2 contratos WIN em 128000, fecha em 128100 -> +100 pts = 20 ticks * R$ 1 * 2 = R$ 40
    expect(calculatePnlForPriceMove('BUY', 128000, 128100, 2, winSpec)).toBeCloseTo(40, 2);

    const spec = findSymbolSpec('Volatility 100 (1s) Index');
    const levels = buildOrderLevels({
      side: 'BUY',
      entryPrice: 1420,
      regime: 'TREND_CLEAN',
      atrPrice: 5,
      vwap: 1418,
      keltnerMid: 1417,
      spec,
      config: DEFAULT_RISK_CONFIG,
    });
    expect(levels.stopLoss).toBeLessThan(1420);
    expect(levels.takeProfit).toBeGreaterThan(1420);

    const arena = new ShadowArenaEngine(50);
    const snap = arena.getSnapshot();
    expect(snap).toHaveLength(3);
    expect(snap.map((s) => s.config.id)).toEqual([
      'CONSERVATIVE',
      'BALANCED',
      'AGGRESSIVE',
    ]);
  });

  it('enforces $1 fixed risk and micro-account min-lot safety guard on $10-$100 Deriv bankrolls', () => {
    const eurSpec = findSymbolSpec('EURUSD');
    // $50 bankroll, $1.00 fixed risk, 10 pips (100 points) SL -> 0.01 lot costs exactly $1.00
    const eurMicro = calculatePositionSize({
      equity: 50,
      freeMargin: 50,
      riskPerTradePct: 2,
      entryPrice: 1.085,
      stopLossPrice: 1.084,
      spec: eurSpec,
      allocatedCapitalCap: 50,
      riskSizingMode: 'FIXED_AMOUNT',
      fixedRiskAmount: 1.0,
      blockIfMinLotExceedsRisk: true,
      maxMinLotOvershootFactor: 1.5,
    });
    expect(eurMicro.feasible).toBe(true);
    expect(eurMicro.volume).toBe(0.01);
    expect(eurMicro.riskAmount).toBeCloseTo(1.0, 2);
    expect(eurMicro.compatibility).toBe('OPTIMAL');

    // XAUUSD with $4.50 stop on 0.01 min lot must be blocked for a $1.00 micro risk budget
    const xauSpec = findSymbolSpec('XAUUSD');
    const xauBlocked = calculatePositionSize({
      equity: 50,
      freeMargin: 50,
      riskPerTradePct: 2,
      entryPrice: 2645.0,
      stopLossPrice: 2640.5, // 450 ticks * $1.00 * 0.01 = $4.50 min-lot risk
      spec: xauSpec,
      allocatedCapitalCap: 50,
      riskSizingMode: 'FIXED_AMOUNT',
      fixedRiskAmount: 1.0,
      blockIfMinLotExceedsRisk: true,
      maxMinLotOvershootFactor: 1.5,
    });
    expect(xauBlocked.feasible).toBe(false);
    expect(xauBlocked.minLotOvershootBlocked).toBe(true);
    expect(xauBlocked.compatibility).toBe('BLOCKED');
  });

  it('caps effective capital to allocatedCapitalCap even when connected to a larger MT5 account', () => {
    const eurSpec = findSymbolSpec('EURUSD');
    const capped = calculatePositionSize({
      equity: 10000,
      freeMargin: 9800,
      riskPerTradePct: 2, // 2% of $50 cap = $1.00 (not 2% of $10,000 = $200)
      entryPrice: 1.085,
      stopLossPrice: 1.084,
      spec: eurSpec,
      allocatedCapitalCap: 50,
      riskSizingMode: 'PERCENT_EQUITY',
    });
    expect(capped.effectiveCapital).toBe(50);
    expect(capped.targetRiskAmount).toBeCloseTo(1.0, 2);
    expect(capped.volume).toBe(0.01);
  });

  it('protects session gains with HWM 50% Profit Lock and Daily Profit Target', () => {
    const cfg = {
      ...DEFAULT_RISK_CONFIG,
      allocatedCapital: 50,
      riskSizingMode: 'FIXED_AMOUNT' as const,
      fixedRiskAmount: 1.0,
      dailyProfitTargetAmount: 10.0,
      enableHwmProfitLock: true,
      hwmRetentionPct: 50,
    };

    // Below 2x risk ($2.00) -> HWM floor stays unarmed (0)
    const early = evaluateHwmAndDailyTarget({
      dailyNetPnl: 1.5,
      prevPeakDailyProfit: 1.5,
      config: cfg,
      effectiveCapital: 50,
    });
    expect(early.hwmFloorAmount).toBe(0);
    expect(early.hwmTriggered).toBe(false);
    expect(early.dailyTargetReached).toBe(false);

    // Peak reaches +$3.00 -> 50% floor arms at +$1.50; pullback to +$1.40 triggers HWM lock
    const pullback = evaluateHwmAndDailyTarget({
      dailyNetPnl: 1.4,
      prevPeakDailyProfit: 3.0,
      config: cfg,
      effectiveCapital: 50,
    });
    expect(pullback.hwmFloorAmount).toBeCloseTo(1.5, 2);
    expect(pullback.hwmTriggered).toBe(true);

    // Reaching +$10.00 triggers Daily Profit Target
    const targetHit = evaluateHwmAndDailyTarget({
      dailyNetPnl: 10.2,
      prevPeakDailyProfit: 10.2,
      config: cfg,
      effectiveCapital: 50,
    });
    expect(targetHit.dailyTargetReached).toBe(true);
  });

  it('resolves custom MT5 broker tickers via Auto-Spec for both Deriv and B3 contracts', () => {
    const winCustom = findSymbolSpec('WINM26', 'B3_CVM');
    expect(winCustom.environment).toBe('B3_CVM');
    expect(winCustom.symbol).toBe('WINM26');
    expect(winCustom.volumeStep).toBe(1);
    expect(winCustom.tickSize).toBe(5);

    const eurCustom = findSymbolSpec('EURUSDm', 'DERIV_MT5');
    expect(eurCustom.environment).toBe('DERIV_MT5');
    expect(eurCustom.symbol).toBe('EURUSDm');
    expect(eurCustom.derivWsSymbol).toBe('frxEURUSD');
    expect(eurCustom.volumeMin).toBe(0.01);
  });
});
