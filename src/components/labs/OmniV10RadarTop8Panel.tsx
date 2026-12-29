'use client';

import React, { useEffect, useState } from 'react';
import { Clock, Eye, Play, Radar, RefreshCw, ShieldAlert, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MAX_RADAR_WATCHLIST_SLOTS } from '@/engines/omni-v10-radar';
import {
  formatV10Price,
  getTimeframeBarDurationMs,
  resolveOmniV10AssetSpec,
} from '@/engines/omni-v10-quant-engine';
import type { RadarFeedConnectionState } from '@/services/omni-v10-radar-feed';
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
  hunterEligibleCount: number;
  onLoadTop8FromHunter: () => void;
  onFocusSymbol: (symbol: string) => void;
  onRemoveSymbol: (symbol: string) => void;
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
      return 'Aguardando ativos';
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
  hunterEligibleCount,
  onLoadTop8FromHunter,
  onFocusSymbol,
  onRemoveSymbol,
}: OmniV10RadarTop8PanelProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const barDurationMs = getTimeframeBarDurationMs(timeframe);
  const remainingMs = barDurationMs - (nowMs % barDurationMs);
  const countdownText = formatCountdownMs(remainingMs);

  const readyCount = slots.filter((s) => s.status === 'SIGNAL_READY').length;
  const watchingCount = slots.filter((s) => s.status === 'ARMED_WATCHING').length;
  const costOkCount = slots.filter(
    (s) => s.estimatedCostToStopPct !== null && s.estimatedCostToStopPct <= 10
  ).length;
  const modeTag =
    executionMode === 'DERIV_API_REAL_PILOT'
      ? 'Piloto Real'
      : executionMode === 'DERIV_API_REAL'
      ? 'Conta Real'
      : executionMode === 'DERIV_API_DEMO'
      ? 'Conta Demo'
      : 'Paper';

  return (
    <div className="flex flex-col gap-3 p-4" data-testid="radar-top8-panel">
      {/* Cabeçalho e Controles do Radar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/20 px-3 py-2.5">
        <div className="flex flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Radar className="h-4 w-4 text-primary" />
              Radar Simultâneo Top {MAX_RADAR_WATCHLIST_SLOTS} ({slots.length}/{MAX_RADAR_WATCHLIST_SLOTS}) · {timeframe}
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
            <span
              className="inline-flex items-center gap-1 rounded border border-border bg-background px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-muted-foreground"
              title={`Paridade OOS: entradas automáticas só disparam no fechamento exato de cada vela ${timeframe}.`}
            >
              <Clock className="h-3 w-3 text-primary" />
              Próx. fechamento {timeframe}: {countdownText}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
            <span>
              Vagas globais ({modeTag}): {openPositionsCount}/{effectiveMaxConcurrent}
            </span>
            <span>Anti-correlação: máx 1/classe</span>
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
            {hunterEligibleCount > 0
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
            title="Quando ativo junto com o Motor Principal armado, o primeiro dos 8 ativos que fechar vela com sinal válido executa sob as travas globais (limite de posições, anti-correlação 1/classe, filtro <= 10% e gates de Demo/Piloto Real/Real)."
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

      {/* Aviso de governança quando Execução Orquestrada está ligada mas motor principal está desarmado */}
      {radarAutoExecute && !engineArmed && (
        <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>
            Execução Orquestrada habilitada, mas o <strong>Motor Principal está desarmado</strong>. Arme o motor no cabeçalho para permitir entradas automáticas no fechamento da vela ({countdownText}) respeitando o limite global ({openPositionsCount}/{effectiveMaxConcurrent}).
          </span>
        </div>
      )}

      {/* Aviso de governança quando há sinal pronto com Motor armado mas Execução Orquestrada desligada */}
      {!radarAutoExecute && engineArmed && readyCount > 0 && (
        <div className="flex items-center gap-2 rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-[11px] text-sky-800 dark:text-sky-300">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          <span>
            O Radar está apenas observando os outros ativos. Marque <strong>Execução Orquestrada</strong> acima para permitir que qualquer um dos 8 ativos dispare ordem no fechamento da vela {timeframe} ({countdownText}).
          </span>
        </div>
      )}

      {/* Grade de até 8 Ativos Simultâneos */}
      {slots.length === 0 ? (
        <div className="rounded-md border border-dashed border-border py-10 text-center text-xs text-muted-foreground">
          Nenhum ativo no Radar Top 8. Clique em <strong>Carregar Top 8</strong> acima ou use o botão{' '}
          <strong>+ Radar</strong> na tabela do Caçador.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {slots.map((slot) => {
            const badge = statusBadgeStyle(slot.status, slot.signalOrigin);
            const isFocused = slot.symbol === selectedSymbol;
            const spec = resolveOmniV10AssetSpec(slot.symbol);
            const costOver =
              slot.estimatedCostToStopPct !== null && slot.estimatedCostToStopPct > 10;
            const strategyTag =
              slot.recommendedStrategy === 'TREND_KALMAN_BREAKOUT' ? 'Kalman' : 'OU';
            const showStrategyTag =
              slot.recommendedStrategy !== 'WAIT' &&
              !slot.regimeLabel.includes(`(${strategyTag})`);

            return (
              <div
                key={slot.symbol}
                data-testid="radar-slot-card"
                className={cn(
                  'flex flex-col justify-between rounded-md border bg-background/70 p-3 text-xs transition-colors',
                  slot.status === 'SIGNAL_READY'
                    ? slot.signalOrigin === 'HISTORY'
                      ? 'border-amber-500/50 bg-amber-500/[0.03]'
                      : 'border-emerald-500/60 bg-emerald-500/[0.04]'
                    : isFocused
                    ? 'border-primary/60'
                    : 'border-border'
                )}
              >
                <div>
                  {/* Topo do Card */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-semibold text-foreground">
                          {slot.shortLabel}
                        </span>
                        <span className="rounded border border-border bg-muted/40 px-1 py-0.2 font-mono text-[9px] text-muted-foreground">
                          {slot.assetClass}
                        </span>
                      </div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        {slot.symbol} · {slot.closedCandlesCount} velas {slot.timeframe}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveSymbol(slot.symbol)}
                      title={`Remover ${slot.shortLabel} do Radar`}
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
                      <div className="text-[9px] text-muted-foreground">Entropia</div>
                      <div className="text-foreground">
                        {(slot.returnEntropy * 100).toFixed(0)}%
                      </div>
                    </div>
                  </div>

                  {/* Regime e Motivo */}
                  <div className="mt-2 text-[10px]">
                    <div className="font-medium text-foreground truncate" title={slot.regimeLabel}>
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
                          title={`Paridade OOS: o sinal veio da última vela fechada no histórico. A entrada automática só dispara no fechamento ao vivo da próxima vela ${timeframe}.`}
                        >
                          {!radarAutoExecute
                            ? `Barra anterior · ative Execução Orquestrada (próx. vela em ${countdownText})`
                            : !engineArmed
                            ? `Barra anterior · arme o Motor Principal (próx. vela em ${countdownText})`
                            : `Barra anterior (paridade OOS) · aguarda fechamento ${timeframe} em ${countdownText}`}
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Rodapé do Card */}
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2">
                  <span className="font-mono text-[9px] text-muted-foreground">
                    {slot.spreadSource === 'MEASURED_P75' ? 'p75 real' : 'est.'}{' '}
                    {slot.effectiveSpreadBps.toFixed(1)} bps
                  </span>
                  <Button
                    size="sm"
                    variant={isFocused ? 'secondary' : 'outline'}
                    onClick={() => onFocusSymbol(slot.symbol)}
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
