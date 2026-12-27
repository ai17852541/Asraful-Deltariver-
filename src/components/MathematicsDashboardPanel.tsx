import type { MathematicsDashboardSummary } from '../types/trading.ts';

interface MathematicsDashboardPanelProps {
  math: MathematicsDashboardSummary;
  symbol: string;
  candlesCount: number;
}

export function MathematicsDashboardPanel({
  math,
  symbol,
  candlesCount,
}: MathematicsDashboardPanelProps) {
  if (math.status === 'INSUFFICIENT_DATA') {
    return (
      <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e293b] pb-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#e6edf5]">
              Mathematics &amp; Statistical Calibration Engine
            </h3>
            <p className="text-xs text-[#94a3b8] mt-0.5">
              Bayesian posterior calibration, Pearson correlation penalty, Hurst regime, Linear regression, ATR risk &amp; Monte Carlo
            </p>
          </div>
          <span className="font-mono text-xs text-[#64748b]">INSUFFICIENT DATA ({candlesCount}/5 bars)</span>
        </div>
        <div className="py-8 text-center text-xs text-[#94a3b8]">
          At least 5 normalized OHLCV bars are required for Hurst, regression, correlation-adjusted Bayesian calibration, and Monte Carlo runs.
        </div>
      </div>
    );
  }

  const regimeColor =
    math.regime === 'TRENDING'
      ? 'text-emerald-400'
      : math.regime === 'MEAN_REVERTING'
        ? 'text-amber-400'
        : 'text-[#94a3b8]';

  const calibratedPct = (math.calibratedBearishProbability * 100).toFixed(1);

  return (
    <div className="space-y-4">
      <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e293b] pb-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#e6edf5]">
              Mathematics &amp; Quantitative Calibration Dashboard ({symbol})
            </h3>
            <p className="text-xs text-[#94a3b8] mt-0.5">
              Correlation-adjusted Bayesian + Sigmoid probability prevents correlated indicators from inflating confidence
            </p>
          </div>
          <span className="font-mono text-xs text-emerald-400">
            EFFECTIVE FACTORS {math.effectiveIndependentFactors} / {math.totalFactorsEvaluated}
          </span>
        </div>

        {/* Row 1: Calibration Comparison & Core Regime Metrics */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 text-xs">
          <div className="bg-[#0b1019] border border-[#1e293b] rounded-md p-3">
            <div className="text-[#64748b]">Raw Uncalibrated Composite</div>
            <div className="mt-1 font-mono text-lg font-semibold text-[#94a3b8]">
              {math.rawUncalibratedScore.toFixed(1)} / 100
            </div>
            <div className="mt-1 text-[11px] text-amber-400 font-mono">
              UNCALIBRATED — NOT A WIN PROBABILITY
            </div>
          </div>

          <div className="bg-[#0b1019] border border-[#1e293b] rounded-md p-3">
            <div className="text-[#64748b]">Calibrated Bearish Posterior</div>
            <div className="mt-1 font-mono text-lg font-semibold text-[#e6edf5]">
              {calibratedPct}%
            </div>
            <div className="mt-1 text-[11px] text-[#94a3b8] font-mono">
              Bayesian + Sigmoid · Avg |r| {math.averagePairwiseCorrelation}
            </div>
          </div>

          <div className="bg-[#0b1019] border border-[#1e293b] rounded-md p-3">
            <div className="text-[#64748b]">Hurst Exponent &amp; Regime</div>
            <div className={`mt-1 font-mono text-lg font-semibold ${regimeColor}`}>
              H = {math.hurstExponent.toFixed(3)}
            </div>
            <div className="mt-1 text-[11px] font-mono text-[#94a3b8]">
              Regime: {math.regime}
            </div>
          </div>

          <div className="bg-[#0b1019] border border-[#1e293b] rounded-md p-3">
            <div className="text-[#64748b]">Linear Regression &amp; Z-Scores</div>
            <div className="mt-1 font-mono text-sm font-semibold text-[#e6edf5]">
              Slope {math.regressionSlope >= 0 ? '+' : ''}
              {math.regressionSlope.toFixed(2)} · R² {math.regressionRSquared.toFixed(2)}
            </div>
            <div className="mt-1 text-[11px] font-mono text-[#94a3b8]">
              Forecast {math.regressionForecast} · Px Z {math.priceZScore}σ · Vol Z {math.volumeZScore}σ
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Correlation Matrix, ATR Risk Model & Monte Carlo */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Pearson Correlation Redundancy Matrix */}
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
            <h4 className="font-display text-xs font-semibold text-[#e6edf5]">
              Pearson Correlation Penalty Matrix
            </h4>
            <span className="font-mono text-[11px] text-[#64748b]">
              Discount if |r| &gt; 0.30
            </span>
          </div>
          <div className="divide-y divide-[#151e2e] text-xs font-mono">
            {math.correlationMatrix.map((row) => {
              const highCorr = Math.abs(row.pearsonR) > 0.55;
              return (
                <div key={row.pair} className="px-4 py-2 flex items-center justify-between gap-2">
                  <span className="text-[#94a3b8] truncate">{row.pair}</span>
                  <span className={highCorr ? 'text-amber-400 font-semibold' : 'text-[#e6edf5]'}>
                    r = {row.pearsonR >= 0 ? '+' : ''}
                    {row.pearsonR.toFixed(3)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* ATR Risk Model & Expected Value */}
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
            <h4 className="font-display text-xs font-semibold text-[#e6edf5]">
              ATR Volatility Risk Model &amp; EV
            </h4>
            <span className="font-mono text-[11px] text-[#64748b]">CAP &le; 15x</span>
          </div>
          <div className="p-4 space-y-2.5 text-xs font-mono">
            <div className="flex items-center justify-between">
              <span className="text-[#94a3b8]">ATR (14)</span>
              <span className="text-[#e6edf5]">{math.atrRiskModel.atrValue}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#94a3b8]">Stop Distance (1.5× ATR)</span>
              <span className="text-red-400">{math.atrRiskModel.stopDistance}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#94a3b8]">Target Distance ({math.atrRiskModel.riskRewardRatio}R)</span>
              <span className="text-emerald-400">{math.atrRiskModel.targetDistance2R}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#94a3b8]">Suggested Leverage Cap</span>
              <span className="text-[#e6edf5] font-semibold">{math.atrRiskModel.suggestedLeverageCap}x</span>
            </div>
            <div className="pt-2 border-t border-[#1e293b] flex items-center justify-between">
              <span className="text-[#94a3b8]">Expected Value (EV)</span>
              <span className={math.expectedValueR >= 0 ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                {math.expectedValueR >= 0 ? '+' : ''}
                {math.expectedValueR} R
              </span>
            </div>
          </div>
        </div>

        {/* Monte Carlo Simulation */}
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
            <h4 className="font-display text-xs font-semibold text-[#e6edf5]">
              Monte Carlo Equity Stress Test
            </h4>
            <span className="font-mono text-[11px] text-[#64748b]">
              {math.monteCarlo.iterations}×{math.monteCarlo.tradesPerRun} @ 1% risk
            </span>
          </div>
          <div className="p-4 space-y-2.5 text-xs font-mono">
            <div className="flex items-center justify-between">
              <span className="text-[#94a3b8]">Median Cumulative Return</span>
              <span className={math.monteCarlo.medianReturnPct >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {math.monteCarlo.medianReturnPct >= 0 ? '+' : ''}
                {math.monteCarlo.medianReturnPct}%
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#94a3b8]">P95 Upside Return</span>
              <span className="text-emerald-400">+{math.monteCarlo.p95ReturnPct}%</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#94a3b8]">95% Worst Drawdown</span>
              <span className="text-amber-400">-{math.monteCarlo.p5DrawdownPct}%</span>
            </div>
            <div className="pt-2 border-t border-[#1e293b] flex items-center justify-between">
              <span className="text-[#94a3b8]">Prob(Drawdown &ge; 20%)</span>
              <span className={math.monteCarlo.ruinProbabilityPct > 15 ? 'text-red-400 font-semibold' : 'text-[#e6edf5]'}>
                {math.monteCarlo.ruinProbabilityPct}%
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
