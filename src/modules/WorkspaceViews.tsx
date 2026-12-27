import { useMemo, useState } from 'react';
import type {
  AbsorptionZone,
  BacktestConfig,
  BacktestRunResult,
  CoreModuleDescriptor,
  DeltaAnalyticsSummary,
  ExchangeCode,
  FeedStatus,
  FootprintCandle,
  IndicatorSettingsConfig,
  IndicatorSnapshot,
  LargeTradeEvent,
  LiquiditySweepEvent,
  MathematicsDashboardSummary,
  OrderBookSnapshot,
  PaperAccountState,
  PaperTradeRecord,
  ProfileDrawingMarker,
  ShortSignalCandidate,
  StrategyVersionSpec,
  Timeframe,
  VolumeImbalanceSummary,
  VolumeProfileMode,
  VolumeProfileSummary,
  WorkspaceSection,
} from '../types/trading.ts';
import type { ExchangeStatusClient, PersistenceStatusClient } from '../hooks/useMarketStream.ts';
import type { PersistedAgentDecisionClient } from '../hooks/usePhase79.ts';
import { FootprintCanvasChart } from '../components/FootprintCanvasChart.tsx';
import { VolumeProfilePanel } from '../components/VolumeProfilePanel.tsx';
import { OrderBookHeatmapPanel } from '../components/OrderBookHeatmapPanel.tsx';
import { CvdDeltaAnalyticsPanel } from '../components/CvdDeltaAnalyticsPanel.tsx';
import { MathematicsDashboardPanel } from '../components/MathematicsDashboardPanel.tsx';
import { AgentsSignalsDashboard } from '../components/AgentsSignalsDashboard.tsx';
import { BacktestPaperDashboard } from '../components/BacktestPaperDashboard.tsx';

export interface SystemHealthResponse {
  status: string;
  platform: string;
  phase: string;
  timestampMs: number;
  marketFeedStatus: FeedStatus;
  database: {
    engine: string;
    mode?: 'MYSQL_8' | 'LOCAL_DEV_STORAGE';
    databaseName: string;
    configured: boolean;
    connected: boolean;
    fallbackReason?: string | null;
    storedCounts?: {
      trades: number;
      candles: number;
      orderBookSnapshots: number;
      logs: number;
    };
  };
  telegram: {
    configured: boolean;
    enabled?: boolean;
  };
  signalPolicy: {
    direction: 'SHORT';
    timeframes: string[];
    minScore: number;
    maxLeverage: number;
    minRiskReward: number;
    autoExecution: boolean;
  };
}

export interface SystemLogEntryClient {
  id: number;
  moduleKey: string;
  severity: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  createdAtMs: number;
}

interface WorkspaceViewsProps {
  section: Exclude<WorkspaceSection, 'dashboard'>;
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  feedStatus: FeedStatus;
  candles: FootprintCandle[];
  volumeProfile: VolumeProfileSummary | null;
  profileMode: VolumeProfileMode;
  onProfileModeChange: (mode: VolumeProfileMode) => void;
  valueAreaPct: number;
  onValueAreaPctChange: (pct: number) => void;
  rangeStartIdx: number;
  rangeEndIdx: number;
  onRangeChange: (startIdx: number, endIdx: number) => void;
  drawings: ProfileDrawingMarker[];
  onAddDrawing: (marker: Omit<ProfileDrawingMarker, 'id'>) => void;
  onRemoveDrawing: (id: string) => void;
  multiTimeframeComparison: { tfLabel: string; pocPrice: number; vahPrice: number; valPrice: number } | null;
  imbalanceSummary: VolumeImbalanceSummary;
  deltaAnalytics: DeltaAnalyticsSummary;
  absorptionZones: AbsorptionZone[];
  orderBook: OrderBookSnapshot | null;
  liquiditySweeps: LiquiditySweepEvent[];
  onFetchOrderBookReplay: (exchange: ExchangeCode, symbol: string) => Promise<OrderBookSnapshot[]>;
  largeTrades: LargeTradeEvent[];
  indicators: IndicatorSnapshot[];
  indicatorConfig: IndicatorSettingsConfig;
  onIndicatorConfigChange: (next: IndicatorSettingsConfig) => void;
  onResetIndicatorConfig: () => void;
  mathDashboard: MathematicsDashboardSummary;
  signal: ShortSignalCandidate | null;
  modules: CoreModuleDescriptor[];
  health: SystemHealthResponse | null;
  healthLoading: boolean;
  healthError: string | null;
  exchangeStatuses: Record<ExchangeCode, ExchangeStatusClient> | null;
  persistence: PersistenceStatusClient | null;
  logs: SystemLogEntryClient[];
  actionLoading: boolean;
  actionError: string | null;
  onConnectExchanges: (exchanges?: ExchangeCode[], symbols?: string[]) => Promise<void>;
  onDisconnectExchanges: (exchanges?: ExchangeCode[]) => Promise<void>;
  onFetchReplayCandles: (exchange: ExchangeCode, symbol: string, timeframe: Timeframe) => Promise<FootprintCandle[]>;
  onRetryHealth: () => void;
  // Phase 7-9 props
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
  onEvaluateSignal: (params: {
    exchange: ExchangeCode;
    symbol: string;
    timeframe: '15m' | '1h';
    strategyVersion: string;
  }) => Promise<ShortSignalCandidate | null>;
  onRunBacktest: (
    params: Partial<BacktestConfig> & { compareAllVersions?: boolean }
  ) => Promise<BacktestRunResult | null>;
  onOpenPaperTrade: (signal: ShortSignalCandidate) => Promise<boolean>;
  onClosePaperTrade: (tradeId: string, exitPrice?: number) => Promise<boolean>;
  onResetPaperBalance: (initialBalanceUsd: number) => Promise<void>;
  onNavigateSection: (section: WorkspaceSection) => void;
}

