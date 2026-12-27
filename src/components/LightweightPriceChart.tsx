import { useEffect, useRef } from 'react';
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  createChart,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { FeedStatus, FootprintCandle, ProfileDrawingMarker, VolumeProfileSummary } from '../types/trading.ts';

interface LightweightPriceChartProps {
  symbol: string;
  timeframe: string;
  candles: FootprintCandle[];
  volumeProfile: VolumeProfileSummary | null;
  drawings?: ProfileDrawingMarker[];
  feedStatus: FeedStatus;
  onConnectLive?: () => void;
}

export function LightweightPriceChart({
  symbol,
  timeframe,
  candles,
  volumeProfile,
  drawings = [],
  feedStatus,
  onConnectLive,
}: LightweightPriceChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || candles.length === 0) {
      return;
    }

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b1019' },
        textColor: '#94a3b8',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: '#151e2e' },
        horzLines: { color: '#151e2e' },
      },
      rightPriceScale: {
        borderColor: '#1e293b',
      },
      timeScale: {
        borderColor: '#1e293b',
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        vertLine: { color: '#334155', labelBackgroundColor: '#1e293b' },
        horzLine: { color: '#334155', labelBackgroundColor: '#1e293b' },
      },
      width: el.clientWidth,
      height: el.clientHeight || 280,
    });

    chartRef.current = chart;

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderUpColor: '#10b981',
      borderDownColor: '#ef4444',
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });

    candleSeries.setData(
      candles.map((c) => ({
        time: Math.floor(c.openTimeMs / 1000) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    volumeSeries.setData(
      candles.map((c) => ({
        time: Math.floor(c.openTimeMs / 1000) as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)',
      }))
    );

    if (volumeProfile && volumeProfile.pocPrice > 0) {
      candleSeries.createPriceLine({
        price: volumeProfile.pocPrice,
        color: '#f59e0b',
        lineWidth: 1,
        lineStyle: 0,
        axisLabelVisible: true,
        title: 'POC',
      });
      candleSeries.createPriceLine({
        price: volumeProfile.vahPrice,
        color: '#3b82f6',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: 'VAH',
      });
      candleSeries.createPriceLine({
        price: volumeProfile.valPrice,
        color: '#3b82f6',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: 'VAL',
      });
    }

    for (const marker of drawings) {
      if (Number.isFinite(marker.price) && marker.price > 0) {
        candleSeries.createPriceLine({
          price: marker.price,
          color: marker.kind === 'SUPPLY_ZONE' ? '#ef4444' : marker.kind === 'NAKED_POC' ? '#f59e0b' : '#a855f7',
          lineWidth: 1,
          lineStyle: 1,
          axisLabelVisible: true,
          title: marker.label,
        });
      }
    }

    chart.timeScale().fitContent();

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
          chart.applyOptions({
            width: entry.contentRect.width,
            height: entry.contentRect.height,
          });
        }
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [candles, volumeProfile, drawings]);

  const statusTone =
    feedStatus === 'LIVE'
      ? 'text-emerald-400'
      : feedStatus === 'REST_POLLING'
        ? 'text-sky-400'
        : feedStatus === 'DELAYED' || feedStatus === 'STALE'
          ? 'text-amber-400'
          : feedStatus === 'DATA_UNAVAILABLE'
            ? 'text-red-400'
            : 'text-[#64748b]';

  const statusText =
    feedStatus === 'LIVE'
      ? 'LIVE STREAM'
      : feedStatus === 'REST_POLLING'
        ? 'REST POLLING'
        : feedStatus === 'STALE'
          ? 'STALE DATA'
          : feedStatus === 'DELAYED'
            ? 'DELAYED (>5s)'
            : feedStatus === 'DATA_UNAVAILABLE'
              ? 'DATA UNAVAILABLE'
              : feedStatus === 'NOT_CONFIGURED'
                ? 'NOT CONFIGURED'
                : 'DISCONNECTED — NO LIVE STREAM';

  return (
    <div className="flex flex-col bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#1e293b]">
        <div className="flex items-center gap-2 text-xs text-[#94a3b8]">
          <span className="font-display font-semibold text-sm text-[#e6edf5]">{symbol}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{timeframe}</span>
          <span aria-hidden="true">·</span>
          <span>Lightweight Charts OHLCV + Value Area</span>
        </div>
        <span className={`font-mono text-xs ${statusTone}`}>{statusText}</span>
      </div>

      {candles.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-[280px] px-6 text-center bg-[#0b1019]">
          <p className="text-sm font-medium text-[#e6edf5]">No Normalized Candles Yet</p>
          <p className="mt-1.5 max-w-md text-xs text-[#94a3b8]">
            DATA UNAVAILABLE — Connect official Binance Futures or Bybit Perpetual public WebSocket streams (no API key required) to display verified market candles.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            {onConnectLive && (
              <button
                type="button"
                onClick={onConnectLive}
                className="px-4 py-2 text-xs font-medium text-white bg-[#2563eb] hover:bg-[#1d4ed8] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Connect Public Streams
              </button>
            )}
          </div>
        </div>
      ) : (
        <div ref={containerRef} className="w-full h-[280px] bg-[#0b1019]" />
      )}
    </div>
  );
}
