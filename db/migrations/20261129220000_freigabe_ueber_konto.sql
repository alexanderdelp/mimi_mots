-- B-122: Freigabe über das Konto statt über die Mail im JWT. Das JWT, das über die Data API
-- ankommt, trägt die Mail-Adresse nicht zuverlässig (erster echter Test: freigegebenes Konto wurde
-- abgewiesen). Die Konto-id (`sub`) ist immer da; die Mail steht bestätigt in neon_auth."user".
-- Nur bestätigte, nicht gesperrte Konten.

-- migrate:up

create or replace function app_allowed() returns boolean
  language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from neon_auth."user" u
    join allowed_emails a on a.email = lower(u.email)
    where u.id::text = auth.user_id()
      and u."emailVerified"
      and coalesce(u.banned, false) = false
  )
$$;

notify pgrst, 'reload schema';

-- migrate:down

create or replace function app_allowed() returns boolean
  language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from allowed_emails where email = lower(auth.session() ->> 'email')
  )
$$;

notify pgrst, 'reload schema';
