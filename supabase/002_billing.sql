-- Billing (Stripe). Run once in Supabase after schema.sql: SQL Editor > New query > paste > Run.

alter table public.profiles
  add column stripe_customer_id text unique,
  add column plan text not null default 'free',     -- free | starter | pro
  add column plan_status text,                       -- Stripe subscription status
  add column plan_renews_at timestamptz;

-- Every processed Stripe event, so a retried webhook never adds credits twice.
create table public.stripe_events (
  id text primary key,
  type text not null,
  created_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security; -- no policies: server only

-- Adds credits once per Stripe event. Returns new balance, or NULL if the event was already processed.
create function public.grant_credits(uid uuid, amount int, event_id text, event_type text) returns int
language plpgsql security definer set search_path = public as $$
declare left_now int;
begin
  insert into stripe_events (id, type) values (event_id, event_type) on conflict do nothing;
  if not found then return null; end if;
  update profiles set credits = credits + amount where id = uid returning credits into left_now;
  if left_now is null then raise exception 'no profile for user %', uid; end if; -- rolls back, Stripe retries
  return left_now;
end; $$;

revoke execute on function public.grant_credits(uuid, int, text, text) from public, anon, authenticated;
grant execute on function public.grant_credits(uuid, int, text, text) to service_role;
grant select, insert on public.stripe_events to service_role;
