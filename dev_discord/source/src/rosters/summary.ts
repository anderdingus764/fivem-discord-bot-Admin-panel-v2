import type { EmbedBuilder } from 'discord.js';
import type { HistoryLine } from '../community/members';
import type { Config } from '../config/config';
import { md } from '../core/util';
import { embed } from '../setup/panels';
import { NOT_RECORDED, showHours, strength, type Person, type Roster } from './model';

function names(people: readonly Person[], most = 15): string {
  const shown = people.slice(0, most).map((p) => md(p.name, 40));
  return `${shown.join(', ')}${people.length > most ? ` and ${people.length - most} more` : ''}`;
}

export function weeklySummary(config: Config, title: string, r: Roster, lines: readonly HistoryLine[]): EmbedBuilder {
  const t = r.totals;
  const known = t.week !== null;
  const worked = r.people.filter((p) => (p.week ?? 0) > 0).sort((a, b) => b.week! - a.week!);
  const idle = r.people.filter((p) => !p.week && p.status !== 'On leave');
  const away = r.people.filter((p) => p.status === 'On leave');
  const actions = new Map<string, number>();
  for (const l of lines) actions.set(l.action, (actions.get(l.action) ?? 0) + 1);
  const latest = lines.slice(0, 8).map((l) => `${md(l.name, 40)}: ${l.action.toLowerCase()}${l.after ? `, ${md(l.after, 60)}` : ''}`);
  const fields: [string, string][] = [
    ['Members', `${strength(t)}, ${t.vacant} open`],
    ['Hours in the last 7 days', known ? `${showHours(t.week)}, ${showHours(t.week! / r.people.length)} for each member on average` : `${NOT_RECORDED} yet`],
    ['Most hours', worked.slice(0, 5).map((p, i) => `${i + 1}. ${md(p.name, 60)}, ${showHours(p.week)}`).join('\n') || 'Nobody has hours this week'],
    ['No hours this week', idle.length ? names(idle) : r.people.length ? 'Everyone who is not on leave was active' : 'Nobody is on this roster yet'],
    ['On leave', away.length ? names(away) : 'Nobody'],
    ['Changes', latest.length ? `${[...actions].map(([action, n]) => `${action}: ${n}`).join(', ')}\n${latest.join('\n')}` : 'None'],
  ];
  return embed(config, title, 'What happened in the last seven days.').addFields(fields.map(([name, value]) => ({ name, value: value.slice(0, 1024) })));
}
