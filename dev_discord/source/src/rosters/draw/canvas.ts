import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { deflate } from 'node:zlib';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import wasm from '@resvg/resvg-wasm/index_bg.wasm';
import type { Glyph } from 'fontkit';
import PDFDocument from 'pdfkit';
import { crc32 } from '../files/zip';
import { PLAIN, unpack, type Face, type FaceName, type Type } from './type';

export class Pacer {
  private from = performance.now();
  longest = 0;

  constructor(private readonly limit = 5) {}

  breathe = async (force = false): Promise<void> => {
    const worked = performance.now() - this.from;
    if (!force && worked < this.limit) return;
    this.longest = Math.max(this.longest, worked);
    await new Promise<void>((resolve) => setImmediate(resolve));
    this.from = performance.now();
  };
}

export interface TextStyle {
  font?: FaceName;
  size?: number;
  color?: string;
  align?: 'left' | 'right' | 'center';
  spacing?: number;
  opacity?: number;
  rotate?: number;
}

export interface PathStyle {
  x?: number;
  y?: number;
  scale?: number;
  fill?: string;
  stroke?: string;
  width?: number;
  opacity?: number;
}

export interface Surface {
  readonly type: Type;
  rect(x: number, y: number, w: number, h: number, fill: string, opacity?: number): void;
  path(d: string, style: PathStyle): void;
  clip(x: number, y: number, w: number, h: number, draw: () => void): void;
  text(value: string, x: number, y: number, style?: TextStyle): number;
}

const n = (v: number): number => Math.round(v * 100) / 100;

export function pathBox(d: string): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x: number | null, y: number | null, r = 0): void => {
    if (x !== null) {
      box[0] = Math.min(box[0], x - r);
      box[2] = Math.max(box[2], x + r);
    }
    if (y !== null) {
      box[1] = Math.min(box[1], y - r);
      box[3] = Math.max(box[3], y + r);
    }
  };
  for (const [, letter, rest] of d.matchAll(/([A-Z])([^A-Z]*)/g)) {
    const v = (rest!.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    if (letter === 'H') v.forEach((x) => add(x, null));
    else if (letter === 'V') v.forEach((y) => add(null, y));
    else if (letter === 'A') for (let i = 0; i + 6 < v.length; i += 7) add(v[i + 5]!, v[i + 6]!, 2 * Math.max(v[i]!, v[i + 1]!));
    else for (let i = 0; i + 1 < v.length; i += 2) add(v[i]!, v[i + 1]!);
  }
  return box;
}

interface Op {
  top: number;
  bottom: number;
  svg: string;
  clip: number;
}

let ready: Promise<void> | null = null;
export const startRenderer = (): Promise<void> => {
  ready ??= unpack(wasm)
    .then((data) => initWasm(data))
    .catch((error) => {
      ready = null;
      throw error;
    });
  return ready;
};

const outlines = new WeakMap<Glyph, { letter: string; args: number[] }[]>();
const LETTERS = { moveTo: 'M', lineTo: 'L', quadraticCurveTo: 'Q', bezierCurveTo: 'C', closePath: 'Z' } as const;

function outline(glyph: Glyph): { letter: string; args: number[] }[] {
  let known = outlines.get(glyph);
  if (!known) {
    known = glyph.path.commands.map((c) => ({ letter: LETTERS[c.command], args: c.args }));
    outlines.set(glyph, known);
  }
  return known;
}

function letters(face: Face, glyph: Glyph, x: number, y: number, size: number): string {
  const scale = size / face.font.unitsPerEm;
  let d = '';
  for (const { letter, args } of outline(glyph)) {
    d += letter;
    for (let i = 0; i < args.length; i += 2) d += `${i ? ' ' : ''}${n(x + args[i]! * scale)} ${n(y - args[i + 1]! * scale)}`;
  }
  return d;
}

export class PngSurface implements Surface {
  height = 0;
  private readonly under: Op[] = [];
  private readonly over: Op[] = [];
  private readonly clips: string[] = [''];
  private clipTo = 0;
  private below = false;

  constructor(readonly type: Type, readonly width: number, readonly background: string | null) {}

  private add(top: number, bottom: number, svg: string): void {
    (this.below ? this.under : this.over).push({ top, bottom, svg, clip: this.clipTo });
  }

  beneath(draw: () => void): void {
    this.below = true;
    draw();
    this.below = false;
  }

