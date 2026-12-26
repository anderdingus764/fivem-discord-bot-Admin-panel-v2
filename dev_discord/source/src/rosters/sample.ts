import type { Departments } from '../community/departments';
import type { Config } from '../config/config';
import { STAFF_RANKS, type DepartmentKey } from '../core/types';
import { POLICE_DEPARTMENTS } from '../setup/plan';
import { CALLSIGNS, rosterDepartment, type RosterKey } from './catalog';
import { frame } from './data';
import { totalsOf, type Person, type Roster, type Section, type Status } from './model';
import type { Style, StyleService } from './styles';

const FIRST = ['Marlene', 'Desmond', 'Priya', 'Tobias', 'Ines', 'Hollis', 'Renata', 'Caspian', 'Juno', 'Anselm', 'Odette', 'Lucian', 'Wren', 'Silas', 'Thea', 'Emeka', 'Paloma', 'Gideon', 'Freya', 'Mateo', 'Saskia', 'Rowan', 'Nadia', 'Bram', 'Maximiliana'];
const LAST = ['Okafor', 'Achterberg', 'Vantongeren', 'Renwick', 'Calloway', 'Brandvold', 'Oyelaran', 'Whitlock', 'Merriweather', 'Drakovic', 'Farrow', 'Abara', 'Halvorsen', 'Montrose', 'Blackwood', 'Lindqvist', 'Strand', 'Asante', 'Donnelly', 'Kirkbride', 'Ferreira', 'Ellery', 'Sorensen', 'Castellan', 'Konstantinopoulou-Reyes'];
const NOTES = ['', '', '', 'Field training lead', '', '', 'Back next week', '', '', 'Ride-along due', ''];
const DAY = 86_400_000;

const statusAt = (i: number): Status => (i % 11 === 6 ? 'On leave' : i % 17 === 13 ? 'Inactive' : 'Active');

export const sampleName = (i: number): string => `${FIRST[i % FIRST.length]} ${LAST[(i + Math.floor(i / FIRST.length) * 7) % LAST.length]}`;

function person(i: number, now: number, from: Partial<Person>): Person {
  const status = statusAt(i);
  const joined = now - (30 + ((i * 37) % 330)) * DAY;
  const away = status !== 'Active';
  const week = away ? 0 : 3 + ((i * 29) % 97) / 10;
  return {
    badge: null,
    callsign: '',
    name: sampleName(i),
    department: '',
    rank: '',
    division: '',
    status,
    joined: i % 14 === 9 ? null : joined,
    promoted: i % 5 === 4 ? null : joined + 20 * DAY,
    week: Math.round(week * 10) / 10,
    total: 40 + ((i * 53) % 3600) / 10,
    certs: [],
    notes: NOTES[i % NOTES.length]!,
    handled: null,
    seen: now - (status === 'Inactive' ? 24 : away ? 5 : i % 3) * DAY,
    ...from,
  };
}

const taken = (places: number, lowest: boolean): number => (places <= 2 ? places : Math.ceil(places * (lowest ? 0.75 : 0.67)));

function departmentSections(departments: Departments, style: Pick<Style, 'callsign' | 'badgeFrom'>, d: DepartmentKey, now: number, offset: number): Section[] {
  const ranks = departments.ranks(d);
  const divisions = [departments.unit(d), ...departments.divisions(d).map((x) => x.name)];
  const certs = departments.certifications(d);
  const callsign = CALLSIGNS.find((c) => c.key === style.callsign) ?? CALLSIGNS[0]!;
  let i = 0;
  return ranks.map((rank) => {
    const lowest = rank.level === ranks.length - 1;
    const people = Array.from({ length: taken(rank.places, lowest) }, () => {
      const n = i++;
      const own = certs.filter((_, k) => (n + k) % 5 === 0).slice(0, 2);
      return person(n + offset, now, {
        badge: (style.badgeFrom ?? 1000) + 1 + n * 3,
        callsign: callsign.make(n * 7),
        department: departments.short(d),
        rank: rank.name,
        division: divisions[n % 3 === 0 ? 0 : (n * 5) % divisions.length]!,
        certs: lowest ? [] : own,
        ...(lowest ? { promoted: null } : {}),
      });
    });
    const open = Math.max(0, rank.places - people.length);
    return { title: rank.name, match: rank.name, level: rank.level, depth: ranks.length, places: rank.places, people, vacant: open ? [{ rank: rank.name, count: open }] : [] };
  });
}

export function sampleRoster(config: Config, departments: Departments, styles: Pick<StyleService, 'get'>, key: RosterKey, server: string, now = Date.now()): Roster {
  const d = rosterDepartment(key);
  let sections: Section[];
  if (d) sections = departmentSections(departments, styles.get(d), d, now, 0);
  else if (key === 'law') {
    sections = departments.active
      .filter((x) => POLICE_DEPARTMENTS.includes(x))
      .map((x, n) => {
        const ranks = departmentSections(departments, styles.get(x), x, now, n * 24);
        return { title: departments.name(x), match: departments.short(x), level: -1, depth: 0, places: ranks.reduce((t, s) => t + s.places, 0), people: ranks.flatMap((s) => s.people), vacant: ranks.flatMap((s) => s.vacant) };
      });
  } else {
    let i = 0;
    const ranks = [...STAFF_RANKS].reverse();
    sections = ranks.map((rank, level) => {
      const title = config.roles[rank].name;
      const places = config.community.staffPlaces[rank];
      const people = Array.from({ length: taken(places, false) }, () => person(i++, now, { rank: title, joined: null, promoted: null, notes: '', handled: (i * 13) % 60 }));
      const open = Math.max(0, places - people.length);
      return { title, match: title, level, depth: ranks.length, places, people, vacant: open ? [{ rank: title, count: open }] : [] };
    });
  }
  return { ...frame(config, departments, key, server), sections, people: sections.flatMap((s) => s.people), issued: now, sample: true, totals: totalsOf(sections) };
}
