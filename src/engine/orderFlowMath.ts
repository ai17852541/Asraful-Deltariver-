import type {
  AbsorptionZone,
  AggressionSpikeEvent,
  DeltaAnalyticsSummary,
  DeltaDivergenceSignal,
  DeltaSeriesPoint,
  DevelopingProfilePoint,
  DiagonalImbalanceEvent,
  FootprintCandle,
  HistoricalProfileSession,
  LargeRestingOrder,
  LiquiditySweepEvent,
  LiquidityZone,
  OrderBookLevel,
  OrderBookSnapshot,
  PriceClusterLevel,
  ShortSignalCandidate,
  StackedImbalanceZone,
  VolumeImbalanceSummary,
  VolumeProfileMode,
  VolumeProfileNode,
  VolumeProfileSummary,
} from '../types/trading.ts';

export function calculateClusterDelta(bidVolume: number, askVolume: number): number {
  return Number((askVolume - bidVolume).toFixed(6));
}

export function calculateCumulativeVolumeDelta(candles: Pick<FootprintCandle, 'delta'>[]): number[] {
  let running = 0;
  return candles.map((candle) => {
    running = Number((running + candle.delta).toFixed(6));
    return running;
  });
}

export function enrichClustersWithImbalances(
  clusters: PriceClusterLevel[],
  imbalanceRatioThreshold = 3.0,
  minLevelVolume = 1
): PriceClusterLevel[] {
  const sorted = [...clusters].sort((a, b) => a.price - b.price);

  return sorted.map((cur, idx) => {
    const lower = idx > 0 ? sorted[idx - 1] : null;
    const upper = idx < sorted.length - 1 ? sorted[idx + 1] : null;

    const buyRatio = lower
      ? lower.bidVolume > 0
        ? Number((cur.askVolume / lower.bidVolume).toFixed(2))
        : cur.askVolume >= minLevelVolume
          ? imbalanceRatioThreshold
          : 0
      : 0;

    const sellRatio = upper
      ? upper.askVolume > 0
        ? Number((cur.bidVolume / upper.askVolume).toFixed(2))
        : cur.bidVolume >= minLevelVolume
          ? imbalanceRatioThreshold
          : 0
      : 0;

    const buyImbalance = Boolean(lower && cur.askVolume >= minLevelVolume && buyRatio >= imbalanceRatioThreshold);
    const sellImbalance = Boolean(upper && cur.bidVolume >= minLevelVolume && sellRatio >= imbalanceRatioThreshold);

    let horizontalImbalance: 'BUY' | 'SELL' | 'NONE' = 'NONE';
    if (cur.totalVolume >= minLevelVolume) {
      if (cur.bidVolume === 0 && cur.askVolume >= minLevelVolume * 2) {
        horizontalImbalance = 'BUY';
      } else if (cur.askVolume === 0 && cur.bidVolume >= minLevelVolume * 2) {
        horizontalImbalance = 'SELL';
      } else if (cur.bidVolume > 0 && cur.askVolume / cur.bidVolume >= imbalanceRatioThreshold) {
        horizontalImbalance = 'BUY';
      } else if (cur.askVolume > 0 && cur.bidVolume / cur.askVolume >= imbalanceRatioThreshold) {
        horizontalImbalance = 'SELL';
      }
    }

    const deltaPct = cur.totalVolume > 0 ? Number(((cur.delta / cur.totalVolume) * 100).toFixed(1)) : 0;

    return {
      ...cur,
      deltaPct,
      buyImbalance,
      sellImbalance,
      horizontalImbalance,
      buyRatio,
      sellRatio,
    };
  });
}

export function detectStackedImbalances(
  candleTimeMs: number,
  clusters: PriceClusterLevel[],
  imbalanceRatioThreshold = 3.0,
  minConsecutiveLevels = 3,
  minLevelVolume = 1
): StackedImbalanceZone[] {
  if (clusters.length < minConsecutiveLevels) {
    return [];
  }

  const sorted = [...clusters].sort((a, b) => a.price - b.price);
  const zones: StackedImbalanceZone[] = [];

  let buyRun: { price: number; ratio: number }[] = [];
  let sellRun: { price: number; ratio: number }[] = [];

  const flushRun = (run: { price: number; ratio: number }[], direction: 'BUY_STACK' | 'SELL_STACK') => {
    if (run.length >= minConsecutiveLevels) {
      zones.push({
        candleTimeMs,
        direction,
        startPrice: run[0].price,
        endPrice: run[run.length - 1].price,
        consecutiveLevels: run.length,
        maxRatio: Number(Math.max(...run.map((r) => r.ratio)).toFixed(2)),
      });
    }
  };

  for (let i = 1; i < sorted.length; i += 1) {
    const lower = sorted[i - 1];
    const upper = sorted[i];

    const buyRatio = lower.bidVolume > 0 ? upper.askVolume / lower.bidVolume : upper.askVolume >= minLevelVolume ? imbalanceRatioThreshold : 0;
    if (upper.askVolume >= minLevelVolume && buyRatio >= imbalanceRatioThreshold) {
      buyRun.push({ price: upper.price, ratio: buyRatio });
    } else {
      flushRun(buyRun, 'BUY_STACK');
      buyRun = [];
    }

    const sellRatio = upper.askVolume > 0 ? lower.bidVolume / upper.askVolume : lower.bidVolume >= minLevelVolume ? imbalanceRatioThreshold : 0;
    if (lower.bidVolume >= minLevelVolume && sellRatio >= imbalanceRatioThreshold) {
      sellRun.push({ price: lower.price, ratio: sellRatio });
    } else {
      flushRun(sellRun, 'SELL_STACK');
      sellRun = [];
    }
  }

  flushRun(buyRun, 'BUY_STACK');
  flushRun(sellRun, 'SELL_STACK');

  return zones;
}

