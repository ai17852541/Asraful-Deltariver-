import fs from 'fs';
import path from 'path';
import type {
  NotificationPreferencesConfig,
  ScannerConfigSettings,
  ScannerExchangeCode,
} from '../../src/types/trading.ts';

export interface CustomExchangeConfig {
  code: string;
  displayName: string;
  wsEndpoint: string;
  enabled: boolean;
}

export interface PersistedAppSettings {
  telegramEnabled: boolean;
  notifications: NotificationPreferencesConfig;
  allocatedMarginUsd: number;
  customExchanges: CustomExchangeConfig[];
  scanner: ScannerConfigSettings;
}

export const DEFAULT_SCANNER_CONFIG: ScannerConfigSettings = {
  enabled: true,
  enabledExchanges: {
    BINANCE_FUTURES: true,
    BYBIT_PERP: true,
    OKX_SWAP: true,
    BITGET_FUTURES: true,
    GATEIO_FUTURES: true,
    BINGX_SWAP: true,
  },
  minVolumeUsd24h: 1_000_000,
  minLiquidityUsd: 100_000,
  workerLimit: 4,
  maxFreshnessMs: 120_000,
  scanIntervalMs: 180_000,
  universeRefreshIntervalMs: 1_800_000,
  maxSymbolsPerExchangeCycle: 8,
};

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferencesConfig = {
  newSignal: true,
  epHit: true,
  slHit: true,
  tpHit: true,
  report6h: true,
  inAppEnabled: true,
  telegramEnabled: true,
};

export const DEFAULT_APP_SETTINGS: PersistedAppSettings = {
  telegramEnabled: true,
  notifications: { ...DEFAULT_NOTIFICATION_PREFERENCES },
  allocatedMarginUsd: 1000,
  customExchanges: [],
  scanner: {
    ...DEFAULT_SCANNER_CONFIG,
    enabledExchanges: { ...DEFAULT_SCANNER_CONFIG.enabledExchanges },
  },
};

export function maskChatId(chatId: string): string {
  const clean = chatId.trim();
  if (!clean) return '';
  if (clean.length <= 4) return '****';
  return `${clean.slice(0, 2)}${'*'.repeat(Math.max(2, clean.length - 4))}${clean.slice(-2)}`;
}

export class AppSettingsStore {
  private readonly filePath: string | null;
  private settings: PersistedAppSettings;
  // Runtime-only Telegram credentials override (never written to disk in plain JSON or returned to client)
  private runtimeBotToken: string | null = null;
  private runtimeChatId: string | null = null;

  constructor(options?: { persistToDisk?: boolean; storageDir?: string }) {
    this.settings = {
      ...DEFAULT_APP_SETTINGS,
      notifications: { ...DEFAULT_NOTIFICATION_PREFERENCES },
      customExchanges: [],
      scanner: {
        ...DEFAULT_SCANNER_CONFIG,
        enabledExchanges: { ...DEFAULT_SCANNER_CONFIG.enabledExchanges },
      },
    };

    if (options?.persistToDisk !== false) {
      const baseDir = options?.storageDir
        ? path.resolve(options.storageDir)
        : path.resolve(process.cwd(), 'data');
      const resolved = path.resolve(baseDir, 'app-settings.json');
      if (resolved.startsWith(baseDir + path.sep)) {
        this.filePath = resolved;
        this.loadFromDisk(baseDir, resolved);
      } else {
        this.filePath = null;
      }
    } else {
      this.filePath = null;
    }
  }

