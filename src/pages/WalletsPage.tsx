import { useState } from 'react';
import { ArrowLeftRight, ChevronRight, CreditCard, Pencil, Plus, Trash2 } from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatDateShort, formatMoney } from '../lib/format';
import { computeTotalBalance } from '../lib/finance';
import {
  computeCreditCardSummary,
  evaluateNegativeBalanceImpact,
  type NegativeBalanceImpactItem,
} from '../lib/balancePolicy';
import { validateWalletInput, walletHasTransactions } from '../lib/walletValidation';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { Modal } from '../components/ui/Modal';
import { EditWalletModal } from '../components/modals/EditWalletModal';
import { NegativeBalanceConfirmModal } from '../components/modals/NegativeBalanceConfirmModal';
import type { Wallet, WalletType } from '../types/ledger';

export function WalletsPage({
  addWalletOpen,
  onCloseAddWallet,
  onOpenAddWallet,
}: {
  addWalletOpen: boolean;
  onCloseAddWallet: () => void;
  onOpenAddWallet: () => void;
}) {
  const { data, addWallet, updateWallet, deleteWallet, transferBetweenWallets, setRoute } =
    useLedger();
  const [transferOpen, setTransferOpen] = useState(false);
  const [editingWallet, setEditingWallet] = useState<Wallet | null>(null);

  // Add wallet state
  const [name, setName] = useState('');
  const [type, setType] = useState<WalletType>('bank');
  const [balance, setBalance] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [statementDay, setStatementDay] = useState('15');
  const [dueDay, setDueDay] = useState('5');
  const [walletError, setWalletError] = useState<string | null>(null);

  // Transfer state
  const [fromId, setFromId] = useState(data.wallets[0]?.id ?? '');
  const [toId, setToId] = useState(data.wallets[1]?.id ?? data.wallets[0]?.id ?? '');
  const [txAmount, setTxAmount] = useState('');
  const [txNote, setTxNote] = useState('');
  const [txError, setTxError] = useState<string | null>(null);

  // Credit card repayment state
  const [repayCard, setRepayCard] = useState<Wallet | null>(null);
  const [repaySourceId, setRepaySourceId] = useState('');
  const [repayAmount, setRepayAmount] = useState('');
  const [repayError, setRepayError] = useState<string | null>(null);

  // Negative balance confirmation state
  const [negConfirm, setNegConfirm] = useState<{
    items: NegativeBalanceImpactItem[];
    actionLabel: string;
    onConfirm: () => void;
  } | null>(null);

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;
  const total = computeTotalBalance(data.wallets);

  const handleAddWallet = (e: React.FormEvent) => {
    e.preventDefault();
    const colorMap: Record<WalletType, string> = {
      bank: '#A791FF',
      cash: '#44D9AA',
      credit_card: '#F4A261',
      savings: '#5B9BFF',
      other: '#EC4899',
    };
    const iconMap: Record<WalletType, string> = {
      bank: 'landmark',
      cash: 'banknote',
      credit_card: 'credit-card',
      savings: 'shield',
      other: 'wallet',
    };
    const effectiveBalance =
      type === 'credit_card' && !balance.trim() && creditLimit.trim()
        ? creditLimit
        : balance;
    const validation = validateWalletInput({
      name,
      type,
      icon: iconMap[type],
      color: colorMap[type],
      balanceInput: effectiveBalance,
      creditLimitInput: type === 'credit_card' ? creditLimit : undefined,
      statementDayInput: type === 'credit_card' ? statementDay : undefined,
      dueDayInput: type === 'credit_card' ? dueDay : undefined,
      allowBalanceEdit: true,
      existingWallets: data.wallets,
    });
    if (!validation.ok) {
      setWalletError(validation.error);
      return;
    }
    addWallet({
      name: validation.normalizedName,
      type: validation.type,
      currency,
      balance: validation.balance ?? 0,
      ...(validation.creditLimit !== undefined ? { creditLimit: validation.creditLimit } : {}),
      ...(validation.statementDay !== undefined ? { statementDay: validation.statementDay } : {}),
      ...(validation.dueDay !== undefined ? { dueDay: validation.dueDay } : {}),
      color: validation.color,
      icon: validation.icon,
    });
    setName('');
    setBalance('');
    setCreditLimit('');
    setStatementDay('15');
    setDueDay('5');
    setWalletError(null);
    onCloseAddWallet();
  };

  const executeTransfer = (amt: number, note: string, allowNegative = false) => {
    const res = transferBetweenWallets({
      fromWalletId: fromId,
      toWalletId: toId,
      amount: amt,
      description: note,
      allowNegative,
    });
    if (res.error) {
      setTxError(res.error);
      return;
    }
    setTxAmount('');
    setTxNote('');
    setTransferOpen(false);
  };

  const handleTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    setTxError(null);
    const amt = Number(txAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setTxError('Enter an amount greater than zero.');
      return;
    }
    if (fromId === toId) {
      setTxError('Source and destination wallets must be different.');
      return;
    }
    const note = txNote.trim() || 'Wallet transfer';
    const impact = evaluateNegativeBalanceImpact(data.wallets, [
      { walletId: fromId, delta: -amt },
      { walletId: toId, delta: amt },
    ]);
    if (impact.requiresConfirmation) {
      setNegConfirm({
        items: impact.affectedWallets,
        actionLabel: 'transfer',
        onConfirm: () => {
          setNegConfirm(null);
          executeTransfer(amt, note, true);
        },
      });
      return;
    }
    executeTransfer(amt, note);
  };

  const openRepayCard = (card: Wallet) => {
    const summary = computeCreditCardSummary(card, data.transactions);
    const source = data.wallets.find((w) => w.id !== card.id && w.type !== 'credit_card') ?? data.wallets.find((w) => w.id !== card.id);
    setRepayCard(card);
    setRepaySourceId(source?.id ?? '');
    const defaultAmt =
      summary.statementOutstanding > 0
        ? summary.statementOutstanding
        : summary.usedCredit > 0
          ? summary.usedCredit
          : '';
    setRepayAmount(defaultAmt ? String(defaultAmt) : '');
    setRepayError(null);
  };

  const executeCardRepayment = (
    card: Wallet,
    sourceId: string,
    amt: number,
    allowNegative = false,
  ) => {
    const res = transferBetweenWallets({
      fromWalletId: sourceId,
      toWalletId: card.id,
      amount: amt,
      description: `Credit card payment · ${card.name}`,
      allowNegative,
    });
    if (res.error) {
      setRepayError(res.error);
      return;
    }
    setRepayCard(null);
    setRepayAmount('');
    setRepayError(null);
  };

  const handleCardRepayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayCard) return;
    setRepayError(null);
    const amt = Number(repayAmount);
    if (!repaySourceId) {
      setRepayError('Select a source wallet.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setRepayError('Enter a valid repayment amount greater than zero.');
      return;
    }
    const impact = evaluateNegativeBalanceImpact(data.wallets, [
      { walletId: repaySourceId, delta: -amt },
      { walletId: repayCard.id, delta: amt },
    ]);
    if (impact.requiresConfirmation) {
      setNegConfirm({
        items: impact.affectedWallets,
        actionLabel: 'card repayment',
        onConfirm: () => {
          setNegConfirm(null);
          executeCardRepayment(repayCard, repaySourceId, amt, true);
        },
      });
      return;
    }
    executeCardRepayment(repayCard, repaySourceId, amt);
  };

  return (
    <div className="space-y-5">
      {/* Total balance */}
      <section className="ledger-card p-5 flex items-center justify-between gap-4">
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Total balance
          </div>
          <div className="text-[28px] font-bold tabular-nums mt-0.5">
            {formatMoney(total, currency, { masked })}
          </div>
        </div>
        <button type="button" onClick={onOpenAddWallet} className="lg:hidden ledger-btn-primary">
          <Plus size={16} /> Add wallet
        </button>
      </section>

      {/* Wallet cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {data.wallets.map((w) => {
          const cc = w.type === 'credit_card' ? computeCreditCardSummary(w, data.transactions) : null;
          return (
            <section
              key={w.id}
              className="ledger-card p-5 relative overflow-hidden flex flex-col justify-between min-h-[145px]"
              style={{
                background: `linear-gradient(135deg, ${w.color}18 0%, var(--panel) 65%)`,
              }}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <CategoryIcon icon={w.icon} color={w.color} />
                  <div>
                    <div className="text-[15px] font-semibold">{w.name}</div>
                    <div className="text-[12px] capitalize" style={{ color: 'var(--muted)' }}>
                      {w.type.replace('_', ' ')} · {w.currency}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditingWallet(w)}
                    aria-label={`Edit ${w.name}`}
                    className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100 hover:bg-white/5"
                    style={{ color: 'var(--muted)' }}
                  >
                    <Pencil size={14} />
                  </button>
                  {data.wallets.length > 1 && (
                    <button
                      type="button"
                      onClick={() => deleteWallet(w.id)}
                      aria-label={`Delete ${w.name}`}
                      className="w-8 h-8 min-h-0 rounded-lg opacity-60 hover:opacity-100 hover:bg-white/5"
                      style={{ color: 'var(--neg)' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>

              {cc ? (
                <div className="mt-4 space-y-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <div className="text-[11px]" style={{ color: 'var(--muted)' }}>
                        Available credit
                      </div>
                      <div className="text-[22px] font-bold tabular-nums">
                        {formatMoney(cc.availableCredit, currency, { masked })}
                      </div>
                    </div>
                    <div className="text-right text-[11.5px] tabular-nums" style={{ color: 'var(--muted)' }}>
                      <div>Limit {formatMoney(cc.creditLimit, currency, { masked })}</div>
                      <div>Used {formatMoney(cc.usedCredit, currency, { masked })}</div>
                    </div>
                  </div>

                  <div className="h-1.5 rounded-full overflow-hidden" style={{ background: 'var(--field)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${cc.utilizationPct}%`,
                        background:
                          cc.utilizationPct >= 80
                            ? 'var(--neg)'
                            : cc.utilizationPct >= 50
                              ? 'var(--warn)'
                              : w.color,
                      }}
                    />
                  </div>

                  <div
                    className="flex items-center justify-between gap-2 text-[11.5px] pt-1"
                    style={{ color: 'var(--muted)' }}
                  >
                    <span>
                      Stmt due:{' '}
                      <strong style={{ color: cc.statementOutstanding > 0 ? 'var(--warn)' : 'var(--text)' }}>
                        {formatMoney(cc.statementOutstanding, currency, { masked })}
                      </strong>
                    </span>
                    <span>Due {formatDateShort(cc.nextDueDate)}</span>
                  </div>

                  {data.wallets.length > 1 && (
                    <button
                      type="button"
                      onClick={() => openRepayCard(w)}
                      className="ledger-btn-secondary w-full min-h-[34px] text-[12px] gap-1.5"
                    >
                      <CreditCard size={13} /> Pay card
                    </button>
                  )}
                </div>
              ) : (
                <div className="mt-4">
                  <div
                    className="text-[24px] font-bold tabular-nums"
                    style={w.balance < 0 ? { color: 'var(--neg)' } : undefined}
                  >
                    {formatMoney(w.balance, currency, { masked })}
                  </div>
                  {w.balance < 0 && (
                    <div className="text-[11.5px] mt-1" style={{ color: 'var(--neg)' }}>
                      Shortfall: {formatMoney(Math.abs(w.balance), currency, { masked })}
                    </div>
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Transfer CTA */}
      <button
        type="button"
        onClick={() => setTransferOpen(true)}
        className="ledger-card w-full py-3.5 text-[14px] font-medium hover:border-[var(--accent)]"
      >
        <ArrowLeftRight size={17} />
        <span>Transfer between wallets</span>
      </button>

      {/* Management quick links */}
      <section className="ledger-card p-5">
        <h2 className="mb-3">Management</h2>
        <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
          {(
            [
              { label: 'Budgets', route: 'budgets' },
              { label: 'Goals', route: 'goals' },
              { label: 'Loans & debts', route: 'loans' },
              { label: 'Categories', route: 'categories' },
            ] as const
          ).map((item) => (
            <button
              key={item.route}
              type="button"
              onClick={() => setRoute(item.route)}
              className="w-full justify-between py-3.5 px-1 text-[14px]"
              style={{ color: 'var(--text)' }}
            >
              <span>{item.label}</span>
              <ChevronRight size={16} style={{ color: 'var(--muted)' }} />
            </button>
          ))}
        </div>
      </section>

      {/* Edit Wallet Modal */}
      <EditWalletModal
        wallet={editingWallet}
        existingWallets={data.wallets}
        hasTransactions={
          editingWallet ? walletHasTransactions(editingWallet.id, data.transactions) : false
        }
        masked={masked}
        onClose={() => setEditingWallet(null)}
        onSave={updateWallet}
      />

      {/* Add Wallet Modal */}
      <Modal open={addWalletOpen} onClose={onCloseAddWallet} title="Add wallet">
        <form onSubmit={handleAddWallet} className="space-y-4">
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Wallet name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. ICICI Savings"
              className="ledger-field"
            />
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Account type
            </label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as WalletType)}
              className="ledger-field"
            >
              <option value="bank">Bank account</option>
              <option value="cash">Cash</option>
              <option value="credit_card">Credit card</option>
              <option value="savings">Savings</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              {type === 'credit_card'
                ? `Available credit (${currency})`
                : `Current balance (${currency})`}
            </label>
            <input
              type="number"
              step="0.01"
              value={balance}
              onChange={(e) => setBalance(e.target.value)}
              placeholder={type === 'credit_card' ? 'Defaults to credit limit' : '0'}
              className="ledger-field"
            />
          </div>
          {type === 'credit_card' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                  Credit limit ({currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(e.target.value)}
                  placeholder="100000"
                  className="ledger-field"
                />
              </div>
              <div>
                <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                  Statement day
                </label>
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={statementDay}
                  onChange={(e) => setStatementDay(e.target.value)}
                  className="ledger-field"
                />
              </div>
              <div>
                <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                  Due day
                </label>
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={dueDay}
                  onChange={(e) => setDueDay(e.target.value)}
                  className="ledger-field"
                />
              </div>
            </div>
          )}
          {walletError && (
            <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
              {walletError}
            </p>
          )}
          <button type="submit" className="ledger-btn-primary w-full">
            Save wallet
          </button>
        </form>
      </Modal>

      {/* Transfer Modal */}
      <Modal open={transferOpen} onClose={() => setTransferOpen(false)} title="Transfer between wallets">
        <form onSubmit={handleTransfer} className="space-y-4">
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              From wallet
            </label>
            <select
              value={fromId}
              onChange={(e) => setFromId(e.target.value)}
              className="ledger-field"
            >
              {data.wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({formatMoney(w.balance, currency, { masked })})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              To wallet
            </label>
            <select
              value={toId}
              onChange={(e) => setToId(e.target.value)}
              className="ledger-field"
            >
              {data.wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name} ({formatMoney(w.balance, currency, { masked })})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Amount ({currency})
            </label>
            <input
              type="number"
              step="0.01"
              value={txAmount}
              onChange={(e) => setTxAmount(e.target.value)}
              placeholder="0"
              className="ledger-field"
            />
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Note (optional)
            </label>
            <input
              type="text"
              value={txNote}
              onChange={(e) => setTxNote(e.target.value)}
              placeholder="e.g. Card bill settlement"
              className="ledger-field"
            />
          </div>
          {txError && (
            <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
              {txError}
            </p>
          )}
          <button type="submit" className="ledger-btn-primary w-full">
            Complete transfer
          </button>
        </form>
      </Modal>
      {/* Credit Card Repayment Modal */}
      <Modal
        open={Boolean(repayCard)}
        onClose={() => setRepayCard(null)}
        title={repayCard ? `Pay ${repayCard.name}` : 'Pay credit card'}
        subtitle="Repayment restores available credit without counting as a second expense."
      >
        {repayCard && (
          <form onSubmit={handleCardRepayment} className="space-y-4">
            {(() => {
              const cc = computeCreditCardSummary(repayCard, data.transactions);
              return (
                <div
                  className="rounded-xl p-3 text-[12.5px] grid grid-cols-2 gap-2"
                  style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
                >
                  <div>
                    <div style={{ color: 'var(--muted)' }}>Statement due</div>
                    <strong className="tabular-nums">
                      {formatMoney(cc.statementOutstanding, currency, { masked })}
                    </strong>
                  </div>
                  <div>
                    <div style={{ color: 'var(--muted)' }}>Total used credit</div>
                    <strong className="tabular-nums">
                      {formatMoney(cc.usedCredit, currency, { masked })}
                    </strong>
                  </div>
                </div>
              );
            })()}
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Pay from wallet
              </label>
              <select
                value={repaySourceId}
                onChange={(e) => setRepaySourceId(e.target.value)}
                className="ledger-field"
              >
                {data.wallets
                  .filter((w) => w.id !== repayCard.id)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({formatMoney(w.balance, currency, { masked })})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
                Repayment amount ({currency})
              </label>
              <input
                type="number"
                step="0.01"
                value={repayAmount}
                onChange={(e) => setRepayAmount(e.target.value)}
                placeholder="0"
                className="ledger-field"
              />
            </div>
            {repayError && (
              <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
                {repayError}
              </p>
            )}
            <button type="submit" className="ledger-btn-primary w-full">
              Confirm card payment
            </button>
          </form>
        )}
      </Modal>

      <NegativeBalanceConfirmModal
        open={Boolean(negConfirm)}
        items={negConfirm?.items ?? []}
        masked={masked}
        actionLabel={negConfirm?.actionLabel ?? 'transaction'}
        onCancel={() => setNegConfirm(null)}
        onConfirm={() => negConfirm?.onConfirm()}
      />
    </div>
  );
}
