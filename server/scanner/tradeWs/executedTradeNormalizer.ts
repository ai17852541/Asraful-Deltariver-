import zlib from 'node:zlib';
import type { ScannerExchangeCode } from '../../../src/types/trading.ts';

export interface VerifiedExecutedTrade {
  sourceExchange: ScannerExchangeCode;
  symbol: string; // normalized e.g. BTCUSDT
  nativeSymbol: string; // exchange-specific e.g. BTC-USDT-SWAP, BTC_USDT, BTC-USDT
  exchangeTradeId: string;
  sequenceId: number | null;
  price: number;
  quantity: number;
  quoteVolume: number;
  aggressorSide: 'BUY' | 'SELL';
  isBuyerMaker: boolean | null;
  exchangeEventTimeMs: number;
  localReceiveTimeMs: number;
  sourceFeedUrl: string;
  rawDataType: string;
}

export interface RejectBreakdown {
  zeroOrInvalidSize: number;
  invalidPrice: number;
  invalidTime: number;
  missingFields: number;
}

export interface ParsedTradeBatch {
  trades: VerifiedExecutedTrade[];
  rejectedCount: number;
  rejectBreakdown?: RejectBreakdown;
  skippedSequenceIds?: Array<{ symbol: string; sequenceId: number }>;
  rawType?: string;
}

const MAX_FUTURE_SKEW_MS = 5 * 60_000;
const MAX_STALE_TRADE_AGE_MS = 24 * 60 * 60_000;

function toPositiveFinite(val: unknown): number | null {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function toFinite(val: unknown): number | null {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : null;
}

function isValidEventTime(tsMs: number | null, nowMs: number): tsMs is number {
  if (tsMs === null || tsMs <= 0) return false;
  if (tsMs > nowMs + MAX_FUTURE_SKEW_MS) return false;
  if (nowMs - tsMs > MAX_STALE_TRADE_AGE_MS) return false;
  return true;
}

export function normalizeTradeSymbol(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/-SWAP$/i, '')
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * Decode BingX WebSocket frame which is typically gzip-compressed binary data.
 */
export function decodeBingxFrame(raw: Buffer | ArrayBuffer | string): string {
  if (typeof raw === 'string') return raw;
  const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    return zlib.gunzipSync(buf).toString('utf8');
  }
  return buf.toString('utf8');
}

/**
 * 1. Binance USDT Futures aggTrade stream
 * Endpoint: wss://fstream.binance.com/market/stream?streams=<symbol>@aggTrade
 * Aggressor rule: m === true (buyer is maker) => SELL; m === false => BUY.
 */
export function parseBinanceAggTrades(
  payload: unknown,
  feedUrl: string,
  nowMs = Date.now()
): ParsedTradeBatch {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!root) return { trades: [], rejectedCount: 0 };
  const data = (root.data && typeof root.data === 'object' ? root.data : root) as Record<string, unknown>;
  if (data.e !== 'aggTrade') return { trades: [], rejectedCount: 0 };

  const nativeSymbol = String(data.s ?? '').trim();
  const price = toPositiveFinite(data.p);
  const quantity = toPositiveFinite(data.q);
  const eventTimeMs = toFinite(data.T ?? data.E);
  const tradeIdRaw = data.a;
  const isBuyerMaker = typeof data.m === 'boolean' ? data.m : null;

  if (
    !nativeSymbol ||
    price === null ||
    quantity === null ||
    !isValidEventTime(eventTimeMs, nowMs) ||
    tradeIdRaw === undefined ||
    tradeIdRaw === null ||
    isBuyerMaker === null
  ) {
    return { trades: [], rejectedCount: 1, rawType: 'aggTrade' };
  }

  const seqNum = toFinite(tradeIdRaw);
  return {
    rawType: 'aggTrade',
    rejectedCount: 0,
    trades: [
      {
        sourceExchange: 'BINANCE_FUTURES',
        symbol: normalizeTradeSymbol(nativeSymbol),
        nativeSymbol,
        exchangeTradeId: String(tradeIdRaw),
        sequenceId: seqNum,
        price,
        quantity,
        quoteVolume: Number((price * quantity).toFixed(4)),
        aggressorSide: isBuyerMaker ? 'SELL' : 'BUY',
        isBuyerMaker,
        exchangeEventTimeMs: eventTimeMs,
        localReceiveTimeMs: nowMs,
        sourceFeedUrl: feedUrl,
        rawDataType: 'aggTrade',
      },
    ],
  };
}

