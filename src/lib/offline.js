/** Articles publiés déjà lus, relisibles hors ligne sur cet appareil. */
const CACHE_NAME = 'feuillet-articles';
const MAX_ARTICLES = 20;

/**
 * Clé de cache d'un article (une URL fictive, jamais demandée au réseau).
 * @param {string} username - Pseudo de l'auteur.
 * @param {string} slug - Slug de l'article.
 * @returns {string} Clé.
 */
const keyOf = (username, slug) => `/offline/${username}/${slug}`;

/**
 * Garde une copie d'un article PUBLIC. Aucune réponse authentifiée n'est mise en cache :
 * l'appelant ne transmet que les champs visibles par un visiteur.
 * @param {string} username - Pseudo de l'auteur.
 * @param {string} slug - Slug de l'article.
 * @param {object} article - Champs publics.
 * @returns {Promise<void>}
 */
export const saveArticle = async (username, slug, article) => {
  if (!('caches' in window)) return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(keyOf(username, slug), Response.json(article));
  const keys = await cache.keys();
  // Les clés sont rendues dans l'ordre d'ajout : on retire les plus anciennes
  await Promise.all(keys.slice(0, -MAX_ARTICLES).map((key) => cache.delete(key)));
};

/**
 * Relit la copie locale d'un article.
 * @param {string} username - Pseudo de l'auteur.
 * @param {string} slug - Slug de l'article.
 * @returns {Promise<object|null>} Article, ou null s'il n'a jamais été lu ici.
 */
export const readArticle = async (username, slug) => {
  if (!('caches' in window)) return null;
  const response = await (await caches.open(CACHE_NAME)).match(keyOf(username, slug));
  return response ? response.json() : null;
};

/**
 * Efface toutes les copies : à la déconnexion, l'appareil ne garde aucune trace de lecture.
 * @returns {Promise<void>}
 */
export const clearArticles = async () => {
  if ('caches' in window) await caches.delete(CACHE_NAME);
};
