import type { CurrencyCode, LedgerDataset, Wallet, Transaction } from '../types/ledger';

export interface SavingBox { id: string; cents: number; contributionId?: string }
export interface SavingContribution {
  id: string; boxId: string; sourceWalletId: string; cents: number;
  transactionId: string; createdAt: string; reversalTransactionId?: string;
}
export interface SavingChallenge {
  id: string; name: string; currency: CurrencyCode; targetCents: number;
  startDate: string; targetDate?: string; description: string; frequency?: string;
  status: 'active' | 'paused' | 'completed' | 'archived';
  completedAt?: string;
  walletId: string; boxes: SavingBox[]; contributions: SavingContribution[];
  milestones: number[]; version: number;
}
export type ChallengeAction =
  | { kind: 'create'; challenge: SavingChallenge }
  | { kind: 'delete'; id: string }
  | { kind: 'edit'; id: string; version: number; name: string; targetCents: number;
      startDate: string; targetDate?: string; description: string; frequency?: string; boxes: SavingBox[] }
  | { kind: 'status'; id: string; status: 'active' | 'paused' | 'archived' }
  | { kind: 'save'; id: string; boxId: string; walletId: string; cents: number; operationId: string; at: string }
  | { kind: 'undo'; id: string; contributionId: string; operationId: string; at: string }
  | { kind: 'check-date'; id: string; today: string };

export function savedCents(c: SavingChallenge) {
  return c.boxes.reduce((sum, b) => sum + (b.contributionId ? b.cents : 0), 0);
}
export function availableChallengeBalance(wallets: Wallet[], challenges: SavingChallenge[]) {
  const reserved = new Map(challenges.map(c => [c.walletId, savedCents(c) / 100]));
  return wallets
    .filter((w) => w.type !== 'credit_card')
    .reduce((sum, w) => sum + w.balance - Math.min(Math.max(0, w.balance), reserved.get(w.id) ?? 0), 0);
}
export function distributeCents(target: number, count: number): number[] {
  if (!Number.isSafeInteger(target) || !Number.isInteger(count) || count < 1 ||
      count > 200) throw new Error('Enter a valid target and 1–200 boxes.');
  if (target % 100 !== 0) throw new Error('Enter a whole-unit target to distribute without decimals.');
  if (target / 100 < count) throw new Error('The target must allow at least one whole unit per box.');
  if (count === 1) return [target];

  const total = BigInt(target) / 100n;
  const n = BigInt(count);
  const pairs = n * (n - 1n) / 2n;

  // Prefer ₹50, ₹10, then ₹1 steps when the resulting spread is at most
  // the average box amount. Put the sub-step remainder in the largest box.
  const stepped = (step: bigint): bigint[] | null => {
    const units = total / step;
    if (units < pairs + n) return null;
    const start = (units - pairs) / n;
    const extra = (units - pairs) % n;
    const remainder = total % step;
    return Array.from({ length: count }, (_, i) => {
      const index = BigInt(i);
      return (start + index + (index >= n - extra ? 1n : 0n)) * step
        + (index === n - 1n ? remainder : 0n);
    });
  };
  for (const step of [50n, 10n, 1n]) {
    const amounts = stepped(step);
    if (amounts && (amounts[count - 1] - amounts[0]) * n <= total)
      return amounts.map(amount => Number(amount * 100n));
  }

  // At small totals, distinct positive amounts may be impossible.
  // Keep the unique sequence if feasible, even when its spread exceeds
  // the preferred range. Otherwise vary a balanced floor/ceiling split.
  const unique = stepped(1n);
  if (unique) return unique.map(amount => Number(amount * 100n));
  const base = total / n;
  const extra = total % n;
  const amounts = Array.from({ length: count }, (_, i) => base + (BigInt(i) >= n - extra ? 1n : 0n));
  const spread = base / 3n > 0n ? base / 3n : 1n;
  for (let i = 0; i < Math.floor(count / 2); i++) {
    const j = count - 1 - i;
    const delta = spread < amounts[i] - 1n ? spread : amounts[i] - 1n;
    if (delta > 0n) { amounts[i] -= delta; amounts[j] += delta; }
  }
  // With a one-unit base, two boxes above the base can still be varied.
  if (base === 1n && extra >= 2n) {
    amounts[count - 2] = 1n;
    amounts[count - 1] = 3n;
  }
  return amounts.map(amount => Number(amount * 100n));
}
export function validateChallenge(c: Pick<SavingChallenge, 'name' | 'targetCents' | 'boxes' | 'startDate' | 'targetDate'>) {
  if (!c.name.trim() || !Number.isSafeInteger(c.targetCents) || c.targetCents <= 0 ||
      !c.startDate || (c.targetDate && c.targetDate < c.startDate) ||
      !c.boxes.length || c.boxes.length > 200 ||
      new Set(c.boxes.map(b => b.id)).size !== c.boxes.length ||
      c.boxes.some(b => !Number.isSafeInteger(b.cents) || b.cents <= 0) ||
      c.boxes.reduce((n, b) => n + b.cents, 0) !== c.targetCents)
    throw new Error('Enter a name, valid dates and positive boxes that add up to the target.');
}

