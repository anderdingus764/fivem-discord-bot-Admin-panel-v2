import { ActionRowBuilder, ButtonBuilder, ButtonStyle, type ButtonInteraction, type ChatInputCommandInteraction } from 'discord.js';
import type { Audit } from '../audit/audit';
import type { CareerService } from '../community/careers';
import type { Departments } from '../community/departments';
import type { HistoryLine, MemberService } from '../community/members';
import type { ShiftService } from '../community/shifts';
import type { Config } from '../config/config';
import { rankAtLeast, UserError, type StaffRank } from '../core/types';
import { discordTime, md, RateLimiter } from '../core/util';
import type { Database } from '../database/db';
import { Denied, type Actor, type Ctx, type Router } from '../discord/router';
import { embed } from '../setup/panels';
import { CHANNELS, POLICE_DEPARTMENTS } from '../setup/plan';
import type { Registry } from '../setup/registry';
import { DESIGNS, isRoster, PALETTES, rosterDepartment, SEALS, type DesignKey, type RosterKey } from './catalog';
import { FILE_KINDS, FILE_LABEL, type FileKind } from './files/make';
import { sampleRoster } from './sample';
import { rosterChannel, type RosterService } from './service';
import { nameOf, type Look, type StyleService } from './styles';

type Command = Ctx<ChatInputCommandInteraction>;
type Button = Ctx<ButtonInteraction>;

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HISTORY_LINES = 20;

