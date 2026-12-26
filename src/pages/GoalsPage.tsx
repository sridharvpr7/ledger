import { useRef, useState } from 'react';
import { History, ImagePlus, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { formatDateShort, formatMoney, formatTimeShort } from '../lib/format';
import { CategoryIcon } from '../components/ui/CategoryIcon';
import { Modal } from '../components/ui/Modal';
import { NegativeBalanceConfirmModal } from '../components/modals/NegativeBalanceConfirmModal';
import {
  evaluateNegativeBalanceImpact,
  type NegativeBalanceImpactItem,
} from '../lib/balancePolicy';
import {
  deleteUserMedia,
  fileToDataUrl,
  uploadUserMedia,
  validateMediaFile,
} from '../lib/mediaStorage';
import { newUuid } from '../lib/supabaseRepo';
import type { Goal } from '../types/ledger';

export function GoalsPage({
  addOpen,
  onOpenAdd,
  onCloseAdd,
}: {
  addOpen: boolean;
  onOpenAdd: () => void;
  onCloseAdd: () => void;
}) {
  const { data, addGoal, updateGoal, addMoneyToGoal, deleteGoal } = useLedger();

  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [targetDate, setTargetDate] = useState('2027-12-31');
  const [description, setDescription] = useState('');
  const [addImageFile, setAddImageFile] = useState<{ file: File; previewUrl: string } | null>(null);
  const [addImageError, setAddImageError] = useState<string | null>(null);
  const [savingAdd, setSavingAdd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const addImageInputRef = useRef<HTMLInputElement | null>(null);

  const [editingGoal, setEditingGoal] = useState<Goal | null>(null);
  const [editImageDraft, setEditImageDraft] = useState<{ file: File; previewUrl: string } | null>(null);
  const [editImageRemoved, setEditImageRemoved] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const editImageInputRef = useRef<HTMLInputElement | null>(null);

  const [historyGoal, setHistoryGoal] = useState<Goal | null>(null);
  const [historyPage, setHistoryPage] = useState(0);

  const [contribGoalId, setContribGoalId] = useState<string | null>(null);
  const [contribAmount, setContribAmount] = useState('');
  const [contribNote, setContribNote] = useState('');
  const [contribWalletId, setContribWalletId] = useState(data.wallets[0]?.id ?? '');
  const [negConfirm, setNegConfirm] = useState<{
    items: NegativeBalanceImpactItem[];
    goalId: string;
    amount: number;
    walletId?: string;
    note?: string;
  } | null>(null);

  const currency = data.profile.currency;
  const masked = data.profile.maskAmounts;

  const handleSelectImage = async (
    e: React.ChangeEvent<HTMLInputElement>,
    mode: 'add' | 'edit',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateMediaFile(file);
    if (err) {
      if (mode === 'add') setAddImageError(err);
      else setEditError(err);
      return;
    }
    try {
      const previewUrl = await fileToDataUrl(file);
      if (mode === 'add') {
        setAddImageError(null);
        setAddImageFile({ file, previewUrl });
      } else {
        setEditError(null);
        setEditImageRemoved(false);
        setEditImageDraft({ file, previewUrl });
      }
    } catch {
      const msg = 'Could not read image file.';
      if (mode === 'add') setAddImageError(msg);
      else setEditError(msg);
    }
  };

  const handleAddGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingAdd) return;
    const target = Number(targetAmount);
    if (!name.trim()) {
      setError('Enter a goal name.');
      return;
    }
    if (!Number.isFinite(target) || target <= 0) {
      setError('Enter a target amount greater than zero.');
      return;
    }

    setSavingAdd(true);
    setError(null);
    let imageUrl: string | undefined;
    if (addImageFile) {
      const up = await uploadUserMedia({
        userId: data.profile.id,
        folder: 'goals',
        entityId: newUuid(),
        file: addImageFile.file,
      });
      if (up.error) {
        setSavingAdd(false);
        setError(up.error);
        return;
      }
      imageUrl = up.url;
    }

    addGoal({
      name: name.trim(),
      icon: 'target',
      color: '#A791FF',
      targetAmount: target,
      currentAmount: 0,
      targetDate: targetDate || undefined,
      description: description.trim() || undefined,
      imageUrl,
    });
    setName('');
    setTargetAmount('');
    setDescription('');
    setAddImageFile(null);
    setAddImageError(null);
    setSavingAdd(false);
    onCloseAdd();
  };

  const handleSaveEditGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGoal || savingEdit) return;
    if (!editingGoal.name.trim()) {
      setEditError('Enter a goal name.');
      return;
    }
    if (!Number.isFinite(editingGoal.targetAmount) || editingGoal.targetAmount <= 0) {
      setEditError('Enter a target amount greater than zero.');
      return;
    }

    setSavingEdit(true);
    setEditError(null);
    let nextImageUrl = editImageRemoved ? undefined : editingGoal.imageUrl;
    const oldImageUrl = editingGoal.imageUrl;

    if (editImageDraft) {
      const up = await uploadUserMedia({
        userId: data.profile.id,
        folder: 'goals',
        entityId: editingGoal.id,
        file: editImageDraft.file,
      });
      if (up.error) {
        setSavingEdit(false);
        setEditError(up.error);
        return;
      }
      nextImageUrl = up.url;
    }

    updateGoal({
      ...editingGoal,
      name: editingGoal.name.trim(),
      description: editingGoal.description?.trim() || undefined,
      imageUrl: nextImageUrl,
    });

    if (oldImageUrl && oldImageUrl !== nextImageUrl) {
      void deleteUserMedia(oldImageUrl);
    }

    setSavingEdit(false);
    setEditImageDraft(null);
    setEditImageRemoved(false);
    setEditingGoal(null);
  };

  const handleContribute = (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(contribAmount);
    if (!contribGoalId || !Number.isFinite(amt) || amt <= 0) return;
    if (contribWalletId) {
      const impact = evaluateNegativeBalanceImpact(data.wallets, [
        { walletId: contribWalletId, delta: -amt },
      ]);
      if (impact.requiresConfirmation) {
        setNegConfirm({
          items: impact.affectedWallets,
          goalId: contribGoalId,
          amount: amt,
          walletId: contribWalletId,
          note: contribNote.trim() || undefined,
        });
        return;
      }
    }
    addMoneyToGoal(contribGoalId, amt, contribWalletId || undefined, {
      note: contribNote.trim() || undefined,
    });
    setContribAmount('');
    setContribNote('');
    setContribGoalId(null);
  };

  const pageSize = 8;
  const activeHistoryItems = historyGoal
    ? (data.goalTransactions ?? []).filter((gt) => gt.goalId === historyGoal.id)
    : [];
  const totalHistoryPages = Math.max(1, Math.ceil(activeHistoryItems.length / pageSize));
  const pagedHistoryItems = activeHistoryItems.slice(
    historyPage * pageSize,
    (historyPage + 1) * pageSize,
  );

  return (
    <div className="space-y-5">
      <div className="flex justify-end lg:hidden">
        <button type="button" onClick={onOpenAdd} className="ledger-btn-primary">
          <Plus size={16} /> Add goal
        </button>
      </div>

      {data.goals.length === 0 ? (
        <section className="ledger-card p-10 text-center">
          <p className="text-[14px]" style={{ color: 'var(--muted)' }}>
            No savings goals yet. Create your first goal to track progress.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data.goals.map((g) => {
            const pct =
              g.targetAmount > 0
                ? Math.min(100, Math.round((g.currentAmount / g.targetAmount) * 100))
                : 0;
            return (
              <section key={g.id} className="ledger-card p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    {g.imageUrl ? (
                      <img
                        src={g.imageUrl}
                        alt={g.name}
                        className="w-11 h-11 rounded-xl object-cover shrink-0 border"
                        style={{ borderColor: 'var(--edge)' }}
                      />
                    ) : (
                      <CategoryIcon icon={g.icon} color={g.color} />
                    )}
                    {g.description && (
                      <p className="text-[12px] line-clamp-2" style={{ color: 'var(--muted)' }}>
                        {g.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingGoal(g);
                        setEditImageDraft(null);
                        setEditImageRemoved(false);
                        setEditError(null);
                      }}
                      aria-label={`Edit ${g.name}`}
                      className="w-8 h-8 min-h-0 rounded-lg opacity-70 hover:opacity-100"
                      style={{ color: 'var(--muted)' }}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteGoal(g.id)}
                      aria-label={`Delete ${g.name}`}
                      className="w-8 h-8 min-h-0 rounded-lg opacity-60 hover:opacity-100"
                      style={{ color: 'var(--neg)' }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[15px] font-semibold mb-2">
                    <span>{g.name}</span>
                    <span className="tabular-nums text-[13px]" style={{ color: 'var(--muted)' }}>
                      {pct}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--field)' }}>
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${pct}%`, background: g.color }}
                    />
                  </div>
                  <div
                    className="flex items-center justify-between text-[12.5px] mt-2"
                    style={{ color: 'var(--muted)' }}
                  >
                    <span className="tabular-nums">
                      {formatMoney(g.currentAmount, currency, { masked })} of{' '}
                      {formatMoney(g.targetAmount, currency, { masked })}
                    </span>
                    {g.targetDate && <span>{formatDateShort(g.targetDate)}</span>}
                  </div>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setContribGoalId(g.id)}
                    className="ledger-btn-secondary w-full"
                  >
                    <Plus size={15} /> Add money
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHistoryGoal(g);
                      setHistoryPage(0);
                    }}
                    aria-label={`View Transactions for ${g.name}`}
                    className="ledger-btn-secondary w-full text-[13px]"
                  >
                    <History size={14} /> View Transactions
                  </button>
                </div>
              </section>
            );
          })}
        </div>
      )}

      {/* Add Goal Modal */}
      <Modal open={addOpen} onClose={onCloseAdd} title="Add goal">
        <form onSubmit={(e) => void handleAddGoal(e)} className="space-y-4">
          <input
            ref={addImageInputRef}
            type="file"
            accept="image/jpeg,image/jpg,image/png,image/webp"
            className="hidden"
            aria-label="Upload goal image"
            onChange={(e) => void handleSelectImage(e, 'add')}
          />
          <div className="flex items-center gap-3">
            {addImageFile ? (
              <img
                src={addImageFile.previewUrl}
                alt="Goal preview"
                className="w-14 h-14 rounded-xl object-cover border"
                style={{ borderColor: 'var(--edge)' }}
              />
            ) : (
              <CategoryIcon icon="target" color="#A791FF" boxSize={56} size={22} />
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => addImageInputRef.current?.click()}
                className="ledger-btn-secondary min-h-[34px] text-[12px] px-3 gap-1.5"
              >
                <ImagePlus size={14} /> {addImageFile ? 'Change image' : 'Add image'}
              </button>
              {addImageFile && (
                <button
                  type="button"
                  onClick={() => setAddImageFile(null)}
                  className="ledger-btn-secondary min-h-[34px] text-[12px] px-3"
                  style={{ color: 'var(--neg)' }}
                >
                  Remove
                </button>
              )}
            </div>
          </div>
          {addImageError && (
            <p role="alert" className="text-[12.5px]" style={{ color: 'var(--neg)' }}>
              {addImageError}
            </p>
          )}
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Goal name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Home down payment"
              className="ledger-field"
            />
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Description (optional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. 20% down payment fund"
              className="ledger-field"
            />
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Target amount ({currency})
            </label>
            <input
              type="number"
              step="0.01"
              value={targetAmount}
              onChange={(e) => setTargetAmount(e.target.value)}
              placeholder="100000"
              className="ledger-field"
            />
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Target date
            </label>
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="ledger-field"
            />
          </div>
          {error && (
            <p className="text-[13px]" style={{ color: 'var(--neg)' }}>
              {error}
            </p>
          )}
          <button type="submit" disabled={savingAdd} className="ledger-btn-primary w-full gap-2">
            {savingAdd && <Loader2 size={15} className="animate-spin" />}
            <span>{savingAdd ? 'Creating...' : 'Create goal'}</span>
          </button>
        </form>
      </Modal>

      {/* Edit Goal Modal */}
      <Modal
        open={Boolean(editingGoal)}
        onClose={() => {
          if (!savingEdit) setEditingGoal(null);
        }}
        title="Edit goal"
      >
        {editingGoal && (
          <form onSubmit={(e) => void handleSaveEditGoal(e)} className="space-y-4">
            <input
              ref={editImageInputRef}
              type="file"
              accept="image/jpeg,image/jpg,image/png,image/webp"
              className="hidden"
              aria-label="Change goal image"
              onChange={(e) => void handleSelectImage(e, 'edit')}
            />
            <div className="flex items-center gap-3">
              {editImageDraft ? (
                <img
                  src={editImageDraft.previewUrl}
                  alt="Goal preview"
                  className="w-14 h-14 rounded-xl object-cover border"
                  style={{ borderColor: 'var(--edge)' }}
                />
              ) : !editImageRemoved && editingGoal.imageUrl ? (
                <img
                  src={editingGoal.imageUrl}
                  alt={editingGoal.name}
                  className="w-14 h-14 rounded-xl object-cover border"
                  style={{ borderColor: 'var(--edge)' }}
                />
              ) : (
                <CategoryIcon icon={editingGoal.icon} color={editingGoal.color} boxSize={56} size={22} />
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => editImageInputRef.current?.click()}
                  className="ledger-btn-secondary min-h-[34px] text-[12px] px-3 gap-1.5"
                >
                  <ImagePlus size={14} />{' '}
                  {editImageDraft || (!editImageRemoved && editingGoal.imageUrl)
                    ? 'Change image'
                    : 'Upload image'}
                </button>
                {(editImageDraft || (!editImageRemoved && editingGoal.imageUrl)) && (
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => {
                      setEditImageDraft(null);
                      setEditImageRemoved(true);
                    }}
                    className="ledger-btn-secondary min-h-[34px] text-[12px] px-3 gap-1"
                    style={{ color: 'var(--neg)' }}
                  >
                    <X size={13} /> Remove image
                  </button>
                )}
              </div>
            </div>
            <div>
              <label
                htmlFor="edit-goal-name"
                className="block text-[12px] mb-1.5"
                style={{ color: 'var(--muted)' }}
              >
                Goal name
              </label>
              <input
                id="edit-goal-name"
                type="text"
                value={editingGoal.name}
                onChange={(e) => setEditingGoal({ ...editingGoal, name: e.target.value })}
                className="ledger-field"
              />
            </div>
            <div>
              <label
                htmlFor="edit-goal-description"
                className="block text-[12px] mb-1.5"
                style={{ color: 'var(--muted)' }}
              >
                Description
              </label>
              <input
                id="edit-goal-description"
                type="text"
                value={editingGoal.description ?? ''}
                onChange={(e) => setEditingGoal({ ...editingGoal, description: e.target.value })}
                className="ledger-field"
              />
            </div>
            <div>
              <label
                htmlFor="edit-goal-target"
                className="block text-[12px] mb-1.5"
                style={{ color: 'var(--muted)' }}
              >
                Target amount ({currency})
              </label>
              <input
                id="edit-goal-target"
                type="number"
                step="0.01"
                value={editingGoal.targetAmount}
                onChange={(e) =>
                  setEditingGoal({ ...editingGoal, targetAmount: Number(e.target.value) })
                }
                className="ledger-field"
              />
            </div>
            <div>
              <label
                htmlFor="edit-goal-date"
                className="block text-[12px] mb-1.5"
                style={{ color: 'var(--muted)' }}
              >
                Target date
              </label>
              <input
                id="edit-goal-date"
                type="date"
                value={editingGoal.targetDate ?? ''}
                onChange={(e) =>
                  setEditingGoal({ ...editingGoal, targetDate: e.target.value || undefined })
                }
                className="ledger-field"
              />
            </div>
            {editError && (
              <p role="alert" className="text-[13px]" style={{ color: 'var(--neg)' }}>
                {editError}
              </p>
            )}
            <div className="flex gap-3">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditingGoal(null)}
                className="ledger-btn-secondary flex-1"
              >
                Cancel
              </button>
              <button type="submit" disabled={savingEdit} className="ledger-btn-primary flex-1 gap-2">
                {savingEdit && <Loader2 size={15} className="animate-spin" />}
                <span>{savingEdit ? 'Saving...' : 'Save goal'}</span>
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Goal Transaction History Modal */}
      <Modal
        open={Boolean(historyGoal)}
        onClose={() => setHistoryGoal(null)}
        title={historyGoal ? `${historyGoal.name} · Transactions` : 'Goal transactions'}
        subtitle="Contributions and balance changes for this goal only."
        maxWidth={540}
      >
        {historyGoal && (
          <div className="space-y-4">
            {pagedHistoryItems.length === 0 ? (
              <p className="py-8 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
                No transactions recorded for this goal yet.
              </p>
            ) : (
              <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
                {pagedHistoryItems.map((gt) => (
                  <div key={gt.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-medium capitalize">
                        {gt.type} · {gt.note || 'Goal update'}
                      </div>
                      <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--muted)' }}>
                        {formatDateShort(gt.occurredAt)} · {formatTimeShort(gt.occurredAt)}
                      </div>
                      <div className="text-[11.5px] mt-0.5 tabular-nums" style={{ color: 'var(--muted)' }}>
                        Balance: {formatMoney(gt.previousBalance, currency, { masked })} →{' '}
                        <strong style={{ color: 'var(--text)' }}>
                          {formatMoney(gt.newBalance, currency, { masked })}
                        </strong>
                      </div>
                    </div>
                    <span className="text-[14px] font-semibold tabular-nums shrink-0" style={{ color: 'var(--pos)' }}>
                      +{formatMoney(gt.amount, currency, { masked })}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {totalHistoryPages > 1 && (
              <div className="flex items-center justify-between pt-2 text-[12px]">
                <button
                  type="button"
                  disabled={historyPage === 0}
                  onClick={() => setHistoryPage((p) => Math.max(0, p - 1))}
                  className="ledger-btn-secondary min-h-[32px] px-3 text-[12px]"
                >
                  Previous
                </button>
                <span style={{ color: 'var(--muted)' }}>
                  Page {historyPage + 1} of {totalHistoryPages}
                </span>
                <button
                  type="button"
                  disabled={historyPage + 1 >= totalHistoryPages}
                  onClick={() => setHistoryPage((p) => Math.min(totalHistoryPages - 1, p + 1))}
                  className="ledger-btn-secondary min-h-[32px] px-3 text-[12px]"
                >
                  Next
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Add Money to Goal Modal */}
      <Modal
        open={Boolean(contribGoalId)}
        onClose={() => setContribGoalId(null)}
        title="Add money to goal"
      >
        <form onSubmit={handleContribute} className="space-y-4">
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Amount ({currency})
            </label>
            <input
              type="number"
              step="0.01"
              required
              min="1"
              value={contribAmount}
              onChange={(e) => setContribAmount(e.target.value)}
              placeholder="5000"
              className="ledger-field"
            />
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Deduct from wallet
            </label>
            <select
              value={contribWalletId}
              onChange={(e) => setContribWalletId(e.target.value)}
              className="ledger-field"
            >
              <option value="">Track contribution only</option>
              {data.wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[12px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Note (optional)
            </label>
            <input
              type="text"
              value={contribNote}
              onChange={(e) => setContribNote(e.target.value)}
              placeholder="e.g. Monthly savings transfer"
              className="ledger-field"
            />
          </div>
          <button type="submit" className="ledger-btn-primary w-full">
            Add contribution
          </button>
        </form>
      </Modal>
      <NegativeBalanceConfirmModal
        open={Boolean(negConfirm)}
        items={negConfirm?.items ?? []}
        masked={masked}
        actionLabel="goal contribution"
        onCancel={() => setNegConfirm(null)}
        onConfirm={() => {
          if (!negConfirm) return;
          const { goalId, amount, walletId, note } = negConfirm;
          setNegConfirm(null);
          addMoneyToGoal(goalId, amount, walletId, { allowNegative: true, note });
          setContribAmount('');
          setContribNote('');
          setContribGoalId(null);
        }}
      />
    </div>
  );
}
