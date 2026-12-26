import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type MessageCreateOptions,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import { SYSTEM } from '../audit/audit';
import type { Config } from '../config/config';
import { describeError, log } from '../core/log';
import { rankAtLeast, rankLevel, UserError, type ChannelKey, type DepartmentKey } from '../core/types';
import { cleanText, KeyedQueue, md, type Timers } from '../core/util';
import type { Database } from '../database/db';
import type { Bot } from '../discord/bot';
import { Denied, type Actor, type Ctx, type Router } from '../discord/router';
import { post, tell, textChannel } from '../discord/tell';
import { rankName } from '../permissions/engine';
import { highestRank } from '../permissions/ranks';
import { isDuplicate } from '../rosters/styles';
import { embed } from '../setup/panels';
import type { Registry } from '../setup/registry';
import { displayName } from './careers';
import { NO_AUTHORITY, type Departments } from './departments';
import type { MemberService } from './members';

export type Area = 'staff' | DepartmentKey;

interface Leave {
  id: number;
  discordId: string;
  name: string;
  area: Area;
  from: number;
  until: number;
  reason: string;
  status: 'pending' | 'approved' | 'denied' | 'ended' | 'cancelled';
  messageId: string | null;
}

const DAY = 86_400_000;
const dayStart = (ms: number): number => Math.floor(ms / DAY) * DAY;
const showDay = (ms: number): string => `<t:${Math.floor(ms / 1000)}:D>`;

export function readDay(text: string, today: number): number | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const back = new Date(ms);
  return back.getUTCMonth() === Number(m[2]) - 1 && back.getUTCDate() === Number(m[3]) && Math.abs(ms - today) < 800 * DAY ? ms : null;
}