  private loadFromDisk(baseDir: string, resolved: string): void {
    try {
      if (!fs.existsSync(baseDir)) {
        fs.mkdirSync(baseDir, { recursive: true });
      }
      if (!fs.existsSync(resolved)) return;
      const raw = JSON.parse(fs.readFileSync(resolved, 'utf-8')) as Partial<PersistedAppSettings>;
      if (typeof raw.telegramEnabled === 'boolean') {
        this.settings.telegramEnabled = raw.telegramEnabled;
      }
      if (raw.notifications && typeof raw.notifications === 'object') {
        this.settings.notifications = {
          newSignal: raw.notifications.newSignal !== false,
          epHit: raw.notifications.epHit !== false,
          slHit: raw.notifications.slHit !== false,
          tpHit: raw.notifications.tpHit !== false,
          report6h: raw.notifications.report6h !== false,
          inAppEnabled: raw.notifications.inAppEnabled !== false,
          telegramEnabled: raw.notifications.telegramEnabled !== false,
        };
      }
      if (
        typeof raw.allocatedMarginUsd === 'number' &&
        Number.isFinite(raw.allocatedMarginUsd) &&
        raw.allocatedMarginUsd >= 10
      ) {
        this.settings.allocatedMarginUsd = Math.round(raw.allocatedMarginUsd);
      }
      if (Array.isArray(raw.customExchanges)) {
        this.settings.customExchanges = raw.customExchanges
          .filter(
            (e): e is CustomExchangeConfig =>
              Boolean(e) &&
              typeof e.code === 'string' &&
              typeof e.displayName === 'string' &&
              typeof e.wsEndpoint === 'string'
          )
          .slice(0, 20);
      }
      if (raw.scanner && typeof raw.scanner === 'object') {
        const s = raw.scanner as Partial<ScannerConfigSettings>;
        const ex = (s.enabledExchanges ?? {}) as Partial<Record<ScannerExchangeCode, boolean>>;
        this.settings.scanner = {
          enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULT_SCANNER_CONFIG.enabled,
          enabledExchanges: {
            BINANCE_FUTURES: ex.BINANCE_FUTURES !== false,
            BYBIT_PERP: ex.BYBIT_PERP !== false,
            OKX_SWAP: ex.OKX_SWAP !== false,
            BITGET_FUTURES: ex.BITGET_FUTURES !== false,
            GATEIO_FUTURES: ex.GATEIO_FUTURES !== false,
            BINGX_SWAP: ex.BINGX_SWAP !== false,
          },
          minVolumeUsd24h:
            typeof s.minVolumeUsd24h === 'number' && Number.isFinite(s.minVolumeUsd24h) && s.minVolumeUsd24h >= 0
              ? s.minVolumeUsd24h
              : DEFAULT_SCANNER_CONFIG.minVolumeUsd24h,
          minLiquidityUsd:
            typeof s.minLiquidityUsd === 'number' && Number.isFinite(s.minLiquidityUsd) && s.minLiquidityUsd >= 0
              ? s.minLiquidityUsd
              : DEFAULT_SCANNER_CONFIG.minLiquidityUsd,
          workerLimit:
            typeof s.workerLimit === 'number' && Number.isFinite(s.workerLimit)
              ? Math.max(1, Math.min(12, Math.round(s.workerLimit)))
              : DEFAULT_SCANNER_CONFIG.workerLimit,
          maxFreshnessMs:
            typeof s.maxFreshnessMs === 'number' && Number.isFinite(s.maxFreshnessMs)
              ? Math.max(15_000, Math.min(900_000, Math.round(s.maxFreshnessMs)))
              : DEFAULT_SCANNER_CONFIG.maxFreshnessMs,
          scanIntervalMs:
            typeof s.scanIntervalMs === 'number' && Number.isFinite(s.scanIntervalMs)
              ? Math.max(30_000, Math.min(3_600_000, Math.round(s.scanIntervalMs)))
              : DEFAULT_SCANNER_CONFIG.scanIntervalMs,
          universeRefreshIntervalMs:
            typeof s.universeRefreshIntervalMs === 'number' && Number.isFinite(s.universeRefreshIntervalMs)
              ? Math.max(60_000, Math.min(21_600_000, Math.round(s.universeRefreshIntervalMs)))
              : DEFAULT_SCANNER_CONFIG.universeRefreshIntervalMs,
          maxSymbolsPerExchangeCycle:
            typeof s.maxSymbolsPerExchangeCycle === 'number' && Number.isFinite(s.maxSymbolsPerExchangeCycle)
              ? Math.max(1, Math.min(40, Math.round(s.maxSymbolsPerExchangeCycle)))
              : DEFAULT_SCANNER_CONFIG.maxSymbolsPerExchangeCycle,
        };
      }
    } catch {
      // Ignore invalid settings file and use defaults
    }
  }

