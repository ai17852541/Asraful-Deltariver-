import type {
  NotificationEventType,
  PaperTradeRecord,
  ShortSignalCandidate,
  SignalNotificationRecord,
  SixHourPerformanceReportRecord,
  TelegramDeliveryStatus,
  TrackedSignalLifecycle,
} from '../../src/types/trading.ts';
import type { PersistenceAdapter } from '../db/types.ts';
import type { AppSettingsStore } from './appSettingsStore.ts';
import { DEFAULT_PAPER_BALANCE_USD, closePaperTradeManual } from '../../src/engine/paperTradingEngine.ts';

export const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
export const BDT_OFFSET_MS = 6 * 60 * 60 * 1000; // Asia/Dhaka is fixed UTC+6
export const MARGIN_SL_LOSS_THRESHOLD_PCT = -6.0;
export const MARGIN_TP_PROFIT_THRESHOLD_PCT = 12.0;
export const MAX_TELEGRAM_RETRY_ATTEMPTS = 5;

const DHAKA_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Dhaka',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

export function formatBangladeshTime(epochMs: number): string {
  const parts = DHAKA_FORMATTER.formatToParts(new Date(epochMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hh = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hh}:${map.minute}:${map.second} BDT (UTC+6)`;
}

export function formatBangladeshShort(epochMs: number): string {
  const parts = DHAKA_FORMATTER.formatToParts(new Date(epochMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }
  const hh = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day} ${hh}:${map.minute} BDT`;
}

export function getCompleted6HourWindow(nowMs = Date.now()): {
  periodStartMs: number;
  periodEndMs: number;
  periodKey: string;
  periodLabelBdt: string;
} {
  const bdtNow = nowMs + BDT_OFFSET_MS;
  const windowEndBdt = Math.floor(bdtNow / SIX_HOURS_MS) * SIX_HOURS_MS;
  const periodEndMs = windowEndBdt - BDT_OFFSET_MS;
  const periodStartMs = periodEndMs - SIX_HOURS_MS;
  const periodKey = `${periodStartMs}-${periodEndMs}`;
  const periodLabelBdt = `${formatBangladeshShort(periodStartMs)} - ${formatBangladeshShort(periodEndMs)}`;
  return { periodStartMs, periodEndMs, periodKey, periodLabelBdt };
}

export function getCurrent6HourWindow(nowMs = Date.now()): {
  periodStartMs: number;
  periodEndMs: number;
  periodKey: string;
  periodLabelBdt: string;
} {
  const bdtNow = nowMs + BDT_OFFSET_MS;
  const windowStartBdt = Math.floor(bdtNow / SIX_HOURS_MS) * SIX_HOURS_MS;
  const periodStartMs = windowStartBdt - BDT_OFFSET_MS;
  const periodEndMs = periodStartMs + SIX_HOURS_MS;
  const periodKey = `${periodStartMs}-${periodEndMs}`;
  const periodLabelBdt = `${formatBangladeshShort(periodStartMs)} - ${formatBangladeshShort(periodEndMs)}`;
  return { periodStartMs, periodEndMs, periodKey, periodLabelBdt };
}

export interface MarginPnlComputation {
  allocatedMarginUsd: number;
  sizeUsd: number;
  grossPnlUsd: number;
  feesUsd: number;
  slippageUsd: number;
  fundingUsd: number;
  netPnlUsd: number;
  netMarginPnlPct: number;
}

export function computeShortMarginPnl(params: {
  entryPrice: number;
  marketPrice: number;
  leverage: number;
  allocatedMarginUsd: number;
  holdingDurationMs?: number;
  feeBpsPerSide?: number;
  slippageBpsPerSide?: number;
  fundingRateBps8h?: number;
}): MarginPnlComputation {
  const entryPrice = Math.max(0.0000001, params.entryPrice);
  const marketPrice = Math.max(0.0000001, params.marketPrice);
  const leverage = Math.min(15, Math.max(1, params.leverage));
  const allocatedMarginUsd = Math.max(10, params.allocatedMarginUsd);
  const feeBpsPerSide = params.feeBpsPerSide ?? 4;
  const slippageBpsPerSide = params.slippageBpsPerSide ?? 2;
  const fundingRateBps8h = params.fundingRateBps8h ?? 1;
  const holdingMs = Math.max(0, params.holdingDurationMs ?? 0);

  const sizeUsd = Number((allocatedMarginUsd * leverage).toFixed(4));
  const entryFill = entryPrice * (1 - slippageBpsPerSide / 10_000);
  const exitFill = marketPrice * (1 + slippageBpsPerSide / 10_000);

  const grossPnlUsd = Number((((entryFill - exitFill) / entryFill) * sizeUsd).toFixed(4));
  const feesUsd = Number(((sizeUsd * (feeBpsPerSide * 2)) / 10_000).toFixed(4));
  const slippageUsd = Number(((sizeUsd * (slippageBpsPerSide * 2)) / 10_000).toFixed(4));
  const fundingUsd = Number(
    (sizeUsd * (fundingRateBps8h / 10_000) * (holdingMs / (8 * 3_600_000))).toFixed(4)
  );
  const netPnlUsd = Number((grossPnlUsd - feesUsd - fundingUsd).toFixed(2));
  const netMarginPnlPct = Number(((netPnlUsd / allocatedMarginUsd) * 100).toFixed(2));

  return {
    allocatedMarginUsd,
    sizeUsd,
    grossPnlUsd,
    feesUsd,
    slippageUsd,
    fundingUsd,
    netPnlUsd,
    netMarginPnlPct,
  };
}

export function compute6HourReportMetrics(
  trackedSignals: TrackedSignalLifecycle[],
  periodStartMs: number,
  periodEndMs: number
): {
  totalSignals: number;
  epHitCount: number;
  slHitCount: number;
  tpHitCount: number;
  pendingCount: number;
  winRatePct: number | null;
} {
  // Deduplicate strictly by signalId so a signal is never counted twice
  const byId = new Map<string, TrackedSignalLifecycle>();
  for (const s of trackedSignals) {
    byId.set(s.signalId, s);
  }

  let totalSignals = 0;
  let epHitCount = 0;
  let slHitCount = 0;
  let tpHitCount = 0;
  let pendingCount = 0;

  for (const sig of byId.values()) {
    if (sig.createdAtMs >= periodStartMs && sig.createdAtMs < periodEndMs) {
      totalSignals += 1;
    }
    if (sig.epHitAtMs !== null && sig.epHitAtMs >= periodStartMs && sig.epHitAtMs < periodEndMs) {
      epHitCount += 1;
    }
    if (
      sig.status === 'SL_HIT' &&
      sig.closedAtMs !== null &&
      sig.closedAtMs >= periodStartMs &&
      sig.closedAtMs < periodEndMs
    ) {
      slHitCount += 1;
    }
    if (
      sig.status === 'TP_HIT' &&
      sig.closedAtMs !== null &&
      sig.closedAtMs >= periodStartMs &&
      sig.closedAtMs < periodEndMs
    ) {
      tpHitCount += 1;
    }
    // Pending = signals generated before periodEndMs that have NOT reached SL HIT or TP HIT by periodEndMs.
    // EP HIT signals remain pending until SL or TP is reached.
    if (sig.createdAtMs < periodEndMs && (sig.closedAtMs === null || sig.closedAtMs >= periodEndMs)) {
      pendingCount += 1;
    }
  }

  const closedCount = tpHitCount + slHitCount;
  const winRatePct =
    closedCount > 0 ? Number(((tpHitCount / closedCount) * 100).toFixed(2)) : null;

  return {
    totalSignals,
    epHitCount,
    slHitCount,
    tpHitCount,
    pendingCount,
    winRatePct,
  };
}

export function format6HourReportText(params: {
  periodLabelBdt: string;
  totalSignals: number;
  slHitCount: number;
  epHitCount: number;
  tpHitCount: number;
  pendingCount: number;
  winRatePct: number | null;
}): string {
  const wrText = params.winRatePct !== null ? `${params.winRatePct.toFixed(2)}%` : 'N/A';
  return [
    'ASRAFUL DELTARIVER',
    '6-HOUR PERFORMANCE REPORT',
    '',
    `Period: ${params.periodLabelBdt}`,
    '',
    `Total Signals: ${params.totalSignals}`,
    `SL HIT: ${params.slHitCount}`,
    `EP HIT: ${params.epHitCount}`,
    `TP HIT: ${params.tpHitCount}`,
    `Pending: ${params.pendingCount}`,
    `Win Rate: ${wrText}`,
  ].join('\n');
}

export function formatNewSignalMessage(signal: ShortSignalCandidate): string {
  const zoneLow = signal.entryZone?.low ?? Number((signal.entryPrice * 0.999).toFixed(4));
  const zoneHigh = signal.entryZone?.high ?? Number((signal.entryPrice * 1.0015).toFixed(4));
  const conf = signal.calibratedConfidencePct ?? signal.compositeScore;
  const exLabel = signal.sourceExchange ?? signal.exchange;
  return [
    `ASRAFUL DELTARIVER — NEW SHORT SIGNAL`,
    `Signal ID: ${signal.id}`,
    `Symbol: ${signal.symbol} (${exLabel})`,
    `Direction: ${signal.direction}`,
    `Entry Price (EP): ${signal.entryPrice} | Entry Zone: ${zoneLow} - ${zoneHigh}`,
    `Stop Loss (SL): ${signal.stopLoss}`,
    `Take Profit (TP): TP1 ${signal.takeProfit1} / TP2 ${signal.takeProfit2}`,
    `Timeframe: ${signal.timeframe}`,
    `Confidence / Score: ${conf}% (${signal.compositeScore}/100)`,
    `Created: ${formatBangladeshTime(signal.createdAtMs)}`,
  ].join('\n');
}

export function formatEpHitMessage(params: {
  signalId: string;
  symbol: string;
  detectedPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  timestampMs: number;
}): string {
  return [
    `ASRAFUL DELTARIVER — EP HIT`,
    `Signal ID: ${params.signalId}`,
    `Symbol: ${params.symbol}`,
    `Detected Price: ${params.detectedPrice} (Entry Zone ${params.entryZoneLow} - ${params.entryZoneHigh})`,
    `Status: PENDING (SL/TP monitoring active)`,
    `Time: ${formatBangladeshTime(params.timestampMs)}`,
  ].join('\n');
}

export function formatCloseHitMessage(params: {
  kind: 'SL_HIT' | 'TP_HIT';
  signalId: string;
  symbol: string;
  entryPrice: number;
  exitPrice: number;
  netPnlUsd: number;
  netMarginPnlPct: number;
  timestampMs: number;
}): string {
  const header = params.kind === 'SL_HIT' ? 'SL HIT / CLOSED' : 'TP HIT / CLOSED';
  const signUsd = params.netPnlUsd >= 0 ? '+' : '';
  const signPct = params.netMarginPnlPct >= 0 ? '+' : '';
  return [
    `ASRAFUL DELTARIVER — ${header}`,
    `Symbol: ${params.symbol}`,
    `Signal ID: ${params.signalId}`,
    `Entry Price: ${params.entryPrice}`,
    `Exit / Detection Price: ${params.exitPrice}`,
    `Net PnL: ${signUsd}$${params.netPnlUsd.toFixed(2)} (${signPct}${params.netMarginPnlPct.toFixed(2)}% of allocated margin)`,
    `Time: ${formatBangladeshTime(params.timestampMs)}`,
  ].join('\n');
}

export type TelegramSendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: string };

