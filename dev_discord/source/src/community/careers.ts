import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  DiscordAPIError,
  RESTJSONErrorCodes as Codes,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type GuildMember,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import type { Config } from '../config/config';
import { stripColors } from '../core/fx';
import { describeError, log } from '../core/log';
import { UserError, type DepartmentKey, type RoleKey } from '../core/types';
import { cleanText, KeyedQueue, md } from '../core/util';
import type { Bot } from '../discord/bot';
import { Denied, type Actor, type Choice, type Ctx, type Router } from '../discord/router';
import { post, tell } from '../discord/tell';
import type { PermissionEngine } from '../permissions/engine';
import type { StaffService } from '../permissions/staff';
import type { SetupEngine } from '../setup/engine';
import { departmentText, embed, message } from '../setup/panels';
import { COMMAND_RANKS, leadRole, POLICE_DEPARTMENTS } from '../setup/plan';
import type { Registry } from '../setup/registry';
import { NO_AUTHORITY, type Departments, type Rank } from './departments';
import type { Author, Member, MemberService } from './members';

type Command = Ctx<ChatInputCommandInteraction>;

const TRANSFER_DAYS = 14;
const OUTSIDE: Author = { id: 'system', name: 'Changed in Discord' };
const GONE = new Set<unknown>([Codes.UnknownMember, Codes.UnknownUser]);

export class CareerService {
  onEnded: (discordId: string, department: DepartmentKey) => void = () => undefined;
  private readonly queue = new KeyedQueue();
  private watching = false;

  constructor(
    private readonly config: Config,
    private readonly registry: Registry,
    private readonly bot: Bot,
    private readonly setup: SetupEngine,
    private readonly staff: StaffService,
    private readonly permissions: PermissionEngine,
    private readonly departments: Departments,
    private readonly members: MemberService,
    private readonly audit: Audit,
  ) {}

  register(router: Router): void {
    router.command('hire', (ctx) => this.hireCommand(ctx));
    router.command('promote', (ctx) => this.step(ctx, -1));
    router.command('demote', (ctx) => this.step(ctx, 1));
    router.command('transfer', (ctx) => this.transferCommand(ctx));
    router.command('discharge', (ctx) => this.dischargeCommand(ctx));
    router.command('training', (ctx) => this.trainingCommand(ctx));
    router.component('career:accept', (ctx, argument) => this.answerTransfer(ctx, argument, true));
    router.component('career:decline', (ctx, argument) => this.answerTransfer(ctx, argument, false));
    router.autocomplete('hire', (interaction, actor) => this.rankChoices(interaction, actor));
    router.autocomplete('transfer', (interaction) => this.divisionChoices(interaction));
    router.autocomplete('training', (interaction, actor) => this.certificationChoices(interaction, actor));
  }

  private roleReady(guild: Guild, key: RoleKey): boolean {
    const id = this.registry.roleId(key);
    return id !== null && guild.roles.cache.has(id);
  }

  private async setRoles(member: GuildMember, add: readonly RoleKey[], remove: readonly RoleKey[], note: string): Promise<void> {
    const { guild } = member;
    const missing = add.find((key) => !this.roleReady(guild, key));
    if (missing) throw new UserError(`The ${this.config.roles[missing].name} role was deleted. An Owner can run /setup repair.`);
    const drop = new Set(remove.filter((key) => !add.includes(key)).map((key) => this.registry.roleId(key)));
    const held = [...member.roles.cache.keys()].filter((id) => id !== guild.id);
    const next = new Set([...held.filter((id) => !drop.has(id)), ...add.map((key) => this.registry.roleId(key)!)]);
    if (next.size === held.length && held.every((id) => next.has(id))) return;
    await member.roles.set([...next], note.slice(0, 400));
  }

  private granted(m: Pick<Member, 'department' | 'rank' | 'division'>): RoleKey[] {
    return this.departments.granted(m.department, m.rank, m.division);
  }

  private keep(discordId: string, except: Member | null): RoleKey[] {
    return this.members.careers(discordId).filter((m) => m !== except).flatMap((m) => this.granted(m));
  }

  private ranksAndDivisions(d: DepartmentKey): RoleKey[] {
    return [...this.departments.rankRoles(d), ...this.departments.divisionRoles(d)];
  }

