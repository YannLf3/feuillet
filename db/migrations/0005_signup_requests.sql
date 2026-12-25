-- ─────────────────────────────────────────────────────────────────────────────
-- 0005_signup_requests.sql · Inscriptions fermées : un admin ouvre chaque carnet.
--
-- Tout le reste (articles, commentaires, « j'aime »…) dépend déjà d'un profil par clé
-- étrangère. Retirer aux membres la création du profil suffit donc à fermer le site,
-- même à un compte créé directement auprès de Neon Auth.
-- ─────────────────────────────────────────────────────────────────────────────

-- Une demande en attente. Acceptée, elle devient un profil ; refusée, elle part avec le compte.
create table public.signup_requests (
  id           uuid primary key default auth.uid() references neon_auth."user" (id) on delete cascade,
  username     text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  -- Mêmes règles que profiles : une demande acceptée doit toujours donner un profil valide.
  display_name text not null
               check (char_length(btrim(display_name)) >= 1 and char_length(display_name) <= 60),
  created_at   timestamptz not null default now()
);
create index signup_requests_created_idx on public.signup_requests (created_at);

-- ═════════════════════════ 1 · FONCTIONS PRIVÉES ══════════════════════

-- Adresse confirmée et pas encore de carnet. Les membres ne lisent pas neon_auth : d'où SECURITY DEFINER.
create function private.can_request_signup()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from neon_auth."user" u
    where u.id = (select auth.uid()) and u."emailVerified"
      and not exists (select 1 from public.profiles p where p.id = u.id)
  );
$$;

create function private.require_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;
end;
$$;

-- L'adresse e-mail aide l'admin à reconnaître la personne. Elle ne sort que par ici.
create function private.pending_signups()
returns table (id uuid, username text, display_name text, email text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  return query
    select r.id, r.username, r.display_name, u.email::text, r.created_at
    from public.signup_requests r
    join neon_auth."user" u on u.id = r.id
    order by r.created_at, r.id
    limit 100;
end;
$$;

-- Demande et profil changent dans la même transaction : un pseudo déjà pris laisse la demande en place.
create function private.approve_signup(request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  request public.signup_requests;
begin
  perform private.require_admin();
  delete from public.signup_requests r where r.id = request_id returning * into request;
  if request.id is null then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  insert into public.profiles (id, username, display_name)
  values (request.id, request.username, request.display_name);
end;
$$;

-- Passer par la demande protège les membres : sans demande en attente, aucun compte n'est effacé.
create function private.refuse_signup(request_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_admin();
  delete from public.signup_requests r where r.id = request_id;
  if not found then
    raise exception 'request_not_found' using errcode = 'P0002';
  end if;
  delete from neon_auth."user" u where u.id = request_id;
end;
$$;

-- Portes d'entrée exposées : de simples relais SECURITY INVOKER.
create function public.pending_signups()
returns table (id uuid, username text, display_name text, email text, created_at timestamptz)
language sql stable security invoker set search_path = ''
as $$ select * from private.pending_signups(); $$;

create function public.approve_signup(request_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.approve_signup(request_id); $$;

create function public.refuse_signup(request_id uuid)
returns void language sql security invoker set search_path = ''
as $$ select private.refuse_signup(request_id); $$;

-- ═════════════════════════════ 2 · DROITS ═════════════════════════════

-- Fermeture : plus personne ne crée son profil lui-même.
drop policy "profiles : je crée le mien" on public.profiles;
revoke insert on public.profiles from anonymous, authenticated;
revoke insert (username, display_name) on public.profiles from authenticated;

revoke all on public.signup_requests from anonymous, authenticated;
grant select, insert (username, display_name) on public.signup_requests to authenticated;

alter table public.signup_requests enable row level security;
create policy "signup_requests : je vois la mienne" on public.signup_requests
  for select to authenticated using (id = (select auth.uid()));
create policy "signup_requests : je demande pour moi" on public.signup_requests
  for insert to authenticated
  with check (id = (select auth.uid()) and (select private.can_request_signup()));

revoke execute on function
  private.can_request_signup(), private.require_admin(), private.pending_signups(),
  private.approve_signup(uuid), private.refuse_signup(uuid),
  public.pending_signups(), public.approve_signup(uuid), public.refuse_signup(uuid)
from public, anonymous, authenticated;

grant execute on function
  private.can_request_signup(), private.pending_signups(),
  private.approve_signup(uuid), private.refuse_signup(uuid),
  public.pending_signups(), public.approve_signup(uuid), public.refuse_signup(uuid)
to authenticated;
