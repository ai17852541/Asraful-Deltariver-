import fs from 'node:fs';
import path from 'node:path';
import type { ExchangeCode } from '../../src/types/trading.ts';

export type PaperOrderType = 'LIMIT' | 'STOP' | 'STOP_LIMIT';
export type PaperOrderSide = 'SHORT' | 'COVER';
export type PaperOrderStatus = 'PENDING' | 'FILLED' | 'CANCELLED' | 'OCO_CANCELLED';

export interface PendingPaperOrder {
  id: string;
  mode: 'PAPER_SIMULATION';
  liveAutoExecution: false;
  exchange: ExchangeCode;
  symbol: string;
  side: PaperOrderSide;
  orderType: PaperOrderType;
  sizeUsd: number;
  leverage: number;
  triggerPrice: number;
  limitPrice: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  postOnly: boolean;
  reduceOnly: boolean;
  ocoGroupId: string | null;
  note: string;
  status: PaperOrderStatus;
  createdAtMs: number;
  updatedAtMs: number;
  filledAtMs: number | null;
  filledPrice: number | null;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'pending-paper-orders.json');

export class OrderManagementService {
  private orders: PendingPaperOrder[] = [];

  constructor(private readonly persistToDisk = true) {
    if (this.persistToDisk) {
      this.load();
    }
  }

  private load(): void {
    try {
      if (!fs.existsSync(ORDERS_FILE)) return;
      const raw = JSON.parse(fs.readFileSync(ORDERS_FILE, 'utf8'));
      if (Array.isArray(raw)) {
        this.orders = raw.filter((o) => o && typeof o.id === 'string');
      }
    } catch {
      this.orders = [];
    }
  }

