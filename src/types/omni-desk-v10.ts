// /src/types/omni-desk-v10.ts
// Contratos de tipos estritos do Apex Omni-Desk v10 — Execução nativa Deriv.com Multipliers
// + Caçador Multi-Ativos com Validação Walk-Forward OOS, Filtro de Kalman, Expoente de Hurst,
// Entropia de Retornos e Dimensionamento Kelly Bayesiano.

export type OmniV10ExecutionMode =
  | 'DERIV_LIVE_PAPER'
  | 'DERIV_API_DEMO'
  | 'DERIV_API_REAL';

export type OmniV10AssetClass =
  | 'SYNTH_1S'
  | 'SYNTH_CLASSIC'
  | 'FOREX'
  | 'METALS_CRYPTO';

export type OmniV10Side = 'MULTUP' | 'MULTDOWN';

export type OmniV10Regime =
  | 'TREND_PERSISTENT'
  | 'MEAN_REVERSION'
  | 'RANDOM_WALK_NOISE'
  | 'EXHAUSTION_SPIKE'
  | 'ENTROPY_BLOCK';

export type OmniV10StrategyTag =
  | 'TREND_KALMAN_BREAKOUT'
  | 'MEAN_REV_KELTNER_OU'
  | 'MANUAL';

export type OmniV10StakeMode = 'FIXED_STAKE' | 'BAYESIAN_KELLY';

export type OmniV10HunterVerdict = 'ELITE' | 'APROVADO' | 'OBSERVAR' | 'BLOQUEADO';

export type OmniV10ConnectionState =
  | 'DISCONNECTED'
  | 'CONNECTING'
  | 'LIVE_DERIV'
  | 'AUTHORIZED_DEMO'
  | 'AUTHORIZED_REAL'
  | 'FALLBACK_SIM'
  | 'ERROR';

export interface OmniV10AssetSpec {
  symbol: string;
  label: string;
  shortLabel: string;
  assetClass: OmniV10AssetClass;
  decimals: number;
  pipSize: number;
  is24x7: boolean;
  /** Multiplicadores padrão suportados pela Deriv para este ativo. */
  supportedMultipliers: number[];
  /** Multiplicador base conservador recomendado para bancas $10–$100. */
  defaultMultiplier: number;
  /** Comissão média de abertura do Multiplier em bps do nocional (estimativa conservadora). */
  estimatedCommissionBps: number;
  /** Spread médio típico em bps do preço. */
  estimatedSpreadBps: number;
  /** Preço base de fallback caso o WebSocket da Deriv esteja indisponível offline. */
  fallbackBasePrice: number;
  /** Volatilidade por barra M1 usada apenas no modo fallback offline. */
  fallbackBarVolPct: number;
}

export interface OmniV10Tick {
  symbol: string;
  timestamp: number;
  bid: number;
  ask: number;
  mid: number;
  spreadBps: number;
  aggressor: 'BUY' | 'SELL' | 'NEUTRAL';
}

export interface OmniV10Candle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
  vwap: number;
  keltnerMid: number;
  keltnerUpper: number;
  keltnerLower: number;
  atr: number;
  kalmanPrice: number;
  kalmanVelocity: number;
  kalmanInnovationZ: number;
  kaufmanEr: number;
}

export interface OmniV10QuantTelemetry {
  regime: OmniV10Regime;
  regimeLabel: string;
  regimeConfidence: number; // 0..1
  hurstExponent: number; // ~0.15..0.85 (>0.55 trend, <0.45 mean-rev)
  returnEntropy: number; // 0..1 (>=0.96 ruído puro)
  kaufmanEr: number; // 0..1
  kalmanPrice: number;
  kalmanVelocity: number;
  kalmanSlopeNormalized: number; // velocity / ATR
  kalmanInnovationZ: number;
  atr: number;
  atrPct: number;
  atrZScore: number;
  priceZScore: number;
  spreadBps: number;
  spreadToAtrRatio: number;
  spreadBlocked: boolean;
  tickImbalance: number; // -1..+1
  aggressionDelta: number;
  vwap: number;
  keltnerUpper: number;
  keltnerLower: number;
  breakoutHigh: number;
  breakoutLow: number;
  recommendedStrategy: OmniV10StrategyTag | 'WAIT';
  vetoReason: string | null;
}

