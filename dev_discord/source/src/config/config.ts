import { BASE_ROLE_KEYS, DEPARTMENT_KEYS, isStaffRank, OPTIONAL_CATEGORIES, type BaseRoleKey, type RoleKey, type StaffRank } from '../core/types';
import { cleanText } from '../core/util';
import { EXTRA_APPLICATIONS, loadCommunity, type Community, type ExtraApplication, type RoleLook } from './community';
import { isObject, merge } from './merge';

export type BaseApplication = 'staff' | 'police' | 'ems';
export type ApplicationType = BaseApplication | ExtraApplication;
const BASE_APPLICATIONS: BaseApplication[] = ['staff', 'police', 'ems'];
export const APPLICATION_TYPES: ApplicationType[] = ['staff', 'police', 'sheriff', 'highway', 'ems', 'fire', 'business', 'gang'];

export interface Form {
  label: string;
  questions: string[];
}

export interface FileConfig {
  branding: { serverName: string; color: string; footer: string; bannerUrl: string; connectUrl: string };
  layout: { icons: boolean; separator: string; skip: string[] };
  roles: Record<BaseRoleKey, RoleLook>;
  minimumRank: {
    staffManage: StaffRank;
    staffView: StaffRank;
    permissionsCheck: StaffRank;
    permissionsSync: StaffRank;
    playerLookup: StaffRank;
    identifiersView: StaffRank;
    serverAnnounce: StaffRank;
    ticketsHandle: StaffRank;
    reportsHandle: StaffRank;
    applicationsReview: StaffRank;
  };
  permissions: { outageMinutes: number; showLinkingHint: boolean; linkingSteps: string };
  duty: { automatic: boolean; requireInGame: boolean };
  tickets: { maxOpenPerPerson: number; categories: { id: string; label: string; description: string }[] };
  applications: { cooldownDays: number } & Record<BaseApplication, Form>;
  reports: { cooldownSeconds: number; maxOpenPerPlayer: number; categories: string[] };
  status: { updateSeconds: number };
  logs: { flushSeconds: number };
  text: {
    welcome: string;
    rules: { title: string; text: string }[];
    ruleBreaks: string;
    verify: string;
    tickets: string;
    applications: string;
    questions: { question: string; answer: string }[];
  };
}

export type Config = Omit<FileConfig, 'roles'> & {
  roles: Record<RoleKey, RoleLook>;
  community: Community;
  forms: Record<ApplicationType, Form>;
};

