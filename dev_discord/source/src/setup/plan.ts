import { PermissionFlagsBits as P } from 'discord.js';
import type { Config } from '../config/config';
import { DEPARTMENT_KEYS, DIVISION_KEYS, NOTIFY_ROLE_KEYS, RANK_KEYS, ROLE_KEYS, type CategoryKey, type ChannelKey, type DepartmentKey, type RoleKey } from '../core/types';

const RANKS_HELPER_UP: RoleKey[] = ['owner', 'senior_admin', 'admin', 'moderator', 'helper'];
const RANKS_MODERATOR_UP: RoleKey[] = ['owner', 'senior_admin', 'admin', 'moderator'];
const RANKS_ADMIN_UP: RoleKey[] = ['owner', 'senior_admin', 'admin'];
const RANKS_SENIOR_UP: RoleKey[] = ['owner', 'senior_admin'];

export interface Access {
  view: 'everyone' | RoleKey[];
  write: RoleKey[];
}

export interface Earlier {
  names?: string[];
  topics?: string[];
  categories?: CategoryKey[];
}

export interface ChannelPlan {
  key: ChannelKey;
  icon: string;
  name: string;
  voice?: boolean;
  topic?: string;
  slow?: number;
  limit?: number;
  legacy?: boolean;
  threads?: boolean;
  needs?: DepartmentKey;
  access: Access;
  before?: Earlier;
}

export interface CategoryPlan {
  key: CategoryKey;
  name: string;
  access: Access;
  before?: string[];
  channels: ChannelPlan[];
}

const readOnly: Access = { view: 'everyone', write: [] };
const newsBy = (...roles: RoleKey[]): Access => ({ view: 'everyone', write: [...roles, ...RANKS_ADMIN_UP] });
const community: RoleKey[] = ['verified', ...RANKS_HELPER_UP];
const police: RoleKey[] = ['police', 'police_lead', ...RANKS_ADMIN_UP];
const responders: RoleKey[] = ['police', 'police_lead', 'ems', 'ems_lead', 'fire', 'fire_lead', ...RANKS_ADMIN_UP];
const developers: RoleKey[] = ['developer', ...RANKS_ADMIN_UP];

const same = (roles: RoleKey[]): Access => ({ view: roles, write: roles });
const writtenBy = (roles: RoleKey[], ...writers: RoleKey[]): Access => ({ view: roles, write: [...writers, ...RANKS_ADMIN_UP] });
const botWrites = (roles: RoleKey[]): Access => ({ view: roles, write: [] });

export const leadRole = (d: DepartmentKey): RoleKey => `${d}_lead`;
export const POLICE_DEPARTMENTS: readonly DepartmentKey[] = ['lspd', 'bcso', 'sahp'];
export const COMMAND_RANKS = 3;

function departmentCategory(d: DepartmentKey, short: string, voice: ChannelPlan[]): CategoryPlan {
  const people: RoleKey[] = [d, leadRole(d), ...RANKS_ADMIN_UP];
  const command: RoleKey[] = [leadRole(d), ...RANKS_ADMIN_UP];
  const prefix = short.toLowerCase();
  return {
    key: d,
    name: short.toUpperCase(),
    access: same(people),
    channels: [
      { key: `${d}_announcements`, icon: '📢', name: `${prefix}-announcements`, topic: `News and orders from ${short} Command.`, access: writtenBy(people, leadRole(d)) },
      { key: `${d}_chat`, icon: '💬', name: `${prefix}-chat`, topic: 'Everyday talk for the department.', access: same(people) },
      { key: `${d}_command`, icon: '🔒', name: `${prefix}-command`, topic: `${short} Command only: applications, leave, transfers and the weekly summary.`, access: same(command) },
      { key: `${d}_roster`, icon: '📇', name: `${prefix}-roster`, topic: 'The current roster. Older copies are in the thread.', access: botWrites(people), threads: true },
      { key: `${d}_training`, icon: '🎓', name: `${prefix}-training`, topic: 'Guides, procedures and training dates.', access: writtenBy(people, leadRole(d), `${d}_training`) },
      { key: `${d}_resources`, icon: '📚', name: `${prefix}-resources`, topic: 'Handbooks, links and shift hours.', access: writtenBy(people, leadRole(d)) },
      { key: `${d}_leave`, icon: '🌴', name: `${prefix}-loa-requests`, topic: 'Ask for leave and see who is away.', access: botWrites(people) },
      ...voice.map((v) => ({ ...v, access: same(people) })),
    ],
  };
}

