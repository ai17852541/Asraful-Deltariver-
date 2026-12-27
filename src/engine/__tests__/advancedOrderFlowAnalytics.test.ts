import { describe, expect, it } from 'vitest';
import {
  analyzeLocalRange,
  computeAtrSeries,
  computeBarExtremes,
  computeDomAnalytics,
  computeVoloSummary,
  detectExhaustionZones,
  detectOscillatorDivergences,
  filterBigTrades,
} from '../advancedOrderFlowAnalytics.ts';
import {
  DEFAULT_PAPER_BALANCE_USD,
  openPaperTrade,
  safeTp2PartialClosePaperTrade,
} from '../paperTradingEngine.ts';
import type {
  FootprintCandle,
  LargeTradeEvent,
  OrderBookSnapshot,
  PaperAccountState,
  ShortSignalCandidate,
} from '../../types/trading.ts';

function makeCandle(
  idx: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number,
  buyVolume: number,
  sellVolume: number,
  buySellVolumeAvailable = true
): FootprintCandle {
  const openTimeMs = 1_700_000_000_000 + idx * 900_000;
  return {
    openTimeMs,
    closeTimeMs: openTimeMs + 900_000,
    open,
    high,
    low,
    close,
    volume,
    buyVolume,
    sellVolume,
    delta: buyVolume - sellVolume,
    cvd: buyVolume - sellVolume,
    pocPrice: close,
    buySellVolumeAvailable,
    clusters: [
      {
        price: close,
        bidVolume: sellVolume,
        askVolume: buyVolume,
        totalVolume: buyVolume + sellVolume,
        delta: buyVolume - sellVolume,
        buyImbalance: false,
        sellImbalance: false,
      },
    ],
  };
}

function makeOrderBook(
  bids: Array<{ price: number; size: number }>,
  asks: Array<{ price: number; size: number }>,
  ts = 1_700_000_000_000
): OrderBookSnapshot {
  const b = bids.map((l) => ({ price: l.price, size: l.size, notionalUsd: l.price * l.size, liquidityIntensity: 0.5 }));
  const a = asks.map((l) => ({ price: l.price, size: l.size, notionalUsd: l.price * l.size, liquidityIntensity: 0.5 }));
  const bestBid = b[0]?.price ?? 0;
  const bestAsk = a[0]?.price ?? 0;
  const bidDepthNotionalUsd = b.reduce((s, l) => s + l.notionalUsd, 0);
  const askDepthNotionalUsd = a.reduce((s, l) => s + l.notionalUsd, 0);
  return {
    exchange: 'BINANCE_FUTURES',
    symbol: 'BTCUSDT',
    timestampMs: ts,
    bestBid,
    bestAsk,
    spreadBps: bestBid > 0 ? Number((((bestAsk - bestBid) / bestBid) * 10_000).toFixed(2)) : 0,
    bidDepthNotionalUsd,
    askDepthNotionalUsd,
    top3BidConcentrationPct: 100,
    top3AskConcentrationPct: 100,
    orderBookImbalance:
      bidDepthNotionalUsd + askDepthNotionalUsd > 0
        ? (bidDepthNotionalUsd - askDepthNotionalUsd) / (bidDepthNotionalUsd + askDepthNotionalUsd)
        : 0,
    bids: b,
    asks: a,
  };
}

function makeBaseAccount(): PaperAccountState {
  return {
    id: 'paper-main',
    initialBalanceUsd: DEFAULT_PAPER_BALANCE_USD,
    cashBalanceUsd: DEFAULT_PAPER_BALANCE_USD,
    equityUsd: DEFAULT_PAPER_BALANCE_USD,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    totalFeesUsd: 0,
    totalSlippageUsd: 0,
    updatedAtMs: 1_700_000_000_000,
  };
}

function makeValidatedShortSignal(entryPrice = 100): ShortSignalCandidate {
  return {
    id: 'SIG-TEST-1',
    strategyVersion: 'SHORT-15M1H-V1',
    exchange: 'BINANCE_FUTURES',
    symbol: 'SOLUSDT',
    timeframe: '15m',
    direction: 'SHORT',
    status: 'VALIDATED',
    createdAtMs: 1_700_000_000_000,
    entryPrice,
    stopLoss: entryPrice * 1.06,
    takeProfit1: entryPrice * 0.94,
    takeProfit2: entryPrice * 0.88,
    takeProfit3: entryPrice * 0.84,
    recommendedLeverage: 5,
    compositeScore: 84,
    calibratedConfidencePct: 81,
    riskRewardRatio: 2.0,
    htfConfirmation: {
      timeframe: '1h',
      trend: 'BEARISH',
      resistanceAligned: true,
      summary: '1H bearish alignment',
    },
    autoExecution: false,
    agents: [],
    rejectionReasons: [],
    reasonSummary: 'Test validated SHORT signal',
    indicatorSnapshot: {},
  } as unknown as ShortSignalCandidate;
}

