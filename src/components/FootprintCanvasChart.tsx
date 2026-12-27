import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import { buildHistoricalReplaySlice } from '../engine/orderFlowMath.ts';
import type { FeedStatus, FootprintCandle, PriceClusterLevel } from '../types/trading.ts';

interface FootprintCanvasChartProps {
  symbol: string;
  candles: FootprintCandle[];
  feedStatus: FeedStatus;
  enableReplayControls?: boolean;
  onFetchStoredReplay?: () => Promise<FootprintCandle[]>;
}

interface HoveredClusterInfo {
  candleTimeMs: number;
  cluster: PriceClusterLevel;
  candleDelta: number;
  candleCvd: number;
}

export function FootprintCanvasChart({
  symbol,
  candles,
  feedStatus,
  enableReplayControls = false,
  onFetchStoredReplay,
}: FootprintCanvasChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<HoveredClusterInfo | null>(null);
  const [showClusterTable, setShowClusterTable] = useState(false);

  // Historical Replay state
  const [replayActive, setReplayActive] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeedMs, setReplaySpeedMs] = useState(700);
  const [replayCandles, setReplayCandles] = useState<FootprintCandle[]>([]);
  const [replayFrame, setReplayFrame] = useState(1);
  const [replayError, setReplayError] = useState<string | null>(null);

  const sourceReplaySeries = useMemo(() => {
    if (!replayActive) return candles;
    return replayCandles.length > 0 ? replayCandles : candles;
  }, [replayActive, replayCandles, candles]);

  const displayedCandles = useMemo(() => {
    if (!replayActive) return candles;
    return buildHistoricalReplaySlice(sourceReplaySeries, replayFrame);
  }, [replayActive, sourceReplaySeries, replayFrame, candles]);

  useEffect(() => {
    if (!replayActive || !replayPlaying || sourceReplaySeries.length === 0) return;
    const timer = window.setInterval(() => {
      setReplayFrame((prev) => {
        if (prev >= sourceReplaySeries.length) {
          setReplayPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, replaySpeedMs);
    return () => window.clearInterval(timer);
  }, [replayActive, replayPlaying, replaySpeedMs, sourceReplaySeries.length]);

  const handleToggleReplay = async () => {
    if (replayActive) {
      setReplayActive(false);
      setReplayPlaying(false);
      setReplayError(null);
      return;
    }

    setReplayError(null);
    if (onFetchStoredReplay && feedStatus !== 'DISCONNECTED') {
      try {
        const stored = await onFetchStoredReplay();
        if (stored.length > 0) {
          setReplayCandles(stored);
          setReplayFrame(1);
          setReplayActive(true);
          return;
        }
      } catch (err) {
        setReplayError(err instanceof Error ? err.message : 'Unable to fetch historical replay records');
        return;
      }
    }

    if (candles.length === 0) {
      setReplayError('No recorded historical candles available for replay.');
      return;
    }
    setReplayCandles(candles);
    setReplayFrame(1);
    setReplayActive(true);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || displayedCandles.length === 0) return;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = container.clientWidth;
      const height = 340;

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0b1019';
      ctx.fillRect(0, 0, width, height);

      const priceAxisWidth = 74;
      const footerHeight = 44;
      const plotWidth = Math.max(200, width - priceAxisWidth);
      const plotHeight = height - footerHeight;

      const visibleCandles = displayedCandles.slice(-10);
      const allPrices = visibleCandles.flatMap((c) => c.clusters.map((cl) => cl.price));
      if (allPrices.length === 0) return;

      const uniquePrices = Array.from(new Set(allPrices)).sort((a, b) => b - a);
      const maxVol = Math.max(
        1,
        ...visibleCandles.flatMap((c) => c.clusters.map((cl) => Math.max(cl.bidVolume, cl.askVolume)))
      );

      const rowHeight = Math.max(12, Math.min(22, plotHeight / Math.max(1, uniquePrices.length)));
      const colWidth = plotWidth / visibleCandles.length;

      ctx.strokeStyle = '#141e2e';
      ctx.lineWidth = 1;
      uniquePrices.forEach((price, rowIdx) => {
        const y = rowIdx * rowHeight;
        if (y > plotHeight) return;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotWidth, y);
        ctx.stroke();

        ctx.fillStyle = '#64748b';
        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(price.toFixed(price >= 1000 ? 0 : 2), width - 8, y + rowHeight * 0.72);
      });

      visibleCandles.forEach((candle, colIdx) => {
        const x = colIdx * colWidth;
        const barCenter = x + colWidth * 0.5;

        ctx.strokeStyle = '#141e2e';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();

        const openIdx = uniquePrices.indexOf(candle.open);
        const closeIdx = uniquePrices.indexOf(candle.close);
        if (openIdx >= 0 && closeIdx >= 0) {
          const y1 = openIdx * rowHeight + rowHeight * 0.5;
          const y2 = closeIdx * rowHeight + rowHeight * 0.5;
          ctx.strokeStyle = candle.close >= candle.open ? 'rgba(16,185,129,0.5)' : 'rgba(239,68,68,0.5)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(barCenter, y1);
          ctx.lineTo(barCenter, y2);
          ctx.stroke();
          ctx.lineWidth = 1;
        }

        for (const cluster of candle.clusters) {
          const rowIdx = uniquePrices.indexOf(cluster.price);
          if (rowIdx < 0) continue;
          const y = rowIdx * rowHeight;
          if (y + rowHeight > plotHeight) continue;

          const halfW = (colWidth - 8) * 0.5;
          const bidAlpha = 0.14 + (cluster.bidVolume / maxVol) * 0.42;
          const askAlpha = 0.14 + (cluster.askVolume / maxVol) * 0.42;

          ctx.fillStyle = `rgba(239, 68, 68, ${bidAlpha.toFixed(2)})`;
          ctx.fillRect(x + 4, y + 1, halfW - 1, rowHeight - 2);

          ctx.fillStyle = `rgba(16, 185, 129, ${askAlpha.toFixed(2)})`;
          ctx.fillRect(x + 4 + halfW + 1, y + 1, halfW - 1, rowHeight - 2);

          if (cluster.price === candle.pocPrice) {
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = 1.25;
            ctx.strokeRect(x + 4, y + 1, colWidth - 8, rowHeight - 2);
            ctx.lineWidth = 1;
          } else if (cluster.sellImbalance || cluster.buyImbalance) {
            ctx.strokeStyle = cluster.sellImbalance ? '#ef4444' : '#10b981';
            ctx.strokeRect(x + 4, y + 1, colWidth - 8, rowHeight - 2);
          }

          if (colWidth >= 68 && rowHeight >= 14) {
            ctx.font = '10px "JetBrains Mono", monospace';
            ctx.fillStyle = '#e2e8f0';
            ctx.textAlign = 'right';
            ctx.fillText(String(Number(cluster.bidVolume.toFixed(2))), x + 4 + halfW - 4, y + rowHeight * 0.72);
            ctx.textAlign = 'left';
            ctx.fillText(String(Number(cluster.askVolume.toFixed(2))), x + 4 + halfW + 5, y + rowHeight * 0.72);
          }
        }

        ctx.fillStyle = '#0f1622';
        ctx.fillRect(x + 1, plotHeight, colWidth - 2, footerHeight);
        ctx.strokeStyle = '#1e293b';
        ctx.beginPath();
        ctx.moveTo(x, plotHeight);
        ctx.lineTo(x + colWidth, plotHeight);
        ctx.stroke();

        ctx.font = '10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillStyle = candle.delta >= 0 ? '#10b981' : '#ef4444';
        ctx.fillText(`${candle.delta >= 0 ? '+' : ''}${Number(candle.delta.toFixed(2))}`, barCenter, plotHeight + 17);
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`CVD ${Number(candle.cvd.toFixed(2))}`, barCenter, plotHeight + 34);
      });

      ctx.strokeStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(plotWidth, 0);
      ctx.lineTo(plotWidth, height);
      ctx.stroke();
    };

    render();
    const observer = new ResizeObserver(render);
    observer.observe(container);
    return () => observer.disconnect();
  }, [displayedCandles]);

  const handleMouseMove = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || displayedCandles.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    const priceAxisWidth = 74;
    const footerHeight = 44;
    const plotWidth = Math.max(200, rect.width - priceAxisWidth);
    const plotHeight = 340 - footerHeight;
    if (x < 0 || x >= plotWidth || y < 0 || y >= plotHeight) {
      setHovered(null);
      return;
    }

    const visibleCandles = displayedCandles.slice(-10);
    const allPrices = visibleCandles.flatMap((c) => c.clusters.map((cl) => cl.price));
    const uniquePrices = Array.from(new Set(allPrices)).sort((a, b) => b - a);
    const rowHeight = Math.max(12, Math.min(22, plotHeight / Math.max(1, uniquePrices.length)));
    const colWidth = plotWidth / visibleCandles.length;

    const colIdx = Math.floor(x / colWidth);
    const rowIdx = Math.floor(y / rowHeight);
    const candle = visibleCandles[colIdx];
    const price = uniquePrices[rowIdx];
    if (!candle || price === undefined) {
      setHovered(null);
      return;
    }
    const cluster = candle.clusters.find((cl) => cl.price === price);
    if (!cluster) {
      setHovered(null);
      return;
    }
    setHovered({
      candleTimeMs: candle.openTimeMs,
      cluster,
      candleDelta: candle.delta,
      candleCvd: candle.cvd,
    });
  };

  const latestCandle = displayedCandles.length > 0 ? displayedCandles[displayedCandles.length - 1] : null;

  return (
    <div className="flex flex-col bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#1e293b]">
        <div className="flex items-center gap-2 text-xs text-[#94a3b8]">
          <span className="font-display font-semibold text-sm text-[#e6edf5]">Bid x Ask Footprint Canvas</span>
          <span aria-hidden="true">·</span>
          <span>{symbol}</span>
          <span aria-hidden="true">·</span>
          <span>Diagonal &amp; Stacked Imbalance</span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {hovered ? (
            <div className="font-mono text-xs text-[#e6edf5] flex flex-wrap items-center gap-2.5">
              <span>Px {hovered.cluster.price}</span>
              <span className="text-red-400">Bid {hovered.cluster.bidVolume}</span>
              <span className="text-emerald-400">Ask {hovered.cluster.askVolume}</span>
              <span className={hovered.cluster.delta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                Δ {hovered.cluster.delta >= 0 ? '+' : ''}{hovered.cluster.delta}
              </span>
              {(hovered.cluster.buyImbalance || hovered.cluster.sellImbalance) && (
                <span className="text-amber-400">
                  {hovered.cluster.buyImbalance ? `DiagBuy ${hovered.cluster.buyRatio ?? 3}x` : `DiagSell ${hovered.cluster.sellRatio ?? 3}x`}
                </span>
              )}
            </div>
          ) : (
            <span className="font-mono text-xs text-[#64748b]">
              {replayActive
                ? `REPLAY ${replayFrame}/${sourceReplaySeries.length}`
                : feedStatus === 'DISCONNECTED'
                  ? 'Awaiting feed'
                  : `${feedStatus} · Hover cell`}
            </span>
          )}

          {displayedCandles.length > 0 && (
            <button
              type="button"
              onClick={() => setShowClusterTable((v) => !v)}
              className="px-2.5 py-1 text-[11px] font-medium bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] rounded cursor-pointer"
            >
              {showClusterTable ? 'Hide Clusters' : 'Price Clusters'}
            </button>
          )}

          {enableReplayControls && (
            <button
              type="button"
              onClick={() => void handleToggleReplay()}
              className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                replayActive
                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  : 'bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5]'
              }`}
            >
              {replayActive ? 'Exit Replay' : 'Historical Replay'}
            </button>
          )}
        </div>
      </div>

      {replayActive && (
        <div className="px-4 py-2 bg-[#0b1019] border-b border-[#1e293b] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label="Step back frame"
              onClick={() => {
                setReplayPlaying(false);
                setReplayFrame((f) => Math.max(1, f - 1));
              }}
              className="p-1.5 bg-[#1e293b] hover:bg-[#334155] rounded text-[#e6edf5] cursor-pointer"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label={replayPlaying ? 'Pause replay' : 'Play replay'}
              onClick={() => setReplayPlaying((p) => !p)}
              className="p-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] rounded text-white cursor-pointer"
            >
              {replayPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              aria-label="Step forward frame"
              onClick={() => {
                setReplayPlaying(false);
                setReplayFrame((f) => Math.min(sourceReplaySeries.length, f + 1));
              }}
              className="p-1.5 bg-[#1e293b] hover:bg-[#334155] rounded text-[#e6edf5] cursor-pointer"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Reset replay"
              onClick={() => {
                setReplayPlaying(false);
                setReplayFrame(1);
              }}
              className="p-1.5 bg-[#1e293b] hover:bg-[#334155] rounded text-[#e6edf5] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          <input
            type="range"
            min={1}
            max={Math.max(1, sourceReplaySeries.length)}
            value={replayFrame}
            onChange={(e) => {
              setReplayPlaying(false);
              setReplayFrame(Number(e.target.value));
            }}
            aria-label="Replay frame scrubber"
            className="flex-1 min-w-[140px] accent-[#3b82f6]"
          />

          <div className="flex items-center gap-1 font-mono">
            {[
              { label: '1x', ms: 700 },
              { label: '2x', ms: 350 },
              { label: '4x', ms: 175 },
            ].map((spd) => (
              <button
                key={spd.label}
                type="button"
                onClick={() => setReplaySpeedMs(spd.ms)}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  replaySpeedMs === spd.ms ? 'bg-[#1e293b] text-[#e6edf5]' : 'text-[#94a3b8]'
                }`}
              >
                {spd.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {replayError && (
        <div className="px-4 py-2 bg-[#0b1019] border-b border-red-500/30 text-xs text-red-400">
          {replayError}
        </div>
      )}

      {displayedCandles.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-[340px] px-6 text-center bg-[#0b1019]">
          <p className="text-sm font-medium text-[#e6edf5]">Footprint Renderer Ready — No Active Trade Clusters</p>
          <p className="mt-1.5 max-w-md text-xs text-[#94a3b8]">
            DATA UNAVAILABLE ({feedStatus.replace(/_/g, ' ')}) — Connect official Binance Futures or Bybit Perpetual public WebSocket streams to populate genuine Bid x Ask footprint clusters.
          </p>
        </div>
      ) : (
        <>
          <div ref={containerRef} className="w-full h-[340px] bg-[#0b1019]">
            <canvas
              ref={canvasRef}
              onMouseMove={handleMouseMove}
              onMouseLeave={() => setHovered(null)}
              className="block w-full h-full cursor-crosshair"
            />
          </div>

          {showClusterTable && latestCandle && (
            <div className="border-t border-[#1e293b] bg-[#0b1019] max-h-[210px] overflow-y-auto">
              <div className="px-4 py-2 border-b border-[#1e293b] flex items-center justify-between text-xs text-[#94a3b8]">
                <span>Latest Bar Price-Level Clusters (POC {latestCandle.pocPrice})</span>
                <span className="font-mono">{latestCandle.clusters.length} price ticks</span>
              </div>
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead>
                  <tr className="border-b border-[#1e293b] text-[#64748b]">
                    <th className="py-1.5 px-4 font-medium">Price</th>
                    <th className="py-1.5 px-4 font-medium text-right">Bid (Sell)</th>
                    <th className="py-1.5 px-4 font-medium text-right">Ask (Buy)</th>
                    <th className="py-1.5 px-4 font-medium text-right">Delta</th>
                    <th className="py-1.5 px-4 font-medium text-right">Imbalance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#151e2e]">
                  {[...latestCandle.clusters].sort((a, b) => b.price - a.price).map((cl) => (
                    <tr key={cl.price} className={cl.price === latestCandle.pocPrice ? 'bg-amber-500/10' : ''}>
                      <td className="py-1.5 px-4 text-[#e6edf5]">{cl.price}</td>
                      <td className="py-1.5 px-4 text-right text-red-400">{cl.bidVolume}</td>
                      <td className="py-1.5 px-4 text-right text-emerald-400">{cl.askVolume}</td>
                      <td className={`py-1.5 px-4 text-right ${cl.delta >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {cl.delta >= 0 ? '+' : ''}{cl.delta}
                      </td>
                      <td className="py-1.5 px-4 text-right text-amber-400">
                        {cl.buyImbalance
                          ? `DIAG BUY (${cl.buyRatio ?? 3}x)`
                          : cl.sellImbalance
                            ? `DIAG SELL (${cl.sellRatio ?? 3}x)`
                            : cl.horizontalImbalance && cl.horizontalImbalance !== 'NONE'
                              ? `VOL ${cl.horizontalImbalance}`
                              : '--'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
