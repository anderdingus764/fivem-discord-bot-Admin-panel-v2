import { fxExports, onMain, resourceStarted } from '../core/fx';
import { log } from '../core/log';

const VMENU = 'vMenu.Enhanced';
const VMENU_REFRESH = 'vMenu.Enhanced:Permissions:Refresh';

export function refreshVMenu(src: number): boolean {
  if (!resourceStarted(VMENU)) return false;
  emit(VMENU_REFRESH, [src]);
  return true;
}

export function hasCharacter(src: number): boolean | null {
  if (!resourceStarted('ox_core')) return null;
  try {
    return Boolean(fxExports().ox_core.GetPlayer(src)?.charId);
  } catch {
    return false;
  }
}

export function knownGroups(): string[] {
  if (!resourceStarted('ox_core')) return [];
  try {
    const list: unknown = (globalThis as any).GlobalState?.groups;
    return (Array.isArray(list) ? list : []).filter((x): x is string => typeof x === 'string');
  } catch {
    return [];
  }
}

export function activeGroup(src: number): string | null {
  if (!hasCharacter(src)) return null;
  try {
    const value: unknown = fxExports().ox_core.CallPlayer(src, 'get', 'activeGroup');
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

let oxWarned = false;

export async function characterName(src: number): Promise<string | null> {
  try {
    const value = await onMain(() => {
      if (!resourceStarted('ox_core')) return null;
      const player = fxExports().ox_core.GetPlayer(src);
      if (!player?.charId) return null;
      return fxExports().ox_core.CallPlayer(src, 'get', 'name');
    });
    return typeof value === 'string' && value ? value.slice(0, 80) : null;
  } catch {
    if (!oxWarned) {
      oxWarned = true;
      log.warn('This ox_core version does not offer character names, so /player lookup will leave them out. Everything else works.');
    }
    return null;
  }
}
