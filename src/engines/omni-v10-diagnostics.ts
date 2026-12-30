// /src/engines/omni-v10-diagnostics.ts
// Fase E — Painel "Por que não operei & Auditoria" e consolidação completa para estudos (Post-Mortem JSON):
// - Contagem de bloqueios por filtro (custo, regime, Kelly, entropia, spike, trava de risco, conexão, stop/clamp, cooldown/limite)
// - Agrupamento completo por (ativo, timeframe) e por timeframe com métricas de custo/Hurst/ER/entropia e taxa de execução
// - Normalização de motivos ruidosos (removendo variação numérica pontual) para estudo estatístico limpo
// - Auditoria dedicada de conflitos multi-timeframe no mesmo ativo e bloqueios de teto de risco aberto total
// - Formatação explícita do valor medido ao lado do limite (ex.: "custo 0,71 / máximo 0,10")

import type {
  BayesianKellySnapshot,
  OmniV10BlockCategory,
  OmniV10ConnectionState,
  OmniV10DataSource,
  OmniV10MeasuredConstraint,
  OmniV10QuantTelemetry,
  OmniV10RiskConfig,
  OmniV10SignalLedgerRecord,
  OmniV10Timeframe,
  WhyNotTradedAssetTimeframeRow,
  WhyNotTradedMultiTfConflictEvent,
  WhyNotTradedNormalizedReason,
  WhyNotTradedSummary,
  WhyNotTradedTimeframeRow,
} from '@/types/omni-desk-v10';
import { MAX_ALLOWED_COST_TO_STOP_RATIO, type TrioSizingResolution } from './omni-v10-quant-engine';

export const BLOCK_CATEGORY_LABELS: Record<OmniV10BlockCategory, string> = {
  CUSTO: 'Custo / Stop (> 0,10)',
  REGIME: 'Regime / Gatilho',
  KELLY: 'Kelly (f* ≤ 0)',
  ENTROPIA: 'Entropia elevada',
  SPIKE: 'Spike / Exaustão',
  TRAVA_RISCO: 'Trava de Risco / CUSUM',
  CONEXAO: 'Conexão / Feed',
  STOP_CLAMP: 'Stop / Multiplicador incoerente',
  COOLDOWN_LIMITE: 'Cooldown / Limite / Conflito TF',
  DESARMADO: 'Motor desarmado',
  OUTROS: 'Outros bloqueios',
};

const ALL_BLOCK_CATEGORIES: readonly OmniV10BlockCategory[] = [
  'CUSTO',
  'REGIME',
  'KELLY',
  'ENTROPIA',
  'SPIKE',
  'TRAVA_RISCO',
  'CONEXAO',
  'STOP_CLAMP',
  'COOLDOWN_LIMITE',
  'DESARMADO',
  'OUTROS',
] as const;

export function fmtPtBr(value: number, decimals = 2): string {
  return value.toFixed(decimals).replace('.', ',');
}

function emptyCategoryCounts(): Record<OmniV10BlockCategory, number> {
  return {
    CUSTO: 0,
    REGIME: 0,
    KELLY: 0,
    ENTROPIA: 0,
    SPIKE: 0,
    TRAVA_RISCO: 0,
    CONEXAO: 0,
    STOP_CLAMP: 0,
    COOLDOWN_LIMITE: 0,
    DESARMADO: 0,
    OUTROS: 0,
  };
}

/**
 * Normaliza motivos de bloqueio substituindo números voláteis (ex.: ER=0.37, H=0.51, 71.0%, $12.30)
 * por marcadores canônicos para que estudos estatísticos agrupem corretamente a causa raiz.
 */
