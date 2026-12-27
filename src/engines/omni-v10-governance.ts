// /src/engines/omni-v10-governance.ts
// Fase 2: Governança Adaptativa com Controle Estatístico Estrito
// - Ledger de Sinais em IndexedDB (registra todos os sinais, inclusive bloqueados, com custo, R líquido e dataSource)
// - Campeão x Desafiantes com promoção condicionada a amostra mínima e limite inferior bootstrap por blocos > 0
// - Detector de deriva CUSUM para rebaixamento automático do campeão para "não operar"
// - Versionamento de parâmetros com histórico completo e reversão (rollback) em 1 clique
// - Gate estrito Modo Demo -> Modo Real (mesma versão aprovada em OOS+Holdout + amostra Demo >= 1200 trades)

import type {
  AdaptiveGovernanceState,
  OmniV10ExecutionMode,
  OmniV10ParamVersion,
  OmniV10RiskConfig,
  OmniV10SignalLedgerRecord,
  OmniV10StrategyParamsSnapshot,
  OmniV10StrategyTag,
} from '@/types/omni-desk-v10';
import { computeCircularBlockBootstrapLowerCi } from './omni-v10-quant-engine';

export const DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL = 1200;
const GOVERNANCE_STORAGE_KEY = 'claritas_omni_v10_governance_v1';
const IDB_NAME = 'apex_omni_v10_ledger_db';
const IDB_STORE = 'signal_ledger';
const IDB_VERSION = 1;

