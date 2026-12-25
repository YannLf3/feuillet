import { fill, qs, readTemplate } from '../lib/dom.js';
import { formatDate, plural, timeAgo } from '../lib/format.js';
import { fetchLikedIds, PAGE_SIZE } from '../lib/posts.js';
import { postUrl, profileUrl } from '../lib/url.js';
import { likeButton, likeLabel } from './like-button.js';

const TOPIC_LINK = '<a href="/?topic={{slug}}">{{label}}</a>';

/** Modèle : la pagination. La requête elle-même est fournie par la page. */
const M = {
  /** Numéro de la demande en cours : une réponse plus ancienne est ignorée. */
  request: 0,
  offset: 0,
  /** @type {Set<number>} */
  seen: new Set(),
  /** @type {(offset: number) => Promise<object[]>} */
  source: async () => [],

  /**
   * Repart de zéro avec une nouvelle source.
   * @param {(offset: number) => Promise<object[]>} source - Requête paginée.
   * @returns {void}
   */
  reset(source) {
    M.source = source;
    M.offset = 0;
    M.seen = new Set();
  },

  /**
   * Charge la page suivante : une requête d'articles, au plus une requête de « j'aime ».
   * @param {boolean} isMember - Utilisateur connecté.
   * @returns {Promise<{ posts: object[], isLast: boolean }|null>} null si la réponse est périmée.
   */
  async next(isMember) {
    M.request += 1;
    const { request, source } = M;
    try {
      const rows = await source(M.offset);
      const liked = isMember ? await fetchLikedIds(rows.map((row) => row.id)) : new Set();
      if (request !== M.request) return null;
      M.offset += rows.length;
      // Un article publié entre deux pages décale les suivants : on écarte ceux déjà affichés
      const posts = rows.filter((row) => !M.seen.has(row.id)).map((row) => ({ ...row, liked: liked.has(row.id) }));
      posts.map((post) => M.seen.add(post.id));
      return { posts, isLast: rows.length < PAGE_SIZE };
    } catch (error) {
      if (request !== M.request) return null;
      throw error;
    }
  },
};

/** Vue : cartes, squelette, état vide, erreur, bouton de suite. */
const V = {
  root: qs('#post-list'),
  items: qs('#post-list-items'),
  state: qs('#post-list-state'),
  more: qs('#post-list-more'),

  /**
   * Met en forme un article brut pour le gabarit de carte.
   * @param {object} post - Article reçu du Modèle.
   * @returns {string} HTML de la carte.
   */
  card(post) {
    const topics = [...post.topics].sort((a, b) => a.position - b.position);
    return fill(V.cardTemplate, {
      id: post.id,
      title: post.title,
      excerpt: post.excerpt ?? '',
      url: postUrl(post.author.username, post.slug),
      authorName: post.author.display_name,
      authorUrl: profileUrl(post.author.username),
      topics: topics.map(({ topic }) => fill(TOPIC_LINK, topic)).join(''),
      publishedAt: post.published_at,
      date: formatDate(post.published_at),
      relativeDate: timeAgo(post.published_at),
      readingTime: `${post.reading_minutes} min de lecture`,
      comments: plural(post.comments_count, 'commentaire'),
      liked: post.liked,
      likes: likeLabel(post.likes_count, post.liked),
    });
  },

  /**
   * Ajoute des cartes à la fin, sans toucher à celles déjà affichées.
   * @param {object[]} posts - Articles.
   * @returns {void}
   */
  append(posts) { V.items.insertAdjacentHTML('beforeend', posts.map(V.card).join('')); },

  /** @returns {void} */
  clear() { V.items.replaceChildren(); },

  /**
   * @param {boolean} loading - Chargement en cours.
   * @returns {void}
   */
  setLoading(loading) {
    V.root.setAttribute('aria-busy', String(loading));
    V.more.disabled = loading;
    V.state.innerHTML = loading ? V.skeletonTemplate.repeat(3) : '';
  },

  /**
   * @param {{ title: string, text: string, url: string, action: string }} content - État vide.
   * @returns {void}
   */
  renderEmpty(content) { V.state.innerHTML = fill(V.stateTemplate, content); },

  /**
   * @param {string} text - Message d'erreur.
   * @returns {void}
   */
  renderError(text) { V.state.innerHTML = fill(V.errorTemplate, { text }); },

  /**
   * Place le focus sur la première carte ajoutée : la lecture reprend là où elle s'était arrêtée.
   * @param {number} id - Article.
   * @returns {void}
   */
  focusCard(id) { qs(`[data-post="${id}"]`, V.items)?.focus({ preventScroll: true }); },

  /**
   * @param {() => void} handler - Page suivante ou nouvelle tentative.
   * @returns {void}
   */
  bindMore(handler) {
    V.root.addEventListener('click', (event) => {
      if (event.target.closest('#post-list-more, [data-retry]')) handler();
    });
  },
};

/** Contrôleur. */
const C = {
  isMember: false,
  empty: null,

  /**
   * @param {boolean} isMember - Utilisateur connecté.
   * @returns {void}
   */
  init(isMember) {
    V.cardTemplate = readTemplate('tpl-post-card');
    V.skeletonTemplate = readTemplate('tpl-post-skeleton');
    V.stateTemplate = readTemplate('tpl-state');
    V.errorTemplate = readTemplate('tpl-error');
    C.isMember = isMember;
    likeButton.init(V.items, isMember);
    V.bindMore(C.handleMore);
  },

  /**
   * Affiche une nouvelle liste.
   * @param {(offset: number) => Promise<object[]>} source - Requête paginée fournie par le Modèle de la page.
   * @param {{ title: string, text: string, url: string, action: string }} empty - Contenu de l'état vide.
   * @returns {Promise<void>}
   */
  async show(source, empty) {
    C.empty = empty;
    M.reset(source);
    V.clear();
    V.more.hidden = true;
    await C.load();
  },

  /** @returns {Promise<void>} */
  async handleMore() {
    const first = await C.load();
    if (first) V.focusCard(first.id);
  },

  /**
   * Charge et affiche une page.
   * @returns {Promise<object|undefined>} Premier article ajouté.
   */
  async load() {
    V.setLoading(true);
    try {
      const page = await M.next(C.isMember);
      if (!page) return undefined;
      V.setLoading(false);
      page.posts.map((post) => likeButton.track(post.id, post.liked, post.likes_count));
      V.append(page.posts);
      V.more.hidden = page.isLast;
      if (!M.seen.size) V.renderEmpty(C.empty);
      return page.posts[0];
    } catch (error) {
      V.setLoading(false);
      V.more.hidden = true;
      V.renderError(error.message);
      return undefined;
    }
  },
};

/** Liste paginée d'articles, partagée par le fil et les carnets. */
export const postList = {
  init: C.init,
  show: C.show,
  /** @param {boolean} value - Utilisateur désormais connecté. */
  setMember(value) { C.isMember = value; likeButton.setMember(value); },
};
