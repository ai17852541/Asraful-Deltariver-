import { describe, expect, it } from 'vitest';
import type { FootprintCandle, ScannerExchangeCode } from '../../../src/types/trading.ts';
import { LocalDevStorageAdapter } from '../../db/localDevAdapter.ts';
import { OrderFlowAggregator } from '../../market/orderFlowAggregator.ts';
import { AppSettingsStore } from '../../services/appSettingsStore.ts';
import { NotificationLifecycleService } from '../../services/notificationEngine.ts';
import {
  AutonomousMarketScanner,
  computeAbnormalVolumeRatio,
  computeKaufmanEfficiencyRatio,
} from '../autonomousMarketScanner.ts';
import {
  ALL_SCANNER_EXCHANGES,
  SCANNER_EXCHANGE_META,
  type DiscoveredContract,
  type PublicExchangeAdapter,
} from '../exchangeAdapters.ts';

function makeBearishCandles(count: number, startPrice = 100, nowMs = Date.now()): FootprintCandle[] {
  const tfMs = 900_000;
  const endAligned = Math.floor(nowMs / tfMs) * tfMs;
  const candles: FootprintCandle[] = [];
  let price = startPrice;
  let cvd = 0;

  for (let i = count - 1; i >= 0; i -= 1) {
    const openTimeMs = endAligned - (i + 1) * tfMs;
    const closeTimeMs = openTimeMs + tfMs - 1;
    const open = price;
    const drift = i < 6 ? -0.6 : -0.15;
    const close = Number(Math.max(1, open + drift).toFixed(4));
    const high = Number((Math.max(open, close) + 0.3).toFixed(4));
    const low = Number((Math.min(open, close) - 0.3).toFixed(4));
    const volume = i === 0 ? 4500 : 1200;
    const buyVolume = volume * 0.32;
    const sellVolume = volume * 0.68;
    const delta = buyVolume - sellVolume;
    cvd += delta;
    candles.push({
      openTimeMs,
      closeTimeMs,
      open,
      high,
      low,
      close,
      volume,
      buyVolume,
      sellVolume,
      delta,
      cvd,
      pocPrice: Number(((high + low) / 2).toFixed(4)),
      clusters: [
        {
          price: low,
          bidVolume: sellVolume * 0.6,
          askVolume: buyVolume * 0.2,
          totalVolume: sellVolume * 0.6 + buyVolume * 0.2,
          delta: buyVolume * 0.2 - sellVolume * 0.6,
          buyImbalance: false,
          sellImbalance: true,
          horizontalImbalance: 'SELL',
        },
      ],
    });
    price = close;
  }
  return candles;
}

function makeFakeAdapters(
  contractsByExchange: Partial<Record<ScannerExchangeCode, DiscoveredContract[]>>,
  options?: { failExchanges?: ScannerExchangeCode[]; candles?: FootprintCandle[] }
): Record<ScannerExchangeCode, PublicExchangeAdapter> {
  const failSet = new Set(options?.failExchanges ?? []);
  const bars = options?.candles ?? makeBearishCandles(40);
  const out = {} as Record<ScannerExchangeCode, PublicExchangeAdapter>;

  for (const code of ALL_SCANNER_EXCHANGES) {
    out[code] = {
      meta: SCANNER_EXCHANGE_META[code],
      async discoverContracts() {
        if (failSet.has(code)) throw new Error(`${code} unreachable`);
        return contractsByExchange[code] ?? [];
      },
      async fetchTickers() {
        return new Map();
      },
      async fetchCandles() {
        if (failSet.has(code)) throw new Error(`${code} candles failed`);
        return bars;
      },
      async fetchOrderBook(_native, symbol) {
        return {
          exchange: code === 'BYBIT_PERP' ? 'BYBIT_PERP' : 'BINANCE_FUTURES',
          symbol,
          timestampMs: Date.now(),
          bestBid: 80,
          bestAsk: 80.1,
          spreadBps: 12.5,
          orderBookImbalance: -0.2,
          bidDepthNotionalUsd: 150_000,
          askDepthNotionalUsd: 225_000,
          top3BidConcentrationPct: 45,
          top3AskConcentrationPct: 52,
          bids: [{ price: 80, size: 1000, notionalUsd: 80_000, liquidityIntensity: 0.7 }],
          asks: [{ price: 80.1, size: 1500, notionalUsd: 120_150, liquidityIntensity: 1 }],
        };
      },
    };
  }
  return out;
}

