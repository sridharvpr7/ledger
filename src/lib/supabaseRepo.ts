import type {
  AppNotification,
  AppRoute,
  AssetLiability,
  Bill,
  Budget,
  Category,
  CurrencyCode,
  Goal,
  GoalTransaction,
  Investment,
  LedgerDataset,
  Loan,
  LoanTransaction,
  Profile,
  PushSubscriptionRecord,
  ReceiptScanRecord,
  ReminderDeliveryLog,
  Subscription,
  TelegramConnection,
  TelegramNotificationPreferences,
  ThemeMode,
  Transaction,
  UserReminder,
  Wallet,
} from '../types/ledger';
import type {
  InvestmentTrackingSettings,
  InvestmentTxRecord,
  WatchlistItem,
} from '../features/investments/types/market';
import { DEFAULT_EXPENSE_CATEGORIES, DEFAULT_INCOME_CATEGORIES } from '../data/defaultData';
import { detectUserTimezone } from './reminders';
import { acknowledgeOfflineMutation, enqueueOfflineMutation, isLegacyFinancialMutation, loadOfflineQueue, type OfflineMutation } from './syncEngine';
import { supabase } from './supabase';
import type { SavingChallenge } from './savingChallenges';
import { resolveUserMediaUrl, storageValueForMedia } from './mediaStorage';

export function newUuid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const inFlightDatasetFetches = new Map<string, Promise<LedgerDataset>>();

export async function fetchOrSeedUserDataset(
  userId: string,
  email: string,
  fullNameFallback: string,
): Promise<LedgerDataset> {
  if (!supabase) {
    throw new Error('Supabase client is not configured');
  }

  const existing = inFlightDatasetFetches.get(userId);
  if (existing) return existing;

  const task = fetchOrSeedUserDatasetImpl(userId, email, fullNameFallback).finally(() => {
    inFlightDatasetFetches.delete(userId);
  });
  inFlightDatasetFetches.set(userId, task);
  return task;
}

