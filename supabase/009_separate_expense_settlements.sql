begin;

do $$
begin
  if exists (select 1 from private.settlements) then
    raise exception 'Databáza obsahuje staré potvrdené platby. Migrácia sa zastavila bez zmien; ich históriu treba najprv previesť.';
  end if;
end;
$$;

create table private.expense_settlements (
  expense_id uuid not null references public.expenses(id),
  group_id uuid not null references public.groups(id) on delete cascade,
  debtor_id uuid not null,
  creditor_id uuid not null,
  amount_cents integer not null check (amount_cents > 0),
  reported_at timestamptz,
  reported_by uuid references auth.users(id),
  confirmed_at timestamptz,
  confirmed_by uuid references auth.users(id),
  primary key (expense_id, debtor_id),
  check (debtor_id <> creditor_id),
  check ((reported_at is null) = (reported_by is null)),
  check ((confirmed_at is null) = (confirmed_by is null)),
  check (reported_at is not null or confirmed_at is not null),
  foreign key (group_id, debtor_id)
    references public.group_members(group_id, user_id),
  foreign key (group_id, creditor_id)
    references public.group_members(group_id, user_id)
);

alter table private.expense_settlements enable row level security;

revoke all on private.expense_settlements
from public, anon, authenticated;

create function private.expense_obligations(p_group_id uuid)
returns table (
  expense_id uuid,
  debtor_id uuid,
  creditor_id uuid,
  amount_cents integer,
  title text,
  description text,
  expense_amount_cents integer,
  created_at timestamptz,
  receipt_path text
)
language sql
stable
set search_path = ''
as $$
  select
    e.id,
    part.user_id,
    e.paid_by,
    share.cents::integer,
    e.title,
    e.description,
    e.amount_cents,
    e.created_at,
    e.receipt_path
  from public.expenses e
  cross join lateral unnest(e.participant_ids)
    with ordinality part(user_id, position)
  cross join lateral (
    select case
      when e.split_mode = 'custom'
        then (e.custom_shares ->> part.user_id::text)::bigint
      else
        e.amount_cents / cardinality(e.participant_ids)
        + case
            when part.position <= e.amount_cents % cardinality(e.participant_ids)
              then 1
            else 0
          end
    end as cents
  ) share
  where e.group_id = p_group_id
    and part.user_id <> e.paid_by
    and share.cents > 0;
$$;

revoke all on function private.expense_obligations(uuid)
from public, anon, authenticated;

create function private.guard_expense_settlements()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_financial boolean;
begin
  perform 1
  from public.groups
  where id = old.group_id
  for update;

  if tg_op = 'DELETE' then
    v_financial := true;
  else
    v_financial :=
      row(
        new.group_id,
        new.amount_cents,
        new.paid_by,
        new.participant_ids,
        new.split_mode,
        new.custom_shares
      )
      is distinct from
      row(
        old.group_id,
        old.amount_cents,
        old.paid_by,
        old.participant_ids,
        old.split_mode,
        old.custom_shares
      );
  end if;

  if v_financial then
    if exists (
      select 1
      from private.expense_settlements
      where expense_id = old.id
        and confirmed_at is not null
    ) then
      raise exception 'Výdavok má potvrdenú platbu. Môžeš meniť názov, popis a bloček, ale nie sumy, účastníkov ani výdavok vymazať.';
    end if;

    delete from private.expense_settlements
    where expense_id = old.id
      and confirmed_at is null;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;

  return new;
end;
$$;

revoke all on function private.guard_expense_settlements()
from public, anon, authenticated;

create trigger protect_expense_settlements
before update or delete on public.expenses
for each row execute function private.guard_expense_settlements();

create function private.log_expense_settlement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text;
  v_to text;
  v_title text;
  v_currency text;
