import { DEPARTMENT_KEYS, DIVISION_KEYS, NOTIFY_ROLE_KEYS, RANK_KEYS, STAFF_RANKS, type CategoryKey, type DepartmentKey, type NotifyRoleKey, type StaffRank } from '../core/types';
import { cleanText } from '../core/util';
import { CATEGORY_PLAN } from '../setup/plan';
import { isObject, merge } from './merge';

export interface RoleLook {
  name: string;
  color: string;
  color2: string;
  icon: string;
}

export interface RankSetting {
  role: string;
  roster: string;
  places: number;
  color: string;
}

export interface DivisionSetting {
  role: string;
  roster: string;
  color: string;
}

export interface DepartmentSetting {
  name: string;
  short: string;
  group: string;
  unit: string;
  ranks: Record<string, RankSetting>;
  divisions: Record<string, DivisionSetting>;
  certifications: string[];
}

export interface Message {
  title: string;
  text: string;
  sections: { title: string; text: string }[];
}

export const EXTRA_APPLICATIONS = ['sheriff', 'highway', 'fire', 'business', 'gang'] as const;
export type ExtraApplication = (typeof EXTRA_APPLICATIONS)[number];

type ExtraRole = Exclude<`${DepartmentKey}_lead` | DepartmentKey, 'ems' | 'ems_lead'> | 'civilian' | 'business_owner' | 'business_staff' | 'gang_leader' | 'gang_member' | 'leave' | NotifyRoleKey;

export type MessageKey =
  | 'start_here' | 'choose_roles' | 'how_to_join' | 'faq' | 'businesses' | 'jobs' | 'gang_info' | 'court_records'
  | 'report_player' | 'ban_appeals' | 'bug_reports'
  | 'app_staff' | 'app_police' | 'app_sheriff' | 'app_highway' | 'app_ems' | 'app_fire' | 'app_business' | 'app_gang'
  | 'department_command' | 'department_training' | 'department_resources' | 'department_leave' | 'department_welcome'
  | 'staff_training' | 'staff_leave';

export interface Community {
  roles: Record<ExtraRole, RoleLook>;
  departments: Record<DepartmentKey, DepartmentSetting>;
  staffPlaces: Record<StaffRank, number>;
  categories: Record<CategoryKey, string>;
  channels: Record<string, { icon: string; name: string; topic: string }>;
  applications: Record<ExtraApplication, { label: string; questions: string[] }>;
  welcomeCard: { enabled: boolean; text: string };
  leave: { maxDays: number };
  rosters: { paper: 'letter' | 'a4'; previewMembers: number; inactiveDays: number; dailyRefreshHour: number; weeklyCopyDay: number };
  messages: Record<MessageKey, Message>;
}

const mix = (from: string, to: string, share: number): string =>
  `#${[1, 3, 5]
    .map((i) => {
      const a = parseInt(from.slice(i, i + 2), 16);
      const b = parseInt(to.slice(i, i + 2), 16);
      return Math.round(a + (b - a) * share)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`.toUpperCase();

type RankLine = [role: string, roster: string, places: number];
type DivisionLine = [role: string, roster: string];

function department(
  key: DepartmentKey,
  base: { name: string; short: string; group: string; unit: string; certifications: string[] },
  colors: [strong: string, soft: string],
  ranks: RankLine[],
  divisions: DivisionLine[],
): DepartmentSetting {
  const id = (full: string): string => full.slice(key.length + 1);
  return {
    name: base.name,
    short: base.short,
    group: base.group,
    unit: base.unit,
    ranks: Object.fromEntries(
      RANK_KEYS[key].map((full, i) => [id(full), { role: ranks[i]![0], roster: ranks[i]![1], places: ranks[i]![2], color: mix(colors[0], colors[1], i / (ranks.length - 1)) }]),
    ),
    divisions: Object.fromEntries(DIVISION_KEYS[key].map((full, i) => [id(full), { role: divisions[i]![0], roster: divisions[i]![1], color: mix(colors[1], '#FFFFFF', 0.25) }])),
    certifications: base.certifications,
  };
}