async function fetchOrSeedUserDatasetImpl(
  userId: string,
  email: string,
  fullNameFallback: string,
): Promise<LedgerDataset> {
  if (!supabase) {
    throw new Error('Supabase client is not configured');
  }

  const [
    profileRes,
    walletsRes,
    categoriesRes,
    txRes,
    budgetsRes,
    goalsRes,
    alRes,
    invRes,
    subsRes,
    billsRes,
    loansRes,
    notifRes,
    remindersRes,
    pushSubsRes,
    deliveryLogsRes,
    tgConnRes,
    tgPrefsRes,
    receiptScansRes,
    invSettingsRes,
    mfTxRes,
    stockTxRes,
    watchlistRes,
    goalTxRes,
    loanTxRes,
  ] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
    supabase.from('wallets').select('*').eq('user_id', userId).order('sort_order'),
    supabase.from('categories').select('*').eq('user_id', userId).order('sort_order'),
    supabase.from('transactions').select('*').eq('user_id', userId).order('occurred_at', { ascending: false }),
    supabase.from('budgets').select('*').eq('user_id', userId),
    supabase.from('goals').select('*').eq('user_id', userId),
    supabase.from('assets_liabilities').select('*').eq('user_id', userId),
    supabase.from('investments').select('*').eq('user_id', userId),
    supabase.from('subscriptions').select('*').eq('user_id', userId),
    supabase.from('bills').select('*').eq('user_id', userId).order('due_date'),
    supabase.from('loans').select('*').eq('user_id', userId),
    supabase.from('notifications').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
    supabase.from('user_reminders').select('*').eq('user_id', userId).order('due_date'),
    supabase.from('push_subscriptions').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
    supabase.from('reminder_delivery_logs').select('*').eq('user_id', userId).order('delivered_at', { ascending: false }).limit(50),
    supabase.from('telegram_connections').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('telegram_notification_preferences').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('telegram_pending_receipts').select('*').eq('user_id', userId).order('created_at', { ascending: false }).limit(30),
    supabase.from('investment_tracking_settings').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('user_mutual_fund_transactions').select('*').eq('user_id', userId).order('tx_date', { ascending: false }),
    supabase.from('user_stock_transactions').select('*').eq('user_id', userId).order('tx_date', { ascending: false }),
    supabase.from('user_stock_watchlists').select('*').eq('user_id', userId).order('created_at', { ascending: false }),
    supabase.from('goal_transactions').select('*').eq('user_id', userId).order('occurred_at', { ascending: false }),
    supabase.from('loan_transactions').select('*').eq('user_id', userId).order('occurred_at', { ascending: false }),
  ]);

  // A failed read must never be interpreted as an empty account.
  const failedRead = [profileRes, walletsRes, categoriesRes, txRes, budgetsRes, goalsRes,
    alRes, invRes, subsRes, billsRes, loansRes, notifRes, remindersRes, pushSubsRes,
    deliveryLogsRes, tgConnRes, tgPrefsRes, receiptScansRes, invSettingsRes,
    mfTxRes, stockTxRes, watchlistRes, goalTxRes, loanTxRes].find(result => result.error);
  if (failedRead?.error) throw new Error(failedRead.error.message);

  let profileRow = profileRes.data;
  const isNewProfile = !profileRow;
  if (!profileRow) {
    const insertProfile = {
      id: userId,
      full_name: fullNameFallback || 'User',
      account_label: 'Personal account',
      appearance: 'dark',
      currency: 'INR',
      first_day_of_week: 'sunday',
      startup_screen: 'overview',
      language: 'English',
      budget_warnings: true,
      bill_reminders: true,
      mask_amounts: false,
      pin_enabled: false,
      biometric_enabled: false,
    };
    const { data: created, error } = await supabase.from('profiles').upsert(insertProfile).select().single();
    if (error || !created) throw new Error(error?.message ?? 'Could not create profile');
    profileRow = created;
  }

  let walletRows = walletsRes.data ?? [];
  if (isNewProfile && walletRows.length === 0) {
    const defaultWallet = {
      id: newUuid(),
      user_id: userId,
      name: 'Cash',
      type: 'cash',
      currency: profileRow.currency ?? 'INR',
      balance: 0,
      color: '#44D9AA',
      icon: 'banknote',
      sort_order: 1,
    };
    const { data: createdWal, error } = await supabase.from('wallets').insert(defaultWallet).select();
    if (error || !createdWal?.length) throw new Error(error?.message ?? 'Could not create wallet');
    walletRows = createdWal;
  }

  // Only seed default categories once when a brand-new profile is created.
  // Never re-seed categories for existing users (even if they deleted all categories).
  let categoryRows = categoriesRes.data ?? [];
  if (isNewProfile && categoryRows.length === 0) {
    const seeds = [
      ...DEFAULT_EXPENSE_CATEGORIES.map((c) => ({
        id: newUuid(),
        user_id: userId,
        name: c.name,
        type: c.type,
        icon: c.icon,
        color: c.color,
        sort_order: c.sortOrder,
      })),
      ...DEFAULT_INCOME_CATEGORIES.map((c) => ({
        id: newUuid(),
        user_id: userId,
        name: c.name,
        type: c.type,
        icon: c.icon,
        color: c.color,
        sort_order: c.sortOrder,
      })),
    ];
    const { data: createdCats, error } = await supabase.from('categories').insert(seeds).select();
    if (error || !createdCats) throw new Error(error?.message ?? 'Could not create categories');
    categoryRows = createdCats;
  }

  const profile: Profile = {
    id: userId,
    fullName: profileRow.full_name ?? fullNameFallback,
    accountLabel: profileRow.account_label ?? 'Personal account',
    email,
    avatarUrl: await resolveUserMediaUrl(profileRow.avatar_url ?? undefined),
    appearance: (profileRow.appearance as ThemeMode) ?? 'dark',
    currency: (profileRow.currency as CurrencyCode) ?? 'INR',
    firstDayOfWeek: (profileRow.first_day_of_week as 'sunday' | 'monday') ?? 'sunday',
    startupScreen: (profileRow.startup_screen as AppRoute) ?? 'overview',
    language: profileRow.language ?? 'English',
    timezone: profileRow.timezone ?? detectUserTimezone(),
    budgetWarnings: Boolean(profileRow.budget_warnings),
    billReminders: Boolean(profileRow.bill_reminders),
    remindersEnabled: profileRow.reminders_enabled !== undefined ? Boolean(profileRow.reminders_enabled) : true,
    reminderSound: (profileRow.reminder_sound as Profile['reminderSound']) ?? 'default',
    pushNotificationsEnabled: Boolean(profileRow.push_notifications_enabled),
    maskAmounts: Boolean(profileRow.mask_amounts),
    pinEnabled: Boolean(profileRow.pin_enabled),
    pinHash: profileRow.pin_hash ?? undefined,
    biometricEnabled: Boolean(profileRow.biometric_enabled),
  };

  const wallets: Wallet[] = walletRows.map((w) => ({
    id: w.id,
    name: w.name,
    type: w.type,
    currency: w.currency,
    balance: Number(w.balance),
    ...(w.credit_limit !== null && w.credit_limit !== undefined
      ? { creditLimit: Number(w.credit_limit) }
      : {}),
    ...(w.statement_day !== null && w.statement_day !== undefined
      ? { statementDay: Number(w.statement_day) }
      : {}),
    ...(w.due_day !== null && w.due_day !== undefined ? { dueDay: Number(w.due_day) } : {}),
    color: w.color,
    icon: w.icon,
    sortOrder: Number(w.sort_order),
  }));

  const categories: Category[] = categoryRows.map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
    icon: c.icon,
    color: c.color,
    sortOrder: Number(c.sort_order),
    isAiCreated: Boolean(c.is_ai_created),
  }));

  const transactions: Transaction[] = (txRes.data ?? [])
    .filter((t) => !t.is_reversed)
    .map((t) => ({
    id: t.id,
    type: t.type,
    amount: Number(t.amount),
    description: t.description,
    categoryId: t.category_id ?? undefined,
    walletId: t.wallet_id,
    toWalletId: t.to_wallet_id ?? undefined,
    occurredAt: t.occurred_at,
    memo: t.memo ?? undefined,
    isRecurring: Boolean(t.is_recurring),
    recurringInterval: t.recurring_interval ?? undefined,
    receiptName: t.receipt_url ?? undefined,
    financialRecordId: t.financial_record_id ?? undefined,
    financialRecordKind: t.financial_record_kind === 'bill' || t.financial_record_kind === 'loan' || t.financial_record_kind === 'challenge'
      ? t.financial_record_kind : undefined,
  }));

  const budgets: Budget[] = (budgetsRes.data ?? []).map((b) => ({
    id: b.id,
    categoryId: b.category_id ?? undefined,
    isOverall: Boolean(b.is_overall),
    amount: Number(b.amount),
    monthKey: b.month_key,
    startDate: b.start_date ?? undefined,
    endDate: b.end_date ?? undefined,
  }));

  const savingChallenges = (goalsRes.data ?? []).filter(g => g.challenge_data)
    .map(g => g.challenge_data as SavingChallenge);
  const goals: Goal[] = await Promise.all((goalsRes.data ?? []).filter(g => !g.challenge_data).map(async (g) => ({
    id: g.id,
    name: g.name,
    icon: g.icon,
    color: g.color,
    targetAmount: Number(g.target_amount),
    currentAmount: Number(g.current_amount),
    targetDate: g.target_date ?? undefined,
    description: g.description ?? undefined,
    imageUrl: await resolveUserMediaUrl(g.image_url ?? undefined),
    appliedContributionIds: Object.keys(g.contribution_receipts ?? {}),
  })));

  const goalTransactions: GoalTransaction[] = (goalTxRes.data ?? []).map((gt) => ({
    id: gt.id,
    goalId: gt.goal_id,
    walletId: gt.wallet_id ?? undefined,
    type: gt.type,
    amount: Number(gt.amount),
    note: gt.note ?? undefined,
    previousBalance: Number(gt.previous_balance),
    newBalance: Number(gt.new_balance),
    occurredAt: gt.occurred_at,
  }));

  const assetsLiabilities: AssetLiability[] = (alRes.data ?? []).map((a) => ({
    id: a.id,
    name: a.name,
    kind: a.kind,
    category: a.category,
    value: Number(a.value),
    icon: a.icon,
  }));

  const investments: Investment[] = (invRes.data ?? []).map((i) => ({
    id: i.id,
    name: i.name,
    assetType: i.asset_type,
    investedAmount: Number(i.invested_amount),
    currentValue: Number(i.current_value),
    purchasedAt: i.purchased_at,
    notes: i.notes ?? undefined,
  }));

  const subscriptions: Subscription[] = (subsRes.data ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    amount: Number(s.amount),
    billingCycle: s.billing_cycle,
    nextRenewalDate: s.next_renewal_date,
    status: s.status,
    categoryId: s.category_id ?? undefined,
    walletId: s.wallet_id ?? undefined,
    icon: s.icon,
  }));

  const bills: Bill[] = (billsRes.data ?? []).map((b) => ({
    id: b.id,
    name: b.name,
    amount: Number(b.amount),
    dueDate: b.due_date,
    status: b.status,
    reminderDaysBefore: Number(b.reminder_days_before),
    categoryId: b.category_id ?? undefined,
    walletId: b.wallet_id ?? undefined,
    paidAt: b.paid_at ?? undefined,
  }));

  const loans: Loan[] = (loansRes.data ?? []).map((l) => ({
    id: l.id,
    name: l.name,
    counterparty: l.counterparty,
    direction: l.direction,
    totalAmount: Number(l.total_amount),
    remainingAmount: Number(l.remaining_amount),
    interestRate: l.interest_rate !== null && l.interest_rate !== undefined ? Number(l.interest_rate) : undefined,
    interestRatePeriod: l.interest_rate_period ?? undefined,
    calculationMethod: l.calculation_method ?? undefined,
    durationMonths: l.duration_months !== null && l.duration_months !== undefined ? Number(l.duration_months) : undefined,
    startDate: l.start_date ?? undefined,
    nextPaymentDate: l.next_payment_date ?? undefined,
    description: l.description ?? undefined,
    dueDate: l.due_date ?? undefined,
    walletId: l.wallet_id ?? undefined,
  }));

  const loanTransactions: LoanTransaction[] = (loanTxRes.data ?? []).map((lt) => ({
    id: lt.id,
    loanId: lt.loan_id,
    walletId: lt.wallet_id ?? undefined,
    txType: lt.tx_type,
    amount: Number(lt.amount),
    principalAmount: Number(lt.principal_amount),
    interestAmount: Number(lt.interest_amount),
    remainingBalance: Number(lt.remaining_balance),
    description: lt.description ?? undefined,
    occurredAt: lt.occurred_at,
  }));

  const notifications: AppNotification[] = (notifRes.data ?? []).map((n) => ({
    id: n.id,
    title: n.title,
    body: n.body,
    kind: n.kind,
    isRead: Boolean(n.is_read),
    actionRoute: (n.action_route as AppRoute) ?? undefined,
    dedupeKey: n.dedupe_key ?? undefined,
    entityId: n.entity_id ?? undefined,
    createdAt: n.created_at,
  }));

  const reminders: UserReminder[] = (remindersRes.data ?? []).map((r) => ({
    id: r.id,
    title: r.title,
    description: r.description ?? undefined,
    category: r.category,
    amount: r.amount !== null && r.amount !== undefined ? Number(r.amount) : undefined,
    dueDate: r.due_date,
    reminderTime: r.reminder_time,
    timezone: r.timezone,
    repeatFrequency: r.repeat_frequency,
    notifyPush: Boolean(r.notify_push),
    notifyInApp: Boolean(r.notify_in_app),
    isActive: Boolean(r.is_active),
    status: r.status,
    snoozedUntil: r.snoozed_until ?? undefined,
    lastNotifiedAt: r.last_notified_at ?? undefined,
    nextTriggerAt: r.next_trigger_at ?? undefined,
    completedAt: r.completed_at ?? undefined,
    updatedAt: r.updated_at ?? undefined,
  }));

  const pushSubscriptions: PushSubscriptionRecord[] = (pushSubsRes.data ?? []).map((s) => ({
    id: s.id,
    endpoint: s.endpoint,
    p256dh: s.p256dh,
    auth: s.auth,
    deviceLabel: s.device_label,
    userAgent: s.user_agent ?? undefined,
    isActive: Boolean(s.is_active),
    lastSeenAt: s.last_seen_at,
  }));

  const reminderDeliveryLogs: ReminderDeliveryLog[] = (deliveryLogsRes.data ?? []).map((l) => ({
    id: l.id,
    reminderId: l.reminder_id,
    scheduledFor: l.scheduled_for,
    channel: l.channel,
    status: l.status,
    errorMessage: l.error_message ?? undefined,
    deliveredAt: l.delivered_at,
  }));

  const telegramConnection: TelegramConnection | null = tgConnRes.data
    ? {
        id: tgConnRes.data.id,
        telegramUserId: Number(tgConnRes.data.telegram_user_id),
        telegramUsername: tgConnRes.data.telegram_username ?? undefined,
        telegramFirstName: tgConnRes.data.telegram_first_name ?? undefined,
        isActive: Boolean(tgConnRes.data.is_active),
        connectedAt: tgConnRes.data.connected_at,
        lastInteractionAt: tgConnRes.data.last_interaction_at ?? undefined,
      }
    : null;

  const telegramPreferences: TelegramNotificationPreferences = tgPrefsRes.data
    ? {
        receiptEnabled: Boolean(tgPrefsRes.data.receipt_enabled),
        dailyReportEnabled: Boolean(tgPrefsRes.data.daily_report_enabled),
        monthlyReportEnabled: Boolean(tgPrefsRes.data.monthly_report_enabled),
        budgetAlertsEnabled: Boolean(tgPrefsRes.data.budget_alerts_enabled),
        transactionEditingEnabled: Boolean(tgPrefsRes.data.transaction_editing_enabled),
        transactionConfirmationEnabled:
          tgPrefsRes.data.transaction_confirmation_enabled !== undefined
            ? Boolean(tgPrefsRes.data.transaction_confirmation_enabled)
            : true,
      }
    : {
        receiptEnabled: true,
        dailyReportEnabled: true,
        monthlyReportEnabled: true,
        budgetAlertsEnabled: true,
        transactionEditingEnabled: true,
        transactionConfirmationEnabled: true,
      };

  const receiptScans: ReceiptScanRecord[] = (receiptScansRes.data ?? []).map((r) => ({
    id: r.id,
    source: r.source,
    status: r.status,
    extracted: r.extracted_data,
    idempotencyKey: r.idempotency_key,
    transactionId: r.transaction_id ?? undefined,
    createdAt: r.created_at,
    expiresAt: r.expires_at ?? undefined,
  }));

  const investmentTracking: InvestmentTrackingSettings = invSettingsRes.data
    ? {
        mutualFundsEnabled: Boolean(invSettingsRes.data.mutual_funds_enabled),
        nseEnabled: Boolean(invSettingsRes.data.nse_enabled),
        bseEnabled: Boolean(invSettingsRes.data.bse_enabled),
      }
    : {
        mutualFundsEnabled: true,
        nseEnabled: false,
        bseEnabled: false,
      };

  const investmentTransactions: InvestmentTxRecord[] = [
    ...(mfTxRes.data ?? []).map((t) => ({
      id: t.id,
      assetClass: 'mutual_fund' as const,
      kind: t.tx_kind,
      name: t.scheme_name,
      symbolOrCode: t.scheme_code,
      units: Number(t.units),
      pricePerUnit: Number(t.nav),
      fees: Number(t.fees ?? 0),
      totalAmount: Number(t.total_amount),
      txDate: t.tx_date,
      notes: t.notes ?? undefined,
    })),
    ...(stockTxRes.data ?? []).map((t) => ({
      id: t.id,
      assetClass: 'stock' as const,
      kind: t.tx_kind,
      name: t.company_name,
      symbolOrCode: t.symbol,
      exchange: t.exchange,
      units: Number(t.quantity),
      pricePerUnit: Number(t.price),
      fees: Number(t.fees ?? 0),
      totalAmount: Number(t.total_amount),
      txDate: t.tx_date,
      notes: t.notes ?? undefined,
    })),
  ].sort((a, b) => b.txDate.localeCompare(a.txDate));

  const stockWatchlist: WatchlistItem[] = (watchlistRes.data ?? []).map((w) => ({
    id: w.id,
    symbol: w.symbol,
    name: w.company_name,
    exchange: w.exchange,
    addedAt: w.created_at,
  }));

  return {
    profile,
    wallets,
    categories,
    transactions,
    budgets,
    goals,
    goalTransactions,
    savingChallenges,
    assetsLiabilities,
    investments,
    subscriptions,
    bills,
    loans,
    loanTransactions,
    notifications,
    reminders,
    pushSubscriptions,
    reminderDeliveryLogs,
    telegramConnection,
    telegramPreferences,
    receiptScans,
    investmentTracking,
    investmentTransactions,
    stockWatchlist,
  };
}