export function analyzeFootprintImbalances(
  candles: FootprintCandle[],
  imbalanceRatioThreshold = 3.0,
  minConsecutiveLevels = 3,
  minLevelVolume = 1
): VolumeImbalanceSummary {
  const stackedZones: StackedImbalanceZone[] = [];
  const diagonalEvents: DiagonalImbalanceEvent[] = [];
  let diagonalBuyCount = 0;
  let diagonalSellCount = 0;
  let horizontalBuyCount = 0;
  let horizontalSellCount = 0;

  for (const candle of candles) {
    const enriched = enrichClustersWithImbalances(candle.clusters, imbalanceRatioThreshold, minLevelVolume);
    stackedZones.push(
      ...detectStackedImbalances(candle.openTimeMs, enriched, imbalanceRatioThreshold, minConsecutiveLevels, minLevelVolume)
    );

    for (let i = 0; i < enriched.length; i += 1) {
      const cur = enriched[i];
      if (cur.horizontalImbalance === 'BUY') horizontalBuyCount += 1;
      if (cur.horizontalImbalance === 'SELL') horizontalSellCount += 1;

      if (cur.buyImbalance && i > 0) {
        diagonalBuyCount += 1;
        diagonalEvents.push({
          candleTimeMs: candle.openTimeMs,
          price: cur.price,
          comparedPrice: enriched[i - 1].price,
          direction: 'DIAGONAL_BUY',
          ratio: cur.buyRatio ?? imbalanceRatioThreshold,
          dominantVolume: cur.askVolume,
          opposingVolume: enriched[i - 1].bidVolume,
        });
      }

      if (cur.sellImbalance && i < enriched.length - 1) {
        diagonalSellCount += 1;
        diagonalEvents.push({
          candleTimeMs: candle.openTimeMs,
          price: cur.price,
          comparedPrice: enriched[i + 1].price,
          direction: 'DIAGONAL_SELL',
          ratio: cur.sellRatio ?? imbalanceRatioThreshold,
          dominantVolume: cur.bidVolume,
          opposingVolume: enriched[i + 1].askVolume,
        });
      }
    }
  }

  return {
    diagonalBuyCount,
    diagonalSellCount,
    horizontalBuyCount,
    horizontalSellCount,
    stackedZones,
    diagonalEvents,
  };
}

export interface VolumeProfileOptions {
  mode?: VolumeProfileMode;
  rangeStartIdx?: number;
  rangeEndIdx?: number;
}

