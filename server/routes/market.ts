import { Router } from 'express';
import { analyzeFootprintImbalances, computeDeltaAnalytics } from '../../src/engine/orderFlowMath.ts';
import type { ExchangeCode, FootprintCandle, Timeframe } from '../../src/types/trading.ts';
import type { PersistenceAdapter } from '../db/types.ts';
import type { ExchangeFeedManager } from '../market/exchangeFeedManager.ts';
import type { OrderFlowAggregator } from '../market/orderFlowAggregator.ts';

const VALID_EXCHANGES = new Set<ExchangeCode>(['BINANCE_FUTURES', 'BYBIT_PERP']);
const VALID_TIMEFRAMES = new Set<Timeframe>(['1m', '5m', '15m', '1h', '4h']);

function parseExchange(raw: unknown): ExchangeCode {
  if (typeof raw === 'string' && VALID_EXCHANGES.has(raw as ExchangeCode)) {
    return raw as ExchangeCode;
  }
  return 'BINANCE_FUTURES';
}

function parseTimeframe(raw: unknown): Timeframe {
  if (typeof raw === 'string' && VALID_TIMEFRAMES.has(raw as Timeframe)) {
    return raw as Timeframe;
  }
  return '15m';
}

function parseSymbol(raw: unknown): string {
  if (typeof raw === 'string') {
    const clean = raw.trim().toUpperCase();
    if (/^[A-Z0-9]{4,20}$/.test(clean)) {
      return clean;
    }
  }
  return 'BTCUSDT';
}

function mergeCandleSeries(persisted: FootprintCandle[], live: FootprintCandle[]): FootprintCandle[] {
  const byTime = new Map<number, FootprintCandle>();
  for (const c of persisted) byTime.set(c.openTimeMs, c);
  for (const c of live) byTime.set(c.openTimeMs, c);
  return Array.from(byTime.values()).sort((a, b) => a.openTimeMs - b.openTimeMs);
}

export function createMarketRouter(
  feedManager: ExchangeFeedManager,
  aggregator: OrderFlowAggregator,
  persistence: PersistenceAdapter
): Router {
  const router = Router();

  router.get('/state', async (req, res) => {
    const exchange = parseExchange(req.query.exchange);
    const symbol = parseSymbol(req.query.symbol);
    const timeframe = parseTimeframe(req.query.timeframe);

    let candles = aggregator.getCandles(exchange, symbol, timeframe);
    if (candles.length === 0) {
      candles = await persistence.getRecentFootprintCandles(exchange, symbol, timeframe, 60);
    }

    const statuses = feedManager.getExchangeStatuses();
    const watchlist = feedManager.getSubscribedSymbols().flatMap((sym) =>
      (['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[]).map((ex) => {
        const ticker = aggregator.getTicker(ex, sym);
        return {
          symbol: sym,
          exchange: ex,
          lastPrice: ticker ? ticker.lastPrice : null,
          change24hPct: ticker ? ticker.changePct : null,
          volume24hUsd: ticker ? ticker.sessionQuoteVolume : null,
          cvdBias: !ticker
            ? ('UNAVAILABLE' as const)
            : ticker.cvd < 0
              ? ('NEGATIVE' as const)
              : ticker.cvd > 0
                ? ('POSITIVE' as const)
                : ('NEUTRAL' as const),
          feedStatus: statuses[ex].status,
        };
      })
    );

    res.json({
      exchange,
      symbol,
      timeframe,
      statuses,
      subscribedSymbols: feedManager.getSubscribedSymbols(),
      candles,
      imbalanceSummary: analyzeFootprintImbalances(candles, 3.0, 3, 1),
      deltaAnalytics: computeDeltaAnalytics(candles, 10, 1.5),
      orderBook: aggregator.getOrderBook(exchange, symbol),
      liquiditySweeps: aggregator.getLiquiditySweeps(),
      largeTrades: aggregator.getLargeTrades(symbol),
      watchlist,
      persistence: persistence.getStatus(),
    });
  });

  router.get('/orderbook-replay', (req, res) => {
    const exchange = parseExchange(req.query.exchange);
    const symbol = parseSymbol(req.query.symbol);
    const snapshots = aggregator.getOrderBookHistory(exchange, symbol);
    res.json({
      exchange,
      symbol,
      totalSnapshots: snapshots.length,
      snapshots,
    });
  });

  router.get('/replay', async (req, res) => {
    const exchange = parseExchange(req.query.exchange);
    const symbol = parseSymbol(req.query.symbol);
    const timeframe = parseTimeframe(req.query.timeframe);
    const limitRaw = Number(req.query.limit || 100);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.floor(limitRaw))) : 100;

    const persisted = await persistence.getRecentFootprintCandles(exchange, symbol, timeframe, limit);
    const live = aggregator.getCandles(exchange, symbol, timeframe);
    const candles = mergeCandleSeries(persisted, live).slice(-limit);

    res.json({
      exchange,
      symbol,
      timeframe,
      totalFrames: candles.length,
      sourceMode: persistence.getMode(),
      candles,
      imbalanceSummary: analyzeFootprintImbalances(candles, 3.0, 3, 1),
      deltaAnalytics: computeDeltaAnalytics(candles, 10, 1.5),
    });
  });

  router.post('/connect', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedExchanges = Array.isArray(body.exchanges)
      ? body.exchanges.filter((e): e is ExchangeCode => typeof e === 'string' && VALID_EXCHANGES.has(e as ExchangeCode))
      : (['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[]);

    if (requestedExchanges.length === 0) {
      res.status(400).json({ error: 'At least one valid exchange (BINANCE_FUTURES or BYBIT_PERP) is required.' });
      return;
    }

    const requestedSymbols = Array.isArray(body.symbols)
      ? body.symbols
          .filter((s): s is string => typeof s === 'string')
          .map((s) => s.trim().toUpperCase())
          .filter((s) => /^[A-Z0-9]{4,20}$/.test(s))
      : undefined;

    feedManager.connect(requestedExchanges, requestedSymbols);
    res.json({
      ok: true,
      statuses: feedManager.getExchangeStatuses(),
      subscribedSymbols: feedManager.getSubscribedSymbols(),
    });
  });

  router.post('/disconnect', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const requestedExchanges = Array.isArray(body.exchanges)
      ? body.exchanges.filter((e): e is ExchangeCode => typeof e === 'string' && VALID_EXCHANGES.has(e as ExchangeCode))
      : (['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[]);

    feedManager.disconnect(requestedExchanges.length > 0 ? requestedExchanges : ['BINANCE_FUTURES', 'BYBIT_PERP']);
    res.json({
      ok: true,
      statuses: feedManager.getExchangeStatuses(),
    });
  });

  router.get('/logs', async (_req, res) => {
    const logs = await persistence.getRecentLogs(30);
    res.json({ logs });
  });

  return router;
}
