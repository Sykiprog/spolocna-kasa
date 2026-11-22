begin;

-- Každý řádek je podíl na výdaji.
create function private.group_settlement_movements(p_group_id uuid, p_user_id uuid)
returns table (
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
      e.amount_cents / cardinality(e.participant_ids)
        + case when p.position <= e.amount_cents % cardinality(e.participant_ids)
               then 1 else 0 end as share_cents
    from public.expenses e
    cross join lateral unnest(e.participant_ids) with ordinality as p(user_id, position)
    where e.group_id = p_group_id
      and e.paid_by <> p.user_id
      and (e.paid_by = p_user_id or p.user_id = p_user_id)
  )
  select participant_id, share_cents::bigint, id, title, created_at
  from shares where paid_by = p_user_id and share_cents > 0
  union all
  select paid_by, -share_cents::bigint, id, title, created_at
  from shares where participant_id = p_user_id and share_cents > 0
  union all
  select
    case when user_low = p_user_id then user_high else user_low end,
    case when user_low = p_user_id then -confirmed_cents else confirmed_cents end,
    null::uuid, null::text, null::timestamptz
  from private.settlements
  where group_id = p_group_id
    and p_user_id in (user_low, user_high);
$$;

revoke all on function private.group_settlement_movements(uuid, uuid)
  from public, anon, authenticated;

create or replace function private.group_balances(p_group_id uuid, p_user_id uuid)
returns table (other_id uuid, balance_cents bigint)
language sql
stable
set search_path = ''
as $$
  select movement.other_id, sum(movement.cents)::bigint
  from private.group_settlement_movements(p_group_id, p_user_id) movement
  group by movement.other_id;
$$;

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
  if v_user_id is null or not private.is_group_member(p_group_id) then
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
              'created_at', movement.created_at,
              'amount_cents', movement.cents
            )
            order by movement.created_at desc, movement.expense_id
          ) filter (where movement.expense_id is not null),
          '[]'::jsonb
        ) as transactions
      from private.group_settlement_movements(p_group_id, v_user_id) movement
      group by movement.other_id
    )
    select jsonb_build_object(
      'revision', g.revision::text,
      'balances', coalesce((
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
          on m.group_id = p_group_id and m.user_id = b.other_id
      ), '[]'::jsonb)
    )
    from public.groups g
    where g.id = p_group_id
  );
end;
$$;

notify pgrst, 'reload schema';

commit;
