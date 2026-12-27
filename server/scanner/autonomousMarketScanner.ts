import type {
  ExchangeCode,
  FootprintCandle,
  OrderBookSnapshot,
  ScannerCheckpointRecord,
  ScannerConfigSettings,
  ScannerErrorRecord,
  ScannerExchangeCode,
  ScannerExchangeHealth,
  ScannerRunStatus,
  ScannerStateSnapshot,
  ScannerUniverseEntry,
  ScannerWorkerHealth,
  ShortSignalCandidate,
} from '../../src/types/trading.ts';
import { evaluateFiveAgents } from '../../src/engine/agentsPipeline.ts';
import { computeTwentyIndicators } from '../../src/engine/indicators.ts';
import { computeHurstExponent } from '../../src/engine/mathEngine.ts';
import type { PersistenceAdapter } from '../db/types.ts';
import type { OrderFlowAggregator } from '../market/orderFlowAggregator.ts';
import type { AppSettingsStore } from '../services/appSettingsStore.ts';
import type { NotificationLifecycleService } from '../services/notificationEngine.ts';
import {
  ALL_SCANNER_EXCHANGES,
  RateLimitedHttpClient,
  SCANNER_EXCHANGE_META,
  countCandleGaps,
  createDefaultExchangeAdapters,
  type PublicExchangeAdapter,
} from './exchangeAdapters.ts';
import { mergeRestAndWsFootprintCandles } from './tradeWs/executedTradeAggregator.ts';
import type { MultiExchangeTradeWsManager } from './tradeWs/multiExchangeTradeWsManager.ts';

/**
 * Kaufman Efficiency Ratio (KER) in [0, 1].
 * 1 = pure directional trend; 0 = pure sideways noise.
 */
export function computeKaufmanEfficiencyRatio(closes: number[], period = 14): number {
  if (closes.length < 2) return 0;
  const slice = closes.slice(-Math.min(closes.length, Math.max(2, period + 1)));
  const netMove = Math.abs(slice[slice.length - 1] - slice[0]);
  let pathLength = 0;
  for (let i = 1; i < slice.length; i += 1) {
    pathLength += Math.abs(slice[i] - slice[i - 1]);
  }
  if (pathLength <= 0) return 0;
  return Number(Math.min(1, netMove / pathLength).toFixed(4));
}

export function computeAbnormalVolumeRatio(candles: FootprintCandle[], lookback = 20): number {
  if (candles.length < 4) return 1;
  const lastVol = candles[candles.length - 1].volume;
  const hist = candles.slice(-Math.min(candles.length, lookback + 1), -1);
  if (hist.length === 0) return 1;
  const avg = hist.reduce((s, c) => s + c.volume, 0) / hist.length;
  if (avg <= 0) return 1;
  return Number((lastVol / avg).toFixed(3));
}

function mapToLegacyExchange(code: ScannerExchangeCode): ExchangeCode {
  if (code === 'BYBIT_PERP' || code === 'BITGET_FUTURES' || code === 'BINGX_SWAP') {
    return 'BYBIT_PERP';
  }
  return 'BINANCE_FUTURES';
}

interface CandleCacheEntry {
  candles15m: FootprintCandle[];
  candles1h: FootprintCandle[];
  orderBook: OrderBookSnapshot | null;
  fetchedAtMs: number;
}

export interface ScannerUniverseFilter {
  exchange?: string;
  search?: string;
  status?: string;
  minVolumeUsd?: number;
  minLiquidityUsd?: number;
  minVolatilityPct?: number;
  newListingsOnly?: boolean;
  page?: number;
  pageSize?: number;
}

export class AutonomousMarketScanner {
  private readonly persistence: PersistenceAdapter;
  private readonly aggregator: OrderFlowAggregator;
  private readonly settingsStore: AppSettingsStore;
  private readonly notificationService: NotificationLifecycleService;
  private readonly httpClient: RateLimitedHttpClient;
  private readonly adapters: Record<ScannerExchangeCode, PublicExchangeAdapter>;
  private readonly tradeWsManager?: MultiExchangeTradeWsManager;

  private universe = new Map<string, ScannerUniverseEntry>();
  private checkpoints = new Map<string, ScannerCheckpointRecord>();
  private candleCache = new Map<string, CandleCacheEntry>();
  private recentSignalKeys = new Set<string>();
  private recentRejectedKeys = new Set<string>();
  private recentApprovedSignals: ShortSignalCandidate[] = [];
  private readonly maxRecentSignalKeys = 5_000;
  private inFlightSymbols = new Set<string>();
  private recentErrors: ScannerErrorRecord[] = [];
  private exchangeHealth = new Map<ScannerExchangeCode, ScannerExchangeHealth>();
  private workers: ScannerWorkerHealth[] = [];

  private running = false;
  private scanningCycle = false;
  private status: ScannerRunStatus = 'STOPPED';
  private scanTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private lastScanStartedAtMs: number | null = null;
  private lastScanCompletedAtMs: number | null = null;
  private nextScanAtMs: number | null = null;
  private lastUniverseRefreshAtMs = 0;
  private cycleDurationsMs: number[] = [];
  private totalCyclesCompleted = 0;
  private qualifiedOpportunities = 0;
  private validatedSignalsCount = 0;
  private newListingsDetected = 0;
  private initialized = false;
  private stopRequested = false;