const room = (key: ChannelKey, icon: string, name: string, extra: Partial<ChannelPlan> = {}): ChannelPlan => ({ key, icon, name, voice: true, access: same([]), ...extra });
const text = (key: ChannelKey, icon: string, name: string, topic: string, access: Access, extra: Partial<ChannelPlan> = {}): ChannelPlan => ({ key, icon, name, topic, access, ...extra });

export const CATEGORY_PLAN: CategoryPlan[] = [
  {
    key: 'start_here',
    name: 'WELCOME',
    before: ['START HERE'],
    access: readOnly,
    channels: [
      text('welcome', '👋', 'welcome', 'New here? Three steps and you are in.', readOnly, { before: { topics: ['Start here'] } }),
      text('guide', '🧭', 'start-here', 'Where to find everything and what each role means.', readOnly, {
        before: { names: ['server-guide'], topics: ['Where to find everything, what each role means, and common questions.'] },
      }),
      text('rules', '📜', 'rules', 'The rules for this Discord and the game server.', readOnly, { before: { topics: ['Server rules'] } }),
      text('verify', '✅', 'verify', 'Press the button to open the rest of the server.', readOnly, { before: { topics: ['Verify to open the server'] } }),
      text('choose_roles', '🎨', 'choose-roles', 'Pick the notifications you want.', botWrites(community)),
    ],
  },
  {
    key: 'information',
    name: 'INFORMATION',
    access: readOnly,
    channels: [
      text('announcements', '📢', 'announcements', 'News from the team.', newsBy(), { before: { topics: ['News from the team'], categories: ['start_here'] } }),
      text('updates', '🔧', 'server-updates', 'What changed on the game server.', newsBy('developer')),
      text('how_to_join', '🚀', 'how-to-join', 'How to get into the game server, step by step.', readOnly),
      text('server_status', '📊', 'server-status', 'Live player count and uptime.', readOnly, { before: { topics: ['Live game server status'], categories: ['start_here'] } }),
      text('faq', '❓', 'faq', 'Answers to common questions.', readOnly),
      text('staff_team', '⭐', 'staff-team', 'Who is on the team and who is on duty right now.', readOnly),
    ],
  },
  {
    key: 'community',
    name: 'COMMUNITY',
    access: same(community),
    channels: [
      text('general', '💬', 'general', 'Talk about anything that fits the rules.', same(community), { slow: 2 }),
      text('media', '📸', 'media', 'Screenshots and art from the server.', same(community), { slow: 10, before: { topics: ['Screenshots, clips and art from the server.'] } }),
      text('clips', '🎬', 'clips', 'Video clips from the city. Say who is in it.', same(community), { slow: 30 }),
      text('introductions', '🙋', 'introductions', 'Say hello and tell us a little about yourself.', same(community), { slow: 60 }),
      text('suggestions', '💡', 'suggestions', 'One idea per message. Say what it improves.', same(community), { slow: 300 }),
      text('polls', '📮', 'polls', 'Vote on what comes next.', writtenBy(community, 'moderator')),
    ],
  },
  {
    key: 'roleplay',
    name: 'IN CITY',
    before: ['ROLEPLAY'],
    access: same(community),
    channels: [
      text('city_news', '📰', 'city-news', 'What the whole city is talking about.', writtenBy(community, 'event_team')),
      text('city_chat', '🌆', 'social-feed', 'Posts by your characters. Everything here is in character.', same(community), {
        slow: 2,
        before: { names: ['city-chat'], topics: ['Life in the city: stories, plans and rumors.'] },
      }),
      text('businesses', '🏪', 'businesses', 'Open businesses, their hours and what they sell.', writtenBy(community, 'business_owner')),
      text('marketplace', '🛒', 'marketplace', 'Buy, sell and trade in-game items. No real money.', same(community), { slow: 60 }),
      text('vehicle_sales', '🚗', 'vehicle-sales', 'Buy and sell in-game vehicles. No real money.', same(community), { slow: 60 }),
      text('events', '📅', 'events', 'Upcoming events and how to join them.', newsBy('event_team'), { before: { categories: ['information'] } }),
      text('court_records', '📂', 'court-records', 'Verdicts and hearings from the city court.', writtenBy(community, 'police_lead')),
      text('characters', '🎭', 'characters', 'Introduce your character: name, background and goals.', same(community), { slow: 60, legacy: true }),
    ],
  },
  {
    key: 'support',
    name: 'SUPPORT',
    access: botWrites(community),
    channels: [
      text('create_ticket', '🎫', 'open-ticket', 'Talk to staff in a private channel.', botWrites(community), { before: { names: ['create-ticket'], topics: ['Open a private ticket'] } }),
      text('report_player', '🚩', 'report-a-player', 'Tell staff about someone who broke a rule.', botWrites(community)),
      text('ban_appeals', '🔓', 'ban-appeals', 'Ask staff to look at your ban again.', readOnly),
      text('bug_reports', '🐞', 'bug-reports', 'Tell the developers what is broken.', botWrites(community)),
      text('help', '🤝', 'community-help', 'Quick questions that other members can answer.', same(community), { slow: 5, legacy: true }),
      room('support_voice', '🎧', 'Support Waiting Room', { access: same(community) }),
    ],
  },
  {
    key: 'applications',
    name: 'APPLICATIONS',
    access: botWrites(community),
    channels: [
      text('applications', '📝', 'staff-applications', 'Join the staff team.', botWrites(community), {
        before: { names: ['applications'], topics: ['Join the staff team, the police or EMS.', 'Apply for Staff, Police or EMS'], categories: ['support'] },
      }),
      text('police_applications', '🚓', 'police-applications', 'Join the Los Santos Police Department.', botWrites(community), { needs: 'lspd' }),
      text('sheriff_applications', '🤠', 'sheriff-applications', 'Join the Blaine County Sheriff.', botWrites(community), { needs: 'bcso' }),
      text('highway_applications', '🚔', 'highway-patrol-applications', 'Join the San Andreas Highway Patrol.', botWrites(community), { needs: 'sahp' }),
      text('ems_applications', '🚑', 'ems-applications', 'Join the medical team.', botWrites(community), { needs: 'ems' }),
      text('fire_applications', '🚒', 'fire-applications', 'Join the fire department.', botWrites(community), { needs: 'fire' }),
      text('business_applications', '🏢', 'business-applications', 'Open your own business in the city.', botWrites(community)),
      text('gang_applications', '🎲', 'gang-applications', 'Register a gang or crew.', botWrites(community)),
    ],
  },
  {
    key: 'police',
    name: 'LAW ENFORCEMENT',
    before: ['POLICE'],
    access: same(police),
    channels: [
      text('police_announcements', '📢', 'police-announcements', 'News for every police department.', writtenBy(police, 'police_lead'), { before: { topics: ['News and orders from Police Command.'] } }),
      text('police_chat', '💬', 'police-chat', 'LSPD, BCSO and SAHP together.', same(police), { before: { topics: ['Everyday talk for the department.'] } }),
      text('police_roster', '📇', 'police-roster', 'Everyone in LSPD, BCSO and SAHP on one roster.', botWrites(police), { threads: true }),
      text('police_reports', '📁', 'police-reports', 'Arrests and case files. One report per message.', same(police), { legacy: true }),
      text('police_training', '🎓', 'police-training', 'Guides, procedures and training dates.', writtenBy(police, 'police_lead'), { legacy: true }),
      room('police_voice', '🔊', 'Police Voice', { access: same(police) }),
      room('police_patrol_voice', '🚓', 'Police Patrol', { limit: 4, access: same(police), legacy: true }),
    ],
  },
  departmentCategory('lspd', 'LSPD', [room('lspd_briefing_voice', '🔊', 'LSPD Briefing'), room('lspd_patrol_voice', '🚓', 'LSPD Patrol', { limit: 6 })]),
  departmentCategory('bcso', 'BCSO', [room('bcso_briefing_voice', '🔊', 'BCSO Briefing'), room('bcso_patrol_voice', '🤠', 'BCSO Patrol', { limit: 6 })]),
  departmentCategory('sahp', 'SAHP', [room('sahp_briefing_voice', '🔊', 'SAHP Briefing'), room('sahp_patrol_voice', '🚔', 'SAHP Patrol', { limit: 6 })]),
  (() => {
    const plan = departmentCategory('ems', 'EMS', [room('ems_voice', '🔊', 'EMS Voice'), room('ems_response_voice', '🚑', 'EMS Response', { limit: 4 })]);
    const at = plan.channels.findIndex((c) => c.key === 'ems_leave') + 1;
    plan.channels.splice(at, 0, text('ems_reports', '📁', 'ems-reports', 'Patient and incident reports. One report per message.', plan.access, { legacy: true }));
    return plan;
  })(),
  departmentCategory('fire', 'Fire', [room('fire_briefing_voice', '🔊', 'Fire Briefing'), room('fire_response_voice', '🚒', 'Fire Response', { limit: 6 })]),
  {
    key: 'dispatch',
    name: 'DISPATCH',
    access: same(responders),
    channels: [
      text('dispatch_chat', '📡', 'dispatch-chat', 'Calls and requests between all departments.', same(responders)),
      text('bolos', '🔎', 'bolos', 'Wanted people and vehicles: who, last seen, why, and when it ends.', writtenBy(responders, 'police', 'police_lead')),
      room('radio_main_voice', '📻', 'Radio 1 Main', { access: same(responders) }),
      room('radio_medical_voice', '📻', 'Radio 2 Medical and Fire', { access: same(responders) }),
      room('radio_tactical_voice', '📻', 'Radio 3 Tactical', { access: same(responders) }),
    ],
  },
  {
    key: 'voice',
    name: 'CIVILIAN',
    before: ['VOICE'],
    access: same(community),
    channels: [
      text('jobs', '💼', 'jobs', 'Who is hiring in the city.', writtenBy(community, 'business_owner')),
      text('gang_info', '🎲', 'gang-info', 'How gangs work here and what is expected.', botWrites(community)),
      text('find_group', '🎮', 'looking-for-group', 'Find people to play with.', same(community), { slow: 30, before: { categories: ['community'] } }),
      room('general_voice', '🔊', 'General Voice', { access: same(community), before: { categories: ['community'] } }),
      room('gaming_voice', '🎮', 'Gaming Voice', { access: same(community), before: { categories: ['community'] } }),
      room('duo_voice', '👥', 'Duo', { limit: 2, access: same(community), legacy: true }),
      room('squad_voice', '🚗', 'Squad', { limit: 4, access: same(community), legacy: true }),
    ],
  },
  {
    key: 'development',
    name: 'DEVELOPMENT',
    access: same(developers),
    channels: [
      text('dev_chat', '💬', 'dev-chat', 'Scripts, maps, vehicles and ideas.', same(developers)),
      text('dev_tasks', '📌', 'dev-tasks', 'What is being worked on, and by whom.', same(developers)),
      text('dev_bugs', '🐛', 'dev-bugs', 'Bug reports from members and how to repeat them.', same(developers), { before: { topics: ['Confirmed bugs and how to repeat them.'] } }),
      room('dev_voice', '🔊', 'Dev Voice', { access: same(developers) }),
    ],
  },
  {
    key: 'staff',
    name: 'STAFF',
    access: same(RANKS_HELPER_UP),
    channels: [
      text('staff_announcements', '📢', 'staff-announcements', 'News for the staff team.', writtenBy(RANKS_HELPER_UP)),
      text('staff_guide', '📖', 'staff-guide', 'How access, duty, tickets and reports work.', botWrites(RANKS_HELPER_UP)),
      text('staff_chat', '💬', 'staff-chat', 'Everyday talk for the staff team.', same(RANKS_HELPER_UP)),
      text('admin_chat', '🔒', 'admin-chat', 'Admins and above only.', same(RANKS_ADMIN_UP)),
      text('reports', '🚨', 'reports', 'Player reports from the game. Claim one before you act.', botWrites(RANKS_HELPER_UP), { before: { topics: ['Player reports from the game'] } }),
      text('staff_rosters', '📇', 'staff-rosters', 'The current staff roster. Older copies are in the thread.', botWrites(RANKS_HELPER_UP), { threads: true }),
      text('staff_training', '🎓', 'staff-training', 'How new staff learn the job.', writtenBy(RANKS_HELPER_UP)),
      text('staff_leave', '🌴', 'staff-loa', 'Ask for leave and see who is away.', botWrites(RANKS_HELPER_UP)),
      text('application_review', '📋', 'reviews', 'Applications and leave requests waiting for a decision.', botWrites(RANKS_ADMIN_UP), {
        before: { names: ['application-review'], topics: ['Applications waiting for a decision.', 'Applications waiting for a decision'] },
      }),
      room('staff_voice', '🔊', 'Staff Voice', { access: same(RANKS_HELPER_UP) }),
    ],
  },
  {
    key: 'management',
    name: 'MANAGEMENT',
    access: same(RANKS_SENIOR_UP),
    channels: [
      text('planning', '🧩', 'planning', 'Plans for the server and the team.', same(RANKS_SENIOR_UP)),
      text('finance', '💰', 'finance', 'Hosting, donations and costs.', same(RANKS_SENIOR_UP)),
      text('management_rosters', '📇', 'management-rosters', 'Sample rosters and roster settings.', botWrites(RANKS_SENIOR_UP)),
    ],
  },
  { key: 'tickets', name: 'TICKETS', access: botWrites(RANKS_HELPER_UP), channels: [] },
  {
    key: 'logs',
    name: 'LOGS',
    access: botWrites(RANKS_ADMIN_UP),
    channels: [
      text('admin_log', '📒', 'admin-log', 'Everything staff did: who, what, when and why.', botWrites(RANKS_ADMIN_UP), { before: { topics: ['Staff actions'] } }),
      text('join_log', '🚪', 'join-log', 'People joining and leaving.', botWrites(RANKS_ADMIN_UP), { before: { topics: ['Players joining and leaving'] } }),
      text('permission_log', '🔑', 'permission-log', 'Rank changes, access changes and refused attempts.', botWrites(RANKS_ADMIN_UP), { before: { topics: ['Role and access changes'] } }),
      text('duty_log', '⏰', 'duty-log', 'Shifts of staff and departments.', botWrites(RANKS_ADMIN_UP)),
      text('punishment_log', '🔨', 'punishment-log', 'Bans, kicks and warnings from txAdmin.', botWrites(RANKS_ADMIN_UP), { before: { topics: ['Bans, kicks and warnings from txAdmin'] } }),
      text('ticket_log', '📨', 'ticket-log', 'Opened, claimed and closed tickets, with transcripts.', botWrites(RANKS_ADMIN_UP)),
      text('roster_log', '🧾', 'roster-log', 'Hires, promotions, leave, roster changes and downloads.', botWrites(RANKS_ADMIN_UP)),
      text('bot_errors', '🚧', 'bot-errors', 'Problems the bot ran into.', botWrites(RANKS_ADMIN_UP), { before: { topics: ['Problems the bot ran into'] } }),
    ],
  },
];

