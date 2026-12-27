import { useCallback, useEffect, useState } from 'react';
import type { ExchangeCode, Timeframe } from '../types/trading.ts';
import type {
  ChartDrawingObject,
  ChartLayoutMode,
  ChartPaneConfig,
  ClusterVisualSettings,
  DrawingToolType,
  IndicatorCategoryKey,
  IndicatorConfigItem,
  PanelLayoutSettings,
  SavedWorkspacePreset,
  TerminalTickerTab,
} from '../types/terminal.ts';
import { DEFAULT_TERMINAL_INDICATORS } from '../engine/terminalOverlays.ts';

export const TERMINAL_STORAGE_KEY = 'asraful_deltariver_terminal_v1';

export const DEFAULT_CLUSTER_SETTINGS: ClusterVisualSettings = {
  displayMode: 'BUY_SELL_VOLUME',
  chartStyle: 'FOOTPRINT',
  clusterWidth: 'MEDIUM',
  pricePrecision: 2,
  volumePrecision: 2,
  minVolumeFilter: 0,
  highlightPoc: true,
  showMaxDelta: true,
  showDiagonalImbalance: true,
  showStackedImbalance: true,
  bidColor: '#ef4444',
  askColor: '#10b981',
  pocColor: '#f59e0b',
  imbalanceColor: '#38bdf8',
  transparency: 0.52,
};

export const DEFAULT_PANEL_LAYOUT: PanelLayoutSettings = {
  leftWidth: 230,
  leftCollapsed: false,
  rightWidth: 304,
  rightCollapsed: false,
  bottomHeight: 224,
  bottomCollapsed: false,
  activeRightTab: 'DOM',
  activeBottomTab: 'DUAL_CVD',
};

export function createDefaultWorkspaceSnapshot(): SavedWorkspacePreset {
  const defaultTabs: TerminalTickerTab[] = [
    {
      id: 'tab-btc',
      title: 'BTCUSDT',
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      linked: true,
      clusterSettings: { ...DEFAULT_CLUSTER_SETTINGS },
    },
    {
      id: 'tab-eth',
      title: 'ETHUSDT',
      exchange: 'BINANCE_FUTURES',
      symbol: 'ETHUSDT',
      timeframe: '15m',
      linked: true,
      clusterSettings: { ...DEFAULT_CLUSTER_SETTINGS, pricePrecision: 2 },
    },
    {
      id: 'tab-sol',
      title: 'SOLUSDT',
      exchange: 'BYBIT_PERP',
      symbol: 'SOLUSDT',
      timeframe: '1h',
      linked: false,
      clusterSettings: { ...DEFAULT_CLUSTER_SETTINGS, pricePrecision: 2 },
    },
  ];

  const defaultPanes: ChartPaneConfig[] = [
    {
      paneId: 'pane-1',
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '15m',
      linked: true,
      clusterSettings: { ...DEFAULT_CLUSTER_SETTINGS },
    },
    {
      paneId: 'pane-2',
      exchange: 'BINANCE_FUTURES',
      symbol: 'ETHUSDT',
      timeframe: '15m',
      linked: true,
      clusterSettings: { ...DEFAULT_CLUSTER_SETTINGS },
    },
    {
      paneId: 'pane-3',
      exchange: 'BYBIT_PERP',
      symbol: 'SOLUSDT',
      timeframe: '15m',
      linked: true,
      clusterSettings: { ...DEFAULT_CLUSTER_SETTINGS },
    },
    {
      paneId: 'pane-4',
      exchange: 'BINANCE_FUTURES',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      linked: false,
      clusterSettings: { ...DEFAULT_CLUSTER_SETTINGS, displayMode: 'DELTA' },
    },
  ];

  return {
    name: 'Default DeltaRiver Terminal',
    savedAtMs: Date.now(),
    layoutMode: '1x1',
    syncTimeframe: true,
    syncCrosshair: true,
    syncScroll: true,
    syncZoom: true,
    shareDrawings: true,
    showSessionMarkers: true,
    timeLabelMode: 'UTC',
    profileBarWidthScale: 1,
    tabs: defaultTabs,
    activeTabId: 'tab-btc',
    panes: defaultPanes,
    panels: { ...DEFAULT_PANEL_LAYOUT },
    indicators: JSON.parse(JSON.stringify(DEFAULT_TERMINAL_INDICATORS)) as Record<
      IndicatorCategoryKey,
      IndicatorConfigItem
    >,
  };
}

