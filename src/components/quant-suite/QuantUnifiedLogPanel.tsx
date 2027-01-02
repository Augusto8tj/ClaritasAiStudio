// /src/components/quant-suite/QuantUnifiedLogPanel.tsx
'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Lightbulb,
  Loader2,
  Radio,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { openAjudaIa } from '@/lib/ajudaIaEvents';
import type {
  ArenaConfig,
  ArenaEngineId,
  ArenaPerformanceMap,
} from '@/features/trading/services/quant-arena-engine';
import type {
  LiveContractMonitorItem,
  QuantRiskPolicy,
  ScalpPolicy,
} from '@/features/trading/services/quant-strike-orchestrator';
import {
  buildStudyCsv,
  buildStudyReportMarkdown,
  computeQuantStudySummary,
  getOriginLabel,
  getRegimeLabelPt,
  type QuantAuditEvent,
  type QuantAuditEventKind,
  type QuantTradeAuditRecord,
} from '@/features/trading/services/quant-study-report';

interface QuantUnifiedLogPanelProps {
  records: QuantTradeAuditRecord[];
  events: QuantAuditEvent[];
  liveContracts: Record<number, LiveContractMonitorItem>;
  liveSpotsByContract: Record<number, number | null>;
  activeSymbol: string | null;
  activeSpotPrice: number | null;
  accountType: 'demo' | 'real';
  riskPolicy: QuantRiskPolicy;
  scalpPolicy: ScalpPolicy;
  arenaConfig: ArenaConfig;
  arenaPerformance: ArenaPerformanceMap;
  onManualScalpSell: (contractId: number, reason?: string) => void;
  onClearAll: () => void;
}

const EVENT_KIND_LABELS: Record<QuantAuditEventKind, string> = {
  entry: 'Entrada',
  exit: 'Saída',
  scalp: 'Scalp',
  arena: 'Auto-Arena',
  gate: 'Veto/Gate',
  research: 'Pesquisa',
  system: 'Sistema',
};

const ENGINE_LABELS: Record<ArenaEngineId, string> = {
  specialists_council: 'Conselho dos 12 Especialistas',
  hf_ensemble: 'HF Strike (8 Estratégias)',
  microstructure: 'Microestrutura & Regime',
  backtest_arena: 'Torneio de Backtesting',
  radar_forex: 'Radar Multi-Ativos & Forex',
  research_ev: 'Pesquisa & Porteiro de Preço',
};

function formatUsd(val: number, signed = false): string {
  const abs = Math.abs(val);
  const formatted = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  if (signed) return `${val >= 0 ? '+' : '-'}${formatted}`;
  return val < 0 ? `-${formatted}` : formatted;
}

