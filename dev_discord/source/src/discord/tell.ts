import { ChannelType, type Guild, type MessageCreateOptions, type TextChannel } from 'discord.js';
import type { Config } from '../config/config';
import type { ChannelKey } from '../core/types';
import { embed } from '../setup/panels';
import type { Registry } from '../setup/registry';

export async function tell(config: Config, guild: Guild, userId: string, text: string): Promise<boolean> {
  try {
    const member = await guild.members.fetch(userId);
    await member.send({ embeds: [embed(config, guild.name.slice(0, 200), text)] });
    return true;
  } catch {
    return false;
  }
}

export function textChannel(guild: Guild | null, registry: Registry, key: ChannelKey): TextChannel | null {
  const id = registry.channelId(key);
  const channel = id ? guild?.channels.cache.get(id) : null;
  return channel?.type === ChannelType.GuildText ? channel : null;
}

export async function post(guild: Guild | null, registry: Registry, key: ChannelKey, payload: MessageCreateOptions): Promise<string | null> {
  const channel = textChannel(guild, registry, key);
  return channel ? (await channel.send(payload)).id : null;
}
