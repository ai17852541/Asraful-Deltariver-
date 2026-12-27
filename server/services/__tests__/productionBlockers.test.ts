import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PAPER_BALANCE_USD,
  closePaperTradeManual,
  openPaperTrade,
  partialClosePaperTrade,
  recalculatePaperAccount,
} from '../../../src/engine/paperTradingEngine.ts';
import { evaluateFiveAgents, roundPrice } from '../../../src/engine/agentsPipeline.ts';
import type { FootprintCandle, OrderBookSnapshot, PaperAccountState, ShortSignalCandidate } from '../../../src/types/trading.ts';
import { LocalDevStorageAdapter } from '../../db/localDevAdapter.ts';
import { PHASE79_MIGRATION_STATEMENTS } from '../../db/migrations.ts';
import { AdminAuthService, createRateLimiter } from '../../middleware/security.ts';
import { mergeRestAndWsFootprintCandles } from '../../scanner/tradeWs/executedTradeAggregator.ts';
import {
  SequenceContinuityTracker,
  getSequenceContinuityMode,
  parseGateioFuturesTrades,
} from '../../scanner/tradeWs/executedTradeNormalizer.ts';
import { MultiExchangeTradeWsManager } from '../../scanner/tradeWs/multiExchangeTradeWsManager.ts';
import { AppSettingsStore } from '../appSettingsStore.ts';
import { NotificationLifecycleService, computeShortMarginPnl } from '../notificationEngine.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeValidatedShortSignal(id: string, createdAtMs = Date.now()): ShortSignalCandidate {
  return {
    id,
    exchange: 'BINANCE_FUTURES',
    sourceExchange: 'BINANCE_FUTURES',
    symbol: 'BTCUSDT',
    timeframe: '15m',
    direction: 'SHORT',
    strategyVersion: 'SHORT-15M1H-V1',
    compositeScore: 84,
    calibratedConfidencePct: 84,
    entryPrice: 100_000,
    entryZoneLow: 99_800,
    entryZoneHigh: 100_200,
    stopLoss: 101_000,
    takeProfit1: 98_000,
    takeProfit2: 96_000,
    takeProfit3: 94_000,
    riskRewardRatio: 2.0,
    recommendedLeverage: 10,
    status: 'VALIDATED',
    rejectionReasons: [],
    agents: [],
    createdAtMs,
    expiresAtMs: createdAtMs + 4 * 3_600_000,
  } as unknown as ShortSignalCandidate;
}

function makeOrderBook(ts: number, bidPrice: number, askPrice: number): OrderBookSnapshot {
  return {
    exchange: 'BINANCE_FUTURES',
    symbol: 'BTCUSDT',
    timestampMs: ts,
    bestBid: bidPrice,
    bestAsk: askPrice,
    bids: [{ price: bidPrice, size: 1.5, notionalUsd: bidPrice * 1.5, liquidityIntensity: 0.43 }],
    asks: [{ price: askPrice, size: 2.0, notionalUsd: askPrice * 2.0, liquidityIntensity: 0.57 }],
    spreadBps: Number((((askPrice - bidPrice) / bidPrice) * 10_000).toFixed(2)),
    bidDepthNotionalUsd: bidPrice * 1.5,
    askDepthNotionalUsd: askPrice * 2.0,
    orderBookImbalance: Number(((1.5 - 2.0) / 3.5).toFixed(4)),
    top3BidConcentrationPct: 100,
    top3AskConcentrationPct: 100,
  };
}

function makeMockReq(headers: Record<string, string> = {}, ip = '127.0.0.1'): Request {
  return {
    headers,
    ip,
    socket: { remoteAddress: ip },
  } as unknown as Request;
}

function makeMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = v;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return {
    res,
    getHeaders: () => headers,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

describe('Phase 1 — MySQL migrations & atomic local persistence', () => {
  it('includes all required migrations and widens exchange_code to support all 6 exchanges', () => {
    const ids = PHASE79_MIGRATION_STATEMENTS.map((m) => m.id);
    expect(ids).toContain('020_normalized_trades');
    expect(ids).toContain('021_footprint_candles');
    expect(ids).toContain('022_orderbook_snapshots');
    expect(ids).toContain('023_system_monitoring_logs');
    expect(ids).toContain('024_backtest_runs');
    expect(PHASE79_MIGRATION_STATEMENTS.length).toBeGreaterThanOrEqual(23);

    for (const stmt of PHASE79_MIGRATION_STATEMENTS) {
      expect(stmt.sql).not.toMatch(/ENUM\('BINANCE_FUTURES',\s*'BYBIT_PERP'\)/i);
    }
  });

  it('persists orderBookSnapshots durably across restart and recovers from .bak if main file corrupts', async () => {
    const dir = makeTempDir('dr-atomic-');
    try {
      const db1 = new LocalDevStorageAdapter({
        databaseName: 'test_local',
        mysqlConfigured: false,
        fallbackReason: 'unit test',
        persistToDisk: true,
        storageDir: dir,
      });
      const baseTs = Date.now() - 10_000;
      await db1.recordOrderBookSnapshot(makeOrderBook(baseTs, 99990, 100000));
      await db1.recordOrderBookSnapshotsBatch([makeOrderBook(baseTs + 1000, 99995, 100005)]);
      await db1.flush();
      await db1.close();

      // Re-instantiate to verify persistence across server restart
      const db2 = new LocalDevStorageAdapter({
        databaseName: 'test_local',
        mysqlConfigured: false,
        fallbackReason: 'unit test',
        persistToDisk: true,
        storageDir: dir,
      });
      const restored = await db2.getRecentOrderBookSnapshots('BINANCE_FUTURES', 'BTCUSDT', 50);
      expect(restored).toHaveLength(2);
      expect(restored[0].timestampMs).toBe(baseTs);
      expect(restored[1].bids[0].price).toBe(99995);

      // Write a second flush to guarantee .bak exists, then corrupt primary file
      await db2.recordOrderBookSnapshot(makeOrderBook(baseTs + 2000, 99998, 100008));
      await db2.flush();
      await db2.close();

      const mainFile = path.join(dir, 'local-dev-store.json');
      const bakFile = `${mainFile}.bak`;
      expect(fs.existsSync(bakFile)).toBe(true);
      fs.writeFileSync(mainFile, '{corrupt json', 'utf-8');

      const db3 = new LocalDevStorageAdapter({
        databaseName: 'test_local',
        mysqlConfigured: false,
        fallbackReason: 'unit test',
        persistToDisk: true,
        storageDir: dir,
      });
      const recovered = await db3.getRecentOrderBookSnapshots('BINANCE_FUTURES', 'BTCUSDT', 50);
      expect(recovered.length).toBeGreaterThanOrEqual(2);
      await db3.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Phase 2 — AdminAuthService & per-IP rate limiting', () => {
  it('supports one-time setup claim, locks permanently, validates login/logout, and respects env token', () => {
    const dir = makeTempDir('dr-auth-');
    const prevToken = process.env.ADMIN_API_TOKEN;
    const prevPass = process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_API_TOKEN;
    delete process.env.ADMIN_PASSWORD;

    try {
      const auth = new AdminAuthService({ persistToDisk: true, storageDir: dir });
      expect(auth.needsSetup()).toBe(true);

      const claimed = auth.claimInitialPassword('StrongPass!2026');
      expect(claimed.token.length).toBeGreaterThan(20);
      expect(auth.needsSetup()).toBe(false);
      expect(() => auth.claimInitialPassword('AnotherPass!99')).toThrow(/already configured/i);

      expect(auth.login('WrongPass')).toBeNull();
      const session = auth.login('StrongPass!2026');
      expect(session).not.toBeNull();

      expect(auth.verifyRequest(makeMockReq({ authorization: `Bearer ${session!.token}` }))).toBe(true);
      auth.logout(makeMockReq({ authorization: `Bearer ${session!.token}` }));
      expect(auth.verifyRequest(makeMockReq({ authorization: `Bearer ${session!.token}` }))).toBe(false);

      const mock = makeMockRes();
      let nextCalled = false;
      auth.requireAdmin(makeMockReq(), mock.res, () => {
        nextCalled = true;
      });
      expect(nextCalled).toBe(false);
      expect(mock.getStatus()).toBe(401);

      process.env.ADMIN_API_TOKEN = 'env-secret-token-12345';
      expect(auth.verifyRequest(makeMockReq({ authorization: 'Bearer env-secret-token-12345' }))).toBe(true);
    } finally {
      if (prevToken === undefined) delete process.env.ADMIN_API_TOKEN;
      else process.env.ADMIN_API_TOKEN = prevToken;
      if (prevPass === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = prevPass;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns 429 with rate-limit headers once limit is exceeded', () => {
    const limiter = createRateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'test' });
    const req = makeMockReq({}, '10.0.0.5');

    for (let i = 0; i < 2; i += 1) {
      const m = makeMockRes();
      let called = false;
      limiter(req, m.res, () => {
        called = true;
      });
      expect(called).toBe(true);
      expect(m.getHeaders()['x-ratelimit-limit']).toBe('2');
    }

    const blocked = makeMockRes();
    let blockedNext = false;
    limiter(req, blocked.res, () => {
      blockedNext = true;
    });
    expect(blockedNext).toBe(false);
    expect(blocked.getStatus()).toBe(429);
    expect(Number(blocked.getHeaders()['retry-after'])).toBeGreaterThanOrEqual(1);
  });
});

describe('Phase 3 — WS sequence continuity modes, Gate.io rejects, and fair rotation', () => {
  it('classifies only Binance and Gate.io as CONTIGUOUS and avoids fake gaps on OKX/Bybit/Bitget/BingX', () => {
    expect(getSequenceContinuityMode('BINANCE_FUTURES')).toBe('CONTIGUOUS');
    expect(getSequenceContinuityMode('GATEIO_FUTURES')).toBe('CONTIGUOUS');
    expect(getSequenceContinuityMode('OKX_SWAP')).toBe('NON_CONTIGUOUS_ID');
    expect(getSequenceContinuityMode('BYBIT_PERP')).toBe('NON_CONTIGUOUS_ID');
    expect(getSequenceContinuityMode('BITGET_FUTURES')).toBe('NON_CONTIGUOUS_ID');
    expect(getSequenceContinuityMode('BINGX_SWAP')).toBe('NON_CONTIGUOUS_ID');

    const tracker = new SequenceContinuityTracker();
    tracker.observe('OKX_SWAP', 'BTCUSDT', 100);
    const okxJump = tracker.observe('OKX_SWAP', 'BTCUSDT', 150);
    expect(okxJump).toEqual({ gapDetected: false, gapSize: 0 });

    tracker.observe('BINANCE_FUTURES', 'BTCUSDT', 100);
    const bnJump = tracker.observe('BINANCE_FUTURES', 'BTCUSDT', 103);
    expect(bnJump).toEqual({ gapDetected: true, gapSize: 2 });
  });

  it('tracks Gate.io rejectBreakdown accurately', () => {
    const now = Date.now();
    const res = parseGateioFuturesTrades(
      {
        channel: 'futures.trades',
        event: 'update',
        result: [
          { contract: 'BTC_USDT', id: 1, price: '95000', size: 0, create_time_ms: now },
          { contract: 'BTC_USDT', id: 2, price: 'bad', size: -5, create_time_ms: now },
          { contract: 'BTC_USDT', id: 3, price: '95000', size: -5, create_time_ms: 0 },
          { contract: 'BTC_USDT', id: 4, price: '95000', size: 5, create_time_ms: now },
        ],
      },
      'wss://fx-ws.gateio.ws/v4/ws/usdt',
      now
    );
    expect(res.trades).toHaveLength(1);
    expect(res.rejectedCount).toBe(3);
    expect(res.rejectBreakdown).toEqual({
      zeroOrInvalidSize: 1,
      invalidPrice: 1,
      invalidTime: 1,
      missingFields: 0,
    });
  });

  it('rotates WS subscriptions fairly while keeping manager cleanup safe', () => {
    const mgr = new MultiExchangeTradeWsManager();
    try {
      const candidates = Array.from({ length: 80 }, (_, idx) => ({
        symbol: `SYM${idx}USDT`,
        nativeSymbol: `SYM${idx}USDT`,
      }));
      mgr.syncSubscriptions('BINANCE_FUTURES', candidates, { rotate: true });
      const first = mgr.getStatuses().BINANCE_FUTURES;
      mgr.syncSubscriptions('BINANCE_FUTURES', candidates, { rotate: true });
      const second = mgr.getStatuses().BINANCE_FUTURES;
      expect(second.rotationCount).toBeGreaterThanOrEqual(first.rotationCount + 1);
      expect(second.sequenceMode).toBe('CONTIGUOUS');
      expect(mgr.getStatuses().OKX_SWAP.sequenceMode).toBe('NON_CONTIGUOUS_ID');
    } finally {
      mgr.stop();
    }
  });
});

describe('Phase 4 — Signal lifecycle idempotency & aligned paper trading funding', () => {
  it('keeps trade PENDING on EP_HIT, then closes idempotently once on TP_HIT', async () => {
    const dir = makeTempDir('dr-lifecycle-');
    try {
      const db = new LocalDevStorageAdapter({
        databaseName: 'test_lc',
        mysqlConfigured: false,
        fallbackReason: 'unit test',
        persistToDisk: false,
      });
      const settingsStore = new AppSettingsStore({ persistToDisk: true, storageDir: dir });
      const svc = new NotificationLifecycleService({ persistence: db, settingsStore });

      const t0 = Date.now() - 60_000;
      const sig = makeValidatedShortSignal('SIG-TEST-LC-1', t0);
      await svc.registerValidatedSignal(sig, { nowMs: t0 });
      await svc.registerValidatedSignal(sig, { nowMs: t0 + 1000 }); // duplicate

      let notifs = await db.getNotifications(50);
      expect(notifs.filter((n) => n.eventType === 'NEW_SIGNAL')).toHaveLength(1);

      // Price enters entry zone -> EP_HIT, must remain PENDING
      await svc.processMarketTick({ 'BINANCE_FUTURES:BTCUSDT': 100_000 }, undefined, t0 + 2000);
      await svc.processMarketTick({ 'BINANCE_FUTURES:BTCUSDT': 100_050 }, undefined, t0 + 3000);
      let tracked = await db.getTrackedSignals(10);
      expect(tracked[0].status).toBe('PENDING');
      expect(tracked[0].epHitAtMs).not.toBeNull();
      notifs = await db.getNotifications(50);
      expect(notifs.filter((n) => n.eventType === 'EP_HIT')).toHaveLength(1);

      // Price drops sharply enough for +12% net margin TP at 10x leverage
      await svc.processMarketTick({ 'BINANCE_FUTURES:BTCUSDT': 98_400 }, undefined, t0 + 10_000);
      await svc.processMarketTick({ 'BINANCE_FUTURES:BTCUSDT': 98_200 }, undefined, t0 + 11_000);
      tracked = await db.getTrackedSignals(10);
      expect(tracked[0].status).toBe('TP_HIT');
      notifs = await db.getNotifications(50);
      expect(notifs.filter((n) => n.eventType === 'TP_HIT')).toHaveLength(1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accrues and deducts funding at 1 bps / 8h matching notificationEngine', () => {
    const t0 = 1_700_000_000_000;
    const t8h = t0 + 8 * 3_600_000;
    const baseAccount: PaperAccountState = {
      id: 'default',
      initialBalanceUsd: DEFAULT_PAPER_BALANCE_USD,
      cashBalanceUsd: DEFAULT_PAPER_BALANCE_USD,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      equityUsd: DEFAULT_PAPER_BALANCE_USD,
      totalFeesUsd: 0,
      totalSlippageUsd: 0,
      updatedAtMs: t0,
    };
    const sig = makeValidatedShortSignal('SIG-FUND-1', t0);
    const opened = openPaperTrade(baseAccount, [], sig, { sizeUsd: 10_000, nowMs: t0 });
    expect(opened.trade.fundingUsd).toBe(0);

    const partial = partialClosePaperTrade(opened.account, [opened.trade], opened.trade.id, 50, 99_500, 4, 2, t8h);
    expect(partial.updatedTrade.fundingUsd).toBeCloseTo(0.5, 4); // 50% of 10k * 1bps for 8h

    const closed = closePaperTradeManual(
      partial.account,
      [partial.updatedTrade],
      partial.updatedTrade.id,
      99_000,
      4,
      2,
      t8h
    );
    expect(closed.closedTrade.fundingUsd).toBeCloseTo(1.0, 4); // 0.5 + 0.5

    const notifPnl = computeShortMarginPnl({
      entryPrice: 100_000,
      marketPrice: 99_000,
      leverage: 10,
      allocatedMarginUsd: 1_000,
      holdingDurationMs: 8 * 3_600_000,
    });
    expect(notifPnl.fundingUsd).toBeCloseTo(1.0, 4);

    const recalc = recalculatePaperAccount(baseAccount, [closed.closedTrade], t8h);
    expect(recalc.cashBalanceUsd).toBeCloseTo(
      baseAccount.initialBalanceUsd + closed.closedTrade.realizedPnlUsd - closed.closedTrade.feesUsd - 1.0,
      2
    );
  });
});

function makeTestCandle(
  openTimeMs: number,
  open: number,
  high: number,
  low: number,
  close: number,
  overrides: Partial<FootprintCandle> = {}
): FootprintCandle {
  return {
    openTimeMs,
    closeTimeMs: openTimeMs + 15 * 60_000 - 1,
    open,
    high,
    low,
    close,
    volume: 100_000,
    buyVolume: 40_000,
    sellVolume: 60_000,
    delta: -20_000,
    cvd: -20_000,
    pocPrice: close,
    clusters: [],
    buySellVolumeAvailable: true,
    footprintAvailable: true,
    ...overrides,
  };
}

describe('Phase 5 — Signal generation regression fixes', () => {
  it('preserves precision and valid SL/TP/RR geometry for sub-cent and micro-cap coins', () => {
    expect(roundPrice(0.006806)).toBe(0.006806);
    expect(roundPrice(0.00001234)).toBe(0.00001234);
    expect(roundPrice(0.03646)).toBe(0.03646);
    expect(roundPrice(95123.456)).toBe(95123.46);

    const nowMs = Date.now();
    const baseOpen = nowMs - 20 * 15 * 60_000;
    const candles = Array.from({ length: 16 }, (_, i) => {
      const open = 0.0072 - i * 0.000025;
      const close = open - 0.000018;
      return makeTestCandle(baseOpen + i * 15 * 60_000, open, open + 0.00003, close - 0.00002, close, {
        volume: 15_000_000,
        buyVolume: 6_000_000,
        sellVolume: 9_000_000,
        delta: -3_000_000,
        cvd: -3_000_000 * (i + 1),
      });
    });

    const sig = evaluateFiveAgents({
      exchange: 'BINANCE_FUTURES',
      sourceExchange: 'BINANCE_FUTURES',
      symbol: 'ESPORTSUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: candles,
      orderBook: makeOrderBook(nowMs, 0.0068, 0.006806),
      lastEventTimeMs: nowMs,
      nowMs,
    });

    expect(sig.entryPrice).toBeGreaterThan(0);
    expect(sig.entryPrice).toBeLessThan(0.01);
    expect(sig.stopLoss).toBeGreaterThan(sig.entryPrice);
    expect(sig.takeProfit1).toBeLessThan(sig.entryPrice);
    expect(sig.riskRewardRatio).toBeGreaterThan(1.5);
  });

  it('emits skippedSequenceIds for Gate.io zero-size events so sequence tracking avoids false gaps', () => {
    const now = Date.now();
    const res = parseGateioFuturesTrades(
      {
        channel: 'futures.trades',
        event: 'update',
        result: [
          { contract: 'ETH_USDT', id: 100, price: '2500', size: -2, create_time_ms: now },
          { contract: 'ETH_USDT', id: 101, price: '2500', size: 0, create_time_ms: now },
          { contract: 'ETH_USDT', id: 102, price: '2500', size: 3, create_time_ms: now },
        ],
      },
      'wss://fx-ws.gateio.ws/v4/ws/usdt',
      now
    );

    expect(res.trades).toHaveLength(2);
    expect(res.rejectBreakdown?.zeroOrInvalidSize).toBe(1);
    expect(res.skippedSequenceIds).toEqual([{ symbol: 'ETHUSDT', sequenceId: 101 }]);

    const tracker = new SequenceContinuityTracker();
    expect(tracker.observe('GATEIO_FUTURES', 'ETHUSDT', res.trades[0].sequenceId!).gapDetected).toBe(false);
    expect(tracker.observe('GATEIO_FUTURES', 'ETHUSDT', res.skippedSequenceIds![0].sequenceId).gapDetected).toBe(false);
    expect(tracker.observe('GATEIO_FUTURES', 'ETHUSDT', res.trades[1].sequenceId!).gapDetected).toBe(false);
  });

  it('preserves wider REST OHLCV bounds while keeping real WS executed-trade order-flow flags on overlap', () => {
    const openTimeMs = 1_700_000_100_000;
    const restBar = makeTestCandle(openTimeMs, 100, 106, 95, 99, {
      volume: 500,
      buyVolume: 0,
      sellVolume: 0,
      delta: 0,
      cvd: 0,
      buySellVolumeAvailable: false,
      footprintAvailable: false,
    });
    const wsBar = makeTestCandle(openTimeMs, 101, 102, 97, 98, {
      volume: 120,
      buyVolume: 40,
      sellVolume: 80,
      delta: -40,
      cvd: -40,
      pocPrice: 98.5,
      buySellVolumeAvailable: true,
      footprintAvailable: true,
    });

    const merged = mergeRestAndWsFootprintCandles([restBar], [wsBar]);
    expect(merged).toHaveLength(1);
    expect(merged[0].open).toBe(100);
    expect(merged[0].high).toBe(106);
    expect(merged[0].low).toBe(95);
    expect(merged[0].close).toBe(98);
    expect(merged[0].volume).toBe(500);
    expect(merged[0].buyVolume).toBe(40);
    expect(merged[0].sellVolume).toBe(80);
    expect(merged[0].delta).toBe(-40);
    expect(merged[0].buySellVolumeAvailable).toBe(true);
    expect(merged[0].footprintAvailable).toBe(true);
  });

  it('allows mixed historical REST + live closed WS trade-side bars while strictly blocking all-unavailable bars', () => {
    const nowMs = Date.now();
    const baseOpen = nowMs - 10 * 15 * 60_000;
    const allUnavailable = Array.from({ length: 8 }, (_, i) =>
      makeTestCandle(baseOpen + i * 15 * 60_000, 100, 101, 99, 99.5, {
        buyVolume: 0,
        sellVolume: 0,
        delta: 0,
        cvd: 0,
        buySellVolumeAvailable: false,
        footprintAvailable: false,
      })
    );

    const blockedSig = evaluateFiveAgents({
      exchange: 'BYBIT_PERP',
      sourceExchange: 'OKX_SWAP',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: allUnavailable,
      orderBook: makeOrderBook(nowMs, 99.4, 99.5),
      lastEventTimeMs: nowMs,
      nowMs,
    });
    expect(blockedSig.rejectionReasons.some((r) => r.includes('DATA UNAVAILABLE'))).toBe(true);

    const mixedCandles = [...allUnavailable];
    mixedCandles[mixedCandles.length - 1] = makeTestCandle(
      baseOpen + 7 * 15 * 60_000,
      100,
      101,
      98,
      98.5,
      {
        buyVolume: 30_000,
        sellVolume: 70_000,
        delta: -40_000,
        cvd: -40_000,
        buySellVolumeAvailable: true,
        footprintAvailable: true,
      }
    );

    const mixedSig = evaluateFiveAgents({
      exchange: 'BYBIT_PERP',
      sourceExchange: 'OKX_SWAP',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: mixedCandles,
      orderBook: makeOrderBook(nowMs, 98.4, 98.5),
      lastEventTimeMs: nowMs,
      nowMs,
    });
    expect(mixedSig.rejectionReasons.some((r) => r.includes('DATA UNAVAILABLE'))).toBe(false);
    expect(mixedSig.dataFreshnessOk).toBe(true);
    expect(mixedSig.id).toContain('SIG-OX-BTCUSDT-');
  });

  it('deduplicates signals per sourceExchange so OKX BTCUSDT and BYBIT BTCUSDT do not collide', () => {
    const nowMs = Date.now();
    const baseOpen = nowMs - 10 * 15 * 60_000;
    const candles = Array.from({ length: 8 }, (_, i) =>
      makeTestCandle(baseOpen + i * 15 * 60_000, 100, 101, 98.5, 99)
    );
    const prevBybit = {
      ...makeValidatedShortSignal('SIG-BY-BTCUSDT-1', nowMs - 60_000),
      exchange: 'BYBIT_PERP' as const,
      sourceExchange: 'BYBIT_PERP' as const,
    };

    const okxSig = evaluateFiveAgents({
      exchange: 'BYBIT_PERP',
      sourceExchange: 'OKX_SWAP',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: candles,
      orderBook: makeOrderBook(nowMs, 98.9, 99.0),
      lastEventTimeMs: nowMs,
      nowMs,
      recentSignals: [prevBybit],
    });
    expect(okxSig.rejectionReasons.some((r) => r.includes('Duplicate SHORT signal'))).toBe(false);

    const bybitDup = evaluateFiveAgents({
      exchange: 'BYBIT_PERP',
      sourceExchange: 'BYBIT_PERP',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: candles,
      orderBook: makeOrderBook(nowMs, 98.9, 99.0),
      lastEventTimeMs: nowMs,
      nowMs,
      recentSignals: [prevBybit],
    });
    expect(bybitDup.rejectionReasons.some((r) => r.includes('Duplicate SHORT signal'))).toBe(true);
  });
});

