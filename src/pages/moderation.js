import { notice } from '../components/notice.js';
import { siteHeader } from '../components/site-header.js';
import { fill, qs, readTemplate } from '../lib/dom.js';
import { AppError, translateError, unwrap } from '../lib/errors.js';
import { formatDate, plural } from '../lib/format.js';
import { supabase } from '../lib/supabase.js';
import { loginUrl, postUrl } from '../lib/url.js';

/** Modèle : les signalements ouverts. Chaque droit est vérifié par la RLS, pas ici. */
const M = {
  user: null,
  /** @type {object[]} */
  reports: [],

  /** @returns {Promise<boolean>} Le compte est administrateur (affichage seulement). */
  async isAdmin() {
    const profile = unwrap(await supabase.from('profiles').select('role').eq('id', M.user.id).single());
    return profile.role === 'admin';
  },

  /** @returns {Promise<void>} */
  async load() {
    M.reports = unwrap(await supabase.from('reports')
      .select(`id, reason, details, created_at,
        reporter:profiles!reports_reporter_id_fkey(username),
        post:posts(id, title, slug, excerpt, author:profiles!posts_author_id_fkey(username)),
        comment:comments(id, body, author:profiles!comments_author_id_fkey(username),
          post:posts(title, slug, author:profiles!posts_author_id_fkey(username)))`)
      .eq('status', 'open').order('created_at').limit(100));
  },

  /**
   * @param {number} id - Signalement.
   * @param {string} decision - dismissed, resolved ou remove (liste blanche).
   * @returns {Promise<void>}
   */
  async decide(id, decision) {
    const report = M.reports.find((item) => item.id === id);
    if (decision === 'remove') {
      const table = report.comment ? 'comments' : 'posts';
      // Le signalement disparaît avec le contenu (cascade)
      const rows = unwrap(await supabase.from(table).delete().eq('id', (report.comment ?? report.post).id).select('id'));
      if (!rows.length) throw new AppError('Ce contenu n’a pas pu être supprimé.', { code: '42501' });
    } else {
      const status = decision === 'resolved' ? 'resolved' : 'dismissed';
      unwrap(await supabase.from('reports').update({ status }).eq('id', id));
    }
    await M.load();
  },
};

/** Vue. */
const V = {
  REASONS: { illegal: 'Contenu illicite', harassment: 'Harcèlement ou haine', spam: 'Publicité ou spam', other: 'Autre motif' },

  /**
   * @param {object[]} reports - Signalements ouverts.
   * @returns {void}
   */
  render(reports) {
    const template = readTemplate('tpl-report');
    qs('#summary').textContent = reports.length ? `${plural(reports.length, 'signalement')} à examiner.` : 'Aucun signalement à examiner.';
    qs('#reports').innerHTML = reports.map((report) => {
      const target = report.comment ?? report.post;
      // Contenu dépublié depuis : la RLS ne le montre plus, le signalement reste traitable
      const post = report.comment?.post ?? report.post;
      return fill(template, {
        id: report.id,
        kind: report.comment ? 'Commentaire' : 'Article',
        reason: V.REASONS[report.reason],
        date: formatDate(report.created_at),
        title: post?.title ?? 'Contenu qui n’est plus public',
        url: post ? postUrl(post.author.username, post.slug) : '#',
        content: report.comment?.body ?? report.post?.excerpt ?? '',
        author: target ? `@${target.author.username}` : 'inconnu',
        reporter: `@${report.reporter.username}`,
        details: report.details ? `Précisions : ${report.details}` : '',
      });
    }).join('');
  },

  /**
   * @param {string} text - Message affiché à la place de la liste.
   * @returns {void}
   */
  renderBlocked(text) { qs('#summary').textContent = text; },

  /** @returns {Promise<boolean>} true si la suppression est confirmée. */
  confirmRemoval() {
    const dialog = qs('#remove-dialog');
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    });
  },

  /** Le bouton utilisé a disparu avec la ligne : le focus revient au titre. @returns {void} */
  focusTitle() { qs('#moderation-title').focus(); },

  /**
   * @param {(id: number, decision: string) => void} handler - Handler du Contrôleur.
   * @returns {void}
   */
  bind(handler) {
    qs('#reports').addEventListener('click', (event) => {
      const button = event.target.closest('[data-decision]');
      if (button) handler(Number(button.closest('[data-report]').dataset.report), button.dataset.decision);
    });
  },
};

/** Contrôleur. */
const C = {
  /** @returns {Promise<void>} */
  async init() {
    M.user = await siteHeader.init();
    if (!M.user) return location.replace(loginUrl(location));
    try {
      if (!(await M.isAdmin())) return V.renderBlocked('Cette page est réservée à la modération.');
      await M.load();
      V.render(M.reports);
      V.bind(C.handleDecision);
    } catch (error) {
      V.renderBlocked(translateError(error).message);
    }
    return undefined;
  },

  /**
   * @param {number} id - Signalement.
   * @param {string} decision - Décision.
   * @returns {Promise<void>}
   */
  async handleDecision(id, decision) {
    if (decision === 'remove' && !(await V.confirmRemoval())) return;
    try {
      await M.decide(id, decision);
      V.render(M.reports);
      V.focusTitle();
      notice.show('Décision enregistrée.');
    } catch (error) {
      notice.show(translateError(error).message, 'danger');
    }
  },
};

C.init();
