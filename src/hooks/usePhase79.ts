import { useCallback, useEffect, useState } from 'react';
import { adminFetch } from '../lib/adminAuthClient.ts';
import type {
  AgentScoreCard,
  BacktestConfig,
  BacktestRunResult,
  ExchangeCode,
  PaperAccountState,
  PaperTradeRecord,
  ShortSignalCandidate,
  StrategyVersionSpec,
} from '../types/trading.ts';

export interface PersistedAgentDecisionClient extends AgentScoreCard {
  signalId: string;
  createdAtMs: number;
}

export function usePhase79() {
  const [strategyVersions, setStrategyVersions] = useState<StrategyVersionSpec[]>([]);
  const [approvedSignals, setApprovedSignals] = useState<ShortSignalCandidate[]>([]);
  const [rejectedSignals, setRejectedSignals] = useState<ShortSignalCandidate[]>([]);
  const [agentDecisions, setAgentDecisions] = useState<PersistedAgentDecisionClient[]>([]);
  const [lastEvaluatedSignal, setLastEvaluatedSignal] = useState<ShortSignalCandidate | null>(null);

  const [backtestRuns, setBacktestRuns] = useState<BacktestRunResult[]>([]);
  const [paperAccount, setPaperAccount] = useState<PaperAccountState | null>(null);
  const [paperTrades, setPaperTrades] = useState<PaperTradeRecord[]>([]);

  const [loadingSignals, setLoadingSignals] = useState(false);
  const [loadingBacktest, setLoadingBacktest] = useState(false);
  const [loadingPaper, setLoadingPaper] = useState(false);
  const [phase79Error, setPhase79Error] = useState<string | null>(null);

  const refreshPhase79 = useCallback(async () => {
    try {
      const [sigRes, btRes, paperRes] = await Promise.all([
        fetch('/api/signals/state'),
        fetch('/api/backtest/state'),
        fetch('/api/paper/state'),
      ]);

      if (sigRes.ok) {
        const sData = (await sigRes.json()) as {
          strategyVersions: StrategyVersionSpec[];
          approvedSignals: ShortSignalCandidate[];
          rejectedSignals: ShortSignalCandidate[];
          agentDecisions: PersistedAgentDecisionClient[];
        };
        setStrategyVersions(sData.strategyVersions ?? []);
        setApprovedSignals(sData.approvedSignals ?? []);
        setRejectedSignals(sData.rejectedSignals ?? []);
        setAgentDecisions(sData.agentDecisions ?? []);
      }

      if (btRes.ok) {
        const bData = (await btRes.json()) as {
          runs: BacktestRunResult[];
          strategyVersions?: StrategyVersionSpec[];
        };
        setBacktestRuns(bData.runs ?? []);
      }

      if (paperRes.ok) {
        const pData = (await paperRes.json()) as {
          account: PaperAccountState;
          trades: PaperTradeRecord[];
        };
        setPaperAccount(pData.account ?? null);
        setPaperTrades(pData.trades ?? []);
      }
    } catch {
      // Non-fatal background sync error
    }
  }, []);

  useEffect(() => {
    void refreshPhase79();
  }, [refreshPhase79]);

  const evaluateSignal = useCallback(
    async (params: {
      exchange: ExchangeCode;
      symbol: string;
      timeframe: '15m' | '1h';
      strategyVersion: string;
    }) => {
      setLoadingSignals(true);
      setPhase79Error(null);
      try {
        const res = await adminFetch('/api/signals/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await res.json()) as {
          evaluated?: ShortSignalCandidate;
          approvedSignals?: ShortSignalCandidate[];
          rejectedSignals?: ShortSignalCandidate[];
          agentDecisions?: PersistedAgentDecisionClient[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.evaluated) setLastEvaluatedSignal(data.evaluated);
        setApprovedSignals(data.approvedSignals ?? []);
        setRejectedSignals(data.rejectedSignals ?? []);
        setAgentDecisions(data.agentDecisions ?? []);
        return data.evaluated ?? null;
      } catch (err) {
        setPhase79Error(err instanceof Error ? err.message : 'Failed to evaluate SHORT agents');
        return null;
      } finally {
        setLoadingSignals(false);
      }
    },
    []
  );

  const runBacktest = useCallback(
    async (params: Partial<BacktestConfig> & { compareAllVersions?: boolean }) => {
      setLoadingBacktest(true);
      setPhase79Error(null);
      try {
        const res = await adminFetch('/api/backtest/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await res.json()) as {
          latestRun?: BacktestRunResult;
          runs?: BacktestRunResult[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.runs) setBacktestRuns(data.runs);
        return data.latestRun ?? null;
      } catch (err) {
        setPhase79Error(err instanceof Error ? err.message : 'Failed to execute walk-forward backtest');
        return null;
      } finally {
        setLoadingBacktest(false);
      }
    },
    []
  );

  const openPaperTradeFromSignal = useCallback(
    async (signal: ShortSignalCandidate, sizeUsd?: number) => {
      setLoadingPaper(true);
      setPhase79Error(null);
      try {
        const res = await adminFetch('/api/paper/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ signalId: signal.id, signal, sizeUsd }),
        });
        const data = (await res.json()) as {
          account?: PaperAccountState;
          trades?: PaperTradeRecord[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        if (data.account) setPaperAccount(data.account);
        if (data.trades) setPaperTrades(data.trades);
        return true;
      } catch (err) {
        setPhase79Error(err instanceof Error ? err.message : 'Failed to open paper trade');
        return false;
      } finally {
        setLoadingPaper(false);
      }
    },
    []
  );

  const closePaperTrade = useCallback(async (tradeId: string, exitPrice?: number) => {
    setLoadingPaper(true);
    setPhase79Error(null);
    try {
      const res = await adminFetch('/api/paper/close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tradeId, exitPrice }),
      });
      const data = (await res.json()) as {
        account?: PaperAccountState;
        trades?: PaperTradeRecord[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.account) setPaperAccount(data.account);
      if (data.trades) setPaperTrades(data.trades);
      return true;
    } catch (err) {
      setPhase79Error(err instanceof Error ? err.message : 'Failed to close paper trade');
      return false;
    } finally {
      setLoadingPaper(false);
    }
  }, []);

  const resetPaperBalance = useCallback(async (initialBalanceUsd: number) => {
    setLoadingPaper(true);
    setPhase79Error(null);
    try {
      const res = await adminFetch('/api/paper/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initialBalanceUsd }),
      });
      const data = (await res.json()) as {
        account?: PaperAccountState;
        trades?: PaperTradeRecord[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (data.account) setPaperAccount(data.account);
      if (data.trades) setPaperTrades(data.trades);
    } catch (err) {
      setPhase79Error(err instanceof Error ? err.message : 'Failed to reset paper account');
    } finally {
      setLoadingPaper(false);
    }
  }, []);

  return {
    strategyVersions,
    approvedSignals,
    rejectedSignals,
    agentDecisions,
    lastEvaluatedSignal,
    backtestRuns,
    paperAccount,
    paperTrades,
    loadingSignals,
    loadingBacktest,
    loadingPaper,
    phase79Error,
    refreshPhase79,
    evaluateSignal,
    runBacktest,
    openPaperTradeFromSignal,
    closePaperTrade,
    resetPaperBalance,
  };
}