begin
  select display_name into v_from
  from public.group_members
  where group_id = new.group_id
    and user_id = new.debtor_id;

  select display_name into v_to
  from public.group_members
  where group_id = new.group_id
    and user_id = new.creditor_id;

  select title into v_title
  from public.expenses
  where id = new.expense_id;

  select currency into v_currency
  from public.groups
  where id = new.group_id;

  if new.confirmed_at is not null
     and (tg_op = 'INSERT' or old.confirmed_at is null) then
    insert into private.group_activity(group_id, actor_id, message)
    values (
      new.group_id,
      new.confirmed_by,
      format(
        'Potvrdená platba: %s → %s (%s %s), výdavok „%s“.',
        v_from,
        v_to,
        (new.amount_cents::numeric / 100)::numeric(20,2),
        v_currency,
        v_title
      )
    );
  elsif new.confirmed_at is null
        and (
          tg_op = 'INSERT'
          or old.reported_at is distinct from new.reported_at
        ) then
    insert into private.group_activity(group_id, actor_id, message)
    values (
      new.group_id,
      new.reported_by,
      format(
        'Oznámená platba: %s → %s (%s %s), výdavok „%s“.',
        v_from,
        v_to,
        (new.amount_cents::numeric / 100)::numeric(20,2),
        v_currency,
        v_title
      )
    );
  end if;

  return new;
end;
$$;

revoke all on function private.log_expense_settlement()
from public, anon, authenticated;

create trigger expense_settlement_activity
after insert or update on private.expense_settlements
for each row execute function private.log_expense_settlement();

create function public.get_group_expense_settlements(p_group_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  return (
    with obligations as (
      select
        q.*,
        p.reported_at,
        p.confirmed_at,
        case
          when q.creditor_id = v_user then q.debtor_id
          else q.creditor_id
        end as other_id
      from private.expense_obligations(p_group_id) q
      left join private.expense_settlements p
        on p.expense_id = q.expense_id
        and p.debtor_id = q.debtor_id
      where v_user in (q.debtor_id, q.creditor_id)
    ),
    member_data as (
      select
        o.other_id,
        coalesce(
          sum(o.amount_cents) filter (
            where o.creditor_id = v_user
              and o.confirmed_at is null
          ),
          0
        ) as receivable_cents,
        coalesce(
          sum(o.amount_cents) filter (
            where o.debtor_id = v_user
              and o.confirmed_at is null
          ),
          0
        ) as payable_cents,
        jsonb_agg(
          jsonb_build_object(
            'id', o.expense_id,
            'title', o.title,
            'description', o.description,
            'created_at', o.created_at,
            'expense_amount_cents', o.expense_amount_cents,
            'amount_cents', o.amount_cents,
            'receipt_path', o.receipt_path,
            'debtor_id', o.debtor_id,
            'creditor_id', o.creditor_id,
            'direction',
              case
                when o.creditor_id = v_user then 'receivable'
                else 'payable'
              end,
            'payment_reported', o.reported_at is not null,
            'paid', o.confirmed_at is not null,
            'confirmed_at', o.confirmed_at
          )
          order by o.created_at desc, o.expense_id
        ) as transactions
      from obligations o
      group by o.other_id
    )
    select jsonb_build_object(
      'revision', g.revision::text,
      'members', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'user_id', m.user_id,
            'display_name', m.display_name,
            'is_active', m.left_at is null,
            'receivable_cents', d.receivable_cents,
            'payable_cents', d.payable_cents,
            'transactions', d.transactions
          )
          order by m.display_name, m.user_id
        )
        from member_data d
        join public.group_members m
          on m.group_id = g.id
          and m.user_id = d.other_id
      ), '[]'::jsonb)
    )
    from public.groups g
    where g.id = p_group_id
  );
end;
$$;

