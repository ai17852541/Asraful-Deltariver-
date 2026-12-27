import {
  calculateClusterDelta,
  enrichClustersWithImbalances,
} from '../../../src/engine/orderFlowMath.ts';
import type {
  FootprintCandle,
  PriceClusterLevel,
  ScannerExchangeCode,
} from '../../../src/types/trading.ts';
import type { VerifiedExecutedTrade } from './executedTradeNormalizer.ts';

const TIMEFRAME_MS: Record<'15m' | '1h', number> = {
  '15m': 900_000,
  '1h': 3_600_000,
};

function tickStepForPrice(symbol: string, price: number): number {
  const s = symbol.toUpperCase();
  if (s.startsWith('BTC') || price >= 20_000) return 10;
  if (s.startsWith('ETH') || price >= 1_000) return 1;
  if (price >= 100) return 0.25;
  if (price >= 10) return 0.05;
  if (price >= 1) return 0.005;
  if (price >= 0.1) return 0.001;
  return 0.0001;
}

function quantize(price: number, tick: number): number {
  const bucket = Math.round(price / tick) * tick;
  const decimals = tick >= 1 ? 2 : tick >= 0.1 ? 2 : tick >= 0.01 ? 3 : tick >= 0.001 ? 4 : 6;
  return Number(bucket.toFixed(decimals));
}

interface MutableWsCandle {
  sourceExchange: ScannerExchangeCode;
  sourceEndpoint: string;
  openTimeMs: number;
  closeTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  cvd: number;
  pocPrice: number;
  tradeCount: number;
  lastExchangeEventTimeMs: number;
  lastLocalReceiveTimeMs: number;
  clusters: Map<number, { bidVolume: number; askVolume: number }>;
}

export interface PairOrderFlowStats {
  sourceExchange: ScannerExchangeCode;
  symbol: string;
  tradeCount: number;
  buyVolume: number;
  sellVolume: number;
  delta: number;
  cvd: number;
  lastPrice: number;
  lastTradeEventTimeMs: number;
  lastLocalReceiveTimeMs: number;
  sourceFeedUrl: string;
}

/**
 * Aggregates ONLY verified executed WebSocket trades into genuine price-level FootprintCandles,
 * Buy Volume, Sell Volume, Delta, and CVD. Never infers side from candle direction.
 */
export class MultiExchangeTradeAggregator {
  private readonly series = new Map<string, MutableWsCandle[]>();
  private readonly runningCvd = new Map<string, number>();
  private readonly pairStats = new Map<string, PairOrderFlowStats>();
  private readonly recentTrades = new Map<string, VerifiedExecutedTrade[]>();

  constructor(
    private readonly maxBarsPerSeries = 80,
    private readonly maxClustersPerBar = 160,
    private readonly maxRecentTradesPerPair = 60
  ) {}

