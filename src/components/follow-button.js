import { qs } from '../lib/dom.js';
import { translateError, unwrap } from '../lib/errors.js';
import { supabase } from '../lib/supabase.js';
import { loginUrl } from '../lib/url.js';
import { notice } from './notice.js';

/** Modèle : l'abonnement à un auteur. */
const M = {
  authorId: '',
  following: false,

  /**
   * @param {string} userId - Membre connecté.
   * @returns {Promise<void>}
   */
  async load(userId) {
    const row = unwrap(await supabase.from('follows').select('following_id')
      .eq('follower_id', userId).eq('following_id', M.authorId).maybeSingle());
    M.following = Boolean(row);
  },

  /**
   * Bascule l'abonnement. Idempotent : « déjà suivi » (23505) est un succès.
   * @returns {Promise<void>}
   */
  async toggle() {
    const table = supabase.from('follows');
    const { error } = M.following
      ? await table.delete().eq('following_id', M.authorId)
      : await table.insert({ following_id: M.authorId });
    if (error && error.code !== '23505') throw translateError(error);
    M.following = !M.following;
  },
};

/** Vue : un seul bouton #follow par page. */
const V = {
  /**
   * Le libellé change et aria-pressed est absent : annoncer les deux dirait deux fois l'état.
   * @param {boolean} following - Déjà abonné.
   * @returns {void}
   */
  render(following) {
    const button = qs('#follow');
    button.hidden = false;
    button.classList.toggle('button--primary', !following);
    button.textContent = following ? 'Abonné · Ne plus suivre' : 'Suivre gratuitement';
  },

  /**
   * @param {boolean} busy - Requête en cours.
   * @returns {void}
   */
  setBusy(busy) { qs('#follow').setAttribute('aria-disabled', String(busy)); },

  /**
   * @param {() => void} handler - Handler du Contrôleur.
   * @returns {void}
   */
  bindToggle(handler) { qs('#follow').addEventListener('click', handler); },
};

/** Contrôleur. */
const C = {
  isMember: false,
  busy: false,
  onChange: () => {},

  /**
   * @param {{ authorId: string, user: object|null, onChange?: (following: boolean) => void }} options - Auteur, membre connecté, fonction prévenue après un changement.
   * @returns {Promise<void>}
   */
  async init({ authorId, user, onChange = () => {} }) {
    // Se suivre soi-même n'a pas de sens : pas de bouton, et la base refuse (23514)
    if (user?.id === authorId) return;
    M.authorId = authorId;
    C.isMember = Boolean(user);
    C.onChange = onChange;
    if (user) await M.load(user.id);
    V.render(M.following);
    V.bindToggle(C.handleToggle);
  },

  /** @returns {Promise<void>} */
  async handleToggle() {
    if (!C.isMember) return location.assign(loginUrl(location));
    if (C.busy) return undefined;
    C.busy = true;
    V.setBusy(true);
    try {
      await M.toggle();
      V.render(M.following);
      C.onChange(M.following);
    } catch (error) {
      notice.show(error.message, 'danger');
    }
    C.busy = false;
    return V.setBusy(false);
  },
};

/** Bouton « Suivre gratuitement », partagé par la page article et le carnet. */
export const followButton = { init: C.init };
