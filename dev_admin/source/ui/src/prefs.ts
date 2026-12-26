import { useSyncExternalStore } from 'react';
import type { LogFilter } from './api';
import type { PageId } from './state';

export const ACCENTS = { ice: ['Ice blue', '158 208 236'], sand: ['Sand', '226 204 160'], mint: ['Mint', '160 218 196'], steel: ['Steel', '190 202 214'], coral: ['Coral', '240 178 160'] } as const;
export interface Prefs {
  accent: keyof typeof ACCENTS;
  scale: number;
  solid: number;
  roomy: boolean;
  calm: boolean;
  sounds: boolean;
  alerts: boolean;
  size: 'full' | 'medium' | 'small';
  list: number;
  popSide: 'left' | 'right';
  page: PageId;
  recent: number[];
  pinned: string[];
  filter: string;
  sort: string;
  story: string;
  days: number;
  logs: Omit<LogFilter, 'rows' | 'text'>;
  logView: 'story' | 'table';
}
export const STANDARD: Prefs = { accent: 'ice', scale: 1, solid: 1, roomy: false, calm: false, sounds: false, alerts: true, size: 'full', list: 0, popSide: 'right', page: 'players', recent: [], pinned: ['teleport', 'bring', 'message'], filter: 'all', sort: 'id', story: 'all', days: 7, logs: { kind: 'all', by: '', days: 7 }, logView: 'story' };

const KEY = 'dev_admin';
const listeners = new Set<() => void>();
let now: Prefs = load();
function load(): Prefs {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
    const good = Object.entries(STANDARD).filter(([k, v]) => k in kept && typeof kept[k] === typeof v && Array.isArray(kept[k]) === Array.isArray(v) && kept[k] !== null).map(([k]) => [k, kept[k]]);
    return { ...STANDARD, ...Object.fromEntries(good) };
  } catch { return STANDARD; }
}
export const getPrefs = () => now;
export function setPrefs(change: Partial<Prefs>): void {
  now = { ...now, ...change };
  try { localStorage.setItem(KEY, JSON.stringify(now)); } catch { }
  for (const f of listeners) f();
}
export const usePrefs = () => useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, getPrefs);

let audio: AudioContext | null = null;
export function sound(kind: 'ok' | 'bad' | 'alert'): void {
  if (!now.sounds) return;
  try {
    audio ??= new AudioContext();
    const [from, to] = { ok: [520, 660], bad: [300, 220], alert: [620, 620] }[kind] as [number, number];
    const t = audio.currentTime, tone = audio.createOscillator(), level = audio.createGain();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(from, t); tone.frequency.setValueAtTime(to, t + 0.07);
    level.gain.setValueAtTime(0.0001, t); level.gain.exponentialRampToValueAtTime(0.035, t + 0.012); level.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
    tone.connect(level).connect(audio.destination); tone.start(t); tone.stop(t + 0.18);
  } catch { }
}
