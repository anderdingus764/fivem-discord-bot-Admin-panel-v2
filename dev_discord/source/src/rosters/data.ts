import type { Guild } from 'discord.js';
import type { Departments } from '../community/departments';
import type { Area, LeaveService } from '../community/leave';
import type { Member, MemberService } from '../community/members';
import type { ShiftHours, ShiftService } from '../community/shifts';
import type { Config } from '../config/config';
import { STAFF_RANKS, type DepartmentKey, type StaffRank } from '../core/types';
import { cleanText } from '../core/util';
import type { Database } from '../database/db';
import type { DutyService } from '../permissions/duty';
import { highestRank } from '../permissions/ranks';
import { POLICE_DEPARTMENTS } from '../setup/plan';
import type { Registry } from '../setup/registry';
import { rosterDepartment, type RosterKey } from './catalog';
import { DEPARTMENT_COLUMNS, inHours, LAW_COLUMNS, PREVIEW, STAFF_COLUMNS, totalsOf, type Person, type Roster, type Section, type Status } from './model';

const DAY = 86_400_000;
const EVER = 36_500;

export const flat = (value: unknown, max: number): string => cleanText(value, max).replace(/\s+/g, ' ');

export function frame(config: Config, departments: Departments, key: RosterKey, server: string): Omit<Roster, 'sections' | 'people' | 'totals' | 'issued' | 'sample'> {
  const base = { key, server: flat(server, 80) };
  if (key === 'staff') {
    return { ...base, short: 'Staff', name: `${flat(config.branding.serverName, 40)} Staff`, title: 'Staff roster', privacy: 'Staff only. Do not share.', columns: STAFF_COLUMNS, preview: PREVIEW.staff, ranks: STAFF_RANKS.map((r) => config.roles[r].name).reverse(), divisions: [] };
  }
  const d = rosterDepartment(key);
  if (d) {
    return {
      ...base,
      short: departments.short(d),
      name: departments.name(d),
      title: 'Department roster',
      privacy: `${departments.short(d)} only. Do not share outside the department.`,
      columns: DEPARTMENT_COLUMNS,
      preview: PREVIEW.department,
      ranks: departments.ranks(d).map((r) => r.name),
      divisions: [...new Set([departments.unit(d), ...departments.divisions(d).map((x) => x.name)])],
    };
  }
  const police = departments.active.filter((x) => POLICE_DEPARTMENTS.includes(x));
  const all = (pick: (x: DepartmentKey) => string[]): string[] => [...new Set(police.flatMap(pick))];
  return {
    ...base,
    short: 'Law Enforcement',
    name: 'Law Enforcement',
    title: `${police.map((x) => departments.short(x)).join(', ')} combined`,
    privacy: 'Law enforcement only. Do not share.',
    columns: LAW_COLUMNS,
    preview: PREVIEW.law,
    ranks: all((x) => departments.ranks(x).map((r) => r.name)),
    divisions: all((x) => [departments.unit(x), ...departments.divisions(x).map((y) => y.name)]),
  };
}

