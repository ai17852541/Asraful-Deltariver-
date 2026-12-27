import type {
  FootprintCandle,
  LargeTradeEvent,
  OrderBookLevel,
  OrderBookSnapshot,
} from '../types/trading.ts';

// ---------------------------------------------------------------------------
// 1. VoLO — Volume of Limit Orders (Strictly Resting L2 Liquidity, NOT Executed)
// ---------------------------------------------------------------------------
export interface VoloSummary {
  dataKind: 'RESTING_LIMIT_LIQUIDITY_ONLY';
  disclaimer: string;
  available: boolean;
  totalBidNotionalUsd: number;
  totalAskNotionalUsd: number;
  totalRestingNotionalUsd: number;
  bidSharePct: number;
  askSharePct: number;
  avgBidLevelSize: number;
  avgAskLevelSize: number;
  avgBidLevelNotionalUsd: number;
  avgAskLevelNotionalUsd: number;
  bidLevelCount: number;
  askLevelCount: number;
  dominantSide: 'BID_DOMINANT' | 'ASK_DOMINANT' | 'BALANCED';
  topWallPrice: number | null;
  topWallNotionalUsd: number;
  topWallSide: 'BID' | 'ASK' | null;
  singleOrderDataStatus: 'DATA UNAVAILABLE';
  avgOrderSizeStatus: 'DATA UNAVAILABLE';
  l2LimitationNote: string;
}

export function computeVoloSummary(orderBook: OrderBookSnapshot | null): VoloSummary {
  const disclaimer =
    'RESTING LIMIT ORDERS ONLY — Visible L2 order-book depth, NOT guaranteed or executed trade volume.';
  const l2LimitationNote =
    'DATA UNAVAILABLE: Official public L2 feeds aggregate orders by price level (no L3 individual order IDs or per-level order counts).';

  if (!orderBook || (orderBook.bids.length === 0 && orderBook.asks.length === 0)) {
    return {
      dataKind: 'RESTING_LIMIT_LIQUIDITY_ONLY',
      disclaimer,
      available: false,
      totalBidNotionalUsd: 0,
      totalAskNotionalUsd: 0,
      totalRestingNotionalUsd: 0,
      bidSharePct: 50,
      askSharePct: 50,
      avgBidLevelSize: 0,
      avgAskLevelSize: 0,
      avgBidLevelNotionalUsd: 0,
      avgAskLevelNotionalUsd: 0,
      bidLevelCount: 0,
      askLevelCount: 0,
      dominantSide: 'BALANCED',
      topWallPrice: null,
      topWallNotionalUsd: 0,
      topWallSide: null,
      singleOrderDataStatus: 'DATA UNAVAILABLE',
      avgOrderSizeStatus: 'DATA UNAVAILABLE',
      l2LimitationNote,
    };
  }

  const bidNotional = orderBook.bids.reduce((s, l) => s + l.notionalUsd, 0);
  const askNotional = orderBook.asks.reduce((s, l) => s + l.notionalUsd, 0);
  const totalNotional = bidNotional + askNotional;
  const bidSizeSum = orderBook.bids.reduce((s, l) => s + l.size, 0);
  const askSizeSum = orderBook.asks.reduce((s, l) => s + l.size, 0);
  const bidCnt = orderBook.bids.length;
  const askCnt = orderBook.asks.length;

  let topWallPrice: number | null = null;
  let topWallNotionalUsd = 0;
  let topWallSide: 'BID' | 'ASK' | null = null;

  for (const b of orderBook.bids) {
    if (b.notionalUsd > topWallNotionalUsd) {
      topWallNotionalUsd = b.notionalUsd;
      topWallPrice = b.price;
      topWallSide = 'BID';
    }
  }
  for (const a of orderBook.asks) {
    if (a.notionalUsd > topWallNotionalUsd) {
      topWallNotionalUsd = a.notionalUsd;
      topWallPrice = a.price;
      topWallSide = 'ASK';
    }
  }

  const bidSharePct = totalNotional > 0 ? Number(((bidNotional / totalNotional) * 100).toFixed(1)) : 50;
  const askSharePct = Number((100 - bidSharePct).toFixed(1));
  const dominantSide: VoloSummary['dominantSide'] =
    bidSharePct >= 56 ? 'BID_DOMINANT' : askSharePct >= 56 ? 'ASK_DOMINANT' : 'BALANCED';

  return {
    dataKind: 'RESTING_LIMIT_LIQUIDITY_ONLY',
    disclaimer,
    available: true,
    totalBidNotionalUsd: Math.round(bidNotional),
    totalAskNotionalUsd: Math.round(askNotional),
    totalRestingNotionalUsd: Math.round(totalNotional),
    bidSharePct,
    askSharePct,
    avgBidLevelSize: bidCnt > 0 ? Number((bidSizeSum / bidCnt).toFixed(4)) : 0,
    avgAskLevelSize: askCnt > 0 ? Number((askSizeSum / askCnt).toFixed(4)) : 0,
    avgBidLevelNotionalUsd: bidCnt > 0 ? Math.round(bidNotional / bidCnt) : 0,
    avgAskLevelNotionalUsd: askCnt > 0 ? Math.round(askNotional / askCnt) : 0,
    bidLevelCount: bidCnt,
    askLevelCount: askCnt,
    dominantSide,
    topWallPrice,
    topWallNotionalUsd: Math.round(topWallNotionalUsd),
    topWallSide,
    singleOrderDataStatus: 'DATA UNAVAILABLE',
    avgOrderSizeStatus: 'DATA UNAVAILABLE',
    l2LimitationNote,
  };
}

