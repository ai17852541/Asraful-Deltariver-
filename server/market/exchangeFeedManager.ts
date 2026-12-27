import WebSocket from 'ws';
import type { ExchangeCode, FeedStatus, OrderBookSnapshot } from '../../src/types/trading.ts';
import type { NormalizedTradeRecord, PersistedFootprintCandle, PersistenceAdapter } from '../db/types.ts';
import { OrderFlowAggregator } from './orderFlowAggregator.ts';
import {
  TradeDeduplicator,
  applyBybitOrderBookMessage,
  computeFeedStatus,
  normalizeBinanceAggTrade,
  normalizeBinanceDepth,
  normalizeBybitPublicTrade,
} from './tradeNormalizer.ts';

export interface ExchangeRuntimeStats {
  exchange: ExchangeCode;
  displayName: string;
  endpoint: string;
  enabled: boolean;
  connected: boolean;
  status: FeedStatus;
  reconnectAttempts: number;
  lastEventTimeMs: number | null;
  lastTradeTimeMs: number | null;
  lastHeartbeatMs: number | null;
  acceptedTradesCount: number;
  deduplicatedCount: number;
  rejectedStaleOrInvalidCount: number;
  orderBookUpdatesCount: number;
  lastError: string | null;
}

const DEFAULT_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];

export class ExchangeFeedManager {
  private readonly aggregator: OrderFlowAggregator;
  private readonly persistence: PersistenceAdapter;
  private readonly deduplicator = new TradeDeduplicator(50_000);

  private readonly endpoints: Record<ExchangeCode, string>;
  private sockets: Partial<Record<ExchangeCode, WebSocket>> = {};
  private reconnectTimers: Partial<Record<ExchangeCode, NodeJS.Timeout>> = {};
  private heartbeatTimers: Partial<Record<ExchangeCode, NodeJS.Timeout>> = {};
  private watchdogTimer: NodeJS.Timeout | null = null;
  private subscribedSymbols: string[] = [...DEFAULT_SYMBOLS];
  private onUpdateCallback: ((exchange: ExchangeCode) => void) | null = null;
  private pendingTrades: NormalizedTradeRecord[] = [];
  private pendingOrderBooks: OrderBookSnapshot[] = [];
  private pendingCandles = new Map<string, PersistedFootprintCandle>();
  private batchFlushTimer: NodeJS.Timeout | null = null;
  private flushingWrites = false;

  private stats: Record<ExchangeCode, ExchangeRuntimeStats>;

  constructor(options: {
    aggregator: OrderFlowAggregator;
    persistence: PersistenceAdapter;
    binanceWsUrl: string;
    bybitWsUrl: string;
  }) {
    this.aggregator = options.aggregator;
    this.persistence = options.persistence;
    this.endpoints = {
      BINANCE_FUTURES: options.binanceWsUrl,
      BYBIT_PERP: options.bybitWsUrl,
    };

    this.stats = {
      BINANCE_FUTURES: {
        exchange: 'BINANCE_FUTURES',
        displayName: 'Binance USDT Futures',
        endpoint: options.binanceWsUrl,
        enabled: false,
        connected: false,
        status: 'DISCONNECTED',
        reconnectAttempts: 0,
        lastEventTimeMs: null,
        lastTradeTimeMs: null,
        lastHeartbeatMs: null,
        acceptedTradesCount: 0,
        deduplicatedCount: 0,
        rejectedStaleOrInvalidCount: 0,
        orderBookUpdatesCount: 0,
        lastError: null,
      },
      BYBIT_PERP: {
        exchange: 'BYBIT_PERP',
        displayName: 'Bybit USDT Perpetual',
        endpoint: options.bybitWsUrl,
        enabled: false,
        connected: false,
        status: 'DISCONNECTED',
        reconnectAttempts: 0,
        lastEventTimeMs: null,
        lastTradeTimeMs: null,
        lastHeartbeatMs: null,
        acceptedTradesCount: 0,
        deduplicatedCount: 0,
        rejectedStaleOrInvalidCount: 0,
        orderBookUpdatesCount: 0,
        lastError: null,
      },
    };

    this.watchdogTimer = setInterval(() => {
      const now = Date.now();
      (['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[]).forEach((ex) => {
        const s = this.stats[ex];
        const nextStatus = computeFeedStatus(s.connected, s.lastEventTimeMs, now);
        if (nextStatus !== s.status) {
          s.status = nextStatus;
          this.emitUpdate(ex);
        }
      });
    }, 2000);

    this.batchFlushTimer = setInterval(() => {
      void this.flushPendingWrites();
    }, 2000);
  }

