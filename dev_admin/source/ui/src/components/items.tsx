import { Eraser, Package, PackageMinus, PackagePlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { count, kilos, plural } from '../format';
import { useAlive, useApp, useLive } from '../state';
import type { Item, Profile, Slot } from '../types';
import { Blank, Bones, Button, Dialog, Failed, Field, Plate, SearchBox } from './ui';

const missing = new Set<string>();
export function Picture({ src, label }: { src: string | null; label: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || src === broken || missing.has(src)) return <span className="no-picture" aria-hidden>{label.slice(0, 2)}</span>;
  return <img src={src} alt="" draggable={false} onError={() => { missing.add(src); setBroken(src); }} />;
}

export function Amount({ id, by, value, max, onChange }: { id: string; by: string; value: string; max: number; onChange: (v: string) => void }) {
  const n = Number(value) || 0;
  return <div className="amount"><Button aria-label="One less" onClick={() => onChange(String(Math.max(1, n - 1)))}>−</Button><input id={id} aria-describedby={by} type="text" inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 7))} /><Button aria-label="One more" onClick={() => onChange(String(max ? Math.min(max, n + 1) : n + 1))}>+</Button>{max > 0 && <Button kind="quiet" onClick={() => onChange(String(max))}>Max {count(max)}</Button>}</div>;
}

export function GiveDialog({ p, onClose }: { p: Profile; onClose: () => void }) {
  const { run, busy } = useApp();
  const alive = useAlive();
  const items = useLive('items', null);
  const [text, setText] = useState('');
  const [item, setItem] = useState<Item | null>(null);
  const [amount, setAmount] = useState('1');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const found = useMemo(() => (items.value ?? []).filter((i) => `${i.label} ${i.name}`.toLowerCase().includes(text.trim().toLowerCase())), [items.value, text]);
  const room = p.inventory.maxWeight - p.inventory.weight;
  const most = item ? (item.weight ? Math.floor(room / item.weight) : 1_000_000) : 0;
  const n = Number(amount) || 0;
  const tooMuch = item && n > most ? (most ? `Only ${count(most)} fit. ${p.name} can carry ${kilos(room)} more.` : `Not even one fits. ${p.name} can carry ${kilos(room)} more.`) : null;
  const ready = item && n > 0 && !tooMuch && reason.trim().length >= 3;
  const send = async () => {
    const answer = await run('inventory.give', { id: p.id, item: item!.name, count: n, reason: reason.trim() }, `Giving ${count(n)} ${item!.label} to ${p.name}`);
    if (!alive.current) return;
    if (answer === true) onClose(); else setError(answer);
  };
  return (
    <Dialog wide title="Give an item" sub={<><Plate id={p.id} /> {p.name}</>} onClose={onClose} footer={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="main" icon={PackagePlus} busy={busy('inventory.give', p.id)} blocked={ready ? null : !item ? 'Choose an item first.' : tooMuch ?? (n < 1 ? 'Enter an amount.' : 'Write a reason first.')} onClick={() => void send()}>{item && n > 0 ? `Give ${count(n)} ${item.label}` : 'Give item'}</Button></>}>
      <div className="give">
        <div className="pick">
          <SearchBox value={text} onChange={setText} label="Search items" placeholder="Search items" />
          <div className="pick-list" role="listbox" aria-label="Items">
            {items.error ? <Failed error={items.error} retry={items.retry} /> : !items.value ? <Bones rows={5} height={1.8} /> : !found.length ? <Blank icon={Package} title="No item fits">Check the spelling.</Blank> : found.map((i) => <button key={i.name} type="button" role="option" aria-selected={item?.name === i.name} onClick={() => { setItem(i); setError(null); }}><Picture src={i.image} label={i.label} /><span>{i.label}</span><small className="num">{i.weight ? kilos(i.weight) : 'No weight'}</small></button>)}
          </div>
        </div>
        <div className="stack">
          <Field label="Amount" error={tooMuch} hint={item?.weight ? `${kilos(item.weight * n)} in total. Room for ${kilos(room)}.` : item ? 'This item has no weight.' : 'Choose an item first.'}>{(id, by) => <Amount id={id} by={by} value={amount} max={item ? Math.max(1, Math.min(most, 100_000)) : 0} onChange={(v) => { setAmount(v); setError(null); }} />}</Field>
          <Field label="Reason" hint="Goes into the log with your name." error={error}>{(id, by) => <textarea id={id} aria-describedby={by} rows={2} maxLength={200} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} />}</Field>
        </div>
      </div>
    </Dialog>
  );
}

