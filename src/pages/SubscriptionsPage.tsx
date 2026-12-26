import { useState } from 'react';
import { Calendar as CalendarIcon, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatDateShort, formatDayMonth, formatMoney } from '../lib/format';
import { computeSubscriptionCosts } from '../lib/finance';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { Modal } from '../components/ui/Modal';
import type { BillingCycle, Subscription } from '../types/ledger';

export function SubscriptionsPage({
  addOpen,
  onOpenAdd,
  onCloseAdd,
}: {
  addOpen: boolean;
  onOpenAdd: () => void;
  onCloseAdd: () => void;
}) {
  const {
    data,
    addSubscription,
    updateSubscription,
    toggleSubscriptionStatus,
    deleteSubscription,
  } = useLedger();
  const [tab, setTab] = useState<'active' | 'cancelled'>('active');
  const [editingSub, setEditingSub] = useState<Subscription | null>(null);
  const [editSubError, setEditSubError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [cycle, setCycle] = useState<BillingCycle>('monthly');
  const [nextDate, setNextDate] = useState('2027-01-15');
  const [error, setError] = useState<string | null>(null);

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;
  const costs = computeSubscriptionCosts(data.subscriptions);

  const visibleSubs = data.subscriptions.filter((s) => s.status === tab);
  const activeSubs = data.subscriptions.filter((s) => s.status === 'active');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!name.trim()) {
      setError('Enter a subscription name.');
      return;
    }
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    addSubscription({
      name: name.trim(),
      amount: num,
      billingCycle: cycle,
      nextRenewalDate: nextDate,
      status: 'active',
      icon: 'music',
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
          <Plus size={16} /> Add subscription
        </button>
      </div>

      <section className="ledger-card p-5 grid grid-cols-2 gap-4">
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Monthly cost
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(costs.monthlyCost, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Annual cost
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(costs.annualCost, currency, { masked })}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-7 ledger-card p-5 space-y-4">
          <div
            className="grid grid-cols-2 p-1 rounded-xl gap-1"
            style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
          >
            {(['active', 'cancelled'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className="rounded-lg min-h-[38px] text-[13px] capitalize"
                style={{
                  background: tab === t ? 'var(--accent-solid)' : 'transparent',
                  color: tab === t ? '#FFFFFF' : 'var(--muted)',
                }}
              >
                {t}
              </button>
            ))}
          </div>

          {visibleSubs.length === 0 ? (
            <p className="py-10 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
              No {tab} subscriptions.
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
              {visibleSubs.map((sub) => (
                <div key={sub.id} className="py-3.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <CategoryIcon icon={sub.icon} color="#A791FF" />
                    <div>
                      <div className="text-[14px] font-medium">{sub.name}</div>
                      <div className="text-[12px] capitalize" style={{ color: 'var(--muted)' }}>
                        {formatDateShort(sub.nextRenewalDate)} · {sub.billingCycle}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[14px] font-semibold tabular-nums">
                      {formatMoney(sub.amount, currency, { masked })}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSub(sub);
                        setEditSubError(null);
                      }}
                      aria-label={`Edit ${sub.name}`}
                      className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100"
                      style={{ color: 'var(--muted)' }}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSubscriptionStatus(sub.id)}
                      aria-label={sub.status === 'active' ? `Cancel ${sub.name}` : `Reactivate ${sub.name}`}
                      title={sub.status === 'active' ? 'Cancel subscription' : 'Reactivate'}
                      className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100"
                      style={{ color: 'var(--muted)' }}
                    >
                      <Power size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteSubscription(sub.id)}
                      aria-label={`Delete ${sub.name}`}
                      className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100"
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
              <h2>Renewal calendar</h2>
              <CalendarIcon size={16} style={{ color: 'var(--accent)' }} />
            </div>
            <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
              {activeSubs.map((sub) => (
                <div key={sub.id} className="py-2.5 flex items-center gap-4">
                  <span className="text-[12.5px] font-semibold w-14 shrink-0" style={{ color: 'var(--muted)' }}>
                    {formatDayMonth(sub.nextRenewalDate)}
                  </span>
                  <div>
                    <div className="text-[14px] font-medium">{sub.name}</div>
                    <div className="text-[12px] capitalize" style={{ color: 'var(--muted)' }}>
                      {sub.billingCycle}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="ledger-card p-5">
            <h2 className="mb-4">Payment history</h2>
            <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
              {activeSubs.map((sub) => (
                <div key={sub.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <div className="text-[14px] font-medium">{sub.name}</div>
                    <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                      {formatDateShort(sub.nextRenewalDate)}
                    </div>
                  </div>
                  <span className="text-[14px] font-semibold tabular-nums">
                    {formatMoney(sub.amount, currency, { masked })}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      <Modal
        open={Boolean(editingSub)}
        onClose={() => setEditingSub(null)}
        title="Edit subscription"
      >
        {editingSub && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!editingSub.name.trim() || !Number.isFinite(editingSub.amount) || editingSub.amount <= 0) {
                setEditSubError('Enter a valid name and positive amount.');
                return;
              }
              updateSubscription(editingSub);
              setEditingSub(null);
            }}
            className="space-y-4"
          >
            <div>
              <label htmlFor="edit-sub-name" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Service name
              </label>
              <input
                id="edit-sub-name"
                type="text"
                value={editingSub.name}
                onChange={(e) => setEditingSub({ ...editingSub, name: e.target.value })}
                className="ledger-field"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-sub-amount" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                  Amount ({currency})
                </label>
                <input
                  id="edit-sub-amount"
                  type="number"
                  step="0.01"
                  value={editingSub.amount}
                  onChange={(e) => setEditingSub({ ...editingSub, amount: Number(e.target.value) })}
                  className="ledger-field"
                />
              </div>
              <div>
                <label htmlFor="edit-sub-cycle" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                  Billing cycle
                </label>
                <select
                  id="edit-sub-cycle"
                  value={editingSub.billingCycle}
                  onChange={(e) =>
                    setEditingSub({ ...editingSub, billingCycle: e.target.value as BillingCycle })
                  }
                  className="ledger-field"
                >
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="edit-sub-date" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Next renewal date
              </label>
              <input
                id="edit-sub-date"
                type="date"
                value={editingSub.nextRenewalDate}
                onChange={(e) =>
                  setEditingSub({ ...editingSub, nextRenewalDate: e.target.value })
                }
                className="ledger-field"
              />
            </div>
            {editSubError && (
              <p role="alert" className="text-[13px]" style={{ color: 'var(--neg)' }}>
                {editSubError}
              </p>
            )}
            <div className="flex gap-3">
              <button type="button" onClick={() => setEditingSub(null)} className="ledger-btn-secondary flex-1">
                Cancel
              </button>
              <button type="submit" className="ledger-btn-primary flex-1">
                Save changes
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={addOpen} onClose={onCloseAdd} title="Add subscription">
        <form onSubmit={handleAdd} className="space-y-4">
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Service name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. YouTube Premium"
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
                Billing cycle
              </label>
              <select
                value={cycle}
                onChange={(e) => setCycle(e.target.value as BillingCycle)}
                className="ledger-field"
              >
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Next renewal date
            </label>
            <input
              type="date"
              value={nextDate}
              onChange={(e) => setNextDate(e.target.value)}
              className="ledger-field"
            />
          </div>
          {error && (
            <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
              {error}
            </p>
          )}
          <button type="submit" className="ledger-btn-primary w-full">
            Save subscription
          </button>
        </form>
      </Modal>
    </div>
  );
}