// ---------------------------------------------------------------------------
// 2. Maximum Delta per Candle & Maximum Volume per Bar
// ---------------------------------------------------------------------------
export interface BarExtremesSummary {
  maxBarVolume: number;
  maxBarVolumeTimeMs: number | null;
  maxPositiveDelta: number;
  maxNegativeDelta: number;
  maxAbsDelta: number;
  maxClusterVolume: number;
  maxClusterPrice: number | null;
  avgBarVolume: number;
  isCurrentVolumeSpike: boolean;
}

export function computeBarExtremes(candles: FootprintCandle[]): BarExtremesSummary {
  if (candles.length === 0) {
    return {
      maxBarVolume: 0,
      maxBarVolumeTimeMs: null,
      maxPositiveDelta: 0,
      maxNegativeDelta: 0,
      maxAbsDelta: 0,
      maxClusterVolume: 0,
      maxClusterPrice: null,
      avgBarVolume: 0,
      isCurrentVolumeSpike: false,
    };
  }

  let maxBarVolume = 0;
  let maxBarVolumeTimeMs: number | null = null;
  let maxPositiveDelta = 0;
  let maxNegativeDelta = 0;
  let maxAbsDelta = 0;
  let maxClusterVolume = 0;
  let maxClusterPrice: number | null = null;
  let volSum = 0;

  for (const c of candles) {
    volSum += c.volume;
    if (c.volume >= maxBarVolume) {
      maxBarVolume = c.volume;
      maxBarVolumeTimeMs = c.openTimeMs;
    }
    if (c.buySellVolumeAvailable !== false) {
      if (c.delta > maxPositiveDelta) maxPositiveDelta = c.delta;
      if (c.delta < maxNegativeDelta) maxNegativeDelta = c.delta;
      if (Math.abs(c.delta) > maxAbsDelta) maxAbsDelta = Math.abs(c.delta);
    }
    for (const cl of c.clusters) {
      if (cl.totalVolume > maxClusterVolume) {
        maxClusterVolume = cl.totalVolume;
        maxClusterPrice = cl.price;
      }
    }
  }

  const avgBarVolume = volSum / candles.length;
  const last = candles[candles.length - 1];
  return {
    maxBarVolume: Number(maxBarVolume.toFixed(4)),
    maxBarVolumeTimeMs,
    maxPositiveDelta: Number(maxPositiveDelta.toFixed(4)),
    maxNegativeDelta: Number(maxNegativeDelta.toFixed(4)),
    maxAbsDelta: Number(maxAbsDelta.toFixed(4)),
    maxClusterVolume: Number(maxClusterVolume.toFixed(4)),
    maxClusterPrice,
    avgBarVolume: Number(avgBarVolume.toFixed(4)),
    isCurrentVolumeSpike: avgBarVolume > 0 && last.volume >= avgBarVolume * 1.8,
  };
}