// Demo mode uses the same transfer and reversal rules as the database operation.
export function applyChallengeAction(data: LedgerDataset, action: ChallengeAction): LedgerDataset {
  const challenges = [...(data.savingChallenges ?? [])];
  let wallets = [...data.wallets], transactions = [...data.transactions], notifications = [...data.notifications];
  const notify = (id: string, title: string, body: string) => {
    if (!notifications.some(n => n.id === id))
      notifications = [{ id, title, body, kind: 'system', isRead: false, actionRoute: 'saving-challenges',
        createdAt: new Date().toISOString() }, ...notifications];
  };
  if (action.kind === 'delete') {
    const challenge = challenges.find(c => c.id === action.id);
    if (!challenge) return data;
    const linked = transactions.filter(t => t.financialRecordKind === 'challenge' && t.financialRecordId === challenge.id);
    const linkedIds = new Set(linked.map(t => t.id));
    if (transactions.some(t => (t.walletId === challenge.walletId || t.toWalletId === challenge.walletId) && !linkedIds.has(t.id)))
      throw new Error('Move unrelated transactions out of the challenge wallet before deleting.');
    const deltas = new Map<string, number>();
    for (const t of linked) {
      if (t.type !== 'transfer' || !t.toWalletId || (t.walletId !== challenge.walletId && t.toWalletId !== challenge.walletId))
        throw new Error('Challenge transaction history is inconsistent.');
      const cents = Math.round(t.amount * 100);
      deltas.set(t.walletId, (deltas.get(t.walletId) ?? 0) + cents);
      deltas.set(t.toWalletId, (deltas.get(t.toWalletId) ?? 0) - cents);
    }
    const wallet = wallets.find(w => w.id === challenge.walletId);
    if (!wallet || Math.round(wallet.balance * 100) + (deltas.get(wallet.id) ?? 0) !== 0 ||
        [...deltas.keys()].some(id => !wallets.some(w => w.id === id)))
      throw new Error('Challenge wallet balance needs reconciliation before deleting.');
    return { ...data, savingChallenges: challenges.filter(c => c.id !== action.id),
      transactions: transactions.filter(t => !linkedIds.has(t.id)),
      wallets: wallets.filter(w => w.id !== challenge.walletId)
        .map(w => ({ ...w, balance: (Math.round(w.balance * 100) + (deltas.get(w.id) ?? 0)) / 100 })) };
  }
  if (action.kind === 'create') {
    const c = action.challenge;
    validateChallenge(c);
    if (challenges.some(x => x.id === c.id)) return data;
    const wallet: Wallet = { id: c.walletId, name: `Savings · ${c.name}`, type: 'savings',
      currency: c.currency, balance: 0, color: '#A791FF', icon: 'wallet', sortOrder: wallets.length };
    challenges.push(c); wallets.push(wallet);
  } else {
    const index = challenges.findIndex(c => c.id === action.id);
    if (index < 0) throw new Error('Challenge not found.');
    let c = { ...challenges[index], boxes: challenges[index].boxes.map(b => ({ ...b })),
      contributions: challenges[index].contributions.map(x => ({ ...x })), milestones: [...challenges[index].milestones] };
    const transfer = (from: string, to: string, cents: number, id: string, at: string, description: string) => {
      const source = wallets.find(w => w.id === from), dest = wallets.find(w => w.id === to);
      if (!source || !dest || from === to || source.currency !== c.currency || dest.currency !== c.currency)
        throw new Error('Choose a wallet in the challenge currency.');
      if (Math.round(source.balance * 100) < cents) throw new Error('Insufficient wallet balance.');
      wallets = wallets.map(w => w.id === from ? { ...w, balance: (Math.round(w.balance * 100) - cents) / 100 }
        : w.id === to ? { ...w, balance: (Math.round(w.balance * 100) + cents) / 100 } : w);
      const tx: Transaction = { id, type: 'transfer', amount: cents / 100, walletId: from, toWalletId: to,
        description, occurredAt: at, financialRecordId: c.id, financialRecordKind: 'challenge' };
      transactions = [tx, ...transactions];
    };
    if (action.kind === 'edit') {
      if (action.version !== c.version) throw new Error('Challenge changed. Reopen the editor.');
      const next = { ...c, name: action.name.trim(), targetCents: action.targetCents, startDate: action.startDate,
        targetDate: action.targetDate, description: action.description, frequency: action.frequency, boxes: action.boxes };
      validateChallenge(next);
      for (const b of c.boxes.filter(b => b.contributionId)) {
        const n = next.boxes.find(x => x.id === b.id);
        if (!n || n.cents !== b.cents || n.contributionId !== b.contributionId)
          throw new Error('Completed boxes cannot be changed.');
      }
      if (next.boxes.some(b => b.contributionId && !c.boxes.some(old => old.id === b.id && old.contributionId === b.contributionId)))
        throw new Error('Invalid completed box.');
      c = next;
      if (c.status === 'completed' && savedCents(c) < c.targetCents) {
        c.status = 'active';
        delete c.completedAt;
      }
    } else if (action.kind === 'status') {
      c.status = action.status === 'active' && savedCents(c) === c.targetCents ? 'completed' : action.status;
    } else if (action.kind === 'save') {
      if (c.contributions.some(x => x.id === action.operationId)) return data;
      const box = c.boxes.find(b => b.id === action.boxId);
      if (c.status !== 'active' || !box || box.contributionId || box.cents !== action.cents)
        throw new Error('This box changed or is unavailable. Reopen it.');
      transfer(action.walletId, c.walletId, box.cents, action.operationId, action.at, `Challenge: ${c.name}`);
      box.contributionId = action.operationId;
      c.contributions.push({ id: action.operationId, boxId: box.id, sourceWalletId: action.walletId,
        cents: box.cents, transactionId: action.operationId, createdAt: action.at });
      notify(action.operationId, 'Savings contribution', `${c.name}: box saved.`);
      for (const m of [25, 50, 75, 100]) if (savedCents(c) * 100 >= c.targetCents * m && !c.milestones.includes(m)) {
        c.milestones.push(m); notify(`${c.id}-${m}`, m === 100 ? 'Challenge completed' : 'Savings milestone', `${c.name}: ${m}% saved.`);
      }
      if (savedCents(c) === c.targetCents) { c.status = 'completed'; c.completedAt = action.at; }
    } else if (action.kind === 'undo') {
      const contribution = c.contributions.find(x => x.id === action.contributionId);
      if (!contribution) throw new Error('Contribution not found.');
      if (contribution.reversalTransactionId) return data;
      transfer(c.walletId, contribution.sourceWalletId, contribution.cents, action.operationId, action.at, `Reversal: ${c.name}`);
      contribution.reversalTransactionId = action.operationId;
      const box = c.boxes.find(b => b.id === contribution.boxId);
      if (box) delete box.contributionId;
      if (c.status === 'completed') c.status = 'active';
      delete c.completedAt;
    } else if (action.kind === 'check-date') {
      if (c.targetDate && c.status === 'active' && c.targetDate >= action.today &&
          Date.parse(c.targetDate) - Date.parse(action.today) <= 7 * 86400000)
        notify(`${c.id}-date-${c.targetDate}`, 'Savings target approaching', `${c.name} is due ${c.targetDate}.`);
    }
    c.version++; challenges[index] = c;
  }
  return { ...data, wallets, transactions, notifications, savingChallenges: challenges };
}
