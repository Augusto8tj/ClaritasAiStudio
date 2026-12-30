/**
 * Apex Omni-Desk v10 — Motor Puro do Radar Simultâneo
 * (Top 8 em Real/Piloto · Radar Multi-Timeframe até 16 vagas somente em Paper e Demo)
 *
 * Responsabilidades:
 * 1. Em Real / Piloto Real: mantém exatamente o comportamento original (Top 8 single-TF,
 *    anti-correlação 1/classe, Piloto fixo em 1 pos / $1 / 30 trades / $10 perda, filtro <= 10%).
 * 2. Em Paper e Demo (Multi-Timeframe): cada vaga é um par (ativo, timeframe) entre M5, M15, H1 e H4,
 *    com velas, indicadores, fechamento e amostra próprios (máx. 16 vagas).
 * 3. No mesmo ativo, no máximo 1 posição por vez: se dois timeframes derem sinal, só o primeiro entra
 *    e o segundo é bloqueado e registrado com motivo explícito de conflito multi-TF.
 * 4. Limite global de posições simultâneas E limite global de risco aberto total (USD), somando todas as
 *    posições abertas + ordens em voo + nova ordem proposta (sem jamais relaxar o limite diário nem o filtro <= 10%).
 * 5. Trailing e Break-Even usam o ATR do timeframe próprio da posição (nunca de outro timeframe).
 */

import {
  computeBayesianKellySnapshot,
  computeBrokerStopLossUsdFromPrice,
  computeNetRMultiple,
  computeOmniV10Telemetry,
  DERIV_MIN_MULTIPLIER_STAKE_USD,
  enrichOmniV10Candles,
  evaluateOmniV10Signal,
  evaluatePositionProtection,
  getMinPostCloseCooldownMs,
  MAX_ALLOWED_COST_TO_STOP_RATIO,
  OMNI_V10_ASSET_UNIVERSE,
  resolveOmniV10AssetSpec,
  selectOptimalMultiplier,
} from '@/engines/omni-v10-quant-engine';
import {
  getTrioSampleForSizing,
  validateOrderExecutionGate,
} from '@/engines/omni-v10-governance';
import { resolveEffectiveAssetSpecWithRealCosts } from '@/engines/omni-v10-real-costs';
import {
  REAL_PILOT_FIXED_MAX_POSITIONS,
  REAL_PILOT_FIXED_STAKE_USD,
} from '@/engines/omni-v10-real-pilot';
import { evaluateDailyRiskWithOpenExposure } from '@/engines/omni-v10-risk-persistence';
import { hasValidLiveMultipliers } from '@/services/omni-v10-deriv-bridge';
import type {
  AdaptiveGovernanceState,
  DerivActiveSymbolItem,
  HunterAssetScanResult,
  OmniV10AssetClass,
  OmniV10Candle,
  OmniV10ClosedTrade,
  OmniV10DataSource,
  OmniV10ExecutionMode,
  OmniV10Position,
  OmniV10RadarSlotSpec,
  OmniV10RadarSlotState,
  OmniV10RiskConfig,
  OmniV10Timeframe,
  PersistedRealPilotState,
  RadarSlotReadiness,
  RealCostStore,
} from '@/types/omni-desk-v10';

export const MAX_RADAR_WATCHLIST_SLOTS = 8;
export const MAX_RADAR_MULTI_TF_SLOTS = 16;
export const RADAR_MULTI_TF_ALLOWED_TIMEFRAMES: readonly OmniV10Timeframe[] = [
  'M5',
  'M15',
  'H1',
  'H4',
] as const;
export const DEFAULT_RADAR_MULTI_TF_TIMEFRAMES: readonly OmniV10Timeframe[] = [
  'M15',
  'H1',
] as const;
export const DEFAULT_RADAR_MAX_PER_CLASS_PASS1 = 3;
export const DEFAULT_RADAR_MAX_OPEN_PER_CLASS = 1;

const DEFAULT_RADAR_SYMBOLS_FALLBACK: string[] = [
  'cryBTCUSD',
  'frxXAUUSD',
  'frxEURUSD',
  'frxGBPUSD',
  'frxUSDJPY',
  '1HZ50V',
  '1HZ100V',
  'R_75',
];

/** Chave determinística de cada vaga do Radar: `${symbol}::${timeframe}`. */
export function buildRadarSlotKey(symbol: string, timeframe: OmniV10Timeframe): string {
  return `${symbol}::${timeframe}`;
}

export function parseRadarSlotKey(
  slotKey: string
): OmniV10RadarSlotSpec | null {
  const idx = slotKey.lastIndexOf('::');
  if (idx <= 0) return null;
  const symbol = slotKey.slice(0, idx).trim();
  const tf = slotKey.slice(idx + 2).trim() as OmniV10Timeframe;
  if (!symbol) return null;
  if (tf !== 'M1' && tf !== 'M5' && tf !== 'M15' && tf !== 'H1' && tf !== 'H4') {
    return null;
  }
  return { symbol, timeframe: tf };
}

/** Radar Multi-Timeframe (até 16 vagas simultâneas M5/M15/H1/H4) é estritamente restrito a Paper e Demo. */
export function isMultiTimeframeRadarAllowed(mode: OmniV10ExecutionMode): boolean {
  return mode === 'DERIV_LIVE_PAPER' || mode === 'DERIV_API_DEMO';
}

export function sanitizeMultiTfTimeframes(
  timeframes: ReadonlyArray<OmniV10Timeframe>
): OmniV10Timeframe[] {
  const allowed = new Set<OmniV10Timeframe>(RADAR_MULTI_TF_ALLOWED_TIMEFRAMES);
  const filtered = RADAR_MULTI_TF_ALLOWED_TIMEFRAMES.filter(
    (tf) => allowed.has(tf) && timeframes.includes(tf)
  );
  return filtered.length > 0 ? filtered : [...DEFAULT_RADAR_MULTI_TF_TIMEFRAMES];
}

function computeHunterPromiseScore(row: HunterAssetScanResult): number {
  let score = 0;
  if (row.passedDeepValidation) score += 10_000;
  const costBlocks = row.backtestBlocks?.byCategory.CUSTO ?? 0;
  const clampBlocks = row.backtestBlocks?.byCategory.STOP_CLAMP ?? 0;
  if (costBlocks === 0 && clampBlocks === 0) score += 1_500;
  else if (costBlocks === 0) score += 600;
  score += row.compositeScore * 10;
  if (row.oosTrades > 0) {
    score += Math.min(200, row.oosTrades) * 2;
    score += row.oosExpectancyR * 500;
  }
  score -= Math.min(50, row.effectiveSpreadBps ?? 10) * 5;
  return score;
}

