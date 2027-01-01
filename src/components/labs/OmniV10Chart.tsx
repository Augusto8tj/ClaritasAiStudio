// /src/components/labs/OmniV10Chart.tsx
// Gráfico institucional SVG do Apex Omni-Desk v10 com Velas M1 reais da Deriv,
// curva do Filtro de Kalman 1D, VWAP, Bandas de Keltner, Rompimentos e níveis SL/TP/Break-Even.
'use client';

import React, { useMemo, useState } from 'react';
import { formatV10Price } from '@/engines/omni-v10-quant-engine';
import type {
  OmniV10AssetSpec,
  OmniV10Candle,
  OmniV10Position,
  OmniV10QuantTelemetry,
  OmniV10Tick,
} from '@/types/omni-desk-v10';

interface OmniV10ChartProps {
  candles: OmniV10Candle[];
  positions: OmniV10Position[];
  lastTick: OmniV10Tick | null;
  telemetry: OmniV10QuantTelemetry;
  spec: OmniV10AssetSpec;
  showKalman: boolean;
  showVwap: boolean;
  showKeltner: boolean;
  showBreakouts: boolean;
}

const VIEW_W = 880;
const VIEW_H = 348;
const PAD_LEFT = 12;
const PAD_RIGHT = 80;
const PAD_TOP = 18;
const PAD_BOTTOM = 26;
const MAX_VISIBLE = 68;

function formatBarTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function OmniV10Chart({
  candles,
  positions,
  lastTick,
  telemetry,
  spec,
  showKalman,
  showVwap,
  showKeltner,
  showBreakouts,
}: OmniV10ChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const visible = useMemo(() => candles.slice(-MAX_VISIBLE), [candles]);

  const { minPrice, maxPrice } = useMemo(() => {
    if (visible.length === 0) {
      return {
        minPrice: spec.fallbackBasePrice * 0.995,
        maxPrice: spec.fallbackBasePrice * 1.005,
      };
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
      if (showKalman) {
        if (c.kalmanPrice < lo) lo = c.kalmanPrice;
        if (c.kalmanPrice > hi) hi = c.kalmanPrice;
      }
    }
    for (const p of positions) {
      lo = Math.min(lo, p.entryPrice, p.stopLossPrice, p.takeProfitPrice);
      hi = Math.max(hi, p.entryPrice, p.stopLossPrice, p.takeProfitPrice);
    }
    if (lastTick) {
      lo = Math.min(lo, lastTick.bid);
      hi = Math.max(hi, lastTick.ask);
    }
    const span = Math.max(hi - lo, spec.pipSize * 12);
    const pad = span * 0.08;
    return { minPrice: lo - pad, maxPrice: hi + pad };
  }, [visible, positions, lastTick, showKeltner, showKalman, spec.fallbackBasePrice, spec.pipSize]);

  const plotW = VIEW_W - PAD_LEFT - PAD_RIGHT;
  const plotH = VIEW_H - PAD_TOP - PAD_BOTTOM;

  const priceToY = (price: number): number => {
    const ratio = (price - minPrice) / Math.max(1e-9, maxPrice - minPrice);
    return PAD_TOP + plotH * (1 - ratio);
  };

  const stepX = visible.length > 0 ? plotW / Math.max(visible.length, 24) : plotW / 24;
  const bodyW = Math.max(3, Math.min(10, stepX * 0.62));
  const indexToX = (idx: number): number => PAD_LEFT + idx * stepX + stepX / 2;

  const yTicks = useMemo(() => {
    const count = 5;
    const arr: number[] = [];
    for (let i = 0; i <= count; i += 1) {
      arr.push(minPrice + ((maxPrice - minPrice) * i) / count);
    }
    return arr;
  }, [minPrice, maxPrice]);

  const kalmanPath = useMemo(() => {
    if (!showKalman || visible.length < 2) return '';
    return visible
      .map(
        (c, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${indexToX(idx).toFixed(1)} ${priceToY(c.kalmanPrice).toFixed(1)}`
      )
      .join(' ');
  }, [visible, showKalman, minPrice, maxPrice]);

  const vwapPath = useMemo(() => {
    if (!showVwap || visible.length < 2) return '';
    return visible
      .map(
        (c, idx) =>
          `${idx === 0 ? 'M' : 'L'} ${indexToX(idx).toFixed(1)} ${priceToY(c.vwap).toFixed(1)}`
      )
      .join(' ');
  }, [visible, showVwap, minPrice, maxPrice]);

  const keltnerPaths = useMemo(() => {
    if (!showKeltner || visible.length < 2) return { upper: '', lower: '', area: '' };
    const up = visible.map(
      (c, idx) => `${indexToX(idx).toFixed(1)},${priceToY(c.keltnerUpper).toFixed(1)}`
    );
    const dn = visible.map(
      (c, idx) => `${indexToX(idx).toFixed(1)},${priceToY(c.keltnerLower).toFixed(1)}`
    );
    return {
      upper: `M ${up.join(' L ')}`,
      lower: `M ${dn.join(' L ')}`,
      area: `M ${up.join(' L ')} L ${[...dn].reverse().join(' L ')} Z`,
    };
  }, [visible, showKeltner, minPrice, maxPrice]);

  const hovered = hoverIdx !== null && visible[hoverIdx] ? visible[hoverIdx] : null;
  const spotPrice = lastTick?.mid ?? visible[visible.length - 1]?.close ?? spec.fallbackBasePrice;
  const spotY = priceToY(spotPrice);

  return (
    <div className="relative w-full select-none overflow-hidden rounded-lg border border-border bg-slate-950/95 text-slate-100">
      {/* Barra de leitura OHLC + Kalman ao passar o mouse */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 px-3 py-1.5 text-[11px] font-mono tabular-nums text-slate-300">
        {hovered ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-slate-400">{formatBarTime(hovered.timestamp)}</span>
            <span>O {formatV10Price(hovered.open, spec.decimals)}</span>
            <span className="text-emerald-400">H {formatV10Price(hovered.high, spec.decimals)}</span>
            <span className="text-rose-400">L {formatV10Price(hovered.low, spec.decimals)}</span>
            <span className="font-semibold text-white">C {formatV10Price(hovered.close, spec.decimals)}</span>
            <span className="text-cyan-400">Kalman {formatV10Price(hovered.kalmanPrice, spec.decimals)}</span>
            <span className="text-amber-300">VWAP {formatV10Price(hovered.vwap, spec.decimals)}</span>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-slate-400">
            <span className="text-slate-200 font-semibold">{spec.symbol} · M1 Deriv</span>
            {showKalman && <span className="text-cyan-400">— Kalman 1D</span>}
            {showVwap && <span className="text-amber-300">— VWAP</span>}
            {showKeltner && <span className="text-indigo-300">▒ Keltner</span>}
            {showBreakouts && <span className="text-slate-400">- - Breakout 8B</span>}
          </div>
        )}
        <div className="text-slate-400">
          ATR {formatV10Price(telemetry.atr, spec.decimals)} · ER {telemetry.kaufmanEr.toFixed(2)} · H{' '}
          {telemetry.hurstExponent.toFixed(2)}
        </div>
      </div>

      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="block h-[230px] sm:h-[330px] w-full touch-pan-y"
        onMouseLeave={() => setHoverIdx(null)}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const xNorm = ((e.clientX - rect.left) / Math.max(1, rect.width)) * VIEW_W;
          const idx = Math.floor((xNorm - PAD_LEFT) / Math.max(1, stepX));
          if (idx >= 0 && idx < visible.length) setHoverIdx(idx);
          else setHoverIdx(null);
        }}
        onTouchMove={(e) => {
          const touch = e.touches[0];
          if (!touch) return;
          const rect = e.currentTarget.getBoundingClientRect();
          const xNorm = ((touch.clientX - rect.left) / Math.max(1, rect.width)) * VIEW_W;
          const idx = Math.floor((xNorm - PAD_LEFT) / Math.max(1, stepX));
          if (idx >= 0 && idx < visible.length) setHoverIdx(idx);
          else setHoverIdx(null);
        }}
        onTouchEnd={() => setHoverIdx(null)}
      >
        {/* Grid horizontal e eixo Y */}
        {yTicks.map((tick, idx) => {
          const y = priceToY(tick);
          return (
            <g key={idx}>
              <line
                x1={PAD_LEFT}
                y1={y}
                x2={VIEW_W - PAD_RIGHT}
                y2={y}
                stroke="rgba(148,163,184,0.12)"
                strokeDasharray="2 3"
              />
              <text
                x={VIEW_W - PAD_RIGHT + 6}
                y={y + 3.5}
                fill="#94a3b8"
                fontSize="10"
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {formatV10Price(tick, spec.decimals)}
              </text>
            </g>
          );
        })}

        {/* Canal de Keltner */}
        {showKeltner && keltnerPaths.area && (
          <>
            <path d={keltnerPaths.area} fill="rgba(99, 102, 241, 0.08)" />
            <path d={keltnerPaths.upper} fill="none" stroke="rgba(129, 140, 248, 0.55)" strokeWidth="1" />
            <path d={keltnerPaths.lower} fill="none" stroke="rgba(129, 140, 248, 0.55)" strokeWidth="1" />
          </>
        )}

        {/* Limites de Breakout (8 barras) */}
        {showBreakouts && visible.length >= 10 && (
          <>
            <line
              x1={PAD_LEFT}
              y1={priceToY(telemetry.breakoutHigh)}
              x2={VIEW_W - PAD_RIGHT}
              y2={priceToY(telemetry.breakoutHigh)}
              stroke="rgba(52, 211, 153, 0.35)"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
            <line
              x1={PAD_LEFT}
              y1={priceToY(telemetry.breakoutLow)}
              x2={VIEW_W - PAD_RIGHT}
              y2={priceToY(telemetry.breakoutLow)}
              stroke="rgba(251, 113, 133, 0.35)"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
          </>
        )}

        {/* Velas OHLC */}
        {visible.map((c, idx) => {
          const x = indexToX(idx);
          const openY = priceToY(c.open);
          const closeY = priceToY(c.close);
          const highY = priceToY(c.high);
          const lowY = priceToY(c.low);
          const bullish = c.close >= c.open;
          const color = bullish ? '#10b981' : '#f43f5e';
          const top = Math.min(openY, closeY);
          const height = Math.max(1.5, Math.abs(closeY - openY));

          return (
            <g key={c.timestamp}>
              <line x1={x} y1={highY} x2={x} y2={lowY} stroke={color} strokeWidth="1.15" />
              <rect
                x={x - bodyW / 2}
                y={top}
                width={bodyW}
                height={height}
                fill={bullish ? '#10b981' : '#f43f5e'}
                fillOpacity={hoverIdx === idx ? 1 : 0.88}
                rx="0.8"
              />
            </g>
          );
        })}

        {/* VWAP */}
        {showVwap && vwapPath && (
          <path d={vwapPath} fill="none" stroke="#fbbf24" strokeWidth="1.35" strokeOpacity="0.9" />
        )}

        {/* Curva do Filtro de Kalman 1D */}
        {showKalman && kalmanPath && (
          <path d={kalmanPath} fill="none" stroke="#22d3ee" strokeWidth="1.8" strokeOpacity="0.95" />
        )}

        {/* Níveis de Posições Abertas (Entrada, Stop Loss / Break-Even / Trailing, Take Profit) */}
        {positions.map((pos) => {
          const entryY = priceToY(pos.entryPrice);
          const slY = priceToY(pos.stopLossPrice);
          const tpY = priceToY(pos.takeProfitPrice);
          const slColor = pos.breakEvenArmed ? '#38bdf8' : '#f43f5e';
          const slTag = pos.trailingUpdates > 0 ? `TRAIL #${pos.trailingUpdates}` : pos.breakEvenArmed ? 'BE 1R' : 'SL';

          return (
            <g key={pos.id}>
              {/* Take Profit */}
              <line
                x1={PAD_LEFT}
                y1={tpY}
                x2={VIEW_W - PAD_RIGHT}
                y2={tpY}
                stroke="#10b981"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <rect x={PAD_LEFT + 4} y={tpY - 9} width="54" height="16" rx="3" fill="#065f46" />
              <text x={PAD_LEFT + 9} y={tpY + 2} fill="#d1fae5" fontSize="9.5" fontFamily="monospace">
                TP +${pos.takeProfitUsd.toFixed(2)}
              </text>

              {/* Entry */}
              <line
                x1={PAD_LEFT}
                y1={entryY}
                x2={VIEW_W - PAD_RIGHT}
                y2={entryY}
                stroke="#e2e8f0"
                strokeWidth="1.2"
              />
              <rect x={PAD_LEFT + 64} y={entryY - 9} width="84" height="16" rx="3" fill="#1e293b" />
              <text x={PAD_LEFT + 69} y={entryY + 2} fill="#f8fafc" fontSize="9.5" fontFamily="monospace">
                {pos.side} x{pos.multiplier}
              </text>

              {/* Stop Loss / Break-Even / Trailing */}
              <line
                x1={PAD_LEFT}
                y1={slY}
                x2={VIEW_W - PAD_RIGHT}
                y2={slY}
                stroke={slColor}
                strokeWidth="1.35"
                strokeDasharray="3 3"
              />
              <rect
                x={PAD_LEFT + 4}
                y={slY - 9}
                width="62"
                height="16"
                rx="3"
                fill={pos.breakEvenArmed ? '#0c4a6e' : '#881337'}
              />
              <text x={PAD_LEFT + 9} y={slY + 2} fill="#f8fafc" fontSize="9.5" fontFamily="monospace">
                {slTag}
              </text>
            </g>
          );
        })}

        {/* Linha do preço atual (Spot) */}
        <line
          x1={PAD_LEFT}
          y1={spotY}
          x2={VIEW_W - PAD_RIGHT}
          y2={spotY}
          stroke="rgba(56, 189, 248, 0.5)"
          strokeDasharray="2 2"
        />
        <rect x={VIEW_W - PAD_RIGHT + 2} y={spotY - 9} width={PAD_RIGHT - 4} height="18" rx="3" fill="#0284c7" />
        <text
          x={VIEW_W - PAD_RIGHT + 7}
          y={spotY + 3.5}
          fill="#ffffff"
          fontSize="10"
          fontWeight="600"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        >
          {formatV10Price(spotPrice, spec.decimals)}
        </text>

        {/* Crosshair de hover */}
        {hoverIdx !== null && visible[hoverIdx] && (
          <line
            x1={indexToX(hoverIdx)}
            y1={PAD_TOP}
            x2={indexToX(hoverIdx)}
            y2={VIEW_H - PAD_BOTTOM}
            stroke="rgba(148,163,184,0.35)"
            strokeDasharray="3 3"
          />
        )}

        {/* Eixo X (horários) */}
        {visible.map((c, idx) => {
          if (idx % Math.max(1, Math.floor(visible.length / 7)) !== 0 && idx !== visible.length - 1) {
            return null;
          }
          return (
            <text
              key={`t-${c.timestamp}`}
              x={indexToX(idx)}
              y={VIEW_H - 7}
              textAnchor="middle"
              fill="#64748b"
              fontSize="9.5"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            >
              {formatBarTime(c.timestamp)}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
