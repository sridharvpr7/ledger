import type {
  AssetLiability,
  Bill,
  Budget,
  Category,
  Investment,
  LedgerDataset,
  Loan,
  Subscription,
  Transaction,
  Wallet,
} from '../types/ledger';
import { toMonthKey } from './format';

function cents(value: number): number {
  return Math.round(value * 100);
}

function money(valueInCents: number): number {
  return valueInCents / 100;
}

function sumMoney(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += cents(value);
  return money(total);
}

function addMoney(a: number, b: number): number {
  return money(cents(a) + cents(b));
}

export interface MonthlySummary {
  income: number;
  expenses: number;
  netCashFlow: number;
  savingsRate: number;
}

export function computeTotalBalance(wallets: Wallet[]): number {
  return wallets
    .filter((w) => w.type !== 'credit_card')
    .reduce((sum, w) => addMoney(sum, w.balance), 0);
}

export function computeCreditCardDebt(wallets: Wallet[]): number {
  return wallets
    .filter((w) => w.type === 'credit_card')
    .reduce((sum, w) => {
      const limit =
        w.creditLimit !== undefined && Number.isFinite(w.creditLimit) && w.creditLimit >= 0
          ? w.creditLimit
          : Math.max(0, w.balance);
      const used = Math.max(0, limit - w.balance);
      return addMoney(sum, used);
    }, 0);
}

export function computeMonthlySummary(transactions: Transaction[], monthKey: string): MonthlySummary {
  let incomeCents = 0;
  let expenseCents = 0;

  for (const tx of transactions) {
    if (toMonthKey(tx.occurredAt) !== monthKey) continue;
    if (tx.type === 'income') incomeCents += cents(tx.amount);
    else if (tx.type === 'expense') expenseCents += cents(tx.amount);
  }

  const income = money(incomeCents);
  const expenses = money(expenseCents);
  const netCashFlow = addMoney(income, -expenses);
  const savingsRate = income > 0 ? Math.round((netCashFlow / income) * 100) : 0;
  return { income, expenses, netCashFlow, savingsRate };
}

export interface CategoryBreakdownItem {
  categoryId: string;
  name: string;
  color: string;
  amount: number;
  percentage: number;
}

export function computeSpendingBreakdown(
  transactions: Transaction[],
  categories: Category[],
  monthKey: string,
): CategoryBreakdownItem[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const totals = new Map<string, number>();
  let grandTotal = 0;

  for (const tx of transactions) {
    if (tx.type !== 'expense' || toMonthKey(tx.occurredAt) !== monthKey) continue;
    const key = tx.categoryId ?? 'uncategorized';
    totals.set(key, (totals.get(key) ?? 0) + cents(tx.amount));
    grandTotal += cents(tx.amount);
  }

  return Array.from(totals.entries())
    .map(([categoryId, amountCents]) => {
      const cat = catMap.get(categoryId);
      const amount = money(amountCents);
      return {
        categoryId,
        name: cat?.name ?? 'Other',
        color: cat?.color ?? '#A791FF',
        amount,
        percentage: grandTotal > 0 ? Math.round((amountCents / grandTotal) * 100) : 0,
      };
    })
    .sort((a, b) => b.amount - a.amount);
}

export interface CashFlowPoint {
  monthKey: string;
  label: string;
  income: number;
  expenses: number;
}

export function computeCashFlowSeries(
  transactions: Transaction[],
  endMonthKey: string,
  months = 6,
): CashFlowPoint[] {
  const [endY, endM] = endMonthKey.split('-').map(Number);
  const points: CashFlowPoint[] = [];

  for (let i = months - 1; i >= 0; i--) {
    const d = new Date(endY, endM - 1 - i, 1);
    const key = toMonthKey(d);
    const summary = computeMonthlySummary(transactions, key);
    const label = new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(d);
    points.push({
      monthKey: key,
      label,
      income: summary.income,
      expenses: summary.expenses,
    });
  }

  return points;
}

export interface BudgetProgress {
  budget: Budget;
  category?: Category;
  spent: number;
  remaining: number;
  percentage: number;
  status: 'healthy' | 'near_limit' | 'over';
}

export interface OverallBudgetProgress {
  budget: Budget;
  spent: number;
  remaining: number;
  percentage: number;
  status: 'healthy' | 'near_limit' | 'over';
}

export function computeOverallBudgetProgress(
  budgets: Budget[],
  transactions: Transaction[],
  monthKey: string,
): OverallBudgetProgress | null {
  const overall = budgets.find(
    (b) => (b.isOverall || !b.categoryId) && b.monthKey === monthKey,
  );
  if (!overall) return null;
  const spent = transactions
    .filter((tx) => {
      if (tx.type !== 'expense') return false;
      const d = tx.occurredAt.slice(0, 10);
      if (overall.startDate && d < overall.startDate) return false;
      if (overall.endDate && d > overall.endDate) return false;
      return overall.startDate || overall.endDate ? true : toMonthKey(tx.occurredAt) === monthKey;
    })
    .reduce((sum, tx) => sum + cents(tx.amount), 0);

  const cleanSpent = money(spent);
  const percentage = overall.amount > 0 ? Math.round((cleanSpent / overall.amount) * 100) : 0;
  const remaining = Math.max(0, Math.round((overall.amount - cleanSpent) * 100) / 100);
  const status: OverallBudgetProgress['status'] =
    percentage > 100 ? 'over' : percentage >= 85 ? 'near_limit' : 'healthy';

  return { budget: overall, spent: cleanSpent, remaining, percentage, status };
}

