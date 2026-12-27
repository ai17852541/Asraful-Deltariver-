import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Layers, List, Minimize2, PanelBottom, X } from 'lucide-react';
import {
  analyzeFootprintImbalances,
  calculateVolumeProfile,
  computeDeltaAnalytics,
} from './engine/orderFlowMath.ts';
import type { MarketWatchlistItem } from './types/trading.ts';
import { useMarketStream, type MarketStatePayload } from './hooks/useMarketStream.ts';
import { useNotifications } from './hooks/useNotifications.ts';
import { usePhase79 } from './hooks/usePhase79.ts';
import { useTerminalWorkspace } from './hooks/useTerminalWorkspace.ts';
import { useUnifiedNavigationData } from './hooks/useUnifiedNavigationData.ts';
import { useScannerState } from './hooks/useScannerState.ts';
import type {
  ExchangeCode,
  FeedStatus,
  FootprintCandle,
  LargeTradeEvent,
  OrderBookSnapshot,
  PrimaryNavTab,
  ProfileDrawingMarker,
  VolumeProfileMode,
} from './types/trading.ts';
import type { ChartPaneConfig, DrawingToolType } from './types/terminal.ts';
import type { SystemHealthResponse, SystemLogEntryClient } from './modules/WorkspaceViews.tsx';
import { DeltaRiverChartCanvas } from './components/terminal/DeltaRiverChartCanvas.tsx';
import { DrawingToolsRail, TopTerminalBar } from './components/terminal/TerminalToolbars.tsx';
import { IndicatorEditorModal } from './components/terminal/IndicatorEditorModal.tsx';
import { LeftWatchlistSidebar } from './components/terminal/LeftWatchlistSidebar.tsx';
import { RightDomSidebar } from './components/terminal/RightDomSidebar.tsx';
import { BottomOrderFlowDock } from './components/terminal/BottomOrderFlowDock.tsx';
import {
  DEFAULT_CUSTOM_INDICATORS,
  type CustomIndicatorDefinition,
} from './engine/customIndicatorEngine.ts';
import {
  DEFAULT_VOLUME_FILTER_RULE,
  type VolumeFilterRule,
} from './engine/volumeAlertEngine.ts';
import { DesktopPrimaryNavRail, MobileBottomNav } from './components/nav/PrimaryNavShell.tsx';
import { HomeOverviewView } from './components/nav/HomeOverviewView.tsx';
import { SignalArchiveView } from './components/nav/SignalArchiveView.tsx';
import { AnalyticsPerformanceView } from './components/nav/AnalyticsPerformanceView.tsx';
import { SettingsControlView } from './components/nav/SettingsControlView.tsx';
import { ScannerDashboardView } from './components/nav/ScannerDashboardView.tsx';
import { AdminUnlockModal } from './components/nav/AdminUnlockModal.tsx';
import { adminFetch, subscribeAdminAuth } from './lib/adminAuthClient.ts';

interface PeerPaneData {
  candles: FootprintCandle[];
  orderBook: OrderBookSnapshot | null;
  largeTrades: LargeTradeEvent[];
}

