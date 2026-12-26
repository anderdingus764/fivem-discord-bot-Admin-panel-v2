import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { seal, STATUS_COLOR } from '../draw/marks';
import { blocks, filled, footer, heading, hiddenText, vacantText, watermark, type PdfCtx, type PngCtx } from '../draw/table';
import type { FaceName, Type } from '../draw/type';
import { cell, facts, isoWeek, notice, vacancies, VACANT, type ColumnKey, type Person, type Roster, type Section } from '../model';

interface Bit {
  text: string;
  font: FaceName;
  color: string;
}

function lines(t: Type, bits: Bit[], size: number, width: number): Bit[][] {
  const out: Bit[][] = [[]];
  let used = 0;
  for (const bit of bits) {
    for (const word of bit.text.split(/(?<=[ -])/)) {
      let text = word;
      let wide = t.measure(text, bit.font, size);
      const bare = t.measure(text.trimEnd(), bit.font, size);
      if (used + bare > width && used > 0) {
        out.push([]);
        used = 0;
        text = text.trimStart();
        wide = t.measure(text, bit.font, size);
      }
      if (bare > width) {
        text = t.fit(text, bit.font, size, width);
        wide = t.measure(text, bit.font, size);
      }
      const row = out.at(-1)!;
      const last = row.at(-1);
      if (last && last.font === bit.font && last.color === bit.color) last.text += text;
      else row.push({ ...bit, text });
      used += wide;
    }
  }
  return out;
}

function write(s: Surface, row: Bit[], x: number, y: number, size: number): void {
  let left = x;
  for (const bit of row) left += s.text(bit.text, left, y, { font: bit.font, size, color: bit.color });
}

function halftone(s: Surface, x: number, y: number, w: number, h: number, step: number, color: string): void {
  let d = '';
  const rows = Math.floor(h / step);
  for (let j = 0; j < rows; j++) {
    const r = step * 0.42 * (1 - j / rows);
    for (let a = step / 2 + (j % 2 ? step / 2 : 0); a < w; a += step) d += `M${(a - r).toFixed(1)} ${(j * step + step / 2).toFixed(1)} L${a.toFixed(1)} ${(j * step + step / 2 - r).toFixed(1)} L${(a + r).toFixed(1)} ${(j * step + step / 2).toFixed(1)} L${a.toFixed(1)} ${(j * step + step / 2 + r).toFixed(1)} Z `;
  }
  if (d) s.path(d.trim(), { x, y, fill: color });
}

interface Item {
  h: number;
  section: Section;
  kind: 'head' | 'row' | 'space';
  draw: (x: number, y: number) => void;
}

function pack(items: Item[], from: number, limit: number, again: (section: Section) => Item): { columns: Item[][]; next: number } {
  const columns: Item[][] = [[]];
  let y = 0;
  let i = from;
  while (i < items.length) {
    const item = items[i]!;
    if (item.kind === 'space') {
      if (y > 0) {
        columns.at(-1)!.push(item);
        y += item.h;
      }
      i++;
      continue;
    }
    const lead = y === 0 && item.kind === 'row' ? again(item.section) : null;
    const need = (lead?.h ?? 0) + item.h + (item.kind === 'head' ? (items[i + 1]?.h ?? 0) : 0);
    if (y > 0 && y + need > limit) {
      if (columns.length === 3) break;
      columns.push([]);
      y = 0;
      continue;
    }
    if (lead) {
      columns.at(-1)!.push(lead);
      y += lead.h;
    }
    columns.at(-1)!.push(item);
    y += item.h;
    i++;
  }
  return { columns, next: i };
}

function level(items: Item[], from: number, most: number, step: number, again: (section: Section) => Item): { columns: Item[][]; next: number } {
  const full = pack(items, from, most, again);
  if (full.next < items.length) return full;
  const all = items.slice(from).reduce((n, i) => n + i.h, 0);
  for (let limit = all / 3; limit < most; limit += step) {
    const tried = pack(items, from, limit, again);
    if (tried.next === items.length) return tried;
  }
  return full;
}

const tallest = (columns: Item[][]): number => Math.max(...columns.map((c) => c.reduce((n, i) => n + i.h, 0)));

const NAMES: Partial<Record<ColumnKey, string>> = { joined: 'Joined', promoted: 'Last promotion', week: 'Weekly hours', total: 'Total hours', certs: 'Certifications', notes: 'Notes', handled: 'Reports handled', seen: 'Last active', division: 'Division', rank: 'Rank' };

function details(r: Roster, one: Person, p: Palette): Bit[] {
  const bits: Bit[] = [{ text: one.status, font: 'strong', color: STATUS_COLOR[one.status] }];
  for (const { key } of r.columns) {
    if (key === 'badge' || key === 'callsign' || key === 'name' || key === 'status' || key === 'department') continue;
    if (key === 'rank' && r.key !== 'law') continue;
    if (key === 'notes' && !one.notes) continue;
    const value = cell(one, key);
    bits.push({ text: `. ${NAMES[key] ?? ''} `, font: 'label', color: p.muted }, { text: value.text, font: 'body', color: value.missing ? p.muted : p.text });
  }
  bits.push({ text: '.', font: 'body', color: p.text });
  return bits;
}