  private enqueueTradeWrite(trade: NormalizedTradeRecord): void {
    this.pendingTrades.push(trade);
    if (this.pendingTrades.length > 2000) {
      this.pendingTrades = this.pendingTrades.slice(-2000);
    }
    if (this.pendingTrades.length >= 100) {
      void this.flushPendingWrites();
    }
  }

  private enqueueOrderBookWrite(snapshot: OrderBookSnapshot): void {
    this.pendingOrderBooks.push(snapshot);
    if (this.pendingOrderBooks.length > 500) {
      this.pendingOrderBooks = this.pendingOrderBooks.slice(-500);
    }
    if (this.pendingOrderBooks.length >= 100) {
      void this.flushPendingWrites();
    }
  }

  private enqueueCandleWrite(candle: PersistedFootprintCandle): void {
    const key = `${candle.exchange}:${candle.symbol}:${candle.timeframe}:${candle.openTimeMs}`;
    this.pendingCandles.set(key, candle);
    if (this.pendingCandles.size > 500) {
      const oldestKey = this.pendingCandles.keys().next().value;
      if (oldestKey) this.pendingCandles.delete(oldestKey);
    }
  }

  async flushPendingWrites(): Promise<void> {
    if (this.flushingWrites) return;
    if (
      this.pendingTrades.length === 0 &&
      this.pendingOrderBooks.length === 0 &&
      this.pendingCandles.size === 0
    ) {
      return;
    }
    this.flushingWrites = true;
    const trades = this.pendingTrades.splice(0, this.pendingTrades.length);
    const books = this.pendingOrderBooks.splice(0, this.pendingOrderBooks.length);
    const candles = Array.from(this.pendingCandles.values());
    this.pendingCandles.clear();

    try {
      const tasks: Promise<unknown>[] = [];
      if (trades.length > 0) {
        tasks.push(
          this.persistence.recordTradesBatch(trades).catch(() => {
            // Do not crash feed loop on transient persistence failure
          })
        );
      }
      if (books.length > 0) {
        tasks.push(
          this.persistence.recordOrderBookSnapshotsBatch(books).catch(() => {
            // Do not crash feed loop on transient persistence failure
          })
        );
      }
      for (const c of candles) {
        tasks.push(
          this.persistence.upsertFootprintCandle(c).catch(() => {
            // Do not crash feed loop on transient persistence failure
          })
        );
      }
      await Promise.allSettled(tasks);
    } finally {
      this.flushingWrites = false;
    }
  }

  onMarketUpdate(cb: (exchange: ExchangeCode) => void): void {
    this.onUpdateCallback = cb;
  }

  private emitUpdate(exchange: ExchangeCode): void {
    if (this.onUpdateCallback) {
      this.onUpdateCallback(exchange);
    }
  }

  getSubscribedSymbols(): string[] {
    return [...this.subscribedSymbols];
  }

  getExchangeStatuses(): Record<ExchangeCode, ExchangeRuntimeStats> {
    const now = Date.now();
    (['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[]).forEach((ex) => {
      const s = this.stats[ex];
      s.status = computeFeedStatus(s.connected, s.lastEventTimeMs, now);
    });
    return {
      BINANCE_FUTURES: { ...this.stats.BINANCE_FUTURES },
      BYBIT_PERP: { ...this.stats.BYBIT_PERP },
    };
  }

  connect(exchanges: ExchangeCode[] = ['BINANCE_FUTURES', 'BYBIT_PERP'], symbols?: string[]): void {
    if (symbols && symbols.length > 0) {
      this.subscribedSymbols = Array.from(
        new Set(symbols.map((s) => s.trim().toUpperCase()).filter((s) => /^[A-Z0-9]{4,20}$/.test(s)))
      );
      if (this.subscribedSymbols.length === 0) {
        this.subscribedSymbols = [...DEFAULT_SYMBOLS];
      }
    }

    for (const ex of exchanges) {
      this.stats[ex].enabled = true;
      this.stats[ex].lastError = null;
      this.openSocket(ex);
      void this.seedPublicRestKlines(ex);
    }
  }

