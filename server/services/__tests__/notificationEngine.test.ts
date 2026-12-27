import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { LocalDevStorageAdapter } from '../../db/localDevAdapter.ts';
import { buildDemoShortSignal } from '../../../src/engine/demoFixtures.ts';
import { DEFAULT_PAPER_BALANCE_USD, openPaperTrade } from '../../../src/engine/paperTradingEngine.ts';
import type { ShortSignalCandidate } from '../../../src/types/trading.ts';
import {
  MARGIN_SL_LOSS_THRESHOLD_PCT,
  MARGIN_TP_PROFIT_THRESHOLD_PCT,
  NotificationLifecycleService,
  compute6HourReportMetrics,
  computeShortMarginPnl,
  formatBangladeshTime,
  getCompleted6HourWindow,
} from '../notificationEngine.ts';

function makeValidatedSignal(overrides?: Partial<ShortSignalCandidate>): ShortSignalCandidate {
  const base = buildDemoShortSignal('BTCUSDT');
  return {
    ...base,
    id: 'SIG-TEST-001',
    symbol: 'BTCUSDT',
    exchange: 'BINANCE_FUTURES',
    direction: 'SHORT',
    status: 'VALIDATED',
    timeframe: '15m',
    compositeScore: 88,
    calibratedConfidencePct: 84,
    entryPrice: 100_000,
    entryZone: { low: 99_900, high: 100_150 },
    stopLoss: 101_000,
    takeProfit1: 98_500,
    takeProfit2: 97_200,
    recommendedLeverage: 10,
    createdAtMs: Date.UTC(2026, 11, 26, 1, 15, 0), // 07:15:00 BDT (UTC+6) -> 06-12 BDT window
    ...overrides,
  };
}

function createMemoryPersistence() {
  return new LocalDevStorageAdapter({
    databaseName: 'asraful_deltariver_test',
    mysqlConfigured: false,
    fallbackReason: 'Unit test adapter',
    persistToDisk: false,
  });
}

