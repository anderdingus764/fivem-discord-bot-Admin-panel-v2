import { ROLE_KEYS, type ChannelKey, type RoleKey } from '../core/types';
import type { Database } from '../database/db';

export type ObjectKind = 'role' | 'category' | 'channel' | 'message';

export interface SavedObject {
  key: string;
  kind: ObjectKind;
  discordId: string | null;
  state: 'pending' | 'created';
  contentHash: string | null;
  requestedAt: number;
}

export class Registry {
  private readonly objects = new Map<string, SavedObject>();
  private readonly roleById = new Map<string, RoleKey>();

  constructor(private readonly db: Database, readonly guildId: string) {}

  async load(): Promise<void> {
    const rows = await this.db.query(
      'SELECT object_key, kind, discord_id, state, content_hash, requested_at FROM dev_discord_objects WHERE guild_id = ?',
      [this.guildId],
    );
    this.objects.clear();
    for (const r of rows) {
      this.objects.set(r.object_key, {
        key: r.object_key,
        kind: r.kind,
        discordId: r.discord_id ? String(r.discord_id) : null,
        state: r.state === 'created' ? 'created' : 'pending',
        contentHash: r.content_hash ?? null,
        requestedAt: Number(r.requested_at),
      });
    }
    this.reindex();
  }

  private reindex(): void {
    this.roleById.clear();
    for (const o of this.objects.values()) {
      if (o.kind === 'role' && o.state === 'created' && o.discordId) this.roleById.set(o.discordId, o.key.slice('role.'.length) as RoleKey);
    }
  }

  get(key: string): SavedObject | undefined {
    return this.objects.get(key);
  }

  private id(key: string): string | null {
    const o = this.objects.get(key);
    return o?.state === 'created' ? o.discordId : null;
  }

  roleId(key: RoleKey): string | null {
    return this.id(`role.${key}`);
  }

  channelId(key: ChannelKey): string | null {
    return this.id(`channel.${key}`);
  }

  categoryId(key: string): string | null {
    return this.id(`category.${key}`);
  }

  messageId(key: string): string | null {
    return this.id(`message.${key}`);
  }

  roleKey(discordRoleId: string): RoleKey | undefined {
    return this.roleById.get(discordRoleId);
  }

  roleKeys(discordRoleIds: Iterable<string>): RoleKey[] {
    const held = new Set<RoleKey | undefined>();
    for (const id of discordRoleIds) held.add(this.roleById.get(id));
    return ROLE_KEYS.filter((key) => held.has(key));
  }

  async markPending(key: string, kind: ObjectKind): Promise<void> {
    const now = Date.now();
    await this.db.update(
      `INSERT INTO dev_discord_objects (guild_id, object_key, kind, discord_id, state, content_hash, requested_at, updated_at)
       VALUES (?, ?, ?, NULL, 'pending', NULL, ?, ?)
       ON DUPLICATE KEY UPDATE discord_id = NULL, state = 'pending', content_hash = NULL, requested_at = VALUES(requested_at), updated_at = VALUES(updated_at)`,
      [this.guildId, key, kind, now, now],
    );
    this.objects.set(key, { key, kind, discordId: null, state: 'pending', contentHash: null, requestedAt: now });
    this.reindex();
  }

  async markCreated(key: string, discordId: string, contentHash: string | null = null): Promise<void> {
    await this.db.update(
      "UPDATE dev_discord_objects SET discord_id = ?, state = 'created', content_hash = ?, updated_at = ? WHERE guild_id = ? AND object_key = ?",
      [discordId, contentHash, Date.now(), this.guildId, key],
    );
    const saved = this.objects.get(key);
    if (saved) Object.assign(saved, { discordId, state: 'created', contentHash });
    this.reindex();
  }

  async stepTime(step: string): Promise<number> {
    const row = await this.db.one('SELECT status, updated_at FROM dev_discord_setup_steps WHERE guild_id = ? AND step_key = ?', [this.guildId, step]);
    return row?.status === 'done' ? Number(row.updated_at) : 0;
  }

  isNewSince(key: string, time: number): boolean {
    const o = this.objects.get(key);
    return o?.state === 'created' && o.requestedAt > time;
  }

  async saveStep(step: string, status: 'running' | 'done' | 'failed'): Promise<void> {
    await this.db.update(
      `INSERT INTO dev_discord_setup_steps (guild_id, step_key, status, updated_at) VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE status = VALUES(status), updated_at = VALUES(updated_at)`,
      [this.guildId, step, status, Date.now()],
    );
  }
}
