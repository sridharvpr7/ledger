import { describe, expect, it } from 'vitest';
import { createDemoDataset } from '../data/defaultData';
import {
  compute30DayForecast,
  computeBudgetProgress,
  computeInvestmentSummary,
  computeMonthlySummary,
  computeNetWorth,
  computeSpendingBreakdown,
  computeSubscriptionCosts,
  computeTotalBalance,
} from '../lib/finance';
import { answerLedgerQuestion, generateInsights } from '../lib/aiInsights';
import { exportLedgerJSON, exportTransactionsCSV, parseLedgerBackupJSON } from '../lib/backup';
import { getInitialSelectedCalendarDay } from '../lib/calendar';

describe('LEDGER financial calculations', () => {
  const demo = createDemoDataset();

  it('computes total wallet balance accurately', () => {
    expect(computeTotalBalance(demo.wallets)).toBe(248550);
  });

  it('computes December 2026 monthly income, expenses, and net cash flow', () => {
    const summary = computeMonthlySummary(demo.transactions, '2026-12');
    expect(summary.income).toBe(85000);
    expect(summary.expenses).toBe(37400);
    expect(summary.netCashFlow).toBe(47600);
    expect(summary.savingsRate).toBe(56);
  });

  it('computes spending breakdown percentages', () => {
    const breakdown = computeSpendingBreakdown(demo.transactions, demo.categories, '2026-12');
    expect(breakdown[0].name).toBe('Food & Dining');
    expect(breakdown[0].amount).toBe(13200);
    expect(breakdown[0].percentage).toBe(35);
  });

  it('flags near-limit budgets accurately', () => {
    const budgets = computeBudgetProgress(
      demo.budgets,
      demo.transactions,
      demo.categories,
      '2026-12',
    );
    const shopping = budgets.find((b) => b.category?.name === 'Shopping');
    expect(shopping?.percentage).toBe(91);
    expect(shopping?.status).toBe('near_limit');
  });

  it('computes net worth from wallets, investments, assets, liabilities, and loans', () => {
    const nw = computeNetWorth(
      demo.wallets,
      demo.investments,
      demo.assetsLiabilities,
      demo.loans,
    );
    // Wallets 2,48,550 + Investments 3,89,400 + Car 6,90,000 + Receivable 5,000 = 13,32,950
    // Liabilities: Education loan 82,000 + Car loan 2,50,000 = 3,32,000
    expect(nw.totalAssets).toBe(1332950);
    expect(nw.totalLiabilities).toBe(332000);
    expect(nw.netWorth).toBe(1000950);
  });

  it('computes investment portfolio P&L', () => {
    const inv = computeInvestmentSummary(demo.investments);
    expect(inv.currentValue).toBe(389400);
    expect(inv.invested).toBe(358000);
    expect(inv.profitLoss).toBe(31400);
  });

  it('computes subscription monthly and annual costs', () => {
    const subs = computeSubscriptionCosts(demo.subscriptions);
    expect(subs.monthlyCost).toBeCloseTo(876.33, 2);
    expect(subs.annualCost).toBe(10516);
  });

  it('computes 30-day cash forecast from actual records', () => {
    const forecast = compute30DayForecast(demo, '2026-12');
    expect(forecast.startingBalance).toBe(248550);
    expect(forecast.expectedIncome).toBe(85000);
    expect(forecast.expectedExpenses).toBe(37400);
  });

  it('generates AI insights and Q&A grounded in actual records', () => {
    const insights = generateInsights(demo, '2026-12');
    expect(insights.length).toBeGreaterThanOrEqual(4);
    const answer = answerLedgerQuestion('Where did I spend most?', demo, '2026-12');
    expect(answer).toContain('Food & Dining');
  });

  it('exports and restores JSON backup cleanly and generates CSV', () => {
    const json = exportLedgerJSON(demo);
    const restored = parseLedgerBackupJSON(json);
    expect(restored.wallets.length).toBe(demo.wallets.length);
    expect(restored.transactions.length).toBe(demo.transactions.length);

    const csv = exportTransactionsCSV(demo);
    expect(csv).toContain('Swiggy');
    expect(csv).toContain('Freelance payment');
  });
});


describe('calendar selected day', () => {
  it('selects today when opening the current local month', () => {
    expect(getInitialSelectedCalendarDay('2026-12', new Date(2026, 11, 26, 12))).toBe(26);
  });

  it('selects the first day when opening a different month', () => {
    expect(getInitialSelectedCalendarDay('2026-11', new Date(2026, 11, 26, 12))).toBe(1);
  });

  it('falls back safely for an invalid month key', () => {
    expect(getInitialSelectedCalendarDay('2026-13', new Date(2026, 11, 26, 12))).toBe(26);
  });
});
