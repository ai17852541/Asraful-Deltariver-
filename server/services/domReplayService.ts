import type { ExchangeCode, OrderBookSnapshot } from '../../src/types/trading.ts';
import type { OrderFlowAggregator } from '../market/orderFlowAggregator.ts';

export interface DomHeatmapSummary {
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

export function buildDomHeatmapSummary(
  exchange: ExchangeCode,
  symbol: string,
  rawSnapshots: OrderBookSnapshot[],
  limit = 120
): DomHeatmapSummary {
  const snapshots = [...rawSnapshots]
    .sort((a, b) => a.timestampMs - b.timestampMs)
    .slice(-Math.max(1, Math.min(200, limit)));

  if (snapshots.length === 0) {
    return {
      exchange,
      symbol,
      totalFrames: 0,
      earliestMs: null,
      latestMs: null,
      minPrice: null,
      maxPrice: null,
      minSpreadBps: null,
      maxSpreadBps: null,
      peakBidNotionalUsd: 0,
      peakAskNotionalUsd: 0,
      snapshots: [],
    };
  }

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let minSpreadBps = Infinity;
  let maxSpreadBps = -Infinity;
  let peakBidNotionalUsd = 0;
  let peakAskNotionalUsd = 0;

  for (const snap of snapshots) {
    if (Number.isFinite(snap.spreadBps)) {
      minSpreadBps = Math.min(minSpreadBps, snap.spreadBps);
      maxSpreadBps = Math.max(maxSpreadBps, snap.spreadBps);
    }
    for (const b of snap.bids) {
      minPrice = Math.min(minPrice, b.price);
      maxPrice = Math.max(maxPrice, b.price);
      peakBidNotionalUsd = Math.max(peakBidNotionalUsd, b.notionalUsd);
    }
    for (const a of snap.asks) {
      minPrice = Math.min(minPrice, a.price);
      maxPrice = Math.max(maxPrice, a.price);
      peakAskNotionalUsd = Math.max(peakAskNotionalUsd, a.notionalUsd);
    }
  }

  return {
    exchange,
    symbol,
    totalFrames: snapshots.length,
    earliestMs: snapshots[0].timestampMs,
    latestMs: snapshots[snapshots.length - 1].timestampMs,
    minPrice: Number.isFinite(minPrice) ? minPrice : null,
    maxPrice: Number.isFinite(maxPrice) ? maxPrice : null,
    minSpreadBps: Number.isFinite(minSpreadBps) ? Number(minSpreadBps.toFixed(2)) : null,
    maxSpreadBps: Number.isFinite(maxSpreadBps) ? Number(maxSpreadBps.toFixed(2)) : null,
    peakBidNotionalUsd: Math.round(peakBidNotionalUsd),
    peakAskNotionalUsd: Math.round(peakAskNotionalUsd),
    snapshots,
  };
}

export function getDomReplayFromAggregator(
  aggregator: OrderFlowAggregator,
  exchange: ExchangeCode,
  symbol: string,
  limit = 120
): DomHeatmapSummary {
  const history = aggregator.getOrderBookHistory(exchange, symbol);
  return buildDomHeatmapSummary(exchange, symbol, history, limit);
}
