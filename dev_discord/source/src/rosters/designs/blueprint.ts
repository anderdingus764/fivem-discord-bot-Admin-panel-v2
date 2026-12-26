import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { box, line, ring, seal, STATUS_LIGHT } from '../draw/marks';
import { blocks, filled, footer, heading, hiddenText, shortCell, table, vacantText, watermark, type Area, type PdfCtx, type PngCtx } from '../draw/table';
import { facts, notice, type Person, type Status } from '../model';

function frame(s: Surface, W: number, H: number, m: number, unit: number, ink: string, soft: string): void {
  box(s, m, m, W - 2 * m, H - 2 * m, ink, unit * 0.16);
  box(s, m + unit, m + unit, W - 2 * (m + unit), H - 2 * (m + unit), ink, unit * 0.06);
  const across = 8;
  const down = Math.max(4, Math.round((H / W) * 8));
  for (let i = 1; i < across; i++) for (const y of [m, H - m - unit]) s.rect(m + (i * (W - 2 * m)) / across, y, unit * 0.06, unit, ink);
  for (let i = 1; i < down; i++) for (const x of [m, W - m - unit]) s.rect(x, m + (i * (H - 2 * m)) / down, unit, unit * 0.06, ink);
  for (let i = 0; i < across; i++) for (const y of [m + unit * 0.78, H - m - unit * 0.22]) s.text(String(i + 1), m + ((i + 0.5) * (W - 2 * m)) / across, y, { font: 'label', size: unit * 0.72, color: soft, align: 'center' });
  for (let i = 0; i < down; i++) for (const x of [m + unit / 2, W - m - unit / 2]) s.text(String.fromCharCode(65 + (i % 26)), x, m + ((i + 0.5) * (H - 2 * m)) / down + unit * 0.26, { font: 'label', size: unit * 0.72, color: soft, align: 'center' });
}

function mesh(s: Surface, x: number, y: number, w: number, h: number, step: number, color: string, thin: number): void {
  for (let a = step; a < w; a += step) s.rect(x + a, y, thin, h, color);
  for (let b = step; b < h; b += step) s.rect(x, y + b, w, thin, color);
}

const square =
  (s: Surface, colors: Record<Status, string>) =>
  (x: number, middle: number, status: Status, size: number): number => {
    const side = size * 0.6;
    if (status === 'Active') s.rect(x, middle - side / 2, side, side, colors[status]);
    else box(s, x, middle - side / 2, side, side, colors[status], size * 0.12);
    return size * 0.98;
  };

