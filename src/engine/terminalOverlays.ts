import type { FootprintCandle } from '../types/trading.ts';
import type {
  ClusterDisplayMode,
  ImpulseFvgZone,
  IndicatorCategoryKey,
  IndicatorConfigItem,
  ZigZagPivot,
  ZonerPriceZone,
} from '../types/terminal.ts';

export const DEFAULT_TERMINAL_INDICATORS: Record<IndicatorCategoryKey, IndicatorConfigItem> = {
  VOLUME: {
    key: 'VOLUME',
    label: 'Volume by Time',
    enabled: true,
    placement: 'SUBCHART',
    supportsSubchart: true,
    params: { maPeriod: 20, showDeltaSplit: true },
    primaryColor: '#10b981',
    secondaryColor: '#ef4444',
    transparency: 0.72,
    displayStyle: 'HISTOGRAM',
    alertEnabled: false,
    alertThreshold: 2.0,
  },
  CLUSTER: {
    key: 'CLUSTER',
    label: 'Bid x Ask Clusters',
    enabled: true,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { imbalanceRatio: 3.0, stackedMin: 3, minVolFilter: 0 },
    primaryColor: '#10b981',
    secondaryColor: '#ef4444',
    transparency: 0.65,
    displayStyle: 'CELLS',
    alertEnabled: true,
    alertThreshold: 3,
  },
  DELTA: {
    key: 'DELTA',
    label: 'Bar Delta',
    enabled: true,
    placement: 'SUBCHART',
    supportsSubchart: true,
    params: { zScoreWindow: 20, showZeroLine: true },
    primaryColor: '#10b981',
    secondaryColor: '#ef4444',
    transparency: 0.85,
    displayStyle: 'BARS',
    alertEnabled: false,
    alertThreshold: 2.0,
  },
  CUMULATIVE_DELTA: {
    key: 'CUMULATIVE_DELTA',
    label: 'Dual Cumulative Delta',
    enabled: true,
    placement: 'SUBCHART',
    supportsSubchart: true,
    params: { rollingWindow: 10, sessionResetUtc: true },
    primaryColor: '#38bdf8',
    secondaryColor: '#f59e0b',
    transparency: 0.9,
    displayStyle: 'LINE',
    alertEnabled: true,
    alertThreshold: 1.5,
  },
  DOM: {
    key: 'DOM',
    label: 'DOM Depth Overlay',
    enabled: true,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { depthLevels: 15, wallThresholdUsd: 250000 },
    primaryColor: '#22c55e',
    secondaryColor: '#ef4444',
    transparency: 0.4,
    displayStyle: 'BARS',
    alertEnabled: false,
    alertThreshold: 500000,
  },
  HEATMAP: {
    key: 'HEATMAP',
    label: 'Historical DOM Heatmap',
    enabled: true,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { contrastGamma: 1.2, maxSnapshots: 60 },
    primaryColor: '#f59e0b',
    secondaryColor: '#3b82f6',
    transparency: 0.45,
    displayStyle: 'CELLS',
    alertEnabled: false,
    alertThreshold: 0.8,
  },
  MACD: {
    key: 'MACD',
    label: 'MACD (12, 26, 9)',
    enabled: false,
    placement: 'SUBCHART',
    supportsSubchart: true,
    params: { fast: 12, slow: 26, signal: 9 },
    primaryColor: '#3b82f6',
    secondaryColor: '#f97316',
    transparency: 0.9,
    displayStyle: 'LINE',
    alertEnabled: false,
    alertThreshold: 0,
  },
  RSI: {
    key: 'RSI',
    label: 'RSI (14)',
    enabled: false,
    placement: 'SUBCHART',
    supportsSubchart: true,
    params: { period: 14, overbought: 70, oversold: 30 },
    primaryColor: '#a855f7',
    secondaryColor: '#64748b',
    transparency: 0.9,
    displayStyle: 'LINE',
    alertEnabled: true,
    alertThreshold: 70,
  },
  CCI: {
    key: 'CCI',
    label: 'CCI (20)',
    enabled: false,
    placement: 'SUBCHART',
    supportsSubchart: true,
    params: { period: 20, upperBand: 100, lowerBand: -100 },
    primaryColor: '#eab308',
    secondaryColor: '#64748b',
    transparency: 0.9,
    displayStyle: 'LINE',
    alertEnabled: false,
    alertThreshold: 100,
  },
  STOCHASTIC: {
    key: 'STOCHASTIC',
    label: 'Stochastic (14, 3, 3)',
    enabled: false,
    placement: 'SUBCHART',
    supportsSubchart: true,
    params: { kPeriod: 14, dPeriod: 3, smooth: 3 },
    primaryColor: '#06b6d4',
    secondaryColor: '#f43f5e',
    transparency: 0.9,
    displayStyle: 'LINE',
    alertEnabled: false,
    alertThreshold: 80,
  },
  ATR: {
    key: 'ATR',
    label: 'ATR (14)',
    enabled: false,
    placement: 'SUBCHART',
    supportsSubchart: true,
    params: { period: 14 },
    primaryColor: '#f59e0b',
    secondaryColor: '#94a3b8',
    transparency: 0.9,
    displayStyle: 'LINE',
    alertEnabled: false,
    alertThreshold: 0,
  },
  BOLLINGER_BANDS: {
    key: 'BOLLINGER_BANDS',
    label: 'Bollinger Bands (20, 2)',
    enabled: false,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { period: 20, stdDev: 2 },
    primaryColor: '#60a5fa',
    secondaryColor: '#1e3a8a',
    transparency: 0.35,
    displayStyle: 'LINE',
    alertEnabled: false,
    alertThreshold: 2,
  },
  VWAP: {
    key: 'VWAP',
    label: 'Session VWAP (UTC)',
    enabled: true,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { anchorUtcHour: 0, showBands: true },
    primaryColor: '#f59e0b',
    secondaryColor: '#b45309',
    transparency: 0.85,
    displayStyle: 'LINE',
    alertEnabled: false,
    alertThreshold: 1,
  },
  ZIGZAG: {
    key: 'ZIGZAG',
    label: 'ZigZag Swing Pivots',
    enabled: false,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { reversalPct: 0.25, showPivotDelta: true },
    primaryColor: '#e2e8f0',
    secondaryColor: '#94a3b8',
    transparency: 0.75,
    displayStyle: 'LINE',
    alertEnabled: false,
    alertThreshold: 0.5,
  },
  IMPULSE_LEVEL: {
    key: 'IMPULSE_LEVEL',
    label: 'Impulse Level / Imbalance FVG',
    enabled: true,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { minGapPct: 0.04, extendUnmitigated: true },
    primaryColor: '#10b981',
    secondaryColor: '#ef4444',
    transparency: 0.22,
    displayStyle: 'ZONES',
    alertEnabled: true,
    alertThreshold: 1,
  },
  BIG_TRADES: {
    key: 'BIG_TRADES',
    label: 'Big Trades Bubbles',
    enabled: true,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { minNotionalUsd: 50000, maxRadiusPx: 14 },
    primaryColor: '#10b981',
    secondaryColor: '#ef4444',
    transparency: 0.55,
    displayStyle: 'CELLS',
    alertEnabled: true,
    alertThreshold: 100000,
  },
  CUSTOM_FILTERS: {
    key: 'CUSTOM_FILTERS',
    label: 'Custom Volume & Delta Filters',
    enabled: false,
    placement: 'OVERLAY',
    supportsSubchart: false,
    params: { minClusterVol: 25, minAbsDelta: 15, hideLowVolTicks: false },
    primaryColor: '#f59e0b',
    secondaryColor: '#334155',
    transparency: 0.85,
    displayStyle: 'CELLS',
    alertEnabled: false,
    alertThreshold: 50,
  },
};

