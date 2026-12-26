import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { insignia, line, seal, STATUS_COLOR } from '../draw/marks';
import { blocks, dotStatus, factRow, filled, footer, halves, heading, hiddenText, person, pngDot, previewCols, table, vacantText, watermark, type Area, type Block, type CellLook, type PdfCtx, type PngCtx } from '../draw/table';
import { facts, notice } from '../model';

function streets(s: Surface, w: number, h: number, unit: number, p: Palette): void {
  const across = [1.4, 2.2, 1, 1.8, 2.6, 1.2, 1.6, 2.4, 1, 2];
  const down = [1, 1.5, 0.8, 1.3, 1.1];
  s.clip(0, 0, w, h, () => {
    let left = 0;
    for (let i = 0; left < w; i++) {
      left += across[i % across.length]! * unit;
      s.rect(left, 0, unit * 0.07, h, p.deep);
    }
    let top = 0;
    for (let i = 0; top < h; i++) {
      top += down[i % down.length]! * unit;
      s.rect(0, top, w, unit * 0.07, p.deep);
    }
    line(s, w * 0.77, h * 1.1, w * 0.77 + w * 0.3, -h * 0.4, p.mid, unit * 0.16);
  });
}

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const m = 28;
  const open = (first: boolean): Area => {
    const area = { left: m, right: W - m + 8, top: 46, bottom: H - 32 };
    if (first) {
      const band = 92;
      s.rect(0, 0, W, band, p.ink);
      streets(s, W, band, 26, p);
      s.rect(0, band, W, 2.4, p.accent);
      seal(s, c.look.seal, r.key, p, m, 16, 92);
      const size = t.shrink(r.name, 'title', 31, W - 2 * m - 112, 15);
      s.text(r.name, m + 108, 48, { font: 'title', size, color: p.onInk });
      s.text(t.fit(r.title, 'label', 15, W - 2 * m - 112), m + 109, 69, { font: 'label', size: 15, color: p.accent });
      factRow(c, facts(r), m + 109, 109, { label: 9, value: 12.5, drop: 15, gap: 34, labelColor: p.muted, valueColor: p.text });
      area.top = 138;
    } else {
      s.rect(0, 0, W, 34, p.ink);
      streets(s, W, 34, 26, p);
      s.rect(0, 34, W, 1.8, p.accent);
      const wide = s.text(t.fit(r.name, 'title', 15, W * 0.6), m, 22.5, { font: 'title', size: 15, color: p.onInk });
      s.text(`${r.title}, continued`, m + wide + 10, 22.5, { font: 'label', size: 12, color: p.accent });
    }
    return area;
  };
  await table(c, {
    open,
    headSize: 8.4,
    headBack: (_, y, h) => s.rect(m - 6, y, W - 2 * (m - 6), h, p.tint),
    section: {
      height: 19,
      draw: (_, y, section, again) => {
        const wide = insignia(s, section.level, section.depth, 'diamond', m, y + 13.4, 10, p.accentDark);
        const x = m + (wide ? wide + 7 : 0);
        const name = s.text(heading(section, again), x, y + 13.4, { font: 'title', size: 12.5, color: p.ink });
        s.text(filled(section), x + name + 9, y + 13.2, { font: 'label', size: 9.6, color: p.muted });
        s.rect(m - 6, y + 18, W - 2 * (m - 6), 1.1, p.ink);
      },
    },
    row: (_, y, h) => s.rect(m - 6, y + h - 0.5, W - 2 * (m - 6), 0.5, p.rule),
    status: dotStatus(s),
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c);
  footer(c, 28, c.W - 28, c.H - 14, page, count);
};

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const width = s.width;
  const m = 56;
  const gap = 56;
  const column = (width - 2 * m - gap) / 2;
  const rowH = 43;
  const headH = 58;
  const band = 232;
  s.rect(0, 0, width, band, p.ink);
  streets(s, width, band, 58, p);
  s.rect(0, band, width, 6, p.accent);
  seal(s, c.look.seal, r.key, p, m, 42, 222);
  const room = width - 2 * m - 262 - (r.sample ? 210 : 0);
  s.text(r.name, m + 256, 122, { font: 'title', size: t.shrink(r.name, 'title', 82, room, 40), color: p.onInk });
  s.text(t.fit(r.title, 'label', 42, room), m + 258, 178, { font: 'label', size: 42, color: p.accent });
  if (r.sample) {
    s.rect(width - m - 190, 34, 190, 52, p.accent);
    s.text('SAMPLE', width - m - 95, 73, { font: 'title', size: 38, color: p.ink, align: 'center', spacing: 2 });
  }
  factRow(c, facts(r), m + 258, band + 42, { label: 25, value: 34, drop: 38, gap: 72, labelColor: p.muted, valueColor: p.text });
  await c.pacer.breathe();

  const top = band + 122;
  const { list, hidden } = blocks(r, c.most);
  const size = (b: Block): number => headH + rowH * (b.people.length + (b.vacant ? 1 : 0)) + 14;
  const [left, right, tall] = halves(list, size);
  const draw = async (all: Block[], x: number): Promise<void> => {
    const look: CellLook = { size: 23, text: p.text, soft: p.muted, status: STATUS_COLOR, mark: pngDot(s, STATUS_COLOR) };
    const cols = await previewCols(c, x, column, look);
    let y = top;
    for (const b of all) {
      const wide = insignia(s, b.section.level, b.section.depth, 'diamond', x, y + 38, 28, p.accentDark);
      const count = t.measure(filled(b.section), 'label', 25);
      const start = x + (wide ? wide + 16 : 0);
      s.text(t.fit(b.section.title, 'title', 34, x + column - start - count - 20), start, y + 39, { font: 'title', size: 34, color: p.ink });
      s.text(filled(b.section), x + column, y + 38, { font: 'label', size: 25, color: p.muted, align: 'right' });
      s.rect(x, y + 53, column, 3, p.ink);
      y += headH;
      for (const one of b.people) {
        person(c, cols, one, y + 30, look);
        s.rect(x, y + rowH - 1, column, 1, p.rule);
        y += rowH;
        await c.pacer.breathe();
      }
      if (b.vacant) {
        s.text(vacantText(b.vacant), cols[r.preview.indexOf('name')]!.x, y + 30, { size: 23, color: p.muted });
        s.rect(x, y + rowH - 1, column, 1, p.rule);
        y += rowH;
      }
      y += 14;
    }
  };
  await draw(left, m);
  await draw(right, m + column + gap);
  let y = top + tall;
  if (hidden) {
    s.text(hiddenText(hidden), m, y + 28, { font: 'strong', size: 25, color: p.text });
    y += 46;
  }
  s.rect(0, y + 18, width, 56, p.tint);
  s.text(notice(r), m, y + 54, { font: r.sample ? 'strong' : 'body', size: 23, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Download Excel or Download PDF', width - m, y + 54, { size: 23, color: p.muted, align: 'right' });
  s.height = y + 74;
}
