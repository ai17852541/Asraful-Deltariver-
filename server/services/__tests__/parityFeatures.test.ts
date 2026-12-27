import { describe, expect, it } from 'vitest';
import type { FootprintCandle, OrderBookSnapshot, PaperAccountState, PaperTradeRecord } from '../../../src/types/trading.ts';
import {
  DEFAULT_CUSTOM_INDICATORS,
  evaluateCustomIndicator,
  validateCustomExpression,
} from '../../../src/engine/customIndicatorEngine.ts';
import {
  evaluateAlertRules,
  filterCandleMatchesVolumeRule,
  type CustomAlertRule,
  type VolumeFilterRule,
} from '../../../src/engine/volumeAlertEngine.ts';
import {
  closePaperTradeManual,
  configureTrailingStop,
  markAndSettlePaperTrades,
  modifyPaperTradeLevels,
  movePaperTradeToBreakeven,
  partialClosePaperTrade,
} from '../../../src/engine/paperTradingEngine.ts';
import { OrderManagementService } from '../orderManagementService.ts';
import { parseEconomicCalendarPayload } from '../economicCalendarService.ts';
import {
  OptionsOiService,
  baseCurrencyFromSymbol,
  computeOptionsAnalytics,
  parseDeribitOptionInstruments,
} from '../optionsOiService.ts';
import { buildDomHeatmapSummary } from '../domReplayService.ts';

function makeCandles(count = 20): FootprintCandle[] {
  const baseMs = 1_735_000_000_000;
  return Array.from({ length: count }, (_, i) => {
    const close = 100 + i;
    const buyVolume = i === count - 1 ? 20 : 60;
    const sellVolume = i === count - 1 ? 80 : 40;
    const delta = buyVolume - sellVolume;
    return {
      symbol: 'BTCUSDT',
      exchange: 'BINANCE_FUTURES',
      timeframe: '15m',
      openTimeMs: baseMs + i * 900_000,
      closeTimeMs: baseMs + (i + 1) * 900_000 - 1,
      open: close - 0.5,
      high: close + 1,
      low: close - 1,
      close,
      volume: buyVolume + sellVolume,
      buyVolume,
      sellVolume,
      delta,
      cvd: delta * (i + 1),
      pocPrice: close,
      pocVolume: 25,
      clusters: [
        {
          price: close,
          bidVolume: sellVolume,
          askVolume: buyVolume,
          buyVolume,
          sellVolume,
          totalVolume: buyVolume + sellVolume,
          delta,
          buyImbalance: buyVolume >= sellVolume * 3,
          sellImbalance: sellVolume >= buyVolume * 3,
        },
      ],
      dataType: 'WS_TRADE_FOOTPRINT',
    };
  });
}

function makeBaseAccount(): PaperAccountState {
  return {
    id: 'PAPER-TEST-ACC',
    initialBalanceUsd: 10_000,
    cashBalanceUsd: 10_000,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    equityUsd: 10_000,
    totalFeesUsd: 0,
    totalSlippageUsd: 0,
    updatedAtMs: 1_000,
  };
}

function makeOpenShortTrade(): PaperTradeRecord {
  return {
    id: 'PTR-TEST-1',
    signalId: 'SIG-TEST-1',
    strategyVersion: 'SHORT-15M1H-V1',
    symbol: 'BTCUSDT',
    exchange: 'BINANCE_FUTURES',
    direction: 'SHORT',
    status: 'OPEN',
    entryTimeMs: 1_000,
    exitTimeMs: null,
    entryPrice: 100,
    markPrice: 95,
    exitPrice: null,
    stopLoss: 103,
    takeProfit1: 88,
    takeProfit2: 85,
    takeProfit3: 82,
    sizeUsd: 1_000,
    leverage: 2,
    feesUsd: 0.4,
    slippageUsd: 0.2,
    unrealizedPnlUsd: 50,
    realizedPnlUsd: 0,
    predictedProbPct: 84,
    actualOutcome: 'PENDING',
    exitReason: null,
  };
}

