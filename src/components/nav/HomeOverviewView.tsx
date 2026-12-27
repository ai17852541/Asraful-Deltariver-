import { Activity, BarChart3, Bell, Clock, Radar, Radio, RefreshCw } from 'lucide-react';
import type {
  ExchangeCode,
  PrimaryNavTab,
  ScannerStateSnapshot,
  SignalAnalyticsSummary,
  SignalNotificationRecord,
  SixHourPerformanceReportRecord,
  UnifiedSignalArchiveItem,
} from '../../types/trading.ts';
import type { ExchangeStatusClient } from '../../hooks/useMarketStream.ts';
import { formatPnlUsd, formatWinRate } from '../../hooks/useUnifiedNavigationData.ts';

interface HomeOverviewViewProps {
  analytics: SignalAnalyticsSummary | null;
  latestSignals: UnifiedSignalArchiveItem[];
  latestNotifications: SignalNotificationRecord[];
  latestReport6h: SixHourPerformanceReportRecord | null;
  exchangeStatuses: Record<ExchangeCode, ExchangeStatusClient> | null;
  scannerState?: ScannerStateSnapshot | null;
  scannerOffline?: boolean;
  loading: boolean;
  onRefresh: () => void;
  onOpenTerminal: () => void;
  onOpenScanner?: () => void;
  onNavigateTab: (tab: PrimaryNavTab) => void;
  onOpenSignalDetail: (signalId: string) => void;
}

function statusPillClass(status: string) {
  if (status === 'LIVE' || status === 'TP_HIT') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  }
  if (status === 'SL_HIT') {
    return 'bg-red-500/15 text-red-300 border-red-500/40';
  }
  if (status === 'DELAYED' || status === 'EP_HIT' || status === 'PENDING') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  }
  return 'bg-slate-800 text-[#94a3b8] border-[#334155]';
}

