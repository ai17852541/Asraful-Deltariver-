import mysql, { type Pool } from 'mysql2/promise';
import type {
  BacktestRunResult,
  ExchangeCode,
  OrderBookSnapshot,
  PaperAccountState,
  PaperTradeRecord,
  ScannerCheckpointRecord,
  ScannerErrorRecord,
  ScannerExchangeCode,
  ScannerStateSnapshot,
  ScannerUniverseEntry,
  ShortSignalCandidate,
  SignalNotificationRecord,
  SixHourPerformanceReportRecord,
  StrategyVersionSpec,
  Timeframe,
  TrackedSignalLifecycle,
} from '../../src/types/trading.ts';
import { runMySqlMigrations } from './migrations.ts';
import type {
  NormalizedTradeRecord,
  PersistedAgentDecision,
  PersistedFootprintCandle,
  PersistenceAdapter,
  PersistenceStatus,
  SystemLogEntry,
} from './types.ts';

export interface MySqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

export class MySqlPersistenceAdapter implements PersistenceAdapter {
  private pool: Pool;
  private readonly databaseName: string;
  private counts = {
    trades: 0,
    candles: 0,
    orderBookSnapshots: 0,
    logs: 0,
    scannerUniverse: 0,
    scannerCheckpoints: 0,
    scannerErrors: 0,
  };

  constructor(config: MySqlConfig) {
    this.databaseName = config.database;
    this.pool = mysql.createPool({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      waitForConnections: true,
      connectionLimit: 6,
      connectTimeout: 3000,
    });
  }

  async verifyConnection(): Promise<void> {
    await this.pool.execute('SELECT 1');
    await runMySqlMigrations(this.pool, this.databaseName);
  }

  getMode(): 'MYSQL_8' {
    return 'MYSQL_8';
  }

  getStatus(): PersistenceStatus {
    return {
      mode: 'MYSQL_8',
      databaseName: this.databaseName,
      mysqlConfigured: true,
      mysqlConnected: true,
      fallbackReason: null,
      storedCounts: { ...this.counts },
    };
  }

