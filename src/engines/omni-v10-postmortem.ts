// /src/engines/omni-v10-postmortem.ts
// Construtor determinístico e completo do relatório Post-Mortem JSON do Apex Omni-Desk v10
// para auditoria de execução, resultado líquido por ativo e timeframe, estudo estatístico de custo/slippage,
// dados completos do "Por que não operei & Auditoria" e calibração futura.

import type {
  AdaptiveGovernanceState,
  AssetRealCostProfile,
  BayesianKellySnapshot,
  HunterAssetScanResult,
  OmniV10AccountState,
  OmniV10AssetSpec,
  OmniV10Candle,
  OmniV10ClosedTrade,
  OmniV10DataSource,
  OmniV10DecisionLog,
  OmniV10EquityPoint,
  OmniV10ExecutionMode,
  OmniV10MeasuredConstraint,
  OmniV10Position,
  OmniV10QuantTelemetry,
  OmniV10RadarSlotState,
  OmniV10RiskConfig,
  OmniV10ShadowVariant,
  OmniV10SignalLedgerRecord,
  OmniV10Timeframe,
  PersistedRealPilotState,
  RealPilotGateStatus,
  TimeframeCostRow,
  WhyNotTradedSummary,
} from '@/types/omni-desk-v10';
import type { RadarFeedSubscriptionStats } from '@/services/omni-v10-radar-feed';
import { formatProfitFactorLabel } from './omni-v10-quant-engine';
import { buildWhyNotTradedSummary } from './omni-v10-diagnostics';

export interface PostMortemGroupMetrics {
  trades: number;
  wins: number;
  losses?: number;
  winRate: number;
  netPnlUsd: number;
  grossWinUsd?: number;
  grossLossUsd?: number;
  totalCommissionUsd?: number;
  expectancyR: number;
  profitFactor: number | null;
  profitFactorLabel: string;
  avgCommissionUsd: number;
  avgCostR?: number | null;
  avgHoldDurationSec: number;
}

export interface PostMortemAssetTimeframeRow extends PostMortemGroupMetrics {
  key: string;
  symbol: string;
  timeframe: OmniV10Timeframe;
}

export interface PostMortemRadarSlotAuditRow {
  slotKey: string;
  symbol: string;
  timeframe: OmniV10Timeframe;
  status: OmniV10RadarSlotState['status'];
  closedCandlesCount: number;
  atr: number | null;
  trioSampleCount: number;
  estimatedCostToStopPct: number | null;
  effectiveSpreadBps: number;
  spreadSource: OmniV10RadarSlotState['spreadSource'];
  regime: OmniV10RadarSlotState['regime'];
  hurstExponent: number;
  kaufmanEr: number;
  returnEntropy: number;
  pendingAction: OmniV10RadarSlotState['pendingAction'];
  blockedBySameAssetConflict: boolean;
  statusReason: string;
  lastAutoExecResult: string | null;
}

export interface OmniV10AuditStudyReport {
  generatedAt: string;
  executionMode: OmniV10ExecutionMode;
  totalSignalLedgerRecords: number;
  totalAuditLogs: number;
  logLevelCounts: Record<OmniV10DecisionLog['level'], number>;
  liveConstraintsSnapshot: OmniV10MeasuredConstraint[];
  whyNotTraded: WhyNotTradedSummary;
  performanceByAssetAndTimeframe: PostMortemAssetTimeframeRow[];
  radarMultiTimeframe: {
    enabled: boolean;
    activeSlotsCount: number;
    subscriptionStats: RadarFeedSubscriptionStats | null;
    totalOpenRiskUsd: number;
    maxTotalOpenRiskUsd: number;
    slots: PostMortemRadarSlotAuditRow[];
  };
}

