import type { Palette } from '../catalog';
import type { Surface } from '../draw/canvas';
import { box, curve, line, seal, STATUS_COLOR } from '../draw/marks';
import { blocks, filled, footer, heading, hiddenText, person, previewCols, table, vacantText, watermark, type Area, type CellLook, type PdfCtx, type PngCtx } from '../draw/table';
import { facts, notice, type ColumnKey } from '../model';

function waves(s: Surface, x: number, y: number, w: number, h: number, p: Palette, unit: number): void {
  s.clip(x, y, w, h, () => {
    for (let k = 0; k < 9; k++) {
      const points: [number, number][] = [];
      for (let i = 0; i <= 90; i++) {
        const a = (i / 90) * w;
        points.push([a, h / 2 + Math.sin(a / (unit * 1.7) + (k * Math.PI) / 9) * (h * 0.42) * Math.cos((k * Math.PI) / 9 + a / (unit * 9))]);
      }
      s.path(curve(points), { x, y, stroke: p.rule, width: unit * 0.045 });
    }
  });
}

const sentence = (list: [string, string][]): string => list.map(([label, value]) => `${label}: ${value}`).join('      ');

export async function pdf(c: PdfCtx): Promise<void> {
  const { s, r, p, t, W, H } = c;
  const m = 24;
  let cols: { x: number }[] = [];
  const open = (first: boolean): Area => {
    box(s, m - 6, m - 6, W - 2 * (m - 6), H - 2 * (m - 6), p.ink, 1.5);
    box(s, m - 2.5, m - 2.5, W - 2 * (m - 2.5), H - 2 * (m - 2.5), p.ink, 0.5);
    const area = { left: m + 8, right: W - m - 2, top: m + 24, bottom: H - m - 18 };
    if (first) {
      waves(s, m + 6, m + 8, W / 2 - 60 - m, 50, p, 11);
      waves(s, W / 2 + 54, m + 8, W / 2 - 60 - m, 50, p, 11);
      seal(s, c.look.seal, r.key, p, W / 2 - 33, m + 1, 66);
      s.text(r.name, W / 2, m + 88, { font: 'title', size: t.shrink(r.name, 'title', 22, W - 2 * m - 60, 12), color: p.ink, align: 'center' });
      s.text(r.title, W / 2, m + 103, { font: 'label', size: 10.5, color: p.accentDark, align: 'center' });
      s.text(sentence(facts(r)), W / 2, m + 119, { size: 8, color: p.text, align: 'center' });
      area.top = m + 128;
    } else {
      s.text(r.name, W / 2, m + 14, { font: 'title', size: 11, color: p.ink, align: 'center' });
      s.text(`${r.title}, continued`, W - m - 10, m + 14, { font: 'label', size: 8.4, color: p.accentDark, align: 'right' });
    }
    return area;
  };
  await table(c, {
    open,
    size: 7.2,
    leading: 9,
    pad: 2.9,
    gap: 9,
    headFont: 'label',
    headSize: 7.6,
    headColor: p.ink,
    headBack: (_, y, h, placed) => {
      cols = placed;
      s.rect(m - 2.5, y - 1.4, W - 2 * (m - 2.5), 0.9, p.ink);
      s.rect(m - 2.5, y + 0.4, W - 2 * (m - 2.5), 0.4, p.ink);
      s.rect(m - 2.5, y + h + 0.6, W - 2 * (m - 2.5), 0.9, p.ink);
    },
    section: {
      height: 20,
      draw: (_, y, section, again) => {
        const text = `${heading(section, again)}`;
        const count = filled(section);
        const wide = t.measure(text, 'strong', 9.4) + 8 + t.measure(count, 'label', 8);
        const x = W / 2 - wide / 2;
        const name = s.text(text, x, y + 13.6, { font: 'strong', size: 9.4, color: p.ink });
        s.text(count, x + name + 8, y + 13.6, { font: 'label', size: 8, color: p.muted });
        for (const [from, to] of [[m + 8, x - 12], [x + wide + 12, W - m - 8]] as const) {
          s.rect(from, y + 9.6, to - from, 0.5, p.accentDark);
          s.rect(from, y + 11.4, to - from, 0.5, p.accentDark);
        }
      },
    },
    row: (_, y, h) => {
      s.rect(m - 2.5, y + h - 0.35, W - 2 * (m - 2.5), 0.35, p.rule);
      cols.slice(1).forEach((k) => s.rect(k.x - 5, y, 0.35, h, p.rule));
    },
    sectionGap: 2,
  });
}

