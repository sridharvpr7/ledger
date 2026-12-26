import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../App';
import { exportLedgerJSON, exportTransactionsCSV, parseLedgerBackupJSON } from '../lib/backup';
import { createDemoDataset } from '../data/defaultData';

describe('LEDGER critical functionality tests', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('supports signup, sign out, and login in local workspace', async () => {
    render(<App skipSplash />);

    // Sign up
    fireEvent.click(screen.getByRole('button', { name: /^sign up$/i }));
    fireEvent.change(screen.getByPlaceholderText('Your name'), { target: { value: 'Asha' } });
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'asha@example.com' } });
    fireEvent.change(screen.getByPlaceholderText('At least 6 characters'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() => {
      expect(screen.getByText('Total balance')).toBeInTheDocument();
    });

    // Sign out from Settings
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: /sign out/i }, { timeout: 10000 }));

    expect(screen.getByText('Welcome Back')).toBeInTheDocument();

    // Log in
    fireEvent.click(screen.getByRole('button', { name: /^login$/i }));
    fireEvent.change(screen.getByPlaceholderText('you@example.com'), { target: { value: 'asha@example.com' } });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: /^sign in$/i }));

    await waitFor(() => {
      expect(screen.getByText('Total balance')).toBeInTheDocument();
    });
  });

  it('handles wallet transfers, transaction editing, and transaction deletion with balance updates', () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));

    // Add income of 10,000 -> 2,04,950 + 10,000 = 2,14,950
    fireEvent.click(screen.getByRole('button', { name: /add income/i }));
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '10000' } });
    fireEvent.change(screen.getByPlaceholderText('Description'), { target: { value: 'Freelance Bonus' } });
    fireEvent.click(screen.getByRole('button', { name: /save transaction/i }));
    expect(screen.getByText('₹2,14,950')).toBeInTheDocument();

    // Navigate to Transactions, edit Freelance Bonus from 10,000 to 15,000 -> 2,19,950
    fireEvent.click(screen.getAllByRole('button', { name: 'Transactions' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Freelance Bonus' }));
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '15000' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    // Delete Freelance Bonus -> back to 2,04,950
    fireEvent.click(screen.getByRole('button', { name: 'Delete Freelance Bonus' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Overview' })[0]);
    expect(screen.getByText('₹2,04,950')).toBeInTheDocument();

    // Transfer between wallets preserves total balance
    fireEvent.click(screen.getAllByRole('button', { name: 'Wallets' })[0]);
    fireEvent.click(screen.getByRole('button', { name: /transfer between wallets/i }));
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: /complete transfer/i }));
    expect(screen.getByText('₹2,04,950')).toBeInTheDocument();
  });

  it('supports bills payment, loan repayment, and amount masking', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));

    // Mask amounts toggle on Overview
    fireEvent.click(screen.getByRole('button', { name: /hide amounts/i }));
    expect(screen.getAllByText('₹•••••').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /show amounts/i }));
    expect(screen.getByText('₹2,04,950')).toBeInTheDocument();

    // Mark a bill paid
    fireEvent.click(screen.getAllByRole('button', { name: 'Bills & reminders' })[0]);
    const payButtons = await screen.findAllByRole('button', { name: /mark .* as paid/i }, { timeout: 10000 });
    expect(payButtons.length).toBeGreaterThan(0);
    fireEvent.click(payButtons[0]);

    // Record loan repayment
    fireEvent.click(screen.getAllByRole('button', { name: 'Loans & debts' })[0]);
    const repayButtons = await screen.findAllByRole('button', { name: /record repayment/i }, { timeout: 10000 });
    fireEvent.click(repayButtons[0]);
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '5000' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm repayment/i }));
    expect(screen.getByText('Repayment recorded')).toBeInTheDocument();
  });

  it('exports JSON/CSV and validates backup restoration', () => {
    const dataset = createDemoDataset();
    dataset.profile.pinHash = 'pbkdf2-sha256$210000$salt$digest';
    dataset.profile.pinEnabled = true;
    const json = exportLedgerJSON(dataset);
    const restored = parseLedgerBackupJSON(json);
    expect(restored.profile.fullName).toBe(dataset.profile.fullName);
    expect(restored.profile.pinHash).toBeUndefined();
    expect(restored.profile.pinEnabled).toBe(false);
    expect(restored.transactions.length).toBe(dataset.transactions.length);

    // Partial backup without optional arrays still normalizes cleanly
    const minimal = JSON.stringify({
      profile: dataset.profile,
      wallets: dataset.wallets,
      categories: dataset.categories,
      transactions: dataset.transactions,
    });
    const normalized = parseLedgerBackupJSON(minimal);
    expect(normalized.budgets).toEqual([]);
    expect(normalized.bills).toEqual([]);

    // Malformed backup throws
    expect(() => parseLedgerBackupJSON('{"invalid":true}')).toThrow();

    // CSV export contains header and rows
    const csv = exportTransactionsCSV(dataset);
    expect(csv.startsWith('Date,Type,Description,Category,Wallet,To Wallet,Amount,Memo')).toBe(true);
    expect(csv.split('\n').length).toBe(dataset.transactions.length + 1);
  });
});
