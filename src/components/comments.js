import { Comment } from '../domain/Comment.js';
import { clearFieldErrors, fill, qs, qsa, readTemplate, setBusy, showFieldError } from '../lib/dom.js';
import { AppError, unwrap } from '../lib/errors.js';
import { formatDate, timeAgo } from '../lib/format.js';
import { supabase } from '../lib/supabase.js';
import { loginUrl, profileUrl } from '../lib/url.js';
import { avatar } from './avatar.js';
import { notice } from './notice.js';
import { reportDialog } from './report-dialog.js';

const PAGE_SIZE = 30;
const FIELDS = 'id, body, created_at, author_id, author:profiles!comments_author_id_fkey(username, display_name, avatar_url)';

/** Modèle : la conversation d'un article. */
const M = {
  post: null,
  user: null,
  isAdmin: false,
  count: 0,
  offset: 0,

  /**
   * @returns {Promise<{ comments: object[], isLast: boolean }>} Commentaires, du plus ancien au plus récent.
   */
  async next() {
    const rows = unwrap(await supabase.from('comments').select(FIELDS).eq('post_id', M.post.id)
      .order('created_at').order('id').range(M.offset, M.offset + PAGE_SIZE - 1));
    M.offset += rows.length;
    return { comments: rows.map(M.withRights), isLast: rows.length < PAGE_SIZE };
  },

  /**
   * Même logique que la policy de suppression, pour l'affichage seulement : la base reste juge.
   * @param {object} comment - Commentaire brut.
   * @returns {object} Commentaire et droit de suppression.
   */
  withRights(comment) {
    const canRemove = Boolean(M.user) && (M.isAdmin || [comment.author_id, M.post.author.id].includes(M.user.id));
    return { ...comment, canRemove };
  },

  /**
   * @param {FormData} formData - Formulaire de commentaire.
   * @returns {Promise<object>} Commentaire enregistré.
   */
  async add(formData) {
    // Comment et Post partagent setBody() et le contrat validate() / toRow() (polymorphisme)
    const row = Comment.fromForm(formData, M.post.id).validate().toRow();
    const comment = unwrap(await supabase.from('comments').insert(row).select(FIELDS).single());
    M.count += 1;
    M.offset += 1;
    return M.withRights(comment);
  },

  /**
   * @param {number} id - Commentaire.
   * @returns {Promise<void>}
   * @throws {AppError} Si la RLS a écarté la ligne (zéro ligne, sans erreur).
   */
  async remove(id) {
    const rows = unwrap(await supabase.from('comments').delete().eq('id', id).select('id'));
    if (!rows.length) throw new AppError('Vous ne pouvez pas supprimer ce commentaire.', { code: '42501' });
    M.count -= 1;
    M.offset -= 1;
  },
};

