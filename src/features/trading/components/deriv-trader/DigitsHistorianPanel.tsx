'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FlaskConical,
  Grid3X3,
  History,
  Lock,
  Play,
  Radar,
  RefreshCw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Unlock,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  computeSignalEconomics,
  type DigitsCasinoConfig,
  type HistorianOrderInput,
  type LiveDigitPayoutMap,
} from '@/engines/deriv-digits-casino-engine';
import {
  ALL_HISTORIAN_CONTRACT_BUCKETS,
  DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT,
  HISTORIAN_HYPOTHESIS_CATALOG,
  MARKOV_MODEL_RULE_ID,
  computeContractEconomics,
  evaluateShadowVsChance,
  exportHistorianReportToCsv,
  type AdaptivePulseDecision,
  type Block25Snapshot,
  type HistorianArenaDecision,
  type HistorianArenaScoreboard,
  type HistorianAuditReport,
  type HistorianCategory,
  type HistorianContractBucket,
  type HistorianControlTestResult,
  type HistorianExecutionProfile,
  type HistorianHypothesisResult,
  type HistorianSensitivity,
  type MultiHorizonMonitorState,
} from '@/engines/deriv-digits-historian-engine';

interface DigitsHistorianPanelProps {
  activeSymbol: string | null;
  accountType: 'demo' | 'real';
  isConnected: boolean;
  isAutopilotOn: boolean;
  config: DigitsCasinoConfig;
  livePayouts: LiveDigitPayoutMap;
  multiHorizon: MultiHorizonMonitorState;
  adaptivePulse: AdaptivePulseDecision;
  arenaDecision: HistorianArenaDecision;
  arenaScoreboard: HistorianArenaScoreboard;
  auditReport: HistorianAuditReport | null;
  controlResult: HistorianControlTestResult | null;
  autoCalibrationStatus: 'idle' | 'calibrating_ticks' | 'calibrating_control' | 'ready' | 'error';
  autoCalibrationProgress: {
    fetched: number;
    target: number;
    page: number;
    totalPages: number;
  } | null;
  lastFromCache: boolean;
  historianInput: HistorianOrderInput;
  onTriggerRecalibration: (targetTicks: number, forceRefresh: boolean) => void;
  onRunControlTest: () => void;
  onUpdateHistorianConfig: (patch: Partial<DigitsCasinoConfig>, activateMode?: boolean) => void;
  onNotify: (msg: { title: string; description: string; variant?: 'default' | 'destructive' }) => void;
}

type HistorianTab = 'radar' | 'markov' | 'audit' | 'economics';

const BUCKET_LABELS: Record<HistorianContractBucket, string> = {
  EVEN_ODD: 'Par/Ímpar',
  OU_50: 'O4/U5',
  OU_60: 'O3/U6',
  OU_70: 'O2/U7',
  OU_80: 'O1/U8',
  DIFF: 'Differs',
  MATCH: 'Matches',
};

const CATEGORY_LABELS: Record<HistorianCategory | 'ALL', string> = {
  ALL: 'Todos',
  MODELO_MARKOV: 'Markov 10×10',
  MULTI_HORIZONTE: 'Multi-Horizonte',
  PARIDADE_FLUXO: 'Paridade',
  ZONA_OVER_UNDER: 'Over / Under',
  MATCH_DIFF: 'Match / Diff',
};

function formatEpochShort(epoch: number | null): string {
  if (!epoch || !Number.isFinite(epoch)) return '—';
  try {
    return new Date(epoch * 1000).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function formatSignedPct(val: number): string {
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`;
}

/** Gráfico SVG limpo da evolução dos blocos consecutivos de 25 dígitos (Par% e Alternância%). */
function Block25TimelineSvg({ blocks }: { blocks: readonly Block25Snapshot[] }) {
  if (blocks.length < 2) {
    return (
      <div className="flex h-32 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
        Acúmulo em progresso: a linha do tempo de blocos de 25 dígitos aparece automaticamente ao completar 50 ticks ao vivo.
      </div>
    );
  }

  const width = 560;
  const height = 148;
  const padL = 34;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xFor = (idx: number) =>
    blocks.length === 1 ? padL + plotW / 2 : padL + (idx / (blocks.length - 1)) * plotW;
  const yForPct = (pct: number) => {
    const clamped = Math.max(15, Math.min(85, pct));
    return padT + ((85 - clamped) / 70) * plotH;
  };

  const evenPath = blocks
    .map((b, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yForPct(b.evenPct).toFixed(1)}`)
    .join(' ');
  const altPath = blocks
    .map((b, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yForPct(b.alternationPct).toFixed(1)}`)
    .join(' ');

  const y50 = yForPct(50);

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-36 w-full min-w-[360px]"
        role="img"
        aria-label="Linha do tempo dos últimos blocos de 25 dígitos"
      >
        {/* Linhas de referência 70%, 50%, 30% */}
        {[70, 50, 30].map((level) => {
          const y = yForPct(level);
          return (
            <g key={level}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                stroke="currentColor"
                strokeOpacity={level === 50 ? 0.35 : 0.12}
                strokeDasharray={level === 50 ? '4 4' : '2 3'}
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-muted-foreground font-mono text-[9px]"
              >
                {level}%
              </text>
            </g>
          );
        })}

        {/* Barras sutis de desvio de Paridade em relação a 50% */}
        {blocks.map((b, i) => {
          const cx = xFor(i);
          const yVal = yForPct(b.evenPct);
          const top = Math.min(y50, yVal);
          const barH = Math.max(2, Math.abs(yVal - y50));
          return (
            <rect
              key={`bar-${b.blockIndex}`}
              x={cx - 10}
              y={top}
              width={20}
              height={barH}
              rx={2}
              className={b.evenPct >= 50 ? 'fill-sky-500/20' : 'fill-amber-500/20'}
            />
          );
        })}

        {/* Curva de Alternância % */}
        <path
          d={altPath}
          fill="none"
          stroke="#10b981"
          strokeWidth={1.75}
          strokeDasharray="4 2"
        />

        {/* Curva de Paridade % */}
        <path d={evenPath} fill="none" stroke="#0ea5e9" strokeWidth={2.2} />

        {/* Pontos + rótulos */}
        {blocks.map((b, i) => {
          const cx = xFor(i);
          return (
            <g key={`pt-${b.blockIndex}`}>
              <circle
                cx={cx}
                cy={yForPct(b.evenPct)}
                r={i === blocks.length - 1 ? 4 : 3}
                fill="#0ea5e9"
              >
                <title>
                  {`${b.label}: ${b.evenCount}P/${b.oddCount}I (${b.evenPct}% Par) · Alternância ${b.alternationPct}% · KL ${b.klDivergenceBits} bits`}
                </title>
              </circle>
              <circle cx={cx} cy={yForPct(b.alternationPct)} r={2.5} fill="#10b981" />
              <text
                x={cx}
                y={height - 8}
                textAnchor="middle"
                className="fill-muted-foreground font-mono text-[9px]"
              >
                {b.label}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex items-center justify-between text-[11px] text-muted-foreground">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-sky-500" />
            % Pares por bloco (25 ticks)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
            % Alternância Par↔Ímpar
          </span>
        </div>
        <span className="font-mono">Linha tracejada = 50% teórico</span>
      </div>
    </div>
  );
}

/** Curva SVG do Holdout Cego de 30% em unidades de R (stake = 1R). */
function HoldoutEquitySvg({ result }: { result: HistorianHypothesisResult }) {
  const pts = result.holdoutEquityCurve;
  if (!pts || pts.length < 2) {
    return (
      <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
        Sem curva de holdout disponível para esta hipótese.
      </div>
    );
  }

  const width = 560;
  const height = 148;
  const padL = 44;
  const padR = 16;
  const padT = 14;
  const padB = 22;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minVal = Math.min(0, ...pts);
  const maxVal = Math.max(0, ...pts);
  const span = Math.max(1, maxVal - minVal);

  const xFor = (i: number) => padL + (i / (pts.length - 1)) * plotW;
  const yFor = (v: number) => padT + ((maxVal - v) / span) * plotH;
  const yZero = yFor(0);

  const path = pts
    .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xFor(i).toFixed(1)} ${yFor(v).toFixed(1)}`)
    .join(' ');
  const isPositive = result.holdoutFinalEquityR > 0;
  const stroke = isPositive ? '#10b981' : '#ef4444';

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-36 w-full"
      role="img"
      aria-label={`Curva de equity no holdout para ${result.name}`}
    >
      <line
        x1={padL}
        y1={yZero}
        x2={width - padR}
        y2={yZero}
        stroke="currentColor"
        strokeOpacity={0.35}
        strokeDasharray="4 4"
      />
      <text x={padL - 6} y={yZero + 3} textAnchor="end" className="fill-muted-foreground font-mono text-[9px]">
        0R
      </text>
      <text x={padL - 6} y={padT + 4} textAnchor="end" className="fill-muted-foreground font-mono text-[9px]">
        {maxVal >= 0 ? `+${maxVal.toFixed(0)}R` : `${maxVal.toFixed(0)}R`}
      </text>
      <text x={padL - 6} y={height - padB} textAnchor="end" className="fill-muted-foreground font-mono text-[9px]">
        {minVal.toFixed(0)}R
      </text>
      <path d={path} fill="none" stroke={stroke} strokeWidth={2.2} />
      <circle cx={xFor(pts.length - 1)} cy={yFor(pts[pts.length - 1]!)} r={3.5} fill={stroke} />
      <text
        x={width - padR}
        y={height - 6}
        textAnchor="end"
        className="fill-muted-foreground font-mono text-[9px]"
      >
        {result.holdoutTrades} trades no holdout cego · Final {result.holdoutFinalEquityR >= 0 ? '+' : ''}
        {result.holdoutFinalEquityR.toFixed(1)}R · DD máx {result.holdoutMaxDrawdownR.toFixed(1)}R
      </text>
    </svg>
  );
}

