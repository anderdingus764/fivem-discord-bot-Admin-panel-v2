import { Ban, Eye, EyeOff, HeartPlus, HeartPulse, Magnet, MapPin, MessageSquare, Snowflake, TriangleAlert, Undo2, UserX, type LucideIcon } from 'lucide-react';
import { outranks, rankName } from '../format';
import { useApp } from '../state';
import type { LiveAction, Permission, Rank } from '../types';

export interface Target { id: number; name: string; character: string; rank: Rank | null; frozen?: boolean; spectating?: boolean; canReturn?: boolean; leftAt?: number | null }
export type DialogKind = 'message' | 'warn' | 'kick' | 'ban';
export interface PlayerAction { key: string; label: string; icon: LucideIcon; danger?: boolean; blocked: string | null; busy: boolean; pressed?: boolean; run: () => void }

export const REASONS: Record<'warn' | 'kick' | 'ban', string[]> = {
  warn: ['Random deathmatch', 'Vehicle deathmatch', 'Breaking character', 'Disrespect', 'Powergaming'],
  kick: ['Not responding to staff', 'Inappropriate name', 'Bug that needs a rejoin', 'Repeated rule breaks'],
  ban: ['Random deathmatch, repeated', 'Harassment', 'Combat logging', 'Exploiting a bug', 'Cheating'],
};

export function usePlayerActions(p: Target | null, setOpen: (kind: DialogKind) => void): PlayerAction[] {
  const { can, run, busy, session } = useApp();
  if (!p) return [];

  const gone = p.leftAt ? `${p.name} is not on the server.` : null;
  const higher = outranks(session.rank, p.rank) ? null : `${p.name} is ${rankName[p.rank!]}. You can only act on lower ranks.`;
  const live = (action: LiveAction, on: boolean | undefined, pending: string) => () => void run('player.live', { id: p.id, action, ...(on === undefined ? {} : { on }) }, pending);
  const all: (Omit<PlayerAction, 'blocked' | 'busy'> & { permission: Permission | null; ranked?: boolean; offline?: boolean; live?: LiveAction; extra?: string | null })[] = [
    { key: 'message', label: 'Message', icon: MessageSquare, permission: 'players.message', run: () => setOpen('message') },
    { key: 'teleport', label: 'Go to', icon: MapPin, permission: 'players.teleport', live: 'teleport', run: live('teleport', undefined, `Teleporting to ${p.name}`) },
    { key: 'bring', label: 'Bring', icon: Magnet, permission: 'players.bring', ranked: true, live: 'bring', run: live('bring', undefined, `Bringing ${p.name}`) },
    { key: 'return', label: 'Return', icon: Undo2, permission: 'players.return', ranked: true, live: 'return', extra: p.canReturn === false ? 'Nobody has brought them, so there is no place to return to.' : null, run: live('return', undefined, `Returning ${p.name}`) },
    { key: 'spectate', label: p.spectating ? 'Stop spectating' : 'Spectate', icon: p.spectating ? EyeOff : Eye, permission: 'players.spectate', live: 'spectate', pressed: Boolean(p.spectating), run: live('spectate', !p.spectating, p.spectating ? 'Going back' : `Starting to spectate ${p.name}`) },
    { key: 'freeze', label: p.frozen ? 'Unfreeze' : 'Freeze', icon: Snowflake, permission: 'players.freeze', ranked: true, live: 'freeze', pressed: Boolean(p.frozen), run: live('freeze', !p.frozen, p.frozen ? `Unfreezing ${p.name}` : `Freezing ${p.name}`) },
    { key: 'heal', label: 'Heal', icon: HeartPlus, permission: 'players.heal', live: 'heal', run: live('heal', undefined, `Healing ${p.name}`) },
    { key: 'revive', label: 'Revive', icon: HeartPulse, permission: 'players.revive', live: 'revive', extra: session.limits.revive, run: live('revive', undefined, `Reviving ${p.name}`) },
    { key: 'warn', label: 'Warn', icon: TriangleAlert, danger: true, permission: 'players.warn', ranked: true, offline: true, run: () => setOpen('warn') },
    { key: 'kick', label: 'Kick', icon: UserX, danger: true, permission: 'players.kick', ranked: true, run: () => setOpen('kick') },
    { key: 'ban', label: 'Ban', icon: Ban, danger: true, permission: can('players.ban.temporary') ? 'players.ban.temporary' : 'players.ban.permanent', ranked: true, offline: true, extra: session.limits.ban, run: () => setOpen('ban') },
  ];
  const off = session.duty.on ? null : 'You are off duty. Clock on first.';
  return all.filter((a) => a.permission && can(a.permission)).map((a) => ({
    key: a.key, label: a.label, icon: a.icon, danger: a.danger ?? false, pressed: a.pressed, run: a.run,
    blocked: off ?? (a.offline ? null : gone) ?? (a.ranked ? higher : null) ?? a.extra ?? null,
    busy: a.live ? busy('player.live', p.id, a.live) : false,
  }));
}

export const LENGTHS = [{ value: '3600', label: '1 hour' }, { value: '21600', label: '6 hours' }, { value: '86400', label: '1 day' }, { value: '259200', label: '3 days' }, { value: '604800', label: '1 week' }, { value: '2592000', label: '30 days' }];