  disconnect(exchanges: ExchangeCode[] = ['BINANCE_FUTURES', 'BYBIT_PERP']): void {
    for (const ex of exchanges) {
      this.stats[ex].enabled = false;
      this.stats[ex].connected = false;
      this.stats[ex].status = 'DISCONNECTED';
      this.stats[ex].reconnectAttempts = 0;

      if (this.reconnectTimers[ex]) {
        clearTimeout(this.reconnectTimers[ex]);
        delete this.reconnectTimers[ex];
      }
      if (this.heartbeatTimers[ex]) {
        clearInterval(this.heartbeatTimers[ex]);
        delete this.heartbeatTimers[ex];
      }
      const ws = this.sockets[ex];
      if (ws) {
        ws.removeAllListeners();
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
        delete this.sockets[ex];
      }
      this.emitUpdate(ex);
    }
  }

  private scheduleReconnect(exchange: ExchangeCode): void {
    const stat = this.stats[exchange];
    if (!stat.enabled || this.reconnectTimers[exchange]) return;

    stat.reconnectAttempts += 1;
    const delayMs = Math.min(30_000, 2_000 * Math.pow(2, Math.min(4, stat.reconnectAttempts - 1)));
    this.reconnectTimers[exchange] = setTimeout(() => {
      delete this.reconnectTimers[exchange];
      if (this.stats[exchange].enabled) {
        this.openSocket(exchange);
      }
    }, delayMs);
  }

  private openSocket(exchange: ExchangeCode): void {
    const existing = this.sockets[exchange];
    if (existing) {
      existing.removeAllListeners();
      if (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING) {
        existing.close();
      }
    }

    const endpoint = this.endpoints[exchange];
    const stat = this.stats[exchange];
    let ws: WebSocket;
    try {
      ws = new WebSocket(endpoint, { handshakeTimeout: 8000 });
    } catch (err) {
      stat.connected = false;
      stat.status = 'DISCONNECTED';
      stat.lastError = err instanceof Error ? err.message : 'Invalid WebSocket endpoint';
      void this.persistence.logSystemEvent('connectivity', 'WARN', `${stat.displayName} socket init error: ${stat.lastError}`).catch(() => {});
      this.emitUpdate(exchange);
      return;
    }
    this.sockets[exchange] = ws;

    ws.on('open', () => {
      stat.connected = true;
      stat.reconnectAttempts = 0;
      stat.lastError = null;
      stat.lastHeartbeatMs = Date.now();

      if (exchange === 'BINANCE_FUTURES') {
        const params = this.subscribedSymbols.flatMap((sym) => {
          const lower = sym.toLowerCase();
          return [`${lower}@trade`, `${lower}@depth20@100ms`];
        });
        ws.send(JSON.stringify({ method: 'SUBSCRIBE', params, id: Date.now() }));
      } else {
        const args = this.subscribedSymbols.flatMap((sym) => [`publicTrade.${sym}`, `orderbook.50.${sym}`]);
        ws.send(JSON.stringify({ op: 'subscribe', args }));
      }

      if (this.heartbeatTimers[exchange]) {
        clearInterval(this.heartbeatTimers[exchange]);
      }
      this.heartbeatTimers[exchange] = setInterval(() => {
        if (ws.readyState !== WebSocket.OPEN) return;
        stat.lastHeartbeatMs = Date.now();
        if (exchange === 'BYBIT_PERP') {
          ws.send(JSON.stringify({ op: 'ping' }));
        } else {
          ws.ping();
        }
      }, 20_000);

      void this.persistence.logSystemEvent('connectivity', 'INFO', `${stat.displayName} public WebSocket opened`, {
        symbols: this.subscribedSymbols,
      }).catch(() => {});
      this.emitUpdate(exchange);
    });

    ws.on('pong', () => {
      stat.lastHeartbeatMs = Date.now();
    });

    ws.on('message', (data) => {
      this.handleRawMessage(exchange, data.toString());
    });

    ws.on('unexpected-response', (_req, res) => {
      stat.connected = false;
      stat.status = 'DISCONNECTED';
      stat.lastError = `HTTP ${res.statusCode ?? 'ERROR'} ${res.statusMessage ?? 'Rejected WebSocket upgrade'}`.trim();
      void this.persistence.logSystemEvent('connectivity', 'WARN', `${stat.displayName} rejected upgrade: ${stat.lastError}`).catch(() => {});
      this.emitUpdate(exchange);
    });

    ws.on('error', (err) => {
      stat.connected = false;
      stat.status = 'DISCONNECTED';
      stat.lastError = err.message || 'WebSocket connection error';
      this.emitUpdate(exchange);
    });

    ws.on('close', (code) => {
      stat.connected = false;
      stat.status = 'DISCONNECTED';
      if (this.heartbeatTimers[exchange]) {
        clearInterval(this.heartbeatTimers[exchange]);
        delete this.heartbeatTimers[exchange];
      }
      if (!stat.lastError && stat.enabled) {
        stat.lastError = `Socket closed (code ${code}); reconnecting...`;
      }
      this.emitUpdate(exchange);
      if (stat.enabled) {
        this.scheduleReconnect(exchange);
      }
    });
  }