/**
 * Seleciona até `maxSlots` (padrão 8) ativos mais promissores e elegíveis com MULTUP/MULTDOWN,
 * priorizando ativos aprovados e com menor atrito de custo/clamp, aplicando diversificação por classe
 * na primeira passada para evitar concentração em ativos altamente correlacionados.
 */
export function selectTopPromisingRadarAssets(params: {
  hunterResults: ReadonlyArray<HunterAssetScanResult>;
  maxSlots?: number;
  maxPerClassFirstPass?: number;
}): string[] {
  const {
    hunterResults,
    maxSlots = MAX_RADAR_WATCHLIST_SLOTS,
    maxPerClassFirstPass = DEFAULT_RADAR_MAX_PER_CLASS_PASS1,
  } = params;

  const cap = Math.max(1, Math.min(MAX_RADAR_WATCHLIST_SLOTS, maxSlots));

  const eligible = hunterResults.filter((r) => {
    if (r.catalogStatus === 'MARKET_CLOSED' || r.catalogStatus === 'NO_MULTIPLIER') {
      return false;
    }
    if (r.hasMultiplierContracts === false) {
      return false;
    }
    return true;
  });

  if (eligible.length === 0) {
    const validDefaults = DEFAULT_RADAR_SYMBOLS_FALLBACK.filter((sym) =>
      OMNI_V10_ASSET_UNIVERSE.some((a) => a.symbol === sym)
    );
    return validDefaults.slice(0, cap);
  }

  // Deduplica por símbolo mantendo o melhor resultado (caso existam múltiplos TFs)
  const bestBySymbol = new Map<string, HunterAssetScanResult>();
  for (const row of eligible) {
    const prev = bestBySymbol.get(row.symbol);
    if (!prev || computeHunterPromiseScore(row) > computeHunterPromiseScore(prev)) {
      bestBySymbol.set(row.symbol, row);
    }
  }

  const ranked = Array.from(bestBySymbol.values()).sort(
    (a, b) => computeHunterPromiseScore(b) - computeHunterPromiseScore(a)
  );

  const selected: string[] = [];
  const selectedSet = new Set<string>();
  const classCounts = new Map<OmniV10AssetClass, number>();

  // Passada 1: diversificação entre classes (máx `maxPerClassFirstPass` por classe)
  for (const row of ranked) {
    if (selected.length >= cap) break;
    const count = classCounts.get(row.assetClass) ?? 0;
    if (count >= maxPerClassFirstPass) continue;
    selected.push(row.symbol);
    selectedSet.add(row.symbol);
    classCounts.set(row.assetClass, count + 1);
  }

  // Passada 2: completa vagas restantes até `cap` caso o usuário tenha filtrado uma única classe
  for (const row of ranked) {
    if (selected.length >= cap) break;
    if (selectedSet.has(row.symbol)) continue;
    selected.push(row.symbol);
    selectedSet.add(row.symbol);
  }

  return selected;
}

/**
 * Monta até 16 vagas multi-timeframe `(symbol, timeframe)` somente para Paper e Demo,
 * distribuindo os timeframes ativos (entre M5, M15, H1, H4) pelos ativos mais promissores e
 * respeitando a deduplicação exata de pares `(ativo, timeframe)`.
 */
export function selectMultiTimeframeRadarSlots(params: {
  hunterResults: ReadonlyArray<HunterAssetScanResult>;
  timeframes: ReadonlyArray<OmniV10Timeframe>;
  preferredSymbols?: ReadonlyArray<string>;
  maxSlots?: number;
  maxPerClassFirstPass?: number;
}): OmniV10RadarSlotSpec[] {
  const {
    hunterResults,
    timeframes,
    preferredSymbols,
    maxSlots = MAX_RADAR_MULTI_TF_SLOTS,
    maxPerClassFirstPass = DEFAULT_RADAR_MAX_PER_CLASS_PASS1,
  } = params;

  const cap = Math.max(1, Math.min(MAX_RADAR_MULTI_TF_SLOTS, Math.floor(maxSlots)));
  const cleanTfs = sanitizeMultiTfTimeframes(timeframes);

  const desiredSymbolsCount = Math.max(1, Math.ceil(cap / cleanTfs.length));
  let baseSymbols: string[];

  if (preferredSymbols && preferredSymbols.length > 0) {
    baseSymbols = Array.from(new Set(preferredSymbols.filter(Boolean))).slice(
      0,
      Math.min(MAX_RADAR_MULTI_TF_SLOTS, desiredSymbolsCount)
    );
  } else {
    // Reusa ranking do Caçador com diversificação por classe, podendo estender acima de 8 se só 1 TF estiver ativo
    const top8 = selectTopPromisingRadarAssets({
      hunterResults,
      maxSlots: Math.min(MAX_RADAR_WATCHLIST_SLOTS, desiredSymbolsCount),
      maxPerClassFirstPass,
    });
    if (desiredSymbolsCount > top8.length) {
      const extraEligible = hunterResults
        .filter(
          (r) =>
            r.catalogStatus !== 'MARKET_CLOSED' &&
            r.catalogStatus !== 'NO_MULTIPLIER' &&
            r.hasMultiplierContracts !== false &&
            !top8.includes(r.symbol)
        )
        .sort((a, b) => computeHunterPromiseScore(b) - computeHunterPromiseScore(a))
        .map((r) => r.symbol);
      const fallbackExtra = OMNI_V10_ASSET_UNIVERSE.map((a) => a.symbol).filter(
        (s) => !top8.includes(s)
      );
      baseSymbols = Array.from(new Set([...top8, ...extraEligible, ...fallbackExtra])).slice(
        0,
        desiredSymbolsCount
      );
    } else {
      baseSymbols = top8;
    }
  }

  // Distribui por ativo × timeframe (ordem limpa: por ativo, mantendo todos os TFs daquele ativo agrupados)
  const slots: OmniV10RadarSlotSpec[] = [];
  const seen = new Set<string>();
  for (const symbol of baseSymbols) {
    for (const timeframe of cleanTfs) {
      if (slots.length >= cap) break;
      const key = buildRadarSlotKey(symbol, timeframe);
      if (seen.has(key)) continue;
      seen.add(key);
      slots.push({ symbol, timeframe });
    }
    if (slots.length >= cap) break;
  }

  return slots;
}

