'use client';

import React, { useEffect, useState } from 'react';
import { Clock, Eye, Layers, Play, Plus, Radar, RefreshCw, ShieldAlert, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  buildRadarSlotKey,
  isMultiTimeframeRadarAllowed,
  MAX_RADAR_MULTI_TF_SLOTS,
  MAX_RADAR_WATCHLIST_SLOTS,
  RADAR_MULTI_TF_ALLOWED_TIMEFRAMES,
} from '@/engines/omni-v10-radar';
import {
  formatV10Price,
  getTimeframeBarDurationMs,
  OMNI_V10_ASSET_UNIVERSE,
  resolveOmniV10AssetSpec,
} from '@/engines/omni-v10-quant-engine';
import type {
  RadarFeedConnectionState,
  RadarFeedSubscriptionStats,
} from '@/services/omni-v10-radar-feed';
import type {
  OmniV10ExecutionMode,
  OmniV10RadarSlotState,
  OmniV10Timeframe,
  RadarSlotReadiness,
} from '@/types/omni-desk-v10';

export interface OmniV10RadarTop8PanelProps {
  slots: OmniV10RadarSlotState[];
  selectedSymbol: string;
  timeframe: OmniV10Timeframe;
  feedState: RadarFeedConnectionState;
  monitoringEnabled: boolean;
  onToggleMonitoring: () => void;
  radarAutoExecute: boolean;
  onToggleAutoExecute: (enabled: boolean) => void;
  engineArmed: boolean;
  executionMode: OmniV10ExecutionMode;
  openPositionsCount: number;
  effectiveMaxConcurrent: number;
  totalOpenRiskUsd?: number;
  maxTotalOpenRiskUsd?: number;
  hunterEligibleCount: number;
  onLoadTop8FromHunter: () => void;
  onFocusSymbol: (symbol: string, timeframe?: OmniV10Timeframe) => void;
  onRemoveSymbol: (symbolOrSlotKey: string) => void;
  // Multi-Timeframe (somente Paper e Demo)
  multiTfEnabled?: boolean;
  activeMultiTimeframes?: OmniV10Timeframe[];
  onToggleMultiTimeframe?: (tf: OmniV10Timeframe) => void;
  onAddSlot?: (symbol: string, timeframe: OmniV10Timeframe) => void;
  subscriptionStats?: RadarFeedSubscriptionStats | null;
  availableSymbols?: Array<{ symbol: string; shortLabel: string }>;
  openPositionTimeframeBySymbol?: Record<string, OmniV10Timeframe>;
}

function formatCountdownMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  }
  return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function statusBadgeStyle(
  status: RadarSlotReadiness,
  signalOrigin?: 'HISTORY' | 'LIVE_CLOSE'
): { label: string; className: string } {
  switch (status) {
    case 'SIGNAL_READY':
      if (signalOrigin === 'HISTORY') {
        return {
          label: 'PRONTO (PRÓX. VELA)',
          className: 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300',
        };
      }
      if (signalOrigin === 'LIVE_CLOSE') {
        return {
          label: 'SINAL AO VIVO',
          className: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        };
      }
      return {
        label: 'SINAL PRONTO',
        className: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    case 'SIGNAL_OBSERVE_ONLY':
      return {
        label: 'SINAL (OBS)',
        className: 'border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300',
      };
    case 'ARMED_WATCHING':
      return {
        label: 'MONITORANDO',
        className: 'border-sky-500/50 bg-sky-500/10 text-sky-700 dark:text-sky-300',
      };
    case 'BLOCKED_COST_OR_CLAMP':
      return {
        label: 'CUSTO / CLAMP',
        className: 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    case 'ERROR':
      return {
        label: 'ERRO FEED',
        className: 'border-rose-500/50 bg-rose-500/10 text-rose-700 dark:text-rose-300',
      };
    case 'SYNCING':
      return {
        label: 'SINCRONIZANDO',
        className: 'border-border bg-muted/50 text-muted-foreground',
      };
    case 'BLOCKED_NOISE':
    default:
      return {
        label: 'RUÍDO / NEUTRO',
        className: 'border-border bg-muted/40 text-muted-foreground',
      };
  }
}

function feedStatusLabel(state: RadarFeedConnectionState, enabled: boolean): string {
  if (!enabled) return 'Pausado';
  switch (state) {
    case 'LIVE':
      return 'WS Deriv Ao Vivo (1 conexão)';
    case 'CONNECTING':
      return 'Conectando WS...';
    case 'RECONNECTING':
      return 'Reconectando WS...';
    case 'ERROR':
      return 'Falha WS (tentando reconectar)';
    default:
      return 'Aguardando vagas';
  }
}

export function OmniV10RadarTop8Panel({
  slots,
  selectedSymbol,
  timeframe,
  feedState,
  monitoringEnabled,
  onToggleMonitoring,
  radarAutoExecute,
  onToggleAutoExecute,
  engineArmed,
  executionMode,
  openPositionsCount,
  effectiveMaxConcurrent,
  totalOpenRiskUsd = 0,
  maxTotalOpenRiskUsd,
  hunterEligibleCount,
  onLoadTop8FromHunter,
  onFocusSymbol,
  onRemoveSymbol,
  multiTfEnabled = false,
  activeMultiTimeframes = ['M15', 'H1'],
  onToggleMultiTimeframe,
  onAddSlot,
  subscriptionStats,
  availableSymbols,
  openPositionTimeframeBySymbol = {},
}: OmniV10RadarTop8PanelProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [quickAddSymbol, setQuickAddSymbol] = useState<string>(selectedSymbol);
  const [quickAddTf, setQuickAddTf] = useState<OmniV10Timeframe>('H1');

  useEffect(() => {
    setQuickAddSymbol(selectedSymbol);
  }, [selectedSymbol]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const isMultiTfMode = isMultiTimeframeRadarAllowed(executionMode) && multiTfEnabled;
  const maxSlotsCap = isMultiTfMode ? MAX_RADAR_MULTI_TF_SLOTS : MAX_RADAR_WATCHLIST_SLOTS;

  const barDurationMs = getTimeframeBarDurationMs(timeframe);
  const remainingMs = barDurationMs - (nowMs % barDurationMs);
  const countdownText = formatCountdownMs(remainingMs);

  const readyCount = slots.filter((s) => s.status === 'SIGNAL_READY').length;
  const watchingCount = slots.filter((s) => s.status === 'ARMED_WATCHING').length;
  const costOkCount = slots.filter(
    (s) => s.estimatedCostToStopPct !== null && s.estimatedCostToStopPct <= 10
  ).length;
  const uniqueSymbolsCount =
    subscriptionStats?.uniqueSymbolsCount ?? new Set(slots.map((s) => s.symbol)).size;
  const maxDerivSubs = subscriptionStats?.maxDerivSubscriptions ?? MAX_RADAR_MULTI_TF_SLOTS;
  const activeSubs = subscriptionStats?.activeLiveSubscriptionsCount ?? uniqueSymbolsCount;

  const modeTag =
    executionMode === 'DERIV_API_REAL_PILOT'
      ? 'Piloto Real'
      : executionMode === 'DERIV_API_REAL'
      ? 'Conta Real'
      : executionMode === 'DERIV_API_DEMO'
      ? 'Conta Demo'
      : 'Paper';

  const symbolChoices =
    availableSymbols && availableSymbols.length > 0
      ? availableSymbols
      : OMNI_V10_ASSET_UNIVERSE.map((a) => ({ symbol: a.symbol, shortLabel: a.shortLabel }));

  return (
    <div className="flex flex-col gap-3 p-4" data-testid="radar-top8-panel">
      {/* Cabeçalho e Controles do Radar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/20 px-3 py-2.5">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Radar className="h-4 w-4 text-primary" />
              {isMultiTfMode
                ? `Radar Multi-Timeframe (${slots.length}/${MAX_RADAR_MULTI_TF_SLOTS} vagas) · ${activeMultiTimeframes.join(' / ')}`
                : `Radar Simultâneo Top ${MAX_RADAR_WATCHLIST_SLOTS} (${slots.length}/${MAX_RADAR_WATCHLIST_SLOTS}) · ${timeframe}`}
            </span>
            <span
              className={cn(
                'rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium',
                monitoringEnabled && feedState === 'LIVE'
                  ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-border bg-background text-muted-foreground'
              )}
            >
              {feedStatusLabel(feedState, monitoringEnabled)}
            </span>
            {isMultiTfMode ? (
              <span
                className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground"
                title="O feed deduplica 1 assinatura de ticks por ativo único na Deriv, respeitando o teto de assinaturas simultâneas mesmo com até 16 pares (ativo, timeframe)."
              >
                <Layers className="h-3 w-3 text-primary" />
                Assinaturas Deriv: {activeSubs}/{maxDerivSubs} ({uniqueSymbolsCount} ativos únicos)
              </span>
            ) : (
              <span
                className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground"
                title={`Paridade OOS: entradas automáticas só disparam no fechamento exato de cada vela ${timeframe}.`}
              >
                <Clock className="h-3 w-3 text-primary" />
                Próx. fechamento {timeframe}: {countdownText}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
            <span>
              Posições ({modeTag}): {openPositionsCount}/{effectiveMaxConcurrent} (máx 1/ativo)
            </span>
            {typeof maxTotalOpenRiskUsd === 'number' && maxTotalOpenRiskUsd > 0 && (
              <span
                className={
                  totalOpenRiskUsd >= maxTotalOpenRiskUsd * 0.9
                    ? 'font-semibold text-amber-600 dark:text-amber-400'
                    : ''
                }
              >
                Risco aberto total: ${totalOpenRiskUsd.toFixed(2)} / ${maxTotalOpenRiskUsd.toFixed(2)}
              </span>
            )}
            {!isMultiTfMode && <span>Anti-correlação: máx 1/classe</span>}
            <span>Custo ≤ 10%: {costOkCount}/{slots.length}</span>
            <span>Em regime: {watchingCount}</span>
            <span className={readyCount > 0 ? 'font-semibold text-emerald-600 dark:text-emerald-400' : ''}>
              Sinais prontos: {readyCount}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={onLoadTop8FromHunter}
            className="h-8 text-xs whitespace-nowrap"
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            {isMultiTfMode
              ? hunterEligibleCount > 0
                ? `Preencher até 16 Vagas (${activeMultiTimeframes.join('+')})`
                : `Carregar até 16 Vagas (${activeMultiTimeframes.join('+')})`
              : hunterEligibleCount > 0
              ? `Carregar Top 8 do Caçador (${Math.min(8, hunterEligibleCount)})`
              : 'Carregar Top 8 Diversificados'}
          </Button>

          <Button
            size="sm"
            variant={monitoringEnabled ? 'secondary' : 'outline'}
            onClick={onToggleMonitoring}
            className="h-8 text-xs whitespace-nowrap"
          >
            {monitoringEnabled ? (
              <>
                <Square className="mr-1.5 h-3 w-3" />
                Pausar Radar
              </>
            ) : (
              <>
                <Play className="mr-1.5 h-3 w-3" />
                Ativar Radar
              </>
            )}
          </Button>

          <label
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors',
              radarAutoExecute && engineArmed
                ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-border bg-background text-muted-foreground hover:text-foreground'
            )}
            title="Quando ativo junto com o Motor Principal armado, cada vaga executa no fechamento exato do seu timeframe respeitando 1 posição por ativo, limite global de posições, risco aberto total e filtro de custo <= 10%."
          >
            <input
              type="checkbox"
              checked={radarAutoExecute}
              onChange={(e) => onToggleAutoExecute(e.target.checked)}
              className="rounded border-border"
            />
            Execução Orquestrada
          </label>
        </div>
      </div>

      {/* Barra Multi-Timeframe (M5, M15, H1, H4 simultâneos + adição manual de vaga — SOMENTE Paper e Demo) */}
      {isMultiTfMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background/60 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-muted-foreground">Timeframes simultâneos (Paper/Demo):</span>
            {RADAR_MULTI_TF_ALLOWED_TIMEFRAMES.map((tf) => {
              const active = activeMultiTimeframes.includes(tf);
              const tfBarMs = getTimeframeBarDurationMs(tf);
              const tfCountdown = formatCountdownMs(tfBarMs - (nowMs % tfBarMs));
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => onToggleMultiTimeframe?.(tf)}
                  className={cn(
                    'inline-flex items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] transition-colors',
                    active
                      ? 'border-primary/60 bg-primary/10 font-semibold text-primary'
                      : 'border-border bg-background text-muted-foreground hover:text-foreground'
                  )}
                  title={
                    active
                      ? `Desativar ${tf} no Radar Multi-Timeframe`
                      : `Ativar ${tf} no Radar Multi-Timeframe (próx. fechamento em ${tfCountdown})`
                  }
                >
                  <span>{tf}</span>
                  {active && (
                    <span className="text-[9px] font-normal opacity-80">{tfCountdown}</span>
                  )}
                </button>
              );
            })}
          </div>

          {onAddSlot && (
            <div className="flex flex-wrap items-center gap-1.5">
              <select
                value={quickAddSymbol}
                onChange={(e) => setQuickAddSymbol(e.target.value)}
                aria-label="Selecionar ativo para nova vaga do Radar"
                className="h-7 rounded border border-border bg-background px-2 font-mono text-[11px]"
              >
                {symbolChoices.map((item) => (
                  <option key={item.symbol} value={item.symbol}>
                    {item.shortLabel} ({item.symbol})
                  </option>
                ))}
              </select>
              <select
                value={quickAddTf}
                onChange={(e) => setQuickAddTf(e.target.value as OmniV10Timeframe)}
                aria-label="Selecionar timeframe para nova vaga do Radar"
                className="h-7 rounded border border-border bg-background px-2 font-mono text-[11px]"
              >
                {RADAR_MULTI_TF_ALLOWED_TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="outline"
                disabled={slots.length >= MAX_RADAR_MULTI_TF_SLOTS}
                onClick={() => onAddSlot(quickAddSymbol, quickAddTf)}
                className="h-7 px-2 text-[11px] whitespace-nowrap"
              >
                <Plus className="mr-1 h-3 w-3" />
                + Vaga ({slots.length}/{MAX_RADAR_MULTI_TF_SLOTS})
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Aviso de governança em Real / Piloto Real: preserva estritamente modo original */}
      {!isMultiTimeframeRadarAllowed(executionMode) && (
        <div className="flex items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-1.5 text-[11px] text-muted-foreground">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
          <span>
            Modo <strong>{modeTag}</strong>: Radar Multi-Timeframe (16 vagas) é exclusivo de Paper e Demo. Conta Real e Piloto Real preservam integralmente o limite Top 8 single-TF, anti-correlação e gates oficiais.
          </span>
        </div>
      )}

      {/* Aviso de governança quando Execução Orquestrada está ligada mas motor principal está desarmado */}
      {radarAutoExecute && !engineArmed && (
        <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>
            Execução Orquestrada habilitada, mas o <strong>Motor Principal está desarmado</strong>. Arme o motor no cabeçalho para permitir entradas automáticas no fechamento de cada vela respeitando o limite global ({openPositionsCount}/{effectiveMaxConcurrent}).
          </span>
        </div>
      )}

      {/* Aviso de governança quando há sinal pronto com Motor armado mas Execução Orquestrada desligada */}
      {!radarAutoExecute && engineArmed && readyCount > 0 && (
        <div className="flex items-center gap-2 rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-[11px] text-sky-800 dark:text-sky-300">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>
            O Radar está apenas observando as vagas. Marque <strong>Execução Orquestrada</strong> acima para permitir que qualquer uma das {maxSlotsCap} vagas dispare ordem no fechamento da própria vela.
          </span>
        </div>
      )}

      {/* Grade de até 16 Vagas (Paper/Demo Multi-TF) ou 8 Ativos (Real/Piloto) */}
      {slots.length === 0 ? (
        <div className="rounded-md border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
          Nenhuma vaga no Radar. Clique no botão de carregar acima ou adicione um par{' '}
          <strong>(ativo, timeframe)</strong>.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {slots.map((slot) => {
            const slotKey = slot.slotKey ?? buildRadarSlotKey(slot.symbol, slot.timeframe);
            const badge = statusBadgeStyle(slot.status, slot.signalOrigin);
            const isFocused = slot.symbol === selectedSymbol && slot.timeframe === timeframe;
            const spec = resolveOmniV10AssetSpec(slot.symbol);
            const costOver =
              slot.estimatedCostToStopPct !== null && slot.estimatedCostToStopPct > 10;
            const strategyTag =
              slot.recommendedStrategy === 'TREND_KALMAN_BREAKOUT' ? 'Kalman' : 'OU';
            const showStrategyTag =
              slot.recommendedStrategy !== 'WAIT' &&
              !slot.regimeLabel.includes(`(${strategyTag})`);

            const slotBarMs = getTimeframeBarDurationMs(slot.timeframe);
            const slotCountdown = formatCountdownMs(slotBarMs - (nowMs % slotBarMs));
            const openTfOnSymbol = openPositionTimeframeBySymbol[slot.symbol];
            const hasSameAssetOtherTfOpen = Boolean(
              openTfOnSymbol && openTfOnSymbol !== slot.timeframe
            );
            const hasThisSlotPositionOpen = openTfOnSymbol === slot.timeframe;

            return (
              <div
                key={slotKey}
                data-testid="radar-slot-card"
                className={cn(
                  'flex flex-col justify-between rounded-md border bg-background/70 p-3 text-xs transition-colors',
                  slot.status === 'SIGNAL_READY'
                    ? slot.signalOrigin === 'HISTORY'
                      ? 'border-amber-500/50 bg-amber-500/[0.03]'
                      : 'border-emerald-500/60 bg-emerald-500/[0.04]'
                    : hasThisSlotPositionOpen
                    ? 'border-primary/70 bg-primary/[0.03]'
                    : isFocused
                    ? 'border-primary/60'
                    : 'border-border'
                )}
              >
                <div>
                  {/* Topo do Card */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-semibold text-foreground">
                          {slot.shortLabel}
                        </span>
                        <span className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.2 font-mono text-[9px] font-semibold text-primary">
                          {slot.timeframe}
                        </span>
                        <span className="rounded border border-border bg-muted/40 px-1 py-0.2 font-mono text-[9px] text-muted-foreground">
                          {slot.assetClass}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        {slot.symbol} · {slot.closedCandlesCount}v · fecha {slotCountdown}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveSymbol(isMultiTfMode ? slotKey : slot.symbol)}
                      title={`Remover ${slot.shortLabel} (${slot.timeframe}) do Radar`}
                      className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Preço + Status */}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                      {slot.lastPrice !== null
                        ? formatV10Price(slot.lastPrice, spec.decimals)
                        : '—'}
                    </span>
                    <span
                      className={cn(
                        'rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold whitespace-nowrap',
                        badge.className
                      )}
                    >
                      {badge.label}
                    </span>
                  </div>

                  {/* Métricas Quantitativas Compactas */}
                  <div className="mt-2 grid grid-cols-3 gap-1.5 rounded border border-border/60 bg-muted/20 px-2 py-1.5 font-mono text-[10px] tabular-nums">
                    <div>
                      <div className="text-[9px] text-muted-foreground">Custo/Stop</div>
                      <div
                        className={cn(
                          'font-semibold',
                          slot.estimatedCostToStopPct === null
                            ? 'text-muted-foreground'
                            : costOver
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        )}
                      >
                        {slot.estimatedCostToStopPct !== null
                          ? `${slot.estimatedCostToStopPct.toFixed(1)}%`
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] text-muted-foreground">Hurst / ER</div>
                      <div className="text-foreground">
                        {slot.hurstExponent.toFixed(2)}/{slot.kaufmanEr.toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9px] text-muted-foreground">ATR / Amostra</div>
                      <div className="truncate text-foreground">
                        {slot.atr && slot.atr > 0
                          ? formatV10Price(slot.atr, spec.decimals)
                          : '—'}{' '}
                        · n={slot.trioSampleCount ?? 0}
                      </div>
                    </div>
                  </div>

                  {/* Aviso de posição já aberta neste ativo (outro TF ou mesmo TF) */}
                  {hasSameAssetOtherTfOpen && (
                    <div className="mt-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] text-amber-800 dark:text-amber-300">
                      1 pos/ativo: {slot.symbol} aberto em {openTfOnSymbol} (este TF será bloqueado)
                    </div>
                  )}
                  {hasThisSlotPositionOpen && (
                    <div className="mt-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] text-emerald-800 dark:text-emerald-300">
                      Posição aberta neste TF · BE/Trailing usa ATR {slot.timeframe}
                    </div>
                  )}

                  {/* Regime e Motivo */}
                  <div className="mt-2 text-[10px]">
                    <div className="truncate font-medium text-foreground" title={slot.regimeLabel}>
                      {slot.regimeLabel}
                      {showStrategyTag && (
                        <span className="ml-1 font-mono text-[9px] text-primary">
                          ({strategyTag})
                        </span>
                      )}
                    </div>
                    <div
                      className="mt-0.5 line-clamp-2 text-muted-foreground"
                      title={slot.statusReason}
                    >
                      {slot.statusReason}
                    </div>
                    {slot.lastAutoExecResult ? (
                      <div
                        className="mt-1 truncate rounded bg-primary/10 px-1.5 py-0.5 font-mono text-[9px] text-primary"
                        title={slot.lastAutoExecResult}
                      >
                        {slot.lastAutoExecResult}
                      </div>
                    ) : (
                      slot.status === 'SIGNAL_READY' &&
                      slot.signalOrigin === 'HISTORY' && (
                        <div
                          className="mt-1 rounded bg-amber-500/10 px-1.5 py-0.5 font-mono text-[9px] text-amber-800 dark:text-amber-300"
                          title={`Paridade OOS: o sinal veio da última vela fechada no histórico. A entrada automática só dispara no fechamento ao vivo da próxima vela ${slot.timeframe}.`}
                        >
                          {!radarAutoExecute
                            ? `Barra anterior · ative Execução Orquestrada (próx. vela em ${slotCountdown})`
                            : !engineArmed
                            ? `Barra anterior · arme o Motor Principal (próx. vela em ${slotCountdown})`
                            : `Barra anterior (paridade OOS) · aguarda fechamento ${slot.timeframe} em ${slotCountdown}`}
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Rodapé do Card */}
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                  <span className="font-mono text-[9px] text-muted-foreground">
                    {slot.spreadSource === 'MEASURED_P75' ? 'p75 real' : 'est.'}{' '}
                    {slot.effectiveSpreadBps.toFixed(1)} bps · H_ent {(slot.returnEntropy * 100).toFixed(0)}%
                  </span>
                  <Button
                    size="sm"
                    variant={isFocused ? 'secondary' : 'outline'}
                    onClick={() => onFocusSymbol(slot.symbol, slot.timeframe)}
                    className="h-6 px-2 text-[10px] whitespace-nowrap"
                  >
                    <Eye className="mr-1 h-3 w-3" />
                    {isFocused ? 'No Gráfico' : 'Focar'}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
