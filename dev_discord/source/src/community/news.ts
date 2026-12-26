import {
  ActionRowBuilder,
  ModalBuilder,
  PermissionFlagsBits as P,
  PollLayoutType,
  TextInputBuilder,
  TextInputStyle,
  type ChatInputCommandInteraction,
  type Guild,
  type MessageCreateOptions,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import type { Config } from '../config/config';
import { UserError, type ChannelKey, type NotifyRoleKey } from '../core/types';
import { cleanText, md, RateLimiter } from '../core/util';
import { Denied, type Actor, type Ctx, type Router } from '../discord/router';
import { textChannel } from '../discord/tell';
import { embed } from '../setup/panels';
import { CHANNELS } from '../setup/plan';
import type { Registry } from '../setup/registry';

export const NEWS_CHANNELS: Partial<Record<ChannelKey, NotifyRoleKey>> = {
  announcements: 'notify_announcements',
  updates: 'notify_updates',
  events: 'notify_events',
  city_news: 'notify_city',
  polls: 'notify_polls',
};

const POLL_HOURS = 72;

export class NewsService {
  private readonly limiter = new RateLimiter(4, 300_000);

  constructor(private readonly config: Config, private readonly registry: Registry, private readonly audit: Audit) {}

  register(router: Router): void {
    router.component('news:send', (ctx, argument) => this.send(ctx, argument));
  }

  ping(guild: Guild, role: NotifyRoleKey): Pick<MessageCreateOptions, 'content' | 'allowedMentions'> {
    const id = this.registry.roleId(role);
    if (!id || !guild.roles.cache.has(id) || !guild.members.me?.permissions.has(P.MentionEveryone)) return {};
    return { content: `<@&${id}>`, allowedMentions: { roles: [id] } };
  }

  private check(actor: Actor, key: string): { key: ChannelKey; role: NotifyRoleKey } {
    const role = NEWS_CHANNELS[key as ChannelKey];
    const plan = CHANNELS.get(key);
    if (!role || !plan) throw new UserError('News cannot be posted in that channel.');
    if (actor.rank !== 'owner' && !plan.access.write.some((r) => actor.roles.includes(r))) throw new Denied('You may not post news in that channel.');
    return { key: plan.key, role };
  }

  async open(ctx: Ctx<ChatInputCommandInteraction>): Promise<void> {
    const { key } = this.check(ctx.actor, ctx.interaction.options.getString('channel', true));
    const ping = ctx.interaction.options.getBoolean('ping') ?? false;
    const field = (id: string, label: string, max: number, style: TextInputStyle, needed = true, hint = ''): ActionRowBuilder<TextInputBuilder> => {
      const input = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setMaxLength(max).setRequired(needed);
      if (hint) input.setPlaceholder(hint);
      return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
    };
    const modal = new ModalBuilder().setCustomId(`dd:news:send:${key}.${ping ? 1 : 0}`);
    if (key === 'polls') {
      modal.setTitle('New poll').addComponents(
        field('title', 'Question', 200, TextInputStyle.Short),
        field('answers', 'Answers, one on each line', 600, TextInputStyle.Paragraph, true, '2 to 10 answers of at most 55 characters'),
        field('text', 'Explanation', 1000, TextInputStyle.Paragraph, false),
      );
    } else modal.setTitle('New post').addComponents(field('title', 'Title', 200, TextInputStyle.Short), field('text', 'Text', 3500, TextInputStyle.Paragraph));
    await ctx.interaction.showModal(modal);
  }

  private async send(ctx: Ctx<ModalSubmitInteraction>, argument: string): Promise<void> {
    await ctx.defer();
    const [rawKey, rawPing] = argument.split('.');
    const { key, role } = this.check(ctx.actor, rawKey ?? '');
    const { guild } = ctx.actor.member;
    const channel = textChannel(guild, this.registry, key);
    if (!channel) throw new UserError('That channel was deleted. An Owner can run /setup repair.');
    const value = (id: string, max: number): string => (ctx.interaction.fields.fields.has(id) ? cleanText(ctx.interaction.fields.getTextInputValue(id), max) : '');
    const title = value('title', 200);
    const text = value('text', 3500);
    if (title.length < 3) throw new UserError('Please write a title.');
    const answers = value('answers', 600).split('\n').map((x) => x.trim()).filter(Boolean);
    if (key === 'polls') {
      if (answers.length < 2 || answers.length > 10 || answers.some((x) => x.length > 55)) throw new UserError('A poll needs 2 to 10 answers of at most 55 characters each, one on each line.');
      if (new Set(answers.map((x) => x.toLowerCase())).size !== answers.length) throw new UserError('Two answers are the same.');
    } else if (text.length < 3) throw new UserError('Please write a text.');
    if (!this.limiter.allow(ctx.actor.id)) throw new UserError('You posted a lot just now. Wait a few minutes.');

    const wanted = rawPing === '1';
    const ping = wanted ? this.ping(guild, role) : {};
    const name = this.config.roles[role].name;
    await this.audit.require({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'News posted', targetId: channel.id, targetName: `#${channel.name}`, reason: title, after: ping.content ? `Pinged ${name}` : 'No ping' });
    const main = embed(this.config, title, text ? text.slice(0, 3900) : undefined).setAuthor({ name: ctx.actor.member.displayName.slice(0, 100) }).setTimestamp(new Date());
    if (key !== 'polls') await channel.send({ ...ping, embeds: [main] });
    else {
      await channel.send({
        ...ping,
        embeds: text ? [main] : [],
        poll: { question: { text: title }, answers: answers.map((x) => ({ text: x })), duration: POLL_HOURS, allowMultiselect: false, layoutType: PollLayoutType.Default },
      });
    }
    const missed = wanted && !ping.content ? `\n${name} was not pinged, because the bot may not mention roles. An Owner can open the invite link from the console again.` : '';
    await ctx.reply('Posted', `It is in <#${channel.id}>${ping.content ? ` and ${md(name, 80)} was pinged` : ''}.${missed}`);
  }
}
