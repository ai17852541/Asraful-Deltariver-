import type {
  AgentScoreCard,
  ExchangeCode,
  FeedStatus,
  FootprintCandle,
  LiquiditySweepEvent,
  OrderBookSnapshot,
  ScannerExchangeCode,
  ShortSignalCandidate,
  StrategyVersionSpec,
  Timeframe,
} from '../types/trading.ts';

import { validateShortSignalPolicy } from './orderFlowMath.ts';
import { DEFAULT_STRATEGY_VERSIONS, evaluateShortEvidence } from './shortSignalEngine.ts';

export function roundPrice(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1000) return Number(value.toFixed(2));
  if (value >= 10) return Number(value.toFixed(4));
  if (value >= 1) return Number(value.toFixed(5));
  if (value >= 0.01) return Number(value.toFixed(6));
  return Number(value.toFixed(8));
}

export interface FiveAgentsEvaluationInput {
  exchange: ExchangeCode;
  sourceExchange?: ScannerExchangeCode;
  symbol: string;
  timeframe: Timeframe;
  feedStatus: FeedStatus;
  candles15m: FootprintCandle[];
  candles1h?: FootprintCandle[];
  orderBook: OrderBookSnapshot | null;
  liquiditySweeps?: LiquiditySweepEvent[];
  lastEventTimeMs?: number | null;
  nowMs?: number;
  allowHistoricalOrDemo?: boolean;
  recentSignals?: ShortSignalCandidate[];
  strategy?: StrategyVersionSpec;
  feeBpsPerSide?: number;
  slippageBpsPerSide?: number;
}

