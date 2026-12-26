import { describe, expect, it } from 'vitest';
import { createDemoDataset } from '../data/defaultData';
import { applyChallengeAction, availableChallengeBalance, distributeCents, savedCents, type SavingChallenge } from '../lib/savingChallenges';
import { computeMonthlySummary } from '../lib/finance';

const challenge = (): SavingChallenge => ({
  id: 'challenge', walletId: 'savings', name: 'Trip', currency: 'INR', targetCents: 10000,
  startDate: '2026-01-01', description: '', status: 'active', version: 1,
  boxes: [{ id: 'one', cents: 4000 }, { id: 'two', cents: 6000 }], contributions: [], milestones: [],
});
const at = '2026-01-02T00:00:00Z';
function initial() {
  const d = createDemoDataset();
  d.wallets = [{ id: 'source', name: 'Cash', type: 'cash', currency: 'INR', balance: 100,
    color: '', icon: '', sortOrder: 0 }];
  d.transactions = []; d.notifications = [];
  return applyChallengeAction(d, { kind: 'create', challenge: challenge() });
}
describe('saving challenges', () => {
  it('deletes challenge transfers and wallet while restoring original balances', () => {
    const saved = applyChallengeAction(initial(), { kind: 'save', id: 'challenge', boxId: 'one',
      walletId: 'source', cents: 4000, operationId: 'op', at });
    expect(availableChallengeBalance(saved.wallets, saved.savingChallenges!)).toBe(60);
    const deleted = applyChallengeAction(saved, { kind: 'delete', id: 'challenge' });
    expect(deleted.wallets.map(w => w.balance)).toEqual([100]);
    expect(deleted.transactions).toHaveLength(0);
    expect(deleted.savingChallenges).toHaveLength(0);
    const reversed = applyChallengeAction(saved, { kind: 'undo', id: 'challenge', contributionId: 'op',
      operationId: 'reverse', at });
    expect(availableChallengeBalance(reversed.wallets, reversed.savingChallenges!)).toBe(100);
    const deletedAfterUndo = applyChallengeAction(reversed, { kind: 'delete', id: 'challenge' });
    expect(deletedAfterUndo.savingChallenges).toHaveLength(0);
    expect(deletedAfterUndo.transactions).toHaveLength(0);
    expect(deletedAfterUndo.wallets).toHaveLength(1);
  });
  it('keeps unrelated wallet transactions intact when deletion is blocked', () => {
    const data = initial();
    data.transactions.push({ id: 'other', type: 'expense', amount: 1, walletId: 'savings',
      description: 'Other', occurredAt: at });
    expect(() => applyChallengeAction(data, { kind: 'delete', id: 'challenge' })).toThrow('unrelated');
    expect(data.transactions).toHaveLength(1);
  });
  it('distributes exact minor units with varied amounts', () => {
    const boxes = distributeCents(100100, 20);
    expect(boxes.reduce((a, b) => a + b, 0)).toBe(100100);
    expect(new Set(boxes).size).toBeGreaterThan(1);
    expect(() => distributeCents(1, 20)).toThrow();
  });
  it('transfers once, excludes transfers from expenses, and reverses once', () => {
    const save = { kind: 'save' as const, id: 'challenge', boxId: 'one', walletId: 'source', cents: 4000, operationId: 'op', at };
    const saved = applyChallengeAction(initial(), save);
    expect(saved.wallets.map(w => w.balance)).toEqual([60, 40]);
    expect(savedCents(saved.savingChallenges![0])).toBe(4000);
    expect(applyChallengeAction(saved, save)).toBe(saved);
    expect(computeMonthlySummary(saved.transactions, '2026-01').expenses).toBe(0);
    const undo = { kind: 'undo' as const, id: 'challenge', contributionId: 'op', operationId: 'reverse', at };
    const reversed = applyChallengeAction(saved, undo);
    expect(reversed.wallets.map(w => w.balance)).toEqual([100, 0]);
    expect(reversed.transactions).toHaveLength(2);
    expect(applyChallengeAction(reversed, undo)).toBe(reversed);
  });
  it('rejects insufficient funds and duplicate boxes without changing the input', () => {
    const d = initial();
    const save = { kind: 'save' as const, id: 'challenge', boxId: 'one', walletId: 'source', cents: 4000, operationId: 'op', at };
    d.wallets[0].balance = 10;
    expect(() => applyChallengeAction(d, save)).toThrow('Insufficient');
    expect(d.wallets[0].balance).toBe(10);
    d.wallets[0].balance = 100;
    const saved = applyChallengeAction(d, save);
    expect(() => applyChallengeAction(saved, { ...save, operationId: 'other' })).toThrow('unavailable');
    expect(() => applyChallengeAction(saved, { kind: 'edit', id: 'challenge', version: 2,
      name: 'Trip', targetCents: 10000, startDate: '2026-01-01', description: '',
      boxes: [{ id: 'one', cents: 5000, contributionId: 'op' }, { id: 'two', cents: 5000 }] })).toThrow('Completed');
  });
  it('keeps simultaneous challenges independent and records milestones once', () => {
    const d = applyChallengeAction(initial(), { kind: 'create', challenge: { ...challenge(), id: 'second', walletId: 'savings2' } });
    const saved = applyChallengeAction(d, { kind: 'save', id: 'second', boxId: 'two', walletId: 'source', cents: 6000, operationId: 'op2', at });
    expect(savedCents(saved.savingChallenges![0])).toBe(0);
    expect(savedCents(saved.savingChallenges![1])).toBe(6000);
    expect(saved.savingChallenges![1].milestones).toEqual([25, 50]);
  });
});

