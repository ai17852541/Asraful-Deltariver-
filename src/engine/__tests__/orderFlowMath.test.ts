import { describe, expect, it } from 'vitest';
import {
  analyzeFootprintImbalances,
  buildHistoricalReplaySlice,
  calculateClusterDelta,
  calculateCumulativeVolumeDelta,
  calculateVolumeProfile,
  computeDeltaAnalytics,
  detectBearishDeltaDivergence,
  detectDeltaDivergences,
  detectStackedImbalances,
  enrichClustersWithImbalances,
  validateShortSignalPolicy,
} from '../orderFlowMath.ts';
import { computeTwentyIndicators } from '../indicators.ts';
import { buildDemoStructuralCandles } from '../demoFixtures.ts';
import type { FootprintCandle } from '../../types/trading.ts';

describe('ASRAFUL DELTARIVER Phase 1-4 Order-Flow & Delta Analytics Engine', () => {
  it('computes bid x ask cluster delta accurately', () => {
    expect(calculateClusterDelta(120, 45)).toBe(-75);
    expect(calculateClusterDelta(30, 90)).toBe(60);
  });

  it('computes cumulative volume delta (CVD) sequence', () => {
    const cvd = calculateCumulativeVolumeDelta([
      { delta: 100 },
      { delta: -40 },
      { delta: -120 },
    ]);
    expect(cvd).toEqual([100, 60, -60]);
  });

  it('enriches clusters with diagonal, horizontal volume imbalances, and delta%', () => {
    const enriched = enrichClustersWithImbalances(
      [
        { price: 100, bidVolume: 10, askVolume: 5, totalVolume: 15, delta: -5, buyImbalance: false, sellImbalance: false },
        { price: 101, bidVolume: 12, askVolume: 40, totalVolume: 52, delta: 28, buyImbalance: false, sellImbalance: false },
        { price: 102, bidVolume: 5, askVolume: 45, totalVolume: 50, delta: 40, buyImbalance: false, sellImbalance: false },
      ],
      3.0,
      1
    );

    expect(enriched[1].buyImbalance).toBe(true); // 40 / 10 = 4.0x
    expect(enriched[1].horizontalImbalance).toBe('BUY'); // 40 / 12 = 3.33x
    expect(enriched[2].buyImbalance).toBe(true); // 45 / 12 = 3.75x
    expect(enriched[2].deltaPct).toBe(80);
  });

  it('detects 3-level stacked sell imbalance and diagonal summary', () => {
    const clusters = [
      { price: 100, bidVolume: 90, askVolume: 10, totalVolume: 100, delta: -80, buyImbalance: false, sellImbalance: true },
      { price: 101, bidVolume: 120, askVolume: 20, totalVolume: 140, delta: -100, buyImbalance: false, sellImbalance: true },
      { price: 102, bidVolume: 150, askVolume: 30, totalVolume: 180, delta: -120, buyImbalance: false, sellImbalance: true },
      { price: 103, bidVolume: 20, askVolume: 25, totalVolume: 45, delta: 5, buyImbalance: false, sellImbalance: false },
    ];
    const zones = detectStackedImbalances(1700000000000, clusters, 3.0, 3, 10);
    expect(zones).toHaveLength(1);
    expect(zones[0].direction).toBe('SELL_STACK');
    expect(zones[0].consecutiveLevels).toBe(3);

    const dummyCandle: FootprintCandle = {
      openTimeMs: 1700000000000,
      closeTimeMs: 1700000899999,
      open: 103,
      high: 103,
      low: 100,
      close: 100,
      volume: 465,
      buyVolume: 85,
      sellVolume: 380,
      delta: -295,
      cvd: -295,
      pocPrice: 102,
      clusters,
    };
    const summary = analyzeFootprintImbalances([dummyCandle], 3.0, 3, 10);
    expect(summary.diagonalSellCount).toBe(3);
    expect(summary.horizontalSellCount).toBe(3);
    expect(summary.stackedZones).toHaveLength(1);
  });

  it('computes Volume Profile POC, VAH, and VAL covering >=70% volume', () => {
    const candles = buildDemoStructuralCandles('BTCUSDT');
    const profile = calculateVolumeProfile(candles, 0.7);
    expect(profile.pocPrice).toBeGreaterThan(0);
    expect(profile.vahPrice).toBeGreaterThanOrEqual(profile.pocPrice);
    expect(profile.valPrice).toBeLessThanOrEqual(profile.pocPrice);
    expect(profile.valueAreaVolumePct).toBeGreaterThanOrEqual(70);
  });

  it('supports bar-by-bar Historical Footprint Replay slicing', () => {
    const candles = buildDemoStructuralCandles('BTCUSDT');
    expect(buildHistoricalReplaySlice(candles, 1)).toHaveLength(1);
    expect(buildHistoricalReplaySlice(candles, 5)).toHaveLength(5);
    expect(buildHistoricalReplaySlice(candles, 999)).toHaveLength(candles.length);
  });

  it('computes Session CVD (UTC daily reset), Rolling CVD, Delta Z-Score, Momentum, and Aggression Detection', () => {
    const day1 = Date.UTC(2026, 11, 25, 23, 0, 0);
    const day2 = Date.UTC(2026, 11, 26, 0, 0, 0);

    const mkCandle = (openTimeMs: number, delta: number, buyVol: number, sellVol: number, high = 100, low = 95): FootprintCandle => ({
      openTimeMs,
      closeTimeMs: openTimeMs + 900_000 - 1,
      open: 97,
      high,
      low,
      close: delta >= 0 ? 99 : 96,
      volume: buyVol + sellVol,
      buyVolume: buyVol,
      sellVolume: sellVol,
      delta,
      cvd: 0,
      pocPrice: 97,
      clusters: [],
    });

    const series = [
      mkCandle(day1, 100, 150, 50),
      mkCandle(day1 + 900_000, 80, 140, 60),
      mkCandle(day2, -30, 40, 70),
      mkCandle(day2 + 900_000, -40, 35, 75),
      mkCandle(day2 + 1_800_000, -220, 20, 240), // large aggressive seller spike
    ];

    const analytics = computeDeltaAnalytics(series, 4, 1.3);
    expect(analytics.cumulativeCvd).toBe(-110); // 100+80-30-40-220
    expect(analytics.sessionCvd).toBe(-290); // reset at day2 UTC 00:00: -30-40-220
    expect(analytics.rollingCvd).toBe(-210); // last 4 bars: 80-30-40-220
    expect(analytics.deltaZScore).toBeLessThan(-1.3);
    expect(analytics.deltaMomentum).toBeLessThan(0);
    expect(analytics.aggressionEvents[0]?.dominantSide).toBe('AGGRESSIVE_SELLERS');
  });

  it('detects both bearish and bullish delta divergences', () => {
    const candles = buildDemoStructuralCandles('BTCUSDT').slice(0, 6).map((c, idx) => ({
      ...c,
      high: idx < 3 ? 96500 : 96800,
      cvd: idx < 3 ? 450 : 210,
    }));
    expect(detectBearishDeltaDivergence(candles, 6)).toBe(true);
    const divs = detectDeltaDivergences(candles, 6);
    expect(divs.some((d) => d.type === 'BEARISH_DIVERGENCE')).toBe(true);
  });

  it('enforces strict SHORT signal policy (>=80 score, <=15x leverage, >=1:2 RR, signal-only)', () => {
    const valid = validateShortSignalPolicy({
      direction: 'SHORT',
      timeframe: '15m',
      compositeScore: 84,
      entryPrice: 96200,
      stopLoss: 96600,
      takeProfit1: 95200,
      recommendedLeverage: 12,
      autoExecution: false,
    });
    expect(valid.valid).toBe(true);
    expect(valid.riskRewardRatio).toBe(2.5);
  });

  it('computes all 20 technical indicators cleanly on empty and populated series', () => {
    const emptySet = computeTwentyIndicators([]);
    expect(emptySet).toHaveLength(20);
    expect(emptySet.every((item) => item.value === '--')).toBe(true);

    const populated = computeTwentyIndicators(buildDemoStructuralCandles('ETHUSDT'));
    expect(populated).toHaveLength(20);
    expect(populated.every((item) => item.value !== '--')).toBe(true);
  });
});

