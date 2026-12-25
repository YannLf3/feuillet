import { beforeAll, describe, expect, it } from 'vitest';
import { as, createDatabase } from './database.js';

/** Comptes de test : deux auteurs, un tiers et un admin. */
const INES = '00000000-0000-4000-8000-000000000001';
const HUGO = '00000000-0000-4000-8000-000000000002';
const TIERS = '00000000-0000-4000-8000-000000000003';
const ADMIN = '00000000-0000-4000-8000-000000000004';
const NOBODY = '00000000-0000-4000-8000-00000000000a';

let db;
let published;
let draft;

/** Neon Auth crée le compte, puis la personne crée son profil avec ses propres droits. */
const createAccount = (id) => db.query(
  'insert into neon_auth."user" (id, name, email) values ($1::uuid, $1::text, $1::text)', [id]);
const createProfile = (id, username) => as(db, id,
  'insert into public.profiles (username, display_name) values ($1, $1) returning id, username, role', [username]);
const signUp = async (id, username) => {
  await createAccount(id);
  return createProfile(id, username);
};
const insertPost = async (user, slug, status = 'published') => (await as(db, user,
  `insert into public.posts (title, body, slug, status)
   values ('Écriture lente', 'Un texte sur le jardin.', $1, $2) returning *`, [slug, status]))[0];
const post = async (id) => (await db.query('select * from public.posts where id = $1', [id])).rows[0];

/** Vérifie qu'une requête est refusée par la base avec le code attendu. */
const refused = (query, code) => expect(query).rejects.toMatchObject({ code });

beforeAll(async () => {
  db = await createDatabase();
  await signUp(INES, 'ines');
  await signUp(HUGO, 'hugo');
  await signUp(TIERS, 'tiers');
  await signUp(ADMIN, 'admin');
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN]);
  published = await insertPost(HUGO, 'publie');
  draft = await insertPost(HUGO, 'brouillon', 'draft');
}, 60_000);

describe('inscription et profils', () => {
  it('T01 crée le profil sous sa propre identité, en simple membre', async () => {
    const [profile] = await as(db, null, 'select username, role from public.profiles where id = $1', [INES]);
    expect(profile).toEqual({ username: 'ines', role: 'member' });
    await refused(as(db, INES, `insert into public.profiles (id, username, display_name) values ($1, 'faux', 'Faux')`, [NOBODY]), '42501');
    await refused(as(db, INES, `insert into public.profiles (username, display_name, role) values ('faux', 'Faux', 'admin')`), '42501');
    await refused(as(db, null, `insert into public.profiles (username, display_name) values ('faux', 'Faux')`), '42501');
  });
  it('T02 refuse un pseudo pris ou invalide, et un second profil', async () => {
    await createAccount(NOBODY);
    await refused(createProfile(NOBODY, 'ines'), '23505');
    await refused(createProfile(NOBODY, 'Pas Bon'), '23514');
    await refused(createProfile(INES, 'ines_bis'), '23505');
  });
  it('T03 refuse de changer son rôle', () => refused(
    as(db, INES, `update public.profiles set role = 'admin' where id = $1`, [INES]), '42501'));
  it('T04 ne modifie pas le profil d’un autre', async () => expect(
    await as(db, INES, `update public.profiles set bio = 'x' where id = $1 returning id`, [HUGO]),
  ).toHaveLength(0));
  it('T05 réserve l’avatar au serveur, rangé dans le dossier de son propriétaire', async () => {
    await refused(as(db, INES, 'update public.profiles set avatar_url = $1 where id = $2', [`${INES}/a.webp`, INES]), '42501');
    await refused(db.query('update public.profiles set avatar_url = $1 where id = $2', [`${HUGO}/a.webp`, INES]), '23514');
  });
});

