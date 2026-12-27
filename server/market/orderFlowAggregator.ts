import {
  analyzeFootprintImbalances,
  calculateClusterDelta,
  calculateVolumeProfile,
  computeDeltaAnalytics,
  detectLiquiditySweep,
  enrichClustersWithImbalances,
} from '../../src/engine/orderFlowMath.ts';
import type {
  DeltaAnalyticsSummary,
  ExchangeCode,
  FootprintCandle,
  LargeTradeEvent,
  LiquiditySweepEvent,
  OrderBookSnapshot,
  PriceClusterLevel,
  Timeframe,
  VolumeImbalanceSummary,
} from '../../src/types/trading.ts';
import type { NormalizedTradeRecord, PersistedFootprintCandle } from '../db/types.ts';

const TIMEFRAME_MS: Record<Timeframe, number> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
};

const ACTIVE_TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h'];

export function getTickStepForPrice(symbol: string, price: number): number {
  const s = symbol.toUpperCase();
  if (s.startsWith('BTC') || price >= 20_000) return 10;
  if (s.startsWith('ETH') || price >= 1_000) return 1;
  if (price >= 100) return 0.25;
  if (price >= 10) return 0.05;
  return 0.005;
}

export function quantizePriceToTick(price: number, tickStep: number): number {
  const bucket = Math.round(price / tickStep) * tickStep;
  const decimals = tickStep >= 1 ? 2 : tickStep >= 0.1 ? 2 : 4;
  return Number(bucket.toFixed(decimals));
}

interface MutableCandleState {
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
  clustersMap: Map<number, { bidVolume: number; askVolume: number }>;
  buySellVolumeAvailable?: boolean;
}

export interface SymbolTickerSummary {
  exchange: ExchangeCode;
  symbol: string;
  lastPrice: number;
  sessionOpenPrice: number;
  changePct: number;
  sessionQuoteVolume: number;
  cvd: number;
  lastTradeTimeMs: number;
}

export class OrderFlowAggregator {
  private seriesMap = new Map<string, MutableCandleState[]>();
  private runningCvd = new Map<string, number>();
  private orderBooks = new Map<string, OrderBookSnapshot>();
  private orderBookHistory = new Map<string, OrderBookSnapshot[]>();
  private liquiditySweeps: LiquiditySweepEvent[] = [];
  private largeTrades: LargeTradeEvent[] = [];
  private tickers = new Map<string, SymbolTickerSummary>();
  private readonly maxCandlesPerSeries: number;

  constructor(maxCandlesPerSeries = 120) {
    this.maxCandlesPerSeries = maxCandlesPerSeries;
  }

  seedOrderBookHistory(exchange: ExchangeCode, symbol: string, snapshots: OrderBookSnapshot[]): void {
    if (snapshots.length === 0) return;
    const key = `${exchange}:${symbol}`;
    const merged = [...(this.orderBookHistory.get(key) ?? []), ...snapshots]
      .sort((a, b) => a.timestampMs - b.timestampMs);
    const dedup = new Map<number, OrderBookSnapshot>();
    for (const s of merged) dedup.set(s.timestampMs, s);
    const sorted = Array.from(dedup.values()).sort((a, b) => a.timestampMs - b.timestampMs).slice(-80);
    this.orderBookHistory.set(key, sorted);
    if (sorted.length > 0 && !this.orderBooks.has(key)) {
      this.orderBooks.set(key, sorted[sorted.length - 1]);
    }
  }

