import type { Config } from '../config/config';
import { DEPARTMENT_KEYS, DIVISION_KEYS, RANK_KEYS, rankAtLeast, UserError, type DepartmentKey, type DivisionKey, type RankKey, type RoleKey, type StaffRank } from '../core/types';
import { activeDepartments, COMMAND_RANKS, leadRole, POLICE_DEPARTMENTS } from '../setup/plan';

export interface Rank {
  key: RankKey;
  level: number;
  name: string;
  places: number;
  command: boolean;
}

export interface Division {
  key: DivisionKey;
  name: string;
}

export interface Who {
  id: string;
  rank: StaffRank | null;
  roles: readonly RoleKey[];
}

export const NO_AUTHORITY = Number.POSITIVE_INFINITY;
export const FULL_AUTHORITY = -1;

export const isDepartment = (value: unknown): value is DepartmentKey => (DEPARTMENT_KEYS as readonly unknown[]).includes(value);

export class Departments {
  readonly active: DepartmentKey[];
  private readonly rankLists = new Map<DepartmentKey, Rank[]>();
  private readonly divisionLists = new Map<DepartmentKey, Division[]>();

  constructor(private readonly config: Config) {
    this.active = activeDepartments(config);
    for (const d of DEPARTMENT_KEYS) {
      const own = config.community.departments[d];
      this.rankLists.set(d, RANK_KEYS[d].map((key, level) => {
        const setting = own.ranks[key.slice(d.length + 1)]!;
        return { key, level, name: setting.roster, places: setting.places, command: level < COMMAND_RANKS };
      }));
      this.divisionLists.set(d, DIVISION_KEYS[d].map((key) => ({ key, name: own.divisions[key.slice(d.length + 1)]!.roster })));
    }
  }

  isActive(value: unknown): value is DepartmentKey {
    return isDepartment(value) && this.active.includes(value);
  }

  pick(value: string | null | undefined): DepartmentKey {
    if (!this.isActive(value)) throw new UserError('That department does not exist here.');
    return value;
  }

  name(d: DepartmentKey): string {
    return this.config.community.departments[d].name;
  }

  short(d: DepartmentKey): string {
    return this.config.community.departments[d].short;
  }

  unit(d: DepartmentKey): string {
    return this.config.community.departments[d].unit;
  }

  group(d: DepartmentKey): string {
    return this.config.community.departments[d].group;
  }

  certifications(d: DepartmentKey): string[] {
    return this.config.community.departments[d].certifications;
  }

  ranks(d: DepartmentKey): Rank[] {
    return this.rankLists.get(d)!;
  }

  rank(d: DepartmentKey, key: string): Rank | undefined {
    return this.ranks(d).find((r) => r.key === key);
  }

  lowest(d: DepartmentKey): Rank {
    return this.ranks(d).at(-1)!;
  }

  divisions(d: DepartmentKey): Division[] {
    return this.divisionLists.get(d)!;
  }

  divisionName(d: DepartmentKey, key: string | null): string {
    return this.divisions(d).find((x) => x.key === key)?.name ?? this.unit(d);
  }

  rankOf(roles: readonly RoleKey[], d: DepartmentKey): Rank | null {
    return this.ranks(d).find((r) => roles.includes(r.key)) ?? null;
  }

  divisionOf(roles: readonly RoleKey[], d: DepartmentKey, preferred: string | null = null): DivisionKey | null {
    const held = this.divisions(d).filter((x) => roles.includes(x.key));
    return (held.find((x) => x.key === preferred) ?? held[0])?.key ?? null;
  }

  isMember(roles: readonly RoleKey[], d: DepartmentKey): boolean {
    return roles.includes(d) || roles.includes(leadRole(d)) || this.rankOf(roles, d) !== null;
  }

  authority(who: Who, d: DepartmentKey): number {
    if (rankAtLeast(who.rank, 'senior_admin')) return FULL_AUTHORITY;
    const rank = this.rankOf(who.roles, d);
    return rank?.command ? rank.level : NO_AUTHORITY;
  }

  isCommand(who: Who, d: DepartmentKey): boolean {
    return this.authority(who, d) !== NO_AUTHORITY;
  }

  canTrain(who: Who, d: DepartmentKey): boolean {
    return this.isCommand(who, d) || (who.roles.includes(`${d}_training` as RoleKey) && this.rankOf(who.roles, d) !== null);
  }

  commanded(who: Who): DepartmentKey[] {
    return this.active.filter((d) => this.isCommand(who, d));
  }

  granted(d: DepartmentKey, rankKey: string, division: string | null): RoleKey[] {
    const rank = this.rank(d, rankKey);
    const isPolice = POLICE_DEPARTMENTS.includes(d);
    return [
      d,
      ...(rank ? [rank.key] : []),
      ...(rank?.command ? [leadRole(d)] : []),
      ...(isPolice ? (['police'] as RoleKey[]) : []),
      ...(isPolice && rank?.command ? (['police_lead'] as RoleKey[]) : []),
      ...(this.divisions(d).filter((x) => x.key === division).map((x) => x.key) as RoleKey[]),
    ];
  }

  rankRoles(d: DepartmentKey): readonly RoleKey[] {
    return RANK_KEYS[d];
  }

  divisionRoles(d: DepartmentKey): readonly RoleKey[] {
    return DIVISION_KEYS[d];
  }
}
