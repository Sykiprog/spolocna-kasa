begin;

create table private.payment_reports (
  group_id uuid not null,
  debtor_id uuid not null,
  creditor_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  group_revision bigint not null,
  primary key (group_id, debtor_id, creditor_id),
  check (debtor_id <> creditor_id),
  foreign key (group_id, debtor_id)
    references public.group_members(group_id, user_id) on delete cascade,
  foreign key (group_id, creditor_id)
    references public.group_members(group_id, user_id) on delete cascade
);

alter table private.payment_reports enable row level security;
revoke all on private.payment_reports from public, anon, authenticated;

create function public.mark_group_settlement_paid(p_group_id uuid, p_creditor_id uuid, p_expected_revision text)

returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_debtor_id uuid := auth.uid();
  v_revision bigint;
  v_balance bigint;
begin
    if v_debtor_id is null or not private.is_group_member(p_group_id) then
        raise exception 'Do tejto skupiny nemáš prístup.';
    end if;
    
    select g.revision into v_revision
    from public.groups g
    where g.id = p_group_id
    for update;
    
    if v_revision is null or v_revision::text is distinct from p_expected_revision then
        raise exception 'Prehľad sa zmenil. Obnov ho a skontroluj sumu.';
    end if;

    select b.balance_cents into v_balance
    from private.group_balances(p_group_id, v_debtor_id) b
    where b.other_id = p_creditor_id;

    if v_balance is null or v_balance >= 0 then
        raise exception 'Platbu môže označiť iba dlžník.';
    end if;

    insert into private.payment_reports (group_id, debtor_id, creditor_id, amount_cents, group_revision)
    values (p_group_id, v_debtor_id, p_creditor_id, -v_balance, v_revision)
    on conflict (group_id, debtor_id, creditor_id) do update
        set amount_cents = excluded.amount_cents, group_revision = excluded.group_revision;
end;
$$;

-- Využije původní výpočet a zachová i pole transakcí po zobrazení detailů.
create function public.get_group_settlements_with_payment_reports(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_data jsonb := public.get_group_settlements(p_group_id);
begin
  return jsonb_set(v_data, '{balances}', (
    select coalesce(jsonb_agg(
      b.item || jsonb_build_object('payment_reported', exists (
        select 1
        from private.payment_reports p
        where p.group_id = p_group_id
          and p.group_revision = (v_data ->> 'revision')::bigint
          and (
            (p.creditor_id = v_user_id and p.debtor_id = (b.item ->> 'user_id')::uuid
              and p.amount_cents = (b.item ->> 'balance_cents')::bigint)
            or
            (p.debtor_id = v_user_id and p.creditor_id = (b.item ->> 'user_id')::uuid
              and -p.amount_cents = (b.item ->> 'balance_cents')::bigint)
          )
      ))
      order by b.position
    ), '[]'::jsonb)
    from jsonb_array_elements(v_data -> 'balances') with ordinality as b(item, position)
  ));
end;
$$;

revoke all on function public.mark_group_settlement_paid(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.get_group_settlements_with_payment_reports(uuid) from public, anon, authenticated;
grant execute on function public.mark_group_settlement_paid(uuid, uuid, text) to authenticated;
grant execute on function public.get_group_settlements_with_payment_reports(uuid) to authenticated;

create or replace function public.confirm_group_settlement(
  p_group_id uuid,
  p_debtor_id uuid,
  p_expected_revision text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_revision bigint;
  v_balance bigint;
begin
  if v_user_id is null or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  -- Rovnaký zámok používa add_expense pri zápise výdavkov.
  select g.revision into v_revision
  from public.groups g
  where g.id = p_group_id
  for update;

  if v_revision is null or v_revision::text is distinct from p_expected_revision then
    raise exception 'Výdavky alebo vyrovnanie sa zmenili. Obnov prehľad a skontroluj sumu.';
  end if;

  select b.balance_cents into v_balance
  from private.group_balances(p_group_id, v_user_id) b
  where b.other_id = p_debtor_id;

  if v_balance is null or v_balance <= 0 then
    raise exception 'Platbu môže potvrdiť iba člen, ktorému sa dlhuje.';
  end if;

  -- Až príjemca potvrdí platnú oznámenú platbu, záznam sa spotrebuje.
  delete from private.payment_reports
  where group_id = p_group_id
    and debtor_id = p_debtor_id
    and creditor_id = v_user_id
    and amount_cents = v_balance
    and group_revision = v_revision;

  if not found then
    raise exception 'Dlžník ešte neoznačil platbu za zaplatenú alebo sa prehľad zmenil.';
  end if;

  insert into private.settlements as s (group_id, user_low, user_high, confirmed_cents)
  values (
    p_group_id,
    least(v_user_id, p_debtor_id),
    greatest(v_user_id, p_debtor_id),
    case when v_user_id < p_debtor_id then v_balance else -v_balance end
  )
  on conflict (group_id, user_low, user_high) do update
    set confirmed_cents = s.confirmed_cents + excluded.confirmed_cents;

update public.groups set revision = revision + 1 where id = p_group_id;
end;
$$;

notify pgrst, 'reload schema';

commit;