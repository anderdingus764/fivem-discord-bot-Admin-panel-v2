import type { ButtonInteraction } from 'discord.js';
import { activeGroup, knownGroups } from '../adapters/game';
import type { LogSink } from '../audit/logsink';
import { onMain } from '../core/fx';
import { describeError, log } from '../core/log';
import { UserError, type DepartmentKey } from '../core/types';
import { formatDuration, KeyedQueue, md, type Timers } from '../core/util';
import type { Database } from '../database/db';
import { Denied, type Ctx, type Router } from '../discord/router';
import type { PermissionEngine } from '../permissions/engine';
import type { Departments } from './departments';
import type { MemberService } from './members';

interface Shift {
  id: number;
  discordId: string;
  department: DepartmentKey;
  startedAt: number;
  source: 'game' | 'button';
}

export interface ShiftHours {
  week: number;
  total: number;
  lastSeen: number;
}

const MAX_GAP_MS = 180_000;
const WEEK = 7 * 86_400_000;

export class ShiftService {
  private readonly open = new Map<string, Shift>();
  private readonly unsaved = new Map<number, { at: number; reason: string }>();
  private readonly queue = new KeyedQueue();
  private groups = new Set<string>();
  private ready = false;
  private closing = false;

  constructor(
    private readonly db: Database,
    private readonly permissions: PermissionEngine,
    private readonly departments: Departments,
    private readonly members: MemberService,
    private readonly sink: LogSink,
    timers: Timers,
  ) {
    timers.every(60_000, () => void this.beat());
  }

  register(router: Router): void {
    router.component('shift:start', (ctx, d) => this.startButton(ctx, d));
    router.component('shift:end', (ctx, d) => this.endButton(ctx, d));
    router.component('shift:hours', (ctx, d) => this.hoursButton(ctx, d));
  }

  counts(d: DepartmentKey): 'game' | 'button' {
    const group = this.departments.group(d);
    return group && this.groups.has(group) ? 'game' : 'button';
  }

  private async readGroups(): Promise<void> {
    this.groups = new Set(await onMain(knownGroups));
  }

  private key(discordId: string, d: DepartmentKey): string {
    return `${d}:${discordId}`;
  }

  async load(): Promise<void> {
    await this.readGroups();
    const now = Date.now();
    const bootAt = await onMain(() => now - GetGameTimer());
    for (const r of await this.db.query('SELECT id, discord_id, department, started_at, last_seen_at, source FROM dev_discord_shifts WHERE ended_at IS NULL ORDER BY id ASC')) {
      const seen = Number(r.last_seen_at);
      const shift: Shift = { id: Number(r.id), discordId: String(r.discord_id), department: r.department, startedAt: Number(r.started_at), source: r.source === 'game' ? 'game' : 'button' };
      const sameRun = seen >= bootAt - 5000 && now - seen <= MAX_GAP_MS;
      const key = this.key(shift.discordId, shift.department);
      if (sameRun && this.departments.isActive(shift.department) && !this.open.has(key) && (await this.belongs(shift))) this.open.set(key, shift);
      else await this.closeRow(shift.id, seen, 'Server restarted');
    }
    this.ready = true;
    await this.considerAll();
  }

  private async belongs(s: Shift): Promise<boolean> {
    const players = this.permissions.byDiscord(s.discordId);
    if (!players.length || !this.members.find(s.discordId, s.department)) return false;
    if (s.source === 'button') return true;
    const group = this.departments.group(s.department);
    return (await onMain(() => players.map((p) => activeGroup(p.src)))).includes(group);
  }

  async consider(src: number): Promise<void> {
    const id = this.permissions.get(src)?.discordId;
    if (!this.ready || this.closing || !id) return;
    await this.queue.run(id, async () => {
      const sources = this.permissions.byDiscord(id).map((p) => p.src);
      const active = await onMain(() => sources.map((s) => activeGroup(s)));
      for (const d of this.departments.active) {
        if (this.closing) return;
        const open = this.open.get(this.key(id, d));
        if (this.counts(d) === 'button') continue;
        const wanted = active.includes(this.departments.group(d)) && this.members.find(id, d) !== undefined;
        if (wanted && !open) await this.begin(id, d, 'game');
        else if (!wanted && open?.source === 'game') await this.end(open, 'Changed job');
      }
    });
  }

  async considerAll(): Promise<void> {
    for (const p of this.permissions.online()) await this.consider(p.src).catch((error) => log.warn(`A department shift could not be checked: ${describeError(error)}`));
  }

  private async begin(discordId: string, d: DepartmentKey, source: Shift['source']): Promise<void> {
    const now = Date.now();
    const id = await this.db.insert('INSERT INTO dev_discord_shifts (discord_id, department, started_at, last_seen_at, source) VALUES (?, ?, ?, ?, ?)', [discordId, d, now, now, source]);
    this.open.set(this.key(discordId, d), { id, discordId, department: d, startedAt: now, source });
    this.note('Shift started', discordId, d);
  }

  private note(title: string, discordId: string, d: DepartmentKey, length = ''): void {
    const name = this.members.find(discordId, d)?.name;
    this.sink.push('duty_log', { title, lines: [['Who', `${name ? `${md(name, 80)} ` : ''}(<@${discordId}>)`], ['Department', this.departments.short(d)], ['Length', length]] });
  }

