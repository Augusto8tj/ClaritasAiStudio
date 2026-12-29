/**
 * Apex Omni-Desk v10 — Motor Puro do Radar Simultâneo Top 8
 *
 * Responsabilidades:
 * 1. Selecionar até 8 ativos elegíveis (MULTUP/MULTDOWN, mercado aberto) com diversificação por classe.
 * 2. Avaliar cada slot isoladamente com o MESMO pipeline quantitativo (telemetria, custos reais, filtro <=10%, clamp <=5%, Kelly/Coleta).
 * 3. Aplicar trava atômica global de execução orquestrada (limite global de posições, in-flight mutex, anti-correlação por classe,
 *    deduplicação por barra, cooldown por ativo e todos os gates de Demo / Piloto Real / Real).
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
  OmniV10RadarSlotState,
  OmniV10RiskConfig,
  OmniV10Timeframe,
  PersistedRealPilotState,
  RadarSlotReadiness,
  RealCostStore,
} from '@/types/omni-desk-v10';

export const MAX_RADAR_WATCHLIST_SLOTS = 8;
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
    symbol: baseSpec.symbol,
    label: baseSpec.label,
    shortLabel: baseSpec.shortLabel,
    assetClass: baseSpec.assetClass,
    timeframe,
    status: 'SYNCING',
    dataSource: null,
    closedCandlesCount: 0,
    lastBarTimestamp: null,
    lastPrice: null,
    lastUpdatedAt: null,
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
    statusReason: `Carregando histórico ${timeframe} via WebSocket Deriv...`,
    lastAutoExecResult: null,
    decision: null,
  };
}

/**
 * Avalia um slot isolado do Radar Top 8 usando exatamente o mesmo motor quantitativo,
 * custos reais p75, filtro de custo <= 10%, clamp de stop <= 5% e gates do motor principal.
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
    symbol: effectiveSpec.symbol,
    label: effectiveSpec.label,
    shortLabel: effectiveSpec.shortLabel,
    assetClass: effectiveSpec.assetClass,
    timeframe,
    status,
    dataSource,
    closedCandlesCount: enriched.length,
    lastBarTimestamp: latestBar.timestamp,
    lastPrice: refPrice,
    lastUpdatedAt: Date.now(),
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
    statusReason,
    lastAutoExecResult: previousAutoExecResult,
    decision,
  };
}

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
  /** Símbolos com envio de ordem já em andamento (mutex síncrono contra corrida em fechamento H1/H4 simultâneo). */
  inFlightSymbols: ReadonlySet<string>;
  /** Mapa de símbolo -> classe dos ativos em voo para garantir trava anti-correlação atômica. */
  inFlightAssetClasses?: ReadonlyMap<string, OmniV10AssetClass>;
  orderInFlight: boolean;
  /** true quando uma compra anterior terminou em timeout/resposta desconhecida e aguarda conferência de portfolio na Deriv. */
  pendingPortfolioVerification?: boolean;
  lastExecutedBarKeyBySymbol: ReadonlyMap<string, string>;
  lastCloseAtBySymbol: ReadonlyMap<string, number>;
  maxPositionsPerAssetClass?: number;
  nowMs?: number;
}

export interface RadarExecutionGuardResult {
  allowed: boolean;
  reason: string | null;
  barKey: string;
}

