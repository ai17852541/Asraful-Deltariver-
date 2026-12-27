import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { evaluateFiveAgents } from '../../../src/engine/agentsPipeline.ts';
import { buildDemoOrderBook, buildDemoStructuralCandles } from '../../../src/engine/demoFixtures.ts';
import { LocalDevStorageAdapter } from '../../db/localDevAdapter.ts';
import { buildSignalAnalyticsSummary } from '../../services/signalArchiveService.ts';
import { createPhase79Routers } from '../../routes/phase79.ts';
import { countCandleGaps, isValidOhlcvBar } from '../exchangeAdapters.ts';
import { AutonomousMarketScanner } from '../autonomousMarketScanner.ts';
import { AppSettingsStore } from '../../services/appSettingsStore.ts';
import { OrderFlowAggregator } from '../../market/orderFlowAggregator.ts';
import { NotificationLifecycleService } from '../../services/notificationEngine.ts';
import type { ExchangeFeedManager } from '../../market/exchangeFeedManager.ts';
import type { FootprintCandle, ScannerExchangeCode } from '../../../src/types/trading.ts';

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === '.git' || name === '__tests__') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walkSourceFiles(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

describe('Real Market Data Integrity Enforcement', () => {
  it('ensures zero production source files import demoFixtures', () => {
    const files = [
      ...walkSourceFiles('src'),
      ...walkSourceFiles('server'),
      'server.ts',
    ];
    const offenders: string[] = [];
    for (const file of files) {
      if (file.endsWith('demoFixtures.ts')) continue;
      const content = readFileSync(file, 'utf8');
      if (content.includes('demoFixtures')) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('blocks stale market data and disconnected/unavailable feeds from validating signals', () => {
    const candles = buildDemoStructuralCandles('BTCUSDT');
    const ob = buildDemoOrderBook('BTCUSDT');
    const lastClose = candles[candles.length - 1].closeTimeMs;

    // Disconnected feed
    const disconnected = evaluateFiveAgents({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'DISCONNECTED',
      candles15m: candles,
      orderBook: ob,
      lastEventTimeMs: lastClose,
      nowMs: lastClose + 1_000,
      allowHistoricalOrDemo: false,
    });
    expect(disconnected.status).toBe('REJECTED');
    expect(disconnected.rejectionReasons.some((r) => r.includes('freshness'))).toBe(true);

    // Stale WS feed (>20s old)
    const stale = evaluateFiveAgents({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: candles,
      orderBook: ob,
      lastEventTimeMs: lastClose - 120_000,
      nowMs: lastClose + 1_000,
      allowHistoricalOrDemo: false,
    });
    expect(stale.status).toBe('REJECTED');

    // Missing real executed buy/sell trade-side volume
    const noTradeSide: FootprintCandle[] = candles.map((c) => ({
      ...c,
      buySellVolumeAvailable: false,
      footprintAvailable: false,
      clusters: [],
      buyVolume: 0,
      sellVolume: 0,
      delta: 0,
      cvd: 0,
    }));
    const missingSide = evaluateFiveAgents({
      exchange: 'BYBIT_PERP',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'REST_POLLING',
      candles15m: noTradeSide,
      orderBook: ob,
      lastEventTimeMs: lastClose,
      nowMs: lastClose + 1_000,
      allowHistoricalOrDemo: false,
    });
    expect(missingSide.status).toBe('REJECTED');
    expect(missingSide.rejectionReasons.some((r) => r.includes('DATA UNAVAILABLE'))).toBe(true);
  });

  it('rejects malformed OHLCV bars and counts missing candle intervals without inventing bars', () => {
    const now = Date.UTC(2026, 11, 26, 12, 0, 0);
    // Valid bar
    expect(
      isValidOhlcvBar({
        openTimeMs: now - 900_000,
        closeTimeMs: now - 1,
        open: 100,
        high: 105,
        low: 95,
        close: 102,
        volume: 10,
        nowMs: now,
      })
    ).toBe(true);

    // Inverted high/low rejected
    expect(
      isValidOhlcvBar({
        openTimeMs: now - 900_000,
        closeTimeMs: now - 1,
        open: 100,
        high: 90,
        low: 95,
        close: 92,
        volume: 10,
        nowMs: now,
      })
    ).toBe(false);

    // Negative price / future timestamp rejected
    expect(
      isValidOhlcvBar({
        openTimeMs: now + 60 * 60_000,
        closeTimeMs: now + 61 * 60_000,
        open: 100,
        high: 105,
        low: 95,
        close: 102,
        volume: 10,
        nowMs: now,
      })
    ).toBe(false);

    // Gap detection finds exactly 2 missing 15m intervals
    const base: FootprintCandle = {
      openTimeMs: now - 4 * 900_000,
      closeTimeMs: now - 3 * 900_000 - 1,
      open: 100,
      high: 102,
      low: 99,
      close: 101,
      volume: 10,
      buyVolume: 5,
      sellVolume: 5,
      delta: 0,
      cvd: 0,
      pocPrice: 100.5,
      clusters: [],
    };
    const afterGap: FootprintCandle = {
      ...base,
      openTimeMs: now - 900_000,
      closeTimeMs: now - 1,
    };
    expect(countCandleGaps([base, afterGap], '15m')).toBe(2);
  });

  it('rejects useDemo and useDemoFixture requests with HTTP 400 on production API routes', async () => {
    const persistence = new LocalDevStorageAdapter({
      databaseName: 'test_real_data',
      mysqlConfigured: false,
      fallbackReason: 'unit test',
      persistToDisk: false,
    });
    const aggregator = new OrderFlowAggregator();
    const fakeFeedManager = {
      getExchangeStatuses: () => ({
        BINANCE_FUTURES: { status: 'DISCONNECTED', enabled: false, lastEventTimeMs: null, lastTradeTimeMs: null, lastError: null, wsEndpoint: '', reconnectCount: 0, subscribedSymbols: [] },
        BYBIT_PERP: { status: 'DISCONNECTED', enabled: false, lastEventTimeMs: null, lastTradeTimeMs: null, lastError: null, wsEndpoint: '', reconnectCount: 0, subscribedSymbols: [] },
      }),
    } as unknown as ExchangeFeedManager;

    const { signalsRouter, backtestRouter } = createPhase79Routers(fakeFeedManager, aggregator, persistence);
    const app = express();
    app.use(express.json());
    app.use('/api/signals', signalsRouter);
    app.use('/api/backtest', backtestRouter);

    const server = app.listen(0);
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;

      const sigRes = await fetch(`http://127.0.0.1:${port}/api/signals/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exchange: 'BINANCE_FUTURES', symbol: 'BTCUSDT', timeframe: '15m', useDemo: true }),
      });
      expect(sigRes.status).toBe(400);

      const btRes = await fetch(`http://127.0.0.1:${port}/api/backtest/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ exchange: 'BINANCE_FUTURES', symbol: 'BTCUSDT', timeframe: '15m', useDemoFixture: true }),
      });
      expect(btRes.status).toBe(400);
    } finally {
      server.close();
    }
  });

  it('never marks a disconnected exchange as LIVE in the scanner', async () => {
    const persistence = new LocalDevStorageAdapter({
      databaseName: 'test_real_scanner',
      mysqlConfigured: false,
      fallbackReason: 'unit test',
      persistToDisk: false,
    });
    const settingsStore = new AppSettingsStore();
    const aggregator = new OrderFlowAggregator();
    const notif = new NotificationLifecycleService({
      persistence,
      isTelegramConfigured: () => false,
    });

    const makeFailingAdapter = (code: ScannerExchangeCode) => ({
      meta: { code, displayName: code, feedMode: 'REST_PUBLIC' as const, minIntervalMs: 1, signalPrefix: code },
      discoverContracts: async () => {
        throw new Error('Exchange unreachable');
      },
      fetchTickers: async () => new Map(),
      fetchCandles: async () => [],
      fetchOrderBook: async () => null,
    });

    const scanner = new AutonomousMarketScanner({
      persistence,
      aggregator,
      settingsStore,
      notificationService: notif,
      adapters: {
        BINANCE_FUTURES: makeFailingAdapter('BINANCE_FUTURES'),
        BYBIT_PERP: makeFailingAdapter('BYBIT_PERP'),
        OKX_SWAP: makeFailingAdapter('OKX_SWAP'),
        BITGET_FUTURES: makeFailingAdapter('BITGET_FUTURES'),
        GATEIO_FUTURES: makeFailingAdapter('GATEIO_FUTURES'),
        BINGX_SWAP: makeFailingAdapter('BINGX_SWAP'),
      },
    });

    await scanner.refreshUniverse();
    const snap = scanner.getStateSnapshot();
    for (const ex of snap.exchanges) {
      expect(ex.status).toBe('DISCONNECTED');
      expect(ex.status).not.toBe('LIVE');
      expect(ex.lastError).toContain('unreachable');
    }
  });

  it('computes analytics strictly from persisted records with zero fabricated win-rates or trades', async () => {
    const persistence = new LocalDevStorageAdapter({
      databaseName: 'test_empty_analytics',
      mysqlConfigured: false,
      fallbackReason: 'unit test',
      persistToDisk: false,
    });
    const analytics = await buildSignalAnalyticsSummary(persistence);
    expect(analytics.totals.totalSignals).toBe(0);
    expect(analytics.totals.tpHitCount).toBe(0);
    expect(analytics.totals.slHitCount).toBe(0);
    expect(analytics.totals.winRatePct).toBeNull();
    expect(analytics.totals.totalNetPnlUsd).toBe(0);
  });
});
