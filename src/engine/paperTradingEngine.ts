import type {
  ExchangeCode,
  PaperAccountState,
  PaperTradeRecord,
  ShortSignalCandidate,
} from '../types/trading.ts';

export const DEFAULT_PAPER_BALANCE_USD = 10_000;

export function recalculatePaperAccount(
  account: PaperAccountState,
  trades: PaperTradeRecord[],
  nowMs = Date.now()
): PaperAccountState {
  let realizedPnlUsd = 0;
  let unrealizedPnlUsd = 0;
  let totalFeesUsd = 0;
  let totalSlippageUsd = 0;
  let totalFundingUsd = 0;

  for (const t of trades) {
    totalFeesUsd += t.feesUsd;
    totalSlippageUsd += t.slippageUsd;
    totalFundingUsd += t.fundingUsd ?? 0;
    realizedPnlUsd += t.realizedPnlUsd;
    if (t.status !== 'CLOSED') {
      unrealizedPnlUsd += t.unrealizedPnlUsd;
    }
  }

  const cashBalanceUsd = account.initialBalanceUsd + realizedPnlUsd - totalFeesUsd - totalFundingUsd;
  const equityUsd = cashBalanceUsd + unrealizedPnlUsd;

  return {
    ...account,
    cashBalanceUsd: Number(cashBalanceUsd.toFixed(2)),
    realizedPnlUsd: Number(realizedPnlUsd.toFixed(2)),
    unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
    equityUsd: Number(equityUsd.toFixed(2)),
    totalFeesUsd: Number(totalFeesUsd.toFixed(2)),
    totalSlippageUsd: Number(totalSlippageUsd.toFixed(2)),
    updatedAtMs: nowMs,
  };
}

export function openPaperTrade(
  account: PaperAccountState,
  existingTrades: PaperTradeRecord[],
  signal: ShortSignalCandidate,
  options?: {
    sizeUsd?: number;
    riskPct?: number;
    feeBpsPerSide?: number;
    slippageBpsPerSide?: number;
    nowMs?: number;
  }
): { trade: PaperTradeRecord; account: PaperAccountState } {
  if (signal.status !== 'VALIDATED') {
    throw new Error(`Cannot open paper trade for ${signal.status} signal. Only VALIDATED SHORT signals are eligible.`);
  }
  if (signal.direction !== 'SHORT') {
    throw new Error('Paper trading engine enforces SHORT-only policy.');
  }

  const dupSignal = existingTrades.find((t) => t.signalId === signal.id);
  if (dupSignal) {
    throw new Error(`Duplicate paper trade blocked: signal ${signal.id} already executed.`);
  }

  const openForPair = existingTrades.find(
    (t) => t.status === 'OPEN' && t.exchange === signal.exchange && t.symbol === signal.symbol
  );
  if (openForPair) {
    throw new Error(`Duplicate open paper trade blocked for ${signal.exchange} ${signal.symbol}.`);
  }

  const nowMs = options?.nowMs ?? Date.now();
  const feeBps = options?.feeBpsPerSide ?? 4;
  const slipBps = options?.slippageBpsPerSide ?? 2;
  const leverage = Math.min(15, Math.max(1, signal.recommendedLeverage));

  const stopDistPct = Math.max(0.002, (signal.stopLoss - signal.entryPrice) / Math.max(1e-8, signal.entryPrice));
  const riskPctClamped =
    options?.riskPct !== undefined && Number.isFinite(options.riskPct)
      ? Math.max(0.1, Math.min(5, options.riskPct))
      : 1.5;
  const defaultNotional = Math.min(
    account.equityUsd * leverage,
    (account.equityUsd * (riskPctClamped / 100)) / stopDistPct
  );
  const sizeUsd = Number(
    Math.min(account.equityUsd * leverage, Math.max(50, options?.sizeUsd ?? defaultNotional)).toFixed(2)
  );

  // Adverse slippage on SHORT entry (sold slightly lower)
  const fillEntry = Number((signal.entryPrice * (1 - slipBps / 10_000)).toFixed(4));
  const entryFeeUsd = Number(((sizeUsd * feeBps) / 10_000).toFixed(2));
  const entrySlippageUsd = Number(((sizeUsd * slipBps) / 10_000).toFixed(2));

  const trade: PaperTradeRecord = {
    id: `PTR-${signal.symbol}-${nowMs}`,
    signalId: signal.id,
    strategyVersion: signal.strategyVersion ?? 'SHORT-15M1H-V1',
    symbol: signal.symbol,
    exchange: signal.exchange,
    direction: 'SHORT',
    status: 'OPEN',
    entryTimeMs: nowMs,
    exitTimeMs: null,
    entryPrice: fillEntry,
    markPrice: fillEntry,
    exitPrice: null,
    stopLoss: signal.stopLoss,
    takeProfit1: signal.takeProfit1,
    takeProfit2: signal.takeProfit2,
    takeProfit3: signal.takeProfit3 ?? signal.takeProfit2,
    sizeUsd,
    leverage,
    feesUsd: entryFeeUsd,
    slippageUsd: entrySlippageUsd,
    fundingUsd: 0,
    unrealizedPnlUsd: 0,
    realizedPnlUsd: 0,
    predictedProbPct: signal.calibratedConfidencePct ?? signal.compositeScore,
    actualOutcome: 'PENDING',
    exitReason: null,
  };

  const nextAccount = recalculatePaperAccount(account, [trade, ...existingTrades], nowMs);
  return { trade, account: nextAccount };
}