export class RosterCommands {
  private readonly refreshes = new RateLimiter(1, 60_000);
  private readonly previews = new RateLimiter(2, 60_000);

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly registry: Registry,
    private readonly departments: Departments,
    private readonly members: MemberService,
    private readonly careers: CareerService,
    private readonly shifts: ShiftService,
    private readonly styles: StyleService,
    private readonly rosters: RosterService,
    private readonly audit: Audit,
  ) {}

  register(router: Router): void {
    router.command('roster', (ctx) => this.command(ctx));
    router.component('roster:xlsx', (ctx, key) => this.download(ctx, key, ['xlsx']));
    router.component('roster:pdf', (ctx, key) => this.download(ctx, key, ['pdf']));
    router.component('roster:refresh', (ctx, key) => this.refresh(ctx, key));
    router.component('roster:history', (ctx, key) => this.history(ctx, key));
    router.component('roster:others', (ctx, key) => this.restyle(ctx, key));
    router.component('roster:pick', (ctx, argument) => this.pick(ctx, argument));
  }

  private command(ctx: Command): Promise<void> {
    const { options } = ctx.interaction;
    const chosen = (): string | null => options.getString('roster');
    switch (options.getSubcommand()) {
      case 'view':
        return this.view(ctx, chosen());
      case 'download':
        return this.download(ctx, chosen(), FILE_KINDS.filter((k) => k === (options.getString('file') ?? k)));
      case 'refresh':
        return this.refresh(ctx, chosen());
      case 'history':
        return this.history(ctx, chosen());
      case 'restyle':
        return this.restyle(ctx, chosen());
      case 'settings':
        return this.settings(ctx);
      case 'sample':
        return this.sample(ctx, chosen());
      default:
        return this.careers.note(ctx);
    }
  }

  private canView(actor: Actor, key: RosterKey): boolean {
    const allowed = CHANNELS.get(rosterChannel(key))!.access.view;
    return actor.rank === 'owner' || (allowed !== 'everyone' && allowed.some((role) => actor.roles.includes(role)));
  }

  private canCommand(actor: Actor, key: RosterKey): boolean {
    const d = rosterDepartment(key);
    if (key === 'staff') return rankAtLeast(actor.rank, 'admin');
    return d ? this.departments.isCommand(actor, d) : this.departments.commanded(actor).some((x) => POLICE_DEPARTMENTS.includes(x));
  }

  private find(actor: Actor, chosen: string | null): RosterKey {
    if (chosen !== null) {
      if (!isRoster(chosen) || !this.styles.has(chosen)) throw new UserError('That roster is not used on this server.');
      return chosen;
    }
    const mine = this.styles.rosters.filter((key) => {
      const d = rosterDepartment(key);
      return d ? this.departments.isMember(actor.roles, d) : key === 'staff' && actor.rank !== null;
    });
    if (mine.length === 1) return mine[0]!;
    throw new UserError(mine.length ? 'You are on more than one roster. Choose which one you mean.' : 'You are not on a roster. Choose which one you mean.');
  }

  private need(actor: Actor, key: RosterKey, what: 'view' | 'command'): void {
    const name = this.rosters.names[key];
    if (what === 'view' && !this.canView(actor, key)) throw new Denied(`Only ${name} members can see this roster.`);
    if (what === 'command' && !this.canCommand(actor, key)) throw new Denied(key === 'staff' ? 'Only Admins and above can do this.' : `Only ${name} Command can do this.`);
  }

  private rank(actor: Actor, rank: StaffRank): void {
    if (!rankAtLeast(actor.rank, rank)) throw new Denied(rank === 'owner' ? 'Only an Owner can do this.' : `Only ${this.config.roles[rank].name} and above can do this.`);
  }

  private log(ctx: Ctx, action: string, key: RosterKey, after = '', before = ''): Promise<void> {
    return this.audit.require({ actorId: ctx.actor.id, actorName: ctx.actor.name, action, targetName: `${this.rosters.names[key]} roster`, before, after, channel: 'roster_log' });
  }

  private place(key: RosterKey): string {
    const url = this.rosters.url(key);
    return url ? `\n[Open the roster message](${url})` : '';
  }

  private async view(ctx: Command, chosen: string | null): Promise<void> {
    await ctx.defer();
    const key = this.find(ctx.actor, chosen);
    this.need(ctx.actor, key, 'view');
    const built = await this.rosters.copy(key, ctx.actor.member.guild, ['png']);
    await this.log(ctx, 'Roster viewed', key);
    const main = embed(this.config, `${this.rosters.names[key]} roster`, `${this.rosters.counts(built.roster)}${this.place(key)}${built.files.has('png') ? '' : this.rosters.missing(built)}`);
    await ctx.interaction.editReply({ embeds: [this.rosters.picture(main, built)], files: this.rosters.attachments(built, ['png']) });
  }

  private async download(ctx: Ctx, chosen: string | null, kinds: readonly FileKind[]): Promise<void> {
    await ctx.defer();
    const key = this.find(ctx.actor, chosen);
    this.need(ctx.actor, key, 'view');
    const built = await this.rosters.copy(key, ctx.actor.member.guild, kinds);
    const got = kinds.filter((k) => built.files.has(k));
    if (!got.length) throw new UserError(`The ${kinds.map((k) => FILE_LABEL[k]).join(' and ')} file could not be made right now. The reason is in the bot-errors channel. Please try another file type.`);
    await this.log(ctx, 'Roster downloaded', key, got.map((k) => FILE_LABEL[k]).join(', '));
    const lost = kinds.length > got.length ? this.rosters.missing(built) : '';
    await ctx.reply(`${this.rosters.names[key]} roster`, `Data from ${discordTime(built.at, 'f')}. Please keep it inside the team.${lost}`, { files: this.rosters.attachments(built, got) });
  }

  private async refresh(ctx: Ctx, chosen: string | null): Promise<void> {
    await ctx.defer();
    const key = this.find(ctx.actor, chosen);
    this.need(ctx.actor, key, 'command');
    if (!this.refreshes.allow(key)) throw new UserError('This roster was refreshed less than a minute ago.');
    await this.log(ctx, 'Roster refreshed', key);
    const built = await this.rosters.publish(key, ctx.actor.member.guild);
    await ctx.reply('Roster updated', `${this.rosters.counts(built.roster)}${this.place(key)}${this.rosters.missing(built)}`);
  }

  private async staffLines(): Promise<HistoryLine[]> {
    const rows = await this.db.query(
      `SELECT created_at, actor_name, action, target_name, reason, before_value, after_value FROM dev_discord_audit_log WHERE action IN ('Staff rank set', 'Staff rank removed') ORDER BY id DESC LIMIT ${HISTORY_LINES}`,
    );
    return rows.map((r) => ({ at: Number(r.created_at), area: 'staff', name: String(r.target_name), action: String(r.action), before: String(r.before_value), after: String(r.after_value), actor: String(r.actor_name), reason: String(r.reason) }));
  }

  private withoutPrivate(l: HistoryLine): HistoryLine {
    return { ...l, reason: '', ...(l.action.startsWith('Note') ? { before: '', after: '' } : {}) };
  }

  private async history(ctx: Ctx, chosen: string | null): Promise<void> {
    await ctx.defer();
    const key = this.find(ctx.actor, chosen);
    this.need(ctx.actor, key, 'command');
    const own: string[] = this.departments.commanded(ctx.actor);
    const areas = key === 'law' ? this.departments.active.filter((d) => POLICE_DEPARTMENTS.includes(d)) : [key];
    const lines = [...(await this.members.lines(areas, HISTORY_LINES)), ...(key === 'staff' ? await this.staffLines() : [])].sort((a, b) => b.at - a.at).slice(0, HISTORY_LINES).map((l) => (key === 'law' && !own.includes(l.area) ? this.withoutPrivate(l) : l));
    await this.log(ctx, 'Roster history viewed', key);
    const shown: string[] = [];
    for (const l of lines) {
      const change = l.before && l.after ? `, ${md(l.before, 60)} to ${md(l.after, 60)}` : l.after || l.before ? `, ${md(l.after || l.before, 80)}` : '';
      const line = `${discordTime(l.at, 'f')} **${md(l.name, 40)}**: ${l.action}${change}, by ${md(l.actor, 40)}${l.reason ? `. ${md(l.reason, 80)}` : ''}`;
      if (shown.join('\n').length + line.length > 3600) break;
      shown.push(line);
    }
    const thread = this.rosters.row(key)?.threadId;
    const older = thread ? `\n\nWeekly copies are in <#${thread}>.` : `\n\nThe first weekly copy is saved ${discordTime(this.rosters.nextCopy())}.`;
    await ctx.reply(`${this.rosters.names[key]} roster, last changes`, `${shown.join('\n') || 'Nothing has changed yet.'}${older}`);
  }

  private describe(look: Look): string {
    return `${nameOf(DESIGNS, look.design)} design, ${nameOf(PALETTES, look.palette)} colors, ${nameOf(SEALS, look.seal)} emblem`;
  }

  private async restyle(ctx: Ctx, chosen: string | null): Promise<void> {
    await ctx.defer();
    this.rank(ctx.actor, 'owner');
    const key = this.find(ctx.actor, chosen);
    if (!this.previews.allow(ctx.actor.id)) throw new UserError('Please look at these first. More previews are possible in a minute.');
    const name = this.rosters.names[key];
    const looks = this.styles.options(key);
    if (!looks.length) throw new UserError('Every other design is already used by another roster.');
    await ctx.reply(`New look for the ${name} roster`, 'Three previews are being drawn. This takes a moment.');
    const { roster } = await this.rosters.copy(key, ctx.actor.member.guild, []);
    const embeds = [];
    const files = [];
    const buttons: ButtonBuilder[] = [];
    for (const [i, look] of looks.entries()) {
      const built = await this.rosters.build(roster, look, ['png']);
      const [file] = this.rosters.attachments(built, ['png']);
      if (!file) continue;
      file.setName(`option-${i + 1}.png`);
      files.push(file);
      embeds.push(embed(this.config, `Option ${i + 1}`, this.describe(look)).setImage(`attachment://option-${i + 1}.png`));
      buttons.push(new ButtonBuilder().setCustomId(`dd:roster:pick:${[key, look.design, look.palette, look.seal].join('.')}`).setLabel(`Use option ${i + 1}`).setStyle(ButtonStyle.Success));
    }
    if (!files.length) throw new UserError('No preview could be drawn. The reason is in the bot-errors channel.');
    buttons.push(new ButtonBuilder().setCustomId(`dd:roster:others:${key}`).setLabel('Show others').setStyle(ButtonStyle.Secondary));
    await ctx.interaction.editReply({ embeds, files, components: [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] });
  }

  private async pick(ctx: Button, argument: string): Promise<void> {
    await ctx.interaction.deferUpdate();
    this.rank(ctx.actor, 'owner');
    const [roster = '', design = '', palette = '', seal = ''] = argument.split('.');
    const key = this.find(ctx.actor, roster);
    const look: Look = { design: design as DesignKey, palette, seal };
    const before = this.describe(this.styles.get(key));
    await this.styles.choose(key, look);
    await this.log(ctx, 'Roster restyled', key, this.describe(look), before);
    this.rosters.changed(key);
    await ctx.reply('New look saved', `The ${this.rosters.names[key]} roster now uses the ${this.describe(look)}. The files are being made.`);
    const built = await this.rosters.publish(key, ctx.actor.member.guild);
    await ctx.reply('New look saved', `The ${this.rosters.names[key]} roster now uses the ${this.describe(look)}.${this.place(key)}${this.rosters.missing(built)}`);
  }

  private async sample(ctx: Command, chosen: string | null): Promise<void> {
    await ctx.defer();
    this.rank(ctx.actor, 'senior_admin');
    const key = this.find(ctx.actor, chosen);
    if (!this.previews.allow(ctx.actor.id)) throw new UserError('Another sample is possible in a minute.');
    const { guild } = ctx.actor.member;
    const channel = this.rosters.channel(guild, 'management_rosters');
    const name = this.rosters.names[key];
    const built = await this.rosters.build(sampleRoster(this.config, this.departments, this.styles, key, guild.name), this.styles.get(key));
    const files = this.rosters.attachments(built);
    if (!files.length) throw new UserError('The sample could not be made. The reason is in the bot-errors channel.');
    await this.log(ctx, 'Sample roster made', key, this.describe(this.styles.get(key)));
    const text = `**SAMPLE.** Every person here is fictional, and nothing of this is saved.\n${this.describe(this.styles.get(key))}${this.rosters.missing(built)}`;
    const message = await channel.send({ embeds: [this.rosters.picture(embed(this.config, `Sample of the ${name} roster`, text), built)], files });
    await ctx.reply('Sample made', `It is in <#${channel.id}>. [Open it](${message.url})`);
  }

  private async settings(ctx: Command): Promise<void> {
    await ctx.defer();
    this.rank(ctx.actor, 'senior_admin');
    const { dailyRefreshHour, weeklyCopyDay, paper, inactiveDays } = this.config.community.rosters;
    const fields = this.styles.rosters.map((key) => {
      const d = rosterDepartment(key);
      const row = this.rosters.row(key);
      const channel = this.registry.channelId(rosterChannel(key));
      const lines = [
        this.describe(this.styles.get(key)),
        ...(d
          ? [
              `Callsigns like ${this.styles.callsigns(d).make(0)}, badges ${this.styles.badges(d).from} to ${this.styles.badges(d).to}`,
              this.shifts.counts(d) === 'game' ? 'Hours count while the job is active in the game' : 'Hours count with the shift buttons',
            ]
          : []),
        `${row ? `Updated ${discordTime(row.updatedAt)}` : 'Not posted yet'}${channel ? ` in <#${channel}>` : ''}${row?.threadId ? `, copies in <#${row.threadId}>` : ''}`,
      ];
      return { name: this.rosters.names[key], value: lines.join('\n').slice(0, 1024) };
    });
    const problems = [...this.rosters.problems].slice(0, 10).map(([what, why]) => `${md(what, 120)}: ${why.slice(0, 200)}`);
    const main = embed(
      this.config,
      'Roster settings',
      `Changes are collected for half a minute, then the message is updated. A full refresh runs every day at ${String(dailyRefreshHour).padStart(2, '0')}:00 server time, and a weekly copy is saved on ${DAYS[weeklyCopyDay]}. Next copy ${discordTime(this.rosters.nextCopy())}.\nPaper: ${paper === 'a4' ? 'A4' : 'Letter'}. Someone counts as inactive after ${inactiveDays} days without a shift.\nChange this in config/community.js. /roster restyle changes a look.`,
    ).addFields(...fields, { name: 'Problems', value: (problems.join('\n') || 'None').slice(0, 1024) });
    await ctx.interaction.editReply({ embeds: [main] });
  }
}
