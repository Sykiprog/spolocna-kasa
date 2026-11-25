begin;

alter table public.expenses
  add column split_mode text not null default 'equal',
  add column custom_shares jsonb not null default '{}'::jsonb,
  add column receipt_path text;

alter table public.group_members
  add column removed_by uuid references auth.users(id);

create function private.valid_expense_split(
  p_amount integer,
  p_ids uuid[],
  p_mode text,
  p_shares jsonb
)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  part record;
  total numeric := 0;
  value_cents numeric;
begin
  if p_mode is null
     or jsonb_typeof(p_shares) is distinct from 'object' then
    return false;
  end if;

  if p_mode = 'equal' then
    return p_shares = '{}'::jsonb;
  end if;

  if p_mode <> 'custom'
     or p_ids is null
     or cardinality(p_ids) = 0 then
    return false;
  end if;

  if (select count(*) from jsonb_object_keys(p_shares))
     <> cardinality(p_ids) then
    return false;
  end if;

  for part in select * from jsonb_each(p_shares) loop
    if not exists (
      select 1 from unnest(p_ids) u where u::text = part.key
    )
    or jsonb_typeof(part.value) <> 'number'
    or part.value::text !~ '^[0-9]+$' then
      return false;
    end if;

    value_cents := (part.value #>> '{}')::numeric;

    if value_cents < 0 or value_cents > p_amount then
      return false;
    end if;

    total := total + value_cents;
  end loop;

  return total = p_amount;
end;
$$;

revoke all on function private.valid_expense_split(integer, uuid[], text, jsonb)
from public, anon, authenticated;

alter table public.expenses
  add constraint expenses_valid_split
  check (
    private.valid_expense_split(
      amount_cents, participant_ids, split_mode, custom_shares
    )
  );

create unique index expenses_receipt_path_idx
on public.expenses(receipt_path)
where receipt_path is not null;

-- Súkromné úložisko bločkov.
insert into storage.buckets(
  id, name, public, file_size_limit, allowed_mime_types
)
values (
  'expense-receipts',
  'expense-receipts',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create function private.receipt_upload_allowed(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
    and p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$'
    and split_part(p_name, '/', 2) = auth.uid()::text
    and exists (
      select 1
      from public.group_members m
      where m.group_id::text = split_part(p_name, '/', 1)
        and m.user_id = auth.uid()
        and m.left_at is null
    )
    and not exists (
      select 1
      from public.expenses e
      where e.id::text = split_part(p_name, '/', 3)
        and (
          e.created_by <> auth.uid()
          or e.group_id::text <> split_part(p_name, '/', 1)
        )
    );
$$;

create function private.receipt_read_allowed(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.expenses e
    where e.receipt_path = p_name
      and private.is_group_member(e.group_id)
  )
  or (
    split_part(p_name, '/', 2) = auth.uid()::text
    and not exists (
      select 1
      from public.expenses
      where receipt_path = p_name
    )
  );
$$;

create function private.receipt_delete_allowed(p_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
     or split_part(p_name, '/', 2) <> auth.uid()::text then
    return false;
  end if;

  perform 1
  from public.groups
  where id::text = split_part(p_name, '/', 1)
  for update;

  return not exists (
    select 1
    from public.expenses
    where receipt_path = p_name
  );
end;
$$;

revoke all on function
  private.receipt_upload_allowed(text),
  private.receipt_read_allowed(text),
  private.receipt_delete_allowed(text)
from public, anon, authenticated;

grant execute on function
  private.receipt_upload_allowed(text),
  private.receipt_read_allowed(text),
  private.receipt_delete_allowed(text)
to authenticated;

create policy receipts_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'expense-receipts'
  and private.receipt_upload_allowed(name)
);

create policy receipts_select
on storage.objects
for select
to authenticated
using (
  bucket_id = 'expense-receipts'
  and private.receipt_read_allowed(name)
);

create policy receipts_delete
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'expense-receipts'
  and private.receipt_delete_allowed(name)
);

create function public.save_expense_details(
  p_actor_id uuid,
  p_expense_id uuid,
  p_group_id uuid,
  p_title text,
  p_description text,
  p_amount_cents integer,
  p_participant_ids uuid[],
  p_split_mode text,
  p_shares jsonb,
  p_receipt_path text,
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
  v_exists boolean;
  v_ids uuid[];
  v_paid_by uuid;
  v_description text := btrim(coalesce(p_description, ''));
  v_shares jsonb := coalesce(p_shares, '{}'::jsonb);
  v_financial boolean;
begin
  perform 1
  from public.groups
  where id = p_group_id
  for update;

  if not found
     or v_user is null
     or p_actor_id is distinct from v_user
     or not private.is_group_member(p_group_id) then
    raise exception 'Prihlásenie alebo členstvo sa zmenilo. Obnov skupinu.';
  end if;

  select * into v_old
  from public.expenses
  where id = p_expense_id;

  v_exists := found;

  if v_exists and (
    v_old.group_id <> p_group_id
    or v_old.created_by <> v_user
  ) then
    raise exception 'Výdavok môže upraviť iba jeho autor.';
  end if;

  -- Nové výdavky sú za prihláseného používateľa.
  -- Historické výdavky zachovajú pôvodného platcu.
  v_paid_by := case
    when v_exists then v_old.paid_by
    else v_user
  end;

  if p_expense_id is null
     or p_title is null
     or char_length(btrim(p_title)) not between 1 and 100
     or char_length(v_description) > 2000 then
    raise exception 'Vyplň názov do 100 a popis do 2000 znakov.';
  end if;

  if p_amount_cents is null
     or p_amount_cents not between 1 and 100000000 then
    raise exception 'Zadaj kladnú sumu najviac 1 000 000.';
  end if;

  v_ids := private.expense_participants(
    p_group_id, v_paid_by, p_participant_ids, false
  );

  if not private.valid_expense_split(
    p_amount_cents, v_ids, p_split_mode, v_shares
  ) then
    raise exception 'Podiely musia byť nezáporné sumy v centoch a ich súčet musí byť presne suma výdavku.';
  end if;

  if p_receipt_path is not null and (
    not private.receipt_upload_allowed(p_receipt_path)
    or split_part(p_receipt_path, '/', 1) <> p_group_id::text
    or split_part(p_receipt_path, '/', 3) <> p_expense_id::text
    or not exists (
      select 1
      from storage.objects
      where bucket_id = 'expense-receipts'
        and name = p_receipt_path
    )
  ) then
    raise exception 'Bloček sa nenašiel alebo nepatrí k tomuto výdavku.';
  end if;

  if v_exists then
    if (
      p_expected_version is null
      or v_old.version = p_expected_version + 1
    )
    and v_old.title = btrim(p_title)
    and v_old.description = v_description
    and v_old.amount_cents = p_amount_cents
    and v_old.participant_ids = v_ids
    and v_old.split_mode = p_split_mode
    and v_old.custom_shares = v_shares
    and v_old.receipt_path is not distinct from p_receipt_path then
      return to_jsonb(v_old);
    end if;

    if p_expected_version is null
       or v_old.version <> p_expected_version then
      raise exception 'Výdavok sa zmenil. Obnov zoznam a otvor úpravu znova.';
    end if;

    v_financial :=
      v_old.amount_cents <> p_amount_cents
      or v_old.participant_ids <> v_ids
      or v_old.split_mode <> p_split_mode
      or v_old.custom_shares <> v_shares;

    if v_financial then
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
        raise exception 'Výdavok s bývalým členom môže meniť iba názov, popis a bloček.';
      end if;

      v_ids := private.expense_participants(
        p_group_id, v_paid_by, v_ids, true
      );
    end if;

    update public.expenses
    set title = btrim(p_title),
        description = v_description,
        amount_cents = p_amount_cents,
        participant_ids = v_ids,
        split_mode = p_split_mode,
        custom_shares = v_shares,
        receipt_path = p_receipt_path,
        version = version + 1
    where id = p_expense_id
    returning * into v_result;
  else
    if p_expected_version is not null then
      raise exception 'Výdavok už neexistuje. Obnov zoznam.';
    end if;

    v_ids := private.expense_participants(
      p_group_id, v_paid_by, v_ids, true
    );

    insert into public.expenses(
      id, group_id, title, description, amount_cents,
      paid_by, participant_ids, created_by,
      split_mode, custom_shares, receipt_path
    )
    values (
      p_expense_id, p_group_id, btrim(p_title), v_description,
      p_amount_cents, v_user, v_ids, v_user,
      p_split_mode, v_shares, p_receipt_path
    )
    returning * into v_result;
  end if;

  delete from private.payment_reports
  where group_id = p_group_id;

  update public.groups
  set revision = revision + 1
  where id = p_group_id;

  return to_jsonb(v_result);
end;
$$;

revoke all on function public.save_expense_details(
  uuid, uuid, uuid, text, text, integer,
  uuid[], text, jsonb, text, integer
)
from public, anon, authenticated;

grant execute on function public.save_expense_details(
  uuid, uuid, uuid, text, text, integer,
  uuid[], text, jsonb, text, integer
)
to authenticated;

-- Pravidlo vlastného platcu platí aj cez staré rozhranie.
create or replace function public.save_expense(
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
  v_old public.expenses%rowtype;
begin
  select * into v_old
  from public.expenses
  where id = p_expense_id;

  if found then
    if v_old.created_by is distinct from auth.uid()
       or v_old.group_id is distinct from p_group_id then
      raise exception 'Výdavok môže upraviť iba jeho autor.';
    end if;

    if v_old.split_mode <> 'equal' then
      raise exception 'Obnov aplikáciu pre úpravu vlastného rozdelenia.';
    end if;

    if p_paid_by is distinct from v_old.paid_by then
      raise exception 'Platcu uloženého výdavku nemožno zmeniť.';
    end if;
  elsif p_paid_by is distinct from auth.uid() then
    raise exception 'Výdavok môžeš vytvoriť iba za seba.';
  end if;

  return public.save_expense_details(
    auth.uid(), p_expense_id, p_group_id, p_title,
    p_description, p_amount_cents, p_participant_ids,
    'equal', '{}'::jsonb, v_old.receipt_path,
    p_expected_version
  );
end;
$$;

create or replace function private.group_settlement_movements(
  p_group_id uuid,
  p_user_id uuid
)
returns table(
  other_id uuid,
  cents bigint,
  expense_id uuid,
  title text,
  created_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  with shares as (
    select
      e.id,
      e.title,
      e.created_at,
      e.paid_by,
      p.user_id as participant_id,
      case
        when e.split_mode = 'custom'
          then (e.custom_shares ->> p.user_id::text)::bigint
        else
          e.amount_cents / cardinality(e.participant_ids)
          + case
              when p.position <= e.amount_cents % cardinality(e.participant_ids)
                then 1
              else 0
            end
      end as share_cents
    from public.expenses e
    cross join lateral unnest(e.participant_ids)
      with ordinality p(user_id, position)
    where e.group_id = p_group_id
      and e.paid_by <> p.user_id
      and (
        e.paid_by = p_user_id
        or p.user_id = p_user_id
      )
  )
  select participant_id, share_cents::bigint, id, title, created_at
  from shares
  where paid_by = p_user_id and share_cents > 0

  union all

  select paid_by, -share_cents::bigint, id, title, created_at
  from shares
  where participant_id = p_user_id and share_cents > 0

  union all

  select
    case when user_low = p_user_id then user_high else user_low end,
    case when user_low = p_user_id then -confirmed_cents else confirmed_cents end,
    null::uuid,
    null::text,
    null::timestamptz
  from private.settlements
  where group_id = p_group_id
    and p_user_id in (user_low, user_high);
$$;

-- Aktivita sa zaznamenáva od zavedenia tohto rozšírenia.
create table private.group_activity(
  id bigint generated always as identity primary key,
  group_id uuid not null references public.groups(id) on delete cascade,
  actor_id uuid references auth.users(id),
  message text not null,
  created_at timestamptz not null default now()
);

alter table private.group_activity enable row level security;

revoke all on private.group_activity
from public, anon, authenticated;

create function private.log_settlement_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  delta bigint;
  sender uuid;
  recipient uuid;
  sender_name text;
  recipient_name text;
  currency text;
begin
  delta := new.confirmed_cents;

  if tg_op = 'UPDATE' then
    delta := delta - old.confirmed_cents;
  end if;

  if delta = 0 then
    return new;
  end if;

  sender := case when delta > 0 then new.user_high else new.user_low end;
  recipient := case when delta > 0 then new.user_low else new.user_high end;

  select display_name into sender_name
  from public.group_members
  where group_id = new.group_id and user_id = sender;

  select display_name into recipient_name
  from public.group_members
  where group_id = new.group_id and user_id = recipient;

  select g.currency into currency
  from public.groups g where g.id = new.group_id;

  insert into private.group_activity(group_id, actor_id, message)
  values (
    new.group_id,
    auth.uid(),
    format(
      'Potvrdená platba: %s → %s (%s %s).',
      sender_name, recipient_name,
      (abs(delta)::numeric / 100)::numeric(20,2),
      currency
    )
  );

  return new;
end;
$$;

revoke all on function private.log_settlement_activity()
from public, anon, authenticated;

create trigger settlements_activity
after insert or update on private.settlements
for each row execute function private.log_settlement_activity();

create function private.log_report_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  sender_name text;
  recipient_name text;
  currency text;
begin
  if tg_op = 'UPDATE'
     and new.amount_cents = old.amount_cents then
    return new;
  end if;

  select display_name into sender_name
  from public.group_members
  where group_id = new.group_id and user_id = new.debtor_id;

  select display_name into recipient_name
  from public.group_members
  where group_id = new.group_id and user_id = new.creditor_id;

  select g.currency into currency
  from public.groups g where g.id = new.group_id;

  insert into private.group_activity(group_id, actor_id, message)
  values (
    new.group_id,
    auth.uid(),
    format(
      'Oznámená platba: %s → %s (%s %s).',
      sender_name, recipient_name,
      (new.amount_cents::numeric / 100)::numeric(20,2),
      currency
    )
  );

  return new;
end;
$$;

revoke all on function private.log_report_activity()
from public, anon, authenticated;

create trigger reports_activity
after insert or update on private.payment_reports
for each row execute function private.log_report_activity();

create function private.clear_removal_flag()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.left_at is null then
    new.removed_by := null;
  end if;
  return new;
end;
$$;

revoke all on function private.clear_removal_flag()
from public, anon, authenticated;

create trigger members_rejoined
before update of left_at on public.group_members
for each row execute function private.clear_removal_flag();

create function private.group_info(p_group_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(g) || jsonb_build_object(
    'members',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'userId', m.user_id,
          'displayName', m.display_name,
          'isActive', m.left_at is null,
          'removed', m.removed_by is not null,
          'leftAt', m.left_at,
          'owedCents', coalesce((
            select sum(-b.balance_cents)
            from private.group_balances(g.id, m.user_id) b
            where b.balance_cents < 0
          ), 0),
          'receivableCents', coalesce((
            select sum(b.balance_cents)
            from private.group_balances(g.id, m.user_id) b
            where b.balance_cents > 0
          ), 0),
          'balances', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'otherId', b.other_id,
                'otherName', other.display_name,
                'cents', b.balance_cents
              )
              order by other.display_name
            )
            from private.group_balances(g.id, m.user_id) b
            join public.group_members other
              on other.group_id = g.id
              and other.user_id = b.other_id
            where b.balance_cents <> 0
          ), '[]'::jsonb)
        )
        order by (m.left_at is not null), m.joined_at, m.user_id
      )
      from public.group_members m
      where m.group_id = g.id
    ), '[]'::jsonb),

    'activities',
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', a.id::text,
          'actorName', coalesce(actor.display_name, 'Systém'),
          'message', a.message,
          'createdAt', a.created_at
        )
        order by a.id desc
      )
      from (
        select *
        from private.group_activity
        where group_id = g.id
        order by id desc
        limit 50
      ) a
      left join public.group_members actor
        on actor.group_id = g.id
        and actor.user_id = a.actor_id
    ), '[]'::jsonb),

    'revision', g.revision::text
  )
  from public.groups g
  where g.id = p_group_id
    and private.is_group_member(g.id);
