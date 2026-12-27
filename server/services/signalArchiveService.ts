import type {
  AnalyticsGroupRow,
  ExchangeCode,
  NotificationEventType,
  PaperTradeRecord,
  ShortSignalCandidate,
  SignalAnalyticsSummary,
  SignalArchiveEvent,
  SignalNotificationRecord,
  UnifiedSignalArchiveItem,
} from '../../src/types/trading.ts';
import type { PersistenceAdapter } from '../db/types.ts';

const BDT_PARTS_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

function getBdtParts(epochMs: number): Record<string, string> {
  const parts = BDT_PARTS_FMT.formatToParts(new Date(epochMs));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  if (map.hour === '24') map.hour = '00';
  return map;
}

/** DD-MM-YY in Asia/Dhaka (UTC+6) */
export function formatDateDdMmYyBdt(epochMs: number): string {
  const m = getBdtParts(epochMs);
  return `${m.day}-${m.month}-${m.year.slice(-2)}`;
}

/** YYYY-MM-DD in Asia/Dhaka (UTC+6), suitable for range filter comparison */
export function formatIsoDateBdt(epochMs: number): string {
  const m = getBdtParts(epochMs);
  return `${m.year}-${m.month}-${m.day}`;
}

/** HH:mm:ss BDT in Asia/Dhaka (UTC+6) */
export function formatTimeBdt(epochMs: number): string {
  const m = getBdtParts(epochMs);
  return `${m.hour}:${m.minute}:${m.second} BDT`;
}

function toArchiveEvent(n: SignalNotificationRecord): SignalArchiveEvent | null {
  if (n.eventType === 'REPORT_6H' || !n.signalId) return null;
  const payload = n.payload ?? {};
  const detectedRaw =
    typeof payload.detectedPrice === 'number'
      ? payload.detectedPrice
      : typeof payload.exitPrice === 'number'
        ? payload.exitPrice
        : typeof payload.entryPrice === 'number'
          ? payload.entryPrice
          : null;
  const netPnlUsd = typeof payload.netPnlUsd === 'number' ? payload.netPnlUsd : null;
  const netMarginPnlPct =
    typeof payload.netMarginPnlPct === 'number' ? payload.netMarginPnlPct : null;

  return {
    eventId: n.id,
    dedupKey: n.dedupKey,
    eventType: n.eventType as Exclude<NotificationEventType, 'REPORT_6H'>,
    signalId: n.signalId,
    symbol: n.symbol,
    title: n.title,
    message: n.message,
    detectedPrice: detectedRaw,
    netPnlUsd,
    netMarginPnlPct,
    timestampMs: n.createdAtMs,
    dateDdMmYyBdt: formatDateDdMmYyBdt(n.createdAtMs),
    timeBdt: formatTimeBdt(n.createdAtMs),
    telegramStatus: n.telegramStatus,
    telegramAttempts: n.telegramAttempts,
    telegramLastError: n.telegramLastError,
  };
}

function computeGroupWinRate(tp: number, sl: number): number | null {
  const closed = tp + sl;
  return closed > 0 ? Number(((tp / closed) * 100).toFixed(2)) : null;
}