// ---------------------------------------------------------------------------
// 3. Local Range Analysis (Ruler / Selected Window)
// ---------------------------------------------------------------------------
export interface LocalRangeAnalysis {
  barCount: number;
  startTimeMs: number;
  endTimeMs: number;
  durationMinutes: number;
  startPrice: number;
  endPrice: number;
  highPrice: number;
  lowPrice: number;
  priceChange: number;
  priceChangePct: number;
  totalVolume: number;
  orderFlowAvailable: boolean;
  buyVolume: number;
  sellVolume: number;
  netDelta: number;
  deltaRatioPct: number;
  rangePocPrice: number | null;
}

export function analyzeLocalRange(
  candles: FootprintCandle[],
  t1Ms: number,
  t2Ms: number
): LocalRangeAnalysis | null {
  if (candles.length === 0) return null;
  const minT = Math.min(t1Ms, t2Ms);
  const maxT = Math.max(t1Ms, t2Ms);
  const slice = candles.filter((c) => c.closeTimeMs >= minT && c.openTimeMs <= maxT);
  if (slice.length === 0) return null;

  let highPrice = -Infinity;
  let lowPrice = Infinity;
  let totalVolume = 0;
  let buyVolume = 0;
  let sellVolume = 0;
  let netDelta = 0;
  let flowBars = 0;
  const clusterBuckets = new Map<number, number>();

  for (const c of slice) {
    highPrice = Math.max(highPrice, c.high);
    lowPrice = Math.min(lowPrice, c.low);
    totalVolume += c.volume;
    if (c.buySellVolumeAvailable !== false) {
      flowBars += 1;
      buyVolume += c.buyVolume;
      sellVolume += c.sellVolume;
      netDelta += c.delta;
    }
    for (const cl of c.clusters) {
      clusterBuckets.set(cl.price, (clusterBuckets.get(cl.price) ?? 0) + cl.totalVolume);
    }
  }

  let rangePocPrice: number | null = null;
  let pocVol = 0;
  for (const [price, vol] of clusterBuckets.entries()) {
    if (vol > pocVol) {
      pocVol = vol;
      rangePocPrice = price;
    }
  }

  const startPrice = slice[0].open;
  const endPrice = slice[slice.length - 1].close;
  const priceChange = endPrice - startPrice;
  const priceChangePct = startPrice > 0 ? (priceChange / startPrice) * 100 : 0;
  const orderFlowAvailable = flowBars > 0;
  const flowTotal = buyVolume + sellVolume;

  return {
    barCount: slice.length,
    startTimeMs: slice[0].openTimeMs,
    endTimeMs: slice[slice.length - 1].closeTimeMs,
    durationMinutes: Math.max(1, Math.round((slice[slice.length - 1].closeTimeMs - slice[0].openTimeMs) / 60_000)),
    startPrice,
    endPrice,
    highPrice,
    lowPrice,
    priceChange,
    priceChangePct: Number(priceChangePct.toFixed(3)),
    totalVolume: Number(totalVolume.toFixed(4)),
    orderFlowAvailable,
    buyVolume: Number(buyVolume.toFixed(4)),
    sellVolume: Number(sellVolume.toFixed(4)),
    netDelta: Number(netDelta.toFixed(4)),
    deltaRatioPct: orderFlowAvailable && flowTotal > 0 ? Number(((netDelta / flowTotal) * 100).toFixed(1)) : 0,
    rangePocPrice,
  };
}

// ---------------------------------------------------------------------------
// 4. Exhaustion Detection (Real Executed Delta / Volume Weakening at Extremes)
// ---------------------------------------------------------------------------
export interface ExhaustionZone {
  candleTimeMs: number;
  price: number;
  side: 'BUY_EXHAUSTION_HIGH' | 'SELL_EXHAUSTION_LOW';
  deltaPct: number;
  volumeRatioToPrev: number;
}

