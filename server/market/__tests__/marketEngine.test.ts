import { describe, expect, it } from 'vitest';
import { createPersistenceAdapter } from '../../db/persistenceAdapter.ts';
import { LocalDevStorageAdapter } from '../../db/localDevAdapter.ts';
import { OrderFlowAggregator } from '../orderFlowAggregator.ts';
import {
  TradeDeduplicator,
  applyBybitOrderBookMessage,
  computeFeedStatus,
  normalizeBinanceAggTrade,
  normalizeBinanceDepth,
  normalizeBybitPublicTrade,
} from '../tradeNormalizer.ts';

describe('Phase 2-4 Unified Normalized Stream Integration', () => {
  it('deduplicates repeated trade IDs per exchange and symbol while bounding memory', () => {
    const dedup = new TradeDeduplicator(100);
    expect(dedup.accept('BINANCE_FUTURES', 'BTCUSDT', '1001')).toBe(true);
    expect(dedup.accept('BINANCE_FUTURES', 'BTCUSDT', '1001')).toBe(false);
    expect(dedup.accept('BYBIT_PERP', 'BTCUSDT', '1001')).toBe(true);
    expect(dedup.size()).toBe(2);
  });

  it('normalizes Binance aggTrade and rejects stale or malformed payloads', () => {
    const now = 1_766_000_000_000;
    const valid = normalizeBinanceAggTrade(
      {
        e: 'aggTrade',
        s: 'BTCUSDT',
        a: 987654,
        p: '96250.50',
        q: '1.5',
        T: now - 500,
        m: true,
      },
      now
    );

    expect(valid).not.toBeNull();
    expect(valid?.aggressorSide).toBe('SELL');
    expect(valid?.quoteVolume).toBe(144375.75);
    expect(valid?.isLargeTrade).toBe(true);

    const stale = normalizeBinanceAggTrade(
      {
        e: 'aggTrade',
        s: 'BTCUSDT',
        a: 987655,
        p: '96250.50',
        q: '0.5',
        T: now - 45_000,
        m: false,
      },
      now
    );
    expect(stale).toBeNull();
  });

  it('normalizes Bybit publicTrade arrays and filters invalid quantities', () => {
    const now = 1_766_000_000_000;
    const trades = normalizeBybitPublicTrade(
      {
        topic: 'publicTrade.ETHUSDT',
        data: [
          { i: 'tx-1', s: 'ETHUSDT', p: '3420.00', v: '2.0', S: 'Buy', T: now - 200 },
          { i: 'tx-2', s: 'ETHUSDT', p: '3420.00', v: '0', S: 'Sell', T: now - 100 },
        ],
      },
      now
    );

    expect(trades).toHaveLength(1);
    expect(trades[0].exchange).toBe('BYBIT_PERP');
    expect(trades[0].aggressorSide).toBe('BUY');
  });

  it('transitions cleanly across LIVE, DELAYED, and DISCONNECTED states', () => {
    const now = 1_766_000_000_000;
    expect(computeFeedStatus(false, now - 100, now)).toBe('DISCONNECTED');
    expect(computeFeedStatus(true, null, now)).toBe('DISCONNECTED');
    expect(computeFeedStatus(true, now - 1_500, now)).toBe('LIVE');
    expect(computeFeedStatus(true, now - 7_000, now)).toBe('DELAYED');
    expect(computeFeedStatus(true, now - 25_000, now)).toBe('DISCONNECTED');
  });

  it('drives Footprint clusters, Diagonal/Horizontal imbalances, and CVD Analytics from a single normalized stream', () => {
    const agg = new OrderFlowAggregator(50);
    const bar1 = Date.UTC(2026, 11, 26, 10, 0, 0);
    const bar2 = Date.UTC(2026, 11, 26, 10, 15, 0);

    agg.ingestTrade({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      exchangeTradeId: '1',
      price: 96200,
      quantity: 2,
      quoteVolume: 192400,
      aggressorSide: 'BUY',
      isLargeTrade: true,
      eventTimeMs: bar1 + 1000,
      receivedTimeMs: bar1 + 1000,
    });
    agg.ingestTrade({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      exchangeTradeId: '2',
      price: 96210,
      quantity: 12,
      quoteVolume: 1154520,
      aggressorSide: 'BUY',
      isLargeTrade: true,
      eventTimeMs: bar1 + 2000,
      receivedTimeMs: bar1 + 2000,
    });
    agg.ingestTrade({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      exchangeTradeId: '3',
      price: 96200,
      quantity: 18,
      quoteVolume: 1731600,
      aggressorSide: 'SELL',
      isLargeTrade: true,
      eventTimeMs: bar2 + 1000,
      receivedTimeMs: bar2 + 1000,
    });

    const candles = agg.getCandles('BINANCE_FUTURES', 'BTCUSDT', '15m');
    expect(candles).toHaveLength(2);
    expect(candles[0].clusters[1].horizontalImbalance).toBe('BUY');

    const imbalances = agg.getImbalanceSummary('BINANCE_FUTURES', 'BTCUSDT', '15m');
    expect(imbalances.horizontalBuyCount).toBeGreaterThanOrEqual(1);

    const deltaAnalytics = agg.getDeltaAnalytics('BINANCE_FUTURES', 'BTCUSDT', '15m');
    expect(deltaAnalytics.cumulativeCvd).toBe(-4); // +14 - 18
    expect(deltaAnalytics.sessionCvd).toBe(-4);
    expect(deltaAnalytics.rollingCvd).toBe(-4);
    expect(deltaAnalytics.series).toHaveLength(2);
  });

  it('normalizes Binance depth and applies Bybit snapshot + delta updates', () => {
    const binanceBook = normalizeBinanceDepth('BTCUSDT', {
      b: [['96200', '3.5'], ['96190', '2.0']],
      a: [['96210', '4.0'], ['96220', '1.5']],
      E: 1_766_000_000_000,
    });
    expect(binanceBook).not.toBeNull();
    expect(binanceBook?.bestBid).toBe(96200);
    expect(binanceBook?.bestAsk).toBe(96210);

    const bybitSnap = applyBybitOrderBookMessage(null, 'BTCUSDT', {
      topic: 'orderbook.50.BTCUSDT',
      type: 'snapshot',
      ts: 1_766_000_000_000,
      data: { b: [['96200', '3']], a: [['96210', '4']] },
    });
    const bybitDelta = applyBybitOrderBookMessage(bybitSnap, 'BTCUSDT', {
      topic: 'orderbook.50.BTCUSDT',
      type: 'delta',
      ts: 1_766_000_000_100,
      data: { b: [['96205', '6']], a: [] },
    });

    expect(bybitDelta?.bestBid).toBe(96205);
    expect(bybitDelta?.bestAsk).toBe(96210);
  });

  it('uses explicit LocalDevStorageAdapter fallback when MySQL credentials are absent', async () => {
    const prevHost = process.env.MYSQL_HOST;
    const prevPass = process.env.MYSQL_PASSWORD;
    delete process.env.MYSQL_HOST;
    delete process.env.MYSQL_PASSWORD;

    const adapter = await createPersistenceAdapter();
    expect(adapter.getMode()).toBe('LOCAL_DEV_STORAGE');
    expect(adapter.getStatus().mysqlConnected).toBe(false);
    expect(adapter.getStatus().databaseName).toBe('asraful_deltariver');
    await adapter.close();

    const localOnly = new LocalDevStorageAdapter({
      databaseName: 'asraful_deltariver',
      mysqlConfigured: false,
      fallbackReason: 'Unit test',
      persistToDisk: false,
    });
    await localOnly.logSystemEvent('test', 'INFO', 'verified local adapter');
    expect((await localOnly.getRecentLogs(5)).length).toBe(1);
    await localOnly.close();

    if (prevHost !== undefined) process.env.MYSQL_HOST = prevHost;
    if (prevPass !== undefined) process.env.MYSQL_PASSWORD = prevPass;
  });
});