  async recordTrade(trade: NormalizedTradeRecord): Promise<void> {
    await this.pool.execute(
      `INSERT IGNORE INTO normalized_trades
       (exchange_code, symbol, exchange_trade_id, price, quantity, quote_volume, aggressor_side, is_large_trade, event_time_ms, received_time_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        trade.exchange,
        trade.symbol,
        trade.exchangeTradeId,
        trade.price,
        trade.quantity,
        trade.quoteVolume,
        trade.aggressorSide,
        trade.isLargeTrade ? 1 : 0,
        trade.eventTimeMs,
        trade.receivedTimeMs,
      ]
    );
    this.counts.trades += 1;
  }

  async recordTradesBatch(trades: NormalizedTradeRecord[]): Promise<void> {
    if (trades.length === 0) return;
    const values: Array<string | number | null> = [];
    const placeholders: string[] = [];
    for (const trade of trades) {
      placeholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      values.push(
        trade.exchange,
        trade.symbol,
        trade.exchangeTradeId,
        trade.price,
        trade.quantity,
        trade.quoteVolume,
        trade.aggressorSide,
        trade.isLargeTrade ? 1 : 0,
        trade.eventTimeMs,
        trade.receivedTimeMs
      );
    }
    await this.pool.execute(
      `INSERT IGNORE INTO normalized_trades
       (exchange_code, symbol, exchange_trade_id, price, quantity, quote_volume, aggressor_side, is_large_trade, event_time_ms, received_time_ms)
       VALUES ${placeholders.join(', ')}`,
      values
    );
    this.counts.trades += trades.length;
  }

  async upsertFootprintCandle(candle: PersistedFootprintCandle): Promise<void> {
    const imbalances = candle.clusters.filter((c) => c.buyImbalance || c.sellImbalance);
    await this.pool.execute(
      `INSERT INTO footprint_candles
       (exchange_code, symbol, timeframe, open_time_ms, close_time_ms, open_price, high_price, low_price, close_price, total_volume, buy_volume, sell_volume, delta, cvd, poc_price, vah_price, val_price, clusters_json, imbalances_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         close_time_ms = VALUES(close_time_ms),
         high_price = VALUES(high_price),
         low_price = VALUES(low_price),
         close_price = VALUES(close_price),
         total_volume = VALUES(total_volume),
         buy_volume = VALUES(buy_volume),
         sell_volume = VALUES(sell_volume),
         delta = VALUES(delta),
         cvd = VALUES(cvd),
         poc_price = VALUES(poc_price),
         vah_price = VALUES(vah_price),
         val_price = VALUES(val_price),
         clusters_json = VALUES(clusters_json),
         imbalances_json = VALUES(imbalances_json)`,
      [
        candle.exchange,
        candle.symbol,
        candle.timeframe,
        candle.openTimeMs,
        candle.closeTimeMs,
        candle.open,
        candle.high,
        candle.low,
        candle.close,
        candle.volume,
        candle.buyVolume,
        candle.sellVolume,
        candle.delta,
        candle.cvd,
        candle.pocPrice,
        candle.vahPrice,
        candle.valPrice,
        JSON.stringify(candle.clusters),
        JSON.stringify(imbalances),
      ]
    );
    this.counts.candles += 1;
  }

  async recordOrderBookSnapshot(snapshot: OrderBookSnapshot): Promise<void> {
    await this.recordOrderBookSnapshotsBatch([snapshot]);
  }

  async recordOrderBookSnapshotsBatch(snapshots: OrderBookSnapshot[]): Promise<void> {
    if (snapshots.length === 0) return;
    const values: Array<string | number | null> = [];
    const placeholders: string[] = [];
    for (const snapshot of snapshots) {
      placeholders.push('(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
      values.push(
        snapshot.exchange,
        snapshot.symbol,
        snapshot.timestampMs,
        snapshot.bestBid,
        snapshot.bestAsk,
        snapshot.spreadBps,
        snapshot.orderBookImbalance,
        snapshot.bidDepthNotionalUsd,
        snapshot.askDepthNotionalUsd,
        JSON.stringify(snapshot.bids),
        JSON.stringify(snapshot.asks)
      );
    }
    await this.pool.execute(
      `INSERT INTO orderbook_snapshots
       (exchange_code, symbol, snapshot_time_ms, best_bid, best_ask, spread_bps, order_book_imbalance, bid_depth_notional_usd, ask_depth_notional_usd, bids_json, asks_json)
       VALUES ${placeholders.join(', ')}`,
      values
    );
    this.counts.orderBookSnapshots += snapshots.length;
  }

  async getRecentOrderBookSnapshots(
    exchange: ExchangeCode | string,
    symbol: string,
    limit = 80
  ): Promise<OrderBookSnapshot[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT exchange_code, symbol, snapshot_time_ms, best_bid, best_ask, spread_bps, order_book_imbalance, bid_depth_notional_usd, ask_depth_notional_usd, bids_json, asks_json
       FROM orderbook_snapshots
       WHERE exchange_code = ? AND symbol = ?
       ORDER BY snapshot_time_ms DESC
       LIMIT ?`,
      [exchange, symbol, safeLimit]
    );
    return (rows as Array<Record<string, unknown>>)
      .map((r) => {
        const bids = typeof r.bids_json === 'string' ? JSON.parse(r.bids_json) : (r.bids_json ?? []);
        const asks = typeof r.asks_json === 'string' ? JSON.parse(r.asks_json) : (r.asks_json ?? []);
        return {
          exchange: String(r.exchange_code) as ExchangeCode,
          symbol: String(r.symbol),
          timestampMs: Number(r.snapshot_time_ms),
          bestBid: Number(r.best_bid),
          bestAsk: Number(r.best_ask),
          spreadBps: Number(r.spread_bps ?? 0),
          orderBookImbalance: Number(r.order_book_imbalance ?? 0),
          bidDepthNotionalUsd: Number(r.bid_depth_notional_usd ?? 0),
          askDepthNotionalUsd: Number(r.ask_depth_notional_usd ?? 0),
          top3BidConcentrationPct: 0,
          top3AskConcentrationPct: 0,
          bids,
          asks,
        };
      })
      .reverse();
  }

  async logSystemEvent(
    moduleKey: string,
    severity: 'INFO' | 'WARN' | 'ERROR',
    message: string,
    meta?: Record<string, unknown>
  ): Promise<void> {
    await this.pool.execute(
      `INSERT INTO system_monitoring_logs (module_key, severity, message, meta_json) VALUES (?, ?, ?, ?)`,
      [moduleKey, severity, message.slice(0, 512), meta ? JSON.stringify(meta) : null]
    );
    this.counts.logs += 1;
  }

  async getRecentFootprintCandles(
    exchange: ExchangeCode,
    symbol: string,
    timeframe: Timeframe,
    limit: number
  ): Promise<PersistedFootprintCandle[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT open_time_ms, close_time_ms, open_price, high_price, low_price, close_price, total_volume, buy_volume, sell_volume, delta, cvd, poc_price, vah_price, val_price, clusters_json
       FROM footprint_candles
       WHERE exchange_code = ? AND symbol = ? AND timeframe = ?
       ORDER BY open_time_ms DESC
       LIMIT ?`,
      [exchange, symbol, timeframe, safeLimit]
    );

    const typedRows = rows as Array<Record<string, unknown>>;
    return typedRows
      .map((row) => ({
        exchange,
        symbol,
        timeframe,
        openTimeMs: Number(row.open_time_ms),
        closeTimeMs: Number(row.close_time_ms),
        open: Number(row.open_price),
        high: Number(row.high_price),
        low: Number(row.low_price),
        close: Number(row.close_price),
        volume: Number(row.total_volume),
        buyVolume: Number(row.buy_volume),
        sellVolume: Number(row.sell_volume),
        delta: Number(row.delta),
        cvd: Number(row.cvd),
        pocPrice: Number(row.poc_price),
        vahPrice: Number(row.vah_price),
        valPrice: Number(row.val_price),
        clusters: typeof row.clusters_json === 'string'
          ? JSON.parse(row.clusters_json)
          : (row.clusters_json as PersistedFootprintCandle['clusters']) || [],
      }))
      .reverse();
  }

  async getRecentLogs(limit: number): Promise<SystemLogEntry[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT id, module_key, severity, message, meta_json, UNIX_TIMESTAMP(created_at) * 1000 AS created_at_ms
       FROM system_monitoring_logs
       ORDER BY id DESC
       LIMIT ?`,
      [safeLimit]
    );
    const typedRows = rows as Array<Record<string, unknown>>;
    return typedRows.map((row) => ({
      id: Number(row.id),
      moduleKey: String(row.module_key),
      severity: row.severity as SystemLogEntry['severity'],
      message: String(row.message),
      meta: typeof row.meta_json === 'string' ? JSON.parse(row.meta_json) : (row.meta_json as Record<string, unknown> | null),
      createdAtMs: Number(row.created_at_ms),
    }));
  }

  async seedStrategyVersions(versions: StrategyVersionSpec[]): Promise<void> {
    for (const v of versions) {
      await this.pool.execute(
        `INSERT INTO strategy_versions (version, name, description, min_score, min_rr, max_leverage, correlation_group_discount, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           name = VALUES(name),
           description = VALUES(description),
           min_score = VALUES(min_score),
           min_rr = VALUES(min_rr),
           max_leverage = VALUES(max_leverage),
           correlation_group_discount = VALUES(correlation_group_discount)`,
        [v.version, v.name, v.description, v.minScore, v.minRiskReward, v.maxLeverage, v.correlationGroupDiscount, v.createdAtMs]
      );
    }
  }

