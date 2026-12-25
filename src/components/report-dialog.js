import { qs, setBusy } from '../lib/dom.js';
import { translateError } from '../lib/errors.js';
import { supabase } from '../lib/supabase.js';
import { loginUrl } from '../lib/url.js';
import { notice } from './notice.js';

/** Modèle : l'envoi d'un signalement. */
const M = {
  /** @type {{ post_id: number }|{ comment_id: number }|null} */
  target: null,

  /**
   * @param {FormData} formData - Motif et précisions.
   * @returns {Promise<void>}
   */
  async send(formData) {
    const { error } = await supabase.from('reports').insert({
      ...M.target,
      reason: formData.get('reason'),
      details: formData.get('details').trim() || null,
    });
    // Déjà signalé par la même personne : le but est atteint
    if (error && error.code !== '23505') throw translateError(error);
  },
};

/** Vue : la boîte de dialogue native (focus piégé, Échap, retour du focus). */
const V = {
  dialog: qs('#report-dialog'),
  form: qs('#report-form'),

  /**
   * @param {(formData: FormData, button: HTMLButtonElement) => void} handler - Handler du Contrôleur.
   * @returns {void}
   */
  bind(handler) {
    V.form.addEventListener('submit', (event) => {
      event.preventDefault();
      handler(new FormData(V.form), event.submitter);
    });
    V.dialog.addEventListener('click', (event) => {
      if (event.target.closest('[data-close]')) V.dialog.close();
    });
  },
};

/** Contrôleur. */
const C = {
  isMember: false,

  /**
   * @param {boolean} isMember - Utilisateur connecté.
   * @returns {void}
   */
  init(isMember) {
    C.isMember = isMember;
    V.bind(C.handleSubmit);
  },

  /**
   * @param {{ post_id: number }|{ comment_id: number }} target - Contenu signalé.
   * @returns {void}
   */
  open(target) {
    if (!C.isMember) return location.assign(loginUrl(location));
    M.target = target;
    V.form.reset();
    return V.dialog.showModal();
  },

  /**
   * @param {FormData} formData - Formulaire.
   * @param {HTMLButtonElement} button - Bouton d'envoi.
   * @returns {Promise<void>}
   */
  async handleSubmit(formData, button) {
    setBusy(button, true);
    try {
      await M.send(formData);
      V.dialog.close();
      notice.show('Merci. Votre signalement a été transmis à la modération.');
    } catch (error) {
      V.dialog.close();
      notice.show(error.message, 'danger');
    }
    setBusy(button, false);
  },
};

/** Signalement d'un article ou d'un commentaire. */
export const reportDialog = { init: C.init, open: C.open };