export function HomeOverviewView({
  analytics,
  latestSignals,
  latestNotifications,
  latestReport6h,
  exchangeStatuses,
  scannerState,
  scannerOffline,
  loading,
  onRefresh,
  onOpenTerminal,
  onOpenScanner,
  onNavigateTab,
  onOpenSignalDetail,
}: HomeOverviewViewProps) {
  const t = analytics?.totals;

  const kpis = [
    { label: 'Total Signals', value: String(t?.totalSignals ?? 0), accent: 'text-[#f8fafc]' },
    { label: "Today's Signals", value: String(t?.todaySignals ?? 0), accent: 'text-sky-300' },
    { label: 'NEW SIGNAL', value: String(t?.newSignalCount ?? 0), accent: 'text-sky-400' },
    { label: 'EP HIT', value: String(t?.epHitCount ?? 0), accent: 'text-amber-300' },
    { label: 'SL HIT', value: String(t?.slHitCount ?? 0), accent: 'text-red-400' },
    { label: 'TP HIT', value: String(t?.tpHitCount ?? 0), accent: 'text-emerald-400' },
    { label: 'Pending Signals', value: String(t?.pendingCount ?? 0), accent: 'text-amber-200' },
    {
      label: 'Win Rate',
      value: formatWinRate(t?.winRatePct ?? null),
      accent: t && t.winRatePct !== null ? 'text-emerald-300' : 'text-[#94a3b8]',
    },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#080c13] p-3 lg:p-5 pb-20 lg:pb-6 space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg lg:text-xl font-bold text-[#f8fafc] tracking-tight">
            ASRAFUL DELTARIVER
          </h1>
          <p className="text-xs font-mono text-[#94a3b8]">
            Unified Order-Flow Dashboard · Timezone: Asia/Dhaka (UTC+6)
            {analytics ? ` · Today: ${analytics.todayDateDdMmYy}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onOpenScanner && (
            <button
              type="button"
              onClick={onOpenScanner}
              className="px-3 py-1.5 rounded bg-[#0f1622] hover:bg-[#172235] border border-[#38bdf8]/40 text-[#38bdf8] text-xs font-mono font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Radar className="w-3.5 h-3.5" />
              <span>Market Scanner</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenTerminal}
            className="px-3 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs font-mono font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>Open Chart Terminal</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="p-2 rounded bg-[#0f1622] border border-[#1e293b] text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer"
            title="Refresh Dashboard"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Live Exchange Connection Status */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[]).map((ex) => {
          const st = exchangeStatuses?.[ex];
          const label = ex === 'BINANCE_FUTURES' ? 'Binance USDT Futures' : 'Bybit USDT Perpetual';
          return (
            <div
              key={ex}
              className="bg-[#0f1622] border border-[#1e293b] rounded-md p-3 flex items-center justify-between gap-3"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <Radio className={`w-3.5 h-3.5 ${st?.status === 'LIVE' ? 'text-emerald-400' : 'text-amber-400'}`} />
                  <span className="font-display text-sm font-semibold text-[#f8fafc] truncate">
                    {label}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[#94a3b8]">
                  Trades: {st?.acceptedTradesCount ?? 0} · L2 Updates: {st?.orderBookUpdatesCount ?? 0}
                  {st?.lastTradeTimeMs
                    ? ` · Last: ${new Date(st.lastTradeTimeMs).toISOString().slice(11, 19)} UTC`
                    : ''}
                </div>
              </div>
              <span className={`px-2 py-0.5 rounded border font-mono text-[11px] font-bold shrink-0 ${statusPillClass(st?.status ?? 'DISCONNECTED')}`}>
                {st?.status ?? 'DISCONNECTED'}
              </span>
            </div>
          );
        })}
      </div>

      {/* 24/7 Autonomous Market Scanner Summary */}
      {(scannerState || scannerOffline) && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-md p-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              <Radar className="w-4 h-4 text-[#38bdf8]" />
              <span className="font-display text-sm font-semibold text-[#f8fafc]">
                24/7 Autonomous Market Scanner
              </span>
              <span
                className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-bold ${
                  scannerOffline
                    ? 'bg-red-500/15 text-red-300 border-red-500/40'
                    : scannerState?.status === 'RUNNING' || scannerState?.status === 'SCANNING'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                }`}
              >
                {scannerOffline ? 'SCANNER OFFLINE' : scannerState?.status ?? 'OFFLINE'}
              </span>
            </div>
            <div className="font-mono text-[11px] text-[#94a3b8]">
              {scannerOffline
                ? 'Backend scanner service unreachable.'
                : `Exchanges: ${scannerState?.exchanges.filter((e) => e.enabled).length ?? 0}/${scannerState?.totalSupportedExchanges ?? 6} · Discovered: ${scannerState?.totalDiscoveredPairs ?? 0} · Eligible: ${scannerState?.totalEligiblePairs ?? 0} · Scanned: ${scannerState?.scannedPairs ?? 0} · Workers: ${scannerState?.workers.length ?? 0} · Cycles: ${scannerState?.totalCyclesCompleted ?? 0}`}
            </div>
          </div>
          {onOpenScanner && (
            <button
              type="button"
              onClick={onOpenScanner}
              className="px-2.5 py-1 rounded bg-[#172235] hover:bg-[#1e2d45] border border-[#38bdf8]/40 text-[#38bdf8] font-mono text-[11px] cursor-pointer shrink-0"
            >
              Open Dashboard
            </button>
          )}
        </div>
      )}

      {/* 8 Persisted Signal KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 lg:gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="bg-[#0f1622] border border-[#1e293b] rounded-md p-3">
            <div className="text-[11px] font-mono text-[#94a3b8] uppercase tracking-wider">
              {k.label}
            </div>
            <div className={`mt-1 text-xl lg:text-2xl font-mono font-bold tabular-nums ${k.accent}`}>
              {k.value}
            </div>
          </div>
        ))}
      </div>

      {/* Main Content Grid: Latest Signals, Latest Notifications, Latest 6H Report */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Latest Generated Signals */}
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden flex flex-col">
          <div className="px-3 py-2 border-b border-[#1e293b] flex items-center justify-between">
            <span className="font-display text-sm font-semibold text-[#f8fafc] flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4 text-[#38bdf8]" />
              Latest Signals
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('SIGNAL')}
              className="text-[11px] font-mono text-[#38bdf8] hover:underline cursor-pointer"
            >
              View Archive
            </button>
          </div>
          {latestSignals.length === 0 ? (
            <div className="p-5 text-center text-xs font-mono text-[#94a3b8]">
              No validated SHORT signals generated yet.
            </div>
          ) : (
            <div className="divide-y divide-[#151e2e]">
              {latestSignals.slice(0, 6).map((s) => (
                <button
                  key={s.signalId}
                  type="button"
                  onClick={() => onOpenSignalDetail(s.signalId)}
                  className="w-full px-3 py-2.5 text-left hover:bg-[#141d2c] transition-colors flex items-center justify-between gap-2 cursor-pointer"
                >
                  <div className="min-w-0 font-mono text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#f8fafc]">{s.symbol}</span>
                      <span className="text-red-300 text-[10px]">SHORT {s.timeframe}</span>
                      <span className="text-[#64748b] truncate">{s.signalId}</span>
                    </div>
                    <div className="text-[#94a3b8] text-[10px]">
                      EP {s.entryPrice} · {s.generationDateDdMmYy} {s.generationTimeBdt}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-0.5 font-mono text-[10px]">
                    <div className={`px-1.5 py-0.5 rounded border font-bold ${statusPillClass(s.currentStatus)}`}>
                      {s.currentStatus}
                    </div>
                    <div className={s.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                      {formatPnlUsd(s.netPnlUsd)}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Latest Notifications */}
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden flex flex-col">
          <div className="px-3 py-2 border-b border-[#1e293b] flex items-center justify-between">
            <span className="font-display text-sm font-semibold text-[#f8fafc] flex items-center gap-1.5">
              <Bell className="w-4 h-4 text-[#38bdf8]" />
              Latest Notifications
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('ANALYTICS')}
              className="text-[11px] font-mono text-[#38bdf8] hover:underline cursor-pointer"
            >
              Timeline
            </button>
          </div>
          {latestNotifications.length === 0 ? (
            <div className="p-5 text-center text-xs font-mono text-[#94a3b8]">
              No notifications recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-[#151e2e]">
              {latestNotifications.slice(0, 6).map((n) => (
                <div key={n.id} className="px-3 py-2.5 space-y-1 font-mono text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${statusPillClass(n.eventType)}`}>
                      {n.eventType}
                    </span>
                    <span className="text-[10px] text-[#94a3b8]">TG: {n.telegramStatus}</span>
                  </div>
                  <div className="text-[#e6edf5] truncate">{n.title}</div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Latest 6-Hour Performance Report */}
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden flex flex-col">
          <div className="px-3 py-2 border-b border-[#1e293b] flex items-center justify-between">
            <span className="font-display text-sm font-semibold text-[#f8fafc] flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#38bdf8]" />
              Latest 6-Hour Report
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('ANALYTICS')}
              className="text-[11px] font-mono text-[#38bdf8] hover:underline cursor-pointer"
            >
              All Reports
            </button>
          </div>
          {latestReport6h ? (
            <div className="p-3 space-y-2 font-mono text-[11px]">
              <div className="text-[#94a3b8] text-[10px]">{latestReport6h.periodLabelBdt}</div>
              <pre className="whitespace-pre-wrap bg-[#090d14] border border-[#151e2e] rounded p-2.5 text-[#cbd5e1] leading-relaxed">
                {latestReport6h.reportText}
              </pre>
              <div className="text-[10px] text-[#94a3b8]">
                Delivery Status: <span className="text-[#e6edf5]">{latestReport6h.telegramStatus}</span>
              </div>
            </div>
          ) : (
            <div className="p-5 text-center text-xs font-mono text-[#94a3b8]">
              No completed 6-hour performance report generated yet.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
