import type { Palette } from '../catalog';
import { cell, filled, notice, NOT_RECORDED, vacancies, VACANT, type Cell, type Column, type ColumnKey, type Person, type Roster, type Section, type Status } from '../model';
import type { Style } from '../styles';
import { PdfSurface, PngSurface, type Pacer } from './canvas';
import { dot, STATUS_COLOR } from './marks';
import type { FaceName, Type } from './type';

export interface PdfCtx {
  s: PdfSurface;
  r: Roster;
  p: Palette;
  t: Type;
  look: Pick<Style, 'seal'>;
  pacer: Pacer;
  W: number;
  H: number;
}

export interface PngCtx {
  s: PngSurface;
  r: Roster;
  p: Palette;
  t: Type;
  look: Pick<Style, 'seal'>;
  pacer: Pacer;
  most: number;
}

export interface Area {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface Placed {
  col: Column;
  x: number;
  w: number;
}

export interface TableLook {
  open: (first: boolean) => Area;
  size?: number;
  leading?: number;
  pad?: number;
  gap?: number;
  skip?: ColumnKey[];
  nameFont?: FaceName;
  headFont?: FaceName;
  headSize?: number;
  headColor?: string;
  headBack?: (area: Area, y: number, h: number, cols: Placed[]) => void;
  section: { height: number; draw: (area: Area, y: number, section: Section, again: boolean) => void };
  row?: (area: Area, y: number, h: number, index: number, person: Person | null, cols: Placed[]) => void;
  status?: (x: number, middle: number, status: Status, size: number) => number;
  sectionEnd?: (area: Area, from: number, to: number, section: Section, again: boolean) => void;
  sectionGap?: number;
}

const WRAPS: Partial<Record<ColumnKey, number>> = { name: 3, certs: 2, notes: 2, rank: 2, division: 2 };
const CAPS: Partial<Record<ColumnKey, [least: number, most: number]>> = { name: [78, 150], certs: [54, 130], notes: [40, 110], rank: [46, 92], division: [40, 76] };

export const isNumeric = (key: ColumnKey): boolean => key === 'week' || key === 'total' || key === 'handled';
const vacantRank = (v: { rank: string; count: number }): string => (v.count > 1 ? `${v.rank} (${v.count})` : v.rank);

async function solve(c: { t: Type; r: Roster; pacer: Pacer }, look: TableLook, width: number): Promise<{ col: Column; w: number }[]> {
  const size = look.size ?? 8;
  const gap = look.gap ?? 8;
  const headSize = look.headSize ?? size;
  const headFont = look.headFont ?? 'label';
  const columns = c.r.columns.filter((x) => x.key !== 'department' && !look.skip?.includes(x.key));
  const wide: { col: Column; least: number; most: number }[] = [];
  for (const col of columns) {
    const heading = Math.max(...col.label.split(' ').map((word) => c.t.measure(word, headFont, headSize)));
    const cap = CAPS[col.key];
    const font: FaceName = col.key === 'name' ? (look.nameFont ?? 'strong') : col.key === 'badge' || col.key === 'status' ? 'strong' : 'body';
    const extra = col.key === 'status' && look.status ? size * 1.15 : 0;
    let natural = heading;
    for (const p of c.r.people) {
      const value = cell(p, col.key);
      natural = Math.max(natural, c.t.measure(value.text, font, value.missing && col.numeric ? size * 0.84 : size) + extra);
      await c.pacer.breathe();
    }
    if (col.key === 'badge' || col.key === 'callsign') natural = Math.max(natural, size * 3);
    let word = heading;
    if (col.key === 'rank') {
      const names = c.r.sections.flatMap((s) => s.vacant.map((v) => (s.level < 0 ? vacantRank(v) : v.rank)));
      natural = Math.max(natural, ...names.map((n) => c.t.measure(n, 'body', size)));
      word = Math.max(word, ...[...names, ...c.r.people.map((p) => p.rank)].flatMap((n) => n.split(' ')).map((n) => c.t.measure(n, 'body', size)));
    }
    const most = Math.ceil(natural) + gap;
    wide.push({ col, least: cap ? Math.min(most, Math.max(word, cap[0] * (size / 8)) + gap) : most, most: cap ? Math.min(most, cap[1] * (size / 8) + gap) : most });
  }
  const least = wide.reduce((n, x) => n + x.least, 0);
  const wanted = wide.reduce((n, x) => n + x.most - x.least, 0);
  const room = width - least;
  if (room <= 0) return wide.map((x) => ({ col: x.col, w: (x.least * width) / least }));
  const share = wanted ? Math.min(1, room / wanted) : 0;
  const spare = Math.max(0, room - wanted);
  const stretch = wide.map((x) => (x.col.key === 'name' ? 2.2 : x.col.key === 'certs' || x.col.key === 'notes' ? 2 : 1));
  const total = stretch.reduce((a, b) => a + b, 0);
  return wide.map((x, i) => ({ col: x.col, w: x.least + (x.most - x.least) * share + (spare * stretch[i]!) / total }));
}

export async function table(c: PdfCtx, look: TableLook): Promise<void> {
  const { s, r, p, t, pacer } = c;
  const size = look.size ?? 8;
  const leading = look.leading ?? size * 1.16;
  const pad = look.pad ?? size * 0.38;
  const gap = look.gap ?? 8;
  const headFont = look.headFont ?? 'label';
  const headSize = look.headSize ?? size;
  const least = pad * 2 + leading;
  const solved = new Map<number, { col: Column; w: number }[]>();
  const ready = async (width: number): Promise<{ col: Column; w: number }[]> => {
    const key = Math.round(width * 10);
    if (!solved.has(key)) solved.set(key, await solve(c, look, width));
    return solved.get(key)!;
  };

  let area!: Area;
  let cols: Placed[] = [];
  let y = 0;
  const open = async (first: boolean): Promise<void> => {
    s.page();
    area = look.open(first);
    await pacer.breathe();
    let x = area.left;
    cols = (await ready(area.right - area.left)).map(({ col, w }) => {
      const placed = { col, x, w };
      x += w;
      return placed;
    });
    const labels = cols.map((k) => t.wrap(k.col.label, headFont, headSize, k.w - gap + 1, 2));
    const lines = Math.max(...labels.map((l) => l.length));
    const h = headSize * 1.12 * lines + pad * 2;
    look.headBack?.(area, area.top, h, cols);
    cols.forEach((k, i) => {
      const own = labels[i]!;
      const right = isNumeric(k.col.key);
      own.forEach((text, n) =>
        s.text(text, right ? k.x + k.w - gap : k.x, area.top + h - pad - headSize * 0.24 - (own.length - 1 - n) * headSize * 1.12, { font: headFont, size: headSize, color: look.headColor ?? p.muted, align: right ? 'right' : 'left' }),
      );
    });
    y = area.top + h;
    await pacer.breathe();
  };

  const drawRow = (person: Person | null, values: { value: Cell; lines: string[] }[]): void => {
    values.forEach(({ value, lines }, i) => {
      const { col, x, w } = cols[i]!;
      const status = person && col.key === 'status' ? person.status : null;
      const right = isNumeric(col.key);
      const small = value.missing && right ? size * 0.84 : size;
      const color = value.missing ? p.muted : status ? STATUS_COLOR[status] : p.text;
      const font: FaceName = value.missing ? 'body' : col.key === 'name' ? (look.nameFont ?? 'strong') : col.key === 'badge' || status ? 'strong' : 'body';
      const inset = status && look.status ? look.status(x, y + pad + leading * 0.5, status, size) : 0;
      lines.forEach((text, n) => s.text(text, right ? x + w - gap : x + inset, y + pad + leading * 0.5 + size * 0.34 + n * leading, { font, size: small, color, align: right ? 'right' : 'left' }));
    });
  };

  await open(true);
  let started = false;
  for (const section of r.sections) {
    const rows: (Person | { rank: string; count: number })[] = [...section.people, ...section.vacant.flatMap((v) => (section.level < 0 ? [v] : Array.from({ length: v.count }, () => ({ rank: v.rank, count: 1 }))))];
    if (!rows.length) continue;
    const space = started ? (look.sectionGap ?? 5) : 3;
    if (y + space + look.section.height + least * Math.min(2, rows.length) > area.bottom) await open(false);
    else y += space;
    started = true;
    let again = false;
    let from = y;
    look.section.draw(area, y, section, false);
    y += look.section.height;
    await pacer.breathe();
    let index = 0;
    for (const row of rows) {
      const person = 'name' in row ? row : null;
      const values = cols.map(({ col, w }) => {
        if (person) {
          const value = cell(person, col.key);
          const most = WRAPS[col.key] ?? 1;
          const font: FaceName = col.key === 'name' ? (look.nameFont ?? 'strong') : 'body';
          return { value, lines: value.text ? (most > 1 ? t.wrap(value.text, font, size, w - gap, most) : [value.text]) : [] };
        }
        const vacant = row as { rank: string; count: number };
        const text = col.key === 'name' ? VACANT : col.key === 'rank' ? vacantRank(vacant) : '';
        return { value: { text, missing: true }, lines: text ? t.wrap(text, 'body', size, w - gap, 2) : [] };
      });
      const h = pad * 2 + leading * Math.max(1, ...values.map((v) => v.lines.length));
      if (y + h > area.bottom) {
        look.sectionEnd?.(area, from, y, section, again);
        await open(false);
        again = true;
        y += 3;
        from = y;
        look.section.draw(area, y, section, true);
        y += look.section.height;
      }
      look.row?.(area, y, h, index++, person, cols);
      drawRow(person, values);
      y += h;
      await pacer.breathe();
    }
    look.sectionEnd?.(area, from, y, section, again);
  }
}

export const dotStatus =
  (s: PdfSurface | PngSurface) =>
  (x: number, middle: number, status: Status, size: number): number => {
    dot(s, x + size * 0.32, middle, size * 0.32, STATUS_COLOR[status]);
    return size * 1.02;
  };

export function footer(c: PdfCtx, left: number, right: number, y: number, page: number, count: number, color = c.p.muted, size = 7.6): void {
  const { s, r, p } = c;
  s.text(notice(r), left, y, { font: r.sample ? 'strong' : 'body', size, color: r.sample && color === p.muted ? p.accentDark : color });
  s.text(`Page ${page} of ${count}`, right, y, { size, color, align: 'right' });
}

export function watermark(c: PdfCtx, x = c.W / 2, y = c.H / 2 + 60, size = 170): void {
  if (c.r.sample) c.s.text('SAMPLE', x, y, { font: 'title', size, color: c.p.ink, align: 'center', spacing: 6, opacity: 0.06, rotate: -22 });
}

export interface Block {
  section: Section;
  people: Person[];
  vacant: number;
}

export function blocks(r: Roster, most: number): { list: Block[]; hidden: number } {
  let left = most;
  const list: Block[] = [];
  for (const section of r.sections) {
    const people = section.people.slice(0, left);
    left -= people.length;
    const vacant = vacancies(section);
    if (section.people.length ? people.length : vacant) list.push({ section, people, vacant });
  }
  return { list, hidden: r.people.length - list.reduce((n, b) => n + b.people.length, 0) };
}

export function halves(list: Block[], height: (b: Block) => number): [Block[], Block[], number] {
  const sizes = list.map(height);
  const all = sizes.reduce((a, b) => a + b, 0);
  let best = { at: list.length, h: all };
  let left = 0;
  for (let i = 1; i < list.length; i++) {
    left += sizes[i - 1]!;
    const h = Math.max(left, all - left);
    if (h < best.h) best = { at: i, h };
  }
  return [list.slice(0, best.at), list.slice(best.at), best.h];
}

export const hiddenText = (hidden: number): string => `${hidden} more ${hidden === 1 ? 'member is' : 'members are'} in the Excel and PDF files.`;
export const vacantText = (n: number): string => (n === 1 ? VACANT : `${n} vacant`);
export const heading = (section: Section, again: boolean): string => (again ? `${section.title}, continued` : section.title);
export { filled, NOT_RECORDED };

const GIVES: Partial<Record<ColumnKey, number>> = { name: 8.4, division: 4, rank: 4.6, callsign: 4.2 };

export async function previewCols(c: PngCtx, x: number, width: number, look: Pick<CellLook, 'size' | 'mark' | 'nameFont' | 'gap'>, keys: ColumnKey[] = c.r.preview, labels = 0): Promise<{ key: ColumnKey; x: number; w: number }[]> {
  const { size } = look;
  const gap = look.gap ?? 16;
  const shown = c.r.sections.flatMap((s) => s.people).slice(0, c.most);
  const wide: number[] = [];
  for (const [i, key] of keys.entries()) {
    const font: FaceName = key === 'name' ? (look.nameFont ?? 'strong') : key === 'badge' || key === 'status' ? 'strong' : 'body';
    let natural = Math.max(size * 2.4, labels ? c.t.measure(c.r.columns.find((k) => k.key === key)?.label ?? '', 'label', labels) : 0);
    for (const p of shown) {
      const value = shortCell(p, key);
      natural = Math.max(natural, c.t.measure(value.text, value.missing ? 'body' : font, key === 'name' ? size * 1.06 : value.missing ? size * 0.84 : size));
      await c.pacer.breathe();
    }
    wide.push(Math.ceil(natural + (key === 'status' && look.mark ? size * 1.1 : 0) + (i === keys.length - 1 ? 1 : gap)));
  }
  let over = wide.reduce((a, b) => a + b, 0) - width;
  for (const key of ['name', 'division', 'rank', 'callsign'] as const) {
    const i = keys.indexOf(key);
    if (over <= 0 || i < 0) continue;
    const give = Math.min(over, Math.max(0, wide[i]! - GIVES[key]! * size - gap));
    wide[i]! -= give;
    over -= give;
  }
  if (over < 0) {
    const last = keys.length - 1;
    const parts = keys.map((key, i) => (i === last ? 0 : key === 'name' ? 3 : 1));
    const all = parts.reduce<number>((a, b) => a + b, 0) || 1;
    parts.forEach((part, i) => (wide[i]! -= (over * part) / all));
  }
  const scale = over > 0 ? width / (width + over) : 1;
  let at = x;
  return keys.map((key, i) => {
    const placed = { key, x: at, w: wide[i]! * scale };
    at += placed.w;
    return placed;
  });
}

export const shortCell = (p: Person, key: ColumnKey): Cell => {
  const value = cell(p, key);
  if (value.missing) return value;
  if (key === 'week' || key === 'total') return { text: `${value.text} h`, missing: false };
  if (key === 'handled') return { text: `${value.text} ${value.text === '1' ? 'report' : 'reports'}`, missing: false };
  return value;
};

export interface CellLook {
  size: number;
  text: string;
  soft: string;
  status: Record<Status, string>;
  mark?: (x: number, middle: number, status: Status, size: number) => number;
  nameFont?: FaceName;
  gap?: number;
}

export function person(c: PngCtx, cols: { key: ColumnKey; x: number; w: number }[], p: Person, baseline: number, look: CellLook): void {
  const { s, t } = c;
  const gap = look.gap ?? 16;
  cols.forEach(({ key, x, w }, i) => {
    const value = shortCell(p, key);
    const status = key === 'status' ? p.status : null;
    const font: FaceName = value.missing ? 'body' : key === 'name' ? (look.nameFont ?? 'strong') : status || key === 'badge' ? 'strong' : 'body';
    const size = value.missing ? look.size * 0.84 : key === 'name' ? look.size * 1.06 : look.size;
    const inset = status ? (look.mark?.(x, baseline - look.size * 0.34, status, look.size) ?? 0) : 0;
    const room = w - inset - (i === cols.length - 1 ? 0 : gap);
    const [text, fitted] = t.squeeze(value.text, font, size, room);
    s.text(text, x + inset, baseline, { font, size: fitted, color: status ? look.status[status] : key === 'name' ? look.text : look.soft });
  });
}

export const pngDot =
  (s: PngSurface, colors: Record<Status, string>) =>
  (x: number, middle: number, status: Status, size: number): number => {
    dot(s, x + size * 0.32, middle, size * 0.32, colors[status]);
    return size * 0.98;
  };

export function factRow(c: { s: PdfSurface | PngSurface; t: Type }, list: [string, string][], x: number, y: number, o: { label: number; value: number; drop: number; gap: number; labelColor: string; valueColor: string; most?: number }): void {
  const wide = list.map(([label, value]) => Math.max(c.t.measure(value, 'strong', o.value), c.t.measure(label, 'label', o.label)));
  const all = wide.reduce((a, b) => a + b, 0);
  const gap = o.most ? Math.min(o.gap, Math.max(8, (o.most - all) / Math.max(1, list.length - 1))) : o.gap;
  let left = x;
  list.forEach(([label, value], i) => {
    c.s.text(label, left, y, { font: 'label', size: o.label, color: o.labelColor });
    c.s.text(value, left, y + o.drop, { font: 'strong', size: o.value, color: o.valueColor });
    left += wide[i]! + gap;
  });
}