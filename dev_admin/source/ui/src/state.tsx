import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, withTimeout, type Api, type Calls, type Topics } from './api';
import { serverTime } from './format';
import { setPrefs, sound } from './prefs';
import type { Permission, Session } from './types';

export type PageId = 'dashboard' | 'players' | 'reports' | 'punishments' | 'inventory' | 'vehicles' | 'world' | 'resources' | 'staff' | 'logs' | 'tools' | 'settings';
export type Place = { page: PageId; player?: number; report?: number; text?: string };

export interface Toast { id: number; tone: 'pending' | 'ok' | 'bad'; text: string; retry?: () => void }

interface App {
  api: Api;
  keys: { panel: string; pop: string; claim: string };
  session: Session;
  place: Place;
  go(place: Place): void;
  can(permission: Permission): boolean;
  run<K extends keyof Calls>(name: K, args: Calls[K], pending: string, quiet?: boolean, heard?: (text: string) => void): Promise<true | string>;
  busy(name: keyof Calls, id?: number | string, action?: string): boolean;
  toasts: Toast[];
  dismiss(id: number): void;
  now: number;
  close(): void;
}

const Context = createContext<App | null>(null);
export const useApp = (): App => {
  const app = useContext(Context);
  if (!app) throw new Error('useApp needs AppProvider');
  return app;
};

type Layer = { close: () => void };
const layers: Layer[] = [];
export function useLayer(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return;
    const layer = { close: () => latest.current() };
    layers.push(layer);
    return () => { layers.splice(layers.indexOf(layer), 1); };
  }, [open]);
}
export const hasLayer = () => layers.length > 0;
export function useAlive() {
  const alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return alive;
}
export const afterSending = (sent: string) => (now: string) => (now.startsWith(sent) ? now.slice(sent.length).trimStart() : now);
export function closeTopLayer(): boolean {
  const top = layers.at(-1);
  top?.close();
  return Boolean(top);
}

export interface Live<T> { value: T | null; error: ApiError | null; retry(): void }
export function useLive<K extends keyof Topics>(topic: K, args: Topics[K]['args'], api?: Api, on = true): Live<Topics[K]['value']> {
  const app = useContext(Context);
  const source = api ?? app!.api;
  const [state, set] = useState<{ key: unknown; value: Topics[K]['value'] | null; error: ApiError | null }>({ key: args, value: null, error: null });
  const [round, again] = useState(0);
  useEffect(() => {
    set({ key: args, value: null, error: null });
    if (!on) return;
    return source.watch(topic, args, (value) => set({ key: args, value, error: null }), (error) => set({ key: args, value: null, error }));
  }, [source, topic, args, round, on]);
  const fresh = state.key === args;
  return { value: fresh ? state.value : null, error: fresh ? state.error : null, retry: () => again((n) => n + 1) };
}

export function AppProvider({ api, keys, session, start, close, children }: { api: Api; keys: App['keys']; session: Session; start: Place; close: () => void; children: ReactNode }) {
  const [place, setPlace] = useState<Place>(start);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [running, setRunning] = useState<ReadonlySet<string>>(new Set());
  const active = useRef(new Set<string>());
  const number = useRef(0);
  const [now, setNow] = useState(serverTime.now);

  useEffect(() => { const t = setInterval(() => setNow(serverTime.now()), 1000); return () => clearInterval(t); }, []);

  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), []);
  const show = useCallback((toast: Toast) => setToasts((all) => (all.some((t) => t.id === toast.id) ? all.map((t) => (t.id === toast.id ? toast : t)) : [...all, toast].slice(-4))), []);

  const run = useCallback(async <K extends keyof Calls>(name: K, args: Calls[K], pending: string, quiet = false, heard?: (text: string) => void): Promise<true | string> => {
    const it = args as { id?: number; tool?: string; name?: string; action?: string };
    const key = keyOf(name, it.id ?? it.tool ?? it.name, it.action);
    if (active.current.has(key)) return 'This is still running.';
    active.current.add(key);
    setRunning(new Set(active.current));
    const id = ++number.current;
    if (!quiet) show({ id, tone: 'pending', text: pending });
    try {
      const text = await withTimeout(api.call(name, args));
      heard?.(text);
      if (!quiet) { show({ id, tone: 'ok', text }); sound('ok'); setTimeout(() => dismiss(id), 4500); }
      return true;
    } catch (error) {
      const text = error instanceof ApiError ? error.message : 'Something went wrong. Look at what changed before you try again.';
      if (!quiet) { sound('bad'); show({ id, tone: 'bad', text, retry: () => { dismiss(id); void run(name, args, pending, quiet, heard); } }); }
      return text;
    } finally {
      active.current.delete(key);
      setRunning(new Set(active.current));
    }
  }, [api, dismiss, show]);

  const go = useCallback((next: Place) => { setPlace(next); setPrefs({ page: next.page }); }, []);

  const granted = useMemo(() => new Set(session.permissions), [session.permissions]);
  const app: App = {
    api, keys, session, place, go, run, toasts, dismiss, now, close,
    can: (p) => session.connected && granted.has(p),
    busy: (name, id, action) => running.has(keyOf(name, id, action)),
  };
  return <Context.Provider value={app}>{children}</Context.Provider>;
}

const keyOf = (name: string, id?: number | string, action?: string) => `${name}:${id ?? ''}:${action ?? ''}`;
