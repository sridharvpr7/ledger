import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '../App';
import analyzeFnSrc from '../../supabase/functions/telegram-receipt-analyze/index.ts?raw';
import {
  captureReceiptWithCapacitor,
  findPossibleDuplicateTransaction,
  loadOfflineReceiptDrafts,
  removeOfflineReceiptDraft,
  saveOfflineReceiptDraft,
  validateReceiptFile,
} from '../lib/receiptScanner';
import type { Transaction } from '../types/ledger';

describe('EXPENSA — Cross-Platform Receipt Scanner & Telegram Assistant', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('validates receipt file formats and size limits', () => {
    expect(validateReceiptFile({ type: 'image/jpeg', size: 1024, name: 'r.jpg' })).toBeNull();
    expect(validateReceiptFile({ type: 'image/png', size: 2048, name: 'r.png' })).toBeNull();
    expect(validateReceiptFile({ type: 'image/webp', size: 2048, name: 'r.webp' })).toBeNull();

    expect(validateReceiptFile({ type: 'application/pdf', size: 1024, name: 'r.pdf' })).toMatch(
      /unsupported file format/i,
    );
    expect(validateReceiptFile({ type: 'image/jpeg', size: 11 * 1024 * 1024, name: 'big.jpg' })).toMatch(
      /10 MB/i,
    );
    expect(validateReceiptFile({ type: 'image/jpeg', size: 0, name: 'empty.jpg' })).toMatch(/empty/i);
  });

  it('stores, deduplicates, and clears offline receipt drafts per user', () => {
    const userId = 'user-rcpt-1';
    saveOfflineReceiptDraft(userId, {
      id: 'd-1',
      idempotencyKey: 'web-key-1',
      source: 'web',
      mimeType: 'image/jpeg',
      imageDataUrl: 'data:image/jpeg;base64,abc',
      createdAt: '2026-12-24T10:00:00.000Z',
      status: 'offline_draft',
    });
    // Duplicate idempotencyKey overwrites rather than duplicating
    saveOfflineReceiptDraft(userId, {
      id: 'd-1',
      idempotencyKey: 'web-key-1',
      source: 'web',
      mimeType: 'image/jpeg',
      imageDataUrl: 'data:image/jpeg;base64,def',
      createdAt: '2026-12-24T10:01:00.000Z',
      status: 'offline_draft',
    });

    const drafts = loadOfflineReceiptDrafts(userId);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].imageDataUrl).toBe('data:image/jpeg;base64,def');

    removeOfflineReceiptDraft(userId, 'web-key-1');
    expect(loadOfflineReceiptDrafts(userId)).toHaveLength(0);
  });

  it('detects possible duplicate expense transactions while ignoring income and transfer transactions', () => {
    const txs: Transaction[] = [
      {
        id: 'tx-inc',
        type: 'income',
        amount: 850,
        description: 'Refund',
        walletId: 'wal-1',
        occurredAt: '2026-12-24T09:00:00.000Z',
      },
      {
        id: 'tx-trf',
        type: 'transfer',
        amount: 850,
        description: 'Wallet Move',
        walletId: 'wal-1',
        toWalletId: 'wal-2',
        occurredAt: '2026-12-24T09:30:00.000Z',
      },
      {
        id: 'tx-1',
        type: 'expense',
        amount: 850,
        description: 'Reliance Smart',
        walletId: 'wal-1',
        occurredAt: '2026-12-24T10:30:00.000Z',
      },
    ];
    expect(findPossibleDuplicateTransaction(txs, 850, '2026-12-24')?.id).toBe('tx-1');
    expect(findPossibleDuplicateTransaction([txs[0], txs[1]], 850, '2026-12-24')).toBeUndefined();
    expect(findPossibleDuplicateTransaction(txs, 900, '2026-12-24')).toBeUndefined();
    expect(findPossibleDuplicateTransaction(txs, 850, '2026-12-25')).toBeUndefined();

    // Verify telegram-receipt-analyze Edge Function duplicate query filters for type = 'expense'
    const dupIdx = analyzeFnSrc.indexOf("from('transactions')");
    const dupBlock = analyzeFnSrc.slice(dupIdx, dupIdx + 320);
    expect(dupIdx).toBeGreaterThan(-1);
    expect(dupBlock).toContain(".eq('type', 'expense')");
    expect(dupBlock).toContain(".eq('is_reversed', false)");
  });

  it('handles Capacitor native camera fallback cleanly in Web environment', async () => {
    const res = await captureReceiptWithCapacitor('camera');
    expect(res.error).toMatch(/unavailable/i);
  });

  it('opens Scan Receipt mode inside Add Transaction modal', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getByRole('button', { name: /add expense/i }));

    const scanBtn = screen.getByRole('button', { name: /scan receipt/i });
    expect(scanBtn).toBeInTheDocument();
    fireEvent.click(scanBtn);

    expect(await screen.findByText(/scan or upload receipt/i, {}, { timeout: 10000 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /camera capture/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /upload \/ gallery/i })).toBeInTheDocument();
  });

  it('renders Telegram Assistant settings, toggles, and handles cloud-auth requirement', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]);

    expect(await screen.findByText('Telegram Assistant', {}, { timeout: 10000 })).toBeInTheDocument();
    expect(screen.getByText('Not connected')).toBeInTheDocument();
    expect(screen.getByText('Receipt AI analysis')).toBeInTheDocument();
    expect(screen.getByText('Daily reports')).toBeInTheDocument();
    expect(screen.getByText('Monthly reports')).toBeInTheDocument();
    expect(screen.getByText('Budget alerts')).toBeInTheDocument();
    expect(screen.getByText('Transaction editing through Telegram')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /connect telegram/i }));
    await waitFor(() => {
      expect(screen.getByText(/sign in with a cloud account/i)).toBeInTheDocument();
    });
  });
});