const EARLIER_CATEGORIES: CategoryKey[] = ['start_here', 'information', 'community', 'roleplay', 'support', 'voice', 'police', 'ems', 'development', 'staff', 'tickets', 'logs'];
const EARLIER_CHANNELS: ChannelKey[] = [
  'welcome', 'rules', 'verify', 'guide', 'announcements', 'updates', 'events', 'server_status', 'staff_team', 'general', 'introductions', 'media', 'find_group', 'suggestions',
  'city_chat', 'characters', 'marketplace', 'help', 'create_ticket', 'applications', 'support_voice', 'general_voice', 'gaming_voice', 'duo_voice', 'squad_voice',
  'police_chat', 'police_announcements', 'police_reports', 'police_training', 'police_voice', 'police_patrol_voice', 'ems_chat', 'ems_announcements', 'ems_reports', 'ems_training', 'ems_voice', 'ems_response_voice',
  'dev_chat', 'dev_tasks', 'dev_bugs', 'dev_voice', 'staff_announcements', 'staff_guide', 'staff_chat', 'admin_chat', 'reports', 'application_review', 'staff_voice',
  'admin_log', 'permission_log', 'join_log', 'punishment_log', 'bot_errors',
];
export const EARLIER_ORDER: ReadonlyMap<string, number> = new Map([...EARLIER_CATEGORIES.map((k) => `category.${k}`), ...EARLIER_CHANNELS.map((k) => `channel.${k}`)].map((k, i) => [k, i]));

