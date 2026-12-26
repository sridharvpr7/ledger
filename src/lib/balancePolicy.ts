import type { Transaction, Wallet } from '../types/ledger';

export interface WalletBalanceDelta {
  walletId: string;
  delta: number;
}

export interface NegativeBalanceImpactItem {
  wallet: Wallet;
  currentBalance: number;
  nextBalance: number;
  shortfall: number;
}

export interface NegativeBalanceImpactResult {
  requiresConfirmation: boolean;
  affectedWallets: NegativeBalanceImpactItem[];
}

export interface WalletShortfall {
  wallet: Wallet;
  shortfall: number;
}

export interface CreditCardSummary {
  wallet: Wallet;
  creditLimit: number;
  availableCredit: number;
  usedCredit: number;
  overLimitAmount: number;
  utilizationPct: number;
  statementDay: number;
  dueDay: number;
  statementPeriodStart: string;
  statementPeriodEnd: string;
  nextDueDate: string;
  statementCharges: number;
  statementPayments: number;
  statementOutstanding: number;
  currentCycleSpend: number;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toLocalDateStr(year: number, monthIndex0: number, day: number): string {
  const d = new Date(year, monthIndex0, day);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function clampLocalDay(year: number, monthIndex0: number, day: number): number {
  const maxDay = new Date(year, monthIndex0 + 1, 0).getDate();
  return Math.min(Math.max(1, Math.trunc(day)), maxDay);
}

function extractLocalIsoDate(occurredAt: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(occurredAt)) return occurredAt;
  const parsed = new Date(occurredAt);
  if (Number.isNaN(parsed.getTime())) return occurredAt.slice(0, 10);
  return `${parsed.getFullYear()}-${pad2(parsed.getMonth() + 1)}-${pad2(parsed.getDate())}`;
}

/**
 * Evaluates whether a set of wallet balance deltas creates a negative balance
 * or makes an existing negative balance more negative on any non-credit-card wallet.
 * Credit card wallets are excluded because they use separate credit-usage logic.
 */
export function evaluateNegativeBalanceImpact(
  wallets: ReadonlyArray<Wallet>,
  deltas: ReadonlyArray<WalletBalanceDelta>,
): NegativeBalanceImpactResult {
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const netByWallet = new Map<string, number>();

  for (const item of deltas) {
    if (!item.walletId || !Number.isFinite(item.delta) || item.delta === 0) continue;
    netByWallet.set(item.walletId, roundMoney((netByWallet.get(item.walletId) ?? 0) + item.delta));
  }

  const affectedWallets: NegativeBalanceImpactItem[] = [];
  for (const [walletId, delta] of netByWallet.entries()) {
    const wallet = walletMap.get(walletId);
    if (!wallet || wallet.type === 'credit_card') continue;
    const currentBalance = roundMoney(wallet.balance);
    const nextBalance = roundMoney(currentBalance + delta);
    if (nextBalance < 0 && nextBalance < currentBalance) {
      affectedWallets.push({
        wallet,
        currentBalance,
        nextBalance,
        shortfall: roundMoney(Math.abs(nextBalance)),
      });
    }
  }

  return {
    requiresConfirmation: affectedWallets.length > 0,
    affectedWallets,
  };
}

export function computeTransactionWalletDeltas(
  tx: Pick<Transaction, 'type' | 'amount' | 'walletId' | 'toWalletId'>,
  previous?: Pick<Transaction, 'type' | 'amount' | 'walletId' | 'toWalletId'> | null,
): WalletBalanceDelta[] {
  const deltas: WalletBalanceDelta[] = [];

  if (previous) {
    if (previous.type === 'income') {
      deltas.push({ walletId: previous.walletId, delta: -previous.amount });
    } else if (previous.type === 'expense') {
      deltas.push({ walletId: previous.walletId, delta: previous.amount });
    } else if (previous.type === 'transfer') {
      deltas.push({ walletId: previous.walletId, delta: previous.amount });
      if (previous.toWalletId) {
        deltas.push({ walletId: previous.toWalletId, delta: -previous.amount });
      }
    }
  }

  if (tx.type === 'income') {
    deltas.push({ walletId: tx.walletId, delta: tx.amount });
  } else if (tx.type === 'expense') {
    deltas.push({ walletId: tx.walletId, delta: -tx.amount });
  } else if (tx.type === 'transfer') {
    deltas.push({ walletId: tx.walletId, delta: -tx.amount });
    if (tx.toWalletId) {
      deltas.push({ walletId: tx.toWalletId, delta: tx.amount });
    }
  }

  return deltas;
}

export function computeDeleteTransactionDeltas(
  tx: Pick<Transaction, 'type' | 'amount' | 'walletId' | 'toWalletId'>,
): WalletBalanceDelta[] {
  if (tx.type === 'income') {
    return [{ walletId: tx.walletId, delta: -tx.amount }];
  }
  if (tx.type === 'expense') {
    return [{ walletId: tx.walletId, delta: tx.amount }];
  }
  if (tx.type === 'transfer') {
    return [
      { walletId: tx.walletId, delta: tx.amount },
      ...(tx.toWalletId ? [{ walletId: tx.toWalletId, delta: -tx.amount }] : []),
    ];
  }
  return [];
}

/**
 * Computes live per-wallet shortfalls for non-credit-card wallets with balance < 0.
 */
export function computeWalletShortfalls(wallets: ReadonlyArray<Wallet>): WalletShortfall[] {
  return wallets
    .filter((w) => w.type !== 'credit_card' && roundMoney(w.balance) < 0)
    .map((wallet) => ({
      wallet,
      shortfall: roundMoney(Math.abs(wallet.balance)),
    }));
}

/**
 * Computes credit-limit, available credit, monthly billing-cycle statement dues,
 * and payment due date for a credit_card wallet.
 *
 * Model:
 * - wallet.balance represents remaining available credit.
 * - creditLimit defaults to wallet.creditLimit if configured, else max(wallet.balance, 0).
 * - Purchases (expense on the card) reduce available credit and add to statement charges.
 * - Repayments (transfer into the card or income on the card) restore available credit
 *   without counting as a second expense.
 */
export function computeCreditCardSummary(
  wallet: Wallet,
  transactions: ReadonlyArray<Transaction>,
  referenceDate: Date = new Date(),
): CreditCardSummary {
  const creditLimit = roundMoney(
    wallet.creditLimit !== undefined && Number.isFinite(wallet.creditLimit) && wallet.creditLimit >= 0
      ? wallet.creditLimit
      : Math.max(0, wallet.balance),
  );
  const availableCredit = roundMoney(wallet.balance);
  const usedCredit = roundMoney(Math.max(0, creditLimit - availableCredit));
  const overLimitAmount = roundMoney(Math.max(0, -availableCredit));
  const utilizationPct =
    creditLimit > 0 ? Math.min(100, Math.round((usedCredit / creditLimit) * 100)) : 0;

  const statementDay = Math.min(28, Math.max(1, Math.trunc(wallet.statementDay ?? 15)));
  const dueDay = Math.min(28, Math.max(1, Math.trunc(wallet.dueDay ?? 5)));

  const refYear = referenceDate.getFullYear();
  const refMonth = referenceDate.getMonth();
  const refDay = referenceDate.getDate();

  // Most recently closed statement end date (local timezone, e.g. IST)
  const currentMonthStmtDay = clampLocalDay(refYear, refMonth, statementDay);
  const endMonthOffset = refDay >= currentMonthStmtDay ? 0 : -1;
  const endDateObj = new Date(refYear, refMonth + endMonthOffset, 1);
  const stmtEndYear = endDateObj.getFullYear();
  const stmtEndMonth = endDateObj.getMonth();
  const stmtEndDay = clampLocalDay(stmtEndYear, stmtEndMonth, statementDay);
  const statementPeriodEnd = toLocalDateStr(stmtEndYear, stmtEndMonth, stmtEndDay);

  const prevMonthObj = new Date(stmtEndYear, stmtEndMonth - 1, 1);
  const prevYear = prevMonthObj.getFullYear();
  const prevMonth = prevMonthObj.getMonth();
  const prevStmtDay = clampLocalDay(prevYear, prevMonth, statementDay);
  const startObj = new Date(prevYear, prevMonth, prevStmtDay + 1);
  const statementPeriodStart = toLocalDateStr(
    startObj.getFullYear(),
    startObj.getMonth(),
    startObj.getDate(),
  );

  // Payment due date follows the closed statement date
  const dueMonthOffset = dueDay <= statementDay ? 1 : 0;
  const dueMonthObj = new Date(stmtEndYear, stmtEndMonth + dueMonthOffset, 1);
  const nextDueDate = toLocalDateStr(
    dueMonthObj.getFullYear(),
    dueMonthObj.getMonth(),
    clampLocalDay(dueMonthObj.getFullYear(), dueMonthObj.getMonth(), dueDay),
  );

  let statementCharges = 0;
  let statementPayments = 0;
  let currentCycleSpend = 0;
  const todayIso = toLocalDateStr(refYear, refMonth, refDay);

  for (const tx of transactions) {
    const txDate = extractLocalIsoDate(tx.occurredAt);
    if (tx.type === 'expense' && tx.walletId === wallet.id) {
      if (txDate >= statementPeriodStart && txDate <= statementPeriodEnd) {
        statementCharges = roundMoney(statementCharges + tx.amount);
      } else if (txDate > statementPeriodEnd && txDate <= todayIso) {
        currentCycleSpend = roundMoney(currentCycleSpend + tx.amount);
      }
    } else if (
      (tx.type === 'transfer' && tx.toWalletId === wallet.id) ||
      (tx.type === 'income' && tx.walletId === wallet.id)
    ) {
      if (txDate >= statementPeriodStart && txDate <= todayIso) {
        statementPayments = roundMoney(statementPayments + tx.amount);
      }
    }
  }

  // Unpaid statement due = total used credit minus unbilled spend in the current open cycle.
  // This preserves carried-over prior-cycle debt and accounts for payments made both before
  // and after statement close.
  const statementOutstanding = roundMoney(Math.max(0, usedCredit - currentCycleSpend));

  return {
    wallet,
    creditLimit,
    availableCredit,
    usedCredit,
    overLimitAmount,
    utilizationPct,
    statementDay,
    dueDay,
    statementPeriodStart,
    statementPeriodEnd,
    nextDueDate,
    statementCharges,
    statementPayments,
    statementOutstanding,
    currentCycleSpend,
  };
}
