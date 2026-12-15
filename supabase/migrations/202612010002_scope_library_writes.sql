-- Scope writes for PostgREST sessions that enforce a WHERE clause.
-- Replacing functions preserves existing grants and leaves stored data intact.
begin;

create or replace function public.seed_library() returns void language plpgsql security definer set search_path='' as $$
declare
  course_id uuid := '2f76fd0c-c72d-4c33-9ef7-42499044f100';
begin
  perform library_private.require_owner();
  perform library_private.lock_library();
  if (select seeded from library_private.settings) then return; end if;
  insert into library_private.folders(id,name) values(course_id,'Новый практический курс китайского языка') on conflict do nothing;
  insert into library_private.folders(id,name,parent_id)
  select ('2f76fd0c-c72d-4c33-9ef7-42499044f10'||n)::uuid,'Урок '||n,course_id from generate_series(1,8) n
  on conflict do nothing;
  update library_private.settings set seeded=true where singleton=true;
end
$$;

create or replace function public.save_settings(item jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
  perform library_private.require_owner();
  update library_private.settings set preferences=jsonb_build_object('reverse',item->'reverse','hidePinyin',item->'hidePinyin')
    where singleton=true;
end
$$;

create or replace function public.restore_library(snapshot jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
  perform library_private.require_owner();
  perform library_private.lock_library();
  if jsonb_typeof(snapshot->'folders') is distinct from 'array'
    or jsonb_typeof(snapshot->'cards') is distinct from 'array'
    or jsonb_typeof(snapshot->'links') is distinct from 'array'
    or jsonb_typeof(snapshot->'reviews') is distinct from 'array'
    or jsonb_typeof(snapshot->'settings') is distinct from 'object' then raise exception 'Некорректная резервная копия.'; end if;
  if exists(select from library_private.cards) or exists(select from library_private.reviews)
    or exists(select from library_private.folders f where not coalesce(
      (f.id='2f76fd0c-c72d-4c33-9ef7-42499044f100' and f.parent_id is null and f.name='Новый практический курс китайского языка')
      or (f.parent_id='2f76fd0c-c72d-4c33-9ef7-42499044f100' and exists(
        select from generate_series(1,8) n where f.id=('2f76fd0c-c72d-4c33-9ef7-42499044f10'||n)::uuid and f.name='Урок '||n
      )),false)) then
    raise exception 'Восстановление возможно только в новой библиотеке с исходными папками.';
  end if;
  -- Only the original course and its initial lessons can exist after the safety check above.
  delete from library_private.folders where id='2f76fd0c-c72d-4c33-9ef7-42499044f100';
  insert into library_private.folders select * from jsonb_populate_recordset(null::library_private.folders,snapshot->'folders');
  if (
    with recursive reachable(id) as (
      select id from library_private.folders where parent_id is null
      union select f.id from library_private.folders f join reachable r on f.parent_id=r.id
    ) select count(*) from reachable
  )<>(select count(*) from library_private.folders) then raise exception 'В копии есть циклическая структура папок.'; end if;
  insert into library_private.cards select * from jsonb_populate_recordset(null::library_private.cards,snapshot->'cards');
  insert into library_private.links select * from jsonb_populate_recordset(null::library_private.links,snapshot->'links');
  insert into library_private.reviews select * from jsonb_populate_recordset(null::library_private.reviews,snapshot->'reviews');
  update library_private.settings set preferences=snapshot->'settings',seeded=true where singleton=true;
end
$$;

commit;
