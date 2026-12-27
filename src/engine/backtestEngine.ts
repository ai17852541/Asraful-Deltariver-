import type {
  BacktestConfig,
  BacktestPerformanceMetrics,
  BacktestRunResult,
  BacktestTradeRecord,
  EquityCurvePoint,
  FootprintCandle,
  OrderBookSnapshot,
  StrategyVersionSpec,
  WalkForwardWindowResult,
} from '../types/trading.ts';
import { evaluateFiveAgents } from './agentsPipeline.ts';
import { DEFAULT_STRATEGY_VERSIONS } from './shortSignalEngine.ts';

export const DEFAULT_BACKTEST_CONFIG: BacktestConfig = {
  strategyVersion: 'SHORT-15M1H-V1',
  exchange: 'BINANCE_FUTURES',
  symbol: 'BTCUSDT',
  timeframe: '15m',
  initialCapitalUsd: 10_000,
  riskPerTradePct: 1.5,
  minScore: 80,
  maxLeverage: 15,
  minRiskReward: 2.0,
  feeBpsPerSide: 4,
  slippageBpsPerSide: 2,
  fundingRateBps8h: 1,
  trainRatio: 0.5,
  validationRatio: 0.25,
  purgeGapBars: 2,
  monteCarloIterations: 500,
};

export function emptyPerformanceMetrics(): BacktestPerformanceMetrics {
  return {
    totalTrades: 0,
    winningTrades: 0,
    losingTrades: 0,
    breakevenTrades: 0,
    winRatePct: 0,
    netProfitUsd: 0,
    grossProfitUsd: 0,
    grossLossUsd: 0,
    profitFactor: 0,
    expectancyR: 0,
    maxDrawdownPct: 0,
    sharpeRatio: 0,
    sortinoRatio: 0,
    avgMaePct: 0,
    avgMfePct: 0,
    avgHoldingMinutes: 0,
    maxConsecutiveLosses: 0,
    totalFeesUsd: 0,
    totalSlippageUsd: 0,
    totalFundingUsd: 0,
  };
}

