import type { Palette, RosterKey } from '../catalog';
import type { Status } from '../model';
import type { Surface } from './canvas';

export const STATUS_COLOR: Record<Status, string> = { Active: '#1F7A4D', 'On leave': '#9A5B00', Inactive: '#66707D' };
export const STATUS_TINT: Record<Status, string> = { Active: '#E3F2E9', 'On leave': '#FBEBD3', Inactive: '#E9ECF0' };
export const STATUS_LIGHT: Record<Status, string> = { Active: '#8FE0B4', 'On leave': '#FFD08A', Inactive: '#C3CBD6' };

export const CIRCLE = 'M50 0 A50 50 0 1 1 50 100 A50 50 0 1 1 50 0 Z';

const r2 = (v: number): number => Math.round(v * 100) / 100;
const around = (count: number, radius: (i: number) => number, turn = -Math.PI / 2): [number, number][] =>
  Array.from({ length: count }, (_, i) => {
    const a = turn + (i * 2 * Math.PI) / count;
    return [r2(50 + radius(i) * Math.cos(a)), r2(50 + radius(i) * Math.sin(a))];
  });
const polygon = (points: [number, number][]): string => `M${points.map((p) => p.join(' ')).join(' L')} Z`;

function lobes(count: number, radius: number, bulge: number): string {
  const points = around(count, () => radius, -Math.PI / 2 + Math.PI / count);
  return `M${points[0]!.join(' ')} ${points.map((_, i) => `A${bulge} ${bulge} 0 0 1 ${points[(i + 1) % count]!.join(' ')}`).join(' ')} Z`;
}

const SHAPES: Record<string, string> = {
  shield: 'M50 1 L92 17 V56 C92 77 74 91 50 99 C26 91 8 77 8 56 V17 Z',
  crest: 'M12 9 C26 15 38 11 50 2 C62 11 74 15 88 9 C85 24 95 38 92 57 C88 78 69 88 50 98 C31 88 12 78 8 57 C5 38 15 24 12 9 Z',
  star: polygon(around(14, (i) => (i % 2 ? 36 : 50))),
  sunburst: polygon(around(48, (i) => (i % 2 ? 43.5 : 49.5))),
  hexagon: polygon(around(6, () => 50)),
  roundel: 'M50 1 A49 49 0 1 1 50 99 A49 49 0 1 1 50 1 Z',
  scallop: lobes(12, 44.5, 12.5),
  octagon: polygon(around(8, () => 50, -Math.PI / 2 + Math.PI / 8)),
  diamond: 'M44 3.5 Q50 -1.5 56 3.5 L96.5 44 Q101.5 50 96.5 56 L56 96.5 Q50 101.5 44 96.5 L3.5 56 Q-1.5 50 3.5 44 Z',
  quatrefoil: 'M27 27 A24 24 0 0 1 73 27 A24 24 0 0 1 73 73 A24 24 0 0 1 27 73 A24 24 0 0 1 27 27 Z',
  keystone: 'M6 7 H94 L88 31 H94 L77 95 H23 L6 31 H12 Z',
  oval: 'M50 1 A40 49 0 1 1 50 99 A40 49 0 1 1 50 1 Z',
};

const ROOM: Record<string, number> = { star: 0.82, diamond: 0.92, quatrefoil: 0.95, oval: 0.92, keystone: 0.98 };

