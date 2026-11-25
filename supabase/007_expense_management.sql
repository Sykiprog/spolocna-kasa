begin;

alter table public.group_members add column left_at timestamptz;

alter table public.expenses
  add column description text not null default ''
    check (char_length(description) <= 2000),
  add column version integer not null default 1;

create or replace function private.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members
    where group_id = p_group_id
      and user_id = auth.uid()
      and left_at is null
  );
$$;

-- Zakladateľ po odchode stratí prístup rovnako ako ostatní.
-- Nová skupina musí zostať čitateľná počas INSERT ... RETURNING.
create function private.has_left_group(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members
    where group_id = p_group_id
      and user_id = auth.uid()
      and left_at is not null
  );
$$;

revoke all on function private.has_left_group(uuid)
  from public, anon, authenticated;

grant execute on function private.has_left_group(uuid)
  to authenticated;

alter policy groups_select_owner on public.groups
  using (
    (select auth.uid()) = owner_id
    and not private.has_left_group(id)
  );

-- Kontrola platcu a účastníkov.
create function private.expense_participants(
  p_group_id uuid,
  p_paid_by uuid,
  p_ids uuid[],
  p_require_active boolean
)
returns uuid[]
language plpgsql
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  if p_ids is null
     or cardinality(p_ids) not between 1 and 50 then
    raise exception 'Vyber 1 až 50 účastníkov.';
  end if;

  select array_agg(distinct user_id order by user_id)
  into v_ids
  from unnest(p_ids) as picked(user_id);

  if array_position(v_ids, null) is not null
     or cardinality(v_ids) <> cardinality(p_ids) then
    raise exception 'Zoznam účastníkov nie je platný.';
  end if;

  if not exists (
    select 1
    from public.group_members m
    where m.group_id = p_group_id
      and m.user_id = p_paid_by
      and (not p_require_active or m.left_at is null)
  ) or exists (
    select 1
    from unnest(v_ids) as picked(user_id)
    where not exists (
      select 1
      from public.group_members m
      where m.group_id = p_group_id
        and m.user_id = picked.user_id
        and (not p_require_active or m.left_at is null)
    )
  ) then
    raise exception
      'Platca a účastníci musia byť aktívnymi členmi skupiny.';
  end if;

  return v_ids;
end;
$$;

revoke all on function private.expense_participants(
  uuid, uuid, uuid[], boolean
) from public, anon, authenticated;

