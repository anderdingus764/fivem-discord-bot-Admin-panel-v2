import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  DiscordAPIError,
  ModalBuilder,
  RESTJSONErrorCodes as Codes,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type MessageCreateOptions,
  type ModalSubmitInteraction,
  type TextChannel,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import type { Config } from '../config/config';
import { notifyPlayer, onMain, validSource } from '../core/fx';
import { describeError, log } from '../core/log';
import { UserError } from '../core/types';
import { cleanText, discordTime, KeyedQueue, md, RateLimiter, type Timers } from '../core/util';
import type { Database } from '../database/db';
import type { Bot } from '../discord/bot';
import type { Ctx, Router } from '../discord/router';
import type { DutyService } from '../permissions/duty';
import type { PermissionEngine, PlayerAccess } from '../permissions/engine';
import { embed } from '../setup/panels';
import type { Registry } from '../setup/registry';

type Status = 'open' | 'claimed' | 'resolved';

interface Report {
  id: number;
  reporter_key: string;
  reporter_name: string;
  category: string;
  description: string;
  involved: string;
  status: Status;
  claimed_by: string | null;
  claimed_name: string | null;
  resolution: string | null;
  message_id: string | null;
  created_at: number;
  updated_at: number;
}

interface Handler {
  id: string;
  name: string;
}

const HANDLE_ACE = 'dev_discord.reports.handle';