  private authorise(actor: Actor, d: DepartmentKey, targetId: string, current: Rank | null, next: Rank | null): void {
    const level = this.departments.authority(actor, d);
    if (level === NO_AUTHORITY) throw new Denied(`Only ${this.departments.short(d)} Command can do this.`);
    if (targetId === actor.id) throw new Denied('You cannot do this for yourself.');
    if (current && current.level <= level) throw new Denied('You cannot manage someone with your own rank or a higher one.');
    if (next && next.level <= level) throw new Denied('You cannot give your own rank or a higher one.');
  }

  private area(actor: Actor, chosen: string | null, targetId: string | null, allowed: (d: DepartmentKey) => boolean = (d) => this.departments.isCommand(actor, d)): DepartmentKey {
    if (chosen) {
      const d = this.departments.pick(chosen);
      if (!allowed(d)) throw new Denied(`Only ${this.departments.short(d)} Command can do this.`);
      return d;
    }
    const mine = this.departments.active.filter(allowed);
    if (!mine.length) throw new Denied('Only department Command can do this.');
    if (targetId) {
      const theirs = this.members.careers(targetId).map((m) => m.department).filter((d) => mine.includes(d));
      if (theirs.length === 1) return theirs[0]!;
      throw new UserError(theirs.length ? 'They are in more than one department. Choose which one you mean.' : 'They are not on the roster of a department you command. Use /hire first.');
    }
    if (mine.length === 1) return mine[0]!;
    throw new UserError('You command more than one department. Choose which one you mean.');
  }

  private record(discordId: string, d: DepartmentKey): Member {
    const m = this.members.find(discordId, d);
    if (!m) throw new UserError(`They are not on the ${this.departments.short(d)} roster. Use /hire first.`);
    return m;
  }

  private why(ctx: Command): string {
    const text = cleanText(ctx.interaction.options.getString('reason', true), 300);
    if (text.length < 3) throw new UserError('Please write a reason.');
    return text;
  }

  private by(actor: Actor): Author {
    return { id: actor.id, name: actor.name };
  }

  private label(d: DepartmentKey, rank: Rank | string, division: string | null = null): string {
    const name = typeof rank === 'string' ? this.departments.rank(d, rank)?.name : rank.name;
    return `${this.departments.short(d)} ${name}${division ? `, ${this.departments.divisionName(d, division)}` : ''}`;
  }

  private log(action: string, by: Author, m: { discordId: string; name: string }, before: string, after: string, reason: string, level?: 'warn') {
    return { actorId: by.id, actorName: by.name, action, targetId: m.discordId, targetName: m.name, before, after, reason, channel: 'roster_log' as const, level };
  }

  private async failed(by: Author, m: { discordId: string; name: string }, error: unknown): Promise<void> {
    await this.audit.record({ ...this.log('Roster change undone', by, m, '', '', describeError(error)), level: 'error' });
  }

  private async hireCommand(ctx: Command): Promise<void> {
    await ctx.defer();
    const user = ctx.interaction.options.getUser('user', true);
    const d = this.area(ctx.actor, ctx.interaction.options.getString('department'), null);
    const wanted = ctx.interaction.options.getString('rank');
    const rank = wanted ? this.departments.ranks(d).find((r) => r.key === wanted || r.name.toLowerCase() === wanted.toLowerCase()) : this.departments.lowest(d);
    if (!rank) throw new UserError(`${this.departments.short(d)} has no rank with that name. Choose one from the list.`);
    const reason = cleanText(ctx.interaction.options.getString('reason') ?? '', 300);
    this.authorise(ctx.actor, d, user.id, null, rank);
    const m = await this.hire(ctx.actor.member.guild, user.id, d, rank, this.by(ctx.actor), reason || 'Hired by Command');
    await ctx.reply('Hired', `<@${user.id}> is on the ${this.departments.short(d)} roster as **${rank.name}**.\nCallsign **${m.callsign}**, badge **${m.badge}**.`);
  }

