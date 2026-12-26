-- Additive migration: Credit card billing-cycle and credit-limit metadata on wallets.
-- Non-credit-card negative-balance confirmation is enforced in application/Telegram flows.
-- NOTE: Leave unapplied until approved for Test / Production deployment.

alter table public.wallets
  add column if not exists credit_limit numeric(14, 2) check (credit_limit is null or credit_limit >= 0),
  add column if not exists statement_day integer check (statement_day is null or (statement_day between 1 and 28)),
  add column if not exists due_day integer check (due_day is null or (due_day between 1 and 28));