function emblem(key: RosterKey, p: Palette, put: (d: string, style: { fill?: string; stroke?: string; width?: number }) => void): void {
  const light = p.onInk;
  const gold = p.accent;
  switch (key) {
    case 'lspd':
      put('M24 63 A26 26 0 0 1 76 63 Z', { fill: gold });
      put('M27 63 V49 H35 V63 Z M38 63 V35 L46 29 V63 Z M49 63 V42 H56 V63 Z M59 63 V33 H62 V27 H64 V33 H67 V63 Z M70 63 V52 H76 V63 Z', { fill: light });
      put('M24 69 H76 M29 75 H71', { stroke: gold, width: 2.4 });
      break;
    case 'bcso':
      put('M50 22 A9 9 0 1 1 50 40 A9 9 0 1 1 50 22 Z', { fill: gold });
      put('M20 68 L37 43 L46 55 L57 38 L80 68 Z', { fill: light });
      put('M37 43 L42.5 50.5 L38.5 53 L35 50 L31.6 51 Z M57 38 L64 47 L59.5 50 L55.5 46.5 L51.6 46.5 Z', { fill: gold });
      put('M26 75 H74', { stroke: gold, width: 2.4 });
      break;
    case 'sahp':
      put('M29 47 A21 21 0 0 1 71 47 Z', { fill: gold });
      put('M22 47 H78', { stroke: light, width: 2.4 });
      put('M46.5 50 H53.5 L68 76 H32 Z', { fill: light });
      put('M49.4 53 H50.6 L51 58 H49 Z M48.7 61 H51.3 L51.9 67 H48.1 Z M47.8 70 H52.2 L52.8 76 H47.2 Z', { fill: p.ink });
      break;
    case 'law':
      put('M24 43 L50 24 L76 43 Z', { fill: gold });
      put('M27 46 H73 V50 H27 Z M31 53 H38 V68 H31 Z M46.5 53 H53.5 V68 H46.5 Z M62 53 H69 V68 H62 Z M26 71 H74 V76 H26 Z', { fill: light });
      break;
    case 'ems':
      put('M50 77 C36 66 23 56 23 42 C23 32 30 26 37 26 C43 26 47.5 29 50 34 C52.5 29 57 26 63 26 C70 26 77 32 77 42 C77 56 64 66 50 77 Z', { fill: light });
      put('M21 50 H39 L43.5 41 L50 61 L55.5 45 L58.5 50 H79', { stroke: p.accentDark, width: 3.2 });
      break;
    case 'fire':
      put('M51 21 C55 32 70 39 70 56 C70 69 61 77 50 77 C39 77 30 69 30 57 C30 48 35 43 38 36 C41 40 42 43 43 46 C48 40 51 32 51 21 Z', { fill: gold });
      put('M51 47 C53 53 60 56 60 65 C60 72 56 76 50 76 C44 76 40 71 40 65 C40 60 43 58 44.5 54 C46.5 56 47 57.5 47.5 59 C49.5 56 51 52 51 47 Z', { fill: light });
      break;
    default:
      put('M50 22 L55.5 44.5 L78 50 L55.5 55.5 L50 78 L44.5 55.5 L22 50 L44.5 44.5 Z', { fill: light });
      put('M50 22 V50 H78 L55.5 44.5 Z M50 78 V50 H22 L44.5 55.5 Z', { fill: gold });
      put('M50 30 A20 20 0 1 1 50 70 A20 20 0 1 1 50 30 Z', { stroke: gold, width: 1.8 });
  }
}

export function seal(s: Surface, shape: string, key: RosterKey, p: Palette, x: number, y: number, size: number): void {
  const d = SHAPES[shape] ?? SHAPES.roundel!;
  const layer = (share: number, style: { fill?: string; stroke?: string; width?: number }): void => {
    const scale = (size / 100) * share;
    const inset = (size - size * share) / 2;
    s.path(d, { x: x + inset, y: y + inset, scale, ...style });
  };
  layer(1, { fill: p.accent });
  layer(0.92, { fill: p.ink });
  layer(0.84, { stroke: p.accent, width: 1.3 });
  const room = ROOM[shape] ?? 1;
  const inset = (size - size * room) / 2;
  emblem(key, p, (path, style) => s.path(path, { x: x + inset, y: y + inset, scale: (size / 100) * room, ...style }));
}

export type Tops = 'diamond' | 'star' | 'hexagon' | 'square';
type Mark = [shape: Tops | 'bar' | 'chevron' | 'dot' | 'ring', count: number];