export function closePaperTradeManual(
  account: PaperAccountState,
  existingTrades: PaperTradeRecord[],
  tradeId: string,
  exitMarketPrice: number,
  feeBps = 4,
  slippageBps = 2,
  nowMs = Date.now(),
  exitReason = 'MANUAL_CLOSE'
): { closedTrade: PaperTradeRecord; account: PaperAccountState } {
  const target = existingTrades.find((t) => t.id === tradeId);
  if (!target) {
    throw new Error(`Paper trade ${tradeId} not found.`);
  }
  if (target.status === 'CLOSED') {
    throw new Error(`Paper trade ${tradeId} is already closed.`);
  }
  if (!Number.isFinite(exitMarketPrice) || exitMarketPrice <= 0) {
    throw new Error('Valid positive exit market price is required.');
  }

  // Adverse slippage on SHORT exit (buying back slightly higher)
  const fillExit = Number((exitMarketPrice * (1 + slippageBps / 10_000)).toFixed(4));
  const exitFeeUsd = Number(((target.sizeUsd * feeBps) / 10_000).toFixed(2));
  const exitSlippageUsd = Number(((target.sizeUsd * slippageBps) / 10_000).toFixed(2));
  const holdingMs = Math.max(0, nowMs - target.entryTimeMs);
  const legFundingUsd = Number(
    (target.sizeUsd * (1 / 10_000) * (holdingMs / (8 * 3_600_000))).toFixed(4)
  );
  const totalFundingUsd = Number(((target.fundingUsd ?? 0) + legFundingUsd).toFixed(4));
  const realizedPnlUsd = Number(
    (((target.entryPrice - fillExit) / target.entryPrice) * target.sizeUsd).toFixed(2)
  );
  const netCompare = realizedPnlUsd - target.feesUsd - exitFeeUsd - totalFundingUsd;
  const actualOutcome: PaperTradeRecord['actualOutcome'] =
    netCompare > 0.01 ? 'WIN' : netCompare < -0.01 ? 'LOSS' : 'BREAKEVEN';

  const closedTrade: PaperTradeRecord = {
    ...target,
    status: 'CLOSED',
    exitTimeMs: nowMs,
    markPrice: exitMarketPrice,
    exitPrice: fillExit,
    feesUsd: Number((target.feesUsd + exitFeeUsd).toFixed(2)),
    slippageUsd: Number((target.slippageUsd + exitSlippageUsd).toFixed(2)),
    fundingUsd: totalFundingUsd,
    unrealizedPnlUsd: 0,
    realizedPnlUsd: Number((target.realizedPnlUsd + realizedPnlUsd).toFixed(2)),
    actualOutcome,
    exitReason,
  };

  const updatedList = existingTrades.map((t) => (t.id === tradeId ? closedTrade : t));
  const nextAccount = recalculatePaperAccount(account, updatedList, nowMs);
  return { closedTrade, account: nextAccount };
}

