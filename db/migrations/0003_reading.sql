-- ─────────────────────────────────────────────────────────────────────────────
-- 0003_reading.sql · Ce que les maquettes ajoutent côté lecture :
-- sujets, sujets favoris, favoris, historique, lectorat agrégé, recherche, hasard.
-- ─────────────────────────────────────────────────────────────────────────────

create schema if not exists extensions;
grant usage on schema extensions to anonymous, authenticated;
create extension if not exists unaccent with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- ═════════════════════════════ 1 · TABLES ═════════════════════════════

-- Liste fermée de sujets : un admin en ajoute en SQL, personne d'autre.
create table public.topics (
  slug     text primary key check (slug ~ '^[a-z]+(-[a-z]+)*$'),
  label    text not null unique check (char_length(label) between 2 and 30),
  position smallint not null unique
);
insert into public.topics (slug, label, position) values
  ('quotidien', 'Quotidien', 1),
  ('lecture',   'Lecture',   2),
  ('nature',    'Nature',    3),
  ('voyage',    'Voyage',    4),
  ('poesie',    'Poésie',    5);

-- Sujets d'un article. « Deux au maximum » est garanti sans trigger :
-- la place vaut 1 ou 2, et une place ne s'occupe qu'une fois par article.
create table public.post_topics (
  post_id    bigint not null references public.posts (id) on delete cascade,
  topic_slug text not null references public.topics (slug) on delete cascade,
  position   smallint not null check (position in (1, 2)),
  primary key (post_id, topic_slug),
  unique (post_id, position)
);
create index post_topics_topic_idx on public.post_topics (topic_slug, post_id);

-- Centres d'intérêt CHOISIS par le lecteur, jamais déduits de ses lectures.
create table public.favorite_topics (
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  topic_slug text not null references public.topics (slug) on delete cascade,
  primary key (user_id, topic_slug)
);
create index favorite_topics_topic_idx on public.favorite_topics (topic_slug);

-- Articles enregistrés (bouton « Enregistrer »), strictement privés.
create table public.bookmarks (
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  post_id    bigint not null references public.posts (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index bookmarks_post_idx on public.bookmarks (post_id);
create index bookmarks_user_recent_idx on public.bookmarks (user_id, created_at desc);

-- Historique de lecture : une ligne par article, visible et effaçable par son lecteur seul.
create table public.reading_history (
  user_id uuid not null references public.profiles (id) on delete cascade,
  post_id bigint not null references public.posts (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (user_id, post_id)
);
create index reading_history_post_idx on public.reading_history (post_id);
create index reading_history_user_recent_idx on public.reading_history (user_id, read_at desc);

-- Lectorat : un TOTAL par article et par jour. Aucun identifiant de lecteur n'y figure.
create table public.post_views (
  post_id bigint not null references public.posts (id) on delete cascade,
  day     date not null default current_date,
  views   integer not null default 0 check (views >= 0),
  primary key (post_id, day)
);
create index post_views_day_idx on public.post_views (day);

-- ═════════════════════════ 2 · GRANT ET RLS ═══════════════════════════

revoke all on public.topics, public.post_topics, public.favorite_topics,
              public.bookmarks, public.reading_history, public.post_views
  from anonymous, authenticated;

grant select on public.topics, public.post_topics to anonymous, authenticated;
grant insert (post_id, topic_slug, position), delete on public.post_topics to authenticated;
grant select, insert (topic_slug), delete on public.favorite_topics to authenticated;
grant select, insert (post_id), delete    on public.bookmarks to authenticated;
grant select, delete                      on public.reading_history to authenticated;
-- post_views : aucun GRANT. Seules les fonctions ci-dessous y accèdent.

alter table public.topics          enable row level security;
alter table public.post_topics     enable row level security;
alter table public.favorite_topics enable row level security;
alter table public.bookmarks       enable row level security;
alter table public.reading_history enable row level security;
alter table public.post_views      enable row level security;

create policy "topics : lecture publique" on public.topics
  for select to anonymous, authenticated using (true);

-- La sous-requête passe elle-même par la RLS de posts : les sujets d'un brouillon
-- ne sont donc visibles que par son auteur.
create policy "post_topics : visibles si l'article l'est" on public.post_topics
  for select to anonymous, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
create policy "post_topics : je classe mes articles" on public.post_topics
  for insert to authenticated
  with check (exists (select 1 from public.posts p
                      where p.id = post_id and p.author_id = (select auth.uid())));
create policy "post_topics : je déclasse mes articles" on public.post_topics
  for delete to authenticated
  using (exists (select 1 from public.posts p
                 where p.id = post_id and p.author_id = (select auth.uid())));

create policy "favorite_topics : je vois les miens" on public.favorite_topics
  for select to authenticated using (user_id = (select auth.uid()));
create policy "favorite_topics : j'ajoute les miens" on public.favorite_topics
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "favorite_topics : je retire les miens" on public.favorite_topics
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "bookmarks : je vois les miens" on public.bookmarks
  for select to authenticated using (user_id = (select auth.uid()));
create policy "bookmarks : j'enregistre un article publié" on public.bookmarks
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'published')
  );
create policy "bookmarks : je retire les miens" on public.bookmarks
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "reading_history : je vois le mien" on public.reading_history
  for select to authenticated using (user_id = (select auth.uid()));
create policy "reading_history : j'efface le mien" on public.reading_history
  for delete to authenticated using (user_id = (select auth.uid()));

-- ═════════════════════════ 3 · SUJETS (écriture) ══════════════════════

-- Remplace les sujets d'un article en UNE transaction (sinon : effacés puis, si le réseau
-- tombe, jamais réécrits). SECURITY INVOKER : la RLS de l'appelant s'applique.
create function public.set_post_topics(target_post bigint, slugs text[])
returns void
language sql
security invoker
set search_path = ''
as $$
  delete from public.post_topics where post_id = target_post;
  insert into public.post_topics (post_id, topic_slug, position)
  select target_post, s.slug, s.ord::smallint
  from unnest(slugs) with ordinality as s (slug, ord);