export interface BayesianKellySnapshot {
  priorAlpha: number;
  priorBeta: number;
  sampleSize: number;
  posteriorWinRate: number; // 0..1
  avgWinR: number;
  avgLossR: number;
  expectancyR: number;
  rawKellyFraction: number; // 0..1
  quarterKellyFraction: number; // 0..1
  recommendedStakeUsd: number;
  maxSafeStakeUsd: number;
}

export interface HunterAssetScanResult {
  symbol: string;
  label: string;
  shortLabel: string;
  assetClass: OmniV10AssetClass;
  candlesAnalyzed: number;
  currentPrice: number;
  hurstExponent: number;
  returnEntropy: number;
  kaufmanEr: number;
  kalmanSlopeNormalized: number;
  atrPct: number;
  oosTrades: number;
  oosWinRate: number; // 0..100
  oosProfitFactor: number;
  oosExpectancyR: number;
  oosSharpe: number;
  oosMaxDrawdownR: number;
  oosNetR: number;
  bootstrapLowerCiR: number;
  compositeScore: number; // 0..100
  verdict: OmniV10HunterVerdict;
  recommendedStrategy: 'TREND_KALMAN_BREAKOUT' | 'MEAN_REV_KELTNER_OU' | 'WAIT';
  recommendedMultiplier: number;
  blockReason: string | null;
  dataSource: 'DERIV_WS' | 'FALLBACK_SIM';
  scannedAt: number;
}

export interface OmniV10SignalDecision {
  action: 'BUY_MULTUP' | 'BUY_MULTDOWN' | 'HOLD';
  strategy: OmniV10StrategyTag;
  regime: OmniV10Regime;
  confidence: number;
  entryPrice: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  stopDistancePts: number;
  rewardRiskRatio: number;
  multiplier: number;
  stakeUsd: number;
  stopLossUsd: number;
  takeProfitUsd: number;
  reason: string;
  blockedBy: string | null;
}

export interface OmniV10Position {
  id: string;
  contractId: number | null;
  symbol: string;
  side: OmniV10Side;
  mode: OmniV10ExecutionMode;
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  currentPrice: number;
  stopLossPrice: number;
  initialStopLossPrice: number;
  takeProfitPrice: number;
  stopLossUsd: number;
  takeProfitUsd: number;
  commissionUsd: number;
  slippageBps: number;
  openedAt: number;
  floatingPnlUsd: number;
  rMultiple: number;
  maxFavorableR: number;
  maxAdverseR: number;
  breakEvenArmed: boolean;
  trailingUpdates: number;
  regimeAtEntry: OmniV10Regime;
  strategyAtEntry: OmniV10StrategyTag;
  hurstAtEntry: number;
  entropyAtEntry: number;
  kalmanSlopeAtEntry: number;
}

export interface OmniV10ClosedTrade {
  id: string;
  contractId: number | null;
  symbol: string;
  side: OmniV10Side;
  mode: OmniV10ExecutionMode;
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  exitPrice: number;
  openedAt: number;
  closedAt: number;
  pnlUsd: number;
  commissionUsd: number;
  slippageBps: number;
  rMultiple: number;
  maxFavorableR: number;
  maxAdverseR: number;
  closeReason:
    | 'TAKE_PROFIT'
    | 'STOP_LOSS'
    | 'BREAK_EVEN'
    | 'TRAILING_STOP'
    | 'STOP_OUT'
    | 'MANUAL'
    | 'KILL_SWITCH'
    | 'HWM_LOCK'
    | 'DAILY_DD_LOCK';
  regimeAtEntry: OmniV10Regime;
  strategyAtEntry: OmniV10StrategyTag;
}

