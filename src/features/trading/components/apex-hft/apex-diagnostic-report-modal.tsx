// /src/features/trading/components/apex-hft/apex-diagnostic-report-modal.tsx
'use client';

import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import {
  buildProfitLossDiagnosticReport,
  formatProfitLossReportCsv,
  formatProfitLossReportMarkdown,
  type ApexAssetLearningProfile,
  type ApexBucketStats,
  type ApexCauseDiagnosticRow,
  type ApexCauseId,
} from '@/features/trading/services/apex-adaptive-engine';
import type { ApexMonitoredAssetState } from '@/features/trading/hooks/use-apex-hft-desk';
import { cn } from '@/lib/utils';

interface ApexDiagnosticReportModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  focusedSymbol: string;
  radarSymbols: string[];
  assetStates: ApexMonitoredAssetState[];
  learningProfilesBySymbol: Record<string, ApexAssetLearningProfile>;
  onFocusSymbol: (symbol: string) => void;
  onRunStudy: (symbol: string) => void;
  onRunAllStudies: () => void;
  isStudying: boolean;
  isConnected: boolean;
}

type ReportTab = 'overview' | 'losses' | 'wins' | 'assets' | 'buckets';

function fmtUsd(value: number | undefined | null): string {
  const safe = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe).toFixed(2);
  if (safe > 0) return `+$${abs}`;
  if (safe < 0) return `-$${abs}`;
  return `$${abs}`;
}

function fmtOpt(value: number | null | undefined, digits = 2, suffix = ''): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? `${value.toFixed(digits)}${suffix}`
    : '—';
}

function fmtPct(ratio: number | undefined | null): string {
  const safe = typeof ratio === 'number' && Number.isFinite(ratio) ? ratio : 0;
  return `${(safe * 100).toFixed(1)}%`;
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  if (typeof window === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function statusText(status: ApexAssetLearningProfile['status']): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'OOS_VALIDATED':
      return { label: 'OOS Validado', className: 'text-emerald-600 dark:text-emerald-400' };
    case 'DRIFT_PAUSED':
      return { label: 'Pausado (Drift)', className: 'text-amber-600 dark:text-amber-400' };
    case 'LEARNING_LIVE':
      return { label: 'Aprendendo', className: 'text-primary' };
    default:
      return { label: 'Baseline', className: 'text-muted-foreground' };
  }
}

function BucketSummaryRow({ label, stats }: { label: string; stats: ApexBucketStats }) {
  const wr = stats.total > 0 ? stats.wins / stats.total : 0;
  return (
    <div className="px-3 py-2 flex items-center justify-between gap-3 text-xs">
      <div className="flex items-center gap-2 min-w-0">
        <span className="text-foreground font-medium truncate">{label}</span>
        <span className="font-mono tabular-nums text-[11px] text-muted-foreground shrink-0">
          {stats.total}t
        </span>
      </div>
      <div className="flex items-center gap-4 font-mono tabular-nums shrink-0">
        <span className="text-muted-foreground w-14 text-right">
          {stats.total > 0 ? fmtPct(wr) : '—'}
        </span>
        <span
          className={cn(
            'w-20 text-right font-semibold',
            stats.total === 0
              ? 'text-muted-foreground'
              : stats.pnl >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-destructive'
          )}
        >
          {stats.total > 0 ? fmtUsd(stats.pnl) : '—'}
        </span>
      </div>
    </div>
  );
}

