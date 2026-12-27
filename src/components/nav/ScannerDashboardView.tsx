import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Play,
  Radar,
  RefreshCw,
  Search,
  Square,
  Zap,
} from 'lucide-react';
import type { ScannerStateSnapshot } from '../../types/trading.ts';
import type { ScannerUniversePage, ScannerUniverseQuery } from '../../hooks/useScannerState.ts';

interface ScannerDashboardViewProps {
  state: ScannerStateSnapshot | null;
  offline: boolean;
  universe: ScannerUniversePage;
  query: ScannerUniverseQuery;
  loading: boolean;
  error: string | null;
  onUpdateQuery: (patch: Partial<ScannerUniverseQuery>) => void;
  onRefresh: () => void;
  onControl: (action: 'START' | 'STOP' | 'RUN_NOW' | 'REFRESH_UNIVERSE') => Promise<boolean>;
  onBack: () => void;
}

function fmtUsdCompact(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '$0';
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

function fmtTime(epochMs: number | null): string {
  if (!epochMs) return '—';
  return new Date(epochMs).toISOString().slice(11, 19) + ' UTC';
}

function statusBadgeClass(status: string) {
  if (status === 'RUNNING' || status === 'LIVE' || status === 'VALIDATED' || status === 'IDLE') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40';
  }
  if (status === 'REST_POLLING' || status === 'SCANNING' || status === 'BUSY' || status === 'QUALIFIED') {
    return 'bg-sky-500/15 text-sky-300 border-sky-500/40';
  }
  if (status === 'DELAYED' || status === 'STALE' || status === 'PENDING' || status === 'RESTARTING') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/40';
  }
  if (
    status === 'DISCONNECTED' ||
    status === 'DATA_UNAVAILABLE' ||
    status === 'FAILED' ||
    status === 'OFFLINE' ||
    status === 'SCANNER OFFLINE'
  ) {
    return 'bg-red-500/15 text-red-300 border-red-500/40';
  }
  return 'bg-slate-800 text-[#94a3b8] border-[#334155]';
}

