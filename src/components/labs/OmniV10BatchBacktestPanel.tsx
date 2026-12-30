'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Database,
  Download,
  Play,
  Search,
  Square,
  Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  BATCH_BACKTEST_TIMEFRAMES,
  buildBatchBacktestCsv,
  type BatchBacktestRow,
  type BatchBacktestRowStatus,
  type BatchBacktestSummary,
  type BatchBacktestTimeframe,
} from '@/engines/omni-v10-batch-backtest';
import {
  clearBatchHistoryCache,
  getBatchHistoryCacheStats,
  runBatchBacktestOverDeriv,
  type BatchBacktestProgress,
  type BatchHistoryCacheStats,
} from '@/services/omni-v10-batch-history-service';
import type {
  DerivActiveSymbolItem,
  OmniV10AssetClass,
  OmniV10ExecutableStrategy,
  OmniV10RiskConfig,
  RealCostStore,
} from '@/types/omni-desk-v10';

interface OmniV10BatchBacktestPanelProps {
  config: OmniV10RiskConfig;
  realCostStore: RealCostStore;
  liveActiveSymbols: DerivActiveSymbolItem[];
  onSelectSymbolAndTimeframe?: (symbol: string, timeframe: BatchBacktestTimeframe) => void;
}

type SortField =
  | 'correctedBootstrapLowerCiR'
  | 'netExpectancyR'
  | 'holdoutExpectancyR'
  | 'holdoutCorrectedLowerCiR'
  | 'trades'
  | 'maxDrawdownR';