export const pdfPage = (c: PdfCtx, page: number, count: number): void => {
  watermark(c);
  footer(c, 34, c.W - 34, c.H - 26, page, count, c.p.muted, 7);
};

const HIDE: ColumnKey[] = ['certs', 'notes', 'promoted', 'total', 'rank', 'department'];

export async function png(c: PngCtx): Promise<void> {
  const { s, r, p, t } = c;
  const W = s.width;
  const m = 60;
  waves(s, m + 20, m + 16, W / 2 - 170 - m, 150, p, 34);
  waves(s, W / 2 + 150, m + 16, W / 2 - 170 - m, 150, p, 34);
  seal(s, c.look.seal, r.key, p, W / 2 - 96, m - 4, 192);
  s.text(r.name, W / 2, 316, { font: 'title', size: t.shrink(r.name, 'title', 62, W - 2 * m - 80, 30), color: p.ink, align: 'center' });
  s.text(r.sample ? `${r.title}, SAMPLE` : r.title, W / 2, 364, { font: 'label', size: 32, color: p.accentDark, align: 'center' });
  s.text(sentence(facts(r)), W / 2, 416, { size: 24, color: p.text, align: 'center' });
  await c.pacer.breathe();

  const keys = r.key === 'law' ? r.columns.map((x) => x.key).filter((k) => !['certs', 'notes', 'promoted', 'total', 'joined', 'department'].includes(k)) : r.columns.map((x) => x.key).filter((k) => !HIDE.includes(k) || (r.key === 'staff' && k === 'total'));
  const look: CellLook = { size: 21, text: p.text, soft: p.text, status: STATUS_COLOR, gap: 28 };
  const cols = await previewCols(c, m + 26, W - 2 * m - 52, look, keys, 23);
  let y = 446;
  s.rect(m, y, W - 2 * m, 3, p.ink);
  s.rect(m, y + 7, W - 2 * m, 1, p.ink);
  cols.forEach((k, i) => s.text(t.fit(r.columns.find((x) => x.key === k.key)!.label, 'label', 23, i === cols.length - 1 ? k.w + 20 : k.w - 12), k.x, y + 40, { font: 'label', size: 23, color: p.ink }));
  s.rect(m, y + 54, W - 2 * m, 3, p.ink);
  y += 57;
  const { list, hidden } = blocks(r, c.most);
  for (const b of list) {
    const count = filled(b.section);
    const wide = t.measure(b.section.title, 'strong', 28) + 18 + t.measure(count, 'label', 23);
    const x = W / 2 - wide / 2;
    s.beneath(() => s.rect(m, y, W - 2 * m, 62, p.paper));
    const name = s.text(b.section.title, x, y + 41, { font: 'strong', size: 28, color: p.ink });
    s.text(count, x + name + 18, y + 41, { font: 'label', size: 23, color: p.muted });
    for (const [a, z] of [[m + 26, x - 30], [x + wide + 30, W - m - 26]] as const) {
      s.rect(a, y + 29, z - a, 1.5, p.accentDark);
      s.rect(a, y + 35, z - a, 1.5, p.accentDark);
    }
    y += 62;
    const start = y;
    for (const one of b.people) {
      person(c, cols, one, y + 27, look);
      s.rect(m, y + 39, W - 2 * m, 1, p.rule);
      y += 40;
      await c.pacer.breathe();
    }
    if (b.vacant) {
      s.text(vacantText(b.vacant), cols[keys.indexOf('name')]!.x, y + 27, { font: 'label', size: 22, color: p.muted });
      s.rect(m, y + 39, W - 2 * m, 1, p.rule);
      y += 40;
    }
    cols.slice(1).forEach((k) => line(s, k.x - 14, start, k.x - 14, y, p.rule, 1));
  }
  y += 20;
  if (hidden) {
    s.text(hiddenText(hidden), W / 2, y + 26, { font: 'strong', size: 23, color: p.text, align: 'center' });
    y += 44;
  }
  s.text(notice(r), m + 26, y + 34, { font: r.sample ? 'strong' : 'label', size: 21, color: r.sample ? p.accentDark : p.muted });
  s.text('Full details: Download Excel or Download PDF', W - m - 26, y + 34, { font: 'label', size: 21, color: p.muted, align: 'right' });
  y += 56;
  s.height = y + m - 30;
  box(s, 26, 26, W - 52, s.height - 52, p.ink, 5);
  box(s, 38, 38, W - 76, s.height - 76, p.ink, 1.5);
}