export function computePerformanceMetrics(
  trades: BacktestTradeRecord[],
  initialCapitalUsd: number
): BacktestPerformanceMetrics {
  if (trades.length === 0) return emptyPerformanceMetrics();

  let winningTrades = 0;
  let losingTrades = 0;
  let breakevenTrades = 0;
  let grossProfitUsd = 0;
  let grossLossUsd = 0;
  let netProfitUsd = 0;
  let totalFeesUsd = 0;
  let totalSlippageUsd = 0;
  let totalFundingUsd = 0;
  let sumR = 0;
  let sumMae = 0;
  let sumMfe = 0;
  let sumHolding = 0;
  let curConsecLosses = 0;
  let maxConsecutiveLosses = 0;

  let equity = initialCapitalUsd;
  let peakEquity = initialCapitalUsd;
  let maxDrawdownPct = 0;
  const returns: number[] = [];

  for (const t of trades) {
    const prevEq = Math.max(1, equity);
    returns.push(t.netPnlUsd / prevEq);
    equity += t.netPnlUsd;
    if (equity > peakEquity) peakEquity = equity;
    const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (ddPct > maxDrawdownPct) maxDrawdownPct = ddPct;

    if (t.netPnlUsd > 0.01) {
      winningTrades += 1;
      grossProfitUsd += t.netPnlUsd;
      curConsecLosses = 0;
    } else if (t.netPnlUsd < -0.01) {
      losingTrades += 1;
      grossLossUsd += Math.abs(t.netPnlUsd);
      curConsecLosses += 1;
      if (curConsecLosses > maxConsecutiveLosses) {
        maxConsecutiveLosses = curConsecLosses;
      }
    } else {
      breakevenTrades += 1;
      curConsecLosses = 0;
    }

    netProfitUsd += t.netPnlUsd;
    totalFeesUsd += t.feesUsd;
    totalSlippageUsd += t.slippageUsd;
    totalFundingUsd += t.fundingUsd;
    sumR += t.rMultiple;
    sumMae += t.maePct;
    sumMfe += t.mfePct;
    sumHolding += t.holdingMinutes;
  }

  const n = trades.length;
  const meanRet = returns.reduce((a, b) => a + b, 0) / n;
  const variance =
    n > 1 ? returns.reduce((s, r) => s + Math.pow(r - meanRet, 2), 0) / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);
  const downsideSq =
    returns.reduce((s, r) => s + (r < 0 ? Math.pow(r, 2) : 0), 0) / Math.max(1, n);
  const downsideDev = Math.sqrt(downsideSq);

  const sharpeRatio = stdDev > 0 ? Number(((meanRet / stdDev) * Math.sqrt(n)).toFixed(2)) : 0;
  const sortinoRatio =
    downsideDev > 0 ? Number(((meanRet / downsideDev) * Math.sqrt(n)).toFixed(2)) : sharpeRatio;
  const profitFactor =
    grossLossUsd > 0 ? Number((grossProfitUsd / grossLossUsd).toFixed(2)) : grossProfitUsd > 0 ? 99 : 0;

  return {
    totalTrades: n,
    winningTrades,
    losingTrades,
    breakevenTrades,
    winRatePct: Number(((winningTrades / n) * 100).toFixed(1)),
    netProfitUsd: Number(netProfitUsd.toFixed(2)),
    grossProfitUsd: Number(grossProfitUsd.toFixed(2)),
    grossLossUsd: Number(grossLossUsd.toFixed(2)),
    profitFactor,
    expectancyR: Number((sumR / n).toFixed(2)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    sharpeRatio,
    sortinoRatio,
    avgMaePct: Number((sumMae / n).toFixed(2)),
    avgMfePct: Number((sumMfe / n).toFixed(2)),
    avgHoldingMinutes: Number((sumHolding / n).toFixed(1)),
    maxConsecutiveLosses,
    totalFeesUsd: Number(totalFeesUsd.toFixed(2)),
    totalSlippageUsd: Number(totalSlippageUsd.toFixed(2)),
    totalFundingUsd: Number(totalFundingUsd.toFixed(2)),
  };
}

function runSeededMonteCarlo(
  trades: BacktestTradeRecord[],
  initialCapitalUsd: number,
  iterations: number
): BacktestRunResult['monteCarlo'] {
  if (trades.length === 0 || iterations <= 0) {
    return {
      iterations: Math.max(0, iterations),
      medianReturnPct: 0,
      p5DrawdownPct: 0,
      p95ReturnPct: 0,
      ruinProbabilityPct: 0,
    };
  }

  const rets = trades.map((t) => t.netPnlUsd / Math.max(1, initialCapitalUsd));
  let seed = 42_1337;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const finalReturns: number[] = [];
  const maxDrawdowns: number[] = [];
  let ruinCount = 0;

  for (let it = 0; it < iterations; it++) {
    let eq = 1.0;
    let peak = 1.0;
    let maxDd = 0;
    for (let j = 0; j < rets.length; j++) {
      const idx = Math.floor(nextRand() * rets.length);
      eq = eq * (1 + rets[idx]);
      if (eq > peak) peak = eq;
      const dd = peak > 0 ? (peak - eq) / peak : 0;
      if (dd > maxDd) maxDd = dd;
      if (eq <= 0.5) {
        ruinCount += 1;
        break;
      }
    }
    finalReturns.push((eq - 1) * 100);
    maxDrawdowns.push(maxDd * 100);
  }

  finalReturns.sort((a, b) => a - b);
  maxDrawdowns.sort((a, b) => a - b);

  return {
    iterations,
    medianReturnPct: Number(finalReturns[Math.floor(finalReturns.length * 0.5)].toFixed(2)),
    p5DrawdownPct: Number(maxDrawdowns[Math.min(maxDrawdowns.length - 1, Math.floor(maxDrawdowns.length * 0.95))].toFixed(2)),
    p95ReturnPct: Number(finalReturns[Math.min(finalReturns.length - 1, Math.floor(finalReturns.length * 0.95))].toFixed(2)),
    ruinProbabilityPct: Number(((ruinCount / iterations) * 100).toFixed(2)),
  };
}

