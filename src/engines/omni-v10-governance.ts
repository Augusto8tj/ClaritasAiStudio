// /src/engines/omni-v10-governance.ts
// Fase 2: Governança Adaptativa com Controle Estatístico Estrito
// - Ledger de Sinais em IndexedDB (registra todos os sinais, inclusive bloqueados, com custo, R líquido e dataSource)
// - Campeão x Desafiantes com promoção condicionada a amostra mínima e limite inferior bootstrap por blocos > 0
// - Detector de deriva CUSUM para rebaixamento automático do campeão para "não operar"
// - Versionamento de parâmetros com histórico completo e reversão (rollback) em 1 clique
// - Gate estrito Modo Demo -> Modo Real (mesma versão aprovada em OOS+Holdout + amostra Demo >= 1200 trades)

import type {
  AdaptiveGovernanceState,
  OmniV10ClosedTrade,
  OmniV10DataSource,
  OmniV10DemoTrioBucket,
  OmniV10ExecutableStrategy,
  OmniV10ExecutionMode,
  OmniV10ParamVersion,
  OmniV10Position,
  OmniV10RiskConfig,
  OmniV10SignalLedgerRecord,
  OmniV10SizingMode,
  OmniV10StrategyParamsSnapshot,
  OmniV10StrategyTag,
  OmniV10Timeframe,
  PersistedRealPilotState,
} from '@/types/omni-desk-v10';
import {
  computeCircularBlockBootstrapLowerCi,
  DEFAULT_COLLECTION_MIN_TRADES,
} from './omni-v10-quant-engine';
import { validateRealPilotOrder } from './omni-v10-real-pilot';

export const DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL = 1200;
const GOVERNANCE_STORAGE_KEY = 'claritas_omni_v10_governance_v1';
const IDB_NAME = 'apex_omni_v10_ledger_db';
const IDB_STORE = 'signal_ledger';
const IDB_VERSION = 1;

export function makeDemoTrioKey(
  symbol: string,
  strategy: OmniV10ExecutableStrategy,
  timeframe: OmniV10Timeframe = 'M1'
): string {
  return `${symbol.trim()}::${strategy}::${timeframe}`;
}

function makeLegacyDemoTrioKey(symbol: string, strategy: OmniV10ExecutableStrategy): string {
  return `${symbol.trim()}::${strategy}`;
}

export function isExecutableStrategy(
  strategy: OmniV10StrategyTag | 'WAIT' | null | undefined
): strategy is OmniV10ExecutableStrategy {
  return strategy === 'TREND_KALMAN_BREAKOUT' || strategy === 'MEAN_REV_KELTNER_OU';
}

export function getDemoTrioStats(
  version: OmniV10ParamVersion | undefined,
  symbol: string | null | undefined,
  strategy: OmniV10StrategyTag | 'WAIT' | null | undefined,
  timeframe: OmniV10Timeframe = 'M1'
): { tradesCount: number; netRSeries: number[]; lowerCiR: number } {
  if (!version || !symbol || !isExecutableStrategy(strategy)) {
    return { tradesCount: 0, netRSeries: [], lowerCiR: 0 };
  }
  const buckets = version.demoBuckets;
  const hasBuckets = Boolean(buckets && Object.keys(buckets).length > 0);
  if (hasBuckets) {
    const exactKey = makeDemoTrioKey(symbol, strategy, timeframe);
    const bucket =
      buckets![exactKey] ??
      (timeframe === 'M1' ? buckets![makeLegacyDemoTrioKey(symbol, strategy)] : undefined);
    if (!bucket) {
      return { tradesCount: 0, netRSeries: [], lowerCiR: 0 };
    }
    return {
      tradesCount: bucket.tradesCount,
      netRSeries: bucket.netRSeries,
      lowerCiR: bucket.lowerCiR,
    };
  }
  // Compatibilidade apenas quando a versão não possui `demoBuckets` populado (ex.: fixture legada)
  // e somente quando a quádrupla solicitada bate exatamente com (oosSymbol, oosStrategy, oosTimeframe ?? 'M1').
  const versionTf = version.oosTimeframe ?? 'M1';
  if (version.oosSymbol === symbol && version.oosStrategy === strategy && versionTf === timeframe) {
    return {
      tradesCount: version.demoTradesCount,
      netRSeries: version.demoNetRSeries,
      lowerCiR: version.demoLowerCiR,
    };
  }
  return { tradesCount: 0, netRSeries: [], lowerCiR: 0 };
}

/**
 * Fase A + B: Conta a amostra real (`DERIV_WS`) estritamente para a quádrupla (versão, ativo, estratégia, timeframe)
 * no modo atual, combinando os buckets persistidos em Demo com os trades fechados em memória.
 */