const forGame = (text: unknown, max: number): string =>
  cleanText(text, max).replace(/\[/g, '(').replace(/\]/g, ')').replace(/</g, '\u2039').replace(/>/g, '\u203a').replace(/`/g, "'");

export class ReportService {
  private readonly queue = new KeyedQueue();
  private readonly events = new RateLimiter(12, 10_000);
  private readonly forgedLog = new RateLimiter(1, 60_000);
  private readonly lastReport = new Map<string, number>();
  private syncing = false;

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly bot: Bot,
    private readonly registry: Registry,
    private readonly permissions: PermissionEngine,
    private readonly duty: DutyService,
    private readonly audit: Audit,
    timers: Timers,
  ) {
    timers.every(20_000, () => void this.syncDiscord());
  }

  register(router: Router): void {
    router.component('report:claim', async (ctx: Ctx<ButtonInteraction>, id) => {
      ctx.need('reportsHandle');
      await ctx.defer();
      await this.claim(this.id(id), ctx.actor);
      await ctx.reply('Claimed', 'The player was told that you are looking into it.');
    });
    router.component('report:reopen', async (ctx: Ctx<ButtonInteraction>, id) => {
      ctx.need('reportsHandle');
      await ctx.defer();
      await this.reopen(this.id(id), ctx.actor);
      await ctx.reply('Reopened', 'The report is open again.');
    });
    router.component('report:reply', (ctx: Ctx<ButtonInteraction>, id) => this.form(ctx, id, 'replying', 'Reply to player', 'Message'));
    router.component('report:resolve', (ctx: Ctx<ButtonInteraction>, id) => this.form(ctx, id, 'resolving', 'Resolve report', 'What was done?'));
    router.component('report:replying', async (ctx: Ctx<ModalSubmitInteraction>, id) => {
      ctx.need('reportsHandle');
      await ctx.defer();
      const seen = await this.reply(this.id(id), ctx.actor, ctx.interaction.fields.getTextInputValue('text'));
      await ctx.reply('Reply sent', seen ? 'The player was notified in-game.' : 'The player is offline. They see it in /myreports when they return.');
    });
    router.component('report:resolving', async (ctx: Ctx<ModalSubmitInteraction>, id) => {
      ctx.need('reportsHandle');
      await ctx.defer();
      await this.resolve(this.id(id), ctx.actor, ctx.interaction.fields.getTextInputValue('text'));
      await ctx.reply('Resolved', 'The report is closed.');
    });
  }

  private async form(ctx: Ctx<ButtonInteraction>, id: string, action: string, title: string, label: string): Promise<void> {
    ctx.need('reportsHandle');
    await ctx.interaction.showModal(
      new ModalBuilder()
        .setCustomId(`dd:report:${action}:${this.id(id)}`)
        .setTitle(title)
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder().setCustomId('text').setLabel(label).setStyle(TextInputStyle.Paragraph).setMinLength(2).setMaxLength(400).setRequired(true),
          ),
        ),
    );
  }

  listen(): void {
    this.on('dev_discord:report:create', async (player, data) => {
      const id = await this.create(player, data);
      await this.send(player.src, 'created', { id });
    });
    this.on('dev_discord:report:categories', async (player) => this.send(player.src, 'categories', this.config.reports.categories));
    this.on('dev_discord:report:mine', async (player) => this.send(player.src, 'mine', await this.mine(player)));
    this.on('dev_discord:report:say', async (player, data) => {
      await this.playerReply(player, this.id(data.id), data.text);
      await this.send(player.src, 'mine', await this.mine(player));
    });
    this.on('dev_discord:report:queue', async (player) => this.send(player.src, 'queue', await this.staffList()), true);
    this.on(
      'dev_discord:report:handle',
      async (player, data) => {
        await this.act(player, data.id, data.action, data.text);
        await this.send(player.src, 'queue', await this.staffList());
      },
      true,
    );
  }

  private on(event: string, handler: (player: PlayerAccess, data: Record<string, unknown>) => Promise<void>, staffOnly = false): void {
    onNet(event, (raw: unknown) => {
      const src = validSource((globalThis as any).source);
      if (src === null) return;
      if (!this.events.allow(String(src))) return;
      const allowed = !staffOnly || this.permissions.hasPermission(src, HANDLE_ACE);
      const shape = raw === undefined || raw === null || (typeof raw === 'object' && !Array.isArray(raw));
      void this.handle(src, event, allowed, shape, (raw ?? {}) as Record<string, unknown>, handler);
    });
  }

  private async handle(src: number, event: string, allowed: boolean, shape: boolean, data: Record<string, unknown>, handler: (p: PlayerAccess, d: Record<string, unknown>) => Promise<void>): Promise<void> {
    try {
      const player = this.permissions.get(src) ?? (await this.permissions.sync(src));
      if (!player) return;
      if (!allowed || !shape) {
        await notifyPlayer(src, 'Reports', 'You do not have permission to do this.', 'error');
        if (this.forgedLog.allow(String(src))) {
          log.warn(`Rejected ${event} from player ${src}: ${allowed ? 'malformed data' : 'no permission'}.`);
          await this.audit.record({
            actorId: player.discordId ?? `player:${src}`,
            actorName: player.name,
            action: 'Game event rejected',
            targetName: event,
            reason: allowed ? 'Malformed data' : 'No permission',
            channel: 'permission_log',
            level: 'warn',
          });
        }
        return;
      }
      if (!this.db.ready) throw new UserError('Reports are not available yet. Try again in a minute.');
      await handler(player, data);
    } catch (error) {
      const known = error instanceof UserError;
      if (!known) log.error(`${event} failed`, error);
      await notifyPlayer(src, 'Reports', known ? error.message : 'Something went wrong. Please try again.', 'error');
    }
  }

  private async act(player: PlayerAccess, rawId: unknown, action: unknown, text: unknown): Promise<void> {
    const id = this.id(rawId);
    const who: Handler = { id: player.discordId ?? `player:${player.src}`, name: player.name };
    if (action === 'claim') await this.claim(id, who);
    else if (action === 'reply') await this.reply(id, who, text);
    else if (action === 'resolve') await this.resolve(id, who, text);
    else if (action === 'reopen') await this.reopen(id, who);
    else throw new UserError('That action does not exist.');
  }

  private async staffPlayer(src: unknown): Promise<PlayerAccess> {
    const player = await onMain(() => (this.permissions.hasPermission(src, HANDLE_ACE) ? this.permissions.get(validSource(src)!) : undefined));
    if (!player) throw new UserError('You do not have permission to do this.');
    if (!this.db.ready) throw new UserError('Reports are not available yet. Try again in a minute.');
    return player;
  }

  async handleFor(src: unknown, id: unknown, action: unknown, text: unknown): Promise<void> {
    await this.act(await this.staffPlayer(src), id, action, text);
  }

  async listFor(src: unknown, filter: unknown): Promise<unknown[]> {
    await this.staffPlayer(src);
    const f = (typeof filter === 'object' && filter !== null ? filter : {}) as Record<string, unknown>;
    const resolved = f.status === 'resolved' ? 1 : 0;
    const before = f.before === undefined || f.before === null ? 1_000_000_000 : this.id(f.before);
    const rows = await this.db.query<Report>(
      "SELECT * FROM dev_discord_reports WHERE id < ? AND ((? = 1 AND status = 'resolved') OR (? = 0 AND status <> 'resolved')) ORDER BY id DESC LIMIT 25",
      [before, resolved, resolved],
    );
    return Promise.all(
      rows.map(async (r) => ({
        ...(await this.view(r)),
        createdAt: Number(r.created_at),
        closedAt: r.status === 'resolved' ? Number(r.updated_at) : null,
        player: this.reporters(r)[0]?.src ?? null,
      })),
    );
  }

  private reporters(report: Report): PlayerAccess[] {
    return this.permissions.online().filter((p) => p.license === report.reporter_key || (p.discordId && `discord:${p.discordId}` === report.reporter_key));
  }

  private changed(id: number): void {
    void this.syncDiscord();
    void onMain(() => emit('dev_discord:reportsChanged', id)).catch(() => undefined);
  }

  private send(src: number, kind: string, payload: unknown): Promise<void> {
    return onMain(() => {
      if (DoesPlayerExist(String(src))) emitNet('dev_discord:report:data', src, kind, payload);
    });
  }

  private key(player: PlayerAccess): string {
    const key = player.license ?? (player.discordId ? `discord:${player.discordId}` : null);
    if (!key) throw new UserError('Your account could not be identified. Rejoin and try again.');
    return key;
  }

  private create(player: PlayerAccess, data: Record<string, unknown>): Promise<number> {
    const key = this.key(player);
    return this.queue.run(`reporter:${key}`, async () => {
      const category = this.config.reports.categories.find((c) => c === data.category);
      if (!category) throw new UserError('Choose a category from the list.');
      const description = cleanText(data.description, 1000);
      if (description.length < 10) throw new UserError('Describe what happened in at least 10 characters.');
      const involved = cleanText(data.involved ?? '', 200);

      const wait = this.config.reports.cooldownSeconds * 1000 - (Date.now() - (this.lastReport.get(key) ?? (await this.lastCreated(key))));
      if (wait > 0) throw new UserError(`Please wait ${Math.ceil(wait / 1000)} seconds before sending another report.`);
      const open = await this.db.one("SELECT COUNT(*) AS n FROM dev_discord_reports WHERE reporter_key = ? AND status <> 'resolved'", [key]);
      if (Number(open?.n ?? 0) >= this.config.reports.maxOpenPerPlayer) throw new UserError('You already have the most open reports allowed. Wait for staff to answer them.');

      const now = Date.now();
      const id = await this.db.insert(
        `INSERT INTO dev_discord_reports (reporter_key, reporter_name, category, description, involved, status, needs_sync, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'open', 1, ?, ?)`,
        [key, player.name, category, description, involved, now, now],
      );
      this.lastReport.set(key, now);
      if (this.lastReport.size > 2000) this.lastReport.clear();
      await this.audit.record({ actorId: player.discordId ?? `player:${player.src}`, actorName: player.name, action: 'Report sent', targetId: `report:${id}`, targetName: `Report ${id}`, reason: category });
      this.changed(id);
      for (const staff of this.permissions.online()) {
        if (staff.rank && this.duty.isOnDuty(staff.discordId)) void notifyPlayer(staff.src, `New report ${id}`, `${forGame(player.name, 40)}: ${category}. Open /reports.`, 'inform');
      }
      return id;
    });
  }

  private async lastCreated(key: string): Promise<number> {
    const row = await this.db.one('SELECT MAX(created_at) AS at FROM dev_discord_reports WHERE reporter_key = ?', [key]);
    return Number(row?.at ?? 0);
  }

  private async mine(player: PlayerAccess) {
    const rows = await this.db.query<Report>('SELECT * FROM dev_discord_reports WHERE reporter_key = ? ORDER BY id DESC LIMIT 10', [this.key(player)]);
    return Promise.all(rows.map((r) => this.view(r)));
  }

  private async playerReply(player: PlayerAccess, id: number, raw: unknown): Promise<void> {
    const report = await this.load(id);
    if (report.reporter_key !== this.key(player)) throw new UserError('That report does not exist.');
    if (report.status === 'resolved') throw new UserError('This report is closed. Send a new one if you still need help.');
    await this.addMessage(id, 'player', player.name, raw);
    for (const p of this.permissions.online()) {
      if (p.discordId && p.discordId === report.claimed_by) void notifyPlayer(p.src, `Report ${id}`, `${forGame(player.name, 40)} replied. Open /reports.`, 'inform');
    }
  }

  private id(value: unknown): number {
    const n = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : value;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 999_999_999) throw new UserError('That report does not exist.');
    return n;
  }

  private async load(id: number): Promise<Report> {
    const row = await this.db.one<Report>('SELECT * FROM dev_discord_reports WHERE id = ?', [id]);
    if (!row) throw new UserError('That report does not exist.');
    return { ...row, id: Number(row.id), created_at: Number(row.created_at), claimed_by: row.claimed_by ? String(row.claimed_by) : null, message_id: row.message_id ? String(row.message_id) : null };
  }

  private async staffList() {
    const rows = await this.db.query<Report>("SELECT * FROM dev_discord_reports WHERE status <> 'resolved' ORDER BY id ASC LIMIT 25");
    return Promise.all(rows.map((r) => this.view(r)));
  }

  private async view(r: Report) {
    const messages = await this.db.query('SELECT author_type, author_name, body, created_at FROM dev_discord_report_messages WHERE report_id = ? ORDER BY id DESC LIMIT 8', [Number(r.id)]);
    return {
      id: Number(r.id),
      reporter: forGame(r.reporter_name, 64),
      category: forGame(r.category, 32),
      description: forGame(r.description, 1000),
      involved: forGame(r.involved, 200),
      status: r.status,
      claimedBy: forGame(r.claimed_name ?? '', 64),
      resolution: forGame(r.resolution ?? '', 400),
      messages: messages.reverse().map((m) => ({ staff: m.author_type === 'staff', author: forGame(m.author_name, 64), body: forGame(m.body, 400), at: Number(m.created_at) })),
    };
  }

  private async change(id: number, sql: string, params: (string | number | null)[], refused: string): Promise<Report> {
    const changed = await this.db.update(sql, params);
    if (!changed) {
      await this.load(id);
      throw new UserError(refused);
    }
    this.changed(id);
    return this.load(id);
  }

  private async log(who: Handler, action: string, id: number, reason = ''): Promise<void> {
    await this.audit.record({ actorId: who.id, actorName: who.name, action, targetId: `report:${id}`, targetName: `Report ${id}`, reason });
  }

  private async claim(id: number, who: Handler): Promise<void> {
    const report = await this.change(
      id,
      "UPDATE dev_discord_reports SET status = 'claimed', claimed_by = ?, claimed_name = ?, needs_sync = 1, updated_at = ? WHERE id = ? AND status = 'open'",
      [who.id, who.name.slice(0, 100), Date.now(), id],
      'This report is already claimed or closed.',
    );
    await this.log(who, 'Report claimed', id);
    await this.tellReporter(report, `${forGame(who.name, 40)} is looking into your report.`);
  }

  private async reply(id: number, who: Handler, raw: unknown): Promise<boolean> {
    const report = await this.load(id);
    if (report.status === 'resolved') throw new UserError('This report is closed. Reopen it first.');
    await this.addMessage(id, 'staff', who.name, raw);
    await this.log(who, 'Report reply', id);
    return this.tellReporter(report, `${forGame(who.name, 40)}: ${forGame(raw, 200)}`);
  }

  private async resolve(id: number, who: Handler, raw: unknown): Promise<void> {
    const resolution = cleanText(raw, 400);
    if (resolution.length < 2) throw new UserError('Write what was done.');
    const report = await this.change(
      id,
      "UPDATE dev_discord_reports SET status = 'resolved', resolution = ?, claimed_by = COALESCE(claimed_by, ?), claimed_name = COALESCE(claimed_name, ?), needs_sync = 1, updated_at = ? WHERE id = ? AND status <> 'resolved'",
      [resolution, who.id, who.name.slice(0, 100), Date.now(), id],
      'This report is already closed.',
    );
    await this.log(who, 'Report resolved', id, resolution);
    await this.tellReporter(report, `Your report was resolved: ${forGame(resolution, 200)}`);
  }

  private async reopen(id: number, who: Handler): Promise<void> {
    const report = await this.change(
      id,
      "UPDATE dev_discord_reports SET status = 'open', claimed_by = NULL, claimed_name = NULL, resolution = NULL, needs_sync = 1, updated_at = ? WHERE id = ? AND status = 'resolved'",
      [Date.now(), id],
      'This report is not closed.',
    );
    await this.log(who, 'Report reopened', id);
    await this.tellReporter(report, 'Your report was reopened.');
  }

  private async addMessage(id: number, type: 'player' | 'staff', author: string, raw: unknown): Promise<void> {
    const body = cleanText(raw, 400);
    if (body.length < 2) throw new UserError('Write a longer message.');
    const now = Date.now();
    await this.db.insert('INSERT INTO dev_discord_report_messages (report_id, author_type, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)', [id, type, author.slice(0, 100), body, now]);
    await this.db.update('UPDATE dev_discord_reports SET needs_sync = 1, updated_at = ? WHERE id = ?', [now, id]);
    this.changed(id);
  }

  private async tellReporter(report: Report, text: string): Promise<boolean> {
    const online = this.reporters(report);
    await Promise.all(online.map((p) => notifyPlayer(p.src, `Report ${report.id}`, text, 'inform')));
    return online.length > 0;
  }

  private channel(): TextChannel | null {
    const id = this.registry.channelId('reports');
    const channel = id ? this.bot.guild?.channels.cache.get(id) : null;
    return channel?.type === ChannelType.GuildText ? channel : null;
  }

  private async render(r: Report): Promise<MessageCreateOptions> {
    const messages = (await this.db.query('SELECT author_type, author_name, body FROM dev_discord_report_messages WHERE report_id = ? ORDER BY id DESC LIMIT 6', [r.id])).reverse();
    const status = { open: 'Open', claimed: 'Claimed', resolved: 'Resolved' }[r.status];
    const main = embed(this.config, `Report ${r.id}: ${cleanText(r.category, 32)}`, md(r.description, 1200)).addFields(
      { name: 'From', value: md(r.reporter_name, 64), inline: true },
      { name: 'Status', value: r.claimed_name ? `${status} (${md(r.claimed_name, 64)})` : status, inline: true },
      { name: 'Sent', value: discordTime(r.created_at), inline: true },
    );
    if (r.involved) main.addFields({ name: 'Players involved', value: md(r.involved, 300) });
    if (messages.length) main.addFields({ name: 'Conversation', value: messages.map((m) => `**${m.author_type === 'staff' ? 'Staff' : 'Player'} ${md(m.author_name, 32)}:** ${md(m.body, 110)}`).join('\n').slice(0, 1024) });
    if (r.resolution) main.addFields({ name: 'Resolution', value: md(r.resolution, 500) });
    if (r.status !== 'open') main.setColor(r.status === 'resolved' ? 0x30a46c : 0xffb224);

    const button = (action: string, label: string, style: ButtonStyle) => new ButtonBuilder().setCustomId(`dd:report:${action}:${r.id}`).setLabel(label).setStyle(style);
    const row = new ActionRowBuilder<ButtonBuilder>();
    if (r.status === 'resolved') row.addComponents(button('reopen', 'Reopen', ButtonStyle.Secondary));
    else {
      if (r.status === 'open') row.addComponents(button('claim', 'Claim', ButtonStyle.Primary));
      row.addComponents(button('reply', 'Reply', ButtonStyle.Secondary), button('resolve', 'Resolve', ButtonStyle.Success));
    }
    return { embeds: [main], components: [row] };
  }

  async syncDiscord(): Promise<void> {
    if (this.syncing || !this.db.ready || !this.bot.healthy() || !this.channel()) return;
    this.syncing = true;
    try {
      for (;;) {
        const rows = await this.db.query('SELECT id, updated_at FROM dev_discord_reports WHERE needs_sync = 1 ORDER BY id ASC LIMIT 10');
        if (!rows.length) return;
        for (const row of rows) {
          const report = await this.load(Number(row.id));
          const payload = await this.render(report);
          const channel = this.channel();
          if (!channel) return;
          let messageId = report.message_id;
          if (messageId) {
            try {
              await channel.messages.edit(messageId, payload as any);
            } catch (error) {
              if (!(error instanceof DiscordAPIError && error.code === Codes.UnknownMessage)) throw error;
              messageId = null;
            }
          }
          if (!messageId) {
            messageId = (await channel.send({ ...payload, nonce: `dd-rep-${report.id}-${report.message_id ? 'b' : 'a'}`, enforceNonce: true })).id;
            await this.db.update('UPDATE dev_discord_reports SET message_id = ? WHERE id = ?', [messageId, report.id]);
          }
          await this.db.update('UPDATE dev_discord_reports SET needs_sync = 0 WHERE id = ? AND updated_at = ?', [report.id, Number(row.updated_at)]);
        }
      }
    } catch (error) {
      log.warn(`Reports will be sent to Discord again shortly: ${describeError(error)}`);
    } finally {
      this.syncing = false;
    }
  }
}