  private recordSignalKey(key: string): void {
    this.recentSignalKeys.add(key);
    if (this.recentSignalKeys.size > this.maxRecentSignalKeys) {
      const oldest = this.recentSignalKeys.values().next().value;
      if (oldest) this.recentSignalKeys.delete(oldest);
    }
  }

  private recordRejectedKey(key: string): void {
    this.recentRejectedKeys.add(key);
    if (this.recentRejectedKeys.size > this.maxRecentSignalKeys) {
      const oldest = this.recentRejectedKeys.values().next().value;
      if (oldest) this.recentRejectedKeys.delete(oldest);
    }
  }

  private readonly onUpdateListeners = new Set<(snapshot: ScannerStateSnapshot) => void>();

  constructor(options: {
    persistence: PersistenceAdapter;
    aggregator: OrderFlowAggregator;
    settingsStore: AppSettingsStore;
    notificationService: NotificationLifecycleService;
    adapters?: Record<ScannerExchangeCode, PublicExchangeAdapter>;
    httpClient?: RateLimitedHttpClient;
    tradeWsManager?: MultiExchangeTradeWsManager;
  }) {
    this.persistence = options.persistence;
    this.aggregator = options.aggregator;
    this.settingsStore = options.settingsStore;
    this.notificationService = options.notificationService;
    this.httpClient = options.httpClient ?? new RateLimitedHttpClient();
    this.adapters = options.adapters ?? createDefaultExchangeAdapters(this.httpClient);
    this.tradeWsManager = options.tradeWsManager;

    const cfg = this.settingsStore.getScannerConfig();
    for (const code of ALL_SCANNER_EXCHANGES) {
      const meta = SCANNER_EXCHANGE_META[code];
      this.exchangeHealth.set(code, {
        exchange: code,
        displayName: meta.displayName,
        enabled: cfg.enabledExchanges[code],
        status: cfg.enabledExchanges[code] ? 'DELAYED' : 'DISABLED',
        eligiblePairs: 0,
        scannedPairs: 0,
        failedPairs: 0,
        lastDiscoveryAtMs: null,
        lastTickerRefreshAtMs: null,
        lastError: null,
        rateLimitRemainingPct: 100,
        feedMode: meta.feedMode,
      });
    }
    this.initWorkerPool(cfg.workerLimit);
  }

  onUpdate(listener: (snapshot: ScannerStateSnapshot) => void): () => void {
    this.onUpdateListeners.add(listener);
    return () => {
      this.onUpdateListeners.delete(listener);
    };
  }

