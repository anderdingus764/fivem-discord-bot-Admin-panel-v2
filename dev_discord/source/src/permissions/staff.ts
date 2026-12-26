import { DiscordAPIError, RESTJSONErrorCodes as Codes, type Guild, type GuildMember } from 'discord.js';
import type { Audit } from '../audit/audit';
import type { LogSink } from '../audit/logsink';
import { describeError, log } from '../core/log';
import { STAFF_RANKS, UserError, type StaffRank } from '../core/types';
import { KeyedQueue, md } from '../core/util';
import { actorFrom, BOT_ROLE_TOO_LOW, Denied, type Actor } from '../discord/router';
import type { Registry } from '../setup/registry';
import { rankName, type PermissionEngine } from './engine';
import { highestRank, refuseRankChange } from './ranks';

export class StaffService {
  private readonly queue = new KeyedQueue();

  constructor(
    private readonly registry: Registry,
    private readonly audit: Audit,
    private readonly sink: LogSink,
    private readonly permissions: PermissionEngine,
  ) {}

  async member(guild: Guild, id: string): Promise<GuildMember> {
    try {
      return await guild.members.fetch({ user: id, force: true });
    } catch (error) {
      if (error instanceof DiscordAPIError && (error.code === Codes.UnknownMember || error.code === Codes.UnknownUser)) {
        throw new UserError('That person is not in this Discord server.');
      }
      throw error;
    }
  }

  rankOf(member: GuildMember): StaffRank | null {
    return highestRank(this.registry.roleKeys(member.roles.cache.keys()));
  }

  private check(actor: Actor, target: GuildMember, newRank: StaffRank | null): string | null {
    if (target.user.bot) return 'Bots cannot have a staff rank.';
    return refuseRankChange({
      actorId: actor.id,
      actorRank: actor.rank,
      actorIsGuildOwner: actor.isGuildOwner,
      targetId: target.id,
      targetRank: this.rankOf(target),
      targetIsGuildOwner: target.guild.ownerId === target.id,
      newRank,
    });
  }

  async preview(actor: Actor, targetId: string, newRank: StaffRank | null): Promise<{ target: GuildMember; current: StaffRank | null }> {
    const target = await this.member(actor.member.guild, targetId);
    const refusal = this.check(actor, target, newRank);
    if (refusal) throw new Denied(refusal);
    return { target, current: this.rankOf(target) };
  }

  setRank(actorId: string, guild: Guild, targetId: string, newRank: StaffRank | null, reason: string): Promise<{ before: StaffRank | null; name: string }> {
    return this.queue.run(targetId, async () => {
      const actor = actorFrom(await this.member(guild, actorId), this.registry);
      const { target, current } = await this.preview(actor, targetId, newRank);

      const add = newRank ? this.registry.roleId(newRank) : null;
      if (newRank && (!add || !guild.roles.cache.has(add))) throw new UserError(`The ${rankName(newRank)} role was deleted. An Owner can run /setup repair.`);
      const remove = STAFF_RANKS.filter((r) => r !== newRank)
        .map((r) => this.registry.roleId(r))
        .filter((id): id is string => id !== null && target.roles.cache.has(id));

      await this.audit.require({
        actorId: actor.id,
        actorName: actor.name,
        action: newRank ? 'Staff rank set' : 'Staff rank removed',
        targetId: target.id,
        targetName: target.user.username,
        before: rankName(current),
        after: rankName(newRank),
        reason,
      });
      const note = `By ${actor.name}: ${reason}`.slice(0, 400);
      try {
        if (remove.length) await target.roles.remove(remove, note);
        if (add) await target.roles.add(add, note);
      } catch (error) {
        await this.audit.record({
          actorId: actor.id,
          actorName: actor.name,
          action: 'Staff rank change failed',
          targetId: target.id,
          targetName: target.user.username,
          reason: describeError(error),
          level: 'error',
        });
        if (error instanceof DiscordAPIError && error.code === Codes.MissingPermissions) throw new UserError(BOT_ROLE_TOO_LOW);
        throw error;
      }
      this.permissions.memberChanged(target.id);
      if (newRank && STAFF_RANKS.indexOf(newRank) >= STAFF_RANKS.indexOf('admin')) await this.alertOwner(guild, actor, target, current, newRank, reason);
      return { before: current, name: target.user.username };
    });
  }

  private async alertOwner(guild: Guild, actor: Actor, target: GuildMember, before: StaffRank | null, after: StaffRank, reason: string): Promise<void> {
    const text = `${md(actor.name)} changed ${md(target.user.username)} (<@${target.id}>) from ${rankName(before)} to ${rankName(after)}.\n**Reason:** ${md(reason, 400)}`;
    this.sink.push('permission_log', { title: 'High rank granted', text, level: 'warn' });
    if (actor.isGuildOwner) return;
    try {
      const owner = await guild.fetchOwner();
      await owner.send({ content: `**High rank granted in ${md(guild.name)}**\n${text}` });
    } catch (error) {
      log.warn(`The owner could not be messaged (${describeError(error)}). The alert is in the permission log.`);
    }
  }
}