function computeCoreProfileLevels(
  candles: FootprintCandle[],
  targetPct: number
): {
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  totalVolume: number;
  buyVolumeTotal: number;
  sellVolumeTotal: number;
  valueAreaVolumePct: number;
  hvnPrices: number[];
  lvnPrices: number[];
  nodes: VolumeProfileNode[];
} {
  const bucketMap = new Map<number, { buyVolume: number; sellVolume: number }>();

  for (const candle of candles) {
    for (const cluster of candle.clusters) {
      const existing = bucketMap.get(cluster.price) || { buyVolume: 0, sellVolume: 0 };
      existing.buyVolume += cluster.askVolume;
      existing.sellVolume += cluster.bidVolume;
      bucketMap.set(cluster.price, existing);
    }
  }

  const levels = Array.from(bucketMap.entries())
    .map(([price, vols]) => ({
      price,
      buyVolume: Number(vols.buyVolume.toFixed(4)),
      sellVolume: Number(vols.sellVolume.toFixed(4)),
      volume: Number((vols.buyVolume + vols.sellVolume).toFixed(4)),
    }))
    .sort((a, b) => a.price - b.price);

  if (levels.length === 0) {
    return {
      pocPrice: 0,
      vahPrice: 0,
      valPrice: 0,
      totalVolume: 0,
      buyVolumeTotal: 0,
      sellVolumeTotal: 0,
      valueAreaVolumePct: 0,
      hvnPrices: [],
      lvnPrices: [],
      nodes: [],
    };
  }

  const totalVolume = levels.reduce((sum, lvl) => sum + lvl.volume, 0);
  const buyVolumeTotal = levels.reduce((sum, lvl) => sum + lvl.buyVolume, 0);
  const sellVolumeTotal = levels.reduce((sum, lvl) => sum + lvl.sellVolume, 0);

  let pocIndex = 0;
  for (let i = 1; i < levels.length; i += 1) {
    if (levels[i].volume > levels[pocIndex].volume) {
      pocIndex = i;
    }
  }

  const pocPrice = levels[pocIndex].price;
  const maxNodeVol = levels[pocIndex].volume;
  const targetVolume = totalVolume * targetPct;

  // Documented bilateral step-expansion algorithm from POC:
  // Expand outward 1 bin at a time choosing whichever adjacent side has higher volume
  // until accumulated volume >= targetPct (default 70%) of total profile volume.
  let lowIdx = pocIndex;
  let highIdx = pocIndex;
  let accumulated = levels[pocIndex].volume;

  while (accumulated < targetVolume && (lowIdx > 0 || highIdx < levels.length - 1)) {
    const downVol = lowIdx > 0 ? levels[lowIdx - 1].volume : -1;
    const upVol = highIdx < levels.length - 1 ? levels[highIdx + 1].volume : -1;

    if (upVol >= downVol) {
      highIdx += 1;
      accumulated += levels[highIdx].volume;
    } else {
      lowIdx -= 1;
      accumulated += levels[lowIdx].volume;
    }
  }

  const meanVolume = totalVolume / levels.length;
  const hvnThreshold = meanVolume * 1.35;
  const lvnThreshold = meanVolume * 0.55;

  const hvnPrices: number[] = [];
  const lvnPrices: number[] = [];

  const nodes: VolumeProfileNode[] = levels.map((lvl, idx) => {
    let classification: VolumeProfileNode['classification'] = 'NORMAL';
    if (lvl.price === pocPrice) {
      classification = 'POC';
    } else if (lvl.volume >= hvnThreshold) {
      classification = 'HVN';
      hvnPrices.push(lvl.price);
    } else if (lvl.volume <= lvnThreshold) {
      classification = 'LVN';
      lvnPrices.push(lvl.price);
    }
    return {
      price: lvl.price,
      volume: lvl.volume,
      buyVolume: lvl.buyVolume,
      sellVolume: lvl.sellVolume,
      heatIntensity: maxNodeVol > 0 ? Number((lvl.volume / maxNodeVol).toFixed(3)) : 0,
      classification,
      inValueArea: idx >= lowIdx && idx <= highIdx,
    };
  });

  return {
    pocPrice,
    vahPrice: levels[highIdx].price,
    valPrice: levels[lowIdx].price,
    totalVolume: Number(totalVolume.toFixed(4)),
    buyVolumeTotal: Number(buyVolumeTotal.toFixed(4)),
    sellVolumeTotal: Number(sellVolumeTotal.toFixed(4)),
    valueAreaVolumePct: totalVolume > 0 ? Number(((accumulated / totalVolume) * 100).toFixed(2)) : 0,
    hvnPrices,
    lvnPrices,
    nodes,
  };
}

export function calculateVolumeProfile(
  candles: FootprintCandle[],
  valueAreaTargetPct = 0.7,
  options: VolumeProfileOptions = {}
): VolumeProfileSummary {
  const clampedTarget = Math.max(0.5, Math.min(0.95, valueAreaTargetPct));
  const mode: VolumeProfileMode = options.mode ?? 'SESSION';

  if (candles.length === 0) {
    return {
      mode,
      pocPrice: 0,
      vahPrice: 0,
      valPrice: 0,
      totalVolume: 0,
      buyVolumeTotal: 0,
      sellVolumeTotal: 0,
      targetValueAreaPct: Number((clampedTarget * 100).toFixed(0)),
      valueAreaVolumePct: 0,
      hvnPrices: [],
      lvnPrices: [],
      nodes: [],
      developingSeries: [],
      historicalSessions: [],
    };
  }

  // Group all candles by UTC session date for Historical Profile
  const sessionBuckets = new Map<string, FootprintCandle[]>();
  for (const c of candles) {
    const dateKey = new Date(c.openTimeMs).toISOString().slice(0, 10);
    const list = sessionBuckets.get(dateKey) ?? [];
    list.push(c);
    sessionBuckets.set(dateKey, list);
  }

  const historicalSessions: HistoricalProfileSession[] = Array.from(sessionBuckets.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([sessionDateUtc, sessionCandles]) => {
      const core = computeCoreProfileLevels(sessionCandles, clampedTarget);
      return {
        sessionDateUtc,
        pocPrice: core.pocPrice,
        vahPrice: core.vahPrice,
        valPrice: core.valPrice,
        totalVolume: core.totalVolume,
      };
    });

  let scopedCandles = candles;
  if (mode === 'FIXED_RANGE') {
    const start = Math.max(0, options.rangeStartIdx ?? 0);
    const end = Math.min(candles.length - 1, options.rangeEndIdx ?? candles.length - 1);
    scopedCandles = candles.slice(Math.min(start, end), Math.max(start, end) + 1);
  } else if (mode === 'SESSION') {
    const latestDay = new Date(candles[candles.length - 1].openTimeMs).toISOString().slice(0, 10);
    scopedCandles = sessionBuckets.get(latestDay) ?? candles;
  }

  // Developing Volume Profile trajectory across scoped candles
  const developingSeries: DevelopingProfilePoint[] = [];
  for (let i = 0; i < scopedCandles.length; i += 1) {
    const prefixCore = computeCoreProfileLevels(scopedCandles.slice(0, i + 1), clampedTarget);
    if (prefixCore.pocPrice > 0) {
      developingSeries.push({
        openTimeMs: scopedCandles[i].openTimeMs,
        pocPrice: prefixCore.pocPrice,
        vahPrice: prefixCore.vahPrice,
        valPrice: prefixCore.valPrice,
        cumulativeVolume: prefixCore.totalVolume,
      });
    }
  }

  const core = computeCoreProfileLevels(scopedCandles, clampedTarget);
  return {
    mode,
    ...core,
    targetValueAreaPct: Number((clampedTarget * 100).toFixed(0)),
    developingSeries,
    historicalSessions,
  };
}