export async function buildUnifiedSignalArchive(
  persistence: PersistenceAdapter
): Promise<{
  items: UnifiedSignalArchiveItem[];
  allEvents: SignalArchiveEvent[];
  notifications: SignalNotificationRecord[];
}> {
  const [trackedSignals, history, notifications, paperTrades] = await Promise.all([
    persistence.getTrackedSignals(500),
    persistence.getSignalsHistory(100),
    persistence.getNotifications(500),
    persistence.getPaperTrades(),
  ]);

  const approvedById = new Map<string, ShortSignalCandidate>();
  for (const s of history.approved) {
    approvedById.set(s.id, s);
  }

  const paperBySignalId = new Map<string, PaperTradeRecord>();
  for (const pt of paperTrades) {
    paperBySignalId.set(pt.signalId, pt);
  }

  const eventsBySignalId = new Map<string, SignalArchiveEvent[]>();
  const allEvents: SignalArchiveEvent[] = [];

  for (const n of notifications) {
    const ev = toArchiveEvent(n);
    if (!ev) continue;
    allEvents.push(ev);
    const list = eventsBySignalId.get(ev.signalId) ?? [];
    list.push(ev);
    eventsBySignalId.set(ev.signalId, list);
  }

  // Sort events chronologically per signal for lifecycle display
  for (const [sigId, list] of eventsBySignalId.entries()) {
    list.sort((a, b) => a.timestampMs - b.timestampMs);
    eventsBySignalId.set(sigId, list);
  }
  allEvents.sort((a, b) => b.timestampMs - a.timestampMs);

  const itemsById = new Map<string, UnifiedSignalArchiveItem>();

  for (const t of trackedSignals) {
    const cand = approvedById.get(t.signalId);
    const pt = paperBySignalId.get(t.signalId);
    const events = eventsBySignalId.get(t.signalId) ?? [];

    const epEvent = events.find((e) => e.eventType === 'EP_HIT');
    const slEvent = events.find((e) => e.eventType === 'SL_HIT');
    const tpEvent = events.find((e) => e.eventType === 'TP_HIT');

    const epHitAtMs = t.epHitAtMs ?? epEvent?.timestampMs ?? null;
    const epHitPrice = t.epHitPrice ?? epEvent?.detectedPrice ?? null;

    const isSl = t.status === 'SL_HIT';
    const isTp = t.status === 'TP_HIT';
    const slHitAtMs = isSl ? t.closedAtMs ?? slEvent?.timestampMs ?? null : null;
    const slHitPrice = isSl ? t.exitPrice ?? slEvent?.detectedPrice ?? null : null;
    const tpHitAtMs = isTp ? t.closedAtMs ?? tpEvent?.timestampMs ?? null : null;
    const tpHitPrice = isTp ? t.exitPrice ?? tpEvent?.detectedPrice ?? null : null;

    const durationMs =
      t.closedAtMs !== null ? Math.max(0, t.closedAtMs - t.createdAtMs) : null;

    itemsById.set(t.signalId, {
      signalId: t.signalId,
      symbol: t.symbol,
      exchange: t.exchange,
      sourceExchange: t.sourceExchange ?? cand?.sourceExchange,
      direction: 'SHORT',
      strategyVersion: t.strategyVersion,
      timeframe: t.timeframe,
      entryPrice: t.entryPrice,
      entryZoneLow: t.entryZoneLow,
      entryZoneHigh: t.entryZoneHigh,
      stopLoss: t.stopLoss,
      takeProfit1: t.takeProfit1,
      takeProfit2: cand?.takeProfit2 ?? null,
      compositeScore: t.compositeScore,
      calibratedConfidencePct: cand?.calibratedConfidencePct ?? t.compositeScore,
      recommendedLeverage: t.recommendedLeverage,
      allocatedMarginUsd: t.allocatedMarginUsd,
      // Strict rule: EP HIT NEVER closes a signal; only SL_HIT or TP_HIT closes it.
      currentStatus: t.status,
      hasEpHit: epHitAtMs !== null,
      createdAtMs: t.createdAtMs,
      generationDateDdMmYy: formatDateDdMmYyBdt(t.createdAtMs),
      generationTimeBdt: formatTimeBdt(t.createdAtMs),
      epHitAtMs,
      epHitPrice,
      epHitDateBdt: epHitAtMs !== null ? formatDateDdMmYyBdt(epHitAtMs) : null,
      epHitTimeBdt: epHitAtMs !== null ? formatTimeBdt(epHitAtMs) : null,
      slHitAtMs,
      slHitPrice,
      slHitDateBdt: slHitAtMs !== null ? formatDateDdMmYyBdt(slHitAtMs) : null,
      slHitTimeBdt: slHitAtMs !== null ? formatTimeBdt(slHitAtMs) : null,
      tpHitAtMs,
      tpHitPrice,
      tpHitDateBdt: tpHitAtMs !== null ? formatDateDdMmYyBdt(tpHitAtMs) : null,
      tpHitTimeBdt: tpHitAtMs !== null ? formatTimeBdt(tpHitAtMs) : null,
      closedAtMs: t.closedAtMs,
      exitPrice: t.exitPrice,
      netPnlUsd: t.netPnlUsd,
      netMarginPnlPct: t.netMarginPnlPct,
      feesUsd: t.feesUsd,
      slippageUsd: t.slippageUsd,
      fundingUsd: t.fundingUsd,
      durationMs,
      paperTradeId: pt?.id ?? t.paperTradeId,
      paperTradeStatus: pt?.status ?? null,
      events,
    });
  }

  // Include any legacy validated signals present in approved_signals that were saved prior to tracking
  for (const cand of history.approved) {
    if (itemsById.has(cand.id)) continue;
    const events = eventsBySignalId.get(cand.id) ?? [];
    const epEvent = events.find((e) => e.eventType === 'EP_HIT');
    const pt = paperBySignalId.get(cand.id);
    itemsById.set(cand.id, {
      signalId: cand.id,
      symbol: cand.symbol,
      exchange: cand.exchange,
      sourceExchange: cand.sourceExchange,
      direction: 'SHORT',
      strategyVersion: cand.strategyVersion ?? 'SHORT-15M1H-V1',
      timeframe: cand.timeframe,
      entryPrice: cand.entryPrice,
      entryZoneLow: cand.entryZone?.low ?? Number((cand.entryPrice * 0.999).toFixed(4)),
      entryZoneHigh: cand.entryZone?.high ?? Number((cand.entryPrice * 1.0015).toFixed(4)),
      stopLoss: cand.stopLoss,
      takeProfit1: cand.takeProfit1,
      takeProfit2: cand.takeProfit2,
      compositeScore: cand.compositeScore,
      calibratedConfidencePct: cand.calibratedConfidencePct ?? cand.compositeScore,
      recommendedLeverage: cand.recommendedLeverage,
      allocatedMarginUsd: 1000,
      currentStatus: 'PENDING',
      hasEpHit: Boolean(epEvent),
      createdAtMs: cand.createdAtMs,
      generationDateDdMmYy: formatDateDdMmYyBdt(cand.createdAtMs),
      generationTimeBdt: formatTimeBdt(cand.createdAtMs),
      epHitAtMs: epEvent?.timestampMs ?? null,
      epHitPrice: epEvent?.detectedPrice ?? null,
      epHitDateBdt: epEvent ? formatDateDdMmYyBdt(epEvent.timestampMs) : null,
      epHitTimeBdt: epEvent ? formatTimeBdt(epEvent.timestampMs) : null,
      slHitAtMs: null,
      slHitPrice: null,
      slHitDateBdt: null,
      slHitTimeBdt: null,
      tpHitAtMs: null,
      tpHitPrice: null,
      tpHitDateBdt: null,
      tpHitTimeBdt: null,
      closedAtMs: null,
      exitPrice: null,
      netPnlUsd: 0,
      netMarginPnlPct: 0,
      feesUsd: 0,
      slippageUsd: 0,
      fundingUsd: 0,
      durationMs: null,
      paperTradeId: pt?.id ?? null,
      paperTradeStatus: pt?.status ?? null,
      events,
    });
  }

  // Newest-first sorting
  const items = Array.from(itemsById.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  return { items, allEvents, notifications };
}

export interface SignalArchiveFilterParams {
  search?: string;
  exchange?: string;
  status?: string; // 'ALL' | 'PENDING' | 'EP_HIT' | 'SL_HIT' | 'TP_HIT'
  dateFrom?: string; // YYYY-MM-DD (BDT)
  dateTo?: string; // YYYY-MM-DD (BDT)
  page?: number;
  pageSize?: number;
}

export function filterAndPaginateArchive(
  items: UnifiedSignalArchiveItem[],
  params: SignalArchiveFilterParams
): {
  items: UnifiedSignalArchiveItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
} {
  const search = (params.search ?? '').trim().toUpperCase();
  const exchange = (params.exchange ?? 'ALL').trim().toUpperCase();
  const status = (params.status ?? 'ALL').trim().toUpperCase();
  const dateFrom = (params.dateFrom ?? '').trim();
  const dateTo = (params.dateTo ?? '').trim();

  const filtered = items.filter((item) => {
    if (search) {
      const hitSymbol = item.symbol.toUpperCase().includes(search);
      const hitId = item.signalId.toUpperCase().includes(search);
      if (!hitSymbol && !hitId) return false;
    }
    if (
      exchange &&
      exchange !== 'ALL' &&
      item.exchange !== (exchange as ExchangeCode) &&
      item.sourceExchange !== exchange
    ) {
      return false;
    }
    if (status && status !== 'ALL') {
      if (status === 'EP_HIT') {
        if (!item.hasEpHit) return false;
      } else if (item.currentStatus !== status) {
        return false;
      }
    }
    if (dateFrom || dateTo) {
      const iso = formatIsoDateBdt(item.createdAtMs);
      if (dateFrom && iso < dateFrom) return false;
      if (dateTo && iso > dateTo) return false;
    }
    return true;
  });

  const pageSize = Math.max(1, Math.min(100, Math.floor(params.pageSize ?? 20)));
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.max(1, Math.min(totalPages, Math.floor(params.page ?? 1)));
  const start = (page - 1) * pageSize;

  return {
    items: filtered.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages,
  };
}

function buildGroupRows(
  items: UnifiedSignalArchiveItem[],
  getKey: (item: UnifiedSignalArchiveItem) => { key: string; label: string }
): AnalyticsGroupRow[] {
  const map = new Map<
    string,
    {
      key: string;
      label: string;
      totalSignals: number;
      epHitCount: number;
      slHitCount: number;
      tpHitCount: number;
      pendingCount: number;
      netPnlUsd: number;
    }
  >();

  for (const item of items) {
    const { key, label } = getKey(item);
    const cur = map.get(key) ?? {
      key,
      label,
      totalSignals: 0,
      epHitCount: 0,
      slHitCount: 0,
      tpHitCount: 0,
      pendingCount: 0,
      netPnlUsd: 0,
    };
    cur.totalSignals += 1;
    if (item.hasEpHit) cur.epHitCount += 1;
    if (item.currentStatus === 'SL_HIT') cur.slHitCount += 1;
    else if (item.currentStatus === 'TP_HIT') cur.tpHitCount += 1;
    else cur.pendingCount += 1;
    cur.netPnlUsd = Number((cur.netPnlUsd + item.netPnlUsd).toFixed(2));
    map.set(key, cur);
  }

  return Array.from(map.values()).map((g) => ({
    ...g,
    winRatePct: computeGroupWinRate(g.tpHitCount, g.slHitCount),
  }));
}

export async function buildSignalAnalyticsSummary(
  persistence: PersistenceAdapter,
  nowMs = Date.now()
): Promise<SignalAnalyticsSummary> {
  const [{ items, allEvents }, reports6h] = await Promise.all([
    buildUnifiedSignalArchive(persistence),
    persistence.get6HourReports(200),
  ]);

  const todayDateDdMmYy = formatDateDdMmYyBdt(nowMs);
  let todaySignals = 0;
  let epHitCount = 0;
  let slHitCount = 0;
  let tpHitCount = 0;
  let pendingCount = 0;
  let totalNetPnlUsd = 0;

  for (const item of items) {
    if (item.generationDateDdMmYy === todayDateDdMmYy) todaySignals += 1;
    if (item.hasEpHit) epHitCount += 1;
    if (item.currentStatus === 'SL_HIT') slHitCount += 1;
    else if (item.currentStatus === 'TP_HIT') tpHitCount += 1;
    else pendingCount += 1;
    totalNetPnlUsd += item.netPnlUsd;
  }

  const newSignalCount = allEvents.filter((e) => e.eventType === 'NEW_SIGNAL').length;
  const closedCount = tpHitCount + slHitCount;

  const dailyPerformance = buildGroupRows(items, (i) => ({
    key: formatIsoDateBdt(i.createdAtMs),
    label: i.generationDateDdMmYy,
  })).sort((a, b) => b.key.localeCompare(a.key));

  const EXCHANGE_LABELS: Record<string, string> = {
    BINANCE_FUTURES: 'Binance Futures',
    BYBIT_PERP: 'Bybit Perpetual',
    OKX_SWAP: 'OKX Swap',
    BITGET_FUTURES: 'Bitget USDT-M',
    GATEIO_FUTURES: 'Gate.io Futures',
    BINGX_SWAP: 'BingX Swap',
  };
  const exchangePerformance = buildGroupRows(items, (i) => {
    const key = i.sourceExchange ?? i.exchange;
    return {
      key,
      label: EXCHANGE_LABELS[key] ?? key,
    };
  }).sort((a, b) => b.totalSignals - a.totalSignals);

  const strategyPerformance = buildGroupRows(items, (i) => ({
    key: i.strategyVersion,
    label: i.strategyVersion,
  })).sort((a, b) => b.totalSignals - a.totalSignals);

  return {
    timezone: 'Asia/Dhaka (UTC+6)',
    todayDateDdMmYy,
    totals: {
      totalSignals: items.length,
      todaySignals,
      newSignalCount,
      epHitCount,
      slHitCount,
      tpHitCount,
      pendingCount,
      closedCount,
      winRatePct: computeGroupWinRate(tpHitCount, slHitCount),
      totalNetPnlUsd: Number(totalNetPnlUsd.toFixed(2)),
    },
    dailyPerformance,
    exchangePerformance,
    strategyPerformance,
    eventTimeline: allEvents,
    reports6h,
  };
}
