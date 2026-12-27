import { enrichOrderBookAnalytics } from '../../src/engine/orderFlowMath.ts';
import type { ExchangeCode, FeedStatus, OrderBookLevel, OrderBookSnapshot } from '../../src/types/trading.ts';
import type { NormalizedTradeRecord } from '../db/types.ts';

export const LARGE_TRADE_THRESHOLD_USD = 100_000;

export class TradeDeduplicator {
  private seen = new Set<string>();
  private queue: string[] = [];
  private readonly maxCapacity: number;

  constructor(maxCapacity = 50_000) {
    this.maxCapacity = Math.max(100, maxCapacity);
  }

  /**
   * Returns true if trade is new and recorded; false if duplicate.
   */
  accept(exchange: ExchangeCode, symbol: string, exchangeTradeId: string): boolean {
    if (!exchangeTradeId) return false;
    const key = `${exchange}:${symbol}:${exchangeTradeId}`;
    if (this.seen.has(key)) {
      return false;
    }
    this.seen.add(key);
    this.queue.push(key);
    if (this.queue.length > this.maxCapacity) {
      const evicted = this.queue.shift();
      if (evicted) {
        this.seen.delete(evicted);
      }
    }
    return true;
  }

  size(): number {
    return this.seen.size;
  }

  clear(): void {
    this.seen.clear();
    this.queue = [];
  }
}

export function computeFeedStatus(
  connected: boolean,
  lastEventTimeMs: number | null,
  nowMs: number,
  delayedAfterMs = 5_000,
  staleAfterMs = 20_000
): FeedStatus {
  if (!connected || lastEventTimeMs === null) {
    return 'DISCONNECTED';
  }
  const ageMs = nowMs - lastEventTimeMs;
  if (ageMs >= staleAfterMs) {
    return 'DISCONNECTED';
  }
  if (ageMs >= delayedAfterMs) {
    return 'DELAYED';
  }
  return 'LIVE';
}

export function isStaleMarketEvent(
  eventTimeMs: number,
  nowMs: number,
  maxPastAgeMs = 30_000,
  maxFutureSkewMs = 5_000
): boolean {
  if (!Number.isFinite(eventTimeMs) || eventTimeMs <= 0) return true;
  if (nowMs - eventTimeMs > maxPastAgeMs) return true;
  if (eventTimeMs - nowMs > maxFutureSkewMs) return true;
  return false;
}

export function normalizeBinanceAggTrade(raw: unknown, nowMs = Date.now()): NormalizedTradeRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as Record<string, unknown>;
  if (msg.e !== 'aggTrade' && msg.e !== 'trade') return null;

  const symbol = typeof msg.s === 'string' ? msg.s.toUpperCase() : '';
  const price = Number(msg.p);
  const quantity = Number(msg.q);
  const rawId = msg.a ?? msg.t;
  const tradeId = rawId !== undefined && rawId !== null ? String(rawId) : '';
  const eventTimeMs = Number(msg.T || msg.E);
  const isBuyerMaker = typeof msg.m === 'boolean' ? msg.m : null;

  if (
    !symbol ||
    !tradeId ||
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(quantity) ||
    quantity <= 0 ||
    isBuyerMaker === null ||
    isStaleMarketEvent(eventTimeMs, nowMs)
  ) {
    return null;
  }

  const quoteVolume = Number((price * quantity).toFixed(4));
  return {
    exchange: 'BINANCE_FUTURES',
    symbol,
    exchangeTradeId: tradeId,
    price,
    quantity,
    quoteVolume,
    aggressorSide: isBuyerMaker ? 'SELL' : 'BUY',
    isLargeTrade: quoteVolume >= LARGE_TRADE_THRESHOLD_USD,
    eventTimeMs,
    receivedTimeMs: nowMs,
  };
}

