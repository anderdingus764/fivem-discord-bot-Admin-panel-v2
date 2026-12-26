import { cell, showDate, VACANT, type Roster } from '../model';

export const risky = (text: string): boolean => /^\s*[=+\-@|%\uff1d\uff0b\uff0d\uff20]/.test(text);

export function safeText(value: string): string {
  const text = value.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '');
  return risky(text) ? `'${text}` : text;
}

const quote = (value: string): string => `"${value.replace(/"/g, '""')}"`;

export async function toCsv(r: Roster, breathe: () => Promise<void>): Promise<Buffer> {
  const lines: string[][] = [];
  if (r.sample) lines.push([quote('SAMPLE. Every person in this file is fictional.')]);
  lines.push([quote(`${r.name}, ${r.key === 'law' ? r.title : r.title.toLowerCase()}`), quote(`Issued ${showDate(r.issued)}`)]);
  lines.push(r.columns.map((c) => quote(c.label)));
  for (const section of r.sections) {
    for (const p of section.people) {
      lines.push(
        r.columns.map(({ key }) => {
          const value = cell(p, key);
          const number = p[key];
          return !value.missing && typeof number === 'number' && !['joined', 'promoted', 'seen'].includes(key) ? String(number) : quote(safeText(value.text));
        }),
      );
      await breathe();
    }
    for (const v of section.vacant) {
      for (let i = 0; i < v.count; i++) lines.push(r.columns.map(({ key }) => quote(key === 'name' ? VACANT : key === 'rank' ? safeText(v.rank) : key === 'department' ? safeText(section.match) : '')));
    }
  }
  return Buffer.from(`\ufeff${lines.map((l) => l.join(',')).join('\r\n')}\r\n`, 'utf8');
}
