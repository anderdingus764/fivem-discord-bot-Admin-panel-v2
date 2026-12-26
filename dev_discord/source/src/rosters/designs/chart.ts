import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { line, rounded, seal, STATUS_COLOR, STATUS_TINT } from '../draw/marks';
import { blocks, filled, footer, halves, heading, hiddenText, table, vacantText, watermark, type Area, type Block, type PdfCtx, type Placed, type PngCtx } from '../draw/table';
import { facts, notice, type Person } from '../model';

function paper(s: Surface, x: number, y: number, w: number, h: number, step: number, p: Palette): void {
  s.rect(x, y, w, h, p.tint);
  s.clip(x, y, w, h, () => {
    for (let i = 0; i * step <= w; i++) s.rect(x + i * step, y, step * (i % 5 ? 0.04 : 0.09), h, p.rule);
    for (let i = 0; i * step <= h; i++) s.rect(x, y + i * step, w, step * (i % 5 ? 0.04 : 0.09), p.rule);
  });
}

function trace(s: Surface, x: number, y: number, w: number, unit: number, color: string, width: number): void {
  const beat: [number, number][] = [[0, 0], [2.2, 0], [2.7, -0.5], [3.2, 0], [4, 0], [4.35, 0.5], [4.8, -3.6], [5.3, 1.5], [5.7, 0], [6.6, 0], [7.4, -0.9], [8.2, 0], [10, 0]];
  const points: string[] = [];
  for (let at = 0; at < w; at += 10 * unit) for (const [a, b] of beat) if (at + a * unit <= w) points.push(`${(at + a * unit).toFixed(1)} ${(b * unit).toFixed(1)}`);
  s.path(`M${points.join(' L')}`, { x, y, stroke: color, width });
}