describe('Phase 5 Advanced Liquidity Engine & Depth Synchronization', () => {
  it('applies Binance depthUpdate q=0 removals, tracks deltaSize changes, and flags RESYNC_REQUIRED on pu sequence gaps', () => {
    const snap = normalizeBinanceDepth(
      'BTCUSDT',
      {
        lastUpdateId: 500,
        b: [['96000', '4.0'], ['95990', '2.0']],
        a: [['96010', '3.0'], ['96020', '5.0']],
        E: 1_766_000_000_000,
      },
      1_766_000_000_000
    );
    expect(snap?.sequenceId).toBe(500);
    expect(snap?.syncStatus).toBe('SYNCED');

    // Valid contiguous delta: deletes 96010, increases 96000 from 4 -> 6.5
    const deltaOk = normalizeBinanceDepth(
      'BTCUSDT',
      {
        e: 'depthUpdate',
        u: 501,
        pu: 500,
        b: [['96000', '6.5']],
        a: [['96010', '0']],
        E: 1_766_000_000_200,
      },
      1_766_000_000_200,
      snap
    );
    expect(deltaOk?.syncStatus).toBe('SYNCED');
    expect(deltaOk?.bestAsk).toBe(96020);
    expect(deltaOk?.bids[0].deltaSize).toBe(2.5);

    // Sequence gap pu !== prev.sequenceId triggers RESYNC_REQUIRED
    const deltaGap = normalizeBinanceDepth(
      'BTCUSDT',
      {
        e: 'depthUpdate',
        u: 550,
        pu: 540,
        b: [['96000', '7.0']],
        a: [],
        E: 1_766_000_000_400,
      },
      1_766_000_000_400,
      deltaOk
    );
    expect(deltaGap?.syncStatus).toBe('RESYNC_REQUIRED');
  });

  it('rejects Bybit delta arriving before snapshot and records Historical Order Book Replay buffer', () => {
    const preSnapDelta = applyBybitOrderBookMessage(null, 'ETHUSDT', {
      topic: 'orderbook.50.ETHUSDT',
      type: 'delta',
      ts: 1_766_000_000_000,
      data: { u: 12, b: [['3400', '10']], a: [['3410', '10']] },
    });
    expect(preSnapDelta).toBeNull();

    const agg = new OrderFlowAggregator(50);
    const b1 = normalizeBinanceDepth('BTCUSDT', {
      lastUpdateId: 1,
      b: [['96000', '2']],
      a: [['96010', '2'], ['96020', '2'], ['96030', '2']],
      E: 1_766_000_000_000,
    });
    const b2 = normalizeBinanceDepth(
      'BTCUSDT',
      {
        e: 'depthUpdate',
        u: 2,
        pu: 1,
        b: [['96025', '3']],
        a: [['96010', '0'], ['96020', '0']],
        E: 1_766_000_001_000,
      },
      1_766_000_001_000,
      b1
    );

    if (b1) agg.setOrderBook(b1);
    if (b2) agg.setOrderBook(b2);

    expect(agg.getOrderBookHistory('BINANCE_FUTURES', 'BTCUSDT')).toHaveLength(2);
    expect(agg.getLiquiditySweeps().length).toBeGreaterThanOrEqual(1);
  });

  it('replaces levels cleanly on 20-level Binance depth20 push and seeds REST klines without overwriting live candles', () => {
    const bids20: [string, string][] = Array.from({ length: 20 }, (_, i) => [
      String(96000 - i * 10),
      '2.0',
    ]);
    const asks20: [string, string][] = Array.from({ length: 20 }, (_, i) => [
      String(96010 + i * 10),
      '3.0',
    ]);
    const snap1 = normalizeBinanceDepth('BTCUSDT', {
      e: 'depthUpdate',
      u: 100,
      b: bids20,
      a: asks20,
      E: 1_766_000_000_000,
    });
    expect(snap1?.bids).toHaveLength(15);

    // Second 20-level push shifted up $100 should NOT retain stale old 96000-level bids
    const shiftedBids20: [string, string][] = Array.from({ length: 20 }, (_, i) => [
      String(96500 - i * 10),
      '1.5',
    ]);
    const shiftedAsks20: [string, string][] = Array.from({ length: 20 }, (_, i) => [
      String(96510 + i * 10),
      '2.5',
    ]);
    const snap2 = normalizeBinanceDepth(
      'BTCUSDT',
      {
        e: 'depthUpdate',
        u: 101,
        pu: 100,
        b: shiftedBids20,
        a: shiftedAsks20,
        E: 1_766_000_000_100,
      },
      1_766_000_000_100,
      snap1
    );
    expect(snap2?.bids).toHaveLength(15);
    expect(snap2?.bestBid).toBe(96500);
    expect(snap2?.bids.some((b) => b.price === 96000)).toBe(false);

    const agg = new OrderFlowAggregator(50);
    const liveBarTime = Date.UTC(2026, 11, 26, 12, 15, 0);
    agg.ingestTrade({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      exchangeTradeId: 'live-1',
      price: 96200,
      quantity: 3,
      quoteVolume: 288600,
      aggressorSide: 'BUY',
      isLargeTrade: true,
      eventTimeMs: liveBarTime + 1000,
      receivedTimeMs: liveBarTime + 1000,
    });

    const histTime = Date.UTC(2026, 11, 26, 12, 0, 0);
    agg.seedHistoricalCandles('BINANCE_FUTURES', 'BTCUSDT', '15m', [
      {
        openTimeMs: histTime,
        closeTimeMs: histTime + 900_000 - 1,
        open: 96000,
        high: 96150,
        low: 95950,
        close: 96100,
        volume: 100,
        buyVolume: 55,
        sellVolume: 45,
      },
      {
        // Same timestamp as live candle -> must NOT overwrite live clusters
        openTimeMs: liveBarTime,
        closeTimeMs: liveBarTime + 900_000 - 1,
        open: 95000,
        high: 95000,
        low: 95000,
        close: 95000,
        volume: 50,
        buyVolume: 25,
        sellVolume: 25,
      },
    ]);

    const result = agg.getCandles('BINANCE_FUTURES', 'BTCUSDT', '15m');
    expect(result).toHaveLength(2);
    expect(result[0].openTimeMs).toBe(histTime);
    expect(result[0].clusters).toHaveLength(0);
    expect(result[1].openTimeMs).toBe(liveBarTime);
    expect(result[1].clusters.length).toBeGreaterThan(0);
    expect(result[1].close).toBe(96200);
  });
});

