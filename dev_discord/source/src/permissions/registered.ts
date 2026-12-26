import { isStaffRank, rankAtLeast, STAFF_RANKS, type StaffRank } from '../core/types';

export interface RegisterResult {
  accepted: number;
  refused: string[];
  yours: string[];
  ranks: Record<string, StaffRank | 'nobody'>;
}

const MAX_PER_RESOURCE = 500;

export class RegisteredPermissions {
  private readonly defaults = new Map<string, { rank: StaffRank; resource: string }>();
  private readonly named = new Set<string>();
  private readonly denied = new Set<string>();

  constructor(permissionsFile: string | null) {
    for (const line of (permissionsFile ?? '').split(/\r?\n/)) {
      const m = /^[\s#]*add_ace\s+"?[\w.:-]+"?\s+"?([\w.-]+)"?\s+(allow|deny)\b/i.exec(line);
      if (!m) continue;
      this.named.add(m[1]!);
      if (m[2]!.toLowerCase() === 'deny' && !line.trim().startsWith('#')) this.denied.add(m[1]!);
    }
  }

  private yours(name: string): boolean {
    if (this.named.has(name)) return true;
    for (let at = name.lastIndexOf('.'); at > 0; at = name.lastIndexOf('.', at - 1)) if (this.denied.has(name.slice(0, at))) return true;
    return false;
  }

  register(resource: string, list: unknown, allowedByFile: (rank: StaffRank, name: string) => boolean): RegisterResult {
    this.forget(resource);
    const result: RegisterResult = { accepted: 0, refused: [], yours: [], ranks: {} };
    for (const item of Array.isArray(list) ? list.slice(0, MAX_PER_RESOURCE) : []) {
      const name = typeof item?.name === 'string' ? item.name : '';
      if (!/^[\w-]+(\.[\w-]+){1,8}$/.test(name) || name.length > 128 || !name.startsWith(`${resource}.`) || !isStaffRank(item.rank)) {
        result.refused.push(name.slice(0, 128) || 'unnamed');
        continue;
      }
      this.defaults.set(name, { rank: item.rank, resource });
      result.accepted++;
      if (this.yours(name)) result.yours.push(name);
      result.ranks[name] = STAFF_RANKS.find((rank) => this.allows(rank, name) || allowedByFile(rank, name)) ?? 'nobody';
    }
    return result;
  }

  forget(resource: string): void {
    for (const [name, d] of this.defaults) if (d.resource === resource) this.defaults.delete(name);
  }

  defaultRank(name: string): StaffRank | null {
    return this.yours(name) ? null : this.defaults.get(name)?.rank ?? null;
  }

  allows(rank: StaffRank | null | undefined, name: string): boolean {
    const minimum = this.defaultRank(name);
    return minimum !== null && rankAtLeast(rank, minimum);
  }
}