export interface ClusterCellRenderData {
  leftText: string;
  rightText: string;
  singleText: string;
  leftRatio: number; // 0..1 bar fill
  rightRatio: number; // 0..1 bar fill
  mode: ClusterDisplayMode;
}

export function formatClusterCellForMode(
  bidVolume: number,
  askVolume: number,
  maxClusterVol: number,
  maxAbsDelta: number,
  mode: ClusterDisplayMode,
  volumePrecision: number
): ClusterCellRenderData {
  const total = bidVolume + askVolume;
  const delta = askVolume - bidVolume;
  const prec = Math.max(0, Math.min(4, volumePrecision));
  const fmt = (n: number) => Number(n.toFixed(prec)).toString();
  const normTotal = maxClusterVol > 0 ? Math.min(1, total / maxClusterVol) : 0;
  const normDelta = maxAbsDelta > 0 ? Math.min(1, Math.abs(delta) / maxAbsDelta) : 0;

  switch (mode) {
    case 'TOTAL_VOLUME':
      return {
        leftText: '',
        rightText: '',
        singleText: fmt(total),
        leftRatio: normTotal,
        rightRatio: 0,
        mode,
      };
    case 'BUY_SELL_VOLUME':
      return {
        leftText: fmt(bidVolume),
        rightText: fmt(askVolume),
        singleText: `${fmt(bidVolume)} x ${fmt(askVolume)}`,
        leftRatio: maxClusterVol > 0 ? Math.min(1, bidVolume / maxClusterVol) : 0,
        rightRatio: maxClusterVol > 0 ? Math.min(1, askVolume / maxClusterVol) : 0,
        mode,
      };
    case 'DELTA':
      return {
        leftText: '',
        rightText: '',
        singleText: `${delta >= 0 ? '+' : ''}${fmt(delta)}`,
        leftRatio: normDelta,
        rightRatio: delta >= 0 ? 1 : 0,
        mode,
      };
    case 'TOTAL_VOL_BALANCE': {
      const bidPct = total > 0 ? Math.round((bidVolume / total) * 100) : 50;
      const askPct = 100 - bidPct;
      return {
        leftText: fmt(total),
        rightText: `${askPct}/${bidPct}%`,
        singleText: `${fmt(total)} (${askPct}%)`,
        leftRatio: total > 0 ? bidVolume / total : 0.5,
        rightRatio: total > 0 ? askVolume / total : 0.5,
        mode,
      };
    }
    case 'VOL_DELTA_OVERLAY':
      return {
        leftText: fmt(total),
        rightText: `${delta >= 0 ? '+' : ''}${fmt(delta)}`,
        singleText: `${fmt(total)} (${delta >= 0 ? '+' : ''}${fmt(delta)})`,
        leftRatio: normTotal,
        rightRatio: normDelta,
        mode,
      };
    case 'TOTAL_VOL_PLUS_DELTA':
      return {
        leftText: fmt(total),
        rightText: `${delta >= 0 ? '+' : ''}${fmt(delta)}`,
        singleText: `${fmt(total)} | ${delta >= 0 ? '+' : ''}${fmt(delta)}`,
        leftRatio: normTotal,
        rightRatio: normDelta,
        mode,
      };
  }
}

