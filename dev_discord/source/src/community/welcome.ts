import {
  ActionRowBuilder,
  AttachmentBuilder,
  StringSelectMenuBuilder,
  type ButtonInteraction,
  type GuildMember,
  type StringSelectMenuInteraction,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import { NOTIFY_TEXT } from '../config/community';
import type { Config } from '../config/config';
import { describeError, log } from '../core/log';
import { UserError, type NotifyRoleKey, type RoleKey } from '../core/types';
import { md, RateLimiter } from '../core/util';
import { Denied, type Ctx, type Router } from '../discord/router';
import { post } from '../discord/tell';
import { embed } from '../setup/panels';
import { PICKED_ROLES, ROLE_ABOUT } from '../setup/plan';
import type { Registry } from '../setup/registry';
import { displayName } from './careers';

export class WelcomeService {
  makeCard: (name: string, count: number) => Promise<Buffer | null> = async () => null;
  private readonly cards = new RateLimiter(8, 60_000);

  constructor(private readonly config: Config, private readonly registry: Registry, private readonly audit: Audit) {}

  register(router: Router): void {
    router.component('verify:accept', (ctx) => this.verify(ctx));
    router.component('roles:open', (ctx) => this.openPicker(ctx));
    router.component('roles:set', (ctx) => this.setPicked(ctx));
  }

  private async verify(ctx: Ctx<ButtonInteraction>): Promise<void> {
    await ctx.defer();
    const verified = this.registry.roleId('verified');
    const unverified = this.registry.roleId('unverified');
    const { member } = ctx.actor;
    if (!verified || !member.guild.roles.cache.has(verified)) throw new UserError('The Verified Member role was deleted. Please tell an Owner.');
    if (member.roles.cache.has(verified)) {
      await ctx.reply('Already verified', `You have full access already.\n\n${this.nextSteps()}`);
      return;
    }
    await member.roles.add(verified, 'Accepted the rules');
    if (unverified && member.roles.cache.has(unverified)) await member.roles.remove(unverified, 'Accepted the rules');
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Verified', channel: 'join_log' });
    await ctx.reply('Welcome', `You are verified. The rest of the server is open to you now.\n\n${this.nextSteps()}`);
    await this.greet(member).catch((error) => log.warn(`A welcome message was not posted: ${describeError(error)}`));
  }

  private nextSteps(): string {
    const steps = (
      [
        ['choose_roles', 'Pick which news you want in'],
        ['guide', 'Find your way around in'],
        ['how_to_join', 'Get into the game with'],
        ['general', 'Say hello in'],
      ] as const
    ).flatMap(([key, text]) => {
      const id = this.registry.channelId(key);
      return id ? [`${text} <#${id}>`] : [];
    });
    return steps.length ? `**What next?**\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : '';
  }

  private async greet(member: GuildMember): Promise<void> {
    if (!this.config.community.welcomeCard.enabled || !this.cards.allow('all')) return;
    const { guild } = member;
    const file = await this.makeCard(displayName(member), guild.memberCount).catch((error) => {
      log.warn(`The welcome picture could not be made, so a plain message is used: ${describeError(error)}`);
      return null;
    });
    const main = embed(this.config, `Welcome, ${md(displayName(member), 80)}`, `<@${member.id}> just joined ${md(this.config.branding.serverName, 80)}. Say hello!`);
    if (file) main.setImage('attachment://welcome.png');
    await post(guild, this.registry, 'general', { embeds: [main], files: file ? [new AttachmentBuilder(file, { name: 'welcome.png' })] : [] });
  }

  private picked(ctx: Ctx): { key: RoleKey; id: string; name: string; about: string; held: boolean }[] {
    const { member } = ctx.actor;
    return PICKED_ROLES.flatMap((key) => {
      const id = this.registry.roleId(key);
      if (!id || !member.guild.roles.cache.has(id)) return [];
      return [{ key, id, name: this.config.roles[key].name, about: NOTIFY_TEXT[key as NotifyRoleKey] ?? ROLE_ABOUT[key] ?? '', held: member.roles.cache.has(id) }];
    });
  }

  private menu(options: { key: RoleKey; name: string; about: string; held: boolean }[]): ActionRowBuilder<StringSelectMenuBuilder> {
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('dd:roles:set')
        .setPlaceholder('Choose your roles')
        .setMinValues(0)
        .setMaxValues(options.length)
        .addOptions(options.map((o) => ({ label: o.name.slice(0, 100), value: o.key, description: o.about.slice(0, 100) || undefined, default: o.held }))),
    );
  }

  private check(ctx: Ctx): void {
    if (!ctx.actor.rank && !ctx.actor.roles.includes('verified')) throw new Denied('Verify first, then you can choose roles.');
  }

  private async openPicker(ctx: Ctx<ButtonInteraction>): Promise<void> {
    await ctx.defer();
    this.check(ctx);
    const options = this.picked(ctx);
    if (!options.length) throw new UserError('These roles were deleted. An Owner can run /setup repair.');
    await ctx.reply('Choose your roles', 'Tick what you want and close the menu. Anything you leave unticked is removed.', { components: [this.menu(options)] });
  }

  private async setPicked(ctx: Ctx<StringSelectMenuInteraction>): Promise<void> {
    await ctx.interaction.deferUpdate();
    this.check(ctx);
    const options = this.picked(ctx);
    const wanted = new Set(ctx.interaction.values);
    const { member } = ctx.actor;
    const add = options.filter((o) => wanted.has(o.key) && !o.held);
    const remove = options.filter((o) => !wanted.has(o.key) && o.held);
    if (add.length) await member.roles.add(add.map((o) => o.id), 'Chosen by the member');
    if (remove.length) await member.roles.remove(remove.map((o) => o.id), 'Chosen by the member');
    const now = options.filter((o) => wanted.has(o.key));
    await ctx.reply('Saved', now.length ? `You have: ${now.map((o) => `<@&${o.id}>`).join(', ')}` : 'You have none of these roles now.', { components: [this.menu(options.map((o) => ({ ...o, held: wanted.has(o.key) })))] });
  }
}
