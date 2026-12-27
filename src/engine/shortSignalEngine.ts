import type {
  AbsorptionZone,
  DeltaAnalyticsSummary,
  FootprintCandle,
  IndicatorSnapshot,
  LiquiditySweepEvent,
  MathematicsDashboardSummary,
  OrderBookSnapshot,
  ShortEvidenceItem,
  StrategyVersionSpec,
  VolumeImbalanceSummary,
  VolumeProfileSummary,
} from '../types/trading.ts';
import { computeTwentyIndicators, DEFAULT_INDICATOR_SETTINGS } from './indicators.ts';
import { computeMathematicsDashboard } from './mathEngine.ts';
import {
  aggregateCandlesByFactor,
  analyzeFootprintImbalances,
  calculateVolumeProfile,
  computeDeltaAnalytics,
  detectAbsorptionZones,
  detectMarketStructure,
} from './orderFlowMath.ts';

export const DEFAULT_STRATEGY_VERSIONS: StrategyVersionSpec[] = [
  {
    version: 'SHORT-15M1H-V1',
    name: 'DeltaRiver Balanced Short V1',
    description: '14-factor correlation-adjusted SHORT confluence across 15m + 1H with >=80/100 score, <=15x leverage, and >=1:2.0 RR.',
    minScore: 80,
    minRiskReward: 2.0,
    maxLeverage: 15,
    correlationGroupDiscount: 0.65,
    createdAtMs: Date.UTC(2026, 11, 26, 0, 0, 0),
  },
  {
    version: 'SHORT-15M1H-V2',
    name: 'Institutional Absorption Short V2',
    description: 'Stricter correlation discount (0.55x) requiring >=82/100 score, <=12x leverage, and >=1:2.2 RR.',
    minScore: 82,
    minRiskReward: 2.2,
    maxLeverage: 12,
    correlationGroupDiscount: 0.55,
    createdAtMs: Date.UTC(2026, 11, 26, 0, 0, 0),
  },
];

export interface ShortEngineEvaluationInput {
  candles15m: FootprintCandle[];
  candles1h?: FootprintCandle[];
  orderBook: OrderBookSnapshot | null;
  liquiditySweeps?: LiquiditySweepEvent[];
  strategy?: StrategyVersionSpec;
}

export interface ShortEvidenceEvaluationResult {
  strategy: StrategyVersionSpec;
  compositeScore: number;
  evidences: ShortEvidenceItem[];
  indicators15m: IndicatorSnapshot[];
  indicators1h: IndicatorSnapshot[];
  profile1h: VolumeProfileSummary;
  imbalanceSummary: VolumeImbalanceSummary;
  deltaAnalytics: DeltaAnalyticsSummary;
  absorptionZones: AbsorptionZone[];
  structure: ReturnType<typeof detectMarketStructure>;
  math: MathematicsDashboardSummary;
  contradictionCount: number;
  contradictions: string[];
}

function findInd(list: IndicatorSnapshot[], prefix: string): IndicatorSnapshot | undefined {
  return list.find((item) => item.name.startsWith(prefix));
}

function parseRsi(ind: IndicatorSnapshot | undefined): number | null {
  if (!ind || ind.value === '--') return null;
  const n = Number(ind.value);
  return Number.isFinite(n) ? n : null;
}

function parseAdx(ind: IndicatorSnapshot | undefined): { adx: number; plusDi: number; minusDi: number } {
  if (!ind) return { adx: 0, plusDi: 0, minusDi: 0 };
  const match = ind.value.match(/ADX\s+([\d.]+)\s+·\s+\+([\d.]+)\/-([\d.]+)/);
  if (!match) return { adx: 0, plusDi: 0, minusDi: 0 };
  return { adx: Number(match[1]), plusDi: Number(match[2]), minusDi: Number(match[3]) };
}

function parseMacdHist(ind: IndicatorSnapshot | undefined): number {
  if (!ind) return 0;
  const match = ind.value.match(/H\s+(-?[\d.]+)/);
  return match ? Number(match[1]) : 0;
}