export function extractStrategyParamsSnapshot(
  config: OmniV10RiskConfig
): OmniV10StrategyParamsSnapshot {
  return {
    bankrollUsd: config.bankrollUsd,
    stakeMode: config.stakeMode,
    fixedStakeUsd: config.fixedStakeUsd,
    maxKellyRiskPct: config.maxKellyRiskPct,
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
  const keys = Object.keys(a) as Array<keyof OmniV10StrategyParamsSnapshot>;
  for (const k of keys) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

export function evaluateRealModeGate(
  version: OmniV10ParamVersion | undefined,
  demoTradesRequired: number = DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL,
  target?: {
    symbol?: string;
    strategy?: OmniV10StrategyTag | 'WAIT';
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
    !version.oosStrategy
  ) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: esta versão (${version.versionId}) precisa passar na Validação Profunda OOS + Holdout (>= 200 trades OOS, CI inferior > 0, ativo e estratégia definidos) e depois completar ${demoTradesRequired} trades em Demo.`,
    };
  }
  if (target?.symbol && target.symbol !== version.oosSymbol) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: ativo atual (${target.symbol}) difere do ativo validado (${version.oosSymbol}) para a versão ${version.versionId}.`,
    };
  }
  if (target?.strategy) {
    if (target.strategy === 'WAIT') {
      return {
        eligible: false,
        reason: `Modo Real bloqueado: estratégia atual em espera (WAIT); versão ${version.versionId} foi validada para ${version.oosStrategy}.`,
      };
    }
    if (target.strategy !== 'MANUAL' && target.strategy !== version.oosStrategy) {
      return {
        eligible: false,
        reason: `Modo Real bloqueado: estratégia atual (${target.strategy}) difere da estratégia validada (${version.oosStrategy}) para a versão ${version.versionId}.`,
      };
    }
  }
  if (version.demoTradesCount < demoTradesRequired) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: ${version.demoTradesCount}/${demoTradesRequired} trades em DERIV_API_DEMO concluídos para a versão ${version.versionId} (${version.oosSymbol} / ${version.oosStrategy}).`,
    };
  }
  const lowerCi =
    version.demoNetRSeries.length >= 20
      ? computeCircularBlockBootstrapLowerCi(version.demoNetRSeries, 5, 300, 0.05, 1919)
      : version.demoLowerCiR;
  if (lowerCi <= 0) {
    return {
      eligible: false,
      reason: `Modo Real bloqueado: limite inferior do bootstrap por blocos em Demo está em ${lowerCi.toFixed(3)}R (precisa ser > 0).`,
    };
  }
  return {
    eligible: true,
    reason: `Versão ${version.versionId} validada para ${version.oosSymbol} (${version.oosStrategy}) em OOS+Holdout e ${version.demoTradesCount} trades Demo (CI inferior +${lowerCi.toFixed(3)}R).`,
  };
}

/**
 * Item 1 + Item 3: Gate único obrigatório antes de enviar qualquer ordem em `openOrder`.
 * Em DERIV_API_REAL exige SEMPRE `realModeGate.eligible` (com ativo e estratégia validados)
 * E `realModeConfirmed === true`, INCLUSIVE para ordens `MANUAL`.
 */
export function validateOrderExecutionGate(params: {
  mode: OmniV10ExecutionMode;
  symbol: string;
  strategy: OmniV10StrategyTag;
  governance: AdaptiveGovernanceState;
  realModeConfirmed: boolean;
}): { allowed: boolean; reason: string | null } {
  const { mode, symbol, strategy, governance, realModeConfirmed } = params;
  if (mode !== 'DERIV_API_REAL') {
    return { allowed: true, reason: null };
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
 * Item 2: Qualquer mudança em parâmetro de estratégia OU risco cria automaticamente
 * uma nova versão não validada (zerando OOS e Demo), desarma o motor e revoga `realModeConfirmed`.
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
    };
  }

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
    versionCreated: true,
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
    const champ = parsed.versions.find((v) => v.versionId === parsed.championVersionId) ?? parsed.versions[0];
    const gate = evaluateRealModeGate(champ, parsed.demoTradesRequired || DEFAULT_DEMO_TRADES_REQUIRED_FOR_REAL);
    return {
      ...parsed,
      realModeEligible: gate.eligible,
      realModeGateReason: gate.reason,
      demoTradesCompleted: champ.demoTradesCount,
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
  const nextIndex = state.versions.length + 1;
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
    note: input.note,
  };

  const updatedVersions: OmniV10ParamVersion[] = [
    newVersion,
    ...state.versions.map((v) =>
      v.versionId === state.championVersionId && v.status === 'CHAMPION'
        ? { ...v, status: 'CANDIDATE' as const }
        : v
    ),
  ].slice(0, 25);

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

  return {
    ...state,
    championVersionId: targetVersionId,
    championStatus: 'ACTIVE',
    cusumScore: 0,
    cusumTriggered: false,
    demotionReason: null,
    realModeEligible: gate.eligible,
    realModeGateReason: gate.reason,
    demoTradesCompleted: restored.demoTradesCount,
    versions: updatedVersions,
  };
}

export function recordOosValidationOnChampion(
  state: AdaptiveGovernanceState,
  summary: {
    symbol: string;
    strategy?: OmniV10StrategyTag | 'WAIT';
    passedDeepValidation: boolean;
    oosTrades: number;
    oosLowerCiR: number;
    holdoutLowerCiR: number;
  }
): AdaptiveGovernanceState {
  const validStrategy =
    summary.strategy && summary.strategy !== 'WAIT' && summary.strategy !== 'MANUAL'
      ? summary.strategy
      : null;
  const updatedVersions = state.versions.map((v) =>
    v.versionId === state.championVersionId
      ? {
          ...v,
          oosValidated: summary.passedDeepValidation && validStrategy !== null,
          oosSymbol: summary.symbol,
          oosStrategy: validStrategy,
          oosTrades: summary.oosTrades,
          oosLowerCiR: summary.oosLowerCiR,
          holdoutLowerCiR: summary.holdoutLowerCiR,
        }
      : v
  );
  const champ = updatedVersions.find((v) => v.versionId === state.championVersionId);
  const gate = evaluateRealModeGate(champ, state.demoTradesRequired, {
    symbol: summary.symbol,
    strategy: validStrategy ?? undefined,
  });
  return {
    ...state,
    versions: updatedVersions,
    realModeEligible: gate.eligible,
    realModeGateReason: gate.reason,
  };
}

export function recordClosedTradeInGovernance(
  state: AdaptiveGovernanceState,
  trade: {
    mode: 'DERIV_LIVE_PAPER' | 'DERIV_API_DEMO' | 'DERIV_API_REAL';
    dataSource: 'DERIV_WS' | 'FALLBACK_SIM';
    netR: number;
    symbol?: string;
    strategy?: OmniV10StrategyTag;
  }
): AdaptiveGovernanceState {
  // Fase 0.1 + 2: só considera trades em dados reais DERIV_WS
  if (trade.dataSource !== 'DERIV_WS') return state;
  // Item 4: trades MANUAL nunca contam para o gate Demo nem para o detector de deriva CUSUM
  if (trade.strategy === 'MANUAL') return state;

  let updatedVersions = state.versions;
  if (trade.mode === 'DERIV_API_DEMO') {
    updatedVersions = state.versions.map((v) => {
      if (v.versionId !== state.championVersionId) return v;
      // Item 3: só contabiliza no gate Demo se ativo e estratégia corresponderem aos validados (quando já definidos)
      if (v.oosSymbol && trade.symbol && trade.symbol !== v.oosSymbol) return v;
      if (v.oosStrategy && trade.strategy && trade.strategy !== v.oosStrategy) return v;
      const nextSeries = [...v.demoNetRSeries, trade.netR].slice(-2000);
      const nextCount = v.demoTradesCount + 1;
      const lowerCi =
        nextSeries.length >= 20
          ? computeCircularBlockBootstrapLowerCi(nextSeries, 5, 250, 0.05, 5151)
          : 0;
      return {
        ...v,
        demoTradesCount: nextCount,
        demoNetRSeries: nextSeries,
        demoLowerCiR: Number(lowerCi.toFixed(3)),
      };
    });
  }

  // Atualiza CUSUM do campeão (usa janela dos últimos 40 trades Demo ou acumula no score)
  const champ = updatedVersions.find((v) => v.versionId === state.championVersionId);
  const cusumEval =
    champ && champ.demoNetRSeries.length > 0
      ? evaluateChampionCusumDrift(champ.demoNetRSeries.slice(-40), {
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

  return {
    ...state,
    versions: updatedVersions,
    championStatus: cusumEval.shouldDemote ? 'DEMOTED_NO_TRADE' : state.championStatus,
    cusumScore: cusumEval.cusumScore,
    cusumTriggered: cusumEval.shouldDemote,
    demotionReason: cusumEval.reason ?? state.demotionReason,
    realModeEligible: gate.eligible,
    realModeGateReason: gate.reason,
    demoTradesCompleted: nextChamp?.demoTradesCount ?? state.demoTradesCompleted,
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