  private handleRawMessage(exchange: ExchangeCode, rawText: string): void {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      this.stats[exchange].rejectedStaleOrInvalidCount += 1;
      return;
    }

    const now = Date.now();
    const stat = this.stats[exchange];

    if (exchange === 'BINANCE_FUTURES') {
      const obj = parsed as Record<string, unknown>;
      // Handle combined stream envelope if endpoint uses /stream
      const payload = obj.data && typeof obj.data === 'object' ? obj.data : obj;
      const ev = (payload as Record<string, unknown>).e;

      if (ev === 'aggTrade' || ev === 'trade') {
        const trade = normalizeBinanceAggTrade(payload, now);
        if (!trade) {
          stat.rejectedStaleOrInvalidCount += 1;
          return;
        }
        if (!this.deduplicator.accept(trade.exchange, trade.symbol, trade.exchangeTradeId)) {
          stat.deduplicatedCount += 1;
          return;
        }
        stat.acceptedTradesCount += 1;
        stat.lastEventTimeMs = now;
        stat.lastTradeTimeMs = trade.eventTimeMs;
        stat.status = computeFeedStatus(stat.connected, stat.lastEventTimeMs, now);
        const candles = this.aggregator.ingestTrade(trade);
        this.enqueueTradeWrite(trade);
        for (const c of candles) {
          this.enqueueCandleWrite(c);
        }
        this.emitUpdate(exchange);
        return;
      }

      if (ev === 'depthUpdate' || Array.isArray((payload as Record<string, unknown>).b) || Array.isArray((payload as Record<string, unknown>).bids)) {
        const streamSym = typeof obj.stream === 'string' ? obj.stream.split('@')[0].toUpperCase() : '';
        const sym = String((payload as Record<string, unknown>).s || streamSym || this.subscribedSymbols[0] || 'BTCUSDT');
        const prevBook = this.aggregator.getOrderBook('BINANCE_FUTURES', sym);
        const book = normalizeBinanceDepth(sym, payload, now, prevBook);
        if (book) {
          stat.orderBookUpdatesCount += 1;
          stat.lastEventTimeMs = now;
          stat.status = computeFeedStatus(stat.connected, stat.lastEventTimeMs, now);
          this.aggregator.setOrderBook(book);
          this.enqueueOrderBookWrite(book);
          this.emitUpdate(exchange);
        }
      }
      return;
    }

    // Bybit v5 public stream
    const bybitObj = parsed as Record<string, unknown>;
    if (bybitObj.op === 'pong' || bybitObj.op === 'subscribe') {
      stat.lastHeartbeatMs = now;
      return;
    }

    const topic = typeof bybitObj.topic === 'string' ? bybitObj.topic : '';
    if (topic.startsWith('publicTrade.')) {
      const trades = normalizeBybitPublicTrade(bybitObj, now);
      if (trades.length === 0) {
        stat.rejectedStaleOrInvalidCount += 1;
        return;
      }
      for (const trade of trades) {
        if (!this.deduplicator.accept(trade.exchange, trade.symbol, trade.exchangeTradeId)) {
          stat.deduplicatedCount += 1;
          continue;
        }
        stat.acceptedTradesCount += 1;
        stat.lastEventTimeMs = now;
        stat.lastTradeTimeMs = trade.eventTimeMs;
        stat.status = computeFeedStatus(stat.connected, stat.lastEventTimeMs, now);
        const candles = this.aggregator.ingestTrade(trade);
        this.enqueueTradeWrite(trade);
        for (const c of candles) {
          this.enqueueCandleWrite(c);
        }
      }
      this.emitUpdate(exchange);
      return;
    }

