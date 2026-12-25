import { json } from '../server/http.mjs';
import { avatars, isSameOrigin, query, readUser } from '../server/neon.mjs';

/** Le navigateur envoie un petit carré : 300 Ko laissent une large marge. */
const MAX_BYTES = 300 * 1024;

/** Reconnaît un WebP à ses premiers octets : le type annoncé par le client ne prouve rien. */
const isWebp = (bytes) => bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP';

/**
 * Enregistre le nouveau chemin et renvoie l'ancien. Aucune ligne : la personne n'a pas de profil.
 * @param {string} userId - Personne connectée.
 * @param {string|null} path - Nouveau chemin.
 * @returns {Promise<{ previous: string|null }|undefined>} Ancien chemin.
 */
const replacePath = async (userId, path) => (await query(
  `with old as (select id, avatar_url from public.profiles where id = $1 for update)
   update public.profiles p set avatar_url = $2 from old where p.id = old.id returning old.avatar_url as previous`,
  [userId, path],
))[0];

/**
 * PUT /api/avatar : remplace la photo de la personne connectée. DELETE : la retire.
 *
 * Contrat : 200 { avatar_url } · 401 session absente · 403 autre site · 405 autre méthode (en-tête Allow)
 *           409 profil pas encore créé · 413 fichier trop lourd · 415 autre chose qu'un WebP · 500 erreur interne.
 * @param {Request} request - Requête HTTP.
 * @returns {Promise<Response>} Réponse JSON.
 */
const handle = async (request) => {
  if (!['PUT', 'DELETE'].includes(request.method)) return json(405, { error: 'Méthode non autorisée' }, { Allow: 'PUT, DELETE' });
  if (!isSameOrigin(request)) return json(403, { error: 'Origine refusée' });

  try {
    const user = await readUser(request);
    if (!user) return json(401, { error: 'Connexion requise' });

    let path = null;
    if (request.method === 'PUT') {
      if (Number(request.headers.get('Content-Length')) > MAX_BYTES) return json(413, { error: 'Image trop lourde' });
      const bytes = Buffer.from(await request.arrayBuffer());
      if (bytes.length > MAX_BYTES) return json(413, { error: 'Image trop lourde' });
      if (!isWebp(bytes)) return json(415, { error: 'Image WebP attendue' });
      path = `${user.id}/avatar-${Date.now()}.webp`;
      await avatars.save(path, bytes);
    }

    const replaced = await replacePath(user.id, path);
    const unused = replaced ? replaced.previous : path;
    // Un fichier oublié n'empêche rien : il partira au plus tard avec le compte
    if (unused) await avatars.remove(unused).catch((error) => console.error('avatar-clean', error));
    return replaced ? json(200, { avatar_url: path }) : json(409, { error: 'Profil inexistant' });
  } catch (error) {
    console.error('avatar', error);
    return json(500, { error: 'Erreur interne' });
  }
};

export default { fetch: handle };
