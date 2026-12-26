import { useEffect, useState } from 'react';
import { useLedger } from '../../store/LedgerContext';
import { loadOfflineQueue } from '../../lib/syncEngine';
import { downloadTextFile } from '../../lib/backup';
import { flushOfflineQueue, reviewPendingTransaction, resolvePendingTransaction,
  type PendingTransactionReview } from '../../lib/supabaseRepo';

export function SyncRecoveryPanel() {
  const { data, sessionMode, refreshFromCloud } = useLedger();
  const userId = data.profile.id;
  const [count, setCount] = useState(0);
  const [reviewable, setReviewable] = useState(false);
  const [review, setReview] = useState<PendingTransactionReview | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (sessionMode !== 'supabase') return;
    const read = () => {
      try {
        const queue = loadOfflineQueue(userId);
        setCount(queue.length);
        setReviewable(queue[0]?.table === 'ledger_transaction');
      } catch {
        setMessage('Saved changes could not be read. They have been retained.');
      }
    };
    read();
    const timer = window.setInterval(read, 5000);
    window.addEventListener('storage', read);
    return () => { clearInterval(timer); window.removeEventListener('storage', read); };
  }, [sessionMode, userId]);

  if (sessionMode !== 'supabase') return null;
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await action(); } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Sync could not be completed.');
    } finally { setBusy(false); }
  };
  const resolve = (choice: 'cloud' | 'local') => run(async () => {
    if (!review) return;
    await resolvePendingTransaction(userId, review, choice);
    setReview(null);
    await refreshFromCloud();
    setMessage('Choice saved. The original pending changes were archived on this device.');
    setCount(loadOfflineQueue(userId).length);
  });
  return <section className="ledger-card p-5 space-y-3">
    <h2 className="text-[16px] font-semibold">Sync recovery</h2>
    <p className="text-[13px]" style={{ color: 'var(--muted)' }}>{count} pending change(s)</p>
    <div className="flex gap-2 flex-wrap">
      <button className="ledger-btn-secondary" disabled={busy} onClick={() => void run(async () => {
        await flushOfflineQueue(userId); setCount(loadOfflineQueue(userId).length);
        await refreshFromCloud(); setMessage('Sync completed.');
      })}>Retry sync</button>
      {count > 0 && <button className="ledger-btn-secondary" onClick={() => void run(async () => {
        downloadTextFile('expensa-pending-changes.json', JSON.stringify(loadOfflineQueue(userId), null, 2), 'application/json');
        setMessage('Pending changes exported. The queue remains on this device.');
      })}>Export pending changes</button>}
      {reviewable && <button className="ledger-btn-secondary" disabled={busy} onClick={() => void run(async () => {
        setReview(await reviewPendingTransaction(userId));
      })}>Review first transaction</button>}
    </div>
    {review && <div className="space-y-2 text-[13px]">
      <p>Device change · {review.mutation.operation} · {String(review.mutation.payload.description)} · {String(review.mutation.payload.amount)}</p>
      <p>Cloud version · {review.cloud ? `${String(review.cloud.description)} · ${String(review.cloud.amount)}` : 'Deleted or missing'}</p>
      <p>Choosing cloud archives all pending edits for this transaction. Choosing device retries against the version shown.</p>
      <div className="flex gap-2 flex-wrap">
        <button className="ledger-btn-secondary" disabled={busy} onClick={() => void resolve('cloud')}>Use cloud version</button>
        <button className="ledger-btn-secondary" disabled={busy} onClick={() => void resolve('local')}>Keep device change</button>
        <button className="ledger-btn-secondary" onClick={() => setReview(null)}>Cancel</button>
      </div>
    </div>}
    {message && <p role="status" className="text-[13px]">{message}</p>}
  </section>;
}
