import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../App';
import { EditWalletModal } from '../components/modals/EditWalletModal';
import {
  buildWalletUpdatePayload,
  validateWalletInput,
  walletHasTransactions,
} from '../lib/walletValidation';
import {
  buildWalletKeyboard,
  decodeUuid,
  parseTelegramTransactionCommand,
} from '../../supabase/functions/_shared/telegramFlow';
import { mergeCloudWithPendingOffline } from '../lib/syncEngine';
import { createBlankUserData } from '../data/defaultData';
import webhookSrc from '../../supabase/functions/telegram-webhook/index.ts?raw';
import ledgerCtxSrc from '../store/LedgerContext.tsx?raw';
import type { Wallet } from '../types/ledger';

describe('Wallet Validation & Safety Helpers', () => {
  const existingWallets: Wallet[] = [
    {
      id: 'w-hdfc',
      name: 'HDFC Bank',
      type: 'bank',
      currency: 'INR',
      balance: 85000,
      color: '#A791FF',
      icon: 'landmark',
      sortOrder: 1,
    },
    {
      id: 'w-cash',
      name: 'Cash Wallet',
      type: 'cash',
      currency: 'INR',
      balance: 4500,
      color: '#44D9AA',
      icon: 'banknote',
      sortOrder: 2,
    },
  ];

  it('trims extra whitespace and rejects empty or duplicate wallet names', () => {
    expect(
      validateWalletInput({
        walletId: 'w-hdfc',
        name: '   ',
        type: 'bank',
        icon: 'landmark',
        color: '#A791FF',
        existingWallets,
      }),
    ).toEqual({ ok: false, error: 'Enter a wallet name.' });

    expect(
      validateWalletInput({
        walletId: 'w-hdfc',
        name: '  cash   wallet  ',
        type: 'bank',
        icon: 'landmark',
        color: '#A791FF',
        existingWallets,
      }),
    ).toEqual({ ok: false, error: 'A wallet with this name already exists.' });

    // Keeping the same wallet name with casing/space tweaks is valid
    expect(
      validateWalletInput({
        walletId: 'w-hdfc',
        name: '  HDFC   Savings  ',
        type: 'savings',
        icon: 'shield',
        color: '#5B9BFF',
        existingWallets,
      }),
    ).toEqual({
      ok: true,
      normalizedName: 'HDFC Savings',
      type: 'savings',
      icon: 'shield',
      color: '#5B9BFF',
    });
  });

  it('omits balance from update payload when transactions exist and preserves it when none exist', () => {
    expect(
      walletHasTransactions('w-hdfc', [
        { walletId: 'w-hdfc' },
      ]),
    ).toBe(true);
    expect(
      walletHasTransactions('w-cash', [
        { walletId: 'w-hdfc', toWalletId: 'w-cash' },
      ]),
    ).toBe(true);
    expect(walletHasTransactions('w-other', [{ walletId: 'w-hdfc' }])).toBe(false);

    expect(
      buildWalletUpdatePayload(
        {
          name: '  HDFC Primary ',
          type: 'bank',
          color: '#5B9BFF',
          icon: 'landmark',
          balance: 999999,
        },
        true,
      ),
    ).toEqual({
      name: 'HDFC Primary',
      type: 'bank',
      color: '#5B9BFF',
      icon: 'landmark',
    });

    expect(
      buildWalletUpdatePayload(
        {
          name: 'New Reserve',
          type: 'savings',
          color: '#44D9AA',
          icon: 'shield',
          balance: 15000,
        },
        false,
      ),
    ).toEqual({
      name: 'New Reserve',
      type: 'savings',
      color: '#44D9AA',
      icon: 'shield',
      balance: 15000,
    });
  });
});