import {
  DEFAULT_INDICATOR_SETTINGS,
} from '../indicators.ts';
import {
  aggregateCandlesByFactor,
  detectLiquiditySweep,
  enrichOrderBookAnalytics,
} from '../orderFlowMath.ts';
import {
  bayesianPosterior,
  computeCorrelationAdjustedConfidence,
  computeExpectedValue,
  computeHurstExponent,
  computeMathematicsDashboard,
  linearRegression,
  normalizeZScore,
  pearsonCorrelation,
  runMonteCarloSimulation,
  sigmoidCalibrate,
} from '../mathEngine.ts';

describe('ASRAFUL DELTARIVER Phase 5-6 Volume Profile, Liquidity, 20 Indicators & Math Engine', () => {
  it('supports Fixed Range, Session UTC, Developing POC, Historical Profiles, MTF aggregation, and custom 80% VA', () => {
    const candles = buildDemoStructuralCandles('BTCUSDT');
    const fixed = calculateVolumeProfile(candles, 0.8, {
      mode: 'FIXED_RANGE',
      rangeStartIdx: 2,
      rangeEndIdx: 8,
    });
    expect(fixed.mode).toBe('FIXED_RANGE');
    expect(fixed.targetValueAreaPct).toBe(80);
    expect(fixed.valueAreaVolumePct).toBeGreaterThanOrEqual(80);
    expect(fixed.developingSeries.length).toBeGreaterThan(0);

    // POC strictly equals highest-volume node
    const maxVol = Math.max(...fixed.nodes.map((n) => n.volume));
    const pocNode = fixed.nodes.find((n) => n.price === fixed.pocPrice);
    expect(pocNode?.volume).toBe(maxVol);
    expect(pocNode?.heatIntensity).toBe(1);

    const htf = aggregateCandlesByFactor(candles, 4);
    expect(htf.length).toBe(Math.ceil(candles.length / 4));
    const htfProfile = calculateVolumeProfile(htf, 0.7, { mode: 'SESSION' });
    expect(htfProfile.pocPrice).toBeGreaterThan(0);
    expect(htfProfile.historicalSessions.length).toBeGreaterThanOrEqual(1);
  });

  it('respects configurable IndicatorSettingsConfig and per-indicator visibility', () => {
    const candles = buildDemoStructuralCandles('BTCUSDT');
    const custom = computeTwentyIndicators(candles, {
      ...DEFAULT_INDICATOR_SETTINGS,
      rsiPeriod: 7,
      cciPeriod: 14,
      visibleMap: { ...DEFAULT_INDICATOR_SETTINGS.visibleMap, 3: false },
    });
    const rsi = custom.find((i) => i.id === 3);
    const cci = custom.find((i) => i.id === 7);
    expect(rsi?.name).toBe('RSI (7)');
    expect(rsi?.visible).toBe(false);
    expect(cci?.name).toBe('CCI (14)');
    expect(cci?.visible).toBe(true);
  });

  it('enriches resting liquidity strictly as RESTING_LIQUIDITY and detects liquidity sweeps', () => {
    const snap1 = enrichOrderBookAnalytics(
      {
        exchange: 'BINANCE_FUTURES',
        symbol: 'BTCUSDT',
        timestampMs: 1_766_000_000_000,
        sequenceId: 100,
        syncStatus: 'SYNCED',
        bestBid: 96000,
        bestAsk: 96010,
        spreadBps: 1.04,
        bids: [
          { price: 96000, size: 5, notionalUsd: 480_000, liquidityIntensity: 1 },
          { price: 95990, size: 1, notionalUsd: 95_990, liquidityIntensity: 0.2 },
        ],
        asks: [
          { price: 96030, size: 4, notionalUsd: 384_120, liquidityIntensity: 0.8 },
          { price: 96020, size: 2, notionalUsd: 192_040, liquidityIntensity: 0.4 },
          { price: 96010, size: 1, notionalUsd: 96_010, liquidityIntensity: 0.2 },
        ],
      },
      null,
      250_000
    );

    expect(snap1.largeRestingOrders?.[0].status).toBe('RESTING_LIQUIDITY');
    expect(snap1.orderBookImbalance).not.toBe(0);
    expect(snap1.liquidityZones?.length).toBe(2);

    const snap2 = enrichOrderBookAnalytics(
      {
        exchange: 'BINANCE_FUTURES',
        symbol: 'BTCUSDT',
        timestampMs: 1_766_000_001_000,
        sequenceId: 101,
        syncStatus: 'SYNCED',
        bestBid: 96025,
        bestAsk: 96030,
        spreadBps: 0.52,
        bids: [{ price: 96025, size: 6, notionalUsd: 576_150, liquidityIntensity: 1 }],
        asks: [{ price: 96030, size: 4, notionalUsd: 384_120, liquidityIntensity: 0.8 }],
      },
      snap1
    );

    const sweep = detectLiquiditySweep(snap1, snap2);
    expect(sweep).not.toBeNull();
    expect(sweep?.direction).toBe('UPSIDE_SWEEP');
    expect(sweep?.clearedLevels).toBe(2);
  });

  it('computes Pearson correlation, Z-score, Linear Regression, Hurst regime, Sigmoid/Bayesian, EV, and deterministic Monte Carlo', () => {
    const z = normalizeZScore([10, 20, 30]);
    expect(z[1]).toBe(0);
    expect(z[2]).toBeCloseTo(1.2247, 3);

    expect(pearsonCorrelation([1, 2, 3, 4], [2, 4, 6, 8])).toBeCloseTo(1, 4);
    expect(pearsonCorrelation([1, 2, 3, 4], [8, 6, 4, 2])).toBeCloseTo(-1, 4);

    const reg = linearRegression([100, 102, 104, 106, 108]);
    expect(reg.slope).toBeCloseTo(2, 4);
    expect(reg.rSquared).toBeCloseTo(1, 4);
    expect(reg.forecastNext).toBeCloseTo(110, 4);

    // Persistent positive-drift series yields TRENDING Hurst >= 0.55; alternating series yields MEAN_REVERTING
    const trending = Array.from({ length: 48 }, (_, i) => 100 * Math.exp(0.001 * i * i));
    const hurstTrend = computeHurstExponent(trending);
    expect(hurstTrend.hurst).toBeGreaterThanOrEqual(0.55);
    expect(hurstTrend.regime).toBe('TRENDING');

    const meanReverting = Array.from({ length: 48 }, (_, i) => (i % 2 === 0 ? 100 : 102));
    const hurstMr = computeHurstExponent(meanReverting);
    expect(hurstMr.hurst).toBeLessThanOrEqual(0.45);
    expect(hurstMr.regime).toBe('MEAN_REVERTING');

    expect(sigmoidCalibrate(0)).toBeCloseTo(0.5, 4);
    expect(bayesianPosterior(0.5, 3)).toBeCloseTo(0.75, 4);
    expect(computeExpectedValue(0.5, 2)).toBeCloseTo(0.5, 3);

    const mcA = runMonteCarloSimulation({ winProbability: 0.58, rewardToRisk: 2.2, seed: 42 });
    const mcB = runMonteCarloSimulation({ winProbability: 0.58, rewardToRisk: 2.2, seed: 42 });
    expect(mcA).toEqual(mcB);
    expect(mcA.iterations).toBe(400);
  });

  it('prevents highly correlated indicators from inflating calibrated Bayesian confidence', () => {
    const baseSeries = [1, 2, 1.5, 3, 2.5, 4, 3.5, 5];
    const independentSeries = [5, 1, 4, 2, 6, 1, 5, 3];

    const correlated = computeCorrelationAdjustedConfidence(0.5, [
      { name: 'IndA', signalStrength: 0.9, historySeries: baseSeries },
      { name: 'IndB', signalStrength: 0.9, historySeries: baseSeries.map((v) => v * 2) },
      { name: 'IndC', signalStrength: 0.9, historySeries: baseSeries.map((v) => v * 3) },
    ]);

    const uncorrelated = computeCorrelationAdjustedConfidence(0.5, [
      { name: 'IndA', signalStrength: 0.9, historySeries: baseSeries },
      { name: 'IndB', signalStrength: 0.9, historySeries: independentSeries },
    ]);

    expect(correlated.effectiveIndependentFactors).toBeLessThan(1.5);
    expect(correlated.averagePairwiseCorrelation).toBeGreaterThan(0.95);
    expect(correlated.posteriorProbability).toBeLessThan(uncorrelated.posteriorProbability + 0.05);

    const dash = computeMathematicsDashboard(buildDemoStructuralCandles('BTCUSDT'));
    expect(dash.status).toBe('READY');
    expect(dash.calibratedBearishProbability).toBeGreaterThan(0);
    expect(dash.calibratedBearishProbability).toBeLessThan(1);
    expect(dash.atrRiskModel.suggestedLeverageCap).toBeLessThanOrEqual(15);
  });
});
