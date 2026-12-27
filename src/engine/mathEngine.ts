import type { FootprintCandle, MathematicsDashboardSummary } from '../types/trading.ts';

export function normalizeZScore(values: number[]): number[] {
  if (values.length === 0) return [];
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  const stdDev = Math.sqrt(variance);
  if (stdDev === 0) return values.map(() => 0);
  return values.map((v) => Number(((v - mean) / stdDev).toFixed(4)));
}

export function pointZScore(value: number, series: number[]): number {
  if (series.length < 2) return 0;
  const mean = series.reduce((s, v) => s + v, 0) / series.length;
  const variance = series.reduce((s, v) => s + (v - mean) ** 2, 0) / series.length;
  const stdDev = Math.sqrt(variance);
  if (stdDev === 0) return 0;
  return Number(((value - mean) / stdDev).toFixed(3));
}

export function pearsonCorrelation(seriesA: number[], seriesB: number[]): number {
  const n = Math.min(seriesA.length, seriesB.length);
  if (n < 3) return 0;
  const a = seriesA.slice(-n);
  const b = seriesB.slice(-n);

  const meanA = a.reduce((s, v) => s + v, 0) / n;
  const meanB = b.reduce((s, v) => s + v, 0) / n;

  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }

  const denom = Math.sqrt(denA * denB);
  if (denom === 0) return 0;
  const r = num / denom;
  return Number(Math.max(-1, Math.min(1, r)).toFixed(4));
}

export interface LinearRegressionResult {
  slope: number;
  intercept: number;
  rSquared: number;
  forecastNext: number;
}

export function linearRegression(values: number[]): LinearRegressionResult {
  const n = values.length;
  if (n < 2) {
    const val = values[0] ?? 0;
    return { slope: 0, intercept: val, rSquared: 0, forecastNext: val };
  }

  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumXY = 0;

  for (let x = 0; x < n; x += 1) {
    const y = values[x];
    sumX += x;
    sumY += y;
    sumXX += x * x;
    sumXY += x * y;
  }

  const denom = n * sumXX - sumX * sumX;
  const slope = denom !== 0 ? (n * sumXY - sumX * sumY) / denom : 0;
  const intercept = (sumY - slope * sumX) / n;

  const meanY = sumY / n;
  let ssTot = 0;
  let ssRes = 0;
  for (let x = 0; x < n; x += 1) {
    const pred = slope * x + intercept;
    ssTot += (values[x] - meanY) ** 2;
    ssRes += (values[x] - pred) ** 2;
  }
  const rSquared = ssTot > 0 ? Math.max(0, Math.min(1, 1 - ssRes / ssTot)) : 0;

  return {
    slope: Number(slope.toFixed(4)),
    intercept: Number(intercept.toFixed(4)),
    rSquared: Number(rSquared.toFixed(4)),
    forecastNext: Number((slope * n + intercept).toFixed(4)),
  };
}

export interface HurstRegimeResult {
  hurst: number;
  regime: 'TRENDING' | 'MEAN_REVERTING' | 'RANDOM_WALK' | 'INSUFFICIENT_DATA';
}