describe('DeltaRiver parity — custom indicator safe AST engine', () => {
  it('evaluates arithmetic, delta ratio, sma, ema, and rsi without eval', () => {
    const candles = makeCandles(20);
    const sma = evaluateCustomIndicator('sma(close, 5)', candles);
    expect(sma.ok).toBe(true);
    expect(sma.latestValue).toBeCloseTo(117, 4); // avg of 115..119

    const ema = evaluateCustomIndicator('ema(close, 5)', candles);
    expect(ema.ok).toBe(true);
    expect(ema.latestValue).not.toBeNull();

    const rsi = evaluateCustomIndicator('rsi(close, 14)', candles);
    expect(rsi.ok).toBe(true);
    expect(rsi.latestValue).toBe(100); // strictly rising series

    const ratio = evaluateCustomIndicator('(delta / max(volume, 1)) * 100', candles);
    expect(ratio.ok).toBe(true);
    expect(ratio.latestValue).toBeCloseTo(-60, 4);
  });

  it('handles division by zero cleanly as null without crashing', () => {
    const candles = makeCandles(5);
    const res = evaluateCustomIndicator('close / 0', candles);
    expect(res.ok).toBe(true);
    expect(res.latestValue).toBeNull();
  });

  it('rejects unknown identifiers and code-injection attempts', () => {
    expect(validateCustomExpression('process.exit(1)').valid).toBe(false);
    expect(validateCustomExpression('alert(1)').valid).toBe(false);
    expect(validateCustomExpression('eval("close")').valid).toBe(false);
    expect(validateCustomExpression('constructor(close)').valid).toBe(false);
    expect(validateCustomExpression('').valid).toBe(false);
    expect(validateCustomExpression('close + ').valid).toBe(false);
  });
});

describe('DeltaRiver parity — volume filters & custom alert rules', () => {
  it('matches volume filter rules accurately', () => {
    const candles = makeCandles(5);
    const last = candles[candles.length - 1]; // vol=100, buy=20, sell=80, delta=-60 (ratio 4x)
    const matchingRule: VolumeFilterRule = {
      enabled: true,
      minTotalVolume: 80,
      minAbsDelta: 50,
      minImbalanceRatio: 3,
      highlightColor: '#38bdf8',
    };
    const strictRule: VolumeFilterRule = {
      ...matchingRule,
      minImbalanceRatio: 5,
    };
    expect(filterCandleMatchesVolumeRule(last, matchingRule)).toBe(true);
    expect(filterCandleMatchesVolumeRule(last, strictRule)).toBe(false);
    expect(filterCandleMatchesVolumeRule(last, { ...strictRule, enabled: false })).toBe(true);
  });

  it('evaluates CROSS_BELOW and CUSTOM_INDICATOR alert rules', () => {
    const candles = makeCandles(20);
    const rules: CustomAlertRule[] = [
      {
        id: 'R1',
        name: 'Delta Cross Below Zero',
        metric: 'DELTA_RATIO_PCT',
        operator: 'CROSS_BELOW',
        threshold: 0,
        enabled: true,
        soundEnabled: false,
        telegramEnabled: false,
      },
      {
        id: 'R2',
        name: 'Custom Delta Pressure <= -50%',
        metric: 'CUSTOM_INDICATOR',
        operator: 'LTE',
        threshold: -50,
        enabled: true,
        soundEnabled: false,
        telegramEnabled: false,
        customIndicatorId: 'CUST-DELTA-RATIO',
      },
      {
        id: 'R3',
        name: 'Cross Above Impossible',
        metric: 'DELTA_RATIO_PCT',
        operator: 'CROSS_ABOVE',
        threshold: 10,
        enabled: true,
        soundEnabled: false,
        telegramEnabled: false,
      },
    ];
    const alerts = evaluateAlertRules({
      symbol: 'BTCUSDT',
      candles,
      largeTrades: [],
      rules,
      customIndicators: DEFAULT_CUSTOM_INDICATORS,
      nowMs: 123_456,
    });
    expect(alerts.map((a) => a.ruleId)).toEqual(['R1', 'R2']);
  });
});