-- Pridanie alebo úprava výdavku.
create function public.save_expense(
  p_expense_id uuid,
  p_group_id uuid,
  p_title text,
  p_description text,
  p_amount_cents integer,
  p_paid_by uuid,
  p_participant_ids uuid[],
  p_expected_version integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_old public.expenses%rowtype;
  v_result public.expenses%rowtype;
  v_ids uuid[];
  v_description text := btrim(coalesce(p_description, ''));
  v_financial_change boolean;
begin
  perform 1
  from public.groups
  where id = p_group_id
  for update;

  if not found
     or v_user is null
     or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  if p_expense_id is null
     or p_title is null
     or char_length(btrim(p_title)) not between 1 and 100
     or char_length(v_description) > 2000 then
    raise exception
      'Vyplň názov do 100 znakov a popis do 2000 znakov.';
  end if;

  if p_amount_cents is null
     or p_amount_cents not between 1 and 100000000 then
    raise exception 'Suma musí byť kladná a najviac 1 000 000.';
  end if;

  v_ids := private.expense_participants(
    p_group_id, p_paid_by, p_participant_ids, false
  );

  select *
  into v_old
  from public.expenses
  where id = p_expense_id;

  if found then
    if v_old.group_id <> p_group_id
       or v_old.created_by <> v_user then
      raise exception 'Výdavok môže upraviť iba jeho autor.';
    end if;

    -- Opakovaný pokus po výpadku siete.
    if (
      p_expected_version is null
      or v_old.version = p_expected_version + 1
    )
      and v_old.title = btrim(p_title)
      and v_old.description = v_description
      and v_old.amount_cents = p_amount_cents
      and v_old.paid_by = p_paid_by
      and v_old.participant_ids = v_ids then
      return to_jsonb(v_old);
    end if;

    if p_expected_version is null
       or v_old.version <> p_expected_version then
      raise exception
        'Výdavok sa zmenil. Obnov zoznam a otvor úpravu znova.';
    end if;

    v_financial_change :=
      v_old.amount_cents <> p_amount_cents
      or v_old.paid_by <> p_paid_by
      or v_old.participant_ids <> v_ids;

    if v_financial_change then
      if exists (
        select 1
        from public.group_members m
        where m.group_id = p_group_id
          and m.left_at is not null
          and (
            m.user_id = v_old.paid_by
            or m.user_id = any(v_old.participant_ids)
          )
      ) then
        raise exception
          'Výdavok s bývalým členom môže meniť iba názov a popis.';
      end if;

      v_ids := private.expense_participants(
        p_group_id, p_paid_by, v_ids, true
      );
    end if;

    update public.expenses
    set title = btrim(p_title),
        description = v_description,
        amount_cents = p_amount_cents,
        paid_by = p_paid_by,
        participant_ids = v_ids,
        version = version + 1
    where id = p_expense_id
    returning * into v_result;
  else
    if p_expected_version is not null then
      raise exception 'Výdavok už neexistuje. Obnov zoznam.';
    end if;

    v_ids := private.expense_participants(
      p_group_id, p_paid_by, v_ids, true
    );

    insert into public.expenses (
      id, group_id, title, description,
      amount_cents, paid_by, participant_ids, created_by
    )
    values (
      p_expense_id, p_group_id, btrim(p_title), v_description,
      p_amount_cents, p_paid_by, v_ids, v_user
    )
    returning * into v_result;
  end if;

  -- Nepotvrdené oznámenia platieb už patria k starému prehľadu.
  delete from private.payment_reports
  where group_id = p_group_id;

  update public.groups
  set revision = revision + 1
  where id = p_group_id;

  return to_jsonb(v_result);
end;
$$;

revoke all on function public.save_expense(
  uuid, uuid, text, text, integer, uuid, uuid[], integer
) from public, anon, authenticated;

grant execute on function public.save_expense(
  uuid, uuid, text, text, integer, uuid, uuid[], integer
) to authenticated;

-- Aj staršia verzia aplikácie používa nové kontroly.
create or replace function public.add_expense(
  p_expense_id uuid,
  p_group_id uuid,
  p_title text,
  p_amount_cents integer,
  p_paid_by uuid,
  p_participant_ids uuid[]
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select public.save_expense(
    p_expense_id, p_group_id, p_title, '',
    p_amount_cents, p_paid_by, p_participant_ids, null
  );
$$;

create function public.delete_expense(
  p_expense_id uuid,
  p_expected_version integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.expenses%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Najprv sa prihlás.';
  end if;

  select *
  into v_old
  from public.expenses
  where id = p_expense_id;

  if not found then return; end if;

  perform 1
  from public.groups
  where id = v_old.group_id
  for update;

  select *
  into v_old
  from public.expenses
  where id = p_expense_id;

  if not found then return; end if;

  if not private.is_group_member(v_old.group_id)
     or v_old.created_by <> auth.uid() then
    raise exception 'Výdavok môže vymazať iba jeho autor.';
  end if;

  if p_expected_version is null
     or v_old.version <> p_expected_version then
    raise exception 'Výdavok sa zmenil. Pred vymazaním obnov zoznam.';
  end if;

  if exists (
    select 1
    from public.group_members m
    where m.group_id = v_old.group_id
      and m.left_at is not null
      and (
        m.user_id = v_old.paid_by
        or m.user_id = any(v_old.participant_ids)
      )
  ) then
    raise exception 'Výdavok s bývalým členom nemožno vymazať.';
  end if;

  delete from public.expenses
  where id = p_expense_id;

  delete from private.payment_reports
  where group_id = v_old.group_id;

  update public.groups
  set revision = revision + 1
  where id = v_old.group_id;
end;
$$;

revoke all on function public.delete_expense(uuid, integer)
  from public, anon, authenticated;

grant execute on function public.delete_expense(uuid, integer)
  to authenticated;

create or replace function public.get_group_ledger(p_group_id uuid)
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
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'user_id', user_id,
          'display_name', display_name,
          'is_active', left_at is null
        )
        order by joined_at, user_id
      )
      from public.group_members
      where group_id = p_group_id
    ), '[]'::jsonb),

    'expenses',
    coalesce((
      select jsonb_agg(to_jsonb(e) order by created_at desc, id)
      from public.expenses e
      where group_id = p_group_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.join_group(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group uuid;
  v_name text;
begin
  if v_user is null then
    raise exception 'Najprv sa prihlás.';
  end if;

  if p_code is null
     or upper(btrim(p_code)) !~ '^[0-9A-F]{12}$' then
    raise exception 'Pozývací kód nie je platný.';
  end if;

  select id
  into v_group
  from public.groups
  where invite_code = upper(btrim(p_code))
  for update;

  if not found then
    raise exception 'Pozývací kód nie je platný.';
  end if;

  if private.is_group_member(v_group) then
    return v_group;
  end if;

  if (
    select count(*)
    from public.group_members
    where group_id = v_group and left_at is null
  ) >= 50 then
    raise exception 'Skupina môže mať najviac 50 aktívnych členov.';
  end if;

  select coalesce(
    nullif(left(btrim(raw_user_meta_data ->> 'display_name'), 40), ''),
    'Člen'
  )
  into v_name
  from auth.users
  where id = v_user;

  insert into public.group_members (
    group_id, user_id, display_name
  )
  values (
    v_group, v_user, coalesce(v_name, 'Člen')
  )
  on conflict (group_id, user_id) do update
    set left_at = null,
        display_name = excluded.display_name;

  delete from private.payment_reports
  where group_id = v_group;

  update public.groups
  set revision = revision + 1
  where id = v_group;

  return v_group;
end;
$$;

create function public.leave_group(p_group_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1
  from public.groups
  where id = p_group_id
  for update;

  if not found
     or auth.uid() is null
     or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  -- Každý vzťah musí byť vyrovnaný.
  if exists (
    select 1
    from public.group_members m
    cross join lateral
      private.group_balances(p_group_id, m.user_id) b
    where m.group_id = p_group_id
      and b.balance_cents <> 0
  ) then
    raise exception
      'Skupinu možno opustiť až po vyrovnaní všetkých vzájomných dlhov.';
  end if;

  update public.group_members
  set left_at = now()
  where group_id = p_group_id
    and user_id = auth.uid();

  delete from private.payment_reports
  where group_id = p_group_id;

  update public.groups
  set revision = revision + 1
  where id = p_group_id;
end;
$$;

revoke all on function public.leave_group(uuid)
  from public, anon, authenticated;

grant execute on function public.leave_group(uuid)
  to authenticated;

-- Popis do kolegovho detailu bez zmeny jeho výpočtu.
create or replace function public.get_group_settlements(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null
     or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  return (
    with balances as (
      select
        movement.other_id,
        sum(movement.cents)::bigint as balance_cents,
        coalesce(
          jsonb_agg(
            jsonb_build_object(
              'id', movement.expense_id,
              'title', movement.title,
              'description', coalesce(e.description, ''),
              'created_at', movement.created_at,
              'amount_cents', movement.cents
            )
            order by movement.created_at desc, movement.expense_id
          ) filter (where movement.expense_id is not null),
          '[]'::jsonb
        ) as transactions
      from private.group_settlement_movements(
        p_group_id, v_user_id
      ) movement
      left join public.expenses e
        on e.id = movement.expense_id
      group by movement.other_id
    )
    select jsonb_build_object(
      'revision', g.revision::text,
      'balances',
      coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'user_id', m.user_id,
            'display_name', m.display_name,
            'balance_cents', b.balance_cents,
            'transactions', b.transactions
          )
          order by m.display_name, m.user_id
        )
        from balances b
        join public.group_members m
          on m.group_id = p_group_id
          and m.user_id = b.other_id
      ), '[]'::jsonb)
    )
    from public.groups g
    where g.id = p_group_id
  );
end;
$$;

notify pgrst, 'reload schema';

commit;