import { DiscordAPIError, RESTJSONErrorCodes as Codes } from 'discord.js';
import { refreshVMenu } from '../adapters/game';
import { SYSTEM, type Audit } from '../audit/audit';
import type { Config } from '../config/config';
import { listPlayers, notifyPlayer, onMain, readPlayer, validSource, type PlayerInfo } from '../core/fx';
import { describeError, log } from '../core/log';
import type { RoleKey, StaffRank } from '../core/types';
import { chunk, KeyedQueue, type Timers } from '../core/util';
import type { Database } from '../database/db';
import type { Bot } from '../discord/bot';
import type { Registry } from '../setup/registry';
import { aceGroups, ALL_GROUPS, highestRank } from './ranks';
import type { RegisteredPermissions } from './registered';

export type AccessSource = 'live' | 'cached' | 'expired' | 'not_member' | 'unlinked';

export interface PlayerAccess {
  src: number;
  name: string;
  discordId: string | null;
  license: string | null;
  roles: RoleKey[];
  rank: StaffRank | null;
  groups: string[];
  source: AccessSource;
  verifiedAt: number;
}

interface Resolved {
  roles: RoleKey[];
  source: AccessSource;
  verifiedAt: number;
  retry?: boolean;
}

const RANK_NAMES: Record<StaffRank, string> = { helper: 'Helper', moderator: 'Moderator', admin: 'Admin', senior_admin: 'Senior Admin', owner: 'Owner' };
export const rankName = (rank: StaffRank | null): string => (rank ? RANK_NAMES[rank] : 'none');