export function computeSessionVwapSeries(candles: FootprintCandle[]): number[] {
  let cumPv = 0;
  let cumVol = 0;
  let currentDay = -1;
  return candles.map((c) => {
    const day = Math.floor(c.openTimeMs / 86_400_000);
    if (day !== currentDay) {
      currentDay = day;
      cumPv = 0;
      cumVol = 0;
    }
    const typical = (c.high + c.low + c.close) / 3;
    cumPv += typical * c.volume;
    cumVol += c.volume;
    return cumVol > 0 ? cumPv / cumVol : c.close;
  });
}

export function computeBollingerSeries(
  candles: FootprintCandle[],
  period = 20,
  stdMult = 2
): Array<{ mid: number; upper: number; lower: number } | null> {
  const p = Math.max(2, period);
  return candles.map((_, idx) => {
    if (idx + 1 < Math.min(p, 5)) return null;
    const start = Math.max(0, idx - p + 1);
    const slice = candles.slice(start, idx + 1).map((c) => c.close);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const variance = slice.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / slice.length;
    const sd = Math.sqrt(variance);
    return {
      mid: mean,
      upper: mean + stdMult * sd,
      lower: mean - stdMult * sd,
    };
  });
}

export function computeOscillatorSeries(candles: FootprintCandle[]): {
  rsi: Array<number | null>;
  macd: Array<{ line: number; signal: number; hist: number }>;
  cci: Array<number | null>;
  stoch: Array<{ k: number; d: number } | null>;
} {
  const closes = candles.map((c) => c.close);
  const ema = (vals: number[], period: number) => {
    const k = 2 / (period + 1);
    const out: number[] = [];
    vals.forEach((v, i) => {
      out.push(i === 0 ? v : v * k + out[i - 1] * (1 - k));
    });
    return out;
  };

  // RSI 14
  const rsi: Array<number | null> = closes.map(() => null);
  if (closes.length >= 3) {
    let avgG = 0;
    let avgL = 0;
    const p = Math.min(14, closes.length - 1);
    for (let i = 1; i <= p; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff >= 0) avgG += diff;
      else avgL += Math.abs(diff);
    }
    avgG /= p;
    avgL /= p;
    rsi[p] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    for (let i = p + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      avgG = (avgG * 13 + Math.max(0, diff)) / 14;
      avgL = (avgL * 13 + Math.max(0, -diff)) / 14;
      rsi[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
    }
  }

  // MACD 12/26/9
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const sigLine = ema(macdLine, 9);
  const macd = macdLine.map((line, i) => ({
    line,
    signal: sigLine[i],
    hist: line - sigLine[i],
  }));

  // CCI 20
  const cci: Array<number | null> = candles.map((_, idx) => {
    const p = Math.min(20, idx + 1);
    if (p < 3) return null;
    const tpSlice = candles.slice(idx - p + 1, idx + 1).map((c) => (c.high + c.low + c.close) / 3);
    const mean = tpSlice.reduce((a, b) => a + b, 0) / tpSlice.length;
    const mad = tpSlice.reduce((s, v) => s + Math.abs(v - mean), 0) / tpSlice.length;
    const curTp = tpSlice[tpSlice.length - 1];
    return mad > 0 ? (curTp - mean) / (0.015 * mad) : 0;
  });

  // Stochastic 14/3
  const rawK = candles.map((c, idx) => {
    const win = candles.slice(Math.max(0, idx - 13), idx + 1);
    const hh = Math.max(...win.map((x) => x.high));
    const ll = Math.min(...win.map((x) => x.low));
    return hh === ll ? 50 : ((c.close - ll) / (hh - ll)) * 100;
  });
  const stoch = rawK.map((k, idx) => {
    if (idx < 2) return null;
    const d = (rawK[idx] + rawK[idx - 1] + rawK[idx - 2]) / 3;
    return { k, d };
  });

  return { rsi, macd, cci, stoch };
}

