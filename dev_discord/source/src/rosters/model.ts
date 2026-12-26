import type { RosterKey } from './catalog';

export const NOT_RECORDED = 'Not recorded';
export const VACANT = 'Vacant';
export const STATUSES = ['Active', 'On leave', 'Inactive'] as const;
export type Status = (typeof STATUSES)[number];

export interface Person {
  badge: number | null;
  callsign: string;
  name: string;
  department: string;
  rank: string;
  division: string;
  status: Status;
  joined: number | null;
  promoted: number | null;
  week: number | null;
  total: number | null;
  certs: string[];
  notes: string;
  handled: number | null;
  seen: number | null;
}

export type ColumnKey = keyof Person;

export interface Column {
  key: ColumnKey;
  label: string;
  numeric: boolean;
}

export interface Section {
  title: string;
  match: string;
  level: number;
  depth: number;
  places: number;
  people: Person[];
  vacant: { rank: string; count: number }[];
}

export interface Totals {
  strength: number;
  places: number;
  vacant: number;
  active: number;
  leave: number;
  inactive: number;
  week: number | null;
  total: number | null;
  handled: number;
}

export interface Roster {
  key: RosterKey;
  short: string;
  name: string;
  title: string;
  server: string;
  privacy: string;
  columns: Column[];
  preview: ColumnKey[];
  sections: Section[];
  people: Person[];
  ranks: string[];
  divisions: string[];
  issued: number;
  sample: boolean;
  totals: Totals;
}

const column = (key: ColumnKey, label: string, numeric = false): Column => ({ key, label, numeric });

const BADGE = column('badge', 'Badge');
const CALLSIGN = column('callsign', 'Callsign');
const NAME = column('name', 'Name');
const RANK = column('rank', 'Rank');
const DIVISION = column('division', 'Division');
const STATUS = column('status', 'Status');
const JOINED = column('joined', 'Join date');
const PROMOTED = column('promoted', 'Last promotion');
const WEEK = column('week', 'Weekly hours', true);
const TOTAL = column('total', 'Total hours', true);
const CERTS = column('certs', 'Certifications');
const NOTES = column('notes', 'Notes');

export const DEPARTMENT_COLUMNS: Column[] = [BADGE, CALLSIGN, NAME, RANK, DIVISION, STATUS, JOINED, PROMOTED, WEEK, TOTAL, CERTS, NOTES];
export const LAW_COLUMNS: Column[] = [BADGE, CALLSIGN, NAME, column('department', 'Department'), RANK, DIVISION, STATUS, JOINED, PROMOTED, WEEK, TOTAL, CERTS];
export const STAFF_COLUMNS: Column[] = [NAME, column('rank', 'Role'), STATUS, WEEK, TOTAL, column('handled', 'Reports handled', true), column('seen', 'Last active')];

export const PREVIEW = {
  department: ['badge', 'name', 'callsign', 'division', 'status'] as ColumnKey[],
  law: ['badge', 'name', 'callsign', 'rank', 'status'] as ColumnKey[],
  staff: ['name', 'week', 'handled', 'status'] as ColumnKey[],
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n: number): string => String(n).padStart(2, '0');

export function showDate(ms: number | null): string {
  if (ms === null) return NOT_RECORDED;
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function isoDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function isoWeek(ms: number): string {
  const d = new Date(ms);
  const day = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const week = Math.ceil(((day.getTime() - Date.UTC(day.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${two(week)}`;
}

export const showHours = (n: number | null): string => (n === null ? NOT_RECORDED : n.toFixed(1));
export const inHours = (ms: number): number => Math.round(ms / 360_000) / 10;

export interface Cell {
  text: string;
  missing: boolean;
}

const known = (text: string): Cell => ({ text, missing: false });
const missing = (text: string): Cell => ({ text, missing: true });

export function cell(p: Person, key: ColumnKey): Cell {
  switch (key) {
    case 'certs':
      return p.certs.length ? known(p.certs.join(', ')) : missing('None');
    case 'notes':
      return known(p.notes);
    case 'joined':
    case 'promoted':
    case 'seen':
      return p[key] === null ? missing(NOT_RECORDED) : known(showDate(p[key]));
    case 'week':
    case 'total':
      return p[key] === null ? missing(NOT_RECORDED) : known(showHours(p[key]));
    case 'badge':
    case 'handled':
      return p[key] === null ? missing(NOT_RECORDED) : known(String(p[key]));
    default:
      return p[key] ? known(p[key]) : missing(NOT_RECORDED);
  }
}

export function totalsOf(sections: readonly Section[]): Totals {
  const people = sections.flatMap((s) => s.people);
  const count = (status: Status): number => people.filter((p) => p.status === status).length;
  const sum = (key: 'week' | 'total'): number | null => {
    const values = people.map((p) => p[key]).filter((v): v is number => v !== null);
    return values.length ? Math.round(values.reduce((a, b) => a + b, 0) * 10) / 10 : null;
  };
  return {
    strength: people.length,
    places: sections.reduce((t, s) => t + s.places, 0),
    vacant: sections.reduce((t, s) => t + s.vacant.reduce((n, v) => n + v.count, 0), 0),
    active: count('Active'),
    leave: count('On leave'),
    inactive: count('Inactive'),
    week: sum('week'),
    total: sum('total'),
    handled: people.reduce((t, p) => t + (p.handled ?? 0), 0),
  };
}

export function facts(r: Roster): [label: string, value: string][] {
  const t = r.totals;
  return [
    ['Strength', manned(t.strength, t.places)],
    ['On leave', String(t.leave)],
    r.key === 'staff' ? ['Reports handled', String(t.handled)] : ['Hours this week', showHours(t.week)],
    ['Issued', showDate(r.issued)],
  ];
}

export const manned = (count: number, places: number, after = ''): string => (!places ? String(count) : count > places ? `${count}, ${places} planned` : `${count} of ${places}${after}`);
export const filled = (s: Section): string => manned(s.people.length, s.places, ' filled');
export const strength = (t: { strength: number; places: number }): string => (t.places && t.strength <= t.places ? `${t.strength} of ${t.places} places filled` : `${t.strength} ${t.strength === 1 ? 'member' : 'members'}${t.places ? `, ${t.places} places planned` : ''}`);
export const vacancies = (s: Section): number => s.vacant.reduce((n, v) => n + v.count, 0);
export const notice = (r: Roster): string => (r.sample ? 'SAMPLE. Every person here is fictional.' : r.privacy);
