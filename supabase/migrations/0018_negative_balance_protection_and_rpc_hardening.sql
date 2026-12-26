-- Additive migration 0018: Server-side negative-balance protection & RPC security hardening.
-- Preserves existing 0009-0017 migrations; do NOT apply without explicit approval.

-- 1. Harden apply_ledger_transaction (0012):
--    - Lock search_path to pg_catalog, public
--    - Enforce JWT user ownership when request.jwt.claim.sub is present (RLS also enforces)
--    - Lock affected wallets FOR UPDATE and reject unapproved negative balances on non-credit-card wallets
create or replace function public.apply_ledger_transaction(
  p_transaction jsonb,
  p_delete boolean default false,
  p_expected jsonb default null
) returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_id uuid := (p_transaction->>'id')::uuid;
  v_user uuid := (p_transaction->>'user_id')::uuid;
  v_claim text := nullif(current_setting('request.jwt.claim.sub', true), '');
  v_allow_negative boolean := coalesce((p_transaction->>'allow_negative')::boolean, false);
  v_old public.transactions%rowtype;
  v_new public.transactions%rowtype;
  v_expected public.transactions%rowtype;
  v_old_values jsonb;
  v_new_values jsonb;
  v_expected_values jsonb;
  v_has_old boolean;
  v_change record;
  v_wallet uuid;
  v_wallet_row public.wallets%rowtype;
  v_next_balance numeric;
