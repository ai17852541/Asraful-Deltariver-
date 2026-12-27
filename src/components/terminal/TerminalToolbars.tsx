import { useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart2,
  Bell,
  BookmarkCheck,
  Camera,
  Columns2,
  Crosshair,
  Download,
  FolderOpen,
  GitBranch,
  Grid2x2,
  LayoutGrid,
  Maximize2,
  MessageSquare,
  Minimize2,
  Minus,
  MousePointer,
  PanelBottom,
  PanelLeft,
  PanelRight,
  Plus,
  Redo2,
  RotateCcw,
  Rows2,
  Ruler,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Trash2,
  TrendingUp,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import type { ExchangeCode, FeedStatus, Timeframe } from '../../types/trading.ts';
import type { ExchangeStatusClient } from '../../hooks/useMarketStream.ts';
import type {
  ChartLayoutMode,
  ChartPaneConfig,
  ChartTimeLabelMode,
  ClusterDisplayMode,
  ClusterVisualSettings,
  ClusterWidthPreset,
  DrawingToolType,
  SavedWorkspacePreset,
  TerminalTickerTab,
} from '../../types/terminal.ts';

const CLUSTER_MODES: Array<{ id: ClusterDisplayMode; label: string }> = [
  { id: 'TOTAL_VOLUME', label: '1. Total Vol' },
  { id: 'BUY_SELL_VOLUME', label: '2. Buy / Sell' },
  { id: 'DELTA', label: '3. Delta' },
  { id: 'TOTAL_VOL_BALANCE', label: '4. Vol + Balance' },
  { id: 'VOL_DELTA_OVERLAY', label: '5. Vol / Delta' },
  { id: 'TOTAL_VOL_PLUS_DELTA', label: '6. Vol + Delta' },
];

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'AVAXUSDT'];
const TIMEFRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h'];

interface TopTerminalBarProps {
  tabs: TerminalTickerTab[];
  activeTabId: string;
  activePane: ChartPaneConfig;
  feedStatus: FeedStatus;
  exchangeStatuses: Record<ExchangeCode, ExchangeStatusClient> | null;
  anyExchangeEnabled: boolean;
  actionLoading: boolean;
  layoutMode: ChartLayoutMode;
  syncTimeframe: boolean;
  syncCrosshair: boolean;
  syncScroll: boolean;
  syncZoom?: boolean;
  shareDrawings?: boolean;
  showSessionMarkers?: boolean;
  timeLabelMode?: ChartTimeLabelMode;
  profileBarWidthScale?: number;
  savedPresets: SavedWorkspacePreset[];
  fullscreenChart: boolean;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  bottomCollapsed: boolean;
  mobileToolsOpen?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onSelectTab: (tabId: string) => void;
  onAddTab: (symbol: string, exchange: ExchangeCode, timeframe: Timeframe) => void;
  onCloseTab: (tabId: string) => void;
  onUpdateMarket: (patch: { exchange?: ExchangeCode; symbol?: string; timeframe?: Timeframe }) => void;
  onUpdateClusterSettings: (patch: Partial<ClusterVisualSettings>) => void;
  onSetLayoutMode: (mode: ChartLayoutMode) => void;
  onUpdateSync: (patch: {
    syncTimeframe?: boolean;
    syncCrosshair?: boolean;
    syncScroll?: boolean;
    syncZoom?: boolean;
    shareDrawings?: boolean;
    showSessionMarkers?: boolean;
    timeLabelMode?: ChartTimeLabelMode;
    profileBarWidthScale?: number;
  }) => void;
  onOpenIndicatorEditor: () => void;
  onToggleLeftPanel: () => void;
  onToggleRightPanel: () => void;
  onToggleBottomPanel: () => void;
  onToggleMobileTools?: () => void;
  onToggleFullscreen: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSaveWorkspace: (name: string) => void;
  onRestoreWorkspace: (preset: SavedWorkspacePreset) => void;
  onResetWorkspace: () => void;
  unreadAlertsCount?: number;
  telegramConfigured?: boolean;
  onConnectFeeds: () => void;
  onDisconnectFeeds: () => void;
  onCaptureScreenshot?: (sendToTelegram: boolean) => void;
  onExportWorkspaceJson?: () => void;
  onImportWorkspaceJson?: (rawJson: string) => void;
  onOpenBottomModule: (
    tab: 'AGENTS_SHORT' | 'BACKTEST_PAPER' | 'ORDERS_ALERTS' | 'ECO_OPTIONS' | 'NOTIFICATIONS' | 'CONNECTIVITY'
  ) => void;
}

