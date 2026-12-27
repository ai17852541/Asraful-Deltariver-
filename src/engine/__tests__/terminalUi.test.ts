import { describe, expect, it } from 'vitest';
import { buildDemoBacktestSeries, buildDemoStructuralCandles } from '../demoFixtures.ts';
import {
  DEFAULT_TERMINAL_INDICATORS,
  computeBollingerSeries,
  computeOscillatorSeries,
  computeSessionVwapSeries,
  detectImpulseFvgZones,
  detectZigZagPivots,
  detectZonerPriceZones,
  formatClusterCellForMode,
} from '../terminalOverlays.ts';
import {
  addDrawingWithHistory,
  applyLinkedSelectionToPanes,
  createDefaultWorkspaceSnapshot,
  redoDrawingHistory,
  undoDrawingHistory,
} from '../../hooks/useTerminalWorkspace.ts';
import type { ClusterDisplayMode, IndicatorCategoryKey } from '../../types/terminal.ts';

describe('DeltaRiver Terminal UI Engines & Workspace State', () => {
  it('formats all 6 footprint cluster display modes accurately', () => {
    const modes: ClusterDisplayMode[] = [
      'TOTAL_VOLUME',
      'BUY_SELL_VOLUME',
      'DELTA',
      'TOTAL_VOL_BALANCE',
      'VOL_DELTA_OVERLAY',
      'TOTAL_VOL_PLUS_DELTA',
    ];

    const results = Object.fromEntries(
      modes.map((m) => [m, formatClusterCellForMode(40, 120, 200, 100, m, 2)])
    );

    expect(results.TOTAL_VOLUME.singleText).toBe('160');
    expect(results.BUY_SELL_VOLUME.leftText).toBe('40');
    expect(results.BUY_SELL_VOLUME.rightText).toBe('120');
    expect(results.DELTA.singleText).toBe('+80');
    expect(results.TOTAL_VOL_BALANCE.leftText).toBe('160');
    expect(results.TOTAL_VOL_BALANCE.rightText).toBe('75/25%');
    expect(results.VOL_DELTA_OVERLAY.leftText).toBe('160');
    expect(results.VOL_DELTA_OVERLAY.rightText).toBe('+80');
    expect(results.TOTAL_VOL_PLUS_DELTA.singleText).toBe('160 | +80');
  });

  it('defines all 17 required DeltaRiver indicator categories with defaults', () => {
    const expectedKeys: IndicatorCategoryKey[] = [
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

    expect(Object.keys(DEFAULT_TERMINAL_INDICATORS)).toHaveLength(17);
    for (const key of expectedKeys) {
      const cfg = DEFAULT_TERMINAL_INDICATORS[key];
      expect(cfg).toBeDefined();
      expect(cfg.key).toBe(key);
      expect(cfg.transparency).toBeGreaterThan(0);
      expect(cfg.transparency).toBeLessThanOrEqual(1);
    }
  });

  it('computes VWAP, Bollinger Bands, Oscillators, ZigZag, Impulse FVG, and Zoner zones', () => {
    const candles = buildDemoBacktestSeries('BTCUSDT', 36);
    const vwap = computeSessionVwapSeries(candles);
    const bb = computeBollingerSeries(candles, 20, 2);
    const osc = computeOscillatorSeries(candles);
    const zigzag = detectZigZagPivots(candles, 0.1);
    const fvg = detectImpulseFvgZones(candles, 0.01);
    const zoner = detectZonerPriceZones(buildDemoStructuralCandles('BTCUSDT'));

    expect(vwap).toHaveLength(candles.length);
    expect(bb).toHaveLength(candles.length);
    expect(bb[25]?.upper).toBeGreaterThan(bb[25]?.lower ?? 0);
    expect(osc.rsi[25]).not.toBeNull();
    expect(osc.macd).toHaveLength(candles.length);
    expect(osc.cci[25]).not.toBeNull();
    expect(osc.stoch[25]?.k).toBeGreaterThanOrEqual(0);
    expect(zigzag.length).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(fvg)).toBe(true);
    expect(Array.isArray(zoner)).toBe(true);
  });

  it('synchronizes linked panes while preserving unlinked panes and workspace presets', () => {
    const snap = createDefaultWorkspaceSnapshot();
    expect(snap.tabs.length).toBeGreaterThanOrEqual(3);
    expect(snap.panes).toHaveLength(4);

    // pane-1, pane-2, pane-3 are linked; pane-4 is unlinked
    const updated = applyLinkedSelectionToPanes(
      snap.panes,
      'pane-1',
      { symbol: 'ETHUSDT', timeframe: '5m' },
      true
    );

    expect(updated[0].symbol).toBe('ETHUSDT');
    expect(updated[0].timeframe).toBe('5m');
    expect(updated[1].symbol).toBe('ETHUSDT');
    expect(updated[1].timeframe).toBe('5m');
    expect(updated[2].symbol).toBe('ETHUSDT');
    expect(updated[2].timeframe).toBe('5m');
    // Unlinked pane-4 stays untouched
    expect(updated[3].symbol).toBe('BTCUSDT');
    expect(updated[3].timeframe).toBe('1h');

    // JSON persistence round-trip preserves layout, tabs, and indicator settings
    const serialized = JSON.stringify(snap);
    const restored = JSON.parse(serialized) as typeof snap;
    expect(restored.layoutMode).toBe('1x1');
    expect(restored.indicators.CUMULATIVE_DELTA.key).toBe('CUMULATIVE_DELTA');
  });

  it('supports drawing tools Undo / Redo history stack accurately', () => {
    let state = { drawings: [], past: [], future: [] } as Parameters<typeof addDrawingWithHistory>[0];

    state = addDrawingWithHistory(state, {
      id: 'd1',
      paneId: 'pane-1',
      symbol: 'BTCUSDT',
      type: 'HLINE',
      t1Ms: 1000,
      p1: 96500,
      t2Ms: 1000,
      p2: 96500,
      color: '#f59e0b',
      createdAtMs: 1000,
    });
    state = addDrawingWithHistory(state, {
      id: 'd2',
      paneId: 'pane-1',
      symbol: 'BTCUSDT',
      type: 'FIBONACCI',
      t1Ms: 1000,
      p1: 96800,
      t2Ms: 2000,
      p2: 96000,
      color: '#f59e0b',
      createdAtMs: 2000,
    });

    expect(state.drawings).toHaveLength(2);
    state = undoDrawingHistory(state);
    expect(state.drawings).toHaveLength(1);
    expect(state.drawings[0].id).toBe('d1');

    state = redoDrawingHistory(state);
    expect(state.drawings).toHaveLength(2);
    expect(state.drawings[1].id).toBe('d2');
  });
});