export function normalizeBlockReasonForStudy(rawReason: string): { key: string; label: string } {
  const clean = rawReason.trim();
  const lower = clean.toLowerCase();

  if (lower.includes('conflito multi-timeframe')) {
    return {
      key: 'SAME_ASSET_MULTI_TF_CONFLICT',
      label: 'Conflito multi-timeframe no mesmo ativo (1 posição/ativo)',
    };
  }
  if (lower.includes('risco aberto total')) {
    return {
      key: 'TOTAL_OPEN_RISK_LIMIT',
      label: 'Limite global de risco aberto total (USD) excedido',
    };
  }
  if (lower.includes('limite global de posições')) {
    return {
      key: 'GLOBAL_POSITION_LIMIT',
      label: 'Limite global de posições simultâneas atingido',
    };
  }
  if (lower.includes('já existe posição aberta')) {
    return {
      key: 'SAME_ASSET_ALREADY_OPEN',
      label: 'Ativo já possui posição aberta',
    };
  }
  if (lower.includes('anti-correlação')) {
    return {
      key: 'ANTI_CORRELATION',
      label: 'Trava anti-correlação por classe de ativo',
    };
  }
  if (lower.includes('risco diário excedido')) {
    return {
      key: 'DAILY_RISK_LIMIT',
      label: 'Limite de perda diária máxima (incluindo risco aberto)',
    };
  }
  if (lower.includes('cost_r') || lower.includes('filtro de custo') || lower.includes('custo estimado')) {
    return {
      key: 'COST_TO_STOP_EXCEEDED',
      label: 'Custo / Stop acima do limite de 10% (cost_R > 0,10)',
    };
  }
  if (lower.includes('spread/atr') || lower.includes('spread acima')) {
    return {
      key: 'SPREAD_TO_ATR_EXCEEDED',
      label: 'Spread / ATR acima do limite configurado',
    };
  }
  if (lower.includes('zona neutra') || lower.includes('ruído') || lower.includes('regime neutro')) {
    return {
      key: 'REGIME_NEUTRAL_NOISE',
      label: 'Regime neutro / ruído (ER/Hurst/Kalman sem estrutura)',
    };
  }
  if (lower.includes('tendência ativa, aguardando')) {
    return {
      key: 'TREND_WAITING_TRIGGER',
      label: 'Tendência ativa aguardando gatilho em barra fechada',
    };
  }
  if (lower.includes('reversão') && lower.includes('aguardando')) {
    return {
      key: 'MEAN_REV_WAITING_TRIGGER',
      label: 'Reversão à média aguardando toque Keltner / Z-Score',
    };
  }
  if (lower.includes('entropia')) {
    return {
      key: 'ENTROPY_HIGH',
      label: 'Entropia de retornos acima do limite (mercado aleatório)',
    };
  }
  if (lower.includes('kelly') || lower.includes('f*')) {
    return {
      key: 'KELLY_NON_POSITIVE',
      label: 'Kelly Bayesiano bloqueou entrada (f* ≤ 0 ou stake < $1)',
    };
  }
  if (lower.includes('clamp') || lower.includes('multiplicador')) {
    return {
      key: 'STOP_CLAMP_OR_MULT',
      label: 'Stop clamp > 5% ou multiplicador incoerente',
    };
  }
  if (lower.includes('cooldown')) {
    return {
      key: 'POST_CLOSE_COOLDOWN',
      label: 'Cooldown pós-fechamento ativo',
    };
  }
  if (lower.includes('desarmado')) {
    return {
      key: 'ENGINE_DISARMED',
      label: 'Motor automático desarmado',
    };
  }

  // Fallback genérico: remove números voláteis preservando a estrutura textual
  const collapsed = clean
    .replace(/[+-]?\d+(?:[.,]\d+)?%?/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    key: `RAW:${collapsed.slice(0, 80)}`,
    label: collapsed.slice(0, 110),
  };
}

