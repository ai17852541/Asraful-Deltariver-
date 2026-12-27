import { useCallback, useEffect, useState } from 'react';
import { adminFetch } from '../lib/adminAuthClient.ts';
import type {
  ScannerConfigSettings,
  ScannerStateSnapshot,
  ScannerUniverseEntry,
} from '../types/trading.ts';

export interface ScannerUniverseQuery {
  exchange: string;
  search: string;
  status: string;
  minVolumeUsd: string;
  newListingsOnly: boolean;
  page: number;
  pageSize: number;
}

export interface ScannerUniversePage {
  items: ScannerUniverseEntry[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const DEFAULT_QUERY: ScannerUniverseQuery = {
  exchange: 'ALL',
  search: '',
  status: 'ALL',
  minVolumeUsd: '',
  newListingsOnly: false,
  page: 1,
  pageSize: 40,
};

export function useScannerState(pollIntervalMs = 15_000) {
  const [state, setState] = useState<ScannerStateSnapshot | null>(null);
  const [offline, setOffline] = useState(false);
  const [universe, setUniverse] = useState<ScannerUniversePage>({
    items: [],
    total: 0,
    page: 1,
    pageSize: 40,
    totalPages: 1,
  });
  const [query, setQuery] = useState<ScannerUniverseQuery>(DEFAULT_QUERY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchState = useCallback(async () => {
    try {
      const res = await fetch('/api/scanner/state');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ScannerStateSnapshot;
      setState(data);
      setOffline(false);
      setError(null);
    } catch {
      setOffline(true);
      setError('Backend scanner unreachable (SCANNER OFFLINE).');
    }
  }, []);

  const fetchUniverse = useCallback(async (q: ScannerUniverseQuery) => {
    try {
      const params = new URLSearchParams({
        exchange: q.exchange,
        search: q.search,
        status: q.status,
        page: String(q.page),
        pageSize: String(q.pageSize),
      });
      if (q.minVolumeUsd.trim()) params.set('minVolumeUsd', q.minVolumeUsd.trim());
      if (q.newListingsOnly) params.set('newListingsOnly', 'true');
      const res = await fetch(`/api/scanner/universe?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as ScannerUniversePage;
      setUniverse(data);
    } catch {
      // Keep previous universe snapshot during transient outages
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      await Promise.allSettled([fetchState(), fetchUniverse(query)]);
    } finally {
      setLoading(false);
    }
  }, [fetchState, fetchUniverse, query]);

  useEffect(() => {
    void fetchState();
    void fetchUniverse(query);
    const id = setInterval(() => {
      void fetchState();
    }, pollIntervalMs);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pollIntervalMs]);

  useEffect(() => {
    void fetchUniverse(query);
  }, [query, fetchUniverse]);

  const updateQuery = useCallback((patch: Partial<ScannerUniverseQuery>) => {
    setQuery((prev) => ({
      ...prev,
      ...patch,
      page: patch.page !== undefined ? patch.page : 1,
    }));
  }, []);

  const sendControl = useCallback(
    async (action: 'START' | 'STOP' | 'RUN_NOW' | 'REFRESH_UNIVERSE'): Promise<boolean> => {
      setLoading(true);
      setError(null);
      try {
        const res = await adminFetch('/api/scanner/control', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        await Promise.allSettled([fetchState(), fetchUniverse(query)]);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to send scanner command.');
        return false;
      } finally {
        setLoading(false);
      }
    },
    [fetchState, fetchUniverse, query]
  );

  const updateConfig = useCallback(
    async (patch: Partial<ScannerConfigSettings>): Promise<boolean> => {
      setLoading(true);
      setError(null);
      try {
        const res = await adminFetch('/api/scanner/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${res.status}`);
        }
        const data = (await res.json()) as { state?: ScannerStateSnapshot };
        if (data.state) setState(data.state);
        await fetchUniverse(query);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to update scanner settings.');
        return false;
      } finally {
        setLoading(false);
      }
    },
    [fetchUniverse, query]
  );

  return {
    state,
    offline,
    universe,
    query,
    loading,
    error,
    updateQuery,
    refreshAll,
    sendControl,
    updateConfig,
  };
}