begin
  if v_id is null or v_user is null then
    raise exception 'Transaction ID and user are required';
  end if;

  if v_claim is not null and v_claim::uuid is distinct from v_user then
    raise exception 'Unauthorized';
  end if;

  -- Serialize operations on the same transaction, including first insertion.
  perform pg_advisory_xact_lock(hashtextextended(v_id::text, 0));
  select * into v_old from public.transactions
    where id = v_id and user_id = v_user for update;
  v_has_old := found;
  if v_has_old and v_old.is_reversed then
    raise exception 'Transaction has been reversed';
  end if;
  if p_delete and not v_has_old then return; end if;

  if not p_delete then
    v_new := jsonb_populate_record(null::public.transactions, p_transaction);
    if v_new.type is null or v_new.type not in ('income', 'expense', 'transfer')
       or v_new.amount is null or v_new.amount <= 0
       or (p_transaction->>'amount')::numeric <> v_new.amount
       or v_new.wallet_id is null then
      raise exception 'Invalid transaction';
    end if;
    if v_new.type = 'transfer' and
       (v_new.to_wallet_id is null or v_new.to_wallet_id = v_new.wallet_id) then
      raise exception 'Transfer requires two different wallets';
    end if;
    if v_new.type <> 'transfer' then v_new.to_wallet_id := null; end if;
  end if;

  -- Compare editable fields before applying an offline change. An identical
  -- result is a successful retry after a response was lost.
  if v_has_old then
    v_old_values := jsonb_build_array(v_old.type, v_old.amount, v_old.description,
      v_old.category_id, v_old.wallet_id, v_old.to_wallet_id, v_old.occurred_at,
      v_old.memo, v_old.is_recurring, v_old.recurring_interval, v_old.receipt_url);
  end if;
  if not p_delete then
    v_new_values := jsonb_build_array(v_new.type, v_new.amount, v_new.description,
      v_new.category_id, v_new.wallet_id, v_new.to_wallet_id, v_new.occurred_at,
      v_new.memo, coalesce(v_new.is_recurring, false), v_new.recurring_interval, v_new.receipt_url);
    if v_has_old and v_old_values = v_new_values then return; end if;
  end if;
  if p_expected is not null then
    v_expected := jsonb_populate_record(null::public.transactions, p_expected);
    v_expected_values := jsonb_build_array(v_expected.type, v_expected.amount, v_expected.description,
      v_expected.category_id, v_expected.wallet_id, v_expected.to_wallet_id, v_expected.occurred_at,
      v_expected.memo, coalesce(v_expected.is_recurring, false), v_expected.recurring_interval, v_expected.receipt_url);
    if not v_has_old or v_old_values is distinct from v_expected_values then
      raise exception 'Transaction changed on another device; synchronization needs reconciliation';
    end if;
  elsif v_has_old then
    raise exception 'Transaction ID already exists with different details';
  end if;

  -- Lock all affected wallets in a consistent order.
  for v_wallet in
    select distinct wallet_id from unnest(array[
      case when v_has_old then v_old.wallet_id end,
      case when v_has_old then v_old.to_wallet_id end,
      case when not p_delete then v_new.wallet_id end,
      case when not p_delete then v_new.to_wallet_id end
    ]) as ids(wallet_id) where wallet_id is not null order by wallet_id
  loop
    perform 1 from public.wallets where id = v_wallet and user_id = v_user for update;
    if not found then raise exception 'Wallet not found'; end if;
  end loop;

  for v_change in
    select wallet_id, sum(delta) as delta from (
      select v_old.wallet_id as wallet_id,
        case when v_old.type = 'income' then -v_old.amount else v_old.amount end as delta
        where v_has_old
      union all
      select v_old.to_wallet_id, -v_old.amount
        where v_has_old and v_old.type = 'transfer' and v_old.to_wallet_id is not null
      union all
      select v_new.wallet_id,
        case when v_new.type = 'income' then v_new.amount else -v_new.amount end
        where not p_delete
      union all
      select v_new.to_wallet_id, v_new.amount
        where not p_delete and v_new.type = 'transfer'
    ) changes group by wallet_id having sum(delta) <> 0
  loop
    select * into v_wallet_row from public.wallets
      where id = v_change.wallet_id and user_id = v_user for update;
    if not found then raise exception 'Wallet not found'; end if;

    v_next_balance := v_wallet_row.balance + v_change.delta;
    if v_wallet_row.type <> 'credit_card'
       and v_change.delta < 0
       and v_next_balance < 0
       and not v_allow_negative then
      raise exception 'Negative balance confirmation required for wallet %', v_wallet_row.id;
    end if;

    update public.wallets set balance = v_next_balance
      where id = v_change.wallet_id and user_id = v_user;
  end loop;

  if p_delete then
    delete from public.transactions where id = v_id and user_id = v_user;
  elsif v_has_old then
    update public.transactions set
      type = v_new.type, amount = v_new.amount, description = v_new.description,
      category_id = v_new.category_id, wallet_id = v_new.wallet_id,
      to_wallet_id = v_new.to_wallet_id, occurred_at = v_new.occurred_at,
      memo = v_new.memo, is_recurring = coalesce(v_new.is_recurring, false),
      recurring_interval = v_new.recurring_interval, receipt_url = v_new.receipt_url
      where id = v_id and user_id = v_user;
  else
    insert into public.transactions (
      id, user_id, type, amount, description, category_id, wallet_id, to_wallet_id,
      occurred_at, memo, is_recurring, recurring_interval, receipt_url
    ) values (
      v_id, v_user, v_new.type, v_new.amount, v_new.description, v_new.category_id,
      v_new.wallet_id, v_new.to_wallet_id, v_new.occurred_at, v_new.memo,
      coalesce(v_new.is_recurring, false), v_new.recurring_interval, v_new.receipt_url
    );
  end if;
end;
$$;

-- 2. Harden apply_goal_contribution (0015) with server-side negative-balance protection
create or replace function public.apply_goal_contribution(
  p_id uuid,
  p_user uuid,
  p_goal uuid,
  p_wallet uuid,
  p_amount numeric,
  p_allow_negative boolean default false
) returns void
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_claim text := nullif(current_setting('request.jwt.claim.sub', true), '');
  g public.goals%rowtype;
  w public.wallets%rowtype;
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
  update public.goals set current_amount = current_amount + p_amount,
    contribution_receipts = contribution_receipts || jsonb_build_object(p_id::text, receipt)
    where id = p_goal and user_id = p_user;
end;
$$;