/** Calcula o risco aberto total em USD somando todas as posições abertas e ordens em voo. */
export function computeTotalOpenRiskUsd(
  openPositions: ReadonlyArray<OmniV10Position>,
  inFlightRiskBySymbol?: ReadonlyMap<string, number>
): {
  openPositionsRiskUsd: number;
  inFlightRiskUsd: number;
  totalOpenRiskUsd: number;
} {
  let openPositionsRiskUsd = 0;
  for (const pos of openPositions) {
    const risk =
      Number.isFinite(pos.plannedRiskUsd) && pos.plannedRiskUsd > 0
        ? pos.plannedRiskUsd
        : Number.isFinite(pos.stopLossUsd) && pos.stopLossUsd > 0
        ? pos.stopLossUsd
        : Math.max(0, pos.stakeUsd);
    openPositionsRiskUsd += risk;
  }

  let inFlightRiskUsd = 0;
  if (inFlightRiskBySymbol) {
    for (const risk of inFlightRiskBySymbol.values()) {
      if (Number.isFinite(risk) && risk > 0) {
        inFlightRiskUsd += risk;
      }
    }
  }

  return {
    openPositionsRiskUsd: Number(openPositionsRiskUsd.toFixed(4)),
    inFlightRiskUsd: Number(inFlightRiskUsd.toFixed(4)),
    totalOpenRiskUsd: Number((openPositionsRiskUsd + inFlightRiskUsd).toFixed(4)),
  };
}

/** Resolve o teto efetivo de risco aberto total em USD (usa `maxTotalOpenRiskUsd` se configurado > 0; senão `dailyMaxLossUsd`). */
export function resolveEffectiveMaxOpenRiskUsd(config: OmniV10RiskConfig): number {
  if (
    typeof config.maxTotalOpenRiskUsd === 'number' &&
    Number.isFinite(config.maxTotalOpenRiskUsd) &&
    config.maxTotalOpenRiskUsd > 0
  ) {
    return config.maxTotalOpenRiskUsd;
  }
  return Math.max(0, config.dailyMaxLossUsd);
}

/**
 * Resolve o ATR estritamente do timeframe da posição para Break-Even e Trailing Stop.
 * NUNCA usa o ATR de outro timeframe (ex.: gráfico em M5 para posição aberta em H1).
 */
export function resolvePositionTimeframeAtr(params: {
  position: OmniV10Position;
  atrBySlotKey?: ReadonlyMap<string, number>;
  chartSymbol?: string;
  chartTimeframe?: OmniV10Timeframe;
  chartAtr?: number | null;
  config: OmniV10RiskConfig;
  referencePrice: number;
}): {
  atr: number;
  source:
    | 'POSITION_TF_RADAR_SLOT'
    | 'POSITION_TF_CHART'
    | 'POSITION_ENTRY_ATR'
    | 'INITIAL_STOP_DERIVED';
} {
  const { position, atrBySlotKey, chartSymbol, chartTimeframe, chartAtr, config, referencePrice } =
    params;

  const posTf = position.timeframe;
  if (posTf && atrBySlotKey) {
    const slotAtr = atrBySlotKey.get(buildRadarSlotKey(position.symbol, posTf));
    if (typeof slotAtr === 'number' && Number.isFinite(slotAtr) && slotAtr > 0) {
      return { atr: slotAtr, source: 'POSITION_TF_RADAR_SLOT' };
    }
  }

  if (
    posTf &&
    chartSymbol === position.symbol &&
    chartTimeframe === posTf &&
    typeof chartAtr === 'number' &&
    Number.isFinite(chartAtr) &&
    chartAtr > 0
  ) {
    return { atr: chartAtr, source: 'POSITION_TF_CHART' };
  }

  if (typeof position.entryAtr === 'number' && Number.isFinite(position.entryAtr) && position.entryAtr > 0) {
    return { atr: position.entryAtr, source: 'POSITION_ENTRY_ATR' };
  }

  const derived = Math.max(
    Math.abs(position.entryPrice - position.initialStopLossPrice) / Math.max(config.atrStopMult, 0.5),
    Math.max(referencePrice, position.entryPrice, 1e-5) * 1e-5
  );
  return { atr: derived, source: 'INITIAL_STOP_DERIVED' };
}

export function createSyncingRadarSlot(params: {
  symbol: string;
  timeframe: OmniV10Timeframe;
  catalogItem?: DerivActiveSymbolItem;
  liveMultipliers?: number[];
  realCostStore: RealCostStore;
  hunterMatch?: HunterAssetScanResult;
}): OmniV10RadarSlotState {
  const { symbol, timeframe, catalogItem, liveMultipliers, realCostStore, hunterMatch } = params;
  const baseSpec = resolveOmniV10AssetSpec(symbol, catalogItem, liveMultipliers);
  const resolved = resolveEffectiveAssetSpecWithRealCosts(baseSpec, realCostStore);
  return {
    slotKey: buildRadarSlotKey(baseSpec.symbol, timeframe),
    symbol: baseSpec.symbol,
    label: baseSpec.label,
    shortLabel: baseSpec.shortLabel,
    assetClass: baseSpec.assetClass,
    timeframe,
    status: 'SYNCING',
    dataSource: null,
    closedCandlesCount: 0,
    lastBarTimestamp: null,
    lastClosedBarTimestamp: null,
    lastPrice: null,
    lastUpdatedAt: null,
    atr: null,
    trioSampleCount: 0,
    regime: 'RANDOM_WALK_NOISE',
    regimeLabel: 'Sincronizando velas...',
    recommendedStrategy: 'WAIT',
    hurstExponent: 0.5,
    returnEntropy: 0.5,
    kaufmanEr: 0,
    estimatedCostToStopPct: null,
    effectiveSpreadBps: resolved.costProfile.effectiveSpreadBps,
    spreadSource: resolved.costProfile.spreadSource,
    approvedForExecution: hunterMatch?.passedDeepValidation ?? false,
    hunterStatus: hunterMatch?.hunterStatus ?? null,
    hunterScore: hunterMatch ? hunterMatch.compositeScore : null,
    pendingAction: 'HOLD',
    blockedBySameAssetConflict: false,
    statusReason: `Carregando histórico ${timeframe} via WebSocket Deriv...`,
    liveMultipliersLoaded: hasValidLiveMultipliers(liveMultipliers),
    liveMultipliers: hasValidLiveMultipliers(liveMultipliers)
      ? [...liveMultipliers!].sort((a, b) => a - b)
      : undefined,
    lastAutoExecResult: null,
    decision: null,
  };
}

/**
 * Avalia um slot isolado `(symbol, timeframe)` do Radar usando exatamente o mesmo motor quantitativo,
 * custos reais p75, filtro de custo <= 10%, clamp de stop <= 5%, amostra própria do quarteto e gates do motor principal.
 */
