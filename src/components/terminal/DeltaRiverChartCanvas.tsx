import { useEffect, useMemo, useRef, useState } from 'react';
import { Link2, Unlink2 } from 'lucide-react';
import type {
  FeedStatus,
  FootprintCandle,
  LargeTradeEvent,
  OrderBookSnapshot,
  PaperTradeRecord,
  VolumeProfileSummary,
} from '../../types/trading.ts';
import type {
  ChartDrawingObject,
  ChartPaneConfig,
  ChartTimeLabelMode,
  DrawingToolType,
  IndicatorCategoryKey,
  IndicatorConfigItem,
} from '../../types/terminal.ts';
import {
  analyzeLocalRange,
  computeAtrSeries,
  computeBarExtremes,
  detectExhaustionZones,
  detectOscillatorDivergences,
} from '../../engine/advancedOrderFlowAnalytics.ts';
import { analyzeFootprintImbalances, computeDeltaAnalytics } from '../../engine/orderFlowMath.ts';
import {
  computeBollingerSeries,
  computeOscillatorSeries,
  computeSessionVwapSeries,
  detectImpulseFvgZones,
  detectZigZagPivots,
  formatClusterCellForMode,
} from '../../engine/terminalOverlays.ts';

interface DeltaRiverChartCanvasProps {
  pane: ChartPaneConfig;
  isActivePane: boolean;
  candles: FootprintCandle[];
  feedStatus: FeedStatus;
  volumeProfile: VolumeProfileSummary | null;
  orderBook: OrderBookSnapshot | null;
  orderBookHistory: OrderBookSnapshot[];
  largeTrades: LargeTradeEvent[];
  paperTrades?: PaperTradeRecord[];
  indicators: Record<IndicatorCategoryKey, IndicatorConfigItem>;
  activeTool: DrawingToolType;
  drawings: ChartDrawingObject[];
  sharedCrosshair: { timeMs: number; price: number } | null;
  syncCrosshair: boolean;
  syncScroll: boolean;
  syncZoom?: boolean;
  shareDrawings?: boolean;
  showSessionMarkers?: boolean;
  timeLabelMode?: ChartTimeLabelMode;
  profileBarWidthScale?: number;
  sharedBarsCount?: number;
  onBarsCountChange?: (bars: number) => void;
  sharedScrollRightOffset: number;
  onSelectPane: (paneId: string) => void;
  onToggleLink: (paneId: string) => void;
  onCrosshairMove: (pos: { timeMs: number; price: number } | null) => void;
  onScrollOffsetChange: (offset: number) => void;
  onAddDrawing: (drawing: Omit<ChartDrawingObject, 'id' | 'createdAtMs'>) => void;
  onClearPaneDrawings?: (paneId: string) => void;
  onToggleSessionMarkers?: () => void;
  onCycleTimeLabelMode?: () => void;
  onSelectTool?: (tool: DrawingToolType) => void;
  onVpRangeDrawn?: (startTimeMs: number, endTimeMs: number) => void;
  onToolComplete: () => void;
  onConnectLive?: () => void;
}