export function markAndSettlePaperTrades(
  account: PaperAccountState,
  trades: PaperTradeRecord[],
  marketPriceByKey: Record<string, number>,
  candleHighLowByKey?: Record<string, { high: number; low: number }>,
  feeBps = 4,
  slippageBps = 2,
  nowMs = Date.now()
): { updatedTrades: PaperTradeRecord[]; changedTrades: PaperTradeRecord[]; account: PaperAccountState } {
  const changedTrades: PaperTradeRecord[] = [];
  let workingList = [...trades];

  for (const t of trades) {
    if (t.status !== 'OPEN') continue;
    const key = `${t.exchange}:${t.symbol}` as `${ExchangeCode}:${string}`;
    const price = marketPriceByKey[key] ?? marketPriceByKey[t.symbol];
    const hl = candleHighLowByKey?.[key] ?? candleHighLowByKey?.[t.symbol];
    if ((!price || price <= 0) && !hl) continue;

    const markPrice = price && price > 0 ? price : t.markPrice;
    const high = hl ? hl.high : markPrice;
    const low = hl ? hl.low : markPrice;

    // Ratchet trailing stop strictly downward (tighter) for SHORT positions
    let activeTrade = t;
    if (t.trailingStopPct && t.trailingStopPct > 0) {
      const prevBestLow = t.trailingLowWatermark ?? t.entryPrice;
      const nextBestLow = Math.min(prevBestLow, low, markPrice);
      const candidateSl = Number((nextBestLow * (1 + t.trailingStopPct / 100)).toFixed(4));
      const nextSl = Math.min(t.stopLoss, candidateSl);
      if (nextBestLow < prevBestLow - 1e-8 || nextSl < t.stopLoss - 1e-8) {
        activeTrade = {
          ...t,
          trailingLowWatermark: nextBestLow,
          stopLoss: nextSl,
        };
      }
    }

    // Conservative intrabar check: Stop Loss evaluated before Take Profit
    if (high >= activeTrade.stopLoss) {
      workingList = workingList.map((item) => (item.id === activeTrade.id ? activeTrade : item));
      const res = closePaperTradeManual(
        account,
        workingList,
        activeTrade.id,
        activeTrade.stopLoss,
        feeBps,
        slippageBps,
        nowMs,
        activeTrade.breakevenActivated
          ? 'BREAKEVEN_STOP'
          : activeTrade.trailingStopPct
            ? 'TRAILING_STOP'
            : 'STOP_LOSS'
      );
      workingList = workingList.map((item) => (item.id === activeTrade.id ? res.closedTrade : item));
      changedTrades.push(res.closedTrade);
      continue;
    }

    if (low <= activeTrade.takeProfit3) {
      workingList = workingList.map((item) => (item.id === activeTrade.id ? activeTrade : item));
      const res = closePaperTradeManual(account, workingList, activeTrade.id, activeTrade.takeProfit3, feeBps, slippageBps, nowMs, 'TP3');
      workingList = workingList.map((item) => (item.id === activeTrade.id ? res.closedTrade : item));
      changedTrades.push(res.closedTrade);
      continue;
    }

    if (low <= activeTrade.takeProfit2) {
      workingList = workingList.map((item) => (item.id === activeTrade.id ? activeTrade : item));
      const res = closePaperTradeManual(account, workingList, activeTrade.id, activeTrade.takeProfit2, feeBps, slippageBps, nowMs, 'TP2');
      workingList = workingList.map((item) => (item.id === activeTrade.id ? res.closedTrade : item));
      changedTrades.push(res.closedTrade);
      continue;
    }

    if (low <= activeTrade.takeProfit1) {
      workingList = workingList.map((item) => (item.id === activeTrade.id ? activeTrade : item));
      const res = closePaperTradeManual(account, workingList, activeTrade.id, activeTrade.takeProfit1, feeBps, slippageBps, nowMs, 'TP1');
      workingList = workingList.map((item) => (item.id === activeTrade.id ? res.closedTrade : item));
      changedTrades.push(res.closedTrade);
      continue;
    }

    const unrealizedPnlUsd = Number(
      (((activeTrade.entryPrice - markPrice) / activeTrade.entryPrice) * activeTrade.sizeUsd).toFixed(2)
    );
    if (
      activeTrade !== t ||
      Math.abs(markPrice - activeTrade.markPrice) > 1e-6 ||
      Math.abs(unrealizedPnlUsd - activeTrade.unrealizedPnlUsd) > 0.01
    ) {
      const marked: PaperTradeRecord = {
        ...activeTrade,
        markPrice,
        unrealizedPnlUsd,
      };
      workingList = workingList.map((item) => (item.id === activeTrade.id ? marked : item));
      changedTrades.push(marked);
    }
  }

  const nextAccount = recalculatePaperAccount(account, workingList, nowMs);
  return {
    updatedTrades: workingList,
    changedTrades,
    account: nextAccount,
  };
}