export function evaluateRadarSlotSnapshot(params: {
  symbol: string;
  timeframe: OmniV10Timeframe;
  closedCandles: OmniV10Candle[];
  latestPrice?: number | null;
  dataSource: OmniV10DataSource;
  catalogItem?: DerivActiveSymbolItem;
  liveMultipliers?: number[];
  riskConfig: OmniV10RiskConfig;
  realCostStore: RealCostStore;
  governance: AdaptiveGovernanceState;
  closedTrades: OmniV10ClosedTrade[];
  accountBalanceUsd: number;
  executionMode: OmniV10ExecutionMode;
  realModeConfirmed: boolean;
  realPilotState: PersistedRealPilotState;
  realPilotConfirmed: boolean;
  openPositions: OmniV10Position[];
  hunterMatch?: HunterAssetScanResult;
  previousAutoExecResult?: string | null;
}): OmniV10RadarSlotState {
  const {
    symbol,
    timeframe,
    closedCandles,
    latestPrice,
    dataSource,
    catalogItem,
    liveMultipliers,
    riskConfig,
    realCostStore,
    governance,
    closedTrades,
    accountBalanceUsd,
    executionMode,
    realModeConfirmed,
    realPilotState,
    realPilotConfirmed,
    openPositions,
    hunterMatch,
    previousAutoExecResult = null,
  } = params;

  const baseSpec = resolveOmniV10AssetSpec(symbol, catalogItem, liveMultipliers);
  const resolvedCosts = resolveEffectiveAssetSpecWithRealCosts(baseSpec, realCostStore);
  const effectiveSpec = resolvedCosts.specWithRealCosts;
  const slotKey = buildRadarSlotKey(effectiveSpec.symbol, timeframe);

  if (closedCandles.length < 22) {
    return {
      ...createSyncingRadarSlot({
        symbol,
        timeframe,
        catalogItem,
        liveMultipliers,
        realCostStore,
        hunterMatch,
      }),
      dataSource,
      closedCandlesCount: closedCandles.length,
      lastPrice: latestPrice ?? closedCandles[closedCandles.length - 1]?.close ?? null,
      lastUpdatedAt: Date.now(),
      statusReason: `Aguardando histórico mínimo (${closedCandles.length}/22 velas ${timeframe})`,
      lastAutoExecResult: previousAutoExecResult,
    };
  }

  const enriched = enrichOmniV10Candles(closedCandles, 14, 20, 1.8, timeframe);
  const latestBar = enriched[enriched.length - 1];
  const refPrice =
    typeof latestPrice === 'number' && Number.isFinite(latestPrice) && latestPrice > 0
      ? latestPrice
      : latestBar.close;

  const telemetry = computeOmniV10Telemetry(enriched, [], effectiveSpec, riskConfig);

  // Estima custo/stop mesmo antes de disparar sinal para visibilidade imediata no card
  const stopDistPts = Math.max(latestBar.atr * riskConfig.atrStopMult, refPrice * 1e-6);
  const stopPct = stopDistPts / Math.max(refPrice, 1e-8);
  const estMult = selectOptimalMultiplier(
    effectiveSpec,
    refPrice,
    stopDistPts,
    riskConfig.multiplierOverride
  );
  const spreadPct = effectiveSpec.estimatedSpreadBps / 10000;
  const commPct = effectiveSpec.estimatedCommissionBps / 10000;
  const roundTripSlippagePct =
    executionMode === 'DERIV_LIVE_PAPER' ? (2 * riskConfig.paperSlippageBps) / 10000 : 0;
  const estimatedCostToStopPct = Number(
    (((spreadPct + commPct + roundTripSlippagePct) / Math.max(stopPct, 1e-8)) * 100).toFixed(1)
  );

  const activeChamp =
    governance.versions.find((v) => v.versionId === governance.championVersionId) ??
    governance.versions[0];
  const trioSample = getTrioSampleForSizing({
    executionMode,
    version: activeChamp,
    closedTrades,
    symbol: effectiveSpec.symbol,
    strategy: telemetry.recommendedStrategy,
    timeframe,
  });
  const kelly = computeBayesianKellySnapshot(closedTrades, accountBalanceUsd, riskConfig, {
    multiplier: estMult,
    stopPct,
    commissionPct: commPct,
    netRSeriesOverride: trioSample.trioNetRSeries,
  });

  const isPilotMode = executionMode === 'DERIV_API_REAL_PILOT';
  const effectiveCfg: OmniV10RiskConfig = isPilotMode
    ? {
        ...riskConfig,
        stakeMode: 'FIXED_STAKE',
        fixedStakeUsd: REAL_PILOT_FIXED_STAKE_USD,
        maxConcurrentPositions: REAL_PILOT_FIXED_MAX_POSITIONS,
      }
    : riskConfig;

  const halfSpread = refPrice * (effectiveSpec.estimatedSpreadBps / 20000);
  const decision = evaluateOmniV10Signal({
    candles: enriched,
    telemetry,
    spec: effectiveSpec,
    config: effectiveCfg,
    kelly,
    currentBid: refPrice - halfSpread,
    currentAsk: refPrice + halfSpread,
    executionMode,
    trioSampleCount: trioSample.sampleCount,
    minDerivStakeUsd: DERIV_MIN_MULTIPLIER_STAKE_USD,
    timeframe,
  });

  const gateCheck = validateOrderExecutionGate({
    mode: executionMode,
    symbol: effectiveSpec.symbol,
    strategy:
      decision.action !== 'HOLD'
        ? decision.strategy
        : telemetry.recommendedStrategy !== 'WAIT'
        ? telemetry.recommendedStrategy
        : 'TREND_KALMAN_BREAKOUT',
    timeframe,
    governance,
    realModeConfirmed,
    sizingMode: decision.sizingMode,
    realPilotState,
    realPilotConfirmed,
    openPositions,
    proposedStakeUsd: decision.stakeUsd > 0 ? decision.stakeUsd : effectiveCfg.fixedStakeUsd,
    proposedNewRiskUsd: decision.plannedRiskUsd > 0 ? decision.plannedRiskUsd : effectiveCfg.fixedStakeUsd,
    dataSource,
  });

  let status: RadarSlotReadiness = 'BLOCKED_NOISE';
  let statusReason = decision.blockedBy ?? decision.reason ?? telemetry.vetoReason ?? 'Monitorando';

  const sameAssetOtherTfOpen = openPositions.find(
    (p) => p.symbol === effectiveSpec.symbol && p.timeframe && p.timeframe !== timeframe
  );

  if (decision.action !== 'HOLD') {
    if (gateCheck.allowed) {
      status = 'SIGNAL_READY';
      statusReason = `${decision.action === 'BUY_MULTUP' ? 'ALTA (MULTUP)' : 'BAIXA (MULTDOWN)'} confirmado · cost_R ${(decision.costToStopRatio * 100).toFixed(1)}%`;
    } else {
      status = 'SIGNAL_OBSERVE_ONLY';
      statusReason = `Sinal ${decision.action === 'BUY_MULTUP' ? 'MULTUP' : 'MULTDOWN'} (observação): ${gateCheck.reason ?? 'gate do modo atual bloqueado'}`;
    }
  } else {
    const lowerReason = statusReason.toLowerCase();
    const costExceeded =
      lowerReason.includes('custo') ||
      lowerReason.includes('cost_r') ||
      lowerReason.includes('spread') ||
      lowerReason.includes('clamp') ||
      lowerReason.includes('multiplicador') ||
      lowerReason.includes('stop planejado') ||
      estimatedCostToStopPct > MAX_ALLOWED_COST_TO_STOP_RATIO * 100;

    if (costExceeded) {
      status = 'BLOCKED_COST_OR_CLAMP';
      if (
        !lowerReason.includes('custo') &&
        !lowerReason.includes('clamp') &&
        !lowerReason.includes('spread')
      ) {
        statusReason = `Custo estimado ${estimatedCostToStopPct.toFixed(1)}% > 10% do stop em ${timeframe}`;
      }
    } else if (telemetry.recommendedStrategy !== 'WAIT') {
      status = 'ARMED_WATCHING';
    } else {
      status = 'BLOCKED_NOISE';
    }
  }

  return {
    slotKey,
    symbol: effectiveSpec.symbol,
    label: effectiveSpec.label,
    shortLabel: effectiveSpec.shortLabel,
    assetClass: effectiveSpec.assetClass,
    timeframe,
    status,
    dataSource,
    closedCandlesCount: enriched.length,
    lastBarTimestamp: latestBar.timestamp,
    lastClosedBarTimestamp: latestBar.timestamp,
    lastPrice: refPrice,
    lastUpdatedAt: Date.now(),
    atr: Number.isFinite(latestBar.atr) && latestBar.atr > 0 ? latestBar.atr : null,
    trioSampleCount: trioSample.sampleCount,
    regime: telemetry.regime,
    regimeLabel: telemetry.regimeLabel,
    recommendedStrategy: telemetry.recommendedStrategy,
    hurstExponent: telemetry.hurstExponent,
    returnEntropy: telemetry.returnEntropy,
    kaufmanEr: telemetry.kaufmanEr,
    estimatedCostToStopPct,
    effectiveSpreadBps: resolvedCosts.costProfile.effectiveSpreadBps,
    spreadSource: resolvedCosts.costProfile.spreadSource,
    approvedForExecution: gateCheck.allowed,
    hunterStatus: hunterMatch?.hunterStatus ?? null,
    hunterScore: hunterMatch ? hunterMatch.compositeScore : null,
    pendingAction: decision.action,
    blockedBySameAssetConflict: Boolean(sameAssetOtherTfOpen),
    liveMultipliersLoaded: hasValidLiveMultipliers(liveMultipliers),
    liveMultipliers: hasValidLiveMultipliers(liveMultipliers) ? [...liveMultipliers] : undefined,
    statusReason,
    lastAutoExecResult: previousAutoExecResult,
    decision,
  };
}

