import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FileImage,
  Loader2,
  RefreshCw,
  RotateCw,
  Sparkles,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { useLedger } from '../../store/LedgerContext';
import {
  analyzeReceiptWithBackend,
  captureReceiptWithCapacitor,
  confirmReceiptWithBackend,
  fileToDataUrl,
  findPossibleDuplicateTransaction,
  isCapacitorNative,
  loadOfflineReceiptDrafts,
  receiptScanFromExtraction,
  removeOfflineReceiptDraft,
  rotateImageDataUrl,
  saveOfflineReceiptDraft,
  validateReceiptFile,
} from '../../lib/receiptScanner';
import { newUuid } from '../../lib/supabaseRepo';
import { CategoryPicker } from '../ui/CategoryPicker';
import { NegativeBalanceConfirmModal } from './NegativeBalanceConfirmModal';
import {
  evaluateNegativeBalanceImpact,
  type NegativeBalanceImpactItem,
} from '../../lib/balancePolicy';
import type { ExtractedReceiptData } from '../../types/ledger';

export function ReceiptScannerPanel({
  onSaved,
  onCancel,
}: {
  onSaved: () => void;
  onCancel: () => void;
}) {
  const {
    data,
    sessionMode,
    isOnline,
    addTransaction,
    addReceiptScan,
    updateReceiptScanStatus,
    refreshFromCloud,
    showToast,
  } = useLedger();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const processingRef = useRef(false);

  const [dragActive, setDragActive] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string>('receipt-scan.jpg');
  const [mimeType, setMimeType] = useState<string>('image/jpeg');
  const [processing, setProcessing] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [error, setError] = useState<string | null>(null);

  const [pendingReceiptId, setPendingReceiptId] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => `web-${newUuid()}`);
  const [extracted, setExtracted] = useState<ExtractedReceiptData | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState(false);
  const [lowCategoryConfidence, setLowCategoryConfidence] = useState(false);
  const [savedTxId, setSavedTxId] = useState<string | null>(null);
  const [negConfirm, setNegConfirm] = useState<NegativeBalanceImpactItem[] | null>(null);

  // Editable review fields
  const [merchant, setMerchant] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [categoryId, setCategoryId] = useState('');
  const [walletId, setWalletId] = useState(data.wallets[0]?.id ?? '');
  const [memo, setMemo] = useState('');

  const [offlineDrafts, setOfflineDrafts] = useState(() =>
    loadOfflineReceiptDrafts(data.profile.id),
  );

  const expenseCategories = data.categories.filter((c) => c.type === 'expense');
  const source: 'web' | 'android' = isCapacitorNative() ? 'android' : 'web';

  const resetReceiptState = () => {
    setPreviewUrl(null);
    setExtracted(null);
    setPendingReceiptId(null);
    setDuplicateWarning(false);
    setLowCategoryConfidence(false);
    setSavedTxId(null);
    setError(null);
  };

  const populateReview = (ext: ExtractedReceiptData) => {
    setExtracted(ext);
    setSavedTxId(null);
    const merchantVal = ext.merchant ?? '';
    setMerchant(merchantVal);
    setDescription(ext.suggestedDescription ?? merchantVal);
    setAmount(ext.amount !== null ? String(ext.amount) : '');
    setDate(ext.date ?? new Date().toISOString().slice(0, 10));

    const matchedCat =
      (ext.categoryId ? expenseCategories.find((c) => c.id === ext.categoryId) : undefined) ??
      expenseCategories.find(
        (c) =>
          ext.suggestedCategory &&
          c.name.toLowerCase().includes(ext.suggestedCategory.toLowerCase()),
      );
    const resolvedId = matchedCat?.id ?? ext.categoryId ?? '';
    setCategoryId(resolvedId);
    setLowCategoryConfidence(!resolvedId);
    setMemo(ext.paymentMethod ? `Paid via ${ext.paymentMethod}` : ext.notes ?? '');

    const localDup = findPossibleDuplicateTransaction(
      data.transactions,
      ext.amount,
      ext.date,
    );
    if (localDup) setDuplicateWarning(true);
  };

  const handleImageSelected = async (
    dataUrl: string,
    mime: string,
    name = 'receipt-scan.jpg',
    existingIdempotencyKey?: string,
  ) => {
    if (processingRef.current || processing) return;
    setError(null);
    setDuplicateWarning(false);
    setSavedTxId(null);
    setPreviewUrl(dataUrl);
    setMimeType(mime);
    setFileName(name);
    const key = existingIdempotencyKey?.trim() || `${source}-${newUuid()}`;
    setIdempotencyKey(key);

    if (!isOnline) {
      saveOfflineReceiptDraft(data.profile.id, {
        id: newUuid(),
        idempotencyKey: key,
        source,
        mimeType: mime,
        imageDataUrl: dataUrl,
        createdAt: new Date().toISOString(),
        status: 'offline_draft',
      });
      setOfflineDrafts(loadOfflineReceiptDrafts(data.profile.id));
      showToast('Offline — receipt draft saved for processing when online', 'info');
      return;
    }

    processingRef.current = true;
    setProcessing(true);
    setProgressLabel('Uploading and analyzing receipt with AI…');
    try {
      const res = await analyzeReceiptWithBackend({
        imageDataUrl: dataUrl,
        mimeType: mime,
        source,
        idempotencyKey: key,
      });

      if (res.extracted?.categoryCreatedByAi || res.extracted?.categoryId) {
        await refreshFromCloud();
      }

      if (res.error || !res.extracted) {
        setError(res.error || 'Could not extract receipt details. You can retry or enter details manually.');
        return;
      }

      setPendingReceiptId(res.pendingReceiptId ?? null);
      if (res.possibleDuplicate) setDuplicateWarning(true);
      populateReview(res.extracted);

      addReceiptScan(
        receiptScanFromExtraction({
          id: res.pendingReceiptId ?? newUuid(),
          source,
          status: 'pending',
          extracted: res.extracted,
          idempotencyKey: key,
          thumbnailDataUrl: dataUrl,
          expiresAt: res.expiresAt,
        }),
      );
    } catch {
      setError('Could not analyze the receipt. Please retry or enter details manually.');
    } finally {
      processingRef.current = false;
      setProcessing(false);
      setProgressLabel('');
    }
  };

  const handleFile = async (file: File) => {
    const validationErr = validateReceiptFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    try {
      const dataUrl = await fileToDataUrl(file);
      await handleImageSelected(dataUrl, file.type || 'image/jpeg', file.name || 'receipt-scan.jpg');
    } catch {
      setError('Could not read the selected image file. Please try another image.');
    }
  };

  const handleNativeCapture = async (mode: 'camera' | 'gallery') => {
    if (isCapacitorNative()) {
      const res = await captureReceiptWithCapacitor(mode);
      if (res.dataUrl && res.mimeType) {
        await handleImageSelected(res.dataUrl, res.mimeType);
        return;
      }
      if (res.error) setError(res.error);
    }
    if (mode === 'camera') cameraInputRef.current?.click();
    else fileInputRef.current?.click();
  };

  const handleRotate = async () => {
    if (!previewUrl) return;
    const rotated = await rotateImageDataUrl(previewUrl, 90);
    setPreviewUrl(rotated);
  };

  const handleConfirmSave = async (skipNegativeCheck = false) => {
    if (submittingRef.current || processing || savedTxId) return;
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount <= 0 || numAmount > 999999999999.99) {
      setError('Enter a valid amount greater than zero.');
      return;
    }
    if (!walletId) {
      setError('Select a wallet.');
      return;
    }

    if (!skipNegativeCheck) {
      const impact = evaluateNegativeBalanceImpact(data.wallets, [
        { walletId, delta: -numAmount },
      ]);
      if (impact.requiresConfirmation) {
        setNegConfirm(impact.affectedWallets);
        return;
      }
    }

    const cleanDescription = description.trim() || merchant.trim() || 'Receipt Expense';
    const cleanMemo = [
      merchant.trim() && merchant.trim() !== cleanDescription ? `Merchant: ${merchant.trim()}` : '',
      memo.trim(),
    ]
      .filter(Boolean)
      .join(' · ');

    submittingRef.current = true;
    setProcessing(true);
    setProgressLabel('Saving confirmed transaction…');
    setError(null);

    try {
      if (sessionMode === 'supabase' && pendingReceiptId) {
        const res = await confirmReceiptWithBackend({
          pendingReceiptId,
          overrides: {
            merchant: cleanDescription,
            amount: numAmount,
            date,
            categoryId: categoryId || undefined,
            walletId,
            memo: cleanMemo || undefined,
            ...(skipNegativeCheck ? { allowNegative: true } : {}),
          },
        });
        if (res.error) {
          setError(res.error);
          return;
        }
        setSavedTxId(res.transactionId ?? 'confirmed');
        removeOfflineReceiptDraft(data.profile.id, idempotencyKey);
        setOfflineDrafts(loadOfflineReceiptDrafts(data.profile.id));
        updateReceiptScanStatus(pendingReceiptId, 'confirmed', res.transactionId);
        showToast('Receipt transaction saved', 'success');
        void Promise.resolve().then(() => refreshFromCloud()).catch(() => {
          // The transaction is already confirmed. A later refresh can retry synchronization.
        });
        return;
      }

      addTransaction(
        {
          type: 'expense',
          amount: numAmount,
          description: cleanDescription,
          categoryId: categoryId || undefined,
          walletId,
          occurredAt: `${date}T12:00:00`,
          memo: cleanMemo || undefined,
          receiptName: fileName,
        },
        { allowNegative: skipNegativeCheck },
      );
      if (pendingReceiptId) {
        updateReceiptScanStatus(pendingReceiptId, 'confirmed');
      }
      removeOfflineReceiptDraft(data.profile.id, idempotencyKey);
      setOfflineDrafts(loadOfflineReceiptDrafts(data.profile.id));
      setSavedTxId('local-saved');
    } finally {
      submittingRef.current = false;
      setProcessing(false);
      setProgressLabel('');
    }
  };

  const pickerCategories =
    extracted?.categoryId && !expenseCategories.some((c) => c.id === extracted.categoryId)
      ? [
          ...expenseCategories,
          {
            id: extracted.categoryId,
            name: extracted.categoryName ?? extracted.suggestedCategory ?? 'AI Category',
            type: 'expense' as const,
            icon: 'sparkles',
            color: '#A791FF',
            sortOrder: expenseCategories.length + 1,
            isAiCreated: Boolean(extracted.categoryCreatedByAi),
          },
        ]
      : expenseCategories;

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFile(f);
          e.target.value = '';
        }}
      />

      {!previewUrl ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const f = e.dataTransfer.files?.[0];
            if (f) void handleFile(f);
          }}
          className="rounded-2xl p-6 text-center space-y-4 border-2 border-dashed transition-colors"
          style={{
            borderColor: dragActive ? 'var(--accent)' : 'var(--edge)',
            background: 'var(--field)',
          }}
        >
          <div
            className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center"
            style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <FileImage size={22} />
          </div>
          <div>
            <div className="text-[14px] font-semibold">Scan or upload receipt</div>
            <p className="text-[12px] mt-1" style={{ color: 'var(--muted)' }}>
              Drag &amp; drop a JPG, PNG, or WebP receipt (max 10 MB), or use your camera.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void handleNativeCapture('camera')}
              className="ledger-btn-primary"
            >
              <Camera size={16} /> Camera capture
            </button>
            <button
              type="button"
              onClick={() => void handleNativeCapture('gallery')}
              className="ledger-btn-secondary"
            >
              <Upload size={16} /> Upload / Gallery
            </button>
          </div>
          {error && (
            <p role="alert" className="text-[12.5px]" style={{ color: 'var(--neg)' }}>
              {error}
            </p>
          )}
        </div>
      ) : savedTxId ? (
        <div
          className="rounded-2xl p-5 text-center space-y-3"
          style={{ background: 'var(--pos-soft)', border: '1px solid rgba(68, 217, 170, 0.35)' }}
        >
          <CheckCircle2 size={28} className="mx-auto" style={{ color: 'var(--pos)' }} />
          <div className="text-[15px] font-semibold">Receipt saved successfully</div>
          <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
            {description.trim() || merchant.trim() || 'Receipt Expense'} · {extracted?.currency ?? data.profile.currency}{' '}
            {amount}
          </p>
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button type="button" onClick={resetReceiptState} className="ledger-btn-secondary text-[13px]">
              Scan another
            </button>
            <button type="button" onClick={onSaved} className="ledger-btn-primary text-[13px]">
              Done
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div
            className="relative rounded-2xl overflow-hidden border"
            style={{ borderColor: 'var(--edge)', background: '#0b0d15' }}
          >
            <img
              src={previewUrl}
              alt="Receipt preview"
              className="w-full max-h-[200px] object-contain mx-auto"
            />
            <div className="absolute top-2 right-2 flex gap-1.5">
              <button
                type="button"
                onClick={() => void handleRotate()}
                aria-label="Rotate receipt"
                className="w-9 h-9 min-h-0 rounded-xl bg-black/70 text-white"
              >
                <RotateCw size={15} />
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Replace receipt"
                className="w-9 h-9 min-h-0 rounded-xl bg-black/70 text-white"
              >
                <RefreshCw size={15} />
              </button>
              <button
                type="button"
                onClick={resetReceiptState}
                aria-label="Remove receipt"
                className="w-9 h-9 min-h-0 rounded-xl bg-black/70 text-white"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {processing && (
            <div
              className="p-3 rounded-xl flex items-center gap-2.5 text-[13px]"
              style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Loader2 size={16} className="animate-spin" />
              <span>{progressLabel}</span>
            </div>
          )}

          {!processing && error && (
            <div className="p-3 rounded-xl space-y-2" style={{ background: 'var(--neg-soft)' }}>
              <p className="text-[12.5px]" style={{ color: 'var(--neg)' }}>
                {error}
              </p>
              <button
                type="button"
                disabled={processing}
                onClick={() =>
                  void handleImageSelected(previewUrl, mimeType, fileName, idempotencyKey)
                }
                className="ledger-btn-secondary text-[12px] min-h-[36px]"
              >
                Retry analysis
              </button>
            </div>
          )}

          {extracted && (
            <div className="space-y-3 pt-1">
              {duplicateWarning && (
                <div
                  className="p-2.5 rounded-xl flex items-center gap-2 text-[12.5px]"
                  style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                >
                  <AlertTriangle size={15} />
                  <span>Possible duplicate transaction found for this amount and date.</span>
                </div>
              )}

              {extracted.uncertainFields.length > 0 && (
                <div
                  className="p-2.5 rounded-xl text-[12px]"
                  style={{ background: 'var(--warn-soft)', color: 'var(--warn)' }}
                >
                  Uncertain fields detected: {extracted.uncertainFields.join(', ')}. Please verify before confirming.
                </div>
              )}

              {lowCategoryConfidence && (
                <div
                  className="p-2.5 rounded-xl text-[12px]"
                  style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  Select a category manually — AI could not confidently match an existing category.
                </div>
              )}

              {(extracted.items.length > 0 || extracted.tax !== null || extracted.discount !== null) && (
                <div
                  className="rounded-xl p-3 space-y-1.5 text-[12px]"
                  style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
                >
                  <div className="font-semibold flex items-center justify-between">
                    <span>Extracted receipt details</span>
                    {extracted.tax !== null && extracted.tax !== undefined && (
                      <span style={{ color: 'var(--muted)' }}>
                        Tax: {extracted.currency} {extracted.tax}
                      </span>
                    )}
                  </div>
                  {extracted.items.length > 0 && (
                    <ul className="space-y-0.5 max-h-[84px] overflow-y-auto" style={{ color: 'var(--muted)' }}>
                      {extracted.items.slice(0, 8).map((item, idx) => (
                        <li key={`${item.name}-${idx}`} className="flex justify-between gap-2">
                          <span className="truncate">• {item.name}</span>
                          {item.price !== undefined && (
                            <span className="tabular-nums shrink-0">
                              {extracted.currency} {item.price}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11.5px] mb-1" style={{ color: 'var(--muted)' }}>
                    Merchant
                  </label>
                  <input
                    type="text"
                    value={merchant}
                    disabled={processing}
                    onChange={(e) => setMerchant(e.target.value)}
                    className="ledger-field"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] mb-1" style={{ color: 'var(--muted)' }}>
                    Amount ({extracted.currency})
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={amount}
                    disabled={processing}
                    onChange={(e) => setAmount(e.target.value)}
                    className="ledger-field"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] mb-1" style={{ color: 'var(--muted)' }}>
                    Date
                  </label>
                  <input
                    type="date"
                    value={date}
                    disabled={processing}
                    onChange={(e) => setDate(e.target.value)}
                    className="ledger-field"
                  />
                </div>
                <div>
                  <label className="block text-[11.5px] mb-1" style={{ color: 'var(--muted)' }}>
                    Description
                  </label>
                  <input
                    type="text"
                    value={description}
                    disabled={processing}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Transaction description"
                    className="ledger-field"
                  />
                </div>
              </div>

              {extracted.categoryCreatedByAi && (
                <div className="flex items-center gap-1.5 text-[11.5px]" style={{ color: 'var(--accent)' }}>
                  <Sparkles size={13} />
                  <span>New category created by AI and synced to your categories</span>
                  <span
                    className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
                    style={{ background: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    AI Created
                  </span>
                </div>
              )}

              <CategoryPicker
                categories={pickerCategories}
                selectedId={categoryId}
                onSelect={(id) => {
                  setCategoryId(id);
                  if (id) setLowCategoryConfidence(false);
                }}
                typeLabel="expense"
                disabled={processing}
                allowEmpty
              />

              <div>
                <label className="block text-[11.5px] mb-1" style={{ color: 'var(--muted)' }}>
                  Wallet &amp; Notes
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <select
                    value={walletId}
                    disabled={processing}
                    onChange={(e) => setWalletId(e.target.value)}
                    className="ledger-field"
                  >
                    {data.wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={memo}
                    disabled={processing}
                    onChange={(e) => setMemo(e.target.value)}
                    placeholder="Payment method / notes"
                    className="ledger-field"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void handleConfirmSave()}
                  disabled={processing}
                  className="ledger-btn-primary text-[13px]"
                >
                  <CheckCircle2 size={15} /> Confirm &amp; Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (pendingReceiptId) updateReceiptScanStatus(pendingReceiptId, 'cancelled');
                    onCancel();
                  }}
                  disabled={processing}
                  className="ledger-btn-secondary text-[13px]"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {offlineDrafts.length > 0 && (
        <div
          className="p-3 rounded-xl space-y-2"
          style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
        >
          <div className="flex items-center gap-2 text-[12px] font-medium" style={{ color: 'var(--warn)' }}>
            <WifiOff size={14} />
            <span>Offline receipt drafts ({offlineDrafts.length})</span>
          </div>
          {offlineDrafts.slice(0, 3).map((d) => (
            <div key={d.idempotencyKey} className="flex items-center justify-between gap-2 text-[12px]">
              <span className="truncate" style={{ color: 'var(--muted)' }}>
                Captured {d.createdAt.slice(0, 16).replace('T', ' ')}
              </span>
              {isOnline && (
                <button
                  type="button"
                  disabled={processing}
                  onClick={() =>
                    void handleImageSelected(
                      d.imageDataUrl,
                      d.mimeType,
                      'receipt-scan.jpg',
                      d.idempotencyKey,
                    )
                  }
                  className="text-[12px] min-h-0 px-2 py-1 rounded-lg"
                  style={{ color: 'var(--accent)' }}
                >
                  Process now
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <NegativeBalanceConfirmModal
        open={Boolean(negConfirm)}
        items={negConfirm ?? []}
        masked={data.profile.maskAmounts}
        actionLabel="receipt expense"
        onCancel={() => setNegConfirm(null)}
        onConfirm={() => {
          setNegConfirm(null);
          void handleConfirmSave(true);
        }}
      />
    </div>
  );
}
