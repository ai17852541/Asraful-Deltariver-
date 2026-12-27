import { useState } from 'react';
import type {
  ProfileDrawingMarker,
  VolumeProfileMode,
  VolumeProfileSummary,
} from '../types/trading.ts';

interface MultiTimeframeComparison {
  tfLabel: string;
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
}

interface VolumeProfilePanelProps {
  profile: VolumeProfileSummary | null;
  mode?: VolumeProfileMode;
  onModeChange?: (mode: VolumeProfileMode) => void;
  valueAreaPct?: number;
  onValueAreaPctChange?: (pct: number) => void;
  totalBars?: number;
  rangeStartIdx?: number;
  rangeEndIdx?: number;
  onRangeChange?: (startIdx: number, endIdx: number) => void;
  drawings?: ProfileDrawingMarker[];
  onAddDrawing?: (marker: Omit<ProfileDrawingMarker, 'id'>) => void;
  onRemoveDrawing?: (id: string) => void;
  multiTimeframeComparison?: MultiTimeframeComparison | null;
  compact?: boolean;
}

type ProfileSubView = 'DISTRIBUTION' | 'DEVELOPING' | 'HISTORICAL' | 'DRAWINGS';

export function VolumeProfilePanel({
  profile,
  mode = 'SESSION',
  onModeChange,
  valueAreaPct = 70,
  onValueAreaPctChange,
  totalBars = 0,
  rangeStartIdx = 0,
  rangeEndIdx = Math.max(0, totalBars - 1),
  onRangeChange,
  drawings = [],
  onAddDrawing,
  onRemoveDrawing,
  multiTimeframeComparison = null,
  compact = false,
}: VolumeProfilePanelProps) {
  const [subView, setSubView] = useState<ProfileSubView>('DISTRIBUTION');
  const [heatmapStyle, setHeatmapStyle] = useState<boolean>(false);
  const [drawPrice, setDrawPrice] = useState<string>('');
  const [drawLabel, setDrawLabel] = useState<string>('NPOC');
  const [drawKind, setDrawKind] = useState<ProfileDrawingMarker['kind']>('NAKED_POC');

  if (!profile || profile.nodes.length === 0) {
    return (
      <div className="flex flex-col bg-[#0f1622] border border-[#1e293b] rounded-lg p-4">
        <div className="flex items-center justify-between border-b border-[#1e293b] pb-2.5">
          <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Advanced Volume Profile</h3>
          <span className="font-mono text-xs text-[#64748b]">POC / VAH / VAL</span>
        </div>
        <div className="py-10 text-center text-xs text-[#94a3b8]">
          DATA UNAVAILABLE — No genuine trade clusters loaded. Connect an official exchange feed to inspect Session, Fixed Range, and Developing profiles.
        </div>
      </div>
    );
  }

  const maxVol = Math.max(1, ...profile.nodes.map((n) => n.volume));
  const sortedNodes = [...profile.nodes].sort((a, b) => b.price - a.price).slice(0, compact ? 12 : 22);
  const buyPct = profile.totalVolume > 0 ? Math.round((profile.buyVolumeTotal / profile.totalVolume) * 100) : 50;
  const sellPct = 100 - buyPct;

  const handlePinLevel = () => {
    const parsed = Number(drawPrice || profile.pocPrice);
    if (!Number.isFinite(parsed) || parsed <= 0 || !onAddDrawing) return;
    onAddDrawing({
      label: drawLabel.trim() || drawKind,
      price: parsed,
      kind: drawKind,
    });
    setDrawPrice('');
  };

  return (
    <div className="flex flex-col bg-[#0f1622] border border-[#1e293b] rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1e293b]">
        <div className="flex items-center gap-2">
          <h3 className="font-display text-sm font-semibold text-[#e6edf5]">Advanced Volume Profile</h3>
          <span className="font-mono text-[11px] text-[#64748b]">{profile.mode}</span>
        </div>
        <div className="flex items-center gap-2">
          {onValueAreaPctChange ? (
            <select
              aria-label="Value Area Percentage"
              value={valueAreaPct}
              onChange={(e) => onValueAreaPctChange(Number(e.target.value))}
              className="px-2 py-0.5 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[11px] text-[#e6edf5] cursor-pointer"
            >
              <option value={68}>VA 68%</option>
              <option value={70}>VA 70%</option>
              <option value={75}>VA 75%</option>
              <option value={80}>VA 80%</option>
            </select>
          ) : (
            <span className="font-mono text-xs text-[#94a3b8]">VA {profile.valueAreaVolumePct}%</span>
          )}
          <button
            type="button"
            onClick={() => setHeatmapStyle((prev) => !prev)}
            className={`px-2 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${
              heatmapStyle
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                : 'border-[#1e293b] bg-[#090d14] text-[#94a3b8] hover:text-[#e6edf5]'
            }`}
          >
            {heatmapStyle ? 'Heatmap ON' : 'Histogram'}
          </button>
        </div>
      </div>

      {/* Mode Switcher */}
      {onModeChange && (
        <div className="px-3 py-2 border-b border-[#1e293b] bg-[#0b1019] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[11px] font-mono">
            {(
              [
                { id: 'SESSION', label: 'Session' },
                { id: 'FIXED_RANGE', label: 'Fixed Range' },
                { id: 'DEVELOPING', label: 'Developing' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onModeChange(opt.id)}
                className={`px-2 py-0.5 rounded cursor-pointer ${
                  mode === opt.id ? 'bg-[#1e293b] text-[#e6edf5] font-semibold' : 'text-[#94a3b8] hover:text-[#e6edf5]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {!compact && (
            <div className="flex items-center gap-1 text-[11px] font-mono">
              {(
                [
                  { id: 'DISTRIBUTION', label: 'Profile' },
                  { id: 'DEVELOPING', label: 'Dev POC' },
                  { id: 'HISTORICAL', label: 'Hist & MTF' },
                  { id: 'DRAWINGS', label: `Draw (${drawings.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubView(tab.id)}
                  className={`px-2 py-0.5 rounded cursor-pointer ${
                    subView === tab.id ? 'bg-[#172235] text-[#e6edf5]' : 'text-[#64748b] hover:text-[#e6edf5]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Fixed Range Controls */}
      {mode === 'FIXED_RANGE' && onRangeChange && totalBars > 1 && (
        <div className="px-3 py-2 border-b border-[#1e293b] bg-[#0b1019] flex flex-wrap items-center gap-3 text-[11px] font-mono text-[#94a3b8]">
          <label className="flex items-center gap-2">
            <span>From #{rangeStartIdx + 1}</span>
            <input
              type="range"
              min={0}
              max={Math.max(0, rangeEndIdx)}
              value={rangeStartIdx}
              onChange={(e) => onRangeChange(Number(e.target.value), rangeEndIdx)}
              className="w-20 accent-blue-500 cursor-pointer"
            />
          </label>
          <label className="flex items-center gap-2">
            <span>To #{rangeEndIdx + 1}</span>
            <input
              type="range"
              min={rangeStartIdx}
              max={Math.max(0, totalBars - 1)}
              value={rangeEndIdx}
              onChange={(e) => onRangeChange(rangeStartIdx, Number(e.target.value))}
              className="w-20 accent-blue-500 cursor-pointer"
            />
          </label>
        </div>
      )}

      {/* VAH / POC / VAL Strip */}
      <div className="grid grid-cols-3 divide-x divide-[#1e293b] border-b border-[#1e293b] text-xs">
        <div className="px-3 py-2">
          <div className="text-[#64748b]">VAH ({profile.valueAreaVolumePct}%)</div>
          <div className="font-mono font-semibold text-[#3b82f6] mt-0.5">{profile.vahPrice}</div>
        </div>
        <div className="px-3 py-2">
          <div className="text-[#64748b]">POC</div>
          <div className="font-mono font-semibold text-amber-400 mt-0.5">{profile.pocPrice}</div>
        </div>
        <div className="px-3 py-2">
          <div className="text-[#64748b]">VAL</div>
          <div className="font-mono font-semibold text-[#3b82f6] mt-0.5">{profile.valPrice}</div>
        </div>
      </div>

      {/* Buy / Sell Volume Distribution Split */}
      <div className="px-3 py-2 border-b border-[#1e293b] bg-[#0b1019]">
        <div className="flex items-center justify-between text-[11px] font-mono text-[#94a3b8] mb-1">
          <span className="text-emerald-400">Buy {buyPct}%</span>
          <span>Vol Dist ({Math.round(profile.totalVolume)})</span>
          <span className="text-red-400">Sell {sellPct}%</span>
        </div>
        <div className="h-1.5 w-full bg-[#151e2e] rounded-full overflow-hidden flex">
          <div className="h-full bg-emerald-500/75" style={{ width: `${buyPct}%` }} />
          <div className="h-full bg-red-500/75" style={{ width: `${sellPct}%` }} />
        </div>
      </div>

      {/* Sub-views */}
      {subView === 'DEVELOPING' && !compact ? (
        <div className="divide-y divide-[#151e2e] max-h-[260px] overflow-y-auto text-xs font-mono">
          {profile.developingSeries.slice(-10).reverse().map((pt) => (
            <div key={pt.openTimeMs} className="px-3 py-1.5 flex items-center justify-between">
              <span className="text-[#64748b]">{new Date(pt.openTimeMs).toISOString().slice(11, 16)}</span>
              <span className="text-amber-400">POC {pt.pocPrice}</span>
              <span className="text-[#94a3b8]">VA {pt.valPrice}–{pt.vahPrice}</span>
            </div>
          ))}
        </div>
      ) : subView === 'HISTORICAL' && !compact ? (
        <div className="p-3 space-y-3 text-xs font-mono">
          {multiTimeframeComparison && (
            <div className="p-2.5 bg-[#0b1019] border border-[#1e293b] rounded">
              <div className="text-[11px] text-[#64748b] mb-1">
                Multi-Timeframe Profile ({multiTimeframeComparison.tfLabel})
              </div>
              <div className="flex items-center justify-between text-[#e6edf5]">
                <span>VAL {multiTimeframeComparison.valPrice}</span>
                <span className="text-amber-400">POC {multiTimeframeComparison.pocPrice}</span>
                <span>VAH {multiTimeframeComparison.vahPrice}</span>
              </div>
            </div>
          )}

          <div>
            <div className="text-[11px] text-[#64748b] mb-1.5">Historical UTC Session Profiles</div>
            <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded bg-[#0b1019]">
              {profile.historicalSessions.map((sess) => (
                <div key={sess.sessionDateUtc} className="px-3 py-2 flex items-center justify-between">
                  <span className="text-[#94a3b8]">{sess.sessionDateUtc}</span>
                  <span className="text-amber-400">POC {sess.pocPrice}</span>
                  <span className="text-[#e6edf5]">VA {sess.valPrice}–{sess.vahPrice}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : subView === 'DRAWINGS' && !compact ? (
        <div className="p-3 space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={drawKind}
              onChange={(e) => setDrawKind(e.target.value as ProfileDrawingMarker['kind'])}
              className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[#e6edf5]"
            >
              <option value="NAKED_POC">Naked POC</option>
              <option value="REFERENCE_LEVEL">Reference</option>
              <option value="SUPPLY_ZONE">Supply Zone</option>
            </select>
            <input
              type="text"
              placeholder="Label"
              value={drawLabel}
              onChange={(e) => setDrawLabel(e.target.value)}
              className="w-24 px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[#e6edf5]"
            />
            <input
              type="number"
              placeholder={String(profile.pocPrice)}
              value={drawPrice}
              onChange={(e) => setDrawPrice(e.target.value)}
              className="w-24 px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-[#e6edf5]"
            />
            <button
              type="button"
              onClick={handlePinLevel}
              className="px-2.5 py-1 bg-[#2563eb] hover:bg-[#1d4ed8] text-white rounded font-medium cursor-pointer"
            >
              Pin Level
            </button>
          </div>
          {drawings.length === 0 ? (
            <div className="text-[#64748b] text-xs">
              No profile markers pinned yet. Pin a price to render it on the price chart.
            </div>
          ) : (
            <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded bg-[#0b1019] font-mono">
              {drawings.map((d) => (
                <div key={d.id} className="px-3 py-1.5 flex items-center justify-between">
                  <span className="text-amber-400">{d.label} ({d.kind})</span>
                  <div className="flex items-center gap-3">
                    <span className="text-[#e6edf5]">{d.price}</span>
                    {onRemoveDrawing && (
                      <button
                        type="button"
                        onClick={() => onRemoveDrawing(d.id)}
                        className="text-red-400 hover:text-red-300 cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="p-3 space-y-1.5 max-h-[290px] overflow-y-auto">
          {sortedNodes.map((node) => {
            const widthPct = Math.max(4, Math.round((node.volume / maxVol) * 100));
            const buyWidthPct = node.volume > 0 ? Math.round((node.buyVolume / node.volume) * widthPct) : 0;
            const sellWidthPct = Math.max(0, widthPct - buyWidthPct);
            const isPoc = node.classification === 'POC';
            const isHvn = node.classification === 'HVN';
            const isLvn = node.classification === 'LVN';

            const heatAlpha = Math.max(0.18, Math.min(0.92, node.heatIntensity));

            return (
              <div
                key={node.price}
                className={`grid grid-cols-[72px_1fr_54px] items-center gap-2 text-xs font-mono ${
                  node.inValueArea ? 'opacity-100' : 'opacity-65'
                }`}
              >
                <span className={isPoc ? 'text-amber-400 font-semibold' : node.inValueArea ? 'text-[#e6edf5]' : 'text-[#64748b]'}>
                  {node.price}
                </span>
                <div className="relative h-4 bg-[#0b1019] rounded-sm overflow-hidden">
                  {heatmapStyle ? (
                    <div
                      className="h-full transition-all"
                      style={{
                        width: '100%',
                        backgroundColor: isPoc
                          ? `rgba(245, 158, 11, ${heatAlpha})`
                          : `rgba(59, 130, 246, ${heatAlpha})`,
                      }}
                    />
                  ) : (
                    <div className="h-full flex">
                      <div
                        className={isPoc ? 'bg-amber-500/80' : isHvn ? 'bg-emerald-500/55' : 'bg-emerald-600/40'}
                        style={{ width: `${buyWidthPct}%` }}
                      />
                      <div
                        className={isPoc ? 'bg-amber-600/75' : isLvn ? 'bg-slate-600/45' : 'bg-red-500/50'}
                        style={{ width: `${sellWidthPct}%` }}
                      />
                    </div>
                  )}
                  {node.classification !== 'NORMAL' && (
                    <span className="absolute right-1.5 top-0 text-[10px] leading-4 text-[#e6edf5]">
                      {node.classification}
                    </span>
                  )}
                </div>
                <span className="text-right text-[#94a3b8]">{Math.round(node.volume)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