export const CHANNELS: ReadonlyMap<string, ChannelPlan> = new Map(CATEGORY_PLAN.flatMap((c) => c.channels.map((x) => [x.key, x] as const)));

const layouts = new WeakMap<Config, CategoryPlan[]>();

export function layoutFor(config: Config): CategoryPlan[] {
  const known = layouts.get(config);
  if (known) return known;
  const { categories, channels } = config.community;
  const layout = CATEGORY_PLAN.filter((c) => !config.layout.skip.includes(c.key)).map((c) => ({
    ...c,
    name: categories[c.key],
    before: [c.name, ...(c.before ?? [])],
    channels: c.channels.filter((x) => !x.needs || !config.layout.skip.includes(x.needs)).map((x) => {
      const own = channels[x.key]!;
      return {
        ...x,
        icon: own.icon,
        name: own.name,
        ...(x.topic ? { topic: own.topic } : {}),
        before: { categories: x.before?.categories ?? [], names: [x.name, ...(x.before?.names ?? [])], topics: [x.topic ?? '', ...(x.before?.topics ?? [])].filter(Boolean) },
      };
    }),
  }));
  layouts.set(config, layout);
  return layout;
}

export const activeDepartments = (config: Config): DepartmentKey[] => DEPARTMENT_KEYS.filter((d) => !config.layout.skip.includes(d));

