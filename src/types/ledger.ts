import type {
  InvestmentTrackingSettings,
  InvestmentTxRecord,
  WatchlistItem,
} from '../features/investments/types/market';

export type ThemeMode = 'dark' | 'light';
export type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP';
export type WalletType = 'bank' | 'cash' | 'credit_card' | 'savings' | 'other';
export type TransactionType = 'income' | 'expense' | 'transfer';
export type CategoryType = 'expense' | 'income';
export type BillingCycle = 'weekly' | 'monthly' | 'yearly';
export type BillStatus = 'upcoming' | 'due_today' | 'overdue' | 'paid';
export type LoanDirection = 'owed_by_me' | 'owed_to_me';
export type InvestmentAssetType = 'mutual_fund' | 'stock' | 'gold' | 'fixed_deposit' | 'crypto' | 'other';
export type LoanInterestPeriod = 'annual' | 'monthly';
export type LoanCalculationMethod = 'reducing_balance' | 'flat' | 'zero_interest';
export type LoanTxType = 'repayment' | 'interest' | 'adjustment' | 'disbursement';
export type GoalTxType = 'contribution' | 'adjustment';
export type NotificationKind = 'bill' | 'budget' | 'goal' | 'loan' | 'debt' | 'transaction' | 'system';

export type AppRoute =
  | 'overview'
  | 'transactions'
  | 'calendar'
  | 'statistics'
  | 'wallets'
  | 'budgets'
  | 'goals'
  | 'saving-challenges'
  | 'net-worth'
  | 'investments'
  | 'subscriptions'
  | 'bills'
  | 'loans'
  | 'reminders'
  | 'categories'
  | 'insights'
  | 'settings'
  | 'design-system'
  | 'more';

export type ReminderCategory =
  | 'electricity_bill'
  | 'water_bill'
  | 'credit_card_payment'
  | 'emi'
  | 'subscription_renewal'
  | 'budget_alert'
  | 'savings_goal'
  | 'custom';

export type ReminderRepeatFrequency = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly';
export type ReminderStatus = 'pending' | 'completed' | 'snoozed' | 'dismissed' | 'overdue';

export interface Profile {
  id: string;
  fullName: string;
  accountLabel: string;
  email: string;
  avatarUrl?: string | null;
  authProvider?: 'email' | 'google' | 'demo';
  appearance: ThemeMode;
  currency: CurrencyCode;
  firstDayOfWeek: 'sunday' | 'monday';
  startupScreen: AppRoute;
  language: string;
  timezone: string;
  budgetWarnings: boolean;
  billReminders: boolean;
  remindersEnabled: boolean;
  reminderSound: 'default' | 'chime' | 'silent';
  pushNotificationsEnabled: boolean;
  maskAmounts: boolean;
  pinEnabled: boolean;
  pinHash?: string;
  biometricEnabled: boolean;
}

export interface Wallet {
  id: string;
  name: string;
  type: WalletType;
  currency: CurrencyCode;
  balance: number;
  creditLimit?: number;
  statementDay?: number;
  dueDay?: number;
  color: string;
  icon: string;
  sortOrder: number;
}

export interface Category {
  id: string;
  name: string;
  type: CategoryType;
  icon: string;
  color: string;
  sortOrder: number;
  isAiCreated?: boolean;
}

export interface Transaction {
  id: string;
  type: TransactionType;
  amount: number;
  description: string;
  categoryId?: string;
  walletId: string;
  toWalletId?: string;
  occurredAt: string; // ISO string
  memo?: string;
  isRecurring?: boolean;
  recurringInterval?: 'daily' | 'weekly' | 'monthly' | 'yearly';
  receiptName?: string;
  financialRecordId?: string;
  financialRecordKind?: 'bill' | 'loan' | 'challenge';
}

export interface Budget {
  id: string;
  categoryId?: string;
  isOverall?: boolean;
  amount: number;
  monthKey: string; // YYYY-MM
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
}

export interface Goal {
  id: string;
  name: string;
  icon: string;
  color: string;
  targetAmount: number;
  currentAmount: number;
  targetDate?: string; // YYYY-MM-DD
  description?: string;
  imageUrl?: string;
  appliedContributionIds?: string[];
}

export interface GoalTransaction {
  id: string;
  goalId: string;
  walletId?: string;
  type: GoalTxType;
  amount: number;
  note?: string;
  previousBalance: number;
  newBalance: number;
  occurredAt: string;
}

export interface AssetLiability {
  id: string;
  name: string;
  kind: 'asset' | 'liability';
  category: string;
  value: number;
  icon: string;
}

export interface Investment {
  id: string;
  name: string;
  assetType: InvestmentAssetType;
  investedAmount: number;
  currentValue: number;
  purchasedAt: string; // YYYY-MM-DD
  notes?: string;
}

