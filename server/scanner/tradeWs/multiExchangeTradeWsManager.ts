import WebSocket from 'ws';
import type { ScannerExchangeCode } from '../../../src/types/trading.ts';
import { ALL_SCANNER_EXCHANGES } from '../exchangeAdapters.ts';
import {
  ExecutedTradeDeduplicator,
  SequenceContinuityTracker,
  decodeBingxFrame,
  getSequenceContinuityMode,
  parseBinanceAggTrades,
  parseBingxTrades,
  parseBitgetTrades,
  parseBybitPublicTrades,
  parseGateioFuturesTrades,
  parseOkxTrades,
  type ParsedTradeBatch,
  type RejectBreakdown,
} from './executedTradeNormalizer.ts';
import { MultiExchangeTradeAggregator } from './executedTradeAggregator.ts';

export interface SymbolSubscriptionTarget {
  symbol: string;
  nativeSymbol: string;
}

export type WsStreamStatus = 'LIVE' | 'DELAYED' | 'STALE' | 'DISCONNECTED' | 'DATA_UNAVAILABLE';

export interface ExchangeTradeWsStatus {
  exchange: ScannerExchangeCode;
  feedUrl: string;
  connected: boolean;
  status: WsStreamStatus;
  subscribedCount: number;
  subscriptionLimit: number;
  subscribedSymbols: string[];
  activePairsWithTrades: number;
  receivedTradeCount: number;
  duplicateTradeCount: number;
  rejectedTradeCount: number;
  rejectBreakdown: RejectBreakdown;
  sequenceMode: 'CONTIGUOUS' | 'NON_CONTIGUOUS_ID';
  sequenceGapCount: number;
  rotationCount: number;
  lastRotationAtMs: number | null;
  reconnectCount: number;
  lastMessageAtMs: number | null;
  lastTradeAtMs: number | null;
  lastTradeEventTimeMs: number | null;
  lastReconnectAtMs: number | null;
  dataFreshnessMs: number | null;
  lastError: string | null;
}

interface ExchangeWsConfig {
  feedUrl: string;
  subscriptionLimit: number;
  heartbeatMs: number;
}

const EXCHANGE_WS_CONFIG: Record<ScannerExchangeCode, ExchangeWsConfig> = {
  BINANCE_FUTURES: {
    feedUrl: 'wss://fstream.binance.com/market/stream',
    subscriptionLimit: 30,
    heartbeatMs: 20_000,
  },
  BYBIT_PERP: {
    feedUrl: 'wss://stream.bybit.com/v5/public/linear',
    subscriptionLimit: 30,
    heartbeatMs: 20_000,
  },
  OKX_SWAP: {
    feedUrl: 'wss://ws.okx.com:8443/ws/v5/public',
    subscriptionLimit: 30,
    heartbeatMs: 20_000,
  },
  BITGET_FUTURES: {
    feedUrl: 'wss://ws.bitget.com/v2/ws/public',
    subscriptionLimit: 30,
    heartbeatMs: 25_000,
  },
  GATEIO_FUTURES: {
    feedUrl: 'wss://fx-ws.gateio.ws/v4/ws/usdt',
    subscriptionLimit: 30,
    heartbeatMs: 20_000,
  },
  BINGX_SWAP: {
    feedUrl: 'wss://open-api-swap.bingx.com/swap-market',
    subscriptionLimit: 20,
    heartbeatMs: 20_000,
  },
};

