// /src/types/mt5-omni-desk.ts
// Definições estritas TypeScript para o Apex MT5 Omni-Desk v9.1
// Suporte unificado para Deriv MT5 (incluindo contas Micro $10–$100 com risco fixo a partir de $1)
// e Corretoras B3/CVM (WIN, WDO, Ações), com feed Deriv Ao Vivo (Paper Real) e Ponte Python MT5.

export type Mt5Environment = 'DERIV_MT5' | 'B3_CVM';

export type Mt5AssetClass =
  | 'SYNTHETIC'
  | 'FOREX'
  | 'CRYPTO'
  | 'B3_FUTURES'
  | 'B3_EQUITY';

export type Mt5BridgeMode = 'DERIV_LIVE_PAPER' | 'SIMULATION' | 'BRIDGE_LIVE';

export type Mt5BridgeStatus =
  | 'CONNECTED'
  | 'LIVE_PAPER'
  | 'CONNECTING'
  | 'SIMULATED'
  | 'DEGRADED'
  | 'DISCONNECTED';

export type RiskSizingMode = 'FIXED_AMOUNT' | 'PERCENT_EQUITY';

export type OrderSide = 'BUY' | 'SELL';

export type TickAggressionFlag = 'BUY_AGGRESSION' | 'SELL_AGGRESSION' | 'NEUTRAL';

export type MarketRegime =
  | 'TREND_CLEAN'
  | 'MEAN_REVERSION'
  | 'EXHAUSTION_SPIKE'
  | 'NEUTRAL_TRANSITION'
  | 'INSUFFICIENT_DATA';

export type TradeExitReason =
  | 'TAKE_PROFIT'
  | 'STOP_LOSS'
  | 'TRAILING_STOP'
  | 'BREAK_EVEN'
  | 'KILL_SWITCH'
  | 'DAILY_LOCK'
  | 'HWM_LOCK'
  | 'DAILY_TARGET'
  | 'MANUAL';

export type DecisionLogLevel = 'EXEC' | 'RISK' | 'REGIME' | 'BRIDGE' | 'SHADOW';

export interface AuctionWindowBrt {
  /** Minutos desde 00:00 no fuso de Brasília (America/Sao_Paulo). */
  startMinute: number;
  endMinute: number;
  label: string;
}

export interface B3SessionSchedule {
  openMinute: number;
  closeMinute: number;
  auctionWindows: AuctionWindowBrt[];
}

export interface Mt5SymbolSpec {
  symbol: string;
  displayName: string;
  /** Código equivalente na API pública WebSocket da Deriv.com para cotações reais sem Python. */
  derivWsSymbol?: string;
  environment: Mt5Environment;
  assetClass: Mt5AssetClass;
  currency: 'USD' | 'BRL';
  digits: number;
  /** Tamanho do ponto mínimo (ex: 0.01, 0.00001, 1.0). */
  point: number;
  /** Incremento mínimo de preço (tick_size no MT5). */
  tickSize: number;
  /** Valor monetário por tick para 1.0 lote (ou 1 contrato na B3). */
  tickValue: number;
  /** Volume mínimo permitido pela corretora. */
  volumeMin: number;
  /** Volume máximo permitido por ordem. */
  volumeMax: number;
  /** Passo de incremento do volume (0.01/0.001 Deriv / 1 WIN-WDO / 100 Ações B3). */
  volumeStep: number;
  /** Tamanho do contrato padrão (ex: 100000 Forex, 1 Sintético/WIN, 1 Ação). */
  contractSize: number;
  /** Margem inicial aproximada por lote mínimo (usado no simulador/paper). */
  marginPerMinLot: number;
  /** Spread médio típico em pontos. */
  defaultSpreadPoints: number;
  /** Preço base de referência para inicialização do simulador. */
  basePrice: number;
  /** Volatilidade por barra M1 em fração do preço para simulação realista. */
  simBarVolatility: number;
  /** True para ativos Deriv 24/7; false para pregão regular B3. */
  trading24x7: boolean;
  /** Indica se o ativo é recomendado para contas micro ($10–$100). */
  microFriendly?: boolean;
  /** Janela de pregão e leilões (horário de Brasília) para ativos B3. */
  b3Schedule?: B3SessionSchedule;
  description: string;
}

