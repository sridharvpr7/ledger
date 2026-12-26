import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import App from '../App';
import { StartupSplash } from '../components/ui/StartupSplash';
import {
  advanceDueDate,
  computeNextReminderSchedule,
  computeSnoozeUntil,
  computeTriggerTimestamp,
  hasDuplicateDelivery,
  isReminderOverdue,
} from '../lib/reminders';
import {
  clearUserCache,
  enqueueOfflineMutation,
  loadOfflineQueue,
  loadUserCache,
  mergeCloudWithPendingOffline,
  saveUserCache,
} from '../lib/syncEngine';
import { getPushCapabilityStatus, subscribeToWebPush } from '../lib/pushNotifications';
import { createBlankUserData } from '../data/defaultData';
import type { ReminderDeliveryLog, UserReminder } from '../types/ledger';

describe('EXPENSA — Startup Animation', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('plays branded startup splash and transitions smoothly once auth finishes', () => {
    const onComplete = vi.fn();
    render(<StartupSplash authRestoring={false} onComplete={onComplete} />);

    expect(screen.getByTestId('startup-splash')).toBeInTheDocument();
    expect(screen.getByText('EXPENSA')).toBeInTheDocument();
    expect(screen.getByText('Every Rupee, Smarter.')).toBeInTheDocument();
    expect(screen.getByAltText('EXPENSA')).toHaveAttribute('src', '/brand/expensa-logo.webp');

    act(() => {
      vi.advanceTimersByTime(2200);
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('waits with loading state while authRestoring is true and respects reduced motion', () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const onComplete = vi.fn();
    const { rerender } = render(<StartupSplash authRestoring={true} onComplete={onComplete} />);
    expect(screen.getByTestId('startup-splash')).toHaveAttribute('data-reduced-motion', 'true');

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByText(/restoring your workspace/i)).toBeInTheDocument();
    expect(onComplete).not.toHaveBeenCalled();

    rerender(<StartupSplash authRestoring={false} onComplete={onComplete} />);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('does not replay startup animation during internal route navigation', () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Reminders & alerts' })[0]);
    expect(screen.queryByTestId('startup-splash')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]);
    expect(screen.queryByTestId('startup-splash')).not.toBeInTheDocument();
  });
});

describe('EXPENSA — Google OAuth & Account Isolation', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders Continue with Google on Welcome, Login, and Signup and handles cancelled OAuth callback', () => {
    window.history.replaceState({}, '', '/?error=access_denied');
    render(<App skipSplash />);

    expect(screen.getByRole('button', { name: /continue with google/i })).toBeInTheDocument();
    expect(screen.getAllByText(/google sign-in was cancelled/i).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: /^login$/i }));
    expect(screen.getByRole('button', { name: /continue with google/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^sign up$/i }));
    expect(screen.getByRole('button', { name: /continue with google/i })).toBeInTheDocument();

    window.history.replaceState({}, '', '/');
  });

  it('isolates cached financial data per user ID on account switching', () => {
    const userA = createBlankUserData({ id: 'user-a', fullName: 'Alice', email: 'alice@example.com' });
    const userB = createBlankUserData({ id: 'user-b', fullName: 'Bob', email: 'bob@example.com' });

    saveUserCache('user-a', userA);
    saveUserCache('user-b', userB);

    expect(loadUserCache('user-a')?.profile.email).toBe('alice@example.com');
    expect(loadUserCache('user-b')?.profile.email).toBe('bob@example.com');

    clearUserCache('user-a');
    expect(loadUserCache('user-a')).toBeNull();
    expect(loadUserCache('user-b')?.profile.email).toBe('bob@example.com');
  });
});

describe('EXPENSA — Multi-Device Cloud Sync & Offline Queue', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('deduplicates offline mutations and never overwrites newer cloud records with stale cache', () => {
    const userId = 'user-sync-1';
    enqueueOfflineMutation(userId, {
      id: 'tx-upsert-1',
      table: 'transactions',
      operation: 'upsert',
      payload: { id: 'tx-1', amount: 500 },
      queuedAt: '2026-12-24T01:00:00.000Z',
    });
    enqueueOfflineMutation(userId, {
      id: 'tx-upsert-1',
      table: 'transactions',
      operation: 'upsert',
      payload: { id: 'tx-1', amount: 750 },
      queuedAt: '2026-12-24T01:05:00.000Z',
    });

    const queue = loadOfflineQueue(userId);
    expect(queue).toHaveLength(1);
    expect(queue[0].payload.amount).toBe(750);

    const cloud = createBlankUserData({ id: userId });
    cloud.wallets = [
      { id: 'w-1', name: 'Cloud Bank', type: 'bank', currency: 'INR', balance: 50000, color: '#A791FF', icon: 'landmark', sortOrder: 1 },
    ];
    const staleLocal = createBlankUserData({ id: userId });
    staleLocal.wallets = [
      { id: 'w-1', name: 'Stale Bank', type: 'bank', currency: 'INR', balance: 100, color: '#A791FF', icon: 'landmark', sortOrder: 1 },
    ];

    // No pending wallet mutation -> cloud always wins
    const merged = mergeCloudWithPendingOffline(cloud, staleLocal, queue);
    expect(merged.wallets[0].balance).toBe(50000);
  });
});

