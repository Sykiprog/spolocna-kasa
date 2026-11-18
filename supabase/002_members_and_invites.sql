begin;

-- Každá skupina dostane vlastný pozývací kód.
alter table public.groups
  add column invite_code text not null
    default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  add column revision bigint not null default 0;

create unique index groups_invite_code_idx
  on public.groups(invite_code);

-- Členovia skupín.
create table public.group_members (
  group_id uuid not null
    references public.groups(id) on delete cascade,

  user_id uuid not null
    references auth.users(id),

  display_name text not null
    check (char_length(btrim(display_name)) between 1 and 40),

  joined_at timestamptz not null default now(),

  primary key (group_id, user_id)
);

create index group_members_user_id_idx
  on public.group_members(user_id);

-- Doplníme zakladateľov aj do už existujúcich skupín.
insert into public.group_members (
  group_id,
  user_id,
  display_name
)
select
  g.id,
  g.owner_id,
  coalesce(
    nullif(left(btrim(u.raw_user_meta_data ->> 'display_name'), 40), ''),
    'Člen'
  )
from public.groups g
join auth.users u on u.id = g.owner_id
on conflict (group_id, user_id) do nothing;

-- Súkromná pomocná funkcia na kontrolu členstva.
create schema if not exists private;

create function private.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members m
    where m.group_id = p_group_id
      and m.user_id = auth.uid()
  );
$$;

revoke all on function private.is_group_member(uuid)
  from public, anon, authenticated;

grant usage on schema private to authenticated;

grant execute on function private.is_group_member(uuid)
  to authenticated;

-- Členovia môžu čítať členstvo iba vo svojich skupinách.
alter table public.group_members enable row level security;

revoke all on public.group_members
  from public, anon, authenticated;

grant select on public.group_members to authenticated;

create policy group_members_select_member
on public.group_members
for select
to authenticated
using (private.is_group_member(group_id));

-- Skupinu môže čítať aj používateľ, ktorý sa do nej pridal.
create policy groups_select_member
on public.groups
for select
to authenticated
using (private.is_group_member(id));

-- Pri vytvorení skupiny automaticky pridáme jej zakladateľa.
create function private.add_group_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  select coalesce(
    nullif(left(btrim(u.raw_user_meta_data ->> 'display_name'), 40), ''),
    'Člen'
  )
  into v_name
  from auth.users u
  where u.id = new.owner_id;

  insert into public.group_members (
    group_id,
    user_id,
    display_name
  )
  values (
    new.id,
    new.owner_id,
    coalesce(v_name, 'Člen')
  );

  return new;
end;
$$;

revoke all on function private.add_group_owner()
  from public, anon, authenticated;

create trigger groups_add_owner_member
after insert on public.groups
for each row
execute function private.add_group_owner();

-- Pripojenie prihláseného používateľa pomocou kódu.
create function public.join_group(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_group_id uuid;
  v_name text;
begin
  if v_user_id is null then
    raise exception 'Najprv sa prihlás.';
  end if;

  if p_code is null
    or upper(btrim(p_code)) !~ '^[0-9A-F]{12}$'
  then
    raise exception 'Pozývací kód nie je platný.';
  end if;

  select g.id
  into v_group_id
  from public.groups g
  where g.invite_code = upper(btrim(p_code))
  for update;

  if v_group_id is null then
    raise exception 'Pozývací kód nie je platný.';
  end if;

  -- Opakované zadanie rovnakého kódu nevytvorí duplicitu.
  if exists (
    select 1
    from public.group_members m
    where m.group_id = v_group_id
      and m.user_id = v_user_id
  ) then
    return v_group_id;
  end if;

  if (
    select count(*)
    from public.group_members m
    where m.group_id = v_group_id
  ) >= 50 then
    raise exception 'Skupina môže mať najviac 50 členov.';
  end if;

  select coalesce(
    nullif(left(btrim(u.raw_user_meta_data ->> 'display_name'), 40), ''),
    'Člen'
  )
  into v_name
  from auth.users u
  where u.id = v_user_id;

  insert into public.group_members (
    group_id,
    user_id,
    display_name
  )
  values (
    v_group_id,
    v_user_id,
    coalesce(v_name, 'Člen')
  );

  update public.groups
  set revision = revision + 1
  where id = v_group_id;

  return v_group_id;
end;
$$;

revoke all on function public.join_group(text)
  from public, anon, authenticated;

grant execute on function public.join_group(text)
  to authenticated;

commit;