import fs from 'fs';
import path from 'path';
import type {
  BacktestRunResult,
  ExchangeCode,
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
import type {
  NormalizedTradeRecord,
  PersistedAgentDecision,
  PersistedFootprintCandle,
  PersistenceAdapter,
  PersistenceStatus,
  SystemLogEntry,
} from './types.ts';

interface LocalSnapshotFile {
  candles: Record<string, PersistedFootprintCandle[]>;
  logs: SystemLogEntry[];
  strategyVersions?: StrategyVersionSpec[];
  approvedSignals?: ShortSignalCandidate[];
  rejectedSignals?: ShortSignalCandidate[];
  agentDecisions?: PersistedAgentDecision[];
  backtestRuns?: BacktestRunResult[];
  paperAccount?: PaperAccountState | null;
  paperTrades?: PaperTradeRecord[];
  trackedSignals?: TrackedSignalLifecycle[];
  notifications?: SignalNotificationRecord[];
  reports6h?: SixHourPerformanceReportRecord[];
  scannerUniverse?: ScannerUniverseEntry[];
  scannerState?: ScannerStateSnapshot | null;
  scannerCheckpoints?: ScannerCheckpointRecord[];
  scannerErrors?: ScannerErrorRecord[];
  orderBookSnapshots?: OrderBookSnapshot[];
}

export class LocalDevStorageAdapter implements PersistenceAdapter {
  private readonly databaseName: string;
  private readonly mysqlConfigured: boolean;
  private readonly fallbackReason: string;
  private readonly storageFilePath: string | null;

  private trades: NormalizedTradeRecord[] = [];
  private candles = new Map<string, PersistedFootprintCandle[]>();
  private orderBookSnapshots: OrderBookSnapshot[] = [];
  private logs: SystemLogEntry[] = [];
  private strategyVersions: StrategyVersionSpec[] = [];
  private approvedSignals: ShortSignalCandidate[] = [];
  private rejectedSignals: ShortSignalCandidate[] = [];
  private agentDecisions: PersistedAgentDecision[] = [];
  private backtestRuns: BacktestRunResult[] = [];
  private paperAccount: PaperAccountState | null = null;
  private paperTrades: PaperTradeRecord[] = [];
  private trackedSignals: TrackedSignalLifecycle[] = [];
  private notifications: SignalNotificationRecord[] = [];
  private reports6h: SixHourPerformanceReportRecord[] = [];
  private scannerUniverse: ScannerUniverseEntry[] = [];
  private scannerState: ScannerStateSnapshot | null = null;
  private scannerCheckpoints = new Map<string, ScannerCheckpointRecord>();
  private scannerErrors: ScannerErrorRecord[] = [];

  private nextLogId = 1;
  private totalTradesRecorded = 0;
  private totalOrderBookSnapshots = 0;
  private flushTimer: NodeJS.Timeout | null = null;

  constructor(options: {
    databaseName: string;
    mysqlConfigured: boolean;
    fallbackReason: string;
    persistToDisk?: boolean;
    storageDir?: string;
  }) {
    this.databaseName = options.databaseName;
    this.mysqlConfigured = options.mysqlConfigured;
    this.fallbackReason = options.fallbackReason;

    if (options.persistToDisk !== false) {
      const baseDir = options.storageDir
        ? path.resolve(options.storageDir)
        : path.resolve(process.cwd(), 'data');
      const resolved = path.resolve(baseDir, 'local-dev-store.json');
      if (resolved.startsWith(baseDir + path.sep)) {
        this.storageFilePath = resolved;
        this.loadFromDisk(baseDir, resolved);
      } else {
        this.storageFilePath = null;
      }
    } else {
      this.storageFilePath = null;
    }
  }

  private loadFromDisk(baseDir: string, filePath: string): void {
    const tryLoad = (candidate: string): boolean => {
      try {
        if (!fs.existsSync(candidate)) return false;
        const raw = fs.readFileSync(candidate, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<LocalSnapshotFile>;
        if (parsed.candles && typeof parsed.candles === 'object') {
          for (const [key, list] of Object.entries(parsed.candles)) {
            if (Array.isArray(list)) {
              this.candles.set(key, list.slice(-200));
            }
          }
        }
        if (Array.isArray(parsed.logs)) {
          this.logs = parsed.logs.slice(-100);
          this.nextLogId = this.logs.reduce((max, entry) => Math.max(max, entry.id + 1), 1);
        }
        if (Array.isArray(parsed.strategyVersions)) this.strategyVersions = parsed.strategyVersions;
        if (Array.isArray(parsed.approvedSignals)) this.approvedSignals = parsed.approvedSignals.slice(0, 100);
        if (Array.isArray(parsed.rejectedSignals)) this.rejectedSignals = parsed.rejectedSignals.slice(0, 100);
        if (Array.isArray(parsed.agentDecisions)) this.agentDecisions = parsed.agentDecisions.slice(0, 500);
        if (Array.isArray(parsed.backtestRuns)) this.backtestRuns = parsed.backtestRuns.slice(0, 30);
        if (parsed.paperAccount) this.paperAccount = parsed.paperAccount;
        if (Array.isArray(parsed.paperTrades)) this.paperTrades = parsed.paperTrades.slice(0, 200);
        if (Array.isArray(parsed.trackedSignals)) this.trackedSignals = parsed.trackedSignals.slice(0, 500);
        if (Array.isArray(parsed.notifications)) this.notifications = parsed.notifications.slice(0, 500);
        if (Array.isArray(parsed.reports6h)) this.reports6h = parsed.reports6h.slice(0, 200);
        if (Array.isArray(parsed.scannerUniverse)) this.scannerUniverse = parsed.scannerUniverse.slice(0, 3000);
        if (parsed.scannerState) this.scannerState = parsed.scannerState;
        if (Array.isArray(parsed.scannerCheckpoints)) {
          for (const cp of parsed.scannerCheckpoints.slice(0, 3000)) {
            if (cp && typeof cp.key === 'string') this.scannerCheckpoints.set(cp.key, cp);
          }
        }
        if (Array.isArray(parsed.scannerErrors)) this.scannerErrors = parsed.scannerErrors.slice(0, 300);
        if (Array.isArray(parsed.orderBookSnapshots)) {
          this.orderBookSnapshots = parsed.orderBookSnapshots.slice(-480);
          this.totalOrderBookSnapshots = this.orderBookSnapshots.length;
        }
        return true;
      } catch {
        return false;
      }
    };

    try {
      if (!fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
      }
      if (!tryLoad(filePath)) {
        tryLoad(`${filePath}.bak`);
      }
    } catch {
      // Start clean if storage dir is inaccessible
    }
  }

  private writeSnapshotSync(): void {
    if (!this.storageFilePath) return;
    const tmpPath = `${this.storageFilePath}.tmp.${process.pid}.${Date.now()}`;
    const bakPath = `${this.storageFilePath}.bak`;
    try {
      const payload: LocalSnapshotFile = {
        candles: Object.fromEntries(this.candles.entries()),
        logs: this.logs.slice(-100),
        strategyVersions: this.strategyVersions,
        approvedSignals: this.approvedSignals.slice(0, 100),
        rejectedSignals: this.rejectedSignals.slice(0, 100),
        agentDecisions: this.agentDecisions.slice(0, 500),
        backtestRuns: this.backtestRuns.slice(0, 30),
        paperAccount: this.paperAccount,
        paperTrades: this.paperTrades.slice(0, 200),
        trackedSignals: this.trackedSignals.slice(0, 500),
        notifications: this.notifications.slice(0, 500),
        reports6h: this.reports6h.slice(0, 200),
        scannerUniverse: this.scannerUniverse.slice(0, 3000),
        scannerState: this.scannerState,
        scannerCheckpoints: Array.from(this.scannerCheckpoints.values()).slice(0, 3000),
        scannerErrors: this.scannerErrors.slice(0, 300),
        orderBookSnapshots: this.orderBookSnapshots.slice(-480),
      };
      const serialized = JSON.stringify(payload);
      const fd = fs.openSync(tmpPath, 'w');
      try {
        fs.writeFileSync(fd, serialized, 'utf-8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      if (fs.existsSync(this.storageFilePath)) {
        try {
          fs.copyFileSync(this.storageFilePath, bakPath);
        } catch {
          // Non-fatal if backup copy cannot be updated
        }
      }
      fs.renameSync(tmpPath, this.storageFilePath);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  private scheduleDiskFlush(): void {
    if (!this.storageFilePath || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.writeSnapshotSync();
    }, 500);
  }

  getMode(): 'LOCAL_DEV_STORAGE' {
    return 'LOCAL_DEV_STORAGE';
  }

  getStatus(): PersistenceStatus {
    let candleCount = 0;
    for (const list of this.candles.values()) {
      candleCount += list.length;
    }
    return {
      mode: 'LOCAL_DEV_STORAGE',
      databaseName: this.databaseName,
      mysqlConfigured: this.mysqlConfigured,
      mysqlConnected: false,
      fallbackReason: this.fallbackReason,
      storedCounts: {
        trades: this.totalTradesRecorded,
        candles: candleCount,
        orderBookSnapshots: this.totalOrderBookSnapshots,
        logs: this.logs.length,
        approvedSignals: this.approvedSignals.length,
        rejectedSignals: this.rejectedSignals.length,
        backtestRuns: this.backtestRuns.length,
        paperTrades: this.paperTrades.length,
        trackedSignals: this.trackedSignals.length,
        notifications: this.notifications.length,
        reports6h: this.reports6h.length,
        scannerUniverse: this.scannerUniverse.length,
        scannerCheckpoints: this.scannerCheckpoints.size,
        scannerErrors: this.scannerErrors.length,
      },
    };
  }

  async recordTrade(trade: NormalizedTradeRecord): Promise<void> {
    this.trades.push(trade);
    this.totalTradesRecorded += 1;
    if (this.trades.length > 2000) {
      this.trades = this.trades.slice(-1000);
    }
  }

  async recordTradesBatch(trades: NormalizedTradeRecord[]): Promise<void> {
    if (trades.length === 0) return;
    for (const t of trades) {
      this.trades.push(t);
      this.totalTradesRecorded += 1;
    }
    if (this.trades.length > 2000) {
      this.trades = this.trades.slice(-1000);
    }
  }

  async upsertFootprintCandle(candle: PersistedFootprintCandle): Promise<void> {
    const key = `${candle.exchange}:${candle.symbol}:${candle.timeframe}`;
    const existing = this.candles.get(key) ?? [];
    const idx = existing.findIndex((c) => c.openTimeMs === candle.openTimeMs);
    if (idx >= 0) {
      existing[idx] = candle;
    } else {
      existing.push(candle);
      existing.sort((a, b) => a.openTimeMs - b.openTimeMs);
    }
    if (existing.length > 200) {
      this.candles.set(key, existing.slice(-200));
    } else {
      this.candles.set(key, existing);
    }
    this.scheduleDiskFlush();
  }

  private pushOrderBookSnapshotInMemory(snapshot: OrderBookSnapshot): void {
    this.orderBookSnapshots.push(snapshot);
    this.totalOrderBookSnapshots += 1;
    if (this.orderBookSnapshots.length > 480) {
      this.orderBookSnapshots = this.orderBookSnapshots.slice(-480);
    }
  }

  async recordOrderBookSnapshot(snapshot: OrderBookSnapshot): Promise<void> {
    this.pushOrderBookSnapshotInMemory(snapshot);
    this.scheduleDiskFlush();
  }

  async recordOrderBookSnapshotsBatch(snapshots: OrderBookSnapshot[]): Promise<void> {
    if (snapshots.length === 0) return;
    // Keep latest per pair in batch to avoid flooding local disk store
    const latestByPair = new Map<string, OrderBookSnapshot>();
    for (const s of snapshots) {
      latestByPair.set(`${s.exchange}:${s.symbol}`, s);
    }
    for (const s of latestByPair.values()) {
      this.pushOrderBookSnapshotInMemory(s);
    }
    this.scheduleDiskFlush();
  }

  async getRecentOrderBookSnapshots(
    exchange: ExchangeCode | string,
    symbol: string,
    limit = 80
  ): Promise<OrderBookSnapshot[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    return this.orderBookSnapshots
      .filter((s) => s.exchange === exchange && s.symbol === symbol)
      .sort((a, b) => a.timestampMs - b.timestampMs)
      .slice(-safeLimit);
  }

  async logSystemEvent(
    moduleKey: string,
    severity: 'INFO' | 'WARN' | 'ERROR',
    message: string,
    meta?: Record<string, unknown>
  ): Promise<void> {
    this.logs.push({
      id: this.nextLogId++,
      moduleKey,
      severity,
      message: message.slice(0, 512),
      meta: meta ?? null,
      createdAtMs: Date.now(),
    });
    if (this.logs.length > 100) {
      this.logs = this.logs.slice(-100);
    }
    this.scheduleDiskFlush();
  }

  async getRecentFootprintCandles(
    exchange: ExchangeCode,
    symbol: string,
    timeframe: Timeframe,
    limit: number
  ): Promise<PersistedFootprintCandle[]> {
    const key = `${exchange}:${symbol}:${timeframe}`;
    const list = this.candles.get(key) ?? [];
    return list.slice(-Math.max(1, Math.min(200, limit)));
  }

  async getRecentLogs(limit: number): Promise<SystemLogEntry[]> {
    return this.logs.slice(-Math.max(1, Math.min(100, limit))).reverse();
  }

  async seedStrategyVersions(versions: StrategyVersionSpec[]): Promise<void> {
    const byVer = new Map(this.strategyVersions.map((v) => [v.version, v]));
    for (const v of versions) {
      byVer.set(v.version, v);
    }
    this.strategyVersions = Array.from(byVer.values()).sort((a, b) => a.version.localeCompare(b.version));
    this.scheduleDiskFlush();
  }

  async getStrategyVersions(): Promise<StrategyVersionSpec[]> {
    return [...this.strategyVersions];
  }

  async saveSignalEvaluation(signal: ShortSignalCandidate): Promise<void> {
    for (const a of signal.agents) {
      this.agentDecisions.unshift({
        ...a,
        signalId: signal.id,
        createdAtMs: signal.createdAtMs,
      });
    }
    this.agentDecisions = this.agentDecisions.slice(0, 500);

    if (signal.status === 'VALIDATED') {
      if (!this.approvedSignals.some((s) => s.id === signal.id)) {
        this.approvedSignals.unshift(signal);
        this.approvedSignals = this.approvedSignals.slice(0, 100);
      }
    } else if (signal.status === 'REJECTED') {
      if (!this.rejectedSignals.some((s) => s.id === signal.id)) {
        this.rejectedSignals.unshift(signal);
        this.rejectedSignals = this.rejectedSignals.slice(0, 100);
      }
    }
    this.scheduleDiskFlush();
  }

  async getSignalsHistory(limit = 30): Promise<{
    approved: ShortSignalCandidate[];
    rejected: ShortSignalCandidate[];
    agentDecisions: PersistedAgentDecision[];
  }> {
    const n = Math.max(1, Math.min(100, limit));
    return {
      approved: this.approvedSignals.slice(0, n),
      rejected: this.rejectedSignals.slice(0, n),
      agentDecisions: this.agentDecisions.slice(0, n * 5),
    };
  }

  async saveBacktestRun(run: BacktestRunResult): Promise<void> {
    this.backtestRuns.unshift(run);
    this.backtestRuns = this.backtestRuns.slice(0, 30);
    this.scheduleDiskFlush();
  }

  async getBacktestRuns(limit = 20): Promise<BacktestRunResult[]> {
    return this.backtestRuns.slice(0, Math.max(1, Math.min(50, limit)));
  }

  async getOrCreatePaperAccount(defaultBalanceUsd = 10_000): Promise<PaperAccountState> {
    if (!this.paperAccount) {
      this.paperAccount = {
        id: 'DEFAULT',
        initialBalanceUsd: defaultBalanceUsd,
        cashBalanceUsd: defaultBalanceUsd,
        realizedPnlUsd: 0,
        unrealizedPnlUsd: 0,
        equityUsd: defaultBalanceUsd,
        totalFeesUsd: 0,
        totalSlippageUsd: 0,
        updatedAtMs: Date.now(),
      };
      this.scheduleDiskFlush();
    }
    return { ...this.paperAccount };
  }

  async savePaperAccount(account: PaperAccountState): Promise<void> {
    this.paperAccount = { ...account };
    this.scheduleDiskFlush();
  }

  async getPaperTrades(): Promise<PaperTradeRecord[]> {
    return [...this.paperTrades].sort((a, b) => b.entryTimeMs - a.entryTimeMs);
  }

  async upsertPaperTrade(trade: PaperTradeRecord): Promise<void> {
    const idx = this.paperTrades.findIndex((t) => t.id === trade.id || t.signalId === trade.signalId);
    if (idx >= 0) {
      this.paperTrades[idx] = { ...trade };
    } else {
      this.paperTrades.unshift({ ...trade });
    }
    this.paperTrades = this.paperTrades.slice(0, 200);
    this.scheduleDiskFlush();
  }

  async upsertTrackedSignal(signal: TrackedSignalLifecycle): Promise<void> {
    const idx = this.trackedSignals.findIndex((s) => s.signalId === signal.signalId);
    if (idx >= 0) {
      this.trackedSignals[idx] = { ...signal };
    } else {
      this.trackedSignals.unshift({ ...signal });
    }
    this.trackedSignals = this.trackedSignals
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 500);
    this.writeSnapshotSync();
  }

  async getTrackedSignals(limit = 200): Promise<TrackedSignalLifecycle[]> {
    const n = Math.max(1, Math.min(500, Math.floor(limit)));
    return this.trackedSignals.slice(0, n).map((s) => ({ ...s }));
  }

  async insertNotificationIfAbsent(notification: SignalNotificationRecord): Promise<{
    inserted: boolean;
    record: SignalNotificationRecord;
  }> {
    const existing = this.notifications.find((n) => n.dedupKey === notification.dedupKey);
    if (existing) {
      return { inserted: false, record: { ...existing } };
    }
    const copy: SignalNotificationRecord = {
      ...notification,
      payload: { ...notification.payload },
    };
    this.notifications.unshift(copy);
    this.notifications = this.notifications
      .sort((a, b) => b.createdAtMs - a.createdAtMs)
      .slice(0, 500);
    this.writeSnapshotSync();
    return { inserted: true, record: { ...copy } };
  }

  async updateNotificationDelivery(notification: SignalNotificationRecord): Promise<void> {
    const idx = this.notifications.findIndex(
      (n) => n.id === notification.id || n.dedupKey === notification.dedupKey
    );
    if (idx >= 0) {
      this.notifications[idx] = {
        ...notification,
        payload: { ...notification.payload },
      };
      this.writeSnapshotSync();
    }
  }

  async getNotifications(limit = 100): Promise<SignalNotificationRecord[]> {
    const n = Math.max(1, Math.min(500, Math.floor(limit)));
    return this.notifications.slice(0, n).map((item) => ({ ...item, payload: { ...item.payload } }));
  }

  async insert6HourReportIfAbsent(report: SixHourPerformanceReportRecord): Promise<{
    inserted: boolean;
    record: SixHourPerformanceReportRecord;
  }> {
    const existing = this.reports6h.find((r) => r.periodKey === report.periodKey);
    if (existing) {
      return { inserted: false, record: { ...existing } };
    }
    const copy = { ...report };
    this.reports6h.unshift(copy);
    this.reports6h = this.reports6h
      .sort((a, b) => b.periodEndMs - a.periodEndMs)
      .slice(0, 200);
    this.writeSnapshotSync();
    return { inserted: true, record: { ...copy } };
  }

  async update6HourReportDelivery(report: SixHourPerformanceReportRecord): Promise<void> {
    const idx = this.reports6h.findIndex(
      (r) => r.id === report.id || r.periodKey === report.periodKey
    );
    if (idx >= 0) {
      this.reports6h[idx] = { ...report };
      this.writeSnapshotSync();
    }
  }

  async get6HourReports(limit = 60): Promise<SixHourPerformanceReportRecord[]> {
    const n = Math.max(1, Math.min(200, Math.floor(limit)));
    return this.reports6h.slice(0, n).map((r) => ({ ...r }));
  }

  async saveScannerUniverse(entries: ScannerUniverseEntry[]): Promise<void> {
    this.scannerUniverse = entries.slice(0, 3000).map((e) => ({ ...e }));
    this.scheduleDiskFlush();
  }

  async getScannerUniverse(): Promise<ScannerUniverseEntry[]> {
    return this.scannerUniverse.map((e) => ({ ...e }));
  }

  async saveScannerStateSnapshot(snapshot: ScannerStateSnapshot): Promise<void> {
    this.scannerState = {
      ...snapshot,
      config: {
        ...snapshot.config,
        enabledExchanges: { ...snapshot.config.enabledExchanges },
      },
      exchanges: snapshot.exchanges.map((ex) => ({ ...ex })),
      workers: snapshot.workers.map((w) => ({ ...w })),
      recentErrors: snapshot.recentErrors.map((err) => ({ ...err })),
    };
    this.scheduleDiskFlush();
  }

  async getScannerStateSnapshot(): Promise<ScannerStateSnapshot | null> {
    if (!this.scannerState) return null;
    return {
      ...this.scannerState,
      config: {
        ...this.scannerState.config,
        enabledExchanges: { ...this.scannerState.config.enabledExchanges },
      },
      exchanges: this.scannerState.exchanges.map((ex) => ({ ...ex })),
      workers: this.scannerState.workers.map((w) => ({ ...w })),
      recentErrors: this.scannerState.recentErrors.map((err) => ({ ...err })),
    };
  }

  async upsertScannerCheckpoint(checkpoint: ScannerCheckpointRecord): Promise<void> {
    this.scannerCheckpoints.set(checkpoint.key, { ...checkpoint });
    if (this.scannerCheckpoints.size > 3000) {
      const oldest = Array.from(this.scannerCheckpoints.entries()).sort(
        (a, b) => a[1].lastScanTimeMs - b[1].lastScanTimeMs
      );
      const excess = oldest.length - 3000;
      for (let i = 0; i < excess; i += 1) {
        this.scannerCheckpoints.delete(oldest[i][0]);
      }
    }
    this.scheduleDiskFlush();
  }

  async getScannerCheckpoints(limit = 3000): Promise<ScannerCheckpointRecord[]> {
    const n = Math.max(1, Math.min(3000, Math.floor(limit)));
    return Array.from(this.scannerCheckpoints.values())
      .sort((a, b) => b.lastScanTimeMs - a.lastScanTimeMs)
      .slice(0, n)
      .map((cp) => ({ ...cp }));
  }

  async recordScannerError(error: ScannerErrorRecord): Promise<void> {
    this.scannerErrors.unshift({ ...error });
    if (this.scannerErrors.length > 300) {
      this.scannerErrors = this.scannerErrors.slice(0, 300);
    }
    this.scheduleDiskFlush();
  }

  async getScannerErrors(limit = 100): Promise<ScannerErrorRecord[]> {
    const n = Math.max(1, Math.min(300, Math.floor(limit)));
    return this.scannerErrors.slice(0, n).map((e) => ({ ...e }));
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.writeSnapshotSync();
  }

  async close(): Promise<void> {
    await this.flush();
  }
}