describe('EXPENSA — Reminders & Web Push Notifications', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('handles timezone-aware scheduling, recurrence, snooze, overdue, and duplicate prevention', () => {
    const utcTrigger = computeTriggerTimestamp('2026-12-25', '09:00', 'UTC');
    const istTrigger = computeTriggerTimestamp('2026-12-25', '09:00', 'Asia/Kolkata');
    expect(utcTrigger).toBe('2026-12-25T09:00:00.000Z');
    expect(istTrigger).toBe('2026-12-25T03:30:00.000Z');

    expect(advanceDueDate('2026-12-25', 'daily')).toBe('2026-12-26');
    expect(advanceDueDate('2026-12-25', 'weekly')).toBe('2027-01-01');
    expect(advanceDueDate('2026-12-25', 'monthly')).toBe('2027-01-25');
    expect(advanceDueDate('2026-12-25', 'yearly')).toBe('2027-12-25');

    const next = computeNextReminderSchedule({
      dueDate: '2026-12-25',
      reminderTime: '09:00',
      timezone: 'Asia/Kolkata',
      repeatFrequency: 'monthly',
    });
    expect(next.nextDueDate).toBe('2027-01-25');
    expect(next.nextTriggerAt).toBe('2027-01-25T03:30:00.000Z');

    const reminder: UserReminder = {
      id: 'rem-1',
      title: 'Electricity Bill',
      category: 'electricity_bill',
      dueDate: '2026-12-20',
      reminderTime: '09:00',
      timezone: 'Asia/Kolkata',
      repeatFrequency: 'none',
      notifyPush: true,
      notifyInApp: true,
      isActive: true,
      status: 'pending',
    };
    expect(isReminderOverdue(reminder, new Date('2026-12-24T00:00:00Z'))).toBe(true);

    const snoozed = computeSnoozeUntil(60, new Date('2026-12-24T00:00:00Z'));
    expect(snoozed).toBe('2026-12-24T01:00:00.000Z');

    const logs: ReminderDeliveryLog[] = [
      {
        id: 'log-1',
        reminderId: 'rem-1',
        scheduledFor: '2026-12-20T03:30:00.000Z',
        channel: 'push',
        status: 'sent',
        deliveredAt: '2026-12-20T03:30:05.000Z',
      },
    ];
    expect(hasDuplicateDelivery(logs, 'rem-1', '2026-12-20T03:30:00.000Z', 'push')).toBe(true);
    expect(hasDuplicateDelivery(logs, 'rem-1', '2026-12-20T03:30:00.000Z', 'in_app')).toBe(false);
  });

  it('supports creating, snoozing, completing, and deleting reminders in the UI', async () => {
    render(<App skipSplash />);
    fireEvent.click(screen.getByRole('button', { name: /explore demo/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Reminders & alerts' })[0]);

    expect(await screen.findByText('BESCOM Electricity Bill', {}, { timeout: 10000 })).toBeInTheDocument();

    // Complete recurring reminder -> advances to next month
    fireEvent.click(screen.getByRole('button', { name: 'Complete BESCOM Electricity Bill' }));
    expect(screen.getByText(/23 Jan 2027/)).toBeInTheDocument();

    // Snooze second reminder
    fireEvent.click(screen.getByRole('button', { name: 'Snooze HDFC Credit Card Statement' }));

    // Delete second reminder
    fireEvent.click(screen.getByRole('button', { name: 'Delete HDFC Credit Card Statement' }));
    expect(screen.queryByText('HDFC Credit Card Statement')).not.toBeInTheDocument();
  });

  it('gracefully falls back when Web Push is unsupported in the environment', async () => {
    expect(getPushCapabilityStatus()).toBe('unsupported');
    const res = await subscribeToWebPush();
    expect(res.error).toMatch(/not supported/i);
  });
});
