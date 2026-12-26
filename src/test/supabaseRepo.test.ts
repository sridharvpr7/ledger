import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockFrom, failedTable } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  failedTable: { value: '' },
}));

vi.mock('../lib/supabase', () => ({
  supabase: { from: mockFrom },
}));

import { fetchOrSeedUserDataset } from '../lib/supabaseRepo';

function responseFor(table: string) {
  if (table === failedTable.value) return { data: null, error: { message: `${table} unavailable` } };
  if (table === 'profiles') {
    return {
      data: {
        id: 'user-1', full_name: 'Test User', account_label: 'Personal', appearance: 'dark',
        currency: 'INR', first_day_of_week: 'sunday', startup_screen: 'overview', language: 'English',
      },
      error: null,
    };
  }
  if (table === 'telegram_connections' || table === 'telegram_notification_preferences' || table === 'investment_tracking_settings') {
    return { data: null, error: null };
  }
  return { data: [], error: null };
}

function queryFor(table: string) {
  const query: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'order', 'limit']) {
    query[method] = vi.fn(() => query);
  }
  query.maybeSingle = vi.fn(() => Promise.resolve(responseFor(table)));
  query.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(responseFor(table)).then(resolve, reject);
  return query;
}

describe('Supabase dataset hydration', () => {
  beforeEach(() => {
    failedTable.value = '';
    mockFrom.mockImplementation((table: string) => queryFor(table));
  });

  it.each(['goal_transactions', 'loan_transactions'])(
    'does not turn a failed %s read into an empty history', async (table) => {
      failedTable.value = table;
      await expect(fetchOrSeedUserDataset('user-1', 'test@example.com', 'Test User'))
        .rejects.toThrow(`${table} unavailable`);
    },
  );
});
