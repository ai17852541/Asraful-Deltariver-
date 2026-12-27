import type {
  AgentScoreCard,
  BacktestRunResult,
  ExchangeCode,
  FootprintCandle,
  OrderBookSnapshot,
  PaperAccountState,
  PaperTradeRecord,
  ScannerCheckpointRecord,
  ScannerErrorRecord,
  ScannerStateSnapshot,
  ScannerUniverseEntry,
  ShortSignalCandidate,
  SignalNotificationRecord,
  SixHourPerformanceReportRecord,
  StrategyVersionSpec,
  Timeframe,
  TrackedSignalLifecycle,
} from '../../src/types/trading.ts';

export type PersistenceMode = 'MYSQL_8' | 'LOCAL_DEV_STORAGE';

export interface NormalizedTradeRecord {
  exchange: ExchangeCode;
  symbol: string;
  exchangeTradeId: string;
  price: number;
  quantity: number;
  quoteVolume: number;
  aggressorSide: 'BUY' | 'SELL';
  isLargeTrade: boolean;
  eventTimeMs: number;
  receivedTimeMs: number;
}

export interface PersistedFootprintCandle extends FootprintCandle {
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  vahPrice: number;
  valPrice: number;
}

export interface SystemLogEntry {
  id: number;
  moduleKey: string;
  severity: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  meta: Record<string, unknown> | null;
  createdAtMs: number;
}

export interface PersistedAgentDecision extends AgentScoreCard {
  signalId: string;
  createdAtMs: number;
}

export interface PersistenceStatus {
  mode: PersistenceMode;
  databaseName: string;
  mysqlConfigured: boolean;
  mysqlConnected: boolean;
  fallbackReason: string | null;
  storedCounts: {
    trades: number;
    candles: number;
    orderBookSnapshots: number;
    logs: number;
    approvedSignals?: number;
    rejectedSignals?: number;
    backtestRuns?: number;
    paperTrades?: number;
    trackedSignals?: number;
    notifications?: number;
    reports6h?: number;
    scannerUniverse?: number;
    scannerCheckpoints?: number;
    scannerErrors?: number;
  };
}

export interface PersistenceAdapter {
  getMode(): PersistenceMode;
  getStatus(): PersistenceStatus;
  recordTrade(trade: NormalizedTradeRecord): Promise<void>;
  recordTradesBatch(trades: NormalizedTradeRecord[]): Promise<void>;
  upsertFootprintCandle(candle: PersistedFootprintCandle): Promise<void>;
  recordOrderBookSnapshot(snapshot: OrderBookSnapshot): Promise<void>;
  recordOrderBookSnapshotsBatch(snapshots: OrderBookSnapshot[]): Promise<void>;
  getRecentOrderBookSnapshots(exchange: ExchangeCode | string, symbol: string, limit?: number): Promise<OrderBookSnapshot[]>;
  logSystemEvent(
    moduleKey: string,
    severity: 'INFO' | 'WARN' | 'ERROR',
    message: string,
    meta?: Record<string, unknown>
  ): Promise<void>;
  getRecentFootprintCandles(
    exchange: ExchangeCode,
    symbol: string,
    timeframe: Timeframe,
    limit: number
  ): Promise<PersistedFootprintCandle[]>;
  getRecentLogs(limit: number): Promise<SystemLogEntry[]>;

  // Phase 7-9 persistence methods
  seedStrategyVersions(versions: StrategyVersionSpec[]): Promise<void>;
  getStrategyVersions(): Promise<StrategyVersionSpec[]>;
  saveSignalEvaluation(signal: ShortSignalCandidate): Promise<void>;
  getSignalsHistory(limit?: number): Promise<{
    approved: ShortSignalCandidate[];
    rejected: ShortSignalCandidate[];
    agentDecisions: PersistedAgentDecision[];
  }>;
  saveBacktestRun(run: BacktestRunResult): Promise<void>;
  getBacktestRuns(limit?: number): Promise<BacktestRunResult[]>;
  getOrCreatePaperAccount(defaultBalanceUsd?: number): Promise<PaperAccountState>;
  savePaperAccount(account: PaperAccountState): Promise<void>;
  getPaperTrades(): Promise<PaperTradeRecord[]>;
  upsertPaperTrade(trade: PaperTradeRecord): Promise<void>;

  // Notification & 6-hour performance reporting persistence
  upsertTrackedSignal(signal: TrackedSignalLifecycle): Promise<void>;
  getTrackedSignals(limit?: number): Promise<TrackedSignalLifecycle[]>;
  insertNotificationIfAbsent(notification: SignalNotificationRecord): Promise<{
    inserted: boolean;
    record: SignalNotificationRecord;
  }>;
  updateNotificationDelivery(notification: SignalNotificationRecord): Promise<void>;
  getNotifications(limit?: number): Promise<SignalNotificationRecord[]>;
  insert6HourReportIfAbsent(report: SixHourPerformanceReportRecord): Promise<{
    inserted: boolean;
    record: SixHourPerformanceReportRecord;
  }>;
  update6HourReportDelivery(report: SixHourPerformanceReportRecord): Promise<void>;
  get6HourReports(limit?: number): Promise<SixHourPerformanceReportRecord[]>;

  // 24/7 Autonomous Market Scanner persistence
  saveScannerUniverse(entries: ScannerUniverseEntry[]): Promise<void>;
  getScannerUniverse(): Promise<ScannerUniverseEntry[]>;
  saveScannerStateSnapshot(snapshot: ScannerStateSnapshot): Promise<void>;
  getScannerStateSnapshot(): Promise<ScannerStateSnapshot | null>;
  upsertScannerCheckpoint(checkpoint: ScannerCheckpointRecord): Promise<void>;
  getScannerCheckpoints(limit?: number): Promise<ScannerCheckpointRecord[]>;
  recordScannerError(error: ScannerErrorRecord): Promise<void>;
  getScannerErrors(limit?: number): Promise<ScannerErrorRecord[]>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

