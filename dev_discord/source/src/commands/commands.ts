import { randomBytes } from 'node:crypto';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  SlashCommandBuilder,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { characterName } from '../adapters/game';
import type { Audit } from '../audit/audit';
import type { Departments } from '../community/departments';
import type { MemberService } from '../community/members';
import { NEWS_CHANNELS, type NewsService } from '../community/news';
import type { Config } from '../config/config';
import { onMain, stripColors, validSource } from '../core/fx';
import { isStaffRank, rankAtLeast, rankLevel, STAFF_RANKS, UserError, type StaffRank } from '../core/types';
import { cleanText, discordTime, formatDuration, maskIdentifier, md, RateLimiter } from '../core/util';
import { Denied, type Ctx, type Router } from '../discord/router';
import { textChannel } from '../discord/tell';
import type { DutyService, Hours } from '../permissions/duty';
import { rankName, type AccessSource, type PermissionEngine, type PlayerAccess } from '../permissions/engine';
import { aceGroups, highestRank } from '../permissions/ranks';
import type { StaffService } from '../permissions/staff';
import type { SetupEngine, SetupMode, SetupResult } from '../setup/engine';
import { embed } from '../setup/panels';
import { CHANNELS } from '../setup/plan';
import type { Registry } from '../setup/registry';
import type { StatusService } from '../status/status';
import type { TicketService } from '../tickets/tickets';
import { COMMAND_HELP } from './guide';

type Command = Ctx<ChatInputCommandInteraction>;

const RANK_CHOICES = [...STAFF_RANKS].reverse().map((r) => ({ name: rankName(r), value: r }));
const reason = (o: any) => o.setName('reason').setDescription('Why? This is saved in the log').setRequired(true).setMinLength(3).setMaxLength(300);
const person = (text: string) => (o: any) => o.setName('user').setDescription(text).setRequired(true);

export const COMMANDS = [
  new SlashCommandBuilder()
    .setName('staff')
    .setDescription('Manage staff ranks')
    .addSubcommand((s) => s.setName('add').setDescription('Give someone a staff rank').addUserOption(person('Who?')).addStringOption((o) => o.setName('rank').setDescription('Which rank?').setRequired(true).addChoices(...RANK_CHOICES)).addStringOption(reason))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove someone from staff').addUserOption(person('Who?')).addStringOption(reason))
    .addSubcommand((s) => s.setName('promote').setDescription('Move someone up one rank').addUserOption(person('Who?')).addStringOption(reason))
    .addSubcommand((s) => s.setName('demote').setDescription('Move someone down one rank').addUserOption(person('Who?')).addStringOption(reason))
    .addSubcommand((s) => s.setName('info').setDescription('Show rank, duty and hours').addUserOption(person('Who?')))
    .addSubcommand((s) => s.setName('list').setDescription('Show all staff')),
  new SlashCommandBuilder()
    .setName('permissions')
    .setDescription('Check or refresh in-game access')
    .addSubcommand((s) =>
      s
        .setName('check')
        .setDescription('Explain why access is allowed or denied')
        .addUserOption(person('Who?'))
        .addStringOption((o) => o.setName('permission').setDescription('For example dev_admin.players.kick').setMaxLength(128)),
    )
    .addSubcommand((s) => s.setName('sync').setDescription('Refresh access now').addUserOption((o) => o.setName('user').setDescription('Leave empty for everyone'))),
  new SlashCommandBuilder()
    .setName('duty')
    .setDescription('Staff duty')
    .addSubcommand((s) => s.setName('on').setDescription('Go on duty'))
    .addSubcommand((s) => s.setName('off').setDescription('Go off duty'))
    .addSubcommand((s) => s.setName('hours').setDescription('Show duty hours').addUserOption((o) => o.setName('user').setDescription('Leave empty for yourself'))),
  new SlashCommandBuilder()
    .setName('player')
    .setDescription('Look up a connected player')
    .addSubcommand((s) => s.setName('lookup').setDescription('Find by server ID or name').addStringOption((o) => o.setName('player').setDescription('Server ID or part of the name').setRequired(true).setMaxLength(64))),
  new SlashCommandBuilder()
    .setName('server')
    .setDescription('Game server')
    .addSubcommand((s) => s.setName('status').setDescription('Show the server status'))
    .addSubcommand((s) => s.setName('announce').setDescription('Announce in the game and in Discord').addStringOption((o) => o.setName('message').setDescription('What should everyone know?').setRequired(true).setMinLength(3).setMaxLength(400)))
    .addSubcommand((s) =>
      s
        .setName('post')
        .setDescription('Post news or a poll in a channel you may write in')
        .addStringOption((o) => o.setName('channel').setDescription('Where?').setRequired(true).addChoices(...Object.keys(NEWS_CHANNELS).map((key) => ({ name: CHANNELS.get(key)!.name, value: key }))))
        .addBooleanOption((o) => o.setName('ping').setDescription('Ping the people who asked for this news')),
    ),
  new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Manage this ticket')
    .addSubcommand((s) => s.setName('add').setDescription('Add someone to this ticket').addUserOption(person('Who?')))
    .addSubcommand((s) => s.setName('remove').setDescription('Remove someone from this ticket').addUserOption(person('Who?'))),
  new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Discord setup, Owner only')
    .addSubcommand((s) => s.setName('preview').setDescription('Show what setup would create'))
    .addSubcommand((s) => s.setName('run').setDescription('Create anything that was never created'))
    .addSubcommand((s) => s.setName('repair').setDescription('Recreate things that were deleted'))
    .addSubcommand((s) => s.setName('restyle').setDescription('Give older channels and roles the current look'))
    .addSubcommand((s) => s.setName('status').setDescription('Show the setup status')),
  new SlashCommandBuilder().setName('help').setDescription('Show the commands you can use'),
].map((c) => c.toJSON());