  ingestTrade(trade: NormalizedTradeRecord): PersistedFootprintCandle[] {
    const updatedCandles: PersistedFootprintCandle[] = [];
    const tickStep = getTickStepForPrice(trade.symbol, trade.price);
    const bucketPrice = quantizePriceToTick(trade.price, tickStep);

    if (trade.isLargeTrade) {
      this.largeTrades.unshift({
        id: `${trade.exchange}:${trade.symbol}:${trade.exchangeTradeId}`,
        exchange: trade.exchange,
        symbol: trade.symbol,
        side: trade.aggressorSide,
        price: trade.price,
        quantity: trade.quantity,
        notionalUsd: trade.quoteVolume,
        timestampMs: trade.eventTimeMs,
      });
      if (this.largeTrades.length > 50) {
        this.largeTrades = this.largeTrades.slice(0, 50);
      }
    }

    for (const tf of ACTIVE_TIMEFRAMES) {
      const seriesKey = `${trade.exchange}:${trade.symbol}:${tf}`;
      const intervalMs = TIMEFRAME_MS[tf];
      const openTimeMs = Math.floor(trade.eventTimeMs / intervalMs) * intervalMs;
      const closeTimeMs = openTimeMs + intervalMs - 1;

      const list = this.seriesMap.get(seriesKey) ?? [];
      let candle = list.find((c) => c.openTimeMs === openTimeMs);

      if (!candle) {
        candle = {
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
          cvd: this.runningCvd.get(seriesKey) ?? 0,
          pocPrice: bucketPrice,
          clustersMap: new Map(),
        };
        list.push(candle);
        list.sort((a, b) => a.openTimeMs - b.openTimeMs);
        if (list.length > this.maxCandlesPerSeries) {
          list.splice(0, list.length - this.maxCandlesPerSeries);
        }
        this.seriesMap.set(seriesKey, list);
      }

      candle.high = Math.max(candle.high, trade.price);
      candle.low = Math.min(candle.low, trade.price);
      candle.close = trade.price;
      candle.volume = Number((candle.volume + trade.quantity).toFixed(6));
      candle.buySellVolumeAvailable = true;

      const signedDelta = trade.aggressorSide === 'BUY' ? trade.quantity : -trade.quantity;
      if (trade.aggressorSide === 'BUY') {
        candle.buyVolume = Number((candle.buyVolume + trade.quantity).toFixed(6));
      } else {
        candle.sellVolume = Number((candle.sellVolume + trade.quantity).toFixed(6));
      }
      candle.delta = Number((candle.buyVolume - candle.sellVolume).toFixed(6));

      const nextCvd = Number(((this.runningCvd.get(seriesKey) ?? 0) + signedDelta).toFixed(6));
      this.runningCvd.set(seriesKey, nextCvd);
      candle.cvd = nextCvd;

      const existingCluster = candle.clustersMap.get(bucketPrice) ?? { bidVolume: 0, askVolume: 0 };
      if (trade.aggressorSide === 'BUY') {
        existingCluster.askVolume = Number((existingCluster.askVolume + trade.quantity).toFixed(6));
      } else {
        existingCluster.bidVolume = Number((existingCluster.bidVolume + trade.quantity).toFixed(6));
      }
      candle.clustersMap.set(bucketPrice, existingCluster);

      // Update POC
      let bestPrice = bucketPrice;
      let bestVol = -1;
      for (const [lvlPrice, vols] of candle.clustersMap.entries()) {
        const total = vols.bidVolume + vols.askVolume;
        if (total > bestVol) {
          bestVol = total;
          bestPrice = lvlPrice;
        }
      }
      candle.pocPrice = bestPrice;

      if (tf === '15m' || tf === '1h') {
        const snapshot = this.materializeCandle(candle);
        const vp = calculateVolumeProfile([snapshot], 0.7);
        updatedCandles.push({
          ...snapshot,
          exchange: trade.exchange,
          symbol: trade.symbol,
          timeframe: tf,
          vahPrice: vp.vahPrice,
          valPrice: vp.valPrice,
        });
      }
    }

    const tickerKey = `${trade.exchange}:${trade.symbol}`;
    const prevTicker = this.tickers.get(tickerKey);
    const sessionOpen = prevTicker?.sessionOpenPrice ?? trade.price;
    const cvd15m = this.runningCvd.get(`${trade.exchange}:${trade.symbol}:15m`) ?? 0;
    const changePct = sessionOpen > 0 ? Number((((trade.price - sessionOpen) / sessionOpen) * 100).toFixed(2)) : 0;

    this.tickers.set(tickerKey, {
      exchange: trade.exchange,
      symbol: trade.symbol,
      lastPrice: trade.price,
      sessionOpenPrice: sessionOpen,
      changePct,
      sessionQuoteVolume: Number(((prevTicker?.sessionQuoteVolume ?? 0) + trade.quoteVolume).toFixed(2)),
      cvd: cvd15m,
      lastTradeTimeMs: trade.eventTimeMs,
    });

    return updatedCandles;
  }

  private materializeCandle(candle: MutableCandleState): FootprintCandle {
    const rawLevels: PriceClusterLevel[] = Array.from(candle.clustersMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([price, vols]) => ({
        price,
        bidVolume: Number(vols.bidVolume.toFixed(4)),
        askVolume: Number(vols.askVolume.toFixed(4)),
        totalVolume: Number((vols.bidVolume + vols.askVolume).toFixed(4)),
        delta: calculateClusterDelta(vols.bidVolume, vols.askVolume),
        buyImbalance: false,
        sellImbalance: false,
      }));

    const clusters = enrichClustersWithImbalances(rawLevels, 3.0, 1);

    return {
      openTimeMs: candle.openTimeMs,
      closeTimeMs: candle.closeTimeMs,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume,
      buyVolume: candle.buyVolume,
      sellVolume: candle.sellVolume,
      delta: candle.delta,
      cvd: candle.cvd,
      pocPrice: candle.pocPrice,
      clusters,
      ...(candle.buySellVolumeAvailable !== undefined
        ? { buySellVolumeAvailable: candle.buySellVolumeAvailable }
        : {}),
    };
  }