describe('articles', () => {
  it('T06 cache les brouillons aux visiteurs et aux autres', async () => {
    const sql = `select id from public.posts where status = 'draft'`;
    expect(await as(db, null, sql)).toHaveLength(0);
    expect(await as(db, INES, sql)).toHaveLength(0);
    expect(await as(db, HUGO, sql)).toHaveLength(1);
  });
  it('T07 bloque l’IDOR : ni modification ni suppression de l’article d’un autre', async () => {
    expect(await as(db, INES, `update public.posts set title = 'Pirate' where id = $1 returning id`, [published.id])).toHaveLength(0);
    expect(await as(db, INES, 'delete from public.posts where id = $1 returning id', [published.id])).toHaveLength(0);
  });
  it('T08 bloque le mass assignment (compteur, auteur, date)', async () => {
    await refused(as(db, HUGO, 'update public.posts set likes_count = 9999 where id = $1', [published.id]), '42501');
    await refused(as(db, INES, `insert into public.posts (author_id, title, slug) values ($1, 'Faux', 'faux')`, [HUGO]), '42501');
    await refused(as(db, HUGO, 'update public.posts set published_at = now() where id = $1', [published.id]), '42501');
  });
  it('T09 synchronise la date de publication avec le statut', async () => {
    const own = await insertPost(HUGO, 'bascule', 'draft');
    const setStatus = (status) => as(db, HUGO, 'update public.posts set status = $1 where id = $2', [status, own.id]);
    expect(own.published_at).toBeNull();
    await setStatus('published');
    expect((await post(own.id)).published_at).toBeInstanceOf(Date);
    await setStatus('draft');
    expect((await post(own.id)).published_at).toBeNull();
    await as(db, HUGO, 'delete from public.posts where id = $1', [own.id]);
  });
  it('T10 refuse un slug en double pour un auteur, l’accepte pour deux', async () => {
    await refused(insertPost(HUGO, 'publie'), '23505');
    const other = await insertPost(INES, 'publie');
    await as(db, INES, 'delete from public.posts where id = $1', [other.id]);
  });
  it('T11 refuse un article publié sans contenu', () => refused(
    as(db, HUGO, `insert into public.posts (title, slug, status) values ('Vide', 'vide', 'published')`), '23514'));
});

describe('j’aime et abonnements', () => {
  it('T12 tient le compteur sans toucher à la date de modification', async () => {
    const before = await post(published.id);
    await as(db, INES, 'insert into public.likes (post_id) values ($1)', [published.id]);
    await as(db, TIERS, 'insert into public.likes (post_id) values ($1)', [published.id]);
    await as(db, TIERS, 'delete from public.likes where post_id = $1', [published.id]);
    const after = await post(published.id);
    expect(after.likes_count).toBe(1);
    expect(after.updated_at).toEqual(before.updated_at);
  });
  it('T13 refuse d’aimer deux fois', () => refused(
    as(db, INES, 'insert into public.likes (post_id) values ($1)', [published.id]), '23505'));
  it('T14 refuse d’aimer, de commenter ou d’enregistrer le brouillon d’un autre', async () => {
    await refused(as(db, INES, 'insert into public.likes (post_id) values ($1)', [draft.id]), '42501');
    await refused(as(db, INES, `insert into public.comments (post_id, body) values ($1, 'x')`, [draft.id]), '42501');
    await refused(as(db, INES, 'insert into public.bookmarks (post_id) values ($1)', [draft.id]), '42501');
  });
  it('T15 ne montre à personne qui aime quoi', async () => {
    await refused(as(db, null, 'select * from public.likes'), '42501');
    expect(await as(db, HUGO, 'select * from public.likes')).toHaveLength(0);
  });
  it('T16 refuse de se suivre soi-même et de suivre au nom d’un autre', async () => {
    await refused(as(db, INES, 'insert into public.follows (following_id) values ($1)', [INES]), '23514');
    await refused(as(db, INES, 'insert into public.follows (follower_id, following_id) values ($1, $2)', [TIERS, HUGO]), '42501');
  });
  it('T17 ne sert que les articles publiés des auteurs suivis', async () => {
    await as(db, INES, 'insert into public.follows (following_id) values ($1)', [HUGO]);
    expect((await as(db, INES, 'select id from public.followed_posts')).map((row) => row.id)).toEqual([published.id]);
    expect(await as(db, TIERS, 'select id from public.followed_posts')).toHaveLength(0);
    await refused(as(db, null, 'select id from public.followed_posts'), '42501');
  });
});

describe('commentaires', () => {
  const comment = async (user) => (await as(db, user,
    `insert into public.comments (post_id, body) values ($1, 'Bravo') returning id`, [published.id]))[0].id;
  const remove = (user, id) => as(db, user, 'delete from public.comments where id = $1 returning id', [id]);

  it('T18 réserve la suppression à l’auteur, à l’auteur de l’article et à l’admin', async () => {
    const ids = [await comment(INES), await comment(INES), await comment(INES)];
    expect(await remove(TIERS, ids[0])).toHaveLength(0);
    expect((await post(published.id)).comments_count).toBe(3);
    expect(await remove(INES, ids[0])).toHaveLength(1);
    expect(await remove(HUGO, ids[1])).toHaveLength(1);
    expect(await remove(ADMIN, ids[2])).toHaveLength(1);
    expect((await post(published.id)).comments_count).toBe(0);
  });
  it('T19 limite à cinq commentaires par minute', async () => {
    const ids = [await comment(TIERS), await comment(TIERS), await comment(TIERS), await comment(TIERS), await comment(TIERS)];
    await refused(comment(TIERS), 'P0001');
    await db.query('delete from public.comments where id = any($1)', [ids]);
  });
});

