import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { IconColorPicker, IconColorPreview } from '../ui/IconColorPicker';
import {
  WALLET_COLOR_OPTIONS,
  WALLET_ICON_OPTIONS,
  WALLET_TYPE_OPTIONS,
  normalizeWalletName,
  validateWalletInput,
} from '../../lib/walletValidation';
import { formatMoney } from '../../lib/format';
import type { Wallet, WalletType } from '../../types/ledger';

export function EditWalletModal({
  wallet,
  existingWallets,
  hasTransactions,
  masked = false,
  onClose,
  onSave,
}: {
  wallet: Wallet | null;
  existingWallets: ReadonlyArray<Wallet>;
  hasTransactions: boolean;
  masked?: boolean;
  onClose: () => void;
  onSave: (updated: Wallet) => Promise<{ error?: string }>;
}) {
  const [name, setName] = useState('');
  const [type, setType] = useState<WalletType>('bank');
  const [icon, setIcon] = useState('wallet');
  const [color, setColor] = useState('#6447DC');
  const [balanceInput, setBalanceInput] = useState('0');
  const [creditLimitInput, setCreditLimitInput] = useState('');
  const [statementDayInput, setStatementDayInput] = useState('15');
  const [dueDayInput, setDueDayInput] = useState('5');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!wallet) return;
    setName(wallet.name);
    setType(wallet.type);
    setIcon(wallet.icon || 'wallet');
    setColor(wallet.color || '#6447DC');
    setBalanceInput(String(wallet.balance));
    setCreditLimitInput(
      wallet.creditLimit !== undefined ? String(wallet.creditLimit) : '',
    );
    setStatementDayInput(String(wallet.statementDay ?? 15));
    setDueDayInput(String(wallet.dueDay ?? 5));
    setError(null);
    setSaving(false);
    submittingRef.current = false;
  }, [wallet]);

  if (!wallet) return null;

  const colorPalette = WALLET_COLOR_OPTIONS.includes(color)
    ? WALLET_COLOR_OPTIONS
    : [color, ...WALLET_COLOR_OPTIONS];

  const previewName = normalizeWalletName(name) || wallet.name;
  const typeLabel = WALLET_TYPE_OPTIONS.find((opt) => opt.value === type)?.label ?? type;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || saving) return;

    const validation = validateWalletInput({
      walletId: wallet.id,
      name,
      type,
      icon,
      color,
      balanceInput,
      creditLimitInput: type === 'credit_card' ? creditLimitInput : undefined,
      statementDayInput: type === 'credit_card' ? statementDayInput : undefined,
      dueDayInput: type === 'credit_card' ? dueDayInput : undefined,
      allowBalanceEdit: !hasTransactions,
      existingWallets,
    });

    if (!validation.ok) {
      setError(validation.error);
      return;
    }

    setError(null);
    setSaving(true);
    submittingRef.current = true;

    try {
      const res = await onSave({
        ...wallet,
        name: validation.normalizedName,
        type: validation.type,
        icon: validation.icon,
        color: validation.color,
        balance: !hasTransactions ? (validation.balance ?? wallet.balance) : wallet.balance,
        creditLimit: validation.type === 'credit_card' ? validation.creditLimit : undefined,
        statementDay: validation.type === 'credit_card' ? validation.statementDay : undefined,
        dueDay: validation.type === 'credit_card' ? validation.dueDay : undefined,
      });
      if (res?.error) {
        setError(res.error);
        return;
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save wallet changes.');
    } finally {
      setSaving(false);
      submittingRef.current = false;
    }
  };

  return (
    <Modal
      open={Boolean(wallet)}
      onClose={() => {
        if (!saving) onClose();
      }}
      title="Edit wallet"
      subtitle="Update wallet details without affecting existing transactions."
      maxWidth={500}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Live Preview */}
        <IconColorPreview
          icon={icon}
          color={color}
          title={previewName}
          subtitle={`${typeLabel} · ${wallet.currency}`}
          rightText={formatMoney(
            !hasTransactions && Number.isFinite(Number(balanceInput || 0))
              ? Number(balanceInput || 0)
              : wallet.balance,
            wallet.currency,
            { masked },
          )}
        />

        {/* Wallet Name */}
        <div>
          <label
            htmlFor="edit-wallet-name"
            className="block text-[12px] mb-1.5"
            style={{ color: 'var(--muted)' }}
          >
            Wallet name
          </label>
          <input
            id="edit-wallet-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. HDFC Bank"
            maxLength={60}
            disabled={saving}
            className="ledger-field"
          />
        </div>

        {/* Wallet Type */}
        <div>
          <label
            htmlFor="edit-wallet-type"
            className="block text-[12px] mb-1.5"
            style={{ color: 'var(--muted)' }}
          >
            Wallet type
          </label>
          <select
            id="edit-wallet-type"
            value={type}
            onChange={(e) => setType(e.target.value as WalletType)}
            disabled={saving}
            className="ledger-field"
          >
            {WALLET_TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {/* Opening Balance (editable only when wallet has no transactions) */}
        <div>
          <label
            htmlFor="edit-wallet-balance"
            className="block text-[12px] mb-1.5"
            style={{ color: 'var(--muted)' }}
          >
            {hasTransactions
              ? `Current balance (${wallet.currency})`
              : `Opening balance (${wallet.currency})`}
          </label>
          {hasTransactions ? (
            <div
              className="rounded-xl px-3.5 py-2.5 text-[13.5px] tabular-nums"
              style={{
                background: 'var(--field)',
                border: '1px solid var(--edge)',
                color: 'var(--muted)',
              }}
            >
              <div className="font-semibold" style={{ color: 'var(--text)' }}>
                {formatMoney(wallet.balance, wallet.currency, { masked })}
              </div>
              <p className="text-[11.5px] mt-1 leading-snug">
                Balance is locked because this wallet already has recorded transactions. Record a
                transaction or transfer to adjust it safely.
              </p>
            </div>
          ) : (
            <input
              id="edit-wallet-balance"
              type="number"
              step="0.01"
              value={balanceInput}
              onChange={(e) => {
                setBalanceInput(e.target.value);
                if (error) setError(null);
              }}
              disabled={saving}
              className="ledger-field"
            />
          )}
        </div>

        {type === 'credit_card' && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="edit-wallet-credit-limit"
                className="block text-[12px] mb-1.5"
                style={{ color: 'var(--muted)' }}
              >
                Credit limit ({wallet.currency})
              </label>
              <input
                id="edit-wallet-credit-limit"
                type="number"
                step="0.01"
                min="0"
                value={creditLimitInput}
                onChange={(e) => {
                  setCreditLimitInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="e.g. 100000"
                disabled={saving}
                className="ledger-field"
              />
            </div>
            <div>
              <label
                htmlFor="edit-wallet-statement-day"
                className="block text-[12px] mb-1.5"
                style={{ color: 'var(--muted)' }}
              >
                Statement day (1–28)
              </label>
              <input
                id="edit-wallet-statement-day"
                type="number"
                min="1"
                max="28"
                value={statementDayInput}
                onChange={(e) => {
                  setStatementDayInput(e.target.value);
                  if (error) setError(null);
                }}
                disabled={saving}
                className="ledger-field"
              />
            </div>
            <div>
              <label
                htmlFor="edit-wallet-due-day"
                className="block text-[12px] mb-1.5"
                style={{ color: 'var(--muted)' }}
              >
                Due day (1–28)
              </label>
              <input
                id="edit-wallet-due-day"
                type="number"
                min="1"
                max="28"
                value={dueDayInput}
                onChange={(e) => {
                  setDueDayInput(e.target.value);
                  if (error) setError(null);
                }}
                disabled={saving}
                className="ledger-field"
              />
            </div>
          </div>
        )}

        <IconColorPicker
          icon={icon}
          onChangeIcon={setIcon}
          color={color}
          onChangeColor={setColor}
          iconOptions={WALLET_ICON_OPTIONS}
          colorOptions={colorPalette}
          iconLabel="Wallet icon"
          colorLabel="Wallet color"
          disabled={saving}
        />

        {error && (
          <p role="alert" className="text-[13px]" style={{ color: 'var(--neg)' }}>
            {error}
          </p>
        )}

        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="ledger-btn-secondary flex-1"
          >
            Cancel
          </button>
          <button type="submit" disabled={saving} className="ledger-btn-primary flex-1 gap-2">
            {saving && <Loader2 size={15} className="animate-spin" />}
            <span>{saving ? 'Saving...' : 'Save changes'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