describe('Notification & 6-Hour Performance Reporting System', () => {
  it('1. sends instant notification for new valid SHORT signal with BDT timestamp and required fields', async () => {
    const persistence = createMemoryPersistence();
    const sentMessages: string[] = [];
    const service = new NotificationLifecycleService({
      persistence,
      isTelegramConfigured: () => true,
      telegramSender: async (text) => {
        sentMessages.push(text);
        return { ok: true, messageId: `tg-${sentMessages.length}` };
      },
    });

    const sig = makeValidatedSignal();
    const res = await service.registerValidatedSignal(sig, { nowMs: sig.createdAtMs });

    expect(res.tracked).not.toBeNull();
    expect(res.notification).not.toBeNull();
    expect(sentMessages).toHaveLength(1);
    const msg = sentMessages[0];
    expect(msg).toContain('SIG-TEST-001');
    expect(msg).toContain('BTCUSDT');
    expect(msg).toContain('SHORT');
    expect(msg).toContain('100000');
    expect(msg).toContain('99900 - 100150');
    expect(msg).toContain('101000');
    expect(msg).toContain('98500');
    expect(msg).toContain('15m');
    expect(msg).toContain('84% (88/100)');
    expect(msg).toContain('2026-12-26 07:15:00 BDT (UTC+6)');

    // Duplicate registration of same Signal ID must NOT emit duplicate notification
    const dup = await service.registerValidatedSignal(sig, { nowMs: sig.createdAtMs + 5000 });
    expect(dup.notification).toBeNull();
    expect(sentMessages).toHaveLength(1);
  });

  it('2. sends EP HIT notification once when price enters Entry Zone and keeps trade active without changing SL/TP', async () => {
    const persistence = createMemoryPersistence();
    const sentMessages: string[] = [];
    const service = new NotificationLifecycleService({
      persistence,
      isTelegramConfigured: () => true,
      telegramSender: async (text) => {
        sentMessages.push(text);
        return { ok: true, messageId: `tg-${sentMessages.length}` };
      },
    });

    const sig = makeValidatedSignal();
    await service.registerValidatedSignal(sig, { nowMs: sig.createdAtMs });

    // Price enters zone [99900, 100150]
    const tick1 = await service.processMarketTick(
      { 'BINANCE_FUTURES:BTCUSDT': 100_020 },
      { 'BINANCE_FUTURES:BTCUSDT': { high: 100_040, low: 99_980 } },
      sig.createdAtMs + 60_000
    );
    expect(tick1.epHits).toHaveLength(1);
    expect(tick1.slHits).toHaveLength(0);
    expect(tick1.tpHits).toHaveLength(0);
    expect(tick1.epHits[0].message).toContain('EP HIT');
    expect(tick1.epHits[0].message).toContain('100020');
    expect(tick1.epHits[0].message).toContain('SIG-TEST-001');

    // Trade must remain PENDING with untouched SL and TP
    const [trackedAfterEp] = await persistence.getTrackedSignals();
    expect(trackedAfterEp.status).toBe('PENDING');
    expect(trackedAfterEp.stopLoss).toBe(101_000);
    expect(trackedAfterEp.takeProfit1).toBe(98_500);
    expect(trackedAfterEp.epHitPrice).toBe(100_020);

    // Price leaves and re-enters zone -> NO second EP HIT notification
    const tick2 = await service.processMarketTick(
      { 'BINANCE_FUTURES:BTCUSDT': 100_250 },
      undefined,
      sig.createdAtMs + 120_000
    );
    const tick3 = await service.processMarketTick(
      { 'BINANCE_FUTURES:BTCUSDT': 99_990 },
      undefined,
      sig.createdAtMs + 180_000
    );
    expect(tick2.epHits).toHaveLength(0);
    expect(tick3.epHits).toHaveLength(0);
    expect(sentMessages).toHaveLength(2); // NEW_SIGNAL + single EP_HIT
  });

  it('3. triggers SL HIT once at -6% net allocated margin loss including fees/funding and closes linked paper trade', async () => {
    const persistence = createMemoryPersistence();
    const sentMessages: string[] = [];
    const service = new NotificationLifecycleService({
      persistence,
      defaultAllocatedMarginUsd: 1000,
      isTelegramConfigured: () => true,
      telegramSender: async (text) => {
        sentMessages.push(text);
        return { ok: true, messageId: `tg-${sentMessages.length}` };
      },
    });

    const sig = makeValidatedSignal();
    await service.registerValidatedSignal(sig, { nowMs: sig.createdAtMs });

    const acct = await persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD);
    const opened = openPaperTrade(acct, [], sig, { nowMs: sig.createdAtMs });
    await persistence.upsertPaperTrade(opened.trade);
    await persistence.savePaperAccount(opened.account);
    await service.linkPaperTrade(opened.trade);

    // Verify exact fee/slippage inclusion: with 10x leverage on 1000 margin, +0.50% adverse price move
    // creates ~-5% gross plus ~1.2% fees+slippage => <= -6.0% net margin loss
    const check = computeShortMarginPnl({
      entryPrice: 100_000,
      marketPrice: 100_520,
      leverage: 10,
      allocatedMarginUsd: 1000,
      holdingDurationMs: 60 * 60 * 1000,
    });
    expect(check.netMarginPnlPct).toBeLessThanOrEqual(MARGIN_SL_LOSS_THRESHOLD_PCT);

    const tick = await service.processMarketTick(
      { 'BINANCE_FUTURES:BTCUSDT': 100_520 },
      { 'BINANCE_FUTURES:BTCUSDT': { high: 100_520, low: 100_050 } },
      sig.createdAtMs + 60 * 60 * 1000
    );
    expect(tick.slHits).toHaveLength(1);
    expect(tick.slHits[0].message).toContain('SL HIT / CLOSED');
    expect(tick.slHits[0].message).toContain('SIG-TEST-001');
    expect(tick.slHits[0].message).toContain('100520');

    const [tracked] = await persistence.getTrackedSignals();
    expect(tracked.status).toBe('SL_HIT');
    expect(tracked.netMarginPnlPct).toBeLessThanOrEqual(-6);

    const paperTrades = await persistence.getPaperTrades();
    expect(paperTrades[0].status).toBe('CLOSED');
    expect(paperTrades[0].exitReason).toBe('SL_HIT_-6PCT_MARGIN');

    // Subsequent adverse ticks must NOT duplicate SL HIT
    const tickDup = await service.processMarketTick(
      { 'BINANCE_FUTURES:BTCUSDT': 101_200 },
      undefined,
      sig.createdAtMs + 120 * 60 * 1000
    );
    expect(tickDup.slHits).toHaveLength(0);
  });

  it('4. triggers TP HIT once at +12% net allocated margin profit including fees/funding and closes linked paper trade', async () => {
    const persistence = createMemoryPersistence();
    const service = new NotificationLifecycleService({
      persistence,
      defaultAllocatedMarginUsd: 1000,
      isTelegramConfigured: () => false,
    });

    const sig = makeValidatedSignal({ id: 'SIG-TP-001' });
    await service.registerValidatedSignal(sig, { nowMs: sig.createdAtMs });

    const acct = await persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD);
    const opened = openPaperTrade(acct, [], sig, { nowMs: sig.createdAtMs });
    await persistence.upsertPaperTrade(opened.trade);
    await persistence.savePaperAccount(opened.account);
    await service.linkPaperTrade(opened.trade);

    // First enter EP zone
    await service.processMarketTick(
      { 'BINANCE_FUTURES:BTCUSDT': 100_000 },
      undefined,
      sig.createdAtMs + 60_000
    );

    // With 10x leverage on SHORT, price falling to 98,650 gives +13.5% gross - ~1.2% costs >= +12.0% net
    const evalTp = computeShortMarginPnl({
      entryPrice: 100_000,
      marketPrice: 98_650,
      leverage: 10,
      allocatedMarginUsd: 1000,
      holdingDurationMs: 30 * 60 * 1000,
    });
    expect(evalTp.netMarginPnlPct).toBeGreaterThanOrEqual(MARGIN_TP_PROFIT_THRESHOLD_PCT);

    const tpTick = await service.processMarketTick(
      { 'BINANCE_FUTURES:BTCUSDT': 98_650 },
      { 'BINANCE_FUTURES:BTCUSDT': { high: 99_500, low: 98_650 } },
      sig.createdAtMs + 30 * 60 * 1000
    );
    expect(tpTick.tpHits).toHaveLength(1);
    expect(tpTick.tpHits[0].message).toContain('TP HIT / CLOSED');
    expect(tpTick.tpHits[0].message).toContain('SIG-TP-001');
    expect(tpTick.tpHits[0].message).toContain('+12.');

    const [tracked] = await persistence.getTrackedSignals();
    expect(tracked.status).toBe('TP_HIT');

    const paperTrades = await persistence.getPaperTrades();
    expect(paperTrades[0].status).toBe('CLOSED');
    expect(paperTrades[0].exitReason).toBe('TP_HIT_+12PCT_MARGIN');

    // Repeat TP tick must not send duplicate notification
    const tpDup = await service.processMarketTick(
      { 'BINANCE_FUTURES:BTCUSDT': 98_000 },
      undefined,
      sig.createdAtMs + 35 * 60 * 1000
    );
    expect(tpDup.tpHits).toHaveLength(0);
  });

  it('5, 6, 7, 8. enforces fixed Asia/Dhaka 6-hour windowing, exact report metrics, W/R (including N/A), EP HIT pending rule, and dedup', async () => {
    // At 12:05 BDT (06:05 UTC), completed window must be 06:00 - 12:00 BDT (00:00 - 06:00 UTC)
    const nowAt1205Bdt = Date.UTC(2026, 11, 26, 6, 5, 0);
    const completed = getCompleted6HourWindow(nowAt1205Bdt);
    expect(completed.periodStartMs).toBe(Date.UTC(2026, 11, 26, 0, 0, 0));
    expect(completed.periodEndMs).toBe(Date.UTC(2026, 11, 26, 6, 0, 0));
    expect(completed.periodLabelBdt).toBe('2026-12-26 06:00 BDT - 2026-12-26 12:00 BDT');
    expect(formatBangladeshTime(completed.periodStartMs)).toContain('06:00:00 BDT (UTC+6)');

    const persistence = createMemoryPersistence();
    const sentMessages: string[] = [];
    const service = new NotificationLifecycleService({
      persistence,
      isTelegramConfigured: () => true,
      telegramSender: async (text) => {
        sentMessages.push(text);
        return { ok: true, messageId: `tg-${sentMessages.length}` };
      },
    });

    // Empty window -> Win Rate must be N/A
    const emptyMetrics = compute6HourReportMetrics([], completed.periodStartMs, completed.periodEndMs);
    expect(emptyMetrics.winRatePct).toBeNull();

    // Signal 1: created in window, EP HIT, closes TP HIT in window
    const s1 = makeValidatedSignal({ id: 'S1', createdAtMs: Date.UTC(2026, 11, 26, 0, 30, 0) });
    // Signal 2: created in window, EP HIT, closes SL HIT in window
    const s2 = makeValidatedSignal({ id: 'S2', symbol: 'ETHUSDT', createdAtMs: Date.UTC(2026, 11, 26, 1, 0, 0) });
    // Signal 3: created in window, EP HIT ONLY -> must remain Pending
    const s3 = makeValidatedSignal({ id: 'S3', symbol: 'SOLUSDT', createdAtMs: Date.UTC(2026, 11, 26, 2, 0, 0) });
    // Signal 4: created in window, TP HIT in window (2 TP vs 1 SL => 66.67%)
    const s4 = makeValidatedSignal({ id: 'S4', symbol: 'BNBUSDT', createdAtMs: Date.UTC(2026, 11, 26, 3, 0, 0) });

    for (const s of [s1, s2, s3, s4]) {
      await service.registerValidatedSignal(s, { nowMs: s.createdAtMs });
    }

    // S1 EP HIT + TP HIT
    await service.processMarketTick({ 'BINANCE_FUTURES:BTCUSDT': 100_000 }, undefined, Date.UTC(2026, 11, 26, 0, 45, 0));
    await service.processMarketTick({ 'BINANCE_FUTURES:BTCUSDT': 98_600 }, undefined, Date.UTC(2026, 11, 26, 1, 15, 0));

    // S2 EP HIT + SL HIT
    await service.processMarketTick({ 'BINANCE_FUTURES:ETHUSDT': 100_000 }, undefined, Date.UTC(2026, 11, 26, 1, 10, 0));
    await service.processMarketTick({ 'BINANCE_FUTURES:ETHUSDT': 100_550 }, undefined, Date.UTC(2026, 11, 26, 1, 40, 0));

    // S3 EP HIT only (remains PENDING!)
    await service.processMarketTick({ 'BINANCE_FUTURES:SOLUSDT': 100_000 }, undefined, Date.UTC(2026, 11, 26, 2, 15, 0));

    // S4 TP HIT
    await service.processMarketTick({ 'BINANCE_FUTURES:BNBUSDT': 98_600 }, undefined, Date.UTC(2026, 11, 26, 3, 20, 0));

    const firstCheck = await service.checkAndSendScheduledReports(nowAt1205Bdt);
    expect(firstCheck.created).toBe(true);
    expect(firstCheck.report.totalSignals).toBe(4);
    expect(firstCheck.report.epHitCount).toBe(3); // S1, S2, S3
    expect(firstCheck.report.slHitCount).toBe(1); // S2
    expect(firstCheck.report.tpHitCount).toBe(2); // S1, S4
    expect(firstCheck.report.pendingCount).toBe(1); // S3 (EP HIT remains Pending!)
    expect(firstCheck.report.winRatePct).toBe(66.67);

    expect(firstCheck.report.reportText).toContain('ASRAFUL DELTARIVER');
    expect(firstCheck.report.reportText).toContain('6-HOUR PERFORMANCE REPORT');
    expect(firstCheck.report.reportText).toContain('Total Signals: 4');
    expect(firstCheck.report.reportText).toContain('SL HIT: 1');
    expect(firstCheck.report.reportText).toContain('EP HIT: 3');
    expect(firstCheck.report.reportText).toContain('TP HIT: 2');
    expect(firstCheck.report.reportText).toContain('Pending: 1');
    expect(firstCheck.report.reportText).toContain('Win Rate: 66.67%');

    // Running scheduler again in the same 6H period must NOT create a duplicate report or notification
    const dupCheck = await service.checkAndSendScheduledReports(nowAt1205Bdt + 10 * 60 * 1000);
    expect(dupCheck.created).toBe(false);
    const allReports = await persistence.get6HourReports();
    expect(allReports).toHaveLength(1);
    const reportNotifications = (await persistence.getNotifications()).filter(
      (n) => n.eventType === 'REPORT_6H'
    );
    expect(reportNotifications).toHaveLength(1);
  });

  it('9. recovers persisted lifecycle and notifications cleanly across server restarts with zero duplicates', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deltariver-restart-'));
    try {
      // Session 1 before restart
      const db1 = new LocalDevStorageAdapter({
        databaseName: 'asraful_deltariver_restart',
        mysqlConfigured: false,
        fallbackReason: 'Restart test',
        persistToDisk: true,
        storageDir: tempDir,
      });
      const svc1 = new NotificationLifecycleService({
        persistence: db1,
        isTelegramConfigured: () => true,
        telegramSender: async () => ({ ok: true, messageId: 'tg-boot1' }),
      });

      const sig = makeValidatedSignal({ id: 'SIG-RESTART-1' });
      await svc1.registerValidatedSignal(sig, { nowMs: sig.createdAtMs });
      await svc1.processMarketTick(
        { 'BINANCE_FUTURES:BTCUSDT': 100_010 },
        undefined,
        sig.createdAtMs + 60_000
      );

      // Session 2 after simulated server restart reading same storage directory
      const sentAfterRestart: string[] = [];
      const db2 = new LocalDevStorageAdapter({
        databaseName: 'asraful_deltariver_restart',
        mysqlConfigured: false,
        fallbackReason: 'Restart test',
        persistToDisk: true,
        storageDir: tempDir,
      });
      const svc2 = new NotificationLifecycleService({
        persistence: db2,
        isTelegramConfigured: () => true,
        telegramSender: async (txt) => {
          sentAfterRestart.push(txt);
          return { ok: true, messageId: 'tg-boot2' };
        },
      });

      const recoveredSignals = await db2.getTrackedSignals();
      expect(recoveredSignals).toHaveLength(1);
      expect(recoveredSignals[0].epHitAtMs).not.toBeNull();
      expect(recoveredSignals[0].status).toBe('PENDING');

      // Re-registering signal and replaying EP price after restart must emit ZERO duplicates
      await svc2.registerValidatedSignal(sig, { nowMs: sig.createdAtMs + 120_000 });
      await svc2.processMarketTick(
        { 'BINANCE_FUTURES:BTCUSDT': 100_020 },
        undefined,
        sig.createdAtMs + 120_000
      );
      expect(sentAfterRestart).toHaveLength(0);

      // TP HIT still triggers once after restart recovery!
      const tpAfterRestart = await svc2.processMarketTick(
        { 'BINANCE_FUTURES:BTCUSDT': 98_600 },
        undefined,
        sig.createdAtMs + 180_000
      );
      expect(tpAfterRestart.tpHits).toHaveLength(1);
      expect(sentAfterRestart).toHaveLength(1);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('10. handles unconfigured Telegram honestly and retries failed Telegram deliveries safely', async () => {
    // Part A: Telegram NOT CONFIGURED
    const dbUnconf = createMemoryPersistence();
    const svcUnconf = new NotificationLifecycleService({
      persistence: dbUnconf,
      isTelegramConfigured: () => false,
    });
    const sigA = makeValidatedSignal({ id: 'SIG-UNCONF' });
    const resUnconf = await svcUnconf.registerValidatedSignal(sigA, { nowMs: sigA.createdAtMs });
    expect(resUnconf.notification?.inAppDelivered).toBe(true);
    expect(resUnconf.notification?.telegramStatus).toBe('NOT_CONFIGURED');

    // Part B: Telegram Configured but first delivery fails, retry succeeds
    const dbFail = createMemoryPersistence();
    let shouldFail = true;
    const svcRetry = new NotificationLifecycleService({
      persistence: dbFail,
      isTelegramConfigured: () => true,
      telegramSender: async () => {
        if (shouldFail) {
          return { ok: false, error: 'Telegram API HTTP 502 Bad Gateway' };
        }
        return { ok: true, messageId: 'tg-recovered-99' };
      },
    });

    const sigB = makeValidatedSignal({ id: 'SIG-RETRY' });
    const failedRes = await svcRetry.registerValidatedSignal(sigB, { nowMs: sigB.createdAtMs });
    expect(failedRes.notification?.telegramStatus).toBe('FAILED');
    expect(failedRes.notification?.telegramAttempts).toBe(1);
    expect(failedRes.notification?.telegramLastError).toContain('502 Bad Gateway');

    // Telegram recovers -> retry succeeds and updates persisted record to SENT
    shouldFail = false;
    const retryStats = await svcRetry.retryFailedTelegramNotifications(sigB.createdAtMs + 30_000, true);
    expect(retryStats.attempted).toBe(1);
    expect(retryStats.succeeded).toBe(1);
    expect(retryStats.failed).toBe(0);

    const [updated] = await dbFail.getNotifications();
    expect(updated.telegramStatus).toBe('SENT');
    expect(updated.telegramAttempts).toBe(2);
    expect(updated.telegramLastError).toBeNull();
    expect(updated.telegramMessageId).toBe('tg-recovered-99');
  });
});