export const DEFAULTS: FileConfig = {
  branding: { serverName: 'Dev server', color: '#4F8CFF', footer: 'Dev Control', bannerUrl: '', connectUrl: '' },
  layout: { icons: true, separator: '┃', skip: [] },
  roles: {
    on_duty: { name: 'Staff On Duty', color: '#000000', color2: '', icon: '🟢' },
    owner: { name: 'Owner', color: '#F2B33D', color2: '#FF7A59', icon: '👑' },
    senior_admin: { name: 'Senior Admin', color: '#EF5D60', color2: '#FF9E6B', icon: '💎' },
    admin: { name: 'Admin', color: '#F58549', color2: '#FFC46B', icon: '⭐' },
    moderator: { name: 'Moderator', color: '#3DBE7B', color2: '#9BE36B', icon: '🔨' },
    helper: { name: 'Helper', color: '#3CC4C4', color2: '#7BE0B8', icon: '🤝' },
    developer: { name: 'Developer', color: '#A57CF5', color2: '#F08BD9', icon: '🔧' },
    police_lead: { name: 'Police Command', color: '#3B82F6', color2: '#8AB8FF', icon: '🚓' },
    police: { name: 'Police', color: '#6CA0F5', color2: '', icon: '🚓' },
    ems_lead: { name: 'EMS Command', color: '#EC5C93', color2: '#FFA0B8', icon: '🚑' },
    ems: { name: 'EMS', color: '#F48FB1', color2: '', icon: '🚑' },
    event_team: { name: 'Event Team', color: '#B5D84B', color2: '', icon: '🎉' },
    creator: { name: 'Content Creator', color: '#D9A066', color2: '', icon: '🎥' },
    verified: { name: 'Verified Member', color: '#A9B4C2', color2: '', icon: '' },
    unverified: { name: 'Unverified', color: '#6D7683', color2: '', icon: '' },
  },
  minimumRank: {
    staffManage: 'admin',
    staffView: 'helper',
    permissionsCheck: 'moderator',
    permissionsSync: 'admin',
    playerLookup: 'moderator',
    identifiersView: 'admin',
    serverAnnounce: 'admin',
    ticketsHandle: 'helper',
    reportsHandle: 'helper',
    applicationsReview: 'admin',
  },
  permissions: {
    outageMinutes: 10,
    showLinkingHint: true,
    linkingSteps:
      'Staff access needs a linked Discord. 1) Open the Discord desktop app and sign in. 2) Fully close FiveM. 3) Open FiveM again and rejoin.',
  },
  duty: { automatic: true, requireInGame: true },
  tickets: {
    maxOpenPerPerson: 2,
    categories: [
      { id: 'support', label: 'General support', description: 'Questions and help' },
      { id: 'bug', label: 'Bug report', description: 'Something is broken' },
      { id: 'player', label: 'Player issue', description: 'A problem with another player' },
      { id: 'appeal', label: 'Appeal', description: 'Ask staff to review a punishment' },
    ],
  },
  applications: {
    cooldownDays: 14,
    staff: {
      label: 'Staff',
      questions: [
        'How old are you, and your time zone?',
        'What staff experience do you have?',
        'Why do you want to join the staff team?',
        'A friend breaks a rule. What do you do?',
        'How many hours can you give each week?',
      ],
    },
    police: {
      label: 'Police',
      questions: [
        'What is your character name?',
        'What police roleplay experience do you have?',
        'Describe how you run a traffic stop.',
        'When is force justified?',
      ],
    },
    ems: {
      label: 'EMS',
      questions: [
        'What is your character name?',
        'What medical roleplay experience do you have?',
        'How do you treat an unconscious patient?',
        'When can you play each week?',
      ],
    },
  },
  reports: {
    cooldownSeconds: 120,
    maxOpenPerPlayer: 3,
    categories: ['Cheating', 'Rule break', 'Harassment', 'Bug', 'Other'],
  },
  status: { updateSeconds: 60 },
  logs: { flushSeconds: 3 },
  text: {
    welcome: 'Good to have you here. This is the home of our FiveM community. Three quick steps and the whole server is yours.',
    rules: [
      { title: 'Respect everyone', text: 'No harassment, hate speech, threats or discrimination, in the game or in Discord.' },
      { title: 'Play fair', text: 'No cheating, exploiting or using bugs. Found a bug? Report it.' },
      { title: 'Protect privacy', text: "Never share personal information, yours or anyone else's." },
      { title: 'Keep it clean', text: 'No spam, advertising, or shocking or sexual content.' },
      { title: 'Use the right channel', text: 'Read the line at the top of a channel before you post.' },
      { title: 'Settle things in private', text: 'Do not argue about staff decisions in public channels. Open a ticket instead.' },
      { title: 'Listen to staff', text: 'Staff have the final say when the rules do not cover a situation.' },
    ],
    ruleBreaks: 'Staff choose what fits: a reminder, a warning, a kick or a ban. If you think it was wrong, open a ticket and choose Appeal.',
    verify: 'One click opens the rest of the server for you.',
    tickets: 'Need help from staff? Choose a category below. A private channel opens for you, and only you and the staff team can see it.',
    applications: 'Want to do more than play? Pick a team below. A real person reads every application, so take your time.',
    questions: [
      { question: 'How do I report a player?', answer: 'Type /report in the game. You can follow it with /myreports. Not in the game? Open a ticket in {create_ticket}.' },
      { question: 'How do I join the police, EMS or the staff team?', answer: 'Open the Applications category. Every team has its own channel with a form, for example {applications} for staff. You get a message with the decision.' },
      { question: 'I am staff, but I have no access in the game.', answer: 'Link Discord to FiveM: open the Discord desktop app and sign in, close FiveM completely, then start FiveM and join again.' },
      { question: 'I was punished and think it was wrong.', answer: 'Open a ticket in {create_ticket} and choose Appeal.' },
      { question: 'I have an idea for the server.', answer: 'Post it in {suggestions}. One idea per message.' },
    ],
  },
};

