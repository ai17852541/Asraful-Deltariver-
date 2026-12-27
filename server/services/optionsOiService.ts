export interface OptionStrikeLevel {
  strike: number;
  callOi: number;
  putOi: number;
  totalOi: number;
  painValue: number;
}

export interface OptionsExpirySummary {
  expiry: string;
  expiryMs: number;
  callOi: number;
  putOi: number;
  putCallRatio: number | null;
  maxPainStrike: number | null;
  contractCount: number;
}

export interface OptionsOiSnapshot {
  status: 'LIVE' | 'DATA_UNAVAILABLE';
  source: 'DERIBIT_PUBLIC_API';
  sourceUrl: string;
  currency: string;
  symbol: string;
  selectedExpiry: string;
  availableExpiries: string[];
  underlyingPrice: number | null;
  contractCount: number;
  totalCallOi: number;
  totalPutOi: number;
  putCallRatio: number | null;
  maxPainStrike: number | null;
  topCallWalls: OptionStrikeLevel[];
  topPutWalls: OptionStrikeLevel[];
  strikes: OptionStrikeLevel[];
  expirySummaries: OptionsExpirySummary[];
  fetchedAtMs: number;
  error: string | null;
}

interface ParsedOptionInstrument {
  instrumentName: string;
  expiry: string;
  expiryMs: number;
  strike: number;
  optionType: 'C' | 'P';
  openInterest: number;
  underlyingPrice: number | null;
}

const MONTHS: Record<string, number> = {
  JAN: 0,
  FEB: 1,
  MAR: 2,
  APR: 3,
  MAY: 4,
  JUN: 5,
  JUL: 6,
  AUG: 7,
  SEP: 8,
  OCT: 9,
  NOV: 10,
  DEC: 11,
};

const SUPPORTED_DERIBIT_CURRENCIES = new Set(['BTC', 'ETH', 'SOL']);
const CACHE_TTL_MS = 5 * 60_000;

export function baseCurrencyFromSymbol(symbol: string): string {
  const s = symbol.trim().toUpperCase();
  if (s.startsWith('1000')) return s.slice(4).replace(/(USDT|USDC|USD|PERP)$/, '');
  return s.replace(/(USDT|USDC|USD|PERP)$/, '');
}

function parseExpiryToMs(exp: string): number {
  const m = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(exp.toUpperCase());
  if (!m) return 0;
  const day = Number(m[1]);
  const month = MONTHS[m[2]];
  const year = 2000 + Number(m[3]);
  if (month === undefined || !Number.isFinite(day) || !Number.isFinite(year)) return 0;
  return Date.UTC(year, month, day, 8, 0, 0);
}

export function parseDeribitOptionInstruments(payload: unknown): ParsedOptionInstrument[] {
  const root = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
  if (!root || !Array.isArray(root.result)) return [];

  const out: ParsedOptionInstrument[] = [];
  for (const raw of root.result) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const name = String(row.instrument_name ?? '').trim();
    const parts = name.split('-');
    if (parts.length < 4) continue;
    const expiry = parts[1].toUpperCase();
    const strike = Number(parts[2]);
    const optionType = parts[3].toUpperCase();
    const oi = Number(row.open_interest ?? 0);
    if (!Number.isFinite(strike) || strike <= 0) continue;
    if (optionType !== 'C' && optionType !== 'P') continue;
    if (!Number.isFinite(oi) || oi < 0) continue;
    const uPriceRaw = Number(row.underlying_price);
    const underlyingPrice = Number.isFinite(uPriceRaw) && uPriceRaw > 0 ? uPriceRaw : null;

    out.push({
      instrumentName: name,
      expiry,
      expiryMs: parseExpiryToMs(expiry),
      strike,
      optionType,
      openInterest: oi,
      underlyingPrice,
    });
  }
  return out;
}

