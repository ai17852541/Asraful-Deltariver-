import { useCallback, useEffect, useState } from 'react';
import { Calendar, Layers, RefreshCw } from 'lucide-react';

interface EconomicEventClient {
  id: string;
  title: string;
  country: string;
  dateIso: string;
  timestampMs: number;
  bdtLabel: string;
  impact: 'HIGH' | 'MEDIUM' | 'LOW' | 'HOLIDAY';
  forecast: string;
  previous: string;
}

interface EconomicCalendarResponse {
  status: 'LIVE' | 'DATA_UNAVAILABLE';
  sourceUrl: string;
  fetchedAtMs: number;
  freshnessMs: number;
  events: EconomicEventClient[];
  nextHighImpactEvent: EconomicEventClient | null;
  minutesToNextHighImpact: number | null;
  error: string | null;
}

interface OptionStrikeClient {
  strike: number;
  callOi: number;
  putOi: number;
  totalOi: number;
  painValue: number;
}

interface OptionsOiResponse {
  status: 'LIVE' | 'DATA_UNAVAILABLE';
  source: string;
  sourceUrl: string;
  currency: string;
  symbol: string;
  selectedExpiry: string;
  availableExpiries: string[];
  underlyingPrice: number | null;
  contractCount: number;
  totalCallOi: number;
  totalPutOi: number;
  putCallRatio: number | null;
  maxPainStrike: number | null;
  topCallWalls: OptionStrikeClient[];
  topPutWalls: OptionStrikeClient[];
  fetchedAtMs: number;
  error: string | null;
}

interface EconomicAndOptionsPanelProps {
  symbol: string;
}

function impactBadge(impact: EconomicEventClient['impact']): string {
  if (impact === 'HIGH') return 'bg-red-500/20 text-red-300 border-red-500/40';
  if (impact === 'MEDIUM') return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
  if (impact === 'HOLIDAY') return 'bg-purple-500/20 text-purple-300 border-purple-500/40';
  return 'bg-slate-700/40 text-slate-300 border-slate-600/40';
}

