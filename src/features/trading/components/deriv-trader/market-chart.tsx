
// src/components/deriv-trader/market-chart.tsx
'use client'

import React, { useCallback, useEffect } from 'react'
import {
  Settings,
  Loader2,
  TrendingUp,
  TrendingDown,
  AreaChart,
  CandlestickChart,
  Clock,
  Moon,
  Sun,
} from 'lucide-react'
import { useTheme as useAppTheme } from '@/features/theme/hooks/use-theme'
import type {
  ChartData,
  CandleData,
  TimePeriod,
  ChartType,
  TradeAnnotation,
  TickData,
} from '@/lib/types'
import { THEMES } from './chart-parts/themes'
import type { Operation } from '@/lib/types'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { TradeLegend } from './trade-legend'
import type { Indicators } from '@/features/trading/services/indicator-service';
import type { LiveContractMonitorItem } from '@/features/trading/services/quant-strike-orchestrator';


interface MarketChartProps {
  activeSymbol: string
  chartData: ChartData[]
  isChartLoading: boolean
  chartError: string | null
  chartType: ChartType
  setChartType: (type: ChartType) => void
  timePeriod: TimePeriod
  setTimePeriod: (period: TimePeriod) => void
  operations: Operation[]
  indicators: Indicators | null,
  tradeAnnotations: TradeAnnotation[];
  supplyDemandZones?: any;
  liveContracts?: Record<number, LiveContractMonitorItem>;
  onManualScalpSell?: (contractId: number, reason?: string) => void;
}

const Y_AXIS_WIDTH = 82
const PADDING = { top: 20, right: Y_AXIS_WIDTH, bottom: 38, left: 12 }
const MIN_CANDLE_WIDTH = 2
const MAX_CANDLE_WIDTH = 22

const isCandle = (d: ChartData): d is CandleData =>
    d !== null &&
    'close' in d &&
    typeof d.close === 'number' &&
    typeof d.open === 'number' &&
    typeof d.high === 'number' &&
    typeof d.low === 'number' &&
    Number.isFinite(d.close);

const getDisplayPrice = (d: ChartData | null): number => {
  if (!d) return 0;
  if (isCandle(d)) return d.close;
  if ('price' in d && typeof d.price === 'number') return d.price;
  return 0;
}

const getGranularitySeconds = (period: TimePeriod): number => {
  switch (period) {
    case '1m': return 60;
    case '2m': return 120;
    case '3m': return 180;
    case '5m': return 300;
    case '10m': return 600;
    case '15m': return 900;
    case '30m': return 1800;
    case '1h': return 3600;
    case '8h': return 28800;
    case '1d': return 86400;
    default: return 60;
  }
}

/**
 * Converte uma série mista/ticks em velas OHLC agrupadas pela granularidade escolhida.
 * Garante que o modo Velas nunca fique em branco mesmo quando algum consumidor envia TickData.
 */
function aggregateTicksToCandles(data: ChartData[], granularitySec: number): CandleData[] {
  const buckets = new Map<number, CandleData>();
  const step = Math.max(1, granularitySec);

  for (const d of data) {
    if (!d || typeof d.epoch !== 'number') continue;
    if (isCandle(d)) {
      buckets.set(d.epoch, d);
      continue;
    }
    const price = getDisplayPrice(d);
    if (!Number.isFinite(price) || price <= 0) continue;
    const bucketEpoch = Math.floor(d.epoch / step) * step;
    const existing = buckets.get(bucketEpoch);
    if (!existing) {
      buckets.set(bucketEpoch, {
        epoch: bucketEpoch,
        open: price,
        high: price,
        low: price,
        close: price,
        volume: 1,
      });
    } else {
      existing.high = Math.max(existing.high, price);
      existing.low = Math.min(existing.low, price);
      existing.close = price;
      existing.volume = (existing.volume || 1) + 1;
    }
  }

  return Array.from(buckets.values()).sort((a, b) => a.epoch - b.epoch);
}

interface AlignedChartIndicators {
  sma: (number | null)[];
  ema: (number | null)[];
  vwap: (number | null)[];
  bollingerBands: ({ upper: number; middle: number; lower: number } | null)[];
  smaPeriod: number;
  emaPeriod: number;
  bbPeriod: number;
}

/**
 * Calcula SMA, EMA, VWAP e Bandas de Bollinger diretamente alinhados 1:1 com a série exibida.
 * Elimina desalinhamentos entre botCandleData (1m) e chartData (qualquer timeframe/tipo).
 */