export class RosterReader {
  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly registry: Registry,
    private readonly departments: Departments,
    private readonly members: MemberService,
    private readonly shifts: ShiftService,
    private readonly leave: LeaveService,
    private readonly duty: DutyService,
  ) {}

  private status(id: string, area: Area, seen: number | null, now: number): Status {
    if (this.leave.until(id, area) !== null) return 'On leave';
    return seen !== null && now - seen > this.config.community.rosters.inactiveDays * DAY ? 'Inactive' : 'Active';
  }

  private person(m: Member, hours: ShiftHours | undefined, certs: string[], now: number): Person {
    return {
      badge: m.badge,
      callsign: m.callsign,
      name: flat(m.name, 100),
      department: this.departments.short(m.department),
      rank: this.departments.rank(m.department, m.rank)?.name ?? '',
      division: this.departments.divisionName(m.department, m.division),
      status: this.status(m.discordId, m.department, hours?.lastSeen ?? null, now),
      joined: m.joinedAt,
      promoted: m.promotedAt,
      week: hours ? inHours(hours.week) : null,
      total: hours ? inHours(hours.total) : null,
      certs,
      notes: flat(m.notes, 200),
      handled: null,
      seen: hours?.lastSeen ?? null,
    };
  }

  private async department(d: DepartmentKey, now: number): Promise<Section[]> {
    const members = this.members.of(d);
    const [hours, certs] = await Promise.all([this.shifts.hours(d), this.members.certifications(members.map((m) => m.id))]);
    const ranks = this.departments.ranks(d);
    return ranks.map((rank) => {
      const people = members
        .filter((m) => m.rank === rank.key)
        .sort((a, b) => a.badge - b.badge)
        .map((m) => this.person(m, hours.get(m.discordId), certs.get(m.id) ?? [], now));
      const open = Math.max(0, rank.places - people.length);
      return { title: rank.name, match: rank.name, level: rank.level, depth: ranks.length, places: rank.places, people, vacant: open ? [{ rank: rank.name, count: open }] : [] };
    });
  }

  private async law(now: number): Promise<Section[]> {
    const sections: Section[] = [];
    for (const d of this.departments.active.filter((x) => POLICE_DEPARTMENTS.includes(x))) {
      const ranks = await this.department(d, now);
      sections.push({
        title: this.departments.name(d),
        match: this.departments.short(d),
        level: -1,
        depth: 0,
        places: ranks.reduce((n, s) => n + s.places, 0),
        people: ranks.flatMap((s) => s.people),
        vacant: ranks.flatMap((s) => s.vacant),
      });
    }
    return sections;
  }

  private async staff(guild: Guild, now: number): Promise<Section[]> {
    const [week, ever, handled] = await Promise.all([
      this.duty.activity(7),
      this.duty.activity(EVER),
      this.db.query("SELECT claimed_by, COUNT(*) AS n FROM dev_discord_reports WHERE status = 'resolved' AND claimed_by IS NOT NULL GROUP BY claimed_by"),
    ]);
    const lastWeek = new Map(week.map((h) => [h.discordId, h.total]));
    const all = new Map(ever.map((h) => [h.discordId, h]));
    const reports = new Map(handled.map((r) => [String(r.claimed_by), Number(r.n)]));
    const byRank = new Map<StaffRank, Person[]>();
    for (const member of guild.members.cache.values()) {
      const rank = member.user.bot ? null : highestRank(this.registry.roleKeys(member.roles.cache.keys()));
      if (!rank) continue;
      const hours = all.get(member.id);
      const seen = hours ? (hours.onDuty ? now : hours.lastSeenAt) : null;
      const person: Person = {
        badge: null,
        callsign: '',
        name: flat(member.displayName, 100) || member.user.username,
        department: '',
        rank: this.config.roles[rank].name,
        division: '',
        status: this.status(member.id, 'staff', seen, now),
        joined: null,
        promoted: null,
        week: hours ? inHours(lastWeek.get(member.id) ?? 0) : null,
        total: hours ? inHours(hours.total) : null,
        certs: [],
        notes: '',
        handled: reports.get(member.id) ?? 0,
        seen,
      };
      byRank.set(rank, [...(byRank.get(rank) ?? []), person]);
    }
    const ranks = [...STAFF_RANKS].reverse();
    return ranks.map((rank, level) => {
      const people = (byRank.get(rank) ?? []).sort((a, b) => a.name.localeCompare(b.name));
      const places = this.config.community.staffPlaces[rank];
      const open = Math.max(0, places - people.length);
      const title = this.config.roles[rank].name;
      return { title, match: title, level, depth: ranks.length, places, people, vacant: open ? [{ rank: title, count: open }] : [] };
    });
  }

  async read(key: RosterKey, guild: Guild): Promise<Roster> {
    const now = Date.now();
    const d = rosterDepartment(key);
    const sections = d ? await this.department(d, now) : key === 'staff' ? await this.staff(guild, now) : await this.law(now);
    return { ...frame(this.config, this.departments, key, guild.name), sections, people: sections.flatMap((s) => s.people), issued: now, sample: false, totals: totalsOf(sections) };
  }
}
