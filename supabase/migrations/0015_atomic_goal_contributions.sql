-- A contribution and its wallet debit commit together. Receipts make retries idempotent.
alter table public.goals add column if not exists contribution_receipts jsonb not null default '{}'::jsonb;

create or replace function public.apply_goal_contribution(
  p_id uuid, p_user uuid, p_goal uuid, p_wallet uuid, p_amount numeric
) returns void language plpgsql as $$
declare
  g public.goals%rowtype;
  receipt jsonb := jsonb_build_object('wallet', p_wallet, 'amount', p_amount);
begin
  if p_id is null or p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Invalid contribution';
  end if;
  select * into g from public.goals where id=p_goal and user_id=p_user for update;
  if not found then raise exception 'Goal not found'; end if;
  if g.contribution_receipts ? p_id::text then
    if g.contribution_receipts->p_id::text <> receipt then raise exception 'Contribution ID already used'; end if;
    return;
  end if;
  if p_wallet is not null then
    perform 1 from public.wallets where id=p_wallet and user_id=p_user for update;
    if not found then raise exception 'Wallet not found'; end if;
    update public.wallets set balance=balance-p_amount where id=p_wallet and user_id=p_user;
  end if;
  update public.goals set current_amount=current_amount+p_amount,
    contribution_receipts=contribution_receipts || jsonb_build_object(p_id::text, receipt)
    where id=p_goal and user_id=p_user;
end;
$$;

create or replace function public.create_goal_record(p_row jsonb)
returns void language plpgsql as $$
declare g public.goals%rowtype;
begin
  g := jsonb_populate_record(null::public.goals, p_row);
  insert into public.goals(id,user_id,name,icon,color,target_amount,current_amount,target_date)
  values(g.id,g.user_id,g.name,g.icon,g.color,g.target_amount,g.current_amount,g.target_date)
  on conflict(id) do nothing;
end;
$$;
create or replace function public.delete_empty_goal(p_goal uuid, p_user uuid)
returns void language plpgsql as $$
declare g public.goals%rowtype;
begin
  select * into g from public.goals where id=p_goal and user_id=p_user for update;
  if not found then return; end if;
  if g.current_amount <> 0 then raise exception 'Funded goals cannot be deleted'; end if;
  delete from public.goals where id=p_goal and user_id=p_user;
end;
$$;
