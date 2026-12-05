-- Run once in Supabase: SQL Editor > New query > paste > Run.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  credits int not null default 3,          -- free scans for new users
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
-- Users may read their own row. Nobody can change credits from the browser.
create policy "read own profile" on public.profiles for select using (auth.uid() = id);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin insert into public.profiles (id) values (new.id); return new; end; $$;
create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- Atomic: takes one credit, returns remaining credits, or NULL if none left.
create function public.consume_credit(uid uuid) returns int
language sql security definer set search_path = public as $$
  update public.profiles set credits = credits - 1 where id = uid and credits > 0 returning credits;
$$;
create function public.refund_credit(uid uuid) returns void
language sql security definer set search_path = public as $$
  update public.profiles set credits = credits + 1 where id = uid;
$$;
revoke execute on function public.consume_credit(uuid) from public, anon, authenticated;
revoke execute on function public.refund_credit(uuid) from public, anon, authenticated;
-- The server (secret key = service_role) must be allowed to use them.
grant select, insert, update on public.profiles to service_role;
grant select on public.profiles to authenticated;
grant execute on function public.consume_credit(uuid) to service_role;
grant execute on function public.refund_credit(uuid) to service_role;