const DEFAULT_BOOT_SYMBOLS: Record<ScannerExchangeCode, SymbolSubscriptionTarget[]> = {
  BINANCE_FUTURES: [
    { symbol: 'BTCUSDT', nativeSymbol: 'BTCUSDT' },
    { symbol: 'ETHUSDT', nativeSymbol: 'ETHUSDT' },
    { symbol: 'SOLUSDT', nativeSymbol: 'SOLUSDT' },
    { symbol: 'BNBUSDT', nativeSymbol: 'BNBUSDT' },
    { symbol: 'XRPUSDT', nativeSymbol: 'XRPUSDT' },
  ],
  BYBIT_PERP: [
    { symbol: 'BTCUSDT', nativeSymbol: 'BTCUSDT' },
    { symbol: 'ETHUSDT', nativeSymbol: 'ETHUSDT' },
    { symbol: 'SOLUSDT', nativeSymbol: 'SOLUSDT' },
    { symbol: 'BNBUSDT', nativeSymbol: 'BNBUSDT' },
    { symbol: 'XRPUSDT', nativeSymbol: 'XRPUSDT' },
  ],
  OKX_SWAP: [
    { symbol: 'BTCUSDT', nativeSymbol: 'BTC-USDT-SWAP' },
    { symbol: 'ETHUSDT', nativeSymbol: 'ETH-USDT-SWAP' },
    { symbol: 'SOLUSDT', nativeSymbol: 'SOL-USDT-SWAP' },
    { symbol: 'XRPUSDT', nativeSymbol: 'XRP-USDT-SWAP' },
    { symbol: 'DOGEUSDT', nativeSymbol: 'DOGE-USDT-SWAP' },
  ],
  BITGET_FUTURES: [
    { symbol: 'BTCUSDT', nativeSymbol: 'BTCUSDT' },
    { symbol: 'ETHUSDT', nativeSymbol: 'ETHUSDT' },
    { symbol: 'SOLUSDT', nativeSymbol: 'SOLUSDT' },
    { symbol: 'XRPUSDT', nativeSymbol: 'XRPUSDT' },
    { symbol: 'DOGEUSDT', nativeSymbol: 'DOGEUSDT' },
  ],
  GATEIO_FUTURES: [
    { symbol: 'BTCUSDT', nativeSymbol: 'BTC_USDT' },
    { symbol: 'ETHUSDT', nativeSymbol: 'ETH_USDT' },
    { symbol: 'SOLUSDT', nativeSymbol: 'SOL_USDT' },
    { symbol: 'XRPUSDT', nativeSymbol: 'XRP_USDT' },
    { symbol: 'DOGEUSDT', nativeSymbol: 'DOGE_USDT' },
  ],
  BINGX_SWAP: [
    { symbol: 'BTCUSDT', nativeSymbol: 'BTC-USDT' },
    { symbol: 'ETHUSDT', nativeSymbol: 'ETH-USDT' },
    { symbol: 'SOLUSDT', nativeSymbol: 'SOL-USDT' },
    { symbol: 'XRPUSDT', nativeSymbol: 'XRP-USDT' },
    { symbol: 'DOGEUSDT', nativeSymbol: 'DOGE-USDT' },
  ],
};

interface ManagedConnection {
  exchange: ScannerExchangeCode;
  ws: WebSocket | null;
  connected: boolean;
  stopped: boolean;
  targets: SymbolSubscriptionTarget[];
  signature: string;
  reconnectAttempts: number;
  reconnectTimer: NodeJS.Timeout | null;
  heartbeatTimer: NodeJS.Timeout | null;
  pendingSubTimers: NodeJS.Timeout[];
  activeNativeSymbols: Set<string>;
  rotationCursor: number;
  rotationCount: number;
  lastRotationAtMs: number | null;
  receivedTradeCount: number;
  duplicateTradeCount: number;
  rejectedTradeCount: number;
  rejectBreakdown: RejectBreakdown;
  sequenceGapCount: number;
  reconnectCount: number;
  lastMessageAtMs: number | null;
  lastTradeAtMs: number | null;
  lastTradeEventTimeMs: number | null;
  lastReconnectAtMs: number | null;
  lastError: string | null;
}

export class MultiExchangeTradeWsManager {
  readonly aggregator = new MultiExchangeTradeAggregator();
  private readonly deduplicator = new ExecutedTradeDeduplicator(100_000);
  private readonly seqTracker = new SequenceContinuityTracker();
  private readonly connections = new Map<ScannerExchangeCode, ManagedConnection>();
  private staleWatchdogTimer: NodeJS.Timeout | null = null;
  private started = false;

