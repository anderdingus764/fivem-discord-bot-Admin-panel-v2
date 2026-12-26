import {
  ApplicationFlags,
  Client,
  DiscordAPIError,
  Events,
  GatewayCloseCodes,
  GatewayIntentBits,
  HTTPError,
  Options,
  Partials,
  REST,
  Routes,
  SimpleShardingStrategy,
  type Guild,
  type Interaction,
} from 'discord.js';
import { describeError, log } from '../core/log';
import { sleep, withTimeout } from '../core/util';
import { BOT_PERMISSION_BITS } from '../setup/plan';
import type { SelfCheck } from '../status/selfcheck';

export interface BotHooks {
  guildReady: (guild: Guild, first: boolean) => void;
  memberChanged: (discordId: string) => void;
  memberAdded: (discordId: string) => void;
  memberRemoved: (discordId: string) => void;
  managedRoleDeleted: () => void;
  interaction: (interaction: Interaction) => void;
}

class Blocked extends Error {
  constructor(readonly check: string, message: string, readonly fix: string) {
    super(message);
  }
}

const PROOF_MAX_AGE_MS = 100_000;

export class Bot {
  client: Client<true> | null = null;
  inviteUrl = '';
  private connected = false;
  private connectedAt = 0;
  private stopped = false;
  private announced = false;

  constructor(
    private readonly token: string,
    private readonly guildId: string,
    private readonly checks: SelfCheck,
    private readonly hooks: BotHooks,
  ) {}

  get guild(): Guild | null {
    const guild = this.client?.guilds.cache.get(this.guildId);
    return guild?.available ? guild : null;
  }

  lastProofAt(): number {
    const ping = this.client?.ws.shards.first()?.lastPingTimestamp ?? -1;
    return Math.max(this.connectedAt, ping);
  }

  healthy(): boolean {
    return this.connected && this.guild !== null && Date.now() - this.lastProofAt() < PROOF_MAX_AGE_MS;
  }

  start(): void {
    void this.connectLoop().catch((error) => log.error('The Discord connection loop stopped', error));
  }

  private async connectLoop(): Promise<void> {
    let delay = 5000;
    while (!this.stopped) {
      try {
        await this.connect();
        return;
      } catch (error) {
        await this.dropClient();
        if (error instanceof Blocked) {
          this.checks.fail(error.check, error.message, error.fix);
          this.checks.print();
          return;
        }
        const wait = Math.round(delay / 1000);
        this.checks.warn('Bot login', `Discord could not be reached: ${describeError(error)}`, `Nothing to do. Trying again in ${wait} seconds.`);
        log.warn(`Discord could not be reached (${describeError(error)}). Trying again in ${wait} seconds. The game server is not affected.`);
        await sleep(delay);
        delay = Math.min(delay * 2, 300_000);
      }
    }
  }

  private async connect(): Promise<void> {
    const rest = new REST({ version: '10', timeout: 15_000, retries: 1 }).setToken(this.token);
    let app: { id: string; name: string; flags?: number };
    try {
      app = (await rest.get(Routes.currentApplication())) as typeof app;
    } catch (error) {
      if ((error instanceof DiscordAPIError || error instanceof HTTPError) && error.status === 401) throw badToken();
      throw error;
    }
    this.checks.pass('Bot token', 'Discord accepted the token.');
    this.inviteUrl =
      `https://discord.com/oauth2/authorize?client_id=${app.id}&permissions=${BOT_PERMISSION_BITS}` +
      `&integration_type=0&scope=bot+applications.commands&guild_id=${this.guildId}&disable_guild_select=true`;

    const flags = app.flags ?? 0;
    if (!(flags & (ApplicationFlags.GatewayGuildMembers | ApplicationFlags.GatewayGuildMembersLimited))) throw missingIntent();
    this.checks.pass('Server Members intent', 'Turned on.');
    if (this.stopped) return;

    const client: Client = new Client({
      intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
      partials: [Partials.GuildMember],
      allowedMentions: { parse: [] },
      rest: { timeout: 20_000, retries: 2 },
      ws: {
        buildStrategy: (manager) => {
          const read = manager.options.retrieveSessionInfo;
          manager.options.retrieveSessionInfo = (id) => (this.client === client ? read(id) : new Promise(() => undefined));
          return new SimpleShardingStrategy(manager);
        },
      },
      makeCache: Options.cacheWithLimits({ ...Options.DefaultMakeCacheSettings, MessageManager: 0, ReactionManager: 0, PresenceManager: 0 }),
    });
    this.client = client as Client<true>;
    this.attach(client);
    const ready = new Promise<void>((resolve) => client.once(Events.ClientReady, () => resolve()));
    try {
      await withTimeout(client.login(this.token).then(() => ready), 90_000, 'Discord did not finish the login within 90 seconds');
    } catch (error) {
      const text = `${(error as any)?.code ?? ''} ${(error as any)?.message ?? ''}`;
      if (/TokenInvalid|4004/.test(text)) throw badToken();
      if (/disallowed intent|DisallowedIntents|4014/i.test(text)) throw missingIntent();
      throw error;
    }
    if (this.stopped) {
      await this.dropClient();
      return;
    }
    this.checks.pass('Bot login', `Online as ${client.user!.username}.`);
    this.findGuild();
  }