export function loadConfig(raw: unknown): { config: FileConfig; problems: string[] } {
  const problems: string[] = [];
  if (!isObject(raw)) {
    return {
      config: structuredClone(DEFAULTS),
      problems: ['config/config.js did not load, usually because of a missing comma or quote. Defaults are used until it is fixed.'],
    };
  }
  const c = merge(DEFAULTS, raw, 'config', problems) as FileConfig;

  const number = (group: any, key: string, base: any, min: number, max: number, path: string): void => {
    const v = group[key];
    if (!Number.isInteger(v) || v < min || v > max) {
      problems.push(`${path} must be a whole number from ${min} to ${max}. ${base[key]} is used.`);
      group[key] = base[key];
    }
  };
  const text = (group: any, key: string, base: any, max: number, path: string): void => {
    const v = cleanText(group[key], max + 1);
    if (!v || v.length > max) {
      problems.push(`${path} must have 1 to ${max} characters. The default is used.`);
      group[key] = base[key];
    } else group[key] = v;
  };
  const link = (group: any, key: string, path: string): void => {
    const v = cleanText(group[key], 501);
    if (v && !/^https:\/\/[^\s"<>]{4,490}$/.test(v)) {
      problems.push(`${path} must start with https:// or stay empty. It is ignored.`);
      group[key] = '';
    } else group[key] = v;
  };
  const color = (group: any, base: any, path: string): void => {
    if (!/^#[0-9a-f]{6}$/i.test(group.color)) {
      problems.push(`${path}.color must look like #4F8CFF. The default is used.`);
      group.color = base.color;
    }
  };
  const list = <T>(items: unknown[], base: T[], max: number, valid: (item: any) => boolean, path: string, rule: string): T[] => {
    if (items.length >= 1 && items.length <= max && items.every(valid)) return items as T[];
    problems.push(`${path} ${rule} The default is used.`);
    return structuredClone(base);
  };
  const shortText = (max: number) => (v: unknown): boolean => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

  text(c.branding, 'serverName', DEFAULTS.branding, 80, 'branding.serverName');
  text(c.branding, 'footer', DEFAULTS.branding, 80, 'branding.footer');
  color(c.branding, DEFAULTS.branding, 'branding');
  link(c.branding, 'bannerUrl', 'branding.bannerUrl');
  link(c.branding, 'connectUrl', 'branding.connectUrl');
  if (!/^[^\s\p{L}\p{N}@#:`]{1,3}$/u.test(c.layout.separator)) {
    problems.push('layout.separator must be 1 to 3 signs, without letters, numbers or spaces. The default is used.');
    c.layout.separator = DEFAULTS.layout.separator;
  }
  const optional: readonly string[] = OPTIONAL_CATEGORIES;
  const unknown = c.layout.skip.filter((x) => !optional.includes(x));
  if (unknown.length) {
    problems.push(`layout.skip can only contain ${optional.join(', ')}. Ignored: ${unknown.map((x) => cleanText(x, 30)).join(', ')}.`);
    c.layout.skip = c.layout.skip.filter((x) => optional.includes(x));
  }
  for (const key of BASE_ROLE_KEYS) {
    text(c.roles[key], 'name', DEFAULTS.roles[key], 100, `roles.${key}.name`);
    color(c.roles[key], DEFAULTS.roles[key], `roles.${key}`);
    if (c.roles[key].color2 && !/^#[0-9a-f]{6}$/i.test(c.roles[key].color2)) {
      problems.push(`roles.${key}.color2 must look like #4F8CFF or stay empty. It is ignored.`);
      c.roles[key].color2 = '';
    }
    if (c.roles[key].icon && !/^\p{Extended_Pictographic}[\p{Extended_Pictographic}\u200d\ufe0f\p{Emoji_Modifier}]{0,10}$/u.test(c.roles[key].icon)) {
      problems.push(`roles.${key}.icon must be one standard emoji or stay empty. It is ignored.`);
      c.roles[key].icon = '';
    }
  }
  for (const key of Object.keys(DEFAULTS.minimumRank) as (keyof FileConfig['minimumRank'])[]) {
    if (!isStaffRank(c.minimumRank[key])) {
      problems.push(`minimumRank.${key} must be helper, moderator, admin, senior_admin or owner. ${DEFAULTS.minimumRank[key]} is used.`);
      c.minimumRank[key] = DEFAULTS.minimumRank[key];
    }
  }
  number(c.permissions, 'outageMinutes', DEFAULTS.permissions, 1, 10, 'permissions.outageMinutes');
  text(c.permissions, 'linkingSteps', DEFAULTS.permissions, 500, 'permissions.linkingSteps');
  number(c.tickets, 'maxOpenPerPerson', DEFAULTS.tickets, 1, 10, 'tickets.maxOpenPerPerson');
  c.tickets.categories = list(
    c.tickets.categories,
    DEFAULTS.tickets.categories,
    10,
    (v) => isObject(v) && /^[a-z0-9_]{1,32}$/.test(String(v.id)) && shortText(80)(v.label) && shortText(100)(v.description),
    'tickets.categories',
    'needs 1 to 10 entries, each with an id (a-z, 0-9, _), a label and a description.',
  );
  if (new Set(c.tickets.categories.map((x) => x.id)).size !== c.tickets.categories.length) {
    problems.push('tickets.categories has the same id twice. The default is used.');
    c.tickets.categories = structuredClone(DEFAULTS.tickets.categories);
  }
  number(c.applications, 'cooldownDays', DEFAULTS.applications, 0, 365, 'applications.cooldownDays');
  for (const type of BASE_APPLICATIONS) {
    text(c.applications[type], 'label', DEFAULTS.applications[type], 40, `applications.${type}.label`);
    c.applications[type].questions = list(
      c.applications[type].questions,
      DEFAULTS.applications[type].questions,
      5,
      shortText(45),
      `applications.${type}.questions`,
      'needs 1 to 5 questions of at most 45 characters each.',
    );
  }
  number(c.reports, 'cooldownSeconds', DEFAULTS.reports, 10, 3600, 'reports.cooldownSeconds');
  number(c.reports, 'maxOpenPerPlayer', DEFAULTS.reports, 1, 10, 'reports.maxOpenPerPlayer');
  c.reports.categories = list(c.reports.categories, DEFAULTS.reports.categories, 10, shortText(32), 'reports.categories', 'needs 1 to 10 short names.');
  number(c.status, 'updateSeconds', DEFAULTS.status, 30, 600, 'status.updateSeconds');
  number(c.logs, 'flushSeconds', DEFAULTS.logs, 2, 30, 'logs.flushSeconds');
  for (const [key, max] of [['welcome', 2000], ['ruleBreaks', 800], ['verify', 2000], ['tickets', 1500], ['applications', 1500]] as const) text(c.text, key, DEFAULTS.text, max, `text.${key}`);
  c.text.rules = (c.text.rules as unknown[]).map((r) => (typeof r === 'string' ? { title: '', text: r } : r)) as FileConfig['text']['rules'];
  c.text.rules = list(
    c.text.rules,
    DEFAULTS.text.rules,
    25,
    (v) => isObject(v) && typeof v.title === 'string' && v.title.length <= 80 && shortText(300)(v.text),
    'text.rules',
    'needs 1 to 25 rules, each with a title of at most 80 and a text of at most 300 characters.',
  );
  if (c.text.rules.reduce((n, r) => n + r.title.length + r.text.length + 12, 0) > 3500) {
    problems.push('text.rules is too long for one Discord message. The default is used.');
    c.text.rules = structuredClone(DEFAULTS.text.rules);
  }
  c.text.questions = list(
    c.text.questions,
    DEFAULTS.text.questions,
    10,
    (v) => isObject(v) && shortText(150)(v.question) && shortText(500)(v.answer),
    'text.questions',
    'needs 1 to 10 entries, each with a question of at most 150 and an answer of at most 500 characters.',
  );
  if (c.text.questions.reduce((n, q) => n + q.question.length + q.answer.length, 0) > 4000) {
    problems.push('text.questions is too long for one Discord message. The default is used.');
    c.text.questions = structuredClone(DEFAULTS.text.questions);
  }
  return { config: c, problems };
}

export function buildConfig(raw: unknown, rawCommunity: unknown): { config: Config; problems: string[] } {
  const own = loadConfig(raw);
  const more = loadCommunity(rawCommunity);
  const { community } = more;
  const roles = { ...own.config.roles, ...community.roles } as Record<RoleKey, RoleLook>;
  for (const d of DEPARTMENT_KEYS) {
    const lists = [community.departments[d].ranks, community.departments[d].divisions];
    for (const list of lists) for (const [key, x] of Object.entries(list)) roles[`${d}_${key}` as RoleKey] = { name: x.role, color: x.color, color2: '', icon: '' };
  }
  const problems = [...own.problems, ...more.problems];
  const seen = new Map<string, RoleKey>();
  for (const key of Object.keys(roles) as RoleKey[]) {
    const name = roles[key].name.toLowerCase();
    if (seen.has(name)) problems.push(`The role name "${roles[key].name}" is used twice, for ${seen.get(name)} and ${key}. Give each role its own name.`);
    seen.set(name, key);
  }
  const { staff, police, ems } = own.config.applications;
  const forms = { staff, police, ems, ...Object.fromEntries(EXTRA_APPLICATIONS.map((t) => [t, community.applications[t]])) } as Record<ApplicationType, Form>;
  return { config: { ...own.config, roles, community, forms }, problems };
}

export const accentColor = (c: Config): number => parseInt(c.branding.color.slice(1), 16);
