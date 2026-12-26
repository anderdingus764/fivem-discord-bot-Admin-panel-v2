import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { insignia, line, seal, STATUS_COLOR } from '../draw/marks';
import { blocks, factRow, filled, footer, hiddenText, person, previewCols, table, vacantText, watermark, type Area, type CellLook, type PdfCtx, type PngCtx } from '../draw/table';
import { facts, notice, type Person, type Status } from '../model';

function stripes(s: Surface, x: number, y: number, w: number, h: number, p: Palette): void {
  s.rect(x, y, w, h, p.accent);
  s.clip(x, y, w, h, () => {
    let d = '';
    for (let a = -h; a < w + h; a += h * 2) d += `M${a.toFixed(1)} ${h} L${(a + h).toFixed(1)} 0 L${(a + 2 * h).toFixed(1)} 0 L${(a + h).toFixed(1)} ${h} Z `;
    s.path(d.trim(), { x, y, fill: p.deep });
  });
}

function aerial(s: Surface, w: number, h: number, p: Palette, unit: number): void {
  s.clip(0, 0, w, h, () => {
    const from: [number, number] = [w * 0.6, h * 1.25];
    const to: [number, number] = [w * 1.02, -h * 0.1];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const [dx, dy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
    const side = unit * 1.5;
    for (const k of [-side, side]) line(s, from[0] - dy * k, from[1] + dx * k, to[0] - dy * k, to[1] + dx * k, p.mid, unit * 0.32);
    for (let a = 0; a < length; a += unit * 1.25) line(s, from[0] + dx * a - dy * side, from[1] + dy * a + dx * side, from[0] + dx * a + dy * side, from[1] + dy * a - dx * side, p.mid, unit * 0.2);
  });
}

const flag =
  (s: Surface) =>
  (x: number, middle: number, status: Status, size: number): number => {
    s.path('M0 0 L10 5 L0 10 Z', { x, y: middle - size * 0.36, scale: size * 0.072, fill: STATUS_COLOR[status] });
    return size;
  };

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const m = 24;
  const block = 98;
  const open = (first: boolean): Area => {
    if (first) {
      s.rect(0, 0, W, 86, p.ink);
      aerial(s, W, 86, p, 13);
      stripes(s, 0, 86, W, 8, p);
      seal(s, c.look.seal, r.key, p, m, 9, 68);
      const size = t.shrink(r.name, 'title', 30, W * 0.62, 14);
      s.text(r.name, m + 82, 43, { font: 'title', size, color: p.onInk });
      s.text(t.fit(r.title, 'label', 14, W * 0.5), m + 83, 63, { font: 'label', size: 14, color: p.accent });
      factRow(c, facts(r), m + block + 12, 111, { label: 9, value: 13, drop: 15, gap: 40, labelColor: p.muted, valueColor: p.text });
      return { left: m + block + 12, right: W - m + 6, top: 134, bottom: H - 32 };
    }
    s.rect(0, 0, W, 28, p.ink);
    stripes(s, 0, 28, W, 4, p);
    s.text(`${r.name}, continued`, m, 19, { font: 'title', size: 13, color: p.onInk });
    s.text(r.title, W - m, 19, { font: 'label', size: 10.5, color: p.accent, align: 'right' });
    return { left: m + block + 12, right: W - m + 6, top: 40, bottom: H - 32 };
  };
  await table(c, {
    open,
    size: 8.2,
    leading: 9.3,
    pad: 3,
    gap: 8,
    skip: r.key === 'law' ? [] : ['rank'],
    headFont: 'strong',
    headSize: 8,
    headColor: p.ink,
    section: { height: 3, draw: (a, y) => s.rect(m, y, a.right - m - 6, 1.6, p.ink) },
    row: (a, y, h) => s.rect(a.left - 6, y + h - 0.5, a.right - a.left, 0.5, p.rule),
    status: flag(s),
    sectionEnd: (_, from, to, section, again) => {
      const h = Math.max(to - from, 14);
      s.rect(m, from, block, h, p.ink);
      const most = Math.max(1, Math.floor((h - 4) / 12));
      const wrap = (text: string): string[] => t.wrap(text, 'title', 11, block - 16, 3);
      const longer = again ? wrap(`${section.title}, continued`) : [];
      const lines = longer.length && longer.length <= most ? longer : wrap(section.title).slice(0, most);
      lines.forEach((text, i) => s.text(text, m + 9, from + 14 + i * 11.6, { font: 'title', size: 11, color: p.onInk }));
      const y = from + 14 + lines.length * 11.6;
      if (h > y - from + 4) s.text(filled(section), m + 9, y - 0.4, { font: 'label', size: 8.6, color: p.onInkSoft });
      if (h > y - from + 20) insignia(s, section.level, section.depth, 'star', m + 9, y + 14, 11, p.accent);
    },
    sectionGap: 5,
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c, c.W / 2 + 50);
  footer(c, 24, c.W - 24, c.H - 13, page, count, c.p.muted, 8);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const m = 44;
  s.rect(0, 0, W, 230, p.ink);
  aerial(s, W, 230, p, 34);
  stripes(s, 0, 230, W, 26, p);
  seal(s, c.look.seal, r.key, p, m, 20, 192);
  s.text(r.name, m + 226, 116, { font: 'title', size: t.shrink(r.name, 'title', 84, W * 0.64, 40), color: p.onInk });
  s.text(t.fit(r.title, 'label', 40, W * 0.6), m + 228, 172, { font: 'label', size: 40, color: p.accent });
  if (r.sample) {
    s.rect(W - m - 200, 30, 200, 56, p.accent);
    s.text('SAMPLE', W - m - 100, 71, { font: 'title', size: 40, color: p.ink, align: 'center' });
  }
  factRow(c, facts(r), m + 8, 302, { label: 26, value: 38, drop: 40, gap: 90, labelColor: p.muted, valueColor: p.text });
  await c.pacer.breathe();

  const side = 284;
  const gap = 34;
  const inner = W - 2 * m - side - 28;
  const column = (inner - gap) / 2;
  const rowH = 45;
  const { list, hidden } = blocks(r, c.most);
  let y = 378;
  const look: CellLook = { size: 22, text: p.text, soft: p.muted, status: STATUS_COLOR, mark: flag(s), gap: 14 };
  const wide = await previewCols(c, 0, column, look);
  for (const b of list) {
    const places: (Person | null)[] = [...b.people, ...(b.vacant ? [null] : [])];
    const rows = Math.ceil(places.length / 2);
    const lines = t.wrap(b.section.title, 'title', 33, side - 40, 3);
    const h = Math.max(rows * rowH, 60 + lines.length * 36);
    s.rect(m, y, side, h, p.ink);
    lines.forEach((text, i) => s.text(text, m + 22, y + 42 + i * 36, { font: 'title', size: 33, color: p.onInk }));
    const under = y + 42 + lines.length * 36 - 4;
    s.text(filled(b.section), m + 22, under, { font: 'label', size: 25, color: p.onInkSoft });
    if (h > under - y + 44) insignia(s, b.section.level, b.section.depth, 'star', m + 22, under + 40, 30, p.accent);
    s.rect(m + side, y, W - 2 * m - side, 4, p.ink);
    for (const [i, one] of places.entries()) {
      const x = m + side + 28 + (i >= rows ? column + gap : 0);
      const at = y + 4 + (i % rows) * rowH;
      const cols = wide.map((k) => ({ ...k, x: k.x + x }));
      if (one) person(c, cols, one, at + 30, look);
      else s.text(vacantText(b.vacant), cols[r.preview.indexOf('name')]!.x, at + 30, { size: 23, color: p.muted });
      if (i % rows < rows - 1) s.rect(x, at + rowH - 3, column, 1, p.rule);
      await c.pacer.breathe();
    }
    y += h + 12;
  }
  if (hidden) {
    s.text(hiddenText(hidden), m, y + 30, { font: 'strong', size: 26, color: p.text });
    y += 48;
  }
  stripes(s, 0, y + 14, W, 12, p);
  s.text(notice(r), m, y + 66, { font: r.sample ? 'strong' : 'body', size: 24, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Download Excel or Download PDF', W - m, y + 66, { size: 24, color: p.muted, align: 'right' });
  s.height = y + 92;
}
