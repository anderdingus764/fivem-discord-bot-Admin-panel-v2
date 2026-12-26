import type { Rank } from './types';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const pad = (n: number) => String(n).padStart(2, '0');

export const RANKS: Rank[] = ['helper', 'moderator', 'admin', 'senior_admin', 'owner'];
export const rankName: Record<Rank, string> = { helper: 'Helper', moderator: 'Moderator', admin: 'Admin', senior_admin: 'Senior Admin', owner: 'Owner' };
export const closeness = (p: { id: number; name: string; character: string }, q: string): number => {
  const name = p.name.toLowerCase(), character = p.character.toLowerCase();
  return String(p.id) === q ? 5 : name.startsWith(q) ? 4 : character.split(' ').some((w) => w.startsWith(q)) || character.startsWith(q) ? 3 : name.includes(q) ? 2 : character.includes(q) ? 1 : 0;
};
export const outranks = (mine: Rank, theirs: Rank | null) => theirs === null || RANKS.indexOf(mine) > RANKS.indexOf(theirs);

let ahead: number | null = null;
export const serverTime = {
  now: () => Date.now() + (ahead ?? 0),
  heard(at: unknown) { if (typeof at === 'number') ahead = Math.max(ahead ?? -Infinity, at - Date.now()); },
  forget() { ahead = null; },
};

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

export function span(ms: number): string {
  if (ms < MIN) return `${Math.max(0, Math.floor(ms / 1000))} s`;
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)} h ${pad(Math.floor(ms / MIN) % 60)} min`;
  const days = Math.floor(ms / DAY);
  return `${days} ${days === 1 ? 'day' : 'days'} ${Math.floor(ms / HOUR) % 24} h`;
}

export function ago(at: number, now: number): string {
  return now - at < 10_000 ? 'just now' : `${now - at < 3 * HOUR ? span(now - at) : now - at < DAY ? `${Math.floor((now - at) / HOUR)} h` : plural(Math.floor((now - at) / DAY), 'day')} ago`;
}

export const time = (at: number) => { const d = new Date(at); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export const day = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const dayTime = (at: number, now: number) => (new Date(at).toDateString() === new Date(now).toDateString() ? `Today ${time(at)}` : `${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time(at)}`);
export const until = (at: number) => `${new Date(at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${time(at)}`;

export const garage = (name: string) => name.startsWith('the ') ? name : name.replace(/_/g, ' ').replace(/(^|\s)[a-z]/g, (x) => x.toUpperCase());
export const kilos = (grams: number) => (grams < 1000 ? `${Math.round(grams)} g` : `${(grams / 1000).toFixed(1)} kg`);
export const count = (n: number) => n.toLocaleString('en-US');
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
