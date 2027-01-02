// /src/features/trading/services/quant-study-report.ts
import type { Operation } from '@/lib/types';
import type {
  ArenaConfig,
  ArenaEngineId,
  ArenaPerformanceMap,
  ArenaVoteDirection,
} from '@/features/trading/services/quant-arena-engine';
import type {
  QuantRegime,
  QuantRiskPolicy,
  ScalpPolicy,
} from '@/features/trading/services/quant-strike-orchestrator';
import { wilsonInterval } from '@/features/trading/services/leadlag-backtest';

/** Mínimo estatístico por grupo para recomendar qualquer ajuste automático de parâmetros. */
export const MIN_RECOMMENDATION_SAMPLE = 100;

export type QuantTradeOrigin =
  | 'auto_arena'
  | 'autopilot'
  | 'manual'
  | 'hf_strike'
  | 'broker_sync';

export type QuantAuditEventKind =
  | 'entry'
  | 'exit'
  | 'scalp'
  | 'arena'
  | 'gate'
  | 'research'
  | 'system';

export interface QuantTradeEngineVoteSnapshot {
  id: ArenaEngineId;
  shortName: string;
  vote: ArenaVoteDirection;
  score: number;
}

export interface QuantTradeAuditRecord {
  contractId: number;
  accountType: 'demo' | 'real';
  symbol: string;
  direction: 'rise' | 'fall';
  contractType: string;
  duration: number;
  durationUnit: string;
  horizonLabel: string;
  origin: QuantTradeOrigin;
  strategyTag: string;
  championStrategy?: string | null;

  // Entrada
  entryTimestamp: string;
  entryPrice: number;
  stake: number;

  // Contexto quantitativo na entrada (para estudos e calibragem)
  regime?: QuantRegime;
  kaufmanER?: number;
  varianceRatio4?: number;
  rsi14?: number;
  atrBps?: number;
  tickImpulseZ?: number;
  consensusPct?: number;
  quorumCount?: number;
  quotedPayoutPct?: number;
  quotedEvPct?: number;
  engineVotes?: QuantTradeEngineVoteSnapshot[];

  // Telemetria durante a operação (MFE / MAE)
  peakProfitPct: number;
  minProfitPct: number;

  // Saída / Liquidação
  status: 'pending' | 'won' | 'lost';
  exitTimestamp?: string;
  exitPrice?: number;
  holdSeconds?: number;
  exitReason?: string;
  pnl?: number;
  roiPct?: number;
}

export interface QuantAuditEvent {
  id: string;
  timestamp: string;
  timeLabel: string;
  kind: QuantAuditEventKind;
  symbol?: string;
  contractId?: number;
  summary: string;
  detail: string;
}

export interface QuantBreakdownRow {
  key: string;
  label: string;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnl: number;
  avgRoiPct: number;
}

export interface QuantStudySummary {
  totalTrades: number;
  openTrades: number;
  settledTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  wilson95LowerPct: number;
  wilson95UpperPct: number;
  recommendationEligible: boolean;
  netPnl: number;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number;
  expectancyUsd: number;
  avgWinUsd: number;
  avgLossUsd: number;
  maxDrawdownUsd: number;
  avgHoldSeconds: number;
  avgMfePct: number;
  avgMaePct: number;
  avgMfeOnLossesPct: number;
  scalpExits: number;
  byRegime: QuantBreakdownRow[];
  byAsset: QuantBreakdownRow[];
  byOrigin: QuantBreakdownRow[];
  byContract: QuantBreakdownRow[];
  tuningInsights: string[];
}

export const QUANT_STUDY_TRADES_STORAGE_KEY = 'quantStrikeStudyTrades_v1';
export const QUANT_STUDY_EVENTS_STORAGE_KEY = 'quantStrikeStudyEvents_v1';

const ORIGIN_LABELS: Record<QuantTradeOrigin, string> = {
  auto_arena: 'Auto-Arena',
  autopilot: 'Piloto Automático',
  manual: 'Manual',
  hf_strike: 'HF Strike',
  broker_sync: 'Sincronizado Deriv',
};

