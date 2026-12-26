import { createHash } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  StringSelectMenuBuilder,
  type MessageCreateOptions,
} from 'discord.js';
import { COMMAND_HELP } from '../commands/guide';
import type { MessageKey } from '../config/community';
import { accentColor, type ApplicationType, type Config } from '../config/config';
import { ROLE_KEYS, STAFF_RANKS, type CategoryKey, type ChannelKey, type DepartmentKey, type RoleKey, type StaffRank } from '../core/types';
import { activeDepartments, CHANNELS, layoutFor, ROLE_ABOUT, rolesFor } from './plan';

export interface PanelContext {
  serverIcon: string | null;
  has(key: ChannelKey): boolean;
  channel(key: ChannelKey): string;
  role(key: RoleKey): string;
  url(key: ChannelKey): string | null;
}

export interface PanelPlan {
  key: string;
  channel: ChannelKey;
  live?: boolean;
  legacy?: boolean;
  build: (config: Config, ctx: PanelContext) => MessageCreateOptions;
}

type Row = ActionRowBuilder<ButtonBuilder>;

export function embed(config: Config, title: string, description?: string): EmbedBuilder {
  const e = new EmbedBuilder().setColor(accentColor(config)).setTitle(title).setFooter({ text: config.branding.footer });
  return description ? e.setDescription(description) : e;
}

const ROLE_SET: ReadonlySet<string> = new Set(ROLE_KEYS);

export const fill = (text: string, ctx: PanelContext, extra: Record<string, string> = {}): string =>
  text.replace(/\{(role:)?([a-z0-9_]+)\}/g, (all, role: string | undefined, key: string) => {
    if (role) return ROLE_SET.has(key) ? ctx.role(key as RoleKey) : all;
    if (Object.hasOwn(extra, key)) return extra[key]!;
    return CHANNELS.has(key) ? ctx.channel(key as ChannelKey) : all;
  });

export function message(config: Config, ctx: PanelContext, key: MessageKey, extra: Record<string, string> = {}): EmbedBuilder {
  const m = config.community.messages[key];
  const values = { server: config.branding.serverName, ...extra };
  return embed(config, fill(m.title, ctx, values).slice(0, 256), fill(m.text, ctx, values).slice(0, 2000)).addFields(
    m.sections.map((s) => ({ name: fill(s.title, ctx, values).slice(0, 256), value: fill(s.text, ctx, values).slice(0, 1024) })),
  );
}

export const departmentText = (config: Config, ctx: PanelContext, d: DepartmentKey): Record<string, string> => ({
  short: config.community.departments[d].short,
  department: config.community.departments[d].name,
  training: ctx.channel(`${d}_training`),
  resources: ctx.channel(`${d}_resources`),
  roster: ctx.channel(`${d}_roster`),
});

const steps = (lines: string[]): string => lines.map((line, i) => `**${i + 1}.** ${line}`).join('\n');
const row = (...buttons: ButtonBuilder[]): Row => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
const button = (id: string, label: string, style = ButtonStyle.Primary): ButtonBuilder => new ButtonBuilder().setCustomId(id).setLabel(label.slice(0, 80)).setStyle(style);

function linkRow(config: Config, ctx: PanelContext, links: [ChannelKey, string][], withJoin = false): Row[] {
  const buttons = links.flatMap(([key, label]) => {
    const url = ctx.url(key);
    return url ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label.slice(0, 80)).setURL(url)] : [];
  });
  if (withJoin) buttons.push(...joinButton(config));
  const rows: Row[] = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(row(...buttons.slice(i, i + 5)));
  return rows;
}