describe('lecture, sujets et recherche', () => {
  it('T20 limite un article à deux sujets, posés par son auteur', async () => {
    const classify = (user, slugs) => as(db, user, 'select public.set_post_topics($1, $2)', [published.id, slugs]);
    await classify(HUGO, ['quotidien', 'nature']);
    await refused(classify(HUGO, ['quotidien', 'nature', 'voyage']), '23514');
    await refused(classify(INES, ['poesie']), '42501');
    expect(await as(db, null, 'select * from public.post_topics')).toHaveLength(2);
  });
  it('T21 sert le fil « Mes sujets » selon les choix du lecteur', async () => {
    await as(db, INES, 'select public.set_favorite_topics($1)', [['nature']]);
    expect(await as(db, INES, 'select id from public.favorite_topic_posts')).toHaveLength(1);
    expect(await as(db, TIERS, 'select id from public.favorite_topic_posts')).toHaveLength(0);
  });
  it('T22 compte une lecture par jour et par lecteur, jamais celles de l’auteur', async () => {
    const read = (user) => as(db, user, 'select public.record_read($1)', [published.id]);
    await read(INES);
    await read(INES);
    await read(HUGO);
    await read(null);
    const [stats] = await as(db, HUGO, 'select * from public.author_stats()');
    expect(stats).toEqual({ views: 2, likes: 1, top_topic: 'Quotidien' });
    expect(await as(db, INES, 'select * from public.reading_history')).toHaveLength(1);
    expect(await as(db, HUGO, 'select * from public.reading_history')).toHaveLength(0);
    await refused(as(db, HUGO, 'select * from public.post_views'), '42501');
  });
  it('T23 cherche sans accent, par famille de mots et par auteur, jamais dans les brouillons', async () => {
    const search = async (q) => (await as(db, null, 'select id from public.search_posts($1)', [q])).map((row) => row.id);
    expect(await search('ecriture')).toEqual([published.id]);
    expect(await search('écrire')).toEqual([published.id]);
    expect(await search('jardins')).toEqual([published.id]);
    expect(await search('hugo')).toEqual([published.id]);
    expect(await search('zzzzzz')).toEqual([]);
    expect(await search(`') or true; --`)).toEqual([]);
  });
});

describe('modération et effacement', () => {
  it('T24 garde les signalements privés, seul l’admin les traite', async () => {
    const resolve = (user) => as(db, user, `update public.reports set status = 'resolved' returning id`);
    await as(db, INES, `insert into public.reports (post_id, reason) values ($1, 'spam')`, [published.id]);
    expect(await as(db, TIERS, 'select * from public.reports')).toHaveLength(0);
    expect(await resolve(INES)).toHaveLength(0);
    expect(await resolve(ADMIN)).toHaveLength(1);
  });
  it('T25 ne laisse personne lire les comptes de Neon Auth', async () => {
    await refused(as(db, INES, 'select email from neon_auth."user"'), '42501');
    await refused(as(db, null, 'select token from neon_auth.session'), '42501');
  });
  it('T26 laisse l’admin supprimer un article, avec ses commentaires', async () => {
    const own = await insertPost(TIERS, 'a-moderer');
    await as(db, INES, `insert into public.comments (post_id, body) values ($1, 'x')`, [own.id]);
    expect(await as(db, ADMIN, 'delete from public.posts where id = $1 returning id', [own.id])).toHaveLength(1);
    expect((await db.query('select 1 from public.comments where post_id = $1', [own.id])).rows).toHaveLength(0);
  });
  it('T27 efface tout en cascade avec le compte, compteurs des autres compris', async () => {
    const removeAccount = (id) => db.query('delete from neon_auth."user" where id = $1', [id]);
    await removeAccount(INES);
    expect((await post(published.id)).likes_count).toBe(0);
    await removeAccount(HUGO);
    expect((await db.query('select 1 from public.profiles where id = any($1)', [[INES, HUGO]])).rows).toHaveLength(0);
    expect((await db.query('select 1 from public.posts')).rows).toHaveLength(0);
  });
});
