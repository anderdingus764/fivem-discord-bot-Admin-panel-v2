import { ApiError, type Api, type Calls, type Reason, type Topics } from './api';
import { serverTime } from './format';
import type { FromGame, Host } from './host';
import { shapes, shapeScreen } from './shape';

type Data = { type: 'data'; id: number; value: unknown; at?: number };
type Lost = { type: 'lost'; id: number; reason: Reason; message: string };
type Answer = { type: 'answer'; id: number; ok: boolean; reason?: Reason; text: string };
type Keys = { type: 'keys'; keys: Host['keys'] };
type Incoming = FromGame | Data | Lost | Answer | Keys;

const resource = (globalThis as { GetParentResourceName?: () => string }).GetParentResourceName?.() ?? 'dev_admin';
async function send(name: string, body: unknown): Promise<void> {
  const answer = await fetch(`https://${resource}/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) });
  if (!answer.ok) throw new Error(name);
}
const quiet = (name: string, body: unknown) => { send(name, body).catch(() => {}); };
const known = new Set<Reason>(['timeout', 'offline', 'denied', 'gone', 'failed']);
const failure = (reason: Reason | undefined, message: string) => new ApiError(reason && known.has(reason) ? reason : 'failed', message);
const NO_GAME = 'The game did not answer. Close the panel and open it again.';

export function gameHost(): Host {
  let number = 0;
  let beat = 0;
  const watches = new Map<number, { topic: keyof Topics; value: (v: never) => void; failed: (e: ApiError) => void; timer: number }>();
  const calls = new Map<number, { done: (text: string) => void; failed: (e: ApiError) => void }>();
  const listeners = new Set<(m: FromGame) => void>();

  const api: Api = {
    call<K extends keyof Calls>(name: K, args: Calls[K]) {
      return new Promise<string>((done, failed) => {
        const id = ++number;
        calls.set(id, { done, failed });
        setTimeout(() => calls.delete(id), 30_000);
        send('call', { id, name, args }).catch(() => { calls.delete(id); failed(new ApiError('offline', NO_GAME)); });
      });
    },
    watch<K extends keyof Topics>(topic: K, args: Topics[K]['args'], value: (v: Topics[K]['value']) => void, failed: (e: ApiError) => void) {
      const id = ++number;
      const timer = window.setTimeout(() => failed(new ApiError('offline', 'The server did not answer within 10 seconds.')), 10_000);
      watches.set(id, { topic, value: value as (v: never) => void, failed, timer });
      send('watch', { id, topic, args }).catch(() => failed(new ApiError('offline', NO_GAME)));
      return () => { clearTimeout(timer); watches.delete(id); quiet('unwatch', { id }); };
    },
  };

  const host: Host = {
    api,
    keys: { panel: 'F6', pop: 'F7', claim: 'F9' },
    listen(f) { listeners.add(f); return () => listeners.delete(f); },
    move(mode, cursor) {
      quiet('move', { mode, cursor });
      clearInterval(beat);
      if (cursor) beat = window.setInterval(() => quiet('alive', {}), 2000);
    },
    watchNext: (step) => quiet('watchNext', { step }),
    claim: (report) => quiet('claim', { report }),
  };

  addEventListener('message', (e: MessageEvent<Incoming>) => {
    const m = e.data;
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return;
    if (m.type === 'open') serverTime.forget();
    if (m.type === 'data') serverTime.heard(m.at);
    if (m.type === 'data' || m.type === 'lost') {
      const w = watches.get(m.id);
      if (!w) return;
      clearTimeout(w.timer);
      if (m.type === 'data') w.value(shapes[w.topic](m.value) as never); else w.failed(failure(m.reason, m.message));
    } else if (m.type === 'answer') {
      const c = calls.get(m.id);
      calls.delete(m.id);
      if (m.ok) c?.done(m.text); else c?.failed(failure(m.reason, m.text));
    } else if (m.type === 'keys') Object.assign(host.keys, m.keys);
    else {
      if (m.type === 'close') clearInterval(beat);
      if (m.type === 'cursor' && m.on) { clearInterval(beat); beat = window.setInterval(() => quiet('alive', {}), 2000); }
      const known = m.type === 'screen' ? { ...m, screen: shapeScreen(m.screen) } : m;
      for (const f of listeners) f(known);
    }
  });
  quiet('ready', {});
  return host;
}
