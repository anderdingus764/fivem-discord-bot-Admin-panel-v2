import { DEPARTMENT_KEYS, type DepartmentKey } from '../core/types';

export const ROSTER_KEYS = ['staff', 'lspd', 'bcso', 'sahp', 'law', 'ems', 'fire'] as const;
export type RosterKey = (typeof ROSTER_KEYS)[number];

export const DESIGN_KEYS = ['grid', 'ledger', 'sidebar', 'dossier', 'range', 'route', 'chart', 'ladder', 'bulletin', 'blueprint'] as const;
export type DesignKey = (typeof DESIGN_KEYS)[number];

export interface Choice<K extends string = string> {
  key: K;
  name: string;
  suits: readonly RosterKey[];
}

const choice = <K extends string>(key: K, name: string, ...suits: RosterKey[]): Choice<K> => ({ key, name, suits });

export const DESIGNS: readonly Choice<DesignKey>[] = [
  choice('grid', 'Grid', 'lspd', 'law'),
  choice('ledger', 'Ledger', ...ROSTER_KEYS),
  choice('sidebar', 'Sidebar', 'bcso', 'sahp'),
  choice('dossier', 'Dossier', 'lspd', 'staff'),
  choice('range', 'Range', 'bcso'),
  choice('route', 'Route', 'sahp'),
  choice('chart', 'Chart', 'ems'),
  choice('ladder', 'Ladder', 'fire'),
  choice('bulletin', 'Bulletin', 'staff'),
  choice('blueprint', 'Blueprint', 'fire', 'staff'),
];

export interface Palette extends Choice {
  ink: string;
  deep: string;
  mid: string;
  accent: string;
  accentDark: string;
  paper: string;
  tint: string;
  rule: string;
  text: string;
  muted: string;
  onInk: string;
  onInkSoft: string;
}

const channels = (hex: string): number[] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const blend = (from: string, to: string, share: number): string => {
  const b = channels(to);
  return `#${channels(from)
    .map((v, i) => Math.round(v + (b[i]! - v) * share).toString(16).padStart(2, '0'))
    .join('')}`.toUpperCase();
};

const palette = (key: string, name: string, ink: string, mid: string, accent: string, accentDark: string, ...suits: RosterKey[]): Palette => ({
  key,
  name,
  suits,
  ink,
  deep: blend(ink, mid, 0.5),
  mid,
  accent,
  accentDark,
  paper: '#FFFFFF',
  tint: blend(ink, '#FFFFFF', 0.93),
  rule: blend(ink, '#FFFFFF', 0.8),
  text: blend(ink, '#14171C', 0.7),
  muted: blend(blend(ink, '#5B6470', 0.75), '#000000', 0.06),
  onInk: '#FFFFFF',
  onInkSoft: blend(ink, '#FFFFFF', 0.74),
});

export const PALETTES: readonly Palette[] = [
  palette('midnight', 'Midnight', '#15233B', '#35507A', '#F0A03C', '#8F5208', 'lspd', 'law'),
  palette('cobalt', 'Cobalt', '#17307A', '#3556B8', '#F5D469', '#7B6206', 'lspd', 'law'),
  palette('slate', 'Slate', '#2B3642', '#526476', '#A9C7DE', '#2F5A79', 'staff', 'law', 'lspd'),
  palette('graphite', 'Graphite', '#212225', '#4B4D52', '#D3BC83', '#6E5920', 'staff', 'law'),
  palette('forest', 'Forest', '#1F3327', '#41654E', '#D9B45B', '#745510', 'bcso'),
  palette('olive', 'Olive', '#33361B', '#616638', '#DAD28C', '#625C0F', 'bcso', 'law'),
  palette('desert', 'Desert', '#4A2F1D', '#80563A', '#E3B778', '#845016', 'bcso', 'sahp'),
  palette('highway', 'Highway', '#123C3A', '#2B6E69', '#F2C14E', '#7A5B08', 'sahp'),
  palette('copper', 'Copper', '#3B2A25', '#6E5147', '#E39A6E', '#944B26', 'sahp', 'fire'),
  palette('clinic', 'Clinic', '#0F3F55', '#24708F', '#86D6CC', '#0C655E', 'ems'),
  palette('claret', 'Claret', '#4B1424', '#862B46', '#F2BCAA', '#96364A', 'ems', 'staff'),
  palette('mint', 'Mint', '#1D4B3E', '#3B806D', '#F3C9A5', '#8D501C', 'ems', 'sahp'),
  palette('ember', 'Ember', '#5A1A12', '#963528', '#FFB25E', '#97400C', 'fire'),
  palette('soot', 'Soot', '#26282C', '#5A5E67', '#F0914A', '#90450D', 'fire', 'staff'),
];