export function EconomicAndOptionsPanel({ symbol }: EconomicAndOptionsPanelProps) {
  const [subTab, setSubTab] = useState<'OPTIONS' | 'CALENDAR'>('OPTIONS');
  const [impactFilter, setImpactFilter] = useState('ALL');
  const [countryFilter, setCountryFilter] = useState('ALL');
  const [expiryFilter, setExpiryFilter] = useState('ALL');

  const [calendar, setCalendar] = useState<EconomicCalendarResponse | null>(null);
  const [options, setOptions] = useState<OptionsOiResponse | null>(null);
  const [loadingCal, setLoadingCal] = useState(false);
  const [loadingOpt, setLoadingOpt] = useState(false);

  const fetchCalendar = useCallback(
    async (refresh = false) => {
      setLoadingCal(true);
      try {
        const qs = new URLSearchParams({
          impact: impactFilter,
          country: countryFilter,
          ...(refresh ? { refresh: '1' } : {}),
        });
        const res = await fetch(`/api/parity/economic-calendar?${qs.toString()}`);
        if (res.ok) setCalendar((await res.json()) as EconomicCalendarResponse);
      } finally {
        setLoadingCal(false);
      }
    },
    [impactFilter, countryFilter]
  );

  const fetchOptions = useCallback(
    async (refresh = false) => {
      setLoadingOpt(true);
      try {
        const qs = new URLSearchParams({
          symbol,
          expiry: expiryFilter,
          ...(refresh ? { refresh: '1' } : {}),
        });
        const res = await fetch(`/api/parity/options-oi?${qs.toString()}`);
        if (res.ok) setOptions((await res.json()) as OptionsOiResponse);
      } finally {
        setLoadingOpt(false);
      }
    },
    [symbol, expiryFilter]
  );

  useEffect(() => {
    void fetchCalendar(false);
  }, [fetchCalendar]);

  useEffect(() => {
    setExpiryFilter('ALL');
  }, [symbol]);

  useEffect(() => {
    void fetchOptions(false);
  }, [fetchOptions]);

  return (
    <div className="space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 font-mono text-[11px]">
          <button
            type="button"
            onClick={() => setSubTab('OPTIONS')}
            className={`px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer ${
              subTab === 'OPTIONS'
                ? 'bg-[#1d2c44] text-[#f8fafc] border border-[#334155]'
                : 'text-[#94a3b8] hover:bg-[#111927]'
            }`}
          >
            <Layers className="w-3 h-3 text-sky-400" />
            <span>Options OI &amp; Levels ({symbol})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('CALENDAR')}
            className={`px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer ${
              subTab === 'CALENDAR'
                ? 'bg-[#1d2c44] text-[#f8fafc] border border-[#334155]'
                : 'text-[#94a3b8] hover:bg-[#111927]'
            }`}
          >
            <Calendar className="w-3 h-3 text-amber-400" />
            <span>Economic Calendar</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void (subTab === 'OPTIONS' ? fetchOptions(true) : fetchCalendar(true))}
          className="px-2 py-1 rounded bg-[#0f1622] border border-[#1e293b] text-[#94a3b8] hover:text-white flex items-center gap-1 font-mono text-[10px] cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${(subTab === 'OPTIONS' ? loadingOpt : loadingCal) ? 'animate-spin' : ''}`} />
          <span>Refresh Live</span>
        </button>
      </div>

      {subTab === 'OPTIONS' ? (
        !options || options.status === 'DATA_UNAVAILABLE' ? (
          <div className="bg-[#0f1622] border border-amber-500/30 rounded p-4 font-mono text-[11px] text-amber-300">
            {options?.error ?? 'Loading live Deribit public options chain...'}
          </div>
        ) : (
          <div className="space-y-2.5 font-mono text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0f1622] border border-[#1e293b] rounded p-2.5">
              <div className="flex flex-wrap items-center gap-4">
                <div>
                  <span className="text-[#64748b]">Source: </span>
                  <span className="text-emerald-400 font-semibold">{options.source} ({options.contractCount} contracts)</span>
                </div>
                <div>
                  <span className="text-[#64748b]">Call OI: </span>
                  <span className="text-emerald-300 font-semibold">{options.totalCallOi.toLocaleString('en-US')}</span>
                </div>
                <div>
                  <span className="text-[#64748b]">Put OI: </span>
                  <span className="text-red-300 font-semibold">{options.totalPutOi.toLocaleString('en-US')}</span>
                </div>
                <div>
                  <span className="text-[#64748b]">P/C Ratio: </span>
                  <span className="text-[#f8fafc] font-semibold">{options.putCallRatio ?? '—'}</span>
                </div>
                <div>
                  <span className="text-[#64748b]">Max Pain: </span>
                  <span className="text-amber-300 font-bold">
                    {options.maxPainStrike !== null ? `$${options.maxPainStrike.toLocaleString('en-US')}` : '—'}
                  </span>
                </div>
              </div>

              <select
                value={expiryFilter}
                onChange={(e) => setExpiryFilter(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              >
                <option value="ALL">All Expiries</option>
                {options.availableExpiries.map((exp) => (
                  <option key={exp} value={exp}>{exp}</option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-hidden">
                <div className="px-3 py-1.5 border-b border-[#1e293b] text-red-300 font-semibold">
                  Top Call OI Walls (Resistance)
                </div>
                <div className="divide-y divide-[#151e2e]">
                  {options.topCallWalls.map((w) => (
                    <div key={`c-${w.strike}`} className="px-3 py-1 flex items-center justify-between">
                      <span className="text-[#f8fafc]">${w.strike.toLocaleString('en-US')}</span>
                      <span className="text-emerald-300">Call {w.callOi.toLocaleString('en-US')}</span>
                      <span className="text-[#64748b]">Put {w.putOi.toLocaleString('en-US')}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-hidden">
                <div className="px-3 py-1.5 border-b border-[#1e293b] text-emerald-300 font-semibold">
                  Top Put OI Walls (Support)
                </div>
                <div className="divide-y divide-[#151e2e]">
                  {options.topPutWalls.map((w) => (
                    <div key={`p-${w.strike}`} className="px-3 py-1 flex items-center justify-between">
                      <span className="text-[#f8fafc]">${w.strike.toLocaleString('en-US')}</span>
                      <span className="text-red-300">Put {w.putOi.toLocaleString('en-US')}</span>
                      <span className="text-[#64748b]">Call {w.callOi.toLocaleString('en-US')}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )
      ) : (
        <div className="space-y-2.5 font-mono text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0f1622] border border-[#1e293b] rounded p-2">
            <div className="flex items-center gap-2">
              <select
                value={impactFilter}
                onChange={(e) => setImpactFilter(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              >
                <option value="ALL">All Impacts</option>
                <option value="HIGH">HIGH Only</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="LOW">LOW</option>
                <option value="HOLIDAY">HOLIDAY</option>
              </select>
              <select
                value={countryFilter}
                onChange={(e) => setCountryFilter(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              >
                <option value="ALL">All Currencies</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="JPY">JPY</option>
                <option value="AUD">AUD</option>
                <option value="CNY">CNY</option>
              </select>
            </div>
            {calendar?.nextHighImpactEvent ? (
              <span className="text-red-300">
                Next HIGH: {calendar.nextHighImpactEvent.country} {calendar.nextHighImpactEvent.title} (in {calendar.minutesToNextHighImpact}m)
              </span>
            ) : (
              <span className="text-[#64748b]">
                {calendar?.status === 'LIVE' ? 'No remaining HIGH events this week' : calendar?.error ?? 'Loading...'}
              </span>
            )}
          </div>

          <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-x-auto max-h-44 overflow-y-auto">
            <table className="w-full text-left">
              <thead className="bg-[#090d14] text-[#64748b] border-b border-[#1e293b]">
                <tr>
                  <th className="px-2.5 py-1.5">Time (BDT)</th>
                  <th className="px-2 py-1.5">CCY</th>
                  <th className="px-2 py-1.5">Impact</th>
                  <th className="px-2 py-1.5">Event</th>
                  <th className="px-2 py-1.5 text-right">Forecast</th>
                  <th className="px-2 py-1.5 text-right">Prev</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151e2e]">
                {(calendar?.events ?? []).slice(0, 60).map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#141d2c]">
                    <td className="px-2.5 py-1 text-[#94a3b8] whitespace-nowrap">{ev.bdtLabel}</td>
                    <td className="px-2 py-1 text-[#f8fafc] font-semibold">{ev.country}</td>
                    <td className="px-2 py-1">
                      <span className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${impactBadge(ev.impact)}`}>
                        {ev.impact}
                      </span>
                    </td>
                    <td className="px-2 py-1 text-[#e6edf5]">{ev.title}</td>
                    <td className="px-2 py-1 text-right text-sky-300">{ev.forecast || '—'}</td>
                    <td className="px-2 py-1 text-right text-[#94a3b8]">{ev.previous || '—'}</td>
                  </tr>
                ))}
                {(calendar?.events ?? []).length === 0 && (
                  <tr>
                    <td colSpan={6} className="p-4 text-center text-[#64748b]">
                      {calendar?.status === 'DATA_UNAVAILABLE'
                        ? calendar.error ?? 'Economic calendar unavailable.'
                        : 'No macro events match the selected filter.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
