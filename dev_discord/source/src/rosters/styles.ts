import { randomInt } from 'node:crypto';
import type { Config } from '../config/config';
import { UserError, type DepartmentKey } from '../core/types';
import type { Database } from '../database/db';
import { activeDepartments, POLICE_DEPARTMENTS } from '../setup/plan';
import { BADGES, CALLSIGNS, DESIGNS, PALETTES, rosterDepartment, ROSTER_KEYS, SEALS, type BadgeRange, type CallsignFormat, type Choice, type DesignKey, type Palette, type RosterKey } from './catalog';

export interface Style {
  roster: RosterKey;
  design: DesignKey;
  palette: string;
  seal: string;
  callsign: string | null;
  badgeFrom: number | null;
  badgeTo: number | null;
}

export type Look = Pick<Style, 'design' | 'palette' | 'seal'>;

const shuffled = <T>(list: readonly T[]): T[] => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
};

export function assign<C extends Choice>(rosters: readonly RosterKey[], choices: readonly C[], taken: ReadonlySet<string>): Map<RosterKey, C> | null {
  const free = choices.filter((c) => !taken.has(c.key));
  const fits = new Map(rosters.map((r) => [r, shuffled(free.filter((c) => c.suits.includes(r)))] as const));
  const order = shuffled(rosters).sort((a, b) => fits.get(a)!.length - fits.get(b)!.length);
  const result = new Map<RosterKey, C>();
  const used = new Set<string>();
  const place = (i: number): boolean => {
    if (i === order.length) return true;
    const roster = order[i]!;
    const rest = shuffled(free.filter((c) => !c.suits.includes(roster)));
    for (const option of [...fits.get(roster)!, ...rest]) {
      if (used.has(option.key)) continue;
      used.add(option.key);
      result.set(roster, option);
      if (place(i + 1)) return true;
      used.delete(option.key);
      result.delete(roster);
    }
    return false;
  };
  return place(0) ? result : null;
}

function suited<C extends Choice>(rosters: readonly RosterKey[], choices: readonly C[], taken: ReadonlySet<string>): Map<RosterKey, C> {
  for (let i = 0; i < 40; i++) {
    const found = assign(rosters, choices, taken);
    if (found && [...found].every(([roster, c]) => c.suits.includes(roster))) return found;
  }
  const any = assign(rosters, choices, taken);
  if (!any) throw new Error('There are not enough different roster styles left');
  return any;
}

const isDuplicate = (error: unknown): boolean => /duplicate|unique/i.test(error instanceof Error ? error.message : String(error));

export class StyleService {
  private readonly styles = new Map<RosterKey, Style>();
  readonly rosters: RosterKey[];

  constructor(config: Config, private readonly db: Database, private readonly guildId: string) {
    const active = activeDepartments(config);
    this.rosters = ROSTER_KEYS.filter((key) => {
      const d = rosterDepartment(key);
      if (d) return active.includes(d);
      return key === 'staff' || (!config.layout.skip.includes('police') && active.some((x) => POLICE_DEPARTMENTS.includes(x)));
    });
  }