/**
 * 2. Bybit USDT Perpetual publicTrade stream
 * Endpoint: wss://stream.bybit.com/v5/public/linear
 * Aggressor rule: S === 'Buy' => BUY; S === 'Sell' => SELL.
 */
export function parseBybitPublicTrades(
  payload: unknown,
  feedUrl: string,
  nowMs = Date.now()
): ParsedTradeBatch {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!root || typeof root.topic !== 'string' || !root.topic.startsWith('publicTrade.')) {
    return { trades: [], rejectedCount: 0 };
  }
  const rows = Array.isArray(root.data) ? root.data : [];
  const trades: VerifiedExecutedTrade[] = [];
  let rejectedCount = 0;

  for (const r of rows) {
    if (!r || typeof r !== 'object') {
      rejectedCount += 1;
      continue;
    }
    const row = r as Record<string, unknown>;
    const nativeSymbol = String(row.s ?? '').trim();
    const price = toPositiveFinite(row.p);
    const quantity = toPositiveFinite(row.v);
    const eventTimeMs = toFinite(row.T);
    const tradeId = typeof row.i === 'string' || typeof row.i === 'number' ? String(row.i) : '';
    const sideStr = typeof row.S === 'string' ? row.S.toUpperCase() : '';
    const aggressorSide = sideStr === 'BUY' ? 'BUY' : sideStr === 'SELL' ? 'SELL' : null;
    const seq = toFinite(row.seq);

    if (!nativeSymbol || !tradeId || price === null || quantity === null || !isValidEventTime(eventTimeMs, nowMs) || !aggressorSide) {
      rejectedCount += 1;
      continue;
    }

    trades.push({
      sourceExchange: 'BYBIT_PERP',
      symbol: normalizeTradeSymbol(nativeSymbol),
      nativeSymbol,
      exchangeTradeId: tradeId,
      sequenceId: seq,
      price,
      quantity,
      quoteVolume: Number((price * quantity).toFixed(4)),
      aggressorSide,
      isBuyerMaker: aggressorSide === 'SELL',
      exchangeEventTimeMs: eventTimeMs,
      localReceiveTimeMs: nowMs,
      sourceFeedUrl: feedUrl,
      rawDataType: 'publicTrade',
    });
  }
  return { trades, rejectedCount, rawType: 'publicTrade' };
}

/**
 * 3. OKX Perpetual Swap trades channel
 * Endpoint: wss://ws.okx.com:8443/ws/v5/public
 * Aggressor rule: side === 'buy' => BUY; side === 'sell' => SELL.
 */