export function normalizeBybitPublicTrade(raw: unknown, nowMs = Date.now()): NormalizedTradeRecord[] {
  if (!raw || typeof raw !== 'object') return [];
  const msg = raw as Record<string, unknown>;
  if (typeof msg.topic !== 'string' || !msg.topic.startsWith('publicTrade.')) return [];
  if (!Array.isArray(msg.data)) return [];

  const records: NormalizedTradeRecord[] = [];
  for (const item of msg.data) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Record<string, unknown>;
    const symbol = typeof t.s === 'string' ? t.s.toUpperCase() : '';
    const price = Number(t.p);
    const quantity = Number(t.v);
    const tradeId = typeof t.i === 'string' || typeof t.i === 'number' ? String(t.i) : '';
    const eventTimeMs = Number(t.T);
    const sideRaw = typeof t.S === 'string' ? t.S.toUpperCase() : '';

    if (
      !symbol ||
      !tradeId ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      (sideRaw !== 'BUY' && sideRaw !== 'SELL') ||
      isStaleMarketEvent(eventTimeMs, nowMs)
    ) {
      continue;
    }

    const quoteVolume = Number((price * quantity).toFixed(4));
    records.push({
      exchange: 'BYBIT_PERP',
      symbol,
      exchangeTradeId: tradeId,
      price,
      quantity,
      quoteVolume,
      aggressorSide: sideRaw,
      isLargeTrade: quoteVolume >= LARGE_TRADE_THRESHOLD_USD,
      eventTimeMs,
      receivedTimeMs: nowMs,
    });
  }
  return records;
}

function buildOrderBookLevels(entries: Array<[number, number]>, maxSize: number): OrderBookLevel[] {
  return entries.map(([price, size]) => ({
    price,
    size,
    notionalUsd: Math.round(price * size),
    liquidityIntensity: maxSize > 0 ? Number(Math.min(1, size / maxSize).toFixed(3)) : 0,
  }));
}

export function normalizeBinanceDepth(
  symbol: string,
  raw: unknown,
  nowMs = Date.now(),
  prevBook: OrderBookSnapshot | null = null
): OrderBookSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const msg = raw as Record<string, unknown>;
  const rawBids = Array.isArray(msg.b) ? msg.b : Array.isArray(msg.bids) ? msg.bids : null;
  const rawAsks = Array.isArray(msg.a) ? msg.a : Array.isArray(msg.asks) ? msg.asks : null;
  if (!rawBids || !rawAsks) return null;

  const isFullTop20Push = rawBids.length >= 20 && rawAsks.length >= 20;
  const isIncremental = msg.e === 'depthUpdate' && !isFullTop20Push;
  const seqU = msg.u !== undefined ? Number(msg.u) : msg.lastUpdateId !== undefined ? Number(msg.lastUpdateId) : undefined;
  const prevPu = msg.pu !== undefined ? Number(msg.pu) : undefined;

  let syncStatus: 'SYNCED' | 'RESYNC_REQUIRED' = 'SYNCED';
  const bidMap = new Map<number, number>();
  const askMap = new Map<number, number>();

  if (isIncremental && prevBook && prevBook.symbol === symbol.toUpperCase()) {
    if (prevBook.sequenceId !== undefined && prevPu !== undefined && prevPu !== prevBook.sequenceId) {
      syncStatus = 'RESYNC_REQUIRED';
    }
    for (const lvl of prevBook.bids) bidMap.set(lvl.price, lvl.size);
    for (const lvl of prevBook.asks) askMap.set(lvl.price, lvl.size);
  }

  const applyEntries = (entries: unknown[], target: Map<number, number>) => {
    for (const row of entries) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const p = Number(row[0]);
      const q = Number(row[1]);
      if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(q) || q < 0) continue;
      if (q === 0) {
        if (isIncremental) target.delete(p);
      } else {
        target.set(p, q);
      }
    }
  };

  applyEntries(rawBids, bidMap);
  applyEntries(rawAsks, askMap);

  const topBids = Array.from(bidMap.entries()).sort((a, b) => b[0] - a[0]).slice(0, 15);
  const topAsks = Array.from(askMap.entries()).sort((a, b) => a[0] - b[0]).slice(0, 15);
  if (topBids.length === 0 || topAsks.length === 0) return null;

  const bestBid = topBids[0][0];
  const bestAsk = topAsks[0][0];
  if (bestAsk <= bestBid) return null;

  const maxSize = Math.max(
    1,
    ...topBids.map(([, q]) => q),
    ...topAsks.map(([, q]) => q)
  );

  return enrichOrderBookAnalytics(
    {
      exchange: 'BINANCE_FUTURES',
      symbol: symbol.toUpperCase(),
      timestampMs: Number(msg.E) || nowMs,
      sequenceId: Number.isFinite(seqU) ? seqU : undefined,
      syncStatus,
      bestBid,
      bestAsk,
      spreadBps: Number((((bestAsk - bestBid) / bestBid) * 10000).toFixed(2)),
      bids: buildOrderBookLevels(topBids, maxSize),
      asks: buildOrderBookLevels([...topAsks].reverse(), maxSize),
    },
    prevBook
  );
}