function computeAlignedIndicators(data: ChartData[], timePeriod: TimePeriod): AlignedChartIndicators {
  const n = data.length;
  if (n === 0) {
    return { sma: [], ema: [], vwap: [], bollingerBands: [], smaPeriod: 20, emaPeriod: 9, bbPeriod: 20 };
  }

  const closes = data.map((d) => getDisplayPrice(d));
  const smaPeriod = n >= 20 ? 20 : Math.max(2, Math.floor(n / 2));
  const emaPeriod = n >= 9 ? 9 : Math.max(2, Math.floor(n / 3));
  const bbPeriod = smaPeriod;

  // SMA
  const sma: (number | null)[] = new Array(n).fill(null);
  let rollingSum = 0;
  for (let i = 0; i < n; i++) {
    rollingSum += closes[i];
    if (i >= smaPeriod) rollingSum -= closes[i - smaPeriod];
    if (i >= smaPeriod - 1) {
      sma[i] = rollingSum / smaPeriod;
    }
  }

  // EMA
  const ema: (number | null)[] = new Array(n).fill(null);
  const k = 2 / (emaPeriod + 1);
  if (n >= emaPeriod) {
    let seed = 0;
    for (let i = 0; i < emaPeriod; i++) seed += closes[i];
    let prev = seed / emaPeriod;
    ema[emaPeriod - 1] = prev;
    for (let i = emaPeriod; i < n; i++) {
      prev = (closes[i] - prev) * k + prev;
      ema[i] = prev;
    }
  }

  // VWAP (reinicia por sessão UTC em timeframes intradiários; janela móvel de 50 barras em 8h/1d)
  const vwap: (number | null)[] = new Array(n).fill(null);
  const useRollingVwap = timePeriod === '8h' || timePeriod === '1d';
  const vwapRollingWindow = 50;

  if (useRollingVwap) {
    for (let i = 0; i < n; i++) {
      const start = Math.max(0, i - vwapRollingWindow + 1);
      let pv = 0;
      let volSum = 0;
      for (let j = start; j <= i; j++) {
        const pt = data[j];
        const tp = isCandle(pt) ? (pt.high + pt.low + pt.close) / 3 : closes[j];
        const rawVol = isCandle(pt) && typeof pt.volume === 'number' && pt.volume > 0 ? pt.volume : 0;
        const rangeWeight = isCandle(pt) ? Math.max(pt.high - pt.low, Math.abs(pt.close) * 1e-5, 1e-6) : 1;
        const weight = rawVol > 0 ? rawVol : rangeWeight;
        pv += tp * weight;
        volSum += weight;
      }
      vwap[i] = volSum > 0 ? pv / volSum : closes[i];
    }
  } else {
    let cumPV = 0;
    let cumVol = 0;
    let currentDay = -1;
    for (let i = 0; i < n; i++) {
      const pt = data[i];
      const dayBucket = Math.floor(pt.epoch / 86400);
      if (dayBucket !== currentDay) {
        currentDay = dayBucket;
        cumPV = 0;
        cumVol = 0;
      }
      const tp = isCandle(pt) ? (pt.high + pt.low + pt.close) / 3 : closes[i];
      const rawVol = isCandle(pt) && typeof pt.volume === 'number' && pt.volume > 0 ? pt.volume : 0;
      const rangeWeight = isCandle(pt) ? Math.max(pt.high - pt.low, Math.abs(pt.close) * 1e-5, 1e-6) : 1;
      const weight = rawVol > 0 ? rawVol : rangeWeight;
      cumPV += tp * weight;
      cumVol += weight;
      vwap[i] = cumVol > 0 ? cumPV / cumVol : tp;
    }
  }

  // Bandas de Bollinger (20, 2σ)
  const bollingerBands: ({ upper: number; middle: number; lower: number } | null)[] = new Array(n).fill(null);
  for (let i = bbPeriod - 1; i < n; i++) {
    const mean = sma[i];
    if (mean === null) continue;
    let sqSum = 0;
    for (let j = i - bbPeriod + 1; j <= i; j++) {
      const diff = closes[j] - mean;
      sqSum += diff * diff;
    }
    const std = Math.sqrt(sqSum / bbPeriod);
    bollingerBands[i] = {
      upper: mean + std * 2,
      middle: mean,
      lower: mean - std * 2,
    };
  }

  return { sma, ema, vwap, bollingerBands, smaPeriod, emaPeriod, bbPeriod };
}