const look = (name: string, color: string, color2 = '', icon = ''): RoleLook => ({ name, color, color2, icon });

export const COMMUNITY_DEFAULTS: Community = {
  roles: {
    lspd_lead: look('LSPD Command', '#2F6BE0', '#7FA8FF', '🚓'),
    lspd: look('LSPD', '#5B8DEF', '', '🚓'),
    bcso_lead: look('BCSO Command', '#A98B3E', '#D9C27A', '🤠'),
    bcso: look('BCSO', '#BFA45C', '', '🤠'),
    sahp_lead: look('SAHP Command', '#2C9C8F', '#7FD6C6', '🚔'),
    sahp: look('SAHP', '#4FB8AA', '', '🚔'),
    fire_lead: look('Fire Command', '#D9432F', '#FF9A5C', '🚒'),
    fire: look('Fire', '#E8705A', '', '🚒'),
    civilian: look('Civilian', '#8FA98F'),
    business_owner: look('Business Owner', '#C9A227', '', '🏪'),
    business_staff: look('Business Staff', '#D8BE6A'),
    gang_leader: look('Gang Leader', '#9B4F7C', '', '🎲'),
    gang_member: look('Gang Member', '#B77B9C'),
    leave: look('Leave of Absence', '#7C8794'),
    notify_announcements: look('Announcement Pings', '#8B95A3'),
    notify_updates: look('Update Pings', '#8B95A3'),
    notify_events: look('Event Pings', '#8B95A3'),
    notify_city: look('City News Pings', '#8B95A3'),
    notify_polls: look('Poll Pings', '#8B95A3'),
  },
  departments: {
    lspd: department(
      'lspd',
      { name: 'Los Santos Police Department', short: 'LSPD', group: 'lspd', unit: 'Patrol', certifications: ['Firearms', 'Pursuit', 'Radar', 'Field training', 'Breaching', 'K9 handler', 'Pilot', 'Interview', 'Negotiator'] },
      ['#3D78EA', '#9DBBF7'],
      [
        ['Chief of Police', 'Chief of Police', 1],
        ['Assistant Chief', 'Assistant Chief', 1],
        ['LSPD Captain', 'Captain', 2],
        ['LSPD Lieutenant', 'Lieutenant', 3],
        ['LSPD Sergeant', 'Sergeant', 4],
        ['LSPD Corporal', 'Corporal', 4],
        ['Senior Officer', 'Senior Officer', 6],
        ['Police Officer', 'Officer', 10],
        ['LSPD Cadet', 'Cadet', 4],
      ],
      [
        ['LSPD Training', 'Training'],
        ['LSPD SWAT', 'SWAT'],
        ['LSPD K9', 'K9'],
        ['LSPD Traffic', 'Traffic'],
        ['LSPD Air', 'Air'],
        ['LSPD Detective', 'Detective'],
      ],
    ),
    bcso: department(
      'bcso',
      { name: 'Blaine County Sheriff', short: 'BCSO', group: 'bcso', unit: 'Patrol', certifications: ['Firearms', 'Pursuit', 'Off-road', 'Field training', 'Breaching', 'K9 handler', 'Pilot', 'Interview', 'Boat'] },
      ['#B4933F', '#DCC98E'],
      [
        ['Sheriff', 'Sheriff', 1],
        ['Undersheriff', 'Undersheriff', 1],
        ['BCSO Captain', 'Captain', 1],
        ['BCSO Lieutenant', 'Lieutenant', 2],
        ['BCSO Sergeant', 'Sergeant', 3],
        ['BCSO Corporal', 'Corporal', 3],
        ['Senior Deputy', 'Senior Deputy', 5],
        ['Deputy', 'Deputy', 8],
        ['BCSO Cadet', 'Cadet', 3],
      ],
      [
        ['BCSO Training', 'Training'],
        ['BCSO SWAT', 'SWAT'],
        ['BCSO K9', 'K9'],
        ['BCSO Air', 'Air'],
        ['BCSO Detective', 'Detective'],
      ],
    ),
    sahp: department(
      'sahp',
      { name: 'San Andreas Highway Patrol', short: 'SAHP', group: 'sahp', unit: 'Patrol', certifications: ['Firearms', 'Pursuit', 'Radar', 'Motorcycle', 'Field training', 'K9 handler', 'Pilot', 'Crash investigation'] },
      ['#33A596', '#9ADACF'],
      [
        ['SAHP Chief', 'Chief', 1],
        ['Deputy Chief', 'Deputy Chief', 1],
        ['SAHP Captain', 'Captain', 1],
        ['SAHP Lieutenant', 'Lieutenant', 2],
        ['SAHP Sergeant', 'Sergeant', 3],
        ['SAHP Corporal', 'Corporal', 3],
        ['Senior Trooper', 'Senior Trooper', 5],
        ['Trooper', 'Trooper', 8],
        ['SAHP Cadet', 'Cadet', 3],
      ],
      [
        ['SAHP Training', 'Training'],
        ['SAHP K9', 'K9'],
        ['SAHP Traffic', 'Traffic'],
        ['SAHP Air', 'Air'],
      ],
    ),
    ems: department(
      'ems',
      { name: 'Emergency Medical Services', short: 'EMS', group: 'ems', unit: 'Response', certifications: ['Advanced life support', 'Surgery', 'Field training', 'Pilot', 'Ambulance driver', 'Water rescue'] },
      ['#E0558C', '#F5B3CC'],
      [
        ['EMS Chief', 'Chief', 1],
        ['EMS Deputy Chief', 'Deputy Chief', 1],
        ['EMS Captain', 'Captain', 1],
        ['EMS Lieutenant', 'Lieutenant', 2],
        ['Senior Paramedic', 'Senior Paramedic', 4],
        ['Paramedic', 'Paramedic', 8],
        ['EMT', 'EMT', 8],
        ['EMS Cadet', 'Cadet', 4],
      ],
      [
        ['EMS Training', 'Training'],
        ['EMS Air', 'Air'],
      ],
    ),
    fire: department(
      'fire',
      { name: 'Los Santos Fire Department', short: 'Fire', group: 'fire', unit: 'Station', certifications: ['Ladder', 'Pump operator', 'Hazmat', 'Rope rescue', 'Water rescue', 'Field training', 'First aid'] },
      ['#E0563F', '#F7B49B'],
      [
        ['Fire Chief', 'Fire Chief', 1],
        ['Fire Deputy Chief', 'Deputy Chief', 1],
        ['Battalion Chief', 'Battalion Chief', 1],
        ['Fire Captain', 'Captain', 2],
        ['Fire Lieutenant', 'Lieutenant', 3],
        ['Engineer', 'Engineer', 3],
        ['Firefighter', 'Firefighter', 8],
        ['Fire Cadet', 'Cadet', 3],
      ],
      [
        ['Fire Training', 'Training'],
        ['Fire Rescue', 'Rescue'],
      ],
    ),
  },
  staffPlaces: { helper: 6, moderator: 4, admin: 3, senior_admin: 2, owner: 1 },
  categories: Object.fromEntries(CATEGORY_PLAN.map((c) => [c.key, c.name])) as Record<CategoryKey, string>,
  channels: Object.fromEntries(CATEGORY_PLAN.flatMap((c) => c.channels.map((x) => [x.key, { icon: x.icon, name: x.name, topic: x.topic ?? '' }]))),
  applications: {
    sheriff: { label: 'Sheriff', questions: ['What is your character name?', 'What police roleplay experience do you have?', 'Why the county and not the city?', 'You are alone and help is far away. Now what?'] },
    highway: { label: 'Highway Patrol', questions: ['What is your character name?', 'What police roleplay experience do you have?', 'Describe how you handle a crash scene.', 'When do you stop a pursuit?'] },
    fire: { label: 'Fire', questions: ['What is your character name?', 'What fire or rescue roleplay have you done?', 'You arrive first at a house fire. What now?', 'When can you play each week?'] },
    business: { label: 'Business', questions: ['What is the name of the business?', 'What does it sell or offer?', 'Who will work there?', 'When is it open?', 'What does it add for other players?'] },
    gang: { label: 'Gang', questions: ['What is the name of the gang?', 'Who are the members?', 'What is the story behind it?', 'Which area and colors do you want?', 'How do you make losing fun for others?'] },
  },
  welcomeCard: { enabled: true, text: 'Welcome to {server}' },
  leave: { maxDays: 60 },
  rosters: { paper: 'letter', previewMembers: 60, inactiveDays: 14, dailyRefreshHour: 5, weeklyCopyDay: 1 },
  messages: {
    start_here: { title: 'Find your way around', text: 'Everything in one place. Channels you cannot open yet appear after you verify.', sections: [] },
    choose_roles: {
      title: 'Choose your roles',
      text: 'Pick which news you want to be pinged for. You can change it here at any time.',
      sections: [
        { title: 'How it works', text: 'Press the button, tick what you want, and close the menu. Anything you leave unticked is removed.' },
        { title: 'Looking for a job role?', text: 'Police, EMS, Fire, business and gang roles come with an application. Start in {police_applications}, {ems_applications} or one of the other application channels.' },
      ],
    },
    how_to_join: {
      title: 'How to join the game server',
      text: 'You need a legal copy of GTA V on PC. It takes about ten minutes the first time.',
      sections: [
        { title: '1. Install FiveM', text: 'Download it from https://fivem.net and start it once. It finds your copy of GTA V by itself.' },
        { title: '2. Link your Discord', text: 'Open the Discord desktop app, sign in, then start FiveM. Your roles only work in the game when both are open.' },
        { title: '3. Connect', text: 'Press Play in FiveM and search for {server}. Check {server_status} first to see if it is online.' },
        { title: '4. Make your character', text: 'Choose a believable name and a short background. You keep the same character every time you join.' },
        { title: 'It does not work?', text: 'Restart FiveM and try again. Still stuck? Open a ticket in {create_ticket} and add a picture of the error.' },
      ],
    },
    faq: { title: 'Common questions', text: 'Not in the list? Ask in {general}, or open a ticket in {create_ticket}.', sections: [] },
    businesses: {
      title: 'Businesses in the city',
      text: 'Business owners post here: who they are, when they are open and what they sell.',
      sections: [
        { title: 'Owners', text: 'One message per business. Edit it when something changes instead of posting again.' },
        { title: 'Start your own', text: 'Apply in {business_applications}. An approved owner gets the {role:business_owner} role and can post here.' },
      ],
    },
    jobs: {
      title: 'Jobs in the city',
      text: 'Business owners look for staff here. Answer them in the game, or send them a direct message.',
      sections: [
        { title: 'A good job post', text: 'Name of the business, what the job is, the hours, the pay and who to talk to.' },
        { title: 'Public jobs', text: 'The police departments, EMS and Fire hire through the application channels.' },
      ],
    },
    gang_info: {
      title: 'Gangs and crews',
      text: 'Gangs make the city interesting when everybody around them has fun too.',
      sections: [
        { title: 'Register first', text: 'Apply in {gang_applications}. The leader gets the {role:gang_leader} role. Members get theirs from an Admin.' },
        { title: 'Conflicts need a story', text: 'There is a reason before there is a fight, and the other side gets a chance to respond.' },
        { title: 'Losing is part of it', text: 'Play out arrests, injuries and losses. Do not log off to avoid them.' },
        { title: 'Keep it in the city', text: 'What characters say to each other never moves to Discord messages between players.' },
      ],
    },
    court_records: {
      title: 'Court records',
      text: 'Verdicts and hearings from the city court. Police Command posts them here. Everything is fiction and about characters.',
      sections: [
        { title: 'What a record contains', text: 'Case number, character name, charges, verdict and sentence, and the date.' },
        { title: 'Disagree with a verdict?', text: 'Ask for a new hearing in the game. For a rule problem, open a ticket in {create_ticket}.' },
      ],
    },
    report_player: {
      title: 'Report a player',
      text: 'Something happened that breaks the rules? Tell staff in private. The other player does not see who reported them.',
      sections: [
        { title: 'In the game', text: 'Type /report. Staff on duty see it right away.' },
        { title: 'Here', text: 'Press the button and describe it. A private channel opens where you can add pictures or a video.' },
        { title: 'What helps', text: 'The name or server ID of the player, the time, and what happened before and after.' },
      ],
    },
    ban_appeals: {
      title: 'Appeal a ban',
      text: 'If you think a ban was wrong, or you have learned from it, ask staff to look again.',
      sections: [
        { title: 'How it works', text: 'Press the button and answer honestly. A private channel opens. Another staff member than the one who banned you looks at it where possible.' },
        { title: 'Good to know', text: 'One appeal per ban. Asking again and again does not make it faster.' },
      ],
    },
    bug_reports: {
      title: 'Report a bug',
      text: 'Found something broken? Press the button and tell the developers how to see it too.',
      sections: [
        { title: 'A useful report', text: 'What you did, what you expected, and what happened instead. The place in the city helps.' },
        { title: 'Found a way to get money or items?', text: 'Report it and stop using it. Keeping quiet about an exploit is against the rules.' },
      ],
    },
    app_staff: {
      title: 'Join the staff team',
      text: 'Staff keep the server fair and help players who are stuck. You start as Helper.',
      sections: [{ title: 'What we look for', text: 'Calm under pressure, clear writing, and time to be there every week.' }],
    },
    app_police: {
      title: 'Join the LSPD',
      text: 'Patrol Los Santos, solve cases and keep the city safe. You start as Cadet.',
      sections: [{ title: 'What we look for', text: 'You play fair scenes, you know when to talk and when to act, and you can take orders.' }],
    },
    app_sheriff: {
      title: 'Join the Blaine County Sheriff',
      text: 'Sandy Shores, Paleto Bay and everything in between. Long roads, few people and help that is far away.',
      sections: [{ title: 'What we look for', text: 'You can work alone, you know the people of the county, and you stay calm when backup takes a while.' }],
    },
    app_highway: {
      title: 'Join the Highway Patrol',
      text: 'Traffic stops, crash scenes and pursuits on the highways of San Andreas.',
      sections: [{ title: 'What we look for', text: 'You drive well, you put safety first, and you write clear reports.' }],
    },
    app_ems: {
      title: 'Join EMS',
      text: 'Treat patients in the street, bring them to hospital and be the calm voice in a bad scene.',
      sections: [{ title: 'What we look for', text: 'You take your time with a patient and you help everyone, whatever side they are on.' }],
    },
    app_fire: {
      title: 'Join the Fire Department',
      text: 'House fires, crashes and rescues. Fire works closely with EMS and the police.',
      sections: [{ title: 'What we look for', text: 'You work as a team, you follow the plan of the officer in charge, and you never go in alone.' }],
    },
    app_business: {
      title: 'Open a business',
      text: 'A bar, a garage, a newspaper or something nobody thought of yet. Tell us what it adds to the city.',
      sections: [{ title: 'After approval', text: 'You get the Business Owner role, you can post in {businesses} and {jobs}, and Admins help with the setup in the game.' }],
    },
    app_gang: {
      title: 'Register a gang',
      text: 'Read {gang_info} first. Then tell us who you are and what story you want to play.',
      sections: [{ title: 'After approval', text: 'You get the Gang Leader role. Send an Admin the list of your members and they get theirs.' }],
    },
    department_command: {
      title: '{short} Command',
      text: 'Applications, leave requests and transfers for {department} arrive in this channel. You can manage people below your own rank, never yourself.',
      sections: [
        { title: 'People', text: '`/hire` puts someone on the roster\n`/promote` and `/demote` move them one rank\n`/transfer` moves them to a division or another department\n`/discharge` ends their service' },
        { title: 'Skills and notes', text: '`/training add` and `/training remove` keep certifications up to date\n`/roster note` writes the note on the roster' },
        { title: 'Roster', text: 'It updates by itself about 30 seconds after a change. You find it in {roster}, with the buttons to download or refresh it.' },
      ],
    },
    department_training: {
      title: '{short} training',
      text: 'Everyone starts as a cadet. These steps are the same for all.',
      sections: [
        { title: '1. Learn the basics', text: 'Read {resources} and ride along with an experienced colleague twice.' },
        { title: '2. Lead a scene', text: 'You lead a normal call while your trainer watches and only steps in when needed.' },
        { title: '3. Final talk', text: 'You go through one scene together. Your trainer adds the certification with `/training add`, and Command decides about the promotion.' },
      ],
    },
    department_resources: {
      title: '{short} resources',
      text: 'Handbooks and useful links for {department}. Command adds them below this message.',
      sections: [
        { title: 'Hours', text: 'Your hours count when your {short} job is active in the game. If the game does not report that, use the buttons below. They only work while you are in the game.' },
        { title: 'Your place on the roster', text: '{roster} shows your badge, callsign, rank and certifications. Something wrong? Tell Command.' },
      ],
    },
    department_leave: {
      title: 'Going away for a while?',
      text: 'Ask for leave and your place stays yours. Command sees your reason, the rest of {short} only sees until when you are away.',
      sections: [
        { title: 'Ask', text: 'Press the button, or use `/loa request`. You get a message with the decision.' },
        { title: 'Back early?', text: 'Use `/loa end`. On the last day it ends by itself.' },
      ],
    },
    department_welcome: { title: 'Welcome to {short}', text: '{member} joined {department} as **{rank}**.\nCallsign **{callsign}**, badge **{badge}**.\n\nStart in {training} and find the handbooks in {resources}.', sections: [] },
    staff_training: {
      title: 'New on the team',
      text: 'Your first week as Helper. Ask for help when you are not sure. Nobody expects you to know everything.',
      sections: [
        { title: 'Day one', text: 'Read {staff_guide} and {rules}. Link your Discord to FiveM, join the game and check that `/reports` opens.' },
        { title: 'First week', text: 'Watch how others answer tickets and reports. Then claim a few easy ones yourself.' },
        { title: 'Always', text: 'Hear both sides, write down why you decided something, and leave reports about friends to someone else.' },
      ],
    },
    staff_leave: {
      title: 'Going away for a while?',
      text: 'Ask for leave and your rank stays yours. Admins see your reason, the team only sees until when you are away.',
      sections: [
        { title: 'Ask', text: 'Press the button, or use `/loa request`. You get a message with the decision.' },
        { title: 'Back early?', text: 'Use `/loa end`. On the last day it ends by itself.' },
      ],
    },
  },
};

