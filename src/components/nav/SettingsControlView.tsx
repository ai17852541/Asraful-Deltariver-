import { useState } from 'react';
import { Bell, Plus, Radar, Radio, Send, ShieldCheck } from 'lucide-react';
import type {
  AppSettingsState,
  NotificationPreferencesConfig,
  ScannerConfigSettings,
  ScannerExchangeCode,
} from '../../types/trading.ts';

interface SettingsControlViewProps {
  settings: AppSettingsState | null;
  loading: boolean;
  error: string | null;
  telegramTestResult: {
    status: 'SENT' | 'FAILED' | 'NOT_CONFIGURED' | 'DISABLED';
    messageId?: string;
    error?: string;
    timestampMs: number;
  } | null;
  onUpdateTelegram: (payload: { botToken?: string; chatId?: string; enabled?: boolean }) => Promise<boolean>;
  onSendTelegramTest: () => Promise<void>;
  onUpdateNotifications: (patch: Partial<NotificationPreferencesConfig>) => Promise<void>;
  onAddExchange: (payload: { code: string; displayName: string; wsEndpoint: string }) => Promise<boolean>;
  onUpdateAllocatedMargin: (marginUsd: number) => Promise<boolean>;
  scannerConfig?: ScannerConfigSettings | null;
  onUpdateScannerConfig?: (patch: Partial<ScannerConfigSettings>) => Promise<boolean>;
}