create function public.mark_expense_settlement_paid(
  p_group_id uuid,
  p_expense_id uuid,
  p_expected_revision text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_revision bigint;
  q record;
begin
  select revision into v_revision
  from public.groups
  where id = p_group_id
  for update;

  if not found
     or v_user is null
     or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  select * into q
  from private.expense_obligations(p_group_id)
  where expense_id = p_expense_id
    and debtor_id = v_user;

  if not found then
    raise exception 'Tento dlh neexistuje alebo nie si jeho dlžníkom.';
  end if;

  if exists (
    select 1
    from private.expense_settlements
    where expense_id = p_expense_id
      and debtor_id = v_user
      and (
        reported_at is not null
        or confirmed_at is not null
      )
  ) then
    return;
  end if;

  if v_revision::text is distinct from p_expected_revision then
    raise exception 'Výdavky sa zmenili. Obnov prehľad.';
  end if;

  insert into private.expense_settlements(
    expense_id,
    group_id,
    debtor_id,
    creditor_id,
    amount_cents,
    reported_at,
    reported_by
  )
  values (
    p_expense_id,
    p_group_id,
    v_user,
    q.creditor_id,
    q.amount_cents,
    now(),
    v_user
  );

  update public.groups
  set revision = revision + 1
  where id = p_group_id;
end;
$$;

create function public.confirm_expense_settlement(
  p_group_id uuid,
  p_expense_id uuid,
  p_debtor_id uuid,
  p_expected_revision text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_owner uuid;
  v_revision bigint;
  v_admin boolean;
  q record;
  p private.expense_settlements%rowtype;
begin
  select owner_id, revision into v_owner, v_revision
  from public.groups
  where id = p_group_id
  for update;

  if not found
     or v_user is null
     or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  select * into q
  from private.expense_obligations(p_group_id)
  where expense_id = p_expense_id
    and debtor_id = p_debtor_id;

  if not found then
    raise exception 'Tento dlh už neexistuje. Obnov prehľad.';
  end if;

  v_admin :=
    v_user = v_owner
    and exists (
      select 1
      from public.group_members
      where group_id = p_group_id
        and left_at is not null
        and user_id in (q.debtor_id, q.creditor_id)
    );

  if v_user <> q.creditor_id and not v_admin then
    raise exception 'Prijatie potvrdzuje príjemca; vyrovnanie s bývalým členom môže evidovať správca.';
  end if;

  select * into p
  from private.expense_settlements
  where expense_id = p_expense_id
    and debtor_id = p_debtor_id;

  if p.confirmed_at is not null then
    return;
  end if;

  if v_revision::text is distinct from p_expected_revision then
    raise exception 'Výdavky sa zmenili. Obnov prehľad.';
  end if;

  if not v_admin
     and (
       p.reported_at is null
       or p.amount_cents is distinct from q.amount_cents
     ) then
    raise exception 'Dlžník musí najprv označiť túto platbu ako zaplatenú.';
  end if;

  insert into private.expense_settlements(
    expense_id,
    group_id,
    debtor_id,
    creditor_id,
    amount_cents,
    confirmed_at,
    confirmed_by
  )
  values (
    p_expense_id,
    p_group_id,
    q.debtor_id,
    q.creditor_id,
    q.amount_cents,
    now(),
    v_user
  )
  on conflict (expense_id, debtor_id) do update
  set confirmed_at = excluded.confirmed_at,
      confirmed_by = excluded.confirmed_by;

  update public.groups
  set revision = revision + 1
  where id = p_group_id;
end;
$$;

create or replace function private.group_info(p_group_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with unpaid as materialized (
    select q.*
    from private.expense_obligations(p_group_id) q
    left join private.expense_settlements p
      on p.expense_id = q.expense_id
      and p.debtor_id = q.debtor_id
    where p.confirmed_at is null
  )
  select to_jsonb(g) || jsonb_build_object(
    'revision', g.revision::text,
    'members', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'userId', m.user_id,
          'displayName', m.display_name,
          'isActive', m.left_at is null,
          'removed', m.removed_by is not null,
          'leftAt', m.left_at,
          'owedCents', coalesce((
            select sum(amount_cents)
            from unpaid
            where debtor_id = m.user_id
          ), 0),
          'receivableCents', coalesce((
            select sum(amount_cents)
            from unpaid
            where creditor_id = m.user_id
          ), 0),
          'balances', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'otherId', b.other_id,
                'otherName', other.display_name,
                'cents', b.cents
              )
              order by other.display_name, b.cents
            )
            from (
              select
                debtor_id as other_id,
                sum(amount_cents)::bigint as cents
              from unpaid
              where creditor_id = m.user_id
              group by debtor_id

              union all

              select
                creditor_id,
                -sum(amount_cents)::bigint
              from unpaid
              where debtor_id = m.user_id
              group by creditor_id
            ) b
            join public.group_members other
              on other.group_id = g.id
              and other.user_id = b.other_id
          ), '[]'::jsonb)
        )
        order by (m.left_at is not null), m.joined_at, m.user_id
      )
      from public.group_members m
      where m.group_id = g.id
    ), '[]'::jsonb),
    'activities', coalesce((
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
    ), '[]'::jsonb)
  )
  from public.groups g
  where g.id = p_group_id
    and private.is_group_member(g.id);
$$;

