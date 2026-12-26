import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enqueueOfflineMutation, loadOfflineQueue, type OfflineMutation } from '../lib/syncEngine';

const { upsert, rpc } = vi.hoisted(() => ({ upsert: vi.fn(), rpc: vi.fn() }));
vi.mock('../lib/supabase', () => ({ supabase: { from: () => ({ upsert }), rpc } }));
import { flushOfflineQueue } from '../lib/supabaseRepo';

const item = (id: string): OfflineMutation => ({
  id, table: 'transactions', operation: 'upsert', payload: { id }, queuedAt: '2026-01-01',
});

describe('offline flush', () => {
  beforeEach(() => { localStorage.clear(); upsert.mockReset(); rpc.mockReset(); });

  it('retries the same atomic ledger operation after a failed response', async () => {
    const operation: OfflineMutation = { ...item('op'), table: 'ledger_transaction',
      payload: { id: 'transaction-id', amount: 12.34 } };
    rpc.mockResolvedValueOnce({ error: { message: 'timeout' } }).mockResolvedValueOnce({ error: null });
    enqueueOfflineMutation('user', operation);
    await expect(flushOfflineQueue('user')).rejects.toThrow('timeout');
    expect(await flushOfflineQueue('user')).toBe(1);
    expect(rpc).toHaveBeenNthCalledWith(1, 'apply_ledger_transaction', {
      p_transaction: operation.payload, p_delete: false,
    });
    expect(rpc.mock.calls[1]).toEqual(rpc.mock.calls[0]);
    expect(loadOfflineQueue('user')).toEqual([]);
  });

  it('retains a payment until its atomic RPC succeeds', async () => {
    const payment: OfflineMutation = { ...item('payment'), table: 'financial_payment',
      payload: { id: 'tx', kind: 'loan', record_id: 'loan', transaction: { id: 'tx', amount: 10 } } };
    rpc.mockResolvedValueOnce({ error: { message: 'conflict' } }).mockResolvedValueOnce({ error: null });
    enqueueOfflineMutation('user', payment);
    await expect(flushOfflineQueue('user')).rejects.toThrow('conflict');
    expect(loadOfflineQueue('user')).toEqual([payment]);
    await flushOfflineQueue('user');
    expect(rpc).toHaveBeenCalledWith('apply_financial_payment', {
      p_kind: 'loan', p_record_id: 'loan', p_transaction: payment.payload.transaction,
    });
    expect(loadOfflineQueue('user')).toEqual([]);
  });

  it('retains legacy financial writes for reconciliation instead of replaying them', async () => {
    const legacy = item('legacy');
    localStorage.setItem('expensa_offline_queue_v1_user', JSON.stringify([legacy]));
    await expect(flushOfflineQueue('user')).rejects.toThrow('Legacy financial changes');
    expect(loadOfflineQueue('user')).toEqual([legacy]);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('serializes flushes and sends mutations added during an in-flight request', async () => {
    let finish!: (value: { error: null }) => void;
    upsert.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce({ error: null });
    enqueueOfflineMutation('user', item('first'));
    const first = flushOfflineQueue('user');
    expect(flushOfflineQueue('user')).toBe(first);
    enqueueOfflineMutation('user', item('second'));
    finish({ error: null });
    expect(await first).toBe(2);
    expect(upsert).toHaveBeenCalledTimes(2);
    expect(loadOfflineQueue('user')).toEqual([]);
  });

  it('retains failed and subsequent writes for retry', async () => {
    upsert.mockResolvedValueOnce({ error: { message: 'offline' } });
    enqueueOfflineMutation('user', item('first'));
    enqueueOfflineMutation('user', item('second'));
    await expect(flushOfflineQueue('user')).rejects.toThrow('offline');
    expect(loadOfflineQueue('user').map(m => m.id)).toEqual(['first', 'second']);
  });

  it('retains the same operation after a simulated lost response', async () => {
    const committed = new Map<string, unknown>();
    upsert.mockImplementationOnce(async (row: { id: string }) => {
      committed.set(row.id, row);
      throw new Error('response timed out');
    }).mockImplementationOnce(async (row: { id: string }) => {
      committed.set(row.id, row);
      return { error: null };
    });
    enqueueOfflineMutation('user', item('stable-id'));
    await expect(flushOfflineQueue('user')).rejects.toThrow('response timed out');
    expect(loadOfflineQueue('user').map(m => m.id)).toEqual(['stable-id']);
    expect(await flushOfflineQueue('user')).toBe(1);
    expect(committed.size).toBe(1);
    expect(loadOfflineQueue('user')).toEqual([]);
  });

  it('retains an operation with missing update conditions', async () => {
    enqueueOfflineMutation('user', { ...item('invalid'), operation: 'update' });
    await expect(flushOfflineQueue('user')).rejects.toThrow('Invalid queued operation');
    expect(loadOfflineQueue('user').map(m => m.id)).toEqual(['invalid']);
  });
});
