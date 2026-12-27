export type ExchangeCode = 'BINANCE_FUTURES' | 'BYBIT_PERP';

export type FeedStatus =
  | 'DISCONNECTED'
  | 'LIVE'
  | 'REST_POLLING'
  | 'STALE'
  | 'DELAYED'
  | 'DATA_UNAVAILABLE'
  | 'NOT_CONFIGURED';

export type Timeframe = '1m' | '5m' | '15m' | '1h' | '4h';

export type WorkspaceSection =
  | 'dashboard'
  | 'orderflow'
  | 'liquidity'
  | 'indicators'
  | 'signals'
  | 'backtesting'
  | 'connectivity'
  | 'monitoring';

export type CoreModuleKey =
  | 'dashboard'
  | 'footprint'
  | 'clusters'
  | 'cvd'
  | 'divergence'
  | 'imbalance'
  | 'volume-profile'
  | 'hvn-lvn'
  | 'heatmap'
  | 'large-trades'
  | 'absorption'
  | 'market-structure'
  | 'indicators'
  | 'math-engine'
  | 'ai-agents'
  | 'short-engine'
  | 'backtesting'
  | 'telegram'
  | 'connectivity'
  | 'monitoring';

export interface CoreModuleDescriptor {
  id: number;
  key: CoreModuleKey;
  name: string;
  section: WorkspaceSection;
  phase: 1 | 2 | 3 | 4;
  experimental: boolean;
  summary: string;
}

export interface PriceClusterLevel {
  price: number;
  bidVolume: number;
  askVolume: number;
  totalVolume: number;
  delta: number;
  deltaPct?: number;
  buyImbalance: boolean;
  sellImbalance: boolean;
  horizontalImbalance?: 'BUY' | 'SELL' | 'NONE';
  buyRatio?: number;
  sellRatio?: number;
}

export interface FootprintCandle {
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
  clusters: PriceClusterLevel[];
  sourceExchange?: ScannerExchangeCode;
  sourceEndpoint?: string;
  exchangeEventTimeMs?: number;
  localReceiveTimeMs?: number;
  dataType?: 'WS_TRADE_FOOTPRINT' | 'REST_KLINE_TAKER_VOL' | 'REST_KLINE_OHLCV';
  buySellVolumeAvailable?: boolean;
  footprintAvailable?: boolean;
}

export type VolumeProfileMode = 'FIXED_RANGE' | 'SESSION' | 'DEVELOPING';

export interface VolumeProfileNode {
  price: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
  heatIntensity: number; // 0..1 normalized volume heatmap intensity
  classification: 'POC' | 'HVN' | 'LVN' | 'NORMAL';
  inValueArea: boolean;
}

export interface DevelopingProfilePoint {
  openTimeMs: number;
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  cumulativeVolume: number;
}

export interface HistoricalProfileSession {
  sessionDateUtc: string;
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  totalVolume: number;
}

export interface ProfileDrawingMarker {
  id: string;
  label: string;
  price: number;
  kind: 'NAKED_POC' | 'REFERENCE_LEVEL' | 'SUPPLY_ZONE';
}

export interface VolumeProfileSummary {
  mode: VolumeProfileMode;
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  totalVolume: number;
  buyVolumeTotal: number;
  sellVolumeTotal: number;
  targetValueAreaPct: number;
  valueAreaVolumePct: number;
  hvnPrices: number[];
  lvnPrices: number[];
  nodes: VolumeProfileNode[];
  developingSeries: DevelopingProfilePoint[];
  historicalSessions: HistoricalProfileSession[];
}

export interface StackedImbalanceZone {
  candleTimeMs: number;
  direction: 'BUY_STACK' | 'SELL_STACK';
  startPrice: number;
  endPrice: number;
  consecutiveLevels: number;
  maxRatio: number;
}

export interface DiagonalImbalanceEvent {
  candleTimeMs: number;
  price: number;
  comparedPrice: number;
  direction: 'DIAGONAL_BUY' | 'DIAGONAL_SELL';
  ratio: number;
  dominantVolume: number;
  opposingVolume: number;
}

export interface VolumeImbalanceSummary {
  diagonalBuyCount: number;
  diagonalSellCount: number;
  horizontalBuyCount: number;
  horizontalSellCount: number;
  stackedZones: StackedImbalanceZone[];
  diagonalEvents: DiagonalImbalanceEvent[];
}

