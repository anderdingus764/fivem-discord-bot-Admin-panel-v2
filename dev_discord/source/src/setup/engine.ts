import {
  ChannelType,
  DiscordAPIError,
  type EmbedBuilder,
  OverwriteType,
  PermissionFlagsBits as P,
  PermissionsBitField,
  RESTJSONErrorCodes as Codes,
  SnowflakeUtil,
  type Guild,
  type GuildChannelEditOptions,
  type OverwriteData,
  type Role,
  type TextChannel,
  type VoiceChannel,
} from 'discord.js';
import type { Config } from '../config/config';
import { describeError, log } from '../core/log';
import { ROLE_KEYS, UserError, type ChannelKey, type RoleKey } from '../core/types';
import { sleep } from '../core/util';
import { hashPanel, panelsFor, type PanelContext, type PanelPlan } from './panels';
import {
  BOT_CHANNEL_ALLOW,
  BOT_PERMISSIONS,
  BOT_THREAD_ALLOW,
  CATEGORY_PLAN,
  channelName,
  CHANNELS,
  EARLIER_ORDER,
  HOISTED,
  isOurName,
  layoutFor,
  rolesFor,
  sameName,
  THREAD_FLAGS,
  V1_ROLE_COLORS,
  type Access,
  type BotPermission,
  type CategoryPlan,
  type ChannelPlan,
} from './plan';
import type { ObjectKind, Registry } from './registry';

export interface SetupResult {
  complete: boolean;
  created: string[];
  adopted: string[];
  existing: number;
  missing: string[];
  hidden: string[];
}

export type SetupMode = 'run' | 'repair';

export interface RestyleResult {
  changed: string[];
  kept: string[];
  refused: string[];
}

const V1_ROLE_ORDER: RoleKey[] = ['owner', 'senior_admin', 'admin', 'moderator', 'helper', 'developer', 'police', 'ems', 'on_duty', 'verified', 'unverified'];
const toNumber = (color: string): number => parseInt(color.slice(1), 16);

export class SetupBlocked extends UserError {}

type Presence = 'ok' | 'hidden' | 'missing';
const REASON = 'Dev Control setup';
const CLOCK_SKEW_MS = 120_000;
const CREATE_ATTEMPTS = 4;
const NORMAL_RETRIES = 2;
const ROLE_LIMIT = 250;
const CHANNEL_LIMIT = 500;

export async function sendOnce<T>(guild: Guild, create: () => Promise<T>): Promise<T> {
  const options = guild.client.rest.options;
  options.retries = 0;
  try {
    return await create();
  } finally {
    options.retries = NORMAL_RETRIES;
  }
}

export const refusedByDiscord = (error: unknown): boolean => error instanceof DiscordAPIError && Number(error.status) < 500;

export class SetupEngine {
  private running = false;
  private visible = new Set<string>();
  private readonly layout: CategoryPlan[];
  private readonly roleKeys: RoleKey[];
  private readonly panelList: PanelPlan[];

  constructor(private readonly registry: Registry, private readonly config: Config) {
    this.layout = layoutFor(config);
    this.roleKeys = rolesFor(config);
    this.panelList = panelsFor(config);
  }

  get busy(): boolean {
    return this.running;
  }

  checkAccess(guild: Guild): string[] {
    const me = guild.members.me;
    if (!me) return ['The bot could not read its own membership. Restart dev_discord.'];
    const problems: string[] = [];
    const lacking = BOT_PERMISSIONS.filter((p) => !p.optional && !me.permissions.has(p.flag)).map((p) => p.name);
    if (lacking.length) {
      problems.push(
        `The bot is missing these permissions: ${lacking.join(', ')}. Open the invite link from the console again and authorize it, or turn them on for the bot's role in Server Settings > Roles.`,
      );
    }
    const above = this.managedRoles(guild).filter((r) => r.role.comparePositionTo(me.roles.highest) >= 0);
    if (above.length) {
      const top = above.sort((a, b) => b.role.comparePositionTo(a.role))[0]!.role.name;
      problems.push(
        `The bot's role is too low. In Discord open Server Settings > Roles, then drag "${me.roles.highest.name}" above "${top}" and save.`,
      );
    }
    return problems;
  }

  optionalLacking(guild: Guild): BotPermission[] {
    return BOT_PERMISSIONS.filter((p) => p.optional && !guild.members.me?.permissions.has(p.flag));
  }

