import { createHash } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import { neon } from '@neondatabase/serverless';

/**
 * Accès de nos fonctions à Neon. Trois niveaux de droits, du plus faible au plus fort :
 * visiteur (Data API), personne connectée (son cookie), propriétaire de la base (DATABASE_URL).
 */

/** Lit une variable d'environnement obligatoire. */
const env = (name) => {
  if (!process.env[name]) throw new Error(`Variable manquante : ${name}`);
  return process.env[name];
};

/** Un service lent ne doit pas bloquer la fonction jusqu'à sa limite. */
const TIMEOUT = 8000;

let visitor = { token: '', expiresAt: 0 };

/** Jeton de visiteur, partagé par toutes les requêtes que traite cette instance. */
const visitorToken = async (signal) => {
  if (visitor.expiresAt - 60_000 > Date.now()) return visitor.token;
  const response = await fetch(`${env('NEON_AUTH_BASE_URL')}/token/anonymous`, { signal });
  if (!response.ok) throw new Error(`token/anonymous : ${response.status}`);
  const { token } = await response.json();
  const { iat, exp } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url'));
  visitor = { token, expiresAt: Date.now() + (exp - iat) * 1000 };
  return token;
};

/**
 * Lit une table avec les droits d'un visiteur : la RLS s'applique, un brouillon reste invisible.
 * @param {string} table - Table ou vue.
 * @param {Record<string, string>} query - Paramètres PostgREST.
 * @param {number} [timeout] - Attente maximale en millisecondes.
 * @returns {Promise<object[]>} Lignes.
 */
export const readAsVisitor = async (table, query, timeout = TIMEOUT) => {
  const signal = AbortSignal.timeout(timeout);
  const headers = { Authorization: `Bearer ${await visitorToken(signal)}` };
  const response = await fetch(`${env('NEON_DATA_API_URL')}/${table}?${new URLSearchParams(query)}`, { headers, signal });
  if (!response.ok) throw new Error(`${table} : ${response.status}`);
  return response.json();
};

/**
 * Une page d'un autre site ne peut pas agir au nom de la personne connectée (CSRF) :
 * le navigateur joint l'en-tête Origin à toute requête qui modifie, et une page ne peut pas le falsifier.
 * @param {Request} request - Requête reçue.
 * @returns {boolean} Vrai si elle vient de notre site.
 */
export const isSameOrigin = (request) => request.headers.get('Origin') === new URL(request.url).origin;

/**
 * Cookies de Neon Auth présents dans la requête : les autres cookies du site ne regardent pas Neon.
 * @param {Request} request - Requête reçue.
 * @returns {string} En-tête Cookie, vide si la personne n'est pas connectée.
 */
export const authCookies = (request) => (request.headers.get('Cookie') ?? '')
  .split(/;\s*/).filter((part) => part.includes('neon-auth.')).join('; ');

/**
 * Identifie la personne par son cookie de session, vérifié par Neon Auth et jamais par nous.
 * @param {Request} request - Requête reçue.
 * @returns {Promise<{ id: string, email: string }|null>} Personne connectée, ou null.
 */
export const readUser = async (request) => {
  const cookie = authCookies(request);
  if (!cookie) return null;
  // Sans cache : une session fermée est refusée tout de suite
  const response = await fetch(`${env('NEON_AUTH_BASE_URL')}/get-session?disableCookieCache=true`, {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(TIMEOUT),
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`get-session : ${response.status}`);
  return (await response.json())?.user ?? null;
};

/**
 * Vérifie un mot de passe en tentant une connexion.
 * @param {string} email - Adresse de la personne.
 * @param {string} password - Mot de passe à vérifier.
 * @param {string} origin - Origine du site, exigée par Neon Auth.
 * @returns {Promise<'ok'|'wrong'|'limited'>} Résultat.
 */
export const checkPassword = async (email, password, origin) => {
  const response = await fetch(`${env('NEON_AUTH_BASE_URL')}/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (response.ok) return 'ok';
  if (response.status === 401) return 'wrong';
  if (response.status === 429) return 'limited';
  throw new Error(`sign-in : ${response.status}`);
};

/**
 * Exécute une requête avec les droits du propriétaire de la base : la RLS ne s'applique pas.
 * L'identifiant passé doit donc toujours venir de readUser.
 * @param {string} text - Requête paramétrée.
 * @param {unknown[]} params - Paramètres.
 * @returns {Promise<Record<string, any>[]>} Lignes.
 */
export const query = (text, params) => neon(env('DATABASE_URL')).query(text, params);

/** Appelle le stockage (API S3) avec une requête signée. */
const storage = async (method, path, { body, headers = {} } = {}) => {
  const client = new AwsClient({
    accessKeyId: env('NEON_STORAGE_KEY_ID'), secretAccessKey: env('NEON_STORAGE_SECRET'),
    region: env('NEON_STORAGE_REGION'), service: 's3', retries: 1,
  });
  const response = await client.fetch(`${env('NEON_STORAGE_ENDPOINT')}/avatars${path}`, {
    method,
    body,
    headers: { ...headers, 'X-Amz-Content-Sha256': createHash('sha256').update(body ?? '').digest('hex') },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) throw new Error(`stockage ${method} : ${response.status}`);
  return response;
};

/** Fichiers du bucket « avatars ». Un chemin commence toujours par l'identifiant du propriétaire. */
export const avatars = {
  /** @param {string} path - Chemin. @param {Uint8Array} bytes - Image WebP. @returns {Promise<void>} */
  async save(path, bytes) {
    // Le nom change à chaque photo : le fichier peut rester en cache pour toujours
    const headers = { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable' };
    await storage('PUT', `/${path}`, { body: bytes, headers });
  },

  /** @param {string} path - Chemin. @returns {Promise<void>} */
  async remove(path) { await storage('DELETE', `/${path}`); },

  /**
   * Retire tous les fichiers d'une personne, y compris un envoi interrompu que son profil ne cite pas.
   * @param {string} userId - Identifiant de la personne.
   * @returns {Promise<void>}
   */
  async removeAll(userId) {
    const list = await (await storage('GET', `?list-type=2&prefix=${encodeURIComponent(`${userId}/`)}`)).text();
    // Nos chemins ne contiennent aucun caractère que le XML échapperait
    await Promise.all([...list.matchAll(/<Key>([^<]+)<\/Key>/g)].map(([, path]) => avatars.remove(path)));
  },
};
