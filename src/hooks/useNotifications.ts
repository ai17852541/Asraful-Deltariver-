import { useCallback, useEffect, useRef, useState } from 'react';
import { adminFetch } from '../lib/adminAuthClient.ts';
import type {
  SignalNotificationRecord,
  SixHourPerformanceReportRecord,
  TrackedSignalLifecycle,
} from '../types/trading.ts';

export interface Current6HourWindowSummary {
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
}

export interface NotificationsStatePayload {
  notifications: SignalNotificationRecord[];
  trackedSignals: TrackedSignalLifecycle[];
  reports6h: SixHourPerformanceReportRecord[];
  currentWindow: Current6HourWindowSummary | null;
  telegram: {
    configured: boolean;
    status: 'CONFIGURED' | 'NOT_CONFIGURED';
  };
  timezone: string;
}

export function useNotifications() {
  const [notifications, setNotifications] = useState<SignalNotificationRecord[]>([]);
  const [trackedSignals, setTrackedSignals] = useState<TrackedSignalLifecycle[]>([]);
  const [reports6h, setReports6h] = useState<SixHourPerformanceReportRecord[]>([]);
  const [currentWindow, setCurrentWindow] = useState<Current6HourWindowSummary | null>(null);
  const [telegramStatus, setTelegramStatus] = useState<{
    configured: boolean;
    status: 'CONFIGURED' | 'NOT_CONFIGURED';
  }>({ configured: false, status: 'NOT_CONFIGURED' });
  const [latestAlert, setLatestAlert] = useState<SignalNotificationRecord | null>(null);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef<boolean>(false);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications/state');
      if (!res.ok) return;
      const data = (await res.json()) as NotificationsStatePayload;
      const list = Array.isArray(data.notifications) ? data.notifications : [];
      setNotifications(list);
      setTrackedSignals(Array.isArray(data.trackedSignals) ? data.trackedSignals : []);
      setReports6h(Array.isArray(data.reports6h) ? data.reports6h : []);
      setCurrentWindow(data.currentWindow ?? null);
      if (data.telegram) {
        setTelegramStatus(data.telegram);
      }

      if (!initializedRef.current) {
        for (const item of list) seenIdsRef.current.add(item.id);
        initializedRef.current = true;
      } else {
        const newlyAdded = list.filter((item) => !seenIdsRef.current.has(item.id));
        if (newlyAdded.length > 0) {
          for (const item of newlyAdded) seenIdsRef.current.add(item.id);
          setLatestAlert(newlyAdded[0]);
          setUnreadCount((c) => c + newlyAdded.length);
        }
      }
    } catch {
      // Handled gracefully when offline
    }
  }, []);

  useEffect(() => {
    void refreshNotifications();
    const onWsUpdate = () => {
      void refreshNotifications();
    };
    window.addEventListener('deltariver:notifications-updated', onWsUpdate);
    const timer = window.setInterval(() => void refreshNotifications(), 15_000);
    return () => {
      window.removeEventListener('deltariver:notifications-updated', onWsUpdate);
      window.clearInterval(timer);
    };
  }, [refreshNotifications]);

  const retryTelegram = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/notifications/retry', { method: 'POST' });
      if (res.ok) {
        await refreshNotifications();
      }
    } finally {
      setLoading(false);
    }
  }, [refreshNotifications]);

  const run6HourReportCheck = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/notifications/report-6h', { method: 'POST' });
      if (res.ok) {
        await refreshNotifications();
      }
    } finally {
      setLoading(false);
    }
  }, [refreshNotifications]);

  const clearUnread = useCallback(() => {
    setUnreadCount(0);
  }, []);

  const dismissLatestAlert = useCallback(() => {
    setLatestAlert(null);
  }, []);

  return {
    notifications,
    trackedSignals,
    reports6h,
    currentWindow,
    telegramStatus,
    latestAlert,
    unreadCount,
    loading,
    refreshNotifications,
    retryTelegram,
    run6HourReportCheck,
    clearUnread,
    dismissLatestAlert,
  };
}