export function enrichOrderBookAnalytics(
  snapshot: Pick<
    OrderBookSnapshot,
    'exchange' | 'symbol' | 'timestampMs' | 'sequenceId' | 'syncStatus' | 'bestBid' | 'bestAsk' | 'spreadBps' | 'bids' | 'asks'
  >,
  prevSnapshot: OrderBookSnapshot | null = null,
  largeRestingThresholdUsd = 250_000
): OrderBookSnapshot {
  const prevBidMap = new Map<number, number>();
  const prevAskMap = new Map<number, number>();
  if (prevSnapshot) {
    for (const b of prevSnapshot.bids) prevBidMap.set(b.price, b.size);
    for (const a of prevSnapshot.asks) prevAskMap.set(a.price, a.size);
  }

  const bids: OrderBookLevel[] = snapshot.bids.map((lvl) => ({
    ...lvl,
    deltaSize: prevSnapshot ? Number((lvl.size - (prevBidMap.get(lvl.price) ?? 0)).toFixed(4)) : 0,
  }));
  const asks: OrderBookLevel[] = snapshot.asks.map((lvl) => ({
    ...lvl,
    deltaSize: prevSnapshot ? Number((lvl.size - (prevAskMap.get(lvl.price) ?? 0)).toFixed(4)) : 0,
  }));

  const bidDepthNotionalUsd = Math.round(bids.reduce((s, l) => s + l.notionalUsd, 0));
  const askDepthNotionalUsd = Math.round(asks.reduce((s, l) => s + l.notionalUsd, 0));
  const totalDepth = bidDepthNotionalUsd + askDepthNotionalUsd;
  const orderBookImbalance = totalDepth > 0 ? Number(((bidDepthNotionalUsd - askDepthNotionalUsd) / totalDepth).toFixed(3)) : 0;

  const top3Bid = bids.slice(0, 3).reduce((s, l) => s + l.notionalUsd, 0);
  const asksClosestFirst = [...asks].sort((a, b) => a.price - b.price);
  const top3Ask = asksClosestFirst.slice(0, 3).reduce((s, l) => s + l.notionalUsd, 0);

  const top3BidConcentrationPct = bidDepthNotionalUsd > 0 ? Number(((top3Bid / bidDepthNotionalUsd) * 100).toFixed(1)) : 0;
  const top3AskConcentrationPct = askDepthNotionalUsd > 0 ? Number(((top3Ask / askDepthNotionalUsd) * 100).toFixed(1)) : 0;

  const avgNotional = totalDepth / Math.max(1, bids.length + asks.length);
  const effectiveWallThreshold = Math.min(largeRestingThresholdUsd, Math.max(50_000, avgNotional * 2.1));

  const midPrice = (snapshot.bestBid + snapshot.bestAsk) / 2;
  const largeRestingOrders: LargeRestingOrder[] = [];

  for (const b of bids) {
    if (b.notionalUsd >= effectiveWallThreshold) {
      largeRestingOrders.push({
        price: b.price,
        side: 'BID_WALL',
        size: b.size,
        notionalUsd: b.notionalUsd,
        distanceBps: midPrice > 0 ? Number((((midPrice - b.price) / midPrice) * 10000).toFixed(1)) : 0,
        status: 'RESTING_LIQUIDITY',
      });
    }
  }
  for (const a of asksClosestFirst) {
    if (a.notionalUsd >= effectiveWallThreshold) {
      largeRestingOrders.push({
        price: a.price,
        side: 'ASK_WALL',
        size: a.size,
        notionalUsd: a.notionalUsd,
        distanceBps: midPrice > 0 ? Number((((a.price - midPrice) / midPrice) * 10000).toFixed(1)) : 0,
        status: 'RESTING_LIQUIDITY',
      });
    }
  }
  largeRestingOrders.sort((a, b) => b.notionalUsd - a.notionalUsd);

  const liquidityZones: LiquidityZone[] = [];
  if (bids.length >= 2) {
    const peakBid = bids.reduce((best, cur) => (cur.notionalUsd > best.notionalUsd ? cur : best), bids[0]);
    liquidityZones.push({
      side: 'BID_ZONE',
      startPrice: bids[bids.length - 1].price,
      endPrice: bids[0].price,
      totalNotionalUsd: bidDepthNotionalUsd,
      peakPrice: peakBid.price,
    });
  }
  if (asksClosestFirst.length >= 2) {
    const peakAsk = asksClosestFirst.reduce((best, cur) => (cur.notionalUsd > best.notionalUsd ? cur : best), asksClosestFirst[0]);
    liquidityZones.push({
      side: 'ASK_ZONE',
      startPrice: asksClosestFirst[0].price,
      endPrice: asksClosestFirst[asksClosestFirst.length - 1].price,
      totalNotionalUsd: askDepthNotionalUsd,
      peakPrice: peakAsk.price,
    });
  }

  return {
    ...snapshot,
    bids,
    asks,
    orderBookImbalance,
    bidDepthNotionalUsd,
    askDepthNotionalUsd,
    top3BidConcentrationPct,
    top3AskConcentrationPct,
    largeRestingOrders,
    liquidityZones,
  };
}

