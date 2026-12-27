import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type {
  BacktestConfig,
  BacktestRunResult,
  DeltaAnalyticsSummary,
  ExchangeCode,
  FeedStatus,
  FootprintCandle,
  LargeTradeEvent,
  LiquiditySweepEvent,
  OrderBookSnapshot,
  PaperAccountState,
  PaperTradeRecord,
  ShortSignalCandidate,
  SignalNotificationRecord,
  SixHourPerformanceReportRecord,
  StrategyVersionSpec,
  Timeframe,
  TrackedSignalLifecycle,
  VolumeImbalanceSummary,
  VolumeProfileSummary,
} from '../../types/trading.ts';
import type { PanelLayoutSettings } from '../../types/terminal.ts';
import type { ExchangeStatusClient, PersistenceStatusClient } from '../../hooks/useMarketStream.ts';
import type { Current6HourWindowSummary } from '../../hooks/useNotifications.ts';
import type { PersistedAgentDecisionClient } from '../../hooks/usePhase79.ts';
import type { SystemHealthResponse, SystemLogEntryClient } from '../../modules/WorkspaceViews.tsx';
import { detectImpulseFvgZones, detectZigZagPivots, detectZonerPriceZones } from '../../engine/terminalOverlays.ts';
import { CvdDeltaAnalyticsPanel } from '../CvdDeltaAnalyticsPanel.tsx';
import { AgentsSignalsDashboard } from '../AgentsSignalsDashboard.tsx';
import { BacktestPaperDashboard } from '../BacktestPaperDashboard.tsx';
import { NotificationsReportsPanel } from '../NotificationsReportsPanel.tsx';
import { AdvancedDomReplayPanel } from './AdvancedDomReplayPanel.tsx';
import { EconomicAndOptionsPanel } from './EconomicAndOptionsPanel.tsx';
import { AdvancedOrdersAndAlertsPanel } from './AdvancedOrdersAndAlertsPanel.tsx';
import type { CustomIndicatorDefinition } from '../../engine/customIndicatorEngine.ts';
import type { VolumeFilterRule } from '../../engine/volumeAlertEngine.ts';
import { filterBigTrades } from '../../engine/advancedOrderFlowAnalytics.ts';

interface BottomOrderFlowDockProps {
  height: number;
  activeTab: PanelLayoutSettings['activeBottomTab'];
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  feedStatus: FeedStatus;
  candles: FootprintCandle[];
  volumeProfile: VolumeProfileSummary | null;
  deltaAnalytics: DeltaAnalyticsSummary;
  imbalanceSummary: VolumeImbalanceSummary;
  largeTrades: LargeTradeEvent[];
  orderBook: OrderBookSnapshot | null;
  orderBookHistory: OrderBookSnapshot[];
  liquiditySweeps: LiquiditySweepEvent[];
  activeSignal: ShortSignalCandidate | null;
  strategyVersions: StrategyVersionSpec[];
  approvedSignals: ShortSignalCandidate[];
  rejectedSignals: ShortSignalCandidate[];
  agentDecisions: PersistedAgentDecisionClient[];
  backtestRuns: BacktestRunResult[];
  paperAccount: PaperAccountState | null;
  paperTrades: PaperTradeRecord[];
  loadingSignals: boolean;
  loadingBacktest: boolean;
  loadingPaper: boolean;
  phase79Error: string | null;
  exchangeStatuses: Record<ExchangeCode, ExchangeStatusClient> | null;
  persistence: PersistenceStatusClient | null;
  health: SystemHealthResponse | null;
  logs: SystemLogEntryClient[];
  actionLoading: boolean;
  notifications: SignalNotificationRecord[];
  trackedSignals: TrackedSignalLifecycle[];
  reports6h: SixHourPerformanceReportRecord[];
  currentWindow: Current6HourWindowSummary | null;
  telegramStatus: { configured: boolean; status: 'CONFIGURED' | 'NOT_CONFIGURED' };
  notificationsLoading: boolean;
  onRefreshNotifications: () => void;
  onRetryTelegram: () => void;
  onRun6HourReportCheck: () => void;
  onTabChange: (tab: PanelLayoutSettings['activeBottomTab']) => void;
  onCollapse: () => void;
  onEvaluateSignal: (params: {
    exchange: ExchangeCode;
    symbol: string;
    timeframe: '15m' | '1h';
    strategyVersion: string;
  }) => Promise<ShortSignalCandidate | null>;
  onOpenPaperTrade: (signal: ShortSignalCandidate) => Promise<boolean>;
  onRunBacktest: (
    params: Partial<BacktestConfig> & { compareAllVersions?: boolean }
  ) => Promise<BacktestRunResult | null>;
  onClosePaperTrade: (tradeId: string, exitPrice?: number) => Promise<boolean>;
  onResetPaperBalance: (initialBalanceUsd: number) => Promise<void>;
  onConnectExchanges: (exchanges?: ExchangeCode[], symbols?: string[]) => Promise<void>;
  onDisconnectExchanges: (exchanges?: ExchangeCode[]) => Promise<void>;
  customIndicators?: CustomIndicatorDefinition[];
  volumeFilter?: VolumeFilterRule;
  onUpdateVolumeFilter?: (next: VolumeFilterRule) => void;
  onRefreshPaperState?: () => void;
}

