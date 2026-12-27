import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { FootprintCandle } from '../../../../src/types/trading.ts';
import {
  ExecutedTradeDeduplicator,
  SequenceContinuityTracker,
  decodeBingxFrame,
  parseBinanceAggTrades,
  parseBingxTrades,
  parseBitgetTrades,
  parseBybitPublicTrades,
  parseGateioFuturesTrades,
  parseOkxTrades,
} from '../executedTradeNormalizer.ts';
import {
  MultiExchangeTradeAggregator,
  mergeRestAndWsFootprintCandles,
} from '../executedTradeAggregator.ts';
import { MultiExchangeTradeWsManager } from '../multiExchangeTradeWsManager.ts';

const NOW = 1_760_000_000_000;

describe('Executed Trade WebSocket Normalizers (6 Exchanges)', () => {
  it('parses Binance Futures aggTrade and maps m flag strictly', () => {
    const buy = parseBinanceAggTrades(
      {
        stream: 'btcusdt@aggTrade',
        data: { e: 'aggTrade', E: NOW, s: 'BTCUSDT', a: 1001, p: '64250.5', q: '0.25', T: NOW - 100, m: false },
      },
      'wss://fstream.binance.com/stream',
      NOW
    );
    expect(buy.rejectedCount).toBe(0);
    expect(buy.trades).toHaveLength(1);
    expect(buy.trades[0]).toMatchObject({
      sourceExchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      exchangeTradeId: '1001',
      price: 64250.5,
      quantity: 0.25,
      aggressorSide: 'BUY',
      isBuyerMaker: false,
      sourceFeedUrl: 'wss://fstream.binance.com/stream',
    });

    const sell = parseBinanceAggTrades(
      {
        data: { e: 'aggTrade', s: 'BTCUSDT', a: 1002, p: '64240.0', q: '0.5', T: NOW - 50, m: true },
      },
      'wss://fstream.binance.com/stream',
      NOW
    );
    expect(sell.trades[0].aggressorSide).toBe('SELL');
    expect(sell.trades[0].isBuyerMaker).toBe(true);
  });

  it('rejects Binance aggTrade when aggressor flag m is missing or price/qty invalid', () => {
    const missingSide = parseBinanceAggTrades(
      { data: { e: 'aggTrade', s: 'BTCUSDT', a: 1003, p: '64240', q: '0.5', T: NOW } },
      'wss://fstream.binance.com/stream',
      NOW
    );
    expect(missingSide.trades).toHaveLength(0);
    expect(missingSide.rejectedCount).toBe(1);

    const badPrice = parseBinanceAggTrades(
      { data: { e: 'aggTrade', s: 'BTCUSDT', a: 1004, p: '-10', q: '0.5', T: NOW, m: true } },
      'wss://fstream.binance.com/stream',
      NOW
    );
    expect(badPrice.trades).toHaveLength(0);
    expect(badPrice.rejectedCount).toBe(1);

    const futureTs = parseBinanceAggTrades(
      { data: { e: 'aggTrade', s: 'BTCUSDT', a: 1005, p: '64240', q: '0.5', T: NOW + 10 * 60_000, m: false } },
      'wss://fstream.binance.com/stream',
      NOW
    );
    expect(futureTs.trades).toHaveLength(0);
    expect(futureTs.rejectedCount).toBe(1);
  });

  it('parses Bybit publicTrade batch and rejects rows missing side S', () => {
    const res = parseBybitPublicTrades(
      {
        topic: 'publicTrade.ETHUSDT',
        data: [
          { T: NOW - 20, s: 'ETHUSDT', S: 'Buy', v: '1.5', p: '3200.1', i: 'id-1', seq: 500 },
          { T: NOW - 10, s: 'ETHUSDT', S: 'Sell', v: '2.0', p: '3199.9', i: 'id-2', seq: 501 },
          { T: NOW - 5, s: 'ETHUSDT', v: '1.0', p: '3200.0', i: 'id-3', seq: 502 },
        ],
      },
      'wss://stream.bybit.com/v5/public/linear',
      NOW
    );
    expect(res.trades).toHaveLength(2);
    expect(res.rejectedCount).toBe(1);
    expect(res.trades[0].aggressorSide).toBe('BUY');
    expect(res.trades[1].aggressorSide).toBe('SELL');
    expect(res.trades[1].sequenceId).toBe(501);
  });

  it('parses OKX SWAP trades channel and normalizes instId', () => {
    const res = parseOkxTrades(
      {
        arg: { channel: 'trades', instId: 'SOL-USDT-SWAP' },
        data: [
          { instId: 'SOL-USDT-SWAP', tradeId: '88001', px: '185.2', sz: '12', side: 'sell', ts: String(NOW - 30) },
          { instId: 'SOL-USDT-SWAP', tradeId: '88002', px: '185.3', sz: '4', side: 'invalid', ts: String(NOW - 20) },
        ],
      },
      'wss://ws.okx.com:8443/ws/v5/public',
      NOW
    );
    expect(res.trades).toHaveLength(1);
    expect(res.rejectedCount).toBe(1);
    expect(res.trades[0]).toMatchObject({
      sourceExchange: 'OKX_SWAP',
      symbol: 'SOLUSDT',
      nativeSymbol: 'SOL-USDT-SWAP',
      aggressorSide: 'SELL',
      price: 185.2,
      quantity: 12,
    });
  });

  it('parses Bitget USDT-M trade channel', () => {
    const res = parseBitgetTrades(
      {
        arg: { instType: 'USDT-FUTURES', channel: 'trade', instId: 'BTCUSDT' },
        data: [{ ts: String(NOW - 100), price: '64100', size: '0.12', side: 'buy', tradeId: '9911' }],
      },
      'wss://ws.bitget.com/v2/ws/public',
      NOW
    );
    expect(res.rejectedCount).toBe(0);
    expect(res.trades[0]).toMatchObject({
      sourceExchange: 'BITGET_FUTURES',
      symbol: 'BTCUSDT',
      exchangeTradeId: '9911',
      aggressorSide: 'BUY',
      quantity: 0.12,
    });
  });

  it('parses Gate.io futures.trades using signed size and rejects size === 0', () => {
    const res = parseGateioFuturesTrades(
      {
        channel: 'futures.trades',
        event: 'update',
        result: [
          { contract: 'BTC_USDT', id: 7771, price: '64050', size: 15, create_time_ms: NOW - 40 },
          { contract: 'BTC_USDT', id: 7772, price: '64040', size: -8, create_time_ms: NOW - 20 },
          { contract: 'BTC_USDT', id: 7773, price: '64045', size: 0, create_time_ms: NOW - 10 },
        ],
      },
      'wss://fx-ws.gateio.ws/v4/ws/usdt',
      NOW
    );
    expect(res.trades).toHaveLength(2);
    expect(res.rejectedCount).toBe(1);
    expect(res.trades[0]).toMatchObject({ symbol: 'BTCUSDT', aggressorSide: 'BUY', quantity: 15 });
    expect(res.trades[1]).toMatchObject({ symbol: 'BTCUSDT', aggressorSide: 'SELL', quantity: 8 });
  });

  it('decodes gzip-compressed BingX frame and parses trade payloads', () => {
    const payload = {
      dataType: 'BTC-USDT@trade',
      data: [{ p: '64080.5', q: '0.3', T: NOW - 15, m: true, t: '55123' }],
    };
    const gzipped = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
    const decoded = decodeBingxFrame(gzipped);
    const parsed = parseBingxTrades(JSON.parse(decoded), 'wss://open-api-swap.bingx.com/swap-market', NOW);
    expect(parsed.rejectedCount).toBe(0);
    expect(parsed.trades[0]).toMatchObject({
      sourceExchange: 'BINGX_SWAP',
      symbol: 'BTCUSDT',
      nativeSymbol: 'BTC-USDT',
      exchangeTradeId: '55123',
      aggressorSide: 'SELL',
      price: 64080.5,
      quantity: 0.3,
    });

    const missingM = parseBingxTrades(
      { dataType: 'BTC-USDT@trade', data: [{ p: '64080', q: '0.3', T: NOW }] },
      'wss://open-api-swap.bingx.com/swap-market',
      NOW
    );
    expect(missingM.trades).toHaveLength(0);
    expect(missingM.rejectedCount).toBe(1);
  });
});