export function computeOptionsAnalytics(
  instruments: ParsedOptionInstrument[],
  expiryFilter = 'ALL'
): {
  totalCallOi: number;
  totalPutOi: number;
  putCallRatio: number | null;
  maxPainStrike: number | null;
  topCallWalls: OptionStrikeLevel[];
  topPutWalls: OptionStrikeLevel[];
  strikes: OptionStrikeLevel[];
  underlyingPrice: number | null;
  availableExpiries: string[];
  expirySummaries: OptionsExpirySummary[];
} {
  const expiryBuckets = new Map<string, ParsedOptionInstrument[]>();
  for (const inst of instruments) {
    const list = expiryBuckets.get(inst.expiry) ?? [];
    list.push(inst);
    expiryBuckets.set(inst.expiry, list);
  }

  const availableExpiries = Array.from(expiryBuckets.keys()).sort(
    (a, b) => parseExpiryToMs(a) - parseExpiryToMs(b)
  );

  const calcStatsForList = (list: ParsedOptionInstrument[]) => {
    const byStrike = new Map<number, { callOi: number; putOi: number }>();
    let totalCallOi = 0;
    let totalPutOi = 0;
    let uSum = 0;
    let uCnt = 0;

    for (const item of list) {
      const s = byStrike.get(item.strike) ?? { callOi: 0, putOi: 0 };
      if (item.optionType === 'C') {
        s.callOi += item.openInterest;
        totalCallOi += item.openInterest;
      } else {
        s.putOi += item.openInterest;
        totalPutOi += item.openInterest;
      }
      byStrike.set(item.strike, s);
      if (item.underlyingPrice !== null) {
        uSum += item.underlyingPrice;
        uCnt += 1;
      }
    }

    const strikeKeys = Array.from(byStrike.keys()).sort((a, b) => a - b);
    const strikes: OptionStrikeLevel[] = strikeKeys.map((testStrike) => {
      let painValue = 0;
      for (const [k, v] of byStrike.entries()) {
        if (testStrike > k) painValue += (testStrike - k) * v.callOi;
        if (testStrike < k) painValue += (k - testStrike) * v.putOi;
      }
      const cur = byStrike.get(testStrike)!;
      return {
        strike: testStrike,
        callOi: Number(cur.callOi.toFixed(2)),
        putOi: Number(cur.putOi.toFixed(2)),
        totalOi: Number((cur.callOi + cur.putOi).toFixed(2)),
        painValue: Number(painValue.toFixed(2)),
      };
    });

    let maxPainStrike: number | null = null;
    if (strikes.length > 0 && totalCallOi + totalPutOi > 0) {
      let best = strikes[0];
      for (const s of strikes) {
        if (s.painValue < best.painValue) best = s;
      }
      maxPainStrike = best.strike;
    }

    const topCallWalls = [...strikes]
      .filter((s) => s.callOi > 0)
      .sort((a, b) => b.callOi - a.callOi)
      .slice(0, 6);

    const topPutWalls = [...strikes]
      .filter((s) => s.putOi > 0)
      .sort((a, b) => b.putOi - a.putOi)
      .slice(0, 6);

    return {
      totalCallOi: Number(totalCallOi.toFixed(2)),
      totalPutOi: Number(totalPutOi.toFixed(2)),
      putCallRatio: totalCallOi > 0 ? Number((totalPutOi / totalCallOi).toFixed(3)) : null,
      maxPainStrike,
      topCallWalls,
      topPutWalls,
      strikes,
      underlyingPrice: uCnt > 0 ? Number((uSum / uCnt).toFixed(2)) : null,
    };
  };

  const expirySummaries: OptionsExpirySummary[] = availableExpiries.map((exp) => {
    const group = expiryBuckets.get(exp) ?? [];
    const st = calcStatsForList(group);
    return {
      expiry: exp,
      expiryMs: parseExpiryToMs(exp),
      callOi: st.totalCallOi,
      putOi: st.totalPutOi,
      putCallRatio: st.putCallRatio,
      maxPainStrike: st.maxPainStrike,
      contractCount: group.length,
    };
  });

  const targetList =
    expiryFilter !== 'ALL' && expiryBuckets.has(expiryFilter.toUpperCase())
      ? expiryBuckets.get(expiryFilter.toUpperCase())!
      : instruments;

  const mainStats = calcStatsForList(targetList);

  return {
    ...mainStats,
    availableExpiries,
    expirySummaries,
  };
}