export type RadarGuardBlockCode =
  | 'PORTFOLIO_VERIFICATION_PENDING'
  | 'ENGINE_DISARMED'
  | 'AUTO_EXECUTE_OFF'
  | 'HARD_LOCK'
  | 'CUSUM_DEMOTED'
  | 'FEED_NOT_DERIV_WS'
  | 'MISSING_LIVE_MULTIPLIERS'
  | 'NO_SIGNAL'
  | 'COST_LIMIT'
  | 'SAME_ASSET_MULTI_TF_CONFLICT'
  | 'SAME_ASSET_ALREADY_OPEN'
  | 'ORDER_IN_FLIGHT'
  | 'BAR_ALREADY_PROCESSED'
  | 'GLOBAL_POSITION_LIMIT'
  | 'ANTI_CORRELATION'
  | 'COOLDOWN'
  | 'TOTAL_OPEN_RISK_LIMIT'
  | 'DAILY_RISK_LIMIT'
  | 'EXECUTION_GATE';

export interface RadarExecutionGuardInput {
  slot: OmniV10RadarSlotState;
  barTimestamp: number;
  engineArmed: boolean;
  radarAutoExecute: boolean;
  hardLock: string | null;
  executionMode: OmniV10ExecutionMode;
  riskConfig: OmniV10RiskConfig;
  governance: AdaptiveGovernanceState;
  realModeConfirmed: boolean;
  realPilotState: PersistedRealPilotState;
  realPilotConfirmed: boolean;
  realizedDailyPnlUsd: number;
  openPositions: OmniV10Position[];
  /** Símbolos com envio de ordem já em andamento (mutex síncrono contra corrida em fechamento simultâneo). */
  inFlightSymbols: ReadonlySet<string>;
  /** Timeframe da ordem em voo por símbolo para auditar conflito multi-TF no mesmo ativo. */
  inFlightTimeframeBySymbol?: ReadonlyMap<string, OmniV10Timeframe>;
  /** Risco planejado (USD) das ordens em voo por símbolo para somar no risco aberto total. */
  inFlightRiskBySymbol?: ReadonlyMap<string, number>;
  /** Mapa de símbolo -> classe dos ativos em voo para garantir trava anti-correlação atômica. */
  inFlightAssetClasses?: ReadonlyMap<string, OmniV10AssetClass>;
  orderInFlight: boolean;
  /** true quando uma compra anterior terminou em timeout/resposta desconhecida e aguarda conferência de portfolio na Deriv. */
  pendingPortfolioVerification?: boolean;
  /** Lista real de multiplicadores (`contracts_for`) carregada por símbolo; sem a lista real, não operar. */
  liveMultipliersBySymbol?: Readonly<Record<string, readonly number[] | undefined>>;
  /** Deduplicação por símbolo (legado single-TF) e/ou por vaga `${symbol}::${timeframe}` (multi-TF). */
  lastExecutedBarKeyBySymbol: ReadonlyMap<string, string>;
  lastExecutedBarKeyBySlot?: ReadonlyMap<string, string>;
  lastCloseAtBySymbol: ReadonlyMap<string, number>;
  maxPositionsPerAssetClass?: number;
  nowMs?: number;
}

