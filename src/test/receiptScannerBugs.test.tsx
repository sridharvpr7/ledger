import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  loadOfflineReceiptDrafts,
  saveOfflineReceiptDraft,
} from '../lib/receiptScanner';
import { createBlankUserData } from '../data/defaultData';

const {
  mockAnalyzeReceiptWithBackend,
  mockConfirmReceiptWithBackend,
  mockAddTransaction,
  mockAddReceiptScan,
  mockUpdateReceiptScanStatus,
  mockRefreshFromCloud,
  mockShowToast,
} = vi.hoisted(() => ({
  mockAnalyzeReceiptWithBackend: vi.fn(),
  mockConfirmReceiptWithBackend: vi.fn(),
  mockAddTransaction: vi.fn(),
  mockAddReceiptScan: vi.fn(),
  mockUpdateReceiptScanStatus: vi.fn(),
  mockRefreshFromCloud: vi.fn().mockResolvedValue(undefined),
  mockShowToast: vi.fn(),
}));

const testDataset = createBlankUserData({ id: 'user-receipt-1', email: 'u@example.com' });
testDataset.wallets[0].balance = 1000;

vi.mock('../lib/receiptScanner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/receiptScanner')>();
  return {
    ...actual,
    analyzeReceiptWithBackend: mockAnalyzeReceiptWithBackend,
    confirmReceiptWithBackend: mockConfirmReceiptWithBackend,
  };
});

vi.mock('../store/LedgerContext', () => ({
  useLedger: () => ({
    data: testDataset,
    sessionMode: 'supabase',
    isOnline: true,
    addTransaction: mockAddTransaction,
    addReceiptScan: mockAddReceiptScan,
    updateReceiptScanStatus: mockUpdateReceiptScanStatus,
    refreshFromCloud: mockRefreshFromCloud,
    showToast: mockShowToast,
  }),
}));

import { ReceiptScannerPanel } from '../components/modals/ReceiptScannerPanel';