export interface DeltaDivergenceSignal {
  candleTimeMs: number;
  type: 'BEARISH_DIVERGENCE' | 'BULLISH_DIVERGENCE';
  pricePrev: number;
  priceCurr: number;
  cvdPrev: number;
  cvdCurr: number;
}

export interface AggressionSpikeEvent {
  candleTimeMs: number;
  dominantSide: 'AGGRESSIVE_BUYERS' | 'AGGRESSIVE_SELLERS';
  delta: number;
  zScore: number;
  buyRatioPct: number;
  closePrice: number;
}

export interface DeltaSeriesPoint {
  openTimeMs: number;
  delta: number;
  cumulativeCvd: number;
  sessionCvd: number;
  rollingCvd: number;
  deltaZScore: number;
  deltaMomentum: number;
}

export interface DeltaAnalyticsSummary {
  cumulativeCvd: number;
  sessionCvd: number;
  rollingCvd: number;
  rollingWindow: number;
  deltaZScore: number;
  deltaMomentum: number;
  aggressionBias: 'AGGRESSIVE_BUYERS' | 'AGGRESSIVE_SELLERS' | 'BALANCED' | 'UNAVAILABLE';
  buyerAggressionPct: number;
  sellerAggressionPct: number;
  divergences: DeltaDivergenceSignal[];
  aggressionEvents: AggressionSpikeEvent[];
  series: DeltaSeriesPoint[];
}

export interface OrderBookLevel {
  price: number;
  size: number;
  notionalUsd: number;
  liquidityIntensity: number;
  deltaSize?: number; // Change vs previous snapshot (Liquidity Change Tracking)
}

export interface LargeRestingOrder {
  price: number;
  side: 'BID_WALL' | 'ASK_WALL';
  size: number;
  notionalUsd: number;
  distanceBps: number;
  status: 'RESTING_LIQUIDITY'; // Strictly distinct from executed trades
}

export interface LiquidityZone {
  side: 'BID_ZONE' | 'ASK_ZONE';
  startPrice: number;
  endPrice: number;
  totalNotionalUsd: number;
  peakPrice: number;
}

export interface LiquiditySweepEvent {
  timestampMs: number;
  direction: 'UPSIDE_SWEEP' | 'DOWNSIDE_SWEEP';
  clearedLevels: number;
  priceFrom: number;
  priceTo: number;
  notionalClearedUsd: number;
}

export interface OrderBookSnapshot {
  exchange: ExchangeCode;
  symbol: string;
  timestampMs: number;
  sequenceId?: number;
  syncStatus?: 'SYNCED' | 'RESYNC_REQUIRED';
  bestBid: number;
  bestAsk: number;
  spreadBps: number;
  orderBookImbalance: number; // [-1, +1]
  bidDepthNotionalUsd: number;
  askDepthNotionalUsd: number;
  top3BidConcentrationPct: number;
  top3AskConcentrationPct: number;
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  largeRestingOrders?: LargeRestingOrder[];
  liquidityZones?: LiquidityZone[];
  sourceExchange?: ScannerExchangeCode;
  sourceEndpoint?: string;
  localReceiveTimeMs?: number;
}

export interface LargeTradeEvent {
  id: string;
  exchange: ExchangeCode;
  symbol: string;
  side: 'BUY' | 'SELL';
  price: number;
  quantity: number;
  notionalUsd: number;
  timestampMs: number;
}

export interface AbsorptionZone {
  candleTimeMs: number;
  price: number;
  absorbedSide: 'BUY_ABSORBED_AT_ASK' | 'SELL_ABSORBED_AT_BID';
  volume: number;
  delta: number;
  priceDisplacementPct: number;
}

export interface StructureEvent {
  timestampMs: number;
  type: 'BOS' | 'CHoCH';
  bias: 'BEARISH' | 'BULLISH';
  levelPrice: number;
}

export interface AgentScoreCard {
  agentKey: 'market_scanner' | 'technical_analyst' | 'quant_analyst' | 'risk_manager' | 'signal_validator';
  agentName: string;
  score: number;
  verdict: 'PASS' | 'CAUTION' | 'REJECT' | 'STANDBY';
  rationale: string;
  metrics?: Record<string, string | number | boolean>;
}