export function detectLiquiditySweep(
  prevBook: OrderBookSnapshot | null,
  nextBook: OrderBookSnapshot
): LiquiditySweepEvent | null {
  if (!prevBook || prevBook.symbol !== nextBook.symbol) return null;

  if (nextBook.bestAsk > prevBook.bestAsk) {
    const clearedLevels = prevBook.asks.filter((a) => a.price < nextBook.bestAsk);
    if (clearedLevels.length >= 2) {
      return {
        timestampMs: nextBook.timestampMs,
        direction: 'UPSIDE_SWEEP',
        clearedLevels: clearedLevels.length,
        priceFrom: prevBook.bestAsk,
        priceTo: nextBook.bestAsk,
        notionalClearedUsd: Math.round(clearedLevels.reduce((s, l) => s + l.notionalUsd, 0)),
      };
    }
  }

  if (nextBook.bestBid < prevBook.bestBid) {
    const clearedLevels = prevBook.bids.filter((b) => b.price > nextBook.bestBid);
    if (clearedLevels.length >= 2) {
      return {
        timestampMs: nextBook.timestampMs,
        direction: 'DOWNSIDE_SWEEP',
        clearedLevels: clearedLevels.length,
        priceFrom: prevBook.bestBid,
        priceTo: nextBook.bestBid,
        notionalClearedUsd: Math.round(clearedLevels.reduce((s, l) => s + l.notionalUsd, 0)),
      };
    }
  }

  return null;
}

export function detectBearishDeltaDivergence(candles: FootprintCandle[], lookback = 6): boolean {
  if (candles.length < lookback) return false;
  const recent = candles.slice(-lookback);
  const mid = Math.floor(recent.length / 2);
  const firstHalf = recent.slice(0, mid);
  const secondHalf = recent.slice(mid);

  const firstHigh = Math.max(...firstHalf.map((c) => c.high));
  const secondHigh = Math.max(...secondHalf.map((c) => c.high));
  const firstMaxCvd = Math.max(...firstHalf.map((c) => c.cvd));
  const secondMaxCvd = Math.max(...secondHalf.map((c) => c.cvd));

  return secondHigh > firstHigh && secondMaxCvd < firstMaxCvd;
}

export function detectDeltaDivergences(candles: FootprintCandle[], windowSize = 6): DeltaDivergenceSignal[] {
  if (candles.length < windowSize) return [];
  const signals: DeltaDivergenceSignal[] = [];

  for (let end = windowSize; end <= candles.length; end += 1) {
    const slice = candles.slice(end - windowSize, end);
    const mid = Math.floor(slice.length / 2);
    const first = slice.slice(0, mid);
    const second = slice.slice(mid);

    const firstHigh = Math.max(...first.map((c) => c.high));
    const secondHigh = Math.max(...second.map((c) => c.high));
    const firstMaxCvd = Math.max(...first.map((c) => c.cvd));
    const secondMaxCvd = Math.max(...second.map((c) => c.cvd));

    const latest = slice[slice.length - 1];

    if (secondHigh > firstHigh && secondMaxCvd < firstMaxCvd) {
      signals.push({
        candleTimeMs: latest.openTimeMs,
        type: 'BEARISH_DIVERGENCE',
        pricePrev: firstHigh,
        priceCurr: secondHigh,
        cvdPrev: Number(firstMaxCvd.toFixed(4)),
        cvdCurr: Number(secondMaxCvd.toFixed(4)),
      });
    }

    const firstLow = Math.min(...first.map((c) => c.low));
    const secondLow = Math.min(...second.map((c) => c.low));
    const firstMinCvd = Math.min(...first.map((c) => c.cvd));
    const secondMinCvd = Math.min(...second.map((c) => c.cvd));

    if (secondLow < firstLow && secondMinCvd > firstMinCvd) {
      signals.push({
        candleTimeMs: latest.openTimeMs,
        type: 'BULLISH_DIVERGENCE',
        pricePrev: firstLow,
        priceCurr: secondLow,
        cvdPrev: Number(firstMinCvd.toFixed(4)),
        cvdCurr: Number(secondMinCvd.toFixed(4)),
      });
    }
  }

  return signals;
}