  private save(): void {
    if (!this.persistToDisk) return;
    const tmpPath = `${ORDERS_FILE}.tmp.${process.pid}.${Date.now()}`;
    try {
      if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
      const fd = fs.openSync(tmpPath, 'w');
      try {
        fs.writeFileSync(fd, JSON.stringify(this.orders.slice(0, 300), null, 2), 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, ORDERS_FILE);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  listOrders(statusFilter?: PaperOrderStatus): PendingPaperOrder[] {
    if (!statusFilter) return [...this.orders];
    return this.orders.filter((o) => o.status === statusFilter);
  }

  createOrder(input: {
    exchange: ExchangeCode;
    symbol: string;
    side: PaperOrderSide;
    orderType: PaperOrderType;
    sizeUsd: number;
    leverage: number;
    triggerPrice: number;
    limitPrice?: number | null;
    stopLoss?: number | null;
    takeProfit?: number | null;
    postOnly?: boolean;
    reduceOnly?: boolean;
    ocoGroupId?: string | null;
    note?: string;
    nowMs?: number;
  }): PendingPaperOrder {
    const nowMs = input.nowMs ?? Date.now();
    if (!Number.isFinite(input.triggerPrice) || input.triggerPrice <= 0) {
      throw new Error('triggerPrice must be a positive finite number.');
    }
    if (!Number.isFinite(input.sizeUsd) || input.sizeUsd < 10) {
      throw new Error('sizeUsd must be at least $10.');
    }
    if (input.orderType === 'STOP_LIMIT' && (!input.limitPrice || input.limitPrice <= 0)) {
      throw new Error('STOP_LIMIT orders require a positive limitPrice.');
    }
    const order: PendingPaperOrder = {
      id: `PORD-${input.symbol}-${nowMs}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      mode: 'PAPER_SIMULATION',
      liveAutoExecution: false,
      exchange: input.exchange,
      symbol: input.symbol.trim().toUpperCase(),
      side: input.side,
      orderType: input.orderType,
      sizeUsd: Number(Math.min(1_000_000, input.sizeUsd).toFixed(2)),
      leverage: Math.min(15, Math.max(1, Math.round(input.leverage))),
      triggerPrice: input.triggerPrice,
      limitPrice: input.limitPrice && input.limitPrice > 0 ? input.limitPrice : null,
      stopLoss: input.stopLoss && input.stopLoss > 0 ? input.stopLoss : null,
      takeProfit: input.takeProfit && input.takeProfit > 0 ? input.takeProfit : null,
      postOnly: Boolean(input.postOnly),
      reduceOnly: Boolean(input.reduceOnly),
      ocoGroupId: input.ocoGroupId ? input.ocoGroupId.trim() : null,
      note: String(input.note ?? '').trim().slice(0, 120),
      status: 'PENDING',
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      filledAtMs: null,
      filledPrice: null,
    };
    this.orders.unshift(order);
    this.save();
    return order;
  }

  cancelOrder(orderId: string, nowMs = Date.now()): PendingPaperOrder | null {
    const idx = this.orders.findIndex((o) => o.id === orderId);
    if (idx === -1) return null;
    if (this.orders[idx].status !== 'PENDING') return this.orders[idx];
    this.orders[idx] = {
      ...this.orders[idx],
      status: 'CANCELLED',
      updatedAtMs: nowMs,
    };
    this.save();
    return this.orders[idx];
  }

  /**
   * Evaluates pending paper orders against live market prices.
   * Respects OCO groups: filling one cancels its sibling order automatically.
   */
  evaluateTriggers(
    marketPriceByKey: Record<string, number>,
    nowMs = Date.now()
  ): PendingPaperOrder[] {
    const filled: PendingPaperOrder[] = [];
    const filledOcoGroups = new Set<string>();

    for (let i = 0; i < this.orders.length; i += 1) {
      const ord = this.orders[i];
      if (ord.status !== 'PENDING') continue;
      if (ord.ocoGroupId && filledOcoGroups.has(ord.ocoGroupId)) {
        this.orders[i] = { ...ord, status: 'OCO_CANCELLED', updatedAtMs: nowMs };
        continue;
      }

      const key = `${ord.exchange}:${ord.symbol}`;
      const price = marketPriceByKey[key] ?? marketPriceByKey[ord.symbol];
      if (!price || price <= 0) continue;

      let triggered = false;
      if (ord.side === 'SHORT') {
        if (ord.orderType === 'LIMIT' && price >= ord.triggerPrice) triggered = true;
        if (ord.orderType === 'STOP' && price <= ord.triggerPrice) triggered = true;
        if (ord.orderType === 'STOP_LIMIT' && price <= ord.triggerPrice && (!ord.limitPrice || price >= ord.limitPrice)) {
          triggered = true;
        }
      } else {
        // COVER (closing a SHORT)
        if (ord.orderType === 'LIMIT' && price <= ord.triggerPrice) triggered = true;
        if (ord.orderType === 'STOP' && price >= ord.triggerPrice) triggered = true;
        if (ord.orderType === 'STOP_LIMIT' && price >= ord.triggerPrice && (!ord.limitPrice || price <= ord.limitPrice)) {
          triggered = true;
        }
      }

      if (triggered) {
        const updated: PendingPaperOrder = {
          ...ord,
          status: 'FILLED',
          filledAtMs: nowMs,
          filledPrice: ord.limitPrice ?? price,
          updatedAtMs: nowMs,
        };
        this.orders[i] = updated;
        filled.push(updated);
        if (ord.ocoGroupId) filledOcoGroups.add(ord.ocoGroupId);
      }
    }

    if (filledOcoGroups.size > 0) {
      for (let i = 0; i < this.orders.length; i += 1) {
        const ord = this.orders[i];
        if (ord.status === 'PENDING' && ord.ocoGroupId && filledOcoGroups.has(ord.ocoGroupId)) {
          this.orders[i] = { ...ord, status: 'OCO_CANCELLED', updatedAtMs: nowMs };
        }
      }
    }

    if (filled.length > 0) this.save();
    return filled;
  }
}