describe('Advanced Order Flow Analytics & Paper Risk Helpers', () => {
  it('computes VoLO resting liquidity summary and marks L3 metrics DATA UNAVAILABLE', () => {
    const empty = computeVoloSummary(null);
    expect(empty.available).toBe(false);
    expect(empty.dataKind).toBe('RESTING_LIMIT_LIQUIDITY_ONLY');
    expect(empty.singleOrderDataStatus).toBe('DATA UNAVAILABLE');
    expect(empty.avgOrderSizeStatus).toBe('DATA UNAVAILABLE');

    const book = makeOrderBook(
      [
        { price: 100, size: 10 },
        { price: 99, size: 30 },
      ],
      [{ price: 101, size: 10 }]
    );
    const summary = computeVoloSummary(book);
    expect(summary.available).toBe(true);
    expect(summary.totalBidNotionalUsd).toBe(3970);
    expect(summary.totalAskNotionalUsd).toBe(1010);
    expect(summary.avgBidLevelSize).toBe(20);
    expect(summary.avgAskLevelSize).toBe(10);
    expect(summary.dominantSide).toBe('BID_DOMINANT');
    expect(summary.topWallPrice).toBe(99);
    expect(summary.topWallSide).toBe('BID');
    expect(summary.singleOrderDataStatus).toBe('DATA UNAVAILABLE');
    expect(summary.avgOrderSizeStatus).toBe('DATA UNAVAILABLE');
  });

  it('computes bar extremes and detects volume spikes', () => {
    const candles = [
      makeCandle(0, 100, 102, 99, 101, 100, 60, 40),
      makeCandle(1, 101, 103, 100, 100, 100, 30, 70),
      makeCandle(2, 100, 104, 99, 103, 350, 220, 130),
    ];
    const ex = computeBarExtremes(candles);
    expect(ex.maxBarVolume).toBe(350);
    expect(ex.maxPositiveDelta).toBe(90);
    expect(ex.maxNegativeDelta).toBe(-40);
    expect(ex.maxAbsDelta).toBe(90);
    expect(ex.maxClusterPrice).toBe(103);
    expect(ex.isCurrentVolumeSpike).toBe(true);
  });

  it('analyzes local range honestly when order flow is available vs unavailable', () => {
    const realCandles = [
      makeCandle(0, 100, 102, 99, 101, 50, 30, 20, true),
      makeCandle(1, 101, 105, 100, 104, 100, 60, 40, true),
    ];
    const real = analyzeLocalRange(realCandles, realCandles[0].openTimeMs, realCandles[1].closeTimeMs);
    expect(real).not.toBeNull();
    expect(real?.orderFlowAvailable).toBe(true);
    expect(real?.buyVolume).toBe(90);
    expect(real?.sellVolume).toBe(60);
    expect(real?.netDelta).toBe(30);
    expect(real?.priceChangePct).toBeCloseTo(4, 1);

    const noOfCandles = [
      makeCandle(0, 100, 102, 99, 101, 50, 0, 0, false),
      makeCandle(1, 101, 104, 100, 103, 80, 0, 0, false),
    ];
    const noOf = analyzeLocalRange(noOfCandles, noOfCandles[0].openTimeMs, noOfCandles[1].closeTimeMs);
    expect(noOf?.orderFlowAvailable).toBe(false);
    expect(noOf?.netDelta).toBe(0);
    expect(noOf?.totalVolume).toBe(130);
  });

  it('detects buy exhaustion high and skips candles without real order flow', () => {
    const candles = [
      makeCandle(0, 99, 100, 98, 100, 90, 50, 40),
      makeCandle(1, 100, 101, 99, 100, 100, 60, 40),
      makeCandle(2, 100, 102, 99.5, 101, 120, 75, 45),
      makeCandle(3, 101, 103, 100, 102, 140, 90, 50),
      makeCandle(4, 102, 104, 101, 103, 160, 105, 55),
      makeCandle(5, 103, 105, 102, 104, 200, 140, 60),
      makeCandle(6, 104.5, 106, 103, 104, 100, 55, 45),
    ];
    const zones = detectExhaustionZones(candles, 5);
    expect(zones.some((z) => z.side === 'BUY_EXHAUSTION_HIGH')).toBe(true);

    const blind = candles.map((c) => ({ ...c, buySellVolumeAvailable: false }));
    expect(detectExhaustionZones(blind, 5)).toHaveLength(0);
  });

  it('filters big trades by side, minNotionalUsd, and minQty', () => {
    const trades: LargeTradeEvent[] = [
      { id: '1', exchange: 'BINANCE_FUTURES', symbol: 'BTCUSDT', side: 'BUY', price: 100_000, quantity: 2, notionalUsd: 200_000, timestampMs: 1 },
      { id: '2', exchange: 'BINANCE_FUTURES', symbol: 'BTCUSDT', side: 'SELL', price: 100_000, quantity: 0.5, notionalUsd: 50_000, timestampMs: 2 },
      { id: '3', exchange: 'BINANCE_FUTURES', symbol: 'BTCUSDT', side: 'SELL', price: 100_000, quantity: 3, notionalUsd: 300_000, timestampMs: 3 },
    ];
    const allFiltered = filterBigTrades(trades, { side: 'ALL', minNotionalUsd: 100_000, minQty: 1 });
    expect(allFiltered.trades).toHaveLength(2);
    expect(allFiltered.buyNotionalUsd).toBe(200_000);
    expect(allFiltered.sellNotionalUsd).toBe(300_000);
    expect(allFiltered.netNotionalUsd).toBe(-100_000);

    const sellOnly = filterBigTrades(trades, { side: 'SELL', minNotionalUsd: 0, minQty: 2 });
    expect(sellOnly.trades).toHaveLength(1);
    expect(sellOnly.trades[0].id).toBe('3');
  });

  it('computes Wilder ATR series accurately', () => {
    const candles = Array.from({ length: 20 }, (_, i) =>
      makeCandle(i, 100, 104, 96, 100, 50, 25, 25)
    );
    const atr = computeAtrSeries(candles, 14);
    expect(atr[12]).toBeNull();
    expect(atr[13]).toBeCloseTo(8, 5);
    expect(atr[19]).toBeCloseTo(8, 5);
  });

  it('detects bearish oscillator divergences', () => {
    // Two swing highs: index 3 (high=110, osc=80) and index 9 (high=115, osc=65)
    const highs = [100, 102, 105, 110, 106, 102, 101, 105, 109, 115, 108, 103, 101];
    const osc = [40, 45, 55, 80, 58, 42, 38, 46, 54, 65, 50, 40, 35];
    const candles = highs.map((h, i) => makeCandle(i, h - 2, h, h - 4, h - 1, 100, 50, 50));
    const divs = detectOscillatorDivergences(candles, osc, 'RSI', 2);
    expect(divs.some((d) => d.type === 'BEARISH' && d.indicator === 'RSI')).toBe(true);
  });

  it('computes DOM increment/withdrawal diffs, filters, and passive absorption events', () => {
    const prev = makeOrderBook(
      [
        { price: 100, size: 10 },
        { price: 99, size: 10 },
        { price: 98, size: 10 },
      ],
      [{ price: 101, size: 10 }]
    );
    const cur = makeOrderBook(
      [
        { price: 100, size: 50 }, // big increment + replenishment
        { price: 99, size: 5 },   // withdrawal
        { price: 97, size: 8 },   // new level
      ],
      [{ price: 101, size: 10 }]
    );
    const res = computeDomAnalytics(cur, prev, { minIncrementNotionalUsd: 1000 });
    expect(res.totalIncrementNotionalUsd).toBeGreaterThan(4000);
    expect(res.totalWithdrawalNotionalUsd).toBeGreaterThan(1000);
    expect(res.levels.every((l) => l.deltaNotionalUsd >= 1000)).toBe(true);
    expect(res.absorptionEvents.some((e) => e.side === 'BID_ABSORBING_SELLS' && e.price === 100)).toBe(true);
  });

  it('supports riskPct sizing on openPaperTrade and atomic Safe TP/2 partial close + BE move', () => {
    const account = makeBaseAccount();
    const signal = makeValidatedShortSignal(100);
    // stopDistPct = 6%; equity = 10_000; riskPct = 2% => notional = 200 / 0.06 = 3333.33
    const opened = openPaperTrade(account, [], signal, { riskPct: 2, feeBpsPerSide: 4, slippageBpsPerSide: 0 });
    expect(opened.trade.sizeUsd).toBeCloseTo(3333.33, 1);

    const safe = safeTp2PartialClosePaperTrade(
      opened.account,
      [opened.trade],
      opened.trade.id,
      94,
      10,
      4,
      0,
      opened.trade.entryTimeMs + 3_600_000
    );
    expect(safe.updatedTrade.status).toBe('OPEN');
    expect(safe.updatedTrade.sizeUsd).toBeCloseTo(opened.trade.sizeUsd / 2, 1);
    expect(safe.updatedTrade.breakevenActivated).toBe(true);
    expect(safe.updatedTrade.stopLoss).toBeLessThanOrEqual(opened.trade.entryPrice);
    expect(safe.updatedTrade.partialCloses).toHaveLength(1);
    expect(safe.updatedTrade.partialCloses?.[0].closePct).toBe(50);
  });
});