export function computeDeltaAnalytics(
  candles: FootprintCandle[],
  rollingWindow = 10,
  zScoreThreshold = 1.5
): DeltaAnalyticsSummary {
  if (candles.length === 0) {
    return {
      cumulativeCvd: 0,
      sessionCvd: 0,
      rollingCvd: 0,
      rollingWindow,
      deltaZScore: 0,
      deltaMomentum: 0,
      aggressionBias: 'UNAVAILABLE',
      buyerAggressionPct: 0,
      sellerAggressionPct: 0,
      divergences: [],
      aggressionEvents: [],
      series: [],
    };
  }

  const safeWindow = Math.max(2, rollingWindow);
  const series: DeltaSeriesPoint[] = [];
  const aggressionEvents: AggressionSpikeEvent[] = [];

  let cumulativeCvd = 0;
  let sessionCvd = 0;
  let activeUtcDay = '';

  const getUtcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const day = getUtcDay(c.openTimeMs);
    if (day !== activeUtcDay) {
      activeUtcDay = day;
      sessionCvd = 0;
    }

    cumulativeCvd = Number((cumulativeCvd + c.delta).toFixed(6));
    sessionCvd = Number((sessionCvd + c.delta).toFixed(6));

    const rollingSlice = candles.slice(Math.max(0, i - safeWindow + 1), i + 1);
    const rollingCvd = Number(rollingSlice.reduce((sum, item) => sum + item.delta, 0).toFixed(6));

    // Delta Z-Score over rolling window
    const deltas = rollingSlice.map((item) => item.delta);
    const mean = deltas.reduce((s, v) => s + v, 0) / deltas.length;
    const variance = deltas.reduce((s, v) => s + (v - mean) ** 2, 0) / deltas.length;
    const stdDev = Math.sqrt(variance);
    const deltaZScore = stdDev > 0 ? Number(((c.delta - mean) / stdDev).toFixed(3)) : 0;

    // Delta Momentum: short 3-bar delta mean minus rolling baseline mean
    const fastSlice = candles.slice(Math.max(0, i - 2), i + 1);
    const fastMean = fastSlice.reduce((s, item) => s + item.delta, 0) / fastSlice.length;
    const deltaMomentum = Number((fastMean - mean).toFixed(4));

    series.push({
      openTimeMs: c.openTimeMs,
      delta: c.delta,
      cumulativeCvd,
      sessionCvd,
      rollingCvd,
      deltaZScore,
      deltaMomentum,
    });

    if (Math.abs(deltaZScore) >= zScoreThreshold && c.volume > 0) {
      const buyRatioPct = Number(((c.buyVolume / c.volume) * 100).toFixed(1));
      aggressionEvents.push({
        candleTimeMs: c.openTimeMs,
        dominantSide: deltaZScore >= 0 ? 'AGGRESSIVE_BUYERS' : 'AGGRESSIVE_SELLERS',
        delta: c.delta,
        zScore: deltaZScore,
        buyRatioPct,
        closePrice: c.close,
      });
    }
  }

  const totalBuy = candles.reduce((s, c) => s + c.buyVolume, 0);
  const totalSell = candles.reduce((s, c) => s + c.sellVolume, 0);
  const totalVol = totalBuy + totalSell;

  const buyerAggressionPct = totalVol > 0 ? Number(((totalBuy / totalVol) * 100).toFixed(1)) : 0;
  const sellerAggressionPct = totalVol > 0 ? Number(((totalSell / totalVol) * 100).toFixed(1)) : 0;

  let aggressionBias: DeltaAnalyticsSummary['aggressionBias'] = 'BALANCED';
  if (totalVol === 0) {
    aggressionBias = 'UNAVAILABLE';
  } else if (buyerAggressionPct >= 54) {
    aggressionBias = 'AGGRESSIVE_BUYERS';
  } else if (sellerAggressionPct >= 54) {
    aggressionBias = 'AGGRESSIVE_SELLERS';
  }

  // Ensure divergence uses computed cumulativeCvd
  const normalizedCandles = candles.map((c, idx) => ({
    ...c,
    cvd: series[idx].cumulativeCvd,
  }));
  const divergences = detectDeltaDivergences(normalizedCandles, Math.min(6, candles.length));
  const latest = series[series.length - 1];

  return {
    cumulativeCvd: latest.cumulativeCvd,
    sessionCvd: latest.sessionCvd,
    rollingCvd: latest.rollingCvd,
    rollingWindow: safeWindow,
    deltaZScore: latest.deltaZScore,
    deltaMomentum: latest.deltaMomentum,
    aggressionBias,
    buyerAggressionPct,
    sellerAggressionPct,
    divergences,
    aggressionEvents: aggressionEvents.reverse(),
    series,
  };
}