$$;

create function public.set_favorite_topics(slugs text[])
returns void
language sql
security invoker
set search_path = ''
as $$
  delete from public.favorite_topics where user_id = (select auth.uid());
  insert into public.favorite_topics (topic_slug) select distinct unnest(slugs);
$$;

-- Fil « Mes sujets » : même principe que followed_posts.
create view public.favorite_topic_posts
  with (security_invoker = true)
as
  select p.id, p.author_id, p.title, p.excerpt, p.slug, p.status, p.published_at,
         p.updated_at, p.likes_count, p.comments_count, p.reading_minutes
  from public.posts p
  where p.status = 'published'
    and exists (
      select 1
      from public.post_topics pt
      join public.favorite_topics ft on ft.topic_slug = pt.topic_slug
      where pt.post_id = p.id and ft.user_id = (select auth.uid())
    );
revoke all on public.favorite_topic_posts from anonymous, authenticated;
grant select on public.favorite_topic_posts to authenticated;

-- ═════════════════════════ 4 · LECTORAT AGRÉGÉ ════════════════════════

-- Enregistre une lecture. SECURITY DEFINER, car personne n'écrit dans post_views.
-- L'auteur ne compte pas ses propres visites ; un lecteur connecté compte une fois par jour.
create function private.record_read(target_post bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  reader uuid := auth.uid();
  already_today boolean := false;
begin
  if not exists (select 1 from public.posts p
                 where p.id = target_post and p.status = 'published'
                   and p.author_id is distinct from reader) then
    return;
  end if;

  if reader is not null then
    select h.read_at::date = current_date into already_today
    from public.reading_history h
    where h.user_id = reader and h.post_id = target_post;

    insert into public.reading_history (user_id, post_id) values (reader, target_post)
    on conflict (user_id, post_id) do update set read_at = now();
  end if;

  if not coalesce(already_today, false) then
    insert into public.post_views (post_id, day, views) values (target_post, current_date, 1)
    on conflict (post_id, day) do update set views = public.post_views.views + 1;
  end if;
end;
$$;

-- Tendances des 30 derniers jours pour l'auteur connecté : des totaux, jamais des personnes.
create function private.author_stats()
returns table (views bigint, likes bigint, top_topic text)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select id from public.posts where author_id = (select auth.uid())
  ), recent as (
    select v.post_id, sum(v.views) as views
    from public.post_views v join mine on mine.id = v.post_id
    where v.day > current_date - 30
    group by v.post_id
  )
  select
    coalesce((select sum(r.views) from recent r), 0)::bigint,
    (select count(*) from public.likes l join mine on mine.id = l.post_id
     where l.created_at > now() - interval '30 days'),
    (select t.label
     from recent r
     join public.post_topics pt on pt.post_id = r.post_id
     join public.topics t on t.slug = pt.topic_slug
     group by t.label, t.position
     order by sum(r.views) desc, t.position
     limit 1);
$$;

