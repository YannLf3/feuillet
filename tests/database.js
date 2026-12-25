import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { unaccent } from '@electric-sql/pglite/contrib/unaccent';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const MIGRATIONS = new URL('../supabase/migrations/', import.meta.url);

/** Ce que Supabase fournit d'office : rôles, auth.users, auth.uid() et Storage. */
const SUPABASE_STUB = `
  create role anon nologin; create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema extensions; create schema auth; create schema storage;
  grant usage on schema public, extensions, auth, storage to anon, authenticated, service_role;
  create table auth.users (id uuid primary key default gen_random_uuid(), raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id bigint generated always as identity primary key,
    bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant select, insert on storage.objects to authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as
    $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
`;

/**
 * Crée une base vierge en mémoire et y rejoue toutes les migrations, dans l'ordre.
 * @returns {Promise<PGlite>} Base prête à tester.
 */
export const createDatabase = async () => {
  const db = await PGlite.create({ extensions: { unaccent, pg_trgm } });
  await db.exec(SUPABASE_STUB);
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
  await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`);
  return (await tx.query(sql, params)).rows;
});
