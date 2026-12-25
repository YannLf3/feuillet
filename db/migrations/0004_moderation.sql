-- ─────────────────────────────────────────────────────────────────────────────
-- 0004_moderation.sql · Signalements (modération).
-- ─────────────────────────────────────────────────────────────────────────────

-- Un signalement vise UN article OU UN commentaire.
create table public.reports (
  id          bigint generated always as identity primary key,
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  post_id     bigint references public.posts (id) on delete cascade,
  comment_id  bigint references public.comments (id) on delete cascade,
  reason      text not null check (reason in ('illegal', 'harassment', 'spam', 'other')),
  details     text check (char_length(details) <= 500),
  status      text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at  timestamptz not null default now(),
  constraint reports_one_target check (num_nonnulls(post_id, comment_id) = 1),
  -- Signaler deux fois la même chose n'apporte rien.
  unique (reporter_id, post_id),
  unique (reporter_id, comment_id)
);
create index reports_post_idx on public.reports (post_id);
create index reports_comment_idx on public.reports (comment_id);
create index reports_open_idx on public.reports (created_at) where status = 'open';

revoke all on public.reports from anonymous, authenticated;
grant select, insert (post_id, comment_id, reason, details), update (status)
  on public.reports to authenticated;

alter table public.reports enable row level security;
create policy "reports : je vois les miens, un admin voit tout" on public.reports
  for select to authenticated
  using (reporter_id = (select auth.uid()) or (select private.is_admin()));
create policy "reports : je signale ce que je peux lire" on public.reports
  for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and (post_id is null or exists (
      select 1 from public.posts p where p.id = post_id and p.status = 'published'))
    and (comment_id is null or exists (
      select 1 from public.comments c where c.id = comment_id))
  );
create policy "reports : seul un admin traite" on public.reports
  for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