  async load(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      await this.read();
      const missing = this.rosters.filter((r) => !this.styles.has(r));
      if (!missing.length) return;
      try {
        await this.create(missing);
      } catch (error) {
        if (!isDuplicate(error) || attempt >= 5) throw error;
      }
    }
  }

  private async read(): Promise<void> {
    this.styles.clear();
    const rows = await this.db.query('SELECT roster, design, palette, seal, callsign_format, badge_from, badge_to FROM dev_discord_roster_styles WHERE guild_id = ?', [this.guildId]);
    for (const r of rows) {
      if (!(ROSTER_KEYS as readonly string[]).includes(r.roster)) continue;
      this.styles.set(r.roster, {
        roster: r.roster,
        design: r.design,
        palette: r.palette,
        seal: r.seal,
        callsign: r.callsign_format ?? null,
        badgeFrom: r.badge_from === null ? null : Number(r.badge_from),
        badgeTo: r.badge_to === null ? null : Number(r.badge_to),
      });
    }
  }

  private taken(pick: (s: Style) => string | null, except?: RosterKey): Set<string> {
    return new Set([...this.styles.values()].filter((s) => s.roster !== except).flatMap((s) => pick(s) ?? []));
  }

  private async create(missing: RosterKey[]): Promise<void> {
    const people = missing.filter((r) => rosterDepartment(r));
    const design = suited(missing, DESIGNS, this.taken((s) => s.design));
    const palette = suited(missing, PALETTES, this.taken((s) => s.palette));
    const seal = suited(missing, SEALS, this.taken((s) => s.seal));
    const callsign = suited(people, CALLSIGNS, this.taken((s) => s.callsign));
    const badge = suited(people, BADGES, this.taken((s) => (s.badgeFrom === null ? null : String(s.badgeFrom))));
    for (const r of missing) {
      await this.db.update(
        `INSERT INTO dev_discord_roster_styles (guild_id, roster, design, palette, seal, callsign_format, badge_from, badge_to, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [this.guildId, r, design.get(r)!.key, palette.get(r)!.key, seal.get(r)!.key, callsign.get(r)?.key ?? null, badge.get(r)?.from ?? null, badge.get(r)?.to ?? null, Date.now()],
      );
    }
  }

  get(roster: RosterKey): Style {
    const style = this.styles.get(roster);
    if (!style) throw new UserError('That roster is not used on this server.');
    return style;
  }

  has(roster: RosterKey): boolean {
    return this.styles.has(roster) && this.rosters.includes(roster);
  }

  callsigns(d: DepartmentKey): CallsignFormat {
    const key = this.get(d).callsign;
    return CALLSIGNS.find((c) => c.key === key) ?? CALLSIGNS[0]!;
  }

  badges(d: DepartmentKey): Pick<BadgeRange, 'from' | 'to'> {
    const s = this.get(d);
    return { from: s.badgeFrom ?? 1000, to: s.badgeTo ?? 1999 };
  }

  options(roster: RosterKey, count = 3): Look[] {
    const own = this.get(roster);
    const left = <C extends Choice>(all: readonly C[], pick: (s: Style) => string): C[] => {
      const taken = this.taken(pick, roster);
      const free = shuffled(all.filter((c) => !taken.has(c.key)));
      return [...free.filter((c) => c.suits.includes(roster)), ...free.filter((c) => !c.suits.includes(roster))];
    };
    const designs = left(DESIGNS, (s) => s.design).filter((d) => d.key !== own.design).slice(0, count);
    const palettes = left(PALETTES, (s) => s.palette).filter((p) => p.key !== own.palette);
    const seals = left(SEALS, (s) => s.seal).filter((x) => x.key !== own.seal);
    return designs.map((d, i) => ({ design: d.key, palette: palettes[i % palettes.length]!.key, seal: seals[i % seals.length]!.key }));
  }

  async choose(roster: RosterKey, look: Look): Promise<void> {
    const style = this.get(roster);
    const known = DESIGNS.some((d) => d.key === look.design) && PALETTES.some((p) => p.key === look.palette) && SEALS.some((s) => s.key === look.seal);
    if (!known) throw new UserError('That look does not exist any more. Use /roster restyle again.');
    try {
      await this.db.update('UPDATE dev_discord_roster_styles SET design = ?, palette = ?, seal = ?, updated_at = ? WHERE guild_id = ? AND roster = ?', [look.design, look.palette, look.seal, Date.now(), this.guildId, roster]);
    } catch (error) {
      if (isDuplicate(error)) throw new UserError('Another roster just took a part of that look. Use /roster restyle again.');
      throw error;
    }
    Object.assign(style, look);
  }
}

export const paletteOf = (key: string): Palette => PALETTES.find((p) => p.key === key) ?? PALETTES[0]!;
export const nameOf = (list: readonly Choice[], key: string): string => list.find((c) => c.key === key)?.name ?? key;
export { isDuplicate };