export function WorkspaceViews({
  section,
  exchange,
  symbol,
  timeframe,
  feedStatus,
  candles,
  volumeProfile,
  profileMode,
  onProfileModeChange,
  valueAreaPct,
  onValueAreaPctChange,
  rangeStartIdx,
  rangeEndIdx,
  onRangeChange,
  drawings,
  onAddDrawing,
  onRemoveDrawing,
  multiTimeframeComparison,
  imbalanceSummary,
  deltaAnalytics,
  absorptionZones,
  orderBook,
  liquiditySweeps,
  onFetchOrderBookReplay,
  largeTrades,
  indicators,
  indicatorConfig,
  onIndicatorConfigChange,
  onResetIndicatorConfig,
  mathDashboard,
  signal,
  modules,
  health,
  healthLoading,
  healthError,
  exchangeStatuses,
  persistence,
  logs,
  actionLoading,
  actionError,
  onConnectExchanges,
  onDisconnectExchanges,
  onFetchReplayCandles,
  onRetryHealth,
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
  onEvaluateSignal,
  onRunBacktest,
  onOpenPaperTrade,
  onClosePaperTrade,
  onResetPaperBalance,
  onNavigateSection,
}: WorkspaceViewsProps) {
  const [indicatorFilter, setIndicatorFilter] = useState<'ALL' | IndicatorSnapshot['category']>('ALL');
  const [showIndicatorSettings, setShowIndicatorSettings] = useState<boolean>(false);
  const [hideDisabledIndicators, setHideDisabledIndicators] = useState<boolean>(false);
  const [moduleLayerFilter, setModuleLayerFilter] = useState<'ALL' | 'PRODUCTION' | 'EXPERIMENTAL'>('ALL');
  const [symbolsInput, setSymbolsInput] = useState('BTCUSDT, ETHUSDT, SOLUSDT');

  const filteredIndicators = useMemo(() => {
    return indicators.filter((ind) => {
      if (hideDisabledIndicators && ind.visible === false) return false;
      if (indicatorFilter === 'ALL') return true;
      return ind.category === indicatorFilter;
    });
  }, [indicators, indicatorFilter, hideDisabledIndicators]);

  if (section === 'orderflow') {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
          <div className="xl:col-span-2">
            <FootprintCanvasChart
              symbol={symbol}
              candles={candles}
              feedStatus={feedStatus}
              enableReplayControls
              onFetchStoredReplay={() => onFetchReplayCandles(exchange, symbol, timeframe)}
            />
          </div>
          <VolumeProfilePanel
            profile={volumeProfile}
            mode={profileMode}
            onModeChange={onProfileModeChange}
            valueAreaPct={valueAreaPct}
            onValueAreaPctChange={onValueAreaPctChange}
            totalBars={candles.length}
            rangeStartIdx={rangeStartIdx}
            rangeEndIdx={rangeEndIdx}
            onRangeChange={onRangeChange}
            drawings={drawings}
            onAddDrawing={onAddDrawing}
            onRemoveDrawing={onRemoveDrawing}
            multiTimeframeComparison={multiTimeframeComparison}
          />
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
            <div className="text-xs text-[#64748b]">Stacked Imbalance Zones</div>
            <div className="mt-1 font-mono text-lg font-semibold text-[#e6edf5]">
              {candles.length === 0 ? '--' : `${imbalanceSummary.stackedZones.length} zones`}
            </div>
            <p className="mt-1 text-xs text-[#94a3b8]">
              {imbalanceSummary.stackedZones.length > 0
                ? `${imbalanceSummary.stackedZones[0].direction} (${imbalanceSummary.stackedZones[0].consecutiveLevels} ticks)`
                : '3+ consecutive diagonal imbalances (>= 300%).'}
            </p>
          </div>

          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
            <div className="text-xs text-[#64748b]">Diagonal Imbalances (Buy / Sell)</div>
            <div className="mt-1 font-mono text-lg font-semibold text-[#e6edf5]">
              {candles.length === 0
                ? '--'
                : `${imbalanceSummary.diagonalBuyCount} / ${imbalanceSummary.diagonalSellCount}`}
            </div>
            <p className="mt-1 text-xs text-[#94a3b8]">Ask[p] vs Bid[p-1] and Bid[p] vs Ask[p+1] ratios.</p>
          </div>

          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
            <div className="text-xs text-[#64748b]">Volume Imbalances (Buy / Sell)</div>
            <div className="mt-1 font-mono text-lg font-semibold text-[#e6edf5]">
              {candles.length === 0
                ? '--'
                : `${imbalanceSummary.horizontalBuyCount} / ${imbalanceSummary.horizontalSellCount}`}
            </div>
            <p className="mt-1 text-xs text-[#94a3b8]">Same-price level Ask vs Bid dominance (&ge; 3.0x).</p>
          </div>

          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
            <div className="text-xs text-[#64748b]">Session / Rolling CVD</div>
            <div className="mt-1 font-mono text-lg font-semibold text-[#e6edf5]">
              {candles.length === 0
                ? '--'
                : `${deltaAnalytics.sessionCvd.toFixed(1)} / ${deltaAnalytics.rollingCvd.toFixed(1)}`}
            </div>
            <p className="mt-1 text-xs text-[#94a3b8]">UTC daily session reset &amp; 10-bar rolling sum.</p>
          </div>
        </div>

        <CvdDeltaAnalyticsPanel analytics={deltaAnalytics} feedStatus={feedStatus} />
      </div>
    );
  }

  if (section === 'liquidity') {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <OrderBookHeatmapPanel
          orderBook={orderBook}
          exchange={exchange}
          symbol={symbol}
          liquiditySweeps={liquiditySweeps}
          onFetchOrderBookReplay={onFetchOrderBookReplay}
        />
        <div className="space-y-4">
          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1e293b]">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Executed Large Trades (&ge; $100k)</h3>
                <p className="text-[11px] font-mono text-[#64748b]">Filled tape prints — strictly separate from resting book walls</p>
              </div>
              <span className="font-mono text-xs text-[#64748b]">{largeTrades.length} prints</span>
            </div>
            {largeTrades.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94a3b8]">
                No institutional prints (&ge; $100,000 USDT) recorded in active session yet.
              </div>
            ) : (
              <div className="divide-y divide-[#151e2e] max-h-[220px] overflow-y-auto text-xs font-mono">
                {largeTrades.slice(0, 15).map((t) => (
                  <div key={t.id} className="px-4 py-2 flex items-center justify-between">
                    <span className={t.side === 'BUY' ? 'text-emerald-400' : 'text-red-400'}>
                      {t.side} {t.symbol}
                    </span>
                    <span className="text-[#e6edf5]">{t.price}</span>
                    <span className="text-[#94a3b8]">${Math.round(t.notionalUsd).toLocaleString('en-US')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#1e293b]">
              <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Absorption Detection</h3>
              <span className="font-mono text-xs text-[#64748b]">{absorptionZones.length} zones</span>
            </div>
            {absorptionZones.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#94a3b8]">
                {candles.length === 0
                  ? 'Connect live feeds or load DEMO candles to detect passive limit absorption.'
                  : 'No absorption events detected in current candle window.'}
              </div>
            ) : (
              <div className="divide-y divide-[#151e2e] text-xs font-mono">
                {absorptionZones.slice(0, 6).map((z) => (
                  <div key={`${z.candleTimeMs}-${z.price}`} className="px-4 py-2 flex items-center justify-between">
                    <span className="text-amber-400">{z.absorbedSide}</span>
                    <span className="text-[#e6edf5]">POC {z.price}</span>
                    <span className="text-[#94a3b8]">Δ {z.delta} · {z.priceDisplacementPct}%</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (section === 'indicators') {
    const updateNumSetting = (key: Exclude<keyof IndicatorSettingsConfig, 'visibleMap'>, raw: string) => {
      const val = Number(raw);
      if (!Number.isFinite(val) || val <= 0) return;
      onIndicatorConfigChange({
        ...indicatorConfig,
        [key]: val,
      });
    };

    const toggleIndicatorVisibility = (id: number) => {
      const curVisible = indicatorConfig.visibleMap[id] !== false;
      onIndicatorConfigChange({
        ...indicatorConfig,
        visibleMap: {
          ...indicatorConfig.visibleMap,
          [id]: !curVisible,
        },
      });
    };

    return (
      <div className="space-y-4">
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-semibold text-[#e6edf5]">
                20 Technical Indicators &amp; Mathematical Analysis Engine
              </h3>
              <p className="text-xs text-[#94a3b8] mt-0.5">
                Configurable parameters &amp; per-indicator visibility · Correlation-adjusted Bayesian calibration
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setHideDisabledIndicators((p) => !p)}
                className={`px-3 py-1 rounded border text-xs font-mono cursor-pointer ${
                  hideDisabledIndicators
                    ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                    : 'border-[#1e293b] bg-[#090d14] text-[#94a3b8]'
                }`}
              >
                {hideDisabledIndicators ? 'Hiding Disabled' : 'Show All Rows'}
              </button>
              <button
                type="button"
                onClick={() => setShowIndicatorSettings((p) => !p)}
                className="px-3 py-1 rounded border border-[#1e293b] bg-[#090d14] text-xs font-medium text-[#e6edf5] hover:bg-[#172235] cursor-pointer"
              >
                {showIndicatorSettings ? 'Close Settings' : 'Indicator Settings'}
              </button>
              <div className="flex flex-wrap gap-1 p-1 bg-[#090d14] border border-[#1e293b] rounded-md text-xs">
                {(['ALL', 'Trend', 'Momentum', 'Volatility', 'Volume', 'Quant'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setIndicatorFilter(cat)}
                    className={`px-2.5 py-1 rounded transition-colors whitespace-nowrap cursor-pointer ${
                      indicatorFilter === cat ? 'bg-[#1e293b] text-[#e6edf5] font-medium' : 'text-[#94a3b8] hover:text-[#e6edf5]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {showIndicatorSettings && (
            <div className="pt-3 border-t border-[#1e293b] space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
                {(
                  [
                    ['rsiPeriod', 'RSI Period'],
                    ['cciPeriod', 'CCI Period'],
                    ['bbPeriod', 'BB Period'],
                    ['bbStdDev', 'BB StdDev'],
                    ['atrPeriod', 'ATR Period'],
                    ['supertrendPeriod', 'Supertrend Pd'],
                    ['supertrendMultiplier', 'Supertrend Mult'],
                    ['donchianPeriod', 'Donchian Pd'],
                    ['keltnerPeriod', 'Keltner Pd'],
                    ['keltnerMultiplier', 'Keltner Mult'],
                    ['mfiPeriod', 'MFI Period'],
                    ['adxPeriod', 'ADX Period'],
                    ['hurstWindow', 'Hurst Window'],
                    ['regressionPeriod', 'LinReg Period'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="block">
                    <span className="text-[11px] text-[#64748b] block mb-1">{label}</span>
                    <input
                      type="number"
                      step="any"
                      min={1}
                      value={indicatorConfig[key]}
                      onChange={(e) => updateNumSetting(key, e.target.value)}
                      className="w-full px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]"
                    />
                  </label>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onResetIndicatorConfig}
                  className="px-3 py-1 rounded text-xs font-mono bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] cursor-pointer"
                >
                  Reset Indicator Defaults
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1e293b] text-[#64748b] bg-[#0b1019]">
                  <th className="py-2.5 px-3 font-medium">Show</th>
                  <th className="py-2.5 px-3 font-medium">#</th>
                  <th className="py-2.5 px-4 font-medium">Indicator</th>
                  <th className="py-2.5 px-4 font-medium">Category</th>
                  <th className="py-2.5 px-4 font-medium text-right">Value</th>
                  <th className="py-2.5 px-4 font-medium text-right">Bias</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151e2e]">
                {filteredIndicators.map((ind) => {
                  const isVisible = ind.visible !== false;
                  return (
                    <tr key={ind.id} className={`hover:bg-[#131c2b] ${isVisible ? '' : 'opacity-45'}`}>
                      <td className="py-2.5 px-3">
                        <input
                          type="checkbox"
                          aria-label={`Toggle ${ind.name}`}
                          checked={isVisible}
                          onChange={() => toggleIndicatorVisibility(ind.id)}
                          className="accent-blue-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#64748b]">{String(ind.id).padStart(2, '0')}</td>
                      <td className="py-2.5 px-4 font-medium text-[#e6edf5]">{ind.name}</td>
                      <td className="py-2.5 px-4 text-[#94a3b8]">{ind.category}</td>
                      <td className="py-2.5 px-4 font-mono text-right text-[#e6edf5]">{ind.value}</td>
                      <td
                        className={`py-2.5 px-4 font-mono text-right ${
                          ind.bias === 'BEARISH'
                            ? 'text-red-400'
                            : ind.bias === 'BULLISH'
                              ? 'text-emerald-400'
                              : 'text-[#94a3b8]'
                        }`}
                      >
                        {ind.bias}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <MathematicsDashboardPanel math={mathDashboard} symbol={symbol} candlesCount={candles.length} />
      </div>
    );
  }

  if (section === 'signals') {
    return (
      <AgentsSignalsDashboard
        exchange={exchange}
        symbol={symbol}
        timeframe={timeframe}
        feedStatus={feedStatus}
        activeSignal={signal}
        strategyVersions={strategyVersions}
        approvedSignals={approvedSignals}
        rejectedSignals={rejectedSignals}
        agentDecisions={agentDecisions}
        loadingSignals={loadingSignals}
        loadingPaper={loadingPaper}
        error={phase79Error}
        onEvaluateSignal={onEvaluateSignal}
        onOpenPaperTrade={onOpenPaperTrade}
        onNavigateBacktesting={() => onNavigateSection('backtesting')}
      />
    );
  }

  if (section === 'backtesting') {
    return (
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
    );
  }

  if (section === 'connectivity') {
    const parseSymbols = () =>
      symbolsInput
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter((s) => /^[A-Z0-9]{4,20}$/.test(s));

    const binance = exchangeStatuses?.BINANCE_FUTURES;
    const bybit = exchangeStatuses?.BYBIT_PERP;

    const statusBadgeClass = (status: FeedStatus | undefined) => {
      if (status === 'LIVE') return 'text-emerald-400';
      if (status === 'DELAYED') return 'text-amber-400';
      return 'text-[#64748b]';
    };

    return (
      <div className="space-y-4">
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 min-w-[240px]">
            <label htmlFor="ws-symbols-input" className="block text-xs font-medium text-[#e6edf5]">
              Public Market-Data Symbols (No API Keys Required)
            </label>
            <input
              id="ws-symbols-input"
              type="text"
              value={symbolsInput}
              onChange={(e) => setSymbolsInput(e.target.value)}
              className="mt-1.5 w-full max-w-md px-3 py-1.5 bg-[#090d14] border border-[#1e293b] rounded-md font-mono text-xs text-[#e6edf5] focus:outline-none focus:border-[#3b82f6]"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={actionLoading}
              onClick={() => void onConnectExchanges(['BINANCE_FUTURES', 'BYBIT_PERP'], parseSymbols())}
              className="px-4 py-2 text-xs font-medium text-white bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 rounded-md cursor-pointer"
            >
              Connect Both Feeds
            </button>
            <button
              type="button"
              disabled={actionLoading}
              onClick={() => void onDisconnectExchanges(['BINANCE_FUTURES', 'BYBIT_PERP'])}
              className="px-4 py-2 text-xs font-medium text-[#e6edf5] bg-[#1e293b] hover:bg-[#334155] disabled:opacity-50 rounded-md cursor-pointer"
            >
              Disconnect All
            </button>
          </div>
        </div>

        {actionError && (
          <div className="bg-[#0f1622] border border-red-500/40 rounded-lg px-4 py-3 text-xs text-red-400">
            {actionError}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[
            { code: 'BINANCE_FUTURES' as ExchangeCode, title: 'Binance USDT Futures', stat: binance },
            { code: 'BYBIT_PERP' as ExchangeCode, title: 'Bybit USDT Perpetual', stat: bybit },
          ].map(({ code, title, stat }) => (
            <div key={code} className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-[#e6edf5]">{title}</h3>
                  <span className={`font-mono text-xs font-semibold ${statusBadgeClass(stat?.status)}`}>
                    {stat?.status ?? 'DISCONNECTED'}
                  </span>
                </div>
                <div className="mt-2 font-mono text-[11px] text-[#64748b] truncate">{stat?.endpoint ?? '--'}</div>

                <div className="mt-4 grid grid-cols-2 gap-y-2 text-xs">
                  <span className="text-[#94a3b8]">Accepted Trades</span>
                  <span className="font-mono text-right text-[#e6edf5]">{stat?.acceptedTradesCount ?? 0}</span>
                  <span className="text-[#94a3b8]">Deduplicated</span>
                  <span className="font-mono text-right text-[#e6edf5]">{stat?.deduplicatedCount ?? 0}</span>
                  <span className="text-[#94a3b8]">Rejected Stale/Invalid</span>
                  <span className="font-mono text-right text-[#e6edf5]">{stat?.rejectedStaleOrInvalidCount ?? 0}</span>
                  <span className="text-[#94a3b8]">OrderBook Updates</span>
                  <span className="font-mono text-right text-[#e6edf5]">{stat?.orderBookUpdatesCount ?? 0}</span>
                  <span className="text-[#94a3b8]">Reconnect Attempts</span>
                  <span className="font-mono text-right text-[#e6edf5]">{stat?.reconnectAttempts ?? 0}</span>
                </div>

                {stat?.lastError && (
                  <div className="mt-3 p-2 bg-[#090d14] border border-red-500/30 rounded text-[11px] font-mono text-red-400 break-words">
                    {stat.lastError}
                  </div>
                )}
              </div>

              <div className="mt-4 pt-3 border-t border-[#1e293b] flex items-center justify-between gap-2">
                {stat?.enabled ? (
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => void onDisconnectExchanges([code])}
                    className="w-full py-1.5 text-xs font-medium bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] rounded cursor-pointer"
                  >
                    Disconnect
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => void onConnectExchanges([code], parseSymbols())}
                    className="w-full py-1.5 text-xs font-medium bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded cursor-pointer"
                  >
                    Connect Public Stream
                  </button>
                )}
              </div>
            </div>
          ))}

          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Telegram Signal Dispatch</h3>
                <span className="font-mono text-xs text-[#64748b]">DISABLED</span>
              </div>
              <p className="mt-2 text-xs text-[#94a3b8]">
                Telegram dispatch remains strictly disabled. Server secrets are kept out of the frontend bundle.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-[#1e293b] text-xs font-mono text-[#64748b]">
              Status: {health?.telegram.configured ? 'Configured (Disabled by Policy)' : 'Disabled'}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // monitoring & 20-module registry
  const visibleModules = modules.filter((m) => {
    if (moduleLayerFilter === 'PRODUCTION') return !m.experimental;
    if (moduleLayerFilter === 'EXPERIMENTAL') return m.experimental;
    return true;
  });

  const activeDbMode = persistence?.mode ?? health?.database.mode ?? 'LOCAL_DEV_STORAGE';
  const isMySqlActive = activeDbMode === 'MYSQL_8';

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
          <div className="text-xs text-[#64748b]">Express Backend Probe</div>
          {healthLoading ? (
            <div className="mt-2 h-5 w-32 bg-[#1e293b] animate-pulse rounded" />
          ) : healthError ? (
            <div className="mt-1 space-y-2">
              <div className="font-mono text-xs text-red-400">{healthError}</div>
              <button
                type="button"
                onClick={onRetryHealth}
                className="px-3 py-1 text-xs bg-[#1e293b] text-[#e6edf5] rounded cursor-pointer"
              >
                Retry Probe
              </button>
            </div>
          ) : (
            <div className="mt-1 font-mono text-sm font-semibold text-emerald-400">
              {health?.status ?? 'OK'} · {health?.phase ?? 'PHASE_2_3_4_ACTIVE'}
            </div>
          )}
        </div>

        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs text-[#64748b]">Persistence Adapter ({persistence?.databaseName ?? 'asraful_deltariver'})</span>
            <span className={`font-mono text-xs ${isMySqlActive ? 'text-emerald-400' : 'text-amber-400'}`}>
              {activeDbMode}
            </span>
          </div>
          <div className="mt-1 font-mono text-xs text-[#e6edf5]">
            Trades {persistence?.storedCounts.trades ?? 0} · Candles {persistence?.storedCounts.candles ?? 0} · L2 {persistence?.storedCounts.orderBookSnapshots ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-[#94a3b8]">
            {persistence?.fallbackReason ?? health?.database.fallbackReason ?? 'MySQL 8 connected.'}
          </div>
        </div>

        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
          <div className="text-xs text-[#64748b]">Desktop &amp; Browser Targets</div>
          <div className="mt-1 font-mono text-sm font-semibold text-[#e6edf5]">
            Web · Electron · Android Browser
          </div>
          <div className="mt-1 text-xs text-[#94a3b8]">
            Context-isolated Electron shell in electron/main.ts
          </div>
        </div>
      </div>

      {logs.length > 0 && (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Recent Server Monitoring Logs</h3>
            <span className="font-mono text-xs text-[#64748b]">{logs.length} entries</span>
          </div>
          <div className="divide-y divide-[#151e2e] max-h-[200px] overflow-y-auto text-xs font-mono">
            {logs.map((log) => (
              <div key={log.id} className="px-4 py-2 flex items-center justify-between gap-4">
                <span className={log.severity === 'ERROR' ? 'text-red-400' : log.severity === 'WARN' ? 'text-amber-400' : 'text-emerald-400'}>
                  {log.severity} · {log.moduleKey}
                </span>
                <span className="flex-1 text-[#e6edf5] truncate">{log.message}</span>
                <span className="text-[#64748b] shrink-0">{new Date(log.createdAtMs).toISOString().slice(11, 19)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#1e293b]">
          <h3 className="font-display text-sm font-semibold text-[#e6edf5]">
            20 Core Platform Modules (Production vs Experimental Isolation)
          </h3>
          <div className="flex gap-1 p-1 bg-[#090d14] border border-[#1e293b] rounded-md text-xs">
            {(['ALL', 'PRODUCTION', 'EXPERIMENTAL'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setModuleLayerFilter(tab)}
                className={`px-3 py-1 rounded whitespace-nowrap cursor-pointer ${
                  moduleLayerFilter === tab ? 'bg-[#1e293b] text-[#e6edf5] font-medium' : 'text-[#94a3b8] hover:text-[#e6edf5]'
                }`}
              >
                {tab === 'ALL' ? 'All (20)' : tab === 'PRODUCTION' ? 'Production Core' : 'Experimental'}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#1e293b] text-[#64748b] bg-[#0b1019]">
                <th className="py-2.5 px-4 font-medium">ID</th>
                <th className="py-2.5 px-4 font-medium">Module</th>
                <th className="py-2.5 px-4 font-medium">Track</th>
                <th className="py-2.5 px-4 font-medium">Target Phase</th>
                <th className="py-2.5 px-4 font-medium">Architecture Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#151e2e]">
              {visibleModules.map((mod) => (
                <tr key={mod.id} className="hover:bg-[#131c2b]">
                  <td className="py-2.5 px-4 font-mono text-[#64748b]">{String(mod.id).padStart(2, '0')}</td>
                  <td className="py-2.5 px-4 font-medium text-[#e6edf5] whitespace-nowrap">{mod.name}</td>
                  <td className={`py-2.5 px-4 font-mono ${mod.experimental ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {mod.experimental ? 'EXPERIMENTAL' : 'PRODUCTION'}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[#94a3b8]">Phase {mod.phase}</td>
                  <td className="py-2.5 px-4 text-[#94a3b8]">{mod.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
