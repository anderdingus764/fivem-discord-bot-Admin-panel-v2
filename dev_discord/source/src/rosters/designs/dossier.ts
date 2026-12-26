import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { box, CIRCLE, line, seal, STATUS_COLOR } from '../draw/marks';
import { blocks, filled, footer, heading, hiddenText, shortCell, table, vacantText, watermark, type Area, type PdfCtx, type Placed, type PngCtx } from '../draw/table';
import { facts, notice, type Person, type Status } from '../model';

function dots(s: Surface, x: number, y: number, w: number, h: number, step: number, color: string): void {
  let d = '';
  const r = step * 0.09;
  for (let a = step / 2; a < w; a += step) for (let b = step / 2; b < h; b += step) d += `M${(a - r).toFixed(1)} ${(b - r).toFixed(1)} H${(a + r).toFixed(1)} V${(b + r).toFixed(1)} H${(a - r).toFixed(1)} Z `;
  if (d) s.path(d.trim(), { x, y, fill: color });
}

const tab = (w: number, h: number, slope: number): string => `M0 ${h} V${h * 0.18} Q0 0 ${h * 0.18} 0 H${w - slope} Q${w - slope * 0.7} 0 ${w - slope * 0.6} ${h * 0.18} L${w} ${h} Z`;

const check =
  (s: Surface) =>
  (x: number, middle: number, status: Status, size: number): number => {
    const side = size * 0.72;
    box(s, x, middle - side / 2, side, side, STATUS_COLOR[status], size * 0.1);
    if (status === 'Active') s.rect(x + side * 0.24, middle - side * 0.26, side * 0.52, side * 0.52, STATUS_COLOR[status]);
    if (status === 'On leave') line(s, x, middle + side / 2, x + side, middle - side / 2, STATUS_COLOR[status], size * 0.1);
    return size * 1.08;
  };

const fields = (c: { r: PdfCtx['r'] }): [string, string][] => [['Unit', c.r.short], ['Document', c.r.title], ...facts(c.r)];