export interface RadarExecutionGuardResult {
  allowed: boolean;
  reason: string | null;
  barKey: string;
  slotKey: string;
  blockCode?: RadarGuardBlockCode;
}

/**
 * Trava atômica global para execução orquestrada do Radar (Top 8 Real/Piloto e até 16 vagas Multi-TF Paper/Demo).
 * Garante que fechamentos simultâneos nunca violem:
 * - 1 posição por ativo (se 2 timeframes derem sinal no mesmo ativo, só o primeiro entra e o 2º é bloqueado),
 * - limite global de posições (nem no Piloto Real),
 * - limite global de risco aberto total em USD somando todas as posições abertas e em voo,
 * - anti-correlação por classe de ativo (preservada em Conta Real),
 * - deduplicação de barra isolada por `(ativo, timeframe)`,
 * - cooldown por ativo,
 * - perda diária incluindo risco aberto,
 * - filtro de custo <= 10% do stop,
 * - nem qualquer gate de Demo / Piloto Real / Real.
 */
export function evaluateRadarExecutionGuard(
  input: RadarExecutionGuardInput
): RadarExecutionGuardResult {
  const {
    slot,
    barTimestamp,
    engineArmed,
    radarAutoExecute,
    hardLock,
    executionMode,
    riskConfig,
    governance,
    realModeConfirmed,
    realPilotState,
    realPilotConfirmed,
    realizedDailyPnlUsd,
    openPositions,
    inFlightSymbols,
    inFlightTimeframeBySymbol,
    inFlightRiskBySymbol,
    inFlightAssetClasses,
    orderInFlight,
    pendingPortfolioVerification = false,
    liveMultipliersBySymbol,
    lastExecutedBarKeyBySymbol,
    lastExecutedBarKeyBySlot,
    lastCloseAtBySymbol,
    maxPositionsPerAssetClass = DEFAULT_RADAR_MAX_OPEN_PER_CLASS,
    nowMs = Date.now(),
  } = input;

  const slotKey = slot.slotKey ?? buildRadarSlotKey(slot.symbol, slot.timeframe);
  const barKey = `${slot.timeframe}:${barTimestamp}`;

  if (pendingPortfolioVerification) {
    return {
      allowed: false,
      blockCode: 'PORTFOLIO_VERIFICATION_PENDING',
      reason: 'Aguardando conferência do portfólio Deriv após compra com resposta desconhecida (timeout)',
      barKey,
      slotKey,
    };
  }
  if (!engineArmed) {
    return {
      allowed: false,
      blockCode: 'ENGINE_DISARMED',
      reason: 'Motor principal desarmado',
      barKey,
      slotKey,
    };
  }
  if (!radarAutoExecute) {
    return {
      allowed: false,
      blockCode: 'AUTO_EXECUTE_OFF',
      reason: 'Execução orquestrada do Radar em modo apenas monitoramento',
      barKey,
      slotKey,
    };
  }
  if (hardLock) {
    return {
      allowed: false,
      blockCode: 'HARD_LOCK',
      reason: `Trava diária ativa: ${hardLock}`,
      barKey,
      slotKey,
    };
  }
  if (governance.championStatus !== 'ACTIVE') {
    return {
      allowed: false,
      blockCode: 'CUSUM_DEMOTED',
      reason: 'Campeão rebaixado pelo CUSUM (NÃO OPERAR)',
      barKey,
      slotKey,
    };
  }
  if (slot.dataSource !== 'DERIV_WS') {
    return {
      allowed: false,
      blockCode: 'FEED_NOT_DERIV_WS',
      reason: 'Feed não confirmado em DERIV_WS — execução bloqueada',
      barKey,
      slotKey,
    };
  }
  const realMultipliersForSymbol = liveMultipliersBySymbol
    ? liveMultipliersBySymbol[slot.symbol]
    : slot.liveMultipliers;
  const requiresLiveMultipliersCheck =
    liveMultipliersBySymbol !== undefined || slot.liveMultipliersLoaded === false;
  if (requiresLiveMultipliersCheck && !hasValidLiveMultipliers(realMultipliersForSymbol)) {
    return {
      allowed: false,
      blockCode: 'MISSING_LIVE_MULTIPLIERS',
      reason: `Multiplicadores reais (contracts_for) de ${slot.symbol} ainda não carregados — não operar sem a lista real da Deriv.`,
      barKey,
      slotKey,
    };
  }
  if (!slot.decision || slot.decision.action === 'HOLD') {
    return {
      allowed: false,
      blockCode: 'NO_SIGNAL',
      reason: slot.statusReason || 'Sem gatilho confirmado',
      barKey,
      slotKey,
    };
  }
  if (
    hasValidLiveMultipliers(realMultipliersForSymbol) &&
    !realMultipliersForSymbol!.includes(slot.decision.multiplier)
  ) {
    return {
      allowed: false,
      blockCode: 'MISSING_LIVE_MULTIPLIERS',
      reason: `Multiplicador x${slot.decision.multiplier} fora da lista real contracts_for de ${slot.symbol} ([${realMultipliersForSymbol!.join(', ')}]) — aguarde reavaliação.`,
      barKey,
      slotKey,
    };
  }
  if (slot.decision.costToStopRatio > MAX_ALLOWED_COST_TO_STOP_RATIO) {
    return {
      allowed: false,
      blockCode: 'COST_LIMIT',
      reason: `Filtro de custo ativo: cost_R ${(slot.decision.costToStopRatio * 100).toFixed(1)}% > 10.0%`,
      barKey,
      slotKey,
    };
  }

  // Regra 3: No mesmo ativo, 1 posição por vez (in-flight ou já aberta em qualquer timeframe)
  if (inFlightSymbols.has(slot.symbol)) {
    const inFlightTf = inFlightTimeframeBySymbol?.get(slot.symbol);
    if (inFlightTf && inFlightTf !== slot.timeframe) {
      return {
        allowed: false,
        blockCode: 'SAME_ASSET_MULTI_TF_CONFLICT',
        reason: `Conflito multi-timeframe em ${slot.symbol}: ordem ${inFlightTf} já em execução — sinal ${slot.timeframe} bloqueado (máx 1 posição/ativo)`,
        barKey,
        slotKey,
      };
    }
    return {
      allowed: false,
      blockCode: 'ORDER_IN_FLIGHT',
      reason: `Outra ordem já está em envio em ${slot.symbol} — aguardando confirmação`,
      barKey,
      slotKey,
    };
  }
  if (orderInFlight) {
    return {
      allowed: false,
      blockCode: 'ORDER_IN_FLIGHT',
      reason: 'Outra ordem já está em envio — aguardando confirmação',
      barKey,
      slotKey,
    };
  }

  const existingSameAsset = openPositions.find((p) => p.symbol === slot.symbol);
  if (existingSameAsset) {
    if (existingSameAsset.timeframe && existingSameAsset.timeframe !== slot.timeframe) {
      return {
        allowed: false,
        blockCode: 'SAME_ASSET_MULTI_TF_CONFLICT',
        reason: `Conflito multi-timeframe em ${slot.symbol}: posição já aberta em ${existingSameAsset.timeframe} — sinal ${slot.timeframe} bloqueado (máx 1 posição/ativo)`,
        barKey,
        slotKey,
      };
    }
    return {
      allowed: false,
      blockCode: 'SAME_ASSET_ALREADY_OPEN',
      reason: `Já existe posição aberta em ${slot.symbol}${existingSameAsset.timeframe ? ` (${existingSameAsset.timeframe})` : ''}`,
      barKey,
      slotKey,
    };
  }

  if (
    lastExecutedBarKeyBySlot?.get(slotKey) === barKey ||
    lastExecutedBarKeyBySymbol?.get(slot.symbol) === barKey
  ) {
    return {
      allowed: false,
      blockCode: 'BAR_ALREADY_PROCESSED',
      reason: `Barra ${barKey} já processada para ${slot.symbol}`,
      barKey,
      slotKey,
    };
  }

  const effectiveMaxConcurrent =
    executionMode === 'DERIV_API_REAL_PILOT'
      ? REAL_PILOT_FIXED_MAX_POSITIONS
      : riskConfig.maxConcurrentPositions;

  const totalEffectiveOpen = openPositions.length + inFlightSymbols.size;
  if (totalEffectiveOpen >= effectiveMaxConcurrent) {
    return {
      allowed: false,
      blockCode: 'GLOBAL_POSITION_LIMIT',
      reason: `Limite global de posições atingido (${totalEffectiveOpen}/${effectiveMaxConcurrent})`,
      barKey,
      slotKey,
    };
  }

  // Trava anti-correlação: máximo `maxPositionsPerAssetClass` posições simultâneas na mesma classe
  if (maxPositionsPerAssetClass > 0) {
    let sameClassCount = 0;
    for (const pos of openPositions) {
      const posSpec = resolveOmniV10AssetSpec(pos.symbol);
      if (posSpec.assetClass === slot.assetClass) sameClassCount += 1;
    }
    if (inFlightAssetClasses) {
      for (const [, cls] of inFlightAssetClasses.entries()) {
        if (cls === slot.assetClass) sameClassCount += 1;
      }
    }
    if (sameClassCount >= maxPositionsPerAssetClass) {
      return {
        allowed: false,
        blockCode: 'ANTI_CORRELATION',
        reason: `Anti-correlação ativa: já existe ${sameClassCount} posição na classe ${slot.assetClass}`,
        barKey,
        slotKey,
      };
    }
  }

  const lastCloseAt = lastCloseAtBySymbol.get(slot.symbol) ?? 0;
  const minCooldownMs = getMinPostCloseCooldownMs(slot.timeframe);
  if (lastCloseAt > 0 && nowMs - lastCloseAt < minCooldownMs) {
    const remSec = Math.ceil((minCooldownMs - (nowMs - lastCloseAt)) / 1000);
    return {
      allowed: false,
      blockCode: 'COOLDOWN',
      reason: `Cooldown pós-fechamento ativo em ${slot.symbol} (${remSec}s restantes)`,
      barKey,
      slotKey,
    };
  }

  // Regra 4: Limite global de risco aberto total em USD, somando todas as posições abertas + em voo + proposta
  const openRiskStats = computeTotalOpenRiskUsd(openPositions, inFlightRiskBySymbol);
  const projectedOpenRiskUsd = Number(
    (openRiskStats.totalOpenRiskUsd + slot.decision.plannedRiskUsd).toFixed(4)
  );
  if (
    typeof riskConfig.maxTotalOpenRiskUsd === 'number' &&
    Number.isFinite(riskConfig.maxTotalOpenRiskUsd) &&
    riskConfig.maxTotalOpenRiskUsd > 0 &&
    projectedOpenRiskUsd > riskConfig.maxTotalOpenRiskUsd + 1e-9
  ) {
    return {
      allowed: false,
      blockCode: 'TOTAL_OPEN_RISK_LIMIT',
      reason: `Limite de risco aberto total excedido ($${projectedOpenRiskUsd.toFixed(2)} > $${riskConfig.maxTotalOpenRiskUsd.toFixed(2)}; aberto $${openRiskStats.totalOpenRiskUsd.toFixed(2)} + nova $${slot.decision.plannedRiskUsd.toFixed(2)})`,
      barKey,
      slotKey,
    };
  }

  const dailyExposure = evaluateDailyRiskWithOpenExposure({
    realizedDailyPnlUsd,
    openPositions,
    proposedNewRiskUsd: slot.decision.plannedRiskUsd + openRiskStats.inFlightRiskUsd,
    dailyMaxLossUsd: riskConfig.dailyMaxLossUsd,
  });
  if (dailyExposure.exceedsDailyLimit) {
    return {
      allowed: false,
      blockCode: 'DAILY_RISK_LIMIT',
      reason: `Risco diário excedido (-$${dailyExposure.totalPotentialLossUsd.toFixed(2)} > -$${riskConfig.dailyMaxLossUsd.toFixed(2)})`,
      barKey,
      slotKey,
    };
  }

  const gateCheck = validateOrderExecutionGate({
    mode: executionMode,
    symbol: slot.symbol,
    strategy: slot.decision.strategy,
    timeframe: slot.timeframe,
    governance,
    realModeConfirmed,
    sizingMode: slot.decision.sizingMode,
    realPilotState,
    realPilotConfirmed,
    openPositions,
    proposedStakeUsd: slot.decision.stakeUsd,
    proposedNewRiskUsd: slot.decision.plannedRiskUsd,
    dataSource: slot.dataSource,
  });
  if (!gateCheck.allowed) {
    return {
      allowed: false,
      blockCode: 'EXECUTION_GATE',
      reason: gateCheck.reason ?? 'Bloqueado pelo Gate de Execução',
      barKey,
      slotKey,
    };
  }

  return { allowed: true, reason: null, barKey, slotKey };
}