export type TelegramSender = (text: string) => Promise<TelegramSendResult>;

export function getTelegramEnvConfig(): {
  configured: boolean;
  botToken: string;
  chatId: string;
} {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim() || '';
  return {
    configured: Boolean(botToken && chatId),
    botToken,
    chatId,
  };
}

export async function sendTelegramBotMessage(
  botToken: string,
  chatId: string,
  text: string
): Promise<TelegramSendResult> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number | string };
    };
    if (!res.ok || body.ok !== true) {
      return {
        ok: false,
        error: body.description || `Telegram API HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      messageId: String(body.result?.message_id ?? 'ok'),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Telegram network error',
    };
  }
}

export async function sendTelegramBotPhoto(
  botToken: string,
  chatId: string,
  imageBuffer: Buffer,
  caption: string,
  filename = 'deltariver-chart.png'
): Promise<TelegramSendResult> {
  try {
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', caption.slice(0, 1024));
    form.append('photo', new Blob([new Uint8Array(imageBuffer)], { type: 'image/png' }), filename);

    const res = await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number | string };
    };
    if (!res.ok || body.ok !== true) {
      return {
        ok: false,
        error: body.description || `Telegram sendPhoto HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      messageId: String(body.result?.message_id ?? 'ok'),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Telegram sendPhoto network error',
    };
  }
}

