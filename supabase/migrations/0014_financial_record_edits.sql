-- Edit obligations without overwriting payments made on another device.
create or replace function public.edit_financial_record(p_kind text, p_row jsonb, p_expected jsonb)
returns void language plpgsql as $$
declare
  b public.bills%rowtype;
  be public.bills%rowtype;
  bn public.bills%rowtype;
  l public.loans%rowtype;
  le public.loans%rowtype;
  ln public.loans%rowtype;
begin
  if p_kind = 'bill' then
    bn := jsonb_populate_record(null::public.bills, p_row);
    be := jsonb_populate_record(null::public.bills, p_expected);
    select * into b from public.bills where id = bn.id and user_id = bn.user_id for update;
    if not found then raise exception 'Bill not found'; end if;
    if b.status = 'paid' then raise exception 'Paid bills cannot be edited'; end if;
    if row(b.name,b.amount,b.due_date,b.category_id,b.wallet_id,b.reminder_days_before)
       is not distinct from row(bn.name,bn.amount,bn.due_date,bn.category_id,bn.wallet_id,bn.reminder_days_before) then return; end if;
    if row(b.name,b.amount,b.due_date,b.category_id,b.wallet_id,b.reminder_days_before)
       is distinct from row(be.name,be.amount,be.due_date,be.category_id,be.wallet_id,be.reminder_days_before) then
      raise exception 'Bill changed on another device';
    end if;
    update public.bills set name=bn.name, amount=bn.amount, due_date=bn.due_date,
      category_id=bn.category_id, wallet_id=bn.wallet_id, reminder_days_before=bn.reminder_days_before
      where id=bn.id and user_id=bn.user_id;
  elsif p_kind = 'loan' then
    ln := jsonb_populate_record(null::public.loans, p_row);
    le := jsonb_populate_record(null::public.loans, p_expected);
    select * into l from public.loans where id=ln.id and user_id=ln.user_id for update;
    if not found then raise exception 'Loan not found'; end if;

      if row(l.name,l.counterparty,l.direction,l.total_amount,l.remaining_amount,l.due_date,l.wallet_id)
       is not distinct from row(ln.name,ln.counterparty,ln.direction,ln.total_amount,ln.remaining_amount,ln.due_date,ln.wallet_id) then return; end if;

    if row(l.name,l.counterparty,l.direction,l.total_amount,l.remaining_amount,l.due_date,l.wallet_id)
       is distinct from row(le.name,le.counterparty,le.direction,le.total_amount,le.remaining_amount,le.due_date,le.wallet_id) then
      raise exception 'Loan changed on another device';
    end if;
    if ln.total_amount < l.total_amount - l.remaining_amount or
       ln.remaining_amount <> ln.total_amount - (l.total_amount - l.remaining_amount) or
       ln.direction <> l.direction then raise exception 'Invalid loan balance'; end if;
    update public.loans set name=ln.name, counterparty=ln.counterparty, total_amount=ln.total_amount,
      remaining_amount=ln.remaining_amount, due_date=ln.due_date, wallet_id=ln.wallet_id
      where id=ln.id and user_id=ln.user_id;
  else
    raise exception 'Unknown financial record';
  end if;
end;
$$;
create or replace function public.delete_financial_record(p_kind text, p_expected jsonb)
returns void language plpgsql as $$
declare
  b public.bills%rowtype;
  be public.bills%rowtype;
  l public.loans%rowtype;
  le public.loans%rowtype;
begin
  if p_kind = 'bill' then
    be := jsonb_populate_record(null::public.bills, p_expected);
    select * into b from public.bills where id=be.id and user_id=be.user_id for update;
    if not found then return; end if;
    if b.status='paid' or row(b.name,b.amount,b.due_date,b.category_id,b.wallet_id,b.reminder_days_before)
      is distinct from row(be.name,be.amount,be.due_date,be.category_id,be.wallet_id,be.reminder_days_before) then
      raise exception 'Bill changed or has a payment';
    end if;
    delete from public.bills where id=be.id and user_id=be.user_id;
  elsif p_kind = 'loan' then
    le := jsonb_populate_record(null::public.loans, p_expected);
    select * into l from public.loans where id=le.id and user_id=le.user_id for update;
    if not found then return; end if;
    if l.remaining_amount <> l.total_amount or
      row(l.name,l.counterparty,l.direction,l.total_amount,l.remaining_amount,l.due_date,l.wallet_id)
      is distinct from row(le.name,le.counterparty,le.direction,le.total_amount,le.remaining_amount,le.due_date,le.wallet_id) then
      raise exception 'Loan changed or has repayments';
    end if;
    delete from public.loans where id=le.id and user_id=le.user_id;
  else
    raise exception 'Unknown financial record';
  end if;
end;
$$;