describe('DeltaRiver parity — BE, trailing stop, modify & partial close', () => {
  it('moves SHORT stop loss to fee-adjusted breakeven', () => {
    const trade = makeOpenShortTrade();
    const updated = movePaperTradeToBreakeven([trade], trade.id, 10);
    expect(updated.breakevenActivated).toBe(true);
    expect(updated.stopLoss).toBeCloseTo(99.9, 4);
  });

  it('ratchets trailing stop strictly downward on lower prices and never widens', () => {
    const trade = makeOpenShortTrade();
    const armed = configureTrailingStop([trade], trade.id, 2);
    expect(armed.trailingStopPct).toBe(2);
    expect(armed.trailingLowWatermark).toBe(95);
    expect(armed.stopLoss).toBeCloseTo(96.9, 4);

    // Price drops lower -> SL tightens
    const downStep = markAndSettlePaperTrades(
      makeBaseAccount(),
      [armed],
      { 'BINANCE_FUTURES:BTCUSDT': 92 },
      { 'BINANCE_FUTURES:BTCUSDT': { high: 93, low: 92 } }
    );
    const tightened = downStep.updatedTrades[0];
    expect(tightened.status).toBe('OPEN');
    expect(tightened.trailingLowWatermark).toBe(92);
    expect(tightened.stopLoss).toBeCloseTo(93.84, 4);

    // Price bounces slightly (still below SL) -> SL stays at 93.84
    const bounceStep = markAndSettlePaperTrades(
      downStep.account,
      [tightened],
      { 'BINANCE_FUTURES:BTCUSDT': 93.5 },
      { 'BINANCE_FUTURES:BTCUSDT': { high: 93.5, low: 93 } }
    );
    expect(bounceStep.updatedTrades[0].stopLoss).toBeCloseTo(93.84, 4);

    // Price hits trailing stop -> closes as TRAILING_STOP
    const stopStep = markAndSettlePaperTrades(
      bounceStep.account,
      bounceStep.updatedTrades,
      { 'BINANCE_FUTURES:BTCUSDT': 94 },
      { 'BINANCE_FUTURES:BTCUSDT': { high: 94.2, low: 93.5 } }
    );
    expect(stopStep.updatedTrades[0].status).toBe('CLOSED');
    expect(stopStep.updatedTrades[0].exitReason).toBe('TRAILING_STOP');
  });

  it('modifies SL/TP levels and accounts for partial close + final close PnL', () => {
    const trade = makeOpenShortTrade();
    const modified = modifyPaperTradeLevels([trade], trade.id, {
      stopLoss: 102,
      takeProfit1: 86,
    });
    expect(modified.stopLoss).toBe(102);
    expect(modified.takeProfit1).toBe(86);

    const partial = partialClosePaperTrade(makeBaseAccount(), [modified], modified.id, 50, 90, 4, 2, 2_000);
    expect(partial.updatedTrade.status).toBe('OPEN');
    expect(partial.updatedTrade.sizeUsd).toBe(500);
    expect(partial.updatedTrade.originalSizeUsd).toBe(1_000);
    expect(partial.updatedTrade.partialCloses?.length).toBe(1);
    expect(partial.updatedTrade.realizedPnlUsd).toBeGreaterThan(49);
    // Account immediately reflects partial realized PnL + remaining unrealized PnL
    expect(partial.account.realizedPnlUsd).toBeCloseTo(partial.updatedTrade.realizedPnlUsd, 2);
    expect(partial.account.unrealizedPnlUsd).toBeCloseTo(50, 2);

    // Final close preserves cumulative realized PnL across both legs
    const finalRes = closePaperTradeManual(
      partial.account,
      [partial.updatedTrade],
      modified.id,
      90,
      4,
      2,
      3_000
    );
    expect(finalRes.closedTrade.status).toBe('CLOSED');
    expect(finalRes.closedTrade.realizedPnlUsd).toBeCloseTo(
      partial.updatedTrade.realizedPnlUsd * 2,
      1
    );
  });
});