/** Classifica um registro bloqueado do Signal Ledger em sua categoria de filtro + detalhe medido vs limite. */
export function classifySignalBlock(
  rec: OmniV10SignalLedgerRecord,
  config: OmniV10RiskConfig
): { category: OmniV10BlockCategory; measuredVsLimit: string } {
  const text = (rec.blockedBy ?? '').toLowerCase();

  if (
    text.includes('custo') ||
    text.includes('cost_r') ||
    text.includes('spread acima') ||
    text.includes('spread/atr')
  ) {
    return {
      category: 'CUSTO',
      measuredVsLimit: `custo ${fmtPtBr(rec.costToStopRatio, 2)} / máximo ${fmtPtBr(MAX_ALLOWED_COST_TO_STOP_RATIO, 2)}`,
    };
  }
  if (text.includes('kelly') || text.includes('f*') || text.includes('stake zero')) {
    return {
      category: 'KELLY',
      measuredVsLimit: 'Kelly f* ≤ 0 / mínimo > 0 (ou stake ≥ $1,00)',
    };
  }
  if (text.includes('entropia') || rec.regime === 'ENTROPY_BLOCK') {
    return {
      category: 'ENTROPIA',
      measuredVsLimit: `entropia ${fmtPtBr(rec.returnEntropy, 3)} / máximo ${fmtPtBr(config.entropyMaxThreshold, 3)}`,
    };
  }
  if (text.includes('spike') || text.includes('exaust') || rec.regime === 'EXHAUSTION_SPIKE') {
    return {
      category: 'SPIKE',
      measuredVsLimit: 'volatilidade extrema / spike acima de 3,0σ',
    };
  }
  if (
    text.includes('risco aberto total') ||
    text.includes('risco diário') ||
    text.includes('cusum') ||
    text.includes('trava') ||
    text.includes('diári') ||
    text.includes('hwm') ||
    text.includes('conta real') ||
    text.includes('piloto real') ||
    text.includes('gate')
  ) {
    return {
      category: 'TRAVA_RISCO',
      measuredVsLimit: rec.blockedBy ?? 'trava diária, risco aberto ou governança ativa',
    };
  }
  if (
    text.includes('fallback') ||
    text.includes('conex') ||
    text.includes('websocket') ||
    text.includes('feed') ||
    rec.dataSource !== 'DERIV_WS'
  ) {
    return {
      category: 'CONEXAO',
      measuredVsLimit: `feed ${rec.dataSource} / exigido DERIV_WS`,
    };
  }
  if (text.includes('clamp') || text.includes('multiplicador') || text.includes('stop planejado')) {
    return {
      category: 'STOP_CLAMP',
      measuredVsLimit: 'desvio de stop > 5% ou nenhum multiplicador coerente',
    };
  }
  if (
    text.includes('conflito multi-timeframe') ||
    text.includes('já existe posição aberta') ||
    text.includes('limite global de posições') ||
    text.includes('anti-correlação') ||
    text.includes('em envio') ||
    text.includes('já processada') ||
    text.includes('cooldown') ||
    text.includes('limite de posição') ||
    text.includes('simultâne')
  ) {
    return {
      category: 'COOLDOWN_LIMITE',
      measuredVsLimit:
        rec.blockedBy && (text.includes('conflito') || text.includes('limite global') || text.includes('já existe'))
          ? rec.blockedBy
          : `máx. ${config.maxConcurrentPositions} posição(ões) ou cooldown ativo`,
    };
  }
  if (text.includes('desarmado') || text.includes('apenas monitoramento')) {
    return {
      category: 'DESARMADO',
      measuredVsLimit: rec.blockedBy ?? 'motor automático desarmado pelo operador',
    };
  }
  if (
    text.includes('regime') ||
    text.includes('neutro') ||
    text.includes('tendência') ||
    text.includes('consolidação') ||
    text.includes('gatilho') ||
    text.includes('aguardando') ||
    text.includes('timeframe')
  ) {
    return {
      category: 'REGIME',
      measuredVsLimit: `ER ${fmtPtBr(rec.kaufmanEr, 2)} (tend. ≥ ${fmtPtBr(config.erTrendThreshold, 2)} · rev. ≤ ${fmtPtBr(config.erRangeThreshold, 2)}) · H ${fmtPtBr(rec.hurstExponent, 2)}`,
    };
  }

  return {
    category: 'OUTROS',
    measuredVsLimit: rec.blockedBy ?? 'bloqueado',
  };
}

