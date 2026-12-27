import type { Pool } from 'mysql2/promise';

export const PHASE79_MIGRATION_STATEMENTS: Array<{ id: string; sql: string }> = [
  {
    id: '002_schema_migrations_table',
    sql: `CREATE TABLE IF NOT EXISTS schema_migrations (
      id VARCHAR(128) NOT NULL,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id)
    ) ENGINE=InnoDB`,
  },
  {
    id: '003_strategy_versions',
    sql: `CREATE TABLE IF NOT EXISTS strategy_versions (
      version VARCHAR(64) NOT NULL,
      name VARCHAR(128) NOT NULL,
      description TEXT NOT NULL,
      min_score TINYINT UNSIGNED NOT NULL DEFAULT 80,
      min_rr DECIMAL(5, 2) NOT NULL DEFAULT 2.00,
      max_leverage TINYINT UNSIGNED NOT NULL DEFAULT 15,
      correlation_group_discount DECIMAL(4, 3) NOT NULL DEFAULT 0.650,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (version)
    ) ENGINE=InnoDB`,
  },
  {
    id: '004_signal_candidates',
    sql: `CREATE TABLE IF NOT EXISTS signal_candidates (
      id VARCHAR(128) NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      timeframe ENUM('15m', '1h') NOT NULL,
      strategy_version VARCHAR(64) NOT NULL,
      composite_score DECIMAL(6, 2) NOT NULL,
      calibrated_confidence_pct DECIMAL(6, 2) NULL,
      entry_price DECIMAL(20, 8) NOT NULL,
      stop_loss DECIMAL(20, 8) NOT NULL,
      take_profit_1 DECIMAL(20, 8) NOT NULL,
      take_profit_2 DECIMAL(20, 8) NOT NULL,
      take_profit_3 DECIMAL(20, 8) NULL,
      risk_reward_ratio DECIMAL(6, 2) NOT NULL,
      recommended_leverage TINYINT UNSIGNED NOT NULL,
      status ENUM('VALIDATED', 'REJECTED', 'STANDBY') NOT NULL,
      payload_json JSON NOT NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (id),
      KEY idx_candidates_symbol_time (exchange_code, symbol, created_at_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '005_agent_decisions',
    sql: `CREATE TABLE IF NOT EXISTS agent_decisions (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      signal_id VARCHAR(128) NOT NULL,
      agent_key VARCHAR(64) NOT NULL,
      agent_name VARCHAR(64) NOT NULL,
      score DECIMAL(6, 2) NOT NULL,
      verdict ENUM('PASS', 'CAUTION', 'REJECT', 'STANDBY') NOT NULL,
      rationale TEXT NOT NULL,
      metrics_json JSON NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (id),
      KEY idx_agent_signal_id (signal_id)
    ) ENGINE=InnoDB`,
  },
  {
    id: '006_approved_signals',
    sql: `CREATE TABLE IF NOT EXISTS approved_signals (
      signal_id VARCHAR(128) NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      timeframe ENUM('15m', '1h') NOT NULL,
      strategy_version VARCHAR(64) NOT NULL,
      composite_score DECIMAL(6, 2) NOT NULL,
      entry_price DECIMAL(20, 8) NOT NULL,
      stop_loss DECIMAL(20, 8) NOT NULL,
      take_profit_1 DECIMAL(20, 8) NOT NULL,
      risk_reward_ratio DECIMAL(6, 2) NOT NULL,
      recommended_leverage TINYINT UNSIGNED NOT NULL,
      expires_at_ms BIGINT UNSIGNED NULL,
      payload_json JSON NOT NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (signal_id),
      KEY idx_approved_lookup (exchange_code, symbol, created_at_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '007_rejected_signals',
    sql: `CREATE TABLE IF NOT EXISTS rejected_signals (
      signal_id VARCHAR(128) NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      timeframe ENUM('15m', '1h') NOT NULL,
      strategy_version VARCHAR(64) NOT NULL,
      composite_score DECIMAL(6, 2) NOT NULL,
      rejection_reasons_json JSON NOT NULL,
      payload_json JSON NOT NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (signal_id),
      KEY idx_rejected_lookup (exchange_code, symbol, created_at_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '008_backtest_trades',
    sql: `CREATE TABLE IF NOT EXISTS backtest_trades (
      id VARCHAR(128) NOT NULL,
      run_id VARCHAR(128) NOT NULL,
      segment ENUM('TRAIN', 'VALIDATION', 'OUT_OF_SAMPLE') NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      entry_time_ms BIGINT UNSIGNED NOT NULL,
      exit_time_ms BIGINT UNSIGNED NOT NULL,
      entry_price DECIMAL(20, 8) NOT NULL,
      exit_price DECIMAL(20, 8) NOT NULL,
      stop_loss DECIMAL(20, 8) NOT NULL,
      take_profit_1 DECIMAL(20, 8) NOT NULL,
      take_profit_2 DECIMAL(20, 8) NOT NULL,
      take_profit_3 DECIMAL(20, 8) NOT NULL,
      exit_reason VARCHAR(32) NOT NULL,
      leverage TINYINT UNSIGNED NOT NULL,
      signal_score DECIMAL(6, 2) NOT NULL,
      gross_pnl_usd DECIMAL(18, 4) NOT NULL,
      fees_usd DECIMAL(18, 4) NOT NULL,
      slippage_usd DECIMAL(18, 4) NOT NULL,
      funding_usd DECIMAL(18, 4) NOT NULL,
      net_pnl_usd DECIMAL(18, 4) NOT NULL,
      r_multiple DECIMAL(8, 3) NOT NULL,
      mae_pct DECIMAL(8, 3) NOT NULL,
      mfe_pct DECIMAL(8, 3) NOT NULL,
      holding_minutes INT UNSIGNED NOT NULL,
      PRIMARY KEY (id),
      KEY idx_bt_trades_run (run_id)
    ) ENGINE=InnoDB`,
  },
  {
    id: '009_performance_metrics',
    sql: `CREATE TABLE IF NOT EXISTS performance_metrics (
      run_id VARCHAR(128) NOT NULL,
      strategy_version VARCHAR(64) NOT NULL,
      dataset_source VARCHAR(64) NOT NULL,
      total_trades INT UNSIGNED NOT NULL,
      winning_trades INT UNSIGNED NOT NULL,
      losing_trades INT UNSIGNED NOT NULL,
      breakeven_trades INT UNSIGNED NOT NULL,
      win_rate_pct DECIMAL(6, 2) NOT NULL,
      net_profit_usd DECIMAL(18, 4) NOT NULL,
      gross_profit_usd DECIMAL(18, 4) NOT NULL,
      gross_loss_usd DECIMAL(18, 4) NOT NULL,
      profit_factor DECIMAL(10, 4) NOT NULL,
      expectancy_r DECIMAL(8, 4) NOT NULL,
      max_drawdown_pct DECIMAL(8, 3) NOT NULL,
      sharpe_ratio DECIMAL(8, 4) NOT NULL,
      sortino_ratio DECIMAL(8, 4) NOT NULL,
      metrics_json JSON NOT NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (run_id)
    ) ENGINE=InnoDB`,
  },
  {
    id: '010_walk_forward_results',
    sql: `CREATE TABLE IF NOT EXISTS walk_forward_results (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      run_id VARCHAR(128) NOT NULL,
      window_index INT UNSIGNED NOT NULL,
      segment ENUM('TRAIN', 'VALIDATION', 'OUT_OF_SAMPLE') NOT NULL,
      start_time_ms BIGINT UNSIGNED NOT NULL,
      end_time_ms BIGINT UNSIGNED NOT NULL,
      purged_bars_before INT UNSIGNED NOT NULL,
      candle_count INT UNSIGNED NOT NULL,
      metrics_json JSON NOT NULL,
      PRIMARY KEY (id),
      KEY idx_wf_run (run_id)
    ) ENGINE=InnoDB`,
  },
  {
    id: '011_paper_accounts',
    sql: `CREATE TABLE IF NOT EXISTS paper_accounts (
      id VARCHAR(64) NOT NULL,
      initial_balance_usd DECIMAL(18, 4) NOT NULL,
      cash_balance_usd DECIMAL(18, 4) NOT NULL,
      realized_pnl_usd DECIMAL(18, 4) NOT NULL,
      unrealized_pnl_usd DECIMAL(18, 4) NOT NULL,
      equity_usd DECIMAL(18, 4) NOT NULL,
      total_fees_usd DECIMAL(18, 4) NOT NULL,
      total_slippage_usd DECIMAL(18, 4) NOT NULL,
      updated_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (id)
    ) ENGINE=InnoDB`,
  },
  {
    id: '012_paper_trades',
    sql: `CREATE TABLE IF NOT EXISTS paper_trades (
      id VARCHAR(128) NOT NULL,
      signal_id VARCHAR(128) NOT NULL,
      strategy_version VARCHAR(64) NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      direction ENUM('SHORT') NOT NULL DEFAULT 'SHORT',
      status ENUM('OPEN', 'CLOSED') NOT NULL,
      entry_time_ms BIGINT UNSIGNED NOT NULL,
      exit_time_ms BIGINT UNSIGNED NULL,
      entry_price DECIMAL(20, 8) NOT NULL,
      mark_price DECIMAL(20, 8) NOT NULL,
      exit_price DECIMAL(20, 8) NULL,
      stop_loss DECIMAL(20, 8) NOT NULL,
      take_profit_1 DECIMAL(20, 8) NOT NULL,
      take_profit_2 DECIMAL(20, 8) NOT NULL,
      take_profit_3 DECIMAL(20, 8) NOT NULL,
      size_usd DECIMAL(18, 4) NOT NULL,
      leverage TINYINT UNSIGNED NOT NULL,
      fees_usd DECIMAL(18, 4) NOT NULL,
      slippage_usd DECIMAL(18, 4) NOT NULL,
      unrealized_pnl_usd DECIMAL(18, 4) NOT NULL,
      realized_pnl_usd DECIMAL(18, 4) NOT NULL,
      predicted_prob_pct DECIMAL(6, 2) NOT NULL,
      actual_outcome ENUM('PENDING', 'WIN', 'LOSS', 'BREAKEVEN') NOT NULL,
      exit_reason VARCHAR(64) NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_paper_signal (signal_id),
      KEY idx_paper_status_sym (status, symbol)
    ) ENGINE=InnoDB`,
  },
  {
    id: '013_tracked_signals',
    sql: `CREATE TABLE IF NOT EXISTS tracked_signals (
      signal_id VARCHAR(128) NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      timeframe ENUM('15m', '1h') NOT NULL,
      direction ENUM('SHORT') NOT NULL DEFAULT 'SHORT',
      strategy_version VARCHAR(64) NOT NULL,
      composite_score DECIMAL(6, 2) NOT NULL,
      entry_price DECIMAL(20, 8) NOT NULL,
      entry_zone_low DECIMAL(20, 8) NOT NULL,
      entry_zone_high DECIMAL(20, 8) NOT NULL,
      stop_loss DECIMAL(20, 8) NOT NULL,
      take_profit_1 DECIMAL(20, 8) NOT NULL,
      recommended_leverage TINYINT UNSIGNED NOT NULL,
      allocated_margin_usd DECIMAL(18, 4) NOT NULL,
      status ENUM('PENDING', 'SL_HIT', 'TP_HIT') NOT NULL DEFAULT 'PENDING',
      ep_hit_at_ms BIGINT UNSIGNED NULL,
      ep_hit_price DECIMAL(20, 8) NULL,
      closed_at_ms BIGINT UNSIGNED NULL,
      exit_price DECIMAL(20, 8) NULL,
      net_pnl_usd DECIMAL(18, 4) NOT NULL DEFAULT 0,
      net_margin_pnl_pct DECIMAL(10, 4) NOT NULL DEFAULT 0,
      fees_usd DECIMAL(18, 4) NOT NULL DEFAULT 0,
      slippage_usd DECIMAL(18, 4) NOT NULL DEFAULT 0,
      funding_usd DECIMAL(18, 4) NOT NULL DEFAULT 0,
      paper_trade_id VARCHAR(128) NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      updated_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (signal_id),
      KEY idx_tracked_status_time (status, created_at_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '014_signal_notifications',
    sql: `CREATE TABLE IF NOT EXISTS signal_notifications (
      id VARCHAR(128) NOT NULL,
      dedup_key VARCHAR(192) NOT NULL,
      event_type ENUM('NEW_SIGNAL', 'EP_HIT', 'SL_HIT', 'TP_HIT', 'REPORT_6H') NOT NULL,
      signal_id VARCHAR(128) NULL,
      symbol VARCHAR(32) NOT NULL,
      title VARCHAR(255) NOT NULL,
      message TEXT NOT NULL,
      payload_json JSON NOT NULL,
      in_app_delivered BOOLEAN NOT NULL DEFAULT TRUE,
      telegram_status ENUM('NOT_CONFIGURED', 'PENDING', 'SENT', 'FAILED') NOT NULL,
      telegram_attempts INT UNSIGNED NOT NULL DEFAULT 0,
      telegram_message_id VARCHAR(128) NULL,
      telegram_last_error VARCHAR(512) NULL,
      telegram_next_retry_at_ms BIGINT UNSIGNED NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      updated_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_notification_dedup (dedup_key),
      KEY idx_notifications_time (created_at_ms),
      KEY idx_notifications_retry (telegram_status, telegram_next_retry_at_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '015_performance_reports_6h',
    sql: `CREATE TABLE IF NOT EXISTS performance_reports_6h (
      id VARCHAR(128) NOT NULL,
      period_key VARCHAR(128) NOT NULL,
      period_start_ms BIGINT UNSIGNED NOT NULL,
      period_end_ms BIGINT UNSIGNED NOT NULL,
      period_label_bdt VARCHAR(160) NOT NULL,
      total_signals INT UNSIGNED NOT NULL,
      ep_hit_count INT UNSIGNED NOT NULL,
      sl_hit_count INT UNSIGNED NOT NULL,
      tp_hit_count INT UNSIGNED NOT NULL,
      pending_count INT UNSIGNED NOT NULL,
      win_rate_pct DECIMAL(6, 2) NULL,
      report_text TEXT NOT NULL,
      telegram_status ENUM('NOT_CONFIGURED', 'PENDING', 'SENT', 'FAILED') NOT NULL,
      telegram_attempts INT UNSIGNED NOT NULL DEFAULT 0,
      telegram_last_error VARCHAR(512) NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_report_period (period_key),
      KEY idx_reports_period_end (period_end_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '016_scanner_universe',
    sql: `CREATE TABLE IF NOT EXISTS scanner_universe (
      entry_key VARCHAR(128) NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      native_symbol VARCHAR(48) NOT NULL,
      base_asset VARCHAR(24) NOT NULL,
      quote_asset VARCHAR(16) NOT NULL,
      contract_type VARCHAR(24) NOT NULL DEFAULT 'USDT_PERPETUAL',
      status ENUM('TRADING', 'DELISTED', 'SUSPENDED') NOT NULL DEFAULT 'TRADING',
      last_price DECIMAL(24, 10) NOT NULL DEFAULT 0,
      quote_volume_24h_usd DECIMAL(24, 4) NOT NULL DEFAULT 0,
      liquidity_score_usd DECIMAL(24, 4) NOT NULL DEFAULT 0,
      volatility_24h_pct DECIMAL(12, 4) NOT NULL DEFAULT 0,
      is_new_listing BOOLEAN NOT NULL DEFAULT FALSE,
      discovered_at_ms BIGINT UNSIGNED NOT NULL,
      last_updated_at_ms BIGINT UNSIGNED NOT NULL,
      last_scanned_at_ms BIGINT UNSIGNED NULL,
      last_scan_status ENUM('PENDING', 'SCANNED', 'QUALIFIED', 'VALIDATED', 'FAILED', 'SKIPPED') NOT NULL DEFAULT 'PENDING',
      last_scan_error VARCHAR(512) NULL,
      last_score DECIMAL(6, 2) NULL,
      last_ker DECIMAL(8, 4) NULL,
      last_hurst DECIMAL(8, 4) NULL,
      last_regime VARCHAR(48) NULL,
      abnormal_volume_ratio DECIMAL(10, 4) NULL,
      PRIMARY KEY (entry_key),
      KEY idx_scanner_exchange_status (exchange_code, status),
      KEY idx_scanner_volume (quote_volume_24h_usd)
    ) ENGINE=InnoDB`,
  },
  {
    id: '017_scanner_state',
    sql: `CREATE TABLE IF NOT EXISTS scanner_state (
      id VARCHAR(32) NOT NULL,
      status VARCHAR(24) NOT NULL,
      snapshot_json LONGTEXT NOT NULL,
      updated_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (id)
    ) ENGINE=InnoDB`,
  },
  {
    id: '018_scanner_checkpoints',
    sql: `CREATE TABLE IF NOT EXISTS scanner_checkpoints (
      entry_key VARCHAR(128) NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      last_scan_time_ms BIGINT UNSIGNED NOT NULL,
      last_candle_open_time_ms BIGINT UNSIGNED NULL,
      last_status ENUM('SCANNED', 'QUALIFIED', 'VALIDATED', 'FAILED', 'SKIPPED') NOT NULL,
      last_score DECIMAL(6, 2) NULL,
      last_error VARCHAR(512) NULL,
      PRIMARY KEY (entry_key),
      KEY idx_checkpoint_time (last_scan_time_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '019_scanner_errors',
    sql: `CREATE TABLE IF NOT EXISTS scanner_errors (
      id VARCHAR(128) NOT NULL,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NULL,
      stage VARCHAR(24) NOT NULL,
      message VARCHAR(512) NOT NULL,
      created_at_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (id),
      KEY idx_scanner_errors_time (created_at_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '020_normalized_trades',
    sql: `CREATE TABLE IF NOT EXISTS normalized_trades (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      exchange_trade_id VARCHAR(128) NOT NULL,
      price DECIMAL(24, 10) NOT NULL,
      quantity DECIMAL(24, 10) NOT NULL,
      quote_volume DECIMAL(24, 6) NOT NULL,
      aggressor_side ENUM('BUY', 'SELL') NOT NULL,
      is_large_trade BOOLEAN NOT NULL DEFAULT FALSE,
      event_time_ms BIGINT UNSIGNED NOT NULL,
      received_time_ms BIGINT UNSIGNED NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uq_norm_trade (exchange_code, symbol, exchange_trade_id),
      KEY idx_norm_trades_pair_time (exchange_code, symbol, event_time_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '021_footprint_candles',
    sql: `CREATE TABLE IF NOT EXISTS footprint_candles (
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      timeframe VARCHAR(8) NOT NULL,
      open_time_ms BIGINT UNSIGNED NOT NULL,
      close_time_ms BIGINT UNSIGNED NOT NULL,
      open_price DECIMAL(24, 10) NOT NULL,
      high_price DECIMAL(24, 10) NOT NULL,
      low_price DECIMAL(24, 10) NOT NULL,
      close_price DECIMAL(24, 10) NOT NULL,
      total_volume DECIMAL(24, 8) NOT NULL,
      buy_volume DECIMAL(24, 8) NOT NULL,
      sell_volume DECIMAL(24, 8) NOT NULL,
      delta DECIMAL(24, 8) NOT NULL,
      cvd DECIMAL(24, 8) NOT NULL,
      poc_price DECIMAL(24, 10) NOT NULL,
      vah_price DECIMAL(24, 10) NOT NULL,
      val_price DECIMAL(24, 10) NOT NULL,
      clusters_json LONGTEXT NOT NULL,
      imbalances_json LONGTEXT NOT NULL,
      PRIMARY KEY (exchange_code, symbol, timeframe, open_time_ms),
      KEY idx_fp_lookup (exchange_code, symbol, timeframe, open_time_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '022_orderbook_snapshots',
    sql: `CREATE TABLE IF NOT EXISTS orderbook_snapshots (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      exchange_code VARCHAR(32) NOT NULL,
      symbol VARCHAR(32) NOT NULL,
      snapshot_time_ms BIGINT UNSIGNED NOT NULL,
      best_bid DECIMAL(24, 10) NOT NULL,
      best_ask DECIMAL(24, 10) NOT NULL,
      spread_bps DECIMAL(12, 4) NOT NULL DEFAULT 0,
      order_book_imbalance DECIMAL(8, 5) NOT NULL DEFAULT 0,
      bid_depth_notional_usd DECIMAL(24, 4) NOT NULL DEFAULT 0,
      ask_depth_notional_usd DECIMAL(24, 4) NOT NULL DEFAULT 0,
      bids_json LONGTEXT NOT NULL,
      asks_json LONGTEXT NOT NULL,
      PRIMARY KEY (id),
      KEY idx_ob_pair_time (exchange_code, symbol, snapshot_time_ms)
    ) ENGINE=InnoDB`,
  },
  {
    id: '023_system_monitoring_logs',
    sql: `CREATE TABLE IF NOT EXISTS system_monitoring_logs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      module_key VARCHAR(64) NOT NULL,
      severity ENUM('INFO', 'WARN', 'ERROR') NOT NULL,
      message VARCHAR(512) NOT NULL,
      meta_json JSON NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_sys_logs_time (created_at)
    ) ENGINE=InnoDB`,
  },
  {
    id: '024_backtest_runs',
    sql: `CREATE TABLE IF NOT EXISTS backtest_runs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      external_run_id VARCHAR(128) NULL,
      strategy_version VARCHAR(64) NULL,
      dataset_source VARCHAR(64) NULL,
      exchange_code VARCHAR(32) NOT NULL DEFAULT 'BINANCE_FUTURES',
      symbol VARCHAR(32) NOT NULL DEFAULT 'BTCUSDT',
      timeframe VARCHAR(8) NOT NULL DEFAULT '15m',
      metrics_json LONGTEXT NULL,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_bt_ext_run_id (external_run_id)
    ) ENGINE=InnoDB`,
  },
];

const EXCHANGE_CODE_TABLES = [
  'signal_candidates',
  'approved_signals',
  'rejected_signals',
  'backtest_trades',
  'paper_trades',
  'tracked_signals',
  'normalized_trades',
  'footprint_candles',
  'orderbook_snapshots',
  'backtest_runs',
];

export async function runMySqlMigrations(pool: Pool, databaseName: string): Promise<void> {
  // Execute idempotent DDL tables
  for (const stmt of PHASE79_MIGRATION_STATEMENTS) {
    await pool.execute(stmt.sql);
    await pool.execute(
      `INSERT IGNORE INTO schema_migrations (id) VALUES (?)`,
      [stmt.id]
    );
  }

  // Idempotently widen legacy 2-exchange ENUM columns to VARCHAR(32) for all 6 exchanges
  const [exCols] = await pool.execute(
    `SELECT TABLE_NAME, DATA_TYPE FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND COLUMN_NAME = 'exchange_code'`,
    [databaseName]
  );
  for (const row of exCols as Array<{ TABLE_NAME: string; DATA_TYPE: string }>) {
    if (EXCHANGE_CODE_TABLES.includes(row.TABLE_NAME) && row.DATA_TYPE.toLowerCase() === 'enum') {
      await pool.execute(`ALTER TABLE \`${row.TABLE_NAME}\` MODIFY COLUMN exchange_code VARCHAR(32) NOT NULL`);
    }
  }

  // Non-destructive additive column check on pre-existing orderbook_snapshots table
  const [obCols] = await pool.execute(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'orderbook_snapshots'`,
    [databaseName]
  );
  const existingOb = new Set((obCols as Array<{ COLUMN_NAME: string }>).map((r) => r.COLUMN_NAME));
  const additiveObCols: Array<{ col: string; ddl: string }> = [
    { col: 'spread_bps', ddl: `ALTER TABLE orderbook_snapshots ADD COLUMN spread_bps DECIMAL(12, 4) NOT NULL DEFAULT 0` },
    { col: 'order_book_imbalance', ddl: `ALTER TABLE orderbook_snapshots ADD COLUMN order_book_imbalance DECIMAL(8, 5) NOT NULL DEFAULT 0` },
    { col: 'bid_depth_notional_usd', ddl: `ALTER TABLE orderbook_snapshots ADD COLUMN bid_depth_notional_usd DECIMAL(24, 4) NOT NULL DEFAULT 0` },
    { col: 'ask_depth_notional_usd', ddl: `ALTER TABLE orderbook_snapshots ADD COLUMN ask_depth_notional_usd DECIMAL(24, 4) NOT NULL DEFAULT 0` },
  ];
  for (const item of additiveObCols) {
    if (!existingOb.has(item.col)) {
      await pool.execute(item.ddl);
    }
  }

  // Non-destructive additive column check on pre-existing backtest_runs table
  const [cols] = await pool.execute(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'backtest_runs'`,
    [databaseName]
  );
  const existing = new Set((cols as Array<{ COLUMN_NAME: string }>).map((r) => r.COLUMN_NAME));
  const additiveCols: Array<{ col: string; ddl: string }> = [
    { col: 'external_run_id', ddl: `ALTER TABLE backtest_runs ADD COLUMN external_run_id VARCHAR(128) NULL` },
    { col: 'strategy_version', ddl: `ALTER TABLE backtest_runs ADD COLUMN strategy_version VARCHAR(64) NULL` },
    { col: 'dataset_source', ddl: `ALTER TABLE backtest_runs ADD COLUMN dataset_source VARCHAR(64) NULL` },
  ];
  for (const item of additiveCols) {
    if (!existing.has(item.col)) {
      await pool.execute(item.ddl);
    }
  }
}