export function computeHurstExponent(prices: number[]): HurstRegimeResult {
  if (prices.length < 12) {
    return { hurst: 0.5, regime: 'INSUFFICIENT_DATA' };
  }

  const returns: number[] = [];
  for (let i = 1; i < prices.length; i += 1) {
    if (prices[i - 1] > 0 && prices[i] > 0) {
      returns.push(Math.log(prices[i] / prices[i - 1]));
    }
  }

  if (returns.length < 10) {
    return { hurst: 0.5, regime: 'INSUFFICIENT_DATA' };
  }

  const windowSizes = [4, 6, 8, 12, 16, 24].filter((w) => w <= returns.length);
  if (windowSizes.length < 2) {
    return { hurst: 0.5, regime: 'INSUFFICIENT_DATA' };
  }

  const logN: number[] = [];
  const logRS: number[] = [];

  for (const w of windowSizes) {
    const chunkCount = Math.floor(returns.length / w);
    if (chunkCount < 1) continue;

    let rsSum = 0;
    let validChunks = 0;

    for (let c = 0; c < chunkCount; c += 1) {
      const slice = returns.slice(c * w, (c + 1) * w);
      const mean = slice.reduce((s, v) => s + v, 0) / w;
      let cum = 0;
      let minCum = 0;
      let maxCum = 0;
      let varSum = 0;

      for (const r of slice) {
        const dev = r - mean;
        cum += dev;
        if (cum < minCum) minCum = cum;
        if (cum > maxCum) maxCum = cum;
        varSum += dev * dev;
      }

      const range = maxCum - minCum;
      const stdDev = Math.sqrt(varSum / w);
      if (stdDev > 0 && range > 0) {
        rsSum += range / stdDev;
        validChunks += 1;
      }
    }

    if (validChunks > 0) {
      logN.push(Math.log(w));
      logRS.push(Math.log(rsSum / validChunks));
    }
  }

  if (logN.length < 2) {
    return { hurst: 0.5, regime: 'RANDOM_WALK' };
  }

  const meanX = logN.reduce((s, v) => s + v, 0) / logN.length;
  const meanY = logRS.reduce((s, v) => s + v, 0) / logRS.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < logN.length; i += 1) {
    num += (logN[i] - meanX) * (logRS[i] - meanY);
    den += (logN[i] - meanX) ** 2;
  }

  const hurstRaw = den > 0 ? num / den : 0.5;
  const hurst = Number(Math.max(0.05, Math.min(0.95, hurstRaw)).toFixed(3));
  const regime = hurst >= 0.55 ? 'TRENDING' : hurst <= 0.45 ? 'MEAN_REVERTING' : 'RANDOM_WALK';
  return { hurst, regime };
}

export function sigmoidCalibrate(logit: number, temperature = 1.0, bias = 0): number {
  const scaled = (logit + bias) / Math.max(0.1, temperature);
  const clamped = Math.max(-20, Math.min(20, scaled));
  return Number((1 / (1 + Math.exp(-clamped))).toFixed(4));
}

export function bayesianPosterior(priorProb: number, likelihoodRatio: number): number {
  const clampedPrior = Math.max(0.01, Math.min(0.99, priorProb));
  const safeLr = Math.max(0.01, Math.min(100, likelihoodRatio));
  const priorOdds = clampedPrior / (1 - clampedPrior);
  const postOdds = priorOdds * safeLr;
  return Number((postOdds / (1 + postOdds)).toFixed(4));
}

export interface CalibratedBayesianResult {
  posteriorProbability: number;
  effectiveIndependentFactors: number;
  averagePairwiseCorrelation: number;
  correlationPairs: Array<{ pair: string; pearsonR: number }>;
}

/**
 * Combines directional evidence factors into a Bayesian + Sigmoid calibrated probability
 * while discounting redundant/correlated factors so correlated indicators cannot
 * artificially inflate confidence.
 */
export function computeCorrelationAdjustedConfidence(
  priorProb: number,
  factors: Array<{ name: string; signalStrength: number; historySeries: number[] }>
): CalibratedBayesianResult {
  if (factors.length === 0) {
    return {
      posteriorProbability: priorProb,
      effectiveIndependentFactors: 0,
      averagePairwiseCorrelation: 0,
      correlationPairs: [],
    };
  }

  const correlationPairs: Array<{ pair: string; pearsonR: number }> = [];
  const redundancyPenalties = new Array<number>(factors.length).fill(0);
  let corrSum = 0;
  let pairCount = 0;

  for (let i = 0; i < factors.length; i += 1) {
    for (let j = i + 1; j < factors.length; j += 1) {
      const r = pearsonCorrelation(factors[i].historySeries, factors[j].historySeries);
      const absR = Math.abs(r);
      correlationPairs.push({ pair: `${factors[i].name} vs ${factors[j].name}`, pearsonR: r });
      corrSum += absR;
      pairCount += 1;

      const excessCorr = Math.max(0, absR - 0.3);
      redundancyPenalties[i] += excessCorr;
      redundancyPenalties[j] += excessCorr;
    }
  }

  const weights = redundancyPenalties.map((pen) => 1 / (1 + pen));
  const effectiveIndependentFactors = Number(weights.reduce((s, w) => s + w, 0).toFixed(2));
  const averagePairwiseCorrelation = pairCount > 0 ? Number((corrSum / pairCount).toFixed(3)) : 0;

  const clampedPrior = Math.max(0.05, Math.min(0.95, priorProb));
  const priorLogOdds = Math.log(clampedPrior / (1 - clampedPrior));

  // Weighted log-odds evidence capped to prevent overconfident extremes
  let logOddsDelta = 0;
  for (let i = 0; i < factors.length; i += 1) {
    const clampedSignal = Math.max(-1, Math.min(1, factors[i].signalStrength));
    logOddsDelta += clampedSignal * weights[i] * 0.65;
  }

  const calibrated = sigmoidCalibrate(priorLogOdds + logOddsDelta, 1.15, 0);
  return {
    posteriorProbability: Number(Math.max(0.05, Math.min(0.92, calibrated)).toFixed(4)),
    effectiveIndependentFactors,
    averagePairwiseCorrelation,
    correlationPairs,
  };
}

