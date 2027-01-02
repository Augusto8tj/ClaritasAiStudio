// src/components/quant-suite/QuantMultiAssetRadarPanel.tsx
'use client';

import React from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Flame,
  Loader2,
  Pin,
  PinOff,
  Radar,
  RefreshCw,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  NOISE_FILTER_LABELS,
  type MultiAssetMonitorConfig,
  type NoiseFilterMode,
  type NoiseRadarAssetSnapshot,
} from '@/features/trading/services/quant-noise-radar';

export interface RankedRadarTableRow {
  symbol: string;
  label: string;
  category: string;
  regime: string;
  supportsTicks: boolean;
  supportsTimed: boolean;
  supportsMultiplier: boolean;
  bestContract: string;
  bestHorizon: string;
  livePayoutPct: number | null;
  rsi14: number;
  kaufmanER: number;
  score: number;
  hurstExponent?: number;
  varianceRatio4?: number;
  madZ?: number;
  autocorrLag1?: number;
  opportunityLabel?: string;
  recommendedDirection?: 'rise' | 'fall' | 'neutral';
}

interface QuantMultiAssetRadarPanelProps {
  isConnected: boolean;
  isScanningRadar: boolean;
  activeSymbol: string | null;
  monitoredSnapshots: NoiseRadarAssetSnapshot[];
  radarRows: RankedRadarTableRow[];
  monitorConfig: MultiAssetMonitorConfig;
  setMonitorConfig: React.Dispatch<React.SetStateAction<MultiAssetMonitorConfig>>;
  openCountBySymbol: Record<string, number>;
  totalOpenContracts: number;
  maxConcurrentTrades: number;
  maxContractsPerSymbol: number;
  isPlacingOrder: boolean;
  onRunScan: () => void;
  onSelectSymbolToDesk: (symbol: string, label: string, hint?: string) => void;
  onTogglePinSymbol: (symbol: string) => void;
  onApplyTopNNow: () => void;
  onQuickDispatchAsset: (snapshot: NoiseRadarAssetSnapshot) => void;
}

