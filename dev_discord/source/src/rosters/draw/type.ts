import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';
import { create, type Font, type Glyph } from 'fontkit';
import { FONT_FILES, type FontFile } from './fonts';

export const PLAIN = { liga: false, clig: false, dlig: false, calt: false };
export const unpack = async (packed: string): Promise<Buffer> => promisify(brotliDecompress)(Buffer.from(packed, 'base64'));

export type FaceName = 'body' | 'strong' | 'label' | 'title';
export type FaceSet = Record<FaceName, FontFile>;
const FALLBACK: FontFile = 'noto500';

export interface Face {
  file: FontFile;
  data: Buffer;
  font: Font;
}

export interface Piece {
  face: Face;
  text: string;
  glyphs: Glyph[];
  advances: number[];
  offsets: [number, number][];
  width: number;
}

export interface TextRun {
  pieces: Piece[];
  width: number;
  count: number;
}

export const UNPRINTABLE = 'See Excel file';

const opened = new Map<FontFile, Promise<Face>>();

function openFont(file: FontFile): Promise<Face> {
  const known = opened.get(file);
  if (known) return known;
  const face = unpack(FONT_FILES[file]).then((data) => ({ file, data, font: create(data) }));
  opened.set(file, face);
  face.catch(() => opened.delete(file));
  return face;
}

export const forgetFonts = (): void => opened.clear();

export class Type {
  private readonly cache = new Map<string, TextRun>();

  private constructor(readonly faces: Record<FaceName, Face>, readonly fallback: Face) {}

  static async open(set: FaceSet, breathe: () => Promise<void>): Promise<Type> {
    const loaded = new Map<FontFile, Face>();
    for (const file of new Set([...Object.values(set), FALLBACK])) {
      const face = await openFont(file);
      loaded.set(file, face);
      await breathe();
      if (file !== FALLBACK) face.font.layout('Ab 1', PLAIN);
      await breathe();
    }
    const faces = Object.fromEntries(Object.entries(set).map(([name, file]) => [name, loaded.get(file)!])) as Record<FaceName, Face>;
    return new Type(faces, loaded.get(FALLBACK)!);
  }

  private faceFor(char: string, face: Face): Face | null {
    const code = char.codePointAt(0)!;
    if (face.font.hasGlyphForCodePoint(code)) return face;
    return this.fallback.font.hasGlyphForCodePoint(code) ? this.fallback : null;
  }

  printable(text: string, empty = UNPRINTABLE): string {
    if (!text) return '';
    const kept = [...text.normalize('NFKC')].filter((c) => this.faceFor(c, this.faces.body) !== null).join('').replace(/\s+/g, ' ').trim();
    return kept || empty;
  }

  run(text: string, name: FaceName): TextRun {
    const key = `${name}|${text}`;
    const known = this.cache.get(key);
    if (known) return known;
    const parts: { face: Face; text: string }[] = [];
    for (const char of text) {
      const face = this.faceFor(char, this.faces[name]);
      if (!face) continue;
      const last = parts.at(-1);
      if (last?.face === face) last.text += char;
      else parts.push({ face, text: char });
    }
    const pieces = parts.map(({ face, text: t }): Piece => {
      const run = face.font.layout(t, PLAIN);
      const em = face.font.unitsPerEm;
      return {
        face,
        text: t,
        glyphs: run.glyphs,
        advances: run.positions.map((p) => p.xAdvance / em),
        offsets: run.positions.map((p) => [p.xOffset / em, p.yOffset / em]),
        width: run.advanceWidth / em,
      };
    });
    const made = { pieces, width: pieces.reduce((w, p) => w + p.width, 0), count: pieces.reduce((n, p) => n + p.glyphs.length, 0) };
    if (this.cache.size > 6000) this.cache.clear();
    this.cache.set(key, made);
    return made;
  }

  measure(text: string, name: FaceName, size: number, spacing = 0): number {
    const run = this.run(text, name);
    return run.width * size + spacing * run.count;
  }

  fit(text: string, name: FaceName, size: number, width: number): string {
    if (this.measure(text, name, size) <= width) return text;
    const letters = [...text];
    let low = 0;
    let high = letters.length;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.measure(`${letters.slice(0, middle).join('').trimEnd()}…`, name, size) <= width) low = middle;
      else high = middle - 1;
    }
    return `${letters.slice(0, low).join('').trimEnd()}…`;
  }

  shrink(text: string, name: FaceName, size: number, width: number, least: number): number {
    const wide = this.measure(text, name, size);
    return wide <= width ? size : Math.max(least, (size * width) / wide);
  }

  squeeze(text: string, name: FaceName, size: number, width: number, least = 0.8): [text: string, size: number] {
    const small = this.shrink(text, name, size, width, size * least);
    return [this.fit(text, name, small, width + 0.01), small];
  }

  wrap(text: string, name: FaceName, size: number, width: number, maxLines: number): string[] {
    if (this.measure(text, name, size) <= width) return [text];
    const lines = [''];
    for (const piece of text.split(/(?<=[ -])/)) {
      const last = lines[lines.length - 1]!;
      const joined = last + piece;
      if (last === '' || this.measure(joined.trimEnd(), name, size) <= width) lines[lines.length - 1] = joined;
      else lines.push(piece);
    }
    const kept = lines.slice(0, maxLines).map((l) => l.trimEnd());
    if (lines.length > maxLines) kept[maxLines - 1] = `${kept[maxLines - 1]!.replace(/[,\s]+$/, '')}…`;
    return kept.map((l) => this.fit(l, name, size, width));
  }
}
