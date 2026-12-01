begin;
create schema if not exists library_private;
revoke all on schema library_private from public, anon, authenticated;

create table library_private.owner_account (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null unique references auth.users(id) on delete restrict
);
create function library_private.is_owner() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from library_private.owner_account where user_id=auth.uid())
$$;
create function library_private.require_owner() returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not library_private.is_owner() then
    raise exception 'Библиотека доступна только владельцу.' using errcode='42501';
  end if;
end
$$;
create function library_private.lock_library() returns void language sql set search_path='' as $$
  select pg_advisory_xact_lock(71, 920314)
$$;
create function library_private.identity_key(text) returns text language sql immutable strict set search_path='' as $$
  select lower(regexp_replace(btrim(normalize($1, NFKC)), '[[:space:]]+', ' ', 'g'))
$$;
create table library_private.folders (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 150),
  parent_id uuid references library_private.folders(id) on delete cascade,
  check (id is distinct from parent_id),
  unique nulls not distinct (parent_id, name)
);
create unique index folder_identity on library_private.folders (parent_id, library_private.identity_key(name)) nulls not distinct;
create table library_private.cards (
  id uuid primary key default gen_random_uuid(),
  hanzi text not null check (length(btrim(hanzi)) between 1 and 4000),
  pinyin text not null check (length(btrim(pinyin)) between 1 and 4000),
  translation text not null check (length(btrim(translation)) between 1 and 4000),
  extra text not null default '' check (length(extra)<=4000),
  example text not null default '' check (length(example)<=4000),
  example_pinyin text not null default '' check (length(example_pinyin)<=4000),
  example_translation text not null default '' check (length(example_translation)<=4000),
  difficult boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index card_identity on library_private.cards (library_private.identity_key(hanzi), library_private.identity_key(pinyin));
create table library_private.links (
  folder_id uuid references library_private.folders(id) on delete cascade,
  card_id uuid references library_private.cards(id) on delete cascade,
  reviewed boolean not null default false,
  primary key(folder_id,card_id)
);
create index links_card on library_private.links(card_id);
create table library_private.reviews (
  session_id uuid not null,
  folder_id uuid not null references library_private.folders(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(session_id,folder_id)
);
create index reviews_folder on library_private.reviews(folder_id);
create table library_private.settings (
  singleton boolean primary key default true check (singleton),
  preferences jsonb not null default '{"reverse":false,"hidePinyin":true}' check (
    jsonb_typeof(preferences->'reverse') is not distinct from 'boolean'
    and jsonb_typeof(preferences->'hidePinyin') is not distinct from 'boolean'
  ),
  seeded boolean not null default false
);
insert into library_private.settings default values;

do $$
declare tab text;
begin
  foreach tab in array array['owner_account','folders','cards','links','reviews','settings'] loop
    execute format('alter table library_private.%I enable row level security',tab);
    if tab <> 'owner_account' then
      execute format('create policy owner_only on library_private.%I to authenticated using (library_private.is_owner()) with check (library_private.is_owner())',tab);
    end if;
  end loop;
end
$$;
revoke all on all tables in schema library_private from public, anon, authenticated;
revoke all on all functions in schema library_private from public, anon, authenticated;

create function public.seed_library() returns void language plpgsql security definer set search_path='' as $$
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
  update library_private.settings set seeded=true;
end
$$;

create function public.library_snapshot() returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform library_private.require_owner();
  return jsonb_build_object(
    'folders',(select coalesce(jsonb_agg(f order by f.name),'[]') from library_private.folders f),
    'cards',(select coalesce(jsonb_agg(c order by c.created_at desc,c.id),'[]') from library_private.cards c),
    'links',(select coalesce(jsonb_agg(l),'[]') from library_private.links l),
    'reviews',(select coalesce(jsonb_agg(r),'[]') from library_private.reviews r),
    'settings',(select preferences from library_private.settings)
  );
end
$$;

create function public.save_folder(item jsonb) returns void language plpgsql security definer set search_path='' as $$
declare
  target uuid := (item->>'id')::uuid;
  parent uuid := (item->>'parent_id')::uuid;
begin
  perform library_private.require_owner();
  perform library_private.lock_library();
  if exists(
    with recursive ancestors(id,parent_id) as (
      select f.id,f.parent_id from library_private.folders f where f.id=parent
      union select f.id,f.parent_id from library_private.folders f join ancestors a on a.parent_id=f.id
    ) select 1 from ancestors where id=target
  ) then raise exception 'Папка не может находиться внутри себя.'; end if;
  insert into library_private.folders(id,name,parent_id) values(target,btrim(item->>'name'),parent)
  on conflict(id) do update set name=excluded.name,parent_id=excluded.parent_id;
end
$$;

create function public.remove_folder(target uuid) returns void language plpgsql security definer set search_path='' as $$
begin
  perform library_private.require_owner();
  perform library_private.lock_library();
  delete from library_private.folders where id=target;
end
$$;

create function library_private.merge_translation(previous text, incoming text) returns text language sql immutable set search_path='' as $$
  select string_agg(meaning,'; ' order by appearance)
  from (
    select meaning, min(position) appearance
    from unnest(string_to_array(previous,'; ') || string_to_array(incoming,'; ')) with ordinality as meanings(meaning,position)
    group by meaning
  ) unique_meanings
$$;
revoke all on function library_private.merge_translation(text,text) from public, anon, authenticated;

create function library_private.merge_word(item jsonb, requested_id uuid default gen_random_uuid()) returns table(card_id uuid, change text) language plpgsql set search_path='' as $$
declare
  old_card library_private.cards%rowtype;
  desired library_private.cards%rowtype;
begin
  select * into old_card from library_private.cards
    where library_private.identity_key(hanzi)=library_private.identity_key(item->>'hanzi')
      and library_private.identity_key(pinyin)=library_private.identity_key(item->>'pinyin');
  if not found then
    insert into library_private.cards(id,hanzi,pinyin,translation,extra,example,example_pinyin,example_translation,difficult)
    values(requested_id,btrim(item->>'hanzi'),btrim(item->>'pinyin'),btrim(item->>'translation'),coalesce(item->>'extra',''),coalesce(item->>'example',''),coalesce(item->>'example_pinyin',''),coalesce(item->>'example_translation',''),coalesce((item->>'difficult')::boolean,false));
    return query select requested_id,'added'::text;
    return;
  end if;
  desired:=old_card;
  desired.translation:=library_private.merge_translation(old_card.translation,btrim(item->>'translation'));
  desired.extra:=coalesce(nullif(old_card.extra,''),item->>'extra','');
  desired.example:=coalesce(nullif(old_card.example,''),item->>'example','');
  desired.example_pinyin:=coalesce(nullif(old_card.example_pinyin,''),item->>'example_pinyin','');
  desired.example_translation:=coalesce(nullif(old_card.example_translation,''),item->>'example_translation','');
  if desired is distinct from old_card then
    update library_private.cards set translation=desired.translation,extra=desired.extra,example=desired.example,
      example_pinyin=desired.example_pinyin,example_translation=desired.example_translation where id=old_card.id;
    return query select old_card.id,'updated'::text;
  else
    return query select old_card.id,'skipped'::text;
  end if;
end
$$;
revoke all on function library_private.merge_word(jsonb,uuid) from public, anon, authenticated;

create function public.save_card(item jsonb, folder_ids uuid[], is_new boolean) returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid := (item->>'id')::uuid;
begin
  perform library_private.require_owner();
  perform library_private.lock_library();
  if coalesce(cardinality(folder_ids),0)=0 then raise exception 'Выберите хотя бы одну папку.'; end if;
  if is_new then
    select m.card_id into target from library_private.merge_word(item,target) m;
  else
    update library_private.cards set hanzi=btrim(item->>'hanzi'),pinyin=btrim(item->>'pinyin'),
      translation=btrim(item->>'translation'),extra=item->>'extra',example=item->>'example',
      example_pinyin=item->>'example_pinyin',example_translation=item->>'example_translation',
      difficult=(item->>'difficult')::boolean where id=target;
    if not found then raise exception 'Карточка уже удалена.'; end if;
    delete from library_private.links where card_id=target and not (folder_id=any(folder_ids));
  end if;
  insert into library_private.links(folder_id,card_id) select f,target from unnest(folder_ids) f on conflict do nothing;
  return target;
end
$$;

create function public.remove_card(target uuid) returns void language plpgsql security definer set search_path='' as $$
begin
  perform library_private.require_owner();
  perform library_private.lock_library();
  delete from library_private.cards where id=target;
end
$$;

create function public.set_difficult(target uuid, value boolean) returns void language plpgsql security definer set search_path='' as $$
begin
  perform library_private.require_owner();
  perform library_private.lock_library();
  update library_private.cards set difficult=value where id=target;
  if not found then raise exception 'Карточка уже удалена.'; end if;
end
$$;

create function public.save_settings(item jsonb) returns void language plpgsql security definer set search_path='' as $$
begin
  perform library_private.require_owner();
  update library_private.settings set preferences=jsonb_build_object('reverse',item->'reverse','hidePinyin',item->'hidePinyin');
end
$$;

create function public.record_review(request jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare
  session uuid := (request->>'session_id')::uuid;
  entry jsonb;
  target uuid;
  participation uuid[];
  matches_in_scope boolean;
  saved integer := 0;
begin
  perform library_private.require_owner();
  perform library_private.lock_library();
  for entry in select value from jsonb_array_elements(request->'entries') loop
    target:=(entry->>'folder_id')::uuid;
    participation:=array(select value::uuid from jsonb_array_elements_text(entry->'card_ids'));
    with recursive scope(id) as (
      select id from library_private.folders where id=target
      union select f.id from library_private.folders f join scope s on f.parent_id=s.id
    ) select exists(select from library_private.links l join scope s on s.id=l.folder_id where l.card_id=any(participation)) into matches_in_scope;
    if not matches_in_scope then continue; end if;
    insert into library_private.reviews(session_id,folder_id,created_at) values(session,target,least(coalesce((request->>'completed_at')::timestamptz,now()),now())) on conflict do nothing;
    if not found then continue; end if;
    saved:=saved+1;
    with recursive scope(id) as (
      select id from library_private.folders where id=target
      union select f.id from library_private.folders f join scope s on f.parent_id=s.id
    )
    update library_private.links l set reviewed=true from scope s
      where l.folder_id=s.id and l.card_id=any(participation) and not l.reviewed;
  end loop;
  return saved;
end
$$;

create function public.import_words(words jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  word jsonb;
  path jsonb;
  label text;
  parent uuid;
  folder uuid;
  target uuid;
  status text;
  added integer:=0;
  updated integer:=0;
  skipped integer:=0;
  linked integer:=0;
begin
  perform library_private.require_owner();
  perform public.seed_library();
  if jsonb_typeof(words) is distinct from 'array' or jsonb_array_length(words) not between 1 and 10000 then
    raise exception 'В файле должно быть от 1 до 10 000 карточек.';
  end if;
  for word in select value from jsonb_array_elements(words) loop
    if jsonb_typeof(word->'folders') is distinct from 'array' or jsonb_array_length(word->'folders')=0 then
      raise exception 'Укажите папку для каждой карточки.';
    end if;
    select m.card_id,m.change into target,status from library_private.merge_word(word) m;
    case status when 'added' then added:=added+1; when 'updated' then updated:=updated+1; else skipped:=skipped+1; end case;
    for path in select value from jsonb_array_elements(word->'folders') loop
      if jsonb_array_length(path) not between 1 and 20 then raise exception 'Некорректный путь к папке.'; end if;
      parent:=null;
      for label in select btrim(value) from jsonb_array_elements_text(path) loop
        select id into folder from library_private.folders
          where parent_id is not distinct from parent and library_private.identity_key(name)=library_private.identity_key(label);
        if not found then
          insert into library_private.folders(name,parent_id) values(label,parent) returning id into folder;
        end if;
        parent:=folder;
      end loop;
      insert into library_private.links(folder_id,card_id) values(parent,target) on conflict do nothing;
      if found then linked:=linked+1; end if;
    end loop;
  end loop;
  return jsonb_build_object('added',added,'updated',updated,'skipped',skipped,'linked',linked);
end
$$;

create function public.restore_library(snapshot jsonb) returns void language plpgsql security definer set search_path='' as $$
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
  delete from library_private.folders;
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
  update library_private.settings set preferences=snapshot->'settings',seeded=true;
end
$$;

revoke all on function public.seed_library(), public.library_snapshot(), public.save_folder(jsonb), public.remove_folder(uuid),
public.save_card(jsonb,uuid[],boolean), public.remove_card(uuid), public.set_difficult(uuid,boolean), public.save_settings(jsonb),
public.record_review(jsonb), public.import_words(jsonb), public.restore_library(jsonb) from public, anon, authenticated;
grant execute on function public.seed_library(), public.library_snapshot(), public.save_folder(jsonb), public.remove_folder(uuid),
public.save_card(jsonb,uuid[],boolean), public.remove_card(uuid), public.set_difficult(uuid,boolean), public.save_settings(jsonb),
public.record_review(jsonb), public.import_words(jsonb), public.restore_library(jsonb) to authenticated;
commit;
