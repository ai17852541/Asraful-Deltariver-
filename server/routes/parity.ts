import express, { Router, type RequestHandler } from 'express';
import type { ExchangeCode, ScannerExchangeCode } from '../../src/types/trading.ts';
import type { OrderFlowAggregator } from '../market/orderFlowAggregator.ts';
import { getDomReplayFromAggregator } from '../services/domReplayService.ts';
import type { EconomicCalendarService } from '../services/economicCalendarService.ts';
import {
  formatBangladeshTime,
  getTelegramEnvConfig,
  sendTelegramBotMessage,
  sendTelegramBotPhoto,
} from '../services/notificationEngine.ts';
import type { OptionsOiService } from '../services/optionsOiService.ts';
import type {
  OrderManagementService,
  PaperOrderSide,
  PaperOrderStatus,
  PaperOrderType,
} from '../services/orderManagementService.ts';

const VALID_EXCHANGES = new Set<ScannerExchangeCode>([
  'BINANCE_FUTURES',
  'BYBIT_PERP',
  'OKX_SWAP',
  'BITGET_FUTURES',
  'GATEIO_FUTURES',
  'BINGX_SWAP',
]);
const VALID_ORDER_TYPES = new Set<PaperOrderType>(['LIMIT', 'STOP', 'STOP_LIMIT']);
const VALID_ORDER_SIDES = new Set<PaperOrderSide>(['SHORT', 'COVER']);
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
const ALERT_COOLDOWN_MS = 60_000;

function parseExchange(raw: unknown): ExchangeCode {
  if (typeof raw === 'string' && VALID_EXCHANGES.has(raw as ScannerExchangeCode)) {
    if (raw === 'BYBIT_PERP' || raw === 'BITGET_FUTURES' || raw === 'BINGX_SWAP') {
      return 'BYBIT_PERP';
    }
    return 'BINANCE_FUTURES';
  }
  return 'BINANCE_FUTURES';
}

function parseSymbol(raw: unknown): string {
  if (typeof raw === 'string') {
    const clean = raw.trim().toUpperCase();
    if (/^[A-Z0-9]{4,20}$/.test(clean)) return clean;
  }
  return 'BTCUSDT';
}

