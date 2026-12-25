// /src/types/mt5-omni-desk.ts
// Definições estritas TypeScript para o Apex MT5 Omni-Desk v9.0
// Suporte unificado para Deriv MT5 (Sintéticos 24/7, Forex, Cripto) e Corretoras B3/CVM (WIN, WDO, Ações).

export type Mt5Environment = 'DERIV_MT5' | 'B3_CVM';

export type Mt5AssetClass =
  | 'SYNTHETIC'
  | 'FOREX'
  | 'CRYPTO'
  | 'B3_FUTURES'
  | 'B3_EQUITY';

export type Mt5BridgeMode = 'SIMULATION' | 'BRIDGE_LIVE';

export type Mt5BridgeStatus =
  | 'CONNECTED'
  | 'CONNECTING'
  | 'SIMULATED'
  | 'DEGRADED'
  | 'DISCONNECTED';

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
  /** Passo de incremento do volume (0.01 Deriv / 1 WIN-WDO / 100 Ações B3). */
  volumeStep: number;
  /** Tamanho do contrato padrão (ex: 100000 Forex, 1 Sintético/WIN, 1 Ação). */
  contractSize: number;
  /** Margem inicial aproximada por lote mínimo (usado no simulador). */
  marginPerMinLot: number;
  /** Spread médio típico em pontos. */
  defaultSpreadPoints: number;
  /** Preço base de referência para inicialização do simulador. */
  basePrice: number;
  /** Volatilidade por barra M1 em fração do preço para simulação realista. */
  simBarVolatility: number;
  /** True para ativos Deriv 24/7; false para pregão regular B3. */
  trading24x7: boolean;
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
  /** Percentual da banca arriscado por operação (ex.: 1.0 = 1%). */
  riskPerTradePct: number;
  /** Perda máxima diária permitida em moeda da conta (USD ou BRL). */
  maxDailyLossAmount: number;
  /** Número de stops consecutivos para acionar cooldown automático. */
  consecutiveLossLimit: number;
  /** Duração do cooldown em minutos após sequência de stops. */
  cooldownMinutes: number;
  /** Limite máximo de posições simultâneas no ativo. */
  maxOpenPositions: number;
  /** Razão máxima permitida Spread / ATR antes de bloquear entradas (ex.: 0.22 = 22%). */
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
  consecutiveLosses: number;
  cooldownUntilMs: number;
  dailyDrawdownAmount: number;
  dailyDrawdownPct: number;
  lastBlockReason: string | null;
}