export function parseOkxTrades(
  payload: unknown,
  feedUrl: string,
  nowMs = Date.now()
): ParsedTradeBatch {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!root || !root.arg || typeof root.arg !== 'object') return { trades: [], rejectedCount: 0 };
  const arg = root.arg as Record<string, unknown>;
  if (arg.channel !== 'trades' || !Array.isArray(root.data)) return { trades: [], rejectedCount: 0 };

  const trades: VerifiedExecutedTrade[] = [];
  let rejectedCount = 0;

  for (const r of root.data) {
    if (!r || typeof r !== 'object') {
      rejectedCount += 1;
      continue;
    }
    const row = r as Record<string, unknown>;
    const nativeSymbol = String(row.instId ?? arg.instId ?? '').trim();
    const price = toPositiveFinite(row.px);
    const quantity = toPositiveFinite(row.sz);
    const eventTimeMs = toFinite(row.ts);
    const tradeId = row.tradeId !== undefined && row.tradeId !== null ? String(row.tradeId) : '';
    const sideStr = typeof row.side === 'string' ? row.side.toLowerCase() : '';
    const aggressorSide = sideStr === 'buy' ? 'BUY' : sideStr === 'sell' ? 'SELL' : null;
    const seq = toFinite(row.tradeId);

    if (!nativeSymbol || !tradeId || price === null || quantity === null || !isValidEventTime(eventTimeMs, nowMs) || !aggressorSide) {
      rejectedCount += 1;
      continue;
    }

    trades.push({
      sourceExchange: 'OKX_SWAP',
      symbol: normalizeTradeSymbol(nativeSymbol),
      nativeSymbol,
      exchangeTradeId: tradeId,
      sequenceId: seq,
      price,
      quantity,
      quoteVolume: Number((price * quantity).toFixed(4)),
      aggressorSide,
      isBuyerMaker: aggressorSide === 'SELL',
      exchangeEventTimeMs: eventTimeMs,
      localReceiveTimeMs: nowMs,
      sourceFeedUrl: feedUrl,
      rawDataType: 'trades',
    });
  }
  return { trades, rejectedCount, rawType: 'trades' };
}

/**
 * 4. Bitget USDT-M Futures trade channel
 * Endpoint: wss://ws.bitget.com/v2/ws/public
 * Aggressor rule: side === 'buy' => BUY; side === 'sell' => SELL.
 */
export function parseBitgetTrades(
  payload: unknown,
  feedUrl: string,
  nowMs = Date.now()
): ParsedTradeBatch {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!root || !root.arg || typeof root.arg !== 'object') return { trades: [], rejectedCount: 0 };
  const arg = root.arg as Record<string, unknown>;
  if (arg.channel !== 'trade' || !Array.isArray(root.data)) return { trades: [], rejectedCount: 0 };

  const nativeSymbol = String(arg.instId ?? '').trim();
  const trades: VerifiedExecutedTrade[] = [];
  let rejectedCount = 0;

  for (const r of root.data) {
    if (!r || typeof r !== 'object') {
      rejectedCount += 1;
      continue;
    }
    const row = r as Record<string, unknown>;
    const price = toPositiveFinite(row.price);
    const quantity = toPositiveFinite(row.size);
    const eventTimeMs = toFinite(row.ts);
    const tradeId = row.tradeId !== undefined && row.tradeId !== null ? String(row.tradeId) : '';
    const sideStr = typeof row.side === 'string' ? row.side.toLowerCase() : '';
    const aggressorSide = sideStr === 'buy' ? 'BUY' : sideStr === 'sell' ? 'SELL' : null;
    const seq = toFinite(row.tradeId);

    if (!nativeSymbol || !tradeId || price === null || quantity === null || !isValidEventTime(eventTimeMs, nowMs) || !aggressorSide) {
      rejectedCount += 1;
      continue;
    }

    trades.push({
      sourceExchange: 'BITGET_FUTURES',
      symbol: normalizeTradeSymbol(nativeSymbol),
      nativeSymbol,
      exchangeTradeId: tradeId,
      sequenceId: seq,
      price,
      quantity,
      quoteVolume: Number((price * quantity).toFixed(4)),
      aggressorSide,
      isBuyerMaker: aggressorSide === 'SELL',
      exchangeEventTimeMs: eventTimeMs,
      localReceiveTimeMs: nowMs,
      sourceFeedUrl: feedUrl,
      rawDataType: 'trade',
    });
  }
  return { trades, rejectedCount, rawType: 'trade' };
}

/**
 * 5. Gate.io USDT Futures futures.trades channel
 * Endpoint: wss://fx-ws.gateio.ws/v4/ws/usdt
 * Aggressor rule: signed size > 0 => BUY (buyer taker); size < 0 => SELL (seller taker).
 */