  rect(x: number, y: number, w: number, h: number, fill: string, opacity = 1): void {
    if (w <= 0 || h <= 0) return;
    this.add(y, y + h, `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}"${opacity === 1 ? '' : ` fill-opacity="${opacity}"`}/>`);
  }

  path(d: string, { x = 0, y = 0, scale = 1, fill = 'none', stroke = 'none', width = 1, opacity = 1 }: PathStyle): void {
    const box = pathBox(d);
    const spare = stroke === 'none' ? 0 : width * scale;
    this.add(
      y + box[1] * scale - spare,
      y + box[3] * scale + spare,
      `<path d="${d}" transform="translate(${n(x)} ${n(y)}) scale(${Math.round(scale * 10_000) / 10_000})" fill="${fill}"${stroke === 'none' ? '' : ` stroke="${stroke}" stroke-width="${width}"`}${opacity === 1 ? '' : ` opacity="${opacity}"`}/>`,
    );
  }

  clip(x: number, y: number, w: number, h: number, draw: () => void): void {
    const before = this.clipTo;
    this.clipTo = this.clips.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"/>`) - 1;
    draw();
    this.clipTo = before;
  }

  text(value: string, x: number, y: number, { font = 'body', size = 10, color = '#000000', align = 'left', spacing = 0, opacity = 1, rotate = 0 }: TextStyle = {}): number {
    const run = this.type.run(value, font);
    const wide = run.width * size + spacing * run.count;
    let left = align === 'right' ? x - wide : align === 'center' ? x - wide / 2 : x;
    let d = '';
    for (const piece of run.pieces) {
      piece.glyphs.forEach((glyph, i) => {
        d += letters(piece.face, glyph, left + piece.offsets[i]![0] * size, y - piece.offsets[i]![1] * size, size);
        left += piece.advances[i]! * size + spacing;
      });
    }
    if (!d) return wide;
    const reach = rotate ? wide + size : 0;
    this.add(y - size * 1.2 - reach, y + size * 0.4 + reach, `<path d="${d}" fill="${color}"${opacity === 1 ? '' : ` opacity="${opacity}"`}${rotate ? ` transform="rotate(${rotate} ${n(x)} ${n(y)})"` : ''}/>`);
    return wide;
  }

  private piece(from: number, to: number): string {
    const used = new Set<number>();
    const body: string[] = [];
    let open = 0;
    for (const op of [...this.under, ...this.over]) {
      if (op.bottom < from || op.top > to) continue;
      if (op.clip !== open) {
        if (open) body.push('</g>');
        if (op.clip) body.push(`<g clip-path="url(#c${op.clip})">`);
        open = op.clip;
        if (open) used.add(open);
      }
      body.push(op.svg);
    }
    if (open) body.push('</g>');
    const clips = [...used].map((id) => `<clipPath id="c${id}">${this.clips[id]}</clipPath>`).join('');
    const paper = this.background ? `<rect y="${from}" width="${this.width}" height="${to - from}" fill="${this.background}"/>` : '';
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${this.width}" height="${to - from}" viewBox="0 ${from} ${this.width} ${to - from}">${clips ? `<defs>${clips}</defs>` : ''}${paper}${body.join('')}</svg>`;
  }

  small(): Buffer {
    const picture = new Resvg(this.piece(0, Math.round(this.height)));
    const image = picture.render();
    const data = Buffer.from(image.asPng());
    image.free();
    picture.free();
    return data;
  }

  async png(pacer: Pacer, strip = 48): Promise<Buffer> {
    const height = Math.round(this.height);
    const stride = this.width * 3 + 1;
    const lines = Buffer.alloc(stride * height);
    for (let from = 0; from < height; from += strip) {
      const to = Math.min(height, from + strip);
      const svg = this.piece(from, to);
      await pacer.breathe();
      const picture = new Resvg(svg);
      await pacer.breathe();
      const image = picture.render();
      await pacer.breathe();
      const pixels = image.pixels;
      for (let y = 0; y < to - from; y++) {
        let out = (from + y) * stride + 1;
        let at = y * this.width * 4;
        for (let x = 0; x < this.width; x++, at += 4) {
          lines[out++] = pixels[at]!;
          lines[out++] = pixels[at + 1]!;
          lines[out++] = pixels[at + 2]!;
        }
      }
      image.free();
      picture.free();
      await pacer.breathe();
    }
    const packed = await promisify(deflate)(lines, { level: 7 });
    const block = (name: string, data: Buffer): Buffer => {
      const head = Buffer.alloc(8);
      head.writeUInt32BE(data.length, 0);
      head.write(name, 4, 'latin1');
      const tail = Buffer.alloc(4);
      tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
      return Buffer.concat([head, data, tail]);
    };
    const size = Buffer.alloc(13);
    size.writeUInt32BE(this.width, 0);
    size.writeUInt32BE(height, 4);
    size.set([8, 2, 0, 0, 0], 8);
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), block('IHDR', size), block('IDAT', packed), block('IEND', Buffer.alloc(0))]);
  }
}

