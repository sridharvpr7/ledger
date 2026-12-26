import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '../App';
import {
  computeCreditCardSummary,
  computeDeleteTransactionDeltas,
  computeTransactionWalletDeltas,
  computeWalletShortfalls,
  evaluateNegativeBalanceImpact,
} from '../lib/balancePolicy';
import {
  computeCreditCardDebt,
  computeMonthlySummary,
  computeNetWorth,
  computeTotalBalance,
} from '../lib/finance';
import { loadOfflineQueue } from '../lib/syncEngine';
import webhookSrc from '../../supabase/functions/telegram-webhook/index.ts?raw';
import receiptConfirmSrc from '../../supabase/functions/telegram-receipt-confirm/index.ts?raw';
import migration0018Src from '../../supabase/migrations/0018_negative_balance_protection_and_rpc_hardening.sql?raw';
import type { Transaction, Wallet } from '../types/ledger';

describe('Negative Balance Policy & Credit Card Billing Model', () => {
  const bankWallet: Wallet = {
    id: 'wal-bank',
    name: 'HDFC Bank',
    type: 'bank',
    currency: 'INR',
    balance: 1000,
    color: '#A791FF',
    icon: 'landmark',
    sortOrder: 1,
  };
  const negativeCash: Wallet = {
    id: 'wal-cash',
    name: 'Cash',
    type: 'cash',
    currency: 'INR',
    balance: -200,
    color: '#44D9AA',
    icon: 'banknote',
    sortOrder: 2,
  };
  const creditCard: Wallet = {
    id: 'wal-cc',
    name: 'HDFC Regalia',
    type: 'credit_card',
    currency: 'INR',
    balance: 80000,
    creditLimit: 100000,
    statementDay: 15,
    dueDay: 5,
    color: '#F4A261',
    icon: 'credit-card',
    sortOrder: 3,
  };

  it('requires confirmation when creating a negative balance or making one more negative, excluding credit cards', () => {
    const createNeg = evaluateNegativeBalanceImpact([bankWallet], [
      { walletId: 'wal-bank', delta: -1200 },
    ]);
    expect(createNeg.requiresConfirmation).toBe(true);
    expect(createNeg.affectedWallets[0].shortfall).toBe(200);

    const worsenNeg = evaluateNegativeBalanceImpact([negativeCash], [
      { walletId: 'wal-cash', delta: -150 },
    ]);
    expect(worsenNeg.requiresConfirmation).toBe(true);
    expect(worsenNeg.affectedWallets[0].currentBalance).toBe(-200);
    expect(worsenNeg.affectedWallets[0].nextBalance).toBe(-350);

    const improveNeg = evaluateNegativeBalanceImpact([negativeCash], [
      { walletId: 'wal-cash', delta: 100 },
    ]);
    expect(improveNeg.requiresConfirmation).toBe(false);

    const delIncomeImpact = evaluateNegativeBalanceImpact(
      [bankWallet],
      computeDeleteTransactionDeltas({
        type: 'income',
        amount: 1500,
        walletId: 'wal-bank',
      }),
    );
    expect(delIncomeImpact.requiresConfirmation).toBe(true);

    const editImpact = evaluateNegativeBalanceImpact(
      [bankWallet],
      computeTransactionWalletDeltas(
        { type: 'expense', amount: 1500, walletId: 'wal-bank' },
        { type: 'expense', amount: 200, walletId: 'wal-bank' },
      ),
    );
    expect(editImpact.requiresConfirmation).toBe(true);

    const ccSpend = evaluateNegativeBalanceImpact([creditCard], [
      { walletId: 'wal-cc', delta: -90000 },
    ]);
    expect(ccSpend.requiresConfirmation).toBe(false);
    expect(
      computeWalletShortfalls([bankWallet, negativeCash, { ...creditCard, balance: -5000 }]).map(
        (s) => s.wallet.id,
      ),
    ).toEqual(['wal-cash']);
  });

  it('computes credit card limit, monthly statement dues, due dates, and repayment restoration without double expense', () => {
    const txs: Transaction[] = [
      {
        id: 'tx-stmt-1',
        type: 'expense',
        amount: 15000,
        description: 'Flight booking',
        walletId: 'wal-cc',
        occurredAt: '2026-12-02T10:00:00',
      },
      {
        id: 'tx-stmt-2',
        type: 'expense',
        amount: 5000,
        description: 'Dining',
        walletId: 'wal-cc',
        occurredAt: '2026-12-10T19:00:00',
      },
      {
        id: 'tx-repay-1',
        type: 'transfer',
        amount: 8000,
        description: 'Credit card payment · HDFC Regalia',
        walletId: 'wal-bank',
        toWalletId: 'wal-cc',
        occurredAt: '2026-12-18T09:00:00',
      },
      {
        id: 'tx-next-cycle',
        type: 'expense',
        amount: 3000,
        description: 'Groceries',
        walletId: 'wal-cc',
        occurredAt: '2026-12-20T12:00:00',
      },
    ];

    const card: Wallet = {
      ...creditCard,
      balance: 85000,
    };

    const summary = computeCreditCardSummary(card, txs, new Date(2026, 11, 26, 12, 0, 0));

    expect(summary.creditLimit).toBe(100000);
    expect(summary.availableCredit).toBe(85000);
    expect(summary.usedCredit).toBe(15000);
    expect(summary.statementPeriodStart).toBe('2026-11-16');
    expect(summary.statementPeriodEnd).toBe('2026-12-15');
    expect(summary.nextDueDate).toBe('2027-01-05');
    expect(summary.statementCharges).toBe(20000);
    expect(summary.statementPayments).toBe(8000);
    expect(summary.statementOutstanding).toBe(12000);
    expect(summary.currentCycleSpend).toBe(3000);
    expect(computeMonthlySummary(txs, '2026-12').expenses).toBe(23000);
  });

  it('handles payments BEFORE statement close without leaving phantom statement dues', () => {
    // Audit defect 1: Charge 10,000 on Dec 5, pay 10,000 on Dec 10 (before Dec 15 close), spend 4,000 on Dec 20
    const txs: Transaction[] = [
      {
        id: 'tx-1',
        type: 'expense',
        amount: 10000,
        description: 'Shopping',
        walletId: 'wal-cc',
        occurredAt: '2026-12-05T14:00:00',
      },
      {
        id: 'tx-2',
        type: 'transfer',
        amount: 10000,
        description: 'Early repayment',
        walletId: 'wal-bank',
        toWalletId: 'wal-cc',
        occurredAt: '2026-12-10T10:00:00',
      },
      {
        id: 'tx-3',
        type: 'expense',
        amount: 4000,
        description: 'Fuel',
        walletId: 'wal-cc',
        occurredAt: '2026-12-20T18:00:00',
      },
    ];
    const card: Wallet = { ...creditCard, balance: 96000 };
    const summary = computeCreditCardSummary(card, txs, new Date(2026, 11, 26, 12, 0, 0));

    expect(summary.usedCredit).toBe(4000);
    expect(summary.currentCycleSpend).toBe(4000);
    expect(summary.statementOutstanding).toBe(0);
    expect(summary.statementPayments).toBe(10000);
  });

  it('preserves previous-cycle unpaid debt even when the latest closed cycle has zero new charges', () => {
    // Audit defect 2: 10,000 unpaid from Nov 5, zero charges in Nov 16..Dec 15
    const txs: Transaction[] = [
      {
        id: 'tx-old',
        type: 'expense',
        amount: 10000,
        description: 'Prior cycle purchase',
        walletId: 'wal-cc',
        occurredAt: '2026-11-05T11:00:00',
      },
    ];
    const card: Wallet = { ...creditCard, balance: 90000 };
    const summary = computeCreditCardSummary(card, txs, new Date(2026, 11, 26, 12, 0, 0));

    expect(summary.usedCredit).toBe(10000);
    expect(summary.statementCharges).toBe(0);
    expect(summary.currentCycleSpend).toBe(0);
    expect(summary.statementOutstanding).toBe(10000);
  });

  it('handles statement-day boundaries, Dec-to-Jan rollovers, leap years, and local timestamps', () => {
    const leapCard: Wallet = { ...creditCard, statementDay: 28, dueDay: 10, balance: 95000 };
    // On 2024-03-05 (leap year), most recent closed statement ended 2024-02-28, started 2024-01-29, due 2024-03-10
    const leapSummary = computeCreditCardSummary(
      leapCard,
      [
        {
          id: 'tx-leap-in',
          type: 'expense',
          amount: 2000,
          description: 'Leap Day Expense',
          walletId: 'wal-cc',
          occurredAt: '2024-02-28T23:55:00',
        },
        {
          id: 'tx-leap-after',
          type: 'expense',
          amount: 3000,
          description: 'Feb 29 Expense',
          walletId: 'wal-cc',
          occurredAt: '2024-02-29T00:05:00',
        },
      ],
      new Date(2024, 2, 5, 0, 30, 0),
    );
    expect(leapSummary.statementPeriodStart).toBe('2024-01-29');
    expect(leapSummary.statementPeriodEnd).toBe('2024-02-28');
    expect(leapSummary.nextDueDate).toBe('2024-03-10');
    expect(leapSummary.statementCharges).toBe(2000);
    expect(leapSummary.currentCycleSpend).toBe(3000);
    expect(leapSummary.statementOutstanding).toBe(2000);

    // Jan 3 before Jan 15 statement close -> closed statement is Dec 15 of prior year
    const decJanSummary = computeCreditCardSummary(
      { ...creditCard, statementDay: 15, dueDay: 5, balance: 98000 },
      [],
      new Date(2027, 0, 3, 12, 0, 0),
    );
    expect(decJanSummary.statementPeriodStart).toBe('2026-11-16');
    expect(decJanSummary.statementPeriodEnd).toBe('2026-12-15');
    expect(decJanSummary.nextDueDate).toBe('2027-01-05');
  });

  it('excludes credit-card available credit from Total Balance and subtracts credit-card debt from Net Worth', () => {
    const wallets: Wallet[] = [
      bankWallet, // 1,000
      { ...creditCard, balance: 85000, creditLimit: 100000 }, // 15,000 debt, 85,000 avail
    ];
    expect(computeTotalBalance(wallets)).toBe(1000);
    expect(computeCreditCardDebt(wallets)).toBe(15000);

    const nw = computeNetWorth(wallets, [], [], []);
    expect(nw.walletTotal).toBe(1000);
    expect(nw.totalAssets).toBe(1000);
    expect(nw.totalLiabilities).toBe(15000);
    expect(nw.netWorth).toBe(-14000);
  });
});

