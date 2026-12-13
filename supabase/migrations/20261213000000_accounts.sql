-- ============================================================
-- Accounts and saved projects (PRODUCT-PLAN.md §7.1, Phase 2).
--
--   profiles   one row per user, created by a trigger at sign-up
--   projects   saved cases; case_json is exactly what case.js saves and loads
--   ai_usage   per-user daily AI counter (written only by the Phase 3 Edge Function)
--
-- Row Level Security is on for every table: a signed-in user reaches only
-- their own rows, and the anonymous role reaches nothing. Deleting a user
-- removes everything of theirs through ON DELETE CASCADE.
-- supabase/tests/rls.js checks all of this against a local stack.
-- ============================================================

-- ---------- profiles ----------
create table public.profiles (
  id              uuid primary key references auth.users on delete cascade,
  display_name    text check (char_length(display_name) <= 80),
  role            text check (role in ('student', 'instructor', 'researcher', 'other')),
  age_confirmed   boolean not null default false,   -- the user confirmed they are 18+ at sign-up
  training_opt_in boolean not null default false,   -- OFF unless the user turns it on (§9)
  plan            text not null default 'free' check (plan in ('free', 'pro')),
  created_at      timestamptz not null default now()
);

alter table public.profiles enable row level security;

create policy "profiles: read own" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "profiles: update own" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Users may edit only these columns. plan (billing) and age_confirmed (set at sign-up) stay server-side.
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, role, training_opt_in) on public.profiles to authenticated;

-- Create the profile when the auth user is created. The sign-up form sends
-- { age_confirmed: true } as user metadata (login.html).
create function public.handle_new_user() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, age_confirmed)
  values (new.id, coalesce((new.raw_user_meta_data ->> 'age_confirmed')::boolean, false));
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- projects ----------
create table public.projects (
  id         uuid primary key default gen_random_uuid(),
  owner      uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null check (char_length(name) between 1 and 200),
  workspace  text not null check (workspace in ('shocktube', 'nozzle', 'facility', 'verify', '2d')),
  case_json  jsonb not null check (jsonb_typeof(case_json) = 'object' and octet_length(case_json::text) <= 200000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index projects_owner_updated on public.projects (owner, updated_at desc);

alter table public.projects enable row level security;

create policy "projects: read own" on public.projects
  for select to authenticated using (owner = (select auth.uid()));
create policy "projects: insert own" on public.projects
  for insert to authenticated with check (owner = (select auth.uid()));
create policy "projects: update own" on public.projects
  for update to authenticated using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "projects: delete own" on public.projects
  for delete to authenticated using (owner = (select auth.uid()));

revoke all on public.projects from anon, authenticated;
grant select, insert, delete on public.projects to authenticated;
grant update (name, case_json, workspace) on public.projects to authenticated;   -- not owner, id or timestamps

-- Keep updated_at honest.
create function public.touch_updated_at() returns trigger
  language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger projects_touch before update on public.projects
  for each row execute function public.touch_updated_at();

-- A per-user cap, so one account cannot fill the database.
create function public.enforce_project_quota() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare
  max_projects constant int := 500;
begin
  if (select count(*) from public.projects where owner = new.owner) >= max_projects then
    raise exception 'Project limit reached (% projects). Delete some to save more.', max_projects
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger projects_quota before insert on public.projects
  for each row execute function public.enforce_project_quota();

-- ---------- ai_usage ----------
create table public.ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day     date not null default current_date,
  count   int  not null default 0 check (count >= 0),
  primary key (user_id, day)
);

alter table public.ai_usage enable row level security;

-- Users can read their own counts. Only the Edge Function (service role, which bypasses RLS) writes.
create policy "ai_usage: read own" on public.ai_usage
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.ai_usage from anon, authenticated;
grant select on public.ai_usage to authenticated;

-- ---------- account deletion ----------
-- Deletes the caller's auth user; profiles, projects and ai_usage follow by cascade.
create function public.delete_my_account() returns void
  language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in.' using errcode = 'insufficient_privilege';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- The trigger functions are not meant to be called directly.
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.enforce_project_quota() from public, anon, authenticated;
