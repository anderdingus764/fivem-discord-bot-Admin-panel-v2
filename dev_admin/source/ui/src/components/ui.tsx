import { Check, ChevronDown, CircleAlert, CircleCheck, Inbox, LoaderCircle, Lock, RotateCcw, Search, Unplug, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal, flushSync } from 'react-dom';
import type { ApiError } from '../api';
import { rankName } from '../format';
import { useApp, useLayer } from '../state';
import type { Rank } from '../types';

const host = () => document.querySelector('.panel') ?? document.body;

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: LucideIcon;
  kind?: 'main' | 'plain' | 'quiet' | 'danger';
  small?: boolean;
  busy?: boolean;
  blocked?: string | null | undefined;
}
export function Button({ icon: Icon, kind = 'plain', small, busy, blocked, children, className = '', onClick, ...rest }: ButtonProps) {
  const off = Boolean(blocked) || busy;
  return (
    <button type="button" {...rest} className={`btn ${kind} ${small ? 'small' : ''} ${className}`} aria-disabled={off || undefined} aria-busy={busy || undefined} data-tip={blocked || undefined}
      onClick={(e) => { if (off) e.preventDefault(); else onClick?.(e); }}>
      {busy ? <LoaderCircle className="spin" aria-hidden /> : Icon && <Icon aria-hidden />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ icon: Icon, label, keys, badge, className = '', ...rest }: { icon: LucideIcon; label: string; keys?: string; badge?: number } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...rest} className={`icon-btn ${className}`} aria-label={label} data-tip={label} data-keys={keys}>
      <Icon aria-hidden />
      {badge ? <span className="dot-count">{badge > 9 ? '9+' : badge}</span> : null}
    </button>
  );
}

export function Plate({ id, large, off }: { id: number | null; large?: boolean; off?: boolean }) {
  return <span className={`plate ${large ? 'large' : ''} ${off ? 'off' : ''}`} title={id === null ? 'Not on the server' : undefined}>{id ?? '–'}</span>;
}
export const RankTag = ({ rank }: { rank: Rank | null }) => rank && <span className="tag">{rankName[rank]}</span>;
export function Status({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'plain' | 'accent'; children: ReactNode }) {
  return <span className={`status ${tone}`}><i aria-hidden />{children}</span>;
}
export const Keys = ({ children }: { children: string }) => <kbd>{children}</kbd>;

