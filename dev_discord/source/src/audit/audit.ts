import { log } from '../core/log';
import type { LogChannel } from '../core/types';
import { cleanText, md } from '../core/util';
import type { Database } from '../database/db';
import type { LogSink } from './logsink';

export interface AuditEntry {
  actorId: string;
  actorName: string;
  action: string;
  targetId?: string;
  targetName?: string;
  reason?: string;
  before?: string;
  after?: string;
  channel?: LogChannel;
  level?: 'info' | 'warn' | 'error';
}

export const SYSTEM = { actorId: 'system', actorName: 'Dev Control' };

export class Audit {
  constructor(private readonly db: Database, private readonly sink: LogSink) {}

  async require(e: AuditEntry): Promise<void> {
    await this.db.insert(
      `INSERT INTO dev_discord_audit_log (created_at, actor_id, actor_name, action, target_id, target_name, reason, before_value, after_value)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        Date.now(),
        e.actorId.slice(0, 80),
        cleanText(e.actorName, 100),
        e.action.slice(0, 64),
        (e.targetId ?? '').slice(0, 80),
        cleanText(e.targetName ?? '', 100),
        cleanText(e.reason ?? '', 500),
        cleanText(e.before ?? '', 500),
        cleanText(e.after ?? '', 500),
      ],
    );
    this.show(e);
  }

  async record(e: AuditEntry): Promise<void> {
    try {
      await this.require(e);
    } catch (error) {
      log.error(`Audit entry "${e.action}" could not be saved to the database`, error);
      this.show(e);
    }
  }

  private show(e: AuditEntry): void {
    const mention = (id: string | undefined, name: string | undefined): string => {
      const safe = md(name ?? '', 100);
      return id && /^\d{15,21}$/.test(id) ? `${safe} (<@${id}>)` : safe;
    };
    this.sink.push(e.channel ?? 'admin_log', {
      title: e.action,
      level: e.level,
      lines: [
        ['By', mention(e.actorId, e.actorName)],
        ['Target', mention(e.targetId, e.targetName)],
        ['Before', md(e.before ?? '', 300)],
        ['After', md(e.after ?? '', 300)],
        ['Reason', md(e.reason ?? '', 500)],
      ],
    });
  }

  async forTarget(targetId: string, limit = 200): Promise<Record<string, any>[]> {
    return this.db.query(
      `SELECT created_at, actor_name, action, target_name, reason, after_value FROM dev_discord_audit_log WHERE target_id = ? ORDER BY id ASC LIMIT ${Math.min(500, Math.max(1, Math.floor(limit)))}`,
      [targetId],
    );
  }
}