const DOCK_TABS: Array<{ id: PanelLayoutSettings['activeBottomTab']; label: string }> = [
  { id: 'VOLUME_TIME_PRICE', label: 'Vol Time/Price' },
  { id: 'DUAL_CVD', label: 'Dual CVD' },
  { id: 'BIG_TRADES', label: 'Big Trades' },
  { id: 'HIST_HEATMAP', label: 'Hist DOM Heatmap' },
  { id: 'DOM_DEPTH', label: 'DOM Depth & Sweeps' },
  { id: 'IMBALANCE_FVG', label: 'Imbalance & FVG' },
  { id: 'ZIGZAG_ZONER', label: 'ZigZag & Zoner' },
  { id: 'AGENTS_SHORT', label: '5 Agents & SHORT' },
  { id: 'BACKTEST_PAPER', label: 'Backtest & Paper' },
  { id: 'ORDERS_ALERTS', label: 'Orders & Alerts' },
  { id: 'ECO_OPTIONS', label: 'Options OI & Macro' },
  { id: 'NOTIFICATIONS', label: 'Alerts & 6H Reports' },
  { id: 'CONNECTIVITY', label: 'Connectivity & Logs' },
];

export function BottomOrderFlowDock({
  height,
  activeTab,
  exchange,
  symbol,
  timeframe,
  feedStatus,
  candles,
  volumeProfile,
  deltaAnalytics,
  imbalanceSummary,
  largeTrades,
  orderBook,
  orderBookHistory,
  liquiditySweeps,
  activeSignal,
  strategyVersions,
  approvedSignals,
  rejectedSignals,
  agentDecisions,
  backtestRuns,
  paperAccount,
  paperTrades,
  loadingSignals,
  loadingBacktest,
  loadingPaper,
  phase79Error,
  exchangeStatuses,
  persistence,
  health,
  logs,
  actionLoading,
  notifications,
  trackedSignals,
  reports6h,
  currentWindow,
  telegramStatus,
  notificationsLoading,
  onRefreshNotifications,
  onRetryTelegram,
  onRun6HourReportCheck,
  onTabChange,
  onCollapse,
  onEvaluateSignal,
  onOpenPaperTrade,
  onRunBacktest,
  onClosePaperTrade,
  onResetPaperBalance,
  onConnectExchanges,
  onDisconnectExchanges,
  customIndicators = [],
  volumeFilter = { enabled: false, minTotalVolume: 0, minAbsDelta: 0, minImbalanceRatio: 1, highlightColor: '#38bdf8' },
  onUpdateVolumeFilter,
  onRefreshPaperState,
}: BottomOrderFlowDockProps) {
  const [symbolsInput, setSymbolsInput] = useState('BTCUSDT, ETHUSDT, SOLUSDT');
  const [bigTradeSide, setBigTradeSide] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [bigTradeMinUsd, setBigTradeMinUsd] = useState<number>(0);
  const [bigTradeMinQty, setBigTradeMinQty] = useState<number>(0);

  const filteredBigTrades = filterBigTrades(largeTrades, {
    side: bigTradeSide,
    minNotionalUsd: Number.isFinite(bigTradeMinUsd) ? Math.max(0, bigTradeMinUsd) : 0,
    minQty: Number.isFinite(bigTradeMinQty) ? Math.max(0, bigTradeMinQty) : 0,
  });

  const fvgZones = detectImpulseFvgZones(candles, 0.04);
  const zigzagPivots = detectZigZagPivots(candles, 0.25);
  const zonerZones = detectZonerPriceZones(candles);

  const formatUtcTime = (ms: number | null | undefined) =>
    ms ? `${new Date(ms).toISOString().slice(11, 19)} UTC` : 'No trades yet';

  const statusBadgeClass = (s?: FeedStatus) =>
    s === 'LIVE'
      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
      : s === 'DELAYED'
        ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
        : 'bg-red-500/15 text-red-300 border-red-500/35';

  return (
    <section
      style={{ height }}
      className="w-full max-h-[44vh] lg:max-h-none bg-[#0b1019] border-t border-[#1e293b] flex flex-col shrink-0 overflow-hidden"
    >
      {/* Dock Tab Strip */}
      <div className="min-h-9 lg:h-8 px-2 border-b border-[#1e293b] flex items-center justify-between gap-2 shrink-0 select-none">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar text-[11px] font-mono py-1 lg:py-0">
          {DOCK_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`px-2.5 py-1 lg:px-2 lg:py-0.5 rounded whitespace-nowrap cursor-pointer transition-colors ${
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
          title="Collapse Order Flow Dock"
          onClick={onCollapse}
          className="p-1.5 lg:p-1 rounded text-[#94a3b8] hover:text-[#f8fafc] hover:bg-[#111927] shrink-0 cursor-pointer"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Dock Content */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 text-xs">
        {activeTab === 'VOLUME_TIME_PRICE' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-hidden">
              <div className="px-3 py-1.5 border-b border-[#1e293b] font-mono text-[11px] text-[#e6edf5]">
                Volume by Time ({candles.length} bars)
              </div>
              <div className="max-h-40 overflow-y-auto divide-y divide-[#151e2e] font-mono text-[11px]">
                {candles.slice(-15).reverse().map((c) => (
                  <div key={c.openTimeMs} className="px-3 py-1 flex items-center justify-between">
                    <span className="text-[#64748b]">{new Date(c.openTimeMs).toISOString().slice(11, 16)}</span>
                    <span className="text-emerald-400">Buy {c.buyVolume.toFixed(1)}</span>
                    <span className="text-red-400">Sell {c.sellVolume.toFixed(1)}</span>
                    <span className="text-[#e6edf5]">Vol {c.volume.toFixed(1)}</span>
                  </div>
                ))}
                {candles.length === 0 && (
                  <div className="p-4 text-center text-[#64748b]">No candle data loaded.</div>
                )}
              </div>
            </div>

            <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-hidden">
              <div className="px-3 py-1.5 border-b border-[#1e293b] font-mono text-[11px] text-[#e6edf5]">
                Volume by Price (POC {volumeProfile?.pocPrice ?? '--'} · VAH {volumeProfile?.vahPrice ?? '--'} · VAL {volumeProfile?.valPrice ?? '--'})
              </div>
              <div className="max-h-40 overflow-y-auto divide-y divide-[#151e2e] font-mono text-[11px]">
                {(volumeProfile?.nodes ?? []).slice(0, 15).map((n) => (
                  <div key={n.price} className="px-3 py-1 flex items-center justify-between">
                    <span className={n.classification === 'POC' ? 'text-amber-400 font-semibold' : 'text-[#e6edf5]'}>
                      {n.price} ({n.classification})
                    </span>
                    <span className="text-[#94a3b8]">Buy {n.buyVolume.toFixed(1)} / Sell {n.sellVolume.toFixed(1)}</span>
                    <span className="text-[#e6edf5]">{n.volume.toFixed(1)}</span>
                  </div>
                ))}
                {!volumeProfile && (
                  <div className="p-4 text-center text-[#64748b]">No Volume Profile computed yet.</div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'DUAL_CVD' && (
          <CvdDeltaAnalyticsPanel analytics={deltaAnalytics} feedStatus={feedStatus} />
        )}

        {activeTab === 'BIG_TRADES' && (
          <div className="bg-[#0f1622] border border-[#1e293b] rounded overflow-hidden">
            <div className="px-3 py-1.5 border-b border-[#1e293b] flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
              <div className="flex items-center gap-2">
                <span className="text-[#e6edf5]">Executed Big Trades ({filteredBigTrades.trades.length}/{largeTrades.length})</span>
                <span className="text-emerald-400">B ${filteredBigTrades.buyNotionalUsd.toLocaleString('en-US')}</span>
                <span className="text-red-400">S ${filteredBigTrades.sellNotionalUsd.toLocaleString('en-US')}</span>
                <span className={filteredBigTrades.netNotionalUsd >= 0 ? 'text-emerald-300' : 'text-red-300'}>
                  Net {filteredBigTrades.netNotionalUsd >= 0 ? '+' : ''}${filteredBigTrades.netNotionalUsd.toLocaleString('en-US')}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', 'BUY', 'SELL'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setBigTradeSide(s)}
                    className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
                      bigTradeSide === s
                        ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                        : 'bg-[#090d14] border-[#1e293b] text-[#94a3b8] hover:text-[#e6edf5]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
                <label className="flex items-center gap-1 text-[10px] text-[#94a3b8]">
                  Min $
                  <input
                    type="number"
                    min={0}
                    step={10000}
                    value={bigTradeMinUsd}
                    onChange={(e) => setBigTradeMinUsd(Number(e.target.value) || 0)}
                    className="w-20 px-1 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                  />
                </label>
                <label className="flex items-center gap-1 text-[10px] text-[#94a3b8]">
                  Min Qty
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={bigTradeMinQty}
                    onChange={(e) => setBigTradeMinQty(Number(e.target.value) || 0)}
                    className="w-16 px-1 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                  />
                </label>
              </div>
            </div>
            {filteredBigTrades.trades.length === 0 ? (
              <div className="p-6 text-center text-[#64748b]">
                {largeTrades.length === 0
                  ? 'No executed block prints recorded in active session yet.'
                  : 'No executed block prints match the active filters.'}
              </div>
            ) : (
              <div className="divide-y divide-[#151e2e] font-mono text-[11px]">
                {filteredBigTrades.trades.slice(0, 30).map((t) => (
                  <div key={t.id} className="px-3 py-1.5 flex items-center justify-between">
                    <span className={t.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}>
                      {t.side} {t.symbol} ({t.exchange})
                    </span>
                    <span className="text-[#e6edf5]">{t.price} · Qty {t.quantity}</span>
                    <span className="text-[#94a3b8]">${Math.round(t.notionalUsd).toLocaleString('en-US')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'HIST_HEATMAP' && (
          <AdvancedDomReplayPanel
            exchange={exchange}
            symbol={symbol}
            liveHistory={orderBookHistory}
          />
        )}

        {activeTab === 'DOM_DEPTH' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 font-mono text-[11px]">
              <div className="text-[#e6edf5] font-semibold mb-2">
                L2 DOM Summary ({orderBook ? `Spread ${orderBook.spreadBps} bps · OBI ${orderBook.orderBookImbalance.toFixed(2)}` : 'DISCONNECTED'})
              </div>
              {orderBook ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="text-emerald-400 mb-1">Top Bids (${Math.round(orderBook.bidDepthNotionalUsd).toLocaleString('en-US')})</div>
                    {orderBook.bids.slice(0, 6).map((b) => (
                      <div key={b.price} className="flex justify-between text-[#94a3b8]">
                        <span>{b.price}</span>
                        <span>{b.size}</span>
                      </div>
                    ))}
                  </div>
                  <div>
                    <div className="text-red-400 mb-1">Top Asks (${Math.round(orderBook.askDepthNotionalUsd).toLocaleString('en-US')})</div>
                    {orderBook.asks.slice(0, 6).map((a) => (
                      <div key={a.price} className="flex justify-between text-[#94a3b8]">
                        <span>{a.price}</span>
                        <span>{a.size}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="text-[#64748b]">No active order book snapshot.</div>
              )}
            </div>

            <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 font-mono text-[11px]">
              <div className="text-[#e6edf5] font-semibold mb-2">Liquidity Sweeps ({liquiditySweeps.length})</div>
              {liquiditySweeps.length === 0 ? (
                <div className="text-[#64748b]">No multi-tick L2 sweeps recorded yet.</div>
              ) : (
                <div className="divide-y divide-[#151e2e]">
                  {liquiditySweeps.slice(0, 6).map((sw, i) => (
                    <div key={i} className="py-1 flex justify-between">
                      <span className={sw.direction === 'UPSIDE_SWEEP' ? 'text-emerald-400' : 'text-red-400'}>{sw.direction}</span>
                      <span className="text-[#94a3b8]">{sw.priceFrom} &rarr; {sw.priceTo}</span>
                      <span className="text-[#e6edf5]">${Math.round(sw.notionalClearedUsd)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'IMBALANCE_FVG' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 font-mono text-[11px]">
            <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3">
              <div className="text-[#e6edf5] font-semibold mb-2">
                Volume &amp; Stacked Imbalance (Diag Buy {imbalanceSummary.diagonalBuyCount} / Sell {imbalanceSummary.diagonalSellCount} · Stacks {imbalanceSummary.stackedZones.length})
              </div>
              {imbalanceSummary.stackedZones.length === 0 ? (
                <div className="text-[#64748b]">No 3+ consecutive stacked imbalances in current window.</div>
              ) : (
                <div className="divide-y divide-[#151e2e]">
                  {imbalanceSummary.stackedZones.map((st, idx) => (
                    <div key={idx} className="py-1 flex justify-between">
                      <span className={st.direction === 'BUY_STACK' ? 'text-emerald-400' : 'text-red-400'}>{st.direction}</span>
                      <span className="text-[#e6edf5]">{st.startPrice} - {st.endPrice}</span>
                      <span className="text-[#94a3b8]">{st.consecutiveLevels} levels · {st.maxRatio}x</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3">
              <div className="text-[#e6edf5] font-semibold mb-2">Impulse Level / Imbalance FVG ({fvgZones.length})</div>
              {fvgZones.length === 0 ? (
                <div className="text-[#64748b]">No unmitigated 3-candle Impulse FVG pockets detected.</div>
              ) : (
                <div className="divide-y divide-[#151e2e]">
                  {fvgZones.slice(-8).map((z) => (
                    <div key={z.id} className="py-1 flex justify-between">
                      <span className={z.direction === 'BULLISH_FVG' ? 'text-emerald-400' : 'text-red-400'}>{z.direction}</span>
                      <span className="text-[#e6edf5]">{z.lowPrice} - {z.highPrice}</span>
                      <span className="text-[#94a3b8]">{z.mitigated ? 'Mitigated' : 'Open'} · {z.imbalanceRatio}x</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'ZIGZAG_ZONER' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 font-mono text-[11px]">
            <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3">
              <div className="text-[#e6edf5] font-semibold mb-2">ZigZag Swing Pivots ({zigzagPivots.length})</div>
              <div className="divide-y divide-[#151e2e]">
                {zigzagPivots.slice(-8).map((p, idx) => (
                  <div key={idx} className="py-1 flex justify-between">
                    <span className={p.kind === 'HIGH' ? 'text-red-400' : 'text-emerald-400'}>SWING {p.kind}</span>
                    <span className="text-[#e6edf5]">{p.price}</span>
                    <span className="text-[#94a3b8]">Leg Δ {p.legDelta >= 0 ? '+' : ''}{p.legDelta}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3">
              <div className="text-[#e6edf5] font-semibold mb-2">Zoner Supply &amp; Demand Zones ({zonerZones.length})</div>
              {zonerZones.length === 0 ? (
                <div className="text-[#64748b]">No high-volume Zoner origin zones in current series.</div>
              ) : (
                <div className="divide-y divide-[#151e2e]">
                  {zonerZones.map((z) => (
                    <div key={z.id} className="py-1 flex justify-between">
                      <span className={z.kind === 'SUPPLY' ? 'text-red-400' : 'text-emerald-400'}>{z.kind} ZONE</span>
                      <span className="text-[#e6edf5]">{z.bottomPrice} - {z.topPrice}</span>
                      <span className="text-[#94a3b8]">Vol {z.strengthVolume}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'AGENTS_SHORT' && (
          <AgentsSignalsDashboard
            exchange={exchange}
            symbol={symbol}
            timeframe={timeframe}
            feedStatus={feedStatus}
            activeSignal={activeSignal}
            strategyVersions={strategyVersions}
            approvedSignals={approvedSignals}
            rejectedSignals={rejectedSignals}
            agentDecisions={agentDecisions}
            loadingSignals={loadingSignals}
            loadingPaper={loadingPaper}
            error={phase79Error}
            onEvaluateSignal={onEvaluateSignal}
            onOpenPaperTrade={onOpenPaperTrade}
            onNavigateBacktesting={() => onTabChange('BACKTEST_PAPER')}
          />
        )}

        {activeTab === 'BACKTEST_PAPER' && (
          <BacktestPaperDashboard
            exchange={exchange}
            symbol={symbol}
            timeframe={timeframe}
            strategyVersions={strategyVersions}
            backtestRuns={backtestRuns}
            paperAccount={paperAccount}
            paperTrades={paperTrades}
            loadingBacktest={loadingBacktest}
            loadingPaper={loadingPaper}
            error={phase79Error}
            onRunBacktest={onRunBacktest}
            onClosePaperTrade={onClosePaperTrade}
            onResetPaperBalance={onResetPaperBalance}
          />
        )}

        {activeTab === 'ORDERS_ALERTS' && (
          <AdvancedOrdersAndAlertsPanel
            exchange={exchange}
            symbol={symbol}
            candles={candles}
            largeTrades={largeTrades}
            paperTrades={paperTrades}
            customIndicators={customIndicators}
            volumeFilter={volumeFilter}
            onUpdateVolumeFilter={(next) => onUpdateVolumeFilter?.(next)}
            onRefreshPaperState={() => onRefreshPaperState?.()}
          />
        )}

        {activeTab === 'ECO_OPTIONS' && (
          <EconomicAndOptionsPanel symbol={symbol} />
        )}

        {activeTab === 'NOTIFICATIONS' && (
          <NotificationsReportsPanel
            notifications={notifications}
            trackedSignals={trackedSignals}
            reports6h={reports6h}
            currentWindow={currentWindow}
            telegramStatus={telegramStatus}
            loading={notificationsLoading}
            onRefresh={onRefreshNotifications}
            onRetryTelegram={onRetryTelegram}
            onRun6HourReportCheck={onRun6HourReportCheck}
          />
        )}

        {activeTab === 'CONNECTIVITY' && (
          <div className="space-y-3 text-xs">
            {/* Per-Exchange Public WebSocket Diagnostics */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[]).map((exKey) => {
                const st = exchangeStatuses?.[exKey];
                return (
                  <div
                    key={exKey}
                    className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-1.5 font-mono text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display font-semibold text-xs text-[#f8fafc]">{exKey}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${statusBadgeClass(st?.status)}`}
                      >
                        {st?.status ?? 'DISCONNECTED'}
                      </span>
                    </div>
                    <div className="text-[#94a3b8] truncate" title={st?.endpoint ?? '--'}>
                      WS: <span className="text-[#cbd5e1]">{st?.endpoint ?? '--'}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[#94a3b8]">
                      <div>
                        Last Trade:{' '}
                        <span className="text-[#e6edf5]">{formatUtcTime(st?.lastTradeTimeMs)}</span>
                      </div>
                      <div>
                        Accepted: <span className="text-emerald-300">{st?.acceptedTradesCount ?? 0}</span>
                      </div>
                      <div>
                        Deduped: <span className="text-[#cbd5e1]">{st?.deduplicatedCount ?? 0}</span>
                      </div>
                      <div>
                        L2 Depth: <span className="text-[#cbd5e1]">{st?.orderBookUpdatesCount ?? 0}</span>
                      </div>
                    </div>
                    {st?.lastError && (
                      <div className="px-2 py-1 rounded bg-red-500/15 border border-red-500/40 text-red-300 break-words">
                        Error: {st.lastError}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
              <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2">
                <div className="font-display font-semibold text-[#e6edf5]">Stream Subscriptions</div>
                <input
                  type="text"
                  value={symbolsInput}
                  onChange={(e) => setSymbolsInput(e.target.value)}
                  className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[#e6edf5]"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() =>
                      void onConnectExchanges(
                        ['BINANCE_FUTURES', 'BYBIT_PERP'],
                        symbolsInput.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
                      )
                    }
                    className="flex-1 py-1.5 bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded cursor-pointer font-semibold"
                  >
                    Connect Public
                  </button>
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => void onDisconnectExchanges(['BINANCE_FUTURES', 'BYBIT_PERP'])}
                    className="flex-1 py-1.5 bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] rounded cursor-pointer"
                  >
                    Disconnect
                  </button>
                </div>
              </div>

              <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-1 font-mono text-[11px]">
                <div className="font-display font-semibold text-xs text-[#e6edf5]">Database &amp; Safety</div>
                <div className="text-[#94a3b8]">
                  Persistence: <span className="text-[#e6edf5]">{persistence?.mode ?? health?.database.mode ?? 'LOCAL_DEV_STORAGE'}</span>
                </div>
                <div className="text-[#94a3b8]">
                  Stored: Trades {persistence?.storedCounts.trades ?? 0} · Candles {persistence?.storedCounts.candles ?? 0} · L2 {persistence?.storedCounts.orderBookSnapshots ?? 0}
                </div>
                <div className={telegramStatus.configured || health?.telegram.configured ? 'text-emerald-400' : 'text-amber-400'}>
                  Telegram: {telegramStatus.configured || health?.telegram.configured ? 'Configured (Active)' : 'NOT CONFIGURED'} · Auto-Exec: OFF
                </div>
              </div>

              <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 font-mono text-[11px] max-h-36 overflow-y-auto">
                <div className="font-display font-semibold text-xs text-[#e6edf5] mb-1">System Logs</div>
                {logs.slice(0, 8).map((l) => (
                  <div key={l.id} className="truncate text-[#94a3b8]">
                    [{l.severity}] {l.moduleKey}: {l.message}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