export function getTrioSampleForSizing(params: {
  executionMode: OmniV10ExecutionMode;
  version: OmniV10ParamVersion | undefined;
  closedTrades: OmniV10ClosedTrade[];
  symbol: string;
  strategy: OmniV10StrategyTag | 'WAIT' | null | undefined;
  timeframe?: OmniV10Timeframe;
}): {
  sampleCount: number;
  trioTrades: OmniV10ClosedTrade[];
  trioNetRSeries: number[];
} {
  const { executionMode, version, closedTrades, symbol, strategy, timeframe = 'M1' } = params;
  if (!symbol || !isExecutableStrategy(strategy)) {
    return { sampleCount: 0, trioTrades: [], trioNetRSeries: [] };
  }

  const versionId = version?.versionId;
  const matchingTrades = closedTrades.filter(
    (t) =>
      t.dataSource === 'DERIV_WS' &&
      t.mode === executionMode &&
      t.symbol === symbol &&
      t.strategyAtEntry === strategy &&
      (t.timeframe ?? 'M1') === timeframe &&
      (!versionId || (t.paramVersionId ?? versionId) === versionId)
  );

  if (executionMode === 'DERIV_API_DEMO') {
    const bucket = getDemoTrioStats(version, symbol, strategy, timeframe);
    const sampleCount = Math.max(bucket.tradesCount, matchingTrades.length);
    const trioNetRSeries =
      bucket.netRSeries.length >= matchingTrades.length
        ? bucket.netRSeries
        : matchingTrades.map((t) => t.rMultiple);
    return { sampleCount, trioTrades: matchingTrades, trioNetRSeries };
  }

  if (executionMode === 'DERIV_API_REAL' || executionMode === 'DERIV_API_REAL_PILOT') {
    const demoBucket = getDemoTrioStats(version, symbol, strategy, timeframe);
    const realSeries = matchingTrades.map((t) => t.rMultiple);
    const combinedSeries =
      realSeries.length > 0 ? [...demoBucket.netRSeries, ...realSeries] : demoBucket.netRSeries;
    return {
      sampleCount: demoBucket.tradesCount + matchingTrades.length,
      trioTrades: matchingTrades,
      trioNetRSeries: combinedSeries,
    };
  }

  // DERIV_LIVE_PAPER: amostra estritamente dos trades Paper DERIV_WS desta quádrupla
  return {
    sampleCount: matchingTrades.length,
    trioTrades: matchingTrades,
    trioNetRSeries: matchingTrades.map((t) => t.rMultiple),
  };
}

export function isProtectedParamVersion(
  version: OmniV10ParamVersion,
  championVersionId?: string
): boolean {
  if (version.versionId === championVersionId) return true;
  if (version.oosValidated) return true;
  if (version.demoTradesCount > 0) return true;
  if (version.demoBuckets && Object.values(version.demoBuckets).some((b) => b.tradesCount > 0)) {
    return true;
  }
  return false;
}

/**
 * Nunca descarta versões validadas (OOS validado, com trades Demo ou campeã atual).
 * Apenas versões rascunho não validadas excedendo `maxUnvalidated` são podadas.
 */
export function pruneParamVersions(
  versions: OmniV10ParamVersion[],
  championVersionId: string,
  maxUnvalidated = 25
): OmniV10ParamVersion[] {
  let unvalidatedKept = 0;
  const result: OmniV10ParamVersion[] = [];
  for (const v of versions) {
    if (isProtectedParamVersion(v, championVersionId)) {
      result.push(v);
    } else if (unvalidatedKept < maxUnvalidated) {
      result.push(v);
      unvalidatedKept += 1;
    }
  }
  return result;
}

