import { useCallback, useEffect, useState } from 'react';
import { Bell, Shield, Trash2 } from 'lucide-react';
import { adminFetch } from '../../lib/adminAuthClient.ts';
import type {
  ExchangeCode,
  FootprintCandle,
  LargeTradeEvent,
  PaperTradeRecord,
} from '../../types/trading.ts';
import type { CustomIndicatorDefinition } from '../../engine/customIndicatorEngine.ts';
import {
  DEFAULT_CUSTOM_ALERT_RULES,
  evaluateAlertRules,
  type AlertMetricType,
  type AlertOperator,
  type CustomAlertRule,
  type TriggeredAlertEvent,
  type VolumeFilterRule,
} from '../../engine/volumeAlertEngine.ts';

interface PendingPaperOrderClient {
  id: string;
  exchange: ExchangeCode;
  symbol: string;
  side: 'SHORT' | 'COVER';
  orderType: 'LIMIT' | 'STOP' | 'STOP_LIMIT';
  sizeUsd: number;
  leverage: number;
  triggerPrice: number;
  limitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  postOnly: boolean;
  reduceOnly: boolean;
  ocoGroupId: string | null;
  status: string;
  createdAtMs: number;
}

interface AdvancedOrdersAndAlertsPanelProps {
  exchange: ExchangeCode;
  symbol: string;
  candles: FootprintCandle[];
  largeTrades: LargeTradeEvent[];
  paperTrades: PaperTradeRecord[];
  customIndicators: CustomIndicatorDefinition[];
  volumeFilter: VolumeFilterRule;
  onUpdateVolumeFilter: (next: VolumeFilterRule) => void;
  onRefreshPaperState: () => void;
}

const ALERT_STORAGE_KEY = 'asraful_deltariver_alert_rules_v1';

function loadAlertRules(): CustomAlertRule[] {
  if (typeof window === 'undefined') return DEFAULT_CUSTOM_ALERT_RULES;
  try {
    const raw = window.localStorage.getItem(ALERT_STORAGE_KEY);
    if (!raw) return DEFAULT_CUSTOM_ALERT_RULES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_CUSTOM_ALERT_RULES;
  } catch {
    return DEFAULT_CUSTOM_ALERT_RULES;
  }
}

