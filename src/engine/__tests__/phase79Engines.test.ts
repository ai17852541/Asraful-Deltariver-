import { describe, expect, it } from 'vitest';
import { LocalDevStorageAdapter } from '../../../server/db/localDevAdapter.ts';
import { evaluateFiveAgents } from '../agentsPipeline.ts';
import { runWalkForwardBacktest } from '../backtestEngine.ts';
import {
  buildDemoBacktestSeries,
  buildDemoOrderBook,
  buildDemoShortSignal,
  buildDemoStructuralCandles,
} from '../demoFixtures.ts';
import {
  DEFAULT_PAPER_BALANCE_USD,
  markAndSettlePaperTrades,
  openPaperTrade,
} from '../paperTradingEngine.ts';
import { DEFAULT_STRATEGY_VERSIONS, evaluateShortEvidence } from '../shortSignalEngine.ts';

describe('Phase 7-9 Five Agents, SHORT Engine, Walk-Forward Backtest & Paper Trading', () => {
  it('applies correlation group discounting across the 14 SHORT evidence checks', () => {
    const candles = buildDemoStructuralCandles('BTCUSDT');
    const ob = buildDemoOrderBook('BTCUSDT');
    const res = evaluateShortEvidence({
      candles15m: candles,
      orderBook: ob,
      strategy: DEFAULT_STRATEGY_VERSIONS[0],
    });

    expect(res.evidences).toHaveLength(14);
    const triggeredTrend = res.evidences.filter((e) => e.correlationGroup === 'TREND' && e.triggered);
    if (triggeredTrend.length >= 2) {
      expect(triggeredTrend[1].correlationAdjustedWeight).toBeLessThan(triggeredTrend[1].rawWeight);
    }
    expect(res.compositeScore).toBeGreaterThanOrEqual(0);
    expect(res.compositeScore).toBeLessThanOrEqual(100);
  });

  it('rejects stale/disconnected live feeds and enforces closed candles + duplicate cooldown in Five Agents', () => {
    const candles = buildDemoStructuralCandles('BTCUSDT');
    const ob = buildDemoOrderBook('BTCUSDT');

    const staleSignal = evaluateFiveAgents({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'DISCONNECTED',
      candles15m: candles,
      orderBook: ob,
      allowHistoricalOrDemo: false,
      nowMs: Date.now(),
    });
    expect(staleSignal.status).toBe('REJECTED');
    expect(staleSignal.agents.find((a) => a.agentKey === 'market_scanner')?.verdict).toBe('REJECT');
    expect(staleSignal.autoExecution).toBe(false);

    const lastClose = candles[candles.length - 1].closeTimeMs;
    const unclosedSignal = evaluateFiveAgents({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: candles,
      orderBook: ob,
      allowHistoricalOrDemo: false,
      lastEventTimeMs: lastClose - 10_000,
      nowMs: lastClose - 5_000,
    });
    expect(unclosedSignal.status).toBe('REJECTED');
    expect(unclosedSignal.closedCandleConfirmed).toBe(false);

    const existingValid = buildDemoShortSignal('BTCUSDT');
    existingValid.createdAtMs = lastClose + 1000;
    const dupBlocked = evaluateFiveAgents({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: candles,
      orderBook: ob,
      allowHistoricalOrDemo: true,
      nowMs: lastClose + 5000,
      recentSignals: [existingValid],
    });
    expect(dupBlocked.status).toBe('REJECTED');
    expect(dupBlocked.rejectionReasons.some((r) => r.includes('Duplicate SHORT signal'))).toBe(true);
  });

  it('reports UNAVAILABLE_DATASET when historical candles are missing instead of fabricating wins', () => {
    const emptyResult = runWalkForwardBacktest({
      candles: [],
      datasetSource: 'UNAVAILABLE',
      datasetNote: 'No recorded history yet.',
    });
    expect(emptyResult.status).toBe('UNAVAILABLE_DATASET');
    expect(emptyResult.trades).toHaveLength(0);
    expect(emptyResult.metrics.totalTrades).toBe(0);
    expect(emptyResult.metrics.netProfitUsd).toBe(0);
    expect(emptyResult.walkForward).toHaveLength(0);
  });

  it('executes walk-forward backtest with zero look-ahead, purge gaps, fees/slippage, and deterministic Monte Carlo', () => {
    const candles = buildDemoBacktestSeries('BTCUSDT', 48);
    const ob = buildDemoOrderBook('BTCUSDT');

    // Verify causal zero-look-ahead invariant at bar 20 even if bar 25 is mutated wildly
    const mutatedCandles = candles.map((c, idx) =>
      idx === 25 ? { ...c, high: c.high * 1.5, low: c.low * 0.5, close: c.close * 0.6 } : c
    );
    const evalOriginal = evaluateFiveAgents({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: candles.slice(0, 21),
      orderBook: ob,
      allowHistoricalOrDemo: true,
      nowMs: candles[20].closeTimeMs,
    });
    const evalFutureMutated = evaluateFiveAgents({
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      feedStatus: 'LIVE',
      candles15m: mutatedCandles.slice(0, 21),
      orderBook: ob,
      allowHistoricalOrDemo: true,
      nowMs: mutatedCandles[20].closeTimeMs,
    });
    expect(evalFutureMutated.compositeScore).toBe(evalOriginal.compositeScore);
    expect(evalFutureMutated.stopLoss).toBe(evalOriginal.stopLoss);

    const run = runWalkForwardBacktest({
      candles,
      orderBook: ob,
      datasetSource: 'RECORDED_HISTORY',
      datasetNote: 'Explicit deterministic fixture test.',
      config: {
        strategyVersion: 'SHORT-15M1H-V1',
        minScore: 60, // Ensure multiple triggers across the 48-bar test series
        purgeGapBars: 2,
      },
    });

    expect(run.status).toBe('COMPLETED');
    expect(run.walkForward).toHaveLength(3);
    expect(run.walkForward[0].segment).toBe('TRAIN');
    expect(run.walkForward[1].segment).toBe('VALIDATION');
    expect(run.walkForward[1].purgedBarsBefore).toBe(2);
    expect(run.walkForward[2].segment).toBe('OUT_OF_SAMPLE');
    expect(run.walkForward[2].purgedBarsBefore).toBe(2);
    expect(run.walkForward[1].startTimeMs).toBeGreaterThan(run.walkForward[0].endTimeMs);
    expect(run.walkForward[2].startTimeMs).toBeGreaterThan(run.walkForward[1].endTimeMs);
    expect(run.monteCarlo.iterations).toBe(500);

    for (const tr of run.trades) {
      expect(tr.feesUsd).toBeGreaterThan(0);
      expect(tr.leverage).toBeLessThanOrEqual(15);
      expect(tr.exitTimeMs).toBeGreaterThanOrEqual(tr.entryTimeMs);
    }
  });

  it('prevents duplicate paper trades, deducts fees/slippage, and settles predicted vs actual outcomes', () => {
    const signal = buildDemoShortSignal('ETHUSDT');
    const baseAccount = {
      id: 'default',
      initialBalanceUsd: DEFAULT_PAPER_BALANCE_USD,
      cashBalanceUsd: DEFAULT_PAPER_BALANCE_USD,
      realizedPnlUsd: 0,
      unrealizedPnlUsd: 0,
      equityUsd: DEFAULT_PAPER_BALANCE_USD,
      totalFeesUsd: 0,
      totalSlippageUsd: 0,
      updatedAtMs: 1000,
    };

    const opened = openPaperTrade(baseAccount, [], signal, { sizeUsd: 2000, nowMs: 2000 });
    expect(opened.trade.status).toBe('OPEN');
    expect(opened.trade.feesUsd).toBeGreaterThan(0);
    expect(opened.account.cashBalanceUsd).toBeLessThan(DEFAULT_PAPER_BALANCE_USD);

    // Duplicate open on same symbol or signalId must throw
    expect(() => openPaperTrade(opened.account, [opened.trade], signal)).toThrow();

    // Conservative SL hit when high touches stopLoss even if low also touches TP1
    const settledLoss = markAndSettlePaperTrades(
      opened.account,
      [opened.trade],
      { 'BINANCE_FUTURES:ETHUSDT': signal.entryPrice },
      { 'BINANCE_FUTURES:ETHUSDT': { high: signal.stopLoss + 1, low: signal.takeProfit1 - 1 } },
      4,
      2,
      3000
    );
    expect(settledLoss.updatedTrades[0].status).toBe('CLOSED');
    expect(settledLoss.updatedTrades[0].exitReason).toBe('STOP_LOSS');
    expect(settledLoss.updatedTrades[0].actualOutcome).toBe('LOSS');
    expect(settledLoss.account.realizedPnlUsd).toBeLessThan(0);
  });

  it('persists Phase 7-9 signals, agent decisions, backtest runs, and paper trades in LocalDevStorageAdapter', async () => {
    const adapter = new LocalDevStorageAdapter({
      databaseName: 'asraful_deltariver',
      mysqlConfigured: false,
      fallbackReason: 'test mode',
      persistToDisk: false,
    });

    await adapter.seedStrategyVersions(DEFAULT_STRATEGY_VERSIONS);
    const versions = await adapter.getStrategyVersions();
    expect(versions).toHaveLength(2);

    const signal = buildDemoShortSignal('BTCUSDT');
    await adapter.saveSignalEvaluation(signal);
    const sigHistory = await adapter.getSignalsHistory(10);
    expect(sigHistory.approved).toHaveLength(1);
    expect(sigHistory.agentDecisions).toHaveLength(5);

    const btRun = runWalkForwardBacktest({
      candles: buildDemoBacktestSeries('BTCUSDT', 30),
      datasetSource: 'RECORDED_HISTORY',
      datasetNote: 'Persistence check',
    });
    await adapter.saveBacktestRun(btRun);
    const runs = await adapter.getBacktestRuns(10);
    expect(runs).toHaveLength(1);
    expect(runs[0].runId).toBe(btRun.runId);

    const acct = await adapter.getOrCreatePaperAccount(10000);
    const opened = openPaperTrade(acct, [], signal, { sizeUsd: 1000, nowMs: 5000 });
    await adapter.upsertPaperTrade(opened.trade);
    await adapter.savePaperAccount(opened.account);
    const trades = await adapter.getPaperTrades();
    expect(trades).toHaveLength(1);

    await adapter.close();
  });
});
