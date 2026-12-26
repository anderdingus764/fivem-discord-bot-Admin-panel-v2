import { rankLevel, STAFF_RANKS, type RoleKey, type StaffRank } from '../core/types';

export function highestRank(roles: readonly RoleKey[]): StaffRank | null {
  for (let i = STAFF_RANKS.length - 1; i >= 0; i--) {
    if (roles.includes(STAFF_RANKS[i]!)) return STAFF_RANKS[i]!;
  }
  return null;
}

export function aceGroups(roles: readonly RoleKey[]): string[] {
  const groups: string[] = [];
  const rank = highestRank(roles);
  if (rank) groups.push(`group.dd_${rank}`);
  if (roles.includes('developer')) groups.push('group.dd_developer');
  if (roles.includes('police') || roles.includes('police_lead')) groups.push('group.dd_police');
  if (roles.includes('ems') || roles.includes('ems_lead')) groups.push('group.dd_ems');
  return groups;
}

export const ALL_GROUPS: readonly string[] = [...STAFF_RANKS, 'developer', 'police', 'ems'].map((k) => `group.dd_${k}`);

export interface RankChange {
  actorId: string;
  actorRank: StaffRank | null;
  actorIsGuildOwner: boolean;
  targetId: string;
  targetRank: StaffRank | null;
  targetIsGuildOwner: boolean;
  newRank: StaffRank | null;
}

export function refuseRankChange(c: RankChange): string | null {
  if (c.actorId === c.targetId) return 'You cannot change your own rank.';
  if (c.targetIsGuildOwner) return 'The owner of the Discord server always keeps the Owner role.';
  if (c.targetRank === c.newRank) return c.newRank ? 'They already have that rank.' : 'They have no staff rank to remove.';
  if (c.actorIsGuildOwner) return null;
  if (c.newRank === 'owner') return 'Only the owner of the Discord server can grant Owner.';
  const actor = rankLevel(c.actorRank);
  if (actor === 0) return 'You are not staff.';
  if (rankLevel(c.targetRank) >= actor) return 'You cannot manage someone with an equal or higher rank.';
  if (rankLevel(c.newRank) >= actor) return 'You cannot give your own rank or a higher one.';
  return null;
}