export class PermissionEngine {
  private readonly players = new Map<number, PlayerAccess>();
  private readonly queue = new KeyedQueue();
  private readonly gone = new Set<string>();
  private wasHealthy = false;
  private lastHealthyAt = 0;
  onRankLost: (discordId: string) => void = () => undefined;
  onStaff: (src: number) => void = () => undefined;

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly registry: Registry,
    private readonly bot: Bot,
    private readonly audit: Audit,
    private readonly timers: Timers,
    readonly registered: RegisteredPermissions,
  ) {}

  private get ttl(): number {
    return this.config.permissions.outageMinutes * 60_000;
  }

  async start(): Promise<void> {
    const online = await onMain(() => {
      const list = listPlayers();
      for (const p of list) for (const group of ALL_GROUPS) ExecuteCommand(`remove_principal player.${p.src} ${group}`);
      return list;
    });
    this.timers.every(5000, () => this.tick());
    this.timers.every(60_000, () => void this.persist());
    this.timers.every(300_000, () => void this.reconcile());
    await Promise.all(online.map((p) => this.sync(p.src)));
  }

  stopNow(): void {
    for (const p of this.players.values()) {
      for (const group of p.groups) ExecuteCommand(`remove_principal player.${p.src} ${group}`);
    }
    this.players.clear();
  }

  get(src: number): PlayerAccess | undefined {
    return this.players.get(src);
  }

  online(): PlayerAccess[] {
    return [...this.players.values()];
  }

  byDiscord(discordId: string): PlayerAccess[] {
    return this.online().filter((p) => p.discordId === discordId);
  }

  drop(src: number): PlayerAccess | undefined {
    const access = this.players.get(src);
    for (const group of new Set([...(access?.groups ?? []), 'group.dd_owner'])) ExecuteCommand(`remove_principal player.${src} ${group}`);
    this.players.delete(src);
    return access;
  }

  memberChanged(discordId: string): void {
    this.gone.delete(discordId);
    for (const p of this.byDiscord(discordId)) void this.sync(p.src);
  }

  memberRemoved(discordId: string): void {
    this.gone.add(discordId);
    if (this.gone.size > 5000) this.gone.delete(this.gone.values().next().value!);
    void this.saveCache(discordId, []);
    for (const p of this.byDiscord(discordId)) void this.sync(p.src);
  }

  async syncAll(): Promise<number> {
    const online = await onMain(() => listPlayers());
    await Promise.all(online.map((p) => this.sync(p.src)));
    return online.length;
  }

  private tick(): void {
    if (this.bot.healthy()) {
      this.lastHealthyAt = this.bot.lastProofAt();
      for (const p of this.players.values()) if (p.source === 'live') p.verifiedAt = this.lastHealthyAt;
      if (!this.wasHealthy) void this.syncAll();
      this.wasHealthy = true;
      return;
    }
    this.wasHealthy = false;
    const now = Date.now();
    for (const p of this.players.values()) {
      if (p.groups.length && now - p.verifiedAt > this.ttl) void this.sync(p.src);
    }
  }

  private async persist(): Promise<void> {
    if (!this.bot.healthy()) return;
    const guild = this.bot.guild!.id;
    const ids = [...new Set(this.online().filter((p) => p.source === 'live' && p.discordId).map((p) => p.discordId!))];
    for (const part of chunk(ids, 100)) {
      await this.db
        .update(`UPDATE dev_discord_role_cache SET verified_at = ? WHERE guild_id = ? AND discord_id IN (${part.map(() => '?').join(', ')})`, [this.lastHealthyAt, guild, ...part])
        .catch((error) => log.warn(`Role cache was not refreshed: ${describeError(error)}`));
    }
  }

  private async reconcile(): Promise<void> {
    const guild = this.bot.guild;
    if (!this.bot.healthy() || !guild) return;
    const ids = [...new Set(this.online().flatMap((p) => (p.discordId && !this.gone.has(p.discordId) ? [p.discordId] : [])))];
    for (const part of chunk(ids, 100)) await guild.members.fetch({ user: part }).catch(() => undefined);
    await this.syncAll().catch((error) => log.warn(`Permission check failed: ${describeError(error)}`));
  }

  private async saveCache(discordId: string, roles: RoleKey[]): Promise<void> {
    const guild = this.bot.guild?.id;
    if (!guild) return;
    await this.db
      .update(
        `INSERT INTO dev_discord_role_cache (guild_id, discord_id, roles, verified_at) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE roles = VALUES(roles), verified_at = VALUES(verified_at)`,
        [guild, discordId, roles.join(','), this.bot.lastProofAt()],
      )
      .catch((error) => log.warn(`Role cache was not saved: ${describeError(error)}`));
  }

  async resolve(discordId: string): Promise<Resolved> {
    const guild = this.bot.guild;
    if (this.gone.has(discordId)) return { roles: [], source: 'not_member', verifiedAt: Date.now() };
    let retry = false;
    if (guild && this.bot.healthy()) {
      try {
        const member = guild.members.cache.get(discordId) ?? (await guild.members.fetch(discordId));
        if (this.gone.has(discordId)) return { roles: [], source: 'not_member', verifiedAt: Date.now() };
        const roles = this.registry.roleKeys(member.roles.cache.keys());
        await this.saveCache(discordId, roles);
        return { roles, source: 'live', verifiedAt: this.bot.lastProofAt() };
      } catch (error) {
        if (error instanceof DiscordAPIError && (error.code === Codes.UnknownMember || error.code === Codes.UnknownUser)) {
          await this.saveCache(discordId, []);
          return { roles: [], source: 'not_member', verifiedAt: Date.now() };
        }
        retry = true;
      }
    }
    const now = Date.now();
    const remembered = guild?.members.cache.get(discordId);
    if (remembered && this.lastHealthyAt && now - this.lastHealthyAt <= this.ttl) {
      return { roles: this.registry.roleKeys(remembered.roles.cache.keys()), source: 'cached', verifiedAt: this.lastHealthyAt, retry };
    }
    const row = await this.db
      .one<{ roles: string; verified_at: number }>('SELECT roles, verified_at FROM dev_discord_role_cache WHERE guild_id = ? AND discord_id = ?', [this.registry.guildId, discordId])
      .catch(() => null);
    const verifiedAt = Number(row?.verified_at ?? 0);
    if (row && verifiedAt <= now && now - verifiedAt <= this.ttl) {
      return { roles: row.roles.split(',').filter(Boolean) as RoleKey[], source: 'cached', verifiedAt, retry };
    }
    return { roles: [], source: 'expired', verifiedAt: 0, retry };
  }

  sync(src: number): Promise<PlayerAccess | null> {
    return this.queue.run(String(src), () => this.syncNow(src));
  }

  private async syncNow(src: number): Promise<PlayerAccess | null> {
    const info = await onMain(() => readPlayer(src));
    if (!info) {
      await onMain(() => this.drop(src));
      return null;
    }
    const resolved: Resolved = info.discordId ? await this.resolve(info.discordId) : { roles: [], source: 'unlinked', verifiedAt: Date.now() };
    const applied = await onMain(() => this.apply(info, resolved));
    if (!applied) return null;
    if (resolved.retry) this.timers.after(15_000, () => void this.sync(src));

    const { access, previous, menuRefreshed, works } = applied;
    if (previous?.rank !== access.rank && (previous || access.rank)) await this.announce(access, previous, menuRefreshed, works);
    if (access.rank) this.onStaff(src);
    return access;
  }

  private apply(info: PlayerInfo, resolved: Resolved) {
    const current = readPlayer(info.src);
    if (!current || current.discordId !== info.discordId) return null;
    const id = String(info.src);
    const previous = this.players.get(info.src);
    const groups = aceGroups(resolved.roles);
    const before = previous?.groups ?? [];
    const remove = before.filter((g) => !groups.includes(g));
    const add = groups.filter((g) => !before.includes(g));
    for (const g of remove) ExecuteCommand(`remove_principal player.${id} ${g}`);
    for (const g of add) ExecuteCommand(`add_principal player.${id} ${g}`);

    const rank = highestRank(resolved.roles);
    const access: PlayerAccess = {
      src: info.src,
      name: current.name,
      discordId: current.discordId,
      license: current.license,
      roles: resolved.roles,
      rank,
      groups,
      source: resolved.source,
      verifiedAt: resolved.verifiedAt,
    };
    this.players.set(info.src, access);
    const works = !rank || Boolean(IsPlayerAceAllowed(id, `dev_discord.rank.${rank}`));
    let menuRefreshed = true;
    if (remove.length || add.length) {
      menuRefreshed = refreshVMenu(info.src);
      emit('dev_discord:permissionsChanged', info.src, { previousRank: previous?.rank ?? null, rank, roles: resolved.roles });
    }
    return { access, previous, menuRefreshed, works };
  }

  private async announce(access: PlayerAccess, previous: PlayerAccess | undefined, menuRefreshed: boolean, works: boolean): Promise<void> {
    if (!works) {
      log.error('A staff rank was applied but has no effect. Add "exec @dev_discord/config/permissions.cfg" and the two add_ace lines to server.cfg, above "ensure dev_discord", then restart the server.');
    }
    if (!access.rank && previous?.rank && access.discordId) this.onRankLost(access.discordId);
    const why: Record<AccessSource, string> = {
      live: 'Discord roles',
      cached: 'Saved Discord roles during a Discord outage',
      expired: 'Discord has not confirmed the roles within the outage limit',
      not_member: 'Not a member of the Discord server',
      unlinked: 'No linked Discord account',
    };
    await notifyPlayer(
      access.src,
      'Staff access',
      access.rank
        ? `Your staff rank is ${rankName(access.rank)}.${menuRefreshed ? '' : ' Rejoin the server if a menu still shows old options.'}`
        : `Your staff access was removed.${access.source === 'expired' ? ' Discord cannot be reached right now.' : ''}`,
      access.rank ? 'success' : 'warning',
    );
    await this.audit.record({
      ...SYSTEM,
      action: access.rank ? (previous?.rank ? 'In-game access changed' : 'In-game access given') : 'In-game access removed',
      targetId: access.discordId ?? '',
      targetName: access.name,
      before: rankName(previous?.rank ?? null),
      after: rankName(access.rank),
      reason: why[access.source],
      channel: 'permission_log',
    });
  }

  hasPermission(source: unknown, permission: unknown): boolean {
    const src = validSource(source);
    if (src === null || typeof permission !== 'string' || !/^[\w.-]{1,128}$/.test(permission)) return false;
    if (!DoesPlayerExist(String(src))) return false;
    return Boolean(IsPlayerAceAllowed(String(src), permission)) || this.registered.allows(this.players.get(src)?.rank, permission);
  }

  bypassing(): Promise<PlayerAccess[]> {
    return onMain(() => this.online().filter((p) => IsPlayerAceAllowed(String(p.src), 'command')));
  }
}
