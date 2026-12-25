-- ─────────────────────────────────────────────────────────────────────────────
-- 0002_comments.sql · Commentaires (M16) : table, droits, compteur, anti-spam.
-- ─────────────────────────────────────────────────────────────────────────────

-- RG10. Entité à part entière (id propre) : on peut commenter plusieurs fois un article.
create table public.comments (
  id         bigint generated always as identity primary key,
  post_id    bigint not null references public.posts (id) on delete cascade,
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body       text not null
             check (char_length(btrim(body)) >= 1 and char_length(body) <= 2000),
  created_at timestamptz not null default now()
);

-- Liste chronologique d'un article (couvre aussi la clé étrangère post_id).
create index comments_post_created_idx on public.comments (post_id, created_at);
-- Limite anti-spam par auteur, et cascade à la suppression d'un compte.
create index comments_author_created_idx on public.comments (author_id, created_at);

-- T4 · Compteur de commentaires (RG11), même principe que T3.
create function private.sync_comments_count()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set comments_count = comments_count + 1 where id = new.post_id;
  else
    update public.posts set comments_count = comments_count - 1 where id = old.post_id;
  end if;
  return null;
end;
$$;

create trigger comments_sync_count
  after insert or delete on public.comments
  for each row execute function private.sync_comments_count();

-- Anti-spam : cinq commentaires par minute et par auteur. En base, car une limite
-- posée dans le navigateur se contourne en ouvrant la console.
create function private.limit_comment_rate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.comments
      where author_id = new.author_id and created_at > now() - interval '1 minute') >= 5 then
    raise exception 'comment_rate_limit' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger comments_limit_rate
  before insert on public.comments
  for each row execute function private.limit_comment_rate();

revoke execute on function private.sync_comments_count(), private.limit_comment_rate()
  from public, anonymous, authenticated;

-- Couche 1 · GRANT : ni modification, ni choix de l'auteur.
revoke all on public.comments from anonymous, authenticated;
grant select on public.comments to anonymous, authenticated;
grant insert (post_id, body), delete on public.comments to authenticated;

-- Couche 2 · RLS
alter table public.comments enable row level security;

create policy "comments : lecture sur un article publié" on public.comments
  for select to anonymous, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and p.status = 'published'));
create policy "comments : j'écris sur un article publié" on public.comments
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = post_id and p.status = 'published')
  );
-- Une seule policy à trois cas : ils se lisent d'un coup d'œil, comme dans la matrice.
create policy "comments : suppression par l'auteur, l'auteur de l'article ou un admin"
  on public.comments
  for delete to authenticated
  using (
    author_id = (select auth.uid())
    or exists (select 1 from public.posts p
               where p.id = post_id and p.author_id = (select auth.uid()))
    or (select private.is_admin())
  );
