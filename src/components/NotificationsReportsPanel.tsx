import { useState } from 'react';
import { Bell, CheckCircle2, Clock, RefreshCw, Send, XCircle } from 'lucide-react';
import type {
  SignalNotificationRecord,
  SixHourPerformanceReportRecord,
  TelegramDeliveryStatus,
  TrackedSignalLifecycle,
} from '../types/trading.ts';
import type { Current6HourWindowSummary } from '../hooks/useNotifications.ts';

interface NotificationsReportsPanelProps {
  notifications: SignalNotificationRecord[];
  trackedSignals: TrackedSignalLifecycle[];
  reports6h: SixHourPerformanceReportRecord[];
  currentWindow: Current6HourWindowSummary | null;
  telegramStatus: { configured: boolean; status: 'CONFIGURED' | 'NOT_CONFIGURED' };
  loading: boolean;
  onRefresh: () => void;
  onRetryTelegram: () => void;
  onRun6HourReportCheck: () => void;
}

const BDT_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function formatBdt(ms: number | null | undefined): string {
  if (!ms) return '--';
  const parts = BDT_FMT.formatToParts(new Date(ms));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const hh = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hh}:${map.minute}:${map.second} BDT`;
}

function telegramBadge(status: TelegramDeliveryStatus) {
  if (status === 'SENT') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  }
  if (status === 'FAILED') {
    return 'bg-red-500/15 text-red-300 border-red-500/40';
  }
  if (status === 'PENDING') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  }
  return 'bg-slate-700/40 text-[#94a3b8] border-[#334155]';
}

function eventBadge(ev: SignalNotificationRecord['eventType']) {
  if (ev === 'NEW_SIGNAL') return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
  if (ev === 'EP_HIT') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  if (ev === 'SL_HIT') return 'bg-red-500/15 text-red-300 border-red-500/40';
  if (ev === 'TP_HIT') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/40';
}

export function NotificationsReportsPanel({
  notifications,
  trackedSignals,
  reports6h,
  currentWindow,
  telegramStatus,
  loading,
  onRefresh,
  onRetryTelegram,
  onRun6HourReportCheck,
}: NotificationsReportsPanelProps) {
  const [subTab, setSubTab] = useState<'FEED' | 'REPORTS' | 'LIFECYCLE'>('FEED');
  const failedCount = notifications.filter((n) => n.telegramStatus === 'FAILED').length;

  return (
    <div className="space-y-3 text-xs">
      {/* Top Status & Controls */}
      <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className="flex items-center gap-1.5 font-display font-semibold text-xs text-[#f8fafc]">
            <Bell className="w-3.5 h-3.5 text-[#38bdf8]" />
            Notifications &amp; 6H Reporting
          </span>
          <span className="px-2 py-0.5 rounded border border-[#1e293b] bg-[#090d14] text-[#94a3b8]">
            TZ: Asia/Dhaka (UTC+6)
          </span>
          <span
            className={`px-2 py-0.5 rounded border font-semibold ${
              telegramStatus.configured
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
            }`}
          >
            Telegram: {telegramStatus.configured ? 'CONFIGURED' : 'NOT CONFIGURED'}
          </span>
          <span className="px-2 py-0.5 rounded border border-[#1e293b] bg-[#090d14] text-[#cbd5e1]">
            Risk Rule: -6% SL / +12% TP Margin · Auto-Exec OFF
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
          {(['FEED', 'REPORTS', 'LIFECYCLE'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setSubTab(tab)}
              className={`px-2.5 py-1 rounded cursor-pointer border ${
                subTab === tab
                  ? 'bg-[#1d2c44] text-[#f8fafc] border-[#334155] font-semibold'
                  : 'bg-[#090d14] text-[#94a3b8] border-[#1e293b] hover:text-[#e6edf5]'
              }`}
            >
              {tab === 'FEED'
                ? `Alerts (${notifications.length})`
                : tab === 'REPORTS'
                  ? `6H Reports (${reports6h.length})`
                  : `Tracked Signals (${trackedSignals.length})`}
            </button>
          ))}
          {failedCount > 0 && telegramStatus.configured && (
            <button
              type="button"
              disabled={loading}
              onClick={onRetryTelegram}
              className="px-2.5 py-1 rounded bg-red-600/80 hover:bg-red-600 text-white flex items-center gap-1 cursor-pointer"
            >
              <Send className="w-3 h-3" />
              <span>Retry TG ({failedCount})</span>
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={onRun6HourReportCheck}
            className="px-2.5 py-1 rounded bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] flex items-center gap-1 cursor-pointer"
          >
            <Clock className="w-3 h-3" />
            <span>Check 6H Report</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            title="Refresh notifications & reports"
            className="p-1.5 rounded bg-[#090d14] border border-[#1e293b] text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Live Current 6-Hour Window Summary */}
      {currentWindow && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded p-2.5 grid grid-cols-2 sm:grid-cols-7 gap-2 font-mono text-[11px]">
          <div className="col-span-2 sm:col-span-2">
            <div className="text-[10px] text-[#64748b]">Active 6H Window (BDT)</div>
            <div className="text-[#e6edf5] truncate">{currentWindow.periodLabelBdt}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b]">Signals</div>
            <div className="text-[#f8fafc] font-semibold">{currentWindow.totalSignals}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b]">EP HIT</div>
            <div className="text-amber-300 font-semibold">{currentWindow.epHitCount}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b]">SL HIT</div>
            <div className="text-red-400 font-semibold">{currentWindow.slHitCount}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b]">TP HIT</div>
            <div className="text-emerald-400 font-semibold">{currentWindow.tpHitCount}</div>
          </div>
          <div>
            <div className="text-[10px] text-[#64748b]">Pending · W/R</div>
            <div className="text-[#e6edf5] font-semibold">
              {currentWindow.pendingCount} ·{' '}
              {currentWindow.winRatePct !== null ? `${currentWindow.winRatePct.toFixed(2)}%` : 'N/A'}
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab Content */}
      {subTab === 'FEED' && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-hidden">
          {notifications.length === 0 ? (
            <div className="p-6 text-center text-[#94a3b8]">
              No notifications recorded yet. Validated SHORT signals, EP/SL/TP hits, and 6-hour reports appear here immediately.
            </div>
          ) : (
            <div className="divide-y divide-[#151e2e] max-h-64 overflow-y-auto">
              {notifications.map((n) => (
                <div key={n.id} className="p-2.5 space-y-1.5 font-mono text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${eventBadge(n.eventType)}`}>
                        {n.eventType}
                      </span>
                      <span className="text-[#f8fafc] font-semibold">{n.title}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[10px]">
                      <span className="text-[#94a3b8]">{formatBdt(n.createdAtMs)}</span>
                      <span className={`px-1.5 py-0.5 rounded border ${telegramBadge(n.telegramStatus)}`}>
                        TG: {n.telegramStatus === 'NOT_CONFIGURED' ? 'NOT CONFIGURED' : n.telegramStatus}
                      </span>
                    </div>
                  </div>
                  <pre className="whitespace-pre-wrap text-[11px] text-[#cbd5e1] bg-[#090d14] border border-[#151e2e] rounded p-2 leading-relaxed">
                    {n.message}
                  </pre>
                  {n.telegramLastError && (
                    <div className="text-[10px] text-red-300">
                      Telegram Error (attempt {n.telegramAttempts}): {n.telegramLastError}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'REPORTS' && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-hidden">
          {reports6h.length === 0 ? (
            <div className="p-6 text-center text-[#94a3b8]">
              No completed 6-hour reports recorded yet. Reports generate automatically every 6 hours (Asia/Dhaka).
            </div>
          ) : (
            <div className="divide-y divide-[#151e2e] max-h-64 overflow-y-auto">
              {reports6h.map((r) => (
                <div key={r.id} className="p-3 space-y-2 font-mono text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[#f8fafc] font-semibold">{r.periodLabelBdt}</span>
                    <span className={`px-1.5 py-0.5 rounded border text-[10px] ${telegramBadge(r.telegramStatus)}`}>
                      TG: {r.telegramStatus === 'NOT_CONFIGURED' ? 'NOT CONFIGURED' : r.telegramStatus}
                    </span>
                  </div>
                  <pre className="whitespace-pre-wrap text-[11px] text-[#cbd5e1] bg-[#090d14] border border-[#151e2e] rounded p-2">
                    {r.reportText}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {subTab === 'LIFECYCLE' && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-hidden">
          {trackedSignals.length === 0 ? (
            <div className="p-6 text-center text-[#94a3b8]">
              No validated SHORT signals currently tracked.
            </div>
          ) : (
            <div className="divide-y divide-[#151e2e] max-h-64 overflow-y-auto font-mono text-[11px]">
              {trackedSignals.map((sig) => (
                <div key={sig.signalId} className="p-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      {sig.status === 'TP_HIT' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      ) : sig.status === 'SL_HIT' ? (
                        <XCircle className="w-3.5 h-3.5 text-red-400" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-amber-300" />
                      )}
                      <span className="text-[#f8fafc] font-semibold">
                        {sig.symbol} · {sig.timeframe} ({sig.signalId})
                      </span>
                      <span className="text-[10px] text-[#94a3b8]">
                        EP {sig.entryPrice} (Zone {sig.entryZoneLow}–{sig.entryZoneHigh})
                      </span>
                    </div>
                    <div className="text-[10px] text-[#94a3b8]">
                      Created: {formatBdt(sig.createdAtMs)}
                      {sig.epHitAtMs ? ` · EP HIT: ${formatBdt(sig.epHitAtMs)} @ ${sig.epHitPrice}` : ' · Waiting Entry Zone'}
                      {sig.closedAtMs ? ` · Closed: ${formatBdt(sig.closedAtMs)} @ ${sig.exitPrice}` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <div
                      className={`font-semibold ${
                        sig.netMarginPnlPct > 0
                          ? 'text-emerald-400'
                          : sig.netMarginPnlPct < 0
                            ? 'text-red-400'
                            : 'text-[#e6edf5]'
                      }`}
                    >
                      {sig.netPnlUsd >= 0 ? '+' : ''}${sig.netPnlUsd.toFixed(2)} ({sig.netMarginPnlPct >= 0 ? '+' : ''}
                      {sig.netMarginPnlPct.toFixed(2)}% margin)
                    </div>
                    <div className="text-[10px] text-[#94a3b8]">
                      {sig.status} · {sig.recommendedLeverage}x · Margin ${sig.allocatedMarginUsd}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
