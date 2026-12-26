import type { Config } from '../../config/config';
import { LOOKS, type Design } from '../designs';
import { Pacer, PdfSurface, PngSurface, startRenderer } from '../draw/canvas';
import { seal } from '../draw/marks';
import { Type } from '../draw/type';
import { isoDate, notice, showDate, type Person, type Roster } from '../model';
import { paletteOf, type Look } from '../styles';
import { toCsv } from './csv';
import { toXlsx } from './xlsx';

export const FILE_KINDS = ['png', 'pdf', 'xlsx', 'csv'] as const;
export type FileKind = (typeof FILE_KINDS)[number];
export const FILE_LABEL: Record<FileKind, string> = { png: 'Picture', pdf: 'PDF', xlsx: 'Excel', csv: 'CSV' };
export const MAX_BYTES = 8 * 1024 * 1024;

export type FileSettings = Pick<Config['community']['rosters'], 'paper' | 'previewMembers'>;

const PAPER = { letter: [792, 612], a4: [841.89, 595.28] } as const;

function printable(r: Roster, t: Type): Roster {
  const clean = (text: string): string => t.printable(text);
  const person = (p: Person): Person => ({ ...p, name: clean(p.name), rank: clean(p.rank), division: clean(p.division), callsign: clean(p.callsign), certs: p.certs.map(clean), notes: clean(p.notes) });
  const sections = r.sections.map((s) => ({ ...s, title: clean(s.title), people: s.people.map(person), vacant: s.vacant.map((v) => ({ ...v, rank: clean(v.rank) })) }));
  return { ...r, name: clean(r.name), short: clean(r.short), title: clean(r.title), server: t.printable(r.server, 'Community server'), privacy: clean(r.privacy), sections, people: sections.flatMap((s) => s.people) };
}

async function toPdf(r: Roster, design: Design, look: Look, settings: FileSettings, pacer: Pacer): Promise<Buffer> {
  const t = await Type.open(design.faces, pacer.breathe);
  const clean = printable(r, t);
  const [W, H] = PAPER[settings.paper];
  const s = new PdfSurface(t, W, H, { Title: `${r.sample ? 'SAMPLE: ' : ''}${clean.name}, ${clean.title}`, Author: clean.server, Subject: `Issued ${showDate(r.issued)}. ${notice(clean)}` });
  await s.prepare(pacer);
  const c = { s, r: clean, p: paletteOf(look.palette), t, look, pacer, W, H };
  await design.pdf(c);
  return s.finish(pacer, (page, count) => design.pdfPage(c, page, count));
}

async function toPng(r: Roster, design: Design, look: Look, settings: FileSettings, pacer: Pacer): Promise<Buffer> {
  await startRenderer();
  const t = await Type.open(design.faces, pacer.breathe);
  const p = paletteOf(look.palette);
  const s = new PngSurface(t, 1600, design.paper === 'ink' ? p.ink : p.paper);
  await design.png({ s, r: printable(r, t), p, t, look, pacer, most: settings.previewMembers });
  return s.png(pacer);
}

export async function sealPicture(r: Roster, look: Look, design: Design, pacer: Pacer): Promise<Buffer | null> {
  try {
    await startRenderer();
    const t = await Type.open(design.faces, pacer.breathe);
    const s = new PngSurface(t, 294, null);
    seal(s, look.seal, r.key, paletteOf(look.palette), 0, 0, 294);
    s.height = 294;
    return s.small();
  } catch {
    return null;
  }
}

export async function makeFile(kind: FileKind, r: Roster, look: Look, settings: FileSettings, pacer = new Pacer()): Promise<Buffer> {
  const design = LOOKS[look.design];
  let data: Buffer;
  if (kind === 'pdf') data = await toPdf(r, design, look, settings, pacer);
  else if (kind === 'png') data = await toPng(r, design, look, settings, pacer);
  else if (kind === 'csv') data = await toCsv(r, pacer.breathe);
  else data = await toXlsx(r, paletteOf(look.palette), design.excel, settings.paper, await sealPicture(r, look, design, pacer), pacer.breathe);
  if (data.length > MAX_BYTES) throw new Error(`The file is ${Math.round(data.length / 1024 / 1024)} MB, more than Discord takes from every server`);
  return data;
}

export function fileName(r: Roster, kind: FileKind): string {
  const short = r.short.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || r.key;
  return `${short}-roster-${r.sample ? 'SAMPLE-' : ''}${isoDate(r.issued)}.${kind}`;
}
