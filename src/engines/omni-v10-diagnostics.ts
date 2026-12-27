// /src/engines/omni-v10-diagnostics.ts
// Fase E — Painel "Por que não operei" e consolidação para o relatório Post-Mortem JSON:
// - Contagem de bloqueios por filtro (custo, regime, Kelly, entropia, spike, trava de risco, conexão, stop/clamp, cooldown/limite)
// - Agrupamento por ativo e timeframe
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
  WhyNotTradedSummary,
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
  COOLDOWN_LIMITE: 'Cooldown / Limite de posição',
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

/** Classifica um registro bloqueado do Signal Ledger em sua categoria de filtro + detalhe medido vs limite. */
export function classifySignalBlock(
  rec: OmniV10SignalLedgerRecord,
  config: OmniV10RiskConfig
): { category: OmniV10BlockCategory; measuredVsLimit: string } {
  const text = (rec.blockedBy ?? '').toLowerCase();

  if (text.includes('custo') || text.includes('cost_r') || text.includes('spread acima') || text.includes('spread/atr')) {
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
    text.includes('cusum') ||
    text.includes('trava') ||
    text.includes('diári') ||
    text.includes('hwm') ||
    text.includes('conta real') ||
    text.includes('gate')
  ) {
    return {
      category: 'TRAVA_RISCO',
      measuredVsLimit: rec.blockedBy ?? 'trava diária ou governança ativa',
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
  if (text.includes('cooldown') || text.includes('limite de posição') || text.includes('simultâne')) {
    return {
      category: 'COOLDOWN_LIMITE',
      measuredVsLimit: `máx. ${config.maxConcurrentPositions} posição(ões) ou cooldown ativo`,
    };
  }
  if (text.includes('desarmado')) {
    return {
      category: 'DESARMADO',
      measuredVsLimit: 'motor automático desarmado pelo operador',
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

/** Constrói resumo estruturado "Por que não operei" a partir do Signal Ledger (para UI e Post-Mortem JSON). */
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

  const groupMap = new Map<
    string,
    {
      symbol: string;
      timeframe: OmniV10Timeframe;
      totalBlocked: number;
      totalExecuted: number;
      byFilter: Record<OmniV10BlockCategory, number>;
      latestTs: number;
      latestDetail: string | null;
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
        totalBlocked: 0,
        totalExecuted: 0,
        byFilter: emptyCategoryCounts(),
        latestTs: 0,
        latestDetail: null,
      };
      groupMap.set(groupKey, group);
    }

    if (rec.blockedBy) {
      totalBlocked += 1;
      group.totalBlocked += 1;
      const classified = classifySignalBlock(rec, config);
      filterCounts[classified.category] += 1;
      group.byFilter[classified.category] += 1;
      if (!lastDetailByFilter[classified.category]) {
        lastDetailByFilter[classified.category] = classified.measuredVsLimit;
      }
      if (rec.timestamp >= group.latestTs) {
        group.latestTs = rec.timestamp;
        group.latestDetail = classified.measuredVsLimit;
      }
    } else if (rec.action !== 'HOLD') {
      totalExecuted += 1;
      group.totalExecuted += 1;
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
        totalBlocked: g.totalBlocked,
        totalExecuted: g.totalExecuted,
        byFilter: g.byFilter,
        topBlocker,
        latestDetail: g.latestDetail,
      };
    })
    .sort((a, b) => b.totalBlocked - a.totalBlocked);

  return {
    totalEvaluations: records.length,
    totalExecuted,
    totalBlocked,
    byFilter,
    byAssetAndTimeframe,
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
  } = params;

  const costBlocked = liveCostToStopRatio > MAX_ALLOWED_COST_TO_STOP_RATIO;
  const entropyBlocked = telemetry.returnEntropy >= config.entropyMaxThreshold;
  const spikeBlocked = telemetry.regime === 'EXHAUSTION_SPIKE';
  const regimeBlocked = telemetry.recommendedStrategy === 'WAIT';
  const kellyBlocked = config.stakeMode === 'BAYESIAN_KELLY' && activeTrioSizing.shouldSkip;
  const riskLockBlocked = Boolean(hardLockReason) || championStatus === 'DEMOTED_NO_TRADE';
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
      label: 'Trava Diária / CUSUM',
      measuredValue: null,
      limitValue: config.dailyMaxLossUsd,
      unit: 'USD',
      comparisonText: hardLockReason
        ? hardLockReason
        : championStatus === 'DEMOTED_NO_TRADE'
        ? 'CUSUM rebaixou campeão para NÃO OPERAR'
        : `livre · stop diário -$${config.dailyMaxLossUsd.toFixed(0)}`,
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
