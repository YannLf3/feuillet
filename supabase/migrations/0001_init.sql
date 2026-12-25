-- ─────────────────────────────────────────────────────────────────────────────
-- 0001_init.sql · Feuillet
-- Tables, index, triggers, GRANT, RLS et fil « Abonnements ».
-- Implémente docs/05-donnees.md (modèle) et docs/06-architecture.md (droits).
-- Une migration appliquée ne se modifie plus : toute évolution = nouveau fichier.
-- ─────────────────────────────────────────────────────────────────────────────

-- Schéma non exposé par la Data API : on y range les fonctions SECURITY DEFINER,
-- pour qu'aucune ne soit appelable directement via /rpc.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

-- ═════════════════════════════ 1 · TABLES ═════════════════════════════

-- Profil public : même clé que le compte (RG1), pseudo présent dans l'URL (RG2).
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text not null unique check (username ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null
               check (char_length(btrim(display_name)) >= 1 and char_length(display_name) <= 60),
  bio          text check (char_length(bio) <= 280),
  -- Chemin dans le bucket « avatars » : il commence forcément par l'id du propriétaire.
  avatar_url   text check (avatar_url ~ '^[0-9a-f-]{36}/[a-z0-9-]+\.webp$'
                           and split_part(avatar_url, '/', 1) = id::text),
  role         text not null default 'member' check (role in ('member', 'admin')),
  created_at   timestamptz not null default now()
);

-- Article : brouillon ou publié (RG4 à RG7), compteurs tenus par la base (RG11).
create table public.posts (
  id              bigint generated always as identity primary key,
  -- La base remplit l'auteur elle-même : le client n'a pas le droit d'écrire cette colonne.
  author_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title           text not null check (char_length(title) between 3 and 140),
  excerpt         text check (char_length(excerpt) <= 280),
  body            text not null default '' check (char_length(body) <= 50000),
  slug            text not null
                  check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 160),
  status          text not null default 'draft' check (status in ('draft', 'published')),
  published_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  likes_count     integer not null default 0 check (likes_count >= 0),
  comments_count  integer not null default 0 check (comments_count >= 0),
  -- Colonne GÉNÉRÉE : la base la recalcule seule, elle ne peut pas se désynchroniser.
  -- Elle évite de télécharger 50 000 caractères par carte pour afficher « 4 min ».
  reading_minutes integer generated always as
                  (greatest(1, ceil(regexp_count(body, '\S+') / 230.0)::integer)) stored,
  constraint posts_author_id_slug_key unique (author_id, slug),
  -- RG6 : date de publication SI ET SEULEMENT SI l'article est publié.
  constraint posts_published_at_iff_published
    check ((status = 'published') = (published_at is not null)),
  -- Un article publié a forcément un contenu (même règle que Post.validate()).
  constraint posts_published_has_body
    check (status = 'draft' or char_length(btrim(body)) >= 1)
);

-- « J'aime » : la clé composite interdit d'aimer deux fois (RG8).
create table public.likes (
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  post_id    bigint not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);

-- Abonnements : association réflexive, sans doublon ni auto-abonnement (RG9).
create table public.follows (
  follower_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  following_id uuid not null references public.profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint follows_not_self check (follower_id <> following_id)
);

-- ═════════════════════════════ 2 · INDEX ══════════════════════════════

-- Fil « Récents ». Partiel : les brouillons n'y sont jamais. « id » départage les ex aequo.
create index posts_feed_recent_idx on public.posts (published_at desc, id desc)
  where status = 'published';
-- Fil « Populaires », avec le même départage déterministe.
create index posts_feed_popular_idx on public.posts (likes_count desc, published_at desc, id desc)
  where status = 'published';
-- Articles publiés d'un auteur (page profil) et fil « Abonnements ».
create index posts_author_published_idx on public.posts (author_id, published_at desc)
  where status = 'published';
-- Cascade à la suppression d'un article (la clé primaire commence par user_id).
create index likes_post_id_idx on public.likes (post_id);
-- Nombre d'abonnés d'un profil et cascade (2e colonne de la clé primaire).
create index follows_following_id_idx on public.follows (following_id);

-- ═══════════════════════ 3 · FONCTIONS ET TRIGGERS ════════════════════

-- T1 · Crée le profil à l'inscription (RG1). SECURITY DEFINER : à cet instant, personne
-- n'est connecté. Le rôle n'est JAMAIS lu dans les métadonnées, que l'utilisateur modifie.
create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    new.raw_user_meta_data ->> 'username',
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
             new.raw_user_meta_data ->> 'username')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- T2 · Date de modification ÉDITORIALE (RG7) : un « j'aime » ne doit pas y toucher.
