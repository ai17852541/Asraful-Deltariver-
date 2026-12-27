import { getServerConfig } from '../config/env.ts';
import { LocalDevStorageAdapter } from './localDevAdapter.ts';
import { MySqlPersistenceAdapter } from './mysqlAdapter.ts';
import type { PersistenceAdapter } from './types.ts';

export async function createPersistenceAdapter(): Promise<PersistenceAdapter> {
  const config = getServerConfig();
  const host = process.env.MYSQL_HOST?.trim() || '';
  const port = Number(process.env.MYSQL_PORT || 3306);
  const user = process.env.MYSQL_USER?.trim() || '';
  const password = process.env.MYSQL_PASSWORD ?? '';
  const database = process.env.MYSQL_DATABASE?.trim() || config.mysql.database || 'asraful_deltariver';

  const mysqlConfigured = Boolean(host && user && password && database);

  if (!mysqlConfigured) {
    return new LocalDevStorageAdapter({
      databaseName: database,
      mysqlConfigured: false,
      fallbackReason: 'MySQL credentials not configured in environment; running Local Development Storage Adapter.',
    });
  }

  const mysqlAdapter = new MySqlPersistenceAdapter({
    host,
    port,
    user,
    password,
    database,
  });

  try {
    await mysqlAdapter.verifyConnection();
    return mysqlAdapter;
  } catch (err) {
    await mysqlAdapter.close().catch(() => {});
    const reason = err instanceof Error ? err.message : 'MySQL connection check failed';
    return new LocalDevStorageAdapter({
      databaseName: database,
      mysqlConfigured: true,
      fallbackReason: `MySQL unreachable (${reason}); falling back to Local Development Storage Adapter.`,
    });
  }
}