export function MarketChart({
  activeSymbol,
  chartData: rawData,
  isChartLoading,
  chartError,
  chartType,
  setChartType,
  timePeriod,
  setTimePeriod,
  operations,
  indicators,
  tradeAnnotations,
  liveContracts,
  onManualScalpSell,
}: MarketChartProps) {
  const { theme: appTheme } = useAppTheme()
  const mainCanvasRef = React.useRef<HTMLCanvasElement>(null)
  const brushCanvasRef = React.useRef<HTMLCanvasElement>(null)
  const containerRef = React.useRef<HTMLDivElement>(null)

  const [chartTheme, setChartTheme] = React.useState<'light' | 'dark'>(
    appTheme.includes('dark') ? 'dark' : 'light'
  )
  const colors = THEMES[chartTheme]

  const [visibleIndicators, setVisibleIndicators] = React.useState({
    sma: true,
    ema: true,
    vwap: true,
    bb: true,
  })
  const [timePopoverOpen, setTimePopoverOpen] = React.useState(false)

  const [brushWindow, setBrushWindow] = React.useState({
    min: 0,
    max: 1,
  })
  const lastViewKeyRef = React.useRef<string>('')
  
  const [mousePosition, setMousePosition] = React.useState<{x: number, y: number} | null>(null);


  const brushRef = React.useRef({
    isBrushing: false,
    isDragging: false,
    startX: 0,
    target: '' as 'min' | 'max' | 'body' | '',
  })

  const timePeriods: TimePeriod[] = [
    '1m',
    '2m',
    '3m',
    '5m',
    '10m',
    '15m',
    '30m',
    '1h',
    '8h',
    '1d',
  ]

  // Garante dados OHLC válidos no modo Velas (fallback automático se chegarem ticks)
  const displayData = React.useMemo<ChartData[]>(() => {
    if (!rawData || rawData.length === 0) return [];
    if (chartType === 'Candle') {
      const hasAnyCandle = rawData.some(isCandle);
      if (hasAnyCandle) {
        return rawData.filter(isCandle);
      }
      return aggregateTicksToCandles(rawData, getGranularitySeconds(timePeriod));
    }
    return rawData;
  }, [rawData, chartType, timePeriod]);

  // Ao trocar de símbolo ou tempo gráfico, ajusta o zoom inicial para as ~100 barras mais recentes
  // mantendo todas as barras acessíveis na barra de brush inferior
  useEffect(() => {
    const key = `${activeSymbol}::${timePeriod}`;
    if (displayData.length === 0) {
      lastViewKeyRef.current = '';
      return;
    }
    if (lastViewKeyRef.current !== key) {
      lastViewKeyRef.current = key;
      const preferredBars = 100;
      const minRatio = displayData.length > preferredBars ? Math.max(0, 1 - preferredBars / displayData.length) : 0;
      setBrushWindow({ min: minRatio, max: 1 });
    }
  }, [activeSymbol, timePeriod, displayData.length]);

  const lastDataPoint = displayData.length > 0 ? displayData[displayData.length - 1] : null;
  const prevDataPoint = displayData.length > 1 ? displayData[displayData.length - 2] : null;

  const lastPrice = getDisplayPrice(lastDataPoint);
  const prevPrice = getDisplayPrice(prevDataPoint);

  const change = lastPrice - prevPrice;
  const changePercent = prevPrice !== 0 ? (change / prevPrice) * 100 : 0;
  const isPositive = change >= 0;
  
  const dataWindow = React.useMemo(() => {
    const start = Math.floor(displayData.length * brushWindow.min)
    const end = Math.max(start + 1, Math.ceil(displayData.length * brushWindow.max))
    return { start, end: Math.min(displayData.length, end) }
  }, [displayData.length, brushWindow.min, brushWindow.max])

  const visibleData = React.useMemo(
    () => displayData.slice(dataWindow.start, dataWindow.end),
    [displayData, dataWindow]
  )

  // Indicadores 100% alinhados à série exibida no gráfico
  const alignedIndicators = React.useMemo(
    () => computeAlignedIndicators(displayData, timePeriod),
    [displayData, timePeriod]
  )

  const slicedIndicators = React.useMemo(() => {
    const useExternal =
      indicators &&
      indicators.sma?.length === displayData.length &&
      indicators.ema?.length === displayData.length &&
      indicators.vwap?.length === displayData.length &&
      indicators.bollingerBands?.length === displayData.length &&
      indicators.vwap.some((v) => isValid(v));

    const sourceSma = useExternal ? indicators.sma : alignedIndicators.sma;
    const sourceEma = useExternal ? indicators.ema : alignedIndicators.ema;
    // Sempre usa VWAP de sessão/janela alinhado para manter leitura nítida junto ao preço
    const sourceVwap = alignedIndicators.vwap;
    const sourceBb = useExternal ? indicators.bollingerBands : alignedIndicators.bollingerBands;

    return {
      sma: sourceSma.slice(dataWindow.start, dataWindow.end),
      ema: sourceEma.slice(dataWindow.start, dataWindow.end),
      vwap: sourceVwap.slice(dataWindow.start, dataWindow.end),
      bollingerBands: sourceBb.slice(dataWindow.start, dataWindow.end),
    }
  }, [indicators, alignedIndicators, displayData.length, dataWindow])

  const latestIndicatorValues = React.useMemo(() => {
    const lastValid = (arr: (number | null)[]) => {
      for (let i = arr.length - 1; i >= 0; i--) {
        if (isValid(arr[i])) return arr[i] as number;
      }
      return null;
    };
    let lastBb: { upper: number; middle: number; lower: number } | null = null;
    for (let i = alignedIndicators.bollingerBands.length - 1; i >= 0; i--) {
      const b = alignedIndicators.bollingerBands[i];
      if (b && isValid(b.upper) && isValid(b.lower)) {
        lastBb = b;
        break;
      }
    }
    return {
      sma: lastValid(alignedIndicators.sma),
      ema: lastValid(alignedIndicators.ema),
      vwap: lastValid(alignedIndicators.vwap),
      bb: lastBb,
    };
  }, [alignedIndicators]);

  const drawLineIndicator = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      indicatorData: (number | null)[],
      color: string,
      getY: (price: number) => number,
      getX: (index: number) => number
    ) => {
      ctx.beginPath()
      let firstPoint = true
      indicatorData.forEach((val, i) => {
        if (val === null || val === undefined || isNaN(val)) return
        const x = getX(i)
        const y = getY(val)
        if (firstPoint) {
          ctx.moveTo(x, y)
          firstPoint = false
        } else {
          ctx.lineTo(x, y)
        }
      })
      ctx.strokeStyle = color
      ctx.lineWidth = 1.5
      ctx.stroke()
    },
    []
  )

  const drawBollingerBands = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      bbData: ({ upper: number; middle: number; lower: number } | null)[],
      color: string,
      getY: (price: number) => number,
      getX: (index: number) => number
    ) => {
      if (!bbData || bbData.length === 0) return;
      
      ctx.beginPath()
      let firstMiddle = true
      bbData.forEach((d, i) => {
        if (!d || !isValid(d.middle)) return
        const x = getX(i)
        const y = getY(d.middle)
        if (firstMiddle) {
          ctx.moveTo(x, y)
          firstMiddle = false
        } else {
          ctx.lineTo(x, y)
        }
      })
      ctx.strokeStyle = color
      ctx.lineWidth = 1
      ctx.setLineDash([4, 2])
      ctx.stroke()
      ctx.setLineDash([])

      const upperPath = new Path2D()
      const lowerPath = new Path2D()
      let firstUpper = true
      let firstLower = true

      bbData.forEach((d, i) => {
        if (!d || !isValid(d.upper) || !isValid(d.lower)) return
        const x = getX(i)
        if (firstUpper) {
          upperPath.moveTo(x, getY(d.upper))
          firstUpper = false
        } else {
          upperPath.lineTo(x, getY(d.upper))
        }

        if (firstLower) {
          lowerPath.moveTo(x, getY(d.lower))
          firstLower = false
        } else {
          lowerPath.lineTo(x, getY(d.lower))
        }
      })

      ctx.strokeStyle = color
      ctx.lineWidth = 1
      ctx.stroke(upperPath)
      ctx.stroke(lowerPath)

      const fillPath = new Path2D()
      let firstFill = true

      bbData.forEach((d, i) => {
        if (!d || !isValid(d.upper)) return
        const x = getX(i)
        const y = getY(d.upper)
        if (firstFill) {
          fillPath.moveTo(x, y)
          firstFill = false
        } else {
          fillPath.lineTo(x, y)
        }
      })

      for (let i = bbData.length - 1; i >= 0; i--) {
        const d = bbData[i]
        if (!d || !isValid(d.lower)) continue
        const x = getX(i)
        const y = getY(d.lower)
        fillPath.lineTo(x, y)
      }

      fillPath.closePath()
      ctx.fillStyle = colors.bbFill
      ctx.fill(fillPath)
    },
    [colors.bbFill]
  )

  const drawMainChart = useCallback(() => {
    const canvas = mainCanvasRef.current
    const container = containerRef.current
    if (!canvas || !container || visibleData.length === 0) return

    const dpr = window.devicePixelRatio || 1
    const rect = canvas.getBoundingClientRect()
    canvas.width = rect.width * dpr
    canvas.height = rect.height * dpr
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.scale(dpr, dpr)
    const width = rect.width
    const height = rect.height
    const chartHeight = height - PADDING.top - PADDING.bottom

    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = colors.bg
    ctx.fillRect(0, 0, width, height)

    let minPrice = Infinity
    let maxPrice = -Infinity
    
    visibleData.forEach((d, i) => {
      const pricePoints: (number | null)[] = []
      if (isCandle(d)) {
        pricePoints.push(d.low, d.high)
      } else if ('price' in d) {
        pricePoints.push(d.price)
      }

      if (visibleIndicators.sma && slicedIndicators.sma[i]) pricePoints.push(slicedIndicators.sma[i])
      if (visibleIndicators.ema && slicedIndicators.ema[i]) pricePoints.push(slicedIndicators.ema[i])
      if (visibleIndicators.vwap && slicedIndicators.vwap[i]) pricePoints.push(slicedIndicators.vwap[i])
      if (visibleIndicators.bb && slicedIndicators.bollingerBands[i]) {
        pricePoints.push(slicedIndicators.bollingerBands[i]!.upper, slicedIndicators.bollingerBands[i]!.lower)
      }
    
      const validPrices = pricePoints.filter(p => p !== null && !isNaN(p!)) as number[]
      if (validPrices.length > 0) {
        minPrice = Math.min(minPrice, ...validPrices)
        maxPrice = Math.max(maxPrice, ...validPrices)
      }
    });

    if (minPrice === Infinity) {
        // Fallback para evitar travamentos
        minPrice = lastPrice * 0.99;
        maxPrice = lastPrice * 1.01;
    }

    const priceRange = maxPrice - minPrice || 1
    const pricePadding = priceRange * 0.1
    minPrice -= pricePadding
    maxPrice += pricePadding

    const getY = (price: number) =>
      PADDING.top +
      chartHeight -
      ((price - minPrice) / (maxPrice - minPrice)) * chartHeight
      
    const getPriceCoord = (y: number) =>
      maxPrice - ((y - PADDING.top) / chartHeight) * (maxPrice - minPrice);


    const innerLeft = PADDING.left + (chartType === 'Candle' ? 8 : 0)
    const innerRight = width - PADDING.right - (chartType === 'Candle' ? 8 : 0)
    const innerWidth = Math.max(1, innerRight - innerLeft)

    const getX = (index: number) => {
      if (visibleData.length <= 1) return innerLeft + innerWidth / 2
      return innerLeft + (index / (visibleData.length - 1)) * innerWidth
    }

    ctx.strokeStyle = colors.grid
    ctx.lineWidth = 0.5
    ctx.font = '10px monospace'
    ctx.fillStyle = colors.text
    const gridLines = 5
    for (let i = 0; i <= gridLines; i++) {
      const y = PADDING.top + (chartHeight / gridLines) * i
      ctx.beginPath()
      ctx.moveTo(PADDING.left, y)
      ctx.lineTo(width - PADDING.right, y)
      ctx.stroke()
      const price = maxPrice - (i / gridLines) * (maxPrice - minPrice)
      ctx.fillText(price.toFixed(4), width - PADDING.right + 5, y + 3)
    }

    const labelCount = Math.max(2, Math.floor((width - PADDING.left - PADDING.right) / 96))
    const labelInterval = Math.max(
      1,
      Math.floor(visibleData.length / labelCount)
    )
    for (let i = 0; i < visibleData.length; i += labelInterval) {
      const x = getX(i)
      const date = new Date(visibleData[i].epoch * 1000)
      let timeString: string
      if (timePeriod === '1d') {
        timeString = date.toLocaleDateString([], { day: '2-digit', month: '2-digit' })
      } else if (timePeriod === '8h') {
        timeString = `${date.toLocaleDateString([], { day: '2-digit', month: '2-digit' })} ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
      } else {
        timeString = date.toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })
      }
      ctx.fillText(timeString, Math.max(PADDING.left, x - 16), height - PADDING.bottom + 15)
    }

    // Bandas de Bollinger atrás das velas/área para máxima legibilidade
    if (visibleIndicators.bb) {
      drawBollingerBands(
        ctx,
        slicedIndicators.bollingerBands,
        colors.bbLine,
        getY,
        getX
      )
    }

    if (chartType === 'Candle') {
      const spacing = innerWidth / Math.max(1, visibleData.length)
      const candleWidth = Math.max(
        MIN_CANDLE_WIDTH,
        Math.min(MAX_CANDLE_WIDTH, spacing * 0.72)
      )

      visibleData.forEach((d, i) => {
        if (!isCandle(d)) return
        const x = getX(i)
        const openY = getY(d.open)
        const closeY = getY(d.close)
        const highY = getY(d.high)
        const lowY = getY(d.low)

        const isBullish = d.close >= d.open
        const candleColor = isBullish ? colors.bull : colors.bear
        ctx.strokeStyle = candleColor
        ctx.fillStyle = candleColor

        ctx.lineWidth = Math.max(1, Math.min(1.5, candleWidth * 0.16))
        ctx.beginPath()
        ctx.moveTo(x, highY)
        ctx.lineTo(x, lowY)
        ctx.stroke()

        const bodyHeight = Math.max(1.5, Math.abs(openY - closeY))
        ctx.fillRect(
          x - candleWidth / 2,
          Math.min(openY, closeY),
          candleWidth,
          bodyHeight
        )
      })
    } else {
      ctx.beginPath()
      let firstPoint = true
      let firstX = getX(0)
      let lastX = getX(visibleData.length - 1)
      visibleData.forEach((d, i) => {
        const price = getDisplayPrice(d);
        if (price > 0) {
            const x = getX(i)
            const y = getY(price)
            if (firstPoint) {
              ctx.moveTo(x, y)
              firstX = x
              firstPoint = false
            } else {
              ctx.lineTo(x, y)
            }
            lastX = x
        }
      })
      ctx.strokeStyle = colors.line
      ctx.lineWidth = 2
      ctx.stroke()

      if (!firstPoint) {
        const gradient = ctx.createLinearGradient(
          0,
          PADDING.top,
          0,
          height - PADDING.bottom
        )
        gradient.addColorStop(0, colors.areaTop)
        gradient.addColorStop(1, colors.areaBottom)
        ctx.fillStyle = gradient
        ctx.lineTo(lastX, height - PADDING.bottom)
        ctx.lineTo(firstX, height - PADDING.bottom)
        ctx.closePath()
        ctx.fill()
      }
    }

    if (visibleIndicators.sma)
      drawLineIndicator(ctx, slicedIndicators.sma, colors.sma, getY, getX)
    if (visibleIndicators.ema)
      drawLineIndicator(ctx, slicedIndicators.ema, colors.ema, getY, getX)
    if (visibleIndicators.vwap)
      drawLineIndicator(ctx, slicedIndicators.vwap, colors.vwap, getY, getX)

    // Linha tracejada do preço atual + etiqueta no eixo Y
    if (lastPrice > 0 && Number.isFinite(lastPrice)) {
      const liveY = getY(lastPrice)
      if (liveY >= PADDING.top && liveY <= height - PADDING.bottom) {
        const tagColor = isPositive ? colors.bull : colors.bear
        ctx.save()
        ctx.beginPath()
        ctx.setLineDash([4, 4])
        ctx.strokeStyle = tagColor
        ctx.lineWidth = 1
        ctx.globalAlpha = 0.7
        ctx.moveTo(PADDING.left, liveY)
        ctx.lineTo(width - PADDING.right, liveY)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.globalAlpha = 1
        ctx.fillStyle = tagColor
        ctx.fillRect(width - PADDING.right, liveY - 9, Y_AXIS_WIDTH - 2, 18)
        ctx.fillStyle = '#FFFFFF'
        ctx.font = 'bold 10px monospace'
        ctx.fillText(lastPrice.toFixed(4), width - PADDING.right + 5, liveY + 3.5)
        ctx.restore()
      }
    }

    const annotationToleranceSec = Math.max(600, getGranularitySeconds(timePeriod) * 1.5);
    tradeAnnotations.forEach(ann => {
    if (ann.symbol !== activeSymbol) return;

    let entryDataIndex = -1;
    let minEntryDiff = Infinity;
    
    visibleData.forEach((d, i) => {
        const diff = Math.abs(d.epoch - ann.entryTime);
        if (diff < minEntryDiff) {
            minEntryDiff = diff;
            entryDataIndex = i;
        }
    });

    if (entryDataIndex === -1 || minEntryDiff > annotationToleranceSec) return;

    const entryX = getX(entryDataIndex);
    const entryY = getY(ann.entryPrice);
    
    const isMultiplier = ann.contractType === 'multiplier';

    let annColor: string;
    if (ann.status === 'won') {
        annColor = colors.bull;
    } else if (ann.status === 'lost') {
        annColor = colors.bear;
    } else {
        annColor = ann.direction === 'rise' ? '#3b82f6' : '#f97316';
    }
    
    ctx.save();
    
    if (isMultiplier) {
        // Draw diamond for multiplier
        ctx.beginPath();
        ctx.moveTo(entryX, entryY - 10);
        ctx.lineTo(entryX + 10, entryY);
        ctx.lineTo(entryX, entryY + 10);
        ctx.lineTo(entryX - 10, entryY);
        ctx.closePath();
        ctx.fillStyle = colors.bg;
        ctx.fill();
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 3;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(entryX, entryY - 8);
        ctx.lineTo(entryX + 8, entryY);
        ctx.lineTo(entryX, entryY + 8);
        ctx.lineTo(entryX - 8, entryY);
        ctx.closePath();
        ctx.fillStyle = annColor;
        ctx.fill();
    } else {
        // Draw circle (original logic for options)
        ctx.beginPath();
        ctx.arc(entryX, entryY, 10, 0, 2 * Math.PI);
        ctx.fillStyle = colors.bg;
        ctx.fill();
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(entryX, entryY, 8, 0, 2 * Math.PI);
        ctx.fillStyle = annColor;
        ctx.fill();
    }
    
    // Draw arrow (common for both)
    ctx.strokeStyle = 'white';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    if (ann.direction === 'rise') {
        ctx.moveTo(entryX - 4, entryY + 2);
        ctx.lineTo(entryX, entryY - 3);
        ctx.lineTo(entryX + 4, entryY + 2);
    } else {
        ctx.moveTo(entryX - 4, entryY - 2);
        ctx.lineTo(entryX, entryY + 3);
        ctx.lineTo(entryX + 4, entryY - 2);
    }
    ctx.stroke();
    
    const stakeText = `$${ann.stake.toFixed(2)}`;
    ctx.font = 'bold 11px Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const stakeTextMetrics = ctx.measureText(stakeText);
    const stakeTextWidth = stakeTextMetrics.width;
    const stakePadding = 4;
    const stakeLabelX = entryX;
    const stakeLabelY = entryY - 22;
    ctx.fillStyle = `${colors.priceBg}E6`;
    ctx.beginPath();
    ctx.roundRect(
        stakeLabelX - stakeTextWidth / 2 - stakePadding,
        stakeLabelY - 10,
        stakeTextWidth + stakePadding * 2,
        18,
        3
    );
    ctx.fill();
    ctx.strokeStyle = annColor;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = colors.text;
    ctx.fillText(stakeText, stakeLabelX, stakeLabelY);
    
    ctx.restore();

    if (ann.exitTime && ann.exitPrice) {
        let exitDataIndex = -1;
        let minExitDiff = Infinity;
        visibleData.forEach((d, i) => {
            const diff = Math.abs(d.epoch - ann.exitTime!);
            if (diff < minExitDiff) {
                minExitDiff = diff;
                exitDataIndex = i;
            }
        });

        if (exitDataIndex !== -1 && minExitDiff <= 600) {
            const exitX = getX(exitDataIndex);
            const exitY = getY(ann.exitPrice);

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(entryX, entryY);
            ctx.lineTo(exitX, exitY);
            ctx.strokeStyle = annColor;
            ctx.lineWidth = 2.5;
            ctx.setLineDash([8, 5]);
            ctx.globalAlpha = 0.75;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
            
            ctx.save();
            ctx.translate(exitX, exitY);

            const poleHeight = 40;
            const flagWidth = 35;
            const flagHeight = 20;
            ctx.shadowColor = 'rgba(0, 0, 0, 0.3)';
            ctx.shadowBlur = 4;
            ctx.shadowOffsetX = 2;
            ctx.shadowOffsetY = 2;
            ctx.strokeStyle = annColor;
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(0, -poleHeight);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(0, -poleHeight);
            ctx.quadraticCurveTo(flagWidth * 0.5, -poleHeight + 3, flagWidth, -poleHeight + flagHeight * 0.5);
            ctx.quadraticCurveTo(flagWidth * 0.5, -poleHeight + flagHeight - 3, 0, -poleHeight + flagHeight);
            ctx.closePath();
            ctx.fillStyle = annColor;
            ctx.fill();
            ctx.strokeStyle = 'white';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.shadowColor = 'transparent';
            ctx.fillStyle = 'white';
            ctx.font = 'bold 16px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const statusSymbol = ann.status === 'won' ? '✓' : '✗';
            ctx.fillText(statusSymbol, flagWidth * 0.5, -poleHeight + flagHeight * 0.5);
            
            if (ann.profit !== undefined) {
                const profitVal = Number(ann.profit) || 0;
                const profitText = `${profitVal >= 0 ? '+' : ''}$${Math.abs(profitVal).toFixed(2)}`;
                ctx.font = 'bold 13px Arial';
                ctx.textAlign = 'left';
                const textMetrics = ctx.measureText(profitText);
                const textWidth = textMetrics.width;
                const padding = 6;
                const labelX = flagWidth + 8;
                const labelY = -poleHeight + flagHeight * 0.5;
                ctx.shadowColor = 'rgba(0, 0, 0, 0.2)';
                ctx.shadowBlur = 3;
                ctx.shadowOffsetX = 1;
                ctx.shadowOffsetY = 1;
                ctx.fillStyle = colors.bg;
                ctx.beginPath();
                ctx.roundRect(labelX - padding, labelY - 10, textWidth + padding * 2, 20, 4);
                ctx.fill();
                ctx.shadowColor = 'transparent';
                ctx.strokeStyle = annColor;
                ctx.lineWidth = 2;
                ctx.stroke();
                ctx.fillStyle = annColor;
                ctx.fillText(profitText, labelX, labelY);
            }
            
            ctx.restore();
        }
    } else {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(entryX, entryY);
        ctx.lineTo(width - PADDING.right - 60, entryY);
        ctx.strokeStyle = annColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.globalAlpha = 0.5;
        ctx.stroke();
        ctx.setLineDash([]);
        const labelText = ann.direction === 'rise' ? 'CALL ATIVA' : 'PUT ATIVA';
        ctx.font = 'bold 11px Arial';
        const labelWidth = ctx.measureText(labelText).width;
        const labelX = width - PADDING.right - labelWidth - 15;
        const labelY = entryY;
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = colors.bg;
        ctx.beginPath();
        ctx.roundRect(labelX - 4, labelY - 10, labelWidth + 8, 18, 3);
        ctx.fill();
        ctx.strokeStyle = annColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.fillStyle = annColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(labelText, labelX, labelY);
        ctx.globalAlpha = 0.3;
        ctx.beginPath();
        ctx.arc(entryX, entryY, 12, 0, 2 * Math.PI);
        ctx.strokeStyle = annColor;
        ctx.lineWidth = 2;
        ctx.stroke();
        
        ctx.restore();
    }
});

    
    if (mousePosition) {
        const { x, y } = mousePosition;
        ctx.strokeStyle = colors.crosshair;
        ctx.lineWidth = 0.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, PADDING.top);
        ctx.lineTo(x, height - PADDING.bottom);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(PADDING.left, y);
        ctx.lineTo(width - PADDING.right, y);
        ctx.stroke();
        ctx.setLineDash([]);
        const price = getPriceCoord(y);
        ctx.fillStyle = colors.priceBg;
        ctx.fillRect(width - PADDING.right, y - 10, Y_AXIS_WIDTH, 20);
        ctx.fillStyle = colors.text;
        ctx.fillText(price.toFixed(4), width - PADDING.right + 5, y + 4);
        const percentX = (x - innerLeft) / innerWidth;
        const dataIndex = Math.max(0, Math.min(visibleData.length - 1, Math.round(percentX * (visibleData.length - 1))));
        
        if (dataIndex >= 0 && dataIndex < visibleData.length) {
            const dataPoint = visibleData[dataIndex];
            const date = new Date(dataPoint.epoch * 1000);
            const timeString = date.toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });

            const textWidth = ctx.measureText(timeString).width;
            ctx.fillStyle = colors.priceBg;
            ctx.fillRect(x - textWidth / 2 - 5, height - PADDING.bottom, textWidth + 10, 20);
            ctx.fillStyle = colors.text;
            ctx.fillText(timeString, x - textWidth / 2, height - PADDING.bottom + 14);

            if (isCandle(dataPoint)) {
                let tooltipX = x + 15;
                let tooltipY = y + 15;
                const tooltipWidth = 158;
                const tooltipHeight = 98;

                if (tooltipX + tooltipWidth > width - PADDING.right) tooltipX = x - tooltipWidth - 15;
                if (tooltipY + tooltipHeight > height - PADDING.bottom) tooltipY = y - tooltipHeight - 15;

                ctx.fillStyle = `${colors.priceBg}F0`;
                ctx.strokeStyle = colors.grid;
                ctx.lineWidth = 1;
                ctx.fillRect(tooltipX, tooltipY, tooltipWidth, tooltipHeight);
                ctx.strokeRect(tooltipX, tooltipY, tooltipWidth, tooltipHeight);

                ctx.fillStyle = colors.text;
                ctx.font = 'bold 10px monospace';
                ctx.fillText(new Date(dataPoint.epoch * 1000).toLocaleString(), tooltipX + 6, tooltipY + 15);
                
                ctx.font = '11px monospace';
                const ohlc = [
                    `O: ${dataPoint.open.toFixed(4)}`,
                    `H: ${dataPoint.high.toFixed(4)}`,
                    `L: ${dataPoint.low.toFixed(4)}`,
                    `C: ${dataPoint.close.toFixed(4)}`,
                ];
                ohlc.forEach((text, i) => {
                    ctx.fillText(text, tooltipX + 6, tooltipY + 32 + i * 15);
                });
            }
        }
    }

  }, [
    visibleData,
    colors,
    chartType,
    timePeriod,
    tradeAnnotations,
    activeSymbol,
    drawLineIndicator,
    drawBollingerBands,
    slicedIndicators,
    visibleIndicators,
    mousePosition,
    lastPrice,
    isPositive
  ])

  const drawBrushChart = useCallback(() => {
    const canvas = brushCanvasRef.current
    if (!canvas || displayData.length === 0) return

    const dpr = window.devicePixelRatio || 1
    const rect = canvas.getBoundingClientRect()
    canvas.width = rect.width * dpr
    canvas.height = rect.height * dpr
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.scale(dpr, dpr)
    const width = rect.width
    const height = rect.height

    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = colors.bg
    ctx.fillRect(0, 0, width, height)

    let minPrice = Infinity
    let maxPrice = -Infinity
    displayData.forEach(d => {
      const price = getDisplayPrice(d);
      if (price > 0) {
        minPrice = Math.min(minPrice, price)
        maxPrice = Math.max(maxPrice, price)
      }
    })

    const priceRange = maxPrice - minPrice || 1
    const getY = (price: number) =>
      height - ((price - minPrice) / priceRange) * height
    const getX = (index: number) =>
      displayData.length <= 1 ? width / 2 : (index / (displayData.length - 1)) * width

    ctx.beginPath()
    displayData.forEach((d, i) => {
        const price = getDisplayPrice(d);
        if (price > 0) {
            const x = getX(i);
            const y = getY(price);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
    });
    ctx.strokeStyle = colors.line
    ctx.lineWidth = 1
    ctx.stroke()

    const brushMinX = width * brushWindow.min
    const brushMaxX = width * brushWindow.max

    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)'
    ctx.fillRect(0, 0, brushMinX, height)
    ctx.fillRect(brushMaxX, 0, width - brushMaxX, height)

    ctx.fillStyle = 'rgba(100, 150, 250, 0.1)'
    ctx.fillRect(brushMinX, 0, brushMaxX - brushMinX, height)

    ctx.strokeStyle = colors.line
    ctx.lineWidth = 2
    ctx.strokeRect(brushMinX, 0, brushMaxX - brushMinX, height)

    const handleWidth = 8
    ctx.fillStyle = colors.line
    ctx.fillRect(brushMinX - handleWidth / 2, height / 2 - 15, handleWidth, 30)
    ctx.fillRect(brushMaxX - handleWidth / 2, height / 2 - 15, handleWidth, 30)
  }, [displayData, colors, brushWindow])

  useEffect(() => {
    const handleResize = () => {
      drawMainChart()
      drawBrushChart()
    }
    window.addEventListener('resize', handleResize)
    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      resizeObserver = new ResizeObserver(() => {
        handleResize()
      })
      resizeObserver.observe(containerRef.current)
    }
    drawMainChart()
    drawBrushChart()
    return () => {
      window.removeEventListener('resize', handleResize)
      resizeObserver?.disconnect()
    }
  }, [drawMainChart, drawBrushChart])

  const throttleTimeoutRef = React.useRef<NodeJS.Timeout>();

  const handleBrushMouseDown = useCallback((e: React.MouseEvent) => {
    const canvas = brushCanvasRef.current;
    if (!canvas) return;
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const pos = x / rect.width
    const handleMargin = 10 / rect.width

    brushRef.current.isBrushing = true;
    brushRef.current.startX = pos;

    if (Math.abs(pos - brushWindow.min) < handleMargin) {
      brushRef.current.target = 'min'
    } else if (Math.abs(pos - brushWindow.max) < handleMargin) {
      brushRef.current.target = 'max'
    } else if (pos > brushWindow.min && pos < brushWindow.max) {
      brushRef.current.target = 'body'
      canvas.style.cursor = 'grabbing';
    } else {
      brushRef.current.target = ''
    }
  }, [brushWindow.min, brushWindow.max]);

  const handleBrushMouseMove = useCallback((e: React.MouseEvent) => {
    const canvas = brushCanvasRef.current;
    if (!canvas) return;

    if (!brushRef.current.isBrushing) {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const pos = x / rect.width;
      const handleMargin = 10 / rect.width;
      if (Math.abs(pos - brushWindow.min) < handleMargin || Math.abs(pos - brushWindow.max) < handleMargin) {
        canvas.style.cursor = 'ew-resize';
      } else if (pos > brushWindow.min && pos < brushWindow.max) {
        canvas.style.cursor = 'grab';
      } else {
        canvas.style.cursor = 'default';
      }
      return;
    }
    
    if (throttleTimeoutRef.current) return;
    
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const pos = Math.max(0, Math.min(1, x / rect.width))
    const delta = pos - brushRef.current.startX

    throttleTimeoutRef.current = setTimeout(() => {
      setBrushWindow(prev => {
        let newMin = prev.min
        let newMax = prev.max

        if (brushRef.current.target === 'body') {
          const width = newMax - newMin
          newMin = Math.max(0, prev.min + delta)
          newMax = Math.min(1, newMin + width)
          if (newMax === 1) {
            newMin = 1 - width
          }
        } else if (brushRef.current.target === 'min') {
          newMin = Math.min(Math.max(0, pos), newMax - 0.01)
        } else if (brushRef.current.target === 'max') {
          newMax = Math.max(Math.min(1, pos), newMin + 0.01)
        }
        
        if (newMin !== prev.min || newMax !== prev.max) {
          return { min: newMin, max: newMax }
        }
        return prev;
      });
      brushRef.current.startX = pos;
      throttleTimeoutRef.current = undefined;
    }, 16);

  }, [brushWindow.min, brushWindow.max]);

  const handleBrushMouseUp = useCallback(() => {
    const canvas = brushCanvasRef.current;
    if (canvas) canvas.style.cursor = 'grab';
    brushRef.current.isBrushing = false;
    brushRef.current.target = ''
  }, []);
  
  const handleBrushMouseLeave = useCallback(() => {
    const canvas = brushCanvasRef.current;
    if (canvas && !brushRef.current.isBrushing) {
      canvas.style.cursor = 'default';
    }
  }, []);

  const handleChartMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    if (x >= PADDING.left && x <= rect.width - PADDING.right && y >= PADDING.top && y <= rect.height - PADDING.bottom) {
        setMousePosition({ x, y });
    } else {
        setMousePosition(null);
    }
  };

  const handleChartTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = mainCanvasRef.current;
    const touch = e.touches[0];
    if (!canvas || !touch) return;
    const rect = canvas.getBoundingClientRect();
    const x = touch.clientX - rect.left;
    const y = touch.clientY - rect.top;
    if (x >= PADDING.left && x <= rect.width - PADDING.right && y >= PADDING.top && y <= rect.height - PADDING.bottom) {
      setMousePosition({ x, y });
    } else {
      setMousePosition(null);
    }
  };

  const handleChartMouseLeave = () => {
    setMousePosition(null);
  };


  return (
    <div 
        className="w-full rounded-xl p-2.5 sm:p-4 relative flex flex-col sm:aspect-video min-h-[300px] sm:min-h-[400px]"
        style={{ backgroundColor: colors.bg }}
        ref={containerRef}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
          <h2 className="text-base sm:text-xl font-bold truncate" style={{ color: colors.text }}>
            {activeSymbol}
          </h2>
           <div
            className="flex items-center gap-1.5 sm:gap-2"
            style={{ color: isPositive ? colors.bull : colors.bear }}
          >
            <span className="font-semibold text-sm sm:text-lg tabular-nums">
              {lastPrice > 0 ? lastPrice.toFixed(4) : '...'}
            </span>
            <div className="text-[11px] sm:text-xs font-mono flex items-center">
              {isPositive ? (
                <TrendingUp size={14} />
              ) : (
                <TrendingDown size={14} />
              )}
              <span>
                {change.toFixed(4)} ({changePercent.toFixed(2)}%)
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-9 gap-1.5 px-2.5 sm:px-3 text-xs">
                <Settings size={14} /> Indicadores
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuLabel>Médias Móveis & Preço Justo</DropdownMenuLabel>
              <DropdownMenuCheckboxItem
                checked={visibleIndicators.sma}
                onCheckedChange={() =>
                  setVisibleIndicators(p => ({ ...p, sma: !p.sma }))
                }
              >
                <span className="inline-block h-2 w-2 rounded-full mr-2 shrink-0" style={{ backgroundColor: colors.sma }} />
                SMA ({alignedIndicators.smaPeriod})
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={visibleIndicators.ema}
                onCheckedChange={() =>
                  setVisibleIndicators(p => ({ ...p, ema: !p.ema }))
                }
              >
                <span className="inline-block h-2 w-2 rounded-full mr-2 shrink-0" style={{ backgroundColor: colors.ema }} />
                EMA ({alignedIndicators.emaPeriod})
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={visibleIndicators.vwap}
                onCheckedChange={() =>
                  setVisibleIndicators(p => ({ ...p, vwap: !p.vwap }))
                }
              >
                <span className="inline-block h-2 w-2 rounded-full mr-2 shrink-0" style={{ backgroundColor: colors.vwap }} />
                VWAP (Sessão)
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>Volatilidade</DropdownMenuLabel>
              <DropdownMenuCheckboxItem
                checked={visibleIndicators.bb}
                onCheckedChange={() =>
                  setVisibleIndicators(p => ({ ...p, bb: !p.bb }))
                }
              >
                <span className="inline-block h-2 w-2 rounded-full mr-2 shrink-0" style={{ backgroundColor: colors.bbLine }} />
                Bandas de Bollinger ({alignedIndicators.bbPeriod}, 2σ)
              </DropdownMenuCheckboxItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <ToggleGroup
            type="single"
            value={chartType}
            onValueChange={(value: ChartType) => value && setChartType(value)}
            aria-label="Tipo de Gráfico"
          >
            <ToggleGroupItem value="Area" aria-label="Gráfico de Área" title="Gráfico de Área">
              <AreaChart size={16} />
            </ToggleGroupItem>
            <ToggleGroupItem value="Candle" aria-label="Gráfico de Velas" title="Gráfico de Velas">
              <CandlestickChart size={16} />
            </ToggleGroupItem>
          </ToggleGroup>

          <Popover open={timePopoverOpen} onOpenChange={setTimePopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                className="h-9 min-w-[74px] px-2.5 text-xs font-mono font-semibold flex items-center gap-1.5"
              >
                <Clock size={14} />
                {timePeriod ? timePeriod.toUpperCase() : '...'}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-1.5" align="end">
              <div className="grid grid-cols-5 gap-1">
                {timePeriods.map(period => (
                  <Button
                    key={period}
                    variant={timePeriod === period ? 'default' : 'ghost'}
                    size="sm"
                    className="w-full text-xs font-mono"
                    onClick={() => {
                      setTimePeriod(period)
                      setTimePopoverOpen(false)
                    }}
                  >
                    {period.toUpperCase()}
                  </Button>
                ))}
              </div>
            </PopoverContent>
          </Popover>

          <Button
            variant="outline"
            size="icon"
            className="h-9 w-9"
            onClick={() =>
              setChartTheme(chartTheme === 'dark' ? 'light' : 'dark')
            }
          >
            {chartTheme === 'dark' ? (
              <Sun size={16} />
            ) : (
              <Moon size={16} />
            )}
          </Button>
        </div>
      </div>

      {/* Faixa de leitura ao vivo dos indicadores ativos (clique para alternar rapidamente) */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-1.5 text-[11px] font-mono tabular-nums">
        <span className="opacity-70" style={{ color: colors.text }}>
          {chartType === 'Candle' ? 'Velas' : 'Área'} · {timePeriod.toUpperCase()} ({visibleData.length}/{displayData.length})
        </span>
        <button
          type="button"
          onClick={() => setVisibleIndicators(p => ({ ...p, sma: !p.sma }))}
          className={cn('inline-flex items-center gap-1 transition-opacity', !visibleIndicators.sma && 'opacity-35 line-through')}
          style={{ color: colors.sma }}
        >
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.sma }} />
          SMA({alignedIndicators.smaPeriod}) {latestIndicatorValues.sma !== null ? latestIndicatorValues.sma.toFixed(4) : '—'}
        </button>
        <button
          type="button"
          onClick={() => setVisibleIndicators(p => ({ ...p, ema: !p.ema }))}
          className={cn('inline-flex items-center gap-1 transition-opacity', !visibleIndicators.ema && 'opacity-35 line-through')}
          style={{ color: colors.ema }}
        >
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.ema }} />
          EMA({alignedIndicators.emaPeriod}) {latestIndicatorValues.ema !== null ? latestIndicatorValues.ema.toFixed(4) : '—'}
        </button>
        <button
          type="button"
          onClick={() => setVisibleIndicators(p => ({ ...p, vwap: !p.vwap }))}
          className={cn('inline-flex items-center gap-1 transition-opacity', !visibleIndicators.vwap && 'opacity-35 line-through')}
          style={{ color: colors.vwap }}
        >
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.vwap }} />
          VWAP {latestIndicatorValues.vwap !== null ? latestIndicatorValues.vwap.toFixed(4) : '—'}
        </button>
        <button
          type="button"
          onClick={() => setVisibleIndicators(p => ({ ...p, bb: !p.bb }))}
          className={cn('inline-flex items-center gap-1 transition-opacity', !visibleIndicators.bb && 'opacity-35 line-through')}
          style={{ color: colors.bbLine }}
        >
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: colors.bbLine }} />
          BB {latestIndicatorValues.bb ? `${latestIndicatorValues.bb.lower.toFixed(2)}–${latestIndicatorValues.bb.upper.toFixed(2)}` : '—'}
        </button>
      </div>

      <div
        className="w-full flex-1 min-h-[220px] relative"
        onMouseLeave={handleChartMouseLeave}
      >
        <TradeLegend 
            annotations={tradeAnnotations}
            operations={operations}
            liveContracts={liveContracts}
            onManualScalpSell={onManualScalpSell}
            lastPrice={lastPrice}
            currentSymbol={activeSymbol}
            bgColor={colors.bg}
            textColor={colors.text}
            lineColor={colors.line}
            bullColor={colors.bull}
            bearColor={colors.bear}
        />
        {isChartLoading && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/30 backdrop-blur-sm z-10">
            <Loader2 className="h-8 w-8 animate-spin text-white" />
          </div>
        )}
        {chartError && !isChartLoading && (
          <div className="absolute inset-0 flex items-center justify-center bg-red-900/50 z-10 text-white p-4 text-center">
            {chartError}
          </div>
        )}
        <canvas
          ref={mainCanvasRef}
          className="w-full h-full touch-pan-y"
          onMouseMove={handleChartMouseMove}
          onTouchMove={handleChartTouchMove}
          onTouchEnd={handleChartMouseLeave}
        />
      </div>
      <div className="w-full h-10 mt-2">
        <canvas
          ref={brushCanvasRef}
          className="w-full h-full"
          onMouseDown={handleBrushMouseDown}
          onMouseMove={handleBrushMouseMove}
          onMouseUp={handleBrushMouseUp}
          onMouseLeave={handleBrushMouseLeave}
        />
      </div>
    </div>
  )
}

function isValid(n: any): n is number {
    return typeof n === 'number' && !isNaN(n) && Number.isFinite(n);
}