function formatShortUtcDate(ts: number | null): string {
  if (ts === null || !Number.isFinite(ts)) return '—';
  const d = new Date(ts);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function formatStrategyShort(strategy: OmniV10ExecutableStrategy): string {
  return strategy === 'TREND_KALMAN_BREAKOUT' ? 'Trend Kalman' : 'Mean Rev Keltner';
}

function formatStatusLabel(status: BatchBacktestRowStatus): string {
  switch (status) {
    case 'APROVADO':
      return 'Aprovado';
    case 'SEM_VANTAGEM':
      return 'Sem vantagem';
    case 'AMOSTRA_INSUFICIENTE':
      return 'Amostra insuficiente';
    case 'CUSTO_NAO_MEDIDO':
      return 'Custo não medido';
    case 'SEM_MULTIPLIER':
      return 'Sem Multiplier';
    case 'ERRO_DADOS':
      return 'Erro de dados';
  }
}

export function OmniV10BatchBacktestPanel({
  config,
  realCostStore,
  liveActiveSymbols,
  onSelectSymbolAndTimeframe,
}: OmniV10BatchBacktestPanelProps) {
  const [filterClass, setFilterClass] = useState<'ALL' | 'SYNTH_24X7' | OmniV10AssetClass>('ALL');
  const [tfFilter, setTfFilter] = useState<'ALL' | BatchBacktestTimeframe>('ALL');
  const [strategyFilter, setStrategyFilter] = useState<'ALL' | OmniV10ExecutableStrategy>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | BatchBacktestRowStatus>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [ignoreCache, setIgnoreCache] = useState(false);

  const [sortField, setSortField] = useState<SortField>('correctedBootstrapLowerCiR');
  const [sortDesc, setSortDesc] = useState(true);

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<BatchBacktestProgress | null>(null);
  const [partialRows, setPartialRows] = useState<BatchBacktestRow[]>([]);
  const [summary, setSummary] = useState<BatchBacktestSummary | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cacheStats, setCacheStats] = useState<BatchHistoryCacheStats>({
    candleSeriesCount: 0,
    contractsForCount: 0,
    totalCachedCandles: 0,
  });

  const abortRef = useRef<AbortController | null>(null);

  const refreshCacheStats = useCallback(async () => {
    const stats = await getBatchHistoryCacheStats();
    setCacheStats(stats);
  }, []);

  useEffect(() => {
    void refreshCacheStats();
  }, [refreshCacheStats]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleStartBatch = useCallback(async () => {
    if (running) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setRunning(true);
    setErrorMsg(null);
    setSummary(null);
    setPartialRows([]);

    try {
      const result = await runBatchBacktestOverDeriv({
        config,
        realCostStore,
        activeSymbols: liveActiveSymbols.length > 0 ? liveActiveSymbols : undefined,
        filterClass,
        timeframes: BATCH_BACKTEST_TIMEFRAMES,
        ignoreCache,
        signal: controller.signal,
        onProgress: (p) => setProgress(p),
        onPairEvaluated: (rows) => {
          setPartialRows((prev) => [...prev, ...rows]);
        },
      });
      setSummary(result);
      await refreshCacheStats();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Falha inesperada no Backtest em Lote.');
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  }, [running, config, realCostStore, liveActiveSymbols, filterClass, ignoreCache, refreshCacheStats]);

  const handleCancelBatch = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const handleClearCache = useCallback(async () => {
    await clearBatchHistoryCache();
    await refreshCacheStats();
  }, [refreshCacheStats]);

  const activeRows = useMemo<BatchBacktestRow[]>(() => {
    return summary ? summary.rows : partialRows;
  }, [summary, partialRows]);

  const filteredAndSortedRows = useMemo<BatchBacktestRow[]>(() => {
    const q = searchTerm.trim().toLowerCase();
    const filtered = activeRows.filter((r) => {
      if (tfFilter !== 'ALL' && r.timeframe !== tfFilter) return false;
      if (strategyFilter !== 'ALL' && r.strategy !== strategyFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (
        q &&
        !r.symbol.toLowerCase().includes(q) &&
        !r.label.toLowerCase().includes(q) &&
        !r.shortLabel.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      const av = a[sortField];
      const bv = b[sortField];
      const diff = sortDesc ? bv - av : av - bv;
      if (diff !== 0) return diff;
      return a.symbol.localeCompare(b.symbol);
    });
  }, [activeRows, tfFilter, strategyFilter, statusFilter, searchTerm, sortField, sortDesc]);

  const handleToggleSort = useCallback(
    (field: SortField) => {
      if (sortField === field) {
        setSortDesc((prev) => !prev);
      } else {
        setSortField(field);
        setSortDesc(true);
      }
    },
    [sortField]
  );

  const handleExportCsv = useCallback(() => {
    const rowsToExport = filteredAndSortedRows.length > 0 ? filteredAndSortedRows : activeRows;
    if (rowsToExport.length === 0) return;
    const csv = buildBatchBacktestCsv(rowsToExport);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `apex-omni-v10-backtest-lote-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [filteredAndSortedRows, activeRows]);

  const progressPct = useMemo(() => {
    if (!progress || progress.totalSteps <= 0) return 0;
    return Math.min(100, Math.round((progress.completedSteps / progress.totalSteps) * 100));
  }, [progress]);

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return <ArrowUpDown className="ml-1 inline h-3 w-3 opacity-40" />;
    return sortDesc ? (
      <ArrowDown className="ml-1 inline h-3 w-3 text-primary" />
    ) : (
      <ArrowUp className="ml-1 inline h-3 w-3 text-primary" />
    );
  };

  return (
    <div className="space-y-4 p-4">
      {/* Cabeçalho e controles principais */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground">
            Backtest em Lote — Todos os Ativos Multiplier (M15, H1 e H4)
          </h3>
          <p className="text-xs text-muted-foreground">
            Modo somente leitura (nunca envia ordens, nem altera parâmetros, limite de custo de 10% ou gates).
            Usa o motor real do ao vivo com multiplicadores contracts_for, spread p75, comissão real medida via proposal
            (linhas sem comissão medida ficam bloqueadas como Custo não medido), slippage de{' '}
            <span className="font-mono tabular-nums">{config.paperSlippageBps} bps</span>, holdout final de 30%
            (mínimo de 200 trades no holdout), bootstrap por blocos com B proporcional a M e correção Holm-Bonferroni / DSR.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!running ? (
            <Button
              size="sm"
              onClick={() => void handleStartBatch()}
              className="h-8 px-3 text-xs whitespace-nowrap"
            >
              <Play className="mr-1.5 h-3.5 w-3.5" />
              Executar Backtest em Lote
            </Button>
          ) : (
            <Button
              size="sm"
              variant="destructive"
              onClick={handleCancelBatch}
              className="h-8 px-3 text-xs whitespace-nowrap"
            >
              <Square className="mr-1.5 h-3.5 w-3.5" />
              Cancelar
            </Button>
          )}

          <Button
            size="sm"
            variant="outline"
            disabled={activeRows.length === 0}
            onClick={handleExportCsv}
            className="h-8 px-3 text-xs whitespace-nowrap"
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Exportar CSV ({filteredAndSortedRows.length})
          </Button>

          <Button
            size="sm"
            variant="ghost"
            disabled={running || (cacheStats.candleSeriesCount === 0 && cacheStats.contractsForCount === 0)}
            onClick={() => void handleClearCache()}
            className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            Limpar Cache ({cacheStats.candleSeriesCount})
          </Button>
        </div>
      </div>

      {/* Filtro de classe antes da execução + opção de cache local */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-muted/40 p-1">
          {(
            [
              { id: 'ALL', label: 'Todos Multiplier' },
              { id: 'SYNTH_24X7', label: 'Sintéticos 24/7' },
              { id: 'FOREX', label: 'Forex' },
              { id: 'METALS_CRYPTO', label: 'Ouro & Cripto' },
              { id: 'INDICES_OTHER', label: 'Índices & Outros' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={running}
              onClick={() => setFilterClass(item.id)}
              className={cn(
                'rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors',
                filterClass === item.id
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
                running && 'opacity-50 cursor-not-allowed'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <Database className="h-3.5 w-3.5" />
            Cache local: {cacheStats.candleSeriesCount} séries ·{' '}
            {cacheStats.totalCachedCandles.toLocaleString('pt-BR')} velas
          </span>

          <label className="inline-flex cursor-pointer items-center gap-1.5 select-none">
            <input
              type="checkbox"
              checked={ignoreCache}
              disabled={running}
              onChange={(e) => setIgnoreCache(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-border"
            />
            <span>Ignorar cache (baixar novamente)</span>
          </label>
        </div>
      </div>

      {/* Barra de progresso ao vivo */}
      {running && progress && (
        <div className="space-y-1.5 rounded-md border border-border bg-muted/20 px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-foreground">{progress.message}</span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {progressPct}% · {progress.multiplierAssetsFound} ativos Multiplier · {progress.cacheHits} cache ·{' '}
              {progress.networkDownloads} rede
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-all duration-200"
              style={{ width: `${Math.max(4, progressPct)}%` }}
            />
          </div>
        </div>
      )}

      {/* Erro explícito */}
      {errorMsg && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Resumo consolidado do lote */}
      {summary && (
        <div className="grid grid-cols-2 gap-4 border-y border-border py-3 text-xs md:grid-cols-6">
          <div>
            <div className="text-muted-foreground">Ativos Multiplier</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
              {summary.totalMultiplierAssets}
            </div>
            <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {summary.totalSymbolTimeframePairs} pares (M15/H1/H4)
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">Período Obtido</div>
            <div className="mt-0.5 font-mono text-xs font-semibold tabular-nums text-foreground">
              {formatShortUtcDate(summary.globalPeriodFromTs)} → {formatShortUtcDate(summary.globalPeriodToTs)}
            </div>
            <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
              Holdout final: 30% intocado
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">Hipóteses Testadas (M)</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
              {summary.totalHypothesesTested}
            </div>
            <div className="font-mono text-[11px] text-muted-foreground">Holm + DSR + Blocos</div>
          </div>
          <div>
            <div className="text-muted-foreground">Aprovados Pós-Correção</div>
            <div
              className={cn(
                'mt-0.5 font-mono text-sm font-semibold tabular-nums',
                summary.approvedRows > 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-foreground'
              )}
            >
              {summary.approvedRows}
            </div>
            <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
              HO ≥ 200 · p_Holm ≤ 0.05
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">Sem Vant. / Insuf. / Custo</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
              {summary.noEdgeRows} / {summary.insufficientSampleRows} / {summary.unmeasuredCostRows}
            </div>
            <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
              Erros de dados: {summary.errorRows}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">Origem dos Dados</div>
            <div className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
              {summary.cacheHits} cache · {summary.networkDownloads} Deriv
            </div>
            <div className="font-mono text-[11px] tabular-nums text-muted-foreground">
              {Math.max(1, Math.round((summary.completedAt - summary.startedAt) / 1000))}s total
            </div>
          </div>
        </div>
      )}

      {/* Filtros da tabela de resultados */}
      {activeRows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar ativo..."
                className="h-8 w-44 rounded-md border border-border bg-background pr-2 pl-8 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            <div className="flex items-center gap-1 rounded-md bg-muted/40 p-0.5">
              {(['ALL', 'M15', 'H1', 'H4'] as const).map((tf) => (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTfFilter(tf)}
                  className={cn(
                    'rounded px-2 py-1 font-mono text-[11px] whitespace-nowrap transition-colors',
                    tfFilter === tf
                      ? 'bg-background font-semibold text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {tf === 'ALL' ? 'Todos TFs' : tf}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-md bg-muted/40 p-0.5">
              {(
                [
                  { id: 'ALL', label: 'Todas Estrat.' },
                  { id: 'TREND_KALMAN_BREAKOUT', label: 'Trend Kalman' },
                  { id: 'MEAN_REV_KELTNER_OU', label: 'Mean Rev' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStrategyFilter(st.id)}
                  className={cn(
                    'rounded px-2 py-1 text-[11px] whitespace-nowrap transition-colors',
                    strategyFilter === st.id
                      ? 'bg-background font-semibold text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-md bg-muted/40 p-0.5">
              {(
                [
                  { id: 'ALL', label: 'Todos Status' },
                  { id: 'APROVADO', label: 'Aprovados' },
                  { id: 'SEM_VANTAGEM', label: 'Sem vantagem' },
                  { id: 'CUSTO_NAO_MEDIDO', label: 'Custo não medido' },
                  { id: 'AMOSTRA_INSUFICIENTE', label: 'Insuf.' },
                ] as const
              ).map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={cn(
                    'rounded px-2 py-1 text-[11px] whitespace-nowrap transition-colors',
                    statusFilter === st.id
                      ? 'bg-background font-semibold text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {st.label}
                </button>
              ))}
            </div>
          </div>

          <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
            Exibindo {filteredAndSortedRows.length} de {activeRows.length} linhas
          </span>
        </div>
      )}

      {/* Tabela principal ou Estado Vazio */}
      {activeRows.length === 0 && !running ? (
        <div className="flex flex-col items-center justify-center rounded-md border border-dashed border-border py-12 text-center">
          <p className="text-sm font-medium text-foreground">Nenhum lote executado ainda</p>
          <p className="mt-1 max-w-xl text-xs text-muted-foreground">
            Clique em &ldquo;Executar Backtest em Lote&rdquo; para descobrir todos os ativos com Multiplier na Deriv,
            baixar todo o histórico disponível em M15, H1 e H4 com paginação, cache local e avaliar cada estratégia com
            holdout final de 30%, bootstrap por blocos e correção para múltiplos testes.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-[11px] font-medium text-muted-foreground">
                <th className="px-3 py-2.5">Ativo</th>
                <th className="px-2 py-2.5">TF</th>
                <th className="px-2 py-2.5">Estratégia</th>
                <th className="px-2 py-2.5">Período Obtido</th>
                <th className="px-2 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('trades')}
                    className="inline-flex items-center whitespace-nowrap hover:text-foreground"
                  >
                    Trades {renderSortIcon('trades')}
                  </button>
                </th>
                <th className="px-2 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('netExpectancyR')}
                    className="inline-flex items-center whitespace-nowrap hover:text-foreground"
                  >
                    E[R] Líq. {renderSortIcon('netExpectancyR')}
                  </button>
                </th>
                <th className="px-2 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('correctedBootstrapLowerCiR')}
                    className="inline-flex items-center whitespace-nowrap hover:text-foreground"
                  >
                    Lim. Inf. (Corr.) {renderSortIcon('correctedBootstrapLowerCiR')}
                  </button>
                </th>
                <th className="px-2 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('maxDrawdownR')}
                    className="inline-flex items-center whitespace-nowrap hover:text-foreground"
                  >
                    DD Máx {renderSortIcon('maxDrawdownR')}
                  </button>
                </th>
                <th className="px-2 py-2.5 text-right">
                  <button
                    type="button"
                    onClick={() => handleToggleSort('holdoutExpectancyR')}
                    className="inline-flex items-center whitespace-nowrap hover:text-foreground"
                  >
                    Holdout 30% {renderSortIcon('holdoutExpectancyR')}
                  </button>
                </th>
                <th className="px-2 py-2.5">Custos / Mults</th>
                <th className="px-3 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredAndSortedRows.map((row) => (
                <tr
                  key={row.id}
                  onClick={() => onSelectSymbolAndTimeframe?.(row.symbol, row.timeframe)}
                  className={cn(
                    'transition-colors hover:bg-muted/30',
                    onSelectSymbolAndTimeframe && 'cursor-pointer'
                  )}
                >
                  <td className="px-3 py-2 align-top">
                    <div className="font-mono font-semibold text-foreground">{row.symbol}</div>
                    <div className="max-w-[140px] truncate text-[11px] text-muted-foreground">
                      {row.shortLabel}
                    </div>
                  </td>
                  <td className="px-2 py-2 align-top font-mono font-medium text-foreground">
                    {row.timeframe}
                  </td>
                  <td className="px-2 py-2 align-top whitespace-nowrap text-foreground">
                    {formatStrategyShort(row.strategy)}
                  </td>
                  <td className="px-2 py-2 align-top font-mono text-[11px] tabular-nums text-muted-foreground">
                    <div>
                      {formatShortUtcDate(row.periodFromTs)} → {formatShortUtcDate(row.periodToTs)}
                    </div>
                    <div>
                      {row.periodSpanDays.toFixed(0)}d · {row.candlesCount.toLocaleString('pt-BR')} velas ·{' '}
                      {row.fromCache ? 'cache' : 'WS'}
                    </div>
                  </td>
                  <td className="px-2 py-2 align-top text-right font-mono tabular-nums text-foreground">
                    <div>{row.trades}</div>
                    <div className="text-[11px] text-muted-foreground">HO: {row.holdoutTrades}</div>
                  </td>
                  <td
                    className={cn(
                      'px-2 py-2 align-top text-right font-mono font-medium tabular-nums',
                      row.netExpectancyR > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : row.netExpectancyR < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-muted-foreground'
                    )}
                  >
                    <div>
                      {row.netExpectancyR >= 0 ? '+' : ''}
                      {row.netExpectancyR.toFixed(3)}R
                    </div>
                    <div className="text-[11px] font-normal text-muted-foreground">
                      WR {row.winRatePct.toFixed(0)}% · PF {row.profitFactorLabel}
                    </div>
                  </td>
                  <td
                    className={cn(
                      'px-2 py-2 align-top text-right font-mono font-medium tabular-nums',
                      row.correctedBootstrapLowerCiR > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-rose-600 dark:text-rose-400'
                    )}
                  >
                    <div>
                      {row.correctedBootstrapLowerCiR >= 0 ? '+' : ''}
                      {row.correctedBootstrapLowerCiR.toFixed(3)}R
                    </div>
                    <div className="text-[11px] font-normal text-muted-foreground">
                      p={row.holmAdjustedPValue.toFixed(3)} · DSR {(row.deflatedSharpeProb * 100).toFixed(0)}%
                    </div>
                  </td>
                  <td className="px-2 py-2 align-top text-right font-mono tabular-nums text-foreground">
                    <div>-{row.maxDrawdownR.toFixed(2)}R</div>
                    <div className="text-[11px] text-muted-foreground">
                      HO -{row.holdoutMaxDrawdownR.toFixed(2)}R
                    </div>
                  </td>
                  <td
                    className={cn(
                      'px-2 py-2 align-top text-right font-mono tabular-nums',
                      row.holdoutExpectancyR > 0 && row.holdoutCorrectedLowerCiR > 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : row.holdoutExpectancyR < 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-foreground'
                    )}
                  >
                    <div className="font-medium">
                      {row.holdoutExpectancyR >= 0 ? '+' : ''}
                      {row.holdoutExpectancyR.toFixed(3)}R ({row.holdoutNetR >= 0 ? '+' : ''}
                      {row.holdoutNetR.toFixed(1)}R)
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      CI {row.holdoutCorrectedLowerCiR >= 0 ? '+' : ''}
                      {row.holdoutCorrectedLowerCiR.toFixed(3)}R
                    </div>
                  </td>
                  <td className="px-2 py-2 align-top font-mono text-[11px] tabular-nums text-muted-foreground">
                    <div>
                      Sp {row.effectiveSpreadBps.toFixed(1)} ({row.spreadSource === 'MEASURED_P75' ? 'p75' : 'est'}) · Com{' '}
                      {row.effectiveCommissionBps.toFixed(1)} ({row.commissionSource === 'MEASURED_DERIV' ? 'real' : 'est'})
                    </div>
                    <div className="max-w-[150px] truncate">
                      x[{row.realMultipliers.join(',')}]
                    </div>
                  </td>
                  <td className="px-3 py-2 align-top">
                    <div
                      className={cn(
                        'font-medium whitespace-nowrap',
                        row.status === 'APROVADO'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : row.status === 'SEM_VANTAGEM'
                          ? 'text-amber-600 dark:text-amber-400'
                          : row.status === 'CUSTO_NAO_MEDIDO'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-muted-foreground'
                      )}
                    >
                      {formatStatusLabel(row.status)}
                    </div>
                    {row.blockReason && (
                      <div
                        title={row.blockReason}
                        className="max-w-[180px] truncate text-[11px] text-muted-foreground"
                      >
                        {row.blockReason}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
