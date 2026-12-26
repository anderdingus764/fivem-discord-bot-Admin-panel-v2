export const LADDERS = {
  LSPD: ['Chief of Police', 'Assistant Chief', 'LSPD Captain', 'LSPD Lieutenant', 'LSPD Sergeant', 'LSPD Corporal', 'Senior Officer', 'Police Officer', 'LSPD Cadet'],
  BCSO: ['Sheriff', 'Undersheriff', 'BCSO Captain', 'BCSO Lieutenant', 'BCSO Sergeant', 'BCSO Corporal', 'Senior Deputy', 'Deputy', 'BCSO Cadet'],
  SAHP: ['SAHP Chief', 'Deputy Chief', 'SAHP Captain', 'SAHP Lieutenant', 'SAHP Sergeant', 'SAHP Corporal', 'Senior Trooper', 'Trooper', 'SAHP Cadet'],
  EMS: ['EMS Chief', 'EMS Deputy Chief', 'EMS Captain', 'EMS Lieutenant', 'Senior Paramedic', 'Paramedic', 'EMT', 'EMS Cadet'],
  Fire: ['Fire Chief', 'Fire Deputy Chief', 'Battalion Chief', 'Fire Captain', 'Fire Lieutenant', 'Engineer', 'Firefighter', 'Fire Cadet'],
};
const DIVISIONS = {
  LSPD: ['LSPD Training', 'LSPD SWAT', 'LSPD K9', 'LSPD Traffic', 'LSPD Air', 'LSPD Detective'],
  BCSO: ['BCSO Training', 'BCSO SWAT', 'BCSO K9', 'BCSO Air', 'BCSO Detective'],
  SAHP: ['SAHP Training', 'SAHP K9', 'SAHP Traffic', 'SAHP Air'],
  EMS: ['EMS Training', 'EMS Air'],
  Fire: ['Fire Training', 'Fire Rescue'],
};
const team = (d) => [`${d} Command`, ...LADDERS[d], ...DIVISIONS[d], d];

export const ROLES = [
  'Staff On Duty', 'Owner', 'Senior Admin', 'Admin', 'Moderator', 'Helper', 'Developer',
  ...team('LSPD'), ...team('BCSO'), ...team('SAHP'), 'Police Command', 'Police', ...team('EMS'), ...team('Fire'),
  'Event Team', 'Content Creator', 'Business Owner', 'Business Staff', 'Gang Leader', 'Gang Member', 'Civilian', 'Leave of Absence',
  'Announcement Pings', 'Update Pings', 'Event Pings', 'City News Pings', 'Poll Pings', 'Verified Member', 'Unverified',
];

const department = (p, voice) => [`${p}-announcements`, `${p}-chat`, `${p}-command`, `${p}-roster`, `${p}-training`, `${p}-resources`, `${p}-loa-requests`, ...voice];
export const LAYOUT = {
  WELCOME: ['welcome', 'start-here', 'rules', 'verify', 'choose-roles'],
  INFORMATION: ['announcements', 'server-updates', 'how-to-join', 'server-status', 'faq', 'staff-team'],
  COMMUNITY: ['general', 'media', 'clips', 'introductions', 'suggestions', 'polls'],
  'IN CITY': ['city-news', 'social-feed', 'businesses', 'marketplace', 'vehicle-sales', 'events', 'court-records'],
  SUPPORT: ['open-ticket', 'report-a-player', 'ban-appeals', 'bug-reports', 'Support Waiting Room'],
  APPLICATIONS: ['staff-applications', 'police-applications', 'sheriff-applications', 'highway-patrol-applications', 'ems-applications', 'fire-applications', 'business-applications', 'gang-applications'],
  'LAW ENFORCEMENT': ['police-announcements', 'police-chat', 'police-roster', 'Police Voice'],
  LSPD: department('lspd', ['LSPD Briefing', 'LSPD Patrol']),
  BCSO: department('bcso', ['BCSO Briefing', 'BCSO Patrol']),
  SAHP: department('sahp', ['SAHP Briefing', 'SAHP Patrol']),
  EMS: department('ems', ['EMS Voice', 'EMS Response']),
  FIRE: department('fire', ['Fire Briefing', 'Fire Response']),
  DISPATCH: ['dispatch-chat', 'bolos', 'Radio 1 Main', 'Radio 2 Medical and Fire', 'Radio 3 Tactical'],
  CIVILIAN: ['jobs', 'gang-info', 'looking-for-group', 'General Voice', 'Gaming Voice'],
  DEVELOPMENT: ['dev-chat', 'dev-tasks', 'dev-bugs', 'Dev Voice'],
  STAFF: ['staff-announcements', 'staff-guide', 'staff-chat', 'admin-chat', 'reports', 'staff-rosters', 'staff-training', 'staff-loa', 'reviews', 'Staff Voice'],
  MANAGEMENT: ['planning', 'finance', 'management-rosters'],
  TICKETS: [],
  LOGS: ['admin-log', 'join-log', 'permission-log', 'duty-log', 'punishment-log', 'ticket-log', 'roster-log', 'bot-errors'],
};
export const CATEGORIES = Object.keys(LAYOUT).length;
export const TOTAL = CATEGORIES + Object.values(LAYOUT).flat().length;

export const PANELS = Object.fromEntries(
  [
    ...LAYOUT.WELCOME, 'how-to-join', 'server-status', 'faq', 'staff-team', 'businesses', 'court-records', 'open-ticket', 'report-a-player', 'ban-appeals', 'bug-reports', ...LAYOUT.APPLICATIONS,
    ...['lspd', 'bcso', 'sahp', 'ems', 'fire'].flatMap((d) => ['command', 'training', 'resources', 'loa-requests'].map((x) => `${d}-${x}`)),
    'jobs', 'gang-info', 'staff-guide', 'staff-training', 'staff-loa',
  ].map((name) => [name, name === 'start-here' ? 2 : 1]),
);
export const PANEL_COUNT = Object.values(PANELS).reduce((a, b) => a + b, 0);
export const panels = (d, g, expected = PANELS) => Object.fromEntries(Object.keys(expected).map((c) => [c, d.messagesIn(g, c).filter((m) => !m.files.length).length]));