  constructor(private readonly maxSymbolsPerExchangeOverride?: number) {
    for (const ex of ALL_SCANNER_EXCHANGES) {
      this.connections.set(ex, {
        exchange: ex,
        ws: null,
        connected: false,
        stopped: true,
        targets: [...DEFAULT_BOOT_SYMBOLS[ex]],
        signature: DEFAULT_BOOT_SYMBOLS[ex].map((t) => t.nativeSymbol).sort().join(','),
        reconnectAttempts: 0,
        reconnectTimer: null,
        heartbeatTimer: null,
        pendingSubTimers: [],
        activeNativeSymbols: new Set(),
        rotationCursor: 0,
        rotationCount: 0,
        lastRotationAtMs: null,
        receivedTradeCount: 0,
        duplicateTradeCount: 0,
        rejectedTradeCount: 0,
        rejectBreakdown: {
          zeroOrInvalidSize: 0,
          invalidPrice: 0,
          invalidTime: 0,
          missingFields: 0,
        },
        sequenceGapCount: 0,
        reconnectCount: 0,
        lastMessageAtMs: null,
        lastTradeAtMs: null,
        lastTradeEventTimeMs: null,
        lastReconnectAtMs: null,
        lastError: null,
      });
    }
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    for (const ex of ALL_SCANNER_EXCHANGES) {
      const conn = this.connections.get(ex)!;
      conn.stopped = false;
      this.openConnection(conn);
    }
    if (!this.staleWatchdogTimer) {
      this.staleWatchdogTimer = setInterval(() => {
        const now = Date.now();
        for (const conn of this.connections.values()) {
          if (conn.stopped || !conn.connected) continue;
          const lastActivity = conn.lastTradeAtMs ?? conn.lastMessageAtMs;
          if (lastActivity !== null && now - lastActivity > 180_000) {
            this.reopen(conn, `Silent STALE socket auto-reconnect (${Math.round((now - lastActivity) / 1000)}s idle)`);
          }
        }
      }, 10_000);
    }
  }

  stop(): void {
    this.started = false;
    if (this.staleWatchdogTimer) {
      clearInterval(this.staleWatchdogTimer);
      this.staleWatchdogTimer = null;
    }
    for (const conn of this.connections.values()) {
      conn.stopped = true;
      this.clearTimers(conn);
      conn.activeNativeSymbols.clear();
      if (conn.ws) {
        try {
          conn.ws.removeAllListeners();
          conn.ws.close();
        } catch {
          // Ignore close error
        }
        conn.ws = null;
      }
      conn.connected = false;
    }
  }

  /**
   * Dynamically sync eligible symbols for an exchange using fair rotation when
   * eligible count exceeds the exchange's WebSocket subscription limit.
   * Always keeps top anchor symbols (first 10 by volume) while rotating the remaining slots.
   */
  syncSubscriptions(
    exchange: ScannerExchangeCode,
    candidates: SymbolSubscriptionTarget[],
    options?: { rotate?: boolean }
  ): void {
    const conn = this.connections.get(exchange);
    if (!conn || candidates.length === 0) return;

    const cfg = EXCHANGE_WS_CONFIG[exchange];
    const limit = Math.min(cfg.subscriptionLimit, this.maxSymbolsPerExchangeOverride ?? cfg.subscriptionLimit);

    // Deduplicate preserving volume-sorted input order
    const unique: SymbolSubscriptionTarget[] = [];
    const seen = new Set<string>();
    for (const c of candidates) {
      if (!c.nativeSymbol || !c.symbol || seen.has(c.nativeSymbol)) continue;
      seen.add(c.nativeSymbol);
      unique.push(c);
    }

    let nextTargets: SymbolSubscriptionTarget[];
    if (unique.length <= limit) {
      nextTargets = unique;
    } else if (options?.rotate) {
      const anchorCount = Math.min(10, Math.floor(limit / 2));
      const anchors = unique.slice(0, anchorCount);
      const pool = unique.slice(anchorCount);
      const rotatingSlots = limit - anchorCount;
      const start = conn.rotationCursor % pool.length;
      const slice: SymbolSubscriptionTarget[] = [];
      for (let i = 0; i < rotatingSlots && i < pool.length; i += 1) {
        slice.push(pool[(start + i) % pool.length]);
      }
      conn.rotationCursor = (start + rotatingSlots) % pool.length;
      conn.rotationCount += 1;
      conn.lastRotationAtMs = Date.now();
      nextTargets = [...anchors, ...slice];
    } else {
      nextTargets = unique.slice(0, limit);
    }

    const nextSig = nextTargets.map((t) => t.nativeSymbol).sort().join(',');
    if (nextSig === conn.signature) return;

    const prevTargets = conn.targets;
    conn.targets = nextTargets;
    conn.signature = nextSig;

    if (!this.started || conn.stopped) return;

    if (exchange === 'BINANCE_FUTURES') {
      // Combined stream URL encodes symbols; reopen cleanly with new list
      this.reopen(conn, 'Dynamic subscription refresh');
      return;
    }

    if (conn.ws && conn.ws.readyState === WebSocket.OPEN) {
      const nextSet = new Set(nextTargets.map((t) => t.nativeSymbol));
      const toUnsub = prevTargets
        .map((t) => t.nativeSymbol)
        .filter((sym) => !nextSet.has(sym) && conn.activeNativeSymbols.has(sym));
      if (toUnsub.length > 0) {
        this.sendUnsubscriptions(conn, toUnsub);
      }
      const toSub = nextTargets.filter((t) => !conn.activeNativeSymbols.has(t.nativeSymbol));
      if (toSub.length > 0) {
        this.sendSubscriptions(conn, toSub);
      }
    }
  }

