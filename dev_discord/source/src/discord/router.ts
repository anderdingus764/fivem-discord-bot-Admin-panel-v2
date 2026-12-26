import { randomBytes } from 'node:crypto';
import {
  DiscordAPIError,
  EmbedBuilder,
  MessageFlags,
  RESTJSONErrorCodes as Codes,
  type AttachmentBuilder,
  type AutocompleteInteraction,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Interaction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import type { LogSink } from '../audit/logsink';
import { accentColor, type Config } from '../config/config';
import { describeError, log } from '../core/log';
import { rankAtLeast, UserError, type RoleKey, type StaffRank } from '../core/types';
import { RateLimiter } from '../core/util';
import { highestRank } from '../permissions/ranks';
import type { Registry } from '../setup/registry';

export interface Actor {
  id: string;
  name: string;
  member: GuildMember;
  roles: RoleKey[];
  rank: StaffRank | null;
  isGuildOwner: boolean;
}

export type Repliable = ChatInputCommandInteraction | ButtonInteraction | StringSelectMenuInteraction | ModalSubmitInteraction;
export type RankSetting = keyof Config['minimumRank'];

export const BOT_ROLE_TOO_LOW =
  'Discord refused because the bot\'s role is too low. Open Server Settings > Roles, drag the bot\'s role above every other role it manages, then try again.';

export function actorFrom(member: GuildMember, registry: Registry): Actor {
  const roles = registry.roleKeys(member.roles.cache.keys());
  const isGuildOwner = member.guild.ownerId === member.id;
  return { id: member.id, name: member.user.username, member, roles, rank: isGuildOwner ? 'owner' : highestRank(roles), isGuildOwner };
}

export class Ctx<I extends Repliable = Repliable> {
  constructor(readonly interaction: I, readonly actor: Actor, readonly config: Config) {}

  can(setting: RankSetting): boolean {
    return rankAtLeast(this.actor.rank, this.config.minimumRank[setting]);
  }

  need(setting: RankSetting): void {
    if (!this.can(setting)) throw new Denied('You do not have permission to do this.');
  }

  async defer(): Promise<void> {
    if (!this.interaction.deferred && !this.interaction.replied) await this.interaction.deferReply({ flags: MessageFlags.Ephemeral });
  }

  async reply(title: string, text: string, extra: { color?: number; components?: any[]; files?: AttachmentBuilder[] } = {}): Promise<void> {
    const embed = new EmbedBuilder().setColor(extra.color ?? accentColor(this.config)).setTitle(title.slice(0, 256));
    if (text) embed.setDescription(text.slice(0, 4000));
    const payload = { embeds: [embed], components: extra.components ?? [], files: extra.files ?? [] };
    if (this.interaction.deferred || this.interaction.replied) await this.interaction.editReply(payload);
    else await this.interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
  }

  fail(text: string): Promise<void> {
    return this.reply('Not done', text, { color: 0xe5484d });
  }
}

export class Denied extends UserError {}

type CommandHandler = (ctx: Ctx<ChatInputCommandInteraction>) => Promise<void>;
type ComponentHandler = (ctx: Ctx<any>, argument: string) => Promise<void>;

export interface Choice {
  name: string;
  value: string;
}

type AutocompleteHandler = (interaction: AutocompleteInteraction, actor: Actor) => Promise<Choice[]>;

export class Router {
  private readonly commands = new Map<string, CommandHandler>();
  private readonly components = new Map<string, ComponentHandler>();
  private readonly suggestions = new Map<string, AutocompleteHandler>();
  private readonly limiter = new RateLimiter(8, 10_000);
  private readonly busy = new Set<string>();

  constructor(
    private readonly guildId: string,
    private readonly config: Config,
    private readonly registry: Registry,
    private readonly audit: Audit,
    private readonly sink: LogSink,
    private readonly isReady: () => boolean,
  ) {}

  command(name: string, handler: CommandHandler): void {
    this.commands.set(name, handler);
  }

  component(name: string, handler: ComponentHandler): void {
    this.components.set(name, handler);
  }

  autocomplete(name: string, handler: AutocompleteHandler): void {
    this.suggestions.set(name, handler);
  }

  private async suggest(interaction: AutocompleteInteraction): Promise<void> {
    if (interaction.guildId !== this.guildId || !interaction.inCachedGuild()) return;
    const typed = String(interaction.options.getFocused()).toLowerCase();
    const handler = this.isReady() ? this.suggestions.get(interaction.commandName) : undefined;
    const all = handler ? await handler(interaction, actorFrom(interaction.member, this.registry)).catch(() => []) : [];
    await interaction.respond(all.filter((c) => c.name.toLowerCase().includes(typed)).slice(0, 25)).catch(() => undefined);
  }

  async handle(interaction: Interaction): Promise<void> {
    if (interaction.isAutocomplete()) return this.suggest(interaction);
    if (!(interaction.isChatInputCommand() || interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit())) return;
    if (interaction.guildId !== this.guildId || !interaction.inCachedGuild()) return;

    let label: string;
    let run: ((ctx: Ctx<any>) => Promise<void>) | undefined;
    if (interaction.isChatInputCommand()) {
      label = `/${interaction.commandName}`;
      run = this.commands.get(interaction.commandName);
    } else {
      const [prefix, area, action, ...rest] = interaction.customId.split(':');
      if (prefix !== 'dd') return;
      label = `${area}:${action}`;
      const handler = this.components.get(label);
      run = handler && ((ctx) => handler(ctx, rest.join(':').slice(0, 64)));
    }

    const ctx = new Ctx<any>(interaction, actorFrom(interaction.member, this.registry), this.config);
    const lock = `${interaction.user.id}:${interaction.isChatInputCommand() ? label : interaction.customId}`;
    try {
      if (!run) return await ctx.fail('This button or command is no longer used.');
      if (!this.isReady()) return await ctx.fail('Dev Control is still starting. Try again in a minute.');
      if (!this.limiter.allow(interaction.user.id)) return await ctx.fail('You are doing that too fast. Wait a few seconds.');
      if (this.busy.has(lock)) return await ctx.fail('Your last click is still being handled.');
      this.busy.add(lock);
      try {
        await run(ctx);
      } finally {
        this.busy.delete(lock);
      }
    } catch (error) {
      await this.explain(ctx, label, error);
    }
  }

  private async explain(ctx: Ctx, label: string, error: unknown): Promise<void> {
    let text: string;
    if (error instanceof UserError) {
      text = error.message;
      if (error instanceof Denied) {
        await this.audit.record({
          actorId: ctx.actor.id,
          actorName: ctx.actor.name,
          action: 'Attempt denied',
          targetName: label,
          reason: error.message,
          channel: 'permission_log',
          level: 'warn',
        });
      }
    } else if (error instanceof DiscordAPIError && error.code === Codes.UnknownInteraction) {
      log.warn(`Discord took too long to deliver ${label}. The user can try again.`);
      return;
    } else if (error instanceof DiscordAPIError && error.code === Codes.MissingPermissions) {
      text = BOT_ROLE_TOO_LOW;
    } else {
      const reference = randomBytes(3).toString('hex');
      log.error(`${label} failed (reference ${reference})`, error);
      this.sink.push('bot_errors', { title: 'Something failed', level: 'error', lines: [['Where', label], ['Reference', reference], ['Error', describeError(error)]] });
      text = `Something went wrong and nothing else was changed. Tell an Owner this reference: ${reference}`;
    }
    await ctx.fail(text).catch(() => undefined);
  }
}
