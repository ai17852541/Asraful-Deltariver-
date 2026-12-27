import type { FeedStatus, ShortSignalCandidate } from '../types/trading.ts';

interface ShortSignalMonitorPanelProps {
  signal: ShortSignalCandidate | null;
  feedStatus: FeedStatus;
  onOpenSignalsView: () => void;
}

export function ShortSignalMonitorPanel({
  signal,
  feedStatus,
  onOpenSignalsView,
}: ShortSignalMonitorPanelProps) {
  return (
    <div className="flex flex-col bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1e293b]">
        <div className="flex items-center gap-2 text-xs text-[#94a3b8]">
          <h3 className="font-display text-sm font-semibold text-[#e6edf5]">SHORT Signal Monitor</h3>
          <span aria-hidden="true">·</span>
          <span>15m + 1H · Min 80/100 · Max 15x · Min 1:2 RR · Signal Only</span>
        </div>
        <button
          type="button"
          onClick={onOpenSignalsView}
          className="text-xs font-medium text-[#3b82f6] hover:text-blue-400 whitespace-nowrap shrink-0 cursor-pointer"
        >
          Inspect 5 Agents
        </button>
      </div>

      {!signal ? (
        <div className="px-4 py-8 text-center">
          <p className="text-xs font-medium text-[#e6edf5]">
            {feedStatus === 'DISCONNECTED'
              ? 'Signal Engine Standby — Awaiting Market Data'
              : 'No Validated SHORT Signal Meets 80/100 Threshold'}
          </p>
          <p className="mt-1 text-xs text-[#94a3b8]">
            Automatic order execution is permanently disabled. Signals are evaluated across 15m and 1H timeframes only.
          </p>
        </div>
      ) : (
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 border-b border-[#1e293b] pb-3 text-xs">
            <div>
              <div className="text-[#64748b]">Pair · TF · Ver</div>
              <div className="font-mono font-semibold text-[#e6edf5] mt-0.5">
                {signal.symbol} · {signal.timeframe} · {signal.strategyVersion ?? 'V1'}
              </div>
            </div>
            <div>
              <div className="text-[#64748b]">Direction / Status</div>
              <div className="font-mono font-semibold text-red-400 mt-0.5">
                {signal.direction} ({signal.status})
              </div>
            </div>
            <div>
              <div className="text-[#64748b]">Score / Conf</div>
              <div className="font-mono font-semibold text-[#e6edf5] mt-0.5">
                {signal.compositeScore}/100{signal.calibratedConfidencePct ? ` (${signal.calibratedConfidencePct}%)` : ''}
              </div>
            </div>
            <div>
              <div className="text-[#64748b]">Entry Zone / SL</div>
              <div className="font-mono text-[#e6edf5] mt-0.5">
                {signal.entryZone ? `${signal.entryZone.low}-${signal.entryZone.high}` : signal.entryPrice} / <span className="text-red-400">{signal.stopLoss}</span>
              </div>
            </div>
            <div>
              <div className="text-[#64748b]">TP1 / TP2 / TP3</div>
              <div className="font-mono text-emerald-400 mt-0.5">
                {signal.takeProfit1} / {signal.takeProfit2}{signal.takeProfit3 ? ` / ${signal.takeProfit3}` : ''}
              </div>
            </div>
            <div>
              <div className="text-[#64748b]">RR · Lev Cap</div>
              <div className="font-mono text-[#e6edf5] mt-0.5">
                1:{signal.riskRewardRatio} · {signal.recommendedLeverage}x
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            {signal.agents.map((agent) => (
              <div key={agent.agentKey} className="bg-[#0b1019] border border-[#1e293b] rounded-md p-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#e6edf5] truncate">{agent.agentName}</span>
                  <span
                    className={`font-mono shrink-0 ${
                      agent.verdict === 'PASS'
                        ? 'text-emerald-400'
                        : agent.verdict === 'CAUTION'
                          ? 'text-amber-400'
                          : 'text-red-400'
                    }`}
                  >
                    {agent.score} · {agent.verdict}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#94a3b8] leading-relaxed">{agent.rationale}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
