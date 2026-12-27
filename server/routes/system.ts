import { Router } from 'express';
import { getServerConfig } from '../config/env.ts';
import type { PersistenceAdapter } from '../db/types.ts';
import type { ExchangeFeedManager } from '../market/exchangeFeedManager.ts';
import { CORE_MODULE_REGISTRY } from '../services/architectureRegistry.ts';

export function createSystemRouter(
  persistence: PersistenceAdapter,
  feedManager: ExchangeFeedManager
): Router {
  const systemRouter = Router();

  systemRouter.get('/health', (_req, res) => {
    const config = getServerConfig();
    const persistenceStatus = persistence.getStatus();
    const exchangeStatuses = feedManager.getExchangeStatuses();

    const overallFeedStatus =
      exchangeStatuses.BINANCE_FUTURES.status === 'LIVE' || exchangeStatuses.BYBIT_PERP.status === 'LIVE'
        ? 'LIVE'
        : exchangeStatuses.BINANCE_FUTURES.status === 'DELAYED' || exchangeStatuses.BYBIT_PERP.status === 'DELAYED'
          ? 'DELAYED'
          : 'DISCONNECTED';

    res.json({
      status: 'OK',
      platform: 'ASRAFUL DELTARIVER',
      phase: 'PHASE_2_3_4_ACTIVE',
      timestampMs: Date.now(),
      marketFeedStatus: overallFeedStatus,
      exchanges: exchangeStatuses,
      database: {
        engine: persistenceStatus.mode === 'MYSQL_8' ? 'MySQL 8' : 'Local Development Storage Adapter',
        mode: persistenceStatus.mode,
        databaseName: persistenceStatus.databaseName,
        configured: persistenceStatus.mysqlConfigured,
        connected: persistenceStatus.mysqlConnected,
        fallbackReason: persistenceStatus.fallbackReason,
        storedCounts: persistenceStatus.storedCounts,
      },
      telegram: {
        configured: config.telegram.configured,
        enabled: config.telegram.configured,
        status: config.telegram.configured ? 'CONFIGURED' : 'NOT_CONFIGURED',
      },
      signalPolicy: config.signalConstraints,
    });
  });

  systemRouter.get('/architecture', (_req, res) => {
    res.json({
      totalModules: CORE_MODULE_REGISTRY.length,
      modules: CORE_MODULE_REGISTRY,
    });
  });

  return systemRouter;
}
