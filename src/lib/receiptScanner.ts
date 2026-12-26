import { supabase } from './supabase';
import type { ExtractedReceiptData, ReceiptScanRecord, Transaction } from '../types/ledger';

export const ALLOWED_RECEIPT_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export const MAX_RECEIPT_BYTES = 10 * 1024 * 1024; // 10 MB

export interface OfflineReceiptDraft {
  id: string;
  idempotencyKey: string;
  source: 'web' | 'android';
  mimeType: string;
  imageDataUrl: string;
  createdAt: string;
  status: 'offline_draft' | 'failed';
  errorMessage?: string;
}

const DRAFT_PREFIX = 'expensa_receipt_drafts_v1_';

export function validateReceiptFile(file: { type: string; size: number; name?: string }): string | null {
  const mime = file.type.toLowerCase();
  const ext = file.name?.split('.').pop()?.toLowerCase() ?? '';
  const validExt = ['jpg', 'jpeg', 'png', 'webp'].includes(ext);

  if (!ALLOWED_RECEIPT_MIMES.has(mime) && !validExt) {
    return 'Unsupported file format. Please upload a JPG, JPEG, PNG, or WebP image.';
  }
  if (file.size <= 0) {
    return 'Selected file is empty.';
  }
  if (file.size > MAX_RECEIPT_BYTES) {
    return 'Receipt image exceeds the 10 MB size limit.';
  }
  return null;
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

export function rotateImageDataUrl(dataUrl: string, degrees = 90): Promise<string> {
  return new Promise((resolve) => {
    if (typeof Image === 'undefined' || typeof document === 'undefined') {
      resolve(dataUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      const rad = (degrees * Math.PI) / 180;
      const swap = degrees % 180 !== 0;
      canvas.width = swap ? img.height : img.width;
      canvas.height = swap ? img.width : img.height;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      resolve(canvas.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap?.isNativePlatform?.());
}

export async function captureReceiptWithCapacitor(
  mode: 'camera' | 'gallery',
): Promise<{ dataUrl?: string; mimeType?: string; error?: string }> {
  const cap = (
    window as unknown as {
      Capacitor?: {
        Plugins?: {
          Camera?: {
            getPhoto: (opts: Record<string, unknown>) => Promise<{
              base64String?: string;
              format?: string;
            }>;
          };
        };
      };
    }
  ).Capacitor;

  const camera = cap?.Plugins?.Camera;
  if (!camera) {
    return { error: 'Native camera plugin unavailable; using browser file picker.' };
  }

  try {
    const photo = await camera.getPhoto({
      quality: 85,
      allowEditing: true,
      resultType: 'base64',
      source: mode === 'camera' ? 'CAMERA' : 'PHOTOS',
    });
    if (!photo.base64String) {
      return { error: 'No photo captured.' };
    }
    const fmt = (photo.format || 'jpeg').toLowerCase();
    const mimeType = fmt === 'png' ? 'image/png' : fmt === 'webp' ? 'image/webp' : 'image/jpeg';
    return {
      dataUrl: `data:${mimeType};base64,${photo.base64String}`,
      mimeType,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Camera capture cancelled.' };
  }
}

export function findPossibleDuplicateTransaction(
  transactions: Transaction[],
  amount: number | null,
  date: string | null,
): Transaction | undefined {
  if (!amount || !date) return undefined;
  return transactions.find(
    (tx) =>
      tx.type === 'expense' &&
      Math.abs(tx.amount - amount) < 0.01 &&
      tx.occurredAt.slice(0, 10) === date,
  );
}

export async function analyzeReceiptWithBackend(params: {
  imageDataUrl: string;
  mimeType: string;
  source: 'web' | 'android';
  idempotencyKey: string;
}): Promise<{
  pendingReceiptId?: string;
  extracted?: ExtractedReceiptData;
  possibleDuplicate?: boolean;
  expiresAt?: string;
  error?: string;
}> {
  if (!supabase) {
    return {
      error: 'Cloud AI receipt extraction requires Supabase configuration. You can still enter details manually.',
    };
  }

  const { data, error } = await supabase.functions.invoke('telegram-receipt-analyze', {
    body: {
      imageBase64: params.imageDataUrl,
      mimeType: params.mimeType,
      source: params.source,
      idempotencyKey: params.idempotencyKey,
    },
  });

  if (error) {
    return { error: error.message || 'Receipt analysis failed.' };
  }
  if (data?.error) {
    return { error: String(data.error) };
  }

  return {
    pendingReceiptId: data.pendingReceiptId as string,
    extracted: data.extracted as ExtractedReceiptData,
    possibleDuplicate: Boolean(data.possibleDuplicate),
    expiresAt: data.expiresAt as string | undefined,
  };
}

export async function confirmReceiptWithBackend(params: {
  pendingReceiptId: string;
  overrides: {
    merchant: string;
    amount: number;
    date: string;
    categoryId?: string;
    walletId: string;
    memo?: string;
    allowNegative?: boolean;
  };
}): Promise<{ transactionId?: string; error?: string }> {
  if (!supabase) return { error: 'Supabase not configured' };

  const { data, error } = await supabase.functions.invoke('telegram-receipt-confirm', {
    body: params,
  });

  if (error) return { error: error.message || 'Confirmation failed.' };
  if (data?.error) return { error: String(data.error) };
  return { transactionId: data.transactionId as string };
}

export function loadOfflineReceiptDrafts(userId: string): OfflineReceiptDraft[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(`${DRAFT_PREFIX}${userId}`);
    return raw ? (JSON.parse(raw) as OfflineReceiptDraft[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineReceiptDraft(userId: string, draft: OfflineReceiptDraft): void {
  if (!userId) return;
  const list = loadOfflineReceiptDrafts(userId).filter(
    (d) => d.idempotencyKey !== draft.idempotencyKey,
  );
  list.unshift(draft);
  try {
    localStorage.setItem(`${DRAFT_PREFIX}${userId}`, JSON.stringify(list.slice(0, 20)));
  } catch {
    // ignore storage quota
  }
}

export function removeOfflineReceiptDraft(userId: string, idempotencyKey: string): void {
  if (!userId) return;
  const list = loadOfflineReceiptDrafts(userId).filter((d) => d.idempotencyKey !== idempotencyKey);
  try {
    if (list.length === 0) localStorage.removeItem(`${DRAFT_PREFIX}${userId}`);
    else localStorage.setItem(`${DRAFT_PREFIX}${userId}`, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function receiptScanFromExtraction(params: {
  id: string;
  source: ReceiptScanRecord['source'];
  status: ReceiptScanRecord['status'];
  extracted: ExtractedReceiptData;
  idempotencyKey: string;
  transactionId?: string;
  thumbnailDataUrl?: string;
  expiresAt?: string;
}): ReceiptScanRecord {
  return {
    id: params.id,
    source: params.source,
    status: params.status,
    extracted: params.extracted,
    idempotencyKey: params.idempotencyKey,
    transactionId: params.transactionId,
    thumbnailDataUrl: params.thumbnailDataUrl,
    createdAt: new Date().toISOString(),
    expiresAt: params.expiresAt,
  };
}