  hire(guild: Guild, discordId: string, d: DepartmentKey, rank: Rank, by: Author, reason: string): Promise<Member> {
    return this.queue.run(discordId, async () => {
      const target = await this.staff.member(guild, discordId);
      if (target.user.bot) throw new UserError('Bots cannot be on a roster.');
      await this.reconcile(target, true);
      if (this.members.find(discordId, d)) throw new UserError(`They are already on the ${this.departments.short(d)} roster.`);
      const who = { discordId, name: displayName(target) };
      await this.audit.require(this.log('Hired', by, who, '', this.label(d, rank), reason));
      const m = await this.members.create({ ...who, department: d, rank: rank.key, division: null, joinedAt: Date.now() });
      try {
        await this.setRoles(target, this.granted(m), this.ranksAndDivisions(d).filter((key) => !this.keep(discordId, m).includes(key)), `Hired by ${by.name}`);
      } catch (error) {
        await this.members.end(m, 'The roles could not be set');
        await this.failed(by, who, error);
        throw error;
      }
      await this.members.history(m, d, 'Hired', '', `${rank.name}, ${m.callsign}, badge ${m.badge}`, by, reason);
      this.permissions.memberChanged(discordId);
      await this.welcome(guild, m, rank);
      return m;
    });
  }

  private async welcome(guild: Guild, m: Member, rank: Rank): Promise<void> {
    const context = this.setup.context(guild);
    const values = { ...departmentText(this.config, context, m.department), member: `<@${m.discordId}>`, rank: rank.name, callsign: m.callsign, badge: String(m.badge) };
    await post(guild, this.registry, `${m.department}_chat`, {
      content: `<@${m.discordId}>`,
      allowedMentions: { users: [m.discordId] },
      embeds: [message(this.config, context, 'department_welcome', values)],
    }).catch((error) => log.warn(`The welcome message for a new ${this.departments.short(m.department)} member was not posted: ${describeError(error)}`));
  }

  private async step(ctx: Command, change: -1 | 1): Promise<void> {
    await ctx.defer();
    const up = change === -1;
    const user = ctx.interaction.options.getUser('user', true);
    const reason = this.why(ctx);
    const by = this.by(ctx.actor);
    const d = this.area(ctx.actor, ctx.interaction.options.getString('department'), user.id);
    const { before, after } = await this.queue.run(user.id, async () => {
      const target = await this.staff.member(ctx.actor.member.guild, user.id);
      await this.reconcile(target, true);
      const m = this.record(user.id, d);
      const current = this.departments.rank(d, m.rank)!;
      const next = this.departments.ranks(d)[current.level + change] ?? null;
      this.authorise(ctx.actor, d, user.id, current, next);
      if (!next) throw new UserError(up ? 'They already have the highest rank.' : `${current.name} is the lowest rank. Use /discharge to end their service.`);
      const action = up ? 'Promoted' : 'Demoted';
      const saved = { rank: m.rank, promotedAt: m.promotedAt };
      const old = this.granted(m);
      await this.audit.require(this.log(action, by, m, this.label(d, current), this.label(d, next), reason));
      await this.members.change(m, { rank: next.key, ...(up ? { promotedAt: Date.now() } : {}) });
      try {
        await this.setRoles(target, this.granted(m), this.removable(m, old), `${action} by ${by.name}: ${reason}`);
      } catch (error) {
        await this.members.change(m, saved);
        await this.failed(by, m, error);
        throw error;
      }
      await this.members.history(m, d, action, current.name, next.name, by, reason);
      this.permissions.memberChanged(user.id);
      return { before: current, after: next };
    });
    await tell(this.config, ctx.actor.member.guild, user.id, `Your rank in ${this.departments.name(d)} changed from ${before.name} to **${after.name}**.\n**Reason:** ${md(reason, 400)}`);
    await ctx.reply(up ? 'Promoted' : 'Demoted', `<@${user.id}>: ${before.name} to **${after.name}** in ${this.departments.short(d)}.`);
  }

  private removable(m: Member, old: readonly RoleKey[]): RoleKey[] {
    const others = this.keep(m.discordId, m);
    return [...new Set([...old, ...this.ranksAndDivisions(m.department)])].filter((key) => !others.includes(key));
  }