  private emitUpdate(): void {
    const snap = this.getStateSnapshot();
    for (const fn of this.onUpdateListeners) {
      try {
        fn(snap);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private initWorkerPool(count: number): void {
    const safe = Math.max(1, Math.min(12, Math.round(count)));
    const now = Date.now();
    this.workers = Array.from({ length: safe }, (_, idx) => ({
      workerId: idx + 1,
      status: this.running ? 'IDLE' : 'STOPPED',
      currentSymbol: null,
      lastHeartbeatMs: now,
      processedCount: this.workers[idx]?.processedCount ?? 0,
      errorCount: this.workers[idx]?.errorCount ?? 0,
      restartCount: this.workers[idx]?.restartCount ?? 0,
    }));
  }

  async initializeFromPersistence(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try {
      const [storedUniverse, storedCheckpoints, storedErrors, storedState, approvedHistory] = await Promise.all([
        this.persistence.getScannerUniverse(),
        this.persistence.getScannerCheckpoints(3000),
        this.persistence.getScannerErrors(100),
        this.persistence.getScannerStateSnapshot(),
        this.persistence.getSignalsHistory(100),
      ]);
      for (const e of storedUniverse) {
        this.universe.set(e.key, e);
      }
      for (const cp of storedCheckpoints) {
        this.checkpoints.set(cp.key, cp);
      }
      this.recentErrors = storedErrors;
      if (storedState) {
        this.totalCyclesCompleted = storedState.totalCyclesCompleted ?? 0;
        this.validatedSignalsCount = storedState.validatedSignalsCount ?? 0;
        this.qualifiedOpportunities = storedState.qualifiedOpportunities ?? 0;
        this.newListingsDetected = storedState.newListingsDetected ?? 0;
        this.lastScanStartedAtMs = storedState.lastScanStartedAtMs ?? null;
        this.lastScanCompletedAtMs = storedState.lastScanCompletedAtMs ?? null;
      }
      this.recentApprovedSignals = approvedHistory.approved.slice(0, 100);
      for (const sig of approvedHistory.approved) {
        const ex = sig.sourceExchange ?? sig.exchange;
        this.recordSignalKey(`${ex}:${sig.symbol}:${Math.floor(sig.createdAtMs / 900_000)}`);
      }
    } catch {
      // Proceed cleanly with fresh memory state
    }
  }

  private async logError(
    exchange: ScannerExchangeCode | 'SYSTEM',
    symbol: string | null,
    stage: ScannerErrorRecord['stage'],
    message: string
  ): Promise<void> {
    const err: ScannerErrorRecord = {
      id: `SCNERR-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      exchange,
      symbol,
      stage,
      message: message.slice(0, 500),
      createdAtMs: Date.now(),
    };
    this.recentErrors.unshift(err);
    if (this.recentErrors.length > 150) {
      this.recentErrors = this.recentErrors.slice(0, 150);
    }
    try {
      await this.persistence.recordScannerError(err);
    } catch {
      // Ignore persistence write error
    }
  }

  async start(): Promise<void> {
    this.stopRequested = false;
    await this.initializeFromPersistence();
    if (this.running || this.stopRequested) return;
    const cfg = this.settingsStore.getScannerConfig();
    if (!cfg.enabled) {
      this.running = false;
      this.status = 'STOPPED';
      this.initWorkerPool(cfg.workerLimit);
      this.emitUpdate();
      return;
    }

    this.running = true;
    this.status = 'RUNNING';
    this.initWorkerPool(cfg.workerLimit);

    this.heartbeatTimer = setInterval(() => {
      const now = Date.now();
      for (const w of this.workers) {
        if (w.status === 'BUSY' && now - w.lastHeartbeatMs > 90_000) {
          const stuckSymbol = w.currentSymbol;
          if (stuckSymbol) {
            this.inFlightSymbols.delete(stuckSymbol);
          }
          w.status = 'RESTARTING';
          w.restartCount += 1;
          w.currentSymbol = null;
          w.lastHeartbeatMs = now;
          w.status = this.running ? 'IDLE' : 'STOPPED';
          void this.logError('SYSTEM', stuckSymbol, 'WORKER', `Worker ${w.workerId} stalled >90s; recovered and released lock`);
        } else if (w.status === 'IDLE' || w.status === 'RESTARTING') {
          w.lastHeartbeatMs = now;
        }
      }
    }, 15_000);

    await this.persistence.logSystemEvent('scanner', 'INFO', '24/7 Autonomous Market Scanner started', {
      workerLimit: cfg.workerLimit,
      exchanges: ALL_SCANNER_EXCHANGES.filter((e) => cfg.enabledExchanges[e]),
    });
    this.emitUpdate();

    // Run first discovery & scan cycle immediately in background
    void this.runSingleCycle({ forceUniverseRefresh: this.universe.size === 0 }).finally(() => {
      this.scheduleNextCycle();
    });
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    this.running = false;
    this.status = 'STOPPED';
    this.nextScanAtMs = null;
    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
      this.scanTimer = null;
    }
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const w of this.workers) {
      w.status = 'STOPPED';
      w.currentSymbol = null;
    }
    await this.persistence.saveScannerStateSnapshot(this.getStateSnapshot());
    await this.persistence.logSystemEvent('scanner', 'INFO', 'Autonomous Market Scanner stopped');
    this.emitUpdate();
  }

  private scheduleNextCycle(): void {
    if (!this.running || this.stopRequested) return;
    const cfg = this.settingsStore.getScannerConfig();
    if (!cfg.enabled) {
      void this.stop();
      return;
    }
    if (this.scanTimer) {
      clearTimeout(this.scanTimer);
    }
    const delayMs = Math.max(30_000, cfg.scanIntervalMs);
    this.nextScanAtMs = Date.now() + delayMs;
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null;
      if (!this.running || this.stopRequested) return;
      void this.runSingleCycle({ forceUniverseRefresh: false }).finally(() => {
        this.scheduleNextCycle();
      });
    }, delayMs);
    this.emitUpdate();
  }

  updateConfig(patch: Partial<ScannerConfigSettings>): ScannerConfigSettings {
    const updated = this.settingsStore.updateScannerConfig(patch);
    if (this.workers.length !== updated.workerLimit) {
      this.initWorkerPool(updated.workerLimit);
    }
    for (const code of ALL_SCANNER_EXCHANGES) {
      const h = this.exchangeHealth.get(code);
      if (h) {
        h.enabled = updated.enabledExchanges[code];
        if (!h.enabled) h.status = 'DISABLED';
        else if (h.status === 'DISABLED') h.status = 'DELAYED';
      }
    }
    if (!updated.enabled && this.running) {
      void this.stop();
    } else if (updated.enabled && !this.running) {
      void this.start();
    } else {
      this.emitUpdate();
    }
    return updated;
  }

  async refreshUniverse(): Promise<{
    discoveredCount: number;
    eligibleCount: number;
    newListings: number;
    delistedCount: number;
  }> {
    await this.initializeFromPersistence();
    const cfg = this.settingsStore.getScannerConfig();
    const now = Date.now();
    let newListings = 0;
    let delistedCount = 0;
    const seenKeys = new Set<string>();

    const hadPriorUniverse = this.universe.size > 0;
    const activeExchanges = ALL_SCANNER_EXCHANGES.filter((code) => cfg.enabledExchanges[code]);
    await Promise.allSettled(
      activeExchanges.map(async (code) => {
        const health = this.exchangeHealth.get(code)!;
        const adapter = this.adapters[code];
        try {
          const contracts = await adapter.discoverContracts();
          let eligibleForExchange = 0;
          for (const c of contracts) {
            const key = `${code}:${c.symbol}`;
            seenKeys.add(key);
            const existing = this.universe.get(key);
            const isNew = hadPriorUniverse && !existing;
            if (isNew && c.status === 'TRADING') {
              newListings += 1;
            }
            const entry: ScannerUniverseEntry = {
              key,
              exchange: code,
              symbol: c.symbol,
              nativeSymbol: c.nativeSymbol,
              baseAsset: c.baseAsset,
              quoteAsset: c.quoteAsset,
              contractType: 'USDT_PERPETUAL',
              status: c.status,
              lastPrice: c.lastPrice,
              quoteVolume24hUsd: c.quoteVolume24hUsd,
              liquidityScoreUsd: c.liquidityScoreUsd,
              volatility24hPct: c.volatility24hPct,
              isNewListing: existing ? existing.isNewListing : isNew,
              discoveredAtMs: existing?.discoveredAtMs ?? now,
              lastUpdatedAtMs: now,
              lastScannedAtMs: existing?.lastScannedAtMs ?? this.checkpoints.get(key)?.lastScanTimeMs ?? null,
              lastScanStatus: existing?.lastScanStatus ?? this.checkpoints.get(key)?.lastStatus ?? 'PENDING',
              lastScanError: existing?.lastScanError ?? this.checkpoints.get(key)?.lastError ?? null,
              lastScore: existing?.lastScore ?? this.checkpoints.get(key)?.lastScore ?? null,
              lastKer: existing?.lastKer ?? null,
              lastHurst: existing?.lastHurst ?? null,
              lastRegime: existing?.lastRegime ?? null,
              abnormalVolumeRatio: existing?.abnormalVolumeRatio ?? null,
            };
            this.universe.set(key, entry);
            if (
              entry.status === 'TRADING' &&
              entry.quoteVolume24hUsd >= cfg.minVolumeUsd24h &&
              entry.liquidityScoreUsd >= cfg.minLiquidityUsd
            ) {
              eligibleForExchange += 1;
            }
          }
          const wsExStat = this.tradeWsManager?.getStatuses()[code];
          health.status =
            wsExStat?.status === 'LIVE'
              ? 'LIVE'
              : contracts.length > 0
                ? 'REST_POLLING'
                : 'DATA_UNAVAILABLE';
          health.eligiblePairs = eligibleForExchange;
          health.lastDiscoveryAtMs = now;
          health.lastTickerRefreshAtMs = now;
          health.lastError = contracts.length > 0 ? null : 'Exchange returned 0 active USDT perpetual contracts';
          health.rateLimitRemainingPct = this.httpClient.getRemainingPct(code);
          // Dynamically subscribe eligible top pairs to official public executed-trade WebSocket stream
          if (this.tradeWsManager && contracts.length > 0) {
            const topEligible = contracts
              .filter((c) => c.status === 'TRADING' && c.quoteVolume24hUsd >= cfg.minVolumeUsd24h)
              .sort((a, b) => b.quoteVolume24hUsd - a.quoteVolume24hUsd)
              .map((c) => ({ symbol: c.symbol, nativeSymbol: c.nativeSymbol }));
            if (topEligible.length > 0) {
              this.tradeWsManager.syncSubscriptions(code, topEligible, { rotate: true });
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          health.status = 'DISCONNECTED';
          health.lastError = msg;
          health.rateLimitRemainingPct = this.httpClient.getRemainingPct(code);
          await this.logError(code, null, 'DISCOVERY', msg);
        }
      })
    );

    // Mark contracts from enabled, successfully-refreshed exchanges that vanished as DELISTED
    for (const [key, entry] of this.universe.entries()) {
      const h = this.exchangeHealth.get(entry.exchange);
      if (
        cfg.enabledExchanges[entry.exchange] &&
        h?.lastDiscoveryAtMs === now &&
        !seenKeys.has(key) &&
        entry.status === 'TRADING'
      ) {
        entry.status = 'DELISTED';
        entry.lastUpdatedAtMs = now;
        delistedCount += 1;
      }
    }

    this.lastUniverseRefreshAtMs = now;
    this.newListingsDetected += newListings;
    const allEntries = Array.from(this.universe.values());
    await this.persistence.saveScannerUniverse(allEntries);
    await this.persistence.saveScannerStateSnapshot(this.getStateSnapshot());
    this.emitUpdate();

    return {
      discoveredCount: allEntries.filter((e) => e.status === 'TRADING').length,
      eligibleCount: this.getEligibleEntries(cfg).length,
      newListings,
      delistedCount,
    };
  }

  private getEligibleEntries(cfg: ScannerConfigSettings): ScannerUniverseEntry[] {
    return Array.from(this.universe.values())
      .filter(
        (e) =>
          cfg.enabledExchanges[e.exchange] &&
          e.status === 'TRADING' &&
          e.quoteVolume24hUsd >= cfg.minVolumeUsd24h &&
          e.liquidityScoreUsd >= cfg.minLiquidityUsd
      )
      .sort((a, b) => b.quoteVolume24hUsd - a.quoteVolume24hUsd);
  }

  private async fetchMarketBundle(
    entry: ScannerUniverseEntry,
    maxFreshnessMs: number
  ): Promise<{
    candles15m: FootprintCandle[];
    candles1h: FootprintCandle[];
    orderBook: OrderBookSnapshot | null;
    source: 'WS' | 'REST' | 'CACHE';
  }> {
    const now = Date.now();
    // 1) Multi-exchange real executed-trade WS footprint bars (highest priority for all 6 exchanges)
    const wsTrade15 = this.tradeWsManager?.aggregator.getCandles(entry.exchange, entry.symbol, '15m') ?? [];
    const wsTrade1h = this.tradeWsManager?.aggregator.getCandles(entry.exchange, entry.symbol, '1h') ?? [];
    const lastWsTradeBar = wsTrade15[wsTrade15.length - 1];
    const hasFreshWsTrade = Boolean(lastWsTradeBar && now - (lastWsTradeBar.exchangeEventTimeMs ?? lastWsTradeBar.closeTimeMs) <= maxFreshnessMs);

    // 2) Legacy OrderFlowAggregator WS bars for Binance Futures / Bybit Perpetual
    if (entry.exchange === 'BINANCE_FUTURES' || entry.exchange === 'BYBIT_PERP') {
      const ws15 = this.aggregator.getCandles(entry.exchange, entry.symbol, '15m');
      const ws1h = this.aggregator.getCandles(entry.exchange, entry.symbol, '1h');
      const wsOb = this.aggregator.getOrderBook(entry.exchange, entry.symbol);
      const lastBar = ws15[ws15.length - 1];
      if (ws15.length >= 20 && lastBar && now - lastBar.closeTimeMs <= maxFreshnessMs) {
        return {
          candles15m: wsTrade15.length > 0 ? mergeRestAndWsFootprintCandles(ws15, wsTrade15) : ws15,
          candles1h: wsTrade1h.length > 0 ? mergeRestAndWsFootprintCandles(ws1h, wsTrade1h) : ws1h,
          orderBook: wsOb,
          source: 'WS',
        };
      }
    }

    // 3) Short TTL candle cache to reduce exchange API pressure
    const cached = this.candleCache.get(entry.key);
    if (cached && now - cached.fetchedAtMs < 60_000) {
      const merged15 = wsTrade15.length > 0 ? mergeRestAndWsFootprintCandles(cached.candles15m, wsTrade15) : cached.candles15m;
      const merged1h = wsTrade1h.length > 0 ? mergeRestAndWsFootprintCandles(cached.candles1h, wsTrade1h) : cached.candles1h;
      return {
        candles15m: merged15,
        candles1h: merged1h,
        orderBook: cached.orderBook,
        source: hasFreshWsTrade ? 'WS' : 'CACHE',
      };
    }

    // 4) Public REST fallback for OHLCV context (side is NEVER inferred from candle direction)
    const adapter = this.adapters[entry.exchange];
    const [candles15m, candles1h, orderBook] = await Promise.all([
      adapter.fetchCandles(entry.nativeSymbol, entry.symbol, '15m', 80),
      adapter.fetchCandles(entry.nativeSymbol, entry.symbol, '1h', 60),
      adapter.fetchOrderBook(entry.nativeSymbol, entry.symbol).catch(() => null),
    ]);

    this.candleCache.set(entry.key, {
      candles15m,
      candles1h,
      orderBook,
      fetchedAtMs: now,
    });
    if (this.candleCache.size > 400) {
      const oldestKey = this.candleCache.keys().next().value;
      if (oldestKey) this.candleCache.delete(oldestKey);
    }

    return {
      candles15m: wsTrade15.length > 0 ? mergeRestAndWsFootprintCandles(candles15m, wsTrade15) : candles15m,
      candles1h: wsTrade1h.length > 0 ? mergeRestAndWsFootprintCandles(candles1h, wsTrade1h) : candles1h,
      orderBook,
      source: hasFreshWsTrade ? 'WS' : 'REST',
    };
  }

  private async scanEntry(entry: ScannerUniverseEntry, worker: ScannerWorkerHealth): Promise<void> {
    if (this.inFlightSymbols.has(entry.key)) return;
    this.inFlightSymbols.add(entry.key);
    worker.status = 'BUSY';
    worker.currentSymbol = `${entry.exchange}:${entry.symbol}`;
    worker.lastHeartbeatMs = Date.now();

    const cfg = this.settingsStore.getScannerConfig();
    const health = this.exchangeHealth.get(entry.exchange)!;
    const now = Date.now();

    try {
      const bundle = await this.fetchMarketBundle(entry, cfg.maxFreshnessMs);
      if (bundle.candles15m.length < 15) {
        entry.lastScannedAtMs = now;
        entry.lastScanStatus = 'SKIPPED';
        entry.lastScanError = `Insufficient 15m history (${bundle.candles15m.length} bars)`;
        return;
      }

      const lastCandle = bundle.candles15m[bundle.candles15m.length - 1];
      const dataAgeMs = Math.max(0, now - lastCandle.closeTimeMs);
      const stale = bundle.source !== 'WS' && dataAgeMs > Math.max(cfg.maxFreshnessMs, 1_800_000);
      const gapCount15m = countCandleGaps(bundle.candles15m, '15m');

      // Signal evaluation strictly uses closed candles (exclude currently forming bar)
      const closed15m = bundle.candles15m.filter((c) => c.closeTimeMs <= now);
      const evalCandles15m = closed15m.length >= 6 ? closed15m : bundle.candles15m;
      const evalLastClosed = evalCandles15m[evalCandles15m.length - 1];
      const verifiedClosedFlowBars = evalCandles15m.filter((c) => c.buySellVolumeAvailable !== false);
      const hasBuySellSide =
        verifiedClosedFlowBars.length > 0 && evalLastClosed.buySellVolumeAvailable !== false;
      const hasFootprintClusters = bundle.candles15m.some(
        (c) => c.footprintAvailable === true || c.clusters.length > 0
      );
      entry.dataSource = bundle.source;
      entry.exchangeEventTimeMs = lastCandle.exchangeEventTimeMs ?? lastCandle.closeTimeMs;
      entry.lastDataGapCount = gapCount15m;
      entry.buySellVolumeAvailable = hasBuySellSide;
      entry.footprintAvailable = hasFootprintClusters;

      if (stale) {
        entry.lastScannedAtMs = now;
        entry.lastScanStatus = 'FAILED';
        entry.lastScanError = `STALE candle data (${Math.round(dataAgeMs / 1000)}s old)`;
        health.failedPairs += 1;
        health.status = 'STALE';
        await this.logError(entry.exchange, entry.symbol, 'CANDLES', entry.lastScanError);
        return;
      }

      const closes = bundle.candles15m.map((c) => c.close);
      const ker = computeKaufmanEfficiencyRatio(closes, 14);
      const hurst = computeHurstExponent(closes);
      const abnormalVol = computeAbnormalVolumeRatio(bundle.candles15m, 20);
      // Run existing 20-indicator engine to preserve unified feature calculation
      computeTwentyIndicators(bundle.candles15m);

      const realFeedStatus = bundle.source === 'WS' ? 'LIVE' : 'REST_POLLING';
      // For LIVE WebSocket pairs, feed freshness is the latest real WS trade timestamp,
      // NOT the previous closed 15m bar's closeTimeMs (which is naturally up to 15m old).
      const liveFreshnessMs =
        bundle.source === 'WS'
          ? (lastCandle.exchangeEventTimeMs ?? lastCandle.localReceiveTimeMs ?? lastCandle.closeTimeMs)
          : evalLastClosed.closeTimeMs;

      const legacyEx = mapToLegacyExchange(entry.exchange);
      const candidate = evaluateFiveAgents({
        exchange: legacyEx,
        sourceExchange: entry.exchange,
        symbol: entry.symbol,
        timeframe: '15m',
        feedStatus: realFeedStatus,
        candles15m: evalCandles15m,
        candles1h: bundle.candles1h.filter((c) => c.closeTimeMs <= now),
        orderBook: bundle.orderBook,
        liquiditySweeps:
          entry.exchange === 'BINANCE_FUTURES' || entry.exchange === 'BYBIT_PERP'
            ? this.aggregator.getLiquiditySweeps()
            : [],
        lastEventTimeMs: liveFreshnessMs,
        nowMs: now,
        allowHistoricalOrDemo: false,
        recentSignals: this.recentApprovedSignals,
      });

      const prefix = SCANNER_EXCHANGE_META[entry.exchange].signalPrefix;
      const barBucket = Math.floor(evalLastClosed.openTimeMs / 900_000);
      const enrichedSignal: ShortSignalCandidate = {
        ...candidate,
        id: `SIG-${prefix}-${entry.symbol}-${barBucket}`,
        sourceExchange: entry.exchange,
      };

      entry.lastPrice = lastCandle.close;
      entry.lastScannedAtMs = now;
      entry.lastScanError = !hasBuySellSide
        ? 'DATA UNAVAILABLE: Awaiting closed executed-trade WS bar (REST kline lacks buy/sell split)'
        : enrichedSignal.status === 'REJECTED' && enrichedSignal.compositeScore >= 80 && enrichedSignal.rejectionReasons.length > 0
          ? enrichedSignal.rejectionReasons[0].slice(0, 180)
          : gapCount15m > 0
            ? `Detected ${gapCount15m} missing 15m candle interval(s)`
            : null;
      entry.lastScore = hasBuySellSide ? enrichedSignal.compositeScore : null;
      entry.lastKer = ker;
      entry.lastHurst = Number(hurst.hurst.toFixed(4));
      entry.lastRegime = hurst.regime;
      entry.abnormalVolumeRatio = abnormalVol;

      if (!hasBuySellSide) {
        entry.lastScanStatus = 'SKIPPED';
      } else if (enrichedSignal.status === 'VALIDATED') {
        entry.lastScanStatus = 'VALIDATED';
        const dedupKey = `${entry.exchange}:${entry.symbol}:${barBucket}`;
        if (!this.recentSignalKeys.has(dedupKey)) {
          this.recordSignalKey(dedupKey);
          this.recentApprovedSignals = [enrichedSignal, ...this.recentApprovedSignals].slice(0, 100);
          this.validatedSignalsCount += 1;
          this.qualifiedOpportunities += 1;
          await this.persistence.saveSignalEvaluation(enrichedSignal);
          await this.notificationService.registerValidatedSignal(enrichedSignal, { nowMs: now });
        }
      } else if (enrichedSignal.compositeScore >= 65) {
        entry.lastScanStatus = 'QUALIFIED';
        this.qualifiedOpportunities += 1;
        if (enrichedSignal.compositeScore >= 70) {
          const rejKey = `REJ:${entry.exchange}:${entry.symbol}:${barBucket}`;
          if (!this.recentRejectedKeys.has(rejKey)) {
            this.recordRejectedKey(rejKey);
            await this.persistence.saveSignalEvaluation(enrichedSignal).catch(() => {});
          }
        }
      } else {
        entry.lastScanStatus = 'SCANNED';
      }

      const checkpoint: ScannerCheckpointRecord = {
        key: entry.key,
        exchange: entry.exchange,
        symbol: entry.symbol,
        lastScanTimeMs: now,
        lastCandleOpenTimeMs: lastCandle.openTimeMs,
        lastStatus: entry.lastScanStatus as ScannerCheckpointRecord['lastStatus'],
        lastScore: entry.lastScore,
        lastError: entry.lastScanError,
      };
      this.checkpoints.set(entry.key, checkpoint);
      await this.persistence.upsertScannerCheckpoint(checkpoint);

      health.scannedPairs += 1;
      health.lastError = null;
      health.status = bundle.source === 'WS' ? 'LIVE' : 'REST_POLLING';
      health.rateLimitRemainingPct = this.httpClient.getRemainingPct(entry.exchange);
      worker.processedCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      entry.lastScannedAtMs = now;
      entry.lastScanStatus = 'FAILED';
      entry.lastScanError = msg.slice(0, 300);
      health.failedPairs += 1;
      health.lastError = msg.slice(0, 300);
      health.rateLimitRemainingPct = this.httpClient.getRemainingPct(entry.exchange);
      worker.errorCount += 1;
      // Recover worker cleanly after repeated symbol failures
      if (worker.errorCount > 0 && worker.errorCount % 5 === 0) {
        worker.status = 'RESTARTING';
        worker.restartCount += 1;
        worker.currentSymbol = null;
        worker.lastHeartbeatMs = Date.now();
        await this.persistence.logSystemEvent('scanner', 'WARN', `Scanner worker ${worker.workerId} recycled after ${worker.errorCount} errors`).catch(() => {});
      }
      await this.logError(entry.exchange, entry.symbol, 'ANALYSIS', msg);
    } finally {
      this.inFlightSymbols.delete(entry.key);
      worker.status = this.running ? 'IDLE' : 'STOPPED';
      worker.currentSymbol = null;
      worker.lastHeartbeatMs = Date.now();
    }
  }

  async runSingleCycle(options?: { forceUniverseRefresh?: boolean }): Promise<ScannerStateSnapshot> {
    await this.initializeFromPersistence();
    if (this.scanningCycle) return this.getStateSnapshot();

    const cfg = this.settingsStore.getScannerConfig();
    this.scanningCycle = true;
    const cycleStart = Date.now();
    this.lastScanStartedAtMs = cycleStart;
    this.status = 'SCANNING';
    this.emitUpdate();

    try {
      const shouldRefreshUniverse =
        options?.forceUniverseRefresh === true ||
        this.universe.size === 0 ||
        cycleStart - this.lastUniverseRefreshAtMs >= cfg.universeRefreshIntervalMs;

      if (shouldRefreshUniverse) {
        await this.refreshUniverse();
      }

      const eligible = this.getEligibleEntries(cfg);
      // Select balanced round-robin batch per enabled exchange prioritizing oldest/never-scanned pairs
      const queue: ScannerUniverseEntry[] = [];
      for (const code of ALL_SCANNER_EXCHANGES) {
        if (!cfg.enabledExchanges[code]) continue;
        const h = this.exchangeHealth.get(code)!;
        h.scannedPairs = 0;
        h.failedPairs = 0;
        const forEx = eligible
          .filter((e) => e.exchange === code)
          .sort((a, b) => (a.lastScannedAtMs ?? 0) - (b.lastScannedAtMs ?? 0) || b.quoteVolume24hUsd - a.quoteVolume24hUsd)
          .slice(0, cfg.maxSymbolsPerExchangeCycle);
        queue.push(...forEx);
      }

      if (this.workers.length !== cfg.workerLimit) {
        this.initWorkerPool(cfg.workerLimit);
      }

      let cursor = 0;
      const runWorker = async (worker: ScannerWorkerHealth) => {
        while (!this.stopRequested) {
          const idx = cursor++;
          if (idx >= queue.length) break;
          await this.scanEntry(queue[idx], worker);
        }
      };

      await Promise.all(this.workers.map((w) => runWorker(w)));

      const cycleEnd = Date.now();
      const duration = Math.max(1, cycleEnd - cycleStart);
      this.lastScanCompletedAtMs = cycleEnd;
      this.cycleDurationsMs.push(duration);
      if (this.cycleDurationsMs.length > 30) {
        this.cycleDurationsMs = this.cycleDurationsMs.slice(-30);
      }
      this.totalCyclesCompleted += 1;

      await this.persistence.saveScannerUniverse(Array.from(this.universe.values()));
    } catch (err) {
      await this.logError('SYSTEM', null, 'WORKER', err instanceof Error ? err.message : String(err));
    } finally {
      this.scanningCycle = false;
      this.status = this.running ? 'RUNNING' : 'STOPPED';
      const snap = this.getStateSnapshot();
      await this.persistence.saveScannerStateSnapshot(snap);
      this.emitUpdate();
    }

    return this.getStateSnapshot();
  }

  getFilteredUniverse(filter: ScannerUniverseFilter): {
    items: ScannerUniverseEntry[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  } {
    const search = (filter.search ?? '').trim().toUpperCase();
    const exchange = (filter.exchange ?? 'ALL').trim().toUpperCase();
    const status = (filter.status ?? 'ALL').trim().toUpperCase();

    const list = Array.from(this.universe.values())
      .filter((e) => {
        if (exchange && exchange !== 'ALL' && e.exchange !== exchange) return false;
        if (status && status !== 'ALL') {
          if (status === 'ELIGIBLE') {
            const cfg = this.settingsStore.getScannerConfig();
            if (
              e.status !== 'TRADING' ||
              e.quoteVolume24hUsd < cfg.minVolumeUsd24h ||
              e.liquidityScoreUsd < cfg.minLiquidityUsd
            ) {
              return false;
            }
          } else if (status === 'SCANNED' || status === 'QUALIFIED' || status === 'VALIDATED' || status === 'FAILED' || status === 'PENDING') {
            if (e.lastScanStatus !== status) return false;
          } else if (e.status !== status) {
            return false;
          }
        }
        if (search && !e.symbol.includes(search) && !e.baseAsset.includes(search)) return false;
        if (typeof filter.minVolumeUsd === 'number' && Number.isFinite(filter.minVolumeUsd) && e.quoteVolume24hUsd < filter.minVolumeUsd) {
          return false;
        }
        if (typeof filter.minLiquidityUsd === 'number' && Number.isFinite(filter.minLiquidityUsd) && e.liquidityScoreUsd < filter.minLiquidityUsd) {
          return false;
        }
        if (typeof filter.minVolatilityPct === 'number' && Number.isFinite(filter.minVolatilityPct) && e.volatility24hPct < filter.minVolatilityPct) {
          return false;
        }
        if (filter.newListingsOnly && !e.isNewListing) return false;
        return true;
      })
      .sort((a, b) => (b.lastScore ?? -1) - (a.lastScore ?? -1) || b.quoteVolume24hUsd - a.quoteVolume24hUsd);

    const pageSize = Math.max(1, Math.min(200, Math.floor(filter.pageSize ?? 50)));
    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.max(1, Math.min(totalPages, Math.floor(filter.page ?? 1)));
    const start = (page - 1) * pageSize;

    return {
      items: list.slice(start, start + pageSize),
      total,
      page,
      pageSize,
      totalPages,
    };
  }

  getErrors(limit = 50): ScannerErrorRecord[] {
    return this.recentErrors.slice(0, Math.max(1, Math.min(150, limit)));
  }

  getStateSnapshot(): ScannerStateSnapshot {
    const cfg = this.settingsStore.getScannerConfig();
    const eligible = this.getEligibleEntries(cfg);
    const allEntries = Array.from(this.universe.values());
    let scannedPairs = 0;
    let pendingPairs = 0;
    let failedPairs = 0;
    let freshestScanMs: number | null = null;

    for (const e of eligible) {
      if (e.lastScanStatus === 'FAILED') failedPairs += 1;
      else if (e.lastScannedAtMs !== null) scannedPairs += 1;
      else pendingPairs += 1;
      if (e.lastScannedAtMs !== null && (freshestScanMs === null || e.lastScannedAtMs > freshestScanMs)) {
        freshestScanMs = e.lastScannedAtMs;
      }
    }

    const lastDur = this.cycleDurationsMs[this.cycleDurationsMs.length - 1] ?? 0;
    const avgDur =
      this.cycleDurationsMs.length > 0
        ? Math.round(this.cycleDurationsMs.reduce((s, d) => s + d, 0) / this.cycleDurationsMs.length)
        : 0;
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();

    return {
      status: this.status,
      running: this.running,
      lastScanStartedAtMs: this.lastScanStartedAtMs,
      lastScanCompletedAtMs: this.lastScanCompletedAtMs,
      nextScanAtMs: this.nextScanAtMs,
      lastCycleDurationMs: lastDur,
      averageCycleDurationMs: avgDur,
      totalCyclesCompleted: this.totalCyclesCompleted,
      totalSupportedExchanges: ALL_SCANNER_EXCHANGES.length,
      totalDiscoveredPairs: allEntries.filter((e) => e.status === 'TRADING').length,
      totalEligiblePairs: eligible.length,
      scannedPairs,
      pendingPairs,
      failedPairs,
      qualifiedOpportunities: this.qualifiedOpportunities,
      validatedSignalsCount: this.validatedSignalsCount,
      newListingsDetected: this.newListingsDetected,
      dataFreshnessMs: freshestScanMs !== null ? Math.max(0, Date.now() - freshestScanMs) : null,
      memoryRssMb: Number((mem.rss / 1_048_576).toFixed(1)),
      heapUsedMb: Number((mem.heapUsed / 1_048_576).toFixed(1)),
      cpuUserMs: Math.round(cpu.user / 1000),
      cpuSystemMs: Math.round(cpu.system / 1000),
      config: cfg,
      exchanges: ALL_SCANNER_EXCHANGES.map((code) => {
        const base = { ...this.exchangeHealth.get(code)! };
        const wsStat = this.tradeWsManager?.getStatuses()[code];
        if (wsStat?.status === 'LIVE' && base.enabled) {
          base.status = 'LIVE';
          base.feedMode = 'WS_FIRST_REST_FALLBACK';
        }
        return base;
      }),
      workers: this.workers.map((w) => ({ ...w })),
      recentErrors: this.recentErrors.slice(0, 25),
      tradeWs: this.tradeWsManager ? ALL_SCANNER_EXCHANGES.map((c) => this.tradeWsManager!.getStatuses()[c]) : undefined,
      updatedAtMs: Date.now(),
    };
  }
}