export interface ShortEvidenceItem {
  id: number;
  key: string;
  label: string;
  correlationGroup: string;
  triggered: boolean;
  rawWeight: number;
  correlationAdjustedWeight: number;
  scoreContribution: number;
  detail: string;
}

export interface ShortSignalCandidate {
  id: string;
  symbol: string;
  exchange: ExchangeCode;
  sourceExchange?: ScannerExchangeCode;
  timeframe: '15m' | '1h';
  htfConfirmation: '1h';
  direction: 'SHORT';
  strategyVersion?: string;
  compositeScore: number;
  calibratedConfidencePct?: number;
  entryPrice: number;
  entryZone?: { low: number; high: number };
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3?: number;
  riskRewardRatio: number;
  recommendedLeverage: number;
  status: 'VALIDATED' | 'REJECTED' | 'STANDBY';
  autoExecution: false;
  createdAtMs: number;
  expiresAtMs?: number;
  agents: AgentScoreCard[];
  rejectionReasons: string[];
  evidences?: ShortEvidenceItem[];
  invalidationConditions?: string[];
  analysis15m?: {
    trendBias: string;
    rsi: number | null;
    macdHist: number;
    supertrend: string;
    adx: number;
    minusDi: number;
    plusDi: number;
    deltaZScore: number;
  };
  analysis1h?: {
    trendBias: string;
    emaBearishAligned: boolean;
    supertrend: string;
    pocPrice: number;
    vahPrice: number;
    valPrice: number;
    cvdSlope: number;
  };
  footprintEvidence?: {
    sellImbalanceCount: number;
    stackedSellZones: number;
    absorptionCount: number;
  };
  cvdEvidence?: {
    sessionCvd: number;
    bearishDivergence: boolean;
    deltaZScore: number;
    deltaMomentum: number;
  };
  liquidityEvidence?: {
    orderBookImbalance: number;
    upsideSweepDetected: boolean;
    askWallsCount: number;
    spreadBps: number;
  };
  dataFreshnessOk?: boolean;
  closedCandleConfirmed?: boolean;
}

export interface StrategyVersionSpec {
  version: string;
  name: string;
  description: string;
  minScore: number;
  minRiskReward: number;
  maxLeverage: number;
  correlationGroupDiscount: number;
  createdAtMs: number;
}

export interface BacktestConfig {
  strategyVersion: string;
  exchange: ExchangeCode;
  symbol: string;
  timeframe: '15m' | '1h';
  initialCapitalUsd: number;
  riskPerTradePct: number;
  minScore: number;
  maxLeverage: number;
  minRiskReward: number;
  feeBpsPerSide: number;
  slippageBpsPerSide: number;
  fundingRateBps8h: number;
  trainRatio: number;
  validationRatio: number;
  purgeGapBars: number;
  monteCarloIterations: number;
}

export interface BacktestTradeRecord {
  id: string;
  runId: string;
  segment: 'TRAIN' | 'VALIDATION' | 'OUT_OF_SAMPLE';
  symbol: string;
  exchange: ExchangeCode;
  entryTimeMs: number;
  exitTimeMs: number;
  entryPrice: number;
  exitPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  exitReason: 'TP1' | 'TP2' | 'TP3' | 'STOP_LOSS' | 'END_OF_DATA';
  leverage: number;
  signalScore: number;
  grossPnlUsd: number;
  feesUsd: number;
  slippageUsd: number;
  fundingUsd: number;
  netPnlUsd: number;
  rMultiple: number;
  maePct: number;
  mfePct: number;
  holdingMinutes: number;
}

export interface BacktestPerformanceMetrics {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  breakevenTrades: number;
  winRatePct: number;
  netProfitUsd: number;
  grossProfitUsd: number;
  grossLossUsd: number;
  profitFactor: number;
  expectancyR: number;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  avgMaePct: number;
  avgMfePct: number;
  avgHoldingMinutes: number;
  maxConsecutiveLosses: number;
  totalFeesUsd: number;
  totalSlippageUsd: number;
  totalFundingUsd: number;
}

export interface EquityCurvePoint {
  timestampMs: number;
  equityUsd: number;
  drawdownPct: number;
  segment: 'TRAIN' | 'VALIDATION' | 'OUT_OF_SAMPLE';
}

