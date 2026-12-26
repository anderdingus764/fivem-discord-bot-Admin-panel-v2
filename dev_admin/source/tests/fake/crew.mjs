import assert from 'node:assert/strict';
import { delay, ID, start, until } from './world.mjs';

export const RANKS = ['helper', 'moderator', 'admin', 'senior_admin', 'owner'];
const WHO = { helper: ['Hel', ID.helper], moderator: ['Mod', ID.mod], admin: ['Ada', ID.admin], senior_admin: ['Sen', ID.senior], owner: ['Boss', ID.owner] };

export async function crew(ranks, players = ['Player'], convars) {
  const w = await start(undefined, convars);
  const team = { w };
  for (const rank of ranks) team[rank] = await w.join(RANKS.indexOf(rank) + 1, ...WHO[rank]);
  team.players = [];
  for (const [i, name] of players.entries()) team.players.push(await w.join(11 + i, name, null));
  for (const rank of ranks) await until(() => /You're on duty/.test(team[rank].said()), `${rank} on duty`);
  for (const rank of ranks) await team[rank].panel();
  await until(() => players.every((_, i) => w.lua(`People.online[${11 + i}] ~= nil and People.online[${11 + i}].playerId ~= nil and People.online[${11 + i}].character ~= ''`)), 'the players');
  return team;
}

export function place(w, src, at) {
  const e = w.game.ped(src);
  Object.assign(e.now, at);
  Object.assign(e.sent, at);
  if (at.bucket !== undefined) w.game.buckets.set(Number(src), at.bucket);
}

export const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function sameSpot(a, b, what) {
  assert.ok(far(a, b) < 0.05 && Math.abs((a.h ?? 0) - (b.h ?? 0)) < 0.05 && a.bucket === b.bucket, `${what}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);
}

export const said = async (answer) => { const { ok, text } = await answer; return `${ok ? 'yes' : 'no'}: ${text}`; };

export const done = (w, action) => w.history().filter((h) => h.action === action && h.result === 'done');

export async function quiet(w, ms = 120) {
  await delay(ms);
  await until(() => !w.pending.length, 'the last work');
}