export function rolesFor(config: Config): RoleKey[] {
  const active = activeDepartments(config);
  const always = new Set<RoleKey>(['ems', 'ems_lead']);
  const off = new Set<RoleKey>();
  for (const d of DEPARTMENT_KEYS) {
    if (active.includes(d)) continue;
    for (const key of [d, leadRole(d), ...RANK_KEYS[d], ...DIVISION_KEYS[d]]) if (!always.has(key)) off.add(key);
  }
  return ROLE_KEYS.filter((key) => !off.has(key));
}

export const channelName = (config: Config, channel: ChannelPlan): string =>
  config.layout.icons ? `${channel.icon}${config.layout.separator}${channel.name}` : channel.name;

const bare = (text: string): string => text.replace(/\ufe0f/g, '');
export const sameName = (a: string, b: string): boolean => bare(a) === bare(b);

export function isOurName(channel: ChannelPlan, given: string): boolean {
  const current = bare(given);
  const planned = CHANNELS.get(channel.key);
  const icons = [channel.icon, planned?.icon ?? channel.icon].map(bare);
  return [channel.name, ...(channel.before?.names ?? [])].some((name) => {
    if (current === name) return true;
    return icons.some((icon) => {
      if (!current.startsWith(icon) || !current.endsWith(name)) return false;
      const between = current.slice(icon.length, current.length - name.length);
      return between.length <= 3 && !/[\p{L}\p{N}]/u.test(between);
    });
  });
}