describe('deterministic challenge amount splitting', () => {
  const checkSplit = (target: number, count: number) => {
    const boxes = distributeCents(target, count);
    expect(boxes).toHaveLength(count);
    expect(boxes.every(n => Number.isSafeInteger(n) && n > 0)).toBe(true);
    expect(boxes.reduce((sum, n) => sum + BigInt(n), 0n)).toBe(BigInt(target));
    expect(distributeCents(target, count)).toEqual(boxes);
    return boxes;
  };

  it('splits uneven totals into distinct, balanced whole-rupee amounts', () => {
    const boxes = checkSplit(100000, 20);
    expect(new Set(boxes).size).toBe(20);
    expect(boxes.every(n => n % 100 === 0)).toBe(true);
    expect(Math.max(...boxes) - Math.min(...boxes)).toBeLessThanOrEqual(5000);
    expect(checkSplit(2500000, 20).every(n => n % 5000 === 0)).toBe(true);
  });

  it('keeps every box in whole units and rejects fractional targets', () => {
    const boxes = checkSplit(100100, 20);
    expect(boxes.every(n => n % 100 === 0)).toBe(true);
    expect(new Set(boxes).size).toBe(20);
    checkSplit(12300, 7);
    expect(checkSplit(1700, 1)).toEqual([1700]);
    expect(() => distributeCents(100003, 20)).toThrow('whole-unit');
    expect(() => distributeCents(17, 1)).toThrow('whole-unit');
  });

  it('handles small totals and unavoidable duplicates', () => {
    expect(checkSplit(400, 4)).toEqual([100, 100, 100, 100]);
    expect(new Set(checkSplit(500, 4)).size).toBe(2);
    expect(new Set(checkSplit(600, 4)).size).toBeGreaterThan(1);
    expect(new Set(checkSplit(1000, 4)).size).toBe(4);
    checkSplit(10000, 20);
    expect(() => distributeCents(300, 4)).toThrow();
  });

  it('uses exact integer arithmetic for large safe totals', () => {
    const target = Number(BigInt(Number.MAX_SAFE_INTEGER) / 100n * 100n);
    const boxes = checkSplit(target, 200);
    expect(new Set(boxes).size).toBe(200);
    expect(boxes.every(n => n % 100 === 0)).toBe(true);
    expect(BigInt(Math.max(...boxes)) - BigInt(Math.min(...boxes))).toBeLessThan(BigInt(target) / 200n);
    expect(() => distributeCents(Number.MAX_SAFE_INTEGER + 1, 2)).toThrow();
    expect(() => distributeCents(10.5, 2)).toThrow();
    expect(() => distributeCents(10, 0)).toThrow();
    expect(() => distributeCents(1000, 201)).toThrow();
  });

  it('produces unique amounts whenever the total permits distinct positive integers', () => {
    for (let count = 2; count <= 30; count++) {
      const minimum = count * (count + 1) / 2;
      for (const target of [minimum, minimum + 1, minimum + 37, minimum * 10]) {
        expect(new Set(checkSplit(target * 100, count)).size).toBe(count);
      }
    }
  });
});