  /**
   * Explicitly trigger a real disconnect+reconnect test on a single exchange.
   */
  triggerReconnect(exchange: ScannerExchangeCode): boolean {
    const conn = this.connections.get(exchange);
    if (!conn || !this.started) return false;
    this.reopen(conn, 'Manual reconnect verification');
    return true;
  }

  getStatuses(): Record<ScannerExchangeCode, ExchangeTradeWsStatus> {
    const now = Date.now();
    const out = {} as Record<ScannerExchangeCode, ExchangeTradeWsStatus>;
    for (const ex of ALL_SCANNER_EXCHANGES) {
      const c = this.connections.get(ex)!;
      const cfg = EXCHANGE_WS_CONFIG[ex];
      const freshnessMs = c.lastTradeAtMs !== null ? Math.max(0, now - c.lastTradeAtMs) : null;
      let status: WsStreamStatus = 'DISCONNECTED';
      if (c.connected) {
        if (c.receivedTradeCount > 0 && freshnessMs !== null && freshnessMs <= 60_000) {
          status = 'LIVE';
        } else if (freshnessMs !== null && freshnessMs > 180_000) {
          status = 'STALE';
        } else {
          status = 'DELAYED';
        }
      } else if (c.lastError && c.receivedTradeCount === 0) {
        status = 'DISCONNECTED';
      }

      const activePairsWithTrades = this.aggregator.getAllPairStatsForExchange(ex).length;
      out[ex] = {
        exchange: ex,
        feedUrl: cfg.feedUrl,
        connected: c.connected,
        status,
        subscribedCount: c.targets.length,
        subscriptionLimit: Math.min(cfg.subscriptionLimit, this.maxSymbolsPerExchangeOverride ?? cfg.subscriptionLimit),
        subscribedSymbols: c.targets.map((t) => t.symbol),
        activePairsWithTrades,
        receivedTradeCount: c.receivedTradeCount,
        duplicateTradeCount: c.duplicateTradeCount,
        rejectedTradeCount: c.rejectedTradeCount,
        rejectBreakdown: { ...c.rejectBreakdown },
        sequenceMode: getSequenceContinuityMode(ex),
        sequenceGapCount: c.sequenceGapCount,
        rotationCount: c.rotationCount,
        lastRotationAtMs: c.lastRotationAtMs,
        reconnectCount: c.reconnectCount,
        lastMessageAtMs: c.lastMessageAtMs,
        lastTradeAtMs: c.lastTradeAtMs,
        lastTradeEventTimeMs: c.lastTradeEventTimeMs,
        lastReconnectAtMs: c.lastReconnectAtMs,
        dataFreshnessMs: freshnessMs,
        lastError: c.lastError,
      };
    }
    return out;
  }

  private clearTimers(conn: ManagedConnection): void {
    if (conn.reconnectTimer) {
      clearTimeout(conn.reconnectTimer);
      conn.reconnectTimer = null;
    }
    if (conn.heartbeatTimer) {
      clearInterval(conn.heartbeatTimer);
      conn.heartbeatTimer = null;
    }
    for (const t of conn.pendingSubTimers) {
      clearTimeout(t);
    }
    conn.pendingSubTimers = [];
  }

