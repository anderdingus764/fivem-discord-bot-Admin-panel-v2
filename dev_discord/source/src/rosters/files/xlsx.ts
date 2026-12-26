import type { Palette } from '../catalog';
import type { ExcelLook } from '../designs';
import { STATUS_COLOR, STATUS_TINT } from '../draw/marks';
import { cell as cellOf, isoDate, manned, NOT_RECORDED, notice, showDate, showHours, STATUSES, strength, vacancies, VACANT, type ColumnKey, type Roster } from '../model';
import { risky } from './csv';
import { zip } from './zip';

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';

const esc = (s: string): string =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const argb = (hex: string): string => `FF${hex.slice(1)}`;
const letter = (i: number): string => String.fromCharCode(65 + i);

interface Look {
  size?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  face?: string;
  fill?: string | null;
  under?: [style: string, color: string] | null;
  over?: [style: string, color: string] | null;
  sides?: string | null;
  h?: string | null;
  v?: string;
  wrap?: boolean;
  indent?: number;
  format?: string | null;
  literal?: boolean;
}

interface XCell {
  value: string | number;
  style: number;
  formula?: string;
}

class Styles {
  private readonly fonts: string[] = [];
  private readonly fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  private readonly borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  private readonly formats = new Map<string, number>();
  private readonly xfs: string[] = [];
  private readonly dxfs: string[] = [];

  constructor(private readonly face: string, private readonly size: number, private readonly text: string) {
    this.xfs.push('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');
    this.get({});
  }

  private add(list: string[], value: string): number {
    const at = list.indexOf(value);
    return at >= 0 ? at : list.push(value) - 1;
  }