const most = (people: Person[]): number => Math.max(1, ...people.map((p) => p.week ?? 0));

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const m = 28;
  const longest = most(r.people);
  const open = (first: boolean): Area => {
    if (first) {
      paper(s, 0, 0, W, 88, 7, p);
      s.rect(0, 88, W, 3, p.ink);
      seal(s, c.look.seal, r.key, p, m, 12, 66);
      const size = t.shrink(r.name, 'title', 24, W * 0.62, 13);
      const box = Math.max(t.measure(r.name, 'title', size), t.measure(r.title, 'label', 12)) + 14;
      const from = Math.max(W * 0.52, m + 78 + box + 10);
      if (W - from > 40) trace(s, from, 58, W - from, 7.6, p.accentDark, 1.7);
      s.rect(m + 78, 14, box, 48, p.paper);
      s.text(r.name, m + 85, 37, { font: 'title', size, color: p.ink });
      s.text(r.title, m + 85, 54, { font: 'label', size: 12, color: p.accentDark });
      const list = facts(r);
      const wide = (W - 2 * m - 3 * 10) / 4;
      list.forEach(([label, value], i) => {
        const x = m + i * (wide + 10);
        s.path(rounded(wide, 34, 4), { x, y: 100, stroke: p.rule, width: 1 });
        s.rect(x, 104, 3, 26, p.mid);
        s.text(label, x + 11, 113, { font: 'label', size: 8.2, color: p.muted });
        s.text(value, x + 11, 127.4, { font: 'strong', size: 12.4, color: p.text });
      });
      return { left: m + 10, right: W - m + 2, top: 142, bottom: H - 34 };
    }
    paper(s, 0, 0, W, 32, 7, p);
    s.rect(0, 32, W, 2, p.ink);
    trace(s, W * 0.72, 20, W * 0.28, 3.4, p.accentDark, 1.1);
    s.rect(m - 6, 7, t.measure(`${r.name}, continued`, 'title', 13) + 12, 18, p.paper);
    s.text(`${r.name}, continued`, m, 20.6, { font: 'title', size: 13, color: p.ink });
    return { left: m + 10, right: W - m + 2, top: 40, bottom: H - 34 };
  };
  await table(c, {
    open,
    size: 7.7,
    leading: 9,
    pad: 3.4,
    gap: 9,
    headFont: 'title',
    headSize: 7.4,
    headColor: p.ink,
    headBack: (_, y, h) => s.rect(m, y, W - 2 * m, h, p.tint),
    section: {
      height: 21,
      draw: (a, y, section, again) => {
        const name = s.text(heading(section, again), a.left, y + 14.4, { font: 'title', size: 12, color: p.ink });
        s.text(filled(section), a.left + name + 10, y + 14.2, { font: 'label', size: 8.8, color: p.muted });
        s.rect(m, y + 19.6, W - 2 * m, 0.8, p.mid);
      },
    },
    row: (_, y, h, __, one, cols: Placed[]) => {
      s.rect(m, y + h - 0.5, W - 2 * m, 0.5, p.rule);
      const week = cols.find((k) => k.col.key === 'week');
      if (!week || !one || one.week === null) return;
      const wide = week.w - 9;
      s.rect(week.x, y + h - 3.4, wide, 1.9, p.rule);
      s.rect(week.x, y + h - 3.4, (wide * one.week) / longest, 1.9, p.mid);
    },
    status: (x, middle, status, size) => {
      s.rect(x, middle - size * 0.1, size * 0.62, size * 0.2, STATUS_COLOR[status]);
      if (status === 'Active') s.rect(x + size * 0.21, middle - size * 0.31, size * 0.2, size * 0.62, STATUS_COLOR[status]);
      return size * 0.98;
    },
    sectionEnd: (_, from, to) => s.rect(m, from + 2, 3, to - from - 2, p.mid),
    sectionGap: 7,
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c);
  footer(c, 28, c.W - 28, c.H - 14, page, count, c.p.muted, 7.6);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const m = 48;
  paper(s, 0, 0, W, 250, 22, p);
  s.rect(0, 250, W, 8, p.ink);
  seal(s, c.look.seal, r.key, p, m, 32, 190);
  const size = t.shrink(r.name, 'title', 66, W * 0.66, 34);
  const title = r.sample ? `${r.title}, SAMPLE` : r.title;
  const box = Math.max(t.measure(r.name, 'title', size), t.measure(title, 'label', 34)) + 44;
  const from = Math.max(W * 0.6, m + 218 + box + 24);
  if (W - from > 110) trace(s, from, 160, W - from, 21, p.accentDark, 5);
  s.rect(m + 218, 46, box, 142, p.paper);
  s.text(r.name, m + 240, 114, { font: 'title', size, color: p.ink });
  s.text(title, m + 240, 164, { font: 'label', size: 34, color: p.accentDark });

  const list4 = facts(r);
  const wide = (W - 2 * m - 3 * 22) / 4;
  list4.forEach(([label, value], i) => {
    const x = m + i * (wide + 22);
    s.path(rounded(wide, 106, 10), { x, y: 290, fill: p.paper, stroke: p.rule, width: 2 });
    s.rect(x, 304, 8, 78, p.mid);
    s.text(label, x + 30, 330, { font: 'label', size: 24, color: p.muted });
    s.text(t.fit(value, 'strong', 36, wide - 44), x + 30, 374, { font: 'strong', size: 36, color: p.text });
  });

  await c.pacer.breathe();
  const gap = 32;
  const column = (W - 2 * m - gap) / 2;
  const rowH = 62;
  const headH = 66;
  const { list, hidden } = blocks(r, c.most);
  const longest = most(r.people);
  const height = (b: Block): number => headH + rowH * b.people.length + (b.vacant ? 46 : 0) + 14;
  const [left, right, tall] = halves(list, (b) => height(b) + 24);
  const top = 432;
  const draw = async (all: Block[], x: number): Promise<void> => {
    let y = top;
    for (const b of all) {
      const h = height(b);
      s.path(rounded(column, h, 10), { x, y, fill: p.paper, stroke: p.rule, width: 2 });
      s.rect(x, y + 12, 9, h - 24, p.mid);
      const count = t.measure(filled(b.section), 'label', 24);
      s.text(t.fit(b.section.title, 'title', 31, column - count - 90), x + 32, y + 44, { font: 'title', size: 31, color: p.ink });
      s.text(filled(b.section), x + column - 24, y + 43, { font: 'label', size: 24, color: p.muted, align: 'right' });
      s.rect(x + 32, y + 62, column - 56, 2, p.mid);
      let at = y + headH;
      const bar = x + column - 24 - 210;
      for (const one of b.people) {
        const tagged = one.status === 'Active' ? 20 : t.measure(one.status, 'strong', 19) + 50;
        const [name, nameSize] = t.squeeze(one.name, 'strong', 25, bar - x - 32 - tagged);
        s.text(name, x + 32, at + 28, { font: 'strong', size: nameSize, color: p.text });
        const under = r.key === 'staff' ? `${one.handled ?? 0} reports handled` : `Badge ${one.badge}, ${one.callsign}, ${r.key === 'law' ? one.rank : one.division}`;
        const [small, smallSize] = t.squeeze(under, 'body', 20, bar - x - 32 - 20);
        s.text(small, x + 32, at + 52, { size: smallSize, color: p.muted });
        if (one.status !== 'Active') {
          const tag = t.measure(one.status, 'strong', 19) + 20;
          s.path(rounded(tag, 28, 6), { x: bar - tag - 18, y: at + 7, fill: STATUS_TINT[one.status] });
          s.text(one.status, bar - tag - 8, at + 28, { font: 'strong', size: 19, color: STATUS_COLOR[one.status] });
        }
        if (one.week === null) s.text('Hours not recorded', bar + 210, at + 36, { size: 20, color: p.muted, align: 'right' });
        else {
          s.text(`${one.week.toFixed(1)} h this week`, bar + 210, at + 28, { size: 21, color: p.text, align: 'right' });
          s.rect(bar, at + 40, 210, 9, p.tint);
          s.rect(bar, at + 40, (210 * one.week) / longest, 9, p.mid);
        }
        at += rowH;
        s.rect(x + 32, at - 1, column - 56, 1, p.rule);
        await c.pacer.breathe();
      }
      if (b.vacant) s.text(vacantText(b.vacant), x + 32, at + 31, { size: 23, color: p.muted });
      y += h + 24;
    }
  };
  await draw(left, m);
  await draw(right, m + column + gap);
  let y = top + tall;
  if (hidden) {
    s.text(hiddenText(hidden), m, y + 24, { font: 'strong', size: 25, color: p.text });
    y += 44;
  }
  line(s, m, y + 8, W - m, y + 8, p.mid, 2);
  s.text(notice(r), m, y + 46, { font: r.sample ? 'strong' : 'body', size: 22, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Download Excel or Download PDF', W - m, y + 46, { size: 22, color: p.muted, align: 'right' });
  s.height = y + 72;
  s.beneath(() => s.rect(0, 258, W, s.height - 258, p.tint, 0.55));
}