export interface OmniV10PostMortemReport {
  schemaVersion: 'omni-v10-postmortem-2.0';
  suite: 'Apex Omni-Desk v10';
  exportedAt: string;
  executionMode: OmniV10ExecutionMode;
  dataSource: OmniV10DataSource;
  symbol: string;
  timeframe: OmniV10Timeframe;
  assetSpec: OmniV10AssetSpec;
  account: OmniV10AccountState;
  riskConfig: OmniV10RiskConfig;
  riskLocks: {
    armed: boolean;
    realModeConfirmed: boolean;
    hardLockReason: string | null;
    consecutiveLosses: number;
    cooldownUntil: number | null;
    activeUtcDay: string;
    accountKey: string;
    liveCostToStopRatio: number;
    fixedStakeRealRiskUsd: number;
    currentRecommendedMultiplier: number;
    totalOpenRiskUsd?: number;
    maxTotalOpenRiskUsd?: number;
  };
  telemetry: OmniV10QuantTelemetry;
  kellySnapshot: BayesianKellySnapshot;
  sessionMetrics: {
    total: number;
    wins: number;
    winRate: number;
    profitFactor: number | null;
    profitFactorLabel: string;
    expectancyR: number;
    totalPnl: number;
  };
  governanceState: AdaptiveGovernanceState;
  realModeGate: {
    eligible: boolean;
    reason: string;
    demoTradesCompleted: number;
    demoTradesRequired: number;
    oosValidated: boolean;
    oosSymbol: string | null;
    oosStrategy: string | null;
    oosTimeframe?: OmniV10Timeframe | null;
    demoLowerCiR: number;
  };
  realPilot?: {
    state: PersistedRealPilotState;
    gate: RealPilotGateStatus;
    sessionConfirmed: boolean;
  };
  deepValidationResult: HunterAssetScanResult | null;
  hunterTop5: HunterAssetScanResult[];
  hunterResults: HunterAssetScanResult[];
  openPositions: OmniV10Position[];
  unclosedBrokerAlerts: Array<{ contractId: number; symbol: string; error: string }>;
  closedTrades: OmniV10ClosedTrade[];
  performanceBreakdown: {
    byStrategy: Record<string, PostMortemGroupMetrics>;
    byRegime: Record<string, PostMortemGroupMetrics>;
    byCloseReason: Record<string, PostMortemGroupMetrics>;
    bySide: Record<string, PostMortemGroupMetrics>;
    byMode: Record<string, PostMortemGroupMetrics>;
    byDataSource: Record<string, PostMortemGroupMetrics>;
    byParamVersion: Record<string, PostMortemGroupMetrics>;
    bySizingMode: Record<string, PostMortemGroupMetrics>;
    byTimeframe: Record<string, PostMortemGroupMetrics>;
    /** Resultado líquido consolidado por ativo. */
    bySymbol: Record<string, PostMortemGroupMetrics>;
    /** Resultado líquido consolidado por par `${symbol}::${timeframe}`. */
    bySymbolAndTimeframe: Record<string, PostMortemGroupMetrics>;
    /** Tabela ordenada de resultado líquido por ativo e timeframe (para UI e estudos). */
    assetTimeframeTable: PostMortemAssetTimeframeRow[];
    costDrag: {
      totalCommissionUsd: number;
      avgCommissionUsd: number;
      avgSlippageBps: number;
      avgCostR: number | null;
      chronologicalMaxDrawdownUsd: number;
      maxConsecutiveLosses: number;
      avgHoldDurationSec: number;
    };
  };
  blockedSignalsSummary: {
    totalSignals: number;
    executedSignals: number;
    blockedSignals: number;
    byAction: Record<string, number>;
    byReason: Record<string, number>;
    byNormalizedReason: Record<string, number>;
  };
  /** Fase E + Multi-TF: contagem estruturada completa "Por que não operei" por filtro, motivo normalizado, ativo e timeframe. */
  whyNotTradedSummary: WhyNotTradedSummary;
  /** Dados completos consolidados do painel "Por que não operei & Auditoria" para estudos offline. */
  auditStudyReport: OmniV10AuditStudyReport;
  /** Fase C: custos reais medidos (spread mediano/p75 e comissão real Deriv vs estimada). */
  realCostsSummary: {
    activeAssetProfile: AssetRealCostProfile | null;
    timeframeCostMatrix: TimeframeCostRow[];
  };
  signalLedger: OmniV10SignalLedgerRecord[];
  equityCurve: OmniV10EquityPoint[];
  shadowArena: Array<{
    id: OmniV10ShadowVariant['id'];
    name: string;
    symbol: string;
    overrides: OmniV10ShadowVariant['overrides'];
    trades: number;
    warmupTradesCount: number;
    liveTradesCount: number;
    winRate: number;
    profitFactor: number | null;
    profitFactorLabel: string;
    expectancyR: number;
    netPnlUsd: number;
    maxDrawdownUsd: number;
    openPosition: OmniV10Position | null;
    closedTrades: OmniV10ClosedTrade[];
  }>;
  recentCandles: OmniV10Candle[];
  logs: OmniV10DecisionLog[];
}