  private checkLimits(guild: Guild): string[] {
    const missing = (key: string): boolean => this.registry.get(key)?.state !== 'created';
    const roles = this.roleKeys.filter((key) => missing(`role.${key}`)).length;
    const channels = this.layout.reduce((n, c) => n + (missing(`category.${c.key}`) ? 1 : 0) + c.channels.filter((x) => !x.legacy && missing(`channel.${x.key}`)).length, 0);
    const haveRoles = guild.roles.cache.size;
    const haveChannels = guild.channels.cache.filter((c) => !c.isThread()).size;
    const tooMany = (what: string, have: number, more: number, limit: number): string =>
      `This Discord has ${have} ${what} and setup needs ${more} more, but Discord allows ${limit}. Delete ${what} you do not use, or leave out departments under layout.skip in config/config.js. Nothing was created.`;
    return [
      ...(roles && haveRoles + roles > ROLE_LIMIT ? [tooMany('roles', haveRoles, roles, ROLE_LIMIT)] : []),
      ...(channels && haveChannels + channels > CHANNEL_LIMIT ? [tooMany('channels', haveChannels, channels, CHANNEL_LIMIT)] : []),
    ];
  }

  private managedRoles(guild: Guild): { key: RoleKey; role: Role }[] {
    return ROLE_KEYS.flatMap((key) => {
      const role = guild.roles.cache.get(this.registry.roleId(key) ?? '');
      return role ? [{ key, role }] : [];
    });
  }

  async preview(guild: Guild): Promise<{ create: string[]; missing: string[]; existing: number; problems: string[] }> {
    const create: string[] = [];
    const missing: string[] = [];
    let existing = 0;
    const note = (label: string, key: string, presence: Presence | null): void => {
      if (this.registry.get(key)?.state !== 'created') create.push(label);
      else if (presence === 'missing') missing.push(label);
      else existing++;
    };
    await guild.roles.fetch();
    await this.refreshChannels(guild);
    for (const key of this.roleKeys) {
      const id = this.registry.roleId(key);
      note(`Role: ${this.config.roles[key].name}`, `role.${key}`, id ? (guild.roles.cache.has(id) ? 'ok' : 'missing') : null);
    }
    for (const category of this.layout) {
      const id = this.registry.categoryId(category.key);
      note(`Category: ${category.name}`, `category.${category.key}`, id ? await this.channelPresence(guild, id) : null);
      for (const channel of category.channels) {
        const cid = this.registry.channelId(channel.key);
        if (channel.legacy && !(cid && guild.channels.cache.has(cid))) continue;
        note(`Channel: ${channel.name}`, `channel.${channel.key}`, cid ? await this.channelPresence(guild, cid) : null);
      }
    }
    for (const panel of this.panelList) {
      const id = this.registry.messageId(panel.key);
      if (panel.legacy && !id) continue;
      note(`Panel: ${panel.key}`, `message.${panel.key}`, id ? await this.panelPresence(guild, panel.channel, id) : null);
    }
    return { create, missing, existing, problems: [...this.checkAccess(guild), ...this.checkLimits(guild)] };
  }

  async run(guild: Guild, mode: SetupMode): Promise<SetupResult> {
    if (this.running) throw new UserError('Setup is already running. Wait for it to finish.');
    this.running = true;
    const result: SetupResult = { complete: false, created: [], adopted: [], existing: 0, missing: [], hidden: [] };
    try {
      const blocked = [...this.checkAccess(guild), ...this.checkLimits(guild)];
      if (blocked.length) throw new SetupBlocked(blocked.join('\n'));
      const since = await this.registry.stepTime('complete');
      const firstRun = since === 0;
      await this.registry.saveStep('last_run', 'running');

      await this.roles(guild, mode, result);
      const newRoles = this.roleKeys.filter((key) => this.registry.isNewSince(`role.${key}`, since));
      if (newRoles.length) {
        await guild.roles.fetch();
        const low = this.checkAccess(guild);
        if (low.length) throw new SetupBlocked(low.join('\n'));
      }
      if (!firstRun) await this.orderRoles(guild, newRoles);
      else if (!(await this.registry.stepTime('role_order'))) await this.orderRoles(guild, 'all');
      await this.registry.saveStep('role_order', 'done');
      await this.giveOwnerRole(guild);
      await this.channels(guild, mode, result);
      if (!firstRun && newRoles.length) await this.restoreRoleAccess(guild, newRoles);
      await this.arrange(guild, (key) => this.registry.isNewSince(key, since));
      await this.panels(guild, mode, result);

      result.complete = result.missing.length === 0;
      await this.registry.saveStep('complete', 'done');
      await this.registry.saveStep('last_run', 'done');
      return result;
    } catch (error) {
      await this.registry.saveStep('last_run', 'failed').catch(() => undefined);
      throw error;
    } finally {
      this.running = false;
    }
  }