export function detectZigZagPivots(candles: FootprintCandle[], reversalPct = 0.25): ZigZagPivot[] {
  if (candles.length < 3) return [];
  const threshold = Math.max(0.02, reversalPct) / 100;
  const pivots: ZigZagPivot[] = [];
  let direction: 1 | -1 = candles[1].close >= candles[0].close ? 1 : -1;
  let extremeIdx = 0;
  let extremePrice = direction === 1 ? candles[0].high : candles[0].low;
  let legDelta = candles[0].delta;

  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    legDelta += c.delta;
    if (direction === 1) {
      if (c.high >= extremePrice) {
        extremePrice = c.high;
        extremeIdx = i;
      } else if ((extremePrice - c.low) / Math.max(1e-8, extremePrice) >= threshold) {
        pivots.push({
          candleIndex: extremeIdx,
          timeMs: candles[extremeIdx].openTimeMs,
          price: extremePrice,
          kind: 'HIGH',
          legDelta: Number(legDelta.toFixed(2)),
        });
        direction = -1;
        extremeIdx = i;
        extremePrice = c.low;
        legDelta = c.delta;
      }
    } else {
      if (c.low <= extremePrice) {
        extremePrice = c.low;
        extremeIdx = i;
      } else if ((c.high - extremePrice) / Math.max(1e-8, extremePrice) >= threshold) {
        pivots.push({
          candleIndex: extremeIdx,
          timeMs: candles[extremeIdx].openTimeMs,
          price: extremePrice,
          kind: 'LOW',
          legDelta: Number(legDelta.toFixed(2)),
        });
        direction = 1;
        extremeIdx = i;
        extremePrice = c.high;
        legDelta = c.delta;
      }
    }
  }

  pivots.push({
    candleIndex: extremeIdx,
    timeMs: candles[extremeIdx].openTimeMs,
    price: extremePrice,
    kind: direction === 1 ? 'HIGH' : 'LOW',
    legDelta: Number(legDelta.toFixed(2)),
  });

  return pivots;
}

