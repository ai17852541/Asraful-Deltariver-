import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  AnalyticsGroupRow,
  SignalAnalyticsSummary,
  UnifiedSignalArchiveItem,
} from '../../types/trading.ts';
import {
  formatDurationCompact,
  formatPnlUsd,
  formatWinRate,
} from '../../hooks/useUnifiedNavigationData.ts';

interface AnalyticsPerformanceViewProps {
  analytics: SignalAnalyticsSummary | null;
  signals: UnifiedSignalArchiveItem[];
  loading: boolean;
  onRefresh: () => void;
  onOpenSignalDetail: (signalId: string) => void;
}

function GroupTable({ title, rows }: { title: string; rows: AnalyticsGroupRow[] }) {
  return (
    <div className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden">
      <div className="px-3 py-2 border-b border-[#1e293b] font-display text-sm font-semibold text-[#f8fafc]">
        {title}
      </div>
      {rows.length === 0 ? (
        <div className="p-4 text-center font-mono text-xs text-[#94a3b8]">No data recorded yet.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full font-mono text-[11px] text-left">
            <thead className="bg-[#090d14] text-[#64748b] border-b border-[#151e2e]">
              <tr>
                <th className="px-3 py-1.5">Group</th>
                <th className="px-2 py-1.5 text-right">Signals</th>
                <th className="px-2 py-1.5 text-right">EP HIT</th>
                <th className="px-2 py-1.5 text-right">SL HIT</th>
                <th className="px-2 py-1.5 text-right">TP HIT</th>
                <th className="px-2 py-1.5 text-right">Pending</th>
                <th className="px-2 py-1.5 text-right">Win Rate</th>
                <th className="px-3 py-1.5 text-right">Net PnL</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#151e2e]">
              {rows.map((r) => (
                <tr key={r.key} className="hover:bg-[#141d2c]">
                  <td className="px-3 py-1.5 text-[#f8fafc] whitespace-nowrap">{r.label}</td>
                  <td className="px-2 py-1.5 text-right text-[#e6edf5]">{r.totalSignals}</td>
                  <td className="px-2 py-1.5 text-right text-amber-300">{r.epHitCount}</td>
                  <td className="px-2 py-1.5 text-right text-red-400">{r.slHitCount}</td>
                  <td className="px-2 py-1.5 text-right text-emerald-400">{r.tpHitCount}</td>
                  <td className="px-2 py-1.5 text-right text-[#cbd5e1]">{r.pendingCount}</td>
                  <td className="px-2 py-1.5 text-right text-sky-300">{formatWinRate(r.winRatePct)}</td>
                  <td className={`px-3 py-1.5 text-right ${r.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {formatPnlUsd(r.netPnlUsd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function AnalyticsPerformanceView({
  analytics,
  signals,
  loading,
  onRefresh,
  onOpenSignalDetail,
}: AnalyticsPerformanceViewProps) {
  const [section, setSection] = useState<'LIFECYCLE' | 'REPORTS' | 'BREAKDOWN' | 'TIMELINE'>('LIFECYCLE');
  const totals = analytics?.totals;

  return (
    <div className="h-full overflow-y-auto bg-[#080c13] p-3 lg:p-5 pb-20 lg:pb-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-lg lg:text-xl font-bold text-[#f8fafc]">
            Analytics &amp; Lifecycle Audit
          </h1>
          <p className="text-xs font-mono text-[#94a3b8]">
            Single source of truth matching Signal Archive &amp; Notification records · Win Rate = TP / (TP + SL) × 100
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="px-2.5 py-1.5 rounded bg-[#0f1622] border border-[#1e293b] text-xs font-mono text-[#e6edf5] flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Unified Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        {[
          { label: 'Total Signals', val: String(totals?.totalSignals ?? 0), cls: 'text-[#f8fafc]' },
          { label: 'Total EP HIT', val: String(totals?.epHitCount ?? 0), cls: 'text-amber-300' },
          { label: 'Total SL HIT', val: String(totals?.slHitCount ?? 0), cls: 'text-red-400' },
          { label: 'Total TP HIT', val: String(totals?.tpHitCount ?? 0), cls: 'text-emerald-400' },
          { label: 'Total Pending', val: String(totals?.pendingCount ?? 0), cls: 'text-sky-300' },
          { label: 'Win Rate', val: formatWinRate(totals?.winRatePct ?? null), cls: 'text-emerald-300' },
        ].map((m) => (
          <div key={m.label} className="bg-[#0f1622] border border-[#1e293b] rounded-md p-3">
            <div className="text-[10px] font-mono text-[#94a3b8] uppercase">{m.label}</div>
            <div className={`mt-1 text-xl font-mono font-bold tabular-nums ${m.cls}`}>{m.val}</div>
          </div>
        ))}
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap gap-1.5 font-mono text-[11px]">
        {(
          [
            ['LIFECYCLE', 'Signal Lifecycle'],
            ['BREAKDOWN', 'Daily / Exchange / Strategy'],
            ['REPORTS', `6-Hour Reports (${analytics?.reports6h.length ?? 0})`],
            ['TIMELINE', `Event Timeline (${analytics?.eventTimeline.length ?? 0})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSection(key)}
            className={`px-3 py-1.5 rounded border cursor-pointer ${
              section === key
                ? 'bg-[#1d2c44] border-[#3b82f6]/50 text-[#f8fafc] font-semibold'
                : 'bg-[#0f1622] border-[#1e293b] text-[#94a3b8] hover:text-[#e6edf5]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Per-Signal Lifecycle Table */}
      {section === 'LIFECYCLE' && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden">
          {signals.length === 0 ? (
            <div className="p-6 text-center font-mono text-xs text-[#94a3b8]">
              No tracked signals recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full font-mono text-[11px] text-left">
                <thead className="bg-[#090d14] text-[#64748b] border-b border-[#151e2e]">
                  <tr>
                    <th className="px-3 py-2">Signal ID / Symbol</th>
                    <th className="px-2 py-2">Generated (BDT)</th>
                    <th className="px-2 py-2">EP HIT</th>
                    <th className="px-2 py-2">SL HIT</th>
                    <th className="px-2 py-2">TP HIT</th>
                    <th className="px-2 py-2">Entry &rarr; Exit</th>
                    <th className="px-2 py-2 text-right">Net PnL</th>
                    <th className="px-2 py-2 text-right">Duration</th>
                    <th className="px-3 py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#151e2e]">
                  {signals.map((s) => (
                    <tr
                      key={s.signalId}
                      onClick={() => onOpenSignalDetail(s.signalId)}
                      className="hover:bg-[#141d2c] cursor-pointer"
                    >
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="text-[#f8fafc] font-semibold">{s.symbol}</div>
                        <div className="text-[10px] text-[#64748b]">{s.signalId}</div>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap text-[#cbd5e1]">
                        {s.generationDateDdMmYy} {s.generationTimeBdt}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap text-amber-300">
                        {s.epHitAtMs ? `${s.epHitPrice} (${s.epHitTimeBdt})` : '--'}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap text-red-400">
                        {s.slHitAtMs ? `${s.slHitPrice} (${s.slHitTimeBdt})` : '--'}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap text-emerald-400">
                        {s.tpHitAtMs ? `${s.tpHitPrice} (${s.tpHitTimeBdt})` : '--'}
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap text-[#e6edf5]">
                        {s.entryPrice} &rarr; {s.exitPrice ?? 'Open'}
                      </td>
                      <td className={`px-2 py-2 text-right whitespace-nowrap ${s.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {formatPnlUsd(s.netPnlUsd)}
                      </td>
                      <td className="px-2 py-2 text-right whitespace-nowrap text-[#94a3b8]">
                        {formatDurationCompact(s.durationMs)}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap font-bold">
                        <span
                          className={
                            s.currentStatus === 'TP_HIT'
                              ? 'text-emerald-400'
                              : s.currentStatus === 'SL_HIT'
                                ? 'text-red-400'
                                : 'text-amber-300'
                          }
                        >
                          {s.currentStatus}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Breakdowns: Daily, Date-wise, Exchange-wise, Strategy-wise */}
      {section === 'BREAKDOWN' && analytics && (
        <div className="space-y-4">
          <GroupTable title="Daily / Date-Wise Performance (Asia/Dhaka)" rows={analytics.dailyPerformance} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <GroupTable title="Exchange-Wise Performance" rows={analytics.exchangePerformance} />
            <GroupTable title="Strategy-Wise Performance" rows={analytics.strategyPerformance} />
          </div>
        </div>
      )}

      {/* Historical 6-Hour Reports */}
      {section === 'REPORTS' && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-md divide-y divide-[#151e2e]">
          {!analytics || analytics.reports6h.length === 0 ? (
            <div className="p-6 text-center font-mono text-xs text-[#94a3b8]">
              No completed 6-hour performance reports yet.
            </div>
          ) : (
            analytics.reports6h.map((r) => (
              <div key={r.id} className="p-3 space-y-2 font-mono text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[#f8fafc] font-semibold">{r.periodLabelBdt}</span>
                  <span className="text-[#94a3b8]">
                    TG: {r.telegramStatus} · W/R: {formatWinRate(r.winRatePct)}
                  </span>
                </div>
                <pre className="whitespace-pre-wrap bg-[#090d14] border border-[#151e2e] rounded p-2.5 text-[#cbd5e1]">
                  {r.reportText}
                </pre>
              </div>
            ))
          )}
        </div>
      )}

      {/* Signal Event Timeline */}
      {section === 'TIMELINE' && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-md divide-y divide-[#151e2e]">
          {!analytics || analytics.eventTimeline.length === 0 ? (
            <div className="p-6 text-center font-mono text-xs text-[#94a3b8]">
              No signal lifecycle events recorded yet.
            </div>
          ) : (
            analytics.eventTimeline.map((ev) => (
              <button
                key={ev.eventId}
                type="button"
                onClick={() => onOpenSignalDetail(ev.signalId)}
                className="w-full px-3 py-2.5 text-left hover:bg-[#141d2c] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] cursor-pointer"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#38bdf8]">{ev.eventType}</span>
                  <span className="text-[#f8fafc] font-semibold">{ev.symbol}</span>
                  <span className="text-[#64748b]">{ev.signalId}</span>
                  <span className="text-[#94a3b8]">Event: {ev.eventId}</span>
                </div>
                <div className="flex items-center gap-3 text-[10px] text-[#94a3b8]">
                  {ev.detectedPrice !== null && <span className="text-[#e6edf5]">@{ev.detectedPrice}</span>}
                  <span>
                    {ev.dateDdMmYyBdt} {ev.timeBdt}
                  </span>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
