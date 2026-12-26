import { useState } from 'react';
import { Calendar as CalendarIcon, CheckCircle2, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatDateShort, formatDayMonth, formatMoney } from '../lib/format';
import { computeBillSummary } from '../lib/finance';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { Modal } from '../components/ui/Modal';
import { NegativeBalanceConfirmModal } from '../components/modals/NegativeBalanceConfirmModal';
import {
  evaluateNegativeBalanceImpact,
  type NegativeBalanceImpactItem,
} from '../lib/balancePolicy';
import type { Bill, BillStatus } from '../types/ledger';

type BillFilter = 'all' | BillStatus;

export function BillsPage({
  addOpen,
  onOpenAdd,
  onCloseAdd,
}: {
  addOpen: boolean;
  onOpenAdd: () => void;
  onCloseAdd: () => void;
}) {
  const { data, addBill, updateBill, markBillPaid, deleteBill } = useLedger();
  const [editing, setEditing] = useState<Bill | null>(null);
  const [editError, setEditError] = useState('');
  const [filter, setFilter] = useState<BillFilter>('all');

  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('2026-12-28');
  const [walletId, setWalletId] = useState(data.wallets[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [negConfirm, setNegConfirm] = useState<{
    items: NegativeBalanceImpactItem[];
    billId: string;
  } | null>(null);

  const handleRequestPayBill = (bill: Bill) => {
    const targetWallet = bill.walletId
      ? data.wallets.find((w) => w.id === bill.walletId)
      : data.wallets[0];
    if (targetWallet) {
      const impact = evaluateNegativeBalanceImpact(data.wallets, [
        { walletId: targetWallet.id, delta: -bill.amount },
      ]);
      if (impact.requiresConfirmation) {
        setNegConfirm({ items: impact.affectedWallets, billId: bill.id });
        return;
      }
    }
    markBillPaid(bill.id);
  };

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;
  const summary = computeBillSummary(data.bills);

  const filtered = data.bills.filter((b) => (filter === 'all' ? true : b.status === filter));
  const unpaid = data.bills.filter((b) => b.status !== 'paid');
  const paidHistory = data.bills.filter((b) => b.status === 'paid' && b.paidAt);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!name.trim()) {
      setError('Enter a bill name.');
      return;
    }
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    addBill({
      name: name.trim(),
      amount: num,
      dueDate,
      status: 'upcoming',
      reminderDaysBefore: 1,
      walletId: walletId || undefined,
    });
    setName('');
    setAmount('');
    setError(null);
    onCloseAdd();
  };

  return (
    <div className="space-y-5">
      <div className="flex justify-end lg:hidden">
        <button type="button" onClick={onOpenAdd} className="ledger-btn-primary">
          <Plus size={16} /> Add bill
        </button>
      </div>

      <section className="ledger-card p-5 grid grid-cols-3 gap-4">
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Upcoming
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(summary.upcoming, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Due today
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(summary.dueToday, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Overdue
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5" style={{ color: 'var(--neg)' }}>
            {formatMoney(summary.overdue, currency, { masked })}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 ledger-card p-5 space-y-4">
          <div
            className="grid grid-cols-5 p-1 rounded-xl gap-1"
            style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
          >
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'upcoming', label: 'Upcoming' },
                { id: 'due_today', label: 'Due today' },
                { id: 'overdue', label: 'Overdue' },
                { id: 'paid', label: 'Paid' },
              ] as { id: BillFilter; label: string }[]
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className="rounded-lg min-h-[38px] text-[12.5px]"
                style={{
                  background: filter === t.id ? 'var(--accent-solid)' : 'transparent',
                  color: filter === t.id ? '#FFFFFF' : 'var(--muted)',
                }}
              >
                {t.label}
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <p className="py-10 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
              No bills in this filter.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
              {filtered.map((bill) => (
                <div key={bill.id} className="py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <CategoryIcon
                      icon="lightbulb"
                      color={
                        bill.status === 'overdue'
                          ? '#FF7E91'
                          : bill.status === 'due_today'
                            ? '#A791FF'
                            : '#5B9BFF'
                      }
                    />
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium truncate">{bill.name}</div>
                      <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                        {formatDateShort(bill.dueDate)} ·{' '}
                        <span
                          style={{
                            color:
                              bill.status === 'overdue'
                                ? 'var(--neg)'
                                : bill.status === 'paid'
                                  ? 'var(--pos)'
                                  : 'var(--muted)',
                          }}
                        >
                          {bill.status === 'due_today'
                            ? 'Due today'
                            : bill.status === 'overdue'
                              ? 'Overdue'
                              : bill.status === 'paid'
                                ? 'Paid'
                                : 'Upcoming'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[14px] font-semibold tabular-nums">
                      {formatMoney(bill.amount, currency, { masked })}
                    </span>
                    {bill.status !== 'paid' && (
                      <button type="button" aria-label={`Edit ${bill.name}`} title="Edit bill"
                        className="w-8 h-8 min-h-0 rounded-lg" onClick={() => { setEditing(bill); setEditError(''); }}>
                        <Pencil size={14} />
                      </button>
                    )}
                    {bill.status !== 'paid' && (
                      <button
                        type="button"
                        onClick={() => handleRequestPayBill(bill)}
                        aria-label={`Mark ${bill.name} as paid`}
                        title="Mark as paid"
                        className="w-8 h-8 min-h-0 rounded-lg"
                        style={{ color: 'var(--pos)' }}
                      >
                        <CheckCircle2 size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => deleteBill(bill.id)}
                      aria-label={`Delete ${bill.name}`}
                      className="w-8 h-8 min-h-0 rounded-lg opacity-60 hover:opacity-100"
                      style={{ color: 'var(--neg)' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="lg:col-span-5 space-y-5">
          <section className="ledger-card p-5">
            <div className="flex items-center justify-between mb-4">
              <h2>Payment calendar</h2>
              <CalendarIcon size={16} style={{ color: 'var(--accent)' }} />
            </div>
            <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
              {unpaid.map((bill) => (
                <div key={bill.id} className="py-2.5 flex items-center gap-4">
                  <span className="text-[12.5px] font-semibold w-14 shrink-0" style={{ color: 'var(--muted)' }}>
                    {formatDayMonth(bill.dueDate)}
                  </span>
                  <div>
                    <div className="text-[14px] font-medium">{bill.name}</div>
                    <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                      {bill.reminderDaysBefore} day before
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="ledger-card p-5">
            <h2 className="mb-3">Payment history</h2>
            {paidHistory.length === 0 ? (
              <p className="py-6 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
                No payments recorded.
              </p>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
                {paidHistory.map((bill) => (
                  <div key={bill.id} className="py-2.5 flex items-center justify-between">
                    <div>
                      <div className="text-[14px] font-medium">{bill.name}</div>
                      <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                        {formatDateShort(bill.paidAt ?? bill.dueDate)}
                      </div>
                    </div>
                    <span className="text-[14px] font-semibold tabular-nums">
                      {formatMoney(bill.amount, currency, { masked })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit bill">
        {editing && <form className="space-y-3" onSubmit={e => {
          e.preventDefault();
          if (updateBill(editing)) setEditing(null);
          else setEditError('Enter a valid name and amount.');
        }}>
          <label className="block text-[12px]">Bill name<input className="ledger-field" value={editing.name}
            onChange={e => setEditing({ ...editing, name: e.target.value })} /></label>
          <label className="block text-[12px]">Amount<input className="ledger-field" type="number" step="0.01" min="0.01"
            value={editing.amount} onChange={e => setEditing({ ...editing, amount: Number(e.target.value) })} /></label>
          <label className="block text-[12px]">Due date<input className="ledger-field" type="date" required
            value={editing.dueDate} onChange={e => setEditing({ ...editing, dueDate: e.target.value })} /></label>
          {editError && <p role="alert">{editError}</p>}
          <button className="ledger-btn-primary w-full" type="submit">Save bill</button>
        </form>}
      </Modal>
      <Modal open={addOpen} onClose={onCloseAdd} title="Add bill">
        <form onSubmit={handleAdd} className="space-y-4">
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Bill name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Water bill"
              className="ledger-field"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Amount ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="ledger-field"
              />
            </div>
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Due date
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="ledger-field"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Pay from wallet
            </label>
            <select
              value={walletId}
              onChange={(e) => setWalletId(e.target.value)}
              className="ledger-field"
            >
              {data.wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          {error && (
            <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
              {error}
            </p>
          )}
          <button type="submit" className="ledger-btn-primary w-full">
            Save bill
          </button>
        </form>
      </Modal>
      <NegativeBalanceConfirmModal
        open={Boolean(negConfirm)}
        items={negConfirm?.items ?? []}
        masked={masked}
        actionLabel="bill payment"
        onCancel={() => setNegConfirm(null)}
        onConfirm={() => {
          if (!negConfirm) return;
          const id = negConfirm.billId;
          setNegConfirm(null);
          markBillPaid(id, { allowNegative: true });
        }}
      />
    </div>
  );
}