export function DigitsHistorianPanel({
  activeSymbol,
  accountType,
  isConnected,
  isAutopilotOn,
  config,
  livePayouts,
  multiHorizon,
  adaptivePulse,
  arenaDecision,
  arenaScoreboard,
  auditReport,
  controlResult,
  autoCalibrationStatus,
  autoCalibrationProgress,
  lastFromCache,
  historianInput,
  onTriggerRecalibration,
  onRunControlTest,
  onUpdateHistorianConfig,
}: DigitsHistorianPanelProps) {
  const [activeTab, setActiveTab] = useState<HistorianTab>('radar');
  const [targetTicks, setTargetTicks] = useState<number>(10000);
  const [categoryFilter, setCategoryFilter] = useState<HistorianCategory | 'ALL'>('ALL');
  const [inspectedResultId, setInspectedResultId] = useState<string | null>(null);

  const isAuditing =
    autoCalibrationStatus === 'calibrating_ticks' ||
    autoCalibrationStatus === 'calibrating_control';
  const effectiveProfile: HistorianExecutionProfile =
    config.historianProfile ?? 'AUTO_TOURNAMENT';
  const sensitivity: HistorianSensitivity = config.historianSensitivity ?? 'BALANCED';
  const enabledBuckets: HistorianContractBucket[] =
    config.historianEnabledBuckets && config.historianEnabledBuckets.length > 0
      ? (config.historianEnabledBuckets as HistorianContractBucket[])
      : [...ALL_HISTORIAN_CONTRACT_BUCKETS];

  const liveEconomics = useMemo(
    () => auditReport?.contractEconomics ?? computeContractEconomics(livePayouts),
    [auditReport, livePayouts]
  );

  const displayMarkov = useMemo(() => {
    if (auditReport && auditReport.markovFullMatrix.sampleTransitions >= 500) {
      return {
        matrix: auditReport.markovFullMatrix,
        sourceLabel: `${auditReport.totalTicks.toLocaleString('pt-BR')} ticks auditados`,
      };
    }
    return {
      matrix: multiHorizon.liveMarkov,
      sourceLabel: `${multiHorizon.totalLiveTicks} ticks ao vivo`,
    };
  }, [auditReport, multiHorizon]);

  const filteredAuditRows = useMemo(() => {
    if (!auditReport) return [];
    return categoryFilter === 'ALL'
      ? auditReport.results
      : auditReport.results.filter((r) => r.category === categoryFilter);
  }, [auditReport, categoryFilter]);

  const inspectedResult = useMemo(() => {
    if (!auditReport || auditReport.results.length === 0) return null;
    if (inspectedResultId) {
      const found = auditReport.results.find((r) => r.id === inspectedResultId);
      if (found) return found;
    }
    return auditReport.bestByHoldoutEv ?? auditReport.results[0]!;
  }, [auditReport, inspectedResultId]);

  const handleExportCsv = () => {
    if (!auditReport) return;
    const csv = exportHistorianReportToCsv(auditReport);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `historiadora-v2-${auditReport.symbol}-${auditReport.totalTicks}ticks.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleContractBucket = (bucket: HistorianContractBucket) => {
    const exists = enabledBuckets.includes(bucket);
    const next = exists
      ? enabledBuckets.filter((b) => b !== bucket)
      : [...enabledBuckets, bucket];
    if (next.length === 0) return;
    onUpdateHistorianConfig({ historianEnabledBuckets: next });
  };

  const curBlock = multiHorizon.currentBlock;
  const isHistorianModeActive = config.mode === 'HISTORIADORA_25';
  const maxHouseEdgePct =
    typeof config.historianMaxHouseEdgePct === 'number' &&
    Number.isFinite(config.historianMaxHouseEdgePct) &&
    config.historianMaxHouseEdgePct > 0
      ? config.historianMaxHouseEdgePct
      : DEFAULT_HISTORIAN_MAX_HOUSE_EDGE_PCT;

  return (
    <section
      id="digits-historian-lab"
      data-testid="digits-historian-panel"
      className="rounded-xl border border-border bg-card p-5 space-y-5"
    >
      {/* CABEÇALHO EDITORIAL LIMPO (AUTO-CALIBRAÇÃO ZERO-TOQUE) */}
      <div className="flex flex-col gap-4 border-b border-border/70 pb-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-medium text-indigo-600 dark:text-indigo-400">
              Historiadora Quant v2 · Arena Autônoma
            </span>
            <span aria-hidden="true">·</span>
            <span>{arenaDecision.totalDerivContractsScanned} Contratos Deriv.com</span>
            <span aria-hidden="true">·</span>
            <span>
              {autoCalibrationStatus === 'calibrating_ticks' && autoCalibrationProgress
                ? `Auto-calibrando ${autoCalibrationProgress.fetched.toLocaleString('pt-BR')}/${autoCalibrationProgress.target.toLocaleString('pt-BR')} ticks`
                : autoCalibrationStatus === 'calibrating_control'
                ? 'Auto-calibrando Controle CSPRNG...'
                : auditReport
                ? `Calibrada (${auditReport.totalTicks.toLocaleString('pt-BR')}t · Markov 10×10 · Controle ${controlResult ? `${controlResult.falsePositiveRatePct}%` : 'ok'})`
                : 'Auto-calibração pronta ao selecionar'}
            </span>
            <span aria-hidden="true">·</span>
            <span className={isHistorianModeActive ? 'font-semibold text-emerald-600 dark:text-emerald-400' : ''}>
              {isHistorianModeActive ? 'Ativa no piloto' : 'Em stand-by'}
            </span>
          </div>
          <h2 className="text-lg font-bold tracking-tight text-foreground flex items-center gap-2">
            <History className="h-5 w-5 text-indigo-500" />
            Arena Competitiva dos 3 Perfis &amp; Auditoria Forense Automatizada
          </h2>
        </div>

        {/* Ações secundárias opcionais (tudo já calibra automaticamente) */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Amostra da auditoria automática"
            value={targetTicks}
            onChange={(e) => {
              const next = Number(e.target.value);
              setTargetTicks(next);
              if (isConnected && activeSymbol) {
                onTriggerRecalibration(next, false);
              }
            }}
            disabled={isAuditing}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs font-medium"
          >
            <option value={10000}>Auto 10.000 ticks</option>
            <option value={15000}>Auto 15.000 ticks</option>
            <option value={25000}>Auto 25.000 ticks</option>
          </select>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onTriggerRecalibration(targetTicks, true)}
            disabled={!isConnected || isAuditing}
            className="h-8 px-2.5 text-xs"
            title="Forçar nova calibração completa ignorando o cache"
          >
            <RefreshCw className={cn('mr-1.5 h-3.5 w-3.5', isAuditing && 'animate-spin')} />
            {isAuditing ? 'Calibrando...' : 'Recalibrar'}
          </Button>

          {auditReport && (
            <Button type="button" size="sm" variant="outline" onClick={handleExportCsv} className="h-8 px-2.5 text-xs">
              <Download className="mr-1.5 h-3.5 w-3.5" />
              CSV
            </Button>
          )}
        </div>
      </div>

      {/* ARENA DOS 3 PERFIS EM CONCORRÊNCIA SIMULTÂNEA */}
      <div className="rounded-xl border border-border/80 bg-muted/20 p-4 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="space-y-1">
            <div className="text-[11px] font-medium text-muted-foreground">
              Modo de Decisão — {effectiveProfile === 'AUTO_TOURNAMENT' ? 'Os 3 perfis competem automaticamente a cada rodada' : 'Perfil fixado manualmente'}
            </div>
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-muted/70 p-1">
              {(
                [
                  { id: 'AUTO_TOURNAMENT', label: 'Arena Autônoma (3 Perfis)' },
                  { id: 'STRICT_SCIENTIFIC', label: 'Só Científico 30%' },
                  { id: 'ADAPTIVE_PULSE_DEMO', label: 'Só Pulso 40× (Demo)', demoOnly: true },
                  { id: 'RULE_REPLAY_DEMO', label: 'Só Modelo Est. (Demo)', demoOnly: true },
                ] as Array<{ id: HistorianExecutionProfile; label: string; demoOnly?: boolean }>
              ).map((opt) => {
                const disabled = isAutopilotOn || (opt.demoOnly && accountType === 'real');
                const active = effectiveProfile === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={disabled}
                    onClick={() =>
                      onUpdateHistorianConfig(
                        {
                          historianProfile: opt.id,
                          historianEnabledBuckets: [...ALL_HISTORIAN_CONTRACT_BUCKETS],
                          historianAllowDemoOverride:
                            accountType === 'demo' && opt.id !== 'STRICT_SCIENTIFIC',
                        },
                        true
                      )
                    }
                    className={cn(
                      'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                      active
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                      disabled && 'cursor-not-allowed opacity-45'
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-background/80 px-2.5 py-1 text-[11px] text-muted-foreground">
              <span className="font-medium text-foreground">Teto margem casa:</span>
              <input
                data-testid="historian-max-house-edge-input"
                type="number"
                min={0.5}
                max={15}
                step={0.5}
                disabled={isAutopilotOn}
                value={maxHouseEdgePct}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 15) {
                    onUpdateHistorianConfig({ historianMaxHouseEdgePct: Number(parsed.toFixed(1)) });
                  }
                }}
                className="w-14 rounded border border-border bg-background px-1.5 py-0.5 text-right font-mono text-xs font-semibold text-foreground disabled:opacity-50"
              />
              <span className="font-mono text-[11px]">%</span>
            </label>
            <span className="font-mono text-[11px] text-muted-foreground">
              {arenaScoreboard.roundsEvaluated} rodadas medidas ao vivo
            </span>
            {!isHistorianModeActive && (
              <Button
                type="button"
                size="sm"
                disabled={isAutopilotOn}
                onClick={() =>
                  onUpdateHistorianConfig(
                    {
                      historianProfile: 'AUTO_TOURNAMENT',
                      historianEnabledBuckets: [...ALL_HISTORIAN_CONTRACT_BUCKETS],
                      historianAllowDemoOverride: accountType === 'demo',
                    },
                    true
                  )
                }
                className="h-8 bg-emerald-600 px-3 text-xs text-white hover:bg-emerald-700"
              >
                <Play className="mr-1.5 h-3.5 w-3.5" />
                Ativar Arena Autônoma no Piloto
              </Button>
            )}
          </div>
        </div>

        {/* PLACAR AO VIVO DOS 3 COMPETIDORES EM CONCORRÊNCIA */}
        <div data-testid="historian-arena-scoreboard" className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {arenaDecision.competitors.map((comp) => {
            const isPinnedHere =
              effectiveProfile !== 'AUTO_TOURNAMENT' && effectiveProfile === comp.profileId;
            const highlightWinner =
              effectiveProfile === 'AUTO_TOURNAMENT' ? comp.isWinner : isPinnedHere;
            const signalEcon = comp.signal
              ? computeSignalEconomics({
                  contractType: comp.signal.contractType,
                  barrier: comp.signal.barrier,
                  stakeUsd: config.baseStakeUsd,
                  payouts: livePayouts,
                  payoutRatioOverride: comp.payoutRatio,
                })
              : null;
            const shadowCmp = evaluateShadowVsChance(comp.shadowStats);
            return (
              <div
                key={comp.profileId}
                className={cn(
                  'rounded-lg border p-3.5 space-y-2 transition-colors',
                  highlightWinner
                    ? 'border-emerald-500/65 bg-emerald-500/[0.08]'
                    : 'border-border/70 bg-background/70'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-foreground flex items-center gap-1.5">
                      <span>{comp.label}</span>
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      Modelo: <strong className="text-foreground">{comp.modelName}</strong>
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div
                      className={cn(
                        'text-base font-bold tabular-nums',
                        highlightWinner ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground'
                      )}
                    >
                      {comp.finalScore.toFixed(0)}
                      <span className="text-[10px] font-normal text-muted-foreground">/100</span>
                    </div>
                    <div className="text-[9px] font-sans text-muted-foreground">
                      heurística, não é probabilidade
                    </div>
                    <div className="text-[10px] font-semibold uppercase tracking-wide">
                      {highlightWinner ? (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {effectiveProfile === 'AUTO_TOURNAMENT' ? 'Selecionado para teste' : 'Perfil Ativo'}
                        </span>
                      ) : comp.eligibleForExecution ? (
                        <span className="text-muted-foreground">Competindo</span>
                      ) : (
                        <span className="text-amber-600 dark:text-amber-400">Stand-by</span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Barra de pontuação heurística do competidor */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      'h-full transition-all',
                      highlightWinner ? 'bg-emerald-500' : 'bg-indigo-500/65'
                    )}
                    style={{ width: `${Math.min(100, Math.max(2, comp.finalScore))}%` }}
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-foreground truncate">
                      {comp.signal ? `→ ${comp.signal.contractLabel}` : 'Sem contrato armado'}
                    </span>
                    {signalEcon && (
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        Margem {signalEcon.houseEdgePct.toFixed(2)}%
                      </span>
                    )}
                  </div>
                  {signalEcon && (
                    <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 rounded bg-muted/35 px-2 py-1 font-mono text-[10px] text-muted-foreground">
                      <span>Prob. teórica: <strong className="text-foreground">{signalEcon.winProbPct.toFixed(1)}%</strong></span>
                      <span>Payout ao vivo: <strong className="text-foreground">+{signalEcon.payoutPct.toFixed(1)}%</strong></span>
                      <span>
                        EV (USD):{' '}
                        <strong
                          className={
                            signalEcon.evUsd >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-red-600 dark:text-red-400'
                          }
                        >
                          {signalEcon.evUsd >= 0 ? '+' : '-'}${Math.abs(signalEcon.evUsd).toFixed(3)}
                        </strong>
                      </span>
                      <span>Margem casa: <strong className="text-foreground">{signalEcon.houseEdgePct.toFixed(2)}%</strong></span>
                    </div>
                  )}
                </div>

                <p className="text-[10px] leading-snug text-muted-foreground line-clamp-2">
                  {comp.statusNote}
                </p>

                {/* Placar real em sombra comparado ao acaso com IC 95% (estritamente informativo) */}
                <div className="space-y-0.5 border-t border-border/50 pt-1.5 font-mono text-[10px] text-muted-foreground">
                  <div className="flex items-center justify-between">
                    <span>
                      Sombra: {shadowCmp.observedHits}/{shadowCmp.totalEvaluated} (
                      {shadowCmp.observedWinRatePct.toFixed(1)}%)
                    </span>
                    <span
                      className={cn(
                        'font-semibold',
                        comp.shadowStats.shadowNetR > 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : comp.shadowStats.shadowNetR < 0
                          ? 'text-red-600 dark:text-red-400'
                          : ''
                      )}
                    >
                      {comp.shadowStats.shadowNetR >= 0 ? '+' : ''}
                      {comp.shadowStats.shadowNetR.toFixed(2)}R
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-1 text-[9px]">
                    {shadowCmp.totalEvaluated > 0 ? (
                      <>
                        <span>
                          Acaso esp.: {shadowCmp.expectedHits.toFixed(1)} ({shadowCmp.expectedWinRatePct.toFixed(1)}%)
                        </span>
                        <span>
                          IC 95% [{shadowCmp.chanceCi95LowHits.toFixed(1)}–{shadowCmp.chanceCi95HighHits.toFixed(1)}]{' '}
                          {shadowCmp.withinChance95 ? '· no acaso' : '· fora IC 95%'}
                        </span>
                      </>
                    ) : (
                      <span>Aguardando avaliações em sombra vs acaso (IC 95%)</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Controles manuais opcionais somente se o usuário fixar um perfil individual */}
        {effectiveProfile === 'ADAPTIVE_PULSE_DEMO' && accountType === 'demo' && (
          <div className="flex flex-col gap-3 border-t border-border/60 pt-3 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-medium text-muted-foreground">Sensibilidade:</span>
              <div className="inline-flex items-center gap-1 rounded-lg bg-muted/70 p-0.5">
                {(
                  [
                    { id: 'CONSERVATIVE', label: 'Conservador (≥66)' },
                    { id: 'BALANCED', label: 'Equilibrado (≥48)' },
                    { id: 'ACTIVE', label: 'Ativo (todo tick)' },
                  ] as Array<{ id: HistorianSensitivity; label: string }>
                ).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    disabled={isAutopilotOn}
                    onClick={() => onUpdateHistorianConfig({ historianSensitivity: s.id })}
                    className={cn(
                      'rounded px-2.5 py-1 text-[11px] font-medium transition-colors',
                      sensitivity === s.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-muted-foreground mr-1">Contratos:</span>
              {ALL_HISTORIAN_CONTRACT_BUCKETS.map((b) => {
                const on = enabledBuckets.includes(b);
                return (
                  <button
                    key={b}
                    type="button"
                    disabled={isAutopilotOn}
                    onClick={() => toggleContractBucket(b)}
                    className={cn(
                      'rounded-md border px-2 py-1 text-[11px] font-medium transition-colors',
                      on
                        ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                        : 'border-border bg-background/50 text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {BUCKET_LABELS[b]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {effectiveProfile === 'RULE_REPLAY_DEMO' && accountType === 'demo' && (
          <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-3">
            <span className="text-[11px] font-medium text-muted-foreground">Regra fixada:</span>
            <select
              disabled={isAutopilotOn}
              value={config.historianRuleId || MARKOV_MODEL_RULE_ID}
              onChange={(e) => onUpdateHistorianConfig({ historianRuleId: e.target.value })}
              className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value={MARKOV_MODEL_RULE_ID}>
                Markov 10×10 Treinado {auditReport ? '(auto-calibrado)' : '(calibrando)'}
              </option>
              {HISTORIAN_HYPOTHESIS_CATALOG.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Faixa de Status em Tempo Real + Trava de Honestidade */}
        <div
          data-testid="historian-honesty-gate-banner"
          className={cn(
            'flex flex-col gap-1 border-l-2 pl-3 py-1 text-xs',
            historianInput.gateOpen
              ? historianInput.liveSignal
                ? 'border-emerald-500'
                : 'border-indigo-500'
              : 'border-amber-500'
          )}
        >
          <div className="flex flex-wrap items-center gap-2 font-semibold text-foreground">
            {historianInput.gateOpen ? (
              <Unlock className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Lock className="h-3.5 w-3.5 text-amber-500" />
            )}
            <span>
              {!historianInput.gateOpen
                ? accountType === 'real'
                  ? 'Trava de Honestidade (Conta Real): execução bloqueada até aprovação no Holdout Cego de 30%'
                  : 'Trava de Honestidade ativa no modo Científico Estrito'
                : historianInput.liveSignal
                ? `Selecionado para teste → ${historianInput.liveSignal.contractLabel}`
                : 'Arena armada — aguardando estabilização dos primeiros 3 ticks'}
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {!historianInput.gateOpen
              ? historianInput.gateMessage
              : effectiveProfile === 'AUTO_TOURNAMENT'
              ? arenaDecision.roundSummary
              : historianInput.liveSignal
              ? historianInput.liveSignal.reason
              : adaptivePulse.summary}
          </p>
          {historianInput.liveSignal && (() => {
            const liveEcon = computeSignalEconomics({
              contractType: historianInput.liveSignal.contractType,
              barrier: historianInput.liveSignal.barrier,
              stakeUsd: config.baseStakeUsd,
              payouts: livePayouts,
            });
            return (
              <div
                data-testid="historian-live-signal-economics"
                className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground"
              >
                <span>
                  Prob. teórica: <strong className="text-foreground">{liveEcon.winProbPct.toFixed(1)}%</strong>
                </span>
                <span>
                  Payout ao vivo: <strong className="text-foreground">+{liveEcon.payoutPct.toFixed(1)}%</strong>
                </span>
                <span>
                  EV (stake ${config.baseStakeUsd.toFixed(2)}):{' '}
                  <strong className={liveEcon.evUsd >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                    {liveEcon.evUsd >= 0 ? '+' : '-'}${Math.abs(liveEcon.evUsd).toFixed(3)}
                  </strong>
                </span>
                <span>
                  Margem da casa: <strong className="text-foreground">{liveEcon.houseEdgePct.toFixed(2)}%</strong>
                </span>
              </div>
            );
          })()}
          {!historianInput.gateOpen &&
            (accountType === 'real' || effectiveProfile === 'STRICT_SCIENTIFIC') && (
              <div className="pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!isConnected || isAuditing}
                  onClick={() => onTriggerRecalibration(10000, true)}
                  className="h-7 border-amber-500/45 text-xs text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
                >
                  <RefreshCw className={cn('mr-1.5 h-3 w-3', isAuditing && 'animate-spin')} />
                  Recalibrar
                </Button>
              </div>
            )}
        </div>
      </div>

      {/* NAVEGAÇÃO EM 4 ABAS FUNCIONAIS */}
      <div className="flex flex-wrap items-center gap-1 border-b border-border/70 pb-2">
        {(
          [
            { id: 'radar', label: 'Radar Multi-Horizonte & Pulso', icon: Radar },
            { id: 'markov', label: 'Matriz Markov 10×10', icon: Grid3X3 },
            {
              id: 'audit',
              label: auditReport
                ? `Auditoria Forense (${auditReport.approvedResults.length}/${auditReport.hypothesesTested})`
                : 'Auditoria Forense (10k+)',
              icon: ShieldCheck,
            },
            { id: 'economics', label: 'Economia Deriv & Controle', icon: Scale },
          ] as Array<{ id: HistorianTab; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                active
                  ? 'bg-indigo-600 text-white'
                  : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* ABA 1: RADAR MULTI-HORIZONTE (10/25/50/100) + PULSO ADAPTATIVO + GAPS */}
      {/* ===================================================================== */}
      {activeTab === 'radar' && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
          {/* Coluna Esquerda (7 cols): Fita 25 + Timeline SVG + Tabela 10/25/50/100 */}
          <div className="space-y-4 xl:col-span-7">
            {/* Fita dos Últimos 25 Dígitos */}
            <div className="rounded-lg border border-border/70 bg-background/50 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground flex items-center gap-1.5">
                  <Activity className="h-3.5 w-3.5 text-sky-500" />
                  Bloco Atual dos Últimos 25 Dígitos
                </span>
                {curBlock && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {curBlock.evenCount}P/{curBlock.oddCount}I ({curBlock.evenPct}%) · Alt. {curBlock.alternationPct}% · KL {curBlock.klDivergenceBits}b
                  </span>
                )}
              </div>

              {curBlock ? (
                <div className="flex flex-wrap gap-1.5">
                  {curBlock.digits.map((digit, idx) => {
                    const isLatest = idx === curBlock.digits.length - 1;
                    const isEven = digit % 2 === 0;
                    return (
                      <div
                        key={`${idx}-${digit}`}
                        title={`Posição ${idx + 1}/${curBlock.size} · Dígito ${digit} (${isEven ? 'Par' : 'Ímpar'}, ${digit >= 5 ? 'Alto 5–9' : 'Baixo 0–4'})`}
                        className={cn(
                          'flex h-8 w-8 flex-col items-center justify-center rounded-md border font-mono text-xs font-bold',
                          isEven
                            ? 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300'
                            : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                          isLatest && 'ring-2 ring-indigo-500'
                        )}
                      >
                        <span>{digit}</span>
                        <span className="text-[8px] font-normal opacity-75">
                          {isEven ? 'P' : 'I'}{digit >= 5 ? '↑' : '↓'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Aguardando ticks ao vivo da Deriv...
                </p>
              )}
            </div>

            {/* Timeline SVG dos Blocos de 25 Dígitos */}
            <div className="rounded-lg border border-border/70 bg-background/50 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  Evolução Temporal dos Blocos de 25 Dígitos ({multiHorizon.blockTimeline.length} blocos completos)
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  {multiHorizon.totalLiveTicks} ticks na memória
                </span>
              </div>
              <Block25TimelineSvg blocks={multiHorizon.blockTimeline} />
            </div>

            {/* Comparador Multi-Horizonte (10 · 25 · 50 · 100 ticks) */}
            <div className="overflow-x-auto rounded-lg border border-border/70 bg-background/50">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border/60 bg-muted/40 text-[11px] text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Horizonte</th>
                    <th className="px-3 py-2 font-medium text-right">Par / Ímpar</th>
                    <th className="px-3 py-2 font-medium text-right">Alto (5–9)</th>
                    <th className="px-3 py-2 font-medium text-right">Alternância</th>
                    <th className="px-3 py-2 font-medium text-right">Entropia</th>
                    <th className="px-3 py-2 font-medium text-right">Leitura</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/40 font-mono">
                  {multiHorizon.horizons.map((h) => (
                    <tr key={h.windowSize} className={h.windowSize === 25 ? 'bg-indigo-500/5' : ''}>
                      <td className="px-3 py-1.5 font-sans font-medium">
                        Últimos {h.windowSize} ticks{' '}
                        <span className="text-[10px] text-muted-foreground">({h.availableTicks})</span>
                      </td>
                      <td className="px-3 py-1.5 text-right">{h.evenPct}% Par</td>
                      <td className="px-3 py-1.5 text-right">{h.highPct}%</td>
                      <td className="px-3 py-1.5 text-right">{h.alternationPct}%</td>
                      <td className="px-3 py-1.5 text-right">{h.entropyPct}%</td>
                      <td className="px-3 py-1.5 text-right font-sans text-[11px] text-muted-foreground">
                        {h.biasLabel}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Coluna Direita (5 cols): Ranking ao Vivo do Pulso Multi-Contrato + Monitor de Gap (0–9) */}
          <div className="space-y-4 xl:col-span-5">
            {/* Ranking do Pulso Multi-Contrato */}
            <div className="rounded-lg border border-border/70 bg-background/50 p-3.5 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  Radar de Score Multi-Contrato (0–100)
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Corte: ≥{adaptivePulse.thresholdRequired}
                </span>
              </div>

              {adaptivePulse.candidates.length > 0 ? (
                <div className="space-y-2.5">
                  {adaptivePulse.candidates.map((cand, idx) => {
                    const passes = cand.totalScore >= adaptivePulse.thresholdRequired;
                    return (
                      <div
                        key={cand.bucket}
                        className={cn(
                          'rounded-md border p-2.5 space-y-1.5',
                          idx === 0 && passes
                            ? 'border-emerald-500/40 bg-emerald-500/5'
                            : 'border-border/60 bg-background/70'
                        )}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-foreground">
                            {idx + 1}. {cand.signal.contractLabel}
                          </span>
                          <span className="font-mono tabular-nums font-bold">
                            {cand.totalScore.toFixed(0)}/100 <span className="font-sans text-[9px] font-normal text-muted-foreground">(heurística, não é probabilidade)</span>
                          </span>
                        </div>
                        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={cn(
                              'h-full transition-all',
                              passes ? 'bg-emerald-500' : 'bg-indigo-500/70'
                            )}
                            style={{ width: `${Math.min(100, Math.max(2, cand.totalScore))}%` }}
                          />
                        </div>
                        {(() => {
                          const cEcon = computeSignalEconomics({
                            contractType: cand.signal.contractType,
                            barrier: cand.signal.barrier,
                            stakeUsd: config.baseStakeUsd,
                            payouts: livePayouts,
                            payoutRatioOverride: cand.payoutRatio,
                          });
                          return (
                            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-muted-foreground">
                              <span className="font-mono">
                                Prob. {cEcon.winProbPct.toFixed(0)}% · Payout +{cEcon.payoutPct.toFixed(1)}% · EV{' '}
                                {cEcon.evUsd >= 0 ? '+' : '-'}${Math.abs(cEcon.evUsd).toFixed(3)}
                              </span>
                              <span
                                className={cn(
                                  'font-mono shrink-0',
                                  !cand.passesHouseEdgeFilter && 'text-red-600 dark:text-red-400 font-semibold'
                                )}
                              >
                                Margem {cEcon.houseEdgePct.toFixed(2)}%
                                {!cand.passesHouseEdgeFilter ? ` · bloqueado (> ${maxHouseEdgePct.toFixed(1)}%)` : ''}
                              </span>
                            </div>
                          );
                        })()}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{adaptivePulse.summary}</p>
              )}
            </div>

            {/* Monitor de Gap Geométrico (0–9) */}
            <div className="rounded-lg border border-border/70 bg-background/50 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  Tempo de Espera / Gap por Dígito (0–9)
                </span>
                {multiHorizon.mostOverdueDigit && (
                  <span className="font-mono text-[11px] text-muted-foreground">
                    Maior atraso: #{multiHorizon.mostOverdueDigit.digit} ({multiHorizon.mostOverdueDigit.ticksSinceLastSeen}t)
                  </span>
                )}
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {multiHorizon.digitGaps.map((g) => {
                  const isHighGap = g.ticksSinceLastSeen >= 18;
                  const isHot = g.count25 >= 5;
                  return (
                    <div
                      key={g.digit}
                      title={`Dígito ${g.digit}: ausente há ${g.ticksSinceLastSeen} ticks (percentil geométrico ${g.hazardPercentilePct}%) · ${g.count25}x nos últimos 25 · ${g.count100}x nos últimos 100`}
                      className={cn(
                        'rounded-md border p-2 text-center font-mono',
                        isHighGap
                          ? 'border-amber-500/50 bg-amber-500/10'
                          : isHot
                          ? 'border-sky-500/50 bg-sky-500/10'
                          : 'border-border/60 bg-background/70'
                      )}
                    >
                      <div className="text-xs font-bold text-foreground">{g.digit}</div>
                      <div className="text-[11px] font-semibold text-muted-foreground">
                        {g.ticksSinceLastSeen}t
                      </div>
                      <div className="text-[9px] text-muted-foreground">
                        {g.count25}/25 · p{Math.round(g.hazardPercentilePct)}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* ABA 2: MATRIZ DE TRANSIÇÃO DE MARKOV 10×10 (HEATMAP INTERATIVO)        */}
      {/* ===================================================================== */}
      {activeTab === 'markov' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="space-y-0.5">
              <p className="font-semibold text-foreground">
                Matriz de Transição de Markov P(Próximo Dígito | Dígito Atual) — {displayMarkov.sourceLabel}
              </p>
              <p className="text-[11px] text-muted-foreground">
                A linha destacada em azul corresponde ao <strong>último dígito atual ({multiHorizon.latestDigit ?? '—'})</strong>.
                Em um gerador uniforme puro, toda célula tende a 10,0%.
              </p>
            </div>
            <div className="font-mono text-[11px] text-muted-foreground">
              χ²(df=81) = {displayMarkov.matrix.chiSquareMarkov} · p = {displayMarkov.matrix.pValueMarkov.toFixed(4)}
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border/70">
            <table className="w-full text-center font-mono text-[11px]">
              <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                <tr>
                  <th className="px-2 py-1.5 text-left font-sans">De \ Para</th>
                  {Array.from({ length: 10 }, (_, c) => (
                    <th key={c} className="px-2 py-1.5 font-semibold">
                      {c}
                    </th>
                  ))}
                  <th className="px-2 py-1.5 text-right font-sans">N</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {Array.from({ length: 10 }, (_, r) => {
                  const isCurrentRow = multiHorizon.latestDigit === r;
                  return (
                    <tr key={r} className={isCurrentRow ? 'ring-1 ring-inset ring-indigo-500 bg-indigo-500/10' : ''}>
                      <td className="px-2 py-1.5 text-left font-bold text-foreground">
                        {r} {isCurrentRow ? '◀' : ''}
                      </td>
                      {Array.from({ length: 10 }, (_, c) => {
                        const probPct = (displayMarkov.matrix.probs[r]![c]! * 100);
                        const dev = probPct - 10;
                        const cellCls =
                          dev >= 2.0
                            ? 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-semibold'
                            : dev <= -2.0
                            ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                            : 'text-muted-foreground';
                        return (
                          <td
                            key={c}
                            title={`Transição ${r} → ${c}: ${displayMarkov.matrix.counts[r]![c]} ocorrências (${probPct.toFixed(1)}%)`}
                            className={cn('px-2 py-1.5 tabular-nums', cellCls)}
                          >
                            {probPct.toFixed(1)}%
                          </td>
                        );
                      })}
                      <td className="px-2 py-1.5 text-right text-muted-foreground">
                        {displayMarkov.matrix.rowTotals[r]}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {auditReport && (
            <div className="rounded-lg border border-border/70 bg-muted/20 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-foreground">
                  Política Markov Aprendida Exclusivamente nos 70% de Treino (Zero Vazamento)
                </span>
                <span className="font-mono text-[11px] text-muted-foreground">
                  Validada cegamente nos 30% finais ({auditReport.holdoutTicks.toLocaleString('pt-BR')} ticks)
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {auditReport.learnedMarkovPolicy.map((p) => (
                  <div
                    key={p.digit}
                    className={cn(
                      'rounded-md border border-border/60 bg-background/70 p-2 text-[11px]',
                      multiHorizon.latestDigit === p.digit && 'border-indigo-500 bg-indigo-500/10'
                    )}
                  >
                    <div className="font-mono font-bold">Após {p.digit} → {p.bestContractLabel}</div>
                    <div className="text-[10px] text-muted-foreground font-mono">
                      Treino: {p.trainWinRatePct}% · EV {formatSignedPct(p.trainNetEvPerUsd * 100)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* ABA 3: AUDITORIA FORENSE EM 10.000+ TICKS + CURVA DE EQUITY HOLDOUT   */}
      {/* ===================================================================== */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          {auditReport ? (
            <>
              {/* Resultados Individuais dos Testes de Aleatoriedade (sem índice único agregado) */}
              <div
                data-testid="historian-randomness-tests-grid"
                className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6"
              >
                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <div className="text-[11px] text-muted-foreground">Uniformidade χ²(9)</div>
                  <div className="mt-1 font-mono text-base font-bold text-foreground">
                    p = {auditReport.diagnostics.chiSquarePValue.toFixed(4)}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    χ² = {auditReport.diagnostics.chiSquareUniform} · {auditReport.diagnostics.chiSquarePValue < 0.05 ? 'desvio (p<0,05)' : 'compatível'}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <div className="text-[11px] text-muted-foreground">Markov 10×10 χ²(81)</div>
                  <div className="mt-1 font-mono text-base font-bold text-foreground">
                    p = {auditReport.diagnostics.markovPValue.toFixed(4)}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    χ² = {auditReport.diagnostics.markovChiSquare} · {auditReport.diagnostics.markovPValue < 0.05 ? 'desvio (p<0,05)' : 'independente'}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <div className="text-[11px] text-muted-foreground">Teste de Runs (Par/Ímpar)</div>
                  <div className="mt-1 font-mono text-base font-bold text-foreground">
                    p = {auditReport.diagnostics.runsPValue.toFixed(4)}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    Alt. {auditReport.diagnostics.observedAlternationPct}% · Z = {auditReport.diagnostics.runsZScore >= 0 ? '+' : ''}
                    {auditReport.diagnostics.runsZScore}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <div className="text-[11px] text-muted-foreground">Repetições Seriais (d_t=d_t-1)</div>
                  <div className="mt-1 font-mono text-base font-bold text-foreground">
                    p = {auditReport.diagnostics.serialRepeatPValue.toFixed(4)}
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    Obs. {auditReport.diagnostics.serialRepeatPct}% (esp. 10,0%) · Z = {auditReport.diagnostics.serialRepeatZScore >= 0 ? '+' : ''}
                    {auditReport.diagnostics.serialRepeatZScore}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <div className="text-[11px] text-muted-foreground">Entropia Shannon & Lag-1</div>
                  <div className="mt-1 font-mono text-base font-bold text-foreground">
                    {auditReport.diagnostics.shannonEntropyBits.toFixed(4)} bits
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    Máx {auditReport.diagnostics.maxEntropyBits.toFixed(4)} ({auditReport.diagnostics.entropyEfficiencyPct}%) · r₁={auditReport.diagnostics.lag1Autocorr}
                  </div>
                </div>

                <div className="rounded-lg border border-border/70 bg-muted/20 p-3">
                  <div className="text-[11px] text-muted-foreground">Amostra Auditada</div>
                  <div className="mt-1 font-mono text-base font-bold text-foreground">
                    {auditReport.totalTicks.toLocaleString('pt-BR')} ticks
                  </div>
                  <div className="text-[10px] text-muted-foreground">
                    {formatEpochShort(auditReport.startEpoch)} → {formatEpochShort(auditReport.endEpoch)}
                    {lastFromCache ? ' · cache' : ''}
                  </div>
                </div>
              </div>

              {/* Menor EV Detectável (MDE) para o tamanho atual do holdout */}
              {auditReport.minimumDetectableEv && (
                <div
                  data-testid="historian-mde-card"
                  className="rounded-lg border border-border/70 bg-muted/15 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-foreground">
                        Menor EV Detectável (MDE) no Holdout Atual ({auditReport.minimumDetectableEv.holdoutTicks.toLocaleString('pt-BR')} ticks)
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Vantagem líquida mínima necessária acima do break-even para atingir 80% de potência sob Holm-Bonferroni (FWER ≤ 5%, {auditReport.minimumDetectableEv.hypothesesTested} modelos). Vieses menores que o MDE são estatisticamente indistinguíveis de ruído neste tamanho de amostra.
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <div className="text-sm font-bold text-foreground">
                        +{auditReport.minimumDetectableEv.headlineEvenOddEvPct.toFixed(2)}% EV
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        Par/Ímpar · α_Holm = {(auditReport.minimumDetectableEv.alphaPerTestBonferroni * 100).toFixed(3)}%
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                    {auditReport.minimumDetectableEv.byContract.map((mdeRow) => (
                      <div
                        key={mdeRow.bucket}
                        className="rounded-md border border-border/60 bg-background/70 p-2 font-mono"
                      >
                        <div className="font-sans text-[11px] font-medium text-foreground truncate">
                          {mdeRow.label}
                        </div>
                        <div className="mt-0.5 text-xs font-bold text-indigo-600 dark:text-indigo-400">
                          +{mdeRow.minDetectableEvPct.toFixed(2)}%
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          Acerto ≥ {mdeRow.minDetectableWinRatePct.toFixed(1)}% (BE {mdeRow.breakEvenWinRatePct.toFixed(1)}%)
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Curva de Equity no Holdout Cego de 30% */}
              {inspectedResult && (
                <div className="rounded-lg border border-border/70 bg-background/50 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-semibold text-foreground">
                        Curva de Equity no Holdout Cego (30%) — {inspectedResult.name}
                      </span>
                      <p className="text-[11px] text-muted-foreground">
                        {inspectedResult.status === 'APROVADA'
                          ? 'Aprovada no holdout cego após correção Holm-Bonferroni (FWER ≤ 5%).'
                          : inspectedResult.rejectionReasons[0] || 'Não superou a margem da corretora no holdout.'}
                      </p>
                    </div>
                    <div className="font-mono text-xs">
                      EV Holdout:{' '}
                      <strong
                        className={
                          inspectedResult.holdoutNetEvPerUsd > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-red-600 dark:text-red-400'
                        }
                      >
                        {formatSignedPct(inspectedResult.holdoutNetEvPerUsd * 100)}
                      </strong>{' '}
                      · p-Holm {inspectedResult.holdoutPValueHolm.toFixed(4)} · q-BH{' '}
                      {inspectedResult.holdoutQValueBH.toFixed(4)}
                      {inspectedResult.holdoutMinDetectableEvUsd !== null && (
                        <> · MDE +{(inspectedResult.holdoutMinDetectableEvUsd * 100).toFixed(2)}%</>
                      )}
                    </div>
                  </div>
                  <HoldoutEquitySvg result={inspectedResult} />
                </div>
              )}

              {/* Filtros de categoria */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1">
                  {(Object.keys(CATEGORY_LABELS) as Array<HistorianCategory | 'ALL'>).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategoryFilter(cat)}
                      className={cn(
                        'rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors',
                        categoryFilter === cat
                          ? 'bg-foreground text-background'
                          : 'bg-muted/60 text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {CATEGORY_LABELS[cat]}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  {filteredAuditRows.length} modelos ortogonais · Treino {auditReport.trainTicks.toLocaleString('pt-BR')} / Holdout{' '}
                  {auditReport.holdoutTicks.toLocaleString('pt-BR')}
                </span>
              </div>

              {/* Tabela dos 19 Modelos Ortogonais */}
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                    <tr>
                      <th className="px-3 py-2 font-medium">Modelo / Arquétipo</th>
                      <th className="px-2.5 py-2 font-medium text-right">Sinais (Tr/H)</th>
                      <th className="px-2.5 py-2 font-medium text-right">Acerto / BE</th>
                      <th className="px-2.5 py-2 font-medium text-right">EV Treino</th>
                      <th className="px-2.5 py-2 font-medium text-right">EV Holdout (IC inf.)</th>
                      <th className="px-2.5 py-2 font-medium text-right">p-Holm (regra) / q-BH</th>
                      <th className="px-2.5 py-2 font-medium text-right">Veredito</th>
                      <th className="px-2.5 py-2 font-medium text-right">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {filteredAuditRows.map((row) => {
                      const isInspected = inspectedResult?.id === row.id;
                      return (
                        <tr
                          key={row.id}
                          onClick={() => setInspectedResultId(row.id)}
                          className={cn(
                            'cursor-pointer hover:bg-muted/25',
                            isInspected && 'bg-indigo-500/10'
                          )}
                        >
                          <td className="px-3 py-2">
                            <div className="font-medium text-foreground">{row.name}</div>
                            <div className="text-[10px] text-muted-foreground font-mono">
                              {row.sampleContractLabel} · payout +{(row.payoutRatioUsed * 100).toFixed(1)}% · Final{' '}
                              {row.holdoutFinalEquityR >= 0 ? '+' : ''}
                              {row.holdoutFinalEquityR.toFixed(1)}R
                            </div>
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono">
                            {row.trainTrades} / <strong>{row.holdoutTrades}</strong>
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono">
                            <span
                              className={
                                row.holdoutWinRatePct > row.breakEvenWinRatePct
                                  ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                  : ''
                              }
                            >
                              {row.holdoutWinRatePct.toFixed(1)}%
                            </span>{' '}
                            <span className="text-[10px] text-muted-foreground">
                              / {row.breakEvenWinRatePct.toFixed(1)}%
                            </span>
                          </td>
                          <td
                            className={cn(
                              'px-2.5 py-2 text-right font-mono',
                              row.trainNetEvPerUsd > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                            )}
                          >
                            {formatSignedPct(row.trainNetEvPerUsd * 100)}
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono">
                            <div
                              className={cn(
                                'font-semibold',
                                row.holdoutNetEvPerUsd > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                              )}
                            >
                              {formatSignedPct(row.holdoutNetEvPerUsd * 100)}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              IC: {formatSignedPct(row.holdoutEvCi95LowUsd * 100)}
                            </div>
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono text-[11px]">
                            <div
                              className={
                                row.holdoutPValueHolm < 0.05
                                  ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                                  : ''
                              }
                            >
                              {row.holdoutPValueHolm.toFixed(3)}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              BH {row.holdoutQValueBH.toFixed(3)}
                            </div>
                          </td>
                          <td className="px-2.5 py-2 text-right font-mono text-[11px] font-semibold">
                            <span
                              className={
                                row.status === 'APROVADA'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : row.status === 'AMOSTRA_INSUFICIENTE'
                                  ? 'text-muted-foreground'
                                  : 'text-red-600 dark:text-red-400'
                              }
                            >
                              {row.status === 'APROVADA'
                                ? 'APROVADA'
                                : row.status === 'AMOSTRA_INSUFICIENTE'
                                ? 'AMOSTRA BAIXA'
                                : 'REPROVADA'}
                            </span>
                          </td>
                          <td className="px-2.5 py-2 text-right">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={isAutopilotOn}
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdateHistorianConfig(
                                  {
                                    historianRuleId: row.id,
                                    historianProfile:
                                      row.status === 'APROVADA' || accountType === 'real'
                                        ? 'STRICT_SCIENTIFIC'
                                        : 'RULE_REPLAY_DEMO',
                                    historianAllowDemoOverride:
                                      row.status !== 'APROVADA' && accountType === 'demo',
                                  },
                                  true
                                );
                              }}
                              className="h-6 px-2 text-[10px]"
                            >
                              Selecionar
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-border p-6 text-center space-y-2">
              <p className="text-sm font-semibold text-foreground">
                {isAuditing
                  ? `Calibrando automaticamente ${targetTicks.toLocaleString('pt-BR')} ticks reais para ${activeSymbol || 'o ativo'}...`
                  : `Auditoria automática pronta para ${activeSymbol || 'este ativo'}`}
              </p>
              <p className="text-xs text-muted-foreground max-w-xl mx-auto">
                Assim que você seleciona a estratégia <strong>Historiadora v2</strong>, o download de{' '}
                {targetTicks.toLocaleString('pt-BR')} ticks reais da Deriv, os 6 testes forenses, o treino Markov 10×10
                e a validação no Holdout Cego de 30% rodam automaticamente em segundo plano.
              </p>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* ABA 4: AUDITORIA ECONÔMICA REAL DA DERIV + CONTROLE ALEATÓRIO (CSPRNG)*/}
      {/* ===================================================================== */}
      {activeTab === 'economics' && (
        <div className="space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-foreground">
              Ranking de Custo Real da Deriv por Contrato (Stake atual: ${(livePayouts.quotedStakeUsd ?? config.baseStakeUsd).toFixed(2)})
            </h3>
            <p className="text-xs text-muted-foreground">
              Mesmo quando o mercado é 100% aleatório, o arredondamento de centavos da Deriv torna alguns contratos muito
              mais caros que outros. Ordenado do <strong>menor custo real</strong> para o maior:
            </p>
          </div>

          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">#</th>
                  <th className="px-3 py-2 font-medium">Contrato Deriv</th>
                  <th className="px-3 py-2 font-medium text-right">Chance Teórica</th>
                  <th className="px-3 py-2 font-medium text-right">Payout Stake Atual</th>
                  <th className="px-3 py-2 font-medium text-right">Break-even</th>
                  <th className="px-3 py-2 font-medium text-right">Margem Real</th>
                  <th className="px-3 py-2 font-medium text-right">Penal. Arredond.</th>
                  <th className="px-3 py-2 font-medium text-right">Custo / $100 girados</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50 font-mono">
                {liveEconomics.map((row, idx) => {
                  const blockedByEdge = row.liveHouseEdgePct > maxHouseEdgePct + 1e-6;
                  return (
                    <tr
                      key={row.bucket}
                      className={cn(
                        idx === 0 && !blockedByEdge ? 'bg-emerald-500/5' : '',
                        blockedByEdge && 'bg-red-500/[0.04] opacity-75'
                      )}
                    >
                      <td className="px-3 py-2 font-bold">{idx + 1}</td>
                      <td className="px-3 py-2 font-sans font-medium text-foreground">
                        <span>{row.label}</span>
                        {blockedByEdge && (
                          <span className="ml-2 font-mono text-[10px] font-semibold text-red-600 dark:text-red-400">
                            [Bloqueado &gt; {maxHouseEdgePct.toFixed(1)}%]
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">{row.winProbPct}%</td>
                      <td className="px-3 py-2 text-right">+{row.livePayoutPct.toFixed(1)}%</td>
                      <td className="px-3 py-2 text-right">{row.breakEvenWinRatePct.toFixed(2)}%</td>
                      <td
                        className={cn(
                          'px-3 py-2 text-right font-semibold',
                          blockedByEdge
                            ? 'text-red-600 dark:text-red-400'
                            : row.liveHouseEdgePct <= 3.0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        )}
                      >
                        -{row.liveHouseEdgePct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 text-right text-muted-foreground">
                        {row.roundingPenaltyPct > 0.05 ? `+${row.roundingPenaltyPct.toFixed(2)}%` : '0,00%'}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold">
                        -${row.expectedCostPer100Usd.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {controlResult ? (
            <div
              data-testid="historian-control-test-banner"
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3.5 text-xs',
                controlResult.passed
                  ? 'border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300'
                  : 'border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300'
              )}
            >
              <div className="flex items-center gap-2">
                {controlResult.passed ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                )}
                <span>
                  <strong>
                    Teste de Controle CSPRNG (
                    {controlResult.payoutMode === 'FAIR_ZERO_EV'
                      ? 'EV = 0 · Payouts Justos'
                      : 'Payouts ao Vivo'}
                    ):
                  </strong>{' '}
                  {controlResult.trialsWithAnyApproval}/{controlResult.trials} lotes aleatórios puros de{' '}
                  {controlResult.sampleSizePerTrial.toLocaleString('pt-BR')} ticks ({controlResult.hypothesesPerTrial}{' '}
                  modelos cada) aprovaram falso positivo → taxa = <strong>{controlResult.falsePositiveRatePct}%</strong>{' '}
                  · IC 95%: <strong>[{controlResult.falsePositiveCi95LowPct}% – {controlResult.falsePositiveCi95HighPct}%]</strong>{' '}
                  (regra Holm-Bonferroni · meta FWER ≤ 5,0%).
                </span>
              </div>
              <span className="font-mono font-bold">
                {controlResult.passed ? 'APROVADO' : 'REVISAR'}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-lg border border-dashed border-border p-3.5 text-xs">
              <span className="text-muted-foreground">
                O Teste de Controle CSPRNG (20 lotes aleatórios puros) é calibrado automaticamente logo após a auditoria dos ticks.
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onRunControlTest}
                disabled={isAuditing}
                className="h-8 text-xs"
              >
                <FlaskConical className="mr-1.5 h-3.5 w-3.5" />
                Rodar Agora
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
