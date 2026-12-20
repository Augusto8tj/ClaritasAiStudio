// /src/features/trading/components/apex-hft/apex-execution-ledger.tsx
'use client';

import React, { memo, useMemo, useState } from 'react';
import { Check, Copy, Download, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { ApexLedgerEntry } from '@/features/trading/hooks/use-apex-hft-desk';
import { cn } from '@/lib/utils';

export interface ApexExecutionLedgerProps {
  ledger: ApexLedgerEntry[];
  focusedSymbol: string;
  copiedSummary: boolean;
  onFocusSymbol: (symbol: string) => void;
  onExportCsv: () => void;
  onCopySummary: () => void;
  onResetSession: () => void;
}

function formatSignedUsd(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  if (value > 0) return `+$${abs}`;
  if (value < 0) return `-$${abs}`;
  return `$${abs}`;
}

export const ApexExecutionLedger = memo(function ApexExecutionLedger({
  ledger,
  focusedSymbol,
  copiedSummary,
  onFocusSymbol,
  onExportCsv,
  onCopySummary,
  onResetSession,
}: ApexExecutionLedgerProps) {
  const [ledgerFilter, setLedgerFilter] = useState<'all' | 'won' | 'lost' | 'open'>('all');
  const [ledgerSymbolScope, setLedgerSymbolScope] = useState<'all' | 'focused'>('all');

  const filteredLedger = useMemo(() => {
    return ledger.filter((entry) => {
      if (ledgerFilter !== 'all' && entry.status !== ledgerFilter) return false;
      if (ledgerSymbolScope === 'focused' && entry.symbol !== focusedSymbol) return false;
      return true;
    });
  }, [ledger, ledgerFilter, ledgerSymbolScope, focusedSymbol]);

  return (
    <section
      data-tip="apex-hft-ledger"
      className="bg-card border border-border rounded-xl overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="text-sm font-semibold font-headline text-foreground">
            Livro de Execuções Apex HFT
          </h2>
          <span className="text-xs text-muted-foreground font-mono tabular-nums">
            {filteredLedger.length} de {ledger.length} registros
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            value={ledgerSymbolScope}
            onValueChange={(v) => {
              if (v === 'all' || v === 'focused') setLedgerSymbolScope(v);
            }}
            size="sm"
            className="border border-border rounded-lg p-0.5"
          >
            <ToggleGroupItem value="all" className="text-xs px-2.5 h-7">
              Todos Ativos
            </ToggleGroupItem>
            <ToggleGroupItem value="focused" className="text-xs px-2.5 h-7 font-mono">
              {focusedSymbol}
            </ToggleGroupItem>
          </ToggleGroup>

          <ToggleGroup
            type="single"
            value={ledgerFilter}
            onValueChange={(v) => {
              if (v === 'all' || v === 'won' || v === 'lost' || v === 'open') setLedgerFilter(v);
            }}
            size="sm"
            className="border border-border rounded-lg p-0.5"
          >
            <ToggleGroupItem value="all" className="text-xs px-2.5 h-7">
              Todos
            </ToggleGroupItem>
            <ToggleGroupItem value="won" className="text-xs px-2.5 h-7">
              Ganhos
            </ToggleGroupItem>
            <ToggleGroupItem value="lost" className="text-xs px-2.5 h-7">
              Perdas
            </ToggleGroupItem>
            <ToggleGroupItem value="open" className="text-xs px-2.5 h-7">
              Abertos
            </ToggleGroupItem>
          </ToggleGroup>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onExportCsv}
            disabled={ledger.length === 0}
            className="h-8 text-xs whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </Button>

          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={onCopySummary}
            className="h-8 text-xs whitespace-nowrap"
          >
            {copiedSummary ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copiedSummary ? 'Copiado' : 'Copiar Resumo'}
          </Button>

          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={onResetSession}
            className="h-8 text-xs whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Zerar Sessão
          </Button>
        </div>
      </div>

      {filteredLedger.length === 0 ? (
        <div className="px-4 py-10 text-center space-y-1.5">
          <p className="text-sm font-medium text-foreground">Nenhuma execução registrada neste filtro</p>
          <p className="text-xs text-muted-foreground">
            Ligue o motor em Modo Shadow para monitorar e operar todos os ativos selecionados em tempo real sem arriscar capital.
          </p>
        </div>
      ) : (
        <>
          {/* Mobile compact execution cards */}
          <div className="sm:hidden divide-y divide-border">
            {filteredLedger.map((row) => (
              <div key={row.id} className="px-3.5 py-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={() => onFocusSymbol(row.symbol)}
                      className="font-mono text-xs font-semibold text-foreground hover:text-primary"
                    >
                      {row.symbol}
                    </button>
                    <span
                      className={cn(
                        'font-mono text-[11px] font-bold',
                        row.direction === 'CALL'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-destructive'
                      )}
                    >
                      {row.direction}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      {row.mode === 'SHADOW' ? 'Shadow' : 'Demo'}
                    </span>
                  </div>
                  <span className="font-mono tabular-nums text-xs font-semibold shrink-0">
                    {row.status === 'open' ? (
                      <span className="text-primary">Em curso</span>
                    ) : row.status === 'won' ? (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {formatSignedUsd(row.pnl)}
                      </span>
                    ) : row.status === 'draw' ? (
                      <span className="text-muted-foreground">$0.00</span>
                    ) : (
                      <span className="text-destructive">{formatSignedUsd(row.pnl)}</span>
                    )}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                  <span className="truncate">{row.strategyLabel}</span>
                  <span className="font-mono tabular-nums shrink-0">
                    Stake ${row.stake.toFixed(2)} · EV +{(row.evAtEntry * 100).toFixed(1)}%
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-muted-foreground">
                  <span>{new Date(row.timestamp).toLocaleTimeString('pt-BR', { hour12: false })}</span>
                  <span>
                    {row.entryPrice.toFixed(4)} → {row.exitPrice !== undefined ? row.exitPrice.toFixed(4) : '…'}
                  </span>
                </div>
                {(row.mfeBps !== undefined || row.latencyMs !== undefined || row.shadowComparisonNote) && (
                  <div className="text-[10px] font-mono tabular-nums text-muted-foreground space-y-0.5 pt-0.5">
                    {(row.mfeBps !== undefined || row.latencyMs !== undefined) && (
                      <p>
                        {row.mfeBps !== undefined && row.maeBps !== undefined
                          ? `MFE +${row.mfeBps.toFixed(1)} / MAE -${row.maeBps.toFixed(1)}bps`
                          : ''}
                        {row.latencyMs !== undefined
                          ? `${row.mfeBps !== undefined ? ' · ' : ''}${row.latencyMs}ms`
                          : ''}
                        {row.slippageBps !== undefined
                          ? ` · slip ${row.slippageBps >= 0 ? '+' : ''}${row.slippageBps.toFixed(1)}bps`
                          : ''}
                      </p>
                    )}
                    {row.shadowComparisonNote && (
                      <p className="text-amber-700 dark:text-amber-400 truncate">
                        {row.shadowComparisonNote}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto touch-scroll-x">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground text-left bg-muted/30">
                  <th className="py-2.5 px-4 font-medium">Hora</th>
                  <th className="py-2.5 px-3 font-medium">Modo</th>
                  <th className="py-2.5 px-3 font-medium">Ativo</th>
                  <th className="py-2.5 px-3 font-medium">Direção</th>
                  <th className="py-2.5 px-3 font-medium">Estratégia</th>
                  <th className="py-2.5 px-3 font-medium text-right">EV Est.</th>
                  <th className="py-2.5 px-3 font-medium text-right">Stake</th>
                  <th className="py-2.5 px-3 font-medium text-right">Entrada → Saída</th>
                  <th className="py-2.5 px-3 font-medium text-right">MFE / MAE · Latência</th>
                  <th className="py-2.5 px-4 font-medium text-right">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredLedger.map((row) => (
                  <tr key={row.id} className="hover:bg-accent/40 transition-colors">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                      {new Date(row.timestamp).toLocaleTimeString('pt-BR', { hour12: false })}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap text-muted-foreground">
                      <span>{row.mode === 'SHADOW' ? 'Shadow' : 'Demo'}</span>
                      {typeof row.wsGapCompensatedTicks === 'number' && row.wsGapCompensatedTicks > 0 && (
                        <span className="block text-[10px] font-mono text-amber-700 dark:text-amber-400">
                          gap +{row.wsGapCompensatedTicks}t
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-medium text-foreground whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onFocusSymbol(row.symbol)}
                        className="hover:text-primary hover:underline"
                      >
                        {row.symbol}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">
                      <span
                        className={
                          row.direction === 'CALL'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-destructive'
                        }
                      >
                        {row.direction}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-foreground whitespace-nowrap">
                      <span>{row.strategyLabel}</span>
                      {row.shadowComparisonNote && (
                        <span
                          title={row.shadowComparisonNote}
                          className="block text-[10px] font-mono text-amber-700 dark:text-amber-400 max-w-[230px] truncate"
                        >
                          {row.shadowComparisonNote}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-muted-foreground whitespace-nowrap">
                      +{(row.evAtEntry * 100).toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-foreground whitespace-nowrap">
                      ${row.stake.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-muted-foreground whitespace-nowrap">
                      {row.entryPrice.toFixed(4)} → {row.exitPrice !== undefined ? row.exitPrice.toFixed(4) : '…'}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-right text-[11px] text-muted-foreground whitespace-nowrap">
                      {row.mfeBps !== undefined && row.maeBps !== undefined ? (
                        <span>
                          <span className="text-emerald-600 dark:text-emerald-400">
                            +{row.mfeBps.toFixed(1)}
                          </span>
                          {' / '}
                          <span className="text-destructive">-{row.maeBps.toFixed(1)}</span>bps
                        </span>
                      ) : (
                        <span>—</span>
                      )}
                      {(row.latencyMs !== undefined || row.slippageBps !== undefined) && (
                        <span className="block text-[10px] text-muted-foreground">
                          {row.latencyMs !== undefined ? `${row.latencyMs}ms` : ''}
                          {row.slippageBps !== undefined
                            ? `${row.latencyMs !== undefined ? ' · ' : ''}${row.slippageBps >= 0 ? '+' : ''}${row.slippageBps.toFixed(1)}bps`
                            : ''}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-right whitespace-nowrap">
                      {row.status === 'open' ? (
                        <span className="text-primary">Em curso</span>
                      ) : row.status === 'won' ? (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {formatSignedUsd(row.pnl)}
                        </span>
                      ) : row.status === 'draw' ? (
                        <span className="text-muted-foreground">$0.00</span>
                      ) : (
                        <span className="text-destructive">{formatSignedUsd(row.pnl)}</span>
                      )}
                      {typeof row.shadowMirrorPnL === 'number' && row.mode === 'DEMO_LIVE' && (
                        <span className="block text-[10px] font-normal text-muted-foreground">
                          Shadow {formatSignedUsd(row.shadowMirrorPnL)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
});