export interface RunBacktestInput {
  candles: FootprintCandle[];
  candles1h?: FootprintCandle[];
  orderBook?: OrderBookSnapshot | null;
  config?: Partial<BacktestConfig>;
  strategy?: StrategyVersionSpec;
  datasetSource: 'RECORDED_HISTORY' | 'UNAVAILABLE';
  datasetNote: string;
}

export function runWalkForwardBacktest(input: RunBacktestInput): BacktestRunResult {
  const config: BacktestConfig = {
    ...DEFAULT_BACKTEST_CONFIG,
    ...input.config,
  };
  const baseStrategy =
    input.strategy ??
    DEFAULT_STRATEGY_VERSIONS.find((s) => s.version === config.strategyVersion) ??
    DEFAULT_STRATEGY_VERSIONS[0];

  const strategy: StrategyVersionSpec = {
    ...baseStrategy,
    minScore: config.minScore,
    minRiskReward: config.minRiskReward,
    maxLeverage: Math.min(15, config.maxLeverage),
  };

  const candles = [...input.candles].sort((a, b) => a.openTimeMs - b.openTimeMs);
  const candles1hAll = [...(input.candles1h ?? [])].sort((a, b) => a.openTimeMs - b.openTimeMs);
  const runId = `BT-${strategy.version}-${config.symbol}-${Date.now()}`;
  const createdAtMs = Date.now();

  if (candles.length < 18) {
    return {
      runId,
      strategyVersion: strategy.version,
      datasetSource: 'UNAVAILABLE',
      datasetNote:
        input.datasetNote ||
        `Unavailable dataset: ${candles.length} candles recorded (minimum 18 chronological candles required for Train / Purge / Validation / Out-of-Sample walk-forward split).`,
      status: 'UNAVAILABLE_DATASET',
      candleCount: candles.length,
      config,
      metrics: emptyPerformanceMetrics(),
      outOfSampleMetrics: emptyPerformanceMetrics(),
      trades: [],
      equityCurve: [],
      walkForward: [],
      monteCarlo: runSeededMonteCarlo([], config.initialCapitalUsd, config.monteCarloIterations),
      createdAtMs,
    };
  }

  const purge = Math.max(1, Math.floor(config.purgeGapBars));
  const trainEnd = Math.max(7, Math.floor(candles.length * config.trainRatio));
  const valStart = Math.min(candles.length - 1, trainEnd + purge);
  const valEnd = Math.max(
    valStart + 1,
    Math.min(candles.length - purge - 2, valStart + Math.floor(candles.length * config.validationRatio))
  );
  const oosStart = Math.min(candles.length - 1, valEnd + purge);

  const segments: Array<{
    windowIndex: number;
    segment: 'TRAIN' | 'VALIDATION' | 'OUT_OF_SAMPLE';
    startIdx: number;
    endIdx: number;
    purgedBarsBefore: number;
  }> = [
    { windowIndex: 1, segment: 'TRAIN', startIdx: 0, endIdx: trainEnd, purgedBarsBefore: 0 },
    { windowIndex: 2, segment: 'VALIDATION', startIdx: valStart, endIdx: valEnd, purgedBarsBefore: purge },
    { windowIndex: 3, segment: 'OUT_OF_SAMPLE', startIdx: oosStart, endIdx: candles.length, purgedBarsBefore: purge },
  ];

  const allTrades: BacktestTradeRecord[] = [];
  const equityCurve: EquityCurvePoint[] = [
    {
      timestampMs: candles[0].openTimeMs,
      equityUsd: Number(config.initialCapitalUsd.toFixed(2)),
      drawdownPct: 0,
      segment: 'TRAIN',
    },
  ];
  const walkForward: WalkForwardWindowResult[] = [];

  let equity = config.initialCapitalUsd;
  let peakEquity = config.initialCapitalUsd;
  let recentSignals: ReturnType<typeof evaluateFiveAgents>[] = [];

  for (const seg of segments) {
    const segCandles = candles.slice(seg.startIdx, seg.endIdx);
    const segTrades: BacktestTradeRecord[] = [];
    const segStartEquity = equity;

    if (segCandles.length >= 8) {
      let i = 5;
      while (i < segCandles.length - 1) {
        // Strictly causal prefix slice up to closed bar i (zero future candle leakage)
        const prefixCandles = segCandles.slice(0, i + 1);
        const currentBar = segCandles[i];
        const prefix1h = candles1hAll.filter((c) => c.closeTimeMs <= currentBar.closeTimeMs);

        const candidate = evaluateFiveAgents({
          exchange: config.exchange,
          symbol: config.symbol,
          timeframe: config.timeframe,
          feedStatus: 'LIVE',
          candles15m: prefixCandles,
          candles1h: prefix1h.length >= 4 ? prefix1h : undefined,
          orderBook: input.orderBook ?? null,
          lastEventTimeMs: currentBar.closeTimeMs,
          nowMs: currentBar.closeTimeMs,
          allowHistoricalOrDemo: true,
          recentSignals,
          strategy,
          feeBpsPerSide: config.feeBpsPerSide,
          slippageBpsPerSide: config.slippageBpsPerSide,
        });

        if (candidate.status === 'VALIDATED') {
          recentSignals = [candidate, ...recentSignals].slice(0, 12);
          const entryBar = segCandles[i + 1];
          const nominalEntry = entryBar.open;
          const fillEntry = Number(
            (nominalEntry * (1 - config.slippageBpsPerSide / 10_000)).toFixed(4)
          );

          if (candidate.stopLoss > fillEntry && nominalEntry > 0) {
            const stopDistPct = (candidate.stopLoss - fillEntry) / fillEntry;
            const riskUsd = equity * (config.riskPerTradePct / 100);
            const maxNotionalByLev = equity * candidate.recommendedLeverage;
            const notionalUsd = Math.min(maxNotionalByLev, riskUsd / Math.max(0.0005, stopDistPct));

            let exitIdx = segCandles.length - 1;
            let exitReason: BacktestTradeRecord['exitReason'] = 'END_OF_DATA';
            let nominalExit = segCandles[exitIdx].close;
            let maxHigh = entryBar.high;
            let minLow = entryBar.low;

            for (let k = i + 1; k < segCandles.length; k++) {
              const bar = segCandles[k];
              if (bar.high > maxHigh) maxHigh = bar.high;
              if (bar.low < minLow) minLow = bar.low;

              // Conservative intrabar sequencing: Stop Loss checked BEFORE Take Profit
              if (bar.high >= candidate.stopLoss) {
                exitIdx = k;
                exitReason = 'STOP_LOSS';
                nominalExit = bar.open >= candidate.stopLoss ? bar.open : candidate.stopLoss;
                break;
              }
              if (candidate.takeProfit3 && bar.open <= candidate.takeProfit3) {
                exitIdx = k;
                exitReason = 'TP3';
                nominalExit = bar.open;
                break;
              }
              if (bar.open <= candidate.takeProfit2) {
                exitIdx = k;
                exitReason = 'TP2';
                nominalExit = bar.open;
                break;
              }
              if (bar.low <= candidate.takeProfit1) {
                exitIdx = k;
                exitReason = 'TP1';
                nominalExit = candidate.takeProfit1;
                break;
              }
            }

            const exitBar = segCandles[exitIdx];
            const fillExit = Number(
              (nominalExit * (1 + config.slippageBpsPerSide / 10_000)).toFixed(4)
            );
            const grossPnlUsd = ((nominalEntry - nominalExit) / nominalEntry) * notionalUsd;
            const slippedPnlUsd = ((fillEntry - fillExit) / fillEntry) * notionalUsd;
            const slippageUsd = Math.max(0, grossPnlUsd - slippedPnlUsd);
            const feesUsd = (notionalUsd * (config.feeBpsPerSide * 2)) / 10_000;
            const holdingMinutes = Math.max(
              1,
              Math.round((exitBar.closeTimeMs - entryBar.openTimeMs) / 60_000)
            );
            const fundingUsd =
              (notionalUsd * (config.fundingRateBps8h / 10_000) * (holdingMinutes / 60)) / 8;
            const netPnlUsd = grossPnlUsd - feesUsd - slippageUsd - fundingUsd;
            const actualRiskUsd = stopDistPct * notionalUsd;
            const rMultiple = actualRiskUsd > 0 ? netPnlUsd / actualRiskUsd : 0;

            const maePct = Math.max(0, ((maxHigh - fillEntry) / fillEntry) * 100);
            const mfePct = Math.max(0, ((fillEntry - minLow) / fillEntry) * 100);

            equity = Math.max(0, equity + netPnlUsd);
            if (equity > peakEquity) peakEquity = equity;
            const ddPct = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;

            const tradeRecord: BacktestTradeRecord = {
              id: `${runId}-T${allTrades.length + 1}`,
              runId,
              segment: seg.segment,
              symbol: config.symbol,
              exchange: config.exchange,
              entryTimeMs: entryBar.openTimeMs,
              exitTimeMs: exitBar.closeTimeMs,
              entryPrice: fillEntry,
              exitPrice: fillExit,
              stopLoss: candidate.stopLoss,
              takeProfit1: candidate.takeProfit1,
              takeProfit2: candidate.takeProfit2,
              takeProfit3: candidate.takeProfit3 ?? candidate.takeProfit2,
              exitReason,
              leverage: candidate.recommendedLeverage,
              signalScore: candidate.compositeScore,
              grossPnlUsd: Number(grossPnlUsd.toFixed(2)),
              feesUsd: Number(feesUsd.toFixed(2)),
              slippageUsd: Number(slippageUsd.toFixed(2)),
              fundingUsd: Number(fundingUsd.toFixed(2)),
              netPnlUsd: Number(netPnlUsd.toFixed(2)),
              rMultiple: Number(rMultiple.toFixed(2)),
              maePct: Number(maePct.toFixed(2)),
              mfePct: Number(mfePct.toFixed(2)),
              holdingMinutes,
            };

            segTrades.push(tradeRecord);
            allTrades.push(tradeRecord);
            equityCurve.push({
              timestampMs: exitBar.closeTimeMs,
              equityUsd: Number(equity.toFixed(2)),
              drawdownPct: Number(ddPct.toFixed(2)),
              segment: seg.segment,
            });

            i = exitIdx + 1;
            continue;
          }
        }
        i += 1;
      }
    }

    walkForward.push({
      windowIndex: seg.windowIndex,
      segment: seg.segment,
      startTimeMs: segCandles[0]?.openTimeMs ?? createdAtMs,
      endTimeMs: segCandles[segCandles.length - 1]?.closeTimeMs ?? createdAtMs,
      purgedBarsBefore: seg.purgedBarsBefore,
      candleCount: segCandles.length,
      metrics: computePerformanceMetrics(segTrades, segStartEquity),
    });
  }

  const metrics = computePerformanceMetrics(allTrades, config.initialCapitalUsd);
  const oosWindow = walkForward.find((w) => w.segment === 'OUT_OF_SAMPLE');

  return {
    runId,
    strategyVersion: strategy.version,
    datasetSource: input.datasetSource,
    datasetNote: input.datasetNote,
    status: 'COMPLETED',
    candleCount: candles.length,
    config,
    metrics,
    outOfSampleMetrics: oosWindow?.metrics ?? emptyPerformanceMetrics(),
    trades: allTrades,
    equityCurve,
    walkForward,
    monteCarlo: runSeededMonteCarlo(allTrades, config.initialCapitalUsd, config.monteCarloIterations),
    createdAtMs,
  };
}
