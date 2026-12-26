export const STAFF_RANKS = ['helper', 'moderator', 'admin', 'senior_admin', 'owner'] as const;
export type StaffRank = (typeof STAFF_RANKS)[number];

export const DEPARTMENT_KEYS = ['lspd', 'bcso', 'sahp', 'ems', 'fire'] as const;
export type DepartmentKey = (typeof DEPARTMENT_KEYS)[number];

export const RANK_KEYS = {
  lspd: ['lspd_chief', 'lspd_assistant_chief', 'lspd_captain', 'lspd_lieutenant', 'lspd_sergeant', 'lspd_corporal', 'lspd_senior_officer', 'lspd_officer', 'lspd_cadet'],
  bcso: ['bcso_sheriff', 'bcso_undersheriff', 'bcso_captain', 'bcso_lieutenant', 'bcso_sergeant', 'bcso_corporal', 'bcso_senior_deputy', 'bcso_deputy', 'bcso_cadet'],
  sahp: ['sahp_chief', 'sahp_deputy_chief', 'sahp_captain', 'sahp_lieutenant', 'sahp_sergeant', 'sahp_corporal', 'sahp_senior_trooper', 'sahp_trooper', 'sahp_cadet'],
  ems: ['ems_chief', 'ems_deputy_chief', 'ems_captain', 'ems_lieutenant', 'ems_senior_paramedic', 'ems_paramedic', 'ems_emt', 'ems_cadet'],
  fire: ['fire_chief', 'fire_deputy_chief', 'fire_battalion_chief', 'fire_captain', 'fire_lieutenant', 'fire_engineer', 'fire_firefighter', 'fire_cadet'],
} as const;

export const DIVISION_KEYS = {
  lspd: ['lspd_training', 'lspd_swat', 'lspd_k9', 'lspd_traffic', 'lspd_air', 'lspd_detective'],
  bcso: ['bcso_training', 'bcso_swat', 'bcso_k9', 'bcso_air', 'bcso_detective'],
  sahp: ['sahp_training', 'sahp_k9', 'sahp_traffic', 'sahp_air'],
  ems: ['ems_training', 'ems_air'],
  fire: ['fire_training', 'fire_rescue'],
} as const;

export type RankKey = (typeof RANK_KEYS)[DepartmentKey][number];
export type DivisionKey = (typeof DIVISION_KEYS)[DepartmentKey][number];

export const CITY_ROLE_KEYS = ['civilian', 'business_owner', 'business_staff', 'gang_leader', 'gang_member'] as const;
export const NOTIFY_ROLE_KEYS = ['notify_announcements', 'notify_updates', 'notify_events', 'notify_city', 'notify_polls'] as const;
export type NotifyRoleKey = (typeof NOTIFY_ROLE_KEYS)[number];

export const BASE_ROLE_KEYS = [
  'on_duty',
  'owner',
  'senior_admin',
  'admin',
  'moderator',
  'helper',
  'developer',
  'police_lead',
  'police',
  'ems_lead',
  'ems',
  'event_team',
  'creator',
  'verified',
  'unverified',
] as const;
export type BaseRoleKey = (typeof BASE_ROLE_KEYS)[number];

export const ROLE_KEYS = [
  'on_duty',
  'owner',
  'senior_admin',
  'admin',
  'moderator',
  'helper',
  'developer',
  'lspd_lead',
  ...RANK_KEYS.lspd,
  ...DIVISION_KEYS.lspd,
  'lspd',
  'bcso_lead',
  ...RANK_KEYS.bcso,
  ...DIVISION_KEYS.bcso,
  'bcso',
  'sahp_lead',
  ...RANK_KEYS.sahp,
  ...DIVISION_KEYS.sahp,
  'sahp',
  'police_lead',
  'police',
  'ems_lead',
  ...RANK_KEYS.ems,
  ...DIVISION_KEYS.ems,
  'ems',
  'fire_lead',
  ...RANK_KEYS.fire,
  ...DIVISION_KEYS.fire,
  'fire',
  'event_team',
  'creator',
  'business_owner',
  'business_staff',
  'gang_leader',
  'gang_member',
  'civilian',
  'leave',
  ...NOTIFY_ROLE_KEYS,
  'verified',
  'unverified',
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export function isStaffRank(value: unknown): value is StaffRank {
  return typeof value === 'string' && (STAFF_RANKS as readonly string[]).includes(value);
}

export function rankLevel(rank: StaffRank | null | undefined): number {
  return rank ? STAFF_RANKS.indexOf(rank) + 1 : 0;
}

export function rankAtLeast(rank: StaffRank | null | undefined, minimum: StaffRank): boolean {
  return rankLevel(rank) >= rankLevel(minimum);
}

export type DepartmentChannel = 'announcements' | 'chat' | 'command' | 'roster' | 'training' | 'resources' | 'leave';

export type ChannelKey =
  | 'welcome' | 'guide' | 'rules' | 'verify' | 'choose_roles'
  | 'announcements' | 'updates' | 'how_to_join' | 'server_status' | 'faq' | 'staff_team'
  | 'general' | 'media' | 'clips' | 'introductions' | 'suggestions' | 'polls'
  | 'city_news' | 'city_chat' | 'businesses' | 'marketplace' | 'vehicle_sales' | 'events' | 'court_records' | 'characters'
  | 'create_ticket' | 'report_player' | 'ban_appeals' | 'bug_reports' | 'help' | 'support_voice'
  | 'applications' | 'police_applications' | 'sheriff_applications' | 'highway_applications' | 'ems_applications' | 'fire_applications' | 'business_applications' | 'gang_applications'
  | 'police_announcements' | 'police_chat' | 'police_roster' | 'police_reports' | 'police_training' | 'police_voice' | 'police_patrol_voice'
  | `${DepartmentKey}_${DepartmentChannel}`
  | 'lspd_briefing_voice' | 'lspd_patrol_voice' | 'bcso_briefing_voice' | 'bcso_patrol_voice' | 'sahp_briefing_voice' | 'sahp_patrol_voice'
  | 'ems_reports' | 'ems_voice' | 'ems_response_voice' | 'fire_briefing_voice' | 'fire_response_voice'
  | 'dispatch_chat' | 'bolos' | 'radio_main_voice' | 'radio_medical_voice' | 'radio_tactical_voice'
  | 'jobs' | 'gang_info' | 'find_group' | 'general_voice' | 'gaming_voice' | 'duo_voice' | 'squad_voice'
  | 'dev_chat' | 'dev_tasks' | 'dev_bugs' | 'dev_voice'
  | 'staff_announcements' | 'staff_guide' | 'staff_chat' | 'admin_chat' | 'reports' | 'staff_rosters' | 'staff_training' | 'staff_leave' | 'application_review' | 'staff_voice'
  | 'planning' | 'finance' | 'management_rosters'
  | LogChannel;

export type CategoryKey =
  | 'start_here' | 'information' | 'community' | 'roleplay' | 'support' | 'applications'
  | 'police' | DepartmentKey | 'dispatch' | 'voice' | 'development' | 'staff' | 'management' | 'tickets' | 'logs';

export const OPTIONAL_CATEGORIES = ['roleplay', 'voice', 'police', 'lspd', 'bcso', 'sahp', 'ems', 'fire', 'dispatch', 'development'] as const satisfies readonly CategoryKey[];

export type LogChannel = 'admin_log' | 'join_log' | 'permission_log' | 'duty_log' | 'punishment_log' | 'ticket_log' | 'roster_log' | 'bot_errors';

export class UserError extends Error {}