export function Segmented<T extends string>({ label, value, options, onChange, blocked }: { label: string; value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void; blocked?: string | null }) {
  const move = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step || blocked) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    const group = e.currentTarget;
    flushSync(() => onChange(options[(i + step + options.length) % options.length]!.value));
    group.querySelector<HTMLElement>('[aria-checked=true]')?.focus();
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={move}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} aria-disabled={blocked ? true : undefined} data-tip={blocked ?? undefined} onClick={() => { if (!blocked) onChange(o.value); }}>
          {o.label}{o.count !== undefined && <span className="n">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function SearchBox({ value, onChange, label, placeholder, inputRef }: { value: string; onChange: (v: string) => void; label: string; placeholder: string; inputRef?: RefObject<HTMLInputElement | null> }) {
  return (
    <div className="search">
      <Search aria-hidden />
      <input ref={inputRef} type="text" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} placeholder={placeholder} spellCheck={false} maxLength={60} />
      {value && <IconButton icon={X} label="Clear" onClick={() => onChange('')} />}
    </div>
  );
}
export function useDebounced<T>(value: T, ms = 140): T {
  const [late, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return late;
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (id: string, describedBy: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={`field ${error ? 'wrong' : ''}`}>
      <label htmlFor={id}>{label}</label>
      {children(id, `${id}-h`)}
      <p id={`${id}-h`} className="hint">{error ? <><CircleAlert aria-hidden />{error}</> : hint}</p>
    </div>
  );
}

export interface MenuItem { label: string; icon?: LucideIcon; run?: () => void; danger?: boolean; checked?: boolean; blocked?: string | null; keys?: string; separate?: boolean }
export function Menu({ at, items, label, onClose, width }: { at: { x: number; y: number }; items: MenuItem[]; label: ReactNode; onClose: () => void; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [spot, place] = useState({ left: at.x, top: at.y, ready: false });
  const before = useRef(document.activeElement as HTMLElement | null);
  useLayer(true, onClose);
  useLayoutEffect(() => {
    const box = ref.current!.getBoundingClientRect();
    const room = host().getBoundingClientRect();
    place({ left: Math.max(room.left + 8, Math.min(at.x, room.right - box.width - 8)), top: at.y + box.height > room.bottom - 8 ? Math.max(room.top + 8, at.y - box.height) : at.y, ready: true });
    (ref.current!.querySelector<HTMLElement>('[aria-checked=true]') ?? ref.current!.querySelector<HTMLElement>('button'))?.focus();
    const old = before.current;
    return () => { if (old?.isConnected && (document.activeElement === document.body || !document.activeElement)) old.focus(); };
  }, [at.x, at.y]);
  const keys = (e: KeyboardEvent) => {
    const all = [...ref.current!.querySelectorAll<HTMLElement>('button')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (e.key === 'Tab') { e.preventDefault(); onClose(); }
    if (to === null) return;
    e.preventDefault();
    all[(to + all.length) % all.length]?.focus();
  };
  return createPortal(
    <>
      <div className="catcher" onMouseDown={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <div ref={ref} className="menu" role="menu" style={{ left: spot.left, top: spot.top, visibility: spot.ready ? 'visible' : 'hidden', minWidth: width }} onKeyDown={keys}>
        {label && <div className="menu-title">{label}</div>}
        {items.map((m) => (
          <button key={m.label} type="button" role={m.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={m.checked} aria-disabled={m.blocked ? true : undefined} data-tip={m.blocked || undefined}
            className={`${m.danger ? 'danger' : ''} ${m.separate ? 'separate' : ''}`} onClick={() => { if (m.blocked) return; onClose(); m.run?.(); }}>
            {m.checked !== undefined ? <Check aria-hidden className={m.checked ? '' : 'hidden'} /> : m.icon && <m.icon aria-hidden />}
            <span>{m.label}</span>
            {m.keys && <Keys>{m.keys}</Keys>}
          </button>
        ))}
      </div>
    </>, host());
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [at, open] = useState<{ x: number; y: number } | null>(null);
  const show = () => { const b = ref.current!.getBoundingClientRect(); open({ x: b.left, y: b.bottom + 4 }); };
  return (
    <>
      <button ref={ref} type="button" className="select" aria-haspopup="menu" aria-expanded={Boolean(at)} aria-label={`${label}: ${options.find((o) => o.value === value)?.label}`} onClick={show}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); show(); } }}>
        <span>{options.find((o) => o.value === value)?.label}</span><ChevronDown aria-hidden />
      </button>
      {at && <Menu at={at} label={null} width={ref.current?.offsetWidth} onClose={() => open(null)} items={options.map((o) => ({ label: o.label, checked: o.value === value, run: () => onChange(o.value) }))} />}
    </>
  );
}

function useTrap(ref: RefObject<HTMLElement | null>, open: boolean, modal: boolean) {
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const box = ref.current!;
    if (modal) (box.querySelector<HTMLElement>('[data-autofocus]') ?? box.querySelector<HTMLElement>('.dialog-body input, .dialog-body textarea, .dialog-body button') ?? box.querySelector<HTMLElement>('button') ?? box).focus();
    const tab = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Tab' || !modal) return;
      const all = [...box.querySelectorAll<HTMLElement>('button, input, textarea, [tabindex="0"]')].filter((x) => x.offsetParent !== null && x.tabIndex >= 0);
      const first = all[0], last = all.at(-1);
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    box.addEventListener('keydown', tab);
    return () => { box.removeEventListener('keydown', tab); if (before?.isConnected) before.focus(); };
  }, [open, modal, ref]);
}