const HEX = /^#[0-9a-f]{6}$/i;
const EMOJI = /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f\p{Emoji_Modifier}]{0,10}$/u;

export function loadCommunity(raw: unknown): { community: Community; problems: string[] } {
  const problems: string[] = [];
  if (!isObject(raw)) {
    return {
      community: structuredClone(COMMUNITY_DEFAULTS),
      problems: ['config/community.js did not load, usually because of a missing comma or quote. Defaults are used until it is fixed.'],
    };
  }
  const base = COMMUNITY_DEFAULTS;
  const c = merge(base, raw, 'community', problems) as Community;

  const text = (group: any, key: string, from: any, max: number, path: string, empty = false): void => {
    const v = cleanText(group[key], max + 1);
    if ((!v && !empty) || v.length > max) {
      problems.push(`${path} must have ${empty ? 0 : 1} to ${max} characters. The default is used.`);
      group[key] = from[key];
    } else group[key] = v;
  };
  const number = (group: any, key: string, from: any, min: number, max: number, path: string): void => {
    if (Number.isInteger(group[key]) && group[key] >= min && group[key] <= max) return;
    problems.push(`${path} must be a whole number from ${min} to ${max}. ${from[key]} is used.`);
    group[key] = from[key];
  };
  const color = (group: any, key: string, from: any, path: string, empty = false): void => {
    if (HEX.test(group[key]) || (empty && group[key] === '')) return;
    problems.push(`${path} must look like #4F8CFF${empty ? ' or stay empty' : ''}. ${empty ? 'It is ignored' : 'The default is used'}.`);
    group[key] = empty ? '' : from[key];
  };
  const icon = (group: any, path: string, from = ''): void => {
    if (group.icon === '' || EMOJI.test(group.icon)) return;
    problems.push(`${path} must be one standard emoji. ${from ? 'The default is used' : 'It is ignored'}.`);
    group.icon = from;
  };
  const unique = (names: string[], where: string, restore: () => void): void => {
    const seen = new Set<string>();
    const twice = names.find((n) => (seen.has(n.toLowerCase()) ? true : (seen.add(n.toLowerCase()), false)));
    if (!twice) return;
    problems.push(`${where} uses "${twice}" twice. The defaults are used.`);
    restore();
  };

  for (const key of Object.keys(base.roles) as (keyof Community['roles'])[]) {
    text(c.roles[key], 'name', base.roles[key], 100, `roles.${key}.name`);
    color(c.roles[key], 'color', base.roles[key], `roles.${key}.color`);
    color(c.roles[key], 'color2', base.roles[key], `roles.${key}.color2`, true);
    icon(c.roles[key], `roles.${key}.icon`);
  }
  for (const d of DEPARTMENT_KEYS) {
    const own = c.departments[d];
    const from = base.departments[d];
    const path = `departments.${d}`;
    text(own, 'name', from, 60, `${path}.name`);
    text(own, 'short', from, 12, `${path}.short`);
    text(own, 'unit', from, 20, `${path}.unit`);
    if (!/^[\w-]{0,20}$/.test(own.group)) {
      problems.push(`${path}.group must be the name of an ox_core group, for example ${from.group}. The default is used.`);
      own.group = from.group;
    }
    for (const rank of Object.keys(from.ranks)) {
      text(own.ranks[rank], 'role', from.ranks[rank], 100, `${path}.ranks.${rank}.role`);
      text(own.ranks[rank], 'roster', from.ranks[rank], 30, `${path}.ranks.${rank}.roster`);
      number(own.ranks[rank], 'places', from.ranks[rank], 0, 50, `${path}.ranks.${rank}.places`);
      color(own.ranks[rank], 'color', from.ranks[rank], `${path}.ranks.${rank}.color`);
    }
    for (const division of Object.keys(from.divisions)) {
      text(own.divisions[division], 'role', from.divisions[division], 100, `${path}.divisions.${division}.role`);
      text(own.divisions[division], 'roster', from.divisions[division], 20, `${path}.divisions.${division}.roster`);
      color(own.divisions[division], 'color', from.divisions[division], `${path}.divisions.${division}.color`);
    }
    unique(Object.values(own.ranks).map((r) => r.roster), `${path}.ranks`, () => (own.ranks = structuredClone(from.ranks)));
    unique(Object.values(own.divisions).map((r) => r.roster), `${path}.divisions`, () => (own.divisions = structuredClone(from.divisions)));
    const good = own.certifications.length <= 25 && own.certifications.every((x) => typeof x === 'string' && /^[^,\n]{1,30}$/.test(x.trim()));
    if (!good || new Set(own.certifications).size !== own.certifications.length) {
      problems.push(`${path}.certifications needs up to 25 different names of at most 30 characters, without commas. The default is used.`);
      own.certifications = [...from.certifications];
    } else own.certifications = own.certifications.map((x) => cleanText(x, 30));
  }
  unique(DEPARTMENT_KEYS.map((d) => c.departments[d].short), 'departments', () => (c.departments = structuredClone(base.departments)));

  for (const rank of STAFF_RANKS) number(c.staffPlaces, rank, base.staffPlaces, 0, 50, `staffPlaces.${rank}`);
  for (const key of Object.keys(base.categories) as CategoryKey[]) text(c.categories, key, base.categories, 100, `categories.${key}`);
  for (const plan of CATEGORY_PLAN.flatMap((x) => x.channels)) {
    const own = c.channels[plan.key]!;
    const from = base.channels[plan.key]!;
    const path = `channels.${plan.key}`;
    text(own, 'name', from, 90, `${path}.name`);
    if (!plan.voice && !/^[\p{Ll}\p{Lo}\p{N}_-]+$/u.test(own.name)) {
      problems.push(`${path}.name may only have small letters, numbers, - and _. The default is used.`);
      own.name = from.name;
    }
    icon(own, `${path}.icon`, from.icon);
    if (own.icon === '') own.icon = from.icon;
    text(own, 'topic', from, 500, `${path}.topic`, plan.voice);
  }
  for (const type of EXTRA_APPLICATIONS) {
    text(c.applications[type], 'label', base.applications[type], 40, `applications.${type}.label`);
    const q = c.applications[type].questions;
    if (q.length < 1 || q.length > 5 || !q.every((x) => typeof x === 'string' && x.trim() && x.length <= 45)) {
      problems.push(`applications.${type}.questions needs 1 to 5 questions of at most 45 characters each. The default is used.`);
      c.applications[type].questions = [...base.applications[type].questions];
    }
  }
  text(c.welcomeCard, 'text', base.welcomeCard, 60, 'welcomeCard.text');
  number(c.leave, 'maxDays', base.leave, 1, 365, 'leave.maxDays');
  if (c.rosters.paper !== 'letter' && c.rosters.paper !== 'a4') {
    problems.push("rosters.paper must be 'letter' or 'a4'. The default is used.");
    c.rosters.paper = base.rosters.paper;
  }
  number(c.rosters, 'previewMembers', base.rosters, 10, 80, 'rosters.previewMembers');
  number(c.rosters, 'inactiveDays', base.rosters, 3, 180, 'rosters.inactiveDays');
  number(c.rosters, 'dailyRefreshHour', base.rosters, 0, 23, 'rosters.dailyRefreshHour');
  number(c.rosters, 'weeklyCopyDay', base.rosters, 0, 6, 'rosters.weeklyCopyDay');
  for (const key of Object.keys(base.messages) as MessageKey[]) {
    const own = c.messages[key];
    text(own, 'title', base.messages[key], 200, `messages.${key}.title`);
    text(own, 'text', base.messages[key], 1500, `messages.${key}.text`);
    const good = own.sections.length <= 8 && own.sections.every((s) => isObject(s) && typeof s.title === 'string' && s.title.trim() && s.title.length <= 150 && typeof s.text === 'string' && s.text.trim() && s.text.length <= 700);
    if (!good || own.sections.reduce((n, s) => n + s.title.length + s.text.length, 0) > 3000) {
      problems.push(`messages.${key}.sections needs up to 8 parts, each with a title of at most 150 and a text of at most 700 characters, together at most 3000. The default is used.`);
      own.sections = structuredClone(base.messages[key].sections);
    }
  }
  return { community: c, problems };
}

export const NOTIFY_TEXT: Record<NotifyRoleKey, string> = {
  notify_announcements: 'News from the team',
  notify_updates: 'Changes on the game server',
  notify_events: 'New events',
  notify_city: 'City news',
  notify_polls: 'New polls',
};
export const NOTIFY_ROLES: readonly NotifyRoleKey[] = NOTIFY_ROLE_KEYS;