function CauseBreakdownTable({
  rows,
  polarity,
  expandedIds,
  onToggleExpand,
  onSelectSymbol,
}: {
  rows: ApexCauseDiagnosticRow[];
  polarity: 'WIN' | 'LOSS';
  expandedIds: Record<string, boolean>;
  onToggleExpand: (id: ApexCauseId) => void;
  onSelectSymbol: (sym: string) => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="py-10 text-center text-xs text-muted-foreground border border-border rounded-lg">
        Nenhum motivo de {polarity === 'LOSS' ? 'prejuízo' : 'lucro'} encontrado no filtro atual.
        Ative &ldquo;Exibir catálogo completo (15 motivos)&rdquo; para estudar todas as regras do motor.
      </div>
    );
  }

  return (
    <div className="border border-border rounded-lg overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
              <th className="py-2 px-3 text-left font-medium">Motivo &amp; Regra</th>
              <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">Ocorr.</th>
              <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">
                % {polarity === 'LOSS' ? 'Perdas' : 'Lucros'}
              </th>
              <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">P&amp;L Total</th>
              <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">Média/Trade</th>
              <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">VR4 / |OFI| / |Z|</th>
              <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">Vol · MFE/MAE</th>
              <th className="py-2 px-3 text-left font-medium whitespace-nowrap">Ativos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => {
              const isExpanded = Boolean(expandedIds[row.id]);
              return (
                <React.Fragment key={row.id}>
                  <tr
                    onClick={() => onToggleExpand(row.id)}
                    className={cn(
                      'cursor-pointer hover:bg-muted/35 transition-colors',
                      row.count === 0 && 'opacity-65'
                    )}
                  >
                    <td className="py-2.5 px-3 align-top">
                      <div className="flex items-start gap-1.5">
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0 mt-0.5" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-0.5 min-w-0">
                          <p className="font-semibold text-foreground">{row.label}</p>
                          <p className="text-[11px] text-muted-foreground leading-snug">
                            {row.triggerCondition}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-foreground whitespace-nowrap align-top">
                      {row.count}x
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap align-top">
                      {row.count > 0 ? `${row.shareWithinPolarityPct.toFixed(1)}%` : '—'}
                    </td>
                    <td
                      className={cn(
                        'py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap align-top',
                        row.count === 0
                          ? 'text-muted-foreground'
                          : row.totalPnL >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-destructive'
                      )}
                    >
                      {row.count > 0 ? fmtUsd(row.totalPnL) : '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap align-top">
                      {row.count > 0 ? fmtUsd(row.avgPnL) : '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap align-top">
                      {row.sampleSizeWithMetrics > 0
                        ? `${fmtOpt(row.avgVr4)} · ${fmtOpt(row.avgAbsOfi)} · ${fmtOpt(row.avgAbsZ)}σ`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-muted-foreground whitespace-nowrap align-top">
                      {row.sampleSizeWithMetrics > 0
                        ? `${fmtOpt(row.avgVolRatio, 2, 'x')}${
                            row.avgMfeBps !== null || row.avgMaeBps !== null
                              ? ` · +${fmtOpt(row.avgMfeBps, 1)}/${fmtOpt(row.avgMaeBps, 1)}`
                              : ''
                          }`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-left align-top">
                      {row.affectedSymbols.length === 0 ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px]">
                          {row.affectedSymbols.slice(0, 3).map((s) => (
                            <button
                              key={s.symbol}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectSymbol(s.symbol);
                              }}
                              className="text-foreground hover:text-primary hover:underline whitespace-nowrap"
                            >
                              {s.symbol}({s.count})
                            </button>
                          ))}
                          {row.affectedSymbols.length > 3 && (
                            <span className="text-muted-foreground">
                              +{row.affectedSymbols.length - 3}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr className="bg-muted/20">
                      <td colSpan={8} className="px-4 py-3">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                          <div className="space-y-1">
                            <p className="text-[11px] font-semibold text-foreground">
                              Leitura Microestrutural
                            </p>
                            <p className="text-muted-foreground leading-relaxed">
                              {row.marketMeaning}
                            </p>
                          </div>
                          <div className="space-y-1">
                            <p className="text-[11px] font-semibold text-foreground">
                              Ajuste Dinâmico Automático
                            </p>
                            <p className="text-muted-foreground leading-relaxed">
                              {row.dynamicAdjustment}
                            </p>
                          </div>
                          <div className="space-y-1">
                            <p className="text-[11px] font-semibold text-foreground">
                              Ação de Calibração Recomendada
                            </p>
                            <p className="text-foreground leading-relaxed">
                              {row.recommendedAction}
                            </p>
                          </div>
                        </div>
                        {row.affectedSymbols.length > 0 && (
                          <div className="mt-3 pt-2.5 border-t border-border flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                            <span className="font-medium text-foreground">
                              Distribuição por ativo:
                            </span>
                            {row.affectedSymbols.map((s) => (
                              <button
                                key={s.symbol}
                                type="button"
                                onClick={() => onSelectSymbol(s.symbol)}
                                className="font-mono tabular-nums hover:text-primary hover:underline"
                              >
                                {s.symbol} · {s.count}x · {fmtUsd(s.pnl)}
                              </button>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ApexDiagnosticReportModal({
  open,
  onOpenChange,
  focusedSymbol,
  radarSymbols,
  assetStates,
  learningProfilesBySymbol,
  onFocusSymbol,
  onRunStudy,
  onRunAllStudies,
  isStudying,
  isConnected,
}: ApexDiagnosticReportModalProps) {
  const [scopeSelection, setScopeSelection] = useState<string>('ALL_RADAR');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'LIVE' | 'REPLAY'>('ALL');
  const [activeTab, setActiveTab] = useState<ReportTab>('overview');
  const [showZeroCauses, setShowZeroCauses] = useState<boolean>(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [copiedMd, setCopiedMd] = useState(false);

  const effectiveScopeSymbol =
    scopeSelection === 'ALL_RADAR'
      ? null
      : radarSymbols.includes(scopeSelection)
        ? scopeSelection
        : focusedSymbol;

  const report = useMemo(
    () =>
      buildProfitLossDiagnosticReport(radarSymbols, learningProfilesBySymbol, {
        scopeSymbol: effectiveScopeSymbol,
        sourceFilter,
      }),
    [radarSymbols, learningProfilesBySymbol, effectiveScopeSymbol, sourceFilter]
  );

  const assetStateMap = useMemo(() => {
    const map: Record<string, ApexMonitoredAssetState> = {};
    for (const st of assetStates) map[st.symbol] = st;
    return map;
  }, [assetStates]);

  const visibleLossCauses = useMemo(
    () => (showZeroCauses ? report.lossCauses : report.lossCauses.filter((c) => c.count > 0)),
    [report.lossCauses, showZeroCauses]
  );

  const visibleWinCauses = useMemo(
    () => (showZeroCauses ? report.winCauses : report.winCauses.filter((c) => c.count > 0)),
    [report.winCauses, showZeroCauses]
  );

  const toggleExpand = (id: ApexCauseId) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleSelectSymbol = (sym: string) => {
    onFocusSymbol(sym);
    setScopeSelection(sym);
  };

  const handleCopyMarkdown = async () => {
    const md = formatProfitLossReportMarkdown(report);
    try {
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      downloadTextFile(
        `apex-diagnostico-lucros-prejuizos-${report.scope === 'ALL_RADAR' ? 'radar' : report.scopeLabel}.md`,
        md,
        'text/markdown;charset=utf-8;'
      );
    }
  };

  const handleDownloadMarkdown = () => {
    const md = formatProfitLossReportMarkdown(report);
    const stamp = new Date().toISOString().slice(0, 10);
    const tag = report.scope === 'ALL_RADAR' ? 'radar-completo' : report.scopeLabel;
    downloadTextFile(`apex-diagnostico-${tag}-${stamp}.md`, md, 'text/markdown;charset=utf-8;');
  };

  const handleDownloadCsv = () => {
    const csv = formatProfitLossReportCsv(report);
    const stamp = new Date().toISOString().slice(0, 10);
    const tag = report.scope === 'ALL_RADAR' ? 'radar-completo' : report.scopeLabel;
    downloadTextFile(`apex-diagnostico-${tag}-${stamp}.csv`, `\uFEFF${csv}`, 'text/csv;charset=utf-8;');
  };

  const handleDownloadJson = () => {
    const stamp = new Date().toISOString().slice(0, 10);
    const tag = report.scope === 'ALL_RADAR' ? 'radar-completo' : report.scopeLabel;
    downloadTextFile(
      `apex-diagnostico-${tag}-${stamp}.json`,
      JSON.stringify(report, null, 2),
      'application/json;charset=utf-8;'
    );
  };

  const warmedAssetsCount = assetStates.filter((a) => a.tickCount >= 30).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl w-[96vw] max-h-[90vh] p-0 gap-0 overflow-hidden flex flex-col">
        {/* Cabeçalho do Relatório */}
        <DialogHeader className="px-6 py-4 border-b border-border space-y-1 shrink-0">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pr-6">
            <div className="space-y-0.5 min-w-0">
              <DialogTitle className="text-base font-semibold font-headline text-foreground">
                Relatório Completo de Diagnóstico de Lucros &amp; Prejuízos
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Radar monitorando {assetStates.length} ativos em paralelo ({warmedAssetsCount}{' '}
                aquecidos) · {report.assetsWithDataCount}/{report.symbolsCovered.length} ativos com
                autópsias no escopo · clique em qualquer motivo para abrir o guia de ajuste dinâmico.
              </DialogDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void handleCopyMarkdown()}
                className="h-8 text-xs whitespace-nowrap"
              >
                {copiedMd ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedMd ? 'Copiado' : 'Copiar (.md)'}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleDownloadMarkdown}
                className="h-8 text-xs whitespace-nowrap"
              >
                <FileText className="h-3.5 w-3.5" />
                Markdown
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleDownloadCsv}
                className="h-8 text-xs whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                CSV
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleDownloadJson}
                className="h-8 text-xs whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                JSON
              </Button>
            </div>
          </div>
        </DialogHeader>

        {/* Barra de Filtros & Navegação */}
        <div className="px-6 py-3 border-b border-border bg-muted/20 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <Select value={scopeSelection} onValueChange={setScopeSelection}>
              <SelectTrigger className="h-8 w-[210px] text-xs bg-background">
                <SelectValue placeholder="Escopo de ativos" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL_RADAR" className="text-xs font-medium">
                  Todo o Radar ({radarSymbols.length} ativos)
                </SelectItem>
                {radarSymbols.map((sym) => (
                  <SelectItem key={sym} value={sym} className="text-xs font-mono">
                    {sym}
                    {sym === focusedSymbol ? ' (em foco)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <ToggleGroup
              type="single"
              value={sourceFilter}
              onValueChange={(v) => {
                if (v === 'ALL' || v === 'LIVE' || v === 'REPLAY') setSourceFilter(v);
              }}
              size="sm"
              className="border border-border rounded-md p-0.5 bg-background h-8"
            >
              <ToggleGroupItem value="ALL" className="h-6.5 px-2.5 text-xs whitespace-nowrap">
                Todas
              </ToggleGroupItem>
              <ToggleGroupItem value="LIVE" className="h-6.5 px-2.5 text-xs whitespace-nowrap">
                Ao Vivo
              </ToggleGroupItem>
              <ToggleGroupItem value="REPLAY" className="h-6.5 px-2.5 text-xs whitespace-nowrap">
                Replay
              </ToggleGroupItem>
            </ToggleGroup>
          </div>

          <ToggleGroup
            type="single"
            value={activeTab}
            onValueChange={(v) => {
              if (
                v === 'overview' ||
                v === 'losses' ||
                v === 'wins' ||
                v === 'assets' ||
                v === 'buckets'
              ) {
                setActiveTab(v);
              }
            }}
            size="sm"
            className="border border-border rounded-md p-0.5 bg-background h-8"
          >
            <ToggleGroupItem value="overview" className="h-6.5 px-2.5 text-xs whitespace-nowrap">
              Resumo &amp; Ações
            </ToggleGroupItem>
            <ToggleGroupItem value="losses" className="h-6.5 px-2.5 text-xs whitespace-nowrap">
              Prejuízos ({report.totalLosses})
            </ToggleGroupItem>
            <ToggleGroupItem value="wins" className="h-6.5 px-2.5 text-xs whitespace-nowrap">
              Lucros ({report.totalWins})
            </ToggleGroupItem>
            <ToggleGroupItem value="assets" className="h-6.5 px-2.5 text-xs whitespace-nowrap">
              Matriz ({report.byAsset.length})
            </ToggleGroupItem>
            <ToggleGroupItem value="buckets" className="h-6.5 px-2.5 text-xs whitespace-nowrap">
              Faixas
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        {/* Corpo com Rolagem */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Faixa KPI Consolidada */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px bg-border border border-border rounded-lg overflow-hidden">
            <div className="bg-card p-3 space-y-0.5">
              <p className="text-[11px] text-muted-foreground">Autópsias Analisadas</p>
              <p className="text-base font-mono tabular-nums font-semibold text-foreground">
                {report.totalAutopsies}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-muted-foreground">
                {report.totalWins}W · {report.totalLosses}L · {report.totalDraws}D
              </p>
            </div>
            <div className="bg-card p-3 space-y-0.5">
              <p className="text-[11px] text-muted-foreground">Taxa de Acerto</p>
              <p className="text-base font-mono tabular-nums font-semibold text-foreground">
                {report.totalAutopsies > 0 ? fmtPct(report.overallWinRate) : '—'}
              </p>
              <p className="text-[11px] text-muted-foreground">
                {report.scopeLabel}
              </p>
            </div>
            <div className="bg-card p-3 space-y-0.5">
              <p className="text-[11px] text-muted-foreground">P&amp;L Líquido Diagnosticado</p>
              <p
                className={cn(
                  'text-base font-mono tabular-nums font-semibold',
                  report.netPnL >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-destructive'
                )}
              >
                {fmtUsd(report.netPnL)}
              </p>
              <p className="text-[11px] font-mono tabular-nums text-muted-foreground">
                +${report.grossProfit.toFixed(2)} / -${report.grossLoss.toFixed(2)}
              </p>
            </div>
            <div className="bg-card p-3 space-y-0.5">
              <p className="text-[11px] text-muted-foreground">Profit Factor</p>
              <p className="text-base font-mono tabular-nums font-semibold text-foreground">
                {report.totalAutopsies > 0 ? report.profitFactor.toFixed(2) : '—'}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Bruto / Perda bruta
              </p>
            </div>
            <div className="bg-card p-3 space-y-0.5">
              <p className="text-[11px] text-muted-foreground">Cobertura do Radar</p>
              <p className="text-base font-mono tabular-nums font-semibold text-foreground">
                {report.assetsWithDataCount}/{report.symbolsCovered.length}
              </p>
              <p className="text-[11px] text-muted-foreground">
                Ativos com histórico
              </p>
            </div>
          </div>

          {report.totalAutopsies === 0 && activeTab === 'overview' && (
            <div className="border border-border rounded-lg p-6 text-center space-y-3 bg-muted/15">
              <p className="text-sm font-semibold text-foreground">
                Ainda não há autópsias registradas neste escopo ({report.scopeLabel})
              </p>
              <p className="text-xs text-muted-foreground max-w-xl mx-auto leading-relaxed">
                O motor já monitora todos os {radarSymbols.length} ativos do Radar Multi-Ativo em
                paralelo. Para popular o relatório completo agora com dados históricos reais,
                execute o Estudo 70/30 em lote ou finalize operações em Shadow/Demo.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  onClick={onRunAllStudies}
                  disabled={isStudying || !isConnected || radarSymbols.length === 0}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  <FlaskConical className="h-3.5 w-3.5" />
                  {isStudying
                    ? 'Executando estudo...'
                    : `Estudar Todos os Ativos (${radarSymbols.length})`}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setShowZeroCauses(true);
                    setActiveTab('losses');
                  }}
                  className="h-8 text-xs whitespace-nowrap"
                >
                  Explorar Catálogo dos 15 Motivos
                </Button>
              </div>
            </div>
          )}

          {/* ABA 1: Resumo & Recomendações */}
          {activeTab === 'overview' && report.totalAutopsies > 0 && (
            <div className="space-y-5">
              {/* Plano de Ajustes Dinâmicos */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-foreground">
                    Plano de Ajustes Dinâmicos Baseado nos Dados
                  </h3>
                  <span className="text-[11px] text-muted-foreground">
                    {report.recommendations.length} recomendação(ões) ativa(s)
                  </span>
                </div>

                {report.recommendations.length === 0 ? (
                  <p className="text-xs text-muted-foreground border border-border rounded-lg p-4">
                    Amostra ainda pequena para recomendações específicas. Acumule mais autópsias ou
                    rode o Estudo 70/30 em lote para gerar diagnósticos comparativos.
                  </p>
                ) : (
                  <div className="border border-border rounded-lg divide-y divide-border">
                    {report.recommendations.map((rec) => (
                      <div
                        key={rec.id}
                        className="p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={cn(
                                'font-mono font-semibold text-[11px]',
                                rec.priority === 'ALTA'
                                  ? 'text-destructive'
                                  : rec.priority === 'MEDIA'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-emerald-600 dark:text-emerald-400'
                              )}
                            >
                              {rec.priority === 'ALTA'
                                ? 'Prioridade Alta'
                                : rec.priority === 'MEDIA'
                                  ? 'Prioridade Média'
                                  : 'Preservar Edge'}
                            </span>
                            <span aria-hidden="true" className="text-muted-foreground">
                              ·
                            </span>
                            <span className="font-semibold text-foreground">{rec.title}</span>
                          </div>
                          <p className="text-xs text-muted-foreground leading-snug">
                            {rec.evidence}
                          </p>
                          <p className="text-xs text-foreground leading-snug">
                            <span className="text-muted-foreground">Ajuste sugerido:</span>{' '}
                            {rec.action}
                          </p>
                        </div>

                        {rec.targetSymbol && (
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => handleSelectSymbol(rec.targetSymbol!)}
                              className="h-7 px-2.5 text-[11px] font-mono whitespace-nowrap"
                            >
                              Filtrar {rec.targetSymbol}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => onRunStudy(rec.targetSymbol!)}
                              disabled={isStudying || !isConnected}
                              className="h-7 px-2.5 text-[11px] whitespace-nowrap"
                            >
                              Estudar 70/30
                            </Button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Comparativo Rápido Top Prejuízos vs Top Lucros */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="border border-border rounded-lg overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-border bg-muted/25 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-destructive">
                      <TrendingDown className="h-3.5 w-3.5" />
                      Principais Motivos de Prejuízo
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('losses')}
                      className="text-[11px] text-primary hover:underline"
                    >
                      Ver detalhes
                    </button>
                  </div>
                  <div className="divide-y divide-border">
                    {report.lossCauses
                      .filter((c) => c.count > 0)
                      .slice(0, 5)
                      .map((row) => (
                        <div key={row.id} className="px-3.5 py-2.5 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{row.label}</span>
                            <span className="font-mono tabular-nums text-destructive font-semibold shrink-0">
                              {row.count}x · {row.shareWithinPolarityPct.toFixed(0)}% ·{' '}
                              {fmtUsd(row.totalPnL)}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-snug">
                            {row.dynamicAdjustment}
                          </p>
                        </div>
                      ))}
                    {report.lossCauses.every((c) => c.count === 0) && (
                      <p className="p-4 text-xs text-muted-foreground">Sem perdas registradas.</p>
                    )}
                  </div>
                </div>

                <div className="border border-border rounded-lg overflow-hidden">
                  <div className="px-3.5 py-2.5 border-b border-border bg-muted/25 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      <TrendingUp className="h-3.5 w-3.5" />
                      Principais Motivos de Lucro
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('wins')}
                      className="text-[11px] text-primary hover:underline"
                    >
                      Ver detalhes
                    </button>
                  </div>
                  <div className="divide-y divide-border">
                    {report.winCauses
                      .filter((c) => c.count > 0)
                      .slice(0, 5)
                      .map((row) => (
                        <div key={row.id} className="px-3.5 py-2.5 space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{row.label}</span>
                            <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400 font-semibold shrink-0">
                              {row.count}x · {row.shareWithinPolarityPct.toFixed(0)}% ·{' '}
                              {fmtUsd(row.totalPnL)}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground leading-snug">
                            {row.recommendedAction}
                          </p>
                        </div>
                      ))}
                    {report.winCauses.every((c) => c.count === 0) && (
                      <p className="p-4 text-xs text-muted-foreground">Sem vitórias registradas.</p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ABA 2 & 3: Motivos de Prejuízo / Lucro */}
          {(activeTab === 'losses' || activeTab === 'wins') && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted-foreground">
                  Clique em qualquer linha para abrir a leitura microestrutural, o ajuste
                  automático do motor e a recomendação de calibração.
                </p>
                <div className="flex items-center gap-2 shrink-0">
                  <Switch
                    id="apex-report-show-zero"
                    checked={showZeroCauses}
                    onCheckedChange={setShowZeroCauses}
                  />
                  <Label
                    htmlFor="apex-report-show-zero"
                    className="text-xs text-foreground cursor-pointer whitespace-nowrap"
                  >
                    Exibir catálogo completo (15 motivos)
                  </Label>
                </div>
              </div>

              <CauseBreakdownTable
                rows={activeTab === 'losses' ? visibleLossCauses : visibleWinCauses}
                polarity={activeTab === 'losses' ? 'LOSS' : 'WIN'}
                expandedIds={expandedIds}
                onToggleExpand={toggleExpand}
                onSelectSymbol={handleSelectSymbol}
              />
            </div>
          )}

          {/* ABA 4: Matriz Multi-Ativo */}
          {activeTab === 'assets' && (
            <div className="border border-border rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/30 text-[11px] text-muted-foreground">
                      <th className="py-2 px-3 text-left font-medium">Ativo</th>
                      <th className="py-2 px-2.5 text-left font-medium whitespace-nowrap">
                        Monitoramento Vivo
                      </th>
                      <th className="py-2 px-2.5 text-left font-medium whitespace-nowrap">
                        Calibração
                      </th>
                      <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">
                        Autópsias
                      </th>
                      <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">
                        Acerto
                      </th>
                      <th className="py-2 px-2.5 text-right font-medium whitespace-nowrap">
                        P&amp;L
                      </th>
                      <th className="py-2 px-2.5 text-left font-medium whitespace-nowrap">
                        Principal Lucro
                      </th>
                      <th className="py-2 px-2.5 text-left font-medium whitespace-nowrap">
                        Principal Prejuízo
                      </th>
                      <th className="py-2 px-3 text-right font-medium whitespace-nowrap">Ação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {report.byAsset.map((asset) => {
                      const liveState = assetStateMap[asset.symbol];
                      const st = statusText(asset.status);
                      return (
                        <tr key={asset.symbol} className="hover:bg-muted/30 transition-colors">
                          <td className="py-2.5 px-3 font-mono font-semibold text-foreground whitespace-nowrap">
                            {asset.symbol}
                            {asset.symbol === focusedSymbol && (
                              <span className="ml-1.5 font-sans text-[11px] font-normal text-primary">
                                foco
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2.5 text-muted-foreground whitespace-nowrap">
                            {liveState ? (
                              <span className="font-mono tabular-nums">
                                {liveState.tickCount}t · {liveState.snapshot.regimeLabel}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <span className={cn('font-medium', st.className)}>{st.label}</span>
                            <span className="text-muted-foreground font-mono tabular-nums ml-1.5">
                              ({asset.activeOffsetsCount}/6)
                            </span>
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                            {asset.totalAutopsies}{' '}
                            <span className="text-muted-foreground">
                              ({asset.wins}W/{asset.losses}L)
                            </span>
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-foreground whitespace-nowrap">
                            {asset.totalAutopsies > 0 ? fmtPct(asset.winRate) : '—'}
                          </td>
                          <td
                            className={cn(
                              'py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap',
                              asset.totalAutopsies === 0
                                ? 'text-muted-foreground'
                                : asset.netPnL >= 0
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-destructive'
                            )}
                          >
                            {asset.totalAutopsies > 0 ? fmtUsd(asset.netPnL) : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {asset.topWinCause
                              ? `${asset.topWinCause.label} (${asset.topWinCause.count}x)`
                              : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-destructive whitespace-nowrap">
                            {asset.topLossCause
                              ? `${asset.topLossCause.label} (${asset.topLossCause.count}x)`
                              : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => handleSelectSymbol(asset.symbol)}
                                className="h-7 px-2 text-[11px]"
                              >
                                Filtrar
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => onRunStudy(asset.symbol)}
                                disabled={isStudying || !isConnected}
                                className="h-7 px-2 text-[11px]"
                              >
                                Estudar
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ABA 5: Faixas Microestruturais Consolidadas */}
          {activeTab === 'buckets' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                <p className="px-3 py-2 text-xs font-semibold bg-muted/25 text-foreground">
                  Fluxo |OFI| ({report.scopeLabel})
                </p>
                <BucketSummaryRow
                  label="Fraco (<0.48)"
                  stats={report.featureBuckets.ofiBand.fraco}
                />
                <BucketSummaryRow
                  label="Moderado (0.48–0.62)"
                  stats={report.featureBuckets.ofiBand.moderado}
                />
                <BucketSummaryRow
                  label="Forte (≥0.62)"
                  stats={report.featureBuckets.ofiBand.forte}
                />
              </div>

              <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                <p className="px-3 py-2 text-xs font-semibold bg-muted/25 text-foreground">
                  Elasticidade |Z| ({report.scopeLabel})
                </p>
                <BucketSummaryRow
                  label="Curto (<1.1σ)"
                  stats={report.featureBuckets.zBand.curto}
                />
                <BucketSummaryRow
                  label="Ótimo (1.1–2.0σ)"
                  stats={report.featureBuckets.zBand.otimo}
                />
                <BucketSummaryRow
                  label="Esticado (≥2.0σ)"
                  stats={report.featureBuckets.zBand.esticado}
                />
              </div>

              <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                <p className="px-3 py-2 text-xs font-semibold bg-muted/25 text-foreground">
                  Vol-of-Vol ({report.scopeLabel})
                </p>
                <BucketSummaryRow
                  label="Calmo (<0.9x)"
                  stats={report.featureBuckets.volBand.calmo}
                />
                <BucketSummaryRow
                  label="Normal (0.9–1.4x)"
                  stats={report.featureBuckets.volBand.normal}
                />
                <BucketSummaryRow
                  label="Elevado (≥1.4x)"
                  stats={report.featureBuckets.volBand.elevado}
                />
              </div>

              <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                <p className="px-3 py-2 text-xs font-semibold bg-muted/25 text-foreground">
                  Desempenho por Estratégia ({report.scopeLabel})
                </p>
                <BucketSummaryRow
                  label="Continuação de Impulso"
                  stats={report.featureBuckets.strategy.IMPULSE_CONTINUATION}
                />
                <BucketSummaryRow
                  label="Snapback Reversivo"
                  stats={report.featureBuckets.strategy.SNAPBACK_REVERSION}
                />
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
