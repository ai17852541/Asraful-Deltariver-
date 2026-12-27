import type {
  FootprintCandle,
  IndicatorSettingsConfig,
  IndicatorSnapshot,
} from '../types/trading.ts';
import { computeHurstExponent, linearRegression, pointZScore } from './mathEngine.ts';

export const DEFAULT_INDICATOR_SETTINGS: IndicatorSettingsConfig = {
  rsiPeriod: 14,
  cciPeriod: 20,
  bbPeriod: 20,
  bbStdDev: 2,
  atrPeriod: 14,
  supertrendPeriod: 10,
  supertrendMultiplier: 3,
  donchianPeriod: 20,
  keltnerPeriod: 20,
  keltnerMultiplier: 2,
  mfiPeriod: 14,
  adxPeriod: 14,
  hurstWindow: 24,
  regressionPeriod: 20,
  visibleMap: Object.fromEntries(Array.from({ length: 20 }, (_, idx) => [idx + 1, true])),
};

function emaSeries(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const k = 2 / (Math.max(1, period) + 1);
  const out: number[] = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    out.push(values[i] * k + out[i - 1] * (1 - k));
  }
  return out;
}

function wilderRsiSeries(closes: number[], period: number): number[] {
  if (closes.length < 2) return [];
  const p = Math.max(2, period);
  const out: number[] = [];
  let avgGain = 0;
  let avgLoss = 0;

  const initEnd = Math.min(p, closes.length - 1);
  for (let i = 1; i <= initEnd; i += 1) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff;
    else avgLoss += Math.abs(diff);
  }
  avgGain /= initEnd;
  avgLoss /= initEnd;

  const calcRsi = (g: number, l: number) => (l === 0 ? 100 : 100 - 100 / (1 + g / l));
  out.push(calcRsi(avgGain, avgLoss));

  for (let i = initEnd + 1; i < closes.length; i += 1) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (p - 1) + gain) / p;
    avgLoss = (avgLoss * (p - 1) + loss) / p;
    out.push(calcRsi(avgGain, avgLoss));
  }
  return out;
}

function trueRanges(candles: FootprintCandle[]): number[] {
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const cur = candles[i];
    const prev = candles[i - 1];
    trs.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)));
  }
  return trs;
}

function wilderAtr(candles: FootprintCandle[], period: number): number {
  if (candles.length === 0) return 0;
  if (candles.length === 1) return candles[0].high - candles[0].low;
  const trs = trueRanges(candles);
  const p = Math.min(Math.max(1, period), trs.length);
  let atrVal = trs.slice(0, p).reduce((s, v) => s + v, 0) / p;
  for (let i = p; i < trs.length; i += 1) {
    atrVal = (atrVal * (p - 1) + trs[i]) / p;
  }
  return atrVal;
}

function computeAdxDi(candles: FootprintCandle[], period: number): { adx: number; plusDi: number; minusDi: number } {
  if (candles.length < 3) return { adx: 0, plusDi: 0, minusDi: 0 };
  const p = Math.min(Math.max(2, period), candles.length - 1);

  const plusDm: number[] = [];
  const minusDm: number[] = [];
  const trs = trueRanges(candles);

  for (let i = 1; i < candles.length; i += 1) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDm.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDm.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }

  let smoothTr = trs.slice(0, p).reduce((s, v) => s + v, 0);
  let smoothPlus = plusDm.slice(0, p).reduce((s, v) => s + v, 0);
  let smoothMinus = minusDm.slice(0, p).reduce((s, v) => s + v, 0);

  const dxList: number[] = [];
  const recordDx = () => {
    const pDi = smoothTr > 0 ? (smoothPlus / smoothTr) * 100 : 0;
    const mDi = smoothTr > 0 ? (smoothMinus / smoothTr) * 100 : 0;
    const denom = pDi + mDi;
    dxList.push(denom > 0 ? (Math.abs(pDi - mDi) / denom) * 100 : 0);
    return { pDi, mDi };
  };

  let lastDi = recordDx();
  for (let i = p; i < trs.length; i += 1) {
    smoothTr = smoothTr - smoothTr / p + trs[i];
    smoothPlus = smoothPlus - smoothPlus / p + plusDm[i];
    smoothMinus = smoothMinus - smoothMinus / p + minusDm[i];
    lastDi = recordDx();
  }

  const adx = dxList.length > 0 ? dxList.slice(-p).reduce((s, v) => s + v, 0) / Math.min(p, dxList.length) : 0;
  return {
    adx: Number(adx.toFixed(1)),
    plusDi: Number(lastDi.pDi.toFixed(1)),
    minusDi: Number(lastDi.mDi.toFixed(1)),
  };
}