export interface WalkForwardWindowResult {
  windowIndex: number;
  segment: 'TRAIN' | 'VALIDATION' | 'OUT_OF_SAMPLE';
  startTimeMs: number;
  endTimeMs: number;
  purgedBarsBefore: number;
  candleCount: number;
  metrics: BacktestPerformanceMetrics;
}

export interface BacktestRunResult {
  runId: string;
  strategyVersion: string;
  datasetSource: 'RECORDED_HISTORY' | 'UNAVAILABLE';
  datasetNote: string;
  status: 'COMPLETED' | 'UNAVAILABLE_DATASET';
  candleCount: number;
  config: BacktestConfig;
  metrics: BacktestPerformanceMetrics;
  outOfSampleMetrics: BacktestPerformanceMetrics;
  trades: BacktestTradeRecord[];
  equityCurve: EquityCurvePoint[];
  walkForward: WalkForwardWindowResult[];
  monteCarlo: {
    iterations: number;
    medianReturnPct: number;
    p5DrawdownPct: number;
    p95ReturnPct: number;
    ruinProbabilityPct: number;
  };
  createdAtMs: number;
}

export interface PaperAccountState {
  id: string;
  initialBalanceUsd: number;
  cashBalanceUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  equityUsd: number;
  totalFeesUsd: number;
  totalSlippageUsd: number;
  updatedAtMs: number;
}

export interface PaperTradeRecord {
  id: string;
  signalId: string;
  strategyVersion: string;
  symbol: string;
  exchange: ExchangeCode;
  direction: 'SHORT';
  status: 'OPEN' | 'CLOSED';
  entryTimeMs: number;
  exitTimeMs: number | null;
  entryPrice: number;
  markPrice: number;
  exitPrice: number | null;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  sizeUsd: number;
  leverage: number;
  feesUsd: number;
  slippageUsd: number;
  fundingUsd?: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  predictedProbPct: number;
  actualOutcome: 'PENDING' | 'WIN' | 'LOSS' | 'BREAKEVEN';
  exitReason: string | null;
  originalSizeUsd?: number;
  breakevenActivated?: boolean;
  trailingStopPct?: number | null;
  trailingLowWatermark?: number | null;
  partialCloses?: Array<{
    closedAtMs: number;
    closePct: number;
    closedSizeUsd: number;
    exitPrice: number;
    realizedPnlUsd: number;
    feeUsd: number;
  }>;
}

export interface MarketWatchlistItem {
  symbol: string;
  exchange: ExchangeCode;
  lastPrice: number | null;
  change24hPct: number | null;
  volume24hUsd: number | null;
  cvdBias: 'NEGATIVE' | 'POSITIVE' | 'NEUTRAL' | 'UNAVAILABLE';
  feedStatus: FeedStatus;
}

export interface IndicatorSnapshot {
  id: number;
  name: string;
  category: 'Trend' | 'Momentum' | 'Volatility' | 'Volume' | 'Quant';
  value: string;
  bias: 'BEARISH' | 'BULLISH' | 'NEUTRAL' | 'N/A';
  visible?: boolean;
}

export interface IndicatorSettingsConfig {
  rsiPeriod: number;
  cciPeriod: number;
  bbPeriod: number;
  bbStdDev: number;
  atrPeriod: number;
  supertrendPeriod: number;
  supertrendMultiplier: number;
  donchianPeriod: number;
  keltnerPeriod: number;
  keltnerMultiplier: number;
  mfiPeriod: number;
  adxPeriod: number;
  hurstWindow: number;
  regressionPeriod: number;
  visibleMap: Record<number, boolean>;
}

export interface MathematicsDashboardSummary {
  status: 'READY' | 'INSUFFICIENT_DATA';
  hurstExponent: number;
  regime: 'TRENDING' | 'MEAN_REVERTING' | 'RANDOM_WALK' | 'INSUFFICIENT_DATA';
  regressionSlope: number;
  regressionRSquared: number;
  regressionForecast: number;
  priceZScore: number;
  volumeZScore: number;
  rawUncalibratedScore: number; // Explicitly NOT a win probability
  calibratedBearishProbability: number; // Correlation-adjusted Bayesian + Sigmoid posterior [0..1]
  effectiveIndependentFactors: number;
  totalFactorsEvaluated: number;
  averagePairwiseCorrelation: number;
  correlationMatrix: Array<{
    pair: string;
    pearsonR: number;
  }>;
  atrRiskModel: {
    atrValue: number;
    stopDistance: number;
    targetDistance2R: number;
    suggestedLeverageCap: number;
    riskRewardRatio: number;
  };
  expectedValueR: number;
  monteCarlo: {
    iterations: number;
    tradesPerRun: number;
    medianReturnPct: number;
    p5DrawdownPct: number;
    p95ReturnPct: number;
    ruinProbabilityPct: number;
  };
}