export interface DemoRadarProtectionStepResult {
  updatedPosition: OmniV10Position;
  stopLossMoved: boolean;
  protectionEvent: string | null;
  brokerStopUpdateUsd: number | null;
  brokerStopNotice: string | null;
  shouldTriggerLocalSell: boolean;
  localSellReason: 'BREAK_EVEN' | 'TRAILING_STOP' | null;
  atrUsed?: number;
  atrSource?:
    | 'EXPLICIT_PARAM'
    | 'POSITION_TF_RADAR_SLOT'
    | 'POSITION_TF_CHART'
    | 'POSITION_ENTRY_ATR'
    | 'INITIAL_STOP_DERIVED';
}

/**
 * Regra 2: A proteção Demo do Radar NÃO deve rodar para o ativo atualmente focado no gráfico
 * (evita corrida entre o tick do gráfico e o tick do Radar e previne dois `sell` no mesmo contrato).
 */
export function shouldRunRadarDemoProtectionForSymbol(
  positionSymbol: string,
  chartSymbol?: string | null
): boolean {
  const cleanPos = positionSymbol.trim();
  const cleanChart = chartSymbol?.trim();
  if (!cleanPos) return false;
  if (cleanChart && cleanPos === cleanChart) return false;
  return true;
}

/**
 * Avalia Break-Even e Trailing ATR para uma posição DERIV_API_DEMO a partir do tick
 * do feed do Radar do respectivo ativo.
 * - Regra 2: NUNCA roda para o ativo focado no gráfico (`position.symbol === chartSymbol`), pois o
 *   loop do gráfico já gerencia a proteção desse ativo (evita duplo `sell`).
 * - Regra 5: Quando `atrBySlotKey` é fornecido, resolve estritamente o ATR do timeframe da posição (`position.timeframe`).
 * - Preserva o P&L real reportado pela corretora (`proposal_open_contract`) e nunca fecha localmente.
 * - Se o novo stop ainda estiver em zona de perda, retorna `brokerStopUpdateUsd` para `contract_update`.
 * - Se o stop já estiver no lucro (Break-Even / Trailing), ativa `LOCAL_TRAILING_SELL` e retorna
 *   `shouldTriggerLocalSell = true` quando o tick romper o piso protegido (para `sellMultiplierContract`).
 * - NÃO altera posições de conta Real (`DERIV_API_REAL`) nem Piloto Real (`DERIV_API_REAL_PILOT`).
 */