    if (topic.startsWith('orderbook.')) {
      const parts = topic.split('.');
      const sym = (parts[parts.length - 1] || this.subscribedSymbols[0] || 'BTCUSDT').toUpperCase();
      const prevBook = this.aggregator.getOrderBook('BYBIT_PERP', sym);
      const nextBook = applyBybitOrderBookMessage(prevBook, sym, bybitObj, now);
      if (nextBook) {
        stat.orderBookUpdatesCount += 1;
        stat.lastEventTimeMs = now;
        stat.status = computeFeedStatus(stat.connected, stat.lastEventTimeMs, now);
        this.aggregator.setOrderBook(nextBook);
        this.enqueueOrderBookWrite(nextBook);
        this.emitUpdate(exchange);
      }
    }
  }

  private async seedPublicRestKlines(exchange: ExchangeCode): Promise<void> {
    const tfPairs: Array<{ tf: '1m' | '5m' | '15m' | '1h' | '4h'; bn: string; by: string; ms: number }> = [
      { tf: '1m', bn: '1m', by: '1', ms: 60_000 },
      { tf: '5m', bn: '5m', by: '5', ms: 300_000 },
      { tf: '15m', bn: '15m', by: '15', ms: 900_000 },
      { tf: '1h', bn: '1h', by: '60', ms: 3_600_000 },
      { tf: '4h', bn: '4h', by: '240', ms: 14_400_000 },
    ];

    for (const symbol of this.subscribedSymbols) {
      for (const spec of tfPairs) {
        try {
          if (exchange === 'BINANCE_FUTURES') {
            const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${spec.bn}&limit=32`;
            const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
            if (!res.ok) continue;
            const rows = (await res.json()) as unknown[][];
            if (!Array.isArray(rows)) continue;
            const parsed = rows
              .filter((r) => Array.isArray(r) && r.length >= 10)
              .map((r) => {
                const openTimeMs = Number(r[0]);
                const totalVol = Number(r[5]);
                const takerBuy = Number(r[9]);
                const hasRealTakerBuy = Number.isFinite(takerBuy) && takerBuy >= 0;
                const buyVolume = hasRealTakerBuy ? Math.min(totalVol, takerBuy) : 0;
                const sellVolume = hasRealTakerBuy ? Math.max(0, totalVol - buyVolume) : 0;
                return {
                  openTimeMs,
                  closeTimeMs: Number(r[6]) || openTimeMs + spec.ms - 1,
                  open: Number(r[1]),
                  high: Number(r[2]),
                  low: Number(r[3]),
                  close: Number(r[4]),
                  volume: totalVol,
                  buyVolume,
                  sellVolume,
                  buySellVolumeAvailable: hasRealTakerBuy,
                };
              })
              .filter((c) => Number.isFinite(c.open) && Number.isFinite(c.close) && c.close > 0);
            this.aggregator.seedHistoricalCandles(exchange, symbol, spec.tf, parsed);
          } else {
            const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=${spec.by}&limit=32`;
            const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
            if (!res.ok) continue;
            const json = (await res.json()) as { result?: { list?: unknown[][] } };
            const rows = json.result?.list;
            if (!Array.isArray(rows)) continue;
            const parsed = rows
              .filter((r) => Array.isArray(r) && r.length >= 6)
              .map((r) => {
                const openTimeMs = Number(r[0]);
                const open = Number(r[1]);
                const high = Number(r[2]);
                const low = Number(r[3]);
                const close = Number(r[4]);
                const volume = Number(r[5]);
                // Bybit v5 REST klines do not include executed taker buy/sell split.
                // Never synthesize aggressor volume from candle direction.
                return {
                  openTimeMs,
                  closeTimeMs: openTimeMs + spec.ms - 1,
                  open,
                  high,
                  low,
                  close,
                  volume,
                  buyVolume: 0,
                  sellVolume: 0,
                  buySellVolumeAvailable: false,
                };
              })
              .filter((c) => Number.isFinite(c.open) && Number.isFinite(c.close) && c.close > 0);
            this.aggregator.seedHistoricalCandles(exchange, symbol, spec.tf, parsed);
          }
        } catch {
          // Public REST backfill failure never blocks live WS streaming
        }
      }
      this.emitUpdate(exchange);
    }
  }

  async shutdown(): Promise<void> {
    this.disconnect(['BINANCE_FUTURES', 'BYBIT_PERP']);
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.batchFlushTimer) {
      clearInterval(this.batchFlushTimer);
      this.batchFlushTimer = null;
    }
    await this.flushPendingWrites();
  }
}
