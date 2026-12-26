// Supabase Edge Function: telegram-webhook
// Secure Telegram Bot Webhook handler with secret token verification, update_id replay protection,
// account linking, AI receipt analysis + confirmation callbacks, all bot commands, and CRUD.

import {
  answerCallbackQuery,
  createAdminClient,
  downloadTelegramFile,
  resolveLinkedUser,
  sendTelegramMessage,
  sha256Hex,
  verifyWebhookSecret,
} from '../_shared/telegram.ts';
import { extractReceiptFromBase64, type ExtractedReceiptData } from '../_shared/receiptExtractor.ts';
import {
  buildDailyReport,
  buildMonthlyReport,
  evaluateBudgetAlertsForUser,
  formatCurrency,
} from '../_shared/financeReports.ts';
import {
  buildCategoryKeyboard,
  buildWalletKeyboard,
  deduplicateCategories,
  escapeTelegramHtml,
  isPlainObjectPayload,
  parsePageNumber,
  parseTelegramTransactionCommand,
  parseTransactionType,
  validateTransactionAmount,
  decodeUuid,
  type TelegramTypedCategoryOption,
} from '../_shared/telegramFlow.ts';
import {
  resolveOrCreateReceiptCategory,
  type CategoryRecord,
} from '../_shared/aiCategoryResolver.ts';

function formatReceiptPreview(d: ExtractedReceiptData): string {
  const itemsText =
    d.items.length > 0
      ? `\n\n<b>Items:</b>\n${d.items
        .slice(0, 8)
        .map((i) => `• ${i.name}${i.price !== undefined ? ` (${formatCurrency(i.price, d.currency)})` : ''}`)
        .join('\n')}`
      : '';
  const uncertainText =
    d.uncertainFields.length > 0
      ? `\n\n⚠️ <i>Uncertain fields: ${d.uncertainFields.join(', ')}. Tap Edit Details if needed.</i>`
      : '';

  return [
    '🧾 <b>EXPENSA — Receipt Analysis</b>',
    '',
    `<b>Merchant:</b> ${d.merchant ?? 'Unclear'}`,
    `<b>Amount:</b> ${d.amount !== null ? formatCurrency(d.amount, d.currency) : 'Unclear'}`,
    `<b>Category:</b> ${escapeTelegramHtml(String(d.categoryName ?? d.suggestedCategory ?? 'Uncategorized'))}${d.categoryCreatedByAi ? ' <i>(AI Created)</i>' : ''}`,
    `<b>Date:</b> ${d.date ?? 'Unclear'}`,
    `<b>Payment:</b> ${d.paymentMethod ?? 'Unspecified'}`,
    d.tax ? `<b>Tax:</b> ${formatCurrency(d.tax, d.currency)}` : null,
    d.discount ? `<b>Discount:</b> ${formatCurrency(d.discount, d.currency)}` : null,
    d.notes ? `<b>Notes:</b> ${d.notes}` : null,
  ]
    .filter((x) => x !== null)
    .join('\n')
    .concat(itemsText, uncertainText);
}