export function computeBudgetProgress(
  budgets: Budget[],
  transactions: Transaction[],
  categories: Category[],
  monthKey: string,
): BudgetProgress[] {
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const spentByCategory = new Map<string, number>();

  for (const tx of transactions) {
    if (tx.type !== 'expense' || toMonthKey(tx.occurredAt) !== monthKey || !tx.categoryId) continue;
      spentByCategory.set(tx.categoryId, (spentByCategory.get(tx.categoryId) ?? 0) + cents(tx.amount));
  }

  return budgets
    .filter((b) => b.monthKey === monthKey && !b.isOverall && Boolean(b.categoryId))
    .map((budget) => {
      const catId = budget.categoryId ?? '';
      const spent = money(spentByCategory.get(catId) ?? 0);
      const percentage = budget.amount > 0 ? Math.round((spent / budget.amount) * 100) : 0;
      const remaining = Math.max(0, addMoney(budget.amount, -spent));
      const status: BudgetProgress['status'] =
        percentage > 100 ? 'over' : percentage >= 85 ? 'near_limit' : 'healthy';

      return {
        budget,
        category: catMap.get(catId),
        spent,
        remaining,
        percentage,
        status,
      };
    });
}

export interface NetWorthSummary {
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
  walletTotal: number;
  investmentTotal: number;
  otherAssetsTotal: number;
}

export function computeNetWorth(
  wallets: Wallet[],
  investments: Investment[],
  assetsLiabilities: AssetLiability[],
  loans: Loan[],
): NetWorthSummary {
  const walletTotal = computeTotalBalance(wallets);
  const investmentTotal = sumMoney(investments.map((inv) => inv.currentValue));
  const otherAssetsTotal = assetsLiabilities
    .filter((item) => item.kind === 'asset')
    .reduce((s, item) => addMoney(s, item.value), 0);
  const receivables = loans
    .filter((l) => l.direction === 'owed_to_me')
    .reduce((s, l) => addMoney(s, l.remainingAmount), 0);

  const otherLiabilities = assetsLiabilities
    .filter((item) => item.kind === 'liability')
    .reduce((s, item) => addMoney(s, item.value), 0);
  const debtLiabilities = loans
    .filter((l) => l.direction === 'owed_by_me')
    .reduce((s, l) => addMoney(s, l.remainingAmount), 0);
  const creditCardDebt = computeCreditCardDebt(wallets);

  const totalAssets = sumMoney([walletTotal, investmentTotal, otherAssetsTotal, receivables]);
  const totalLiabilities = sumMoney([otherLiabilities, debtLiabilities, creditCardDebt]);

  return {
    totalAssets,
    totalLiabilities,
    netWorth: totalAssets - totalLiabilities,
    walletTotal,
    investmentTotal,
    otherAssetsTotal,
  };
}

export function computeInvestmentSummary(investments: Investment[]) {
  const currentValue = sumMoney(investments.map((i) => i.currentValue));
  const invested = sumMoney(investments.map((i) => i.investedAmount));
  const profitLoss = addMoney(currentValue, -invested);
  const returnPct = invested > 0 ? (profitLoss / invested) * 100 : 0;
  return { currentValue, invested, profitLoss, returnPct };
}

export function computeSubscriptionCosts(subscriptions: Subscription[]) {
  const active = subscriptions.filter((s) => s.status === 'active');
  let monthlyCost = 0;
  let annualCost = 0;

  for (const sub of active) {
    if (sub.billingCycle === 'monthly') {
      monthlyCost += sub.amount;
      annualCost += sub.amount * 12;
    } else if (sub.billingCycle === 'yearly') {
      monthlyCost += sub.amount / 12;
      annualCost += sub.amount;
    } else if (sub.billingCycle === 'weekly') {
      monthlyCost += (sub.amount * 52) / 12;
      annualCost += sub.amount * 52;
    }
  }

  return {
    monthlyCost: Number(monthlyCost.toFixed(2)),
    annualCost: Math.round(annualCost),
  };
}

export function computeBillSummary(bills: Bill[]) {
  return {
    upcoming: bills.filter((b) => b.status === 'upcoming').reduce((s, b) => s + b.amount, 0),
    dueToday: bills.filter((b) => b.status === 'due_today').reduce((s, b) => s + b.amount, 0),
    overdue: bills.filter((b) => b.status === 'overdue').reduce((s, b) => s + b.amount, 0),
  };
}

export function computeUpcomingObligationsTotal(
  bills: Bill[],
  subscriptions: Subscription[],
  loans: Loan[],
): number {
  const unpaidBills = bills
    .filter((b) => b.status !== 'paid')
    .reduce((s, b) => s + b.amount, 0);
  const activeSubs = subscriptions
    .filter((s) => s.status === 'active')
    .reduce((s, item) => s + (item.billingCycle === 'yearly' ? item.amount / 12
      : item.billingCycle === 'weekly' ? item.amount * 52 / 12 : item.amount), 0);
  const owedLoans = loans
    .filter((l) => l.direction === 'owed_by_me')
    .reduce((s, l) => s + l.remainingAmount, 0);

  return Number((unpaidBills + activeSubs + owedLoans).toFixed(2));
}

export function compute30DayForecast(data: LedgerDataset, monthKey: string) {
  const summary = computeMonthlySummary(data.transactions, monthKey);
  const startingBalance = computeTotalBalance(data.wallets);
  const unpaidBills = data.bills
    .filter((b) => b.status !== 'paid')
    .reduce((s, b) => s + b.amount, 0);
  const monthlySubs = computeSubscriptionCosts(data.subscriptions).monthlyCost;
  const projectedBalance = startingBalance + summary.netCashFlow - unpaidBills - monthlySubs;

  return {
    startingBalance,
    expectedIncome: summary.income,
    expectedExpenses: summary.expenses,
    scheduledBillsAndSubs: Math.round(unpaidBills + monthlySubs),
    projectedBalance: Math.round(projectedBalance),
  };
}
