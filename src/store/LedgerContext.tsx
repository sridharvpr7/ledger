import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppNotification,
  AppRoute,
  AssetLiability,
  Bill,
  Budget,
  Category,
  Goal,
  Investment,
  LedgerDataset,
  Loan,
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
  syncWalletBalance,
} from '../lib/supabaseRepo';
import { parseLedgerBackupJSON } from '../lib/backup';
import { toMonthKey } from '../lib/format';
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
import {
  enqueueOfflineMutation,
  loadOfflineQueue,
  loadUserCache,
  mergeCloudWithPendingOffline,
  saveUserCache,
} from '../lib/syncEngine';

export type AuthScreenMode = 'welcome' | 'login' | 'signup' | 'forgot';
export type SessionMode = 'unauthenticated' | 'demo' | 'supabase';

interface LedgerContextValue {
  data: LedgerDataset;
  sessionMode: SessionMode;
  authScreen: AuthScreenMode;
  setAuthScreen: (screen: AuthScreenMode) => void;
  route: AppRoute;
  setRoute: (route: AppRoute) => void;
  selectedMonth: string;
  setSelectedMonth: (monthKey: string) => void;
  isLocked: boolean;
  unlockWithPin: (pin: string) => boolean;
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
  addTransaction: (tx: Omit<Transaction, 'id'>) => void;
  updateTransaction: (tx: Transaction) => void;
  deleteTransaction: (id: string) => void;
  transferBetweenWallets: (params: {
    fromWalletId: string;
    toWalletId: string;
    amount: number;
    description?: string;
    occurredAt?: string;
  }) => { error?: string };

  addWallet: (wallet: Omit<Wallet, 'id' | 'sortOrder'>) => void;
  updateWallet: (wallet: Wallet) => Promise<{ error?: string }>;
  deleteWallet: (id: string) => void;

  upsertBudget: (budget: Omit<Budget, 'id'>) => void;
  deleteBudget: (id: string) => void;

  addGoal: (goal: Omit<Goal, 'id'>) => void;
  addMoneyToGoal: (goalId: string, amount: number, walletId?: string) => void;
  deleteGoal: (id: string) => void;

  addAssetLiability: (item: Omit<AssetLiability, 'id'>) => void;
  deleteAssetLiability: (id: string) => void;

  addInvestment: (inv: Omit<Investment, 'id'>) => void;
  updateInvestmentValue: (id: string, currentValue: number) => void;
  deleteInvestment: (id: string) => void;

  addSubscription: (sub: Omit<Subscription, 'id'>) => void;
  toggleSubscriptionStatus: (id: string) => void;
  deleteSubscription: (id: string) => void;

  addBill: (bill: Omit<Bill, 'id'>) => void;
  markBillPaid: (id: string) => void;
  deleteBill: (id: string) => void;

  addLoan: (loan: Omit<Loan, 'id'>) => void;
  recordLoanRepayment: (loanId: string, amount: number) => void;
  deleteLoan: (id: string) => void;