/** Constrói resumo estruturado completo "Por que não operei & Auditoria" a partir do Signal Ledger. */
export function buildWhyNotTradedSummary(
  records: OmniV10SignalLedgerRecord[],
  config: OmniV10RiskConfig
): WhyNotTradedSummary {
  const filterCounts = emptyCategoryCounts();
  const lastDetailByFilter: Record<OmniV10BlockCategory, string | null> = {
    CUSTO: null,
    REGIME: null,
    KELLY: null,
    ENTROPIA: null,
    SPIKE: null,
    TRAVA_RISCO: null,
    CONEXAO: null,
    STOP_CLAMP: null,
    COOLDOWN_LIMITE: null,
    DESARMADO: null,
    OUTROS: null,
  };

  let totalExecuted = 0;
  let totalBlocked = 0;
  let openRiskLimitBlocksCount = 0;
  let positionLimitBlocksCount = 0;

  const multiTfConflictEvents: WhyNotTradedMultiTfConflictEvent[] = [];

  const normalizedMap = new Map<
    string,
    {
      key: string;
      label: string;
      category: OmniV10BlockCategory;
      count: number;
      sampleRawReason: string;
      pairs: Set<string>;
    }
  >();

  const groupMap = new Map<
    string,
    {
      symbol: string;
      timeframe: OmniV10Timeframe;
      totalEvaluations: number;
      totalBlocked: number;
      totalExecuted: number;
      byFilter: Record<OmniV10BlockCategory, number>;
      latestTs: number;
      latestDetail: string | null;
      sumCostR: number;
      costRCount: number;
      maxCostR: number;
      sumHurst: number;
      sumEr: number;
      sumEntropy: number;
      metricsCount: number;
      sameAssetConflictCount: number;
      openRiskCapCount: number;
    }
  >();

  const tfMap = new Map<
    OmniV10Timeframe,
    {
      timeframe: OmniV10Timeframe;
      totalEvaluations: number;
      totalBlocked: number;
      totalExecuted: number;
      byFilter: Record<OmniV10BlockCategory, number>;
      sameAssetConflictCount: number;
    }
  >();

  for (const rec of records) {
    const tf: OmniV10Timeframe = rec.timeframe ?? 'M1';
    const groupKey = `${rec.symbol}::${tf}`;
    let group = groupMap.get(groupKey);
    if (!group) {
      group = {
        symbol: rec.symbol,
        timeframe: tf,
        totalEvaluations: 0,
        totalBlocked: 0,
        totalExecuted: 0,
        byFilter: emptyCategoryCounts(),
        latestTs: 0,
        latestDetail: null,
        sumCostR: 0,
        costRCount: 0,
        maxCostR: 0,
        sumHurst: 0,
        sumEr: 0,
        sumEntropy: 0,
        metricsCount: 0,
        sameAssetConflictCount: 0,
        openRiskCapCount: 0,
      };
      groupMap.set(groupKey, group);
    }

    let tfBucket = tfMap.get(tf);
    if (!tfBucket) {
      tfBucket = {
        timeframe: tf,
        totalEvaluations: 0,
        totalBlocked: 0,
        totalExecuted: 0,
        byFilter: emptyCategoryCounts(),
        sameAssetConflictCount: 0,
      };
      tfMap.set(tf, tfBucket);
    }

    group.totalEvaluations += 1;
    tfBucket.totalEvaluations += 1;

    if (Number.isFinite(rec.costToStopRatio) && rec.costToStopRatio > 0) {
      group.sumCostR += rec.costToStopRatio;
      group.costRCount += 1;
      if (rec.costToStopRatio > group.maxCostR) group.maxCostR = rec.costToStopRatio;
    }
    if (
      Number.isFinite(rec.hurstExponent) &&
      Number.isFinite(rec.kaufmanEr) &&
      Number.isFinite(rec.returnEntropy)
    ) {
      group.sumHurst += rec.hurstExponent;
      group.sumEr += rec.kaufmanEr;
      group.sumEntropy += rec.returnEntropy;
      group.metricsCount += 1;
    }

    if (rec.blockedBy) {
      totalBlocked += 1;
      group.totalBlocked += 1;
      tfBucket.totalBlocked += 1;
      const classified = classifySignalBlock(rec, config);
      filterCounts[classified.category] += 1;
      group.byFilter[classified.category] += 1;
      tfBucket.byFilter[classified.category] += 1;

      if (!lastDetailByFilter[classified.category]) {
        lastDetailByFilter[classified.category] = classified.measuredVsLimit;
      }
      if (rec.timestamp >= group.latestTs) {
        group.latestTs = rec.timestamp;
        group.latestDetail = classified.measuredVsLimit;
      }

      const lower = rec.blockedBy.toLowerCase();
      if (lower.includes('conflito multi-timeframe')) {
        group.sameAssetConflictCount += 1;
        tfBucket.sameAssetConflictCount += 1;
        multiTfConflictEvents.push({
          timestamp: rec.timestamp,
          symbol: rec.symbol,
          blockedTimeframe: tf,
          reason: rec.blockedBy,
          strategy: rec.strategy,
        });
      }
      if (lower.includes('risco aberto total')) {
        group.openRiskCapCount += 1;
        openRiskLimitBlocksCount += 1;
      }
      if (lower.includes('limite global de posições') || lower.includes('limite de posição')) {
        positionLimitBlocksCount += 1;
      }

      const norm = normalizeBlockReasonForStudy(rec.blockedBy);
      const prevNorm = normalizedMap.get(norm.key);
      if (prevNorm) {
        prevNorm.count += 1;
        prevNorm.pairs.add(groupKey);
      } else {
        normalizedMap.set(norm.key, {
          key: norm.key,
          label: norm.label,
          category: classified.category,
          count: 1,
          sampleRawReason: rec.blockedBy,
          pairs: new Set([groupKey]),
        });
      }
    } else if (rec.action !== 'HOLD') {
      totalExecuted += 1;
      group.totalExecuted += 1;
      tfBucket.totalExecuted += 1;
    }
  }

  const byFilter = {} as WhyNotTradedSummary['byFilter'];
  for (const cat of ALL_BLOCK_CATEGORIES) {
    const count = filterCounts[cat];
    byFilter[cat] = {
      label: BLOCK_CATEGORY_LABELS[cat],
      count,
      pct: totalBlocked > 0 ? Number(((count / totalBlocked) * 100).toFixed(1)) : 0,
      lastMeasuredVsLimit: lastDetailByFilter[cat],
    };
  }

  const byAssetAndTimeframe: WhyNotTradedAssetTimeframeRow[] = Array.from(groupMap.entries())
    .map(([key, g]) => {
      let topBlocker: OmniV10BlockCategory | null = null;
      let topCount = 0;
      for (const cat of ALL_BLOCK_CATEGORIES) {
        if (g.byFilter[cat] > topCount) {
          topCount = g.byFilter[cat];
          topBlocker = cat;
        }
      }
      return {
        key,
        symbol: g.symbol,
        timeframe: g.timeframe,
        totalEvaluations: g.totalEvaluations,
        totalBlocked: g.totalBlocked,
        totalExecuted: g.totalExecuted,
        executionRatePct:
          g.totalEvaluations > 0
            ? Number(((g.totalExecuted / g.totalEvaluations) * 100).toFixed(1))
            : 0,
        byFilter: g.byFilter,
        topBlocker,
        latestDetail: g.latestDetail,
        avgCostToStopRatio:
          g.costRCount > 0 ? Number((g.sumCostR / g.costRCount).toFixed(4)) : null,
        maxCostToStopRatio: g.costRCount > 0 ? Number(g.maxCostR.toFixed(4)) : null,
        avgHurst:
          g.metricsCount > 0 ? Number((g.sumHurst / g.metricsCount).toFixed(3)) : null,
        avgKaufmanEr:
          g.metricsCount > 0 ? Number((g.sumEr / g.metricsCount).toFixed(3)) : null,
        avgEntropy:
          g.metricsCount > 0 ? Number((g.sumEntropy / g.metricsCount).toFixed(3)) : null,
        sameAssetConflictCount: g.sameAssetConflictCount,
        openRiskCapCount: g.openRiskCapCount,
      };
    })
    .sort((a, b) => b.totalBlocked - a.totalBlocked);

  const tfOrder: Record<OmniV10Timeframe, number> = { M1: 0, M5: 1, M15: 2, H1: 3, H4: 4 };
  const byTimeframe: WhyNotTradedTimeframeRow[] = Array.from(tfMap.values())
    .map((tfItem) => {
      let topBlocker: OmniV10BlockCategory | null = null;
      let topCount = 0;
      for (const cat of ALL_BLOCK_CATEGORIES) {
        if (tfItem.byFilter[cat] > topCount) {
          topCount = tfItem.byFilter[cat];
          topBlocker = cat;
        }
      }
      return {
        timeframe: tfItem.timeframe,
        totalEvaluations: tfItem.totalEvaluations,
        totalBlocked: tfItem.totalBlocked,
        totalExecuted: tfItem.totalExecuted,
        executionRatePct:
          tfItem.totalEvaluations > 0
            ? Number(((tfItem.totalExecuted / tfItem.totalEvaluations) * 100).toFixed(1))
            : 0,
        topBlocker,
        costBlockedCount: tfItem.byFilter.CUSTO,
        sameAssetConflictCount: tfItem.sameAssetConflictCount,
      };
    })
    .sort((a, b) => tfOrder[a.timeframe] - tfOrder[b.timeframe]);

  const normalizedReasons: WhyNotTradedNormalizedReason[] = Array.from(normalizedMap.values())
    .map((item) => ({
      key: item.key,
      label: item.label,
      category: item.category,
      count: item.count,
      pct: totalBlocked > 0 ? Number(((item.count / totalBlocked) * 100).toFixed(1)) : 0,
      sampleRawReason: item.sampleRawReason,
      affectedPairs: Array.from(item.pairs).sort(),
    }))
    .sort((a, b) => b.count - a.count);

  return {
    totalEvaluations: records.length,
    totalExecuted,
    totalBlocked,
    byFilter,
    byAssetAndTimeframe,
    byTimeframe,
    normalizedReasons,
    multiTfConflicts: {
      count: multiTfConflictEvents.length,
      events: multiTfConflictEvents.slice(0, 200),
    },
    openRiskLimitBlocksCount,
    positionLimitBlocksCount,
  };
}

