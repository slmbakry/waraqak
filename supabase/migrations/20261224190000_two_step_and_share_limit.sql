-- Two-step verification for admins, and a request limit on share links.
-- "create or replace" and new objects only: nothing is dropped.
-- Apply BEFORE deploying the site and the share function that use it.

-- 1. An admin who has a verified second factor counts as an admin only in a
--    session that passed it (aal2). An admin without one works as before, so
--    applying this locks nobody out.
create or replace function public.second_step_ok() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (select 1 from auth.mfa_factors f where f.user_id = auth.uid() and f.status = 'verified')
$$;
revoke all on function public.second_step_ok() from public, anon, authenticated;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
     and public.second_step_ok()
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles
   where id = auth.uid() and (role is distinct from 'admin' or public.second_step_ok())
$$;

-- This one read the role directly; it now goes through is_admin() like the rest.
create or replace function public.can_see_request(rid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.requests r
    where r.id = rid and (
      r.owner_id = auth.uid()
      or (r.office_id is not null and r.office_id = (select office_id from public.profiles where id = auth.uid()))
      or public.is_admin()
    )
  )
$$;

-- 2. Counter behind the public "share" function. Keys are hashes, never raw
--    addresses, and rows are removed after a day.
create table if not exists public.share_hits (
  key text primary key,
  window_start timestamptz not null default now(),
  hits integer not null default 1
);
create index if not exists share_hits_window on public.share_hits (window_start);
alter table public.share_hits enable row level security;
revoke all on public.share_hits from public, anon, authenticated;

create or replace function public.share_allow(p_key text, p_max integer, p_seconds integer) returns boolean
language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.share_hits where key in (
    select key from public.share_hits where window_start < now() - interval '1 day' limit 200 for update skip locked);
  insert into public.share_hits as h (key) values (p_key)
  on conflict (key) do update set
    hits = case when h.window_start < now() - make_interval(secs => p_seconds) then 1 else h.hits + 1 end,
    window_start = case when h.window_start < now() - make_interval(secs => p_seconds) then now() else h.window_start end
  returning hits into n;
  return n <= p_max;
end $$;
revoke all on function public.share_allow(text, integer, integer) from public, anon, authenticated;
grant execute on function public.share_allow(text, integer, integer) to service_role;
