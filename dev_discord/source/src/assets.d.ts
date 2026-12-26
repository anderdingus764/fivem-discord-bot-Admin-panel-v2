declare module '*.ttf' {
  const packed: string;
  export default packed;
}

declare module '*.wasm' {
  const packed: string;
  export default packed;
}

declare module 'fontkit' {
  export interface GlyphPath {
    commands: { command: 'moveTo' | 'lineTo' | 'quadraticCurveTo' | 'bezierCurveTo' | 'closePath'; args: number[] }[];
  }
  export interface Glyph {
    id: number;
    path: GlyphPath;
  }
  export interface Run {
    glyphs: Glyph[];
    positions: { xAdvance: number; xOffset: number; yOffset: number }[];
    advanceWidth: number;
  }
  export interface Font {
    unitsPerEm: number;
    hasGlyphForCodePoint(code: number): boolean;
    layout(text: string, features?: Record<string, boolean>): Run;
  }
  export function create(data: Uint8Array): Font;
}

declare module 'pdfkit' {
  import type { EventEmitter } from 'node:events';
  export default class PDFDocument extends EventEmitter {
    constructor(options: Record<string, unknown>);
    [method: string]: any;
  }
}