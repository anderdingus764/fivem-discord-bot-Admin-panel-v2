import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { dot, insignia, ring, rounded, seal, STATUS_COLOR } from '../draw/marks';
import { blocks, factRow, filled, footer, halves, heading, hiddenText, person, pngDot, previewCols, table, vacantText, watermark, type Area, type Block, type CellLook, type PdfCtx, type PngCtx } from '../draw/table';
import { facts, notice } from '../model';

function sign(s: Surface, x: number, y: number, w: number, h: number, r: number, p: Palette, edge: number): void {
  s.path(rounded(w, h, r), { x, y, fill: p.ink });
  s.path(rounded(w - edge * 4, h - edge * 4, r - edge * 1.4), { x: x + edge * 2, y: y + edge * 2, stroke: p.onInk, width: edge });
}

function road(s: Surface, x: number, from: number, to: number, w: number, p: Palette): void {
  if (to <= from) return;
  s.rect(x - w / 2, from, w, to - from, p.mid);
  const dash = w * 1.5;
  for (let y = from + dash * 0.7; y + dash < to; y += dash * 2.2) s.rect(x - w * 0.07, y, w * 0.14, dash, p.paper);
}

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const m = 26;
  const lane = m + 9;
  const open = (first: boolean): Area => {
    if (first) {
      sign(s, m, 18, W - 2 * m, 82, 13, p, 1.7);
      seal(s, c.look.seal, r.key, p, m + 16, 27, 64);
      const size = t.shrink(r.name, 'title', 28, W - 2 * m - 120, 14);
      s.text(r.name, m + 96, 58, { font: 'title', size, color: p.onInk });
      s.text(t.fit(r.title, 'label', 13, W - 2 * m - 120), m + 97, 78, { font: 'label', size: 13, color: p.accent });
      factRow(c, facts(r), m + 30, 120, { label: 8.4, value: 12, drop: 14, gap: 40, labelColor: p.muted, valueColor: p.text });
      return { left: m + 30, right: W - m + 6, top: 142, bottom: H - 34 };
    }
    sign(s, m, 16, t.measure(r.name, 'title', 12) + 32, 24, 7, p, 1);
    s.text(r.name, m + 16, 32.2, { font: 'title', size: 12, color: p.onInk });
    s.text(`${r.title}, continued`, W - m, 32, { font: 'label', size: 9.6, color: p.muted, align: 'right' });
    return { left: m + 30, right: W - m + 6, top: 46, bottom: H - 34 };
  };
  const stops: [number, string][] = [];
  await table(c, {
    open,
    size: 7.6,
    leading: 9,
    pad: 3.2,
    gap: 8,
    headFont: 'strong',
    headSize: 7.3,
    headColor: p.ink,
    section: {
      height: 24,
      draw: (a, y, section, again) => {
        const text = heading(section, again);
        const wide = t.measure(text, 'title', 11);
        sign(s, a.left - 8, y + 2, wide + 22, 19, 5.5, p, 0.8);
        s.text(text, a.left + 3, y + 15.4, { font: 'title', size: 11, color: p.onInk });
        const mark = insignia(s, section.level, section.depth, 'hexagon', a.left + wide + 24, y + 15.4, 9, p.accentDark);
        s.text(filled(section), a.left + wide + 24 + (mark ? mark + 8 : 0), y + 15.2, { font: 'label', size: 8.6, color: p.muted });
      },
    },
    row: (a, y, h, _, one) => {
      s.rect(a.left - 4, y + h - 0.5, a.right - a.left + 2, 0.5, p.rule);
      stops.push([y + h / 2, one ? STATUS_COLOR[one.status] : p.rule]);
    },
    sectionEnd: (_, from, to) => {
      road(s, lane, from + 3, to, 7.5, p);
      for (const [y, color] of stops) {
        dot(s, lane, y, 4.3, p.paper);
        dot(s, lane, y, 3, color);
      }
      stops.length = 0;
    },
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c);
  footer(c, 26, c.W - 26, c.H - 15, page, count, c.p.muted, 7.4);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const m = 48;
  sign(s, m, 40, W - 2 * m, 226, 34, p, 5);
  seal(s, c.look.seal, r.key, p, m + 44, 62, 182);
  const room = W - 2 * m - 330;
  s.text(r.name, m + 268, 152, { font: 'title', size: t.shrink(r.name, 'title', 76, room, 36), color: p.onInk });
  s.text(t.fit(r.title, 'label', 36, room), m + 270, 208, { font: 'label', size: 36, color: p.accent });
  if (r.sample) {
    const wide = t.measure('SAMPLE', 'title', 32) + 44;
    s.path(rounded(wide, 56, 12), { x: W - m - wide - 30, y: 194, fill: p.accent });
    s.text('SAMPLE', W - m - wide - 8, 234, { font: 'title', size: 32, color: p.ink });
  }
  factRow(c, facts(r), m + 70, 316, { label: 24, value: 34, drop: 38, gap: 84, labelColor: p.muted, valueColor: p.text });
  await c.pacer.breathe();

  const gap = 52;
  const column = (W - 2 * m - gap) / 2;
  const rowH = 46;
  const headH = 76;
  const { list, hidden } = blocks(r, c.most);
  const size = (b: Block): number => headH + rowH * (b.people.length + (b.vacant ? 1 : 0)) + 18;
  const [left, right, tall] = halves(list, size);
  const top = 392;
  const draw = async (all: Block[], x: number): Promise<void> => {
    if (!all.length) return;
    const lane = x + 22;
    const inner = x + 70;
    const look: CellLook = { size: 22, text: p.text, soft: p.muted, status: STATUS_COLOR, mark: pngDot(s, STATUS_COLOR), gap: 14 };
    const cols = await previewCols(c, inner, column - 70, look);
    const end = top + all.reduce((n, b) => n + size(b), 0) - 18;
    road(s, lane, top + 10, end, 20, p);
    let y = top;
    for (const b of all) {
      const count = t.measure(filled(b.section), 'label', 23);
      const title = t.fit(b.section.title, 'title', 29, column - 70 - count - 80);
      const wide = t.measure(title, 'title', 29) + 44;
      sign(s, inner - 12, y + 8, wide, 52, 13, p, 2.4);
      s.text(title, inner + 10, y + 44, { font: 'title', size: 29, color: p.onInk });
      s.text(filled(b.section), x + column, y + 43, { font: 'label', size: 23, color: p.muted, align: 'right' });
      ring(s, lane, y + 34, 15, p.accent, 6);
      dot(s, lane, y + 34, 12, p.ink);
      y += headH;
      for (const one of b.people) {
        dot(s, lane, y + rowH / 2, 11, p.paper);
        dot(s, lane, y + rowH / 2, 7.5, STATUS_COLOR[one.status]);
        person(c, cols, one, y + 31, look);
        s.rect(inner, y + rowH - 1, column - 70, 1, p.rule);
        y += rowH;
        await c.pacer.breathe();
      }
      if (b.vacant) {
        dot(s, lane, y + rowH / 2, 11, p.paper);
        dot(s, lane, y + rowH / 2, 7.5, p.rule);
        s.text(vacantText(b.vacant), cols[r.preview.indexOf('name')]!.x, y + 31, { size: 22, color: p.muted });
        s.rect(inner, y + rowH - 1, column - 70, 1, p.rule);
        y += rowH;
      }
      y += 18;
    }
  };
  await draw(left, m);
  await draw(right, m + column + gap);
  let y = top + tall;
  if (hidden) {
    s.text(hiddenText(hidden), m, y + 28, { font: 'strong', size: 25, color: p.text });
    y += 46;
  }
  s.path(rounded(W - 2 * m, 58, 14), { x: m, y: y + 10, fill: p.tint });
  s.text(notice(r), m + 24, y + 47, { font: r.sample ? 'strong' : 'body', size: 22, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Download Excel or Download PDF', W - m - 24, y + 47, { size: 22, color: p.muted, align: 'right' });
  s.height = y + 92;
}
