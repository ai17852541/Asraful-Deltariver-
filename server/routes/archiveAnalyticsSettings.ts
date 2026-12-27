import { Router } from 'express';
import type {
  AppSettingsState,
  ConfiguredExchangeEntry,
} from '../../src/types/trading.ts';
import type { PersistenceAdapter } from '../db/types.ts';
import type { ExchangeFeedManager } from '../market/exchangeFeedManager.ts';
import type { MultiExchangeTradeWsManager } from '../scanner/tradeWs/multiExchangeTradeWsManager.ts';
import type { AppSettingsStore } from '../services/appSettingsStore.ts';
import {
  MARGIN_SL_LOSS_THRESHOLD_PCT,
  MARGIN_TP_PROFIT_THRESHOLD_PCT,
  type NotificationLifecycleService,
} from '../services/notificationEngine.ts';
import {
  buildSignalAnalyticsSummary,
  buildUnifiedSignalArchive,
  filterAndPaginateArchive,
} from '../services/signalArchiveService.ts';

function buildExchangeCatalog(
  feedManager: ExchangeFeedManager,
  settingsStore: AppSettingsStore,
  tradeWsManager?: MultiExchangeTradeWsManager
): ConfiguredExchangeEntry[] {
  const statuses = feedManager.getExchangeStatuses();
  const wsStatuses = tradeWsManager?.getStatuses();
  const custom = settingsStore.getSettings().customExchanges;

  const builtIn: ConfiguredExchangeEntry[] = [
    {
      code: 'BINANCE_FUTURES',
      displayName: 'Binance USDT Futures',
      wsEndpoint: statuses.BINANCE_FUTURES.endpoint,
      enabled: statuses.BINANCE_FUTURES.enabled || Boolean(wsStatuses?.BINANCE_FUTURES?.connected || (wsStatuses?.BINANCE_FUTURES?.subscribedCount ?? 0) > 0),
      tradingEnabled: false,
      publicFeedSupported: true,
      connectionStatus: statuses.BINANCE_FUTURES.status === 'LIVE' ? 'LIVE' : wsStatuses?.BINANCE_FUTURES?.status ?? statuses.BINANCE_FUTURES.status,
      lastTradeTimeMs: statuses.BINANCE_FUTURES.lastTradeTimeMs ?? wsStatuses?.BINANCE_FUTURES?.lastTradeEventTimeMs ?? null,
      lastError: statuses.BINANCE_FUTURES.lastError ?? wsStatuses?.BINANCE_FUTURES?.lastError ?? null,
      isCustom: false,
    },
    {
      code: 'BYBIT_PERP',
      displayName: 'Bybit USDT Perpetual',
      wsEndpoint: statuses.BYBIT_PERP.endpoint,
      enabled: statuses.BYBIT_PERP.enabled || Boolean(wsStatuses?.BYBIT_PERP?.connected || (wsStatuses?.BYBIT_PERP?.subscribedCount ?? 0) > 0),
      tradingEnabled: false,
      publicFeedSupported: true,
      connectionStatus: statuses.BYBIT_PERP.status === 'LIVE' ? 'LIVE' : wsStatuses?.BYBIT_PERP?.status ?? statuses.BYBIT_PERP.status,
      lastTradeTimeMs: statuses.BYBIT_PERP.lastTradeTimeMs ?? wsStatuses?.BYBIT_PERP?.lastTradeEventTimeMs ?? null,
      lastError: statuses.BYBIT_PERP.lastError ?? wsStatuses?.BYBIT_PERP?.lastError ?? null,
      isCustom: false,
    },
    {
      code: 'OKX_SWAP',
      displayName: 'OKX Perpetual Swap',
      wsEndpoint: wsStatuses?.OKX_SWAP?.feedUrl ?? 'wss://ws.okx.com:8443/ws/v5/public',
      enabled: Boolean(wsStatuses?.OKX_SWAP?.connected || (wsStatuses?.OKX_SWAP?.subscribedCount ?? 0) > 0),
      tradingEnabled: false,
      publicFeedSupported: true,
      connectionStatus: wsStatuses?.OKX_SWAP?.status ?? 'DISCONNECTED',
      lastTradeTimeMs: wsStatuses?.OKX_SWAP?.lastTradeEventTimeMs ?? null,
      lastError: wsStatuses?.OKX_SWAP?.lastError ?? null,
      isCustom: false,
    },
    {
      code: 'BITGET_FUTURES',
      displayName: 'Bitget USDT-M Futures',
      wsEndpoint: wsStatuses?.BITGET_FUTURES?.feedUrl ?? 'wss://ws.bitget.com/v2/ws/public',
      enabled: Boolean(wsStatuses?.BITGET_FUTURES?.connected || (wsStatuses?.BITGET_FUTURES?.subscribedCount ?? 0) > 0),
      tradingEnabled: false,
      publicFeedSupported: true,
      connectionStatus: wsStatuses?.BITGET_FUTURES?.status ?? 'DISCONNECTED',
      lastTradeTimeMs: wsStatuses?.BITGET_FUTURES?.lastTradeEventTimeMs ?? null,
      lastError: wsStatuses?.BITGET_FUTURES?.lastError ?? null,
      isCustom: false,
    },
    {
      code: 'GATEIO_FUTURES',
      displayName: 'Gate.io USDT Futures',
      wsEndpoint: wsStatuses?.GATEIO_FUTURES?.feedUrl ?? 'wss://fx-ws.gateio.ws/v4/ws/usdt',
      enabled: Boolean(wsStatuses?.GATEIO_FUTURES?.connected || (wsStatuses?.GATEIO_FUTURES?.subscribedCount ?? 0) > 0),
      tradingEnabled: false,
      publicFeedSupported: true,
      connectionStatus: wsStatuses?.GATEIO_FUTURES?.status ?? 'DISCONNECTED',
      lastTradeTimeMs: wsStatuses?.GATEIO_FUTURES?.lastTradeEventTimeMs ?? null,
      lastError: wsStatuses?.GATEIO_FUTURES?.lastError ?? null,
      isCustom: false,
    },
    {
      code: 'BINGX_SWAP',
      displayName: 'BingX Perpetual Swap',
      wsEndpoint: wsStatuses?.BINGX_SWAP?.feedUrl ?? 'wss://open-api-swap.bingx.com/swap-market',
      enabled: Boolean(wsStatuses?.BINGX_SWAP?.connected || (wsStatuses?.BINGX_SWAP?.subscribedCount ?? 0) > 0),
      tradingEnabled: false,
      publicFeedSupported: true,
      connectionStatus: wsStatuses?.BINGX_SWAP?.status ?? 'DISCONNECTED',
      lastTradeTimeMs: wsStatuses?.BINGX_SWAP?.lastTradeEventTimeMs ?? null,
      lastError: wsStatuses?.BINGX_SWAP?.lastError ?? null,
      isCustom: false,
    },
  ];

  const customEntries: ConfiguredExchangeEntry[] = custom.map((c) => ({
    code: c.code,
    displayName: c.displayName,
    wsEndpoint: c.wsEndpoint,
    enabled: false,
    tradingEnabled: false,
    publicFeedSupported: true,
    connectionStatus: 'NOT_IMPLEMENTED',
    lastTradeTimeMs: null,
    lastError: null,
    isCustom: true,
  }));

  return [...builtIn, ...customEntries];
}