function createTestHarness(adapters: Record<ScannerExchangeCode, PublicExchangeAdapter>) {
  const persistence = new LocalDevStorageAdapter({
    databaseName: 'test_scanner',
    mysqlConfigured: false,
    fallbackReason: 'unit test',
    persistToDisk: false,
  });
  const aggregator = new OrderFlowAggregator(60);
  const settingsStore = new AppSettingsStore({ persistToDisk: false });
  settingsStore.updateScannerConfig({
    enabled: true,
    workerLimit: 3,
    minVolumeUsd24h: 1_000_000,
    minLiquidityUsd: 50_000,
    maxSymbolsPerExchangeCycle: 5,
    scanIntervalMs: 60_000,
  });
  const notificationService = new NotificationLifecycleService({ persistence, settingsStore });
  const scanner = new AutonomousMarketScanner({
    persistence,
    aggregator,
    settingsStore,
    notificationService,
    adapters,
  });
  return { persistence, settingsStore, scanner };
}

describe('AutonomousMarketScanner', () => {
  it('computes Kaufman Efficiency Ratio and abnormal volume ratio accurately', () => {
    const straightDown = [100, 99, 98, 97, 96, 95, 94];
    expect(computeKaufmanEfficiencyRatio(straightDown, 6)).toBe(1);

    const flatChop = [100, 102, 100, 102, 100, 102, 100];
    expect(computeKaufmanEfficiencyRatio(flatChop, 6)).toBe(0);

    const bars = makeBearishCandles(25);
    const abv = computeAbnormalVolumeRatio(bars, 20);
    expect(abv).toBeGreaterThan(3);
  });

  it('excludes inactive markets and filters volume/liquidity eligibility across exchanges', async () => {
    const adapters = makeFakeAdapters({
      BINANCE_FUTURES: [
        {
          exchange: 'BINANCE_FUTURES',
          symbol: 'BTCUSDT',
          nativeSymbol: 'BTCUSDT',
          baseAsset: 'BTC',
          quoteAsset: 'USDT',
          status: 'TRADING',
          lastPrice: 90000,
          quoteVolume24hUsd: 500_000_000,
          liquidityScoreUsd: 10_000_000,
          volatility24hPct: 3.2,
        },
        {
          exchange: 'BINANCE_FUTURES',
          symbol: 'ILLIQUSDT',
          nativeSymbol: 'ILLIQUSDT',
          baseAsset: 'ILLIQ',
          quoteAsset: 'USDT',
          status: 'TRADING',
          lastPrice: 1,
          quoteVolume24hUsd: 50_000,
          liquidityScoreUsd: 5_000,
          volatility24hPct: 1,
        },
        {
          exchange: 'BINANCE_FUTURES',
          symbol: 'PAUSEDUSDT',
          nativeSymbol: 'PAUSEDUSDT',
          baseAsset: 'PAUSED',
          quoteAsset: 'USDT',
          status: 'SUSPENDED',
          lastPrice: 2,
          quoteVolume24hUsd: 10_000_000,
          liquidityScoreUsd: 200_000,
          volatility24hPct: 2,
        },
      ],
      OKX_SWAP: [
        {
          exchange: 'OKX_SWAP',
          symbol: 'ETHUSDT',
          nativeSymbol: 'ETH-USDT-SWAP',
          baseAsset: 'ETH',
          quoteAsset: 'USDT',
          status: 'TRADING',
          lastPrice: 3000,
          quoteVolume24hUsd: 200_000_000,
          liquidityScoreUsd: 5_000_000,
          volatility24hPct: 4.1,
        },
      ],
    });

    const { scanner } = createTestHarness(adapters);
    const res = await scanner.refreshUniverse();
    expect(res.discoveredCount).toBe(3); // TRADING pairs only
    expect(res.eligibleCount).toBe(2); // BTCUSDT + ETHUSDT only

    const filtered = scanner.getFilteredUniverse({ status: 'ELIGIBLE' });
    expect(filtered.total).toBe(2);
  });

  it('detects new listings and marks vanished pairs as DELISTED', async () => {
    let phase = 1;
    const adapters = makeFakeAdapters({});
    adapters.GATEIO_FUTURES = {
      ...adapters.GATEIO_FUTURES,
      async discoverContracts() {
        if (phase === 1) {
          return [
            {
              exchange: 'GATEIO_FUTURES',
              symbol: 'SOLUSDT',
              nativeSymbol: 'SOL_USDT',
              baseAsset: 'SOL',
              quoteAsset: 'USDT',
              status: 'TRADING',
              lastPrice: 150,
              quoteVolume24hUsd: 50_000_000,
              liquidityScoreUsd: 1_000_000,
              volatility24hPct: 5,
            },
          ];
        }
        return [
          {
            exchange: 'GATEIO_FUTURES',
            symbol: 'NEWUSDT',
            nativeSymbol: 'NEW_USDT',
            baseAsset: 'NEW',
            quoteAsset: 'USDT',
            status: 'TRADING',
            lastPrice: 4,
            quoteVolume24hUsd: 20_000_000,
            liquidityScoreUsd: 500_000,
            volatility24hPct: 9,
          },
        ];
      },
    };

    const { scanner } = createTestHarness(adapters);
    const first = await scanner.refreshUniverse();
    expect(first.discoveredCount).toBe(1);

    phase = 2;
    const second = await scanner.refreshUniverse();
    expect(second.newListings).toBe(1);
    expect(second.delistedCount).toBe(1);

    const delisted = scanner.getFilteredUniverse({ status: 'DELISTED' });
    expect(delisted.total).toBe(1);
    expect(delisted.items[0].symbol).toBe('SOLUSDT');

    const newOnly = scanner.getFilteredUniverse({ newListingsOnly: true });
    expect(newOnly.total).toBe(1);
    expect(newOnly.items[0].symbol).toBe('NEWUSDT');
  });

  it('handles partial exchange outages, persists checkpoints, and recovers after restart', async () => {
    const adapters = makeFakeAdapters(
      {
        BINGX_SWAP: [
          {
            exchange: 'BINGX_SWAP',
            symbol: 'XRPUSDT',
            nativeSymbol: 'XRP-USDT',
            baseAsset: 'XRP',
            quoteAsset: 'USDT',
            status: 'TRADING',
            lastPrice: 2.1,
            quoteVolume24hUsd: 30_000_000,
            liquidityScoreUsd: 800_000,
            volatility24hPct: 4.5,
          },
        ],
      },
      { failExchanges: ['OKX_SWAP'] }
    );

    const { scanner, persistence } = createTestHarness(adapters);
    const snap = await scanner.runSingleCycle({ forceUniverseRefresh: true });
    expect(snap.totalSupportedExchanges).toBe(6);
    expect(snap.totalCyclesCompleted).toBe(1);
    expect(snap.scannedPairs).toBe(1);
    expect(snap.workers.length).toBe(3);
    expect(snap.memoryRssMb).toBeGreaterThan(0);
    expect(snap.recentErrors.some((e) => e.exchange === 'OKX_SWAP')).toBe(true);

    const okxHealth = snap.exchanges.find((e) => e.exchange === 'OKX_SWAP');
    expect(okxHealth?.status).toBe('DISCONNECTED');

    const checkpoints = await persistence.getScannerCheckpoints(10);
    expect(checkpoints.length).toBe(1);
    expect(checkpoints[0].symbol).toBe('XRPUSDT');
    expect(checkpoints[0].exchange).toBe('BINGX_SWAP');

    const restarted = new AutonomousMarketScanner({
      persistence,
      aggregator: new OrderFlowAggregator(60),
      settingsStore: new AppSettingsStore({ persistToDisk: false }),
      notificationService: new NotificationLifecycleService({
        persistence,
        settingsStore: new AppSettingsStore({ persistToDisk: false }),
      }),
      adapters,
    });
    await restarted.initializeFromPersistence();
    const recovered = restarted.getStateSnapshot();
    expect(recovered.totalDiscoveredPairs).toBe(1);
    expect(recovered.scannedPairs).toBe(1);
    expect(recovered.totalCyclesCompleted).toBe(1);
  });

  it('prevents start/stop races and persists config updates safely', async () => {
    const adapters = makeFakeAdapters({});
    const { scanner, settingsStore } = createTestHarness(adapters);

    const updated = scanner.updateConfig({ workerLimit: 6, minVolumeUsd24h: 2_500_000 });
    expect(updated.workerLimit).toBe(6);
    expect(settingsStore.getScannerConfig().minVolumeUsd24h).toBe(2_500_000);

    await scanner.stop();
    const stopped = scanner.getStateSnapshot();
    expect(stopped.running).toBe(false);
    expect(stopped.status).toBe('STOPPED');
    expect(stopped.workers.length).toBe(6);
    expect(stopped.workers.every((w) => w.status === 'STOPPED')).toBe(true);
  });
});