export function TakeDialog({ p, slot, onClose }: { p: Profile; slot: Slot; onClose: () => void }) {
  const { run, busy } = useApp();
  const alive = useAlive();
  const live = p.inventory.items.find((i) => i.slot === slot.slot && i.item === slot.item);
  const [amount, setAmount] = useState(slot.count === 1 ? '1' : String(slot.count));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const n = Number(amount) || 0;
  const most = live?.count ?? 0;
  const wrong = !live ? `${p.name} no longer has this item in that slot.` : n > most ? `${p.name} has only ${count(most)}.` : null;
  const ready = !wrong && n > 0 && reason.trim().length >= 3;
  const send = async () => {
    const answer = await run('inventory.take', { id: p.id, slot: slot.slot, item: slot.item, count: n, reason: reason.trim() }, `Taking ${count(n)} ${slot.label}`);
    if (!alive.current) return;
    if (answer === true) onClose(); else setError(answer);
  };
  return (
    <Dialog title={`Take ${slot.label}`} sub={<><Plate id={p.id} /> {p.name}</>} onClose={onClose} footer={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="danger" icon={PackageMinus} busy={busy('inventory.take', p.id)} blocked={ready ? null : wrong ?? (n < 1 ? 'Enter an amount.' : 'Write a reason first.')} onClick={() => void send()}>{n > 0 ? `Take ${count(n)} ${slot.label}` : 'Take'}</Button></>}>
      <Field label="Amount" error={wrong} hint={`${p.name} has ${count(most)}.`}>{(id, by) => <Amount id={id} by={by} value={amount} max={Math.max(1, most)} onChange={setAmount} />}</Field>
      <Field label="Reason" hint="Goes into the log with your name." error={error}>{(id, by) => <textarea id={id} data-autofocus aria-describedby={by} rows={2} maxLength={200} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} />}</Field>
    </Dialog>
  );
}

export function ClearDialog({ p, onClose }: { p: Profile; onClose: () => void }) {
  const { run, busy } = useApp();
  const alive = useAlive();
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const word = `CLEAR ${p.id}`;
  const ready = reason.trim().length >= 3 && typed.trim().toUpperCase() === word;
  const send = async () => {
    const answer = await run('inventory.clear', { id: p.id, reason: reason.trim() }, `Clearing the inventory of ${p.name}`);
    if (!alive.current) return;
    if (answer === true) onClose(); else setError(answer);
  };
  return (
    <Dialog title="Clear this inventory" sub={<><Plate id={p.id} /> {p.name}</>} onClose={onClose} footer={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="danger" icon={Eraser} busy={busy('inventory.clear', p.id)} blocked={ready ? null : reason.trim().length < 3 ? 'Write a reason first.' : `Type ${word} to confirm.`} onClick={() => void send()}>Clear inventory</Button></>}>
      <div className="result bad"><span className="label">What happens</span><p>{p.name} loses {plural(p.inventory.items.length, 'stack')} with {kilos(p.inventory.weight)}, including money and weapons. This cannot be undone. The log keeps a list of what was there.</p></div>
      <Field label="Reason" hint="Goes into the log with your name." error={error}>{(id, by) => <textarea id={id} data-autofocus aria-describedby={by} rows={2} maxLength={200} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} />}</Field>
      <Field label={`Type ${word} to confirm`}>{(id, by) => <input id={id} aria-describedby={by} type="text" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} />}</Field>
    </Dialog>
  );
}