function computeSupertrend(
  candles: FootprintCandle[],
  period: number,
  multiplier: number
): { trend: 'BULLISH' | 'BEARISH'; level: number } {
  if (candles.length < 2) {
    const c = candles[0];
    return { trend: 'BULLISH', level: c ? c.low : 0 };
  }
  const atrVal = wilderAtr(candles, period);
  let upperBand = 0;
  let lowerBand = 0;
  let trend: 'BULLISH' | 'BEARISH' = 'BULLISH';

  for (let i = 0; i < candles.length; i += 1) {
    const c = candles[i];
    const hl2 = (c.high + c.low) / 2;
    const basicUpper = hl2 + multiplier * atrVal;
    const basicLower = hl2 - multiplier * atrVal;

    if (i === 0) {
      upperBand = basicUpper;
      lowerBand = basicLower;
      continue;
    }

    const prevClose = candles[i - 1].close;
    upperBand = basicUpper < upperBand || prevClose > upperBand ? basicUpper : upperBand;
    lowerBand = basicLower > lowerBand || prevClose < lowerBand ? basicLower : lowerBand;

    if (trend === 'BULLISH' && c.close < lowerBand) {
      trend = 'BEARISH';
    } else if (trend === 'BEARISH' && c.close > upperBand) {
      trend = 'BULLISH';
    }
  }

  return {
    trend,
    level: Number((trend === 'BULLISH' ? lowerBand : upperBand).toFixed(2)),
  };
}

