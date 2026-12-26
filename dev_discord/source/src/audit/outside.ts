import type { Config } from '../config/config';
import { notifyPlayer, stripColors, validSource } from '../core/fx';
import { describeError, log } from '../core/log';
import { cleanText, md, RateLimiter } from '../core/util';
import type { Bot } from '../discord/bot';
import type { PermissionEngine } from '../permissions/engine';
import type { LogSink } from './logsink';

const CHANNELS = ['admin_log', 'punishment_log', 'permission_log'] as const;
const LEVELS = ['info', 'warn', 'error'] as const;

export class OutsideLog {
  private readonly alerts = new RateLimiter(1, 60_000);

  constructor(
    private readonly config: Config,
    private readonly sink: LogSink,
    private readonly bot: Bot,
    private readonly permissions: PermissionEngine,
  ) {}

  private who(value: unknown): string {
    const src = validSource(value);
    const p = src === null ? undefined : this.permissions.get(src);
    if (p) return `${md(p.name, 64)} (ID ${p.src}${p.discordId ? `, <@${p.discordId}>` : ''})`;
    return md(stripColors(String(value ?? '')), 100);
  }

  write(resource: string, raw: unknown): boolean {
    if (typeof raw !== 'object' || raw === null) return false;
    const e = raw as Record<string, unknown>;
    const channel = CHANNELS.find((c) => c === (e.channel ?? 'admin_log'));
    const action = cleanText(e.action, 100);
    if (!channel || !action) return false;
    const text = (v: unknown, max: number): string => md(typeof v === 'number' ? String(v) : v, max);
    const lines: [string, string][] = [
      ['By', this.who(e.actor)],
      ['Target', this.who(e.target)],
      ['Before', text(e.before, 300)],
      ['After', text(e.after, 300)],
      ['Reason', text(e.reason, 500)],
      ['From', md(resource, 64)],
    ];
    this.sink.push(channel, { title: action, level: LEVELS.find((l) => l === e.level) ?? 'info', lines });
    if (e.alertOwners === true) void this.alertOwners(action, lines);
    return true;
  }

  private async alertOwners(action: string, lines: [string, string][]): Promise<void> {
    if (!this.alerts.allow(action)) return;
    for (const p of this.permissions.online()) if (p.rank === 'owner') void notifyPlayer(p.src, 'Security alert', `${action}. Details are in the Discord log.`, 'warning');
    const guild = this.bot.guild;
    if (!guild || !this.bot.healthy()) return;
    try {
      const owner = await guild.fetchOwner();
      const body = lines.filter(([, v]) => v).map(([k, v]) => `**${k}:** ${v}`).join('\n');
      await owner.send({ content: `**${md(this.config.branding.serverName, 80)}: ${md(action, 100)}**\n${body}`.slice(0, 1900) });
    } catch (error) {
      log.warn(`The owner could not be messaged (${describeError(error)}). The alert is in the Discord log.`);
    }
  }
}
