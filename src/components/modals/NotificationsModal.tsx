import { useState } from 'react';
import { Bell, ChevronRight, Trash2 } from 'lucide-react';
import { useLedger } from '../../store/LedgerContext';
import { formatDateShort, formatTimeShort } from '../../lib/format';
import { Modal } from '../ui/Modal';
import type { NotificationKind } from '../../types/ledger';

const FILTERS: ReadonlyArray<{ id: 'all' | NotificationKind; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'budget', label: 'Budget' },
  { id: 'goal', label: 'Goals' },
  { id: 'loan', label: 'Loans' },
  { id: 'debt', label: 'Debts' },
  { id: 'transaction', label: 'Activity' },
  { id: 'bill', label: 'Bills' },
];

export function NotificationsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const {
    data,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    setRoute,
  } = useLedger();
  const [filter, setFilter] = useState<'all' | NotificationKind>('all');

  const unreadCount = data.notifications.filter((n) => !n.isRead).length;
  const visible = data.notifications.filter((n) => (filter === 'all' ? true : n.kind === filter));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
      maxWidth={540}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className="min-h-[30px] px-2.5 rounded-lg text-[12px] font-medium"
                style={{
                  background: active ? 'var(--accent-solid)' : 'var(--field)',
                  color: active ? '#FFFFFF' : 'var(--muted)',
                  border: '1px solid var(--edge)',
                }}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {visible.length === 0 ? (
          <div className="py-10 text-center text-[13px]" style={{ color: 'var(--muted)' }}>
            {filter === 'all'
              ? 'No notifications right now.'
              : `No ${filter} notifications right now.`}
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[55vh] overflow-y-auto pr-0.5">
            {visible.map((n) => (
              <div
                key={n.id}
                className="p-3 rounded-2xl flex items-center justify-between gap-2 transition-colors"
                style={{
                  background: n.isRead ? 'transparent' : 'var(--field)',
                  border: '1px solid var(--edge)',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    markNotificationRead(n.id);
                    if (n.actionRoute) {
                      setRoute(n.actionRoute);
                      onClose();
                    }
                  }}
                  className="flex-1 text-left flex items-center justify-between gap-3 min-w-0 min-h-0"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                      style={{
                        background:
                          n.kind === 'budget' || n.kind === 'bill'
                            ? 'var(--warn-soft)'
                            : 'var(--accent-soft)',
                        color:
                          n.kind === 'budget' || n.kind === 'bill'
                            ? 'var(--warn)'
                            : 'var(--accent)',
                      }}
                    >
                      <Bell size={16} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {!n.isRead && (
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ background: 'var(--accent)' }}
                          />
                        )}
                        <div className="text-[13.5px] font-medium truncate">{n.title}</div>
                      </div>
                      <div className="text-[12px] truncate" style={{ color: 'var(--muted)' }}>
                        {n.body}
                      </div>
                      <div className="text-[11px] mt-0.5" style={{ color: 'var(--muted)' }}>
                        {formatDateShort(n.createdAt)} · {formatTimeShort(n.createdAt)}
                      </div>
                    </div>
                  </div>
                  <ChevronRight size={15} className="shrink-0" style={{ color: 'var(--muted)' }} />
                </button>
                <button
                  type="button"
                  onClick={() => deleteNotification(n.id)}
                  aria-label={`Dismiss ${n.title}`}
                  className="w-8 h-8 min-h-0 rounded-lg opacity-60 hover:opacity-100 shrink-0"
                  style={{ color: 'var(--muted)' }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        )}

        {data.notifications.length > 0 && (
          <button
            type="button"
            onClick={markAllNotificationsRead}
            className="w-full text-[13px] font-medium pt-1"
            style={{ color: 'var(--text)' }}
          >
            Mark all as read
          </button>
        )}
      </div>
    </Modal>
  );
}