const REGIME_LABELS_PT: Record<string, string> = {
  IMPULSE_TREND: 'Tendência Impulsiva',
  STEADY_TREND: 'Tendência Contínua',
  MEAN_REVERT: 'Reversão à Média',
  COMPRESSION: 'Compressão',
  NOISE: 'Ruído / Neutro',
  UNKNOWN: 'Sem Regime Registrado',
};

export function getOriginLabel(origin: QuantTradeOrigin): string {
  return ORIGIN_LABELS[origin] || origin;
}

export function getRegimeLabelPt(regime?: string): string {
  if (!regime) return REGIME_LABELS_PT.UNKNOWN;
  return REGIME_LABELS_PT[regime] || regime;
}

export function mergeOperationsWithAuditRecords(
  operations: Operation[],
  auditRecords: Record<number, QuantTradeAuditRecord>,
  fallbackAccountType: 'demo' | 'real'
): QuantTradeAuditRecord[] {
  const mergedMap = new Map<number, QuantTradeAuditRecord>();

  // Começa com registros persistidos do diário de estudos
  for (const rec of Object.values(auditRecords)) {
    if (rec && Number.isFinite(rec.contractId)) {
      mergedMap.set(rec.contractId, { ...rec });
    }
  }

  // Sobrepõe e atualiza status/preços reais vindos do stream Deriv (`operationsLog`)
  for (const op of operations) {
    if (!op || !op.id) continue;
    const existing = mergedMap.get(op.id);
    const numericStake = Number(op.stake) || existing?.stake || 0;
    const numericResult =
      op.result !== undefined && Number.isFinite(Number(op.result))
        ? Number(op.result)
        : existing?.pnl;

    const computedPnl =
      op.status === 'pending'
        ? undefined
        : numericResult !== undefined
          ? numericResult
          : op.status === 'lost'
            ? -numericStake
            : 0;

    const roiPct =
      computedPnl !== undefined && numericStake > 0
        ? Number(((computedPnl / numericStake) * 100).toFixed(1))
        : existing?.roiPct;

    const entryMs = Date.parse(existing?.entryTimestamp || op.timestamp || '') || Date.now();
    const exitMs = op.exitTimestamp
      ? Date.parse(op.exitTimestamp)
      : existing?.exitTimestamp
        ? Date.parse(existing.exitTimestamp)
        : undefined;

    const holdSeconds =
      exitMs && exitMs >= entryMs
        ? Math.max(1, Math.round((exitMs - entryMs) / 1000))
        : existing?.holdSeconds;

    const inferredOrigin: QuantTradeOrigin =
      existing?.origin ||
      (op.strategy?.startsWith('Auto-Arena')
        ? 'auto_arena'
        : op.strategy?.startsWith('QuantStrike Auto')
          ? 'autopilot'
          : op.strategy?.startsWith('QuantStrike Manual')
            ? 'manual'
            : op.initiator === 'HF_Strike'
              ? 'hf_strike'
              : op.initiator === 'Piloto'
                ? 'autopilot'
                : 'broker_sync');

    const exitReason =
      existing?.exitReason ||
      (op.status === 'pending'
        ? undefined
        : op.resolvedBy === 'timeout'
          ? 'Expiração / Timeout'
          : op.status === 'won'
            ? 'Liquidação Deriv (Ganho)'
            : 'Liquidação Deriv (Perda)');

    mergedMap.set(op.id, {
      contractId: op.id,
      accountType: existing?.accountType || fallbackAccountType,
      symbol: op.asset || existing?.symbol || 'N/A',
      direction: op.direction || existing?.direction || 'rise',
      contractType: op.contractType || existing?.contractType || 'CALL',
      duration: op.duration || existing?.duration || 0,
      durationUnit: op.durationUnit || existing?.durationUnit || 's',
      horizonLabel:
        existing?.horizonLabel ||
        (op.duration && op.duration > 0 ? `${op.duration}${op.durationUnit}` : 'Spot/Mult'),
      origin: inferredOrigin,
      strategyTag: existing?.strategyTag || op.strategy || inferredOrigin,
      championStrategy: existing?.championStrategy ?? null,
      entryTimestamp: existing?.entryTimestamp || op.timestamp || new Date().toISOString(),
      entryPrice: Number(op.entryPrice) || existing?.entryPrice || 0,
      stake: numericStake,
      regime: existing?.regime,
      kaufmanER: existing?.kaufmanER,
      varianceRatio4: existing?.varianceRatio4,
      rsi14: existing?.rsi14,
      atrBps: existing?.atrBps,
      tickImpulseZ: existing?.tickImpulseZ,
      consensusPct: existing?.consensusPct,
      quorumCount: existing?.quorumCount,
      quotedPayoutPct: existing?.quotedPayoutPct,
      quotedEvPct: existing?.quotedEvPct,
      engineVotes: existing?.engineVotes,
      peakProfitPct: Math.max(
        existing?.peakProfitPct ?? 0,
        roiPct !== undefined && roiPct > 0 ? roiPct : 0
      ),
      minProfitPct: Math.min(
        existing?.minProfitPct ?? 0,
        roiPct !== undefined && roiPct < 0 ? roiPct : 0
      ),
      status: op.status,
      exitTimestamp: op.exitTimestamp || existing?.exitTimestamp,
      exitPrice: op.exitPrice !== undefined ? Number(op.exitPrice) : existing?.exitPrice,
      holdSeconds,
      exitReason,
      pnl: computedPnl,
      roiPct,
    });
  }

  return Array.from(mergedMap.values()).sort(
    (a, b) => (Date.parse(b.entryTimestamp) || 0) - (Date.parse(a.entryTimestamp) || 0)
  );
}

