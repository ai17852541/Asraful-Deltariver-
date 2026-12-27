import type { ExchangeCode, Timeframe } from './trading.ts';

export type ClusterDisplayMode =
  | 'TOTAL_VOLUME'
  | 'BUY_SELL_VOLUME'
  | 'DELTA'
  | 'TOTAL_VOL_BALANCE'
  | 'VOL_DELTA_OVERLAY'
  | 'TOTAL_VOL_PLUS_DELTA';

export type ChartRenderStyle = 'FOOTPRINT' | 'CANDLES' | 'OHLC_BARS' | 'LINE';

export type ClusterWidthPreset = 'NARROW' | 'MEDIUM' | 'WIDE';

export type ChartLayoutMode = '1x1' | '1x2' | '2x1' | '2x2';

export type DrawingToolType =
  | 'CURSOR'
  | 'HLINE'
  | 'TRENDLINE'
  | 'RAY'
  | 'CHANNEL'
  | 'RECTANGLE'
  | 'PRICE_ZONE'
  | 'FIBONACCI'
  | 'RISK_REWARD'
  | 'RULER'
  | 'CALLOUT'
  | 'TEXT'
  | 'VP_RANGE';

export type ChartTimeLabelMode = 'UTC' | 'BDT' | 'LOCAL';

export type IndicatorCategoryKey =
  | 'VOLUME'
  | 'CLUSTER'
  | 'DELTA'
  | 'CUMULATIVE_DELTA'
  | 'DOM'
  | 'HEATMAP'
  | 'MACD'
  | 'RSI'
  | 'CCI'
  | 'STOCHASTIC'
  | 'ATR'
  | 'BOLLINGER_BANDS'
  | 'VWAP'
  | 'ZIGZAG'
  | 'IMPULSE_LEVEL'
  | 'BIG_TRADES'
  | 'CUSTOM_FILTERS';

export interface IndicatorConfigItem {
  key: IndicatorCategoryKey;
  label: string;
  enabled: boolean;
  placement: 'OVERLAY' | 'SUBCHART';
  supportsSubchart: boolean;
  params: Record<string, number | string | boolean>;
  primaryColor: string;
  secondaryColor: string;
  transparency: number; // 0..1 opacity
  displayStyle: 'HISTOGRAM' | 'LINE' | 'BARS' | 'CELLS' | 'ZONES';
  alertEnabled: boolean;
  alertThreshold: number;
}

export interface ChartDrawingObject {
  id: string;
  paneId: string;
  symbol: string;
  type: Exclude<DrawingToolType, 'CURSOR'>;
  t1Ms: number;
  p1: number;
  t2Ms: number;
  p2: number;
  color: string;
  label?: string;
  locked?: boolean;
  visible?: boolean;
  lineWidth?: number;
  lineStyle?: 'SOLID' | 'DASHED' | 'DOTTED';
  targetSubchartKey?: IndicatorCategoryKey;
  createdAtMs: number;
}

export interface ClusterVisualSettings {
  displayMode: ClusterDisplayMode;
  chartStyle: ChartRenderStyle;
  clusterWidth: ClusterWidthPreset;
  pricePrecision: number;
  volumePrecision: number;
  minVolumeFilter: number;
  highlightPoc: boolean;
  showMaxDelta: boolean;
  showDiagonalImbalance: boolean;
  showStackedImbalance: boolean;
  bidColor: string;
  askColor: string;
  pocColor: string;
  imbalanceColor: string;
  transparency: number;
}

export interface TerminalTickerTab {
  id: string;
  title: string;
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  linked: boolean;
  clusterSettings: ClusterVisualSettings;
}

export interface ChartPaneConfig {
  paneId: string;
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  linked: boolean;
  clusterSettings: ClusterVisualSettings;
}

export interface PanelLayoutSettings {
  leftWidth: number;
  leftCollapsed: boolean;
  rightWidth: number;
  rightCollapsed: boolean;
  bottomHeight: number;
  bottomCollapsed: boolean;
  activeRightTab: 'DOM' | 'VOLUME_PROFILE' | 'SHORT_AI';
  activeBottomTab:
    | 'VOLUME_TIME_PRICE'
    | 'DUAL_CVD'
    | 'BIG_TRADES'
    | 'HIST_HEATMAP'
    | 'DOM_DEPTH'
    | 'IMBALANCE_FVG'
    | 'ZIGZAG_ZONER'
    | 'AGENTS_SHORT'
    | 'BACKTEST_PAPER'
    | 'ORDERS_ALERTS'
    | 'ECO_OPTIONS'
    | 'NOTIFICATIONS'
    | 'CONNECTIVITY';
}

export interface SavedWorkspacePreset {
  name: string;
  savedAtMs: number;
  layoutMode: ChartLayoutMode;
  syncTimeframe: boolean;
  syncCrosshair: boolean;
  syncScroll: boolean;
  syncZoom?: boolean;
  shareDrawings?: boolean;
  showSessionMarkers?: boolean;
  timeLabelMode?: ChartTimeLabelMode;
  profileBarWidthScale?: number;
  tabs: TerminalTickerTab[];
  activeTabId: string;
  panes: ChartPaneConfig[];
  panels: PanelLayoutSettings;
  indicators: Record<IndicatorCategoryKey, IndicatorConfigItem>;
}

export interface ImpulseFvgZone {
  id: string;
  direction: 'BULLISH_FVG' | 'BEARISH_FVG';
  startTimeMs: number;
  endTimeMs: number;
  highPrice: number;
  lowPrice: number;
  imbalanceRatio: number;
  mitigated: boolean;
}

export interface ZigZagPivot {
  candleIndex: number;
  timeMs: number;
  price: number;
  kind: 'HIGH' | 'LOW';
  legDelta: number;
}

export interface ZonerPriceZone {
  id: string;
  kind: 'SUPPLY' | 'DEMAND';
  topPrice: number;
  bottomPrice: number;
  strengthVolume: number;
  originTimeMs: number;
}
