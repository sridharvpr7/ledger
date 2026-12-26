import { useState } from 'react';
import { useLedger } from '../../store/LedgerContext';
import { Modal } from '../ui/Modal';
import { createPinVerifier } from '../../lib/pinSecurity';

export function SecurityModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, updateProfile, showToast } = useLedger();
  const [pinInput, setPinInput] = useState('');

  const handleTogglePin = async (checked: boolean) => {
    if (checked && !data.profile.pinHash) {
      if (!/^\d{4,6}$/.test(pinInput)) {
        showToast('Enter a 4 to 6 digit PIN below before enabling the lock.', 'error');
        return;
      }
      try {
        const pinHash = await createPinVerifier(pinInput);
        updateProfile({ pinEnabled: true, pinHash });
        setPinInput('');
        showToast('PIN lock enabled', 'success');
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not save PIN securely.', 'error');
      }
      return;
    }
    updateProfile({ pinEnabled: checked });
    showToast(checked ? 'PIN lock enabled' : 'PIN lock disabled', 'info');
  };

  const handleSavePin = async () => {
    if (!/^\d{4,6}$/.test(pinInput)) {
      showToast('PIN must be 4 to 6 numeric digits', 'error');
      return;
    }
    try {
      const pinHash = await createPinVerifier(pinInput);
      updateProfile({ pinEnabled: true, pinHash });
      setPinInput('');
      showToast('PIN updated', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not save PIN securely.', 'error');
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Security"
      subtitle="Configure application lock, passkey/biometrics, and amount privacy."
    >
      <div className="space-y-4">
        <div className="text-[13px] font-semibold">Account security</div>

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={data.profile.pinEnabled}
            onChange={(e) => handleTogglePin(e.target.checked)}
            className="w-4 h-4 accent-[#6447dc]"
          />
          <span className="text-[14px]">PIN lock</span>
        </label>

        {(data.profile.pinEnabled || !data.profile.pinHash) && (
          <div className="flex items-center gap-2 pl-7">
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Set 4–6 digit PIN"
              className="ledger-field"
            />
            <button type="button" onClick={handleSavePin} className="ledger-btn-secondary shrink-0">
              Save PIN
            </button>
          </div>
        )}

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={false}
            disabled
            className="w-4 h-4 accent-[#6447dc]"
          />
          <span className="text-[14px]">Biometrics / passkey</span>
        </label>

        <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
          Passkey verification is not configured yet. PIN lock uses secure, salted hashing.
        </p>

        <button
          type="button"
          onClick={() => {
            updateProfile({ maskAmounts: !data.profile.maskAmounts });
            showToast(
              !data.profile.maskAmounts ? 'Amounts masked' : 'Amounts visible',
              'info',
            );
          }}
          className="ledger-btn-secondary w-full"
        >
          {data.profile.maskAmounts ? 'Unmask amounts' : 'Mask amounts'}
        </button>
      </div>
    </Modal>
  );
}
