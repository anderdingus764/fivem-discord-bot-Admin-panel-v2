import { createHash, randomBytes } from 'node:crypto';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  DiscordAPIError,
  PermissionFlagsBits as P,
  RESTJSONErrorCodes as Codes,
  ThreadAutoArchiveDuration,
  type EmbedBuilder,
  type Guild,
  type MessageCreateOptions,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import type { LogSink } from '../audit/logsink';
import { ROSTER_NAMES } from '../commands/community';
import type { Departments } from '../community/departments';
import type { Area } from '../community/leave';
import type { Author, MemberService } from '../community/members';
import type { Config } from '../config/config';
import { describeError, log } from '../core/log';
import { UserError, type ChannelKey, type DepartmentKey, type StaffRank } from '../core/types';
import { KeyedQueue, RateLimiter, type Timers } from '../core/util';
import type { Database } from '../database/db';
import type { Bot } from '../discord/bot';
import { textChannel } from '../discord/tell';
import { rankName } from '../permissions/engine';
import { highestRank } from '../permissions/ranks';
import { embed } from '../setup/panels';
import { POLICE_DEPARTMENTS } from '../setup/plan';
import type { Registry } from '../setup/registry';
import type { SelfCheck } from '../status/selfcheck';
import { rosterDepartment, type RosterKey } from './catalog';
import type { RosterReader } from './data';
import { welcomeCard } from './draw/card';
import { Pacer } from './draw/canvas';
import { forgetFonts } from './draw/type';
import { FILE_KINDS, FILE_LABEL, fileName, makeFile, type FileKind } from './files/make';
import { isoWeek, showDate, showHours, strength, type Roster } from './model';
import { lastDaily, lastWeekly, nextWeekly } from './schedule';
import type { Look, StyleService } from './styles';
import { weeklySummary } from './summary';

interface Row {
  channelId: string;
  messageId: string;
  threadId: string | null;
  hash: string;
  updatedAt: number;
}

export interface Built {
  roster: Roster;
  at: number;
  files: Map<FileKind, Buffer>;
  failed: FileKind[];
}

type Letter = Pick<MessageCreateOptions, 'components' | 'files'> & { embeds: EmbedBuilder[] };

const GROUP_MS = 30_000;
const REUSE_MS = 300_000;
const SLICE_MS = 8;
const WEEK_MS = 7 * 86_400_000;
const THREAD_EXISTS = 160004;
const OUTSIDE: Author = { id: 'system', name: 'Changed in Discord' };

