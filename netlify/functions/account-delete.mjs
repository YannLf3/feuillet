import { createClient } from '@supabase/supabase-js';
import { json } from '../lib/http.mjs';

/** Un serveur ne garde aucune session : chaque requête repart de zéro. */
const STATELESS = { auth: { persistSession: false, autoRefreshToken: false } };

/**
 * DELETE /api/account : supprime le compte de la personne qui présente le jeton.
 *
 * Contrat : 200 { ok: true } · 400 corps illisible · 401 jeton absent ou invalide
 *           403 mot de passe incorrect · 405 autre méthode (en-tête Allow) · 500 erreur interne.
 * L'identifiant vient du jeton vérifié, jamais du corps : personne ne peut supprimer un autre compte.
 * @param {Request} request - Requête HTTP.
 * @returns {Promise<Response>} Réponse JSON.
 */
export default async (request) => {
  if (request.method !== 'DELETE') return json(405, { error: 'Méthode non autorisée' }, { Allow: 'DELETE' });

  const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return json(401, { error: 'Connexion requise' });

  try {
    const { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: publicKey, SUPABASE_SECRET_KEY: secretKey } = process.env;
    if (!url || !publicKey || !secretKey) throw new Error('Variables Supabase manquantes');
    const admin = createClient(url, secretKey, STATELESS);

    // Validé par Supabase Auth : signature, expiration et existence du compte
    const { data, error: tokenError } = await admin.auth.getUser(token);
    if (tokenError && (tokenError.status ?? 500) >= 500) throw tokenError;
    if (tokenError || !data.user) return json(401, { error: 'Session invalide ou expirée' });
    const { user } = data;

    const body = await request.json().catch(() => null);
    if (typeof body?.password !== 'string') return json(400, { error: 'Mot de passe requis' });

    // Client séparé, avec la clé publique : se connecter avec le client admin changerait son identité
    const { error: passwordError } = await createClient(url, publicKey, STATELESS)
      .auth.signInWithPassword({ email: user.email, password: body.password });
    if (passwordError?.code === 'invalid_credentials') return json(403, { error: 'Mot de passe incorrect' });
    if (passwordError) throw passwordError;

    // Les fichiers ne suivent pas la cascade SQL : on les retire d'abord
    const bucket = admin.storage.from('avatars');
    const { data: files, error: listError } = await bucket.list(user.id);
    if (listError) throw listError;
    if (files.length) {
      const { error: filesError } = await bucket.remove(files.map((file) => `${user.id}/${file.name}`));
      if (filesError) throw filesError;
    }

    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
    return json(200, { ok: true });
  } catch (error) {
    // Le détail reste dans les journaux ; la réponse n'apprend rien sur l'infrastructure
    console.error('account-delete', error);
    return json(500, { error: 'Erreur interne' });
  }
};

/** Route publique de la fonction. */
export const config = { path: '/api/account' };