describe('End-to-End Negative Balance Confirmation, Home Shortfall Alert & Credit Card Repayment', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('requires confirmation before negative balance, cancels cleanly without offline queue mutation, permits on Continue, and clears Home alert when funded', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));

    fireEvent.click(screen.getByRole('button', { name: /add expense/i }));
    const txDialog = screen.getByRole('dialog', { name: 'Add transaction' });
    fireEvent.change(within(txDialog).getByPlaceholderText('0'), { target: { value: '19000' } });
    fireEvent.change(within(txDialog).getByPlaceholderText('Description'), {
      target: { value: 'Overdraft Test' },
    });
    const walletSelect = within(txDialog).getByRole('combobox');
    fireEvent.change(walletSelect, { target: { value: 'wal-cash' } });
    fireEvent.click(within(txDialog).getByRole('button', { name: /save transaction/i }));

    const confirmDialog = screen.getByRole('dialog', { name: 'Negative balance confirmation' });
    expect(within(confirmDialog).getByText('Cash')).toBeInTheDocument();
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'Negative balance confirmation' })).not.toBeInTheDocument();
    expect(screen.queryByText('Overdraft Test')).not.toBeInTheDocument();
    expect(screen.getByText('₹2,04,950')).toBeInTheDocument();
    expect(loadOfflineQueue('demo-user')).toEqual([]);

    fireEvent.click(within(txDialog).getByRole('button', { name: /save transaction/i }));
    const confirmDialog2 = screen.getByRole('dialog', { name: 'Negative balance confirmation' });
    fireEvent.click(within(confirmDialog2).getByRole('button', { name: 'Continue' }));

    const alertRegion = await screen.findByRole('alert', { name: 'Negative balance alerts' });
    expect(within(alertRegion).getByText('Cash')).toBeInTheDocument();
    expect(within(alertRegion).getByText(/Shortfall ₹550/)).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /add income/i })[0]);
    const incDialog1 = screen.getByRole('dialog', { name: 'Add transaction' });
    fireEvent.change(within(incDialog1).getByPlaceholderText('0'), { target: { value: '300' } });
    fireEvent.change(within(incDialog1).getByPlaceholderText('Description'), {
      target: { value: 'Partial Recovery' },
    });
    fireEvent.change(within(incDialog1).getByRole('combobox'), { target: { value: 'wal-cash' } });
    fireEvent.click(within(incDialog1).getByRole('button', { name: /save transaction/i }));

    expect(
      within(screen.getByRole('alert', { name: 'Negative balance alerts' })).getByText(/Shortfall ₹250/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /add income/i })[0]);
    const incDialog2 = screen.getByRole('dialog', { name: 'Add transaction' });
    fireEvent.change(within(incDialog2).getByPlaceholderText('0'), { target: { value: '250' } });
    fireEvent.change(within(incDialog2).getByPlaceholderText('Description'), {
      target: { value: 'Full Recovery' },
    });
    fireEvent.change(within(incDialog2).getByRole('combobox'), { target: { value: 'wal-cash' } });
    fireEvent.click(within(incDialog2).getByRole('button', { name: /save transaction/i }));

    await waitFor(() => {
      expect(screen.queryByRole('alert', { name: 'Negative balance alerts' })).not.toBeInTheDocument();
    });
  }, 30000);

  it('supports configuring a credit card limit and paying the card without counting repayment as a second expense', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));

    fireEvent.click(screen.getAllByRole('button', { name: 'Wallets' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Credit Card' }));

    const editDialog = screen.getByRole('dialog', { name: 'Edit wallet' });
    fireEvent.change(within(editDialog).getByLabelText(/Credit limit/i), {
      target: { value: '100000' },
    });
    fireEvent.click(within(editDialog).getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit wallet' })).not.toBeInTheDocument();
    });

    // Pay ₹10,000 toward Credit Card from HDFC Bank -> available credit rises from ₹43,600 to ₹53,600
    // and cash+bank Total Balance drops from ₹2,04,950 to ₹1,94,950
    fireEvent.click(screen.getByRole('button', { name: /pay card/i }));
    const payDialog = screen.getByRole('dialog', { name: /Pay Credit Card/i });
    fireEvent.change(within(payDialog).getByPlaceholderText('0'), { target: { value: '10000' } });
    fireEvent.click(within(payDialog).getByRole('button', { name: /confirm card payment/i }));

    expect(screen.getByText('₹53,600')).toBeInTheDocument();
    expect(screen.getByText('₹1,94,950')).toBeInTheDocument();
  }, 30000);

  it('enforces server-side negative-balance protection, RPC security hardening, and Telegram receipt/action overdraft checks', () => {
    // Migration 0018 checks
    expect(migration0018Src).toContain("v_wallet_row.type <> 'credit_card'");
    expect(migration0018Src).toContain('Negative balance confirmation required');
    expect(migration0018Src).toContain('set search_path = pg_catalog, public');
    expect(migration0018Src).toContain('revoke all on function public.apply_ledger_transaction');
    expect(migration0018Src).toContain('revoke all on function public.apply_goal_contribution');
    expect(migration0018Src).toContain('grant execute on function public.apply_ledger_transaction(jsonb, boolean, jsonb) to authenticated, service_role');

    // Telegram webhook & receipt-confirm checks
    expect(webhookSrc).toContain('getTelegramNegativeBalanceWarning');
    expect(webhookSrc).toContain('rcpt_overdraft');
    expect(webhookSrc).toContain('p_allow_negative: isOverdraftConfirm');
    expect(webhookSrc).toContain("errMsg.includes('negative balance')");
    expect(webhookSrc).toContain('if (!confirmEnabled && !negWarning)');
    expect(receiptConfirmSrc).toContain('p_allow_negative: Boolean(body.overrides?.allowNegative)');
    expect(receiptConfirmSrc).toContain('NEGATIVE_BALANCE_CONFIRMATION_REQUIRED');
  });
});