/**
 * Trava atômica global para execução orquestrada do Radar Top 8.
 * Garante que fechamentos simultâneos de 8 ativos em H1/H4 nunca violem:
 * - limite global de posições (nem no Piloto Real),
 * - anti-correlação por classe de ativo,
 * - deduplicação de barra entre gráfico principal e Radar,
 * - cooldown por ativo,
 * - perda diária incluindo risco aberto,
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
    inFlightAssetClasses,
    orderInFlight,
    pendingPortfolioVerification = false,
    lastExecutedBarKeyBySymbol,
    lastCloseAtBySymbol,
    maxPositionsPerAssetClass = DEFAULT_RADAR_MAX_OPEN_PER_CLASS,
    nowMs = Date.now(),
  } = input;

  const barKey = `${slot.timeframe}:${barTimestamp}`;

  if (pendingPortfolioVerification) {
    return {
      allowed: false,
      reason: 'Aguardando conferência do portfólio Deriv após compra com resposta desconhecida (timeout)',
      barKey,
    };
  }
  if (!engineArmed) {
    return { allowed: false, reason: 'Motor principal desarmado', barKey };
  }
  if (!radarAutoExecute) {
    return { allowed: false, reason: 'Execução orquestrada do Radar em modo apenas monitoramento', barKey };
  }
  if (hardLock) {
    return { allowed: false, reason: `Trava diária ativa: ${hardLock}`, barKey };
  }
  if (governance.championStatus !== 'ACTIVE') {
    return { allowed: false, reason: 'Campeão rebaixado pelo CUSUM (NÃO OPERAR)', barKey };
  }
  if (slot.dataSource !== 'DERIV_WS') {
    return { allowed: false, reason: 'Feed não confirmado em DERIV_WS — execução bloqueada', barKey };
  }
  if (!slot.decision || slot.decision.action === 'HOLD') {
    return { allowed: false, reason: slot.statusReason || 'Sem gatilho confirmado', barKey };
  }
  if (slot.decision.costToStopRatio > MAX_ALLOWED_COST_TO_STOP_RATIO) {
    return {
      allowed: false,
      reason: `Filtro de custo ativo: cost_R ${(slot.decision.costToStopRatio * 100).toFixed(1)}% > 10.0%`,
      barKey,
    };
  }
  if (orderInFlight || inFlightSymbols.has(slot.symbol)) {
    return { allowed: false, reason: 'Outra ordem já está em envio — aguardando confirmação', barKey };
  }
  if (lastExecutedBarKeyBySymbol.get(slot.symbol) === barKey) {
    return { allowed: false, reason: `Barra ${barKey} já processada para ${slot.symbol}`, barKey };
  }
  if (openPositions.some((p) => p.symbol === slot.symbol)) {
    return { allowed: false, reason: `Já existe posição aberta em ${slot.symbol}`, barKey };
  }

  const effectiveMaxConcurrent =
    executionMode === 'DERIV_API_REAL_PILOT'
      ? REAL_PILOT_FIXED_MAX_POSITIONS
      : riskConfig.maxConcurrentPositions;

  const totalEffectiveOpen = openPositions.length + inFlightSymbols.size;
  if (totalEffectiveOpen >= effectiveMaxConcurrent) {
    return {
      allowed: false,
      reason: `Limite global de posições atingido (${totalEffectiveOpen}/${effectiveMaxConcurrent})`,
      barKey,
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
        reason: `Anti-correlação ativa: já existe ${sameClassCount} posição na classe ${slot.assetClass}`,
        barKey,
      };
    }
  }

  const lastCloseAt = lastCloseAtBySymbol.get(slot.symbol) ?? 0;
  const minCooldownMs = getMinPostCloseCooldownMs(slot.timeframe);
  if (lastCloseAt > 0 && nowMs - lastCloseAt < minCooldownMs) {
    const remSec = Math.ceil((minCooldownMs - (nowMs - lastCloseAt)) / 1000);
    return {
      allowed: false,
      reason: `Cooldown pós-fechamento ativo em ${slot.symbol} (${remSec}s restantes)`,
      barKey,
    };
  }

  const dailyExposure = evaluateDailyRiskWithOpenExposure({
    realizedDailyPnlUsd,
    openPositions,
    proposedNewRiskUsd: slot.decision.plannedRiskUsd,
    dailyMaxLossUsd: riskConfig.dailyMaxLossUsd,
  });
  if (dailyExposure.exceedsDailyLimit) {
    return {
      allowed: false,
      reason: `Risco diário excedido (-$${dailyExposure.totalPotentialLossUsd.toFixed(2)} > -$${riskConfig.dailyMaxLossUsd.toFixed(2)})`,
      barKey,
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
      reason: gateCheck.reason ?? 'Bloqueado pelo Gate de Execução',
      barKey,
    };
  }

  return { allowed: true, reason: null, barKey };
}

export interface DemoRadarProtectionStepResult {
  updatedPosition: OmniV10Position;
  stopLossMoved: boolean;
  protectionEvent: string | null;
  brokerStopUpdateUsd: number | null;
  brokerStopNotice: string | null;
  shouldTriggerLocalSell: boolean;
  localSellReason: 'BREAK_EVEN' | 'TRAILING_STOP' | null;
}

/**
 * Avalia Break-Even e Trailing ATR para uma posição DERIV_API_DEMO a partir do tick
 * do feed do Radar do respectivo ativo.
 * - Preserva o P&L real reportado pela corretora (`proposal_open_contract`) e nunca fecha localmente.
 * - Se o novo stop ainda estiver em zona de perda, retorna `brokerStopUpdateUsd` para `contract_update`.
 * - Se o stop já estiver no lucro (Break-Even / Trailing), ativa `LOCAL_PROFIT_TRAIL` e retorna
 *   `shouldTriggerLocalSell = true` quando o tick romper o piso protegido (para `sellMultiplierContract`).
 * - NÃO altera posições de conta Real (`DERIV_API_REAL`) nem Piloto Real (`DERIV_API_REAL_PILOT`).
 */
export function evaluateDemoPositionProtectionFromRadarTick(params: {
  position: OmniV10Position;
  radarPrice: number;
  estimatedSpreadBps: number;
  atr: number;
  config: OmniV10RiskConfig;
}): DemoRadarProtectionStepResult {
  const { position, radarPrice, estimatedSpreadBps, atr, config } = params;

  // Garante estritamente que conta Real e Piloto Real nunca sejam alterados por esta rotina
  if (position.mode !== 'DERIV_API_DEMO' || !Number.isFinite(radarPrice) || radarPrice <= 0) {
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
  const safeAtr = Math.max(
    Number.isFinite(atr) && atr > 0 ? atr : 0,
    Math.abs(position.entryPrice - position.initialStopLossPrice) / Math.max(config.atrStopMult, 0.5),
    radarPrice * 1e-5
  );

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
  };
}
