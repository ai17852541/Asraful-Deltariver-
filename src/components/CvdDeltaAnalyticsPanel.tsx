import { useEffect, useRef } from 'react';
import type { DeltaAnalyticsSummary, FeedStatus } from '../types/trading.ts';

interface CvdDeltaAnalyticsPanelProps {
  analytics: DeltaAnalyticsSummary;
  feedStatus: FeedStatus;
}

export function CvdDeltaAnalyticsPanel({ analytics, feedStatus }: CvdDeltaAnalyticsPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container || analytics.series.length === 0) return;

    const render = () => {
      const dpr = window.devicePixelRatio || 1;
      const width = container.clientWidth;
      const height = 210;

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0b1019';
      ctx.fillRect(0, 0, width, height);

      const series = analytics.series.slice(-40);
      const padLeft = 10;
      const padRight = 56;
      const padTop = 16;
      const padBottom = 18;
      const plotW = Math.max(120, width - padLeft - padRight);
      const plotH = height - padTop - padBottom;

      const maxAbsDelta = Math.max(1, ...series.map((p) => Math.abs(p.delta)));
      const cvdVals = series.flatMap((p) => [p.cumulativeCvd, p.sessionCvd, p.rollingCvd]);
      const minCvd = Math.min(0, ...cvdVals);
      const maxCvd = Math.max(0, ...cvdVals);
      const cvdSpan = Math.max(1, maxCvd - minCvd);

      const midY = padTop + plotH * 0.5;
      const barW = Math.max(3, (plotW / series.length) * 0.58);
      const stepX = plotW / series.length;

      // Zero baseline
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padLeft, midY);
      ctx.lineTo(padLeft + plotW, midY);
      ctx.stroke();

      // Delta histogram bars
      series.forEach((pt, idx) => {
        const x = padLeft + idx * stepX + (stepX - barW) * 0.5;
        const barH = (Math.abs(pt.delta) / maxAbsDelta) * (plotH * 0.42);
        const y = pt.delta >= 0 ? midY - barH : midY;
        ctx.fillStyle = pt.delta >= 0 ? 'rgba(16, 185, 129, 0.42)' : 'rgba(239, 68, 68, 0.42)';
        ctx.fillRect(x, y, barW, Math.max(1, barH));
      });

      const drawLine = (values: number[], color: string, dashed = false) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        if (dashed) ctx.setLineDash([4, 3]);
        ctx.beginPath();
        values.forEach((val, idx) => {
          const x = padLeft + idx * stepX + stepX * 0.5;
          const y = padTop + plotH - ((val - minCvd) / cvdSpan) * plotH;
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();
      };

      drawLine(series.map((s) => s.cumulativeCvd), '#3b82f6');
      drawLine(series.map((s) => s.sessionCvd), '#f59e0b');
      drawLine(series.map((s) => s.rollingCvd), '#94a3b8', true);

      // Right scale labels
      ctx.fillStyle = '#64748b';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(maxCvd.toFixed(1), width - 6, padTop + 8);
      ctx.fillText(minCvd.toFixed(1), width - 6, padTop + plotH);
    };

    render();
    const observer = new ResizeObserver(render);
    observer.observe(container);
    return () => observer.disconnect();
  }, [analytics]);

  const hasData = analytics.series.length > 0;

  return (
    <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[#1e293b]">
        <div className="flex items-center gap-2 text-xs text-[#94a3b8]">
          <h3 className="font-display text-sm font-semibold text-[#e6edf5]">CVD & Delta Analytics Engine</h3>
          <span aria-hidden="true">·</span>
          <span>Cumulative · Session (UTC) · Rolling ({analytics.rollingWindow}) · Z-Score · Momentum</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px]">
          <span className="text-[#3b82f6]">— Cum CVD</span>
          <span className="text-amber-400">— Session CVD</span>
          <span className="text-[#94a3b8]">-- Rolling CVD</span>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[#1e293b] border-b border-[#1e293b] text-xs">
        <div className="px-3.5 py-2.5">
          <div className="text-[#64748b]">Cumulative CVD</div>
          <div className={`mt-0.5 font-mono font-semibold ${!hasData ? 'text-[#64748b]' : analytics.cumulativeCvd < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            {hasData ? analytics.cumulativeCvd.toFixed(2) : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[#64748b]">Session CVD</div>
          <div className={`mt-0.5 font-mono font-semibold ${!hasData ? 'text-[#64748b]' : analytics.sessionCvd < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            {hasData ? analytics.sessionCvd.toFixed(2) : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[#64748b]">Rolling CVD ({analytics.rollingWindow})</div>
          <div className={`mt-0.5 font-mono font-semibold ${!hasData ? 'text-[#64748b]' : analytics.rollingCvd < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            {hasData ? analytics.rollingCvd.toFixed(2) : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[#64748b]">Delta Z-Score</div>
          <div className={`mt-0.5 font-mono font-semibold ${!hasData ? 'text-[#64748b]' : Math.abs(analytics.deltaZScore) >= 1.5 ? 'text-amber-400' : 'text-[#e6edf5]'}`}>
            {hasData ? analytics.deltaZScore.toFixed(2) : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[#64748b]">Delta Momentum</div>
          <div className={`mt-0.5 font-mono font-semibold ${!hasData ? 'text-[#64748b]' : analytics.deltaMomentum < 0 ? 'text-red-400' : 'text-emerald-400'}`}>
            {hasData ? `${analytics.deltaMomentum >= 0 ? '+' : ''}${analytics.deltaMomentum.toFixed(2)}` : '--'}
          </div>
        </div>
        <div className="px-3.5 py-2.5">
          <div className="text-[#64748b]">Aggression Bias</div>
          <div
            className={`mt-0.5 font-mono font-semibold ${
              analytics.aggressionBias === 'AGGRESSIVE_BUYERS'
                ? 'text-emerald-400'
                : analytics.aggressionBias === 'AGGRESSIVE_SELLERS'
                  ? 'text-red-400'
                  : 'text-[#94a3b8]'
            }`}
          >
            {hasData ? analytics.aggressionBias.replace('_', ' ') : 'UNAVAILABLE'}
          </div>
        </div>
      </div>

      {!hasData ? (
        <div className="py-10 px-6 text-center text-xs text-[#94a3b8] bg-[#0b1019]">
          {feedStatus === 'DISCONNECTED'
            ? 'No active trade candles. Connect Binance Futures / Bybit Perpetual feeds or load DEMO sample to compute Session CVD, Rolling CVD, Delta Z-Score, and Aggression.'
            : 'Waiting for first completed trade bar...'}
        </div>
      ) : (
        <div className="space-y-0">
          <div ref={containerRef} className="w-full h-[210px] bg-[#0b1019] border-b border-[#1e293b]">
            <canvas ref={canvasRef} className="block w-full h-full" />
          </div>

          <div className="px-4 py-3 border-b border-[#1e293b] space-y-1.5">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-emerald-400">Aggressive Buyers {analytics.buyerAggressionPct}%</span>
              <span className="text-red-400">Aggressive Sellers {analytics.sellerAggressionPct}%</span>
            </div>
            <div className="h-2 w-full bg-red-500/40 rounded-sm overflow-hidden">
              <div
                className="h-full bg-emerald-500/75"
                style={{ width: `${analytics.buyerAggressionPct}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-[#1e293b] text-xs">
            <div className="p-3">
              <div className="font-medium text-[#e6edf5] mb-2">
                Delta Divergences ({analytics.divergences.length})
              </div>
              {analytics.divergences.length === 0 ? (
                <div className="text-[#64748b]">No bullish or bearish delta divergences in active window.</div>
              ) : (
                <div className="space-y-1.5 font-mono max-h-[120px] overflow-y-auto">
                  {analytics.divergences.slice(-5).reverse().map((div) => (
                    <div key={`${div.candleTimeMs}-${div.type}`} className="flex items-center justify-between">
                      <span className={div.type === 'BEARISH_DIVERGENCE' ? 'text-red-400' : 'text-emerald-400'}>
                        {div.type}
                      </span>
                      <span className="text-[#94a3b8]">
                        Px {div.pricePrev}→{div.priceCurr} · CVD {div.cvdPrev}→{div.cvdCurr}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-3">
              <div className="font-medium text-[#e6edf5] mb-2">
                Aggressive Buyer / Seller Z-Score Spikes ({analytics.aggressionEvents.length})
              </div>
              {analytics.aggressionEvents.length === 0 ? (
                <div className="text-[#64748b]">No |Z-Score| &ge; 1.50 aggression spikes in active window.</div>
              ) : (
                <div className="space-y-1.5 font-mono max-h-[120px] overflow-y-auto">
                  {analytics.aggressionEvents.slice(0, 5).map((ev) => (
                    <div key={`${ev.candleTimeMs}-${ev.dominantSide}`} className="flex items-center justify-between">
                      <span className={ev.dominantSide === 'AGGRESSIVE_BUYERS' ? 'text-emerald-400' : 'text-red-400'}>
                        {ev.dominantSide}
                      </span>
                      <span className="text-[#94a3b8]">
                        Z {ev.zScore} · Δ {ev.delta.toFixed(1)} · Px {ev.closePrice}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
