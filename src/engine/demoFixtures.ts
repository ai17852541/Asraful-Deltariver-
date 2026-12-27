import type {
  CoreModuleDescriptor,
  FootprintCandle,
  MarketWatchlistItem,
  OrderBookSnapshot,
  PriceClusterLevel,
  ShortSignalCandidate,
} from '../types/trading.ts';
import {
  calculateClusterDelta,
  calculateCumulativeVolumeDelta,
  enrichOrderBookAnalytics,
  validateShortSignalPolicy,
} from './orderFlowMath.ts';

export const CORE_MODULES: CoreModuleDescriptor[] = [
  { id: 1, key: 'dashboard', name: 'Trading Dashboard', section: 'dashboard', phase: 1, experimental: false, summary: 'Primary multi-panel order-flow workstation.' },
  { id: 2, key: 'footprint', name: 'Real-time Footprint Charts', section: 'dashboard', phase: 1, experimental: false, summary: 'Canvas Bid x Ask footprint candles with POC highlight.' },
  { id: 3, key: 'clusters', name: 'Bid x Ask Volume Clusters', section: 'orderflow', phase: 1, experimental: false, summary: 'Price-bucketed aggressive buyer vs seller distribution.' },
  { id: 4, key: 'cvd', name: 'Cumulative Volume Delta', section: 'orderflow', phase: 1, experimental: false, summary: 'Session-tracked cumulative net market delta.' },
  { id: 5, key: 'divergence', name: 'Delta Divergence', section: 'orderflow', phase: 2, experimental: false, summary: 'Exhaustion detector comparing price highs against CVD.' },
  { id: 6, key: 'imbalance', name: 'Stacked Imbalance', section: 'orderflow', phase: 1, experimental: false, summary: 'Consecutive diagonal bid/ask ratio imbalance zones.' },
  { id: 7, key: 'volume-profile', name: 'Volume Profile (POC, VAH, VAL)', section: 'orderflow', phase: 1, experimental: false, summary: '70% Value Area bounds and Point of Control.' },
  { id: 8, key: 'hvn-lvn', name: 'HVN / LVN Nodes', section: 'orderflow', phase: 2, experimental: false, summary: 'High-liquidity magnets and low-liquidity rejection pockets.' },
  { id: 9, key: 'heatmap', name: 'Order Book Liquidity Heatmap', section: 'liquidity', phase: 2, experimental: false, summary: 'Resting L2 depth heatmap across price ticks.' },
  { id: 10, key: 'large-trades', name: 'Large Trade Detection', section: 'liquidity', phase: 2, experimental: false, summary: 'Block trade filter above configurable USDT threshold.' },
  { id: 11, key: 'absorption', name: 'Absorption Detection', section: 'liquidity', phase: 2, experimental: false, summary: 'Passive limit wall absorbing aggressive market orders.' },
  { id: 12, key: 'market-structure', name: 'Market Structure (BOS / CHoCH)', section: 'indicators', phase: 2, experimental: false, summary: 'Swing structure tracking Break of Structure and CHoCH.' },
  { id: 13, key: 'indicators', name: '20 Technical Indicators', section: 'indicators', phase: 1, experimental: false, summary: 'Deterministic 20-indicator technical confluence suite.' },
  { id: 14, key: 'math-engine', name: 'Mathematical Analysis Engine', section: 'indicators', phase: 2, experimental: false, summary: 'Z-score, regression slope, and statistical dispersion math.' },
  { id: 15, key: 'ai-agents', name: 'Five Specialized AI Agents', section: 'signals', phase: 3, experimental: true, summary: 'Scanner, Technical, Quant, Risk, and Signal Validator agents.' },
  { id: 16, key: 'short-engine', name: 'SHORT Signal Engine', section: 'signals', phase: 3, experimental: false, summary: '15m+1H SHORT-only signal engine (>=80 score, <=15x, >=1:2 RR).' },
  { id: 17, key: 'backtesting', name: 'Historical Backtesting', section: 'backtesting', phase: 4, experimental: true, summary: 'Bar-by-bar replay over recorded MySQL market data.' },
  { id: 18, key: 'telegram', name: 'Telegram Signal Integration', section: 'connectivity', phase: 3, experimental: false, summary: 'Server-side alert delivery to authorized Telegram chats.' },
  { id: 19, key: 'connectivity', name: 'Exchange Connectivity', section: 'connectivity', phase: 2, experimental: false, summary: 'Binance USDT Futures & Bybit USDT Perpetual WebSockets.' },
  { id: 20, key: 'monitoring', name: 'Settings & Monitoring', section: 'monitoring', phase: 1, experimental: false, summary: 'Data staleness guards, MySQL schema diagnostics, and policies.' },
];

