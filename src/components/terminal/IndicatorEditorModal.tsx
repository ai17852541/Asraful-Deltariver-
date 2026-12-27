import { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { FootprintCandle } from '../../types/trading.ts';
import type { ChartDrawingObject, IndicatorCategoryKey, IndicatorConfigItem } from '../../types/terminal.ts';
import {
  evaluateCustomIndicator,
  validateCustomExpression,
  type CustomIndicatorDefinition,
} from '../../engine/customIndicatorEngine.ts';

interface IndicatorEditorModalProps {
  open: boolean;
  indicators: Record<IndicatorCategoryKey, IndicatorConfigItem>;
  candles?: FootprintCandle[];
  customIndicators?: CustomIndicatorDefinition[];
  drawings?: ChartDrawingObject[];
  onUpdateDrawing?: (id: string, patch: Partial<ChartDrawingObject>) => void;
  onDeleteDrawing?: (id: string) => void;
  onAddCustomIndicator?: (def: CustomIndicatorDefinition) => void;
  onUpdateCustomIndicator?: (id: string, patch: Partial<CustomIndicatorDefinition>) => void;
  onDeleteCustomIndicator?: (id: string) => void;
  onUpdateIndicator: (key: IndicatorCategoryKey, patch: Partial<IndicatorConfigItem>) => void;
  onResetDefaults: () => void;
  onClose: () => void;
}

const ORDERED_KEYS: IndicatorCategoryKey[] = [
  'VOLUME',
  'CLUSTER',
  'DELTA',
  'CUMULATIVE_DELTA',
  'DOM',
  'HEATMAP',
  'MACD',
  'RSI',
  'CCI',
  'STOCHASTIC',
  'ATR',
  'BOLLINGER_BANDS',
  'VWAP',
  'ZIGZAG',
  'IMPULSE_LEVEL',
  'BIG_TRADES',
  'CUSTOM_FILTERS',
];

export function IndicatorEditorModal({
  open,
  indicators,
  candles = [],
  customIndicators = [],
  drawings = [],
  onUpdateDrawing,
  onDeleteDrawing,
  onAddCustomIndicator,
  onUpdateCustomIndicator,
  onDeleteCustomIndicator,
  onUpdateIndicator,
  onResetDefaults,
  onClose,
}: IndicatorEditorModalProps) {
  const [selectedKey, setSelectedKey] = useState<IndicatorCategoryKey>('CLUSTER');
  const [mode, setMode] = useState<'BUILTIN' | 'CUSTOM' | 'DRAWINGS'>('BUILTIN');

  const [newName, setNewName] = useState('');
  const [newExpr, setNewExpr] = useState('ema(close, 12) - ema(close, 26)');
  const [newPlacement, setNewPlacement] = useState<'OVERLAY' | 'SUBCHART'>('SUBCHART');
  const [newColor, setNewColor] = useState('#38bdf8');
  const [newAlertThreshold, setNewAlertThreshold] = useState('0');

  const exprCheck = useMemo(() => validateCustomExpression(newExpr), [newExpr]);
  const previewEval = useMemo(
    () => (exprCheck.valid ? evaluateCustomIndicator(newExpr, candles) : null),
    [exprCheck.valid, newExpr, candles]
  );

  if (!open) return null;

  const active = indicators[selectedKey];

  const updateParam = (paramKey: string, rawVal: string | boolean) => {
    const curVal = active.params[paramKey];
    let parsed: number | string | boolean = rawVal;
    if (typeof curVal === 'number' && typeof rawVal === 'string') {
      const n = Number(rawVal);
      if (!Number.isFinite(n)) return;
      parsed = n;
    }
    onUpdateIndicator(active.key, {
      params: {
        ...active.params,
        [paramKey]: parsed,
      },
    });
  };

  const handleAddCustom = () => {
    if (!exprCheck.valid || !onAddCustomIndicator) return;
    onAddCustomIndicator({
      id: `CUST-${Date.now().toString(36)}`,
      name: newName.trim() || newExpr.slice(0, 24),
      expression: newExpr.trim(),
      placement: newPlacement,
      color: newColor,
      enabled: true,
      alertEnabled: false,
      alertCondition: 'GT',
      alertThreshold: Number(newAlertThreshold) || 0,
      createdAtMs: Date.now(),
    });
    setNewName('');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl bg-[#0b1019] border border-[#1e293b] rounded-lg overflow-hidden flex flex-col max-h-[88vh]">
        <div className="px-4 py-3 border-b border-[#1e293b] flex flex-wrap items-center justify-between gap-2 bg-[#0f1622]">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#e6edf5]">
              DeltaRiver Indicator Editor &amp; Custom Formulas
            </h2>
            <p className="text-[11px] text-[#94a3b8]">
              16 built-in categories plus sandboxed formula indicators evaluated over real candles
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-[#090d14] border border-[#1e293b] rounded p-0.5 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setMode('BUILTIN')}
                className={`px-2 py-0.5 rounded cursor-pointer ${mode === 'BUILTIN' ? 'bg-[#1e293b] text-white' : 'text-[#94a3b8]'}`}
              >
                Built-In ({ORDERED_KEYS.length})
              </button>
              <button
                type="button"
                onClick={() => setMode('CUSTOM')}
                className={`px-2 py-0.5 rounded cursor-pointer ${mode === 'CUSTOM' ? 'bg-[#1e293b] text-sky-300' : 'text-[#94a3b8]'}`}
              >
                Custom ({customIndicators.length})
              </button>
              <button
                type="button"
                onClick={() => setMode('DRAWINGS')}
                className={`px-2 py-0.5 rounded cursor-pointer ${mode === 'DRAWINGS' ? 'bg-[#1e293b] text-amber-300' : 'text-[#94a3b8]'}`}
              >
                Drawings ({drawings.length})
              </button>
            </div>
            <button
              type="button"
              onClick={onResetDefaults}
              className="px-2.5 py-1 rounded text-xs bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] cursor-pointer"
            >
              Reset Defaults
            </button>
            <button
              type="button"
              aria-label="Close Indicator Editor"
              onClick={onClose}
              className="p-1.5 rounded text-[#94a3b8] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {mode === 'DRAWINGS' ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-2 text-xs font-mono">
            <div className="text-[11px] text-[#64748b]">
              Drawing Object Customization (color, width, style, label, lock, visibility)
            </div>
            {drawings.length === 0 ? (
              <div className="p-6 text-center text-[#64748b] border border-dashed border-[#1e293b] rounded">
                No drawing objects yet. Use the left drawing rail to add levels, trendlines, ruler measurements, or zones.
              </div>
            ) : (
              <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded bg-[#0f1622]">
                {drawings.map((d) => (
                  <div key={d.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={d.color}
                        onChange={(e) => onUpdateDrawing?.(d.id, { color: e.target.value })}
                        className="w-6 h-5 bg-transparent cursor-pointer"
                      />
                      <span className="text-[#f8fafc] font-semibold">{d.type}</span>
                      <span className="text-[#64748b]">{d.symbol}</span>
                      <input
                        type="text"
                        placeholder="Label"
                        value={d.label ?? ''}
                        onChange={(e) => onUpdateDrawing?.(d.id, { label: e.target.value })}
                        className="w-28 px-1.5 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <select
                        value={d.lineStyle ?? 'SOLID'}
                        onChange={(e) =>
                          onUpdateDrawing?.(d.id, {
                            lineStyle: e.target.value as 'SOLID' | 'DASHED' | 'DOTTED',
                          })
                        }
                        className="px-1.5 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                      >
                        <option value="SOLID">Solid</option>
                        <option value="DASHED">Dashed</option>
                        <option value="DOTTED">Dotted</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={d.lineWidth ?? 1.5}
                        onChange={(e) => onUpdateDrawing?.(d.id, { lineWidth: Number(e.target.value) || 1.5 })}
                        className="w-12 px-1.5 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                      />
                      <button
                        type="button"
                        onClick={() => onUpdateDrawing?.(d.id, { visible: d.visible === false ? true : false })}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          d.visible === false ? 'bg-[#1e293b] text-[#64748b]' : 'bg-sky-500/20 text-sky-300'
                        }`}
                      >
                        {d.visible === false ? 'Hidden' : 'Shown'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateDrawing?.(d.id, { locked: !d.locked })}
                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                          d.locked ? 'bg-amber-500/20 text-amber-300' : 'bg-[#1e293b] text-[#94a3b8]'
                        }`}
                      >
                        {d.locked ? 'Locked' : 'Unlock'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteDrawing?.(d.id)}
                        className="text-[#64748b] hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : mode === 'CUSTOM' ? (
          <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs font-mono">
            <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2.5">
              <div className="font-display text-xs font-semibold text-[#f8fafc]">
                New Formula Indicator (Safe AST Parser · Zero eval)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="text"
                  placeholder="Name (e.g. Delta Osc)"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5] sm:col-span-2"
                />
                <select
                  value={newPlacement}
                  onChange={(e) => setNewPlacement(e.target.value as 'OVERLAY' | 'SUBCHART')}
                  className="px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                >
                  <option value="SUBCHART">Subchart Pane</option>
                  <option value="OVERLAY">Chart Overlay</option>
                </select>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={newColor}
                    onChange={(e) => setNewColor(e.target.value)}
                    className="w-9 h-8 bg-transparent border border-[#1e293b] rounded cursor-pointer"
                  />
                  <input
                    type="number"
                    placeholder="Alert"
                    value={newAlertThreshold}
                    onChange={(e) => setNewAlertThreshold(e.target.value)}
                    className="flex-1 min-w-0 px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                  />
                </div>
              </div>
              <input
                type="text"
                placeholder="Formula e.g. ema(close, 12) - ema(close, 26)"
                value={newExpr}
                onChange={(e) => setNewExpr(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-sky-300"
              />
              <div className="text-[10px] text-[#64748b]">
                Vars: open, high, low, close, volume, buyVolume, sellVolume, delta, cvd, hl2, hlc3, ohlc4 · Fn: sma, ema, rsi, stdev, highest, lowest, abs, min, max
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {!exprCheck.valid ? (
                  <span className="text-red-400 text-[11px]">{exprCheck.error}</span>
                ) : (
                  <span className="text-emerald-400 text-[11px]">
                    Valid · Bars: {candles.length} · Latest:{' '}
                    {previewEval?.latestValue !== null && previewEval?.latestValue !== undefined
                      ? previewEval.latestValue
                      : 'Need more bars'}
                  </span>
                )}
                <button
                  type="button"
                  disabled={!exprCheck.valid || !onAddCustomIndicator}
                  onClick={handleAddCustom}
                  className="px-3 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] disabled:opacity-40 text-white flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Custom Indicator</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] text-[#64748b]">Saved Custom Indicators ({customIndicators.length})</div>
              <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded bg-[#0f1622]">
                {customIndicators.map((ci) => {
                  const res = evaluateCustomIndicator(ci.expression, candles);
                  return (
                    <div key={ci.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ci.enabled}
                          onChange={(e) => onUpdateCustomIndicator?.(ci.id, { enabled: e.target.checked })}
                          className="accent-[#3b82f6]"
                        />
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: ci.color }} />
                        <span className="text-[#f8fafc] font-semibold">{ci.name}</span>
                        <span className="text-[#64748b] truncate max-w-[260px]">{ci.expression}</span>
                      </label>
                      <div className="flex items-center gap-3 text-[11px]">
                        <span className="text-sky-300">
                          {res.ok && res.latestValue !== null ? `Latest: ${res.latestValue}` : 'N/A'}
                        </span>
                        <span className="text-[#64748b]">{ci.placement}</span>
                        <button
                          type="button"
                          onClick={() => onDeleteCustomIndicator?.(ci.id)}
                          className="text-[#64748b] hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col md:flex-row">
            {/* Category List */}
            <div className="w-full md:w-64 border-b md:border-b-0 md:border-r border-[#1e293b] overflow-y-auto bg-[#090d14] divide-y divide-[#151e2e]">
              {ORDERED_KEYS.map((key) => {
                const item = indicators[key];
                const isSelected = key === selectedKey;
                return (
                  <div
                    key={key}
                    onClick={() => setSelectedKey(key)}
                    className={`px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer ${
                      isSelected ? 'bg-[#172235] text-[#e6edf5]' : 'text-[#94a3b8] hover:bg-[#111927]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <input
                        type="checkbox"
                        aria-label={`Enable ${item.label}`}
                        checked={item.enabled}
                        onChange={(e) => {
                          e.stopPropagation();
                          onUpdateIndicator(key, { enabled: e.target.checked });
                        }}
                        className="accent-[#3b82f6] cursor-pointer"
                      />
                      <span className="truncate font-medium">{item.label}</span>
                    </div>
                    <span className="font-mono text-[10px] text-[#64748b] shrink-0">
                      {item.placement === 'SUBCHART' ? 'SUB' : 'OVL'}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Inspector */}
            <div className="flex-1 p-4 overflow-y-auto space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#1e293b]">
                <div>
                  <div className="font-display text-sm font-semibold text-[#e6edf5]">{active.label}</div>
                  <div className="font-mono text-[11px] text-[#64748b]">{active.key}</div>
                </div>
                <label className="flex items-center gap-2 font-mono text-xs text-[#e6edf5] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={active.enabled}
                    onChange={(e) => onUpdateIndicator(active.key, { enabled: e.target.checked })}
                    className="accent-[#3b82f6]"
                  />
                  <span>{active.enabled ? 'Enabled on Chart' : 'Disabled'}</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-3">
                  <div className="font-mono text-[11px] text-[#64748b]">Parameters</div>
                  {Object.entries(active.params).map(([paramKey, paramVal]) => (
                    <label key={paramKey} className="flex items-center justify-between gap-3">
                      <span className="text-[#94a3b8] font-mono">{paramKey}</span>
                      {typeof paramVal === 'boolean' ? (
                        <input
                          type="checkbox"
                          checked={paramVal}
                          onChange={(e) => updateParam(paramKey, e.target.checked)}
                          className="accent-[#3b82f6] cursor-pointer"
                        />
                      ) : (
                        <input
                          type="number"
                          step="any"
                          value={paramVal}
                          onChange={(e) => updateParam(paramKey, e.target.value)}
                          className="w-28 px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]"
                        />
                      )}
                    </label>
                  ))}
                </div>

                <div className="space-y-3">
                  <div className="font-mono text-[11px] text-[#64748b]">Visual Style &amp; Subchart</div>

                  <label className="flex items-center justify-between gap-3">
                    <span className="text-[#94a3b8]">Display Option</span>
                    <select
                      value={active.displayStyle}
                      onChange={(e) =>
                        onUpdateIndicator(active.key, {
                          displayStyle: e.target.value as IndicatorConfigItem['displayStyle'],
                        })
                      }
                      className="w-32 px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5]"
                    >
                      <option value="HISTOGRAM">Histogram</option>
                      <option value="LINE">Line</option>
                      <option value="BARS">Bars</option>
                      <option value="CELLS">Cells</option>
                      <option value="ZONES">Zones</option>
                    </select>
                  </label>

                  <label className="flex items-center justify-between gap-3">
                    <span className="text-[#94a3b8]">Placement</span>
                    <select
                      disabled={!active.supportsSubchart}
                      value={active.placement}
                      onChange={(e) =>
                        onUpdateIndicator(active.key, {
                          placement: e.target.value as 'OVERLAY' | 'SUBCHART',
                        })
                      }
                      className="w-32 px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5] disabled:opacity-50"
                    >
                      <option value="OVERLAY">Chart Overlay</option>
                      {active.supportsSubchart && <option value="SUBCHART">Subchart Pane</option>}
                    </select>
                  </label>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[#94a3b8]">Primary / Bearish Color</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={active.primaryColor}
                        onChange={(e) => onUpdateIndicator(active.key, { primaryColor: e.target.value })}
                        className="w-8 h-6 bg-transparent border border-[#1e293b] rounded cursor-pointer"
                      />
                      <input
                        type="color"
                        value={active.secondaryColor}
                        onChange={(e) => onUpdateIndicator(active.key, { secondaryColor: e.target.value })}
                        className="w-8 h-6 bg-transparent border border-[#1e293b] rounded cursor-pointer"
                      />
                    </div>
                  </div>

                  <label className="flex items-center justify-between gap-3">
                    <span className="text-[#94a3b8]">Opacity ({Math.round(active.transparency * 100)}%)</span>
                    <input
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.05}
                      value={active.transparency}
                      onChange={(e) => onUpdateIndicator(active.key, { transparency: Number(e.target.value) })}
                      className="w-32 accent-[#3b82f6] cursor-pointer"
                    />
                  </label>

                  <div className="pt-2 border-t border-[#1e293b] flex items-center justify-between gap-3">
                    <label className="flex items-center gap-2 text-[#94a3b8] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={active.alertEnabled}
                        onChange={(e) => onUpdateIndicator(active.key, { alertEnabled: e.target.checked })}
                        className="accent-[#3b82f6]"
                      />
                      <span>Threshold Alert</span>
                    </label>
                    <input
                      type="number"
                      step="any"
                      disabled={!active.alertEnabled}
                      value={active.alertThreshold}
                      onChange={(e) => onUpdateIndicator(active.key, { alertThreshold: Number(e.target.value) })}
                      className="w-24 px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded font-mono text-xs text-[#e6edf5] disabled:opacity-40"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