  private async ensure(
    guild: Guild,
    key: string,
    kind: ObjectKind,
    label: string,
    mode: SetupMode,
    result: SetupResult,
    steps: {
      presence: (id: string) => Promise<Presence>;
      adopt: (requestedAt: number) => Promise<string | null>;
      create: () => Promise<string>;
      hash?: string;
    },
  ): Promise<{ id: string | null; isNew: boolean }> {
    const saved = this.registry.get(key);
    if (saved?.state === 'created' && saved.discordId) {
      const presence = await steps.presence(saved.discordId);
      if (presence !== 'missing') {
        if (presence === 'hidden') result.hidden.push(label);
        else result.existing++;
        return { id: saved.discordId, isNew: false };
      }
      if (mode === 'run') {
        result.missing.push(label);
        return { id: null, isNew: false };
      }
    }
    const adopt = async (since: number): Promise<string | null> => {
      const found = await steps.adopt(since - CLOCK_SKEW_MS);
      if (!found) return null;
      await this.registry.markCreated(key, found, steps.hash ?? null);
      result.adopted.push(label);
      return found;
    };
    const resuming = saved?.state === 'pending';
    const requestedAt = resuming ? saved.requestedAt : Date.now();
    if (resuming) {
      const found = await adopt(requestedAt);
      if (found) return { id: found, isNew: true };
    } else {
      await this.registry.markPending(key, kind);
    }
    for (let attempt = 1; ; attempt++) {
      try {
        const id = await sendOnce(guild, steps.create);
        await this.registry.markCreated(key, id, steps.hash ?? null);
        result.created.push(label);
        log.info(`Setup: created ${label}.`);
        return { id, isNew: true };
      } catch (error) {
        if (refusedByDiscord(error) || attempt >= CREATE_ATTEMPTS) throw error;
        await sleep(attempt * 1500);
        const found = await adopt(requestedAt);
        if (found) return { id: found, isNew: true };
      }
    }
  }

  private look(guild: Guild, key: RoleKey) {
    const { color, color2, icon } = this.config.roles[key];
    const gradient = color2 !== '' && guild.features.includes('ENHANCED_ROLE_COLORS');
    const withIcon = icon !== '' && guild.features.includes('ROLE_ICONS');
    return {
      colors: { primaryColor: toNumber(color), ...(gradient ? { secondaryColor: toNumber(color2) } : {}) },
      ...(withIcon ? { unicodeEmoji: icon } : {}),
    };
  }

  private async createRole(guild: Guild, key: RoleKey): Promise<string> {
    const basic = { name: this.config.roles[key].name, permissions: 0n, hoist: HOISTED.has(key), mentionable: false, reason: REASON };
    const look = this.look(guild, key);
    try {
      return (await guild.roles.create({ ...basic, ...look })).id;
    } catch (error) {
      const extras = 'unicodeEmoji' in look || 'secondaryColor' in look.colors;
      if (!extras || !(error instanceof DiscordAPIError) || Number(error.status) !== 400) throw error;
      return (await guild.roles.create({ ...basic, colors: { primaryColor: look.colors.primaryColor } })).id;
    }
  }

  private async roles(guild: Guild, mode: SetupMode, result: SetupResult): Promise<void> {
    await guild.roles.fetch();
    for (const key of this.roleKeys) {
      const { name } = this.config.roles[key];
      await this.ensure(guild, `role.${key}`, 'role', `Role: ${name}`, mode, result, {
        presence: async (id) => (guild.roles.cache.has(id) ? 'ok' : 'missing'),
        adopt: async (since) =>
          (await guild.roles.fetch()).find(
            (r) => r.name === name && r.permissions.bitfield === 0n && !r.managed && r.createdTimestamp >= since && !this.registry.roleKey(r.id),
          )?.id ?? null,
        create: () => this.createRole(guild, key),
      });
    }
  }

