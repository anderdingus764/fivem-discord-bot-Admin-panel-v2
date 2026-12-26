import { SearchX, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { ApiError } from '../api';
import type { Live } from '../state';
import { useAlive, useApp } from '../state';
import { Blank, Button, Dialog, Failed, Field, SearchBox, useDebounced } from './ui';

export function Confirm({ title, sub, result, bad, verb, icon, word, reason: wantsReason, busy, send, onClose }: { title: string; sub?: ReactNode; result: ReactNode; bad?: boolean; verb: string; icon: LucideIcon; word?: string; reason?: string; busy: boolean; send: (reason: string) => Promise<true | string>; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const alive = useAlive();
  const wait = wantsReason && reason.trim().length < 3 ? 'Write a reason first.' : word && typed.trim().toUpperCase() !== word ? `Type ${word} to confirm.` : null;
  const go = async () => { if (wait) return setError(wait); const answer = await send(reason.trim()); if (!alive.current) return; if (answer === true) onClose(); else setError(answer); };
  return (
    <Dialog title={title} sub={sub} onClose={onClose} footer={<><Button kind="quiet" data-autofocus={wantsReason || word ? undefined : true} onClick={onClose}>Cancel</Button><Button kind={bad ? 'danger' : 'main'} icon={icon} busy={busy} blocked={wait} onClick={() => void go()}>{verb}</Button></>}>
      <div className={`result ${bad ? 'bad' : ''}`}><span className="label">What happens</span><div>{result}</div></div>
      {wantsReason && <Field label={wantsReason} error={word ? null : error}>{(id, by) => <textarea id={id} data-autofocus aria-describedby={by} rows={2} maxLength={250} value={reason} onChange={(e) => { setReason(e.target.value); setError(null); }} />}</Field>}
      {word ? <Field label={`Type ${word} to confirm`} error={error}>{(id, by) => <input id={id} aria-describedby={by} data-autofocus={wantsReason ? undefined : true} type="text" autoComplete="off" spellCheck={false} value={typed} onChange={(e) => { setTyped(e.target.value); setError(null); }} />}</Field> : !wantsReason && error && <p className="failed" role="alert">{error}</p>}
    </Dialog>
  );
}

export function PageSearch({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  const late = useDebounced(text, 220);
  useEffect(() => { if (late !== value) onChange(late); }, [late]);
  useEffect(() => { setText(value); }, [value]);
  return <div className="page-search"><SearchBox value={text} onChange={setText} label={label} placeholder={placeholder} /></div>;
}

export function States<T>({ live, list, bones, empty, found, children }: { live: Pick<Live<unknown>, 'value' | 'retry'> & { error: ApiError | null }; list: T[]; bones: ReactNode; empty: ReactNode; found?: { what: string; reset: () => void } | undefined; children: ReactNode }) {
  if (live.error) return <Failed error={live.error} retry={live.retry} />;
  if (live.value === null) return <>{bones}</>;
  if (list.length) return <>{children}</>;
  if (found) return <Blank icon={SearchX} title="Nothing fits" action={<Button onClick={found.reset}>Show everything</Button>}>{found.what}</Blank>;
  return <>{empty}</>;
}
export const RowBones = ({ cells, rows = 9, tall }: { cells: number[]; rows?: number; tall?: boolean }) => <div className={`row-bones ${tall ? 'tall' : ''}`} role="status" aria-label="Loading">{Array.from({ length: rows }, (_, r) => <div key={r}>{cells.map((w, i) => <i key={i} style={{ width: `${w * [1, 0.8, 0.92, 0.7][(r + i) % 4]!}%` }} />)}</div>)}</div>;

export function useClaim() {
  const { run, busy, go, can, session } = useApp();
  return {
    blocked: session.duty.on ? null : 'You are off duty. Clock on first.',
    working: (id: number) => busy('report.claim', id),
    canGo: can('players.teleport'),
    claim: async (id: number, player: number | null, open = true) => {
      const done = (await run('report.claim', { id }, `Claiming report ${id}`)) === true;
      if (!done) return;
      if (player !== null && player > 0 && can('players.teleport')) void run('player.live', { id: player, action: 'teleport' }, 'Taking you there');
      if (open) go({ page: 'reports', report: id });
    },
  };
}