describe('DeltaRiver parity — paper-only order management & OCO', () => {
  it('enforces paper-only mode and handles LIMIT, STOP, STOP_LIMIT, OCO and cancel', () => {
    const svc = new OrderManagementService(false);
    const limitShort = svc.createOrder({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      side: 'SHORT',
      orderType: 'LIMIT',
      sizeUsd: 500,
      leverage: 2,
      triggerPrice: 105,
      ocoGroupId: 'OCO-1',
    });
    const stopShort = svc.createOrder({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      side: 'SHORT',
      orderType: 'STOP',
      sizeUsd: 500,
      leverage: 2,
      triggerPrice: 95,
      ocoGroupId: 'OCO-1',
    });
    const stopLimit = svc.createOrder({
      exchange: 'BINANCE_FUTURES',
      symbol: 'ETHUSDT',
      side: 'SHORT',
      orderType: 'STOP_LIMIT',
      sizeUsd: 300,
      leverage: 2,
      triggerPrice: 3000,
      limitPrice: 2990,
    });
    const cancellable = svc.createOrder({
      exchange: 'BYBIT_PERP',
      symbol: 'SOLUSDT',
      side: 'SHORT',
      orderType: 'LIMIT',
      sizeUsd: 200,
      leverage: 2,
      triggerPrice: 250,
    });

    expect(limitShort.mode).toBe('PAPER_SIMULATION');
    expect(limitShort.liveAutoExecution).toBe(false);

    // Cancel check
    const cancelled = svc.cancelOrder(cancellable.id);
    expect(cancelled?.status).toBe('CANCELLED');

    // Limit SHORT triggers at >= 105 and cancels OCO sibling; ETH stop-limit triggers in [2990..3000]
    const filled = svc.evaluateTriggers({
      'BINANCE_FUTURES:BTCUSDT': 106,
      'BINANCE_FUTURES:ETHUSDT': 2995,
    });
    expect(filled.map((o) => o.id).sort()).toEqual([limitShort.id, stopLimit.id].sort());
    const afterStop = svc.listOrders().find((o) => o.id === stopShort.id);
    expect(afterStop?.status).toBe('OCO_CANCELLED');
  });

  it('rejects STOP_LIMIT without limitPrice', () => {
    const svc = new OrderManagementService(false);
    expect(() =>
      svc.createOrder({
        exchange: 'BINANCE_FUTURES',
        symbol: 'BTCUSDT',
        side: 'SHORT',
        orderType: 'STOP_LIMIT',
        sizeUsd: 100,
        leverage: 2,
        triggerPrice: 100,
      })
    ).toThrow(/limitPrice/);
  });
});