export function detectExhaustionZones(candles: FootprintCandle[], lookback = 5): ExhaustionZone[] {
  if (candles.length < lookback + 2) return [];
  const zones: ExhaustionZone[] = [];

  for (let i = lookback; i < candles.length; i += 1) {
    const cur = candles[i];
    const prev = candles[i - 1];
    if (cur.buySellVolumeAvailable === false || prev.buySellVolumeAvailable === false) continue;
    if (cur.volume <= 0 || prev.volume <= 0) continue;

    const win = candles.slice(i - lookback, i);
    const localHigh = Math.max(...win.map((c) => c.high));
    const localLow = Math.min(...win.map((c) => c.low));
    const volRatio = cur.volume / prev.volume;
    const deltaPct = (cur.delta / cur.volume) * 100;

    // Bearish buy exhaustion: prints new local high with weakening buy volume/delta
    if (cur.high >= localHigh && volRatio < 0.72 && cur.delta <= prev.delta * 0.5 && cur.close <= cur.open) {
      zones.push({
        candleTimeMs: cur.openTimeMs,
        price: cur.high,
        side: 'BUY_EXHAUSTION_HIGH',
        deltaPct: Number(deltaPct.toFixed(1)),
        volumeRatioToPrev: Number(volRatio.toFixed(2)),
      });
    }

    // Bullish sell exhaustion: prints new local low with weakening sell volume/delta
    if (cur.low <= localLow && volRatio < 0.72 && cur.delta >= prev.delta * 0.5 && cur.close >= cur.open) {
      zones.push({
        candleTimeMs: cur.openTimeMs,
        price: cur.low,
        side: 'SELL_EXHAUSTION_LOW',
        deltaPct: Number(deltaPct.toFixed(1)),
        volumeRatioToPrev: Number(volRatio.toFixed(2)),
      });
    }
  }
  return zones;
}

// ---------------------------------------------------------------------------
// 5. Big Trades Filter
// ---------------------------------------------------------------------------
export interface BigTradesFilter {
  side: 'ALL' | 'BUY' | 'SELL';
  minNotionalUsd: number;
  minQty: number;
}

export function filterBigTrades(
  trades: LargeTradeEvent[],
  filter: BigTradesFilter
): {
  trades: LargeTradeEvent[];
  buyNotionalUsd: number;
  sellNotionalUsd: number;
  netNotionalUsd: number;
} {
  const filtered = trades.filter((t) => {
    if (filter.side !== 'ALL' && t.side !== filter.side) return false;
    if (t.notionalUsd < filter.minNotionalUsd) return false;
    if (t.quantity < filter.minQty) return false;
    return true;
  });

  let buyNotionalUsd = 0;
  let sellNotionalUsd = 0;
  for (const t of filtered) {
    if (t.side === 'BUY') buyNotionalUsd += t.notionalUsd;
    else sellNotionalUsd += t.notionalUsd;
  }

  return {
    trades: filtered,
    buyNotionalUsd: Math.round(buyNotionalUsd),
    sellNotionalUsd: Math.round(sellNotionalUsd),
    netNotionalUsd: Math.round(buyNotionalUsd - sellNotionalUsd),
  };
}

