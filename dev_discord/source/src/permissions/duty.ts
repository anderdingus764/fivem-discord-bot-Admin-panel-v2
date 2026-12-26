import { hasCharacter } from '../adapters/game';
import type { Audit } from '../audit/audit';
import type { Config } from '../config/config';
import { onMain } from '../core/fx';
import { describeError, log } from '../core/log';
import { UserError } from '../core/types';
import { formatDuration, KeyedQueue, type Timers } from '../core/util';
import type { Database } from '../database/db';
import type { Bot } from '../discord/bot';
import type { Registry } from '../setup/registry';
import type { PermissionEngine, PlayerAccess } from './engine';

interface Session {
  id: number;
  name: string;
  startedAt: number;
  automatic: boolean;
  idleMs: number;
  idleSince: number | null;
  activeFrom: number;
}

export interface DutyView {
  on: boolean;
  automatic: boolean;
  startedAt: number | null;
  idle: boolean;
  idleMs: number;
  paused: boolean;
}

export interface DutyChange extends DutyView {
  reason: string;
}

export interface Hours {
  total: number;
  idle: number;
}

const MAX_GAP_MS = 180_000;
const MAX_IDLE_REPORT_MS = 3_600_000;

export class DutyService {
  ready = false;
  onChanged: (src: number, change: DutyChange) => void = () => undefined;

