import { useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  BarChart3,
  Bell,
  Calendar,
  ChevronDown,
  CircleDollarSign,
  Clock,
  FileText,
  Gem,
  HandCoins,
  Grid3X3,
  Home,
  LayoutGrid,
  Menu,
  Moon,
  MoreHorizontal,
  PieChart,
  Plus,
  Settings,
  Sparkles,
  Sun,
  Tag,
  Target,
  TrendingUp,
  Wallet as WalletIcon,
  WifiOff,
  X,
} from 'lucide-react';
import { useLedger } from '../../store/LedgerContext';
import type { AppRoute } from '../../types/ledger';
import { formatMonthLabel, getGreeting } from '../../lib/format';
import { ExpensaLogo } from '../ui/Logo';

interface NavItem {
  id: AppRoute;
  label: string;
  icon: React.ComponentType<{ size?: number }>;
}

const MAIN_MENU: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
  { id: 'calendar', label: 'Calendar', icon: Calendar },
  { id: 'statistics', label: 'Statistics', icon: BarChart3 },
  { id: 'wallets', label: 'Wallets', icon: WalletIcon },
];

const PLANNING_MENU: NavItem[] = [
  { id: 'budgets', label: 'Budgets', icon: PieChart },
  { id: 'goals', label: 'Goals', icon: Target },
  { id: 'saving-challenges', label: 'Money saving challenge', icon: Grid3X3 },
  { id: 'net-worth', label: 'Net worth', icon: CircleDollarSign },
  { id: 'investments', label: 'Investments', icon: TrendingUp },
  { id: 'subscriptions', label: 'Subscriptions', icon: Gem },
  { id: 'bills', label: 'Bills & reminders', icon: FileText },
  { id: 'reminders', label: 'Reminders & alerts', icon: Clock },
  { id: 'loans', label: 'Loans & debts', icon: HandCoins },
  { id: 'categories', label: 'Categories', icon: Tag },
];