export function createParityRouter(deps: {
  economicCalendarService: EconomicCalendarService;
  optionsOiService: OptionsOiService;
  orderManagementService: OrderManagementService;
  aggregator: OrderFlowAggregator;
  requireAdmin?: RequestHandler;
  strictLimiter?: RequestHandler;
}): Router {
  const router = Router();
  const alertCooldowns = new Map<string, number>();
  const protect: RequestHandler[] = [];
  if (deps.strictLimiter) protect.push(deps.strictLimiter);
  if (deps.requireAdmin) protect.push(deps.requireAdmin);

  // 1. Economic Calendar (Real weekly macro feed)
  router.get('/economic-calendar', async (req, res) => {
    const impact = typeof req.query.impact === 'string' ? req.query.impact : 'ALL';
    const country = typeof req.query.country === 'string' ? req.query.country : 'ALL';
    const forceRefresh = req.query.refresh === '1';
    const snapshot = await deps.economicCalendarService.getCalendar({
      impact,
      country,
      forceRefresh,
    });
    res.json(snapshot);
  });

  // 2. Options Open Interest & Options Levels (Deribit Public API)
  router.get('/options-oi', async (req, res) => {
    const symbol = parseSymbol(req.query.symbol);
    const expiry = typeof req.query.expiry === 'string' ? req.query.expiry : 'ALL';
    const forceRefresh = req.query.refresh === '1';
    const snapshot = await deps.optionsOiService.getOptionsLevels({
      symbol,
      expiry,
      forceRefresh,
    });
    res.json(snapshot);
  });

  // 3. Complete Historical DOM Heatmap & Replay
  router.get('/dom-history', (req, res) => {
    const exchange = parseExchange(req.query.exchange);
    const symbol = parseSymbol(req.query.symbol);
    const limitRaw = Number(req.query.limit ?? 120);
    const limit = Number.isFinite(limitRaw) ? Math.max(10, Math.min(200, Math.floor(limitRaw))) : 120;
    const summary = getDomReplayFromAggregator(deps.aggregator, exchange, symbol, limit);
    res.json(summary);
  });

  // 4. Advanced Order Management (Paper Simulation Only, autoExecution: false)
  router.get('/orders', (req, res) => {
    const statusRaw = typeof req.query.status === 'string' ? req.query.status.toUpperCase() : '';
    const statusFilter =
      statusRaw === 'PENDING' ||
      statusRaw === 'FILLED' ||
      statusRaw === 'CANCELLED' ||
      statusRaw === 'OCO_CANCELLED'
        ? (statusRaw as PaperOrderStatus)
        : undefined;
    res.json({
      mode: 'PAPER_SIMULATION',
      liveAutoExecution: false,
      orders: deps.orderManagementService.listOrders(statusFilter),
    });
  });

  router.post('/orders', ...protect, (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const exchange = parseExchange(body.exchange);
    const symbol = parseSymbol(body.symbol);
    const side = VALID_ORDER_SIDES.has(body.side as PaperOrderSide)
      ? (body.side as PaperOrderSide)
      : 'SHORT';
    const orderType = VALID_ORDER_TYPES.has(body.orderType as PaperOrderType)
      ? (body.orderType as PaperOrderType)
      : 'LIMIT';
    const sizeUsd = Number(body.sizeUsd);
    const leverage = Number(body.leverage ?? 5);
    const triggerPrice = Number(body.triggerPrice);
    const limitPrice = body.limitPrice !== undefined && body.limitPrice !== '' ? Number(body.limitPrice) : null;
    const stopLoss = body.stopLoss !== undefined && body.stopLoss !== '' ? Number(body.stopLoss) : null;
    const takeProfit = body.takeProfit !== undefined && body.takeProfit !== '' ? Number(body.takeProfit) : null;

    try {
      const order = deps.orderManagementService.createOrder({
        exchange,
        symbol,
        side,
        orderType,
        sizeUsd,
        leverage,
        triggerPrice,
        limitPrice,
        stopLoss,
        takeProfit,
        postOnly: body.postOnly === true,
        reduceOnly: body.reduceOnly === true,
        ocoGroupId: typeof body.ocoGroupId === 'string' ? body.ocoGroupId : null,
        note: typeof body.note === 'string' ? body.note : '',
      });
      res.status(201).json({
        order,
        orders: deps.orderManagementService.listOrders(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid paper order parameters.' });
    }
  });

  router.delete('/orders/:orderId', ...protect, (req, res) => {
    const orderId = String(req.params.orderId ?? '').trim();
    if (!orderId) {
      res.status(400).json({ error: 'orderId is required.' });
      return;
    }
    const cancelled = deps.orderManagementService.cancelOrder(orderId);
    if (!cancelled) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    res.json({
      order: cancelled,
      orders: deps.orderManagementService.listOrders(),
    });
  });

  // 5. Custom Indicator & Volume Alert Dispatch (server-side Telegram with cooldown)
  router.post('/alerts/dispatch', ...protect, async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const alertId = String(body.alertId ?? '').trim().slice(0, 80);
    const title = String(body.title ?? 'DeltaRiver Custom Alert').trim().slice(0, 120);
    const message = String(body.message ?? '').trim().slice(0, 800);
    if (!alertId || !message) {
      res.status(400).json({ error: 'alertId and message are required.' });
      return;
    }

    const nowMs = Date.now();
    const lastSent = alertCooldowns.get(alertId) ?? 0;
    if (nowMs - lastSent < ALERT_COOLDOWN_MS) {
      res.json({ sent: false, status: 'COOLDOWN', messageId: null });
      return;
    }

    const tg = getTelegramEnvConfig();
    if (!tg.configured) {
      res.status(503).json({
        sent: false,
        status: 'NOT_CONFIGURED',
        error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not configured on server.',
      });
      return;
    }

    const fullText = [
      `ASRAFUL DELTARIVER — ${title}`,
      message,
      `Time: ${formatBangladeshTime(nowMs)}`,
    ].join('\n');

    const result = await sendTelegramBotMessage(tg.botToken, tg.chatId, fullText);
    if (result.ok) {
      alertCooldowns.set(alertId, nowMs);
      res.json({ sent: true, status: 'SENT', messageId: result.messageId });
    } else {
      res.status(502).json({ sent: false, status: 'FAILED', error: result.error });
    }
  });

  // 6. Telegram Chart Screenshot Upload (PNG validated, server-side bot token)
  router.post('/telegram/screenshot', ...protect, express.json({ limit: '6mb' }), async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const dataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    const symbol = parseSymbol(body.symbol);
    const exchange = parseExchange(body.exchange);
    const timeframe = String(body.timeframe ?? '15m').trim().slice(0, 8);
    const note = String(body.note ?? '').trim().slice(0, 240);
    const priceRaw = Number(body.lastPrice);
    const lastPrice = Number.isFinite(priceRaw) && priceRaw > 0 ? priceRaw : null;

    if (!dataUrl.startsWith('data:image/png;base64,')) {
      res.status(400).json({ error: 'Only PNG data URLs (data:image/png;base64,...) are accepted.' });
      return;
    }

    const base64Part = dataUrl.slice('data:image/png;base64,'.length);
    const imageBuffer = Buffer.from(base64Part, 'base64');
    if (imageBuffer.length < 32 || imageBuffer.length > MAX_SCREENSHOT_BYTES) {
      res.status(400).json({ error: 'Invalid screenshot size (must be between 32 bytes and 4 MB).' });
      return;
    }
    if (!imageBuffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
      res.status(400).json({ error: 'Uploaded payload is not a valid PNG image.' });
      return;
    }

    const tg = getTelegramEnvConfig();
    if (!tg.configured) {
      res.status(503).json({
        sent: false,
        status: 'NOT_CONFIGURED',
        error: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not configured on server.',
      });
      return;
    }

    const nowMs = Date.now();
    const caption = [
      `ASRAFUL DELTARIVER — CHART SNAPSHOT`,
      `${exchange} · ${symbol} · ${timeframe}${lastPrice ? ` · Price: ${lastPrice}` : ''}`,
      ...(note ? [`Note: ${note}`] : []),
      formatBangladeshTime(nowMs),
    ].join('\n');

    const result = await sendTelegramBotPhoto(
      tg.botToken,
      tg.chatId,
      imageBuffer,
      caption,
      `${symbol}-${timeframe}-${nowMs}.png`
    );

    if (result.ok) {
      res.json({
        sent: true,
        status: 'SENT',
        messageId: result.messageId,
        bytes: imageBuffer.length,
      });
    } else {
      res.status(502).json({
        sent: false,
        status: 'FAILED',
        error: result.error,
      });
    }
  });

  return router;
}
