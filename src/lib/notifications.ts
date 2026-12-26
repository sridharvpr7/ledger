import type { AppNotification, AppRoute, NotificationKind } from '../types/ledger';

export interface NotificationDraft {
  title: string;
  body: string;
  kind: NotificationKind;
  actionRoute?: AppRoute;
  dedupeKey?: string;
  entityId?: string;
}

export function buildNotificationRecord(
  id: string,
  draft: NotificationDraft,
  createdAt = new Date().toISOString(),
): AppNotification {
  return {
    id,
    title: draft.title,
    body: draft.body,
    kind: draft.kind,
    isRead: false,
    actionRoute: draft.actionRoute,
    dedupeKey: draft.dedupeKey,
    entityId: draft.entityId,
    createdAt,
  };
}

export function hasDuplicateNotification(
  existing: ReadonlyArray<AppNotification>,
  dedupeKey?: string,
): boolean {
  if (!dedupeKey) return false;
  return existing.some((n) => n.dedupeKey === dedupeKey);
}

export const BUDGET_THRESHOLDS = [100, 90, 75, 50] as const;
export const GOAL_MILESTONES = [100, 75, 50, 25] as const;

export function getBudgetThresholdCrossed(percentage: number): number | null {
  for (const t of BUDGET_THRESHOLDS) {
    if (percentage >= t) return t;
  }
  return null;
}

export function getGoalMilestoneCrossed(percentage: number): number | null {
  for (const m of GOAL_MILESTONES) {
    if (percentage >= m) return m;
  }
  return null;
}
