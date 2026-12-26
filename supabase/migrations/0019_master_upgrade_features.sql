-- Additive migration 0019: Profile & Goal image storage, Goal/Loan/Debt transaction histories,
-- Overall Monthly Budget, Loan interest/duration fields, and Notification deduplication.
-- Do NOT apply without explicit approval.

-- 1. Supabase Storage bucket & user-scoped RLS for profile avatars and goal images
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'expensa-media',
  'expensa-media',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Users can upload own media" on storage.objects;
create policy "Users can upload own media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'expensa-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can update own media" on storage.objects;
create policy "Users can update own media"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'expensa-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can delete own media" on storage.objects;
create policy "Users can delete own media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'expensa-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- 2. Goals: image_url, description & dedicated goal_transactions table
alter table public.goals
  add column if not exists image_url text,
  add column if not exists description text;

create table if not exists public.goal_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id uuid not null references public.goals(id) on delete cascade,
  wallet_id uuid references public.wallets(id) on delete set null,
  type text not null default 'contribution' check (type in ('contribution', 'adjustment')),
  amount numeric(14, 2) not null check (amount > 0),
  note text,
  previous_balance numeric(14, 2) not null default 0,
  new_balance numeric(14, 2) not null default 0,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_goal_transactions_user_goal
  on public.goal_transactions(user_id, goal_id, occurred_at desc);

alter table public.goal_transactions enable row level security;
drop policy if exists "Users manage own goal_transactions" on public.goal_transactions;
create policy "Users manage own goal_transactions"
  on public.goal_transactions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Update goal RPCs to persist image_url, description, and goal_transactions atomically
create or replace function public.create_goal_record(p_row jsonb)
returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_claim text := nullif(current_setting('request.jwt.claim.sub', true), '');
  g public.goals%rowtype;
begin
  g := jsonb_populate_record(null::public.goals, p_row);
  if v_claim is not null and v_claim::uuid is distinct from g.user_id then
    raise exception 'Unauthorized';
  end if;
  insert into public.goals(id, user_id, name, icon, color, target_amount, current_amount, target_date, image_url, description)
  values (g.id, g.user_id, g.name, g.icon, g.color, g.target_amount, g.current_amount, g.target_date, g.image_url, g.description)
  on conflict (id) do nothing;
end;
$$;

create or replace function public.apply_goal_contribution(
  p_id uuid,
  p_user uuid,
  p_goal uuid,
  p_wallet uuid,
  p_amount numeric,
  p_allow_negative boolean default false,
  p_note text default null
) returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_claim text := nullif(current_setting('request.jwt.claim.sub', true), '');
  g public.goals%rowtype;
  w public.wallets%rowtype;
  v_prev numeric;
  v_next numeric;
  receipt jsonb := jsonb_build_object('wallet', p_wallet, 'amount', p_amount);
begin
  if p_user is null or (v_claim is not null and v_claim::uuid is distinct from p_user) then
    raise exception 'Unauthorized';
  end if;
  if p_id is null or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Invalid contribution';
  end if;
  select * into g from public.goals where id = p_goal and user_id = p_user for update;
  if not found then raise exception 'Goal not found'; end if;
  if g.contribution_receipts ? p_id::text then
    if g.contribution_receipts->p_id::text <> receipt then raise exception 'Contribution ID already used'; end if;
    return;
  end if;
  if p_wallet is not null then
    select * into w from public.wallets where id = p_wallet and user_id = p_user for update;
    if not found then raise exception 'Wallet not found'; end if;
    if w.type <> 'credit_card' and (w.balance - p_amount) < 0 and not coalesce(p_allow_negative, false) then
      raise exception 'Negative balance confirmation required for wallet %', w.id;
    end if;
    update public.wallets set balance = balance - p_amount where id = p_wallet and user_id = p_user;
  end if;
  v_prev := coalesce(g.current_amount, 0);
  v_next := v_prev + p_amount;
  update public.goals
    set current_amount = v_next,
        contribution_receipts = contribution_receipts || jsonb_build_object(p_id::text, receipt)
    where id = p_goal and user_id = p_user;
  insert into public.goal_transactions(id, user_id, goal_id, wallet_id, type, amount, note, previous_balance, new_balance, occurred_at)
  values (p_id, p_user, p_goal, p_wallet, 'contribution', p_amount, nullif(trim(coalesce(p_note, '')), ''), v_prev, v_next, now())
  on conflict (id) do nothing;
end;
$$;

revoke all on function public.apply_goal_contribution(uuid, uuid, uuid, uuid, numeric, boolean, text) from public, anon;
grant execute on function public.apply_goal_contribution(uuid, uuid, uuid, uuid, numeric, boolean, text) to authenticated, service_role;

-- 3. Budgets: support Total Category Budget (Overall Budget) & period dates
alter table public.budgets
  alter column category_id drop not null;

alter table public.budgets
  add column if not exists is_overall boolean not null default false,
  add column if not exists start_date date,
  add column if not exists end_date date;

create unique index if not exists idx_budgets_overall_unique
  on public.budgets(user_id, month_key)
  where is_overall = true;

-- 4. Loans & Debts: interest rate, duration, calculation method, and loan_transactions history
alter table public.loans
  add column if not exists interest_rate numeric(6, 3) not null default 0 check (interest_rate >= 0 and interest_rate <= 100),
  add column if not exists interest_rate_period text not null default 'annual' check (interest_rate_period in ('annual', 'monthly')),
  add column if not exists calculation_method text not null default 'reducing_balance' check (calculation_method in ('reducing_balance', 'flat', 'zero_interest')),
  add column if not exists duration_months integer check (duration_months is null or duration_months > 0),
  add column if not exists start_date date,
  add column if not exists description text,
  add column if not exists next_payment_date date;

create table if not exists public.loan_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  loan_id uuid not null references public.loans(id) on delete cascade,
  wallet_id uuid references public.wallets(id) on delete set null,
  tx_type text not null default 'repayment' check (tx_type in ('repayment', 'interest', 'adjustment', 'disbursement')),
  amount numeric(14, 2) not null check (amount > 0),
  principal_amount numeric(14, 2) not null default 0 check (principal_amount >= 0),
  interest_amount numeric(14, 2) not null default 0 check (interest_amount >= 0),
  remaining_balance numeric(14, 2) not null default 0 check (remaining_balance >= 0),
  description text,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_loan_transactions_user_loan
  on public.loan_transactions(user_id, loan_id, occurred_at desc);

alter table public.loan_transactions enable row level security;
drop policy if exists "Users manage own loan_transactions" on public.loan_transactions;
create policy "Users manage own loan_transactions"
  on public.loan_transactions for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 5. Notifications: expanded kinds & deduplication key
alter table public.notifications
  drop constraint if exists notifications_kind_check;

alter table public.notifications
  add constraint notifications_kind_check
  check (kind in ('bill', 'budget', 'goal', 'loan', 'debt', 'transaction', 'system'));

alter table public.notifications
  add column if not exists dedupe_key text,
  add column if not exists entity_id text;

create unique index if not exists idx_notifications_user_dedupe
  on public.notifications(user_id, dedupe_key)
  where dedupe_key is not null;
