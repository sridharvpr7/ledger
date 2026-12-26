import type { LedgerDataset, Transaction } from '../types/ledger';

export function exportLedgerJSON(data: LedgerDataset): string {
  const { profile, ...records } = data;
  return JSON.stringify(
    {
      app: 'LEDGER',
      version: 1,
      exportedAt: new Date().toISOString(),
      data: {
        ...records,
        profile: { ...profile, pinHash: undefined, pinEnabled: false, biometricEnabled: false },
      },
    },
    null,
    2,
  );
}

export function exportTransactionsCSV(data: LedgerDataset): string {
  const walletMap = new Map(data.wallets.map((w) => [w.id, w.name]));
  const catMap = new Map(data.categories.map((c) => [c.id, c.name]));

  const header = ['Date', 'Type', 'Description', 'Category', 'Wallet', 'To Wallet', 'Amount', 'Memo'];
  const rows = data.transactions.map((tx: Transaction) => [
    tx.occurredAt,
    tx.type,
    `"${tx.description.replace(/"/g, '""')}"`,
    `"${(tx.categoryId ? catMap.get(tx.categoryId) ?? '' : '').replace(/"/g, '""')}"`,
    `"${(walletMap.get(tx.walletId) ?? '').replace(/"/g, '""')}"`,
    `"${(tx.toWalletId ? walletMap.get(tx.toWalletId) ?? '' : '').replace(/"/g, '""')}"`,
    String(tx.amount),
    `"${(tx.memo ?? '').replace(/"/g, '""')}"`,
  ]);

  return [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function parseLedgerBackupJSON(raw: string): LedgerDataset {
  const parsed = JSON.parse(raw) as { app?: string; data?: LedgerDataset } | LedgerDataset;
  const candidate = 'data' in parsed && parsed.data ? parsed.data : (parsed as LedgerDataset);

  if (
    !candidate ||
    typeof candidate !== 'object' ||
    !candidate.profile ||
    typeof candidate.profile.fullName !== 'string' ||
    !Array.isArray(candidate.wallets) ||
    !Array.isArray(candidate.categories) ||
    !Array.isArray(candidate.transactions)
  ) {
    throw new Error('Invalid Ledger backup file format.');
  }

  return {
    ...candidate,
    budgets: Array.isArray(candidate.budgets) ? candidate.budgets : [],
    goals: Array.isArray(candidate.goals) ? candidate.goals : [],
    assetsLiabilities: Array.isArray(candidate.assetsLiabilities) ? candidate.assetsLiabilities : [],
    investments: Array.isArray(candidate.investments) ? candidate.investments : [],
    subscriptions: Array.isArray(candidate.subscriptions) ? candidate.subscriptions : [],
    bills: Array.isArray(candidate.bills) ? candidate.bills : [],
    loans: Array.isArray(candidate.loans) ? candidate.loans : [],
    notifications: Array.isArray(candidate.notifications) ? candidate.notifications : [],
    reminders: Array.isArray(candidate.reminders) ? candidate.reminders : [],
    pushSubscriptions: Array.isArray(candidate.pushSubscriptions) ? candidate.pushSubscriptions : [],
    reminderDeliveryLogs: Array.isArray(candidate.reminderDeliveryLogs)
      ? candidate.reminderDeliveryLogs
      : [],
    receiptScans: Array.isArray(candidate.receiptScans) ? candidate.receiptScans : [],
  };
}

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