const isCode = (error: unknown, ...codes: number[]): boolean => error instanceof DiscordAPIError && codes.includes(Number(error.code));
const reasonOf = (error: unknown): string => (error instanceof UserError ? error.message : describeError(error));
const listed = (words: readonly string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`);
const word = (kind: FileKind): string => (kind === 'png' ? 'picture' : `${FILE_LABEL[kind]} file`);
const once = (): { nonce: string; enforceNonce: true } => ({ nonce: randomBytes(10).toString('hex'), enforceNonce: true });
export const rosterChannel = (key: RosterKey): ChannelKey => (key === 'staff' ? 'staff_rosters' : key === 'law' ? 'police_roster' : `${key}_roster`);

export class RosterService {
  readonly names: Record<RosterKey, string>;
  readonly problems = new Map<string, string>();
  private readonly rows = new Map<RosterKey, Row>();
  private readonly due = new Map<RosterKey, number>();
  private readonly tries = new Map<RosterKey, number>();
  private readonly changedAt = new Map<RosterKey, number>();
  private readonly made = new Map<RosterKey, Built>();
  private readonly copied = new Map<string, string>();
  private readonly later = new Map<string, number>();
  private readonly staff = new Map<string, { rank: StaffRank | null; name: string }>();
  private readonly queue = new KeyedQueue();
  private readonly alerts = new RateLimiter(1, 6 * 3_600_000);
  private jobs = 0;
  private loaded = false;
  private started = false;
  private working = false;
  private stopped = false;

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly bot: Bot,
    private readonly registry: Registry,
    private readonly departments: Departments,
    private readonly members: MemberService,
    private readonly styles: StyleService,
    private readonly reader: RosterReader,
    private readonly audit: Audit,
    private readonly sink: LogSink,
    private readonly checks: SelfCheck,
    private readonly timers: Timers,
  ) {
    this.names = ROSTER_NAMES(config);
    timers.every(5000, () => void this.tick());
  }

  stop(): void {
    this.stopped = true;
  }

  row(key: RosterKey): Readonly<Row> | undefined {
    return this.rows.get(key);
  }

  url(key: RosterKey): string | null {
    const row = this.rows.get(key);
    return row ? `https://discord.com/channels/${this.registry.guildId}/${row.channelId}/${row.messageId}` : null;
  }

  nextCopy(): number {
    const { dailyRefreshHour, weeklyCopyDay } = this.config.community.rosters;
    return nextWeekly(Date.now(), dailyRefreshHour, weeklyCopyDay);
  }

  private problem(what: string, error: unknown): void {
    if (this.stopped) return;
    const reason = reasonOf(error);
    this.problems.set(what, reason);
    if (!this.alerts.allow(`${what}: ${reason}`)) return;
    log.warn(`${what}: ${reason}`);
    this.sink.push('bot_errors', { title: what, level: 'warn', lines: [['Why', reason]] });
  }

  areaChanged(area: Area): void {
    this.changed(area);
    if (area !== 'staff' && POLICE_DEPARTMENTS.includes(area)) this.changed('law');
  }

  changed(key: RosterKey): void {
    if (!this.styles.has(key)) return;
    const now = Date.now();
    this.changedAt.set(key, now);
    if (this.started && (this.due.get(key) ?? Infinity) > now + GROUP_MS) this.due.set(key, now + GROUP_MS);
  }

  private staffState(guild: Guild, id: string): { rank: StaffRank | null; name: string } {
    const member = guild.members.cache.get(id);
    return { rank: !member || member.user.bot ? null : highestRank(this.registry.roleKeys(member.roles.cache.keys())), name: member?.displayName ?? '' };
  }

  memberChanged(id: string): void {
    const { guild } = this.bot;
    if (!this.started || !guild) return;
    const before = this.staff.get(id) ?? { rank: null, name: '' };
    const now = this.staffState(guild, id);
    if (before.rank === now.rank && (!now.rank || before.name === now.name)) return;
    if (now.rank) this.staff.set(id, now);
    else this.staff.delete(id);
    this.changed('staff');
    if (before.rank === now.rank) return;
    this.timers.after(4000, () => {
      void this.noteStaff(id, now.name || before.name, before.rank, now.rank).catch((error) => log.warn(`A staff change is missing in the roster history: ${describeError(error)}`));
    });
  }

  private async noteStaff(id: string, name: string, before: StaffRank | null, after: StaffRank | null): Promise<void> {
    const [from, to, reason] = [rankName(before), rankName(after), 'The role was changed outside the bot'];
    const byBot = await this.db.query("SELECT before_value, after_value FROM dev_discord_audit_log WHERE target_id = ? AND action IN ('Staff rank set', 'Staff rank removed') AND created_at >= ?", [id, Date.now() - 90_000]);
    if (byBot.some((r) => r.after_value === to || (after === null && r.before_value === from))) return;
    await this.audit.record({ actorId: OUTSIDE.id, actorName: OUTSIDE.name, action: 'Staff rank changed', targetId: id, targetName: name, before: from, after: to, reason, channel: 'roster_log', level: 'warn' });
    await this.members.history({ id: 0, discordId: id, name }, 'staff', 'Changed in Discord', from, to, OUTSIDE, reason);
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    const { guildId } = this.registry;
    for (const r of await this.db.query('SELECT roster, channel_id, message_id, thread_id, content_hash, updated_at FROM dev_discord_rosters WHERE guild_id = ?', [guildId])) {
      if (!this.styles.has(r.roster)) continue;
      this.rows.set(r.roster, { channelId: String(r.channel_id), messageId: String(r.message_id), threadId: r.thread_id ? String(r.thread_id) : null, hash: String(r.content_hash), updatedAt: Number(r.updated_at) });
    }
    const { dailyRefreshHour, weeklyCopyDay } = this.config.community.rosters;
    const week = isoWeek(lastWeekly(Date.now(), dailyRefreshHour, weeklyCopyDay));
    for (const key of this.styles.rosters) {
      if (this.rows.has(key)) continue;
      for (const name of [key, ...(rosterDepartment(key) ? [`${key}_summary`] : [])]) {
        await this.db.update('INSERT INTO dev_discord_roster_copies (guild_id, roster, week, message_id, created_at) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE created_at = created_at', [guildId, name, week, '0', Date.now()]);
      }
    }
    this.loaded = true;
  }

  async check(guild: Guild): Promise<void> {
    await this.load();
    this.staff.clear();
    for (const id of guild.members.cache.keys()) {
      const state = this.staffState(guild, id);
      if (state.rank) this.staff.set(id, state);
    }
    this.started = true;
    for (const key of this.styles.rosters) if (!(await this.upToDate(key, guild).catch(() => false))) this.due.set(key, Date.now());
    this.report();
    void this.tick();
  }

  private async upToDate(key: RosterKey, guild: Guild): Promise<boolean> {
    const row = this.rows.get(key);
    const channel = textChannel(guild, this.registry, rosterChannel(key));
    if (!row || !channel || row.channelId !== channel.id) return false;
    if (this.hash(await this.reader.read(key, guild)) !== row.hash) return false;
    return (await channel.messages.fetch({ message: row.messageId, cache: false }).catch(() => null)) !== null;
  }

  private hash(r: Roster): string {
    const { design, palette, seal } = this.styles.get(r.key);
    const { paper, previewMembers } = this.config.community.rosters;
    const sections = r.sections.map((s) => [s.title, s.places, s.people.map((p) => [p.badge, p.callsign, p.name, p.department, p.rank, p.division, p.status, p.joined, p.promoted, p.certs, p.notes])]);
    return createHash('sha256').update(JSON.stringify([design, palette, seal, paper, previewMembers, r.name, r.title, r.server, r.divisions, sections])).digest('hex');
  }

  private async tick(): Promise<void> {
    const guild = this.bot.healthy() ? this.bot.guild : null;
    if (!guild || !this.started || this.working || this.stopped) return;
    this.working = true;
    try {
      const now = Date.now();
      const { dailyRefreshHour, weeklyCopyDay } = this.config.community.rosters;
      const daily = lastDaily(now, dailyRefreshHour);
      for (const key of this.styles.rosters) if (!this.due.has(key) && (this.rows.get(key)?.updatedAt ?? 0) < daily) this.due.set(key, now);
      const ready = [...this.due].filter(([, at]) => at <= now).map(([key]) => key);
      for (const key of ready) await this.publish(key, guild).catch(() => undefined);
      if (ready.length) this.report();
      await this.weekly(guild, lastWeekly(now, dailyRefreshHour, weeklyCopyDay));
      for (const [key, built] of this.made) if (Date.now() - built.at > REUSE_MS) this.made.delete(key);
    } catch (error) {
      if (!this.stopped) log.warn(`The rosters could not be checked: ${describeError(error)}. This is tried again.`);
    } finally {
      this.working = false;
    }
  }

  private report(): void {
    const waiting = this.styles.rosters.filter((key) => !this.rows.has(key) || this.tries.has(key)).map((key) => this.names[key]);
    if (waiting.length) this.checks.warn('Rosters', `Not posted yet: ${waiting.join(', ')}.`, 'Wait a few minutes. If it stays, /roster settings shows the reason.');
    else this.checks.pass('Rosters', `${this.styles.rosters.length} rosters are posted and update by themselves.`);
  }

  private maker<T>(work: () => Promise<T>): Promise<T> {
    this.jobs++;
    return this.queue
      .run('maker', async () => {
        if (this.stopped) throw new Error('dev_discord is stopping');
        return work();
      })
      .finally(() => {
        this.jobs--;
        if (!this.jobs) forgetFonts();
      });
  }

  async build(roster: Roster, look: Look, kinds: readonly FileKind[] = FILE_KINDS): Promise<Built> {
    const built: Built = { roster, at: Date.now(), files: new Map(), failed: [] };
    for (const kind of kinds) {
      const what = `The ${word(kind)} of the ${this.names[roster.key]} roster could not be made`;
      try {
        built.files.set(kind, await this.maker(() => makeFile(kind, roster, look, this.config.community.rosters, new Pacer(SLICE_MS))));
        this.problems.delete(what);
      } catch (error) {
        if (this.stopped) throw error;
        built.failed.push(kind);
        this.problem(what, error);
      }
    }
    return built;
  }

  async copy(key: RosterKey, guild: Guild, kinds: readonly FileKind[]): Promise<Built> {
    const have = this.made.get(key);
    if (have && have.at > (this.changedAt.get(key) ?? 0) && Date.now() - have.at < REUSE_MS && kinds.every((k) => have.files.has(k))) return have;
    return this.build(await this.reader.read(key, guild), this.styles.get(key), kinds);
  }

  attachments(built: Built, kinds: readonly FileKind[] = FILE_KINDS): AttachmentBuilder[] {
    const { roster } = built;
    return kinds.flatMap((kind) => {
      const data = built.files.get(kind);
      return data ? [new AttachmentBuilder(data, { name: fileName(roster, kind), description: `${roster.sample ? 'Sample with fictional people. ' : ''}${roster.name} roster, ${showDate(roster.issued)}` })] : [];
    });
  }

  missing(built: Built): string {
    if (!built.failed.length) return '';
    const names = listed(built.failed.map(word));
    return `\n\nThe ${names} could not be made this time. Everything else is complete, and the next update tries again.`;
  }

  counts(r: Roster): string {
    const t = r.totals;
    const parts = [strength(t), ...(t.leave ? [`${t.leave} on leave`] : []), ...(t.inactive ? [`${t.inactive} inactive`] : [])];
    return `${parts.join(', ')}\n${t.week === null ? 'No hours recorded yet' : `**${showHours(t.week)} hours** in the last 7 days`}`;
  }

  picture(e: EmbedBuilder, built: Built): EmbedBuilder {
    return built.files.has('png') ? e.setImage(`attachment://${fileName(built.roster, 'png')}`) : e;
  }

  private letter(built: Built): Letter {
    const { roster } = built;
    const text = `${this.counts(roster)}\nUpdated <t:${Math.floor(built.at / 1000)}:R>${this.missing(built)}`;
    const button = (action: string, label: string, style: ButtonStyle): ButtonBuilder => new ButtonBuilder().setCustomId(`dd:roster:${action}:${roster.key}`).setLabel(label).setStyle(style);
    return {
      embeds: [this.picture(embed(this.config, `${this.names[roster.key]} roster`, text), built)],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          button('xlsx', 'Download Excel', ButtonStyle.Success),
          button('pdf', 'Download PDF', ButtonStyle.Primary),
          button('refresh', 'Refresh', ButtonStyle.Secondary),
          button('history', 'View history', ButtonStyle.Secondary),
        ),
      ],
      files: this.attachments(built),
    };
  }

  channel(guild: Guild, key: ChannelKey): TextChannel {
    const channel = textChannel(guild, this.registry, key);
    if (!channel) throw new UserError('The channel for it was deleted. An Owner can run /setup repair.');
    const outsiders = [guild.id, this.registry.roleId('unverified'), this.registry.roleId('verified')].flatMap((id) => guild.roles.cache.get(id ?? '') ?? []);
    const open = outsiders.find((role) => channel.permissionsFor(role).has(P.ViewChannel));
    if (open) throw new UserError(`#${channel.name} can be read by ${open.id === guild.id ? 'everyone' : `the ${open.name} role`}, so nothing private is posted there. Take that away in the permissions of the channel.`);
    const mine = channel.permissionsFor(guild.members.me!);
    const lacking = ([['View Channel', P.ViewChannel], ['Send Messages', P.SendMessages], ['Embed Links', P.EmbedLinks], ['Attach Files', P.AttachFiles]] as const).filter(([, flag]) => !mine.has(flag)).map(([name]) => name);
    if (lacking.length) throw new UserError(`The bot needs ${listed(lacking)} in #${channel.name}.`);
    return channel;
  }

  private async lost(channel: TextChannel | ThreadChannel, fits: (message: any) => boolean): Promise<string | null> {
    const recent = await channel.messages.fetch({ limit: 50, cache: false });
    return recent.find((m) => m.author.id === m.client.user.id && fits(m))?.id ?? null;
  }

  publish(key: RosterKey, guild: Guild): Promise<Built> {
    return this.queue.run(key, async () => {
      this.due.delete(key);
      const what = `The ${this.names[key]} roster is not up to date`;
      try {
        const built = await this.update(key, guild);
        this.tries.delete(key);
        this.problems.delete(what);
        return built;
      } catch (error) {
        const tries = (this.tries.get(key) ?? 0) + 1;
        this.tries.set(key, tries);
        if (!this.due.has(key)) this.due.set(key, Date.now() + Math.min(60, 2 ** tries) * 60_000);
        this.problem(what, error);
        throw error;
      }
    });
  }

  private async update(key: RosterKey, guild: Guild): Promise<Built> {
    const channel = this.channel(guild, rosterChannel(key));
    const roster = await this.reader.read(key, guild);
    const hash = this.hash(roster);
    const built = await this.build(roster, this.styles.get(key));
    if (!built.files.size) throw new UserError('None of the files could be made.');
    const before = this.rows.get(key);
    const same = before?.channelId === channel.id ? before : null;
    const messageId = await this.deliver(channel, key, same?.messageId ?? null, built);
    const row: Row = { channelId: channel.id, messageId, threadId: same?.threadId ?? null, hash: built.failed.length ? '' : hash, updatedAt: built.at };
    this.rows.set(key, row);
    this.made.set(key, built);
    await this.save(key, row);
    return built;
  }

  private async deliver(channel: TextChannel, key: RosterKey, known: string | null, built: Built): Promise<string> {
    const id = known ?? (await this.lost(channel, (m) => m.components.some((r: any) => r.components?.some((c: any) => c.customId === `dd:roster:xlsx:${key}`))));
    if (id) {
      try {
        await channel.messages.edit(id, { ...this.letter(built), attachments: [] });
        return id;
      } catch (error) {
        if (!isCode(error, Codes.UnknownMessage)) throw error;
      }
    }
    return (await channel.send({ ...this.letter(built), ...once() })).id;
  }

  private async save(key: RosterKey, row: Row): Promise<void> {
    await this.db.update(
      `INSERT INTO dev_discord_rosters (guild_id, roster, channel_id, message_id, thread_id, content_hash, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE channel_id = VALUES(channel_id), message_id = VALUES(message_id), thread_id = VALUES(thread_id), content_hash = VALUES(content_hash), updated_at = VALUES(updated_at)`,
      [this.registry.guildId, key, row.channelId, row.messageId, row.threadId, row.hash, row.updatedAt],
    );
  }

  private async weekly(guild: Guild, moment: number): Promise<void> {
    for (const key of this.styles.rosters) {
      if (this.stopped || (this.rows.get(key)?.updatedAt ?? 0) < moment) continue;
      await this.eachWeek(key, `The weekly copy of the ${this.names[key]} roster was not saved`, moment, () => this.thread(guild, key), async (day) => {
        const built = await this.copy(key, guild, FILE_KINDS);
        return { embeds: [this.picture(embed(this.config, `${this.names[key]} roster, ${day}`, `${this.counts(built.roster)}${this.missing(built)}`), built)], files: this.attachments(built) };
      });
    }
    for (const d of this.departments.active) {
      if (this.stopped || !this.rows.has(d)) continue;
      await this.eachWeek(`${d}_summary`, `The weekly summary of ${this.names[d]} was not posted`, moment, async () => this.channel(guild, `${d}_command`), (day) => this.summary(d, guild, day));
    }
  }

  private async summary(d: DepartmentKey, guild: Guild, day: string): Promise<Letter> {
    const [roster, lines] = await Promise.all([this.reader.read(d, guild), this.members.lines([d], 200, Date.now() - WEEK_MS)]);
    return { embeds: [weeklySummary(this.config, `${this.names[d]} weekly summary, ${day}`, roster, lines)] };
  }

  private async eachWeek(name: string, what: string, moment: number, place: () => Promise<TextChannel | ThreadChannel>, write: (day: string) => Promise<Letter>): Promise<void> {
    const week = isoWeek(moment);
    if (this.copied.get(name) === week || (this.later.get(name) ?? 0) > Date.now()) return;
    try {
      const key = [this.registry.guildId, name, week];
      const row = await this.db.one('SELECT message_id FROM dev_discord_roster_copies WHERE guild_id = ? AND roster = ? AND week = ?', key);
      if (!row?.message_id) {
        const channel = await place();
        const letter = await write(showDate(moment));
        const { title } = letter.embeds[0]!.data;
        if (!row) await this.db.update('INSERT INTO dev_discord_roster_copies (guild_id, roster, week, message_id, created_at) VALUES (?, ?, ?, NULL, ?)', [...key, Date.now()]);
        const id = (row && (await this.lost(channel, (m) => m.embeds[0]?.title === title))) || (await channel.send({ ...letter, ...once() })).id;
        await this.db.update('UPDATE dev_discord_roster_copies SET message_id = ? WHERE guild_id = ? AND roster = ? AND week = ?', [id, ...key]);
      }
      this.copied.set(name, week);
      this.problems.delete(what);
    } catch (error) {
      this.later.set(name, Date.now() + 30 * 60_000);
      this.problem(what, error);
    }
  }

  private async thread(guild: Guild, key: RosterKey): Promise<ThreadChannel> {
    const channel = this.channel(guild, rosterChannel(key));
    const row = this.rows.get(key)!;
    const find = async (id: string): Promise<ThreadChannel | null> => {
      try {
        const found = await guild.client.channels.fetch(id);
        return found?.isThread() && found.parentId === channel.id ? (found as ThreadChannel) : null;
      } catch (error) {
        if (isCode(error, Codes.UnknownChannel)) return null;
        throw error;
      }
    };
    const known = row.threadId ? await find(row.threadId) : null;
    if (known) return known;
    if (!channel.permissionsFor(guild.members.me!).has([P.CreatePublicThreads, P.SendMessagesInThreads])) {
      throw new UserError(`The bot needs Create Public Threads and Send Messages in Threads. Open the invite link once more and authorize it: ${this.bot.inviteUrl}`);
    }
    let thread: ThreadChannel | null;
    try {
      thread = (await channel.threads.create({ name: `${this.names[key]} roster, weekly copies`, startMessage: row.messageId, autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek, reason: 'Weekly roster copies' })) as ThreadChannel;
    } catch (error) {
      if (!isCode(error, THREAD_EXISTS)) throw error;
      thread = await find(row.messageId);
    }
    if (!thread) throw new UserError('The thread for the weekly copies could not be opened.');
    row.threadId = thread.id;
    await this.save(key, row);
    return thread;
  }

  card(name: string, count: number): Promise<Buffer> {
    return this.maker(() => welcomeCard(this.config, name, count, new Pacer(SLICE_MS)));
  }
}