export function ScannerDashboardView({
  state,
  offline,
  universe,
  query,
  loading,
  error,
  onUpdateQuery,
  onRefresh,
  onControl,
  onBack,
}: ScannerDashboardViewProps) {
  const effectiveStatus = offline ? 'SCANNER OFFLINE' : state?.status ?? 'OFFLINE';

  return (
    <div className="h-full overflow-y-auto bg-[#080c13] p-3 lg:p-5 pb-20 lg:pb-6 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-1.5 rounded bg-[#0f1622] border border-[#1e293b] text-[#94a3b8] hover:text-white cursor-pointer"
            title="Back to Home"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <Radar className="w-4 h-4 text-[#38bdf8]" />
              <h1 className="font-display text-lg lg:text-xl font-bold text-[#f8fafc]">
                24/7 Autonomous Market Scanner
              </h1>
              <span className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${statusBadgeClass(effectiveStatus)}`}>
                {effectiveStatus}
              </span>
            </div>
            <p className="text-xs font-mono text-[#94a3b8]">
              6-Exchange USDT Perpetual Universe · Executed-Trade WS Streams + REST OHLCV History · Auto-execution OFF
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          {!state?.running || offline ? (
            <button
              type="button"
              disabled={loading || offline}
              onClick={() => void onControl('START')}
              className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white flex items-center gap-1 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" /> Start
            </button>
          ) : (
            <button
              type="button"
              disabled={loading}
              onClick={() => void onControl('STOP')}
              className="px-2.5 py-1.5 rounded bg-red-600/80 hover:bg-red-600 disabled:opacity-40 text-white flex items-center gap-1 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" /> Stop
            </button>
          )}
          <button
            type="button"
            disabled={loading || offline}
            onClick={() => void onControl('RUN_NOW')}
            className="px-2.5 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-40 text-white flex items-center gap-1 cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" /> Run Cycle
          </button>
          <button
            type="button"
            disabled={loading || offline}
            onClick={() => void onControl('REFRESH_UNIVERSE')}
            className="px-2.5 py-1.5 rounded bg-[#0f1622] border border-[#1e293b] text-[#e6edf5] hover:bg-[#172235] disabled:opacity-40 cursor-pointer"
          >
            Refresh Pairs
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            className="p-2 rounded bg-[#0f1622] border border-[#1e293b] text-[#94a3b8] hover:text-white cursor-pointer"
            title="Refresh View"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="p-2.5 rounded border border-red-500/40 bg-red-950/50 font-mono text-xs text-red-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Coverage Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
        {[
          { label: 'Discovered', value: state?.totalDiscoveredPairs ?? 0, color: 'text-[#f8fafc]' },
          { label: 'Eligible', value: state?.totalEligiblePairs ?? 0, color: 'text-sky-300' },
          { label: 'Scanned', value: state?.scannedPairs ?? 0, color: 'text-emerald-300' },
          { label: 'Pending', value: state?.pendingPairs ?? 0, color: 'text-amber-300' },
          { label: 'Failed', value: state?.failedPairs ?? 0, color: 'text-red-400' },
          { label: 'Qualified', value: state?.qualifiedOpportunities ?? 0, color: 'text-sky-400' },
          { label: 'Validated', value: state?.validatedSignalsCount ?? 0, color: 'text-emerald-400' },
          { label: 'New Listings', value: state?.newListingsDetected ?? 0, color: 'text-purple-300' },
        ].map((k) => (
          <div key={k.label} className="bg-[#0f1622] border border-[#1e293b] rounded-md p-2.5">
            <div className="text-[10px] font-mono text-[#94a3b8] uppercase">{k.label}</div>
            <div className={`text-lg font-mono font-bold tabular-nums mt-0.5 ${k.color}`}>
              {k.value}
            </div>
          </div>
        ))}
      </div>

      {/* Timing & Resource Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 font-mono text-xs">
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-md p-3 space-y-1">
          <div className="text-[10px] text-[#64748b] uppercase">Cycle Timing</div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">Last Started:</span>
            <span className="text-[#e6edf5]">{fmtTime(state?.lastScanStartedAtMs ?? null)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">Last Completed:</span>
            <span className="text-[#e6edf5]">{fmtTime(state?.lastScanCompletedAtMs ?? null)}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">Next Scheduled:</span>
            <span className="text-[#38bdf8]">{fmtTime(state?.nextScanAtMs ?? null)}</span>
          </div>
        </div>

        <div className="bg-[#0f1622] border border-[#1e293b] rounded-md p-3 space-y-1">
          <div className="text-[10px] text-[#64748b] uppercase">Performance</div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">Cycles Completed:</span>
            <span className="text-[#e6edf5]">{state?.totalCyclesCompleted ?? 0}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">Last / Avg Duration:</span>
            <span className="text-[#e6edf5]">
              {state?.lastCycleDurationMs ?? 0}ms / {state?.averageCycleDurationMs ?? 0}ms
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">Data Freshness:</span>
            <span className="text-[#e6edf5]">
              {state?.dataFreshnessMs !== null && state?.dataFreshnessMs !== undefined
                ? `${Math.round(state.dataFreshnessMs / 1000)}s ago`
                : '—'}
            </span>
          </div>
        </div>

        <div className="bg-[#0f1622] border border-[#1e293b] rounded-md p-3 space-y-1">
          <div className="text-[10px] text-[#64748b] uppercase flex items-center gap-1">
            <Cpu className="w-3 h-3" /> Process Resources
          </div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">RSS / Heap Memory:</span>
            <span className="text-[#e6edf5]">
              {state?.memoryRssMb ?? 0} MB / {state?.heapUsedMb ?? 0} MB
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">CPU User / System:</span>
            <span className="text-[#e6edf5]">
              {state?.cpuUserMs ?? 0}ms / {state?.cpuSystemMs ?? 0}ms
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#94a3b8]">Workers Active:</span>
            <span className="text-[#e6edf5]">{state?.workers.length ?? 0}</span>
          </div>
        </div>
      </div>

      {/* Exchange Health & Worker Pool */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <section className="xl:col-span-2 bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden">
          <div className="px-3 py-2 border-b border-[#1e293b] font-display text-sm font-semibold text-[#f8fafc]">
            Exchange Connections ({state?.exchanges.length ?? 6})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="bg-[#090d14] text-[#64748b] border-b border-[#1e293b]">
                <tr>
                  <th className="px-3 py-2">Exchange</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Mode</th>
                  <th className="px-2 py-2 text-right">Eligible</th>
                  <th className="px-2 py-2 text-right">Scanned</th>
                  <th className="px-2 py-2 text-right">Failed</th>
                  <th className="px-2 py-2 text-right">Rate Lim</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151e2e]">
                {(state?.exchanges ?? []).map((ex) => (
                  <tr key={ex.exchange} className="hover:bg-[#141d2c]">
                    <td className="px-3 py-2 text-[#f8fafc] font-semibold">
                      {ex.displayName}
                      {ex.lastError && (
                        <div className="text-[10px] text-red-300 font-normal truncate max-w-[220px]">
                          {ex.lastError}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${statusBadgeClass(ex.status)}`}>
                        {ex.status}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-[#94a3b8] text-[10px]">
                      {ex.feedMode === 'WS_FIRST_REST_FALLBACK' ? 'WS+REST' : 'REST'}
                    </td>
                    <td className="px-2 py-2 text-right text-sky-300">{ex.eligiblePairs}</td>
                    <td className="px-2 py-2 text-right text-emerald-300">{ex.scannedPairs}</td>
                    <td className="px-2 py-2 text-right text-red-400">{ex.failedPairs}</td>
                    <td className="px-2 py-2 text-right text-[#cbd5e1]">{ex.rateLimitRemainingPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden">
          <div className="px-3 py-2 border-b border-[#1e293b] font-display text-sm font-semibold text-[#f8fafc] flex items-center gap-1.5">
            <Activity className="w-4 h-4 text-[#38bdf8]" /> Worker Pool Health
          </div>
          <div className="divide-y divide-[#151e2e] font-mono text-[11px]">
            {(state?.workers ?? []).map((w) => (
              <div key={w.workerId} className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[#f8fafc] font-semibold">
                    Worker #{w.workerId}{' '}
                    <span className="text-[#64748b] font-normal">
                      {w.currentSymbol ?? 'Idle'}
                    </span>
                  </div>
                  <div className="text-[10px] text-[#94a3b8]">
                    Done: {w.processedCount} · Err: {w.errorCount} · Restarts: {w.restartCount}
                  </div>
                </div>
                <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold shrink-0 ${statusBadgeClass(w.status)}`}>
                  {w.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Executed Trade WebSocket Streams */}
      {state?.tradeWs && state.tradeWs.length > 0 && (
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden">
          <div className="px-3 py-2 border-b border-[#1e293b] flex flex-wrap items-center justify-between gap-2">
            <span className="font-display text-sm font-semibold text-[#f8fafc] flex items-center gap-1.5">
              <Zap className="w-4 h-4 text-emerald-400" /> Executed Trade WebSocket Streams ({state.tradeWs.length} Exchanges)
            </span>
            <span className="font-mono text-[10px] text-[#94a3b8]">
              Aggressor side strictly from exchange trade payloads · Zero candle-direction inference
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="bg-[#090d14] text-[#64748b] border-b border-[#1e293b]">
                <tr>
                  <th className="px-3 py-2">Exchange</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2 text-right">Subs</th>
                  <th className="px-2 py-2 text-right">Active</th>
                  <th className="px-2 py-2 text-right">Trades</th>
                  <th className="px-2 py-2 text-right">Dupes</th>
                  <th className="px-2 py-2 text-right">Rej</th>
                  <th className="px-2 py-2 text-right">Gaps</th>
                  <th className="px-2 py-2 text-right">Reconn</th>
                  <th className="px-2 py-2 text-right">Freshness</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151e2e]">
                {state.tradeWs.map((ws) => (
                  <tr key={ws.exchange} className="hover:bg-[#141d2c]">
                    <td className="px-3 py-2 text-[#f8fafc] font-semibold">
                      <div>{ws.exchange}</div>
                      <div className="text-[10px] text-[#64748b] font-normal truncate max-w-[260px]">
                        {ws.feedUrl}
                      </div>
                      {ws.lastError && (
                        <div className="text-[10px] text-red-300 font-normal truncate max-w-[260px]">
                          {ws.lastError}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${statusBadgeClass(ws.status)}`}>
                        {ws.status}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-right text-[#cbd5e1] tabular-nums">
                      {ws.subscribedCount}/{ws.subscriptionLimit}
                    </td>
                    <td className="px-2 py-2 text-right text-sky-300 tabular-nums">
                      {ws.activePairsWithTrades}
                    </td>
                    <td className="px-2 py-2 text-right text-emerald-300 tabular-nums font-semibold">
                      {ws.receivedTradeCount}
                    </td>
                    <td className="px-2 py-2 text-right text-[#94a3b8] tabular-nums">
                      {ws.duplicateTradeCount}
                    </td>
                    <td className="px-2 py-2 text-right text-amber-300 tabular-nums">
                      {ws.rejectedTradeCount}
                    </td>
                    <td className="px-2 py-2 text-right text-amber-300 tabular-nums">
                      {ws.sequenceGapCount}
                    </td>
                    <td className="px-2 py-2 text-right text-[#cbd5e1] tabular-nums">
                      {ws.reconnectCount}
                    </td>
                    <td className="px-2 py-2 text-right text-[#cbd5e1] tabular-nums">
                      {ws.dataFreshnessMs !== null ? `${Math.round(ws.dataFreshnessMs / 1000)}s` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Market Universe Explorer */}
      <section className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden">
        <div className="p-3 border-b border-[#1e293b] flex flex-wrap items-center justify-between gap-2">
          <span className="font-display text-sm font-semibold text-[#f8fafc]">
            Market Universe ({universe.total} pairs matching)
          </span>
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2 top-2" />
              <input
                type="text"
                placeholder="Search symbol..."
                value={query.search}
                onChange={(e) => onUpdateQuery({ search: e.target.value })}
                className="pl-7 pr-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5] w-36"
              />
            </div>
            <select
              value={query.exchange}
              onChange={(e) => onUpdateQuery({ exchange: e.target.value })}
              className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
            >
              <option value="ALL">All Exchanges</option>
              <option value="BINANCE_FUTURES">Binance Futures</option>
              <option value="BYBIT_PERP">Bybit Perp</option>
              <option value="OKX_SWAP">OKX Swap</option>
              <option value="BITGET_FUTURES">Bitget USDT-M</option>
              <option value="GATEIO_FUTURES">Gate.io Futures</option>
              <option value="BINGX_SWAP">BingX Swap</option>
            </select>
            <select
              value={query.status}
              onChange={(e) => onUpdateQuery({ status: e.target.value })}
              className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
            >
              <option value="ALL">All Statuses</option>
              <option value="ELIGIBLE">Eligible Only</option>
              <option value="VALIDATED">Validated Signals</option>
              <option value="QUALIFIED">Qualified (65+)</option>
              <option value="SCANNED">Scanned</option>
              <option value="PENDING">Pending</option>
              <option value="FAILED">Failed</option>
              <option value="DELISTED">Delisted</option>
            </select>
            <label className="flex items-center gap-1.5 text-[11px] text-[#cbd5e1] cursor-pointer">
              <input
                type="checkbox"
                checked={query.newListingsOnly}
                onChange={(e) => onUpdateQuery({ newListingsOnly: e.target.checked })}
                className="accent-[#3b82f6]"
              />
              <span>New only</span>
            </label>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-[11px]">
            <thead className="bg-[#090d14] text-[#64748b] border-b border-[#1e293b]">
              <tr>
                <th className="px-3 py-2">Symbol</th>
                <th className="px-2 py-2">Exchange</th>
                <th className="px-2 py-2 text-right">Price</th>
                <th className="px-2 py-2 text-right">24h Vol</th>
                <th className="px-2 py-2 text-right">Liquidity</th>
                <th className="px-2 py-2 text-right">Volat %</th>
                <th className="px-2 py-2 text-right">Score</th>
                <th className="px-2 py-2 text-right">KER / Hurst</th>
                <th className="px-2 py-2">Scan Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#151e2e]">
              {universe.items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-[#94a3b8]">
                    {offline ? 'Scanner backend is offline.' : 'No market pairs match the current filter.'}
                  </td>
                </tr>
              ) : (
                universe.items.map((row) => (
                  <tr key={row.key} className="hover:bg-[#141d2c]">
                    <td className="px-3 py-2 font-bold text-[#f8fafc]">
                      {row.symbol}
                      {row.isNewListing && (
                        <span className="ml-1.5 text-[9px] text-purple-300 border border-purple-500/40 px-1 rounded">
                          NEW
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-[#94a3b8] text-[10px]">{row.exchange}</td>
                    <td className="px-2 py-2 text-right text-[#e6edf5] tabular-nums">
                      {row.lastPrice > 0 ? row.lastPrice : '—'}
                    </td>
                    <td className="px-2 py-2 text-right text-[#cbd5e1] tabular-nums">
                      {fmtUsdCompact(row.quoteVolume24hUsd)}
                    </td>
                    <td className="px-2 py-2 text-right text-[#cbd5e1] tabular-nums">
                      {fmtUsdCompact(row.liquidityScoreUsd)}
                    </td>
                    <td className="px-2 py-2 text-right text-[#cbd5e1] tabular-nums">
                      {row.volatility24hPct.toFixed(2)}%
                    </td>
                    <td className="px-2 py-2 text-right font-semibold text-sky-300 tabular-nums">
                      {row.lastScore !== null ? row.lastScore : '—'}
                    </td>
                    <td className="px-2 py-2 text-right text-[#94a3b8] tabular-nums text-[10px]">
                      {row.lastKer !== null ? row.lastKer.toFixed(2) : '—'} /{' '}
                      {row.lastHurst !== null ? row.lastHurst.toFixed(2) : '—'}
                    </td>
                    <td className="px-2 py-2">
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${statusBadgeClass(row.lastScanStatus)}`}>
                        {row.lastScanStatus}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-3 py-2 border-t border-[#1e293b] flex items-center justify-between font-mono text-[11px] text-[#94a3b8]">
          <span>
            Page {universe.page} / {universe.totalPages} ({universe.total} pairs)
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={universe.page <= 1}
              onClick={() => onUpdateQuery({ page: universe.page - 1 })}
              className="p-1.5 rounded bg-[#090d14] border border-[#1e293b] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={universe.page >= universe.totalPages}
              onClick={() => onUpdateQuery({ page: universe.page + 1 })}
              className="p-1.5 rounded bg-[#090d14] border border-[#1e293b] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>

      {/* Recent Errors */}
      {state && state.recentErrors.length > 0 && (
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md overflow-hidden">
          <div className="px-3 py-2 border-b border-[#1e293b] font-display text-sm font-semibold text-red-300 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" /> Recent Scanner Errors ({state.recentErrors.length})
          </div>
          <div className="divide-y divide-[#151e2e] max-h-56 overflow-y-auto font-mono text-[11px]">
            {state.recentErrors.slice(0, 20).map((err) => (
              <div key={err.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-red-300 font-semibold">[{err.exchange}]</span>{' '}
                  {err.symbol && <span className="text-[#f8fafc]">{err.symbol} </span>}
                  <span className="text-[#64748b]">({err.stage})</span>{' '}
                  <span className="text-[#cbd5e1]">{err.message}</span>
                </div>
                <span className="text-[10px] text-[#64748b] shrink-0">{fmtTime(err.createdAtMs)}</span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