  private async orderRoles(guild: Guild, which: 'all' | RoleKey[]): Promise<void> {
    if (which !== 'all' && which.length === 0) return;
    const ladder: RoleKey[] = ROLE_KEYS.filter((k) => k !== 'on_duty');
    await guild.roles.fetch();
    const top = guild.members.me!.roles.highest;
    const current = [...guild.roles.cache.values()]
      .filter((r) => r.id !== guild.id && r.comparePositionTo(top) < 0)
      .sort((a, b) => a.comparePositionTo(b));
    let desired = [...current];

    if (which === 'all') {
      const ours = this.managedRoles(guild).map((m) => m.role.id).reverse();
      const known = new Set(ours);
      const byId = new Map(current.map((r) => [r.id, r]));
      let next = 0;
      desired = current.map((r) => (known.has(r.id) ? byId.get(ours[next++]!)! : r));
    } else {
      for (const key of [...ROLE_KEYS].filter((k) => which.includes(k))) {
        const role = desired.find((r) => r.id === this.registry.roleId(key));
        if (!role) continue;
        desired = desired.filter((r) => r !== role);
        const higher = ladder.slice(0, Math.max(0, ladder.indexOf(key))).reverse();
        const lower = ladder.slice(ladder.indexOf(key) + 1);
        const indexOf = (k: RoleKey): number => desired.findIndex((r) => r.id === this.registry.roleId(k));
        const above = higher.map(indexOf).find((i) => i >= 0);
        const below = lower.map(indexOf).find((i) => i >= 0);
        desired.splice(above ?? (below === undefined ? desired.length : below + 1), 0, role);
      }
    }
    const target = desired.map((role, i) => ({ role: role.id, position: i + 1 }));
    const moved = target.filter((c, i) => current[i]!.id !== c.role);
    if (!moved.length) return;
    const tidy = current.every((r, i) => r.rawPosition === i + 1);
    if (target.length >= top.rawPosition) {
      log.info("Discord roles share the bot's position. Keeping their existing order and continuing setup.");
      return;
    }
    await guild.roles.setPositions(tidy ? moved : target);
  }

  async giveOwnerRole(guild: Guild): Promise<void> {
    const roleId = this.registry.roleId('owner');
    if (!roleId || !guild.roles.cache.has(roleId)) return;
    const owner = await guild.members.fetch(guild.ownerId);
    if (!owner.roles.cache.has(roleId)) await owner.roles.add(roleId, 'Owner of this Discord server');
  }

  private async channels(guild: Guild, mode: SetupMode, result: SetupResult): Promise<void> {
    await this.refreshChannels(guild);
    for (const category of this.layout) {
      const { id: parent } = await this.ensure(guild, `category.${category.key}`, 'category', `Category: ${category.name}`, mode, result, {
        presence: (id) => this.channelPresence(guild, id),
        adopt: (since) => this.findChannel(guild, (name) => name === category.name, ChannelType.GuildCategory, since),
        create: async () =>
          (
            await guild.channels.create({
              name: category.name,
              type: ChannelType.GuildCategory,
              permissionOverwrites: this.overwrites(guild, category.access, false),
              reason: REASON,
            })
          ).id,
      });
      for (const channel of category.channels) {
        const type = channel.voice ? ChannelType.GuildVoice : ChannelType.GuildText;
        if (channel.legacy) {
          await this.keepLegacy(guild, channel, type, result);
          continue;
        }
        await this.ensure(guild, `channel.${channel.key}`, 'channel', `Channel: ${channel.name}`, mode, result, {
          presence: (id) => this.channelPresence(guild, id),
          adopt: (since) => this.findChannel(guild, (name) => isOurName(channel, name), type, since),
          create: async () =>
            (
              await guild.channels.create({
                name: channelName(this.config, channel),
                type,
                parent: parent ?? undefined,
                topic: channel.voice ? undefined : channel.topic,
                rateLimitPerUser: channel.slow,
                userLimit: channel.limit,
                permissionOverwrites: this.overwrites(guild, channel.access, channel.voice === true, channel.threads),
                reason: REASON,
              })
            ).id,
        });
      }
    }
  }

  private async keepLegacy(guild: Guild, channel: ChannelPlan, type: ChannelType, result: SetupResult): Promise<void> {
    const key = `channel.${channel.key}`;
    const saved = this.registry.get(key);
    if (!saved) return;
    if (saved.state === 'pending') {
      const found = await this.findChannel(guild, (name) => isOurName(channel, name), type, saved.requestedAt - CLOCK_SKEW_MS);
      if (!found) return;
      await this.registry.markCreated(key, found);
      result.adopted.push(`Channel: ${channel.name}`);
      return;
    }
    const presence = await this.channelPresence(guild, saved.discordId!);
    if (presence === 'ok') result.existing++;
    else if (presence === 'hidden') result.hidden.push(`Channel: ${channel.name}`);
  }

