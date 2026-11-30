-- B-122: Lernstand je Kind sichern und über Geräte abgleichen.
-- Zugriff nur über die Data API mit dem JWT von Neon Auth (Rolle `authenticated`), RLS je Zeile.
-- Abgleich je Zeile nach `changed_at` (Zeit der Änderung auf dem Gerät, neuere gewinnt);
-- `synced_at` setzt die Datenbank (Merkpunkt fürs Abholen). Löschen und Zurücksetzen sind
-- Markierungen, damit andere Geräte sie mitbekommen.

-- migrate:up

-- Freigegebene Mail-Adressen. Die Anmeldung per Code legt unbekannte Konten selbst an; an Daten
-- kommt nur, wer hier steht. Gepflegt von Hand (psql), nie im Repo – die Adressen sind privat.
create table allowed_emails (
  email text primary key check (email = lower(email))
);
alter table allowed_emails enable row level security;
-- keine Freigabe für `authenticated`: niemand liest die Liste über die Data API

create function app_allowed() returns boolean
  language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from allowed_emails where email = lower(auth.session() ->> 'email')
  )
$$;
revoke all on function app_allowed() from public;
grant execute on function app_allowed() to authenticated;

create table children (
  id uuid primary key, -- die id aus der App (B-97)
  owner text not null default auth.user_id(),
  name text not null check (char_length(name) between 1 and 16),
  -- Einstellungen, Schlaf, Tutorials, Sprachen, Bremse, ausgeschaltete Wörter, Rundendauer, Samen,
  -- Garten – alles außer Name und Lernstand
  data jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 65536),
  created_at timestamptz not null,
  changed_at timestamptz not null,
  deleted_at timestamptz,
  synced_at timestamptz not null default clock_timestamp()
);
create index children_owner_synced on children (owner, synced_at);

create table word_progress (
  child_id uuid not null references children (id) on delete cascade,
  mode text not null check (mode in ('speak', 'listen')),
  language text not null check (char_length(language) between 1 and 8),
  word_id text not null check (char_length(word_id) between 1 and 64),
  box smallint not null check (box between 0 and 4),
  seen integer not null check (seen >= 0),
  last_seen_at timestamptz not null,
  -- true: Wort zurückgesetzt bzw. aus dem Lernstand genommen
  deleted boolean not null default false,
  changed_at timestamptz not null,
  synced_at timestamptz not null default clock_timestamp(),
  primary key (child_id, mode, language, word_id)
);
create index word_progress_synced on word_progress (synced_at);

create function touch_synced_at() returns trigger language plpgsql as $$
begin
  new.synced_at := clock_timestamp();
  return new;
end
$$;
create trigger children_synced before insert or update on children
  for each row execute function touch_synced_at();
create trigger word_progress_synced before insert or update on word_progress
  for each row execute function touch_synced_at();

alter table children enable row level security;
alter table word_progress enable row level security;

create policy children_own on children for all to authenticated
  using (owner = (select auth.user_id()) and (select app_allowed()))
  with check (owner = (select auth.user_id()) and (select app_allowed()));

create policy word_progress_own on word_progress for all to authenticated
  using (exists (
    select 1 from children c
    where c.id = child_id and c.owner = (select auth.user_id()) and (select app_allowed())
  ))
  with check (exists (
    select 1 from children c
    where c.id = child_id and c.owner = (select auth.user_id()) and (select app_allowed())
  ));

grant usage on schema public to authenticated;
grant select, insert, update on children, word_progress to authenticated;

-- Hochladen: Zeilen nur übernehmen, wenn sie neuer sind als der Stand in der Datenbank.
create function sync_push(p_children jsonb, p_progress jsonb) returns void
  language plpgsql security invoker set search_path = public, pg_temp
as $$
begin
  if not app_allowed() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  insert into children as t (id, name, data, created_at, changed_at, deleted_at)
  select x.id, x.name, x.data, x.created_at, x.changed_at, x.deleted_at
  from jsonb_to_recordset(coalesce(p_children, '[]')) as x(
    id uuid, name text, data jsonb, created_at timestamptz, changed_at timestamptz,
    deleted_at timestamptz
  )
  on conflict (id) do update
    set name = excluded.name, data = excluded.data, changed_at = excluded.changed_at,
        deleted_at = excluded.deleted_at
    where t.changed_at < excluded.changed_at;

  insert into word_progress as t
    (child_id, mode, language, word_id, box, seen, last_seen_at, deleted, changed_at)
  select x.child_id, x.mode, x.language, x.word_id, x.box, x.seen, x.last_seen_at, x.deleted,
         x.changed_at
  from jsonb_to_recordset(coalesce(p_progress, '[]')) as x(
    child_id uuid, mode text, language text, word_id text, box smallint, seen integer,
    last_seen_at timestamptz, deleted boolean, changed_at timestamptz
  )
  on conflict (child_id, mode, language, word_id) do update
    set box = excluded.box, seen = excluded.seen, last_seen_at = excluded.last_seen_at,
        deleted = excluded.deleted, changed_at = excluded.changed_at
    where t.changed_at < excluded.changed_at;
end
$$;

-- Abholen: alles, was seit `p_since` in der Datenbank geändert wurde (null = alles), dazu die
-- Zeit der Datenbank als nächster Merkpunkt.
create function sync_pull(p_since timestamptz) returns jsonb
  language plpgsql security invoker set search_path = public, pg_temp
as $$
declare
  result jsonb;
begin
  if not app_allowed() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'now', clock_timestamp(),
    'children', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'name', c.name, 'data', c.data, 'created_at', c.created_at,
        'changed_at', c.changed_at, 'deleted_at', c.deleted_at))
      from children c where p_since is null or c.synced_at > p_since), '[]'),
    'progress', coalesce((
      select jsonb_agg(jsonb_build_object(
        'child_id', p.child_id, 'mode', p.mode, 'language', p.language, 'word_id', p.word_id,
        'box', p.box, 'seen', p.seen, 'last_seen_at', p.last_seen_at, 'deleted', p.deleted,
        'changed_at', p.changed_at))
      from word_progress p where p_since is null or p.synced_at > p_since), '[]')
  ) into result;
  return result;
end
$$;

revoke all on function sync_push(jsonb, jsonb), sync_pull(timestamptz) from public;
grant execute on function sync_push(jsonb, jsonb), sync_pull(timestamptz) to authenticated;

-- Data API (PostgREST): neue Tabellen und Funktionen gleich bekannt machen
notify pgrst, 'reload schema';

-- migrate:down

drop function sync_pull(timestamptz);
drop function sync_push(jsonb, jsonb);
drop table word_progress;
drop table children;
drop function touch_synced_at();
drop function app_allowed();
drop table allowed_emails;
