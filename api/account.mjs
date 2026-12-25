import { json } from '../server/http.mjs';
import { avatars, checkPassword, isSameOrigin, query, readUser } from '../server/neon.mjs';

/**
 * DELETE /api/account : supprime le compte de la personne connectée.
 *
 * Contrat : 200 { ok: true } · 400 corps illisible · 401 session absente ou expirée
 *           403 autre site, ou mot de passe incorrect · 405 autre méthode (en-tête Allow)
 *           429 trop d'essais · 500 erreur interne.
 * L'identifiant vient de la session vérifiée, jamais du corps : personne ne peut supprimer un autre compte.
 * @param {Request} request - Requête HTTP.
 * @returns {Promise<Response>} Réponse JSON.
 */
const handle = async (request) => {
  if (request.method !== 'DELETE') return json(405, { error: 'Méthode non autorisée' }, { Allow: 'DELETE' });
  if (!isSameOrigin(request)) return json(403, { error: 'Origine refusée' });

  try {
    const user = await readUser(request);
    if (!user) return json(401, { error: 'Connexion requise' });

    const body = await request.json().catch(() => null);
    if (typeof body?.password !== 'string') return json(400, { error: 'Mot de passe requis' });
    const check = await checkPassword(user.email, body.password, new URL(request.url).origin);
    if (check === 'wrong') return json(403, { error: 'Mot de passe incorrect' });
    if (check === 'limited') return json(429, { error: 'Trop de tentatives' });

    // Les fichiers ne suivent pas la cascade SQL : on les retire d'abord
    await avatars.removeAll(user.id);
    // Sessions, profil, articles, commentaires : tout le reste part en cascade
    await query('delete from neon_auth."user" where id = $1', [user.id]);
    return json(200, { ok: true });
  } catch (error) {
    // Le détail reste dans les journaux ; la réponse n'apprend rien sur l'infrastructure
    console.error('account-delete', error);
    return json(500, { error: 'Erreur interne' });
  }
};

export default { fetch: handle };
