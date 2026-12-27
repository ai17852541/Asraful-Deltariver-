import type {
  ExchangeCode,
  FootprintCandle,
  OrderBookLevel,
  OrderBookSnapshot,
  PriceClusterLevel,
  ScannerExchangeCode,
} from '../../src/types/trading.ts';

export interface DiscoveredContract {
  exchange: ScannerExchangeCode;
  symbol: string; // normalized e.g. BTCUSDT
  nativeSymbol: string; // exchange-specific e.g. BTC-USDT-SWAP, BTC_USDT, BTC-USDT
  baseAsset: string;
  quoteAsset: string;
  status: 'TRADING' | 'DELISTED' | 'SUSPENDED';
  lastPrice: number;
  quoteVolume24hUsd: number;
  liquidityScoreUsd: number;
  volatility24hPct: number;
}

export interface ExchangeTickerQuote {
  symbol: string;
  lastPrice: number;
  quoteVolume24hUsd: number;
  liquidityScoreUsd: number;
  volatility24hPct: number;
}

export interface ExchangeAdapterMeta {
  code: ScannerExchangeCode;
  displayName: string;
  feedMode: 'WS_FIRST_REST_FALLBACK' | 'REST_PUBLIC';
  minIntervalMs: number;
  signalPrefix: string;
}

export const SCANNER_EXCHANGE_META: Record<ScannerExchangeCode, ExchangeAdapterMeta> = {
  BINANCE_FUTURES: {
    code: 'BINANCE_FUTURES',
    displayName: 'Binance USDT Futures',
    feedMode: 'WS_FIRST_REST_FALLBACK',
    minIntervalMs: 140,
    signalPrefix: 'BN',
  },
  BYBIT_PERP: {
    code: 'BYBIT_PERP',
    displayName: 'Bybit USDT Perpetual',
    feedMode: 'WS_FIRST_REST_FALLBACK',
    minIntervalMs: 140,
    signalPrefix: 'BY',
  },
  OKX_SWAP: {
    code: 'OKX_SWAP',
    displayName: 'OKX Perpetual Swap',
    feedMode: 'REST_PUBLIC',
    minIntervalMs: 180,
    signalPrefix: 'OKX',
  },
  BITGET_FUTURES: {
    code: 'BITGET_FUTURES',
    displayName: 'Bitget USDT-M Futures',
    feedMode: 'REST_PUBLIC',
    minIntervalMs: 180,
    signalPrefix: 'BG',
  },
  GATEIO_FUTURES: {
    code: 'GATEIO_FUTURES',
    displayName: 'Gate.io USDT Futures',
    feedMode: 'REST_PUBLIC',
    minIntervalMs: 180,
    signalPrefix: 'GT',
  },
  BINGX_SWAP: {
    code: 'BINGX_SWAP',
    displayName: 'BingX Perpetual Swap',
    feedMode: 'REST_PUBLIC',
    minIntervalMs: 200,
    signalPrefix: 'BX',
  },
};

export const ALL_SCANNER_EXCHANGES: ScannerExchangeCode[] = [
  'BINANCE_FUTURES',
  'BYBIT_PERP',
  'OKX_SWAP',
  'BITGET_FUTURES',
  'GATEIO_FUTURES',
  'BINGX_SWAP',
];

export interface PublicExchangeAdapter {
  meta: ExchangeAdapterMeta;
  discoverContracts(): Promise<DiscoveredContract[]>;
  fetchTickers(): Promise<Map<string, ExchangeTickerQuote>>;
  fetchCandles(nativeSymbol: string, symbol: string, timeframe: '15m' | '1h', limit?: number): Promise<FootprintCandle[]>;
  fetchOrderBook(nativeSymbol: string, symbol: string): Promise<OrderBookSnapshot | null>;
}

const REQUEST_TIMEOUT_MS = 10_000;

