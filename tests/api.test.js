import { neonConfig } from '@neondatabase/serverless';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import account from '../api/account.mjs';
import auth from '../api/auth.mjs';
import avatar from '../api/avatar.mjs';
import rss from '../api/rss.mjs';
import { createFakeNeon } from '../scripts/fake-neon.js';
import { as } from './database.js';

const ORIGIN = 'http://feuillet.test';
const PASSWORD = 'motdepasse-de-test';
const WEBP = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(40)]);

let neon;
let ines;
let hugo;

/** Ouvre une session et renvoie son cookie. */
const signIn = async (email, password = PASSWORD) => {
  const response = await fetch(`${ORIGIN}/neondb/auth/sign-in/email`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ email, password }),
  });
  return response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
};
const createPerson = async (username) => {
  const email = `${username}@example.com`;
  const id = await neon.addUser({ email, password: PASSWORD, username, display_name: username });
  return { id, cookie: await signIn(email) };
};
/** Appelle une fonction comme le ferait la page d'un membre. */
const call = async (api, method, { cookie = '', origin = ORIGIN, body } = {}) => {
  const response = await api.fetch(new Request(`${ORIGIN}/api`, { method, body, headers: { Cookie: cookie, Origin: origin } }));
  return { status: response.status, body: await response.json() };
};
const avatarOf = async (id) => (await neon.db.query('select avatar_url from public.profiles where id = $1', [id])).rows[0]?.avatar_url;
const fileStatus = async (path) => (await fetch(`${ORIGIN}/avatars/${path}`)).status;

beforeAll(async () => {
  Object.assign(process.env, {
    NEON_AUTH_BASE_URL: `${ORIGIN}/neondb/auth`, NEON_DATA_API_URL: `${ORIGIN}/neondb/rest/v1`,
    NEON_STORAGE_ENDPOINT: ORIGIN, NEON_STORAGE_REGION: 'local', NEON_STORAGE_KEY_ID: 'local', NEON_STORAGE_SECRET: 'local',
    DATABASE_URL: 'postgresql://local:local@localhost/neondb',
  });
  neonConfig.fetchEndpoint = `${ORIGIN}/sql`;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  neon = await createFakeNeon(ORIGIN);
  // Aucune requête ne sort de ce processus : tout va à la doublure
  vi.stubGlobal('fetch', (input, init) => neon.handle(new Request(input, init)));
  ines = await createPerson('ines');
  hugo = await createPerson('hugo');
}, 60_000);
afterAll(() => vi.unstubAllGlobals());

describe('photo', () => {
  it('A01 refuse sans session, depuis un autre site ou avec une autre méthode', async () => {
    expect((await call(avatar, 'PUT', { body: WEBP })).status).toBe(401);
    expect((await call(avatar, 'PUT', { cookie: ines.cookie, origin: 'https://pirate.test', body: WEBP })).status).toBe(403);
    expect((await call(avatar, 'POST', { cookie: ines.cookie, body: WEBP })).status).toBe(405);
  });
  it('A02 refuse un fichier trop lourd ou qui n’est pas un WebP', async () => {
    expect((await call(avatar, 'PUT', { cookie: ines.cookie, body: '<svg onload="alert(1)"/>' })).status).toBe(415);
    expect((await call(avatar, 'PUT', { cookie: ines.cookie, body: Buffer.concat([WEBP, Buffer.alloc(400_000)]) })).status).toBe(413);
    expect(await avatarOf(ines.id)).toBeNull();
  });
  it('A03 range la photo chez son propriétaire, et efface l’ancienne', async () => {
    const first = (await call(avatar, 'PUT', { cookie: ines.cookie, body: WEBP })).body.avatar_url;
    expect(first.startsWith(`${ines.id}/`)).toBe(true);
    expect(await fileStatus(first)).toBe(200);
    const second = (await call(avatar, 'PUT', { cookie: ines.cookie, body: WEBP })).body.avatar_url;
    expect(await avatarOf(ines.id)).toBe(second);
    expect(await fileStatus(first)).toBe(404);
    expect(await call(avatar, 'DELETE', { cookie: ines.cookie })).toEqual({ status: 200, body: { avatar_url: null } });
    expect(await fileStatus(second)).toBe(404);
  });
});