/** Gera lista em tempo real de cada filtro com valor medido ao lado do limite para a tela. */
export function buildLiveConstraintSnapshots(params: {
  telemetry: OmniV10QuantTelemetry;
  liveCostToStopRatio: number;
  activeTrioSizing: TrioSizingResolution;
  kellySnapshot: BayesianKellySnapshot;
  hardLockReason: string | null;
  connectionState: OmniV10ConnectionState;
  dataSource: OmniV10DataSource;
  config: OmniV10RiskConfig;
  armed: boolean;
  championStatus: 'ACTIVE' | 'DEMOTED_NO_TRADE';
  totalOpenRiskUsd?: number;
  maxOpenRiskUsd?: number;
  openPositionsCount?: number;
  effectiveMaxPositions?: number;
}): OmniV10MeasuredConstraint[] {
  const {
    telemetry,
    liveCostToStopRatio,
    activeTrioSizing,
    kellySnapshot,
    hardLockReason,
    connectionState,
    dataSource,
    config,
    armed,
    championStatus,
    totalOpenRiskUsd = 0,
    maxOpenRiskUsd = config.maxTotalOpenRiskUsd && config.maxTotalOpenRiskUsd > 0
      ? config.maxTotalOpenRiskUsd
      : config.dailyMaxLossUsd,
    openPositionsCount = 0,
    effectiveMaxPositions = config.maxConcurrentPositions,
  } = params;

  const costBlocked = liveCostToStopRatio > MAX_ALLOWED_COST_TO_STOP_RATIO;
  const entropyBlocked = telemetry.returnEntropy >= config.entropyMaxThreshold;
  const spikeBlocked = telemetry.regime === 'EXHAUSTION_SPIKE';
  const regimeBlocked = telemetry.recommendedStrategy === 'WAIT';
  const kellyBlocked = config.stakeMode === 'BAYESIAN_KELLY' && activeTrioSizing.shouldSkip;
  const openRiskBlocked = maxOpenRiskUsd > 0 && totalOpenRiskUsd >= maxOpenRiskUsd;
  const riskLockBlocked =
    Boolean(hardLockReason) || championStatus === 'DEMOTED_NO_TRADE' || openRiskBlocked;
  const connBlocked =
    dataSource !== 'DERIV_WS' ||
    connectionState === 'DISCONNECTED' ||
    connectionState === 'ERROR' ||
    connectionState === 'FALLBACK_SIM';

  return [
    {
      category: 'CUSTO',
      label: 'Custo / Stop',
      measuredValue: liveCostToStopRatio,
      limitValue: MAX_ALLOWED_COST_TO_STOP_RATIO,
      unit: 'razão',
      comparisonText: `custo ${fmtPtBr(liveCostToStopRatio, 2)} / máximo ${fmtPtBr(MAX_ALLOWED_COST_TO_STOP_RATIO, 2)}`,
      isBlocking: costBlocked,
    },
    {
      category: 'ENTROPIA',
      label: 'Entropia',
      measuredValue: telemetry.returnEntropy,
      limitValue: config.entropyMaxThreshold,
      unit: 'H_norm',
      comparisonText: `entropia ${fmtPtBr(telemetry.returnEntropy, 3)} / máximo ${fmtPtBr(config.entropyMaxThreshold, 3)}`,
      isBlocking: entropyBlocked,
    },
    {
      category: 'SPIKE',
      label: 'Spike ATR (Z)',
      measuredValue: telemetry.atrZScore,
      limitValue: 3.0,
      unit: 'σ',
      comparisonText: `ATR Z ${fmtPtBr(telemetry.atrZScore, 2)}σ / máximo 3,00σ`,
      isBlocking: spikeBlocked,
    },
    {
      category: 'REGIME',
      label: 'Regime & Spread/ATR',
      measuredValue: telemetry.spreadToAtrRatio,
      limitValue: config.maxSpreadToAtrRatio,
      unit: 'razão',
      comparisonText: telemetry.spreadBlocked
        ? `spread/ATR ${fmtPtBr(telemetry.spreadToAtrRatio, 2)} / máximo ${fmtPtBr(config.maxSpreadToAtrRatio, 2)}`
        : `${telemetry.regimeLabel} · ER ${fmtPtBr(telemetry.kaufmanEr, 2)} · H ${fmtPtBr(telemetry.hurstExponent, 2)}`,
      isBlocking: regimeBlocked || telemetry.spreadBlocked,
    },
    {
      category: 'KELLY',
      label: activeTrioSizing.isCollectionMode ? 'Dimensionamento (Coleta)' : 'Kelly Bayesiano',
      measuredValue: kellySnapshot.quarterKellyFraction,
      limitValue: 0,
      unit: 'f*',
      comparisonText: activeTrioSizing.isCollectionMode
        ? `coleta ${activeTrioSizing.trioSampleCount}/${activeTrioSizing.collectionMinTrades} · stake $${activeTrioSizing.stakeUsd.toFixed(2)}`
        : `f* ${fmtPtBr(kellySnapshot.quarterKellyFraction * 100, 1)}% · IC inf ${fmtPtBr(kellySnapshot.lowerCiExpectancyR, 2)}R / mínimo > 0,00R`,
      isBlocking: kellyBlocked,
    },
    {
      category: 'TRAVA_RISCO',
      label: 'Risco Aberto / Diário',
      measuredValue: totalOpenRiskUsd,
      limitValue: maxOpenRiskUsd,
      unit: 'USD',
      comparisonText: hardLockReason
        ? hardLockReason
        : championStatus === 'DEMOTED_NO_TRADE'
        ? 'CUSUM rebaixou campeão para NÃO OPERAR'
        : `risco aberto $${totalOpenRiskUsd.toFixed(2)} / $${maxOpenRiskUsd.toFixed(2)} · pos ${openPositionsCount}/${effectiveMaxPositions}`,
      isBlocking: riskLockBlocked,
    },
    {
      category: 'CONEXAO',
      label: 'Conexão / Motor',
      measuredValue: null,
      limitValue: null,
      unit: '',
      comparisonText: connBlocked
        ? `feed ${dataSource} (${connectionState}) / exigido DERIV_WS`
        : armed
        ? `DERIV_WS ativo · motor ARMADO`
        : `DERIV_WS ativo · motor DESARMADO`,
      isBlocking: connBlocked || !armed,
    },
  ];
}
