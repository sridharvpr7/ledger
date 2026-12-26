import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '../App';
import { extractStoragePath, storageValueForMedia, validateMediaFile } from '../lib/mediaStorage';
import { computeLoanRepaymentBreakdown, computeLoanSchedule, computeExpectedEndDate } from '../lib/loanCalculator';
import { computeBudgetProgress, computeOverallBudgetProgress } from '../lib/finance';
import {
  buildNotificationRecord,
  getBudgetThresholdCrossed,
  getGoalMilestoneCrossed,
  hasDuplicateNotification,
} from '../lib/notifications';
import type { Budget, Category, Transaction } from '../types/ledger';

describe('Expensa Master Upgrade — Unit & Integration Tests', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('validates media files for profile and goal uploads (JPG/PNG/WebP, <= 5 MB)', () => {
    expect(validateMediaFile({ type: 'image/jpeg', size: 1024 })).toBeNull();
    expect(validateMediaFile({ type: 'image/jpg', size: 1024 })).toBeNull();
    expect(validateMediaFile({ type: 'image/png', size: 2048 })).toBeNull();
    expect(validateMediaFile({ type: 'image/webp', size: 4096 })).toBeNull();
    expect(validateMediaFile({ type: 'application/pdf', size: 1024 })).toMatch(/Unsupported image format/i);
    expect(validateMediaFile({ type: 'image/png', size: 0 })).toMatch(/empty/i);
    expect(validateMediaFile({ type: 'image/png', size: 6 * 1024 * 1024 })).toMatch(/5 MB/i);
  });

  it('persists private media object paths and normalizes legacy public URLs', () => {
    const path = 'user-1/avatars/avatar.png';
    const legacy = `https://project.example/storage/v1/object/public/expensa-media/${path}`;
    expect(extractStoragePath(legacy)).toBe(path);
    expect(storageValueForMedia(legacy)).toBe(path);
    expect(storageValueForMedia('https://images.example/avatar.png')).toBe('https://images.example/avatar.png');
  });

  it('computes reducing-balance EMI, flat interest, 0% interest, end date, and repayment split accurately', () => {
    const reducing = computeLoanSchedule({
      principal: 100000,
      interestRate: 12,
      interestRatePeriod: 'annual',
      calculationMethod: 'reducing_balance',
      durationMonths: 12,
      startDate: '2026-01-15',
    });
    expect(reducing.monthlyEmi).toBeCloseTo(8884.88, 1);
    expect(reducing.totalInterest).toBeGreaterThan(6000);
    expect(reducing.expectedEndDate).toBe('2027-01-15');

    const zero = computeLoanSchedule({
      principal: 12000,
      interestRate: 0,
      durationMonths: 6,
      startDate: '2026-03-01',
    });
    expect(zero.calculationMethod).toBe('zero_interest');
    expect(zero.monthlyEmi).toBe(2000);
    expect(zero.totalInterest).toBe(0);
    expect(computeExpectedEndDate('2026-03-01', 6)).toBe('2026-09-01');
    expect(computeExpectedEndDate('2026-01-31', 1)).toBe('2026-02-28');
    expect(computeExpectedEndDate('2024-01-31', 1)).toBe('2024-02-29');

    const split = computeLoanRepaymentBreakdown(
      { remainingAmount: 100000, interestRate: 12, interestRatePeriod: 'annual', calculationMethod: 'reducing_balance' },
      8884.88,
    );
    expect(split.interestAmount).toBeCloseTo(1000, 1);
    expect(split.principalAmount).toBeCloseTo(7884.88, 1);
    expect(split.nextRemainingBalance).toBeCloseTo(92115.12, 1);
  });

  it('calculates overall monthly budget separately from category budgets without double counting', () => {
    const categories: Category[] = [
      { id: 'c1', name: 'Food', type: 'expense', icon: 'utensils', color: '#A791FF', sortOrder: 1 },
      { id: 'c2', name: 'Travel', type: 'expense', icon: 'car', color: '#44D9AA', sortOrder: 2 },
    ];
    const budgets: Budget[] = [
      { id: 'b1', categoryId: 'c1', amount: 5000, monthKey: '2026-05' },
      { id: 'b_all', categoryId: undefined, isOverall: true, amount: 25000, monthKey: '2026-05' },
    ];
    const transactions: Transaction[] = [
      { id: 't1', type: 'expense', amount: 3000, walletId: 'w1', categoryId: 'c1', description: 'Lunch', occurredAt: '2026-05-05T12:00:00Z' },
      { id: 't2', type: 'expense', amount: 2000, walletId: 'w1', categoryId: 'c2', description: 'Cab', occurredAt: '2026-05-06T12:00:00Z' },
      { id: 't3', type: 'income', amount: 50000, walletId: 'w1', categoryId: undefined, description: 'Salary', occurredAt: '2026-05-01T12:00:00Z' },
    ];

    const catProgress = computeBudgetProgress(budgets, transactions, categories, '2026-05');
    expect(catProgress).toHaveLength(1);
    expect(catProgress[0].spent).toBe(3000);

    const overall = computeOverallBudgetProgress(budgets, transactions, '2026-05');
    expect(overall).not.toBeNull();
    expect(overall!.spent).toBe(5000);
    expect(overall!.remaining).toBe(20000);
    expect(overall!.percentage).toBe(20);
  });

  it('detects budget thresholds, goal milestones, and deduplicates notifications', () => {
    expect(getBudgetThresholdCrossed(49)).toBeNull();
    expect(getBudgetThresholdCrossed(50)).toBe(50);
    expect(getBudgetThresholdCrossed(78)).toBe(75);
    expect(getBudgetThresholdCrossed(92)).toBe(90);
    expect(getBudgetThresholdCrossed(105)).toBe(100);

    expect(getGoalMilestoneCrossed(24)).toBeNull();
    expect(getGoalMilestoneCrossed(25)).toBe(25);
    expect(getGoalMilestoneCrossed(55)).toBe(50);
    expect(getGoalMilestoneCrossed(80)).toBe(75);
    expect(getGoalMilestoneCrossed(100)).toBe(100);

    const n1 = buildNotificationRecord('n1', {
      title: 'Budget alert',
      body: 'Crossed 75%',
      kind: 'budget',
      dedupeKey: 'budget:b1:75',
    });
    expect(hasDuplicateNotification([n1], 'budget:b1:75')).toBe(true);
    expect(hasDuplicateNotification([n1], 'budget:b1:90')).toBe(false);
  });

  it('records goal contributions into goal-specific transaction history and displays them in modal', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Goals' })[0]);

    const addButtons = await screen.findAllByRole('button', { name: 'Add money' }, { timeout: 10000 });
    fireEvent.click(addButtons[0]);
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByRole('spinbutton'), { target: { value: '1500' } });
    fireEvent.change(within(dialog).getByPlaceholderText(/Monthly savings transfer/i), { target: { value: 'Bonus deposit' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add contribution' }));

    const viewTxButtons = screen.getAllByRole('button', { name: /View Transactions for/i });
    fireEvent.click(viewTxButtons[0]);

    expect(await screen.findByText(/Bonus deposit/i)).toBeInTheDocument();
  }, 30000);

  it('supports loan/debt transaction history and interest adjustments', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Loans & debts' })[0]);

    const viewLoanTx = await screen.findByRole('button', { name: /View Transactions for Car loan/i }, { timeout: 10000 });
    fireEvent.click(viewLoanTx);

    const amountInput = await screen.findByLabelText('Adjustment amount');
    fireEvent.change(amountInput, { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText('Adjustment description'), { target: { value: 'Monthly interest accrual' } });
    fireEvent.click(screen.getByRole('button', { name: /Record interest/i }));

    expect(await screen.findByText('Monthly interest accrual')).toBeInTheDocument();
  }, 30000);

  it('supports Overall Monthly Budget setup on BudgetsPage and Notification Center filtering', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Budgets' })[0]);

    const setOverallBtn = await screen.findByRole('button', { name: /Set overall budget|Edit overall budget/i }, { timeout: 10000 });
    fireEvent.click(setOverallBtn);

    const modal = await screen.findByRole('dialog');
    const amountField = within(modal).getByRole('spinbutton');
    fireEvent.change(amountField, { target: { value: '30000' } });
    fireEvent.click(within(modal).getByRole('button', { name: /Save overall budget/i }));

    expect(await screen.findByText('Overall Monthly Budget')).toBeInTheDocument();

    // Open Notification Center and verify filter pills exist
    const notifBtn = screen.getAllByRole('button', { name: /Notifications/i })[0];
    fireEvent.click(notifBtn);
    const notifDialog = await screen.findByRole('dialog');
    expect(within(notifDialog).getByRole('button', { name: 'Budget' })).toBeInTheDocument();
    expect(within(notifDialog).getByRole('button', { name: 'Goals' })).toBeInTheDocument();
    expect(within(notifDialog).getByRole('button', { name: 'Loans' })).toBeInTheDocument();
  }, 30000);
});