/** Vue : la section n'existe qu'une fois l'article affiché, d'où les recherches au moment voulu. */
const V = {
  /**
   * @param {object} comment - Commentaire.
   * @returns {string} HTML. Texte brut : échappé, jamais interprété.
   */
  item(comment) {
    return fill(readTemplate('tpl-comment'), {
      id: comment.id,
      avatar: avatar(comment.author),
      author: comment.author.display_name,
      authorUrl: profileUrl(comment.author.username),
      createdAt: comment.created_at,
      date: timeAgo(comment.created_at),
      fullDate: formatDate(comment.created_at),
      body: comment.body,
      canRemove: comment.canRemove,
    });
  },

  /**
   * @param {object[]} comments - Commentaires à ajouter à la fin.
   * @returns {void}
   */
  append(comments) {
    qs('#comment-list').insertAdjacentHTML('beforeend', comments.map(V.item).join(''));
    // Le bouton n'a de sens que pour qui a le droit de s'en servir
    qsa('[data-allowed="false"]', qs('#comment-list')).map((button) => button.remove());
  },

  /**
   * @param {number} count - Nombre de commentaires.
   * @returns {void}
   */
  renderCount(count) {
    qs('#comments-title').textContent = `Commentaires · ${count.toLocaleString('fr')}`;
    qs('#comment-empty').hidden = count > 0;
  },

  /**
   * @param {boolean} isMember - Formulaire pour un membre, invitation pour un visiteur.
   * @returns {void}
   */
  renderAccess(isMember) {
    qs('#comment-form').hidden = !isMember;
    qs('#comment-login').hidden = isMember;
    qs('#comment-login-link').href = loginUrl(location);
  },

  /**
   * @param {number} length - Caractères saisis.
   * @returns {void}
   */
  renderLength(length) {
    qs('#comment-count').textContent = `${length.toLocaleString('fr')} / ${Comment.MAX_BODY.toLocaleString('fr')}`;
  },

  /**
   * Demande confirmation dans une boîte native.
   * @returns {Promise<boolean>} true si la suppression est confirmée.
   */
  confirmRemoval() {
    const dialog = qs('#comment-dialog');
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    });
  },

  /**
   * Retire un commentaire et replace le focus : l'élément qui l'avait vient de disparaître.
   * @param {number} id - Commentaire.
   * @returns {void}
   */
  remove(id) {
    qs(`[data-comment="${id}"]`)?.remove();
    qs('#comments-title').tabIndex = -1;
    qs('#comments-title').focus();
  },

  /**
   * @param {{ onSubmit: Function, onMore: Function, onRemove: Function, onReport: Function }} handlers - Handlers du Contrôleur.
   * @returns {void}
   */
  bind({ onSubmit, onMore, onRemove, onReport }) {
    const form = qs('#comment-form');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      onSubmit(form, event.submitter);
    });
    form.addEventListener('input', () => V.renderLength(form.elements.body.value.length));
    qs('#comment-more').addEventListener('click', onMore);
    // Un seul écouteur pour toutes les suppressions et tous les signalements
    qs('#comment-list').addEventListener('click', (event) => {
      const button = event.target.closest('button');
      if (button?.dataset.removeComment) onRemove(Number(button.dataset.removeComment));
      if (button?.dataset.reportComment) onReport(Number(button.dataset.reportComment));
    });
  },
};

/** Contrôleur. */
const C = {
  /**
   * @param {{ post: object, user: object|null, isAdmin: boolean }} options - Article affiché et lecteur.
   * @returns {Promise<void>}
   */
  async init({ post, user, isAdmin }) {
    Object.assign(M, { post, user, isAdmin, count: post.comments_count });
    V.renderAccess(Boolean(user));
    V.renderCount(M.count);
    V.bind({
      onSubmit: C.handleSubmit,
      onMore: C.load,
      onRemove: C.handleRemove,
      onReport: (id) => reportDialog.open({ comment_id: id }),
    });
    await C.load();
  },

  /** @returns {Promise<void>} */
  async load() {
    try {
      const { comments, isLast } = await M.next();
      V.append(comments);
      qs('#comment-more').hidden = isLast;
    } catch (error) {
      notice.show(error.message, 'danger');
    }
  },

  /**
   * @param {HTMLFormElement} form - Formulaire.
   * @param {HTMLButtonElement} button - Bouton d'envoi.
   * @returns {Promise<void>}
   */
  async handleSubmit(form, button) {
    clearFieldErrors(form);
    setBusy(button, true, 'Publication…');
    try {
      const comment = await M.add(new FormData(form));
      V.append([comment]);
      V.renderCount(M.count);
      form.reset();
      V.renderLength(0);
      notice.show('Commentaire publié.');
    } catch (error) {
      if (!showFieldError(form, error.field || 'body', error.message)) notice.show(error.message, 'danger');
    }
    setBusy(button, false);
  },

  /**
   * @param {number} id - Commentaire.
   * @returns {Promise<void>}
   */
  async handleRemove(id) {
    if (!(await V.confirmRemoval())) return;
    try {
      await M.remove(id);
      V.remove(id);
      V.renderCount(M.count);
      notice.show('Commentaire supprimé.');
    } catch (error) {
      notice.show(error.message, 'danger');
    }
  },
};

/** Commentaires d'un article. */
export const comments = { init: C.init };