export function Dialog({ title, sub, onClose, children, footer, wide }: { title: string; sub?: ReactNode; onClose: () => void; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useLayer(true, onClose);
  useTrap(ref, true, true);
  return createPortal(
    <div className="shade" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={ref} className={`dialog ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
        <header><div><h2 id={id}>{title}</h2>{sub && <div className="sub">{sub}</div>}</div><IconButton icon={X} label="Close" keys="Esc" onClick={onClose} /></header>
        <div className="dialog-body">{children}</div>
        <footer>{footer}</footer>
      </div>
    </div>, host());
}

export function Tooltips() {
  const [tip, set] = useState<{ text: string; keys: string | undefined; x: number; y: number; side: 'under' | 'over' | 'right' } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let timer = 0;
    const show = (e: Event, wait: number) => {
      const el = (e.target as HTMLElement).closest?.<HTMLElement>('[data-tip]');
      clearTimeout(timer);
      if (!el) return set(null);
      timer = window.setTimeout(() => {
        if (!el.isConnected) return;
        const b = el.getBoundingClientRect();
        const side = el.dataset.side === 'right' ? 'right' : b.top < 110 ? 'under' : 'over';
        set({ text: el.dataset.tip!, keys: el.dataset.keys, x: side === 'right' ? b.right + 8 : b.left + b.width / 2, y: side === 'right' ? b.top + b.height / 2 : side === 'under' ? b.bottom + 7 : b.top - 7, side });
      }, wait);
    };
    const over = (e: Event) => show(e, 320);
    const focus = (e: Event) => { if ((e.target as HTMLElement).matches?.(':focus-visible')) show(e, 60); };
    const hide = () => { clearTimeout(timer); set(null); };
    document.addEventListener('mouseover', over);
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', hide);
    document.addEventListener('mousedown', hide, true);
    document.addEventListener('scroll', hide, true);
    return () => { hide(); document.removeEventListener('mouseover', over); document.removeEventListener('focusin', focus); document.removeEventListener('focusout', hide); document.removeEventListener('mousedown', hide, true); document.removeEventListener('scroll', hide, true); };
  }, []);
  useLayoutEffect(() => {
    if (!tip || !ref.current) return;
    const w = ref.current.offsetWidth;
    const h = ref.current.offsetHeight;
    ref.current.style.left = `${Math.max(8, Math.min(tip.side === 'right' ? tip.x : tip.x - w / 2, innerWidth - w - 8))}px`;
    ref.current.style.top = `${tip.side === 'right' ? tip.y - h / 2 : tip.side === 'under' ? tip.y : tip.y - h}px`;
  }, [tip]);
  return tip && createPortal(<div ref={ref} className="tooltip" role="tooltip">{tip.text}{tip.keys && <Keys>{tip.keys}</Keys>}</div>, document.body);
}

export function Toasts() {
  const { toasts, dismiss } = useApp();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          {t.tone === 'pending' ? <LoaderCircle className="spin" aria-hidden /> : t.tone === 'ok' ? <CircleCheck aria-hidden /> : <CircleAlert aria-hidden />}
          <p>{t.text}</p>
          {t.retry && <Button small kind="quiet" onClick={t.retry}>Try again</Button>}
          {t.tone !== 'pending' && <IconButton icon={X} label="Dismiss" onClick={() => dismiss(t.id)} />}
        </div>
      ))}
    </div>
  );
}

export function Blank({ icon: Icon = Inbox, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="blank"><Icon aria-hidden /><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}
export function Failed({ error, retry }: { error: ApiError; retry: () => void }) {
  if (error.reason === 'denied') return <Blank icon={Lock} title="You no longer have access to this">{error.message}</Blank>;
  if (error.reason === 'offline') return <Blank icon={Unplug} title="No connection to the server" action={<Button icon={RotateCcw} onClick={retry}>Try again</Button>}>{error.message}</Blank>;
  return <Blank icon={CircleAlert} title="This could not be loaded" action={<Button icon={RotateCcw} onClick={retry}>Try again</Button>}>{error.message}</Blank>;
}
export const Bones = ({ rows = 6, height = 1 }: { rows?: number; height?: number }) => (
  <div className="bones" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <i key={i} style={{ height: `${height}rem`, width: `${[92, 78, 86, 64, 90, 72, 81, 58][i % 8]}%` }} />)}</div>
);

export function useWindow(count: number, rem: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, set] = useState({ from: 0, to: 40, size: rem * 16 });
  const refresh = useRef(() => {});
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const size = rem * parseFloat(getComputedStyle(document.documentElement).fontSize);
      const from = Math.max(0, Math.floor(el.scrollTop / size) - 6);
      const to = Math.min(count, Math.ceil((el.scrollTop + el.clientHeight) / size) + 6);
      set((v) => (v.from === from && v.to === to && v.size === size ? v : { from, to, size }));
    };
    refresh.current = update;
    update();
    el.addEventListener('scroll', update, { passive: true });
    const watch = new ResizeObserver(update);
    watch.observe(el);
    return () => { el.removeEventListener('scroll', update); watch.disconnect(); };
  }, [count, rem]);
  const reveal = (i: number) => {
    const el = ref.current;
    if (!el) return;
    if (i * view.size < el.scrollTop) el.scrollTop = i * view.size;
    else if ((i + 1) * view.size > el.scrollTop + el.clientHeight) el.scrollTop = (i + 1) * view.size - el.clientHeight;
    refresh.current();
  };
  const toTop = () => { if (ref.current) ref.current.scrollTop = 0; refresh.current(); };
  return { ref, ...view, reveal, toTop };
}
