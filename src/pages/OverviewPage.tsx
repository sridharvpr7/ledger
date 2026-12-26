import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Clock,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  Grid3X3,
  Sparkles,
  TrendingUp,
  Wallet as WalletIcon,
} from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatDateShort, formatDayMonth, formatMoney, formatTimeShort } from '../lib/format';
import {
  computeCreditCardSummary,
  computeWalletShortfalls,
} from '../lib/balancePolicy';
import {
  computeBudgetProgress,
  computeCashFlowSeries,
  computeMonthlySummary,
  computeNetWorth,
  computeOverallBudgetProgress,
  computeSpendingBreakdown,
  computeInvestmentSummary,
} from '../lib/finance';
import { generateInsights } from '../lib/aiInsights';
import { availableChallengeBalance, savedCents } from '../lib/savingChallenges';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { CashFlowAreaChart, DonutChart } from '../components/ui/Charts';
import { DEFAULT_INVESTMENT_TRACKING_SETTINGS } from '../features/investments/types/market';
import type { TransactionType } from '../types/ledger';

export function OverviewPage({
  onQuickTransaction,
  onOpenAddWallet,
}: {
  onQuickTransaction: (type: TransactionType) => void;
  onOpenAddWallet: () => void;
}) {
  const { data, selectedMonth, setRoute, updateProfile } = useLedger();
  const [cashFlowRange, setCashFlowRange] = useState<3 | 6 | 12>(6);

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;

  const totalBalance = availableChallengeBalance(data.wallets, data.savingChallenges ?? []);
  const challengeSavings = new Map<string, number>();
  for (const challenge of data.savingChallenges ?? []) {
    challengeSavings.set(challenge.currency, (challengeSavings.get(challenge.currency) ?? 0) + savedCents(challenge));
  }
  if (!challengeSavings.size) challengeSavings.set(currency, 0);
  const summary = computeMonthlySummary(data.transactions, selectedMonth);
  const cashFlowSeries = computeCashFlowSeries(data.transactions, selectedMonth, cashFlowRange);
  const breakdown = computeSpendingBreakdown(data.transactions, data.categories, selectedMonth);
  const budgets = computeBudgetProgress(data.budgets, data.transactions, data.categories, selectedMonth);
  const overallBudget = computeOverallBudgetProgress(data.budgets, data.transactions, selectedMonth);
  const netWorth = computeNetWorth(
    data.wallets,
    data.investments,
    data.assetsLiabilities,
    data.loans,
  );
  const insights = generateInsights(data, selectedMonth);
  const portfolio = computeInvestmentSummary(data.investments);
  const invTracking = data.investmentTracking ?? DEFAULT_INVESTMENT_TRACKING_SETTINGS;
  const mutualFundTotal = data.investments
    .filter((i) => i.assetType === 'mutual_fund')
    .reduce((sum, i) => sum + i.currentValue, 0);

  const catMap = new Map(data.categories.map((c) => [c.id, c]));
  const walletMap = new Map(data.wallets.map((w) => [w.id, w]));
  const walletShortfalls = computeWalletShortfalls(data.wallets);
  const creditCards = data.wallets
    .filter((w) => w.type === 'credit_card')
    .map((w) => computeCreditCardSummary(w, data.transactions));

  const recentTx = [...data.transactions]
    .sort((a, b) => new Date(b.occurredAt).getTime() - new Date(a.occurredAt).getTime())
    .slice(0, 6);

  const upcomingBills = data.bills.filter((b) => b.status !== 'paid').slice(0, 3);
  const leadInsight = insights[0];

  return (
    <div className="space-y-5">
      {walletShortfalls.length > 0 && (
        <section
          role="alert"
          aria-label="Negative balance alerts"
          className="ledger-card p-4 md:p-5 space-y-3"
          style={{
            background: 'var(--neg-soft)',
            border: '1px solid rgba(255, 126, 145, 0.45)',
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertTriangle size={18} style={{ color: 'var(--neg)' }} />
              <div>
                <h2 className="text-[15px] font-semibold">Negative balance alert</h2>
                <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
                  Add income or transfer funds to clear your wallet shortfall.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onQuickTransaction('income')}
                className="ledger-btn-secondary min-h-[34px] text-[12px] px-3"
              >
                Add income
              </button>
              <button
                type="button"
                onClick={() => setRoute('wallets')}
                className="ledger-btn-secondary min-h-[34px] text-[12px] px-3"
              >
                Wallets
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {walletShortfalls.map(({ wallet, shortfall }) => (
              <div
                key={wallet.id}
                className="rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2"
                style={{ background: 'var(--panel)', border: '1px solid var(--edge)' }}
              >
                <span className="text-[13.5px] font-medium truncate">{wallet.name}</span>
                <span className="text-[13px] font-semibold tabular-nums shrink-0" style={{ color: 'var(--neg)' }}>
                  Shortfall {formatMoney(shortfall, wallet.currency, { masked })}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <button type="button" className="ledger-card p-4 w-full justify-between text-left"
        onClick={() => setRoute('saving-challenges')}>
        <span className="inline-flex items-center gap-3"><Grid3X3 size={20} style={{ color: 'var(--accent)' }} />
          <span>Money saving challenge</span></span><ChevronRight size={18} />
      </button>
      {/* Row 1: Hero Gradient Balance Card + My Wallets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div
          className="lg:col-span-8 rounded-2xl p-6 md:p-7 text-white relative overflow-hidden flex flex-col justify-between min-h-[215px]"
          style={{
            background: 'linear-gradient(125deg, #7B4DFF 0%, #5E3AE8 48%, #4C2FD6 100%)',
          }}
        >
          {/* Decorative wave SVG */}
          <svg
            viewBox="0 0 400 220"
            className="absolute right-0 bottom-0 w-[320px] h-[220px] opacity-30 pointer-events-none"
            fill="none"
          >
            {Array.from({ length: 20 }).map((_, i) => (
              <path
                key={i}
                d={`M ${40 + i * 7} 220 Q ${190 + i * 4} ${70 + i * 4}, 400 ${20 + i * 9}`}
                stroke="#E0D7FF"
                strokeWidth="1.1"
              />
            ))}
          </svg>

          <div className="relative z-10">
            <div className="flex items-center gap-2 text-white/85 text-[13px] font-medium">
              <span>Total balance</span>
              <button
                type="button"
                onClick={() => updateProfile({ maskAmounts: !masked })}
                aria-label={masked ? 'Show amounts' : 'Hide amounts'}
                className="min-h-0 w-7 h-7 rounded-lg hover:bg-white/15 text-white/90"
              >
                {masked ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-1">
              <div className="text-[34px] md:text-[42px] font-bold tracking-tight tabular-nums">
                {formatMoney(totalBalance, currency, { masked })}
              </div>
              <div className="rounded-xl bg-white/15 px-3 py-2">
                <div className="text-[12px] text-white/85">Challenge savings</div>
                {[...challengeSavings].map(([code, cents]) => <div key={code} className="font-semibold tabular-nums">
                  {masked ? '••••' : new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US',
                    { style: 'currency', currency: code }).format(cents / 100)}
                </div>)}
              </div>
            </div>

            <div className="inline-flex items-center gap-2 mt-2">
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11.5px] font-medium">
                <TrendingUp size={12} /> Savings rate {summary.savingsRate}%
              </span>
              <span className="text-[12px] text-white/80">available after challenge savings</span>
            </div>
          </div>

          <div className="relative z-10 grid grid-cols-3 gap-4 pt-5 mt-4 border-t border-white/15">
            <div>
              <div className="flex items-center gap-1 text-[12px] text-white/80">
                <ArrowDownLeft size={13} /> Income
              </div>
              <div className="text-[16px] md:text-[18px] font-semibold tabular-nums mt-0.5">
                {formatMoney(summary.income, currency, { masked })}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1 text-[12px] text-white/80">
                <ArrowUpRight size={13} /> Expenses
              </div>
              <div className="text-[16px] md:text-[18px] font-semibold tabular-nums mt-0.5">
                {formatMoney(summary.expenses, currency, { masked })}
              </div>
            </div>
            <div>
              <div className="flex items-center gap-1 text-[12px] text-white/80">
                <TrendingUp size={13} /> Net cash flow
              </div>
              <div className="text-[16px] md:text-[18px] font-semibold tabular-nums mt-0.5">
                {formatMoney(summary.netCashFlow, currency, { masked })}
              </div>
            </div>
          </div>
        </div>

        {/* My Wallets */}
        <section className="lg:col-span-4 ledger-card p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-3">
            <h2>My wallets</h2>
            <button
              type="button"
              onClick={() => setRoute('wallets')}
              className="min-h-0 text-[13px] font-medium"
              style={{ color: 'var(--accent)' }}
            >
              View all <ArrowRight size={14} />
            </button>
          </div>
          <div className="space-y-2.5">
            {data.wallets.slice(0, 3).map((wallet) => (
              <button
                key={wallet.id}
                type="button"
                onClick={() => setRoute('wallets')}
                data-interactive-row
                className="w-full justify-between px-3 py-2.5 rounded-xl transition-colors"
                style={{ border: '1px solid var(--edge)', background: 'var(--field)' }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CategoryIcon icon={wallet.icon} color={wallet.color} boxSize={36} size={16} />
                  <span className="text-[13.5px] font-medium truncate">{wallet.name}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[13.5px] font-semibold tabular-nums">
                    {formatMoney(wallet.balance, currency, { masked })}
                  </span>
                  <ChevronRight size={15} style={{ color: 'var(--muted)' }} />
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>

      {creditCards.length > 0 && (
        <section className="ledger-card p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CreditCard size={17} style={{ color: 'var(--accent)' }} />
              <h2>Credit cards</h2>
            </div>
            <button
              type="button"
              onClick={() => setRoute('wallets')}
              className="min-h-0 text-[13px] font-medium"
              style={{ color: 'var(--accent)' }}
            >
              Manage <ArrowRight size={14} />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {creditCards.map((cc) => (
              <div
                key={cc.wallet.id}
                className="rounded-xl p-3.5 space-y-2"
                style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-semibold truncate">{cc.wallet.name}</span>
                  <span className="text-[11.5px]" style={{ color: 'var(--muted)' }}>
                    Due {formatDateShort(cc.nextDueDate)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 text-[12px] tabular-nums">
                  <span style={{ color: 'var(--muted)' }}>
                    Avail{' '}
                    <strong style={{ color: 'var(--text)' }}>
                      {formatMoney(cc.availableCredit, cc.wallet.currency, { masked })}
                    </strong>
                  </span>
                  <span style={{ color: 'var(--muted)' }}>
                    Stmt due{' '}
                    <strong style={{ color: cc.statementOutstanding > 0 ? 'var(--warn)' : 'var(--text)' }}>
                      {formatMoney(cc.statementOutstanding, cc.wallet.currency, { masked })}
                    </strong>
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Row 2: Quick Actions */}
      <div className="grid grid-cols-4 gap-2.5 md:gap-3.5">
        <button
          type="button"
          onClick={() => onQuickTransaction('income')}
          className="ledger-card px-2 py-3 md:px-4 md:py-3.5 flex-col md:flex-row justify-center gap-1.5 md:gap-3 hover:border-[var(--accent)]"
        >
          <span
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--pos-soft)', color: 'var(--pos)' }}
          >
            <ArrowDownLeft size={17} />
          </span>
          <span className="text-[11.5px] md:text-[13.5px] font-medium text-center leading-tight">
            Add income
          </span>
        </button>

        <button
          type="button"
          onClick={() => onQuickTransaction('expense')}
          className="ledger-card px-2 py-3 md:px-4 md:py-3.5 flex-col md:flex-row justify-center gap-1.5 md:gap-3 hover:border-[var(--accent)]"
        >
          <span
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--neg-soft)', color: 'var(--neg)' }}
          >
            <ArrowUpRight size={17} />
          </span>
          <span className="text-[11.5px] md:text-[13.5px] font-medium text-center leading-tight">
            Add expense
          </span>
        </button>

        <button
          type="button"
          onClick={() => onQuickTransaction('transfer')}
          className="ledger-card px-2 py-3 md:px-4 md:py-3.5 flex-col md:flex-row justify-center gap-1.5 md:gap-3 hover:border-[var(--accent)]"
        >
          <span
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <ArrowLeftRight size={17} />
          </span>
          <span className="text-[11.5px] md:text-[13.5px] font-medium text-center leading-tight">
            Transfer
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenAddWallet}
          className="ledger-card px-2 py-3 md:px-4 md:py-3.5 flex-col md:flex-row justify-center gap-1.5 md:gap-3 hover:border-[var(--accent)]"
        >
          <span
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ background: 'rgba(91, 155, 255, 0.14)', color: '#5B9BFF' }}
          >
            <WalletIcon size={17} />
          </span>
          <span className="text-[11.5px] md:text-[13.5px] font-medium text-center leading-tight">
            Add wallet
          </span>
        </button>
      </div>

      {/* Row 3: Indian Markets */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h2>Indian markets</h2>
            <span
              className="text-[11px] font-medium rounded-md px-2 py-0.5"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              Not connected
            </span>
            <span
              className="hidden sm:inline-flex items-center gap-1 text-[11.5px]"
              style={{ color: 'var(--muted)' }}
            >
              <Clock size={12} /> Market feed offline
            </span>
          </div>
          <button
            type="button"
            onClick={() => setRoute('investments')}
            className="min-h-0 text-[13px] font-medium"
            style={{ color: 'var(--accent)' }}
          >
            Investments <ArrowRight size={14} />
          </button>
        </div>

        {!invTracking.nseEnabled && !invTracking.bseEnabled ? (
          <div
            className="ledger-card p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
              NSE and BSE stock tracking are currently disabled. Enable them in Settings once an authorized provider is configured.
            </p>
            <button
              type="button"
              onClick={() => setRoute('settings')}
              className="ledger-btn-secondary min-h-[34px] text-[12px] px-3"
            >
              Market settings
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {[
              ...(invTracking.nseEnabled ? [{ name: 'NIFTY 50', exchange: 'NSE' }] : []),
              ...(invTracking.bseEnabled ? [{ name: 'SENSEX', exchange: 'BSE' }] : []),
            ].map((idx) => (
              <button
                key={idx.name}
                type="button"
                onClick={() => setRoute('investments')}
                className="ledger-card p-5 text-left flex flex-col items-stretch justify-between gap-3"
              >
                <div className="flex items-center justify-between gap-2 w-full">
                  <div className="flex items-center gap-2">
                    <span className="text-[14px] font-semibold">{idx.name}</span>
                    <span
                      className="text-[10.5px] font-medium rounded px-1.5 py-0.5"
                      style={{ background: 'var(--field)', color: 'var(--muted)', border: '1px solid var(--edge)' }}
                    >
                      {idx.exchange}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 text-[11.5px]" style={{ color: 'var(--muted)' }}>
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--muted)' }} />
                    Provider unavailable <ChevronRight size={13} />
                  </span>
                </div>

                <div className="flex items-end justify-between gap-4 w-full">
                  <div>
                    <div className="text-[24px] font-bold tabular-nums leading-tight">—</div>
                    <p className="text-[12px] mt-1" style={{ color: 'var(--muted)' }}>
                      Verified index data unavailable
                    </p>
                  </div>
                  <div
                    className="h-10 w-28 rounded-lg flex items-center justify-center text-[11px]"
                    style={{ background: 'var(--field)', color: 'var(--muted)', border: '1px dashed var(--edge)' }}
                  >
                    Not configured
                  </div>
                </div>

                <div
                  className="grid grid-cols-4 gap-2 pt-3 border-t text-[11.5px] w-full"
                  style={{ borderColor: 'var(--edge)', color: 'var(--muted)' }}
                >
                  {['Prev. close', 'Open', 'High', 'Low'].map((label) => (
                    <div key={label}>
                      <div>{label}</div>
                      <strong className="block mt-0.5 tabular-nums" style={{ color: 'var(--text)' }}>
                        —
                      </strong>
                    </div>
                  ))}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Row 4: Portfolio Snapshot */}
      <section className="ledger-card p-5 md:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div
              className="text-[11px] font-semibold tracking-[0.06em] uppercase"
              style={{ color: 'var(--muted)' }}
            >
              Investment portfolio
            </div>
            <h2 className="mt-0.5">Portfolio snapshot</h2>
          </div>
          <button
            type="button"
            onClick={() => setRoute('investments')}
            className="ledger-btn-secondary min-h-[38px] text-[13px]"
          >
            View investments
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="rounded-xl p-4" style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}>
            <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
              Recorded value
            </div>
            <div className="flex items-baseline justify-between gap-2 mt-1">
              <strong className="text-[22px] md:text-[24px] font-bold tabular-nums">
                {formatMoney(portfolio.currentValue, currency, { masked })}
              </strong>
              <span
                className="text-[12px] font-medium tabular-nums"
                style={{ color: portfolio.profitLoss >= 0 ? 'var(--pos)' : 'var(--neg)' }}
              >
                {formatMoney(portfolio.profitLoss, currency, { masked, signed: true })}
                {!masked && portfolio.invested > 0 ? ` (${portfolio.returnPct.toFixed(2)}%)` : ''}
              </span>
            </div>
          </div>

          <div className="rounded-xl p-4" style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}>
            <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
              Holdings
            </div>
            <strong className="block text-[22px] md:text-[24px] font-bold tabular-nums mt-1">
              {data.investments.length}
            </strong>
          </div>
        </div>

        <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
          Invested {formatMoney(portfolio.invested, currency, { masked })}
          {invTracking.mutualFundsEnabled
            ? ` · Mutual funds ${formatMoney(mutualFundTotal, currency, { masked })}`
            : ''}{' '}
          · Values reflect recorded holdings.
        </p>
      </section>

      {/* Row 5: Cash Flow (left) + AI Insights & Net Worth stack (right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-8 ledger-card p-5 md:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2>Cash flow</h2>
              <div className="flex items-center gap-4 mt-1.5 text-[12px]">
                <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--muted)' }}>
                  <span className="w-2 h-2 rounded-full bg-[#A791FF]" /> Income
                </span>
                <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--muted)' }}>
                  <span className="w-2 h-2 rounded-full bg-[#44D9AA]" /> Expenses
                </span>
              </div>
            </div>

            <select
              aria-label="Cash flow range"
              value={cashFlowRange}
              onChange={(e) => setCashFlowRange(Number(e.target.value) as 3 | 6 | 12)}
              className="ledger-field w-auto min-w-[140px] min-h-[38px] text-[13px]"
            >
              <option value={3}>Last 3 months</option>
              <option value={6}>Last 6 months</option>
              <option value={12}>Last 12 months</option>
            </select>
          </div>

          <CashFlowAreaChart data={cashFlowSeries} currency={currency} masked={masked} />
        </section>

        <div className="lg:col-span-4 flex flex-col gap-5">
          <section className="ledger-card p-5 flex-1 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Sparkles size={17} style={{ color: 'var(--accent)' }} />
                <h2>AI insights</h2>
              </div>
              <button
                type="button"
                onClick={() => setRoute('insights')}
                className="min-h-0 text-[13px] font-medium"
                style={{ color: 'var(--accent)' }}
              >
                Explore <ArrowRight size={14} />
              </button>
            </div>
            {leadInsight ? (
              <div>
                <div className="text-[18px] font-semibold leading-snug mb-1.5">
                  {leadInsight.title}
                </div>
                <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--muted)' }}>
                  {leadInsight.body}
                </p>
              </div>
            ) : (
              <p className="text-[13px]" style={{ color: 'var(--muted)' }}>
                Record transactions to generate calculated insights.
              </p>
            )}
          </section>

          <section className="ledger-card p-5 flex-1 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-2">
              <h2>Net worth</h2>
              <button
                type="button"
                onClick={() => setRoute('net-worth')}
                className="min-h-0 text-[13px] font-medium"
                style={{ color: 'var(--accent)' }}
              >
                Details <ArrowRight size={14} />
              </button>
            </div>
            <div>
              <div className="text-[24px] font-bold tabular-nums">
                {formatMoney(netWorth.netWorth, currency, { masked })}
              </div>
              <p className="text-[12.5px] mt-1.5 tabular-nums" style={{ color: 'var(--muted)' }}>
                Assets {formatMoney(netWorth.totalAssets, currency, { masked })} · Liabilities{' '}
                {formatMoney(netWorth.totalLiabilities, currency, { masked })}
              </p>
            </div>
          </section>
        </div>
      </div>

      {/* Row 6: Planning Trio (Budgets, Savings goals, Upcoming bills) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className="ledger-card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2>Budgets</h2>
            <button
              type="button"
              onClick={() => setRoute('budgets')}
              className="min-h-0 text-[13px] font-medium"
              style={{ color: 'var(--accent)' }}
            >
              View all <ArrowRight size={14} />
            </button>
          </div>
          <div className="space-y-4">
            {overallBudget && (
              <div
                className="rounded-xl p-3"
                style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
              >
                <div className="flex items-center justify-between text-[13px] mb-1.5">
                  <span className="font-semibold">Overall Monthly Budget</span>
                  <span
                    className="tabular-nums text-[12px] font-medium"
                    style={{
                      color:
                        overallBudget.status === 'over'
                          ? 'var(--neg)'
                          : overallBudget.status === 'near_limit'
                            ? 'var(--warn)'
                            : 'var(--accent)',
                    }}
                  >
                    {overallBudget.percentage}%
                  </span>
                </div>
                <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--surface)' }}>
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.min(100, overallBudget.percentage)}%`,
                      background:
                        overallBudget.status === 'over'
                          ? 'var(--neg)'
                          : overallBudget.status === 'near_limit'
                            ? 'var(--warn)'
                            : 'var(--accent)',
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11.5px] mt-1.5 tabular-nums" style={{ color: 'var(--muted)' }}>
                  <span>
                    {formatMoney(overallBudget.spent, currency, { masked })} of{' '}
                    {formatMoney(overallBudget.budget.amount, currency, { masked })}
                  </span>
                  <span>{formatMoney(overallBudget.remaining, currency, { masked })} left</span>
                </div>
              </div>
            )}
            {budgets.length === 0 && !overallBudget ? (
              <p className="text-[13px]" style={{ color: 'var(--muted)' }}>
                No budgets set for this month.
              </p>
            ) : (
              budgets.slice(0, 3).map((b) => (
                <div key={b.budget.id}>
                  <div className="flex items-center justify-between text-[13px] mb-1.5">
                    <span className="font-medium">{b.category?.name ?? 'Category'}</span>
                    <span
                      className="tabular-nums text-[12px] font-medium"
                      style={{
                        color:
                          b.status === 'over'
                            ? 'var(--neg)'
                            : b.status === 'near_limit'
                              ? 'var(--warn)'
                              : 'var(--muted)',
                      }}
                    >
                      {b.percentage}%{b.status === 'near_limit' ? ' · Near limit' : b.status === 'over' ? ' · Over' : ''}
                    </span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--field)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.min(100, b.percentage)}%`,
                        background:
                          b.status === 'over'
                            ? 'var(--neg)'
                            : b.status === 'near_limit'
                              ? 'var(--warn)'
                              : b.category?.color ?? 'var(--accent)',
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11.5px] mt-1.5 tabular-nums" style={{ color: 'var(--muted)' }}>
                    <span>
                      {formatMoney(b.spent, currency, { masked })} of {formatMoney(b.budget.amount, currency, { masked })}
                    </span>
                    <span>Monthly</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="ledger-card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2>Savings goals</h2>
            <button
              type="button"
              onClick={() => setRoute('goals')}
              className="min-h-0 text-[13px] font-medium"
              style={{ color: 'var(--accent)' }}
            >
              View all <ArrowRight size={14} />
            </button>
          </div>
          <div className="space-y-4">
            {data.goals.length === 0 ? (
              <p className="text-[13px]" style={{ color: 'var(--muted)' }}>
                No savings goals yet.
              </p>
            ) : (
              data.goals.slice(0, 3).map((goal) => {
                const pct =
                  goal.targetAmount > 0
                    ? Math.min(100, Math.round((goal.currentAmount / goal.targetAmount) * 100))
                    : 0;
                return (
                  <div key={goal.id}>
                    <div className="flex items-center justify-between text-[13px] mb-1.5">
                      <span className="font-medium">{goal.name}</span>
                      <span className="tabular-nums text-[12px]" style={{ color: 'var(--muted)' }}>
                        {pct}%
                      </span>
                    </div>
                    <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--field)' }}>
                      <div
                        className="h-full rounded-full"
                        style={{ width: `${pct}%`, background: goal.color }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11.5px] mt-1.5 tabular-nums" style={{ color: 'var(--muted)' }}>
                      <span>
                        {formatMoney(goal.currentAmount, currency, { masked })} of{' '}
                        {formatMoney(goal.targetAmount, currency, { masked })}
                      </span>
                      {goal.targetDate && <span>{formatDayMonth(goal.targetDate)}</span>}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <section className="ledger-card p-5">
          <div className="flex items-center justify-between mb-4">
            <h2>Upcoming bills</h2>
            <button
              type="button"
              onClick={() => setRoute('bills')}
              className="min-h-0 text-[13px] font-medium"
              style={{ color: 'var(--accent)' }}
            >
              View all <ArrowRight size={14} />
            </button>
          </div>
          <div className="space-y-2.5">
            {upcomingBills.length === 0 ? (
              <p className="text-[13px]" style={{ color: 'var(--muted)' }}>
                No upcoming bills.
              </p>
            ) : (
              upcomingBills.map((bill) => {
                const statusColor =
                  bill.status === 'overdue'
                    ? 'var(--neg)'
                    : bill.status === 'due_today'
                      ? 'var(--warn)'
                      : 'var(--muted)';
                return (
                  <button
                    key={bill.id}
                    type="button"
                    onClick={() => setRoute('bills')}
                    data-interactive-row
                    className="w-full justify-between px-2.5 py-2 rounded-xl text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                          background: bill.status === 'overdue' ? 'var(--neg-soft)' : 'var(--accent-soft)',
                          color: bill.status === 'overdue' ? 'var(--neg)' : 'var(--accent)',
                        }}
                      >
                        <FileText size={16} />
                      </span>
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium truncate">{bill.name}</div>
                        <div className="text-[11.5px] truncate" style={{ color: 'var(--muted)' }}>
                          {formatDayMonth(bill.dueDate)} ·{' '}
                          <span style={{ color: statusColor }}>
                            {bill.status === 'due_today'
                              ? 'Due today'
                              : bill.status === 'overdue'
                                ? 'Overdue'
                                : 'Upcoming'}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[13.5px] font-semibold tabular-nums">
                        {formatMoney(bill.amount, currency, { masked })}
                      </span>
                      <ChevronRight size={14} style={{ color: 'var(--muted)' }} />
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Row 7: Spending Breakdown + Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <section className="lg:col-span-6 ledger-card p-5 md:p-6 flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4">
            <h2>Spending breakdown</h2>
            <button
              type="button"
              onClick={() => setRoute('statistics')}
              className="min-h-0 text-[13px] font-medium"
              style={{ color: 'var(--accent)' }}
            >
              Details <ArrowRight size={14} />
            </button>
          </div>

          <DonutChart
            slices={breakdown.map((b) => ({
              label: b.name,
              value: b.amount,
              percentage: b.percentage,
              color: b.color,
            }))}
            centerValue={formatMoney(summary.expenses, currency, { masked })}
            emptyText="No expenses recorded this month."
          />
        </section>

        <section className="lg:col-span-6 ledger-card p-5 md:p-6">
          <div className="flex items-center justify-between mb-4">
            <h2>Recent transactions</h2>
            <button
              type="button"
              onClick={() => setRoute('transactions')}
              className="min-h-0 text-[13px] font-medium"
              style={{ color: 'var(--accent)' }}
            >
              View all <ArrowRight size={14} />
            </button>
          </div>

          {recentTx.length === 0 ? (
            <p className="py-8 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
              No activity yet
            </p>
          ) : (
            <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
              {recentTx.map((tx) => {
                const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
                const wal = walletMap.get(tx.walletId);
                return (
                  <div key={tx.id} data-interactive-row className="py-2.5 px-1.5 -mx-1.5 rounded-xl flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <CategoryIcon
                        icon={cat?.icon ?? (tx.type === 'transfer' ? 'repeat' : 'tag')}
                        color={cat?.color ?? '#A791FF'}
                      />
                      <div className="min-w-0">
                        <div className="text-[13.5px] font-medium truncate">{tx.description}</div>
                        <div className="text-[11.5px] truncate" style={{ color: 'var(--muted)' }}>
                          {formatDayMonth(tx.occurredAt)} · {formatTimeShort(tx.occurredAt)} ·{' '}
                          {wal?.name ?? 'Wallet'}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {cat && (
                        <span className="hidden sm:inline text-[11.5px]" style={{ color: 'var(--muted)' }}>
                          {cat.name}
                        </span>
                      )}
                      <span
                        className="text-[13.5px] font-semibold tabular-nums"
                        style={{
                          color:
                            tx.type === 'income'
                              ? 'var(--pos)'
                              : tx.type === 'expense'
                                ? 'var(--neg)'
                                : 'var(--text)',
                        }}
                      >
                        {tx.type === 'income' ? '+' : tx.type === 'expense' ? '-' : ''}
                        {formatMoney(tx.amount, currency, { masked })}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