function titleBlock(c: { t: PdfCtx['t']; r: PdfCtx['r']; look: PdfCtx['look'] }, s: Surface, p: Palette, x: number, y: number, w: number, h: number, ink: string, text: string, soft: string, accent: string, title: string): void {
  const { t, r } = c;
  const unit = h / 10;
  box(s, x, y, w, h, ink, unit * 0.16);
  s.rect(x + h, y, unit * 0.08, h, ink);
  seal(s, c.look.seal, r.key, p, x + h * 0.08, y + h * 0.08, h * 0.84);
  const left = x + h + unit * 1.1;
  const room = w - h - unit * 2;
  s.text(r.name, left, y + unit * 2.7, { font: 'title', size: t.shrink(r.name, 'title', unit * 2.2, room, unit * 1.1), color: text });
  s.text(t.fit(title, 'label', unit * 1.35, room), left, y + unit * 4.6, { font: 'label', size: unit * 1.35, color: accent });
  s.rect(x + h, y + h * 0.56, w - h, unit * 0.08, ink);
  const list = facts(r);
  const wide = (w - h) / list.length;
  list.forEach(([label, value], i) => {
    const at = x + h + i * wide;
    if (i) s.rect(at, y + h * 0.56, unit * 0.08, h * 0.44, ink);
    s.text(t.fit(label, 'label', unit * 0.98, wide - unit), at + unit * 0.7, y + h * 0.56 + unit * 1.5, { font: 'label', size: unit * 0.98, color: soft });
    s.text(value, at + unit * 0.7, y + h * 0.56 + unit * 3.3, { font: 'strong', size: t.shrink(value, 'strong', unit * 1.45, wide - unit * 1.2, unit * 0.9), color: text });
  });
}

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const m = 14;
  let number = 0;
  const block = 86;
  const open = (first: boolean): Area => {
    mesh(s, m + 11, m + 11, W - 2 * (m + 11), H - 2 * (m + 11), 18, p.tint, 0.6);
    frame(s, W, H, m, 11, p.ink, p.muted);
    const area = { left: m + 26, right: W - m - 14, top: m + 20, bottom: H - m - 28 };
    if (first) {
      s.rect(m + 11.6, m + 11.6, W - 2 * (m + 11.6), block, p.paper);
      titleBlock(c, s, p, W - m - 11 - 470, m + 11, 470, block, p.ink, p.ink, p.muted, p.accentDark, r.title);
      const parts = t.wrap(r.server, 'strong', 11, W - 2 * m - 22 - 470 - 40, 2);
      parts.forEach((text, i) => s.text(text, m + 26, m + 40 + i * 14, { font: 'strong', size: 11, color: p.ink }));
      s.text('Positions and assigned members', m + 26, m + 40 + parts.length * 14 + 2, { font: 'label', size: 8.6, color: p.muted });
      area.top = m + 11 + block + 8;
    } else {
      s.text(`${r.name}, continued`, m + 26, m + 27, { font: 'strong', size: 9, color: p.ink });
      s.text(r.title, W - m - 20, m + 27, { font: 'label', size: 8.4, color: p.muted, align: 'right' });
      area.top = m + 34;
    }
    return area;
  };
  await table(c, {
    open,
    size: 7.4,
    leading: 8.8,
    pad: 3,
    gap: 8,
    headFont: 'label',
    headSize: 7,
    headColor: p.ink,
    headBack: (a, y, h) => {
      s.rect(a.left - 6, y, a.right - a.left + 4, h, p.paper);
      box(s, a.left - 6, y, a.right - a.left + 4, h, p.ink, 0.8);
    },
    section: {
      height: 22,
      draw: (a, y, section, again) => {
        if (!again) number++;
        ring(s, a.left + 3, y + 11, 8.4, p.ink, 1);
        s.text(String(number), a.left + 3, y + 14, { font: 'strong', size: 8.4, color: p.ink, align: 'center' });
        line(s, a.left + 11.4, y + 11, a.left + 28, y + 11, p.ink, 0.8);
        const title = heading(section, again);
        const count = filled(section);
        const wide = t.measure(title, 'title', 10.6);
        s.rect(a.left + 28, y + 3, wide + t.measure(count, 'label', 8) + 26, 16, p.paper);
        s.text(title, a.left + 34, y + 14.6, { font: 'title', size: 10.6, color: p.ink });
        s.text(count, a.left + 34 + wide + 9, y + 14.4, { font: 'label', size: 8, color: p.muted });
        const from = a.left + 34 + wide + t.measure(count, 'label', 8) + 24;
        line(s, from, y + 11, a.right - 2, y + 11, p.ink, 0.5);
      },
    },
    row: (a, y, h) => {
      s.rect(a.left - 6, y + 0.6, a.right - a.left + 4, h - 1.2, p.paper);
      s.rect(a.left - 6, y + h - 0.4, a.right - a.left + 4, 0.4, p.rule);
    },
    status: square(s, { Active: '#1F7A4D', 'On leave': '#9A5B00', Inactive: '#66707D' }),
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c);
  c.s.rect(26, c.H - 40, c.W - 52, 14, c.p.paper);
  footer(c, 40, c.W - 40, c.H - 30, page, count, c.p.muted, 7);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const m = 24;
  const unit = 34;
  const inset = m + unit;
  const lineColor = p.onInkSoft;
  titleBlock(c, s, p, inset, inset, W - 2 * inset, 210, lineColor, p.onInk, p.onInkSoft, p.accent, r.sample ? `${r.title}, SAMPLE` : r.title);

  await c.pacer.breathe();
  const across = 4;
  const gap = 26;
  const left = inset + 116;
  const cardW = (W - inset - 34 - left - gap * (across - 1)) / across;
  const cardH = 98;
  const spine = inset + 50;
  const { list, hidden } = blocks(r, c.most);
  let y = inset + 250;
  const start = y;
  let last = y;
  let number = 0;
  const line2 = (one: Person): string => (r.key === 'staff' ? shortCell(one, 'handled').text : `${one.badge}  ${one.callsign}`);
  const line3 = (one: Person): string => (r.key === 'staff' ? (one.week === null ? 'Hours not recorded' : `${one.week.toFixed(1)} h this week`) : r.key === 'law' ? one.rank : one.division);
  for (const b of list) {
    number++;
    last = y + 22;
    s.path('M50 0 A50 50 0 1 1 50 100 A50 50 0 1 1 50 0 Z', { x: spine - 23, y: y - 1, scale: 0.46, fill: p.ink, stroke: lineColor, width: 6 });
    s.text(String(number), spine, y + 31, { font: 'strong', size: 26, color: p.onInk, align: 'center' });
    line(s, spine + 23, y + 22, left - 10, y + 22, lineColor, 2);
    const name = s.text(b.section.title, left, y + 32, { font: 'title', size: 31, color: p.onInk });
    s.text(filled(b.section), left + name + 20, y + 31, { font: 'label', size: 23, color: p.onInkSoft });
    y += 54;
    const places: (Person | null)[] = [...b.people, ...(b.vacant ? [null] : [])];
    for (const [i, one] of places.entries()) {
      const x = left + (i % across) * (cardW + gap);
      const at = y + Math.floor(i / across) * (cardH + 18);
      s.rect(x, at, cardW, cardH, p.ink);
      box(s, x, at, cardW, cardH, one ? lineColor : p.mid, 2);
      if (one) {
        s.rect(x, at, 7, cardH, STATUS_LIGHT[one.status]);
        const [name, nameSize] = t.squeeze(one.name, 'strong', 24, cardW - 34, 0.76);
        s.text(name, x + 20, at + 32, { font: 'strong', size: nameSize, color: p.onInk });
        s.text(t.fit(line2(one), 'body', 20, cardW - 34), x + 20, at + 59, { size: 20, color: p.onInkSoft });
        const status = one.status === 'Active' ? 0 : t.measure(one.status, 'strong', 19) + 10;
        s.text(t.fit(line3(one), 'body', 20, cardW - 34 - status), x + 20, at + 85, { size: 20, color: p.onInkSoft });
        if (status) s.text(one.status, x + cardW - 14, at + 85, { font: 'strong', size: 19, color: STATUS_LIGHT[one.status], align: 'right' });
      } else s.text(vacantText(b.vacant), x + cardW / 2, at + cardH / 2 + 8, { font: 'label', size: 22, color: p.onInkSoft, align: 'center' });
      await c.pacer.breathe();
    }
    y += Math.ceil(places.length / across) * (cardH + 18) + 20;
  }
  s.beneath(() => line(s, spine, start + 20, spine, last, lineColor, 2));
  if (hidden) {
    s.text(hiddenText(hidden), left, y + 26, { font: 'strong', size: 24, color: p.onInk });
    y += 46;
  }
  let x = left;
  for (const status of ['Active', 'On leave', 'Inactive'] as const) {
    s.rect(x, y + 14, 18, 18, STATUS_LIGHT[status]);
    x += 28 + s.text(status, x + 28, y + 31, { font: 'strong', size: 22, color: STATUS_LIGHT[status] }) + 34;
  }
  s.text(notice(r), left, y + 74, { font: r.sample ? 'strong' : 'body', size: 21, color: r.sample ? p.accent : p.onInkSoft });
  s.text('Full details: Excel or PDF', W - inset - 34, y + 74, { size: 21, color: p.onInkSoft, align: 'right' });
  s.height = y + 104 + inset;
  frame(s, W, s.height, m, unit, lineColor, p.onInkSoft);
  s.beneath(() => mesh(s, inset, inset, W - 2 * inset, s.height - 2 * inset, 40, p.deep, 1.4));
}