export class LeaveService {
  onChange: (area: Area) => void = () => undefined;
  private readonly current = new Map<string, Leave>();
  private readonly queue = new KeyedQueue();
  private ready = false;

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly bot: Bot,
    private readonly registry: Registry,
    private readonly departments: Departments,
    private readonly members: MemberService,
    private readonly audit: Audit,
    timers: Timers,
  ) {
    timers.every(60_000, () => void this.tick());
  }

  register(router: Router): void {
    router.command('loa', (ctx) => (ctx.interaction.options.getSubcommand() === 'request' ? this.ask(ctx, this.area(ctx, ctx.interaction.options.getString('for'), true)) : this.endCommand(ctx)));
    router.component('leave:start', (ctx, area) => this.ask(ctx, this.area(ctx, area, true)));
    router.component('leave:submit', (ctx, area) => this.submit(ctx, area));
    router.component('leave:approve', (ctx, id) => this.approve(ctx, id));
    router.component('leave:deny', (ctx, id) => this.askReason(ctx, id));
    router.component('leave:denying', (ctx, id) => this.deny(ctx, id));
  }

  private areas(actor: Actor): Area[] {
    const mine = this.members.careers(actor.id).map((m) => m.department);
    return [...(actor.rank ? (['staff'] as Area[]) : []), ...mine];
  }

  private title(area: Area): string {
    return area === 'staff' ? 'the staff team' : this.departments.short(area);
  }

  private area(ctx: Ctx, chosen: string | null, needed: boolean): Area {
    const mine = this.areas(ctx.actor);
    if (!mine.length) throw new Denied('Only staff and people on a department roster can ask for leave.');
    if (chosen) {
      if (!mine.includes(chosen as Area)) throw new Denied(chosen === 'staff' ? 'You are not on the staff team.' : 'You are not on that roster.');
      return chosen as Area;
    }
    if (mine.length > 1 && needed) throw new UserError('You are on more than one team. Choose one under "for".');
    return mine[0]!;
  }

  private read(r: Record<string, any>): Leave {
    return { id: Number(r.id), discordId: String(r.discord_id), name: String(r.name), area: r.area, from: Number(r.from_at), until: Number(r.until_at), reason: String(r.reason), status: r.status, messageId: r.message_id ? String(r.message_id) : null };
  }

  private async ask(ctx: Ctx<ChatInputCommandInteraction | ButtonInteraction>, area: Area): Promise<void> {
    const field = (id: string, label: string, max: number, needed: boolean, style = TextInputStyle.Short, hint = ''): ActionRowBuilder<TextInputBuilder> => {
      const input = new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setMaxLength(max).setRequired(needed);
      if (hint) input.setPlaceholder(hint);
      return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
    };
    await ctx.interaction.showModal(
      new ModalBuilder()
        .setCustomId(`dd:leave:submit:${area}`)
        .setTitle(`Leave from ${this.title(area)}`.slice(0, 45))
        .addComponents(
          field('from', 'First day, or empty for today', 10, false, TextInputStyle.Short, 'YYYY-MM-DD'),
          field('until', 'Last day, or the number of days', 10, true, TextInputStyle.Short, 'YYYY-MM-DD, or 14'),
          field('reason', 'Reason', 300, true, TextInputStyle.Paragraph),
        ),
    );
  }

  private async submit(ctx: Ctx<ModalSubmitInteraction>, rawArea: string): Promise<void> {
    await ctx.defer();
    const area = this.area(ctx, rawArea, true);
    const value = (id: string, max: number): string => (ctx.interaction.fields.fields.has(id) ? cleanText(ctx.interaction.fields.getTextInputValue(id), max) : '');
    const today = dayStart(Date.now());
    const from = value('from', 10) ? readDay(value('from', 10), today) : today;
    if (from === null) throw new UserError('Write the first day like 2027-01-04, or leave it empty for today.');
    if (from < today) throw new UserError('The first day is in the past.');
    const typed = value('until', 10);
    const last = /^\d{1,3}$/.test(typed) && Number(typed) > 0 ? from + (Number(typed) - 1) * DAY : readDay(typed, today);
    if (last === null) throw new UserError('Write the last day like 2027-01-18, or a number of days like 14.');
    if (last < from) throw new UserError('The last day is before the first day.');
    const { maxDays } = this.config.community.leave;
    if ((last - from) / DAY + 1 > maxDays) throw new UserError(`Leave can be ${maxDays} days at most. Talk to ${area === 'staff' ? 'an Admin' : 'Command'} if you need longer.`);
    if (from - today > 180 * DAY) throw new UserError('Ask at most 180 days ahead.');
    const reason = value('reason', 300);
    if (reason.length < 3) throw new UserError('Please write a reason.');
    const until = last + DAY - 1000;

    await this.queue.run(`${area}:${ctx.actor.id}`, async () => {
      let id: number;
      try {
        id = await this.db.insert(
          `INSERT INTO dev_discord_leave (guild_id, discord_id, name, area, from_at, until_at, reason, status, created_at, open_key) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
          [this.registry.guildId, ctx.actor.id, displayName(ctx.actor.member), area, from, until, reason, Date.now(), this.key(area, ctx.actor.id)],
        );
      } catch (error) {
        if (isDuplicate(error)) throw new UserError('You already have a leave request or an approved leave here. Use /loa end first.');
        throw error;
      }
      await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Leave requested', targetId: ctx.actor.id, targetName: ctx.actor.name, after: this.title(area), channel: 'roster_log' });
      await this.publish(id).catch((error) => log.warn(`Leave request ${id} is saved but not posted yet: ${describeError(error)}. It is tried again every minute.`));
    });
    await ctx.reply('Request sent', `Leave from ${this.title(area)}: ${showDay(from)} to ${showDay(until)}.\nYou get a message when there is a decision.`);
  }

  private key(area: Area, discordId: string): string {
    return `${this.registry.guildId}:${area}:${discordId}`;
  }

  private channelFor(area: Area): ChannelKey {
    return area === 'staff' ? 'application_review' : `${area}_command`;
  }

  private render(l: Leave, decided = ''): MessageCreateOptions {
    const status = { pending: 'Waiting for a decision', approved: 'Approved', denied: 'Denied', ended: 'Ended', cancelled: 'Cancelled' }[l.status];
    const main = embed(this.config, `Leave request ${l.id}`, md(l.reason, 400)).addFields(
      { name: 'Who', value: `<@${l.discordId}> (${md(l.name, 80)})`, inline: true },
      { name: 'Team', value: this.title(l.area), inline: true },
      { name: 'When', value: `${showDay(l.from)} to ${showDay(l.until)}`, inline: true },
      { name: 'Status', value: decided ? `${status} by ${decided}` : status, inline: true },
    );
    if (l.status !== 'pending') main.setColor(l.status === 'approved' ? 0x30a46c : l.status === 'denied' ? 0xe5484d : 0x7c8794);
    return {
      embeds: [main],
      components:
        l.status === 'pending'
          ? [
              new ActionRowBuilder<ButtonBuilder>().addComponents(
                new ButtonBuilder().setCustomId(`dd:leave:approve:${l.id}`).setLabel('Approve').setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId(`dd:leave:deny:${l.id}`).setLabel('Deny').setStyle(ButtonStyle.Danger),
              ),
            ]
          : [],
    };
  }

  private async publish(id: number): Promise<void> {
    const l = await this.load(String(id));
    const sent = await post(this.bot.guild, this.registry, this.channelFor(l.area), { ...this.render(l), nonce: `dd-leave-${id}`, enforceNonce: true });
    if (!sent) throw new Error(`the ${this.channelFor(l.area)} channel is missing`);
    await this.db.update('UPDATE dev_discord_leave SET message_id = ? WHERE id = ?', [sent, id]);
  }

  private async redraw(l: Leave, by = ''): Promise<void> {
    if (!l.messageId) return;
    await textChannel(this.bot.guild, this.registry, this.channelFor(l.area))
      ?.messages.edit(l.messageId, this.render(l, by) as any)
      .catch((error) => log.warn(`Leave request ${l.id} was not updated in Discord: ${describeError(error)}`));
  }

  private async load(rawId: string): Promise<Leave> {
    const id = /^\d{1,9}$/.test(rawId) ? Number(rawId) : 0;
    const row = await this.db.one('SELECT * FROM dev_discord_leave WHERE id = ? AND guild_id = ?', [id, this.registry.guildId]);
    if (!row) throw new UserError('That leave request does not exist.');
    return this.read(row);
  }

  private async mayDecide(ctx: Ctx, l: Leave): Promise<void> {
    const { actor } = ctx;
    if (l.discordId === actor.id) throw new Denied('You cannot decide about your own leave.');
    if (l.area === 'staff') {
      const target = await actor.member.guild.members.fetch(l.discordId).catch(() => null);
      const theirs = target ? highestRank(this.registry.roleKeys(target.roles.cache.keys())) : null;
      if (!rankAtLeast(actor.rank, 'admin')) throw new Denied('Only Admins and above can decide about staff leave.');
      if (actor.rank !== 'owner' && rankLevel(theirs) >= rankLevel(actor.rank)) throw new Denied(`A higher rank than ${rankName(theirs)} has to decide this.`);
    } else {
      const level = this.departments.authority(actor, l.area);
      if (level === NO_AUTHORITY) throw new Denied(`Only ${this.departments.short(l.area)} Command can decide this.`);
      const m = this.members.find(l.discordId, l.area);
      if (m && this.departments.rank(l.area, m.rank)!.level <= level) throw new Denied('You cannot decide for someone with your own rank or a higher one.');
    }
    if (l.status !== 'pending') throw new UserError('Someone already decided about this.');
  }

  private async approve(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    await ctx.defer();
    const l = await this.load(rawId);
    await this.mayDecide(ctx, l);
    if (l.until < Date.now()) throw new UserError('That leave would already be over. Deny it and ask them to send a new one.');
    const changed = await this.db.update("UPDATE dev_discord_leave SET status = 'approved', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'", [ctx.actor.id, Date.now(), l.id]);
    if (!changed) throw new UserError('Someone already decided about this.');
    l.status = 'approved';
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Leave approved', targetId: l.discordId, targetName: l.name, after: this.title(l.area), channel: 'roster_log' });
    await this.write(l, 'Leave approved', { id: ctx.actor.id, name: ctx.actor.name }, '');
    await this.begin(l);
    await this.redraw(l, `<@${ctx.actor.id}>`);
    await post(this.bot.guild, this.registry, l.area === 'staff' ? 'staff_leave' : `${l.area}_leave`, {
      embeds: [embed(this.config, 'On leave', `<@${l.discordId}> is away from ${showDay(l.from)} to ${showDay(l.until)}.`)],
    }).catch((error) => log.warn(`An approved leave was not announced: ${describeError(error)}`));
    await tell(this.config, ctx.actor.member.guild, l.discordId, `Your leave from ${this.title(l.area)} was approved: ${showDay(l.from)} to ${showDay(l.until)}. Enjoy your time off.`);
    await ctx.reply('Approved', 'They are marked as on leave for those days.');
  }

  private async askReason(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    if (!/^\d{1,9}$/.test(rawId)) throw new UserError('That leave request does not exist.');
    if (!rankAtLeast(ctx.actor.rank, 'admin') && !this.departments.commanded(ctx.actor).length) throw new Denied('You cannot decide about leave.');
    await ctx.interaction.showModal(
      new ModalBuilder()
        .setCustomId(`dd:leave:denying:${rawId}`)
        .setTitle('Deny leave')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder().setCustomId('reason').setLabel('Reason (they see this)').setStyle(TextInputStyle.Paragraph).setMinLength(3).setMaxLength(300).setRequired(true),
          ),
        ),
    );
  }

  private async deny(ctx: Ctx<ModalSubmitInteraction>, rawId: string): Promise<void> {
    await ctx.defer();
    const reason = cleanText(ctx.interaction.fields.getTextInputValue('reason'), 300);
    if (reason.length < 3) throw new UserError('Please write a reason.');
    const l = await this.load(rawId);
    await this.mayDecide(ctx, l);
    const changed = await this.db.update("UPDATE dev_discord_leave SET status = 'denied', decided_by = ?, decided_at = ?, decision_reason = ?, open_key = NULL WHERE id = ? AND status = 'pending'", [ctx.actor.id, Date.now(), reason, l.id]);
    if (!changed) throw new UserError('Someone already decided about this.');
    l.status = 'denied';
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Leave denied', targetId: l.discordId, targetName: l.name, after: this.title(l.area), reason, channel: 'roster_log' });
    await this.redraw(l, `<@${ctx.actor.id}>`);
    await tell(this.config, ctx.actor.member.guild, l.discordId, `Your leave from ${this.title(l.area)} was denied.\n**Reason:** ${md(reason, 400)}`);
    await ctx.reply('Denied', 'They got your reason.');
  }

  private async endCommand(ctx: Ctx<ChatInputCommandInteraction>): Promise<void> {
    await ctx.defer();
    const chosen = ctx.interaction.options.getString('for');
    const rows = (await this.db.query("SELECT * FROM dev_discord_leave WHERE guild_id = ? AND discord_id = ? AND open_key IS NOT NULL", [this.registry.guildId, ctx.actor.id])).map((r) => this.read(r)).filter((l) => !chosen || l.area === chosen);
    if (!rows.length) throw new UserError('You have no open leave there.');
    if (rows.length > 1) throw new UserError('You have leave from more than one team. Choose one under "for".');
    const l = rows[0]!;
    await this.close(l, l.status === 'approved' && l.from <= Date.now() ? 'ended' : 'cancelled', { id: ctx.actor.id, name: ctx.actor.name });
    await ctx.reply(l.status === 'ended' ? 'Welcome back' : 'Leave cancelled', l.status === 'ended' ? `You are active again in ${this.title(l.area)}.` : 'Your request was taken back.');
  }

  private async write(l: Leave, action: string, by: { id: string; name: string }, reason: string): Promise<void> {
    const m = l.area === 'staff' ? undefined : this.members.find(l.discordId, l.area);
    await this.members
      .history({ id: m?.id ?? 0, discordId: l.discordId, name: l.name }, l.area, action, '', `${new Date(l.from).toISOString().slice(0, 10)} to ${new Date(l.until).toISOString().slice(0, 10)}`, by, reason)
      .catch((error) => log.warn(`A leave entry is missing in the roster history: ${describeError(error)}`));
  }

  private async close(l: Leave, status: 'ended' | 'cancelled', by: { id: string; name: string }): Promise<void> {
    const was = l.status;
    if (this.current.delete(this.key(l.area, l.discordId))) await this.syncRole(l.discordId);
    const changed = await this.db.update('UPDATE dev_discord_leave SET status = ?, ended_at = ?, open_key = NULL WHERE id = ? AND open_key IS NOT NULL', [status, Date.now(), l.id]);
    if (!changed) return;
    l.status = status;
    if (was === 'approved') {
      await this.write(l, status === 'ended' ? 'Leave ended' : 'Leave cancelled', by, '');
      await this.audit.record({ actorId: by.id, actorName: by.name, action: status === 'ended' ? 'Leave ended' : 'Leave cancelled', targetId: l.discordId, targetName: l.name, after: this.title(l.area), channel: 'roster_log' });
    }
    await this.redraw(l);
    this.onChange(l.area);
  }

  async careerEnded(discordId: string, area: Area): Promise<void> {
    const row = await this.db.one('SELECT * FROM dev_discord_leave WHERE open_key = ?', [this.key(area, discordId)]);
    if (row) await this.close(this.read(row), 'cancelled', { id: SYSTEM.actorId, name: SYSTEM.actorName });
  }

  until(discordId: string, area: Area): number | null {
    return this.current.get(this.key(area, discordId))?.until ?? null;
  }

  private async begin(l: Leave): Promise<void> {
    if (l.from > Date.now()) return;
    this.current.set(this.key(l.area, l.discordId), l);
    await this.syncRole(l.discordId).catch((error) => log.warn(`The Leave of Absence role was not set: ${describeError(error)}`));
    this.onChange(l.area);
  }

  async restore(): Promise<void> {
    const rows = await this.db.query("SELECT * FROM dev_discord_leave WHERE guild_id = ? AND status = 'approved' AND from_at <= ?", [this.registry.guildId, Date.now()]);
    for (const l of rows.map((r) => this.read(r))) this.current.set(this.key(l.area, l.discordId), l);
  }

  async start(): Promise<void> {
    this.ready = true;
    await this.tick();
  }

  private async tick(): Promise<void> {
    if (!this.ready || !this.bot.healthy()) return;
    try {
      const now = Date.now();
      const rows = await this.db.query("SELECT * FROM dev_discord_leave WHERE guild_id = ? AND open_key IS NOT NULL", [this.registry.guildId]);
      for (const l of rows.map((r) => this.read(r))) {
        if (l.status === 'pending' && !l.messageId) await this.publish(l.id);
        if (l.status !== 'approved') continue;
        if (l.until <= now) await this.close(l, 'ended', { id: SYSTEM.actorId, name: SYSTEM.actorName });
        else if (l.from <= now && !this.current.has(this.key(l.area, l.discordId))) await this.begin(l);
      }
    } catch (error) {
      log.warn(`Leave dates could not be checked: ${describeError(error)}. This is tried again in a minute.`);
    }
  }

  private async syncRole(discordId: string): Promise<void> {
    const guild = this.bot.guild;
    const roleId = this.registry.roleId('leave');
    if (!guild || !roleId || !guild.roles.cache.has(roleId)) return;
    const member = await guild.members.fetch(discordId).catch(() => null);
    if (!member) return;
    const away = [...this.current.values()].some((l) => l.discordId === discordId);
    if (away === member.roles.cache.has(roleId)) return;
    if (away) await member.roles.add(roleId, 'On leave');
    else await member.roles.remove(roleId, 'Back from leave');
  }
}
