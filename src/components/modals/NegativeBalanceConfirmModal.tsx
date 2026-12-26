import { AlertTriangle } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { formatMoney } from '../../lib/format';
import type { NegativeBalanceImpactItem } from '../../lib/balancePolicy';

export function NegativeBalanceConfirmModal({
  open,
  items,
  masked = false,
  actionLabel = 'transaction',
  onCancel,
  onConfirm,
}: {
  open: boolean;
  items: ReadonlyArray<NegativeBalanceImpactItem>;
  masked?: boolean;
  actionLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!open || items.length === 0) return null;

  const isWorsening = items.some((i) => i.currentBalance < 0);

  return (
    <Modal
      open={open}
      onClose={onCancel}
      title="Negative balance confirmation"
      subtitle={
        isWorsening
          ? `This ${actionLabel} will increase an existing negative wallet balance.`
          : `This ${actionLabel} will take your wallet balance below zero.`
      }
      maxWidth={460}
    >
      <div className="space-y-4">
        <div
          className="rounded-xl p-3.5 flex items-start gap-3"
          style={{
            background: 'var(--neg-soft)',
            border: '1px solid rgba(255, 126, 145, 0.35)',
          }}
        >
          <AlertTriangle size={18} className="shrink-0 mt-0.5" style={{ color: 'var(--neg)' }} />
          <div className="text-[13px] space-y-2 flex-1 min-w-0">
            <p className="font-medium" style={{ color: 'var(--text)' }}>
              Please confirm before continuing:
            </p>
            <div className="space-y-1.5">
              {items.map((item) => (
                <div
                  key={item.wallet.id}
                  className="rounded-lg px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
                  style={{ background: 'var(--panel)', border: '1px solid var(--edge)' }}
                >
                  <span className="font-semibold truncate">{item.wallet.name}</span>
                  <span className="tabular-nums" style={{ color: 'var(--muted)' }}>
                    {formatMoney(item.currentBalance, item.wallet.currency, { masked })} →{' '}
                    <strong style={{ color: 'var(--neg)' }}>
                      {formatMoney(item.nextBalance, item.wallet.currency, { masked })}
                    </strong>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button type="button" onClick={onCancel} className="ledger-btn-secondary flex-1">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} className="ledger-btn-primary flex-1">
            Continue
          </button>
        </div>
      </div>
    </Modal>
  );
}
