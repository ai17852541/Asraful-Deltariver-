import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { LocalDevStorageAdapter } from '../../db/localDevAdapter.ts';
import { buildDemoShortSignal } from '../../../src/engine/demoFixtures.ts';
import type { ShortSignalCandidate } from '../../../src/types/trading.ts';
import { AppSettingsStore } from '../appSettingsStore.ts';
import { NotificationLifecycleService } from '../notificationEngine.ts';
import {
  buildSignalAnalyticsSummary,
  buildUnifiedSignalArchive,
  filterAndPaginateArchive,
  formatDateDdMmYyBdt,
} from '../signalArchiveService.ts';

function makeSignal(id: string, overrides?: Partial<ShortSignalCandidate>): ShortSignalCandidate {
  const base = buildDemoShortSignal(overrides?.symbol ?? 'BTCUSDT');
  return {
    ...base,
    id,
    symbol: overrides?.symbol ?? 'BTCUSDT',
    exchange: overrides?.exchange ?? 'BINANCE_FUTURES',
    direction: 'SHORT',
    status: 'VALIDATED',
    timeframe: overrides?.timeframe ?? '15m',
    strategyVersion: overrides?.strategyVersion ?? 'SHORT-15M1H-V1',
    compositeScore: 86,
    calibratedConfidencePct: 82,
    entryPrice: 100_000,
    entryZone: { low: 99_900, high: 100_150 },
    stopLoss: 101_000,
    takeProfit1: 98_500,
    takeProfit2: 97_200,
    recommendedLeverage: 10,
    createdAtMs: Date.UTC(2026, 11, 26, 2, 30, 0), // 26-12-26 08:30:00 BDT
    ...overrides,
  };
}

function makeMemoryDb() {
  return new LocalDevStorageAdapter({
    databaseName: 'asraful_deltariver_test',
    mysqlConfigured: false,
    fallbackReason: 'Unit test adapter',
    persistToDisk: false,
  });
}

