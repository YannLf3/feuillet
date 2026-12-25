import { fetchWithToken, NeonPostgrestClient } from '@neon/postgrest-js';
import { getToken } from './auth.js';

/**
 * Client unique de la base (Neon Data API, compatible PostgREST), servi sous notre adresse.
 * Aucune clé ici : chaque requête porte un jeton, et ce sont les GRANT et la RLS qui protègent.
 */
export const db = new NeonPostgrestClient({
  dataApiUrl: `${location.origin}/api/rest`,
  options: { global: { fetch: fetchWithToken(getToken) } },
});