function summarizeTradeGroup(trades: OmniV10ClosedTrade[]): PostMortemGroupMetrics {
  const n = trades.length;
  if (n === 0) {
    return {
      trades: 0,
      wins: 0,
      losses: 0,
      winRate: 0,
      netPnlUsd: 0,
      grossWinUsd: 0,
      grossLossUsd: 0,
      totalCommissionUsd: 0,
      expectancyR: 0,
      profitFactor: null,
      profitFactorLabel: '—',
      avgCommissionUsd: 0,
      avgCostR: null,
      avgHoldDurationSec: 0,
    };
  }
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let sumR = 0;
  let sumPnl = 0;
  let sumComm = 0;
  let sumCostR = 0;
  let costRCount = 0;
  let sumHoldSec = 0;

  for (const t of trades) {
    if (t.pnlUsd > 0) {
      wins += 1;
      grossWin += t.pnlUsd;
    } else if (t.pnlUsd < 0) {
      losses += 1;
      grossLoss += Math.abs(t.pnlUsd);
    }
    sumR += t.rMultiple;
    sumPnl += t.pnlUsd;
    sumComm += t.commissionUsd;
    if (typeof t.costR === 'number' && Number.isFinite(t.costR)) {
      sumCostR += t.costR;
      costRCount += 1;
    }
    sumHoldSec += Math.max(0, (t.closedAt - t.openedAt) / 1000);
  }

  const pf = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : null;
  return {
    trades: n,
    wins,
    losses,
    winRate: Number(((wins / n) * 100).toFixed(1)),
    netPnlUsd: Number(sumPnl.toFixed(2)),
    grossWinUsd: Number(grossWin.toFixed(2)),
    grossLossUsd: Number(grossLoss.toFixed(2)),
    totalCommissionUsd: Number(sumComm.toFixed(4)),
    expectancyR: Number((sumR / n).toFixed(3)),
    profitFactor: pf,
    profitFactorLabel: formatProfitFactorLabel(pf, n, grossWin),
    avgCommissionUsd: Number((sumComm / n).toFixed(4)),
    avgCostR: costRCount > 0 ? Number((sumCostR / costRCount).toFixed(4)) : null,
    avgHoldDurationSec: Number((sumHoldSec / n).toFixed(1)),
  };
}

function groupTrades(
  trades: OmniV10ClosedTrade[],
  keyFn: (t: OmniV10ClosedTrade) => string
): Record<string, PostMortemGroupMetrics> {
  const buckets = new Map<string, OmniV10ClosedTrade[]>();
  for (const t of trades) {
    const key = keyFn(t);
    const list = buckets.get(key);
    if (list) list.push(t);
    else buckets.set(key, [t]);
  }
  const out: Record<string, PostMortemGroupMetrics> = {};
  for (const [k, list] of buckets.entries()) {
    out[k] = summarizeTradeGroup(list);
  }
  return out;
}