// ---------------------------------------------------------------------------
// 6. Wilder ATR Series (for chart subchart)
// ---------------------------------------------------------------------------
export function computeAtrSeries(candles: FootprintCandle[], period = 14): Array<number | null> {
  if (candles.length === 0) return [];
  const p = Math.max(2, Math.floor(period));
  const trs: number[] = candles.map((c, i) => {
    if (i === 0) return c.high - c.low;
    const prevClose = candles[i - 1].close;
    return Math.max(c.high - c.low, Math.abs(c.high - prevClose), Math.abs(c.low - prevClose));
  });

  const out: Array<number | null> = candles.map(() => null);
  if (candles.length < p) return out;

  let atr = trs.slice(0, p).reduce((s, v) => s + v, 0) / p;
  out[p - 1] = atr;
  for (let i = p; i < candles.length; i += 1) {
    atr = (atr * (p - 1) + trs[i]) / p;
    out[i] = atr;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 7. Oscillator Divergences (MACD, RSI, CCI, Stochastic)
// ---------------------------------------------------------------------------
export type OscillatorKey = 'MACD' | 'RSI' | 'CCI' | 'STOCHASTIC';

export interface OscillatorDivergenceSignal {
  indicator: OscillatorKey;
  type: 'BEARISH' | 'BULLISH';
  startIdx: number;
  endIdx: number;
  startTimeMs: number;
  endTimeMs: number;
  startPrice: number;
  endPrice: number;
  startOscValue: number;
  endOscValue: number;
}

export function detectOscillatorDivergences(
  candles: FootprintCandle[],
  oscSeries: Array<number | null>,
  indicator: OscillatorKey,
  pivotRadius = 2
): OscillatorDivergenceSignal[] {
  const n = Math.min(candles.length, oscSeries.length);
  if (n < pivotRadius * 2 + 5) return [];

  const highs: number[] = [];
  const lows: number[] = [];

  for (let i = pivotRadius; i < n - pivotRadius; i += 1) {
    const osc = oscSeries[i];
    if (osc === null || !Number.isFinite(osc)) continue;

    let isHigh = true;
    let isLow = true;
    for (let k = i - pivotRadius; k <= i + pivotRadius; k += 1) {
      if (k === i) continue;
      if (candles[k].high >= candles[i].high) isHigh = false;
      if (candles[k].low <= candles[i].low) isLow = false;
    }
    if (isHigh) highs.push(i);
    if (isLow) lows.push(i);
  }

  const signals: OscillatorDivergenceSignal[] = [];

  for (let j = 1; j < highs.length; j += 1) {
    const a = highs[j - 1];
    const b = highs[j];
    const oscA = oscSeries[a];
    const oscB = oscSeries[b];
    if (oscA === null || oscB === null) continue;
    // Bearish divergence: higher price high, lower oscillator high
    if (candles[b].high > candles[a].high && oscB < oscA) {
      signals.push({
        indicator,
        type: 'BEARISH',
        startIdx: a,
        endIdx: b,
        startTimeMs: candles[a].openTimeMs,
        endTimeMs: candles[b].openTimeMs,
        startPrice: candles[a].high,
        endPrice: candles[b].high,
        startOscValue: Number(oscA.toFixed(2)),
        endOscValue: Number(oscB.toFixed(2)),
      });
    }
  }

  for (let j = 1; j < lows.length; j += 1) {
    const a = lows[j - 1];
    const b = lows[j];
    const oscA = oscSeries[a];
    const oscB = oscSeries[b];
    if (oscA === null || oscB === null) continue;
    // Bullish divergence: lower price low, higher oscillator low
    if (candles[b].low < candles[a].low && oscB > oscA) {
      signals.push({
        indicator,
        type: 'BULLISH',
        startIdx: a,
        endIdx: b,
        startTimeMs: candles[a].openTimeMs,
        endTimeMs: candles[b].openTimeMs,
        startPrice: candles[a].low,
        endPrice: candles[b].low,
        startOscValue: Number(oscA.toFixed(2)),
        endOscValue: Number(oscB.toFixed(2)),
      });
    }
  }

  return signals.sort((x, y) => x.endIdx - y.endIdx).slice(-12);
}

// ---------------------------------------------------------------------------
// 8. DOM Increment / Withdrawal / Total Volume Filters & Absorption
// ---------------------------------------------------------------------------
export interface DomLevelDiff {
  side: 'BID' | 'ASK';
  price: number;
  size: number;
  notionalUsd: number;
  deltaSize: number; // + = liquidity added (increment), - = liquidity removed (withdrawal)
  deltaNotionalUsd: number;
  status: 'INCREMENT' | 'WITHDRAWAL' | 'UNCHANGED' | 'NEW';
}

export interface DomFilterOptions {
  minTotalNotionalUsd?: number;
  minIncrementNotionalUsd?: number;
  minWithdrawalNotionalUsd?: number;
}

export interface DomAnalyticsResult {
  volo: VoloSummary;
  levels: DomLevelDiff[];
  totalIncrementNotionalUsd: number;
  totalWithdrawalNotionalUsd: number;
  absorptionEvents: Array<{
    side: 'BID_ABSORBING_SELLS' | 'ASK_ABSORBING_BUYS';
    price: number;
    restingNotionalUsd: number;
    incrementNotionalUsd: number;
  }>;
}

function mapLevelsByPrice(levels: OrderBookLevel[]): Map<number, OrderBookLevel> {
  const m = new Map<number, OrderBookLevel>();
  for (const l of levels) m.set(l.price, l);
  return m;
}

export function computeDomAnalytics(
  current: OrderBookSnapshot | null,
  previous: OrderBookSnapshot | null,
  filters: DomFilterOptions = {}
): DomAnalyticsResult {
  const volo = computeVoloSummary(current);
  if (!current) {
    return {
      volo,
      levels: [],
      totalIncrementNotionalUsd: 0,
      totalWithdrawalNotionalUsd: 0,
      absorptionEvents: [],
    };
  }

  const prevBids = mapLevelsByPrice(previous?.bids ?? []);
  const prevAsks = mapLevelsByPrice(previous?.asks ?? []);
  const curBidPrices = new Set(current.bids.map((b) => b.price));
  const curAskPrices = new Set(current.asks.map((a) => a.price));

  const rawDiffs: DomLevelDiff[] = [];
  let totalIncrementNotionalUsd = 0;
  let totalWithdrawalNotionalUsd = 0;

  const pushSide = (
    side: 'BID' | 'ASK',
    curList: OrderBookLevel[],
    prevMap: Map<number, OrderBookLevel>,
    curSet: Set<number>
  ) => {
    for (const lvl of curList) {
      const prev = prevMap.get(lvl.price);
      const deltaSize = prev ? lvl.size - prev.size : previous ? lvl.size : 0;
      const deltaNotional = prev ? lvl.notionalUsd - prev.notionalUsd : previous ? lvl.notionalUsd : 0;
      if (deltaNotional > 0) totalIncrementNotionalUsd += deltaNotional;
      if (deltaNotional < 0) totalWithdrawalNotionalUsd += Math.abs(deltaNotional);
      const status: DomLevelDiff['status'] = !prev
        ? previous
          ? 'NEW'
          : 'UNCHANGED'
        : deltaSize > 1e-8
          ? 'INCREMENT'
          : deltaSize < -1e-8
            ? 'WITHDRAWAL'
            : 'UNCHANGED';
      rawDiffs.push({
        side,
        price: lvl.price,
        size: lvl.size,
        notionalUsd: lvl.notionalUsd,
        deltaSize: Number(deltaSize.toFixed(4)),
        deltaNotionalUsd: Math.round(deltaNotional),
        status,
      });
    }

    if (previous) {
      for (const [price, prev] of prevMap.entries()) {
        if (!curSet.has(price)) {
          totalWithdrawalNotionalUsd += prev.notionalUsd;
          rawDiffs.push({
            side,
            price,
            size: 0,
            notionalUsd: 0,
            deltaSize: Number((-prev.size).toFixed(4)),
            deltaNotionalUsd: Math.round(-prev.notionalUsd),
            status: 'WITHDRAWAL',
          });
        }
      }
    }
  };

  pushSide('BID', current.bids, prevBids, curBidPrices);
  pushSide('ASK', current.asks, prevAsks, curAskPrices);

  const minTotal = Math.max(0, filters.minTotalNotionalUsd ?? 0);
  const minInc = Math.max(0, filters.minIncrementNotionalUsd ?? 0);
  const minWith = Math.max(0, filters.minWithdrawalNotionalUsd ?? 0);

  const filtered = rawDiffs.filter((d) => {
    if (d.notionalUsd < minTotal && d.status !== 'WITHDRAWAL') return false;
    if (minInc > 0 && d.deltaNotionalUsd < minInc) return false;
    if (minWith > 0 && d.deltaNotionalUsd > -minWith) return false;
    return true;
  });

  // Resting replenishment near touch = likely passive absorption candidate
  const absorptionEvents: DomAnalyticsResult['absorptionEvents'] = [];
  for (const d of rawDiffs) {
    if (d.status !== 'INCREMENT') continue;
    const avgSide = d.side === 'BID' ? volo.avgBidLevelNotionalUsd : volo.avgAskLevelNotionalUsd;
    if (avgSide > 0 && d.notionalUsd >= avgSide * 1.8 && d.deltaNotionalUsd >= avgSide * 0.45) {
      absorptionEvents.push({
        side: d.side === 'BID' ? 'BID_ABSORBING_SELLS' : 'ASK_ABSORBING_BUYS',
        price: d.price,
        restingNotionalUsd: Math.round(d.notionalUsd),
        incrementNotionalUsd: Math.round(d.deltaNotionalUsd),
      });
    }
  }

  return {
    volo,
    levels: filtered.sort((a, b) => Math.abs(b.deltaNotionalUsd) - Math.abs(a.deltaNotionalUsd)).slice(0, 40),
    totalIncrementNotionalUsd: Math.round(totalIncrementNotionalUsd),
    totalWithdrawalNotionalUsd: Math.round(totalWithdrawalNotionalUsd),
    absorptionEvents: absorptionEvents.slice(0, 6),
  };
}
