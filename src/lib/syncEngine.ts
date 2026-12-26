import type { LedgerDataset, Transaction } from '../types/ledger';

export interface OfflineMutation {
  id: string;
  table: string;
  operation: 'insert' | 'upsert' | 'update' | 'delete';
  payload: Record<string, unknown>;
  match?: Record<string, unknown>;
  onConflict?: string;
  expected?: Record<string, unknown>;
  queuedAt: string;
}

const CACHE_PREFIX = 'expensa_user_cache_v1_';
const QUEUE_PREFIX = 'expensa_offline_queue_v1_';
const ITEM_PREFIX = 'expensa_offline_item_v2_';
const itemPrefix = (userId: string) => `${ITEM_PREFIX}${encodeURIComponent(userId)}:`;
let lastItemOrder = 0;

function transactionFromRow(row: Record<string, unknown>): Transaction {
  return {
    id: String(row.id), type: row.type as Transaction['type'], amount: Number(row.amount),
    description: String(row.description), walletId: String(row.wallet_id),
    toWalletId: row.to_wallet_id ? String(row.to_wallet_id) : undefined,
    categoryId: row.category_id ? String(row.category_id) : undefined,
    occurredAt: String(row.occurred_at), memo: row.memo ? String(row.memo) : undefined,
    isRecurring: Boolean(row.is_recurring), recurringInterval: row.recurring_interval as Transaction['recurringInterval'],
    receiptName: row.receipt_url ? String(row.receipt_url) : undefined,
  };
}

export function saveUserCache(userId: string, dataset: LedgerDataset): void {
  if (!userId) return;
  try {
    localStorage.setItem(`${CACHE_PREFIX}${userId}`, JSON.stringify(dataset));
  } catch {
    // ignore storage quota errors
  }
}