const activeQueueFlushes = new Map<string, Promise<number>>();

export interface PendingTransactionReview {
  mutation: OfflineMutation;
  cloud: Record<string, unknown> | null;
}

export async function reviewPendingTransaction(userId: string): Promise<PendingTransactionReview> {
  if (!supabase) throw new Error('Cloud sync is unavailable');
  const mutation = loadOfflineQueue(userId)[0];
  if (mutation?.table !== 'ledger_transaction') throw new Error('The first pending change is not a transaction');
  const { data, error } = await supabase.from('transactions').select('*')
    .eq('id', mutation.payload.id).eq('user_id', userId).maybeSingle();
  if (error) throw new Error(error.message);
  return { mutation, cloud: data };
}

export async function resolvePendingTransaction(
  userId: string, review: PendingTransactionReview, choice: 'cloud' | 'local',
): Promise<void> {
  if (!navigator.locks) throw new Error('This browser cannot coordinate sync');
  await navigator.locks.request(`expensa-sync-${userId}`, async () => {
    const queue = loadOfflineQueue(userId);
    if (JSON.stringify(queue[0]) !== JSON.stringify(review.mutation)) {
      throw new Error('Pending changes changed. Review them again.');
    }
    const related = queue.filter(m => m.table === 'ledger_transaction' && m.payload.id === review.mutation.payload.id);
    // Retain the original operations even when the user chooses the cloud version.
    localStorage.setItem(`expensa_sync_archive_${userId}_${newUuid()}`,
      JSON.stringify({ archivedAt: new Date().toISOString(), choice, related, cloud: review.cloud }));
    if (choice === 'cloud') {
      related.forEach(m => acknowledgeOfflineMutation(userId, m));
    } else if (!review.cloud && review.mutation.operation === 'delete') {
      related.forEach(m => acknowledgeOfflineMutation(userId, m));
    } else {
      const { expected: _expected, ...mutation } = review.mutation;
      enqueueOfflineMutation(userId, { ...mutation, ...(review.cloud ? { expected: review.cloud } : {}) });
    }
  });
}