-- 3. Harden Telegram RPCs (0009 & 0010) against unapproved / concurrent overdrafts
create or replace function public.confirm_telegram_receipt(
  p_receipt_id uuid,
  p_user_id uuid,
  p_telegram_user_id bigint default null,
  p_wallet_id uuid default null,
  p_category_id uuid default null,
  p_merchant text default null,
  p_amount numeric default null,
  p_date date default null,
  p_memo text default null,
  p_allow_negative boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_receipt public.telegram_pending_receipts%rowtype;
  v_wallet public.wallets%rowtype;
  v_category_id uuid;
  v_amount numeric;
  v_merchant text;
  v_date date;
  v_transaction_id uuid;
  v_suggested_category text;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required';
  end if;

  select *
  into v_receipt
  from public.telegram_pending_receipts
  where id = p_receipt_id
    and user_id = p_user_id
    and (
      (
        p_telegram_user_id is not null
        and telegram_user_id = p_telegram_user_id
        and source = 'telegram'
      )
      or
      (
        p_telegram_user_id is null
        and telegram_user_id is null
        and source in ('web', 'android')
      )
    )
  for update;

  if not found then
    raise exception 'Receipt not found';
  end if;

  if v_receipt.status = 'confirmed'
     and v_receipt.transaction_id is not null then
    return jsonb_build_object(
      'success', true,
      'already_confirmed', true,
      'transaction_id', v_receipt.transaction_id
    );
  end if;

  if v_receipt.status not in ('pending', 'editing') then
    raise exception 'Receipt is not confirmable';
  end if;

  if v_receipt.expires_at is not null
     and v_receipt.expires_at <= now() then
    raise exception 'Receipt expired';
  end if;

  v_amount := coalesce(
    p_amount,
    nullif(v_receipt.extracted_data->>'amount', '')::numeric
  );

  if v_amount is null
     or v_amount <= 0
     or v_amount > 999999999999.99
     or v_amount <> round(v_amount, 2) then
    raise exception 'Invalid receipt amount';
  end if;

  v_merchant := coalesce(
    nullif(trim(p_merchant), ''),
    nullif(trim(v_receipt.extracted_data->>'merchant'), ''),
    'Receipt Expense'
  );

  v_date := coalesce(
    p_date,
    nullif(v_receipt.extracted_data->>'date', '')::date,
    current_date
  );

  if p_wallet_id is not null then
    select *
    into v_wallet
    from public.wallets
    where id = p_wallet_id
      and user_id = p_user_id
    for update;
  else
    select *
    into v_wallet
    from public.wallets
    where user_id = p_user_id
    order by sort_order, created_at
    limit 1
    for update;
  end if;

  if not found then
    raise exception 'Wallet not found';
  end if;

  if v_wallet.type <> 'credit_card'
     and (v_wallet.balance - v_amount) < 0
     and not coalesce(p_allow_negative, false) then
    raise exception 'Negative balance confirmation required';
  end if;

  v_suggested_category :=
    nullif(trim(v_receipt.extracted_data->>'suggestedCategory'), '');

  if p_category_id is not null then
    select id into v_category_id
    from public.categories
    where id = p_category_id
      and user_id = p_user_id
      and type = 'expense';

    if not found then
      raise exception 'Invalid expense category';
    end if;
  elsif v_suggested_category is not null then
    select id into v_category_id
    from public.categories
    where user_id = p_user_id
      and type = 'expense'
      and lower(name) like '%' || lower(v_suggested_category) || '%'
    order by sort_order
    limit 1;
  end if;

  insert into public.transactions (
    user_id,
    type,
    amount,
    description,
    category_id,
    wallet_id,
    occurred_at,
    memo
  )
  values (
    p_user_id,
    'expense',
    v_amount,
    v_merchant,
    v_category_id,
    v_wallet.id,
    v_date::timestamp + interval '12 hours',
    coalesce(
      nullif(trim(p_memo), ''),
      nullif(
        concat_ws(
          ' · ',
          nullif(v_receipt.extracted_data->>'paymentMethod', ''),
          nullif(v_receipt.extracted_data->>'notes', '')
        ),
        ''
      )
    )
  )
  returning id into v_transaction_id;

  update public.wallets
  set balance = balance - v_amount,
      updated_at = now()
  where id = v_wallet.id
    and user_id = p_user_id;

  update public.telegram_pending_receipts
  set status = 'confirmed',
      transaction_id = v_transaction_id,
      editing_field = null,
      updated_at = now()
  where id = v_receipt.id;

  return jsonb_build_object(
    'success', true,
    'already_confirmed', false,
    'transaction_id', v_transaction_id,
    'amount', v_amount,
    'wallet_id', v_wallet.id
  );
end;
$$;

revoke all on function public.confirm_telegram_receipt(uuid, uuid, bigint, uuid, uuid, text, numeric, date, text, boolean)
  from public, anon, authenticated;
grant execute on function public.confirm_telegram_receipt(uuid, uuid, bigint, uuid, uuid, text, numeric, date, text, boolean)
  to service_role;

create or replace function public.confirm_telegram_transaction(
  p_action_id uuid,
  p_user_id uuid,
  p_telegram_user_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_action public.telegram_pending_actions%rowtype;
  v_wallet public.wallets%rowtype;
  v_amount numeric;
  v_type text;
  v_description text;
  v_category_id uuid;
  v_wallet_id uuid;
  v_allow_negative boolean;
  v_transaction_id uuid;
  v_new_balance numeric;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Unauthorized';
  end if;

  if p_action_id is null
     or p_user_id is null
     or p_telegram_user_id is null then
    raise exception 'Invalid confirmation details';
  end if;

  select *
    into v_action
    from public.telegram_pending_actions
   where id = p_action_id
     and user_id = p_user_id
     and telegram_user_id = p_telegram_user_id
     and action_type = 'add'
   for update;

  if not found then
    raise exception 'Action already processed or not authorized';
  end if;

  if v_action.expires_at <= now() then
    raise exception 'Confirmation expired';
  end if;

  if jsonb_typeof(v_action.payload) is distinct from 'object' then
    raise exception 'Invalid action payload';
  end if;

  v_type := v_action.payload ->> 'type';
  if v_type is null or v_type not in ('income', 'expense') then
    raise exception 'Invalid transaction type';
  end if;

  if jsonb_typeof(v_action.payload -> 'amount') is distinct from 'number' then
    raise exception 'Invalid transaction amount';
  end if;

  v_amount := (v_action.payload ->> 'amount')::numeric;
  if v_amount <= 0 or v_amount > 999999999999.99 or v_amount <> round(v_amount, 2) then
    raise exception 'Invalid transaction amount';
  end if;

  v_description := trim(coalesce(v_action.payload ->> 'description', ''));
  if v_description = '' then
    raise exception 'Transaction description is required';
  end if;

  if char_length(v_description) > 500 then
    raise exception 'Transaction description is too long';
  end if;

  v_category_id := nullif(v_action.payload ->> 'categoryId', '')::uuid;
  if v_category_id is not null then
    if not exists (
      select 1
        from public.categories
       where id = v_category_id
         and user_id = p_user_id
         and type = v_type
    ) then
      raise exception 'Invalid transaction category';
    end if;
  end if;

  if coalesce(v_action.payload ->> 'walletId', '')
     !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Invalid selected wallet';
  end if;

  v_wallet_id := (v_action.payload ->> 'walletId')::uuid;
  v_allow_negative := coalesce((v_action.payload ->> 'allowNegative')::boolean, false);

  select *
    into v_wallet
    from public.wallets
   where id = v_wallet_id
     and user_id = p_user_id
   for update;

  if not found then
    raise exception 'Selected wallet not found or not owned by user';
  end if;

  v_new_balance :=
    v_wallet.balance +
    case when v_type = 'income' then v_amount else -v_amount end;

  if v_new_balance > 999999999999.99 or v_new_balance < -999999999999.99 then
    raise exception 'Wallet balance limit exceeded';
  end if;

  if v_wallet.type <> 'credit_card'
     and v_type = 'expense'
     and v_new_balance < 0
     and v_new_balance < v_wallet.balance
     and not v_allow_negative then
    raise exception 'Negative balance confirmation required';
  end if;

  insert into public.transactions (
    user_id,
    type,
    amount,
    description,
    category_id,
    wallet_id,
    occurred_at
  )
  values (
    p_user_id,
    v_type,
    v_amount,
    v_description,
    v_category_id,
    v_wallet.id,
    now()
  )
  returning id into v_transaction_id;

  update public.wallets
     set balance = v_new_balance
   where id = v_wallet.id
     and user_id = p_user_id;

  if not found then
    raise exception 'Wallet balance update failed';
  end if;

  delete from public.telegram_pending_actions
   where id = v_action.id
     and user_id = p_user_id
     and telegram_user_id = p_telegram_user_id;

  if not found then
    raise exception 'Pending action could not be consumed';
  end if;

  return jsonb_build_object(
    'success', true,
    'transaction_id', v_transaction_id,
    'type', v_type,
    'amount', v_amount,
    'wallet_id', v_wallet.id,
    'new_balance', v_new_balance
  );
end;
$$;

create or replace function public.save_telegram_transaction_instant(
  p_action_id uuid,
  p_user_id uuid,
  p_telegram_user_id bigint
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_action public.telegram_pending_actions%rowtype;
  v_wallet public.wallets%rowtype;
  v_conf_enabled boolean;
  v_amount numeric;
  v_type text;
  v_description text;
  v_category_id uuid;
  v_wallet_id uuid;
  v_transaction_id uuid;
  v_new_balance numeric;
  v_undo_token text;
  v_undo_expires_at timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Unauthorized';
  end if;

  if p_action_id is null or p_user_id is null or p_telegram_user_id is null then
    raise exception 'Invalid transaction parameters';
  end if;

  select *
    into v_action
    from public.telegram_pending_actions
   where id = p_action_id
     and user_id = p_user_id
     and telegram_user_id = p_telegram_user_id
     and action_type = 'add'
   for update;

  if not found then
    raise exception 'Action already processed or not authorized';
  end if;

  if v_action.expires_at <= now() then
    raise exception 'Pending action expired';
  end if;

  if jsonb_typeof(v_action.payload) is distinct from 'object' then
    raise exception 'Invalid action payload';
  end if;

  select coalesce(transaction_confirmation_enabled, true)
    into v_conf_enabled
    from public.telegram_notification_preferences
   where user_id = p_user_id;

  if coalesce(v_conf_enabled, true) = true then
    raise exception 'Confirmation is currently enabled';
  end if;

  v_type := v_action.payload ->> 'type';
  if v_type is null or v_type not in ('income', 'expense') then
    raise exception 'Invalid transaction type';
  end if;

  if jsonb_typeof(v_action.payload -> 'amount') is distinct from 'number' then
    raise exception 'Invalid transaction amount';
  end if;

  v_amount := (v_action.payload ->> 'amount')::numeric;
  if v_amount <= 0 or v_amount > 999999999999.99 or v_amount <> round(v_amount, 2) then
    raise exception 'Invalid transaction amount';
  end if;

  v_description := trim(coalesce(v_action.payload ->> 'description', ''));
  if v_description = '' then
    raise exception 'Transaction description is required';
  end if;

  if char_length(v_description) > 500 then
    raise exception 'Transaction description is too long';
  end if;

  v_category_id := nullif(v_action.payload ->> 'categoryId', '')::uuid;
  if v_category_id is not null then
    if not exists (
      select 1
        from public.categories
       where id = v_category_id
         and user_id = p_user_id
         and type = v_type
    ) then
      raise exception 'Invalid transaction category';
    end if;
  end if;

  if coalesce(v_action.payload ->> 'walletId', '')
     !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Invalid selected wallet';
  end if;

  v_wallet_id := (v_action.payload ->> 'walletId')::uuid;

  select *
    into v_wallet
    from public.wallets
   where id = v_wallet_id
     and user_id = p_user_id
   for update;

  if not found then
    raise exception 'Selected wallet not found or not owned by user';
  end if;

  v_new_balance :=
    v_wallet.balance +
    case when v_type = 'income' then v_amount else -v_amount end;

  if v_new_balance > 999999999999.99 or v_new_balance < -999999999999.99 then
    raise exception 'Wallet balance limit exceeded';
  end if;

  -- Instant save has no confirmation prompt and must never silently create or worsen an overdraft.
  if v_wallet.type <> 'credit_card'
     and v_type = 'expense'
     and v_new_balance < 0
     and v_new_balance < v_wallet.balance then
    raise exception 'Negative balance confirmation required';
  end if;

  insert into public.transactions (
    user_id,
    type,
    amount,
    description,
    category_id,
    wallet_id,
    occurred_at
  )
  values (
    p_user_id,
    v_type,
    v_amount,
    v_description,
    v_category_id,
    v_wallet.id,
    now()
  )
  returning id into v_transaction_id;

  update public.wallets
     set balance = v_new_balance
   where id = v_wallet.id
     and user_id = p_user_id;

  if not found then
    raise exception 'Wallet balance update failed';
  end if;

  delete from public.telegram_pending_actions
   where id = v_action.id
     and user_id = p_user_id
     and telegram_user_id = p_telegram_user_id;

  if not found then
    raise exception 'Pending action could not be consumed';
  end if;

  v_undo_token := replace(gen_random_uuid()::text, '-', '') || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  v_undo_expires_at := now() + interval '30 seconds';

  insert into public.telegram_undo_tokens (
    undo_token,
    user_id,
    telegram_user_id,
    transaction_id,
    wallet_id,
    type,
    amount,
    expires_at
  )
  values (
    v_undo_token,
    p_user_id,
    p_telegram_user_id,
    v_transaction_id,
    v_wallet.id,
    v_type,
    v_amount,
    v_undo_expires_at
  );

  return jsonb_build_object(
    'success', true,
    'transaction_id', v_transaction_id,
    'type', v_type,
    'amount', v_amount,
    'wallet_id', v_wallet.id,
    'new_balance', v_new_balance,
    'undo_token', v_undo_token,
    'undo_expires_at', v_undo_expires_at
  );
end;
$$;

-- 4. Lock search_path & execution grants on 0012-0016 SECURITY INVOKER RPCs
alter function public.apply_ledger_transaction(jsonb, boolean, jsonb) set search_path = pg_catalog, public;
alter function public.apply_financial_payment(text, uuid, jsonb) set search_path = pg_catalog, public;
alter function public.create_financial_record(text, jsonb) set search_path = pg_catalog, public;
alter function public.edit_financial_record(text, jsonb, jsonb) set search_path = pg_catalog, public;
alter function public.delete_financial_record(text, jsonb) set search_path = pg_catalog, public;
alter function public.apply_goal_contribution(uuid, uuid, uuid, uuid, numeric, boolean) set search_path = pg_catalog, public;
alter function public.create_goal_record(jsonb) set search_path = pg_catalog, public;
alter function public.delete_empty_goal(uuid, uuid) set search_path = pg_catalog, public;
alter function public.apply_saving_challenge(uuid, jsonb) set search_path = pg_catalog, public;

revoke all on function public.apply_ledger_transaction(jsonb, boolean, jsonb) from public, anon;
grant execute on function public.apply_ledger_transaction(jsonb, boolean, jsonb) to authenticated, service_role;

revoke all on function public.apply_financial_payment(text, uuid, jsonb) from public, anon;
grant execute on function public.apply_financial_payment(text, uuid, jsonb) to authenticated, service_role;

revoke all on function public.create_financial_record(text, jsonb) from public, anon;
grant execute on function public.create_financial_record(text, jsonb) to authenticated, service_role;

revoke all on function public.edit_financial_record(text, jsonb, jsonb) from public, anon;
grant execute on function public.edit_financial_record(text, jsonb, jsonb) to authenticated, service_role;

revoke all on function public.delete_financial_record(text, jsonb) from public, anon;
grant execute on function public.delete_financial_record(text, jsonb) to authenticated, service_role;

revoke all on function public.apply_goal_contribution(uuid, uuid, uuid, uuid, numeric, boolean) from public, anon;
grant execute on function public.apply_goal_contribution(uuid, uuid, uuid, uuid, numeric, boolean) to authenticated, service_role;

revoke all on function public.create_goal_record(jsonb) from public, anon;
grant execute on function public.create_goal_record(jsonb) to authenticated, service_role;

revoke all on function public.delete_empty_goal(uuid, uuid) from public, anon;
grant execute on function public.delete_empty_goal(uuid, uuid) to authenticated, service_role;

revoke all on function public.apply_saving_challenge(uuid, jsonb) from public, anon;
grant execute on function public.apply_saving_challenge(uuid, jsonb) to authenticated, service_role;