const numbers = (one: Person): string => (one.badge === null ? '' : `${one.badge}, ${one.callsign}`);

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H, pacer } = c;
  const m = 34;
  const gap = 22;
  const count = 3;
  const column = (W - 2 * m - gap * (count - 1)) / count;
  const bottom = H - 36;
  let top = 0;
  const page = (first: boolean): void => {
    s.page();
    if (first) {
      s.rect(m, 24, W - 2 * m, 2.6, p.ink);
      s.rect(m, 28.4, W - 2 * m, 0.6, p.ink);
      halftone(s, m, 32, 118, 52, 4.4, p.rule);
      halftone(s, W - m - 118, 32, 118, 52, 4.4, p.rule);
      seal(s, c.look.seal, r.key, p, m + 32, 33, 54);
      seal(s, c.look.seal, r.key, p, W - m - 86, 33, 54);
      s.text(r.name, W / 2, 72, { font: 'title', size: t.shrink(r.name, 'title', 40, W - 2 * m - 250, 15), color: p.ink, align: 'center' });
      s.rect(m, 92, W - 2 * m, 0.6, p.ink);
      s.text(r.title, m, 104, { font: 'label', size: 10.4, color: p.accentDark });
      s.text(facts(r).slice(0, 3).map(([a, b]) => `${a}: ${b}`).join('     '), W / 2, 104, { font: 'strong', size: 9, color: p.text, align: 'center' });
      s.text(`Issue ${isoWeek(r.issued).slice(6)}, ${facts(r)[3]![1]}`, W - m, 104, { font: 'label', size: 10.4, color: p.accentDark, align: 'right' });
      s.rect(m, 109.6, W - 2 * m, 0.6, p.ink);
      s.rect(m, 111.6, W - 2 * m, 1.8, p.ink);
      top = 122;
    } else {
      s.rect(m, 24, W - 2 * m, 1.8, p.ink);
      s.text(r.name, m, 38, { font: 'title', size: 11.5, color: p.ink });
      s.text(`${r.title}, continued`, W - m, 38, { font: 'label', size: 9.6, color: p.accentDark, align: 'right' });
      s.rect(m, 43.6, W - 2 * m, 0.6, p.ink);
      top = 52;
    }
    for (let i = 1; i < count; i++) s.rect(m + i * (column + gap) - gap / 2, top, 0.5, bottom - top, p.rule);
  };
  const head = (section: Section, again: boolean): Item => ({
    h: 25,
    section,
    kind: 'head',
    draw: (x, y) => {
      const text = heading(section, again);
      s.rect(x, y, column, 1.8, p.ink);
      s.text(text, x, y + 14.6, { font: 'title', size: t.shrink(text, 'title', 13, column - (again ? 0 : 70), 7), color: p.ink });
      if (!again) s.text(filled(section), x + column, y + 14.4, { font: 'label', size: 8.6, color: p.muted, align: 'right' });
      s.rect(x, y + 19.4, column, 0.5, p.ink);
    },
  });
  const items: Item[] = [];
  for (const section of r.sections) {
    const open = vacancies(section);
    if (!section.people.length && !open) continue;
    items.push(head(section, false));
    for (const one of section.people) {
      const numbersWide = t.measure(numbers(one), 'label', 8.4);
      const name = t.wrap(one.name, 'strong', 9.6, column - (numbersWide ? numbersWide + 8 : 0), 2);
      const rows = lines(t, details(r, one, p), 7.9, column);
      const h = name.length * 11 + rows.length * 9.5 + 6;
      items.push({
        h,
        section,
        kind: 'row',
        draw: (x, y) => {
          name.forEach((text, i) => s.text(text, x, y + 8 + i * 11, { font: 'strong', size: 9.6, color: p.text }));
          s.text(numbers(one), x + column, y + 8, { font: 'label', size: 8.4, color: p.accentDark, align: 'right' });
          rows.forEach((row, i) => write(s, row, x, y + name.length * 11 + 7 + i * 9.5, 7.9));
          s.rect(x, y + h - 2.6, column, 0.4, p.rule);
        },
      });
      await pacer.breathe();
    }
    if (open) {
      const text = section.level < 0 ? `${VACANT}: ${section.vacant.map((v) => (v.count > 1 ? `${v.rank} (${v.count})` : v.rank)).join(', ')}` : open === 1 ? VACANT : `${VACANT} (${open})`;
      const rows = t.wrap(text, 'label', 8.8, column, 8);
      items.push({ h: rows.length * 10 + 4, section, kind: 'row', draw: (x, y) => rows.forEach((line, i) => s.text(line, x, y + 8 + i * 10, { font: 'label', size: 8.8, color: p.muted })) });
    }
    items.push({ h: 7, section, kind: 'space', draw: () => undefined });
  }
  let from = 0;
  for (let first = true; first || from < items.length; first = false) {
    await pacer.breathe();
    page(first);
    await pacer.breathe();
    const { columns, next } = level(items, from, bottom - top, 6, (section) => head(section, true));
    for (const [i, list] of columns.entries()) {
      let y = top;
      for (const item of list) {
        item.draw(m + i * (column + gap), y);
        y += item.h;
        await pacer.breathe();
      }
    }
    from = next;
  }
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c);
  c.s.rect(34, c.H - 27, c.W - 68, 0.6, c.p.ink);
  footer(c, 34, c.W - 34, c.H - 15, page, count, c.p.muted, 7.8);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const m = 56;
  s.rect(m, 40, W - 2 * m, 7, p.ink);
  s.rect(m, 52, W - 2 * m, 2, p.ink);
  halftone(s, m, 64, 250, 130, 11, p.rule);
  halftone(s, W - m - 250, 64, 250, 130, 11, p.rule);
  seal(s, c.look.seal, r.key, p, m + 62, 64, 130);
  seal(s, c.look.seal, r.key, p, W - m - 192, 64, 130);
  s.text(r.name, W / 2, 158, { font: 'title', size: t.shrink(r.name, 'title', 92, W - 2 * m - 530, 34), color: p.ink, align: 'center' });
  s.rect(m, 206, W - 2 * m, 2, p.ink);
  s.text(r.sample ? `${r.title}, SAMPLE` : r.title, m, 242, { font: 'label', size: 29, color: p.accentDark });
  s.text(facts(r).slice(0, 3).map(([a, b]) => `${a}: ${b}`).join('      '), W / 2, 242, { font: 'strong', size: 25, color: p.text, align: 'center' });
  s.text(`Issue ${isoWeek(r.issued).slice(6)}, ${facts(r)[3]![1]}`, W - m, 242, { font: 'label', size: 29, color: p.accentDark, align: 'right' });
  s.rect(m, 258, W - 2 * m, 2, p.ink);
  s.rect(m, 264, W - 2 * m, 6, p.ink);
  await c.pacer.breathe();

  const gap = 48;
  const column = (W - 2 * m - gap * 2) / 3;
  const { list, hidden } = blocks(r, c.most);
  const head = (section: Section, again: boolean): Item => ({
    h: 72,
    section,
    kind: 'head',
    draw: (x, y) => {
      const text = heading(section, again);
      s.rect(x, y, column, 5, p.ink);
      s.text(text, x, y + 42, { font: 'title', size: t.shrink(text, 'title', 34, column - (again ? 0 : 150), 18), color: p.ink });
      if (!again) s.text(filled(section), x + column, y + 41, { font: 'label', size: 24, color: p.muted, align: 'right' });
      s.rect(x, y + 56, column, 1.5, p.ink);
    },
  });
  const items: Item[] = [];
  for (const b of list) {
    const { section } = b;
    items.push(head(section, false));
    for (const one of b.people) {
      const under = r.key === 'staff' ? [`${one.handled ?? 0} reports handled`, one.week === null ? 'hours not recorded' : `${one.week.toFixed(1)} h this week`] : [String(one.badge), one.callsign, r.key === 'law' ? one.rank : one.division];
      items.push({
        h: 68,
        section,
        kind: 'row',
        draw: (x, y) => {
          const status = one.status === 'Active' ? 0 : t.measure(one.status, 'label', 23) + 14;
          const [name, size] = t.squeeze(one.name, 'strong', 27, column - status);
          s.text(name, x, y + 27, { font: 'strong', size, color: p.text });
          if (status) s.text(one.status, x + column, y + 27, { font: 'label', size: 23, color: STATUS_COLOR[one.status], align: 'right' });
          s.text(t.fit(under.join(', '), 'body', 22, column), x, y + 54, { size: 22, color: p.muted });
          s.rect(x, y + 64, column, 1, p.rule);
        },
      });
      await c.pacer.breathe();
    }
    if (b.vacant) items.push({ h: 42, section, kind: 'row', draw: (x, y) => void s.text(vacantText(b.vacant), x, y + 27, { font: 'label', size: 24, color: p.muted }) });
    items.push({ h: 16, section, kind: 'space', draw: () => undefined });
  }
  const { columns } = level(items, 0, Infinity, 24, (section) => head(section, true));
  for (const [i, own] of columns.entries()) {
    let y = 300;
    for (const item of own) {
      item.draw(m + i * (column + gap), y);
      y += item.h;
      await c.pacer.breathe();
    }
  }
  const tall = tallest(columns);
  for (const i of [1, 2]) s.rect(m + i * (column + gap) - gap / 2, 300, 1.5, tall, p.rule);
  let y = 300 + tall + 10;
  if (hidden) {
    s.text(hiddenText(hidden), m, y + 28, { font: 'strong', size: 26, color: p.text });
    y += 46;
  }
  s.rect(m, y + 8, W - 2 * m, 2, p.ink);
  s.text(notice(r), m, y + 46, { font: r.sample ? 'strong' : 'label', size: 24, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Download Excel or Download PDF', W - m, y + 46, { font: 'label', size: 24, color: p.muted, align: 'right' });
  s.height = y + 74;
}