export interface Mt5Tick {
  symbol: string;
  timestamp: number;
  bid: number;
  ask: number;
  last: number;
  volumeReal: number;
  spreadPoints: number;
  flag: TickAggressionFlag;
}

export interface Mt5Candle {
  /** Timestamp de abertura da vela em ms (epoch). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume: number;
  realVolume: number;
  spreadPoints: number;
  vwap: number;
  keltnerMid: number;
  keltnerUpper: number;
  keltnerLower: number;
}

export interface Mt5AccountTelemetry {
  environment: Mt5Environment;
  serverName: string;
  accountLogin: string;
  currency: 'USD' | 'BRL';
  balance: number;
  equity: number;
  margin: number;
  freeMargin: number;
  marginLevelPct: number;
  floatingPnl: number;
  dailyRealizedPnl: number;
  dailyStartBalance: number;
  pingMs: number;
  lastHeartbeatMs: number;
  isDemo: boolean;
}

export interface Mt5Position {
  ticket: number;
  clientOrderId: string;
  magicNumber: number;
  symbol: string;
  side: OrderSide;
  volume: number;
  openPrice: number;
  currentPrice: number;
  stopLoss: number;
  takeProfit: number;
  initialStopLoss: number;
  /** Distância inicial em preço entre entrada e stop loss (1R). */
  initialRiskPrice: number;
  rMultiple: number;
  breakEvenArmed: boolean;
  trailingUpdates: number;
  unrealizedPnl: number;
  openTime: number;
  comment: string;
  regimeAtEntry: MarketRegime;
  strategyTag: string;
}

export interface Mt5ClosedTrade {
  ticket: number;
  magicNumber: number;
  symbol: string;
  side: OrderSide;
  volume: number;
  openPrice: number;
  closePrice: number;
  realizedPnl: number;
  rMultiple: number;
  openTime: number;
  closeTime: number;
  durationSec: number;
  exitReason: TradeExitReason;
  regimeAtEntry: MarketRegime;
  strategyTag: string;
  comment: string;
}

export interface MicrostructureSnapshot {
  tickWindowSize: number;
  buyTicks: number;
  sellTicks: number;
  neutralTicks: number;
  buyVolume: number;
  sellVolume: number;
  /** Razão de desequilíbrio comprador/vendedor entre -1 e +1. */
  tickImbalanceRatio: number;
  /** Saldo líquido de volume agressor (compra - venda). */
  aggressionDelta: number;
  spreadPoints: number;
  spreadPrice: number;
  atrPrice: number;
  /** Spread atual dividido pelo ATR imediato (ex.: 0.08 = 8% do ATR). */
  spreadToAtrRatio: number;
  spreadBlocked: boolean;
  ticksPerSecond: number;
  sessionOpen: boolean;
  sessionStatusLabel: string;
  sessionBlockReason: string | null;
}

export interface RegimeTelemetry {
  regime: MarketRegime;
  kaufmanEr: number;
  atr14: number;
  atrZScore: number;
  priceZScore: number;
  vwap: number;
  keltnerMid: number;
  keltnerUpper: number;
  keltnerLower: number;
  breakoutHigh: number;
  breakoutLow: number;
  activeStrategyName: string;
  cooldownRemainingSec: number;
  signalSide: OrderSide | null;
  signalStrength: number;
  evaluationReason: string;
}