export interface DrawingHistoryState {
  drawings: ChartDrawingObject[];
  past: ChartDrawingObject[][];
  future: ChartDrawingObject[][];
}

export function addDrawingWithHistory(
  state: DrawingHistoryState,
  drawing: ChartDrawingObject
): DrawingHistoryState {
  return {
    drawings: [...state.drawings, drawing],
    past: [...state.past.slice(-29), state.drawings],
    future: [],
  };
}

export function undoDrawingHistory(state: DrawingHistoryState): DrawingHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    drawings: previous,
    past: state.past.slice(0, -1),
    future: [state.drawings, ...state.future.slice(0, 29)],
  };
}

export function redoDrawingHistory(state: DrawingHistoryState): DrawingHistoryState {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  return {
    drawings: next,
    past: [...state.past.slice(-29), state.drawings],
    future: state.future.slice(1),
  };
}

export function applyLinkedSelectionToPanes(
  panes: ChartPaneConfig[],
  activePaneId: string,
  patch: { exchange?: ExchangeCode; symbol?: string; timeframe?: Timeframe },
  syncTimeframe: boolean
): ChartPaneConfig[] {
  const activePane = panes.find((p) => p.paneId === activePaneId);
  const activeLinked = activePane?.linked ?? false;

  return panes.map((pane) => {
    const isTarget = pane.paneId === activePaneId;
    const isLinkedPeer = activeLinked && pane.linked && !isTarget;
    if (!isTarget && !isLinkedPeer) return pane;

    return {
      ...pane,
      exchange: isTarget ? (patch.exchange ?? pane.exchange) : activeLinked && patch.exchange ? patch.exchange : pane.exchange,
      symbol: isTarget ? (patch.symbol ?? pane.symbol) : activeLinked && patch.symbol ? patch.symbol : pane.symbol,
      timeframe: isTarget
        ? (patch.timeframe ?? pane.timeframe)
        : syncTimeframe && patch.timeframe
          ? patch.timeframe
          : pane.timeframe,
    };
  });
}

interface PersistedStorageBlob {
  current: SavedWorkspacePreset;
  savedPresets: SavedWorkspacePreset[];
  drawings: ChartDrawingObject[];
}

