const g = globalThis as any;

export const RESOURCE: string = GetCurrentResourceName();
export const EXPECTED_RESOURCE = 'dev_discord';

export function onMain<T>(fn: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    setImmediate(() => {
      try {
        resolve(fn());
      } catch (error) {
        reject(error);
      }
    });
  });
}

export interface PlayerInfo {
  src: number;
  name: string;
  discordId: string | null;
  license: string | null;
  ping: number;
}

export function validSource(value: unknown): number | null {
  const n = typeof value === 'string' && /^\d{1,6}$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 1_000_000 ? n : null;
}

export function readPlayer(src: number): PlayerInfo | null {
  const id = String(src);
  if (!DoesPlayerExist(id)) return null;
  const discord = String(GetPlayerIdentifierByType(id, 'discord') || '').replace('discord:', '');
  const license = String(GetPlayerIdentifierByType(id, 'license') || '');
  return {
    src,
    name: stripColors(String(GetPlayerName(id) || `Player ${id}`)),
    discordId: /^\d{15,21}$/.test(discord) ? discord : null,
    license: license.startsWith('license:') ? license : null,
    ping: GetPlayerPing(id) || 0,
  };
}

export function listPlayers(): PlayerInfo[] {
  const out: PlayerInfo[] = [];
  const count = GetNumPlayerIndices();
  for (let i = 0; i < count; i++) {
    const src = validSource(GetPlayerFromIndex(i));
    const info = src === null ? null : readPlayer(src);
    if (info) out.push(info);
  }
  return out;
}

export function stripColors(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/\^\d/g, '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g, '').trim().slice(0, 64);
}

export function resourceStarted(name: string): boolean {
  return GetResourceState(name) === 'started';
}

export function resourceVersion(name: string): string {
  return GetResourceMetadata(name, 'version', 0) || 'unknown version';
}

export function fxExports(): any {
  return g.exports;
}

export function notifyPlayer(src: number, title: string, message: string, type: 'inform' | 'success' | 'warning' | 'error' = 'inform'): Promise<void> {
  return onMain(() => {
    if (DoesPlayerExist(String(src))) emitNet('dev_discord:notify', src, { title, message, type });
  }).catch(() => undefined);
}
