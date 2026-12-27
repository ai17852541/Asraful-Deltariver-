import { ChevronRight } from 'lucide-react';
import type {
  ExchangeCode,
  LiquiditySweepEvent,
  OrderBookSnapshot,
  ProfileDrawingMarker,
  ShortSignalCandidate,
  Timeframe,
  VolumeProfileMode,
  VolumeProfileSummary,
} from '../../types/trading.ts';
import type { PanelLayoutSettings } from '../../types/terminal.ts';
import { OrderBookHeatmapPanel } from '../OrderBookHeatmapPanel.tsx';
import { VolumeProfilePanel } from '../VolumeProfilePanel.tsx';

interface RightDomSidebarProps {
  width: number;
  activeTab: PanelLayoutSettings['activeRightTab'];
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  orderBook: OrderBookSnapshot | null;
  liquiditySweeps: LiquiditySweepEvent[];
  volumeProfile: VolumeProfileSummary | null;
  profileMode: VolumeProfileMode;
  valueAreaPct: number;
  totalBars: number;
  rangeStartIdx: number;
  rangeEndIdx: number;
  drawings: ProfileDrawingMarker[];
  activeSignal: ShortSignalCandidate | null;
  loadingSignals: boolean;
  onTabChange: (tab: PanelLayoutSettings['activeRightTab']) => void;
  onCollapse: () => void;
  onFetchOrderBookReplay: (exchange: ExchangeCode, symbol: string) => Promise<OrderBookSnapshot[]>;
  onProfileModeChange: (mode: VolumeProfileMode) => void;
  onValueAreaPctChange: (pct: number) => void;
  onRangeChange: (s: number, e: number) => void;
  onAddDrawing: (marker: Omit<ProfileDrawingMarker, 'id'>) => void;
  onRemoveDrawing: (id: string) => void;
  onEvaluateSignal: () => void;
  onOpenFullSignals: () => void;
}

export function RightDomSidebar({
  width,
  activeTab,
  exchange,
  symbol,
  timeframe,
  orderBook,
  liquiditySweeps,
  volumeProfile,
  profileMode,
  valueAreaPct,
  totalBars,
  rangeStartIdx,
  rangeEndIdx,
  drawings,
  activeSignal,
  loadingSignals,
  onTabChange,
  onCollapse,
  onFetchOrderBookReplay,
  onProfileModeChange,
  onValueAreaPctChange,
  onRangeChange,
  onAddDrawing,
  onRemoveDrawing,
  onEvaluateSignal,
  onOpenFullSignals,
}: RightDomSidebarProps) {
  return (
    <aside
      style={{ width }}
      className="h-full max-w-full bg-[#0b1019] border-l border-[#1e293b] flex flex-col shrink-0 overflow-hidden"
    >
      <div className="min-h-9 lg:h-8 px-2 border-b border-[#1e293b] flex items-center justify-between gap-1 shrink-0 select-none">
        <div className="flex items-center gap-0.5 text-[11px] font-mono overflow-x-auto no-scrollbar py-1 lg:py-0">
          {(
            [
              { id: 'DOM', label: 'DOM Depth' },
              { id: 'VOLUME_PROFILE', label: 'Vol Profile' },
              { id: 'SHORT_AI', label: 'SHORT AI' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`px-2 py-1 lg:py-0.5 rounded whitespace-nowrap cursor-pointer transition-colors ${
                activeTab === t.id
                  ? 'bg-[#1d2c44] text-[#f8fafc] font-semibold border border-[#334155]'
                  : 'text-[#94a3b8] hover:text-[#e6edf5] hover:bg-[#111927]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          title="Collapse DOM Sidebar"
          onClick={onCollapse}
          className="p-1.5 lg:p-1 rounded text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer shrink-0"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2">
        {activeTab === 'DOM' && (
          <OrderBookHeatmapPanel
            orderBook={orderBook}
            exchange={exchange}
            symbol={symbol}
            liquiditySweeps={liquiditySweeps}
            onFetchOrderBookReplay={onFetchOrderBookReplay}
          />
        )}

        {activeTab === 'VOLUME_PROFILE' && (
          <VolumeProfilePanel
            profile={volumeProfile}
            mode={profileMode}
            onModeChange={onProfileModeChange}
            valueAreaPct={valueAreaPct}
            onValueAreaPctChange={onValueAreaPctChange}
            totalBars={totalBars}
            rangeStartIdx={rangeStartIdx}
            rangeEndIdx={rangeEndIdx}
            onRangeChange={onRangeChange}
            drawings={drawings}
            onAddDrawing={onAddDrawing}
            onRemoveDrawing={onRemoveDrawing}
          />
        )}

        {activeTab === 'SHORT_AI' && (
          <div className="space-y-2.5 text-xs">
            <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-display font-semibold text-[#e6edf5]">5 Agents · SHORT ({symbol})</span>
                <span className="font-mono text-[10px] text-amber-400">SIGNAL ONLY</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={loadingSignals}
                  onClick={onEvaluateSignal}
                  className="flex-1 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white font-medium cursor-pointer"
                >
                  {loadingSignals ? 'Running...' : `Evaluate (${timeframe === '1h' ? '1h' : '15m'})`}
                </button>
                <button
                  type="button"
                  onClick={onOpenFullSignals}
                  className="px-2.5 py-1.5 rounded bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] cursor-pointer"
                >
                  Matrix
                </button>
              </div>
            </div>

            {activeSignal ? (
              <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2 font-mono text-[11px]">
                <div className="flex items-center justify-between">
                  <span className={activeSignal.status === 'VALIDATED' ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                    {activeSignal.direction} · {activeSignal.status}
                  </span>
                  <span className="text-[#e6edf5]">{activeSignal.compositeScore}/100</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                  <div className="text-[#94a3b8]">Entry: <span className="text-[#e6edf5]">{activeSignal.entryPrice}</span></div>
                  <div className="text-[#94a3b8]">SL: <span className="text-red-400">{activeSignal.stopLoss}</span></div>
                  <div className="text-[#94a3b8]">TP1: <span className="text-emerald-400">{activeSignal.takeProfit1}</span></div>
                  <div className="text-[#94a3b8]">RR: <span className="text-[#e6edf5]">1:{activeSignal.riskRewardRatio}</span></div>
                </div>
                <div className="divide-y divide-[#151e2e] border-t border-[#1e293b] pt-1.5">
                  {activeSignal.agents.map((ag) => (
                    <div key={ag.agentKey} className="py-1 flex items-center justify-between">
                      <span className="text-[#94a3b8]">{ag.agentName}</span>
                      <span className={ag.verdict === 'PASS' ? 'text-emerald-400' : ag.verdict === 'CAUTION' ? 'text-amber-400' : 'text-red-400'}>
                        {ag.score} · {ag.verdict}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="bg-[#0f1622] border border-[#1e293b] rounded p-4 text-center text-[11px] text-[#64748b]">
                Click Evaluate or switch to Matrix to inspect all 5 agents and 14 SHORT evidence rules.
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
