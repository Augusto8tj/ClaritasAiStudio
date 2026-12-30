// /src/types/omni-desk-v10.ts
// Contratos de tipos estritos do Apex Omni-Desk v10 — Execução nativa Deriv.com Multipliers
// + Validação Walk-Forward OOS/Holdout, Filtro de Kalman, Hurst Anis-Lloyd, Entropia,
// Governança Adaptativa (Campeão/Desafiante + CUSUM + Versionamento + Gate Demo→Real).

export type OmniV10ExecutionMode =
  | 'DERIV_LIVE_PAPER'
  | 'DERIV_API_DEMO'
  | 'DERIV_API_REAL_PILOT'
  | 'DERIV_API_REAL';

export type OmniV10DataSource = 'DERIV_WS' | 'FALLBACK_SIM';

export type OmniV10AssetClass =
  | 'SYNTH_1S'
  | 'SYNTH_CLASSIC'
  | 'FOREX'
  | 'METALS_CRYPTO'
  | 'INDICES_OTHER';

export interface DerivActiveSymbolItem {
  symbol: string;
  displayName: string;
  market: string;
  submarket: string;
  pipSize: number;
  exchangeIsOpen: boolean;
  isTradingSuspended: boolean;
}

export type OmniV10Side = 'MULTUP' | 'MULTDOWN';

export type OmniV10Regime =
  | 'TREND_PERSISTENT'
  | 'MEAN_REVERSION'
  | 'RANDOM_WALK_NOISE'
  | 'EXHAUSTION_SPIKE'
  | 'ENTROPY_BLOCK';

export type OmniV10ExecutableStrategy =
  | 'TREND_KALMAN_BREAKOUT'
  | 'MEAN_REV_KELTNER_OU';

export type OmniV10StrategyTag =
  | OmniV10ExecutableStrategy
  | 'MANUAL';

export type OmniV10StakeMode = 'FIXED_STAKE' | 'BAYESIAN_KELLY';

export type OmniV10SizingMode = 'COLETA' | 'KELLY' | 'FIXED_STAKE';

export type OmniV10Timeframe = 'M1' | 'M5' | 'M15' | 'H1' | 'H4';

export type OmniV10HunterStatus = 'AMOSTRA_INSUFICIENTE' | 'SEM_VANTAGEM' | 'APROVADO';

export type HunterCatalogAvailability =
  | 'MULTIPLIER_READY'
  | 'MARKET_CLOSED'
  | 'NO_MULTIPLIER';

export type OmniV10HunterVerdict = 'ELITE' | 'APROVADO' | 'OBSERVAR' | 'BLOQUEADO';

export type OmniV10BlockCategory =
  | 'CUSTO'
  | 'REGIME'
  | 'KELLY'
  | 'ENTROPIA'
  | 'SPIKE'
  | 'TRAVA_RISCO'
  | 'CONEXAO'
  | 'STOP_CLAMP'
  | 'COOLDOWN_LIMITE'
  | 'DESARMADO'
  | 'OUTROS';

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
  /** Comissão média de abertura do Multiplier em bps do nocional (fallback quando sem cotação proposal). */
  estimatedCommissionBps: number;
  /** Spread médio típico em bps do preço (fallback quando a API não envia bid/ask). */
  estimatedSpreadBps: number;
  /** Preço base de fallback caso o WebSocket da Deriv esteja indisponível offline. */
  fallbackBasePrice: number;
  /** Volatilidade por barra M1 usada apenas na pré-visualização offline (nunca para sinais/ordens). */
  fallbackBarVolPct: number;
}

export interface OmniV10Tick {
  symbol: string;
  timestamp: number;
  bid: number;
  ask: number;
  mid: number;
  spreadBps: number;
  /** Direção do tick (variação de mid entre ticks consecutivos — não é livro de ofertas). */
  aggressor: 'BUY' | 'SELL' | 'NEUTRAL';
  /** Indica se bid/ask vieram diretamente da cotação Deriv ou foram estimados pelo spread médio. */
  bidAskSource?: 'DERIV_QUOTE' | 'ESTIMATED';
  dataSource?: OmniV10DataSource;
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
  /** Timeframe explícito da vela (Fase B — impede mistura silenciosa entre timeframes). */
  timeframe?: OmniV10Timeframe;
}