$$;

revoke all on function private.group_info(uuid)
from public, anon, authenticated;

grant execute on function private.group_info(uuid)
to authenticated;

create function public.get_my_groups()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(
    jsonb_agg(
      private.group_info(g.id)
      order by g.created_at desc, g.id
    ),
    '[]'::jsonb
  )
  from public.groups g
  where private.is_group_member(g.id);
$$;

create function public.create_group(p_name text, p_currency text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Najprv sa prihlás.';
  end if;

  if p_name is null
     or char_length(btrim(p_name)) not between 1 and 80
     or p_currency is null
     or p_currency not in ('EUR', 'CZK') then
    raise exception 'Vyplň názov do 80 znakov a menu EUR alebo CZK.';
  end if;

  insert into public.groups(name, currency, owner_id)
  values (btrim(p_name), p_currency, auth.uid())
  returning id into v_id;

  return private.group_info(v_id);
end;
$$;

create function public.join_group_details(p_code text)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  v_id := public.join_group(p_code);
  return private.group_info(v_id);
end;
$$;

create function public.remove_group_member(
  p_group_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_revision bigint;
  v_name text;
  v_currency text;
  v_owed bigint;
  v_receivable bigint;
begin
  select owner_id, revision into v_owner, v_revision
  from public.groups
  where id = p_group_id
  for update;

  if not found
     or auth.uid() is null
     or v_owner <> auth.uid()
     or not private.is_group_member(p_group_id) then
    raise exception 'Členov môže odstrániť iba zakladateľ skupiny.';
  end if;

  if p_user_id = auth.uid() then
    raise exception 'Na vlastný odchod použi Opustiť skupinu.';
  end if;

  select display_name into v_name
  from public.group_members
  where group_id = p_group_id
    and user_id = p_user_id
    and left_at is null;

  if not found then
    return private.group_info(p_group_id);
  end if;

  select
    coalesce(sum(-balance_cents) filter (where balance_cents < 0), 0),
    coalesce(sum(balance_cents) filter (where balance_cents > 0), 0)
  into v_owed, v_receivable
  from private.group_balances(p_group_id, p_user_id);

  update public.group_members
  set left_at = now(), removed_by = auth.uid()
  where group_id = p_group_id and user_id = p_user_id;

  -- Odstránený člen sa nevráti pomocou starého pozývacieho kódu.
  update public.groups
  set invite_code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
      revision = revision + 1
  where id = p_group_id;

  -- Sumy sa nezmenili, platné oznámenia platieb zostávajú platné.
  update private.payment_reports
  set group_revision = v_revision + 1
  where group_id = p_group_id and group_revision = v_revision;

  select currency into v_currency
  from public.groups where id = p_group_id;

  insert into private.group_activity(group_id, actor_id, message)
  values (
    p_group_id,
    auth.uid(),
    format(
      'Odstránený člen: %s. Dlhuje %s %s, má dostať %s %s. História zostáva zachovaná.',
      v_name,
      (v_owed::numeric / 100)::numeric(20,2),
      v_currency,
      (v_receivable::numeric / 100)::numeric(20,2),
      v_currency
    )
  );

  return private.group_info(p_group_id);
end;
$$;

create function public.confirm_former_member_settlement(
  p_group_id uuid,
  p_debtor_id uuid,
  p_creditor_id uuid,
  p_expected_revision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
  v_revision bigint;
  v_amount bigint;
begin
  select owner_id, revision into v_owner, v_revision
  from public.groups
  where id = p_group_id
  for update;

  if not found
     or auth.uid() is null
     or v_owner <> auth.uid()
     or not private.is_group_member(p_group_id) then
    raise exception 'Toto vyrovnanie môže evidovať iba zakladateľ skupiny.';
  end if;

  if v_revision::text is distinct from p_expected_revision then
    raise exception 'Prehľad sa zmenil. Obnov skupiny a skontroluj sumu.';
  end if;

  if not exists (
    select 1
    from public.group_members
    where group_id = p_group_id
      and left_at is not null
      and user_id in (p_debtor_id, p_creditor_id)
  ) then
    raise exception 'Táto funkcia slúži na vyrovnanie s bývalým členom.';
  end if;

  select balance_cents into v_amount
  from private.group_balances(p_group_id, p_creditor_id)
  where other_id = p_debtor_id;

  if v_amount is null or v_amount <= 0 then
    raise exception 'Táto pohľadávka už neexistuje. Obnov skupiny.';
  end if;

  insert into private.settlements as s(
    group_id, user_low, user_high, confirmed_cents
  )
  values (
    p_group_id,
    least(p_debtor_id, p_creditor_id),
    greatest(p_debtor_id, p_creditor_id),
    case
      when p_creditor_id < p_debtor_id then v_amount
      else -v_amount
    end
  )
  on conflict (group_id, user_low, user_high) do update
  set confirmed_cents = s.confirmed_cents + excluded.confirmed_cents;

  delete from private.payment_reports
  where group_id = p_group_id;

  update public.groups
  set revision = revision + 1
  where id = p_group_id;

  return private.group_info(p_group_id);
end;
$$;

revoke all on function
  public.get_my_groups(),
  public.create_group(text, text),
  public.join_group_details(text),
  public.remove_group_member(uuid, uuid),
  public.confirm_former_member_settlement(uuid, uuid, uuid, text)
from public, anon, authenticated;

grant execute on function
  public.get_my_groups(),
  public.create_group(text, text),
  public.join_group_details(text),
  public.remove_group_member(uuid, uuid),
  public.confirm_former_member_settlement(uuid, uuid, uuid, text)
to authenticated;

notify pgrst, 'reload schema';

commit;