import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// Garde-fou : un message clair plutôt qu'une cascade de « Failed to fetch »
if (!url || !key) {
  throw new Error('VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY sont requis : copiez .env.example vers .env, puis relancez le serveur.');
}

/** Client unique de l'application. La clé est publique : ce sont les GRANT et la RLS qui protègent. */
export const supabase = createClient(url, key, {
  // Nom fixe : public/theme-init.js s'en sert pour afficher le bon en-tête sans clignotement
  auth: { storageKey: 'feuillet-session' },
});

/**
 * Lit l'utilisateur de la session locale : instantané, suffisant pour l'affichage,
 * jamais pour une décision de sécurité (la base vérifie le jeton à chaque requête).
 * @returns {Promise<import('@supabase/supabase-js').User|null>} Utilisateur, ou null pour un visiteur.
 */
export const getSessionUser = async () => {
  const { data } = await supabase.auth.getSession();
  return data.session?.user ?? null;
};
