import { unwrap } from './errors.js';
import { supabase } from './supabase.js';

/** Articles demandés à chaque chargement. */
export const PAGE_SIZE = 10;

/**
 * Colonnes d'une carte d'article. Le corps n'en fait pas partie : il pèserait pour rien.
 * La clé étrangère est nommée, car posts et profiles sont aussi reliés par likes et bookmarks.
 */
export const CARD_FIELDS = `id, title, excerpt, slug, status, published_at, likes_count, comments_count, reading_minutes,
  author:profiles!posts_author_id_fkey(username, display_name, avatar_url),
  topics:post_topics(position, topic:topics(slug, label))`;

/**
 * Exécute une requête d'articles pour une page donnée.
 * @param {any} query - Requête PostgREST déjà filtrée et triée.
 * @param {number} offset - Nombre d'articles déjà reçus.
 * @returns {Promise<object[]>} Articles bruts.
 */
export const fetchPage = async (query, offset) =>
  unwrap(await query.range(offset, offset + PAGE_SIZE - 1));

/**
 * Parmi des articles affichés, lesquels l'utilisateur aime-t-il ? Une seule requête (pas de N+1).
 * @param {number[]} ids - Identifiants affichés.
 * @returns {Promise<Set<number>>} Identifiants aimés.
 */
export const fetchLikedIds = async (ids) => {
  if (!ids.length) return new Set();
  const rows = unwrap(await supabase.from('likes').select('post_id').in('post_id', ids));
  return new Set(rows.map((row) => row.post_id));
};