export function evaluateFiveAgents(input: FiveAgentsEvaluationInput): ShortSignalCandidate {
  const nowMs = input.nowMs ?? Date.now();
  const strategy = input.strategy ?? DEFAULT_STRATEGY_VERSIONS[0];
  const timeframe: '15m' | '1h' = input.timeframe === '1h' ? '1h' : '15m';
  const candles = input.candles15m;
  const feeBps = input.feeBpsPerSide ?? 4;
  const slipBps = input.slippageBpsPerSide ?? 2;

  const evResult = evaluateShortEvidence({
    candles15m: candles,
    candles1h: input.candles1h,
    orderBook: input.orderBook,
    liquiditySweeps: input.liquiditySweeps,
    strategy,
  });

  const lastCandle = candles[candles.length - 1];
  const lastPrice = lastCandle?.close ?? 0;

  // --- AGENT 1: MARKET SCANNER ---
  const dataAgeMs = input.lastEventTimeMs ? Math.max(0, nowMs - input.lastEventTimeMs) : Infinity;
  const maxAllowedAgeMs = input.feedStatus === 'REST_POLLING' ? 20 * 60_000 : 20_000;
  const nonLiveStatus =
    input.feedStatus === 'DISCONNECTED' ||
    input.feedStatus === 'STALE' ||
    input.feedStatus === 'DATA_UNAVAILABLE' ||
    input.feedStatus === 'NOT_CONFIGURED';
  const verifiedFlowBars = candles.filter((c) => c.buySellVolumeAvailable !== false);
  const tradeSideUnavailable =
    candles.length > 0 &&
    (verifiedFlowBars.length === 0 || lastCandle?.buySellVolumeAvailable === false);
  const isStaleLive =
    !input.allowHistoricalOrDemo &&
    (nonLiveStatus ||
      (input.lastEventTimeMs !== null && input.lastEventTimeMs !== undefined && dataAgeMs > maxAllowedAgeMs));
  const dataFreshnessOk = candles.length >= 6 && !isStaleLive && !tradeSideUnavailable;
  const recentQuoteVol = candles.slice(-4).reduce((s, c) => s + c.volume * c.close, 0);
  const atrValue = evResult.math.atrRiskModel.atrValue;
  const atrPct = lastPrice > 0 ? (atrValue / lastPrice) * 100 : 0;
  const liquidityPass = recentQuoteVol >= 50_000 && candles.length >= 6;
  const scannerScore = !dataFreshnessOk
    ? 0
    : Math.min(
        100,
        Math.round(
          (liquidityPass ? 45 : 15) +
            (atrPct >= 0.05 ? 25 : 10) +
            (evResult.deltaAnalytics.sessionCvd < 0 ? 30 : 12)
        )
      );
  const scannerVerdict: AgentScoreCard['verdict'] =
    !dataFreshnessOk || !liquidityPass ? 'REJECT' : scannerScore >= 65 ? 'PASS' : 'CAUTION';

  const scannerAgent: AgentScoreCard = {
    agentKey: 'market_scanner',
    agentName: 'Market Scanner',
    score: scannerScore,
    verdict: scannerVerdict,
    rationale: !dataFreshnessOk
      ? tradeSideUnavailable
        ? `DATA UNAVAILABLE: Exchange ${input.exchange} candle stream lacks verified executed buy/sell trade-side volume.`
        : `Rejected: stale or unavailable market stream (${input.feedStatus}, ${candles.length} candles).`
      : `Scanned ${input.exchange} ${input.symbol}: Vol $${Math.round(recentQuoteVol).toLocaleString('en-US')}, ATR ${atrPct.toFixed(2)}%, CVD ${evResult.deltaAnalytics.sessionCvd < 0 ? 'negative' : 'positive'}.`,
    metrics: {
      freshnessOk: dataFreshnessOk,
      recentQuoteVolumeUsd: Math.round(recentQuoteVol),
      atrPct: Number(atrPct.toFixed(3)),
      candleCount: candles.length,
    },
  };

  // --- AGENT 2: TECHNICAL ANALYST ---
  const triggeredCount = evResult.evidences.filter((e) => e.triggered).length;
  const techScore = candles.length < 6 ? 0 : Math.round(evResult.compositeScore);
  const techVerdict: AgentScoreCard['verdict'] =
    candles.length < 6 || techScore < 55
      ? 'REJECT'
      : evResult.contradictionCount > 0 || techScore < 75
        ? 'CAUTION'
        : 'PASS';

  const techAgent: AgentScoreCard = {
    agentKey: 'technical_analyst',
    agentName: 'Technical Analyst',
    score: techScore,
    verdict: techVerdict,
    rationale: `15m+1H alignment: ${triggeredCount}/14 SHORT evidences triggered, structure ${evResult.structure.bias}, stacked sell zones ${evResult.imbalanceSummary.stackedZones.filter((z) => z.direction === 'SELL_STACK').length}.`,
    metrics: {
      triggeredEvidences: triggeredCount,
      structureBias: evResult.structure.bias,
      bearishDivergence: evResult.deltaAnalytics.divergences.some((d) => d.type === 'BEARISH_DIVERGENCE'),
      contradictions: evResult.contradictionCount,
    },
  };

  // --- AGENT 3: QUANT ANALYST ---
  const quantReady = evResult.math.status === 'READY';
  const calProbPct = Number((evResult.math.calibratedBearishProbability * 100).toFixed(1));
  const quantScore = !quantReady
    ? 0
    : Math.min(
        100,
        Math.max(
          0,
          Math.round(
            calProbPct * 0.85 +
              (evResult.math.expectedValueR > 0 ? 25 : 5) +
              (evResult.math.regime === 'TRENDING' ? 12 : 6)
          )
        )
      );
  const quantVerdict: AgentScoreCard['verdict'] =
    !quantReady || evResult.math.expectedValueR <= 0
      ? 'REJECT'
      : quantScore >= 65
        ? 'PASS'
        : 'CAUTION';

  const quantAgent: AgentScoreCard = {
    agentKey: 'quant_analyst',
    agentName: 'Quant Analyst',
    score: quantScore,
    verdict: quantVerdict,
    rationale: quantReady
      ? `Calibrated Prob ${calProbPct}% (Effective ${evResult.math.effectiveIndependentFactors}/4 factors), Hurst ${evResult.math.hurstExponent.toFixed(3)} (${evResult.math.regime}), EV ${evResult.math.expectedValueR}R.`
      : 'Insufficient historical depth (<5 bars) for Bayesian/Hurst validation.',
    metrics: {
      calibratedProbPct: calProbPct,
      expectedValueR: evResult.math.expectedValueR,
      hurst: evResult.math.hurstExponent,
      regressionSlope: evResult.math.regressionSlope,
    },
  };

  // --- AGENT 4: RISK MANAGER ---
  const safeAtr = atrValue > 0 ? atrValue : lastPrice * 0.004;
  const entryPrice = roundPrice(lastPrice);
  const entryZone = {
    low: roundPrice(entryPrice * 0.999),
    high: roundPrice(entryPrice * 1.0015),
  };
  const swingBuffer =
    evResult.structure.lastSwingHigh && evResult.structure.lastSwingHigh > entryPrice
      ? Math.min(entryPrice + safeAtr * 2.2, evResult.structure.lastSwingHigh * 1.001)
      : entryPrice + safeAtr * 1.5;
  const stopLoss = roundPrice(Math.max(entryPrice * 1.0025, swingBuffer));
  const riskDist = Math.max(entryPrice * 1e-6, stopLoss - entryPrice);

  const takeProfit1 = roundPrice(Math.max(entryPrice * 1e-6, entryPrice - riskDist * strategy.minRiskReward));
  const takeProfit2 = roundPrice(Math.max(entryPrice * 1e-6, entryPrice - riskDist * (strategy.minRiskReward + 1.0)));
  const takeProfit3 = roundPrice(Math.max(entryPrice * 1e-6, entryPrice - riskDist * (strategy.minRiskReward + 2.2)));

  const roundTripCostPct = ((feeBps * 2 + slipBps * 2) / 10_000);
  const netReward1 = Math.max(0, (entryPrice - takeProfit1) - entryPrice * roundTripCostPct);
  const netRisk = riskDist + entryPrice * roundTripCostPct;
  const netRr = netRisk > 0 ? Number((netReward1 / netRisk).toFixed(2)) : 0;

  const spreadBps = input.orderBook?.spreadBps ?? 1.5;
  const liquidityRiskOk = spreadBps <= 25;
  const leverageCap = Math.min(15, strategy.maxLeverage, evResult.math.atrRiskModel.suggestedLeverageCap);

  const policyCheck = validateShortSignalPolicy({
    direction: 'SHORT',
    timeframe,
    compositeScore: Math.round(evResult.compositeScore),
    entryPrice,
    stopLoss,
    takeProfit1,
    recommendedLeverage: leverageCap,
    autoExecution: false,
  });

  const riskReasons: string[] = [];
  if (!liquidityRiskOk) riskReasons.push(`Order book spread ${spreadBps} bps exceeds 25 bps liquidity limit.`);
  if (netRr < 1.8) riskReasons.push(`Net RR after fees/slippage (${netRr}) is too compressed.`);
  if (entryPrice <= 0 || stopLoss <= entryPrice) riskReasons.push('Invalid price / stop-loss geometry.');

  const riskScore =
    candles.length < 6 || riskReasons.length > 0
      ? 35
      : Math.min(100, Math.round(65 + Math.min(25, netRr * 8) + (leverageCap <= 12 ? 10 : 5)));
  const riskVerdict: AgentScoreCard['verdict'] =
    candles.length < 6 || riskReasons.length > 0 || !liquidityRiskOk || leverageCap > 15
      ? 'REJECT'
      : policyCheck.riskRewardRatio >= strategy.minRiskReward
        ? 'PASS'
        : 'REJECT';

  const riskAgent: AgentScoreCard = {
    agentKey: 'risk_manager',
    agentName: 'Risk Manager',
    score: riskScore,
    verdict: riskVerdict,
    rationale:
      riskReasons.length > 0
        ? `Rejected: ${riskReasons[0]}`
        : `ATR SL ${stopLoss}, TP1 ${takeProfit1} / TP2 ${takeProfit2} / TP3 ${takeProfit3}, Gross RR 1:${policyCheck.riskRewardRatio} (Net 1:${netRr}), Max Leverage ${leverageCap}x.`,
    metrics: {
      grossRR: policyCheck.riskRewardRatio,
      netRR: netRr,
      leverageCap,
      spreadBps,
      roundTripCostBps: feeBps * 2 + slipBps * 2,
    },
  };

  // --- AGENT 5: SIGNAL VALIDATOR ---
  const closedCandleConfirmed = Boolean(
    lastCandle && (input.allowHistoricalOrDemo || lastCandle.closeTimeMs <= nowMs)
  );
  const targetEx = input.sourceExchange ?? input.exchange;
  const duplicateFound = (input.recentSignals ?? []).some(
    (prev) =>
      prev.status === 'VALIDATED' &&
      (prev.sourceExchange ?? prev.exchange) === targetEx &&
      prev.symbol === input.symbol &&
      prev.timeframe === timeframe &&
      Math.abs(nowMs - prev.createdAtMs) < 15 * 60 * 1000
  );

  const rejectionReasons: string[] = [
    ...policyCheck.reasons,
    ...riskReasons,
    ...evResult.contradictions,
  ];
  if (tradeSideUnavailable) {
    rejectionReasons.push('DATA UNAVAILABLE: Verified executed buy/sell trade-side volume is unavailable.');
  }
  if (!dataFreshnessOk && !tradeSideUnavailable) {
    rejectionReasons.push('Market data freshness guard failed.');
  }
  if (!closedCandleConfirmed) rejectionReasons.push('Latest candle is not yet closed/confirmed.');
  if (duplicateFound) rejectionReasons.push('Duplicate SHORT signal already active within cooldown window.');
  if (evResult.compositeScore < strategy.minScore) {
    rejectionReasons.push(
      `Correlation-adjusted score ${evResult.compositeScore} is below ${strategy.minScore}/100 threshold.`
    );
  }
  if (scannerVerdict === 'REJECT') rejectionReasons.push('Market Scanner rejected setup.');
  if (quantVerdict === 'REJECT') rejectionReasons.push('Quant Analyst rejected statistical EV.');
  if (riskVerdict === 'REJECT') rejectionReasons.push('Risk Manager rejected trade risk parameters.');

  const allApproved = rejectionReasons.length === 0;
  const validatorScore = Math.round(
    (scannerScore + techScore + quantScore + riskScore) / 4
  );

  const validatorAgent: AgentScoreCard = {
    agentKey: 'signal_validator',
    agentName: 'Signal Validator',
    score: validatorScore,
    verdict: allApproved ? 'PASS' : 'REJECT',
    rationale: allApproved
      ? `Validated ${strategy.version} SHORT signal: ${evResult.compositeScore}/100, 0 contradictions, no duplicate, RR 1:${policyCheck.riskRewardRatio}, Signal-Only.`
      : `Rejected (${rejectionReasons.length} guards): ${rejectionReasons[0]}`,
    metrics: {
      closedCandleConfirmed,
      duplicateFound,
      contradictionCount: evResult.contradictionCount,
      approved: allApproved,
    },
  };

  const ema15 = evResult.indicators15m.find((i) => i.name.startsWith('EMA'));
  const st15 = evResult.indicators15m.find((i) => i.name.startsWith('Supertrend'));
  const rsi15 = evResult.indicators15m.find((i) => i.name.startsWith('RSI'));
  const macd15 = evResult.indicators15m.find((i) => i.name.startsWith('MACD'));
  const adx15 = evResult.indicators15m.find((i) => i.name.startsWith('ADX'));
  const ema1h = evResult.indicators1h.find((i) => i.name.startsWith('EMA'));
  const st1h = evResult.indicators1h.find((i) => i.name.startsWith('Supertrend'));

  const macdMatch = macd15?.value.match(/H\s+(-?[\d.]+)/);
  const adxMatch = adx15?.value.match(/ADX\s+([\d.]+)\s+·\s+\+([\d.]+)\/-([\d.]+)/);
  const rsiNum = rsi15 && rsi15.value !== '--' ? Number(rsi15.value) : null;

  const exPrefixMap: Record<ScannerExchangeCode, string> = {
    BINANCE_FUTURES: 'BN',
    BYBIT_PERP: 'BY',
    OKX_SWAP: 'OX',
    BITGET_FUTURES: 'BG',
    GATEIO_FUTURES: 'GT',
    BINGX_SWAP: 'BX',
  };
  const exPrefix = exPrefixMap[targetEx] ?? (input.exchange === 'BINANCE_FUTURES' ? 'BN' : 'BY');

  return {
    id: `SIG-${exPrefix}-${input.symbol}-${timeframe.toUpperCase()}-${lastCandle?.openTimeMs ?? nowMs}`,
    symbol: input.symbol,
    exchange: input.exchange,
    sourceExchange: input.sourceExchange,
    timeframe,
    htfConfirmation: '1h',
    direction: 'SHORT',
    strategyVersion: strategy.version,
    compositeScore: Math.round(evResult.compositeScore),
    calibratedConfidencePct: calProbPct,
    entryPrice,
    entryZone,
    stopLoss,
    takeProfit1,
    takeProfit2,
    takeProfit3,
    riskRewardRatio: policyCheck.riskRewardRatio,
    recommendedLeverage: leverageCap,
    status: allApproved ? 'VALIDATED' : 'REJECTED',
    autoExecution: false,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + (timeframe === '1h' ? 4 : 2) * 60 * 60 * 1000,
    agents: [scannerAgent, techAgent, quantAgent, riskAgent, validatorAgent],
    rejectionReasons,
    evidences: evResult.evidences,
    invalidationConditions: [
      `15m close strictly above Stop Loss (${stopLoss}) invalidates SHORT thesis.`,
      `Session CVD flipping positive with stacked BUY imbalance breaks bearish thesis.`,
      `Signal expires automatically at ${new Date(nowMs + (timeframe === '1h' ? 4 : 2) * 60 * 60 * 1000).toISOString()}.`,
    ],
    analysis15m: {
      trendBias: ema15?.bias ?? 'N/A',
      rsi: rsiNum !== null && Number.isFinite(rsiNum) ? rsiNum : null,
      macdHist: macdMatch ? Number(macdMatch[1]) : 0,
      supertrend: st15?.bias ?? 'N/A',
      adx: adxMatch ? Number(adxMatch[1]) : 0,
      minusDi: adxMatch ? Number(adxMatch[3]) : 0,
      plusDi: adxMatch ? Number(adxMatch[2]) : 0,
      deltaZScore: evResult.deltaAnalytics.deltaZScore,
    },
    analysis1h: {
      trendBias: ema1h?.bias ?? 'N/A',
      emaBearishAligned: ema1h?.bias === 'BEARISH',
      supertrend: st1h?.bias ?? 'N/A',
      pocPrice: evResult.profile1h.pocPrice,
      vahPrice: evResult.profile1h.vahPrice,
      valPrice: evResult.profile1h.valPrice,
      cvdSlope: evResult.math.regressionSlope,
    },
    footprintEvidence: {
      sellImbalanceCount: evResult.imbalanceSummary.horizontalSellCount + evResult.imbalanceSummary.diagonalSellCount,
      stackedSellZones: evResult.imbalanceSummary.stackedZones.filter((z) => z.direction === 'SELL_STACK').length,
      absorptionCount: evResult.absorptionZones.filter((z) => z.absorbedSide === 'BUY_ABSORBED_AT_ASK').length,
    },
    cvdEvidence: {
      sessionCvd: evResult.deltaAnalytics.sessionCvd,
      bearishDivergence: evResult.deltaAnalytics.divergences.some((d) => d.type === 'BEARISH_DIVERGENCE'),
      deltaZScore: evResult.deltaAnalytics.deltaZScore,
      deltaMomentum: evResult.deltaAnalytics.deltaMomentum,
    },
    liquidityEvidence: {
      orderBookImbalance: input.orderBook?.orderBookImbalance ?? 0,
      upsideSweepDetected: (input.liquiditySweeps ?? []).some((s) => s.direction === 'UPSIDE_SWEEP'),
      askWallsCount: (input.orderBook?.largeRestingOrders ?? []).filter((w) => w.side === 'ASK_WALL').length,
      spreadBps,
    },
    dataFreshnessOk,
    closedCandleConfirmed,
  };
}
