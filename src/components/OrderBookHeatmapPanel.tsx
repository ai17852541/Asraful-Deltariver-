import { useEffect, useState } from 'react';
import type {
  ExchangeCode,
  LiquiditySweepEvent,
  OrderBookSnapshot,
} from '../types/trading.ts';

interface OrderBookHeatmapPanelProps {
  orderBook: OrderBookSnapshot | null;
  exchange?: ExchangeCode;
  symbol?: string;
  liquiditySweeps?: LiquiditySweepEvent[];
  onFetchOrderBookReplay?: (exchange: ExchangeCode, symbol: string) => Promise<OrderBookSnapshot[]>;
  compact?: boolean;
}

type BookViewTab = 'DEPTH' | 'WALLS_ZONES' | 'SWEEPS_REPLAY';

export function OrderBookHeatmapPanel({
  orderBook,
  exchange = 'BINANCE_FUTURES',
  symbol = 'BTCUSDT',
  liquiditySweeps = [],
  onFetchOrderBookReplay,
  compact = false,
}: OrderBookHeatmapPanelProps) {
  const [tab, setTab] = useState<BookViewTab>('DEPTH');
  const [replaySnapshots, setReplaySnapshots] = useState<OrderBookSnapshot[]>([]);
  const [replayIndex, setReplayIndex] = useState<number>(0);
  const [replayActive, setReplayActive] = useState<boolean>(false);
  const [replayLoading, setReplayLoading] = useState<boolean>(false);

  // Keep a small client buffer if user inspects replay mid-session
  useEffect(() => {
    if (!orderBook) return;
    setReplaySnapshots((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.timestampMs === orderBook.timestampMs && last.sequenceId === orderBook.sequenceId) {
        return prev;
      }
      const next = [...prev, orderBook];
      return next.length > 60 ? next.slice(next.length - 60) : next;
    });
  }, [orderBook]);

  const handleLoadReplay = async () => {
    if (!onFetchOrderBookReplay) {
      setReplayActive(true);
      setReplayIndex(Math.max(0, replaySnapshots.length - 1));
      return;
    }
    setReplayLoading(true);
    try {
      const fetched = await onFetchOrderBookReplay(exchange, symbol);
      if (fetched.length > 0) {
        setReplaySnapshots(fetched);
        setReplayIndex(fetched.length - 1);
      }
      setReplayActive(true);
    } finally {
      setReplayLoading(false);
    }
  };

  const displayedBook =
    replayActive && replaySnapshots.length > 0
      ? replaySnapshots[Math.min(replayIndex, replaySnapshots.length - 1)]
      : orderBook;

  if (!displayedBook) {
    return (
      <div className="flex flex-col bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
        <div className="flex items-center justify-between border-b border-[#1e293b] pb-2.5">
          <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Order Book &amp; Liquidity Engine</h3>
          <span className="font-mono text-xs text-[#64748b]">L2 DISCONNECTED</span>
        </div>
        <div className="py-10 text-center text-xs text-[#94a3b8]">
          No L2 depth snapshots available. Connect Binance Futures or Bybit Perpetual WebSocket feeds or load the DEMO layout sample.
        </div>
      </div>
    );
  }

  const imbPct = Math.round(((displayedBook.orderBookImbalance + 1) / 2) * 100);
  const askLevels = displayedBook.asks.slice(-(compact ? 5 : 10));
  const bidLevels = displayedBook.bids.slice(0, compact ? 5 : 10);
  const restingWalls = displayedBook.largeRestingOrders ?? [];
  const zones = displayedBook.liquidityZones ?? [];

  return (
    <div className="flex flex-col bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1e293b]">
        <div className="flex items-center gap-2">
          <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Order Book &amp; Liquidity Heatmap</h3>
          <span
            className={`font-mono text-[11px] ${
              displayedBook.syncStatus === 'RESYNC_REQUIRED' ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {displayedBook.syncStatus ?? 'SYNCED'}
          </span>
        </div>
        <span className="font-mono text-xs text-[#94a3b8]">
          Spread {displayedBook.spreadBps} bps
          {displayedBook.sequenceId ? ` · #${displayedBook.sequenceId}` : ''}
        </span>
      </div>

      {/* Imbalance & Liquidity Concentration Summary */}
      <div className="px-3 py-2 border-b border-[#1e293b] bg-[#0b1019] space-y-1.5 text-[11px] font-mono">
        <div className="flex items-center justify-between text-[#94a3b8]">
          <span className="text-emerald-400">
            Bid ${(displayedBook.bidDepthNotionalUsd / 1000).toFixed(0)}k ({displayedBook.top3BidConcentrationPct}% Top3)
          </span>
          <span className="text-[#e6edf5]">
            OBI {displayedBook.orderBookImbalance >= 0 ? '+' : ''}
            {displayedBook.orderBookImbalance.toFixed(2)}
          </span>
          <span className="text-red-400">
            Ask ${(displayedBook.askDepthNotionalUsd / 1000).toFixed(0)}k ({displayedBook.top3AskConcentrationPct}% Top3)
          </span>
        </div>
        <div className="h-1.5 w-full bg-[#151e2e] rounded-full overflow-hidden flex">
          <div className="h-full bg-emerald-500/75" style={{ width: `${imbPct}%` }} />
          <div className="h-full bg-red-500/75" style={{ width: `${100 - imbPct}%` }} />
        </div>
      </div>

      {/* Sub-Tabs */}
      {!compact && (
        <div className="px-3 py-1.5 border-b border-[#1e293b] bg-[#090d14] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'DEPTH', label: 'Depth Heatmap' },
                { id: 'WALLS_ZONES', label: `Resting Walls (${restingWalls.length})` },
                { id: 'SWEEPS_REPLAY', label: `Sweeps (${liquiditySweeps.length}) & Replay` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  tab === t.id ? 'bg-[#1e293b] text-[#e6edf5]' : 'text-[#64748b] hover:text-[#e6edf5]'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {replayActive && (
            <button
              type="button"
              onClick={() => setReplayActive(false)}
              className="text-amber-400 hover:text-amber-300 cursor-pointer"
            >
              Exit Replay
            </button>
          )}
        </div>
      )}

      {tab === 'WALLS_ZONES' && !compact ? (
        <div className="p-3 space-y-3 text-xs">
          <div className="px-2.5 py-1.5 bg-[#090d14] border border-amber-500/30 rounded font-mono text-[11px] text-amber-300">
            RESTING LIQUIDITY ONLY — Passive limit walls on book, NOT executed whale trades.
          </div>

          <div>
            <div className="text-[11px] font-mono text-[#64748b] mb-1">Large Resting Orders</div>
            {restingWalls.length === 0 ? (
              <div className="text-[#94a3b8] text-xs py-2">No oversized resting walls above threshold.</div>
            ) : (
              <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded bg-[#0b1019] font-mono">
                {restingWalls.slice(0, 8).map((wall) => (
                  <div key={`${wall.side}-${wall.price}`} className="px-3 py-1.5 flex items-center justify-between">
                    <span className={wall.side === 'BID_WALL' ? 'text-emerald-400' : 'text-red-400'}>
                      {wall.side} · {wall.price}
                    </span>
                    <span className="text-[#94a3b8]">{wall.distanceBps} bps</span>
                    <span className="text-[#e6edf5]">${Math.round(wall.notionalUsd).toLocaleString('en-US')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className="text-[11px] font-mono text-[#64748b] mb-1">Aggregated Liquidity Zones</div>
            <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded bg-[#0b1019] font-mono">
              {zones.map((z) => (
                <div key={z.side} className="px-3 py-1.5 flex items-center justify-between">
                  <span className={z.side === 'BID_ZONE' ? 'text-emerald-400' : 'text-red-400'}>
                    {z.side}
                  </span>
                  <span className="text-[#94a3b8]">
                    {z.startPrice}–{z.endPrice} (Peak {z.peakPrice})
                  </span>
                  <span className="text-[#e6edf5]">${Math.round(z.totalNotionalUsd).toLocaleString('en-US')}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : tab === 'SWEEPS_REPLAY' && !compact ? (
        <div className="p-3 space-y-3 text-xs">
          <div className="p-2.5 bg-[#0b1019] border border-[#1e293b] rounded space-y-2 font-mono">
            <div className="flex items-center justify-between">
              <span className="text-[#e6edf5]">Historical Order Book Replay</span>
              <button
                type="button"
                disabled={replayLoading}
                onClick={() => void handleLoadReplay()}
                className="px-2.5 py-1 bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white rounded text-[11px] cursor-pointer"
              >
                {replayLoading ? 'Loading...' : `Inspect L2 History (${replaySnapshots.length})`}
              </button>
            </div>
            {replaySnapshots.length > 0 && (
              <div className="flex items-center gap-3 text-[11px] text-[#94a3b8]">
                <input
                  type="range"
                  min={0}
                  max={replaySnapshots.length - 1}
                  value={replayActive ? replayIndex : replaySnapshots.length - 1}
                  onChange={(e) => {
                    setReplayActive(true);
                    setReplayIndex(Number(e.target.value));
                  }}
                  className="flex-1 accent-blue-500 cursor-pointer"
                />
                <span>
                  Frame {(replayActive ? replayIndex : replaySnapshots.length - 1) + 1}/{replaySnapshots.length}
                </span>
              </div>
            )}
          </div>

          <div>
            <div className="text-[11px] font-mono text-[#64748b] mb-1">Detected Liquidity Sweeps</div>
            {liquiditySweeps.length === 0 ? (
              <div className="text-[#94a3b8] text-xs py-2">
                No multi-level L2 sweeps detected in active stream yet.
              </div>
            ) : (
              <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded bg-[#0b1019] font-mono">
                {liquiditySweeps.slice(0, 8).map((sw, idx) => (
                  <div key={`${sw.timestampMs}-${idx}`} className="px-3 py-1.5 flex items-center justify-between">
                    <span className={sw.direction === 'UPSIDE_SWEEP' ? 'text-emerald-400' : 'text-red-400'}>
                      {sw.direction} ({sw.clearedLevels} lvls)
                    </span>
                    <span className="text-[#94a3b8]">
                      {sw.priceFrom} → {sw.priceTo}
                    </span>
                    <span className="text-[#e6edf5]">${Math.round(sw.notionalClearedUsd).toLocaleString('en-US')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-4 px-3 py-1.5 text-[11px] font-mono text-[#64748b] border-b border-[#1e293b]">
            <span>Price</span>
            <span className="text-right">Size</span>
            <span className="text-right">Δ Liq</span>
            <span className="text-right">Notional</span>
          </div>

          <div className="divide-y divide-[#151e2e] text-xs font-mono">
            {askLevels.map((level) => {
              const delta = level.deltaSize ?? 0;
              return (
                <div key={`ask-${level.price}`} className="relative grid grid-cols-4 px-3 py-1 items-center">
                  <div
                    className="absolute inset-y-0 right-0 bg-red-500/20 pointer-events-none"
                    style={{ width: `${Math.round(level.liquidityIntensity * 100)}%` }}
                  />
                  <span className="relative text-red-400">{level.price}</span>
                  <span className="relative text-right text-[#e6edf5]">{level.size}</span>
                  <span className={`relative text-right ${delta > 0 ? 'text-emerald-400' : delta < 0 ? 'text-red-400' : 'text-[#64748b]'}`}>
                    {delta === 0 ? '0' : `${delta > 0 ? '+' : ''}${delta}`}
                  </span>
                  <span className="relative text-right text-[#94a3b8]">
                    ${(level.notionalUsd / 1000).toFixed(0)}k
                  </span>
                </div>
              );
            })}

            <div className="flex items-center justify-between px-3 py-1.5 bg-[#0b1019] text-[11px] text-[#94a3b8]">
              <span>Best Bid {displayedBook.bestBid}</span>
              <span>Best Ask {displayedBook.bestAsk}</span>
            </div>

            {bidLevels.map((level) => {
              const delta = level.deltaSize ?? 0;
              return (
                <div key={`bid-${level.price}`} className="relative grid grid-cols-4 px-3 py-1 items-center">
                  <div
                    className="absolute inset-y-0 right-0 bg-emerald-500/20 pointer-events-none"
                    style={{ width: `${Math.round(level.liquidityIntensity * 100)}%` }}
                  />
                  <span className="relative text-emerald-400">{level.price}</span>
                  <span className="relative text-right text-[#e6edf5]">{level.size}</span>
                  <span className={`relative text-right ${delta > 0 ? 'text-emerald-400' : delta < 0 ? 'text-red-400' : 'text-[#64748b]'}`}>
                    {delta === 0 ? '0' : `${delta > 0 ? '+' : ''}${delta}`}
                  </span>
                  <span className="relative text-right text-[#94a3b8]">
                    ${(level.notionalUsd / 1000).toFixed(0)}k
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
