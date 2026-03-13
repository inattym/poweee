begin;

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

drop view if exists public.traffic_anomalies;
create table if not exists public.traffic_anomalies (
  origin_bucket text not null,
  resort_name text not null,
  duration_minutes integer not null,
  congestion_ratio numeric not null,
  sampled_at timestamptz not null,
  canyon_status text not null,
  created_at timestamptz not null default now(),
  primary key (origin_bucket, resort_name, sampled_at)
);

create index if not exists traffic_anomalies_sampled_at_idx
  on public.traffic_anomalies (sampled_at desc);

drop view if exists public.early_traffic_build;
create table if not exists public.early_traffic_build (
  origin_bucket text not null,
  resort_name text not null,
  avg_ratio numeric not null,
  samples integer not null,
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (origin_bucket, resort_name)
);

create index if not exists early_traffic_build_last_seen_idx
  on public.early_traffic_build (last_seen desc);

alter table public.admin_users enable row level security;
alter table public.saved_origins enable row level security;
alter table public.route_baseline_metrics enable row level security;
alter table public.route_samples enable row level security;
alter table public.sampler_runs enable row level security;
alter table public.curation_runs enable row level security;
alter table public.traffic_anomalies enable row level security;
alter table public.early_traffic_build enable row level security;

drop policy if exists "admin_users_self_select" on public.admin_users;
create policy "admin_users_self_select"
on public.admin_users
for select
to authenticated
using (user_id = auth.uid());

drop policy if exists "saved_origins_self_select" on public.saved_origins;
create policy "saved_origins_self_select"
on public.saved_origins
for select
to authenticated
using (user_id = auth.uid());

drop policy if exists "saved_origins_self_insert" on public.saved_origins;
create policy "saved_origins_self_insert"
on public.saved_origins
for insert
to authenticated
with check (user_id = auth.uid());

drop policy if exists "saved_origins_self_update" on public.saved_origins;
create policy "saved_origins_self_update"
on public.saved_origins
for update
to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists "saved_origins_admin_select" on public.saved_origins;
create policy "saved_origins_admin_select"
on public.saved_origins
for select
to authenticated
using (
  exists (
    select 1
    from public.admin_users admin_user
    where admin_user.user_id = auth.uid()
  )
);

drop policy if exists "route_baseline_metrics_public_select" on public.route_baseline_metrics;
create policy "route_baseline_metrics_public_select"
on public.route_baseline_metrics
for select
to anon, authenticated
using (true);

drop view if exists public.route_baselines;
create view public.route_baselines as
select
  origin_bucket,
  resort_name,
  baseline_duration_minutes as baseline_minutes,
  sample_count,
  last_updated
from public.route_baseline_metrics;

grant select on public.route_baselines to anon, authenticated;

drop policy if exists "route_samples_admin_select" on public.route_samples;
create policy "route_samples_admin_select"
on public.route_samples
for select
to authenticated
using (
  exists (
    select 1
    from public.admin_users admin_user
    where admin_user.user_id = auth.uid()
  )
);

drop policy if exists "sampler_runs_admin_select" on public.sampler_runs;
create policy "sampler_runs_admin_select"
on public.sampler_runs
for select
to authenticated
using (
  exists (
    select 1
    from public.admin_users admin_user
    where admin_user.user_id = auth.uid()
  )
);

drop policy if exists "curation_runs_admin_select" on public.curation_runs;
create policy "curation_runs_admin_select"
on public.curation_runs
for select
to authenticated
using (
  exists (
    select 1
    from public.admin_users admin_user
    where admin_user.user_id = auth.uid()
  )
);

drop policy if exists "traffic_anomalies_admin_select" on public.traffic_anomalies;
create policy "traffic_anomalies_admin_select"
on public.traffic_anomalies
for select
to authenticated
using (
  exists (
    select 1
    from public.admin_users admin_user
    where admin_user.user_id = auth.uid()
  )
);

drop policy if exists "early_traffic_build_admin_select" on public.early_traffic_build;
create policy "early_traffic_build_admin_select"
on public.early_traffic_build
for select
to authenticated
using (
  exists (
    select 1
    from public.admin_users admin_user
    where admin_user.user_id = auth.uid()
  )
);

commit;

-- After applying this migration:
-- 1. Set SUPABASE_SERVICE_ROLE_KEY for backend routes and cron jobs.
-- 2. Insert at least one admin user:
--    insert into public.admin_users (user_id) values ('<your-user-uuid>')
--    on conflict (user_id) do nothing;
