import { randomInt } from 'node:crypto';
import { UserError, type DepartmentKey, type DivisionKey, type RankKey } from '../core/types';
import { cleanText } from '../core/util';
import type { Database } from '../database/db';
import { isDuplicate, type StyleService } from '../rosters/styles';
import type { Departments } from './departments';

export interface Member {
  id: number;
  discordId: string;
  name: string;
  department: DepartmentKey;
  rank: RankKey;
  division: DivisionKey | null;
  badge: number;
  callsign: string;
  notes: string;
  joinedAt: number | null;
  promotedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface Author {
  id: string;
  name: string;
}

export interface HistoryLine {
  at: number;
  area: string;
  name: string;
  action: string;
  before: string;
  after: string;
  actor: string;
  reason: string;
}

export interface NewMember {
  discordId: string;
  name: string;
  department: DepartmentKey;
  rank: RankKey;
  division: DivisionKey | null;
  joinedAt: number | null;
}

const ATTEMPTS = 12;

export class MemberService {
  onChange: (department: DepartmentKey) => void = () => undefined;
  private readonly active = new Map<number, Member>();

  constructor(
    private readonly db: Database,
    private readonly guildId: string,
    private readonly departments: Departments,
    private readonly styles: StyleService,
  ) {}

  async load(): Promise<void> {
    const rows = await this.db.query("SELECT * FROM dev_discord_members WHERE guild_id = ? AND status = 'active'", [this.guildId]);
    this.active.clear();
    for (const r of rows) {
      if (!this.departments.isActive(r.department) || !this.departments.rank(r.department, String(r.rank_key))) continue;
      this.active.set(Number(r.id), {
        id: Number(r.id),
        discordId: String(r.discord_id),
        name: String(r.name),
        department: r.department,
        rank: r.rank_key as RankKey,
        division: (r.division as DivisionKey | null) ?? null,
        badge: Number(r.badge),
        callsign: String(r.callsign),
        notes: String(r.notes ?? ''),
        joinedAt: r.joined_at === null ? null : Number(r.joined_at),
        promotedAt: r.promoted_at === null ? null : Number(r.promoted_at),
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      });
    }
  }

  all(): Member[] {
    return [...this.active.values()];
  }

  byId(id: number): Member | undefined {
    return this.active.get(id);
  }

  of(d: DepartmentKey): Member[] {
    return this.all().filter((m) => m.department === d);
  }

  careers(discordId: string): Member[] {
    return this.all().filter((m) => m.discordId === discordId);
  }

  find(discordId: string, d: DepartmentKey): Member | undefined {
    return this.careers(discordId).find((m) => m.department === d);
  }

  private async numbers(d: DepartmentKey): Promise<{ badge: number; callsign: string }> {
    const rows = await this.db.query("SELECT badge, callsign FROM dev_discord_members WHERE guild_id = ? AND status = 'active'", [this.guildId]);
    const badges = new Set(rows.map((r) => Number(r.badge)));
    const callsigns = new Set(rows.map((r) => String(r.callsign)));
    const { from, to } = this.styles.badges(d);
    const free: number[] = [];
    for (let n = from; n <= to; n++) if (!badges.has(n)) free.push(n);
    const format = this.styles.callsigns(d);
    let index = 0;
    while (index < format.size && callsigns.has(format.make(index))) index++;
    if (!free.length || index === format.size) throw new UserError(`${this.departments.short(d)} has no free badge numbers or callsigns left.`);
    return { badge: free[randomInt(free.length)]!, callsign: format.make(index) };
  }

