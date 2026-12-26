-- Challenges share the existing goals ownership and persistence model.
-- Amounts in challenge_data are integer minor units.
alter table public.goals add column if not exists challenge_data jsonb;
alter table public.goals add column if not exists challenge_wallet_id uuid references public.wallets(id)
  on delete no action deferrable initially deferred;

create or replace function public.apply_saving_challenge(p_user uuid, p_action jsonb)
returns jsonb language plpgsql as $$
declare
  k text := p_action->>'kind';
  cid uuid := coalesce(p_action->>'id', p_action->'challenge'->>'id')::uuid;
  c jsonb;
  n jsonb;
  b jsonb;
  item jsonb;
  contribution jsonb;
  src uuid;
  dest uuid;
  op uuid;
  amount_c bigint;
  target_c bigint;
  total_c bigint;
  saved_c bigint;
  box_list jsonb;
  contribution_list jsonb;
  marks jsonb;
  notices jsonb;
  m integer;
  tx jsonb;
  source_balance numeric;
  source_currency text;
  dest_currency text;
  notice_key text;
begin
  if p_user is null or cid is null then raise exception 'Missing challenge identity'; end if;
  perform pg_advisory_xact_lock(hashtextextended(cid::text, 1));
  if k = 'create' then
    select challenge_data into c from public.goals where id=cid and user_id=p_user for update;
    if found then return '{}'::jsonb; end if;
    c := p_action->'challenge';
    if c->>'status' <> 'active' or jsonb_array_length(c->'contributions') <> 0
       or jsonb_array_length(c->'milestones') <> 0 then raise exception 'Invalid new challenge'; end if;
  else
    select challenge_data into c from public.goals where id=cid and user_id=p_user for update;
    if not found or c is null then raise exception 'Challenge not found'; end if;
  end if;

  if k = 'create' or k = 'edit' then
    if k = 'edit' then
      n := c || (p_action - 'kind' - 'id' - 'version');
      if n = c then return '{}'::jsonb; end if;
      if (c->>'version')::integer <> (p_action->>'version')::integer then
        raise exception 'Challenge changed. Reopen the editor.';
      end if;
      -- Existing completed boxes and their amounts must remain unchanged.
      for b in select value from jsonb_array_elements(c->'boxes') loop
        if b ? 'contributionId' and not exists (
          select 1 from jsonb_array_elements(n->'boxes') x
          where x->>'id'=b->>'id' and x->>'cents'=b->>'cents'
            and x->>'contributionId'=b->>'contributionId'
        ) then raise exception 'Completed boxes cannot be changed'; end if;
      end loop;
      for b in select value from jsonb_array_elements(n->'boxes') loop
        if b ? 'contributionId' and not exists (
          select 1 from jsonb_array_elements(c->'boxes') x
          where x->>'id'=b->>'id' and x->>'contributionId'=b->>'contributionId'
        ) then raise exception 'Invalid completed box'; end if;
      end loop;
      c := n;
    end if;
    target_c := (c->>'targetCents')::bigint;
    if coalesce(trim(c->>'name'),'')='' or target_c is null or target_c <= 0
       or target_c > 99999999999999 or coalesce(c->>'startDate','')=''
       or (nullif(c->>'targetDate','') is not null and (c->>'targetDate')::date < (c->>'startDate')::date)
       or jsonb_array_length(c->'boxes') not between 1 and 200 then raise exception 'Invalid challenge'; end if;
    select sum((x->>'cents')::bigint), count(distinct x->>'id') into total_c, m
      from jsonb_array_elements(c->'boxes') x;
    if total_c <> target_c or m <> jsonb_array_length(c->'boxes') or exists (
      select 1 from jsonb_array_elements(c->'boxes') x
      where coalesce((x->>'cents')::bigint,0) <= 0 or nullif(x->>'id','') is null
    ) then raise exception 'Box amounts must add up to the target'; end if;
    if k = 'create' then
      if exists (select 1 from jsonb_array_elements(c->'boxes') x where x ? 'contributionId')
         or c->>'currency' not in ('INR','USD','EUR','GBP') then raise exception 'Invalid challenge'; end if;
      insert into public.wallets(id,user_id,name,type,currency,balance,color,icon,sort_order)
      values ((c->>'walletId')::uuid,p_user,'Savings · ' || (c->>'name'),'savings',
        c->>'currency',0,'#A791FF','wallet',0);
      insert into public.goals(id,user_id,name,icon,color,target_amount,current_amount,target_date,challenge_data,challenge_wallet_id)
      values(cid,p_user,c->>'name','target','#A791FF',target_c / 100.0,0,
        nullif(c->>'targetDate','')::date,c,(c->>'walletId')::uuid);
      return '{}'::jsonb;
    end if;
  elsif k = 'status' then
    if p_action->>'status' not in ('active','paused','archived') then raise exception 'Invalid status'; end if;
    c := jsonb_set(c,'{status}',to_jsonb(p_action->>'status'));
  elsif k in ('save','undo') then
    op := (p_action->>'operationId')::uuid;
    if op is null then raise exception 'Operation ID required'; end if;
    box_list := c->'boxes';
    contribution_list := c->'contributions';
    dest := (c->>'walletId')::uuid;
    if k = 'save' then
      if exists (select 1 from jsonb_array_elements(contribution_list) x where x->>'id'=op::text) then
        return '{}'::jsonb;
      end if;
      select value into b from jsonb_array_elements(box_list) where value->>'id'=p_action->>'boxId';
      if not found or b ? 'contributionId' or c->>'status' <> 'active' then raise exception 'Box unavailable'; end if;
      src := (p_action->>'walletId')::uuid;
      amount_c := (b->>'cents')::bigint;
      if amount_c is distinct from (p_action->>'cents')::bigint then
        raise exception 'Box amount changed. Reopen it.';
      end if;
    else
      select value into contribution from jsonb_array_elements(contribution_list)
        where value->>'id'=p_action->>'contributionId';
      if not found then raise exception 'Contribution not found'; end if;
      if contribution ? 'reversalTransactionId' then return '{}'::jsonb; end if;
      src := dest;
      dest := (contribution->>'sourceWalletId')::uuid;
      amount_c := (contribution->>'cents')::bigint;
    end if;
    if src is null or dest is null or src=dest then raise exception 'Choose a different wallet'; end if;
    -- Lock both wallets in the same order as the ledger transfer.
    perform 1 from public.wallets where user_id=p_user and id in (src,dest) order by id for update;
    select balance,currency into source_balance,source_currency from public.wallets where id=src and user_id=p_user;
    if not found then raise exception 'Source wallet not found'; end if;
    select currency into dest_currency from public.wallets where id=dest and user_id=p_user;
    if not found or source_currency <> c->>'currency' or dest_currency <> c->>'currency' then
      raise exception 'Choose a wallet in the challenge currency';
    end if;
    if source_balance < amount_c / 100.0 then
      notice_key := 'insufficient-' || op::text;
      notices := coalesce(c->'notices','[]'::jsonb);
      if not notices ? notice_key then
        insert into public.notifications(user_id,title,body,kind,action_route)
        values(p_user,'Insufficient wallet balance',c->>'name' || ': transfer could not be completed.','system','saving-challenges');
        c := jsonb_set(c,'{notices}',notices || to_jsonb(notice_key));
        update public.goals set challenge_data=c where id=cid and user_id=p_user;
      end if;
      return jsonb_build_object('error','Insufficient wallet balance.');
    end if;
    tx := jsonb_build_object('id',op,'user_id',p_user,'type','transfer','amount',amount_c / 100.0,
      'wallet_id',src,'to_wallet_id',dest,'occurred_at',p_action->>'at',
      'description', (case when k='save' then 'Challenge: ' else 'Reversal: ' end) || (c->>'name'));
    perform public.apply_ledger_transaction(tx,false,null);
    update public.transactions set financial_record_id=cid,financial_record_kind='challenge'
      where id=op and user_id=p_user;
    if k = 'save' then
      select jsonb_agg(case when x->>'id'=p_action->>'boxId'
        then x || jsonb_build_object('contributionId',op) else x end order by ord)
        into box_list from jsonb_array_elements(box_list) with ordinality as a(x,ord);
      contribution_list := contribution_list || jsonb_build_array(jsonb_build_object(
        'id',op,'boxId',p_action->>'boxId','sourceWalletId',src,'cents',amount_c,
        'transactionId',op,'createdAt',p_action->>'at'));
      insert into public.notifications(user_id,title,body,kind,action_route)
      values(p_user,'Savings contribution',c->>'name' || ': box saved.','system','saving-challenges');
    else
      select jsonb_agg(case when x->>'id'=contribution->>'id'
        then x || jsonb_build_object('reversalTransactionId',op) else x end order by ord)
        into contribution_list from jsonb_array_elements(contribution_list) with ordinality as a(x,ord);
      select jsonb_agg(case when x->>'contributionId'=contribution->>'id'
        then x - 'contributionId' else x end order by ord)
        into box_list from jsonb_array_elements(box_list) with ordinality as a(x,ord);
      if c->>'status'='completed' then c := jsonb_set(c,'{status}','"active"'); end if;
      c := c - 'completedAt';
    end if;
    c := c || jsonb_build_object('boxes',box_list,'contributions',contribution_list);
  elsif k = 'check-date' then
    notice_key := 'date-' || coalesce(c->>'targetDate','');
    notices := coalesce(c->'notices','[]'::jsonb);
    if c->>'status'='active' and nullif(c->>'targetDate','') is not null
       and (c->>'targetDate')::date between (p_action->>'today')::date and (p_action->>'today')::date + 7
       and not notices ? notice_key then
      insert into public.notifications(user_id,title,body,kind,action_route)
      values(p_user,'Savings target approaching',c->>'name' || ' is due ' || (c->>'targetDate') || '.',
        'system','saving-challenges');
      c := jsonb_set(c,'{notices}',notices || to_jsonb(notice_key));
      update public.goals set challenge_data=c where id=cid and user_id=p_user;
    end if;
    return '{}'::jsonb;
  else raise exception 'Unknown challenge action';
  end if;
  select coalesce(sum((x->>'cents')::bigint),0) into saved_c
    from jsonb_array_elements(c->'boxes') x where x ? 'contributionId';
  target_c := (c->>'targetCents')::bigint;
  if saved_c=target_c and c->>'status'='active' then c := jsonb_set(c,'{status}','"completed"'); end if;
  if saved_c=target_c and c->>'status'='completed' and not c ? 'completedAt' then
    c := jsonb_set(c,'{completedAt}',to_jsonb(coalesce(p_action->>'at',now()::text)));
  end if;
  if saved_c<target_c and c->>'status'='completed' then
    c := jsonb_set(c,'{status}','"active"') - 'completedAt';
  end if;
  marks := coalesce(c->'milestones','[]'::jsonb);
  foreach m in array array[25,50,75,100] loop
    if saved_c * 100 >= target_c * m and not marks @> to_jsonb(array[m]) then
      marks := marks || to_jsonb(m);
      insert into public.notifications(user_id,title,body,kind,action_route)
      values(p_user,case when m=100 then 'Challenge completed' else 'Savings milestone' end,
        (c->>'name') || ': ' || m || '% saved.','system','saving-challenges');
    end if;
  end loop;
  c := c || jsonb_build_object('milestones',marks,'version',(c->>'version')::integer + 1);
  update public.goals set name=c->>'name',target_amount=target_c / 100.0,current_amount=saved_c / 100.0,
    target_date=nullif(c->>'targetDate','')::date,challenge_data=c where id=cid and user_id=p_user;
  return '{}'::jsonb;
end;
$$;
