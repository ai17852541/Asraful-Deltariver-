import { useMemo, useState } from 'react';
import type {
  BacktestConfig,
  BacktestRunResult,
  EquityCurvePoint,
  ExchangeCode,
  PaperAccountState,
  PaperTradeRecord,
  StrategyVersionSpec,
  Timeframe,
} from '../types/trading.ts';

interface BacktestPaperDashboardProps {
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  strategyVersions: StrategyVersionSpec[];
  backtestRuns: BacktestRunResult[];
  paperAccount: PaperAccountState | null;
  paperTrades: PaperTradeRecord[];
  loadingBacktest: boolean;
  loadingPaper: boolean;
  error: string | null;
  onRunBacktest: (
    params: Partial<BacktestConfig> & { compareAllVersions?: boolean }
  ) => Promise<BacktestRunResult | null>;
  onClosePaperTrade: (tradeId: string, exitPrice?: number) => Promise<boolean>;
  onResetPaperBalance: (initialBalanceUsd: number) => Promise<void>;
}

function SvgLineAreaChart({
  points,
  valueKey,
  stroke,
  fill,
  baseline,
  height = 180,
}: {
  points: EquityCurvePoint[];
  valueKey: 'equityUsd' | 'drawdownPct';
  stroke: string;
  fill: string;
  baseline?: number;
  height?: number;
}) {
  if (points.length < 2) {
    return (
      <div className="h-[180px] flex items-center justify-center text-xs text-[#64748b] font-mono">
        No executed trade points to plot.
      </div>
    );
  }

  const width = 640;
  const padX = 12;
  const padY = 16;
  const vals = points.map((p) => p[valueKey]);
  const minVal = Math.min(...vals, baseline ?? vals[0]);
  const maxVal = Math.max(...vals, baseline ?? vals[0]);
  const span = Math.max(1e-6, maxVal - minVal);

  const coords = points.map((p, idx) => {
    const x = padX + (idx / Math.max(1, points.length - 1)) * (width - padX * 2);
    const normY = (p[valueKey] - minVal) / span;
    const y = height - padY - normY * (height - padY * 2);
    return { x, y };
  });

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-[180px] overflow-visible">
      <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="#1e293b" strokeWidth="1" />
      <path d={areaPath} fill={fill} />
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="2" />
    </svg>
  );
}