export function loadUserCache(userId: string): LedgerDataset | null {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(`${CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as LedgerDataset;
    if (parsed?.profile?.id !== userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearUserCache(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(`${CACHE_PREFIX}${userId}`);
  } catch {
    // ignore
  }
}

/** Remove cached state and queued writes after a user has explicitly deleted their account. */
export function clearUserLocalData(userId: string): void {
  if (!userId) return;
  clearUserCache(userId);
  try {
    localStorage.removeItem(`${QUEUE_PREFIX}${userId}`);
    const prefix = itemPrefix(userId);
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    throw new Error('Account was deleted, but local cached data could not be fully cleared. Clear this browser’s site data.');
  }
}

export function loadOfflineQueue(userId: string): OfflineMutation[] {
  if (!userId) return [];
  const raw = localStorage.getItem(`${QUEUE_PREFIX}${userId}`);
  const parsed: unknown = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(parsed)) throw new Error('Invalid saved offline queue');
  const entries: Array<{ order: number; mutation: OfflineMutation }> = [];
  const prefix = itemPrefix(userId);
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const entry = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (!entry?.mutation?.id || !Number.isFinite(entry.order)) throw new Error('Invalid saved offline item');
    entries.push(entry);
  }
  entries.sort((a, b) => a.order - b.order || a.mutation.id.localeCompare(b.mutation.id));
  return [...parsed as OfflineMutation[], ...entries.map(e => e.mutation)];
}

export function isLegacyFinancialMutation(userId: string, mutation: OfflineMutation): boolean {
  if (mutation.table !== 'transactions' && !(mutation.table === 'wallets' &&
    mutation.operation === 'update' && 'balance' in mutation.payload)) return false;
  const raw = localStorage.getItem(`${QUEUE_PREFIX}${userId}`);
  if (!raw) return false;
  const legacy = JSON.parse(raw) as OfflineMutation[];
  return legacy.some(item => JSON.stringify(item) === JSON.stringify(mutation));
}

export function enqueueOfflineMutation(userId: string, mutation: OfflineMutation): void {
  enqueueOfflineMutations(userId, [mutation]);
}

export function enqueueOfflineMutations(userId: string, mutations: OfflineMutation[]): void {
  if (!userId) return;
  for (const mutation of mutations) {
    const key = itemPrefix(userId) + encodeURIComponent(mutation.id);
    const existing = localStorage.getItem(key);
    const order = existing ? JSON.parse(existing).order : Math.max(Date.now() * 1000, ++lastItemOrder);
    lastItemOrder = order;
    localStorage.setItem(key, JSON.stringify({ order, mutation }));
  }
}

/** Acknowledge only the version sent, preserving writes made while it was in flight. */
export function acknowledgeOfflineMutation(userId: string, sent: OfflineMutation): void {
  const key = itemPrefix(userId) + encodeURIComponent(sent.id);
  const rawItem = localStorage.getItem(key);
  if (rawItem) {
    if (JSON.stringify(JSON.parse(rawItem).mutation) === JSON.stringify(sent)) localStorage.removeItem(key);
    return;
  }
  // Preserve queues written by earlier versions until each entry is acknowledged.
  const legacyKey = `${QUEUE_PREFIX}${userId}`;
  const legacy = JSON.parse(localStorage.getItem(legacyKey) ?? '[]') as OfflineMutation[];
  const remaining = legacy.filter(item => JSON.stringify(item) !== JSON.stringify(sent));
  if (remaining.length) localStorage.setItem(legacyKey, JSON.stringify(remaining));
  else localStorage.removeItem(legacyKey);
}

/** Overlay only records referenced by pending mutations. */
export function mergeCloudWithPendingOffline(
  remote: LedgerDataset,
  localCache: LedgerDataset | null,
  pendingQueue: OfflineMutation[],
): LedgerDataset {
  if (!localCache || pendingQueue.length === 0) return remote;
  const result = { ...remote };
  const tables = {
    wallets: 'wallets', categories: 'categories', transactions: 'transactions',
    ledger_transaction: 'transactions',
    budgets: 'budgets', goals: 'goals', assets_liabilities: 'assetsLiabilities',
    investments: 'investments', subscriptions: 'subscriptions', bills: 'bills',
    loans: 'loans', notifications: 'notifications', user_reminders: 'reminders',
    push_subscriptions: 'pushSubscriptions',
  } as const;
  for (const mutation of pendingQueue) {
    if (mutation.table === 'goal_contribution') {
      const id = String(mutation.payload.id);
      const goal = result.goals.find(g => g.id === mutation.payload.goal_id);
      const amount = Number(mutation.payload.amount);
      if (!goal || goal.appliedContributionIds?.includes(id)) continue;
      result.goals = result.goals.map(g => g.id === goal.id ? { ...g,
        currentAmount: (Math.round(g.currentAmount * 100) + Math.round(amount * 100)) / 100,
        appliedContributionIds: [...(g.appliedContributionIds ?? []), id] } : g);
      result.wallets = result.wallets.map(w => w.id === mutation.payload.wallet_id ? { ...w,
        balance: (Math.round(w.balance * 100) - Math.round(amount * 100)) / 100 } : w);
      continue;
    }
    if (mutation.table === 'financial_edit') {
      const key = mutation.payload.kind === 'bill' ? 'bills' : 'loans';
      const local = localCache[key].find(row => row.id === mutation.payload.id);
      if (local) Object.assign(result, { [key]: result[key].map(row => row.id === local.id ? local : row) });
      continue;
    }
    if (mutation.table === 'financial_payment') {
      const txId = String(mutation.payload.id);
      const recordId = String(mutation.payload.record_id);
      const key = mutation.payload.kind === 'bill' ? 'bills' : 'loans';
      if (result.transactions.some(row => row.id === txId)) continue;
      const row = mutation.payload.transaction as Record<string, unknown>;
      const tx = { ...transactionFromRow(row), financialRecordId: recordId,
        financialRecordKind: mutation.payload.kind as 'bill' | 'loan' };
      result.transactions = [tx, ...result.transactions];
      if (key === 'bills') result.bills = result.bills.map(b => b.id === recordId
        ? { ...b, status: 'paid', paidAt: tx.occurredAt } : b);
      else result.loans = result.loans.map(l => l.id === recordId ? { ...l,
        remainingAmount: (Math.round(l.remainingAmount * 100) - Math.round(tx.amount * 100)) / 100 } : l);
      continue;
    }
    const key = tables[mutation.table as keyof typeof tables];
    if (!key) continue;
    const id = mutation.match?.id ?? mutation.payload.id;
    if (id == null) continue;
    if (mutation.table === 'goals' && mutation.operation === 'upsert' && result.goals.some(g => g.id === id)) continue;
    const remoteRows = result[key] as Array<{ id: string }>;
    const localRows = localCache[key] as Array<{ id: string }>;
    if (mutation.operation === 'delete') {
      Object.assign(result, { [key]: remoteRows.filter(row => row.id !== String(id)) });
    } else {
      let local = mutation.table === 'ledger_transaction' ? transactionFromRow(mutation.payload)
        : localRows.find(row => row.id === String(id));
      if (!local) continue;
      if (mutation.table === 'wallets' && mutation.operation === 'update') {
        const patch = mutation.payload;
        const fields = ['name', 'type', 'currency', 'balance', 'icon', 'color'] as const;
        local = {
          ...local,
          ...Object.fromEntries(fields.filter(field => field in patch).map(field => [field, patch[field]])),
          ...('credit_limit' in patch ? { creditLimit: patch.credit_limit != null ? Number(patch.credit_limit) : undefined } : {}),
          ...('statement_day' in patch ? { statementDay: patch.statement_day != null ? Number(patch.statement_day) : undefined } : {}),
          ...('due_day' in patch ? { dueDay: patch.due_day != null ? Number(patch.due_day) : undefined } : {}),
        };
      }
      if (mutation.table === 'goals' && mutation.operation === 'upsert') {
        local = { ...local, currentAmount: Number(mutation.payload.current_amount), appliedContributionIds: [] } as typeof local;
      }
      const exists = remoteRows.some(row => row.id === String(id));
      Object.assign(result, { [key]: exists
        ? remoteRows.map(row => row.id === String(id) ? local : row)
        : [...remoteRows, local] });
    }
  }
  // Pending ledger writes change balances on the server in the same operation.
  // Reapply only the difference from the fetched transaction state locally.
  const changedIds = new Set(pendingQueue.filter(m => m.table === 'ledger_transaction' || m.table === 'financial_payment')
    .map(m => String(m.payload.id)));
  if (changedIds.size) {
    const deltas = new Map<string, number>();
    const apply = (tx: LedgerDataset['transactions'][number], sign: number) => {
      const add = (id: string | undefined, amount: number) => {
        if (id) deltas.set(id, (deltas.get(id) ?? 0) + Math.round(amount * 100));
      };
      add(tx.walletId, sign * tx.amount * (tx.type === 'income' ? 1 : -1));
      if (tx.type === 'transfer') add(tx.toWalletId, sign * tx.amount);
    };
    remote.transactions.filter(tx => changedIds.has(tx.id)).forEach(tx => apply(tx, -1));
    result.transactions.filter(tx => changedIds.has(tx.id)).forEach(tx => apply(tx, 1));
    result.wallets = result.wallets.map(w => ({ ...w,
      balance: (Math.round(w.balance * 100) + (deltas.get(w.id) ?? 0)) / 100,
    }));
  }
  return result;
}