export interface OmniV10QuantTelemetry {
  regime: OmniV10Regime;
  regimeLabel: string;
  regimeConfidence: number; // 0..1
  hurstExponent: number; // Anis-Lloyd exato (~0.50 em ruído puro)
  hurstSampleLength: number;
  hurstNoiseLower: number; // Banda inferior de significância Monte Carlo (ruído branco)
  hurstNoiseUpper: number; // Banda superior de significância Monte Carlo (ruído branco)
  hurstSignificant: boolean; // true somente fora da banda nula de ruído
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
  bidAskEstimated: boolean;
  spreadToAtrRatio: number;
  spreadBlocked: boolean;
  /** Desequilíbrio direcional dos últimos ticks (-1..+1; direção dos ticks, não fluxo de ordens). */
  tickImbalance: number;
  /** Saldo líquido de ticks de alta menos ticks de baixa nos últimos 24 ticks. */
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
  posteriorWinRate: number; // 0..1 (somente trades DERIV_WS com pnl > 0)
  avgWinR: number; // R líquido médio dos ganhos
  avgLossR: number; // |R líquido| médio das perdas
  expectancyR: number; // Expectância líquida pontual E(R_liq)
  lowerCiExpectancyR: number; // Limite inferior conservador de E(R_liq) usado no dimensionamento
  rawKellyFraction: number; // Fração de risco f* baseada no limite inferior
  quarterKellyFraction: number; // Fração de risco 0.25 * f* (limitada por maxKellyRiskPct)
  recommendedStakeUsd: number; // Convertido de fração de risco para stake (0 se não operar)
  maxSafeStakeUsd: number;
  shouldSkipTrade: boolean; // true se f <= 0 ou stake < $1.00 (não operar!)
  skipReason: string | null;
}

export interface StrategyOosValidationReport {
  strategy: OmniV10ExecutableStrategy;
  oosTrades: number;
  oosWinRate: number;
  oosProfitFactor: number | null;
  oosProfitFactorLabel: string;
  oosExpectancyR: number;
  oosTStat: number;
  oosMaxDrawdownR: number;
  oosNetR: number;
  bootstrapLowerCiR: number;
  rawBlockBootstrapLowerCiR: number;
  deflatedSharpeProb: number;
  holdoutTrades: number;
  holdoutExpectancyR: number;
  holdoutLowerCiR: number;
  passedDeepValidation: boolean;
  blockReason: string | null;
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
  oosWinRate: number; // 0..100 (vitória = pnl > 0)
  /** null quando não houve perdas na amostra (nunca inventa 3.5). */
  oosProfitFactor: number | null;
  oosProfitFactorLabel: string;
  oosExpectancyR: number; // E(R_liq) fora da amostra
  /** Estatística t dos retornos líquidos OOS (renomeado de oosSharpe na Fase 1.6). */
  oosTStat: number;
  oosMaxDrawdownR: number;
  oosNetR: number;
  /** Limite inferior do bootstrap por blocos (corrigido por múltiplos testes). */
  bootstrapLowerCiR: number;
  /** Limite inferior sem correção de múltiplos testes (95% unilateral). */
  rawBlockBootstrapLowerCiR: number;
  deflatedSharpeProb: number; // 0..1
  walkForwardFolds: number;
  holdoutTrades: number;
  holdoutExpectancyR: number;
  holdoutLowerCiR: number;
  passedDeepValidation: boolean;
  compositeScore: number; // 0..100
  verdict: OmniV10HunterVerdict;
  /** Fase D: classificação estatística estrita em 3 estados honestos. */
  hunterStatus?: OmniV10HunterStatus;
  /** Fase B: timeframe exato analisado. */
  timeframe?: OmniV10Timeframe;
  /** Fase D: quantidade de velas e intervalo real entregue pela Deriv. */
  deliveredCandles?: number;
  deliveredFromTs?: number | null;
  deliveredToTs?: number | null;
  deliveredSpanDays?: number;
  /** Fase D: total de hipóteses (ativos × timeframes × estratégias × perfis) na correção Holm/DSR. */
  totalHypothesesTested?: number;
  /** Fase C: origem do spread usado no backtest/Caçador (p75 medido ou estimado). */
  spreadSource?: 'MEASURED_P75' | 'ESTIMATED';
  effectiveSpreadBps?: number;
  recommendedStrategy: OmniV10ExecutableStrategy | 'WAIT';
  /** Avaliação OOS + Holdout isolada por estratégia (sem usar o regime da última vela). */
  strategyReports?: Record<OmniV10ExecutableStrategy, StrategyOosValidationReport>;
  /** Estratégias aprovadas individualmente nos próprios trades OOS + Holdout. */
  approvedStrategies?: OmniV10ExecutableStrategy[];
  recommendedMultiplier: number;
  blockReason: string | null;
  /** Contagem estruturada de bloqueios durante o backtest OOS + Holdout (por categoria e motivo). */
  backtestBlocks?: BacktestBlockDiagnostics;
  /** Disponibilidade real no catálogo Deriv via active_symbols + contracts_for. */
  catalogStatus?: HunterCatalogAvailability;
  /** Status de abertura de mercado retornado por active_symbols / contracts_for. */
  exchangeIsOpen?: boolean;
  /** Indica se contracts_for confirmou contratos MULTUP/MULTDOWN para este ativo. */
  hasMultiplierContracts?: boolean;
  /** Multiplicadores confirmados via contracts_for para este ativo. */
  discoveredMultipliers?: number[];
  dataSource: OmniV10DataSource;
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
  /** Risco real planejado em USD incluindo comissão (denominador de R_liq). */
  plannedRiskUsd: number;
  commissionUsd: number;
  /** Razão (comissão + spread + slippage ida/volta) / distância do stop. Bloqueia se > 0.10. */
  costToStopRatio: number;
  /** Desvio percentual causado por clamp de stop da corretora (recusa se > 5%). */
  clampDriftPct: number;
  /** Modo de dimensionamento efetivo da entrada (COLETA em Paper/Demo sem amostra suficiente, KELLY ou FIXED_STAKE). */
  sizingMode?: OmniV10SizingMode;
  timeframe?: OmniV10Timeframe;
  reason: string;
  blockedBy: string | null;
}

