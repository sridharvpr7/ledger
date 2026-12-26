-- Bill payments and loan repayments update the ledger and obligation together.
-- The client supplies a stable transaction ID for retries.
alter table public.transactions
  add column if not exists financial_record_id uuid,
  add column if not exists financial_record_kind text;

-- Linked payments must retain their ledger effects until a reversal exists.
create or replace function public.keep_financial_payment_intact() returns trigger
language plpgsql as $$
begin
  if old.financial_record_id is not null then
    raise exception 'Linked payment transactions cannot be edited or deleted';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger if exists keep_financial_payment_intact on public.transactions;
create trigger keep_financial_payment_intact before update or delete on public.transactions
  for each row execute function public.keep_financial_payment_intact();

create or replace function public.apply_financial_payment(
  p_kind text, p_record_id uuid, p_transaction jsonb
) returns void
language plpgsql
as $$
declare
  v_user uuid := (p_transaction->>'user_id')::uuid;
  v_tx_id uuid := (p_transaction->>'id')::uuid;
  v_amount numeric := (p_transaction->>'amount')::numeric;
  v_bill public.bills%rowtype;
  v_loan public.loans%rowtype;
begin
  if v_user is null or v_tx_id is null or v_amount is null or v_amount <= 0 then
    raise exception 'Invalid payment';
  end if;
  if p_kind = 'bill' then
    select * into v_bill from public.bills
      where id = p_record_id and user_id = v_user for update;
    if not found then raise exception 'Bill not found'; end if;
  elsif p_kind = 'loan' then
    select * into v_loan from public.loans
      where id = p_record_id and user_id = v_user for update;
    if not found then raise exception 'Loan not found'; end if;
  else
    raise exception 'Unknown payment type';
  end if;

  -- A committed request can be retried after its response is lost.
  if exists (select 1 from public.transactions where id = v_tx_id and user_id = v_user) then
    perform public.apply_ledger_transaction(p_transaction, false, null);
    return;
  end if;

  if p_kind = 'bill' then
    if v_bill.status = 'paid' or v_bill.amount <> v_amount
       or p_transaction->>'type' <> 'expense' then
      raise exception 'Bill changed or is already paid';
    end if;
  else
    if v_amount > v_loan.remaining_amount or
       p_transaction->>'type' <> (case when v_loan.direction = 'owed_by_me' then 'expense' else 'income' end) then
      raise exception 'Repayment exceeds the remaining balance or has changed direction';
    end if;
  end if;

  perform public.apply_ledger_transaction(p_transaction, false, null);
  update public.transactions set financial_record_id = p_record_id, financial_record_kind = p_kind
    where id = v_tx_id and user_id = v_user;
  if p_kind = 'bill' then
    update public.bills set status = 'paid', paid_at = (p_transaction->>'occurred_at')::timestamptz
      where id = p_record_id and user_id = v_user;
  else
    update public.loans set remaining_amount = remaining_amount - v_amount
      where id = p_record_id and user_id = v_user;
  end if;
end;
$$;

-- Creation retries must never overwrite a bill or loan changed on another device.
create or replace function public.create_financial_record(p_kind text, p_row jsonb)
returns void language plpgsql as $$
declare
  b public.bills%rowtype;
  l public.loans%rowtype;
begin
  if p_kind = 'bill' then
    b := jsonb_populate_record(null::public.bills, p_row);
    insert into public.bills (id, user_id, name, amount, due_date, status, reminder_days_before,
      category_id, wallet_id, paid_at)
    values (b.id, b.user_id, b.name, b.amount, b.due_date, b.status, b.reminder_days_before,
      b.category_id, b.wallet_id, b.paid_at) on conflict (id) do nothing;
  elsif p_kind = 'loan' then
    l := jsonb_populate_record(null::public.loans, p_row);
    insert into public.loans (id, user_id, name, counterparty, direction, total_amount,
      remaining_amount, due_date, wallet_id)
    values (l.id, l.user_id, l.name, l.counterparty, l.direction, l.total_amount,
      l.remaining_amount, l.due_date, l.wallet_id) on conflict (id) do nothing;
  else
    raise exception 'Unknown financial record';
  end if;
end;
$$;