async function buildAppSettingsState(
  persistence: PersistenceAdapter,
  feedManager: ExchangeFeedManager,
  settingsStore: AppSettingsStore,
  tradeWsManager?: MultiExchangeTradeWsManager
): Promise<AppSettingsState> {
  const settings = settingsStore.getSettings();
  const tgCreds = settingsStore.getTelegramCredentials();
  const recentNotifications = await persistence.getNotifications(20);
  const lastTg = recentNotifications.find(
    (n) => n.telegramStatus === 'SENT' || n.telegramStatus === 'FAILED' || n.telegramStatus === 'PENDING'
  );

  return {
    telegram: {
      configured: tgCreds.configured,
      enabled: tgCreds.enabled,
      botTokenConfigured: Boolean(tgCreds.botToken),
      chatIdMasked: tgCreds.chatIdMasked,
      status: !tgCreds.configured ? 'NOT_CONFIGURED' : tgCreds.enabled ? 'CONFIGURED' : 'DISABLED',
      lastDeliveryStatus: lastTg?.telegramStatus ?? null,
      lastDeliveryAtMs: lastTg?.updatedAtMs ?? null,
      lastError: lastTg?.telegramLastError ?? null,
    },
    notifications: settings.notifications,
    exchanges: buildExchangeCatalog(feedManager, settingsStore, tradeWsManager),
    risk: {
      slMarginLossPct: MARGIN_SL_LOSS_THRESHOLD_PCT as -6,
      tpMarginProfitPct: MARGIN_TP_PROFIT_THRESHOLD_PCT as 12,
      allocatedMarginUsd: settings.allocatedMarginUsd,
      maxLeverage: 15,
      minRiskReward: 2,
      minScore: 80,
      autoExecution: false,
    },
  };
}