export class NotificationLifecycleService {
  private readonly persistence: PersistenceAdapter;
  private readonly settingsStore?: AppSettingsStore;
  private readonly telegramSenderOverride?: TelegramSender;
  private readonly isTelegramConfiguredOverride?: () => boolean;
  private readonly defaultAllocatedMarginUsd: number;
  private readonly listeners = new Set<() => void>();
  private schedulerTimer: NodeJS.Timeout | null = null;
  private processingTick = false;

  constructor(options: {
    persistence: PersistenceAdapter;
    settingsStore?: AppSettingsStore;
    defaultAllocatedMarginUsd?: number;
    telegramSender?: TelegramSender;
    isTelegramConfigured?: () => boolean;
  }) {
    this.persistence = options.persistence;
    this.settingsStore = options.settingsStore;
    this.defaultAllocatedMarginUsd = options.defaultAllocatedMarginUsd ?? 1000;
    this.telegramSenderOverride = options.telegramSender;
    this.isTelegramConfiguredOverride = options.isTelegramConfigured;
  }

  private resolveTelegramCredentials(): {
    configured: boolean;
    enabled: boolean;
    botToken: string;
    chatId: string;
  } {
    if (this.isTelegramConfiguredOverride) {
      const configured = this.isTelegramConfiguredOverride();
      return {
        configured,
        enabled: configured,
        botToken: '',
        chatId: '',
      };
    }
    if (this.settingsStore) {
      const creds = this.settingsStore.getTelegramCredentials();
      return {
        configured: creds.configured,
        enabled: creds.enabled,
        botToken: creds.botToken,
        chatId: creds.chatId,
      };
    }
    const envCfg = getTelegramEnvConfig();
    return {
      configured: envCfg.configured,
      enabled: envCfg.configured,
      botToken: envCfg.botToken,
      chatId: envCfg.chatId,
    };
  }

  private isEventTelegramEnabled(eventType: NotificationEventType): boolean {
    if (!this.settingsStore) return true;
    const prefs = this.settingsStore.getSettings().notifications;
    if (!prefs.telegramEnabled) return false;
    if (eventType === 'NEW_SIGNAL') return prefs.newSignal;
    if (eventType === 'EP_HIT') return prefs.epHit;
    if (eventType === 'SL_HIT') return prefs.slHit;
    if (eventType === 'TP_HIT') return prefs.tpHit;
    return prefs.report6h;
  }

  private isInAppEnabled(): boolean {
    if (!this.settingsStore) return true;
    return this.settingsStore.getSettings().notifications.inAppEnabled;
  }

  private getEffectiveAllocatedMarginUsd(override?: number): number {
    if (typeof override === 'number' && Number.isFinite(override) && override >= 10) {
      return override;
    }
    if (this.settingsStore) {
      return this.settingsStore.getSettings().allocatedMarginUsd;
    }
    return this.defaultAllocatedMarginUsd;
  }

