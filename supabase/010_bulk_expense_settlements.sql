begin;

create function public.bulk_expense_settlements(
  p_group_id uuid,
  p_member_id uuid,
  p_action text,
  p_expected_revision text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_revision bigint;
  v_count integer;
begin
  if v_user is null or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  select g.revision into v_revision
  from public.groups g
  where g.id = p_group_id
  for update;

  if not found or not private.is_group_member(p_group_id) then
    raise exception 'Do tejto skupiny nemáš prístup.';
  end if;

  if v_revision::text is distinct from p_expected_revision then
    raise exception 'Výdavky sa zmenili. Obnov prehľad.';
  end if;

  if p_action = 'report' then
    insert into private.expense_settlements (
      expense_id, group_id, debtor_id, creditor_id,
      amount_cents, reported_at, reported_by
    )
    select
      q.expense_id, p_group_id, q.debtor_id, q.creditor_id,
      q.amount_cents, now(), v_user
    from private.expense_obligations(p_group_id) q
    where q.debtor_id = v_user
      and q.creditor_id = p_member_id
    on conflict (expense_id, debtor_id) do nothing;

  elsif p_action = 'confirm' then
    update private.expense_settlements s
    set confirmed_at = now(),
        confirmed_by = v_user
    from private.expense_obligations(p_group_id) q
    where s.group_id = p_group_id
      and s.expense_id = q.expense_id
      and s.debtor_id = q.debtor_id
      and s.creditor_id = q.creditor_id
      and s.amount_cents = q.amount_cents
      and q.debtor_id = p_member_id
      and q.creditor_id = v_user
      and s.reported_at is not null
      and s.confirmed_at is null;

  else
    raise exception 'Neplatná hromadná akcia.';
  end if;

  get diagnostics v_count = row_count;

  if v_count > 0 then
    update public.groups
    set revision = revision + 1
    where id = p_group_id;
  end if;

  return v_count;
end;
$$;

revoke all on function public.bulk_expense_settlements(uuid, uuid, text, text)
from public, anon, authenticated;

grant execute on function public.bulk_expense_settlements(uuid, uuid, text, text)
to authenticated;

commit;