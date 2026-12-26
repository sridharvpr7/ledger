import { useState } from 'react';
import { Pencil, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatMoney, formatMonthLabel } from '../lib/format';
import {
  computeBudgetProgress,
  computeMonthlySummary,
  computeOverallBudgetProgress,
} from '../lib/finance';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { Modal } from '../components/ui/Modal';
import type { Budget } from '../types/ledger';

export function BudgetsPage({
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
    selectedMonth,
    upsertBudget,
    upsertOverallBudget,
    updateBudget,
    deleteBudget,
  } = useLedger();
  const expenseCategories = data.categories.filter((c) => c.type === 'expense');

  const [categoryId, setCategoryId] = useState(expenseCategories[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [overallOpen, setOverallOpen] = useState(false);
  const [overallAmount, setOverallAmount] = useState('');
  const [overallStart, setOverallStart] = useState('');
  const [overallEnd, setOverallEnd] = useState('');
  const [overallError, setOverallError] = useState<string | null>(null);

  const [editingBudget, setEditingBudget] = useState<Budget | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;

  const progressList = computeBudgetProgress(
    data.budgets,
    data.transactions,
    data.categories,
    selectedMonth,
  );
  const overallProgress = computeOverallBudgetProgress(
    data.budgets,
    data.transactions,
    selectedMonth,
  );
  const summary = computeMonthlySummary(data.transactions, selectedMonth);

  const totalCategoryBudget = progressList.reduce((s, b) => s + b.budget.amount, 0);
  const effectiveMonthlyBudget = overallProgress
    ? overallProgress.budget.amount
    : totalCategoryBudget;
  const totalSpent = overallProgress ? overallProgress.spent : summary.expenses;
  const remaining = Math.max(0, effectiveMonthlyBudget - totalSpent);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a budget limit greater than zero.');
      return;
    }
    if (!categoryId) {
      setError('Select a category.');
      return;
    }
    upsertBudget({ categoryId, amount: num, monthKey: selectedMonth });
    setAmount('');
    setError(null);
    onCloseAdd();
  };

  const openOverallModal = () => {
    setOverallAmount(overallProgress ? String(overallProgress.budget.amount) : '');
    setOverallStart(overallProgress?.budget.startDate ?? '');
    setOverallEnd(overallProgress?.budget.endDate ?? '');
    setOverallError(null);
    setOverallOpen(true);
  };

  const handleSaveOverall = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(overallAmount);
    if (!Number.isFinite(num) || num <= 0) {
      setOverallError('Enter an overall budget amount greater than zero.');
      return;
    }
    if (overallStart && overallEnd && overallEnd < overallStart) {
      setOverallError('End date must be on or after start date.');
      return;
    }
    upsertOverallBudget({
      amount: num,
      monthKey: selectedMonth,
      startDate: overallStart || undefined,
      endDate: overallEnd || undefined,
    });
    setOverallOpen(false);
  };

  const handleSaveEditBudget = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBudget) return;
    if (!Number.isFinite(editingBudget.amount) || editingBudget.amount <= 0) {
      setEditError('Enter a budget limit greater than zero.');
      return;
    }
    if (!editingBudget.isOverall && !editingBudget.categoryId) {
      setEditError('Select a category.');
      return;
    }
    updateBudget(editingBudget);
    setEditingBudget(null);
    setEditError(null);
  };

  const historyMonths = ['2026-12', '2026-11', '2026-10'];

  return (
    <div className="space-y-5">
      <div className="flex justify-end lg:hidden">
        <button type="button" onClick={onOpenAdd} className="ledger-btn-primary">
          <Plus size={16} /> Add budget
        </button>
      </div>

      {/* KPI Strip */}
      <section className="ledger-card p-5 grid grid-cols-3 gap-4">
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Monthly budget
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(effectiveMonthlyBudget, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Spent
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(totalSpent, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Remaining
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(remaining, currency, { masked })}
          </div>
        </div>
      </section>

      {/* Total Category Budget (Overall Monthly Budget) */}
      <section className="ledger-card p-5 space-y-3" aria-label="Overall monthly budget">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <ShieldCheck size={18} />
            </div>
            <div>
              <h2 className="text-[15px] font-semibold">Overall Monthly Budget</h2>
              <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
                Aggregate spending limit across all expense categories for {formatMonthLabel(selectedMonth)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={openOverallModal}
              className="ledger-btn-secondary min-h-[34px] text-[12px] px-3 gap-1.5"
            >
              <Pencil size={13} />
              <span>{overallProgress ? 'Edit overall budget' : 'Set overall budget'}</span>
            </button>
            {overallProgress && (
              <button
                type="button"
                onClick={() => deleteBudget(overallProgress.budget.id)}
                aria-label="Delete overall budget"
                className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100"
                style={{ color: 'var(--neg)' }}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>

        {overallProgress ? (
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between text-[13px]">
              <span className="tabular-nums font-medium">
                {formatMoney(overallProgress.spent, currency, { masked })} spent of{' '}
                {formatMoney(overallProgress.budget.amount, currency, { masked })}
              </span>
              <span
                className="tabular-nums font-semibold"
                style={{
                  color:
                    overallProgress.status === 'over'
                      ? 'var(--neg)'
                      : overallProgress.status === 'near_limit'
                        ? 'var(--warn)'
                        : 'var(--pos)',
                }}
              >
                {overallProgress.percentage}% used ·{' '}
                {formatMoney(overallProgress.remaining, currency, { masked })} left
              </span>
            </div>
            <div className="h-2.5 rounded-full overflow-hidden" style={{ background: 'var(--field)' }}>
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.min(100, overallProgress.percentage)}%`,
                  background:
                    overallProgress.status === 'over'
                      ? 'var(--neg)'
                      : overallProgress.status === 'near_limit'
                        ? 'var(--warn)'
                        : 'var(--accent)',
                }}
              />
            </div>
          </div>
        ) : (
          <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
            No overall monthly limit set yet. Individual category budgets below continue tracking independently without double counting.
          </p>
        )}
      </section>

      {/* Individual Category Budget cards */}
      <div>
        <h2 className="text-[15px] font-semibold mb-3">Category budgets</h2>
        {progressList.length === 0 ? (
          <section className="ledger-card p-10 text-center">
            <p className="text-[14px]" style={{ color: 'var(--muted)' }}>
              No category budgets configured for {formatMonthLabel(selectedMonth)}.
            </p>
          </section>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {progressList.map((item) => {
              const barColor =
                item.status === 'over'
                  ? 'var(--neg)'
                  : item.status === 'near_limit'
                    ? 'var(--warn)'
                    : item.category?.color ?? 'var(--accent)';

              return (
                <section key={item.budget.id} className="ledger-card p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <CategoryIcon
                      icon={item.category?.icon ?? 'tag'}
                      color={item.category?.color ?? '#A791FF'}
                    />
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingBudget(item.budget);
                          setEditError(null);
                        }}
                        aria-label={`Edit ${item.category?.name ?? 'budget'}`}
                        className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100"
                        style={{ color: 'var(--muted)' }}
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteBudget(item.budget.id)}
                        aria-label={`Delete ${item.category?.name ?? 'budget'}`}
                        className="w-8 h-8 min-h-0 rounded-lg opacity-60 hover:opacity-100"
                        style={{ color: 'var(--neg)' }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[15px] font-semibold">{item.category?.name ?? 'Category'}</span>
                    <span
                      className="text-[12.5px] font-medium tabular-nums"
                      style={{
                        color:
                          item.status === 'over'
                            ? 'var(--neg)'
                            : item.status === 'near_limit'
                              ? 'var(--warn)'
                              : 'var(--muted)',
                      }}
                    >
                      {item.percentage}%
                      {item.status === 'near_limit' && ' · Near limit'}
                      {item.status === 'over' && ' · Over'}
                    </span>
                  </div>

                  <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--field)' }}>
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.min(100, item.percentage)}%`,
                        background: barColor,
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[12px]" style={{ color: 'var(--muted)' }}>
                    <span className="tabular-nums">
                      {formatMoney(item.spent, currency, { masked })} of{' '}
                      {formatMoney(item.budget.amount, currency, { masked })}
                    </span>
                    <span>Monthly</span>
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Monthly budget history */}
      <section className="ledger-card p-5">
        <h2 className="mb-1">Monthly budget history</h2>
        <p className="text-[12.5px] mb-4" style={{ color: 'var(--muted)' }}>
          Past spending against current monthly limits
        </p>
        <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
          {historyMonths.map((mk) => {
            const mSum = computeMonthlySummary(data.transactions, mk);
            return (
              <div key={mk} className="py-3 flex items-center justify-between text-[14px]">
                <span className="font-medium">{formatMonthLabel(mk)}</span>
                <span className="font-semibold tabular-nums">
                  {formatMoney(mSum.expenses, currency, { masked })} /{' '}
                  {formatMoney(effectiveMonthlyBudget, currency, { masked })}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Add Category Budget Modal */}
      <Modal open={addOpen} onClose={onCloseAdd} title="Add budget">
        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Category
            </label>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="ledger-field"
            >
              {expenseCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Monthly limit ({currency})
            </label>
            <input
              type="number"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="10000"
              className="ledger-field"
            />
          </div>
          {error && (
            <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
              {error}
            </p>
          )}
          <button type="submit" className="ledger-btn-primary w-full">
            Save budget
          </button>
        </form>
      </Modal>

      {/* Overall Monthly Budget Modal */}
      <Modal
        open={overallOpen}
        onClose={() => setOverallOpen(false)}
        title="Overall monthly budget"
        subtitle="Covers all expense categories for the selected month without double counting."
      >
        <form onSubmit={handleSaveOverall} className="space-y-4">
          <div>
            <label htmlFor="overall-budget-amount" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Overall monthly limit ({currency})
            </label>
            <input
              id="overall-budget-amount"
              type="number"
              step="0.01"
              value={overallAmount}
              onChange={(e) => setOverallAmount(e.target.value)}
              placeholder="25000"
              className="ledger-field"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="overall-budget-start" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Start date (optional)
              </label>
              <input
                id="overall-budget-start"
                type="date"
                value={overallStart}
                onChange={(e) => setOverallStart(e.target.value)}
                className="ledger-field"
              />
            </div>
            <div>
              <label htmlFor="overall-budget-end" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                End date (optional)
              </label>
              <input
                id="overall-budget-end"
                type="date"
                value={overallEnd}
                onChange={(e) => setOverallEnd(e.target.value)}
                className="ledger-field"
              />
            </div>
          </div>
          {overallError && (
            <p role="alert" className="text-[13px]" style={{ color: 'var(--neg)' }}>
              {overallError}
            </p>
          )}
          <div className="flex gap-3">
            <button type="button" onClick={() => setOverallOpen(false)} className="ledger-btn-secondary flex-1">
              Cancel
            </button>
            <button type="submit" className="ledger-btn-primary flex-1">
              Save overall budget
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Category Budget Modal */}
      <Modal
        open={Boolean(editingBudget)}
        onClose={() => setEditingBudget(null)}
        title="Edit budget"
      >
        {editingBudget && (
          <form onSubmit={handleSaveEditBudget} className="space-y-4">
            {!editingBudget.isOverall && (
              <div>
                <label htmlFor="edit-budget-category" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                  Category
                </label>
                <select
                  id="edit-budget-category"
                  value={editingBudget.categoryId ?? ''}
                  onChange={(e) =>
                    setEditingBudget({ ...editingBudget, categoryId: e.target.value })
                  }
                  className="ledger-field"
                >
                  {expenseCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="edit-budget-amount" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Monthly limit ({currency})
              </label>
              <input
                id="edit-budget-amount"
                type="number"
                step="0.01"
                value={editingBudget.amount}
                onChange={(e) =>
                  setEditingBudget({ ...editingBudget, amount: Number(e.target.value) })
                }
                className="ledger-field"
              />
            </div>
            <div>
              <label htmlFor="edit-budget-month" className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Budget period (YYYY-MM)
              </label>
              <input
                id="edit-budget-month"
                type="month"
                value={editingBudget.monthKey}
                onChange={(e) =>
                  setEditingBudget({ ...editingBudget, monthKey: e.target.value })
                }
                className="ledger-field"
              />
            </div>
            {editError && (
              <p role="alert" className="text-[13px]" style={{ color: 'var(--neg)' }}>
                {editError}
              </p>
            )}
            <div className="flex gap-3">
              <button type="button" onClick={() => setEditingBudget(null)} className="ledger-btn-secondary flex-1">
                Cancel
              </button>
              <button type="submit" className="ledger-btn-primary flex-1">
                Save changes
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