function MiniSparkline({ points, colorClass }: { points: number[]; colorClass: string }) {
  if (points.length < 2) {
    return <div className="h-7 w-20 rounded bg-muted/40" />;
  }
  const width = 88;
  const height = 28;
  const step = width / (points.length - 1);
  const path = points
    .map((val, idx) => {
      const x = idx * step;
      const y = height - 3 - (val / 100) * (height - 6);
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={cn('shrink-0 overflow-visible', colorClass)}
      aria-hidden="true"
    >
      <path d={path} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function QuantMultiAssetRadarPanel({
  isConnected,
  isScanningRadar,
  activeSymbol,
  monitoredSnapshots,
  radarRows,
  monitorConfig,
  setMonitorConfig,
  openCountBySymbol,
  totalOpenContracts,
  maxConcurrentTrades,
  maxContractsPerSymbol,
  isPlacingOrder,
  onRunScan,
  onSelectSymbolToDesk,
  onTogglePinSymbol,
  onApplyTopNNow,
  onQuickDispatchAsset,
}: QuantMultiAssetRadarPanelProps) {
  const highEdgeCount = monitoredSnapshots.filter(
    (s) => s.recommendedDirection !== 'neutral' && s.noiseEdgeScore >= monitorConfig.minNoiseEdgeScore
  ).length;

  return (
    <div className="space-y-5">
      {/* Painel de Controle do Monitoramento Simultâneo & Inteligência de Ruído */}
      <Card className="rounded-xl border-border/75 bg-card">
        <CardHeader className="pb-3.5 border-b border-border/60">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-1">
              <CardTitle className="text-base sm:text-lg font-bold font-headline tracking-[-0.01em] flex items-center gap-2">
                <Radar className="h-4 w-4 text-primary shrink-0" />
                Radar Multi-Ativos · Monitoramento Simultâneo &amp; Caçador de Ruído
              </CardTitle>
              <CardDescription className="text-xs text-foreground/75">
                Monitora múltiplos ativos ao vivo em paralelo (Hurst, VR(4), MAD-Z, Autocorrelação ρ₁, Entropia e SNR), ranqueia oportunidades dentro do ruído e permite disparo direto com múltiplos contratos.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={onApplyTopNNow}
                disabled={!isConnected || radarRows.length === 0}
                className="h-9 px-3 rounded-xl font-headline font-semibold text-xs whitespace-nowrap"
              >
                <Sparkles className="h-3.5 w-3.5 mr-1.5 text-primary" />
                Aplicar Top-{monitorConfig.topN}
              </Button>
              <Button
                size="sm"
                onClick={onRunScan}
                disabled={isScanningRadar || !isConnected}
                className="h-9 px-4 rounded-xl font-headline font-semibold text-xs whitespace-nowrap"
              >
                {isScanningRadar ? (
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4 mr-1.5" />
                )}
                {isScanningRadar ? 'Auditando 15 Ativos...' : 'Varrer & Ranquear Deriv'}
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4 space-y-4">
          {/* Controles de Ranking Simultâneo e Filtro de Ruído */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl border border-border/70 bg-muted/25 p-3">
            <div className="space-y-1">
              <Label htmlFor="radar-top-n" className="text-xs font-medium text-foreground/80">
                Ativos Simultâneos (Top-N)
              </Label>
              <select
                id="radar-top-n"
                value={monitorConfig.topN}
                onChange={(e) =>
                  setMonitorConfig((p) => ({
                    ...p,
                    topN: Math.max(1, Math.min(8, Number(e.target.value) || 4)),
                  }))
                }
                className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs font-mono font-semibold"
              >
                {[2, 3, 4, 5, 6, 8].map((n) => (
                  <option key={n} value={n}>
                    Top {n} ativos ao vivo
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="radar-noise-filter" className="text-xs font-medium text-foreground/80">
                Inteligência de Ruído
              </Label>
              <select
                id="radar-noise-filter"
                value={monitorConfig.noiseFilterMode}
                onChange={(e) =>
                  setMonitorConfig((p) => ({
                    ...p,
                    noiseFilterMode: e.target.value as NoiseFilterMode,
                  }))
                }
                className="w-full h-9 rounded-lg border border-input bg-background px-2.5 text-xs"
              >
                {(Object.keys(NOISE_FILTER_LABELS) as NoiseFilterMode[]).map((mode) => (
                  <option key={mode} value={mode}>
                    {NOISE_FILTER_LABELS[mode]}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <Label htmlFor="radar-min-score" className="text-xs font-medium text-foreground/80">
                Score Mín. Ruído (45–90)
              </Label>
              <Input
                id="radar-min-score"
                type="number"
                min={45}
                max={90}
                value={monitorConfig.minNoiseEdgeScore}
                onChange={(e) =>
                  setMonitorConfig((p) => ({
                    ...p,
                    minNoiseEdgeScore: Math.max(45, Math.min(90, Number(e.target.value) || 62)),
                  }))
                }
                className="h-9 text-xs font-mono tabular-nums"
              />
            </div>

            <div className="flex flex-col justify-center gap-2 pt-0.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="radar-auto-top" className="text-xs font-medium text-foreground/85 cursor-pointer">
                  Auto Top-N Ranking
                </Label>
                <Switch
                  id="radar-auto-top"
                  checked={monitorConfig.autoSelectTopRanked}
                  onCheckedChange={(v) =>
                    setMonitorConfig((p) => ({ ...p, autoSelectTopRanked: v }))
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="radar-auto-trade" className="text-xs font-medium text-foreground/85 cursor-pointer">
                  Auto-Disparo Multi-Ativo
                </Label>
                <Switch
                  id="radar-auto-trade"
                  checked={monitorConfig.autoTradeMonitoredAssets}
                  onCheckedChange={(v) =>
                    setMonitorConfig((p) => ({ ...p, autoTradeMonitoredAssets: v }))
                  }
                />
              </div>
            </div>
          </div>

          {/* Resumo ao vivo da matriz simultânea */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-foreground/80">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                <Activity className="h-3.5 w-3.5 text-primary" />
                {monitoredSnapshots.length} ativo(s) em streaming simultâneo
              </span>
              <span aria-hidden="true" className="text-border">·</span>
              <span>
                Oportunidades no ruído:{' '}
                <strong className={cn(highEdgeCount > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-foreground')}>
                  {highEdgeCount}
                </strong>
              </span>
              <span aria-hidden="true" className="text-border">·</span>
              <span>
                Contratos abertos:{' '}
                <strong className="text-foreground">
                  {totalOpenContracts}/{maxConcurrentTrades}
                </strong>{' '}
                (até {maxContractsPerSymbol}/ativo)
              </span>
            </div>
            {monitorConfig.pinnedSymbols.length > 0 && (
              <span className="text-[11px] text-muted-foreground">
                Fixados: {monitorConfig.pinnedSymbols.join(', ')}
              </span>
            )}
          </div>

          {/* Grade de Monitoramento Simultâneo ao Vivo */}
          {monitoredSnapshots.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/80 py-8 px-4 text-center text-xs text-foreground/75">
              Conecte-se à Deriv ou clique em <strong className="text-foreground">Varrer &amp; Ranquear Deriv</strong> para iniciar o monitoramento simultâneo de múltiplos ativos.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {monitoredSnapshots.map((snap, idx) => {
                const isPinned = monitorConfig.pinnedSymbols.includes(snap.symbol);
                const isActive = snap.symbol === activeSymbol;
                const openHere = openCountBySymbol[snap.symbol] || 0;
                const isActionable =
                  snap.recommendedDirection !== 'neutral' &&
                  snap.noiseEdgeScore >= monitorConfig.minNoiseEdgeScore;
                const canFireHere =
                  isConnected &&
                  !isPlacingOrder &&
                  snap.recommendedDirection !== 'neutral' &&
                  totalOpenContracts < maxConcurrentTrades &&
                  openHere < maxContractsPerSymbol;

                const accentClass =
                  snap.opportunityType === 'NOISE_MEAN_REVERT'
                    ? 'text-cyan-600 dark:text-cyan-400'
                    : snap.opportunityType === 'NOISE_BREAKOUT'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : snap.opportunityType === 'NOISE_SQUEEZE'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-muted-foreground';

                return (
                  <div
                    key={snap.symbol}
                    className={cn(
                      'rounded-xl border p-3.5 flex flex-col justify-between gap-3 transition-colors bg-card',
                      isActionable
                        ? 'border-primary/55 shadow-xs'
                        : isActive
                          ? 'border-border'
                          : 'border-border/70'
                    )}
                  >
                    {/* Cabeçalho do card */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold px-1.5 py-0.5 rounded bg-muted text-foreground tabular-nums">
                            #{idx + 1}
                          </span>
                          <p className="font-headline font-bold text-sm text-foreground truncate">
                            {snap.label}
                          </p>
                          {isActive && (
                            <span className="text-[10px] font-mono font-semibold text-primary">
                              · DESK
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-mono text-muted-foreground mt-0.5">
                          {snap.symbol} · {snap.tickCount} ticks · {snap.candleCount} velas
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className={cn(
                            'font-mono text-sm font-bold tabular-nums px-2 py-0.5 rounded-md border',
                            snap.noiseEdgeScore >= monitorConfig.minNoiseEdgeScore
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-border/75 bg-muted/40 text-foreground/80'
                          )}
                        >
                          {snap.noiseEdgeScore}
                        </span>
                        <button
                          type="button"
                          onClick={() => onTogglePinSymbol(snap.symbol)}
                          className={cn(
                            'p-1.5 rounded-lg border border-transparent hover:bg-muted transition-colors',
                            isPinned ? 'text-primary bg-primary/10' : 'text-muted-foreground'
                          )}
                          title={isPinned ? 'Desafixar do monitoramento' : 'Fixar ativo no monitoramento'}
                        >
                          {isPinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>

                    {/* Preço ao vivo + Sparkline + Contratos abertos */}
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-mono text-base font-bold tabular-nums text-foreground">
                          {snap.lastPrice !== null ? snap.lastPrice.toFixed(4) : 'Carregando...'}
                        </p>
                        <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums mt-0.5">
                          <span className={cn('font-semibold', accentClass)}>
                            {snap.opportunityLabel}
                          </span>
                          {openHere > 0 && (
                            <span className="text-primary font-semibold">
                              · {openHere}/{maxContractsPerSymbol} aberto(s)
                            </span>
                          )}
                        </div>
                      </div>
                      <MiniSparkline
                        points={snap.sparkline}
                        colorClass={
                          snap.recommendedDirection === 'rise'
                            ? 'text-emerald-500'
                            : snap.recommendedDirection === 'fall'
                              ? 'text-rose-500'
                              : 'text-muted-foreground'
                        }
                      />
                    </div>

                    {/* Matriz Estatística de Ruído (6 métricas) */}
                    <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-muted/40 border border-border/60 p-2 text-[11px] font-mono tabular-nums">
                      <div>
                        <span className="text-[10px] text-muted-foreground block">Hurst (H)</span>
                        <span
                          className={cn(
                            'font-bold',
                            snap.hurstExponent <= 0.45
                              ? 'text-cyan-600 dark:text-cyan-400'
                              : snap.hurstExponent >= 0.55
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-foreground/75'
                          )}
                        >
                          {snap.hurstExponent.toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-muted-foreground block">VR(4)</span>
                        <span className="font-semibold text-foreground">
                          {snap.varianceRatio4.toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-muted-foreground block">MAD-Z</span>
                        <span
                          className={cn(
                            'font-bold',
                            Math.abs(snap.madZ) >= 1.65
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-foreground'
                          )}
                        >
                          {snap.madZ >= 0 ? '+' : ''}{snap.madZ.toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-muted-foreground block">Autocorr ρ₁</span>
                        <span className="font-semibold text-foreground">
                          {snap.autocorrLag1 >= 0 ? '+' : ''}{snap.autocorrLag1.toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-muted-foreground block">Entropia</span>
                        <span className="font-semibold text-foreground">
                          {snap.signEntropy.toFixed(2)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[10px] text-muted-foreground block">SNR</span>
                        <span className="font-semibold text-foreground">
                          {(snap.snr * 100).toFixed(0)}%
                        </span>
                      </div>
                    </div>

                    {/* Leitura estatística + direção sugerida */}
                    <p className="text-[11px] text-foreground/75 leading-snug line-clamp-2" title={snap.rationale}>
                      {snap.rationale}
                    </p>

                    {/* Rodapé de Ação Direta */}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60">
                      <div className="flex items-center gap-1.5 text-xs font-mono font-semibold tabular-nums">
                        {snap.recommendedDirection === 'rise' ? (
                          <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                            <ArrowUpRight className="h-3.5 w-3.5" />
                            CALL · {snap.horizonLabel}
                          </span>
                        ) : snap.recommendedDirection === 'fall' ? (
                          <span className="inline-flex items-center gap-0.5 text-rose-600 dark:text-rose-400">
                            <ArrowDownRight className="h-3.5 w-3.5" />
                            PUT · {snap.horizonLabel}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">Aguardando edge</span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          size="sm"
                          variant={isActionable ? 'default' : 'outline'}
                          disabled={!canFireHere}
                          onClick={() => onQuickDispatchAsset(snap)}
                          className="h-7 px-2.5 rounded-lg text-[11px] font-headline font-semibold"
                        >
                          <Zap className="h-3 w-3 mr-1" />
                          Disparar
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            onSelectSymbolToDesk(
                              snap.symbol,
                              snap.label,
                              `${snap.opportunityLabel} · ${snap.horizonLabel}`
                            )
                          }
                          className="h-7 px-2 rounded-lg text-[11px] font-headline font-semibold"
                        >
                          Desk
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Tabela Completa de Ranking dos 15 Ativos Deriv */}
      <Card className="rounded-xl border-border/75 bg-card">
        <CardHeader className="pb-3 border-b border-border/60">
          <CardTitle className="text-sm sm:text-base font-bold font-headline tracking-[-0.01em] flex items-center gap-2">
            <Flame className="h-4 w-4 text-primary shrink-0" />
            Ranking Completo Deriv (15 Ativos · Sintéticos · Forex · Ouro · Cripto)
          </CardTitle>
          <CardDescription className="text-xs text-foreground/75">
            Ordenado pelo Score Estatístico de Ruído + Payout ao vivo. Fixe qualquer ativo para incluí-lo no monitoramento simultâneo.
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4">
          {radarRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/80 py-8 px-4 text-center text-xs text-foreground/75 leading-relaxed">
              Clique em <strong className="text-foreground">Varrer &amp; Ranquear Deriv</strong> acima para auditar os 15 ativos com contratos reais, payout ao vivo e inteligência estatística de ruído.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-border/75 text-left text-xs font-headline text-foreground/75">
                    <th className="py-2.5 pr-2 font-semibold">#</th>
                    <th className="py-2.5 pr-3 font-semibold">Ativo</th>
                    <th className="py-2.5 px-2.5 font-semibold">Leitura no Ruído</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">H / VR(4) / MAD-Z</th>
                    <th className="py-2.5 px-2.5 font-semibold">Contrato Auto</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">Payout</th>
                    <th className="py-2.5 px-2.5 font-semibold text-right">Score</th>
                    <th className="py-2.5 pl-2.5 font-semibold text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/65">
                  {radarRows.map((r, index) => {
                    const isPinned = monitorConfig.pinnedSymbols.includes(r.symbol);
                    const isMonitored = monitoredSnapshots.some((s) => s.symbol === r.symbol);
                    return (
                      <tr key={r.symbol} className="hover:bg-muted/25 transition-colors">
                        <td className="py-2.5 pr-2 font-mono text-xs font-bold text-muted-foreground tabular-nums">
                          {index + 1}
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-headline font-semibold text-foreground flex items-center gap-1.5">
                            {r.label}
                            {isMonitored && (
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" title="Monitorado ao vivo" />
                            )}
                          </p>
                          <p className="text-xs font-mono text-muted-foreground">
                            {r.category} · {r.symbol}
                          </p>
                        </td>
                        <td className="py-2.5 px-2.5 text-xs text-foreground/85">
                          <p className="font-medium">{r.opportunityLabel || r.regime}</p>
                          <p className="text-[11px] text-muted-foreground">{r.regime}</p>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono text-xs tabular-nums text-foreground/80">
                          {r.hurstExponent !== undefined ? r.hurstExponent.toFixed(2) : '—'} /{' '}
                          {r.varianceRatio4 !== undefined ? r.varianceRatio4.toFixed(2) : '—'} /{' '}
                          {r.madZ !== undefined ? `${r.madZ >= 0 ? '+' : ''}${r.madZ.toFixed(1)}` : '—'}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-xs font-semibold text-foreground">
                          {r.bestContract} · {r.bestHorizon}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono text-xs tabular-nums font-semibold">
                          {r.livePayoutPct !== null ? `${r.livePayoutPct.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono font-bold tabular-nums text-foreground">
                          {r.score}
                        </td>
                        <td className="py-2.5 pl-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant={isPinned ? 'default' : 'outline'}
                              className="h-7 px-2 rounded-lg text-[11px] font-headline font-semibold"
                              onClick={() => onTogglePinSymbol(r.symbol)}
                              title={isPinned ? 'Desafixar' : 'Fixar no monitoramento simultâneo'}
                            >
                              {isPinned ? <Pin className="h-3 w-3 mr-1" /> : <PinOff className="h-3 w-3 mr-1" />}
                              {isPinned ? 'Fixado' : 'Monitorar'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2.5 rounded-lg text-[11px] font-headline font-semibold whitespace-nowrap"
                              onClick={() =>
                                onSelectSymbolToDesk(
                                  r.symbol,
                                  r.label,
                                  `Contrato sugerido: ${r.bestContract} (${r.bestHorizon}).`
                                )
                              }
                            >
                              Desk
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
