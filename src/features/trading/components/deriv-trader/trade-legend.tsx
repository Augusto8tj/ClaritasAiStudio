// src/features/trading/components/deriv-trader/trade-legend.tsx
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Operation, TradeAnnotation } from '@/lib/types';
import type { LiveContractMonitorItem } from '@/features/trading/services/quant-strike-orchestrator';
import { Progress } from '@/components/ui/progress';
import { cn } from '@/lib/utils';
import {
  CheckCircle,
  XCircle,
  Clock,
  Timer,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  GripHorizontal,
  ArrowUpRight,
  ArrowDownRight,
  Scissors,
  Activity,
} from 'lucide-react';

interface TradeLegendProps {
  annotations: TradeAnnotation[];
  operations?: Operation[];
  liveContracts?: Record<number, LiveContractMonitorItem>;
  onManualScalpSell?: (contractId: number, reason?: string) => void;
  lastPrice?: number;
  currentSymbol: string;
  className?: string;
  bgColor: string;
  textColor: string;
  lineColor: string;
  bullColor: string;
  bearColor: string;
}

interface PanelSize {
  width: number;
  height: number;
}

interface PersistedLayout {
  width: number;
  height: number;
  collapsed: boolean;
}

interface ActiveOrderTimingItem {
  id: string;
  contractId?: number;
  symbol: string;
  direction: 'rise' | 'fall';
  contractType: string;
  stake: number;
  openedAtMs: number;
  expirationTimeMs?: number;
  totalDurationSec?: number;
  durationLabel: string;
  entryPrice?: number;
  currentPrice?: number;
  profit: number | null;
  profitPct: number | null;
  bidPrice: number | null;
  isValidToSell: boolean;
  selling?: boolean;
  scalpReason?: string;
  maxHoldSeconds?: number;
}