export interface RiskGovernorConfig {
  /** Banca dedicada ao robô (no Paper/Sim define o saldo inicial; na Conta Real atua como Teto de Capital Alocado). */
  allocatedCapital: number;
  /** Define se o risco por trade é calculado em valor fixo ($1, $2...) ou em % da banca. */
  riskSizingMode: RiskSizingMode;
  /** Valor fixo arriscado por operação quando riskSizingMode === 'FIXED_AMOUNT' (mín. $1 na Deriv). */
  fixedRiskAmount: number;
  /** Percentual da banca arriscado por operação quando riskSizingMode === 'PERCENT_EQUITY'. */
  riskPerTradePct: number;
  /** Bloqueia a ordem se o lote mínimo da corretora exceder o risco autorizado pelo fator tolerado. */
  blockIfMinLotExceedsRisk: boolean;
  /** Tolerância máxima para risco do lote mínimo sobre o risco-alvo (ex.: 1.35 = até +35% acima). */
  maxMinLotOvershootFactor: number;
  /** Perda máxima diária permitida em moeda da conta (USD ou BRL). */
  maxDailyLossAmount: number;
  /** Meta de lucro diário opcional (0 desativa; >0 encerra a sessão em ganho ao atingir). */
  dailyProfitTargetAmount: number;
  /** Ativa a trava High-Water Mark (protege % do lucro máximo atingido no dia). */
  enableHwmProfitLock: boolean;
  /** Percentual mínimo do pico de lucro diário a preservar (ex.: 50 = trava se devolver 50% do lucro pico). */
  hwmRetentionPct: number;
  /** Número de stops consecutivos para acionar cooldown automático. */
  consecutiveLossLimit: number;
  /** Duração do cooldown em minutos após sequência de stops. */
  cooldownMinutes: number;
  /** Limite máximo de posições simultâneas no ativo. */
  maxOpenPositions: number;
  /** Razão máxima permitida Spread / ATR antes de bloquear entradas (ex.: 0.24 = 24%). */
  maxSpreadToAtrRatio: number;
  /** Magic Number institucional exclusivo da suíte para idempotência. */
  magicNumber: number;
  /** Multiplicador de ATR para distância inicial de Stop Loss. */
  atrSlMultiplier: number;
  /** Multiplicador de ATR para distância de Take Profit em tendência. */
  atrTpMultiplier: number;
  /** Múltiplo R para mover Stop Loss automaticamente ao Break-Even. */
  breakEvenAtR: number;
  /** Multiplicador de ATR para distância do Trailing Stop após Break-Even. */
  trailingAtrMultiplier: number;
  /** Limiar de Kaufman ER acima do qual o mercado é classificado como Tendência Limpa. */
  erTrendThreshold: number;
  /** Limiar de Kaufman ER abaixo do qual o mercado é classificado como Consolidação/Reversão. */
  erRangeThreshold: number;
  /** Limiar de Z-Score acima do qual o motor entra em Cooldown por Exaustão/Spike. */
  spikeZThreshold: number;
  /** Ativa a trava automática de horário de pregão e leilões da B3. */
  enableB3SessionGuard: boolean;
}

export interface RiskGovernorState {
  armed: boolean;
  killSwitchTripped: boolean;
  dailyLossLocked: boolean;
  hwmProfitLocked: boolean;
  dailyTargetReached: boolean;
  peakDailyProfit: number;
  hwmFloorAmount: number;
  consecutiveLosses: number;
  cooldownUntilMs: number;
  dailyDrawdownAmount: number;
  dailyDrawdownPct: number;
  lastBlockReason: string | null;
}

export type MicroCompatibilityLevel = 'OPTIMAL' | 'CAUTION' | 'BLOCKED';

export interface PositionSizeCalculation {
  volume: number;
  targetRiskAmount: number;
  riskAmount: number;
  minLotRiskAmount: number;
  riskPctOfEffectiveCapital: number;
  stopDistancePrice: number;
  stopDistancePoints: number;
  ticksAtRisk: number;
  estimatedMargin: number;
  effectiveCapital: number;
  feasible: boolean;
  minLotOvershootBlocked: boolean;
  compatibility: MicroCompatibilityLevel;
  reason: string;
}

export interface ShadowVariantConfig {
  id: 'CONSERVATIVE' | 'BALANCED' | 'AGGRESSIVE';
  name: string;
  tagline: string;
  erTrendThreshold: number;
  erRangeThreshold: number;
  atrSlMultiplier: number;
  atrTpMultiplier: number;
  breakEvenAtR: number;
  trailingAtrMultiplier: number;
  minImbalance: number;
  riskPerTradePct: number;
}

export interface ShadowOpenPosition {
  side: OrderSide;
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  initialRiskPrice: number;
  volume: number;
  breakEvenArmed: boolean;
  regimeAtEntry: MarketRegime;
  openTime: number;
}

export interface ShadowVariantState {
  config: ShadowVariantConfig;
  tradesCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  grossProfit: number;
  grossLoss: number;
  netPnl: number;
  profitFactor: number;
  expectancyR: number;
  maxDrawdown: number;
  peakEquity: number;
  equity: number;
  openPosition: ShadowOpenPosition | null;
  lastActionNote: string;
}

