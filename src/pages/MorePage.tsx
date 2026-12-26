import {
  Calendar,
  ChevronRight,
  CircleDollarSign,
  Clock,
  FileText,
  Gem,
  Grid3X3,
  HandCoins,
  Palette,
  PieChart,
  Settings,
  Sparkles,
  Tag,
  Target,
  TrendingUp,
} from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import type { AppRoute } from '../types/ledger';

const GROUPS: {
  title: string;
  items: { id: AppRoute; label: string; icon: React.ComponentType<{ size?: number }> }[];
}[] = [
  {
    title: 'Money management',
    items: [
      { id: 'calendar', label: 'Calendar', icon: Calendar },
      { id: 'budgets', label: 'Budgets', icon: PieChart },
      { id: 'goals', label: 'Goals', icon: Target },
      { id: 'saving-challenges', label: 'Money saving challenge', icon: Grid3X3 },
      { id: 'categories', label: 'Categories', icon: Tag },
    ],
  },
  {
    title: 'Wealth & insights',
    items: [
      { id: 'net-worth', label: 'Net worth', icon: CircleDollarSign },
      { id: 'investments', label: 'Investments', icon: TrendingUp },
      { id: 'loans', label: 'Loans & debts', icon: HandCoins },
      { id: 'insights', label: 'AI financial insights', icon: Sparkles },
    ],
  },
  {
    title: 'Scheduled payments',
    items: [
      { id: 'subscriptions', label: 'Subscriptions', icon: Gem },
      { id: 'bills', label: 'Bills & reminders', icon: FileText },
      { id: 'reminders', label: 'Reminders & alerts', icon: Clock },
    ],
  },
  {
    title: 'Account & preferences',
    items: [
      { id: 'settings', label: 'Settings', icon: Settings },
      { id: 'design-system', label: 'Design system', icon: Palette },
    ],
  },
];

export function MorePage() {
  const { setRoute } = useLedger();

  return (
    <div className="space-y-5">
      {GROUPS.map((group) => (
        <section key={group.title} className="ledger-card p-4">
          <div className="text-[12px] font-medium px-2 pb-2" style={{ color: 'var(--muted)' }}>
            {group.title}
          </div>
          <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setRoute(item.id)}
                  className="w-full justify-between px-2 py-3.5 text-[14px]"
                  style={{ color: 'var(--text)' }}
                >
                  <span className="inline-flex items-center gap-3">
                    <span style={{ color: 'var(--accent)' }}>
                      <Icon size={17} />
                    </span>
                    <span>{item.label}</span>
                  </span>
                  <ChevronRight size={16} style={{ color: 'var(--muted)' }} />
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