  private async arrange(guild: Guild, isNew: (key: string) => boolean, sortEarlier = false): Promise<{ moved: boolean; own: boolean }> {
    type Placed = { id: string; rawPosition: number; parentId: string | null; type: ChannelType };
    const all = [...(await guild.channels.fetch()).values()].filter((c) => c !== null) as unknown as Placed[];
    all.sort((a, b) => a.rawPosition - b.rawPosition || (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
    const ours = new Map<string, { key: string; order: number }>();
    for (const c of CATEGORY_PLAN) {
      for (const [key, id] of [[`category.${c.key}`, this.registry.categoryId(c.key)], ...c.channels.map((x) => [`channel.${x.key}`, this.registry.channelId(x.key)])]) {
        if (key && id) ours.set(id, { key, order: ours.size });
      }
    }
    const moves: { channel: string; position: number }[] = [];
    let own = false;
    const place = (group: Placed[]): void => {
      const mine = group.filter((c) => ours.has(c.id)).map((c) => ({ id: c.id, ...ours.get(c.id)! }));
      const wanted = [...mine].sort((a, b) => a.order - b.order);
      const older = mine.filter((c) => !isNew(c.key));
      const rising = (ranks: number[]): boolean => ranks.every((r, i) => i === 0 || ranks[i - 1]! < r);
      let after = group.map((c) => c.id);
      const planned = rising(older.map((c) => c.order));
      const earlier = rising(older.flatMap((c) => EARLIER_ORDER.get(c.key) ?? []));
      if (planned || (sortEarlier && earlier)) {
        if (!sortEarlier && older.length === mine.length) return;
        let next = 0;
        after = group.map((c) => (ours.has(c.id) ? wanted[next++]!.id : c.id));
      } else {
        own ||= sortEarlier;
        for (const c of wanted.filter((x) => isNew(x.key))) {
          after = after.filter((id) => id !== c.id);
          const present = wanted.filter((x) => after.includes(x.id));
          const lower = present.filter((x) => x.order < c.order);
          const above = (earlier ? lower.sort((a, b) => after.indexOf(a.id) - after.indexOf(b.id)) : lower).at(-1);
          const below = present.find((x) => x.order > c.order);
          after.splice(above ? after.indexOf(above.id) + 1 : below ? after.indexOf(below.id) : after.length, 0, c.id);
        }
      }
      if (after.some((id, i) => id !== group[i]!.id)) after.forEach((channel, position) => moves.push({ channel, position }));
    };
    place(all.filter((c) => c.type === ChannelType.GuildCategory));
    for (const parent of new Set(all.map((c) => c.parentId).filter((id) => id !== null))) {
      const children = all.filter((c) => c.parentId === parent);
      const isVoice = (c: Placed): boolean => c.type === ChannelType.GuildVoice || c.type === ChannelType.GuildStageVoice;
      place(children.filter((c) => !isVoice(c)));
      place(children.filter(isVoice));
    }
    if (!moves.length) return { moved: false, own };
    try {
      await guild.channels.setPositions(moves);
      return { moved: true, own };
    } catch (error) {
      if (!refusedByDiscord(error)) throw error;
      log.warn('Setup: Discord refused the new channel order. Everything works, but you may want to drag channels into place.');
      return { moved: false, own };
    }
  }

  oldNames(guild: Guild): number {
    const nameOf = (id: string | null): string | undefined => guild.channels.cache.get(id ?? '')?.name;
    const channels = this.layout.flatMap((c) => c.channels).filter((x) => {
      const name = nameOf(this.registry.channelId(x.key));
      return name !== undefined && isOurName(x, name) && !sameName(name, channelName(this.config, x));
    });
    const categories = this.layout.filter((c) => {
      const name = nameOf(this.registry.categoryId(c.key));
      return name !== undefined && name !== c.name && c.before!.includes(name);
    });
    return channels.length + categories.length;
  }

  async restyle(guild: Guild): Promise<RestyleResult> {
    if (this.running) throw new UserError('Setup is already running. Wait for it to finish.');
    this.running = true;
    const result: RestyleResult = { changed: [], kept: [], refused: [] };
    try {
      const blocked = this.checkAccess(guild);
      if (blocked.length) throw new SetupBlocked(blocked.join('\n'));
      await this.restyleRoles(guild, result);
      await this.refreshChannels(guild);
      for (const category of this.layout) await this.restyleCategory(guild, category, result);
      const moved = new Set<string>();
      for (const category of this.layout) for (const channel of category.channels) await this.restyleChannel(guild, category, channel, moved, result);
      const order = await this.arrange(guild, (key) => moved.has(key), true);
      if (order.moved) result.changed.push('Channel order');
      if (order.own) result.kept.push('Channel order');
      return result;
    } finally {
      this.running = false;
    }
  }

  private async restyleRoles(guild: Guild, result: RestyleResult): Promise<void> {
    await guild.roles.fetch();
    for (const { key, role } of this.managedRoles(guild)) {
      const look = this.look(guild, key);
      const second = look.colors.secondaryColor ?? null;
      const icon = look.unicodeEmoji ?? null;
      const now = { first: role.colors.primaryColor, second: role.colors.secondaryColor ?? null, icon: role.unicodeEmoji ?? null };
      if (now.first === look.colors.primaryColor && now.second === second && now.icon === icon) continue;
      const v1 = V1_ROLE_COLORS[key];
      const ours = now.first === look.colors.primaryColor || (v1 !== undefined && now.first === toNumber(v1));
      if (!ours || (now.second !== null && now.second !== second) || (now.icon !== null && now.icon !== icon)) {
        result.kept.push(`Color of ${role.name}`);
        continue;
      }
      await this.attempt(`Role: ${role.name}`, result, () => role.edit({ ...look, reason: REASON }));
    }
    const actual = this.managedRoles(guild)
      .sort((a, b) => b.role.comparePositionTo(a.role))
      .map((m) => m.key);
    const follows = (order: readonly RoleKey[]): boolean => {
      const found = actual.filter((k) => order.includes(k));
      return order.filter((k) => found.includes(k)).every((k, i) => k === found[i]);
    };
    if (follows(ROLE_KEYS)) return;
    if (follows(V1_ROLE_ORDER)) {
      await this.orderRoles(guild, 'all');
      result.changed.push('Role order');
    } else result.kept.push('Role order');
  }

  private async restyleCategory(guild: Guild, plan: CategoryPlan, result: RestyleResult): Promise<void> {
    const category = guild.channels.cache.get(this.registry.categoryId(plan.key) ?? '');
    if (category?.type !== ChannelType.GuildCategory || category.name === plan.name) return;
    if (!plan.before!.includes(category.name)) result.kept.push(`Name of ${category.name}`);
    else await this.attempt(`Category: ${category.name} is now ${plan.name}`, result, () => category.edit({ name: plan.name, reason: REASON }));
  }

  private async restyleChannel(guild: Guild, category: CategoryPlan, plan: ChannelPlan, moved: Set<string>, result: RestyleResult): Promise<void> {
    const { key } = plan;
    const channel = guild.channels.cache.get(this.registry.channelId(key) ?? '');
    if (channel?.type !== ChannelType.GuildText && channel?.type !== ChannelType.GuildVoice) return;
    const edit: GuildChannelEditOptions = {};
    const name = channelName(this.config, plan);
    if (!isOurName(plan, channel.name)) result.kept.push(`Name of ${channel.name}`);
    else if (!sameName(channel.name, name)) edit.name = name;

    if (channel.type === ChannelType.GuildText && plan.topic) {
      const topic = channel.topic || null;
      if (topic === null || (topic !== plan.topic && plan.before?.topics?.includes(topic))) {
        edit.topic = plan.topic;
        if (plan.slow && !channel.rateLimitPerUser) edit.rateLimitPerUser = plan.slow;
      } else if (topic !== plan.topic) result.kept.push(`Topic of ${channel.name}`);
    }

    const from = (plan.before?.categories ?? []).map((k) => this.registry.categoryId(k));
    const to = this.registry.categoryId(category.key);
    if (to && channel.parentId !== null && from.includes(channel.parentId) && guild.channels.cache.has(to)) {
      edit.parent = to;
      moved.add(`channel.${key}`);
    }

    const guarded = this.withThreadGuard(guild, channel, plan.access);
    if (guarded) edit.permissionOverwrites = guarded;
    if (!Object.keys(edit).length) return;
    const refused = result.refused.length;
    await this.attempt(`Channel: ${plan.name}`, result, () => channel.edit({ ...edit, reason: REASON }));
    if (result.refused.length > refused) moved.delete(`channel.${key}`);
  }

  private async attempt(label: string, result: RestyleResult, change: () => Promise<unknown>): Promise<void> {
    try {
      await change();
      result.changed.push(label);
    } catch (error) {
      if (!refusedByDiscord(error)) throw error;
      result.refused.push(label);
      log.warn(`Restyle: Discord refused to change ${label}: ${describeError(error)}`);
    }
  }

  private withThreadGuard(guild: Guild, channel: TextChannel | VoiceChannel, access: Access): OverwriteData[] | null {
    if (channel.type !== ChannelType.GuildText) return null;
    const list = channel.permissionOverwrites.cache.map((o) => ({ id: o.id, type: o.type, allow: o.allow.bitfield, deny: o.deny.bitfield }));
    const holds = guild.members.me!.permissions.bitfield;
    if (list.some((o) => ((o.allow | o.deny) & ~holds) !== 0n)) return null;
    const block = this.threadBlock(guild).reduce((sum, bit) => sum | bit, 0n);
    let changed = false;
    for (const planned of this.overwrites(guild, access, false)) {
      const entry = list.find((o) => o.id === planned.id);
      if (!entry || !(new PermissionsBitField(planned.deny ?? []).bitfield & block)) continue;
      const add = block & ~entry.allow & ~entry.deny;
      if (!add) continue;
      entry.deny |= add;
      changed = true;
    }
    return changed ? list : null;
  }

  private threadBlock(guild: Guild): bigint[] {
    return THREAD_FLAGS.filter((bit) => guild.members.me?.permissions.has(bit));
  }

  private async restoreRoleAccess(guild: Guild, roles: RoleKey[]): Promise<void> {
    const ids = new Set(roles.map((k) => this.registry.roleId(k)));
    const targets = this.layout.flatMap((c) => [
      { id: this.registry.categoryId(c.key), access: c.access, voice: false },
      ...c.channels.map((x) => ({ id: this.registry.channelId(x.key), access: x.access, voice: x.voice === true })),
    ]);
    for (const target of targets) {
      const channel = target.id ? guild.channels.cache.get(target.id) : null;
      if (!channel || !('permissionOverwrites' in channel)) continue;
      for (const o of this.overwrites(guild, target.access, target.voice)) {
        if (!ids.has(o.id as string) || channel.permissionOverwrites.cache.has(o.id as string)) continue;
        const options: Record<string, boolean> = {};
        for (const name of new PermissionsBitField(o.allow ?? []).toArray()) options[name] = true;
        for (const name of new PermissionsBitField(o.deny ?? []).toArray()) options[name] = false;
        await channel.permissionOverwrites.create(o.id as string, options, { type: OverwriteType.Role, reason: REASON });
      }
    }
  }

  private async refreshChannels(guild: Guild): Promise<void> {
    this.visible = new Set((await guild.channels.fetch()).keys());
  }

  overwrites(guild: Guild, access: Access, voice: boolean, threads = false): OverwriteData[] {
    const speak = voice ? [P.Connect] : [P.SendMessages];
    const quiet = voice ? speak : [...speak, ...this.threadBlock(guild)];
    const isPublic = access.view === 'everyone';
    const list: OverwriteData[] = [
      {
        id: guild.id,
        type: OverwriteType.Role,
        allow: isPublic ? [P.ViewChannel, P.ReadMessageHistory] : [],
        deny: isPublic ? quiet : [P.ViewChannel, ...speak],
      },
      {
        id: guild.client.user.id,
        type: OverwriteType.Member,
        allow: voice ? [P.ViewChannel, P.Connect] : [...BOT_CHANNEL_ALLOW, ...(threads ? BOT_THREAD_ALLOW.filter((bit) => guild.members.me?.permissions.has(bit)) : [])],
      },
    ];
    const roles = access.view === 'everyone' ? access.write : [...new Set([...access.view, ...(voice ? [] : access.write)])];
    for (const key of roles) {
      const id = this.registry.roleId(key);
      if (!id || !guild.roles.cache.has(id)) continue;
      const writes = access.write.includes(key);
      const sees = access.view === 'everyone' || access.view.includes(key);
      list.push({
        id,
        type: OverwriteType.Role,
        allow: voice ? [P.ViewChannel, P.Connect] : [...(sees ? [P.ViewChannel, P.ReadMessageHistory] : []), ...(writes ? [P.SendMessages] : [])],
        deny: !voice && !writes ? quiet : [],
      });
    }
    return list;
  }

  private async findChannel(guild: Guild, matches: (name: string) => boolean, type: ChannelType, since: number): Promise<string | null> {
    const saved = (id: string): boolean =>
      CATEGORY_PLAN.some((c) => this.registry.categoryId(c.key) === id || c.channels.some((x) => this.registry.channelId(x.key) === id));
    await this.refreshChannels(guild);
    return guild.channels.cache.find((c) => matches(c.name) && c.type === type && SnowflakeUtil.timestampFrom(c.id) >= since && !saved(c.id))?.id ?? null;
  }

  private async channelPresence(guild: Guild, id: string): Promise<Presence> {
    if (this.visible.has(id)) return 'ok';
    try {
      return (await guild.channels.fetch(id, { force: true })) ? 'ok' : 'missing';
    } catch (error) {
      if (error instanceof DiscordAPIError && error.code === Codes.UnknownChannel) return 'missing';
      if (error instanceof DiscordAPIError && error.code === Codes.MissingAccess) return 'hidden';
      throw error;
    }
  }

  private textChannel(guild: Guild, id: string | null): TextChannel | null {
    const channel = id ? guild.channels.cache.get(id) : null;
    return channel?.type === ChannelType.GuildText ? channel : null;
  }

  private async panelPresence(guild: Guild, channelKey: any, messageId: string): Promise<Presence> {
    const channel = this.textChannel(guild, this.registry.channelId(channelKey));
    if (!channel) return 'missing';
    try {
      await channel.messages.fetch({ message: messageId, force: true, cache: false });
      return 'ok';
    } catch (error) {
      if (error instanceof DiscordAPIError && (error.code === Codes.UnknownMessage || error.code === Codes.UnknownChannel)) return 'missing';
      if (error instanceof DiscordAPIError && error.code === Codes.MissingAccess) return 'hidden';
      throw error;
    }
  }

  context(guild: Guild): PanelContext {
    const channelId = (key: ChannelKey): string | null => {
      const id = this.registry.channelId(key);
      return id && guild.channels.cache.has(id) ? id : null;
    };
    const names = new Map(this.layout.flatMap((c) => c.channels.map((x) => [x.key, x.name] as const)));
    return {
      serverIcon: guild.iconURL({ size: 256 }),
      has: (key) => channelId(key) !== null,
      channel: (key) => (channelId(key) ? `<#${channelId(key)}>` : `**${names.get(key) ?? CHANNELS.get(key)?.name ?? key}**`),
      url: (key) => (channelId(key) ? `https://discord.com/channels/${guild.id}/${channelId(key)}` : null),
      role: (key) => {
        const id = this.registry.roleId(key);
        return id && guild.roles.cache.has(id) ? `<@&${id}>` : `**${this.config.roles[key].name}**`;
      },
    };
  }

  private async panels(guild: Guild, mode: SetupMode, result: SetupResult): Promise<void> {
    const context = this.context(guild);
    for (const panel of this.panelList) {
      if (panel.legacy && !this.registry.get(`message.${panel.key}`)) continue;
      const channel = this.textChannel(guild, this.registry.channelId(panel.channel));
      const label = `Panel: ${panel.key}`;
      if (!channel) {
        result.missing.push(label);
        continue;
      }
      const payload = panel.build(this.config, context);
      const hash = hashPanel(payload);
      const title = (payload.embeds![0] as EmbedBuilder).data.title;
      const { id, isNew } = await this.ensure(guild, `message.${panel.key}`, 'message', label, mode, result, {
        hash,
        presence: (messageId) => this.panelPresence(guild, panel.channel, messageId),
        adopt: async (since) => {
          const recent = await channel.messages.fetch({ limit: 20, cache: false });
          return recent.find((m) => m.author.id === guild.client.user.id && m.createdTimestamp >= since && m.embeds[0]?.title === title)?.id ?? null;
        },
        create: async () => (await channel.send(payload)).id,
      });
      if (id && !isNew && !panel.live && this.registry.get(`message.${panel.key}`)?.contentHash !== hash) {
        await channel.messages.edit(id, payload as any);
        await this.registry.markCreated(`message.${panel.key}`, id, hash);
      }
    }
  }
}
