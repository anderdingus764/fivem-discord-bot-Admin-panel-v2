import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  ModalBuilder,
  OverwriteType,
  PermissionFlagsBits as P,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type Guild,
  type MessageCreateOptions,
  type ModalSubmitInteraction,
  type TextChannel,
} from 'discord.js';
import type { Audit } from '../audit/audit';
import type { CareerService } from '../community/careers';
import type { Departments } from '../community/departments';
import type { MemberService } from '../community/members';
import { APPLICATION_TYPES, type ApplicationType, type Config } from '../config/config';
import { describeError, log } from '../core/log';
import { STAFF_RANKS, rankLevel, UserError, type ChannelKey, type DepartmentKey, type RoleKey } from '../core/types';
import { cleanText, discordTime, KeyedQueue, md, withTimeout } from '../core/util';
import type { Database } from '../database/db';
import type { Bot } from '../discord/bot';
import { Denied, type Actor, type Ctx, type Router } from '../discord/router';
import { tell, textChannel } from '../discord/tell';
import type { PermissionEngine } from '../permissions/engine';
import type { StaffService } from '../permissions/staff';
import { sendOnce, type SetupEngine } from '../setup/engine';
import { APPLICATION_PLACE, embed } from '../setup/panels';
import { leadRole } from '../setup/plan';
import type { Registry } from '../setup/registry';

interface Application {
  id: number;
  type: ApplicationType;
  applicant_id: string;
  applicant_name: string;
  answers: string;
  status: 'pending' | 'approved' | 'denied';
  message_id: string | null;
  reviewed_by: string | null;
  review_reason: string | null;
  interview_channel_id: string | null;
  interviewed_by: string | null;
  created_at: number;
}

const CITY_ROLE: Partial<Record<ApplicationType, RoleKey>> = { business: 'business_owner', gang: 'gang_leader' };
const REVIEW: ChannelKey = 'application_review';
const CATEGORY_LIMIT = 50;