function toFinite(val: unknown, fallback = 0): number {
  const n = typeof val === 'number' ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function normalizeSymbol(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function computeVolatilityPct(high: number, low: number, last: number): number {
  if (last <= 0 || high <= 0 || low <= 0 || high < low) return 0;
  return Number((((high - low) / last) * 100).toFixed(3));
}

function estimateLiquidityScore(quoteVol24hUsd: number, spreadBps = 6): number {
  if (quoteVol24hUsd <= 0) return 0;
  // Conservative proxy derived from 24h turnover adjusted by spread tier
  const factor = spreadBps <= 3 ? 0.04 : spreadBps <= 8 ? 0.025 : 0.015;
  return Math.round(quoteVol24hUsd * factor);
}

/**
 * Validate a raw OHLCV bar from an official exchange endpoint.
 * Returns null if the bar fails integrity checks (invalid price, inverted range, bad timestamp, negative volume).
 */
export function isValidOhlcvBar(params: {
  openTimeMs: number;
  closeTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  nowMs?: number;
}): boolean {
  const { openTimeMs, closeTimeMs, open, high, low, close, volume } = params;
  const now = params.nowMs ?? Date.now();
  if (!Number.isFinite(openTimeMs) || !Number.isFinite(closeTimeMs) || openTimeMs <= 0 || closeTimeMs < openTimeMs) {
    return false;
  }
  // Reject timestamps more than 5 minutes in the future
  if (openTimeMs > now + 5 * 60_000) return false;
  if (
    !Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close) ||
    open <= 0 || high <= 0 || low <= 0 || close <= 0
  ) {
    return false;
  }
  if (high < low || high < open || high < close || low > open || low > close) {
    return false;
  }
  if (!Number.isFinite(volume) || volume < 0) {
    return false;
  }
  return true;
}

/**
 * Count missing chronological candle intervals without generating fake replacement bars.
 */
export function countCandleGaps(candles: FootprintCandle[], timeframe: '15m' | '1h'): number {
  if (candles.length < 2) return 0;
  const stepMs = timeframe === '1h' ? 3_600_000 : 900_000;
  const sorted = [...candles].sort((a, b) => a.openTimeMs - b.openTimeMs);
  let gaps = 0;
  for (let i = 1; i < sorted.length; i += 1) {
    const diff = sorted[i].openTimeMs - sorted[i - 1].openTimeMs;
    if (diff > stepMs * 1.5) {
      gaps += Math.max(1, Math.round(diff / stepMs) - 1);
    }
  }
  return gaps;
}

/**
 * Convert a verified official exchange OHLCV bar into a FootprintCandle record.
 * NEVER synthesizes buy/sell volume from close position or fake price-level footprint clusters.
 * Price-level footprint clusters require real executed WebSocket trade ticks.
 */
function buildFootprintCandleFromOhlcv(params: {
  sourceExchange: ScannerExchangeCode;
  sourceEndpoint: string;
  openTimeMs: number;
  closeTimeMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyVolume?: number;
  localReceiveTimeMs?: number;
}): FootprintCandle | null {
  if (!isValidOhlcvBar(params)) return null;
  const { openTimeMs, closeTimeMs, open, high, low, close, volume } = params;
  const safeVol = Math.max(0, volume);
  const hasRealTakerSide =
    typeof params.takerBuyVolume === 'number' &&
    Number.isFinite(params.takerBuyVolume) &&
    params.takerBuyVolume >= 0;

  const buyVolume = hasRealTakerSide
    ? Math.max(0, Math.min(safeVol, params.takerBuyVolume!))
    : 0;
  const sellVolume = hasRealTakerSide ? Math.max(0, safeVol - buyVolume) : 0;
  const delta = hasRealTakerSide ? buyVolume - sellVolume : 0;
  const midPrice = (high + low) / 2;
  const clusters: PriceClusterLevel[] = [];

  return {
    openTimeMs,
    closeTimeMs,
    open,
    high,
    low,
    close,
    volume: safeVol,
    buyVolume,
    sellVolume,
    delta,
    cvd: delta,
    pocPrice: Number(midPrice.toFixed(6)),
    clusters,
    sourceExchange: params.sourceExchange,
    sourceEndpoint: params.sourceEndpoint,
    exchangeEventTimeMs: closeTimeMs,
    localReceiveTimeMs: params.localReceiveTimeMs ?? Date.now(),
    dataType: hasRealTakerSide ? 'REST_KLINE_TAKER_VOL' : 'REST_KLINE_OHLCV',
    buySellVolumeAvailable: hasRealTakerSide,
    footprintAvailable: false,
  };
}

function finalizeCvd(candles: Array<FootprintCandle | null>): FootprintCandle[] {
  // Deduplicate by openTimeMs and sort chronologically
  const byOpen = new Map<number, FootprintCandle>();
  for (const c of candles) {
    if (!c) continue;
    byOpen.set(c.openTimeMs, c);
  }
  const sorted = Array.from(byOpen.values()).sort((a, b) => a.openTimeMs - b.openTimeMs);
  let runningCvd = 0;
  return sorted.map((c) => {
    if (c.buySellVolumeAvailable !== false) {
      runningCvd += c.delta;
      return { ...c, cvd: Number(runningCvd.toFixed(4)) };
    }
    return { ...c, cvd: 0 };
  });
}

function buildOrderBookSnapshot(
  exchange: ExchangeCode,
  sourceExchange: ScannerExchangeCode,
  sourceEndpoint: string,
  symbol: string,
  bidsRaw: Array<[number, number]>,
  asksRaw: Array<[number, number]>,
  exchangeEventTimeMs?: number
): OrderBookSnapshot | null {
  const localReceiveTimeMs = Date.now();
  const bids = bidsRaw
    .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 20);
  const asks = asksRaw
    .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && p > 0 && q > 0)
    .sort((a, b) => a[0] - b[0])
    .slice(0, 20);

  if (bids.length === 0 || asks.length === 0) return null;
  // Reject crossed/unsynchronized order book snapshots
  if (bids[0][0] >= asks[0][0]) return null;

  const maxBidNotional = Math.max(...bids.map(([p, q]) => p * q), 1);
  const maxAskNotional = Math.max(...asks.map(([p, q]) => p * q), 1);
  const maxNotional = Math.max(maxBidNotional, maxAskNotional, 1);

  const bidLevels: OrderBookLevel[] = bids.map(([price, size]) => {
    const notionalUsd = Number((price * size).toFixed(2));
    return {
      price,
      size,
      notionalUsd,
      liquidityIntensity: Number((notionalUsd / maxNotional).toFixed(4)),
    };
  });

  const askLevels: OrderBookLevel[] = asks.map(([price, size]) => {
    const notionalUsd = Number((price * size).toFixed(2));
    return {
      price,
      size,
      notionalUsd,
      liquidityIntensity: Number((notionalUsd / maxNotional).toFixed(4)),
    };
  });

  const bestBid = bidLevels[0].price;
  const bestAsk = askLevels[0].price;
  const mid = (bestBid + bestAsk) / 2;
  const bidDepthNotionalUsd = Number(bidLevels.reduce((s, l) => s + l.notionalUsd, 0).toFixed(2));
  const askDepthNotionalUsd = Number(askLevels.reduce((s, l) => s + l.notionalUsd, 0).toFixed(2));
  const totalNotional = bidDepthNotionalUsd + askDepthNotionalUsd;
  const top3Bid = bidLevels.slice(0, 3).reduce((s, l) => s + l.notionalUsd, 0);
  const top3Ask = askLevels.slice(0, 3).reduce((s, l) => s + l.notionalUsd, 0);

  return {
    exchange,
    symbol,
    timestampMs: exchangeEventTimeMs && Number.isFinite(exchangeEventTimeMs) && exchangeEventTimeMs > 0
      ? exchangeEventTimeMs
      : localReceiveTimeMs,
    syncStatus: 'SYNCED',
    bestBid,
    bestAsk,
    spreadBps: mid > 0 ? Number((((bestAsk - bestBid) / mid) * 10_000).toFixed(2)) : 0,
    orderBookImbalance:
      totalNotional > 0 ? Number(((bidDepthNotionalUsd - askDepthNotionalUsd) / totalNotional).toFixed(4)) : 0,
    bidDepthNotionalUsd,
    askDepthNotionalUsd,
    top3BidConcentrationPct: bidDepthNotionalUsd > 0 ? Number(((top3Bid / bidDepthNotionalUsd) * 100).toFixed(2)) : 0,
    top3AskConcentrationPct: askDepthNotionalUsd > 0 ? Number(((top3Ask / askDepthNotionalUsd) * 100).toFixed(2)) : 0,
    bids: bidLevels,
    asks: askLevels,
    sourceExchange,
    sourceEndpoint,
    localReceiveTimeMs,
  };
}

