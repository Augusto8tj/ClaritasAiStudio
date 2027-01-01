// /src/components/labs/OmniCandleChart.tsx
// Gráfico institucional de velas em tempo real com sobreposição de VWAP, Bandas de Keltner,
// Breakouts e linhas de execução MT5 (Entrada, Stop Loss, Take Profit, Break-Even e Trailing).
'use client';

import React, { useMemo, useState } from 'react';
import type {
  Mt5Candle,
  Mt5Position,
  Mt5SymbolSpec,
  Mt5Tick,
  RegimeTelemetry,
} from '@/types/mt5-omni-desk';
import { formatMt5Price, formatMt5Volume } from '@/engines/omni-quant-engine';

interface OmniCandleChartProps {
  candles: Mt5Candle[];
  positions: Mt5Position[];
  lastTick: Mt5Tick | null;
  regime: RegimeTelemetry;
  spec: Mt5SymbolSpec;
  showVwap: boolean;
  showKeltner: boolean;
  showBreakoutBounds: boolean;
}

const VIEW_W = 860;
const VIEW_H = 340;
const PAD_LEFT = 12;
const PAD_RIGHT = 76;
const PAD_TOP = 18;
const PAD_BOTTOM = 26;
const MAX_VISIBLE = 64;

function formatCandleTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function OmniCandleChart({
  candles,
  positions,
  lastTick,
  regime,
  spec,
  showVwap,
  showKeltner,
  showBreakoutBounds,
}: OmniCandleChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const visible = useMemo(() => candles.slice(-MAX_VISIBLE), [candles]);

  const { minPrice, maxPrice } = useMemo(() => {
    if (visible.length === 0) {
      return { minPrice: spec.basePrice * 0.99, maxPrice: spec.basePrice * 1.01 };
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of visible) {
      if (c.low < lo) lo = c.low;
      if (c.high > hi) hi = c.high;
      if (showKeltner) {
        if (c.keltnerLower < lo) lo = c.keltnerLower;
        if (c.keltnerUpper > hi) hi = c.keltnerUpper;
      }
    }
    for (const p of positions) {
      lo = Math.min(lo, p.openPrice, p.stopLoss, p.takeProfit);
      hi = Math.max(hi, p.openPrice, p.stopLoss, p.takeProfit);
    }
    if (lastTick) {
      lo = Math.min(lo, lastTick.bid);
      hi = Math.max(hi, lastTick.ask);
    }
    const span = Math.max(hi - lo, spec.tickSize * 12);
    const pad = span * 0.08;
    return { minPrice: lo - pad, maxPrice: hi + pad };
  }, [visible, positions, lastTick, showKeltner, spec.basePrice, spec.tickSize]);

  const plotW = VIEW_W - PAD_LEFT - PAD_RIGHT;
  const plotH = VIEW_H - PAD_TOP - PAD_BOTTOM;

  const priceToY = (price: number): number => {
    const ratio = (price - minPrice) / Math.max(1e-9, maxPrice - minPrice);
    return PAD_TOP + plotH * (1 - ratio);
  };

  const stepX = visible.length > 0 ? plotW / Math.max(visible.length, 24) : plotW / 24;
  const bodyW = Math.max(3, Math.min(11, stepX * 0.64));
  const indexToX = (idx: number): number => PAD_LEFT + idx * stepX + stepX / 2;

  const yTicks = useMemo(() => {
    const count = 5;
    const arr: number[] = [];
    for (let i = 0; i <= count; i += 1) {
      arr.push(minPrice + ((maxPrice - minPrice) * i) / count);
    }
    return arr;
  }, [minPrice, maxPrice]);

  const vwapPath = useMemo(() => {
    if (!showVwap || visible.length < 2) return '';
    return visible
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${indexToX(idx).toFixed(1)} ${priceToY(c.vwap).toFixed(1)}`)
      .join(' ');
  }, [visible, showVwap, minPrice, maxPrice]);

  const keltnerPaths = useMemo(() => {
    if (!showKeltner || visible.length < 2) return { upper: '', lower: '', area: '' };
    const upperPts = visible.map((c, idx) => `${indexToX(idx).toFixed(1)},${priceToY(c.keltnerUpper).toFixed(1)}`);
    const lowerPts = visible.map((c, idx) => `${indexToX(idx).toFixed(1)},${priceToY(c.keltnerLower).toFixed(1)}`);
    const upper = `M ${upperPts.join(' L ')}`;
    const lower = `M ${lowerPts.join(' L ')}`;
    const area = `M ${upperPts.join(' L ')} L ${[...lowerPts].reverse().join(' L ')} Z`;
    return { upper, lower, area };
  }, [visible, showKeltner, minPrice, maxPrice]);

  const hoveredCandle =
    hoverIdx !== null && visible[hoverIdx] ? visible[hoverIdx] : visible[visible.length - 1] || null;

  const livePrice = lastTick ? lastTick.last : visible[visible.length - 1]?.close ?? spec.basePrice;
  const liveY = priceToY(livePrice);

  return (
    <div className="relative w-full select-none">
      {/* Faixa OHLC compacta de leitura instantânea */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-border/70 text-[11.5px] font-mono tabular-nums text-muted-foreground">
        {hoveredCandle ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <span className="text-foreground font-semibold">{formatCandleTime(hoveredCandle.time)}</span>
            <span>O {formatMt5Price(hoveredCandle.open, spec)}</span>
            <span>H {formatMt5Price(hoveredCandle.high, spec)}</span>
            <span>L {formatMt5Price(hoveredCandle.low, spec)}</span>
            <span
              className={
                hoveredCandle.close >= hoveredCandle.open
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : 'text-rose-600 dark:text-rose-400 font-medium'
              }
            >
              C {formatMt5Price(hoveredCandle.close, spec)}
            </span>
            <span className="text-primary">VWAP {formatMt5Price(hoveredCandle.vwap, spec)}</span>
            <span>Vol {Math.round(hoveredCandle.realVolume)}</span>
          </div>
        ) : (
          <span>Aguardando fluxo de velas...</span>
        )}
        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-muted-foreground">M1</span>
          <span aria-hidden="true">·</span>
          <span className="text-foreground font-medium">{spec.symbol}</span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="w-full h-[230px] sm:h-[340px] block bg-background/60 dark:bg-[#090E18] touch-pan-y"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0 || visible.length === 0) return;
          const relX = ((e.clientX - rect.left) / rect.width) * VIEW_W;
          const idx = Math.floor((relX - PAD_LEFT) / stepX);
          if (idx >= 0 && idx < visible.length) {
            setHoverIdx(idx);
          } else {
            setHoverIdx(null);
          }
        }}
        onTouchMove={(e) => {
          const touch = e.touches[0];
          if (!touch) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (rect.width <= 0 || visible.length === 0) return;
          const relX = ((touch.clientX - rect.left) / rect.width) * VIEW_W;
          const idx = Math.floor((relX - PAD_LEFT) / stepX);
          if (idx >= 0 && idx < visible.length) {
            setHoverIdx(idx);
          } else {
            setHoverIdx(null);
          }
        }}
        onTouchEnd={() => setHoverIdx(null)}
      >
        {/* Linhas de grade horizontais + eixo de preço à direita */}
        {yTicks.map((val, i) => {
          const y = priceToY(val);
          return (
            <g key={i}>
              <line
                x1={PAD_LEFT}
                y1={y}
                x2={VIEW_W - PAD_RIGHT}
                y2={y}
                stroke="currentColor"
                className="text-border/45"
                strokeWidth="1"
              />
              <text
                x={VIEW_W - PAD_RIGHT + 6}
                y={y + 3.5}
                fontSize="10"
                className="fill-muted-foreground font-mono"
              >
                {formatMt5Price(val, spec)}
              </text>
            </g>
          );
        })}

        {/* Canal de Keltner */}
        {showKeltner && keltnerPaths.area && (
          <g>
            <path d={keltnerPaths.area} className="fill-primary/[0.06]" />
            <path
              d={keltnerPaths.upper}
              fill="none"
              className="stroke-primary/40"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
            <path
              d={keltnerPaths.lower}
              fill="none"
              className="stroke-primary/40"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          </g>
        )}

        {/* Limites de Breakout Micro-Estrutural */}
        {showBreakoutBounds && regime.breakoutHigh > 0 && regime.breakoutLow > 0 && (
          <g>
            <line
              x1={PAD_LEFT}
              y1={priceToY(regime.breakoutHigh)}
              x2={VIEW_W - PAD_RIGHT}
              y2={priceToY(regime.breakoutHigh)}
              className="stroke-emerald-500/40"
              strokeWidth="1"
              strokeDasharray="2 4"
            />
            <line
              x1={PAD_LEFT}
              y1={priceToY(regime.breakoutLow)}
              x2={VIEW_W - PAD_RIGHT}
              y2={priceToY(regime.breakoutLow)}
              className="stroke-rose-500/40"
              strokeWidth="1"
              strokeDasharray="2 4"
            />
          </g>
        )}

        {/* Linha VWAP */}
        {showVwap && vwapPath && (
          <path
            d={vwapPath}
            fill="none"
            className="stroke-amber-500 dark:stroke-amber-400"
            strokeWidth="1.4"
          />
        )}

        {/* Velas OHLC */}
        {visible.map((c, idx) => {
          const x = indexToX(idx);
          const isBull = c.close >= c.open;
          const yHigh = priceToY(c.high);
          const yLow = priceToY(c.low);
          const yOpen = priceToY(c.open);
          const yClose = priceToY(c.close);
          const rectTop = Math.min(yOpen, yClose);
          const rectH = Math.max(1.5, Math.abs(yClose - yOpen));
          const colorClass = isBull
            ? 'fill-emerald-500 stroke-emerald-500 dark:fill-emerald-400 dark:stroke-emerald-400'
            : 'fill-rose-500 stroke-rose-500 dark:fill-rose-400 dark:stroke-rose-400';

          return (
            <g key={c.time}>
              <line x1={x} y1={yHigh} x2={x} y2={yLow} strokeWidth="1.2" className={colorClass} />
              <rect
                x={x - bodyW / 2}
                y={rectTop}
                width={bodyW}
                height={rectH}
                rx="1"
                className={colorClass}
              />
            </g>
          );
        })}

        {/* Linhas de Posições Abertas MT5 (Entrada, Stop Loss / BE / Trailing, Take Profit) */}
        {positions.map((pos) => {
          const yEntry = priceToY(pos.openPrice);
          const ySl = priceToY(pos.stopLoss);
          const yTp = priceToY(pos.takeProfit);
          const slLabel =
            pos.trailingUpdates > 0
              ? `TRAIL ${formatMt5Price(pos.stopLoss, spec)}`
              : pos.breakEvenArmed
                ? `BE 1R ${formatMt5Price(pos.stopLoss, spec)}`
                : `SL ${formatMt5Price(pos.stopLoss, spec)}`;

          return (
            <g key={pos.ticket}>
              {/* Take Profit */}
              <line
                x1={PAD_LEFT}
                y1={yTp}
                x2={VIEW_W - PAD_RIGHT}
                y2={yTp}
                className="stroke-emerald-500"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <text
                x={PAD_LEFT + 6}
                y={Math.max(PAD_TOP + 10, yTp - 4)}
                fontSize="10"
                className="fill-emerald-600 dark:fill-emerald-400 font-mono font-semibold"
              >
                TP {formatMt5Price(pos.takeProfit, spec)}
              </text>

              {/* Entry */}
              <line
                x1={PAD_LEFT}
                y1={yEntry}
                x2={VIEW_W - PAD_RIGHT}
                y2={yEntry}
                className="stroke-primary"
                strokeWidth="1.4"
              />
              <text
                x={PAD_LEFT + 6}
                y={yEntry - 4}
                fontSize="10"
                className="fill-primary font-mono font-semibold"
              >
                {pos.side} {formatMt5Volume(pos.volume, spec)} @ {formatMt5Price(pos.openPrice, spec)} ({pos.rMultiple >= 0 ? '+' : ''}
                {pos.rMultiple.toFixed(2)}R)
              </text>

              {/* Stop Loss / Break-Even / Trailing */}
              <line
                x1={PAD_LEFT}
                y1={ySl}
                x2={VIEW_W - PAD_RIGHT}
                y2={ySl}
                className={
                  pos.breakEvenArmed || pos.trailingUpdates > 0
                    ? 'stroke-amber-500'
                    : 'stroke-rose-500'
                }
                strokeWidth="1.3"
                strokeDasharray="4 3"
              />
              <text
                x={PAD_LEFT + 6}
                y={Math.min(VIEW_H - PAD_BOTTOM - 4, ySl + 12)}
                fontSize="10"
                className={
                  pos.breakEvenArmed || pos.trailingUpdates > 0
                    ? 'fill-amber-600 dark:fill-amber-400 font-mono font-semibold'
                    : 'fill-rose-600 dark:fill-rose-400 font-mono font-semibold'
                }
              >
                {slLabel}
              </text>
            </g>
          );
        })}

        {/* Linha do Preço Atual em Tempo Real */}
        <g>
          <line
            x1={PAD_LEFT}
            y1={liveY}
            x2={VIEW_W - PAD_RIGHT}
            y2={liveY}
            className="stroke-foreground/55"
            strokeWidth="1"
            strokeDasharray="2 2"
          />
          <rect
            x={VIEW_W - PAD_RIGHT + 2}
            y={liveY - 9}
            width={PAD_RIGHT - 4}
            height={18}
            rx="3"
            className="fill-primary"
          />
          <text
            x={VIEW_W - PAD_RIGHT + 6}
            y={liveY + 3.5}
            fontSize="10"
            className="fill-primary-foreground font-mono font-semibold"
          >
            {formatMt5Price(livePrice, spec)}
          </text>
        </g>

        {/* Crosshair de Hover */}
        {hoverIdx !== null && visible[hoverIdx] && (
          <line
            x1={indexToX(hoverIdx)}
            y1={PAD_TOP}
            x2={indexToX(hoverIdx)}
            y2={VIEW_H - PAD_BOTTOM}
            className="stroke-muted-foreground/45"
            strokeWidth="1"
            strokeDasharray="2 2"
          />
        )}

        {/* Rótulos de Horário no Eixo X */}
        {visible.map((c, idx) => {
          if (idx % 10 !== 0 && idx !== visible.length - 1) return null;
          return (
            <text
              key={`t-${c.time}`}
              x={indexToX(idx)}
              y={VIEW_H - 8}
              textAnchor="middle"
              fontSize="10"
              className="fill-muted-foreground font-mono"
            >
              {formatCandleTime(c.time)}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
