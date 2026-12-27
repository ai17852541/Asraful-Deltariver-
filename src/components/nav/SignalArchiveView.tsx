import { ChevronLeft, ChevronRight, RefreshCw, Search, X } from 'lucide-react';
import type {
  SignalArchiveEvent,
  UnifiedSignalArchiveItem,
} from '../../types/trading.ts';
import type {
  SignalArchiveQueryState,
  SignalArchiveResponse,
  SignalDetailResponse,
} from '../../hooks/useUnifiedNavigationData.ts';
import { formatDurationCompact, formatPnlUsd } from '../../hooks/useUnifiedNavigationData.ts';

interface SignalArchiveViewProps {
  archive: SignalArchiveResponse;
  query: SignalArchiveQueryState;
  selectedDetail: SignalDetailResponse | null;
  loading: boolean;
  onUpdateQuery: (patch: Partial<SignalArchiveQueryState>) => void;
  onSelectSignal: (signalId: string) => void;
  onCloseDetail: () => void;
  onRefresh: () => void;
}

function statusClass(status: string) {
  if (status === 'TP_HIT') return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  if (status === 'SL_HIT') return 'bg-red-500/15 text-red-300 border-red-500/40';
  if (status === 'EP_HIT') return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
}

function EventChip({ event }: { event: SignalArchiveEvent }) {
  return (
    <span className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold ${statusClass(event.eventType)}`}>
      {event.eventType}
    </span>
  );
}

export function SignalArchiveView({
  archive,
  query,
  selectedDetail,
  loading,
  onUpdateQuery,
  onSelectSignal,
  onCloseDetail,
  onRefresh,
}: SignalArchiveViewProps) {
  const sig: UnifiedSignalArchiveItem | null = selectedDetail?.signal ?? null;

  return (
    <div className="h-full overflow-y-auto bg-[#080c13] p-3 lg:p-5 pb-20 lg:pb-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-lg lg:text-xl font-bold text-[#f8fafc]">
            Signal Archive
          </h1>
          <p className="text-xs font-mono text-[#94a3b8]">
            {archive.total} persisted signals · Newest first · Dates in DD-MM-YY (Asia/Dhaka) · Read-only history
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

      {/* Filters Toolbar */}
      <div className="bg-[#0f1622] border border-[#1e293b] rounded-md p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 font-mono text-xs">
        <div className="relative lg:col-span-2">
          <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-2.5" />
          <input
            type="text"
            placeholder="Search symbol or Signal ID..."
            value={query.search}
            onChange={(e) => onUpdateQuery({ search: e.target.value })}
            className="w-full pl-8 pr-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
          />
        </div>

        <select
          aria-label="Filter by Exchange"
          value={query.exchange}
          onChange={(e) => onUpdateQuery({ exchange: e.target.value })}
          className="px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
        >
          <option value="ALL">All Exchanges</option>
          <option value="BINANCE_FUTURES">Binance Futures</option>
          <option value="BYBIT_PERP">Bybit Perpetual</option>
          <option value="OKX_SWAP">OKX Swap</option>
          <option value="BITGET_FUTURES">Bitget USDT-M</option>
          <option value="GATEIO_FUTURES">Gate.io Futures</option>
          <option value="BINGX_SWAP">BingX Swap</option>
        </select>

        <select
          aria-label="Filter by Status"
          value={query.status}
          onChange={(e) => onUpdateQuery({ status: e.target.value })}
          className="px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
        >
          <option value="ALL">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="EP_HIT">Has EP HIT</option>
          <option value="SL_HIT">SL HIT (Closed)</option>
          <option value="TP_HIT">TP HIT (Closed)</option>
        </select>

        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="date"
            aria-label="Date From (BDT)"
            value={query.dateFrom}
            onChange={(e) => onUpdateQuery({ dateFrom: e.target.value })}
            className="px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5] text-[11px]"
          />
          <input
            type="date"
            aria-label="Date To (BDT)"
            value={query.dateTo}
            onChange={(e) => onUpdateQuery({ dateTo: e.target.value })}
            className="px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5] text-[11px]"
          />
        </div>
      </div>

      {/* Main Content: Responsive Cards / Desktop Table */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-start">
        <div className={`${sig ? 'xl:col-span-2' : 'xl:col-span-3'} bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden`}>
          {archive.items.length === 0 ? (
            <div className="p-8 text-center font-mono text-xs text-[#94a3b8]">
              No matching signals found in the archive.
            </div>
          ) : (
            <div className="divide-y divide-[#151e2e]">
              {archive.items.map((item) => {
                const isSelected = sig?.signalId === item.signalId;
                return (
                  <button
                    key={item.signalId}
                    type="button"
                    onClick={() => onSelectSignal(item.signalId)}
                    className={`w-full p-3 text-left transition-colors cursor-pointer space-y-2 ${
                      isSelected ? 'bg-[#172235]' : 'hover:bg-[#141d2c]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                        <span className="font-bold text-[#f8fafc]">{item.symbol}</span>
                        <span className="text-[11px] text-[#94a3b8]">
                          {(() => {
                            const ex = item.sourceExchange ?? item.exchange;
                            if (ex === 'BINANCE_FUTURES') return 'Binance';
                            if (ex === 'BYBIT_PERP') return 'Bybit';
                            if (ex === 'OKX_SWAP') return 'OKX';
                            if (ex === 'BITGET_FUTURES') return 'Bitget';
                            if (ex === 'GATEIO_FUTURES') return 'Gate.io';
                            if (ex === 'BINGX_SWAP') return 'BingX';
                            return ex;
                          })()}
                        </span>
                        <span className="text-red-300 font-semibold">{item.direction}</span>
                        <span className="text-sky-300">{item.timeframe}</span>
                        <span className="text-[11px] text-[#64748b]">{item.signalId}</span>
                      </div>
                      <div className="flex items-center gap-1.5 font-mono text-[10px]">
                        {item.hasEpHit && item.currentStatus === 'PENDING' && (
                          <span className={`px-1.5 py-0.5 rounded border font-bold ${statusClass('EP_HIT')}`}>
                            EP HIT
                          </span>
                        )}
                        <span className={`px-1.5 py-0.5 rounded border font-bold ${statusClass(item.currentStatus)}`}>
                          {item.currentStatus}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 font-mono text-[11px]">
                      <div>
                        <span className="text-[#64748b] block text-[10px]">EP / Entry Zone</span>
                        <span className="text-[#e6edf5]">
                          {item.entryPrice} ({item.entryZoneLow}–{item.entryZoneHigh})
                        </span>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[10px]">Stop Loss</span>
                        <span className="text-red-300">{item.stopLoss}</span>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[10px]">Take Profit</span>
                        <span className="text-emerald-300">
                          {item.takeProfit1}
                          {item.takeProfit2 ? ` / ${item.takeProfit2}` : ''}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[10px]">Confidence</span>
                        <span className="text-[#e6edf5]">
                          {item.calibratedConfidencePct}% ({item.compositeScore})
                        </span>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[10px]">Date (DD-MM-YY)</span>
                        <span className="text-[#e6edf5]">{item.generationDateDdMmYy}</span>
                      </div>
                      <div>
                        <span className="text-[#64748b] block text-[10px]">Time (Asia/Dhaka)</span>
                        <span className="text-[#e6edf5]">{item.generationTimeBdt}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <div className="flex flex-wrap items-center gap-1">
                        {item.events.length === 0 ? (
                          <span className="text-[10px] font-mono text-[#64748b]">No event records</span>
                        ) : (
                          item.events.map((ev) => <EventChip key={ev.eventId} event={ev} />)
                        )}
                      </div>
                      <span
                        className={`font-mono text-[11px] font-semibold ${
                          item.netPnlUsd > 0
                            ? 'text-emerald-400'
                            : item.netPnlUsd < 0
                              ? 'text-red-400'
                              : 'text-[#94a3b8]'
                        }`}
                      >
                        {formatPnlUsd(item.netPnlUsd)} ({item.netMarginPnlPct >= 0 ? '+' : ''}
                        {item.netMarginPnlPct.toFixed(2)}%)
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          <div className="px-3 py-2 border-t border-[#1e293b] flex items-center justify-between font-mono text-[11px] text-[#94a3b8]">
            <span>
              Page {archive.page} / {archive.totalPages} ({archive.total} total)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={archive.page <= 1}
                onClick={() => onUpdateQuery({ page: archive.page - 1 })}
                className="p-1.5 rounded bg-[#090d14] border border-[#1e293b] disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={archive.page >= archive.totalPages}
                onClick={() => onUpdateQuery({ page: archive.page + 1 })}
                className="p-1.5 rounded bg-[#090d14] border border-[#1e293b] disabled:opacity-40 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Signal Detail View */}
        {sig && (
          <aside className="bg-[#0f1622] border border-[#38bdf8]/40 rounded-md p-3.5 space-y-3 font-mono text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-[#1e293b] pb-2">
              <div>
                <div className="font-display text-sm font-bold text-[#f8fafc]">
                  {sig.symbol} · {sig.direction} ({sig.timeframe})
                </div>
                <div className="text-[11px] text-[#94a3b8] break-all">{sig.signalId}</div>
              </div>
              <button
                type="button"
                aria-label="Close signal detail"
                onClick={onCloseDetail}
                className="p-1 text-[#94a3b8] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div>
                <span className="text-[#64748b] block text-[10px]">Current Status</span>
                <span className={`inline-block mt-0.5 px-1.5 py-0.5 rounded border font-bold ${statusClass(sig.currentStatus)}`}>
                  {sig.currentStatus}
                </span>
              </div>
              <div>
                <span className="text-[#64748b] block text-[10px]">Duration</span>
                <span className="text-[#f8fafc]">{formatDurationCompact(sig.durationMs)}</span>
              </div>
              <div>
                <span className="text-[#64748b] block text-[10px]">Strategy</span>
                <span className="text-[#e6edf5]">{sig.strategyVersion}</span>
              </div>
              <div>
                <span className="text-[#64748b] block text-[10px]">Leverage / Margin</span>
                <span className="text-[#e6edf5]">
                  {sig.recommendedLeverage}x · ${sig.allocatedMarginUsd}
                </span>
              </div>
              <div>
                <span className="text-[#64748b] block text-[10px]">Entry / Exit Price</span>
                <span className="text-[#e6edf5]">
                  {sig.entryPrice} &rarr; {sig.exitPrice ?? 'Open'}
                </span>
              </div>
              <div>
                <span className="text-[#64748b] block text-[10px]">Net PnL</span>
                <span className={sig.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                  {formatPnlUsd(sig.netPnlUsd)} ({sig.netMarginPnlPct.toFixed(2)}%)
                </span>
              </div>
            </div>

            <div className="space-y-1.5 border-t border-[#1e293b] pt-2.5">
              <div className="text-[11px] font-semibold text-[#f8fafc]">
                Lifecycle Event History ({selectedDetail?.events.length ?? 0})
              </div>
              {selectedDetail && selectedDetail.events.length > 0 ? (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {selectedDetail.events.map((ev) => (
                    <div
                      key={ev.eventId}
                      className="bg-[#090d14] border border-[#151e2e] rounded p-2 space-y-1 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <EventChip event={ev} />
                        <span className="text-[10px] text-[#94a3b8]">
                          {ev.dateDdMmYyBdt} {ev.timeBdt}
                        </span>
                      </div>
                      <div className="text-[#cbd5e1]">
                        Event ID: <span className="text-[#94a3b8]">{ev.eventId}</span>
                      </div>
                      {ev.detectedPrice !== null && (
                        <div className="text-[#e6edf5]">Detected Price: {ev.detectedPrice}</div>
                      )}
                      {ev.netPnlUsd !== null && (
                        <div className={ev.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                          Net PnL: {formatPnlUsd(ev.netPnlUsd)} ({ev.netMarginPnlPct?.toFixed(2)}%)
                        </div>
                      )}
                      <div className="text-[10px] text-[#64748b]">TG: {ev.telegramStatus}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-[#94a3b8]">
                  No lifecycle event records attached to this signal.
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
