import type { FootprintCandle, LargeTradeEvent } from '../types/trading.ts';
import {
  evaluateCustomIndicator,
  type CustomIndicatorDefinition,
} from './customIndicatorEngine.ts';

export type AlertMetricType =
  | 'CANDLE_VOLUME'
  | 'ABS_DELTA'
  | 'DELTA_RATIO_PCT'
  | 'BUY_VOLUME'
  | 'SELL_VOLUME'
  | 'IMBALANCE_COUNT'
  | 'BIG_TRADE_USD'
  | 'CLOSE_PRICE'
  | 'CUSTOM_INDICATOR';

export type AlertOperator = 'GT' | 'LT' | 'GTE' | 'LTE' | 'CROSS_ABOVE' | 'CROSS_BELOW';

export interface VolumeFilterRule {
  enabled: boolean;
  minTotalVolume: number;
  minAbsDelta: number;
  minImbalanceRatio: number;
  highlightColor: string;
}

export interface CustomAlertRule {
  id: string;
  name: string;
  metric: AlertMetricType;
  operator: AlertOperator;
  threshold: number;
  enabled: boolean;
  soundEnabled: boolean;
  telegramEnabled: boolean;
  customIndicatorId?: string;
}

export interface TriggeredAlertEvent {
  id: string;
  ruleId: string;
  ruleName: string;
  symbol: string;
  metric: AlertMetricType;
  observedValue: number;
  threshold: number;
  operator: AlertOperator;
  timestampMs: number;
  message: string;
}

export function compareMetric(
  op: AlertOperator,
  current: number,
  threshold: number,
  previous: number | null
): boolean {
  switch (op) {
    case 'GT': return current > threshold;
    case 'LT': return current < threshold;
    case 'GTE': return current >= threshold;
    case 'LTE': return current <= threshold;
    case 'CROSS_ABOVE': return previous !== null && previous <= threshold && current > threshold;
    case 'CROSS_BELOW': return previous !== null && previous >= threshold && current < threshold;
  }
}

export function countCandleImbalances(candle: FootprintCandle | undefined): number {
  if (!candle) return 0;
  let count = 0;
  for (const c of candle.clusters) {
    if (c.buyImbalance || c.sellImbalance) count += 1;
  }
  return count;
}

export function filterCandleMatchesVolumeRule(
  candle: FootprintCandle,
  rule: VolumeFilterRule
): boolean {
  if (!rule.enabled) return true;
  if (candle.volume < rule.minTotalVolume) return false;
  if (Math.abs(candle.delta) < rule.minAbsDelta) return false;
  if (rule.minImbalanceRatio > 1) {
    const buy = Math.max(0.0001, candle.buyVolume);
    const sell = Math.max(0.0001, candle.sellVolume);
    const ratio = Math.max(buy / sell, sell / buy);
    if (ratio < rule.minImbalanceRatio) return false;
  }
  return true;
}

export function evaluateAlertRules(params: {
  symbol: string;
  candles: FootprintCandle[];
  largeTrades: LargeTradeEvent[];
  rules: CustomAlertRule[];
  customIndicators: CustomIndicatorDefinition[];
  nowMs?: number;
}): TriggeredAlertEvent[] {
  const { symbol, candles, largeTrades, rules, customIndicators } = params;
  const nowMs = params.nowMs ?? Date.now();
  if (candles.length === 0) return [];

  const cur = candles[candles.length - 1];
  const prev = candles.length >= 2 ? candles[candles.length - 2] : null;
  const maxBigTradeUsd = largeTrades.reduce((m, t) => Math.max(m, t.notionalUsd), 0);

  const triggered: TriggeredAlertEvent[] = [];

  for (const rule of rules) {
    if (!rule.enabled) continue;
    let observed: number | null = null;
    let previous: number | null = null;

    switch (rule.metric) {
      case 'CANDLE_VOLUME':
        observed = cur.volume;
        previous = prev ? prev.volume : null;
        break;
      case 'ABS_DELTA':
        observed = Math.abs(cur.delta);
        previous = prev ? Math.abs(prev.delta) : null;
        break;
      case 'DELTA_RATIO_PCT':
        observed = cur.volume > 0 ? (cur.delta / cur.volume) * 100 : 0;
        previous = prev && prev.volume > 0 ? (prev.delta / prev.volume) * 100 : null;
        break;
      case 'BUY_VOLUME':
        observed = cur.buyVolume;
        previous = prev ? prev.buyVolume : null;
        break;
      case 'SELL_VOLUME':
        observed = cur.sellVolume;
        previous = prev ? prev.sellVolume : null;
        break;
      case 'IMBALANCE_COUNT':
        observed = countCandleImbalances(cur);
        previous = prev ? countCandleImbalances(prev) : null;
        break;
      case 'BIG_TRADE_USD':
        observed = maxBigTradeUsd;
        previous = null;
        break;
      case 'CLOSE_PRICE':
        observed = cur.close;
        previous = prev ? prev.close : null;
        break;
      case 'CUSTOM_INDICATOR': {
        const def = customIndicators.find((i) => i.id === rule.customIndicatorId);
        if (!def) continue;
        const evalRes = evaluateCustomIndicator(def.expression, candles);
        if (!evalRes.ok || evalRes.values.length === 0) continue;
        observed = evalRes.values[evalRes.values.length - 1];
        previous = evalRes.values.length >= 2 ? evalRes.values[evalRes.values.length - 2] : null;
        break;
      }
    }

    if (observed === null || !Number.isFinite(observed)) continue;
    if (compareMetric(rule.operator, observed, rule.threshold, previous)) {
      triggered.push({
        id: `ALRT-${rule.id}-${cur.openTimeMs}`,
        ruleId: rule.id,
        ruleName: rule.name,
        symbol,
        metric: rule.metric,
        observedValue: Number(observed.toFixed(4)),
        threshold: rule.threshold,
        operator: rule.operator,
        timestampMs: nowMs,
        message: `${symbol} · ${rule.name}: ${rule.metric} = ${observed.toFixed(2)} ${rule.operator} ${rule.threshold}`,
      });
    }
  }

  return triggered;
}

export const DEFAULT_VOLUME_FILTER_RULE: VolumeFilterRule = {
  enabled: false,
  minTotalVolume: 0,
  minAbsDelta: 0,
  minImbalanceRatio: 1,
  highlightColor: '#38bdf8',
};

export const DEFAULT_CUSTOM_ALERT_RULES: CustomAlertRule[] = [
  {
    id: 'ALR-NEG-DELTA',
    name: 'Heavy Sell Delta Spike',
    metric: 'DELTA_RATIO_PCT',
    operator: 'LTE',
    threshold: -30,
    enabled: true,
    soundEnabled: false,
    telegramEnabled: false,
  },
  {
    id: 'ALR-BIG-TRADE',
    name: 'Whale Tape Print >= $250k',
    metric: 'BIG_TRADE_USD',
    operator: 'GTE',
    threshold: 250_000,
    enabled: true,
    soundEnabled: false,
    telegramEnabled: false,
  },
];