export function computeTwentyIndicators(
  candles: FootprintCandle[],
  config: IndicatorSettingsConfig = DEFAULT_INDICATOR_SETTINGS
): IndicatorSnapshot[] {
  const isVisible = (id: number) => config.visibleMap[id] !== false;

  if (candles.length === 0) {
    const names: Array<[number, string, IndicatorSnapshot['category']]> = [
      [1, 'EMA 9/21/50/200', 'Trend'],
      [2, `Supertrend (${config.supertrendPeriod}, ${config.supertrendMultiplier})`, 'Trend'],
      [3, `RSI (${config.rsiPeriod})`, 'Momentum'],
      [4, 'MACD (12/26/9)', 'Momentum'],
      [5, `ADX + DI (${config.adxPeriod})`, 'Trend'],
      [6, 'Stochastic RSI (14)', 'Momentum'],
      [7, `CCI (${config.cciPeriod})`, 'Momentum'],
      [8, `Bollinger Bands (${config.bbPeriod}/${config.bbStdDev})`, 'Volatility'],
      [9, `ATR (${config.atrPeriod})`, 'Volatility'],
      [10, `Keltner Channel (${config.keltnerPeriod}/${config.keltnerMultiplier})`, 'Volatility'],
      [11, `Donchian Channel (${config.donchianPeriod})`, 'Trend'],
      [12, 'Session VWAP (UTC)', 'Volume'],
      [13, 'On-Balance Volume (OBV)', 'Volume'],
      [14, `MFI (${config.mfiPeriod})`, 'Volume'],
      [15, 'Cumulative Volume Delta (CVD)', 'Volume'],
      [16, 'Volume Z-Score', 'Quant'],
      [17, 'Kaufman Efficiency Ratio', 'Quant'],
      [18, 'Hurst Exponent', 'Quant'],
      [19, `Linear Regression (${config.regressionPeriod})`, 'Quant'],
      [20, 'Delta Momentum', 'Quant'],
    ];
    return names.map(([id, name, category]) => ({
      id,
      name,
      category,
      value: '--',
      bias: 'N/A',
      visible: isVisible(id),
    }));
  }

  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const deltas = candles.map((c) => c.delta);
  const last = candles[candles.length - 1];
  const lastClose = last.close;

  // 1. EMA 9/21/50/200
  const ema9 = emaSeries(closes, 9).at(-1) ?? lastClose;
  const ema21 = emaSeries(closes, 21).at(-1) ?? lastClose;
  const ema50 = emaSeries(closes, 50).at(-1) ?? lastClose;
  const ema200 = emaSeries(closes, 200).at(-1) ?? lastClose;
  const emaBias: IndicatorSnapshot['bias'] =
    lastClose < ema9 && ema9 < ema21 ? 'BEARISH' : lastClose > ema9 && ema9 > ema21 ? 'BULLISH' : 'NEUTRAL';

  // 2. Supertrend
  const st = computeSupertrend(candles, config.supertrendPeriod, config.supertrendMultiplier);

  // 3. RSI 14
  const rsiSeq = wilderRsiSeries(closes, config.rsiPeriod);
  const rsiVal = rsiSeq.length > 0 ? rsiSeq[rsiSeq.length - 1] : null;

  // 4. MACD 12/26/9
  const ema12 = emaSeries(closes, 12);
  const ema26 = emaSeries(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const macdSignal = emaSeries(macdLine, 9);
  const macdVal = macdLine[macdLine.length - 1];
  const macdSigVal = macdSignal[macdSignal.length - 1];
  const macdHist = macdVal - macdSigVal;

  // 5. ADX + DI 14
  const adxData = computeAdxDi(candles, config.adxPeriod);
  const adxBias: IndicatorSnapshot['bias'] =
    adxData.adx >= 20 ? (adxData.minusDi > adxData.plusDi ? 'BEARISH' : 'BULLISH') : 'NEUTRAL';

  // 6. Stochastic RSI
  const stochRsiWindow = rsiSeq.slice(-Math.min(14, rsiSeq.length));
  const minRsi = stochRsiWindow.length > 0 ? Math.min(...stochRsiWindow) : 0;
  const maxRsi = stochRsiWindow.length > 0 ? Math.max(...stochRsiWindow) : 100;
  const stochRsiK =
    rsiVal !== null && maxRsi !== minRsi ? ((rsiVal - minRsi) / (maxRsi - minRsi)) * 100 : 50;

  // 7. CCI 20
  const cciSlice = candles.slice(-Math.min(config.cciPeriod, candles.length));
  const typicals = cciSlice.map((c) => (c.high + c.low + c.close) / 3);
  const tpMean = typicals.reduce((a, b) => a + b, 0) / typicals.length;
  const meanDev = typicals.reduce((a, b) => a + Math.abs(b - tpMean), 0) / typicals.length;
  const cciVal = meanDev > 0 ? (typicals[typicals.length - 1] - tpMean) / (0.015 * meanDev) : 0;

  // 8. Bollinger Bands 20/2
  const bbSlice = closes.slice(-Math.min(config.bbPeriod, closes.length));
  const bbMid = bbSlice.reduce((a, b) => a + b, 0) / bbSlice.length;
  const bbVar = bbSlice.reduce((a, b) => a + (b - bbMid) ** 2, 0) / bbSlice.length;
  const bbStd = Math.sqrt(bbVar);
  const bbUpper = bbMid + config.bbStdDev * bbStd;
  const bbLower = bbMid - config.bbStdDev * bbStd;
  const bbPctB = bbUpper !== bbLower ? ((lastClose - bbLower) / (bbUpper - bbLower)) * 100 : 50;

  // 9. ATR 14
  const atrVal = wilderAtr(candles, config.atrPeriod);

  // 10. Keltner Channel
  const keltMid = emaSeries(closes, config.keltnerPeriod).at(-1) ?? lastClose;
  const keltUpper = keltMid + config.keltnerMultiplier * atrVal;
  const keltLower = keltMid - config.keltnerMultiplier * atrVal;

  // 11. Donchian Channel
  const donSlice = candles.slice(-Math.min(config.donchianPeriod, candles.length));
  const donHigh = Math.max(...donSlice.map((c) => c.high));
  const donLow = Math.min(...donSlice.map((c) => c.low));
  const donMid = (donHigh + donLow) / 2;

  // 12. Session VWAP (UTC 00:00 reset)
  const latestDay = new Date(last.openTimeMs).toISOString().slice(0, 10);
  let pvSum = 0;
  let volSum = 0;
  for (const c of candles) {
    if (new Date(c.openTimeMs).toISOString().slice(0, 10) !== latestDay) continue;
    const typical = (c.high + c.low + c.close) / 3;
    pvSum += typical * c.volume;
    volSum += c.volume;
  }
  const sessionVwap = volSum > 0 ? pvSum / volSum : lastClose;

  // 13. OBV
  let obv = 0;
  for (let i = 1; i < candles.length; i += 1) {
    if (candles[i].close > candles[i - 1].close) obv += candles[i].volume;
    else if (candles[i].close < candles[i - 1].close) obv -= candles[i].volume;
  }

  // 14. MFI 14
  const mfiSlice = candles.slice(-Math.min(config.mfiPeriod + 1, candles.length));
  let posFlow = 0;
  let negFlow = 0;
  for (let i = 1; i < mfiSlice.length; i += 1) {
    const tpCur = (mfiSlice[i].high + mfiSlice[i].low + mfiSlice[i].close) / 3;
    const tpPrev = (mfiSlice[i - 1].high + mfiSlice[i - 1].low + mfiSlice[i - 1].close) / 3;
    const mf = tpCur * mfiSlice[i].volume;
    if (tpCur >= tpPrev) posFlow += mf;
    else negFlow += mf;
  }
  const mfi = negFlow > 0 ? 100 - 100 / (1 + posFlow / negFlow) : posFlow > 0 ? 100 : 50;

  // 15. CVD
  const cumCvd = deltas.reduce((s, d) => s + d, 0);

  // 16. Volume Z-Score
  const volZ = pointZScore(last.volume, volumes);

  // 17. Kaufman Efficiency Ratio (ER)
  const erPeriod = Math.min(10, closes.length - 1);
  let kaufmanEr = 0;
  if (erPeriod >= 1) {
    const direction = Math.abs(lastClose - closes[closes.length - 1 - erPeriod]);
    let volatility = 0;
    for (let i = closes.length - erPeriod; i < closes.length; i += 1) {
      volatility += Math.abs(closes[i] - closes[i - 1]);
    }
    kaufmanEr = volatility > 0 ? direction / volatility : 0;
  }

  // 18. Hurst Exponent
  const hurstData = computeHurstExponent(closes.slice(-Math.min(config.hurstWindow, closes.length)));

  // 19. Linear Regression
  const reg = linearRegression(closes.slice(-Math.min(config.regressionPeriod, closes.length)));

  // 20. Delta Momentum
  const baseWindow = deltas.slice(-Math.min(10, deltas.length));
  const fastWindow = deltas.slice(-Math.min(3, deltas.length));
  const baseMean = baseWindow.reduce((s, v) => s + v, 0) / baseWindow.length;
  const fastMean = fastWindow.reduce((s, v) => s + v, 0) / fastWindow.length;
  const deltaMom = fastMean - baseMean;

  const priceBias = (ref: number): IndicatorSnapshot['bias'] =>
    lastClose < ref ? 'BEARISH' : lastClose > ref ? 'BULLISH' : 'NEUTRAL';

  return [
    { id: 1, name: 'EMA 9/21/50/200', category: 'Trend', value: `${ema9.toFixed(1)} / ${ema21.toFixed(1)} / ${ema50.toFixed(1)} / ${ema200.toFixed(1)}`, bias: emaBias, visible: isVisible(1) },
    { id: 2, name: `Supertrend (${config.supertrendPeriod}, ${config.supertrendMultiplier})`, category: 'Trend', value: `${st.trend} @ ${st.level}`, bias: st.trend, visible: isVisible(2) },
    { id: 3, name: `RSI (${config.rsiPeriod})`, category: 'Momentum', value: rsiVal !== null ? rsiVal.toFixed(1) : '--', bias: rsiVal === null ? 'N/A' : rsiVal < 45 ? 'BEARISH' : rsiVal > 55 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(3) },
    { id: 4, name: 'MACD (12/26/9)', category: 'Momentum', value: `${macdVal.toFixed(2)} (H ${macdHist.toFixed(2)})`, bias: macdHist < 0 ? 'BEARISH' : macdHist > 0 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(4) },
    { id: 5, name: `ADX + DI (${config.adxPeriod})`, category: 'Trend', value: `ADX ${adxData.adx} · +${adxData.plusDi}/-${adxData.minusDi}`, bias: adxBias, visible: isVisible(5) },
    { id: 6, name: 'Stochastic RSI (14)', category: 'Momentum', value: `${stochRsiK.toFixed(1)}%`, bias: stochRsiK < 30 ? 'BEARISH' : stochRsiK > 70 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(6) },
    { id: 7, name: `CCI (${config.cciPeriod})`, category: 'Momentum', value: cciVal.toFixed(1), bias: cciVal < -50 ? 'BEARISH' : cciVal > 50 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(7) },
    { id: 8, name: `Bollinger Bands (${config.bbPeriod}/${config.bbStdDev})`, category: 'Volatility', value: `${bbLower.toFixed(1)}–${bbUpper.toFixed(1)} (%B ${bbPctB.toFixed(0)}%)`, bias: lastClose < bbMid ? 'BEARISH' : 'BULLISH', visible: isVisible(8) },
    { id: 9, name: `ATR (${config.atrPeriod})`, category: 'Volatility', value: atrVal.toFixed(2), bias: 'NEUTRAL', visible: isVisible(9) },
    { id: 10, name: `Keltner Channel (${config.keltnerPeriod}/${config.keltnerMultiplier})`, category: 'Volatility', value: `${keltLower.toFixed(1)}–${keltUpper.toFixed(1)}`, bias: priceBias(keltMid), visible: isVisible(10) },
    { id: 11, name: `Donchian Channel (${config.donchianPeriod})`, category: 'Trend', value: `${donLow.toFixed(1)}–${donHigh.toFixed(1)}`, bias: priceBias(donMid), visible: isVisible(11) },
    { id: 12, name: 'Session VWAP (UTC)', category: 'Volume', value: sessionVwap.toFixed(2), bias: priceBias(sessionVwap), visible: isVisible(12) },
    { id: 13, name: 'On-Balance Volume (OBV)', category: 'Volume', value: obv.toFixed(1), bias: obv < 0 ? 'BEARISH' : obv > 0 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(13) },
    { id: 14, name: `MFI (${config.mfiPeriod})`, category: 'Volume', value: mfi.toFixed(1), bias: mfi < 45 ? 'BEARISH' : mfi > 55 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(14) },
    { id: 15, name: 'Cumulative Volume Delta (CVD)', category: 'Volume', value: cumCvd.toFixed(2), bias: cumCvd < 0 ? 'BEARISH' : cumCvd > 0 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(15) },
    { id: 16, name: 'Volume Z-Score', category: 'Quant', value: `${volZ >= 0 ? '+' : ''}${volZ.toFixed(2)}σ`, bias: volZ > 1.5 ? (last.delta < 0 ? 'BEARISH' : 'BULLISH') : 'NEUTRAL', visible: isVisible(16) },
    { id: 17, name: 'Kaufman Efficiency Ratio', category: 'Quant', value: kaufmanEr.toFixed(3), bias: kaufmanEr >= 0.45 ? (lastClose < closes[Math.max(0, closes.length - 1 - erPeriod)] ? 'BEARISH' : 'BULLISH') : 'NEUTRAL', visible: isVisible(17) },
    { id: 18, name: 'Hurst Exponent', category: 'Quant', value: `${hurstData.hurst.toFixed(3)} (${hurstData.regime})`, bias: 'NEUTRAL', visible: isVisible(18) },
    { id: 19, name: `Linear Regression (${config.regressionPeriod})`, category: 'Quant', value: `Slope ${reg.slope.toFixed(2)} · R² ${reg.rSquared.toFixed(2)}`, bias: reg.slope < 0 ? 'BEARISH' : reg.slope > 0 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(19) },
    { id: 20, name: 'Delta Momentum', category: 'Quant', value: `${deltaMom >= 0 ? '+' : ''}${deltaMom.toFixed(2)}`, bias: deltaMom < 0 ? 'BEARISH' : deltaMom > 0 ? 'BULLISH' : 'NEUTRAL', visible: isVisible(20) },
  ];
}
