import { Router } from 'express';
import type { PersistenceAdapter } from '../db/types.ts';
import {
  compute6HourReportMetrics,
  formatBangladeshShort,
  getCurrent6HourWindow,
  type NotificationLifecycleService,
} from '../services/notificationEngine.ts';

export function createNotificationsRouter(
  persistence: PersistenceAdapter,
  notificationService: NotificationLifecycleService
): Router {
  const router = Router();

  router.get('/state', async (_req, res) => {
    const [notifications, trackedSignals, reports6h] = await Promise.all([
      persistence.getNotifications(100),
      persistence.getTrackedSignals(200),
      persistence.get6HourReports(60),
    ]);

    const nowMs = Date.now();
    const currentWin = getCurrent6HourWindow(nowMs);
    const currentMetrics = compute6HourReportMetrics(
      trackedSignals,
      currentWin.periodStartMs,
      nowMs + 1
    );

    res.json({
      notifications,
      trackedSignals,
      reports6h,
      currentWindow: {
        periodKey: currentWin.periodKey,
        periodStartMs: currentWin.periodStartMs,
        periodEndMs: currentWin.periodEndMs,
        periodLabelBdt: `${formatBangladeshShort(currentWin.periodStartMs)} - ${formatBangladeshShort(currentWin.periodEndMs)}`,
        ...currentMetrics,
      },
      telegram: notificationService.getTelegramStatus(),
      timezone: 'Asia/Dhaka (UTC+6)',
      policy: {
        slMarginLossPct: -6.0,
        tpMarginProfitPct: 12.0,
        autoExecution: false,
      },
    });
  });

  router.post('/retry', async (_req, res) => {
    const summary = await notificationService.retryFailedTelegramNotifications(Date.now(), true);
    const [notifications, reports6h] = await Promise.all([
      persistence.getNotifications(100),
      persistence.get6HourReports(60),
    ]);
    res.json({
      summary,
      notifications,
      reports6h,
      telegram: notificationService.getTelegramStatus(),
    });
  });

  router.post('/report-6h', async (_req, res) => {
    const result = await notificationService.checkAndSendScheduledReports(Date.now());
    const [notifications, reports6h] = await Promise.all([
      persistence.getNotifications(100),
      persistence.get6HourReports(60),
    ]);
    res.json({
      created: result.created,
      report: result.report,
      notifications,
      reports6h,
      telegram: notificationService.getTelegramStatus(),
    });
  });

  return router;
}