export function evaluateShortEvidence(input: ShortEngineEvaluationInput): ShortEvidenceEvaluationResult {
  const strategy = input.strategy ?? DEFAULT_STRATEGY_VERSIONS[0];
  const candles15m = input.candles15m;
  const candles1h =
    input.candles1h && input.candles1h.length >= 4
      ? input.candles1h
      : aggregateCandlesByFactor(candles15m, 4);

  const indicators15m = computeTwentyIndicators(candles15m, DEFAULT_INDICATOR_SETTINGS);
  const indicators1h = computeTwentyIndicators(candles1h, DEFAULT_INDICATOR_SETTINGS);
  const verifiedOrderFlow15m = candles15m.filter((c) => c.buySellVolumeAvailable !== false);
  const orderFlowSeries15m = verifiedOrderFlow15m.length > 0 ? verifiedOrderFlow15m : candles15m;
  const imbalanceSummary = analyzeFootprintImbalances(orderFlowSeries15m, 2.5, 3, 2);
  const deltaAnalytics = computeDeltaAnalytics(orderFlowSeries15m, 10, 1.4);
  const absorptionZones = detectAbsorptionZones(orderFlowSeries15m, 1.4);
  const profile1h = calculateVolumeProfile(candles1h.length > 0 ? candles1h : candles15m, 0.7, { mode: 'SESSION' });
  const structure = detectMarketStructure(candles15m, 2);
  const math = computeMathematicsDashboard(candles15m);

  const lastCandle = candles15m[candles15m.length - 1];
  const closePrice = lastCandle?.close ?? 0;

  const ema15 = findInd(indicators15m, 'EMA');
  const ema1h = findInd(indicators1h, 'EMA');
  const st15 = findInd(indicators15m, 'Supertrend');
  const st1h = findInd(indicators1h, 'Supertrend');
  const rsi15 = findInd(indicators15m, 'RSI');
  const macd15 = findInd(indicators15m, 'MACD');
  const adx15 = findInd(indicators15m, 'ADX');
  const volZ15 = findInd(indicators15m, 'Volume Z-Score');

  const rsiVal = parseRsi(rsi15);
  const macdHist = parseMacdHist(macd15);
  const adxParsed = parseAdx(adx15);

  const hasBearishDivergence = deltaAnalytics.divergences.some((d) => d.type === 'BEARISH_DIVERGENCE');
  const hasBullishDivergence = deltaAnalytics.divergences.some((d) => d.type === 'BULLISH_DIVERGENCE');
  const stackedSellZones = imbalanceSummary.stackedZones.filter((z) => z.direction === 'SELL_STACK').length;
  const stackedBuyZones = imbalanceSummary.stackedZones.filter((z) => z.direction === 'BUY_STACK').length;

  const askAbsorptionCount = absorptionZones.filter((z) => z.absorbedSide === 'BUY_ABSORBED_AT_ASK').length;
  const recentSweeps = input.liquiditySweeps ?? [];
  const hasUpsideTrapOrSweep = recentSweeps.some((s) => s.direction === 'UPSIDE_SWEEP' || s.direction === 'DOWNSIDE_SWEEP');

  const ob = input.orderBook;
  const obImbalance = ob ? ob.orderBookImbalance : 0;
  const askWalls = ob ? (ob.largeRestingOrders ?? []).filter((w) => w.side === 'ASK_WALL').length : 0;

  // 14 SHORT Signal Evidence Rules with correlation groups
  const rawDefs: Array<{
    id: number;
    key: string;
    label: string;
    correlationGroup: string;
    rawWeight: number;
    triggered: boolean;
    detail: string;
  }> = [
    {
      id: 1,
      key: 'ema_bearish_alignment',
      label: 'EMA bearish alignment',
      correlationGroup: 'TREND',
      rawWeight: 10,
      triggered: ema15?.bias === 'BEARISH' || ema1h?.bias === 'BEARISH',
      detail: `15m ${ema15?.bias ?? 'N/A'} · 1H ${ema1h?.bias ?? 'N/A'}`,
    },
    {
      id: 2,
      key: 'supertrend_bearish',
      label: 'Supertrend bearish',
      correlationGroup: 'TREND',
      rawWeight: 9,
      triggered: st15?.bias === 'BEARISH' && st1h?.bias !== 'BULLISH',
      detail: `15m ${st15?.value ?? '--'} · 1H ${st1h?.bias ?? 'N/A'}`,
    },
    {
      id: 3,
      key: 'adx_minus_di',
      label: 'ADX & -DI confirmation',
      correlationGroup: 'TREND',
      rawWeight: 8,
      triggered: adx15?.bias === 'BEARISH' || (adxParsed.minusDi > adxParsed.plusDi && adxParsed.adx >= 15),
      detail: `ADX ${adxParsed.adx} · +${adxParsed.plusDi}/-${adxParsed.minusDi}`,
    },
    {
      id: 4,
      key: 'rsi_macd_momentum',
      label: 'RSI & MACD bearish momentum',
      correlationGroup: 'MOMENTUM',
      rawWeight: 9,
      triggered: (rsiVal !== null && rsiVal < 50) && (macdHist <= 0 || macd15?.bias === 'BEARISH'),
      detail: `RSI ${rsiVal !== null ? rsiVal.toFixed(1) : '--'} · MACD H ${macdHist.toFixed(2)}`,
    },
    {
      id: 5,
      key: 'bearish_cvd',
      label: 'Bearish CVD slope',
      correlationGroup: 'DELTA',
      rawWeight: 10,
      triggered: deltaAnalytics.sessionCvd < 0 || deltaAnalytics.deltaMomentum < 0 || deltaAnalytics.aggressionBias === 'AGGRESSIVE_SELLERS',
      detail: `Session CVD ${deltaAnalytics.sessionCvd.toFixed(1)} · Mom ${deltaAnalytics.deltaMomentum.toFixed(1)}`,
    },
    {
      id: 6,
      key: 'delta_divergence',
      label: 'Bearish delta divergence',
      correlationGroup: 'DELTA',
      rawWeight: 9,
      triggered: hasBearishDivergence,
      detail: hasBearishDivergence ? 'Price higher high vs lower CVD confirmed' : 'No bearish CVD divergence',
    },
    {
      id: 7,
      key: 'footprint_sell_imbalance',
      label: 'Footprint sell imbalance',
      correlationGroup: 'FOOTPRINT',
      rawWeight: 9,
      triggered:
        imbalanceSummary.horizontalSellCount + imbalanceSummary.diagonalSellCount >
        imbalanceSummary.horizontalBuyCount + imbalanceSummary.diagonalBuyCount,
      detail: `Sell ${imbalanceSummary.horizontalSellCount + imbalanceSummary.diagonalSellCount} vs Buy ${imbalanceSummary.horizontalBuyCount + imbalanceSummary.diagonalBuyCount}`,
    },
    {
      id: 8,
      key: 'stacked_sell_imbalance',
      label: 'Stacked sell imbalance',
      correlationGroup: 'FOOTPRINT',
      rawWeight: 9,
      triggered: stackedSellZones > 0,
      detail: `${stackedSellZones} stacked sell zones`,
    },
    {
      id: 9,
      key: 'liquidity_sweep',
      label: 'Liquidity sweep confirmation',
      correlationGroup: 'LIQUIDITY',
      rawWeight: 7,
      triggered: hasUpsideTrapOrSweep,
      detail: hasUpsideTrapOrSweep ? `${recentSweeps.length} recent L2 sweeps` : 'No L2 sweep detected',
    },
    {
      id: 10,
      key: 'absorption_analysis',
      label: 'Passive ask absorption analysis',
      correlationGroup: 'LIQUIDITY',
      rawWeight: 8,
      triggered: askAbsorptionCount > 0 || askWalls > 0,
      detail: `${askAbsorptionCount} ask absorption · ${askWalls} resting ask walls`,
    },
    {
      id: 11,
      key: 'volume_profile_resistance',
      label: 'Volume Profile resistance (POC/VAH)',
      correlationGroup: 'PROFILE_STRUCT',
      rawWeight: 8,
      triggered: profile1h.pocPrice > 0 && closePrice <= profile1h.vahPrice && closePrice <= profile1h.pocPrice * 1.003,
      detail: `Close ${closePrice} vs POC ${profile1h.pocPrice} / VAH ${profile1h.vahPrice}`,
    },
    {
      id: 12,
      key: 'orderbook_imbalance',
      label: 'Order Book ask imbalance',
      correlationGroup: 'LIQUIDITY',
      rawWeight: 8,
      triggered: obImbalance < -0.02,
      detail: ob ? `OBI ${obImbalance.toFixed(3)}` : 'Order book unavailable',
    },
    {
      id: 13,
      key: 'bearish_market_structure',
      label: 'Bearish market structure (BOS / CHoCH)',
      correlationGroup: 'PROFILE_STRUCT',
      rawWeight: 10,
      triggered: structure.bias === 'BEARISH' || structure.events.some((e) => e.bias === 'BEARISH'),
      detail: `Structure bias: ${structure.bias} (${structure.events.length} breaks)`,
    },
    {
      id: 14,
      key: 'volatility_regime_confirmation',
      label: 'Volatility & Hurst regime confirmation',
      correlationGroup: 'REGIME',
      rawWeight: 7,
      triggered: math.regime === 'TRENDING' || volZ15?.bias === 'BEARISH' || math.regressionSlope < 0,
      detail: `Hurst ${math.hurstExponent.toFixed(3)} (${math.regime}) · Slope ${math.regressionSlope.toFixed(2)}`,
    },
  ];

  // Correlation-adjusted discount per group to prevent duplicate evidence inflation
  const groupTriggerCount = new Map<string, number>();
  let achievedWeighted = 0;
  let maxPossibleWeighted = 0;

  const groupAllCount = new Map<string, number>();
  for (const def of rawDefs) {
    const kAll = groupAllCount.get(def.correlationGroup) ?? 0;
    const discountAll = Math.pow(strategy.correlationGroupDiscount, kAll);
    maxPossibleWeighted += def.rawWeight * discountAll;
    groupAllCount.set(def.correlationGroup, kAll + 1);
  }

  const evidences: ShortEvidenceItem[] = rawDefs.map((def) => {
    const k = groupTriggerCount.get(def.correlationGroup) ?? 0;
    const discount = def.triggered ? Math.pow(strategy.correlationGroupDiscount, k) : 1;
    if (def.triggered) {
      groupTriggerCount.set(def.correlationGroup, k + 1);
    }
    const adjustedWeight = Number((def.rawWeight * discount).toFixed(2));
    const contrib = def.triggered && maxPossibleWeighted > 0
      ? Number(((adjustedWeight / maxPossibleWeighted) * 100).toFixed(2))
      : 0;
    if (def.triggered) {
      achievedWeighted += adjustedWeight;
    }
    return {
      id: def.id,
      key: def.key,
      label: def.label,
      correlationGroup: def.correlationGroup,
      triggered: def.triggered,
      rawWeight: def.rawWeight,
      correlationAdjustedWeight: adjustedWeight,
      scoreContribution: contrib,
      detail: def.detail,
    };
  });

  const compositeScore = maxPossibleWeighted > 0
    ? Number(Math.min(100, (achievedWeighted / maxPossibleWeighted) * 100).toFixed(1))
    : 0;

  const contradictions: string[] = [];
  if (stackedBuyZones > stackedSellZones && stackedBuyZones > 0) {
    contradictions.push(`Bullish stacked buy imbalance zones (${stackedBuyZones}) oppose SHORT.`);
  }
  if (hasBullishDivergence && !hasBearishDivergence) {
    contradictions.push('Bullish CVD divergence active without bearish divergence.');
  }
  if (structure.bias === 'BULLISH' && ema15?.bias === 'BULLISH' && ema1h?.bias === 'BULLISH') {
    contradictions.push('Both 15m and 1H market structure & EMA alignment are bullish.');
  }

  return {
    strategy,
    compositeScore,
    evidences,
    indicators15m,
    indicators1h,
    profile1h,
    imbalanceSummary,
    deltaAnalytics,
    absorptionZones,
    structure,
    math,
    contradictionCount: contradictions.length,
    contradictions,
  };
}
