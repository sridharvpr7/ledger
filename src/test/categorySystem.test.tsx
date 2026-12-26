import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import {
  buildCategoryKeyboard,
  deduplicateCategories,
  parseShorthandCommand,
  parseTelegramTransactionCommand,
} from '../../supabase/functions/_shared/telegramFlow';
import {
  findMatchingCategory,
  isValidProposedCategoryName,
  shouldCreateAiCategory,
} from '../../supabase/functions/_shared/aiCategoryRules';
import { normalizeExtractedReceipt } from '../../supabase/functions/_shared/receiptNormalizer';
import webhookSrc from '../../supabase/functions/telegram-webhook/index.ts?raw';
import aiCatSql from '../../supabase/migrations/0011_ai_category_metadata_and_dedupe.sql?raw';
import repoSrc from '../lib/supabaseRepo.ts?raw';
import scannerSrc from '../components/modals/ReceiptScannerPanel.tsx?raw';
import { mergeCloudWithPendingOffline } from '../lib/syncEngine';
import { createBlankUserData } from '../data/defaultData';
import { CategoryPicker } from '../components/ui/CategoryPicker';
import App from '../App';
import type { Category } from '../types/ledger';

describe('Telegram Category Deduplication & Shorthand Parsing', () => {
  const actionId = '123e4567-e89b-12d3-a456-426614174000';

  it('deduplicates strictly by category ID and detects conflicting duplicate names without merging distinct IDs', () => {
    const idA = '550e8400-e29b-41d4-a716-446655440001';
    const idB = '550e8400-e29b-41d4-a716-446655440002';
    const idC = '550e8400-e29b-41d4-a716-446655440003';

    const { categories, duplicateNames } = deduplicateCategories([
      { id: idA, name: 'Food' },
      { id: idA, name: 'Food' }, // exact duplicate ID -> removed
      { id: idB, name: '  food  ' }, // distinct ID, same normalized name -> flagged, NOT merged
      { id: idC, name: 'Travel' },
    ]);

    expect(categories).toHaveLength(3);
    expect(categories.map((c) => c.id)).toEqual([idA, idB, idC]);
    expect(duplicateNames).toEqual(['food']);
  });

  it('keeps pagination, Other, and Cancel accurate after deduplication', () => {
    const items = Array.from({ length: 8 }, (_, i) => ({
      id: `550e8400-e29b-41d4-a716-44665544000${i}`,
      name: `Cat ${i + 1}`,
    }));
    // Append duplicate IDs so raw length would exceed 1 page if not deduplicated
    const keyboard = buildCategoryKeyboard([...items, items[0], items[1]], actionId, 0, 8);
    const flatButtons = keyboard.inline_keyboard.flat().map((b) => b.text);

    expect(flatButtons.filter((t) => t === 'Other')).toHaveLength(1);
    expect(flatButtons.filter((t) => t === 'Cancel')).toHaveLength(1);
    expect(flatButtons).not.toContain('Next ➡️');
  });

  it('parses /add 45 tea, /add 125.50 lunch, /add 250 groceries, and /income 500 freelance', () => {
    expect(parseShorthandCommand(['45', 'tea'])).toEqual({
      ok: true,
      amount: 45,
      description: 'tea',
    });
    expect(parseShorthandCommand(['125.50', 'lunch'])).toEqual({
      ok: true,
      amount: 125.5,
      description: 'lunch',
    });
    expect(parseShorthandCommand(['250', 'groceries'])).toEqual({
      ok: true,
      amount: 250,
      description: 'groceries',
    });
    expect(parseShorthandCommand(['500', 'freelance'])).toEqual({
      ok: true,
      amount: 500,
      description: 'freelance',
    });
    expect(parseShorthandCommand(['45']).ok).toBe(false);
    expect(parseShorthandCommand(['-10', 'tea']).ok).toBe(false);
  });

  it('shows category keyboard after shorthand /add and preserves amount & description into wallet selection', () => {
    const shorthandIdx = webhookSrc.indexOf('const parsedCmd = parseTelegramTransactionCommand(');
    const shorthandBlock = webhookSrc.slice(shorthandIdx, shorthandIdx + 3200);
    expect(shorthandIdx).toBeGreaterThan(-1);
    expect(shorthandBlock).toContain("step: 'awaiting_category'");
    expect(shorthandBlock).toContain('amount: parsedCmd.amount');
    expect(shorthandBlock).toContain('description: parsedCmd.description');
    expect(shorthandBlock).toContain('buildCategoryKeyboard(uniqueCats');

    const txCatIdx = webhookSrc.indexOf("if (action === 'tx_cat' && targetId && extra)");
    const txCatEndIdx = webhookSrc.indexOf("if (action === 'tx_cat_other' && targetId)", txCatIdx);
    const txCatBlock = webhookSrc.slice(txCatIdx, txCatEndIdx);
    expect(txCatBlock).toContain('const preservedAmount =');
    expect(txCatBlock).toContain('const preservedDesc =');
    expect(txCatBlock).toContain('...(preservedAmount !== null ? { amount: preservedAmount } : {})');
  });
});