const joinButton = (config: Config): ButtonBuilder[] =>
  config.branding.connectUrl ? [new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Join the game server').setURL(config.branding.connectUrl)] : [];

export const joinRow = (config: Config): Row[] => {
  const buttons = joinButton(config);
  return buttons.length ? [row(...buttons)] : [];
};

const categoryTitle = (name: string): string => (name === name.toUpperCase() ? name[0] + name.slice(1).toLowerCase() : name);
const MEMBER_CATEGORIES: CategoryKey[] = ['information', 'community', 'roleplay', 'support', 'applications', 'voice'];

const ROLE_GROUPS: { title: string; roles: RoleKey[] }[] = [
  { title: 'Staff team', roles: ['owner', 'senior_admin', 'admin', 'moderator', 'helper', 'on_duty'] },
  { title: 'Departments', roles: ['police', 'lspd', 'bcso', 'sahp', 'ems', 'fire'] },
  { title: 'Teams', roles: ['developer', 'event_team', 'creator'] },
  { title: 'City life', roles: ['business_owner', 'business_staff', 'gang_leader', 'gang_member', 'civilian'] },
  { title: 'Members', roles: ['leave', 'verified', 'unverified'] },
];

function commandsFor(config: Config, rank: StaffRank): string {
  return COMMAND_HELP.filter((c) => {
    if (c.needs === null || c.needs === 'member' || c.needs === 'command') return false;
    if (c.needs === 'staff') return rank === 'helper';
    if (c.needs === 'senior') return rank === 'senior_admin';
    if (c.needs === 'owner') return rank === 'owner';
    return config.minimumRank[c.needs] === rank;
  })
    .map((c) => `\`${c.command}\`\n${c.text}`)
    .join('\n')
    .slice(0, 1024);
}

export const APPLICATION_PLACE: Record<ApplicationType, { channel: ChannelKey; message: MessageKey; department: DepartmentKey | null; reader: string }> = {
  staff: { channel: 'applications', message: 'app_staff', department: null, reader: 'An Admin' },
  police: { channel: 'police_applications', message: 'app_police', department: 'lspd', reader: '' },
  sheriff: { channel: 'sheriff_applications', message: 'app_sheriff', department: 'bcso', reader: '' },
  highway: { channel: 'highway_applications', message: 'app_highway', department: 'sahp', reader: '' },
  ems: { channel: 'ems_applications', message: 'app_ems', department: 'ems', reader: '' },
  fire: { channel: 'fire_applications', message: 'app_fire', department: 'fire', reader: '' },
  business: { channel: 'business_applications', message: 'app_business', department: null, reader: 'An Admin' },
  gang: { channel: 'gang_applications', message: 'app_gang', department: null, reader: 'An Admin' },
};

function applicationPanel(type: ApplicationType): PanelPlan {
  const place = APPLICATION_PLACE[type];
  return {
    key: type === 'staff' ? 'applications' : `app_${type}`,
    channel: place.channel,
    build: (c, ctx) => {
      const n = c.forms[type].questions.length;
      const reader = place.department ? `${c.community.departments[place.department].short} Command` : place.reader;
      const days = c.applications.cooldownDays;
      const main = message(c, ctx, place.message).addFields(
        {
          name: 'How it works',
          value: steps([
            `Press the button and answer ${n} ${n === 1 ? 'question' : 'questions'}.`,
            `${reader} reads your application.`,
            'You may be invited to a short interview in a private channel.',
            'You get a message with the decision. If it is a yes, your roles are added for you.',
          ]),
        },
        ...(days ? [{ name: 'Not accepted?', value: `You can apply again after ${days} ${days === 1 ? 'day' : 'days'}.` }] : []),
      );
      const apply = row(button(`dd:app:start:${type}`, `Apply for ${c.forms[type].label}`));
      if (type !== 'staff') return { embeds: [main], components: [apply] };
      const others = (Object.keys(APPLICATION_PLACE) as ApplicationType[]).filter((t) => t !== 'staff');
      const links = linkRow(c, ctx, others.map((t) => [APPLICATION_PLACE[t].channel, c.forms[t].label]));
      return { embeds: [main, embed(c, 'Other teams', fill(c.text.applications, ctx))], components: [apply, ...links] };
    },
  };
}

const simple = (key: MessageKey, channel: ChannelKey, components: (c: Config, ctx: PanelContext) => Row[] = () => []): PanelPlan => ({
  key,
  channel,
  build: (c, ctx) => ({ embeds: [message(c, ctx, key)], components: components(c, ctx) }),
});

function departmentPanels(d: DepartmentKey): PanelPlan[] {
  const panel = (what: 'command' | 'training' | 'resources' | 'leave', components: Row[] = []): PanelPlan => ({
    key: `${d}_${what}`,
    channel: `${d}_${what}`,
    build: (c, ctx) => ({ embeds: [message(c, ctx, `department_${what}`, departmentText(c, ctx, d))], components }),
  });
  return [
    panel('command'),
    panel('training'),
    panel('resources', [row(button(`dd:shift:start:${d}`, 'Start shift', ButtonStyle.Success), button(`dd:shift:end:${d}`, 'End shift', ButtonStyle.Secondary), button(`dd:shift:hours:${d}`, 'My hours', ButtonStyle.Secondary))]),
    panel('leave', [row(button(`dd:leave:start:${d}`, 'Ask for leave'))]),
  ];
}

const PANELS: PanelPlan[] = [
  {
    key: 'welcome',
    channel: 'welcome',
    build: (c, ctx) => {
      const main = embed(c, `Welcome to ${c.branding.serverName}`, fill(c.text.welcome, ctx)).addFields(
        { name: '1. Read the rules', value: `They are short. You find them in ${ctx.channel('rules')}.` },
        { name: '2. Verify', value: `Press the button in ${ctx.channel('verify')}. The rest of the server opens right away.` },
        { name: '3. Join the game', value: `${ctx.channel('how_to_join')} takes you from download to your first character.` },
        { name: 'News', value: [ctx.channel('announcements'), ctx.channel('updates'), ctx.channel('events')].join('\n'), inline: true },
        { name: 'Right now', value: [ctx.channel('server_status'), ctx.channel('staff_team')].join('\n'), inline: true },
        { name: 'Lost?', value: `${ctx.channel('guide')} shows every channel and role. ${ctx.channel('faq')} answers common questions.`, inline: true },
      );
      if (ctx.serverIcon) main.setThumbnail(ctx.serverIcon);
      if (c.branding.bannerUrl) main.setImage(c.branding.bannerUrl);
      return { embeds: [main], components: linkRow(c, ctx, [['rules', 'Read the rules'], ['verify', 'Verify'], ['how_to_join', 'How to join'], ['guide', 'Find your way']], true) };
    },
  },
  {
    key: 'rules',
    channel: 'rules',
    build: (c, ctx) => ({
      embeds: [
        embed(
          c,
          'Server rules',
          c.text.rules.map((r, i) => (r.title ? `**${i + 1}. ${r.title}**\n${fill(r.text, ctx)}` : `**${i + 1}.** ${fill(r.text, ctx)}`)).join('\n\n'),
        ),
        embed(c, 'When a rule is broken', fill(c.text.ruleBreaks, ctx)),
      ],
      components: linkRow(c, ctx, [['verify', 'I have read them, take me to Verify']]),
    }),
  },
  {
    key: 'verify',
    channel: 'verify',
    build: (c, ctx) => ({
      embeds: [
        embed(c, 'Verify yourself', fill(c.text.verify, ctx)).addFields(
          { name: 'Before you press', value: `Read ${ctx.channel('rules')}. By pressing the button you agree to follow them.` },
          { name: 'What you get', value: `The ${ctx.role('verified')} role, with the community, city, support and voice channels.` },
        ),
      ],
      components: [row(button('dd:verify:accept', 'I accept the rules', ButtonStyle.Success))],
    }),
  },
  {
    key: 'guide',
    channel: 'guide',
    build: (c, ctx) => {
      const layout = layoutFor(c);
      const fields = layout
        .filter((x) => MEMBER_CATEGORIES.includes(x.key))
        .map((x) => {
          const shown = x.channels.filter((ch) => !ch.legacy || ctx.has(ch.key));
          const room = Math.floor(1000 / shown.length) - 26;
          return { name: categoryTitle(x.name), value: shown.map((ch) => (ch.voice ? ctx.channel(ch.key) : `${ctx.channel(ch.key)} ${ch.topic!.slice(0, room)}`)).join('\n') };
        });
      if (activeDepartments(c).length || layout.some((x) => x.key === 'development')) {
        fields.push({ name: 'Team areas', value: `Departments and teams have their own private channels. They open when you join through ${ctx.channel('applications')} and the channels next to it.` });
      }
      return { embeds: [message(c, ctx, 'start_here').addFields(fields)] };
    },
  },
  {
    key: 'roles',
    channel: 'guide',
    build: (c, ctx) => {
      const used = rolesFor(c);
      const groups = ROLE_GROUPS.map((g) => ({ title: g.title, roles: g.roles.filter((r) => used.includes(r)) }));
      return {
        embeds: [
          embed(c, 'What the roles mean').addFields(
            ...groups.map((g) => ({ name: g.title, value: g.roles.map((r) => `${ctx.role(r)} ${ROLE_ABOUT[r]}`).join('\n') })),
            ...(activeDepartments(c).length ? [{ name: 'Department ranks', value: 'Every department has its own ranks, from cadet to chief. A department rank never gives staff access.' }] : []),
          ),
        ],
      };
    },
  },
  {
    key: 'questions',
    channel: 'guide',
    legacy: true,
    build: (c, ctx) => ({
      embeds: [embed(c, 'Common questions', `They have their own channel now: ${ctx.channel('faq')}`)],
      components: linkRow(c, ctx, [['faq', 'Read the answers']]),
    }),
  },
  simple('choose_roles', 'choose_roles', () => [row(button('dd:roles:open', 'Choose my roles'))]),
  simple('how_to_join', 'how_to_join', (c, ctx) => linkRow(c, ctx, [['server_status', 'Is it online?'], ['create_ticket', 'Get help']], true)),
  {
    key: 'faq',
    channel: 'faq',
    build: (c, ctx) => ({
      embeds: [message(c, ctx, 'faq').addFields(c.text.questions.map((q) => ({ name: q.question, value: fill(q.answer, ctx) })))],
      components: linkRow(c, ctx, [['create_ticket', 'Open a ticket'], ['applications', 'Apply for a team']], true),
    }),
  },
  simple('businesses', 'businesses'),
  simple('court_records', 'court_records'),
  {
    key: 'tickets',
    channel: 'create_ticket',
    build: (c, ctx) => ({
      embeds: [
        embed(c, 'Open a ticket', fill(c.text.tickets, ctx)).addFields(
          ...c.tickets.categories.map((x) => ({ name: x.label, value: x.description, inline: true })),
          { name: 'How it works', value: steps(['Choose a category in the menu.', 'Describe what you need in the form.', 'Your private channel opens and staff answer there.']) },
          { name: 'Good to know', value: `You can have ${c.tickets.maxOpenPerPerson} open ${c.tickets.maxOpenPerPerson === 1 ? 'ticket' : 'tickets'} at a time. Names, times and what you already tried help staff answer faster.` },
        ),
      ],
      components: [
        new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
          new StringSelectMenuBuilder()
            .setCustomId('dd:ticket:open')
            .setPlaceholder('Choose a category')
            .addOptions(c.tickets.categories.map((x) => ({ label: x.label, value: x.id, description: x.description }))),
        ),
      ],
    }),
  },
  simple('report_player', 'report_player', () => [row(button('dd:ticket:start:player', 'Report a player', ButtonStyle.Danger))]),
  simple('ban_appeals', 'ban_appeals', () => [row(button('dd:ticket:start:appeal', 'Appeal a ban'))]),
  simple('bug_reports', 'bug_reports', () => [row(button('dd:ticket:bug', 'Report a bug'))]),
  ...(Object.keys(APPLICATION_PLACE) as ApplicationType[]).map(applicationPanel),
  ...(['lspd', 'bcso', 'sahp', 'ems', 'fire'] as const).flatMap(departmentPanels),
  simple('jobs', 'jobs'),
  simple('gang_info', 'gang_info', (c, ctx) => linkRow(c, ctx, [['gang_applications', 'Register a gang']])),
  {
    key: 'staff_guide',
    channel: 'staff_guide',
    build: (c, ctx) => ({
      embeds: [
        embed(c, 'Staff guide', 'Your Discord role is your staff access. There is no second list to keep up to date.').addFields(
          { name: 'Access in the game', value: 'Link Discord to FiveM once. After that, your in-game access follows your role within seconds, also when a role is removed.' },
          {
            name: 'Duty',
            value: `${
              c.duty.automatic
                ? 'You are clocked on by yourself when your character loads, and off when you leave. Just playing? Use `/duty off`. You stay off until `/duty on` or until you rejoin.'
                : 'Use `/duty on` when you start and `/duty off` when you stop.'
            } ${ctx.channel('staff_team')} shows who is on duty, and new reports alert you in the game.`,
          },
          { name: 'Tickets', value: 'Press **Claim** before you answer, so two people do not do the same work. Close a ticket with a clear reason. The person who opened it receives that reason.' },
          { name: 'Reports', value: `Player reports arrive in ${ctx.channel('reports')} and in the game with \`/reports\`. Claim, reply, then resolve.` },
          { name: 'Roster and leave', value: `${ctx.channel('staff_rosters')} shows the team with roles and hours. Going away for a while? Ask in ${ctx.channel('staff_leave')}.` },
          { name: 'Everything is logged', value: 'Rank changes, tickets, reports and refused attempts are saved with name, time and reason.' },
        ),
        embed(c, 'Commands by rank', 'Each rank can also use everything listed above it.').addFields(
          STAFF_RANKS.map((rank) => ({ rank, text: commandsFor(c, rank) }))
            .filter((x) => x.text)
            .map((x) => ({ name: c.roles[x.rank].name, value: x.text })),
        ),
      ],
    }),
  },
  simple('staff_training', 'staff_training'),
  simple('staff_leave', 'staff_leave', () => [row(button('dd:leave:start:staff', 'Ask for leave'))]),
  {
    key: 'status',
    channel: 'server_status',
    live: true,
    build: (c) => ({ embeds: [embed(c, `${c.branding.serverName} status`, 'Starting. The first update appears in a moment.')], components: joinRow(c) }),
  },
  {
    key: 'team',
    channel: 'staff_team',
    live: true,
    build: (c) => ({ embeds: [embed(c, 'Meet the team', 'Loading the team list. It appears in a moment.')] }),
  },
];

export function panelsFor(config: Config): PanelPlan[] {
  const channels = new Set(layoutFor(config).flatMap((c) => c.channels.map((x) => x.key)));
  return PANELS.filter((p) => channels.has(p.channel));
}

export const hashPanel = (payload: Pick<MessageCreateOptions, 'embeds' | 'components'>): string =>
  createHash('sha256')
    .update(JSON.stringify([payload.embeds?.map((e: any) => e.toJSON()), payload.components?.map((x: any) => x.toJSON())]))
    .digest('hex');
