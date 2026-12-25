import { qsa } from '../lib/dom.js';
import { translateError } from '../lib/errors.js';
import { supabase } from '../lib/supabase.js';
import { loginUrl } from '../lib/url.js';
import { notice } from './notice.js';

/** Modèle : l'état voulu et l'état confirmé par la base, article par article. */
const M = {
  /** @type {Map<number, { liked: boolean, confirmed: boolean, count: number, busy: boolean }>} */
  states: new Map(),

  /**
   * Enregistre l'état initial d'un article affiché.
   * @param {number} id - Article.
   * @param {boolean} liked - Aimé par l'utilisateur.
   * @param {number} count - Compteur.
   * @returns {void}
   */
  track(id, liked, count) { M.states.set(id, { liked, confirmed: liked, count, busy: false }); },

  /**
   * Inverse l'état voulu et ajuste le compteur sans attendre le serveur.
   * @param {number} id - Article.
   * @returns {{ liked: boolean, count: number, busy: boolean }} Nouvel état.
   */
  toggle(id) {
    const state = M.states.get(id);
    state.liked = !state.liked;
    state.count += state.liked ? 1 : -1;
    return state;
  },

  /**
   * Rejoue l'état voulu jusqu'à ce que la base le confirme. Dix clics rapides ne produisent
   * ainsi jamais deux requêtes simultanées pour le même article.
   * @param {number} id - Article.
   * @returns {Promise<void>}
   * @throws {import('../lib/errors.js').AppError} Si la base refuse ; l'état est alors rétabli.
   */
  async sync(id) {
    const state = M.states.get(id);
    if (state.busy) return;
    state.busy = true;
    try {
      while (state.liked !== state.confirmed) {
        const target = state.liked;
        await M.send(id, target);
        state.confirmed = target;
      }
    } catch (error) {
      if (state.liked !== state.confirmed) M.toggle(id);
      throw error;
    } finally {
      state.busy = false;
    }
  },

  /**
   * Ajoute ou retire un « j'aime ». Opération idempotente : un doublon (23505) est un succès.
   * @param {number} id - Article.
   * @param {boolean} liked - État voulu.
   * @returns {Promise<void>}
   */
  async send(id, liked) {
    const table = supabase.from('likes');
    const { error } = liked
      ? await table.insert({ post_id: id })
      : await table.delete().eq('post_id', id);
    if (error && error.code !== '23505') throw translateError(error);
  },
};

/** Vue : tous les boutons d'un même article sont mis à jour ensemble. */
const V = {
  /**
   * @param {number} id - Article.
   * @param {{ liked: boolean, count: number }} state - État à afficher.
   * @returns {void}
   */
  render(id, state) {
    qsa(`[data-like="${id}"]`).map((button) => {
      button.setAttribute('aria-pressed', String(state.liked));
      button.textContent = likeLabel(state.count, state.liked);
      return button;
    });
  },

  /**
   * @param {HTMLElement} container - Élément qui contient les boutons, présents ou à venir.
   * @param {(id: number) => void} handler - Handler du Contrôleur.
   * @returns {void}
   */
  bindToggle(container, handler) {
    container.addEventListener('click', (event) => {
      const button = event.target.closest('[data-like]');
      if (button) handler(Number(button.dataset.like));
    });
  },

  /** @returns {void} */
  goToLogin() { location.assign(loginUrl(location)); },
};

/** Contrôleur. */
const C = {
  isMember: false,

  /**
   * @param {HTMLElement} container - Conteneur des boutons.
   * @param {boolean} isMember - Utilisateur connecté.
   * @returns {void}
   */
  init(container, isMember) {
    C.isMember = isMember;
    V.bindToggle(container, C.handleToggle);
  },

  /**
   * @param {number} id - Article cliqué.
   * @returns {Promise<void>}
   */
  async handleToggle(id) {
    if (!C.isMember) return V.goToLogin();
    V.render(id, M.toggle(id));
    try {
      await M.sync(id);
    } catch (error) {
      V.render(id, M.states.get(id));
      notice.show(error.message, 'danger');
    }
  },
};

/**
 * Libellé des maquettes : « J'aime · 24 », puis « J'aime · 25 · aimé ».
 * L'état ne repose donc pas sur la seule couleur.
 * @param {number} count - Compteur.
 * @param {boolean} liked - Aimé par l'utilisateur.
 * @returns {string} Libellé.
 */
export const likeLabel = (count, liked) => `J’aime · ${count.toLocaleString('fr')}${liked ? ' · aimé' : ''}`;

/** Bouton « j'aime » partagé par le fil, les carnets et la page article. */
export const likeButton = { init: C.init, track: M.track, setMember: (value) => { C.isMember = value; } };