  get({ size = this.size, color = this.text, bold = false, italic = false, face = this.face, fill = null, under = null, over = null, sides = null, h = null, v = 'center', wrap = false, indent = 0, format = null, literal = false }: Look): number {
    const font = this.add(this.fonts, `<font>${bold ? '<b/>' : ''}${italic ? '<i/>' : ''}<sz val="${size}"/><color rgb="${argb(color)}"/><name val="${face}"/><family val="2"/></font>`);
    const paint = fill ? this.add(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="${argb(fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const edge = (tag: string, e: [string, string] | null): string => (e ? `<${tag} style="${e[0]}"><color rgb="${argb(e[1])}"/></${tag}>` : `<${tag}/>`);
    const side = sides ? (['thin', sides] as [string, string]) : null;
    const border = under || over || side ? this.add(this.borders, `<border>${edge('left', side)}${edge('right', side)}${edge('top', over)}${edge('bottom', under)}<diagonal/></border>`) : 0;
    let id = 0;
    if (format) {
      if (!this.formats.has(format)) this.formats.set(format, 164 + this.formats.size);
      id = this.formats.get(format)!;
    }
    const align = `<alignment${h ? ` horizontal="${h}"` : ''} vertical="${v}"${wrap ? ' wrapText="1"' : ''}${indent ? ` indent="${indent}"` : ''}/>`;
    return this.add(
      this.xfs,
      `<xf numFmtId="${id}" fontId="${font}" fillId="${paint}" borderId="${border}" xfId="0"${id ? ' applyNumberFormat="1"' : ''} applyFont="1"${paint ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''} applyAlignment="1"${literal ? ' quotePrefix="1"' : ''}>${align}</xf>`,
    );
  }

  tint(color: string, fill: string): number {
    return this.dxfs.push(`<dxf><font><b/><color rgb="${argb(color)}"/></font><fill><patternFill patternType="solid"><fgColor rgb="${argb(fill)}"/><bgColor rgb="${argb(fill)}"/></patternFill></fill></dxf>`) - 1;
  }

  xml(): string {
    const formats = [...this.formats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join('');
    const group = (tag: string, list: string[]): string => `<${tag} count="${list.length}">${list.join('')}</${tag}>`;
    return `${HEAD}<styleSheet xmlns="${MAIN}">${formats ? `<numFmts count="${this.formats.size}">${formats}</numFmts>` : ''}${group('fonts', this.fonts)}${group('fills', this.fills)}${group('borders', this.borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${group('cellXfs', this.xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${group('dxfs', this.dxfs)}</styleSheet>`;
  }
}

class Strings {
  private readonly list: string[] = [];
  private readonly index = new Map<string, number>();
  private used = 0;

  id(text: string): number {
    this.used++;
    if (!this.index.has(text)) this.index.set(text, this.list.push(text) - 1);
    return this.index.get(text)!;
  }

  xml(): string {
    return `${HEAD}<sst xmlns="${MAIN}" count="${this.used}" uniqueCount="${this.list.length}">${this.list.map((t) => `<si><t xml:space="preserve">${esc(t)}</t></si>`).join('')}</sst>`;
  }
}

class Sheet {
  readonly rows: string[] = [];

  constructor(private readonly strings: Strings) {}

  row(height: number, cells: (XCell | null)[]): number {
    const r = this.rows.length + 1;
    const inner = cells
      .map((cell, c) => {
        if (!cell) return '';
        const at = `r="${letter(c)}${r}" s="${cell.style}"`;
        if (cell.formula) return `<c ${at}><f>${esc(cell.formula)}</f><v>${cell.value}</v></c>`;
        if (typeof cell.value === 'number') return `<c ${at}><v>${cell.value}</v></c>`;
        return cell.value ? `<c ${at} t="s"><v>${this.strings.id(cell.value)}</v></c>` : `<c ${at}/>`;
      })
      .join('');
    return this.rows.push(`<row r="${r}" ht="${height}" customHeight="1">${inner}</row>`);
  }

  data(): string {
    return `<sheetData>${this.rows.join('')}</sheetData>`;
  }
}

const serial = (ms: number): number => {
  const d = new Date(ms);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000) + 25_569;
};
const colsXml = (widths: number[]): string => `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>`;
const WIDTHS: Record<ColumnKey, number> = { badge: 10, callsign: 14, name: 32, department: 15, rank: 21, division: 16, status: 13, joined: 16, promoted: 18, week: 16, total: 15, certs: 29, notes: 27, handled: 20, seen: 17 };
const DATES: readonly ColumnKey[] = ['joined', 'promoted', 'seen'];
const HOURS: readonly ColumnKey[] = ['week', 'total'];
const ROOM = { name: 27, certs: 25, notes: 24 };

const widthOf = (text: string): number => {
  let n = 0;
  for (const c of text) n += c > '\u2e7f' ? 2 : /[A-Z@%&mw]/.test(c) ? 1.35 : /[iljtf.,'| ]/.test(c) ? 0.6 : 1;
  return n;
};

function linesFor(text: string, room: number): number {
  let lines = 1;
  let used = 0;
  for (const word of text.split(' ')) {
    const need = widthOf(word);
    if (used && used + 0.6 + need <= room) {
      used += 0.6 + need;
      continue;
    }
    if (used) lines++;
    const more = Math.max(0, Math.ceil(need / room) - 1);
    lines += more;
    used = need - more * room;
  }
  return lines;
}

export async function toXlsx(r: Roster, p: Palette, look: ExcelLook, paper: 'letter' | 'a4', sealPng: Buffer | null, breathe: () => Promise<void>): Promise<Buffer> {
  const styles = new Styles(look.body, look.size, p.text);
  const strings = new Strings();
  const keys = r.columns.map((c) => c.key);
  const last = letter(keys.length - 1);
  const col = (key: ColumnKey): string => letter(keys.indexOf(key));
  const cell = (value: string | number, l: Look, formula?: string): XCell => ({ value, style: styles.get(typeof value === 'string' && risky(value) ? { ...l, literal: true } : l), ...(formula ? { formula } : {}) });
  const across = (l: Look, first: Record<number, XCell> = {}, size = keys.length): XCell[] => Array.from({ length: size }, (_, i) => first[i] ?? cell('', l));
  const t = r.totals;

  const main = new Sheet(strings);
  const nameAt = Math.min(2, keys.indexOf('name') + (keys[0] === 'name' ? 1 : 0));
  const tops: Record<ExcelLook['top'], { base: Look; title: string; sub: string; soft: string; center: boolean }> = {
    band: { base: { fill: p.ink }, title: p.onInk, sub: p.accent, soft: p.onInkSoft, center: false },
    accent: { base: { fill: p.accent }, title: p.ink, sub: p.ink, soft: p.ink, center: false },
    light: { base: { fill: p.tint }, title: p.ink, sub: p.accentDark, soft: p.muted, center: false },
    center: { base: {}, title: p.ink, sub: p.accentDark, soft: p.muted, center: true },
    boxed: { base: {}, title: p.ink, sub: p.accentDark, soft: p.muted, center: false },
  };
  const top = tops[look.top];
  const edge = (n: number): Look => (look.top === 'boxed' || look.top === 'center' ? { ...(n === 0 ? { over: ['medium', p.ink] as [string, string] } : {}), ...(n === 2 ? { under: [look.top === 'center' ? 'double' : 'medium', p.ink] as [string, string] } : {}) } : n === 2 && look.top !== 'accent' ? { under: ['thick', p.accent] } : {});
  const topRow = (height: number, n: number, text: string, style: Look): void => {
    const base = { ...top.base, ...edge(n), ...(top.center ? { h: 'centerContinuous' } : {}) };
    main.row(height, across(base, { [top.center ? 0 : nameAt]: cell(text, { ...base, ...style }) }));
  };
  topRow(40, 0, r.name, { size: 24, bold: true, face: look.title, color: top.title, v: 'bottom' });
  topRow(21, 1, r.title, { size: 13, face: look.title, color: top.sub });
  const places = strength(t);
  const work = r.key === 'staff' ? `${t.handled} reports handled` : t.week === null ? 'weekly hours not recorded' : `${showHours(t.week)} hours this week`;
  topRow(23, 2, `Issued ${showDate(r.issued)}: ${places}, ${t.leave} on leave, ${work}`, { size: 11, color: top.soft, v: 'top' });
  const noteLook: Look = r.sample ? { fill: p.accent, color: p.ink, bold: true, size: 10 } : { fill: p.tint, color: p.muted, size: 9 };
  main.row(19, across(noteLook, { 0: cell(r.sample ? 'SAMPLE. Every person in this file is fictional.' : `${r.privacy} Changes you make in this file do not change the roster in Discord.`, noteLook) }));
  const headLook: Look = {
    bold: true,
    ...(look.head === 'ink' ? { fill: p.ink, color: p.onInk } : look.head === 'tint' ? { fill: p.tint, color: p.ink, under: ['medium', p.ink] } : { color: p.ink, over: ['thin', p.ink], under: ['medium', p.ink] }),
  };
  const headRow = main.row(24, r.columns.map((c) => cell(c.label, { ...headLook, h: c.numeric ? 'right' : 'left', indent: c.key === 'certs' || c.key === 'seen' ? 1 : 0 })));

  const row = (index: number): Look => {
    if (look.rows === 'zebra') return index % 2 ? { fill: p.tint } : {};
    if (look.rows === 'grid') return { under: ['thin', p.rule], sides: p.rule };
    return look.rows === 'clean' ? { under: ['hair', p.rule] } : { under: ['thin', p.rule] };
  };
  const sections: Record<ExcelLook['section'], Look> = {
    line: { color: p.ink, under: ['medium', p.accent], v: 'bottom' },
    fill: { color: p.onInk, fill: p.ink },
    tint: { color: p.ink, fill: p.tint, over: ['thin', p.mid] },
    center: { color: p.ink, h: 'centerContinuous', under: ['thin', p.accentDark], over: ['thin', p.accentDark] },
    thick: { color: p.ink, over: ['thick', p.ink], v: 'bottom' },
  };
  for (const s of r.sections) {
    const open = vacancies(s);
    if (!s.people.length && !open) continue;
    const l: Look = { bold: true, size: look.size + 3, face: look.title, ...sections[look.section] };
    main.row(26, across(l, { 0: cell(`${s.title}: ${manned(s.people.length, s.places)}`, l) }));
    let index = 0;
    for (const one of s.people) {
      const base = row(index++);
      const soft: Look = { ...base, color: p.muted };
      const lines = Math.max(linesFor(one.name, ROOM.name), keys.includes('certs') ? linesFor(one.certs.join(', '), ROOM.certs) : 1, keys.includes('notes') ? linesFor(one.notes, ROOM.notes) : 1);
      main.row(
        lines === 1 ? 19 : Math.min(400, Math.ceil(6 + lines * look.size * 1.4)),
        keys.map((key) => {
          const value = cellOf(one, key);
          const raw = one[key];
          if (DATES.includes(key)) return raw === null ? cell(NOT_RECORDED, { ...soft, h: 'left', indent: key === 'seen' ? 1 : 0 }) : cell(serial(raw as number), { ...base, h: 'left', indent: key === 'seen' ? 1 : 0, format: 'd mmm yyyy' });
          if (HOURS.includes(key)) return raw === null ? cell(NOT_RECORDED, { ...soft, h: 'right' }) : cell(raw as number, { ...base, h: 'right', format: '#,##0.0' });
          if (typeof raw === 'number') return cell(raw, { ...base, h: key === 'badge' ? 'left' : 'right', bold: key === 'badge' });
          return cell(value.text, { ...(value.missing ? soft : base), bold: key === 'name', wrap: key === 'name' || key === 'certs' || key === 'notes', ...(key === 'certs' ? { h: 'left', indent: 1 } : {}) });
        }),
      );
      await breathe();
    }
    for (const v of s.vacant) {
      for (let i = 0; i < v.count; i++) {
        const soft: Look = { ...row(index++), color: p.muted };
        main.row(19, keys.map((key) => cell(key === 'name' ? VACANT : key === 'rank' ? v.rank : key === 'department' ? s.match : '', soft)));
      }
    }
  }
  const first = headRow + 1;
  while (main.rows.length < first) main.row(18, across({}));
  const end = main.rows.length;
  main.row(8, []);
  const totalLook: Look = { bold: true, fill: p.tint, color: p.ink, over: ['thin', p.ink] };
  const shown: Record<number, XCell> = {};
  const status = col('status');
  shown[0] = cell(`Members shown`, totalLook);
  shown[1] = cell(t.strength, { ...totalLook, h: 'left' }, `SUBTOTAL(103,${status}${first}:${status}${end})`);
  for (const key of ['week', 'total', 'handled'] as const) {
    if (!keys.includes(key)) continue;
    const value = key === 'handled' ? t.handled : (t[key] ?? 0);
    shown[keys.indexOf(key)] = cell(value, { ...totalLook, h: 'right', ...(key === 'handled' ? {} : { format: '#,##0.0' }) }, `SUBTOTAL(109,${col(key)}${first}:${col(key)}${end})`);
  }
  if (keys.indexOf('week') > 2) shown[keys.indexOf('week') - 1] = cell('Hours shown', { ...totalLook, h: 'right' });
  main.row(22, across(totalLook, shown));
  const lastRow = main.rows.length;

  const summary = new Sheet(strings);
  const group: ColumnKey = keys.includes('department') ? 'department' : 'rank';
  const groupLabel = r.columns.find((c) => c.key === group)!.label;
  const wide = (l: Look, items: Record<number, XCell>): XCell[] => across(l, items, 7);
  const bandLook: Look = { fill: p.ink, color: p.onInk, face: look.title };
  summary.row(40, wide(bandLook, { 0: cell(`${r.short} summary`, { ...bandLook, size: 22, bold: true, indent: 1 }) }));
  summary.row(19, wide(noteLook, { 0: cell(r.sample ? notice(r) : `Issued ${showDate(r.issued)}. Totals follow the Roster sheet.`, { ...noteLook, indent: 1 }) }));
  summary.row(10, []);
  const at = (key: ColumnKey): string => `Roster!$${col(key)}$${first}:$${col(key)}$${end}`;
  const headCells = (labels: string[]): XCell[] => labels.map((label, i) => cell(label, { ...headLook, h: i ? 'right' : 'left' }));
  const rule: Look = { under: ['thin', p.rule] };
  const number: Look = { ...rule, h: 'right' };
  const hours: Look = { ...number, format: '#,##0.0' };
  summary.row(24, headCells([groupLabel, 'Members', 'Places', 'Vacant', 'Weekly hours', 'Total hours', 'On leave']));
  const groupStart = summary.rows.length + 1;
  for (const s of r.sections) {
    const n = summary.rows.length + 1;
    const add = (key: 'week' | 'total'): number => Math.round(s.people.reduce((sum, m) => sum + (m[key] ?? 0), 0) * 10) / 10;
    summary.row(19, [
      cell(s.match, { ...rule, bold: true }),
      cell(s.people.length, number, `COUNTIFS(${at(group)},A${n},${at('status')},"?*")`),
      cell(s.places, number),
      cell(vacancies(s), number, `MAX(0,C${n}-B${n})`),
      cell(add('week'), hours, `SUMIFS(${at('week')},${at(group)},A${n})`),
      cell(add('total'), hours, `SUMIFS(${at('total')},${at(group)},A${n})`),
      cell(s.people.filter((m) => m.status === 'On leave').length, number, `COUNTIFS(${at(group)},A${n},${at('status')},"On leave")`),
    ]);
  }
  const groupEnd = summary.rows.length;
  const totals = [t.strength, t.places, t.vacant, t.week ?? 0, t.total ?? 0, t.leave];
  summary.row(22, [cell('Total', totalLook), ...totals.map((v, i) => cell(v, { ...totalLook, h: 'right', ...(i === 3 || i === 4 ? { format: '#,##0.0' } : {}) }, `SUM(${letter(i + 1)}${groupStart}:${letter(i + 1)}${groupEnd})`))]);
  summary.row(14, []);
  summary.row(24, headCells(['Status', 'Members']));
  const statusStart = summary.rows.length + 1;
  for (const s of STATUSES) {
    const n = summary.rows.length + 1;
    summary.row(19, [cell(s, rule), cell(r.people.filter((m) => m.status === s).length, number, `COUNTIFS(${at('status')},A${n})`)]);
  }
  const statusEnd = summary.rows.length;
  if (keys.includes('division')) {
    summary.row(14, []);
    summary.row(24, headCells(['Division', 'Members']));
    for (const division of r.divisions) {
      const n = summary.rows.length + 1;
      summary.row(19, [cell(division, rule), cell(r.people.filter((m) => m.division === division).length, number, `COUNTIFS(${at('division')},A${n})`)]);
    }
  }

  const lists = new Sheet(strings);
  const choices = [r.ranks, r.divisions, [...STATUSES]];
  for (let i = 0; i < Math.max(...choices.map((c) => c.length)); i++) lists.row(15, choices.map((c) => (c[i] ? cell(c[i]!, {}) : null)));

  const dx = STATUSES.map((s) => styles.tint(STATUS_COLOR[s], STATUS_TINT[s]));
  const rules = (range: string): string => `<conditionalFormatting sqref="${range}">${STATUSES.map((s, i) => `<cfRule type="cellIs" dxfId="${dx[i]}" priority="${i + 1}" operator="equal"><formula>"${s}"</formula></cfRule>`).join('')}</conditionalFormatting>`;
  const drop = (key: ColumnKey, list: string, count: number, title: string): string =>
    keys.includes(key) && count
      ? `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="${title}" error="Choose a value from the list." sqref="${col(key)}${first}:${col(key)}${end}"><formula1>Lists!$${list}$1:$${list}$${count}</formula1></dataValidation>`
      : '';
  const drops = [drop('rank', 'A', r.ranks.length, 'Rank'), drop('division', 'B', r.divisions.length, 'Division'), drop('status', 'C', STATUSES.length, 'Status')].filter(Boolean);
  const plain = (text: string): string => esc(text.replace(/&/g, '&&'));
  const footer = `<headerFooter><oddFooter>&amp;L${plain(notice(r))}&amp;RPage &amp;P of &amp;N</oddFooter></headerFooter>`;
  const print = (landscape: boolean): string => `<printOptions horizontalCentered="1"/><pageMargins left="0.4" right="0.4" top="0.45" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="${paper === 'a4' ? 9 : 1}" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>`;

  const widths = keys.map((k, i) => (i === 0 && k === 'badge' ? 17 : i === 1 && look.top !== 'center' ? Math.max(WIDTHS[k], 14) : WIDTHS[k]));
  const rosterXml = `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr><tabColor rgb="${argb(p.accent)}"/><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}${lastRow}"/><sheetViews><sheetView showGridLines="0" tabSelected="1" workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${first}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${first}" sqref="A${first}"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="18"/>${colsXml(widths)}${main.data()}<autoFilter ref="A${headRow}:${last}${end}"/>${rules(`${status}${first}:${status}${end}`)}<dataValidations count="${drops.length}">${drops.join('')}</dataValidations>${print(true)}${footer}${sealPng ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
  const summaryXml = `${HEAD}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:G${summary.rows.length}"/><sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="18"/>${colsXml([26, 14, 14, 14, 17, 17, 14])}${summary.data()}${rules(`A${statusStart}:A${statusEnd}`)}${print(false)}${footer}</worksheet>`;
  const listsXml = `${HEAD}<worksheet xmlns="${MAIN}"><dimension ref="A1:C${lists.rows.length}"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${colsXml([24, 18, 18])}${lists.data()}</worksheet>`;

  const workbook = `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15000" activeTab="0"/></bookViews><sheets><sheet name="Roster" sheetId="1" r:id="rId1"/><sheet name="Summary" sheetId="2" r:id="rId2"/><sheet name="Lists" sheetId="3" state="hidden" r:id="rId3"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Roster!$A$${headRow}:$${last}$${end}</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">Roster!$A$1:$${last}$${lastRow}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">Roster!$${headRow}:$${headRow}</definedName></definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const type = (part: string, name: string): string => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${name}+xml"/>`;
  const relation = (id: string, name: string, target: string): string => `<Relationship Id="${id}" Type="${name.startsWith('http') ? name : `${REL}/${name}`}" Target="${target}"/>`;
  const relations = (...list: string[]): string => `${HEAD}<Relationships xmlns="${PKG}/relationships">${list.join('')}</Relationships>`;
  const now = `${isoDate(r.issued)}T00:00:00Z`;

  const files: [string, string | Buffer][] = [
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>${type('/xl/workbook.xml', 'spreadsheetml.sheet.main')}${[1, 2, 3].map((i) => type(`/xl/worksheets/sheet${i}.xml`, 'spreadsheetml.worksheet')).join('')}${type('/xl/styles.xml', 'spreadsheetml.styles')}${type('/xl/sharedStrings.xml', 'spreadsheetml.sharedStrings')}${sealPng ? type('/xl/drawings/drawing1.xml', 'drawing') : ''}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${type('/docProps/app.xml', 'extended-properties')}</Types>`],
    ['_rels/.rels', relations(relation('rId1', 'officeDocument', 'xl/workbook.xml'), relation('rId2', `${PKG}/relationships/metadata/core-properties`, 'docProps/core.xml'), relation('rId3', 'extended-properties', 'docProps/app.xml'))],
    ['docProps/core.xml', `${HEAD}<cp:coreProperties xmlns:cp="${PKG}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(`${r.sample ? 'SAMPLE: ' : ''}${r.name}`)}</dc:title><dc:creator>${esc(r.server)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`],
    ['docProps/app.xml', `${HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Excel</Application></Properties>`],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', relations(...[1, 2, 3].map((i) => relation(`rId${i}`, 'worksheet', `worksheets/sheet${i}.xml`)), relation('rId4', 'styles', 'styles.xml'), relation('rId5', 'sharedStrings', 'sharedStrings.xml'))],
    ['xl/worksheets/sheet1.xml', rosterXml],
    ['xl/worksheets/sheet2.xml', summaryXml],
    ['xl/worksheets/sheet3.xml', listsXml],
    ['xl/styles.xml', styles.xml()],
    ['xl/sharedStrings.xml', strings.xml()],
  ];
  if (sealPng) {
    const px = 9525;
    files.push(
      ['xl/worksheets/_rels/sheet1.xml.rels', relations(relation('rId1', 'drawing', '../drawings/drawing1.xml'))],
      ['xl/drawings/_rels/drawing1.xml.rels', relations(relation('rId1', 'image', '../media/seal.png'))],
      ['xl/drawings/drawing1.xml', `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>${28 * px}</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>${7 * px}</xdr:rowOff></xdr:from><xdr:ext cx="${98 * px}" cy="${98 * px}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Emblem" descr="${esc(r.short)} emblem"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="${REL}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${98 * px}" cy="${98 * px}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`],
      ['xl/media/seal.png', sealPng],
    );
  }
  return zip(files, breathe);
}
