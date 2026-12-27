import { useMemo, useState } from 'react';
import { ChevronLeft, Plus, Search } from 'lucide-react';
import type { ExchangeCode, MarketWatchlistItem } from '../../types/trading.ts';

interface LeftWatchlistSidebarProps {
  items: MarketWatchlistItem[];
  selectedSymbol: string;
  selectedExchange: ExchangeCode;
  width: number;
  onSelectSymbol: (symbol: string, exchange: ExchangeCode) => void;
  onOpenInNewTab: (symbol: string, exchange: ExchangeCode) => void;
  onCollapse: () => void;
}

export function LeftWatchlistSidebar({
  items,
  selectedSymbol,
  selectedExchange,
  width,
  onSelectSymbol,
  onOpenInNewTab,
  onCollapse,
}: LeftWatchlistSidebarProps) {
  const [query, setQuery] = useState('');
  const [exchangeFilter, setExchangeFilter] = useState<'ALL' | ExchangeCode>('ALL');

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return items.filter((item) => {
      const mQ = q === '' || item.symbol.includes(q);
      const mE = exchangeFilter === 'ALL' || item.exchange === exchangeFilter;
      return mQ && mE;
    });
  }, [items, query, exchangeFilter]);

  return (
    <aside
      style={{ width }}
      className="h-full max-w-full bg-[#0b1019] border-r border-[#1e293b] flex flex-col shrink-0 overflow-hidden select-none"
    >
      <div className="min-h-9 lg:h-8 px-2.5 border-b border-[#1e293b] flex items-center justify-between">
        <span className="font-display text-xs font-semibold text-[#f8fafc]">Watchlist</span>
        <button
          type="button"
          title="Collapse Watchlist"
          onClick={onCollapse}
          className="p-1.5 lg:p-1 rounded text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-2 border-b border-[#1e293b] space-y-1.5">
        <div className="relative">
          <Search className="w-3 h-3 text-[#64748b] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter pair..."
            className="w-full pl-6 pr-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[11px] font-mono text-[#e6edf5] placeholder:text-[#64748b] focus:outline-none focus:border-[#3b82f6]"
          />
        </div>
        <div className="grid grid-cols-3 gap-0.5 p-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[10px] font-mono">
          {(['ALL', 'BINANCE_FUTURES', 'BYBIT_PERP'] as const).map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => setExchangeFilter(ex)}
              className={`py-0.5 rounded cursor-pointer ${
                exchangeFilter === ex ? 'bg-[#1e293b] text-[#e6edf5]' : 'text-[#64748b] hover:text-[#e6edf5]'
              }`}
            >
              {ex === 'ALL' ? 'All' : ex === 'BINANCE_FUTURES' ? 'BN' : 'BY'}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-[#151e2e]">
        {filtered.map((item) => {
          const isAct = item.symbol === selectedSymbol && item.exchange === selectedExchange;
          return (
            <div
              key={`${item.exchange}-${item.symbol}`}
              onClick={() => onSelectSymbol(item.symbol, item.exchange)}
              className={`px-2.5 py-2 flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
                isAct ? 'bg-[#172235]' : 'hover:bg-[#111927]'
              }`}
            >
              <div className="min-w-0">
                <div className="font-mono text-[11px] font-semibold text-[#e6edf5] truncate">{item.symbol}</div>
                <div className="font-mono text-[10px] text-[#64748b] truncate">
                  {item.exchange === 'BINANCE_FUTURES' ? 'Binance' : 'Bybit'} · CVD {item.cvdBias}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="text-right font-mono text-[11px]">
                  <div className="text-[#e6edf5]">
                    {item.lastPrice !== null ? item.lastPrice.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '--'}
                  </div>
                  <div
                    className={`text-[10px] ${
                      item.change24hPct === null
                        ? 'text-[#64748b]'
                        : item.change24hPct < 0
                          ? 'text-red-400'
                          : 'text-emerald-400'
                    }`}
                  >
                    {item.change24hPct !== null
                      ? `${item.change24hPct >= 0 ? '+' : ''}${item.change24hPct.toFixed(2)}%`
                      : item.feedStatus}
                  </div>
                </div>
                <button
                  type="button"
                  title="Open in new tab"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenInNewTab(item.symbol, item.exchange);
                  }}
                  className="p-0.5 rounded text-[#64748b] hover:text-[#e6edf5] hover:bg-[#1e293b] cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        })}
        {filtered.length === 0 && (
          <div className="p-4 text-center text-[11px] text-[#64748b]">No matching pairs.</div>
        )}
      </div>
    </aside>
  );
}