export function AdvancedOrdersAndAlertsPanel({
  exchange,
  symbol,
  candles,
  largeTrades,
  paperTrades,
  customIndicators,
  volumeFilter,
  onUpdateVolumeFilter,
  onRefreshPaperState,
}: AdvancedOrdersAndAlertsPanelProps) {
  const [section, setSection] = useState<'ORDERS' | 'ALERTS'>('ORDERS');
  const [orders, setOrders] = useState<PendingPaperOrderClient[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // New Order Ticket state (strictly Paper Simulation, autoExecution: false)
  const [side, setSide] = useState<'SHORT' | 'COVER'>('SHORT');
  const [orderType, setOrderType] = useState<'LIMIT' | 'STOP' | 'STOP_LIMIT'>('LIMIT');
  const [sizeUsd, setSizeUsd] = useState('500');
  const [leverage, setLeverage] = useState('5');
  const [triggerPrice, setTriggerPrice] = useState('');
  const [limitPrice, setLimitPrice] = useState('');
  const [stopLoss, setStopLoss] = useState('');
  const [takeProfit, setTakeProfit] = useState('');
  const [postOnly, setPostOnly] = useState(false);
  const [reduceOnly, setReduceOnly] = useState(false);
  const [ocoGroupId, setOcoGroupId] = useState('');

  // Alerts state
  const [rules, setRules] = useState<CustomAlertRule[]>(loadAlertRules);
  const [triggeredLog, setTriggeredLog] = useState<TriggeredAlertEvent[]>([]);
  const [newRuleName, setNewRuleName] = useState('');
  const [newRuleMetric, setNewRuleMetric] = useState<AlertMetricType>('DELTA_RATIO_PCT');
  const [newRuleOp, setNewRuleOp] = useState<AlertOperator>('LT');
  const [newRuleThreshold, setNewRuleThreshold] = useState('-20');
  const [newRuleTg, setNewRuleTg] = useState(false);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/parity/orders');
      if (res.ok) {
        const d = (await res.json()) as { orders: PendingPaperOrderClient[] };
        setOrders(d.orders ?? []);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void fetchOrders();
  }, [fetchOrders]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(ALERT_STORAGE_KEY, JSON.stringify(rules));
    } catch {
      // Ignore quota errors
    }
  }, [rules]);

  // Evaluate alert rules over latest live candles
  useEffect(() => {
    if (candles.length === 0) return;
    const hits = evaluateAlertRules({
      symbol,
      candles,
      largeTrades,
      rules,
      customIndicators,
    });
    if (hits.length === 0) return;
    setTriggeredLog((prev) => {
      const seen = new Set(prev.map((x) => x.id));
      const fresh = hits.filter((h) => !seen.has(h.id));
      if (fresh.length === 0) return prev;
      for (const h of fresh) {
        const rule = rules.find((r) => r.id === h.ruleId);
        if (rule?.telegramEnabled) {
          void adminFetch('/api/parity/alerts/dispatch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ alertId: h.id, title: h.ruleName, message: h.message }),
          });
        }
      }
      return [...fresh, ...prev].slice(0, 25);
    });
  }, [candles, largeTrades, rules, customIndicators, symbol]);

  const handleSubmitOrder = async () => {
    setStatusMsg(null);
    const res = await adminFetch('/api/parity/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        exchange,
        symbol,
        side,
        orderType,
        sizeUsd: Number(sizeUsd),
        leverage: Number(leverage),
        triggerPrice: Number(triggerPrice),
        limitPrice: limitPrice ? Number(limitPrice) : undefined,
        stopLoss: stopLoss ? Number(stopLoss) : undefined,
        takeProfit: takeProfit ? Number(takeProfit) : undefined,
        postOnly,
        reduceOnly,
        ocoGroupId: ocoGroupId.trim() || undefined,
      }),
    });
    const d = (await res.json()) as { error?: string; orders?: PendingPaperOrderClient[] };
    if (!res.ok) {
      setStatusMsg(d.error ?? 'Failed to create order.');
      return;
    }
    setOrders(d.orders ?? []);
    setStatusMsg(`Paper ${orderType} ${side} order placed (autoExecution: OFF).`);
    setTriggerPrice('');
  };

  const handleCancelOrder = async (orderId: string) => {
    const res = await adminFetch(`/api/parity/orders/${encodeURIComponent(orderId)}`, { method: 'DELETE' });
    if (res.ok) {
      const d = (await res.json()) as { orders: PendingPaperOrderClient[] };
      setOrders(d.orders ?? []);
    }
  };

  const handlePaperAction = async (path: string, payload: Record<string, unknown>, label: string) => {
    setStatusMsg(null);
    const res = await adminFetch(`/api/paper/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setStatusMsg(d.error ?? `${label} failed.`);
      return;
    }
    setStatusMsg(`${label} applied.`);
    onRefreshPaperState();
  };

  const openTrades = paperTrades.filter((t) => t.status === 'OPEN');

  return (
    <div className="space-y-2.5 text-xs font-mono">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 text-[11px]">
          <button
            type="button"
            onClick={() => setSection('ORDERS')}
            className={`px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer ${
              section === 'ORDERS'
                ? 'bg-[#1d2c44] text-[#f8fafc] border border-[#334155]'
                : 'text-[#94a3b8] hover:bg-[#111927]'
            }`}
          >
            <Shield className="w-3 h-3 text-emerald-400" />
            <span>Orders &amp; Position Mgmt ({openTrades.length} Open / {orders.filter((o) => o.status === 'PENDING').length} Pending)</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('ALERTS')}
            className={`px-2.5 py-1 rounded flex items-center gap-1 cursor-pointer ${
              section === 'ALERTS'
                ? 'bg-[#1d2c44] text-[#f8fafc] border border-[#334155]'
                : 'text-[#94a3b8] hover:bg-[#111927]'
            }`}
          >
            <Bell className="w-3 h-3 text-sky-400" />
            <span>Volume Filters &amp; Alerts ({triggeredLog.length})</span>
          </button>
        </div>

        <span className="text-[10px] text-amber-300">
          PAPER SIMULATION ONLY · autoExecution: false
        </span>
      </div>

      {statusMsg && (
        <div className="px-2.5 py-1 rounded bg-[#172235] border border-[#334155] text-[#e6edf5] text-[11px]">
          {statusMsg}
        </div>
      )}

      {section === 'ORDERS' ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 text-[11px]">
          {/* Advanced Order Ticket */}
          <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2">
            <div className="text-[#f8fafc] font-semibold">
              Pending Paper Order Ticket ({exchange} {symbol})
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <select
                value={side}
                onChange={(e) => setSide(e.target.value as 'SHORT' | 'COVER')}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              >
                <option value="SHORT">SHORT</option>
                <option value="COVER">COVER</option>
              </select>
              <select
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as 'LIMIT' | 'STOP' | 'STOP_LIMIT')}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              >
                <option value="LIMIT">LIMIT</option>
                <option value="STOP">STOP</option>
                <option value="STOP_LIMIT">STOP_LIMIT</option>
              </select>
              <input
                type="number"
                placeholder="Size USD"
                value={sizeUsd}
                onChange={(e) => setSizeUsd(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
              <input
                type="number"
                placeholder="Lev (1-15)"
                value={leverage}
                onChange={(e) => setLeverage(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <input
                type="number"
                step="any"
                placeholder="Trigger Price *"
                value={triggerPrice}
                onChange={(e) => setTriggerPrice(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
              <input
                type="number"
                step="any"
                placeholder="Limit (Stop-Lim)"
                value={limitPrice}
                onChange={(e) => setLimitPrice(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
              <input
                type="number"
                step="any"
                placeholder="SL (optional)"
                value={stopLoss}
                onChange={(e) => setStopLoss(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
              <input
                type="number"
                step="any"
                placeholder="TP (optional)"
                value={takeProfit}
                onChange={(e) => setTakeProfit(e.target.value)}
                className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3 text-[10px] text-[#94a3b8]">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={postOnly} onChange={(e) => setPostOnly(e.target.checked)} className="accent-[#3b82f6]" />
                  <span>Post-Only</span>
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input type="checkbox" checked={reduceOnly} onChange={(e) => setReduceOnly(e.target.checked)} className="accent-[#3b82f6]" />
                  <span>Reduce-Only</span>
                </label>
                <input
                  type="text"
                  placeholder="OCO Group ID"
                  value={ocoGroupId}
                  onChange={(e) => setOcoGroupId(e.target.value)}
                  className="w-28 px-1.5 py-0.5 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSubmitOrder()}
                className="px-3 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white font-semibold cursor-pointer"
              >
                Place Paper Order
              </button>
            </div>
          </div>

          {/* Open Positions BE / Trailing / Partial Close + Pending Orders */}
          <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2 max-h-44 overflow-y-auto">
            <div className="text-[#f8fafc] font-semibold">
              Open Positions (BE · Trailing · Partial Close) &amp; Pending Orders
            </div>
            {openTrades.length === 0 && orders.length === 0 ? (
              <div className="text-[#64748b] py-2">No open paper positions or pending orders.</div>
            ) : (
              <div className="divide-y divide-[#151e2e]">
                {openTrades.map((t) => (
                  <div key={t.id} className="py-1.5 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-red-300 font-semibold">
                        SHORT {t.symbol} · ${t.sizeUsd} · SL {t.stopLoss}
                        {t.breakevenActivated ? ' [BE]' : ''}
                        {t.trailingStopPct ? ` [TR ${t.trailingStopPct}%]` : ''}
                      </span>
                      <span className={t.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                        {t.unrealizedPnlUsd >= 0 ? '+' : ''}${t.unrealizedPnlUsd}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 text-[10px]">
                      <button
                        type="button"
                        onClick={() => void handlePaperAction('breakeven', { tradeId: t.id, feeBufferBps: 10 }, 'Break-Even')}
                        className="px-1.5 py-0.5 rounded bg-[#172235] text-sky-300 hover:bg-[#1e293b] cursor-pointer"
                      >
                        Move BE
                      </button>
                      <button
                        type="button"
                        onClick={() => void handlePaperAction('trailing', { tradeId: t.id, trailingStopPct: 1.5 }, 'Trail 1.5%')}
                        className="px-1.5 py-0.5 rounded bg-[#172235] text-amber-300 hover:bg-[#1e293b] cursor-pointer"
                      >
                        Trail 1.5%
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handlePaperAction(
                            'safe-tp2-close',
                            { tradeId: t.id, feeBufferBps: 10 },
                            'Safe TP/2 (50% + BE)'
                          )
                        }
                        className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/30 cursor-pointer"
                      >
                        Safe TP/2
                      </button>
                      {[25, 50, 75].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() =>
                            void handlePaperAction('partial-close', { tradeId: t.id, closePct: pct }, `Partial Close ${pct}%`)
                          }
                          className="px-1.5 py-0.5 rounded bg-[#172235] text-emerald-300 hover:bg-[#1e293b] cursor-pointer"
                        >
                          Close {pct}%
                        </button>
                      ))}
                    </div>
                  </div>
                ))}

                {orders.slice(0, 12).map((o) => (
                  <div key={o.id} className="py-1 flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-[#cbd5e1]">
                      [{o.status}] {o.orderType} {o.side} {o.symbol} @ {o.triggerPrice} · ${o.sizeUsd}
                      {o.ocoGroupId ? ` (OCO:${o.ocoGroupId})` : ''}
                    </span>
                    {o.status === 'PENDING' && (
                      <button
                        type="button"
                        onClick={() => void handleCancelOrder(o.id)}
                        className="text-red-400 hover:text-red-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 text-[11px]">
          {/* Volume Filter & Add Rule */}
          <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[#f8fafc] font-semibold">Cluster Volume Filter</span>
              <label className="flex items-center gap-1.5 text-[#94a3b8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={volumeFilter.enabled}
                  onChange={(e) => onUpdateVolumeFilter({ ...volumeFilter, enabled: e.target.checked })}
                  className="accent-[#3b82f6]"
                />
                <span>Active</span>
              </label>
            </div>
            <div className="grid grid-cols-3 gap-2 text-[10px]">
              <label className="space-y-0.5 text-[#94a3b8]">
                <span>Min Total Vol</span>
                <input
                  type="number"
                  value={volumeFilter.minTotalVolume}
                  onChange={(e) => onUpdateVolumeFilter({ ...volumeFilter, minTotalVolume: Number(e.target.value) })}
                  className="w-full px-1.5 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>
              <label className="space-y-0.5 text-[#94a3b8]">
                <span>Min |Delta|</span>
                <input
                  type="number"
                  value={volumeFilter.minAbsDelta}
                  onChange={(e) => onUpdateVolumeFilter({ ...volumeFilter, minAbsDelta: Number(e.target.value) })}
                  className="w-full px-1.5 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>
              <label className="space-y-0.5 text-[#94a3b8]">
                <span>Min Ratio (x)</span>
                <input
                  type="number"
                  step="0.1"
                  value={volumeFilter.minImbalanceRatio}
                  onChange={(e) => onUpdateVolumeFilter({ ...volumeFilter, minImbalanceRatio: Number(e.target.value) })}
                  className="w-full px-1.5 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </label>
            </div>

            <div className="pt-2 border-t border-[#1e293b] space-y-1.5">
              <div className="text-[#f8fafc] font-semibold">Add Indicator / Volume Alert Rule</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <input
                  type="text"
                  placeholder="Rule name"
                  value={newRuleName}
                  onChange={(e) => setNewRuleName(e.target.value)}
                  className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
                <select
                  value={newRuleMetric}
                  onChange={(e) => setNewRuleMetric(e.target.value as AlertMetricType)}
                  className="px-1.5 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                >
                  <option value="DELTA_RATIO_PCT">Delta Ratio %</option>
                  <option value="ABS_DELTA">Abs Delta</option>
                  <option value="CANDLE_VOLUME">Candle Vol</option>
                  <option value="BUY_VOLUME">Buy Vol</option>
                  <option value="SELL_VOLUME">Sell Vol</option>
                  <option value="IMBALANCE_COUNT">Imbalance Count</option>
                  <option value="BIG_TRADE_USD">Big Trade USD</option>
                  <option value="CLOSE_PRICE">Close Price</option>
                </select>
                <select
                  value={newRuleOp}
                  onChange={(e) => setNewRuleOp(e.target.value as AlertOperator)}
                  className="px-1.5 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                >
                  <option value="GT">&gt;</option>
                  <option value="GTE">&gt;=</option>
                  <option value="LT">&lt;</option>
                  <option value="LTE">&lt;=</option>
                  <option value="CROSS_ABOVE">Cross Above</option>
                  <option value="CROSS_BELOW">Cross Below</option>
                </select>
                <input
                  type="number"
                  step="any"
                  value={newRuleThreshold}
                  onChange={(e) => setNewRuleThreshold(e.target.value)}
                  className="px-2 py-1 bg-[#090d14] border border-[#1e293b] rounded text-[#e6edf5]"
                />
              </div>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-1.5 text-[10px] text-[#94a3b8] cursor-pointer">
                  <input type="checkbox" checked={newRuleTg} onChange={(e) => setNewRuleTg(e.target.checked)} className="accent-[#3b82f6]" />
                  <span>Forward to Telegram</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const name = newRuleName.trim() || `${newRuleMetric} ${newRuleOp} ${newRuleThreshold}`;
                    setRules((prev) => [
                      ...prev,
                      {
                        id: `ALR-${Date.now().toString(36)}`,
                        name,
                        metric: newRuleMetric,
                        operator: newRuleOp,
                        threshold: Number(newRuleThreshold),
                        enabled: true,
                        soundEnabled: false,
                        telegramEnabled: newRuleTg,
                      },
                    ]);
                    setNewRuleName('');
                  }}
                  className="px-2.5 py-1 rounded bg-[#2563eb] hover:bg-[#1d4ed8] text-white cursor-pointer"
                >
                  Add Rule
                </button>
              </div>
            </div>
          </div>

          {/* Active Rules + Triggered Log */}
          <div className="bg-[#0f1622] border border-[#1e293b] rounded p-3 space-y-2 max-h-44 overflow-y-auto">
            <div className="text-[#f8fafc] font-semibold">Rules ({rules.length}) &amp; Triggered Alerts</div>
            <div className="divide-y divide-[#151e2e]">
              {rules.map((r) => (
                <div key={r.id} className="py-1 flex items-center justify-between gap-2 text-[10px]">
                  <label className="flex items-center gap-1.5 text-[#e6edf5] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={(e) =>
                        setRules((prev) => prev.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))
                      }
                      className="accent-[#3b82f6]"
                    />
                    <span>{r.name} ({r.metric} {r.operator} {r.threshold})</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setRules((prev) => prev.filter((x) => x.id !== r.id))}
                    className="text-[#64748b] hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
            {triggeredLog.length > 0 && (
              <div className="pt-2 border-t border-[#1e293b] space-y-1 text-[10px]">
                {triggeredLog.slice(0, 6).map((ev) => (
                  <div key={ev.id} className="text-sky-300 truncate">
                    [{new Date(ev.timestampMs).toISOString().slice(11, 19)}] {ev.message}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
