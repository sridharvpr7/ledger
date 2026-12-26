-- Permit authenticated account deletion to cascade through linked financial history.
-- Direct edits or deletes of linked payments remain blocked while their owner exists.
-- Apply in Test first after reviewing the current migration history.

create or replace function public.keep_financial_payment_intact()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
as $$
begin
  if old.financial_record_id is not null then
    if tg_op = 'DELETE'
       and old.financial_record_kind = 'challenge'
       and current_setting('expensa.deleting_challenge', true) = old.financial_record_id::text then
      return old;
    end if;

    -- FK cascades from auth.users run after the owning account row is gone.
    -- This permits erasure of that user's data without permitting ordinary payment deletion.
    if tg_op = 'DELETE'
       and not exists (select 1 from auth.users where id = old.user_id) then
      return old;
    end if;

    raise exception 'Linked payment transactions cannot be edited or deleted';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