export function parseGateioFuturesTrades(
  payload: unknown,
  feedUrl: string,
  nowMs = Date.now()
): ParsedTradeBatch {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!root || root.channel !== 'futures.trades' || root.event !== 'update' || !Array.isArray(root.result)) {
    return { trades: [], rejectedCount: 0 };
  }

  const trades: VerifiedExecutedTrade[] = [];
  const skippedSequenceIds: Array<{ symbol: string; sequenceId: number }> = [];
  let rejectedCount = 0;
  const rejectBreakdown: RejectBreakdown = {
    zeroOrInvalidSize: 0,
    invalidPrice: 0,
    invalidTime: 0,
    missingFields: 0,
  };

  for (const r of root.result) {
    if (!r || typeof r !== 'object') {
      rejectedCount += 1;
      rejectBreakdown.missingFields += 1;
      continue;
    }
    const row = r as Record<string, unknown>;
    const nativeSymbol = String(row.contract ?? '').trim();
    const price = toPositiveFinite(row.price);
    const signedSize = toFinite(row.size);
    const eventTimeMs = toFinite(row.create_time_ms) ?? (toFinite(row.create_time) !== null ? Number(row.create_time) * 1000 : null);
    const tradeId = row.id !== undefined && row.id !== null ? String(row.id) : '';
    const seq = toFinite(row.id);

    if (!nativeSymbol || !tradeId) {
      rejectedCount += 1;
      rejectBreakdown.missingFields += 1;
      continue;
    }
    if (price === null) {
      rejectedCount += 1;
      rejectBreakdown.invalidPrice += 1;
      continue;
    }
    if (signedSize === null || signedSize === 0) {
      rejectedCount += 1;
      rejectBreakdown.zeroOrInvalidSize += 1;
      // Gate.io sends zero-size notifications that consume sequential trade IDs.
      // Track the ID so continuity checks do not report false dropped trades.
      if (signedSize === 0 && seq !== null && seq > 0) {
        skippedSequenceIds.push({ symbol: normalizeTradeSymbol(nativeSymbol), sequenceId: seq });
      }
      continue;
    }
    if (!isValidEventTime(eventTimeMs, nowMs)) {
      rejectedCount += 1;
      rejectBreakdown.invalidTime += 1;
      continue;
    }

    const aggressorSide: 'BUY' | 'SELL' = signedSize > 0 ? 'BUY' : 'SELL';
    const quantity = Math.abs(signedSize);

    trades.push({
      sourceExchange: 'GATEIO_FUTURES',
      symbol: normalizeTradeSymbol(nativeSymbol),
      nativeSymbol,
      exchangeTradeId: tradeId,
      sequenceId: seq,
      price,
      quantity,
      quoteVolume: Number((price * quantity).toFixed(4)),
      aggressorSide,
      isBuyerMaker: aggressorSide === 'SELL',
      exchangeEventTimeMs: eventTimeMs,
      localReceiveTimeMs: nowMs,
      sourceFeedUrl: feedUrl,
      rawDataType: 'futures.trades',
    });
  }
  return { trades, rejectedCount, rejectBreakdown, skippedSequenceIds, rawType: 'futures.trades' };
}

/**
 * 6. BingX USDT-M Perpetual trade stream
 * Endpoint: wss://open-api-swap.bingx.com/swap-market
 * Aggressor rule: m === true (buyer is maker) => SELL; m === false => BUY.
 */