export interface DecisionLogEntry {
  id: string;
  timestamp: number;
  level: DecisionLogLevel;
  tag: string;
  message: string;
  details?: string;
}

export interface Mt5OrderRequest {
  clientOrderId: string;
  magicNumber: number;
  symbol: string;
  side: OrderSide;
  volume: number;
  stopLoss: number;
  takeProfit: number;
  comment: string;
  regimeAtEntry: MarketRegime;
  strategyTag: string;
}

export interface Mt5ModifyPositionRequest {
  ticket: number;
  symbol: string;
  stopLoss: number;
  takeProfit: number;
  reason: 'BREAK_EVEN' | 'TRAILING_STOP' | 'MANUAL';
}

export interface Mt5OrderResult {
  ok: boolean;
  ticket?: number;
  executedPrice?: number;
  latencyMs: number;
  error?: string;
  duplicateBlocked?: boolean;
}

export interface Mt5BridgeConfig {
  mode: Mt5BridgeMode;
  wsUrl: string;
  httpUrl: string;
  authToken: string;
}

export const OMNI_MAGIC_NUMBER = 900820;

/**
 * Configuração padrão calibrada para Conta Micro Deriv ($50 de banca, risco alvo $1.00 por trade,
 * trava diária de -$5.00, meta diária de +$10.00 e proteção de lucro HWM 50%).
 */
export const DEFAULT_RISK_CONFIG: RiskGovernorConfig = {
  allocatedCapital: 50,
  riskSizingMode: 'FIXED_AMOUNT',
  fixedRiskAmount: 1.0,
  riskPerTradePct: 2.0,
  blockIfMinLotExceedsRisk: true,
  maxMinLotOvershootFactor: 1.5,
  maxDailyLossAmount: 5.0,
  dailyProfitTargetAmount: 10.0,
  enableHwmProfitLock: true,
  hwmRetentionPct: 50,
  consecutiveLossLimit: 3,
  cooldownMinutes: 10,
  maxOpenPositions: 1,
  maxSpreadToAtrRatio: 0.24,
  magicNumber: OMNI_MAGIC_NUMBER,
  atrSlMultiplier: 1.5,
  atrTpMultiplier: 2.6,
  breakEvenAtR: 1.0,
  trailingAtrMultiplier: 1.1,
  erTrendThreshold: 0.6,
  erRangeThreshold: 0.3,
  spikeZThreshold: 3.0,
  enableB3SessionGuard: true,
};

export interface BankrollPreset {
  label: string;
  capital: number;
  fixedRisk: number;
  dailyLoss: number;
  dailyTarget: number;
  currency: 'USD' | 'BRL';
}

export const DERIV_MICRO_PRESETS: readonly BankrollPreset[] = [
  { label: '$10 Micro', capital: 10, fixedRisk: 1.0, dailyLoss: 2.0, dailyTarget: 3.0, currency: 'USD' },
  { label: '$25 Starter', capital: 25, fixedRisk: 1.0, dailyLoss: 3.0, dailyTarget: 5.0, currency: 'USD' },
  { label: '$50 Padrão', capital: 50, fixedRisk: 1.0, dailyLoss: 5.0, dailyTarget: 10.0, currency: 'USD' },
  { label: '$100 Desk', capital: 100, fixedRisk: 2.0, dailyLoss: 10.0, dailyTarget: 20.0, currency: 'USD' },
  { label: '$500 Pro', capital: 500, fixedRisk: 5.0, dailyLoss: 30.0, dailyTarget: 60.0, currency: 'USD' },
] as const;

export const B3_CAPITAL_PRESETS: readonly BankrollPreset[] = [
  { label: 'R$ 1.000', capital: 1000, fixedRisk: 25, dailyLoss: 75, dailyTarget: 150, currency: 'BRL' },
  { label: 'R$ 2.500', capital: 2500, fixedRisk: 50, dailyLoss: 150, dailyTarget: 300, currency: 'BRL' },
  { label: 'R$ 5.000', capital: 5000, fixedRisk: 80, dailyLoss: 250, dailyTarget: 500, currency: 'BRL' },
  { label: 'R$ 25.000', capital: 25000, fixedRisk: 250, dailyLoss: 750, dailyTarget: 1500, currency: 'BRL' },
] as const;

