import { Router } from 'express';
import { evaluateFiveAgents } from '../../src/engine/agentsPipeline.ts';
import {
  DEFAULT_BACKTEST_CONFIG,
  runWalkForwardBacktest,
} from '../../src/engine/backtestEngine.ts';
import {
  DEFAULT_PAPER_BALANCE_USD,
  closePaperTradeManual,
  configureTrailingStop,
  markAndSettlePaperTrades,
  modifyPaperTradeLevels,
  movePaperTradeToBreakeven,
  openPaperTrade,
  partialClosePaperTrade,
  recalculatePaperAccount,
  safeTp2PartialClosePaperTrade,
} from '../../src/engine/paperTradingEngine.ts';
import { DEFAULT_STRATEGY_VERSIONS } from '../../src/engine/shortSignalEngine.ts';
import type {
  BacktestConfig,
  ExchangeCode,
  FootprintCandle,
} from '../../src/types/trading.ts';
import type { PersistenceAdapter } from '../db/types.ts';
import type { ExchangeFeedManager } from '../market/exchangeFeedManager.ts';
import type { OrderFlowAggregator } from '../market/orderFlowAggregator.ts';
import type { NotificationLifecycleService } from '../services/notificationEngine.ts';

const VALID_EXCHANGES = new Set<ExchangeCode>(['BINANCE_FUTURES', 'BYBIT_PERP']);

function parseExchange(raw: unknown): ExchangeCode {
  return typeof raw === 'string' && VALID_EXCHANGES.has(raw as ExchangeCode)
    ? (raw as ExchangeCode)
    : 'BINANCE_FUTURES';
}

function parseSymbol(raw: unknown): string {
  if (typeof raw === 'string') {
    const clean = raw.trim().toUpperCase();
    if (/^[A-Z0-9]{4,20}$/.test(clean)) return clean;
  }
  return 'BTCUSDT';
}

function parseSignalTf(raw: unknown): '15m' | '1h' {
  return raw === '1h' ? '1h' : '15m';
}

function mergeCandles(persisted: FootprintCandle[], live: FootprintCandle[]): FootprintCandle[] {
  const byTime = new Map<number, FootprintCandle>();
  for (const c of persisted) byTime.set(c.openTimeMs, c);
  for (const c of live) byTime.set(c.openTimeMs, c);
  return Array.from(byTime.values()).sort((a, b) => a.openTimeMs - b.openTimeMs);
}

let settlingPaperTrades = false;

export async function settleOpenPaperTradesFromAggregator(
  aggregator: OrderFlowAggregator,
  persistence: PersistenceAdapter
): Promise<void> {
  if (settlingPaperTrades) return;
  settlingPaperTrades = true;
  try {
    const trades = await persistence.getPaperTrades();
    const openTrades = trades.filter((t) => t.status === 'OPEN');
    if (openTrades.length === 0) return;

    const account = await persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD);
    const priceMap: Record<string, number> = {};
    const hlMap: Record<string, { high: number; low: number }> = {};

    for (const t of openTrades) {
      const key = `${t.exchange}:${t.symbol}`;
      const ticker = aggregator.getTicker(t.exchange, t.symbol);
      if (ticker && ticker.lastPrice > 0) {
        priceMap[key] = ticker.lastPrice;
      }
      const candles = aggregator.getCandles(t.exchange, t.symbol, '15m');
      const latest = candles[candles.length - 1];
      if (latest) {
        hlMap[key] = { high: latest.high, low: latest.low };
        if (!priceMap[key]) priceMap[key] = latest.close;
      }
    }

    const settled = markAndSettlePaperTrades(account, trades, priceMap, hlMap);
    if (settled.changedTrades.length > 0) {
      for (const changed of settled.changedTrades) {
        await persistence.upsertPaperTrade(changed);
      }
      await persistence.savePaperAccount(settled.account);
    }
  } finally {
    settlingPaperTrades = false;
  }
}