describe('EditWalletModal UI, Validation & Submission States', () => {
  const wallet: Wallet = {
    id: 'w-1',
    name: 'Cash Wallet',
    type: 'cash',
    currency: 'INR',
    balance: 5000,
    color: '#44D9AA',
    icon: 'banknote',
    sortOrder: 1,
  };
  const otherWallet: Wallet = {
    id: 'w-2',
    name: 'HDFC Bank',
    type: 'bank',
    currency: 'INR',
    balance: 50000,
    color: '#A791FF',
    icon: 'landmark',
    sortOrder: 2,
  };

  it('loads existing wallet values, lets user edit fields, and blocks duplicate submissions', async () => {
    const deferred: { resolve?: (res: { error?: string }) => void } = {};
    const onSave = vi.fn(
      () =>
        new Promise<{ error?: string }>((resolve) => {
          deferred.resolve = resolve;
        }),
    );
    const onClose = vi.fn();

    render(
      <EditWalletModal
        wallet={wallet}
        existingWallets={[wallet, otherWallet]}
        hasTransactions={false}
        onClose={onClose}
        onSave={onSave}
      />,
    );

    const nameInput = screen.getByLabelText('Wallet name') as HTMLInputElement;
    const typeSelect = screen.getByLabelText('Wallet type') as HTMLSelectElement;
    const balanceInput = screen.getByLabelText(/Opening balance/i) as HTMLInputElement;

    expect(nameInput.value).toBe('Cash Wallet');
    expect(typeSelect.value).toBe('cash');
    expect(balanceInput.value).toBe('5000');
    expect(screen.getByRole('button', { name: 'Select icon Cash' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: 'Select color #44D9AA' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    fireEvent.change(nameInput, { target: { value: '  Emergency Reserve  ' } });
    fireEvent.change(typeSelect, { target: { value: 'savings' } });
    fireEvent.change(balanceInput, { target: { value: '12500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Select icon Savings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select color #5B9BFF' }));

    const submitBtn = screen.getByRole('button', { name: /save changes/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn); // duplicate click while saving must be ignored

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      ...wallet,
      name: 'Emergency Reserve',
      type: 'savings',
      icon: 'shield',
      color: '#5B9BFF',
      balance: 12500,
    });
    expect(onClose).not.toHaveBeenCalled();

    deferred.resolve?.({});
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps editor open and displays error when save fails or name is invalid/duplicate', async () => {
    const onSave = vi.fn().mockResolvedValue({ error: 'Database permission denied' });
    const onClose = vi.fn();

    render(
      <EditWalletModal
        wallet={wallet}
        existingWallets={[wallet, otherWallet]}
        hasTransactions={true}
        onClose={onClose}
        onSave={onSave}
      />,
    );

    // Balance field is locked when transactions exist
    expect(screen.queryByLabelText(/Opening balance/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Balance is locked because this wallet already has recorded transactions/i),
    ).toBeInTheDocument();

    const nameInput = screen.getByLabelText('Wallet name');

    // Empty name
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a wallet name.');
    expect(onSave).not.toHaveBeenCalled();

    // Duplicate name
    fireEvent.change(nameInput, { target: { value: 'hdfc bank' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(screen.getByRole('alert')).toHaveTextContent('A wallet with this name already exists.');
    expect(onSave).not.toHaveBeenCalled();

    // Server error keeps modal open
    fireEvent.change(nameInput, { target: { value: 'Petty Cash' } });
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Database permission denied');
    });
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('WalletsPage & App End-to-End Wallet Editing', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('opens wallet editor, updates name/type/icon/color, and preserves transactions and total balance', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));

    // Record a transaction on HDFC Bank first to verify historical transaction retains wallet link & balance
    fireEvent.click(screen.getByRole('button', { name: /add expense/i }));
    fireEvent.change(screen.getByPlaceholderText('0'), { target: { value: '500' } });
    fireEvent.change(screen.getByPlaceholderText('Description'), {
      target: { value: 'Wallet Lock Test' },
    });
    fireEvent.click(screen.getByRole('button', { name: /save transaction/i }));
    expect(screen.getByText('₹2,04,450')).toBeInTheDocument();

    // Navigate to Wallets page and edit HDFC Bank
    fireEvent.click(screen.getAllByRole('button', { name: 'Wallets' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit HDFC Bank' }));

    expect(screen.getByRole('dialog', { name: 'Edit wallet' })).toBeInTheDocument();
    expect((screen.getByLabelText('Wallet name') as HTMLInputElement).value).toBe('HDFC Bank');

    fireEvent.change(screen.getByLabelText('Wallet name'), {
      target: { value: '  HDFC Salary Vault  ' },
    });
    fireEvent.change(screen.getByLabelText('Wallet type'), { target: { value: 'savings' } });
    fireEvent.click(screen.getByRole('button', { name: 'Select icon Savings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select color #5B9BFF' }));
    fireEvent.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Edit wallet' })).not.toBeInTheDocument();
    });

    expect(screen.getByText('HDFC Salary Vault')).toBeInTheDocument();
    expect(screen.queryByText('HDFC Bank')).not.toBeInTheDocument();
    expect(screen.getByText('₹2,04,450')).toBeInTheDocument();

    // Verify historical transaction reflects renamed wallet (same walletId retained)
    fireEvent.click(screen.getAllByRole('button', { name: 'Transactions' })[0]);
    expect(screen.getByText('Wallet Lock Test')).toBeInTheDocument();
    expect(screen.getAllByText(/HDFC Salary Vault/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/HDFC Bank/)).not.toBeInTheDocument();
  });
});

describe('Telegram & Cloud Synchronization After Wallet Edit', () => {
  it('displays updated wallet name and removes old name in Telegram wallet keyboard and parser', () => {
    const walletId = '550e8400-e29b-41d4-a716-4466554400aa';
    const actionId = '123e4567-e89b-12d3-a456-426614174000';
    const updatedWallets = [{ id: walletId, name: 'HDFC Salary Vault' }];

    const kb = buildWalletKeyboard(updatedWallets, actionId, 0, 8);
    const buttons = kb.inline_keyboard.flat();
    expect(buttons[0].text).toBe('HDFC Salary Vault');
    expect(buttons.some((b) => b.text === 'HDFC Bank')).toBe(false);
    expect(decodeUuid(buttons[0].callback_data.split(':')[2])).toBe(walletId);

    const parsedNew = parseTelegramTransactionCommand(
      'expense',
      ['43', 'tea', 'Food', '&', 'Dining', 'HDFC', 'Salary', 'Vault'],
      [{ id: 'cat-1', name: 'Food & Dining', type: 'expense' }],
      updatedWallets,
    );
    expect(parsedNew).toEqual({
      mode: 'direct_confirm',
      amount: 43,
      description: 'tea',
      category: { id: 'cat-1', name: 'Food & Dining', type: 'expense' },
      wallet: { id: walletId, name: 'HDFC Salary Vault' },
    });

    const parsedOld = parseTelegramTransactionCommand(
      'expense',
      ['43', 'tea', 'Food', '&', 'Dining', 'HDFC', 'Bank'],
      [{ id: 'cat-1', name: 'Food & Dining', type: 'expense' }],
      updatedWallets,
    );
    expect(parsedOld.mode).toBe('shorthand');

    // Verify act_confirm refreshes live wallet name from Supabase & /balance escapes wallet names
    expect(webhookSrc).toContain('.from(\'wallets\')\r\n              .select(\'name\')');
    expect(webhookSrc).toContain('escapeTelegramHtml(String(w.name))');
  });

  it('scopes wallet update strictly by id and user_id and preserves offline wallet updates', () => {
    expect(ledgerCtxSrc).toContain(".eq('id', existing.id)");
    expect(ledgerCtxSrc).toContain(".eq('user_id', userId)");
    expect(ledgerCtxSrc).toContain(".select('*')");
    expect(ledgerCtxSrc).toContain('.maybeSingle()');

    const remote = createBlankUserData({ id: 'u1' });
    remote.wallets = [
      {
        id: 'w-1',
        name: 'Old Wallet',
        type: 'cash',
        currency: 'INR',
        balance: 2500,
        color: '#44D9AA',
        icon: 'banknote',
        sortOrder: 1,
      },
    ];
    const cached = createBlankUserData({ id: 'u1' });
    cached.wallets = [...remote.wallets];

    const merged = mergeCloudWithPendingOffline(remote, cached, [
      {
        id: 'wallet-update-w-1',
        table: 'wallets',
        operation: 'update',
        payload: { name: 'Renamed Offline', type: 'savings' },
        match: { id: 'w-1', user_id: 'u1' },
        queuedAt: '2026-12-25T12:00:00.000Z',
      },
    ]);
    expect(merged.wallets[0].name).toBe('Renamed Offline');
    expect(merged.wallets[0].type).toBe('savings');
    expect(merged.wallets[0].balance).toBe(2500);
  });
});