export interface OmniV10Position {
  id: string;
  contractId: number | null;
  symbol: string;
  side: OmniV10Side;
  mode: OmniV10ExecutionMode;
  dataSource: OmniV10DataSource;
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  currentPrice: number;
  stopLossPrice: number;
  initialStopLossPrice: number;
  takeProfitPrice: number;
  stopLossUsd: number;
  takeProfitUsd: number;
  /** Perda planejada total em USD (stop + comissão), base de R_liq. */
  plannedRiskUsd: number;
  commissionUsd: number;
  slippageBps: number;
  openedAt: number;
  floatingPnlUsd: number;
  /** R líquido atual: floatingPnlUsd / plannedRiskUsd. */
  rMultiple: number;
  maxFavorableR: number;
  maxAdverseR: number;
  breakEvenArmed: boolean;
  trailingUpdates: number;
  /** Informa explicitamente se o trailing está em limit_order na corretora ou via sell local confirmado. */
  brokerStopMode?: 'BROKER_LIMIT' | 'LOCAL_TRAILING_SELL';
  /** Em Demo/Real: aguarda confirmação de venda (`is_sold` / `sell`) pela corretora antes de encerrar. */
  pendingClose?: boolean;
  regimeAtEntry: OmniV10Regime;
  strategyAtEntry: OmniV10StrategyTag;
  hurstAtEntry: number;
  entropyAtEntry: number;
  kalmanSlopeAtEntry: number;
  paramVersionId?: string;
  ledgerRecordId?: string;
  sizingMode?: OmniV10SizingMode;
  timeframe?: OmniV10Timeframe;
  /** ATR medido no timeframe próprio da posição no momento da abertura (fallback determinístico para BE/Trailing). */
  entryAtr?: number;
}

export interface OmniV10ClosedTrade {
  id: string;
  contractId: number | null;
  symbol: string;
  side: OmniV10Side;
  mode: OmniV10ExecutionMode;
  dataSource: OmniV10DataSource;
  stakeUsd: number;
  multiplier: number;
  entryPrice: number;
  exitPrice: number;
  openedAt: number;
  closedAt: number;
  pnlUsd: number;
  plannedRiskUsd?: number;
  commissionUsd: number;
  slippageBps: number;
  /** R líquido: pnlUsd / plannedRiskUsd (inclui comissão e slippage). */
  rMultiple: number;
  grossRMultiple?: number;
  costR?: number;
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
  paramVersionId?: string;
  ledgerRecordId?: string;
  sizingMode?: OmniV10SizingMode;
  timeframe?: OmniV10Timeframe;
}

