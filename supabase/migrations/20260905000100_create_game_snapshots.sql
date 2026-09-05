create table if not exists public.game_snapshots (
  id bigint generated always as identity primary key,
  captured_at timestamptz not null default now(),
  source text not null,
  provider text,
  game_name text not null,
  distribution numeric,
  minimum_bet numeric,
  standard_bet numeric,
  maximum_bet numeric,
  ranking integer,
  raw_data jsonb not null default '{}'::jsonb
);

create index if not exists game_snapshots_captured_at_idx
  on public.game_snapshots (captured_at desc);

create index if not exists game_snapshots_game_lookup_idx
  on public.game_snapshots (game_name, provider, captured_at desc);

alter table public.game_snapshots enable row level security;

create or replace function public.delete_old_game_snapshots()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.game_snapshots
  where captured_at < now() - interval '48 hours';
$$;

revoke all on function public.delete_old_game_snapshots() from public;
grant execute on function public.delete_old_game_snapshots() to service_role;

create extension if not exists pg_cron with schema pg_catalog;

select cron.unschedule(jobid)
from cron.job
where jobname = 'delete-game-snapshots-48h';

select cron.schedule(
  'delete-game-snapshots-48h',
  '*/15 * * * *',
  $$select public.delete_old_game_snapshots();$$
);
