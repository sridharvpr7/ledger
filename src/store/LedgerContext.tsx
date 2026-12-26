import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildNotificationRecord,
  getBudgetThresholdCrossed,
  getGoalMilestoneCrossed,
  hasDuplicateNotification,
  type NotificationDraft,
} from '../lib/notifications';
import { computeLoanRepaymentBreakdown } from '../lib/loanCalculator';
import { computeBudgetProgress, computeOverallBudgetProgress } from '../lib/finance';
import type {
  AppNotification,
  AppRoute,
  AssetLiability,
  Bill,
  Budget,
  Category,
  Goal,
  GoalTransaction,
  Investment,
  LedgerDataset,
  Loan,
  LoanTransaction,
  Profile,
  ReceiptScanRecord,
  Subscription,
  TelegramNotificationPreferences,
  Transaction,
  UserReminder,
  Wallet,
} from '../types/ledger';
import type {
  InvestmentTrackingSettings,
  InvestmentTxRecord,
  WatchlistItem,
} from '../features/investments/types/market';
import { createBlankUserData, createDemoDataset } from '../data/defaultData';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  fetchOrSeedUserDataset,
  flushOfflineQueue,
  newUuid,
  runSupabaseSync,
  syncProfilePatch,
} from '../lib/supabaseRepo';
import { parseLedgerBackupJSON } from '../lib/backup';
import { toMonthKey } from '../lib/format';
import {
  computeDeleteTransactionDeltas,
  computeTransactionWalletDeltas,
  evaluateNegativeBalanceImpact,
} from '../lib/balancePolicy';
import { applyChallengeAction, type ChallengeAction } from '../lib/savingChallenges';
import {
  buildWalletUpdatePayload,
  validateWalletInput,
  walletHasTransactions,
} from '../lib/walletValidation';
import {
  computeNextReminderSchedule,
  computeSnoozeUntil,
  computeTriggerTimestamp,
} from '../lib/reminders';
import { subscribeToWebPush, unsubscribeFromWebPush } from '../lib/pushNotifications';
import { storageValueForMedia } from '../lib/mediaStorage';
import { createPinVerifier, verifyPinVerifier } from '../lib/pinSecurity';
import {
  enqueueOfflineMutation,
  enqueueOfflineMutations,
  loadOfflineQueue,
  loadUserCache,
  mergeCloudWithPendingOffline,
  saveUserCache,
} from '../lib/syncEngine';

export type AuthScreenMode = 'welcome' | 'login' | 'signup' | 'forgot';
export type SessionMode = 'unauthenticated' | 'demo' | 'supabase';

interface LedgerContextValue {
  runSavingChallenge: (action: ChallengeAction) => Promise<void>;
  data: LedgerDataset;
  sessionMode: SessionMode;
  authScreen: AuthScreenMode;
  setAuthScreen: (screen: AuthScreenMode) => void;
  route: AppRoute;
  setRoute: (route: AppRoute) => void;
  selectedMonth: string;
  setSelectedMonth: (monthKey: string) => void;
  isLocked: boolean;
  unlockWithPin: (pin: string) => Promise<boolean>;
  unlockWithBiometrics: () => Promise<boolean>;
  loading: boolean;
  authRestoring: boolean;
  isOnline: boolean;
  oauthError: string | null;
  toast: { message: string; tone: 'success' | 'error' | 'info' } | null;
  showToast: (message: string, tone?: 'success' | 'error' | 'info') => void;
  clearToast: () => void;

  // Auth actions
  enterDemoMode: () => void;
  signIn: (email: string, password: string) => Promise<{ error?: string }>;
  signInWithGoogle: () => Promise<{ error?: string }>;
  signUp: (fullName: string, email: string, password: string) => Promise<{ error?: string }>;
  sendPasswordReset: (email: string) => Promise<{ error?: string }>;
  signOut: () => Promise<void>;

  // CRUD actions
  addTransaction: (tx: Omit<Transaction, 'id'>, options?: { allowNegative?: boolean }) => void;
  updateTransaction: (tx: Transaction, options?: { allowNegative?: boolean }) => void;
  deleteTransaction: (id: string, options?: { allowNegative?: boolean }) => void;
  transferBetweenWallets: (params: {
    fromWalletId: string;
    toWalletId: string;
    amount: number;
    description?: string;
    occurredAt?: string;
    allowNegative?: boolean;
  }) => { error?: string };

  addWallet: (wallet: Omit<Wallet, 'id' | 'sortOrder'>) => void;
  updateWallet: (wallet: Wallet) => Promise<{ error?: string }>;
  deleteWallet: (id: string) => void;

  upsertBudget: (budget: Omit<Budget, 'id'>) => void;
  upsertOverallBudget: (params: { amount: number; monthKey: string; startDate?: string; endDate?: string }) => void;
  updateBudget: (budget: Budget) => void;
  deleteBudget: (id: string) => void;

  addGoal: (goal: Omit<Goal, 'id'>) => void;
  updateGoal: (goal: Goal) => void;
  addMoneyToGoal: (goalId: string, amount: number, walletId?: string, options?: { allowNegative?: boolean; note?: string }) => void;
  deleteGoal: (id: string) => void;

  addAssetLiability: (item: Omit<AssetLiability, 'id'>) => void;
  deleteAssetLiability: (id: string) => void;

  addInvestment: (inv: Omit<Investment, 'id'>) => void;
  updateInvestmentValue: (id: string, currentValue: number) => void;
  deleteInvestment: (id: string) => void;

  addSubscription: (sub: Omit<Subscription, 'id'>) => void;
  updateSubscription: (sub: Subscription) => void;
  toggleSubscriptionStatus: (id: string) => void;
  deleteSubscription: (id: string) => void;

  addBill: (bill: Omit<Bill, 'id'>) => void;
  updateBill: (bill: Bill) => boolean;
  markBillPaid: (id: string, options?: { allowNegative?: boolean }) => void;
  deleteBill: (id: string) => void;

  addLoan: (loan: Omit<Loan, 'id'>) => void;
  updateLoan: (loan: Loan) => boolean;
  recordLoanRepayment: (loanId: string, amount: number, options?: { allowNegative?: boolean; description?: string }) => void;
  recordLoanAdjustment: (loanId: string, txType: 'interest' | 'adjustment', amount: number, description?: string) => void;
  deleteLoan: (id: string) => void;

  addCategory: (cat: Omit<Category, 'id' | 'sortOrder'>) => void;
  updateCategory: (id: string, patch: Partial<Pick<Category, 'name' | 'type' | 'icon' | 'color'>>) => void;
  reorderCategory: (id: string, direction: 'up' | 'down') => void;
  deleteCategory: (id: string) => void;
  refreshFromCloud: () => Promise<void>;

  pushNotification: (draft: NotificationDraft) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  deleteNotification: (id: string) => void;

  // Reminders & Push
  addReminder: (
    reminder: Omit<
      UserReminder,
      'id' | 'status' | 'nextTriggerAt' | 'lastNotifiedAt' | 'completedAt' | 'snoozedUntil'
    >,
  ) => void;
  updateReminder: (reminder: UserReminder) => void;
  deleteReminder: (id: string) => void;
  completeReminder: (id: string) => void;
  snoozeReminder: (id: string, minutes?: number) => void;
  dismissReminder: (id: string) => void;
  toggleReminderActive: (id: string) => void;
  enablePushOnDevice: () => Promise<{ error?: string }>;
  disablePushOnDevice: () => Promise<void>;
  removePushSubscription: (id: string) => void;

  // Telegram Assistant & Receipt Scanner
  createTelegramLinkToken: () => Promise<{
    token?: string;
    deepLink?: string;
    command?: string;
    expiresAt?: string;
    error?: string;
  }>;
  testTelegramConnection: () => Promise<{ error?: string }>;
  disconnectTelegram: () => Promise<{ error?: string }>;
  updateTelegramPreferences: (patch: Partial<TelegramNotificationPreferences>) => void;
  addReceiptScan: (scan: ReceiptScanRecord) => void;
  updateReceiptScanStatus: (
    id: string,
    status: ReceiptScanRecord['status'],
    transactionId?: string,
  ) => void;