export async function settleTrackedSignalsAndPaperTrades(
  aggregator: OrderFlowAggregator,
  persistence: PersistenceAdapter,
  notificationService?: NotificationLifecycleService
): Promise<void> {
  if (notificationService) {
    const tracked = await persistence.getTrackedSignals(200);
    const pending = tracked.filter((s) => s.status === 'PENDING');
    if (pending.length > 0) {
      const priceMap: Record<string, number> = {};
      const hlMap: Record<string, { high: number; low: number }> = {};
      for (const s of pending) {
        const key = `${s.exchange}:${s.symbol}`;
        const ticker = aggregator.getTicker(s.exchange, s.symbol);
        if (ticker && ticker.lastPrice > 0) {
          priceMap[key] = ticker.lastPrice;
        }
        const candles = aggregator.getCandles(s.exchange, s.symbol, '15m');
        const latest = candles[candles.length - 1];
        if (latest) {
          hlMap[key] = { high: latest.high, low: latest.low };
          if (!priceMap[key] && latest.close > 0) priceMap[key] = latest.close;
        }
      }
      await notificationService.processMarketTick(priceMap, hlMap, Date.now());
    }
  }
  await settleOpenPaperTradesFromAggregator(aggregator, persistence);
}

export function createPhase79Routers(
  feedManager: ExchangeFeedManager,
  aggregator: OrderFlowAggregator,
  persistence: PersistenceAdapter,
  notificationService?: NotificationLifecycleService
): {
  signalsRouter: Router;
  backtestRouter: Router;
  paperRouter: Router;
} {
  // --- 1. SIGNALS & FIVE AGENTS ROUTER ---
  const signalsRouter = Router();

  signalsRouter.get('/state', async (_req, res) => {
    const [strategyVersions, history] = await Promise.all([
      persistence.getStrategyVersions(),
      persistence.getSignalsHistory(40),
    ]);
    res.json({
      strategyVersions: strategyVersions.length > 0 ? strategyVersions : DEFAULT_STRATEGY_VERSIONS,
      approvedSignals: history.approved,
      rejectedSignals: history.rejected,
      agentDecisions: history.agentDecisions,
      policy: {
        direction: 'SHORT',
        timeframes: ['15m', '1h'],
        minScore: 80,
        maxLeverage: 15,
        minRiskReward: 2.0,
        autoExecution: false,
      },
    });
  });

  signalsRouter.post('/evaluate', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const exchange = parseExchange(body.exchange);
    const symbol = parseSymbol(body.symbol);
    const timeframe = parseSignalTf(body.timeframe);
    if (body.useDemo === true) {
      res.status(400).json({
        error: 'DEMO/fixture signal evaluation is disabled in production. Real exchange market data is required.',
      });
      return;
    }
    const strategyVersionId = typeof body.strategyVersion === 'string' ? body.strategyVersion : 'SHORT-15M1H-V1';

    const versions = await persistence.getStrategyVersions();
    const strategy =
      versions.find((v) => v.version === strategyVersionId) ??
      DEFAULT_STRATEGY_VERSIONS.find((v) => v.version === strategyVersionId) ??
      DEFAULT_STRATEGY_VERSIONS[0];

    const history = await persistence.getSignalsHistory(20);
    const statuses = feedManager.getExchangeStatuses();
    const exStat = statuses[exchange];

    const orderBook = aggregator.getOrderBook(exchange, symbol);
    const [persisted15m, persisted1h] = await Promise.all([
      persistence.getRecentFootprintCandles(exchange, symbol, timeframe, 120),
      persistence.getRecentFootprintCandles(exchange, symbol, '1h', 120),
    ]);
    const candles15m = mergeCandles(persisted15m, aggregator.getCandles(exchange, symbol, timeframe));
    const candles1h = mergeCandles(persisted1h, aggregator.getCandles(exchange, symbol, '1h'));

    const candidate = evaluateFiveAgents({
      exchange,
      symbol,
      timeframe,
      feedStatus: exStat.status,
      candles15m,
      candles1h,
      orderBook,
      liquiditySweeps: aggregator.getLiquiditySweeps(),
      lastEventTimeMs: exStat.lastEventTimeMs,
      nowMs: Date.now(),
      allowHistoricalOrDemo: false,
      recentSignals: history.approved,
      strategy,
    });

    await persistence.saveSignalEvaluation(candidate);
    if (candidate.status === 'VALIDATED' && notificationService) {
      await notificationService.registerValidatedSignal(candidate);
    }
    const updatedHistory = await persistence.getSignalsHistory(40);

    res.json({
      evaluated: candidate,
      approvedSignals: updatedHistory.approved,
      rejectedSignals: updatedHistory.rejected,
      agentDecisions: updatedHistory.agentDecisions,
    });
  });

  // --- 2. BACKTESTING & WALK-FORWARD ROUTER ---
  const backtestRouter = Router();

  backtestRouter.get('/state', async (_req, res) => {
    const [runs, strategyVersions] = await Promise.all([
      persistence.getBacktestRuns(25),
      persistence.getStrategyVersions(),
    ]);
    res.json({
      runs,
      strategyVersions: strategyVersions.length > 0 ? strategyVersions : DEFAULT_STRATEGY_VERSIONS,
    });
  });

  backtestRouter.post('/run', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const exchange = parseExchange(body.exchange);
    const symbol = parseSymbol(body.symbol);
    const timeframe = parseSignalTf(body.timeframe);
    if (body.useDemoFixture === true) {
      res.status(400).json({
        error: 'DEMO fixture backtesting is disabled in production. Recorded real exchange history is required.',
      });
      return;
    }
    const compareAllVersions = body.compareAllVersions === true;

    const initialCapitalUsd = Math.max(500, Math.min(10_000_000, Number(body.initialCapitalUsd || DEFAULT_BACKTEST_CONFIG.initialCapitalUsd)));
    const riskPerTradePct = Math.max(0.2, Math.min(5, Number(body.riskPerTradePct || DEFAULT_BACKTEST_CONFIG.riskPerTradePct)));
    const feeBpsPerSide = Math.max(0, Math.min(50, Number(body.feeBpsPerSide ?? DEFAULT_BACKTEST_CONFIG.feeBpsPerSide)));
    const slippageBpsPerSide = Math.max(0, Math.min(50, Number(body.slippageBpsPerSide ?? DEFAULT_BACKTEST_CONFIG.slippageBpsPerSide)));
    const fundingRateBps8h = Math.max(0, Math.min(25, Number(body.fundingRateBps8h ?? DEFAULT_BACKTEST_CONFIG.fundingRateBps8h)));
    const minScore = Math.max(50, Math.min(100, Number(body.minScore ?? DEFAULT_BACKTEST_CONFIG.minScore)));
    const maxLeverage = Math.max(1, Math.min(15, Number(body.maxLeverage ?? DEFAULT_BACKTEST_CONFIG.maxLeverage)));
    const minRiskReward = Math.max(1.5, Math.min(10, Number(body.minRiskReward ?? DEFAULT_BACKTEST_CONFIG.minRiskReward)));
    const strategyVersionId = typeof body.strategyVersion === 'string' ? body.strategyVersion : 'SHORT-15M1H-V1';

    const storedVersions = await persistence.getStrategyVersions();
    const versions = storedVersions.length > 0 ? storedVersions : DEFAULT_STRATEGY_VERSIONS;
    const targetVersions = compareAllVersions
      ? versions
      : [versions.find((v) => v.version === strategyVersionId) ?? versions[0]];

    const orderBook = aggregator.getOrderBook(exchange, symbol);
    const [persistedMain, persisted1h] = await Promise.all([
      persistence.getRecentFootprintCandles(exchange, symbol, timeframe, 500),
      persistence.getRecentFootprintCandles(exchange, symbol, '1h', 500),
    ]);
    const candles = mergeCandles(persistedMain, aggregator.getCandles(exchange, symbol, timeframe));
    const candles1h = mergeCandles(persisted1h, aggregator.getCandles(exchange, symbol, '1h'));

    let datasetSource: 'RECORDED_HISTORY' | 'UNAVAILABLE' = 'UNAVAILABLE';
    let datasetNote = '';

    if (candles.length >= 18) {
      datasetSource = 'RECORDED_HISTORY';
      datasetNote = `Evaluated over ${candles.length} recorded ${exchange} ${symbol} ${timeframe} candles from ${persistence.getMode()}.`;
    } else {
      datasetSource = 'UNAVAILABLE';
      datasetNote = `DATA UNAVAILABLE: only ${candles.length} real ${exchange} ${symbol} ${timeframe} candles stored (minimum 18 chronological bars required for walk-forward validation). Connect official exchange feeds to accumulate history.`;
    }

    const createdRuns = [];
    for (const ver of targetVersions) {
      const runConfig: Partial<BacktestConfig> = {
        strategyVersion: ver.version,
        exchange,
        symbol,
        timeframe,
        initialCapitalUsd,
        riskPerTradePct,
        minScore: compareAllVersions ? ver.minScore : minScore,
        maxLeverage: compareAllVersions ? ver.maxLeverage : maxLeverage,
        minRiskReward: compareAllVersions ? ver.minRiskReward : minRiskReward,
        feeBpsPerSide,
        slippageBpsPerSide,
        fundingRateBps8h,
      };
      const result = runWalkForwardBacktest({
        candles,
        candles1h,
        orderBook,
        config: runConfig,
        strategy: ver,
        datasetSource,
        datasetNote,
      });
      await persistence.saveBacktestRun(result);
      createdRuns.push(result);
    }

    const allRuns = await persistence.getBacktestRuns(25);
    res.json({
      latestRun: createdRuns[0],
      comparedRuns: createdRuns,
      runs: allRuns,
    });
  });

  // --- 3. PAPER TRADING ROUTER ---
  const paperRouter = Router();

  paperRouter.get('/state', async (_req, res) => {
    await settleOpenPaperTradesFromAggregator(aggregator, persistence);
    const [account, trades] = await Promise.all([
      persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD),
      persistence.getPaperTrades(),
    ]);
    res.json({
      account: recalculatePaperAccount(account, trades),
      trades,
    });
  });

  paperRouter.post('/open', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const signalId = typeof body.signalId === 'string' ? body.signalId.trim() : '';
    const sizeUsdRaw = body.sizeUsd !== undefined ? Number(body.sizeUsd) : undefined;

    if (!signalId) {
      res.status(400).json({ error: 'A persisted validated SHORT signalId is required.' });
      return;
    }

    const history = await persistence.getSignalsHistory(200);
    const targetSignal = history.approved.find(
      (s) => s.id === signalId && s.status === 'VALIDATED' && s.direction === 'SHORT'
    );

    if (!targetSignal) {
      res.status(400).json({ error: 'Validated SHORT signal not found in persisted history.' });
      return;
    }

    const [account, trades] = await Promise.all([
      persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD),
      persistence.getPaperTrades(),
    ]);

    const riskPctRaw = body.riskPct !== undefined ? Number(body.riskPct) : undefined;
    try {
      const opened = openPaperTrade(account, trades, targetSignal, {
        sizeUsd: sizeUsdRaw && Number.isFinite(sizeUsdRaw) && sizeUsdRaw > 0 ? sizeUsdRaw : undefined,
        riskPct: riskPctRaw && Number.isFinite(riskPctRaw) && riskPctRaw > 0 ? riskPctRaw : undefined,
      });
      await persistence.upsertPaperTrade(opened.trade);
      await persistence.savePaperAccount(opened.account);
      if (notificationService) {
        await notificationService.linkPaperTrade(opened.trade);
      }
      const updatedTrades = await persistence.getPaperTrades();
      res.json({
        trade: opened.trade,
        account: opened.account,
        trades: updatedTrades,
      });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Unable to open paper trade.',
      });
    }
  });

  paperRouter.post('/close', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tradeId = typeof body.tradeId === 'string' ? body.tradeId : '';
    const [account, trades] = await Promise.all([
      persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD),
      persistence.getPaperTrades(),
    ]);

    const target = trades.find((t) => t.id === tradeId);
    if (!target) {
      res.status(404).json({ error: 'Paper trade not found.' });
      return;
    }

    const ticker = aggregator.getTicker(target.exchange, target.symbol);
    const exitPrice =
      ticker && ticker.lastPrice > 0
        ? ticker.lastPrice
        : target.markPrice;

    try {
      const closed = closePaperTradeManual(account, trades, tradeId, exitPrice);
      await persistence.upsertPaperTrade(closed.closedTrade);
      await persistence.savePaperAccount(closed.account);
      const updatedTrades = await persistence.getPaperTrades();
      res.json({
        trade: closed.closedTrade,
        account: closed.account,
        trades: updatedTrades,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to close paper trade.',
      });
    }
  });

  paperRouter.post('/reset', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const balance = Math.max(
      500,
      Math.min(10_000_000, Number(body.initialBalanceUsd || DEFAULT_PAPER_BALANCE_USD))
    );
    const current = await persistence.getOrCreatePaperAccount(balance);
    const trades = await persistence.getPaperTrades();
    // Reset only updates initialBalanceUsd & recalculates if no open trades, or creates fresh account balance baseline
    const next = recalculatePaperAccount(
      {
        ...current,
        initialBalanceUsd: balance,
      },
      trades
    );
    await persistence.savePaperAccount(next);
    res.json({ account: next, trades });
  });

  paperRouter.post('/breakeven', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tradeId = typeof body.tradeId === 'string' ? body.tradeId : '';
    const feeBufferBps = Number(body.feeBufferBps ?? 10);
    const trades = await persistence.getPaperTrades();
    try {
      const updated = movePaperTradeToBreakeven(trades, tradeId, Number.isFinite(feeBufferBps) ? feeBufferBps : 10);
      await persistence.upsertPaperTrade(updated);
      res.json({ trade: updated, trades: await persistence.getPaperTrades() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to move trade to breakeven.' });
    }
  });

  paperRouter.post('/trailing', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tradeId = typeof body.tradeId === 'string' ? body.tradeId : '';
    const pct = body.trailingStopPct === null || body.trailingStopPct === '' ? null : Number(body.trailingStopPct);
    const trades = await persistence.getPaperTrades();
    try {
      const updated = configureTrailingStop(trades, tradeId, pct);
      await persistence.upsertPaperTrade(updated);
      res.json({ trade: updated, trades: await persistence.getPaperTrades() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to configure trailing stop.' });
    }
  });

  paperRouter.post('/modify', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tradeId = typeof body.tradeId === 'string' ? body.tradeId : '';
    const trades = await persistence.getPaperTrades();
    try {
      const updated = modifyPaperTradeLevels(trades, tradeId, {
        stopLoss: body.stopLoss !== undefined ? Number(body.stopLoss) : undefined,
        takeProfit1: body.takeProfit1 !== undefined ? Number(body.takeProfit1) : undefined,
        takeProfit2: body.takeProfit2 !== undefined ? Number(body.takeProfit2) : undefined,
        takeProfit3: body.takeProfit3 !== undefined ? Number(body.takeProfit3) : undefined,
      });
      await persistence.upsertPaperTrade(updated);
      res.json({ trade: updated, trades: await persistence.getPaperTrades() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to modify trade levels.' });
    }
  });

  paperRouter.post('/partial-close', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tradeId = typeof body.tradeId === 'string' ? body.tradeId : '';
    const closePct = Number(body.closePct ?? 50);
    const [account, trades] = await Promise.all([
      persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD),
      persistence.getPaperTrades(),
    ]);
    const target = trades.find((t) => t.id === tradeId);
    if (!target) {
      res.status(404).json({ error: 'Paper trade not found.' });
      return;
    }
    const ticker = aggregator.getTicker(target.exchange, target.symbol);
    const exitPrice =
      ticker && ticker.lastPrice > 0
        ? ticker.lastPrice
        : target.markPrice;
    try {
      const resPartial = partialClosePaperTrade(account, trades, tradeId, closePct, exitPrice);
      await persistence.upsertPaperTrade(resPartial.updatedTrade);
      await persistence.savePaperAccount(resPartial.account);
      res.json({
        trade: resPartial.updatedTrade,
        account: resPartial.account,
        trades: await persistence.getPaperTrades(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to partially close trade.' });
    }
  });

  paperRouter.post('/safe-tp2-close', async (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const tradeId = typeof body.tradeId === 'string' ? body.tradeId : '';
    const feeBufferBps = Number(body.feeBufferBps ?? 10);
    const [account, trades] = await Promise.all([
      persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD),
      persistence.getPaperTrades(),
    ]);
    const target = trades.find((t) => t.id === tradeId);
    if (!target) {
      res.status(404).json({ error: 'Paper trade not found.' });
      return;
    }
    const ticker = aggregator.getTicker(target.exchange, target.symbol);
    const exitPrice =
      ticker && ticker.lastPrice > 0
        ? ticker.lastPrice
        : target.markPrice;
    try {
      const result = safeTp2PartialClosePaperTrade(
        account,
        trades,
        tradeId,
        exitPrice,
        Number.isFinite(feeBufferBps) ? feeBufferBps : 10
      );
      await persistence.upsertPaperTrade(result.updatedTrade);
      await persistence.savePaperAccount(result.account);
      res.json({
        trade: result.updatedTrade,
        account: result.account,
        trades: await persistence.getPaperTrades(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to execute Safe TP/2 close.' });
    }
  });

  return { signalsRouter, backtestRouter, paperRouter };
}
