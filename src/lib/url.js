/** Règle de gestion RG2, identique au CHECK de profiles.username. */
export const USERNAME_PATTERN = /^[a-z0-9_]{3,24}$/;
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * URL publique d'un article.
 * @param {string} username - Pseudo de l'auteur.
 * @param {string} slug - Slug de l'article.
 * @returns {string} Chemin absolu.
 */
export const postUrl = (username, slug) => `/p/${username}/${slug}`;

/**
 * URL publique d'un carnet.
 * @param {string} username - Pseudo.
 * @returns {string} Chemin absolu.
 */
export const profileUrl = (username) => `/u/${username}`;

/**
 * Découpe /p/:pseudo/:slug et valide chaque morceau avant toute requête.
 * @param {string} pathname - location.pathname.
 * @returns {{ username: string, slug: string }|null} null si le chemin est invalide.
 */
export const parsePostPath = (pathname) => {
  const [, prefix, username = '', slug = '', ...rest] = pathname.replace(/\/$/, '').split('/');
  const valid = prefix === 'p' && !rest.length && USERNAME_PATTERN.test(username) && SLUG_PATTERN.test(slug);
  return valid ? { username, slug } : null;
};

/**
 * Découpe /u/:pseudo.
 * @param {string} pathname - location.pathname.
 * @returns {string|null} Pseudo, ou null si le chemin est invalide.
 */
export const parseProfilePath = (pathname) => {
  const [, prefix, username = '', ...rest] = pathname.replace(/\/$/, '').split('/');
  return prefix === 'u' && !rest.length && USERNAME_PATTERN.test(username) ? username : null;
};

/**
 * Valide la destination après connexion : même origine uniquement (protection contre l'open redirect).
 * @param {string|null} next - Valeur brute de ?next=.
 * @param {string} origin - location.origin.
 * @returns {string} Chemin interne sûr, « / » par défaut.
 */
export const safeNext = (next, origin) => {
  if (!next) return '/';
  try {
    // Le constructeur URL résout « //pirate.example » et « /\pirate.example » comme le navigateur
    const target = new URL(next, origin);
    if (target.origin !== origin || target.pathname === '/auth.html') return '/';
    return target.pathname + target.search + target.hash;
  } catch {
    return '/';
  }
};

/**
 * Adresse de connexion qui ramène ensuite à la page courante.
 * @param {{ pathname: string, search: string }} location - Adresse courante.
 * @returns {string} URL de auth.html.
 */
export const loginUrl = ({ pathname, search }) =>
  `/auth.html?next=${encodeURIComponent(pathname + search)}`;

/**
 * URL publique d'un avatar du bucket « avatars ».
 * @param {string|null} path - Chemin enregistré dans profiles.avatar_url.
 * @returns {string} URL, ou chaîne vide s'il n'y a pas d'image.
 */
export const avatarUrl = (path) =>
  (path ? `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/avatars/${path}` : '');