export interface OmniV10RiskConfig {
  /** Banca operacional ativa em USD ($10–$100 padrão micro-conta). */
  bankrollUsd: number;
  stakeMode: OmniV10StakeMode;
  /** Stake fixo em USD (mínimo $1.00 na Deriv). */
  fixedStakeUsd: number;
  /** Percentual máximo de risco por trade no modo Kelly Bayesiano (%). */
  maxKellyRiskPct: number;
  /** Fase A: número mínimo de trades no trio (versão, ativo, estratégia) antes de o Kelly assumir (padrão 30). */
  collectionMinTrades: number;
  /** Multiplicador manual ou 0 para seleção automática segura por ATR. */
  multiplierOverride: number;
  /** Máximo de contratos simultâneos abertos. */
  maxConcurrentPositions: number;
  /** Limite global de risco aberto total em USD somando todas as posições abertas e em voo (0/indefinido usa dailyMaxLossUsd). */
  maxTotalOpenRiskUsd?: number;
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
  /** Fricção realista de slippage (bps) no modo Paper Ao Vivo (aplicada na entrada e na saída). */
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
  /** null quando não há perdas na amostra. */
  profitFactor: number | null;
  profitFactorLabel: string;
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

// ==================== FASE 0.6: TRAVAS DE RISCO PERSISTENTES POR CONTA E DIA UTC ====================

export interface PersistedRiskLockState {
  accountKey: string;
  utcDay: string; // YYYY-MM-DD (UTC)
  realizedDailyPnlUsd: number;
  sessionPeakPnlUsd: number;
  hwmFloorUsd: number | null;
  hardLockReason: string | null;
  consecutiveLosses: number;
  cooldownUntil: number | null;
  updatedAt: number;
}

// ==================== FASE 2: APRENDIZADO ADAPTATIVO, VERSIONAMENTO & GATE DEMO→REAL ====================

export interface OmniV10SignalLedgerRecord {
  id: string;
  timestamp: number;
  symbol: string;
  mode: OmniV10ExecutionMode;
  dataSource: OmniV10DataSource;
  paramVersionId: string;
  action: OmniV10SignalDecision['action'];
  blockedBy: string | null;
  strategy: OmniV10StrategyTag;
  regime: OmniV10Regime;
  hurstExponent: number;
  returnEntropy: number;
  kaufmanEr: number;
  kalmanSlopeNormalized: number;
  costToStopRatio: number;
  plannedRiskUsd: number;
  /** Preenchido após encerramento quando o sinal resultou em operação. */
  outcomePnlUsd?: number;
  outcomeNetR?: number;
  closeReason?: OmniV10ClosedTrade['closeReason'];
  sizingMode?: OmniV10SizingMode;
  timeframe?: OmniV10Timeframe;
}

export interface OmniV10StrategyParamsSnapshot {
  // Parâmetros de risco e dimensionamento
  bankrollUsd: number;
  stakeMode: OmniV10StakeMode;
  fixedStakeUsd: number;
  maxKellyRiskPct: number;
  collectionMinTrades?: number;
  multiplierOverride: number;
  maxConcurrentPositions: number;
  dailyMaxLossUsd: number;
  dailyProfitTargetUsd: number;
  hwmProfitLockEnabled: boolean;
  hwmLockMinProfitUsd: number;
  consecutiveLossLimit: number;
  cooldownMinutes: number;
  paperSlippageBps: number;
  // Parâmetros de estratégia
  erTrendThreshold: number;
  erRangeThreshold: number;
  entropyMaxThreshold: number;
  maxSpreadToAtrRatio: number;
  atrStopMult: number;
  atrTakeProfitMult: number;
  trailingAtrMult: number;
  breakEvenTriggerR: number;
}

export interface OmniV10DemoTrioBucket {
  symbol: string;
  strategy: OmniV10ExecutableStrategy;
  timeframe?: OmniV10Timeframe;
  tradesCount: number;
  netRSeries: number[];
  lowerCiR: number;
  lastTradeAt: number;
}

export interface OmniV10ParamVersion {
  versionId: string;
  label: string;
  createdAt: number;
  source: 'DEFAULT' | 'SHADOW_PROMOTION' | 'MANUAL_EDIT' | 'ROLLBACK';
  params: OmniV10StrategyParamsSnapshot;
  status: 'CANDIDATE' | 'CHAMPION' | 'DEMOTED' | 'REVERTED';
  parentVersionId: string | null;
  /** Resumo da validação OOS+Holdout para esta versão exata de parâmetros. */
  oosValidated: boolean;
  oosSymbol: string | null;
  oosStrategy: OmniV10StrategyTag | null;
  oosTimeframe?: OmniV10Timeframe | null;
  oosTrades: number;
  oosLowerCiR: number;
  holdoutLowerCiR: number;
  /** Contagem e desempenho real em DERIV_API_DEMO para o trio/quádrupla validado ativo (compatibilidade). */
  demoTradesCount: number;
  demoNetRSeries: number[];
  demoLowerCiR: number;
  /** Contagem e série R líquido em DERIV_API_DEMO segregadas por (ativo, estratégia, timeframe) nesta versão. */
  demoBuckets?: Record<string, OmniV10DemoTrioBucket>;
  note?: string;
}

export interface AdaptiveGovernanceState {
  championVersionId: string;
  championStatus: 'ACTIVE' | 'DEMOTED_NO_TRADE';
  cusumScore: number;
  cusumThreshold: number;
  cusumTriggered: boolean;
  demotionReason: string | null;
  realModeEligible: boolean;
  realModeGateReason: string;
  demoTradesRequired: number;
  demoTradesCompleted: number;
  versions: OmniV10ParamVersion[];
}

// ==================== FASE B/C/E: MATRIZ DE TIMEFRAME, CUSTOS REAIS E DIAGNÓSTICO ====================

export interface TimeframeCostRow {
  timeframe: OmniV10Timeframe;
  granularitySec: number;
  candlesCount: number;
  atrPct: number;
  stopPct: number;
  costToStopRatio: number;
  exceedsCostLimit: boolean;
  recommendedMultiplier: number | null;
  multiplierCoherent: boolean;
  spreadSource: 'MEASURED_P75' | 'ESTIMATED';
  effectiveSpreadBps: number;
}

export interface RealSpreadStats {
  symbol: string;
  samplesCount: number;
  medianBps: number;
  p75Bps: number;
  minBps: number;
  maxBps: number;
  lastBps: number;
  updatedAt: number;
}

export interface RealCommissionStats {
  symbol: string;
  samplesCount: number;
  estimatedCommissionBps: number;
  measuredMedianBps: number;
  measuredMeanBps: number;
  diffBps: number;
  lastCommissionUsd: number;
  lastEstimatedUsd: number;
  diffUsd: number;
  updatedAt: number;
}

export interface AssetRealCostProfile {
  symbol: string;
  spread: RealSpreadStats | null;
  commission: RealCommissionStats | null;
  effectiveSpreadBps: number;
  spreadSource: 'MEASURED_P75' | 'ESTIMATED';
  effectiveCommissionBps: number;
  commissionSource: 'MEASURED_DERIV' | 'ESTIMATED';
  warning: string | null;
}

export interface RealCostStore {
  spreadsBySymbol: Record<string, { samples: number[]; updatedAt: number }>;
  commissionsBySymbol: Record<
    string,
    {
      bpsSamples: number[];
      estimatedBps: number;
      lastCommissionUsd: number;
      lastEstimatedUsd: number;
      updatedAt: number;
    }
  >;
}

export interface OmniV10MeasuredConstraint {
  category: OmniV10BlockCategory;
  label: string;
  measuredValue: number | null;
  limitValue: number | null;
  unit: string;
  comparisonText: string;
  isBlocking: boolean;
}

export interface WhyNotTradedNormalizedReason {
  key: string;
  label: string;
  category: OmniV10BlockCategory;
  count: number;
  pct: number;
  sampleRawReason: string;
  affectedPairs: string[];
}

export interface WhyNotTradedMultiTfConflictEvent {
  timestamp: number;
  symbol: string;
  blockedTimeframe: OmniV10Timeframe;
  reason: string;
  strategy: OmniV10StrategyTag;
}

export interface WhyNotTradedAssetTimeframeRow {
  key: string;
  symbol: string;
  timeframe: OmniV10Timeframe;
  totalEvaluations?: number;
  totalBlocked: number;
  totalExecuted: number;
  executionRatePct?: number;
  byFilter: Record<OmniV10BlockCategory, number>;
  topBlocker: OmniV10BlockCategory | null;
  latestDetail: string | null;
  avgCostToStopRatio?: number | null;
  maxCostToStopRatio?: number | null;
  avgHurst?: number | null;
  avgKaufmanEr?: number | null;
  avgEntropy?: number | null;
  sameAssetConflictCount?: number;
  openRiskCapCount?: number;
}

export interface WhyNotTradedTimeframeRow {
  timeframe: OmniV10Timeframe;
  totalEvaluations: number;
  totalBlocked: number;
  totalExecuted: number;
  executionRatePct: number;
  topBlocker: OmniV10BlockCategory | null;
  costBlockedCount: number;
  sameAssetConflictCount: number;
}

export interface WhyNotTradedSummary {
  totalEvaluations: number;
  totalExecuted: number;
  totalBlocked: number;
  byFilter: Record<
    OmniV10BlockCategory,
    {
      label: string;
      count: number;
      pct: number;
      lastMeasuredVsLimit: string | null;
    }
  >;
  byAssetAndTimeframe: WhyNotTradedAssetTimeframeRow[];
  /** Agrupamento consolidado por timeframe (M1, M5, M15, H1, H4) para estudo. */
  byTimeframe?: WhyNotTradedTimeframeRow[];
  /** Motivos normalizados (sem variação numérica ruidosa) ordenados por frequência. */
  normalizedReasons?: WhyNotTradedNormalizedReason[];
  /** Conflitos multi-timeframe no mesmo ativo (2º TF bloqueado enquanto 1º já entrou). */
  multiTfConflicts?: {
    count: number;
    events: WhyNotTradedMultiTfConflictEvent[];
  };
  /** Bloqueios por teto global de risco aberto total (USD) e limite global de posições. */
  openRiskLimitBlocksCount?: number;
  positionLimitBlocksCount?: number;
}

export interface BacktestBlockReasonCount {
  reason: string;
  category: OmniV10BlockCategory;
  count: number;
}

export interface BacktestBlockDiagnostics {
  totalEvaluatedBars: number;
  totalBlockedBars: number;
  totalOpenedTrades: number;
  /** Barras pertencentes ao regime da outra estratégia (não são bloqueios da estratégia avaliada). */
  otherStrategyRegimeBars?: number;
  byCategory: Record<OmniV10BlockCategory, number>;
  topReasons: BacktestBlockReasonCount[];
}

// ==================== MODO PILOTO REAL (PERSISTENTE, NÃO ZERA POR DIA/RECARGA/PRESET/VERSÃO) ====================

export interface RealPilotConfig {
  /** Stake do Piloto Real em USD (padrão US$ 1, mínimo US$ 1). */
  stakeUsd: number;
  /** Máximo de posições simultâneas no Piloto Real (padrão 1, mínimo 1). */
  maxConcurrentPositions: number;
}

export interface RealPilotDemoExecutionError {
  timestamp: number;
  symbol: string;
  stage: 'QUOTE' | 'BUY' | 'SELL' | 'CONTRACT';
  message: string;
}

export interface PersistedRealPilotState {
  schemaVersion: 1;
  /** Total de trades já executados no Piloto Real (teto fixo: 30; nunca zera). */
  pilotTradesCount: number;
  /** PnL líquido acumulado no Piloto Real em USD (nunca zera). */
  pilotCumulativeNetPnlUsd: number;
  /** Perda líquida acumulada no Piloto Real em USD = max(0, -pilotCumulativeNetPnlUsd) (teto fixo: US$ 10; nunca zera). */
  pilotCumulativeLossUsd: number;
  /** Soma bruta de trades perdedores no Piloto Real (informativo; nunca zera). */
  pilotGrossLossUsd: number;
  /** IDs de trades do Piloto Real já contabilizados (idempotência). */
  recordedPilotTradeIds: string[];
  /** Risco reservado por contrato comprado e ainda sem fechamento registrado (contractId -> US$). */
  pendingPilotRiskByContract?: Record<string, number>;
  /** Contratos já liquidados (impede que a mescla de armazenamento ressuscite reservas). */
  settledPilotContractIds?: number[];
  /** Trades AUTOMÁTICOS em DERIV_API_DEMO concluídos sem erro de execução desde o último erro (meta: 30). */
  demoAutoCleanTradesCount: number;
  /** Total acumulado de erros de execução em ordens automáticas Demo (nunca zera). */
  demoAutoExecutionErrorsCount: number;
  /** Último erro de execução em ordem automática Demo. */
  lastDemoAutoExecutionError: RealPilotDemoExecutionError | null;
  /** IDs de trades automáticos Demo já contabilizados (idempotência). */
  recordedDemoAutoTradeIds: string[];
  /** Configuração do Piloto Real escolhida pelo usuário (stake padrão $1, 1 posição). */
  config: RealPilotConfig;
  updatedAt: number;
}

export interface RealPilotGateStatus {
  /** true quando completou 30 trades automáticos em Demo sem erro de execução e os tetos do piloto não foram atingidos. */
  eligibleToConfirm: boolean;
  /** true quando o teto de 30 trades OU o teto de US$ 10 de perda acumulada do Piloto Real foi atingido. */
  pilotExhausted: boolean;
  demoAutoCleanTradesCount: number;
  demoAutoTradesRequired: number;
  demoAutoExecutionErrorsCount: number;
  lastDemoAutoExecutionError: RealPilotDemoExecutionError | null;
  pilotTradesCount: number;
  pilotMaxTrades: number;
  pilotTradesRemaining: number;
  pilotCumulativeLossUsd: number;
  pilotMaxCumulativeLossUsd: number;
  pilotRemainingLossBudgetUsd: number;
  reason: string;
}

// ==================== RADAR SIMULTÂNEO (TOP 8 REAL/PILOTO · ATÉ 16 VAGAS MULTI-TF PAPER/DEMO) ====================

export interface OmniV10RadarSlotSpec {
  symbol: string;
  timeframe: OmniV10Timeframe;
}

export type RadarSlotReadiness =
  | 'SYNCING'
  | 'SIGNAL_READY'
  | 'SIGNAL_OBSERVE_ONLY'
  | 'ARMED_WATCHING'
  | 'BLOCKED_COST_OR_CLAMP'
  | 'BLOCKED_NOISE'
  | 'ERROR';

export interface OmniV10RadarSlotState {
  /** Chave única do par (ativo, timeframe): `${symbol}::${timeframe}`. */
  slotKey?: string;
  symbol: string;
  label: string;
  shortLabel: string;
  assetClass: OmniV10AssetClass;
  timeframe: OmniV10Timeframe;
  status: RadarSlotReadiness;
  dataSource: OmniV10DataSource | null;
  closedCandlesCount: number;
  lastBarTimestamp: number | null;
  lastClosedBarTimestamp?: number | null;
  lastPrice: number | null;
  lastUpdatedAt: number | null;
  /** ATR atual medido nas velas fechadas deste timeframe específico. */
  atr?: number | null;
  /** Quantidade de trades acumulados na amostra própria deste par (versão, ativo, estratégia, timeframe). */
  trioSampleCount?: number;
  regime: OmniV10Regime;
  regimeLabel: string;
  recommendedStrategy: OmniV10StrategyTag | 'WAIT';
  hurstExponent: number;
  returnEntropy: number;
  kaufmanEr: number;
  estimatedCostToStopPct: number | null;
  effectiveSpreadBps: number;
  spreadSource: 'MEASURED_P75' | 'ESTIMATED';
  approvedForExecution: boolean;
  hunterStatus: OmniV10HunterStatus | null;
  hunterScore: number | null;
  pendingAction: 'BUY_MULTUP' | 'BUY_MULTDOWN' | 'HOLD';
  /** Origem da última avaliação: snapshot histórico (não executa retroativo) ou fechamento de vela ao vivo. */
  signalOrigin?: 'HISTORY' | 'LIVE_CLOSE';
  /** Indica se a lista real de multiplicadores (contracts_for) da Deriv já foi carregada para este ativo. */
  liveMultipliersLoaded?: boolean;
  /** Lista real de multiplicadores retornada por contracts_for para este ativo. */
  liveMultipliers?: number[];
  /** Indica quando este slot foi retido por conflito com outro timeframe já aberto no mesmo ativo. */
  blockedBySameAssetConflict?: boolean;
  statusReason: string;
  lastAutoExecResult: string | null;
  decision: OmniV10SignalDecision | null;
}

