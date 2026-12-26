import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatDayMonth, formatMoney, formatMonthLabel, formatTimeShort } from '../lib/format';
import { computeMonthlySummary } from '../lib/finance';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { getInitialSelectedCalendarDay } from '../lib/calendar';

export function CalendarPage() {
  const { data, selectedMonth, setSelectedMonth, setRoute } = useLedger();
  const [selectedDay, setSelectedDay] = useState<number>(() =>
    getInitialSelectedCalendarDay(selectedMonth),
  );

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;
  const summary = computeMonthlySummary(data.transactions, selectedMonth);

  const [year, month] = selectedMonth.split('-').map(Number);
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstWeekday = new Date(year, month - 1, 1).getDay();

  const shiftMonth = (delta: number) => {
    const d = new Date(year, month - 1 + delta, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    setSelectedMonth(key);
    setSelectedDay(getInitialSelectedCalendarDay(key));
  };

  const dayItems = useMemo(() => {
    const datePrefix = `${selectedMonth}-${String(selectedDay).padStart(2, '0')}`;
    const txs = data.transactions.filter((t) => t.occurredAt.startsWith(datePrefix));
    const bills = data.bills.filter((b) => b.dueDate === datePrefix);
    return { txs, bills };
  }, [data.transactions, data.bills, selectedMonth, selectedDay]);

  const daySummary = useMemo(() => {
    let net = 0;
    for (const tx of dayItems.txs) {
      if (tx.type === 'income') net += tx.amount;
      else if (tx.type === 'expense') net -= tx.amount;
    }
    return net;
  }, [dayItems.txs]);

  const catMap = new Map(data.categories.map((c) => [c.id, c]));
  const walletMap = new Map(data.wallets.map((w) => [w.id, w]));

  const weekdayHeaders =
    data.profile.firstDayOfWeek === 'monday'
      ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const leadingBlanks =
    data.profile.firstDayOfWeek === 'monday' ? (firstWeekday + 6) % 7 : firstWeekday;

  return (
    <div className="space-y-5">
      {/* Monthly KPI strip */}
      <section className="ledger-card p-5 grid grid-cols-3 gap-4">
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Income
          </div>
          <div className="text-[20px] font-bold tabular-nums mt-0.5">
            {formatMoney(summary.income, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Expenses
          </div>
          <div className="text-[20px] font-bold tabular-nums mt-0.5">
            {formatMoney(summary.expenses, currency, { masked })}
          </div>
        </div>
        <div>
          <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
            Net cash flow
          </div>
          <div className="text-[20px] font-bold tabular-nums mt-0.5">
            {formatMoney(summary.netCashFlow, currency, { masked })}
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Calendar Grid */}
        <section className="lg:col-span-7 ledger-card p-5">
          <div className="flex items-center justify-between mb-5">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="Previous month"
              className="w-9 h-9 min-h-0 rounded-xl"
              style={{ color: 'var(--muted)' }}
            >
              <ChevronLeft size={18} />
            </button>
            <h2 className="text-[16px] font-semibold">{formatMonthLabel(selectedMonth)}</h2>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="Next month"
              className="w-9 h-9 min-h-0 rounded-xl"
              style={{ color: 'var(--muted)' }}
            >
              <ChevronRight size={18} />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[12px] mb-2" style={{ color: 'var(--muted)' }}>
            {weekdayHeaders.map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: leadingBlanks }).map((_, i) => (
              <div key={`blank-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const prefix = `${selectedMonth}-${String(day).padStart(2, '0')}`;
              const hasInc = data.transactions.some((t) => t.type === 'income' && t.occurredAt.startsWith(prefix));
              const hasExp = data.transactions.some((t) => t.type === 'expense' && t.occurredAt.startsWith(prefix));
              const hasBill =
                data.bills.some((b) => b.dueDate === prefix) ||
                data.subscriptions.some((s) => s.status === 'active' && s.nextRenewalDate === prefix);
              const isSelected = day === selectedDay;

              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => setSelectedDay(day)}
                  className="flex-col min-h-[52px] rounded-xl text-[13px] gap-1"
                  style={{
                    background: isSelected ? 'var(--accent-soft)' : 'transparent',
                    border: isSelected ? '1px solid var(--accent)' : '1px solid transparent',
                    color: 'var(--text)',
                  }}
                >
                  <span className="font-medium">{day}</span>
                  <div className="flex items-center gap-1 h-2">
                    {hasBill && <span className="w-1.5 h-1.5 rounded-full bg-[#A791FF]" />}
                    {hasInc && <span className="text-[10px] leading-none text-[#44D9AA]">+</span>}
                    {hasExp && <span className="text-[10px] leading-none text-[#FF7E91]">-</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Selected Day Details */}
        <section className="lg:col-span-5 ledger-card p-5">
          <div className="mb-4">
            <h2 className="text-[16px]">
              {formatDayMonth(`${selectedMonth}-${String(selectedDay).padStart(2, '0')}`)} {year}
            </h2>
            <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--muted)' }}>
              Net cash flow · {formatMoney(daySummary, currency, { masked })}
            </p>
          </div>

          <div className="space-y-3">
            {dayItems.bills.map((bill) => (
              <div
                key={bill.id}
                onClick={() => setRoute('bills')}
                className="flex items-center justify-between gap-3 py-2 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <CategoryIcon icon="lightbulb" color="#A791FF" />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-medium truncate">{bill.name}</div>
                    <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                      {formatDayMonth(bill.dueDate)} · {bill.status === 'due_today' ? 'Due today' : bill.status}
                    </div>
                  </div>
                </div>
                <span className="text-[13.5px] font-semibold tabular-nums">
                  {formatMoney(bill.amount, currency, { masked })}
                </span>
              </div>
            ))}

            {dayItems.txs.map((tx) => {
              const cat = tx.categoryId ? catMap.get(tx.categoryId) : undefined;
              const wal = walletMap.get(tx.walletId);
              return (
                <div key={tx.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="flex items-center gap-3 min-w-0">
                    <CategoryIcon icon={cat?.icon ?? 'tag'} color={cat?.color ?? '#A791FF'} />
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium truncate">{tx.description}</div>
                      <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                        {formatDayMonth(tx.occurredAt)} · {formatTimeShort(tx.occurredAt)} · {wal?.name}
                      </div>
                    </div>
                  </div>
                  <span
                    className="text-[13.5px] font-semibold tabular-nums"
                    style={{ color: tx.type === 'income' ? 'var(--pos)' : 'var(--neg)' }}
                  >
                    {tx.type === 'income' ? '+' : '-'}
                    {formatMoney(tx.amount, currency, { masked })}
                  </span>
                </div>
              );
            })}

            {dayItems.bills.length === 0 && dayItems.txs.length === 0 && (
              <p className="py-8 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
                No transactions or scheduled bills on this day.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Scheduled payments */}
      <section className="ledger-card p-5">
        <div className="mb-3">
          <div className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-[#A791FF]" />
            <h2>Scheduled payments</h2>
          </div>
          <p className="text-[12.5px] mt-0.5" style={{ color: 'var(--muted)' }}>
            Bills, renewals and loan due dates · {formatMonthLabel(selectedMonth)}
          </p>
        </div>

        <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
          {data.bills.map((bill) => (
            <div key={bill.id} className="py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <CategoryIcon icon="lightbulb" color={bill.status === 'overdue' ? '#FF7E91' : '#A791FF'} />
                <div>
                  <div className="text-[14px] font-medium">{bill.name}</div>
                  <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                    {formatDayMonth(bill.dueDate)} ·{' '}
                    <span style={{ color: bill.status === 'overdue' ? 'var(--neg)' : 'var(--muted)' }}>
                      {bill.status === 'due_today'
                        ? 'Due today'
                        : bill.status === 'overdue'
                          ? 'Overdue'
                          : bill.status === 'paid'
                            ? 'Paid'
                            : 'Upcoming'}
                    </span>
                  </div>
                </div>
              </div>
              <span className="text-[14px] font-semibold tabular-nums">
                {formatMoney(bill.amount, currency, { masked })}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
