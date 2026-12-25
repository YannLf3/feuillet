import { createClient } from '@supabase/supabase-js';
import { json } from '../server/http.mjs';
import { buildFeed } from '../server/rss.mjs';

/**
 * GET /rss.xml : les 20 derniers articles publiés, lus avec les droits d'un visiteur (clé publique).
 * @param {Request} request - Requête HTTP.
 * @returns {Promise<Response>} Flux RSS, en cache dix minutes.
 */
const handle = async (request) => {
  if (request.method !== 'GET') return json(405, { error: 'Méthode non autorisée' }, { Allow: 'GET' });
  try {
    const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key } = process.env;
    const { data, error } = await createClient(url, key, { auth: { persistSession: false } })
      .from('posts')
      .select('title, excerpt, slug, published_at, author:profiles!posts_author_id_fkey(username, display_name)')
      .eq('status', 'published').order('published_at', { ascending: false }).limit(20);
    if (error) throw error;
    return new Response(buildFeed(new URL(request.url).origin, data), {
      headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': 'public, max-age=600, s-maxage=600' },
    });
  } catch (error) {
    console.error('rss', error);
    return json(500, { error: 'Erreur interne' });
  }
};

// vercel.json sert cette fonction sur /rss.xml
export default { fetch: handle };