export function SettingsControlView({
  settings,
  loading,
  error,
  telegramTestResult,
  onUpdateTelegram,
  onSendTelegramTest,
  onUpdateNotifications,
  onAddExchange,
  onUpdateAllocatedMargin,
  scannerConfig,
  onUpdateScannerConfig,
}: SettingsControlViewProps) {
  const [botTokenInput, setBotTokenInput] = useState('');
  const [chatIdInput, setChatIdInput] = useState('');
  const [marginInput, setMarginInput] = useState(String(settings?.risk.allocatedMarginUsd ?? 1000));
  const [newExCode, setNewExCode] = useState('');
  const [newExName, setNewExName] = useState('');
  const [newExWs, setNewExWs] = useState('');
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const tg = settings?.telegram;
  const prefs = settings?.notifications;
  const risk = settings?.risk;

  return (
    <div className="h-full overflow-y-auto bg-[#080c13] p-3 lg:p-5 pb-20 lg:pb-6 space-y-4">
      <div>
        <h1 className="font-display text-lg lg:text-xl font-bold text-[#f8fafc]">
          Settings &amp; Configuration
        </h1>
        <p className="text-xs font-mono text-[#94a3b8]">
          Telegram alerts · Public exchange feeds · Notification preferences · Immutable risk rules (Auto-Execution OFF)
        </p>
      </div>

      {error && (
        <div className="p-2.5 rounded border border-red-500/40 bg-red-950/50 font-mono text-xs text-red-200">
          {error}
        </div>
      )}
      {savedMsg && (
        <div className="p-2.5 rounded border border-emerald-500/40 bg-emerald-950/40 font-mono text-xs text-emerald-200">
          {savedMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* A. Telegram Configuration */}
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#f8fafc] flex items-center gap-1.5">
              <Send className="w-4 h-4 text-[#38bdf8]" />
              A. Telegram Integration
            </h2>
            <span
              className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold ${
                tg?.status === 'CONFIGURED'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
              }`}
            >
              {tg?.status ?? 'NOT_CONFIGURED'}
            </span>
          </div>

          <div className="space-y-2 font-mono text-xs">
            <label className="block space-y-1">
              <span className="text-[#94a3b8] text-[11px]">
                Bot Token {tg?.botTokenConfigured ? '(Configured on server)' : '(Not set)'}
              </span>
              <input
                type="password"
                autoComplete="off"
                placeholder="Enter Bot Token (stored server-side in memory only)"
                value={botTokenInput}
                onChange={(e) => setBotTokenInput(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[#94a3b8] text-[11px]">
                Chat ID {tg?.chatIdMasked ? `(Current: ${tg.chatIdMasked})` : '(Not set)'}
              </span>
              <input
                type="text"
                placeholder="e.g. -1001234567890"
                value={chatIdInput}
                onChange={(e) => setChatIdInput(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
            </label>

            <label className="flex items-center gap-2 text-[#e6edf5] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={Boolean(tg?.enabled)}
                onChange={async (e) => {
                  const ok = await onUpdateTelegram({ enabled: e.target.checked });
                  if (ok) setSavedMsg('Telegram toggle saved.');
                }}
                className="accent-[#3b82f6]"
              />
              <span>Enable Telegram Notifications</span>
            </label>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={loading}
                onClick={async () => {
                  const ok = await onUpdateTelegram({
                    botToken: botTokenInput || undefined,
                    chatId: chatIdInput || undefined,
                  });
                  if (ok) {
                    setBotTokenInput('');
                    setChatIdInput('');
                    setSavedMsg('Telegram settings saved server-side.');
                  }
                }}
                className="px-3 py-1.5 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-semibold cursor-pointer"
              >
                Save Telegram Config
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void onSendTelegramTest()}
                className="px-3 py-1.5 rounded bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] cursor-pointer"
              >
                Test Notification
              </button>
            </div>

            <div className="bg-[#090d14] border border-[#151e2e] rounded p-2.5 text-[11px] space-y-0.5 text-[#94a3b8]">
              <div>Last Delivery Status: <span className="text-[#e6edf5]">{tg?.lastDeliveryStatus ?? 'NONE'}</span></div>
              {tg?.lastError && <div className="text-red-300">Error: {tg.lastError}</div>}
              {telegramTestResult && (
                <div className={telegramTestResult.status === 'SENT' ? 'text-emerald-300' : 'text-amber-300'}>
                  Test Result: {telegramTestResult.status}
                  {telegramTestResult.error ? ` — ${telegramTestResult.error}` : ''}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* C. Notification Preferences */}
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md p-4 space-y-3">
          <h2 className="font-display text-sm font-bold text-[#f8fafc] flex items-center gap-1.5">
            <Bell className="w-4 h-4 text-[#38bdf8]" />
            C. Notifications
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 font-mono text-xs">
            {(
              [
                ['newSignal', 'New Signal'],
                ['epHit', 'EP HIT'],
                ['slHit', 'SL HIT'],
                ['tpHit', 'TP HIT'],
                ['report6h', '6-Hour Report'],
                ['inAppEnabled', 'In-App Notifications'],
                ['telegramEnabled', 'Telegram Notifications'],
              ] as Array<[keyof NotificationPreferencesConfig, string]>
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex items-center justify-between gap-2 bg-[#090d14] border border-[#151e2e] rounded px-3 py-2 cursor-pointer"
              >
                <span className="text-[#e6edf5]">{label}</span>
                <input
                  type="checkbox"
                  checked={prefs ? prefs[key] : true}
                  onChange={(e) => void onUpdateNotifications({ [key]: e.target.checked })}
                  className="accent-[#3b82f6]"
                />
              </label>
            ))}
          </div>
        </section>

        {/* D. Risk Policy */}
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md p-4 space-y-3">
          <h2 className="font-display text-sm font-bold text-[#f8fafc] flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            D. Risk Policy (Unchanged)
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono text-[11px]">
            <div className="bg-[#090d14] border border-[#151e2e] rounded p-2.5">
              <div className="text-[#64748b] text-[10px]">Net SL Threshold</div>
              <div className="text-red-400 font-bold text-sm">{risk?.slMarginLossPct ?? -6}% Margin</div>
            </div>
            <div className="bg-[#090d14] border border-[#151e2e] rounded p-2.5">
              <div className="text-[#64748b] text-[10px]">Net TP Target</div>
              <div className="text-emerald-400 font-bold text-sm">+{risk?.tpMarginProfitPct ?? 12}% Margin</div>
            </div>
            <div className="bg-[#090d14] border border-[#151e2e] rounded p-2.5">
              <div className="text-[#64748b] text-[10px]">Auto-Execution</div>
              <div className="text-amber-300 font-bold text-sm">DISABLED (OFF)</div>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2 font-mono text-xs pt-1">
            <label className="flex-1 min-w-[160px] space-y-1">
              <span className="text-[#94a3b8] text-[11px]">Default Allocated Margin (USD)</span>
              <input
                type="number"
                min={10}
                max={1000000}
                value={marginInput}
                onChange={(e) => setMarginInput(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
            </label>
            <button
              type="button"
              disabled={loading}
              onClick={async () => {
                const ok = await onUpdateAllocatedMargin(Number(marginInput));
                if (ok) setSavedMsg('Default allocated margin updated. -6% SL / +12% TP thresholds remain unchanged.');
              }}
              className="px-3 py-1.5 rounded bg-[#1e293b] hover:bg-[#334155] text-[#e6edf5] cursor-pointer"
            >
              Update Margin
            </button>
          </div>
          <div className="text-[11px] font-mono text-[#94a3b8]">
            Max Leverage: {risk?.maxLeverage ?? 15}x · Min R:R: 1:{risk?.minRiskReward ?? 2} · Min Score: {risk?.minScore ?? 80}/100 · Trading permissions strictly disabled.
          </div>
        </section>

        {/* B. Exchanges */}
        <section className="bg-[#0f1622] border border-[#1e293b] rounded-md p-4 space-y-3">
          <h2 className="font-display text-sm font-bold text-[#f8fafc] flex items-center gap-1.5">
            <Radio className="w-4 h-4 text-[#38bdf8]" />
            B. Exchanges (Public Market Data Only)
          </h2>
          <div className="divide-y divide-[#151e2e] border border-[#1e293b] rounded overflow-hidden font-mono text-[11px]">
            {(settings?.exchanges ?? []).map((ex) => (
              <div key={ex.code} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-[#090d14]">
                <div className="min-w-0">
                  <div className="text-[#f8fafc] font-semibold truncate">{ex.displayName}</div>
                  <div className="text-[10px] text-[#64748b] truncate">{ex.wsEndpoint}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0 text-[10px]">
                  <span className="text-[#94a3b8]">Trading: OFF</span>
                  <span
                    className={`px-1.5 py-0.5 rounded border font-bold ${
                      ex.connectionStatus === 'LIVE'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                        : ex.connectionStatus === 'DELAYED'
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          : 'bg-slate-800 text-[#94a3b8] border-[#334155]'
                    }`}
                  >
                    {ex.connectionStatus === 'NOT_IMPLEMENTED' ? 'PUBLIC CONFIG ONLY' : ex.connectionStatus}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2 pt-1 font-mono text-xs">
            <div className="text-[11px] text-[#94a3b8] flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Add Exchange (Public WebSocket, Read-Only)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <input
                type="text"
                placeholder="Code (e.g. KRAKEN_FUTURES)"
                value={newExCode}
                onChange={(e) => setNewExCode(e.target.value)}
                className="px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
              <input
                type="text"
                placeholder="Display Name"
                value={newExName}
                onChange={(e) => setNewExName(e.target.value)}
                className="px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
              <input
                type="url"
                placeholder="wss://..."
                value={newExWs}
                onChange={(e) => setNewExWs(e.target.value)}
                className="px-2 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
            </div>
            <button
              type="button"
              disabled={loading || !newExCode.trim() || !newExName.trim() || !newExWs.trim()}
              onClick={async () => {
                const ok = await onAddExchange({
                  code: newExCode,
                  displayName: newExName,
                  wsEndpoint: newExWs,
                });
                if (ok) {
                  setNewExCode('');
                  setNewExName('');
                  setNewExWs('');
                  setSavedMsg('Exchange added (public feed metadata only, trading disabled).');
                }
              }}
              className="px-3 py-1.5 rounded bg-[#1e293b] hover:bg-[#334155] disabled:opacity-40 text-[#e6edf5] cursor-pointer"
            >
              Add Exchange
            </button>
          </div>
        </section>

        {/* E. 24/7 Autonomous Market Scanner */}
        {scannerConfig && onUpdateScannerConfig && (
          <section className="xl:col-span-2 bg-[#0f1622] border border-[#1e293b] rounded-md p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-[#f8fafc] flex items-center gap-1.5">
                <Radar className="w-4 h-4 text-[#38bdf8]" />
                E. 24/7 Autonomous Market Scanner
              </h2>
              <label className="flex items-center gap-2 font-mono text-xs text-[#e6edf5] cursor-pointer">
                <input
                  type="checkbox"
                  checked={scannerConfig.enabled}
                  onChange={async (e) => {
                    const ok = await onUpdateScannerConfig({ enabled: e.target.checked });
                    if (ok) setSavedMsg(`24/7 Market Scanner ${e.target.checked ? 'enabled' : 'disabled'}.`);
                  }}
                  className="accent-[#3b82f6]"
                />
                <span>{scannerConfig.enabled ? 'Enabled (Auto-Start)' : 'Disabled'}</span>
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono text-xs">
              {(
                [
                  ['BINANCE_FUTURES', 'Binance Futures'],
                  ['BYBIT_PERP', 'Bybit Perp'],
                  ['OKX_SWAP', 'OKX Swap'],
                  ['BITGET_FUTURES', 'Bitget USDT-M'],
                  ['GATEIO_FUTURES', 'Gate.io Futures'],
                  ['BINGX_SWAP', 'BingX Swap'],
                ] as Array<[ScannerExchangeCode, string]>
              ).map(([code, label]) => (
                <label
                  key={code}
                  className="flex items-center justify-between gap-1.5 bg-[#090d14] border border-[#151e2e] rounded px-2.5 py-2 cursor-pointer"
                >
                  <span className="text-[#e6edf5] text-[11px] truncate">{label}</span>
                  <input
                    type="checkbox"
                    checked={scannerConfig.enabledExchanges[code]}
                    onChange={async (e) => {
                      const ok = await onUpdateScannerConfig({
                        enabledExchanges: {
                          ...scannerConfig.enabledExchanges,
                          [code]: e.target.checked,
                        },
                      });
                      if (ok) setSavedMsg(`${label} scanner toggle saved.`);
                    }}
                    className="accent-[#3b82f6]"
                  />
                </label>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 font-mono text-xs">
              <label className="space-y-1">
                <span className="text-[#94a3b8] text-[11px]">Min 24h Volume (USD)</span>
                <input
                  type="number"
                  min={0}
                  step={100000}
                  defaultValue={scannerConfig.minVolumeUsd24h}
                  key={`vol-${scannerConfig.minVolumeUsd24h}`}
                  onBlur={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 0 && n !== scannerConfig.minVolumeUsd24h) {
                      void onUpdateScannerConfig({ minVolumeUsd24h: n }).then((ok) => {
                        if (ok) setSavedMsg('Scanner min 24h volume saved.');
                      });
                    }
                  }}
                  className="w-full px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[#94a3b8] text-[11px]">Min Liquidity Score (USD)</span>
                <input
                  type="number"
                  min={0}
                  step={25000}
                  defaultValue={scannerConfig.minLiquidityUsd}
                  key={`liq-${scannerConfig.minLiquidityUsd}`}
                  onBlur={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n) && n >= 0 && n !== scannerConfig.minLiquidityUsd) {
                      void onUpdateScannerConfig({ minLiquidityUsd: n }).then((ok) => {
                        if (ok) setSavedMsg('Scanner min liquidity saved.');
                      });
                    }
                  }}
                  className="w-full px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[#94a3b8] text-[11px]">Worker Limit (1–12)</span>
                <input
                  type="number"
                  min={1}
                  max={12}
                  defaultValue={scannerConfig.workerLimit}
                  key={`wrk-${scannerConfig.workerLimit}`}
                  onBlur={(e) => {
                    const n = Math.round(Number(e.target.value));
                    if (Number.isFinite(n) && n >= 1 && n <= 12 && n !== scannerConfig.workerLimit) {
                      void onUpdateScannerConfig({ workerLimit: n }).then((ok) => {
                        if (ok) setSavedMsg('Scanner worker limit saved.');
                      });
                    }
                  }}
                  className="w-full px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>

              <label className="space-y-1">
                <span className="text-[#94a3b8] text-[11px]">Max Data Freshness (sec)</span>
                <input
                  type="number"
                  min={15}
                  max={900}
                  defaultValue={Math.round(scannerConfig.maxFreshnessMs / 1000)}
                  key={`fresh-${scannerConfig.maxFreshnessMs}`}
                  onBlur={(e) => {
                    const sec = Math.round(Number(e.target.value));
                    if (Number.isFinite(sec) && sec >= 15 && sec <= 900) {
                      const ms = sec * 1000;
                      if (ms !== scannerConfig.maxFreshnessMs) {
                        void onUpdateScannerConfig({ maxFreshnessMs: ms }).then((ok) => {
                          if (ok) setSavedMsg('Scanner freshness limit saved.');
                        });
                      }
                    }
                  }}
                  className="w-full px-2.5 py-1.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