describe('relais de connexion', () => {
  const relay = (path, { method = 'GET', origin = ORIGIN, cookie = '', body } = {}) => auth.fetch(new Request(
    `${ORIGIN}/api/auth?path=${path}`,
    { method, body, headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie, 'X-Forwarded-Host': 'feuillet.test' } },
  ));
  const login = JSON.stringify({ email: 'hugo@example.com', password: PASSWORD });

  it('A07 ouvre la session avec un cookie réservé à notre site', async () => {
    const response = await relay('sign-in/email', { method: 'POST', body: login });
    expect(response.status).toBe(200);
    const [cookie] = response.headers.getSetCookie();
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).not.toMatch(/SameSite=None|Domain=|Partitioned/i);
    const session = await relay('get-session', { cookie: cookie.split(';')[0] });
    expect((await session.json()).user.id).toBe(hugo.id);
    expect(session.headers.get('set-auth-jwt')).toBeTruthy();
  });
  it('A08 ne relaie ni une autre route, ni une autre méthode, ni un autre site', async () => {
    expect((await relay('admin/list-users')).status).toBe(404);
    expect((await relay('../rest/v1/posts')).status).toBe(404);
    expect((await relay('constructor')).status).toBe(404);
    expect((await relay('sign-in/email')).status).toBe(405);
    expect((await relay('sign-in/email', { method: 'POST', body: login, origin: 'https://pirate.test' })).status).toBe(403);
  });
});

describe('flux RSS', () => {
  it('A04 ne contient que les articles publiés', async () => {
    const insert = (title, status) => as(neon.db, hugo.id,
      `insert into public.posts (title, body, slug, status) values ($1, 'Texte', $2, $3)`, [title, status, status]);
    await insert('Visible', 'published');
    await insert('Secret', 'draft');
    const feed = await (await rss.fetch(new Request(`${ORIGIN}/rss.xml`))).text();
    expect(feed).toContain('Visible');
    expect(feed).not.toContain('Secret');
  });
});

describe('suppression du compte', () => {
  const remove = (options) => call(account, 'DELETE', options);
  const body = JSON.stringify({ password: PASSWORD });
  const count = async (table, id) => (await neon.db.query(`select 1 from ${table} where id = $1`, [id])).rows.length;

  it('A05 refuse sans session, depuis un autre site, sans mot de passe ou avec un mauvais', async () => {
    expect((await remove({ body })).status).toBe(401);
    expect((await remove({ cookie: ines.cookie, origin: 'https://pirate.test', body })).status).toBe(403);
    expect((await remove({ cookie: ines.cookie, body: '{}' })).status).toBe(400);
    expect((await remove({ cookie: ines.cookie, body: '{"password":"mauvais"}' })).status).toBe(403);
    expect(await count('public.profiles', ines.id)).toBe(1);
  });
  it('A06 efface le compte, le profil et la photo, sans toucher aux autres', async () => {
    const { body: { avatar_url: path } } = await call(avatar, 'PUT', { cookie: ines.cookie, body: WEBP });
    // Un identifiant glissé dans le corps ne change pas la cible
    expect((await remove({ cookie: ines.cookie, body: JSON.stringify({ password: PASSWORD, id: hugo.id }) })).status).toBe(200);
    expect(await count('neon_auth."user"', ines.id)).toBe(0);
    expect(await count('public.profiles', ines.id)).toBe(0);
    expect(await fileStatus(path)).toBe(404);
    expect(await count('public.profiles', hugo.id)).toBe(1);
    expect(await remove({ cookie: ines.cookie, body })).toMatchObject({ status: 401 });
  });
});