  private persistSync(): void {
    if (!this.filePath) return;
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`;
    try {
      const fd = fs.openSync(tmpPath, 'w');
      try {
        fs.writeFileSync(fd, JSON.stringify(this.settings, null, 2), 'utf-8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, this.filePath);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  getSettings(): PersistedAppSettings {
    return {
      ...this.settings,
      notifications: { ...this.settings.notifications },
      customExchanges: this.settings.customExchanges.map((c) => ({ ...c })),
      scanner: {
        ...this.settings.scanner,
        enabledExchanges: { ...this.settings.scanner.enabledExchanges },
      },
    };
  }

  getTelegramCredentials(): {
    configured: boolean;
    enabled: boolean;
    botToken: string;
    chatId: string;
    chatIdMasked: string;
  } {
    const botToken = (this.runtimeBotToken ?? process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
    const chatId = (this.runtimeChatId ?? process.env.TELEGRAM_CHAT_ID ?? '').trim();
    const configured = Boolean(botToken && chatId);
    const enabled = this.settings.telegramEnabled && this.settings.notifications.telegramEnabled;
    return {
      configured,
      enabled,
      botToken,
      chatId,
      chatIdMasked: maskChatId(chatId),
    };
  }

  updateTelegramConfig(patch: {
    botToken?: string;
    chatId?: string;
    enabled?: boolean;
  }): void {
    if (typeof patch.botToken === 'string') {
      const clean = patch.botToken.trim();
      if (clean.length > 0) {
        this.runtimeBotToken = clean;
      }
    }
    if (typeof patch.chatId === 'string') {
      const clean = patch.chatId.trim();
      if (clean.length > 0) {
        this.runtimeChatId = clean;
      }
    }
    if (typeof patch.enabled === 'boolean') {
      this.settings.telegramEnabled = patch.enabled;
      this.settings.notifications.telegramEnabled = patch.enabled;
    }
    this.persistSync();
  }

  updateNotificationPreferences(patch: Partial<NotificationPreferencesConfig>): NotificationPreferencesConfig {
    const next: NotificationPreferencesConfig = {
      newSignal: typeof patch.newSignal === 'boolean' ? patch.newSignal : this.settings.notifications.newSignal,
      epHit: typeof patch.epHit === 'boolean' ? patch.epHit : this.settings.notifications.epHit,
      slHit: typeof patch.slHit === 'boolean' ? patch.slHit : this.settings.notifications.slHit,
      tpHit: typeof patch.tpHit === 'boolean' ? patch.tpHit : this.settings.notifications.tpHit,
      report6h: typeof patch.report6h === 'boolean' ? patch.report6h : this.settings.notifications.report6h,
      inAppEnabled: typeof patch.inAppEnabled === 'boolean' ? patch.inAppEnabled : this.settings.notifications.inAppEnabled,
      telegramEnabled:
        typeof patch.telegramEnabled === 'boolean'
          ? patch.telegramEnabled
          : this.settings.notifications.telegramEnabled,
    };
    this.settings.notifications = next;
    if (typeof patch.telegramEnabled === 'boolean') {
      this.settings.telegramEnabled = patch.telegramEnabled;
    }
    this.persistSync();
    return { ...next };
  }

  updateAllocatedMarginUsd(amount: number): number {
    const clamped = Math.max(10, Math.min(1_000_000, Math.round(amount)));
    this.settings.allocatedMarginUsd = clamped;
    this.persistSync();
    return clamped;
  }

  addCustomExchange(entry: { code: string; displayName: string; wsEndpoint: string }): CustomExchangeConfig {
    const cleanCode = entry.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 24);
    const cleanName = entry.displayName.trim().slice(0, 48);
    const cleanUrl = entry.wsEndpoint.trim();
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
      throw new Error('WebSocket endpoint must use wss:// or ws://');
    }
    if (!cleanCode || !cleanName) {
      throw new Error('Exchange code and display name are required.');
    }

    const reserved = new Set(['BINANCE_FUTURES', 'BYBIT_PERP', 'OKX_SWAP', 'BITGET_FUTURES', 'GATEIO_FUTURES', 'BINGX_SWAP']);
    if (reserved.has(cleanCode)) {
      throw new Error(`Exchange ${cleanCode} already exists in the built-in catalog.`);
    }

    const existingIdx = this.settings.customExchanges.findIndex((e) => e.code === cleanCode);
    const record: CustomExchangeConfig = {
      code: cleanCode,
      displayName: cleanName,
      wsEndpoint: cleanUrl,
      enabled: false,
    };
    if (existingIdx >= 0) {
      this.settings.customExchanges[existingIdx] = record;
    } else {
      this.settings.customExchanges.push(record);
    }
    this.settings.customExchanges = this.settings.customExchanges.slice(0, 20);
    this.persistSync();
    return { ...record };
  }

  getScannerConfig(): ScannerConfigSettings {
    return {
      ...this.settings.scanner,
      enabledExchanges: { ...this.settings.scanner.enabledExchanges },
    };
  }

  updateScannerConfig(patch: Partial<ScannerConfigSettings>): ScannerConfigSettings {
    const cur = this.settings.scanner;
    const nextEx = patch.enabledExchanges
      ? {
          BINANCE_FUTURES:
            typeof patch.enabledExchanges.BINANCE_FUTURES === 'boolean'
              ? patch.enabledExchanges.BINANCE_FUTURES
              : cur.enabledExchanges.BINANCE_FUTURES,
          BYBIT_PERP:
            typeof patch.enabledExchanges.BYBIT_PERP === 'boolean'
              ? patch.enabledExchanges.BYBIT_PERP
              : cur.enabledExchanges.BYBIT_PERP,
          OKX_SWAP:
            typeof patch.enabledExchanges.OKX_SWAP === 'boolean'
              ? patch.enabledExchanges.OKX_SWAP
              : cur.enabledExchanges.OKX_SWAP,
          BITGET_FUTURES:
            typeof patch.enabledExchanges.BITGET_FUTURES === 'boolean'
              ? patch.enabledExchanges.BITGET_FUTURES
              : cur.enabledExchanges.BITGET_FUTURES,
          GATEIO_FUTURES:
            typeof patch.enabledExchanges.GATEIO_FUTURES === 'boolean'
              ? patch.enabledExchanges.GATEIO_FUTURES
              : cur.enabledExchanges.GATEIO_FUTURES,
          BINGX_SWAP:
            typeof patch.enabledExchanges.BINGX_SWAP === 'boolean'
              ? patch.enabledExchanges.BINGX_SWAP
              : cur.enabledExchanges.BINGX_SWAP,
        }
      : { ...cur.enabledExchanges };

    const clampNum = (val: unknown, fallback: number, min: number, max: number, round = true) => {
      if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
      const c = Math.max(min, Math.min(max, val));
      return round ? Math.round(c) : c;
    };

    const next: ScannerConfigSettings = {
      enabled: typeof patch.enabled === 'boolean' ? patch.enabled : cur.enabled,
      enabledExchanges: nextEx,
      minVolumeUsd24h: clampNum(patch.minVolumeUsd24h, cur.minVolumeUsd24h, 0, 10_000_000_000, false),
      minLiquidityUsd: clampNum(patch.minLiquidityUsd, cur.minLiquidityUsd, 0, 500_000_000, false),
      workerLimit: clampNum(patch.workerLimit, cur.workerLimit, 1, 12, true),
      maxFreshnessMs: clampNum(patch.maxFreshnessMs, cur.maxFreshnessMs, 15_000, 900_000, true),
      scanIntervalMs: clampNum(patch.scanIntervalMs, cur.scanIntervalMs, 30_000, 3_600_000, true),
      universeRefreshIntervalMs: clampNum(
        patch.universeRefreshIntervalMs,
        cur.universeRefreshIntervalMs,
        60_000,
        21_600_000,
        true
      ),
      maxSymbolsPerExchangeCycle: clampNum(
        patch.maxSymbolsPerExchangeCycle,
        cur.maxSymbolsPerExchangeCycle,
        1,
        40,
        true
      ),
    };
    this.settings.scanner = next;
    this.persistSync();
    return {
      ...next,
      enabledExchanges: { ...next.enabledExchanges },
    };
  }
}
