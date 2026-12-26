-- Apply a transaction and its wallet effects in one database transaction.
-- Stable transaction IDs make a repeated identical write a balance no-op.
create or replace function public.apply_ledger_transaction(
  p_transaction jsonb,
  p_delete boolean default false,
  p_expected jsonb default null
) returns void
language plpgsql
as $$
declare
  v_id uuid := (p_transaction->>'id')::uuid;
  v_user uuid := (p_transaction->>'user_id')::uuid;
  v_old public.transactions%rowtype;
  v_new public.transactions%rowtype;
  v_expected public.transactions%rowtype;
  v_old_values jsonb;
  v_new_values jsonb;
  v_expected_values jsonb;
  v_has_old boolean;
  v_change record;
  v_wallet uuid;
begin
  if v_id is null or v_user is null then
    raise exception 'Transaction ID and user are required';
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
    update public.wallets set balance = balance + v_change.delta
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
