export type Rank = 'helper' | 'moderator' | 'admin' | 'senior_admin' | 'owner';

export type Permission =
  | 'open' | 'dashboard.view'
  | 'players.view' | 'players.message' | 'players.teleport' | 'players.bring' | 'players.return' | 'players.notes'
  | 'players.spectate' | 'players.freeze' | 'players.heal' | 'players.revive' | 'players.identifiers'
  | 'reports.view' | 'reports.handle'
  | 'players.warn' | 'players.kick' | 'players.ban.temporary' | 'players.ban.permanent' | 'players.unban'
  | 'staff.noclip' | 'staff.invisible' | 'staff.names' | 'staff.blips' | 'staff.godmode' | 'staff.coordinates' | 'staff.inspect'
  | 'inventory.view' | 'inventory.modify' | 'inventory.clear'
  | 'vehicles.use' | 'world.use' | 'world.announce' | 'world.cleanup'
  | 'logs.view' | 'logs.export' | 'staff.view'
  | 'resources.view' | 'resources.control' | 'settings.manage';

export interface Duty { on: boolean; startedAt: number | null; idle: boolean; paused: boolean }

export interface Notice { id: string; at: number; title: string; text: string; tone: Tone; report?: number; player?: number }
export type Tone = 'plain' | 'ok' | 'warn' | 'bad';

export interface Limits { ban: string | null; revive: string | null; world: string | null; cars: string | null }

export interface Session {
  connected: boolean;
  message?: string;
  name: string;
  rank: Rank;
  permissions: Permission[];
  duty: Duty;
  server: { name: string; online: number; slots: number; startedAt: number };
  openReports: number;
  notices: Notice[];
  limits: Limits;
  tools: ToolState;
}

export interface PlayerRow {
  id: number;
  name: string;
  character: string;
  group: string;
  ping: number;
  joinedAt: number;
  rank: Rank | null;
  isNew: boolean;
  report: number | null;
  warnings: number;
  frozen: boolean;
}

export interface Slot { slot: number; item: string; label: string; count: number; weight: number; image: string | null; info?: string }
export interface Vehicle { plate: string; model: string; place: string; out: boolean }
export interface Note { id: number; at: number; by: string; text: string }
export interface Punishment { id: number; at: number; kind: 'warn' | 'kick' | 'ban'; by: string; reason: string; until: number | null; state: 'active' | 'ended' | 'revoked' | 'done'; source?: string | null }
export interface Activity { id: number; at: number; kind: 'session' | 'staff' | 'report'; text: string; detail?: string }

export interface Profile extends PlayerRow {
  leftAt: number | null;
  stateId: string;
  firstSeen: number;
  playtime: number;
  health: number;
  armour: number;
  dead: boolean;
  place: string;
  driving: string | null;
  spectating: boolean;
  canReturn: boolean;
  groups: { name: string; grade: string }[];
  identifiers: { kind: string; masked: string }[];
  inventory: { weight: number; maxWeight: number; slots: number; items: Slot[] };
  vehicles: Vehicle[];
  notes: Note[];
  reports: ReportRow[];
  punishments: Punishment[];
  activity: Activity[];
}

export type ReportStatus = 'open' | 'claimed' | 'resolved';
export interface ReportRow {
  id: number;
  category: string;
  status: ReportStatus;
  reporter: { id: number | null; name: string };
  description: string;
  claimedBy: string | null;
  claimedByMe: boolean;
  createdAt: number;
  closedAt: number | null;
}
export interface Message { id: number; at: number | null; from: 'staff' | 'player' | 'system'; name: string; text: string }
export interface Report extends ReportRow {
  resolution: string | null;
  messages: Message[];
  involved: { id: number; name: string; character: string; online: boolean; warnings: number }[];
  involvedText?: string | null;
}

export interface LogEntry { id: number; at: number; by: string; action: string; target: string | null; targetId: number | null; reason: string | null; tone: Tone }
export interface Attention { id: string; tone: Tone; title: string; detail: string; since: number | null; report?: number; player?: number; claimable?: boolean; page?: string }
export interface OnDuty { name: string; rank: Rank; since: number; idle: boolean }
export interface Mark { at: number; kind: 'report' | 'punishment' | 'restart'; text: string; report?: number }

export interface Dashboard {
  onDuty: number;
  oldestOpen: number | null;
  history: { at: number; players: number }[];
  marks: Mark[];
  attention: Attention[];
  actions: LogEntry[] | null;
  staff: OnDuty[] | null;
  reports: ReportRow[];
}

export interface Item { name: string; label: string; weight: number; image: string | null }

export interface PunishmentRow extends Punishment { player: { id: number; name: string; online: boolean }; lifted: { by: string; at: number; reason: string } | null }
export interface Person { id: number; name: string; character: string; lastSeen: number; warnings: number; bans: number }
export interface NearCar { net: number; model: string; plate: string; distance: number; driver: string | null; owner: string | null; body: number; engine: number }
export interface Owner { plate: string; model: string; owner: string; stateId: string; online: number | null; stored: string | null }
export interface CarModel { name: string; label: string; kind: string }
export type Weather = 'EXTRASUNNY' | 'CLEAR' | 'CLOUDS' | 'OVERCAST' | 'SMOG' | 'FOGGY' | 'CLEARING' | 'RAIN' | 'THUNDER' | 'SNOWLIGHT' | 'BLIZZARD' | 'XMAS' | 'HALLOWEEN';
export interface World { hour: number; minute: number; paused: boolean; weather: Weather; changed: { by: string; at: number } | null; near: { radius: number; cars: number; peds: number; props: number }[] }
export interface Res { name: string; state: string; version: string; about: string; locked: string | null; neededBy: string[] }
export interface StaffRow { name: string; logName?: string | null; rank: Rank | null; on: boolean; idle: boolean; since: number | null; active: number; away: number; shifts: number; actions: number | null; reports: number | null; lastSeen: number | null }
export interface LogRow extends LogEntry { rank: Rank | null; result: 'done' | 'refused' | 'failed'; before: string | null; after: string | null }
export interface LogPage { rows: LogRow[]; more: boolean; people: string[] }
export interface Hours { total: number; idle: number }
export interface Me { hours: { week: Hours; month: Hours; total: Hours } | null; access: { group: string; labels: string[] }[] }
export type Tool = 'noclip' | 'invisible' | 'godmode' | 'names' | 'blips' | 'coords' | 'inspect';
export interface ToolState { on: Tool[]; speed: number; spectating: { id: number; name: string } | null }
export interface Spot { x: number; y: number; z: number; heading: number; entity: { kind: string; model: string; net: number | null; distance: number; owner: string | null } | null }

export type LiveAction = 'teleport' | 'bring' | 'return' | 'spectate' | 'freeze' | 'heal' | 'revive';