export const SHADOW_VARIANT_PRESETS: readonly ShadowVariantConfig[] = [
  {
    id: 'CONSERVATIVE',
    name: 'Alpha Guard (Conservador)',
    tagline: 'ER alto, stop folgado em ATR e Break-Even rápido em 0.8R',
    erTrendThreshold: 0.66,
    erRangeThreshold: 0.26,
    atrSlMultiplier: 1.8,
    atrTpMultiplier: 2.5,
    breakEvenAtR: 0.8,
    trailingAtrMultiplier: 1.25,
    minImbalance: 0.24,
    riskPerTradePct: 1.5,
  },
  {
    id: 'BALANCED',
    name: 'Omni Core (Institucional)',
    tagline: 'Matriz balanceada ER 0.60 / 0.30 com Trailing ATR dinâmico',
    erTrendThreshold: 0.6,
    erRangeThreshold: 0.3,
    atrSlMultiplier: 1.5,
    atrTpMultiplier: 2.6,
    breakEvenAtR: 1.0,
    trailingAtrMultiplier: 1.1,
    minImbalance: 0.16,
    riskPerTradePct: 2.0,
  },
  {
    id: 'AGGRESSIVE',
    name: 'Velocity Breakout (Agressivo)',
    tagline: 'Gatilho precoce em rompimentos com alvo estendido 3.2 ATR',
    erTrendThreshold: 0.52,
    erRangeThreshold: 0.34,
    atrSlMultiplier: 1.3,
    atrTpMultiplier: 3.2,
    breakEvenAtR: 1.15,
    trailingAtrMultiplier: 0.95,
    minImbalance: 0.1,
    riskPerTradePct: 2.5,
  },
] as const;