const STORAGE_KEY = 'claritas_chart_order_tracker_v1';
const MIN_WIDTH = 248;
const MAX_WIDTH = 540;
const MIN_HEIGHT = 156;
const MAX_HEIGHT = 480;
const DEFAULT_SIZE: PanelSize = { width: 316, height: 292 };

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function formatDurationClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatShortTime(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return '--:--:--';
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatUnitDuration(duration?: number, unit?: string, symbol?: string): { label: string; approxSec?: number } {
  if (!duration || !Number.isFinite(duration) || duration <= 0) {
    return { label: '—' };
  }
  switch (unit) {
    case 't': {
      const secPerTick = symbol?.startsWith('1HZ') ? 1 : 2;
      return { label: `${duration}t (~${duration * secPerTick}s)`, approxSec: duration * secPerTick };
    }
    case 's':
      return { label: `${duration}s`, approxSec: duration };
    case 'm':
      return { label: `${duration}m`, approxSec: duration * 60 };
    case 'h':
      return { label: `${duration}h`, approxSec: duration * 3600 };
    case 'd':
      return { label: `${duration}d`, approxSec: duration * 86400 };
    default:
      return { label: `${duration}${unit || ''}` };
  }
}

export const TradeLegend: React.FC<TradeLegendProps> = ({
  annotations,
  operations = [],
  liveContracts,
  onManualScalpSell,
  lastPrice,
  currentSymbol,
  className,
  bgColor,
  textColor,
  lineColor,
  bullColor,
  bearColor,
}) => {
  const [size, setSize] = useState<PanelSize>(DEFAULT_SIZE);
  const [collapsed, setCollapsed] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [isResizing, setIsResizing] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const resizeStateRef = useRef<{
    mode: 'right' | 'bottom' | 'corner' | null;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    maxW: number;
    maxH: number;
  }>({
    mode: null,
    startX: 0,
    startY: 0,
    startWidth: DEFAULT_SIZE.width,
    startHeight: DEFAULT_SIZE.height,
    maxW: MAX_WIDTH,
    maxH: MAX_HEIGHT,
  });

  // Carrega tamanho salvo do localStorage
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedLayout>;
      if (typeof parsed.width === 'number' && typeof parsed.height === 'number') {
        setSize({
          width: clamp(parsed.width, MIN_WIDTH, MAX_WIDTH),
          height: clamp(parsed.height, MIN_HEIGHT, MAX_HEIGHT),
        });
      }
      if (typeof parsed.collapsed === 'boolean') {
        setCollapsed(parsed.collapsed);
      }
    } catch {
      // ignora erro de storage
    }
  }, []);

  const persistLayout = useCallback((nextSize: PanelSize, nextCollapsed: boolean) => {
    try {
      const payload: PersistedLayout = {
        width: Math.round(nextSize.width),
        height: Math.round(nextSize.height),
        collapsed: nextCollapsed,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignora erro de storage
    }
  }, []);

  // Unifica ordens ativas (liveContracts + operations pendentes + annotations pendentes)
  const activeOrders = useMemo<ActiveOrderTimingItem[]>(() => {
    const byId = new Map<string, ActiveOrderTimingItem>();

    const opsById = new Map<number, Operation>();
    for (const op of operations) {
      opsById.set(op.id, op);
    }

    const annByContractId = new Map<string, TradeAnnotation>();
    for (const ann of annotations) {
      if (ann.contractId) annByContractId.set(String(ann.contractId), ann);
    }

    // 1) Fonte principal: liveContracts (tem telemetria completa do proposal_open_contract)
    if (liveContracts) {
      for (const item of Object.values(liveContracts)) {
        if (item.status !== 'open') continue;
        const op = opsById.get(item.contractId);
        const ann = annByContractId.get(String(item.contractId));
        const unitInfo = formatUnitDuration(op?.duration, op?.durationUnit, item.symbol);
        const expMs = item.expirationTimeMs ?? op?.expirationTime ?? (ann?.expirationTime ? ann.expirationTime * 1000 : undefined);
        const inferredTotalSec =
          expMs && item.openedAtMs
            ? Math.max(1, Math.round((expMs - item.openedAtMs) / 1000))
            : unitInfo.approxSec ?? item.maxHoldSeconds;

        byId.set(String(item.contractId), {
          id: String(item.contractId),
          contractId: item.contractId,
          symbol: item.symbol,
          direction: item.direction,
          contractType: item.contractType || op?.contractType || (item.direction === 'rise' ? 'CALL' : 'PUT'),
          stake: item.stake,
          openedAtMs: item.openedAtMs,
          expirationTimeMs: expMs,
          totalDurationSec: inferredTotalSec,
          durationLabel:
            unitInfo.label !== '—'
              ? unitInfo.label
              : inferredTotalSec
                ? formatDurationClock(inferredTotalSec)
                : 'Aberto',
          entryPrice: op?.entryPrice ?? ann?.entryPrice,
          currentPrice: item.symbol === currentSymbol ? lastPrice : undefined,
          profit: item.profit,
          profitPct: Number.isFinite(item.profitPct) ? item.profitPct : null,
          bidPrice: item.bidPrice,
          isValidToSell: item.isValidToSell,
          selling: item.selling,
          scalpReason: item.scalpReason,
          maxHoldSeconds: item.maxHoldSeconds,
        });
      }
    }

    // 2) Complementa com operations pendentes ainda não presentes em liveContracts
    for (const op of operations) {
      if (op.status !== 'pending') continue;
      const key = String(op.id);
      if (byId.has(key)) continue;
      const ann = annByContractId.get(key);
      const openedAtMs = Date.parse(op.timestamp) || (ann?.entryTime ? ann.entryTime * 1000 : Date.now());
      const unitInfo = formatUnitDuration(op.duration, op.durationUnit, op.asset);
      const expMs =
        op.expirationTime ??
        (ann?.expirationTime ? ann.expirationTime * 1000 : undefined) ??
        (unitInfo.approxSec ? openedAtMs + unitInfo.approxSec * 1000 : undefined);
      const totalDurationSec =
        expMs && openedAtMs
          ? Math.max(1, Math.round((expMs - openedAtMs) / 1000))
          : unitInfo.approxSec;

      byId.set(key, {
        id: key,
        contractId: op.id,
        symbol: op.asset,
        direction: op.direction,
        contractType: op.contractType || (op.direction === 'rise' ? 'CALL' : 'PUT'),
        stake: op.stake,
        openedAtMs,
        expirationTimeMs: expMs,
        totalDurationSec,
        durationLabel:
          unitInfo.label !== '—'
            ? unitInfo.label
            : totalDurationSec
              ? formatDurationClock(totalDurationSec)
              : '—',
        entryPrice: op.entryPrice ?? ann?.entryPrice,
        currentPrice: op.asset === currentSymbol ? lastPrice : undefined,
        profit: null,
        profitPct: null,
        bidPrice: null,
        isValidToSell: Boolean(op.isSellable),
      });
    }

    // 3) Complementa com annotations pendentes do símbolo atual
    for (const ann of annotations) {
      if (ann.status !== 'pending' || ann.symbol !== currentSymbol) continue;
      const key = String(ann.contractId || ann.id);
      if (byId.has(key)) continue;
      const openedAtMs = ann.entryTime > 1e12 ? ann.entryTime : ann.entryTime * 1000;
      const expMs = ann.expirationTime
        ? ann.expirationTime > 1e12
          ? ann.expirationTime
          : ann.expirationTime * 1000
        : undefined;
      const totalDurationSec =
        expMs && openedAtMs ? Math.max(1, Math.round((expMs - openedAtMs) / 1000)) : undefined;

      byId.set(key, {
        id: key,
        contractId: Number(ann.contractId) || undefined,
        symbol: ann.symbol,
        direction: ann.direction,
        contractType:
          ann.contractType === 'multiplier'
            ? ann.direction === 'rise'
              ? 'MULTUP'
              : 'MULTDOWN'
            : ann.direction === 'rise'
              ? 'CALL'
              : 'PUT',
        stake: ann.stake,
        openedAtMs,
        expirationTimeMs: expMs,
        totalDurationSec,
        durationLabel: totalDurationSec ? formatDurationClock(totalDurationSec) : '—',
        entryPrice: ann.entryPrice,
        currentPrice: lastPrice,
        profit: typeof ann.profit === 'number' ? ann.profit : null,
        profitPct:
          typeof ann.profit === 'number' && ann.stake > 0
            ? (ann.profit / ann.stake) * 100
            : null,
        bidPrice: null,
        isValidToSell: false,
      });
    }

    // Prioriza ordens do símbolo atual no topo, depois mais recentes
    return Array.from(byId.values()).sort((a, b) => {
      const aMatch = a.symbol === currentSymbol ? 1 : 0;
      const bMatch = b.symbol === currentSymbol ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
      return b.openedAtMs - a.openedAtMs;
    });
  }, [liveContracts, operations, annotations, currentSymbol, lastPrice]);

  // Relógio de 1 segundo enquanto houver contrato ativo
  useEffect(() => {
    if (activeOrders.length === 0) return;
    setNowMs(Date.now());
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [activeOrders.length]);

  const summary = useMemo(() => {
    const symbolAnnotations = annotations.filter((ann) => ann.symbol === currentSymbol);
    const symbolOps = operations.filter((op) => op.asset === currentSymbol);

    const winsFromAnn = symbolAnnotations.filter((ann) => ann.status === 'won');
    const lossesFromAnn = symbolAnnotations.filter((ann) => ann.status === 'lost');
    const settledFromOps = symbolOps.filter((op) => op.status === 'won' || op.status === 'lost');

    const useOps = symbolAnnotations.length === 0 && settledFromOps.length > 0;
    const wins = useOps
      ? settledFromOps.filter((op) => op.status === 'won').length
      : winsFromAnn.length;
    const losses = useOps
      ? settledFromOps.filter((op) => op.status === 'lost').length
      : lossesFromAnn.length;

    const totalProfit = useOps
      ? settledFromOps
          .filter((op) => op.status === 'won')
          .reduce((sum, op) => sum + (Number(op.result) || 0), 0)
      : winsFromAnn.reduce((sum, ann) => sum + (Number(ann.profit) || 0), 0);

    const totalLoss = useOps
      ? settledFromOps
          .filter((op) => op.status === 'lost')
          .reduce((sum, op) => sum + (Number(op.result) || 0), 0)
      : lossesFromAnn.reduce((sum, ann) => sum + (Number(ann.profit) || 0), 0);

    const totalNet = totalProfit + totalLoss;
    const totalTrades = wins + losses;
    const winRate = totalTrades > 0 ? (wins / totalTrades) * 100 : 0;

    // Últimas 3 ordens encerradas do símbolo com tempo real do contrato
    const recentClosed = symbolOps
      .filter((op) => op.status === 'won' || op.status === 'lost')
      .slice(0, 3)
      .map((op) => {
        const startMs = Date.parse(op.timestamp) || 0;
        const endMs = op.exitTimestamp ? Date.parse(op.exitTimestamp) : 0;
        const actualSec = startMs > 0 && endMs > startMs ? Math.round((endMs - startMs) / 1000) : null;
        const unitInfo = formatUnitDuration(op.duration, op.durationUnit, op.asset);
        return {
          id: op.id,
          status: op.status,
          direction: op.direction,
          result: Number(op.result) || 0,
          durationText: actualSec !== null ? formatDurationClock(actualSec) : unitInfo.label,
          timeRange: `${formatShortTime(startMs)}${endMs ? ` → ${formatShortTime(endMs)}` : ''}`,
        };
      });

    return {
      active: activeOrders.length,
      wins,
      losses,
      totalProfit,
      totalLoss,
      totalNet,
      winRate,
      totalTrades,
      recentClosed,
    };
  }, [annotations, operations, currentSymbol, activeOrders.length]);

  // Handlers de redimensionamento suave (mouse & touch via Pointer Events)
  const startResize = useCallback(
    (mode: 'right' | 'bottom' | 'corner', e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const parentRect = panelRef.current?.parentElement?.getBoundingClientRect();
      const maxW = parentRect ? Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, parentRect.width - 24)) : MAX_WIDTH;
      const maxH = parentRect ? Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, parentRect.height - 24)) : MAX_HEIGHT;

      resizeStateRef.current = {
        mode,
        startX: e.clientX,
        startY: e.clientY,
        startWidth: size.width,
        startHeight: size.height,
        maxW,
        maxH,
      };
      setIsResizing(true);
    },
    [size.width, size.height]
  );

  useEffect(() => {
    if (!isResizing) return;

    const handlePointerMove = (e: PointerEvent) => {
      const state = resizeStateRef.current;
      if (!state.mode) return;
      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;
      setSize((prev) => ({
        width:
          state.mode === 'right' || state.mode === 'corner'
            ? clamp(state.startWidth + dx, MIN_WIDTH, state.maxW)
            : prev.width,
        height:
          state.mode === 'bottom' || state.mode === 'corner'
            ? clamp(state.startHeight + dy, MIN_HEIGHT, state.maxH)
            : prev.height,
      }));
    };

    const handlePointerUp = () => {
      resizeStateRef.current.mode = null;
      setIsResizing(false);
      setSize((current) => {
        persistLayout(current, collapsed);
        return current;
      });
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [isResizing, collapsed, persistLayout]);

  const toggleCollapse = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      persistLayout(size, next);
      return next;
    });
  }, [size, persistLayout]);

  const toggleExpandPreset = useCallback(() => {
    const isLarge = size.width >= 390 || size.height >= 340;
    const nextSize: PanelSize = isLarge ? DEFAULT_SIZE : { width: 420, height: 376 };
    setSize(nextSize);
    setCollapsed(false);
    persistLayout(nextSize, false);
  }, [size, persistLayout]);

  if (summary.active === 0 && summary.totalTrades === 0) {
    return null;
  }

  // Modo minimizado: barra compacta com contagem ativa, cronômetro da próxima ordem e P&L líquido
  if (collapsed) {
    const primary = activeOrders[0];
    const primaryRemSec =
      primary?.expirationTimeMs !== undefined
        ? Math.max(0, Math.ceil((primary.expirationTimeMs - nowMs) / 1000))
        : null;

    return (
      <div
        ref={panelRef}
        className={cn(
          'absolute top-3 left-3 z-20 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs shadow-lg backdrop-blur-md select-none',
          className
        )}
        style={{
          backgroundColor: `${bgColor}E6`,
          borderColor: `${lineColor}88`,
          color: textColor,
        }}
      >
        <button
          type="button"
          onClick={toggleCollapse}
          className="flex items-center gap-2 text-left hover:opacity-90"
          title="Expandir acompanhamento de ordens"
        >
          <Activity className="h-3.5 w-3.5 shrink-0" style={{ color: lineColor }} />
          <span className="font-semibold">
            {summary.active > 0 ? `${summary.active} ativa${summary.active > 1 ? 's' : ''}` : `${summary.totalTrades} ordens`}
          </span>
          {primaryRemSec !== null && (
            <span className="font-mono tabular-nums font-semibold" style={{ color: primaryRemSec <= 10 ? bearColor : lineColor }}>
              · {formatDurationClock(primaryRemSec)}
            </span>
          )}
          <span
            className="font-mono tabular-nums font-semibold"
            style={{ color: summary.totalNet >= 0 ? bullColor : bearColor }}
          >
            {summary.totalNet >= 0 ? '+' : '-'}${Math.abs(summary.totalNet).toFixed(2)}
          </span>
          <ChevronDown className="h-3.5 w-3.5 opacity-75" />
        </button>
      </div>
    );
  }

  const isExpandedPreset = size.width >= 390 || size.height >= 340;

  return (
    <div
      ref={panelRef}
      className={cn(
        'absolute top-3 left-3 z-20 flex flex-col rounded-xl border shadow-xl backdrop-blur-md overflow-hidden',
        isResizing && 'select-none ring-1 ring-primary/50',
        className
      )}
      style={{
        width: `${size.width}px`,
        height: `${size.height}px`,
        maxWidth: 'calc(100% - 24px)',
        maxHeight: 'calc(100% - 24px)',
        backgroundColor: `${bgColor}E8`,
        borderColor: `${lineColor}80`,
        color: textColor,
      }}
    >
      {/* Barra superior com título, status e controles de tamanho */}
      <div
        className="flex items-center justify-between gap-2 px-3 py-2 border-b shrink-0"
        style={{ borderColor: `${lineColor}38` }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <Clock className="h-3.5 w-3.5 shrink-0" style={{ color: lineColor }} />
          <span className="text-[11px] font-semibold tracking-tight truncate">
            Acompanhamento de Ordens
          </span>
          {summary.active > 0 && (
            <span
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-mono font-semibold tabular-nums"
              style={{ backgroundColor: `${lineColor}26`, color: lineColor }}
            >
              <span className="h-1.5 w-1.5 rounded-full animate-pulse" style={{ backgroundColor: lineColor }} />
              {summary.active}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleExpandPreset}
            className="rounded p-1 hover:bg-white/10 transition-colors"
            title={isExpandedPreset ? 'Tamanho padrão' : 'Expandir painel'}
            aria-label={isExpandedPreset ? 'Tamanho padrão' : 'Expandir painel'}
          >
            {isExpandedPreset ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          </button>
          <button
            type="button"
            onClick={toggleCollapse}
            className="rounded p-1 hover:bg-white/10 transition-colors"
            title="Minimizar quadro"
            aria-label="Minimizar quadro"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Corpo rolável */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-3 text-xs">
        {/* Seção de Contratos Ativos com tempo detalhado em tempo real */}
        {activeOrders.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider opacity-75 font-semibold">
              <span className="flex items-center gap-1">
                <Timer className="h-3 w-3" />
                Contratos Ativos · Tempo Real
              </span>
              <span className="font-mono tabular-nums">{activeOrders.length} em aberto</span>
            </div>

            {activeOrders.map((order) => {
              const elapsedSec = Math.max(0, Math.floor((nowMs - order.openedAtMs) / 1000));
              const hasExpiry = typeof order.expirationTimeMs === 'number' && order.expirationTimeMs > 0;
              const remainingSec = hasExpiry
                ? Math.max(0, Math.ceil((order.expirationTimeMs! - nowMs) / 1000))
                : null;
              const totalSec =
                order.totalDurationSec && order.totalDurationSec > 0
                  ? order.totalDurationSec
                  : order.maxHoldSeconds && order.maxHoldSeconds > 0
                    ? order.maxHoldSeconds
                    : null;

              const progressPct =
                totalSec && totalSec > 0
                  ? clamp((elapsedSec / totalSec) * 100, 0, 100)
                  : 0;

              const isEndingSoon = remainingSec !== null && remainingSec <= 10;
              const isRise = order.direction === 'rise';
              const dirColor = isRise ? '#3b82f6' : '#f97316';
              const spotDelta =
                typeof order.entryPrice === 'number' &&
                typeof order.currentPrice === 'number' &&
                order.currentPrice > 0
                  ? order.currentPrice - order.entryPrice
                  : null;

              return (
                <div
                  key={order.id}
                  className="rounded-lg border p-2 space-y-1.5"
                  style={{
                    borderColor: isEndingSoon ? `${bearColor}99` : `${lineColor}45`,
                    backgroundColor: 'rgba(127, 127, 127, 0.08)',
                  }}
                >
                  {/* Linha 1: Direção, Tipo, Ativo e Lucro */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] font-bold text-white shrink-0"
                        style={{ backgroundColor: dirColor }}
                      >
                        {isRise ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
                        {isRise ? 'CALL' : 'PUT'}
                      </span>
                      <span className="font-mono text-[11px] font-semibold truncate">
                        {order.contractType}
                      </span>
                      {order.symbol !== currentSymbol && (
                        <span className="text-[10px] font-mono opacity-75">({order.symbol})</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums">
                      <span className="text-[10px] opacity-75">${order.stake.toFixed(2)}</span>
                      {order.profit !== null && (
                        <span
                          className="text-[11px] font-bold"
                          style={{ color: order.profit >= 0 ? bullColor : bearColor }}
                        >
                          {order.profit >= 0 ? '+' : '-'}${Math.abs(order.profit).toFixed(2)}
                          {order.profitPct !== null ? ` (${order.profitPct >= 0 ? '+' : ''}${order.profitPct.toFixed(0)}%)` : ''}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Linha 2: Métricas de Tempo do Contrato */}
                  <div className="grid grid-cols-3 gap-1.5 rounded-md px-1.5 py-1 text-[10px] font-mono tabular-nums bg-black/15">
                    <div>
                      <div className="opacity-65 text-[9px] uppercase">Decorrido</div>
                      <div className="font-semibold">{formatDurationClock(elapsedSec)}</div>
                    </div>
                    <div>
                      <div className="opacity-65 text-[9px] uppercase">
                        {hasExpiry ? 'Restante' : 'Limite'}
                      </div>
                      <div
                        className={cn('font-bold', isEndingSoon && 'animate-pulse')}
                        style={{
                          color:
                            remainingSec !== null
                              ? isEndingSoon
                                ? bearColor
                                : lineColor
                              : textColor,
                        }}
                      >
                        {remainingSec !== null
                          ? formatDurationClock(remainingSec)
                          : order.maxHoldSeconds
                            ? formatDurationClock(Math.max(0, order.maxHoldSeconds - elapsedSec))
                            : 'Livre'}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="opacity-65 text-[9px] uppercase">Duração</div>
                      <div className="font-semibold truncate">{order.durationLabel}</div>
                    </div>
                  </div>

                  {/* Barra de progresso do tempo do contrato */}
                  {totalSec && totalSec > 0 && (
                    <div className="space-y-0.5">
                      <div className="h-1.5 w-full rounded-full overflow-hidden bg-black/25">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${progressPct}%`,
                            backgroundColor:
                              progressPct >= 85
                                ? bearColor
                                : progressPct >= 65
                                  ? '#f59e0b'
                                  : lineColor,
                          }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[9px] font-mono tabular-nums opacity-75">
                        <span>Entrada {formatShortTime(order.openedAtMs)}</span>
                        <span>{progressPct.toFixed(0)}%</span>
                        <span>
                          {hasExpiry
                            ? `Vence ${formatShortTime(order.expirationTimeMs)}`
                            : order.maxHoldSeconds
                              ? `Max ${formatDurationClock(order.maxHoldSeconds)}`
                              : 'Sem venc.'}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Linha 3: Preço de entrada vs atual + Ação de Scalp */}
                  {(typeof order.entryPrice === 'number' || (order.isValidToSell && onManualScalpSell && order.contractId)) && (
                    <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] font-mono tabular-nums">
                      <div className="truncate opacity-85">
                        {typeof order.entryPrice === 'number' && (
                          <>
                            <span>Ent: {order.entryPrice.toFixed(4)}</span>
                            {spotDelta !== null && (
                              <span
                                className="ml-1.5 font-semibold"
                                style={{
                                  color:
                                    (isRise ? spotDelta >= 0 : spotDelta <= 0)
                                      ? bullColor
                                      : bearColor,
                                }}
                              >
                                ({spotDelta >= 0 ? '+' : ''}
                                {spotDelta.toFixed(4)})
                              </span>
                            )}
                          </>
                        )}
                      </div>

                      {order.isValidToSell && onManualScalpSell && order.contractId && (
                        <button
                          type="button"
                          disabled={order.selling}
                          onClick={() => onManualScalpSell(order.contractId!, 'Saída manual pelo gráfico')}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 border border-amber-500/40 disabled:opacity-50 shrink-0"
                        >
                          <Scissors className="h-2.5 w-2.5" />
                          {order.selling ? 'Vendendo...' : 'Sair'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Resumo numérico das ordens no ativo */}
        <div>
          <div className="grid grid-cols-3 gap-1.5 text-center mb-2">
            <div className="rounded-md py-1 px-1 bg-black/15">
              <p className="font-mono font-bold text-base tabular-nums" style={{ color: lineColor }}>
                {summary.active}
              </p>
              <p className="text-[10px] opacity-80">Ativas</p>
            </div>
            <div className="rounded-md py-1 px-1 bg-black/15">
              <p className="font-mono font-bold text-base tabular-nums" style={{ color: bullColor }}>
                {summary.wins}
              </p>
              <p className="text-[10px] opacity-80">Vitórias</p>
            </div>
            <div className="rounded-md py-1 px-1 bg-black/15">
              <p className="font-mono font-bold text-base tabular-nums" style={{ color: bearColor }}>
                {summary.losses}
              </p>
              <p className="text-[10px] opacity-80">Derrotas</p>
            </div>
          </div>

          <div className="space-y-1 text-[11px] font-mono tabular-nums">
            <div className="flex justify-between items-center">
              <span className="font-sans opacity-80">Ganhos Totais:</span>
              <span className="font-semibold" style={{ color: bullColor }}>
                +${Math.abs(Number(summary.totalProfit)).toFixed(2)}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="font-sans opacity-80">Perdas Totais:</span>
              <span className="font-semibold" style={{ color: bearColor }}>
                -${Math.abs(Number(summary.totalLoss)).toFixed(2)}
              </span>
            </div>
            <div
              className="flex justify-between items-center font-bold border-t pt-1"
              style={{ borderColor: `${lineColor}45` }}
            >
              <span className="font-sans">Resultado Líquido:</span>
              <span style={{ color: summary.totalNet >= 0 ? bullColor : bearColor }}>
                {summary.totalNet >= 0 ? '+' : '-'}${Math.abs(Number(summary.totalNet)).toFixed(2)}
              </span>
            </div>
          </div>

          {summary.totalTrades > 0 && (
            <div className="mt-2 space-y-1">
              <div className="flex justify-between items-center text-[11px]">
                <span className="font-semibold">Taxa de Acerto:</span>
                <span className="font-mono tabular-nums font-semibold">{summary.winRate.toFixed(1)}%</span>
              </div>
              <Progress
                value={summary.winRate}
                className="h-1.5"
                indicatorClassName={cn(summary.winRate >= 50 ? 'bg-green-500' : 'bg-red-500')}
              />
            </div>
          )}
        </div>

        {/* Histórico recente de tempo dos últimos contratos encerrados */}
        {summary.recentClosed.length > 0 && (
          <div className="border-t pt-2 space-y-1.5" style={{ borderColor: `${lineColor}38` }}>
            <p className="text-[10px] uppercase tracking-wider font-semibold opacity-75">
              Últimos Contratos · Duração
            </p>
            <div className="space-y-1">
              {summary.recentClosed.map((rec) => (
                <div
                  key={rec.id}
                  className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums rounded px-1.5 py-1 bg-black/10"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    {rec.status === 'won' ? (
                      <CheckCircle className="h-3 w-3 shrink-0" style={{ color: bullColor }} />
                    ) : (
                      <XCircle className="h-3 w-3 shrink-0" style={{ color: bearColor }} />
                    )}
                    <span className="font-semibold">{rec.direction === 'rise' ? 'CALL' : 'PUT'}</span>
                    <span className="opacity-75 truncate">{rec.durationText}</span>
                  </div>
                  <span
                    className="font-semibold shrink-0"
                    style={{ color: rec.result >= 0 ? bullColor : bearColor }}
                  >
                    {rec.result >= 0 ? '+' : '-'}${Math.abs(rec.result).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Legenda visual compacta */}
        <div className="border-t pt-2 space-y-1.5 text-[11px]" style={{ borderColor: `${lineColor}38` }}>
          <p className="font-semibold text-[10px] uppercase tracking-wider opacity-75">Legenda</p>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1">
            <div className="flex items-center gap-1.5">
              <div className="h-2.5 w-2.5 rounded-full bg-blue-500 shrink-0" />
              <span className="truncate">CALL / Alta</span>
            </div>
            <div className="flex items-center gap-1.5">
              <div className="h-2.5 w-2.5 rounded-full bg-orange-500 shrink-0" />
              <span className="truncate">PUT / Baixa</span>
            </div>
            <div className="flex items-center gap-1.5">
              <CheckCircle className="h-3 w-3 shrink-0" style={{ color: bullColor }} />
              <span className="truncate">Vitória</span>
            </div>
            <div className="flex items-center gap-1.5">
              <XCircle className="h-3 w-3 shrink-0" style={{ color: bearColor }} />
              <span className="truncate">Derrota</span>
            </div>
          </div>
        </div>
      </div>

      {/* Rodapé discreto indicando redimensionamento */}
      <div
        className="flex items-center justify-between px-3 py-1 border-t text-[9px] opacity-70 shrink-0 select-none"
        style={{ borderColor: `${lineColor}2E` }}
      >
        <span className="font-mono tabular-nums">
          {Math.round(size.width)}×{Math.round(size.height)}px
        </span>
        <span className="flex items-center gap-1">
          <GripHorizontal className="h-3 w-3" />
          Arraste as bordas p/ redimensionar
        </span>
      </div>

      {/* Alça de redimensionamento: Borda Direita */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Redimensionar largura"
        onPointerDown={(e) => startResize('right', e)}
        className="absolute top-0 right-0 bottom-3 w-2 cursor-ew-resize hover:bg-primary/25 transition-colors touch-none"
      />
      {/* Alça de redimensionamento: Borda Inferior */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Redimensionar altura"
        onPointerDown={(e) => startResize('bottom', e)}
        className="absolute left-0 right-3 bottom-0 h-2 cursor-ns-resize hover:bg-primary/25 transition-colors touch-none"
      />
      {/* Alça de redimensionamento: Canto Inferior Direito */}
      <div
        role="presentation"
        title="Arraste para redimensionar"
        onPointerDown={(e) => startResize('corner', e)}
        className="absolute right-0 bottom-0 h-4 w-4 cursor-nwse-resize flex items-end justify-end p-0.5 touch-none group"
      >
        <svg
          width="10"
          height="10"
          viewBox="0 0 10 10"
          className="opacity-65 group-hover:opacity-100 transition-opacity"
          fill="none"
        >
          <path d="M9 1L1 9M9 5L5 9M9 8.5L8.5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      </div>
    </div>
  );
};
