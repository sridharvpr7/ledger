import { lazy, Suspense, useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { useLedger } from '../../store/LedgerContext';
import type { Transaction, TransactionType } from '../../types/ledger';
import { Modal } from '../ui/Modal';
import { CategoryPicker } from '../ui/CategoryPicker';
import { NegativeBalanceConfirmModal } from './NegativeBalanceConfirmModal';
import {
  computeTransactionWalletDeltas,
  evaluateNegativeBalanceImpact,
  type NegativeBalanceImpactItem,
} from '../../lib/balancePolicy';
const ReceiptScannerPanel = lazy(() => import('./ReceiptScannerPanel')
  .then(m => ({ default: m.ReceiptScannerPanel })));

export function AddTransactionModal({
  open,
  onClose,
  initialType = 'expense',
  editing,
}: {
  open: boolean;
  onClose: () => void;
  initialType?: TransactionType;
  editing?: Transaction | null;
}) {
  const { data, addTransaction, updateTransaction } = useLedger();

  const [type, setType] = useState<TransactionType>(initialType);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [walletId, setWalletId] = useState(data.wallets[0]?.id ?? '');
  const [toWalletId, setToWalletId] = useState(data.wallets[1]?.id ?? data.wallets[0]?.id ?? '');
  const [date, setDate] = useState('2026-12-23');
  const [time, setTime] = useState('13:34');
  const [memo, setMemo] = useState('');
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurringInterval, setRecurringInterval] = useState<'monthly' | 'weekly' | 'yearly'>('monthly');
  const [receiptName, setReceiptName] = useState('');
  const [scanMode, setScanMode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [negConfirm, setNegConfirm] = useState<{
    items: NegativeBalanceImpactItem[];
    payload: Omit<Transaction, 'id'>;
  } | null>(null);

  const getLocalDateStr = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  const getLocalTimeStr = (d: Date) =>
    `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

  useEffect(() => {
    if (!open) return;
    setError(null);
    setScanMode(false);
    setNegConfirm(null);
    if (editing) {
      setType(editing.type);
      setAmount(String(editing.amount));
      setDescription(editing.description);
      setCategoryId(editing.categoryId ?? '');
      setWalletId(editing.walletId);
      setToWalletId(editing.toWalletId ?? data.wallets[1]?.id ?? '');
      const d = new Date(editing.occurredAt);
      if (!Number.isNaN(d.getTime())) {
        setDate(getLocalDateStr(d));
        setTime(getLocalTimeStr(d));
      }
      setMemo(editing.memo ?? '');
      setIsRecurring(Boolean(editing.isRecurring));
      setReceiptName(editing.receiptName ?? '');
    } else {
      const now = new Date();
      setType(initialType);
      setAmount('');
      setDescription('');
      setCategoryId('');
      setWalletId(data.wallets[0]?.id ?? '');
      setToWalletId(data.wallets[1]?.id ?? data.wallets[0]?.id ?? '');
      setDate(getLocalDateStr(now));
      setTime(getLocalTimeStr(now));
      setMemo('');
      setIsRecurring(false);
      setReceiptName('');
    }
  }, [open, editing, initialType, data.wallets]);

  const availableCategories = data.categories.filter(
    (c) => c.type === (type === 'income' ? 'income' : 'expense'),
  );

  const commitTransaction = (payload: Omit<Transaction, 'id'>, allowNegative = false) => {
    if (editing) {
      updateTransaction({ ...payload, id: editing.id }, { allowNegative });
    } else {
      addTransaction(payload, { allowNegative });
    }
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    if (!walletId) {
      setError('Select a wallet.');
      return;
    }
    if (type === 'transfer' && walletId === toWalletId) {
      setError('Select a different destination wallet.');
      return;
    }

    const occurredAt = `${date}T${time || '12:00'}:00`;
    const payload: Omit<Transaction, 'id'> = {
      type,
      amount: numericAmount,
      description:
        description.trim() ||
        (type === 'transfer' ? 'Wallet transfer' : availableCategories.find((c) => c.id === categoryId)?.name ?? 'Transaction'),
      categoryId: type === 'transfer' ? undefined : categoryId || availableCategories[0]?.id,
      walletId,
      toWalletId: type === 'transfer' ? toWalletId : undefined,
      occurredAt,
      memo: memo.trim() || undefined,
      isRecurring,
      recurringInterval: isRecurring ? recurringInterval : undefined,
      receiptName: receiptName || undefined,
    };

    const impact = evaluateNegativeBalanceImpact(
      data.wallets,
      computeTransactionWalletDeltas(payload, editing),
    );
    if (impact.requiresConfirmation) {
      setNegConfirm({ items: impact.affectedWallets, payload });
      return;
    }

    commitTransaction(payload);
  };

  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Edit transaction' : scanMode ? 'Scan receipt' : 'Add transaction'}>
      {!editing && (
        <div className="flex justify-end mb-3">
          <button
            type="button"
            onClick={() => setScanMode((v) => !v)}
            className="ledger-btn-secondary text-[12.5px] min-h-[36px]"
          >
            <Camera size={15} />
            <span>{scanMode ? 'Manual entry' : 'Scan Receipt'}</span>
          </button>
        </div>
      )}

      {scanMode && !editing ? (
        <Suspense fallback={<div role="status">Loading receipt scanner…</div>}>
          <ReceiptScannerPanel onSaved={onClose} onCancel={() => setScanMode(false)} />
        </Suspense>
      ) : (
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Segmented Type Tabs */}
        <div
          className="grid grid-cols-3 p-1 rounded-xl gap-1"
          style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
        >
          {(['income', 'expense', 'transfer'] as TransactionType[]).map((t) => {
            const active = type === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className="rounded-lg min-h-[38px] text-[13px] capitalize"
                style={{
                  background: active ? 'var(--accent-solid)' : 'transparent',
                  color: active ? '#FFFFFF' : 'var(--muted)',
                }}
              >
                {t}
              </button>
            );
          })}
        </div>

        <div>
          <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
            Amount ({data.profile.currency})
          </label>
          <input
            type="number"
            step="0.01"
            min="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
            className="ledger-field text-[18px] font-semibold tabular-nums"
          />
        </div>

        <div>
          <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
            Description
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Description"
            className="ledger-field"
          />
        </div>

        {type !== 'transfer' && (
          <CategoryPicker
            categories={availableCategories}
            selectedId={categoryId}
            onSelect={setCategoryId}
            typeLabel={type === 'income' ? 'income' : 'expense'}
          />
        )}

        <div className={type === 'transfer' ? 'grid grid-cols-1 sm:grid-cols-2 gap-3' : ''}>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              {type === 'transfer' ? 'From wallet' : 'Wallet'}
            </label>
            <select
              value={walletId}
              onChange={(e) => setWalletId(e.target.value)}
              className="ledger-field"
            >
              {data.wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} · {w.currency}
                </option>
              ))}
            </select>
          </div>

          {type === 'transfer' && (
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                To wallet
              </label>
              <select
                value={toWalletId}
                onChange={(e) => setToWalletId(e.target.value)}
                className="ledger-field"
              >
                {data.wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} · {w.currency}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Date
            </label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="ledger-field"
            />
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Time
            </label>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="ledger-field"
            />
          </div>
        </div>

        <div>
          <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
            Memo (optional)
          </label>
          <input
            type="text"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="Memo (optional)"
            className="ledger-field"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2.5 text-[13px] cursor-pointer">
            <input
              type="checkbox"
              checked={isRecurring}
              onChange={(e) => setIsRecurring(e.target.checked)}
              className="w-4 h-4 accent-[#6447dc]"
            />
            <span>Recurring transaction</span>
          </label>
          {isRecurring && (
            <select
              value={recurringInterval}
              onChange={(e) => setRecurringInterval(e.target.value as 'monthly' | 'weekly' | 'yearly')}
              className="ledger-field w-auto min-w-[120px]"
            >
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          )}
        </div>

        <div>
          <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
            Receipt (optional)
          </label>
          <input
            type="file"
            accept="image/*,.pdf"
            onChange={(e) => setReceiptName(e.target.files?.[0]?.name ?? '')}
            className="ledger-field py-2.5 text-[13px]"
          />
        </div>

        {error && (
          <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
            {error}
          </p>
        )}

        <button type="submit" className="ledger-btn-primary w-full">
          {editing ? 'Save changes' : 'Save transaction'}
        </button>
      </form>
      )}
      <NegativeBalanceConfirmModal
        open={Boolean(negConfirm)}
        items={negConfirm?.items ?? []}
        masked={data.profile.maskAmounts}
        actionLabel={editing ? 'transaction edit' : 'transaction'}
        onCancel={() => setNegConfirm(null)}
        onConfirm={() => {
          if (!negConfirm) return;
          const pendingPayload = negConfirm.payload;
          setNegConfirm(null);
          commitTransaction(pendingPayload, true);
        }}
      />
    </Modal>
  );
}
