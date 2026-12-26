import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankUserData } from '../data/defaultData';
import {
  acknowledgeOfflineMutation, enqueueOfflineMutation, loadOfflineQueue,
  mergeCloudWithPendingOffline, saveUserCache, loadUserCache, clearUserLocalData, type OfflineMutation,
} from '../lib/syncEngine';

const mutation = (id: string, operation: OfflineMutation['operation'], row: string): OfflineMutation => ({
  id, operation, table: 'transactions', payload: { id: row },
  match: { id: row }, queuedAt: '2026-01-01T00:00:00Z',
});

describe('offline persistence and refresh', () => {
  beforeEach(() => localStorage.clear());

  it('preserves additions and replacements made while a mutation is in flight', () => {
    const sent = mutation('one', 'upsert', 'tx1');
    enqueueOfflineMutation('user', sent);
    enqueueOfflineMutation('user', { ...sent, payload: { id: 'tx1', amount: 20 } });
    enqueueOfflineMutation('user', mutation('two', 'delete', 'tx2'));
    acknowledgeOfflineMutation('user', sent);
    expect(loadOfflineQueue('user').map(m => m.id)).toEqual(['one', 'two']);
    expect(loadOfflineQueue('other')).toEqual([]);
  });

  it('overlays pending edits and deletes without reverting unrelated cloud changes', () => {
    const remote = createBlankUserData({ id: 'user', email: 'test@example.com' });
    const tx = { id: 'tx1', type: 'expense' as const, amount: 10, description: 'A',
      walletId: 'wallet', occurredAt: '2026-01-01T00:00:00Z' };
    remote.transactions = [tx, { ...tx, id: 'tx2' }, { ...tx, id: 'tx3', amount: 99 }];
    const local = { ...remote, transactions: [{ ...tx, amount: 25 }, { ...tx, id: 'tx3', amount: 1 }] };
    const merged = mergeCloudWithPendingOffline(remote, local, [
      mutation('edit', 'upsert', 'tx1'), mutation('delete', 'delete', 'tx2'),
    ]);
    expect(merged.transactions.map(t => [t.id, t.amount])).toEqual([['tx1', 25], ['tx3', 99]]);
  });

  it('surfaces storage failures when enqueueing', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    try {
      expect(() => enqueueOfflineMutation('user', mutation('one', 'upsert', 'tx1'))).toThrow('full');
    } finally {
      spy.mockRestore();
    }
  });

  it('clears only the deleted user cache and both offline queue formats', () => {
    saveUserCache('user', createBlankUserData({ id: 'user', email: 'test@example.com' }));
    saveUserCache('other', createBlankUserData({ id: 'other', email: 'other@example.com' }));
    enqueueOfflineMutation('user', mutation('pending', 'upsert', 'tx1'));
    enqueueOfflineMutation('other', mutation('other-pending', 'upsert', 'tx2'));

    clearUserLocalData('user');

    expect(loadUserCache('user')).toBeNull();
    expect(loadOfflineQueue('user')).toEqual([]);
    expect(loadUserCache('other')?.profile.id).toBe('other');
    expect(loadOfflineQueue('other').map(item => item.id)).toEqual(['other-pending']);
  });

  it('reconciles pending ledger transfers against the fetched balance once', () => {
    const remote = createBlankUserData({ id: 'user', email: 'test@example.com' });
    const wallet = { id: 'a', name: 'A', type: 'cash' as const, currency: 'INR' as const,
      balance: 100, color: '#000000', icon: 'wallet', sortOrder: 1 };
    remote.wallets = [wallet, { ...wallet, id: 'b', balance: 20 }];
    const tx = { id: 'tx1', type: 'transfer' as const, amount: 12.34, description: 'Transfer',
      walletId: 'a', toWalletId: 'b', occurredAt: '2026-01-01T00:00:00Z' };
    const local = { ...remote, transactions: [tx] };
    const pending = [{ ...mutation('op', 'upsert', 'tx1'), table: 'ledger_transaction', payload: {
      id: tx.id, type: tx.type, amount: tx.amount, description: tx.description,
      wallet_id: tx.walletId, to_wallet_id: tx.toWalletId, occurred_at: tx.occurredAt,
    } }];
    const merged = mergeCloudWithPendingOffline(remote, local, pending);
    expect(merged.wallets.map(w => w.balance)).toEqual([87.66, 32.34]);
    // A committed write whose response was lost is already reflected in cloud balances.
    expect(mergeCloudWithPendingOffline(merged, local, pending).wallets.map(w => w.balance))
      .toEqual([87.66, 32.34]);
  });

  it('does not debit a goal contribution again after a lost response', () => {
    const remote = createBlankUserData({ id: 'user', email: 'test@example.com' });
    remote.wallets = [{ id: 'wallet', name: 'Cash', type: 'cash', currency: 'INR', balance: 95,
      color: '#000000', icon: 'wallet', sortOrder: 1 }];
    remote.goals = [{ id: 'goal', name: 'Trip', icon: 'target', color: '#000000', targetAmount: 100,
      currentAmount: 5, appliedContributionIds: ['op'] }];
    const pending = [{ ...mutation('queue', 'upsert', 'op'), table: 'goal_contribution',
      payload: { id: 'op', goal_id: 'goal', wallet_id: 'wallet', amount: 5 } }];
    const merged = mergeCloudWithPendingOffline(remote, remote, pending);
    expect(merged.wallets[0].balance).toBe(95);
    expect(merged.goals[0].currentAmount).toBe(5);
  });

  it('keeps a replaced mutation ahead of later queued operations', () => {
    const first = mutation('first', 'upsert', 'tx1');
    enqueueOfflineMutation('user', first);
    enqueueOfflineMutation('user', mutation('second', 'delete', 'tx2'));
    enqueueOfflineMutation('user', { ...first, payload: { id: 'tx1', amount: 25 } });
    expect(loadOfflineQueue('user').map(item => item.id)).toEqual(['first', 'second']);
    expect(loadOfflineQueue('user')[0].payload.amount).toBe(25);
  });
});
