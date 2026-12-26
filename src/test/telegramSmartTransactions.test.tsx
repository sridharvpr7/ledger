
import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from '../App';
import webhookSrc from '../../supabase/functions/telegram-webhook/index.ts?raw';
import sqlSrc from '../../supabase/migrations/0010_telegram_selected_wallet.sql?raw';
import {
  buildCategoryKeyboard,
  buildWalletKeyboard,
  escapeTelegramHtml,
  isPlainObjectPayload,
  parsePageNumber,
  parseTransactionType,
  validateTransactionAmount,
  encodeUuid,
  decodeUuid,
} from '../../supabase/functions/_shared/telegramFlow';

describe('Telegram Smart Transactions — Dynamic Categories & Validation', () => {
  const actionId = '123e4567-e89b-12d3-a456-426614174000';

  const cats = Array.from({ length: 10 }, (_, i) => ({
    id: `550e8400-e29b-41d4-a716-44665544000${i}`,
    name: `Category ${i + 1}`,
  }));

  it('builds dynamic category buttons with Other, Cancel, and pagination', () => {
    const encodedAction = encodeUuid(actionId);

    const page0 = buildCategoryKeyboard(cats, actionId, 0, 8);

    expect(page0.inline_keyboard[0]).toEqual([
      {
        text: 'Category 1',
        callback_data: `tx_cat:${encodedAction}:${encodeUuid(cats[0].id)}`,
      },
      {
        text: 'Category 2',
        callback_data: `tx_cat:${encodedAction}:${encodeUuid(cats[1].id)}`,
      },
    ]);

    // Page 0: 4 category rows + Next + Other/Cancel
    expect(page0.inline_keyboard[4]).toEqual([
      { text: 'Next ➡️', callback_data: `tx_cat_page:${actionId}:1` },
    ]);

    expect(page0.inline_keyboard[5]).toEqual([
      { text: 'Other', callback_data: `tx_cat_other:${actionId}` },
      { text: 'Cancel', callback_data: `act_cancel:${actionId}` },
    ]);

    const page1 = buildCategoryKeyboard(cats, actionId, 1, 8);

    expect(page1.inline_keyboard[0]).toEqual([
      {
        text: 'Category 9',
        callback_data: `tx_cat:${encodedAction}:${encodeUuid(cats[8].id)}`,
      },
      {
        text: 'Category 10',
        callback_data: `tx_cat:${encodedAction}:${encodeUuid(cats[9].id)}`,
      },
    ]);

    expect(page1.inline_keyboard[1]).toEqual([
      { text: '⬅️ Prev', callback_data: `tx_cat_page:${actionId}:0` },
    ]);
  });

  it('encodes UUID category callbacks within Telegram 64-byte limit', () => {
    const categoryId = '550e8400-e29b-41d4-a716-446655440000';

    const encodedAction = encodeUuid(actionId);
    const encodedCategory = encodeUuid(categoryId);

    const callback = `tx_cat:${encodedAction}:${encodedCategory}`;

    expect(new TextEncoder().encode(callback).length).toBeLessThanOrEqual(64);
    expect(decodeUuid(encodedAction)).toBe(actionId);
    expect(decodeUuid(encodedCategory)).toBe(categoryId);
  });

  it('rejects malformed UUID callback values', () => {
    expect(decodeUuid('invalid')).toBeNull();
    expect(decodeUuid('123456789012345678901')).toBeNull();
    expect(() => encodeUuid('invalid-id')).toThrow('Invalid UUID');
  });

  it('builds dynamic paginated wallet buttons (2 columns, 8 per page) with compact encoded UUIDs', () => {
    const actionId = '11111111-1111-4111-8111-111111111111';
    const wallets = Array.from({ length: 10 }, (_, i) => ({
      id: `22222222-2222-4222-8222-${String(i + 1).padStart(12, '0')}`,
      name: `Wallet ${i + 1}`,
    }));

    const page0 = buildWalletKeyboard(wallets, actionId, 0, 8);
    expect(page0.inline_keyboard[0]).toEqual([
      {
        text: 'Wallet 1',
        callback_data: `tx_wal:${encodeUuid(actionId)}:${encodeUuid(wallets[0].id)}`,
      },
      {
        text: 'Wallet 2',
        callback_data: `tx_wal:${encodeUuid(actionId)}:${encodeUuid(wallets[1].id)}`,
      },
    ]);
    expect(decodeUuid(page0.inline_keyboard[0][0].callback_data.split(':')[1])).toBe(actionId);
    expect(decodeUuid(page0.inline_keyboard[0][0].callback_data.split(':')[2])).toBe(wallets[0].id);
    expect(page0.inline_keyboard[4]).toEqual([
      { text: 'Next ➡️', callback_data: `tx_wal_page:${encodeUuid(actionId)}:1` },
    ]);
    expect(page0.inline_keyboard[5]).toEqual([
      { text: 'Cancel', callback_data: `act_cancel:${actionId}` },
    ]);

    const page1 = buildWalletKeyboard(wallets, actionId, 1, 8);
    expect(page1.inline_keyboard[0]).toHaveLength(2);
    expect(page1.inline_keyboard[1]).toEqual([
      { text: '⬅️ Prev', callback_data: `tx_wal_page:${encodeUuid(actionId)}:0` },
    ]);
  });

  it('validates transaction amounts strictly (positive, <= 2 decimals, within bounds)', () => {
    expect(validateTransactionAmount('50')).toEqual({ ok: true, amount: 50 });
    expect(validateTransactionAmount('₹1,250.75')).toEqual({ ok: true, amount: 1250.75 });

    expect(validateTransactionAmount('0').ok).toBe(false);
    expect(validateTransactionAmount('-25').ok).toBe(false);
    expect(validateTransactionAmount('12.345').ok).toBe(false);
    expect(validateTransactionAmount('abc').ok).toBe(false);
    expect(validateTransactionAmount('1000000000000').ok).toBe(false);
  });

  it('rejects invalid transaction types without defaulting to expense', () => {
    expect(parseTransactionType('income')).toBe('income');
    expect(parseTransactionType('expense')).toBe('expense');
    expect(parseTransactionType('transfer')).toBeNull();
    expect(parseTransactionType('EXPENSE')).toBeNull();
    expect(parseTransactionType(null)).toBeNull();
    expect(parseTransactionType(undefined)).toBeNull();
    expect(parseTransactionType('')).toBeNull();
  });

  it('escapes HTML special characters (<, >, &) in dynamic Telegram text', () => {
    expect(escapeTelegramHtml('Coffee & <script>alert("x")</script> > Tea')).toBe(
      'Coffee &amp; &lt;script&gt;alert("x")&lt;/script&gt; &gt; Tea',
    );
  });

  it('guards interactive pending-action updates and preserves walletId through confirmation', () => {
    expect(webhookSrc).not.toContain("p.type === 'income' ? 'income' : 'expense'");
    expect(webhookSrc).toContain(".contains('payload', { step: 'awaiting_custom_desc' })");
    expect(webhookSrc).toContain(".contains('payload', { step: 'awaiting_amount' })");
    expect(webhookSrc).toContain('if (confirmUpdateErr || !updatedConfirmAction)');
    expect(webhookSrc).toContain('walletId: walletCheck.id');
  });

  it('checks IF NOT FOUND after consuming pending action before creating undo token in SQL', () => {
    const deleteIdx = sqlSrc.indexOf('delete from public.telegram_pending_actions');
    const instantDeleteIdx = sqlSrc.indexOf('delete from public.telegram_pending_actions', deleteIdx + 1);
    const notFoundIdx = sqlSrc.indexOf("raise exception 'Pending action could not be consumed'", instantDeleteIdx);
    const undoInsertIdx = sqlSrc.indexOf('insert into public.telegram_undo_tokens', instantDeleteIdx);

    expect(instantDeleteIdx).toBeGreaterThan(-1);
    expect(notFoundIdx).toBeGreaterThan(instantDeleteIdx);
    expect(undoInsertIdx).toBeGreaterThan(notFoundIdx);
  });

  it('rejects malformed or null payloads at runtime', () => {
    expect(isPlainObjectPayload({ step: 'awaiting_wallet' })).toBe(true);
    expect(isPlainObjectPayload(null)).toBe(false);
    expect(isPlainObjectPayload(undefined)).toBe(false);
    expect(isPlainObjectPayload([])).toBe(false);
    expect(isPlainObjectPayload('string')).toBe(false);
    expect(isPlainObjectPayload(123)).toBe(false);

    expect(webhookSrc).toContain('if (!isPlainObjectPayload(act.payload))');
    expect(webhookSrc).toContain('if (!isPlainObjectPayload(activeAdd.payload))');
    expect(webhookSrc).not.toMatch(/if \(action === 'tx_wal[\s\S]{0,1600}as Record<string, unknown>/);
  });

  it('guards the stale-category reset inside tx_wal before sending the category keyboard', () => {
    const txWalIdx = webhookSrc.indexOf("if (action === 'tx_wal' && targetId && extra)");
    const resetIdx = webhookSrc.indexOf("payload: { step: 'awaiting_category', type: txType }", txWalIdx);
    const snippet = webhookSrc.slice(resetIdx, resetIdx + 550);

    expect(txWalIdx).toBeGreaterThan(-1);
    expect(resetIdx).toBeGreaterThan(txWalIdx);
    expect(snippet).toContain(".eq('action_type', 'add')");
    expect(snippet).toContain(".contains('payload', { step: 'awaiting_wallet' })");
    expect(snippet).toContain(".gt('expires_at', now)");
    expect(snippet).toContain(".select('id')");
    expect(snippet).toContain('.maybeSingle()');
    expect(snippet).toContain('if (resetCatError || !resetCatAction)');
  });

  it('rejects expired sessions in tx_wal_page, tx_wal, and interactive replies', () => {
    const txWalPageIdx = webhookSrc.indexOf("if (action === 'tx_wal_page' && targetId)");
    const txWalIdx = webhookSrc.indexOf("if (action === 'tx_wal' && targetId && extra)");
    const activeAddIdx = webhookSrc.indexOf('if (activeAdd)');

    expect(webhookSrc.slice(txWalPageIdx, txWalIdx)).toContain(".gt('expires_at', now)");
    expect(webhookSrc.slice(txWalIdx, txWalIdx + 900)).toContain(".gt('expires_at', now)");
    expect(webhookSrc.slice(activeAddIdx, activeAddIdx + 400)).toContain(
      'new Date(activeAdd.expires_at).getTime() <= Date.now()',
    );
  });

  it('validates wallet page numbers and clamps invalid keyboard pagination safely', () => {
    expect(parsePageNumber('0')).toBe(0);
    expect(parsePageNumber('2')).toBe(2);
    expect(parsePageNumber(undefined)).toBeNull();
    expect(parsePageNumber('')).toBeNull();
    expect(parsePageNumber('-1')).toBeNull();
    expect(parsePageNumber('1.5')).toBeNull();
    expect(parsePageNumber('NaN')).toBeNull();
    expect(parsePageNumber('Infinity')).toBeNull();
    expect(parsePageNumber('1001')).toBeNull();
    expect(parsePageNumber('999999999')).toBeNull();

    const wallets = Array.from({ length: 10 }, (_, i) => ({
      id: `22222222-2222-4222-8222-${String(i + 1).padStart(12, '0')}`,
      name: `Wallet ${i + 1}`,
    }));
    expect(buildWalletKeyboard(wallets, actionId, -5, 8).inline_keyboard[0][0].text).toBe('Wallet 1');
    expect(buildWalletKeyboard(wallets, actionId, Number.NaN, 8).inline_keyboard[0][0].text).toBe('Wallet 1');
    expect(buildWalletKeyboard(wallets, actionId, 1.5, 8).inline_keyboard[0][0].text).toBe('Wallet 1');
    expect(buildWalletKeyboard(wallets, actionId, Number.POSITIVE_INFINITY, 8).inline_keyboard[0][0].text).toBe('Wallet 1');
    expect(buildWalletKeyboard(wallets, actionId, 9999, 8).inline_keyboard[0][0].text).toBe('Wallet 9');
  });

  it('does not delete pending actions or claim save success on ambiguous instant-save failure', () => {
    const recoveryMsg =
      'Could not confirm instant save. Please check /recent before retrying, or send /cancel to start over.';
    const occurrences = webhookSrc.split('if (instantErr || !instantRes?.success)');
    expect(occurrences.length).toBeGreaterThanOrEqual(3); // 2 call sites

    for (const block of occurrences.slice(1)) {
      const handlerBody = block.slice(0, 420);
      expect(handlerBody).toContain(recoveryMsg);
      expect(handlerBody).not.toContain('.delete()');
      expect(handlerBody).not.toContain('saved successfully');
    }
  });
});

describe('Telegram Smart Transactions — Settings UI Confirmation Toggle', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults Transaction Confirmation ON and toggles to OFF with 30-second Undo description', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]);

    const toggle = await screen.findByRole('checkbox', { name: /transaction confirmation/i }, { timeout: 10000 });
    expect(toggle).toBeChecked();

    expect(
      screen.getByText('Ask for confirmation before saving Telegram transactions.'),
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();

    expect(
      screen.getByText('Save Telegram transactions immediately with a 30-second Undo option.'),
    ).toBeInTheDocument();
  });
});
