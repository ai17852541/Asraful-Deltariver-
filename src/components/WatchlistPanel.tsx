import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { ExchangeCode, MarketWatchlistItem } from '../types/trading.ts';

interface WatchlistPanelProps {
  items: MarketWatchlistItem[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string, exchange: ExchangeCode) => void;
}

export function WatchlistPanel({
  items,
  selectedSymbol,
  onSelectSymbol,
}: WatchlistPanelProps) {
  const [query, setQuery] = useState('');
  const [exchangeFilter, setExchangeFilter] = useState<'ALL' | ExchangeCode>('ALL');

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    return items.filter((item) => {
      const matchesQuery = q === '' || item.symbol.includes(q);
      const matchesExchange = exchangeFilter === 'ALL' || item.exchange === exchangeFilter;
      return matchesQuery && matchesExchange;
    });
  }, [items, query, exchangeFilter]);

  return (
    <div className="flex flex-col bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
      <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between gap-2">
        <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Market Watchlist</h3>
        <span className="font-mono text-xs text-[#64748b]">{filtered.length} pairs</span>
      </div>

      <div className="p-3 border-b border-[#1e293b] space-y-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search USDT perpetual..."
            aria-label="Search market symbols"
            className="w-full pl-8 pr-3 py-1.5 bg-[#090d14] border border-[#1e293b] rounded-md text-xs text-[#e6edf5] placeholder:text-[#64748b] focus:outline-none focus:border-[#3b82f6]"
          />
        </div>

        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#090d14] border border-[#1e293b] rounded-md text-[11px]">
          <button
            type="button"
            onClick={() => setExchangeFilter('ALL')}
            className={`py-1 rounded text-center whitespace-nowrap transition-colors cursor-pointer ${
              exchangeFilter === 'ALL' ? 'bg-[#1e293b] text-[#e6edf5] font-medium' : 'text-[#94a3b8] hover:text-[#e6edf5]'
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setExchangeFilter('BINANCE_FUTURES')}
            className={`py-1 rounded text-center whitespace-nowrap transition-colors cursor-pointer ${
              exchangeFilter === 'BINANCE_FUTURES' ? 'bg-[#1e293b] text-[#e6edf5] font-medium' : 'text-[#94a3b8] hover:text-[#e6edf5]'
            }`}
          >
            Binance
          </button>
          <button
            type="button"
            onClick={() => setExchangeFilter('BYBIT_PERP')}
            className={`py-1 rounded text-center whitespace-nowrap transition-colors cursor-pointer ${
              exchangeFilter === 'BYBIT_PERP' ? 'bg-[#1e293b] text-[#e6edf5] font-medium' : 'text-[#94a3b8] hover:text-[#e6edf5]'
            }`}
          >
            Bybit
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-[#94a3b8]">
          No symbols match "{query}".
        </div>
      ) : (
        <div className="divide-y divide-[#151e2e] max-h-[300px] overflow-y-auto">
          {filtered.map((item) => {
            const active = item.symbol === selectedSymbol;
            return (
              <button
                key={`${item.exchange}-${item.symbol}`}
                type="button"
                onClick={() => onSelectSymbol(item.symbol, item.exchange)}
                className={`w-full px-3.5 py-2.5 flex items-center justify-between text-left transition-colors cursor-pointer ${
                  active ? 'bg-[#172235]' : 'hover:bg-[#131c2b]'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-mono text-xs font-semibold text-[#e6edf5] truncate">
                    {item.symbol}
                  </div>
                  <div className="text-[11px] text-[#64748b] truncate">
                    {item.exchange === 'BINANCE_FUTURES' ? 'Binance Futures' : 'Bybit Perp'}
                  </div>
                </div>
                <div className="text-right font-mono text-xs shrink-0">
                  <div className="text-[#e6edf5]">
                    {item.lastPrice !== null ? item.lastPrice.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '--'}
                  </div>
                  <div
                    className={
                      item.change24hPct === null
                        ? 'text-[#64748b] text-[11px]'
                        : item.change24hPct < 0
                          ? 'text-red-400 text-[11px]'
                          : 'text-emerald-400 text-[11px]'
                    }
                  >
                    {item.change24hPct !== null
                      ? `${item.change24hPct >= 0 ? '+' : ''}${item.change24hPct.toFixed(2)}%`
                      : item.feedStatus}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
