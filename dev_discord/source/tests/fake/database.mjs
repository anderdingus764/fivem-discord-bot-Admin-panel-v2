import { DatabaseSync } from 'node:sqlite';

export class FakeDatabase {
  constructor() {
    this.db = new DatabaseSync(':memory:');
    this.statements = new Set();
    this.down = false;
    this.failOn = null;
  }

  translate(sql) {
    const indexes = [];
    let out = sql.trim();
    if (/^ALTER TABLE \w+ MODIFY COLUMN \w+ TEXT/.test(out)) return ['SELECT 1'];
    const add = /^ALTER TABLE (\w+) ADD COLUMN IF NOT EXISTS (\w+)/.exec(out);
    if (add) {
      if (this.all(`PRAGMA table_info(${add[1]})`).some((c) => c.name === add[2])) return ['SELECT 1'];
      return [out.replace(' IF NOT EXISTS', '')];
    }
    const table = /^CREATE TABLE IF NOT EXISTS (\w+)/.exec(out)?.[1];
    if (table) {
      out = out.replace(/,\s*UNIQUE KEY (\w+) (\([^)]*\))/g, (_, name, cols) => (indexes.push(`CREATE UNIQUE INDEX IF NOT EXISTS ${name} ON ${table} ${cols}`), ''));
      out = out.replace(/,\s*KEY (\w+) (\([^)]*\))/g, (_, name, cols) => (indexes.push(`CREATE INDEX IF NOT EXISTS ${name} ON ${table} ${cols}`), ''));
      if (/AUTO_INCREMENT/.test(out)) out = out.replace(/id (?:BIGINT|INT) UNSIGNED NOT NULL AUTO_INCREMENT/, 'id INTEGER PRIMARY KEY AUTOINCREMENT').replace(/,\s*PRIMARY KEY \(id\)/, '');
      out = out.replace(/\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4$/, ')');
    }
    out = out.replace(/ON DUPLICATE KEY UPDATE/g, 'ON CONFLICT DO UPDATE SET').replace(/VALUES\((\w+)\)/g, 'excluded.$1');
    return [out, ...indexes];
  }

  run(method, sql, params) {
    if (this.down) throw new Error('connect ECONNREFUSED 127.0.0.1:3306');
    if (this.failOn?.test(sql)) throw new Error('simulated database failure');
    this.statements.add(sql);
    const marks = (sql.match(/\?/g) ?? []).length;
    if (marks !== params.length) throw new Error(`placeholder count ${marks} does not match ${params.length} values: ${sql}`);
    for (const p of params) if (!(p === null || typeof p === 'string' || (typeof p === 'number' && Number.isFinite(p)))) throw new Error(`bad parameter ${typeof p} in ${sql}`);
    let result;
    for (const statement of this.translate(sql)) {
      const prepared = this.db.prepare(statement);
      if (method === 'query' && /^SELECT/i.test(statement)) result = prepared.all(...params).map((r) => ({ ...r }));
      else result = prepared.run(...params);
    }
    if (method === 'insert') return Number(result.lastInsertRowid);
    if (method === 'update') return Number(result.changes);
    return Array.isArray(result) ? result : { affectedRows: Number(result?.changes ?? 0) };
  }

  all(sql, ...params) {
    return this.db.prepare(sql).all(...params);
  }
}