  updateProfile: (patch: Partial<Profile>) => void;
  updateInvestmentTrackingSettings: (patch: Partial<InvestmentTrackingSettings>) => void;
  addInvestmentTransaction: (tx: Omit<InvestmentTxRecord, 'id'>) => void;
  addToWatchlist: (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => void;
  removeFromWatchlist: (id: string) => void;
  importBackupJSON: (raw: string) => void;
  resetDemoData: () => void;
}

const STORAGE_KEY_DEMO = 'ledger_demo_dataset_v1';
const STORAGE_KEY_SESSION = 'ledger_session_mode_v1';

const LedgerContext = createContext<LedgerContextValue | null>(null);

function makeId(_prefix: string): string {
  return newUuid();
}

function addMoney(balance: number, change: number): number {
  return (Math.round(balance * 100) + Math.round(change * 100)) / 100;
}

function validTransaction(tx: Omit<Transaction, 'id'>, wallets: Wallet[]): boolean {
  return Number.isFinite(tx.amount) && tx.amount > 0 && tx.amount <= 999999999999.99
    && Number(tx.amount.toFixed(2)) === tx.amount
    && wallets.some(w => w.id === tx.walletId)
    && (tx.type !== 'transfer' || (tx.toWalletId !== tx.walletId
      && wallets.some(w => w.id === tx.toWalletId)));
}

function transactionRow(tx: Transaction, userId: string, allowNegative = false) {
  return {
    id: tx.id, user_id: userId, type: tx.type, amount: tx.amount,
    description: tx.description, category_id: tx.categoryId ?? null,
    wallet_id: tx.walletId, to_wallet_id: tx.toWalletId ?? null,
    occurred_at: tx.occurredAt, memo: tx.memo ?? null,
    is_recurring: Boolean(tx.isRecurring), recurring_interval: tx.recurringInterval ?? null,
    receipt_url: tx.receiptName ?? null,
    ...(allowNegative ? { allow_negative: true } : {}),
  };
}

function queueTransactionChange(
  userId: string, tx: Transaction, operation: 'upsert' | 'delete',
  online: boolean, onError: (message: string) => void, previous?: Transaction, allowNegative = false,
) {
  try {
    const queuedAt = new Date().toISOString();
    const mutations: Parameters<typeof enqueueOfflineMutations>[1] = [{
      id: makeId('mutation'), table: 'ledger_transaction', operation,
      payload: transactionRow(tx, userId, allowNegative),
      ...(previous ? { expected: transactionRow(previous, userId) } : {}),
      queuedAt,
    }];
    enqueueOfflineMutations(userId, mutations);
    if (online) void flushOfflineQueue(userId).catch(err => onError(String(err)));
    return true;
  } catch (err) {
    onError('Could not save pending changes on this device: ' + String(err));
    return false;
  }
}

function queueFinancialMutation(
  userId: string, table: string, operation: 'upsert' | 'delete',
  payload: Record<string, unknown>, online: boolean, onError: (message: string) => void,
) {
  try {
    enqueueOfflineMutation(userId, {
      id: makeId('mutation'), table, operation, payload,
      ...(operation === 'delete' ? { match: { id: payload.id, user_id: userId } } : {}),
      queuedAt: new Date().toISOString(),
    });
    if (online) void flushOfflineQueue(userId).catch(err => onError(String(err)));
    return true;
  } catch (err) {
    onError('Could not save pending changes on this device: ' + String(err));
    return false;
  }
}

function billRow(bill: Bill, userId: string) {
  return { id: bill.id, user_id: userId, name: bill.name, amount: bill.amount,
    due_date: bill.dueDate, status: bill.status, reminder_days_before: bill.reminderDaysBefore,
    category_id: bill.categoryId ?? null, wallet_id: bill.walletId ?? null, paid_at: bill.paidAt ?? null };
}

function loanRow(loan: Loan, userId: string) {
  return {
    id: loan.id,
    user_id: userId,
    name: loan.name,
    counterparty: loan.counterparty,
    direction: loan.direction,
    total_amount: loan.totalAmount,
    remaining_amount: loan.remainingAmount,
    interest_rate: loan.interestRate ?? 0,
    interest_rate_period: loan.interestRatePeriod ?? 'annual',
    calculation_method: loan.calculationMethod ?? 'reducing_balance',
    duration_months: loan.durationMonths ?? null,
    start_date: loan.startDate ?? null,
    next_payment_date: loan.nextPaymentDate ?? null,
    description: loan.description ?? null,
    due_date: loan.dueDate ?? null,
    wallet_id: loan.walletId ?? null,
  };
}

export function LedgerProvider({ children }: { children: React.ReactNode }) {
  const [sessionMode, setSessionMode] = useState<SessionMode>(() => {
    const saved = localStorage.getItem(STORAGE_KEY_SESSION);
    if (saved === 'demo') return 'demo';
    return 'unauthenticated';
  });
  const [authScreen, setAuthScreen] = useState<AuthScreenMode>('welcome');
  const [data, setData] = useState<LedgerDataset>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_DEMO);
      if (saved) return JSON.parse(saved) as LedgerDataset;
    } catch {
      // ignore corrupted storage
    }
    return createDemoDataset();
  });
  const [route, setRoute] = useState<AppRoute>(() => {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('route') as AppRoute | null;
      if (param) return param;
    }
    return data.profile.startupScreen || 'overview';
  });
  const [selectedMonth, setSelectedMonth] = useState<string>(() => toMonthKey(new Date()));
  const [isLocked, setIsLocked] = useState<boolean>(() => Boolean(data.profile.pinEnabled));
  const [loading, setLoading] = useState<boolean>(false);
  const [authRestoring, setAuthRestoring] = useState<boolean>(() => Boolean(supabase));
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [oauthError, setOauthError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const pendingDeletedCategoryIdsRef = useRef<Set<string>>(new Set());

  const showToast = useCallback((message: string, tone: 'success' | 'error' | 'info' = 'success') => {
    setToast({ message, tone });
  }, []);

  const clearToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Apply theme to <html data-theme="...">
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', data.profile.appearance);
  }, [data.profile.appearance]);

  // Persist per-user cache for offline resilience (isolated by userId)
  useEffect(() => {
    if (sessionMode === 'demo') {
      try {
        localStorage.setItem(STORAGE_KEY_DEMO, JSON.stringify(data));
      } catch {
        // ignore quota errors
      }
    } else if (sessionMode === 'supabase' && data.profile.id) {
      saveUserCache(data.profile.id, data);
    }
  }, [data, sessionMode]);

  // Listen for Service Worker notification click navigation
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'EXPENSA_NAVIGATE' && event.data.route) {
        setRoute(event.data.route as AppRoute);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, []);

  // Track online/offline state and flush queued offline mutations upon reconnection
  useEffect(() => {
    const handleOnline = async () => {
      setIsOnline(true);
      if (sessionMode === 'supabase' && supabase && data.profile.id) {
        try {
          const flushed = await flushOfflineQueue(data.profile.id);
          if (flushed > 0) {
            showToast(`Synced ${flushed} offline change(s) to cloud`, 'success');
          }
          const remote = await fetchOrSeedUserDataset(
            data.profile.id,
            data.profile.email,
            data.profile.fullName,
          );
          setData((prev) => ({
            ...mergeCloudWithPendingOffline(remote, prev, loadOfflineQueue(data.profile.id)),
            profile: { ...remote.profile, authProvider: prev.profile.authProvider },
          }));
        } catch {
          // ignore transient reconnection error
        }
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      showToast('You are offline — changes will sync when reconnected', 'info');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [data.profile.email, data.profile.fullName, data.profile.id, sessionMode, showToast]);

  // Retry persisted writes after transient failures, with a bounded delay.
  useEffect(() => {
    if (sessionMode !== 'supabase' || !isOnline || !data.profile.id) return;
    let stopped = false;
    let delay = 15000;
    let timer: ReturnType<typeof setTimeout>;
    const retry = async () => {
      try {
        if (loadOfflineQueue(data.profile.id).length) await flushOfflineQueue(data.profile.id);
        delay = 15000;
      } catch {
        delay = Math.min(delay * 2, 300000);
      }
      if (!stopped) timer = setTimeout(retry, delay);
    };
    timer = setTimeout(retry, delay);
    return () => { stopped = true; clearTimeout(timer); };
  }, [sessionMode, isOnline, data.profile.id]);

  // Parse OAuth callback error params (e.g. cancelled Google login)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const searchParams = new URLSearchParams(window.location.search);
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const errCode = searchParams.get('error') || hashParams.get('error');
    const errDesc = searchParams.get('error_description') || hashParams.get('error_description');
    if (errCode || errDesc) {
      const msg =
        errCode === 'access_denied'
          ? 'Google sign-in was cancelled.'
          : errDesc || 'Authentication failed. Please try again.';
      setOauthError(msg);
      showToast(msg, 'error');
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [showToast]);

  // Check active Supabase session on mount and subscribe to auth changes
  useEffect(() => {
    if (!supabase) {
      setAuthRestoring(false);
      return;
    }
    let active = true;

    const hydrateUser = async (user: {
      id: string;
      email?: string;
      app_metadata?: Record<string, unknown>;
      user_metadata?: Record<string, unknown>;
    }) => {
      setSessionMode('supabase');
      setOauthError(null);
      const provider =
        user.app_metadata?.provider === 'google' ? ('google' as const) : ('email' as const);
      const fullNameFallback =
        (user.user_metadata?.full_name as string) ||
        (user.user_metadata?.name as string) ||
        'User';
      const avatarFromOAuth = user.user_metadata?.avatar_url as string | undefined;

      try {
        try {
          await flushOfflineQueue(user.id);
        } catch (err) {
          showToast('Pending changes could not sync: ' + String(err), 'error');
        }
        const remote = await fetchOrSeedUserDataset(
          user.id,
          user.email ?? '',
          fullNameFallback,
        );
        if (!active) return;
        const cached = loadUserCache(user.id);
        const pending = loadOfflineQueue(user.id);
        const merged = mergeCloudWithPendingOffline(remote, cached, pending);
        setData({
          ...merged,
          profile: {
            ...merged.profile,
            authProvider: provider,
            avatarUrl: merged.profile.avatarUrl ?? avatarFromOAuth,
          },
        });
        setRoute(merged.profile.startupScreen || 'overview');
        setIsLocked(Boolean(merged.profile.pinEnabled));
      } catch {
        const cached = loadUserCache(user.id);
        if (active && cached) {
          setData(cached);
          showToast('Offline — loaded cached workspace', 'info');
        } else if (active) {
          showToast('Offline or sync unavailable', 'error');
        }
      } finally {
        if (active) setAuthRestoring(false);
      }
    };

    supabase.auth.getSession().then(({ data: sessionRes }) => {
      if (!active) return;
      if (sessionRes.session?.user) {
        void hydrateUser(sessionRes.session.user);
      } else {
        setAuthRestoring(false);
      }
    });

    const { data: authSub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === 'SIGNED_OUT') {
        localStorage.removeItem(STORAGE_KEY_SESSION);
        setSessionMode('unauthenticated');
        setIsLocked(false);
        setData(createBlankUserData());
        setAuthScreen('welcome');
        setAuthRestoring(false);
      } else if ((event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') && session?.user) {
        void hydrateUser(session.user);
      }
    });

    return () => {
      active = false;
      authSub.subscription.unsubscribe();
    };
  }, [showToast]);

  // Multi-device Realtime synchronization when signed into Supabase
  useEffect(() => {
    if (sessionMode !== 'supabase' || !supabase || !data.profile.id) return;
    const userId = data.profile.id;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(async () => {
        try {
          const remote = await fetchOrSeedUserDataset(
            userId,
            data.profile.email,
            data.profile.fullName,
          );
          setData((prev) => {
            const merged = mergeCloudWithPendingOffline(remote, prev, loadOfflineQueue(userId));
            return {
              ...merged,
              categories: merged.categories.filter(
                (c) => !pendingDeletedCategoryIdsRef.current.has(c.id),
              ),
              profile: { ...remote.profile, authProvider: prev.profile.authProvider },
            };
          });
        } catch {
          // ignore transient realtime refresh errors
        }
      }, 350);
    };

    const client = supabase;
    const channel = client
      .channel(`expensa-sync-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'categories', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'transactions', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'wallets', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'user_reminders', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'budgets', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'goals', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'bills', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'telegram_connections', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'telegram_pending_receipts', filter: `user_id=eq.${userId}` },
        scheduleRefresh,
      )
      .subscribe();

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      void client.removeChannel(channel);
    };
  }, [data.profile.email, data.profile.fullName, data.profile.id, sessionMode]);

  const enterDemoMode = useCallback(() => {
    localStorage.setItem(STORAGE_KEY_SESSION, 'demo');
    setSessionMode('demo');
    setData(createDemoDataset());
    setRoute('overview');
    showToast('Exploring EXPENSA demo workspace', 'info');
  }, [showToast]);

  const signInWithGoogle = useCallback(async (): Promise<{ error?: string }> => {
    setOauthError(null);
    if (!isSupabaseConfigured || !supabase) {
      return {
        error:
          'Google OAuth requires Supabase configuration (VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY).',
      };
    }
    setLoading(true);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: typeof window !== 'undefined' ? window.location.origin : undefined,
        queryParams: {
          access_type: 'offline',
          prompt: 'select_account',
        },
      },
    });
    setLoading(false);
    if (error) {
      setOauthError(error.message);
      return { error: error.message };
    }
    return {};
  }, []);

  const signIn = useCallback(
    async (email: string, password: string): Promise<{ error?: string }> => {
      if (!email.trim() || !password.trim()) {
        return { error: 'Please enter both email and password.' };
      }
      if (!isSupabaseConfigured || !supabase) {
        // Local fallback auth if Supabase env vars are not yet configured
        localStorage.setItem(STORAGE_KEY_SESSION, 'demo');
        setSessionMode('demo');
        setData((prev) => ({
          ...prev,
          profile: { ...prev.profile, email: email.trim() },
        }));
        setRoute(data.profile.startupScreen || 'overview');
        showToast('Signed in (local workspace)', 'success');
        return {};
      }

      setLoading(true);
      const { data: authData, error } = await supabase.auth.signInWithPassword({ email, password });
      setLoading(false);
      if (error) return { error: error.message };

      if (authData.user) {
        setSessionMode('supabase');
        try {
          const remote = await fetchOrSeedUserDataset(
            authData.user.id,
            authData.user.email ?? email,
            (authData.user.user_metadata?.full_name as string) || 'User',
          );
          setData(remote);
          setRoute(remote.profile.startupScreen || 'overview');
          if (remote.profile.pinEnabled) setIsLocked(true);
        } catch {
          // fallback profile update
        }
        showToast('Welcome back to Ledger', 'success');
      }
      return {};
    },
    [showToast],
  );

  const signUp = useCallback(
    async (fullName: string, email: string, password: string): Promise<{ error?: string }> => {
      if (!fullName.trim() || !email.trim() || password.length < 6) {
        return { error: 'Enter your name, valid email, and a password of at least 6 characters.' };
      }
      if (!isSupabaseConfigured || !supabase) {
        const blank = createBlankUserData({ fullName: fullName.trim(), email: email.trim() });
        setData(blank);
        localStorage.setItem(STORAGE_KEY_SESSION, 'demo');
        setSessionMode('demo');
        setRoute(blank.profile.startupScreen || 'overview');
        showToast('Account created (local workspace)', 'success');
        return {};
      }

      setLoading(true);
      const { data: authData, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName.trim() } },
      });
      setLoading(false);
      if (error) return { error: error.message };

      if (authData.user) {
        setSessionMode('supabase');
        try {
          const remote = await fetchOrSeedUserDataset(
            authData.user.id,
            email.trim(),
            fullName.trim(),
          );
          setData(remote);
        } catch {
          const blank = createBlankUserData({
            id: authData.user.id,
            fullName: fullName.trim(),
            email: email.trim(),
          });
          setData(blank);
        }
        showToast('Account created! Welcome to Ledger.', 'success');
      }
      return {};
    },
    [showToast],
  );

  const sendPasswordReset = useCallback(
    async (email: string): Promise<{ error?: string }> => {
      if (!email.trim()) return { error: 'Enter your account email address.' };
      if (!isSupabaseConfigured || !supabase) {
        showToast('Password reset link simulated (configure Supabase for live emails).', 'info');
        return {};
      }
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
      if (error) return { error: error.message };
      showToast('Password reset email sent.', 'success');
      return {};
    },
    [showToast],
  );

  const signOut = useCallback(async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    localStorage.removeItem(STORAGE_KEY_SESSION);
    setIsLocked(false);
    setSessionMode('unauthenticated');
    setData(createBlankUserData());
    setAuthScreen('welcome');
    showToast('Signed out', 'info');
  }, [showToast]);

  const unlockWithPin = useCallback(async (pin: string) => {
    const storedVerifier = data.profile.pinHash;
    if (!storedVerifier) return false;
    try {
      const result = await verifyPinVerifier(pin, storedVerifier);
      if (!result.valid) return false;
      if (result.needsUpgrade) {
        const upgraded = await createPinVerifier(pin);
        setData((prev) => ({ ...prev, profile: { ...prev.profile, pinHash: upgraded } }));
        if (sessionMode === 'supabase' && supabase) {
          syncProfilePatch(data.profile.id, { pinHash: upgraded }, () => undefined);
        }
      }
      setIsLocked(false);
      return true;
    } catch {
      return false;
    }
  }, [data.profile.id, data.profile.pinHash, sessionMode]);

  const unlockWithBiometrics = useCallback(async () => {
    showToast('Passkey verification is not configured. Please enter your PIN.', 'error');
    return false;
  }, [showToast]);

  // Transactions
  const addTransaction = useCallback(
    (tx: Omit<Transaction, 'id'>, options?: { allowNegative?: boolean }) => {
      if (!validTransaction(tx, data.wallets)) {
        showToast('Enter a valid amount and select existing wallets.', 'error');
        return;
      }
      const impact = evaluateNegativeBalanceImpact(
        data.wallets,
        computeTransactionWalletDeltas(tx),
      );
      if (impact.requiresConfirmation && !options?.allowNegative) {
        showToast('Negative balance confirmation required.', 'error');
        return;
      }
      const id = makeId('tx');
      const updatedWallets = data.wallets.map((w) => {
        if (tx.type === 'income' && w.id === tx.walletId) {
          return { ...w, balance: addMoney(w.balance, tx.amount) };
        }
        if (tx.type === 'expense' && w.id === tx.walletId) {
          return { ...w, balance: addMoney(w.balance, -tx.amount) };
        }
        if (tx.type === 'transfer') {
          if (w.id === tx.walletId) return { ...w, balance: addMoney(w.balance, -tx.amount) };
          if (w.id === tx.toWalletId) return { ...w, balance: addMoney(w.balance, tx.amount) };
        }
        return w;
      });
      if (sessionMode === 'supabase' && supabase && !queueTransactionChange(data.profile.id, { ...tx, id }, 'upsert',
        isOnline, msg => showToast('Sync error: ' + msg, 'error'), undefined, Boolean(options?.allowNegative))) return;
      setData((prev) => ({
        ...prev,
        wallets: updatedWallets,
        transactions: [{ ...tx, id }, ...prev.transactions],
      }));
      showToast('Transaction added', 'success');
    },
    [data.profile.id, data.wallets, isOnline, sessionMode, showToast],
  );

  const updateTransaction = useCallback(
    (updated: Transaction, options?: { allowNegative?: boolean }) => {
      const old = data.transactions.find((t) => t.id === updated.id);
      if (old?.financialRecordId) {
        showToast('Linked payments cannot be edited until reversal is available.', 'error');
        return;
      }
      if (!old || !validTransaction(updated, data.wallets)) {
        showToast('Could not update this transaction. Check the amount and wallets.', 'error');
        return;
      }
      const impact = evaluateNegativeBalanceImpact(
        data.wallets,
        computeTransactionWalletDeltas(updated, old),
      );
      if (impact.requiresConfirmation && !options?.allowNegative) {
        showToast('Negative balance confirmation required.', 'error');
        return;
      }
      let updatedWallets = data.wallets;
      if (old) {
        updatedWallets = data.wallets.map((w) => {
          let bal = w.balance;
          if (old.type === 'income' && w.id === old.walletId) bal = addMoney(bal, -old.amount);
          if (old.type === 'expense' && w.id === old.walletId) bal = addMoney(bal, old.amount);
          if (old.type === 'transfer') {
            if (w.id === old.walletId) bal = addMoney(bal, old.amount);
            if (w.id === old.toWalletId) bal = addMoney(bal, -old.amount);
          }
          if (updated.type === 'income' && w.id === updated.walletId) bal = addMoney(bal, updated.amount);
          if (updated.type === 'expense' && w.id === updated.walletId) bal = addMoney(bal, -updated.amount);
          if (updated.type === 'transfer') {
            if (w.id === updated.walletId) bal = addMoney(bal, -updated.amount);
            if (w.id === updated.toWalletId) bal = addMoney(bal, updated.amount);
          }
          return { ...w, balance: bal };
        });
      }
      if (sessionMode === 'supabase' && supabase && !queueTransactionChange(data.profile.id, updated, 'upsert',
        isOnline, msg => showToast('Sync error: ' + msg, 'error'), old, Boolean(options?.allowNegative))) return;
      setData((prev) => ({
        ...prev,
        wallets: updatedWallets,
        transactions: prev.transactions.map((t) => (t.id === updated.id ? updated : t)),
      }));
      showToast('Transaction updated', 'success');
    },
    [data.profile.id, data.transactions, data.wallets, isOnline, sessionMode, showToast],
  );

  const deleteTransaction = useCallback(
    (id: string, options?: { allowNegative?: boolean }) => {
      const target = data.transactions.find((t) => t.id === id);
      if (!target) return;
      if (target.financialRecordId) {
        showToast('Linked payments cannot be deleted until reversal is available.', 'error');
        return;
      }
      const impact = evaluateNegativeBalanceImpact(
        data.wallets,
        computeDeleteTransactionDeltas(target),
      );
      if (impact.requiresConfirmation && !options?.allowNegative) {
        showToast('Negative balance confirmation required.', 'error');
        return;
      }
      const updatedWallets = data.wallets.map((w) => {
        if (target.type === 'income' && w.id === target.walletId) return { ...w, balance: addMoney(w.balance, -target.amount) };
        if (target.type === 'expense' && w.id === target.walletId) return { ...w, balance: addMoney(w.balance, target.amount) };
        if (target.type === 'transfer') {
          if (w.id === target.walletId) return { ...w, balance: addMoney(w.balance, target.amount) };
          if (w.id === target.toWalletId) return { ...w, balance: addMoney(w.balance, -target.amount) };
        }
        return w;
      });
      if (sessionMode === 'supabase' && supabase && !queueTransactionChange(data.profile.id, target, 'delete',
        isOnline, msg => showToast('Sync error: ' + msg, 'error'), target, Boolean(options?.allowNegative))) return;
      setData((prev) => ({
        ...prev,
        wallets: updatedWallets,
        transactions: prev.transactions.filter((t) => t.id !== id),
      }));
      showToast('Transaction deleted', 'info');
    },
    [data.profile.id, data.transactions, data.wallets, isOnline, sessionMode, showToast],
  );

  const transferBetweenWallets = useCallback(
    ({
      fromWalletId,
      toWalletId,
      amount,
      description = 'Wallet transfer',
      occurredAt = new Date().toISOString(),
      allowNegative = false,
    }: {
      fromWalletId: string;
      toWalletId: string;
      amount: number;
      description?: string;
      occurredAt?: string;
      allowNegative?: boolean;
    }): { error?: string } => {
      if (amount <= 0) return { error: 'Enter an amount greater than zero.' };
      if (fromWalletId === toWalletId) return { error: 'Source and destination wallets must be different.' };

      if (!data.wallets.some(w => w.id === fromWalletId) || !data.wallets.some(w => w.id === toWalletId)) {
        return { error: 'Select two existing wallets.' };
      }
      if (!Number.isFinite(amount)) return { error: 'Enter a valid amount.' };

      addTransaction(
        {
          type: 'transfer',
          amount,
          description,
          walletId: fromWalletId,
          toWalletId,
          occurredAt,
        },
        { allowNegative },
      );
      return {};
    },
    [addTransaction, data.profile.id, data.wallets, isOnline, sessionMode, showToast],
  );

  // Wallets
  const addWallet = useCallback(
    (wallet: Omit<Wallet, 'id' | 'sortOrder'>) => {
      const id = makeId('wal');
      const sortOrder = data.wallets.length + 1;
      setData((prev) => ({
        ...prev,
        wallets: [...prev.wallets, { ...wallet, id, sortOrder }],
      }));
      showToast(`Wallet "${wallet.name}" added`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        try {
          enqueueOfflineMutation(data.profile.id, {
            id: makeId('mutation'), table: 'wallets', operation: 'upsert',
            payload: {
            id,
            user_id: data.profile.id,
            name: wallet.name,
            type: wallet.type,
            currency: wallet.currency,
            balance: wallet.balance,
            ...(wallet.creditLimit !== undefined ? { credit_limit: wallet.creditLimit } : {}),
            ...(wallet.statementDay !== undefined ? { statement_day: wallet.statementDay } : {}),
            ...(wallet.dueDay !== undefined ? { due_day: wallet.dueDay } : {}),
            color: wallet.color,
            icon: wallet.icon,
            sort_order: sortOrder,
            }, queuedAt: new Date().toISOString(),
          });
          if (isOnline) void flushOfflineQueue(data.profile.id).catch(err => showToast(String(err), 'error'));
        } catch (err) {
          showToast('Could not save pending wallet: ' + String(err), 'error');
        }
      }
    },
    [data.profile.id, data.wallets.length, sessionMode, showToast],
  );

  const updateWallet = useCallback(
    async (wallet: Wallet): Promise<{ error?: string }> => {
      const existing = data.wallets.find((w) => w.id === wallet.id);
      if (!existing) {
        const msg = 'Wallet not found or no longer accessible.';
        showToast(msg, 'error');
        return { error: msg };
      }
      if (data.savingChallenges?.some(c => c.walletId === wallet.id && c.currency !== wallet.currency)) {
        const error = 'A challenge savings wallet must keep its original currency.';
        showToast(error, 'error');
        return { error };
      }

      const hasTransactions = walletHasTransactions(wallet.id, data.transactions);
      const validation = validateWalletInput({
        walletId: wallet.id,
        name: wallet.name,
        type: wallet.type,
        icon: wallet.icon,
        color: wallet.color,
        balanceInput: wallet.balance,
        creditLimitInput: wallet.type === 'credit_card' ? wallet.creditLimit : undefined,
        statementDayInput: wallet.type === 'credit_card' ? wallet.statementDay : undefined,
        dueDayInput: wallet.type === 'credit_card' ? wallet.dueDay : undefined,
        allowBalanceEdit: !hasTransactions,
        existingWallets: data.wallets,
      });

      if (!validation.ok) {
        showToast(validation.error, 'error');
        return { error: validation.error };
      }

      const nextWallet: Wallet = {
        ...existing,
        id: existing.id,
        currency: existing.currency,
        sortOrder: existing.sortOrder,
        name: validation.normalizedName,
        type: validation.type,
        icon: validation.icon,
        color: validation.color,
        balance: hasTransactions ? existing.balance : (validation.balance ?? existing.balance),
        creditLimit: validation.type === 'credit_card' ? validation.creditLimit : undefined,
        statementDay: validation.type === 'credit_card' ? validation.statementDay : undefined,
        dueDay: validation.type === 'credit_card' ? validation.dueDay : undefined,
      };

      const payload = buildWalletUpdatePayload(nextWallet, hasTransactions);

      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        if (!userId) {
          const msg = 'You must be signed in to update a wallet.';
          showToast(msg, 'error');
          return { error: msg };
        }

        if (!isOnline) {
          setData((prev) => ({
            ...prev,
            wallets: prev.wallets.map((w) => (w.id === existing.id ? nextWallet : w)),
          }));
          enqueueOfflineMutation(userId, {
            id: `wallet-update-${existing.id}`,
            table: 'wallets',
            operation: 'update',
            payload,
            match: { id: existing.id, user_id: userId },
            queuedAt: new Date().toISOString(),
          });
          showToast('Wallet saved offline — will sync when online', 'info');
          return {};
        }

        try {
          const { data: updatedRow, error } = await supabase
            .from('wallets')
            .update(payload)
            .eq('id', existing.id)
            .eq('user_id', userId)
            .select('*')
            .maybeSingle();

          if (error || !updatedRow) {
            const msg = error?.message || 'Wallet could not be updated or permission was denied.';
            showToast(`Could not update wallet: ${msg}`, 'error');
            return { error: msg };
          }

          const syncedWallet: Wallet = {
            id: String(updatedRow.id),
            name: String(updatedRow.name),
            type: updatedRow.type as Wallet['type'],
            currency: updatedRow.currency as Wallet['currency'],
            balance: Number(updatedRow.balance),
            ...(updatedRow.credit_limit !== null && updatedRow.credit_limit !== undefined
              ? { creditLimit: Number(updatedRow.credit_limit) }
              : {}),
            ...(updatedRow.statement_day !== null && updatedRow.statement_day !== undefined
              ? { statementDay: Number(updatedRow.statement_day) }
              : {}),
            ...(updatedRow.due_day !== null && updatedRow.due_day !== undefined
              ? { dueDay: Number(updatedRow.due_day) }
              : {}),
            color: String(updatedRow.color),
            icon: String(updatedRow.icon),
            sortOrder: Number(updatedRow.sort_order),
          };

          setData((prev) => ({
            ...prev,
            wallets: prev.wallets.map((w) => (w.id === syncedWallet.id ? syncedWallet : w)),
          }));

          try {
            const remote = await fetchOrSeedUserDataset(
              userId,
              data.profile.email,
              data.profile.fullName,
            );
            setData((prev) => ({
              ...mergeCloudWithPendingOffline(remote, prev, loadOfflineQueue(userId)),
              categories: mergeCloudWithPendingOffline(remote, prev, loadOfflineQueue(userId)).categories.filter(
                (c) => !pendingDeletedCategoryIdsRef.current.has(c.id),
              ),
              profile: { ...remote.profile, authProvider: prev.profile.authProvider },
            }));
          } catch {
            // Keep authoritative syncedWallet update even if background refresh transiently fails.
          }

          showToast(`Wallet "${syncedWallet.name}" updated`, 'success');
          return {};
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to update wallet.';
          showToast(`Could not update wallet: ${msg}`, 'error');
          return { error: msg };
        }
      }

      setData((prev) => ({
        ...prev,
        wallets: prev.wallets.map((w) => (w.id === existing.id ? nextWallet : w)),
      }));
      showToast(`Wallet "${nextWallet.name}" updated`, 'success');
      return {};
    },
    [
      data.profile.email,
      data.profile.fullName,
      data.profile.id,
      data.transactions,
      data.wallets,
      data.savingChallenges,
      isOnline,
      sessionMode,
      showToast,
    ],
  );

  const deleteWallet = useCallback(
    (id: string) => {
      if (data.savingChallenges?.some(c => c.walletId === id)) {
        showToast('Wallet belongs to a savings challenge and cannot be deleted.', 'error');
        return;
      }
      if (walletHasTransactions(id, data.transactions)) {
        showToast('Wallet has transactions and cannot be deleted.', 'error');
        return;
      }
      setData((prev) => ({
        ...prev,
        wallets: prev.wallets.filter((w) => w.id !== id),
      }));
      showToast('Wallet removed', 'info');
      if (sessionMode === 'supabase' && supabase) {
        try {
          enqueueOfflineMutation(data.profile.id, {
            id: makeId('mutation'), table: 'wallets', operation: 'delete', payload: {},
            match: { id, user_id: data.profile.id }, queuedAt: new Date().toISOString(),
          });
          if (isOnline) void flushOfflineQueue(data.profile.id).catch(err => showToast(String(err), 'error'));
        } catch (err) {
          showToast('Could not save pending wallet deletion: ' + String(err), 'error');
        }
      }
    },
    [data.profile.id, data.transactions, data.savingChallenges, isOnline, sessionMode, showToast],
  );

  // Budgets
  const upsertBudget = useCallback(
    (budget: Omit<Budget, 'id'>) => {
      const existing = data.budgets.find(
        (b) => !b.isOverall && b.categoryId === budget.categoryId && b.monthKey === budget.monthKey,
      );
      const id = existing ? existing.id : makeId('bud');
      setData((prev) => {
        if (existing) {
          return {
            ...prev,
            budgets: prev.budgets.map((b) =>
              b.id === existing.id
                ? { ...b, amount: budget.amount, startDate: budget.startDate, endDate: budget.endDate }
                : b,
            ),
          };
        }
        return {
          ...prev,
          budgets: [...prev.budgets, { ...budget, id, isOverall: false }],
        };
      });
      showToast('Budget saved', 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('budgets').upsert(
            {
              id,
              user_id: data.profile.id,
              category_id: budget.categoryId ?? null,
              is_overall: false,
              amount: budget.amount,
              month_key: budget.monthKey,
              start_date: budget.startDate ?? null,
              end_date: budget.endDate ?? null,
            },
            { onConflict: 'user_id,category_id,month_key' },
          ),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.budgets, data.profile.id, sessionMode, showToast],
  );

  const upsertOverallBudget = useCallback(
    (params: { amount: number; monthKey: string; startDate?: string; endDate?: string }) => {
      if (!Number.isFinite(params.amount) || params.amount <= 0) return;
      const existing = data.budgets.find(
        (b) => (b.isOverall || !b.categoryId) && b.monthKey === params.monthKey,
      );
      const id = existing ? existing.id : makeId('bud');
      const next: Budget = {
        id,
        isOverall: true,
        amount: Math.round(params.amount * 100) / 100,
        monthKey: params.monthKey,
        startDate: params.startDate,
        endDate: params.endDate,
      };
      setData((prev) => ({
        ...prev,
        budgets: existing
          ? prev.budgets.map((b) => (b.id === existing.id ? next : b))
          : [...prev.budgets, next],
      }));
      showToast('Overall monthly budget saved', 'success');
      if (sessionMode === 'supabase' && supabase) {
        const row = {
          id,
          user_id: data.profile.id,
          category_id: null,
          is_overall: true,
          amount: next.amount,
          month_key: next.monthKey,
          start_date: next.startDate ?? null,
          end_date: next.endDate ?? null,
        };
        void runSupabaseSync(
          existing
            ? supabase.from('budgets').update(row).eq('id', existing.id).eq('user_id', data.profile.id)
            : supabase.from('budgets').insert(row),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.budgets, data.profile.id, sessionMode, showToast],
  );

  const updateBudget = useCallback(
    (budget: Budget) => {
      if (!Number.isFinite(budget.amount) || budget.amount <= 0) return;
      setData((prev) => ({
        ...prev,
        budgets: prev.budgets.map((b) => (b.id === budget.id ? budget : b)),
      }));
      showToast('Budget updated', 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase
            .from('budgets')
            .update({
              category_id: budget.isOverall ? null : (budget.categoryId ?? null),
              is_overall: Boolean(budget.isOverall),
              amount: budget.amount,
              month_key: budget.monthKey,
              start_date: budget.startDate ?? null,
              end_date: budget.endDate ?? null,
            })
            .eq('id', budget.id)
            .eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const deleteBudget = useCallback(
    (id: string) => {
      setData((prev) => ({ ...prev, budgets: prev.budgets.filter((b) => b.id !== id) }));
      showToast('Budget deleted', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('budgets').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  // Goals
  const addGoal = useCallback(
    (goal: Omit<Goal, 'id'>) => {
      const id = makeId('goal');
      if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'goals', 'upsert', {
        id, user_id: data.profile.id, name: goal.name, icon: goal.icon, color: goal.color,
        target_amount: goal.targetAmount, current_amount: goal.currentAmount, target_date: goal.targetDate ?? null,
        image_url: storageValueForMedia(goal.imageUrl) ?? null, description: goal.description ?? null,
      }, isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return;
      setData((prev) => ({ ...prev, goals: [...prev.goals, { ...goal, id }] }));
      showToast(`Goal "${goal.name}" created`, 'success');
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const updateGoal = useCallback(
    (goal: Goal) => {
      if (!goal.name.trim() || !Number.isFinite(goal.targetAmount) || goal.targetAmount <= 0) return;
      const clean: Goal = {
        ...goal,
        name: goal.name.trim(),
        description: goal.description?.trim() || undefined,
      };
      setData((prev) => ({
        ...prev,
        goals: prev.goals.map((g) => (g.id === clean.id ? clean : g)),
      }));
      showToast('Goal updated', 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase
            .from('goals')
            .update({
              name: clean.name,
              icon: clean.icon,
              color: clean.color,
              target_amount: clean.targetAmount,
              target_date: clean.targetDate ?? null,
              description: clean.description ?? null,
              image_url: storageValueForMedia(clean.imageUrl) ?? null,
            })
            .eq('id', clean.id)
            .eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const addMoneyToGoal = useCallback(
    (
      goalId: string,
      amount: number,
      walletId?: string,
      options?: { allowNegative?: boolean; note?: string },
    ) => {
      if (!Number.isFinite(amount) || amount <= 0 || Number(amount.toFixed(2)) !== amount) return;
      const targetGoal = data.goals.find((g) => g.id === goalId);
      const targetWallet = walletId ? data.wallets.find((w) => w.id === walletId) : undefined;
      if (!targetGoal || (walletId && !targetWallet)) return;
      if (walletId) {
        const impact = evaluateNegativeBalanceImpact(data.wallets, [
          { walletId, delta: -amount },
        ]);
        if (impact.requiresConfirmation && !options?.allowNegative) {
          showToast('Negative balance confirmation required.', 'error');
          return;
        }
      }
      const contribId = makeId('contribution');
      const prevBal = targetGoal.currentAmount;
      const nextBal = addMoney(prevBal, amount);
      const goalTx: GoalTransaction = {
        id: contribId,
        goalId,
        walletId: walletId || undefined,
        type: 'contribution',
        amount,
        note: options?.note?.trim() || (targetWallet ? `From ${targetWallet.name}` : 'Goal contribution'),
        previousBalance: prevBal,
        newBalance: nextBal,
        occurredAt: new Date().toISOString(),
      };
      if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'goal_contribution', 'upsert', {
        id: contribId, goal_id: goalId, wallet_id: walletId ?? null, amount,
        ...(options?.allowNegative ? { allow_negative: true } : {}),
        ...(goalTx.note ? { note: goalTx.note } : {}),
      }, isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return;

      const pct = targetGoal.targetAmount > 0 ? Math.round((nextBal / targetGoal.targetAmount) * 100) : 0;
      const milestone = getGoalMilestoneCrossed(pct);

      setData((prev) => {
        const nextNotifications = [...prev.notifications];
        const contribNotif = buildNotificationRecord(makeId('notif'), {
          title: `Goal contribution: ${targetGoal.name}`,
          body: `Added ${amount} (${nextBal} of ${targetGoal.targetAmount}).`,
          kind: 'goal',
          actionRoute: 'goals',
          entityId: goalId,
          dedupeKey: `goal-contrib-${contribId}`,
        });
        if (!hasDuplicateNotification(nextNotifications, contribNotif.dedupeKey)) {
          nextNotifications.unshift(contribNotif);
        }
        if (milestone) {
          const mKey = `goal-${goalId}-milestone-${milestone}`;
          if (!hasDuplicateNotification(nextNotifications, mKey)) {
            nextNotifications.unshift(
              buildNotificationRecord(makeId('notif'), {
                title: milestone === 100 ? `Goal achieved: ${targetGoal.name}!` : `Goal milestone (${milestone}%): ${targetGoal.name}`,
                body:
                  milestone === 100
                    ? `You reached your target of ${targetGoal.targetAmount} for ${targetGoal.name}.`
                    : `${targetGoal.name} reached ${milestone}% of its target.`,
                kind: 'goal',
                actionRoute: 'goals',
                entityId: goalId,
                dedupeKey: mKey,
              }),
            );
          }
        }
        return {
          ...prev,
          goals: prev.goals.map((g) =>
            g.id === goalId ? { ...g, currentAmount: nextBal } : g,
          ),
          goalTransactions: [goalTx, ...(prev.goalTransactions ?? [])],
          wallets: walletId
            ? prev.wallets.map((w) =>
                w.id === walletId ? { ...w, balance: addMoney(w.balance, -amount) } : w,
              )
            : prev.wallets,
          notifications: nextNotifications,
        };
      });
      showToast('Contribution added to goal', 'success');
    },
    [data.goals, data.profile.id, data.wallets, isOnline, sessionMode, showToast],
  );

  const deleteGoal = useCallback(
    (id: string) => {
      const goal = data.goals.find(g => g.id === id);
      if (!goal) return;
      if (goal.currentAmount !== 0) { showToast('Funded goals cannot be deleted.', 'error'); return; }
      if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'goals', 'delete',
        { id, user_id: data.profile.id }, isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return;
      setData((prev) => ({ ...prev, goals: prev.goals.filter((g) => g.id !== id) }));
      showToast('Goal deleted', 'info');
    },
    [data.goals, data.profile.id, isOnline, sessionMode, showToast],
  );

  // Assets & Liabilities
  const addAssetLiability = useCallback(
    (item: Omit<AssetLiability, 'id'>) => {
      const id = makeId('al');
      setData((prev) => ({
        ...prev,
        assetsLiabilities: [...prev.assetsLiabilities, { ...item, id }],
      }));
      showToast(`${item.kind === 'asset' ? 'Asset' : 'Liability'} added`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('assets_liabilities').insert({
            id,
            user_id: data.profile.id,
            name: item.name,
            kind: item.kind,
            category: item.category,
            value: item.value,
            icon: item.icon,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const deleteAssetLiability = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        assetsLiabilities: prev.assetsLiabilities.filter((a) => a.id !== id),
      }));
      showToast('Item removed', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('assets_liabilities').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  // Investments
  const addInvestment = useCallback(
    (inv: Omit<Investment, 'id'>) => {
      const id = makeId('inv');
      setData((prev) => ({
        ...prev,
        investments: [...prev.investments, { ...inv, id }],
      }));
      showToast(`Holding "${inv.name}" added`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('investments').insert({
            id,
            user_id: data.profile.id,
            name: inv.name,
            asset_type: inv.assetType,
            invested_amount: inv.investedAmount,
            current_value: inv.currentValue,
            purchased_at: inv.purchasedAt,
            notes: inv.notes ?? null,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const updateInvestmentValue = useCallback(
    (id: string, currentValue: number) => {
      setData((prev) => ({
        ...prev,
        investments: prev.investments.map((i) => (i.id === id ? { ...i, currentValue } : i)),
      }));
      showToast('Valuation updated', 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase
            .from('investments')
            .update({ current_value: currentValue })
            .eq('id', id)
            .eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const deleteInvestment = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        investments: prev.investments.filter((i) => i.id !== id),
      }));
      showToast('Holding removed', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('investments').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  // Subscriptions
  const addSubscription = useCallback(
    (sub: Omit<Subscription, 'id'>) => {
      const id = makeId('sub');
      setData((prev) => ({
        ...prev,
        subscriptions: [...prev.subscriptions, { ...sub, id }],
      }));
      showToast(`Subscription "${sub.name}" added`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('subscriptions').insert({
            id,
            user_id: data.profile.id,
            name: sub.name,
            amount: sub.amount,
            billing_cycle: sub.billingCycle,
            next_renewal_date: sub.nextRenewalDate,
            status: sub.status,
            category_id: sub.categoryId ?? null,
            wallet_id: sub.walletId ?? null,
            icon: sub.icon,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const updateSubscription = useCallback(
    (sub: Subscription) => {
      if (!sub.name.trim() || !Number.isFinite(sub.amount) || sub.amount <= 0) return;
      const clean = { ...sub, name: sub.name.trim() };
      setData((prev) => ({
        ...prev,
        subscriptions: prev.subscriptions.map((s) => (s.id === clean.id ? clean : s)),
      }));
      showToast('Subscription updated', 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase
            .from('subscriptions')
            .update({
              name: clean.name,
              amount: clean.amount,
              billing_cycle: clean.billingCycle,
              next_renewal_date: clean.nextRenewalDate,
              status: clean.status,
              category_id: clean.categoryId ?? null,
              wallet_id: clean.walletId ?? null,
              icon: clean.icon,
            })
            .eq('id', clean.id)
            .eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const toggleSubscriptionStatus = useCallback(
    (id: string) => {
      const current = data.subscriptions.find((s) => s.id === id);
      const nextStatus = current?.status === 'active' ? 'cancelled' : 'active';
      setData((prev) => ({
        ...prev,
        subscriptions: prev.subscriptions.map((s) =>
          s.id === id ? { ...s, status: nextStatus } : s,
        ),
      }));
      showToast('Subscription status updated', 'info');
      if (sessionMode === 'supabase' && supabase && current) {
        void runSupabaseSync(
          supabase
            .from('subscriptions')
            .update({ status: nextStatus })
            .eq('id', id)
            .eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, data.subscriptions, sessionMode, showToast],
  );

  const deleteSubscription = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        subscriptions: prev.subscriptions.filter((s) => s.id !== id),
      }));
      showToast('Subscription deleted', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('subscriptions').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  // Bills
  const updateBill = useCallback((bill: Bill) => {
    const old = data.bills.find(b => b.id === bill.id);
    if (!old || old.status === 'paid' || !bill.name.trim() || !Number.isFinite(bill.amount)
      || bill.amount <= 0 || Number(bill.amount.toFixed(2)) !== bill.amount) return false;
    const next = { ...old, name: bill.name.trim(), amount: bill.amount, dueDate: bill.dueDate,
      categoryId: bill.categoryId, walletId: bill.walletId };
    if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'financial_edit', 'upsert', {
      id: bill.id, kind: 'bill', row: billRow(next, data.profile.id), expected: billRow(old, data.profile.id),
    }, isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return false;
    setData(prev => ({ ...prev, bills: prev.bills.map(b => b.id === next.id ? next : b) }));
    showToast('Bill updated');
    return true;
  }, [data.bills, data.profile.id, isOnline, sessionMode, showToast]);

  const addBill = useCallback(
    (bill: Omit<Bill, 'id'>) => {
      const id = makeId('bill');
      if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'bills', 'upsert',
        billRow({ ...bill, id }, data.profile.id), isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return;
      setData((prev) => ({ ...prev, bills: [...prev.bills, { ...bill, id }] }));
      showToast(`Bill "${bill.name}" added`, 'success');
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const markBillPaid = useCallback(
    (id: string, options?: { allowNegative?: boolean }) => {
      const target = data.bills.find((b) => b.id === id);
      if (!target || target.status === 'paid') return;
      const paidAt = new Date().toISOString();
      const wallet = target.walletId
        ? data.wallets.find((w) => w.id === target.walletId)
        : data.wallets[0];
      if (!wallet) { showToast('Select an existing wallet before paying this bill.', 'error'); return; }
      const impact = evaluateNegativeBalanceImpact(data.wallets, [
        { walletId: wallet.id, delta: -target.amount },
      ]);
      if (impact.requiresConfirmation && !options?.allowNegative) {
        showToast('Negative balance confirmation required.', 'error');
        return;
      }
      const billsCategory = data.categories.find(
        (c) => c.type === 'expense' && c.name.toLowerCase().includes('bill'),
      );
      const txId = makeId('tx');
      const newTx: Transaction | null = wallet
        ? {
            id: txId,
            type: 'expense',
            amount: target.amount,
            description: target.name,
            categoryId: target.categoryId ?? billsCategory?.id,
            walletId: wallet.id,
            occurredAt: paidAt,
            memo: 'Bill payment',
            financialRecordId: id,
            financialRecordKind: 'bill',
          }
        : null;

      if (sessionMode === 'supabase' && supabase && newTx && !queueFinancialMutation(data.profile.id,
        'financial_payment', 'upsert', { id: newTx.id, kind: 'bill', record_id: id,
          transaction: transactionRow(newTx, data.profile.id, Boolean(options?.allowNegative)) }, isOnline,
        msg => showToast(`Sync error: ${msg}`, 'error'))) return;

      setData((prev) => ({
        ...prev,
        bills: prev.bills.map((b) => (b.id === id ? { ...b, status: 'paid', paidAt } : b)),
        wallets: prev.wallets.map((w) =>
          w.id === wallet.id ? { ...w, balance: addMoney(w.balance, -target.amount) } : w),
        transactions: newTx ? [newTx, ...prev.transactions] : prev.transactions,
      }));
      showToast('Bill marked as paid', 'success');

    },
    [data.bills, data.categories, data.profile.id, data.wallets, isOnline, sessionMode, showToast],
  );

  const deleteBill = useCallback(
    (id: string) => {
      const bill = data.bills.find(b => b.id === id);
      if (!bill) return;
      if (bill.status === 'paid') { showToast('Paid bills retain their payment history.', 'error'); return; }
      if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'bills', 'delete',
        billRow(bill, data.profile.id), isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return;
      setData((prev) => ({ ...prev, bills: prev.bills.filter((b) => b.id !== id) }));
      showToast('Bill deleted', 'info');
    },
    [data.bills, data.profile.id, isOnline, sessionMode, showToast],
  );

  // Loans
  const updateLoan = useCallback((loan: Loan) => {
    const old = data.loans.find(l => l.id === loan.id);
    if (!old || !loan.name.trim() || !loan.counterparty.trim() || !Number.isFinite(loan.totalAmount)
      || loan.totalAmount <= 0 || Number(loan.totalAmount.toFixed(2)) !== loan.totalAmount) return false;
    const remaining = addMoney(loan.totalAmount, -(old.totalAmount - old.remainingAmount));
    if (remaining < 0) return false;
    const next: Loan = {
      ...old,
      name: loan.name.trim(),
      counterparty: loan.counterparty.trim(),
      totalAmount: loan.totalAmount,
      remainingAmount: remaining,
      interestRate: loan.interestRate ?? old.interestRate ?? 0,
      interestRatePeriod: loan.interestRatePeriod ?? old.interestRatePeriod ?? 'annual',
      calculationMethod: loan.calculationMethod ?? old.calculationMethod ?? 'reducing_balance',
      durationMonths: loan.durationMonths ?? old.durationMonths,
      startDate: loan.startDate ?? old.startDate,
      nextPaymentDate: loan.nextPaymentDate ?? old.nextPaymentDate,
      description: loan.description?.trim() || undefined,
      dueDate: loan.dueDate,
      walletId: loan.walletId,
    };
    if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'financial_edit', 'upsert', {
      id: loan.id, kind: 'loan', row: loanRow(next, data.profile.id), expected: loanRow(old, data.profile.id),
    }, isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return false;
    setData(prev => ({ ...prev, loans: prev.loans.map(l => l.id === next.id ? next : l) }));
    showToast('Loan updated');
    return true;
  }, [data.loans, data.profile.id, isOnline, sessionMode, showToast]);

  const addLoan = useCallback(
    (loan: Omit<Loan, 'id'>) => {
      const id = makeId('loan');
      if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'loans', 'upsert',
        loanRow({ ...loan, id }, data.profile.id), isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return;
      setData((prev) => ({ ...prev, loans: [...prev.loans, { ...loan, id }] }));
      showToast(`Loan "${loan.name}" added`, 'success');
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const recordLoanRepayment = useCallback(
    (loanId: string, amount: number, options?: { allowNegative?: boolean; description?: string }) => {
      if (!Number.isFinite(amount) || amount <= 0) return;
      const loan = data.loans.find((l) => l.id === loanId);
      if (!loan) return;
      const applied = Math.min(Math.round(amount * 100) / 100, loan.remainingAmount);
      if (applied <= 0) return;
      const breakdown = computeLoanRepaymentBreakdown(loan, applied);
      const nextRemaining = Math.max(0, addMoney(loan.remainingAmount, -applied));
      const wallet = loan.walletId
        ? data.wallets.find((w) => w.id === loan.walletId)
        : data.wallets[0];
      if (!wallet) { showToast('Select an existing wallet before recording repayment.', 'error'); return; }
      const isOwedByMe = loan.direction === 'owed_by_me';
      if (isOwedByMe) {
        const impact = evaluateNegativeBalanceImpact(data.wallets, [
          { walletId: wallet.id, delta: -applied },
        ]);
        if (impact.requiresConfirmation && !options?.allowNegative) {
          showToast('Negative balance confirmation required.', 'error');
          return;
        }
      }
      const nextBalance = wallet
        ? isOwedByMe
          ? addMoney(wallet.balance, -applied)
          : addMoney(wallet.balance, applied)
        : undefined;
      const nowIso = new Date().toISOString();
      const payment: Transaction = {
        id: makeId('tx'), type: isOwedByMe ? 'expense' : 'income', amount: applied,
        description: loan.name, walletId: wallet.id, occurredAt: nowIso,
        memo: options?.description?.trim() || 'Loan repayment',
        financialRecordId: loanId, financialRecordKind: 'loan',
      };
      const loanTx: LoanTransaction = {
        id: payment.id,
        loanId,
        walletId: wallet.id,
        txType: 'repayment',
        amount: applied,
        principalAmount: breakdown.principalAmount,
        interestAmount: breakdown.interestAmount,
        remainingBalance: nextRemaining,
        description: options?.description?.trim() || (isOwedByMe ? 'Repayment' : 'Debt payment received'),
        occurredAt: nowIso,
      };

      if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id,
        'financial_payment', 'upsert', { id: payment.id, kind: 'loan', record_id: loanId,
          transaction: transactionRow(payment, data.profile.id, Boolean(options?.allowNegative)) }, isOnline,
        msg => showToast(`Sync error: ${msg}`, 'error'))) return;

      const kindLabel = isOwedByMe ? 'loan' : 'debt';
      setData((prev) => {
        const nextNotifications = [...prev.notifications];
        const repayNotif = buildNotificationRecord(makeId('notif'), {
          title: nextRemaining === 0
            ? `${isOwedByMe ? 'Loan fully repaid' : 'Debt settled'}: ${loan.name}`
            : `${isOwedByMe ? 'Loan' : 'Debt'} payment recorded: ${loan.name}`,
          body: nextRemaining === 0
            ? `${loan.name} has been settled in full.`
            : `Recorded ${applied}. Remaining balance: ${nextRemaining}.`,
          kind: kindLabel,
          actionRoute: 'loans',
          entityId: loanId,
          dedupeKey: `loan-repay-${payment.id}`,
        });
        if (!hasDuplicateNotification(nextNotifications, repayNotif.dedupeKey)) {
          nextNotifications.unshift(repayNotif);
        }
        return {
          ...prev,
          transactions: [payment, ...prev.transactions],
          loanTransactions: [loanTx, ...(prev.loanTransactions ?? [])],
          loans: prev.loans.map((l) =>
            l.id === loanId ? { ...l, remainingAmount: nextRemaining } : l,
          ),
          wallets:
            wallet && nextBalance !== undefined
              ? prev.wallets.map((w) => (w.id === wallet.id ? { ...w, balance: nextBalance } : w))
              : prev.wallets,
          notifications: nextNotifications,
        };
      });
      showToast('Repayment recorded', 'success');

    },
    [data.loans, data.profile.id, data.wallets, isOnline, sessionMode, showToast],
  );

  const recordLoanAdjustment = useCallback(
    (loanId: string, txType: 'interest' | 'adjustment', amount: number, description?: string) => {
      if (!Number.isFinite(amount) || amount <= 0) return;
      const loan = data.loans.find((l) => l.id === loanId);
      if (!loan) return;
      const cleanAmt = Math.round(amount * 100) / 100;
      const nextRemaining = addMoney(loan.remainingAmount, cleanAmt);
      const nowIso = new Date().toISOString();
      const entry: LoanTransaction = {
        id: makeId('ltx'),
        loanId,
        txType,
        amount: cleanAmt,
        principalAmount: txType === 'adjustment' ? cleanAmt : 0,
        interestAmount: txType === 'interest' ? cleanAmt : 0,
        remainingBalance: nextRemaining,
        description: description?.trim() || (txType === 'interest' ? 'Interest charge' : 'Balance adjustment'),
        occurredAt: nowIso,
      };
      setData((prev) => ({
        ...prev,
        loans: prev.loans.map((l) =>
          l.id === loanId ? { ...l, remainingAmount: nextRemaining } : l,
        ),
        loanTransactions: [entry, ...(prev.loanTransactions ?? [])],
      }));
      showToast(txType === 'interest' ? 'Interest entry recorded' : 'Loan adjustment recorded', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('loan_transactions').insert({
            id: entry.id,
            user_id: data.profile.id,
            loan_id: loanId,
            tx_type: txType,
            amount: cleanAmt,
            principal_amount: entry.principalAmount,
            interest_amount: entry.interestAmount,
            remaining_balance: nextRemaining,
            description: entry.description ?? null,
            occurred_at: nowIso,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.loans, data.profile.id, sessionMode, showToast],
  );

  const deleteLoan = useCallback(
    (id: string) => {
      const loan = data.loans.find(l => l.id === id);
      if (!loan) return;
      if (loan.remainingAmount !== loan.totalAmount) {
        showToast('Loans with repayments retain their payment history.', 'error'); return;
      }
      if (sessionMode === 'supabase' && supabase && !queueFinancialMutation(data.profile.id, 'loans', 'delete',
        loanRow(loan, data.profile.id), isOnline, msg => showToast(`Sync error: ${msg}`, 'error'))) return;
      setData((prev) => ({ ...prev, loans: prev.loans.filter((l) => l.id !== id) }));
      showToast('Loan removed', 'info');
    },
    [data.loans, data.profile.id, isOnline, sessionMode, showToast],
  );

  // Categories
  const addCategory = useCallback(
    (cat: Omit<Category, 'id' | 'sortOrder'>) => {
      const id = makeId('cat');
      const sortOrder = data.categories.length + 1;
      setData((prev) => ({
        ...prev,
        categories: [...prev.categories, { ...cat, id, sortOrder }],
      }));
      showToast(`Category "${cat.name}" added`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        const payload = {
          id,
          user_id: userId,
          name: cat.name,
          type: cat.type,
          icon: cat.icon,
          color: cat.color,
          sort_order: sortOrder,
        };
        if (!isOnline) {
          enqueueOfflineMutation(userId, {
            id: `cat-insert-${id}`,
            table: 'categories',
            operation: 'insert',
            payload,
            queuedAt: new Date().toISOString(),
          });
          return;
        }
        void runSupabaseSync(
          supabase.from('categories').insert(payload),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.categories.length, data.profile.id, isOnline, sessionMode, showToast],
  );

  const updateCategory = useCallback(
    (id: string, patch: Partial<Pick<Category, 'name' | 'type' | 'icon' | 'color'>>) => {
      const cleanPatch = {
        ...patch,
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      };
      if (cleanPatch.name !== undefined && !cleanPatch.name) return;

      setData((prev) => ({
        ...prev,
        categories: prev.categories.map((c) => (c.id === id ? { ...c, ...cleanPatch } : c)),
      }));
      showToast('Category updated', 'success');

      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        if (!isOnline) {
          enqueueOfflineMutation(userId, {
            id: `cat-update-${id}`,
            table: 'categories',
            operation: 'update',
            payload: cleanPatch,
            match: { id, user_id: userId },
            queuedAt: new Date().toISOString(),
          });
          return;
        }
        void runSupabaseSync(
          supabase.from('categories').update(cleanPatch).eq('id', id).eq('user_id', userId),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const reorderCategory = useCallback(
    (id: string, direction: 'up' | 'down') => {
      const target = data.categories.find((c) => c.id === id);
      if (!target) return;
      const sameType = data.categories.filter((c) => c.type === target.type);
      const idx = sameType.findIndex((c) => c.id === id);
      const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (swapIdx < 0 || swapIdx >= sameType.length) return;

      const updatedSame = [...sameType];
      [updatedSame[idx], updatedSame[swapIdx]] = [updatedSame[swapIdx], updatedSame[idx]];
      const reindexed = updatedSame.map((c, i) => ({ ...c, sortOrder: i + 1 }));
      const otherType = data.categories.filter((c) => c.type !== target.type);

      setData((prev) => ({ ...prev, categories: [...reindexed, ...otherType] }));

      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        const onErr = (msg: string) => showToast(`Sync error: ${msg}`, 'error');
        for (const c of reindexed) {
          void runSupabaseSync(
            supabase
              .from('categories')
              .update({ sort_order: c.sortOrder })
              .eq('id', c.id)
              .eq('user_id', userId),
            onErr,
          );
        }
      }
    },
    [data.categories, data.profile.id, sessionMode, showToast],
  );

  const deleteCategory = useCallback(
    (id: string) => {
      pendingDeletedCategoryIdsRef.current.add(id);
      setData((prev) => ({
        ...prev,
        categories: prev.categories.filter((c) => c.id !== id),
      }));
      showToast('Category deleted', 'info');
      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        if (!isOnline) {
          enqueueOfflineMutation(userId, {
            id: `cat-delete-${id}`,
            table: 'categories',
            operation: 'delete',
            payload: {},
            match: { id, user_id: userId },
            queuedAt: new Date().toISOString(),
          });
          return;
        }
        void runSupabaseSync(
          supabase
            .from('categories')
            .delete()
            .eq('id', id)
            .eq('user_id', userId)
            .then((res) => {
              if (!res.error) pendingDeletedCategoryIdsRef.current.delete(id);
              return res;
            }),
          (msg) => {
            pendingDeletedCategoryIdsRef.current.delete(id);
            showToast(`Sync error: ${msg}`, 'error');
          },
        );
      }
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const runSavingChallenge = useCallback(async (action: ChallengeAction) => {
    if (sessionMode === 'demo') {
      try {
        setData(applyChallengeAction(data, action));
      } catch (error) {
        if (action.kind === 'save' && error instanceof Error && error.message.includes('Insufficient')) {
          const id = action.operationId;
          setData(prev => prev.notifications.some(n => n.id === id) ? prev : { ...prev,
            notifications: [{ id, title: 'Insufficient wallet balance', body: 'Savings transfer could not be completed.',
              kind: 'system', isRead: false, actionRoute: 'saving-challenges', createdAt: action.at }, ...prev.notifications] });
        }
        throw error;
      }
      return;
    }
    if (sessionMode !== 'supabase' || !supabase || !isOnline)
      throw new Error('Connect to the internet to update a savings challenge.');
    if ((action.kind === 'save' || action.kind === 'undo' || action.kind === 'delete') && loadOfflineQueue(data.profile.id).length)
      throw new Error('Sync or resolve pending ledger changes before transferring savings.');
    const { data: result, error } = action.kind === 'delete'
      ? await supabase.rpc('delete_saving_challenge', { p_goal: action.id, p_user: data.profile.id })
      : await supabase.rpc('apply_saving_challenge', { p_user: data.profile.id, p_action: action });
    if (error) throw new Error(error.message);
    const remote = await fetchOrSeedUserDataset(data.profile.id, data.profile.email, data.profile.fullName);
    setData(prev => ({
      ...mergeCloudWithPendingOffline(remote, prev, loadOfflineQueue(data.profile.id)),
      profile: { ...remote.profile, authProvider: prev.profile.authProvider },
    }));
    if (result?.error) throw new Error(result.error);
  }, [data, sessionMode, isOnline]);

  const refreshFromCloud = useCallback(async () => {
    if (sessionMode !== 'supabase' || !supabase || !data.profile.id) return;
    try {
      const remote = await fetchOrSeedUserDataset(
        data.profile.id,
        data.profile.email,
        data.profile.fullName,
      );
      setData((prev) => ({
        ...mergeCloudWithPendingOffline(remote, prev, loadOfflineQueue(data.profile.id)),
        categories: mergeCloudWithPendingOffline(remote, prev, loadOfflineQueue(data.profile.id)).categories.filter(
          (c) => !pendingDeletedCategoryIdsRef.current.has(c.id),
        ),
        profile: { ...remote.profile, authProvider: prev.profile.authProvider },
      }));
    } catch {
      // ignore transient refresh failure
    }
  }, [data.profile.email, data.profile.fullName, data.profile.id, sessionMode]);

  // Notifications
  const pushNotification = useCallback(
    (draft: NotificationDraft) => {
      const id = makeId('notif');
      const record = buildNotificationRecord(id, draft);
      setData((prev) => {
        if (hasDuplicateNotification(prev.notifications, draft.dedupeKey)) return prev;
        return { ...prev, notifications: [record, ...prev.notifications] };
      });
      if (sessionMode === 'supabase' && supabase && data.profile.id) {
        void runSupabaseSync(
          supabase.from('notifications').insert({
            id: record.id,
            user_id: data.profile.id,
            title: record.title,
            body: record.body,
            kind: record.kind,
            is_read: false,
            action_route: record.actionRoute ?? null,
            dedupe_key: record.dedupeKey ?? null,
            entity_id: record.entityId ?? null,
          }),
          () => undefined,
        );
      }
    },
    [data.profile.id, sessionMode],
  );

  const deleteNotification = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        notifications: prev.notifications.filter((n) => n.id !== id),
      }));
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('notifications').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  // Automatic budget threshold notifications (50%, 75%, 90%, 100%) with deduplication
  useEffect(() => {
    if (!data.profile.budgetWarnings || !data.profile.id) return;
    const catProgress = computeBudgetProgress(
      data.budgets,
      data.transactions,
      data.categories,
      selectedMonth,
    );
    const overallProgress = computeOverallBudgetProgress(
      data.budgets,
      data.transactions,
      selectedMonth,
    );

    const pending: NotificationDraft[] = [];
    for (const item of catProgress) {
      const crossed = getBudgetThresholdCrossed(item.percentage);
      if (!crossed) continue;
      const key = `budget-${item.budget.id}-${selectedMonth}-${crossed}`;
      if (!hasDuplicateNotification(data.notifications, key)) {
        pending.push({
          title:
            item.percentage > 100
              ? `Budget exceeded: ${item.category?.name ?? 'Category'}`
              : `Budget alert (${crossed}%): ${item.category?.name ?? 'Category'}`,
          body: `Used ${item.percentage}% (${item.spent} of ${item.budget.amount}).`,
          kind: 'budget',
          actionRoute: 'budgets',
          dedupeKey: key,
          entityId: item.budget.id,
        });
      }
    }
    if (overallProgress) {
      const crossed = getBudgetThresholdCrossed(overallProgress.percentage);
      if (crossed) {
        const key = `overall-budget-${overallProgress.budget.id}-${selectedMonth}-${crossed}`;
        if (!hasDuplicateNotification(data.notifications, key)) {
          pending.push({
            title:
              overallProgress.percentage > 100
                ? 'Overall monthly budget exceeded'
                : `Overall monthly budget at ${crossed}%`,
            body: `Total spending reached ${overallProgress.percentage}% (${overallProgress.spent} of ${overallProgress.budget.amount}).`,
            kind: 'budget',
            actionRoute: 'budgets',
            dedupeKey: key,
            entityId: overallProgress.budget.id,
          });
        }
      }
    }

    if (pending.length > 0) {
      pending.forEach((draft) => pushNotification(draft));
    }
  }, [
    data.budgets,
    data.categories,
    data.notifications,
    data.profile.budgetWarnings,
    data.profile.id,
    data.transactions,
    pushNotification,
    selectedMonth,
  ]);

  const markNotificationRead = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        notifications: prev.notifications.map((n: AppNotification) =>
          n.id === id ? { ...n, isRead: true } : n,
        ),
      }));
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase
            .from('notifications')
            .update({ is_read: true })
            .eq('id', id)
            .eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const markAllNotificationsRead = useCallback(() => {
    setData((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, isRead: true })),
    }));
    showToast('All notifications marked as read', 'info');
    if (sessionMode === 'supabase' && supabase) {
      void runSupabaseSync(
        supabase
          .from('notifications')
          .update({ is_read: true })
          .eq('user_id', data.profile.id)
          .eq('is_read', false),
        (msg) => showToast(`Sync error: ${msg}`, 'error'),
      );
    }
  }, [data.profile.id, sessionMode, showToast]);

  // Reminders & Web Push
  const addReminder = useCallback(
    (
      reminder: Omit<
        UserReminder,
        'id' | 'status' | 'nextTriggerAt' | 'lastNotifiedAt' | 'completedAt' | 'snoozedUntil'
      >,
    ) => {
      const id = makeId('rem');
      const nextTriggerAt = computeTriggerTimestamp(
        reminder.dueDate,
        reminder.reminderTime,
        reminder.timezone,
      );
      const created: UserReminder = {
        ...reminder,
        id,
        status: 'pending',
        nextTriggerAt,
        updatedAt: new Date().toISOString(),
      };
      setData((prev) => ({ ...prev, reminders: [created, ...prev.reminders] }));
      showToast(`Reminder "${reminder.title}" created`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('user_reminders').insert({
            id,
            user_id: data.profile.id,
            title: created.title,
            description: created.description ?? null,
            category: created.category,
            amount: created.amount ?? null,
            due_date: created.dueDate,
            reminder_time: created.reminderTime,
            timezone: created.timezone,
            repeat_frequency: created.repeatFrequency,
            notify_push: created.notifyPush,
            notify_in_app: created.notifyInApp,
            is_active: created.isActive,
            status: created.status,
            next_trigger_at: created.nextTriggerAt ?? null,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const updateReminder = useCallback(
    (updated: UserReminder) => {
      const nextTriggerAt =
        updated.status === 'completed' || updated.status === 'dismissed'
          ? undefined
          : computeTriggerTimestamp(updated.dueDate, updated.reminderTime, updated.timezone);
      const next: UserReminder = {
        ...updated,
        nextTriggerAt,
        updatedAt: new Date().toISOString(),
      };
      setData((prev) => ({
        ...prev,
        reminders: prev.reminders.map((r) => (r.id === updated.id ? next : r)),
      }));
      showToast('Reminder updated', 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase
            .from('user_reminders')
            .update({
              title: next.title,
              description: next.description ?? null,
              category: next.category,
              amount: next.amount ?? null,
              due_date: next.dueDate,
              reminder_time: next.reminderTime,
              timezone: next.timezone,
              repeat_frequency: next.repeatFrequency,
              notify_push: next.notifyPush,
              notify_in_app: next.notifyInApp,
              is_active: next.isActive,
              status: next.status,
              next_trigger_at: next.nextTriggerAt ?? null,
              snoozed_until: next.snoozedUntil ?? null,
              completed_at: next.completedAt ?? null,
            })
            .eq('id', next.id)
            .eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const deleteReminder = useCallback(
    (id: string) => {
      setData((prev) => ({ ...prev, reminders: prev.reminders.filter((r) => r.id !== id) }));
      showToast('Reminder deleted', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('user_reminders').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const completeReminder = useCallback(
    (id: string) => {
      const target = data.reminders.find((r) => r.id === id);
      if (!target) return;
      const nowIso = new Date().toISOString();

      if (target.repeatFrequency !== 'none') {
        const { nextDueDate, nextTriggerAt } = computeNextReminderSchedule(target);
        const advanced: UserReminder = {
          ...target,
          dueDate: nextDueDate,
          nextTriggerAt: nextTriggerAt ?? undefined,
          status: 'pending',
          snoozedUntil: undefined,
          lastNotifiedAt: nowIso,
          updatedAt: nowIso,
        };
        updateReminder(advanced);
        showToast(`Completed & scheduled next (${nextDueDate})`, 'success');
      } else {
        const completed: UserReminder = {
          ...target,
          status: 'completed',
          isActive: false,
          completedAt: nowIso,
          nextTriggerAt: undefined,
          updatedAt: nowIso,
        };
        updateReminder(completed);
        showToast('Reminder completed', 'success');
      }
    },
    [data.reminders, showToast, updateReminder],
  );

  const snoozeReminder = useCallback(
    (id: string, minutes = 60) => {
      const target = data.reminders.find((r) => r.id === id);
      if (!target) return;
      const snoozedUntil = computeSnoozeUntil(minutes);
      updateReminder({
        ...target,
        status: 'snoozed',
        snoozedUntil,
        nextTriggerAt: snoozedUntil,
      });
      showToast(`Snoozed for ${minutes} minutes`, 'info');
    },
    [data.reminders, showToast, updateReminder],
  );

  const dismissReminder = useCallback(
    (id: string) => {
      const target = data.reminders.find((r) => r.id === id);
      if (!target) return;
      updateReminder({
        ...target,
        status: 'dismissed',
        isActive: false,
        nextTriggerAt: undefined,
      });
      showToast('Reminder dismissed', 'info');
    },
    [data.reminders, showToast, updateReminder],
  );

  const toggleReminderActive = useCallback(
    (id: string) => {
      const target = data.reminders.find((r) => r.id === id);
      if (!target) return;
      updateReminder({ ...target, isActive: !target.isActive });
    },
    [data.reminders, updateReminder],
  );

  const enablePushOnDevice = useCallback(async (): Promise<{ error?: string }> => {
    const res = await subscribeToWebPush();
    if (res.error || !res.subscription) {
      if (res.error) showToast(res.error, 'info');
      return { error: res.error };
    }
    const sub = res.subscription;
    const id = makeId('psub');
    const nowIso = new Date().toISOString();

    setData((prev) => ({
      ...prev,
      profile: { ...prev.profile, pushNotificationsEnabled: true },
      pushSubscriptions: [
        ...prev.pushSubscriptions.filter((s) => s.endpoint !== sub.endpoint),
        {
          id,
          endpoint: sub.endpoint,
          p256dh: sub.p256dh,
          auth: sub.auth,
          deviceLabel: sub.deviceLabel,
          userAgent: sub.userAgent,
          isActive: true,
          lastSeenAt: nowIso,
        },
      ],
    }));

    if (sessionMode === 'supabase' && supabase) {
      const onErr = (msg: string) => showToast(`Push sync error: ${msg}`, 'error');
      void runSupabaseSync(
        supabase.from('push_subscriptions').upsert(
          {
            id,
            user_id: data.profile.id,
            endpoint: sub.endpoint,
            p256dh: sub.p256dh,
            auth: sub.auth,
            device_label: sub.deviceLabel,
            user_agent: sub.userAgent,
            is_active: true,
            last_seen_at: nowIso,
          },
          { onConflict: 'user_id,endpoint' },
        ),
        onErr,
      );
      syncProfilePatch(data.profile.id, { pushNotificationsEnabled: true }, onErr);
    }

    showToast(`Push notifications enabled on ${sub.deviceLabel}`, 'success');
    return {};
  }, [data.profile.id, sessionMode, showToast]);

  const disablePushOnDevice = useCallback(async () => {
    const endpoint = await unsubscribeFromWebPush();
    setData((prev) => ({
      ...prev,
      profile: { ...prev.profile, pushNotificationsEnabled: false },
      pushSubscriptions: endpoint
        ? prev.pushSubscriptions.filter((s) => s.endpoint !== endpoint)
        : prev.pushSubscriptions,
    }));
    if (sessionMode === 'supabase' && supabase) {
      const onErr = (msg: string) => showToast(`Sync error: ${msg}`, 'error');
      if (endpoint) {
        void runSupabaseSync(
          supabase
            .from('push_subscriptions')
            .delete()
            .eq('user_id', data.profile.id)
            .eq('endpoint', endpoint),
          onErr,
        );
      }
      syncProfilePatch(data.profile.id, { pushNotificationsEnabled: false }, onErr);
    }
    showToast('Push notifications disabled for this device', 'info');
  }, [data.profile.id, sessionMode, showToast]);

  const removePushSubscription = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        pushSubscriptions: prev.pushSubscriptions.filter((s) => s.id !== id),
      }));
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase
            .from('push_subscriptions')
            .delete()
            .eq('id', id)
            .eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
      showToast('Device subscription removed', 'info');
    },
    [data.profile.id, sessionMode, showToast],
  );

  // Telegram Assistant & Receipt Scanner
  const createTelegramLinkToken = useCallback(async () => {
    if (sessionMode !== 'supabase' || !supabase) {
      return { error: 'Sign in with a cloud account (Google or email) to link Telegram.' };
    }
    const { data: res, error } = await supabase.functions.invoke('telegram-link', {
      body: { action: 'create_token' },
    });
    if (error) return { error: error.message || 'Failed to generate linking token.' };
    if (res?.error) return { error: String(res.error) };
    return {
      token: res.token as string,
      deepLink: res.deepLink as string | undefined,
      command: res.command as string,
      expiresAt: res.expiresAt as string,
    };
  }, [sessionMode]);

  const testTelegramConnection = useCallback(async () => {
    if (sessionMode !== 'supabase' || !supabase) {
      return { error: 'Telegram requires an active cloud session.' };
    }
    const { data: res, error } = await supabase.functions.invoke('telegram-link', {
      body: { action: 'test' },
    });
    if (error) return { error: error.message || 'Test failed.' };
    if (res?.error) return { error: String(res.error) };
    showToast('Test message sent to Telegram!', 'success');
    return {};
  }, [sessionMode, showToast]);

  const disconnectTelegram = useCallback(async () => {
    if (sessionMode !== 'supabase' || !supabase) {
      setData((prev) => ({ ...prev, telegramConnection: null }));
      return {};
    }
    const { data: res, error } = await supabase.functions.invoke('telegram-disconnect', {
      body: {},
    });
    if (error) return { error: error.message || 'Disconnect failed.' };
    if (res?.error) return { error: String(res.error) };
    setData((prev) => ({ ...prev, telegramConnection: null }));
    showToast('Telegram disconnected', 'info');
    return {};
  }, [sessionMode, showToast]);

  const updateTelegramPreferences = useCallback(
    (patch: Partial<TelegramNotificationPreferences>) => {
      const next: TelegramNotificationPreferences = {
        receiptEnabled: data.telegramPreferences?.receiptEnabled ?? true,
        dailyReportEnabled: data.telegramPreferences?.dailyReportEnabled ?? true,
        monthlyReportEnabled: data.telegramPreferences?.monthlyReportEnabled ?? true,
        budgetAlertsEnabled: data.telegramPreferences?.budgetAlertsEnabled ?? true,
        transactionEditingEnabled: data.telegramPreferences?.transactionEditingEnabled ?? true,
        transactionConfirmationEnabled:
          data.telegramPreferences?.transactionConfirmationEnabled ?? true,
        ...patch,
      };
      setData((prev) => ({ ...prev, telegramPreferences: next }));
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('telegram_notification_preferences').upsert(
            {
              user_id: data.profile.id,
              receipt_enabled: next.receiptEnabled,
              daily_report_enabled: next.dailyReportEnabled,
              monthly_report_enabled: next.monthlyReportEnabled,
              budget_alerts_enabled: next.budgetAlertsEnabled,
              transaction_editing_enabled: next.transactionEditingEnabled,
              transaction_confirmation_enabled: next.transactionConfirmationEnabled ?? true,
            },
            { onConflict: 'user_id' },
          ),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, data.telegramPreferences, sessionMode, showToast],
  );

  const addReceiptScan = useCallback((scan: ReceiptScanRecord) => {
    setData((prev) => ({
      ...prev,
      receiptScans: [scan, ...(prev.receiptScans ?? []).filter((s) => s.id !== scan.id)],
    }));
  }, []);

  const updateReceiptScanStatus = useCallback(
    (id: string, status: ReceiptScanRecord['status'], transactionId?: string) => {
      setData((prev) => ({
        ...prev,
        receiptScans: (prev.receiptScans ?? []).map((s) =>
          s.id === id ? { ...s, status, transactionId: transactionId ?? s.transactionId } : s,
        ),
      }));
    },
    [],
  );

  // Profile & Backup
  const updateProfile = useCallback(
    (patch: Partial<Profile>) => {
      setData((prev) => ({
        ...prev,
        profile: { ...prev.profile, ...patch },
      }));
      if (sessionMode === 'supabase') {
        syncProfilePatch(data.profile.id, patch, (msg) =>
          showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const updateInvestmentTrackingSettings = useCallback(
    (patch: Partial<InvestmentTrackingSettings>) => {
      setData((prev) => {
        const current: InvestmentTrackingSettings = prev.investmentTracking ?? {
          mutualFundsEnabled: true,
          nseEnabled: false,
          bseEnabled: false,
        };
        const next = { ...current, ...patch };
        if (sessionMode === 'supabase' && supabase) {
          runSupabaseSync(
            supabase.from('investment_tracking_settings').upsert(
              {
                user_id: data.profile.id,
                mutual_funds_enabled: next.mutualFundsEnabled,
                nse_enabled: next.nseEnabled,
                bse_enabled: next.bseEnabled,
                updated_at: new Date().toISOString(),
              },
              { onConflict: 'user_id' },
            ),
            (msg) => showToast(`Sync error: ${msg}`, 'error'),
          );
        }
        return { ...prev, investmentTracking: next };
      });
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const addInvestmentTransaction = useCallback(
    (tx: Omit<InvestmentTxRecord, 'id'>) => {
      const id = makeId('invtx');
      const record: InvestmentTxRecord = { ...tx, id };
      setData((prev) => ({
        ...prev,
        investmentTransactions: [record, ...(prev.investmentTransactions ?? [])],
      }));
      if (sessionMode === 'supabase' && supabase) {
        if (tx.assetClass === 'mutual_fund') {
          runSupabaseSync(
            supabase.from('user_mutual_fund_transactions').insert({
              id,
              user_id: data.profile.id,
              scheme_code: tx.symbolOrCode,
              scheme_name: tx.name,
              tx_kind: tx.kind,
              units: tx.units,
              nav: tx.pricePerUnit,
              fees: tx.fees,
              total_amount: tx.totalAmount,
              tx_date: tx.txDate,
              notes: tx.notes ?? null,
            }),
            (msg) => showToast(`Sync error: ${msg}`, 'error'),
          );
        } else if (tx.exchange) {
          runSupabaseSync(
            supabase.from('user_stock_transactions').insert({
              id,
              user_id: data.profile.id,
              symbol: tx.symbolOrCode,
              company_name: tx.name,
              exchange: tx.exchange,
              tx_kind: tx.kind,
              quantity: tx.units,
              price: tx.pricePerUnit,
              fees: tx.fees,
              total_amount: tx.totalAmount,
              tx_date: tx.txDate,
              notes: tx.notes ?? null,
            }),
            (msg) => showToast(`Sync error: ${msg}`, 'error'),
          );
        }
      }
      showToast('Investment transaction recorded', 'success');
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const addToWatchlist = useCallback(
    (item: Omit<WatchlistItem, 'id' | 'addedAt'>) => {
      const id = makeId('watch');
      const addedAt = new Date().toISOString();
      const symbol = item.symbol.trim().toUpperCase();
      setData((prev) => {
        const list = prev.stockWatchlist ?? [];
        if (list.some((w) => w.symbol === symbol && w.exchange === item.exchange)) {
          return prev;
        }
        return {
          ...prev,
          stockWatchlist: [{ ...item, symbol, id, addedAt }, ...list],
        };
      });
      if (sessionMode === 'supabase' && supabase) {
        runSupabaseSync(
          supabase.from('user_stock_watchlists').upsert(
            {
              id,
              user_id: data.profile.id,
              symbol,
              company_name: item.name,
              exchange: item.exchange,
              created_at: addedAt,
            },
            { onConflict: 'user_id,symbol,exchange' },
          ),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
      showToast(`Added ${symbol} (${item.exchange}) to watchlist`, 'success');
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const removeFromWatchlist = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        stockWatchlist: (prev.stockWatchlist ?? []).filter((w) => w.id !== id),
      }));
      if (sessionMode === 'supabase' && supabase) {
        runSupabaseSync(
          supabase.from('user_stock_watchlists').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, isOnline, sessionMode, showToast],
  );

  const importBackupJSON = useCallback(
    (raw: string) => {
      try {
        const imported = parseLedgerBackupJSON(raw);
        setData(imported);
        showToast('Backup restored successfully', 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Failed to restore backup', 'error');
      }
    },
    [showToast],
  );

  const resetDemoData = useCallback(() => {
    const fresh = createDemoDataset();
    setData(fresh);
    localStorage.setItem(STORAGE_KEY_DEMO, JSON.stringify(fresh));
    showToast('Demo data reset to defaults', 'info');
  }, [showToast]);

  const value = useMemo<LedgerContextValue>(
    () => ({
      data,
      runSavingChallenge,
      sessionMode,
      authScreen,
      setAuthScreen,
      route,
      setRoute,
      selectedMonth,
      setSelectedMonth,
      isLocked,
      unlockWithPin,
      unlockWithBiometrics,
      loading,
      authRestoring,
      isOnline,
      oauthError,
      toast,
      showToast,
      clearToast,
      enterDemoMode,
      signIn,
      signInWithGoogle,
      signUp,
      sendPasswordReset,
      signOut,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      transferBetweenWallets,
      addWallet,
      updateWallet,
      deleteWallet,
      upsertBudget,
      upsertOverallBudget,
      updateBudget,
      deleteBudget,
      addGoal,
      updateGoal,
      addMoneyToGoal,
      deleteGoal,
      addAssetLiability,
      deleteAssetLiability,
      addInvestment,
      updateInvestmentValue,
      deleteInvestment,
      addSubscription,
      updateSubscription,
      toggleSubscriptionStatus,
      deleteSubscription,
      addBill,
      updateBill,
      markBillPaid,
      deleteBill,
      addLoan,
      updateLoan,
      recordLoanRepayment,
      recordLoanAdjustment,
      deleteLoan,
      addCategory,
      updateCategory,
      reorderCategory,
      deleteCategory,
      refreshFromCloud,
      pushNotification,
      markNotificationRead,
      markAllNotificationsRead,
      deleteNotification,
      addReminder,
      updateReminder,
      deleteReminder,
      completeReminder,
      snoozeReminder,
      dismissReminder,
      toggleReminderActive,
      enablePushOnDevice,
      disablePushOnDevice,
      removePushSubscription,
      createTelegramLinkToken,
      testTelegramConnection,
      disconnectTelegram,
      updateTelegramPreferences,
      addReceiptScan,
      updateReceiptScanStatus,
      updateProfile,
      updateInvestmentTrackingSettings,
      addInvestmentTransaction,
      addToWatchlist,
      removeFromWatchlist,
      importBackupJSON,
      resetDemoData,
    }),
    [
      data,
      runSavingChallenge,
      sessionMode,
      authScreen,
      route,
      selectedMonth,
      isLocked,
      unlockWithPin,
      unlockWithBiometrics,
      loading,
      authRestoring,
      isOnline,
      oauthError,
      toast,
      showToast,
      clearToast,
      enterDemoMode,
      signIn,
      signInWithGoogle,
      signUp,
      sendPasswordReset,
      signOut,
      addTransaction,
      updateTransaction,
      deleteTransaction,
      transferBetweenWallets,
      addWallet,
      updateWallet,
      deleteWallet,
      upsertBudget,
      upsertOverallBudget,
      updateBudget,
      deleteBudget,
      addGoal,
      updateGoal,
      addMoneyToGoal,
      deleteGoal,
      addAssetLiability,
      deleteAssetLiability,
      addInvestment,
      updateInvestmentValue,
      deleteInvestment,
      addSubscription,
      updateSubscription,
      toggleSubscriptionStatus,
      deleteSubscription,
      addBill,
      updateBill,
      markBillPaid,
      deleteBill,
      addLoan,
      updateLoan,
      recordLoanRepayment,
      recordLoanAdjustment,
      deleteLoan,
      addCategory,
      updateCategory,
      reorderCategory,
      deleteCategory,
      refreshFromCloud,
      pushNotification,
      markNotificationRead,
      markAllNotificationsRead,
      deleteNotification,
      addReminder,
      updateReminder,
      deleteReminder,
      completeReminder,
      snoozeReminder,
      dismissReminder,
      toggleReminderActive,
      enablePushOnDevice,
      disablePushOnDevice,
      removePushSubscription,
      createTelegramLinkToken,
      testTelegramConnection,
      disconnectTelegram,
      updateTelegramPreferences,
      addReceiptScan,
      updateReceiptScanStatus,
      updateProfile,
      updateInvestmentTrackingSettings,
      addInvestmentTransaction,
      addToWatchlist,
      removeFromWatchlist,
      importBackupJSON,
      resetDemoData,
    ],
  );

  return <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>;
}

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext);
  if (!ctx) throw new Error('useLedger must be used inside LedgerProvider');
  return ctx;
}
