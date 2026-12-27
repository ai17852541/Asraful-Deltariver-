import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pause, Play, RefreshCw, SkipBack, SkipForward } from 'lucide-react';
import type { ExchangeCode, OrderBookSnapshot } from '../../types/trading.ts';
import { computeDomAnalytics } from '../../engine/advancedOrderFlowAnalytics.ts';

interface DomReplayResponse {
  exchange: ExchangeCode;
  symbol: string;
  totalFrames: number;
  earliestMs: number | null;
  latestMs: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  minSpreadBps: number | null;
  maxSpreadBps: number | null;
  peakBidNotionalUsd: number;
  peakAskNotionalUsd: number;
  snapshots: OrderBookSnapshot[];
}

interface AdvancedDomReplayPanelProps {
  exchange: ExchangeCode;
  symbol: string;
  liveHistory: OrderBookSnapshot[];
}

export function AdvancedDomReplayPanel({
  exchange,
  symbol,
  liveHistory,
}: AdvancedDomReplayPanelProps) {
  const [serverSummary, setServerSummary] = useState<DomReplayResponse | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<1 | 2 | 4>(1);
  const [frameIdx, setFrameIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const [minTotalUsd, setMinTotalUsd] = useState(0);
  const [minIncUsd, setMinIncUsd] = useState(0);
  const [minWithUsd, setMinWithUsd] = useState(0);

  const loadServerHistory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/parity/dom-history?exchange=${encodeURIComponent(exchange)}&symbol=${encodeURIComponent(symbol)}&limit=120`
      );
      if (res.ok) {
        const data = (await res.json()) as DomReplayResponse;
        setServerSummary(data);
        if (data.snapshots.length > 0) {
          setFrameIdx(data.snapshots.length - 1);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [exchange, symbol]);

  useEffect(() => {
    void loadServerHistory();
  }, [loadServerHistory]);

  const frames =
    serverSummary && serverSummary.snapshots.length >= liveHistory.length
      ? serverSummary.snapshots
      : liveHistory;

  const safeIdx = Math.max(0, Math.min(Math.max(0, frames.length - 1), frameIdx));
  const currentFrame = frames[safeIdx] ?? null;
  const previousFrame = safeIdx > 0 ? frames[safeIdx - 1] ?? null : null;

  const domAnalytics = useMemo(
    () =>
      computeDomAnalytics(currentFrame, previousFrame, {
        minTotalNotionalUsd: minTotalUsd,
        minIncrementNotionalUsd: minIncUsd,
        minWithdrawalNotionalUsd: minWithUsd,
      }),
    [currentFrame, previousFrame, minTotalUsd, minIncUsd, minWithUsd]
  );

  useEffect(() => {
    if (!playing || frames.length <= 1) return;
    const intervalMs = Math.round(700 / speed);
    const id = setInterval(() => {
      setFrameIdx((prev) => {
        if (prev + 1 >= frames.length) {
          setPlaying(false);
          return frames.length - 1;
        }
        return prev + 1;
      });
    }, intervalMs);
    return () => clearInterval(id);
  }, [playing, speed, frames.length]);

  const windowFrames = frames.slice(Math.max(0, safeIdx - 29), safeIdx + 1);

  return (
    <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2.5 font-mono text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-[#f8fafc] font-semibold">
            Historical DOM Heatmap, VoLO &amp; Replay ({frames.length} real L2 frames)
          </span>
          {serverSummary && serverSummary.totalFrames > 0 && (
            <span className="text-[#94a3b8] text-[10px]">
              Spread {serverSummary.minSpreadBps}–{serverSummary.maxSpreadBps} bps · Peak Bid $
              {serverSummary.peakBidNotionalUsd.toLocaleString('en-US')} · Peak Ask $
              {serverSummary.peakAskNotionalUsd.toLocaleString('en-US')}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => void loadServerHistory()}
          className="px-2 py-1 rounded bg-[#090d14] border border-[#1e293b] text-[#94a3b8] hover:text-white flex items-center gap-1 text-[10px] cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Sync L2 Archive</span>
        </button>
      </div>

      {frames.length === 0 ? (
        <div className="p-5 text-center text-[#64748b] border border-dashed border-[#1e293b] rounded">
          No recorded L2 order-book snapshots yet for {exchange} {symbol}. Keep the live feed connected to record genuine heatmap replay frames.
        </div>
      ) : (
        <>
          {/* Transport & Scrubber */}
          <div className="flex flex-wrap items-center gap-2 bg-[#090d14] border border-[#1e293b] rounded px-2.5 py-1.5">
            <button
              type="button"
              onClick={() => setFrameIdx(Math.max(0, safeIdx - 1))}
              className="p-1 rounded hover:bg-[#172235] text-[#cbd5e1] cursor-pointer"
              title="Step Back"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (!playing && safeIdx >= frames.length - 1) setFrameIdx(0);
                setPlaying((v) => !v);
              }}
              className="px-2 py-0.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white flex items-center gap-1 cursor-pointer"
            >
              {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              <span>{playing ? 'Pause' : 'Play'}</span>
            </button>
            <button
              type="button"
              onClick={() => setFrameIdx(Math.min(frames.length - 1, safeIdx + 1))}
              className="p-1 rounded hover:bg-[#172235] text-[#cbd5e1] cursor-pointer"
              title="Step Forward"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            <div className="flex items-center gap-1 border-l border-[#1e293b] pl-2">
              {([1, 2, 4] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                    speed === s ? 'bg-[#1e293b] text-sky-300' : 'text-[#64748b] hover:text-[#e6edf5]'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>

            <input
              type="range"
              min={0}
              max={Math.max(0, frames.length - 1)}
              value={safeIdx}
              onChange={(e) => {
                setPlaying(false);
                setFrameIdx(Number(e.target.value));
              }}
              className="flex-1 min-w-[120px] accent-[#3b82f6] cursor-pointer"
            />
            <span className="text-[#94a3b8] tabular-nums whitespace-nowrap">
              {safeIdx + 1}/{frames.length} ·{' '}
              {currentFrame ? new Date(currentFrame.timestampMs).toISOString().slice(11, 19) + ' UTC' : '—'}
            </span>
          </div>

          {/* VoLO & L2 Volume Filter Controls */}
          <div className="bg-[#090d14] border border-[#1e293b] rounded p-2 space-y-1.5 text-[10px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-amber-300 font-semibold">
                VoLO (Resting Limit Liquidity Only · Not Executed Volume)
              </span>
              <span className="text-[#94a3b8]">
                Single-Order / Avg-Order Size: <span className="text-amber-400">DATA UNAVAILABLE (L2 aggregated)</span>
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 text-[#cbd5e1]">
              <div>
                <span className="text-[#64748b]">Bid/Ask Share:</span>{' '}
                <span className="text-emerald-400">{domAnalytics.volo.bidSharePct}%</span> /{' '}
                <span className="text-red-400">{domAnalytics.volo.askSharePct}%</span>
              </div>
              <div>
                <span className="text-[#64748b]">Avg Bid Lvl:</span>{' '}
                ${domAnalytics.volo.avgBidLevelNotionalUsd.toLocaleString('en-US')}
              </div>
              <div>
                <span className="text-[#64748b]">Avg Ask Lvl:</span>{' '}
                ${domAnalytics.volo.avgAskLevelNotionalUsd.toLocaleString('en-US')}
              </div>
              <div>
                <span className="text-[#64748b]">L2 Inc:</span>{' '}
                <span className="text-emerald-400">+${domAnalytics.totalIncrementNotionalUsd.toLocaleString('en-US')}</span>
              </div>
              <div>
                <span className="text-[#64748b]">L2 With:</span>{' '}
                <span className="text-red-400">-${domAnalytics.totalWithdrawalNotionalUsd.toLocaleString('en-US')}</span>
              </div>
              <div>
                <span className="text-[#64748b]">Absorb Lvls:</span>{' '}
                <span className="text-sky-300">{domAnalytics.absorptionEvents.length}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#151e2e]">
              <label className="flex items-center gap-1 text-[#94a3b8]">
                <span>Min Total $</span>
                <input
                  type="number"
                  min={0}
                  value={minTotalUsd}
                  onChange={(e) => setMinTotalUsd(Math.max(0, Number(e.target.value) || 0))}
                  className="w-20 px-1.5 py-0.5 bg-[#0f1622] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>
              <label className="flex items-center gap-1 text-[#94a3b8]">
                <span>Min Increment $</span>
                <input
                  type="number"
                  min={0}
                  value={minIncUsd}
                  onChange={(e) => setMinIncUsd(Math.max(0, Number(e.target.value) || 0))}
                  className="w-20 px-1.5 py-0.5 bg-[#0f1622] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>
              <label className="flex items-center gap-1 text-[#94a3b8]">
                <span>Min Withdrawal $</span>
                <input
                  type="number"
                  min={0}
                  value={minWithUsd}
                  onChange={(e) => setMinWithUsd(Math.max(0, Number(e.target.value) || 0))}
                  className="w-20 px-1.5 py-0.5 bg-[#0f1622] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>
              <span className="text-[#64748b]">Matched levels: {domAnalytics.levels.length}</span>
            </div>
          </div>

          {/* Heatmap Grid (Time x Price Buckets) */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-3">
            <div className="lg:col-span-3 flex items-end gap-0.5 overflow-x-auto pb-1 bg-[#090d14] border border-[#1e293b] rounded p-2">
              {windowFrames.map((snap, idx) => (
                <div
                  key={`${snap.timestampMs}-${idx}`}
                  onClick={() => setFrameIdx(Math.max(0, safeIdx - windowFrames.length + 1 + idx))}
                  className={`w-6 shrink-0 space-y-0.5 cursor-pointer rounded-xs p-0.5 ${
                    idx === windowFrames.length - 1 ? 'ring-1 ring-sky-400' : ''
                  }`}
                >
                  {[...snap.asks.slice(0, 6).reverse(), ...snap.bids.slice(0, 6)].map((lvl, lIdx) => {
                    const dimmed = minTotalUsd > 0 && lvl.notionalUsd < minTotalUsd;
                    return (
                      <div
                        key={lIdx}
                        title={`${lvl.price} · Size ${lvl.size} · $${Math.round(lvl.notionalUsd).toLocaleString('en-US')}`}
                        className="h-2.5 rounded-[1px]"
                        style={{
                          opacity: dimmed ? 0.12 : 1,
                          backgroundColor:
                            lIdx < 6
                              ? `rgba(239, 68, 68, ${Math.max(0.12, lvl.liquidityIntensity)})`
                              : `rgba(16, 185, 129, ${Math.max(0.12, lvl.liquidityIntensity)})`,
                        }}
                      />
                    );
                  })}
                  <div className="text-[8px] text-[#64748b] text-center">
                    {new Date(snap.timestampMs).toISOString().slice(14, 19)}
                  </div>
                </div>
              ))}
            </div>

            {currentFrame && (
              <div className="bg-[#090d14] border border-[#1e293b] rounded p-2.5 space-y-1 text-[10px]">
                <div className="text-[#f8fafc] font-semibold">Frame Snapshot</div>
                <div className="flex justify-between">
                  <span className="text-[#64748b]">Best Ask / Bid:</span>
                  <span className="text-[#e6edf5]">{currentFrame.bestAsk} / {currentFrame.bestBid}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748b]">Spread:</span>
                  <span className="text-sky-300">{currentFrame.spreadBps} bps</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748b]">OBI:</span>
                  <span className={currentFrame.orderBookImbalance >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                    {currentFrame.orderBookImbalance.toFixed(3)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748b]">Bid Depth:</span>
                  <span className="text-emerald-300">${Math.round(currentFrame.bidDepthNotionalUsd).toLocaleString('en-US')}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748b]">Ask Depth:</span>
                  <span className="text-red-300">${Math.round(currentFrame.askDepthNotionalUsd).toLocaleString('en-US')}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64748b]">Walls:</span>
                  <span className="text-amber-300">{currentFrame.largeRestingOrders?.length ?? 0} resting</span>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