export function buildHistoricalReplaySlice(
  candles: FootprintCandle[],
  frameIndex: number
): FootprintCandle[] {
  if (candles.length === 0) return [];
  const clamped = Math.max(1, Math.min(candles.length, Math.floor(frameIndex)));
  return candles.slice(0, clamped);
}

export function detectAbsorptionZones(candles: FootprintCandle[], minVolumeMultiplier = 1.6): AbsorptionZone[] {
  if (candles.length < 3) return [];
  const avgVol = candles.reduce((sum, c) => sum + c.volume, 0) / candles.length;
  const zones: AbsorptionZone[] = [];

  for (const candle of candles) {
    const bodyMovePct = candle.open > 0 ? (Math.abs(candle.close - candle.open) / candle.open) * 100 : 0;
    if (candle.volume >= avgVol * minVolumeMultiplier && bodyMovePct <= 0.12) {
      if (candle.delta > 0 && candle.close <= candle.open) {
        zones.push({
          candleTimeMs: candle.openTimeMs,
          price: candle.pocPrice,
          absorbedSide: 'BUY_ABSORBED_AT_ASK',
          volume: candle.volume,
          delta: candle.delta,
          priceDisplacementPct: Number(bodyMovePct.toFixed(4)),
        });
      } else if (candle.delta < 0 && candle.close >= candle.open) {
        zones.push({
          candleTimeMs: candle.openTimeMs,
          price: candle.pocPrice,
          absorbedSide: 'SELL_ABSORBED_AT_BID',
          volume: candle.volume,
          delta: candle.delta,
          priceDisplacementPct: Number(bodyMovePct.toFixed(4)),
        });
      }
    }
  }
  return zones;
}

export interface ShortPolicyValidationResult {
  valid: boolean;
  riskRewardRatio: number;
  reasons: string[];
}

export function validateShortSignalPolicy(
  candidate: Pick<
    ShortSignalCandidate,
    'direction' | 'timeframe' | 'compositeScore' | 'entryPrice' | 'stopLoss' | 'takeProfit1' | 'recommendedLeverage' | 'autoExecution'
  >
): ShortPolicyValidationResult {
  const reasons: string[] = [];

  if (candidate.direction !== 'SHORT') {
    reasons.push('Signal direction must be SHORT only.');
  }
  if (candidate.timeframe !== '15m' && candidate.timeframe !== '1h') {
    reasons.push('Timeframe must be 15m or 1h.');
  }
  if (candidate.compositeScore < 80) {
    reasons.push(`Composite score ${candidate.compositeScore} is below minimum 80/100.`);
  }
  if (candidate.recommendedLeverage > 15 || candidate.recommendedLeverage < 1) {
    reasons.push(`Recommended leverage ${candidate.recommendedLeverage}x exceeds maximum 15x limit.`);
  }
  if (candidate.stopLoss <= candidate.entryPrice) {
    reasons.push('SHORT stop-loss must be strictly above entry price.');
  }
  if (candidate.takeProfit1 >= candidate.entryPrice) {
    reasons.push('SHORT take-profit must be strictly below entry price.');
  }
  if (candidate.autoExecution !== false) {
    reasons.push('Automatic order execution is strictly prohibited.');
  }

  const risk = candidate.stopLoss - candidate.entryPrice;
  const reward = candidate.entryPrice - candidate.takeProfit1;
  const riskRewardRatio = risk > 0 && reward > 0 ? Number((reward / risk).toFixed(2)) : 0;

  if (riskRewardRatio < 2) {
    reasons.push(`Risk-reward ratio 1:${riskRewardRatio} is below minimum 1:2.`);
  }

  return {
    valid: reasons.length === 0,
    riskRewardRatio,
    reasons,
  };
}