export function flushOfflineQueue(userId: string): Promise<number> {
  const active = activeQueueFlushes.get(userId);
  if (active) return active;
  if (!navigator.locks) {
    return Promise.reject(new Error('This browser cannot coordinate background sync. Pending changes are retained.'));
  }
  const flush = (async () => await navigator.locks.request(`expensa-sync-${userId}`, () => flushQueueSnapshot(userId)))()
    .finally(() => activeQueueFlushes.delete(userId));
  activeQueueFlushes.set(userId, flush);
  return flush;
}

async function flushQueueSnapshot(userId: string): Promise<number> {
  if (!supabase || !userId) return 0;
  let flushed = 0;
  while (true) {
    const item = loadOfflineQueue(userId)[0];
    if (!item) break;
    if (isLegacyFinancialMutation(userId, item)) {
      throw new Error('Legacy financial changes need reconciliation before sync. Pending changes are retained.');
    }
    try {
      let err: { message: string } | null = { message: 'Invalid queued operation' };
      if (item.table === 'goals' && item.operation === 'delete') {
        const res = await supabase.rpc('delete_empty_goal', { p_goal: item.payload.id, p_user: userId });
        err = res.error;
      } else if (item.table === 'goal_contribution') {
        const res = await supabase.rpc('apply_goal_contribution', {
          p_id: item.payload.id, p_user: userId, p_goal: item.payload.goal_id,
          p_wallet: item.payload.wallet_id ?? null, p_amount: item.payload.amount,
          ...(item.payload.allow_negative ? { p_allow_negative: true } : {}),
        });
        err = res.error;
      } else if (item.table === 'goals' && item.operation === 'upsert') {
        const res = await supabase.rpc('create_goal_record', { p_row: item.payload });
        err = res.error;
      } else if (item.table === 'financial_edit') {
        const res = await supabase.rpc('edit_financial_record', {
          p_kind: item.payload.kind, p_row: item.payload.row, p_expected: item.payload.expected,
        });
        err = res.error;
      } else if ((item.table === 'bills' || item.table === 'loans') && item.operation === 'delete') {
        const res = await supabase.rpc('delete_financial_record', {
          p_kind: item.table === 'bills' ? 'bill' : 'loan', p_expected: item.payload,
        });
        err = res.error;
      } else if ((item.table === 'bills' || item.table === 'loans') && item.operation === 'upsert') {
        const res = await supabase.rpc('create_financial_record', {
          p_kind: item.table === 'bills' ? 'bill' : 'loan', p_row: item.payload,
        });
        err = res.error;
      } else if (item.table === 'financial_payment') {
        const res = await supabase.rpc('apply_financial_payment', {
          p_kind: item.payload.kind, p_record_id: item.payload.record_id,
          p_transaction: item.payload.transaction,
        });
        err = res.error;
      } else if (item.table === 'ledger_transaction') {
        const res = await supabase.rpc('apply_ledger_transaction', {
          p_transaction: item.payload,
          p_delete: item.operation === 'delete',
          ...(item.expected ? { p_expected: item.expected } : {}),
        });
        err = res.error;
      } else if (item.operation === 'insert') {
        const res = await supabase.from(item.table).insert(item.payload);
        err = res.error;
      } else if (item.operation === 'upsert') {
        const res = await supabase
          .from(item.table)
          .upsert(item.payload, item.onConflict ? { onConflict: item.onConflict } : undefined);
        err = res.error;
      } else if (item.operation === 'update' && item.match) {
        let q = supabase.from(item.table).update(item.payload);
        for (const [k, v] of Object.entries(item.match)) q = q.eq(k, v);
        const res = await q;
        err = res.error;
      } else if (item.operation === 'delete' && item.match) {
        let q = supabase.from(item.table).delete();
        for (const [k, v] of Object.entries(item.match)) q = q.eq(k, v);
        const res = await q;
        err = res.error;
      }
      // Later writes may depend on this one.
      if (err) throw new Error(err.message);
      acknowledgeOfflineMutation(userId, item);
      flushed += 1;
    } catch (err) {
      throw err instanceof Error ? err : new Error('Could not sync pending changes');
    }
  }

  return flushed;
}

