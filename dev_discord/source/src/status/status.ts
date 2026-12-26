import { ChannelType, DiscordAPIError, RESTJSONErrorCodes as Codes, type EmbedBuilder } from 'discord.js';
import type { Config } from '../config/config';
import { onMain } from '../core/fx';
import { describeError, log } from '../core/log';
import { STAFF_RANKS, type ChannelKey } from '../core/types';
import { discordTime, formatDuration, type Timers } from '../core/util';
import type { Bot } from '../discord/bot';
import type { DutyService } from '../permissions/duty';
import { embed, hashPanel, joinRow } from '../setup/panels';
import type { Registry } from '../setup/registry';

const BAR_LENGTH = 16;
const PEOPLE_PER_RANK = 24;

export function playerBar(players: number, max: number): string {
  const share = max > 0 ? Math.min(1, Math.max(0, players / max)) : 0;
  const full = players > 0 ? Math.max(1, Math.round(share * BAR_LENGTH)) : 0;
  return '▰'.repeat(full) + '▱'.repeat(BAR_LENGTH - full);
}

export class StatusService {
  private updating = false;
  private again = false;
  private stopping = false;
  private readonly warned = new Set<string>();
  private teamHash = '';

  constructor(
    private readonly config: Config,
    private readonly bot: Bot,
    private readonly registry: Registry,
    private readonly duty: DutyService,
    timers: Timers,
  ) {
    timers.every(config.status.updateSeconds * 1000, () => void this.update());
  }

  async snapshot(): Promise<{ players: number; max: number; uptimeMs: number }> {
    return onMain(() => ({
      players: GetNumPlayerIndices(),
      max: GetConvarInt('sv_maxclients', 48),
      uptimeMs: GetGameTimer(),
    }));
  }

  private async status(): Promise<EmbedBuilder> {
    const s = await this.snapshot();
    return embed(this.config, `${this.config.branding.serverName} status`, `${playerBar(s.players, s.max)}\n**${s.players}** of ${s.max} players`)
      .setColor(0x3dbe7b)
      .addFields(
        { name: 'State', value: 'Online', inline: true },
        { name: 'Staff on duty', value: String(this.duty.count()), inline: true },
        { name: 'Uptime', value: formatDuration(s.uptimeMs), inline: true },
        { name: 'Last update', value: `${discordTime(Date.now())}. If this is more than a few minutes ago, the server is probably down.` },
      );
  }

  private team(): EmbedBuilder {
    const guild = this.bot.guild;
    const listed = new Set<string>();
    const fields: { name: string; value: string }[] = [];
    for (const rank of [...STAFF_RANKS].reverse()) {
      const role = guild?.roles.cache.get(this.registry.roleId(rank) ?? '');
      const people = [...(role?.members.values() ?? [])].filter((m) => !m.user.bot && !listed.has(m.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
      if (!people.length) continue;
      people.forEach((m) => listed.add(m.id));
      const lines = people.slice(0, PEOPLE_PER_RANK).map((m) => `<@${m.id}>${this.duty.isOnDuty(m.id) ? ' on duty' : ''}`);
      if (people.length > PEOPLE_PER_RANK) lines.push(`and ${people.length - PEOPLE_PER_RANK} more`);
      fields.push({ name: this.config.roles[rank].name, value: lines.join('\n') });
    }
    const onDuty = this.duty.count();
    const now = onDuty === 1 ? '1 person is on duty right now.' : `${onDuty || 'No'} people are on duty right now.`;
    return embed(this.config, 'Meet the team', listed.size ? now : 'Nobody has a staff rank yet.').addFields(fields);
  }

  async update(): Promise<void> {
    if (this.stopping || !this.bot.healthy()) return;
    if (this.updating) {
      this.again = true;
      return;
    }
    this.updating = true;
    try {
      await this.attempt('status', async () => {
        const next = await this.status();
        if (!this.stopping) await this.write('server_status', 'status', next);
      });
      await this.attempt('team', async () => {
        const next = this.team();
        const hash = `${this.registry.messageId('team')}:${hashPanel({ embeds: [next] })}`;
        if (this.stopping || hash === this.teamHash) return;
        if (await this.write('staff_team', 'team', next)) this.teamHash = hash;
      });
    } finally {
      this.updating = false;
    }
    if (this.again) {
      this.again = false;
      await this.update();
    }
  }

  private async attempt(what: 'status' | 'team', work: () => Promise<void>): Promise<void> {
    try {
      await work();
      this.warned.delete(what);
    } catch (error) {
      if (error instanceof DiscordAPIError && error.code === Codes.UnknownMessage) {
        if (!this.warned.has(what)) log.warn(`The ${what} message was deleted. An Owner can bring it back with /setup repair.`);
        this.warned.add(what);
      } else log.warn(`The ${what} message was not updated: ${describeError(error)}`);
    }
  }

  private async write(channelKey: ChannelKey, message: 'status' | 'team', content: EmbedBuilder): Promise<boolean> {
    const channelId = this.registry.channelId(channelKey);
    const messageId = this.registry.messageId(message);
    const channel = channelId ? this.bot.guild?.channels.cache.get(channelId) : null;
    if (channel?.type !== ChannelType.GuildText || !messageId) return false;
    await channel.messages.edit(messageId, { embeds: [content], components: message === 'status' ? joinRow(this.config) : [] });
    return true;
  }

  async offline(reason: string): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    if (!this.bot.healthy()) return;
    try {
      await this.write(
        'server_status',
        'status',
        embed(this.config, `${this.config.branding.serverName} status`, reason)
          .setColor(0x8b8d98)
          .addFields({ name: 'State', value: 'Offline', inline: true }, { name: 'Since', value: discordTime(Date.now()), inline: true }),
      );
    } catch (error) {
      log.warn(`The status message could not be set to offline: ${describeError(error)}`);
    }
  }
}