  private async dischargeCommand(ctx: Command): Promise<void> {
    await ctx.defer();
    const user = ctx.interaction.options.getUser('user', true);
    const reason = this.why(ctx);
    const by = this.by(ctx.actor);
    const { guild } = ctx.actor.member;
    const d = this.area(ctx.actor, ctx.interaction.options.getString('department'), user.id);
    await this.queue.run(user.id, async () => {
      const target = await this.staff.member(guild, user.id);
      await this.reconcile(target, true);
      const m = this.record(user.id, d);
      this.authorise(ctx.actor, d, user.id, this.departments.rank(d, m.rank)!, null);
      const old = this.granted(m);
      await this.audit.require(this.log('Discharged', by, m, this.label(d, m.rank, m.division), '', reason));
      await this.members.end(m, reason);
      try {
        await this.setRoles(target, [], [...this.removable(m, old), ...this.membership(m, null)], `Discharged by ${by.name}: ${reason}`);
      } catch (error) {
        await this.members.restore(m);
        await this.failed(by, m, error);
        throw error;
      }
      await this.members.history(m, d, 'Discharged', this.label(d, m.rank), '', by, reason);
      this.permissions.memberChanged(user.id);
      this.onEnded(user.id, d);
    });
    await tell(this.config, guild, user.id, `Your service in ${this.departments.name(d)} has ended.\n**Reason:** ${md(reason, 400)}`);
    await ctx.reply('Discharged', `<@${user.id}> left the ${this.departments.short(d)} roster. Their badge and callsign are free again, and their history is kept.`);
  }

  private membership(m: Member, except: Member | null): RoleKey[] {
    const d = m.department;
    const own: RoleKey[] = [d, leadRole(d), ...(POLICE_DEPARTMENTS.includes(d) ? (['police', 'police_lead'] as RoleKey[]) : [])];
    const others = this.keep(m.discordId, m);
    return own.filter((key) => !others.includes(key) && (!except || !this.granted(except).includes(key)));
  }

  async note(ctx: Command): Promise<void> {
    await ctx.defer();
    const user = ctx.interaction.options.getUser('user', true);
    const text = cleanText(ctx.interaction.options.getString('text') ?? '', 120).replace(/\s+/g, ' ');
    const by = this.by(ctx.actor);
    const d = this.area(ctx.actor, ctx.interaction.options.getString('department'), user.id);
    await this.queue.run(user.id, async () => {
      const m = this.record(user.id, d);
      this.authorise(ctx.actor, d, user.id, this.departments.rank(d, m.rank)!, null);
      const before = m.notes;
      if (text === before) throw new UserError(text ? 'That is already their note.' : 'They have no note.');
      await this.audit.require(this.log('Roster note changed', by, m, before, text, ''));
      await this.members.setNote(m, text);
      await this.members.history(m, d, text ? 'Note changed' : 'Note removed', before, text, by, '');
    });
    await ctx.reply('Note saved', text ? `<@${user.id}>: ${md(text, 120)}\nEveryone who can see the ${this.departments.short(d)} roster can read it.` : `The note of <@${user.id}> is empty now.`);
  }

  private async transferCommand(ctx: Command): Promise<void> {
    await ctx.defer();
    const { options } = ctx.interaction;
    const user = options.getUser('user', true);
    const reason = cleanText(options.getString('reason') ?? '', 300) || 'Transfer';
    const by = this.by(ctx.actor);
    const from = this.area(ctx.actor, null, user.id);
    const chosen = options.getString('department');
    const to = chosen ? this.departments.pick(chosen) : from;
    const division = options.getString('division');
    if (to === from && division === null) throw new UserError('Choose another department, or a division inside this one.');
    if (to !== from && division !== null) throw new UserError('Move them to the new department first. A division there can be chosen after that.');

    const text = await this.queue.run(user.id, async () => {
      const target = await this.staff.member(ctx.actor.member.guild, user.id);
      await this.reconcile(target, true);
      const m = this.record(user.id, from);
      const current = this.departments.rank(from, m.rank)!;
      this.authorise(ctx.actor, from, user.id, current, null);
      if (to === from) return this.changeDivision(target, m, division!, by, reason);
      if (this.members.find(user.id, to)) throw new UserError(`They are already on the ${this.departments.short(to)} roster too.`);
      if (this.departments.isCommand(ctx.actor, to)) {
        const moved = await this.move(target, m, to, by, reason);
        return `<@${user.id}> moved to ${this.departments.name(to)} as **${this.departments.rank(to, moved.rank)!.name}**.\nCallsign **${moved.callsign}**, badge **${moved.badge}**.`;
      }
      await this.askTransfer(ctx, m, current, to, reason);
      return `${this.departments.short(to)} Command got your request. Nothing changes until they accept it.`;
    });
    await ctx.reply('Transfer', text);
  }