export class PdfSurface implements Surface {
  readonly doc: PDFDocument;
  private readonly chunks: Buffer[] = [];
  private readonly finished: Promise<Buffer>;

  constructor(readonly type: Type, readonly width: number, readonly height: number, info: Record<string, string>) {
    this.doc = new PDFDocument({ size: [width, height], margin: 0, autoFirstPage: false, bufferPages: true, font: type.faces.body.data, info, lang: 'en', displayTitle: true });
    this.finished = new Promise((resolve, reject) => {
      this.doc.on('data', (c: Buffer) => this.chunks.push(c));
      this.doc.on('end', () => resolve(Buffer.concat(this.chunks)));
      this.doc.on('error', reject);
    });
    for (const face of [...Object.values(type.faces), type.fallback]) this.doc.registerFont(face.file, face.data);
  }

  page(): void {
    this.doc.addPage({ size: [this.width, this.height], margin: 0 });
  }

  rect(x: number, y: number, w: number, h: number, fill: string, opacity = 1): void {
    if (w <= 0 || h <= 0) return;
    if (opacity === 1) this.doc.rect(x, y, w, h).fill(fill);
    else this.doc.save().fillOpacity(opacity).rect(x, y, w, h).fill(fill).restore();
  }

  path(d: string, { x = 0, y = 0, scale = 1, fill = 'none', stroke = 'none', width = 1, opacity = 1 }: PathStyle): void {
    this.doc.save().translate(x, y).scale(scale).opacity(opacity).lineWidth(width).path(d);
    if (fill !== 'none' && stroke !== 'none') this.doc.fillAndStroke(fill, stroke);
    else if (fill !== 'none') this.doc.fill(fill);
    else this.doc.stroke(stroke);
    this.doc.restore();
  }

  clip(x: number, y: number, w: number, h: number, draw: () => void): void {
    this.doc.save().rect(x, y, w, h).clip();
    draw();
    this.doc.restore();
  }

  text(value: string, x: number, y: number, { font = 'body', size = 10, color = '#000000', align = 'left', spacing = 0, opacity = 1, rotate = 0 }: TextStyle = {}): number {
    const run = this.type.run(value, font);
    const wide = run.width * size + spacing * run.count;
    if (!run.count) return 0;
    let left = align === 'right' ? x - wide : align === 'center' ? x - wide / 2 : x;
    this.doc.save();
    if (rotate) this.doc.rotate(rotate, { origin: [x, y] });
    this.doc.fillColor(color, opacity).fontSize(size);
    for (const piece of run.pieces) {
      this.doc.font(piece.face.file).text(piece.text, left, y, { lineBreak: false, baseline: 'alphabetic', characterSpacing: spacing, features: PLAIN });
      left += piece.width * size + spacing * piece.glyphs.length;
    }
    this.doc.restore();
    return wide;
  }

  async prepare(pacer: Pacer): Promise<void> {
    for (const file of new Set(Object.values(this.type.faces).map((face) => face.file))) {
      this.doc.font(file).widthOfString('Ab 1', { features: PLAIN });
      await pacer.breathe();
    }
  }

  async finish(pacer: Pacer, each: (page: number, count: number) => void): Promise<Buffer> {
    const { start, count } = this.doc.bufferedPageRange();
    for (let i = 0; i < count; i++) {
      this.doc.switchToPage(start + i);
      each(i + 1, count);
      await pacer.breathe();
    }
    const fonts = (this.doc as unknown as { _fontFamilies?: Record<string, { finalize?: () => void }> })._fontFamilies ?? {};
    for (const font of new Set(Object.values(fonts))) {
      font.finalize?.();
      await pacer.breathe();
    }
    await pacer.breathe(true);
    this.doc.end();
    return this.finished;
  }
}