  private async end(s: Shift, reason: string): Promise<number> {
    const key = this.key(s.discordId, s.department);
    if (this.open.get(key) !== s) return 0;
    this.open.delete(key);
    const now = Date.now();
    await this.closeRow(s.id, now, reason);
    this.note('Shift ended', s.discordId, s.department, formatDuration(now - s.startedAt));
    return now - s.startedAt;
  }

  private async closeRow(id: number, at: number, reason: string): Promise<void> {
    try {
      await this.db.update('UPDATE dev_discord_shifts SET ended_at = ?, last_seen_at = ?, end_reason = ? WHERE id = ? AND ended_at IS NULL', [at, at, reason.slice(0, 64), id]);
      this.unsaved.delete(id);
    } catch (error) {
      this.unsaved.set(id, { at, reason });
      log.warn(`The end of a department shift could not be saved yet: ${describeError(error)}`);
    }
  }

  left(discordId: string | null | undefined): void {
    if (!discordId || this.permissions.byDiscord(discordId).length) return;
    this.endAll(discordId, 'Left the game server');
  }

  endAll(discordId: string, reason: string, only?: DepartmentKey): void {
    for (const s of [...this.open.values()]) {
      if (s.discordId === discordId && (!only || s.department === only)) void this.queue.run(discordId, () => this.end(s, reason)).catch(() => undefined);
    }
  }

  freeze(): void {
    this.closing = true;
  }

  async closeAll(reason: string): Promise<void> {
    this.closing = true;
    await Promise.all([...this.open.values()].map((s) => this.queue.run(s.discordId, () => this.end(s, reason))));
  }

  private async beat(): Promise<void> {
    if (!this.ready || this.closing) return;
    try {
      for (const [id, row] of this.unsaved) await this.closeRow(id, row.at, row.reason);
      await this.readGroups();
      await this.considerAll();
      const now = Date.now();
      for (const s of [...this.open.values()]) {
        if (this.closing) return;
        if (!this.permissions.byDiscord(s.discordId).length) this.endAll(s.discordId, 'Left the game server');
        else await this.db.update('UPDATE dev_discord_shifts SET last_seen_at = ? WHERE id = ? AND ended_at IS NULL', [now, s.id]);
      }
    } catch (error) {
      log.warn(`Department shifts could not be saved: ${describeError(error)}. This is tried again in a minute.`);
    }
  }

  private mine(ctx: Ctx, raw: string): DepartmentKey {
    const d = this.departments.pick(raw);
    if (!this.members.find(ctx.actor.id, d)) throw new Denied(`You are not on the ${this.departments.short(d)} roster.`);
    return d;
  }

  private automatic(d: DepartmentKey): void {
    if (this.counts(d) === 'game') throw new UserError(`Your hours count by themselves while your ${this.departments.short(d)} job is active in the game.`);
  }

  private async startButton(ctx: Ctx<ButtonInteraction>, raw: string): Promise<void> {
    await ctx.defer();
    const d = this.mine(ctx, raw);
    this.automatic(d);
    await this.queue.run(ctx.actor.id, async () => {
      if (this.open.has(this.key(ctx.actor.id, d))) throw new UserError('Your shift is already running.');
      if (!this.permissions.byDiscord(ctx.actor.id).length) throw new UserError('Join the game server first. A shift only runs while you are in the game with your linked Discord.');
      await this.begin(ctx.actor.id, d, 'button');
    });
    await ctx.reply('Shift started', 'Your hours are being counted. The shift ends by itself when you leave the game.');
  }

  private async endButton(ctx: Ctx<ButtonInteraction>, raw: string): Promise<void> {
    await ctx.defer();
    const d = this.mine(ctx, raw);
    this.automatic(d);
    const length = await this.queue.run(ctx.actor.id, async () => {
      const shift = this.open.get(this.key(ctx.actor.id, d));
      if (!shift) throw new UserError('You have no running shift.');
      return this.end(shift, 'By hand');
    });
    await ctx.reply('Shift ended', `This shift lasted ${formatDuration(length)}.`);
  }

  private async hoursButton(ctx: Ctx<ButtonInteraction>, raw: string): Promise<void> {
    await ctx.defer();
    const d = this.mine(ctx, raw);
    const hours = (await this.hours(d)).get(ctx.actor.id);
    const running = this.open.has(this.key(ctx.actor.id, d));
    await ctx.reply(
      `Your ${this.departments.short(d)} hours`,
      hours ? `**Last 7 days:** ${formatDuration(hours.week)}\n**Total:** ${formatDuration(hours.total)}${running ? '\nYour shift is running now.' : ''}` : 'Not recorded yet. Your first shift starts the count.',
    );
  }

  async hours(d: DepartmentKey): Promise<Map<string, ShiftHours>> {
    const now = Date.now();
    const from = now - WEEK;
    const rows = await this.db.query(
      `SELECT discord_id, SUM(COALESCE(ended_at, ?) - started_at) AS total, MAX(COALESCE(ended_at, ?)) AS seen,
              SUM(CASE WHEN COALESCE(ended_at, ?) <= ? THEN 0 WHEN started_at < ? THEN COALESCE(ended_at, ?) - ? ELSE COALESCE(ended_at, ?) - started_at END) AS week
       FROM dev_discord_shifts WHERE department = ? GROUP BY discord_id`,
      [now, now, now, from, from, now, from, now, d],
    );
    return new Map(rows.map((r) => [String(r.discord_id), { week: Number(r.week ?? 0), total: Number(r.total ?? 0), lastSeen: Number(r.seen) }]));
  }

  running(d: DepartmentKey): number {
    return [...this.open.values()].filter((s) => s.department === d).length;
  }
}