describe('DeltaRiver parity — economic calendar, options OI & DOM replay', () => {
  it('parses and sorts economic calendar events with BDT labels', () => {
    const events = parseEconomicCalendarPayload([
      { title: 'FOMC Statement', country: 'USD', date: '2026-12-30T19:00:00Z', impact: 'High', forecast: '4.25%', previous: '4.50%' },
      { title: 'Invalid Event', country: '', date: 'bad-date', impact: 'Low' },
      { title: 'CPI YoY', country: 'eur', date: '2026-12-29T10:00:00Z', impact: 'Medium', forecast: '2.1%', previous: '2.2%' },
    ]);
    expect(events.length).toBe(2);
    expect(events[0].title).toBe('CPI YoY');
    expect(events[0].country).toBe('EUR');
    expect(events[0].impact).toBe('MEDIUM');
    expect(events[1].impact).toBe('HIGH');
    expect(events[1].bdtLabel).toContain('BDT');
  });

  it('computes Deribit options OI, P/C ratio, Max Pain, and walls accurately', async () => {
    expect(baseCurrencyFromSymbol('1000PEPEUSDT')).toBe('PEPE');
    expect(baseCurrencyFromSymbol('BTCUSDT')).toBe('BTC');

    const instruments = parseDeribitOptionInstruments({
      result: [
        { instrument_name: 'BTC-27DEC26-90000-P', open_interest: 400, underlying_price: 95000 },
        { instrument_name: 'BTC-27DEC26-95000-C', open_interest: 200, underlying_price: 95000 },
        { instrument_name: 'BTC-27DEC26-95000-P', open_interest: 200, underlying_price: 95000 },
        { instrument_name: 'BTC-27DEC26-100000-C', open_interest: 600, underlying_price: 95000 },
      ],
    });
    expect(instruments.length).toBe(4);
    const analytics = computeOptionsAnalytics(instruments);
    expect(analytics.totalCallOi).toBe(800);
    expect(analytics.totalPutOi).toBe(600);
    expect(analytics.putCallRatio).toBeCloseTo(0.75, 3);
    expect(analytics.topCallWalls[0].strike).toBe(100000);
    expect(analytics.topPutWalls[0].strike).toBe(90000);
    expect(analytics.maxPainStrike).toBe(95000);

    // Unsupported asset returns honest DATA_UNAVAILABLE
    const svc = new OptionsOiService();
    const res = await svc.getOptionsLevels({ symbol: 'DOGEUSDT' });
    expect(res.status).toBe('DATA_UNAVAILABLE');
    expect(res.error).toContain('DATA UNAVAILABLE');
  });

  it('summarizes historical DOM replay frames chronologically', () => {
    const empty = buildDomHeatmapSummary('BINANCE_FUTURES', 'BTCUSDT', []);
    expect(empty.totalFrames).toBe(0);
    expect(empty.minPrice).toBeNull();

    const snaps: OrderBookSnapshot[] = [
      {
        exchange: 'BINANCE_FUTURES',
        symbol: 'BTCUSDT',
        timestampMs: 2_000,
        bestBid: 99,
        bestAsk: 101,
        spreadBps: 200,
        orderBookImbalance: 0.1,
        bidDepthNotionalUsd: 990,
        askDepthNotionalUsd: 505,
        top3BidConcentrationPct: 100,
        top3AskConcentrationPct: 100,
        bids: [{ price: 99, size: 10, notionalUsd: 990, liquidityIntensity: 0.9 }],
        asks: [{ price: 101, size: 5, notionalUsd: 505, liquidityIntensity: 0.5 }],
      },
      {
        exchange: 'BINANCE_FUTURES',
        symbol: 'BTCUSDT',
        timestampMs: 1_000,
        bestBid: 99.5,
        bestAsk: 100.5,
        spreadBps: 100,
        orderBookImbalance: -0.05,
        bidDepthNotionalUsd: 398,
        askDepthNotionalUsd: 1206,
        top3BidConcentrationPct: 100,
        top3AskConcentrationPct: 100,
        bids: [{ price: 99.5, size: 4, notionalUsd: 398, liquidityIntensity: 0.4 }],
        asks: [{ price: 100.5, size: 12, notionalUsd: 1206, liquidityIntensity: 1.0 }],
      },
    ];
    const summary = buildDomHeatmapSummary('BINANCE_FUTURES', 'BTCUSDT', snaps);
    expect(summary.totalFrames).toBe(2);
    expect(summary.earliestMs).toBe(1_000);
    expect(summary.latestMs).toBe(2_000);
    expect(summary.minSpreadBps).toBe(100);
    expect(summary.maxSpreadBps).toBe(200);
    expect(summary.peakBidNotionalUsd).toBe(990);
    expect(summary.peakAskNotionalUsd).toBe(1206);
  });
});