export const MT5_SYMBOL_SPECS: readonly Mt5SymbolSpec[] = [
  // ===================== DERIV MT5 — MICRO-FRIENDLY ($10–$100) =====================
  {
    symbol: 'EURUSD',
    displayName: 'EUR/USD (Micro $10–$100)',
    derivWsSymbol: 'frxEURUSD',
    environment: 'DERIV_MT5',
    assetClass: 'FOREX',
    currency: 'USD',
    digits: 5,
    point: 0.00001,
    tickSize: 0.00001,
    tickValue: 1.0,
    volumeMin: 0.01,
    volumeMax: 100,
    volumeStep: 0.01,
    contractSize: 100000,
    marginPerMinLot: 2.2,
    defaultSpreadPoints: 8,
    basePrice: 1.0842,
    simBarVolatility: 0.00038,
    trading24x7: true,
    microFriendly: true,
    description: 'Ideal para bancas de $10–$100: 0.01 lote equivale a $0,10/pip (stop de 10 pips custa exatamente $1,00) com fluxo real institucional.',
  },
  {
    symbol: 'Volatility 10 (1s) Index',
    displayName: 'Volatility 10 (1s) (Micro)',
    derivWsSymbol: '1HZ10V',
    environment: 'DERIV_MT5',
    assetClass: 'SYNTHETIC',
    currency: 'USD',
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    tickValue: 0.01,
    volumeMin: 0.5,
    volumeMax: 200,
    volumeStep: 0.01,
    contractSize: 1,
    marginPerMinLot: 2.4,
    defaultSpreadPoints: 14,
    basePrice: 9240.5,
    simBarVolatility: 0.00022,
    trading24x7: true,
    microFriendly: true,
    description: 'Sintético 24/7 mais suave da Deriv MT5; baixa variância por vela permite stops curtos de ~$1 a $2 em contas micro.',
  },
  {
    symbol: 'Volatility 25 (1s) Index',
    displayName: 'Volatility 25 (1s) (Micro)',
    derivWsSymbol: '1HZ25V',
    environment: 'DERIV_MT5',
    assetClass: 'SYNTHETIC',
    currency: 'USD',
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    tickValue: 0.01,
    volumeMin: 0.005,
    volumeMax: 100,
    volumeStep: 0.001,
    contractSize: 1,
    marginPerMinLot: 3.1,
    defaultSpreadPoints: 35,
    basePrice: 548200.0,
    simBarVolatility: 0.00055,
    trading24x7: true,
    microFriendly: true,
    description: 'Lote micro-fracionado (0.005) na Deriv MT5, excelente para calibrar risco próximo de $1–$2 em banca de $25–$100.',
  },
  {
    symbol: 'Step Index',
    displayName: 'Step Index (Micro)',
    derivWsSymbol: 'stpRNG',
    environment: 'DERIV_MT5',
    assetClass: 'SYNTHETIC',
    currency: 'USD',
    digits: 1,
    point: 0.1,
    tickSize: 0.1,
    tickValue: 1.0,
    volumeMin: 0.1,
    volumeMax: 50,
    volumeStep: 0.1,
    contractSize: 10,
    marginPerMinLot: 2.8,
    defaultSpreadPoints: 2,
    basePrice: 8450.0,
    simBarVolatility: 0.00018,
    trading24x7: true,
    microFriendly: true,
    description: 'Passos simétricos de 0.1 ponto na Deriv MT5 com lote mínimo 0.10 ($1 por ponto) — muito controlado para bancas pequenas.',
  },
  {
    symbol: 'Volatility 100 (1s) Index',
    displayName: 'Volatility 100 (1s)',
    derivWsSymbol: '1HZ100V',
    environment: 'DERIV_MT5',
    assetClass: 'SYNTHETIC',
    currency: 'USD',
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    tickValue: 0.01,
    volumeMin: 0.2,
    volumeMax: 200,
    volumeStep: 0.01,
    contractSize: 1,
    marginPerMinLot: 4.5,
    defaultSpreadPoints: 28,
    basePrice: 1420.5,
    simBarVolatility: 0.0019,
    trading24x7: true,
    microFriendly: true,
    description: 'Índice Sintético 24/7 rápido (1s); exige stop disciplinado e banca recomendada a partir de $25–$50.',
  },
  {
    symbol: 'Volatility 75 Index',
    displayName: 'Volatility 75 (V75)',
    derivWsSymbol: 'R_75',
    environment: 'DERIV_MT5',
    assetClass: 'SYNTHETIC',
    currency: 'USD',
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    tickValue: 0.01,
    volumeMin: 0.001,
    volumeMax: 50,
    volumeStep: 0.001,
    contractSize: 1,
    marginPerMinLot: 6.5,
    defaultSpreadPoints: 65,
    basePrice: 284500.0,
    simBarVolatility: 0.0021,
    trading24x7: true,
    microFriendly: false,
    description: 'Alta volatilidade sintética na Deriv MT5; mesmo com 0.001 lote exige atenção ao custo do stop em bancas abaixo de $50.',
  },
  {
    symbol: 'Boom 500 Index',
    displayName: 'Boom 500',
    derivWsSymbol: 'BOOM500',
    environment: 'DERIV_MT5',
    assetClass: 'SYNTHETIC',
    currency: 'USD',
    digits: 3,
    point: 0.001,
    tickSize: 0.001,
    tickValue: 0.001,
    volumeMin: 0.2,
    volumeMax: 100,
    volumeStep: 0.01,
    contractSize: 1,
    marginPerMinLot: 5.5,
    defaultSpreadPoints: 45,
    basePrice: 4125.4,
    simBarVolatility: 0.0018,
    trading24x7: true,
    microFriendly: false,
    description: 'Sintético assimétrico com spikes positivos; recomendado banca >= $50 e trava Z-Score sempre ligada.',
  },
  {
    symbol: 'Crash 500 Index',
    displayName: 'Crash 500',
    derivWsSymbol: 'CRASH500',
    environment: 'DERIV_MT5',
    assetClass: 'SYNTHETIC',
    currency: 'USD',
    digits: 3,
    point: 0.001,
    tickSize: 0.001,
    tickValue: 0.001,
    volumeMin: 0.2,
    volumeMax: 100,
    volumeStep: 0.01,
    contractSize: 1,
    marginPerMinLot: 5.5,
    defaultSpreadPoints: 45,
    basePrice: 5380.2,
    simBarVolatility: 0.0018,
    trading24x7: true,
    microFriendly: false,
    description: 'Sintético assimétrico com quedas rápidas; exige proteção contra slippage em spikes.',
  },
  {
    symbol: 'XAUUSD',
    displayName: 'Ouro (XAU/USD)',
    derivWsSymbol: 'frxXAUUSD',
    environment: 'DERIV_MT5',
    assetClass: 'FOREX',
    currency: 'USD',
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    tickValue: 1.0,
    volumeMin: 0.01,
    volumeMax: 50,
    volumeStep: 0.01,
    contractSize: 100,
    marginPerMinLot: 13.5,
    defaultSpreadPoints: 22,
    basePrice: 2642.8,
    simBarVolatility: 0.0009,
    trading24x7: true,
    microFriendly: false,
    description: 'Ouro spot com forte fluxo real; lote mínimo 0.01 costuma exigir stop de $3–$6 (ideal para banca >= $100).',
  },
  {
    symbol: 'BTCUSD',
    displayName: 'Bitcoin (BTC/USD)',
    derivWsSymbol: 'cryBTCUSD',
    environment: 'DERIV_MT5',
    assetClass: 'CRYPTO',
    currency: 'USD',
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    tickValue: 0.01,
    volumeMin: 0.01,
    volumeMax: 20,
    volumeStep: 0.01,
    contractSize: 1,
    marginPerMinLot: 18.0,
    defaultSpreadPoints: 350,
    basePrice: 94250.0,
    simBarVolatility: 0.0017,
    trading24x7: true,
    microFriendly: false,
    description: 'Criptoativo 24/7 com spread mais largo em pontos; recomendado para bancas a partir de $100.',
  },

  // ===================== B3 / CVM (CLEAR · XP · BTG) =====================
  {
    symbol: 'WIN$N',
    displayName: 'Mini-Índice (WIN$N)',
    environment: 'B3_CVM',
    assetClass: 'B3_FUTURES',
    currency: 'BRL',
    digits: 0,
    point: 1,
    tickSize: 5,
    tickValue: 1.0,
    volumeMin: 1,
    volumeMax: 500,
    volumeStep: 1,
    contractSize: 1,
    marginPerMinLot: 150,
    defaultSpreadPoints: 5,
    basePrice: 128450,
    simBarVolatility: 0.00085,
    trading24x7: false,
    b3Schedule: {
      openMinute: 9 * 60,
      closeMinute: 18 * 60 + 25,
      auctionWindows: [
        { startMinute: 8 * 60 + 55, endMinute: 9 * 60, label: 'Pré-Abertura BMF' },
        { startMinute: 17 * 60 + 55, endMinute: 18 * 60 + 25, label: 'Call de Fechamento WIN' },
      ],
    },
    description: 'Futuro Mini-Índice Ibovespa na B3: lote mínimo 1 contrato, tick de 5 pontos (R$ 1,00/tick).',
  },
  {
    symbol: 'WDO$N',
    displayName: 'Mini-Dólar (WDO$N)',
    environment: 'B3_CVM',
    assetClass: 'B3_FUTURES',
    currency: 'BRL',
    digits: 1,
    point: 0.5,
    tickSize: 0.5,
    tickValue: 5.0,
    volumeMin: 1,
    volumeMax: 300,
    volumeStep: 1,
    contractSize: 1,
    marginPerMinLot: 180,
    defaultSpreadPoints: 1,
    basePrice: 5785.5,
    simBarVolatility: 0.00065,
    trading24x7: false,
    b3Schedule: {
      openMinute: 9 * 60,
      closeMinute: 18 * 60 + 30,
      auctionWindows: [
        { startMinute: 8 * 60 + 55, endMinute: 9 * 60, label: 'Pré-Abertura Dólar' },
        { startMinute: 18 * 60, endMinute: 18 * 60 + 30, label: 'Ajuste / Fechamento WDO' },
      ],
    },
    description: 'Futuro Mini-Dólar na B3: lote mínimo 1 contrato, tick de 0,5 ponto (R$ 5,00/tick).',
  },
  {
    symbol: 'PETR4',
    displayName: 'Petrobras PN (PETR4)',
    environment: 'B3_CVM',
    assetClass: 'B3_EQUITY',
    currency: 'BRL',
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    tickValue: 0.01,
    volumeMin: 100,
    volumeMax: 50000,
    volumeStep: 100,
    contractSize: 1,
    marginPerMinLot: 780,
    defaultSpreadPoints: 1,
    basePrice: 38.45,
    simBarVolatility: 0.0012,
    trading24x7: false,
    b3Schedule: {
      openMinute: 10 * 60,
      closeMinute: 17 * 60 + 55,
      auctionWindows: [
        { startMinute: 9 * 60 + 45, endMinute: 10 * 60, label: 'Leilão de Abertura Bovespa' },
        { startMinute: 16 * 60 + 55, endMinute: 17 * 60, label: 'Call de Fechamento Ações' },
      ],
    },
    description: 'Ação B3 lote padrão (múltiplos de 100 ações), com trava automática de leilões de abertura e fechamento.',
  },
  {
    symbol: 'VALE3',
    displayName: 'Vale ON (VALE3)',
    environment: 'B3_CVM',
    assetClass: 'B3_EQUITY',
    currency: 'BRL',
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    tickValue: 0.01,
    volumeMin: 100,
    volumeMax: 50000,
    volumeStep: 100,
    contractSize: 1,
    marginPerMinLot: 1120,
    defaultSpreadPoints: 1,
    basePrice: 56.8,
    simBarVolatility: 0.0011,
    trading24x7: false,
    b3Schedule: {
      openMinute: 10 * 60,
      closeMinute: 17 * 60 + 55,
      auctionWindows: [
        { startMinute: 9 * 60 + 45, endMinute: 10 * 60, label: 'Leilão de Abertura Bovespa' },
        { startMinute: 16 * 60 + 55, endMinute: 17 * 60, label: 'Call de Fechamento Ações' },
      ],
    },
    description: 'Blue-chip B3 em lotes de 100 ações, alta liquidez no livro de ofertas e forte correlação com commodities.',
  },
] as const;