  ingest(trade: VerifiedExecutedTrade): void {
    const tick = tickStepForPrice(trade.symbol, trade.price);
    const bucket = quantize(trade.price, tick);
    const signedQty = trade.aggressorSide === 'BUY' ? trade.quantity : -trade.quantity;

    for (const tf of ['15m', '1h'] as const) {
      const key = `${trade.sourceExchange}:${trade.symbol}:${tf}`;
      const step = TIMEFRAME_MS[tf];
      const openTimeMs = Math.floor(trade.exchangeEventTimeMs / step) * step;
      const closeTimeMs = openTimeMs + step - 1;

      const list = this.series.get(key) ?? [];
      let bar = list.find((b) => b.openTimeMs === openTimeMs);

      if (!bar) {
        bar = {
          sourceExchange: trade.sourceExchange,
          sourceEndpoint: trade.sourceFeedUrl,
          openTimeMs,
          closeTimeMs,
          open: trade.price,
          high: trade.price,
          low: trade.price,
          close: trade.price,
          volume: 0,
          buyVolume: 0,
          sellVolume: 0,
          delta: 0,
          cvd: this.runningCvd.get(key) ?? 0,
          pocPrice: bucket,
          tradeCount: 0,
          lastExchangeEventTimeMs: trade.exchangeEventTimeMs,
          lastLocalReceiveTimeMs: trade.localReceiveTimeMs,
          clusters: new Map(),
        };
        list.push(bar);
        list.sort((a, b) => a.openTimeMs - b.openTimeMs);
        if (list.length > this.maxBarsPerSeries) {
          list.splice(0, list.length - this.maxBarsPerSeries);
        }
        this.series.set(key, list);
      }

      bar.high = Math.max(bar.high, trade.price);
      bar.low = Math.min(bar.low, trade.price);
      bar.close = trade.price;
      bar.volume = Number((bar.volume + trade.quantity).toFixed(8));
      bar.tradeCount += 1;
      bar.lastExchangeEventTimeMs = Math.max(bar.lastExchangeEventTimeMs, trade.exchangeEventTimeMs);
      bar.lastLocalReceiveTimeMs = trade.localReceiveTimeMs;

      if (trade.aggressorSide === 'BUY') {
        bar.buyVolume = Number((bar.buyVolume + trade.quantity).toFixed(8));
      } else {
        bar.sellVolume = Number((bar.sellVolume + trade.quantity).toFixed(8));
      }
      bar.delta = Number((bar.buyVolume - bar.sellVolume).toFixed(8));

      const nextCvd = Number(((this.runningCvd.get(key) ?? 0) + signedQty).toFixed(8));
      this.runningCvd.set(key, nextCvd);
      bar.cvd = nextCvd;

      if (bar.clusters.has(bucket) || bar.clusters.size < this.maxClustersPerBar) {
        const lvl = bar.clusters.get(bucket) ?? { bidVolume: 0, askVolume: 0 };
        if (trade.aggressorSide === 'BUY') {
          lvl.askVolume = Number((lvl.askVolume + trade.quantity).toFixed(8));
        } else {
          lvl.bidVolume = Number((lvl.bidVolume + trade.quantity).toFixed(8));
        }
        bar.clusters.set(bucket, lvl);
      }

      // Recompute POC strictly from real trade cluster volumes
      let poc = bucket;
      let pocVol = -1;
      for (const [p, c] of bar.clusters.entries()) {
        const tot = c.bidVolume + c.askVolume;
        if (tot > pocVol) {
          pocVol = tot;
          poc = p;
        }
      }
      bar.pocPrice = poc;
    }

    const pairKey = `${trade.sourceExchange}:${trade.symbol}`;
    const prev = this.pairStats.get(pairKey);
    const buyVol = Number(((prev?.buyVolume ?? 0) + (trade.aggressorSide === 'BUY' ? trade.quantity : 0)).toFixed(8));
    const sellVol = Number(((prev?.sellVolume ?? 0) + (trade.aggressorSide === 'SELL' ? trade.quantity : 0)).toFixed(8));
    const delta = Number((buyVol - sellVol).toFixed(8));
    this.pairStats.set(pairKey, {
      sourceExchange: trade.sourceExchange,
      symbol: trade.symbol,
      tradeCount: (prev?.tradeCount ?? 0) + 1,
      buyVolume: buyVol,
      sellVolume: sellVol,
      delta,
      cvd: delta,
      lastPrice: trade.price,
      lastTradeEventTimeMs: trade.exchangeEventTimeMs,
      lastLocalReceiveTimeMs: trade.localReceiveTimeMs,
      sourceFeedUrl: trade.sourceFeedUrl,
    });

    const recent = this.recentTrades.get(pairKey) ?? [];
    recent.unshift(trade);
    if (recent.length > this.maxRecentTradesPerPair) {
      recent.length = this.maxRecentTradesPerPair;
    }
    this.recentTrades.set(pairKey, recent);
  }