export interface PositionSizeCalculation {
  volume: number;
  riskAmount: number;
  stopDistancePrice: number;
  stopDistancePoints: number;
  ticksAtRisk: number;
  estimatedMargin: number;
  feasible: boolean;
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

export const DEFAULT_RISK_CONFIG: RiskGovernorConfig = {
  riskPerTradePct: 1.0,
  maxDailyLossAmount: 250,
  consecutiveLossLimit: 3,
  cooldownMinutes: 10,
  maxOpenPositions: 1,
  maxSpreadToAtrRatio: 0.24,
  magicNumber: OMNI_MAGIC_NUMBER,
  atrSlMultiplier: 1.6,
  atrTpMultiplier: 2.8,
  breakEvenAtR: 1.0,
  trailingAtrMultiplier: 1.15,
  erTrendThreshold: 0.6,
  erRangeThreshold: 0.3,
  spikeZThreshold: 3.0,
  enableB3SessionGuard: true,
};

export const SHADOW_VARIANT_PRESETS: readonly ShadowVariantConfig[] = [
  {
    id: 'CONSERVATIVE',
    name: 'Alpha Guard (Conservador)',
    tagline: 'ER alto, stop folgado em ATR e Break-Even rápido em 0.8R',
    erTrendThreshold: 0.66,
    erRangeThreshold: 0.26,
    atrSlMultiplier: 1.85,
    atrTpMultiplier: 2.6,
    breakEvenAtR: 0.8,
    trailingAtrMultiplier: 1.25,
    minImbalance: 0.24,
    riskPerTradePct: 0.75,
  },
  {
    id: 'BALANCED',
    name: 'Omni Core (Institucional)',
    tagline: 'Matriz balanceada ER 0.60 / 0.30 com Trailing ATR dinâmico',
    erTrendThreshold: 0.6,
    erRangeThreshold: 0.3,
    atrSlMultiplier: 1.6,
    atrTpMultiplier: 2.8,
    breakEvenAtR: 1.0,
    trailingAtrMultiplier: 1.15,
    minImbalance: 0.16,
    riskPerTradePct: 1.0,
  },
  {
    id: 'AGGRESSIVE',
    name: 'Velocity Breakout (Agressivo)',
    tagline: 'Gatilho precoce em rompimentos com alvo estendido 3.4 ATR',
    erTrendThreshold: 0.52,
    erRangeThreshold: 0.34,
    atrSlMultiplier: 1.35,
    atrTpMultiplier: 3.4,
    breakEvenAtR: 1.15,
    trailingAtrMultiplier: 0.95,
    minImbalance: 0.1,
    riskPerTradePct: 1.25,
  },
] as const;

export const MT5_SYMBOL_SPECS: readonly Mt5SymbolSpec[] = [
  // ===================== DERIV MT5 (24/7 & GLOBAL) =====================
  {
    symbol: 'Volatility 100 (1s) Index',
    displayName: 'Volatility 100 (1s)',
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
    marginPerMinLot: 18,
    defaultSpreadPoints: 28,
    basePrice: 1420.5,
    simBarVolatility: 0.0024,
    trading24x7: true,
    description: 'Índice Sintético 24/7 com atualização de 1 segundo e liquidez contínua na Deriv MT5.',
  },
  {
    symbol: 'Volatility 75 Index',
    displayName: 'Volatility 75 (V75)',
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
    marginPerMinLot: 12,
    defaultSpreadPoints: 65,
    basePrice: 284500.0,
    simBarVolatility: 0.0021,
    trading24x7: true,
    description: 'Referência de volatilidade sintética na Deriv MT5 com lotes micro-fracionados a partir de 0.001.',
  },
  {
    symbol: 'Boom 500 Index',
    displayName: 'Boom 500',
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
    marginPerMinLot: 14,
    defaultSpreadPoints: 45,
    basePrice: 4125.4,
    simBarVolatility: 0.0019,
    trading24x7: true,
    description: 'Índice sintético assimétrico com impulsos positivos periódicos; exige trava Z-Score de exaustão.',
  },
  {
    symbol: 'Crash 500 Index',
    displayName: 'Crash 500',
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
    marginPerMinLot: 14,
    defaultSpreadPoints: 45,
    basePrice: 5380.2,
    simBarVolatility: 0.0019,
    trading24x7: true,
    description: 'Índice sintético assimétrico com quedas rápidas; ideal para testar o guarda de Spike Z-Score.',
  },
  {
    symbol: 'EURUSD',
    displayName: 'EUR/USD',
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
    marginPerMinLot: 3.6,
    defaultSpreadPoints: 9,
    basePrice: 1.0842,
    simBarVolatility: 0.00045,
    trading24x7: true,
    description: 'Par principal de liquidez institucional global com lote padrão de 0.01 e spread ultra-reduzido.',
  },
  {
    symbol: 'XAUUSD',
    displayName: 'Ouro (XAU/USD)',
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
    marginPerMinLot: 14,
    defaultSpreadPoints: 22,
    basePrice: 2642.8,
    simBarVolatility: 0.00095,
    trading24x7: true,
    description: 'Ouro spot com tendências limpas nas sessões de Londres e Nova York.',
  },
  {
    symbol: 'BTCUSD',
    displayName: 'Bitcoin (BTC/USD)',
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
    marginPerMinLot: 25,
    defaultSpreadPoints: 350,
    basePrice: 94250.0,
    simBarVolatility: 0.0018,
    trading24x7: true,
    description: 'Criptoativo 24/7 com microestrutura contínua e forte resposta a breakouts de liquidez.',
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
    tickValue: 1.0, // 5 pontos * R$ 0,20/ponto = R$ 1,00 por tick por contrato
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
    tickValue: 5.0, // 0.5 ponto * R$ 10,00/ponto = R$ 5,00 por tick por contrato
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
    tickValue: 0.01, // Por ação -> lote mínimo de 100 ações equivale a R$ 1,00/tick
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

export function findSymbolSpec(symbol: string): Mt5SymbolSpec {
  return (
    MT5_SYMBOL_SPECS.find((s) => s.symbol === symbol) ||
    MT5_SYMBOL_SPECS[0]
  );
}