function formatChartTimeLabel(timeMs: number, mode: ChartTimeLabelMode): string {
  const d = new Date(timeMs);
  if (mode === 'BDT') {
    const bdt = new Date(timeMs + 6 * 3_600_000);
    return bdt.toISOString().slice(11, 16);
  }
  if (mode === 'LOCAL') {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return d.toISOString().slice(11, 16);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(148, 163, 184, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
}

export function DeltaRiverChartCanvas({
  pane,
  isActivePane,
  candles,
  feedStatus,
  volumeProfile,
  orderBook,
  orderBookHistory,
  largeTrades,
  paperTrades = [],
  indicators,
  activeTool,
  drawings,
  sharedCrosshair,
  syncCrosshair,
  syncScroll,
  syncZoom = true,
  shareDrawings = true,
  showSessionMarkers = true,
  timeLabelMode = 'UTC',
  profileBarWidthScale = 1,
  sharedBarsCount,
  onBarsCountChange,
  sharedScrollRightOffset,
  onSelectPane,
  onToggleLink,
  onCrosshairMove,
  onScrollOffsetChange,
  onAddDrawing,
  onClearPaneDrawings,
  onToggleSessionMarkers,
  onCycleTimeLabelMode,
  onSelectTool,
  onVpRangeDrawn,
  onToolComplete,
  onConnectLive,
}: DeltaRiverChartCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [barsCount, setBarsCount] = useState<number>(
    pane.clusterSettings.clusterWidth === 'WIDE' ? 8 : pane.clusterSettings.clusterWidth === 'NARROW' ? 18 : 12
  );
  const [containerWidth, setContainerWidth] = useState<number>(960);
  const [localScrollOffset, setLocalScrollOffset] = useState<number>(0);
  const [localMouse, setLocalMouse] = useState<{ x: number; y: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; price: number; timeMs: number } | null>(null);
  const [jumpDateInput, setJumpDateInput] = useState<string>('');
  const [pendingTextNote, setPendingTextNote] = useState<{
    x: number;
    y: number;
    timeMs: number;
    price: number;
    value: string;
  } | null>(null);
  const [dragState, setDragState] = useState<
    | { kind: 'PAN'; startX: number; initialOffset: number }
    | { kind: 'DRAW'; t1Ms: number; p1: number; t2Ms: number; p2: number }
    | null
  >(null);

  useEffect(() => {
    const presetBars =
      pane.clusterSettings.clusterWidth === 'WIDE'
        ? 8
        : pane.clusterSettings.clusterWidth === 'NARROW'
          ? 18
          : 12;
    setBarsCount(presetBars);
  }, [pane.clusterSettings.clusterWidth]);

  const effectiveBarsCount = pane.linked && syncZoom && sharedBarsCount ? sharedBarsCount : barsCount;
  const applyBarsCount = (next: number) => {
    const clamped = Math.max(4, Math.min(48, Math.round(next)));
    setBarsCount(clamped);
    if (pane.linked && syncZoom && onBarsCountChange) {
      onBarsCountChange(clamped);
    }
  };

  const responsiveBarsCount =
    containerWidth < 460
      ? Math.min(effectiveBarsCount, 6)
      : containerWidth < 768
        ? Math.min(effectiveBarsCount, 9)
        : effectiveBarsCount;

  const effectiveScrollOffset = pane.linked && syncScroll ? sharedScrollRightOffset : localScrollOffset;

  const setScroll = (next: number) => {
    const clamped = Math.max(0, Math.min(Math.max(0, candles.length - 3), Math.round(next)));
    setLocalScrollOffset(clamped);
    if (pane.linked && syncScroll) {
      onScrollOffsetChange(clamped);
    }
  };

  const visibleStartIdx = Math.max(0, candles.length - responsiveBarsCount - effectiveScrollOffset);
  const visibleEndIdx = Math.max(visibleStartIdx, candles.length - effectiveScrollOffset);
  const visibleCandles = useMemo(
    () => candles.slice(visibleStartIdx, visibleEndIdx),
    [candles, visibleStartIdx, visibleEndIdx]
  );

  const enabledSubcharts = useMemo(() => {
    const order: IndicatorCategoryKey[] = ['VOLUME', 'DELTA', 'CUMULATIVE_DELTA', 'MACD', 'RSI', 'CCI', 'STOCHASTIC', 'ATR'];
    return order.filter((k) => indicators[k]?.enabled && indicators[k]?.placement === 'SUBCHART');
  }, [indicators]);

  const overlays = useMemo(() => {
    const vwap = computeSessionVwapSeries(candles);
    const bb = computeBollingerSeries(
      candles,
      Number(indicators.BOLLINGER_BANDS?.params.period ?? 20),
      Number(indicators.BOLLINGER_BANDS?.params.stdDev ?? 2)
    );
    const zigzag = detectZigZagPivots(candles, Number(indicators.ZIGZAG?.params.reversalPct ?? 0.25));
    const fvg = detectImpulseFvgZones(candles, Number(indicators.IMPULSE_LEVEL?.params.minGapPct ?? 0.04));
    const imbalances = analyzeFootprintImbalances(
      candles,
      Number(indicators.CLUSTER?.params.imbalanceRatio ?? 3.0),
      Number(indicators.CLUSTER?.params.stackedMin ?? 3),
      1
    );
    const deltaSummary = computeDeltaAnalytics(
      candles,
      Number(indicators.CUMULATIVE_DELTA?.params.rollingWindow ?? 10),
      1.5
    );
    const oscillators = computeOscillatorSeries(candles);
    const atr = computeAtrSeries(candles, Number(indicators.ATR?.params.period ?? 14));
    const divergences = {
      MACD: detectOscillatorDivergences(candles, oscillators.macd.map((m) => m.hist), 'MACD'),
      RSI: detectOscillatorDivergences(candles, oscillators.rsi, 'RSI'),
      CCI: detectOscillatorDivergences(candles, oscillators.cci, 'CCI'),
      STOCHASTIC: detectOscillatorDivergences(candles, oscillators.stoch.map((s) => s?.k ?? null), 'STOCHASTIC'),
    };
    const exhaustions = detectExhaustionZones(candles);
    const barExtremes = computeBarExtremes(visibleCandles);
    return { vwap, bb, zigzag, fvg, imbalances, deltaSummary, oscillators, atr, divergences, exhaustions, barExtremes };
  }, [candles, visibleCandles, indicators]);

  // Helper coordinate transforms stored in ref for event handlers
  const coordsRef = useRef<{
    width: number;
    height: number;
    plotW: number;
    mainH: number;
    subchartH: number;
    activeSubcharts: IndicatorCategoryKey[];
    minP: number;
    maxP: number;
    startX: number;
    colW: number;
  }>({ width: 800, height: 420, plotW: 720, mainH: 300, subchartH: 0, activeSubcharts: [], minP: 0, maxP: 100, startX: 0, colW: 60 });

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || visibleCandles.length === 0) return;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = container.clientWidth;
      const height = Math.max(220, container.clientHeight);
      setContainerWidth((prev) => (Math.abs(prev - width) > 2 ? width : prev));

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Canvas background
      ctx.fillStyle = '#080c13';
      ctx.fillRect(0, 0, width, height);

      const isNarrow = width < 480;
      const priceAxisW = isNarrow ? 58 : 76;
      const timeAxisH = 22;
      const subchartCount = Math.min(isNarrow ? 2 : 3, enabledSubcharts.length);
      const subchartH = subchartCount > 0 ? Math.min(isNarrow ? 52 : 72, Math.floor((height - timeAxisH) * 0.16)) : 0;
      const totalSubH = subchartCount * subchartH;
      const mainH = Math.max(130, height - timeAxisH - totalSubH);
      const plotW = Math.max(160, width - priceAxisW);

      const prices: number[] = [];
      for (const c of visibleCandles) {
        prices.push(c.high, c.low);
        for (const cl of c.clusters) prices.push(cl.price);
      }
      const rawMin = Math.min(...prices);
      const rawMax = Math.max(...prices);
      const pad = Math.max((rawMax - rawMin) * 0.08, rawMax * 0.0005);
      const minP = rawMin - pad;
      const maxP = rawMax + pad;
      const spanP = Math.max(1e-6, maxP - minP);

      const colW = Math.min(132, plotW / Math.max(1, visibleCandles.length));
      const startX =
        visibleCandles.length * colW < plotW - 12
          ? Math.max(0, plotW - visibleCandles.length * colW - 8)
          : 0;

      const activeSubcharts = enabledSubcharts.slice(0, isNarrow ? 2 : 3);
      coordsRef.current = { width, height, plotW, mainH, subchartH, activeSubcharts, minP, maxP, startX, colW };

      const yForPrice = (p: number) => mainH - ((p - minP) / spanP) * mainH;
      const prec = pane.clusterSettings.pricePrecision;

      // Grid lines + Right Price Scale
      ctx.strokeStyle = '#131c2b';
      ctx.lineWidth = 1;
      const gridRows = isNarrow ? 6 : 8;
      for (let r = 0; r <= gridRows; r++) {
        const y = (r / gridRows) * mainH;
        const pVal = maxP - (r / gridRows) * spanP;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();

        ctx.fillStyle = '#94a3b8';
        ctx.font = `${isNarrow ? 9 : 10}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'right';
        ctx.fillText(pVal.toFixed(prec), width - 5, Math.min(mainH - 3, Math.max(11, y + 3)));
      }

      // Vertical time grid
      const timeStep = Math.max(1, Math.floor(visibleCandles.length / (isNarrow ? 4 : 7)));
      visibleCandles.forEach((c, idx) => {
        const x = startX + idx * colW;
        ctx.strokeStyle = '#111824';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height - timeAxisH);
        ctx.stroke();

        if (showSessionMarkers) {
          const dt = new Date(c.openTimeMs);
          const hh = dt.getUTCHours();
          const mm = dt.getUTCMinutes();
          const sessionLabel =
            hh === 0 && mm === 0 ? 'UTC DAY' : hh === 8 && mm === 0 ? 'LDN' : hh === 13 && mm === 30 ? 'NY' : null;
          if (sessionLabel) {
            ctx.save();
            ctx.strokeStyle = sessionLabel === 'UTC DAY' ? 'rgba(245, 158, 11, 0.35)' : 'rgba(56, 189, 248, 0.25)';
            ctx.setLineDash([3, 3]);
            ctx.beginPath();
            ctx.moveTo(x, 0);
            ctx.lineTo(x, mainH);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = sessionLabel === 'UTC DAY' ? '#f59e0b' : '#38bdf8';
            ctx.font = '8px "JetBrains Mono", monospace';
            ctx.textAlign = 'left';
            ctx.fillText(sessionLabel, x + 2, 10);
            ctx.restore();
          }
        }

        if (idx % timeStep === 0) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = `${isNarrow ? 9 : 10}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'center';
          const label = formatChartTimeLabel(c.openTimeMs, timeLabelMode);
          ctx.fillText(label, x + colW * 0.5, height - 6);
        }
      });

      // 1. Historical DOM Heatmap Overlay (strictly from real recorded orderBookHistory)
      if (indicators.HEATMAP?.enabled && orderBookHistory.length > 0) {
        const recentSnaps = orderBookHistory.slice(-visibleCandles.length);
        const snapStepW = plotW / Math.max(1, recentSnaps.length);
        recentSnaps.forEach((snap, sIdx) => {
          const sx = sIdx * snapStepW;
          const allLvls = [...snap.bids, ...snap.asks];
          for (const lvl of allLvls) {
            if (lvl.price < minP || lvl.price > maxP) continue;
            const sy = yForPrice(lvl.price);
            const alpha = Math.min(0.45, lvl.liquidityIntensity * indicators.HEATMAP.transparency);
            ctx.fillStyle = hexToRgba(indicators.HEATMAP.primaryColor, alpha);
            ctx.fillRect(sx, sy - 2, snapStepW + 0.5, 4);
          }
        });
      }

      // 1b. Live Resting DOM Depth Histogram Overlay
      if (indicators.DOM?.enabled && orderBook) {
        const domLevels = Math.min(20, Number(indicators.DOM.params.depthLevels ?? 15));
        const renderDomLevels = [...orderBook.bids.slice(0, domLevels), ...orderBook.asks.slice(0, domLevels)];
        for (const lvl of renderDomLevels) {
          if (lvl.price < minP || lvl.price > maxP) continue;
          const y = yForPrice(lvl.price);
          const isBid = lvl.price <= orderBook.bestBid;
          const barW = Math.min(44, Math.max(4, lvl.liquidityIntensity * 42));
          ctx.fillStyle = hexToRgba(
            isBid ? indicators.DOM.primaryColor : indicators.DOM.secondaryColor,
            indicators.DOM.transparency
          );
          ctx.fillRect(plotW - barW, y - 2, barW, 4);
        }
      }

      // 2. Right-edge Volume by Price Profile Histogram (POC / VAH / VAL)
      if (volumeProfile && volumeProfile.nodes.length > 0) {
        const maxNodeVol = Math.max(1, ...volumeProfile.nodes.map((n) => n.volume));
        const vpMaxW = Math.min(130, plotW * 0.14 * Math.max(0.5, Math.min(2, profileBarWidthScale)));
        for (const node of volumeProfile.nodes) {
          if (node.price < minP || node.price > maxP) continue;
          const y = yForPrice(node.price);
          const barW = (node.volume / maxNodeVol) * vpMaxW;
          ctx.fillStyle =
            node.classification === 'POC'
              ? 'rgba(245, 158, 11, 0.35)'
              : node.inValueArea
                ? 'rgba(59, 130, 246, 0.22)'
                : 'rgba(100, 116, 139, 0.14)';
          ctx.fillRect(plotW - barW, y - 2, barW, 4);
        }
        const drawVpLine = (price: number, color: string, tag: string) => {
          if (price < minP || price > maxP) return;
          const y = yForPrice(price);
          ctx.strokeStyle = color;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = color;
          ctx.font = '8px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(tag, 4, Math.max(9, y - 2));
        };
        drawVpLine(volumeProfile.pocPrice, 'rgba(245, 158, 11, 0.8)', 'POC');
        drawVpLine(volumeProfile.vahPrice, 'rgba(56, 189, 248, 0.55)', 'VAH');
        drawVpLine(volumeProfile.valPrice, 'rgba(56, 189, 248, 0.55)', 'VAL');
      }

      // 3. Impulse Level / FVG Zones
      if (indicators.IMPULSE_LEVEL?.enabled) {
        for (const fvg of overlays.fvg.slice(-6)) {
          const yTop = yForPrice(fvg.highPrice);
          const yBot = yForPrice(fvg.lowPrice);
          const h = Math.max(3, yBot - yTop);
          const color =
            fvg.direction === 'BULLISH_FVG'
              ? indicators.IMPULSE_LEVEL.primaryColor
              : indicators.IMPULSE_LEVEL.secondaryColor;
          ctx.fillStyle = hexToRgba(color, indicators.IMPULSE_LEVEL.transparency);
          ctx.fillRect(0, yTop, plotW, h);
        }
      }

      // 4. Candles / OHLC Bars / Line / 6-Mode Footprint Clusters
      const maxClusterVol = Math.max(
        1,
        ...visibleCandles.flatMap((c) => c.clusters.map((cl) => cl.totalVolume))
      );
      const maxAbsDelta = Math.max(
        1,
        ...visibleCandles.flatMap((c) => c.clusters.map((cl) => Math.abs(cl.delta)))
      );

      // Stacked Imbalance Zone Outlines
      if (pane.clusterSettings.showStackedImbalance) {
        for (const st of overlays.imbalances.stackedZones) {
          const cIdx = visibleCandles.findIndex((c) => c.openTimeMs === st.candleTimeMs);
          if (cIdx < 0) continue;
          const y1 = yForPrice(Math.max(st.startPrice, st.endPrice));
          const y2 = yForPrice(Math.min(st.startPrice, st.endPrice));
          ctx.strokeStyle = st.direction === 'SELL_STACK' ? '#ef4444' : '#10b981';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(startX + cIdx * colW + 2, y1 - 3, colW - 4, Math.max(8, y2 - y1 + 6));
          ctx.lineWidth = 1;
        }
      }

      if (pane.clusterSettings.chartStyle === 'LINE') {
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.beginPath();
        visibleCandles.forEach((c, idx) => {
          const x = startX + idx * colW + colW * 0.5;
          const y = yForPrice(c.close);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.lineWidth = 1;
      } else {
        visibleCandles.forEach((candle, idx) => {
          const x = startX + idx * colW;
          const cx = x + colW * 0.5;
          const yOpen = yForPrice(candle.open);
          const yClose = yForPrice(candle.close);
          const yHigh = yForPrice(candle.high);
          const yLow = yForPrice(candle.low);
          const isUp = candle.close >= candle.open;
          const wickColor = isUp ? pane.clusterSettings.askColor : pane.clusterSettings.bidColor;

          if (pane.clusterSettings.chartStyle === 'OHLC_BARS') {
            ctx.strokeStyle = wickColor;
            ctx.lineWidth = 1.8;
            ctx.beginPath();
            ctx.moveTo(cx, yHigh);
            ctx.lineTo(cx, yLow);
            ctx.moveTo(cx - colW * 0.25, yOpen);
            ctx.lineTo(cx, yOpen);
            ctx.moveTo(cx, yClose);
            ctx.lineTo(cx + colW * 0.25, yClose);
            ctx.stroke();
            ctx.lineWidth = 1;
            return;
          }

          if (pane.clusterSettings.chartStyle === 'CANDLES' || candle.clusters.length === 0) {
            ctx.strokeStyle = wickColor;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(cx, yHigh);
            ctx.lineTo(cx, yLow);
            ctx.stroke();

            const bodyW = Math.max(4, Math.min(34, colW * 0.56));
            const top = Math.min(yOpen, yClose);
            const bodyH = Math.max(2, Math.abs(yClose - yOpen));
            ctx.fillStyle = hexToRgba(wickColor, 0.85);
            ctx.fillRect(cx - bodyW * 0.5, top, bodyW, bodyH);
            ctx.strokeStyle = wickColor;
            ctx.strokeRect(cx - bodyW * 0.5, top, bodyW, bodyH);
            ctx.lineWidth = 1;
            return;
          }

          // FOOTPRINT CLUSTER RENDERING (6 MODES)
          const sortedClusters = [...candle.clusters].sort((a, b) => b.price - a.price);
          const rowH = Math.max(
            11,
            Math.min(
              22,
              sortedClusters.length > 1
                ? Math.abs(yForPrice(sortedClusters[0].price) - yForPrice(sortedClusters[1].price))
                : 15
            )
          );

          // Left candle spine showing Open->Close body + wick
          const spineX = x + 3;
          ctx.strokeStyle = wickColor;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(spineX + 2, yHigh);
          ctx.lineTo(spineX + 2, yLow);
          ctx.stroke();
          ctx.fillStyle = wickColor;
          ctx.fillRect(spineX, Math.min(yOpen, yClose), 4, Math.max(2, Math.abs(yClose - yOpen)));
          ctx.lineWidth = 1;

          const cellX = x + 9;
          const cellW = Math.max(16, colW - 12);
          let maxTickDeltaAbs = -1;
          let maxDeltaClusterPrice = candle.pocPrice;
          for (const cl of sortedClusters) {
            if (Math.abs(cl.delta) > maxTickDeltaAbs) {
              maxTickDeltaAbs = Math.abs(cl.delta);
              maxDeltaClusterPrice = cl.price;
            }
          }

          const customFilterActive = Boolean(indicators.CUSTOM_FILTERS?.enabled);
          const customMinVol = customFilterActive ? Number(indicators.CUSTOM_FILTERS.params.minClusterVol ?? 0) : 0;
          const customMinDelta = customFilterActive ? Number(indicators.CUSTOM_FILTERS.params.minAbsDelta ?? 0) : 0;
          const hideLowVol = customFilterActive && Boolean(indicators.CUSTOM_FILTERS.params.hideLowVolTicks);

          for (const cl of sortedClusters) {
            if (cl.totalVolume < pane.clusterSettings.minVolumeFilter) continue;
            if (hideLowVol && cl.totalVolume < customMinVol) continue;
            const yCenter = yForPrice(cl.price);
            const yTop = yCenter - rowH * 0.5;
            if (yTop + rowH < 0 || yTop > mainH) continue;

            const cell = formatClusterCellForMode(
              cl.bidVolume,
              cl.askVolume,
              maxClusterVol,
              maxAbsDelta,
              pane.clusterSettings.displayMode,
              pane.clusterSettings.volumePrecision
            );
            const alpha = pane.clusterSettings.transparency;

            if (cell.mode === 'BUY_SELL_VOLUME') {
              const half = cellW * 0.5;
              ctx.fillStyle = hexToRgba(pane.clusterSettings.bidColor, 0.14 + cell.leftRatio * alpha);
              ctx.fillRect(cellX, yTop + 0.5, half - 1, rowH - 1);
              ctx.fillStyle = hexToRgba(pane.clusterSettings.askColor, 0.14 + cell.rightRatio * alpha);
              ctx.fillRect(cellX + half, yTop + 0.5, half - 1, rowH - 1);
            } else if (cell.mode === 'DELTA') {
              const color = cl.delta >= 0 ? pane.clusterSettings.askColor : pane.clusterSettings.bidColor;
              ctx.fillStyle = hexToRgba(color, 0.15 + cell.leftRatio * alpha);
              ctx.fillRect(cellX, yTop + 0.5, cellW, rowH - 1);
            } else if (cell.mode === 'TOTAL_VOL_BALANCE') {
              const bidW = cellW * cell.leftRatio;
              ctx.fillStyle = hexToRgba(pane.clusterSettings.bidColor, alpha * 0.65);
              ctx.fillRect(cellX, yTop + 0.5, bidW, rowH - 1);
              ctx.fillStyle = hexToRgba(pane.clusterSettings.askColor, alpha * 0.65);
              ctx.fillRect(cellX + bidW, yTop + 0.5, cellW - bidW, rowH - 1);
            } else if (cell.mode === 'VOL_DELTA_OVERLAY' || cell.mode === 'TOTAL_VOL_PLUS_DELTA') {
              ctx.fillStyle = hexToRgba('#38bdf8', 0.12 + cell.leftRatio * alpha * 0.65);
              ctx.fillRect(cellX, yTop + 0.5, cellW * cell.leftRatio, rowH - 1);
              const dColor = cl.delta >= 0 ? pane.clusterSettings.askColor : pane.clusterSettings.bidColor;
              ctx.fillStyle = hexToRgba(dColor, 0.15 + cell.rightRatio * alpha * 0.6);
              ctx.fillRect(cellX + cellW * 0.55, yTop + 0.5, cellW * 0.45, rowH - 1);
            } else {
              // TOTAL_VOLUME
              ctx.fillStyle = hexToRgba('#3b82f6', 0.14 + cell.leftRatio * alpha);
              ctx.fillRect(cellX, yTop + 0.5, cellW * cell.leftRatio, rowH - 1);
            }

            if (customFilterActive && Math.abs(cl.delta) >= customMinDelta && cl.totalVolume >= customMinVol) {
              ctx.strokeStyle = indicators.CUSTOM_FILTERS.primaryColor;
              ctx.lineWidth = 1.5;
              ctx.strokeRect(cellX, yTop + 0.5, cellW, rowH - 1);
              ctx.lineWidth = 1;
            } else if (pane.clusterSettings.highlightPoc && cl.price === candle.pocPrice) {
              ctx.strokeStyle = pane.clusterSettings.pocColor;
              ctx.lineWidth = 1.25;
              ctx.strokeRect(cellX, yTop + 0.5, cellW, rowH - 1);
              ctx.lineWidth = 1;
            } else if (pane.clusterSettings.showMaxDelta && cl.price === maxDeltaClusterPrice) {
              ctx.strokeStyle = '#a855f7';
              ctx.strokeRect(cellX, yTop + 0.5, cellW, rowH - 1);
            } else if (pane.clusterSettings.showDiagonalImbalance && (cl.buyImbalance || cl.sellImbalance)) {
              ctx.strokeStyle = cl.sellImbalance ? pane.clusterSettings.bidColor : pane.clusterSettings.askColor;
              ctx.strokeRect(cellX, yTop + 0.5, cellW, rowH - 1);
            }

            if (cellW >= 36 && rowH >= 11) {
              ctx.font = `${isNarrow ? 8.5 : 9.5}px "JetBrains Mono", monospace`;
              ctx.fillStyle = '#f8fafc';
              if (cell.leftText && cell.rightText) {
                ctx.textAlign = 'right';
                ctx.fillText(cell.leftText, cellX + cellW * 0.47, yCenter + 3);
                ctx.textAlign = 'left';
                ctx.fillText(cell.rightText, cellX + cellW * 0.53, yCenter + 3);
              } else {
                ctx.textAlign = 'center';
                ctx.fillText(cell.singleText, cellX + cellW * 0.5, yCenter + 3);
              }
            }
          }
        });
      }

      // Live Last Price Line & Y-Axis Price Badge
      const lastBar = visibleCandles[visibleCandles.length - 1];
      if (lastBar) {
        const lastY = yForPrice(lastBar.close);
        const upColor = lastBar.close >= lastBar.open ? '#10b981' : '#ef4444';
        ctx.strokeStyle = hexToRgba(upColor, 0.7);
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(0, lastY);
        ctx.lineTo(plotW, lastY);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = upColor;
        ctx.fillRect(plotW + 1, Math.max(1, Math.min(mainH - 17, lastY - 8)), priceAxisW - 2, 16);
        ctx.fillStyle = '#ffffff';
        ctx.font = `${isNarrow ? 9 : 10}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'right';
        ctx.fillText(
          lastBar.close.toFixed(prec),
          width - 5,
          Math.max(12, Math.min(mainH - 5, lastY + 3))
        );
      }

      // 5. Session VWAP & Bollinger Bands Overlays
      if (indicators.VWAP?.enabled) {
        ctx.strokeStyle = indicators.VWAP.primaryColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        visibleCandles.forEach((_, idx) => {
          const val = overlays.vwap[visibleStartIdx + idx];
          const x = startX + idx * colW + colW * 0.5;
          const y = yForPrice(val);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      if (indicators.BOLLINGER_BANDS?.enabled) {
        (['upper', 'mid', 'lower'] as const).forEach((bandKey) => {
          ctx.strokeStyle =
            bandKey === 'mid'
              ? indicators.BOLLINGER_BANDS.primaryColor
              : hexToRgba(indicators.BOLLINGER_BANDS.primaryColor, 0.55);
          ctx.beginPath();
          let started = false;
          visibleCandles.forEach((_, idx) => {
            const point = overlays.bb[visibleStartIdx + idx];
            if (!point) return;
            const x = startX + idx * colW + colW * 0.5;
            const y = yForPrice(point[bandKey]);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          });
          ctx.stroke();
        });
      }

      // 6. ZigZag Swing Pivots
      if (indicators.ZIGZAG?.enabled && overlays.zigzag.length >= 2) {
        ctx.strokeStyle = indicators.ZIGZAG.primaryColor;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        let started = false;
        for (const piv of overlays.zigzag) {
          const localIdx = piv.candleIndex - visibleStartIdx;
          if (localIdx < -1 || localIdx > visibleCandles.length) continue;
          const x = startX + localIdx * colW + colW * 0.5;
          const y = yForPrice(piv.price);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.lineWidth = 1;
      }

      // 7. Big Trades Bubbles
      if (indicators.BIG_TRADES?.enabled && largeTrades.length > 0) {
        const minNotional = Number(indicators.BIG_TRADES.params.minNotionalUsd ?? 50000);
        for (const lt of largeTrades) {
          if (lt.notionalUsd < minNotional) continue;
          const cIdx = visibleCandles.findIndex(
            (c) => lt.timestampMs >= c.openTimeMs && lt.timestampMs <= c.closeTimeMs
          );
          if (cIdx < 0) continue;
          const x = startX + cIdx * colW + colW * 0.5;
          const y = yForPrice(lt.price);
          const rad = Math.min(14, Math.max(4, Math.sqrt(lt.notionalUsd / 30000) * 3));
          const color =
            lt.side === 'BUY' ? indicators.BIG_TRADES.primaryColor : indicators.BIG_TRADES.secondaryColor;
          ctx.fillStyle = hexToRgba(color, indicators.BIG_TRADES.transparency);
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.stroke();
        }
      }

      // 8. Chart-Attached Drawings + Active Drag Preview
      const xForTime = (tMs: number) => {
        const idx = visibleCandles.findIndex((c) => tMs >= c.openTimeMs && tMs <= c.closeTimeMs);
        if (idx >= 0) return startX + idx * colW + colW * 0.5;
        const firstT = visibleCandles[0].openTimeMs;
        const lastT = visibleCandles[visibleCandles.length - 1].openTimeMs;
        if (lastT === firstT) return startX + colW * 0.5;
        return startX + ((tMs - firstT) / (lastT - firstT)) * Math.max(colW, visibleCandles.length * colW - colW) + colW * 0.5;
      };

      const renderDrawing = (
        d: Pick<
          ChartDrawingObject,
          'type' | 't1Ms' | 'p1' | 't2Ms' | 'p2' | 'color' | 'label' | 'visible' | 'lineWidth' | 'lineStyle'
        >
      ) => {
        if (d.visible === false) return;
        const x1 = xForTime(d.t1Ms);
        const y1 = yForPrice(d.p1);
        const x2 = xForTime(d.t2Ms);
        const y2 = yForPrice(d.p2);
        ctx.save();
        ctx.strokeStyle = d.color;
        ctx.fillStyle = hexToRgba(d.color, 0.16);
        ctx.lineWidth = d.lineWidth ?? 1.5;
        if (d.lineStyle === 'DASHED') ctx.setLineDash([6, 4]);
        else if (d.lineStyle === 'DOTTED') ctx.setLineDash([2, 3]);
        else ctx.setLineDash([]);

        if (d.type === 'HLINE') {
          ctx.beginPath();
          ctx.moveTo(0, y1);
          ctx.lineTo(plotW, y1);
          ctx.stroke();
          ctx.fillStyle = d.color;
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(d.p1.toFixed(prec), 6, y1 - 4);
        } else if (d.type === 'TRENDLINE') {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        } else if (d.type === 'RAY') {
          const dx = x2 - x1;
          const dy = y2 - y1;
          let ex = plotW;
          let ey = y2;
          if (Math.abs(dx) > 0.5) {
            const slope = dy / dx;
            ex = dx >= 0 ? plotW : 0;
            ey = y1 + slope * (ex - x1);
          } else {
            ex = x1;
            ey = dy >= 0 ? mainH : 0;
          }
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(ex, ey);
          ctx.stroke();
          ctx.fillStyle = d.color;
          ctx.beginPath();
          ctx.arc(x1, y1, 2.5, 0, Math.PI * 2);
          ctx.fill();
        } else if (d.type === 'CHANNEL') {
          const offsetY = Math.max(18, Math.min(80, Math.abs(y2 - y1) * 0.45 + 22));
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x2, y2 + offsetY);
          ctx.lineTo(x1, y1 + offsetY);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.moveTo(x1, y1 + offsetY);
          ctx.lineTo(x2, y2 + offsetY);
          ctx.stroke();
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(x1, y1 + offsetY / 2);
          ctx.lineTo(x2, y2 + offsetY / 2);
          ctx.stroke();
        } else if (d.type === 'RECTANGLE' || d.type === 'PRICE_ZONE' || d.type === 'VP_RANGE') {
          const rx = Math.min(x1, x2);
          const ry = Math.min(y1, y2);
          const rw = Math.max(4, Math.abs(x2 - x1));
          const rh = Math.max(4, Math.abs(y2 - y1));
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeRect(rx, ry, rw, rh);
          if (d.type === 'VP_RANGE') {
            ctx.fillStyle = d.color;
            ctx.font = '10px "JetBrains Mono", monospace';
            ctx.fillText('VP RANGE', rx + 4, ry + 12);
          }
        } else if (d.type === 'RISK_REWARD') {
          const entry = d.p1;
          const riskDist = Math.max(entry * 0.004, Math.abs(d.p2 - d.p1));
          const slPrice = d.p2 >= entry ? d.p2 : entry + riskDist;
          const tpPrice = entry - riskDist * 2;
          const yEntry = yForPrice(entry);
          const ySl = yForPrice(slPrice);
          const yTp = yForPrice(tpPrice);
          const rx = Math.min(x1, x2);
          const rw = Math.max(72, Math.abs(x2 - x1));

          // Risk zone (short SL above entry)
          ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
          ctx.fillRect(rx, Math.min(yEntry, ySl), rw, Math.max(2, Math.abs(ySl - yEntry)));
          ctx.strokeStyle = '#f43f5e';
          ctx.strokeRect(rx, Math.min(yEntry, ySl), rw, Math.max(2, Math.abs(ySl - yEntry)));

          // Reward zone (short TP below entry)
          ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
          ctx.fillRect(rx, Math.min(yEntry, yTp), rw, Math.max(2, Math.abs(yTp - yEntry)));
          ctx.strokeStyle = '#10b981';
          ctx.strokeRect(rx, Math.min(yEntry, yTp), rw, Math.max(2, Math.abs(yTp - yEntry)));

          const rr = Math.abs(entry - tpPrice) / Math.max(1e-9, Math.abs(slPrice - entry));
          ctx.fillStyle = '#e2e8f0';
          ctx.font = 'bold 9px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.fillText(`SHORT R:R ${rr.toFixed(1)}`, rx + 4, Math.min(yEntry, ySl) + 11);
          ctx.fillStyle = '#fda4af';
          ctx.fillText(`SL ${slPrice.toFixed(prec)}`, rx + 4, ySl - 3);
          ctx.fillStyle = '#6ee7b7';
          ctx.fillText(`TP ${tpPrice.toFixed(prec)}`, rx + 4, yTp + 10);
        } else if (d.type === 'FIBONACCI') {
          const levels = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
          const lx1 = Math.min(x1, x2);
          const lx2 = Math.max(x1, x2, lx1 + 60);
          levels.forEach((lvl) => {
            const p = d.p1 + (d.p2 - d.p1) * lvl;
            const y = yForPrice(p);
            ctx.beginPath();
            ctx.moveTo(lx1, y);
            ctx.lineTo(lx2, y);
            ctx.stroke();
            ctx.fillStyle = d.color;
            ctx.font = '9px "JetBrains Mono", monospace';
            ctx.fillText(`${(lvl * 100).toFixed(1)}% (${p.toFixed(prec)})`, lx1 + 4, y - 2);
          });
        } else if (d.type === 'CALLOUT') {
          const text = d.label || `${d.p1.toFixed(prec)}`;
          ctx.font = '10px "DM Sans", sans-serif';
          const tw = ctx.measureText(text).width;
          const bx = Math.min(plotW - tw - 16, Math.max(4, x2));
          const by = Math.max(12, Math.min(mainH - 22, y2 - 18));
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(bx + 6, by + 18);
          ctx.stroke();
          ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
          ctx.fillRect(bx, by, tw + 12, 18);
          ctx.strokeRect(bx, by, tw + 12, 18);
          ctx.fillStyle = d.color;
          ctx.textAlign = 'left';
          ctx.fillText(text, bx + 6, by + 12);
        } else if (d.type === 'RULER') {
          const rx = Math.min(x1, x2);
          const ry = Math.min(y1, y2);
          const rw = Math.max(4, Math.abs(x2 - x1));
          const rh = Math.max(4, Math.abs(y2 - y1));
          ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
          ctx.fillRect(rx, ry, rw, rh);
          ctx.strokeStyle = '#38bdf8';
          ctx.strokeRect(rx, ry, rw, rh);

          const rangeStats = analyzeLocalRange(candles, d.t1Ms, d.t2Ms);
          if (rangeStats) {
            const sign = rangeStats.priceChange >= 0 ? '+' : '';
            const deltaText = rangeStats.orderFlowAvailable
              ? `Δ ${rangeStats.netDelta >= 0 ? '+' : ''}${rangeStats.netDelta.toFixed(1)} (${rangeStats.deltaRatioPct}%)`
              : 'Δ DATA UNAVAILABLE';
            const line1 = `${sign}${rangeStats.priceChange.toFixed(prec)} (${sign}${rangeStats.priceChangePct.toFixed(2)}%) · ${rangeStats.barCount}b (${rangeStats.durationMinutes}m)`;
            const line2 = `Vol ${rangeStats.totalVolume.toFixed(1)} · ${deltaText}`;
            ctx.font = '9px "JetBrains Mono", monospace';
            const boxW = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 12;
            const bx = Math.min(plotW - boxW - 4, Math.max(4, rx + rw * 0.5 - boxW * 0.5));
            const by = Math.max(6, ry - 32);
            ctx.fillStyle = 'rgba(11, 16, 25, 0.94)';
            ctx.fillRect(bx, by, boxW, 28);
            ctx.strokeStyle = '#38bdf8';
            ctx.strokeRect(bx, by, boxW, 28);
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'left';
            ctx.fillText(line1, bx + 6, by + 11);
            ctx.fillStyle = rangeStats.orderFlowAvailable ? '#38bdf8' : '#f59e0b';
            ctx.fillText(line2, bx + 6, by + 23);
          }
        } else if (d.type === 'TEXT') {
          ctx.fillStyle = d.color;
          ctx.font = '11px "DM Sans", sans-serif';
          ctx.fillText(d.label || `Note @ ${d.p1.toFixed(prec)}`, x1, y1);
        }
        ctx.restore();
      };

      // Exhaustion zone markers on main chart
      for (const exh of overlays.exhaustions) {
        const idx = visibleCandles.findIndex((c) => c.openTimeMs === exh.candleTimeMs);
        if (idx < 0 || exh.price < minP || exh.price > maxP) continue;
        const ex = startX + idx * colW + colW * 0.5;
        const ey = yForPrice(exh.price) + (exh.side === 'BUY_EXHAUSTION_HIGH' ? -9 : 11);
        ctx.fillStyle = exh.side === 'BUY_EXHAUSTION_HIGH' ? '#f59e0b' : '#38bdf8';
        ctx.font = 'bold 8px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText('EXH', ex, Math.max(10, Math.min(mainH - 4, ey)));
      }

      // Historical Open / Closed Paper Order Markers on main chart
      const symbolTrades = paperTrades.filter((t) => t.symbol === pane.symbol);
      for (const pt of symbolTrades) {
        const eIdx = visibleCandles.findIndex(
          (c) => pt.entryTimeMs >= c.openTimeMs && pt.entryTimeMs <= c.closeTimeMs
        );
        if (eIdx >= 0 && pt.entryPrice >= minP && pt.entryPrice <= maxP) {
          const ex = startX + eIdx * colW + colW * 0.5;
          const ey = yForPrice(pt.entryPrice);
          ctx.fillStyle = '#ef4444';
          ctx.fillRect(ex - 16, ey - 14, 32, 11);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 7.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.fillText('SH IN', ex, ey - 6);
        }
        if (pt.exitTimeMs && pt.exitPrice && pt.exitPrice >= minP && pt.exitPrice <= maxP) {
          const xIdx = visibleCandles.findIndex(
            (c) => pt.exitTimeMs! >= c.openTimeMs && pt.exitTimeMs! <= c.closeTimeMs
          );
          if (xIdx >= 0) {
            const xx = startX + xIdx * colW + colW * 0.5;
            const xy = yForPrice(pt.exitPrice);
            const win = pt.realizedPnlUsd - pt.feesUsd - (pt.fundingUsd ?? 0) >= 0;
            ctx.fillStyle = win ? '#10b981' : '#f43f5e';
            ctx.fillRect(xx - 16, xy + 4, 32, 11);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 7.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(win ? 'TP OUT' : 'SL OUT', xx, xy + 12);
          }
        }
      }

      // Main pane drawings + shared drawings across linked panes with same symbol
      const paneDrawings = drawings.filter(
        (d) =>
          !d.targetSubchartKey &&
          (d.paneId === pane.paneId || (shareDrawings && pane.linked && d.symbol === pane.symbol))
      );
      paneDrawings.forEach(renderDrawing);
      if (dragState && dragState.kind === 'DRAW' && activeTool !== 'CURSOR') {
        renderDrawing({
          type: activeTool,
          t1Ms: dragState.t1Ms,
          p1: dragState.p1,
          t2Ms: dragState.t2Ms,
          p2: dragState.p2,
          color: '#38bdf8',
        });
      }

      // 9. Docked Subcharts (Volume by Time, Delta, Dual CVD, MACD, RSI, CCI, Stoch)
      enabledSubcharts.slice(0, isNarrow ? 2 : 3).forEach((subKey, sIdx) => {
        const subTop = mainH + sIdx * subchartH;
        ctx.fillStyle = '#0a0f18';
        ctx.fillRect(0, subTop, plotW, subchartH);
        ctx.strokeStyle = '#1e293b';
        ctx.beginPath();
        ctx.moveTo(0, subTop);
        ctx.lineTo(width, subTop);
        ctx.stroke();

        const cfg = indicators[subKey];
        let subReadout = '';

        if (subKey === 'VOLUME') {
          const maxV = Math.max(1, ...visibleCandles.map((c) => c.volume));
          visibleCandles.forEach((c, idx) => {
            const h = (c.volume / maxV) * (subchartH - 16);
            ctx.fillStyle = c.delta >= 0 ? hexToRgba(cfg.primaryColor, cfg.transparency) : hexToRgba(cfg.secondaryColor, cfg.transparency);
            ctx.fillRect(startX + idx * colW + colW * 0.2, subTop + subchartH - h - 2, Math.max(2, colW * 0.6), h);
          });
          subReadout = lastBar ? ` · ${lastBar.volume.toFixed(1)}` : '';
        } else if (subKey === 'DELTA') {
          const maxD = Math.max(1, ...visibleCandles.map((c) => Math.abs(c.delta)));
          const midY = subTop + subchartH * 0.55;
          ctx.strokeStyle = '#1e293b';
          ctx.beginPath();
          ctx.moveTo(0, midY);
          ctx.lineTo(plotW, midY);
          ctx.stroke();
          visibleCandles.forEach((c, idx) => {
            const h = (Math.abs(c.delta) / maxD) * (subchartH * 0.36);
            ctx.fillStyle = c.delta >= 0 ? cfg.primaryColor : cfg.secondaryColor;
            ctx.fillRect(startX + idx * colW + colW * 0.2, c.delta >= 0 ? midY - h : midY, Math.max(2, colW * 0.6), Math.max(1, h));
          });
          subReadout = lastBar ? ` · ${lastBar.delta >= 0 ? '+' : ''}${lastBar.delta.toFixed(1)}` : '';
        } else if (subKey === 'CUMULATIVE_DELTA') {
          const slice = overlays.deltaSummary.series.slice(visibleStartIdx, visibleEndIdx);
          if (slice.length >= 2) {
            const vals = slice.flatMap((s) => [s.sessionCvd, s.rollingCvd]);
            const mn = Math.min(...vals);
            const mx = Math.max(...vals);
            const sp = Math.max(1e-6, mx - mn);
            const drawLine = (picker: (p: (typeof slice)[number]) => number, color: string) => {
              ctx.strokeStyle = color;
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              slice.forEach((pt, i) => {
                const x = startX + i * colW + colW * 0.5;
                const y = subTop + subchartH - 6 - ((picker(pt) - mn) / sp) * (subchartH - 18);
                if (i === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
              });
              ctx.stroke();
            };
            drawLine((p) => p.sessionCvd, cfg.primaryColor);
            drawLine((p) => p.rollingCvd, cfg.secondaryColor);
            ctx.lineWidth = 1;
            const tail = slice[slice.length - 1];
            subReadout = ` · Sess ${tail.sessionCvd.toFixed(1)} / Roll ${tail.rollingCvd.toFixed(1)}`;
          }
        } else if (subKey === 'RSI' || subKey === 'CCI' || subKey === 'STOCHASTIC') {
          const isRsi = subKey === 'RSI';
          const isStoch = subKey === 'STOCHASTIC';
          const mn = isRsi || isStoch ? 0 : -200;
          const mx = isRsi || isStoch ? 100 : 200;
          const sp = mx - mn;
          if (isRsi) {
            [30, 70].forEach((guide) => {
              const gy = subTop + subchartH - 6 - ((guide - mn) / sp) * (subchartH - 18);
              ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
              ctx.setLineDash([2, 2]);
              ctx.beginPath();
              ctx.moveTo(0, gy);
              ctx.lineTo(plotW, gy);
              ctx.stroke();
              ctx.setLineDash([]);
            });
          }
          ctx.strokeStyle = cfg.primaryColor;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          let started = false;
          let latestVal: number | null = null;
          visibleCandles.forEach((_, idx) => {
            const gIdx = visibleStartIdx + idx;
            const val = isRsi
              ? overlays.oscillators.rsi[gIdx]
              : isStoch
                ? overlays.oscillators.stoch[gIdx]?.k ?? null
                : overlays.oscillators.cci[gIdx];
            if (val === null || val === undefined) return;
            latestVal = val;
            const clamped = Math.max(mn, Math.min(mx, val));
            const x = startX + idx * colW + colW * 0.5;
            const y = subTop + subchartH - 6 - ((clamped - mn) / sp) * (subchartH - 18);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          });
          ctx.stroke();
          ctx.lineWidth = 1;
          if (latestVal !== null) subReadout = ` · ${Number(latestVal).toFixed(1)}`;
        } else if (subKey === 'MACD') {
          const slice = overlays.oscillators.macd.slice(visibleStartIdx, visibleEndIdx);
          const maxH = Math.max(1e-6, ...slice.map((m) => Math.abs(m.hist)));
          const midY = subTop + subchartH * 0.58;
          ctx.strokeStyle = '#1e293b';
          ctx.beginPath();
          ctx.moveTo(0, midY);
          ctx.lineTo(plotW, midY);
          ctx.stroke();
          slice.forEach((m, idx) => {
            const h = (Math.abs(m.hist) / maxH) * (subchartH * 0.34);
            ctx.fillStyle = m.hist >= 0 ? '#10b981' : '#ef4444';
            ctx.fillRect(startX + idx * colW + colW * 0.25, m.hist >= 0 ? midY - h : midY, Math.max(2, colW * 0.5), Math.max(1, h));
          });
          const lastM = slice[slice.length - 1];
          if (lastM) subReadout = ` · ${lastM.hist.toFixed(2)}`;
        } else if (subKey === 'ATR') {
          const slice = overlays.atr.slice(visibleStartIdx, visibleEndIdx);
          const valid = slice.filter((v): v is number => v !== null);
          if (valid.length >= 2) {
            const mn = Math.min(...valid);
            const mx = Math.max(...valid);
            const sp = Math.max(1e-6, mx - mn);
            ctx.strokeStyle = cfg.primaryColor;
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            let started = false;
            slice.forEach((v, idx) => {
              if (v === null) return;
              const x = startX + idx * colW + colW * 0.5;
              const y = subTop + subchartH - 6 - ((v - mn) / sp) * (subchartH - 18);
              if (!started) {
                ctx.moveTo(x, y);
                started = true;
              } else {
                ctx.lineTo(x, y);
              }
            });
            ctx.stroke();
            ctx.lineWidth = 1;
            subReadout = ` · ${valid[valid.length - 1].toFixed(prec)}`;
          }
        }

        // Divergence tags for MACD / RSI / CCI / STOCHASTIC
        if (subKey === 'MACD' || subKey === 'RSI' || subKey === 'CCI' || subKey === 'STOCHASTIC') {
          const divs = overlays.divergences[subKey];
          const recentDivs = divs.filter((dv) => dv.endIdx >= visibleStartIdx && dv.endIdx < visibleEndIdx);
          for (const dv of recentDivs) {
            const lx = startX + (dv.endIdx - visibleStartIdx) * colW + colW * 0.5;
            ctx.fillStyle = dv.type === 'BEARISH' ? '#ef4444' : '#10b981';
            ctx.font = 'bold 8px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(dv.type === 'BEARISH' ? 'DIV↓' : 'DIV↑', lx, subTop + (dv.type === 'BEARISH' ? 20 : subchartH - 4));
          }
          if (recentDivs.length > 0) {
            subReadout += ` · ${recentDivs.length} div`;
          }
        }

        // Subchart horizontal reference drawings (when user clicks HLINE inside subchart)
        const subDrawings = drawings.filter((d) => d.targetSubchartKey === subKey && d.visible !== false);
        for (const sd of subDrawings) {
          const sy = subTop + Math.max(4, Math.min(subchartH - 4, subchartH * sd.p1));
          ctx.strokeStyle = sd.color;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(0, sy);
          ctx.lineTo(plotW, sy);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        ctx.fillStyle = '#cbd5e1';
        ctx.font = '9px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${cfg.label}${subReadout}`, 6, subTop + 11);
      });

      // Right price axis border & Bottom time axis border
      ctx.strokeStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(plotW, 0);
      ctx.lineTo(plotW, height);
      ctx.moveTo(0, height - timeAxisH);
      ctx.lineTo(width, height - timeAxisH);
      ctx.stroke();

      // 10. Crosshair (local or synced from peer pane)
      let chX: number | null = localMouse ? localMouse.x : null;
      let chY: number | null = localMouse ? localMouse.y : null;
      let chPrice: number | null =
        chY !== null && chY <= mainH ? maxP - (chY / mainH) * spanP : null;

      if (chX === null && pane.linked && syncCrosshair && sharedCrosshair) {
        chX = xForTime(sharedCrosshair.timeMs);
        chPrice = sharedCrosshair.price;
        chY = yForPrice(sharedCrosshair.price);
      }

      if (chX !== null && chY !== null && chX <= plotW && chY <= height - timeAxisH) {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(chX, 0);
        ctx.lineTo(chX, height - timeAxisH);
        ctx.moveTo(0, chY);
        ctx.lineTo(plotW, chY);
        ctx.stroke();
        ctx.setLineDash([]);

        if (chPrice !== null && chY <= mainH) {
          ctx.fillStyle = '#2563eb';
          ctx.fillRect(plotW + 1, chY - 8, priceAxisW - 2, 16);
          ctx.fillStyle = '#ffffff';
          ctx.font = '10px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.fillText(chPrice.toFixed(prec), width - 6, chY + 3);
        }
      }
    };

    render();
    const observer = new ResizeObserver(render);
    observer.observe(container);
    return () => observer.disconnect();
  }, [
    visibleCandles,
    visibleStartIdx,
    visibleEndIdx,
    pane,
    volumeProfile,
    orderBook,
    orderBookHistory,
    largeTrades,
    indicators,
    enabledSubcharts,
    overlays,
    drawings,
    dragState,
    activeTool,
    localMouse,
    sharedCrosshair,
    syncCrosshair,
    showSessionMarkers,
    timeLabelMode,
    profileBarWidthScale,
    shareDrawings,
    paperTrades,
  ]);

  const pointFromCoords = (clientX: number, clientY: number, el: HTMLCanvasElement) => {
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const { mainH, minP, maxP, startX, colW } = coordsRef.current;
    const price = maxP - (Math.max(0, Math.min(mainH, y)) / Math.max(1, mainH)) * (maxP - minP);
    const cIdx = Math.max(0, Math.min(visibleCandles.length - 1, Math.floor((x - startX) / Math.max(1, colW))));
    const timeMs = visibleCandles[cIdx]?.openTimeMs ?? Date.now();
    return { x, y, price, timeMs };
  };

  const pointFromEvent = (e: React.MouseEvent<HTMLCanvasElement>) =>
    pointFromCoords(e.clientX, e.clientY, e.currentTarget);

  const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 0 || visibleCandles.length === 0) return;
    onSelectPane(pane.paneId);
    const pt = pointFromCoords(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget);
    setLocalMouse({ x: pt.x, y: pt.y });
    if (activeTool === 'CURSOR') {
      setDragState({ kind: 'PAN', startX: pt.x, initialOffset: effectiveScrollOffset });
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLCanvasElement>) => {
    if (e.touches.length === 0 || visibleCandles.length === 0) return;
    const pt = pointFromCoords(e.touches[0].clientX, e.touches[0].clientY, e.currentTarget);
    setLocalMouse({ x: pt.x, y: pt.y });
    if (dragState?.kind === 'PAN') {
      const deltaBars = Math.round((pt.x - dragState.startX) / Math.max(14, coordsRef.current.colW));
      setScroll(dragState.initialOffset + deltaBars);
    }
  };

  const handleTouchEnd = () => {
    setDragState(null);
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setContextMenu(null);
    onSelectPane(pane.paneId);
    if (visibleCandles.length === 0) return;
    const pt = pointFromEvent(e);
    if (activeTool === 'CURSOR') {
      setDragState({ kind: 'PAN', startX: pt.x, initialOffset: effectiveScrollOffset });
      return;
    }
    if (activeTool === 'HLINE') {
      const { mainH, subchartH, activeSubcharts } = coordsRef.current;
      if (pt.y > mainH && subchartH > 0 && activeSubcharts.length > 0) {
        const sIdx = Math.min(activeSubcharts.length - 1, Math.floor((pt.y - mainH) / subchartH));
        const subTop = mainH + sIdx * subchartH;
        const normY = Math.max(0.05, Math.min(0.95, (pt.y - subTop) / subchartH));
        onAddDrawing({
          paneId: pane.paneId,
          symbol: pane.symbol,
          type: 'HLINE',
          t1Ms: pt.timeMs,
          p1: normY,
          t2Ms: pt.timeMs,
          p2: normY,
          color: '#38bdf8',
          targetSubchartKey: activeSubcharts[sIdx],
        });
        onToolComplete();
        return;
      }
      onAddDrawing({
        paneId: pane.paneId,
        symbol: pane.symbol,
        type: 'HLINE',
        t1Ms: pt.timeMs,
        p1: pt.price,
        t2Ms: pt.timeMs,
        p2: pt.price,
        color: '#f59e0b',
      });
      onToolComplete();
      return;
    }
    if (activeTool === 'TEXT') {
      setPendingTextNote({
        x: Math.min(pt.x, Math.max(20, coordsRef.current.plotW - 180)),
        y: Math.min(pt.y, Math.max(20, coordsRef.current.mainH - 40)),
        timeMs: pt.timeMs,
        price: pt.price,
        value: 'Supply Rejection',
      });
      return;
    }
    setDragState({ kind: 'DRAW', t1Ms: pt.timeMs, p1: pt.price, t2Ms: pt.timeMs, p2: pt.price });
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (visibleCandles.length === 0) return;
    const pt = pointFromEvent(e);
    setLocalMouse({ x: pt.x, y: pt.y });
    if (pane.linked && syncCrosshair) {
      onCrosshairMove({ timeMs: pt.timeMs, price: pt.price });
    }
    if (dragState?.kind === 'PAN') {
      const colW = Math.max(12, coordsRef.current.colW);
      const deltaBars = Math.round((pt.x - dragState.startX) / colW);
      setScroll(dragState.initialOffset + deltaBars);
    } else if (dragState?.kind === 'DRAW') {
      setDragState((prev) =>
        prev && prev.kind === 'DRAW' ? { ...prev, t2Ms: pt.timeMs, p2: pt.price } : prev
      );
    }
  };

  const handleMouseUp = () => {
    if (dragState?.kind === 'DRAW' && activeTool !== 'CURSOR') {
      onAddDrawing({
        paneId: pane.paneId,
        symbol: pane.symbol,
        type: activeTool,
        t1Ms: dragState.t1Ms,
        p1: dragState.p1,
        t2Ms: dragState.t2Ms,
        p2: dragState.p2,
        color:
          activeTool === 'PRICE_ZONE' || activeTool === 'RECTANGLE'
            ? '#ef4444'
            : activeTool === 'FIBONACCI'
              ? '#f59e0b'
              : '#38bdf8',
      });
      if (activeTool === 'VP_RANGE' && onVpRangeDrawn) {
        onVpRangeDrawn(Math.min(dragState.t1Ms, dragState.t2Ms), Math.max(dragState.t1Ms, dragState.t2Ms));
      }
      onToolComplete();
    }
    setDragState(null);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (visibleCandles.length === 0) return;
    const delta = e.deltaY > 0 ? 2 : -2;
    applyBarsCount(effectiveBarsCount + delta);
  };

  const handleJumpToDate = (rawIso: string) => {
    setJumpDateInput(rawIso);
    if (!rawIso || candles.length === 0) return;
    const targetMs = new Date(rawIso).getTime();
    if (!Number.isFinite(targetMs)) return;
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < candles.length; i += 1) {
      const diff = Math.abs(candles[i].openTimeMs - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    const offset = Math.max(0, candles.length - 1 - bestIdx - Math.floor(responsiveBarsCount / 2));
    setScroll(offset);
  };

  const latestCandle = visibleCandles[visibleCandles.length - 1] ?? null;

  return (
    <div
      onClick={() => onSelectPane(pane.paneId)}
      className={`flex flex-col h-full min-h-[210px] sm:min-h-[260px] bg-[#080c13] border ${
        isActivePane ? 'border-[#3b82f6]/70' : 'border-[#1e293b]'
      } overflow-hidden`}
    >
      {/* Compact Pane OHLCV + Mode Bar */}
      <div className="h-7 px-2 sm:px-2.5 bg-[#0b1019] border-b border-[#1e293b] flex items-center justify-between gap-2 text-[11px] font-mono shrink-0">
        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 truncate">
          <span className="font-semibold text-[#e6edf5]">{pane.symbol}</span>
          <span className="text-[#94a3b8]">{pane.timeframe}</span>
          <span className="text-[#38bdf8] truncate">
            {pane.clusterSettings.chartStyle === 'FOOTPRINT' ? pane.clusterSettings.displayMode : pane.clusterSettings.chartStyle}
          </span>
          {latestCandle && (
            <span className="hidden md:inline text-[#cbd5e1] truncate">
              O {latestCandle.open} H {latestCandle.high} L {latestCandle.low} C {latestCandle.close} · Δ {latestCandle.delta >= 0 ? '+' : ''}{latestCandle.delta.toFixed(1)} · MaxΔ {overlays.barExtremes.maxAbsDelta.toFixed(0)} · MaxV {overlays.barExtremes.maxBarVolume.toFixed(0)}{overlays.barExtremes.isCurrentVolumeSpike ? ' SPIKE' : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={
              feedStatus === 'LIVE'
                ? 'text-emerald-400 font-semibold'
                : feedStatus === 'REST_POLLING'
                  ? 'text-sky-400 font-semibold'
                  : feedStatus === 'DELAYED' || feedStatus === 'STALE'
                    ? 'text-amber-400 font-semibold'
                    : feedStatus === 'DATA_UNAVAILABLE'
                      ? 'text-red-400 font-semibold'
                      : 'text-[#94a3b8]'
            }
          >
            {feedStatus.replace(/_/g, ' ')}
          </span>
          <button
            type="button"
            title={pane.linked ? 'Pane linked' : 'Pane unlinked'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleLink(pane.paneId);
            }}
            className={`p-0.5 rounded cursor-pointer ${
              pane.linked ? 'text-[#3b82f6]' : 'text-[#64748b] hover:text-[#94a3b8]'
            }`}
          >
            {pane.linked ? <Link2 className="w-3.5 h-3.5" /> : <Unlink2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {candles.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[#080c13]">
          <p className="text-xs font-medium text-[#e6edf5]">
            {pane.symbol} ({pane.timeframe}) — Awaiting Market Data
          </p>
          <p className="mt-1 max-w-md text-[11px] text-[#94a3b8]">
            DATA UNAVAILABLE — Connect official Binance Futures or Bybit Perpetual public WebSocket streams to render genuine executed trade footprint clusters.
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {onConnectLive && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onConnectLive();
                }}
                className="px-3 py-1.5 text-xs font-medium bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded cursor-pointer"
              >
                Connect Public Feeds
              </button>
            )}
          </div>
        </div>
      ) : (
        <div ref={containerRef} className="relative flex-1 min-h-0 w-full select-none">
          <canvas
            ref={canvasRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={() => {
              setLocalMouse(null);
              if (pane.linked && syncCrosshair) onCrosshairMove(null);
              setDragState(null);
            }}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onWheel={handleWheel}
            onContextMenu={(e) => {
              e.preventDefault();
              if (visibleCandles.length === 0) return;
              const pt = pointFromEvent(e);
              setContextMenu({ x: Math.min(pt.x, Math.max(20, coordsRef.current.width - 175)), y: Math.min(pt.y, Math.max(20, coordsRef.current.height - 190)), price: pt.price, timeMs: pt.timeMs });
            }}
            className={`block w-full h-full touch-none ${activeTool === 'CURSOR' ? 'cursor-crosshair' : 'cursor-cell'}`}
          />
          <div className="absolute top-1.5 left-1.5 z-10 flex items-center gap-1 opacity-85 hover:opacity-100">
            <button
              type="button"
              title="Zoom In (Fewer Bars)"
              onClick={(e) => {
                e.stopPropagation();
                applyBarsCount(effectiveBarsCount - 2);
              }}
              className="w-6 h-6 rounded bg-[#0b1019]/90 border border-[#1e293b] text-[#e6edf5] hover:border-[#3b82f6] font-mono text-xs cursor-pointer"
            >
              +
            </button>
            <button
              type="button"
              title="Zoom Out (More Bars)"
              onClick={(e) => {
                e.stopPropagation();
                applyBarsCount(effectiveBarsCount + 2);
              }}
              className="w-6 h-6 rounded bg-[#0b1019]/90 border border-[#1e293b] text-[#e6edf5] hover:border-[#3b82f6] font-mono text-xs cursor-pointer"
            >
              -
            </button>
            <input
              type="datetime-local"
              aria-label="Jump to historical date/time"
              title="Jump to historical date/time"
              value={jumpDateInput}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => handleJumpToDate(e.target.value)}
              className="hidden sm:block h-6 px-1 rounded bg-[#0b1019]/90 border border-[#1e293b] text-[#cbd5e1] font-mono text-[9px] w-32"
            />
          </div>
          {contextMenu && (
            <div
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onClick={(e) => e.stopPropagation()}
              className="absolute z-30 w-44 bg-[#0b1019] border border-[#334155] rounded shadow-xl py-1 font-mono text-[10px] text-[#e6edf5]"
            >
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(contextMenu.price.toFixed(pane.clusterSettings.pricePrecision));
                  setContextMenu(null);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#172235] cursor-pointer"
              >
                Copy Price ({contextMenu.price.toFixed(pane.clusterSettings.pricePrecision)})
              </button>
              <button
                type="button"
                onClick={() => {
                  onAddDrawing({
                    paneId: pane.paneId,
                    symbol: pane.symbol,
                    type: 'HLINE',
                    t1Ms: contextMenu.timeMs,
                    p1: contextMenu.price,
                    t2Ms: contextMenu.timeMs,
                    p2: contextMenu.price,
                    color: '#f59e0b',
                  });
                  setContextMenu(null);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#172235] cursor-pointer"
              >
                Add H-Line Here
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectTool?.('RULER');
                  setContextMenu(null);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#172235] cursor-pointer"
              >
                Ruler Measure Tool
              </button>
              <button
                type="button"
                onClick={() => {
                  onToggleSessionMarkers?.();
                  setContextMenu(null);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#172235] cursor-pointer"
              >
                {showSessionMarkers ? 'Hide Session Markers' : 'Show Session Markers'}
              </button>
              <button
                type="button"
                onClick={() => {
                  onCycleTimeLabelMode?.();
                  setContextMenu(null);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#172235] cursor-pointer"
              >
                Time Zone: {timeLabelMode}
              </button>
              <button
                type="button"
                onClick={() => {
                  applyBarsCount(12);
                  setScroll(0);
                  setContextMenu(null);
                }}
                className="w-full text-left px-3 py-1 hover:bg-[#172235] cursor-pointer"
              >
                Reset Zoom &amp; Pan
              </button>
              {onClearPaneDrawings && (
                <button
                  type="button"
                  onClick={() => {
                    onClearPaneDrawings(pane.paneId);
                    setContextMenu(null);
                  }}
                  className="w-full text-left px-3 py-1 text-red-400 hover:bg-[#172235] cursor-pointer"
                >
                  Clear Pane Drawings
                </button>
              )}
            </div>
          )}
          {pendingTextNote && (
            <form
              style={{ left: pendingTextNote.x, top: pendingTextNote.y }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                onAddDrawing({
                  paneId: pane.paneId,
                  symbol: pane.symbol,
                  type: 'TEXT',
                  t1Ms: pendingTextNote.timeMs,
                  p1: pendingTextNote.price,
                  t2Ms: pendingTextNote.timeMs,
                  p2: pendingTextNote.price,
                  color: '#e2e8f0',
                  label: pendingTextNote.value.trim() || 'Note',
                });
                setPendingTextNote(null);
                onToolComplete();
              }}
              className="absolute z-20 flex items-center gap-1 bg-[#0b1019] border border-[#3b82f6] rounded px-1.5 py-1 shadow-lg"
            >
              <input
                type="text"
                autoFocus
                value={pendingTextNote.value}
                onChange={(e) =>
                  setPendingTextNote((prev) => (prev ? { ...prev, value: e.target.value } : null))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setPendingTextNote(null);
                }}
                className="w-36 px-1.5 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[11px] font-sans text-[#e6edf5] focus:outline-none"
              />
              <button
                type="submit"
                className="px-2 py-0.5 bg-[#2563eb] text-white rounded text-[10px] font-mono cursor-pointer"
              >
                Add
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
