alter table public.game_snapshots
  add column if not exists history jsonb not null default '[]'::jsonb;

update public.game_snapshots
set history = jsonb_build_array(
  jsonb_build_object(
    'captured_at', captured_at,
    'data', to_char(captured_at at time zone 'America/Sao_Paulo', 'DD/MM/YYYY'),
    'intervalo', to_char(captured_at at time zone 'America/Sao_Paulo', 'HH24:MI'),
    'distribuicao', distribution,
    'minima', minimum_bet,
    'padrao', standard_bet,
    'maxima', maximum_bet,
    'ranking', ranking
  )
)
where history = '[]'::jsonb;

delete from public.game_snapshots older
using public.game_snapshots newer
where older.id < newer.id
  and older.source = newer.source
  and coalesce(older.provider, 'Outros') = coalesce(newer.provider, 'Outros')
  and older.game_name = newer.game_name;

update public.game_snapshots
set provider = 'Outros'
where provider is null;

alter table public.game_snapshots
  alter column provider set default 'Outros',
  alter column provider set not null;

create unique index if not exists game_snapshots_identity_idx
  on public.game_snapshots (source, provider, game_name);

create or replace function public.delete_old_game_snapshots()
returns void
language sql
security definer
set search_path = public
as $$
  update public.game_snapshots
  set history = coalesce(
    (
      select jsonb_agg(item order by (item->>'captured_at')::timestamptz)
      from jsonb_array_elements(history) as item
      where (item->>'captured_at')::timestamptz >= now() - interval '48 hours'
    ),
    '[]'::jsonb
  )
  where jsonb_typeof(history) = 'array';

  delete from public.game_snapshots
  where captured_at < now() - interval '48 hours';
$$;