export const SEALS: readonly Choice[] = [
  choice('shield', 'Shield', 'lspd', 'law', 'staff'),
  choice('crest', 'Crest', 'lspd', 'law', 'bcso'),
  choice('star', 'Star', 'bcso', 'law'),
  choice('sunburst', 'Sunburst', 'sahp', 'bcso'),
  choice('hexagon', 'Hexagon', 'ems', 'sahp', 'staff'),
  choice('roundel', 'Roundel', 'staff', 'ems', 'law', 'lspd'),
  choice('scallop', 'Scallop', 'ems', 'fire'),
  choice('octagon', 'Octagon', 'fire', 'sahp'),
  choice('diamond', 'Diamond', 'sahp', 'staff'),
  choice('quatrefoil', 'Quatrefoil', 'fire', 'ems'),
  choice('keystone', 'Keystone', 'fire', 'staff', 'law'),
  choice('oval', 'Oval', 'lspd', 'bcso', 'ems'),
];

export interface CallsignFormat extends Choice {
  size: number;
  make: (index: number) => string;
}

const letters = ['A', 'C', 'L', 'M', 'T', 'X'];
const words = ['ADAM', 'BAKER', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT', 'LINCOLN', 'MARY', 'NORA', 'SAM'];
const routes = [1, 11, 13, 14, 15, 68];
const format = (key: string, name: string, size: number, make: (index: number) => string, ...suits: RosterKey[]): CallsignFormat => ({ key, name, size, make, suits });

export const CALLSIGNS: readonly CallsignFormat[] = [
  format('district', 'District, letter, number', 9 * 6 * 90, (i) => `${1 + (i % 9)}-${letters[Math.floor(i / 9) % 6]}-${10 + Math.floor(i / 54)}`, 'lspd', 'bcso'),
  format('word', 'Word and number', 900, (i) => `${words[i % 10]} ${10 + Math.floor(i / 10)}`, 'lspd', 'sahp'),
  format('county', 'County number', 999, (i) => `C-${1001 + i}`, 'bcso'),
  format('ridge', 'Ridge number', 900, (i) => `RIDGE ${100 + i}`, 'bcso'),
  format('route', 'Route and unit', 1800, (i) => `${routes[i % 6]}-${100 + Math.floor(i / 6)}`, 'sahp'),
  format('mile', 'Mile marker', 900, (i) => `MILE ${100 + i}`, 'sahp'),
  format('medic', 'Medic number', 900, (i) => `MEDIC ${100 + i}`, 'ems'),
  format('vital', 'Medical zone and unit', 1800, (i) => `M${1 + (i % 9)}-${100 + Math.floor(i / 9)}`, 'ems'),
  format('engine', 'Engine and seat', 1200, (i) => `E${1 + (i % 24)}-${10 + Math.floor(i / 24)}`, 'fire'),
  format('station', 'Station and unit', 1800, (i) => `ST${1 + (i % 9)}-${100 + Math.floor(i / 9)}`, 'fire', 'ems'),
];

export interface BadgeRange extends Choice {
  from: number;
  to: number;
}

const range = (from: number, to: number, ...suits: RosterKey[]): BadgeRange => ({ key: String(from), name: `${from} to ${to}`, from, to, suits });

export const BADGES: readonly BadgeRange[] = [
  range(100, 999, 'bcso', 'sahp', 'fire'),
  range(1000, 1999, 'lspd', 'bcso', 'ems'),
  range(2000, 2999, 'lspd', 'sahp', 'ems'),
  range(3000, 3999, 'lspd', 'bcso', 'fire'),
  range(4000, 4999, 'lspd', 'sahp', 'ems'),
  range(5000, 5999, 'bcso', 'fire', 'ems'),
  range(6000, 6999, 'sahp', 'fire', 'ems'),
  range(7000, 7999, 'lspd', 'bcso', 'sahp'),
];

export const isRoster = (value: unknown): value is RosterKey => (ROSTER_KEYS as readonly unknown[]).includes(value);
export const rosterDepartment = (key: RosterKey): DepartmentKey | null => ((DEPARTMENT_KEYS as readonly string[]).includes(key) ? (key as DepartmentKey) : null);