function loadInitialBlob(): PersistedStorageBlob {
  const fallback: PersistedStorageBlob = {
    current: createDefaultWorkspaceSnapshot(),
    savedPresets: [],
    drawings: [],
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(TERMINAL_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedStorageBlob>;
    const def = createDefaultWorkspaceSnapshot();
    const cur = parsed.current
      ? {
          ...def,
          ...parsed.current,
          panels: { ...def.panels, ...(parsed.current.panels ?? {}) },
          indicators: { ...def.indicators, ...(parsed.current.indicators ?? {}) },
        }
      : def;
    return {
      current: cur,
      savedPresets: Array.isArray(parsed.savedPresets) ? parsed.savedPresets : [],
      drawings: Array.isArray(parsed.drawings) ? parsed.drawings : [],
    };
  } catch {
    return fallback;
  }
}

export function useTerminalWorkspace() {
  const initial = loadInitialBlob();

  const [workspace, setWorkspace] = useState<SavedWorkspacePreset>(initial.current);
  const [savedPresets, setSavedPresets] = useState<SavedWorkspacePreset[]>(initial.savedPresets);
  const [activePaneId, setActivePaneId] = useState<string>(initial.current.panes[0]?.paneId ?? 'pane-1');
  const [activeTool, setActiveTool] = useState<DrawingToolType>('CURSOR');
  const [fullscreenChart, setFullscreenChart] = useState<boolean>(false);
  const [drawingState, setDrawingState] = useState<DrawingHistoryState>({
    drawings: initial.drawings,
    past: [],
    future: [],
  });

  // Synchronized chart state across linked panes
  const [sharedCrosshair, setSharedCrosshair] = useState<{ timeMs: number; price: number } | null>(null);
  const [sharedScrollRightOffset, setSharedScrollRightOffset] = useState<number>(0);
  const [sharedBarsCount, setSharedBarsCount] = useState<number>(12);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const payload: PersistedStorageBlob = {
        current: workspace,
        savedPresets,
        drawings: drawingState.drawings,
      };
      window.localStorage.setItem(TERMINAL_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota issues safely
    }
  }, [workspace, savedPresets, drawingState.drawings]);

  const activeTab =
    workspace.tabs.find((t) => t.id === workspace.activeTabId) ?? workspace.tabs[0];
  const activePane =
    workspace.panes.find((p) => p.paneId === activePaneId) ?? workspace.panes[0];

  const selectTab = useCallback((tabId: string) => {
    setWorkspace((prev) => {
      const found = prev.tabs.find((t) => t.id === tabId);
      if (!found) return prev;
      const nextPanes = prev.panes.map((p, idx) =>
        idx === 0 || (found.linked && p.linked)
          ? {
              ...p,
              exchange: found.exchange,
              symbol: found.symbol,
              timeframe: prev.syncTimeframe || idx === 0 ? found.timeframe : p.timeframe,
              clusterSettings: idx === 0 ? { ...found.clusterSettings } : p.clusterSettings,
            }
          : p
      );
      return { ...prev, activeTabId: tabId, panes: nextPanes };
    });
    setActivePaneId('pane-1');
  }, []);

  const addTickerTab = useCallback((symbol: string, exchange: ExchangeCode, timeframe: Timeframe) => {
    const cleanSym = symbol.trim().toUpperCase();
    const id = `tab-${cleanSym}-${Date.now().toString(36)}`;
    setWorkspace((prev) => {
      const nextTab: TerminalTickerTab = {
        id,
        title: cleanSym,
        exchange,
        symbol: cleanSym,
        timeframe,
        linked: true,
        clusterSettings: { ...DEFAULT_CLUSTER_SETTINGS },
      };
      const nextPanes = applyLinkedSelectionToPanes(
        prev.panes,
        'pane-1',
        { exchange, symbol: cleanSym, timeframe },
        prev.syncTimeframe
      );
      return {
        ...prev,
        tabs: [...prev.tabs, nextTab],
        activeTabId: id,
        panes: nextPanes,
      };
    });
    setActivePaneId('pane-1');
  }, []);

  const closeTickerTab = useCallback((tabId: string) => {
    setWorkspace((prev) => {
      if (prev.tabs.length <= 1) return prev;
      const nextTabs = prev.tabs.filter((t) => t.id !== tabId);
      const nextActive = prev.activeTabId === tabId ? nextTabs[0].id : prev.activeTabId;
      return { ...prev, tabs: nextTabs, activeTabId: nextActive };
    });
  }, []);

  const updateActiveMarket = useCallback(
    (patch: { exchange?: ExchangeCode; symbol?: string; timeframe?: Timeframe }) => {
      setWorkspace((prev) => {
        const nextPanes = applyLinkedSelectionToPanes(
          prev.panes,
          activePaneId,
          patch,
          prev.syncTimeframe
        );
        const nextTabs = prev.tabs.map((t) =>
          t.id === prev.activeTabId && activePaneId === 'pane-1'
            ? {
                ...t,
                title: patch.symbol ?? t.title,
                exchange: patch.exchange ?? t.exchange,
                symbol: patch.symbol ?? t.symbol,
                timeframe: patch.timeframe ?? t.timeframe,
              }
            : t
        );
        return { ...prev, tabs: nextTabs, panes: nextPanes };
      });
    },
    [activePaneId]
  );

  const updatePaneClusterSettings = useCallback(
    (paneId: string, patch: Partial<ClusterVisualSettings>) => {
      setWorkspace((prev) => ({
        ...prev,
        panes: prev.panes.map((p) =>
          p.paneId === paneId ? { ...p, clusterSettings: { ...p.clusterSettings, ...patch } } : p
        ),
        tabs:
          paneId === 'pane-1'
            ? prev.tabs.map((t) =>
                t.id === prev.activeTabId
                  ? { ...t, clusterSettings: { ...t.clusterSettings, ...patch } }
                  : t
              )
            : prev.tabs,
      }));
    },
    []
  );

  const togglePaneLink = useCallback((paneId: string) => {
    setWorkspace((prev) => ({
      ...prev,
      panes: prev.panes.map((p) => (p.paneId === paneId ? { ...p, linked: !p.linked } : p)),
    }));
  }, []);

  const setLayoutMode = useCallback((layoutMode: ChartLayoutMode) => {
    setWorkspace((prev) => ({ ...prev, layoutMode }));
  }, []);

  const updateSyncOptions = useCallback(
    (
      patch: Partial<
        Pick<
          SavedWorkspacePreset,
          | 'syncTimeframe'
          | 'syncCrosshair'
          | 'syncScroll'
          | 'syncZoom'
          | 'shareDrawings'
          | 'showSessionMarkers'
          | 'timeLabelMode'
          | 'profileBarWidthScale'
        >
      >
    ) => {
      setWorkspace((prev) => ({ ...prev, ...patch }));
    },
    []
  );

  const updatePanels = useCallback((patch: Partial<PanelLayoutSettings>) => {
    setWorkspace((prev) => ({ ...prev, panels: { ...prev.panels, ...patch } }));
  }, []);

  const updateIndicator = useCallback(
    (key: IndicatorCategoryKey, patch: Partial<IndicatorConfigItem>) => {
      setWorkspace((prev) => ({
        ...prev,
        indicators: {
          ...prev.indicators,
          [key]: {
            ...prev.indicators[key],
            ...patch,
          },
        },
      }));
    },
    []
  );

  const resetIndicators = useCallback(() => {
    setWorkspace((prev) => ({
      ...prev,
      indicators: JSON.parse(JSON.stringify(DEFAULT_TERMINAL_INDICATORS)) as Record<
        IndicatorCategoryKey,
        IndicatorConfigItem
      >,
    }));
  }, []);

  const saveWorkspacePreset = useCallback(
    (presetName: string) => {
      const trimmed = presetName.trim() || `Workspace ${savedPresets.length + 1}`;
      const snapshot: SavedWorkspacePreset = {
        ...workspace,
        name: trimmed,
        savedAtMs: Date.now(),
      };
      setSavedPresets((prev) => [snapshot, ...prev.filter((p) => p.name !== trimmed)].slice(0, 8));
    },
    [workspace, savedPresets.length]
  );

  const restoreWorkspacePreset = useCallback((preset: SavedWorkspacePreset) => {
    setWorkspace({
      ...createDefaultWorkspaceSnapshot(),
      ...preset,
      savedAtMs: Date.now(),
    });
  }, []);

  const resetWorkspaceDefault = useCallback(() => {
    setWorkspace(createDefaultWorkspaceSnapshot());
    setActivePaneId('pane-1');
  }, []);

  const addDrawing = useCallback((drawing: Omit<ChartDrawingObject, 'id' | 'createdAtMs'>) => {
    const full: ChartDrawingObject = {
      ...drawing,
      id: `DRW-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      createdAtMs: Date.now(),
    };
    setDrawingState((prev) => addDrawingWithHistory(prev, full));
  }, []);

  const undoDrawing = useCallback(() => {
    setDrawingState((prev) => undoDrawingHistory(prev));
  }, []);

  const redoDrawing = useCallback(() => {
    setDrawingState((prev) => redoDrawingHistory(prev));
  }, []);

  const clearPaneDrawings = useCallback((paneId: string) => {
    setDrawingState((prev) => ({
      drawings: prev.drawings.filter((d) => d.paneId !== paneId),
      past: [...prev.past.slice(-29), prev.drawings],
      future: [],
    }));
  }, []);

  const updateDrawing = useCallback((id: string, patch: Partial<ChartDrawingObject>) => {
    setDrawingState((prev) => ({
      drawings: prev.drawings.map((d) => (d.id === id ? { ...d, ...patch } : d)),
      past: [...prev.past.slice(-29), prev.drawings],
      future: [],
    }));
  }, []);

  const deleteDrawing = useCallback((id: string) => {
    setDrawingState((prev) => ({
      drawings: prev.drawings.filter((d) => d.id !== id),
      past: [...prev.past.slice(-29), prev.drawings],
      future: [],
    }));
  }, []);

  return {
    workspace,
    savedPresets,
    activeTab,
    activePane,
    activePaneId,
    setActivePaneId,
    activeTool,
    setActiveTool,
    fullscreenChart,
    setFullscreenChart,
    drawings: drawingState.drawings,
    canUndoDrawing: drawingState.past.length > 0,
    canRedoDrawing: drawingState.future.length > 0,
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
  };
}