function nextRevisionNumber(versions: OmniV10ParamVersion[]): number {
  let maxNum = versions.length;
  for (const v of versions) {
    const match = /-r(\d+)$/.exec(v.versionId);
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return maxNum + 1;
}

export function extractStrategyParamsSnapshot(
  config: OmniV10RiskConfig
): OmniV10StrategyParamsSnapshot {
  return {
    bankrollUsd: config.bankrollUsd,
    stakeMode: config.stakeMode,
    fixedStakeUsd: config.fixedStakeUsd,
    maxKellyRiskPct: config.maxKellyRiskPct,
    collectionMinTrades: config.collectionMinTrades ?? DEFAULT_COLLECTION_MIN_TRADES,
    multiplierOverride: config.multiplierOverride,
    maxConcurrentPositions: config.maxConcurrentPositions,
    dailyMaxLossUsd: config.dailyMaxLossUsd,
    dailyProfitTargetUsd: config.dailyProfitTargetUsd,
    hwmProfitLockEnabled: config.hwmProfitLockEnabled,
    hwmLockMinProfitUsd: config.hwmLockMinProfitUsd,
    consecutiveLossLimit: config.consecutiveLossLimit,
    cooldownMinutes: config.cooldownMinutes,
    paperSlippageBps: config.paperSlippageBps,
    erTrendThreshold: config.erTrendThreshold,
    erRangeThreshold: config.erRangeThreshold,
    entropyMaxThreshold: config.entropyMaxThreshold,
    maxSpreadToAtrRatio: config.maxSpreadToAtrRatio,
    atrStopMult: config.atrStopMult,
    atrTakeProfitMult: config.atrTakeProfitMult,
    trailingAtrMult: config.trailingAtrMult,
    breakEvenTriggerR: config.breakEvenTriggerR,
  };
}

export function areGovernedSnapshotsEqual(
  a: OmniV10StrategyParamsSnapshot,
  b: OmniV10StrategyParamsSnapshot
): boolean {
  const keys = Array.from(
    new Set([...Object.keys(a), ...Object.keys(b)])
  ) as Array<keyof OmniV10StrategyParamsSnapshot>;
  for (const k of keys) {
    const va = k === 'collectionMinTrades' ? (a[k] ?? DEFAULT_COLLECTION_MIN_TRADES) : a[k];
    const vb = k === 'collectionMinTrades' ? (b[k] ?? DEFAULT_COLLECTION_MIN_TRADES) : b[k];
    if (va !== vb) return false;
  }
  return true;
}

export function evaluateRealModeGate(
  version: OmniV10ParamVersion | undefined,
  demoTradesRequired: number = DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL,
  target?: {
    symbol?: string;
    strategy?: OmniV10StrategyTag | 'WAIT';
    timeframe?: OmniV10Timeframe;
  }
): { eligible: boolean; reason: string } {
  if (!version) {
    return {
      eligible: false,
      reason: 'Nenhuma versão de parâmetros campeã ativa.',
    };
  }
  if (version.status === 'DEMOTED') {
    return {
      eligible: false,
      reason: 'Versão campeã foi rebaixada por degradação estatística (CUSUM) — modo "não operar".',
    };
  }
  if (
    !version.oosValidated ||
    version.oosTrades < 200 ||
    version.oosLowerCiR <= 0 ||
    version.holdoutLowerCiR <= 0 ||
    !version.oosSymbol ||
    !isExecutableStrategy(version.oosStrategy)
  ) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: esta versão (${version.versionId}) precisa passar na Validação Profunda OOS + Holdout (>= 200 trades OOS, CI inferior > 0, ativo, estratégia e timeframe definidos) e depois completar ${demoTradesRequired} trades em Demo na mesma quádrupla.`,
    };
  }
  const validatedTimeframe: OmniV10Timeframe = version.oosTimeframe ?? 'M1';
  if (target?.symbol && target.symbol !== version.oosSymbol) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: ativo atual (${target.symbol}) difere do ativo validado (${version.oosSymbol}) para a versão ${version.versionId}.`,
    };
  }
  if (target?.timeframe && target.timeframe !== validatedTimeframe) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: timeframe atual (${target.timeframe}) difere do timeframe validado (${validatedTimeframe}) para a versão ${version.versionId}. Aprovação em um timeframe não vale para outro.`,
    };
  }
  if (target?.strategy) {
    if (target.strategy === 'WAIT') {
      return {
        eligible: false,
        reason: `Modo Real bloqueado: estratégia atual em espera (WAIT); versão ${version.versionId} foi validada para ${version.oosStrategy} (${validatedTimeframe}).`,
      };
    }
    if (target.strategy !== 'MANUAL' && target.strategy !== version.oosStrategy) {
      return {
        eligible: false,
        reason: `Modo Real bloqueado: estratégia atual (${target.strategy}) difere da estratégia validada (${version.oosStrategy}) para a versão ${version.versionId}.`,
      };
    }
  }

  // Item 1 (v2) + Fase B: Gate conta ESTRITAMENTE os trades Demo da mesma quádrupla (versão, ativo, estratégia, timeframe)
  const trioStats = getDemoTrioStats(version, version.oosSymbol, version.oosStrategy, validatedTimeframe);
  if (trioStats.tradesCount < demoTradesRequired) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: ${trioStats.tradesCount}/${demoTradesRequired} trades em DERIV_API_DEMO concluídos para (${version.versionId} · ${version.oosSymbol} · ${version.oosStrategy} · ${validatedTimeframe}).`,
    };
  }
  const lowerCi =
    trioStats.netRSeries.length >= 20
      ? computeCircularBlockBootstrapLowerCi(trioStats.netRSeries, 5, 300, 0.05, 1919)
      : trioStats.lowerCiR;
  if (lowerCi <= 0) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: limite inferior do bootstrap por blocos em Demo para (${version.oosSymbol} · ${version.oosStrategy} · ${validatedTimeframe}) está em ${lowerCi.toFixed(3)}R (precisa ser > 0).`,
    };
  }
  return {
    eligible: true,
    reason: `Quádrupla (${version.versionId} · ${version.oosSymbol} · ${version.oosStrategy} · ${validatedTimeframe}) validada em OOS+Holdout e ${trioStats.tradesCount} trades Demo (CI inferior +${lowerCi.toFixed(3)}R).`,
  };
}

/**
 * Item 1 + Item 3 + Fase A + Fase B: Gate único obrigatório antes de enviar qualquer ordem em `openOrder`.
 * Em DERIV_API_REAL exige SEMPRE `realModeGate.eligible` (com quádrupla versão+ativo+estratégia+timeframe validada)
 * E `realModeConfirmed === true`, INCLUSIVE para ordens `MANUAL`, e bloqueia estritamente `COLETA`.
 */
export function validateOrderExecutionGate(params: {
  mode: OmniV10ExecutionMode;
  symbol: string;
  strategy: OmniV10StrategyTag;
  timeframe?: OmniV10Timeframe;
  governance: AdaptiveGovernanceState;
  realModeConfirmed: boolean;
  sizingMode?: OmniV10SizingMode;
  /** Campos obrigatórios quando mode === 'DERIV_API_REAL_PILOT'. */
  realPilotState?: PersistedRealPilotState;
  realPilotConfirmed?: boolean;
  openPositions?: ReadonlyArray<
    Pick<OmniV10Position, 'mode' | 'plannedRiskUsd' | 'stopLossUsd' | 'commissionUsd' | 'stakeUsd'> & { contractId?: number | null }
  >;
  proposedStakeUsd?: number;
  proposedNewRiskUsd?: number;
  dataSource?: OmniV10DataSource;
}): { allowed: boolean; reason: string | null } {
  const { mode, symbol, strategy, timeframe, governance, realModeConfirmed, sizingMode } = params;

  if (mode === 'DERIV_API_REAL_PILOT') {
    if (sizingMode === 'COLETA') {
      return {
        allowed: false,
        reason: 'Piloto Real bloqueado: modo coleta (COLETA) nunca é permitido em conta real.',
      };
    }
    if (governance.championStatus === 'DEMOTED_NO_TRADE') {
      return {
        allowed: false,
        reason: 'Piloto Real bloqueado: campeão rebaixado pelo CUSUM (não operar).',
      };
    }
    if (!params.realPilotState) {
      return {
        allowed: false,
        reason: 'Piloto Real bloqueado: estado persistente do piloto ausente.',
      };
    }
    return validateRealPilotOrder({
      state: params.realPilotState,
      pilotSessionConfirmed: Boolean(params.realPilotConfirmed),
      openPositions: params.openPositions ?? [],
      proposedStakeUsd: params.proposedStakeUsd ?? params.realPilotState.config.stakeUsd,
      proposedNewRiskUsd: params.proposedNewRiskUsd ?? params.realPilotState.config.stakeUsd,
      dataSource: params.dataSource ?? 'DERIV_WS',
      sizingMode,
    });
  }

  if (mode !== 'DERIV_API_REAL') {
    return { allowed: true, reason: null };
  }
  // Fase A: Modo coleta NUNCA é permitido em DERIV_API_REAL, em nenhuma circunstância.
  if (sizingMode === 'COLETA') {
    return {
      allowed: false,
      reason: 'Ordem em Conta Real bloqueada: modo coleta (COLETA) nunca é permitido em DERIV_API_REAL.',
    };
  }
  if (governance.championStatus === 'DEMOTED_NO_TRADE') {
    return {
      allowed: false,
      reason: 'Ordem em Conta Real bloqueada: campeão rebaixado pelo CUSUM (não operar).',
    };
  }
  const champ = governance.versions.find((v) => v.versionId === governance.championVersionId);
  const gate = evaluateRealModeGate(champ, governance.demoTradesRequired, {
    symbol,
    strategy,
    timeframe,
  });
  if (!gate.eligible) {
    return { allowed: false, reason: gate.reason };
  }
  if (!realModeConfirmed) {
    return {
      allowed: false,
      reason:
        'Ordem em Conta Real bloqueada: confirmação explícita de operação real (realModeConfirmed) é obrigatória, inclusive para ordens manuais.',
    };
  }
  return { allowed: true, reason: null };
}

/**
 * Qualquer mudança em parâmetro de estratégia OU risco:
 * - Se existir versão com parâmetros idênticos, REUTILIZA essa versão (preservando validações/Demo) e desarma o motor.
 * - Caso contrário, cria nova versão não validada (zerando OOS e Demo), desarma o motor e revoga `realModeConfirmed`.
 */
export function applyGovernedConfigChange(params: {
  prevConfig: OmniV10RiskConfig;
  nextConfig: OmniV10RiskConfig;
  governance: AdaptiveGovernanceState;
  armed: boolean;
  realModeConfirmed: boolean;
  reasonLabel?: string;
}): {
  config: OmniV10RiskConfig;
  governance: AdaptiveGovernanceState;
  armed: boolean;
  realModeConfirmed: boolean;
  versionCreated: boolean;
  versionReused: boolean;
} {
  const { prevConfig, nextConfig, governance, armed, realModeConfirmed, reasonLabel } = params;
  const prevSnap = extractStrategyParamsSnapshot(prevConfig);
  const nextSnap = extractStrategyParamsSnapshot(nextConfig);

  if (areGovernedSnapshotsEqual(prevSnap, nextSnap)) {
    return {
      config: nextConfig,
      governance,
      armed,
      realModeConfirmed,
      versionCreated: false,
      versionReused: false,
    };
  }

  const existingMatch = governance.versions.find((v) => areGovernedSnapshotsEqual(v.params, nextSnap));
  const nextGov = registerParamVersion(governance, {
    label: reasonLabel ?? 'Alteração de Parâmetro/Risco',
    source: 'MANUAL_EDIT',
    params: nextSnap,
    note: 'Nova versão criada automaticamente após alteração em parâmetro de estratégia ou risco (não validada).',
  });

  return {
    config: nextConfig,
    governance: nextGov,
    armed: false,
    realModeConfirmed: false,
    versionCreated: !existingMatch,
    versionReused: Boolean(existingMatch),
  };
}

export function createInitialAdaptiveGovernanceState(
  config: OmniV10RiskConfig,
  demoTradesRequired: number = DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL
): AdaptiveGovernanceState {
  const initialVersion: OmniV10ParamVersion = {
    versionId: 'v10.3-base',
    label: 'Kalman Alpha Base (v10.3)',
    createdAt: Date.now(),
    source: 'DEFAULT',
    params: extractStrategyParamsSnapshot(config),
    status: 'CHAMPION',
    parentVersionId: null,
    oosValidated: false,
    oosSymbol: null,
    oosStrategy: null,
    oosTrades: 0,
    oosLowerCiR: 0,
    holdoutLowerCiR: 0,
    demoTradesCount: 0,
    demoNetRSeries: [],
    demoLowerCiR: 0,
    demoBuckets: {},
  };

  const gate = evaluateRealModeGate(initialVersion, demoTradesRequired);

  return {
    championVersionId: initialVersion.versionId,
    championStatus: 'ACTIVE',
    cusumScore: 0,
    cusumThreshold: 4.5,
    cusumTriggered: false,
    demotionReason: null,
    realModeEligible: gate.eligible,
    realModeGateReason: gate.reason,
    demoTradesRequired,
    demoTradesCompleted: 0,
    versions: [initialVersion],
  };
}

export function loadAdaptiveGovernanceState(
  config: OmniV10RiskConfig
): AdaptiveGovernanceState {
  if (typeof window === 'undefined') return createInitialAdaptiveGovernanceState(config);
  try {
    const raw = window.localStorage.getItem(GOVERNANCE_STORAGE_KEY);
    if (!raw) return createInitialAdaptiveGovernanceState(config);
    const parsed = JSON.parse(raw) as AdaptiveGovernanceState;
    if (!parsed || !Array.isArray(parsed.versions) || parsed.versions.length === 0) {
      return createInitialAdaptiveGovernanceState(config);
    }

    // Migração segura: versões legadas sem `demoBuckets` só preservam contagem se tiverem trio (ativo, estratégia) explícito
    const normalizedVersions: OmniV10ParamVersion[] = parsed.versions.map((v) => {
      if (v.demoBuckets && typeof v.demoBuckets === 'object') {
        return v;
      }
      if (v.demoTradesCount > 0 && v.oosSymbol && isExecutableStrategy(v.oosStrategy)) {
        const tf: OmniV10Timeframe = v.oosTimeframe ?? 'M1';
        const key = makeDemoTrioKey(v.oosSymbol, v.oosStrategy, tf);
        return {
          ...v,
          oosTimeframe: tf,
          demoBuckets: {
            [key]: {
              symbol: v.oosSymbol,
              strategy: v.oosStrategy,
              timeframe: tf,
              tradesCount: v.demoTradesCount,
              netRSeries: Array.isArray(v.demoNetRSeries) ? v.demoNetRSeries : [],
              lowerCiR: v.demoLowerCiR ?? 0,
              lastTradeAt: v.createdAt,
            },
          },
        };
      }
      return {
        ...v,
        demoTradesCount: 0,
        demoNetRSeries: [],
        demoLowerCiR: 0,
        demoBuckets: {},
      };
    });

    const champ =
      normalizedVersions.find((v) => v.versionId === parsed.championVersionId) ??
      normalizedVersions[0];
    const reqTrades = parsed.demoTradesRequired || DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL;
    const gate = evaluateRealModeGate(champ, reqTrades);
    const trioStats = getDemoTrioStats(champ, champ.oosSymbol, champ.oosStrategy, champ.oosTimeframe ?? 'M1');

    return {
      ...parsed,
      versions: normalizedVersions,
      realModeEligible: gate.eligible,
      realModeGateReason: gate.reason,
      demoTradesCompleted: trioStats.tradesCount,
    };
  } catch {
    return createInitialAdaptiveGovernanceState(config);
  }
}

export function saveAdaptiveGovernanceState(state: AdaptiveGovernanceState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GOVERNANCE_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

/**
 * Avaliação estatística Campeão x Desafiante:
 * Promove SOMENTE se ambos tiverem amostra mínima (`minSampleSize`) em dados reais DERIV_WS
 * e o limite inferior do bootstrap por blocos da diferença (desafiante - campeão) for > 0.
 * Regra absoluta: nunca afrouxa filtros por falta de trades.
 */
export function evaluateChampionPromotion(params: {
  championNetR: number[];
  challengerNetR: number[];
  minSampleSize?: number;
  alpha?: number;
}): {
  shouldPromote: boolean;
  sampleSize: number;
  meanDiffR: number;
  diffLowerCiR: number;
  reason: string;
} {
  const { championNetR, challengerNetR, minSampleSize = 30, alpha = 0.05 } = params;
  const n = Math.min(championNetR.length, challengerNetR.length);
  if (n < minSampleSize) {
    return {
      shouldPromote: false,
      sampleSize: n,
      meanDiffR: 0,
      diffLowerCiR: 0,
      reason: `Amostra pareada insuficiente (${n}/${minSampleSize} trades em DERIV_WS) — mantendo campeão atual.`,
    };
  }

  // Diferença pareada nos últimos n trades reais
  const diffs: number[] = [];
  for (let i = 0; i < n; i += 1) {
    diffs.push(challengerNetR[challengerNetR.length - n + i] - championNetR[championNetR.length - n + i]);
  }
  const meanDiffR = diffs.reduce((s, d) => s + d, 0) / n;
  const blockSize = Math.max(2, Math.round(Math.pow(n, 1 / 3)));
  const diffLowerCiR = computeCircularBlockBootstrapLowerCi(diffs, blockSize, 300, alpha, 4049);

  if (diffLowerCiR > 0) {
    return {
      shouldPromote: true,
      sampleSize: n,
      meanDiffR: Number(meanDiffR.toFixed(3)),
      diffLowerCiR: Number(diffLowerCiR.toFixed(3)),
      reason: `Desafiante aprovado estatisticamente: ΔE(R)=+${meanDiffR.toFixed(3)}R (CI inferior por blocos +${diffLowerCiR.toFixed(3)}R > 0 em n=${n}).`,
    };
  }

  return {
    shouldPromote: false,
    sampleSize: n,
    meanDiffR: Number(meanDiffR.toFixed(3)),
    diffLowerCiR: Number(diffLowerCiR.toFixed(3)),
    reason: `Sem superioridade estatística comprovada: ΔE(R)=${meanDiffR >= 0 ? '+' : ''}${meanDiffR.toFixed(3)}R, CI inferior ${diffLowerCiR.toFixed(3)}R <= 0.`,
  };
}

/**
 * Detector CUSUM unilateral de degradação de expectância líquida (Page-Hinkley / CUSUM).
 * Acumula quedas abaixo de (referenceExpectancyR - slackK). Se ultrapassar thresholdH,
 * rebaixa automaticamente o campeão para estado "não operar" (DEMOTED_NO_TRADE).
 */
export function evaluateChampionCusumDrift(
  recentNetRSeries: number[],
  opts?: {
    referenceExpectancyR?: number;
    slackK?: number;
    thresholdH?: number;
  }
): {
  cusumScore: number;
  thresholdH: number;
  shouldDemote: boolean;
  reason: string | null;
} {
  const referenceExpectancyR = opts?.referenceExpectancyR ?? 0.05;
  const slackK = opts?.slackK ?? 0.15;
  const thresholdH = opts?.thresholdH ?? 4.5;

  let s = 0;
  for (const r of recentNetRSeries) {
    const lossSignal = referenceExpectancyR - r - slackK;
    s = Math.max(0, s + lossSignal);
  }

  const cusumScore = Number(s.toFixed(3));
  const shouldDemote = cusumScore >= thresholdH;
  return {
    cusumScore,
    thresholdH,
    shouldDemote,
    reason: shouldDemote
      ? `CUSUM de degradação atingiu ${cusumScore.toFixed(2)} >= ${thresholdH.toFixed(2)} — campeão rebaixado automaticamente para modo "não operar".`
      : null,
  };
}

export function registerParamVersion(
  state: AdaptiveGovernanceState,
  input: {
    label: string;
    source: OmniV10ParamVersion['source'];
    params: OmniV10StrategyParamsSnapshot;
    note?: string;
  }
): AdaptiveGovernanceState {
  // Item 3B: Reutiliza versão existente se os parâmetros forem idênticos (sem duplicar e preservando validações/Demo)
  const existing = state.versions.find((v) => areGovernedSnapshotsEqual(v.params, input.params));
  if (existing) {
    if (existing.versionId === state.championVersionId) {
      return state;
    }
    const updatedVersions: OmniV10ParamVersion[] = state.versions.map((v) => {
      if (v.versionId === existing.versionId) {
        return v.status === 'DEMOTED' ? v : { ...v, status: 'CHAMPION' as const };
      }
      if (v.versionId === state.championVersionId && v.status === 'CHAMPION') {
        return { ...v, status: 'CANDIDATE' as const };
      }
      return v;
    });
    const activeReused = updatedVersions.find((v) => v.versionId === existing.versionId)!;
    const isDemoted = activeReused.status === 'DEMOTED';
    const gate = evaluateRealModeGate(activeReused, state.demoTradesRequired);
    const trioStats = getDemoTrioStats(activeReused, activeReused.oosSymbol, activeReused.oosStrategy);

    return {
      ...state,
      championVersionId: activeReused.versionId,
      championStatus: isDemoted ? 'DEMOTED_NO_TRADE' : 'ACTIVE',
      cusumScore: 0,
      cusumTriggered: isDemoted,
      demotionReason: isDemoted ? state.demotionReason ?? 'Versão previamente rebaixada pelo CUSUM.' : null,
      realModeEligible: gate.eligible,
      realModeGateReason: gate.reason,
      demoTradesCompleted: trioStats.tradesCount,
      versions: updatedVersions,
    };
  }

  const nextIndex = nextRevisionNumber(state.versions);
  const newVersion: OmniV10ParamVersion = {
    versionId: `v10.3-r${nextIndex}`,
    label: input.label,
    createdAt: Date.now(),
    source: input.source,
    params: { ...input.params },
    status: 'CHAMPION',
    parentVersionId: state.championVersionId,
    oosValidated: false,
    oosSymbol: null,
    oosStrategy: null,
    oosTrades: 0,
    oosLowerCiR: 0,
    holdoutLowerCiR: 0,
    demoTradesCount: 0,
    demoNetRSeries: [],
    demoLowerCiR: 0,
    demoBuckets: {},
    note: input.note,
  };

  // Item 3C: Nunca descarta versões validadas ou com histórico Demo ao podar rascunhos
  const updatedVersions = pruneParamVersions(
    [
      newVersion,
      ...state.versions.map((v) =>
        v.versionId === state.championVersionId && v.status === 'CHAMPION'
          ? { ...v, status: 'CANDIDATE' as const }
          : v
      ),
    ],
    newVersion.versionId,
    25
  );

  const gate = evaluateRealModeGate(newVersion, state.demoTradesRequired);

  return {
    ...state,
    championVersionId: newVersion.versionId,
    championStatus: 'ACTIVE',
    cusumScore: 0,
    cusumTriggered: false,
    demotionReason: null,
    realModeEligible: gate.eligible,
    realModeGateReason: gate.reason,
    demoTradesCompleted: 0,
    versions: updatedVersions,
  };
}

export function rollbackToParamVersion(
  state: AdaptiveGovernanceState,
  targetVersionId: string
): AdaptiveGovernanceState {
  const target = state.versions.find((v) => v.versionId === targetVersionId);
  if (!target) return state;

  const updatedVersions: OmniV10ParamVersion[] = state.versions.map((v) => {
    if (v.versionId === targetVersionId) {
      return { ...v, status: 'CHAMPION' as const };
    }
    if (v.versionId === state.championVersionId) {
      return { ...v, status: 'REVERTED' as const };
    }
    return v;
  });

  const restored = updatedVersions.find((v) => v.versionId === targetVersionId)!;
  const gate = evaluateRealModeGate(restored, state.demoTradesRequired);
  const trioStats = getDemoTrioStats(restored, restored.oosSymbol, restored.oosStrategy);

  return {
    ...state,
    championVersionId: targetVersionId,
    championStatus: 'ACTIVE',
    cusumScore: 0,
    cusumTriggered: false,
    demotionReason: null,
    realModeEligible: gate.eligible,
    realModeGateReason: gate.reason,
    demoTradesCompleted: trioStats.tradesCount,
    versions: updatedVersions,
  };
}

export function recordOosValidationOnChampion(
  state: AdaptiveGovernanceState,
  summary: {
    symbol: string;
    strategy?: OmniV10StrategyTag | 'WAIT';
    timeframe?: OmniV10Timeframe;
    passedDeepValidation: boolean;
    oosTrades: number;
    oosLowerCiR: number;
    holdoutLowerCiR: number;
  }
): AdaptiveGovernanceState {
  const validStrategy = isExecutableStrategy(summary.strategy) ? summary.strategy : null;
  const validatedTf: OmniV10Timeframe = summary.timeframe ?? 'M1';
  const updatedVersions = state.versions.map((v) => {
    if (v.versionId !== state.championVersionId) return v;
    const buckets = v.demoBuckets ?? {};
    // Sincroniza campos planos com o bucket EXATO da quádrupla (versão, ativo, estratégia, timeframe) recém-validada
    const matchingBucket =
      validStrategy
        ? buckets[makeDemoTrioKey(summary.symbol, validStrategy, validatedTf)] ??
          (validatedTf === 'M1' ? buckets[makeLegacyDemoTrioKey(summary.symbol, validStrategy)] : undefined)
        : undefined;
    return {
      ...v,
      oosValidated: summary.passedDeepValidation && validStrategy !== null,
      oosSymbol: summary.symbol,
      oosStrategy: validStrategy,
      oosTimeframe: validatedTf,
      oosTrades: summary.oosTrades,
      oosLowerCiR: summary.oosLowerCiR,
      holdoutLowerCiR: summary.holdoutLowerCiR,
      demoTradesCount: matchingBucket?.tradesCount ?? 0,
      demoNetRSeries: matchingBucket?.netRSeries ?? [],
      demoLowerCiR: matchingBucket?.lowerCiR ?? 0,
      demoBuckets: buckets,
    };
  });
  const champ = updatedVersions.find((v) => v.versionId === state.championVersionId);
  const gate = evaluateRealModeGate(champ, state.demoTradesRequired, {
    symbol: summary.symbol,
    strategy: validStrategy ?? undefined,
    timeframe: validatedTf,
  });
  const trioStats = getDemoTrioStats(champ, summary.symbol, validStrategy, validatedTf);
  return {
    ...state,
    versions: updatedVersions,
    realModeEligible: gate.eligible,
    realModeGateReason: gate.reason,
    demoTradesCompleted: trioStats.tradesCount,
  };
}

export function recordClosedTradeInGovernance(
  state: AdaptiveGovernanceState,
  trade: {
    mode: OmniV10ExecutionMode;
    dataSource: 'DERIV_WS' | 'FALLBACK_SIM';
    netR: number;
    symbol?: string;
    strategy?: OmniV10StrategyTag;
    timeframe?: OmniV10Timeframe;
  }
): AdaptiveGovernanceState {
  // Fase 0.1 + 2: só considera trades em dados reais DERIV_WS
  if (trade.dataSource !== 'DERIV_WS') return state;
  // Item 4: trades MANUAL nunca contam para o gate Demo nem para o detector de deriva CUSUM
  if (trade.strategy === 'MANUAL') return state;

  let updatedVersions = state.versions;
  let activeTrioSeriesForCusum: number[] | null = null;
  const tradeTf: OmniV10Timeframe = trade.timeframe ?? 'M1';

  if (trade.mode === 'DERIV_API_DEMO' && trade.symbol && isExecutableStrategy(trade.strategy)) {
    const trioKey = makeDemoTrioKey(trade.symbol, trade.strategy, tradeTf);
    const nowTs = Date.now();
    updatedVersions = state.versions.map((v) => {
      if (v.versionId !== state.championVersionId) return v;
      const existingBuckets = v.demoBuckets ?? {};
      const legacyPrev =
        tradeTf === 'M1' ? existingBuckets[makeLegacyDemoTrioKey(trade.symbol!, trade.strategy as OmniV10ExecutableStrategy)] : undefined;
      const prevBucket: OmniV10DemoTrioBucket = existingBuckets[trioKey] ??
        legacyPrev ?? {
          symbol: trade.symbol!,
          strategy: trade.strategy as OmniV10ExecutableStrategy,
          timeframe: tradeTf,
          tradesCount: 0,
          netRSeries: [],
          lowerCiR: 0,
          lastTradeAt: nowTs,
        };
      const nextSeries = [...prevBucket.netRSeries, trade.netR].slice(-2000);
      const nextCount = prevBucket.tradesCount + 1;
      const shouldComputeCi =
        nextSeries.length >= 20 &&
        (nextCount <= 40 || nextCount % 25 === 0 || nextCount >= state.demoTradesRequired);
      const lowerCi = shouldComputeCi
        ? Number(computeCircularBlockBootstrapLowerCi(nextSeries, 5, 250, 0.05, 5151).toFixed(3))
        : prevBucket.lowerCiR;

      const updatedBucket: OmniV10DemoTrioBucket = {
        symbol: trade.symbol!,
        strategy: trade.strategy as OmniV10ExecutableStrategy,
        timeframe: tradeTf,
        tradesCount: nextCount,
        netRSeries: nextSeries,
        lowerCiR: lowerCi,
        lastTradeAt: nowTs,
      };
      activeTrioSeriesForCusum = nextSeries;

      const nextBuckets: Record<string, OmniV10DemoTrioBucket> = {
        ...existingBuckets,
        [trioKey]: updatedBucket,
      };

      // Campos planos refletem a quádrupla validada (se já houver OOS validado), nunca misturando outros ativos/estratégias/timeframes
      const validatedTf: OmniV10Timeframe = v.oosTimeframe ?? 'M1';
      const validatedKey =
        v.oosSymbol && isExecutableStrategy(v.oosStrategy)
          ? makeDemoTrioKey(v.oosSymbol, v.oosStrategy, validatedTf)
          : null;
      const activeFlatBucket = validatedKey ? nextBuckets[validatedKey] : undefined;

      return {
        ...v,
        demoBuckets: nextBuckets,
        demoTradesCount: activeFlatBucket?.tradesCount ?? 0,
        demoNetRSeries: activeFlatBucket?.netRSeries ?? [],
        demoLowerCiR: activeFlatBucket?.lowerCiR ?? 0,
      };
    });
  }

  // Atualiza CUSUM do campeão (usa janela dos últimos 40 trades do trio em Demo ou acumula no score)
  const cusumEval =
    activeTrioSeriesForCusum && (activeTrioSeriesForCusum as number[]).length > 0
      ? evaluateChampionCusumDrift((activeTrioSeriesForCusum as number[]).slice(-40), {
          thresholdH: state.cusumThreshold,
        })
      : {
          cusumScore: Number(Math.max(0, state.cusumScore + (0.05 - trade.netR - 0.15)).toFixed(3)),
          thresholdH: state.cusumThreshold,
          shouldDemote: state.cusumScore + (0.05 - trade.netR - 0.15) >= state.cusumThreshold,
          reason:
            state.cusumScore + (0.05 - trade.netR - 0.15) >= state.cusumThreshold
              ? `CUSUM atingiu teto ${state.cusumThreshold.toFixed(1)} — campeão rebaixado para "não operar".`
              : null,
        };

  if (cusumEval.shouldDemote) {
    updatedVersions = updatedVersions.map((v) =>
      v.versionId === state.championVersionId ? { ...v, status: 'DEMOTED' as const } : v
    );
  }

  const nextChamp = updatedVersions.find((v) => v.versionId === state.championVersionId);
  const gate = evaluateRealModeGate(nextChamp, state.demoTradesRequired);
  const trioStats = getDemoTrioStats(nextChamp, nextChamp?.oosSymbol, nextChamp?.oosStrategy);

  return {
    ...state,
    versions: updatedVersions,
    championStatus: cusumEval.shouldDemote ? 'DEMOTED_NO_TRADE' : state.championStatus,
    cusumScore: cusumEval.cusumScore,
    cusumTriggered: cusumEval.shouldDemote,
    demotionReason: cusumEval.reason ?? state.demotionReason,
    realModeEligible: gate.eligible,
    realModeGateReason: gate.reason,
    demoTradesCompleted: trioStats.tradesCount,
  };
}

/**
 * Ledger persistente em IndexedDB para TODOS os sinais (aprovados e bloqueados).
 * Fallback em memória quando `indexedDB` não está disponível (ex.: SSR ou testes unitários).
 */
export class OmniV10SignalLedger {
  private memoryFallback: OmniV10SignalLedgerRecord[] = [];
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  private openDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }
    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            const store = db.createObjectStore(IDB_STORE, { keyPath: 'id' });
            store.createIndex('timestamp', 'timestamp', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  public async recordSignal(rec: OmniV10SignalLedgerRecord): Promise<void> {
    this.memoryFallback.unshift(rec);
    if (this.memoryFallback.length > 500) this.memoryFallback.length = 500;

    const db = await this.openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(rec);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  public async updateSignalOutcome(
    signalId: string,
    outcome: { outcomePnlUsd: number; outcomeNetR: number; closeReason: OmniV10SignalLedgerRecord['closeReason'] }
  ): Promise<void> {
    const idx = this.memoryFallback.findIndex((r) => r.id === signalId);
    if (idx >= 0) {
      this.memoryFallback[idx] = { ...this.memoryFallback[idx], ...outcome };
    }

    const db = await this.openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        const getReq = store.get(signalId);
        getReq.onsuccess = () => {
          const existing = getReq.result as OmniV10SignalLedgerRecord | undefined;
          if (existing) {
            store.put({ ...existing, ...outcome });
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  public async count(): Promise<number> {
    const db = await this.openDb();
    if (!db) return this.memoryFallback.length;
    return new Promise<number>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).count();
        req.onsuccess = () => resolve(Number(req.result ?? 0));
        req.onerror = () => resolve(this.memoryFallback.length);
      } catch {
        resolve(this.memoryFallback.length);
      }
    });
  }

  public async exportRecent(limit = 500): Promise<OmniV10SignalLedgerRecord[]> {
    const db = await this.openDb();
    if (!db) return this.memoryFallback.slice(0, limit);
    return new Promise<OmniV10SignalLedgerRecord[]>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => {
          const rows = (req.result as OmniV10SignalLedgerRecord[]) || [];
          rows.sort((a, b) => b.timestamp - a.timestamp);
          resolve(rows.slice(0, limit));
        };
        req.onerror = () => resolve(this.memoryFallback.slice(0, limit));
      } catch {
        resolve(this.memoryFallback.slice(0, limit));
      }
    });
  }
}

export const omniV10SignalLedger = new OmniV10SignalLedger();