function generateUndoToken(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function formatTelegramTxSummary(params: {
  txType: 'income' | 'expense';
  description: string;
  categoryName?: string | null;
  walletName?: string | null;
  amount: number;
  currency: string;
}): string {
  const label = params.txType === 'income' ? 'Income' : 'Expense';
  const category = params.categoryName?.trim() || 'Other / Uncategorized';
  const wallet = params.walletName?.trim() || 'Primary wallet';
  return [
    `<b>${label}</b>`,
    `Description: <b>${escapeTelegramHtml(params.description)}</b>`,
    `Category: <b>${escapeTelegramHtml(category)}</b>`,
    `Wallet: <b>${escapeTelegramHtml(wallet)}</b>`,
    `Amount: <b>${formatCurrency(params.amount, params.currency)}</b>`,
  ].join('\n');
}

function getTelegramNegativeBalanceWarning(params: {
  txType: 'income' | 'expense';
  walletType?: string | null;
  walletBalance?: number | string | null;
  amount: number;
  currency: string;
}): string | null {
  if (params.txType !== 'expense' || params.walletType === 'credit_card') return null;
  const current = Number(params.walletBalance);
  if (!Number.isFinite(current)) return null;
  const next = Math.round((current - params.amount) * 100) / 100;
  if (next < 0 && next < current) {
    return `\n\n⚠️ <b>Negative balance warning</b>\nBalance: ${formatCurrency(current, params.currency)} → <b>${formatCurrency(next, params.currency)}</b>`;
  }
  return null;
}

function receiptKeyboard(pendingId: string) {
  return {
    inline_keyboard: [
      [
        { text: '✅ Confirm & Save', callback_data: `rcpt_confirm:${pendingId}` },
        { text: '✏️ Edit Details', callback_data: `rcpt_edit:${pendingId}` },
      ],
      [{ text: '❌ Cancel', callback_data: `rcpt_cancel:${pendingId}` }],
    ],
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }

  if (!verifyWebhookSecret(req)) {
    return new Response('Forbidden', { status: 403 });
  }

  const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
  if (!botToken) {
    return new Response('Bot token not configured', { status: 500 });
  }

  try {
    const update = (await req.json()) as {
      update_id?: number;
      message?: {
        message_id: number;
        from?: { id: number; username?: string; first_name?: string };
        chat: { id: number };
        text?: string;
        photo?: Array<{ file_id: string; file_size?: number }>;
      };
      callback_query?: {
        id: string;
        from: { id: number };
        message?: { chat: { id: number } };
        data?: string;
      };
    };

    const supabase = createAdminClient();

    // 1. Replay / duplicate update_id protection
    if (typeof update.update_id === 'number') {
      const tgUid = update.message?.from?.id ?? update.callback_query?.from?.id ?? null;
      const { error: replayErr } = await supabase.from('telegram_processed_updates').insert({
        update_id: update.update_id,
        telegram_user_id: tgUid,
      });
      if (replayErr) {
        return new Response('OK', { status: 200 });
      }
    }

    // 2. Inline Keyboard Callbacks
    if (update.callback_query) {
      const cq = update.callback_query;
      const tgUserId = cq.from.id;
      const chatId = cq.message?.chat.id ?? tgUserId;
      const dataStr = cq.data ?? '';
      const linked = await resolveLinkedUser(supabase, tgUserId);

      if (!linked) {
        await answerCallbackQuery(botToken, cq.id, 'Account not linked.');
        await sendTelegramMessage(
          botToken,
          chatId,
          '🔒 Please link your EXPENSA account in Settings -> Telegram Assistant first.',
        );
        return new Response('OK', { status: 200 });
      }

      const [action, targetId, extra] = dataStr.split(':');

      if ((action === 'rcpt_confirm' || action === 'rcpt_overdraft') && targetId) {
        const isOverdraftConfirm = action === 'rcpt_overdraft';
        const { data: pending } = await supabase
          .from('telegram_pending_receipts')
          .select('*')
          .eq('id', targetId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .maybeSingle();

        if (!pending) {
          await answerCallbackQuery(botToken, cq.id, 'Receipt not found.');
          return new Response('OK', { status: 200 });
        }
        if (pending.status === 'confirmed') {
          await answerCallbackQuery(botToken, cq.id, 'Already saved.');
          return new Response('OK', { status: 200 });
        }
        if (new Date(pending.expires_at).getTime() < Date.now()) {
          await supabase
            .from('telegram_pending_receipts')
            .update({ status: 'expired' })
            .eq('id', pending.id);
          await answerCallbackQuery(botToken, cq.id, 'Confirmation expired.');
          await sendTelegramMessage(botToken, chatId, '⏱️ This receipt confirmation expired. Please send the photo again.');
          return new Response('OK', { status: 200 });
        }

        const extracted = pending.extracted_data as ExtractedReceiptData;
        if (!extracted.amount || extracted.amount <= 0) {
          await answerCallbackQuery(botToken, cq.id, 'Please set a valid amount first.');
          await sendTelegramMessage(botToken, chatId, '⚠️ Amount is unclear. Tap <b>Edit Details</b> to set the amount.');
          return new Response('OK', { status: 200 });
        }

        const { data: profile } = await supabase
          .from('profiles')
          .select('currency')
          .eq('id', linked.userId)
          .maybeSingle();

        const amount = extracted.amount;
        const merchant = String(extracted.merchant ?? 'Receipt Expense').trim();
        const dateStr = String(
          extracted.date ?? new Date().toISOString().slice(0, 10),
        );

        const validDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
          && (() => {
            const [year, month, day] = dateStr.split('-').map(Number);
            const date = new Date(Date.UTC(year, month - 1, day));
            return date.getUTCFullYear() === year
              && date.getUTCMonth() === month - 1
              && date.getUTCDate() === day;
          })();

        if (
          typeof amount !== 'number'
          || !Number.isFinite(amount)
          || amount <= 0
          || amount > 999999999999.99
          || Math.abs(amount * 100 - Math.round(amount * 100)) >= 1e-8
        ) {
          await answerCallbackQuery(botToken, cq.id, 'Please set a valid amount first.');
          await sendTelegramMessage(botToken, chatId, '⚠️ Amount is invalid. Please edit the receipt details.');
          return new Response('OK', { status: 200 });
        }

        if (!validDate) {
          await answerCallbackQuery(botToken, cq.id, 'Invalid receipt date.');
          await sendTelegramMessage(botToken, chatId, '⚠️ Please edit the receipt date using YYYY-MM-DD.');
          return new Response('OK', { status: 200 });
        }

        if (!merchant || merchant.length > 120) {
          await answerCallbackQuery(botToken, cq.id, 'Invalid merchant name.');
          await sendTelegramMessage(botToken, chatId, '⚠️ Merchant name must contain 1–120 characters.');
          return new Response('OK', { status: 200 });
        }

        const memo = [
          extracted.paymentMethod ? `Paid via ${extracted.paymentMethod}` : '',
          extracted.notes ?? '',
        ].filter(Boolean).join(' · ') || null;

        const { data: result, error: confirmErr } = await supabase.rpc(
          'confirm_telegram_receipt',
          {
            p_receipt_id: pending.id,
            p_user_id: linked.userId,
            p_telegram_user_id: tgUserId,
            p_wallet_id: null,
            p_category_id: typeof extracted.categoryId === 'string' && extracted.categoryId ? extracted.categoryId : null,
            p_merchant: merchant,
            p_amount: amount,
            p_date: dateStr,
            p_memo: memo,
            p_allow_negative: isOverdraftConfirm,
          },
        );

        if (confirmErr || !result?.success || !result?.transaction_id) {
          console.error('Atomic Telegram receipt confirmation failed:', confirmErr);

          const message = confirmErr?.message?.toLowerCase() ?? '';

          if (message.includes('negative balance') && !isOverdraftConfirm) {
            const { data: primaryWallet } = await supabase
              .from('wallets')
              .select('id, name, type, balance')
              .eq('user_id', linked.userId)
              .order('sort_order')
              .order('created_at')
              .limit(1)
              .maybeSingle();
            const currency = (profile?.currency as string) ?? 'INR';
            const currentBal = Number(primaryWallet?.balance ?? 0);
            const nextBal = Math.round((currentBal - amount) * 100) / 100;
            await answerCallbackQuery(botToken, cq.id, 'Negative balance confirmation required.');
            await sendTelegramMessage(
              botToken,
              chatId,
              `⚠️ <b>Negative balance warning</b>\nWallet <b>${escapeTelegramHtml(String(primaryWallet?.name ?? 'Primary wallet'))}</b> will drop from ${formatCurrency(currentBal, currency)} to <b>${formatCurrency(nextBal, currency)}</b>.\n\nDo you want to continue saving <b>${escapeTelegramHtml(merchant)}</b> (${formatCurrency(amount, currency)})?`,
              {
                inline_keyboard: [
                  [
                    { text: '⚠️ Confirm Overdraft', callback_data: `rcpt_overdraft:${pending.id}` },
                    { text: '❌ Cancel', callback_data: `rcpt_cancel:${pending.id}` },
                  ],
                ],
              },
            );
            return new Response('OK', { status: 200 });
          }

          if (message.includes('expired')) {
            await answerCallbackQuery(botToken, cq.id, 'Confirmation expired.');
            await sendTelegramMessage(botToken, chatId, '⏱️ This receipt confirmation expired. Please send the photo again.');
          } else if (message.includes('wallet')) {
            await answerCallbackQuery(botToken, cq.id, 'No valid wallet found.');
            await sendTelegramMessage(botToken, chatId, '⚠️ Please create or select a valid wallet before confirming.');
          } else if (message.includes('category')) {
            await answerCallbackQuery(botToken, cq.id, 'Invalid category.');
            await sendTelegramMessage(botToken, chatId, '⚠️ The receipt category is no longer valid. Please review it.');
          } else {
            await answerCallbackQuery(botToken, cq.id, 'Could not save receipt.');
            await sendTelegramMessage(botToken, chatId, '⚠️ Receipt could not be saved. Please try again.');
          }

          return new Response('OK', { status: 200 });
        }

        const transactionId = result.transaction_id;
        const currency = (profile?.currency as string) ?? 'INR';

        await answerCallbackQuery(
          botToken,
          cq.id,
          result.already_confirmed ? 'Already saved.' : 'Transaction saved!',
        );

        await sendTelegramMessage(
          botToken,
          chatId,
          `✅ <b>Saved to EXPENSA</b>\n${merchant}: ${formatCurrency(amount, currency)}\nRef: <code>${transactionId}</code>`,
        );

        if (!result.already_confirmed) {
          const alerts = await evaluateBudgetAlertsForUser(
            supabase,
            linked.userId,
            dateStr.slice(0, 7),
            currency,
          );

          for (const alert of alerts) {
            await sendTelegramMessage(botToken, chatId, alert);
          }
        }
        return new Response('OK', { status: 200 });
      }

      if (action === 'rcpt_cancel' && targetId) {
        const now = new Date().toISOString();
        const { data: cancelled } = await supabase
          .from('telegram_pending_receipts')
          .update({ status: 'cancelled' })
          .eq('id', targetId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('status', 'pending')
          .gt('expires_at', now)
          .select('id')
          .maybeSingle();

        if (!cancelled) {
          await answerCallbackQuery(botToken, cq.id, 'Receipt expired or unavailable.');
          return new Response('OK', { status: 200 });
        }

        await answerCallbackQuery(botToken, cq.id, 'Cancelled');
        await sendTelegramMessage(botToken, chatId, '❌ Receipt discarded.');
        return new Response('OK', { status: 200 });
      }

      if (action === 'rcpt_edit' && targetId) {
        const { data: receipt } = await supabase
          .from('telegram_pending_receipts')
          .select('id, status, expires_at')
          .eq('id', targetId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .maybeSingle();

        if (!receipt || receipt.status !== 'pending' || new Date(receipt.expires_at).getTime() <= Date.now()) {
          await answerCallbackQuery(botToken, cq.id, 'Receipt expired or unavailable.');
          return new Response('OK', { status: 200 });
        }

        await answerCallbackQuery(botToken, cq.id);
        await sendTelegramMessage(botToken, chatId, 'Select a field to edit:', {
          inline_keyboard: [
            [
              { text: 'Amount', callback_data: `rcpt_field:${targetId}:amount` },
              { text: 'Merchant', callback_data: `rcpt_field:${targetId}:merchant` },
              { text: 'Category', callback_data: `rcpt_field:${targetId}:category` },
            ],
            [
              { text: 'Date', callback_data: `rcpt_field:${targetId}:date` },
              { text: 'Payment', callback_data: `rcpt_field:${targetId}:payment` },
              { text: 'Notes', callback_data: `rcpt_field:${targetId}:notes` },
            ],
          ],
        });
        return new Response('OK', { status: 200 });
      }

      if (action === 'rcpt_field' && targetId && extra) {
        const allowedFields = ['amount', 'merchant', 'category', 'date', 'payment', 'notes'];
        if (!allowedFields.includes(extra)) {
          await answerCallbackQuery(botToken, cq.id, 'Invalid receipt field.');
          return new Response('OK', { status: 200 });
        }

        const { data: editing } = await supabase
          .from('telegram_pending_receipts')
          .update({ status: 'editing', editing_field: extra })
          .eq('id', targetId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('status', 'pending')
          .gt('expires_at', new Date().toISOString())
          .select('id')
          .maybeSingle();

        if (!editing) {
          await answerCallbackQuery(botToken, cq.id, 'Receipt expired or unavailable.');
          return new Response('OK', { status: 200 });
        }

        await answerCallbackQuery(botToken, cq.id);
        await sendTelegramMessage(
          botToken,
          chatId,
          `✏️ Reply with the new <b>${extra}</b>${extra === 'date' ? ' (YYYY-MM-DD)' : ''}:`,
        );
        return new Response('OK', { status: 200 });
      }
      if (action === 'act_confirm' && targetId) {
        const { data: act } = await supabase
          .from('telegram_pending_actions')
          .select('*')
          .eq('id', targetId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .maybeSingle();

        if (!act || new Date(act.expires_at).getTime() <= Date.now()) {
          await answerCallbackQuery(botToken, cq.id, 'Action expired.');
          return new Response('OK', { status: 200 });
        }

        if (!isPlainObjectPayload(act.payload)) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId);
          await answerCallbackQuery(botToken, cq.id, 'Invalid pending action.');
          return new Response('OK', { status: 200 });
        }

        const p = act.payload;
        if (act.action_type === 'disconnect') {
          await supabase.from('telegram_connections').delete().eq('user_id', linked.userId);
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId);
          await answerCallbackQuery(botToken, cq.id, 'Disconnected');
          await sendTelegramMessage(botToken, chatId, '🔌 Disconnected from EXPENSA.');
        } else if (act.action_type === 'add') {
          const { data: result, error: confirmError } = await supabase.rpc(
            'confirm_telegram_transaction',
            {
              p_action_id: act.id,
              p_user_id: linked.userId,
              p_telegram_user_id: tgUserId,
            },
          );

          if (confirmError || !result?.success) {
            console.error(
              'Telegram transaction confirmation failed:',
              confirmError,
            );

            const errMsg = confirmError?.message?.toLowerCase() ?? '';
            if (errMsg.includes('negative balance')) {
              const { data: profileRow } = await supabase
                .from('profiles')
                .select('currency')
                .eq('id', linked.userId)
                .maybeSingle();
              const txCurrency = (profileRow?.currency as string) ?? 'INR';
              const txType = parseTransactionType(p.type) ?? 'expense';
              const amountNum = Number(p.amount ?? 0);
              const desc = String(p.description ?? 'Expense');
              const walletId = typeof p.walletId === 'string' ? p.walletId : null;
              const { data: liveWallet } = walletId
                ? await supabase
                    .from('wallets')
                    .select('id, name, type, balance')
                    .eq('id', walletId)
                    .eq('user_id', linked.userId)
                    .maybeSingle()
                : { data: null };
              const negWarning = getTelegramNegativeBalanceWarning({
                txType,
                walletType: (liveWallet?.type as string | null) ?? null,
                walletBalance: (liveWallet?.balance as number | string | null) ?? null,
                amount: amountNum,
                currency: txCurrency,
              });
              await supabase
                .from('telegram_pending_actions')
                .update({
                  payload: { ...p, allowNegative: true },
                  expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
                })
                .eq('id', act.id)
                .eq('user_id', linked.userId)
                .eq('telegram_user_id', tgUserId);

              await answerCallbackQuery(botToken, cq.id, 'Negative balance confirmation required.');
              await sendTelegramMessage(
                botToken,
                chatId,
                `Please confirm overdraft:\n\n${formatTelegramTxSummary({
                  txType,
                  description: desc,
                  categoryName: typeof p.categoryName === 'string' ? p.categoryName : null,
                  walletName: String(liveWallet?.name ?? p.walletName ?? 'Wallet'),
                  amount: amountNum,
                  currency: txCurrency,
                })}${negWarning ?? '\n\n⚠️ <b>This transaction will create or increase a negative wallet balance.</b>'}`,
                {
                  inline_keyboard: [
                    [
                      { text: 'Confirm', callback_data: `act_confirm:${act.id}` },
                      { text: 'Cancel', callback_data: `act_cancel:${act.id}` },
                    ],
                  ],
                },
              );
              return new Response('OK', { status: 200 });
            }

            await answerCallbackQuery(
              botToken,
              cq.id,
              errMsg.includes('expired')
                ? 'Confirmation expired.'
                : 'Could not save. Please try again.',
            );

            await sendTelegramMessage(
              botToken,
              chatId,
              'Transaction was not saved. Please check your wallet and try again.',
            );

            return new Response('OK', { status: 200 });
          }

          const { data: profileRow } = await supabase
            .from('profiles')
            .select('currency')
            .eq('id', linked.userId)
            .maybeSingle();
          const txCurrency = (profileRow?.currency as string) ?? 'INR';
          const txType = result.type === 'income' ? 'income' : 'expense';
          const amountNum = Number(result.amount ?? p.amount ?? 0);
          const desc = String(p.description ?? (txType === 'income' ? 'Income' : 'Expense'));
          const categoryLabel = typeof p.categoryName === 'string' ? p.categoryName : null;
          const resolvedWalletId =
            typeof result.wallet_id === 'string'
              ? result.wallet_id
              : (typeof p.walletId === 'string' ? p.walletId : null);
          let walletLabel = typeof p.walletName === 'string' ? p.walletName : null;
          if (resolvedWalletId) {
            const { data: liveWallet } = await supabase
              .from('wallets')
              .select('name')
              .eq('id', resolvedWalletId)
              .eq('user_id', linked.userId)
              .maybeSingle();
            if (typeof liveWallet?.name === 'string' && liveWallet.name.trim()) {
              walletLabel = liveWallet.name;
            }
          }

          const undoToken = generateUndoToken();
          const undoExpiresAt = new Date(Date.now() + 30 * 1000).toISOString();
          const { error: undoInsertErr } = await supabase.from('telegram_undo_tokens').insert({
            undo_token: undoToken,
            user_id: linked.userId,
            telegram_user_id: tgUserId,
            transaction_id: result.transaction_id,
            wallet_id: result.wallet_id,
            type: txType,
            amount: amountNum,
            expires_at: undoExpiresAt,
          });

          await answerCallbackQuery(botToken, cq.id, 'Saved!');
          await sendTelegramMessage(
            botToken,
            chatId,
            `✅ ${txType === 'income' ? 'Income' : 'Expense'} saved successfully!\n\n${formatTelegramTxSummary({
              txType,
              description: desc,
              categoryName: categoryLabel,
              walletName: walletLabel,
              amount: amountNum,
              currency: txCurrency,
            })}`,
            undoInsertErr
              ? undefined
              : {
                  inline_keyboard: [
                    [{ text: '↩ Undo', callback_data: `tx_undo:${undoToken}` }],
                  ],
                },
          );
        } else if (act.action_type === 'delete' || act.action_type === 'edit') {
          const { data: result, error: actionError } = await supabase.rpc(
            'apply_telegram_transaction_action',
            {
              p_action_id: act.id,
              p_user_id: linked.userId,
              p_telegram_user_id: tgUserId,
            },
          );

          if (actionError || result?.success !== true) {
            console.error('Telegram transaction action failed:', actionError);

            await answerCallbackQuery(
              botToken,
              cq.id,
              actionError?.message?.toLowerCase().includes('expired')
                ? 'Action expired.'
                : 'Could not apply action. Please try again.',
            );

            await sendTelegramMessage(
              botToken,
              chatId,
              'Transaction was not changed. Please try again or check the transaction in EXPENSA.',
            );

            return new Response('OK', { status: 200 });
          }

          if (result.action === 'delete') {
            await answerCallbackQuery(botToken, cq.id, 'Deleted');
            await sendTelegramMessage(
              botToken,
              chatId,
              '🗑️ Transaction deleted and wallet balance updated.',
            );
          } else if (result.action === 'edit') {
            await answerCallbackQuery(botToken, cq.id, 'Updated!');
            await sendTelegramMessage(
              botToken,
              chatId,
              '✅ Transaction updated and wallet balance adjusted.',
            );
          } else {
            console.error('Unexpected Telegram action result:', result);
            await answerCallbackQuery(botToken, cq.id, 'Unexpected response.');
          }
        }
        return new Response('OK', { status: 200 });
      }

      if (action === 'act_cancel' && targetId) {
        await supabase
          .from('telegram_pending_actions')
          .delete()
          .eq('id', targetId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId);

        await answerCallbackQuery(botToken, cq.id, 'Cancelled');
        await sendTelegramMessage(botToken, chatId, 'Cancelled.');
        return new Response('OK', { status: 200 });
      }

      if (action === 'tx_cat_page' && targetId) {
        const page = parsePageNumber(extra);
        if (page === null) {
          await answerCallbackQuery(botToken, cq.id, 'Invalid category page.');
          return new Response('OK', { status: 200 });
        }

        const { data: act } = await supabase
          .from('telegram_pending_actions')
          .select('*')
          .eq('id', targetId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('action_type', 'add')
          .maybeSingle();

        if (!act || new Date(act.expires_at).getTime() <= Date.now()) {
          await answerCallbackQuery(botToken, cq.id, 'Session expired.');
          await sendTelegramMessage(botToken, chatId, '⏱️ This session expired. Send /add or /income to start again.');
          return new Response('OK', { status: 200 });
        }

        if (!isPlainObjectPayload(act.payload)) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await answerCallbackQuery(botToken, cq.id, 'Invalid pending action.');
          return new Response('OK', { status: 200 });
        }

        const p = act.payload;
        const txType = parseTransactionType(p.type);
        if (!txType) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await answerCallbackQuery(botToken, cq.id, 'Invalid transaction type.');
          return new Response('OK', { status: 200 });
        }
        const { data: cats } = await supabase
          .from('categories')
          .select('id, name')
          .eq('user_id', linked.userId)
          .eq('type', txType)
          .order('sort_order')
          .order('name');

        const { categories: uniqueCats, duplicateNames } = deduplicateCategories(
          (cats ?? []) as { id: string; name: string }[],
        );
        if (duplicateNames.length > 0) {
          console.warn('Duplicate category names detected for user', linked.userId, duplicateNames);
        }

        const pageAmount = typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount > 0 ? p.amount : null;
        const pageDesc = typeof p.description === 'string' && p.description.trim() ? p.description.trim() : null;
        const pagePrompt = pageDesc && pageAmount !== null
          ? `Choose ${txType === 'income' ? 'an income' : 'an expense'} category for <b>${escapeTelegramHtml(pageDesc)}</b> (${formatCurrency(pageAmount, currency)}):`
          : `Choose ${txType === 'income' ? 'an income' : 'an expense'} category:`;

        await answerCallbackQuery(botToken, cq.id);
        await sendTelegramMessage(
          botToken,
          chatId,
          pagePrompt,
          buildCategoryKeyboard(uniqueCats, act.id as string, page),
        );
        return new Response('OK', { status: 200 });
      }

     
      if (action === 'tx_cat' && targetId && extra) {
        const decodedActionId = decodeUuid(targetId);
        const decodedCategoryId = decodeUuid(extra);

        if (!decodedActionId || !decodedCategoryId) {
          await answerCallbackQuery(
            botToken,
            cq.id,
            'Invalid category selection.',
          );
          return new Response('OK', { status: 200 });
        }

        const { data: act, error: actionError } = await supabase
          .from('telegram_pending_actions')
          .select('*')
          .eq('id', decodedActionId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('action_type', 'add')
          .maybeSingle();

        if (actionError || !act || new Date(act.expires_at).getTime() <= Date.now()) {
          await answerCallbackQuery(botToken, cq.id, 'Session expired.');
          await sendTelegramMessage(
            botToken,
            chatId,
            'This session expired. Send /add or /income to start again.',
          );
          return new Response('OK', { status: 200 });
        }

        if (!isPlainObjectPayload(act.payload)) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await answerCallbackQuery(botToken, cq.id, 'Invalid pending action.');
          return new Response('OK', { status: 200 });
        }

        const p = act.payload;

        if (p.step !== 'awaiting_category') {
          await answerCallbackQuery(botToken, cq.id, 'Already selected.');
          return new Response('OK', { status: 200 });
        }

        const txType = parseTransactionType(p.type);
        if (!txType) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await answerCallbackQuery(botToken, cq.id, 'Invalid transaction type.');
          return new Response('OK', { status: 200 });
        }

        const { data: cat, error: categoryError } = await supabase
          .from('categories')
          .select('id, name, type')
          .eq('id', decodedCategoryId)
          .eq('user_id', linked.userId)
          .eq('type', txType)
          .maybeSingle();

        if (categoryError) {
          await answerCallbackQuery(botToken, cq.id, 'Could not verify category.');
          return new Response('OK', { status: 200 });
        }

        if (!cat) {
          const { data: freshCats } = await supabase
            .from('categories')
            .select('id, name')
            .eq('user_id', linked.userId)
            .eq('type', txType)
            .order('sort_order')
            .order('name');

          await answerCallbackQuery(botToken, cq.id, 'Category no longer available.');
          await sendTelegramMessage(
            botToken,
            chatId,
            `That category is no longer available. Choose ${txType === 'income' ? 'an income' : 'an expense'} category:`,
            buildCategoryKeyboard(
              (freshCats ?? []) as { id: string; name: string }[],
              act.id as string,
              0,
            ),
          );
          return new Response('OK', { status: 200 });
        }

        const { data: wallets, error: walletFetchError } = await supabase
          .from('wallets')
          .select('id, name')
          .eq('user_id', linked.userId)
          .order('sort_order')
          .order('name');

        if (walletFetchError || !wallets || wallets.length === 0) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', decodedActionId)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await answerCallbackQuery(botToken, cq.id, 'No wallet found.');
          await sendTelegramMessage(
            botToken,
            chatId,
            '⚠️ No wallet found. Create a wallet in EXPENSA before adding transactions.',
          );
          return new Response('OK', { status: 200 });
        }

        const preservedAmount = typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount > 0 ? p.amount : null;
        const preservedDesc = typeof p.description === 'string' && p.description.trim() ? p.description.trim() : String(cat.name);

        // Atomically advance only if the action is still awaiting_category.
        const { data: updatedAction, error: updateError } = await supabase
          .from('telegram_pending_actions')
          .update({
            payload: {
              step: 'awaiting_wallet',
              type: txType,
              categoryId: cat.id,
              categoryName: cat.name,
              description: preservedDesc,
              ...(preservedAmount !== null ? { amount: preservedAmount } : {}),
            },
            expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          })
          .eq('id', decodedActionId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('action_type', 'add')
          .contains('payload', { step: 'awaiting_category' })
          .gt('expires_at', new Date().toISOString())
          .select('id')
          .maybeSingle();

        if (updateError || !updatedAction) {
          await answerCallbackQuery(botToken, cq.id, 'Already selected or session expired.');
          return new Response('OK', { status: 200 });
        }

        await answerCallbackQuery(botToken, cq.id);
        await sendTelegramMessage(
          botToken,
          chatId,
          `Choose a wallet for <b>${escapeTelegramHtml(preservedDesc)}</b>${preservedAmount !== null ? ` (${formatCurrency(preservedAmount, currency)})` : ''}:`,
          buildWalletKeyboard(wallets as { id: string; name: string }[], act.id as string, 0),
        );
        return new Response('OK', { status: 200 });
      }

        

      if (action === 'tx_cat_other' && targetId) {
  const now = new Date().toISOString();

  const { data: act } = await supabase
    .from('telegram_pending_actions')
    .select('*')
    .eq('id', targetId)
    .eq('user_id', linked.userId)
    .eq('telegram_user_id', tgUserId)
    .eq('action_type', 'add')
    .gt('expires_at', now)
    .maybeSingle();

  if (!act) {
    await answerCallbackQuery(botToken, cq.id, 'Session expired.');
    await sendTelegramMessage(
      botToken,
      chatId,
      'This session expired. Send /add or /income to start again.',
    );
    return new Response('OK', { status: 200 });
  }

  if (!isPlainObjectPayload(act.payload)) {
    await supabase
      .from('telegram_pending_actions')
      .delete()
      .eq('id', act.id)
      .eq('user_id', linked.userId)
      .eq('telegram_user_id', tgUserId)
      .eq('action_type', 'add');
    await answerCallbackQuery(botToken, cq.id, 'Invalid pending action.');
    return new Response('OK', { status: 200 });
  }

  const p = act.payload;

  if (p.step !== 'awaiting_category') {
    await answerCallbackQuery(botToken, cq.id, 'Already selected.');
    return new Response('OK', { status: 200 });
  }

  const txType = parseTransactionType(p.type);
  if (!txType) {
    await supabase
      .from('telegram_pending_actions')
      .delete()
      .eq('id', act.id)
      .eq('user_id', linked.userId)
      .eq('telegram_user_id', tgUserId)
      .eq('action_type', 'add');
    await answerCallbackQuery(botToken, cq.id, 'Invalid transaction type.');
    return new Response('OK', { status: 200 });
  }

  const preservedAmount = typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount > 0 ? p.amount : null;
  const preservedDesc = typeof p.description === 'string' && p.description.trim() ? p.description.trim() : null;

  if (preservedAmount !== null && preservedDesc) {
    const { data: wallets } = await supabase
      .from('wallets')
      .select('id, name')
      .eq('user_id', linked.userId)
      .order('sort_order')
      .order('name');

    if (!wallets || wallets.length === 0) {
      await supabase
        .from('telegram_pending_actions')
        .delete()
        .eq('id', targetId)
        .eq('user_id', linked.userId)
        .eq('telegram_user_id', tgUserId)
        .eq('action_type', 'add');
      await answerCallbackQuery(botToken, cq.id, 'No wallet found.');
      await sendTelegramMessage(botToken, chatId, '⚠️ No wallet found. Create a wallet in EXPENSA before adding transactions.');
      return new Response('OK', { status: 200 });
    }

    const { data: updatedWalAction, error: walUpdateError } = await supabase
      .from('telegram_pending_actions')
      .update({
        payload: {
          step: 'awaiting_wallet',
          type: txType,
          categoryId: null,
          description: preservedDesc,
          amount: preservedAmount,
        },
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      })
      .eq('id', targetId)
      .eq('user_id', linked.userId)
      .eq('telegram_user_id', tgUserId)
      .eq('action_type', 'add')
      .contains('payload', { step: 'awaiting_category' })
      .gt('expires_at', now)
      .select('id')
      .maybeSingle();

    if (walUpdateError || !updatedWalAction) {
      await answerCallbackQuery(botToken, cq.id, 'Already selected or session expired.');
      return new Response('OK', { status: 200 });
    }

    await answerCallbackQuery(botToken, cq.id);
    await sendTelegramMessage(
      botToken,
      chatId,
      `Choose a wallet for <b>${escapeTelegramHtml(preservedDesc)}</b> (${formatCurrency(preservedAmount, currency)}):`,
      buildWalletKeyboard(wallets as { id: string; name: string }[], act.id as string, 0),
    );
    return new Response('OK', { status: 200 });
  }

  const { data: updatedAction, error: updateError } = await supabase
    .from('telegram_pending_actions')
    .update({
      payload: {
        step: 'awaiting_custom_desc',
        type: txType,
        categoryId: null,
      },
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    })
    .eq('id', targetId)
    .eq('user_id', linked.userId)
    .eq('telegram_user_id', tgUserId)
    .eq('action_type', 'add')
    .contains('payload', { step: 'awaiting_category' })
    .gt('expires_at', now)
    .select('id')
    .maybeSingle();

  if (updateError || !updatedAction) {
    await answerCallbackQuery(
      botToken,
      cq.id,
      'Already selected or session expired.',
    );
    return new Response('OK', { status: 200 });
  }

  await answerCallbackQuery(botToken, cq.id);
  await sendTelegramMessage(
    botToken,
    chatId,
    `Type a description for this ${txType}:`,
  );
  return new Response('OK', { status: 200 });
}

      if (action === 'tx_wal_page' && targetId) {
        const decodedActionId = decodeUuid(targetId);
        const page = parsePageNumber(extra);
        if (!decodedActionId || page === null) {
          await answerCallbackQuery(botToken, cq.id, 'Invalid wallet page.');
          return new Response('OK', { status: 200 });
        }

        const now = new Date().toISOString();
        const { data: act } = await supabase
          .from('telegram_pending_actions')
          .select('*')
          .eq('id', decodedActionId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('action_type', 'add')
          .gt('expires_at', now)
          .maybeSingle();

        if (!act) {
          await answerCallbackQuery(botToken, cq.id, 'Session expired.');
          await sendTelegramMessage(botToken, chatId, '⏱️ This session expired. Send /add or /income to start again.');
          return new Response('OK', { status: 200 });
        }

        if (!isPlainObjectPayload(act.payload)) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await answerCallbackQuery(botToken, cq.id, 'Invalid pending action.');
          return new Response('OK', { status: 200 });
        }

        const p = act.payload;
        if (p.step !== 'awaiting_wallet') {
          await answerCallbackQuery(botToken, cq.id, 'Session moved to next step.');
          return new Response('OK', { status: 200 });
        }

        const { data: wallets } = await supabase
          .from('wallets')
          .select('id, name')
          .eq('user_id', linked.userId)
          .order('sort_order')
          .order('name');

        if (!wallets || wallets.length === 0) {
          await answerCallbackQuery(botToken, cq.id, 'No wallet found.');
          await sendTelegramMessage(botToken, chatId, '⚠️ No wallet found. Create a wallet in EXPENSA first.');
          return new Response('OK', { status: 200 });
        }

        await answerCallbackQuery(botToken, cq.id);
        await sendTelegramMessage(
          botToken,
          chatId,
          `Choose a wallet for <b>${escapeTelegramHtml(String(p.description ?? 'transaction'))}</b>:`,
          buildWalletKeyboard(wallets as { id: string; name: string }[], act.id as string, page),
        );
        return new Response('OK', { status: 200 });
      }

      if (action === 'tx_wal' && targetId && extra) {
        const decodedActionId = decodeUuid(targetId);
        const decodedWalletId = decodeUuid(extra);

        if (!decodedActionId || !decodedWalletId) {
          await answerCallbackQuery(botToken, cq.id, 'Invalid wallet selection.');
          return new Response('OK', { status: 200 });
        }

        const now = new Date().toISOString();
        const { data: act, error: actionError } = await supabase
          .from('telegram_pending_actions')
          .select('*')
          .eq('id', decodedActionId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('action_type', 'add')
          .gt('expires_at', now)
          .maybeSingle();

        if (actionError || !act) {
          await answerCallbackQuery(botToken, cq.id, 'Session expired.');
          await sendTelegramMessage(botToken, chatId, '⏱️ This session expired. Send /add or /income to start again.');
          return new Response('OK', { status: 200 });
        }

        if (!isPlainObjectPayload(act.payload)) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await answerCallbackQuery(botToken, cq.id, 'Invalid pending action.');
          return new Response('OK', { status: 200 });
        }

        const p = act.payload;
        if (p.step !== 'awaiting_wallet') {
          await answerCallbackQuery(botToken, cq.id, 'Already selected.');
          return new Response('OK', { status: 200 });
        }

        const txType = parseTransactionType(p.type);
        if (!txType) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', act.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await answerCallbackQuery(botToken, cq.id, 'Invalid transaction type.');
          return new Response('OK', { status: 200 });
        }
        const { data: wallet, error: walletError } = await supabase
          .from('wallets')
          .select('id, name, type, balance')
          .eq('id', decodedWalletId)
          .eq('user_id', linked.userId)
          .maybeSingle();

        if (walletError) {
          await answerCallbackQuery(botToken, cq.id, 'Could not verify wallet.');
          return new Response('OK', { status: 200 });
        }

        if (!wallet) {
          const { data: freshWallets } = await supabase
            .from('wallets')
            .select('id, name')
            .eq('user_id', linked.userId)
            .order('sort_order')
            .order('name');

          if (!freshWallets || freshWallets.length === 0) {
            await supabase
              .from('telegram_pending_actions')
              .delete()
              .eq('id', decodedActionId)
              .eq('user_id', linked.userId)
              .eq('telegram_user_id', tgUserId)
              .eq('action_type', 'add');
            await answerCallbackQuery(botToken, cq.id, 'No wallet found.');
            await sendTelegramMessage(botToken, chatId, '⚠️ No wallet found. Create a wallet in EXPENSA first.');
            return new Response('OK', { status: 200 });
          }

          await answerCallbackQuery(botToken, cq.id, 'Wallet no longer available.');
          await sendTelegramMessage(
            botToken,
            chatId,
            '⚠️ That wallet is no longer available. Choose a wallet:',
            buildWalletKeyboard(freshWallets as { id: string; name: string }[], act.id as string, 0),
          );
          return new Response('OK', { status: 200 });
        }

        const categoryId = typeof p.categoryId === 'string' && p.categoryId ? p.categoryId : null;
        let description = String(p.description ?? (txType === 'income' ? 'Income' : 'Expense'));

        if (categoryId) {
          const { data: catCheck } = await supabase
            .from('categories')
            .select('id, name')
            .eq('id', categoryId)
            .eq('user_id', linked.userId)
            .eq('type', txType)
            .maybeSingle();

          if (!catCheck) {
            const { data: freshCats } = await supabase
              .from('categories')
              .select('id, name')
              .eq('user_id', linked.userId)
              .eq('type', txType)
              .order('sort_order')
              .order('name');

            const { data: resetCatAction, error: resetCatError } = await supabase
              .from('telegram_pending_actions')
              .update({
                payload: { step: 'awaiting_category', type: txType },
                expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
              })
              .eq('id', decodedActionId)
              .eq('user_id', linked.userId)
              .eq('telegram_user_id', tgUserId)
              .eq('action_type', 'add')
              .contains('payload', { step: 'awaiting_wallet' })
              .gt('expires_at', now)
              .select('id')
              .maybeSingle();

            if (resetCatError || !resetCatAction) {
              await answerCallbackQuery(botToken, cq.id, 'Session expired or already updated.');
              return new Response('OK', { status: 200 });
            }

            await answerCallbackQuery(botToken, cq.id, 'Category no longer available.');
            await sendTelegramMessage(
              botToken,
              chatId,
              '⚠️ The selected category was removed or changed. Please choose again:',
              buildCategoryKeyboard((freshCats ?? []) as { id: string; name: string }[], act.id as string, 0),
            );
            return new Response('OK', { status: 200 });
          }
          description = catCheck.name as string;
        }

        const inlineAmount = typeof p.amount === 'number' && Number.isFinite(p.amount) && p.amount > 0 ? p.amount : null;

        if (inlineAmount !== null) {
          const negWarning = getTelegramNegativeBalanceWarning({
            txType,
            walletType: wallet.type as string | null,
            walletBalance: wallet.balance as number | string | null,
            amount: inlineAmount,
            currency,
          });

          const { data: updatedAction, error: updateError } = await supabase
            .from('telegram_pending_actions')
            .update({
              payload: {
                step: 'awaiting_confirm',
                type: txType,
                amount: inlineAmount,
                description,
                categoryId,
                categoryName: typeof p.categoryName === 'string' ? p.categoryName : (categoryId ? description : null),
                walletId: wallet.id,
                walletName: wallet.name,
                allowNegative: Boolean(negWarning),
              },
              expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
            })
            .eq('id', decodedActionId)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add')
            .contains('payload', { step: 'awaiting_wallet' })
            .gt('expires_at', now)
            .select('id')
            .maybeSingle();

          if (updateError || !updatedAction) {
            await answerCallbackQuery(botToken, cq.id, 'Already selected or session expired.');
            return new Response('OK', { status: 200 });
          }

          const { data: prefRow } = await supabase
            .from('telegram_notification_preferences')
            .select('transaction_confirmation_enabled')
            .eq('user_id', linked.userId)
            .maybeSingle();
          const confirmEnabled = prefRow?.transaction_confirmation_enabled ?? true;

          if (!confirmEnabled && !negWarning) {
            const { data: instantRes, error: instantErr } = await supabase.rpc(
              'save_telegram_transaction_instant',
              {
                p_action_id: decodedActionId,
                p_user_id: linked.userId,
                p_telegram_user_id: tgUserId,
              },
            );
            if (instantErr || !instantRes?.success) {
              await answerCallbackQuery(botToken, cq.id, 'Could not confirm save.');
              await sendTelegramMessage(
                botToken,
                chatId,
                '⚠️ Could not confirm instant save. Please check /recent before retrying, or send /cancel to start over.',
              );
              return new Response('OK', { status: 200 });
            }
            await answerCallbackQuery(botToken, cq.id, 'Saved!');
            await sendTelegramMessage(
              botToken,
              chatId,
              `✅ ${txType === 'income' ? 'Income' : 'Expense'} saved successfully!\n\n<b>${escapeTelegramHtml(description)}</b> · ${formatCurrency(inlineAmount, currency)}\nWallet: <b>${escapeTelegramHtml(String(wallet.name))}</b>`,
              {
                inline_keyboard: [
                  [{ text: '↩ Undo', callback_data: `tx_undo:${instantRes.undo_token}` }],
                ],
              },
            );
            return new Response('OK', { status: 200 });
          }

          await answerCallbackQuery(botToken, cq.id);
          await sendTelegramMessage(
            botToken,
            chatId,
            `Confirm transaction:\n\n${formatTelegramTxSummary({
              txType,
              description,
              categoryName: typeof p.categoryName === 'string' ? p.categoryName : (categoryId ? description : null),
              walletName: String(wallet.name),
              amount: inlineAmount,
              currency,
            })}${negWarning ?? ''}`,
            {
              inline_keyboard: [
                [
                  { text: 'Confirm', callback_data: `act_confirm:${act.id}` },
                  { text: 'Cancel', callback_data: `act_cancel:${act.id}` },
                ],
              ],
            },
          );
          return new Response('OK', { status: 200 });
        }

        const { data: updatedAction, error: updateError } = await supabase
          .from('telegram_pending_actions')
          .update({
            payload: {
              step: 'awaiting_amount',
              type: txType,
              categoryId,
              categoryName: p.categoryName ?? null,
              description,
              walletId: wallet.id,
              walletName: wallet.name,
            },
            expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          })
          .eq('id', decodedActionId)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('action_type', 'add')
          .contains('payload', { step: 'awaiting_wallet' })
          .gt('expires_at', now)
          .select('id')
          .maybeSingle();

        if (updateError || !updatedAction) {
          await answerCallbackQuery(botToken, cq.id, 'Already selected or session expired.');
          return new Response('OK', { status: 200 });
        }

        await answerCallbackQuery(botToken, cq.id);
        await sendTelegramMessage(
          botToken,
          chatId,
          `Enter amount for <b>${escapeTelegramHtml(description)}</b> (${escapeTelegramHtml(String(wallet.name))}):`,
        );
        return new Response('OK', { status: 200 });
      }

      if (action === 'tx_undo' && targetId) {
        const { data: undoRes, error: undoErr } = await supabase.rpc('undo_telegram_transaction', {
          p_undo_token: targetId,
          p_user_id: linked.userId,
          p_telegram_user_id: tgUserId,
        });

        if (undoErr) {
          console.error('Telegram undo failed:', undoErr);
          await answerCallbackQuery(botToken, cq.id, 'Could not undo transaction.');
          await sendTelegramMessage(botToken, chatId, '⚠️ Unable to reverse transaction safely.');
          return new Response('OK', { status: 200 });
        }

        if (undoRes?.success) {
          await answerCallbackQuery(botToken, cq.id, 'Transaction reversed.');
          await sendTelegramMessage(
            botToken,
            chatId,
            '↩ Transaction reversed successfully.\nWallet balance restored.',
          );
          return new Response('OK', { status: 200 });
        }

        const msgText = String(undoRes?.message ?? 'Undo failed.');
        await answerCallbackQuery(botToken, cq.id, msgText);
        await sendTelegramMessage(botToken, chatId, msgText);
        return new Response('OK', { status: 200 });
      }

      await answerCallbackQuery(botToken, cq.id);
      return new Response('OK', { status: 200 });
    }

    // 3. Incoming Messages (Commands, Edits, or Photos)
    const msg = update.message;
    if (!msg || !msg.from) return new Response('OK', { status: 200 });

    const tgUserId = msg.from.id;
    const chatId = msg.chat.id;
    const text = (msg.text ?? '').trim();

    // Handle /start <token> for account linking
    if (text.startsWith('/start')) {
      const token = text.split(/\s+/)[1]?.trim();
      if (!token) {
        await sendTelegramMessage(
          botToken,
          chatId,
          '👋 <b>Welcome to EXPENSA AI Assistant!</b>\n\nSend receipt photos for instant AI extraction, track budgets, and query reports.\n\nTo link your account, open <b>EXPENSA -> Settings -> Telegram Assistant -> Connect Telegram</b>.',
        );
        return new Response('OK', { status: 200 });
      }

      const tokenHash = await sha256Hex(token);
      const { data: linkRow } = await supabase
        .from('telegram_link_tokens')
        .select('*')
        .eq('token_hash', tokenHash)
        .is('used_at', null)
        .maybeSingle();

      if (!linkRow || new Date(linkRow.expires_at).getTime() < Date.now()) {
        await sendTelegramMessage(
          botToken,
          chatId,
          '❌ Invalid or expired linking token. Please generate a new one in EXPENSA Settings.',
        );
        return new Response('OK', { status: 200 });
      }

      // Prevent one Telegram account from linking to multiple EXPENSA accounts
      const { data: existingTg } = await supabase
        .from('telegram_connections')
        .select('user_id')
        .eq('telegram_user_id', tgUserId)
        .maybeSingle();

      if (existingTg && existingTg.user_id !== linkRow.user_id) {
        await sendTelegramMessage(
          botToken,
          chatId,
          '⚠️ This Telegram account is already linked to another EXPENSA account. Disconnect it first.',
        );
        return new Response('OK', { status: 200 });
      }

      await supabase.from('telegram_connections').upsert(
        {
          user_id: linkRow.user_id,
          telegram_user_id: tgUserId,
          telegram_username: msg.from.username ?? null,
          telegram_first_name: msg.from.first_name ?? null,
          is_active: true,
          connected_at: new Date().toISOString(),
          last_interaction_at: new Date().toISOString(),
        },
        { onConflict: 'user_id' },
      );

      await supabase
        .from('telegram_link_tokens')
        .update({ used_at: new Date().toISOString() })
        .eq('id', linkRow.id);

      await sendTelegramMessage(
        botToken,
        chatId,
        '✅ <b>EXPENSA Linked!</b>\nSend a receipt photo anytime or type /help to see available commands.',
      );
      return new Response('OK', { status: 200 });
    }

    const linked = await resolveLinkedUser(supabase, tgUserId);
    if (!linked) {
      await sendTelegramMessage(
        botToken,
        chatId,
        '🔒 Your Telegram account is not linked. Open <b>EXPENSA -> Settings -> Telegram Assistant</b> to connect.',
      );
      return new Response('OK', { status: 200 });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('currency, timezone')
      .eq('id', linked.userId)
      .maybeSingle();
    const currency = (profile?.currency as 'INR' | 'USD' | 'EUR' | 'GBP') ?? 'INR';

    // Handle Receipt Photo Upload
    if (msg.photo && msg.photo.length > 0) {
      const { data: prefs } = await supabase
        .from('telegram_notification_preferences')
        .select('receipt_enabled')
        .eq('user_id', linked.userId)
        .maybeSingle();
      if (prefs && prefs.receipt_enabled === false) {
        await sendTelegramMessage(botToken, chatId, 'ℹ️ Receipt AI analysis is disabled in your EXPENSA Settings.');
        return new Response('OK', { status: 200 });
      }

      const largest = msg.photo[msg.photo.length - 1];
      const downloaded = await downloadTelegramFile(botToken, largest.file_id);
      if ('error' in downloaded) {
        await sendTelegramMessage(botToken, chatId, `❌ ${downloaded.error}`);
        return new Response('OK', { status: 200 });
      }

      const { data: cats } = await supabase
        .from('categories')
        .select('id, name, type')
        .eq('user_id', linked.userId)
        .eq('type', 'expense');
      const catRecords = (cats ?? []) as CategoryRecord[];
      const catNames = catRecords.map((c) => c.name);

      const extraction = await extractReceiptFromBase64(
        downloaded.base64,
        downloaded.mimeType,
        catNames,
        currency,
      );
      if (extraction.error || !extraction.data) {
        await sendTelegramMessage(botToken, chatId, `❌ ${extraction.error || 'Could not analyze receipt.'}`);
        return new Response('OK', { status: 200 });
      }

      const resolvedCat = await resolveOrCreateReceiptCategory(
        supabase,
        linked.userId,
        'expense',
        extraction.data,
        catRecords,
      );
      const enrichedData: ExtractedReceiptData = {
        ...extraction.data,
        suggestedCategory: resolvedCat.categoryName ?? extraction.data.suggestedCategory,
        categoryId: resolvedCat.categoryId,
        categoryName: resolvedCat.categoryName,
        categoryCreatedByAi: resolvedCat.createdByAi,
      };

      const idempotencyKey = `tg-${update.update_id ?? msg.message_id}`;
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

      const { data: pending } = await supabase
        .from('telegram_pending_receipts')
        .insert({
          user_id: linked.userId,
          telegram_user_id: tgUserId,
          source: 'telegram',
          extracted_data: enrichedData,
          uncertain_fields: enrichedData.uncertainFields,
          status: 'pending',
          idempotency_key: idempotencyKey,
          expires_at: expiresAt,
        })
        .select()
        .single();

      if (pending) {
        await sendTelegramMessage(
          botToken,
          chatId,
          formatReceiptPreview(enrichedData),
          receiptKeyboard(pending.id as string),
        );
      }
      return new Response('OK', { status: 200 });
    }

    // Handle active receipt field edit reply
    if (text && !text.startsWith('/')) {
      const { data: editingReceipt } = await supabase
        .from('telegram_pending_receipts')
        .select('*')
        .eq('user_id', linked.userId)
        .eq('telegram_user_id', tgUserId)
        .eq('status', 'editing')
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (editingReceipt && editingReceipt.editing_field) {
        const now = new Date().toISOString();

        if (new Date(editingReceipt.expires_at).getTime() <= Date.now()) {
          await supabase
            .from('telegram_pending_receipts')
            .update({ status: 'expired', editing_field: null })
            .eq('id', editingReceipt.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('status', 'editing');

          await sendTelegramMessage(botToken, chatId, '⌛ This receipt has expired. Please upload it again.');
          return new Response('OK', { status: 200 });
        }

        const d = { ...(editingReceipt.extracted_data as ExtractedReceiptData) };
        const field = editingReceipt.editing_field as string;
        const allowedFields = ['amount', 'merchant', 'category', 'date', 'payment', 'notes'];

        if (!allowedFields.includes(field)) {
          await sendTelegramMessage(botToken, chatId, '⚠️ Invalid receipt field. Please reopen receipt editing.');
          return new Response('OK', { status: 200 });
        }

        if (field === 'amount') {
          const value = text.trim();
          if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) {
            await sendTelegramMessage(botToken, chatId, '⚠️ Enter a positive amount with up to 2 decimal places.');
            return new Response('OK', { status: 200 });
          }
          const val = Number(value);
          if (!Number.isFinite(val) || val <= 0 || val > 999999999999.99) {
            await sendTelegramMessage(botToken, chatId, '⚠️ Amount is outside the allowed range.');
            return new Response('OK', { status: 200 });
          }
          d.amount = val;
        } else if (field === 'merchant') {
          const value = text.trim();
          if (!value || value.length > 120) {
            await sendTelegramMessage(botToken, chatId, '⚠️ Merchant must contain 1–120 characters.');
            return new Response('OK', { status: 200 });
          }
          d.merchant = value;
        } else if (field === 'category') {
          const value = text.trim();
          if (!value || value.length > 80) {
            await sendTelegramMessage(botToken, chatId, '⚠️ Category must contain 1–80 characters.');
            return new Response('OK', { status: 200 });
          }
          d.suggestedCategory = value;
        } else if (field === 'date') {
          const value = text.trim();
          const validFormat = /^\d{4}-\d{2}-\d{2}$/.test(value);
          const [year, month, day] = value.split('-').map(Number);
          const date = validFormat ? new Date(Date.UTC(year, month - 1, day)) : null;
          const validDate = !!date
            && date.getUTCFullYear() === year
            && date.getUTCMonth() === month - 1
            && date.getUTCDate() === day;

          if (!validDate) {
            await sendTelegramMessage(botToken, chatId, '⚠️ Enter a real calendar date as YYYY-MM-DD.');
            return new Response('OK', { status: 200 });
          }
          d.date = value;
        } else if (field === 'payment') {
          const value = text.trim();
          if (!value || value.length > 80) {
            await sendTelegramMessage(botToken, chatId, '⚠️ Payment method must contain 1–80 characters.');
            return new Response('OK', { status: 200 });
          }
          d.paymentMethod = value;
        } else if (field === 'notes') {
          const value = text.trim();
          if (value.length > 500) {
            await sendTelegramMessage(botToken, chatId, '⚠️ Notes cannot exceed 500 characters.');
            return new Response('OK', { status: 200 });
          }
          d.notes = value;
        }

        d.uncertainFields = Array.isArray(d.uncertainFields)
          ? d.uncertainFields.filter((f) => f !== field)
          : [];

        const { data: updatedReceipt } = await supabase
          .from('telegram_pending_receipts')
          .update({
            extracted_data: d,
            uncertain_fields: d.uncertainFields,
            status: 'pending',
            editing_field: null,
          })
          .eq('id', editingReceipt.id)
          .eq('user_id', linked.userId)
          .eq('telegram_user_id', tgUserId)
          .eq('status', 'editing')
          .gt('expires_at', now)
          .select('id')
          .maybeSingle();

        if (!updatedReceipt) {
          await sendTelegramMessage(botToken, chatId, '⌛ Receipt expired or changed. Please upload it again.');
          return new Response('OK', { status: 200 });
        }

        await sendTelegramMessage(
          botToken,
          chatId,
          formatReceiptPreview(d),
          receiptKeyboard(editingReceipt.id as string),
        );
        return new Response('OK', { status: 200 });
      }
      // Handle interactive /add or /income step replies (custom description or amount)
      const { data: activeAdd } = await supabase
        .from('telegram_pending_actions')
        .select('*')
        .eq('user_id', linked.userId)
        .eq('telegram_user_id', tgUserId)
        .eq('action_type', 'add')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (activeAdd) {
        if (new Date(activeAdd.expires_at).getTime() <= Date.now()) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', activeAdd.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await sendTelegramMessage(botToken, chatId, '⏱️ This transaction session expired. Send /add or /income to start again.');
          return new Response('OK', { status: 200 });
        }

        if (!isPlainObjectPayload(activeAdd.payload)) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', activeAdd.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await sendTelegramMessage(botToken, chatId, '⚠️ Invalid transaction state. Send /add or /income to start again.');
          return new Response('OK', { status: 200 });
        }

        const p = activeAdd.payload;
        const txType = parseTransactionType(p.type);
        if (!txType) {
          await supabase
            .from('telegram_pending_actions')
            .delete()
            .eq('id', activeAdd.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add');
          await sendTelegramMessage(botToken, chatId, '⚠️ Invalid transaction state. Send /add or /income to start again.');
          return new Response('OK', { status: 200 });
        }
        const currentNow = new Date().toISOString();

        if (p.step === 'awaiting_custom_desc') {
          const desc = text.slice(0, 120).trim();
          if (!desc) {
            await sendTelegramMessage(botToken, chatId, '⚠️ Please type a valid description.');
            return new Response('OK', { status: 200 });
          }

          const { data: wallets } = await supabase
            .from('wallets')
            .select('id, name')
            .eq('user_id', linked.userId)
            .order('sort_order')
            .order('name');

          if (!wallets || wallets.length === 0) {
            await supabase
              .from('telegram_pending_actions')
              .delete()
              .eq('id', activeAdd.id)
              .eq('user_id', linked.userId)
              .eq('telegram_user_id', tgUserId)
              .eq('action_type', 'add');
            await sendTelegramMessage(
              botToken,
              chatId,
              '⚠️ No wallet found. Create a wallet in EXPENSA before adding transactions.',
            );
            return new Response('OK', { status: 200 });
          }

          const { data: updatedDescAction, error: descUpdateError } = await supabase
            .from('telegram_pending_actions')
            .update({
              payload: { step: 'awaiting_wallet', type: txType, categoryId: null, description: desc },
              expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
            })
            .eq('id', activeAdd.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add')
            .contains('payload', { step: 'awaiting_custom_desc' })
            .gt('expires_at', currentNow)
            .select('id')
            .maybeSingle();

          if (descUpdateError || !updatedDescAction) {
            await sendTelegramMessage(botToken, chatId, '⏱️ Session expired or already updated. Send /add or /income to start again.');
            return new Response('OK', { status: 200 });
          }

          await sendTelegramMessage(
            botToken,
            chatId,
            `Choose a wallet for <b>${escapeTelegramHtml(desc)}</b>:`,
            buildWalletKeyboard(wallets as { id: string; name: string }[], activeAdd.id as string, 0),
          );
          return new Response('OK', { status: 200 });
        }

        if (p.step === 'awaiting_amount') {
          const parsedAmt = validateTransactionAmount(text);
          if (!parsedAmt.ok) {
            await sendTelegramMessage(botToken, chatId, `⚠️ ${parsedAmt.error}`);
            return new Response('OK', { status: 200 });
          }

          const categoryId = typeof p.categoryId === 'string' && p.categoryId ? p.categoryId : null;
          const walletId = typeof p.walletId === 'string' && p.walletId ? p.walletId : null;
          let description = String(p.description ?? (txType === 'income' ? 'Income' : 'Expense'));

          if (categoryId) {
            const { data: catCheck } = await supabase
              .from('categories')
              .select('id, name')
              .eq('id', categoryId)
              .eq('user_id', linked.userId)
              .eq('type', txType)
              .maybeSingle();
            if (!catCheck) {
              const { data: freshCats } = await supabase
                .from('categories')
                .select('id, name')
                .eq('user_id', linked.userId)
                .eq('type', txType)
                .order('sort_order')
                .order('name');
              const { data: resetCatAction, error: resetCatErr } = await supabase
                .from('telegram_pending_actions')
                .update({ payload: { step: 'awaiting_category', type: txType } })
                .eq('id', activeAdd.id)
                .eq('user_id', linked.userId)
                .eq('telegram_user_id', tgUserId)
                .eq('action_type', 'add')
                .contains('payload', { step: 'awaiting_amount' })
                .gt('expires_at', currentNow)
                .select('id')
                .maybeSingle();
              if (resetCatErr || !resetCatAction) {
                return new Response('OK', { status: 200 });
              }
              await sendTelegramMessage(
                botToken,
                chatId,
                '⚠️ The selected category was removed or changed. Please choose again:',
                buildCategoryKeyboard((freshCats ?? []) as { id: string; name: string }[], activeAdd.id as string, 0),
              );
              return new Response('OK', { status: 200 });
            }
            description = catCheck.name as string;
          }

          const { data: walletCheck } = walletId
            ? await supabase
                .from('wallets')
                .select('id, name, type, balance')
                .eq('id', walletId)
                .eq('user_id', linked.userId)
                .maybeSingle()
            : { data: null };

          if (!walletCheck) {
            const { data: freshWallets } = await supabase
              .from('wallets')
              .select('id, name')
              .eq('user_id', linked.userId)
              .order('sort_order')
              .order('name');
            if (!freshWallets || freshWallets.length === 0) {
              await supabase
                .from('telegram_pending_actions')
                .delete()
                .eq('id', activeAdd.id)
                .eq('user_id', linked.userId)
                .eq('telegram_user_id', tgUserId)
                .eq('action_type', 'add');
              await sendTelegramMessage(botToken, chatId, '⚠️ No wallet found. Create a wallet in EXPENSA first.');
              return new Response('OK', { status: 200 });
            }
            const { data: resetWalAction, error: resetWalErr } = await supabase
              .from('telegram_pending_actions')
              .update({
                payload: {
                  step: 'awaiting_wallet',
                  type: txType,
                  categoryId,
                  description,
                  amount: parsedAmt.amount,
                },
                expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
              })
              .eq('id', activeAdd.id)
              .eq('user_id', linked.userId)
              .eq('telegram_user_id', tgUserId)
              .eq('action_type', 'add')
              .contains('payload', { step: 'awaiting_amount' })
              .gt('expires_at', currentNow)
              .select('id')
              .maybeSingle();
            if (resetWalErr || !resetWalAction) {
              return new Response('OK', { status: 200 });
            }
            await sendTelegramMessage(
              botToken,
              chatId,
              '⚠️ The selected wallet is no longer available. Please choose a wallet:',
              buildWalletKeyboard(freshWallets as { id: string; name: string }[], activeAdd.id as string, 0),
            );
            return new Response('OK', { status: 200 });
          }

          const negWarning = getTelegramNegativeBalanceWarning({
            txType,
            walletType: walletCheck.type as string | null,
            walletBalance: walletCheck.balance as number | string | null,
            amount: parsedAmt.amount,
            currency,
          });

          const { data: updatedConfirmAction, error: confirmUpdateErr } = await supabase
            .from('telegram_pending_actions')
            .update({
              payload: {
                step: 'awaiting_confirm',
                type: txType,
                amount: parsedAmt.amount,
                description,
                categoryId,
                categoryName: typeof p.categoryName === 'string' ? p.categoryName : (categoryId ? description : null),
                walletId: walletCheck.id,
                walletName: walletCheck.name,
                allowNegative: Boolean(negWarning),
              },
              expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
            })
            .eq('id', activeAdd.id)
            .eq('user_id', linked.userId)
            .eq('telegram_user_id', tgUserId)
            .eq('action_type', 'add')
            .contains('payload', { step: 'awaiting_amount' })
            .gt('expires_at', currentNow)
            .select('id')
            .maybeSingle();

          if (confirmUpdateErr || !updatedConfirmAction) {
            await sendTelegramMessage(botToken, chatId, '⏱️ Session expired or already updated. Send /add or /income to start again.');
            return new Response('OK', { status: 200 });
          }

          const { data: prefRow } = await supabase
            .from('telegram_notification_preferences')
            .select('transaction_confirmation_enabled')
            .eq('user_id', linked.userId)
            .maybeSingle();
          const confirmEnabled = prefRow?.transaction_confirmation_enabled ?? true;

          if (!confirmEnabled && !negWarning) {
            const { data: instantRes, error: instantErr } = await supabase.rpc(
              'save_telegram_transaction_instant',
              {
                p_action_id: activeAdd.id,
                p_user_id: linked.userId,
                p_telegram_user_id: tgUserId,
              },
            );
            if (instantErr || !instantRes?.success) {
              await sendTelegramMessage(
                botToken,
                chatId,
                '⚠️ Could not confirm instant save. Please check /recent before retrying, or send /cancel to start over.',
              );
              return new Response('OK', { status: 200 });
            }
            await sendTelegramMessage(
              botToken,
              chatId,
              `✅ ${txType === 'income' ? 'Income' : 'Expense'} saved successfully!\n\n<b>${escapeTelegramHtml(description)}</b> · ${formatCurrency(parsedAmt.amount, currency)}\nWallet: <b>${escapeTelegramHtml(String(walletCheck.name))}</b>`,
              {
                inline_keyboard: [
                  [{ text: '↩ Undo', callback_data: `tx_undo:${instantRes.undo_token}` }],
                ],
              },
            );
            return new Response('OK', { status: 200 });
          }

          await sendTelegramMessage(
            botToken,
            chatId,
            `Confirm transaction:\n\n${formatTelegramTxSummary({
              txType,
              description,
              categoryName: typeof p.categoryName === 'string' ? p.categoryName : (categoryId ? description : null),
              walletName: String(walletCheck.name),
              amount: parsedAmt.amount,
              currency,
            })}${negWarning ?? ''}`,
            {
              inline_keyboard: [
                [
                  { text: 'Confirm', callback_data: `act_confirm:${activeAdd.id}` },
                  { text: 'Cancel', callback_data: `act_cancel:${activeAdd.id}` },
                ],
              ],
            },
          );
          return new Response('OK', { status: 200 });
        }
      }
    }

    // Command Router
    const [cmd, ...args] = text.split(/\s+/);

    if (cmd === '/help') {
      await sendTelegramMessage(
        botToken,
        chatId,
        [
          '🤖 <b>EXPENSA Bot Commands</b>',
          '/balance — Current wallet balances',
          '/today — Today’s expense summary',
          '/month — Current month income & expenses',
          '/budget — Budget utilization',
          '/recent — Recent transactions',
          '/category — Category spending summary',
          '/add amount category description — Add expense',
          '/income amount description — Add income',
          '/edit transaction_id amount description — Edit transaction',
          '/delete transaction_id — Delete transaction',
          '/cancel — Cancel pending action',
          '/disconnect — Disconnect Telegram',
          '\n📸 Or simply send any <b>receipt photo</b>!',
        ].join('\n'),
      );
    } else if (cmd === '/balance') {
      const { data: wallets } = await supabase
        .from('wallets')
        .select('name, balance')
        .eq('user_id', linked.userId)
        .order('sort_order');
      const total = (wallets ?? []).reduce((s, w) => s + Number(w.balance), 0);
      const list = (wallets ?? [])
        .map((w) => `• ${escapeTelegramHtml(String(w.name))}: ${formatCurrency(Number(w.balance), currency)}`)
        .join('\n');
      await sendTelegramMessage(
        botToken,
        chatId,
        `💰 <b>Total Balance: ${formatCurrency(total, currency)}</b>\n\n${list || 'No wallets found.'}`,
      );
    } else if (cmd === '/today') {
      const report = await buildDailyReport(
        supabase,
        linked.userId,
        currency,
        new Date().toISOString().slice(0, 10),
      );
      await sendTelegramMessage(botToken, chatId, report);
    } else if (cmd === '/month') {
      const report = await buildMonthlyReport(
        supabase,
        linked.userId,
        currency,
        new Date().toISOString().slice(0, 7),
      );
      await sendTelegramMessage(botToken, chatId, report);
    } else if (cmd === '/budget') {
      const monthKey = new Date().toISOString().slice(0, 7);
      const [{ data: budgets }, { data: cats }] = await Promise.all([
        supabase.from('budgets').select('category_id, amount').eq('user_id', linked.userId).eq('month_key', monthKey),
        supabase.from('categories').select('id, name').eq('user_id', linked.userId),
      ]);
      const catMap = new Map((cats ?? []).map((c) => [c.id as string, c.name as string]));
      const list = (budgets ?? [])
        .map((b) => `• ${catMap.get(b.category_id as string) ?? 'Budget'}: ${formatCurrency(Number(b.amount), currency)}`)
        .join('\n');
      await sendTelegramMessage(
        botToken,
        chatId,
        `📊 <b>Budgets (${monthKey})</b>\n\n${list || 'No budgets configured for this month.'}`,
      );
    } else if (cmd === '/recent') {
      const { data: txs } = await supabase
        .from('transactions')
        .select('id, type, amount, description, occurred_at')
        .eq('user_id', linked.userId)
        .eq('is_reversed', false)
        .order('occurred_at', { ascending: false })
        .limit(5);
      const list = (txs ?? [])
        .map(
          (t) =>
            `• ${String(t.occurred_at).slice(0, 10)} | ${t.description}: ${formatCurrency(Number(t.amount), currency)}\n  ID: <code>${t.id}</code>`,
        )
        .join('\n');
      await sendTelegramMessage(botToken, chatId, `🧾 <b>Recent Transactions</b>\n\n${list || 'No transactions found.'}`);
    } else if (cmd === '/category') {
      const monthKey = new Date().toISOString().slice(0, 7);
      const report = await buildMonthlyReport(supabase, linked.userId, currency, monthKey);
      await sendTelegramMessage(botToken, chatId, report);
    } else if (cmd === '/add' || cmd === '/income' || cmd === '/incom') {
      const isIncome = cmd === '/income' || cmd === '/incom';
      const txType = isIncome ? 'income' : 'expense';

      // Clear any stale pending add action to prevent duplicate interactions
      await supabase
        .from('telegram_pending_actions')
        .delete()
        .eq('user_id', linked.userId)
        .eq('telegram_user_id', tgUserId)
        .eq('action_type', 'add');

      // Fetch fresh user categories (all types for validation) and wallets
      const [{ data: allRawCategories }, { data: userWallets }] = await Promise.all([
        supabase
          .from('categories')
          .select('id, name, type')
          .eq('user_id', linked.userId)
          .order('sort_order')
          .order('name'),
        supabase
          .from('wallets')
          .select('id, name, type, balance')
          .eq('user_id', linked.userId)
          .order('sort_order')
          .order('name'),
      ]);

      const typedCategories = (allRawCategories ?? []) as TelegramTypedCategoryOption[];
      const scopedCategories = typedCategories.filter((c) => c.type === txType);
      const { categories: uniqueCats, duplicateNames } = deduplicateCategories(scopedCategories);
      if (duplicateNames.length > 0) {
        console.warn('Duplicate category names detected for user', linked.userId, duplicateNames);
      }

      const parsedCmd = parseTelegramTransactionCommand(
        txType,
        args,
        typedCategories,
        (userWallets ?? []) as { id: string; name: string }[],
      );

      if (parsedCmd.mode === 'error') {
        await sendTelegramMessage(
          botToken,
          chatId,
          `⚠️ ${escapeTelegramHtml(parsedCmd.error)}`,
        );
        return new Response('OK', { status: 200 });
      }

      if (parsedCmd.mode === 'interactive') {
        const { data: act, error: actionError } = await supabase
          .from('telegram_pending_actions')
          .insert({
            user_id: linked.userId,
            telegram_user_id: tgUserId,
            action_type: 'add',
            payload: { step: 'awaiting_category', type: txType },
            expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          })
          .select()
          .single();

        if (actionError) throw actionError;

        if (act) {
          await sendTelegramMessage(
            botToken,
            chatId,
            `Choose ${isIncome ? 'an income' : 'an expense'} category:`,
            buildCategoryKeyboard(uniqueCats, act.id as string, 0),
          );
        }
        return new Response('OK', { status: 200 });
      }

      if (parsedCmd.mode === 'direct_confirm') {
        const matchedWallet = (userWallets ?? []).find((w) => w.id === parsedCmd.wallet.id);
        const negWarning = getTelegramNegativeBalanceWarning({
          txType,
          walletType: (matchedWallet?.type as string | null) ?? null,
          walletBalance: (matchedWallet?.balance as number | string | null) ?? null,
          amount: parsedCmd.amount,
          currency,
        });
        const { data: act, error: actionError } = await supabase
          .from('telegram_pending_actions')
          .insert({
            user_id: linked.userId,
            telegram_user_id: tgUserId,
            action_type: 'add',
            payload: {
              step: 'awaiting_confirm',
              type: txType,
              amount: parsedCmd.amount,
              description: parsedCmd.description,
              categoryId: parsedCmd.category.id,
              categoryName: parsedCmd.category.name,
              walletId: parsedCmd.wallet.id,
              walletName: parsedCmd.wallet.name,
              allowNegative: Boolean(negWarning),
            },
            expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
          })
          .select()
          .single();

        if (actionError) throw actionError;

        if (act) {
          await sendTelegramMessage(
            botToken,
            chatId,
            `Confirm transaction:\n\n${formatTelegramTxSummary({
              txType,
              description: parsedCmd.description,
              categoryName: parsedCmd.category.name,
              walletName: parsedCmd.wallet.name,
              amount: parsedCmd.amount,
              currency,
            })}${negWarning ?? ''}`,
            {
              inline_keyboard: [
                [
                  { text: 'Confirm', callback_data: `act_confirm:${act.id}` },
                  { text: 'Cancel', callback_data: `act_cancel:${act.id}` },
                ],
              ],
            },
          );
        }
        return new Response('OK', { status: 200 });
      }

      // Shorthand flow: /add 43 tea, /income 5000 Freelance payment
      const { data: act, error: actionError } = await supabase
        .from('telegram_pending_actions')
        .insert({
          user_id: linked.userId,
          telegram_user_id: tgUserId,
          action_type: 'add',
          payload: {
            step: 'awaiting_category',
            type: txType,
            amount: parsedCmd.amount,
            description: parsedCmd.description,
          },
          expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        })
        .select()
        .single();

      if (actionError) throw actionError;

      if (act) {
        await sendTelegramMessage(
          botToken,
          chatId,
          `Choose ${isIncome ? 'an income' : 'an expense'} category for <b>${escapeTelegramHtml(parsedCmd.description)}</b> (${formatCurrency(parsedCmd.amount, currency)}):`,
          buildCategoryKeyboard(uniqueCats, act.id as string, 0),
        );
      }
    } else if (cmd === '/edit') {
      const txId = args[0];
      const newAmt = Number(args[1]);
      const newDesc = args.slice(2).join(' ');
      if (!txId || (!Number.isFinite(newAmt) && !newDesc)) {
        await sendTelegramMessage(botToken, chatId, 'Usage: <code>/edit &lt;transaction_id&gt; &lt;amount&gt; [description]</code>');
        return new Response('OK', { status: 200 });
      }
      const { data: tx } = await supabase
        .from('transactions')
        .select('*')
        .eq('id', txId)
        .eq('user_id', linked.userId)
        .maybeSingle();
      if (!tx) {
        await sendTelegramMessage(botToken, chatId, '❌ Transaction not found.');
        return new Response('OK', { status: 200 });
      }
      const { data: act } = await supabase
        .from('telegram_pending_actions')
        .insert({
          user_id: linked.userId,
          telegram_user_id: tgUserId,
          action_type: 'edit',
          payload: {
            transactionId: txId,
            amount: Number.isFinite(newAmt) && newAmt > 0 ? newAmt : undefined,
            description: newDesc || undefined,
          },
          expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        })
        .select()
        .single();
      if (act) {
        await sendTelegramMessage(
          botToken,
          chatId,
          `Confirm editing <b>${tx.description}</b>?`,
          {
            inline_keyboard: [
              [
                { text: '✅ Confirm Edit', callback_data: `act_confirm:${act.id}` },
                { text: '❌ Cancel', callback_data: `act_cancel:${act.id}` },
              ],
            ],
          },
        );
      }
    } else if (cmd === '/delete') {
      const txId = args[0];
      if (!txId) {
        await sendTelegramMessage(botToken, chatId, 'Usage: <code>/delete &lt;transaction_id&gt;</code>');
        return new Response('OK', { status: 200 });
      }
      const { data: tx } = await supabase
        .from('transactions')
        .select('id, description, amount')
        .eq('id', txId)
        .eq('user_id', linked.userId)
        .maybeSingle();
      if (!tx) {
        await sendTelegramMessage(botToken, chatId, '❌ Transaction not found.');
        return new Response('OK', { status: 200 });
      }
      const { data: act } = await supabase
        .from('telegram_pending_actions')
        .insert({
          user_id: linked.userId,
          telegram_user_id: tgUserId,
          action_type: 'delete',
          payload: { transactionId: tx.id },
          expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        })
        .select()
        .single();
      if (act) {
        await sendTelegramMessage(
          botToken,
          chatId,
          `⚠️ Delete <b>${tx.description}</b> (${formatCurrency(Number(tx.amount), currency)})?`,
          {
            inline_keyboard: [
              [
                { text: '🗑️ Confirm Delete', callback_data: `act_confirm:${act.id}` },
                { text: '❌ Cancel', callback_data: `act_cancel:${act.id}` },
              ],
            ],
          },
        );
      }
    } else if (cmd === '/cancel') {
      await supabase
        .from('telegram_pending_actions')
        .delete()
        .eq('user_id', linked.userId)
        .eq('telegram_user_id', tgUserId);
      await supabase
        .from('telegram_pending_receipts')
        .update({ status: 'cancelled' })
        .eq('user_id', linked.userId)
        .eq('telegram_user_id', tgUserId)
        .in('status', ['pending', 'editing']);
      await sendTelegramMessage(botToken, chatId, '❌ Active interactions cancelled.');
    } else if (cmd === '/disconnect') {
      const { data: act } = await supabase
        .from('telegram_pending_actions')
        .insert({
          user_id: linked.userId,
          telegram_user_id: tgUserId,
          action_type: 'disconnect',
          payload: {},
          expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        })
        .select()
        .single();
      if (act) {
        await sendTelegramMessage(
          botToken,
          chatId,
          '🔌 Disconnect this Telegram account from EXPENSA?',
          {
            inline_keyboard: [
              [
                { text: '🔌 Confirm Disconnect', callback_data: `act_confirm:${act.id}` },
                { text: '❌ Cancel', callback_data: `act_cancel:${act.id}` },
              ],
            ],
          },
        );
      }
    } else {
      await sendTelegramMessage(botToken, chatId, 'Type /help to see commands or send a receipt photo.');
    }

    return new Response('OK', { status: 200 });
  } catch (err) {
    console.error('Webhook error:', err);
    return new Response('OK', { status: 200 });
  }
});