export class ApplicationService {
  private readonly queue = new KeyedQueue();

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly bot: Bot,
    private readonly registry: Registry,
    private readonly setup: SetupEngine,
    private readonly staff: StaffService,
    private readonly permissions: PermissionEngine,
    private readonly departments: Departments,
    private readonly members: MemberService,
    private readonly careers: CareerService,
    private readonly audit: Audit,
  ) {}

  register(router: Router): void {
    router.component('app:start', (ctx, type) => this.start(ctx, type));
    router.component('app:submit', (ctx, type) => this.submit(ctx, type));
    router.component('app:interview', (ctx, id) => this.interview(ctx, id));
    router.component('app:approve', (ctx, id) => this.approve(ctx, id));
    router.component('app:deny', (ctx, id) => this.askReason(ctx, id));
    router.component('app:denying', (ctx, id) => this.deny(ctx, id));
  }

  private type(value: string): ApplicationType {
    const type = APPLICATION_TYPES.find((t) => t === value);
    if (!type) throw new UserError('That application type does not exist.');
    const { department } = APPLICATION_PLACE[type];
    if (department && !this.departments.isActive(department)) throw new UserError('This department is not hiring on this server.');
    return type;
  }

  private department(type: ApplicationType): DepartmentKey | null {
    return APPLICATION_PLACE[type].department;
  }

  private mayReview(actor: Actor, type: ApplicationType): boolean {
    const d = this.department(type);
    return rankLevel(actor.rank) >= rankLevel(this.config.minimumRank.applicationsReview) || (d !== null && this.departments.isCommand(actor, d));
  }

  private need(ctx: Ctx, type: ApplicationType): void {
    if (!this.mayReview(ctx.actor, type)) throw new Denied('You do not have permission to do this.');
  }

  private already(ctx: Ctx, type: ApplicationType): boolean {
    const d = this.department(type);
    if (type === 'staff') return ctx.actor.rank !== null;
    if (d) return this.members.find(ctx.actor.id, d) !== undefined;
    return ctx.actor.roles.includes(CITY_ROLE[type]!);
  }

  private async refusal(ctx: Ctx, type: ApplicationType): Promise<string | null> {
    const { label } = this.config.forms[type];
    if (this.already(ctx, type)) return this.department(type) ? `You are already on the ${label} roster.` : `You already have the ${label} role.`;
    const last = await this.db.one<Application & { reviewed_at: number }>(
      'SELECT status, reviewed_at FROM dev_discord_applications WHERE guild_id = ? AND applicant_id = ? AND type = ? ORDER BY id DESC LIMIT 1',
      [this.registry.guildId, ctx.actor.id, type],
    );
    if (last?.status === 'pending') return 'You already have an application waiting for a decision.';
    if (last?.status === 'denied') {
      const until = Number(last.reviewed_at) + this.config.applications.cooldownDays * 86_400_000;
      if (Date.now() < until) return `You can apply again ${discordTime(until)}.`;
    }
    return null;
  }

  private async start(ctx: Ctx<ButtonInteraction>, rawType: string): Promise<void> {
    const type = this.type(rawType);
    const refusal = await withTimeout(this.refusal(ctx, type), 1500, 'slow').catch(() => null);
    if (refusal) throw new UserError(refusal);
    const { label, questions } = this.config.forms[type];
    await ctx.interaction.showModal(
      new ModalBuilder()
        .setCustomId(`dd:app:submit:${type}`)
        .setTitle(`${label} application`.slice(0, 45))
        .addComponents(
          questions.map((question, i) =>
            new ActionRowBuilder<TextInputBuilder>().addComponents(
              new TextInputBuilder().setCustomId(`q${i}`).setLabel(question).setStyle(TextInputStyle.Paragraph).setMinLength(1).setMaxLength(700).setRequired(true),
            ),
          ),
        ),
    );
  }

  private async submit(ctx: Ctx<ModalSubmitInteraction>, rawType: string): Promise<void> {
    await ctx.defer();
    const type = this.type(rawType);
    const answers = this.config.forms[type].questions.map((question, i) => ({
      question,
      answer: ctx.interaction.fields.fields.has(`q${i}`) ? cleanText(ctx.interaction.fields.getTextInputValue(`q${i}`), 700) : '',
    }));
    if (answers.some((a) => !a.answer)) throw new UserError('Please answer every question. If the questions just changed, open the form again.');
    await this.queue.run(`user:${ctx.actor.id}`, async () => {
      const refusal = await this.refusal(ctx, type);
      if (refusal) throw new UserError(refusal);
      const id = await this.db.insert(
        `INSERT INTO dev_discord_applications (guild_id, type, applicant_id, applicant_name, answers, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
        [this.registry.guildId, type, ctx.actor.id, ctx.actor.name, JSON.stringify(answers), Date.now()],
      );
      await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Application sent', targetId: `application:${id}`, targetName: this.config.forms[type].label });
      await this.post(id).catch((error) => log.warn(`Application ${id} is saved but not posted yet: ${describeError(error)}. It will be posted automatically.`));
    });
    await ctx.reply('Application sent', 'Thank you. You will get a direct message when there is a decision or an interview, if your privacy settings allow it.');
  }

  private async load(rawId: string): Promise<Application> {
    const id = /^\d{1,9}$/.test(rawId) ? Number(rawId) : 0;
    const row = await this.db.one<Application>('SELECT * FROM dev_discord_applications WHERE id = ? AND guild_id = ?', [id, this.registry.guildId]);
    if (!row || !APPLICATION_TYPES.includes(row.type)) throw new UserError('That application does not exist.');
    return {
      ...row,
      id: Number(row.id),
      applicant_id: String(row.applicant_id),
      created_at: Number(row.created_at),
      message_id: row.message_id ? String(row.message_id) : null,
      interview_channel_id: row.interview_channel_id ? String(row.interview_channel_id) : null,
    };
  }

  private buttons(a: Application, interview: boolean): ActionRowBuilder<ButtonBuilder> {
    const row = new ActionRowBuilder<ButtonBuilder>();
    if (interview) row.addComponents(new ButtonBuilder().setCustomId(`dd:app:interview:${a.id}`).setLabel('Interview').setStyle(ButtonStyle.Primary));
    return row.addComponents(
      new ButtonBuilder().setCustomId(`dd:app:approve:${a.id}`).setLabel('Accept').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`dd:app:deny:${a.id}`).setLabel('Deny').setStyle(ButtonStyle.Danger),
    );
  }

  private render(a: Application): MessageCreateOptions {
    const answers = JSON.parse(a.answers) as { question: string; answer: string }[];
    const status = { pending: a.interview_channel_id ? 'Interview planned' : 'Waiting for a decision', approved: 'Accepted', denied: 'Denied' }[a.status];
    const main = embed(
      this.config,
      `${this.config.forms[a.type].label} application ${a.id}`,
      answers.map((x) => `**${md(x.question, 60)}**\n${md(x.answer, 700)}`).join('\n\n').slice(0, 4000),
    ).addFields(
      { name: 'Applicant', value: `<@${a.applicant_id}> (${md(a.applicant_name, 80)})`, inline: true },
      { name: 'Sent', value: discordTime(a.created_at), inline: true },
      { name: 'Status', value: a.reviewed_by ? `${status} by <@${a.reviewed_by}>` : status, inline: true },
    );
    if (a.interview_channel_id) main.addFields({ name: 'Interview', value: `<#${a.interview_channel_id}>${a.interviewed_by ? `, opened by <@${a.interviewed_by}>` : ''}` });
    if (a.review_reason) main.addFields({ name: 'Reason', value: md(a.review_reason, 900) });
    if (a.status !== 'pending') main.setColor(a.status === 'approved' ? 0x30a46c : 0xe5484d);
    return { embeds: [main], components: a.status === 'pending' ? [this.buttons(a, !a.interview_channel_id)] : [] };
  }

  private channel(type: ApplicationType): TextChannel | null {
    const d = this.department(type);
    const { guild } = this.bot;
    return (d ? textChannel(guild, this.registry, `${d}_command`) : null) ?? textChannel(guild, this.registry, REVIEW);
  }

  private async post(id: number): Promise<void> {
    const a = await this.load(String(id));
    const channel = this.channel(a.type);
    if (!channel) throw new Error('the reviews channel is missing');
    const message = await channel.send({ ...this.render(a), nonce: `dd-app-${id}`, enforceNonce: true });
    await this.db.update('UPDATE dev_discord_applications SET message_id = ? WHERE id = ?', [message.id, id]);
  }

  private async refresh(id: number): Promise<void> {
    const a = await this.load(String(id));
    if (!a.message_id) return;
    const places = new Set([this.channel(a.type), textChannel(this.bot.guild, this.registry, REVIEW)]);
    let last: unknown = null;
    for (const channel of places) {
      if (!channel) continue;
      try {
        await channel.messages.edit(a.message_id, this.render(a) as any);
        return;
      } catch (error) {
        last ??= error;
      }
    }
    if (last) log.warn(`Application ${id} was not updated in Discord: ${describeError(last)}`);
  }

  async recover(): Promise<void> {
    const rows = await this.db.query("SELECT id FROM dev_discord_applications WHERE guild_id = ? AND status = 'pending' AND message_id IS NULL", [this.registry.guildId]);
    for (const row of rows) await this.post(Number(row.id));
  }

  private reviewable(ctx: Ctx, a: Application): void {
    this.need(ctx, a.type);
    if (a.applicant_id === ctx.actor.id) throw new Denied('You cannot review your own application.');
    if (a.status !== 'pending') throw new UserError('Someone already decided on this application.');
  }

  private reviewers(type: ApplicationType): RoleKey[] {
    const d = this.department(type);
    return [...(d ? [leadRole(d)] : []), ...STAFF_RANKS.filter((r) => rankLevel(r) >= rankLevel(this.config.minimumRank.applicationsReview))];
  }

  private async interview(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    await ctx.defer();
    const link = await this.queue.run(`app:${rawId}`, async () => {
      const a = await this.load(rawId);
      this.reviewable(ctx, a);
      const { guild } = ctx.actor.member;
      if (a.interview_channel_id && guild.channels.cache.has(a.interview_channel_id)) throw new UserError(`The interview is already open: <#${a.interview_channel_id}>`);
      const applicant = await this.staff.member(guild, a.applicant_id);
      const name = `interview-${String(a.id).padStart(4, '0')}`;
      const topic = `Interview for application ${a.id}`;
      const overwrites = this.setup.overwrites(guild, { view: this.reviewers(a.type), write: this.reviewers(a.type) }, false);
      overwrites.push({ id: applicant.id, type: OverwriteType.Member, allow: [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles] });
      const known = guild.channels.cache.find((c): c is TextChannel => c.type === ChannelType.GuildText && c.name === name && c.topic === topic);
      const channel = known ?? (await sendOnce(guild, () => guild.channels.create({ name, type: ChannelType.GuildText, parent: this.parent(guild), topic, permissionOverwrites: overwrites, reason: `${topic}, by ${ctx.actor.name}` })));
      await this.db.update('UPDATE dev_discord_applications SET interview_channel_id = ?, interviewed_by = ?, interview_at = ? WHERE id = ?', [channel.id, ctx.actor.id, Date.now(), a.id]);
      const { label } = this.config.forms[a.type];
      await channel.send({
        content: `<@${a.applicant_id}>`,
        allowedMentions: { users: [a.applicant_id] },
        embeds: [
          embed(this.config, `${label} interview`, `Hello <@${a.applicant_id}>. <@${ctx.actor.id}> would like to talk about your application.`).addFields(
            { name: 'What happens now', value: 'Agree on a time here, or answer the questions in this channel. Only you and the people who decide can read it.' },
            { name: 'For the reviewers', value: 'Use the buttons when you are done. The applicant gets a message with the decision.' },
          ),
        ],
        components: [this.buttons(a, false)],
      });
      await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Interview opened', targetId: a.applicant_id, targetName: a.applicant_name, after: label });
      await tell(this.config, guild, a.applicant_id, `You are invited to an interview for your ${label} application: <#${channel.id}>`);
      return channel.id;
    });
    await this.refresh(Number(rawId));
    await ctx.reply('Interview opened', `The private channel is ready: <#${link}>`);
  }

  private parent(guild: Guild): string | undefined {
    const category = guild.channels.cache.get(this.registry.categoryId('tickets') ?? '');
    return category?.type === ChannelType.GuildCategory && category.children.cache.size < CATEGORY_LIMIT ? category.id : undefined;
  }

  private async closeInterview(a: Application, guild: Guild, result: string): Promise<void> {
    const channel = guild.channels.cache.get(a.interview_channel_id ?? '');
    if (channel?.type !== ChannelType.GuildText) return;
    try {
      await channel.send({ embeds: [embed(this.config, 'Interview closed', `${result}\nThis channel is locked now. An Admin can delete it when it is no longer needed.`)] });
      await channel.permissionOverwrites.set(this.setup.overwrites(guild, { view: this.reviewers(a.type), write: [] }, false), `Application ${a.id} decided`);
    } catch (error) {
      log.warn(`The interview channel of application ${a.id} was not locked: ${describeError(error)}`);
    }
  }

  private async approve(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    await ctx.defer();
    const { id, text } = await this.queue.run(`app:${rawId}`, async () => {
      const a = await this.load(rawId);
      this.reviewable(ctx, a);
      const { guild } = ctx.actor.member;
      const member = await this.staff.member(guild, a.applicant_id);
      const d = this.department(a.type);
      const roleKey: RoleKey = d ?? CITY_ROLE[a.type] ?? 'helper';
      if (d && !this.departments.isActive(d)) throw new UserError('This department is not used on this server any more.');
      if (a.type === 'staff') await this.staff.preview(ctx.actor, a.applicant_id, 'helper');
      const roleId = this.registry.roleId(roleKey);
      if (!roleId || !guild.roles.cache.has(roleId)) throw new UserError('The role for this application was deleted. An Owner can run /setup repair.');

      const changed = await this.db.update("UPDATE dev_discord_applications SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'", [ctx.actor.id, Date.now(), a.id]);
      if (!changed) throw new UserError('Someone already decided on this application.');
      const { label } = this.config.forms[a.type];
      let extra = 'Welcome to the team.';
      try {
        if (a.type === 'staff') await this.staff.setRank(ctx.actor.id, guild, a.applicant_id, 'helper', `Application ${a.id} accepted`);
        else if (d) {
          const m = await this.careers.hire(guild, a.applicant_id, d, this.departments.lowest(d), { id: ctx.actor.id, name: ctx.actor.name }, `Application ${a.id} accepted`);
          extra = `You start as ${this.departments.lowest(d).name}, with callsign **${m.callsign}** and badge **${m.badge}**.`;
        } else {
          await member.roles.add(roleId, `Application ${a.id} accepted by ${ctx.actor.name}`);
          this.permissions.memberChanged(member.id);
        }
      } catch (error) {
        await this.db.update("UPDATE dev_discord_applications SET status = 'pending', reviewed_by = NULL, reviewed_at = NULL WHERE id = ?", [a.id]);
        throw error;
      }
      await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Application accepted', targetId: a.applicant_id, targetName: a.applicant_name, after: label });
      await tell(this.config, guild, a.applicant_id, `Your ${label} application was accepted. ${extra}`);
      await this.closeInterview(a, guild, `The application was accepted by <@${ctx.actor.id}>.`);
      return { id: a.id, text: d ? 'They are on the roster and have their roles.' : 'The applicant has the role now.' };
    });
    await this.refresh(id);
    await ctx.reply('Accepted', text);
  }

  private async askReason(ctx: Ctx<ButtonInteraction>, rawId: string): Promise<void> {
    if (!/^\d{1,9}$/.test(rawId)) throw new UserError('That application does not exist.');
    if (!ctx.can('applicationsReview') && !this.departments.commanded(ctx.actor).length) throw new Denied('You do not have permission to do this.');
    await ctx.interaction.showModal(
      new ModalBuilder()
        .setCustomId(`dd:app:denying:${rawId}`)
        .setTitle('Deny application')
        .addComponents(
          new ActionRowBuilder<TextInputBuilder>().addComponents(
            new TextInputBuilder().setCustomId('reason').setLabel('Reason (the applicant sees this)').setStyle(TextInputStyle.Paragraph).setMinLength(3).setMaxLength(400).setRequired(true),
          ),
        ),
    );
  }

  private async deny(ctx: Ctx<ModalSubmitInteraction>, rawId: string): Promise<void> {
    await ctx.defer();
    const reason = cleanText(ctx.interaction.fields.getTextInputValue('reason'), 400);
    if (reason.length < 3) throw new UserError('Please write a reason.');
    const a = await this.load(rawId);
    this.reviewable(ctx, a);
    const changed = await this.db.update("UPDATE dev_discord_applications SET status = 'denied', reviewed_by = ?, review_reason = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'", [
      ctx.actor.id,
      reason,
      Date.now(),
      a.id,
    ]);
    if (!changed) throw new UserError('Someone already decided on this application.');
    const { guild } = ctx.actor.member;
    const { label } = this.config.forms[a.type];
    await this.audit.record({ actorId: ctx.actor.id, actorName: ctx.actor.name, action: 'Application denied', targetId: a.applicant_id, targetName: a.applicant_name, reason, after: label });
    await tell(this.config, guild, a.applicant_id, `Your ${label} application was denied.\n**Reason:** ${md(reason, 450)}`);
    await this.closeInterview(a, guild, `The application was denied by <@${ctx.actor.id}>.`);
    await this.refresh(a.id);
    await ctx.reply('Denied', 'The application was denied and the reason was saved.');
  }
}