  private async changeDivision(target: GuildMember, m: Member, chosen: string, by: Author, reason: string): Promise<string> {
    const d = m.department;
    const wanted = chosen.toLowerCase();
    const division = this.departments.divisions(d).find((x) => x.key === chosen || x.name.toLowerCase() === wanted)?.key ?? null;
    if (!division && wanted !== 'none' && wanted !== this.departments.unit(d).toLowerCase()) throw new UserError(`${this.departments.short(d)} has no division with that name. Choose one from the list.`);
    if (division === m.division) throw new UserError('They are already in that division.');
    const before = this.departments.divisionName(d, m.division);
    const after = this.departments.divisionName(d, division);
    const saved = m.division;
    const old = this.granted(m);
    await this.audit.require(this.log('Division changed', by, m, `${this.departments.short(d)} ${before}`, `${this.departments.short(d)} ${after}`, reason));
    await this.members.change(m, { division });
    try {
      await this.setRoles(target, this.granted(m), this.removable(m, old), `Division changed by ${by.name}`);
    } catch (error) {
      await this.members.change(m, { division: saved });
      await this.failed(by, m, error);
      throw error;
    }
    await this.members.history(m, d, 'Division changed', before, after, by, reason);
    return `<@${m.discordId}> moved from ${before} to **${after}** in ${this.departments.short(d)}.`;
  }

  private rankAfter(from: DepartmentKey, level: number, to: DepartmentKey): Rank {
    const old = this.departments.ranks(from);
    const list = this.departments.ranks(to);
    const place = Math.round((level * (list.length - 1)) / (old.length - 1));
    return list[Math.min(list.length - 1, Math.max(COMMAND_RANKS, place))]!;
  }