export const ROLE_ABOUT: Partial<Record<RoleKey, string>> = {
  on_duty: 'Staff who are helping right now',
  owner: 'Runs the server',
  senior_admin: 'Leads the staff team',
  admin: 'Manages staff, applications and announcements',
  moderator: 'Keeps the game and this Discord fair',
  helper: 'Answers tickets and reports',
  developer: 'Builds the server',
  police: 'Everyone in LSPD, BCSO and SAHP',
  lspd: 'Polices Los Santos',
  bcso: 'Polices Blaine County',
  sahp: 'Patrols the highways',
  ems: 'Treats and transports patients',
  fire: 'Fights fires and rescues people',
  event_team: 'Plans and hosts events',
  creator: 'Streams or makes videos about the server',
  business_owner: 'Runs a business in the city',
  business_staff: 'Works for a business',
  gang_leader: 'Leads a registered gang',
  gang_member: 'Belongs to a registered gang',
  civilian: 'Plays civilian life',
  leave: 'Away for a while, with approval',
  verified: 'Accepted the rules and can use the whole server',
  unverified: 'Just joined and has not verified yet',
};

export const HOISTED: ReadonlySet<RoleKey> = new Set<RoleKey>([
  'on_duty', 'owner', 'senior_admin', 'admin', 'moderator', 'helper', 'developer', 'police_lead', 'police',
  ...DEPARTMENT_KEYS.flatMap((d) => [leadRole(d), d]),
  'event_team', 'creator', 'business_owner', 'gang_leader', 'verified',
]);