export interface BacktestSummary {
  runId: string;
  strategyName: string;
  symbol: string;
  timeframe: '15m' | '1h';
  status: 'NOT_RUN' | 'COMPLETED';
  tradesCount: number;
  winRatePct: number | null;
  profitFactor: number | null;
  maxDrawdownPct: number | null;
  note: string;
}

export type TrackedSignalOutcome = 'PENDING' | 'SL_HIT' | 'TP_HIT';

export interface TrackedSignalLifecycle {
  signalId: string;
  exchange: ExchangeCode;
  sourceExchange?: ScannerExchangeCode;
  symbol: string;
  timeframe: '15m' | '1h';
  direction: 'SHORT';
  strategyVersion: string;
  compositeScore: number;
  entryPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  takeProfit1: number;
  recommendedLeverage: number;
  allocatedMarginUsd: number;
  status: TrackedSignalOutcome;
  epHitAtMs: number | null;
  epHitPrice: number | null;
  closedAtMs: number | null;
  exitPrice: number | null;
  netPnlUsd: number;
  netMarginPnlPct: number;
  feesUsd: number;
  slippageUsd: number;
  fundingUsd: number;
  paperTradeId: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export type NotificationEventType = 'NEW_SIGNAL' | 'EP_HIT' | 'SL_HIT' | 'TP_HIT' | 'REPORT_6H';

export type TelegramDeliveryStatus = 'NOT_CONFIGURED' | 'PENDING' | 'SENT' | 'FAILED';

export interface SignalNotificationRecord {
  id: string;
  dedupKey: string;
  eventType: NotificationEventType;
  signalId: string | null;
  symbol: string;
  title: string;
  message: string;
  payload: Record<string, unknown>;
  inAppDelivered: boolean;
  telegramStatus: TelegramDeliveryStatus;
  telegramAttempts: number;
  telegramMessageId: string | null;
  telegramLastError: string | null;
  telegramNextRetryAtMs: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SixHourPerformanceReportRecord {
  id: string;
  periodKey: string;
  periodStartMs: number;
  periodEndMs: number;
  periodLabelBdt: string;
  totalSignals: number;
  epHitCount: number;
  slHitCount: number;
  tpHitCount: number;
  pendingCount: number;
  winRatePct: number | null;
  reportText: string;
  telegramStatus: TelegramDeliveryStatus;
  telegramAttempts: number;
  telegramLastError: string | null;
  createdAtMs: number;
}

export type PrimaryNavTab = 'HOME' | 'SIGNAL' | 'ANALYTICS' | 'SETTINGS';

export interface SignalArchiveEvent {
  eventId: string;
  dedupKey: string;
  eventType: Exclude<NotificationEventType, 'REPORT_6H'>;
  signalId: string;
  symbol: string;
  title: string;
  message: string;
  detectedPrice: number | null;
  netPnlUsd: number | null;
  netMarginPnlPct: number | null;
  timestampMs: number;
  dateDdMmYyBdt: string;
  timeBdt: string;
  telegramStatus: TelegramDeliveryStatus;
  telegramAttempts: number;
  telegramLastError: string | null;
}

export interface UnifiedSignalArchiveItem {
  signalId: string;
  symbol: string;
  exchange: ExchangeCode;
  sourceExchange?: ScannerExchangeCode;
  direction: 'SHORT';
  strategyVersion: string;
  timeframe: '15m' | '1h';
  entryPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number | null;
  compositeScore: number;
  calibratedConfidencePct: number;
  recommendedLeverage: number;
  allocatedMarginUsd: number;
  currentStatus: TrackedSignalOutcome;
  hasEpHit: boolean;
  createdAtMs: number;
  generationDateDdMmYy: string;
  generationTimeBdt: string;
  epHitAtMs: number | null;
  epHitPrice: number | null;
  epHitDateBdt: string | null;
  epHitTimeBdt: string | null;
  slHitAtMs: number | null;
  slHitPrice: number | null;
  slHitDateBdt: string | null;
  slHitTimeBdt: string | null;
  tpHitAtMs: number | null;
  tpHitPrice: number | null;
  tpHitDateBdt: string | null;
  tpHitTimeBdt: string | null;
  closedAtMs: number | null;
  exitPrice: number | null;
  netPnlUsd: number;
  netMarginPnlPct: number;
  feesUsd: number;
  slippageUsd: number;
  fundingUsd: number;
  durationMs: number | null;
  paperTradeId: string | null;
  paperTradeStatus: 'OPEN' | 'CLOSED' | null;
  events: SignalArchiveEvent[];
}

export interface AnalyticsGroupRow {
  key: string;
  label: string;
  totalSignals: number;
  epHitCount: number;
  slHitCount: number;
  tpHitCount: number;
  pendingCount: number;
  winRatePct: number | null;
  netPnlUsd: number;
}

export interface SignalAnalyticsSummary {
  timezone: 'Asia/Dhaka (UTC+6)';
  todayDateDdMmYy: string;
  totals: {
    totalSignals: number;
    todaySignals: number;
    newSignalCount: number;
    epHitCount: number;
    slHitCount: number;
    tpHitCount: number;
    pendingCount: number;
    closedCount: number;
    winRatePct: number | null;
    totalNetPnlUsd: number;
  };
  dailyPerformance: AnalyticsGroupRow[];
  exchangePerformance: AnalyticsGroupRow[];
  strategyPerformance: AnalyticsGroupRow[];
  eventTimeline: SignalArchiveEvent[];
  reports6h: SixHourPerformanceReportRecord[];
}

export interface NotificationPreferencesConfig {
  newSignal: boolean;
  epHit: boolean;
  slHit: boolean;
  tpHit: boolean;
  report6h: boolean;
  inAppEnabled: boolean;
  telegramEnabled: boolean;
}

export interface ConfiguredExchangeEntry {
  code: string;
  displayName: string;
  wsEndpoint: string;
  enabled: boolean;
  tradingEnabled: false;
  publicFeedSupported: boolean;
  connectionStatus: FeedStatus | 'NOT_IMPLEMENTED';
  lastTradeTimeMs: number | null;
  lastError: string | null;
  isCustom: boolean;
}

export interface AppSettingsState {
  telegram: {
    configured: boolean;
    enabled: boolean;
    botTokenConfigured: boolean;
    chatIdMasked: string;
    status: 'CONFIGURED' | 'NOT_CONFIGURED' | 'DISABLED';
    lastDeliveryStatus: TelegramDeliveryStatus | null;
    lastDeliveryAtMs: number | null;
    lastError: string | null;
  };
  notifications: NotificationPreferencesConfig;
  exchanges: ConfiguredExchangeEntry[];
  risk: {
    slMarginLossPct: -6;
    tpMarginProfitPct: 12;
    allocatedMarginUsd: number;
    maxLeverage: 15;
    minRiskReward: 2;
    minScore: 80;
    autoExecution: false;
  };
}

export type ScannerExchangeCode =
  | 'BINANCE_FUTURES'
  | 'BYBIT_PERP'
  | 'OKX_SWAP'
  | 'BITGET_FUTURES'
  | 'GATEIO_FUTURES'
  | 'BINGX_SWAP';

export type ScannerRunStatus = 'RUNNING' | 'STOPPED' | 'SCANNING' | 'OFFLINE';

export interface ScannerUniverseEntry {
  key: string; // `${exchange}:${symbol}`
  exchange: ScannerExchangeCode;
  symbol: string;
  nativeSymbol: string;
  baseAsset: string;
  quoteAsset: string;
  contractType: 'USDT_PERPETUAL';
  status: 'TRADING' | 'DELISTED' | 'SUSPENDED';
  lastPrice: number;
  quoteVolume24hUsd: number;
  liquidityScoreUsd: number;
  volatility24hPct: number;
  isNewListing: boolean;
  discoveredAtMs: number;
  lastUpdatedAtMs: number;
  lastScannedAtMs: number | null;
  lastScanStatus: 'PENDING' | 'SCANNED' | 'QUALIFIED' | 'VALIDATED' | 'FAILED' | 'SKIPPED';
  lastScanError: string | null;
  lastScore: number | null;
  lastKer: number | null;
  lastHurst: number | null;
  lastRegime: string | null;
  abnormalVolumeRatio: number | null;
  dataSource?: 'WS' | 'REST' | 'CACHE' | 'NONE';
  footprintAvailable?: boolean;
  buySellVolumeAvailable?: boolean;
  exchangeEventTimeMs?: number | null;
  lastDataGapCount?: number;
}

export interface ScannerCheckpointRecord {
  key: string;
  exchange: ScannerExchangeCode;
  symbol: string;
  lastScanTimeMs: number;
  lastCandleOpenTimeMs: number | null;
  lastStatus: 'SCANNED' | 'QUALIFIED' | 'VALIDATED' | 'FAILED' | 'SKIPPED';
  lastScore: number | null;
  lastError: string | null;
}

export interface ScannerErrorRecord {
  id: string;
  exchange: ScannerExchangeCode | 'SYSTEM';
  symbol: string | null;
  stage: 'DISCOVERY' | 'TICKERS' | 'CANDLES' | 'ORDERBOOK' | 'ANALYSIS' | 'WORKER';
  message: string;
  createdAtMs: number;
}

export interface ScannerConfigSettings {
  enabled: boolean;
  enabledExchanges: Record<ScannerExchangeCode, boolean>;
  minVolumeUsd24h: number;
  minLiquidityUsd: number;
  workerLimit: number;
  maxFreshnessMs: number;
  scanIntervalMs: number;
  universeRefreshIntervalMs: number;
  maxSymbolsPerExchangeCycle: number;
}

export interface ScannerWorkerHealth {
  workerId: number;
  status: 'IDLE' | 'BUSY' | 'RESTARTING' | 'STOPPED';
  currentSymbol: string | null;
  lastHeartbeatMs: number;
  processedCount: number;
  errorCount: number;
  restartCount: number;
}

export interface ScannerExchangeHealth {
  exchange: ScannerExchangeCode;
  displayName: string;
  enabled: boolean;
  status:
    | 'LIVE'
    | 'REST_POLLING'
    | 'STALE'
    | 'DELAYED'
    | 'DISCONNECTED'
    | 'DATA_UNAVAILABLE'
    | 'NOT_CONFIGURED'
    | 'DISABLED';
  eligiblePairs: number;
  scannedPairs: number;
  failedPairs: number;
  lastDiscoveryAtMs: number | null;
  lastTickerRefreshAtMs: number | null;
  lastError: string | null;
  rateLimitRemainingPct: number;
  feedMode: 'WS_FIRST_REST_FALLBACK' | 'REST_PUBLIC';
}

export interface ScannerStateSnapshot {
  status: ScannerRunStatus;
  running: boolean;
  lastScanStartedAtMs: number | null;
  lastScanCompletedAtMs: number | null;
  nextScanAtMs: number | null;
  lastCycleDurationMs: number;
  averageCycleDurationMs: number;
  totalCyclesCompleted: number;
  totalSupportedExchanges: number;
  totalDiscoveredPairs: number;
  totalEligiblePairs: number;
  scannedPairs: number;
  pendingPairs: number;
  failedPairs: number;
  qualifiedOpportunities: number;
  validatedSignalsCount: number;
  newListingsDetected: number;
  dataFreshnessMs: number | null;
  memoryRssMb: number;
  heapUsedMb: number;
  cpuUserMs: number;
  cpuSystemMs: number;
  config: ScannerConfigSettings;
  exchanges: ScannerExchangeHealth[];
  workers: ScannerWorkerHealth[];
  recentErrors: ScannerErrorRecord[];
  tradeWs?: Array<{
    exchange: ScannerExchangeCode;
    feedUrl: string;
    connected: boolean;
    status: 'LIVE' | 'DELAYED' | 'STALE' | 'DISCONNECTED' | 'DATA_UNAVAILABLE';
    subscribedCount: number;
    subscriptionLimit: number;
    subscribedSymbols: string[];
    activePairsWithTrades: number;
    receivedTradeCount: number;
    duplicateTradeCount: number;
    rejectedTradeCount: number;
    sequenceGapCount: number;
    reconnectCount: number;
    lastMessageAtMs: number | null;
    lastTradeAtMs: number | null;
    lastTradeEventTimeMs: number | null;
    lastReconnectAtMs: number | null;
    dataFreshnessMs: number | null;
    lastError: string | null;
  }>;
  updatedAtMs: number;
}