describe('Deduplication, Sequence Tracking, and Real Footprint Aggregation', () => {
  it('deduplicates repeated exchange trade IDs', () => {
    const dedup = new ExecutedTradeDeduplicator(10);
    expect(dedup.checkAndMark('BINANCE_FUTURES', 'BTCUSDT', 't1')).toBe(true);
    expect(dedup.checkAndMark('BINANCE_FUTURES', 'BTCUSDT', 't1')).toBe(false);
    expect(dedup.checkAndMark('BYBIT_PERP', 'BTCUSDT', 't1')).toBe(true);
  });

  it('tracks genuine sequence gaps without fabricating trades', () => {
    const tracker = new SequenceContinuityTracker();
    expect(tracker.observe('BINANCE_FUTURES', 'BTCUSDT', 100)).toEqual({ gapDetected: false, gapSize: 0 });
    expect(tracker.observe('BINANCE_FUTURES', 'BTCUSDT', 101)).toEqual({ gapDetected: false, gapSize: 0 });
    expect(tracker.observe('BINANCE_FUTURES', 'BTCUSDT', 105)).toEqual({ gapDetected: true, gapSize: 3 });
  });

  it('aggregates verified executed trades into genuine footprint clusters, delta, CVD, and POC', () => {
    const agg = new MultiExchangeTradeAggregator();
    const baseOpen = Math.floor(NOW / 900_000) * 900_000;

    agg.ingest({
      sourceExchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      nativeSymbol: 'BTCUSDT',
      exchangeTradeId: '1',
      sequenceId: 1,
      price: 64002,
      quantity: 2,
      quoteVolume: 128004,
      aggressorSide: 'BUY',
      isBuyerMaker: false,
      exchangeEventTimeMs: baseOpen + 1000,
      localReceiveTimeMs: baseOpen + 1050,
      sourceFeedUrl: 'wss://fstream.binance.com/stream',
      rawDataType: 'aggTrade',
    });
    agg.ingest({
      sourceExchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      nativeSymbol: 'BTCUSDT',
      exchangeTradeId: '2',
      sequenceId: 2,
      price: 64001,
      quantity: 5,
      quoteVolume: 320005,
      aggressorSide: 'SELL',
      isBuyerMaker: true,
      exchangeEventTimeMs: baseOpen + 2000,
      localReceiveTimeMs: baseOpen + 2050,
      sourceFeedUrl: 'wss://fstream.binance.com/stream',
      rawDataType: 'aggTrade',
    });
    agg.ingest({
      sourceExchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      nativeSymbol: 'BTCUSDT',
      exchangeTradeId: '3',
      sequenceId: 3,
      price: 64011,
      quantity: 1,
      quoteVolume: 64011,
      aggressorSide: 'BUY',
      isBuyerMaker: false,
      exchangeEventTimeMs: baseOpen + 3000,
      localReceiveTimeMs: baseOpen + 3050,
      sourceFeedUrl: 'wss://fstream.binance.com/stream',
      rawDataType: 'aggTrade',
    });

    const bars = agg.getCandles('BINANCE_FUTURES', 'BTCUSDT', '15m');
    expect(bars).toHaveLength(1);
    const bar = bars[0];
    expect(bar.buyVolume).toBe(3);
    expect(bar.sellVolume).toBe(5);
    expect(bar.delta).toBe(-2);
    expect(bar.cvd).toBe(-2);
    expect(bar.pocPrice).toBe(64000);
    expect(bar.footprintAvailable).toBe(true);
    expect(bar.buySellVolumeAvailable).toBe(true);
    expect(bar.dataType).toBe('WS_TRADE_FOOTPRINT');
    expect(bar.clusters).toHaveLength(2);
    expect(bar.clusters.find((c) => c.price === 64000)).toMatchObject({ askVolume: 2, bidVolume: 5, delta: -3 });
    expect(bar.clusters.find((c) => c.price === 64010)).toMatchObject({ askVolume: 1, bidVolume: 0, delta: 1 });
  });

  it('mergeRestAndWsFootprintCandles preserves REST unavailable flags on non-WS bars', () => {
    const restOnly: FootprintCandle = {
      openTimeMs: 900_000,
      closeTimeMs: 1_799_999,
      open: 100,
      high: 101,
      low: 99,
      close: 100.5,
      volume: 50,
      buyVolume: 0,
      sellVolume: 0,
      delta: 0,
      cvd: 0,
      pocPrice: 0,
      clusters: [],
      dataType: 'REST_KLINE_OHLCV',
      buySellVolumeAvailable: false,
      footprintAvailable: false,
    };
    const wsBar: FootprintCandle = {
      ...restOnly,
      openTimeMs: 1_800_000,
      closeTimeMs: 2_699_999,
      buyVolume: 12,
      sellVolume: 8,
      delta: 4,
      cvd: 4,
      pocPrice: 100,
      dataType: 'WS_TRADE_FOOTPRINT',
      buySellVolumeAvailable: true,
      footprintAvailable: true,
    };

    const merged = mergeRestAndWsFootprintCandles([restOnly], [wsBar]);
    expect(merged).toHaveLength(2);
    expect(merged[0].footprintAvailable).toBe(false);
    expect(merged[0].buySellVolumeAvailable).toBe(false);
    expect(merged[1].footprintAvailable).toBe(true);
    expect(merged[1].buySellVolumeAvailable).toBe(true);
  });

  it('enforces dynamic subscription limits per exchange', () => {
    const mgr = new MultiExchangeTradeWsManager(5);
    const candidates = Array.from({ length: 12 }, (_, i) => ({
      symbol: `SYM${i}USDT`,
      nativeSymbol: `SYM${i}USDT`,
    }));
    mgr.syncSubscriptions('BINANCE_FUTURES', candidates);
    const st = mgr.getStatuses().BINANCE_FUTURES;
    expect(st.subscriptionLimit).toBe(5);
    expect(st.subscribedCount).toBe(5);
    expect(st.subscribedSymbols).toEqual(['SYM0USDT', 'SYM1USDT', 'SYM2USDT', 'SYM3USDT', 'SYM4USDT']);
  });
});
