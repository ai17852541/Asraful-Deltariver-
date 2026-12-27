import { Router } from 'express';
import type { ScannerConfigSettings, ScannerExchangeCode } from '../../src/types/trading.ts';
import type { PersistenceAdapter } from '../db/types.ts';
import type { AutonomousMarketScanner } from '../scanner/autonomousMarketScanner.ts';
import { ALL_SCANNER_EXCHANGES } from '../scanner/exchangeAdapters.ts';
import type { MultiExchangeTradeWsManager } from '../scanner/tradeWs/multiExchangeTradeWsManager.ts';

export function createScannerRouter(
  scanner: AutonomousMarketScanner,
  persistence: PersistenceAdapter,
  tradeWsManager?: MultiExchangeTradeWsManager
): Router {
  const router = Router();

  router.get('/state', (_req, res) => {
    res.json({
      ...scanner.getStateSnapshot(),
      persistenceMode: persistence.getMode(),
    });
  });

  router.get('/ws-status', (_req, res) => {
    if (!tradeWsManager) {
      res.status(503).json({ error: 'Multi-exchange trade WebSocket manager not initialized.' });
      return;
    }
    const statuses = tradeWsManager.getStatuses();
    res.json({
      exchanges: ALL_SCANNER_EXCHANGES.map((code) => statuses[code]),
      updatedAtMs: Date.now(),
    });
  });

  router.get('/trades', (req, res) => {
    if (!tradeWsManager) {
      res.status(503).json({ error: 'Multi-exchange trade WebSocket manager not initialized.' });
      return;
    }
    const rawEx = typeof req.query.exchange === 'string' ? req.query.exchange.toUpperCase() : 'BINANCE_FUTURES';
    const exchange = (ALL_SCANNER_EXCHANGES.includes(rawEx as ScannerExchangeCode)
      ? rawEx
      : 'BINANCE_FUTURES') as ScannerExchangeCode;
    const symbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : 'BTCUSDT';
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 40;
    const stats = tradeWsManager.aggregator.getPairStats(exchange, symbol);
    const trades = tradeWsManager.aggregator.getRecentTrades(exchange, symbol, Number.isFinite(limit) ? limit : 40);
    const candles15m = tradeWsManager.aggregator.getCandles(exchange, symbol, '15m');
    res.json({
      exchange,
      symbol,
      dataStatus: stats ? 'LIVE' : 'DATA_UNAVAILABLE',
      stats,
      trades,
      footprintBars15m: candles15m.slice(-5),
      updatedAtMs: Date.now(),
    });
  });

  router.post('/ws-reconnect', (req, res) => {
    if (!tradeWsManager) {
      res.status(503).json({ error: 'Multi-exchange trade WebSocket manager not initialized.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawEx = typeof body.exchange === 'string' ? body.exchange.toUpperCase() : '';
    if (!ALL_SCANNER_EXCHANGES.includes(rawEx as ScannerExchangeCode)) {
      res.status(400).json({ error: 'Invalid exchange code for reconnect.' });
      return;
    }
    const ok = tradeWsManager.triggerReconnect(rawEx as ScannerExchangeCode);
    res.json({ ok, exchange: rawEx, status: tradeWsManager.getStatuses()[rawEx as ScannerExchangeCode] });
  });

  router.get('/universe', (req, res) => {
    const parseOptNum = (v: unknown): number | undefined => {
      if (v === undefined || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) ? n : undefined;
    };

    const paged = scanner.getFilteredUniverse({
      exchange: typeof req.query.exchange === 'string' ? req.query.exchange : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      minVolumeUsd: parseOptNum(req.query.minVolumeUsd),
      minLiquidityUsd: parseOptNum(req.query.minLiquidityUsd),
      minVolatilityPct: parseOptNum(req.query.minVolatilityPct),
      newListingsOnly: req.query.newListingsOnly === 'true',
      page: req.query.page !== undefined ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize !== undefined ? Number(req.query.pageSize) : 50,
    });
    res.json(paged);
  });

  router.get('/errors', async (req, res) => {
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;
    const errors = scanner.getErrors(Number.isFinite(limit) ? limit : 50);
    res.json({ errors, count: errors.length });
  });

  router.post('/control', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const action = typeof body.action === 'string' ? body.action.trim().toUpperCase() : '';

    if (action === 'START') {
      scanner.updateConfig({ enabled: true });
      await scanner.start();
      res.json(scanner.getStateSnapshot());
      return;
    }
    if (action === 'STOP') {
      await scanner.stop();
      res.json(scanner.getStateSnapshot());
      return;
    }
    if (action === 'RUN_NOW') {
      // Trigger async cycle immediately without blocking HTTP response
      void scanner.runSingleCycle({ forceUniverseRefresh: false });
      res.json(scanner.getStateSnapshot());
      return;
    }
    if (action === 'REFRESH_UNIVERSE') {
      const result = await scanner.refreshUniverse();
      res.json({ result, state: scanner.getStateSnapshot() });
      return;
    }
    res.status(400).json({ error: 'Invalid scanner control action. Use START, STOP, RUN_NOW, or REFRESH_UNIVERSE.' });
  });

  router.post('/config', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const patch: Partial<ScannerConfigSettings> = {};

    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    if (typeof body.minVolumeUsd24h === 'number') patch.minVolumeUsd24h = body.minVolumeUsd24h;
    if (typeof body.minLiquidityUsd === 'number') patch.minLiquidityUsd = body.minLiquidityUsd;
    if (typeof body.workerLimit === 'number') patch.workerLimit = body.workerLimit;
    if (typeof body.maxFreshnessMs === 'number') patch.maxFreshnessMs = body.maxFreshnessMs;
    if (typeof body.scanIntervalMs === 'number') patch.scanIntervalMs = body.scanIntervalMs;
    if (typeof body.universeRefreshIntervalMs === 'number') {
      patch.universeRefreshIntervalMs = body.universeRefreshIntervalMs;
    }
    if (typeof body.maxSymbolsPerExchangeCycle === 'number') {
      patch.maxSymbolsPerExchangeCycle = body.maxSymbolsPerExchangeCycle;
    }
    if (body.enabledExchanges && typeof body.enabledExchanges === 'object') {
      const rawEx = body.enabledExchanges as Record<string, unknown>;
      const current = scanner.getStateSnapshot().config.enabledExchanges;
      const nextEx = { ...current };
      for (const code of ALL_SCANNER_EXCHANGES) {
        if (typeof rawEx[code] === 'boolean') {
          nextEx[code as ScannerExchangeCode] = rawEx[code] as boolean;
        }
      }
      patch.enabledExchanges = nextEx;
    }

    const updated = scanner.updateConfig(patch);
    await persistence.logSystemEvent('scanner', 'INFO', 'Autonomous scanner configuration updated', {
      enabled: updated.enabled,
      workerLimit: updated.workerLimit,
      minVolumeUsd24h: updated.minVolumeUsd24h,
      minLiquidityUsd: updated.minLiquidityUsd,
    });
    res.json({ config: updated, state: scanner.getStateSnapshot() });
  });

  return router;
}