const FOOTER_MENU: NavItem[] = [
  { id: 'insights', label: 'AI financial insights', icon: Sparkles },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const PAGE_TITLES: Record<AppRoute, string> = {
  overview: 'Overview',
  transactions: 'Transactions',
  calendar: 'Calendar',
  statistics: 'Statistics',
  wallets: 'Wallets',
  budgets: 'Budgets',
  goals: 'Goals',
  'saving-challenges': 'Money saving challenge',
  'net-worth': 'Net worth',
  investments: 'Investments',
  subscriptions: 'Subscriptions',
  bills: 'Bills & reminders',
  reminders: 'Reminders & alerts',
  loans: 'Loans & debts',
  categories: 'Categories',
  insights: 'AI financial insights',
  settings: 'Settings',
  'design-system': 'Design system',
  more: 'More',
};

const AVAILABLE_MONTHS = ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07'];

export function AppShell({
  children,
  onOpenNotifications,
  onOpenAddTransaction,
  primaryAction,
}: {
  children: React.ReactNode;
  onOpenNotifications: () => void;
  onOpenAddTransaction: () => void;
  primaryAction?: { label: string; onClick: () => void } | null;
}) {
  const {
    data,
    route,
    setRoute,
    selectedMonth,
    setSelectedMonth,
    updateProfile,
    isOnline,
    toast,
    clearToast,
  } = useLedger();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const unreadCount = data.notifications.filter((n) => !n.isRead).length;
  const isDark = data.profile.appearance === 'dark';

  const toggleTheme = () => {
    updateProfile({ appearance: isDark ? 'light' : 'dark' });
  };

  const renderNavButton = (item: NavItem) => {
    const Icon = item.icon;
    const active = route === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          setRoute(item.id);
          setDrawerOpen(false);
        }}
        aria-current={active ? 'page' : undefined}
        className="app-nav-item w-full justify-start px-3.5 rounded-xl text-[13.5px] min-h-[42px]"
        style={{
          background: active
            ? 'linear-gradient(90deg, rgba(167,145,255,0.22) 0%, rgba(167,145,255,0.06) 100%)'
            : 'transparent',
          color: active ? 'var(--text)' : 'var(--muted)',
          border: active ? '1px solid rgba(167,145,255,0.25)' : '1px solid transparent',
        }}
      >
        <span style={{ color: active ? 'var(--accent)' : 'var(--muted)' }}>
          <Icon size={17} />
        </span>
        <span className="truncate">{item.label}</span>
      </button>
    );
  };

  const showMonthPicker =
    route === 'overview' || route === 'statistics' || route === 'budgets' || route === 'insights';

  const todayFormatted = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(2026, 11, 23));

  return (
    <div className="min-h-screen flex flex-col lg:flex-row" style={{ background: 'var(--bg)' }}>
      {/* Desktop Sidebar */}
      <aside
        className="hidden lg:flex lg:flex-col lg:w-[250px] lg:shrink-0 lg:sticky lg:top-0 lg:h-screen px-4 py-5 overflow-y-auto"
        style={{
          background: 'var(--side)',
          borderRight: '1px solid var(--edge)',
        }}
      >
        <div className="px-2 pb-6">
          <button
            type="button"
            onClick={() => setRoute('overview')}
            className="min-h-0 px-0 justify-start"
          >
            <ExpensaLogo size="sm" />
          </button>
        </div>

        <div className="space-y-1">
          <div
            className="px-3 pb-1.5 text-[11px] font-semibold tracking-[0.06em] uppercase"
            style={{ color: 'var(--muted)' }}
          >
            Main menu
          </div>
          {MAIN_MENU.map(renderNavButton)}
        </div>

        <div className="space-y-1 mt-6">
          <div
            className="px-3 pb-1.5 text-[11px] font-semibold tracking-[0.06em] uppercase"
            style={{ color: 'var(--muted)' }}
          >
            Planning
          </div>
          {PLANNING_MENU.map(renderNavButton)}
        </div>

        <div className="mt-auto pt-6 space-y-2" style={{ borderTop: '1px solid var(--edge)' }}>
          <button
            type="button"
            onClick={() => setRoute('settings')}
            className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left hover:bg-white/5"
          >
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-white text-[12px] font-semibold overflow-hidden shrink-0"
              style={{ background: 'var(--accent-solid)' }}
            >
              {data.profile.avatarUrl ? (
                <img
                  src={data.profile.avatarUrl}
                  alt={data.profile.fullName}
                  className="w-full h-full object-cover"
                />
              ) : (
                data.profile.fullName.charAt(0).toUpperCase()
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-medium truncate" style={{ color: 'var(--text)' }}>
                {data.profile.fullName}
              </div>
              <div className="text-[11px] truncate" style={{ color: 'var(--muted)' }}>
                {data.profile.accountLabel}
              </div>
            </div>
          </button>
          {FOOTER_MENU.map(renderNavButton)}
        </div>
      </aside>

      {/* Mobile Top Bar */}
      <header
        className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3"
        style={{
          background: 'var(--side)',
          borderBottom: '1px solid var(--edge)',
        }}
      >
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
            className="w-10 h-10 min-h-0 rounded-xl"
            style={{ color: 'var(--text)' }}
          >
            <Menu size={20} />
          </button>
          <button
            type="button"
            onClick={() => setRoute('overview')}
            className="min-h-0 px-0"
          >
            <ExpensaLogo size="sm" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {!isOnline && (
            <span
              title="Offline mode"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px]"
              style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
            >
              <WifiOff size={13} />
            </span>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Change theme"
            className="w-10 h-10 min-h-0 rounded-xl"
            style={{ color: 'var(--muted)' }}
          >
            {isDark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label="Notifications"
            className="relative w-10 h-10 min-h-0 rounded-xl"
            style={{ color: 'var(--muted)' }}
          >
            <Bell size={18} />
            {unreadCount > 0 && (
              <span
                className="absolute top-2 right-2 w-2 h-2 rounded-full"
                style={{ background: 'var(--neg)' }}
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setRoute('settings')}
            aria-label="Profile & settings"
            className="w-9 h-9 min-h-0 rounded-full font-semibold text-[13px] text-white overflow-hidden"
            style={{ background: 'var(--accent-solid)' }}
          >
            {data.profile.avatarUrl ? (
              <img
                src={data.profile.avatarUrl}
                alt={data.profile.fullName}
                className="w-full h-full object-cover"
              />
            ) : (
              data.profile.fullName.charAt(0).toUpperCase()
            )}
          </button>
        </div>
      </header>

      {/* Mobile Slide-Out Menu Drawer */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          style={{ background: 'rgba(6, 8, 14, 0.72)' }}
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="w-[280px] max-w-[85vw] h-full p-5 overflow-y-auto flex flex-col"
            style={{ background: 'var(--side)', borderRight: '1px solid var(--edge)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-6">
              <span className="text-[16px] font-semibold">Menu</span>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Close menu"
                className="w-10 h-10 min-h-0 rounded-xl"
                style={{ color: 'var(--muted)' }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-1">
              <div
                className="px-3 pb-1.5 text-[11px] font-semibold tracking-[0.06em] uppercase"
                style={{ color: 'var(--muted)' }}
              >
                Main menu
              </div>
              {MAIN_MENU.map(renderNavButton)}
            </div>

            <div className="space-y-1 mt-6">
              <div
                className="px-3 pb-1.5 text-[11px] font-semibold tracking-[0.06em] uppercase"
                style={{ color: 'var(--muted)' }}
              >
                Planning
              </div>
              {PLANNING_MENU.map(renderNavButton)}
            </div>

            <div className="mt-6 pt-4 space-y-1" style={{ borderTop: '1px solid var(--edge)' }}>
              {FOOTER_MENU.map(renderNavButton)}
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 px-4 md:px-7 py-5 md:py-6 pb-24 lg:pb-10">
        <div className="max-w-[1220px] mx-auto">
          {/* Page Header */}
          <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
            <div>
              {route === 'overview' ? (
                <>
                  <h1>
                    {getGreeting(new Date(2026, 11, 23, 13, 30))}, {data.profile.fullName}
                  </h1>
                  <p className="text-[13px] mt-0.5" style={{ color: 'var(--muted)' }}>
                    {todayFormatted}
                  </p>
                </>
              ) : (
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setRoute('overview')}
                    aria-label="Back to overview"
                    className="w-10 h-10 min-h-0 rounded-xl"
                    style={{ color: 'var(--text)' }}
                  >
                    <ArrowLeft size={20} />
                  </button>
                  <h1>{PAGE_TITLES[route]}</h1>
                </div>
              )}
            </div>

            <div className="hidden lg:flex items-center gap-2.5">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label="Toggle theme"
                className="w-11 h-11 rounded-xl"
                style={{
                  background: 'var(--panel)',
                  border: '1px solid var(--edge)',
                  color: 'var(--text)',
                }}
              >
                {isDark ? <Sun size={18} /> : <Moon size={18} />}
              </button>

              <button
                type="button"
                onClick={onOpenNotifications}
                aria-label="Open notifications"
                className="relative w-11 h-11 rounded-xl"
                style={{
                  background: 'var(--panel)',
                  border: '1px solid var(--edge)',
                  color: 'var(--text)',
                }}
              >
                <Bell size={18} />
                {unreadCount > 0 && (
                  <span
                    className="absolute top-2.5 right-2.5 w-2 h-2 rounded-full"
                    style={{ background: 'var(--neg)' }}
                  />
                )}
              </button>

              {showMonthPicker && (
                <div className="relative">
                  <select
                    aria-label="Select month"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(e.target.value)}
                    className="ledger-field appearance-none pr-9 cursor-pointer"
                    style={{ background: 'var(--panel)', minWidth: 165 }}
                  >
                    {AVAILABLE_MONTHS.map((m) => (
                      <option key={m} value={m}>
                        {formatMonthLabel(m)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={15}
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2"
                    style={{ color: 'var(--muted)' }}
                  />
                </div>
              )}

              {primaryAction !== null && (
                <button
                  type="button"
                  onClick={primaryAction ? primaryAction.onClick : onOpenAddTransaction}
                  className="ledger-btn-primary"
                >
                  <Plus size={17} />
                  <span>{primaryAction ? primaryAction.label : 'Add transaction'}</span>
                </button>
              )}
            </div>
          </div>

          {children}
        </div>
      </main>

      {/* Mobile Floating Action Button on Overview & Transactions */}
      {(route === 'overview' || route === 'transactions') && (
        <button
          type="button"
          onClick={onOpenAddTransaction}
          aria-label="Add transaction"
          className="lg:hidden fixed right-4 bottom-20 z-30 w-13 h-13 rounded-2xl text-white shadow-xl"
          style={{ background: 'var(--accent-solid)' }}
        >
          <Plus size={22} />
        </button>
      )}

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 grid grid-cols-5 px-2 py-1.5"
        style={{
          background: 'var(--side)',
          borderTop: '1px solid var(--edge)',
        }}
        aria-label="Mobile navigation"
      >
        {(
          [
            { id: 'overview', label: 'Home', icon: Home },
            { id: 'transactions', label: 'Transactions', icon: ArrowLeftRight },
            { id: 'statistics', label: 'Statistics', icon: BarChart3 },
            { id: 'wallets', label: 'Wallets', icon: WalletIcon },
            { id: 'more', label: 'More', icon: MoreHorizontal },
          ] as { id: AppRoute; label: string; icon: React.ComponentType<{ size?: number }> }[]
        ).map((tab) => {
          const Icon = tab.icon;
          const active = route === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setRoute(tab.id)}
              className="flex-col gap-1 min-h-[52px] rounded-xl text-[11px]"
              style={{ color: active ? 'var(--accent)' : 'var(--muted)' }}
            >
              <Icon size={18} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 right-4 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl shadow-2xl text-[13px] font-medium"
          style={{
            background: 'var(--panel)',
            border: `1px solid ${
              toast.tone === 'error'
                ? 'var(--neg)'
                : toast.tone === 'success'
                  ? 'var(--pos)'
                  : 'var(--accent)'
            }`,
          }}
        >
          <span>{toast.message}</span>
          <button
            type="button"
            onClick={clearToast}
            aria-label="Dismiss notification"
            className="min-h-0 w-6 h-6"
            style={{ color: 'var(--muted)' }}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}
