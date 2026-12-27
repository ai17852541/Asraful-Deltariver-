export type MacroImpactLevel = 'HIGH' | 'MEDIUM' | 'LOW' | 'HOLIDAY';

export interface EconomicCalendarEvent {
  id: string;
  title: string;
  country: string;
  dateIso: string;
  timestampMs: number;
  bdtLabel: string;
  impact: MacroImpactLevel;
  forecast: string;
  previous: string;
  sourceUrl: string;
}

export interface EconomicCalendarSnapshot {
  status: 'LIVE' | 'DATA_UNAVAILABLE';
  sourceUrl: string;
  fetchedAtMs: number;
  freshnessMs: number;
  events: EconomicCalendarEvent[];
  nextHighImpactEvent: EconomicCalendarEvent | null;
  minutesToNextHighImpact: number | null;
  error: string | null;
}

const CALENDAR_SOURCE_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const CACHE_TTL_MS = 15 * 60_000;

const DHAKA_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function formatBdtShort(ms: number): string {
  const parts = DHAKA_FMT.formatToParts(new Date(ms));
  const m: Record<string, string> = {};
  for (const p of parts) m[p.type] = p.value;
  const hh = m.hour === '24' ? '00' : m.hour;
  return `${m.year}-${m.month}-${m.day} ${hh}:${m.minute} BDT`;
}

function normalizeImpact(raw: unknown): MacroImpactLevel {
  const s = String(raw ?? '').trim().toUpperCase();
  if (s === 'HIGH') return 'HIGH';
  if (s === 'MEDIUM') return 'MEDIUM';
  if (s === 'HOLIDAY') return 'HOLIDAY';
  return 'LOW';
}

export function parseEconomicCalendarPayload(
  payload: unknown,
  sourceUrl = CALENDAR_SOURCE_URL
): EconomicCalendarEvent[] {
  if (!Array.isArray(payload)) return [];
  const out: EconomicCalendarEvent[] = [];
  for (let i = 0; i < payload.length; i += 1) {
    const row = payload[i];
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const title = String(obj.title ?? '').trim();
    const country = String(obj.country ?? '').trim().toUpperCase();
    const dateIso = String(obj.date ?? '').trim();
    const timestampMs = Date.parse(dateIso);
    if (!title || !country || !Number.isFinite(timestampMs)) continue;

    out.push({
      id: `ECO-${country}-${timestampMs}-${i}`,
      title,
      country,
      dateIso,
      timestampMs,
      bdtLabel: formatBdtShort(timestampMs),
      impact: normalizeImpact(obj.impact),
      forecast: String(obj.forecast ?? '').trim(),
      previous: String(obj.previous ?? '').trim(),
      sourceUrl,
    });
  }
  return out.sort((a, b) => a.timestampMs - b.timestampMs);
}

export class EconomicCalendarService {
  private cached: EconomicCalendarEvent[] = [];
  private fetchedAtMs = 0;
  private lastError: string | null = null;

  async getCalendar(options?: {
    impact?: string;
    country?: string;
    forceRefresh?: boolean;
    nowMs?: number;
  }): Promise<EconomicCalendarSnapshot> {
    const nowMs = options?.nowMs ?? Date.now();
    const needsFetch =
      options?.forceRefresh === true ||
      this.cached.length === 0 ||
      nowMs - this.fetchedAtMs > CACHE_TTL_MS;

    if (needsFetch) {
      try {
        const res = await fetch(CALENDAR_SOURCE_URL, {
          signal: AbortSignal.timeout(8_000),
          headers: { 'User-Agent': 'AsrafulDeltaRiver/2.0' },
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} from economic calendar feed`);
        }
        const json: unknown = await res.json();
        const parsed = parseEconomicCalendarPayload(json, CALENDAR_SOURCE_URL);
        if (parsed.length === 0) {
          throw new Error('Economic calendar returned zero valid events');
        }
        this.cached = parsed;
        this.fetchedAtMs = nowMs;
        this.lastError = null;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (this.cached.length === 0) {
      return {
        status: 'DATA_UNAVAILABLE',
        sourceUrl: CALENDAR_SOURCE_URL,
        fetchedAtMs: this.fetchedAtMs,
        freshnessMs: 0,
        events: [],
        nextHighImpactEvent: null,
        minutesToNextHighImpact: null,
        error: this.lastError ?? 'Economic calendar unavailable',
      };
    }

    const impactFilter = String(options?.impact ?? 'ALL').trim().toUpperCase();
    const countryFilter = String(options?.country ?? 'ALL').trim().toUpperCase();

    const filtered = this.cached.filter((ev) => {
      if (impactFilter !== 'ALL' && ev.impact !== impactFilter) return false;
      if (countryFilter !== 'ALL' && ev.country !== countryFilter) return false;
      return true;
    });

    const nextHigh =
      this.cached.find((ev) => ev.impact === 'HIGH' && ev.timestampMs >= nowMs) ?? null;

    return {
      status: 'LIVE',
      sourceUrl: CALENDAR_SOURCE_URL,
      fetchedAtMs: this.fetchedAtMs,
      freshnessMs: Math.max(0, nowMs - this.fetchedAtMs),
      events: filtered,
      nextHighImpactEvent: nextHigh,
      minutesToNextHighImpact: nextHigh
        ? Math.max(0, Math.round((nextHigh.timestampMs - nowMs) / 60_000))
        : null,
      error: this.lastError,
    };
  }
}
