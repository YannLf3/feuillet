import { notice } from '../components/notice.js';
import { siteHeader } from '../components/site-header.js';
import { fill, qs, readTemplate } from '../lib/dom.js';
import { AppError, translateError, unwrap } from '../lib/errors.js';
import { formatDate, plural } from '../lib/format.js';
import { db } from '../lib/db.js';
import { loginUrl, postUrl } from '../lib/url.js';

/** Modèle : les demandes de carnet et les signalements ouverts. Chaque droit est vérifié par la RLS, pas ici. */
const M = {
  user: null,
  /** @type {object[]} */
  reports: [],
  /** @type {{ id: string, username: string, display_name: string, email: string, created_at: string }[]} */
  signups: [],

  /** @returns {Promise<boolean>} Le compte est administrateur (affichage seulement). */
  async isAdmin() {
    const profile = unwrap(await db.from('profiles').select('role').eq('id', M.user.id).single());
    return profile.role === 'admin';
  },

  /** @returns {Promise<void>} */
  async load() { await Promise.all([M.loadSignups(), M.loadReports()]); },

  /** @returns {Promise<void>} */
  async loadSignups() { M.signups = unwrap(await db.rpc('pending_signups')); },

  /**
   * @param {string} id - Demande.
   * @param {string} answer - approve ou refuse (liste blanche).
   * @returns {Promise<void>}
   */
  async answer(id, answer) {
    const { error } = await db.rpc(answer === 'approve' ? 'approve_signup' : 'refuse_signup', { request_id: id });
    if (error?.code === '23505') {
      throw new AppError('Ce pseudo a été pris entre-temps. Refusez la demande : la personne pourra en choisir un autre.', { code: '23505' });
    }
    // Déjà traitée dans un autre onglet : la liste affichée est périmée
    if (!error || error.code === 'P0002') await M.loadSignups();
    unwrap({ data: null, error });
  },

  /** @returns {Promise<void>} */
  async loadReports() {
    M.reports = unwrap(await db.from('reports')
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
      const rows = unwrap(await db.from(table).delete().eq('id', (report.comment ?? report.post).id).select('id'));
      if (!rows.length) throw new AppError('Ce contenu n’a pas pu être supprimé.', { code: '42501' });
    } else {
      const status = decision === 'resolved' ? 'resolved' : 'dismissed';
      unwrap(await db.from('reports').update({ status }).eq('id', id));
    }
    await M.loadReports();
  },
};

/** Vue. */
const V = {
  REASONS: { illegal: 'Contenu illicite', harassment: 'Harcèlement ou haine', spam: 'Publicité ou spam', other: 'Autre motif' },

  /**
   * @param {{ signups: object[], reports: object[] }} queues - Demandes et signalements ouverts.
   * @returns {void}
   */
  render({ signups, reports }) {
    qs('#summary').textContent = `${plural(signups.length, 'demande')} et ${plural(reports.length, 'signalement')} à examiner.`;
    qs('#queues').hidden = false;
    V.renderSignups(signups);
    V.renderReports(reports);
  },

  /**
   * @param {object[]} signups - Demandes en attente.
   * @returns {void}
   */
  renderSignups(signups) {
    const template = readTemplate('tpl-signup');
    qs('#signups').innerHTML = signups.map(({ id, username, display_name: name, email, created_at: date }) =>
      fill(template, { id, username, name, email, date: formatDate(date) })).join('');
  },

  /**
   * @param {object[]} reports - Signalements ouverts.
   * @returns {void}
   */
  renderReports(reports) {
    const template = readTemplate('tpl-report');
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

  /**
   * @param {string} id - Dialogue à ouvrir.
   * @returns {Promise<boolean>} true si l'action est confirmée.
   */
  confirm(id) {
    const dialog = qs(`#${id}`);
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    });
  },

  /** Le bouton utilisé a disparu avec la ligne : le focus revient au titre. @returns {void} */
  focusTitle() { qs('#moderation-title').focus(); },

  /**
   * @param {(id: number, decision: string) => void} onDecision - Signalement traité.
   * @param {(id: string, answer: string) => void} onAnswer - Demande traitée.
   * @returns {void}
   */
  bind(onDecision, onAnswer) {
    qs('#signups').addEventListener('click', (event) => {
      const button = event.target.closest('[data-answer]');
      if (button) onAnswer(button.closest('[data-signup]').dataset.signup, button.dataset.answer);
    });
    qs('#reports').addEventListener('click', (event) => {
      const button = event.target.closest('[data-decision]');
      if (button) onDecision(Number(button.closest('[data-report]').dataset.report), button.dataset.decision);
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
      V.render(M);
      V.bind(C.handleDecision, C.handleAnswer);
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
    if (decision === 'remove' && !(await V.confirm('remove-dialog'))) return;
    try {
      await M.decide(id, decision);
      V.render(M);
      V.focusTitle();
      notice.show('Décision enregistrée.');
    } catch (error) {
      notice.show(translateError(error).message, 'danger');
    }
  },

  /**
   * @param {string} id - Demande.
   * @param {string} answer - Réponse.
   * @returns {Promise<void>}
   */
  async handleAnswer(id, answer) {
    if (answer === 'refuse' && !(await V.confirm('refuse-dialog'))) return;
    try {
      await M.answer(id, answer);
      notice.show(answer === 'approve' ? 'Carnet ouvert.' : 'Demande refusée, compte effacé.');
    } catch (error) {
      notice.show(translateError(error).message, 'danger');
    }
    V.render(M);
    V.focusTitle();
  },
};

C.init();