export interface Subscription {
  id: string;
  name: string;
  amount: number;
  billingCycle: BillingCycle;
  nextRenewalDate: string; // YYYY-MM-DD
  status: 'active' | 'cancelled';
  categoryId?: string;
  walletId?: string;
  icon: string;
}

export interface Bill {
  id: string;
  name: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD
  status: BillStatus;
  reminderDaysBefore: number;
  categoryId?: string;
  walletId?: string;
  paidAt?: string;
}

export interface Loan {
  id: string;
  name: string;
  counterparty: string;
  direction: LoanDirection;
  totalAmount: number;
  remainingAmount: number;
  interestRate?: number;
  interestRatePeriod?: LoanInterestPeriod;
  calculationMethod?: LoanCalculationMethod;
  durationMonths?: number;
  startDate?: string; // YYYY-MM-DD
  nextPaymentDate?: string; // YYYY-MM-DD
  description?: string;
  dueDate?: string;
  walletId?: string;
}

export interface LoanTransaction {
  id: string;
  loanId: string;
  walletId?: string;
  txType: LoanTxType;
  amount: number;
  principalAmount: number;
  interestAmount: number;
  remainingBalance: number;
  description?: string;
  occurredAt: string;
}

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  kind: NotificationKind;
  isRead: boolean;
  actionRoute?: AppRoute;
  dedupeKey?: string;
  entityId?: string;
  createdAt: string;
}

export interface UserReminder {
  id: string;
  title: string;
  description?: string;
  category: ReminderCategory;
  amount?: number;
  dueDate: string; // YYYY-MM-DD
  reminderTime: string; // HH:mm
  timezone: string;
  repeatFrequency: ReminderRepeatFrequency;
  notifyPush: boolean;
  notifyInApp: boolean;
  isActive: boolean;
  status: ReminderStatus;
  snoozedUntil?: string;
  lastNotifiedAt?: string;
  nextTriggerAt?: string;
  completedAt?: string;
  updatedAt?: string;
}

export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string;
  userAgent?: string;
  isActive: boolean;
  lastSeenAt: string;
}

export interface ReminderDeliveryLog {
  id: string;
  reminderId: string;
  scheduledFor: string;
  channel: 'push' | 'in_app';
  status: 'sent' | 'failed' | 'skipped';
  errorMessage?: string;
  deliveredAt: string;
}

export interface TelegramConnection {
  id: string;
  telegramUserId: number;
  telegramUsername?: string;
  telegramFirstName?: string;
  isActive: boolean;
  connectedAt: string;
  lastInteractionAt?: string;
}

export interface TelegramNotificationPreferences {
  receiptEnabled: boolean;
  dailyReportEnabled: boolean;
  monthlyReportEnabled: boolean;
  budgetAlertsEnabled: boolean;
  transactionEditingEnabled: boolean;
  transactionConfirmationEnabled?: boolean;
}

export interface ExtractedReceiptItem {
  name: string;
  price?: number;
}

export interface ExtractedReceiptData {
  merchant: string | null;
  amount: number | null;
  currency: CurrencyCode;
  date: string | null;
  time?: string | null;
  items: ExtractedReceiptItem[];
  tax?: number | null;
  discount?: number | null;
  paymentMethod?: string | null;
  suggestedDescription?: string | null;
  suggestedCategory: string | null;
  proposedNewCategory?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  categoryCreatedByAi?: boolean;
  receiptReference?: string | null;
  notes?: string | null;
  uncertainFields: string[];
}

export interface ReceiptScanRecord {
  id: string;
  source: 'telegram' | 'web' | 'android';
  status: 'pending' | 'editing' | 'confirmed' | 'cancelled' | 'expired' | 'failed' | 'offline_draft';
  extracted: ExtractedReceiptData;
  idempotencyKey: string;
  transactionId?: string;
  thumbnailDataUrl?: string;
  createdAt: string;
  expiresAt?: string;
}

export interface LedgerDataset {
  profile: Profile;
  wallets: Wallet[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  goals: Goal[];
  goalTransactions?: GoalTransaction[];
  savingChallenges?: import('../lib/savingChallenges').SavingChallenge[];
  assetsLiabilities: AssetLiability[];
  investments: Investment[];
  subscriptions: Subscription[];
  bills: Bill[];
  loans: Loan[];
  loanTransactions?: LoanTransaction[];
  notifications: AppNotification[];
  reminders: UserReminder[];
  pushSubscriptions: PushSubscriptionRecord[];
  reminderDeliveryLogs: ReminderDeliveryLog[];
  telegramConnection?: TelegramConnection | null;
  telegramPreferences?: TelegramNotificationPreferences;
  receiptScans: ReceiptScanRecord[];
  investmentTracking?: InvestmentTrackingSettings;
  investmentTransactions?: InvestmentTxRecord[];
  stockWatchlist?: WatchlistItem[];
}