/**
 * Moves a SHORT paper trade Stop Loss to fee-adjusted break-even (below entry by buffer bps).
 */
export function movePaperTradeToBreakeven(
  trades: PaperTradeRecord[],
  tradeId: string,
  feeBufferBps = 10
): PaperTradeRecord {
  const target = trades.find((t) => t.id === tradeId);
  if (!target) throw new Error(`Paper trade ${tradeId} not found.`);
  if (target.status !== 'OPEN') throw new Error(`Paper trade ${tradeId} is not OPEN.`);
  const bePrice = Number((target.entryPrice * (1 - Math.max(0, feeBufferBps) / 10_000)).toFixed(4));
  return {
    ...target,
    stopLoss: Math.min(target.stopLoss, bePrice),
    breakevenActivated: true,
  };
}

/**
 * Configures or disables a dynamic trailing stop (%) for an OPEN SHORT paper trade.
 * Never widens an existing stop loss.
 */
export function configureTrailingStop(
  trades: PaperTradeRecord[],
  tradeId: string,
  trailingStopPct: number | null
): PaperTradeRecord {
  const target = trades.find((t) => t.id === tradeId);
  if (!target) throw new Error(`Paper trade ${tradeId} not found.`);
  if (target.status !== 'OPEN') throw new Error(`Paper trade ${tradeId} is not OPEN.`);

  if (trailingStopPct === null || trailingStopPct <= 0) {
    return { ...target, trailingStopPct: null };
  }
  const clamped = Math.max(0.1, Math.min(25, Number(trailingStopPct)));
  const lowMark = Math.min(target.entryPrice, target.markPrice, target.trailingLowWatermark ?? target.entryPrice);
  const candidateSl = Number((lowMark * (1 + clamped / 100)).toFixed(4));
  return {
    ...target,
    trailingStopPct: clamped,
    trailingLowWatermark: lowMark,
    stopLoss: Math.min(target.stopLoss, candidateSl),
  };
}

/**
 * Modifies SL / TP1 / TP2 / TP3 levels on an OPEN SHORT paper trade.
 */