const DEFAULT_WATCHLIST_SYMBOLS: MarketWatchlistItem[] = [
  { symbol: 'BTCUSDT', exchange: 'BINANCE_FUTURES', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'ETHUSDT', exchange: 'BINANCE_FUTURES', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'SOLUSDT', exchange: 'BINANCE_FUTURES', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'BNBUSDT', exchange: 'BYBIT_PERP', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'XRPUSDT', exchange: 'BYBIT_PERP', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
  { symbol: 'AVAXUSDT', exchange: 'BINANCE_FUTURES', lastPrice: null, change24hPct: null, volume24hUsd: null, cvdBias: 'UNAVAILABLE', feedStatus: 'DISCONNECTED' },
];

const TOOL_SHORTCUT_MAP: Record<string, DrawingToolType> = {
  '1': 'CURSOR',
  '2': 'HLINE',
  '3': 'TRENDLINE',
  '4': 'RECTANGLE',
  '5': 'PRICE_ZONE',
  '6': 'FIBONACCI',
  '7': 'TEXT',
  '8': 'VP_RANGE',
};

export default function App() {
  const {
    workspace,
    savedPresets,
    activePane,
    activePaneId,
    setActivePaneId,
    activeTool,
    setActiveTool,
    fullscreenChart,
    setFullscreenChart,
    drawings,
    canUndoDrawing,
    canRedoDrawing,
    sharedCrosshair,
    setSharedCrosshair,
    sharedScrollRightOffset,
    setSharedScrollRightOffset,
    sharedBarsCount,
    setSharedBarsCount,
    selectTab,
    addTickerTab,
    closeTickerTab,
    updateActiveMarket,
    updatePaneClusterSettings,
    togglePaneLink,
    setLayoutMode,
    updateSyncOptions,
    updatePanels,
    updateIndicator,
    resetIndicators,
    saveWorkspacePreset,
    restoreWorkspacePreset,
    resetWorkspaceDefault,
    addDrawing,
    updateDrawing,
    deleteDrawing,
    undoDrawing,
    redoDrawing,
    clearPaneDrawings,
  } = useTerminalWorkspace();

  const [primaryTab, setPrimaryTab] = useState<PrimaryNavTab>('HOME');
  const [showChartTerminal, setShowChartTerminal] = useState<boolean>(false);
  const [showScannerDashboard, setShowScannerDashboard] = useState<boolean>(false);
  const [indicatorEditorOpen, setIndicatorEditorOpen] = useState<boolean>(false);
  const [adminModalOpen, setAdminModalOpen] = useState<boolean>(false);
  const [adminAuthenticated, setAdminAuthenticated] = useState<boolean>(false);
  const [mobileDrawer, setMobileDrawer] = useState<'NONE' | 'WATCHLIST' | 'DOM'>('NONE');

  useEffect(() => {
    return subscribeAdminAuth((evt) => {
      if (evt.type === 'token') {
        setAdminAuthenticated(Boolean(evt.token));
      } else if (evt.type === 'unauthorized') {
        setAdminAuthenticated(false);
        setAdminModalOpen(true);
      }
    });
  }, []);
  const [mobileToolsOpen, setMobileToolsOpen] = useState<boolean>(false);
  const [terminalToast, setTerminalToast] = useState<string | null>(null);
  const [volumeFilter, setVolumeFilter] = useState<VolumeFilterRule>(DEFAULT_VOLUME_FILTER_RULE);
  const [customIndicators, setCustomIndicators] = useState<CustomIndicatorDefinition[]>(() => {
    if (typeof window === 'undefined') return DEFAULT_CUSTOM_INDICATORS;
    try {
      const raw = window.localStorage.getItem('asraful_deltariver_custom_indicators_v1');
      if (!raw) return DEFAULT_CUSTOM_INDICATORS;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : DEFAULT_CUSTOM_INDICATORS;
    } catch {
      return DEFAULT_CUSTOM_INDICATORS;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        'asraful_deltariver_custom_indicators_v1',
        JSON.stringify(customIndicators)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [customIndicators]);

  // Volume Profile inspector state
  const [profileMode, setProfileMode] = useState<VolumeProfileMode>('SESSION');
  const [valueAreaPct, setValueAreaPct] = useState<number>(70);
  const [rangeStartIdx, setRangeStartIdx] = useState<number>(0);
  const [rangeEndIdx, setRangeEndIdx] = useState<number>(20);
  const [profileDrawings, setProfileDrawings] = useState<ProfileDrawingMarker[]>([]);

  // Backend health & logs
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [logs, setLogs] = useState<SystemLogEntryClient[]>([]);

  // Recorded real historical DOM snapshots (never fabricated)
  const [orderBookHistoryByPair, setOrderBookHistoryByPair] = useState<
    Record<string, OrderBookSnapshot[]>
  >({});

  // Multi-pane peer market cache when showing 1x2 / 2x1 / 2x2 different symbols
  const [peerMarketData, setPeerMarketData] = useState<Record<string, PeerPaneData>>({});

  // Primary market stream follows activePane
  const {
    statuses: exchangeStatuses,
    candles: liveCandles,
    imbalanceSummary: liveImbalanceSummary,
    deltaAnalytics: liveDeltaAnalytics,
    orderBook: liveOrderBook,
    liquiditySweeps,
    largeTrades,
    watchlist: liveWatchlist,
    persistence,
    actionLoading,
    connectExchanges,
    disconnectExchanges,
    fetchOrderBookReplay,
  } = useMarketStream(activePane.exchange, activePane.symbol, activePane.timeframe);

  const phase79 = usePhase79();
  const notifState = useNotifications();
  const navData = useUnifiedNavigationData();
  const scannerState = useScannerState();
  const { refreshNotifications } = notifState;
  const { refreshAll: refreshUnifiedData } = navData;

  useEffect(() => {
    void refreshNotifications();
    void refreshUnifiedData();
  }, [phase79.approvedSignals.length, phase79.paperTrades.length, refreshNotifications, refreshUnifiedData]);

  const fetchHealthAndLogs = useCallback(async () => {
    try {
      const [healthRes, logsRes] = await Promise.all([
        fetch('/api/system/health'),
        fetch('/api/market/logs'),
      ]);
      if (healthRes.ok) {
        const healthData = (await healthRes.json()) as SystemHealthResponse;
        setHealth(healthData);
      }
      if (logsRes.ok) {
        const logsData = (await logsRes.json()) as { logs?: SystemLogEntryClient[] };
        setLogs(Array.isArray(logsData.logs) ? logsData.logs : []);
      }
    } catch {
      // Health probe handled gracefully when offline
    }
  }, []);

  useEffect(() => {
    void fetchHealthAndLogs();
  }, [fetchHealthAndLogs]);

  // Accumulate genuinely received L2 order book snapshots per exchange:symbol
  useEffect(() => {
    if (!liveOrderBook) return;
    if (liveOrderBook.bids.length === 0 && liveOrderBook.asks.length === 0) return;
    const key = `${liveOrderBook.exchange}:${liveOrderBook.symbol}`;
    setOrderBookHistoryByPair((prev) => {
      const existing = prev[key] ?? [];
      const last = existing[existing.length - 1];
      if (
        last &&
        last.timestampMs === liveOrderBook.timestampMs &&
        last.sequenceId === liveOrderBook.sequenceId
      ) {
        return prev;
      }
      return {
        ...prev,
        [key]: [...existing.slice(-59), liveOrderBook],
      };
    });
  }, [liveOrderBook]);

  const visiblePanes = useMemo(() => {
    if (workspace.layoutMode === '1x1') return workspace.panes.slice(0, 1);
    if (workspace.layoutMode === '1x2' || workspace.layoutMode === '2x1') {
      return workspace.panes.slice(0, 2);
    }
    return workspace.panes.slice(0, 4);
  }, [workspace.layoutMode, workspace.panes]);

  // Fetch secondary panes when multi-chart shows non-active symbols/timeframes in live mode
  useEffect(() => {
    if (visiblePanes.length <= 1) return;
    const activeKey = `${activePane.exchange}:${activePane.symbol}:${activePane.timeframe}`;
    const targets = new Map<string, { exchange: ExchangeCode; symbol: string; timeframe: ChartPaneConfig['timeframe'] }>();
    for (const p of visiblePanes) {
      const k = `${p.exchange}:${p.symbol}:${p.timeframe}`;
      if (k !== activeKey) {
        targets.set(k, { exchange: p.exchange, symbol: p.symbol, timeframe: p.timeframe });
      }
    }
    if (targets.size === 0) return;

    let cancelled = false;
    const loadPeers = async () => {
      const entries = await Promise.all(
        Array.from(targets.entries()).map(async ([k, spec]) => {
          try {
            const qs = new URLSearchParams({
              exchange: spec.exchange,
              symbol: spec.symbol,
              timeframe: spec.timeframe,
            });
            const res = await fetch(`/api/market/state?${qs.toString()}`);
            if (!res.ok) return null;
            const payload = (await res.json()) as MarketStatePayload;
            return [
              k,
              {
                candles: Array.isArray(payload.candles) ? payload.candles : [],
                orderBook: payload.orderBook ?? null,
                largeTrades: Array.isArray(payload.largeTrades) ? payload.largeTrades : [],
              },
            ] as const;
          } catch {
            return null;
          }
        })
      );
      if (cancelled) return;
      setPeerMarketData((prev) => {
        const next = { ...prev };
        for (const item of entries) {
          if (item) next[item[0]] = item[1];
        }
        return next;
      });
    };

    void loadPeers();
    const timer = window.setInterval(() => void loadPeers(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [visiblePanes, activePane.exchange, activePane.symbol, activePane.timeframe]);

  // Drag resize controller for Left, Right, and Bottom panels
  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => dragCleanupRef.current?.(), []);

  const startPanelResize = useCallback(
    (axis: 'LEFT' | 'RIGHT' | 'BOTTOM', e: React.MouseEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const startVal =
        axis === 'LEFT'
          ? workspace.panels.leftWidth
          : axis === 'RIGHT'
            ? workspace.panels.rightWidth
            : workspace.panels.bottomHeight;

      const onMove = (ev: MouseEvent) => {
        if (axis === 'LEFT') {
          const next = Math.max(180, Math.min(380, startVal + (ev.clientX - startX)));
          updatePanels({ leftWidth: next });
        } else if (axis === 'RIGHT') {
          const next = Math.max(240, Math.min(460, startVal - (ev.clientX - startX)));
          updatePanels({ rightWidth: next });
        } else {
          const next = Math.max(140, Math.min(520, startVal - (ev.clientY - startY)));
          updatePanels({ bottomHeight: next });
        }
      };

      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        dragCleanupRef.current = null;
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      dragCleanupRef.current = onUp;
    },
    [
      workspace.panels.leftWidth,
      workspace.panels.rightWidth,
      workspace.panels.bottomHeight,
      updatePanels,
    ]
  );

  // Global terminal keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) redoDrawing();
        else undoDrawing();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
        ev.preventDefault();
        redoDrawing();
        return;
      }
      if (TOOL_SHORTCUT_MAP[ev.key]) {
        setActiveTool(TOOL_SHORTCUT_MAP[ev.key]);
        return;
      }
      if (ev.key === 'f' || ev.key === 'F') {
        setFullscreenChart((v) => !v);
        return;
      }
      if (ev.key === 'Escape') {
        if (indicatorEditorOpen) {
          setIndicatorEditorOpen(false);
        } else if (activeTool !== 'CURSOR') {
          setActiveTool('CURSOR');
        } else if (fullscreenChart) {
          setFullscreenChart(false);
        } else if (mobileDrawer !== 'NONE') {
          setMobileDrawer('NONE');
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeTool,
    fullscreenChart,
    indicatorEditorOpen,
    mobileDrawer,
    redoDrawing,
    setActiveTool,
    setFullscreenChart,
    undoDrawing,
  ]);

  const anyExchangeEnabled = Boolean(
    exchangeStatuses?.BINANCE_FUTURES.enabled || exchangeStatuses?.BYBIT_PERP.enabled
  );

  const feedStatusForExchange = (ex: ExchangeCode): FeedStatus => {
    return exchangeStatuses?.[ex]?.status ?? 'DISCONNECTED';
  };

  const activeFeedStatus = feedStatusForExchange(activePane.exchange);

  const activeCandles = liveCandles;

  const effectiveEndIdx = activeCandles.length > 0 ? Math.min(rangeEndIdx, activeCandles.length - 1) : 0;
  const effectiveStartIdx = Math.min(rangeStartIdx, effectiveEndIdx);

  const activeVolumeProfile = useMemo(() => {
    if (activeCandles.length === 0) return null;
    return calculateVolumeProfile(activeCandles, valueAreaPct / 100, {
      mode: profileMode,
      rangeStartIdx: effectiveStartIdx,
      rangeEndIdx: effectiveEndIdx,
    });
  }, [activeCandles, valueAreaPct, profileMode, effectiveStartIdx, effectiveEndIdx]);

  const imbalanceSummary = useMemo(() => {
    if (liveImbalanceSummary) return liveImbalanceSummary;
    return analyzeFootprintImbalances(activeCandles, 2.5, 3, 5);
  }, [liveImbalanceSummary, activeCandles]);

  const deltaAnalytics = useMemo(() => {
    if (liveDeltaAnalytics) return liveDeltaAnalytics;
    return computeDeltaAnalytics(activeCandles, 10, 1.5);
  }, [liveDeltaAnalytics, activeCandles]);

  const activeOrderBook = liveOrderBook;

  const activeOrderBookHistory = useMemo(() => {
    return orderBookHistoryByPair[`${activePane.exchange}:${activePane.symbol}`] ?? [];
  }, [orderBookHistoryByPair, activePane.exchange, activePane.symbol]);

  const watchlist = useMemo(() => {
    if (liveWatchlist.length > 0) return liveWatchlist;
    return DEFAULT_WATCHLIST_SYMBOLS;
  }, [liveWatchlist]);

  const activeSignal = useMemo(() => {
    if (phase79.lastEvaluatedSignal && phase79.lastEvaluatedSignal.symbol === activePane.symbol) {
      return phase79.lastEvaluatedSignal;
    }
    return phase79.approvedSignals.find((s) => s.symbol === activePane.symbol) ?? null;
  }, [
    phase79.lastEvaluatedSignal,
    phase79.approvedSignals,
    activePane.symbol,
  ]);

  const resolvePaneSeries = (pane: ChartPaneConfig) => {

    const isPrimary =
      pane.exchange === activePane.exchange &&
      pane.symbol === activePane.symbol &&
      pane.timeframe === activePane.timeframe;

    if (isPrimary) {
      return {
        candles: activeCandles,
        orderBook: activeOrderBook,
        orderBookHistory: activeOrderBookHistory,
        largeTrades,
        volumeProfile: activeVolumeProfile,
      };
    }

    const peer = peerMarketData[`${pane.exchange}:${pane.symbol}:${pane.timeframe}`];
    const c = peer?.candles ?? [];
    return {
      candles: c,
      orderBook: peer?.orderBook ?? null,
      orderBookHistory: orderBookHistoryByPair[`${pane.exchange}:${pane.symbol}`] ?? [],
      largeTrades: peer?.largeTrades ?? [],
      volumeProfile: c.length > 0 ? calculateVolumeProfile(c, valueAreaPct / 100, { mode: 'SESSION' }) : null,
    };
  };

  const handleConnectPublicFeeds = async () => {
    await connectExchanges(['BINANCE_FUTURES', 'BYBIT_PERP']);
    await fetchHealthAndLogs();
  };

  const handleDisconnectPublicFeeds = async () => {
    await disconnectExchanges(['BINANCE_FUTURES', 'BYBIT_PERP']);
    await fetchHealthAndLogs();
  };

  const handleVpRangeDrawn = (startTimeMs: number, endTimeMs: number) => {
    if (activeCandles.length === 0) return;
    let sIdx = activeCandles.findIndex((c) => c.closeTimeMs >= startTimeMs);
    if (sIdx < 0) sIdx = 0;
    let eIdx = activeCandles.length - 1;
    for (let i = activeCandles.length - 1; i >= 0; i--) {
      if (activeCandles[i].openTimeMs <= endTimeMs) {
        eIdx = i;
        break;
      }
    }
    setProfileMode('FIXED_RANGE');
    setRangeStartIdx(Math.min(sIdx, eIdx));
    setRangeEndIdx(Math.max(sIdx, eIdx));
    updatePanels({ rightCollapsed: false, activeRightTab: 'VOLUME_PROFILE' });
  };

  const gridClass =
    workspace.layoutMode === '1x1'
      ? 'grid-cols-1 grid-rows-1'
      : workspace.layoutMode === '1x2'
        ? 'grid-cols-1 lg:grid-cols-2 grid-rows-2 lg:grid-rows-1'
        : workspace.layoutMode === '2x1'
          ? 'grid-cols-1 grid-rows-2'
          : 'grid-cols-1 lg:grid-cols-2 grid-rows-4 lg:grid-rows-2';

  const activeExchangeErrors = (['BINANCE_FUTURES', 'BYBIT_PERP'] as ExchangeCode[])
    .map((ex) => ({ ex, err: exchangeStatuses?.[ex]?.lastError }))
    .filter((x): x is { ex: ExchangeCode; err: string } => Boolean(x.err));

  const handleSelectPrimaryTab = (tab: PrimaryNavTab) => {
    setPrimaryTab(tab);
    setShowChartTerminal(false);
    setShowScannerDashboard(false);
    if (tab === 'SIGNAL') {
      notifState.clearUnread();
    }
    void navData.refreshAll();
  };

  const handleOpenSignalDetailFromAnyView = (signalId: string) => {
    setPrimaryTab('SIGNAL');
    setShowChartTerminal(false);
    setShowScannerDashboard(false);
    notifState.clearUnread();
    void navData.fetchSignalDetail(signalId);
  };

  const captureAndSendScreenshot = useCallback(
    (note: string, downloadFallback: boolean) => {
      const canvasEl = document.querySelector('canvas');
      if (!canvasEl) {
        if (downloadFallback) {
          setTerminalToast('No active chart canvas found to capture.');
        }
        return;
      }
      const dataUrl = canvasEl.toDataURL('image/png');
      const latestPrice = activeCandles[activeCandles.length - 1]?.close;
      if (downloadFallback) {
        setTerminalToast('Sending chart snapshot to Telegram...');
      }
      void adminFetch('/api/parity/telegram/screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageDataUrl: dataUrl,
          exchange: activePane.exchange,
          symbol: activePane.symbol,
          timeframe: activePane.timeframe,
          lastPrice: latestPrice,
          note,
        }),
      })
        .then(async (res) => {
          const body = (await res.json().catch(() => ({}))) as {
            sent?: boolean;
            status?: string;
            error?: string;
          };
          if (res.ok && body.sent) {
            setTerminalToast(`${note ? `${note}: ` : ''}Chart snapshot sent to Telegram.`);
          } else if (downloadFallback) {
            const link = document.createElement('a');
            link.href = dataUrl;
            link.download = `${activePane.symbol}-${activePane.timeframe}.png`;
            link.click();
            setTerminalToast(
              body.status === 'NOT_CONFIGURED'
                ? 'Telegram not configured — chart PNG downloaded locally.'
                : `Telegram send failed (${body.error ?? res.status}) — PNG downloaded locally.`
            );
          } else if (body.status === 'NOT_CONFIGURED') {
            setTerminalToast(`${note}: Telegram not configured (auto-screenshot skipped).`);
          }
        })
        .catch(() => {
          if (downloadFallback) setTerminalToast('Screenshot request failed.');
        });
    },
    [activeCandles, activePane.exchange, activePane.symbol, activePane.timeframe]
  );

  const handleOpenPaperTradeWithScreenshot = useCallback(
    async (signal: Parameters<typeof phase79.openPaperTradeFromSignal>[0]) => {
      const ok = await phase79.openPaperTradeFromSignal(signal);
      if (ok) {
        captureAndSendScreenshot(`Paper SHORT OPEN ${signal.symbol}`, false);
      }
      return ok;
    },
    [phase79, captureAndSendScreenshot]
  );

  const handleClosePaperTradeWithScreenshot = useCallback(
    async (tradeId: string, exitPrice?: number) => {
      const ok = await phase79.closePaperTrade(tradeId, exitPrice);
      if (ok) {
        captureAndSendScreenshot(`Paper SHORT CLOSE ${tradeId}`, false);
      }
      return ok;
    },
    [phase79, captureAndSendScreenshot]
  );

  return (
    <div className="h-[100dvh] w-full max-w-full overflow-hidden flex bg-[#080c13] text-[#e6edf5]">
      {!fullscreenChart && (
        <DesktopPrimaryNavRail
          activeTab={primaryTab}
          unreadCount={notifState.unreadCount}
          onSelectTab={handleSelectPrimaryTab}
        />
      )}

      <div className="flex-1 min-w-0 h-full overflow-hidden flex flex-col">
      {/* In-App Real-Time Alert Banner for Validated Signals, EP/SL/TP Hits & 6H Reports */}
      {!fullscreenChart && notifState.latestAlert && (
        <div className="fixed top-4 right-3 z-50 w-[min(92vw,360px)] bg-[#0f1622] border border-[#38bdf8]/50 rounded-md shadow-2xl p-3 text-xs space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                const targetSignalId = notifState.latestAlert?.signalId;
                notifState.clearUnread();
                notifState.dismissLatestAlert();
                if (targetSignalId) {
                  handleOpenSignalDetailFromAnyView(targetSignalId);
                } else {
                  handleSelectPrimaryTab('ANALYTICS');
                }
              }}
              className="flex items-center gap-1.5 font-mono font-semibold text-[#38bdf8] hover:underline text-left cursor-pointer truncate"
            >
              <Bell className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{notifState.latestAlert.title}</span>
            </button>
            <button
              type="button"
              aria-label="Dismiss notification"
              onClick={() => notifState.dismissLatestAlert()}
              className="text-[#94a3b8] hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <pre className="whitespace-pre-wrap font-mono text-[11px] text-[#cbd5e1] max-h-28 overflow-y-auto leading-snug">
            {notifState.latestAlert.message}
          </pre>
        </div>
      )}

      {!showChartTerminal && showScannerDashboard && (
        <ScannerDashboardView
          state={scannerState.state}
          offline={scannerState.offline}
          universe={scannerState.universe}
          query={scannerState.query}
          loading={scannerState.loading}
          error={scannerState.error}
          onUpdateQuery={scannerState.updateQuery}
          onRefresh={() => void scannerState.refreshAll()}
          onControl={scannerState.sendControl}
          onBack={() => setShowScannerDashboard(false)}
        />
      )}

      {!showChartTerminal && !showScannerDashboard && primaryTab === 'HOME' && (
        <HomeOverviewView
          analytics={navData.analytics}
          latestSignals={navData.archive.items}
          latestNotifications={notifState.notifications}
          latestReport6h={navData.analytics?.reports6h[0] ?? notifState.reports6h[0] ?? null}
          exchangeStatuses={exchangeStatuses}
          scannerState={scannerState.state}
          scannerOffline={scannerState.offline}
          loading={navData.loading}
          onRefresh={() => {
            void navData.refreshAll();
            void notifState.refreshNotifications();
            void scannerState.refreshAll();
          }}
          onOpenTerminal={() => setShowChartTerminal(true)}
          onOpenScanner={() => setShowScannerDashboard(true)}
          onNavigateTab={handleSelectPrimaryTab}
          onOpenSignalDetail={handleOpenSignalDetailFromAnyView}
        />
      )}

      {!showChartTerminal && !showScannerDashboard && primaryTab === 'SIGNAL' && (
        <SignalArchiveView
          archive={navData.archive}
          query={navData.archiveQuery}
          selectedDetail={navData.selectedSignalDetail}
          loading={navData.loading}
          onUpdateQuery={navData.updateArchiveQuery}
          onSelectSignal={(signalId) => void navData.fetchSignalDetail(signalId)}
          onCloseDetail={navData.clearSelectedSignal}
          onRefresh={() => void navData.refreshAll()}
        />
      )}

      {!showChartTerminal && !showScannerDashboard && primaryTab === 'ANALYTICS' && (
        <AnalyticsPerformanceView
          analytics={navData.analytics}
          signals={navData.archive.items}
          loading={navData.loading}
          onRefresh={() => void navData.refreshAll()}
          onOpenSignalDetail={handleOpenSignalDetailFromAnyView}
        />
      )}

      {!showChartTerminal && !showScannerDashboard && primaryTab === 'SETTINGS' && (
        <SettingsControlView
          settings={navData.settings}
          loading={navData.loading || scannerState.loading}
          error={navData.settingsError ?? scannerState.error}
          telegramTestResult={navData.telegramTestResult}
          onUpdateTelegram={navData.updateTelegramSettings}
          onSendTelegramTest={navData.sendTelegramTest}
          onUpdateNotifications={navData.updateNotificationPrefs}
          onAddExchange={navData.addCustomExchange}
          onUpdateAllocatedMargin={navData.updateAllocatedMargin}
          scannerConfig={scannerState.state?.config ?? null}
          onUpdateScannerConfig={scannerState.updateConfig}
        />
      )}

      {showChartTerminal && (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden pb-[calc(56px+env(safe-area-inset-bottom))] lg:pb-0">
      {/* Top Application Menu, Tabs & Chart Toolbars */}
      {fullscreenChart ? (
        <div className="h-9 lg:h-8 px-3 bg-[#0b1019] border-b border-[#1e293b] flex items-center justify-between text-xs font-mono shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <span className="font-display font-bold text-[#e6edf5] truncate">ASRAFUL DELTARIVER</span>
            <span className="text-[#38bdf8] truncate">
              {activePane.symbol} · {activePane.timeframe} · {activePane.clusterSettings.displayMode}
            </span>
            <span
              className={
                activeFeedStatus === 'LIVE'
                  ? 'text-emerald-400 shrink-0'
                  : activeFeedStatus === 'REST_POLLING'
                    ? 'text-sky-400 shrink-0'
                    : activeFeedStatus === 'DELAYED' || activeFeedStatus === 'STALE'
                      ? 'text-amber-300 shrink-0'
                      : 'text-red-400 shrink-0'
              }
            >
              {activeFeedStatus.replace(/_/g, ' ')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFullscreenChart(false)}
            className="px-2.5 py-1 rounded bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Minimize2 className="w-3 h-3" />
            <span className="hidden sm:inline">Exit Fullscreen (Esc / F)</span>
            <span className="sm:hidden">Exit</span>
          </button>
        </div>
      ) : (
        <TopTerminalBar
          tabs={workspace.tabs}
          activeTabId={workspace.activeTabId}
          activePane={activePane}
          feedStatus={activeFeedStatus}
          exchangeStatuses={exchangeStatuses}
          anyExchangeEnabled={anyExchangeEnabled}
          actionLoading={actionLoading}
          layoutMode={workspace.layoutMode}
          syncTimeframe={workspace.syncTimeframe}
          syncCrosshair={workspace.syncCrosshair}
          syncScroll={workspace.syncScroll}
          syncZoom={workspace.syncZoom ?? true}
          shareDrawings={workspace.shareDrawings ?? true}
          showSessionMarkers={workspace.showSessionMarkers ?? true}
          timeLabelMode={workspace.timeLabelMode ?? 'UTC'}
          profileBarWidthScale={workspace.profileBarWidthScale ?? 1}
          savedPresets={savedPresets}
          fullscreenChart={fullscreenChart}
          leftCollapsed={workspace.panels.leftCollapsed}
          rightCollapsed={workspace.panels.rightCollapsed}
          bottomCollapsed={workspace.panels.bottomCollapsed}
          mobileToolsOpen={mobileToolsOpen}
          canUndo={canUndoDrawing}
          canRedo={canRedoDrawing}
          onSelectTab={selectTab}
          onAddTab={addTickerTab}
          onCloseTab={closeTickerTab}
          onUpdateMarket={updateActiveMarket}
          onUpdateClusterSettings={(patch) => updatePaneClusterSettings(activePaneId, patch)}
          onSetLayoutMode={setLayoutMode}
          onUpdateSync={updateSyncOptions}
          onOpenIndicatorEditor={() => setIndicatorEditorOpen(true)}
          onToggleLeftPanel={() => updatePanels({ leftCollapsed: !workspace.panels.leftCollapsed })}
          onToggleRightPanel={() => updatePanels({ rightCollapsed: !workspace.panels.rightCollapsed })}
          onToggleBottomPanel={() => updatePanels({ bottomCollapsed: !workspace.panels.bottomCollapsed })}
          onToggleMobileTools={() => setMobileToolsOpen((v) => !v)}
          onToggleFullscreen={() => setFullscreenChart((v) => !v)}
          onUndo={undoDrawing}
          onRedo={redoDrawing}
          onSaveWorkspace={saveWorkspacePreset}
          onRestoreWorkspace={restoreWorkspacePreset}
          onResetWorkspace={resetWorkspaceDefault}
          onConnectFeeds={() => void handleConnectPublicFeeds()}
          onDisconnectFeeds={() => void handleDisconnectPublicFeeds()}
          onCaptureScreenshot={() => captureAndSendScreenshot('Manual Snapshot', true)}
          onExportWorkspaceJson={() => {
            const blob = new Blob([JSON.stringify(workspace, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `deltariver-workspace-${Date.now()}.json`;
            a.click();
            URL.revokeObjectURL(url);
            setTerminalToast('Workspace JSON exported.');
          }}
          onImportWorkspaceJson={(rawJson) => {
            try {
              const parsed = JSON.parse(rawJson);
              if (parsed && typeof parsed === 'object' && Array.isArray(parsed.panes) && Array.isArray(parsed.tabs)) {
                restoreWorkspacePreset(parsed);
                setTerminalToast(`Workspace "${parsed.name ?? 'Imported'}" restored.`);
              } else {
                setTerminalToast('Invalid workspace JSON schema.');
              }
            } catch {
              setTerminalToast('Failed to parse workspace JSON file.');
            }
          }}
          unreadAlertsCount={notifState.unreadCount}
          telegramConfigured={notifState.telegramStatus.configured}
          onOpenBottomModule={(tab) => {
            if (tab === 'NOTIFICATIONS') {
              notifState.clearUnread();
            }
            updatePanels({ bottomCollapsed: false, activeBottomTab: tab });
          }}
        />
      )}

      {terminalToast && (
        <div className="px-3 py-1 bg-[#172235] border-b border-[#3b82f6]/40 flex items-center justify-between text-[11px] font-mono text-sky-200 shrink-0">
          <span>{terminalToast}</span>
          <button
            type="button"
            onClick={() => setTerminalToast(null)}
            className="text-[#94a3b8] hover:text-white cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Precise Exchange Connection Error Banner (never hidden silently) */}
      {!fullscreenChart && activeExchangeErrors.length > 0 && (
        <div className="px-3 py-1 bg-red-950/60 border-b border-red-500/40 flex items-center justify-between gap-2 text-[11px] font-mono text-red-200 shrink-0">
          <div className="truncate">
            {activeExchangeErrors.map((item) => `${item.ex}: ${item.err}`).join(' | ')}
          </div>
          <button
            type="button"
            onClick={() => updatePanels({ bottomCollapsed: false, activeBottomTab: 'CONNECTIVITY' })}
            className="px-2 py-0.5 rounded bg-red-500/25 hover:bg-red-500/40 text-red-100 shrink-0 cursor-pointer"
          >
            Inspect
          </button>
        </div>
      )}

      {/* Middle Terminal Workstation */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Left Vertical Drawing Tools Rail (always visible on desktop, toggleable on mobile) */}
        {!fullscreenChart && (
          <div className={mobileToolsOpen ? 'flex h-full shrink-0' : 'hidden lg:flex h-full shrink-0'}>
            <DrawingToolsRail
              activeTool={activeTool}
              drawingsCount={drawings.filter((d) => d.paneId === activePaneId).length}
              onSelectTool={(tool) => {
                setActiveTool(tool);
                setMobileToolsOpen(false);
              }}
              onClearDrawings={() => clearPaneDrawings(activePaneId)}
              onUndo={undoDrawing}
              onRedo={redoDrawing}
            />
          </div>
        )}

        {/* Desktop Left Market Watchlist + Resizer */}
        {!fullscreenChart && !workspace.panels.leftCollapsed && (
          <div className="hidden lg:flex h-full shrink-0">
            <LeftWatchlistSidebar
              items={watchlist}
              selectedSymbol={activePane.symbol}
              selectedExchange={activePane.exchange}
              width={workspace.panels.leftWidth}
              onSelectSymbol={(sym, ex) => updateActiveMarket({ symbol: sym, exchange: ex })}
              onOpenInNewTab={(sym, ex) => addTickerTab(sym, ex, activePane.timeframe)}
              onCollapse={() => updatePanels({ leftCollapsed: true })}
            />
            <div
              role="separator"
              aria-orientation="vertical"
              title="Drag to resize Watchlist"
              onMouseDown={(e) => startPanelResize('LEFT', e)}
              className="w-1 h-full bg-[#1e293b] hover:bg-[#3b82f6] cursor-col-resize transition-colors shrink-0"
            />
          </div>
        )}

        {/* Center Multi-Chart Workspace + Dockable Bottom Order Flow Dock */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          <div className={`flex-1 min-h-0 grid gap-px bg-[#1e293b] overflow-hidden ${gridClass}`}>
            {visiblePanes.map((pane) => {
              const series = resolvePaneSeries(pane);
              return (
                <DeltaRiverChartCanvas
                  key={pane.paneId}
                  pane={pane}
                  isActivePane={pane.paneId === activePaneId}
                  candles={series.candles}
                  feedStatus={feedStatusForExchange(pane.exchange)}
                  volumeProfile={series.volumeProfile}
                  orderBook={series.orderBook}
                  orderBookHistory={series.orderBookHistory}
                  largeTrades={series.largeTrades}
                  paperTrades={phase79.paperTrades}
                  indicators={workspace.indicators}
                  activeTool={activeTool}
                  drawings={drawings}
                  sharedCrosshair={sharedCrosshair}
                  syncCrosshair={workspace.syncCrosshair}
                  syncScroll={workspace.syncScroll}
                  syncZoom={workspace.syncZoom ?? true}
                  shareDrawings={workspace.shareDrawings ?? true}
                  showSessionMarkers={workspace.showSessionMarkers ?? true}
                  timeLabelMode={workspace.timeLabelMode ?? 'UTC'}
                  profileBarWidthScale={workspace.profileBarWidthScale ?? 1}
                  sharedBarsCount={sharedBarsCount}
                  onBarsCountChange={setSharedBarsCount}
                  sharedScrollRightOffset={sharedScrollRightOffset}
                  onSelectPane={setActivePaneId}
                  onToggleLink={togglePaneLink}
                  onCrosshairMove={setSharedCrosshair}
                  onScrollOffsetChange={setSharedScrollRightOffset}
                  onAddDrawing={addDrawing}
                  onClearPaneDrawings={clearPaneDrawings}
                  onToggleSessionMarkers={() =>
                    updateSyncOptions({ showSessionMarkers: !(workspace.showSessionMarkers ?? true) })
                  }
                  onCycleTimeLabelMode={() => {
                    const order: Array<'UTC' | 'BDT' | 'LOCAL'> = ['UTC', 'BDT', 'LOCAL'];
                    const cur = workspace.timeLabelMode ?? 'UTC';
                    const next = order[(order.indexOf(cur) + 1) % order.length];
                    updateSyncOptions({ timeLabelMode: next });
                  }}
                  onSelectTool={setActiveTool}
                  onVpRangeDrawn={handleVpRangeDrawn}
                  onToolComplete={() => setActiveTool('CURSOR')}
                  onConnectLive={() => void handleConnectPublicFeeds()}
                />
              );
            })}
          </div>

          {!fullscreenChart && !workspace.panels.bottomCollapsed && (
            <>
              <div
                role="separator"
                aria-orientation="horizontal"
                title="Drag to resize Order Flow Dock"
                onMouseDown={(e) => startPanelResize('BOTTOM', e)}
                className="h-1 w-full bg-[#1e293b] hover:bg-[#3b82f6] cursor-row-resize transition-colors shrink-0"
              />
              <BottomOrderFlowDock
                height={workspace.panels.bottomHeight}
                activeTab={workspace.panels.activeBottomTab}
                exchange={activePane.exchange}
                symbol={activePane.symbol}
                timeframe={activePane.timeframe}
                feedStatus={activeFeedStatus}
                candles={activeCandles}
                volumeProfile={activeVolumeProfile}
                deltaAnalytics={deltaAnalytics}
                imbalanceSummary={imbalanceSummary}
                largeTrades={largeTrades}
                orderBook={activeOrderBook}
                orderBookHistory={activeOrderBookHistory}
                liquiditySweeps={liquiditySweeps}
                activeSignal={activeSignal}
                strategyVersions={phase79.strategyVersions}
                approvedSignals={phase79.approvedSignals}
                rejectedSignals={phase79.rejectedSignals}
                agentDecisions={phase79.agentDecisions}
                backtestRuns={phase79.backtestRuns}
                paperAccount={phase79.paperAccount}
                paperTrades={phase79.paperTrades}
                loadingSignals={phase79.loadingSignals}
                loadingBacktest={phase79.loadingBacktest}
                loadingPaper={phase79.loadingPaper}
                phase79Error={phase79.phase79Error}
                exchangeStatuses={exchangeStatuses}
                persistence={persistence}
                health={health}
                logs={logs}
                actionLoading={actionLoading}
                notifications={notifState.notifications}
                trackedSignals={notifState.trackedSignals}
                reports6h={notifState.reports6h}
                currentWindow={notifState.currentWindow}
                telegramStatus={notifState.telegramStatus}
                notificationsLoading={notifState.loading}
                onRefreshNotifications={() => void notifState.refreshNotifications()}
                onRetryTelegram={() => void notifState.retryTelegram()}
                onRun6HourReportCheck={() => void notifState.run6HourReportCheck()}
                onTabChange={(tab) => {
                  if (tab === 'NOTIFICATIONS') {
                    notifState.clearUnread();
                  }
                  updatePanels({ activeBottomTab: tab });
                }}
                onCollapse={() => updatePanels({ bottomCollapsed: true })}
                onEvaluateSignal={phase79.evaluateSignal}
                onOpenPaperTrade={handleOpenPaperTradeWithScreenshot}
                onRunBacktest={phase79.runBacktest}
                onClosePaperTrade={handleClosePaperTradeWithScreenshot}
                onResetPaperBalance={phase79.resetPaperBalance}
                onConnectExchanges={connectExchanges}
                onDisconnectExchanges={disconnectExchanges}
                customIndicators={customIndicators}
                volumeFilter={volumeFilter}
                onUpdateVolumeFilter={setVolumeFilter}
                onRefreshPaperState={() => void phase79.refreshPhase79()}
              />
            </>
          )}
        </div>

        {/* Desktop Right DOM / Volume Profile / SHORT AI Sidebar + Resizer */}
        {!fullscreenChart && !workspace.panels.rightCollapsed && (
          <div className="hidden lg:flex h-full shrink-0">
            <div
              role="separator"
              aria-orientation="vertical"
              title="Drag to resize DOM Sidebar"
              onMouseDown={(e) => startPanelResize('RIGHT', e)}
              className="w-1 h-full bg-[#1e293b] hover:bg-[#3b82f6] cursor-col-resize transition-colors shrink-0"
            />
            <RightDomSidebar
              width={workspace.panels.rightWidth}
              activeTab={workspace.panels.activeRightTab}
              exchange={activePane.exchange}
              symbol={activePane.symbol}
              timeframe={activePane.timeframe}
              orderBook={activeOrderBook}
              liquiditySweeps={liquiditySweeps}
              volumeProfile={activeVolumeProfile}
              profileMode={profileMode}
              valueAreaPct={valueAreaPct}
              totalBars={activeCandles.length}
              rangeStartIdx={effectiveStartIdx}
              rangeEndIdx={effectiveEndIdx}
              drawings={profileDrawings}
              activeSignal={activeSignal}
              loadingSignals={phase79.loadingSignals}
              onTabChange={(tab) => updatePanels({ activeRightTab: tab })}
              onCollapse={() => updatePanels({ rightCollapsed: true })}
              onFetchOrderBookReplay={fetchOrderBookReplay}
              onProfileModeChange={setProfileMode}
              onValueAreaPctChange={setValueAreaPct}
              onRangeChange={(s, e) => {
                setRangeStartIdx(s);
                setRangeEndIdx(e);
              }}
              onAddDrawing={(marker) =>
                setProfileDrawings((prev) => [
                  ...prev,
                  { ...marker, id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
                ])
              }
              onRemoveDrawing={(id) =>
                setProfileDrawings((prev) => prev.filter((d) => d.id !== id))
              }
              onEvaluateSignal={() =>
                void phase79.evaluateSignal({
                  exchange: activePane.exchange,
                  symbol: activePane.symbol,
                  timeframe: activePane.timeframe === '1h' ? '1h' : '15m',
                  strategyVersion: phase79.strategyVersions[0]?.version ?? 'v1.0-short-core',
                })
              }
              onOpenFullSignals={() =>
                updatePanels({ bottomCollapsed: false, activeBottomTab: 'AGENTS_SHORT' })
              }
            />
          </div>
        )}

        {/* Android / Mobile Slide-Over Drawers */}
        {mobileDrawer !== 'NONE' && (
          <div className="fixed inset-0 z-40 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/70"
              onClick={() => setMobileDrawer('NONE')}
              aria-hidden="true"
            />
            {mobileDrawer === 'WATCHLIST' && (
              <div className="relative z-10 h-full w-[88vw] max-w-[320px]">
                <LeftWatchlistSidebar
                  items={watchlist}
                  selectedSymbol={activePane.symbol}
                  selectedExchange={activePane.exchange}
                  width={296}
                  onSelectSymbol={(sym, ex) => {
                    updateActiveMarket({ symbol: sym, exchange: ex });
                    setMobileDrawer('NONE');
                  }}
                  onOpenInNewTab={(sym, ex) => {
                    addTickerTab(sym, ex, activePane.timeframe);
                    setMobileDrawer('NONE');
                  }}
                  onCollapse={() => setMobileDrawer('NONE')}
                />
              </div>
            )}
            {mobileDrawer === 'DOM' && (
              <div className="relative z-10 ml-auto h-full w-[88vw] max-w-[320px]">
                <RightDomSidebar
                  width={310}
                  activeTab={workspace.panels.activeRightTab}
                  exchange={activePane.exchange}
                  symbol={activePane.symbol}
                  timeframe={activePane.timeframe}
                  orderBook={activeOrderBook}
                  liquiditySweeps={liquiditySweeps}
                  volumeProfile={activeVolumeProfile}
                  profileMode={profileMode}
                  valueAreaPct={valueAreaPct}
                  totalBars={activeCandles.length}
                  rangeStartIdx={effectiveStartIdx}
                  rangeEndIdx={effectiveEndIdx}
                  drawings={profileDrawings}
                  activeSignal={activeSignal}
                  loadingSignals={phase79.loadingSignals}
                  onTabChange={(tab) => updatePanels({ activeRightTab: tab })}
                  onCollapse={() => setMobileDrawer('NONE')}
                  onFetchOrderBookReplay={fetchOrderBookReplay}
                  onProfileModeChange={setProfileMode}
                  onValueAreaPctChange={setValueAreaPct}
                  onRangeChange={(s, e) => {
                    setRangeStartIdx(s);
                    setRangeEndIdx(e);
                  }}
                  onAddDrawing={(marker) =>
                    setProfileDrawings((prev) => [
                      ...prev,
                      { ...marker, id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}` },
                    ])
                  }
                  onRemoveDrawing={(id) =>
                    setProfileDrawings((prev) => prev.filter((d) => d.id !== id))
                  }
                  onEvaluateSignal={() =>
                    void phase79.evaluateSignal({
                      exchange: activePane.exchange,
                      symbol: activePane.symbol,
                      timeframe: activePane.timeframe === '1h' ? '1h' : '15m',
                      strategyVersion: phase79.strategyVersions[0]?.version ?? 'v1.0-short-core',
                    })
                  }
                  onOpenFullSignals={() => {
                    updatePanels({ bottomCollapsed: false, activeBottomTab: 'AGENTS_SHORT' });
                    setMobileDrawer('NONE');
                  }}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Android / Mobile Bottom Panel Switcher */}
      {!fullscreenChart && (
        <div className="lg:hidden h-11 px-2 bg-[#0b1019] border-t border-[#1e293b] flex items-center justify-around gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileDrawer((d) => (d === 'WATCHLIST' ? 'NONE' : 'WATCHLIST'))}
            className={`flex-1 h-8 rounded text-xs font-mono flex items-center justify-center gap-1.5 cursor-pointer ${
              mobileDrawer === 'WATCHLIST' ? 'bg-[#2563eb] text-white' : 'bg-[#111927] text-[#e6edf5]'
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>Watchlist</span>
          </button>
          <button
            type="button"
            onClick={() => updatePanels({ bottomCollapsed: !workspace.panels.bottomCollapsed })}
            className={`flex-1 h-8 rounded text-xs font-mono flex items-center justify-center gap-1.5 cursor-pointer ${
              !workspace.panels.bottomCollapsed ? 'bg-[#2563eb] text-white' : 'bg-[#111927] text-[#e6edf5]'
            }`}
          >
            <PanelBottom className="w-3.5 h-3.5" />
            <span>Order Flow</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileDrawer((d) => (d === 'DOM' ? 'NONE' : 'DOM'))}
            className={`flex-1 h-8 rounded text-xs font-mono flex items-center justify-center gap-1.5 cursor-pointer ${
              mobileDrawer === 'DOM' ? 'bg-[#2563eb] text-white' : 'bg-[#111927] text-[#e6edf5]'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>DOM / AI</span>
          </button>
        </div>
      )}

      {/* DeltaRiver 17-Category Indicator & Drawings Editor Modal */}
      <IndicatorEditorModal
        open={indicatorEditorOpen}
        indicators={workspace.indicators}
        candles={activeCandles}
        customIndicators={customIndicators}
        drawings={drawings}
        onUpdateDrawing={updateDrawing}
        onDeleteDrawing={deleteDrawing}
        onAddCustomIndicator={(def) => setCustomIndicators((prev) => [def, ...prev])}
        onUpdateCustomIndicator={(id, patch) =>
          setCustomIndicators((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)))
        }
        onDeleteCustomIndicator={(id) =>
          setCustomIndicators((prev) => prev.filter((c) => c.id !== id))
        }
        onUpdateIndicator={updateIndicator}
        onResetDefaults={resetIndicators}
        onClose={() => setIndicatorEditorOpen(false)}
      />
      </div>
      )}

      {/* Fixed Mobile Bottom Navigation (4 Exact Primary Tabs with Android safe-area support) */}
      {!fullscreenChart && (
        <MobileBottomNav
          activeTab={primaryTab}
          unreadCount={notifState.unreadCount}
          onSelectTab={handleSelectPrimaryTab}
        />
      )}
      <AdminUnlockModal
        open={adminModalOpen}
        authenticated={adminAuthenticated}
        onClose={() => setAdminModalOpen(false)}
        onAuthenticated={() => setAdminAuthenticated(true)}
      />
      </div>
    </div>
  );
}
