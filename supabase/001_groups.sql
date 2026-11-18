begin;

create table public.groups (
  id uuid primary key default gen_random_uuid(),

  name text not null
    check (char_length(btrim(name)) between 1 and 80),

  currency text not null
    check (currency in ('EUR', 'CZK')),

  owner_id uuid not null
    default auth.uid()
    references auth.users(id),

  created_at timestamptz not null default now()
);

create index groups_owner_created_idx
  on public.groups (owner_id, created_at desc);

alter table public.groups enable row level security;

revoke all on public.groups
  from public, anon, authenticated;

grant select on public.groups
  to authenticated;

grant insert (name, currency) on public.groups
  to authenticated;

create policy groups_select_owner
  on public.groups
  for select
  to authenticated
  using ((select auth.uid()) = owner_id);

create policy groups_insert_owner
  on public.groups
  for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

commit;