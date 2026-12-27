import { useState } from 'react';
import type {
  ExchangeCode,
  FeedStatus,
  ShortSignalCandidate,
  StrategyVersionSpec,
  Timeframe,
} from '../types/trading.ts';
import type { PersistedAgentDecisionClient } from '../hooks/usePhase79.ts';

interface AgentsSignalsDashboardProps {
  exchange: ExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  feedStatus: FeedStatus;
  activeSignal: ShortSignalCandidate | null;
  strategyVersions: StrategyVersionSpec[];
  approvedSignals: ShortSignalCandidate[];
  rejectedSignals: ShortSignalCandidate[];
  agentDecisions: PersistedAgentDecisionClient[];
  loadingSignals: boolean;
  loadingPaper: boolean;
  error: string | null;
  onEvaluateSignal: (params: {
    exchange: ExchangeCode;
    symbol: string;
    timeframe: '15m' | '1h';
    strategyVersion: string;
  }) => Promise<ShortSignalCandidate | null>;
  onOpenPaperTrade: (signal: ShortSignalCandidate) => Promise<boolean>;
  onNavigateBacktesting: () => void;
}

export function AgentsSignalsDashboard({
  exchange,
  symbol,
  timeframe,
  feedStatus,
  activeSignal,
  strategyVersions,
  approvedSignals,
  rejectedSignals,
  agentDecisions,
  loadingSignals,
  loadingPaper,
  error,
  onEvaluateSignal,
  onOpenPaperTrade,
  onNavigateBacktesting,
}: AgentsSignalsDashboardProps) {
  const [selectedStrategy, setSelectedStrategy] = useState<string>('SHORT-15M1H-V1');
  const [historyTab, setHistoryTab] = useState<'APPROVED' | 'REJECTED' | 'AUDIT'>('APPROVED');
  const [paperNotice, setPaperNotice] = useState<string | null>(null);

  const signalTf: '15m' | '1h' = timeframe === '1h' ? '1h' : '15m';
  const displayedSignal = activeSignal ?? approvedSignals[0] ?? rejectedSignals[0] ?? null;

  const handleOpenPaper = async (sig: ShortSignalCandidate) => {
    setPaperNotice(null);
    const ok = await onOpenPaperTrade(sig);
    if (ok) {
      setPaperNotice(`Opened SHORT paper position for ${sig.symbol} at ~${sig.entryPrice} (Risk-Managed ${sig.recommendedLeverage}x max).`);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Evaluation Controls */}
      <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1e293b] pb-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#e6edf5]">
              Five Specialized AI Agents &amp; SHORT Signal Engine (15m + 1H)
            </h3>
            <p className="text-xs text-[#94a3b8] mt-0.5">
              SHORT-only · Min Score 80/100 · Max 15x Leverage · Min 1:2 RR · Correlation-adjusted 14-point confluence · Strict Signal-Only
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Strategy Version"
              value={selectedStrategy}
              onChange={(e) => setSelectedStrategy(e.target.value)}
              className="px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-xs font-mono text-[#e6edf5]"
            >
              {(strategyVersions.length > 0
                ? strategyVersions
                : [
                    { version: 'SHORT-15M1H-V1', name: 'DeltaRiver Balanced Short V1' },
                    { version: 'SHORT-15M1H-V2', name: 'Institutional Absorption Short V2' },
                  ]
              ).map((v) => (
                <option key={v.version} value={v.version}>
                  {v.version}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={loadingSignals}
              onClick={() =>
                void onEvaluateSignal({
                  exchange,
                  symbol,
                  timeframe: signalTf,
                  strategyVersion: selectedStrategy,
                })
              }
              className="px-3 py-1.5 rounded text-xs font-medium bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-50 text-white cursor-pointer"
            >
              {loadingSignals ? 'Evaluating...' : `Evaluate Live (${symbol} ${signalTf})`}
            </button>
          </div>
        </div>
        {feedStatus !== 'LIVE' && feedStatus !== 'REST_POLLING' && (
          <div className="px-3 py-2 rounded border border-amber-500/40 bg-amber-950/30 text-xs font-mono text-amber-300">
            DATA UNAVAILABLE: Official exchange stream is currently {feedStatus}. Live signal validation requires verified fresh market data.
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 text-xs">
          <div>
            <div className="text-[#64748b]">Policy Direction</div>
            <div className="font-mono font-semibold text-red-400 mt-0.5">SHORT ONLY</div>
          </div>
          <div>
            <div className="text-[#64748b]">Active Pair / TF</div>
            <div className="font-mono text-[#e6edf5] mt-0.5">{symbol} · {signalTf} + 1H</div>
          </div>
          <div>
            <div className="text-[#64748b]">Feed State</div>
            <div className="font-mono text-[#e6edf5] mt-0.5">{feedStatus}</div>
          </div>
          <div>
            <div className="text-[#64748b]">Auto Execution</div>
            <div className="font-mono text-amber-400 mt-0.5">DISABLED (Signal Only)</div>
          </div>
          <div>
            <div className="text-[#64748b]">Approved / Rejected</div>
            <div className="font-mono text-[#e6edf5] mt-0.5">
              <span className="text-emerald-400">{approvedSignals.length}</span> / <span className="text-red-400">{rejectedSignals.length}</span>
            </div>
          </div>
          <div className="flex items-end justify-end">
            <button
              type="button"
              onClick={onNavigateBacktesting}
              className="text-xs font-medium text-[#3b82f6] hover:text-blue-400 cursor-pointer"
            >
              Open Paper Ledger &amp; Backtest &rarr;
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-[#0f1622] border border-red-500/40 rounded-lg px-4 py-2.5 text-xs text-red-400">
          {error}
        </div>
      )}
      {paperNotice && (
        <div className="bg-[#0f1622] border border-emerald-500/40 rounded-lg px-4 py-2.5 text-xs text-emerald-400">
          {paperNotice}
        </div>
      )}

      {/* 1. FIVE AGENT MONITOR */}
      {displayedSignal ? (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
            {displayedSignal.agents.map((agent) => {
              const verdictColor =
                agent.verdict === 'PASS'
                  ? 'text-emerald-400'
                  : agent.verdict === 'CAUTION'
                    ? 'text-amber-400'
                    : 'text-red-400';
              return (
                <div key={agent.agentKey} className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-3.5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-xs font-semibold text-[#e6edf5]">{agent.agentName}</span>
                      <span className={`font-mono text-xs font-semibold ${verdictColor}`}>
                        {agent.score} · {agent.verdict}
                      </span>
                    </div>
                    <p className="mt-2 text-[11px] text-[#94a3b8] leading-relaxed">{agent.rationale}</p>
                  </div>
                  {agent.metrics && (
                    <div className="mt-3 pt-2 border-t border-[#151e2e] grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] font-mono">
                      {Object.entries(agent.metrics).slice(0, 4).map(([k, v]) => (
                        <div key={k} className="flex justify-between gap-1 text-[#64748b] truncate">
                          <span className="truncate">{k}</span>
                          <span className="text-[#e6edf5]">{String(v)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* 2. SHORT SIGNAL DETAIL & EXECUTION GUARD */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <div className="xl:col-span-2 bg-[#0f1622] border border-[#1e293b] rounded-lg p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e293b] pb-3">
                <div>
                  <div className="flex items-center gap-2 font-mono text-xs">
                    <span className="font-semibold text-[#e6edf5]">{displayedSignal.id}</span>
                    <span className="text-[#64748b]">·</span>
                    <span className={displayedSignal.status === 'VALIDATED' ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
                      {displayedSignal.status}
                    </span>
                    <span className="text-[#64748b]">·</span>
                    <span className="text-[#94a3b8]">{displayedSignal.strategyVersion ?? 'SHORT-15M1H-V1'}</span>
                  </div>
                </div>
                {displayedSignal.status === 'VALIDATED' && (
                  <button
                    type="button"
                    disabled={loadingPaper}
                    onClick={() => void handleOpenPaper(displayedSignal)}
                    className="px-3 py-1.5 rounded text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
                  >
                    {loadingPaper ? 'Opening...' : 'Open Paper SHORT Position'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs">
                <div>
                  <div className="text-[#64748b]">Score / Conf</div>
                  <div className="font-mono font-semibold text-[#e6edf5] mt-0.5 tabular-nums">
                    {displayedSignal.compositeScore}/100 ({displayedSignal.calibratedConfidencePct ?? '--'}%)
                  </div>
                </div>
                <div>
                  <div className="text-[#64748b]">Entry Zone</div>
                  <div className="font-mono text-[#e6edf5] mt-0.5 tabular-nums">
                    {displayedSignal.entryZone
                      ? `${displayedSignal.entryZone.low} - ${displayedSignal.entryZone.high}`
                      : displayedSignal.entryPrice}
                  </div>
                </div>
                <div>
                  <div className="text-[#64748b]">Stop Loss</div>
                  <div className="font-mono text-red-400 mt-0.5 tabular-nums">{displayedSignal.stopLoss}</div>
                </div>
                <div>
                  <div className="text-[#64748b]">TP1 / TP2 / TP3</div>
                  <div className="font-mono text-emerald-400 mt-0.5 tabular-nums">
                    {displayedSignal.takeProfit1} / {displayedSignal.takeProfit2} / {displayedSignal.takeProfit3 ?? '--'}
                  </div>
                </div>
                <div>
                  <div className="text-[#64748b]">Risk / Reward</div>
                  <div className="font-mono text-[#e6edf5] mt-0.5 tabular-nums">1 : {displayedSignal.riskRewardRatio}</div>
                </div>
                <div>
                  <div className="text-[#64748b]">Max Leverage</div>
                  <div className="font-mono text-[#e6edf5] mt-0.5 tabular-nums">{displayedSignal.recommendedLeverage}x</div>
                </div>
                <div>
                  <div className="text-[#64748b]">Expires At</div>
                  <div className="font-mono text-[#94a3b8] mt-0.5 tabular-nums">
                    {displayedSignal.expiresAtMs ? new Date(displayedSignal.expiresAtMs).toISOString().slice(11, 16) + ' UTC' : '--'}
                  </div>
                </div>
              </div>

              {displayedSignal.rejectionReasons.length > 0 && (
                <div className="bg-[#090d14] border border-red-500/30 rounded p-3 space-y-1 text-xs">
                  <div className="font-mono text-red-400 font-semibold">Validator Rejection Guards ({displayedSignal.rejectionReasons.length})</div>
                  {displayedSignal.rejectionReasons.map((r, i) => (
                    <div key={i} className="text-[#94a3b8]">• {r}</div>
                  ))}
                </div>
              )}

              {displayedSignal.invalidationConditions && displayedSignal.invalidationConditions.length > 0 && (
                <div className="bg-[#090d14] border border-[#1e293b] rounded p-3 space-y-1 text-xs">
                  <div className="font-mono text-amber-400 font-semibold">Invalidation Conditions</div>
                  {displayedSignal.invalidationConditions.map((cond, i) => (
                    <div key={i} className="text-[#94a3b8]">• {cond}</div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="bg-[#0b1019] border border-[#1e293b] rounded p-3 space-y-1 font-mono">
                  <div className="text-[#64748b]">15m &amp; 1H Technicals</div>
                  <div className="text-[#e6edf5]">
                    15m EMA {displayedSignal.analysis15m?.trendBias ?? '--'} · RSI {displayedSignal.analysis15m?.rsi ?? '--'}
                  </div>
                  <div className="text-[#94a3b8]">
                    1H EMA {displayedSignal.analysis1h?.trendBias ?? '--'} · POC {displayedSignal.analysis1h?.pocPrice ?? '--'}
                  </div>
                </div>
                <div className="bg-[#0b1019] border border-[#1e293b] rounded p-3 space-y-1 font-mono">
                  <div className="text-[#64748b]">Footprint &amp; CVD</div>
                  <div className="text-[#e6edf5]">
                    Sell Imb {displayedSignal.footprintEvidence?.sellImbalanceCount ?? 0} · Stacks {displayedSignal.footprintEvidence?.stackedSellZones ?? 0}
                  </div>
                  <div className="text-[#94a3b8]">
                    Session CVD {displayedSignal.cvdEvidence?.sessionCvd?.toFixed(1) ?? '--'} · Z {displayedSignal.cvdEvidence?.deltaZScore?.toFixed(2) ?? '--'}
                  </div>
                </div>
                <div className="bg-[#0b1019] border border-[#1e293b] rounded p-3 space-y-1 font-mono">
                  <div className="text-[#64748b]">Liquidity Evidence</div>
                  <div className="text-[#e6edf5]">
                    OBI {displayedSignal.liquidityEvidence?.orderBookImbalance?.toFixed(3) ?? '--'} · Ask Walls {displayedSignal.liquidityEvidence?.askWallsCount ?? 0}
                  </div>
                  <div className="text-[#94a3b8]">
                    Spread {displayedSignal.liquidityEvidence?.spreadBps ?? '--'} bps · Sweep {displayedSignal.liquidityEvidence?.upsideSweepDetected ? 'YES' : 'NO'}
                  </div>
                </div>
              </div>
            </div>

            {/* 14 Evidence Matrix */}
            <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
              <div className="px-4 py-2.5 border-b border-[#1e293b] flex items-center justify-between">
                <h4 className="font-display text-xs font-semibold text-[#e6edf5]">14 SHORT Evidence Rules (Correlation-Adjusted)</h4>
                <span className="font-mono text-xs text-[#64748b]">
                  {(displayedSignal.evidences ?? []).filter((e) => e.triggered).length}/14
                </span>
              </div>
              <div className="divide-y divide-[#151e2e] max-h-[380px] overflow-y-auto text-[11px]">
                {(displayedSignal.evidences ?? []).map((ev) => (
                  <div key={ev.id} className="px-3 py-2 flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className={`font-mono ${ev.triggered ? 'text-emerald-400' : 'text-[#64748b]'}`}>
                          {ev.triggered ? 'PASS' : 'MISS'}
                        </span>
                        <span className="text-[#e6edf5] font-medium">{ev.label}</span>
                      </div>
                      <div className="text-[#64748b] font-mono mt-0.5">
                        [{ev.correlationGroup}] {ev.detail}
                      </div>
                    </div>
                    <div className="text-right font-mono shrink-0">
                      <div className={ev.triggered ? 'text-[#e6edf5]' : 'text-[#64748b]'}>+{ev.scoreContribution}</div>
                      <div className="text-[10px] text-[#64748b]">adj {ev.correlationAdjustedWeight}</div>
                    </div>
                  </div>
                ))}
                {(displayedSignal.evidences ?? []).length === 0 && (
                  <div className="p-4 text-xs text-[#64748b] text-center">
                    Evaluate a symbol to inspect per-factor correlation weights.
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg p-8 text-center">
          <p className="text-sm font-medium text-[#e6edf5]">No Signal Evaluation Persisted Yet</p>
          <p className="mt-1 text-xs text-[#94a3b8]">
            Click Evaluate Live when feeds are streaming, or Evaluate DEMO Fixture to inspect all 5 agents and 14 SHORT evidence checks.
          </p>
        </div>
      )}

      {/* Approved / Rejected / Agent Audit Log History */}
      <div className="bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[#1e293b] flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-display text-sm font-semibold text-[#e6edf5]">Signal Pipeline Ledger &amp; Agent Audit Trail</h4>
          <div className="flex gap-1 p-1 bg-[#090d14] border border-[#1e293b] rounded text-xs">
            {(['APPROVED', 'REJECTED', 'AUDIT'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setHistoryTab(tab)}
                className={`px-2.5 py-1 rounded cursor-pointer ${
                  historyTab === tab ? 'bg-[#1e293b] text-[#e6edf5] font-medium' : 'text-[#94a3b8]'
                }`}
              >
                {tab === 'APPROVED'
                  ? `Approved (${approvedSignals.length})`
                  : tab === 'REJECTED'
                    ? `Rejected (${rejectedSignals.length})`
                    : `Agent Audit (${agentDecisions.length})`}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto max-h-[280px] overflow-y-auto">
          {historyTab === 'AUDIT' ? (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1e293b] bg-[#0b1019] text-[#64748b]">
                  <th className="py-2 px-3">Signal ID</th>
                  <th className="py-2 px-3">Agent</th>
                  <th className="py-2 px-3 text-right">Score</th>
                  <th className="py-2 px-3">Verdict</th>
                  <th className="py-2 px-3">Rationale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151e2e]">
                {agentDecisions.slice(0, 40).map((d, idx) => (
                  <tr key={`${d.signalId}-${d.agentKey}-${idx}`} className="hover:bg-[#131c2b]">
                    <td className="py-2 px-3 font-mono text-[#94a3b8] whitespace-nowrap">{d.signalId}</td>
                    <td className="py-2 px-3 text-[#e6edf5] whitespace-nowrap">{d.agentName}</td>
                    <td className="py-2 px-3 font-mono text-right text-[#e6edf5]">{d.score}</td>
                    <td className={`py-2 px-3 font-mono ${d.verdict === 'PASS' ? 'text-emerald-400' : d.verdict === 'CAUTION' ? 'text-amber-400' : 'text-red-400'}`}>
                      {d.verdict}
                    </td>
                    <td className="py-2 px-3 text-[#94a3b8]">{d.rationale}</td>
                  </tr>
                ))}
                {agentDecisions.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-[#64748b]">No agent decisions recorded yet.</td>
                  </tr>
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1e293b] bg-[#0b1019] text-[#64748b]">
                  <th className="py-2 px-3">Pair · TF</th>
                  <th className="py-2 px-3">Strategy</th>
                  <th className="py-2 px-3 text-right">Score</th>
                  <th className="py-2 px-3 text-right">Entry / SL / TP1</th>
                  <th className="py-2 px-3 text-right">RR · Lev</th>
                  <th className="py-2 px-3">Guard Summary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#151e2e]">
                {(historyTab === 'APPROVED' ? approvedSignals : rejectedSignals).map((sig) => (
                  <tr key={sig.id} className="hover:bg-[#131c2b]">
                    <td className="py-2 px-3 font-mono text-[#e6edf5] whitespace-nowrap">
                      {sig.symbol} · {sig.timeframe} ({sig.exchange === 'BINANCE_FUTURES' ? 'BN' : 'BY'})
                    </td>
                    <td className="py-2 px-3 font-mono text-[#94a3b8]">{sig.strategyVersion ?? 'V1'}</td>
                    <td className="py-2 px-3 font-mono text-right text-[#e6edf5]">{sig.compositeScore}</td>
                    <td className="py-2 px-3 font-mono text-right text-[#94a3b8] whitespace-nowrap">
                      {sig.entryPrice} / <span className="text-red-400">{sig.stopLoss}</span> / <span className="text-emerald-400">{sig.takeProfit1}</span>
                    </td>
                    <td className="py-2 px-3 font-mono text-right text-[#e6edf5]">
                      1:{sig.riskRewardRatio} · {sig.recommendedLeverage}x
                    </td>
                    <td className="py-2 px-3 text-[#94a3b8] max-w-md truncate">
                      {sig.rejectionReasons[0] ?? 'All 5 agents approved (Signal-Only).'}
                    </td>
                  </tr>
                ))}
                {(historyTab === 'APPROVED' ? approvedSignals : rejectedSignals).length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-[#64748b]">
                      No {historyTab.toLowerCase()} signals recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
