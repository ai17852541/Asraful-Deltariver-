import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocket, WebSocketServer } from 'ws';
import type { ExchangeCode, Timeframe } from './src/types/trading.ts';
import { getServerConfig } from './server/config/env.ts';
import { createPersistenceAdapter } from './server/db/persistenceAdapter.ts';
import {
  AdminAuthService,
  createAuthRouter,
  createRateLimiter,
  securityHeadersMiddleware,
} from './server/middleware/security.ts';
import { ExchangeFeedManager } from './server/market/exchangeFeedManager.ts';
import { OrderFlowAggregator } from './server/market/orderFlowAggregator.ts';
import { DEFAULT_STRATEGY_VERSIONS } from './src/engine/shortSignalEngine.ts';
import { createMarketRouter } from './server/routes/market.ts';
import { createNotificationsRouter } from './server/routes/notifications.ts';
import { createArchiveAnalyticsSettingsRouters } from './server/routes/archiveAnalyticsSettings.ts';
import {
  createPhase79Routers,
  settleTrackedSignalsAndPaperTrades,
} from './server/routes/phase79.ts';
import { createSystemRouter } from './server/routes/system.ts';
import { createScannerRouter } from './server/routes/scanner.ts';
import { createParityRouter } from './server/routes/parity.ts';
import { AutonomousMarketScanner } from './server/scanner/autonomousMarketScanner.ts';
import { MultiExchangeTradeWsManager } from './server/scanner/tradeWs/multiExchangeTradeWsManager.ts';
import { AppSettingsStore } from './server/services/appSettingsStore.ts';
import { EconomicCalendarService } from './server/services/economicCalendarService.ts';
import { NotificationLifecycleService } from './server/services/notificationEngine.ts';
import { OptionsOiService } from './server/services/optionsOiService.ts';
import { OrderManagementService } from './server/services/orderManagementService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ClientViewSubscription {
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
}

const VALID_EXCHANGES = new Set<ExchangeCode>(['BINANCE_FUTURES', 'BYBIT_PERP']);
const VALID_TIMEFRAMES = new Set<Timeframe>(['1m', '5m', '15m', '1h', '4h']);