export function computeExpectedValue(winProb: number, rewardToRisk: number): number {
  const p = Math.max(0, Math.min(1, winProb));
  return Number((p * rewardToRisk - (1 - p) * 1).toFixed(3));
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function runMonteCarloSimulation(options: {
  winProbability: number;
  rewardToRisk: number;
  riskPerTradePct?: number;
  iterations?: number;
  tradesPerRun?: number;
  seed?: number;
}) {
  const p = Math.max(0.01, Math.min(0.99, options.winProbability));
  const rr = Math.max(0.5, options.rewardToRisk);
  const riskFrac = Math.max(0.002, Math.min(0.05, (options.riskPerTradePct ?? 1) / 100));
  const iterations = Math.max(50, Math.min(2000, options.iterations ?? 400));
  const tradesPerRun = Math.max(10, Math.min(200, options.tradesPerRun ?? 50));
  const rand = mulberry32(options.seed ?? 20261226);

  const finalReturns: number[] = [];
  const maxDrawdowns: number[] = [];
  let ruinCount = 0;

  for (let i = 0; i < iterations; i += 1) {
    let equity = 1.0;
    let peak = 1.0;
    let maxDd = 0;

    for (let t = 0; t < tradesPerRun; t += 1) {
      if (rand() < p) {
        equity *= 1 + riskFrac * rr;
      } else {
        equity *= 1 - riskFrac;
      }
      if (equity > peak) peak = equity;
      const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
    }

    finalReturns.push((equity - 1) * 100);
    maxDrawdowns.push(maxDd);
    if (maxDd >= 20) ruinCount += 1;
  }

  finalReturns.sort((a, b) => a - b);
  maxDrawdowns.sort((a, b) => a - b);

  const medianReturnPct = Number(finalReturns[Math.floor(iterations * 0.5)].toFixed(2));
  const p95ReturnPct = Number(finalReturns[Math.floor(iterations * 0.95)].toFixed(2));
  const p5DrawdownPct = Number(maxDrawdowns[Math.floor(iterations * 0.95)].toFixed(2));
  const ruinProbabilityPct = Number(((ruinCount / iterations) * 100).toFixed(1));

  return {
    iterations,
    tradesPerRun,
    medianReturnPct,
    p5DrawdownPct,
    p95ReturnPct,
    ruinProbabilityPct,
  };
}

export function computeMathematicsDashboard(candles: FootprintCandle[]): MathematicsDashboardSummary {
  if (candles.length < 5) {
    return {
      status: 'INSUFFICIENT_DATA',
      hurstExponent: 0.5,
      regime: 'INSUFFICIENT_DATA',
      regressionSlope: 0,
      regressionRSquared: 0,
      regressionForecast: 0,
      priceZScore: 0,
      volumeZScore: 0,
      rawUncalibratedScore: 0,
      calibratedBearishProbability: 0,
      effectiveIndependentFactors: 0,
      totalFactorsEvaluated: 4,
      averagePairwiseCorrelation: 0,
      correlationMatrix: [],
      atrRiskModel: {
        atrValue: 0,
        stopDistance: 0,
        targetDistance2R: 0,
        suggestedLeverageCap: 1,
        riskRewardRatio: 2,
      },
      expectedValueR: 0,
      monteCarlo: {
        iterations: 400,
        tradesPerRun: 50,
        medianReturnPct: 0,
        p5DrawdownPct: 0,
        p95ReturnPct: 0,
        ruinProbabilityPct: 0,
      },
    };
  }

  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const deltas = candles.map((c) => c.delta);
  const returns = closes.slice(1).map((c, idx) => (closes[idx] > 0 ? (c - closes[idx]) / closes[idx] : 0));

  const hurstRes = computeHurstExponent(closes);
  const reg = linearRegression(closes.slice(-Math.min(20, closes.length)));
  const priceZScore = pointZScore(closes[closes.length - 1], closes);
  const volumeZScore = pointZScore(volumes[volumes.length - 1], volumes);

  // ATR calculation
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const cur = candles[i];
    const prev = candles[i - 1];
    trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)));
  }
  const atrPeriod = Math.min(14, trs.length);
  const atrValue = atrPeriod > 0 ? trs.slice(-atrPeriod).reduce((s, v) => s + v, 0) / atrPeriod : 0;

  const lastClose = closes[closes.length - 1];
  const stopDistance = Number((atrValue * 1.5).toFixed(2));
  const targetDistance2R = Number((stopDistance * 2.2).toFixed(2));
  const stopPct = lastClose > 0 ? (stopDistance / lastClose) * 100 : 1;
  const rawLev = stopPct > 0 ? Math.floor(25 / stopPct) : 5;
  const suggestedLeverageCap = Math.max(1, Math.min(15, rawLev));

  // Build 4 domain factor histories for correlation-adjusted Bayesian calibration (bearish directional frame)
  const negReturnSeries = returns.map((r) => -r);
  const negDeltaSeries = deltas.slice(1).map((d) => -d);
  const rangeExpandSeries = trs;
  const closeSlopeSeries = closes.slice(1).map((c, idx) => closes[idx] - c);

  const deltaZ = pointZScore(deltas[deltas.length - 1], deltas);
  const trendStrength = reg.slope < 0 ? Math.min(1, Math.abs(reg.slope) / Math.max(1, atrValue * 0.25)) : -0.4;
  const flowStrength = deltaZ < 0 ? Math.min(1, Math.abs(deltaZ) / 2.5) : -0.35;
  const extensionStrength = priceZScore > 0 ? Math.min(1, priceZScore / 2.5) : Math.max(-0.8, priceZScore / 3);
  const volConfirmStrength = volumeZScore > 0 && deltas[deltas.length - 1] < 0 ? Math.min(1, volumeZScore / 2.5) : 0;

  const rawAvg = (trendStrength + flowStrength + extensionStrength + volConfirmStrength) / 4;
  const rawUncalibratedScore = Number(Math.max(0, Math.min(100, (rawAvg + 1) * 50)).toFixed(1));

  const bayesian = computeCorrelationAdjustedConfidence(0.5, [
    { name: 'Trend Slope', signalStrength: trendStrength, historySeries: negReturnSeries },
    { name: 'Order-Flow Delta', signalStrength: flowStrength, historySeries: negDeltaSeries },
    { name: 'Mean-Reversion Z', signalStrength: extensionStrength, historySeries: closeSlopeSeries },
    { name: 'Volatility Expansion', signalStrength: volConfirmStrength, historySeries: rangeExpandSeries },
  ]);

  const rr = stopDistance > 0 ? Number((targetDistance2R / stopDistance).toFixed(2)) : 2.2;
  const expectedValueR = computeExpectedValue(bayesian.posteriorProbability, rr);
  const monteCarlo = runMonteCarloSimulation({
    winProbability: bayesian.posteriorProbability,
    rewardToRisk: rr,
    riskPerTradePct: 1,
    iterations: 400,
    tradesPerRun: 50,
    seed: 20261226,
  });

  return {
    status: 'READY',
    hurstExponent: hurstRes.hurst,
    regime: hurstRes.regime,
    regressionSlope: reg.slope,
    regressionRSquared: reg.rSquared,
    regressionForecast: reg.forecastNext,
    priceZScore,
    volumeZScore,
    rawUncalibratedScore,
    calibratedBearishProbability: bayesian.posteriorProbability,
    effectiveIndependentFactors: bayesian.effectiveIndependentFactors,
    totalFactorsEvaluated: 4,
    averagePairwiseCorrelation: bayesian.averagePairwiseCorrelation,
    correlationMatrix: bayesian.correlationPairs,
    atrRiskModel: {
      atrValue: Number(atrValue.toFixed(2)),
      stopDistance,
      targetDistance2R,
      suggestedLeverageCap,
      riskRewardRatio: rr,
    },
    expectedValueR,
    monteCarlo,
  };
}
