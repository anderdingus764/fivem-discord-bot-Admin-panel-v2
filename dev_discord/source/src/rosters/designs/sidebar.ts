import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { curve, insignia, seal, STATUS_COLOR, STATUS_TINT } from '../draw/marks';
import { blocks, filled, footer, heading, hiddenText, person, previewCols, table, vacantText, watermark, type Area, type CellLook, type PdfCtx, type PngCtx } from '../draw/table';
import { facts, notice, type Status } from '../model';

function contours(s: Surface, w: number, h: number, unit: number, p: Palette): void {
  s.clip(0, 0, w, h, () => {
    for (let k = 1; k < 15; k++) {
      const points: [number, number][] = [];
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const radius = unit * k * (1 + 0.16 * Math.sin(a * 3 + k * 0.22) + 0.09 * Math.cos(a * 5 - k * 0.3));
        points.push([w * 0.86 + radius * Math.cos(a) * 1.2, h * 0.74 + radius * Math.sin(a)]);
      }
      s.path(curve(points), { stroke: k % 4 === 0 ? p.mid : p.deep, width: unit * (k % 4 === 0 ? 0.075 : 0.05) });
    }
  });
}

const pill =
  (s: Surface) =>
  (x: number, middle: number, status: Status, size: number): number => {
    s.rect(x - size * 0.1, middle - size * 0.5, size * 0.28, size, STATUS_COLOR[status]);
    return size * 0.62;
  };

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const side = 132;
  const open = (first: boolean): Area => {
    if (first) {
      s.rect(0, 0, side, H, p.ink);
      contours(s, side, H, 15, p);
      s.rect(side, 0, 3, H, p.accent);
      seal(s, c.look.seal, r.key, p, 20, 24, 92);
      let y = 146;
      s.text(r.short, 16, y, { font: 'title', size: t.shrink(r.short, 'title', 27, side - 30, 11), color: p.onInk });
      y += 16;
      for (const text of r.name === r.short ? [] : t.wrap(r.name, 'strong', 9.4, side - 30, 4)) {
        s.text(text, 16, y, { font: 'strong', size: 9.4, color: p.accent });
        y += 12;
      }
      for (const text of t.wrap(r.title, 'body', 8.6, side - 30, 3)) {
        s.text(text, 16, y + 2, { size: 8.6, color: p.onInkSoft });
        y += 11;
      }
      y += 22;
      for (const [label, value] of facts(r)) {
        s.rect(16, y - 11, side - 32, 0.6, p.mid);
        s.text(label, 16, y + 2, { font: 'label', size: 8, color: p.onInkSoft });
        s.text(value, 16, y + 18, { font: 'title', size: t.shrink(value, 'title', 15, side - 30, 9), color: p.onInk });
        y += 41;
      }
      return { left: side + 18, right: W - 12, top: 18, bottom: H - 30 };
    }
    s.rect(0, 0, 26, H, p.ink);
    s.rect(26, 0, 2.4, H, p.accent);
    s.text(`${r.name}: ${r.key === 'law' ? r.title : r.title.toLowerCase()}, continued`, 17, H - 24, { font: 'strong', size: 9.4, color: p.onInk, rotate: -90 });
    return { left: 44, right: W - 12, top: 18, bottom: H - 30 };
  };
  await table(c, {
    open,
    size: 7.3,
    leading: 8.7,
    pad: 3,
    gap: 7,
    headFont: 'label',
    headSize: 7.2,
    headColor: p.ink,
    headBack: (a, y, h) => s.rect(a.left - 6, y + h - 1, a.right - a.left + 2, 1, p.ink),
    section: {
      height: 21,
      draw: (a, y, section, again) => {
        const title = heading(section, again);
        const wide = t.measure(title, 'title', 9.6);
        const mark = section.level < 0 ? 0 : insignia(s, section.level, section.depth, 'square', a.left, y + 13.6, 8.4, p.accentDark) + 7;
        s.rect(a.left + mark - 6 + (mark ? 5 : 0), y + 3, wide + 14, 14.4, p.ink);
        s.text(title, a.left + mark + (mark ? 6 : 1), y + 13.4, { font: 'title', size: 9.6, color: p.onInk });
        s.text(filled(section), a.left + mark + wide + 22, y + 13.2, { font: 'label', size: 8, color: p.muted });
      },
    },
    row: (a, y, h, index) => {
      if (index % 2 === 0) s.rect(a.left - 6, y, a.right - a.left + 2, h, p.tint);
    },
    status: pill(s),
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  const left = page === 1 ? 150 : 44;
  watermark(c, (left + c.W) / 2, c.H / 2 + 50, 140);
  footer(c, left, c.W - 20, c.H - 13, page, count, c.p.muted, 7.2);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const side = 430;
  const inner = side - 96;
  seal(s, c.look.seal, r.key, p, 48, 56, 300);
  let y = 440;
  s.text(r.short, 48, y, { font: 'title', size: t.shrink(r.short, 'title', 92, inner, 34), color: p.onInk });
  y += 52;
  for (const text of r.name === r.short ? [] : t.wrap(r.name, 'strong', 32, inner, 4)) {
    s.text(text, 48, y, { font: 'strong', size: 32, color: p.accent });
    y += 40;
  }
  for (const text of t.wrap(r.title, 'body', 27, inner, 3)) {
    s.text(text, 48, y + 4, { size: 27, color: p.onInkSoft });
    y += 35;
  }
  if (r.sample) {
    s.rect(48, y + 16, 210, 54, p.accent);
    s.text('SAMPLE', 153, y + 55, { font: 'title', size: 36, color: p.ink, align: 'center' });
    y += 74;
  }
  y += 62;
  for (const [label, value] of facts(r)) {
    s.rect(48, y - 34, inner, 2, p.mid);
    s.text(label, 48, y + 4, { font: 'label', size: 25, color: p.onInkSoft });
    s.text(value, 48, y + 52, { font: 'title', size: t.shrink(value, 'title', 46, inner, 26), color: p.onInk });
    y += 126;
  }
  const sideEnd = y;
  await c.pacer.breathe();

  const left = side + 56;
  const right = W - 48;
  const keys = r.key === 'staff' ? r.preview : [...r.preview.slice(0, -1), 'week' as const, 'status' as const];
  const look: CellLook = { size: 22, text: p.text, soft: p.muted, status: STATUS_COLOR, mark: () => 4 };
  const cols = await previewCols(c, left, right - left, look, keys);
  const { list, hidden } = blocks(r, c.most);
  y = 48;
  for (const b of list) {
    const mark = b.section.level < 0 ? 0 : insignia(s, b.section.level, b.section.depth, 'square', left, y + 39, 27, p.accentDark) + 18;
    const wide = t.measure(b.section.title, 'title', 28);
    s.rect(left + mark, y + 8, wide + 40, 46, p.ink);
    s.text(b.section.title, left + mark + 20, y + 41, { font: 'title', size: 28, color: p.onInk });
    s.text(filled(b.section), left + mark + wide + 62, y + 40, { font: 'label', size: 24, color: p.muted });
    y += 64;
    let index = 0;
    for (const one of b.people) {
      if (index++ % 2 === 0) s.rect(left - 14, y, right - left + 28, 42, p.tint);
      const tag = cols.at(-1)!;
      s.rect(tag.x - 8, y + 6, tag.w + 12, 30, STATUS_TINT[one.status]);
      person(c, cols, one, y + 29, look);
      y += 42;
      await c.pacer.breathe();
    }
    if (b.vacant) {
      s.text(vacantText(b.vacant), cols[keys.indexOf('name')]!.x, y + 29, { size: 22, color: p.muted });
      y += 42;
    }
    y += 18;
  }
  if (hidden) {
    s.text(hiddenText(hidden), left, y + 26, { font: 'strong', size: 24, color: p.text });
    y += 44;
  }
  s.height = Math.max(sideEnd, y + 60);
  s.text(notice(r), left, s.height - 26, { font: r.sample ? 'strong' : 'body', size: 21, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Excel or PDF', right, s.height - 26, { size: 21, color: p.muted, align: 'right' });
  s.beneath(() => {
    s.rect(0, 0, side, s.height, p.ink);
    contours(s, side, s.height, 50, p);
    s.rect(side, 0, 8, s.height, p.accent);
  });
}