class ExchangeRateLimiter {
  private lastRequestAtMs = 0;
  private remainingPct = 100;
  private backoffUntilMs = 0;

  constructor(private readonly minIntervalMs: number) {}

  getRemainingPct(): number {
    if (Date.now() < this.backoffUntilMs) return 10;
    return this.remainingPct;
  }

  noteSuccess(): void {
    this.remainingPct = Math.min(100, this.remainingPct + 2);
  }

  noteRateLimited(retryAfterMs = 15_000): void {
    this.remainingPct = Math.max(0, this.remainingPct - 35);
    this.backoffUntilMs = Date.now() + Math.min(60_000, Math.max(3_000, retryAfterMs));
  }

  async waitTurn(): Promise<void> {
    const now = Date.now();
    const earliest = Math.max(this.backoffUntilMs, this.lastRequestAtMs + this.minIntervalMs);
    if (earliest > now) {
      await new Promise((r) => setTimeout(r, earliest - now));
    }
    this.lastRequestAtMs = Date.now();
  }
}

export class RateLimitedHttpClient {
  private readonly limiters = new Map<ScannerExchangeCode, ExchangeRateLimiter>();

  constructor() {
    for (const code of ALL_SCANNER_EXCHANGES) {
      this.limiters.set(code, new ExchangeRateLimiter(SCANNER_EXCHANGE_META[code].minIntervalMs));
    }
  }

  getRemainingPct(code: ScannerExchangeCode): number {
    return this.limiters.get(code)?.getRemainingPct() ?? 100;
  }

  async getJson<T>(code: ScannerExchangeCode, url: string, retries = 1): Promise<T> {
    const limiter = this.limiters.get(code)!;
    let attempt = 0;
    while (true) {
      await limiter.waitTurn();
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json', 'User-Agent': 'AsrafulDeltaRiverScanner/1.0' },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (res.status === 429 || res.status === 418) {
          const retryAfter = Number(res.headers.get('retry-after') ?? '15');
          limiter.noteRateLimited(Number.isFinite(retryAfter) ? retryAfter * 1000 : 15_000);
          if (attempt < retries) {
            attempt += 1;
            continue;
          }
          throw new Error(`HTTP ${res.status} rate limited`);
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        limiter.noteSuccess();
        return (await res.json()) as T;
      } catch (err) {
        if (attempt < retries) {
          attempt += 1;
          await new Promise((r) => setTimeout(r, 800 * attempt));
          continue;
        }
        throw err;
      }
    }
  }
}