export function computeArenaPerformanceFromRecords(
  records: QuantTradeAuditRecord[]
): { performance: ArenaPerformanceMap; countedTrades: number } {
  const perf: ArenaPerformanceMap = {
    specialists_council: { wins: 0, losses: 0 },
    hf_ensemble: { wins: 0, losses: 0 },
    microstructure: { wins: 0, losses: 0 },
    backtest_arena: { wins: 0, losses: 0 },
    radar_forex: { wins: 0, losses: 0 },
    research_ev: { wins: 0, losses: 0 },
  };
  let countedTrades = 0;

  for (const r of records) {
    if (r.origin !== 'auto_arena') continue;
    if (r.status !== 'won' && r.status !== 'lost') continue;
    if (!Array.isArray(r.engineVotes) || r.engineVotes.length === 0) continue;

    countedTrades += 1;
    const tradeWon = r.status === 'won';
    for (const v of r.engineVotes) {
      if (v.vote === 'neutral' || v.id === 'research_ev') continue;
      const agreedWithTrade = v.vote === r.direction;
      const engineWasRight = agreedWithTrade ? tradeWon : !tradeWon;
      const cur = perf[v.id] || { wins: 0, losses: 0 };
      perf[v.id] = {
        wins: cur.wins + (engineWasRight ? 1 : 0),
        losses: cur.losses + (engineWasRight ? 0 : 1),
      };
    }
  }

  return { performance: perf, countedTrades };
}