  private async askTransfer(ctx: Command, m: Member, current: Rank, to: DepartmentKey, reason: string): Promise<void> {
    const next = this.rankAfter(m.department, current.level, to);
    const argument = `${m.id}.${to}.${current.level}.${Math.floor(Date.now() / 1000).toString(36)}`;
    const sent = await post(ctx.actor.member.guild, this.registry, `${to}_command`, {
      embeds: [
        embed(this.config, `Transfer request: ${md(m.name, 80)}`, `${this.departments.short(m.department)} Command asks to move <@${m.discordId}> to ${this.departments.name(to)}.`).addFields(
          { name: 'Now', value: this.label(m.department, current, m.division), inline: true },
          { name: 'Rank here', value: next.name, inline: true },
          { name: 'Asked by', value: `<@${ctx.actor.id}>`, inline: true },
          { name: 'Reason', value: md(reason, 400) },
        ),
      ],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId(`dd:career:accept:${argument}`).setLabel('Accept').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId(`dd:career:decline:${argument}`).setLabel('Decline').setStyle(ButtonStyle.Danger),
        ),
      ],
    });
    if (!sent) throw new UserError(`The ${this.departments.short(to)} command channel was deleted, so nobody could be asked. An Owner can run /setup repair.`);
    await this.audit.record(this.log('Transfer requested', this.by(ctx.actor), m, this.label(m.department, current), this.label(to, next), reason));
  }

  private async answerTransfer(ctx: Ctx<ButtonInteraction>, argument: string, accept: boolean): Promise<void> {
    const [id, to, level, time] = argument.split('.');
    if (!this.departments.isActive(to) || !this.departments.isCommand(ctx.actor, to)) throw new Denied('Only the Command of this department can answer.');
    await ctx.interaction.deferUpdate();
    const close = (title: string, text: string): Promise<unknown> => ctx.interaction.editReply({ embeds: [embed(this.config, title, text)], components: [] });
    const m = this.members.byId(Number(id));
    const old = Date.now() - parseInt(time ?? '0', 36) * 1000 > TRANSFER_DAYS * 86_400_000;
    if (!m || old || this.departments.rank(m.department, m.rank)?.level !== Number(level)) {
      await close('Transfer request closed', old ? `Nobody answered within ${TRANSFER_DAYS} days.` : 'Their rank or department changed after this request. Ask again if it is still needed.');
      return;
    }
    const by = this.by(ctx.actor);
    const from = m.department;
    const { guild } = ctx.actor.member;
    if (!accept) {
      await this.audit.record(this.log('Transfer declined', by, m, this.label(from, m.rank), this.departments.short(to), ''));
      await close('Transfer declined', `<@${ctx.actor.id}> declined the transfer of <@${m.discordId}>.`);
      await post(guild, this.registry, `${from}_command`, { embeds: [embed(this.config, 'Transfer declined', `${this.departments.short(to)} Command declined the transfer of <@${m.discordId}>. Nothing changed.`)] }).catch(() => undefined);
      return;
    }
    const moved = await this.queue.run(m.discordId, async () => {
      const target = await this.staff.member(guild, m.discordId);
      await this.reconcile(target, true);
      if (this.members.byId(m.id) !== m) throw new UserError('Their rank or department changed after this request.');
      this.authorise(ctx.actor, to, m.discordId, null, this.rankAfter(from, Number(level), to));
      if (this.members.find(m.discordId, to)) throw new UserError(`They are already on the ${this.departments.short(to)} roster.`);
      return this.move(target, m, to, by, 'Accepted transfer');
    });
    await close('Transfer accepted', `<@${ctx.actor.id}> accepted <@${m.discordId}> as **${this.departments.rank(to, moved.rank)!.name}**.\nCallsign **${moved.callsign}**, badge **${moved.badge}**.`);
    await post(guild, this.registry, `${from}_command`, { embeds: [embed(this.config, 'Transfer accepted', `<@${m.discordId}> moved to ${this.departments.name(to)}.`)] }).catch(() => undefined);
  }

  private async move(target: GuildMember, m: Member, to: DepartmentKey, by: Author, reason: string): Promise<Member> {
    const from = m.department;
    const current = this.departments.rank(from, m.rank)!;
    const next = this.rankAfter(from, current.level, to);
    const old = [...this.removable(m, this.granted(m)), ...this.membership(m, null)];
    await this.audit.require(this.log('Transferred', by, m, this.label(from, current), this.label(to, next), reason));
    await this.members.end(m, `Transferred to ${this.departments.short(to)}`);
    let fresh: Member | null = null;
    try {
      fresh = await this.members.create({ discordId: m.discordId, name: m.name, department: to, rank: next.key, division: null, joinedAt: Date.now() });
      await this.setRoles(target, this.granted(fresh), old, `Transferred by ${by.name}`);
    } catch (error) {
      if (fresh) await this.members.end(fresh, 'The transfer could not be finished');
      await this.members.restore(m);
      await this.failed(by, m, error);
      throw error;
    }
    await this.members.history(m, from, 'Transferred out', this.label(from, current), this.label(to, next), by, reason);
    await this.members.history(fresh, to, 'Transferred in', this.label(from, current), `${next.name}, ${fresh.callsign}, badge ${fresh.badge}`, by, reason);
    this.permissions.memberChanged(m.discordId);
    this.onEnded(m.discordId, from);
    await this.welcome(target.guild, fresh, next);
    return fresh;
  }

  private async trainingCommand(ctx: Command): Promise<void> {
    await ctx.defer();
    const { options } = ctx.interaction;
    const action = options.getSubcommand();
    const user = options.getUser('user') ?? ctx.interaction.user;
    const chosen = options.getString('department');
    if (action === 'list') return this.listCertifications(ctx, user.id, chosen);
    const d = this.area(ctx.actor, chosen, user.id, (x) => this.departments.canTrain(ctx.actor, x));
    if (user.id === ctx.actor.id) throw new Denied('You cannot change your own certifications.');
    const typed = cleanText(options.getString('certification', true), 30).toLowerCase();
    const by = this.by(ctx.actor);
    const name = await this.queue.run(user.id, async () => {
      const m = this.record(user.id, d);
      const held = (await this.members.certifications([m.id])).get(m.id) ?? [];
      const list = action === 'add' ? this.departments.certifications(d) : held;
      const certification = list.find((x) => x.toLowerCase() === typed);
      if (!certification) throw new UserError(action === 'add' ? `${this.departments.short(d)} has no certification with that name. Choose one from the list.` : 'They do not have that certification.');
      if (action === 'add' && held.includes(certification)) throw new UserError('They already have that certification.');
      const title = action === 'add' ? 'Certification added' : 'Certification removed';
      await this.audit.require(this.log(title, by, m, action === 'add' ? '' : certification, action === 'add' ? certification : '', this.departments.short(d)));
      if (action === 'add') await this.members.certify(m, certification, by);
      else await this.members.uncertify(m, certification, by);
      await this.members.history(m, d, title, action === 'add' ? '' : certification, action === 'add' ? certification : '', by, '');
      return certification;
    });
    await ctx.reply(action === 'add' ? 'Certification added' : 'Certification removed', `<@${user.id}>: **${name}** in ${this.departments.short(d)}.`);
  }

  private async listCertifications(ctx: Command, id: string, chosen: string | null): Promise<void> {
    const careers = this.members.careers(id).filter((m) => (!chosen || m.department === chosen) && (id === ctx.actor.id || ctx.actor.roles.includes(m.department) || this.departments.isCommand(ctx.actor, m.department)));
    if (!careers.length) throw new UserError(id === ctx.actor.id ? 'You are not on a department roster.' : 'They are not on a roster you can see.');
    const all = await this.members.certifications(careers.map((m) => m.id));
    await ctx.reply(`Certifications: ${careers[0]!.name}`, careers.map((m) => `**${this.departments.short(m.department)}**\n${(all.get(m.id) ?? []).join(', ') || 'None yet'}`).join('\n\n'));
  }

  private async rankChoices(interaction: AutocompleteInteraction, actor: Actor): Promise<Choice[]> {
    const chosen = interaction.options.getString('department');
    const mine = this.departments.commanded(actor);
    const d = this.departments.isActive(chosen) ? chosen : mine.length === 1 ? mine[0]! : null;
    if (!d) return [];
    const level = this.departments.authority(actor, d);
    return this.departments.ranks(d).filter((r) => r.level > level).reverse().map((r) => ({ name: r.name, value: r.key }));
  }

  private async divisionChoices(interaction: AutocompleteInteraction): Promise<Choice[]> {
    const user = interaction.options.get('user')?.value;
    const careers = typeof user === 'string' ? this.members.careers(user) : [];
    const list = careers.length ? careers.map((m) => m.department) : [];
    return [...new Set(list)].flatMap((d) => [{ name: this.departments.unit(d), value: 'none' }, ...this.departments.divisions(d).map((x) => ({ name: x.name, value: x.key as string }))]);
  }

  private async certificationChoices(interaction: AutocompleteInteraction, actor: Actor): Promise<Choice[]> {
    const user = interaction.options.get('user')?.value;
    const chosen = interaction.options.getString('department');
    if (typeof user !== 'string') return [];
    const careers = this.members.careers(user).filter((m) => (!chosen || m.department === chosen) && this.departments.canTrain(actor, m.department));
    const held = await this.members.certifications(careers.map((m) => m.id));
    const remove = interaction.options.getSubcommand() === 'remove';
    return [...new Set(careers.flatMap((m) => {
      const have = held.get(m.id) ?? [];
      return remove ? have : this.departments.certifications(m.department).filter((x) => !have.includes(x));
    }))].map((x) => ({ name: x, value: x }));
  }

  private differs(member: GuildMember): boolean {
    const roles = this.registry.roleKeys(member.roles.cache.keys());
    const { guild } = member;
    if (POLICE_DEPARTMENTS.some((d) => this.departments.active.includes(d) && this.departments.isMember(roles, d)) && !roles.includes('police') && this.roleReady(guild, 'police')) return true;
    return this.departments.active.some((d) => {
      const m = this.members.find(member.id, d);
      const rank = this.departments.rankOf(roles, d);
      if (!m && !rank) return false;
      if (m && !rank) return this.roleReady(guild, m.rank);
      if (!m || m.rank !== rank!.key || m.division !== this.departments.divisionOf(roles, d, m.division)) return true;
      return m.name !== displayName(member) || this.granted(m).some((key) => !roles.includes(key) && this.roleReady(guild, key));
    });
  }

  memberChanged(discordId: string): void {
    const member = this.bot.guild?.members.cache.get(discordId);
    if (!this.watching || !member || member.user.bot || !this.differs(member)) return;
    void this.queue
      .run(discordId, async () => this.reconcile(await this.staff.member(member.guild, discordId), true))
      .catch((error) => log.warn(`A role change could not be put on the roster yet: ${describeError(error)}`));
  }

  memberRemoved(discordId: string): void {
    if (!this.watching) return;
    void this.queue.run(discordId, () => this.left(discordId)).catch((error) => log.warn(`Someone who left could not be taken off the roster yet: ${describeError(error)}`));
  }

  private async left(discordId: string): Promise<void> {
    for (const m of this.members.careers(discordId)) await this.endOutside(m, 'Left the Discord server');
  }

  private async endOutside(m: Member, reason: string): Promise<void> {
    await this.members.end(m, reason);
    await this.audit.record(this.log('Left the roster', OUTSIDE, m, this.label(m.department, m.rank), '', reason, 'warn'));
    await this.members.history(m, m.department, 'Left the roster', this.label(m.department, m.rank), '', OUTSIDE, reason);
    this.onEnded(m.discordId, m.department);
  }

  private async reconcile(member: GuildMember, live: boolean): Promise<void> {
    const { guild } = member;
    const id = member.id;
    const extra: RoleKey[] = [];
    const drop: RoleKey[] = [];
    const restored: Member[] = [];
    let note = 'Matches their department';
    for (const d of this.departments.active) {
      const roles = this.registry.roleKeys(member.roles.cache.keys());
      const rank = this.departments.rankOf(roles, d);
      let m = this.members.find(id, d);
      if (!rank && (!m || !this.roleReady(guild, m.rank))) {
        if (POLICE_DEPARTMENTS.includes(d) && this.departments.isMember(roles, d)) extra.push('police');
        continue;
      }
      if (m && !rank) {
        if (this.registry.isNewSince(`role.${m.rank}`, m.updatedAt)) {
          extra.push(...this.granted(m));
          note = 'Their rank role was made again';
          restored.push(m);
          continue;
        }
        const membership = this.membership(m, null).filter((key) => roles.includes(key));
        drop.push(...membership, ...this.departments.divisionRoles(d).filter((key) => roles.includes(key)));
        await this.endOutside(m, 'Their rank role was removed in Discord');
        continue;
      }
      const division = this.departments.divisionOf(roles, d, m?.division ?? null);
      if (!m) {
        m = await this.members.create({ discordId: id, name: displayName(member), department: d, rank: rank!.key, division, joinedAt: live ? Date.now() : null });
        await this.audit.record(this.log('Added to the roster', OUTSIDE, m, '', this.label(d, rank!, division), 'They got a rank role outside the bot', 'warn'));
        await this.members.history(m, d, 'Added to the roster', '', `${rank!.name}, ${m.callsign}, badge ${m.badge}`, OUTSIDE, 'They got a rank role outside the bot');
      } else if (m.rank !== rank!.key || m.division !== division) {
        const before = this.label(d, m.rank, m.division);
        const up = rank!.level < this.departments.rank(d, m.rank)!.level;
        drop.push(...this.granted(m));
        await this.members.change(m, { rank: rank!.key, division, ...(up ? { promotedAt: live ? Date.now() : null } : {}) });
        const after = this.label(d, rank!, division);
        await this.audit.record(this.log('Rank changed in Discord', OUTSIDE, m, before, after, 'Their roles were changed outside the bot', 'warn'));
        await this.members.history(m, d, 'Changed in Discord', before, after, OUTSIDE, 'Their roles were changed outside the bot');
      }
      await this.members.setName(m, displayName(member));
      extra.push(...this.granted(m));
      drop.push(...this.departments.rankRoles(d).filter((key) => key !== m!.rank && roles.includes(key)));
    }
    const wanted = [...new Set([...extra, ...this.keep(id, null)])].filter((key) => this.roleReady(guild, key));
    if (extra.length || drop.length) await this.setRoles(member, wanted, drop.filter((key) => !wanted.includes(key)), note);
    for (const m of restored) await this.members.change(m, {});
  }

  async reconcileAll(guild: Guild): Promise<void> {
    this.watching = true;
    const inGuild = [...guild.members.cache.values()].filter((member) => !member.user.bot && this.differs(member));
    for (const member of inGuild) {
      await this.queue
        .run(member.id, async () => this.reconcile(await this.staff.member(guild, member.id), false))
        .catch((error) => log.warn(`${member.user.username} could not be put on the roster yet: ${describeError(error)}`));
    }
    const away = [...new Set(this.members.all().map((m) => m.discordId))].filter((id) => !guild.members.cache.has(id));
    for (const id of away) {
      try {
        await guild.members.fetch({ user: id, force: true });
      } catch (error) {
        if (error instanceof DiscordAPIError && GONE.has(error.code)) await this.queue.run(id, () => this.left(id)).catch(() => undefined);
      }
    }
  }
}

export const displayName = (member: GuildMember): string => stripColors(cleanText(member.displayName, 100)) || member.user.username;