const TOPS: Record<Tops, string> = {
  diamond: 'M50 0 L100 50 L50 100 L0 50 Z',
  star: polygon(around(10, (i) => (i % 2 ? 21 : 52))),
  hexagon: polygon(around(6, () => 50)),
  square: 'M6 6 H94 V94 H6 Z',
};

function markFor(level: number, depth: number, top: Tops): Mark | null {
  if (level < 0) return null;
  if (level === 0) return [top, 3];
  if (level === 1) return [top, 2];
  if (level === depth - 1) return ['ring', 1];
  return ([['bar', 2], ['bar', 1], ['chevron', 3], ['chevron', 2], ['chevron', 1]] as Mark[])[level - 2] ?? ['dot', 1];
}

export function insignia(s: Surface, level: number, depth: number, top: Tops, x: number, baseline: number, size: number, color: string): number {
  const mark = markFor(level, depth, top);
  if (!mark) return 0;
  const [shape, count] = mark;
  const step = shape === 'bar' ? size * 0.5 : shape === 'chevron' ? size * 0.55 : size * 0.86;
  for (let i = 0; i < count; i++) {
    const at = x + i * step;
    if (shape === 'bar') s.rect(at, baseline - size * 0.8, size * 0.26, size * 0.86, color);
    else if (shape === 'chevron') s.path('M0 0 L5 5 L0 10', { x: at + size * 0.06, y: baseline - size * 0.78, scale: size / 12, stroke: color, width: 2.6 });
    else if (shape === 'dot') s.path(CIRCLE, { x: at, y: baseline - size * 0.66, scale: (size * 0.58) / 100, fill: color });
    else if (shape === 'ring') s.path(CIRCLE, { x: at + size * 0.06, y: baseline - size * 0.68, scale: (size * 0.58) / 100, stroke: color, width: 22 });
    else s.path(TOPS[shape], { x: at, y: baseline - size * 0.76, scale: (size * 0.78) / 100, fill: color });
  }
  return (count - 1) * step + size * (shape === 'bar' ? 0.26 : shape === 'chevron' ? 0.5 : shape === 'dot' || shape === 'ring' ? 0.7 : 0.78);
}

export const dot = (s: Surface, x: number, y: number, radius: number, color: string): void => s.path(CIRCLE, { x: x - radius, y: y - radius, scale: radius / 50, fill: color });
export const ring = (s: Surface, x: number, y: number, radius: number, color: string, width: number): void => s.path(CIRCLE, { x: x - radius, y: y - radius, scale: radius / 50, stroke: color, width: (width * 50) / radius });

export function box(s: Surface, x: number, y: number, w: number, h: number, color: string, width: number): void {
  s.path(`M0 0 H${r2(w)} V${r2(h)} H0 Z`, { x, y, stroke: color, width });
}

export const line = (s: Surface, x1: number, y1: number, x2: number, y2: number, color: string, width: number, opacity = 1): void =>
  s.path(`M0 0 L${r2(x2 - x1)} ${r2(y2 - y1)}`, { x: x1, y: y1, stroke: color, width, opacity });

export function rounded(w: number, h: number, r: number): string {
  const q = Math.min(r, w / 2, h / 2);
  return `M${r2(q)} 0 H${r2(w - q)} A${r2(q)} ${r2(q)} 0 0 1 ${r2(w)} ${r2(q)} V${r2(h - q)} A${r2(q)} ${r2(q)} 0 0 1 ${r2(w - q)} ${r2(h)} H${r2(q)} A${r2(q)} ${r2(q)} 0 0 1 0 ${r2(h - q)} V${r2(q)} A${r2(q)} ${r2(q)} 0 0 1 ${r2(q)} 0 Z`;
}

export const curve = (points: [number, number][]): string => `M${points.map(([x, y]) => `${r2(x)} ${r2(y)}`).join(' L')}`;