  private reopen(conn: ManagedConnection, reason: string): void {
    this.clearTimers(conn);
    conn.lastError = reason;
    if (conn.ws) {
      try {
        conn.ws.removeAllListeners();
        conn.ws.close();
      } catch {
        // Ignore close error
      }
      conn.ws = null;
    }
    conn.connected = false;
    conn.reconnectCount += 1;
    conn.lastReconnectAtMs = Date.now();
    this.openConnection(conn);
  }

  private scheduleReconnect(conn: ManagedConnection, reason: string): void {
    if (conn.stopped || conn.reconnectTimer) return;
    conn.connected = false;
    conn.lastError = reason;
    const delayMs = Math.min(30_000, 1_000 * Math.pow(2, Math.min(conn.reconnectAttempts, 5)));
    conn.reconnectAttempts += 1;
    conn.reconnectTimer = setTimeout(() => {
      conn.reconnectTimer = null;
      if (conn.stopped) return;
      conn.reconnectCount += 1;
      conn.lastReconnectAtMs = Date.now();
      this.openConnection(conn);
    }, delayMs);
  }

  private buildConnectUrl(conn: ManagedConnection): string {
    const cfg = EXCHANGE_WS_CONFIG[conn.exchange];
    if (conn.exchange === 'BINANCE_FUTURES') {
      const streams = conn.targets.map((t) => `${t.nativeSymbol.toLowerCase()}@aggTrade`).join('/');
      return `${cfg.feedUrl}?streams=${streams}`;
    }
    return cfg.feedUrl;
  }

  private openConnection(conn: ManagedConnection): void {
    if (conn.stopped) return;
    const url = this.buildConnectUrl(conn);
    let ws: WebSocket;
    try {
      ws = new WebSocket(url, {
        handshakeTimeout: 10_000,
        headers: { 'User-Agent': 'AsrafulDeltaRiver/2.0' },
      });
    } catch (err) {
      this.scheduleReconnect(conn, err instanceof Error ? err.message : String(err));
      return;
    }

    conn.ws = ws;

    ws.on('open', () => {
      if (conn.stopped) {
        ws.close();
        return;
      }
      conn.connected = true;
      conn.reconnectAttempts = 0;
      conn.lastError = null;
      this.sendSubscriptions(conn);
      this.startHeartbeat(conn);
    });

    ws.on('message', (raw) => {
      this.handleMessage(conn, raw as Buffer | ArrayBuffer | string, url);
    });

    ws.on('error', (err) => {
      conn.lastError = err.message || 'WebSocket error';
    });

    ws.on('close', (code, reasonBuf) => {
      if (conn.ws === ws) conn.ws = null;
      this.clearTimers(conn);
      const reason = reasonBuf?.toString() || `Closed (code ${code})`;
      this.scheduleReconnect(conn, reason);
    });
  }