const SOURCE_TEXT: Record<AccessSource, string> = {
  live: 'confirmed by Discord now',
  cached: 'saved roles, because Discord is not reachable',
  expired: 'no confirmed roles, because Discord is not reachable',
  not_member: 'not a member of this Discord server',
  unlinked: 'no Discord account linked to FiveM',
};

const worked = (h: Hours): string => `${formatDuration(h.total)}${h.idle >= 60_000 ? ` (${formatDuration(h.idle)} idle)` : ''}`;

export function grouped(items: readonly string[]): string {
  const groups = new Map<string, string[]>();
  for (const item of items) {
    const at = item.indexOf(': ');
    const kind = item.slice(0, at);
    groups.set(kind, [...(groups.get(kind) ?? []), item.slice(at + 2)]);
  }
  const plural: Record<string, string> = { Role: 'Roles', Category: 'Categories', Channel: 'Channels', Panel: 'Messages' };
  return [...groups].map(([kind, names]) => `${plural[kind] ?? kind} (${names.length})\n${names.join(', ')}`).join('\n\n');
}

interface Pending {
  actorId: string;
  targetId: string;
  rank: StaffRank;
  reason: string;
  expires: number;
}

export class CommandService {
  private readonly pending = new Map<string, Pending>();
  private readonly announcements = new RateLimiter(2, 60_000);

  constructor(
    private readonly config: Config,
    private readonly registry: Registry,
    private readonly permissions: PermissionEngine,
    private readonly staff: StaffService,
    private readonly duty: DutyService,
    private readonly setup: SetupEngine,
    private readonly status: StatusService,
    private readonly tickets: TicketService,
    private readonly audit: Audit,
    private readonly news: NewsService,
    private readonly departments: Departments,
    private readonly members: MemberService,
    private readonly runSetup: (mode: SetupMode) => Promise<SetupResult>,
  ) {}

  register(router: Router): void {
    router.command('staff', (ctx) => this.staffCommand(ctx));
    router.command('permissions', (ctx) => (ctx.interaction.options.getSubcommand() === 'check' ? this.check(ctx) : this.sync(ctx)));
    router.command('duty', (ctx) => this.dutyCommand(ctx));
    router.command('player', (ctx) => this.lookup(ctx));
    router.command('server', (ctx) => {
      const action = ctx.interaction.options.getSubcommand();
      if (action === 'post') return this.news.open(ctx);
      return action === 'status' ? this.serverStatus(ctx) : this.announce(ctx);
    });
    router.command('ticket', (ctx) => this.tickets.changeMember(ctx, ctx.interaction.options.getSubcommand() === 'add'));
    router.command('setup', (ctx) => this.setupCommand(ctx));
    router.command('help', (ctx) => this.help(ctx));
    router.component('staff:confirm', (ctx, token) => this.confirm(ctx, token));
    router.component('staff:cancel', async (ctx: Ctx<ButtonInteraction>, token) => {
      if (this.pending.get(token)?.actorId === ctx.actor.id) this.pending.delete(token);
      await ctx.interaction.update({ embeds: [embed(this.config, 'Cancelled', 'Nothing was changed.')], components: [] });
    });
  }