  onUpdate(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitUpdate(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  getTelegramStatus(): { configured: boolean; status: 'CONFIGURED' | 'NOT_CONFIGURED' } {
    const creds = this.resolveTelegramCredentials();
    return {
      configured: creds.configured && creds.enabled,
      status: creds.configured && creds.enabled ? 'CONFIGURED' : 'NOT_CONFIGURED',
    };
  }

  async sendTestTelegramNotification(): Promise<{
    status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'DISABLED';
    messageId?: string;
    error?: string;
    timestampMs: number;
  }> {
    const timestampMs = Date.now();
    const creds = this.resolveTelegramCredentials();
    if (!creds.configured) {
      return {
        status: 'NOT_CONFIGURED',
        error: 'Telegram Bot Token and Chat ID are not configured.',
        timestampMs,
      };
    }
    if (!creds.enabled) {
      return {
        status: 'DISABLED',
        error: 'Telegram notifications are disabled in Settings.',
        timestampMs,
      };
    }
    const text = [
      'ASRAFUL DELTARIVER — TEST NOTIFICATION',
      'Status: Connected & operational',
      `Time: ${formatBangladeshTime(timestampMs)}`,
      'Policy: -6% SL / +12% TP Margin · Auto-Execution OFF',
    ].join('\n');
    const res = this.telegramSenderOverride
      ? await this.telegramSenderOverride(text)
      : await sendTelegramBotMessage(creds.botToken, creds.chatId, text);
    if (res.ok) {
      return { status: 'SENT', messageId: res.messageId, timestampMs };
    }
    return { status: 'FAILED', error: res.error, timestampMs };
  }

  startScheduler(intervalMs = 60_000): void {
    if (this.schedulerTimer) return;
    // Recover/check completed window on boot without duplicating already persisted reports
    void this.checkAndSendScheduledReports(Date.now());
    this.schedulerTimer = setInterval(() => {
      const now = Date.now();
      void this.checkAndSendScheduledReports(now);
      void this.retryFailedTelegramNotifications(now);
    }, intervalMs);
  }

  stopScheduler(): void {
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  private async dispatchTelegram(text: string, eventType?: NotificationEventType): Promise<{
    telegramStatus: TelegramDeliveryStatus;
    telegramAttempts: number;
    telegramMessageId: string | null;
    telegramLastError: string | null;
    telegramNextRetryAtMs: number | null;
  }> {
    const creds = this.resolveTelegramCredentials();
    if (!creds.configured || !creds.enabled || (eventType && !this.isEventTelegramEnabled(eventType))) {
      return {
        telegramStatus: 'NOT_CONFIGURED',
        telegramAttempts: 0,
        telegramMessageId: null,
        telegramLastError: null,
        telegramNextRetryAtMs: null,
      };
    }

    const res = this.telegramSenderOverride
      ? await this.telegramSenderOverride(text)
      : await sendTelegramBotMessage(creds.botToken, creds.chatId, text);

    if (res.ok) {
      return {
        telegramStatus: 'SENT',
        telegramAttempts: 1,
        telegramMessageId: res.messageId,
        telegramLastError: null,
        telegramNextRetryAtMs: null,
      };
    }

    return {
      telegramStatus: 'FAILED',
      telegramAttempts: 1,
      telegramMessageId: null,
      telegramLastError: res.error,
      telegramNextRetryAtMs: Date.now() + 15_000,
    };
  }

  private async createAndSendNotification(params: {
    dedupKey: string;
    eventType: SignalNotificationRecord['eventType'];
    signalId: string | null;
    symbol: string;
    title: string;
    message: string;
    payload: Record<string, unknown>;
    nowMs: number;
  }): Promise<SignalNotificationRecord | null> {
    const tgAllowed =
      this.getTelegramStatus().configured && this.isEventTelegramEnabled(params.eventType);
    const initial: SignalNotificationRecord = {
      id: `NTF-${params.eventType}-${params.nowMs}-${Math.random().toString(36).slice(2, 6)}`,
      dedupKey: params.dedupKey,
      eventType: params.eventType,
      signalId: params.signalId,
      symbol: params.symbol,
      title: params.title,
      message: params.message,
      payload: params.payload,
      inAppDelivered: this.isInAppEnabled(),
      telegramStatus: tgAllowed ? 'PENDING' : 'NOT_CONFIGURED',
      telegramAttempts: 0,
      telegramMessageId: null,
      telegramLastError: null,
      telegramNextRetryAtMs: null,
      createdAtMs: params.nowMs,
      updatedAtMs: params.nowMs,
    };

    const { inserted, record } = await this.persistence.insertNotificationIfAbsent(initial);
    if (!inserted) {
      return null;
    }

    const delivery = await this.dispatchTelegram(record.message, params.eventType);
    const updated: SignalNotificationRecord = {
      ...record,
      telegramStatus: delivery.telegramStatus,
      telegramAttempts: delivery.telegramAttempts,
      telegramMessageId: delivery.telegramMessageId,
      telegramLastError: delivery.telegramLastError,
      telegramNextRetryAtMs: delivery.telegramNextRetryAtMs,
      updatedAtMs: Date.now(),
    };
    await this.persistence.updateNotificationDelivery(updated);
    await this.persistence.logSystemEvent(
      'notifications',
      delivery.telegramStatus === 'FAILED' ? 'WARN' : 'INFO',
      `${params.eventType} ${params.symbol} notification recorded (Telegram: ${delivery.telegramStatus})`,
      { signalId: params.signalId, dedupKey: params.dedupKey, error: delivery.telegramLastError }
    );
    this.emitUpdate();
    return updated;
  }

  async registerValidatedSignal(
    signal: ShortSignalCandidate,
    options?: { allocatedMarginUsd?: number; nowMs?: number }
  ): Promise<{ tracked: TrackedSignalLifecycle | null; notification: SignalNotificationRecord | null }> {
    if (signal.status !== 'VALIDATED' || signal.direction !== 'SHORT') {
      return { tracked: null, notification: null };
    }

    const existing = (await this.persistence.getTrackedSignals(500)).find(
      (s) => s.signalId === signal.id
    );
    if (existing) {
      return { tracked: existing, notification: null };
    }

    const nowMs = options?.nowMs ?? signal.createdAtMs ?? Date.now();
    const zoneLow = signal.entryZone?.low ?? Number((signal.entryPrice * 0.999).toFixed(4));
    const zoneHigh = signal.entryZone?.high ?? Number((signal.entryPrice * 1.0015).toFixed(4));

    const tracked: TrackedSignalLifecycle = {
      signalId: signal.id,
      exchange: signal.exchange,
      sourceExchange: signal.sourceExchange,
      symbol: signal.symbol,
      timeframe: signal.timeframe,
      direction: 'SHORT',
      strategyVersion: signal.strategyVersion ?? 'SHORT-15M1H-V1',
      compositeScore: signal.compositeScore,
      entryPrice: signal.entryPrice,
      entryZoneLow: Math.min(zoneLow, zoneHigh),
      entryZoneHigh: Math.max(zoneLow, zoneHigh),
      stopLoss: signal.stopLoss,
      takeProfit1: signal.takeProfit1,
      recommendedLeverage: Math.min(15, Math.max(1, signal.recommendedLeverage)),
      allocatedMarginUsd: this.getEffectiveAllocatedMarginUsd(options?.allocatedMarginUsd),
      status: 'PENDING',
      epHitAtMs: null,
      epHitPrice: null,
      closedAtMs: null,
      exitPrice: null,
      netPnlUsd: 0,
      netMarginPnlPct: 0,
      feesUsd: 0,
      slippageUsd: 0,
      fundingUsd: 0,
      paperTradeId: null,
      createdAtMs: signal.createdAtMs,
      updatedAtMs: nowMs,
    };

    await this.persistence.upsertTrackedSignal(tracked);

    const notification = await this.createAndSendNotification({
      dedupKey: `SIGNAL_CREATED:${signal.id}`,
      eventType: 'NEW_SIGNAL',
      signalId: signal.id,
      symbol: signal.symbol,
      title: `NEW SHORT SIGNAL · ${signal.symbol} (${signal.timeframe})`,
      message: formatNewSignalMessage(signal),
      payload: {
        signalId: signal.id,
        symbol: signal.symbol,
        sourceExchange: signal.sourceExchange ?? signal.exchange,
        direction: signal.direction,
        entryPrice: signal.entryPrice,
        entryZone: { low: tracked.entryZoneLow, high: tracked.entryZoneHigh },
        stopLoss: signal.stopLoss,
        takeProfit1: signal.takeProfit1,
        takeProfit2: signal.takeProfit2,
        timeframe: signal.timeframe,
        score: signal.compositeScore,
        confidence: signal.calibratedConfidencePct ?? signal.compositeScore,
        createdAtMs: signal.createdAtMs,
        createdAtBdt: formatBangladeshTime(signal.createdAtMs),
      },
      nowMs,
    });

    return { tracked, notification };
  }

  async linkPaperTrade(trade: PaperTradeRecord): Promise<void> {
    const trackedList = await this.persistence.getTrackedSignals(500);
    const match = trackedList.find((s) => s.signalId === trade.signalId);
    if (!match) return;
    const allocatedMarginUsd = Number((trade.sizeUsd / Math.max(1, trade.leverage)).toFixed(2));
    await this.persistence.upsertTrackedSignal({
      ...match,
      entryPrice: trade.entryPrice,
      recommendedLeverage: trade.leverage,
      allocatedMarginUsd,
      paperTradeId: trade.id,
      updatedAtMs: Date.now(),
    });
    this.emitUpdate();
  }

  async processMarketTick(
    priceByKey: Record<string, number>,
    hlByKey?: Record<string, { high: number; low: number }>,
    nowMs = Date.now()
  ): Promise<{
    epHits: SignalNotificationRecord[];
    slHits: SignalNotificationRecord[];
    tpHits: SignalNotificationRecord[];
  }> {
    if (this.processingTick) {
      return { epHits: [], slHits: [], tpHits: [] };
    }
    this.processingTick = true;

    const epHits: SignalNotificationRecord[] = [];
    const slHits: SignalNotificationRecord[] = [];
    const tpHits: SignalNotificationRecord[] = [];

    try {
      const trackedList = await this.persistence.getTrackedSignals(500);
      const pending = trackedList.filter((s) => s.status === 'PENDING');
      if (pending.length === 0) {
        return { epHits, slHits, tpHits };
      }

      const paperTrades = await this.persistence.getPaperTrades();
      const paperAccount =
        paperTrades.some((pt) => pt.status === 'OPEN')
          ? await this.persistence.getOrCreatePaperAccount(DEFAULT_PAPER_BALANCE_USD)
          : null;
      let workingPaperTrades = [...paperTrades];

      for (const item of pending) {
        const key = `${item.exchange}:${item.symbol}`;
        const livePrice = priceByKey[key] ?? priceByKey[item.symbol];
        const hl = hlByKey?.[key] ?? hlByKey?.[item.symbol];
        if ((!livePrice || livePrice <= 0) && !hl) continue;

        const currentPrice = livePrice && livePrice > 0 ? livePrice : hl!.low;
        const barHigh = hl ? Math.max(hl.high, currentPrice) : currentPrice;
        const barLow = hl ? Math.min(hl.low, currentPrice) : currentPrice;

        let working: TrackedSignalLifecycle = { ...item };

        // 1. EP HIT Detection (once per signal; NEVER closes the trade or alters SL/TP)
        if (working.epHitAtMs === null) {
          const enteredZone =
            barHigh >= working.entryZoneLow && barLow <= working.entryZoneHigh;
          if (enteredZone) {
            const detectedPrice =
              currentPrice >= working.entryZoneLow && currentPrice <= working.entryZoneHigh
                ? currentPrice
                : Number(
                    Math.min(
                      working.entryZoneHigh,
                      Math.max(working.entryZoneLow, currentPrice)
                    ).toFixed(4)
                  );
            working.epHitAtMs = nowMs;
            working.epHitPrice = detectedPrice;
            working.updatedAtMs = nowMs;
            await this.persistence.upsertTrackedSignal(working);

            const epNtf = await this.createAndSendNotification({
              dedupKey: `EP_HIT:${working.signalId}`,
              eventType: 'EP_HIT',
              signalId: working.signalId,
              symbol: working.symbol,
              title: `EP HIT · ${working.symbol}`,
              message: formatEpHitMessage({
                signalId: working.signalId,
                symbol: working.symbol,
                detectedPrice,
                entryZoneLow: working.entryZoneLow,
                entryZoneHigh: working.entryZoneHigh,
                timestampMs: nowMs,
              }),
              payload: {
                signalId: working.signalId,
                symbol: working.symbol,
                detectedPrice,
                entryZoneLow: working.entryZoneLow,
                entryZoneHigh: working.entryZoneHigh,
                timestampMs: nowMs,
                timestampBdt: formatBangladeshTime(nowMs),
              },
              nowMs,
            });
            if (epNtf) epHits.push(epNtf);
          }
        }

        // 2. SL HIT (-6% net margin) vs TP HIT (+12% net margin), evaluated conservatively (SL first)
        const holdingMs = Math.max(0, nowMs - (working.epHitAtMs ?? working.createdAtMs));
        const adverseEval = computeShortMarginPnl({
          entryPrice: working.entryPrice,
          marketPrice: barHigh,
          leverage: working.recommendedLeverage,
          allocatedMarginUsd: working.allocatedMarginUsd,
          holdingDurationMs: holdingMs,
        });

        if (adverseEval.netMarginPnlPct <= MARGIN_SL_LOSS_THRESHOLD_PCT) {
          working = {
            ...working,
            status: 'SL_HIT',
            closedAtMs: nowMs,
            exitPrice: barHigh,
            netPnlUsd: adverseEval.netPnlUsd,
            netMarginPnlPct: adverseEval.netMarginPnlPct,
            feesUsd: adverseEval.feesUsd,
            slippageUsd: adverseEval.slippageUsd,
            fundingUsd: adverseEval.fundingUsd,
            updatedAtMs: nowMs,
          };
          await this.persistence.upsertTrackedSignal(working);

          // Close linked open paper trade cleanly if present
          const openPaper = workingPaperTrades.find(
            (pt) => pt.status === 'OPEN' && pt.signalId === working.signalId
          );
          if (openPaper && paperAccount) {
            const closedRes = closePaperTradeManual(
              paperAccount,
              workingPaperTrades,
              openPaper.id,
              barHigh,
              4,
              2,
              nowMs,
              'SL_HIT_-6PCT_MARGIN'
            );
            workingPaperTrades = workingPaperTrades.map((pt) =>
              pt.id === openPaper.id ? closedRes.closedTrade : pt
            );
            await this.persistence.upsertPaperTrade(closedRes.closedTrade);
            await this.persistence.savePaperAccount(closedRes.account);
          }

          const slNtf = await this.createAndSendNotification({
            dedupKey: `SL_HIT:${working.signalId}`,
            eventType: 'SL_HIT',
            signalId: working.signalId,
            symbol: working.symbol,
            title: `SL HIT / CLOSED · ${working.symbol}`,
            message: formatCloseHitMessage({
              kind: 'SL_HIT',
              signalId: working.signalId,
              symbol: working.symbol,
              entryPrice: working.entryPrice,
              exitPrice: barHigh,
              netPnlUsd: adverseEval.netPnlUsd,
              netMarginPnlPct: adverseEval.netMarginPnlPct,
              timestampMs: nowMs,
            }),
            payload: {
              signalId: working.signalId,
              symbol: working.symbol,
              entryPrice: working.entryPrice,
              exitPrice: barHigh,
              netPnlUsd: adverseEval.netPnlUsd,
              netMarginPnlPct: adverseEval.netMarginPnlPct,
              feesUsd: adverseEval.feesUsd,
              slippageUsd: adverseEval.slippageUsd,
              fundingUsd: adverseEval.fundingUsd,
              timestampMs: nowMs,
              timestampBdt: formatBangladeshTime(nowMs),
            },
            nowMs,
          });
          if (slNtf) slHits.push(slNtf);
          continue;
        }

        const favorableEval = computeShortMarginPnl({
          entryPrice: working.entryPrice,
          marketPrice: barLow,
          leverage: working.recommendedLeverage,
          allocatedMarginUsd: working.allocatedMarginUsd,
          holdingDurationMs: holdingMs,
        });

        if (favorableEval.netMarginPnlPct >= MARGIN_TP_PROFIT_THRESHOLD_PCT) {
          working = {
            ...working,
            status: 'TP_HIT',
            closedAtMs: nowMs,
            exitPrice: barLow,
            netPnlUsd: favorableEval.netPnlUsd,
            netMarginPnlPct: favorableEval.netMarginPnlPct,
            feesUsd: favorableEval.feesUsd,
            slippageUsd: favorableEval.slippageUsd,
            fundingUsd: favorableEval.fundingUsd,
            updatedAtMs: nowMs,
          };
          await this.persistence.upsertTrackedSignal(working);

          const openPaper = workingPaperTrades.find(
            (pt) => pt.status === 'OPEN' && pt.signalId === working.signalId
          );
          if (openPaper && paperAccount) {
            const closedRes = closePaperTradeManual(
              paperAccount,
              workingPaperTrades,
              openPaper.id,
              barLow,
              4,
              2,
              nowMs,
              'TP_HIT_+12PCT_MARGIN'
            );
            workingPaperTrades = workingPaperTrades.map((pt) =>
              pt.id === openPaper.id ? closedRes.closedTrade : pt
            );
            await this.persistence.upsertPaperTrade(closedRes.closedTrade);
            await this.persistence.savePaperAccount(closedRes.account);
          }

          const tpNtf = await this.createAndSendNotification({
            dedupKey: `TP_HIT:${working.signalId}`,
            eventType: 'TP_HIT',
            signalId: working.signalId,
            symbol: working.symbol,
            title: `TP HIT / CLOSED · ${working.symbol}`,
            message: formatCloseHitMessage({
              kind: 'TP_HIT',
              signalId: working.signalId,
              symbol: working.symbol,
              entryPrice: working.entryPrice,
              exitPrice: barLow,
              netPnlUsd: favorableEval.netPnlUsd,
              netMarginPnlPct: favorableEval.netMarginPnlPct,
              timestampMs: nowMs,
            }),
            payload: {
              signalId: working.signalId,
              symbol: working.symbol,
              entryPrice: working.entryPrice,
              exitPrice: barLow,
              netPnlUsd: favorableEval.netPnlUsd,
              netMarginPnlPct: favorableEval.netMarginPnlPct,
              feesUsd: favorableEval.feesUsd,
              slippageUsd: favorableEval.slippageUsd,
              fundingUsd: favorableEval.fundingUsd,
              timestampMs: nowMs,
              timestampBdt: formatBangladeshTime(nowMs),
            },
            nowMs,
          });
          if (tpNtf) tpHits.push(tpNtf);
          continue;
        }

        // Update live mark PnL snapshot while PENDING
        const markEval = computeShortMarginPnl({
          entryPrice: working.entryPrice,
          marketPrice: currentPrice,
          leverage: working.recommendedLeverage,
          allocatedMarginUsd: working.allocatedMarginUsd,
          holdingDurationMs: holdingMs,
        });
        if (Math.abs(markEval.netMarginPnlPct - working.netMarginPnlPct) >= 0.05) {
          await this.persistence.upsertTrackedSignal({
            ...working,
            netPnlUsd: markEval.netPnlUsd,
            netMarginPnlPct: markEval.netMarginPnlPct,
            feesUsd: markEval.feesUsd,
            slippageUsd: markEval.slippageUsd,
            fundingUsd: markEval.fundingUsd,
            updatedAtMs: nowMs,
          });
        }
      }
    } finally {
      this.processingTick = false;
    }

    return { epHits, slHits, tpHits };
  }

  async generate6HourReportForWindow(params: {
    periodStartMs: number;
    periodEndMs: number;
    periodKey?: string;
    periodLabelBdt?: string;
    nowMs?: number;
  }): Promise<{ created: boolean; report: SixHourPerformanceReportRecord }> {
    const nowMs = params.nowMs ?? Date.now();
    const periodKey = params.periodKey ?? `${params.periodStartMs}-${params.periodEndMs}`;
    const periodLabelBdt =
      params.periodLabelBdt ??
      `${formatBangladeshShort(params.periodStartMs)} - ${formatBangladeshShort(params.periodEndMs)}`;

    const tracked = await this.persistence.getTrackedSignals(500);
    const metrics = compute6HourReportMetrics(tracked, params.periodStartMs, params.periodEndMs);
    const reportText = format6HourReportText({
      periodLabelBdt,
      ...metrics,
    });

    const initial: SixHourPerformanceReportRecord = {
      id: `RPT6H-${periodKey}`,
      periodKey,
      periodStartMs: params.periodStartMs,
      periodEndMs: params.periodEndMs,
      periodLabelBdt,
      totalSignals: metrics.totalSignals,
      epHitCount: metrics.epHitCount,
      slHitCount: metrics.slHitCount,
      tpHitCount: metrics.tpHitCount,
      pendingCount: metrics.pendingCount,
      winRatePct: metrics.winRatePct,
      reportText,
      telegramStatus: this.getTelegramStatus().configured ? 'PENDING' : 'NOT_CONFIGURED',
      telegramAttempts: 0,
      telegramLastError: null,
      createdAtMs: nowMs,
    };

    const { inserted, record } = await this.persistence.insert6HourReportIfAbsent(initial);
    if (!inserted) {
      return { created: false, report: record };
    }

    const ntf = await this.createAndSendNotification({
      dedupKey: `REPORT_6H:${periodKey}`,
      eventType: 'REPORT_6H',
      signalId: null,
      symbol: 'ALL',
      title: `6-Hour Report (${periodLabelBdt})`,
      message: reportText,
      payload: {
        periodKey,
        periodStartMs: params.periodStartMs,
        periodEndMs: params.periodEndMs,
        periodLabelBdt,
        ...metrics,
      },
      nowMs,
    });

    const finalReport: SixHourPerformanceReportRecord = {
      ...record,
      telegramStatus: ntf?.telegramStatus ?? record.telegramStatus,
      telegramAttempts: ntf?.telegramAttempts ?? record.telegramAttempts,
      telegramLastError: ntf?.telegramLastError ?? record.telegramLastError,
    };
    await this.persistence.update6HourReportDelivery(finalReport);
    this.emitUpdate();
    return { created: true, report: finalReport };
  }

  async checkAndSendScheduledReports(nowMs = Date.now()): Promise<{
    created: boolean;
    report: SixHourPerformanceReportRecord;
  }> {
    const win = getCompleted6HourWindow(nowMs);
    return this.generate6HourReportForWindow({
      periodStartMs: win.periodStartMs,
      periodEndMs: win.periodEndMs,
      periodKey: win.periodKey,
      periodLabelBdt: win.periodLabelBdt,
      nowMs,
    });
  }

  async retryFailedTelegramNotifications(nowMs = Date.now(), force = false): Promise<{
    attempted: number;
    succeeded: number;
    failed: number;
  }> {
    const creds = this.resolveTelegramCredentials();
    if (!creds.configured || !creds.enabled) {
      return { attempted: 0, succeeded: 0, failed: 0 };
    }

    const all = await this.persistence.getNotifications(200);
    const due = all.filter(
      (n) =>
        (n.telegramStatus === 'FAILED' || n.telegramStatus === 'PENDING') &&
        n.telegramAttempts < MAX_TELEGRAM_RETRY_ATTEMPTS &&
        (force || n.telegramNextRetryAtMs === null || n.telegramNextRetryAtMs <= nowMs)
    );

    let attempted = 0;
    let succeeded = 0;
    let failed = 0;

    for (const item of due) {
      attempted += 1;
      const res = this.telegramSenderOverride
        ? await this.telegramSenderOverride(item.message)
        : await sendTelegramBotMessage(creds.botToken, creds.chatId, item.message);

      const attempts = item.telegramAttempts + 1;
      if (res.ok) {
        succeeded += 1;
        await this.persistence.updateNotificationDelivery({
          ...item,
          telegramStatus: 'SENT',
          telegramAttempts: attempts,
          telegramMessageId: res.messageId,
          telegramLastError: null,
          telegramNextRetryAtMs: null,
          updatedAtMs: nowMs,
        });
        if (item.eventType === 'REPORT_6H' && typeof item.payload.periodKey === 'string') {
          const rpt = (await this.persistence.get6HourReports(200)).find(
            (r) => r.periodKey === item.payload.periodKey
          );
          if (rpt) {
            await this.persistence.update6HourReportDelivery({
              ...rpt,
              telegramStatus: 'SENT',
              telegramAttempts: attempts,
              telegramLastError: null,
            });
          }
        }
      } else {
        failed += 1;
        const backoffMs = 15_000 * Math.pow(2, Math.min(4, attempts - 1));
        await this.persistence.updateNotificationDelivery({
          ...item,
          telegramStatus: 'FAILED',
          telegramAttempts: attempts,
          telegramLastError: res.error,
          telegramNextRetryAtMs: nowMs + backoffMs,
          updatedAtMs: nowMs,
        });
        if (item.eventType === 'REPORT_6H' && typeof item.payload.periodKey === 'string') {
          const rpt = (await this.persistence.get6HourReports(200)).find(
            (r) => r.periodKey === item.payload.periodKey
          );
          if (rpt) {
            await this.persistence.update6HourReportDelivery({
              ...rpt,
              telegramStatus: 'FAILED',
              telegramAttempts: attempts,
              telegramLastError: res.error,
            });
          }
        }
      }
    }

    if (attempted > 0) {
      this.emitUpdate();
    }

    return { attempted, succeeded, failed };
  }
}