  private startHeartbeat(conn: ManagedConnection): void {
    const cfg = EXCHANGE_WS_CONFIG[conn.exchange];
    if (conn.heartbeatTimer) clearInterval(conn.heartbeatTimer);

    conn.heartbeatTimer = setInterval(() => {
      const ws = conn.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;
      try {
        if (conn.exchange === 'BINANCE_FUTURES') {
          ws.ping();
        } else if (conn.exchange === 'BYBIT_PERP') {
          ws.send(JSON.stringify({ op: 'ping' }));
        } else if (conn.exchange === 'OKX_SWAP' || conn.exchange === 'BITGET_FUTURES') {
          ws.send('ping');
        } else if (conn.exchange === 'GATEIO_FUTURES') {
          ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: 'futures.ping' }));
        } else if (conn.exchange === 'BINGX_SWAP') {
          ws.send('Pong');
        }
      } catch {
        // Error handled by socket close event
      }
    }, cfg.heartbeatMs);
  }

  private sendUnsubscriptions(conn: ManagedConnection, nativeSymbols: string[]): void {
    const ws = conn.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || nativeSymbols.length === 0) return;

    const sendSafe = (payload: string) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    };

    if (conn.exchange === 'BYBIT_PERP') {
      const args = nativeSymbols.map((s) => `publicTrade.${s}`);
      for (let i = 0; i < args.length; i += 10) {
        sendSafe(JSON.stringify({ op: 'unsubscribe', args: args.slice(i, i + 10) }));
      }
    } else if (conn.exchange === 'OKX_SWAP') {
      const args = nativeSymbols.map((s) => ({ channel: 'trades', instId: s }));
      for (let i = 0; i < args.length; i += 20) {
        sendSafe(JSON.stringify({ op: 'unsubscribe', args: args.slice(i, i + 20) }));
      }
    } else if (conn.exchange === 'BITGET_FUTURES') {
      const args = nativeSymbols.map((s) => ({
        instType: 'USDT-FUTURES',
        channel: 'trade',
        instId: s,
      }));
      for (let i = 0; i < args.length; i += 20) {
        sendSafe(JSON.stringify({ op: 'unsubscribe', args: args.slice(i, i + 20) }));
      }
    } else if (conn.exchange === 'GATEIO_FUTURES') {
      sendSafe(
        JSON.stringify({
          time: Math.floor(Date.now() / 1000),
          channel: 'futures.trades',
          event: 'unsubscribe',
          payload: nativeSymbols,
        })
      );
    } else if (conn.exchange === 'BINGX_SWAP') {
      nativeSymbols.forEach((s, idx) => {
        sendSafe(
          JSON.stringify({
            id: `bx-unsub-${idx}-${Date.now()}`,
            reqType: 'unsub',
            dataType: `${s}@trade`,
          })
        );
      });
    }

    for (const s of nativeSymbols) {
      conn.activeNativeSymbols.delete(s);
    }
  }

  private sendSubscriptions(conn: ManagedConnection, subset?: SymbolSubscriptionTarget[]): void {
    const ws = conn.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const targets = subset ?? conn.targets;
    if (targets.length === 0) return;

    const sendSafe = (payload: string) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    };

    if (conn.exchange === 'BINANCE_FUTURES') {
      // Subscribed via combined stream query param
      conn.activeNativeSymbols = new Set(conn.targets.map((t) => t.nativeSymbol));
      return;
    }

    if (conn.exchange === 'BYBIT_PERP') {
      const args = targets.map((t) => `publicTrade.${t.nativeSymbol}`);
      for (let i = 0; i < args.length; i += 10) {
        sendSafe(JSON.stringify({ op: 'subscribe', args: args.slice(i, i + 10) }));
      }
      for (const t of targets) conn.activeNativeSymbols.add(t.nativeSymbol);
      return;
    }

    if (conn.exchange === 'OKX_SWAP') {
      const args = targets.map((t) => ({ channel: 'trades', instId: t.nativeSymbol }));
      for (let i = 0; i < args.length; i += 20) {
        sendSafe(JSON.stringify({ op: 'subscribe', args: args.slice(i, i + 20) }));
      }
      for (const t of targets) conn.activeNativeSymbols.add(t.nativeSymbol);
      return;
    }

    if (conn.exchange === 'BITGET_FUTURES') {
      const args = targets.map((t) => ({
        instType: 'USDT-FUTURES',
        channel: 'trade',
        instId: t.nativeSymbol,
      }));
      for (let i = 0; i < args.length; i += 20) {
        sendSafe(JSON.stringify({ op: 'subscribe', args: args.slice(i, i + 20) }));
      }
      for (const t of targets) conn.activeNativeSymbols.add(t.nativeSymbol);
      return;
    }

    if (conn.exchange === 'GATEIO_FUTURES') {
      const payload = targets.map((t) => t.nativeSymbol);
      sendSafe(
        JSON.stringify({
          time: Math.floor(Date.now() / 1000),
          channel: 'futures.trades',
          event: 'subscribe',
          payload,
        })
      );
      for (const t of targets) conn.activeNativeSymbols.add(t.nativeSymbol);
      return;
    }

    if (conn.exchange === 'BINGX_SWAP') {
      // Respect BingX subscribe rate limit by staggering slightly; track timers for clean shutdown
      targets.forEach((t, idx) => {
        const timer = setTimeout(() => {
          conn.pendingSubTimers = conn.pendingSubTimers.filter((x) => x !== timer);
          if (conn.stopped || conn.ws !== ws || ws.readyState !== WebSocket.OPEN) return;
          sendSafe(
            JSON.stringify({
              id: `bx-sub-${idx}-${Date.now()}`,
              reqType: 'sub',
              dataType: `${t.nativeSymbol}@trade`,
            })
          );
          conn.activeNativeSymbols.add(t.nativeSymbol);
        }, idx * 80);
        conn.pendingSubTimers.push(timer);
      });
    }
  }

  private handleMessage(conn: ManagedConnection, raw: Buffer | ArrayBuffer | string, url: string): void {
    const now = Date.now();
    conn.lastMessageAtMs = now;

    let text: string;
    try {
      text =
        conn.exchange === 'BINGX_SWAP'
          ? decodeBingxFrame(raw)
          : typeof raw === 'string'
            ? raw
            : Buffer.isBuffer(raw)
              ? raw.toString('utf8')
              : Buffer.from(raw).toString('utf8');
    } catch {
      conn.rejectedTradeCount += 1;
      return;
    }

    if (text === 'Ping' || text === 'ping') {
      try {
        if (conn.ws?.readyState === WebSocket.OPEN) {
          conn.ws.send(text === 'Ping' ? 'Pong' : 'pong');
        }
      } catch {
        // Ignore
      }
      return;
    }
    if (text === 'pong' || text === 'Pong') return;

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      return;
    }

    // Handle BingX JSON ping
    if (parsedJson && typeof parsedJson === 'object' && 'ping' in parsedJson) {
      try {
        const pingVal = (parsedJson as { ping: unknown }).ping;
        if (conn.ws?.readyState === WebSocket.OPEN) {
          conn.ws.send(JSON.stringify({ pong: pingVal }));
        }
      } catch {
        // Ignore
      }
      return;
    }

    // Capture explicit subscription / protocol error frames for diagnostics
    if (parsedJson && typeof parsedJson === 'object') {
      const obj = parsedJson as Record<string, unknown>;
      if (obj.event === 'error' || obj.success === false) {
        const msg = obj.msg ?? obj.ret_msg ?? obj.error ?? obj.code ?? 'Subscription error';
        conn.lastError = typeof msg === 'string' ? msg : JSON.stringify(msg);
      } else if (obj.error && typeof obj.error === 'object') {
        conn.lastError = JSON.stringify(obj.error);
      }
    }

    let batch: ParsedTradeBatch;
    switch (conn.exchange) {
      case 'BINANCE_FUTURES':
        batch = parseBinanceAggTrades(parsedJson, url, now);
        break;
      case 'BYBIT_PERP':
        batch = parseBybitPublicTrades(parsedJson, url, now);
        break;
      case 'OKX_SWAP':
        batch = parseOkxTrades(parsedJson, url, now);
        break;
      case 'BITGET_FUTURES':
        batch = parseBitgetTrades(parsedJson, url, now);
        break;
      case 'GATEIO_FUTURES':
        batch = parseGateioFuturesTrades(parsedJson, url, now);
        break;
      case 'BINGX_SWAP':
        batch = parseBingxTrades(parsedJson, url, now);
        break;
    }

    if (batch.rejectedCount > 0) {
      conn.rejectedTradeCount += batch.rejectedCount;
      if (batch.rejectBreakdown) {
        conn.rejectBreakdown.zeroOrInvalidSize += batch.rejectBreakdown.zeroOrInvalidSize;
        conn.rejectBreakdown.invalidPrice += batch.rejectBreakdown.invalidPrice;
        conn.rejectBreakdown.invalidTime += batch.rejectBreakdown.invalidTime;
        conn.rejectBreakdown.missingFields += batch.rejectBreakdown.missingFields;
      }
    }

    if (batch.skippedSequenceIds && batch.skippedSequenceIds.length > 0) {
      for (const skipped of batch.skippedSequenceIds) {
        this.seqTracker.observe(conn.exchange, skipped.symbol, skipped.sequenceId);
      }
    }

    for (const trade of batch.trades) {
      const isUnique = this.deduplicator.checkAndMark(trade.sourceExchange, trade.symbol, trade.exchangeTradeId);
      if (!isUnique) {
        conn.duplicateTradeCount += 1;
        continue;
      }
      const seqCheck = this.seqTracker.observe(trade.sourceExchange, trade.symbol, trade.sequenceId);
      if (seqCheck.gapDetected) {
        conn.sequenceGapCount += seqCheck.gapSize;
      }
      this.aggregator.ingest(trade);
      conn.receivedTradeCount += 1;
      conn.lastTradeAtMs = now;
      conn.lastTradeEventTimeMs = Math.max(conn.lastTradeEventTimeMs ?? 0, trade.exchangeEventTimeMs);
    }
  }
}
