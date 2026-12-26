import { lazy, Suspense, useCallback, useState } from 'react';
import { Lock } from 'lucide-react';
import { LedgerProvider, useLedger } from './store/LedgerContext';
import { AuthFlow } from './components/auth/AuthFlow';
import { AppShell } from './components/layout/AppShell';
import { StartupSplash } from './components/ui/StartupSplash';
import { AddTransactionModal } from './components/modals/AddTransactionModal';
import { NotificationsModal } from './components/modals/NotificationsModal';
import { OverviewPage } from './pages/OverviewPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { WalletsPage } from './pages/WalletsPage';
import type { Transaction, TransactionType } from './types/ledger';

const CalendarPage = lazy(() => import('./pages/CalendarPage').then(m => ({ default: m.CalendarPage })));
const StatisticsPage = lazy(() => import('./pages/StatisticsPage').then(m => ({ default: m.StatisticsPage })));
const BudgetsPage = lazy(() => import('./pages/BudgetsPage').then(m => ({ default: m.BudgetsPage })));
const GoalsPage = lazy(() => import('./pages/GoalsPage').then(m => ({ default: m.GoalsPage })));
const SavingChallengesPage = lazy(() => import('./pages/SavingChallengesPage').then(m => ({ default: m.SavingChallengesPage })));
const NetWorthPage = lazy(() => import('./pages/NetWorthPage').then(m => ({ default: m.NetWorthPage })));
const SubscriptionsPage = lazy(() => import('./pages/SubscriptionsPage').then(m => ({ default: m.SubscriptionsPage })));
const BillsPage = lazy(() => import('./pages/BillsPage').then(m => ({ default: m.BillsPage })));
const RemindersPage = lazy(() => import('./pages/RemindersPage').then(m => ({ default: m.RemindersPage })));
const LoansPage = lazy(() => import('./pages/LoansPage').then(m => ({ default: m.LoansPage })));
const CategoriesPage = lazy(() => import('./pages/CategoriesPage').then(m => ({ default: m.CategoriesPage })));
const MorePage = lazy(() => import('./pages/MorePage').then(m => ({ default: m.MorePage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then(m => ({ default: m.SettingsPage })));
const InvestmentsPage = lazy(() => import('./pages/InvestmentsPage').then(m => ({ default: m.InvestmentsPage })));
const AIInsightsPage = lazy(() => import('./pages/AIInsightsPage').then(m => ({ default: m.AIInsightsPage })));
const DesignSystemPage = lazy(() => import('./pages/DesignSystemPage').then(m => ({ default: m.DesignSystemPage })));

function LockOverlay() {
  const { unlockWithPin } = useLedger();
  const [pin, setPin] = useState('');
  const [err, setErr] = useState(false);
  const [checking, setChecking] = useState(false);

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{ background: 'var(--bg)' }}
    >
      <div className="ledger-card p-8 max-w-[380px] w-full text-center space-y-4">
        <div
          className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
          style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
        >
          <Lock size={22} />
        </div>
        <h1 className="text-[22px]">EXPENSA is locked</h1>
        <p className="text-[13px]" style={{ color: 'var(--muted)' }}>
          Enter your PIN to unlock your workspace.
        </p>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (checking) return;
            setChecking(true);
            const unlocked = await unlockWithPin(pin);
            setChecking(false);
            if (!unlocked) setErr(true);
          }}
          className="space-y-3"
        >
          <input
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              setErr(false);
            }}
            placeholder="Enter PIN"
            className="ledger-field text-center tracking-widest"
          />
          {err && (
            <p className="text-[12.5px]" style={{ color: 'var(--neg)' }}>
              Incorrect PIN
            </p>
          )}
          <button type="submit" disabled={checking} className="ledger-btn-primary w-full">
            {checking ? 'Checking…' : 'Unlock'}
          </button>
        </form>

      </div>
    </div>
  );
}