export const PICKED_ROLES: readonly RoleKey[] = ['civilian', ...NOTIFY_ROLE_KEYS];

export const V1_ROLE_COLORS: Partial<Record<RoleKey, string>> = {
  owner: '#E5484D',
  senior_admin: '#F76B15',
  admin: '#FFB224',
  moderator: '#4F8CFF',
  helper: '#30A46C',
  developer: '#8E4EC6',
  police: '#3E63DD',
  ems: '#D6409F',
  on_duty: '#12A594',
  verified: '#8B8D98',
  unverified: '#60646C',
};

export interface BotPermission {
  flag: bigint;
  name: string;
  why: string;
  optional?: string;
}

export const BOT_PERMISSIONS: BotPermission[] = [
  { flag: P.ViewChannel, name: 'View Channels', why: 'see the channels it manages' },
  { flag: P.SendMessages, name: 'Send Messages', why: 'post panels, logs and status' },
  { flag: P.EmbedLinks, name: 'Embed Links', why: 'use formatted messages' },
  { flag: P.AttachFiles, name: 'Attach Files', why: 'attach rosters and ticket transcripts' },
  { flag: P.ReadMessageHistory, name: 'Read Message History', why: 'find and edit its own messages' },
  { flag: P.Connect, name: 'Connect', why: 'manage private voice channels (it never joins them)' },
  { flag: P.ManageChannels, name: 'Manage Channels', why: 'create the channels and tickets' },
  { flag: P.ManageRoles, name: 'Manage Roles', why: 'create roles and give them to members' },
  { flag: P.CreatePublicThreads, name: 'Create Public Threads', why: 'keep a dated copy of each roster in a thread', optional: 'weekly roster copies' },
  { flag: P.SendMessagesInThreads, name: 'Send Messages in Threads', why: 'post the weekly copy in that thread', optional: 'weekly roster copies' },
  { flag: P.MentionEveryone, name: 'Mention @everyone, @here, and All Roles', why: 'ping one notification role. The code never pings @everyone or @here', optional: 'notification pings' },
];

export const BOT_PERMISSION_BITS: bigint = BOT_PERMISSIONS.reduce((sum, p) => sum | p.flag, 0n);

export const BOT_CHANNEL_ALLOW = [P.ViewChannel, P.SendMessages, P.EmbedLinks, P.AttachFiles, P.ReadMessageHistory];
export const BOT_THREAD_ALLOW = [P.CreatePublicThreads, P.SendMessagesInThreads];

export const THREAD_FLAGS = [P.CreatePublicThreads, P.CreatePrivateThreads, P.SendMessagesInThreads];
export const MODERATORS: readonly RoleKey[] = RANKS_MODERATOR_UP;