export class OptionsOiService {
  private readonly cache = new Map<string, { instruments: ParsedOptionInstrument[]; fetchedAtMs: number; sourceUrl: string }>();

  async getOptionsLevels(options: {
    symbol: string;
    expiry?: string;
    forceRefresh?: boolean;
    nowMs?: number;
  }): Promise<OptionsOiSnapshot> {
    const nowMs = options.nowMs ?? Date.now();
    const symbol = options.symbol.trim().toUpperCase() || 'BTCUSDT';
    const currency = baseCurrencyFromSymbol(symbol);
    const expiry = (options.expiry ?? 'ALL').trim().toUpperCase() || 'ALL';
    const sourceUrl = `https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=${encodeURIComponent(currency)}&kind=option`;

    if (!SUPPORTED_DERIBIT_CURRENCIES.has(currency)) {
      return {
        status: 'DATA_UNAVAILABLE',
        source: 'DERIBIT_PUBLIC_API',
        sourceUrl,
        currency,
        symbol,
        selectedExpiry: expiry,
        availableExpiries: [],
        underlyingPrice: null,
        contractCount: 0,
        totalCallOi: 0,
        totalPutOi: 0,
        putCallRatio: null,
        maxPainStrike: null,
        topCallWalls: [],
        topPutWalls: [],
        strikes: [],
        expirySummaries: [],
        fetchedAtMs: nowMs,
        error: `DATA UNAVAILABLE: Deribit public options chain is available for BTC, ETH, and SOL (requested: ${currency}).`,
      };
    }

    const cached = this.cache.get(currency);
    let instruments: ParsedOptionInstrument[] | null = cached?.instruments ?? null;
    let fetchedAtMs = cached?.fetchedAtMs ?? 0;
    let errMsg: string | null = null;

    if (options.forceRefresh === true || !cached || nowMs - cached.fetchedAtMs > CACHE_TTL_MS) {
      try {
        const res = await fetch(sourceUrl, {
          signal: AbortSignal.timeout(10_000),
          headers: { 'User-Agent': 'AsrafulDeltaRiver/2.0' },
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} from Deribit options API`);
        }
        const json: unknown = await res.json();
        const parsed = parseDeribitOptionInstruments(json);
        if (parsed.length === 0) {
          throw new Error(`Deribit returned zero option contracts for ${currency}`);
        }
        this.cache.set(currency, { instruments: parsed, fetchedAtMs: nowMs, sourceUrl });
        instruments = parsed;
        fetchedAtMs = nowMs;
      } catch (err) {
        errMsg = err instanceof Error ? err.message : String(err);
      }
    }

    if (!instruments || instruments.length === 0) {
      return {
        status: 'DATA_UNAVAILABLE',
        source: 'DERIBIT_PUBLIC_API',
        sourceUrl,
        currency,
        symbol,
        selectedExpiry: expiry,
        availableExpiries: [],
        underlyingPrice: null,
        contractCount: 0,
        totalCallOi: 0,
        totalPutOi: 0,
        putCallRatio: null,
        maxPainStrike: null,
        topCallWalls: [],
        topPutWalls: [],
        strikes: [],
        expirySummaries: [],
        fetchedAtMs: nowMs,
        error: errMsg ?? 'Options OI data unavailable',
      };
    }

    const analytics = computeOptionsAnalytics(instruments, expiry);

    return {
      status: 'LIVE',
      source: 'DERIBIT_PUBLIC_API',
      sourceUrl,
      currency,
      symbol,
      selectedExpiry: expiry,
      availableExpiries: analytics.availableExpiries,
      underlyingPrice: analytics.underlyingPrice,
      contractCount:
        expiry !== 'ALL'
          ? instruments.filter((i) => i.expiry === expiry).length
          : instruments.length,
      totalCallOi: analytics.totalCallOi,
      totalPutOi: analytics.totalPutOi,
      putCallRatio: analytics.putCallRatio,
      maxPainStrike: analytics.maxPainStrike,
      topCallWalls: analytics.topCallWalls,
      topPutWalls: analytics.topPutWalls,
      strikes: analytics.strikes.slice(0, 120),
      expirySummaries: analytics.expirySummaries,
      fetchedAtMs,
      error: errMsg,
    };
  }
}
