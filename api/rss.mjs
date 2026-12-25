import { json } from '../server/http.mjs';
import { readAsVisitor } from '../server/neon.mjs';
import { buildFeed } from '../server/rss.mjs';

/**
 * GET /rss.xml : les 20 derniers articles publiés, lus avec les droits d'un visiteur.
 * @param {Request} request - Requête HTTP.
 * @returns {Promise<Response>} Flux RSS, en cache dix minutes.
 */
const handle = async (request) => {
  if (request.method !== 'GET') return json(405, { error: 'Méthode non autorisée' }, { Allow: 'GET' });
  try {
    const posts = await readAsVisitor('posts', {
      select: 'title,excerpt,slug,published_at,author:profiles!posts_author_id_fkey(username,display_name)',
      status: 'eq.published', order: 'published_at.desc', limit: '20',
    });
    return new Response(buildFeed(new URL(request.url).origin, posts), {
      headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=600, s-maxage=600' },
    });
  } catch (error) {
    console.error('rss', error);
    return json(500, { error: 'Erreur interne' });
  }
};

// vercel.json sert cette fonction sur /rss.xml
export default { fetch: handle };
