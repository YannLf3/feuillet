import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const MIGRATIONS = new URL('../db/migrations/', import.meta.url);

/**
 * Ce que Neon fournit d'office : rôles de la Data API, auth.uid() et les tables de Neon Auth.
 * Le GRANT par défaut est volontaire : Neon ouvre toute nouvelle table aux membres, et nos
 * migrations doivent la refermer.
 */
const NEON_STUB = `
  create role anonymous nologin; create role authenticated nologin;
  create schema auth; create schema neon_auth;
  grant usage on schema public, auth to anonymous, authenticated;
  alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
  create function auth.uid() returns uuid language sql stable as
    $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  create table neon_auth."user" (id uuid primary key default gen_random_uuid(), name text not null,
    email text not null unique, "emailVerified" boolean not null default false, image text,
    "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now());
  create table neon_auth.session (id uuid primary key default gen_random_uuid(), "expiresAt" timestamptz not null,
    token text not null unique, "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now(),
    "ipAddress" text, "userAgent" text, "userId" uuid not null references neon_auth."user" (id) on delete cascade);
  create table neon_auth.account (id uuid primary key default gen_random_uuid(), "accountId" text not null,
    "providerId" text not null, "userId" uuid not null references neon_auth."user" (id) on delete cascade,
    "accessToken" text, "refreshToken" text, "idToken" text, "accessTokenExpiresAt" timestamptz,
    "refreshTokenExpiresAt" timestamptz, scope text, password text,
    "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now());
  create table neon_auth.verification (id uuid primary key default gen_random_uuid(), identifier text not null,
    value text not null, "expiresAt" timestamptz not null,
    "createdAt" timestamptz not null default now(), "updatedAt" timestamptz not null default now());
  create table neon_auth.jwks (id uuid primary key default gen_random_uuid(), "publicKey" text not null,
    "privateKey" text not null, "createdAt" timestamptz not null default now(), "expiresAt" timestamptz,
    alg text, crv text);
`;

/**
 * Crée une base vierge en mémoire et y rejoue toutes les migrations, dans l'ordre.
 * @returns {Promise<PGlite>} Base prête à tester.
 */
export const createDatabase = async () => {
  const db = await PGlite.create({ extensions: { unaccent, pg_trgm } });
  await db.exec(NEON_STUB);
  const sql = readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()
    .map((name) => readFileSync(new URL(name, MIGRATIONS), 'utf8')).join('\n');
  await db.exec(sql);
  return db;
};

/**
 * Exécute une requête en endossant le rôle d'un visiteur (null) ou d'un utilisateur.
 * @param {PGlite} db - Base de test.
 * @param {string|null} userId - Identifiant du compte, ou null pour un visiteur anonyme.
 * @param {string} sql - Requête.
 * @param {unknown[]} [params=[]] - Paramètres.
 * @returns {Promise<Record<string, any>[]>} Lignes renvoyées.
 */
export const as = (db, userId, sql, params = []) => db.transaction(async (tx) => {
  const claims = userId ? JSON.stringify({ sub: userId, role: 'authenticated' }) : '';
  await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
  await tx.exec(`set local role ${userId ? 'authenticated' : 'anonymous'}`);
  return (await tx.query(sql, params)).rows;
});