export function evaluateDemoPositionProtectionFromRadarTick(params: {
  position: OmniV10Position;
  radarPrice: number;
  estimatedSpreadBps: number;
  atr?: number;
  atrBySlotKey?: ReadonlyMap<string, number>;
  chartSymbol?: string;
  chartTimeframe?: OmniV10Timeframe;
  chartAtr?: number | null;
  config: OmniV10RiskConfig;
}): DemoRadarProtectionStepResult {
  const {
    position,
    radarPrice,
    estimatedSpreadBps,
    atr,
    atrBySlotKey,
    chartSymbol,
    chartTimeframe,
    chartAtr,
    config,
  } = params;

  // Garante estritamente que conta Real/Piloto Real e o ativo focado no gráfico nunca rodem proteção no Radar
  if (
    position.mode !== 'DERIV_API_DEMO' ||
    !shouldRunRadarDemoProtectionForSymbol(position.symbol, chartSymbol) ||
    !Number.isFinite(radarPrice) ||
    radarPrice <= 0
  ) {
    return {
      updatedPosition: position,
      stopLossMoved: false,
      protectionEvent: null,
      brokerStopUpdateUsd: null,
      brokerStopNotice: null,
      shouldTriggerLocalSell: false,
      localSellReason: null,
    };
  }

  const halfSpread = radarPrice * (Math.max(0, estimatedSpreadBps) / 20000);
  const markPrice = position.side === 'MULTUP' ? radarPrice - halfSpread : radarPrice + halfSpread;

  let safeAtr: number;
  let atrSource: DemoRadarProtectionStepResult['atrSource'] = 'EXPLICIT_PARAM';

  if (atrBySlotKey) {
    const resolved = resolvePositionTimeframeAtr({
      position,
      atrBySlotKey,
      chartSymbol,
      chartTimeframe,
      chartAtr,
      config,
      referencePrice: radarPrice,
    });
    safeAtr = resolved.atr;
    atrSource = resolved.source;
  } else {
    safeAtr = Math.max(
      typeof atr === 'number' && Number.isFinite(atr) && atr > 0 ? atr : 0,
      Math.abs(position.entryPrice - position.initialStopLossPrice) / Math.max(config.atrStopMult, 0.5),
      radarPrice * 1e-5
    );
  }

  const evalRes = evaluatePositionProtection({
    position,
    currentPrice: markPrice,
    atr: safeAtr,
    config,
  });

  // Em conta Demo preserva o P&L real reportado pela corretora até o próximo frame `proposal_open_contract`
  let nextPos: OmniV10Position = {
    ...evalRes.updatedPosition,
    floatingPnlUsd: position.floatingPnlUsd,
    rMultiple: computeNetRMultiple({
      pnlUsd: position.floatingPnlUsd,
      plannedRiskUsd: position.plannedRiskUsd,
    }),
  };

  let brokerStopUpdateUsd: number | null = null;
  let brokerStopNotice: string | null = null;

  if (evalRes.stopLossMoved && position.contractId) {
    const conv = computeBrokerStopLossUsdFromPrice({
      side: position.side,
      stakeUsd: position.stakeUsd,
      multiplier: position.multiplier,
      entryPrice: position.entryPrice,
      stopLossPrice: nextPos.stopLossPrice,
      commissionUsd: position.commissionUsd,
    });
    nextPos = { ...nextPos, brokerStopMode: conv.mode };
    if (conv.canUpdateBrokerStop && conv.stopLossUsd !== null) {
      brokerStopUpdateUsd = conv.stopLossUsd;
    } else {
      brokerStopNotice = conv.reason;
    }
  }

  let shouldTriggerLocalSell = false;
  let localSellReason: 'BREAK_EVEN' | 'TRAILING_STOP' | null = null;

  if (
    evalRes.shouldClose &&
    (evalRes.closeReason === 'BREAK_EVEN' || evalRes.closeReason === 'TRAILING_STOP') &&
    position.contractId &&
    !position.pendingClose
  ) {
    nextPos = { ...nextPos, pendingClose: true };
    shouldTriggerLocalSell = true;
    localSellReason = evalRes.closeReason;
  }

  return {
    updatedPosition: nextPos,
    stopLossMoved: evalRes.stopLossMoved,
    protectionEvent: evalRes.protectionEvent,
    brokerStopUpdateUsd,
    brokerStopNotice,
    shouldTriggerLocalSell,
    localSellReason,
    atrUsed: safeAtr,
    atrSource,
  };
}