function buildBreakdown(
  settled: QuantTradeAuditRecord[],
  keyFn: (r: QuantTradeAuditRecord) => string,
  labelFn: (k: string) => string
): QuantBreakdownRow[] {
  const buckets = new Map<
    string,
    { trades: number; wins: number; losses: number; netPnl: number; roiSum: number }
  >();

  for (const r of settled) {
    const key = keyFn(r);
    const cur = buckets.get(key) || { trades: 0, wins: 0, losses: 0, netPnl: 0, roiSum: 0 };
    cur.trades += 1;
    if (r.status === 'won') cur.wins += 1;
    else cur.losses += 1;
    cur.netPnl += r.pnl ?? 0;
    cur.roiSum += r.roiPct ?? 0;
    buckets.set(key, cur);
  }

  return Array.from(buckets.entries())
    .map(([key, v]) => ({
      key,
      label: labelFn(key),
      trades: v.trades,
      wins: v.wins,
      losses: v.losses,
      winRatePct: v.trades > 0 ? Number(((v.wins / v.trades) * 100).toFixed(1)) : 0,
      netPnl: Number(v.netPnl.toFixed(2)),
      avgRoiPct: v.trades > 0 ? Number((v.roiSum / v.trades).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.netPnl - a.netPnl);
}

export function computeQuantStudySummary(
  records: QuantTradeAuditRecord[],
  scalpPolicy: ScalpPolicy,
  arenaConfig: ArenaConfig
): QuantStudySummary {
  const openTrades = records.filter((r) => r.status === 'pending').length;
  const settled = records.filter((r) => r.status === 'won' || r.status === 'lost');
  const wins = settled.filter((r) => r.status === 'won');
  const losses = settled.filter((r) => r.status === 'lost');

  const grossProfit = wins.reduce((acc, r) => acc + Math.max(0, r.pnl ?? 0), 0);
  const grossLoss = losses.reduce((acc, r) => acc + Math.abs(Math.min(0, r.pnl ?? -r.stake)), 0);
  const netPnl = settled.reduce((acc, r) => acc + (r.pnl ?? 0), 0);
  const profitFactor =
    grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;
  const winRatePct = settled.length > 0 ? (wins.length / settled.length) * 100 : 0;
  const expectancyUsd = settled.length > 0 ? netPnl / settled.length : 0;
  const avgWinUsd = wins.length > 0 ? grossProfit / wins.length : 0;
  const avgLossUsd = losses.length > 0 ? grossLoss / losses.length : 0;

  // Max drawdown cronológico
  const chronological = [...settled].reverse();
  let equity = 0;
  let peakEquity = 0;
  let maxDrawdownUsd = 0;
  for (const r of chronological) {
    equity += r.pnl ?? 0;
    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity - equity;
    if (dd > maxDrawdownUsd) maxDrawdownUsd = dd;
  }

  const holds = settled.map((r) => r.holdSeconds).filter((v): v is number => typeof v === 'number' && v > 0);
  const avgHoldSeconds = holds.length > 0 ? holds.reduce((a, b) => a + b, 0) / holds.length : 0;

  const avgMfePct =
    settled.length > 0
      ? settled.reduce((acc, r) => acc + (r.peakProfitPct || 0), 0) / settled.length
      : 0;
  const avgMaePct =
    settled.length > 0
      ? settled.reduce((acc, r) => acc + (r.minProfitPct || 0), 0) / settled.length
      : 0;
  const avgMfeOnLossesPct =
    losses.length > 0
      ? losses.reduce((acc, r) => acc + (r.peakProfitPct || 0), 0) / losses.length
      : 0;
  const scalpExits = settled.filter((r) =>
    (r.exitReason || '').toLowerCase().includes('scalp')
  ).length;

  const byRegime = buildBreakdown(
    settled,
    (r) => r.regime || 'UNKNOWN',
    (k) => getRegimeLabelPt(k)
  );
  const byAsset = buildBreakdown(
    settled,
    (r) => r.symbol,
    (k) => k
  );
  const byOrigin = buildBreakdown(
    settled,
    (r) => r.origin,
    (k) => getOriginLabel(k as QuantTradeOrigin)
  );
  const byContract = buildBreakdown(
    settled,
    (r) => `${r.contractType} · ${r.horizonLabel}`,
    (k) => k
  );

  // Intervalo de Wilson 95% global da sessão
  const [wilsonLow, wilsonHigh] = wilsonInterval(wins.length, settled.length, 1.96);
  const wilson95LowerPct = Number((wilsonLow * 100).toFixed(1));
  const wilson95UpperPct = Number((wilsonHigh * 100).toFixed(1));
  const recommendationEligible = settled.length >= MIN_RECOMMENDATION_SAMPLE;

  // Insights práticos de calibragem — nunca recomendar ajuste com menos de 100 amostras por grupo
  const tuningInsights: string[] = [];
  if (!recommendationEligible) {
    tuningInsights.push(
      `Amostra insuficiente para recomendações de ajuste (${settled.length}/${MIN_RECOMMENDATION_SAMPLE} operações liquidadas; IC Wilson 95%: ${wilson95LowerPct.toFixed(1)}%–${wilson95UpperPct.toFixed(1)}%). Aguarde pelo menos ${MIN_RECOMMENDATION_SAMPLE} amostras por grupo antes de alterar consenso, quórum ou scalp.`
    );
  } else {
    if (
      losses.length >= MIN_RECOMMENDATION_SAMPLE &&
      avgMfeOnLossesPct >= 12 &&
      avgMfeOnLossesPct < scalpPolicy.takeProfitPct
    ) {
      tuningInsights.push(
        `Perdas (${losses.length} ops) chegaram a ficar +${avgMfeOnLossesPct.toFixed(1)}% positivas (MFE médio) antes de virar. Avalie reduzir "Arma Trailing" para ~${Math.max(8, Math.round(avgMfeOnLossesPct * 0.8))}% no Auto-Scalp.`
      );
    }
    const worstRegime = [...byRegime]
      .filter((r) => r.key !== 'UNKNOWN' && r.trades >= MIN_RECOMMENDATION_SAMPLE && r.netPnl < 0)
      .sort((a, b) => a.netPnl - b.netPnl)[0];
    if (worstRegime) {
      tuningInsights.push(
        `Regime "${worstRegime.label}" acumula ${worstRegime.winRatePct.toFixed(0)}% de acerto (${worstRegime.netPnl.toFixed(2)} USD em ${worstRegime.trades} ops). Avalie subir Consenso Mínimo acima de ${arenaConfig.minConsensusPct}% ou restringir entradas neste regime.`
      );
    }
    const bestRegime = [...byRegime]
      .filter((r) => r.key !== 'UNKNOWN' && r.trades >= MIN_RECOMMENDATION_SAMPLE && r.netPnl > 0)
      .sort((a, b) => b.netPnl - a.netPnl)[0];
    if (bestRegime) {
      tuningInsights.push(
        `Melhor desempenho no regime "${bestRegime.label}": ${bestRegime.winRatePct.toFixed(0)}% de acerto e +$${bestRegime.netPnl.toFixed(2)} em ${bestRegime.trades} operações.`
      );
    }
    if (expectancyUsd > 0 && profitFactor >= 1.2) {
      tuningInsights.push(
        `Expectativa positiva de +$${expectancyUsd.toFixed(2)} por ordem (Profit Factor ${profitFactor.toFixed(2)}, IC Wilson 95%: ${wilson95LowerPct.toFixed(1)}%–${wilson95UpperPct.toFixed(1)}%). Confirme fora da amostra antes de escalar stake.`
      );
    } else if (expectancyUsd < 0) {
      tuningInsights.push(
        `Expectativa negativa ($${expectancyUsd.toFixed(2)}/ordem em ${settled.length} ops; IC Wilson 95%: ${wilson95LowerPct.toFixed(1)}%–${wilson95UpperPct.toFixed(1)}%). Mantenha em modo sombra/DEMO até existir evidência estatística acima do breakeven.`
      );
    }
  }

  return {
    totalTrades: records.length,
    openTrades,
    settledTrades: settled.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: Number(winRatePct.toFixed(1)),
    wilson95LowerPct,
    wilson95UpperPct,
    recommendationEligible,
    netPnl: Number(netPnl.toFixed(2)),
    grossProfit: Number(grossProfit.toFixed(2)),
    grossLoss: Number(grossLoss.toFixed(2)),
    profitFactor: Number(profitFactor.toFixed(2)),
    expectancyUsd: Number(expectancyUsd.toFixed(2)),
    avgWinUsd: Number(avgWinUsd.toFixed(2)),
    avgLossUsd: Number(avgLossUsd.toFixed(2)),
    maxDrawdownUsd: Number(maxDrawdownUsd.toFixed(2)),
    avgHoldSeconds: Math.round(avgHoldSeconds),
    avgMfePct: Number(avgMfePct.toFixed(1)),
    avgMaePct: Number(avgMaePct.toFixed(1)),
    avgMfeOnLossesPct: Number(avgMfeOnLossesPct.toFixed(1)),
    scalpExits,
    byRegime,
    byAsset,
    byOrigin,
    byContract,
    tuningInsights,
  };
}

export function buildStudyReportMarkdown(params: {
  summary: QuantStudySummary;
  records: QuantTradeAuditRecord[];
  events: QuantAuditEvent[];
  accountType: 'demo' | 'real';
  activeSymbol: string | null;
  riskPolicy: QuantRiskPolicy;
  scalpPolicy: ScalpPolicy;
  arenaConfig: ArenaConfig;
  arenaPerformance: ArenaPerformanceMap;
}): string {
  const {
    summary,
    records,
    events,
    accountType,
    activeSymbol,
    riskPolicy,
    scalpPolicy,
    arenaConfig,
    arenaPerformance,
  } = params;

  const lines: string[] = [];
  lines.push('# Relatório de Estudos — Quant Strike Suite');
  lines.push('');
  lines.push(`- **Gerado em:** ${new Date().toLocaleString('pt-BR')}`);
  lines.push(`- **Conta:** ${accountType.toUpperCase()} | **Ativo Atual:** ${activeSymbol || 'N/A'}`);
  lines.push(
    `- **Configuração Atual:** Stake $${riskPolicy.stakeUsd} | Janela \`${riskPolicy.windowMode}\` | Contrato \`${riskPolicy.contractMode}\` | EV Mín ${riskPolicy.minEvPct}% | Auto-Scalp ${scalpPolicy.enabled ? `ON (TP +${scalpPolicy.takeProfitPct}%, Trail +${scalpPolicy.trailingArmPct}%/-${scalpPolicy.trailingStepPct}%)` : 'OFF'}`
  );
  lines.push(
    `- **Auto-Arena:** Consenso Mín ${arenaConfig.minConsensusPct}% | Quórum ${arenaConfig.minQuorum}/5 | Ciclo ${arenaConfig.cycleIntervalSec}s | Auto-trocar ativo: ${arenaConfig.autoSwitchAsset ? 'SIM' : 'NÃO'}`
  );
  lines.push('');
  lines.push('## 1. Resumo Executivo da Sessão');
  lines.push('');
  lines.push('| Métrica | Valor |');
  lines.push('|---|---:|');
  lines.push(`| Operações Liquidadas (Abertas) | ${summary.settledTrades} (${summary.openTrades}) |`);
  lines.push(`| Ganhos / Perdas | ${summary.wins}V / ${summary.losses}D (${summary.winRatePct.toFixed(1)}%) |`);
  lines.push(`| Intervalo de Wilson (95%) | ${summary.wilson95LowerPct.toFixed(1)}% – ${summary.wilson95UpperPct.toFixed(1)}% |`);
  lines.push(`| P&L Líquido | ${summary.netPnl >= 0 ? '+' : ''}$${summary.netPnl.toFixed(2)} |`);
  lines.push(`| Profit Factor | ${summary.profitFactor.toFixed(2)} |`);
  lines.push(`| Expectancy por Ordem | ${summary.expectancyUsd >= 0 ? '+' : ''}$${summary.expectancyUsd.toFixed(2)} |`);
  lines.push(`| Ganho Médio / Perda Média | +$${summary.avgWinUsd.toFixed(2)} / -$${summary.avgLossUsd.toFixed(2)} |`);
  lines.push(`| Drawdown Máximo | -$${summary.maxDrawdownUsd.toFixed(2)} |`);
  lines.push(`| Tempo Médio em Posição | ${summary.avgHoldSeconds}s |`);
  lines.push(`| MFE Médio (Pico Favorável) / MAE Médio | +${summary.avgMfePct.toFixed(1)}% / ${summary.avgMaePct.toFixed(1)}% |`);
  lines.push(`| Saídas por Scalp Antecipado | ${summary.scalpExits} |`);
  lines.push('');

  lines.push('## 2. Diagnóstico & Recomendações de Ajuste');
  lines.push('');
  for (const insight of summary.tuningInsights) {
    lines.push(`- ${insight}`);
  }
  lines.push('');

  lines.push('## 3. Desempenho por Motor da Auto-Arena');
  lines.push('');
  const arenaRecordsCount = records.filter(
    (r) => r.origin === 'auto_arena' && (r.status === 'won' || r.status === 'lost')
  ).length;
  const reconstructedArena = computeArenaPerformanceFromRecords(records);
  if (arenaRecordsCount === 0) {
    lines.push('_Sessão operada fora da Auto-Arena (nenhuma ordem liquidada com origem Auto-Arena)._');
    lines.push('');
  } else {
    const effectiveArenaPerf =
      reconstructedArena.countedTrades > 0 ? reconstructedArena.performance : arenaPerformance;
    lines.push('| Motor | Acertos | Erros | Assertividade |');
    lines.push('|---|---:|---:|---:|');
    const engineLabels: Record<ArenaEngineId, string> = {
      specialists_council: 'Conselho dos 12 Especialistas',
      hf_ensemble: 'HF Strike Ensemble',
      microstructure: 'Microestrutura & Regime',
      backtest_arena: 'Torneio de Backtesting',
      radar_forex: 'Radar Multi-Ativos & Forex',
      research_ev: 'Pesquisa & Porteiro de Preço',
    };
    for (const [id, perf] of Object.entries(effectiveArenaPerf) as [ArenaEngineId, { wins: number; losses: number }][]) {
      const total = perf.wins + perf.losses;
      const rate = total > 0 ? `${((perf.wins / total) * 100).toFixed(1)}%` : '—';
      lines.push(`| ${engineLabels[id]} | ${perf.wins} | ${perf.losses} | ${rate} |`);
    }
    lines.push('');
  }

  if (summary.byRegime.length > 0) {
    lines.push('## 4. Desempenho por Regime de Mercado');
    lines.push('');
    lines.push('| Regime | Ops | Acerto | P&L (USD) | ROI Médio |');
    lines.push('|---|---:|---:|---:|---:|');
    for (const row of summary.byRegime) {
      lines.push(
        `| ${row.label} | ${row.trades} | ${row.winRatePct.toFixed(1)}% | ${row.netPnl >= 0 ? '+' : ''}$${row.netPnl.toFixed(2)} | ${row.avgRoiPct >= 0 ? '+' : ''}${row.avgRoiPct.toFixed(1)}% |`
      );
    }
    lines.push('');
  }

  if (summary.byAsset.length > 0) {
    lines.push('## 5. Desempenho por Ativo');
    lines.push('');
    lines.push('| Ativo | Ops | Acerto | P&L (USD) |');
    lines.push('|---|---:|---:|---:|');
    for (const row of summary.byAsset) {
      lines.push(
        `| ${row.label} | ${row.trades} | ${row.winRatePct.toFixed(1)}% | ${row.netPnl >= 0 ? '+' : ''}$${row.netPnl.toFixed(2)} |`
      );
    }
    lines.push('');
  }

  lines.push('## 6. Registro Detalhado de Entradas & Saídas');
  lines.push('');
  if (records.length === 0) {
    lines.push('_Nenhuma operação registrada nesta sessão._');
  } else {
    lines.push(
      '| Contrato | Hora Entrada | Ativo | Origem | Contrato/Horizonte | Dir | Regime | Consenso | EV | Entrada → Saída | MFE / MAE | Motivo Saída | P&L |'
    );
    lines.push('|---|---|---|---|---|---|---|---:|---:|---|---:|---|---:|');
    for (const r of records.slice(0, 120)) {
      const tIn = new Date(r.entryTimestamp).toLocaleTimeString('pt-BR');
      const pricePair = `${r.entryPrice > 0 ? r.entryPrice.toFixed(4) : '—'} → ${r.exitPrice && r.exitPrice > 0 ? r.exitPrice.toFixed(4) : '—'}`;
      const votingTotal =
        Array.isArray(r.engineVotes) && r.engineVotes.length > 0
          ? r.engineVotes.filter((v) => v.id !== 'research_ev').length
          : 5;
      const cons = r.consensusPct !== undefined ? `${r.consensusPct}% (${r.quorumCount ?? '-'}/${votingTotal})` : '—';
      const ev = r.quotedEvPct !== undefined ? `${r.quotedEvPct >= 0 ? '+' : ''}${r.quotedEvPct.toFixed(1)}%` : '—';
      const pnlStr =
        r.status === 'pending'
          ? 'ABERTA'
          : `${(r.pnl ?? 0) >= 0 ? '+' : ''}$${(r.pnl ?? 0).toFixed(2)}`;
      lines.push(
        `| #${r.contractId} | ${tIn} | ${r.symbol} | ${getOriginLabel(r.origin)} | ${r.contractType} ${r.horizonLabel} | ${r.direction.toUpperCase()} | ${getRegimeLabelPt(r.regime)} | ${cons} | ${ev} | ${pricePair} | +${r.peakProfitPct.toFixed(1)}% / ${r.minProfitPct.toFixed(1)}% | ${r.exitReason || '—'} | ${pnlStr} |`
      );
    }
  }
  lines.push('');

  lines.push('## 7. Linha do Tempo de Eventos, Vetos & Decisões');
  lines.push('');
  if (events.length === 0) {
    lines.push('_Nenhum evento registrado._');
  } else {
    for (const ev of events.slice(0, 120)) {
      lines.push(`- **[${ev.timeLabel}] [${ev.kind.toUpperCase()}]** ${ev.summary} — ${ev.detail}`);
    }
  }

  return lines.join('\n');
}

export function buildStudyCsv(records: QuantTradeAuditRecord[]): string {
  const headers = [
    'ContractId',
    'Account',
    'EntryTimestamp',
    'ExitTimestamp',
    'HoldSeconds',
    'Symbol',
    'Origin',
    'Strategy',
    'ContractType',
    'Horizon',
    'Direction',
    'StakeUSD',
    'EntryPrice',
    'ExitPrice',
    'Status',
    'PnLUSD',
    'ROIPct',
    'PeakMFEPct',
    'MinMAEPct',
    'Regime',
    'KaufmanER',
    'RSI14',
    'ConsensusPct',
    'Quorum',
    'QuotedPayoutPct',
    'QuotedEvPct',
    'ExitReason',
  ];

  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };

  const rows = records.map((r) =>
    [
      r.contractId,
      r.accountType,
      r.entryTimestamp,
      r.exitTimestamp || '',
      r.holdSeconds ?? '',
      r.symbol,
      getOriginLabel(r.origin),
      r.strategyTag,
      r.contractType,
      r.horizonLabel,
      r.direction,
      r.stake.toFixed(2),
      r.entryPrice || '',
      r.exitPrice || '',
      r.status,
      r.pnl !== undefined ? r.pnl.toFixed(2) : '',
      r.roiPct !== undefined ? r.roiPct.toFixed(1) : '',
      r.peakProfitPct.toFixed(1),
      r.minProfitPct.toFixed(1),
      r.regime || '',
      r.kaufmanER !== undefined ? r.kaufmanER.toFixed(3) : '',
      r.rsi14 !== undefined ? r.rsi14.toFixed(1) : '',
      r.consensusPct ?? '',
      r.quorumCount ?? '',
      r.quotedPayoutPct !== undefined ? r.quotedPayoutPct.toFixed(1) : '',
      r.quotedEvPct !== undefined ? r.quotedEvPct.toFixed(1) : '',
      r.exitReason || '',
    ]
      .map(esc)
      .join(',')
  );

  return `\uFEFF${[headers.join(','), ...rows].join('\n')}`;
}