/** Constrói tabela ordenada de resultado líquido por par `(ativo, timeframe)` para UI e Post-Mortem. */
export function buildAssetTimeframePerformanceTable(
  closedTrades: ReadonlyArray<OmniV10ClosedTrade>
): PostMortemAssetTimeframeRow[] {
  const buckets = new Map<
    string,
    { symbol: string; timeframe: OmniV10Timeframe; trades: OmniV10ClosedTrade[] }
  >();

  for (const trade of closedTrades) {
    const tf: OmniV10Timeframe = trade.timeframe ?? 'M1';
    const key = `${trade.symbol}::${tf}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.trades.push(trade);
    } else {
      buckets.set(key, { symbol: trade.symbol, timeframe: tf, trades: [trade] });
    }
  }

  return Array.from(buckets.entries())
    .map(([key, item]) => ({
      key,
      symbol: item.symbol,
      timeframe: item.timeframe,
      ...summarizeTradeGroup(item.trades),
    }))
    .sort((a, b) => {
      if (b.netPnlUsd !== a.netPnlUsd) return b.netPnlUsd - a.netPnlUsd;
      return b.trades - a.trades;
    });
}

export function buildOmniV10PostMortemReport(input: {
  exportedAtIso: string;
  executionMode: OmniV10ExecutionMode;
  dataSource: OmniV10DataSource;
  symbol: string;
  timeframe?: OmniV10Timeframe;
  assetSpec: OmniV10AssetSpec;
  account: OmniV10AccountState;
  riskConfig: OmniV10RiskConfig;
  riskLocks: OmniV10PostMortemReport['riskLocks'];
  telemetry: OmniV10QuantTelemetry;
  kellySnapshot: BayesianKellySnapshot;
  sessionMetrics: OmniV10PostMortemReport['sessionMetrics'];
  governanceState: AdaptiveGovernanceState;
  realModeGate: OmniV10PostMortemReport['realModeGate'];
  realPilot?: OmniV10PostMortemReport['realPilot'];
  deepValidationResult: HunterAssetScanResult | null;
  hunterResults: HunterAssetScanResult[];
  openPositions: OmniV10Position[];
  unclosedBrokerAlerts: Array<{ contractId: number; symbol: string; error: string }>;
  closedTrades: OmniV10ClosedTrade[];
  equityCurve: OmniV10EquityPoint[];
  shadowVariants: OmniV10ShadowVariant[];
  recentCandles: OmniV10Candle[];
  logs: OmniV10DecisionLog[];
  signalLedger: OmniV10SignalLedgerRecord[];
  activeAssetCostProfile?: AssetRealCostProfile | null;
  timeframeCostMatrix?: TimeframeCostRow[];
  liveConstraints?: OmniV10MeasuredConstraint[];
  radarSlots?: OmniV10RadarSlotState[];
  radarSubscriptionStats?: RadarFeedSubscriptionStats | null;
  radarMultiTfEnabled?: boolean;
}): OmniV10PostMortemReport {
  // Calcula Max DD cronológico, perdas seguidas e arrasto de custo (comissão/slippage)
  const chronological = [...input.closedTrades].sort((a, b) => a.closedAt - b.closedAt);
  let cumPnl = 0;
  let peakPnl = 0;
  let maxDdUsd = 0;
  let curLossStreak = 0;
  let maxLossStreak = 0;
  let totalCommissionUsd = 0;
  let sumSlippageBps = 0;
  let sumCostR = 0;
  let costRCount = 0;
  let sumHoldSec = 0;

  for (const t of chronological) {
    cumPnl += t.pnlUsd;
    if (cumPnl > peakPnl) peakPnl = cumPnl;
    const dd = peakPnl - cumPnl;
    if (dd > maxDdUsd) maxDdUsd = dd;

    if (t.pnlUsd < 0) {
      curLossStreak += 1;
      if (curLossStreak > maxLossStreak) maxLossStreak = curLossStreak;
    } else if (t.pnlUsd > 0) {
      curLossStreak = 0;
    }

    totalCommissionUsd += t.commissionUsd;
    sumSlippageBps += t.slippageBps;
    if (typeof t.costR === 'number' && Number.isFinite(t.costR)) {
      sumCostR += t.costR;
      costRCount += 1;
    }
    sumHoldSec += Math.max(0, (t.closedAt - t.openedAt) / 1000);
  }

  const byAction: Record<string, number> = {};
  const byReason: Record<string, number> = {};
  let executedSignals = 0;
  let blockedSignals = 0;
  for (const rec of input.signalLedger) {
    byAction[rec.action] = (byAction[rec.action] ?? 0) + 1;
    if (rec.blockedBy) {
      blockedSignals += 1;
      byReason[rec.blockedBy] = (byReason[rec.blockedBy] ?? 0) + 1;
    } else if (rec.action !== 'HOLD') {
      executedSignals += 1;
    }
  }

  const whyNotTradedSummary = buildWhyNotTradedSummary(input.signalLedger, input.riskConfig);
  const byNormalizedReason: Record<string, number> = {};
  for (const item of whyNotTradedSummary.normalizedReasons ?? []) {
    byNormalizedReason[item.label] = item.count;
  }

  const assetTimeframeTable = buildAssetTimeframePerformanceTable(input.closedTrades);
  const bySymbol = groupTrades(input.closedTrades, (t) => t.symbol);
  const bySymbolAndTimeframe = groupTrades(
    input.closedTrades,
    (t) => `${t.symbol}::${t.timeframe ?? 'M1'}`
  );

  const logLevelCounts: Record<OmniV10DecisionLog['level'], number> = {
    INFO: 0,
    SIGNAL: 0,
    EXEC: 0,
    RISK: 0,
    HUNTER: 0,
    GUARD: 0,
  };
  for (const l of input.logs) {
    logLevelCounts[l.level] = (logLevelCounts[l.level] ?? 0) + 1;
  }

  const totalOpenRiskUsd = Number(
    input.openPositions
      .reduce((acc, p) => acc + (Number.isFinite(p.plannedRiskUsd) ? p.plannedRiskUsd : p.stakeUsd), 0)
      .toFixed(2)
  );
  const maxTotalOpenRiskUsd =
    typeof input.riskConfig.maxTotalOpenRiskUsd === 'number' &&
    input.riskConfig.maxTotalOpenRiskUsd > 0
      ? input.riskConfig.maxTotalOpenRiskUsd
      : input.riskConfig.dailyMaxLossUsd;

  const radarSlotRows: PostMortemRadarSlotAuditRow[] = (input.radarSlots ?? []).map((slot) => ({
    slotKey: slot.slotKey ?? `${slot.symbol}::${slot.timeframe}`,
    symbol: slot.symbol,
    timeframe: slot.timeframe,
    status: slot.status,
    closedCandlesCount: slot.closedCandlesCount,
    atr: slot.atr ?? null,
    trioSampleCount: slot.trioSampleCount ?? 0,
    estimatedCostToStopPct: slot.estimatedCostToStopPct,
    effectiveSpreadBps: slot.effectiveSpreadBps,
    spreadSource: slot.spreadSource,
    regime: slot.regime,
    hurstExponent: slot.hurstExponent,
    kaufmanEr: slot.kaufmanEr,
    returnEntropy: slot.returnEntropy,
    pendingAction: slot.pendingAction,
    blockedBySameAssetConflict: Boolean(slot.blockedBySameAssetConflict),
    statusReason: slot.statusReason,
    lastAutoExecResult: slot.lastAutoExecResult,
  }));

  const nTrades = chronological.length;

  return {
    schemaVersion: 'omni-v10-postmortem-2.0',
    suite: 'Apex Omni-Desk v10',
    exportedAt: input.exportedAtIso,
    executionMode: input.executionMode,
    dataSource: input.dataSource,
    symbol: input.symbol,
    timeframe: input.timeframe ?? 'M1',
    assetSpec: input.assetSpec,
    account: input.account,
    riskConfig: input.riskConfig,
    riskLocks: {
      ...input.riskLocks,
      totalOpenRiskUsd,
      maxTotalOpenRiskUsd,
    },
    telemetry: input.telemetry,
    kellySnapshot: input.kellySnapshot,
    sessionMetrics: input.sessionMetrics,
    governanceState: input.governanceState,
    realModeGate: input.realModeGate,
    ...(input.realPilot ? { realPilot: input.realPilot } : {}),
    deepValidationResult: input.deepValidationResult,
    hunterTop5: input.hunterResults.slice(0, 5),
    hunterResults: input.hunterResults,
    openPositions: input.openPositions,
    unclosedBrokerAlerts: input.unclosedBrokerAlerts,
    closedTrades: input.closedTrades,
    performanceBreakdown: {
      byStrategy: groupTrades(input.closedTrades, (t) => t.strategyAtEntry),
      byRegime: groupTrades(input.closedTrades, (t) => t.regimeAtEntry),
      byCloseReason: groupTrades(input.closedTrades, (t) => t.closeReason),
      bySide: groupTrades(input.closedTrades, (t) => t.side),
      byMode: groupTrades(input.closedTrades, (t) => t.mode),
      byDataSource: groupTrades(input.closedTrades, (t) => t.dataSource),
      byParamVersion: groupTrades(input.closedTrades, (t) => t.paramVersionId ?? 'unknown'),
      bySizingMode: groupTrades(input.closedTrades, (t) => t.sizingMode ?? 'UNKNOWN'),
      byTimeframe: groupTrades(input.closedTrades, (t) => t.timeframe ?? 'M1'),
      bySymbol,
      bySymbolAndTimeframe,
      assetTimeframeTable,
      costDrag: {
        totalCommissionUsd: Number(totalCommissionUsd.toFixed(4)),
        avgCommissionUsd: nTrades > 0 ? Number((totalCommissionUsd / nTrades).toFixed(4)) : 0,
        avgSlippageBps: nTrades > 0 ? Number((sumSlippageBps / nTrades).toFixed(2)) : 0,
        avgCostR: costRCount > 0 ? Number((sumCostR / costRCount).toFixed(4)) : null,
        chronologicalMaxDrawdownUsd: Number(maxDdUsd.toFixed(2)),
        maxConsecutiveLosses: maxLossStreak,
        avgHoldDurationSec: nTrades > 0 ? Number((sumHoldSec / nTrades).toFixed(1)) : 0,
      },
    },
    blockedSignalsSummary: {
      totalSignals: input.signalLedger.length,
      executedSignals,
      blockedSignals,
      byAction,
      byReason,
      byNormalizedReason,
    },
    whyNotTradedSummary,
    auditStudyReport: {
      generatedAt: input.exportedAtIso,
      executionMode: input.executionMode,
      totalSignalLedgerRecords: input.signalLedger.length,
      totalAuditLogs: input.logs.length,
      logLevelCounts,
      liveConstraintsSnapshot: input.liveConstraints ?? [],
      whyNotTraded: whyNotTradedSummary,
      performanceByAssetAndTimeframe: assetTimeframeTable,
      radarMultiTimeframe: {
        enabled: Boolean(input.radarMultiTfEnabled),
        activeSlotsCount: radarSlotRows.length,
        subscriptionStats: input.radarSubscriptionStats ?? null,
        totalOpenRiskUsd,
        maxTotalOpenRiskUsd,
        slots: radarSlotRows,
      },
    },
    realCostsSummary: {
      activeAssetProfile: input.activeAssetCostProfile ?? null,
      timeframeCostMatrix: input.timeframeCostMatrix ?? [],
    },
    signalLedger: input.signalLedger.slice(0, 2000),
    equityCurve: input.equityCurve,
    shadowArena: input.shadowVariants.map((v) => ({
      id: v.id,
      name: v.name,
      symbol: v.symbol,
      overrides: v.overrides,
      trades: v.closedTrades.length,
      warmupTradesCount: v.warmupTradesCount,
      liveTradesCount: v.liveTradesCount,
      winRate: v.winRate,
      profitFactor: v.profitFactor,
      profitFactorLabel: v.profitFactorLabel,
      expectancyR: v.expectancyR,
      netPnlUsd: v.netPnlUsd,
      maxDrawdownUsd: v.maxDrawdownUsd,
      openPosition: v.openPosition,
      closedTrades: v.closedTrades.slice(0, 80),
    })),
    recentCandles: input.recentCandles.slice(-120),
    logs: input.logs.slice(0, 1000),
  };
}