export function parseBingxTrades(
  payload: unknown,
  feedUrl: string,
  nowMs = Date.now()
): ParsedTradeBatch {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!root || typeof root.dataType !== 'string' || !root.dataType.endsWith('@trade')) {
    return { trades: [], rejectedCount: 0 };
  }

  const nativeSymbol = root.dataType.replace(/@trade$/, '').trim();
  const rows = Array.isArray(root.data)
    ? root.data
    : root.data && typeof root.data === 'object'
      ? [root.data]
      : [];

  const trades: VerifiedExecutedTrade[] = [];
  let rejectedCount = 0;

  for (const r of rows) {
    if (!r || typeof r !== 'object') {
      rejectedCount += 1;
      continue;
    }
    const row = r as Record<string, unknown>;
    const price = toPositiveFinite(row.p);
    const quantity = toPositiveFinite(row.q);
    const eventTimeMs = toFinite(row.T);
    const isBuyerMaker = typeof row.m === 'boolean' ? row.m : null;

    if (!nativeSymbol || price === null || quantity === null || !isValidEventTime(eventTimeMs, nowMs) || isBuyerMaker === null) {
      rejectedCount += 1;
      continue;
    }

    const explicitId = row.t ?? row.i ?? row.tradeId;
    const tradeId =
      explicitId !== undefined && explicitId !== null && String(explicitId).length > 0
        ? String(explicitId)
        : `${eventTimeMs}:${price}:${quantity}:${isBuyerMaker ? 'S' : 'B'}`;
    const seq = toFinite(explicitId);

    trades.push({
      sourceExchange: 'BINGX_SWAP',
      symbol: normalizeTradeSymbol(nativeSymbol),
      nativeSymbol,
      exchangeTradeId: tradeId,
      sequenceId: seq,
      price,
      quantity,
      quoteVolume: Number((price * quantity).toFixed(4)),
      aggressorSide: isBuyerMaker ? 'SELL' : 'BUY',
      isBuyerMaker,
      exchangeEventTimeMs: eventTimeMs,
      localReceiveTimeMs: nowMs,
      sourceFeedUrl: feedUrl,
      rawDataType: 'trade',
    });
  }
  return { trades, rejectedCount, rawType: 'trade' };
}

/**
 * Bounded deduplicator keyed by exchange + symbol + tradeId.
 */
export class ExecutedTradeDeduplicator {
  private readonly seen = new Set<string>();
  private readonly queue: string[] = [];

  constructor(private readonly maxEntries = 100_000) {}

  checkAndMark(exchange: ScannerExchangeCode, symbol: string, tradeId: string): boolean {
    const key = `${exchange}:${symbol}:${tradeId}`;
    if (this.seen.has(key)) return false; // duplicate
    this.seen.add(key);
    this.queue.push(key);
    if (this.queue.length > this.maxEntries) {
      const oldest = this.queue.shift();
      if (oldest) this.seen.delete(oldest);
    }
    return true;
  }
}

/**
 * Tracks monotonic sequence IDs per exchange:symbol and counts true gaps (never fabricates trades).
 */
const CONTIGUOUS_SEQ_EXCHANGES = new Set<ScannerExchangeCode>(['BINANCE_FUTURES', 'GATEIO_FUTURES']);

export function getSequenceContinuityMode(exchange: ScannerExchangeCode): 'CONTIGUOUS' | 'NON_CONTIGUOUS_ID' {
  return CONTIGUOUS_SEQ_EXCHANGES.has(exchange) ? 'CONTIGUOUS' : 'NON_CONTIGUOUS_ID';
}

export class SequenceContinuityTracker {
  private readonly lastSeqByPair = new Map<string, number>();

  observe(exchange: ScannerExchangeCode, symbol: string, seq: number | null): { gapDetected: boolean; gapSize: number } {
    if (seq === null || !Number.isFinite(seq) || seq <= 0) {
      return { gapDetected: false, gapSize: 0 };
    }
    const key = `${exchange}:${symbol}`;
    const prev = this.lastSeqByPair.get(key);
    this.lastSeqByPair.set(key, seq);
    if (prev === undefined) return { gapDetected: false, gapSize: 0 };
    // Only BINANCE_FUTURES and GATEIO_FUTURES expose contiguous per-symbol integer trade IDs.
    // Bybit, OKX, Bitget, and BingX use shared/non-contiguous matching-engine or timestamp IDs,
    // so forward jumps > 1 on those feeds are normal ID semantics rather than dropped trades.
    if (!CONTIGUOUS_SEQ_EXCHANGES.has(exchange)) {
      return { gapDetected: false, gapSize: 0 };
    }
    if (seq > prev + 1 && seq - prev <= 10_000) {
      return { gapDetected: true, gapSize: seq - prev - 1 };
    }
    return { gapDetected: false, gapSize: 0 };
  }
}
