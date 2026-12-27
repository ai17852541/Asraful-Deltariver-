import dotenv from 'dotenv';

dotenv.config();

export interface ServerConfig {
  nodeEnv: string;
  port: number;
  mysql: {
    host: string;
    port: number;
    user: string;
    database: string;
    configured: boolean;
  };
  exchanges: {
    binanceWsUrl: string;
    bybitWsUrl: string;
  };
  telegram: {
    configured: boolean;
  };
  signalConstraints: {
    direction: 'SHORT';
    timeframes: readonly ['15m', '1h'];
    minScore: 80;
    maxLeverage: 15;
    minRiskReward: 2;
    autoExecution: false;
  };
}

function resolveValidWsUrl(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'wss:' || parsed.protocol === 'ws:') {
      return trimmed;
    }
  } catch {
    // Ignore non-URL placeholders such as "Public WebSocket URL"
  }
  return fallback;
}

export function getServerConfig(): ServerConfig {
  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT || 3000),
    mysql: {
      host: process.env.MYSQL_HOST || '127.0.0.1',
      port: Number(process.env.MYSQL_PORT || 3306),
      user: process.env.MYSQL_USER || 'deltariver_app',
      database: process.env.MYSQL_DATABASE || 'asraful_deltariver',
      configured: Boolean(process.env.MYSQL_HOST && process.env.MYSQL_PASSWORD),
    },
    exchanges: {
      binanceWsUrl: resolveValidWsUrl(process.env.BINANCE_FUTURES_WS_URL, 'wss://fstream.binance.com/ws'),
      bybitWsUrl: resolveValidWsUrl(process.env.BYBIT_PERP_WS_URL, 'wss://stream.bybit.com/v5/public/linear'),
    },
    telegram: {
      configured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
    },
    signalConstraints: {
      direction: 'SHORT',
      timeframes: ['15m', '1h'] as const,
      minScore: 80,
      maxLeverage: 15,
      minRiskReward: 2,
      autoExecution: false,
    },
  };
}