export function BacktestPaperDashboard({
  exchange,
  symbol,
  timeframe,
  strategyVersions,
  backtestRuns,
  paperAccount,
  paperTrades,
  loadingBacktest,
  loadingPaper,
  error,
  onRunBacktest,
  onClosePaperTrade,
  onResetPaperBalance,
}: BacktestPaperDashboardProps) {
  const [activeTab, setActiveTab] = useState<'BACKTEST' | 'PAPER'>('BACKTEST');
  const [strategyVersion, setStrategyVersion] = useState('SHORT-15M1H-V1');
  const [initialCapitalUsd, setInitialCapitalUsd] = useState(10000);
  const [riskPerTradePct, setRiskPerTradePct] = useState(1.5);
  const [minScore, setMinScore] = useState(80);
  const [maxLeverage, setMaxLeverage] = useState(15);
  const [minRiskReward, setMinRiskReward] = useState(2.0);
  const [feeBpsPerSide, setFeeBpsPerSide] = useState(4);
  const [slippageBpsPerSide, setSlippageBpsPerSide] = useState(2);
  const [fundingRateBps8h, setFundingRateBps8h] = useState(1);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [resetBalanceInput, setResetBalanceInput] = useState(10000);

  const selectedRun = useMemo(() => {
    if (selectedRunId) {
      return backtestRuns.find((r) => r.runId === selectedRunId) ?? backtestRuns[0] ?? null;
    }
    return backtestRuns[0] ?? null;
  }, [backtestRuns, selectedRunId]);

  const btTf: '15m' | '1h' = timeframe === '1h' ? '1h' : '15m';

  const triggerBacktest = (compareAllVersions: boolean) => {
    void onRunBacktest({
      strategyVersion,
      exchange,
      symbol,
      timeframe: btTf,
      initialCapitalUsd,
      riskPerTradePct,
      minScore,
      maxLeverage,
      minRiskReward,
      feeBpsPerSide,
      slippageBpsPerSide,
      fundingRateBps8h,
      compareAllVersions,
    });
  };

  return (
    <div className="space-y-4">
      <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-sm font-semibold text-[#e6edf5]">
            Walk-Forward Historical Backtesting, Strategy Comparison &amp; Paper Trading Ledger
          </h3>
          <p className="text-xs text-[#94a3b8] mt-0.5">
            Zero look-ahead bias · Strict chronological Train / Purge / Validation / Out-of-Sample · Real fees, slippage &amp; funding
          </p>
        </div>
        <div className="flex gap-1 p-1 bg-[#090d14] border border-[#1e293b] rounded-md text-xs">
          <button
            type="button"
            onClick={() => setActiveTab('BACKTEST')}
            className={`px-3 py-1 rounded cursor-pointer ${
              activeTab === 'BACKTEST' ? 'bg-[#1e293b] text-[#e6edf5] font-medium' : 'text-[#94a3b8]'
            }`}
          >
            Backtesting &amp; Walk-Forward ({backtestRuns.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('PAPER')}
            className={`px-3 py-1 rounded cursor-pointer ${
              activeTab === 'PAPER' ? 'bg-[#1e293b] text-[#e6edf5] font-medium' : 'text-[#94a3b8]'
            }`}
          >
            Paper Trading Ledger ({paperTrades.filter((t) => t.status === 'OPEN').length} open)
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-[#0f1622] border border-red-500/40 rounded-lg px-4 py-2.5 text-xs text-red-400">
          {error}
        </div>
      )}

      {activeTab === 'BACKTEST' ? (
        <div className="space-y-4">
          {/* 3. BACKTEST CONFIGURATION */}
          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-display text-xs font-semibold text-[#e6edf5] uppercase tracking-wider">
                Backtest Configuration ({exchange} · {symbol} · {btTf})
              </h4>
              <span className="text-[11px] font-mono text-emerald-400">
                Real Recorded Exchange History Only
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-2.5 text-xs">
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Strategy</span>
                <select
                  value={strategyVersion}
                  onChange={(e) => setStrategyVersion(e.target.value)}
                  className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]"
                >
                  {(strategyVersions.length > 0
                    ? strategyVersions
                    : [
                        { version: 'SHORT-15M1H-V1', name: 'V1' },
                        { version: 'SHORT-15M1H-V2', name: 'V2' },
                      ]
                  ).map((v) => (
                    <option key={v.version} value={v.version}>{v.version}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Capital ($)</span>
                <input type="number" min={500} value={initialCapitalUsd} onChange={(e) => setInitialCapitalUsd(Number(e.target.value))} className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]" />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Risk %</span>
                <input type="number" step="0.1" min={0.2} max={5} value={riskPerTradePct} onChange={(e) => setRiskPerTradePct(Number(e.target.value))} className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]" />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Min Score</span>
                <input type="number" min={50} max={100} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]" />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Max Lev (&le;15x)</span>
                <input type="number" min={1} max={15} value={maxLeverage} onChange={(e) => setMaxLeverage(Math.min(15, Number(e.target.value)))} className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]" />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Min RR</span>
                <input type="number" step="0.1" min={1.5} value={minRiskReward} onChange={(e) => setMinRiskReward(Number(e.target.value))} className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]" />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Fee (bps/side)</span>
                <input type="number" min={0} value={feeBpsPerSide} onChange={(e) => setFeeBpsPerSide(Number(e.target.value))} className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]" />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Slip (bps/side)</span>
                <input type="number" min={0} value={slippageBpsPerSide} onChange={(e) => setSlippageBpsPerSide(Number(e.target.value))} className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]" />
              </label>
              <label className="block">
                <span className="text-[11px] text-[#64748b] block mb-1">Funding bps/8h</span>
                <input type="number" min={0} value={fundingRateBps8h} onChange={(e) => setFundingRateBps8h(Number(e.target.value))} className="w-full px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]" />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={loadingBacktest}
                onClick={() => triggerBacktest(false)}
                className="px-4 py-1.5 rounded text-xs font-medium bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white cursor-pointer"
              >
                {loadingBacktest ? 'Running Walk-Forward...' : 'Run Walk-Forward Backtest'}
              </button>
              <button
                type="button"
                disabled={loadingBacktest}
                onClick={() => triggerBacktest(true)}
                className="px-4 py-1.5 rounded text-xs font-medium bg-[#1e293b] hover:bg-[#334155] disabled:opacity-50 text-[#e6edf5] cursor-pointer"
              >
                Compare Strategy V1 vs V2
              </button>
            </div>
          </div>

          {selectedRun ? (
            <>
              {/* Honest Dataset Disclosure */}
              <div className={`bg-[#0f1622] border rounded-lg px-4 py-3 text-xs ${
                selectedRun.status === 'UNAVAILABLE_DATASET'
                  ? 'border-amber-500/40 text-amber-300'
                  : 'border-emerald-500/40 text-emerald-300'
              }`}>
                <div className="font-mono font-semibold">
                  {selectedRun.runId} · Status: {selectedRun.status} · Dataset: {selectedRun.datasetSource} ({selectedRun.candleCount} bars)
                </div>
                <div className="mt-1 text-[#94a3b8]">{selectedRun.datasetNote}</div>
              </div>

              {/* 4. 18+ BACKTEST PERFORMANCE METRICS */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
                {[
                  ['Total / Win / Loss / BE', `${selectedRun.metrics.totalTrades} (${selectedRun.metrics.winningTrades}W / ${selectedRun.metrics.losingTrades}L / ${selectedRun.metrics.breakevenTrades}BE)`],
                  ['Win Rate', `${selectedRun.metrics.winRatePct}%`],
                  ['Net Profit ($)', `$${selectedRun.metrics.netProfitUsd.toLocaleString('en-US')}`],
                  ['Gross Profit / Loss', `$${selectedRun.metrics.grossProfitUsd} / -$${selectedRun.metrics.grossLossUsd}`],
                  ['Profit Factor', `${selectedRun.metrics.profitFactor}`],
                  ['Expectancy (R)', `${selectedRun.metrics.expectancyR}R`],
                  ['Max Drawdown', `${selectedRun.metrics.maxDrawdownPct}%`],
                  ['Sharpe / Sortino', `${selectedRun.metrics.sharpeRatio} / ${selectedRun.metrics.sortinoRatio}`],
                  ['Avg MAE / MFE', `${selectedRun.metrics.avgMaePct}% / ${selectedRun.metrics.avgMfePct}%`],
                  ['Avg Hold Time', `${selectedRun.metrics.avgHoldingMinutes}m`],
                  ['Max Consec Losses', `${selectedRun.metrics.maxConsecutiveLosses}`],
                  ['Fees / Slip / Funding', `$${selectedRun.metrics.totalFeesUsd} / $${selectedRun.metrics.totalSlippageUsd} / $${selectedRun.metrics.totalFundingUsd}`],
                ].map(([label, value]) => (
                  <div key={label} className="bg-[#0f1622] border border-[#1e293b] rounded-lg px-3 py-2.5">
                    <div className="text-[11px] text-[#64748b]">{label}</div>
                    <div className="mt-1 font-mono text-xs font-semibold text-[#e6edf5] tabular-nums">{value}</div>
                  </div>
                ))}
              </div>

              {/* 5 & 6. EQUITY CURVE & DRAWDOWN CHARTS */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
                  <div className="flex items-center justify-between mb-2 text-xs">
                    <span className="font-display font-semibold text-[#e6edf5]">Equity Curve (USD)</span>
                    <span className="font-mono text-[#94a3b8]">
                      Start ${selectedRun.config.initialCapitalUsd} &rarr; End ${(selectedRun.config.initialCapitalUsd + selectedRun.metrics.netProfitUsd).toFixed(2)}
                    </span>
                  </div>
                  <SvgLineAreaChart
                    points={selectedRun.equityCurve}
                    valueKey="equityUsd"
                    stroke="#10b981"
                    fill="rgba(16, 185, 129, 0.14)"
                    baseline={selectedRun.config.initialCapitalUsd}
                  />
                </div>

                <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
                  <div className="flex items-center justify-between mb-2 text-xs">
                    <span className="font-display font-semibold text-[#e6edf5]">Drawdown Curve (%)</span>
                    <span className="font-mono text-red-400">
                      Max DD {selectedRun.metrics.maxDrawdownPct}% · MC 95% DD {selectedRun.monteCarlo.p5DrawdownPct}%
                    </span>
                  </div>
                  <SvgLineAreaChart
                    points={selectedRun.equityCurve}
                    valueKey="drawdownPct"
                    stroke="#ef4444"
                    fill="rgba(239, 68, 68, 0.14)"
                    baseline={0}
                  />
                </div>
              </div>

              {/* 9. WALK-FORWARD RESULTS */}
              <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
                  <h4 className="font-display text-xs font-semibold text-[#e6edf5]">Walk-Forward Chronological Validation (Purged Gaps Enforced)</h4>
                  <span className="font-mono text-xs text-[#64748b]">OOS trades untouched during parameter selection</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#1e293b] bg-[#0b1019] text-[#64748b]">
                        <th className="py-2 px-3">Window</th>
                        <th className="py-2 px-3 text-right">Purged Bars</th>
                        <th className="py-2 px-3 text-right">Candles</th>
                        <th className="py-2 px-3 text-right">Trades</th>
                        <th className="py-2 px-3 text-right">Win Rate</th>
                        <th className="py-2 px-3 text-right">Net Profit</th>
                        <th className="py-2 px-3 text-right">Profit Factor</th>
                        <th className="py-2 px-3 text-right">Expectancy R</th>
                        <th className="py-2 px-3 text-right">Max DD</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#151e2e] font-mono">
                      {selectedRun.walkForward.map((wf) => (
                        <tr key={wf.windowIndex} className="hover:bg-[#131c2b]">
                          <td className={`py-2 px-3 font-semibold ${wf.segment === 'OUT_OF_SAMPLE' ? 'text-emerald-400' : 'text-[#e6edf5]'}`}>
                            {wf.segment}
                          </td>
                          <td className="py-2 px-3 text-right text-[#94a3b8]">{wf.purgedBarsBefore}</td>
                          <td className="py-2 px-3 text-right text-[#94a3b8]">{wf.candleCount}</td>
                          <td className="py-2 px-3 text-right text-[#e6edf5]">{wf.metrics.totalTrades}</td>
                          <td className="py-2 px-3 text-right text-[#e6edf5]">{wf.metrics.winRatePct}%</td>
                          <td className={`py-2 px-3 text-right ${wf.metrics.netProfitUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                            ${wf.metrics.netProfitUsd}
                          </td>
                          <td className="py-2 px-3 text-right text-[#e6edf5]">{wf.metrics.profitFactor}</td>
                          <td className="py-2 px-3 text-right text-[#e6edf5]">{wf.metrics.expectancyR}R</td>
                          <td className="py-2 px-3 text-right text-red-400">{wf.metrics.maxDrawdownPct}%</td>
                        </tr>
                      ))}
                      {selectedRun.walkForward.length === 0 && (
                        <tr>
                          <td colSpan={9} className="py-5 text-center text-[#64748b]">No walk-forward segments executed (dataset unavailable).</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 7. TRADE LEDGER */}
              <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
                <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
                  <h4 className="font-display text-xs font-semibold text-[#e6edf5]">Executed Backtest Trade Ledger</h4>
                  <span className="font-mono text-xs text-[#64748b]">{selectedRun.trades.length} SHORT trades</span>
                </div>
                <div className="overflow-x-auto max-h-[260px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs font-mono">
                    <thead>
                      <tr className="border-b border-[#1e293b] bg-[#0b1019] text-[#64748b]">
                        <th className="py-2 px-3">Segment</th>
                        <th className="py-2 px-3 text-right">Entry</th>
                        <th className="py-2 px-3 text-right">Exit</th>
                        <th className="py-2 px-3">Reason</th>
                        <th className="py-2 px-3 text-right">Lev</th>
                        <th className="py-2 px-3 text-right">R</th>
                        <th className="py-2 px-3 text-right">MAE / MFE</th>
                        <th className="py-2 px-3 text-right">Costs</th>
                        <th className="py-2 px-3 text-right">Net PnL</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#151e2e]">
                      {selectedRun.trades.map((tr) => (
                        <tr key={tr.id} className="hover:bg-[#131c2b]">
                          <td className="py-2 px-3 text-[#94a3b8]">{tr.segment}</td>
                          <td className="py-2 px-3 text-right text-[#e6edf5]">{tr.entryPrice}</td>
                          <td className="py-2 px-3 text-right text-[#e6edf5]">{tr.exitPrice}</td>
                          <td className={`py-2 px-3 ${tr.exitReason === 'STOP_LOSS' ? 'text-red-400' : 'text-emerald-400'}`}>{tr.exitReason}</td>
                          <td className="py-2 px-3 text-right text-[#94a3b8]">{tr.leverage}x</td>
                          <td className="py-2 px-3 text-right text-[#e6edf5]">{tr.rMultiple}R</td>
                          <td className="py-2 px-3 text-right text-[#94a3b8]">{tr.maePct}% / {tr.mfePct}%</td>
                          <td className="py-2 px-3 text-right text-[#64748b]">${(tr.feesUsd + tr.slippageUsd + tr.fundingUsd).toFixed(2)}</td>
                          <td className={`py-2 px-3 text-right ${tr.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                            ${tr.netPnlUsd}
                          </td>
                        </tr>
                      ))}
                      {selectedRun.trades.length === 0 && (
                        <tr>
                          <td colSpan={9} className="py-6 text-center text-[#64748b]">No SHORT setups passed all 5 agent filters inside dataset.</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-8 text-center">
              <p className="text-sm font-medium text-[#e6edf5]">No Backtest Runs Persisted Yet</p>
              <p className="mt-1 text-xs text-[#94a3b8]">
                Click Run Walk-Forward Backtest to evaluate over persisted real exchange history recorded from official feeds.
              </p>
            </div>
          )}

          {/* 10. STRATEGY VERSION COMPARISON */}
          {backtestRuns.length > 0 && (
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
                <h4 className="font-display text-xs font-semibold text-[#e6edf5]">Strategy Version Comparison &amp; Saved Runs</h4>
                <span className="font-mono text-xs text-[#64748b]">Click a row to inspect equity curve &amp; ledger</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead>
                    <tr className="border-b border-[#1e293b] bg-[#0b1019] text-[#64748b]">
                      <th className="py-2 px-3">Run ID</th>
                      <th className="py-2 px-3">Strategy</th>
                      <th className="py-2 px-3">Source</th>
                      <th className="py-2 px-3 text-right">Trades</th>
                      <th className="py-2 px-3 text-right">Win %</th>
                      <th className="py-2 px-3 text-right">Net PnL</th>
                      <th className="py-2 px-3 text-right">OOS PnL</th>
                      <th className="py-2 px-3 text-right">PF · Sharpe</th>
                      <th className="py-2 px-3 text-right">Max DD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#151e2e]">
                    {backtestRuns.map((r) => (
                      <tr
                        key={r.runId}
                        onClick={() => setSelectedRunId(r.runId)}
                        className={`cursor-pointer hover:bg-[#131c2b] ${
                          selectedRun?.runId === r.runId ? 'bg-[#172235]' : ''
                        }`}
                      >
                        <td className="py-2 px-3 text-[#e6edf5]">{r.runId}</td>
                        <td className="py-2 px-3 text-[#94a3b8]">{r.strategyVersion}</td>
                        <td className={`py-2 px-3 ${r.status === 'UNAVAILABLE_DATASET' ? 'text-amber-400' : 'text-[#94a3b8]'}`}>
                          {r.datasetSource}
                        </td>
                        <td className="py-2 px-3 text-right text-[#e6edf5]">{r.metrics.totalTrades}</td>
                        <td className="py-2 px-3 text-right text-[#e6edf5]">{r.metrics.winRatePct}%</td>
                        <td className={`py-2 px-3 text-right ${r.metrics.netProfitUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          ${r.metrics.netProfitUsd}
                        </td>
                        <td className={`py-2 px-3 text-right ${r.outOfSampleMetrics.netProfitUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          ${r.outOfSampleMetrics.netProfitUsd}
                        </td>
                        <td className="py-2 px-3 text-right text-[#e6edf5]">{r.metrics.profitFactor} · {r.metrics.sharpeRatio}</td>
                        <td className="py-2 px-3 text-right text-red-400">{r.metrics.maxDrawdownPct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* 8. PAPER TRADING DASHBOARD */
        <div className="space-y-4">
          <div className="px-3 py-2 rounded border border-amber-500/30 bg-amber-950/20 text-[11px] font-mono text-amber-200">
            PAPER EXECUTION LEDGER — Simulated fills using real market quotes (NOT real exchange orders).
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-[#64748b]">Paper Cash Balance</div>
              <div className="mt-1 font-mono text-sm font-semibold text-[#e6edf5] tabular-nums">
                ${(paperAccount?.cashBalanceUsd ?? 10000).toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </div>
            </div>
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-[#64748b]">Paper Equity</div>
              <div className="mt-1 font-mono text-sm font-semibold text-[#e6edf5] tabular-nums">
                ${(paperAccount?.equityUsd ?? 10000).toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </div>
            </div>
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-[#64748b]">Realized PnL</div>
              <div className={`mt-1 font-mono text-sm font-semibold tabular-nums ${(paperAccount?.realizedPnlUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                ${(paperAccount?.realizedPnlUsd ?? 0).toFixed(2)}
              </div>
            </div>
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-[#64748b]">Unrealized PnL</div>
              <div className={`mt-1 font-mono text-sm font-semibold tabular-nums ${(paperAccount?.unrealizedPnlUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                ${(paperAccount?.unrealizedPnlUsd ?? 0).toFixed(2)}
              </div>
            </div>
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg px-3.5 py-3">
              <div className="text-[11px] text-[#64748b]">Fees + Slippage</div>
              <div className="mt-1 font-mono text-sm font-semibold text-[#94a3b8] tabular-nums">
                ${((paperAccount?.totalFeesUsd ?? 0) + (paperAccount?.totalSlippageUsd ?? 0)).toFixed(2)}
              </div>
            </div>
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg px-3.5 py-2.5 flex flex-col justify-between">
              <span className="text-[11px] text-[#64748b]">Initial Baseline ($)</span>
              <div className="flex items-center gap-1.5 mt-1">
                <input
                  type="number"
                  min={500}
                  value={resetBalanceInput}
                  onChange={(e) => setResetBalanceInput(Number(e.target.value))}
                  className="w-20 px-1.5 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]"
                />
                <button
                  type="button"
                  disabled={loadingPaper}
                  onClick={() => void onResetPaperBalance(resetBalanceInput)}
                  className="px-2 py-1 rounded text-[11px] bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] cursor-pointer"
                >
                  Apply
                </button>
              </div>
            </div>
          </div>

          <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
            <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
              <h4 className="font-display text-xs font-semibold text-[#e6edf5]">
                Paper SHORT Trade Ledger (Predicted Probability vs Actual Outcome)
              </h4>
              <span className="font-mono text-xs text-[#64748b]">{paperTrades.length} recorded paper trades</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs font-mono">
                <thead>
                  <tr className="border-b border-[#1e293b] bg-[#0b1019] text-[#64748b]">
                    <th className="py-2 px-3">Pair · Ver</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Entry</th>
                    <th className="py-2 px-3 text-right">Mark / Exit</th>
                    <th className="py-2 px-3 text-right">SL / TP1</th>
                    <th className="py-2 px-3 text-right">Notional (Lev)</th>
                    <th className="py-2 px-3 text-right">Pred Prob</th>
                    <th className="py-2 px-3">Actual</th>
                    <th className="py-2 px-3 text-right">PnL ($)</th>
                    <th className="py-2 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#151e2e]">
                  {paperTrades.map((pt) => {
                    const activePnl = pt.status === 'OPEN' ? pt.unrealizedPnlUsd : pt.realizedPnlUsd;
                    return (
                      <tr key={pt.id} className="hover:bg-[#131c2b]">
                        <td className="py-2 px-3 text-[#e6edf5] whitespace-nowrap">
                          {pt.symbol} · {pt.strategyVersion}
                        </td>
                        <td className={`py-2 px-3 ${pt.status === 'OPEN' ? 'text-amber-400' : 'text-[#94a3b8]'}`}>
                          {pt.status}{pt.exitReason ? ` (${pt.exitReason})` : ''}
                        </td>
                        <td className="py-2 px-3 text-right text-[#e6edf5]">{pt.entryPrice}</td>
                        <td className="py-2 px-3 text-right text-[#94a3b8]">{pt.exitPrice ?? pt.markPrice}</td>
                        <td className="py-2 px-3 text-right text-[#94a3b8] whitespace-nowrap">
                          <span className="text-red-400">{pt.stopLoss}</span> / <span className="text-emerald-400">{pt.takeProfit1}</span>
                        </td>
                        <td className="py-2 px-3 text-right text-[#e6edf5]">${pt.sizeUsd} ({pt.leverage}x)</td>
                        <td className="py-2 px-3 text-right text-[#e6edf5]">{pt.predictedProbPct}%</td>
                        <td className={`py-2 px-3 ${pt.actualOutcome === 'WIN' ? 'text-emerald-400' : pt.actualOutcome === 'LOSS' ? 'text-red-400' : 'text-[#94a3b8]'}`}>
                          {pt.actualOutcome}
                        </td>
                        <td className={`py-2 px-3 text-right ${activePnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          ${activePnl.toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {pt.status === 'OPEN' ? (
                            <button
                              type="button"
                              disabled={loadingPaper}
                              onClick={() => void onClosePaperTrade(pt.id, pt.markPrice)}
                              className="px-2 py-1 rounded bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] cursor-pointer"
                            >
                              Close
                            </button>
                          ) : (
                            <span className="text-[#64748b]">Settled</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {paperTrades.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-6 text-center text-[#64748b]">
                        No paper SHORT positions opened yet. Validate a SHORT signal in SHORT Signals &amp; AI to simulate a paper trade.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