describe('Bottom Navigation Unified Signal Archive, Analytics & Settings', () => {
  it('1-7. keeps HOME summary, SIGNAL archive, ANALYTICS lifecycle/timeline, and 6H reports 100% consistent from single source records', async () => {
    const db = makeMemoryDb();
    const service = new NotificationLifecycleService({
      persistence: db,
      isTelegramConfigured: () => false,
    });

    // Signal 1: EP HIT only -> MUST remain PENDING!
    const s1 = makeSignal('SIG-NAV-01', { symbol: 'BTCUSDT', exchange: 'BINANCE_FUTURES' });
    // Signal 2: EP HIT + SL HIT (closed)
    const s2 = makeSignal('SIG-NAV-02', {
      symbol: 'ETHUSDT',
      exchange: 'BYBIT_PERP',
      strategyVersion: 'SHORT-V2',
    });
    // Signal 3: EP HIT + TP HIT (closed)
    const s3 = makeSignal('SIG-NAV-03', {
      symbol: 'SOLUSDT',
      exchange: 'BINANCE_FUTURES',
      strategyVersion: 'SHORT-V2',
    });

    for (const s of [s1, s2, s3]) {
      await db.saveSignalEvaluation(s);
      await service.registerValidatedSignal(s, { nowMs: s.createdAtMs });
    }

    // Trigger EP HIT for all three
    await service.processMarketTick(
      {
        'BINANCE_FUTURES:BTCUSDT': 100_010,
        'BYBIT_PERP:ETHUSDT': 100_005,
        'BINANCE_FUTURES:SOLUSDT': 100_000,
      },
      undefined,
      s1.createdAtMs + 60_000
    );

    // Check intermediate state: EP HIT does NOT close any signal!
    const midArchive = await buildUnifiedSignalArchive(db);
    const midSummary = await buildSignalAnalyticsSummary(db, s1.createdAtMs + 120_000);
    expect(midArchive.items.every((i) => i.currentStatus === 'PENDING')).toBe(true);
    expect(midArchive.items.every((i) => i.hasEpHit)).toBe(true);
    expect(midSummary.totals.pendingCount).toBe(3);
    expect(midSummary.totals.winRatePct).toBeNull(); // 0 closed -> N/A

    // Verify exact same NEW_SIGNAL and EP_HIT event IDs appear in both Archive and Analytics timeline
    const s1ArchiveEvents = midArchive.items.find((i) => i.signalId === 'SIG-NAV-01')!.events;
    expect(s1ArchiveEvents.map((e) => e.eventType)).toEqual(['NEW_SIGNAL', 'EP_HIT']);
    for (const ev of s1ArchiveEvents) {
      expect(midSummary.eventTimeline.some((t) => t.eventId === ev.eventId)).toBe(true);
    }

    // Trigger SL HIT on S2 and TP HIT on S3
    await service.processMarketTick(
      {
        'BYBIT_PERP:ETHUSDT': 100_550,
        'BINANCE_FUTURES:SOLUSDT': 98_600,
      },
      undefined,
      s1.createdAtMs + 30 * 60_000
    );

    // Generate 6H report for 06:00-12:00 BDT (00:00-06:00 UTC)
    const reportRes = await service.checkAndSendScheduledReports(Date.UTC(2026, 11, 26, 6, 5, 0));
    expect(reportRes.created).toBe(true);

    const finalArchive = await buildUnifiedSignalArchive(db);
    const finalAnalytics = await buildSignalAnalyticsSummary(db, s1.createdAtMs + 60 * 60_000);

    // S1 remains PENDING after EP HIT; S2 is SL_HIT; S3 is TP_HIT
    expect(finalArchive.items.find((i) => i.signalId === 'SIG-NAV-01')?.currentStatus).toBe('PENDING');
    expect(finalArchive.items.find((i) => i.signalId === 'SIG-NAV-02')?.currentStatus).toBe('SL_HIT');
    expect(finalArchive.items.find((i) => i.signalId === 'SIG-NAV-03')?.currentStatus).toBe('TP_HIT');

    // HOME/ANALYTICS totals match Archive & 6H report identically
    expect(finalAnalytics.totals.totalSignals).toBe(3);
    expect(finalAnalytics.totals.todaySignals).toBe(3);
    expect(finalAnalytics.totals.newSignalCount).toBe(3);
    expect(finalAnalytics.totals.epHitCount).toBe(3);
    expect(finalAnalytics.totals.slHitCount).toBe(1);
    expect(finalAnalytics.totals.tpHitCount).toBe(1);
    expect(finalAnalytics.totals.pendingCount).toBe(1);
    expect(finalAnalytics.totals.winRatePct).toBe(50);

    expect(reportRes.report.totalSignals).toBe(finalAnalytics.totals.totalSignals);
    expect(reportRes.report.epHitCount).toBe(finalAnalytics.totals.epHitCount);
    expect(reportRes.report.slHitCount).toBe(finalAnalytics.totals.slHitCount);
    expect(reportRes.report.tpHitCount).toBe(finalAnalytics.totals.tpHitCount);
    expect(reportRes.report.pendingCount).toBe(finalAnalytics.totals.pendingCount);
    expect(reportRes.report.winRatePct).toBe(finalAnalytics.totals.winRatePct);

    // Breakdown checks
    expect(finalAnalytics.dailyPerformance).toHaveLength(1);
    expect(finalAnalytics.dailyPerformance[0].label).toBe('26-12-26');
    expect(finalAnalytics.exchangePerformance).toHaveLength(2);
    expect(finalAnalytics.strategyPerformance).toHaveLength(2);
  });

  it('8. filters by search, exchange, status, date range, paginates newest-first, and formats DD-MM-YY in Asia/Dhaka', async () => {
    const db = makeMemoryDb();
    const service = new NotificationLifecycleService({ persistence: db, isTelegramConfigured: () => false });

    const older = makeSignal('SIG-OLD-1', {
      symbol: 'BTCUSDT',
      exchange: 'BINANCE_FUTURES',
      createdAtMs: Date.UTC(2026, 11, 24, 20, 0, 0), // 25-12-26 02:00 BDT
    });
    const newer = makeSignal('SIG-NEW-2', {
      symbol: 'ETHUSDT',
      exchange: 'BYBIT_PERP',
      createdAtMs: Date.UTC(2026, 11, 26, 4, 0, 0), // 26-12-26 10:00 BDT
    });

    await service.registerValidatedSignal(older, { nowMs: older.createdAtMs });
    await service.registerValidatedSignal(newer, { nowMs: newer.createdAtMs });
    await service.processMarketTick({ 'BYBIT_PERP:ETHUSDT': 100_000 }, undefined, newer.createdAtMs + 60_000);

    expect(formatDateDdMmYyBdt(older.createdAtMs)).toBe('25-12-26');
    expect(formatDateDdMmYyBdt(newer.createdAtMs)).toBe('26-12-26');

    const { items } = await buildUnifiedSignalArchive(db);
    // Newest first
    expect(items[0].signalId).toBe('SIG-NEW-2');

    const searchById = filterAndPaginateArchive(items, { search: 'SIG-OLD-1' });
    expect(searchById.items).toHaveLength(1);
    expect(searchById.items[0].symbol).toBe('BTCUSDT');

    const filterEx = filterAndPaginateArchive(items, { exchange: 'BYBIT_PERP' });
    expect(filterEx.items).toHaveLength(1);
    expect(filterEx.items[0].signalId).toBe('SIG-NEW-2');

    const filterEp = filterAndPaginateArchive(items, { status: 'EP_HIT' });
    expect(filterEp.items).toHaveLength(1);
    expect(filterEp.items[0].signalId).toBe('SIG-NEW-2');

    const filterDate = filterAndPaginateArchive(items, { dateFrom: '2026-12-26', dateTo: '2026-12-26' });
    expect(filterDate.items).toHaveLength(1);
    expect(filterDate.items[0].signalId).toBe('SIG-NEW-2');

    const paged = filterAndPaginateArchive(items, { page: 2, pageSize: 1 });
    expect(paged.total).toBe(2);
    expect(paged.totalPages).toBe(2);
    expect(paged.items[0].signalId).toBe('SIG-OLD-1');
  });

  it('9. recovers across restart without duplicating signals or events', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deltariver-nav-restart-'));
    try {
      const db1 = new LocalDevStorageAdapter({
        databaseName: 'asraful_deltariver_nav',
        mysqlConfigured: false,
        fallbackReason: 'Restart test',
        persistToDisk: true,
        storageDir: tmpDir,
      });
      const svc1 = new NotificationLifecycleService({ persistence: db1, isTelegramConfigured: () => false });
      const sig = makeSignal('SIG-R1');
      await db1.saveSignalEvaluation(sig);
      await svc1.registerValidatedSignal(sig, { nowMs: sig.createdAtMs });
      await svc1.processMarketTick({ 'BINANCE_FUTURES:BTCUSDT': 100_000 }, undefined, sig.createdAtMs + 60_000);
      await db1.close();

      // Reopen on same disk store
      const db2 = new LocalDevStorageAdapter({
        databaseName: 'asraful_deltariver_nav',
        mysqlConfigured: false,
        fallbackReason: 'Restart test',
        persistToDisk: true,
        storageDir: tmpDir,
      });
      const svc2 = new NotificationLifecycleService({ persistence: db2, isTelegramConfigured: () => false });
      await svc2.registerValidatedSignal(sig, { nowMs: sig.createdAtMs + 120_000 });
      await svc2.processMarketTick({ 'BINANCE_FUTURES:BTCUSDT': 100_010 }, undefined, sig.createdAtMs + 120_000);

      const archive = await buildUnifiedSignalArchive(db2);
      const summary = await buildSignalAnalyticsSummary(db2);
      expect(archive.items).toHaveLength(1);
      expect(archive.items[0].events).toHaveLength(2); // NEW_SIGNAL + single EP_HIT
      expect(summary.totals.totalSignals).toBe(1);
      expect(summary.totals.epHitCount).toBe(1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('10. enforces secure Settings handling, custom public exchanges with trading disabled, and immutable risk preferences', () => {
    const store = new AppSettingsStore({ persistToDisk: false });
    store.updateTelegramConfig({ botToken: '1234567890:SECRET_TOKEN', chatId: '-1009876543210', enabled: true });
    const creds = store.getTelegramCredentials();
    expect(creds.configured).toBe(true);
    expect(creds.chatIdMasked).not.toBe('-1009876543210');
    expect(creds.chatIdMasked).toContain('*');

    const added = store.addCustomExchange({
      code: 'kraken_futures',
      displayName: 'Kraken Futures',
      wsEndpoint: 'wss://futures.kraken.com/ws/v1',
    });
    expect(added.code).toBe('KRAKEN_FUTURES');
    expect(added.enabled).toBe(false);

    const prefs = store.updateNotificationPreferences({ epHit: false });
    expect(prefs.epHit).toBe(false);
    expect(prefs.slHit).toBe(true);
    expect(store.updateAllocatedMarginUsd(2500)).toBe(2500);
  });
});
