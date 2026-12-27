import { useCallback, useEffect, useRef, useState } from 'react';
import { adminFetch } from '../lib/adminAuthClient.ts';
import type {
  AppSettingsState,
  NotificationPreferencesConfig,
  PaperTradeRecord,
  SignalAnalyticsSummary,
  SignalArchiveEvent,
  UnifiedSignalArchiveItem,
} from '../types/trading.ts';

export interface SignalArchiveQueryState {
  search: string;
  exchange: string;
  status: string;
  dateFrom: string;
  dateTo: string;
  page: number;
  pageSize: number;
}

export interface SignalArchiveResponse {
  items: UnifiedSignalArchiveItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  timezone: string;
  persistenceMode: string;
}

export interface SignalDetailResponse {
  signal: UnifiedSignalArchiveItem;
  events: SignalArchiveEvent[];
  paperTrade: PaperTradeRecord | null;
  timezone: string;
}

export function formatDurationCompact(durationMs: number | null): string {
  if (durationMs === null || durationMs < 0) return 'Active';
  const totalSec = Math.floor(durationMs / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatPnlUsd(pnl: number): string {
  const sign = pnl >= 0 ? '+' : '';
  return `${sign}$${pnl.toFixed(2)}`;
}

export function formatWinRate(winRatePct: number | null): string {
  return winRatePct !== null ? `${winRatePct.toFixed(2)}%` : 'N/A';
}

export function useUnifiedNavigationData() {
  const [archiveQuery, setArchiveQuery] = useState<SignalArchiveQueryState>({
    search: '',
    exchange: 'ALL',
    status: 'ALL',
    dateFrom: '',
    dateTo: '',
    page: 1,
    pageSize: 15,
  });
  const archiveQueryRef = useRef(archiveQuery);
  archiveQueryRef.current = archiveQuery;

  const [archive, setArchive] = useState<SignalArchiveResponse>({
    items: [],
    total: 0,
    page: 1,
    pageSize: 15,
    totalPages: 1,
    timezone: 'Asia/Dhaka (UTC+6)',
    persistenceMode: 'LOCAL_DEV_STORAGE',
  });
  const [selectedSignalDetail, setSelectedSignalDetail] = useState<SignalDetailResponse | null>(null);
  const [analytics, setAnalytics] = useState<SignalAnalyticsSummary | null>(null);
  const [settings, setSettings] = useState<AppSettingsState | null>(null);
  const [loading, setLoading] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [telegramTestResult, setTelegramTestResult] = useState<{
    status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'DISABLED';
    messageId?: string;
    error?: string;
    timestampMs: number;
  } | null>(null);

  const fetchArchive = useCallback(async (q: SignalArchiveQueryState) => {
    try {
      const qs = new URLSearchParams({
        page: String(q.page),
        pageSize: String(q.pageSize),
      });
      if (q.search.trim()) qs.set('search', q.search.trim());
      if (q.exchange && q.exchange !== 'ALL') qs.set('exchange', q.exchange);
      if (q.status && q.status !== 'ALL') qs.set('status', q.status);
      if (q.dateFrom) qs.set('dateFrom', q.dateFrom);
      if (q.dateTo) qs.set('dateTo', q.dateTo);

      const res = await fetch(`/api/signals/archive?${qs.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as SignalArchiveResponse;
        setArchive(data);
      }
    } catch {
      // Transient network error or dev server restart; retried automatically
    }
  }, []);

  const fetchAnalytics = useCallback(async () => {
    try {
      const res = await fetch('/api/analytics/summary');
      if (res.ok) {
        const data = (await res.json()) as SignalAnalyticsSummary;
        setAnalytics(data);
      }
    } catch {
      // Transient network error or dev server restart; retried automatically
    }
  }, []);

  const fetchSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/state');
      if (res.ok) {
        const data = (await res.json()) as AppSettingsState;
        setSettings(data);
      }
    } catch {
      // Transient network error or dev server restart; retried automatically
    }
  }, []);

  const fetchSignalDetail = useCallback(async (signalId: string) => {
    try {
      const res = await fetch(`/api/signals/archive/${encodeURIComponent(signalId)}`);
      if (res.ok) {
        const data = (await res.json()) as SignalDetailResponse;
        setSelectedSignalDetail(data);
        return data;
      }
    } catch {
      // Handled gracefully when offline or restarting
    }
    return null;
  }, []);

  const clearSelectedSignal = useCallback(() => {
    setSelectedSignalDetail(null);
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      await Promise.allSettled([
        fetchArchive(archiveQueryRef.current),
        fetchAnalytics(),
        fetchSettings(),
      ]);
    } finally {
      setLoading(false);
    }
  }, [fetchArchive, fetchAnalytics, fetchSettings]);

  useEffect(() => {
    void fetchArchive(archiveQuery);
  }, [archiveQuery, fetchArchive]);

  useEffect(() => {
    void Promise.allSettled([fetchAnalytics(), fetchSettings()]);
    const onWsUpdate = () => {
      void Promise.allSettled([
        fetchArchive(archiveQueryRef.current),
        fetchAnalytics(),
        fetchSettings(),
      ]);
    };
    window.addEventListener('deltariver:notifications-updated', onWsUpdate);
    const timer = window.setInterval(() => {
      void Promise.allSettled([fetchArchive(archiveQueryRef.current), fetchAnalytics()]);
    }, 15_000);
    return () => {
      window.removeEventListener('deltariver:notifications-updated', onWsUpdate);
      window.clearInterval(timer);
    };
  }, [fetchArchive, fetchAnalytics, fetchSettings]);

  const updateArchiveQuery = useCallback((patch: Partial<SignalArchiveQueryState>) => {
    setArchiveQuery((prev) => ({
      ...prev,
      ...patch,
      page: patch.page !== undefined ? patch.page : 1,
    }));
  }, []);

  const updateTelegramSettings = useCallback(
    async (payload: { botToken?: string; chatId?: string; enabled?: boolean }) => {
      setSettingsError(null);
      setLoading(true);
      try {
        const res = await adminFetch('/api/settings/telegram', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as AppSettingsState & { error?: string };
        if (!res.ok) {
          setSettingsError(data.error ?? 'Failed to update Telegram settings.');
          return false;
        }
        setSettings(data);
        return true;
      } catch {
        setSettingsError('Unable to reach server while updating Telegram settings.');
        return false;
      } finally {
        setLoading(false);
      }
    },
    []
  );

  const sendTelegramTest = useCallback(async () => {
    setSettingsError(null);
    setTelegramTestResult(null);
    setLoading(true);
    try {
      const res = await adminFetch('/api/settings/telegram/test', { method: 'POST' });
      if (!res.ok) {
        setSettingsError('Failed to execute Telegram test notification.');
        return;
      }
      const data = (await res.json()) as {
        result: {
          status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'DISABLED';
          messageId?: string;
          error?: string;
          timestampMs: number;
        };
        settings: AppSettingsState;
      };
      setTelegramTestResult(data.result);
      setSettings(data.settings);
    } catch {
      setSettingsError('Unable to reach server for Telegram test notification.');
    } finally {
      setLoading(false);
    }
  }, []);

  const updateNotificationPrefs = useCallback(
    async (patch: Partial<NotificationPreferencesConfig>) => {
      setSettingsError(null);
      try {
        const res = await adminFetch('/api/settings/notifications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const data = (await res.json()) as AppSettingsState;
          setSettings(data);
        }
      } catch {
        setSettingsError('Unable to reach server while saving notification preferences.');
      }
    },
    []
  );

  const addCustomExchange = useCallback(
    async (payload: { code: string; displayName: string; wsEndpoint: string }) => {
      setSettingsError(null);
      try {
        const res = await adminFetch('/api/settings/exchanges', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as { settings?: AppSettingsState; error?: string };
        if (!res.ok) {
          setSettingsError(data.error ?? 'Failed to add exchange.');
          return false;
        }
        if (data.settings) setSettings(data.settings);
        return true;
      } catch {
        setSettingsError('Unable to reach server while adding exchange.');
        return false;
      }
    },
    []
  );

  const updateAllocatedMargin = useCallback(async (allocatedMarginUsd: number) => {
    setSettingsError(null);
    try {
      const res = await adminFetch('/api/settings/risk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ allocatedMarginUsd }),
      });
      const data = (await res.json()) as AppSettingsState & { error?: string };
      if (!res.ok) {
        setSettingsError(data.error ?? 'Failed to update allocated margin.');
        return false;
      }
      setSettings(data);
      return true;
    } catch {
      setSettingsError('Unable to reach server while updating allocated margin.');
      return false;
    }
  }, []);

  return {
    archive,
    archiveQuery,
    selectedSignalDetail,
    analytics,
    settings,
    loading,
    settingsError,
    telegramTestResult,
    refreshAll,
    updateArchiveQuery,
    fetchSignalDetail,
    clearSelectedSignal,
    updateTelegramSettings,
    sendTelegramTest,
    updateNotificationPrefs,
    addCustomExchange,
    updateAllocatedMargin,
  };
}