  async getStrategyVersions(): Promise<StrategyVersionSpec[]> {
    const [rows] = await this.pool.execute(
      `SELECT version, name, description, min_score, min_rr, max_leverage, correlation_group_discount, created_at_ms
       FROM strategy_versions ORDER BY version ASC`
    );
    return (rows as Array<Record<string, unknown>>).map((r) => ({
      version: String(r.version),
      name: String(r.name),
      description: String(r.description),
      minScore: Number(r.min_score),
      minRiskReward: Number(r.min_rr),
      maxLeverage: Number(r.max_leverage),
      correlationGroupDiscount: Number(r.correlation_group_discount),
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  async saveSignalEvaluation(signal: ShortSignalCandidate): Promise<void> {
    const payloadJson = JSON.stringify(signal);
    const strategyVersion = signal.strategyVersion ?? 'SHORT-15M1H-V1';

    await this.pool.execute(
      `INSERT INTO signal_candidates
       (id, exchange_code, symbol, timeframe, strategy_version, composite_score, calibrated_confidence_pct, entry_price, stop_loss, take_profit_1, take_profit_2, take_profit_3, risk_reward_ratio, recommended_leverage, status, payload_json, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), payload_json = VALUES(payload_json)`,
      [
        signal.id,
        signal.sourceExchange ?? signal.exchange,
        signal.symbol,
        signal.timeframe,
        strategyVersion,
        signal.compositeScore,
        signal.calibratedConfidencePct ?? null,
        signal.entryPrice,
        signal.stopLoss,
        signal.takeProfit1,
        signal.takeProfit2,
        signal.takeProfit3 ?? null,
        signal.riskRewardRatio,
        signal.recommendedLeverage,
        signal.status,
        payloadJson,
        signal.createdAtMs,
      ]
    );

    for (const agent of signal.agents) {
      await this.pool.execute(
        `INSERT INTO agent_decisions (signal_id, agent_key, agent_name, score, verdict, rationale, metrics_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          signal.id,
          agent.agentKey,
          agent.agentName,
          agent.score,
          agent.verdict,
          agent.rationale,
          agent.metrics ? JSON.stringify(agent.metrics) : null,
          signal.createdAtMs,
        ]
      );
    }

    if (signal.status === 'VALIDATED') {
      await this.pool.execute(
        `INSERT IGNORE INTO approved_signals
         (signal_id, exchange_code, symbol, timeframe, strategy_version, composite_score, entry_price, stop_loss, take_profit_1, risk_reward_ratio, recommended_leverage, expires_at_ms, payload_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          signal.id,
          signal.sourceExchange ?? signal.exchange,
          signal.symbol,
          signal.timeframe,
          strategyVersion,
          signal.compositeScore,
          signal.entryPrice,
          signal.stopLoss,
          signal.takeProfit1,
          signal.riskRewardRatio,
          signal.recommendedLeverage,
          signal.expiresAtMs ?? null,
          payloadJson,
          signal.createdAtMs,
        ]
      );
    } else if (signal.status === 'REJECTED') {
      await this.pool.execute(
        `INSERT IGNORE INTO rejected_signals
         (signal_id, exchange_code, symbol, timeframe, strategy_version, composite_score, rejection_reasons_json, payload_json, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          signal.id,
          signal.exchange,
          signal.symbol,
          signal.timeframe,
          strategyVersion,
          signal.compositeScore,
          JSON.stringify(signal.rejectionReasons),
          payloadJson,
          signal.createdAtMs,
        ]
      );
    }
  }

  async getSignalsHistory(limit = 30): Promise<{
    approved: ShortSignalCandidate[];
    rejected: ShortSignalCandidate[];
    agentDecisions: PersistedAgentDecision[];
  }> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
    const [appRows] = await this.pool.execute(
      `SELECT payload_json FROM approved_signals ORDER BY created_at_ms DESC LIMIT ?`,
      [safeLimit]
    );
    const [rejRows] = await this.pool.execute(
      `SELECT payload_json FROM rejected_signals ORDER BY created_at_ms DESC LIMIT ?`,
      [safeLimit]
    );
    const [decRows] = await this.pool.execute(
      `SELECT signal_id, agent_key, agent_name, score, verdict, rationale, metrics_json, created_at_ms
       FROM agent_decisions ORDER BY id DESC LIMIT ?`,
      [safeLimit * 5]
    );

    const parseSig = (raw: unknown): ShortSignalCandidate =>
      typeof raw === 'string' ? (JSON.parse(raw) as ShortSignalCandidate) : (raw as ShortSignalCandidate);

    return {
      approved: (appRows as Array<{ payload_json: unknown }>).map((r) => parseSig(r.payload_json)),
      rejected: (rejRows as Array<{ payload_json: unknown }>).map((r) => parseSig(r.payload_json)),
      agentDecisions: (decRows as Array<Record<string, unknown>>).map((r) => ({
        signalId: String(r.signal_id),
        agentKey: r.agent_key as PersistedAgentDecision['agentKey'],
        agentName: String(r.agent_name),
        score: Number(r.score),
        verdict: r.verdict as PersistedAgentDecision['verdict'],
        rationale: String(r.rationale),
        metrics: typeof r.metrics_json === 'string' ? JSON.parse(r.metrics_json) : (r.metrics_json as Record<string, string | number | boolean> | undefined),
        createdAtMs: Number(r.created_at_ms),
      })),
    };
  }

  async saveBacktestRun(run: BacktestRunResult): Promise<void> {
    await this.pool.execute(
      `INSERT INTO backtest_runs
       (run_name, exchange_code, symbol, timeframe, start_time_ms, end_time_ms, min_score_threshold, max_leverage, min_rr, total_trades, win_rate, profit_factor, max_drawdown_pct, net_return_pct, status, metrics_json, external_run_id, strategy_version, dataset_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        `${run.strategyVersion} ${run.config.symbol}`,
        run.config.exchange,
        run.config.symbol,
        run.config.timeframe,
        run.equityCurve[0]?.timestampMs ?? run.createdAtMs,
        run.equityCurve[run.equityCurve.length - 1]?.timestampMs ?? run.createdAtMs,
        run.config.minScore,
        run.config.maxLeverage,
        run.config.minRiskReward,
        run.metrics.totalTrades,
        run.metrics.winRatePct,
        run.metrics.profitFactor,
        run.metrics.maxDrawdownPct,
        run.config.initialCapitalUsd > 0 ? Number(((run.metrics.netProfitUsd / run.config.initialCapitalUsd) * 100).toFixed(2)) : 0,
        run.status === 'COMPLETED' ? 'COMPLETED' : 'FAILED',
        JSON.stringify(run),
        run.runId,
        run.strategyVersion,
        run.datasetSource,
      ]
    );

    await this.pool.execute(
      `INSERT INTO performance_metrics
       (run_id, strategy_version, dataset_source, total_trades, winning_trades, losing_trades, breakeven_trades, win_rate_pct, net_profit_usd, gross_profit_usd, gross_loss_usd, profit_factor, expectancy_r, max_drawdown_pct, sharpe_ratio, sortino_ratio, metrics_json, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE metrics_json = VALUES(metrics_json)`,
      [
        run.runId,
        run.strategyVersion,
        run.datasetSource,
        run.metrics.totalTrades,
        run.metrics.winningTrades,
        run.metrics.losingTrades,
        run.metrics.breakevenTrades,
        run.metrics.winRatePct,
        run.metrics.netProfitUsd,
        run.metrics.grossProfitUsd,
        run.metrics.grossLossUsd,
        run.metrics.profitFactor,
        run.metrics.expectancyR,
        run.metrics.maxDrawdownPct,
        run.metrics.sharpeRatio,
        run.metrics.sortinoRatio,
        JSON.stringify(run.metrics),
        run.createdAtMs,
      ]
    );

    for (const trade of run.trades) {
      await this.pool.execute(
        `INSERT IGNORE INTO backtest_trades
         (id, run_id, segment, exchange_code, symbol, entry_time_ms, exit_time_ms, entry_price, exit_price, stop_loss, take_profit_1, take_profit_2, take_profit_3, exit_reason, leverage, signal_score, gross_pnl_usd, fees_usd, slippage_usd, funding_usd, net_pnl_usd, r_multiple, mae_pct, mfe_pct, holding_minutes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          trade.id,
          trade.runId,
          trade.segment,
          trade.exchange,
          trade.symbol,
          trade.entryTimeMs,
          trade.exitTimeMs,
          trade.entryPrice,
          trade.exitPrice,
          trade.stopLoss,
          trade.takeProfit1,
          trade.takeProfit2,
          trade.takeProfit3,
          trade.exitReason,
          trade.leverage,
          trade.signalScore,
          trade.grossPnlUsd,
          trade.feesUsd,
          trade.slippageUsd,
          trade.fundingUsd,
          trade.netPnlUsd,
          trade.rMultiple,
          trade.maePct,
          trade.mfePct,
          trade.holdingMinutes,
        ]
      );
    }

    for (const wf of run.walkForward) {
      await this.pool.execute(
        `INSERT INTO walk_forward_results
         (run_id, window_index, segment, start_time_ms, end_time_ms, purged_bars_before, candle_count, metrics_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [run.runId, wf.windowIndex, wf.segment, wf.startTimeMs, wf.endTimeMs, wf.purgedBarsBefore, wf.candleCount, JSON.stringify(wf.metrics)]
      );
    }
  }

  async getBacktestRuns(limit = 20): Promise<BacktestRunResult[]> {
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT metrics_json FROM backtest_runs WHERE external_run_id IS NOT NULL ORDER BY id DESC LIMIT ?`,
      [safeLimit]
    );
    return (rows as Array<{ metrics_json: unknown }>).map((r) =>
      typeof r.metrics_json === 'string' ? (JSON.parse(r.metrics_json) as BacktestRunResult) : (r.metrics_json as BacktestRunResult)
    );
  }

  async getOrCreatePaperAccount(defaultBalanceUsd = 10_000): Promise<PaperAccountState> {
    const [rows] = await this.pool.execute(
      `SELECT id, initial_balance_usd, cash_balance_usd, realized_pnl_usd, unrealized_pnl_usd, equity_usd, total_fees_usd, total_slippage_usd, updated_at_ms
       FROM paper_accounts WHERE id = 'DEFAULT'`
    );
    const list = rows as Array<Record<string, unknown>>;
    if (list.length > 0) {
      const r = list[0];
      return {
        id: String(r.id),
        initialBalanceUsd: Number(r.initial_balance_usd),
        cashBalanceUsd: Number(r.cash_balance_usd),
        realizedPnlUsd: Number(r.realized_pnl_usd),
        unrealizedPnlUsd: Number(r.unrealized_pnl_usd),
        equityUsd: Number(r.equity_usd),
        totalFeesUsd: Number(r.total_fees_usd),
        totalSlippageUsd: Number(r.total_slippage_usd),
        updatedAtMs: Number(r.updated_at_ms),
      };
    }

    const created: PaperAccountState = {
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
    await this.savePaperAccount(created);
    return created;
  }

  async savePaperAccount(account: PaperAccountState): Promise<void> {
    await this.pool.execute(
      `INSERT INTO paper_accounts
       (id, initial_balance_usd, cash_balance_usd, realized_pnl_usd, unrealized_pnl_usd, equity_usd, total_fees_usd, total_slippage_usd, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         initial_balance_usd = VALUES(initial_balance_usd),
         cash_balance_usd = VALUES(cash_balance_usd),
         realized_pnl_usd = VALUES(realized_pnl_usd),
         unrealized_pnl_usd = VALUES(unrealized_pnl_usd),
         equity_usd = VALUES(equity_usd),
         total_fees_usd = VALUES(total_fees_usd),
         total_slippage_usd = VALUES(total_slippage_usd),
         updated_at_ms = VALUES(updated_at_ms)`,
      [
        account.id,
        account.initialBalanceUsd,
        account.cashBalanceUsd,
        account.realizedPnlUsd,
        account.unrealizedPnlUsd,
        account.equityUsd,
        account.totalFeesUsd,
        account.totalSlippageUsd,
        account.updatedAtMs,
      ]
    );
  }

  async getPaperTrades(): Promise<PaperTradeRecord[]> {
    const [rows] = await this.pool.execute(
      `SELECT id, signal_id, strategy_version, exchange_code, symbol, direction, status, entry_time_ms, exit_time_ms, entry_price, mark_price, exit_price, stop_loss, take_profit_1, take_profit_2, take_profit_3, size_usd, leverage, fees_usd, slippage_usd, unrealized_pnl_usd, realized_pnl_usd, predicted_prob_pct, actual_outcome, exit_reason
       FROM paper_trades ORDER BY entry_time_ms DESC LIMIT 200`
    );
    return (rows as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      signalId: String(r.signal_id),
      strategyVersion: String(r.strategy_version),
      exchange: r.exchange_code as ExchangeCode,
      symbol: String(r.symbol),
      direction: 'SHORT',
      status: r.status as PaperTradeRecord['status'],
      entryTimeMs: Number(r.entry_time_ms),
      exitTimeMs: r.exit_time_ms !== null ? Number(r.exit_time_ms) : null,
      entryPrice: Number(r.entry_price),
      markPrice: Number(r.mark_price),
      exitPrice: r.exit_price !== null ? Number(r.exit_price) : null,
      stopLoss: Number(r.stop_loss),
      takeProfit1: Number(r.take_profit_1),
      takeProfit2: Number(r.take_profit_2),
      takeProfit3: Number(r.take_profit_3),
      sizeUsd: Number(r.size_usd),
      leverage: Number(r.leverage),
      feesUsd: Number(r.fees_usd),
      slippageUsd: Number(r.slippage_usd),
      unrealizedPnlUsd: Number(r.unrealized_pnl_usd),
      realizedPnlUsd: Number(r.realized_pnl_usd),
      predictedProbPct: Number(r.predicted_prob_pct),
      actualOutcome: r.actual_outcome as PaperTradeRecord['actualOutcome'],
      exitReason: r.exit_reason !== null ? String(r.exit_reason) : null,
    }));
  }

  async upsertPaperTrade(trade: PaperTradeRecord): Promise<void> {
    await this.pool.execute(
      `INSERT INTO paper_trades
       (id, signal_id, strategy_version, exchange_code, symbol, direction, status, entry_time_ms, exit_time_ms, entry_price, mark_price, exit_price, stop_loss, take_profit_1, take_profit_2, take_profit_3, size_usd, leverage, fees_usd, slippage_usd, unrealized_pnl_usd, realized_pnl_usd, predicted_prob_pct, actual_outcome, exit_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         exit_time_ms = VALUES(exit_time_ms),
         mark_price = VALUES(mark_price),
         exit_price = VALUES(exit_price),
         fees_usd = VALUES(fees_usd),
         slippage_usd = VALUES(slippage_usd),
         unrealized_pnl_usd = VALUES(unrealized_pnl_usd),
         realized_pnl_usd = VALUES(realized_pnl_usd),
         actual_outcome = VALUES(actual_outcome),
         exit_reason = VALUES(exit_reason)`,
      [
        trade.id,
        trade.signalId,
        trade.strategyVersion,
        trade.exchange,
        trade.symbol,
        trade.direction,
        trade.status,
        trade.entryTimeMs,
        trade.exitTimeMs,
        trade.entryPrice,
        trade.markPrice,
        trade.exitPrice,
        trade.stopLoss,
        trade.takeProfit1,
        trade.takeProfit2,
        trade.takeProfit3,
        trade.sizeUsd,
        trade.leverage,
        trade.feesUsd,
        trade.slippageUsd,
        trade.unrealizedPnlUsd,
        trade.realizedPnlUsd,
        trade.predictedProbPct,
        trade.actualOutcome,
        trade.exitReason,
      ]
    );
  }

  async upsertTrackedSignal(signal: TrackedSignalLifecycle): Promise<void> {
    await this.pool.execute(
      `INSERT INTO tracked_signals
       (signal_id, exchange_code, symbol, timeframe, direction, strategy_version, composite_score, entry_price, entry_zone_low, entry_zone_high, stop_loss, take_profit_1, recommended_leverage, allocated_margin_usd, status, ep_hit_at_ms, ep_hit_price, closed_at_ms, exit_price, net_pnl_usd, net_margin_pnl_pct, fees_usd, slippage_usd, funding_usd, paper_trade_id, created_at_ms, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         allocated_margin_usd = VALUES(allocated_margin_usd),
         status = VALUES(status),
         ep_hit_at_ms = VALUES(ep_hit_at_ms),
         ep_hit_price = VALUES(ep_hit_price),
         closed_at_ms = VALUES(closed_at_ms),
         exit_price = VALUES(exit_price),
         net_pnl_usd = VALUES(net_pnl_usd),
         net_margin_pnl_pct = VALUES(net_margin_pnl_pct),
         fees_usd = VALUES(fees_usd),
         slippage_usd = VALUES(slippage_usd),
         funding_usd = VALUES(funding_usd),
         paper_trade_id = VALUES(paper_trade_id),
         updated_at_ms = VALUES(updated_at_ms)`,
      [
        signal.signalId,
        signal.sourceExchange ?? signal.exchange,
        signal.symbol,
        signal.timeframe,
        signal.direction,
        signal.strategyVersion,
        signal.compositeScore,
        signal.entryPrice,
        signal.entryZoneLow,
        signal.entryZoneHigh,
        signal.stopLoss,
        signal.takeProfit1,
        signal.recommendedLeverage,
        signal.allocatedMarginUsd,
        signal.status,
        signal.epHitAtMs,
        signal.epHitPrice,
        signal.closedAtMs,
        signal.exitPrice,
        signal.netPnlUsd,
        signal.netMarginPnlPct,
        signal.feesUsd,
        signal.slippageUsd,
        signal.fundingUsd,
        signal.paperTradeId,
        signal.createdAtMs,
        signal.updatedAtMs,
      ]
    );
  }

  async getTrackedSignals(limit = 200): Promise<TrackedSignalLifecycle[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT signal_id, exchange_code, symbol, timeframe, direction, strategy_version, composite_score, entry_price, entry_zone_low, entry_zone_high, stop_loss, take_profit_1, recommended_leverage, allocated_margin_usd, status, ep_hit_at_ms, ep_hit_price, closed_at_ms, exit_price, net_pnl_usd, net_margin_pnl_pct, fees_usd, slippage_usd, funding_usd, paper_trade_id, created_at_ms, updated_at_ms
       FROM tracked_signals ORDER BY created_at_ms DESC LIMIT ?`,
      [safeLimit]
    );
    return (rows as Array<Record<string, unknown>>).map((r) => ({
      signalId: String(r.signal_id),
      exchange: (r.exchange_code === 'BYBIT_PERP' || r.exchange_code === 'BITGET_FUTURES' || r.exchange_code === 'BINGX_SWAP' ? 'BYBIT_PERP' : 'BINANCE_FUTURES') as ExchangeCode,
      sourceExchange: String(r.exchange_code) as TrackedSignalLifecycle['sourceExchange'],
      symbol: String(r.symbol),
      timeframe: r.timeframe as '15m' | '1h',
      direction: 'SHORT',
      strategyVersion: String(r.strategy_version),
      compositeScore: Number(r.composite_score),
      entryPrice: Number(r.entry_price),
      entryZoneLow: Number(r.entry_zone_low),
      entryZoneHigh: Number(r.entry_zone_high),
      stopLoss: Number(r.stop_loss),
      takeProfit1: Number(r.take_profit_1),
      recommendedLeverage: Number(r.recommended_leverage),
      allocatedMarginUsd: Number(r.allocated_margin_usd),
      status: r.status as TrackedSignalLifecycle['status'],
      epHitAtMs: r.ep_hit_at_ms !== null ? Number(r.ep_hit_at_ms) : null,
      epHitPrice: r.ep_hit_price !== null ? Number(r.ep_hit_price) : null,
      closedAtMs: r.closed_at_ms !== null ? Number(r.closed_at_ms) : null,
      exitPrice: r.exit_price !== null ? Number(r.exit_price) : null,
      netPnlUsd: Number(r.net_pnl_usd),
      netMarginPnlPct: Number(r.net_margin_pnl_pct),
      feesUsd: Number(r.fees_usd),
      slippageUsd: Number(r.slippage_usd),
      fundingUsd: Number(r.funding_usd),
      paperTradeId: r.paper_trade_id !== null ? String(r.paper_trade_id) : null,
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
    }));
  }

  private mapNotificationRow(r: Record<string, unknown>): SignalNotificationRecord {
    const payload =
      typeof r.payload_json === 'string'
        ? (JSON.parse(r.payload_json) as Record<string, unknown>)
        : ((r.payload_json as Record<string, unknown>) ?? {});
    return {
      id: String(r.id),
      dedupKey: String(r.dedup_key),
      eventType: r.event_type as SignalNotificationRecord['eventType'],
      signalId: r.signal_id !== null ? String(r.signal_id) : null,
      symbol: String(r.symbol),
      title: String(r.title),
      message: String(r.message),
      payload,
      inAppDelivered: Boolean(r.in_app_delivered),
      telegramStatus: r.telegram_status as SignalNotificationRecord['telegramStatus'],
      telegramAttempts: Number(r.telegram_attempts),
      telegramMessageId: r.telegram_message_id !== null ? String(r.telegram_message_id) : null,
      telegramLastError: r.telegram_last_error !== null ? String(r.telegram_last_error) : null,
      telegramNextRetryAtMs:
        r.telegram_next_retry_at_ms !== null ? Number(r.telegram_next_retry_at_ms) : null,
      createdAtMs: Number(r.created_at_ms),
      updatedAtMs: Number(r.updated_at_ms),
    };
  }

  async insertNotificationIfAbsent(notification: SignalNotificationRecord): Promise<{
    inserted: boolean;
    record: SignalNotificationRecord;
  }> {
    const [result] = await this.pool.execute(
      `INSERT IGNORE INTO signal_notifications
       (id, dedup_key, event_type, signal_id, symbol, title, message, payload_json, in_app_delivered, telegram_status, telegram_attempts, telegram_message_id, telegram_last_error, telegram_next_retry_at_ms, created_at_ms, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        notification.id,
        notification.dedupKey,
        notification.eventType,
        notification.signalId,
        notification.symbol,
        notification.title,
        notification.message,
        JSON.stringify(notification.payload),
        notification.inAppDelivered ? 1 : 0,
        notification.telegramStatus,
        notification.telegramAttempts,
        notification.telegramMessageId,
        notification.telegramLastError,
        notification.telegramNextRetryAtMs,
        notification.createdAtMs,
        notification.updatedAtMs,
      ]
    );
    const affectedRows = (result as { affectedRows?: number }).affectedRows ?? 0;
    if (affectedRows > 0) {
      return { inserted: true, record: { ...notification } };
    }
    const [rows] = await this.pool.execute(
      `SELECT id, dedup_key, event_type, signal_id, symbol, title, message, payload_json, in_app_delivered, telegram_status, telegram_attempts, telegram_message_id, telegram_last_error, telegram_next_retry_at_ms, created_at_ms, updated_at_ms
       FROM signal_notifications WHERE dedup_key = ? LIMIT 1`,
      [notification.dedupKey]
    );
    const existing = (rows as Array<Record<string, unknown>>)[0];
    return {
      inserted: false,
      record: existing ? this.mapNotificationRow(existing) : { ...notification },
    };
  }

  async updateNotificationDelivery(notification: SignalNotificationRecord): Promise<void> {
    await this.pool.execute(
      `UPDATE signal_notifications
       SET telegram_status = ?, telegram_attempts = ?, telegram_message_id = ?, telegram_last_error = ?, telegram_next_retry_at_ms = ?, updated_at_ms = ?
       WHERE dedup_key = ?`,
      [
        notification.telegramStatus,
        notification.telegramAttempts,
        notification.telegramMessageId,
        notification.telegramLastError,
        notification.telegramNextRetryAtMs,
        notification.updatedAtMs,
        notification.dedupKey,
      ]
    );
  }

  async getNotifications(limit = 100): Promise<SignalNotificationRecord[]> {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT id, dedup_key, event_type, signal_id, symbol, title, message, payload_json, in_app_delivered, telegram_status, telegram_attempts, telegram_message_id, telegram_last_error, telegram_next_retry_at_ms, created_at_ms, updated_at_ms
       FROM signal_notifications ORDER BY created_at_ms DESC LIMIT ?`,
      [safeLimit]
    );
    return (rows as Array<Record<string, unknown>>).map((r) => this.mapNotificationRow(r));
  }

  private mapReportRow(r: Record<string, unknown>): SixHourPerformanceReportRecord {
    return {
      id: String(r.id),
      periodKey: String(r.period_key),
      periodStartMs: Number(r.period_start_ms),
      periodEndMs: Number(r.period_end_ms),
      periodLabelBdt: String(r.period_label_bdt),
      totalSignals: Number(r.total_signals),
      epHitCount: Number(r.ep_hit_count),
      slHitCount: Number(r.sl_hit_count),
      tpHitCount: Number(r.tp_hit_count),
      pendingCount: Number(r.pending_count),
      winRatePct: r.win_rate_pct !== null ? Number(r.win_rate_pct) : null,
      reportText: String(r.report_text),
      telegramStatus: r.telegram_status as SixHourPerformanceReportRecord['telegramStatus'],
      telegramAttempts: Number(r.telegram_attempts),
      telegramLastError: r.telegram_last_error !== null ? String(r.telegram_last_error) : null,
      createdAtMs: Number(r.created_at_ms),
    };
  }

  async insert6HourReportIfAbsent(report: SixHourPerformanceReportRecord): Promise<{
    inserted: boolean;
    record: SixHourPerformanceReportRecord;
  }> {
    const [result] = await this.pool.execute(
      `INSERT IGNORE INTO performance_reports_6h
       (id, period_key, period_start_ms, period_end_ms, period_label_bdt, total_signals, ep_hit_count, sl_hit_count, tp_hit_count, pending_count, win_rate_pct, report_text, telegram_status, telegram_attempts, telegram_last_error, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        report.id,
        report.periodKey,
        report.periodStartMs,
        report.periodEndMs,
        report.periodLabelBdt,
        report.totalSignals,
        report.epHitCount,
        report.slHitCount,
        report.tpHitCount,
        report.pendingCount,
        report.winRatePct,
        report.reportText,
        report.telegramStatus,
        report.telegramAttempts,
        report.telegramLastError,
        report.createdAtMs,
      ]
    );
    const affectedRows = (result as { affectedRows?: number }).affectedRows ?? 0;
    if (affectedRows > 0) {
      return { inserted: true, record: { ...report } };
    }
    const [rows] = await this.pool.execute(
      `SELECT id, period_key, period_start_ms, period_end_ms, period_label_bdt, total_signals, ep_hit_count, sl_hit_count, tp_hit_count, pending_count, win_rate_pct, report_text, telegram_status, telegram_attempts, telegram_last_error, created_at_ms
       FROM performance_reports_6h WHERE period_key = ? LIMIT 1`,
      [report.periodKey]
    );
    const existing = (rows as Array<Record<string, unknown>>)[0];
    return {
      inserted: false,
      record: existing ? this.mapReportRow(existing) : { ...report },
    };
  }

  async update6HourReportDelivery(report: SixHourPerformanceReportRecord): Promise<void> {
    await this.pool.execute(
      `UPDATE performance_reports_6h
       SET telegram_status = ?, telegram_attempts = ?, telegram_last_error = ?
       WHERE period_key = ?`,
      [report.telegramStatus, report.telegramAttempts, report.telegramLastError, report.periodKey]
    );
  }

  async get6HourReports(limit = 60): Promise<SixHourPerformanceReportRecord[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT id, period_key, period_start_ms, period_end_ms, period_label_bdt, total_signals, ep_hit_count, sl_hit_count, tp_hit_count, pending_count, win_rate_pct, report_text, telegram_status, telegram_attempts, telegram_last_error, created_at_ms
       FROM performance_reports_6h ORDER BY period_end_ms DESC LIMIT ?`,
      [safeLimit]
    );
    return (rows as Array<Record<string, unknown>>).map((r) => this.mapReportRow(r));
  }

  async saveScannerUniverse(entries: ScannerUniverseEntry[]): Promise<void> {
    for (const e of entries) {
      await this.pool.execute(
        `INSERT INTO scanner_universe
         (entry_key, exchange_code, symbol, native_symbol, base_asset, quote_asset, contract_type, status, last_price, quote_volume_24h_usd, liquidity_score_usd, volatility_24h_pct, is_new_listing, discovered_at_ms, last_updated_at_ms, last_scanned_at_ms, last_scan_status, last_scan_error, last_score, last_ker, last_hurst, last_regime, abnormal_volume_ratio)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           status = VALUES(status),
           last_price = VALUES(last_price),
           quote_volume_24h_usd = VALUES(quote_volume_24h_usd),
           liquidity_score_usd = VALUES(liquidity_score_usd),
           volatility_24h_pct = VALUES(volatility_24h_pct),
           is_new_listing = VALUES(is_new_listing),
           last_updated_at_ms = VALUES(last_updated_at_ms),
           last_scanned_at_ms = VALUES(last_scanned_at_ms),
           last_scan_status = VALUES(last_scan_status),
           last_scan_error = VALUES(last_scan_error),
           last_score = VALUES(last_score),
           last_ker = VALUES(last_ker),
           last_hurst = VALUES(last_hurst),
           last_regime = VALUES(last_regime),
           abnormal_volume_ratio = VALUES(abnormal_volume_ratio)`,
        [
          e.key,
          e.exchange,
          e.symbol,
          e.nativeSymbol,
          e.baseAsset,
          e.quoteAsset,
          e.contractType,
          e.status,
          e.lastPrice,
          e.quoteVolume24hUsd,
          e.liquidityScoreUsd,
          e.volatility24hPct,
          e.isNewListing ? 1 : 0,
          e.discoveredAtMs,
          e.lastUpdatedAtMs,
          e.lastScannedAtMs,
          e.lastScanStatus,
          e.lastScanError ? e.lastScanError.slice(0, 512) : null,
          e.lastScore,
          e.lastKer,
          e.lastHurst,
          e.lastRegime,
          e.abnormalVolumeRatio,
        ]
      );
    }
    this.counts.scannerUniverse = entries.length;
  }

  async getScannerUniverse(): Promise<ScannerUniverseEntry[]> {
    const [rows] = await this.pool.execute(
      `SELECT entry_key, exchange_code, symbol, native_symbol, base_asset, quote_asset, contract_type, status, last_price, quote_volume_24h_usd, liquidity_score_usd, volatility_24h_pct, is_new_listing, discovered_at_ms, last_updated_at_ms, last_scanned_at_ms, last_scan_status, last_scan_error, last_score, last_ker, last_hurst, last_regime, abnormal_volume_ratio
       FROM scanner_universe ORDER BY quote_volume_24h_usd DESC LIMIT 3000`
    );
    return (rows as Array<Record<string, unknown>>).map((r) => ({
      key: String(r.entry_key),
      exchange: String(r.exchange_code) as ScannerExchangeCode,
      symbol: String(r.symbol),
      nativeSymbol: String(r.native_symbol),
      baseAsset: String(r.base_asset),
      quoteAsset: String(r.quote_asset),
      contractType: 'USDT_PERPETUAL',
      status: String(r.status) as ScannerUniverseEntry['status'],
      lastPrice: Number(r.last_price),
      quoteVolume24hUsd: Number(r.quote_volume_24h_usd),
      liquidityScoreUsd: Number(r.liquidity_score_usd),
      volatility24hPct: Number(r.volatility_24h_pct),
      isNewListing: Boolean(r.is_new_listing),
      discoveredAtMs: Number(r.discovered_at_ms),
      lastUpdatedAtMs: Number(r.last_updated_at_ms),
      lastScannedAtMs: r.last_scanned_at_ms !== null ? Number(r.last_scanned_at_ms) : null,
      lastScanStatus: String(r.last_scan_status) as ScannerUniverseEntry['lastScanStatus'],
      lastScanError: r.last_scan_error !== null ? String(r.last_scan_error) : null,
      lastScore: r.last_score !== null ? Number(r.last_score) : null,
      lastKer: r.last_ker !== null ? Number(r.last_ker) : null,
      lastHurst: r.last_hurst !== null ? Number(r.last_hurst) : null,
      lastRegime: r.last_regime !== null ? String(r.last_regime) : null,
      abnormalVolumeRatio: r.abnormal_volume_ratio !== null ? Number(r.abnormal_volume_ratio) : null,
    }));
  }

  async saveScannerStateSnapshot(snapshot: ScannerStateSnapshot): Promise<void> {
    await this.pool.execute(
      `INSERT INTO scanner_state (id, status, snapshot_json, updated_at_ms)
       VALUES ('PRIMARY', ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         snapshot_json = VALUES(snapshot_json),
         updated_at_ms = VALUES(updated_at_ms)`,
      [snapshot.status, JSON.stringify(snapshot), snapshot.updatedAtMs]
    );
  }

  async getScannerStateSnapshot(): Promise<ScannerStateSnapshot | null> {
    const [rows] = await this.pool.execute(
      `SELECT snapshot_json FROM scanner_state WHERE id = 'PRIMARY' LIMIT 1`
    );
    const list = rows as Array<{ snapshot_json: unknown }>;
    if (!list.length) return null;
    const raw = list[0].snapshot_json;
    return typeof raw === 'string'
      ? (JSON.parse(raw) as ScannerStateSnapshot)
      : (raw as ScannerStateSnapshot);
  }

  async upsertScannerCheckpoint(checkpoint: ScannerCheckpointRecord): Promise<void> {
    await this.pool.execute(
      `INSERT INTO scanner_checkpoints
       (entry_key, exchange_code, symbol, last_scan_time_ms, last_candle_open_time_ms, last_status, last_score, last_error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         last_scan_time_ms = VALUES(last_scan_time_ms),
         last_candle_open_time_ms = VALUES(last_candle_open_time_ms),
         last_status = VALUES(last_status),
         last_score = VALUES(last_score),
         last_error = VALUES(last_error)`,
      [
        checkpoint.key,
        checkpoint.exchange,
        checkpoint.symbol,
        checkpoint.lastScanTimeMs,
        checkpoint.lastCandleOpenTimeMs,
        checkpoint.lastStatus,
        checkpoint.lastScore,
        checkpoint.lastError ? checkpoint.lastError.slice(0, 512) : null,
      ]
    );
    this.counts.scannerCheckpoints += 1;
  }

  async getScannerCheckpoints(limit = 3000): Promise<ScannerCheckpointRecord[]> {
    const safeLimit = Math.max(1, Math.min(3000, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT entry_key, exchange_code, symbol, last_scan_time_ms, last_candle_open_time_ms, last_status, last_score, last_error
       FROM scanner_checkpoints ORDER BY last_scan_time_ms DESC LIMIT ?`,
      [safeLimit]
    );
    return (rows as Array<Record<string, unknown>>).map((r) => ({
      key: String(r.entry_key),
      exchange: String(r.exchange_code) as ScannerExchangeCode,
      symbol: String(r.symbol),
      lastScanTimeMs: Number(r.last_scan_time_ms),
      lastCandleOpenTimeMs: r.last_candle_open_time_ms !== null ? Number(r.last_candle_open_time_ms) : null,
      lastStatus: String(r.last_status) as ScannerCheckpointRecord['lastStatus'],
      lastScore: r.last_score !== null ? Number(r.last_score) : null,
      lastError: r.last_error !== null ? String(r.last_error) : null,
    }));
  }

  async recordScannerError(error: ScannerErrorRecord): Promise<void> {
    await this.pool.execute(
      `INSERT IGNORE INTO scanner_errors (id, exchange_code, symbol, stage, message, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [error.id, error.exchange, error.symbol, error.stage, error.message.slice(0, 512), error.createdAtMs]
    );
    this.counts.scannerErrors += 1;
  }

  async getScannerErrors(limit = 100): Promise<ScannerErrorRecord[]> {
    const safeLimit = Math.max(1, Math.min(300, Math.floor(limit)));
    const [rows] = await this.pool.execute(
      `SELECT id, exchange_code, symbol, stage, message, created_at_ms
       FROM scanner_errors ORDER BY created_at_ms DESC LIMIT ?`,
      [safeLimit]
    );
    return (rows as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      exchange: String(r.exchange_code) as ScannerErrorRecord['exchange'],
      symbol: r.symbol !== null ? String(r.symbol) : null,
      stage: String(r.stage) as ScannerErrorRecord['stage'],
      message: String(r.message),
      createdAtMs: Number(r.created_at_ms),
    }));
  }

  async flush(): Promise<void> {
    // Direct pooled writes have no internal deferred queue
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
