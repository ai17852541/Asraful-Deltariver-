export interface ModuleArchitectureSpec {
  id: number;
  key: string;
  name: string;
  layer: 'ui' | 'orderflow' | 'quant' | 'ai' | 'infra';
  phase: 1 | 2 | 3 | 4;
  status: 'SCAFFOLDED' | 'PLANNED';
  experimental: boolean;
  summary: string;
}

export const CORE_MODULE_REGISTRY: ModuleArchitectureSpec[] = [
  { id: 1, key: 'dashboard', name: 'Trading Dashboard', layer: 'ui', phase: 1, status: 'SCAFFOLDED', experimental: false, summary: 'Multi-panel responsive workspace shell with watchlist, chart stage, and order-flow panels.' },
  { id: 2, key: 'footprint', name: 'Real-time Footprint Charts', layer: 'orderflow', phase: 1, status: 'SCAFFOLDED', experimental: false, summary: 'Custom HTML5 Canvas bid x ask footprint renderer with candle body, wick, and delta cells.' },
  { id: 3, key: 'clusters', name: 'Bid x Ask Volume Clusters', layer: 'orderflow', phase: 1, status: 'SCAFFOLDED', experimental: false, summary: 'Price-level buy vs sell aggression histogram and cluster intensity mapping.' },
  { id: 4, key: 'cvd', name: 'Cumulative Volume Delta', layer: 'orderflow', phase: 1, status: 'SCAFFOLDED', experimental: false, summary: 'Running cumulative delta calculation and session reset logic.' },
  { id: 5, key: 'divergence', name: 'Delta Divergence', layer: 'orderflow', phase: 2, status: 'SCAFFOLDED', experimental: false, summary: 'Automated price high vs delta lower-high bearish divergence detection.' },
  { id: 6, key: 'imbalance', name: 'Stacked Imbalance', layer: 'orderflow', phase: 1, status: 'SCAFFOLDED', experimental: false, summary: 'Diagonal bid/ask ratio imbalance detection (300%+ threshold across consecutive levels).' },
  { id: 7, key: 'volume-profile', name: 'Volume Profile (POC, VAH, VAL)', layer: 'orderflow', phase: 1, status: 'SCAFFOLDED', experimental: false, summary: '70% Value Area calculation with Point of Control and High/Low boundary levels.' },
  { id: 8, key: 'hvn-lvn', name: 'HVN / LVN Nodes', layer: 'orderflow', phase: 2, status: 'SCAFFOLDED', experimental: false, summary: 'High Volume Node liquidity magnets and Low Volume Node rejection zones.' },
  { id: 9, key: 'heatmap', name: 'Order Book Liquidity Heatmap', layer: 'orderflow', phase: 2, status: 'SCAFFOLDED', experimental: false, summary: 'Historical L2 depth resting liquidity heatmap paired with best bid/ask spread.' },
  { id: 10, key: 'large-trades', name: 'Large Trade Detection', layer: 'orderflow', phase: 2, status: 'SCAFFOLDED', experimental: false, summary: 'Institutional block print filtering by dynamic notional USDT threshold.' },
  { id: 11, key: 'absorption', name: 'Absorption Detection', layer: 'orderflow', phase: 2, status: 'SCAFFOLDED', experimental: false, summary: 'High aggressive buying volume failing to advance price at passive ask walls.' },
  { id: 12, key: 'market-structure', name: 'Market Structure (BOS / CHoCH)', layer: 'quant', phase: 2, status: 'SCAFFOLDED', experimental: false, summary: 'Swing high/low pivot engine tracking Break of Structure and Change of Character.' },
  { id: 13, key: 'indicators', name: '20 Technical Indicators', layer: 'quant', phase: 1, status: 'SCAFFOLDED', experimental: false, summary: 'Pure TypeScript suite of 20 deterministic momentum, volatility, trend, and volume indicators.' },
  { id: 14, key: 'math-engine', name: 'Mathematical Analysis Engine', layer: 'quant', phase: 2, status: 'SCAFFOLDED', experimental: false, summary: 'Z-score normalization, linear regression slope, entropy, and multi-factor confluence math.' },
  { id: 15, key: 'ai-agents', name: 'Five Specialized AI Agents', layer: 'ai', phase: 3, status: 'SCAFFOLDED', experimental: true, summary: 'Market Scanner, Technical Analyst, Quant Analyst, Risk Manager, and Signal Validator.' },
  { id: 16, key: 'short-engine', name: 'SHORT Signal Engine', layer: 'ai', phase: 3, status: 'SCAFFOLDED', experimental: false, summary: 'Strict 15m + 1H SHORT-only scoring (>=80/100, <=15x leverage, >=1:2 RR, signal-only).' },
  { id: 17, key: 'backtesting', name: 'Historical Backtesting', layer: 'quant', phase: 4, status: 'SCAFFOLDED', experimental: true, summary: 'Bar-by-bar replay harness against stored MySQL footprint & L2 records.' },
  { id: 18, key: 'telegram', name: 'Telegram Signal Integration', layer: 'infra', phase: 3, status: 'SCAFFOLDED', experimental: false, summary: 'Server-side authenticated dispatch of validated SHORT alerts to Telegram channels.' },
  { id: 19, key: 'connectivity', name: 'Exchange Connectivity', layer: 'infra', phase: 2, status: 'SCAFFOLDED', experimental: false, summary: 'Binance USDT Futures & Bybit USDT Perpetual WebSocket manager with heartbeat and deduplication.' },
  { id: 20, key: 'monitoring', name: 'Settings & Monitoring', layer: 'infra', phase: 1, status: 'SCAFFOLDED', experimental: false, summary: 'System health diagnostics, staleness thresholds, MySQL schema status, and runtime flags.' },
];