export function detectImpulseFvgZones(candles: FootprintCandle[], minGapPct = 0.04): ImpulseFvgZone[] {
  if (candles.length < 3) return [];
  const zones: ImpulseFvgZone[] = [];
  const lastCandle = candles[candles.length - 1];

  for (let i = 1; i < candles.length - 1; i++) {
    const prev = candles[i - 1];
    const impulse = candles[i];
    const next = candles[i + 1];

    // Bullish 3-bar FVG: next.low > prev.high
    if (next.low > prev.high) {
      const gapPct = ((next.low - prev.high) / Math.max(1e-8, impulse.close)) * 100;
      if (gapPct >= minGapPct) {
        const mitigated = candles.slice(i + 2).some((f) => f.low <= prev.high);
        zones.push({
          id: `FVG-BULL-${impulse.openTimeMs}`,
          direction: 'BULLISH_FVG',
          startTimeMs: impulse.openTimeMs,
          endTimeMs: lastCandle.closeTimeMs,
          highPrice: next.low,
          lowPrice: prev.high,
          imbalanceRatio: impulse.sellVolume > 0 ? Number((impulse.buyVolume / impulse.sellVolume).toFixed(2)) : 3,
          mitigated,
        });
      }
    }

    // Bearish 3-bar FVG: next.high < prev.low
    if (next.high < prev.low) {
      const gapPct = ((prev.low - next.high) / Math.max(1e-8, impulse.close)) * 100;
      if (gapPct >= minGapPct) {
        const mitigated = candles.slice(i + 2).some((f) => f.high >= prev.low);
        zones.push({
          id: `FVG-BEAR-${impulse.openTimeMs}`,
          direction: 'BEARISH_FVG',
          startTimeMs: impulse.openTimeMs,
          endTimeMs: lastCandle.closeTimeMs,
          highPrice: prev.low,
          lowPrice: next.high,
          imbalanceRatio: impulse.buyVolume > 0 ? Number((impulse.sellVolume / impulse.buyVolume).toFixed(2)) : 3,
          mitigated,
        });
      }
    }
  }

  return zones;
}

export function detectZonerPriceZones(candles: FootprintCandle[]): ZonerPriceZone[] {
  if (candles.length < 4) return [];
  const avgVol = candles.reduce((s, c) => s + c.volume, 0) / candles.length;
  const zones: ZonerPriceZone[] = [];

  for (let i = 0; i < candles.length - 1; i++) {
    const c = candles[i];
    const next = candles[i + 1];
    if (c.volume < avgVol * 1.15) continue;

    if (c.delta < 0 && next.close < c.low) {
      zones.push({
        id: `SUP-${c.openTimeMs}`,
        kind: 'SUPPLY',
        topPrice: c.high,
        bottomPrice: Math.max(c.open, c.close),
        strengthVolume: Number(c.volume.toFixed(2)),
        originTimeMs: c.openTimeMs,
      });
    } else if (c.delta > 0 && next.close > c.high) {
      zones.push({
        id: `DEM-${c.openTimeMs}`,
        kind: 'DEMAND',
        topPrice: Math.min(c.open, c.close),
        bottomPrice: c.low,
        strengthVolume: Number(c.volume.toFixed(2)),
        originTimeMs: c.openTimeMs,
      });
    }
  }

  return zones.slice(-8);
}