export function aggregateCandlesByFactor(
  candles: FootprintCandle[],
  factor = 4
): FootprintCandle[] {
  if (candles.length === 0 || factor <= 1) return candles;
  const result: FootprintCandle[] = [];
  for (let i = 0; i < candles.length; i += factor) {
    const chunk = candles.slice(i, i + factor);
    if (chunk.length === 0) continue;
    const clusterMap = new Map<number, { bidVolume: number; askVolume: number }>();
    let buyVolume = 0;
    let sellVolume = 0;
    for (const c of chunk) {
      buyVolume += c.buyVolume;
      sellVolume += c.sellVolume;
      for (const cl of c.clusters) {
        const cur = clusterMap.get(cl.price) ?? { bidVolume: 0, askVolume: 0 };
        cur.bidVolume += cl.bidVolume;
        cur.askVolume += cl.askVolume;
        clusterMap.set(cl.price, cur);
      }
    }
    const clusters = Array.from(clusterMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([price, v]) => {
        const totalVolume = Number((v.bidVolume + v.askVolume).toFixed(4));
        const delta = calculateClusterDelta(v.bidVolume, v.askVolume);
        return {
          price,
          bidVolume: Number(v.bidVolume.toFixed(4)),
          askVolume: Number(v.askVolume.toFixed(4)),
          totalVolume,
          delta,
          buyImbalance: false,
          sellImbalance: false,
        };
      });
    const pocCluster = clusters.reduce((best, cur) => (cur.totalVolume > best.totalVolume ? cur : best), clusters[0]);
    const volume = Number((buyVolume + sellVolume).toFixed(4));
    result.push({
      openTimeMs: chunk[0].openTimeMs,
      closeTimeMs: chunk[chunk.length - 1].closeTimeMs,
      open: chunk[0].open,
      high: Math.max(...chunk.map((c) => c.high)),
      low: Math.min(...chunk.map((c) => c.low)),
      close: chunk[chunk.length - 1].close,
      volume,
      buyVolume: Number(buyVolume.toFixed(4)),
      sellVolume: Number(sellVolume.toFixed(4)),
      delta: calculateClusterDelta(sellVolume, buyVolume),
      cvd: chunk[chunk.length - 1].cvd,
      pocPrice: pocCluster ? pocCluster.price : chunk[chunk.length - 1].pocPrice,
      clusters,
    });
  }
  return result;
}

export function detectMarketStructure(
  candles: FootprintCandle[],
  pivotLookback = 2
): {
  bias: 'BEARISH' | 'BULLISH' | 'NEUTRAL';
  events: Array<{ timestampMs: number; type: 'BOS' | 'CHoCH'; bias: 'BEARISH' | 'BULLISH'; levelPrice: number }>;
  lastSwingHigh: number | null;
  lastSwingLow: number | null;
} {
  if (candles.length < pivotLookback * 2 + 2) {
    return { bias: 'NEUTRAL', events: [], lastSwingHigh: null, lastSwingLow: null };
  }

  let currentBias: 'BEARISH' | 'BULLISH' | 'NEUTRAL' = 'NEUTRAL';
  let confirmedSwingHigh: number | null = null;
  let confirmedSwingLow: number | null = null;
  const events: Array<{ timestampMs: number; type: 'BOS' | 'CHoCH'; bias: 'BEARISH' | 'BULLISH'; levelPrice: number }> = [];

  for (let bar = pivotLookback * 2; bar < candles.length; bar += 1) {
    // Strictly causal: pivot at idx is only confirmed once `pivotLookback` subsequent bars have closed
    const idx = bar - pivotLookback;
    const pivot = candles[idx];
    let isSwingHigh = true;
    let isSwingLow = true;

    for (let offset = 1; offset <= pivotLookback; offset += 1) {
      if (candles[idx - offset].high >= pivot.high || candles[idx + offset].high > pivot.high) {
        isSwingHigh = false;
      }
      if (candles[idx - offset].low <= pivot.low || candles[idx + offset].low < pivot.low) {
        isSwingLow = false;
      }
    }

    if (isSwingHigh) confirmedSwingHigh = pivot.high;
    if (isSwingLow) confirmedSwingLow = pivot.low;

    const cur = candles[bar];
    if (confirmedSwingLow !== null && cur.close < confirmedSwingLow) {
      const evType: 'BOS' | 'CHoCH' = currentBias === 'BULLISH' ? 'CHoCH' : 'BOS';
      events.push({
        timestampMs: cur.closeTimeMs,
        type: evType,
        bias: 'BEARISH',
        levelPrice: confirmedSwingLow,
      });
      currentBias = 'BEARISH';
      confirmedSwingLow = cur.low;
    } else if (confirmedSwingHigh !== null && cur.close > confirmedSwingHigh) {
      const evType: 'BOS' | 'CHoCH' = currentBias === 'BEARISH' ? 'CHoCH' : 'BOS';
      events.push({
        timestampMs: cur.closeTimeMs,
        type: evType,
        bias: 'BULLISH',
        levelPrice: confirmedSwingHigh,
      });
      currentBias = 'BULLISH';
      confirmedSwingHigh = cur.high;
    }
  }

  return {
    bias: currentBias,
    events,
    lastSwingHigh: confirmedSwingHigh,
    lastSwingLow: confirmedSwingLow,
  };
}