function LedgerWorkspace({ skipSplash = false }: { skipSplash?: boolean }) {
  const { sessionMode, route, setRoute, isLocked, authRestoring } = useLedger();
  const [splashDone, setSplashDone] = useState(skipSplash);
  const handleSplashComplete = useCallback(() => setSplashDone(true), []);

  const [txModalOpen, setTxModalOpen] = useState(false);
  const [txInitialType, setTxInitialType] = useState<TransactionType>('expense');
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);

  // Page-specific "Add" modal triggers
  const [addWalletOpen, setAddWalletOpen] = useState(false);
  const [addBudgetOpen, setAddBudgetOpen] = useState(false);
  const [addGoalOpen, setAddGoalOpen] = useState(false);
  const [addAssetOpen, setAddAssetOpen] = useState(false);
  const [addInvestmentOpen, setAddInvestmentOpen] = useState(false);
  const [addSubscriptionOpen, setAddSubscriptionOpen] = useState(false);
  const [addBillOpen, setAddBillOpen] = useState(false);
  const [addReminderOpen, setAddReminderOpen] = useState(false);
  const [addLoanOpen, setAddLoanOpen] = useState(false);
  const [addCategoryOpen, setAddCategoryOpen] = useState(false);

  if (!splashDone) {
    return <StartupSplash authRestoring={authRestoring} onComplete={handleSplashComplete} />;
  }

  if (authRestoring) {
    return (
      <div
        className="min-h-screen flex items-center justify-center p-4"
        style={{ background: 'var(--bg)', color: 'var(--muted)' }}
      >
        Restoring your workspace…
      </div>
    );
  }

  if (sessionMode === 'unauthenticated') {
    return <AuthFlow />;
  }

  if (isLocked) {
    return <LockOverlay />;
  }

  const openQuickTx = (type: TransactionType) => {
    setEditingTx(null);
    setTxInitialType(type);
    setTxModalOpen(true);
  };

  const getPrimaryAction = (): { label: string; onClick: () => void } | null | undefined => {
    switch (route) {
      case 'wallets':
        return { label: 'Add wallet', onClick: () => setAddWalletOpen(true) };
      case 'budgets':
        return { label: 'Add budget', onClick: () => setAddBudgetOpen(true) };
      case 'goals':
        return { label: 'Add goal', onClick: () => setAddGoalOpen(true) };
      case 'net-worth':
        return { label: 'Add asset', onClick: () => setAddAssetOpen(true) };
      case 'investments':
        return { label: 'Add investment', onClick: () => setAddInvestmentOpen(true) };
      case 'subscriptions':
        return { label: 'Add subscription', onClick: () => setAddSubscriptionOpen(true) };
      case 'bills':
        return { label: 'Add bill', onClick: () => setAddBillOpen(true) };
      case 'reminders':
        return { label: 'Add reminder', onClick: () => setAddReminderOpen(true) };
      case 'loans':
        return { label: 'Add debt', onClick: () => setAddLoanOpen(true) };
      case 'categories':
        return { label: 'Add category', onClick: () => setAddCategoryOpen(true) };
      case 'insights':
      case 'saving-challenges':
      case 'settings':
      case 'design-system':
      case 'more':
        return null;
      default:
        return undefined; // defaults to "+ Add transaction"
    }
  };

  return (
    <AppShell
      onOpenNotifications={() => setNotifOpen(true)}
      onOpenAddTransaction={() => openQuickTx('expense')}
      primaryAction={getPrimaryAction()}
    >
      <Suspense fallback={<div role="status">Loading page…</div>}>
      {route === 'overview' && (
        <OverviewPage
          onQuickTransaction={openQuickTx}
          onOpenAddWallet={() => {
            setRoute('wallets');
            setAddWalletOpen(true);
          }}
        />
      )}
      {route === 'transactions' && (
        <TransactionsPage
          onEditTransaction={(tx) => {
            setEditingTx(tx);
            setTxModalOpen(true);
          }}
        />
      )}
      {route === 'calendar' && <CalendarPage />}
      {route === 'statistics' && <StatisticsPage />}
      {route === 'wallets' && (
        <WalletsPage
          addWalletOpen={addWalletOpen}
          onOpenAddWallet={() => setAddWalletOpen(true)}
          onCloseAddWallet={() => setAddWalletOpen(false)}
        />
      )}
      {route === 'budgets' && (
        <BudgetsPage
          addOpen={addBudgetOpen}
          onOpenAdd={() => setAddBudgetOpen(true)}
          onCloseAdd={() => setAddBudgetOpen(false)}
        />
      )}
      {route === 'goals' && (
        <GoalsPage
          addOpen={addGoalOpen}
          onOpenAdd={() => setAddGoalOpen(true)}
          onCloseAdd={() => setAddGoalOpen(false)}
        />
      )}
      {route === 'saving-challenges' && <SavingChallengesPage />}
      {route === 'net-worth' && (
        <NetWorthPage
          addOpen={addAssetOpen}
          onOpenAdd={() => setAddAssetOpen(true)}
          onCloseAdd={() => setAddAssetOpen(false)}
        />
      )}
      {route === 'investments' && (
        <InvestmentsPage
          addOpen={addInvestmentOpen}
          onOpenAdd={() => setAddInvestmentOpen(true)}
          onCloseAdd={() => setAddInvestmentOpen(false)}
        />
      )}
      {route === 'subscriptions' && (
        <SubscriptionsPage
          addOpen={addSubscriptionOpen}
          onOpenAdd={() => setAddSubscriptionOpen(true)}
          onCloseAdd={() => setAddSubscriptionOpen(false)}
        />
      )}
      {route === 'bills' && (
        <BillsPage
          addOpen={addBillOpen}
          onOpenAdd={() => setAddBillOpen(true)}
          onCloseAdd={() => setAddBillOpen(false)}
        />
      )}
      {route === 'reminders' && (
        <RemindersPage
          addOpen={addReminderOpen}
          onOpenAdd={() => setAddReminderOpen(true)}
          onCloseAdd={() => setAddReminderOpen(false)}
        />
      )}
      {route === 'loans' && (
        <LoansPage
          addOpen={addLoanOpen}
          onOpenAdd={() => setAddLoanOpen(true)}
          onCloseAdd={() => setAddLoanOpen(false)}
        />
      )}
      {route === 'categories' && (
        <CategoriesPage
          addOpen={addCategoryOpen}
          onOpenAdd={() => setAddCategoryOpen(true)}
          onCloseAdd={() => setAddCategoryOpen(false)}
        />
      )}
      {route === 'insights' && <AIInsightsPage />}
      {route === 'settings' && <SettingsPage />}
      {route === 'design-system' && <DesignSystemPage />}
      {route === 'more' && <MorePage />}
      </Suspense>

      <AddTransactionModal
        open={txModalOpen}
        onClose={() => {
          setTxModalOpen(false);
          setEditingTx(null);
        }}
        initialType={txInitialType}
        editing={editingTx}
      />

      <NotificationsModal open={notifOpen} onClose={() => setNotifOpen(false)} />
    </AppShell>
  );
}

export default function App({ skipSplash }: { skipSplash?: boolean } = {}) {
  return (
    <LedgerProvider>
      <LedgerWorkspace skipSplash={skipSplash} />
    </LedgerProvider>
  );
}