export function getSymbolsForEnvironment(env: Mt5Environment): Mt5SymbolSpec[] {
  return MT5_SYMBOL_SPECS.filter((s) => s.environment === env);
}

/**
 * Busca especificação conhecida ou cria uma especificação personalizada segura
 * para tickers digitados manualmente (ex.: WINM26, WDOK26, EURUSDm, Volatility 50 (1s) Index).
 */
export function findSymbolSpec(symbol: string, fallbackEnv: Mt5Environment = 'DERIV_MT5'): Mt5SymbolSpec {
  const trimmed = (symbol || '').trim();
  const known = MT5_SYMBOL_SPECS.find(
    (s) => s.symbol.toLowerCase() === trimmed.toLowerCase()
  );
  if (known) return known;

  if (!trimmed) return MT5_SYMBOL_SPECS[0];

  const isB3Future = /^(WIN|WDO|IND|DOL)[A-Z0-9$]{1,4}$/i.test(trimmed);
  const isB3Equity = /^[A-Z]{4}(3|4|5|6|11)$/i.test(trimmed);
  if (isB3Future) {
    const template = MT5_SYMBOL_SPECS.find((s) =>
      trimmed.toUpperCase().startsWith('WDO') || trimmed.toUpperCase().startsWith('DOL')
        ? s.symbol === 'WDO$N'
        : s.symbol === 'WIN$N'
    )!;
    return {
      ...template,
      symbol: trimmed.toUpperCase(),
      displayName: `${trimmed.toUpperCase()} (Contrato B3)`,
    };
  }
  if (isB3Equity || fallbackEnv === 'B3_CVM') {
    const template = MT5_SYMBOL_SPECS.find((s) => s.symbol === 'PETR4')!;
    return {
      ...template,
      symbol: trimmed.toUpperCase(),
      displayName: `${trimmed.toUpperCase()} (B3 Custom)`,
    };
  }

  // Ticker Deriv MT5 personalizado
  const isForex = /^(EUR|USD|GBP|JPY|AUD|CAD|CHF|NZD){2}/i.test(trimmed);
  const template = MT5_SYMBOL_SPECS.find((s) =>
    s.symbol === (isForex ? 'EURUSD' : 'Volatility 100 (1s) Index')
  )!;
  return {
    ...template,
    symbol: trimmed,
    displayName: `${trimmed} (MT5 Custom)`,
    derivWsSymbol: isForex ? `frx${trimmed.slice(0, 6).toUpperCase()}` : undefined,
  };
}