  async create(n: NewMember): Promise<Member> {
    const activeKey = `${this.guildId}:${n.department}:${n.discordId}`;
    for (let attempt = 1; ; attempt++) {
      const { badge, callsign } = await this.numbers(n.department);
      const now = Date.now();
      try {
        const id = await this.db.insert(
          `INSERT INTO dev_discord_members (guild_id, discord_id, name, department, rank_key, division, badge, callsign, status, joined_at, created_at, updated_at, active_key, badge_key, callsign_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
          [this.guildId, n.discordId, cleanText(n.name, 100) || n.discordId, n.department, n.rank, n.division, badge, callsign, n.joinedAt, now, now, activeKey, `${this.guildId}:${badge}`, `${this.guildId}:${callsign}`],
        );
        const member: Member = { ...n, id, name: cleanText(n.name, 100) || n.discordId, badge, callsign, notes: '', promotedAt: null, createdAt: now, updatedAt: now };
        this.active.set(id, member);
        this.onChange(n.department);
        return member;
      } catch (error) {
        if (!isDuplicate(error)) throw error;
        if (await this.db.one('SELECT id FROM dev_discord_members WHERE active_key = ?', [activeKey])) throw new UserError(`They are already on the ${this.departments.short(n.department)} roster.`);
        if (attempt >= ATTEMPTS) throw error;
      }
    }
  }

  async change(m: Member, next: { rank?: RankKey; division?: DivisionKey | null; promotedAt?: number | null }): Promise<void> {
    const rank = next.rank ?? m.rank;
    const division = next.division === undefined ? m.division : next.division;
    const promotedAt = next.promotedAt === undefined ? m.promotedAt : next.promotedAt;
    const now = Date.now();
    const changed = await this.db.update("UPDATE dev_discord_members SET rank_key = ?, division = ?, promoted_at = ?, updated_at = ? WHERE id = ? AND status = 'active'", [rank, division, promotedAt, now, m.id]);
    if (!changed) throw new UserError('That record was just changed by someone else. Try again.');
    Object.assign(m, { rank, division, promotedAt, updatedAt: now });
    this.onChange(m.department);
  }

  async setName(m: Member, name: string): Promise<void> {
    const clean = cleanText(name, 100);
    if (!clean || clean === m.name) return;
    await this.db.update('UPDATE dev_discord_members SET name = ? WHERE id = ?', [clean, m.id]);
    m.name = clean;
    this.onChange(m.department);
  }

  async setNote(m: Member, note: string): Promise<void> {
    await this.db.update('UPDATE dev_discord_members SET notes = ? WHERE id = ?', [note, m.id]);
    m.notes = note;
    this.onChange(m.department);
  }

  async end(m: Member, reason: string): Promise<void> {
    const now = Date.now();
    const changed = await this.db.update(
      "UPDATE dev_discord_members SET status = 'ended', ended_at = ?, end_reason = ?, updated_at = ?, active_key = NULL, badge_key = NULL, callsign_key = NULL WHERE id = ? AND status = 'active'",
      [now, cleanText(reason, 500), now, m.id],
    );
    this.active.delete(m.id);
    if (!changed) throw new UserError('That record was already ended.');
    this.onChange(m.department);
  }

  async restore(m: Member): Promise<void> {
    const keys = [`${this.guildId}:${m.department}:${m.discordId}`, `${this.guildId}:${m.badge}`, `${this.guildId}:${m.callsign}`];
    await this.db.update(
      "UPDATE dev_discord_members SET status = 'active', ended_at = NULL, end_reason = NULL, updated_at = ?, active_key = ?, badge_key = ?, callsign_key = ? WHERE id = ?",
      [Date.now(), ...keys, m.id],
    );
    this.active.set(m.id, m);
    this.onChange(m.department);
  }

  async history(m: Pick<Member, 'id' | 'discordId' | 'name'>, area: string, action: string, before: string, after: string, by: Author, reason: string): Promise<void> {
    await this.db.insert(
      `INSERT INTO dev_discord_member_history (guild_id, member_id, discord_id, name, area, action, before_value, after_value, actor_id, actor_name, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [this.guildId, m.id, m.discordId, cleanText(m.name, 100), area, action.slice(0, 32), cleanText(before, 200), cleanText(after, 200), by.id, cleanText(by.name, 100), cleanText(reason, 500), Date.now()],
    );
  }

  async lines(areas: readonly string[], limit = 25, since = 0): Promise<HistoryLine[]> {
    const rows = await this.db.query(
      `SELECT area, name, action, before_value, after_value, actor_name, reason, created_at FROM dev_discord_member_history
       WHERE guild_id = ? AND created_at >= ? AND area IN (${areas.map(() => '?').join(', ')}) ORDER BY id DESC LIMIT ${Math.min(500, Math.max(1, Math.floor(limit)))}`,
      [this.guildId, since, ...areas],
    );
    return rows.map((r) => ({
      at: Number(r.created_at),
      area: String(r.area),
      name: String(r.name),
      action: String(r.action),
      before: String(r.before_value),
      after: String(r.after_value),
      actor: String(r.actor_name),
      reason: String(r.reason),
    }));
  }

  async certifications(memberIds: readonly number[]): Promise<Map<number, string[]>> {
    const result = new Map<number, string[]>();
    if (!memberIds.length) return result;
    const wanted = new Set(memberIds);
    const rows = await this.db.query(
      `SELECT c.member_id, c.certification FROM dev_discord_certifications c JOIN dev_discord_members m ON m.id = c.member_id
       WHERE m.guild_id = ? AND m.status = 'active' AND c.removed_at IS NULL ORDER BY c.id ASC`,
      [this.guildId],
    );
    for (const r of rows) {
      const id = Number(r.member_id);
      if (wanted.has(id)) result.set(id, [...(result.get(id) ?? []), String(r.certification)]);
    }
    return result;
  }

  async certify(m: Member, certification: string, by: Author): Promise<void> {
    try {
      await this.db.insert('INSERT INTO dev_discord_certifications (member_id, certification, given_by, given_at, active_key) VALUES (?, ?, ?, ?, ?)', [m.id, certification, by.id, Date.now(), `${m.id}:${certification.toLowerCase()}`]);
    } catch (error) {
      if (isDuplicate(error)) throw new UserError('They already have that certification.');
      throw error;
    }
    this.onChange(m.department);
  }

  async uncertify(m: Member, certification: string, by: Author): Promise<void> {
    const changed = await this.db.update('UPDATE dev_discord_certifications SET removed_by = ?, removed_at = ?, active_key = NULL WHERE active_key = ?', [by.id, Date.now(), `${m.id}:${certification.toLowerCase()}`]);
    if (!changed) throw new UserError('They do not have that certification.');
    this.onChange(m.department);
  }
}
