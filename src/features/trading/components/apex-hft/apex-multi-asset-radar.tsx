// /src/features/trading/components/apex-hft/apex-multi-asset-radar.tsx
'use client';

import React, { memo, useState } from 'react';
import { Check, Eye, Layers, Loader2, Plus, Radar, RotateCcw, Square, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  MAX_APEX_WATCHED_ASSETS,
  type ApexBrokerScanResult,
  type ApexMonitoredAssetState,
} from '@/features/trading/hooks/use-apex-hft-desk';
import type { ApexScannerMarketFocus } from '@/features/trading/services/apex-market-adapter';
import { formatApexDuration } from '@/features/trading/services/apex-hft-engine';
import { cn } from '@/lib/utils';

interface AssetOption {
  value: string;
  label: string;
}

interface AssetGroup {
  label: string;
  options: AssetOption[];
}

export interface ApexMultiAssetRadarProps {
  assetStates: ApexMonitoredAssetState[];
  selectedSymbols: string[];
  assetGroups: AssetGroup[];
  isAssetsLoading: boolean;
  isConnected: boolean;
  isScanningBroker: boolean;
  brokerScanProgress: {
    completed: number;
    total: number;
    currentSymbol: string;
    validCount: number;
    skippedIncompatibleCount?: number;
  } | null;
  brokerScanResults: ApexBrokerScanResult[];
  brokerScanError: string | null;
  autoStartAfterTop8Scan: boolean;
  onSetAutoStartAfterTop8Scan: (enabled: boolean) => void;
  scannerMarketFocus: ApexScannerMarketFocus;
  onSetScannerMarketFocus: (focus: ApexScannerMarketFocus) => void;
  onRunBrokerTop8Scanner: () => void;
  onCancelBrokerScan: () => void;
  onApplyWatchlistPreset: (symbols: string[]) => void;
  onAddMonitoredSymbol: (symbol: string) => void;
  onRemoveMonitoredSymbol: (symbol: string) => void;
  onToggleSymbolArmed: (symbol: string) => void;
  onFocusSymbol: (symbol: string) => void;
  onResumeAssetFromLossPause: (symbol: string) => void;
  onResumeAssetFromDrift: (symbol: string) => void;
}

const WATCHLIST_PRESETS = [
  { id: 'fx', label: 'Forex Majors', symbols: ['frxEURUSD', 'frxGBPUSD', 'frxUSDJPY', 'frxAUDUSD'] },
  { id: 'gold-crypto', label: 'Ouro & Cripto', symbols: ['frxXAUUSD', 'cryBTCUSD', 'cryETHUSD', 'frxEURUSD'] },
  { id: '1hz', label: 'Sintéticos 1HZ', symbols: ['1HZ10V', '1HZ25V', '1HZ50V', '1HZ100V'] },
  { id: 'vol', label: 'Volatilidade', symbols: ['R_10', 'R_25', 'R_50', 'R_75', 'R_100'] },
];

const SCANNER_FOCUS_OPTIONS: Array<{ id: ApexScannerMarketFocus; label: string }> = [
  { id: 'REAL_MARKETS', label: 'Reais' },
  { id: 'ALL', label: 'Todos' },
  { id: 'SYNTHETICS', label: 'Sintéticos' },
];

function formatSignedUsd(value: number): string {
  const abs = Math.abs(value).toFixed(2);
  if (value > 0) return `+$${abs}`;
  if (value < 0) return `-$${abs}`;
  return `$${abs}`;
}

