import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits as P,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type ModalSubmitInteraction,
  type OverwriteData,
  type StringSelectMenuInteraction,
  type TextChannel,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import type { Config } from '../config/config';
import { describeError, log } from '../core/log';
import { rankLevel, STAFF_RANKS, UserError, type RoleKey } from '../core/types';
import { cleanText, discordTime, KeyedQueue, md, RateLimiter } from '../core/util';
import type { Database } from '../database/db';
import type { Bot } from '../discord/bot';
import { Denied, type Ctx, type Router } from '../discord/router';
import { textChannel } from '../discord/tell';
import { refusedByDiscord, sendOnce, type SetupEngine } from '../setup/engine';
import { embed } from '../setup/panels';
import type { Registry } from '../setup/registry';

interface Ticket {
  id: number;
  channel_id: string | null;
  opener_id: string;
  opener_name: string;
  category: string;
  subject: string;
  description: string;
  status: 'creating' | 'open' | 'closed' | 'failed';
  claimed_by: string | null;
  created_at: number;
}

interface TicketForm {
  id: string;
  label: string;
  title: string;
  subject: string;
  description: string;
}

const CATEGORY_LIMIT = 50;
const FORMS: Record<string, TicketForm> = {
  player: { id: 'player', label: 'Player report', title: 'Report a player', subject: 'Who? Name or server ID', description: 'What happened, and when?' },
  appeal: { id: 'appeal', label: 'Ban appeal', title: 'Appeal a ban', subject: 'Your name in the game', description: 'Why should staff look at it again?' },
  bug: { id: 'bug', label: 'Bug report', title: 'Report a bug', subject: 'What is broken?', description: 'What did you do, and what happened?' },
};