describe('AI Receipt Category Resolution & Concurrency Safety', () => {
  const existing = [
    { id: 'c1', name: 'Food & Dining', type: 'expense' as const },
    { id: 'c2', name: 'Salary', type: 'income' as const },
  ];

  it('reuses existing matching categories of the correct type before creating new ones', () => {
    expect(findMatchingCategory(existing, 'food & dining', 'expense')?.id).toBe('c1');
    expect(findMatchingCategory(existing, 'Food', 'expense')?.id).toBe('c1');
    expect(findMatchingCategory(existing, 'Salary', 'expense')).toBeNull();
    expect(findMatchingCategory(existing, 'salary', 'income')?.id).toBe('c2');
  });

  it('rejects generic/uncertain proposals and allows clear new category names', () => {
    expect(isValidProposedCategoryName('Other')).toBeNull();
    expect(isValidProposedCategoryName('Misc')).toBeNull();
    expect(isValidProposedCategoryName('Unknown')).toBeNull();
    expect(isValidProposedCategoryName('<b>Bad</b>')).toBeNull();
    expect(isValidProposedCategoryName('Pet Care')).toBe('Pet Care');

    expect(
      shouldCreateAiCategory({
        amount: null,
        merchant: 'Vet Clinic',
        items: [{ name: 'Vaccination' }],
        suggestedCategory: null,
        proposedNewCategory: 'Pet Care',
      }),
    ).toBe(false);

    expect(
      shouldCreateAiCategory({
        amount: 1200,
        merchant: 'PetCare Clinic',
        items: [{ name: 'Vaccination' }],
        suggestedCategory: null,
        proposedNewCategory: 'Pet Care',
      }),
    ).toBe(true);
  });

  it('enforces advisory lock concurrency safety and keeps AI category creation service_role-only', () => {
    expect(aiCatSql).toContain('pg_advisory_xact_lock');
    expect(aiCatSql).toContain("coalesce(auth.role(), '') <> 'service_role'");
    expect(aiCatSql).toContain('is_ai_created boolean not null default false');
    expect(aiCatSql).toContain('revoke all on function public.create_ai_category_safe');
  });

  it('keeps receipt confirmation mandatory when passing resolved categoryId', () => {
    const rcptConfirmIdx = webhookSrc.indexOf("action === 'rcpt_confirm'");
    const snippet = webhookSrc.slice(rcptConfirmIdx, rcptConfirmIdx + 4200);
    expect(snippet).toContain('confirm_telegram_receipt');
    expect(snippet).toContain('p_category_id:');
  });
});

describe('CategoryPicker UI & AI Created Badge', () => {
  const sampleCategories: Category[] = [
    { id: '1', name: 'Food & Dining', type: 'expense', icon: 'utensils', color: '#A791FF', sortOrder: 1 },
    { id: '2', name: 'Pet Care', type: 'expense', icon: 'sparkles', color: '#A791FF', sortOrder: 2, isAiCreated: true },
    { id: '3', name: 'Travel', type: 'expense', icon: 'plane', color: '#44D9AA', sortOrder: 3 },
    { id: '4', name: 'Bills', type: 'expense', icon: 'lightbulb', color: '#F4A261', sortOrder: 4 },
    { id: '5', name: 'Health', type: 'expense', icon: 'heart-pulse', color: '#34D399', sortOrder: 5 },
    { id: '6', name: 'Shopping', type: 'expense', icon: 'shopping-bag', color: '#5B9BFF', sortOrder: 6 },
    { id: '7', name: 'Education', type: 'expense', icon: 'book-open', color: '#38BDF8', sortOrder: 7 },
  ];

  it('renders AI Created badge, filters categories, and highlights selected state', () => {
    let selected = '1';
    const { rerender } = render(
      <CategoryPicker
        categories={sampleCategories}
        selectedId={selected}
        typeLabel="expense"
        onSelect={(id) => {
          selected = id;
        }}
      />,
    );

    expect(screen.getByText('AI Created')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /food & dining/i })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.change(screen.getByLabelText(/filter categories/i), { target: { value: 'pet' } });
    expect(screen.getByRole('button', { name: /pet care/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /travel/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /pet care/i }));
    rerender(
      <CategoryPicker
        categories={sampleCategories}
        selectedId={selected}
        typeLabel="expense"
        onSelect={() => undefined}
      />,
    );
    expect(screen.getByRole('button', { name: /pet care/i })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows only two rows initially with smooth vertical scrolling and keeps all items accessible', () => {
    render(
      <CategoryPicker
        categories={sampleCategories}
        selectedId="1"
        typeLabel="expense"
        onSelect={() => undefined}
      />,
    );
    const grid = screen.getByTestId('category-picker-grid');
    expect(grid.className).toContain('max-h-[112px]');
    expect(grid.className).toContain('overflow-y-auto');
    expect(screen.getByRole('button', { name: /education/i })).toBeInTheDocument();
  });
});