export const ApexMultiAssetRadar = memo(function ApexMultiAssetRadar({
  assetStates,
  selectedSymbols,
  assetGroups,
  isAssetsLoading,
  isConnected,
  isScanningBroker,
  brokerScanProgress,
  brokerScanResults,
  brokerScanError,
  autoStartAfterTop8Scan,
  onSetAutoStartAfterTop8Scan,
  scannerMarketFocus,
  onSetScannerMarketFocus,
  onRunBrokerTop8Scanner,
  onCancelBrokerScan,
  onApplyWatchlistPreset,
  onAddMonitoredSymbol,
  onRemoveMonitoredSymbol,
  onToggleSymbolArmed,
  onFocusSymbol,
  onResumeAssetFromLossPause,
  onResumeAssetFromDrift,
}: ApexMultiAssetRadarProps) {
  const [addAssetOpen, setAddAssetOpen] = useState(false);
  const [showFullScanRanking, setShowFullScanRanking] = useState(false);

  const armedCount = assetStates.filter((item) => item.isArmed).length;
  const calibratingCount = assetStates.filter((item) => item.isCalibrating).length;
  const scanProgressPct =
    brokerScanProgress && brokerScanProgress.total > 0
      ? Math.min(100, Math.max(4, Math.round((brokerScanProgress.completed / brokerScanProgress.total) * 100)))
      : 4;

  const isPresetActive = (symbols: string[]) =>
    symbols.length === selectedSymbols.length &&
    symbols.every((sym) => selectedSymbols.includes(sym));

  return (
    <section
      aria-label="Radar Multi-Ativo Simultâneo"
      data-tip="apex-hft-radar"
      className="bg-card border border-border rounded-xl overflow-hidden"
    >
      {/* Cabeçalho do Radar — 2 Faixas Equilibradas e 100% Responsivas */}
      <div className="p-4 sm:p-5 border-b border-border space-y-3.5">
        {/* Faixa 1: Identidade + Ações Primárias */}
        <div className="flex flex-col md:flex-row md:items-start lg:items-center justify-between gap-3.5">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"
              aria-hidden="true"
            >
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h2 className="text-base font-semibold font-headline tracking-tight text-foreground">
                  Radar Multi-Ativo Simultâneo
                </h2>
                <span className="text-xs font-mono tabular-nums text-muted-foreground">
                  {selectedSymbols.length}/{MAX_APEX_WATCHED_ASSETS} monitorados · {armedCount} armado{armedCount === 1 ? '' : 's'}
                  {calibratingCount > 0 ? ` · ${calibratingCount} calibrando` : ''}
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed max-w-2xl">
                Acompanhe vários ativos ao mesmo tempo, habilite ou silencie a execução individualmente e clique em qualquer ativo para abrir no gráfico.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
            {isScanningBroker ? (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={onCancelBrokerScan}
                className="h-9 px-3.5 text-xs font-medium whitespace-nowrap shrink-0 w-full sm:w-auto"
              >
                <Square className="h-3.5 w-3.5 shrink-0" />
                Cancelar ({brokerScanProgress?.completed ?? 0}/{brokerScanProgress?.total ?? 0})
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={!isConnected || isAssetsLoading}
                onClick={onRunBrokerTop8Scanner}
                className="h-9 px-3.5 text-xs font-medium whitespace-nowrap shrink-0 w-full sm:w-auto"
              >
                <Radar className="h-3.5 w-3.5 shrink-0" />
                Scanner Top 8 Corretora
              </Button>
            )}

            <Popover open={addAssetOpen} onOpenChange={setAddAssetOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isAssetsLoading || isScanningBroker || selectedSymbols.length >= MAX_APEX_WATCHED_ASSETS}
                  className="h-9 px-3.5 text-xs font-medium whitespace-nowrap shrink-0 w-full sm:w-auto"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  Adicionar Ativo
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-[min(92vw,340px)] p-0" align="end">
                <Command>
                  <CommandInput placeholder="Buscar ativo Deriv (ex: R_100, 1HZ50V, BTC)..." />
                  <CommandList>
                    <CommandEmpty>Nenhum ativo encontrado.</CommandEmpty>
                    {assetGroups.map((group) => (
                      <CommandGroup key={group.label} heading={group.label}>
                        {group.options.map((asset) => {
                          const selected = selectedSymbols.includes(asset.value);
                          return (
                            <CommandItem
                              key={asset.value}
                              value={`${asset.label} ${asset.value}`}
                              onSelect={() => {
                                if (selected) {
                                  onRemoveMonitoredSymbol(asset.value);
                                } else {
                                  onAddMonitoredSymbol(asset.value);
                                }
                              }}
                              className="flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Check
                                  className={cn(
                                    'h-3.5 w-3.5 shrink-0',
                                    selected ? 'opacity-100 text-primary' : 'opacity-0'
                                  )}
                                />
                                <span className="truncate">{asset.label}</span>
                              </div>
                              <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                                {asset.value}
                              </span>
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>
                    ))}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
        </div>

        {/* Faixa 2: Listas Rápidas Segmentadas + Foco & Preferência do Scanner */}
        <div className="pt-3 border-t border-border/60 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
            <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
              Listas rápidas
            </span>
            <div
              role="group"
              aria-label="Listas rápidas de ativos"
              className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 rounded-lg bg-muted/60 border border-border/60"
            >
              {WATCHLIST_PRESETS.map((preset) => {
                const active = isPresetActive(preset.symbols);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={isScanningBroker}
                    onClick={() => onApplyWatchlistPreset(preset.symbols)}
                    className={cn(
                      'px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                      active
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground hover:bg-background/50'
                    )}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground whitespace-nowrap shrink-0">
                Foco Scanner
              </span>
              <div
                role="group"
                aria-label="Foco de mercado do scanner"
                className="grid grid-cols-3 sm:inline-flex items-center gap-1 p-1 rounded-lg bg-muted/60 border border-border/60"
              >
                {SCANNER_FOCUS_OPTIONS.map((opt) => {
                  const active = scannerMarketFocus === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isScanningBroker}
                      onClick={() => onSetScannerMarketFocus(opt.id)}
                      className={cn(
                        'px-2 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                        active
                          ? 'bg-background text-foreground shadow-sm'
                          : 'text-muted-foreground hover:text-foreground hover:bg-background/50'
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2.5 rounded-lg bg-muted/40 border border-border/50 px-3 py-1.5 shrink-0">
              <Label
                htmlFor="apex-auto-start-top8"
                className="text-xs text-muted-foreground cursor-pointer whitespace-nowrap"
              >
                Operar Top 8 auto
              </Label>
              <Switch
                id="apex-auto-start-top8"
                checked={autoStartAfterTop8Scan}
                onCheckedChange={onSetAutoStartAfterTop8Scan}
                disabled={isScanningBroker}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Progresso / Erro / Ranking do Scanner Top 8 da Corretora */}
      {(isScanningBroker || brokerScanError || brokerScanResults.length > 0) && (
        <div className="px-4 sm:px-5 py-3 border-b border-border bg-muted/25 space-y-2.5">
          {isScanningBroker && brokerScanProgress && (
            <div className="space-y-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-primary shrink-0" />
                  <span>Escaneando ativos abertos da corretora (Walk-Forward 70/30)...</span>
                </span>
                <span className="font-mono tabular-nums text-muted-foreground">
                  {scanProgressPct}% · {brokerScanProgress.completed}/{brokerScanProgress.total} · {brokerScanProgress.validCount} válidos
                  {(brokerScanProgress.skippedIncompatibleCount ?? 0) > 0
                    ? ` · ${brokerScanProgress.skippedIncompatibleCount} filtrados`
                    : ''}{' '}
                  · atual:{' '}
                  <strong className="text-foreground">{brokerScanProgress.currentSymbol}</strong>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${scanProgressPct}%` }}
                />
              </div>
            </div>
          )}

          {brokerScanError && (
            <p role="alert" className="text-xs text-destructive">
              {brokerScanError}
            </p>
          )}

          {!isScanningBroker && brokerScanResults.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-muted-foreground">
                  <strong className="text-foreground font-semibold">Top 8 da Corretora</strong> selecionado entre{' '}
                  <span className="font-mono tabular-nums text-foreground">{brokerScanResults.length}</span> ativos abertos validados em OOS 70/30.
                </span>
                <button
                  type="button"
                  onClick={() => setShowFullScanRanking((prev) => !prev)}
                  className="text-xs font-medium text-primary hover:underline whitespace-nowrap"
                >
                  {showFullScanRanking
                    ? 'Ocultar ranking completo'
                    : `Ver ranking completo (${brokerScanResults.length})`}
                </button>
              </div>

              {showFullScanRanking && (
                <div className="overflow-x-auto border border-border rounded-lg bg-card">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/25 text-muted-foreground text-left">
                        <th className="py-2 px-3 font-medium">#</th>
                        <th className="py-2 px-3 font-medium">Ativo</th>
                        <th className="py-2 px-2.5 font-medium text-right">Score</th>
                        <th className="py-2 px-2.5 font-medium text-right">OOS PF · WR</th>
                        <th className="py-2 px-2.5 font-medium text-right">Horizonte · Peso</th>
                        <th className="py-2 px-3 font-medium text-right">P&amp;L OOS</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border font-mono tabular-nums">
                      {brokerScanResults.slice(0, 16).map((r, idx) => (
                        <tr
                          key={r.symbol}
                          className={cn(r.selectedForTop8 && 'bg-primary/[0.04]')}
                        >
                          <td className="py-2 px-3 text-muted-foreground whitespace-nowrap">
                            {idx + 1}
                            {r.selectedForTop8 ? ' ★' : ''}
                          </td>
                          <td className="py-2 px-3 font-sans whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onFocusSymbol(r.symbol)}
                              className="text-left hover:underline font-medium text-foreground"
                            >
                              {r.symbol}
                            </button>{' '}
                            <span className="text-muted-foreground">{r.promoted ? '· OOS OK' : '· Base'}</span>
                          </td>
                          <td className="py-2 px-2.5 text-right font-semibold text-foreground whitespace-nowrap">
                            {r.portfolioScore}/100
                          </td>
                          <td className="py-2 px-2.5 text-right text-muted-foreground whitespace-nowrap">
                            PF {r.oosProfitFactor.toFixed(2)} · {(r.oosWinRate * 100).toFixed(0)}% ({r.oosTrades}t)
                          </td>
                          <td className="py-2 px-2.5 text-right text-foreground whitespace-nowrap">
                            {formatApexDuration(
                              r.recommendedDurationValue ?? r.recommendedDurationTicks,
                              r.recommendedDurationUnit ?? 't'
                            )}{' '}
                            · {r.allocationMultiplier.toFixed(2)}x
                          </td>
                          <td
                            className={cn(
                              'py-2 px-3 text-right font-semibold whitespace-nowrap',
                              r.oosNetPnL >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-destructive'
                            )}
                          >
                            {formatSignedUsd(r.oosNetPnL)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Estado Vazio */}
      {assetStates.length === 0 ? (
        <div className="p-8 text-center space-y-3">
          <p className="text-sm font-medium text-foreground">
            Nenhum ativo monitorado no radar
          </p>
          <p className="text-xs text-muted-foreground max-w-md mx-auto">
            Escolha uma lista rápida acima, adicione ativos manualmente ou rode o Scanner Top 8 da Corretora para preencher o radar automaticamente.
          </p>
        </div>
      ) : (
        <>
          {/* Grade Responsiva para Celular (1 col) e Tablet (2 cols) */}
          <div className="lg:hidden bg-border grid grid-cols-1 md:grid-cols-2 gap-px">
            {assetStates.map((item) => {
              const activePos = item.openShadowPosition || item.openDemoEntry;
              const assetRegimeColor =
                item.snapshot.regime === 'TREND_PERSISTENT'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : item.snapshot.regime === 'MEAN_REVERTING'
                    ? 'text-primary'
                    : item.snapshot.regime === 'VOL_SHOCK'
                      ? 'text-destructive'
                      : 'text-muted-foreground';

              return (
                <div
                  key={`tile-${item.symbol}`}
                  className={cn(
                    'bg-card p-4 flex flex-col justify-between gap-3 transition-colors',
                    item.isFocused && 'bg-primary/[0.04]'
                  )}
                >
                  {/* Topo do tile: Switch + Nome + Preço/P&L */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="pt-0.5 shrink-0">
                        <Switch
                          checked={item.isArmed}
                          onCheckedChange={() => onToggleSymbolArmed(item.symbol)}
                          aria-label={`Armar execução em ${item.symbol}`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => onFocusSymbol(item.symbol)}
                        className="text-left min-w-0 group focus-visible:outline-none focus-visible:underline"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-semibold text-foreground group-hover:text-primary transition-colors truncate">
                            {item.label}
                          </span>
                          {item.isFocused && (
                            <span className="text-[11px] font-medium text-primary shrink-0">
                              · Em foco
                            </span>
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-muted-foreground block truncate mt-0.5">
                          {item.symbol} · {item.effectiveDurationLabel}
                          {item.effectiveDurationUnit !== 't' ? ' (tempo)' : ''} ·{' '}
                          {item.allocationMultiplier.toFixed(2)}x
                          {item.empiricalDragActive
                            ? ` · Drag ${item.effectiveLatencyDragPct.toFixed(1)}%`
                            : ''}{' '}
                          · {item.tickCount}t {!item.marketIsOpen ? '· Fechado' : ''}
                        </span>
                      </button>
                    </div>

                    <div className="text-right font-mono tabular-nums shrink-0">
                      <p className="text-sm font-semibold text-foreground leading-tight">
                        {item.snapshot.lastPrice > 0 ? item.snapshot.lastPrice.toFixed(4) : '—'}
                      </p>
                      <p
                        className={cn(
                          'text-[11px] font-semibold mt-0.5',
                          item.sessionPnL > 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : item.sessionPnL < 0
                              ? 'text-destructive'
                              : 'text-muted-foreground'
                        )}
                      >
                        {item.sessionTrades > 0
                          ? `${formatSignedUsd(item.sessionPnL)} (${item.sessionTrades})`
                          : `Score ${item.portfolioScore}`}
                      </p>
                    </div>
                  </div>

                  {/* Métricas estruturadas sem caixas aninhadas */}
                  <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-border/60 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground block">Regime</span>
                      <span className={cn('font-semibold block truncate', assetRegimeColor)}>
                        {item.snapshot.regimeLabel}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-muted-foreground block truncate">
                        VR4 {item.snapshot.vr4.toFixed(2)} · ρ1 {item.snapshot.lag1Autocorr.toFixed(2)}
                      </span>
                    </div>

                    <div className="min-w-0 space-y-0.5">
                      <span className="text-[11px] text-muted-foreground block">OFI · Estado</span>
                      <span className="font-mono tabular-nums text-foreground block truncate">
                        {item.snapshot.ofiScore >= 0 ? '+' : ''}
                        {item.snapshot.ofiScore.toFixed(2)} · Z {item.snapshot.zStretch >= 0 ? '+' : ''}
                        {item.snapshot.zStretch.toFixed(2)}σ
                      </span>
                      <span
                        className={cn(
                          'font-mono tabular-nums text-[11px] truncate block',
                          item.isCalibrating
                            ? 'text-primary font-semibold'
                            : item.isDriftPaused
                              ? 'text-destructive font-semibold'
                              : item.isPausedByLossStreak
                                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                : item.openShadowPosition || activePos
                                  ? 'text-foreground font-semibold'
                                  : 'text-muted-foreground'
                        )}
                      >
                        {item.isCalibrating
                          ? 'Calibrando 70/30...'
                          : item.isDriftPaused
                            ? 'Pausado (Drift OOS)'
                            : item.isPausedByLossStreak
                              ? `Pausado (${item.consecutiveLosses}/${item.lossPauseRule.maxConsecutiveLosses} perdas)`
                              : item.openShadowPosition
                                ? `Shadow ${item.openShadowPosition.direction} (${item.openShadowPosition.ticksRemaining}${item.openShadowPosition.durationUnit === 't' ? 't' : 's'})`
                                : activePos
                                  ? `Demo ${activePos.direction} ($${activePos.stake.toFixed(2)})`
                                  : !item.isArmed
                                    ? 'Silenciado'
                                    : item.decision.direction === 'HOLD'
                                      ? 'HOLD · Aguardando'
                                      : `${item.decision.direction} · EV +${(item.decision.netExpectedValuePerDollar * 100).toFixed(1)}%`}
                      </span>
                    </div>
                  </div>

                  {/* Ações táteis */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <Button
                        type="button"
                        size="sm"
                        variant={item.isFocused ? 'secondary' : 'outline'}
                        onClick={() => onFocusSymbol(item.symbol)}
                        className="h-8 text-xs flex-1 whitespace-nowrap"
                      >
                        <Eye className="h-3.5 w-3.5 shrink-0" />
                        {item.isFocused ? 'No Gráfico' : 'Ver Gráfico'}
                      </Button>
                      {item.isDriftPaused && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => onResumeAssetFromDrift(item.symbol)}
                          className="h-8 text-xs text-destructive whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                          Retomar Drift
                        </Button>
                      )}
                      {!item.isDriftPaused && item.isPausedByLossStreak && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => onResumeAssetFromLossPause(item.symbol)}
                          className="h-8 text-xs text-amber-800 dark:text-amber-300 whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                          Retomar
                        </Button>
                      )}
                    </div>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      disabled={selectedSymbols.length <= 1}
                      onClick={() => onRemoveMonitoredSymbol(item.symbol)}
                      className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Remover ${item.symbol} do radar`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Tabela institucional limpa para Desktop (lg+) */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground text-left bg-muted/25">
                  <th className="py-2.5 pl-5 pr-3 font-medium w-[72px]">Operar</th>
                  <th className="py-2.5 px-3 font-medium">Ativo</th>
                  <th className="py-2.5 px-3 font-medium text-right">Preço · Score</th>
                  <th className="py-2.5 px-3 font-medium">Regime (VR4 · ρ1)</th>
                  <th className="py-2.5 px-3 font-medium text-right">OFI · Z-Stretch</th>
                  <th className="py-2.5 px-3 font-medium">Sinal / Posição</th>
                  <th className="py-2.5 px-3 font-medium text-right">Sessão</th>
                  <th className="py-2.5 pl-3 pr-5 font-medium text-right w-[92px]">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/80">
                {assetStates.map((item) => {
                  const activePos = item.openShadowPosition || item.openDemoEntry;
                  const assetRegimeColor =
                    item.snapshot.regime === 'TREND_PERSISTENT'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : item.snapshot.regime === 'MEAN_REVERTING'
                        ? 'text-primary'
                        : item.snapshot.regime === 'VOL_SHOCK'
                          ? 'text-destructive'
                          : 'text-muted-foreground';

                  return (
                    <tr
                      key={item.symbol}
                      className={cn(
                        'transition-colors',
                        item.isFocused ? 'bg-primary/[0.04]' : 'hover:bg-accent/40'
                      )}
                    >
                      <td className="py-3 pl-5 pr-3 whitespace-nowrap">
                        <Switch
                          checked={item.isArmed}
                          onCheckedChange={() => onToggleSymbolArmed(item.symbol)}
                          aria-label={`Armar execução em ${item.symbol}`}
                        />
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onFocusSymbol(item.symbol)}
                          className="text-left group focus-visible:outline-none focus-visible:underline"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-foreground group-hover:text-primary transition-colors">
                              {item.label}
                            </span>
                            {item.isFocused && (
                              <span className="text-[11px] font-medium text-primary">· Em foco</span>
                            )}
                          </div>
                          <span className="font-mono tabular-nums text-[11px] text-muted-foreground block mt-0.5">
                            {item.symbol} ·{' '}
                            {item.contractRules &&
                            !item.contractRules.supportsRiseFallTicks &&
                            !item.contractRules.supportsRiseFallSeconds ? (
                              <span
                                title={item.contractRules.summary}
                                className="text-amber-600 dark:text-amber-400 font-medium"
                              >
                                {item.contractRules.summary}
                              </span>
                            ) : item.effectiveDurationUnit !== 't' ? (
                              <span
                                title={item.contractRules?.summary ?? 'Escala automática em segundos/minutos'}
                                className="text-primary font-medium"
                              >
                                {item.effectiveDurationLabel} (tempo)
                              </span>
                            ) : (
                              <>
                                {item.effectiveDurationLabel}
                                {item.contractRules?.minTicks !== null &&
                                item.contractRules?.maxTicks !== null &&
                                item.contractRules
                                  ? ` (${item.contractRules.minTicks}–${item.contractRules.maxTicks}t)`
                                  : ''}
                              </>
                            )}{' '}
                            ·{' '}
                            <span
                              className={cn(
                                item.allocationMultiplier > 1.0
                                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                  : item.allocationMultiplier < 1.0
                                    ? 'text-amber-600 dark:text-amber-400 font-medium'
                                    : ''
                              )}
                            >
                              {item.allocationMultiplier.toFixed(2)}x
                            </span>
                            {item.empiricalDragActive ? (
                              <span
                                title={`Drag efetivo Gate 5: ${item.effectiveLatencyDragPct.toFixed(1)}% (${item.empiricalDragExtraPct >= 0 ? '+' : ''}${item.empiricalDragExtraPct.toFixed(1)}% empírico)`}
                                className={cn(
                                  item.empiricalDragExtraPct > 0.3
                                    ? 'text-amber-600 dark:text-amber-400 font-medium'
                                    : ''
                                )}
                              >
                                {' '}
                                · Drag {item.effectiveLatencyDragPct.toFixed(1)}%
                              </span>
                            ) : null}
                            {item.assetClass !== 'SYNTHETIC' && item.blockedUtcSessions.length > 0
                              ? ` · UTC(${4 - item.blockedUtcSessions.length}/4)`
                              : ''}
                            {!item.marketIsOpen ? ' · Fechado' : ''}
                          </span>
                        </button>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                        <span className="text-foreground font-medium">
                          {item.snapshot.lastPrice > 0 ? item.snapshot.lastPrice.toFixed(4) : '—'}
                        </span>
                        <span className="text-muted-foreground block text-[11px] mt-0.5">
                          {item.tickCount}t · Score {item.portfolioScore}
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span className={cn('font-medium block', assetRegimeColor)}>
                          {item.snapshot.regimeLabel}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-muted-foreground block mt-0.5">
                          VR4 {item.snapshot.vr4.toFixed(2)} · ρ1 {item.snapshot.lag1Autocorr.toFixed(2)}
                        </span>
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                        <span className="text-foreground">
                          {item.snapshot.ofiScore >= 0 ? '+' : ''}
                          {item.snapshot.ofiScore.toFixed(2)}
                        </span>
                        <span className="text-muted-foreground block text-[11px] mt-0.5">
                          Z {item.snapshot.zStretch >= 0 ? '+' : ''}
                          {item.snapshot.zStretch.toFixed(2)}σ
                        </span>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        {item.isCalibrating ? (
                          <div className="flex items-center gap-1.5 font-mono text-primary">
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                            <div>
                              <span className="font-semibold block">Calibrando...</span>
                              <span className="text-[11px] text-muted-foreground">
                                Regras + 70/30 OOS
                              </span>
                            </div>
                          </div>
                        ) : item.isDriftPaused ? (
                          <div className="flex items-center gap-2">
                            <div className="font-mono tabular-nums">
                              <span className="font-semibold text-destructive">
                                Pausado (Drift)
                              </span>
                              <span className="block text-[11px] text-muted-foreground">
                                Entradas bloqueadas
                              </span>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => onResumeAssetFromDrift(item.symbol)}
                              className="h-6 px-2 text-[11px]"
                            >
                              Retomar
                            </Button>
                          </div>
                        ) : item.isPausedByLossStreak ? (
                          <div className="flex items-center gap-2">
                            <div className="font-mono tabular-nums">
                              <span className="font-semibold text-amber-700 dark:text-amber-400">
                                Pausado ({item.consecutiveLosses}/{item.lossPauseRule.maxConsecutiveLosses} perdas)
                              </span>
                              <span className="block text-[11px] text-muted-foreground">
                                Trava sequencial individual
                              </span>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => onResumeAssetFromLossPause(item.symbol)}
                              className="h-6 px-2 text-[11px]"
                            >
                              Retomar
                            </Button>
                          </div>
                        ) : item.openShadowPosition ? (
                          <div className="font-mono tabular-nums">
                            <span
                              className={cn(
                                'font-semibold',
                                item.openShadowPosition.direction === 'CALL'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-destructive'
                              )}
                            >
                              Shadow {item.openShadowPosition.direction}
                            </span>
                            <span className="block text-[11px] text-muted-foreground mt-0.5">
                              Restam {item.openShadowPosition.ticksRemaining}
                              {item.openShadowPosition.durationUnit === 't'
                                ? `/${item.openShadowPosition.targetTicks}t`
                                : `s (${formatApexDuration(item.openShadowPosition.targetTicks, item.openShadowPosition.durationUnit)})`}{' '}
                              · ${item.openShadowPosition.stake.toFixed(2)}
                            </span>
                          </div>
                        ) : activePos ? (
                          <div className="font-mono tabular-nums">
                            <span className="font-semibold text-primary">
                              Demo {activePos.direction} aberta
                            </span>
                            <span className="block text-[11px] text-muted-foreground mt-0.5">
                              ${activePos.stake.toFixed(2)}
                            </span>
                          </div>
                        ) : !item.isArmed ? (
                          <span className="text-muted-foreground">Silenciado (apenas radar)</span>
                        ) : item.decision.direction === 'HOLD' ? (
                          <div className="font-mono tabular-nums">
                            <span className="text-muted-foreground">HOLD · Sem gate</span>
                            {item.lossPauseRule.enabled && (
                              <span className="block text-[11px] text-muted-foreground/80 mt-0.5">
                                Pausa: {item.consecutiveLosses}/{item.lossPauseRule.maxConsecutiveLosses} perdas
                              </span>
                            )}
                          </div>
                        ) : (
                          <div className="font-mono tabular-nums">
                            <span
                              className={cn(
                                'font-semibold',
                                item.decision.direction === 'CALL'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-destructive'
                              )}
                            >
                              {item.decision.direction} · EV +{(item.decision.netExpectedValuePerDollar * 100).toFixed(1)}%
                            </span>
                            <span className="block text-[11px] text-muted-foreground mt-0.5">
                              {item.decision.strategyLabel}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                        <span
                          className={cn(
                            'font-semibold',
                            item.sessionPnL > 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : item.sessionPnL < 0
                                ? 'text-destructive'
                                : 'text-muted-foreground'
                          )}
                        >
                          {item.sessionTrades > 0 ? formatSignedUsd(item.sessionPnL) : '—'}
                        </span>
                        <span className="block text-[11px] text-muted-foreground mt-0.5">
                          {item.sessionTrades} trades
                        </span>
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="icon"
                            variant={item.isFocused ? 'secondary' : 'ghost'}
                            onClick={() => onFocusSymbol(item.symbol)}
                            className="h-8 w-8"
                            title={`Inspecionar ${item.symbol} no gráfico`}
                            aria-label={`Inspecionar ${item.symbol} no gráfico`}
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={selectedSymbols.length <= 1}
                            onClick={() => onRemoveMonitoredSymbol(item.symbol)}
                            className="h-8 w-8 text-muted-foreground hover:text-destructive"
                            title={`Remover ${item.symbol} do radar`}
                            aria-label={`Remover ${item.symbol} do radar`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
});