  addCategory: (cat: Omit<Category, 'id' | 'sortOrder'>) => void;
  updateCategory: (id: string, patch: Partial<Pick<Category, 'name' | 'type' | 'icon' | 'color'>>) => void;
  reorderCategory: (id: string, direction: 'up' | 'down') => void;
  deleteCategory: (id: string) => void;
  refreshFromCloud: () => Promise<void>;

  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;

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
        const flushed = await flushOfflineQueue(data.profile.id);
        if (flushed > 0) {
          showToast(`Synced ${flushed} offline change(s) to cloud`, 'success');
        }
        try {
          const remote = await fetchOrSeedUserDataset(
            data.profile.id,
            data.profile.email,
            data.profile.fullName,
          );
          setData((prev) => ({
            ...remote,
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
        await flushOfflineQueue(user.id);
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
          setData((prev) => ({
            ...remote,
            categories: remote.categories.filter(
              (c) => !pendingDeletedCategoryIdsRef.current.has(c.id),
            ),
            profile: { ...remote.profile, authProvider: prev.profile.authProvider },
          }));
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

  const unlockWithPin = useCallback(
    (pin: string) => {
      if (!data.profile.pinHash || data.profile.pinHash === pin) {
        setIsLocked(false);
        return true;
      }
      return false;
    },
    [data.profile.pinHash],
  );

  const unlockWithBiometrics = useCallback(async () => {
    if (typeof window !== 'undefined' && 'PublicKeyCredential' in window) {
      setIsLocked(false);
      return true;
    }
    showToast('Biometrics unavailable in this browser. Please enter your PIN.', 'error');
    return false;
  }, [showToast]);

  // Transactions
  const addTransaction = useCallback(
    (tx: Omit<Transaction, 'id'>) => {
      const id = makeId('tx');
      const updatedWallets = data.wallets.map((w) => {
        if (tx.type === 'income' && w.id === tx.walletId) {
          return { ...w, balance: w.balance + tx.amount };
        }
        if (tx.type === 'expense' && w.id === tx.walletId) {
          return { ...w, balance: w.balance - tx.amount };
        }
        if (tx.type === 'transfer') {
          if (w.id === tx.walletId) return { ...w, balance: w.balance - tx.amount };
          if (w.id === tx.toWalletId) return { ...w, balance: w.balance + tx.amount };
        }
        return w;
      });
      setData((prev) => ({
        ...prev,
        wallets: updatedWallets,
        transactions: [{ ...tx, id }, ...prev.transactions],
      }));
      showToast('Transaction added', 'success');
      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        const txPayload = {
          id,
          user_id: userId,
          type: tx.type,
          amount: tx.amount,
          description: tx.description,
          category_id: tx.categoryId ?? null,
          wallet_id: tx.walletId,
          to_wallet_id: tx.toWalletId ?? null,
          occurred_at: tx.occurredAt,
          memo: tx.memo ?? null,
          is_recurring: Boolean(tx.isRecurring),
          recurring_interval: tx.recurringInterval ?? null,
          receipt_url: tx.receiptName ?? null,
        };
        if (!isOnline) {
          enqueueOfflineMutation(userId, {
            id: `tx-upsert-${id}`,
            table: 'transactions',
            operation: 'upsert',
            payload: txPayload,
            queuedAt: new Date().toISOString(),
          });
          for (const w of updatedWallets) {
            if (w.id === tx.walletId || w.id === tx.toWalletId) {
              enqueueOfflineMutation(userId, {
                id: `wal-bal-${w.id}`,
                table: 'wallets',
                operation: 'update',
                payload: { balance: w.balance },
                match: { id: w.id, user_id: userId },
                queuedAt: new Date().toISOString(),
              });
            }
          }
          return;
        }
        const onErr = (msg: string) => showToast(`Sync error: ${msg}`, 'error');
        void runSupabaseSync(supabase.from('transactions').upsert(txPayload), onErr);
        for (const w of updatedWallets) {
          if (w.id === tx.walletId || w.id === tx.toWalletId) {
            syncWalletBalance(userId, w.id, w.balance, onErr);
          }
        }
      }
    },
    [data.profile.id, data.wallets, isOnline, sessionMode, showToast],
  );

  const updateTransaction = useCallback(
    (updated: Transaction) => {
      const old = data.transactions.find((t) => t.id === updated.id);
      let updatedWallets = data.wallets;
      if (old) {
        updatedWallets = data.wallets.map((w) => {
          let bal = w.balance;
          if (old.type === 'income' && w.id === old.walletId) bal -= old.amount;
          if (old.type === 'expense' && w.id === old.walletId) bal += old.amount;
          if (old.type === 'transfer') {
            if (w.id === old.walletId) bal += old.amount;
            if (w.id === old.toWalletId) bal -= old.amount;
          }
          if (updated.type === 'income' && w.id === updated.walletId) bal += updated.amount;
          if (updated.type === 'expense' && w.id === updated.walletId) bal -= updated.amount;
          if (updated.type === 'transfer') {
            if (w.id === updated.walletId) bal -= updated.amount;
            if (w.id === updated.toWalletId) bal += updated.amount;
          }
          return { ...w, balance: bal };
        });
      }
      setData((prev) => ({
        ...prev,
        wallets: updatedWallets,
        transactions: prev.transactions.map((t) => (t.id === updated.id ? updated : t)),
      }));
      showToast('Transaction updated', 'success');
      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        const onErr = (msg: string) => showToast(`Sync error: ${msg}`, 'error');
        void runSupabaseSync(
          supabase
            .from('transactions')
            .update({
              type: updated.type,
              amount: updated.amount,
              description: updated.description,
              category_id: updated.categoryId ?? null,
              wallet_id: updated.walletId,
              to_wallet_id: updated.toWalletId ?? null,
              occurred_at: updated.occurredAt,
              memo: updated.memo ?? null,
              is_recurring: Boolean(updated.isRecurring),
              recurring_interval: updated.recurringInterval ?? null,
              receipt_url: updated.receiptName ?? null,
            })
            .eq('id', updated.id)
            .eq('user_id', userId),
          onErr,
        );
        const affectedIds = new Set(
          [old?.walletId, old?.toWalletId, updated.walletId, updated.toWalletId].filter(Boolean),
        );
        for (const w of updatedWallets) {
          if (affectedIds.has(w.id)) {
            syncWalletBalance(userId, w.id, w.balance, onErr);
          }
        }
      }
    },
    [data.profile.id, data.transactions, data.wallets, sessionMode, showToast],
  );

  const deleteTransaction = useCallback(
    (id: string) => {
      const target = data.transactions.find((t) => t.id === id);
      if (!target) return;
      const updatedWallets = data.wallets.map((w) => {
        if (target.type === 'income' && w.id === target.walletId) return { ...w, balance: w.balance - target.amount };
        if (target.type === 'expense' && w.id === target.walletId) return { ...w, balance: w.balance + target.amount };
        if (target.type === 'transfer') {
          if (w.id === target.walletId) return { ...w, balance: w.balance + target.amount };
          if (w.id === target.toWalletId) return { ...w, balance: w.balance - target.amount };
        }
        return w;
      });
      setData((prev) => ({
        ...prev,
        wallets: updatedWallets,
        transactions: prev.transactions.filter((t) => t.id !== id),
      }));
      showToast('Transaction deleted', 'info');
      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        const onErr = (msg: string) => showToast(`Sync error: ${msg}`, 'error');
        void runSupabaseSync(
          supabase.from('transactions').delete().eq('id', id).eq('user_id', userId),
          onErr,
        );
        for (const w of updatedWallets) {
          if (w.id === target.walletId || w.id === target.toWalletId) {
            syncWalletBalance(userId, w.id, w.balance, onErr);
          }
        }
      }
    },
    [data.profile.id, data.transactions, data.wallets, sessionMode, showToast],
  );

  const transferBetweenWallets = useCallback(
    ({
      fromWalletId,
      toWalletId,
      amount,
      description = 'Wallet transfer',
      occurredAt = new Date().toISOString(),
    }: {
      fromWalletId: string;
      toWalletId: string;
      amount: number;
      description?: string;
      occurredAt?: string;
    }): { error?: string } => {
      if (amount <= 0) return { error: 'Enter an amount greater than zero.' };
      if (fromWalletId === toWalletId) return { error: 'Source and destination wallets must be different.' };

      if (sessionMode === 'supabase' && supabase) {
        const tempId = makeId('tx');
        supabase
          .rpc('transfer_between_wallets', {
            p_from_wallet_id: fromWalletId,
            p_to_wallet_id: toWalletId,
            p_amount: amount,
            p_description: description,
            p_occurred_at: occurredAt,
          })
          .then(({ data: remoteTxId, error }) => {
            if (error) {
              showToast(`Transfer sync error: ${error.message}`, 'error');
            } else if (typeof remoteTxId === 'string') {
              setData((prev) => ({
                ...prev,
                transactions: prev.transactions.map((t) =>
                  t.id === tempId ? { ...t, id: remoteTxId } : t,
                ),
              }));
            }
          });
        setData((prev) => ({
          ...prev,
          wallets: prev.wallets.map((w) =>
            w.id === fromWalletId
              ? { ...w, balance: w.balance - amount }
              : w.id === toWalletId
                ? { ...w, balance: w.balance + amount }
                : w,
          ),
          transactions: [
            {
              id: tempId,
              type: 'transfer',
              amount,
              description,
              walletId: fromWalletId,
              toWalletId,
              occurredAt,
            },
            ...prev.transactions,
          ],
        }));
        showToast('Transfer completed', 'success');
        return {};
      }

      addTransaction({
        type: 'transfer',
        amount,
        description,
        walletId: fromWalletId,
        toWalletId,
        occurredAt,
      });
      return {};
    },
    [addTransaction, sessionMode, showToast],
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
        void runSupabaseSync(
          supabase.from('wallets').insert({
            id,
            user_id: data.profile.id,
            name: wallet.name,
            type: wallet.type,
            currency: wallet.currency,
            balance: wallet.balance,
            color: wallet.color,
            icon: wallet.icon,
            sort_order: sortOrder,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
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

      const hasTransactions = walletHasTransactions(wallet.id, data.transactions);
      const validation = validateWalletInput({
        walletId: wallet.id,
        name: wallet.name,
        type: wallet.type,
        icon: wallet.icon,
        color: wallet.color,
        balanceInput: wallet.balance,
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
            .select('id, name, type, currency, balance, color, icon, sort_order')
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
              ...remote,
              categories: remote.categories.filter(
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
      isOnline,
      sessionMode,
      showToast,
    ],
  );

  const deleteWallet = useCallback(
    (id: string) => {
      setData((prev) => ({
        ...prev,
        wallets: prev.wallets.filter((w) => w.id !== id),
      }));
      showToast('Wallet removed', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('wallets').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  // Budgets
  const upsertBudget = useCallback(
    (budget: Omit<Budget, 'id'>) => {
      const existing = data.budgets.find(
        (b) => b.categoryId === budget.categoryId && b.monthKey === budget.monthKey,
      );
      const id = existing ? existing.id : makeId('bud');
      setData((prev) => {
        if (existing) {
          return {
            ...prev,
            budgets: prev.budgets.map((b) =>
              b.id === existing.id ? { ...b, amount: budget.amount } : b,
            ),
          };
        }
        return {
          ...prev,
          budgets: [...prev.budgets, { ...budget, id }],
        };
      });
      showToast('Budget saved', 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('budgets').upsert(
            {
              id,
              user_id: data.profile.id,
              category_id: budget.categoryId,
              amount: budget.amount,
              month_key: budget.monthKey,
            },
            { onConflict: 'user_id,category_id,month_key' },
          ),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.budgets, data.profile.id, sessionMode, showToast],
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
      setData((prev) => ({ ...prev, goals: [...prev.goals, { ...goal, id }] }));
      showToast(`Goal "${goal.name}" created`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('goals').insert({
            id,
            user_id: data.profile.id,
            name: goal.name,
            icon: goal.icon,
            color: goal.color,
            target_amount: goal.targetAmount,
            current_amount: goal.currentAmount,
            target_date: goal.targetDate ?? null,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const addMoneyToGoal = useCallback(
    (goalId: string, amount: number, walletId?: string) => {
      if (amount <= 0) return;
      const targetGoal = data.goals.find((g) => g.id === goalId);
      const targetWallet = walletId ? data.wallets.find((w) => w.id === walletId) : undefined;
      setData((prev) => ({
        ...prev,
        goals: prev.goals.map((g) =>
          g.id === goalId ? { ...g, currentAmount: g.currentAmount + amount } : g,
        ),
        wallets: walletId
          ? prev.wallets.map((w) =>
              w.id === walletId ? { ...w, balance: w.balance - amount } : w,
            )
          : prev.wallets,
      }));
      showToast('Contribution added to goal', 'success');
      if (sessionMode === 'supabase' && supabase && targetGoal) {
        const onErr = (msg: string) => showToast(`Sync error: ${msg}`, 'error');
        void runSupabaseSync(
          supabase
            .from('goals')
            .update({ current_amount: targetGoal.currentAmount + amount })
            .eq('id', goalId)
            .eq('user_id', data.profile.id),
          onErr,
        );
        if (targetWallet) {
          syncWalletBalance(data.profile.id, targetWallet.id, targetWallet.balance - amount, onErr);
        }
      }
    },
    [data.goals, data.profile.id, data.wallets, sessionMode, showToast],
  );

  const deleteGoal = useCallback(
    (id: string) => {
      setData((prev) => ({ ...prev, goals: prev.goals.filter((g) => g.id !== id) }));
      showToast('Goal deleted', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('goals').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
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
  const addBill = useCallback(
    (bill: Omit<Bill, 'id'>) => {
      const id = makeId('bill');
      setData((prev) => ({ ...prev, bills: [...prev.bills, { ...bill, id }] }));
      showToast(`Bill "${bill.name}" added`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('bills').insert({
            id,
            user_id: data.profile.id,
            name: bill.name,
            amount: bill.amount,
            due_date: bill.dueDate,
            status: bill.status,
            reminder_days_before: bill.reminderDaysBefore,
            category_id: bill.categoryId ?? null,
            wallet_id: bill.walletId ?? null,
            paid_at: bill.paidAt ?? null,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const markBillPaid = useCallback(
    (id: string) => {
      const target = data.bills.find((b) => b.id === id);
      if (!target || target.status === 'paid') return;
      const paidAt = new Date().toISOString();
      const wallet = target.walletId
        ? data.wallets.find((w) => w.id === target.walletId)
        : data.wallets[0];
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
          }
        : null;

      setData((prev) => ({
        ...prev,
        bills: prev.bills.map((b) => (b.id === id ? { ...b, status: 'paid', paidAt } : b)),
        wallets: wallet
          ? prev.wallets.map((w) =>
              w.id === wallet.id ? { ...w, balance: w.balance - target.amount } : w,
            )
          : prev.wallets,
        transactions: newTx ? [newTx, ...prev.transactions] : prev.transactions,
      }));
      showToast('Bill marked as paid', 'success');

      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        const onErr = (msg: string) => showToast(`Sync error: ${msg}`, 'error');
        void runSupabaseSync(
          supabase
            .from('bills')
            .update({ status: 'paid', paid_at: paidAt })
            .eq('id', id)
            .eq('user_id', userId),
          onErr,
        );
        if (newTx && wallet) {
          void runSupabaseSync(
            supabase.from('transactions').insert({
              id: newTx.id,
              user_id: userId,
              type: newTx.type,
              amount: newTx.amount,
              description: newTx.description,
              category_id: newTx.categoryId ?? null,
              wallet_id: newTx.walletId,
              occurred_at: newTx.occurredAt,
              memo: newTx.memo ?? null,
            }),
            onErr,
          );
          syncWalletBalance(userId, wallet.id, wallet.balance - target.amount, onErr);
        }
      }
    },
    [data.bills, data.categories, data.profile.id, data.wallets, sessionMode, showToast],
  );

  const deleteBill = useCallback(
    (id: string) => {
      setData((prev) => ({ ...prev, bills: prev.bills.filter((b) => b.id !== id) }));
      showToast('Bill deleted', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('bills').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  // Loans
  const addLoan = useCallback(
    (loan: Omit<Loan, 'id'>) => {
      const id = makeId('loan');
      setData((prev) => ({ ...prev, loans: [...prev.loans, { ...loan, id }] }));
      showToast(`Loan "${loan.name}" added`, 'success');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('loans').insert({
            id,
            user_id: data.profile.id,
            name: loan.name,
            counterparty: loan.counterparty,
            direction: loan.direction,
            total_amount: loan.totalAmount,
            remaining_amount: loan.remainingAmount,
            due_date: loan.dueDate ?? null,
            wallet_id: loan.walletId ?? null,
          }),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
  );

  const recordLoanRepayment = useCallback(
    (loanId: string, amount: number) => {
      if (amount <= 0) return;
      const loan = data.loans.find((l) => l.id === loanId);
      if (!loan) return;
      const applied = Math.min(amount, loan.remainingAmount);
      const nextRemaining = Math.max(0, loan.remainingAmount - applied);
      const wallet = loan.walletId
        ? data.wallets.find((w) => w.id === loan.walletId)
        : data.wallets[0];
      const isOwedByMe = loan.direction === 'owed_by_me';
      const nextBalance = wallet
        ? isOwedByMe
          ? wallet.balance - applied
          : wallet.balance + applied
        : undefined;

      setData((prev) => ({
        ...prev,
        loans: prev.loans.map((l) =>
          l.id === loanId ? { ...l, remainingAmount: nextRemaining } : l,
        ),
        wallets:
          wallet && nextBalance !== undefined
            ? prev.wallets.map((w) => (w.id === wallet.id ? { ...w, balance: nextBalance } : w))
            : prev.wallets,
      }));
      showToast('Repayment recorded', 'success');

      if (sessionMode === 'supabase' && supabase) {
        const userId = data.profile.id;
        const onErr = (msg: string) => showToast(`Sync error: ${msg}`, 'error');
        void runSupabaseSync(
          supabase
            .from('loans')
            .update({ remaining_amount: nextRemaining })
            .eq('id', loanId)
            .eq('user_id', userId),
          onErr,
        );
        if (wallet && nextBalance !== undefined) {
          syncWalletBalance(userId, wallet.id, nextBalance, onErr);
        }
      }
    },
    [data.loans, data.profile.id, data.wallets, sessionMode, showToast],
  );

  const deleteLoan = useCallback(
    (id: string) => {
      setData((prev) => ({ ...prev, loans: prev.loans.filter((l) => l.id !== id) }));
      showToast('Loan removed', 'info');
      if (sessionMode === 'supabase' && supabase) {
        void runSupabaseSync(
          supabase.from('loans').delete().eq('id', id).eq('user_id', data.profile.id),
          (msg) => showToast(`Sync error: ${msg}`, 'error'),
        );
      }
    },
    [data.profile.id, sessionMode, showToast],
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

  const refreshFromCloud = useCallback(async () => {
    if (sessionMode !== 'supabase' || !supabase || !data.profile.id) return;
    try {
      const remote = await fetchOrSeedUserDataset(
        data.profile.id,
        data.profile.email,
        data.profile.fullName,
      );
      setData((prev) => ({
        ...remote,
        categories: remote.categories.filter(
          (c) => !pendingDeletedCategoryIdsRef.current.has(c.id),
        ),
        profile: { ...remote.profile, authProvider: prev.profile.authProvider },
      }));
    } catch {
      // ignore transient refresh failure
    }
  }, [data.profile.email, data.profile.fullName, data.profile.id, sessionMode]);

  // Notifications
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
      deleteBudget,
      addGoal,
      addMoneyToGoal,
      deleteGoal,
      addAssetLiability,
      deleteAssetLiability,
      addInvestment,
      updateInvestmentValue,
      deleteInvestment,
      addSubscription,
      toggleSubscriptionStatus,
      deleteSubscription,
      addBill,
      markBillPaid,
      deleteBill,
      addLoan,
      recordLoanRepayment,
      deleteLoan,
      addCategory,
      updateCategory,
      reorderCategory,
      deleteCategory,
      refreshFromCloud,
      markNotificationRead,
      markAllNotificationsRead,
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
      deleteBudget,
      addGoal,
      addMoneyToGoal,
      deleteGoal,
      addAssetLiability,
      deleteAssetLiability,
      addInvestment,
      updateInvestmentValue,
      deleteInvestment,
      addSubscription,
      toggleSubscriptionStatus,
      deleteSubscription,
      addBill,
      markBillPaid,
      deleteBill,
      addLoan,
      recordLoanRepayment,
      deleteLoan,
      addCategory,
      updateCategory,
      reorderCategory,
      deleteCategory,
      refreshFromCloud,
      markNotificationRead,
      markAllNotificationsRead,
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