export function modifyPaperTradeLevels(
  trades: PaperTradeRecord[],
  tradeId: string,
  patch: {
    stopLoss?: number;
    takeProfit1?: number;
    takeProfit2?: number;
    takeProfit3?: number;
  }
): PaperTradeRecord {
  const target = trades.find((t) => t.id === tradeId);
  if (!target) throw new Error(`Paper trade ${tradeId} not found.`);
  if (target.status !== 'OPEN') throw new Error(`Paper trade ${tradeId} is not OPEN.`);

  const checkPos = (v: number | undefined, fallback: number, name: string) => {
    if (v === undefined) return fallback;
    if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} must be a positive number.`);
    return Number(v.toFixed(4));
  };

  return {
    ...target,
    stopLoss: checkPos(patch.stopLoss, target.stopLoss, 'stopLoss'),
    takeProfit1: checkPos(patch.takeProfit1, target.takeProfit1, 'takeProfit1'),
    takeProfit2: checkPos(patch.takeProfit2, target.takeProfit2, 'takeProfit2'),
    takeProfit3: checkPos(patch.takeProfit3, target.takeProfit3, 'takeProfit3'),
  };
}

/**
 * Partially closes an OPEN SHORT paper trade (1%..100%), booking realized PnL & fees proportionally.
 */
export function partialClosePaperTrade(
  account: PaperAccountState,
  existingTrades: PaperTradeRecord[],
  tradeId: string,
  closePct: number,
  exitMarketPrice: number,
  feeBps = 4,
  slippageBps = 2,
  nowMs = Date.now()
): { updatedTrade: PaperTradeRecord; account: PaperAccountState } {
  const target = existingTrades.find((t) => t.id === tradeId);
  if (!target) throw new Error(`Paper trade ${tradeId} not found.`);
  if (target.status !== 'OPEN') throw new Error(`Paper trade ${tradeId} is already closed.`);
  if (!Number.isFinite(exitMarketPrice) || exitMarketPrice <= 0) {
    throw new Error('Valid positive exit market price is required.');
  }
  const pct = Math.max(1, Math.min(100, Number(closePct)));
  if (pct >= 99.9) {
    const full = closePaperTradeManual(account, existingTrades, tradeId, exitMarketPrice, feeBps, slippageBps, nowMs, 'MANUAL_CLOSE');
    return { updatedTrade: full.closedTrade, account: full.account };
  }

  const closedSizeUsd = Number(((target.sizeUsd * pct) / 100).toFixed(2));
  const remainingSizeUsd = Number((target.sizeUsd - closedSizeUsd).toFixed(2));
  const fillExit = Number((exitMarketPrice * (1 + slippageBps / 10_000)).toFixed(4));
  const exitFeeUsd = Number(((closedSizeUsd * feeBps) / 10_000).toFixed(2));
  const exitSlippageUsd = Number(((closedSizeUsd * slippageBps) / 10_000).toFixed(2));
  const holdingMs = Math.max(0, nowMs - target.entryTimeMs);
  const legFundingUsd = Number(
    (closedSizeUsd * (1 / 10_000) * (holdingMs / (8 * 3_600_000))).toFixed(4)
  );
  const legPnlUsd = Number(
    (((target.entryPrice - fillExit) / target.entryPrice) * closedSizeUsd).toFixed(2)
  );
  const remainingUnrealized = Number(
    (((target.entryPrice - exitMarketPrice) / target.entryPrice) * remainingSizeUsd).toFixed(2)
  );

  const updatedTrade: PaperTradeRecord = {
    ...target,
    originalSizeUsd: target.originalSizeUsd ?? target.sizeUsd,
    sizeUsd: remainingSizeUsd,
    markPrice: exitMarketPrice,
    feesUsd: Number((target.feesUsd + exitFeeUsd).toFixed(2)),
    slippageUsd: Number((target.slippageUsd + exitSlippageUsd).toFixed(2)),
    fundingUsd: Number(((target.fundingUsd ?? 0) + legFundingUsd).toFixed(4)),
    realizedPnlUsd: Number((target.realizedPnlUsd + legPnlUsd).toFixed(2)),
    unrealizedPnlUsd: remainingUnrealized,
    partialCloses: [
      ...(target.partialCloses ?? []),
      {
        closedAtMs: nowMs,
        closePct: Number(pct.toFixed(1)),
        closedSizeUsd,
        exitPrice: fillExit,
        realizedPnlUsd: legPnlUsd,
        feeUsd: exitFeeUsd,
      },
    ],
  };

  const nextTrades = existingTrades.map((t) => (t.id === tradeId ? updatedTrade : t));
  const nextAccount = recalculatePaperAccount(account, nextTrades, nowMs);
  return { updatedTrade, account: nextAccount };
}

/**
 * Safe TP/2 Partial Close: atomically closes 50% of an OPEN SHORT paper trade
 * and moves the remaining position's Stop Loss to fee-buffered break-even.
 */
export function safeTp2PartialClosePaperTrade(
  account: PaperAccountState,
  existingTrades: PaperTradeRecord[],
  tradeId: string,
  exitMarketPrice: number,
  feeBufferBps = 10,
  feeBps = 4,
  slippageBps = 2,
  nowMs = Date.now()
): { updatedTrade: PaperTradeRecord; account: PaperAccountState } {
  const partial = partialClosePaperTrade(
    account,
    existingTrades,
    tradeId,
    50,
    exitMarketPrice,
    feeBps,
    slippageBps,
    nowMs
  );
  if (partial.updatedTrade.status !== 'OPEN') {
    return partial;
  }
  const tradesAfterPartial = existingTrades.map((t) =>
    t.id === tradeId ? partial.updatedTrade : t
  );
  const securedTrade = movePaperTradeToBreakeven(tradesAfterPartial, tradeId, feeBufferBps);
  const nextTrades = existingTrades.map((t) => (t.id === tradeId ? securedTrade : t));
  const nextAccount = recalculatePaperAccount(account, nextTrades, nowMs);
  return { updatedTrade: securedTrade, account: nextAccount };
}