function form(c: PdfCtx | PngCtx, list: [string, string][], x: number, y: number, w: number, h: number, p: Palette, unit: number): void {
  const { s, t } = c;
  const natural = list.map(([label, value]) => Math.max(t.measure(value, 'strong', unit * 1.25), t.measure(label, 'label', unit * 0.8)) + unit * 1.6);
  const all = natural.reduce((a, b) => a + b, 0);
  let left = x;
  list.forEach(([label, value], i) => {
    const wide = (natural[i]! * w) / all;
    s.rect(left, y, wide, h, p.paper);
    box(s, left, y, wide, h, p.ink, unit * 0.08);
    s.text(label, left + unit * 0.6, y + unit * 1.05, { font: 'label', size: unit * 0.8, color: p.muted });
    s.text(t.fit(value, 'strong', unit * 1.25, wide - unit), left + unit * 0.6, y + h - unit * 0.62, { font: 'strong', size: unit * 1.25, color: p.text });
    left += wide;
  });
}

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const m = 30;
  let number = 0;
  let cols: Placed[] = [];
  const open = (first: boolean): Area => {
    s.rect(0, 0, W, H, p.paper);
    for (const at of [0.3, 0.7]) s.path(CIRCLE, { x: 6, y: H * at - 6, scale: 0.12, fill: p.rule });
    if (first) {
      const room = W * 0.62;
      const size = t.shrink(r.name, 'title', 19, room - 90, 11);
      const wide = t.measure(r.name, 'title', size) + 92;
      s.path(tab(wide, 40, 34), { x: m - 6, y: 16, fill: p.ink });
      s.text(r.name, m + 10, 42, { font: 'title', size, color: p.onInk });
      dots(s, m - 6 + wide + 8, 20, W - m - 78 - (m - 6 + wide + 8), 34, 7, p.accentDark);
      s.rect(m - 6, 56, W - 2 * m + 12, 50, p.tint);
      s.rect(m - 6, 56, W - 2 * m + 12, 2, p.ink);
      form(c, fields(c), m + 2, 66, W - 2 * m - 74, 31, p, 8.4);
      seal(s, c.look.seal, r.key, p, W - m - 62, 24, 74);
      return { left: m, right: W - m + 4, top: 114, bottom: H - 34 };
    }
    const wide = t.measure(r.name, 'strong', 10) + 42;
    s.path(tab(wide, 20, 18), { x: m - 6, y: 14, fill: p.ink });
    s.text(r.name, m + 6, 28, { font: 'strong', size: 10, color: p.onInk });
    s.text(`${r.title}, continued`, W - m, 28, { font: 'label', size: 8.4, color: p.muted, align: 'right' });
    s.rect(m - 6, 34, W - 2 * m + 12, 1.6, p.ink);
    return { left: m, right: W - m + 4, top: 41, bottom: H - 34 };
  };
  await table(c, {
    open,
    size: 7.4,
    leading: 8.8,
    pad: 3.1,
    gap: 8,
    headFont: 'label',
    headSize: 6.9,
    headColor: p.ink,
    headBack: (_, y, h, placed) => {
      cols = placed;
      s.rect(m - 6, y, W - 2 * m + 12, h, p.tint);
      box(s, m - 6, y, W - 2 * m + 12, h, p.ink, 0.8);
    },
    section: {
      height: 17,
      draw: (_, y, section, again) => {
        if (!again) number++;
        s.rect(m - 6, y, W - 2 * m + 12, 15, p.ink);
        s.text(String(number).padStart(2, '0'), m, y + 10.7, { font: 'label', size: 9, color: p.accent });
        s.text(heading(section, again), m + 22, y + 10.8, { font: 'strong', size: 9, color: p.onInk });
        s.text(filled(section), W - m, y + 10.7, { font: 'label', size: 8, color: p.onInkSoft, align: 'right' });
      },
    },
    row: (_, y, h) => {
      box(s, m - 6, y, W - 2 * m + 12, h, p.rule, 0.5);
      cols.slice(1).forEach((k) => s.rect(k.x - 5, y, 0.5, h, p.rule));
    },
    status: check(s),
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c);
  c.s.rect(24, c.H - 27, c.W - 48, 0.8, c.p.ink);
  footer(c, 30, c.W - 30, c.H - 14, page, count, c.p.muted, 7.2);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const m = 48;
  const size = t.shrink(r.name, 'title', 54, W * 0.66, 30);
  const wide = t.measure(r.name, 'title', size) + 200;
  s.path(tab(wide, 104, 84), { x: m, y: 40, fill: p.ink });
  s.text(r.name, m + 40, 40 + 68, { font: 'title', size, color: p.onInk });
  dots(s, m + wide + 20, 50, W - m - 230 - (m + wide + 20), 88, 18, p.accentDark);
  s.rect(m, 144, W - 2 * m, 128, p.tint);
  s.rect(m, 144, W - 2 * m, 5, p.ink);
  form(c, r.sample ? [...fields(c).slice(0, -1), ['Status', 'SAMPLE']] : fields(c), m + 22, 170, W - 2 * m - 252, 80, p, 21);
  seal(s, c.look.seal, r.key, p, W - m - 204, 60, 196);

  await c.pacer.breathe();
  const across = 4;
  const gap = 18;
  const cardW = (W - 2 * m - gap * (across - 1)) / across;
  const cardH = 126;
  const { list, hidden } = blocks(r, c.most);
  let y = 300;
  let number = 0;
  const card = (one: Person, x: number): void => {
    s.rect(x, y, cardW, cardH, p.paper);
    box(s, x, y, cardW, cardH, p.ink, 2);
    s.rect(x, y, cardW, 34, p.tint);
    s.rect(x, y + 33, cardW, 1.5, p.ink);
    const head = r.key === 'staff' ? one.rank : `${one.badge}  ${one.callsign}`;
    const [top, topSize] = t.squeeze(head, 'label', 21, cardW - 28);
    const [name, nameSize] = t.squeeze(one.name, 'strong', 25, cardW - 28, 0.72);
    s.text(top, x + 14, y + 25, { font: 'label', size: topSize, color: p.ink });
    s.text(name, x + 14, y + 69, { font: 'strong', size: nameSize, color: p.text });
    const inset = check(s)(x + 14, y + 100, one.status, 22);
    const status = s.text(one.status, x + 14 + inset, y + 108, { font: 'strong', size: 21, color: STATUS_COLOR[one.status] });
    const rest = r.key === 'staff' ? shortCell(one, 'handled').text : r.key === 'law' ? one.rank : one.division;
    const [last, lastSize] = t.squeeze(rest, 'body', 21, cardW - 40 - inset - status, 0.76);
    s.text(last, x + cardW - 14, y + 108, { size: lastSize, color: p.muted, align: 'right' });
  };
  for (const b of list) {
    number++;
    s.rect(m, y, W - 2 * m, 48, p.ink);
    s.text(String(number).padStart(2, '0'), m + 18, y + 33, { font: 'label', size: 27, color: p.accent });
    s.text(b.section.title, m + 74, y + 34, { font: 'strong', size: 28, color: p.onInk });
    s.text(b.vacant ? `${filled(b.section)}, ${b.vacant} vacant` : filled(b.section), W - m - 18, y + 33, { font: 'label', size: 23, color: p.onInkSoft, align: 'right' });
    y += 62;
    const places: (Person | null)[] = [...b.people, ...(b.vacant ? [null] : [])];
    for (let i = 0; i < places.length; i++) {
      const x = m + (i % across) * (cardW + gap);
      const one = places[i];
      if (one) card(one, x);
      else {
        s.path(`M0 0 H${cardW.toFixed(1)} V${cardH} H0 Z`, { x, y, stroke: p.rule, width: 2 });
        s.text(vacantText(b.vacant), x + cardW / 2, y + cardH / 2 + 8, { font: 'label', size: 23, color: p.muted, align: 'center' });
      }
      if (i % across === across - 1 || i === places.length - 1) y += cardH + gap;
      await c.pacer.breathe();
    }
    y += 8;
  }
  if (hidden) {
    s.text(hiddenText(hidden), m, y + 28, { font: 'strong', size: 24, color: p.text });
    y += 46;
  }
  s.rect(m, y + 6, W - 2 * m, 3, p.ink);
  s.text(notice(r), m, y + 44, { font: r.sample ? 'strong' : 'body', size: 22, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Download Excel or Download PDF', W - m, y + 44, { size: 22, color: p.muted, align: 'right' });
  s.height = y + 70;
}