  private async staffCommand(ctx: Command): Promise<void> {
    const action = ctx.interaction.options.getSubcommand();
    ctx.need(action === 'info' || action === 'list' ? 'staffView' : 'staffManage');
    await ctx.defer();
    if (action === 'list') return this.staffList(ctx);
    const user = ctx.interaction.options.getUser('user', true);
    if (action === 'info') return this.staffInfo(ctx, user.id);

    const why = cleanText(ctx.interaction.options.getString('reason', true), 300);
    if (why.length < 3) throw new UserError('Please write a reason.');
    const guild = ctx.actor.member.guild;
    let next: StaffRank | null = null;
    if (action === 'add') {
      const rank = ctx.interaction.options.getString('rank', true);
      if (!isStaffRank(rank)) throw new UserError('That rank does not exist.');
      next = rank;
    } else if (action === 'promote' || action === 'demote') {
      const level = rankLevel(this.staff.rankOf(await this.staff.member(guild, user.id)));
      if (!level) throw new UserError('That person is not staff. Use /staff add.');
      if (action === 'promote') {
        if (level === STAFF_RANKS.length) throw new UserError('They already have the highest rank.');
        next = STAFF_RANKS[level]!;
      } else {
        if (level === 1) throw new UserError('Helper is the lowest rank. Use /staff remove.');
        next = STAFF_RANKS[level - 2]!;
      }
    }
    const { current } = await this.staff.preview(ctx.actor, user.id, next);
    if (next && rankLevel(next) > rankLevel(current) && rankLevel(next) >= rankLevel('admin')) {
      const token = randomBytes(9).toString('base64url');
      const now = Date.now();
      for (const [key, p] of this.pending) if (p.expires < now) this.pending.delete(key);
      this.pending.set(token, { actorId: ctx.actor.id, targetId: user.id, rank: next, reason: why, expires: now + 120_000 });
      await ctx.reply('Please confirm', `Give <@${user.id}> the rank **${rankName(next)}**?\nThey have ${rankName(current)} now. The owner will be alerted.`, {
        color: 0xffb224,
        components: [
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder().setCustomId(`dd:staff:confirm:${token}`).setLabel(`Give ${rankName(next)}`).setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId(`dd:staff:cancel:${token}`).setLabel('Cancel').setStyle(ButtonStyle.Secondary),
          ),
        ],
      });
      return;
    }
    const done = await this.staff.setRank(ctx.actor.id, guild, user.id, next, why);
    await ctx.reply('Rank changed', `<@${user.id}>: ${rankName(done.before)} to **${rankName(next)}**.`);
  }

  private async confirm(ctx: Ctx<ButtonInteraction>, token: string): Promise<void> {
    ctx.need('staffManage');
    const p = this.pending.get(token);
    if (!p || p.expires < Date.now()) throw new UserError('This confirmation has expired. Run the command again.');
    if (p.actorId !== ctx.actor.id) throw new Denied('Only the person who started this can confirm it.');
    this.pending.delete(token);
    await ctx.interaction.deferUpdate();
    const done = await this.staff.setRank(ctx.actor.id, ctx.actor.member.guild, p.targetId, p.rank, p.reason);
    await ctx.interaction.editReply({ embeds: [embed(this.config, 'Rank changed', `<@${p.targetId}>: ${rankName(done.before)} to **${rankName(p.rank)}**.`)], components: [] });
  }

  private async staffList(ctx: Command): Promise<void> {
    const guild = ctx.actor.member.guild;
    const parts: string[] = [];
    const listed = new Set<string>();
    for (const rank of [...STAFF_RANKS].reverse()) {
      const role = guild.roles.cache.get(this.registry.roleId(rank) ?? '');
      const people = [...(role?.members.values() ?? [])].filter((m) => !listed.has(m.id));
      people.forEach((m) => listed.add(m.id));
      if (people.length) parts.push(`**${rankName(rank)}**\n${people.map((m) => `<@${m.id}>${this.duty.isOnDuty(m.id) ? ' (on duty)' : ''}`).join('\n')}`);
    }
    await ctx.reply('Staff', parts.join('\n\n') || 'Nobody has a staff rank yet.');
  }

  private async staffInfo(ctx: Command, id: string): Promise<void> {
    const member = await this.staff.member(ctx.actor.member.guild, id);
    const hours = await this.duty.hours(id);
    const since = this.duty.startedAt(id);
    const online = this.permissions.byDiscord(id);
    await ctx.reply(
      cleanText(member.user.username, 100),
      [
        `**Rank:** ${rankName(this.staff.rankOf(member))}`,
        `**In-game:** ${online.length ? online.map((p) => `ID ${p.src}`).join(', ') : 'not connected'}`,
        `**Duty:** ${since ? `on duty since ${discordTime(since)}${this.duty.view(id).idle ? ' (idle now)' : ''}` : 'off duty'}`,
        `**Last 7 days:** ${worked(hours.week)}`,
        `**Last 30 days:** ${worked(hours.month)}`,
        `**Total:** ${worked(hours.total)}`,
      ].join('\n'),
    );
  }

  private async check(ctx: Command): Promise<void> {
    ctx.need('permissionsCheck');
    await ctx.defer();
    const registered = this.permissions.registered;
    const user = ctx.interaction.options.getUser('user', true);
    const raw = ctx.interaction.options.getString('permission')?.trim() || null;
    if (raw && !/^[\w.-]{1,128}$/.test(raw)) throw new UserError('A permission looks like dev_admin.players.kick.');
    const resolved = await this.permissions.resolve(user.id);
    const groups = aceGroups(resolved.roles);
    const online = this.permissions.byDiscord(user.id);
    const lines = [
      `**Discord roles that count:** ${resolved.roles.map((r) => this.config.roles[r].name).join(', ') || 'none'}`,
      `**Source:** ${SOURCE_TEXT[resolved.source]}`,
      `**In-game groups:** ${groups.join(', ') || 'none'}`,
      `**Connected:** ${online.length ? online.map((p) => `ID ${p.src}`).join(', ') : 'no player with this linked Discord is connected'}`,
    ];
    if (raw) {
      const facts = await onMain(() => ({
        group: groups.find((g) => IsPrincipalAceAllowed(g, raw)) ?? null,
        standard: registered.allows(highestRank(resolved.roles), raw),
        players: online.map((p) => ({ src: p.src, allowed: this.permissions.hasPermission(p.src, raw) })),
        everyone: Boolean(IsPrincipalAceAllowed('builtin.everyone', raw)),
      }));
      const allowed = facts.players.length ? facts.players.some((p) => p.allowed) : facts.group !== null || facts.standard || facts.everyone;
      let why: string;
      if (facts.everyone) why = 'A config line allows this for everyone.';
      else if (facts.standard) why = `It is included from ${rankName(registered.defaultRank(raw))} up. A line in permissions.cfg can change that.`;
      else if (facts.group) why = `${facts.group} includes it in permissions.cfg.`;
      else if (allowed) why = 'Their Discord role does not give this. Another line in the server config does, so it does not depend on Discord.';
      else if (!resolved.roles.length) why = `They have no role that counts: ${SOURCE_TEXT[resolved.source]}.`;
      else if (!groups.length) why = 'None of their roles gives in-game access.';
      else why = `No line in permissions.cfg allows it for ${groups.join(' or ')}.`;
      lines.push('', `**${raw}:** ${allowed ? 'ALLOWED' : 'DENIED'}`, why);
    }
    await ctx.reply(`Access check: ${cleanText(user.username, 80)}`, lines.join('\n'));
  }

  private async sync(ctx: Command): Promise<void> {
    ctx.need('permissionsSync');
    await ctx.defer();
    const user = ctx.interaction.options.getUser('user');
    if (user) {
      const online = this.permissions.byDiscord(user.id);
      if (!online.length) throw new UserError('No connected player has that linked Discord.');
      await this.staff.member(ctx.actor.member.guild, user.id).catch(() => undefined);
      const result = await Promise.all(online.map((p) => this.permissions.sync(p.src)));
      await ctx.reply('Refreshed', `<@${user.id}>: ${rankName(result[0]?.rank ?? null)}.`);
    } else {
      const count = await this.permissions.syncAll();
      await ctx.reply('Refreshed', `Checked ${count} connected ${count === 1 ? 'player' : 'players'}.`);
    }
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Access refreshed', targetId: user?.id, targetName: user?.username ?? 'Everyone', channel: 'permission_log' });
  }

  private async dutyCommand(ctx: Command): Promise<void> {
    if (!ctx.actor.rank) throw new Denied('Only staff can use duty.');
    await ctx.defer();
    const action = ctx.interaction.options.getSubcommand();
    if (action === 'on') {
      await this.duty.start(ctx.actor.id, ctx.actor.name);
      await ctx.reply('On duty', 'Your hours are being counted. New reports will alert you in-game.');
    } else if (action === 'off') {
      const length = await this.duty.pause(ctx.actor.id, ctx.actor.name);
      const stays = this.config.duty.automatic ? '\nYou stay off duty until you use /duty on or rejoin the game.' : '';
      await ctx.reply('Off duty', `This session lasted ${formatDuration(length)}.${stays}`);
    } else {
      const user = ctx.interaction.options.getUser('user') ?? ctx.interaction.user;
      const hours = await this.duty.hours(user.id);
      await ctx.reply(`Duty hours: ${cleanText(user.username, 80)}`, `**Last 7 days:** ${worked(hours.week)}\n**Last 30 days:** ${worked(hours.month)}\n**Total:** ${worked(hours.total)}`);
    }
  }

  private async lookup(ctx: Command): Promise<void> {
    ctx.need('playerLookup');
    await ctx.defer();
    const query = cleanText(ctx.interaction.options.getString('player', true), 64);
    const online = this.permissions.online();
    const id = validSource(query);
    let found: PlayerAccess[] = id !== null ? online.filter((p) => p.src === id) : [];
    if (!found.length && query) found = online.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));
    if (!found.length) throw new UserError('No connected player matches that.');
    if (found.length > 1) {
      await ctx.reply(`${found.length} matches`, found.slice(0, 20).map((p) => `**${p.src}** ${md(p.name, 64)}`).join('\n'));
      return;
    }
    const p = found[0]!;
    const live = await onMain(() => ({ exists: DoesPlayerExist(String(p.src)), ping: GetPlayerPing(String(p.src)), name: stripColors(String(GetPlayerName(String(p.src)) || '')) }));
    if (!live.exists) throw new UserError('That player just left.');
    const character = await characterName(p.src);
    const lines = [
      `**Server ID:** ${p.src}`,
      `**Character:** ${character ? md(character, 80) : 'none selected'}`,
      `**Ping:** ${live.ping} ms`,
      `**Staff rank:** ${rankName(p.rank)}`,
      `**Duty:** ${this.duty.isOnDuty(p.discordId) ? 'on duty' : 'off duty'}`,
      `**Discord:** ${p.discordId ? `<@${p.discordId}>` : 'not linked'}`,
    ];
    if (ctx.can('identifiersView')) lines.push(`**License:** \`${maskIdentifier(p.license)}\``);
    await ctx.reply(md(live.name || p.name, 64), lines.join('\n'));
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Player lookup', targetId: p.discordId ?? `player:${p.src}`, targetName: p.name });
  }

  private async serverStatus(ctx: Command): Promise<void> {
    await ctx.defer();
    const s = await this.status.snapshot();
    await ctx.reply('Server status', `**Players:** ${s.players} / ${s.max}\n**Staff on duty:** ${this.duty.count()}\n**Uptime:** ${formatDuration(s.uptimeMs)}`);
  }

  private async announce(ctx: Command): Promise<void> {
    ctx.need('serverAnnounce');
    await ctx.defer();
    const message = cleanText(ctx.interaction.options.getString('message', true), 400);
    if (message.length < 3) throw new UserError('Please write a longer message.');
    if (!this.announcements.allow('all')) throw new UserError('Two announcements were just sent. Wait a minute.');
    await this.audit.require({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Announcement', reason: message });
    await onMain(() => emitNet('dev_discord:notify', -1, { title: this.config.branding.serverName, message, type: 'inform', announcement: true }));
    const { guild } = ctx.actor.member;
    const channel = textChannel(guild, this.registry, 'announcements');
    if (channel) await channel.send({ ...this.news.ping(guild, 'notify_announcements'), embeds: [embed(this.config, 'Announcement', md(message, 800))] });
    await ctx.reply('Announced', channel ? 'Sent to the game and to the announcements channel.' : 'Sent to the game. The announcements channel is missing, so nothing was posted in Discord.');
  }

  private async setupCommand(ctx: Command): Promise<void> {
    if (ctx.actor.rank !== 'owner') throw new Denied('Only Owners can use setup.');
    await ctx.defer();
    const action = ctx.interaction.options.getSubcommand();
    const list = (items: string[]): string => (items.length > 25 ? `${items.slice(0, 25).join('\n')}\nand ${items.length - 25} more` : items.join('\n'));
    if (action === 'preview' || action === 'status') {
      const p = await this.setup.preview(ctx.actor.member.guild);
      const lines = [`**In place:** ${p.existing}`];
      const files: AttachmentBuilder[] = [];
      if (p.create.length) {
        const all = grouped(p.create);
        const short = all.length <= 2600;
        lines.push(`\n**/setup run would create ${p.create.length}:**\n${short ? md(all, 3000) : 'The complete list is in the file below.'}`);
        if (!short) files.push(new AttachmentBuilder(Buffer.from(all.replace(/\n/g, '\r\n'), 'utf8'), { name: 'setup-preview.txt' }));
      }
      if (p.missing.length) lines.push(`\n**Deleted. /setup repair would recreate:**\n${list(p.missing)}`);
      if (p.problems.length) lines.push(`\n**Fix first:**\n${p.problems.join('\n')}`);
      const old = this.setup.oldNames(ctx.actor.member.guild);
      if (old) lines.push(`\n${old} channels still have the look of an older version. **/setup restyle** updates them and keeps everything you changed yourself.`);
      if (!p.create.length && !p.missing.length && !p.problems.length) lines.push('Everything is in place.');
      await ctx.reply(action === 'preview' ? 'Setup preview' : 'Setup status', lines.join('\n'), { files });
      return;
    }
    if (action === 'restyle') return this.restyle(ctx, list);
    await ctx.reply(action === 'run' ? 'Setup is running' : 'Repair is running', 'This can take a few minutes because Discord limits how fast channels are created.');
    const r = await this.runSetup(action as SetupMode);
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: `Setup ${action}`, after: `${r.created.length} created` });
    const lines = [`**Created:** ${r.created.length}`, `**Already in place:** ${r.existing}`];
    if (r.adopted.length) lines.push(`**Recovered from an interrupted run:** ${r.adopted.length}`);
    if (r.created.length) lines.push(`\n${list(r.created)}`);
    if (r.missing.length) lines.push(`\n**Deleted. Use /setup repair to recreate:**\n${list(r.missing)}`);
    if (r.hidden.length) lines.push(`\n**The bot cannot see these. Give it View Channel there:**\n${list(r.hidden)}`);
    await ctx.reply('Setup finished', lines.join('\n'));
  }

  private async restyle(ctx: Command, list: (items: string[]) => string): Promise<void> {
    await ctx.reply('Restyle is running', 'Names, topics, colors and places from an older version get the current look. Everything you changed yourself stays as it is.');
    const r = await this.setup.restyle(ctx.actor.member.guild);
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Setup restyle', after: `${r.changed.length} changed, ${r.kept.length} kept` });
    const lines = [`**Updated:** ${r.changed.length}`];
    if (r.changed.length) lines.push(list(r.changed));
    if (r.kept.length) lines.push(`\n**Kept, because someone changed it:**\n${list(r.kept)}`);
    if (r.refused.length) lines.push(`\n**Discord refused these. Check that the bot can see and manage them:**\n${list(r.refused)}`);
    await ctx.reply('Restyle finished', lines.join('\n'));
  }

  private async help(ctx: Command): Promise<void> {
    const allowed = (needs: (typeof COMMAND_HELP)[number]['needs']): boolean => {
      if (needs === null) return true;
      if (needs === 'member') return ctx.actor.rank === null && this.members.careers(ctx.actor.id).length > 0;
      if (needs === 'command') return this.departments.commanded(ctx.actor).length > 0;
      if (needs === 'senior') return rankAtLeast(ctx.actor.rank, 'senior_admin');
      if (needs === 'staff') return ctx.actor.rank !== null;
      if (needs === 'owner') return ctx.actor.rank === 'owner';
      return ctx.can(needs);
    };
    const visible = COMMAND_HELP.filter((c) => allowed(c.needs)).map((c) => `**${c.command}**\n${c.text}`);
    visible.push('**In-game**\n/report to contact staff, /myreports to follow your reports' + (ctx.can('reportsHandle') ? ', /reports to handle them' : ''));
    await ctx.reply('Commands you can use', visible.join('\n\n'));
  }
}