describe('ReceiptScannerPanel — Offline Draft Retry Idempotency', () => {
  const userId = 'user-receipt-1';

  beforeEach(() => {
    localStorage.clear();
    mockAnalyzeReceiptWithBackend.mockReset();
    mockConfirmReceiptWithBackend.mockReset();
    mockAddTransaction.mockReset();
    mockAddReceiptScan.mockReset();
    mockUpdateReceiptScanStatus.mockReset();
    mockRefreshFromCloud.mockReset().mockResolvedValue(undefined);
    mockShowToast.mockClear();
  });

  it('reuses the offline draft idempotencyKey across retry and analysis retry, prevents double submit, and removes only that draft', async () => {
    saveOfflineReceiptDraft(userId, {
      id: 'draft-other',
      idempotencyKey: 'web-offline-other-456',
      source: 'web',
      mimeType: 'image/png',
      imageDataUrl: 'data:image/png;base64,otherimg',
      createdAt: '2026-12-25T09:00:00.000Z',
      status: 'offline_draft',
    });
    saveOfflineReceiptDraft(userId, {
      id: 'draft-target',
      idempotencyKey: 'web-offline-original-123',
      source: 'web',
      mimeType: 'image/jpeg',
      imageDataUrl: 'data:image/jpeg;base64,targetimg',
      createdAt: '2026-12-25T10:00:00.000Z',
      status: 'offline_draft',
    });

    mockAnalyzeReceiptWithBackend
      .mockResolvedValueOnce({ error: 'Temporary network timeout' })
      .mockResolvedValueOnce({
        pendingReceiptId: 'pending-rcpt-1',
        extracted: {
          merchant: 'Blue Tokai',
          amount: 240,
          currency: 'INR',
          date: '2026-12-25',
          suggestedDescription: 'Latte',
          suggestedCategory: 'Food & Dining',
          categoryId: testDataset.categories[0].id,
          categoryName: testDataset.categories[0].name,
          categoryCreatedByAi: false,
          items: [],
          tax: null,
          discount: null,
          paymentMethod: 'UPI',
          notes: null,
          uncertainFields: [],
        },
        possibleDuplicate: false,
      });

    let resolveConfirm!: (value: { transactionId?: string; error?: string }) => void;
    mockConfirmReceiptWithBackend.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveConfirm = resolve;
        }),
    );

    render(<ReceiptScannerPanel onSaved={vi.fn()} onCancel={vi.fn()} />);

    const processButtons = screen.getAllByRole('button', { name: 'Process now' });
    expect(processButtons).toHaveLength(2);

    // Trigger Process now on the newest draft ('web-offline-original-123')
    fireEvent.click(processButtons[0]);

    await waitFor(() => {
      expect(mockAnalyzeReceiptWithBackend).toHaveBeenCalledTimes(1);
    });
    expect(mockAnalyzeReceiptWithBackend).toHaveBeenNthCalledWith(1, {
      imageDataUrl: 'data:image/jpeg;base64,targetimg',
      mimeType: 'image/jpeg',
      source: 'web',
      idempotencyKey: 'web-offline-original-123',
    });

    // Click Retry analysis after temporary failure -> must preserve the exact same idempotencyKey
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Retry analysis' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry analysis' }));

    await waitFor(() => {
      expect(mockAnalyzeReceiptWithBackend).toHaveBeenCalledTimes(2);
    });
    expect(mockAnalyzeReceiptWithBackend).toHaveBeenNthCalledWith(2, {
      imageDataUrl: 'data:image/jpeg;base64,targetimg',
      mimeType: 'image/jpeg',
      source: 'web',
      idempotencyKey: 'web-offline-original-123',
    });

    // Confirm & Save twice rapidly -> must call backend once and remove only the retried draft
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /confirm & save/i })).toBeInTheDocument();
    });
    const confirmBtn = screen.getByRole('button', { name: /confirm & save/i });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(mockConfirmReceiptWithBackend).toHaveBeenCalledTimes(1);

    resolveConfirm({ transactionId: 'tx-saved-1' });

    await waitFor(() => {
      expect(screen.getByText('Receipt saved successfully')).toBeInTheDocument();
    });

    const remainingDrafts = loadOfflineReceiptDrafts(userId);
    expect(remainingDrafts.map((d) => d.idempotencyKey)).toEqual(['web-offline-other-456']);
  });

  it('generates a fresh idempotencyKey for newly uploaded receipt images', async () => {
    mockAnalyzeReceiptWithBackend.mockResolvedValueOnce({
      pendingReceiptId: 'pending-rcpt-2',
      extracted: {
        merchant: 'Metro',
        amount: 60,
        currency: 'INR',
        date: '2026-12-25',
        suggestedDescription: 'Metro Ticket',
        suggestedCategory: 'Transport',
        items: [],
        tax: null,
        discount: null,
        paymentMethod: null,
        notes: null,
        uncertainFields: [],
      },
      possibleDuplicate: false,
    });

    const { container } = render(<ReceiptScannerPanel onSaved={vi.fn()} onCancel={vi.fn()} />);
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(['abc'], 'metro.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(mockAnalyzeReceiptWithBackend).toHaveBeenCalledTimes(1);
    });

    const callArg = mockAnalyzeReceiptWithBackend.mock.calls[0][0] as { idempotencyKey: string };
    expect(callArg.idempotencyKey).toMatch(/^web-[0-9a-f-]{36}$/i);
  });

  const extracted = {
    merchant: 'Metro', amount: 60, currency: 'INR', date: '2026-12-25',
    suggestedDescription: 'Metro ticket', suggestedCategory: null,
    items: [], tax: null, discount: null, paymentMethod: null, notes: null, uncertainFields: [],
  };

  function seedDrafts() {
    for (const key of ['other', 'target']) {
      saveOfflineReceiptDraft(userId, {
        id: key, idempotencyKey: key, source: 'web', mimeType: 'image/jpeg',
        imageDataUrl: 'data:image/jpeg;base64,' + key,
        createdAt: key === 'target' ? '2026-12-25T10:00:00Z' : '2026-12-25T09:00:00Z',
        status: 'offline_draft',
      });
    }
  }

  async function openReviewedDraft() {
    seedDrafts();
    mockAnalyzeReceiptWithBackend.mockResolvedValue({ pendingReceiptId: 'pending', extracted });
    render(<ReceiptScannerPanel onSaved={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Process now' })[0]);
    await screen.findByRole('button', { name: /confirm & save/i });
  }

  it('starts only one analysis for rapid repeated clicks', async () => {
    seedDrafts();
    let finish!: (value: unknown) => void;
    mockAnalyzeReceiptWithBackend.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<ReceiptScannerPanel onSaved={vi.fn()} onCancel={vi.fn()} />);
    const button = screen.getAllByRole('button', { name: 'Process now' })[0];
    act(() => { fireEvent.click(button); fireEvent.click(button); });
    expect(mockAnalyzeReceiptWithBackend).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ pendingReceiptId: 'pending', extracted }); });
  });

  it('allows retry after analysis rejects', async () => {
    seedDrafts();
    mockAnalyzeReceiptWithBackend.mockRejectedValueOnce(new Error('Network failed'))
      .mockResolvedValueOnce({ pendingReceiptId: 'pending', extracted });
    render(<ReceiptScannerPanel onSaved={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Process now' })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Retry analysis' }));
    await screen.findByRole('button', { name: /confirm & save/i });
    expect(mockAnalyzeReceiptWithBackend).toHaveBeenCalledTimes(2);
  });

  it('keeps the saved state and removes only the matching draft if refresh rejects', async () => {
    await openReviewedDraft();
    mockConfirmReceiptWithBackend.mockResolvedValue({ transactionId: 'saved' });
    mockRefreshFromCloud.mockRejectedValue(new Error('Refresh failed'));
    fireEvent.click(screen.getByRole('button', { name: /confirm & save/i }));
    await screen.findByText('Receipt saved successfully');
    await waitFor(() => expect(mockRefreshFromCloud).toHaveBeenCalled());
    expect(loadOfflineReceiptDrafts(userId).map(d => d.idempotencyKey)).toEqual(['other']);
    expect(screen.queryByRole('button', { name: /confirm & save/i })).not.toBeInTheDocument();
  });

  it('retains the draft when backend confirmation fails', async () => {
    await openReviewedDraft();
    mockConfirmReceiptWithBackend.mockResolvedValue({ error: 'Confirmation failed' });
    fireEvent.click(screen.getByRole('button', { name: /confirm & save/i }));
    await screen.findByText('Confirmation failed');
    expect(loadOfflineReceiptDrafts(userId).map(d => d.idempotencyKey).sort()).toEqual(['other', 'target']);
    expect(mockRefreshFromCloud).not.toHaveBeenCalled();
    expect(screen.queryByText('Receipt saved successfully')).not.toBeInTheDocument();
  });
});