create or replace function public.leave_group(p_group_id uuid)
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

  if exists (
    select 1
    from private.expense_obligations(p_group_id) q
    left join private.expense_settlements p
      on p.expense_id = q.expense_id
      and p.debtor_id = q.debtor_id
    where p.confirmed_at is null
  ) then
    raise exception 'Skupinu možno opustiť až po uhradení všetkých dlhov v oboch smeroch.';
  end if;

  update public.group_members
  set left_at = now()
  where group_id = p_group_id
    and user_id = auth.uid();

  update public.groups
  set revision = revision + 1
  where id = p_group_id;
end;
$$;

create or replace function public.remove_group_member(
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
  v_name text;
  v_currency text;
  v_owed bigint;
  v_receivable bigint;
begin
  select owner_id, currency into v_owner, v_currency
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
    coalesce(
      sum(q.amount_cents) filter (where q.debtor_id = p_user_id),
      0
    ),
    coalesce(
      sum(q.amount_cents) filter (where q.creditor_id = p_user_id),
      0
    )
  into v_owed, v_receivable
  from private.expense_obligations(p_group_id) q
  left join private.expense_settlements p
    on p.expense_id = q.expense_id
    and p.debtor_id = q.debtor_id
  where p.confirmed_at is null;

  update public.group_members
  set left_at = now(),
      removed_by = auth.uid()
  where group_id = p_group_id
    and user_id = p_user_id;

  update public.groups
  set invite_code = upper(
        substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)
      ),
      revision = revision + 1
  where id = p_group_id;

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

create or replace function public.confirm_former_member_settlement(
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
  v_count integer;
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
    raise exception 'Prehľad sa zmenil. Obnov skupiny.';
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

  insert into private.expense_settlements(
    expense_id,
    group_id,
    debtor_id,
    creditor_id,
    amount_cents,
    confirmed_at,
    confirmed_by
  )
  select
    q.expense_id,
    p_group_id,
    q.debtor_id,
    q.creditor_id,
    q.amount_cents,
    now(),
    auth.uid()
  from private.expense_obligations(p_group_id) q
  left join private.expense_settlements p
    on p.expense_id = q.expense_id
    and p.debtor_id = q.debtor_id
  where q.debtor_id = p_debtor_id
    and q.creditor_id = p_creditor_id
    and p.confirmed_at is null
  on conflict (expense_id, debtor_id) do update
  set confirmed_at = excluded.confirmed_at,
      confirmed_by = excluded.confirmed_by;

  get diagnostics v_count = row_count;

  if v_count = 0 then
    raise exception 'V tomto smere nie je žiadny neuhradený dlh.';
  end if;

  update public.groups
  set revision = revision + 1
  where id = p_group_id;

  return private.group_info(p_group_id);
end;
$$;

create or replace function public.mark_group_settlement_paid(
  p_group_id uuid,
  p_creditor_id uuid,
  p_expected_revision text
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Obnov aplikáciu. Platby sa teraz potvrdzujú pri jednotlivých výdavkoch.';
end;
$$;

create or replace function public.confirm_group_settlement(
  p_group_id uuid,
  p_debtor_id uuid,
  p_expected_revision text
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Obnov aplikáciu. Platby sa teraz potvrdzujú pri jednotlivých výdavkoch.';
end;
$$;

create or replace function public.get_group_settlements(p_group_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  raise exception 'Obnov aplikáciu pre samostatné dlhy bez odpočítavania.';
end;
$$;

create or replace function public.get_group_settlements_with_payment_reports(
  p_group_id uuid
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  raise exception 'Obnov aplikáciu pre samostatné dlhy bez odpočítavania.';
end;
$$;

revoke all on function
  public.get_group_expense_settlements(uuid),
  public.mark_expense_settlement_paid(uuid, uuid, text),
  public.confirm_expense_settlement(uuid, uuid, uuid, text),
  public.leave_group(uuid),
  public.remove_group_member(uuid, uuid),
  public.confirm_former_member_settlement(uuid, uuid, uuid, text)
from public, anon, authenticated;

grant execute on function
  public.get_group_expense_settlements(uuid),
  public.mark_expense_settlement_paid(uuid, uuid, text),
  public.confirm_expense_settlement(uuid, uuid, uuid, text),
  public.leave_group(uuid),
  public.remove_group_member(uuid, uuid),
  public.confirm_former_member_settlement(uuid, uuid, uuid, text)
to authenticated;

revoke all on function private.group_info(uuid)
from public, anon, authenticated;

grant execute on function private.group_info(uuid)
to authenticated;

delete from private.payment_reports;

update public.groups
set revision = revision + 1;

notify pgrst, 'reload schema';

commit;