  private attach(client: Client): void {
    const live = (): boolean => !this.stopped && this.client === client;

    client.on(Events.ShardReady, () => {
      if (!live()) return;
      this.connected = true;
      this.connectedAt = Date.now();
    });
    client.on(Events.ShardResume, () => {
      if (!live()) return;
      this.connected = true;
      this.connectedAt = Date.now();
    });
    client.on(Events.ShardReconnecting, () => {
      if (!live() || !this.connected) return;
      this.connected = false;
      log.warn('The connection to Discord dropped. Reconnecting. The game server is not affected.');
    });
    client.on(Events.ShardDisconnect, (event) => {
      if (!live()) return;
      this.connected = false;
      if (event.code === GatewayCloseCodes.AuthenticationFailed) this.reportBlocked(badToken());
      else if (event.code === GatewayCloseCodes.DisallowedIntents) this.reportBlocked(missingIntent());
      else {
        log.warn(`Discord closed the connection (code ${event.code}). Connecting again.`);
        void this.dropClient().then(() => this.connectLoop());
      }
    });
    client.on(Events.ShardError, (error) => live() && log.warn(`Discord connection error: ${describeError(error)}`));
    client.on(Events.Error, (error) => live() && log.warn(`Discord error: ${describeError(error)}`));

    client.on(Events.GuildCreate, (guild) => {
      if (!live() || !client.isReady()) return;
      if (guild.id === this.guildId) this.findGuild();
      else if (client.guilds.cache.has(this.guildId)) void this.leave(guild);
      else this.findGuild();
    });
    client.on(Events.GuildAvailable, (guild) => {
      if (live() && client.isReady() && guild.id === this.guildId) this.hooks.guildReady(guild, false);
    });
    client.on(Events.GuildDelete, (guild) => {
      if (!live() || guild.id !== this.guildId) return;
      this.checks.fail('Discord server', 'The bot was removed from the Discord server.', `Invite it again: ${this.inviteUrl}`);
      log.error(`The bot was removed from the Discord server. Staff access ends when the outage limit is reached. Invite it again: ${this.inviteUrl}`);
    });

    client.on(Events.GuildMemberUpdate, (_before, member) => live() && member.guild.id === this.guildId && this.hooks.memberChanged(member.id));
    client.on(Events.GuildMemberAdd, (member) => live() && member.guild.id === this.guildId && this.hooks.memberAdded(member.id));
    client.on(Events.GuildMemberRemove, (member) => live() && member.guild.id === this.guildId && this.hooks.memberRemoved(member.id));
    client.on(Events.GuildRoleDelete, (role) => live() && role.guild.id === this.guildId && this.hooks.managedRoleDeleted());
    client.on(Events.InteractionCreate, (interaction) => live() && this.hooks.interaction(interaction));
  }

  private findGuild(): void {
    const client = this.client;
    if (!client) return;
    const wanted = client.guilds.cache.get(this.guildId);
    if (!wanted) {
      const others = [...client.guilds.cache.values()].map((g) => `"${g.name}" (${g.id})`);
      if (others.length) {
        this.checks.fail(
          'Discord server',
          `The bot is in ${others.slice(0, 3).join(', ')}, but server.cfg asks for ${this.guildId}.`,
          `If that server is the right one, put its ID in dev_discord_guild and restart. Otherwise invite the bot: ${this.inviteUrl}`,
        );
      } else {
        this.checks.warn('Discord server', 'The bot is online but has not been invited yet.', `Open this link and choose Authorize: ${this.inviteUrl}`);
      }
      if (!this.announced) this.checks.print();
      this.announced = true;
      return;
    }
    if (!wanted.available) return;
    for (const guild of client.guilds.cache.values()) {
      if (guild.id !== this.guildId) void this.leave(guild);
    }
    this.checks.pass('Discord server', `Connected to "${wanted.name}".`);
    this.hooks.guildReady(wanted, true);
  }

  private async leave(guild: Guild): Promise<void> {
    try {
      await guild.leave();
      log.info(`Left "${guild.name}" because dev_discord only works in the configured Discord server.`);
    } catch (error) {
      log.warn(`Could not leave "${guild.name}": ${describeError(error)}`);
    }
  }

  private reportBlocked(problem: Blocked): void {
    this.checks.fail(problem.check, problem.message, problem.fix);
    this.checks.print();
    void this.dropClient();
  }

  private async dropClient(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connected = false;
    if (!client) return;
    client.removeAllListeners();
    client.on(Events.Error, () => undefined);
    await client.destroy().catch(() => undefined);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.dropClient();
  }
}

function badToken(): Blocked {
  return new Blocked(
    'Bot token',
    'Discord rejected the bot token. The bot will not try again.',
    'Open discord.com/developers > your application > Bot > Reset Token, paste the new token into dev_discord_token in server.cfg, then restart the server.',
  );
}

function missingIntent(): Blocked {
  return new Blocked(
    'Server Members intent',
    'The Server Members intent is off, so the bot cannot see roles.',
    'Open discord.com/developers > your application > Bot, turn on "Server Members Intent", choose Save Changes, then restart dev_discord.',
  );
}
