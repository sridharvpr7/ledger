import { useMemo, useState } from 'react';
import { FileImage, Pencil, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatDateShort, formatMoney, formatTimeShort } from '../lib/format';
import {
  computeDeleteTransactionDeltas,
  evaluateNegativeBalanceImpact,
  type NegativeBalanceImpactItem,
} from '../lib/balancePolicy';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { NegativeBalanceConfirmModal } from '../components/modals/NegativeBalanceConfirmModal';
import type { Transaction, TransactionType } from '../types/ledger';

export function TransactionsPage({
  onEditTransaction,
}: {
  onEditTransaction: (tx: Transaction) => void;
}) {
  const { data, deleteTransaction } = useLedger();
  const [query, setQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | TransactionType>('all');
  const [walletFilter, setWalletFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'highest' | 'lowest'>('newest');
  const [negConfirm, setNegConfirm] = useState<{
    items: NegativeBalanceImpactItem[];
    txId: string;
  } | null>(null);

  const handleRequestDelete = (tx: Transaction) => {
    const impact = evaluateNegativeBalanceImpact(
      data.wallets,
      computeDeleteTransactionDeltas(tx),
    );
    if (impact.requiresConfirmation) {
      setNegConfirm({ items: impact.affectedWallets, txId: tx.id });
      return;
    }
    deleteTransaction(tx.id);
  };

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;
  const catMap = new Map(data.categories.map((c) => [c.id, c]));
  const walletMap = new Map(data.wallets.map((w) => [w.id, w]));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...data.transactions]
      .filter((tx) => {
        if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
        if (walletFilter !== 'all' && tx.walletId !== walletFilter && tx.toWalletId !== walletFilter)
          return false;
        if (categoryFilter !== 'all' && tx.categoryId !== categoryFilter) return false;
        if (q) {
          const catName = tx.categoryId ? catMap.get(tx.categoryId)?.name.toLowerCase() ?? '' : '';
          const walName = walletMap.get(tx.walletId)?.name.toLowerCase() ?? '';
          if (
            !tx.description.toLowerCase().includes(q) &&
            !catName.includes(q) &&
            !walName.includes(q) &&
            !(tx.memo ?? '').toLowerCase().includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'oldest') return new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime();
        if (sortBy === 'highest') return b.amount - a.amount;
        if (sortBy === 'lowest') return a.amount - b.amount;
        return new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime();
      });
  }, [data.transactions, query, typeFilter, walletFilter, categoryFilter, sortBy, catMap, walletMap]);

  const grouped = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const tx of filtered) {
      const dateKey = formatDateShort(tx.occurredAt);
      const list = map.get(dateKey) ?? [];
      list.push(tx);
      map.set(dateKey, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <div className="space-y-4">
      <section className="ledger-card p-4 md:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              size={17}
              className="absolute left-3.5 top-1/2 -translate-y-1/2"
              style={{ color: 'var(--muted)' }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search transactions"
              className="ledger-field pl-10"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="ledger-btn-secondary shrink-0"
          >
            <SlidersHorizontal size={16} />
            <span>Filters</span>
          </button>
        </div>

        {showFilters && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t" style={{ borderColor: 'var(--edge)' }}>
            <select
              aria-label="Filter by type"
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'all' | TransactionType)}
              className="ledger-field"
            >
              <option value="all">All types</option>
              <option value="income">Income</option>
              <option value="expense">Expense</option>
              <option value="transfer">Transfer</option>
            </select>

            <select
              aria-label="Filter by wallet"
              value={walletFilter}
              onChange={(e) => setWalletFilter(e.target.value)}
              className="ledger-field"
            >
              <option value="all">All wallets</option>
              {data.wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="ledger-field"
            >
              <option value="all">All categories</option>
              {data.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Sort transactions"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="ledger-field"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="highest">Highest amount</option>
              <option value="lowest">Lowest amount</option>
            </select>
          </div>
        )}

        {grouped.length === 0 ? (
          <div className="py-12 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
            No matching transactions found.
          </div>
        ) : (
          <div className="space-y-6 pt-2">
            {grouped.map(([dateLabel, items]) => (
              <div key={dateLabel}>
                <div className="text-[12px] font-medium mb-2" style={{ color: 'var(--muted)' }}>
                  {dateLabel}
                </div>
                <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
                  {items.map((tx) => {
                    const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
                    const wal = walletMap.get(tx.walletId);
                    const toWal = tx.toWalletId ? walletMap.get(tx.toWalletId) : undefined;
                    return (
                      <div
                        key={tx.id}
                        className="py-3 flex items-center justify-between gap-3 group"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <CategoryIcon
                            icon={cat?.icon ?? (tx.type === 'transfer' ? 'repeat' : 'tag')}
                            color={cat?.color ?? '#A791FF'}
                          />
                          <div className="min-w-0">
                            <div className="text-[14px] font-medium truncate">{tx.description}</div>
                            <div className="text-[12px] truncate" style={{ color: 'var(--muted)' }}>
                              {formatTimeShort(tx.occurredAt)} · {wal?.name ?? 'Wallet'}
                              {toWal ? ` → ${toWal.name}` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="hidden md:block text-[13px] w-[140px] truncate" style={{ color: 'var(--muted)' }}>
                          {tx.type === 'transfer' ? 'Transfer' : cat?.name ?? 'Other'}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className="text-[14px] font-semibold tabular-nums"
                            style={{
                              color:
                                tx.type === 'income'
                                  ? 'var(--pos)'
                                  : tx.type === 'expense'
                                    ? 'var(--neg)'
                                    : 'var(--text)',
                            }}
                          >
                            {tx.type === 'income' ? '+' : tx.type === 'expense' ? '-' : ''}
                            {formatMoney(tx.amount, currency, { masked })}
                          </span>

                          <button
                            type="button"
                            onClick={() => onEditTransaction(tx)}
                            disabled={Boolean(tx.financialRecordId)}
                            title={tx.financialRecordId ? 'Linked payment requires a reversal' : 'Edit transaction'}
                            aria-label={`Edit ${tx.description}`}
                            className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100"
                            style={{ color: 'var(--muted)' }}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRequestDelete(tx)}
                            disabled={Boolean(tx.financialRecordId)}
                            title={tx.financialRecordId ? 'Linked payment requires a reversal' : 'Delete transaction'}
                            aria-label={`Delete ${tx.description}`}
                            className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100"
                            style={{ color: 'var(--neg)' }}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Shared Receipt History (Web, Android & Telegram) */}
      {(data.receiptScans?.length ?? 0) > 0 && (
        <section className="ledger-card p-4 md:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Receipt History</h2>
            <span className="text-[12px]" style={{ color: 'var(--muted)' }}>
              {data.receiptScans.length} scan(s)
            </span>
          </div>
          <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
            {data.receiptScans.map((scan) => (
              <div key={scan.id} className="py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {scan.thumbnailDataUrl ? (
                    <img
                      src={scan.thumbnailDataUrl}
                      alt={scan.extracted.merchant ?? 'Receipt'}
                      className="w-10 h-10 rounded-xl object-cover border shrink-0"
                      style={{ borderColor: 'var(--edge)' }}
                    />
                  ) : (
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                    >
                      <FileImage size={18} />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium truncate">
                      {scan.extracted.merchant ?? 'Scanned Receipt'}
                    </div>
                    <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                      {formatDateShort(scan.extracted.date ?? scan.createdAt)} · {scan.source} ·{' '}
                      <span className="capitalize">{scan.status.replace('_', ' ')}</span>
                    </div>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[14px] font-semibold tabular-nums">
                    {scan.extracted.amount !== null
                      ? formatMoney(scan.extracted.amount, currency, { masked })
                      : 'Unclear'}
                  </div>
                  {scan.transactionId && (
                    <div className="text-[11px]" style={{ color: 'var(--pos)' }}>
                      Linked
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
      <NegativeBalanceConfirmModal
        open={Boolean(negConfirm)}
        items={negConfirm?.items ?? []}
        masked={masked}
        actionLabel="transaction deletion"
        onCancel={() => setNegConfirm(null)}
        onConfirm={() => {
          if (!negConfirm) return;
          const id = negConfirm.txId;
          setNegConfirm(null);
          deleteTransaction(id, { allowNegative: true });
        }}
      />
    </div>
  );
}
