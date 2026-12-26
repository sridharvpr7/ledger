import { useState } from 'react';
import { History, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatDateShort, formatMoney, formatTimeShort } from '../lib/format';
import { computeLoanSchedule } from '../lib/loanCalculator';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { Modal } from '../components/ui/Modal';
import { NegativeBalanceConfirmModal } from '../components/modals/NegativeBalanceConfirmModal';
import {
  evaluateNegativeBalanceImpact,
  type NegativeBalanceImpactItem,
} from '../lib/balancePolicy';
import type { Loan, LoanCalculationMethod, LoanDirection, LoanInterestPeriod, LoanTxType } from '../types/ledger';

export function LoansPage({
  addOpen,
  onOpenAdd,
  onCloseAdd,
}: {
  addOpen: boolean;
  onOpenAdd: () => void;
  onCloseAdd: () => void;
}) {
  const { data, addLoan, updateLoan, recordLoanRepayment, recordLoanAdjustment, deleteLoan } = useLedger();
  const [editing, setEditing] = useState<Loan | null>(null);
  const [editError, setEditError] = useState('');
  const [historyLoanId, setHistoryLoanId] = useState<string | null>(null);
  const [adjType, setAdjType] = useState<'interest' | 'adjustment'>('interest');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjDesc, setAdjDesc] = useState('');
  const [adjError, setAdjError] = useState('');

  const [name, setName] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [direction, setDirection] = useState<LoanDirection>('owed_by_me');
  const [totalAmount, setTotalAmount] = useState('');
  const [interestRate, setInterestRate] = useState('0');
  const [interestRatePeriod, setInterestRatePeriod] = useState<LoanInterestPeriod>('annual');
  const [calculationMethod, setCalculationMethod] = useState<LoanCalculationMethod>('reducing_balance');
  const [durationMonths, setDurationMonths] = useState('12');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [nextPaymentDate, setNextPaymentDate] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [repayLoanId, setRepayLoanId] = useState<string | null>(null);
  const [repayAmount, setRepayAmount] = useState('');
  const [negConfirm, setNegConfirm] = useState<{
    items: NegativeBalanceImpactItem[];
    loanId: string;
    amount: number;
  } | null>(null);

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;

  const totalDebt = data.loans
    .filter((l) => l.direction === 'owed_by_me')
    .reduce((s, l) => s + l.remainingAmount, 0);
  const receivable = data.loans
    .filter((l) => l.direction === 'owed_to_me')
    .reduce((s, l) => s + l.remainingAmount, 0);
  const netOwed = totalDebt - receivable;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(totalAmount);
    if (!name.trim() || !counterparty.trim()) {
      setError('Enter loan name and counterparty.');
      return;
    }
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter an amount greater than zero.');
      return;
    }
    const parsedRate = Number(interestRate) || 0;
    const parsedDuration = Math.max(1, Math.trunc(Number(durationMonths) || 12));
    addLoan({
      name: name.trim(),
      counterparty: counterparty.trim(),
      direction,
      totalAmount: num,
      remainingAmount: num,
      walletId: data.wallets[0]?.id,
      interestRate: parsedRate >= 0 ? parsedRate : 0,
      interestRatePeriod,
      calculationMethod: parsedRate === 0 ? 'zero_interest' : calculationMethod,
      durationMonths: parsedDuration,
      startDate: startDate || undefined,
      nextPaymentDate: nextPaymentDate || undefined,
      description: description.trim() || undefined,
    });
    setName('');
    setCounterparty('');
    setTotalAmount('');
    setInterestRate('0');
    setDurationMonths('12');
    setNextPaymentDate('');
    setDescription('');
    setError(null);
    onCloseAdd();
  };

  const handleRepay = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(repayAmount);
    if (!repayLoanId || !Number.isFinite(num) || num <= 0) return;
    const loan = data.loans.find((l) => l.id === repayLoanId);
    if (loan && loan.direction === 'owed_by_me') {
      const applied = Math.min(Math.round(num * 100) / 100, loan.remainingAmount);
      const targetWallet = loan.walletId
        ? data.wallets.find((w) => w.id === loan.walletId)
        : data.wallets[0];
      if (targetWallet && applied > 0) {
        const impact = evaluateNegativeBalanceImpact(data.wallets, [
          { walletId: targetWallet.id, delta: -applied },
        ]);
        if (impact.requiresConfirmation) {
          setNegConfirm({ items: impact.affectedWallets, loanId: repayLoanId, amount: num });
          return;
        }
      }
    }
    recordLoanRepayment(repayLoanId, num);
    setRepayAmount('');
    setRepayLoanId(null);
  };

  return (
    <div className="space-y-5">
      <div className="flex justify-end lg:hidden">
        <button type="button" onClick={onOpenAdd} className="ledger-btn-primary">
          <Plus size={16} /> Add debt
        </button>
      </div>

      <section className="ledger-card p-5 grid grid-cols-3 gap-4">
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Total debt
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(totalDebt, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Receivable
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(receivable, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Net owed
          </div>
          <div className="text-[22px] font-bold tabular-nums mt-0.5">
            {formatMoney(netOwed, currency, { masked })}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.loans.map((loan) => {
          const schedule = computeLoanSchedule({
            principal: loan.totalAmount,
            remainingAmount: loan.remainingAmount,
            interestRate: loan.interestRate,
            interestRatePeriod: loan.interestRatePeriod,
            calculationMethod: loan.calculationMethod,
            durationMonths: loan.durationMonths,
            startDate: loan.startDate,
          });
          const txCount = (data.loanTransactions ?? []).filter((lt) => lt.loanId === loan.id).length;

          return (
            <section key={loan.id} className="ledger-card p-5 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <CategoryIcon
                    icon="coins"
                    color={loan.direction === 'owed_by_me' ? '#A791FF' : '#44D9AA'}
                  />
                  <div>
                    <div className="text-[15px] font-semibold">{loan.name}</div>
                    <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                      {loan.counterparty} · {loan.direction === 'owed_by_me' ? 'I owe' : 'Owed to me'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label={`Edit ${loan.name}`}
                    title="Edit loan"
                    className="w-8 h-8 min-h-0 rounded-lg"
                    onClick={() => {
                      setEditing(loan);
                      setEditError('');
                    }}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteLoan(loan.id)}
                    aria-label={`Delete ${loan.name}`}
                    className="w-8 h-8 min-h-0 rounded-lg opacity-60 hover:opacity-100"
                    style={{ color: 'var(--neg)' }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              <div>
                <div className="text-[26px] font-bold tabular-nums">
                  {formatMoney(loan.remainingAmount, currency, { masked })}
                </div>
                <div className="text-[11.5px] mt-0.5 tabular-nums" style={{ color: 'var(--muted)' }}>
                  of {formatMoney(loan.totalAmount, currency, { masked })} principal · {schedule.progressPct}% repaid
                </div>
              </div>

              <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--field)' }}>
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${schedule.progressPct}%`,
                    background: loan.direction === 'owed_by_me' ? '#A791FF' : '#44D9AA',
                  }}
                />
              </div>

              <div
                className="grid grid-cols-2 gap-2 rounded-xl p-3 text-[12px]"
                style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
              >
                <div>
                  <div style={{ color: 'var(--muted)' }}>Interest &amp; term</div>
                  <div className="font-semibold tabular-nums mt-0.5">
                    {schedule.interestRate}% {schedule.interestRatePeriod === 'monthly' ? '/mo' : 'p.a.'} · {schedule.durationMonths}m
                  </div>
                </div>
                <div>
                  <div style={{ color: 'var(--muted)' }}>Est. EMI</div>
                  <div className="font-semibold tabular-nums mt-0.5">
                    {formatMoney(schedule.monthlyEmi, currency, { masked })}
                  </div>
                </div>
                {schedule.expectedEndDate && (
                  <div>
                    <div style={{ color: 'var(--muted)' }}>Expected end</div>
                    <div className="font-medium mt-0.5">{formatDateShort(schedule.expectedEndDate)}</div>
                  </div>
                )}
                {(loan.nextPaymentDate || loan.dueDate) && (
                  <div>
                    <div style={{ color: 'var(--muted)' }}>Next payment</div>
                    <div className="font-medium mt-0.5">
                      {formatDateShort((loan.nextPaymentDate || loan.dueDate) as string)}
                    </div>
                  </div>
                )}
              </div>

              {loan.description && (
                <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
                  {loan.description}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={loan.remainingAmount <= 0}
                  onClick={() => setRepayLoanId(loan.id)}
                  className="ledger-btn-secondary w-full"
                >
                  {loan.remainingAmount <= 0 ? 'Settled' : 'Record repayment'}
                </button>
                <button
                  type="button"
                  aria-label={`View Transactions for ${loan.name}`}
                  onClick={() => {
                    setHistoryLoanId(loan.id);
                    setAdjAmount('');
                    setAdjDesc('');
                    setAdjError('');
                  }}
                  className="ledger-btn-secondary w-full"
                >
                  <History size={14} /> View Transactions{txCount > 0 ? ` (${txCount})` : ''}
                </button>
              </div>
            </section>
          );
        })}
      </div>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title="Edit loan">
        {editing && (() => {
          const preview = computeLoanSchedule({
            principal: editing.totalAmount,
            remainingAmount: editing.remainingAmount,
            interestRate: editing.interestRate,
            interestRatePeriod: editing.interestRatePeriod,
            calculationMethod: editing.calculationMethod,
            durationMonths: editing.durationMonths,
            startDate: editing.startDate,
          });
          return (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (updateLoan(editing)) setEditing(null);
                else setEditError('Enter valid details and a total at least as large as the amount already repaid.');
              }}
            >
              <label className="block text-[12px]">
                Loan title
                <input
                  className="ledger-field mt-1"
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                />
              </label>
              <label className="block text-[12px]">
                Counterparty
                <input
                  className="ledger-field mt-1"
                  value={editing.counterparty}
                  onChange={(e) => setEditing({ ...editing, counterparty: e.target.value })}
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[12px]">
                  Total amount
                  <input
                    className="ledger-field mt-1"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={editing.totalAmount}
                    onChange={(e) => setEditing({ ...editing, totalAmount: Number(e.target.value) })}
                  />
                </label>
                <label className="block text-[12px]">
                  Duration (months)
                  <input
                    className="ledger-field mt-1"
                    type="number"
                    min="1"
                    value={editing.durationMonths ?? 12}
                    onChange={(e) => setEditing({ ...editing, durationMonths: Math.max(1, Number(e.target.value) || 1) })}
                  />
                </label>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <label className="block text-[12px]">
                  Interest (%)
                  <input
                    className="ledger-field mt-1"
                    type="number"
                    step="0.01"
                    min="0"
                    value={editing.interestRate ?? 0}
                    onChange={(e) => setEditing({ ...editing, interestRate: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </label>
                <label className="block text-[12px]">
                  Rate period
                  <select
                    className="ledger-field mt-1"
                    value={editing.interestRatePeriod ?? 'annual'}
                    onChange={(e) => setEditing({ ...editing, interestRatePeriod: e.target.value as LoanInterestPeriod })}
                  >
                    <option value="annual">Annual</option>
                    <option value="monthly">Monthly</option>
                  </select>
                </label>
                <label className="block text-[12px]">
                  Method
                  <select
                    className="ledger-field mt-1"
                    value={editing.calculationMethod ?? 'reducing_balance'}
                    onChange={(e) => setEditing({ ...editing, calculationMethod: e.target.value as LoanCalculationMethod })}
                  >
                    <option value="reducing_balance">Reducing</option>
                    <option value="flat">Flat</option>
                    <option value="zero_interest">0% Interest</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-[12px]">
                  Start date
                  <input
                    className="ledger-field mt-1"
                    type="date"
                    value={editing.startDate ?? ''}
                    onChange={(e) => setEditing({ ...editing, startDate: e.target.value || undefined })}
                  />
                </label>
                <label className="block text-[12px]">
                  Next payment date
                  <input
                    className="ledger-field mt-1"
                    type="date"
                    value={editing.nextPaymentDate ?? editing.dueDate ?? ''}
                    onChange={(e) => setEditing({ ...editing, nextPaymentDate: e.target.value || undefined })}
                  />
                </label>
              </div>
              <label className="block text-[12px]">
                Description / notes
                <input
                  className="ledger-field mt-1"
                  value={editing.description ?? ''}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  placeholder="Optional notes or account reference"
                />
              </label>
              <div
                className="rounded-xl p-2.5 text-[11.5px] flex items-center justify-between"
                style={{ background: 'var(--field)', border: '1px solid var(--edge)', color: 'var(--muted)' }}
              >
                <span>Est. EMI: <strong style={{ color: 'var(--ink)' }}>{formatMoney(preview.monthlyEmi, currency, { masked })}</strong></span>
                <span>Total interest: <strong style={{ color: 'var(--ink)' }}>{formatMoney(preview.totalInterest, currency, { masked })}</strong></span>
              </div>
              {editError && <p role="alert" className="text-[12.5px]" style={{ color: 'var(--neg)' }}>{editError}</p>}
              <button className="ledger-btn-primary w-full" type="submit">Save loan</button>
            </form>
          );
        })()}
      </Modal>
      <Modal open={addOpen} onClose={onCloseAdd} title="Add loan or debt">
        <form onSubmit={handleAdd} className="space-y-4">
          <div
            className="grid grid-cols-2 p-1 rounded-xl gap-1"
            style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
          >
            <button
              type="button"
              onClick={() => setDirection('owed_by_me')}
              className="rounded-lg min-h-[38px] text-[13px]"
              style={{
                background: direction === 'owed_by_me' ? 'var(--accent-solid)' : 'transparent',
                color: direction === 'owed_by_me' ? '#FFFFFF' : 'var(--muted)',
              }}
            >
              I owe
            </button>
            <button
              type="button"
              onClick={() => setDirection('owed_to_me')}
              className="rounded-lg min-h-[38px] text-[13px]"
              style={{
                background: direction === 'owed_to_me' ? 'var(--accent-solid)' : 'transparent',
                color: direction === 'owed_to_me' ? '#FFFFFF' : 'var(--muted)',
              }}
            >
              Owed to me
            </button>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Loan title
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Home renovation loan"
              className="ledger-field"
            />
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Counterparty / Lender
            </label>
            <input
              type="text"
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              placeholder="e.g. HDFC Bank"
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
                value={totalAmount}
                onChange={(e) => setTotalAmount(e.target.value)}
                className="ledger-field"
              />
            </div>
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Duration (months)
              </label>
              <input
                type="number"
                min="1"
                value={durationMonths}
                onChange={(e) => setDurationMonths(e.target.value)}
                className="ledger-field"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Interest (%)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={interestRate}
                onChange={(e) => setInterestRate(e.target.value)}
                className="ledger-field"
              />
            </div>
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Rate period
              </label>
              <select
                value={interestRatePeriod}
                onChange={(e) => setInterestRatePeriod(e.target.value as LoanInterestPeriod)}
                className="ledger-field"
              >
                <option value="annual">Annual</option>
                <option value="monthly">Monthly</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Method
              </label>
              <select
                value={calculationMethod}
                onChange={(e) => setCalculationMethod(e.target.value as LoanCalculationMethod)}
                className="ledger-field"
              >
                <option value="reducing_balance">Reducing</option>
                <option value="flat">Flat</option>
                <option value="zero_interest">0% Interest</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Start date
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="ledger-field"
              />
            </div>
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Next payment date
              </label>
              <input
                type="date"
                value={nextPaymentDate}
                onChange={(e) => setNextPaymentDate(e.target.value)}
                className="ledger-field"
              />
            </div>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Description (optional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Notes or loan account ref"
              className="ledger-field"
            />
          </div>
          {error && (
            <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
              {error}
            </p>
          )}
          <button type="submit" className="ledger-btn-primary w-full">
            Save loan
          </button>
        </form>
      </Modal>

      <Modal
        open={Boolean(repayLoanId)}
        onClose={() => setRepayLoanId(null)}
        title="Record repayment"
      >
        <form onSubmit={handleRepay} className="space-y-4">
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Repayment amount ({currency})
            </label>
            <input
              type="number"
              step="0.01"
              required
              min="1"
              value={repayAmount}
              onChange={(e) => setRepayAmount(e.target.value)}
              className="ledger-field"
            />
          </div>
          <button type="submit" className="ledger-btn-primary w-full">
            Confirm repayment
          </button>
        </form>
      </Modal>
      <Modal
        open={Boolean(historyLoanId)}
        onClose={() => setHistoryLoanId(null)}
        title={(() => {
          const l = data.loans.find((item) => item.id === historyLoanId);
          return l ? `Transactions — ${l.name}` : 'Transactions';
        })()}
      >
        {(() => {
          const activeLoan = data.loans.find((item) => item.id === historyLoanId);
          if (!activeLoan) return null;
          const entries = (data.loanTransactions ?? []).filter((lt) => lt.loanId === activeLoan.id);
          const badgeLabel: Record<LoanTxType, string> = {
            repayment: 'Repayment',
            interest: 'Interest',
            adjustment: 'Adjustment',
            disbursement: 'Disbursement',
          };
          return (
            <div className="space-y-4">
              <div
                className="rounded-xl p-3 flex items-center justify-between text-[13px]"
                style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
              >
                <span style={{ color: 'var(--muted)' }}>Remaining balance</span>
                <strong className="tabular-nums">
                  {formatMoney(activeLoan.remainingAmount, currency, { masked })}
                </strong>
              </div>

              {entries.length === 0 ? (
                <p className="text-[13px] py-4 text-center" style={{ color: 'var(--muted)' }}>
                  No transactions recorded for this {activeLoan.direction === 'owed_by_me' ? 'loan' : 'debt'} yet.
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                  {entries.map((entry) => (
                    <div
                      key={entry.id}
                      className="rounded-xl p-3 text-[12.5px] space-y-1"
                      style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">
                          {badgeLabel[entry.txType]} · {formatMoney(entry.amount, currency, { masked })}
                        </span>
                        <span className="text-[11px]" style={{ color: 'var(--muted)' }}>
                          {formatDateShort(entry.occurredAt)} · {formatTimeShort(entry.occurredAt)}
                        </span>
                      </div>
                      {(entry.principalAmount > 0 || entry.interestAmount > 0) && (
                        <div className="text-[11.5px] tabular-nums" style={{ color: 'var(--muted)' }}>
                          Principal: {formatMoney(entry.principalAmount, currency, { masked })} · Interest:{' '}
                          {formatMoney(entry.interestAmount, currency, { masked })}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-[11.5px]" style={{ color: 'var(--muted)' }}>
                        <span>{entry.description ?? '—'}</span>
                        <span className="tabular-nums">
                          Bal: {formatMoney(entry.remainingBalance, currency, { masked })}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form
                className="pt-3 border-t space-y-2.5"
                style={{ borderColor: 'var(--edge)' }}
                onSubmit={(e) => {
                  e.preventDefault();
                  const num = Number(adjAmount);
                  if (!Number.isFinite(num) || num === 0) {
                    setAdjError('Enter a non-zero amount.');
                    return;
                  }
                  recordLoanAdjustment(activeLoan.id, adjType, num, adjDesc.trim() || undefined);
                  setAdjAmount('');
                  setAdjDesc('');
                  setAdjError('');
                }}
              >
                <div className="text-[12px] font-medium">Add interest or adjustment</div>
                <div className="grid grid-cols-3 gap-2">
                  <select
                    aria-label="Entry type"
                    value={adjType}
                    onChange={(e) => setAdjType(e.target.value as 'interest' | 'adjustment')}
                    className="ledger-field text-[12px]"
                  >
                    <option value="interest">Interest</option>
                    <option value="adjustment">Adjustment</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Amount"
                    aria-label="Adjustment amount"
                    value={adjAmount}
                    onChange={(e) => setAdjAmount(e.target.value)}
                    className="ledger-field col-span-2 text-[12px]"
                  />
                </div>
                <input
                  type="text"
                  placeholder="Description (optional)"
                  aria-label="Adjustment description"
                  value={adjDesc}
                  onChange={(e) => setAdjDesc(e.target.value)}
                  className="ledger-field text-[12px]"
                />
                {adjError && (
                  <p className="text-[12px]" style={{ color: 'var(--neg)' }}>
                    {adjError}
                  </p>
                )}
                <button type="submit" className="ledger-btn-secondary w-full text-[12.5px]">
                  Record {adjType}
                </button>
              </form>
            </div>
          );
        })()}
      </Modal>
      <NegativeBalanceConfirmModal
        open={Boolean(negConfirm)}
        items={negConfirm?.items ?? []}
        masked={masked}
        actionLabel="loan repayment"
        onCancel={() => setNegConfirm(null)}
        onConfirm={() => {
          if (!negConfirm) return;
          const { loanId, amount } = negConfirm;
          setNegConfirm(null);
          recordLoanRepayment(loanId, amount, { allowNegative: true });
          setRepayAmount('');
          setRepayLoanId(null);
        }}
      />
    </div>
  );
}
