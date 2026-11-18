begin;

create table public.expenses (
  id uuid primary key,
  group_id uuid not null
    references public.groups(id) on delete cascade,
  title text not null
    check (char_length(btrim(title)) between 1 and 100),
  amount_cents integer not null
    check (amount_cents between 1 and 100000000),
  paid_by uuid not null,
  participant_ids uuid[] not null
    check (cardinality(participant_ids) between 1 and 50),
  created_by uuid not null,
  created_at timestamptz not null default now(),

  foreign key (group_id, paid_by)
    references public.group_members(group_id, user_id),

  foreign key (group_id, created_by)
    references public.group_members(group_id, user_id)
);

create index expenses_group_created_idx
  on public.expenses(group_id, created_at desc);

alter table public.expenses enable row level security;

revoke all on public.expenses
  from public, anon, authenticated;

grant select on public.expenses to authenticated;

create policy expenses_select_member
  on public.expenses
  for select
  to authenticated
  using (private.is_group_member(group_id));

-- Členovia a výdavky sa načítajú spoločne.
create function public.get_group_ledger(p_group_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if auth.uid() is null
     or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  return jsonb_build_object(
    'members',
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'user_id', m.user_id,
            'display_name', m.display_name
          )
          order by m.joined_at, m.user_id
        )
        from public.group_members m
        where m.group_id = p_group_id
      ),
      '[]'::jsonb
    ),
    'expenses',
    coalesce(
      (
        select jsonb_agg(
          to_jsonb(e)
          order by e.created_at desc, e.id
        )
        from public.expenses e
        where e.group_id = p_group_id
      ),
      '[]'::jsonb
    )
  );
end;
$$;

revoke all on function public.get_group_ledger(uuid)
  from public, anon, authenticated;

grant execute on function public.get_group_ledger(uuid)
  to authenticated;

create function public.add_expense(
  p_expense_id uuid,
  p_group_id uuid,
  p_title text,
  p_amount_cents integer,
  p_paid_by uuid,
  p_participant_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_participants uuid[];
  v_expense public.expenses%rowtype;
begin
  if v_user_id is null then
    raise exception 'Najprv sa prihlás.';
  end if;

  -- Zápisy do jednej skupiny spracujeme postupne.
  perform 1
  from public.groups g
  where g.id = p_group_id
  for update;

  if not found
     or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  if p_expense_id is null then
    raise exception 'Chýba identifikátor výdavku.';
  end if;

  if p_title is null
     or char_length(btrim(p_title)) not between 1 and 100 then
    raise exception 'Názov musí mať 1 až 100 znakov.';
  end if;

  if p_amount_cents is null
     or p_amount_cents not between 1 and 100000000 then
    raise exception 'Suma musí byť kladná a najviac 1 000 000.';
  end if;

  if p_paid_by is null or not exists (
    select 1
    from public.group_members m
    where m.group_id = p_group_id
      and m.user_id = p_paid_by
  ) then
    raise exception 'Platca musí byť členom skupiny.';
  end if;

  if p_participant_ids is null
     or cardinality(p_participant_ids) not between 1 and 50 then
    raise exception 'Vyber aspoň jedného účastníka.';
  end if;

  select array_agg(distinct picked.user_id order by picked.user_id)
  into v_participants
  from unnest(p_participant_ids) as picked(user_id);

  if array_position(v_participants, null) is not null
     or cardinality(v_participants) <> cardinality(p_participant_ids) then
    raise exception 'Zoznam účastníkov nie je platný.';
  end if;

  if exists (
    select 1
    from unnest(v_participants) as picked(user_id)
    where not exists (
      select 1
      from public.group_members m
      where m.group_id = p_group_id
        and m.user_id = picked.user_id
    )
  ) then
    raise exception 'Všetci účastníci musia patriť do skupiny.';
  end if;

  -- Pri opakovaní tej istej požiadavky nevznikne druhý záznam.
  select *
  into v_expense
  from public.expenses e
  where e.id = p_expense_id;

  if found then
    if v_expense.group_id = p_group_id
       and v_expense.created_by = v_user_id
       and v_expense.title = btrim(p_title)
       and v_expense.amount_cents = p_amount_cents
       and v_expense.paid_by = p_paid_by
       and v_expense.participant_ids = v_participants then
      return to_jsonb(v_expense);
    end if;

    raise exception
      'Tento výdavok už bol uložený. Obnov zoznam a skontroluj ho.';
  end if;

  insert into public.expenses (
    id,
    group_id,
    title,
    amount_cents,
    paid_by,
    participant_ids,
    created_by
  )
  values (
    p_expense_id,
    p_group_id,
    btrim(p_title),
    p_amount_cents,
    p_paid_by,
    v_participants,
    v_user_id
  )
  returning * into v_expense;

  update public.groups
  set revision = revision + 1
  where id = p_group_id;

  return to_jsonb(v_expense);
end;
$$;

revoke all on function public.add_expense(
  uuid, uuid, text, integer, uuid, uuid[]
) from public, anon, authenticated;

grant execute on function public.add_expense(
  uuid, uuid, text, integer, uuid, uuid[]
) to authenticated;

commit;