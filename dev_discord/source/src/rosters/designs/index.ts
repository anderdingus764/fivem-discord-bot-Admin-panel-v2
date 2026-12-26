import type { DesignKey } from '../catalog';
import type { PdfCtx, PngCtx } from '../draw/table';
import type { FaceSet } from '../draw/type';
import * as blueprint from './blueprint';
import * as bulletin from './bulletin';
import * as chart from './chart';
import * as dossier from './dossier';
import * as grid from './grid';
import * as ladder from './ladder';
import * as ledger from './ledger';
import * as range from './range';
import * as route from './route';
import * as sidebar from './sidebar';

export interface ExcelLook {
  title: string;
  body: string;
  size: number;
  top: 'band' | 'light' | 'center' | 'boxed' | 'accent';
  head: 'tint' | 'ink' | 'line';
  section: 'line' | 'fill' | 'tint' | 'center' | 'thick';
  rows: 'rule' | 'zebra' | 'grid' | 'clean';
}

export interface Design {
  faces: FaceSet;
  paper: 'paper' | 'ink';
  excel: ExcelLook;
  pdf(c: PdfCtx): Promise<void>;
  pdfPage(c: PdfCtx, page: number, count: number): void;
  png(c: PngCtx): Promise<void>;
}

const excel = (title: string, body: string, size: number, top: ExcelLook['top'], head: ExcelLook['head'], section: ExcelLook['section'], rows: ExcelLook['rows']): ExcelLook => ({ title, body, size, top, head, section, rows });

export const LOOKS: Record<DesignKey, Design> = {
  grid: { ...grid, paper: 'paper', faces: { body: 'barlow400', strong: 'barlow600', label: 'barlowCondensed500', title: 'barlowCondensed700' }, excel: excel('Bahnschrift', 'Calibri', 10, 'band', 'tint', 'line', 'rule') },
  ledger: { ...ledger, paper: 'paper', faces: { body: 'baskerville400', strong: 'baskerville700', label: 'baskervilleItalic', title: 'baskerville700' }, excel: excel('Georgia', 'Georgia', 9, 'center', 'line', 'center', 'grid') },
  sidebar: { ...sidebar, paper: 'paper', faces: { body: 'archivo400', strong: 'archivo600', label: 'archivo400', title: 'archivo800' }, excel: excel('Franklin Gothic Medium', 'Arial', 9, 'accent', 'line', 'fill', 'zebra') },
  dossier: { ...dossier, paper: 'paper', faces: { body: 'plexSans400', strong: 'plexSans600', label: 'plexMono500', title: 'plexSans600' }, excel: excel('Consolas', 'Segoe UI', 9, 'boxed', 'tint', 'fill', 'grid') },
  range: { ...range, paper: 'paper', faces: { body: 'publicSans400', strong: 'publicSans600', label: 'publicSans400', title: 'publicSans800' }, excel: excel('Segoe UI Semibold', 'Segoe UI', 9, 'light', 'line', 'line', 'zebra') },
  route: { ...route, paper: 'paper', faces: { body: 'overpass400', strong: 'overpass700', label: 'overpass400', title: 'overpass700' }, excel: excel('Trebuchet MS', 'Trebuchet MS', 9, 'band', 'ink', 'tint', 'rule') },
  chart: { ...chart, paper: 'paper', faces: { body: 'atkinson400', strong: 'atkinson700', label: 'atkinson400', title: 'atkinson700' }, excel: excel('Verdana', 'Verdana', 9, 'light', 'tint', 'tint', 'rule') },
  ladder: { ...ladder, paper: 'paper', faces: { body: 'zilla400', strong: 'zilla700', label: 'zilla400', title: 'zilla700' }, excel: excel('Rockwell', 'Cambria', 11, 'accent', 'ink', 'thick', 'clean') },
  bulletin: { ...bulletin, paper: 'paper', faces: { body: 'newsreader400', strong: 'newsreader700', label: 'newsreaderItalic', title: 'newsreader700' }, excel: excel('Book Antiqua', 'Cambria', 11, 'center', 'line', 'thick', 'rule') },
  blueprint: { ...blueprint, paper: 'ink', faces: { body: 'chivo400', strong: 'chivo600', label: 'chivo400', title: 'chivo800' }, excel: excel('Century Gothic', 'Arial', 9, 'boxed', 'line', 'center', 'grid') },
};
