begin;

create table private.settlements(
    group_id uuid not null,
    user_low uuid not null,
    user_high uuid not null,    
    confirmed_cents bigint not null,
    primary key (group_id, user_low, user_high),
    check (user_low < user_high),
    foreign key (group_id, user_low)
        references public.group_members(group_id, user_id) on delete cascade,
    foreign key (group_id, user_high)
        references public.group_members(group_id, user_id) on delete cascade
);
alter table private.settlements enable row level security;

revoke all on private.settlements from public, anon, authenticated;

-- private.group_balances rozdělí každý výdaj mezi uložené účastníky, sečte podíly vůči druhému členovi a započítá potvrzené platby.
create function private.group_balances(p_group_id uuid, p_user_id uuid)
returns table (other_id uuid, balance_cents bigint)
language sql
stable
set search_path = ''
as $$
  with shares as (
    select
      e.paid_by,
      p.user_id as participant_id,
      -- add_expense ukladá účastníky v stabilním pořadí podle UUID.
      e.amount_cents / cardinality(e.participant_ids)
        + case when p.position <= e.amount_cents % cardinality(e.participant_ids)
               then 1 else 0 end as share_cents
    from public.expenses e
    cross join lateral unnest(e.participant_ids) with ordinality as p(user_id, position)
    where e.group_id = p_group_id
      and e.paid_by <> p.user_id
      and (e.paid_by = p_user_id or p.user_id = p_user_id)
  ),
  transactions as (
    select participant_id as other_id, share_cents as cents
    from shares where paid_by = p_user_id
    union all
    select paid_by, -share_cents
    from shares where participant_id = p_user_id
    union all
    select
      case when user_low = p_user_id then user_high else user_low end,
      case when user_low = p_user_id then -confirmed_cents else confirmed_cents end
    from private.settlements
    where group_id = p_group_id
      and p_user_id in (user_low, user_high)
  )
  select t.other_id, sum(t.cents)::bigint
  from transactions t
  group by t.other_id;
$$;

revoke all on function private.group_balances(uuid, uuid)
  from public, anon, authenticated;

-- Zjistí přihlášeného uživatele, ověří členství ve skupině a vrátí jména, zůstatky a verzi přehledu revision
create function public.get_group_settlements(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  return (
    select jsonb_build_object(
      'revision', g.revision::text,
      'balances', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'user_id', m.user_id,
            'display_name', m.display_name,
            'balance_cents', b.balance_cents
          )
          order by m.display_name, m.user_id
        )
        from private.group_balances(p_group_id, v_user_id) b
        join public.group_members m
          on m.group_id = p_group_id and m.user_id = b.other_id
      ), '[]'::jsonb)
    )
    from public.groups g
    where g.id = p_group_id
  );
end;
$$;

-- Ověří, že platbu potvrzuje její příjemce a že se částka od načtení nezměnila. Pak potvrzení uloží.
create function public.confirm_group_settlement(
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

revoke all on function public.get_group_settlements(uuid) from public, anon, authenticated;
revoke all on function public.confirm_group_settlement(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.get_group_settlements(uuid) to authenticated;
grant execute on function public.confirm_group_settlement(uuid, uuid, text) to authenticated;

commit;