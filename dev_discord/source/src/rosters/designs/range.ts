import { blend, type Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { dot, seal, STATUS_COLOR } from '../draw/marks';
import { blocks, dotStatus, factRow, filled, footer, heading, hiddenText, table, vacantText, watermark, type Area, type PdfCtx, type PngCtx } from '../draw/table';
import { facts, notice, type Person } from '../model';

const FAR = [0.52, 0.3, 0.44, 0.16, 0.36, 0.22, 0.5, 0.28, 0.4, 0.12, 0.34, 0.46, 0.24, 0.5];
const NEAR = [0.74, 0.6, 0.7, 0.46, 0.64, 0.56, 0.72, 0.5, 0.66, 0.6, 0.76, 0.54, 0.68, 0.62];
const FRONT = [0.88, 0.82, 0.9, 0.78, 0.84, 0.9, 0.8, 0.86, 0.79, 0.88, 0.83, 0.9, 0.81, 0.87];

function ridge(heights: number[], w: number, h: number): string {
  const step = w / (heights.length - 1);
  return `M0 ${h} L${heights.map((v, i) => `${(i * step).toFixed(1)} ${(v * h).toFixed(1)}`).join(' L')} L${w} ${h} Z`;
}

function landscape(s: Surface, x: number, y: number, w: number, h: number, p: Palette, sun: number): void {
  s.rect(x, y, w, h, p.tint);
  dot(s, x + w * 0.62, y + h * 0.36, sun, blend(p.accent, '#FFFFFF', 0.25));
  s.path(ridge(FAR, w, h), { x, y, fill: blend(p.mid, '#FFFFFF', 0.55) });
  s.path(ridge(NEAR, w, h), { x, y, fill: p.mid });
  s.path(ridge(FRONT, w, h), { x, y, fill: p.ink });
}

function peaks(s: Surface, x: number, baseline: number, size: number, color: string): number {
  s.path('M0 10 L6 0 L9 5 L11 2 L16 10 Z', { x, y: baseline - size, scale: size / 10, fill: color });
  return size * 1.6;
}

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const m = 34;
  const open = (first: boolean): Area => {
    if (first) {
      landscape(s, 0, 0, W, 122, p, 24);
      s.rect(0, 122, W, 2.2, p.accent);
      seal(s, c.look.seal, r.key, p, W - m - 90, 22, 90);
      const size = t.shrink(r.name, 'title', 29, W * 0.56, 14);
      s.text(r.name, m, 42, { font: 'title', size, color: p.ink });
      s.text(t.fit(r.title, 'label', 13, W * 0.5), m, 60, { font: 'label', size: 13, color: p.accentDark });
      factRow(c, facts(r), m, 143, { label: 8.4, value: 12.4, drop: 14.5, gap: 40, labelColor: p.muted, valueColor: p.text });
      return { left: m, right: W - m + 8, top: 168, bottom: H - 46 };
    }
    landscape(s, 0, 0, W, 34, p, 7);
    s.rect(0, 34, W, 1.4, p.accent);
    s.text(`${r.name}, continued`, m, 51, { font: 'strong', size: 10.5, color: p.ink });
    s.text(r.title, W - m, 51, { font: 'label', size: 9, color: p.muted, align: 'right' });
    return { left: m, right: W - m + 8, top: 57, bottom: H - 46 };
  };
  await table(c, {
    open,
    size: 7.7,
    leading: 9.2,
    pad: 3.2,
    gap: 9,
    headFont: 'label',
    headSize: 7.6,
    headColor: p.accentDark,
    section: {
      height: 23,
      draw: (_, y, section, again) => {
        const wide = peaks(s, m, y + 15.5, 9, p.accentDark);
        const title = s.text(heading(section, again), m + wide + 7, y + 15.6, { font: 'title', size: 12, color: p.ink });
        s.text(filled(section), m + wide + title + 17, y + 15.4, { font: 'label', size: 8.6, color: p.muted });
        s.rect(m, y + 19.6, 58, 2, p.accent);
      },
    },
    row: (_, y, h, index) => {
      if (index % 2) s.rect(m - 8, y, W - 2 * m + 16, h, p.tint);
    },
    status: dotStatus(s),
    sectionGap: 6,
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c);
  c.s.path(ridge(FAR, c.W, 26), { x: 0, y: c.H - 26, fill: c.p.tint });
  footer(c, 34, c.W - 34, c.H - 9, page, count, c.p.muted, 7.4);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const m = 60;
  const top = 380;
  landscape(s, 0, 0, W, top, p, 78);
  s.rect(0, top, W, 7, p.accent);
  seal(s, c.look.seal, r.key, p, W - m - 262, 62, 262);
  s.text(r.name, m, 118, { font: 'title', size: t.shrink(r.name, 'title', 76, W * 0.68, 36), color: p.ink });
  s.text(r.sample ? `${r.title}, SAMPLE` : r.title, m, 172, { font: 'label', size: 38, color: p.accentDark });
  factRow(c, facts(r), m, top + 58, { label: 25, value: 36, drop: 42, gap: 84, labelColor: p.muted, valueColor: p.text });
  await c.pacer.breathe();

  const { list, hidden } = blocks(r, c.most);
  const side = 330;
  const across = 3;
  const tile = (W - 2 * m - side) / across;
  let y = top + 146;
  const line = (one: Person): string => (r.key === 'staff' ? `${one.week === null ? 'Hours not recorded' : `${one.week.toFixed(1)} h this week`}, ${one.handled ?? 0} handled` : `${one.badge}   ${one.callsign}   ${r.key === 'law' ? one.rank : one.division}`);
  for (const b of list) {
    s.rect(m, y, W - 2 * m, 2, p.rule);
    const lines = t.wrap(b.section.title, 'title', 32, side - 40, 3);
    peaks(s, m, y + 48, 26, p.accentDark);
    lines.forEach((text, i) => s.text(text, m, y + 90 + i * 38, { font: 'title', size: 32, color: p.ink }));
    s.text(filled(b.section), m, y + 90 + lines.length * 38 - 6, { font: 'label', size: 24, color: p.muted });
    const places: (Person | null)[] = [...b.people, ...(b.vacant ? [null] : [])];
    for (const [i, one] of places.entries()) {
      const x = m + side + (i % across) * tile;
      const at = y + 24 + Math.floor(i / across) * 84;
      if (one) {
        dot(s, x + 9, at + 22, 9, STATUS_COLOR[one.status]);
        const [name, nameSize] = t.squeeze(one.name, 'strong', 26, tile - 54);
        const [under, underSize] = t.squeeze(one.status === 'Active' ? line(one) : `${one.status}   ${line(one)}`, 'body', 21, tile - 46, 0.76);
        s.text(name, x + 30, at + 31, { font: 'strong', size: nameSize, color: p.text });
        s.text(under, x + 30, at + 62, { size: underSize, color: one.status === 'Active' ? p.muted : STATUS_COLOR[one.status] });
      } else s.text(vacantText(b.vacant), x + 30, at + 31, { size: 24, color: p.muted });
      await c.pacer.breathe();
    }
    y += Math.max(118 + lines.length * 38, 40 + Math.ceil(places.length / across) * 84);
  }
  if (hidden) {
    s.text(hiddenText(hidden), m, y + 28, { font: 'strong', size: 25, color: p.text });
    y += 46;
  }
  let x = m;
  for (const status of ['Active', 'On leave', 'Inactive'] as const) {
    dot(s, x + 9, y + 32, 9, STATUS_COLOR[status]);
    x += 30 + s.text(status, x + 28, y + 40, { font: 'strong', size: 22, color: STATUS_COLOR[status] }) + 36;
  }
  s.height = y + 150;
  s.path(ridge(FAR, W, 88), { x: 0, y: s.height - 88, fill: p.tint });
  s.text(notice(r), m, s.height - 24, { font: r.sample ? 'strong' : 'body', size: 22, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Download Excel or Download PDF', W - m, s.height - 24, { size: 22, color: p.muted, align: 'right' });
}
