import { useEffect, useRef, useState } from 'react';
import { Check, Grid3X3, Plus, RotateCcw } from 'lucide-react';
import { Modal } from '../components/ui/Modal';
import { useLedger } from '../store/LedgerContext';
import { newUuid } from '../lib/supabaseRepo';
import { distributeCents, savedCents, validateChallenge, type ChallengeAction, type SavingChallenge } from '../lib/savingChallenges';
import type { CurrencyCode } from '../types/ledger';

const currencies: CurrencyCode[] = ['INR', 'USD', 'EUR', 'GBP'];
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const money = (cents: number, currency: CurrencyCode, masked = false) =>
  masked ? '••••' : new Intl.NumberFormat('en', { style: 'currency', currency,
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 }).format(cents / 100);
function cents(value: string) {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) return NaN;
  return Math.round(Number(value) * 100);
}
type DraftBox = { id: string; amount: string; contributionId?: string };
type Draft = { id: string; name: string; target: string; currency: CurrencyCode; count: string;
  startDate: string; targetDate: string; description: string; frequency: string; boxes: DraftBox[]; version?: number };
function fresh(currency: CurrencyCode): Draft {
  return { id: newUuid(), name: '', target: '10000', currency, count: '20', startDate: today(),
    targetDate: '', description: '', frequency: '', boxes: distributeCents(1000000, 20)
      .map(n => ({ id: newUuid(), amount: String(n / 100) })) };
}
export function SavingChallengesPage() {
  const { data, runSavingChallenge, sessionMode, isOnline } = useLedger();
  const challenges = data.savingChallenges ?? [];
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [boxId, setBoxId] = useState<string | null>(null);
  const [undoId, setUndoId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [walletId, setWalletId] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const pending = useRef<ChallengeAction | null>(null);
  const checked = useRef(new Set<string>());
  const [error, setError] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const current = challenges.find(c => c.id === selected) ?? challenges[0];
  const masked = data.profile.maskAmounts;
  const offline = sessionMode === 'supabase' && !isOnline;
  useEffect(() => {
    if (!current?.targetDate || current.status !== 'active' || offline) return;
    const key = `${current.id}-${current.targetDate}-${today()}`;
    if (checked.current.has(key)) return;
    checked.current.add(key);
    void runSavingChallenge({ kind: 'check-date', id: current.id, today: today() }).catch(() => {
      checked.current.delete(key);
    });
  }, [current?.id, current?.targetDate, current?.status, offline, runSavingChallenge]);
  async function execute(action: ChallengeAction) {
    if (busyRef.current) return false;
    busyRef.current = true; setBusy(true); setError('');
    try { await runSavingChallenge(action); return true; }
    catch (e) {
      const message = e instanceof Error ? e.message : 'The operation could not be confirmed. Retry to check.';
      setError(message);
      if (message.includes('Insufficient wallet balance')) pending.current = null;
      return false;
    }
    finally { busyRef.current = false; setBusy(false); }
  }
  function openCreate() { setError(''); setDraft(fresh(data.profile.currency)); }
  function openEdit(c: SavingChallenge) {
    setError('');
    setDraft({ id: c.id, name: c.name, target: String(c.targetCents / 100), currency: c.currency,
      count: String(c.boxes.length), startDate: c.startDate, targetDate: c.targetDate ?? '',
      description: c.description, frequency: c.frequency ?? '', version: c.version,
      boxes: c.boxes.map(b => ({ id: b.id, amount: String(b.cents / 100), contributionId: b.contributionId })) });
  }
  function regenerate(d: Draft) {
    try {
      const amounts = distributeCents(cents(d.target), Number(d.count));
      setDraft({ ...d, boxes: amounts.map(n => ({ id: newUuid(), amount: String(n / 100) })) });
      setError('');
    } catch (e) { setError((e as Error).message); }
  }
  async function submitDraft(e: React.FormEvent) {
    e.preventDefault(); if (!draft) return;
    const boxes = draft.boxes.map(b => ({ id: b.id, cents: cents(b.amount),
      ...(b.contributionId ? { contributionId: b.contributionId } : {}) }));
    const fields = { name: draft.name.trim(), targetCents: cents(draft.target), startDate: draft.startDate,
      targetDate: draft.targetDate, description: draft.description, frequency: draft.frequency, boxes };
    const original = challenges.find(c => c.id === draft.id);
    if (boxes.some(b => b.cents % 100 !== 0 &&
        !original?.boxes.some(old => old.id === b.id && old.cents === b.cents))) {
      setError('New or changed box amounts must be whole units.');
      return;
    }
    try { validateChallenge(fields); } catch (e) { setError((e as Error).message); return; }
    const action: ChallengeAction = draft.version === undefined
      ? { kind: 'create', challenge: { ...fields, id: draft.id, walletId: newUuid(), currency: draft.currency,
          status: 'active', contributions: [], milestones: [], version: 1 } }
      : { kind: 'edit', id: draft.id, version: draft.version, ...fields };
    if (await execute(action)) { setSelected(draft.id); setDraft(null); }
  }
  function openBox(id: string) {
    pending.current = null; setError(''); setBoxId(id);
    setWalletId(data.wallets.find(w => w.currency === current?.currency && w.id !== current?.walletId)?.id ?? '');
  }
  async function confirmSave() {
    const selectedBox = current?.boxes.find(b => b.id === boxId);
    if (!current || !boxId || !walletId || !selectedBox) return;
    const action = pending.current ?? { kind: 'save' as const, id: current.id, boxId, walletId, cents: selectedBox.cents,
      operationId: newUuid(), at: new Date().toISOString() };
    pending.current = action;
    if (await execute(action)) { setBoxId(null); pending.current = null; }
  }
  async function confirmUndo() {
    if (!current || !undoId) return;
    const action = pending.current ?? { kind: 'undo' as const, id: current.id, contributionId: undoId,
      operationId: newUuid(), at: new Date().toISOString() };
    pending.current = action;
    if (await execute(action)) { setUndoId(null); pending.current = null; }
  }
  const box = current?.boxes.find(b => b.id === boxId);
  const undo = current?.contributions.find(c => c.id === undoId);
  const field = 'ledger-field';
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">Money saving challenge</h1>
        <p style={{ color: 'var(--muted)' }}>Save one box at a time.</p></div>
      <button type="button" className="ledger-btn-primary" onClick={openCreate}><Plus size={16} /> New challenge</button>
    </div>
    {offline && <p role="status">Connect to the internet to change challenges.</p>}
    {error && !draft && !boxId && !undoId && !deleteId && <p role="alert" style={{ color: 'var(--neg)' }}>{error}</p>}
    {!current ? <section className="ledger-card p-10 text-center space-y-3">
      <Grid3X3 className="mx-auto" size={32} style={{ color: 'var(--accent)' }} />
      <p>No challenges yet. Create one to start saving.</p>
    </section> : <>
      <div className="flex flex-wrap gap-2">
        {challenges.map(c => <button key={c.id} type="button" onClick={() => { setSelected(c.id); setShowHistory(false); setError(''); }}
          className={c.id === current.id ? 'ledger-btn-primary' : 'ledger-btn-secondary'}>{c.name} · {c.status}</button>)}
      </div>
      <section className="ledger-card p-5 space-y-4">
        <div className="flex flex-wrap justify-between gap-3">
          <div><h2 className="text-xl font-semibold">{current.name}</h2>
            <p style={{ color: 'var(--muted)' }}>{current.description || current.status}
              {current.targetDate && ` · Target ${current.targetDate}`}
              {current.completedAt && ` · Completed ${current.completedAt.slice(0, 10)}`}</p></div>
          <div className="flex flex-wrap gap-2">
            <button className="ledger-btn-secondary" disabled={busy || offline} onClick={() => openEdit(current)}>Edit</button>
            {current.status !== 'completed' && current.status !== 'archived' &&
              <button className="ledger-btn-secondary" disabled={busy || offline} onClick={() =>
                void execute({ kind: 'status', id: current.id, status: current.status === 'active' ? 'paused' : 'active' })}>
                {current.status === 'active' ? 'Pause' : 'Resume'}</button>}
            <button className="ledger-btn-secondary" disabled={busy || offline} onClick={() =>
              void execute({ kind: 'status', id: current.id, status: current.status === 'archived' ? 'active' : 'archived' })}>
              {current.status === 'archived' ? 'Restore' : 'Archive'}</button>
            <button className="ledger-btn-secondary" disabled={busy || offline} style={{ color: 'var(--neg)' }}
              onClick={() => { setError(''); setDeleteId(current.id); }}>Delete</button>
          </div>
        </div>
        {(() => {
          const saved = savedCents(current), pct = Math.round(saved * 100 / current.targetCents);
          const count = current.boxes.filter(b => b.contributionId).length;
          return <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[['Target', money(current.targetCents, current.currency, masked)], ['Saved', money(saved, current.currency, masked)],
                ['Remaining', money(current.targetCents - saved, current.currency, masked)],
                ['Boxes', `${count} / ${current.boxes.length}`]].map(([label, value]) =>
                <div key={label} className="rounded-xl p-3" style={{ background: 'var(--field)' }}>
                  <div className="text-sm" style={{ color: 'var(--muted)' }}>{label}</div><strong>{value}</strong></div>)}
            </div>
            <div role="progressbar" aria-label="Savings progress" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}
              className="h-3 rounded-full overflow-hidden" style={{ background: 'var(--field)' }}>
              <div className="h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${pct}%`, background: 'var(--accent)' }} />
            </div><p className="text-sm">{pct}% saved · {current.boxes.length - count} pending</p>
          </>;
        })()}
      </section>
      <section className="ledger-card p-4 md:p-6 space-y-4">
        <h2 className="text-lg font-semibold">Saving board</h2>
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8 gap-2 rounded-2xl p-3"
          style={{ background: 'linear-gradient(135deg, #795136, #a16b44)', border: '3px solid #68452e' }}>
          {current.boxes.map((b, i) => <button key={b.id} type="button" disabled={!!b.contributionId || current.status !== 'active' || offline || busy}
            onClick={() => openBox(b.id)} aria-label={`Box ${i + 1}, ${money(b.cents, current.currency, masked)}, ${b.contributionId ? 'saved' : 'pending'}`}
            className="flex flex-col items-center justify-center gap-1 rounded-xl p-2 min-h-[76px]"
            style={{ background: b.contributionId ? '#24644c' : '#f2d7aa', color: b.contributionId ? '#fff' : '#49301c',
              border: '1px solid #825b38' }}>
            <span className="text-xs">{b.contributionId ? <Check size={16} /> : `#${i + 1}`}</span>
            <strong className="text-sm">{money(b.cents, current.currency, masked)}</strong>
          </button>)}
        </div>
      </section>
      <section className="ledger-card p-5 space-y-3">
        <button className="ledger-btn-secondary" onClick={() => setShowHistory(!showHistory)} aria-expanded={showHistory}>
          {showHistory ? 'Hide' : 'View'} contribution history</button>
        {showHistory && (current.contributions.length ? current.contributions.map(c =>
          <div key={c.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>{money(c.cents, current.currency, masked)} · {c.createdAt.slice(0, 10)} {c.reversalTransactionId && '· Reversed'}</span>
            {!c.reversalTransactionId && <button className="ledger-btn-secondary" disabled={offline || busy}
              onClick={() => { pending.current = null; setError(''); setUndoId(c.id); }}><RotateCcw size={14} /> Undo</button>}
          </div>) : <p>No contributions yet.</p>)}
      </section>
    </>}
    <Modal open={!!draft} onClose={() => { if (!busy) { setDraft(null); setError(''); } }} title={draft?.version === undefined ? 'Create challenge' : 'Edit challenge'} maxWidth={640}>
      {draft && <form className="space-y-3" onSubmit={submitDraft}>
        {draft.version === undefined && <label className="block">Template
          <select className={field} defaultValue="" onChange={e => {
            const target = Number(e.target.value); if (!target) return;
            setDraft({ ...draft, name: `₹${target.toLocaleString('en-IN')} Challenge`, currency: 'INR', target: String(target),
              count: '20', boxes: distributeCents(target * 100, 20).map(n => ({ id: newUuid(), amount: String(n / 100) })) });
          }}><option value="">Custom challenge</option>{[1000, 5000, 10000, 25000, 50000].map(n =>
            <option key={n} value={n}>₹{n.toLocaleString('en-IN')} Challenge</option>)}</select></label>}
        <label className="block">Name<input className={field} required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label>Target<input className={field} required inputMode="decimal" value={draft.target} onChange={e => setDraft({ ...draft, target: e.target.value })} /></label>
          <label>Currency<select className={field} disabled={draft.version !== undefined} value={draft.currency}
            onChange={e => setDraft({ ...draft, currency: e.target.value as CurrencyCode })}>{currencies.map(c => <option key={c}>{c}</option>)}</select></label>
          <label>Start date<input type="date" required className={field} value={draft.startDate} onChange={e => setDraft({ ...draft, startDate: e.target.value })} /></label>
          <label>Target date<input type="date" className={field} value={draft.targetDate} onChange={e => setDraft({ ...draft, targetDate: e.target.value })} /></label>
        </div>
        <label className="block">Description<input className={field} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></label>
        <label className="block">Saving frequency<select className={field} value={draft.frequency} onChange={e => setDraft({ ...draft, frequency: e.target.value })}>
          {['', 'daily', 'weekly', 'monthly'].map(f => <option key={f} value={f}>{f || 'Optional'}</option>)}</select></label>
        {draft.version === undefined && <div className="flex items-end gap-2">
          <label>Box count<input type="number" min={1} max={200} className={field} value={draft.count} onChange={e => setDraft({ ...draft, count: e.target.value })} /></label>
          <button type="button" className="ledger-btn-secondary" onClick={() => regenerate(draft)}>Distribute target</button>
        </div>}
        <p className="text-sm">Use whole units for new or changed boxes. Amounts must add up to the target. Saved boxes are fixed.</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-52 overflow-y-auto">
          {draft.boxes.map((b, i) => <div key={b.id}>
            <label>Box {i + 1}<input className={field} inputMode="decimal" disabled={!!b.contributionId} value={b.amount}
              onChange={e => setDraft({ ...draft, boxes: draft.boxes.map(x => x.id === b.id ? { ...x, amount: e.target.value } : x) })} /></label>
            {draft.version !== undefined && !b.contributionId && <button type="button" onClick={() =>
              setDraft({ ...draft, boxes: draft.boxes.filter(x => x.id !== b.id) })}>Remove</button>}
          </div>)}
        </div>
        {draft.version !== undefined && <button type="button" className="ledger-btn-secondary" disabled={draft.boxes.length >= 200}
          onClick={() => setDraft({ ...draft, boxes: [...draft.boxes, { id: newUuid(), amount: '1' }] })}>Add pending box</button>}
        {error && <p role="alert" style={{ color: 'var(--neg)' }}>{error}</p>}
        <button className="ledger-btn-primary w-full" disabled={busy || offline} type="submit">Save challenge</button>
      </form>}
    </Modal>
    <Modal open={!!boxId} onClose={() => { if (!busy) { setBoxId(null); pending.current = null; setError(''); } }} title="Confirm savings transfer">
      <div className="space-y-4">
        <p>Transfer {money(box?.cents ?? 0, current?.currency ?? 'INR', masked)} to challenge savings?</p>
        <label className="block">Source wallet<select className={field} value={walletId} disabled={busy || !!pending.current}
          onChange={e => setWalletId(e.target.value)}>
          <option value="">Choose wallet</option>{data.wallets.filter(w => w.currency === current?.currency && w.id !== current?.walletId)
            .map(w => <option key={w.id} value={w.id}>{w.name} · {money(Math.round(w.balance * 100), w.currency, masked)}</option>)}
        </select></label>
        {error && <p role="alert">{error}</p>}
        <button className="ledger-btn-primary w-full" disabled={busy || !walletId || offline} onClick={() => void confirmSave()}>
          {busy ? 'Transferring…' : 'Confirm transfer'}</button>
      </div>
    </Modal>
    <Modal open={!!undoId} onClose={() => { if (!busy) { setUndoId(null); pending.current = null; setError(''); } }} title="Reverse contribution">
      <div className="space-y-4"><p>Return {money(undo?.cents ?? 0, current?.currency ?? 'INR', masked)} to the original wallet?</p>
        {error && <p role="alert">{error}</p>}
        <button className="ledger-btn-primary w-full" disabled={busy || offline} onClick={() => void confirmUndo()}>Confirm reversal</button>
      </div>
    </Modal>
    <Modal open={!!deleteId} onClose={() => { if (!busy) { setDeleteId(null); setError(''); } }} title="Delete challenge">
      <div className="space-y-4">
        <p>Delete this challenge, its savings wallet and linked transactions? Saved funds will return to their original wallets. This cannot be undone.</p>
        {error && <p role="alert">{error}</p>}
        <button className="ledger-btn-primary w-full" disabled={busy || offline || !deleteId}
          onClick={async () => {
            if (deleteId && await execute({ kind: 'delete', id: deleteId })) { setDeleteId(null); setSelected(null); }
          }}>Confirm delete</button>
      </div>
    </Modal>
  </div>;
}