export function createArchiveAnalyticsSettingsRouters(params: {
  persistence: PersistenceAdapter;
  feedManager: ExchangeFeedManager;
  notificationService: NotificationLifecycleService;
  settingsStore: AppSettingsStore;
  tradeWsManager?: MultiExchangeTradeWsManager;
}): {
  signalArchiveRouter: Router;
  analyticsRouter: Router;
  settingsRouter: Router;
} {
  const { persistence, feedManager, notificationService, settingsStore, tradeWsManager } = params;

  // --- Signal Archive (read-only over single source of truth) ---
  const signalArchiveRouter = Router();

  signalArchiveRouter.get('/archive', async (req, res) => {
    const { items } = await buildUnifiedSignalArchive(persistence);
    const paged = filterAndPaginateArchive(items, {
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      exchange: typeof req.query.exchange === 'string' ? req.query.exchange : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      page: req.query.page !== undefined ? Number(req.query.page) : 1,
      pageSize: req.query.pageSize !== undefined ? Number(req.query.pageSize) : 20,
    });
    res.json({
      ...paged,
      timezone: 'Asia/Dhaka (UTC+6)',
      persistenceMode: persistence.getMode(),
    });
  });

  signalArchiveRouter.get('/archive/:signalId', async (req, res) => {
    const targetId = String(req.params.signalId ?? '').trim();
    if (!targetId) {
      res.status(400).json({ error: 'Signal ID is required.' });
      return;
    }
    const { items } = await buildUnifiedSignalArchive(persistence);
    const match = items.find((item) => item.signalId === targetId);
    if (!match) {
      res.status(404).json({ error: 'Signal not found in archive.' });
      return;
    }
    const paperTrades = await persistence.getPaperTrades();
    const linkedPaperTrade = paperTrades.find((pt) => pt.signalId === targetId) ?? null;
    res.json({
      signal: match,
      events: match.events,
      paperTrade: linkedPaperTrade,
      timezone: 'Asia/Dhaka (UTC+6)',
    });
  });

  // --- Analytics (read-only derived from same archive & notification records) ---
  const analyticsRouter = Router();

  analyticsRouter.get('/summary', async (_req, res) => {
    const summary = await buildSignalAnalyticsSummary(persistence, Date.now());
    res.json({
      ...summary,
      persistenceMode: persistence.getMode(),
    });
  });

  analyticsRouter.get('/reports-6h', async (_req, res) => {
    const reports = await persistence.get6HourReports(200);
    res.json({
      reports,
      timezone: 'Asia/Dhaka (UTC+6)',
      persistenceMode: persistence.getMode(),
    });
  });

  // --- Settings (safe secret handling; immutable risk policy & autoExecution: false) ---
  const settingsRouter = Router();

  settingsRouter.get('/state', async (_req, res) => {
    const state = await buildAppSettingsState(persistence, feedManager, settingsStore, tradeWsManager);
    res.json(state);
  });

  settingsRouter.post('/telegram', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const botToken = typeof body.botToken === 'string' ? body.botToken.trim() : undefined;
    const chatId = typeof body.chatId === 'string' ? body.chatId.trim() : undefined;
    const enabled = typeof body.enabled === 'boolean' ? body.enabled : undefined;

    if (botToken && botToken.length < 10) {
      res.status(400).json({ error: 'Telegram Bot Token format looks invalid.' });
      return;
    }
    if (chatId && !/^-?[A-Za-z0-9_@]{3,64}$/.test(chatId)) {
      res.status(400).json({ error: 'Telegram Chat ID format looks invalid.' });
      return;
    }

    settingsStore.updateTelegramConfig({ botToken, chatId, enabled });
    await persistence.logSystemEvent('settings', 'INFO', 'Telegram notification settings updated', {
      enabled: settingsStore.getSettings().telegramEnabled,
      configured: settingsStore.getTelegramCredentials().configured,
    });
    const state = await buildAppSettingsState(persistence, feedManager, settingsStore, tradeWsManager);
    res.json(state);
  });

  settingsRouter.post('/telegram/test', async (_req, res) => {
    const result = await notificationService.sendTestTelegramNotification();
    await persistence.logSystemEvent(
      'settings',
      result.status === 'SENT' ? 'INFO' : 'WARN',
      `Telegram test notification result: ${result.status}`,
      { error: result.error ?? null }
    );
    const state = await buildAppSettingsState(persistence, feedManager, settingsStore, tradeWsManager);
    res.json({ result, settings: state });
  });

  settingsRouter.post('/notifications', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    settingsStore.updateNotificationPreferences({
      newSignal: typeof body.newSignal === 'boolean' ? body.newSignal : undefined,
      epHit: typeof body.epHit === 'boolean' ? body.epHit : undefined,
      slHit: typeof body.slHit === 'boolean' ? body.slHit : undefined,
      tpHit: typeof body.tpHit === 'boolean' ? body.tpHit : undefined,
      report6h: typeof body.report6h === 'boolean' ? body.report6h : undefined,
      inAppEnabled: typeof body.inAppEnabled === 'boolean' ? body.inAppEnabled : undefined,
      telegramEnabled: typeof body.telegramEnabled === 'boolean' ? body.telegramEnabled : undefined,
    });
    const state = await buildAppSettingsState(persistence, feedManager, settingsStore, tradeWsManager);
    res.json(state);
  });

  settingsRouter.post('/exchanges', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    try {
      const added = settingsStore.addCustomExchange({
        code: typeof body.code === 'string' ? body.code : '',
        displayName: typeof body.displayName === 'string' ? body.displayName : '',
        wsEndpoint: typeof body.wsEndpoint === 'string' ? body.wsEndpoint : '',
      });
      await persistence.logSystemEvent('settings', 'INFO', `Custom public exchange added: ${added.code}`, {
        tradingEnabled: false,
      });
      const state = await buildAppSettingsState(persistence, feedManager, settingsStore, tradeWsManager);
      res.status(201).json({ added, settings: state });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to add exchange.',
      });
    }
  });

  settingsRouter.post('/risk', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawMargin = Number(body.allocatedMarginUsd);
    if (!Number.isFinite(rawMargin) || rawMargin < 10 || rawMargin > 1_000_000) {
      res.status(400).json({ error: 'Allocated margin must be between $10 and $1,000,000.' });
      return;
    }
    settingsStore.updateAllocatedMarginUsd(rawMargin);
    await persistence.logSystemEvent('settings', 'INFO', 'Default allocated margin updated (risk thresholds unchanged)', {
      allocatedMarginUsd: Math.round(rawMargin),
      slMarginLossPct: MARGIN_SL_LOSS_THRESHOLD_PCT,
      tpMarginProfitPct: MARGIN_TP_PROFIT_THRESHOLD_PCT,
      autoExecution: false,
    });
    const state = await buildAppSettingsState(persistence, feedManager, settingsStore, tradeWsManager);
    res.json(state);
  });

  return { signalArchiveRouter, analyticsRouter, settingsRouter };
}
