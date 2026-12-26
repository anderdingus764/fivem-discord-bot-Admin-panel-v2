import { fxExports, onMain, resourceStarted, RESOURCE } from '../core/fx';
import { log } from '../core/log';
import { sleep, withTimeout } from '../core/util';

export type SqlValue = string | number | null;

const QUERY_TIMEOUT_MS = 15_000;
const MIGRATIONS = ['001_initial', '002_duty', '003_community'];

export class Database {
  ready = false;

  private call<T>(method: 'query' | 'update' | 'insert', sql: string, params: SqlValue[]): Promise<T> {
    const work = new Promise<T>((resolve, reject) => {
      onMain(() => {
        if (!resourceStarted('oxmysql')) throw new Error('oxmysql is not started');
        fxExports().oxmysql[method](
          sql,
          params,
          (result: T, error?: unknown) => (error ? reject(new Error(String(error))) : resolve(result)),
          RESOURCE,
          true,
        );
      }).catch(reject);
    });
    return withTimeout(work, QUERY_TIMEOUT_MS, 'The database did not answer within 15 seconds');
  }

  async query<T = Record<string, any>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    const rows = await this.call<T[] | null>('query', sql, params);
    return Array.isArray(rows) ? rows : [];
  }

  async one<T = Record<string, any>>(sql: string, params: SqlValue[] = []): Promise<T | null> {
    return (await this.query<T>(sql, params))[0] ?? null;
  }

  async update(sql: string, params: SqlValue[] = []): Promise<number> {
    return Number((await this.call<number | null>('update', sql, params)) ?? 0);
  }

  async insert(sql: string, params: SqlValue[] = []): Promise<number> {
    return Number((await this.call<number | null>('insert', sql, params)) ?? 0);
  }

  async connect(attempts = 6): Promise<void> {
    let last: unknown = new Error('oxmysql is not started');
    for (let i = 0; i < attempts; i++) {
      try {
        await this.query('SELECT 1 AS ok');
        return;
      } catch (error) {
        last = error;
        if (i < attempts - 1) await sleep(2500);
      }
    }
    throw last;
  }

  async migrate(): Promise<number> {
    await this.query(
      `CREATE TABLE IF NOT EXISTS dev_discord_migrations (
        name VARCHAR(64) NOT NULL,
        applied_at BIGINT NOT NULL,
        PRIMARY KEY (name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    );
    const done = new Set((await this.query<{ name: string }>('SELECT name FROM dev_discord_migrations')).map((r) => r.name));
    let applied = 0;
    for (const name of MIGRATIONS) {
      if (done.has(name)) continue;
      const file = await onMain(() => LoadResourceFile(RESOURCE, `migrations/${name}.sql`));
      if (!file) throw new Error(`migrations/${name}.sql is missing. Upload the whole dev_discord folder again.`);
      for (const statement of splitSql(file)) await this.query(statement);
      await this.update('INSERT INTO dev_discord_migrations (name, applied_at) VALUES (?, ?)', [name, Date.now()]);
      applied++;
      log.info(`Database migration ${name} applied.`);
    }
    this.ready = true;
    return applied;
  }
}

export function splitSql(file: string): string[] {
  return file
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n')
    .split(/;[ \t]*(?:\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}