function formatTimePt(iso?: string): string {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  return d.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function triggerDownload(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function QuantUnifiedLogPanel({
  records,
  events,
  liveContracts,
  liveSpotsByContract,
  activeSymbol,
  activeSpotPrice,
  accountType,
  riskPolicy,
  scalpPolicy,
  arenaConfig,
  arenaPerformance,
  onManualScalpSell,
  onClearAll,
}: QuantUnifiedLogPanelProps) {
  const { toast } = useToast();
  const [innerTab, setInnerTab] = useState<'trades' | 'timeline' | 'report'>('trades');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'won' | 'lost'>('all');
  const [originFilter, setOriginFilter] = useState<string>('all');
  const [assetFilter, setAssetFilter] = useState<string>('all');
  const [eventKindFilter, setEventKindFilter] = useState<'all' | QuantAuditEventKind>('all');
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const openRecords = useMemo(
    () => records.filter((r) => r.status === 'pending'),
    [records]
  );

  // Relógio visual de 1s ativo SOMENTE enquanto houver ordens abertas (0 CPU quando ocioso)
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (openRecords.length === 0) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [openRecords.length]);

  const uniqueAssets = useMemo(() => {
    const set = new Set<string>();
    records.forEach((r) => {
      if (r.symbol) set.add(r.symbol);
    });
    return Array.from(set).sort();
  }, [records]);

  const filteredRecords = useMemo(() => {
    return records.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (originFilter !== 'all' && r.origin !== originFilter) return false;
      if (assetFilter !== 'all' && r.symbol !== assetFilter) return false;
      return true;
    });
  }, [records, statusFilter, originFilter, assetFilter]);

  const filteredEvents = useMemo(() => {
    if (eventKindFilter === 'all') return events;
    return events.filter((e) => e.kind === eventKindFilter);
  }, [events, eventKindFilter]);

  const studySummary = useMemo(
    () => computeQuantStudySummary(records, scalpPolicy, arenaConfig),
    [records, scalpPolicy, arenaConfig]
  );

  const handleExportMarkdown = () => {
    const md = buildStudyReportMarkdown({
      summary: studySummary,
      records,
      events,
      accountType,
      activeSymbol,
      riskPolicy,
      scalpPolicy,
      arenaConfig,
      arenaPerformance,
    });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerDownload(md, `relatorio-estudos-quant-${stamp}.md`, 'text/markdown;charset=utf-8;');
    toast({
      title: 'Relatório de Estudos exportado (.md)',
      description: `${records.length} operações e ${events.length} eventos incluídos.`,
    });
  };

  const handleExportCsv = () => {
    const csv = buildStudyCsv(filteredRecords);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerDownload(csv, `operacoes-quant-${stamp}.csv`, 'text/csv;charset=utf-8;');
    toast({
      title: 'Planilha CSV exportada',
      description: `${filteredRecords.length} operações com 27 colunas estatísticas.`,
    });
  };

  const handleExportJson = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      accountType,
      activeSymbol,
      config: { riskPolicy, scalpPolicy, arenaConfig },
      arenaPerformance,
      summary: studySummary,
      records,
      events,
    };
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `auditoria-forense-quant-${stamp}.json`,
      'application/json;charset=utf-8;'
    );
    toast({
      title: 'Pacote Forense JSON exportado',
      description: 'Inclui telemetria de entrada/saída, votos dos 5 motores e configurações.',
    });
  };

  const handleSendToClaritas = () => {
    const topInsight = studySummary.tuningInsights[0] || '';
    const prompt = [
      `Analise meu relatório atual da Quant Strike Suite (${accountType.toUpperCase()}):`,
      `- ${studySummary.settledTrades} ops liquidadas (${studySummary.wins}V/${studySummary.losses}D, WinRate ${studySummary.winRatePct}%, P&L ${formatUsd(studySummary.netPnl, true)}, PF ${studySummary.profitFactor}, Expectancy ${formatUsd(studySummary.expectancyUsd, true)})`,
      `- MFE médio: +${studySummary.avgMfePct}% | MFE em perdas: +${studySummary.avgMfeOnLossesPct}% | MAE médio: ${studySummary.avgMaePct}% | Tempo médio: ${studySummary.avgHoldSeconds}s`,
      `- Regimes: ${studySummary.byRegime.map((r) => `${r.label}: ${r.winRatePct}% (${formatUsd(r.netPnl, true)})`).join('; ') || 'sem amostra'}`,
      `- Config atual: Consenso ${arenaConfig.minConsensusPct}%, Quórum ${arenaConfig.minQuorum}/5, EV mín ${riskPolicy.minEvPct}%, Scalp TP +${scalpPolicy.takeProfitPct}%, Trail +${scalpPolicy.trailingArmPct}%/-${scalpPolicy.trailingStepPct}%`,
      topInsight ? `- Observação automática: ${topInsight}` : '',
      `Sugira ajustes práticos nos parâmetros da página para melhorar consistência e relação risco/retorno.`,
    ]
      .filter(Boolean)
      .join('\n');

    openAjudaIa({ prefill: prompt });
  };

  return (
    <Card className="rounded-2xl border-border/80 bg-card shadow-sm overflow-hidden">
      <CardHeader className="pb-3 border-b border-border/60">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <CardTitle className="text-base sm:text-lg font-headline flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary shrink-0" />
              Diário Unificado, Monitor Ao Vivo &amp; Relatório de Estudos
            </CardTitle>
            <CardDescription className="text-xs">
              Registra todas as entradas, saídas, scalps, votos da Auto-Arena e vetos em tempo real para estudo e calibragem das ferramentas.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="default"
              className="h-8 rounded-lg text-xs gap-1.5"
              onClick={handleExportMarkdown}
              title="Baixar Relatório Completo de Estudos em Markdown"
            >
              <FileText className="h-3.5 w-3.5" />
              Relatório (.md)
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 rounded-lg text-xs gap-1.5"
              onClick={handleExportCsv}
              disabled={records.length === 0}
              title="Exportar planilha de operações (CSV)"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              CSV
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 rounded-lg text-xs gap-1.5"
              onClick={handleExportJson}
              title="Exportar dados forenses completos (JSON)"
            >
              <FileJson className="h-3.5 w-3.5" />
              JSON
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 rounded-lg text-xs gap-1.5"
              onClick={handleSendToClaritas}
              title="Enviar resumo dos estudos para a Ajuda IA Claritas sugerir ajustes"
            >
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              Estudar c/ IA
            </Button>
            {(records.length > 0 || events.length > 0) && (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8 rounded-lg text-muted-foreground hover:text-destructive"
                onClick={onClearAll}
                title="Limpar histórico de estudos e operações"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-4">
        {/* ================================================================= */}
        {/* BLOCO VISUAL EM TEMPO REAL: ACOMPANHAMENTO DAS ORDENS ABERTAS     */}
        {/* ================================================================= */}
        <section className="rounded-xl border border-border/80 bg-muted/20 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Radio
                className={cn(
                  'h-4 w-4 shrink-0',
                  openRecords.length > 0
                    ? 'text-emerald-500 animate-pulse'
                    : 'text-muted-foreground'
                )}
              />
              <span className="text-xs font-semibold text-foreground">
                Monitor Visual de Ordens em Tempo Real ({openRecords.length}{' '}
                {openRecords.length === 1 ? 'aberta' : 'abertas'})
              </span>
            </div>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              Sessão: {studySummary.settledTrades} liquidadas · Acerto {studySummary.winRatePct.toFixed(0)}% ·{' '}
              <strong
                className={cn(
                  studySummary.netPnl > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : studySummary.netPnl < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-foreground'
                )}
              >
                {formatUsd(studySummary.netPnl, true)}
              </strong>
            </span>
          </div>

          {openRecords.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/75 py-4 px-3 text-center text-xs text-muted-foreground">
              Nenhuma ordem em andamento. Assim que uma entrada for disparada (Auto-Arena, Piloto ou Manual), o acompanhamento visual de preço, cronômetro e barra de Auto-Scalp aparecerá aqui ao vivo.
            </div>
          ) : (
            <div className="space-y-3">
              {openRecords.map((rec) => {
                const live = liveContracts[rec.contractId];
                const currentSpot =
                  liveSpotsByContract[rec.contractId] ??
                  (rec.symbol === activeSymbol ? activeSpotPrice : null);

                const entrySpot = rec.entryPrice > 0 ? rec.entryPrice : null;
                const spotDelta =
                  entrySpot !== null && currentSpot !== null ? currentSpot - entrySpot : null;
                const isFavorableSpot =
                  spotDelta !== null
                    ? rec.direction === 'rise'
                      ? spotDelta >= 0
                      : spotDelta <= 0
                    : (live?.profit ?? 0) >= 0;

                // Barra de progresso de tempo (elapsed vs expiry)
                const openedAt = live?.openedAtMs ?? (Date.parse(rec.entryTimestamp) || nowMs);
                const expiryAt = live?.expirationTimeMs;
                const elapsedSec = Math.max(0, Math.round((nowMs - openedAt) / 1000));
                const totalSec = expiryAt
                  ? Math.max(1, Math.round((expiryAt - openedAt) / 1000))
                  : live?.maxHoldSeconds || scalpPolicy.maxMultiplierHoldSec;
                const remainingSec = Math.max(0, totalSec - elapsedSec);
                const timeProgressPct = Math.min(100, Math.max(2, (elapsedSec / totalSec) * 100));

                // Barra visual de progresso em direção ao Alvo de Scalp (TP%)
                const liveProfit = live?.profit ?? null;
                const liveProfitPct = live?.profitPct ?? 0;
                const peakMfe = Math.max(rec.peakProfitPct, live?.peakProfitPct ?? 0);
                const tpTarget = Math.max(10, scalpPolicy.takeProfitPct);
                const scalpBarPct = Math.min(
                  100,
                  Math.max(0, (Math.max(0, liveProfitPct) / tpTarget) * 100)
                );
                const trailingMarkerPct = Math.min(
                  98,
                  Math.max(5, (scalpPolicy.trailingArmPct / tpTarget) * 100)
                );

                return (
                  <div
                    key={rec.contractId}
                    className={cn(
                      'rounded-xl border p-3.5 bg-card space-y-3 transition-colors',
                      isFavorableSpot
                        ? 'border-emerald-500/45'
                        : 'border-rose-500/45'
                    )}
                  >
                    {/* Linha 1: Cabeçalho da Ordem Aberta + P&L Ao Vivo + Botão Sair Scalp */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold">
                          <span
                            className={cn(
                              'inline-flex items-center gap-0.5 font-bold',
                              rec.direction === 'rise'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {rec.direction === 'rise' ? (
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowDownRight className="h-3.5 w-3.5" />
                            )}
                            {rec.direction === 'rise' ? 'ALTA' : 'QUEDA'}
                          </span>
                          <span className="text-foreground">{rec.symbol}</span>
                          <span className="text-muted-foreground">·</span>
                          <span className="font-mono">
                            {rec.contractType} ({rec.horizonLabel})
                          </span>
                          <span className="text-muted-foreground">·</span>
                          <span className="text-muted-foreground font-normal">
                            {getOriginLabel(rec.origin)}
                          </span>
                          <span className="font-mono text-[11px] text-muted-foreground font-normal">
                            #{rec.contractId}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground tabular-nums">
                          Stake {formatUsd(rec.stake)}
                          {rec.consensusPct !== undefined
                            ? ` · Consenso ${rec.consensusPct}% (${rec.quorumCount ?? '-'}/5)`
                            : ''}
                          {rec.regime ? ` · ${getRegimeLabelPt(rec.regime)}` : ''}
                        </p>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                        <div className="text-right tabular-nums">
                          <p
                            className={cn(
                              'text-sm font-bold',
                              (liveProfit ?? 0) >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {liveProfit !== null
                              ? `${formatUsd(liveProfit, true)} (${liveProfitPct >= 0 ? '+' : ''}${liveProfitPct.toFixed(1)}%)`
                              : isFavorableSpot
                                ? 'No Lucro (Spot)'
                                : 'Abaixo da Entrada'}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Pico +{peakMfe.toFixed(1)}%
                            {live?.bidPrice !== null && live?.bidPrice !== undefined
                              ? ` · Bid $${live.bidPrice.toFixed(2)}`
                              : ''}
                          </p>
                        </div>

                        <Button
                          type="button"
                          size="sm"
                          variant={liveProfitPct > 0 ? 'default' : 'outline'}
                          className="h-8 text-xs rounded-lg"
                          disabled={!live?.isValidToSell || live?.selling}
                          onClick={() =>
                            onManualScalpSell(rec.contractId, 'Scalp manual no Monitor Visual')
                          }
                        >
                          {live?.selling ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <>
                              <Scissors className="h-3.5 w-3.5 mr-1" />
                              Sair Scalp
                            </>
                          )}
                        </Button>
                      </div>
                    </div>

                    {/* Linha 2: Três Medidores Visuais em Tempo Real (Spot vs Entrada · Cronômetro · Alvo Scalp) */}
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 text-[11px]">
                      {/* Medidor 1: Preço de Entrada vs Spot Atual */}
                      <div className="rounded-lg bg-muted/35 p-2.5 space-y-1 tabular-nums">
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span>Entrada → Spot Atual</span>
                          <span
                            className={cn(
                              'font-semibold',
                              isFavorableSpot
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {spotDelta !== null
                              ? `${spotDelta >= 0 ? '+' : ''}${spotDelta.toFixed(4)}`
                              : 'Aguardando tick'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between font-mono text-xs text-foreground">
                          <span>{entrySpot !== null ? entrySpot.toFixed(4) : '—'}</span>
                          <span className="text-muted-foreground">→</span>
                          <span className="font-semibold">
                            {currentSpot !== null ? currentSpot.toFixed(4) : '—'}
                          </span>
                        </div>
                      </div>

                      {/* Medidor 2: Cronômetro & Barra de Tempo */}
                      <div className="rounded-lg bg-muted/35 p-2.5 space-y-1.5 tabular-nums">
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            Tempo ({elapsedSec}s / {totalSec}s)
                          </span>
                          <span className="font-semibold text-foreground">
                            {remainingSec > 0 ? `${remainingSec}s rest.` : 'Liquidando...'}
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                          <div
                            className="h-full bg-primary transition-all duration-500"
                            style={{ width: `${timeProgressPct}%` }}
                          />
                        </div>
                      </div>

                      {/* Medidor 3: Barra de Progresso até Alvo Scalp (+TP%) com marcador de Trailing */}
                      <div className="rounded-lg bg-muted/35 p-2.5 space-y-1.5 tabular-nums">
                        <div className="flex items-center justify-between text-muted-foreground">
                          <span>Alvo Scalp (+{tpTarget}%)</span>
                          <span className="font-semibold text-foreground">
                            {liveProfitPct >= 0 ? `+${liveProfitPct.toFixed(1)}%` : `${liveProfitPct.toFixed(1)}%`}
                          </span>
                        </div>
                        <div className="relative h-1.5 w-full rounded-full bg-muted overflow-hidden">
                          <div
                            className={cn(
                              'h-full transition-all duration-300',
                              liveProfitPct >= scalpPolicy.trailingArmPct
                                ? 'bg-emerald-500'
                                : 'bg-emerald-500/70'
                            )}
                            style={{ width: `${scalpBarPct}%` }}
                          />
                          <div
                            className="absolute top-0 bottom-0 w-0.5 bg-amber-500"
                            style={{ left: `${trailingMarkerPct}%` }}
                            title={`Arma Trailing em +${scalpPolicy.trailingArmPct}%`}
                          />
                        </div>
                      </div>
                    </div>

                    {live?.scalpReason && (
                      <p className="text-[11px] text-muted-foreground">
                        Auto-Scalp: {live.scalpReason}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* ================================================================= */}
        {/* ABAS INTERNAS: ENTRADAS/SAÍDAS · LINHA DO TEMPO · RELATÓRIO       */}
        {/* ================================================================= */}
        <Tabs
          value={innerTab}
          onValueChange={(v) => setInnerTab(v as 'trades' | 'timeline' | 'report')}
          className="space-y-3"
        >
          <TabsList className="grid grid-cols-1 sm:grid-cols-3 h-auto w-full gap-1.5 p-1.5 rounded-xl bg-muted/55 border border-border/75">
            <TabsTrigger
              value="trades"
              className="min-h-[40px] rounded-lg px-3.5 py-2 text-[13px] font-headline font-semibold tracking-[-0.01em] whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-xs"
            >
              Entradas &amp; Saídas ({records.length})
            </TabsTrigger>
            <TabsTrigger
              value="timeline"
              className="min-h-[40px] rounded-lg px-3.5 py-2 text-[13px] font-headline font-semibold tracking-[-0.01em] whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-xs"
            >
              Linha do Tempo ({events.length})
            </TabsTrigger>
            <TabsTrigger
              value="report"
              className="min-h-[40px] rounded-lg px-3.5 py-2 text-[13px] font-headline font-semibold tracking-[-0.01em] whitespace-nowrap text-foreground/80 hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground data-[state=active]:shadow-xs"
            >
              Relatório &amp; Diagnóstico
            </TabsTrigger>
          </TabsList>

          {/* ABA 1: REGISTRO COMPLETO DE ENTRADAS E SAÍDAS */}
          <TabsContent value="trades" className="space-y-3 mt-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs"
              >
                <option value="all">Status: Todos ({records.length})</option>
                <option value="pending">Abertas ({openRecords.length})</option>
                <option value="won">Ganhos ({studySummary.wins})</option>
                <option value="lost">Perdas ({studySummary.losses})</option>
              </select>

              <select
                value={originFilter}
                onChange={(e) => setOriginFilter(e.target.value)}
                className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs"
              >
                <option value="all">Origem: Todas</option>
                <option value="auto_arena">Auto-Arena</option>
                <option value="autopilot">Piloto Automático</option>
                <option value="manual">Manual</option>
                <option value="hf_strike">HF Strike</option>
                <option value="broker_sync">Sincronizado Deriv</option>
              </select>

              <select
                value={assetFilter}
                onChange={(e) => setAssetFilter(e.target.value)}
                className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs"
              >
                <option value="all">Ativo: Todos</option>
                {uniqueAssets.map((sym) => (
                  <option key={sym} value={sym}>
                    {sym}
                  </option>
                ))}
              </select>

              <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
                Exibindo {filteredRecords.length} de {records.length} registros
              </span>
            </div>

            {filteredRecords.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border/80 py-8 px-4 text-center text-xs text-muted-foreground">
                Nenhuma operação encontrada com os filtros atuais. Todas as ordens da Auto-Arena, Piloto e Manual ficam registradas aqui automaticamente.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-border/70 max-h-[420px] overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-muted/90 backdrop-blur-xs z-10">
                    <tr className="border-b border-border/70 text-left text-[11px] text-muted-foreground">
                      <th className="py-2 px-3 font-medium">Hora / Ativo</th>
                      <th className="py-2 px-2.5 font-medium">Origem &amp; Contrato</th>
                      <th className="py-2 px-2.5 font-medium">Entrada → Saída</th>
                      <th className="py-2 px-2.5 font-medium">Regime / Consenso</th>
                      <th className="py-2 px-2.5 font-medium text-right">MFE / MAE</th>
                      <th className="py-2 px-3 font-medium text-right">Resultado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {filteredRecords.map((rec) => {
                      const isExpanded = expandedId === rec.contractId;
                      return (
                        <React.Fragment key={rec.contractId}>
                          <tr
                            className="hover:bg-muted/20 cursor-pointer"
                            onClick={() =>
                              setExpandedId(isExpanded ? null : rec.contractId)
                            }
                          >
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                {rec.direction === 'rise' ? (
                                  <ArrowUpRight className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                                ) : (
                                  <ArrowDownRight className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                                )}
                                <div>
                                  <p className="font-semibold text-foreground">
                                    {rec.symbol}{' '}
                                    <span className="text-[10px] font-normal text-muted-foreground">
                                      ({rec.accountType.toUpperCase()})
                                    </span>
                                  </p>
                                  <p className="text-[11px] text-muted-foreground tabular-nums">
                                    {formatTimePt(rec.entryTimestamp)}
                                    {rec.exitTimestamp ? ` → ${formatTimePt(rec.exitTimestamp)}` : ''}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5">
                              <p className="font-medium text-foreground whitespace-nowrap">
                                {getOriginLabel(rec.origin)} · {rec.contractType} {rec.horizonLabel}
                              </p>
                              <p className="text-[11px] text-muted-foreground truncate max-w-[190px]">
                                {rec.championStrategy || rec.strategyTag}
                              </p>
                            </td>
                            <td className="py-2.5 px-2.5 font-mono text-[11px] tabular-nums whitespace-nowrap">
                              <p className="text-foreground">
                                {rec.entryPrice > 0 ? rec.entryPrice.toFixed(4) : '—'} →{' '}
                                {rec.exitPrice && rec.exitPrice > 0 ? rec.exitPrice.toFixed(4) : '—'}
                              </p>
                              <p className="text-muted-foreground font-sans">
                                Stake {formatUsd(rec.stake)}
                                {rec.holdSeconds ? ` · ${rec.holdSeconds}s` : ''}
                              </p>
                            </td>
                            <td className="py-2.5 px-2.5">
                              <p className="text-foreground whitespace-nowrap">
                                {getRegimeLabelPt(rec.regime)}
                              </p>
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                {rec.consensusPct !== undefined
                                  ? `Consenso ${rec.consensusPct}% (${rec.quorumCount ?? '-'}/5)`
                                  : 'Sem consenso Arena'}
                                {rec.quotedEvPct !== undefined
                                  ? ` · EV ${rec.quotedEvPct >= 0 ? '+' : ''}${rec.quotedEvPct.toFixed(1)}%`
                                  : ''}
                              </p>
                            </td>
                            <td className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap text-[11px]">
                              <span className="text-emerald-600 dark:text-emerald-400">
                                +{rec.peakProfitPct.toFixed(1)}%
                              </span>
                              <span className="text-muted-foreground"> / </span>
                              <span className="text-rose-600 dark:text-rose-400">
                                {rec.minProfitPct.toFixed(1)}%
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                              <div className="flex items-center justify-end gap-1.5">
                                <div>
                                  <p
                                    className={cn(
                                      'font-bold',
                                      rec.status === 'pending'
                                        ? 'text-amber-600 dark:text-amber-400'
                                        : (rec.pnl ?? 0) >= 0
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-rose-600 dark:text-rose-400'
                                    )}
                                  >
                                    {rec.status === 'pending'
                                      ? 'ABERTA'
                                      : formatUsd(rec.pnl ?? 0, true)}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground truncate max-w-[120px]">
                                    {rec.exitReason || (rec.status === 'pending' ? 'Em curso' : 'Liquidada')}
                                  </p>
                                </div>
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                                )}
                              </div>
                            </td>
                          </tr>

                          {/* Detalhe Forense Expansível (Microestrutura + Votos dos 5 Motores na Entrada) */}
                          {isExpanded && (
                            <tr className="bg-muted/25">
                              <td colSpan={6} className="px-4 py-3 text-[11px] space-y-2">
                                <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground tabular-nums">
                                  <span>
                                    Contrato: <strong className="text-foreground">#{rec.contractId}</strong>
                                  </span>
                                  {rec.kaufmanER !== undefined && (
                                    <span>
                                      Kaufman ER: <strong className="text-foreground">{rec.kaufmanER.toFixed(2)}</strong>
                                    </span>
                                  )}
                                  {rec.varianceRatio4 !== undefined && (
                                    <span>
                                      VR(4): <strong className="text-foreground">{rec.varianceRatio4.toFixed(2)}</strong>
                                    </span>
                                  )}
                                  {rec.rsi14 !== undefined && (
                                    <span>
                                      RSI(14): <strong className="text-foreground">{rec.rsi14.toFixed(0)}</strong>
                                    </span>
                                  )}
                                  {rec.atrBps !== undefined && (
                                    <span>
                                      ATR: <strong className="text-foreground">{rec.atrBps.toFixed(1)} bps</strong>
                                    </span>
                                  )}
                                  {rec.quotedPayoutPct !== undefined && (
                                    <span>
                                      Payout Cotado:{' '}
                                      <strong className="text-foreground">{rec.quotedPayoutPct.toFixed(1)}%</strong>
                                    </span>
                                  )}
                                </div>

                                {rec.engineVotes && rec.engineVotes.length > 0 && (
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 border-t border-border/50">
                                    <span className="font-medium text-foreground">
                                      Votos na Entrada:
                                    </span>
                                    {rec.engineVotes.map((ev) => (
                                      <span key={ev.id} className="tabular-nums text-muted-foreground">
                                        {ev.shortName}:{' '}
                                        <strong
                                          className={cn(
                                            ev.vote === 'rise'
                                              ? 'text-emerald-600 dark:text-emerald-400'
                                              : ev.vote === 'fall'
                                                ? 'text-rose-600 dark:text-rose-400'
                                                : 'text-muted-foreground'
                                          )}
                                        >
                                          {ev.vote === 'rise'
                                            ? 'ALTA'
                                            : ev.vote === 'fall'
                                              ? 'QUEDA'
                                              : 'NEUTRO'}
                                        </strong>
                                        {ev.score > 0 ? ` (${ev.score}%)` : ''}
                                      </span>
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
            )}
          </TabsContent>

          {/* ABA 2: LINHA DO TEMPO COMPLETA DE EVENTOS, VETOS, SCALPS E DECISÕES */}
          <TabsContent value="timeline" className="space-y-3 mt-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={eventKindFilter}
                onChange={(e) => setEventKindFilter(e.target.value as any)}
                className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs"
              >
                <option value="all">Todos os Eventos ({events.length})</option>
                {(Object.keys(EVENT_KIND_LABELS) as QuantAuditEventKind[]).map((k) => (
                  <option key={k} value={k}>
                    {EVENT_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
              <span className="ml-auto text-[11px] text-muted-foreground tabular-nums">
                {filteredEvents.length} evento(s) registrado(s)
              </span>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border/80 py-8 px-4 text-center text-xs text-muted-foreground">
                Nenhum evento registrado ainda. Entradas, liquidações, saídas de scalp, rotações de ativo e vetos de EV aparecem aqui em ordem cronológica.
              </div>
            ) : (
              <div className="rounded-xl border border-border/70 divide-y divide-border/60 max-h-[380px] overflow-y-auto">
                {filteredEvents.map((ev) => (
                  <div key={ev.id} className="p-3 space-y-0.5 text-xs hover:bg-muted/20">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={cn(
                            'text-[10px] font-bold uppercase tracking-wide shrink-0',
                            ev.kind === 'entry'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : ev.kind === 'exit' || ev.kind === 'scalp'
                                ? 'text-primary'
                                : ev.kind === 'gate'
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-muted-foreground'
                          )}
                        >
                          [{EVENT_KIND_LABELS[ev.kind]}]
                        </span>
                        <span className="font-semibold text-foreground truncate">{ev.summary}</span>
                      </div>
                      <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                        {ev.timeLabel}
                      </span>
                    </div>
                    <p className="text-[11px] text-muted-foreground leading-relaxed">{ev.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          {/* ABA 3: RELATÓRIO DE ESTUDOS & DIAGNÓSTICO DE CALIBRAGEM */}
          <TabsContent value="report" className="space-y-4 mt-0">
            {/* KPIs Estatísticos de Estudo */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 tabular-nums">
              <div className="rounded-xl border border-border/75 bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">P&amp;L Líquido</p>
                <p
                  className={cn(
                    'text-base font-bold font-headline',
                    studySummary.netPnl >= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  )}
                >
                  {formatUsd(studySummary.netPnl, true)}
                </p>
              </div>
              <div className="rounded-xl border border-border/75 bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">Taxa de Acerto</p>
                <p className="text-base font-bold font-headline">
                  {studySummary.winRatePct.toFixed(1)}%
                </p>
                <p className="text-[10px] text-muted-foreground">
                  {studySummary.wins}V / {studySummary.losses}D
                </p>
              </div>
              <div className="rounded-xl border border-border/75 bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">Profit Factor</p>
                <p className="text-base font-bold font-headline">
                  {studySummary.profitFactor.toFixed(2)}
                </p>
              </div>
              <div className="rounded-xl border border-border/75 bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">Expectancy</p>
                <p className="text-base font-bold font-headline">
                  {formatUsd(studySummary.expectancyUsd, true)}
                </p>
              </div>
              <div className="rounded-xl border border-border/75 bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">MFE / MAE Médio</p>
                <p className="text-sm font-bold font-headline">
                  +{studySummary.avgMfePct.toFixed(0)}% / {studySummary.avgMaePct.toFixed(0)}%
                </p>
              </div>
              <div className="rounded-xl border border-border/75 bg-muted/20 p-3">
                <p className="text-[11px] text-muted-foreground">Drawdown Máx</p>
                <p className="text-base font-bold font-headline text-rose-600 dark:text-rose-400">
                  -{formatUsd(studySummary.maxDrawdownUsd)}
                </p>
              </div>
            </div>

            {/* Diagnóstico Automático para Ajuste das Ferramentas */}
            <div className="rounded-xl border border-primary/30 bg-primary/5 p-3.5 space-y-2">
              <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                <Lightbulb className="h-4 w-4 text-primary shrink-0" />
                Diagnóstico Automático para Ajuste das Ferramentas
              </p>
              <ul className="space-y-1.5 text-xs text-muted-foreground list-disc pl-4">
                {studySummary.tuningInsights.map((insight, idx) => (
                  <li key={idx} className="leading-relaxed">
                    {insight}
                  </li>
                ))}
              </ul>
            </div>

            {/* Tabelas Comparativas: Por Regime e Por Motor da Auto-Arena */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-xl border border-border/70 overflow-hidden">
                <div className="bg-muted/35 px-3 py-2 text-xs font-semibold border-b border-border/70">
                  Desempenho por Regime de Mercado
                </div>
                {studySummary.byRegime.length === 0 ? (
                  <p className="p-4 text-xs text-muted-foreground text-center">
                    Sem operações liquidadas ainda.
                  </p>
                ) : (
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/60 text-left text-[11px] text-muted-foreground">
                        <th className="py-1.5 px-3 font-medium">Regime</th>
                        <th className="py-1.5 px-2 font-medium text-right">Ops</th>
                        <th className="py-1.5 px-2 font-medium text-right">Acerto</th>
                        <th className="py-1.5 px-3 font-medium text-right">P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50 tabular-nums">
                      {studySummary.byRegime.map((row) => (
                        <tr key={row.key}>
                          <td className="py-2 px-3 font-medium">{row.label}</td>
                          <td className="py-2 px-2 text-right">{row.trades}</td>
                          <td className="py-2 px-2 text-right">{row.winRatePct.toFixed(0)}%</td>
                          <td
                            className={cn(
                              'py-2 px-3 text-right font-semibold',
                              row.netPnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {formatUsd(row.netPnl, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="rounded-xl border border-border/70 overflow-hidden">
                <div className="bg-muted/35 px-3 py-2 text-xs font-semibold border-b border-border/70">
                  Assertividade dos 5 Motores da Auto-Arena
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border/60 text-left text-[11px] text-muted-foreground">
                      <th className="py-1.5 px-3 font-medium">Motor</th>
                      <th className="py-1.5 px-2 font-medium text-right">V / D</th>
                      <th className="py-1.5 px-3 font-medium text-right">Acerto</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50 tabular-nums">
                    {(Object.keys(ENGINE_LABELS) as ArenaEngineId[]).map((id) => {
                      const p = arenaPerformance[id] || { wins: 0, losses: 0 };
                      const tot = p.wins + p.losses;
                      const wr = tot > 0 ? `${((p.wins / tot) * 100).toFixed(0)}%` : '—';
                      return (
                        <tr key={id}>
                          <td className="py-2 px-3 font-medium">{ENGINE_LABELS[id]}</td>
                          <td className="py-2 px-2 text-right text-muted-foreground">
                            {p.wins}V / {p.losses}D
                          </td>
                          <td className="py-2 px-3 text-right font-semibold">{wr}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {studySummary.byAsset.length > 0 && (
              <div className="rounded-xl border border-border/70 overflow-hidden">
                <div className="bg-muted/35 px-3 py-2 text-xs font-semibold border-b border-border/70">
                  Desempenho por Ativo &amp; Origem
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border/60">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/60 text-left text-[11px] text-muted-foreground">
                        <th className="py-1.5 px-3 font-medium">Ativo</th>
                        <th className="py-1.5 px-2 font-medium text-right">Ops</th>
                        <th className="py-1.5 px-2 font-medium text-right">Acerto</th>
                        <th className="py-1.5 px-3 font-medium text-right">P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50 tabular-nums">
                      {studySummary.byAsset.map((row) => (
                        <tr key={row.key}>
                          <td className="py-2 px-3 font-medium">{row.label}</td>
                          <td className="py-2 px-2 text-right">{row.trades}</td>
                          <td className="py-2 px-2 text-right">{row.winRatePct.toFixed(0)}%</td>
                          <td
                            className={cn(
                              'py-2 px-3 text-right font-semibold',
                              row.netPnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {formatUsd(row.netPnl, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border/60 text-left text-[11px] text-muted-foreground">
                        <th className="py-1.5 px-3 font-medium">Origem</th>
                        <th className="py-1.5 px-2 font-medium text-right">Ops</th>
                        <th className="py-1.5 px-2 font-medium text-right">Acerto</th>
                        <th className="py-1.5 px-3 font-medium text-right">P&amp;L</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/50 tabular-nums">
                      {studySummary.byOrigin.map((row) => (
                        <tr key={row.key}>
                          <td className="py-2 px-3 font-medium">{row.label}</td>
                          <td className="py-2 px-2 text-right">{row.trades}</td>
                          <td className="py-2 px-2 text-right">{row.winRatePct.toFixed(0)}%</td>
                          <td
                            className={cn(
                              'py-2 px-3 text-right font-semibold',
                              row.netPnl >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            )}
                          >
                            {formatUsd(row.netPnl, true)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-9 rounded-xl text-xs gap-1.5"
                onClick={handleExportMarkdown}
              >
                <Download className="h-3.5 w-3.5" />
                Baixar Relatório Completo (.md)
              </Button>
            </div>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