describe('Deleted Category Persistence & Synchronization', () => {
  it('never re-seeds default categories for existing profiles and preserves offline category deletions', () => {
    expect(repoSrc).toContain('const isNewProfile = !profileRow;');
    expect(repoSrc).toContain('if (isNewProfile && categoryRows.length === 0)');

    const remote = createBlankUserData({ id: 'u1' });
    remote.categories = [
      { id: 'cat-keep', name: 'Food & Dining', type: 'expense', icon: 'utensils', color: '#A791FF', sortOrder: 1 },
      { id: 'cat-del', name: 'Travel', type: 'expense', icon: 'plane', color: '#44D9AA', sortOrder: 2 },
    ];
    const cached = createBlankUserData({ id: 'u1' });
    cached.categories = [
      { id: 'cat-keep', name: 'Food & Dining', type: 'expense', icon: 'utensils', color: '#A791FF', sortOrder: 1 },
    ];

    const merged = mergeCloudWithPendingOffline(remote, cached, [
      {
        id: 'mut-1',
        table: 'categories',
        operation: 'delete',
        payload: {},
        match: { id: 'cat-del', user_id: 'u1' },
        queuedAt: '2026-12-25T10:00:00.000Z',
      },
    ]);

    expect(merged.categories.map((c) => c.id)).toEqual(['cat-keep']);
  });

  it('supports renaming and deleting categories in CategoriesPage without reappearing', async () => {
    localStorage.clear();
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Categories' })[0]);

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Bills' }, { timeout: 10000 }));
    const renameInput = screen.getByLabelText('Rename Bills');
    fireEvent.change(renameInput, { target: { value: 'Utilities' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Bills' }));
    expect(screen.getByText('Utilities')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Delete Utilities' }));
    expect(screen.queryByText('Utilities')).not.toBeInTheDocument();
  });
});

describe('Telegram Multi-Word /add, /income, /incom, Confirmation & Undo', () => {
  const categories = [
    { id: 'cat-food', name: 'Food & Dining', type: 'expense' as const },
    { id: 'cat-trans', name: 'Transport', type: 'expense' as const },
    { id: 'cat-sal', name: 'Monthly Salary', type: 'income' as const },
    { id: 'cat-free', name: 'Freelance', type: 'income' as const },
  ];
  const wallets = [
    { id: 'wal-cash', name: 'Cash Wallet' },
    { id: 'wal-sav', name: 'Savings Account' },
  ];

  it('parses /add 43 tea and /income 5000 Freelance payment as shorthand (showing categories)', () => {
    expect(parseTelegramTransactionCommand('expense', ['43', 'tea'], categories, wallets)).toEqual({
      mode: 'shorthand',
      amount: 43,
      description: 'tea',
    });

    expect(
      parseTelegramTransactionCommand('income', ['5000', 'Freelance', 'payment'], categories, wallets),
    ).toEqual({
      mode: 'shorthand',
      amount: 5000,
      description: 'Freelance payment',
    });
  });

  it('parses complete multi-word commands from the end of the command', () => {
    expect(
      parseTelegramTransactionCommand(
        'expense',
        ['43', 'tea', 'Food', '&', 'Dining', 'Cash', 'Wallet'],
        categories,
        wallets,
      ),
    ).toEqual({
      mode: 'direct_confirm',
      amount: 43,
      description: 'tea',
      category: { id: 'cat-food', name: 'Food & Dining', type: 'expense' },
      wallet: { id: 'wal-cash', name: 'Cash Wallet' },
    });

    expect(
      parseTelegramTransactionCommand(
        'income',
        ['5000', 'Monthly', 'payment', 'Monthly', 'Salary', 'Savings', 'Account'],
        categories,
        wallets,
      ),
    ).toEqual({
      mode: 'direct_confirm',
      amount: 5000,
      description: 'Monthly payment',
      category: { id: 'cat-sal', name: 'Monthly Salary', type: 'income' },
      wallet: { id: 'wal-sav', name: 'Savings Account' },
    });
  });

  it('rejects invalid amounts, wrong-type categories, and ambiguous names', () => {
    expect(parseTelegramTransactionCommand('expense', ['-10', 'tea'], categories, wallets).mode).toBe('error');
    expect(parseTelegramTransactionCommand('expense', ['abc', 'tea'], categories, wallets).mode).toBe('error');

    const wrongType = parseTelegramTransactionCommand(
      'expense',
      ['43', 'bonus', 'Monthly', 'Salary', 'Cash', 'Wallet'],
      categories,
      wallets,
    );
    expect(wrongType.mode).toBe('error');

    const ambiguous = parseTelegramTransactionCommand(
      'expense',
      ['43', 'tea', 'Food', '&', 'Dining', 'Cash', 'Wallet'],
      categories,
      [...wallets, { id: 'wal-cash-2', name: 'cash wallet' }],
    );
    expect(ambiguous.mode).toBe('error');
  });

  it('supports /incom alias, confirmation summary, and Undo button after confirmation', () => {
    expect(webhookSrc).toContain("cmd === '/add' || cmd === '/income' || cmd === '/incom'");
    expect(webhookSrc).toContain("const isIncome = cmd === '/income' || cmd === '/incom'");

    const actConfirmIdx = webhookSrc.indexOf("if (action === 'act_confirm' && targetId)");
    const actConfirmEndIdx = webhookSrc.indexOf("else if (act.action_type === 'delete'", actConfirmIdx);
    const actConfirmBlock = webhookSrc.slice(actConfirmIdx, actConfirmEndIdx);
    expect(actConfirmBlock).toContain('confirm_telegram_transaction');
    expect(actConfirmBlock).toContain("from('telegram_undo_tokens').insert");
    expect(actConfirmBlock).toContain('formatTelegramTxSummary');
    expect(actConfirmBlock).toContain('tx_undo:');
  });
});

describe('Receipt Extraction & Web Receipt Scanner Completion', () => {
  it('normalizes extracted receipt data with suggestedDescription without inventing missing fields', () => {
    const ext = normalizeExtractedReceipt(
      {
        merchant: 'Blue Tokai',
        amount: 240,
        currency: 'INR',
        date: '2026-12-25',
        suggestedDescription: 'Iced Latte',
        suggestedCategory: 'Food & Dining',
        items: [{ name: 'Iced Latte', price: 240 }],
      },
      'INR',
    );
    expect(ext.merchant).toBe('Blue Tokai');
    expect(ext.suggestedDescription).toBe('Iced Latte');
    expect(ext.amount).toBe(240);

    const incomplete = normalizeExtractedReceipt({}, 'INR');
    expect(incomplete.merchant).toBeNull();
    expect(incomplete.amount).toBeNull();
    expect(incomplete.uncertainFields).toEqual(expect.arrayContaining(['merchant', 'amount', 'date']));
  });

  it('prevents duplicate submission in ReceiptScannerPanel when confirming via Supabase backend', () => {
    const idx = scannerSrc.indexOf('if (sessionMode === \'supabase\' && pendingReceiptId)');
    expect(idx).toBeGreaterThanOrEqual(0);
    const localSaveIdx = scannerSrc.indexOf('\n      addTransaction(', idx);
    expect(localSaveIdx).toBeGreaterThan(idx);
    const block = scannerSrc.slice(idx, localSaveIdx);
    expect(block).toContain('confirmReceiptWithBackend');
    expect(block).toMatch(/if \(res\.error\)\s*\{\s*setError\(res\.error\)/);
    const refreshIdx = block.indexOf('refreshFromCloud');
    const savedIdx = block.indexOf('setSavedTxId');
    const removalIdx = block.indexOf('removeOfflineReceiptDraft');
    expect(refreshIdx).toBeGreaterThanOrEqual(0);
    expect(savedIdx).toBeGreaterThanOrEqual(0);
    expect(removalIdx).toBeGreaterThanOrEqual(0);
    expect(savedIdx).toBeLessThan(refreshIdx);
    expect(removalIdx).toBeLessThan(refreshIdx);
    expect(block).not.toContain('addTransaction(');
  });
});