-- Sujets les plus lus sur tout Feuillet (30 jours), pour aider à choisir quoi écrire.
create function private.trending_topics()
returns table (label text, views bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select t.label, sum(v.views)::bigint
  from public.post_views v
  join public.posts p on p.id = v.post_id and p.status = 'published'
  join public.post_topics pt on pt.post_id = v.post_id
  join public.topics t on t.slug = pt.topic_slug
  where v.day > current_date - 30
  group by t.label, t.position
  order by sum(v.views) desc, t.position
  limit 3;
$$;

-- Portes d'entrée exposées : de simples relais SECURITY INVOKER.
create function public.record_read(target_post bigint)
returns void language sql security invoker set search_path = ''
as $$ select private.record_read(target_post); $$;

create function public.author_stats()
returns table (views bigint, likes bigint, top_topic text)
language sql stable security invoker set search_path = ''
as $$ select * from private.author_stats(); $$;

create function public.trending_topics()
returns table (label text, views bigint)
language sql stable security invoker set search_path = ''
as $$ select * from private.trending_topics(); $$;

-- ═════════════════════════ 5 · RECHERCHE ET HASARD ════════════════════

-- Configuration française qui ignore les accents : « ecriture » trouve « écriture ».
create text search configuration public.fr_unaccent (copy = pg_catalog.french);
alter text search configuration public.fr_unaccent
  alter mapping for hword, hword_part, word
  with extensions.unaccent, pg_catalog.french_stem;

-- Vecteur généré et pondéré : un mot du titre (A) pèse plus qu'un mot du corps (C).
alter table public.posts add column search tsvector generated always as (
  setweight(to_tsvector('public.fr_unaccent', title), 'A') ||
  setweight(to_tsvector('public.fr_unaccent', coalesce(excerpt, '')), 'B') ||
  setweight(to_tsvector('public.fr_unaccent', body), 'C')
) stored;
create index posts_search_idx on public.posts using gin (search);

-- Cherche dans les textes et les auteurs. La racinisation ne rapproche pas « écrire »
-- d'« écriture » : la similarité de trigrammes sur titre et chapô comble ce manque.
-- La saisie n'est jamais concaténée dans du SQL : websearch_to_tsquery accepte tout texte.
create function public.search_posts(q text)
returns setof public.posts
language sql
stable
security invoker
set search_path = ''
as $$
  with input as (
    select websearch_to_tsquery('public.fr_unaccent', q) as tsq,
           lower(extensions.unaccent('extensions.unaccent', btrim(q))) as plain
  )
  select p.*
  from public.posts p
  join public.profiles a on a.id = p.author_id
  cross join input i
  cross join lateral (
    select
      ts_rank(p.search, i.tsq) as rank,
      extensions.word_similarity(
        i.plain,
        lower(extensions.unaccent('extensions.unaccent', p.title || ' ' || coalesce(p.excerpt, '')))
      ) as likeness,
      strpos(lower(extensions.unaccent('extensions.unaccent', a.display_name || ' ' || a.username)),
             i.plain) > 0 as by_author
  ) s
  where p.status = 'published'
    and char_length(i.plain) between 2 and 100
    and (p.search @@ i.tsq or s.by_author or s.likeness >= 0.55)
  order by s.by_author desc, (p.search @@ i.tsq) desc, s.rank desc, s.likeness desc,
           p.published_at desc, p.id desc;
$$;

-- « Découvrir autrement » : un article publié au hasard, sans aucun profilage.
create function public.random_post(except_post bigint default null)
returns setof public.posts
language sql
volatile
security invoker
set search_path = ''
as $$
  select * from public.posts
  where status = 'published' and id is distinct from except_post
  order by random()
  limit 1;
$$;

-- ═════════════════════════ 6 · DROITS D'EXÉCUTION ═════════════════════

revoke execute on function
  private.record_read(bigint), private.author_stats(), private.trending_topics(),
  public.set_post_topics(bigint, text[]), public.set_favorite_topics(text[]),
  public.record_read(bigint), public.author_stats(), public.trending_topics(),
  public.search_posts(text), public.random_post(bigint)
from public, anonymous, authenticated;

grant execute on function
  private.record_read(bigint), public.record_read(bigint),
  public.search_posts(text), public.random_post(bigint)
to anonymous, authenticated;

grant execute on function
  private.author_stats(), public.author_stats(),
  private.trending_topics(), public.trending_topics(),
  public.set_post_topics(bigint, text[]), public.set_favorite_topics(text[])
to authenticated;
