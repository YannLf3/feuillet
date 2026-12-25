const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Échappe une valeur pour un attribut ou un texte HTML.
 * @param {unknown} value - Valeur.
 * @returns {string} Texte sûr.
 */
const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char]);

/**
 * Injecte le titre et le chapô de l'article dans p.html avant de le servir : les messageries et
 * réseaux sociaux n'exécutent pas le JavaScript. En cas de souci, la page est servie telle quelle.
 * @param {Request} request - Requête de la page.
 * @param {{ next: () => Promise<Response>, params: Record<string, string> }} context - Contexte Netlify.
 * @returns {Promise<Response>} Page HTML.
 */
export default async (request, context) => {
  const response = await context.next();
  const [, , username, slug] = new URL(request.url).pathname.split('/');
  const isPage = response.headers.get('content-type')?.includes('text/html');
  if (!isPage || !/^[a-z0-9_]{3,24}$/.test(username) || !/^[a-z0-9-]{1,160}$/.test(slug)) return response;
  const page = await response.text();
  /** @param {string} html - Corps. @returns {Response} Réponse aux en-têtes d'origine. */
  const reply = (html) => {
    const headers = new Headers(response.headers);
    // La longueur et l'empreinte décrivaient le fichier d'origine
    headers.delete('content-length');
    headers.delete('etag');
    return new Response(html, { status: response.status, headers });
  };
  try {
    const url = new URL('/rest/v1/posts', Netlify.env.get('VITE_SUPABASE_URL'));
    url.search = new URLSearchParams({
      select: 'title,excerpt,author:profiles!posts_author_id_fkey!inner(username,display_name)',
      'author.username': `eq.${username}`, slug: `eq.${slug}`, status: 'eq.published', limit: '1',
    });
    const api = await fetch(url, {
      headers: { apikey: Netlify.env.get('VITE_SUPABASE_PUBLISHABLE_KEY') },
      // Mieux vaut un aperçu absent qu'une page lente
      signal: AbortSignal.timeout(1500),
    });
    const [post] = api.ok ? await api.json() : [];
    if (!post) return reply(page);
    const title = escape(`${post.title} — Feuillet`);
    const description = escape(post.excerpt || `Un article de ${post.author.display_name} sur Feuillet.`);
    const { origin, pathname } = new URL(request.url);
    // Fonctions de remplacement : un « $& » dans un titre n'est jamais interprété
    return reply(page
      .replace(/<title>[^<]*<\/title>/, () => `<title>${title}</title>
  <link rel="canonical" href="${origin}${pathname}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="Feuillet">
  <meta property="og:locale" content="fr_FR">
  <meta property="og:title" content="${escape(post.title)}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${origin}${pathname}">
  <meta property="og:image" content="${origin}/icon-512.png">
  <meta name="twitter:card" content="summary">`)
      .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${description}">`));
  } catch (error) {
    console.error('post-preview', error);
    return reply(page);
  }
};

/** Routes concernées. */
export const config = { path: '/p/*' };