export async function runSupabaseSync(
  op: PromiseLike<{ error: { message: string } | null }>,
  onError: (msg: string) => void,
): Promise<void> {
  try {
    const { error } = await op;
    if (error) onError(error.message);
  } catch (err) {
    onError(err instanceof Error ? err.message : 'Network error');
  }
}

export function syncWalletBalance(userId: string, walletId: string, balance: number, onError: (msg: string) => void) {
  if (!supabase) return;
  void runSupabaseSync(
    supabase.from('wallets').update({ balance }).eq('id', walletId).eq('user_id', userId),
    onError,
  );
}

export function syncProfilePatch(userId: string, patch: Partial<Profile>, onError: (msg: string) => void) {
  if (!supabase) return;
  const row: Record<string, unknown> = {};
  if (patch.fullName !== undefined) row.full_name = patch.fullName;
  if (patch.accountLabel !== undefined) row.account_label = patch.accountLabel;
  if (patch.avatarUrl !== undefined) row.avatar_url = storageValueForMedia(patch.avatarUrl) ?? null;
  if (patch.appearance !== undefined) row.appearance = patch.appearance;
  if (patch.currency !== undefined) row.currency = patch.currency;
  if (patch.firstDayOfWeek !== undefined) row.first_day_of_week = patch.firstDayOfWeek;
  if (patch.startupScreen !== undefined) row.startup_screen = patch.startupScreen;
  if (patch.language !== undefined) row.language = patch.language;
  if (patch.timezone !== undefined) row.timezone = patch.timezone;
  if (patch.budgetWarnings !== undefined) row.budget_warnings = patch.budgetWarnings;
  if (patch.billReminders !== undefined) row.bill_reminders = patch.billReminders;
  if (patch.remindersEnabled !== undefined) row.reminders_enabled = patch.remindersEnabled;
  if (patch.reminderSound !== undefined) row.reminder_sound = patch.reminderSound;
  if (patch.pushNotificationsEnabled !== undefined) {
    row.push_notifications_enabled = patch.pushNotificationsEnabled;
  }
  if (patch.maskAmounts !== undefined) row.mask_amounts = patch.maskAmounts;
  if (patch.pinEnabled !== undefined) row.pin_enabled = patch.pinEnabled;
  if (patch.pinHash !== undefined) row.pin_hash = patch.pinHash ?? null;
  if (patch.biometricEnabled !== undefined) row.biometric_enabled = patch.biometricEnabled;
  if (Object.keys(row).length === 0) return;

  void runSupabaseSync(supabase.from('profiles').update(row).eq('id', userId), onError);
}