export function createDefaultExchangeAdapters(
  http: RateLimitedHttpClient = new RateLimitedHttpClient()
): Record<ScannerExchangeCode, PublicExchangeAdapter> {
  const binance: PublicExchangeAdapter = {
    meta: SCANNER_EXCHANGE_META.BINANCE_FUTURES,
    async discoverContracts() {
      const [info, tickers] = await Promise.all([
        http.getJson<{ symbols?: Array<Record<string, unknown>> }>(
          'BINANCE_FUTURES',
          'https://fapi.binance.com/fapi/v1/exchangeInfo'
        ),
        this.fetchTickers(),
      ]);
      const out: DiscoveredContract[] = [];
      for (const s of info.symbols ?? []) {
        if (s.contractType !== 'PERPETUAL' || s.quoteAsset !== 'USDT') continue;
        const symbol = String(s.symbol ?? '');
        if (!symbol) continue;
        const status: DiscoveredContract['status'] = s.status === 'TRADING' ? 'TRADING' : 'SUSPENDED';
        const q = tickers.get(symbol);
        out.push({
          exchange: 'BINANCE_FUTURES',
          symbol,
          nativeSymbol: symbol,
          baseAsset: String(s.baseAsset ?? symbol.replace(/USDT$/, '')),
          quoteAsset: 'USDT',
          status,
          lastPrice: q?.lastPrice ?? 0,
          quoteVolume24hUsd: q?.quoteVolume24hUsd ?? 0,
          liquidityScoreUsd: q?.liquidityScoreUsd ?? 0,
          volatility24hPct: q?.volatility24hPct ?? 0,
        });
      }
      return out;
    },
    async fetchTickers() {
      const rows = await http.getJson<Array<Record<string, unknown>>>(
        'BINANCE_FUTURES',
        'https://fapi.binance.com/fapi/v1/ticker/24hr'
      );
      const map = new Map<string, ExchangeTickerQuote>();
      for (const r of rows) {
        const symbol = String(r.symbol ?? '');
        if (!symbol.endsWith('USDT')) continue;
        const lastPrice = toFinite(r.lastPrice);
        const quoteVol = toFinite(r.quoteVolume);
        map.set(symbol, {
          symbol,
          lastPrice,
          quoteVolume24hUsd: quoteVol,
          liquidityScoreUsd: estimateLiquidityScore(quoteVol, 3),
          volatility24hPct: computeVolatilityPct(toFinite(r.highPrice), toFinite(r.lowPrice), lastPrice),
        });
      }
      return map;
    },
    async fetchCandles(nativeSymbol, _symbol, timeframe, limit = 60) {
      const url = `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(nativeSymbol)}&interval=${timeframe}&limit=${limit}`;
      const rows = await http.getJson<Array<Array<unknown>>>('BINANCE_FUTURES', url);
      const recv = Date.now();
      return finalizeCvd(
        rows.map((k) =>
          buildFootprintCandleFromOhlcv({
            sourceExchange: 'BINANCE_FUTURES',
            sourceEndpoint: 'https://fapi.binance.com/fapi/v1/klines',
            openTimeMs: toFinite(k[0]),
            closeTimeMs: toFinite(k[6]),
            open: toFinite(k[1]),
            high: toFinite(k[2]),
            low: toFinite(k[3]),
            close: toFinite(k[4]),
            volume: toFinite(k[5]),
            takerBuyVolume: toFinite(k[9]),
            localReceiveTimeMs: recv,
          })
        )
      );
    },
    async fetchOrderBook(nativeSymbol, symbol) {
      const url = `https://fapi.binance.com/fapi/v1/depth?symbol=${encodeURIComponent(nativeSymbol)}&limit=20`;
      const data = await http.getJson<{ T?: number; E?: number; bids?: Array<[string, string]>; asks?: Array<[string, string]> }>(
        'BINANCE_FUTURES',
        url
      );
      return buildOrderBookSnapshot(
        'BINANCE_FUTURES',
        'BINANCE_FUTURES',
        'https://fapi.binance.com/fapi/v1/depth',
        symbol,
        (data.bids ?? []).map(([p, q]) => [toFinite(p), toFinite(q)]),
        (data.asks ?? []).map(([p, q]) => [toFinite(p), toFinite(q)]),
        data.T ?? data.E
      );
    },
  };

  const bybit: PublicExchangeAdapter = {
    meta: SCANNER_EXCHANGE_META.BYBIT_PERP,
    async discoverContracts() {
      const [info, tickers] = await Promise.all([
        http.getJson<{ result?: { list?: Array<Record<string, unknown>> } }>(
          'BYBIT_PERP',
          'https://api.bybit.com/v5/market/instruments-info?category=linear&limit=1000'
        ),
        this.fetchTickers(),
      ]);
      const out: DiscoveredContract[] = [];
      for (const s of info.result?.list ?? []) {
        if (s.contractType !== 'LinearPerpetual' || s.quoteCoin !== 'USDT') continue;
        const symbol = String(s.symbol ?? '');
        if (!symbol) continue;
        const status: DiscoveredContract['status'] = s.status === 'Trading' ? 'TRADING' : 'SUSPENDED';
        const q = tickers.get(symbol);
        out.push({
          exchange: 'BYBIT_PERP',
          symbol,
          nativeSymbol: symbol,
          baseAsset: String(s.baseCoin ?? symbol.replace(/USDT$/, '')),
          quoteAsset: 'USDT',
          status,
          lastPrice: q?.lastPrice ?? 0,
          quoteVolume24hUsd: q?.quoteVolume24hUsd ?? 0,
          liquidityScoreUsd: q?.liquidityScoreUsd ?? 0,
          volatility24hPct: q?.volatility24hPct ?? 0,
        });
      }
      return out;
    },
    async fetchTickers() {
      const res = await http.getJson<{ result?: { list?: Array<Record<string, unknown>> } }>(
        'BYBIT_PERP',
        'https://api.bybit.com/v5/market/tickers?category=linear'
      );
      const map = new Map<string, ExchangeTickerQuote>();
      for (const r of res.result?.list ?? []) {
        const symbol = String(r.symbol ?? '');
        if (!symbol.endsWith('USDT')) continue;
        const lastPrice = toFinite(r.lastPrice);
        const quoteVol = toFinite(r.turnover24h);
        const bid1 = toFinite(r.bid1Price);
        const ask1 = toFinite(r.ask1Price);
        const spreadBps = bid1 > 0 && ask1 > bid1 ? ((ask1 - bid1) / ((bid1 + ask1) / 2)) * 10_000 : 4;
        map.set(symbol, {
          symbol,
          lastPrice,
          quoteVolume24hUsd: quoteVol,
          liquidityScoreUsd: estimateLiquidityScore(quoteVol, spreadBps),
          volatility24hPct: computeVolatilityPct(toFinite(r.highPrice24h), toFinite(r.lowPrice24h), lastPrice),
        });
      }
      return map;
    },
    async fetchCandles(nativeSymbol, _symbol, timeframe, limit = 60) {
      const interval = timeframe === '1h' ? '60' : '15';
      const url = `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(nativeSymbol)}&interval=${interval}&limit=${limit}`;
      const res = await http.getJson<{ result?: { list?: Array<Array<string>> } }>('BYBIT_PERP', url);
      const tfMs = timeframe === '1h' ? 3_600_000 : 900_000;
      const recv = Date.now();
      return finalizeCvd(
        (res.result?.list ?? []).map((k) =>
          buildFootprintCandleFromOhlcv({
            sourceExchange: 'BYBIT_PERP',
            sourceEndpoint: 'https://api.bybit.com/v5/market/kline',
            openTimeMs: toFinite(k[0]),
            closeTimeMs: toFinite(k[0]) + tfMs - 1,
            open: toFinite(k[1]),
            high: toFinite(k[2]),
            low: toFinite(k[3]),
            close: toFinite(k[4]),
            volume: toFinite(k[5]),
            localReceiveTimeMs: recv,
          })
        )
      );
    },
    async fetchOrderBook(nativeSymbol, symbol) {
      const url = `https://api.bybit.com/v5/market/orderbook?category=linear&symbol=${encodeURIComponent(nativeSymbol)}&limit=25`;
      const res = await http.getJson<{ result?: { ts?: number; b?: Array<[string, string]>; a?: Array<[string, string]> } }>(
        'BYBIT_PERP',
        url
      );
      return buildOrderBookSnapshot(
        'BYBIT_PERP',
        'BYBIT_PERP',
        'https://api.bybit.com/v5/market/orderbook',
        symbol,
        (res.result?.b ?? []).map(([p, q]) => [toFinite(p), toFinite(q)]),
        (res.result?.a ?? []).map(([p, q]) => [toFinite(p), toFinite(q)]),
        res.result?.ts
      );
    },
  };

  const okx: PublicExchangeAdapter = {
    meta: SCANNER_EXCHANGE_META.OKX_SWAP,
    async discoverContracts() {
      const [info, tickers] = await Promise.all([
        http.getJson<{ data?: Array<Record<string, unknown>> }>(
          'OKX_SWAP',
          'https://www.okx.com/api/v5/public/instruments?instType=SWAP'
        ),
        this.fetchTickers(),
      ]);
      const out: DiscoveredContract[] = [];
      for (const s of info.data ?? []) {
        if (s.settleCcy !== 'USDT') continue;
        const nativeSymbol = String(s.instId ?? '');
        if (!nativeSymbol.endsWith('-USDT-SWAP')) continue;
        const baseAsset = nativeSymbol.replace(/-USDT-SWAP$/, '');
        const symbol = normalizeSymbol(`${baseAsset}USDT`);
        const status: DiscoveredContract['status'] = s.state === 'live' ? 'TRADING' : 'SUSPENDED';
        const q = tickers.get(symbol);
        out.push({
          exchange: 'OKX_SWAP',
          symbol,
          nativeSymbol,
          baseAsset,
          quoteAsset: 'USDT',
          status,
          lastPrice: q?.lastPrice ?? 0,
          quoteVolume24hUsd: q?.quoteVolume24hUsd ?? 0,
          liquidityScoreUsd: q?.liquidityScoreUsd ?? 0,
          volatility24hPct: q?.volatility24hPct ?? 0,
        });
      }
      return out;
    },
    async fetchTickers() {
      const res = await http.getJson<{ data?: Array<Record<string, unknown>> }>(
        'OKX_SWAP',
        'https://www.okx.com/api/v5/market/tickers?instType=SWAP'
      );
      const map = new Map<string, ExchangeTickerQuote>();
      for (const r of res.data ?? []) {
        const instId = String(r.instId ?? '');
        if (!instId.endsWith('-USDT-SWAP')) continue;
        const symbol = normalizeSymbol(instId.replace(/-SWAP$/, ''));
        const lastPrice = toFinite(r.last);
        const volCcy = toFinite(r.volCcy24h);
        const quoteVol = volCcy > 0 && lastPrice > 0 ? volCcy * lastPrice : 0;
        const bid1 = toFinite(r.bidPx);
        const ask1 = toFinite(r.askPx);
        const spreadBps = bid1 > 0 && ask1 > bid1 ? ((ask1 - bid1) / ((bid1 + ask1) / 2)) * 10_000 : 5;
        map.set(symbol, {
          symbol,
          lastPrice,
          quoteVolume24hUsd: quoteVol,
          liquidityScoreUsd: estimateLiquidityScore(quoteVol, spreadBps),
          volatility24hPct: computeVolatilityPct(toFinite(r.high24h), toFinite(r.low24h), lastPrice),
        });
      }
      return map;
    },
    async fetchCandles(nativeSymbol, _symbol, timeframe, limit = 60) {
      const bar = timeframe === '1h' ? '1H' : '15m';
      const url = `https://www.okx.com/api/v5/market/candles?instId=${encodeURIComponent(nativeSymbol)}&bar=${bar}&limit=${limit}`;
      const res = await http.getJson<{ data?: Array<Array<string>> }>('OKX_SWAP', url);
      const tfMs = timeframe === '1h' ? 3_600_000 : 900_000;
      const recv = Date.now();
      return finalizeCvd(
        (res.data ?? []).map((k) =>
          buildFootprintCandleFromOhlcv({
            sourceExchange: 'OKX_SWAP',
            sourceEndpoint: 'https://www.okx.com/api/v5/market/candles',
            openTimeMs: toFinite(k[0]),
            closeTimeMs: toFinite(k[0]) + tfMs - 1,
            open: toFinite(k[1]),
            high: toFinite(k[2]),
            low: toFinite(k[3]),
            close: toFinite(k[4]),
            volume: toFinite(k[6]) || toFinite(k[5]),
            localReceiveTimeMs: recv,
          })
        )
      );
    },
    async fetchOrderBook(nativeSymbol, symbol) {
      const url = `https://www.okx.com/api/v5/market/books?instId=${encodeURIComponent(nativeSymbol)}&sz=20`;
      const res = await http.getJson<{ data?: Array<{ ts?: string; bids?: Array<string[]>; asks?: Array<string[]> }> }>(
        'OKX_SWAP',
        url
      );
      const book = res.data?.[0];
      if (!book) return null;
      return buildOrderBookSnapshot(
        'BINANCE_FUTURES',
        'OKX_SWAP',
        'https://www.okx.com/api/v5/market/books',
        symbol,
        (book.bids ?? []).map((b) => [toFinite(b[0]), toFinite(b[1])]),
        (book.asks ?? []).map((a) => [toFinite(a[0]), toFinite(a[1])]),
        book.ts ? toFinite(book.ts) : undefined
      );
    },
  };

  const bitget: PublicExchangeAdapter = {
    meta: SCANNER_EXCHANGE_META.BITGET_FUTURES,
    async discoverContracts() {
      const [info, tickers] = await Promise.all([
        http.getJson<{ data?: Array<Record<string, unknown>> }>(
          'BITGET_FUTURES',
          'https://api.bitget.com/api/v2/mix/market/contracts?productType=USDT-FUTURES'
        ),
        this.fetchTickers(),
      ]);
      const out: DiscoveredContract[] = [];
      for (const s of info.data ?? []) {
        if (s.quoteCoin !== 'USDT') continue;
        const symbol = String(s.symbol ?? '');
        if (!symbol) continue;
        const status: DiscoveredContract['status'] = s.symbolStatus === 'normal' ? 'TRADING' : 'SUSPENDED';
        const q = tickers.get(symbol);
        out.push({
          exchange: 'BITGET_FUTURES',
          symbol,
          nativeSymbol: symbol,
          baseAsset: String(s.baseCoin ?? symbol.replace(/USDT$/, '')),
          quoteAsset: 'USDT',
          status,
          lastPrice: q?.lastPrice ?? 0,
          quoteVolume24hUsd: q?.quoteVolume24hUsd ?? 0,
          liquidityScoreUsd: q?.liquidityScoreUsd ?? 0,
          volatility24hPct: q?.volatility24hPct ?? 0,
        });
      }
      return out;
    },
    async fetchTickers() {
      const res = await http.getJson<{ data?: Array<Record<string, unknown>> }>(
        'BITGET_FUTURES',
        'https://api.bitget.com/api/v2/mix/market/tickers?productType=USDT-FUTURES'
      );
      const map = new Map<string, ExchangeTickerQuote>();
      for (const r of res.data ?? []) {
        const symbol = String(r.symbol ?? '');
        if (!symbol.endsWith('USDT')) continue;
        const lastPrice = toFinite(r.lastPr);
        const quoteVol = toFinite(r.quoteVolume || r.usdtVolume);
        const bid1 = toFinite(r.bidPr);
        const ask1 = toFinite(r.askPr);
        const spreadBps = bid1 > 0 && ask1 > bid1 ? ((ask1 - bid1) / ((bid1 + ask1) / 2)) * 10_000 : 6;
        map.set(symbol, {
          symbol,
          lastPrice,
          quoteVolume24hUsd: quoteVol,
          liquidityScoreUsd: estimateLiquidityScore(quoteVol, spreadBps),
          volatility24hPct: computeVolatilityPct(toFinite(r.high24h), toFinite(r.low24h), lastPrice),
        });
      }
      return map;
    },
    async fetchCandles(nativeSymbol, _symbol, timeframe, limit = 60) {
      const gran = timeframe === '1h' ? '1H' : '15m';
      const url = `https://api.bitget.com/api/v2/mix/market/candles?productType=USDT-FUTURES&symbol=${encodeURIComponent(nativeSymbol)}&granularity=${gran}&limit=${limit}`;
      const res = await http.getJson<{ data?: Array<Array<string>> }>('BITGET_FUTURES', url);
      const tfMs = timeframe === '1h' ? 3_600_000 : 900_000;
      const recv = Date.now();
      return finalizeCvd(
        (res.data ?? []).map((k) =>
          buildFootprintCandleFromOhlcv({
            sourceExchange: 'BITGET_FUTURES',
            sourceEndpoint: 'https://api.bitget.com/api/v2/mix/market/candles',
            openTimeMs: toFinite(k[0]),
            closeTimeMs: toFinite(k[0]) + tfMs - 1,
            open: toFinite(k[1]),
            high: toFinite(k[2]),
            low: toFinite(k[3]),
            close: toFinite(k[4]),
            volume: toFinite(k[5]),
            localReceiveTimeMs: recv,
          })
        )
      );
    },
    async fetchOrderBook(nativeSymbol, symbol) {
      const url = `https://api.bitget.com/api/v2/mix/market/merge-depth?productType=USDT-FUTURES&symbol=${encodeURIComponent(nativeSymbol)}&limit=20`;
      const res = await http.getJson<{ data?: { ts?: string; bids?: Array<string[]>; asks?: Array<string[]> } }>(
        'BITGET_FUTURES',
        url
      );
      return buildOrderBookSnapshot(
        'BYBIT_PERP',
        'BITGET_FUTURES',
        'https://api.bitget.com/api/v2/mix/market/merge-depth',
        symbol,
        (res.data?.bids ?? []).map((b) => [toFinite(b[0]), toFinite(b[1])]),
        (res.data?.asks ?? []).map((a) => [toFinite(a[0]), toFinite(a[1])]),
        res.data?.ts ? toFinite(res.data.ts) : undefined
      );
    },
  };

  const gateio: PublicExchangeAdapter = {
    meta: SCANNER_EXCHANGE_META.GATEIO_FUTURES,
    async discoverContracts() {
      const [contracts, tickers] = await Promise.all([
        http.getJson<Array<Record<string, unknown>>>(
          'GATEIO_FUTURES',
          'https://api.gateio.ws/api/v4/futures/usdt/contracts'
        ),
        this.fetchTickers(),
      ]);
      const out: DiscoveredContract[] = [];
      for (const s of contracts ?? []) {
        const nativeSymbol = String(s.name ?? '');
        if (!nativeSymbol.endsWith('_USDT')) continue;
        const symbol = normalizeSymbol(nativeSymbol);
        const baseAsset = nativeSymbol.replace(/_USDT$/, '');
        const status: DiscoveredContract['status'] = s.in_delisting === true ? 'DELISTED' : 'TRADING';
        const q = tickers.get(symbol);
        out.push({
          exchange: 'GATEIO_FUTURES',
          symbol,
          nativeSymbol,
          baseAsset,
          quoteAsset: 'USDT',
          status,
          lastPrice: q?.lastPrice ?? toFinite(s.last_price),
          quoteVolume24hUsd: q?.quoteVolume24hUsd ?? 0,
          liquidityScoreUsd: q?.liquidityScoreUsd ?? 0,
          volatility24hPct: q?.volatility24hPct ?? 0,
        });
      }
      return out;
    },
    async fetchTickers() {
      const rows = await http.getJson<Array<Record<string, unknown>>>(
        'GATEIO_FUTURES',
        'https://api.gateio.ws/api/v4/futures/usdt/tickers'
      );
      const map = new Map<string, ExchangeTickerQuote>();
      for (const r of rows ?? []) {
        const contract = String(r.contract ?? '');
        if (!contract.endsWith('_USDT')) continue;
        const symbol = normalizeSymbol(contract);
        const lastPrice = toFinite(r.last);
        const quoteVol = toFinite(r.volume_24h_quote);
        const bid1 = toFinite(r.highest_bid);
        const ask1 = toFinite(r.lowest_ask);
        const spreadBps = bid1 > 0 && ask1 > bid1 ? ((ask1 - bid1) / ((bid1 + ask1) / 2)) * 10_000 : 7;
        map.set(symbol, {
          symbol,
          lastPrice,
          quoteVolume24hUsd: quoteVol,
          liquidityScoreUsd: estimateLiquidityScore(quoteVol, spreadBps),
          volatility24hPct: computeVolatilityPct(toFinite(r.high_24h), toFinite(r.low_24h), lastPrice),
        });
      }
      return map;
    },
    async fetchCandles(nativeSymbol, _symbol, timeframe, limit = 60) {
      const url = `https://api.gateio.ws/api/v4/futures/usdt/candlesticks?contract=${encodeURIComponent(nativeSymbol)}&interval=${timeframe}&limit=${limit}`;
      const rows = await http.getJson<Array<Record<string, unknown>>>('GATEIO_FUTURES', url);
      const tfMs = timeframe === '1h' ? 3_600_000 : 900_000;
      const recv = Date.now();
      return finalizeCvd(
        (rows ?? []).map((k) => {
          const tMs = toFinite(k.t) * 1000;
          return buildFootprintCandleFromOhlcv({
            sourceExchange: 'GATEIO_FUTURES',
            sourceEndpoint: 'https://api.gateio.ws/api/v4/futures/usdt/candlesticks',
            openTimeMs: tMs,
            closeTimeMs: tMs + tfMs - 1,
            open: toFinite(k.o),
            high: toFinite(k.h),
            low: toFinite(k.l),
            close: toFinite(k.c),
            volume: toFinite(k.v),
            localReceiveTimeMs: recv,
          });
        })
      );
    },
    async fetchOrderBook(nativeSymbol, symbol) {
      const url = `https://api.gateio.ws/api/v4/futures/usdt/order_book?contract=${encodeURIComponent(nativeSymbol)}&limit=20`;
      const res = await http.getJson<{
        current?: number;
        bids?: Array<{ p: string; s: number }>;
        asks?: Array<{ p: string; s: number }>;
      }>('GATEIO_FUTURES', url);
      return buildOrderBookSnapshot(
        'BINANCE_FUTURES',
        'GATEIO_FUTURES',
        'https://api.gateio.ws/api/v4/futures/usdt/order_book',
        symbol,
        (res.bids ?? []).map((b) => [toFinite(b.p), Math.abs(toFinite(b.s))]),
        (res.asks ?? []).map((a) => [toFinite(a.p), Math.abs(toFinite(a.s))]),
        res.current ? Math.round(res.current * 1000) : undefined
      );
    },
  };

  const bingx: PublicExchangeAdapter = {
    meta: SCANNER_EXCHANGE_META.BINGX_SWAP,
    async discoverContracts() {
      const [info, tickers] = await Promise.all([
        http.getJson<{ data?: Array<Record<string, unknown>> }>(
          'BINGX_SWAP',
          'https://open-api.bingx.com/openApi/swap/v2/quote/contracts'
        ),
        this.fetchTickers(),
      ]);
      const out: DiscoveredContract[] = [];
      for (const s of info.data ?? []) {
        const nativeSymbol = String(s.symbol ?? '');
        if (!nativeSymbol.endsWith('-USDT')) continue;
        const symbol = normalizeSymbol(nativeSymbol);
        const baseAsset = String(s.asset ?? nativeSymbol.replace(/-USDT$/, ''));
        const status: DiscoveredContract['status'] = Number(s.status) === 1 ? 'TRADING' : 'SUSPENDED';
        const q = tickers.get(symbol);
        out.push({
          exchange: 'BINGX_SWAP',
          symbol,
          nativeSymbol,
          baseAsset,
          quoteAsset: 'USDT',
          status,
          lastPrice: q?.lastPrice ?? 0,
          quoteVolume24hUsd: q?.quoteVolume24hUsd ?? 0,
          liquidityScoreUsd: q?.liquidityScoreUsd ?? 0,
          volatility24hPct: q?.volatility24hPct ?? 0,
        });
      }
      return out;
    },
    async fetchTickers() {
      const res = await http.getJson<{ data?: Array<Record<string, unknown>> }>(
        'BINGX_SWAP',
        'https://open-api.bingx.com/openApi/swap/v2/quote/ticker'
      );
      const map = new Map<string, ExchangeTickerQuote>();
      for (const r of res.data ?? []) {
        const nativeSymbol = String(r.symbol ?? '');
        if (!nativeSymbol.endsWith('-USDT')) continue;
        const symbol = normalizeSymbol(nativeSymbol);
        const lastPrice = toFinite(r.lastPrice);
        const quoteVol = toFinite(r.quoteVolume);
        map.set(symbol, {
          symbol,
          lastPrice,
          quoteVolume24hUsd: quoteVol,
          liquidityScoreUsd: estimateLiquidityScore(quoteVol, 8),
          volatility24hPct: computeVolatilityPct(toFinite(r.highPrice), toFinite(r.lowPrice), lastPrice),
        });
      }
      return map;
    },
    async fetchCandles(nativeSymbol, _symbol, timeframe, limit = 60) {
      const url = `https://open-api.bingx.com/openApi/swap/v3/quote/klines?symbol=${encodeURIComponent(nativeSymbol)}&interval=${timeframe}&limit=${limit}`;
      const res = await http.getJson<{ data?: Array<Record<string, unknown>> }>('BINGX_SWAP', url);
      const tfMs = timeframe === '1h' ? 3_600_000 : 900_000;
      const recv = Date.now();
      return finalizeCvd(
        (res.data ?? []).map((k) => {
          const openTimeMs = toFinite(k.time);
          return buildFootprintCandleFromOhlcv({
            sourceExchange: 'BINGX_SWAP',
            sourceEndpoint: 'https://open-api.bingx.com/openApi/swap/v3/quote/klines',
            openTimeMs,
            closeTimeMs: openTimeMs + tfMs - 1,
            open: toFinite(k.open),
            high: toFinite(k.high),
            low: toFinite(k.low),
            close: toFinite(k.close),
            volume: toFinite(k.volume),
            localReceiveTimeMs: recv,
          });
        })
      );
    },
    async fetchOrderBook(nativeSymbol, symbol) {
      const url = `https://open-api.bingx.com/openApi/swap/v2/quote/depth?symbol=${encodeURIComponent(nativeSymbol)}&limit=20`;
      const res = await http.getJson<{ data?: { T?: number; bids?: Array<[string, string]>; asks?: Array<[string, string]> } }>(
        'BINGX_SWAP',
        url
      );
      return buildOrderBookSnapshot(
        'BYBIT_PERP',
        'BINGX_SWAP',
        'https://open-api.bingx.com/openApi/swap/v2/quote/depth',
        symbol,
        (res.data?.bids ?? []).map(([p, q]) => [toFinite(p), toFinite(q)]),
        (res.data?.asks ?? []).map(([p, q]) => [toFinite(p), toFinite(q)]),
        res.data?.T
      );
    },
  };

  return {
    BINANCE_FUTURES: binance,
    BYBIT_PERP: bybit,
    OKX_SWAP: okx,
    BITGET_FUTURES: bitget,
    GATEIO_FUTURES: gateio,
    BINGX_SWAP: bingx,
  };
}
