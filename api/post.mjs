const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Échappe une valeur pour un attribut ou un texte HTML.
 * @param {unknown} value - Valeur.
 * @returns {string} Texte sûr.
 */
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char]);

/**
 * Lit p.html sur le déploiement en cours. Le cookie sert seulement à franchir la protection
 * des déploiements d'essai de Vercel ; en production, le site n'en pose aucun.
 * @param {string} origin - Origine du site.
 * @param {string|null} cookie - Cookies de la requête.
 * @returns {Promise<string>} HTML de la page.
 */
const readPage = async (origin, cookie) => {
  const response = await fetch(new URL('/p.html', origin), { headers: cookie ? { cookie } : {}, redirect: 'manual' });
  if (!response.ok) throw new Error(`p.html : ${response.status}`);
  return response.text();
};

/**
 * Lit le titre et le chapô d'un article publié, avec les droits d'un visiteur.
 * @param {string} username - Pseudo de l'auteur.
 * @param {string} slug - Slug de l'article.
 * @returns {Promise<object|null>} Article, ou null s'il est introuvable ou si la base tarde.
 */
const readPost = async (username, slug) => {
  if (!/^[a-z0-9_]{3,24}$/.test(username) || !/^[a-z0-9-]{1,160}$/.test(slug)) return null;
  try {
    const url = new URL('/rest/v1/posts', process.env.VITE_SUPABASE_URL);
    url.search = new URLSearchParams({
      select: 'title,excerpt,author:profiles!posts_author_id_fkey!inner(username,display_name)',
      'author.username': `eq.${username}`, slug: `eq.${slug}`, status: 'eq.published', limit: '1',
    });
    const response = await fetch(url, {
      headers: { apikey: process.env.VITE_SUPABASE_PUBLISHABLE_KEY },
      // Mieux vaut un aperçu absent qu'une page lente
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) throw new Error(`posts : ${response.status}`);
    return (await response.json())[0] ?? null;
  } catch (error) {
    console.error('post', error);
    return null;
  }
};

/**
 * Sert /p/:pseudo/:slug : p.html, avec le titre et le chapô de l'article dans l'en-tête.
 * Les messageries et réseaux sociaux n'exécutent pas le JavaScript.
 * @param {Request} request - Requête de la page.
 * @returns {Promise<Response>} Page HTML.
 */
const handle = async (request) => {
  const { origin, pathname, searchParams } = new URL(request.url);
  // Selon l'hébergeur, l'adresse reçue est celle d'origine ou celle de la réécriture
  const parts = pathname.split('/');
  const username = searchParams.get('pseudo') ?? parts[2] ?? '';
  const slug = searchParams.get('slug') ?? parts[3] ?? '';
  const [page, post] = await Promise.all([readPage(origin, request.headers.get('cookie')), readPost(username, slug)]);
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=60' };
  if (!post) return new Response(page, { headers });

  const address = `${origin}/p/${username}/${slug}`;
  const title = escape(post.title);
  const description = escape(post.excerpt || `Un article de ${post.author.display_name} sur Feuillet.`);
  // Fonctions de remplacement : un « $& » dans un titre n'est jamais interprété
  return new Response(page
    .replace(/<title>[^<]*<\/title>/, () => `<title>${title} — Feuillet</title>
  <link rel="canonical" href="${address}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Feuillet">
  <meta property="og:locale" content="fr_FR">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${address}">
  <meta property="og:image" content="${origin}/icon-512.png">
  <meta name="twitter:card" content="summary">`)
    .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${description}">`), { headers });
};

export default { fetch: handle };