export class TicketService {
  private readonly queue = new KeyedQueue();
  private readonly bugs = new RateLimiter(3, 600_000);

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly bot: Bot,
    private readonly registry: Registry,
    private readonly setup: SetupEngine,
    private readonly audit: Audit,
  ) {}

  register(router: Router): void {
    router.component('ticket:open', (ctx) => this.chooseCategory(ctx));
    router.component('ticket:start', (ctx, form) => this.startForm(ctx, form));
    router.component('ticket:bug', (ctx) => this.startBug(ctx));
    router.component('ticket:bugged', (ctx) => this.reportBug(ctx));
    router.component('ticket:create', (ctx, category) => this.create(ctx, category));
    router.component('ticket:claim', (ctx, id) => this.claim(ctx, id));
    router.component('ticket:close', (ctx, id) => this.askReason(ctx, id));
    router.component('ticket:closing', (ctx, id) => this.close(ctx, id));
    router.component('ticket:reopen', (ctx, id) => this.reopen(ctx, id));
    router.component('ticket:transcript', (ctx, id) => this.sendTranscript(ctx, id));
  }

  private category(id: string): { id: string; label: string } {
    const category = this.config.tickets.categories.find((c) => c.id === id) ?? (Object.hasOwn(FORMS, id) ? FORMS[id] : undefined);
    if (!category) throw new UserError('That category no longer exists. Ask an Owner to restart dev_discord.');
    return category;
  }

  private form(customId: string, title: string, subject: string, description: string): ModalBuilder {
    return new ModalBuilder()
      .setCustomId(customId)
      .setTitle(title.slice(0, 45))
      .addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder().setCustomId('subject').setLabel(subject).setStyle(TextInputStyle.Short).setMinLength(3).setMaxLength(100).setRequired(true),
        ),
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder().setCustomId('description').setLabel(description).setStyle(TextInputStyle.Paragraph).setMinLength(10).setMaxLength(1000).setRequired(true),
        ),
      );
  }

  private async chooseCategory(ctx: Ctx<StringSelectMenuInteraction>): Promise<void> {
    const category = this.category(ctx.interaction.values[0] ?? '');
    await ctx.interaction.showModal(this.form(`dd:ticket:create:${category.id}`, `Ticket: ${category.label}`, 'Subject', 'What do you need help with?'));
  }

  private async startForm(ctx: Ctx<ButtonInteraction>, id: string): Promise<void> {
    const form = Object.hasOwn(FORMS, id) ? FORMS[id]! : null;
    if (!form) throw new UserError('This button is no longer used.');
    await ctx.interaction.showModal(this.form(`dd:ticket:create:${form.id}`, form.title, form.subject, form.description));
  }

  private async startBug(ctx: Ctx<ButtonInteraction>): Promise<void> {
    if (!textChannel(ctx.actor.member.guild, this.registry, 'dev_bugs')) return this.startForm(ctx, 'bug');
    const form = FORMS.bug!;
    await ctx.interaction.showModal(this.form('dd:ticket:bugged', form.title, form.subject, form.description));
  }

  private async reportBug(ctx: Ctx<ModalSubmitInteraction>): Promise<void> {
    await ctx.defer();
    const subject = cleanText(ctx.interaction.fields.getTextInputValue('subject'), 100);
    const description = cleanText(ctx.interaction.fields.getTextInputValue('description'), 1000);
    if (subject.length < 3 || description.length < 10) throw new UserError('Please say what is broken and what happened.');
    if (!this.bugs.allow(ctx.actor.id)) throw new UserError('You sent a few reports just now. Wait ten minutes.');
    const channel = textChannel(ctx.actor.member.guild, this.registry, 'dev_bugs');
    if (!channel) throw new UserError('The channel for bugs was deleted. Please open a ticket instead.');
    await channel.send({ embeds: [embed(this.config, `Bug: ${subject}`, md(description, 1500)).addFields({ name: 'Reported by', value: `<@${ctx.actor.id}> (${md(ctx.actor.name, 80)})`, inline: true })] });
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Bug reported', reason: subject, channel: 'ticket_log' });
    await ctx.reply('Thank you', 'The developers have your report. They may contact you when they need more details.');
  }

  private async create(ctx: Ctx<ModalSubmitInteraction>, categoryId: string): Promise<void> {
    await ctx.defer();
    const category = this.category(categoryId);
    const subject = cleanText(ctx.interaction.fields.getTextInputValue('subject'), 100);
    const description = cleanText(ctx.interaction.fields.getTextInputValue('description'), 1000);
    if (subject.length < 3 || description.length < 10) throw new UserError('Please write a subject and a short description.');
    const guild = ctx.actor.member.guild;

    const channel = await this.queue.run(`user:${ctx.actor.id}`, async () => {
      const open = await this.openCount(guild, ctx.actor.id);
      if (open >= this.config.tickets.maxOpenPerPerson) {
        throw new UserError(`You already have ${open} open ${open === 1 ? 'ticket' : 'tickets'}. Close one before opening another.`);
      }
      const id = await this.db.insert(
        `INSERT INTO dev_discord_tickets (guild_id, opener_id, opener_name, category, subject, description, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'creating', ?)`,
        [guild.id, ctx.actor.id, ctx.actor.name, category.id, subject, description, Date.now()],
      );
      try {
        const created = await sendOnce(guild, () =>
          guild.channels.create({
            name: channelName(id),
            type: ChannelType.GuildText,
            parent: this.parent(guild),
            topic: `Ticket ${id}`,
            permissionOverwrites: this.overwrites(guild, ctx.actor.id, []),
            reason: `Ticket ${id} for ${ctx.actor.name}`,
          }),
        ).catch(async (error) => {
          if (refusedByDiscord(error)) throw error;
          await guild.channels.fetch();
          const found = this.find(guild, id);
          if (!found) throw error;
          return found;
        });
        await this.db.update("UPDATE dev_discord_tickets SET channel_id = ?, status = 'open' WHERE id = ?", [created.id, id]);
        await this.postIntro(created, id, ctx.actor.id, category.label, subject, description);
        await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Ticket opened', targetId: `ticket:${id}`, targetName: `Ticket ${id}`, reason: subject, channel: 'ticket_log' });
        return created;
      } catch (error) {
        await this.db.update("UPDATE dev_discord_tickets SET status = 'failed' WHERE id = ? AND status = 'creating'", [id]).catch(() => undefined);
        throw error;
      }
    });
    await ctx.reply('Ticket opened', `Your ticket is ready: <#${channel.id}>`);
  }

  private postIntro(channel: TextChannel, id: number, openerId: string, category: string, subject: string, description: string) {
    return channel.send({
      content: `<@${openerId}>`,
      allowedMentions: { users: [openerId] },
      embeds: [
        embed(this.config, `Ticket ${id}: ${cleanText(subject, 100)}`, md(description, 1500)).addFields(
          { name: 'Category', value: md(category, 80), inline: true },
          { name: 'Opened by', value: `<@${openerId}>`, inline: true },
          { name: 'What happens now', value: 'Staff can see this ticket and will answer here. You can add details or pictures while you wait. Only you and the staff team can read this channel.' },
        ),
      ],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId(`dd:ticket:claim:${id}`).setLabel('Claim').setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setCustomId(`dd:ticket:close:${id}`).setLabel('Close').setStyle(ButtonStyle.Danger),
        ),
      ],
    });
  }

  private async openCount(guild: Guild, openerId: string): Promise<number> {
    const rows = await this.db.query<Ticket>("SELECT id, channel_id FROM dev_discord_tickets WHERE guild_id = ? AND opener_id = ? AND status = 'open'", [guild.id, openerId]);
    let open = 0;
    for (const row of rows) {
      if (row.channel_id && guild.channels.cache.has(String(row.channel_id))) open++;
      else await this.markDeleted(Number(row.id));
    }
    return open;
  }

  private async markDeleted(id: number): Promise<void> {
    await this.db.update("UPDATE dev_discord_tickets SET status = 'closed', closed_at = ?, close_reason = 'The channel was deleted' WHERE id = ? AND status = 'open'", [Date.now(), id]);
  }

  private parent(guild: Guild): string | undefined {
    for (const key of ['tickets', 'support'] as const) {
      const id = this.registry.categoryId(key);
      const category = id ? guild.channels.cache.get(id) : null;
      if (category?.type === ChannelType.GuildCategory && category.children.cache.size < CATEGORY_LIMIT) return category.id;
    }
    return undefined;
  }

  private overwrites(guild: Guild, openerId: string, members: string[], closed = false): OverwriteData[] {
    const staff: RoleKey[] = STAFF_RANKS.filter((r) => rankLevel(r) >= rankLevel(this.config.minimumRank.ticketsHandle));
    const list = this.setup.overwrites(guild, { view: staff, write: closed ? [] : staff }, false);
    if (!closed) {
      for (const id of new Set([openerId, ...members])) {
        list.push({ id, type: OverwriteType.Member, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] });
      }
    }
    return list;
  }

  private async load(rawId: string, channelId: string | null): Promise<Ticket> {
    const id = /^\d{1,9}$/.test(rawId) ? Number(rawId) : 0;
    const row = await this.db.one<Ticket>('SELECT * FROM dev_discord_tickets WHERE id = ? AND guild_id = ?', [id, this.registry.guildId]);
    if (!row || String(row.channel_id) !== channelId) throw new UserError('This is not a ticket channel.');
    return { ...row, id: Number(row.id), opener_id: String(row.opener_id), claimed_by: row.claimed_by ? String(row.claimed_by) : null, created_at: Number(row.created_at) };
  }

  private async byChannel(channelId: string | null): Promise<Ticket> {
    const row = await this.db.one('SELECT id FROM dev_discord_tickets WHERE channel_id = ? AND guild_id = ?', [channelId ?? '', this.registry.guildId]);
    if (!row) throw new UserError('Use this command inside a ticket channel.');
    return this.load(String(row.id), channelId);
  }

  private async claim(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    ctx.need('ticketsHandle');
    await ctx.defer();
    const ticket = await this.load(rawId, ctx.interaction.channelId);
    if (ticket.opener_id === ctx.actor.id) throw new UserError('You cannot claim your own ticket.');
    const changed = await this.db.update("UPDATE dev_discord_tickets SET claimed_by = ? WHERE id = ? AND status = 'open' AND claimed_by IS NULL", [ctx.actor.id, ticket.id]);
    if (!changed) throw new UserError(ticket.status === 'open' ? 'Someone already claimed this ticket.' : 'This ticket is closed.');
    await this.say(ctx.interaction.channel as TextChannel, 'Ticket claimed', `<@${ctx.actor.id}> is helping with this ticket.`);
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Ticket claimed', targetId: `ticket:${ticket.id}`, targetName: `Ticket ${ticket.id}`, channel: 'ticket_log' });
    await ctx.reply('Claimed', 'This ticket is yours.');
  }

  private async askReason(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    if (!/^\d{1,9}$/.test(rawId)) throw new UserError('This is not a ticket.');
    await ctx.interaction.showModal(
      new ModalBuilder()
        .setCustomId(`dd:ticket:closing:${rawId}`)
        .setTitle('Close ticket')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder().setCustomId('reason').setLabel('Reason').setStyle(TextInputStyle.Paragraph).setMinLength(3).setMaxLength(300).setRequired(true),
          ),
        ),
    );
  }

  private async close(ctx: Ctx<ModalSubmitInteraction>, rawId: string): Promise<void> {
    await ctx.defer();
    const reason = cleanText(ctx.interaction.fields.getTextInputValue('reason'), 300);
    if (reason.length < 3) throw new UserError('Please write a reason.');
    await this.queue.run(`ticket:${rawId}`, async () => {
      const ticket = await this.load(rawId, ctx.interaction.channelId);
      if (ticket.opener_id !== ctx.actor.id && !ctx.can('ticketsHandle')) throw new Denied('Only staff or the person who opened the ticket can close it.');
      const changed = await this.db.update("UPDATE dev_discord_tickets SET status = 'closed', closed_at = ?, closed_by = ?, close_reason = ? WHERE id = ? AND status = 'open'", [
        Date.now(),
        ctx.actor.id,
        reason,
        ticket.id,
      ]);
      if (!changed) throw new UserError('This ticket is already closed.');
      await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Ticket closed', targetId: `ticket:${ticket.id}`, targetName: `Ticket ${ticket.id}`, reason, channel: 'ticket_log' });

      const channel = ctx.interaction.channel as TextChannel;
      const guild = ctx.actor.member.guild;
      await ctx.reply('Ticket closed', 'The channel is now locked and only staff can see it.');
      await channel.send({
        embeds: [embed(this.config, 'Ticket closed', `Closed by <@${ctx.actor.id}>.\n**Reason:** ${md(reason, 400)}`)],
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(`dd:ticket:reopen:${ticket.id}`).setLabel('Reopen').setStyle(ButtonStyle.Secondary),
            new ButtonBuilder().setCustomId(`dd:ticket:transcript:${ticket.id}`).setLabel('Transcript').setStyle(ButtonStyle.Secondary),
          ),
        ],
      });
      await channel.permissionOverwrites.set(this.overwrites(guild, ticket.opener_id, [], true), `Ticket ${ticket.id} closed`);

      const file = await this.transcript(ticket.id);
      const logChannel = textChannel(guild, this.registry, 'ticket_log') ?? textChannel(guild, this.registry, 'admin_log');
      if (logChannel) {
        await logChannel.send({ embeds: [embed(this.config, `Transcript: ticket ${ticket.id}`)], files: [file] }).catch((error) => log.warn(`Transcript was not posted: ${describeError(error)}`));
      }
      if (ticket.opener_id !== ctx.actor.id) await this.tell(guild, ticket.opener_id, `Your ticket "${md(ticket.subject, 100)}" was closed.\n**Reason:** ${md(reason, 400)}`);
    });
  }

  private async reopen(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    ctx.need('ticketsHandle');
    await ctx.defer();
    await this.queue.run(`ticket:${rawId}`, async () => {
      const ticket = await this.load(rawId, ctx.interaction.channelId);
      const changed = await this.db.update("UPDATE dev_discord_tickets SET status = 'open', closed_at = NULL, closed_by = NULL, close_reason = NULL WHERE id = ? AND status = 'closed'", [ticket.id]);
      if (!changed) throw new UserError('This ticket is already open.');
      const guild = ctx.actor.member.guild;
      const members = (await this.db.query('SELECT discord_id FROM dev_discord_ticket_members WHERE ticket_id = ?', [ticket.id])).map((r) => String(r.discord_id));
      const present: string[] = [];
      for (const id of [ticket.opener_id, ...members]) {
        if (await guild.members.fetch(id).catch(() => null)) present.push(id);
      }
      const channel = ctx.interaction.channel as TextChannel;
      const list = this.overwrites(guild, ticket.opener_id, members).filter((o) => o.type !== OverwriteType.Member || o.id === guild.client.user.id || present.includes(o.id as string));
      await channel.permissionOverwrites.set(list, `Ticket ${ticket.id} reopened`);
      await channel.send({
        content: present.includes(ticket.opener_id) ? `<@${ticket.opener_id}>` : undefined,
        allowedMentions: { users: [ticket.opener_id] },
        embeds: [embed(this.config, 'Ticket reopened', `Reopened by <@${ctx.actor.id}>.`)],
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId(`dd:ticket:close:${ticket.id}`).setLabel('Close').setStyle(ButtonStyle.Danger)),
        ],
      });
      await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Ticket reopened', targetId: `ticket:${ticket.id}`, targetName: `Ticket ${ticket.id}`, channel: 'ticket_log' });
    });
    await ctx.reply('Reopened', 'The ticket is open again.');
  }

  async changeMember(ctx: Ctx<ChatInputCommandInteraction>, add: boolean): Promise<void> {
    ctx.need('ticketsHandle');
    await ctx.defer();
    const user = ctx.interaction.options.getUser('user', true);
    const ticket = await this.byChannel(ctx.interaction.channelId);
    if (ticket.status !== 'open') throw new UserError('This ticket is closed.');
    if (user.bot) throw new UserError('Bots cannot be added to a ticket.');
    if (user.id === ticket.opener_id) throw new UserError('That person opened this ticket.');
    const guild = ctx.actor.member.guild;
    if (add && !(await guild.members.fetch(user.id).catch(() => null))) throw new UserError('That person is not in this Discord server.');
    const channel = ctx.interaction.channel as TextChannel;
    if (add) {
      await this.db.update(
        `INSERT INTO dev_discord_ticket_members (ticket_id, discord_id, added_by, added_at) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE added_by = VALUES(added_by), added_at = VALUES(added_at)`,
        [ticket.id, user.id, ctx.actor.id, Date.now()],
      );
      await channel.permissionOverwrites.edit(user.id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true });
    } else {
      const removed = await this.db.update('DELETE FROM dev_discord_ticket_members WHERE ticket_id = ? AND discord_id = ?', [ticket.id, user.id]);
      if (!removed) throw new UserError('That person was not added to this ticket.');
      await channel.permissionOverwrites.delete(user.id);
    }
    await this.audit.record({
      actorId: ctx.actor.id,
      actorName: ctx.actor.name,
      action: add ? 'Added to ticket' : 'Removed from ticket',
      targetId: `ticket:${ticket.id}`,
      targetName: `Ticket ${ticket.id}`,
      after: user.username,
      channel: 'ticket_log',
    });
    await this.say(channel, add ? 'Person added' : 'Person removed', `<@${user.id}> was ${add ? 'added to' : 'removed from'} this ticket.`);
    await ctx.reply('Done', `<@${user.id}> was ${add ? 'added' : 'removed'}.`);
  }

  private async sendTranscript(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    ctx.need('ticketsHandle');
    await ctx.defer();
    const ticket = await this.load(rawId, ctx.interaction.channelId);
    await ctx.reply(`Transcript: ticket ${ticket.id}`, 'Message text stays in this channel. The bot cannot read chat messages.', { files: [await this.transcript(ticket.id)] });
  }

  private async transcript(id: number): Promise<AttachmentBuilder> {
    const t = (await this.db.one('SELECT * FROM dev_discord_tickets WHERE id = ?', [id]))!;
    const events = await this.audit.forTarget(`ticket:${id}`);
    const time = (ms: unknown): string => new Date(Number(ms)).toISOString().replace('T', ' ').slice(0, 19);
    const lines = [
      `Ticket ${id}`,
      `Subject:   ${t.subject}`,
      `Category:  ${t.category}`,
      `Opened by: ${t.opener_name}`,
      `Opened:    ${time(t.created_at)} UTC`,
      `Status:    ${t.status}`,
      t.close_reason ? `Closed:    ${t.closed_at ? `${time(t.closed_at)} UTC, ` : ''}${t.close_reason}` : '',
      '',
      'Description',
      String(t.description),
      '',
      'Staff actions',
      ...events.map((e) => `[${time(e.created_at)}] ${e.actor_name}: ${e.action}${e.after_value ? ` (${e.after_value})` : ''}${e.reason ? ` - ${e.reason}` : ''}`),
      '',
      'Chat messages are not included. Dev Control does not request permission to read message text.',
      'The locked ticket channel keeps the full conversation.',
    ];
    return new AttachmentBuilder(Buffer.from(lines.filter((l, i) => l !== '' || lines[i - 1] !== '').join('\r\n'), 'utf8'), { name: `ticket-${id}.txt` });
  }

  private say(channel: TextChannel, title: string, text: string) {
    return channel.send({ embeds: [embed(this.config, title, text)] });
  }

  private async tell(guild: Guild, userId: string, text: string): Promise<void> {
    try {
      const member = await guild.members.fetch(userId);
      await member.send({ embeds: [new EmbedBuilder().setColor(embed(this.config, 'x').data.color!).setTitle(guild.name.slice(0, 200)).setDescription(text)] });
    } catch {
    }
  }

  private find(guild: Guild, id: number): TextChannel | undefined {
    return guild.channels.cache.find((c): c is TextChannel => c.type === ChannelType.GuildText && c.name === channelName(id) && c.topic === `Ticket ${id}`);
  }

  async recover(): Promise<void> {
    const guild = this.bot.guild;
    if (!guild) return;
    const rows = await this.db.query<Ticket>("SELECT * FROM dev_discord_tickets WHERE guild_id = ? AND status = 'creating'", [guild.id]);
    for (const row of rows) {
      const id = Number(row.id);
      const channel = this.find(guild, id);
      if (channel) {
        await this.db.update("UPDATE dev_discord_tickets SET channel_id = ?, status = 'open' WHERE id = ?", [channel.id, id]);
        const label = this.config.tickets.categories.find((c) => c.id === row.category)?.label ?? FORMS[row.category]?.label ?? row.category;
        await this.postIntro(channel, id, String(row.opener_id), label, row.subject, row.description);
        log.info(`Ticket ${id} was recovered after a restart (${discordTime(Number(row.created_at), 'f')}).`);
      } else {
        await this.db.update("UPDATE dev_discord_tickets SET status = 'failed' WHERE id = ?", [id]);
      }
    }
  }
}

const channelName = (id: number): string => `ticket-${String(id).padStart(4, '0')}`;