export interface OmniV10RiskConfig {
  /** Banca operacional ativa em USD ($10–$100 padrão micro-conta). */
  bankrollUsd: number;
  stakeMode: OmniV10StakeMode;
  /** Stake fixo em USD (mínimo $1.00 na Deriv). */
  fixedStakeUsd: number;
  /** Percentual máximo de risco por trade no modo Kelly Bayesiano (%). */
  maxKellyRiskPct: number;
  /** Multiplicador manual ou 0 para seleção automática segura por ATR. */
  multiplierOverride: number;
  /** Máximo de contratos simultâneos abertos. */
  maxConcurrentPositions: number;
  /** Stop diário em USD. */
  dailyMaxLossUsd: number;
  /** Meta de lucro diária em USD (0 desliga). */
  dailyProfitTargetUsd: number;
  /** Trava High-Water Mark: protege 50% do lucro máximo atingido na sessão. */
  hwmProfitLockEnabled: boolean;
  hwmLockMinProfitUsd: number;
  /** Pausa após N stops consecutivos. */
  consecutiveLossLimit: number;
  cooldownMinutes: number;
  /** Limiar de Kaufman ER para Tendência. */
  erTrendThreshold: number;
  /** Limiar de Kaufman ER para Reversão à Média. */
  erRangeThreshold: number;
  /** Limite máximo de entropia (acima disso bloqueia ruído aleatório). */
  entropyMaxThreshold: number;
  /** Máxima razão Spread / ATR permitida. */
  maxSpreadToAtrRatio: number;
  /** Multiplicadores ATR para SL, TP e Trailing. */
  atrStopMult: number;
  atrTakeProfitMult: number;
  trailingAtrMult: number;
  breakEvenTriggerR: number;
  /** Fricção realista de slippage (bps) no modo Paper Ao Vivo. */
  paperSlippageBps: number;
  /** Rotaciona automaticamente para o ativo #1 aprovado pelo Caçador OOS. */
  autoRotateToBestAsset: boolean;
  /** Intervalo (minutos) para re-escaneamento automático do Caçador (0 = manual). */
  autoScanIntervalMin: 0 | 5 | 15 | 30;
}

export interface OmniV10AccountState {
  mode: OmniV10ExecutionMode;
  connectionState: OmniV10ConnectionState;
  loginId: string | null;
  currency: string;
  balanceUsd: number;
  equityUsd: number;
  floatingPnlUsd: number;
  realizedDailyPnlUsd: number;
  sessionPeakPnlUsd: number;
  hwmFloorUsd: number | null;
  pingMs: number;
  lastError: string | null;
}

export interface OmniV10ShadowVariant {
  id: 'KALMAN_ALPHA' | 'TREND_SURFER' | 'MEAN_SNIPER';
  name: string;
  description: string;
  symbol: string;
  overrides: {
    erTrendThreshold: number;
    erRangeThreshold: number;
    atrStopMult: number;
    atrTakeProfitMult: number;
    trailingAtrMult: number;
    entropyMaxThreshold: number;
  };
  openPosition: OmniV10Position | null;
  closedTrades: OmniV10ClosedTrade[];
  lastEntryBarTs: number;
  warmupTradesCount: number;
  liveTradesCount: number;
  netPnlUsd: number;
  winRate: number;
  profitFactor: number;
  expectancyR: number;
  maxDrawdownUsd: number;
  peakPnlUsd: number;
}

export interface OmniV10EquityPoint {
  step: number;
  timestamp: number;
  equityUsd: number;
  hwmFloorUsd: number | null;
}

export interface OmniV10DecisionLog {
  id: string;
  timestamp: number;
  level: 'INFO' | 'SIGNAL' | 'EXEC' | 'RISK' | 'HUNTER' | 'GUARD';
  symbol: string;
  message: string;
  meta?: string;
}