export function applyBybitOrderBookMessage(
  prev: OrderBookSnapshot | null,
  symbol: string,
  raw: unknown,
  nowMs = Date.now()
): OrderBookSnapshot | null {
  if (!raw || typeof raw !== 'object') return prev;
  const msg = raw as Record<string, unknown>;
  if (typeof msg.topic !== 'string' || !msg.topic.startsWith('orderbook.')) return prev;
  const data = msg.data as Record<string, unknown> | undefined;
  if (!data || typeof data !== 'object') return prev;

  const msgType = msg.type === 'snapshot' ? 'snapshot' : msg.type === 'delta' ? 'delta' : null;
  if (!msgType) return prev;

  // Reject deltas arriving before an initial snapshot
  if (msgType === 'delta' && (!prev || prev.symbol !== symbol.toUpperCase())) {
    return prev;
  }

  const nextSeq = data.u !== undefined ? Number(data.u) : data.seq !== undefined ? Number(data.seq) : undefined;
  let syncStatus: 'SYNCED' | 'RESYNC_REQUIRED' = 'SYNCED';
  if (msgType === 'delta' && prev?.sequenceId !== undefined && nextSeq !== undefined && nextSeq <= prev.sequenceId) {
    // Out-of-order or stale Bybit delta
    return prev;
  }
  if (msgType === 'delta' && prev?.sequenceId !== undefined && nextSeq !== undefined && nextSeq > prev.sequenceId + 1) {
    syncStatus = 'RESYNC_REQUIRED';
  }

  const bidMap = new Map<number, number>();
  const askMap = new Map<number, number>();

  if (msgType === 'delta' && prev && prev.symbol === symbol.toUpperCase()) {
    for (const lvl of prev.bids) bidMap.set(lvl.price, lvl.size);
    for (const lvl of prev.asks) askMap.set(lvl.price, lvl.size);
  }

  const applySide = (entries: unknown, target: Map<number, number>) => {
    if (!Array.isArray(entries)) return;
    for (const row of entries) {
      if (!Array.isArray(row) || row.length < 2) continue;
      const p = Number(row[0]);
      const q = Number(row[1]);
      if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(q) || q < 0) continue;
      if (q === 0) target.delete(p);
      else target.set(p, q);
    }
  };

  applySide(data.b, bidMap);
  applySide(data.a, askMap);

  const topBids = Array.from(bidMap.entries())
    .sort((a, b) => b[0] - a[0])
    .slice(0, 15);
  const topAsks = Array.from(askMap.entries())
    .sort((a, b) => a[0] - b[0])
    .slice(0, 15);

  if (topBids.length === 0 || topAsks.length === 0) return prev;

  const bestBid = topBids[0][0];
  const bestAsk = topAsks[0][0];
  if (bestAsk <= bestBid) return prev;

  const maxSize = Math.max(
    1,
    ...topBids.map(([, q]) => q),
    ...topAsks.map(([, q]) => q)
  );

  return enrichOrderBookAnalytics(
    {
      exchange: 'BYBIT_PERP',
      symbol: symbol.toUpperCase(),
      timestampMs: Number(msg.ts) || nowMs,
      sequenceId: Number.isFinite(nextSeq) ? nextSeq : undefined,
      syncStatus,
      bestBid,
      bestAsk,
      spreadBps: Number((((bestAsk - bestBid) / bestBid) * 10000).toFixed(2)),
      bids: buildOrderBookLevels(topBids, maxSize),
      asks: buildOrderBookLevels([...topAsks].reverse(), maxSize),
    },
    prev
  );
}
