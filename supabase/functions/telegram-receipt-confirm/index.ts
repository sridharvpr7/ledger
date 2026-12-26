// Supabase Edge Function: telegram-receipt-confirm
// Atomic receipt confirmation for Web and Android using migration 0009.

import { corsHeaders, createAdminClient } from '../_shared/telegram.ts';

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function validAmount(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (value <= 0 || value > 999999999999.99) return false;
  return Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabase = createAdminClient();
    const authHeader = req.headers.get('Authorization') ?? '';
    const jwt = authHeader.replace(/^Bearer\s+/i, '');

    const { data: userData, error: authErr } = await supabase.auth.getUser(jwt);

    if (authErr || !userData.user) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const userId = userData.user.id;

    const body = await req.json() as {
      pendingReceiptId?: string;
      overrides?: {
        merchant?: string;
        amount?: number;
        date?: string;
        categoryId?: string;
        walletId?: string;
        memo?: string;
        allowNegative?: boolean;
      };
    };

    if (!body.pendingReceiptId) {
      return jsonResponse({ error: 'Pending receipt ID is required.' }, 400);
    }

    const { data: pending, error: fetchErr } = await supabase
      .from('telegram_pending_receipts')
      .select('id, user_id, telegram_user_id, source, status, expires_at, extracted_data, transaction_id')
      .eq('id', body.pendingReceiptId)
      .eq('user_id', userId)
      .maybeSingle();

    if (fetchErr || !pending) {
      return jsonResponse({ error: 'Pending receipt not found.' }, 404);
    }

    // This endpoint is only for Web and Android receipts.
    // Telegram receipts must be confirmed by the Telegram webhook.
    if (
      pending.telegram_user_id !== null
      || !['web', 'android'].includes(pending.source)
    ) {
      return jsonResponse({ error: 'Receipt source is not valid for this endpoint.' }, 403);
    }

    if (pending.status === 'confirmed' && pending.transaction_id) {
      return jsonResponse({
        transactionId: pending.transaction_id,
        alreadyConfirmed: true,
      });
    }

    if (!['pending', 'editing'].includes(pending.status)) {
      return jsonResponse({ error: 'Receipt is no longer confirmable.' }, 409);
    }

    if (
      pending.expires_at
      && new Date(pending.expires_at).getTime() <= Date.now()
    ) {
      return jsonResponse({ error: 'Pending receipt confirmation expired.' }, 410);
    }

    const extracted = (pending.extracted_data ?? {}) as Record<string, unknown>;
    const amount = body.overrides?.amount ?? extracted.amount;

    if (!validAmount(amount)) {
      return jsonResponse({
        error: 'Amount must be positive, have at most 2 decimal places, and not exceed 999999999999.99.',
      }, 400);
    }

    const dateStr = String(
      body.overrides?.date ?? extracted.date ?? new Date().toISOString().slice(0, 10),
    );

    if (!validDate(dateStr)) {
      return jsonResponse({ error: 'Please provide a valid date in YYYY-MM-DD format.' }, 400);
    }

    const merchant = String(
      body.overrides?.merchant ?? extracted.merchant ?? 'Receipt Expense',
    ).trim();

    if (!merchant || merchant.length > 120) {
      return jsonResponse({ error: 'Merchant must contain 1 to 120 characters.' }, 400);
    }

    const memo = body.overrides?.memo?.trim()
      || [
        extracted.paymentMethod ? `Paid via ${String(extracted.paymentMethod)}` : '',
        extracted.notes ? String(extracted.notes) : '',
      ].filter(Boolean).join(' · ')
      || null;

    const { data: result, error: confirmErr } = await supabase.rpc(
      'confirm_telegram_receipt',
      {
        p_receipt_id: pending.id,
        p_user_id: userId,
        p_telegram_user_id: null,
        p_wallet_id: body.overrides?.walletId ?? null,
        p_category_id: body.overrides?.categoryId ?? null,
        p_merchant: merchant,
        p_amount: amount,
        p_date: dateStr,
        p_memo: memo,
        p_allow_negative: Boolean(body.overrides?.allowNegative),
      },
    );

    if (confirmErr || !result?.success || !result?.transaction_id) {
      console.error('Atomic receipt confirmation failed:', confirmErr);

      const message = confirmErr?.message?.toLowerCase() ?? '';

      if (message.includes('negative balance')) {
        return jsonResponse({
          error: 'Negative balance confirmation required.',
          code: 'NEGATIVE_BALANCE_CONFIRMATION_REQUIRED',
        }, 409);
      }

      if (message.includes('expired')) {
        return jsonResponse({ error: 'Pending receipt confirmation expired.' }, 410);
      }

      if (message.includes('wallet')) {
        return jsonResponse({ error: 'Wallet not found or is invalid.' }, 400);
      }

      if (message.includes('category')) {
        return jsonResponse({ error: 'Selected expense category is invalid.' }, 400);
      }

      return jsonResponse({
        error: 'Receipt could not be confirmed. Please refresh and try again.',
      }, 409);
    }

    return jsonResponse({
      transactionId: result.transaction_id,
      alreadyConfirmed: result.already_confirmed === true,
    });
  } catch (err) {
    console.error('Receipt confirmation error:', err);

    return jsonResponse({
      error: err instanceof Error ? err.message : 'Confirmation failed',
    }, 500);
  }
});