async function bootstrap() {
  const config = getServerConfig();
  const persistence = await createPersistenceAdapter();
  const aggregator = new OrderFlowAggregator(120);
  const feedManager = new ExchangeFeedManager({
    aggregator,
    persistence,
    binanceWsUrl: config.exchanges.binanceWsUrl,
    bybitWsUrl: config.exchanges.bybitWsUrl,
  });

  await persistence.seedStrategyVersions(DEFAULT_STRATEGY_VERSIONS);
  await persistence.logSystemEvent('system', 'INFO', `Persistence initialized in ${persistence.getMode()} mode`, {
    databaseName: persistence.getStatus().databaseName,
  });

  const settingsStore = new AppSettingsStore();
  const notificationService = new NotificationLifecycleService({ persistence, settingsStore });
  const economicCalendarService = new EconomicCalendarService();
  const optionsOiService = new OptionsOiService();
  const orderManagementService = new OrderManagementService();
  const tradeWsManager = new MultiExchangeTradeWsManager();
  const scanner = new AutonomousMarketScanner({
    persistence,
    aggregator,
    settingsStore,
    notificationService,
    tradeWsManager,
  });
  // Restore persisted DOM snapshots into OrderFlowAggregator so replay survives restarts
  for (const ex of ['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[]) {
    for (const sym of feedManager.getSubscribedSymbols()) {
      const restored = await persistence.getRecentOrderBookSnapshots(ex, sym, 80).catch(() => []);
      if (restored.length > 0) {
        aggregator.seedOrderBookHistory(ex, sym, restored);
      }
    }
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware);

  const authService = new AdminAuthService({ persistToDisk: true });
  const globalApiLimiter = createRateLimiter({ windowMs: 60_000, max: 180, keyPrefix: 'api' });
  const strictMutatingLimiter = createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'mutate' });
  const defaultJsonParser = express.json({ limit: '100kb' });

  // Apply 100kb JSON limit everywhere except the PNG screenshot endpoint (which parses 6mb AFTER auth)
  app.use('/api', (req, res, next) => {
    if (req.method === 'POST' && req.path === '/parity/telegram/screenshot') {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  app.use('/api', globalApiLimiter);
  app.use('/api/auth', createAuthRouter(authService));

  // Protect ALL mutating API routes (except /api/auth/*) with rate limit + admin session auth
  app.use('/api', (req, res, next) => {
    if (req.path.startsWith('/auth/')) {
      next();
      return;
    }
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    strictMutatingLimiter(req, res, (limitErr) => {
      if (limitErr) {
        next(limitErr);
        return;
      }
      authService.requireAdmin(req, res, next);
    });
  });

  const { signalsRouter, backtestRouter, paperRouter } = createPhase79Routers(
    feedManager,
    aggregator,
    persistence,
    notificationService
  );
  const { signalArchiveRouter, analyticsRouter, settingsRouter } =
    createArchiveAnalyticsSettingsRouters({
      persistence,
      feedManager,
      notificationService,
      settingsStore,
      tradeWsManager,
    });

  app.use('/api/system', createSystemRouter(persistence, feedManager));
  app.use('/api/market', createMarketRouter(feedManager, aggregator, persistence));
  app.use('/api/signals', signalArchiveRouter);
  app.use('/api/signals', signalsRouter);
  app.use('/api/analytics', analyticsRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/backtest', backtestRouter);
  app.use('/api/paper', paperRouter);
  app.use('/api/notifications', createNotificationsRouter(persistence, notificationService));
  app.use('/api/scanner', createScannerRouter(scanner, persistence, tradeWsManager));
  app.use(
    '/api/parity',
    createParityRouter({
      economicCalendarService,
      optionsOiService,
      orderManagementService,
      aggregator,
      requireAdmin: authService.requireAdmin,
      strictLimiter: strictMutatingLimiter,
    })
  );

  if (config.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/market' });
  const clientSubscriptions = new Map<WebSocket, ClientViewSubscription>();

  const buildSnapshotForClient = (sub: ClientViewSubscription) => {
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

    const candles = aggregator.getCandles(sub.exchange, sub.symbol, sub.timeframe);
    return JSON.stringify({
      type: 'MARKET_SNAPSHOT',
      exchange: sub.exchange,
      symbol: sub.symbol,
      timeframe: sub.timeframe,
      statuses,
      candles,
      imbalanceSummary: aggregator.getImbalanceSummary(sub.exchange, sub.symbol, sub.timeframe),
      deltaAnalytics: aggregator.getDeltaAnalytics(sub.exchange, sub.symbol, sub.timeframe),
      orderBook: aggregator.getOrderBook(sub.exchange, sub.symbol),
      liquiditySweeps: aggregator.getLiquiditySweeps(),
      largeTrades: aggregator.getLargeTrades(sub.symbol),
      watchlist,
      persistence: persistence.getStatus(),
      timestampMs: Date.now(),
    });
  };

  wss.on('connection', (ws) => {
    const defaultSub: ClientViewSubscription = {
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
    };
    clientSubscriptions.set(ws, defaultSub);

    if (ws.readyState === WebSocket.OPEN) {
      ws.send(buildSnapshotForClient(defaultSub));
    }

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
        if (msg.type === 'SELECT_VIEW') {
          const nextExchange = VALID_EXCHANGES.has(msg.exchange as ExchangeCode)
            ? (msg.exchange as ExchangeCode)
            : defaultSub.exchange;
          const nextTimeframe = VALID_TIMEFRAMES.has(msg.timeframe as Timeframe)
            ? (msg.timeframe as Timeframe)
            : defaultSub.timeframe;
          const rawSymbol = typeof msg.symbol === 'string' ? msg.symbol.trim().toUpperCase() : '';
          const nextSymbol = /^[A-Z0-9]{4,20}$/.test(rawSymbol) ? rawSymbol : defaultSub.symbol;

          const updatedSub: ClientViewSubscription = {
            exchange: nextExchange,
            symbol: nextSymbol,
            timeframe: nextTimeframe,
          };
          clientSubscriptions.set(ws, updatedSub);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(buildSnapshotForClient(updatedSub));
          }
        }
      } catch {
        // Ignore malformed client WS messages
      }
    });

    ws.on('close', () => {
      clientSubscriptions.delete(ws);
    });
  });

  notificationService.onUpdate(() => {
    const noticeMsg = JSON.stringify({ type: 'NOTIFICATIONS_UPDATED', timestampMs: Date.now() });
    for (const [ws] of clientSubscriptions.entries()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(noticeMsg);
      }
    }
  });

  // Throttled broadcast (max 4 Hz) to keep client canvas rendering smooth
  let broadcastTimer: NodeJS.Timeout | null = null;
  let lastPaperSettleMs = 0;
  feedManager.onMarketUpdate(() => {
    const now = Date.now();
    if (now - lastPaperSettleMs > 2000) {
      lastPaperSettleMs = now;
      void settleTrackedSignalsAndPaperTrades(aggregator, persistence, notificationService);
      const pendingOrders = orderManagementService.listOrders('PENDING');
      if (pendingOrders.length > 0) {
        const pxMap: Record<string, number> = {};
        for (const o of pendingOrders) {
          const t = aggregator.getTicker(o.exchange, o.symbol);
          if (t && t.lastPrice > 0) pxMap[`${o.exchange}:${o.symbol}`] = t.lastPrice;
        }
        orderManagementService.evaluateTriggers(pxMap, now);
      }
    }
    if (broadcastTimer) return;
    broadcastTimer = setTimeout(() => {
      broadcastTimer = null;
      for (const [ws, sub] of clientSubscriptions.entries()) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(buildSnapshotForClient(sub));
        }
      }
    }, 250);
  });

  httpServer.listen(config.port, '0.0.0.0', () => {
    console.log(`[ASRAFUL DELTARIVER] Server running on http://0.0.0.0:${config.port} (${config.nodeEnv})`);
    console.log(`[ASRAFUL DELTARIVER] Persistence mode: ${persistence.getMode()} (${persistence.getStatus().databaseName})`);
    notificationService.startScheduler(60_000);
    if (process.env.DISABLE_AUTO_CONNECT !== 'true') {
      feedManager.connect(['BINANCE_FUTURES', 'BYBIT_PERP']);
    }
    if (process.env.DISABLE_AUTO_SCANNER !== 'true') {
      tradeWsManager.start();
      void scanner.start();
    }
  });

  let shuttingDown = false;
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[ASRAFUL DELTARIVER] Received ${signal}, performing graceful shutdown...`);
    const safetyTimer = setTimeout(() => {
      console.error('[ASRAFUL DELTARIVER] Shutdown timed out after 10s; forcing exit.');
      process.exit(1);
    }, 10_000);
    safetyTimer.unref();

    try {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await scanner.stop();
      notificationService.stopScheduler();
      if (broadcastTimer) {
        clearTimeout(broadcastTimer);
        broadcastTimer = null;
      }
      await feedManager.shutdown();
      tradeWsManager.stop();
      await persistence.flush();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await persistence.close();
    } catch {
      // Ignore shutdown errors to exit cleanly
    } finally {
      clearTimeout(safetyTimer);
    }
    process.exit(0);
  };
  process.once('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => void gracefulShutdown('SIGINT'));
}

bootstrap().catch((err) => {
  console.error('[ASRAFUL DELTARIVER] Failed to start server:', err);
  process.exit(1);
});
