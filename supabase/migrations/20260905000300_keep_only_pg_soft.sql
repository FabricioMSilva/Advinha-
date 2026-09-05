delete from public.game_snapshots
where provider is null
   or lower(provider) not like '%pg%';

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
  where captured_at < now() - interval '48 hours'
     or provider is null
     or lower(provider) not like '%pg%';
$$;