export const INITIAL_WATCHLIST: MarketWatchlistItem[] = [
  { symbol: 'BTCUSDT', exchange: 'BINANCE_FUTURES', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'ETHUSDT', exchange: 'BINANCE_FUTURES', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'SOLUSDT', exchange: 'BINANCE_FUTURES', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'BNBUSDT', exchange: 'BYBIT_PERP', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'XRPUSDT', exchange: 'BYBIT_PERP', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'AVAXUSDT', exchange: 'BINANCE_FUTURES', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
];

// Explicit STATIC DEMO STRUCTURAL FIXTURE for UI verification ONLY.
// Never labeled as LIVE; only loaded when user clicks "Load DEMO Layout Sample".
export function buildDemoStructuralCandles(symbol: string): FootprintCandle[] {
  const baseAnchor = symbol.startsWith('ETH') ? 3420 : symbol.startsWith('SOL') ? 188 : 96400;
  const tick = symbol.startsWith('ETH') ? 2 : symbol.startsWith('SOL') ? 0.5 : 25;
  const now = Date.UTC(2026, 11, 26, 12, 0, 0);
  const rawSteps = [
    { o: 0, h: 4, l: -2, c: 2, bias: 1 },
    { o: 2, h: 6, l: 0, c: 5, bias: 1 },
    { o: 5, h: 8, l: 2, c: 6, bias: 1 },
    { o: 6, h: 10, l: 4, c: 9, bias: 1 },
    { o: 9, h: 12, l: 7, c: 8, bias: -1 },
    { o: 8, h: 13, l: 6, c: 7, bias: -1 },
    { o: 7, h: 9, l: 3, c: 4, bias: -1 },
    { o: 4, h: 6, l: 0, c: 1, bias: -1 },
    { o: 1, h: 3, l: -4, c: -3, bias: -1 },
    { o: -3, h: 0, l: -7, c: -5, bias: -1 },
    { o: -5, h: -2, l: -9, c: -7, bias: -1 },
    { o: -7, h: -4, l: -12, c: -10, bias: -1 },
  ];

  const preliminary: FootprintCandle[] = rawSteps.map((step, idx) => {
    const open = Number((baseAnchor + step.o * tick).toFixed(2));
    const high = Number((baseAnchor + step.h * tick).toFixed(2));
    const low = Number((baseAnchor + step.l * tick).toFixed(2));
    const close = Number((baseAnchor + step.c * tick).toFixed(2));

    const clusters: PriceClusterLevel[] = [];
    for (let pStep = step.l; pStep <= step.h; pStep += 1) {
      const price = Number((baseAnchor + pStep * tick).toFixed(2));
      const distFromClose = Math.abs(pStep - step.c);
      const baseVol = Math.max(8, 52 - distFromClose * 7);
      const askVolume = step.bias > 0 ? Math.round(baseVol * 1.45) : Math.round(baseVol * 0.55);
      const bidVolume = step.bias < 0 ? Math.round(baseVol * 1.6) : Math.round(baseVol * 0.65);
      const delta = calculateClusterDelta(bidVolume, askVolume);
      clusters.push({
        price,
        bidVolume,
        askVolume,
        totalVolume: bidVolume + askVolume,
        delta,
        buyImbalance: bidVolume > 0 && askVolume / bidVolume >= 2.5,
        sellImbalance: askVolume > 0 && bidVolume / askVolume >= 2.5,
      });
    }

    const buyVolume = clusters.reduce((s, c) => s + c.askVolume, 0);
    const sellVolume = clusters.reduce((s, c) => s + c.bidVolume, 0);
    const pocCluster = clusters.reduce((best, cur) => (cur.totalVolume > best.totalVolume ? cur : best), clusters[0]);

    return {
      openTimeMs: now + idx * 15 * 60 * 1000,
      closeTimeMs: now + (idx + 1) * 15 * 60 * 1000 - 1,
      open,
      high,
      low,
      close,
      volume: buyVolume + sellVolume,
      buyVolume,
      sellVolume,
      delta: buyVolume - sellVolume,
      cvd: 0,
      pocPrice: pocCluster.price,
      clusters,
    };
  });

  const cvdSeries = calculateCumulativeVolumeDelta(preliminary);
  return preliminary.map((c, idx) => ({ ...c, cvd: cvdSeries[idx] }));
}

export function buildDemoOrderBook(symbol: string): OrderBookSnapshot {
  const anchor = symbol.startsWith('ETH') ? 3400 : symbol.startsWith('SOL') ? 184.5 : 96150;
  const tick = symbol.startsWith('ETH') ? 2 : symbol.startsWith('SOL') ? 0.5 : 25;
  const asks = Array.from({ length: 10 }, (_, idx) => {
    const price = Number((anchor + (idx + 1) * tick).toFixed(2));
    const size = Number((18 + ((idx * 7) % 34) + (idx === 4 ? 55 : 0)).toFixed(2));
    const notionalUsd = Math.round(price * size);
    return { price, size, notionalUsd, liquidityIntensity: Math.min(1, size / 85) };
  }).reverse();

  const bids = Array.from({ length: 10 }, (_, idx) => {
    const price = Number((anchor - idx * tick).toFixed(2));
    const size = Number((14 + ((idx * 5) % 28) + (idx === 6 ? 42 : 0)).toFixed(2));
    const notionalUsd = Math.round(price * size);
    return { price, size, notionalUsd, liquidityIntensity: Math.min(1, size / 85) };
  });

  const bestBid = bids[0].price;
  const bestAsk = asks[asks.length - 1].price;
  return enrichOrderBookAnalytics({
    exchange: 'BINANCE_FUTURES',
    symbol,
    timestampMs: Date.UTC(2026, 11, 26, 15, 0, 0),
    sequenceId: 1001,
    syncStatus: 'SYNCED',
    bestBid,
    bestAsk,
    spreadBps: Number((((bestAsk - bestBid) / bestBid) * 10000).toFixed(2)),
    bids,
    asks,
  });
}

export function buildDemoWatchlist(): MarketWatchlistItem[] {
  return [
    { symbol: 'BTCUSDT', exchange: 'BINANCE_FUTURES', lastPrice: 96150.0, change24hPct: -1.84, volume24hUsd: 4_820_000_000, cvdBias: 'NEGATIVE', feedStatus: 'DISCONNECTED' },
    { symbol: 'ETHUSDT', exchange: 'BINANCE_FUTURES', lastPrice: 3400.0, change24hPct: -2.41, volume24hUsd: 2_310_000_000, cvdBias: 'NEGATIVE', feedStatus: 'DISCONNECTED' },
    { symbol: 'SOLUSDT', exchange: 'BINANCE_FUTURES', lastPrice: 184.5, change24hPct: -3.12, volume24hUsd: 1_190_000_000, cvdBias: 'NEGATIVE', feedStatus: 'DISCONNECTED' },
    { symbol: 'BNBUSDT', exchange: 'BYBIT_PERP', lastPrice: 682.4, change24hPct: -0.76, volume24hUsd: 412_000_000, cvdBias: 'NEUTRAL', feedStatus: 'DISCONNECTED' },
    { symbol: 'XRPUSDT', exchange: 'BYBIT_PERP', lastPrice: 2.18, change24hPct: 0.42, volume24hUsd: 690_000_000, cvdBias: 'POSITIVE', feedStatus: 'DISCONNECTED' },
    { symbol: 'AVAXUSDT', exchange: 'BINANCE_FUTURES', lastPrice: 39.2, change24hPct: -2.95, volume24hUsd: 285_000_000, cvdBias: 'NEGATIVE', feedStatus: 'DISCONNECTED' },
  ];
}

export function buildDemoShortSignal(symbol: string): ShortSignalCandidate {
  const entry = symbol.startsWith('ETH') ? 3412 : symbol.startsWith('SOL') ? 185.5 : 96225;
  const sl = symbol.startsWith('ETH') ? 3452 : symbol.startsWith('SOL') ? 188.0 : 96650;
  const tp1 = symbol.startsWith('ETH') ? 3320 : symbol.startsWith('SOL') ? 179.5 : 95250;
  const tp2 = symbol.startsWith('ETH') ? 3260 : symbol.startsWith('SOL') ? 175.0 : 94500;

  const baseCandidate: ShortSignalCandidate = {
    id: `DEMO-${symbol}-15M`,
    symbol,
    exchange: 'BINANCE_FUTURES',
    timeframe: '15m',
    htfConfirmation: '1h',
    direction: 'SHORT',
    compositeScore: 84,
    entryPrice: entry,
    stopLoss: sl,
    takeProfit1: tp1,
    takeProfit2: tp2,
    riskRewardRatio: 0,
    recommendedLeverage: 10,
    status: 'VALIDATED',
    autoExecution: false,
    createdAtMs: Date.UTC(2026, 11, 26, 15, 0, 0),
    agents: [
      { agentKey: 'market_scanner', agentName: 'Market Scanner', score: 86, verdict: 'PASS', rationale: 'Negative 15m/1h delta alignment with ask liquidity overhead.' },
      { agentKey: 'technical_analyst', agentName: 'Technical Analyst', score: 83, verdict: 'PASS', rationale: 'Price trading below EMA21, VWAP, and Value Area High.' },
      { agentKey: 'quant_analyst', agentName: 'Quant Analyst', score: 85, verdict: 'PASS', rationale: 'Bearish CVD slope and stacked sell imbalance detected.' },
      { agentKey: 'risk_manager', agentName: 'Risk Manager', score: 82, verdict: 'PASS', rationale: 'Leverage capped at 10x (<=15x max); RR exceeds 1:2.2.' },
      { agentKey: 'signal_validator', agentName: 'Signal Validator', score: 84, verdict: 'PASS', rationale: 'All SHORT-only policy rules verified; signal-only mode active.' },
    ],
    rejectionReasons: [],
  };

  const validation = validateShortSignalPolicy(baseCandidate);
  return {
    ...baseCandidate,
    riskRewardRatio: validation.riskRewardRatio,
    status: validation.valid ? 'VALIDATED' : 'REJECTED',
    rejectionReasons: validation.reasons,
  };
}

// Explicit static DEMO structural series for backtest UI inspection ONLY when explicitly selected.
// Never labeled as live or recorded exchange history.
export function buildDemoBacktestSeries(symbol: string, bars = 48): FootprintCandle[] {
  const baseAnchor = symbol.startsWith('ETH') ? 3420 : symbol.startsWith('SOL') ? 188 : 96400;
  const tick = symbol.startsWith('ETH') ? 2 : symbol.startsWith('SOL') ? 0.5 : 25;
  const startMs = Date.UTC(2026, 11, 20, 0, 0, 0);
  const pattern = [2, 3, 2, -1, -3, -2, 1, 2, -2, -4, -3, -5, 1, -2, -3, -4];

  const preliminary: FootprintCandle[] = [];
  let cursorSteps = 0;

  for (let i = 0; i < bars; i++) {
    const move = pattern[i % pattern.length];
    const openStep = cursorSteps;
    const closeStep = cursorSteps + move;
    const highStep = Math.max(openStep, closeStep) + 3;
    const lowStep = Math.min(openStep, closeStep) - 3;
    cursorSteps = closeStep;

    const open = Number((baseAnchor + openStep * tick).toFixed(2));
    const high = Number((baseAnchor + highStep * tick).toFixed(2));
    const low = Number((baseAnchor + lowStep * tick).toFixed(2));
    const close = Number((baseAnchor + closeStep * tick).toFixed(2));

    const bearishBias = move <= 0;
    const clusters: PriceClusterLevel[] = [];
    for (let pStep = lowStep; pStep <= highStep; pStep += 1) {
      const price = Number((baseAnchor + pStep * tick).toFixed(2));
      const baseVol = 24 + ((i + Math.abs(pStep)) % 19);
      const askVolume = bearishBias ? Math.round(baseVol * 0.55) : Math.round(baseVol * 1.45);
      const bidVolume = bearishBias ? Math.round(baseVol * 1.75) : Math.round(baseVol * 0.65);
      const delta = calculateClusterDelta(bidVolume, askVolume);
      clusters.push({
        price,
        bidVolume,
        askVolume,
        totalVolume: bidVolume + askVolume,
        delta,
        buyImbalance: bidVolume > 0 && askVolume / bidVolume >= 2.5,
        sellImbalance: askVolume > 0 && bidVolume / askVolume >= 2.5,
      });
    }

    const buyVolume = clusters.reduce((s, c) => s + c.askVolume, 0);
    const sellVolume = clusters.reduce((s, c) => s + c.bidVolume, 0);
    const pocCluster = clusters.reduce((best, cur) => (cur.totalVolume > best.totalVolume ? cur : best), clusters[0]);

    preliminary.push({
      openTimeMs: startMs + i * 15 * 60 * 1000,
      closeTimeMs: startMs + (i + 1) * 15 * 60 * 1000 - 1,
      open,
      high,
      low,
      close,
      volume: buyVolume + sellVolume,
      buyVolume,
      sellVolume,
      delta: buyVolume - sellVolume,
      cvd: 0,
      pocPrice: pocCluster.price,
      clusters,
    });
  }

  const cvdSeries = calculateCumulativeVolumeDelta(preliminary);
  return preliminary.map((c, idx) => ({ ...c, cvd: cvdSeries[idx] }));
}