create function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.title, new.excerpt, new.body, new.slug)
     is distinct from (old.title, old.excerpt, old.body, old.slug) then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger posts_set_updated_at
  before update on public.posts
  for each row execute function private.set_updated_at();

-- T5 · Date de publication cohérente avec le statut (RG6).
create function private.sync_published_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'published' then
    new.published_at := coalesce(new.published_at, now());
  else
    new.published_at := null;
  end if;
  return new;
end;
$$;

create trigger posts_sync_published_at
  before insert or update on public.posts
  for each row execute function private.sync_published_at();

-- T3 · Compteur de « j'aime » (RG11). SECURITY DEFINER : celui qui aime n'a pas
-- (et ne doit pas avoir) le droit de modifier l'article d'un autre.
create function private.sync_likes_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set likes_count = likes_count + 1 where id = new.post_id;
  else
    update public.posts set likes_count = likes_count - 1 where id = old.post_id;
  end if;
  return null; -- trigger AFTER : la valeur renvoyée est ignorée
end;
$$;

create trigger likes_sync_count
  after insert or delete on public.likes
  for each row execute function private.sync_likes_count();

-- L'utilisateur courant est-il admin ? Lu EN BASE, jamais dans le JWT.
-- SECURITY DEFINER : évite aussi une récursion si une policy de profiles l'appelait.
create function private.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'admin'
  );
$$;

-- Par défaut, toute fonction est exécutable par tous : on referme, puis on ouvre au besoin.
revoke execute on all functions in schema private from public, anon, authenticated;
grant execute on function private.is_admin() to authenticated;

-- ═══════════════════════ 4 · COUCHE 1 : GRANT ═════════════════════════

revoke all on public.profiles, public.posts, public.likes, public.follows
  from anon, authenticated;

grant select on public.profiles, public.posts, public.follows to anon, authenticated;
grant select on public.likes to authenticated; -- qui aime quoi n'est pas public

-- Écriture colonne par colonne : toute colonne absente est figée pour le client.
grant update (username, display_name, bio, avatar_url) on public.profiles to authenticated;
grant insert (title, excerpt, body, slug, status),
      update (title, excerpt, body, slug, status),
      delete
  on public.posts to authenticated;
grant insert (post_id), delete      on public.likes   to authenticated;
grant insert (following_id), delete on public.follows to authenticated;

-- La clé secrète (fonctions serveur) : lecture seule des profils, pour vider les avatars.
grant select on public.profiles to service_role;

-- ═══════════════════════ 5 · COUCHE 2 : RLS ═══════════════════════════
-- Activée sans policy = tout est refusé. (select auth.uid()) est évalué une fois par requête.

alter table public.profiles enable row level security;
alter table public.posts    enable row level security;
alter table public.likes    enable row level security;
alter table public.follows  enable row level security;

create policy "profiles : lecture publique" on public.profiles
  for select to anon, authenticated using (true);
create policy "profiles : je modifie le mien" on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "posts : un visiteur lit les publiés" on public.posts
  for select to anon using (status = 'published');
create policy "posts : un connecté lit les publiés et ses brouillons" on public.posts
  for select to authenticated
  using (status = 'published' or author_id = (select auth.uid()));
create policy "posts : je crée pour moi" on public.posts
  for insert to authenticated with check (author_id = (select auth.uid()));
create policy "posts : je modifie les miens" on public.posts
  for update to authenticated
  using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
create policy "posts : je supprime les miens, un admin supprime tout" on public.posts
  for delete to authenticated
  using (author_id = (select auth.uid()) or (select private.is_admin()));

create policy "likes : je ne vois que les miens" on public.likes
  for select to authenticated using (user_id = (select auth.uid()));
create policy "likes : j'aime un article publié" on public.likes
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'published')
  );
create policy "likes : je retire les miens" on public.likes
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "follows : lecture publique" on public.follows
  for select to anon, authenticated using (true);
create policy "follows : je suis en mon nom" on public.follows
  for insert to authenticated with check (follower_id = (select auth.uid()));
create policy "follows : je retire les miens" on public.follows
  for delete to authenticated using (follower_id = (select auth.uid()));

-- ═══════════════════════ 6 · FIL « ABONNEMENTS » ══════════════════════
-- security_invoker : la vue s'exécute avec les droits de l'appelant, donc sous SA RLS.
-- Sans cette option, elle montrerait les brouillons de tout le monde.
create view public.followed_posts
  with (security_invoker = true)
as
  select p.id, p.author_id, p.title, p.excerpt, p.slug, p.status, p.published_at,
         p.updated_at, p.likes_count, p.comments_count, p.reading_minutes
  from public.posts p
  join public.follows f on f.following_id = p.author_id
  where f.follower_id = (select auth.uid())
    and p.status = 'published';

revoke all on public.followed_posts from anon, authenticated;
grant select on public.followed_posts to authenticated;