export function TopTerminalBar({
  tabs,
  activeTabId,
  activePane,
  feedStatus,
  exchangeStatuses,
  anyExchangeEnabled,
  actionLoading,
  layoutMode,
  syncTimeframe,
  syncCrosshair,
  syncScroll,
  syncZoom = true,
  shareDrawings = true,
  showSessionMarkers = true,
  timeLabelMode = 'UTC',
  profileBarWidthScale = 1,
  savedPresets,
  fullscreenChart,
  leftCollapsed,
  rightCollapsed,
  bottomCollapsed,
  mobileToolsOpen,
  canUndo,
  canRedo,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onUpdateMarket,
  onUpdateClusterSettings,
  onSetLayoutMode,
  onUpdateSync,
  onOpenIndicatorEditor,
  onToggleLeftPanel,
  onToggleRightPanel,
  onToggleBottomPanel,
  onToggleMobileTools,
  onToggleFullscreen,
  onUndo,
  onRedo,
  onSaveWorkspace,
  onRestoreWorkspace,
  onResetWorkspace,
  unreadAlertsCount = 0,
  telegramConfigured = false,
  onConnectFeeds,
  onDisconnectFeeds,
  onCaptureScreenshot,
  onExportWorkspaceJson,
  onImportWorkspaceJson,
  onOpenBottomModule,
}: TopTerminalBarProps) {
  const [showClusterMenu, setShowClusterMenu] = useState(false);
  const [showWorkspaceMenu, setShowWorkspaceMenu] = useState(false);
  const [workspaceNameInput, setWorkspaceNameInput] = useState('');

  const cs = activePane.clusterSettings;
  const activeExStat = exchangeStatuses?.[activePane.exchange] ?? null;
  const lastTradeLabel = activeExStat?.lastTradeTimeMs
    ? new Date(activeExStat.lastTradeTimeMs).toISOString().slice(11, 19)
    : activeExStat?.lastEventTimeMs
      ? new Date(activeExStat.lastEventTimeMs).toISOString().slice(11, 19)
      : null;

  const statusColor =
    feedStatus === 'LIVE'
      ? 'text-emerald-400'
      : feedStatus === 'REST_POLLING'
        ? 'text-sky-400'
        : feedStatus === 'DELAYED' || feedStatus === 'STALE'
          ? 'text-amber-400'
          : feedStatus === 'DATA_UNAVAILABLE'
            ? 'text-red-400'
            : 'text-[#94a3b8]';

  return (
    <div className="bg-[#0b1019] border-b border-[#1e293b] select-none shrink-0 z-30 max-w-full">
      {/* Row 1: Application Menu, Ticker Tabs, Connection & Layout Controls */}
      <div className="min-h-10 lg:min-h-9 lg:h-9 px-2 lg:px-3 py-1 lg:py-0 flex items-center justify-between gap-2 border-b border-[#151e2e] overflow-x-auto">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-display text-xs font-bold tracking-tight text-[#e6edf5] whitespace-nowrap shrink-0 pr-2 border-r border-[#1e293b]">
            ASRAFUL DELTARIVER
          </span>

          {/* Multiple Ticker Tabs */}
          <div className="flex items-center gap-1 overflow-x-auto">
            {tabs.map((tab) => {
              const isAct = tab.id === activeTabId;
              return (
                <div
                  key={tab.id}
                  onClick={() => onSelectTab(tab.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-mono whitespace-nowrap cursor-pointer ${
                    isAct
                      ? 'bg-[#172235] text-[#e6edf5] border border-[#3b82f6]/40'
                      : 'text-[#94a3b8] hover:bg-[#111927] border border-transparent'
                  }`}
                >
                  <span>{tab.symbol}</span>
                  <span className="text-[#64748b]">{tab.timeframe}</span>
                  {tabs.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Close ${tab.symbol} tab`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseTab(tab.id);
                      }}
                      className="text-[#64748b] hover:text-white cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              title="Open new ticker tab"
              onClick={() =>
                onAddTab(
                  activePane.symbol === 'BTCUSDT' ? 'ETHUSDT' : 'BTCUSDT',
                  activePane.exchange,
                  activePane.timeframe
                )
              }
              className="p-1 rounded text-[#94a3b8] hover:text-[#e6edf5] hover:bg-[#172235] cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Right Application Modules + Workspace + Connectivity */}
        <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
          <button
            type="button"
            onClick={() => onOpenBottomModule('AGENTS_SHORT')}
            className="px-2 py-1 rounded bg-[#111927] hover:bg-[#172235] text-[#94a3b8] hover:text-[#e6edf5] whitespace-nowrap cursor-pointer"
          >
            5 Agents &amp; SHORT
          </button>
          <button
            type="button"
            onClick={() => onOpenBottomModule('BACKTEST_PAPER')}
            className="px-2 py-1 rounded bg-[#111927] hover:bg-[#172235] text-[#94a3b8] hover:text-[#e6edf5] whitespace-nowrap cursor-pointer"
          >
            Backtest &amp; Paper
          </button>
          <button
            type="button"
            onClick={() => onOpenBottomModule('NOTIFICATIONS')}
            title={`Alerts & 6H Reports (Telegram: ${telegramConfigured ? 'CONFIGURED' : 'NOT CONFIGURED'})`}
            className="px-2 py-1 rounded bg-[#111927] hover:bg-[#172235] text-[#94a3b8] hover:text-[#e6edf5] flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Bell className="w-3 h-3 text-[#38bdf8]" />
            <span>Alerts</span>
            {unreadAlertsCount > 0 && (
              <span className="px-1 py-0.2 rounded bg-sky-500/25 text-sky-300 font-mono text-[10px] font-bold">
                {unreadAlertsCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => onOpenBottomModule('CONNECTIVITY')}
            className="px-2 py-1 rounded bg-[#111927] hover:bg-[#172235] text-[#94a3b8] hover:text-[#e6edf5] whitespace-nowrap cursor-pointer"
          >
            Connectivity
          </button>

          {onCaptureScreenshot && (
            <button
              type="button"
              title="Capture Chart Screenshot & Send to Telegram"
              onClick={() => onCaptureScreenshot(true)}
              className="px-2 py-1 rounded bg-[#111927] hover:bg-[#172235] text-emerald-300 flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <Camera className="w-3 h-3" />
              <span className="hidden xl:inline">TG Snap</span>
            </button>
          )}

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowWorkspaceMenu((v) => !v)}
              className="px-2 py-1 rounded bg-[#111927] hover:bg-[#172235] text-[#e6edf5] flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <FolderOpen className="w-3 h-3 text-[#64748b]" />
              <span>Workspaces</span>
            </button>
            {showWorkspaceMenu && (
              <div className="fixed inset-x-3 top-20 sm:inset-x-auto sm:top-auto sm:absolute sm:right-0 sm:mt-1 sm:w-72 bg-[#0b1019] border border-[#1e293b] rounded-md shadow-xl p-3 space-y-2.5 z-50 text-xs">
                <div className="font-mono text-[11px] text-[#64748b]">Save / Restore Terminal Workspace</div>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    placeholder="Preset name..."
                    value={workspaceNameInput}
                    onChange={(e) => setWorkspaceNameInput(e.target.value)}
                    className="flex-1 px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onSaveWorkspace(workspaceNameInput);
                      setWorkspaceNameInput('');
                    }}
                    className="px-2.5 py-1 bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded flex items-center gap-1 cursor-pointer"
                  >
                    <BookmarkCheck className="w-3 h-3" />
                    <span>Save</span>
                  </button>
                </div>

                {savedPresets.length > 0 && (
                  <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded max-h-36 overflow-y-auto">
                    {savedPresets.map((p) => (
                      <button
                        key={p.name}
                        type="button"
                        onClick={() => {
                          onRestoreWorkspace(p);
                          setShowWorkspaceMenu(false);
                        }}
                        className="w-full px-2.5 py-1.5 text-left hover:bg-[#172235] flex items-center justify-between cursor-pointer"
                      >
                        <span className="text-[#e6edf5] truncate">{p.name}</span>
                        <span className="font-mono text-[10px] text-[#64748b]">{p.layoutMode}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex gap-1.5">
                  {onExportWorkspaceJson && (
                    <button
                      type="button"
                      onClick={onExportWorkspaceJson}
                      className="flex-1 py-1 bg-[#111927] hover:bg-[#172235] border border-[#1e293b] text-[#e6edf5] rounded font-mono text-[10px] flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" /> Export JSON
                    </button>
                  )}
                  {onImportWorkspaceJson && (
                    <label className="flex-1 py-1 bg-[#111927] hover:bg-[#172235] border border-[#1e293b] text-[#e6edf5] rounded font-mono text-[10px] flex items-center justify-center gap-1 cursor-pointer">
                      <Upload className="w-3 h-3" /> Import JSON
                      <input
                        type="file"
                        accept="application/json"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === 'string') {
                              onImportWorkspaceJson(reader.result);
                              setShowWorkspaceMenu(false);
                            }
                          };
                          reader.readAsText(file);
                        }}
                      />
                    </label>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onResetWorkspace();
                    setShowWorkspaceMenu(false);
                  }}
                  className="w-full py-1.5 bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] rounded font-mono text-[11px] cursor-pointer"
                >
                  Reset Default Layout
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenBottomModule('CONNECTIVITY')}
            title="Inspect Binance/Bybit stream details & errors"
            className="px-2 py-1 rounded bg-[#111927] hover:bg-[#172235] font-mono whitespace-nowrap flex items-center gap-1.5 cursor-pointer"
          >
            <span className={statusColor}>
              {feedStatus.replace(/_/g, ' ')}
            </span>
            {lastTradeLabel && (
              <span className="hidden md:inline text-[#94a3b8] text-[10px]">
                · {lastTradeLabel}
              </span>
            )}
          </button>

          {anyExchangeEnabled ? (
            <button
              type="button"
              disabled={actionLoading}
              onClick={onDisconnectFeeds}
              className="px-2.5 py-1.5 lg:py-1 rounded bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] whitespace-nowrap cursor-pointer"
            >
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              disabled={actionLoading}
              onClick={onConnectFeeds}
              className="px-2.5 py-1.5 lg:py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white whitespace-nowrap cursor-pointer"
            >
              {actionLoading ? 'Connecting...' : 'Connect Live'}
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Chart, Indicator, Cluster Display & Layout Toolbar */}
      <div className="min-h-10 lg:min-h-9 px-2 lg:px-3 py-1 flex items-center justify-between gap-2 text-[11px] overflow-x-auto">
        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleMobileTools && (
            <button
              type="button"
              onClick={onToggleMobileTools}
              className={`lg:hidden px-2.5 py-1.5 rounded border font-mono whitespace-nowrap cursor-pointer ${
                mobileToolsOpen
                  ? 'bg-[#2563eb] border-[#3b82f6] text-white'
                  : 'bg-[#090d14] border-[#1e293b] text-[#e6edf5]'
              }`}
            >
              Draw
            </button>
          )}

          {/* Exchange & Symbol & Timeframe */}
          <select
            aria-label="Exchange Selector"
            value={activePane.exchange}
            onChange={(e) => onUpdateMarket({ exchange: e.target.value as ExchangeCode })}
            className="px-2 py-1.5 lg:py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[#e6edf5] cursor-pointer"
          >
            <option value="BINANCE_FUTURES">Binance Futures</option>
            <option value="BYBIT_PERP">Bybit Perp</option>
          </select>

          <select
            aria-label="Symbol Selector"
            value={activePane.symbol}
            onChange={(e) => onUpdateMarket({ symbol: e.target.value })}
            className="px-2 py-1.5 lg:py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono font-semibold text-[#e6edf5] cursor-pointer"
          >
            {SYMBOLS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>

          <div className="flex items-center bg-[#090d14] border border-[#1e293b] rounded p-0.5 font-mono shrink-0">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onUpdateMarket({ timeframe: tf })}
                className={`px-2 py-1 lg:px-1.5 lg:py-0.5 rounded cursor-pointer ${
                  activePane.timeframe === tf ? 'bg-[#1e293b] text-[#e6edf5] font-semibold' : 'text-[#94a3b8] hover:text-[#e6edf5]'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>

          {/* 6 Cluster Display Modes */}
          <div className="flex items-center bg-[#090d14] border border-[#1e293b] rounded p-0.5 font-mono shrink-0">
            {CLUSTER_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => onUpdateClusterSettings({ chartStyle: 'FOOTPRINT', displayMode: m.id })}
                className={`px-2 py-1 lg:py-0.5 rounded whitespace-nowrap cursor-pointer ${
                  cs.chartStyle === 'FOOTPRINT' && cs.displayMode === m.id
                    ? 'bg-[#2563eb] text-white'
                    : 'text-[#94a3b8] hover:text-[#e6edf5]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Clusterless Styles */}
          <select
            aria-label="Chart Render Style"
            value={cs.chartStyle}
            onChange={(e) => onUpdateClusterSettings({ chartStyle: e.target.value as ClusterVisualSettings['chartStyle'] })}
            className="px-2 py-1.5 lg:py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[#e6edf5] cursor-pointer"
          >
            <option value="FOOTPRINT">Footprint Clusters</option>
            <option value="CANDLES">Candles</option>
            <option value="OHLC_BARS">OHLC Bars</option>
            <option value="LINE">Close Line</option>
          </select>

          {/* Cluster Visual Config Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowClusterMenu((v) => !v)}
              className="px-2 py-1.5 lg:py-1 rounded bg-[#090d14] border border-[#1e293b] hover:border-[#3b82f6] text-[#e6edf5] flex items-center gap-1 whitespace-nowrap cursor-pointer"
            >
              <SlidersHorizontal className="w-3 h-3 text-[#64748b]" />
              <span>Cluster Config</span>
            </button>
            {showClusterMenu && (
              <div className="fixed inset-x-3 top-24 sm:inset-x-auto sm:top-auto sm:absolute sm:left-0 sm:mt-1 sm:w-72 bg-[#0b1019] border border-[#1e293b] rounded-md shadow-xl p-3 space-y-2.5 z-50 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Cluster Width</span>
                  <select
                    value={cs.clusterWidth}
                    onChange={(e) => onUpdateClusterSettings({ clusterWidth: e.target.value as ClusterWidthPreset })}
                    className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[#e6edf5]"
                  >
                    <option value="NARROW">Narrow (18 bars)</option>
                    <option value="MEDIUM">Medium (12 bars)</option>
                    <option value="WIDE">Wide (8 bars)</option>
                  </select>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Price / Vol Precision</span>
                  <div className="flex gap-1.5 font-mono">
                    <input
                      type="number"
                      min={0}
                      max={5}
                      value={cs.pricePrecision}
                      onChange={(e) => onUpdateClusterSettings({ pricePrecision: Number(e.target.value) })}
                      className="w-12 px-1.5 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                    />
                    <input
                      type="number"
                      min={0}
                      max={4}
                      value={cs.volumePrecision}
                      onChange={(e) => onUpdateClusterSettings({ volumePrecision: Number(e.target.value) })}
                      className="w-12 px-1.5 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                    />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Min Vol Filter</span>
                  <input
                    type="number"
                    min={0}
                    value={cs.minVolumeFilter}
                    onChange={(e) => onUpdateClusterSettings({ minVolumeFilter: Number(e.target.value) })}
                    className="w-20 px-1.5 py-0.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[#e6edf5]"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[#94a3b8]">Bid / Ask / POC Colors</span>
                  <div className="flex items-center gap-1.5">
                    <input type="color" value={cs.bidColor} onChange={(e) => onUpdateClusterSettings({ bidColor: e.target.value })} className="w-6 h-5 bg-transparent cursor-pointer" />
                    <input type="color" value={cs.askColor} onChange={(e) => onUpdateClusterSettings({ askColor: e.target.value })} className="w-6 h-5 bg-transparent cursor-pointer" />
                    <input type="color" value={cs.pocColor} onChange={(e) => onUpdateClusterSettings({ pocColor: e.target.value })} className="w-6 h-5 bg-transparent cursor-pointer" />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                  {(
                    [
                      ['highlightPoc', 'POC Box'],
                      ['showMaxDelta', 'Max Delta'],
                      ['showDiagonalImbalance', 'Diag Imb'],
                      ['showStackedImbalance', 'Stacked Box'],
                    ] as const
                  ).map(([k, lbl]) => (
                    <label key={k} className="flex items-center gap-1.5 text-[#94a3b8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cs[k]}
                        onChange={(e) => onUpdateClusterSettings({ [k]: e.target.checked })}
                        className="accent-[#3b82f6]"
                      />
                      <span>{lbl}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenIndicatorEditor}
            className="px-2.5 py-1.5 lg:py-1 rounded bg-[#172235] hover:bg-[#1e293b] border border-[#3b82f6]/40 text-[#e6edf5] flex items-center gap-1 whitespace-nowrap cursor-pointer"
          >
            <Activity className="w-3 h-3 text-[#38bdf8]" />
            <span>Indicators (17)</span>
          </button>
        </div>

        {/* Right: Multi-Chart Layout, Link Sync, Drawing Undo/Redo, Panel Collapsers */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Layouts */}
          <div className="flex items-center bg-[#090d14] border border-[#1e293b] rounded p-0.5">
            {(
              [
                { mode: '1x1' as ChartLayoutMode, Icon: Square, title: 'Single Chart' },
                { mode: '1x2' as ChartLayoutMode, Icon: Columns2, title: '2 Charts Vertical Split' },
                { mode: '2x1' as ChartLayoutMode, Icon: Rows2, title: '2 Charts Horizontal Split' },
                { mode: '2x2' as ChartLayoutMode, Icon: Grid2x2, title: '4 Chart Grid' },
              ] as const
            ).map(({ mode, Icon, title }) => (
              <button
                key={mode}
                type="button"
                title={title}
                onClick={() => onSetLayoutMode(mode)}
                className={`p-1.5 lg:p-1 rounded cursor-pointer ${
                  layoutMode === mode ? 'bg-[#1e293b] text-[#e6edf5]' : 'text-[#64748b] hover:text-[#e6edf5]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

          {/* Sync toggles */}
          <div className="hidden xl:flex items-center gap-1 bg-[#090d14] border border-[#1e293b] rounded px-1.5 py-0.5 font-mono text-[10px]">
            <button
              type="button"
              onClick={() => onUpdateSync({ syncTimeframe: !syncTimeframe })}
              className={`px-1 rounded cursor-pointer ${syncTimeframe ? 'text-[#38bdf8]' : 'text-[#64748b]'}`}
            >
              SyncTF
            </button>
            <button
              type="button"
              onClick={() => onUpdateSync({ syncCrosshair: !syncCrosshair })}
              className={`px-1 rounded cursor-pointer ${syncCrosshair ? 'text-[#38bdf8]' : 'text-[#64748b]'}`}
            >
              SyncCH
            </button>
            <button
              type="button"
              onClick={() => onUpdateSync({ syncScroll: !syncScroll })}
              className={`px-1 rounded cursor-pointer ${syncScroll ? 'text-[#38bdf8]' : 'text-[#64748b]'}`}
            >
              SyncPan
            </button>
            <button
              type="button"
              onClick={() => onUpdateSync({ syncZoom: !syncZoom })}
              className={`px-1 rounded cursor-pointer ${syncZoom ? 'text-[#38bdf8]' : 'text-[#64748b]'}`}
            >
              SyncZoom
            </button>
            <button
              type="button"
              onClick={() => onUpdateSync({ shareDrawings: !shareDrawings })}
              className={`px-1 rounded cursor-pointer ${shareDrawings ? 'text-[#38bdf8]' : 'text-[#64748b]'}`}
            >
              ShareDrw
            </button>
            <button
              type="button"
              onClick={() => onUpdateSync({ showSessionMarkers: !showSessionMarkers })}
              className={`px-1 rounded cursor-pointer ${showSessionMarkers ? 'text-amber-300' : 'text-[#64748b]'}`}
            >
              Sess
            </button>
            <select
              aria-label="Time Label Zone"
              value={timeLabelMode}
              onChange={(e) => onUpdateSync({ timeLabelMode: e.target.value as ChartTimeLabelMode })}
              className="bg-transparent text-[#cbd5e1] text-[10px] cursor-pointer focus:outline-none"
            >
              <option value="UTC" className="bg-[#0b1019]">UTC</option>
              <option value="BDT" className="bg-[#0b1019]">BDT</option>
              <option value="LOCAL" className="bg-[#0b1019]">LOC</option>
            </select>
            <select
              aria-label="Profile Width Scale"
              value={String(profileBarWidthScale)}
              onChange={(e) => onUpdateSync({ profileBarWidthScale: Number(e.target.value) })}
              className="bg-transparent text-[#cbd5e1] text-[10px] cursor-pointer focus:outline-none"
              title="Volume Profile Width Scale"
            >
              <option value="0.7" className="bg-[#0b1019]">VP 0.7x</option>
              <option value="1" className="bg-[#0b1019]">VP 1x</option>
              <option value="1.5" className="bg-[#0b1019]">VP 1.5x</option>
            </select>
          </div>

          <button
            type="button"
            title="Undo Drawing (Ctrl+Z)"
            disabled={!canUndo}
            onClick={onUndo}
            className="p-1.5 lg:p-1 rounded bg-[#090d14] border border-[#1e293b] text-[#e6edf5] disabled:opacity-35 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Redo Drawing (Ctrl+Y)"
            disabled={!canRedo}
            onClick={onRedo}
            className="p-1.5 lg:p-1 rounded bg-[#090d14] border border-[#1e293b] text-[#e6edf5] disabled:opacity-35 cursor-pointer"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          {/* Desktop Panel Toggles & Fullscreen */}
          <button
            type="button"
            title="Toggle Watchlist Panel"
            onClick={onToggleLeftPanel}
            className={`hidden lg:inline-flex p-1 rounded border cursor-pointer ${
              !leftCollapsed ? 'bg-[#172235] border-[#3b82f6]/40 text-[#e6edf5]' : 'bg-[#090d14] border-[#1e293b] text-[#64748b]'
            }`}
          >
            <PanelLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Toggle Bottom Order Flow Dock"
            onClick={onToggleBottomPanel}
            className={`hidden lg:inline-flex p-1 rounded border cursor-pointer ${
              !bottomCollapsed ? 'bg-[#172235] border-[#3b82f6]/40 text-[#e6edf5]' : 'bg-[#090d14] border-[#1e293b] text-[#64748b]'
            }`}
          >
            <PanelBottom className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Toggle Right DOM Sidebar"
            onClick={onToggleRightPanel}
            className={`hidden lg:inline-flex p-1 rounded border cursor-pointer ${
              !rightCollapsed ? 'bg-[#172235] border-[#3b82f6]/40 text-[#e6edf5]' : 'bg-[#090d14] border-[#1e293b] text-[#64748b]'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Toggle Fullscreen Chart (F)"
            onClick={onToggleFullscreen}
            className={`p-1.5 lg:p-1 rounded border cursor-pointer ${
              fullscreenChart ? 'bg-[#2563eb] border-[#3b82f6] text-white' : 'bg-[#090d14] border-[#1e293b] text-[#94a3b8] hover:text-white'
            }`}
          >
            {fullscreenChart ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
}

interface DrawingToolsRailProps {
  activeTool: DrawingToolType;
  drawingsCount: number;
  onSelectTool: (tool: DrawingToolType) => void;
  onClearDrawings: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

const TOOLS: Array<{ id: DrawingToolType; label: string; shortcut: string; Icon: typeof MousePointer }> = [
  { id: 'CURSOR', label: 'Crosshair / Pan', shortcut: '1', Icon: Crosshair },
  { id: 'HLINE', label: 'Horizontal Level', shortcut: '2', Icon: Minus },
  { id: 'TRENDLINE', label: 'Trendline', shortcut: '3', Icon: TrendingUp },
  { id: 'RAY', label: 'Extended Ray', shortcut: 'R', Icon: ArrowUpRight },
  { id: 'CHANNEL', label: 'Parallel Channel', shortcut: 'C', Icon: GitBranch },
  { id: 'RECTANGLE', label: 'Rectangle', shortcut: '4', Icon: Square },
  { id: 'PRICE_ZONE', label: 'Price Zone', shortcut: '5', Icon: LayoutGrid },
  { id: 'FIBONACCI', label: 'Fibonacci Retrace', shortcut: '6', Icon: BarChart2 },
  { id: 'RISK_REWARD', label: 'Risk / Reward Box', shortcut: 'M', Icon: ShieldAlert },
  { id: 'RULER', label: 'Ruler (Price / Vol / Delta)', shortcut: 'U', Icon: Ruler },
  { id: 'CALLOUT', label: 'Callout Note', shortcut: 'K', Icon: MessageSquare },
  { id: 'TEXT', label: 'Text Annotation', shortcut: '7', Icon: Type },
  { id: 'VP_RANGE', label: 'Volume Profile Range', shortcut: '8', Icon: RotateCcw },
];

export function DrawingToolsRail({
  activeTool,
  drawingsCount,
  onSelectTool,
  onClearDrawings,
}: DrawingToolsRailProps) {
  return (
    <aside
      aria-label="Drawing Tools Toolbar"
      className="w-10 shrink-0 bg-[#0b1019] border-r border-[#1e293b] flex flex-col items-center py-2 gap-1 select-none"
    >
      {TOOLS.map(({ id, label, shortcut, Icon }) => {
        const isActive = activeTool === id;
        return (
          <button
            key={id}
            type="button"
            title={`${label} (Shortcut: ${shortcut})`}
            aria-label={label}
            onClick={() => onSelectTool(id)}
            className={`w-7 h-7 rounded flex items-center justify-center transition-colors cursor-pointer ${
              isActive
                ? 'bg-[#2563eb] text-white'
                : 'text-[#94a3b8] hover:text-[#e6edf5] hover:bg-[#172235]'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
          </button>
        );
      })}

      <div className="my-1 w-6 border-t border-[#1e293b]" />

      <button
        type="button"
        title={`Clear pane drawings (${drawingsCount})`}
        aria-label="Clear drawings"
        disabled={drawingsCount === 0}
        onClick={onClearDrawings}
        className="w-7 h-7 rounded flex items-center justify-center text-[#94a3b8] hover:text-red-400 hover:bg-[#172235] disabled:opacity-35 cursor-pointer"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </aside>
  );
}