  getCandles(exchange: ScannerExchangeCode, symbol: string, timeframe: '15m' | '1h'): FootprintCandle[] {
    const list = this.series.get(`${exchange}:${symbol}:${timeframe}`) ?? [];
    return list.map((b) => this.materialize(b));
  }

  getPairStats(exchange: ScannerExchangeCode, symbol: string): PairOrderFlowStats | null {
    return this.pairStats.get(`${exchange}:${symbol}`) ?? null;
  }

  getAllPairStatsForExchange(exchange: ScannerExchangeCode): PairOrderFlowStats[] {
    const out: PairOrderFlowStats[] = [];
    for (const st of this.pairStats.values()) {
      if (st.sourceExchange === exchange) out.push(st);
    }
    return out.sort((a, b) => b.tradeCount - a.tradeCount);
  }

  getRecentTrades(exchange: ScannerExchangeCode, symbol: string, limit = 50): VerifiedExecutedTrade[] {
    const list = this.recentTrades.get(`${exchange}:${symbol}`) ?? [];
    return list.slice(0, Math.max(1, Math.min(this.maxRecentTradesPerPair, limit)));
  }

  private materialize(b: MutableWsCandle): FootprintCandle {
    const rawLevels: PriceClusterLevel[] = Array.from(b.clusters.entries())
      .sort((a, c) => a[0] - c[0])
      .map(([price, vols]) => ({
        price,
        bidVolume: Number(vols.bidVolume.toFixed(6)),
        askVolume: Number(vols.askVolume.toFixed(6)),
        totalVolume: Number((vols.bidVolume + vols.askVolume).toFixed(6)),
        delta: calculateClusterDelta(vols.bidVolume, vols.askVolume),
        buyImbalance: false,
        sellImbalance: false,
      }));
    const clusters = enrichClustersWithImbalances(rawLevels, 3.0, 1);

    return {
      openTimeMs: b.openTimeMs,
      closeTimeMs: b.closeTimeMs,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      volume: b.volume,
      buyVolume: b.buyVolume,
      sellVolume: b.sellVolume,
      delta: b.delta,
      cvd: b.cvd,
      pocPrice: b.pocPrice,
      clusters,
      sourceExchange: b.sourceExchange,
      sourceEndpoint: b.sourceEndpoint,
      exchangeEventTimeMs: b.lastExchangeEventTimeMs,
      localReceiveTimeMs: b.lastLocalReceiveTimeMs,
      dataType: 'WS_TRADE_FOOTPRINT',
      buySellVolumeAvailable: true,
      footprintAvailable: true,
    };
  }
}

/**
 * Merge historical REST OHLCV bars with genuine WebSocket executed-trade footprint bars.
 * REST bars keep their original flags (never falsely marked footprintAvailable).
 */
export function mergeRestAndWsFootprintCandles(
  restCandles: FootprintCandle[],
  wsCandles: FootprintCandle[]
): FootprintCandle[] {
  const byOpen = new Map<number, FootprintCandle>();
  for (const r of restCandles) byOpen.set(r.openTimeMs, r);
  for (const w of wsCandles) {
    const existing = byOpen.get(w.openTimeMs);
    if (!existing) {
      byOpen.set(w.openTimeMs, w);
      continue;
    }
    byOpen.set(w.openTimeMs, {
      ...w,
      open: existing.open,
      high: Math.max(existing.high, w.high),
      low: Math.min(existing.low, w.low),
      close: w.close,
      volume: Math.max(existing.volume, w.volume),
      // Keep genuine executed-trade order-flow strictly from WebSocket
      buyVolume: w.buyVolume,
      sellVolume: w.sellVolume,
      delta: w.delta,
      cvd: w.cvd,
      pocPrice: w.pocPrice,
      clusters: w.clusters,
      buySellVolumeAvailable: true,
      footprintAvailable: true,
    });
  }
  return Array.from(byOpen.values()).sort((a, b) => a.openTimeMs - b.openTimeMs);
}