  private readonly open = new Map<string, Session>();
  private readonly paused = new Map<string, number>();
  private readonly characters = new Set<number>();
  private readonly clients = new Set<number>();
  private readonly unsaved = new Map<number, { at: number; idle: number; reason: string }>();
  private readonly queue = new KeyedQueue();
  private readonly roleQueue = new KeyedQueue();
  private idleReporter: string | null = null;
  private closing = false;
  private warnedAt = 0;
  private bootAt = 0;

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly bot: Bot,
    private readonly registry: Registry,
    private readonly permissions: PermissionEngine,
    private readonly audit: Audit,
    timers: Timers,
  ) {
    timers.every(60_000, () => void this.beat());
    timers.every(5000, () => {
      for (const p of this.permissions.online()) if (this.wanted(p)) void this.consider(p.src);
    });
  }

  async load(): Promise<void> {
    const now = Date.now();
    this.bootAt = await onMain(() => now - GetGameTimer());

    for (const row of await this.db.query('SELECT discord_id, player_src, boot_at FROM dev_discord_duty_pauses')) {
      const id = String(row.discord_id);
      const src = Number(row.player_src);
      const same = Math.abs(Number(row.boot_at) - this.bootAt) < 60_000 && this.permissions.get(src)?.discordId === id;
      if (same) this.paused.set(id, src);
      else await this.forgetPause(id);
    }

    const rows = await this.db.query('SELECT id, discord_id, started_at, last_seen_at, idle_ms, started_by FROM dev_discord_duty_sessions WHERE ended_at IS NULL ORDER BY id ASC');
    for (const row of rows) {
      const id = String(row.discord_id);
      const lastSeen = Number(row.last_seen_at);
      const automatic = row.started_by === 'automatic';
      const player = this.permissions.byDiscord(id)[0];
      const here = Boolean(player) || !(automatic || this.config.duty.requireInGame);
      const sameRun = lastSeen >= this.bootAt - 5000 && now - lastSeen <= MAX_GAP_MS;
      if (here && sameRun && !this.open.has(id) && !this.paused.has(id)) {
        this.open.set(id, { id: Number(row.id), name: player?.name ?? id, startedAt: Number(row.started_at), automatic, idleMs: Number(row.idle_ms), idleSince: null, activeFrom: lastSeen });
      } else await this.closeRow(Number(row.id), lastSeen, Number(row.idle_ms), 'Server restarted');
    }
    this.ready = true;
    for (const p of this.permissions.online()) if (this.wanted(p)) void this.consider(p.src);
  }

  isOnDuty(discordId: string | null | undefined): boolean {
    return Boolean(discordId && this.open.has(discordId));
  }

  count(): number {
    return this.open.size;
  }

  startedAt(discordId: string): number | null {
    return this.open.get(discordId)?.startedAt ?? null;
  }

  view(discordId: string | null | undefined): DutyView {
    const s = discordId ? this.open.get(discordId) : undefined;
    return {
      on: Boolean(s),
      automatic: s?.automatic ?? false,
      startedAt: s?.startedAt ?? null,
      idle: Boolean(s && s.idleSince !== null),
      idleMs: s ? this.idleAt(s, Date.now()) : 0,
      paused: Boolean(discordId && this.paused.has(discordId)),
    };
  }

  characterLoaded(src: number): void {
    this.characters.add(src);
    void this.consider(src);
  }

  clientReady(src: number): void {
    this.clients.add(src);
    void this.consider(src);
  }

  private wanted(p: PlayerAccess | undefined): p is PlayerAccess & { discordId: string } {
    return Boolean(this.config.duty.automatic && this.ready && !this.closing && p?.rank && p.discordId && !this.open.has(p.discordId) && !this.paused.has(p.discordId));
  }

  async consider(src: number): Promise<void> {
    const p = this.permissions.get(src);
    if (!this.wanted(p)) return;
    try {
      const loaded = await onMain(() => this.characters.has(src) || (hasCharacter(src) ?? this.clients.has(src)));
      if (!loaded) return;
      await this.queue.run(p.discordId, async () => {
        const now = this.permissions.get(src);
        if (now?.discordId === p.discordId && this.wanted(now)) await this.begin(p.discordId, now.name, true);
      });
    } catch (error) {
      if (Date.now() - this.warnedAt < 60_000) return;
      this.warnedAt = Date.now();
      log.warn(`Someone could not be clocked on yet: ${describeError(error)}. This is tried again every few seconds.`);
    }
  }

  private async begin(discordId: string, name: string, automatic: boolean): Promise<void> {
    const now = Date.now();
    const id = await this.db.insert('INSERT INTO dev_discord_duty_sessions (discord_id, started_at, last_seen_at, started_by) VALUES (?, ?, ?, ?)', [discordId, now, now, automatic ? 'automatic' : 'manual']);
    this.open.set(discordId, { id, name, startedAt: now, automatic, idleMs: 0, idleSince: null, activeFrom: now });
    const reason = automatic ? 'Automatic' : 'By hand';
    this.changed(discordId, reason);
    void this.syncRole(discordId);
    await this.audit.record({ actorId: discordId, actorName: name, action: 'Went on duty', reason, channel: 'duty_log' });
  }

  start(discordId: string, name: string): Promise<void> {
    return this.queue.run(discordId, async () => {
      if (this.open.has(discordId)) throw new UserError('You are already on duty.');
      if (this.config.duty.requireInGame && !this.permissions.byDiscord(discordId).some((p) => p.rank)) {
        throw new UserError('Join the game server first. Duty starts when you are connected with your linked Discord.');
      }
      await this.begin(discordId, name, false);
      await this.unpause(discordId);
    });
  }

  pause(discordId: string, name: string): Promise<number> {
    return this.queue.run(discordId, async () => {
      const src = this.permissions.byDiscord(discordId)[0]?.src;
      if (!this.open.has(discordId) && (src === undefined || this.paused.has(discordId))) throw new UserError('You are not on duty.');
      if (src !== undefined) {
        this.paused.set(discordId, src);
        await this.db
          .update(
            `INSERT INTO dev_discord_duty_pauses (discord_id, player_src, boot_at) VALUES (?, ?, ?)
             ON DUPLICATE KEY UPDATE player_src = VALUES(player_src), boot_at = VALUES(boot_at)`,
            [discordId, src, this.bootAt],
          )
          .catch((error) => log.warn(`A clock-off is only remembered until dev_discord restarts: ${describeError(error)}`));
      }
      return (await this.end(discordId, name, 'By hand')) ?? 0;
    });
  }

  private async unpause(discordId: string): Promise<void> {
    if (this.paused.delete(discordId)) await this.forgetPause(discordId);
  }

  private async forgetPause(discordId: string): Promise<void> {
    await this.db.update('DELETE FROM dev_discord_duty_pauses WHERE discord_id = ?', [discordId]).catch((error) => log.warn(`An old clock-off was not cleared: ${describeError(error)}`));
  }

  stop(discordId: string, name: string, reason: string): Promise<number | null> {
    return this.queue.run(discordId, () => this.end(discordId, name, reason));
  }

  private async end(discordId: string, name: string, reason: string): Promise<number | null> {
    const session = this.open.get(discordId);
    if (!session) return null;
    this.open.delete(discordId);
    const now = Date.now();
    const length = now - session.startedAt;
    const idle = this.idleAt(session, now);
    this.changed(discordId, reason);
    void this.syncRole(discordId);
    await this.closeRow(session.id, now, idle, reason);
    await this.audit.record({
      actorId: discordId,
      actorName: name === discordId ? session.name : name,
      action: 'Went off duty',
      after: `${formatDuration(length)}, ${formatDuration(length - idle)} active`,
      reason,
      channel: 'duty_log',
    });
    return length;
  }

  left(src: number, access: PlayerAccess | undefined): void {
    this.characters.delete(src);
    this.clients.delete(src);
    const id = access?.discordId;
    if (!id) return;
    if (this.paused.get(id) === src) void this.unpause(id);
    if (!this.belongsHere(id)) void this.stop(id, access.name, 'Left the game server').catch(() => undefined);
  }

  private belongsHere(discordId: string): boolean {
    if (this.permissions.byDiscord(discordId).length) return true;
    return !(this.config.duty.requireInGame || this.open.get(discordId)?.automatic);
  }

  freeze(): void {
    this.closing = true;
  }

  async closeAll(reason: string): Promise<void> {
    this.closing = true;
    await Promise.all([...this.open.keys()].map((id) => this.stop(id, id, reason)));
  }

  private async closeRow(id: number, at: number, idle: number, reason: string): Promise<void> {
    try {
      await this.db.update('UPDATE dev_discord_duty_sessions SET ended_at = ?, last_seen_at = ?, idle_ms = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL', [at, at, idle, reason.slice(0, 64), id]);
      this.unsaved.delete(id);
    } catch (error) {
      this.unsaved.set(id, { at, idle, reason });
      log.warn(`The end of a shift could not be saved yet: ${describeError(error)}`);
    }
  }

  private idleAt(s: Session, now: number): number {
    const running = s.idleSince === null ? 0 : now - s.idleSince;
    return Math.min(Math.max(0, now - s.startedAt), Math.max(0, s.idleMs + running));
  }

  setIdle(discordId: string, idle: boolean, forMs: number, reporter: string): boolean {
    const s = this.open.get(discordId);
    if (!s || idle === (s.idleSince !== null)) return false;
    const now = Date.now();
    this.idleReporter = reporter;
    if (idle) s.idleSince = Math.max(s.activeFrom, now - Math.min(MAX_IDLE_REPORT_MS, Math.max(0, forMs)));
    else this.wake(s, now);
    this.changed(discordId, idle ? 'Idle' : 'Active again');
    return true;
  }

  private wake(s: Session, now: number): void {
    s.idleMs = this.idleAt(s, now);
    s.idleSince = null;
    s.activeFrom = now;
  }

  reporterStopped(resource: string): void {
    if (resource !== this.idleReporter) return;
    for (const s of this.open.values()) if (s.idleSince !== null) this.wake(s, Date.now());
  }

  async hours(discordId: string): Promise<{ week: Hours; month: Hours; total: Hours }> {
    const now = Date.now();
    const since = async (from: number): Promise<Hours> => {
      const row = await this.db.one(
        `SELECT SUM(COALESCE(ended_at, ?) - CASE WHEN started_at < ? THEN ? ELSE started_at END) AS total, SUM(idle_ms) AS idle
         FROM dev_discord_duty_sessions WHERE discord_id = ? AND COALESCE(ended_at, ?) > ?`,
        [now, from, from, discordId, now, from],
      );
      const total = Number(row?.total ?? 0);
      return { total, idle: Math.min(total, Number(row?.idle ?? 0)) };
    };
    return { week: await since(now - 7 * 86_400_000), month: await since(now - 30 * 86_400_000), total: await since(0) };
  }

  async activity(days: number): Promise<{ discordId: string; total: number; idle: number; shifts: number; lastSeenAt: number; onDuty: boolean }[]> {
    const now = Date.now();
    const from = now - days * 86_400_000;
    const rows = await this.db.query(
      `SELECT discord_id, SUM(COALESCE(ended_at, ?) - CASE WHEN started_at < ? THEN ? ELSE started_at END) AS total, SUM(idle_ms) AS idle, COUNT(*) AS shifts, MAX(last_seen_at) AS seen
       FROM dev_discord_duty_sessions WHERE COALESCE(ended_at, ?) > ? GROUP BY discord_id ORDER BY total DESC LIMIT 200`,
      [now, from, from, now, from],
    );
    return rows.map((r) => {
      const total = Number(r.total ?? 0);
      const discordId = String(r.discord_id);
      return { discordId, total, idle: Math.min(total, Number(r.idle ?? 0)), shifts: Number(r.shifts), lastSeenAt: Number(r.seen), onDuty: this.open.has(discordId) };
    });
  }

  private async beat(): Promise<void> {
    const now = Date.now();
    for (const [id, row] of this.unsaved) await this.closeRow(id, row.at, row.idle, row.reason);
    for (const [discordId, session] of this.open) {
      if (this.closing) return;
      if (!this.belongsHere(discordId)) {
        void this.stop(discordId, discordId, 'Left the game server').catch(() => undefined);
        continue;
      }
      await this.db
        .update('UPDATE dev_discord_duty_sessions SET last_seen_at = ?, idle_ms = ? WHERE id = ? AND ended_at IS NULL', [now, this.idleAt(session, now), session.id])
        .catch(() => undefined);
    }
  }

  private changed(discordId: string, reason: string): void {
    const change: DutyChange = { ...this.view(discordId), reason };
    for (const p of this.permissions.byDiscord(discordId)) this.onChanged(p.src, change);
  }

  private syncRole(discordId: string): Promise<void> {
    return this.roleQueue.run(discordId, async () => {
      const guild = this.bot.guild;
      const roleId = this.registry.roleId('on_duty');
      if (!guild || !roleId || !guild.roles.cache.has(roleId)) return;
      try {
        const member = await guild.members.fetch(discordId);
        const on = this.open.has(discordId);
        if (on === member.roles.cache.has(roleId)) return;
        if (on) await member.roles.add(roleId, 'On duty');
        else await member.roles.remove(roleId, 'Off duty');
      } catch (error) {
        log.warn(`The Staff On Duty role could not be updated: ${describeError(error)}`);
      }
    });
  }

  async tidyRoles(): Promise<void> {
    const guild = this.bot.guild;
    const roleId = this.registry.roleId('on_duty');
    const role = roleId ? guild?.roles.cache.get(roleId) : null;
    if (!role) return;
    for (const member of [...role.members.values()]) if (!this.open.has(member.id)) await this.syncRole(member.id);
    for (const id of [...this.open.keys()]) if (!role.members.has(id)) await this.syncRole(id);
  }
}