  seedHistoricalCandles(
    exchange: ExchangeCode,
    symbol: string,
    timeframe: Timeframe,
    candles: Array<{
      openTimeMs: number;
      closeTimeMs: number;
      open: number;
      high: number;
      low: number;
      close: number;
      volume: number;
      buyVolume: number;
      sellVolume: number;
      buySellVolumeAvailable?: boolean;
    }>
  ): void {
    const seriesKey = `${exchange}:${symbol.toUpperCase()}:${timeframe}`;
    const existing = this.seriesMap.get(seriesKey) ?? [];
    const byOpenTime = new Map<number, MutableCandleState>();
    for (const c of existing) {
      byOpenTime.set(c.openTimeMs, c);
    }

    for (const item of candles) {
      if (byOpenTime.has(item.openTimeMs)) continue;
      const tickStep = getTickStepForPrice(symbol, item.close);
      byOpenTime.set(item.openTimeMs, {
        openTimeMs: item.openTimeMs,
        closeTimeMs: item.closeTimeMs,
        open: item.open,
        high: item.high,
        low: item.low,
        close: item.close,
        volume: Number(item.volume.toFixed(6)),
        buyVolume: Number(item.buyVolume.toFixed(6)),
        sellVolume: Number(item.sellVolume.toFixed(6)),
        delta: Number((item.buyVolume - item.sellVolume).toFixed(6)),
        cvd: 0,
        pocPrice: quantizePriceToTick(item.close, tickStep),
        clustersMap: new Map(),
        ...(item.buySellVolumeAvailable !== undefined
          ? { buySellVolumeAvailable: item.buySellVolumeAvailable }
          : {}),
      });
    }

    const merged = Array.from(byOpenTime.values())
      .sort((a, b) => a.openTimeMs - b.openTimeMs)
      .slice(-this.maxCandlesPerSeries);

    let cumulative = 0;
    for (const c of merged) {
      cumulative = Number((cumulative + c.delta).toFixed(6));
      c.cvd = cumulative;
    }
    this.seriesMap.set(seriesKey, merged);
    this.runningCvd.set(seriesKey, cumulative);
  }

  getCandles(exchange: ExchangeCode, symbol: string, timeframe: Timeframe): FootprintCandle[] {
    const key = `${exchange}:${symbol.toUpperCase()}:${timeframe}`;
    const list = this.seriesMap.get(key) ?? [];
    return list.map((c) => this.materializeCandle(c));
  }

  getImbalanceSummary(exchange: ExchangeCode, symbol: string, timeframe: Timeframe): VolumeImbalanceSummary {
    return analyzeFootprintImbalances(this.getCandles(exchange, symbol, timeframe), 3.0, 3, 1);
  }

  getDeltaAnalytics(exchange: ExchangeCode, symbol: string, timeframe: Timeframe): DeltaAnalyticsSummary {
    return computeDeltaAnalytics(this.getCandles(exchange, symbol, timeframe), 10, 1.5);
  }

  setOrderBook(snapshot: OrderBookSnapshot): void {
    const key = `${snapshot.exchange}:${snapshot.symbol.toUpperCase()}`;
    const prev = this.orderBooks.get(key) ?? null;
    const sweep = detectLiquiditySweep(prev, snapshot);
    if (sweep) {
      this.liquiditySweeps.unshift(sweep);
      if (this.liquiditySweeps.length > 40) {
        this.liquiditySweeps = this.liquiditySweeps.slice(0, 40);
      }
    }

    this.orderBooks.set(key, snapshot);
    const history = this.orderBookHistory.get(key) ?? [];
    history.push(snapshot);
    if (history.length > 80) {
      history.splice(0, history.length - 80);
    }
    this.orderBookHistory.set(key, history);
  }

  getOrderBook(exchange: ExchangeCode, symbol: string): OrderBookSnapshot | null {
    return this.orderBooks.get(`${exchange}:${symbol.toUpperCase()}`) ?? null;
  }

  getOrderBookHistory(exchange: ExchangeCode, symbol: string): OrderBookSnapshot[] {
    return [...(this.orderBookHistory.get(`${exchange}:${symbol.toUpperCase()}`) ?? [])];
  }

  getLiquiditySweeps(): LiquiditySweepEvent[] {
    return [...this.liquiditySweeps];
  }

  getLargeTrades(symbol?: string): LargeTradeEvent[] {
    if (!symbol) return [...this.largeTrades];
    const target = symbol.toUpperCase();
    return this.largeTrades.filter((t) => t.symbol === target);
  }

  getTicker(exchange: ExchangeCode, symbol: string): SymbolTickerSummary | null {
    return this.tickers.get(`${exchange}:${symbol.toUpperCase()}`) ?? null;
  }

  clearAll(): void {
    this.seriesMap.clear();
    this.runningCvd.clear();
    this.orderBooks.clear();
    this.orderBookHistory.clear();
    this.liquiditySweeps = [];
    this.largeTrades = [];
    this.tickers.clear();
  }
}
