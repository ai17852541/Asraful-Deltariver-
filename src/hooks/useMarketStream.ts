import { useCallback, useEffect, useRef, useState } from 'react';
import { adminFetch } from '../lib/adminAuthClient.ts';
import type {
  DeltaAnalyticsSummary,
  ExchangeCode,
  FeedStatus,
  FootprintCandle,
  LargeTradeEvent,
  LiquiditySweepEvent,
  MarketWatchlistItem,
  OrderBookSnapshot,
  Timeframe,
  VolumeImbalanceSummary,
} from '../types/trading.ts';

export interface ExchangeStatusClient {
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

export interface PersistenceStatusClient {
  mode: 'MYSQL_8' | 'LOCAL_DEV_STORAGE';
  databaseName: string;
  mysqlConfigured: boolean;
  mysqlConnected: boolean;
  fallbackReason: string | null;
  storedCounts: {
    trades: number;
    candles: number;
    orderBookSnapshots: number;
    logs: number;
  };
}

export interface MarketStatePayload {
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  statuses: Record<ExchangeCode, ExchangeStatusClient>;
  candles: FootprintCandle[];
  imbalanceSummary?: VolumeImbalanceSummary;
  deltaAnalytics?: DeltaAnalyticsSummary;
  orderBook: OrderBookSnapshot | null;
  liquiditySweeps?: LiquiditySweepEvent[];
  largeTrades: LargeTradeEvent[];
  watchlist: MarketWatchlistItem[];
  persistence: PersistenceStatusClient | null;
}

export interface ReplayPayload {
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  totalFrames: number;
  sourceMode: 'MYSQL_8' | 'LOCAL_DEV_STORAGE';
  candles: FootprintCandle[];
}

export interface OrderBookReplayPayload {
  exchange: ExchangeCode;
  symbol: string;
  totalSnapshots: number;
  snapshots: OrderBookSnapshot[];
}

export function useMarketStream(
  exchange: ExchangeCode,
  symbol: string,
  timeframe: Timeframe
) {
  const [statuses, setStatuses] = useState<Record<ExchangeCode, ExchangeStatusClient> | null>(null);
  const [candles, setCandles] = useState<FootprintCandle[]>([]);
  const [imbalanceSummary, setImbalanceSummary] = useState<VolumeImbalanceSummary | null>(null);
  const [deltaAnalytics, setDeltaAnalytics] = useState<DeltaAnalyticsSummary | null>(null);
  const [orderBook, setOrderBook] = useState<OrderBookSnapshot | null>(null);
  const [liquiditySweeps, setLiquiditySweeps] = useState<LiquiditySweepEvent[]>([]);
  const [largeTrades, setLargeTrades] = useState<LargeTradeEvent[]>([]);
  const [watchlist, setWatchlist] = useState<MarketWatchlistItem[]>([]);
  const [persistence, setPersistence] = useState<PersistenceStatusClient | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const viewRef = useRef({ exchange, symbol, timeframe });
  viewRef.current = { exchange, symbol, timeframe };

  const applyPayload = useCallback((payload: MarketStatePayload) => {
    setStatuses(payload.statuses);
    setPersistence(payload.persistence ?? null);

    if (
      payload.exchange === viewRef.current.exchange &&
      payload.symbol === viewRef.current.symbol &&
      payload.timeframe === viewRef.current.timeframe
    ) {
      setCandles(Array.isArray(payload.candles) ? payload.candles : []);
      setImbalanceSummary(payload.imbalanceSummary ?? null);
      setDeltaAnalytics(payload.deltaAnalytics ?? null);
      setOrderBook(payload.orderBook ?? null);
      setLiquiditySweeps(Array.isArray(payload.liquiditySweeps) ? payload.liquiditySweeps : []);
      setLargeTrades(Array.isArray(payload.largeTrades) ? payload.largeTrades : []);
    }
    if (Array.isArray(payload.watchlist)) {
      setWatchlist(payload.watchlist);
    }
  }, []);

  const fetchSnapshot = useCallback(async () => {
    try {
      const params = new URLSearchParams({ exchange, symbol, timeframe });
      const res = await fetch(`/api/market/state?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as MarketStatePayload;
      applyPayload(data);
    } catch {
      // Handled by WS reconnect / health probe
    }
  }, [exchange, symbol, timeframe, applyPayload]);

  useEffect(() => {
    void fetchSnapshot();
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'SELECT_VIEW',
          exchange,
          symbol,
          timeframe,
        })
      );
    }
  }, [exchange, symbol, timeframe, fetchSnapshot]);

  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connectWs = () => {
      if (closedByUnmount) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/market`);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        ws.send(
          JSON.stringify({
            type: 'SELECT_VIEW',
            exchange: viewRef.current.exchange,
            symbol: viewRef.current.symbol,
            timeframe: viewRef.current.timeframe,
          })
        );
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as MarketStatePayload & { type?: string };
          if (parsed.type === 'MARKET_SNAPSHOT') {
            applyPayload(parsed);
          } else if (parsed.type === 'NOTIFICATIONS_UPDATED') {
            window.dispatchEvent(new CustomEvent('deltariver:notifications-updated'));
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onclose = () => {
        wsRef.current = null;
        if (closedByUnmount) return;
        attempt += 1;
        const delay = Math.min(15_000, 1500 * attempt);
        reconnectTimer = window.setTimeout(connectWs, delay);
      };
    };

    connectWs();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [applyPayload]);

  const connectExchanges = useCallback(
    async (exchanges: ExchangeCode[] = ['BINANCE_FUTURES', 'BYBIT_PERP'], symbols?: string[]) => {
      setActionLoading(true);
      setActionError(null);
      try {
        const res = await adminFetch('/api/market/connect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ exchanges, symbols }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        await fetchSnapshot();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Failed to connect public streams');
      } finally {
        setActionLoading(false);
      }
    },
    [fetchSnapshot]
  );

  const disconnectExchanges = useCallback(
    async (exchanges: ExchangeCode[] = ['BINANCE_FUTURES', 'BYBIT_PERP']) => {
      setActionLoading(true);
      setActionError(null);
      try {
        const res = await adminFetch('/api/market/disconnect', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ exchanges }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        await fetchSnapshot();
      } catch (err) {
        setActionError(err instanceof Error ? err.message : 'Failed to disconnect streams');
      } finally {
        setActionLoading(false);
      }
    },
    [fetchSnapshot]
  );

  const fetchReplayCandles = useCallback(
    async (targetExchange: ExchangeCode, targetSymbol: string, targetTimeframe: Timeframe): Promise<ReplayPayload> => {
      const params = new URLSearchParams({
        exchange: targetExchange,
        symbol: targetSymbol,
        timeframe: targetTimeframe,
        limit: '120',
      });
      const res = await fetch(`/api/market/replay?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return (await res.json()) as ReplayPayload;
    },
    []
  );

  const fetchOrderBookReplay = useCallback(
    async (targetExchange: ExchangeCode, targetSymbol: string): Promise<OrderBookSnapshot[]> => {
      const params = new URLSearchParams({
        exchange: targetExchange,
        symbol: targetSymbol,
      });
      const res = await fetch(`/api/market/orderbook-replay?${params.toString()}`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = (await res.json()) as OrderBookReplayPayload;
      return Array.isArray(data.snapshots) ? data.snapshots : [];
    },
    []
  );

  return {
    statuses,
    candles,
    imbalanceSummary,
    deltaAnalytics,
    orderBook,
    liquiditySweeps,
    largeTrades,
    watchlist,
    persistence,
    actionLoading,
    actionError,
    connectExchanges,
    disconnectExchanges,
    fetchReplayCandles,
    fetchOrderBookReplay,
    refreshSnapshot: fetchSnapshot,
  };
}
