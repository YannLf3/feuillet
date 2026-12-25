import { avatar } from '../components/avatar.js';
import { followButton } from '../components/follow-button.js';
import { notice } from '../components/notice.js';
import { postList } from '../components/post-list.js';
import { siteHeader } from '../components/site-header.js';
import { fill, qs, qsa, readTemplate } from '../lib/dom.js';
import { translateError, unwrap } from '../lib/errors.js';
import { formatDate, formatMonth, ofName, plural, timeAgo } from '../lib/format.js';
import { CARD_FIELDS, fetchPage } from '../lib/posts.js';
import { supabase } from '../lib/supabase.js';
import { parseProfilePath, postUrl } from '../lib/url.js';

/** Article lié à un favori ou à une lecture. */
const LINKED_POST = 'post:posts!inner(title, slug, author:profiles!posts_author_id_fkey(username, display_name))';

/** Modèle : le carnet affiché et, pour son propriétaire, l'espace privé. */
const M = {
  user: null,
  profile: null,
  followers: 0,

  /**
   * @param {string} pathname - location.pathname.
   * @returns {Promise<object|null>} Profil, ou null s'il n'existe pas.
   */
  async load(pathname) {
    const username = parseProfilePath(pathname);
    if (!username) return null;
    M.profile = unwrap(await supabase.from('profiles')
      .select('id, username, display_name, bio, avatar_url, created_at').eq('username', username).maybeSingle());
    return M.profile;
  },

  /** @returns {boolean} Le lecteur est chez lui. */
  get isOwner() { return Boolean(M.user) && M.user.id === M.profile?.id; },

  /**
   * Compte des lignes sans les rapatrier (head: true).
   * @param {string} table - Table.
   * @param {Record<string, string>} filter - Égalités.
   * @returns {Promise<number>} Total exact.
   */
  async count(table, filter) {
    const { count, error } = await supabase.from(table).select('*', { count: 'exact', head: true }).match(filter);
    if (error) throw translateError(error);
    return count;
  },

  /**
   * Compteurs et sujets du carnet : quatre requêtes indépendantes, une seule attente.
   * @returns {Promise<{ posts: number, followers: number, following: number, topics: object[] }>}
   */
  async loadSummary() {
    const { id } = M.profile;
    const [posts, followers, following, rows] = await Promise.all([
      // select('*') demanderait des colonnes : en mode head, seul le total est renvoyé
      M.count('posts', { author_id: id, status: 'published' }),
      M.count('follows', { following_id: id }),
      M.count('follows', { follower_id: id }),
      supabase.from('post_topics').select('topic:topics(slug, label, position), post:posts!inner(author_id, status)')
        .eq('post.author_id', id).eq('post.status', 'published').limit(200).then(unwrap),
    ]);
    M.followers = followers;
    const topics = [...new Map(rows.map(({ topic }) => [topic.slug, topic])).values()];
    return { posts, followers, following, topics: topics.sort((a, b) => a.position - b.position) };
  },

  /**
   * @param {number} offset - Articles déjà reçus.
   * @returns {Promise<object[]>} Articles publiés du carnet.
   */
  posts(offset) {
    return fetchPage(supabase.from('posts').select(CARD_FIELDS)
      .eq('author_id', M.profile.id).eq('status', 'published')
      .order('published_at', { ascending: false }).order('id', { ascending: false }), offset);
  },

  /** Listes privées : la clé vient du bouton, la requête d'ici (liste blanche). */
  SHELVES: {
    /** @returns {Promise<object[]>} Brouillons, le dernier modifié en premier. */
    drafts: async () => unwrap(await supabase.from('posts').select('id, title, updated_at')
      .eq('author_id', M.user.id).eq('status', 'draft').order('updated_at', { ascending: false }).limit(50))
      .map((post) => ({ title: post.title, date: post.updated_at, url: `/write.html?id=${post.id}` })),
    /** @returns {Promise<object[]>} Dernières lectures. */
    history: async () => unwrap(await supabase.from('reading_history').select(`read_at, ${LINKED_POST}`)
      .order('read_at', { ascending: false }).limit(50))
      .map(({ read_at: date, post }) => M.toShelfItem(date, post)),
    /** @returns {Promise<object[]>} Articles enregistrés. */
    bookmarks: async () => unwrap(await supabase.from('bookmarks').select(`created_at, ${LINKED_POST}`)
      .order('created_at', { ascending: false }).limit(50))
      .map(({ created_at: date, post }) => M.toShelfItem(date, post)),
  },

  /**
   * @param {string} date - Date de lecture ou d'enregistrement.
   * @param {object} post - Article lié.
   * @returns {{ title: string, date: string, author: string, url: string }}
   */
  toShelfItem: (date, post) =>
    ({ date, title: post.title, author: post.author.display_name, url: postUrl(post.author.username, post.slug) }),

  /**
   * @returns {Promise<{ drafts: number, bookmarks: number, stats: object, trends: object[] }>}
   */
  async loadPrivate() {
    const [drafts, bookmarks, stats, trends] = await Promise.all([
      M.count('posts', { author_id: M.user.id, status: 'draft' }),
      M.count('bookmarks', { user_id: M.user.id }),
      supabase.rpc('author_stats').single().then(unwrap),
      supabase.rpc('trending_topics').then(unwrap),
    ]);
    return { drafts, bookmarks, stats, trends };
  },

  /** @returns {Promise<void>} */
  async clearHistory() { unwrap(await supabase.from('reading_history').delete().eq('user_id', M.user.id)); },
};

/** Vue. */
const V = {
  /** Texte au-dessus de chaque élément d'une liste privée. */
  HINTS: {
    drafts: ({ date }) => `Brouillon · Modifié ${timeAgo(date)} · Vous seul pouvez le lire`,
    history: ({ date, author }) => `${author} · Lu le ${formatDate(date)}`,
    bookmarks: ({ date, author }) => `${author} · Enregistré le ${formatDate(date)}`,
  },
  EMPTY_SHELVES: {
    drafts: 'Aucun brouillon en cours.',
    history: 'Aucune lecture enregistrée.',
    bookmarks: 'Aucun favori. Le bouton « Enregistrer » d’un article l’ajoute ici.',
  },

  /**
   * @param {object} profile - Profil.
   * @param {{ posts: number, followers: number, following: number, topics: object[] }} summary - Compteurs et sujets.
   * @param {boolean} isOwner - Le lecteur est chez lui.
   * @returns {void}
   */
  renderIdentity(profile, summary, isOwner) {
    const topics = summary.topics.map((topic) => fill('<a class="link" href="/?topic={{slug}}">{{label}}</a>', topic)).join(' · ');
    qs('#identity').innerHTML = fill(readTemplate('tpl-identity'), {
      avatar: avatar(profile, { large: true }),
      name: profile.display_name,
      username: profile.username,
      bio: profile.bio,
      posts: plural(summary.posts, 'article publié', 'articles publiés'),
      since: formatMonth(profile.created_at),
      followers: plural(summary.followers, 'abonné'),
      following: plural(summary.following, 'abonnement'),
      topics: topics ? `Sujets : ${topics}` : '',
    });
    qs('#edit-profile').hidden = !isOwner;
    qs('#follow-help').hidden = isOwner;
  },

  /**
   * @param {object} profile - Profil.
   * @returns {void}
   */
  renderHead(profile) {
    qs('#notebook-title').textContent = `Le carnet ${ofName(profile.display_name.split(' ')[0])}`;
    document.title = `${profile.display_name} (@${profile.username}) — Feuillet`;
    qs('meta[name="description"]').content = profile.bio || `Le carnet de ${profile.display_name} sur Feuillet.`;
  },

  /**
   * @param {number} count - Nombre d'abonnés.
   * @returns {void}
   */
  renderFollowers(count) { qs('#followers-count').textContent = plural(count, 'abonné'); },

  /**
   * @param {string} [error] - Message d'erreur ; absent si le carnet n'existe pas.
   * @returns {void}
   */
  renderMissing(error) {
    qs('#profile').hidden = true;
    qs('#missing').hidden = false;
    if (error) {
      qs('#missing-title').textContent = 'Le chargement a échoué.';
      qs('#missing-text').textContent = error;
    } else {
      document.title = 'Carnet introuvable — Feuillet';
      document.head.insertAdjacentHTML('beforeend', '<meta name="robots" content="noindex">');
    }
  },

  /**
   * @param {{ drafts: number, bookmarks: number, stats: object, trends: object[] }} data - Espace privé.
   * @returns {void}
   */
  renderPrivate({ drafts, bookmarks, stats, trends }) {
    qs('#private').hidden = false;
    qs('[data-shelf="drafts"]').textContent = `Brouillons (${drafts})`;
    qs('[data-shelf="bookmarks"]').textContent = `Favoris (${bookmarks})`;
    qs('#stats').innerHTML = [
      { value: stats.views.toLocaleString('fr'), label: 'lectures' },
      { value: stats.likes.toLocaleString('fr'), label: 'mentions J’aime' },
      { value: stats.top_topic ?? '—', label: 'sujet le plus lu' },
    ].map((stat) => fill(readTemplate('tpl-stat'), stat)).join('');
    qs('#trends').textContent = trends.length
      ? `Sujets les plus lus sur Feuillet : ${trends.map(({ label }) => label).join(', ')}.` : '';
  },

  /**
   * @param {string} shelf - Liste choisie.
   * @param {object[]} items - Éléments.
   * @returns {void}
   */
  renderShelf(shelf, items) {
    qsa('[data-shelf]').map((button) => button.setAttribute('aria-pressed', String(button.dataset.shelf === shelf)));
    const template = readTemplate('tpl-shelf-item');
    qs('#shelf').innerHTML = items.length
      ? items.map((item) => fill(template, {
        ...item, hint: V.HINTS[shelf](item), action: shelf === 'drafts' ? 'Reprendre l’écriture' : 'Lire l’article',
      })).join('')
      : fill('<li class="text-muted">{{text}}</li>', { text: V.EMPTY_SHELVES[shelf] });
    qs('#clear-history').hidden = shelf !== 'history' || !items.length;
  },

  /**
   * @param {(shelf: string) => void} onShelf - Liste choisie.
   * @param {() => void} onClear - Effacement de l'historique.
   * @returns {void}
   */
  bind(onShelf, onClear) {
    qs('#shelves').addEventListener('click', (event) => {
      const button = event.target.closest('[data-shelf]');
      if (button) onShelf(button.dataset.shelf);
    });
    qs('#clear-history').addEventListener('click', onClear);
    document.addEventListener('feuillet:session', () => location.reload());
  },
};

/** Contrôleur. */
const C = {
  /** @returns {Promise<void>} */
  async init() {
    try {
      const [user, profile] = await Promise.all([siteHeader.init(), M.load(location.pathname)]);
      M.user = user;
      if (!profile) return V.renderMissing();
      V.bind(C.handleShelf, C.handleClearHistory);
      V.renderHead(profile);
      postList.init(Boolean(user));
      const [summary] = await Promise.all([M.loadSummary(), C.showPosts()]);
      V.renderIdentity(profile, summary, M.isOwner);
    } catch (error) {
      return V.renderMissing(translateError(error).message);
    }
    return M.isOwner
      ? C.showPrivate()
      : followButton.init({ authorId: M.profile.id, user: M.user, onChange: C.handleFollow });
  },

  /** @returns {Promise<void>} */
  showPosts() {
    const empty = M.isOwner
      ? { title: 'La page est encore blanche.', text: 'Votre premier texte peut tenir en trois lignes.', url: '/write.html', action: 'Écrire un article' }
      : { title: 'La page est encore blanche.', text: 'Ce carnet n’a pas encore d’article publié.', url: '/', action: 'Retour au fil' };
    return postList.show(M.posts, empty);
  },

  /** @returns {Promise<void>} */
  async showPrivate() {
    try {
      V.renderPrivate(await M.loadPrivate());
      await C.handleShelf('drafts');
    } catch (error) {
      notice.show(error.message, 'danger');
    }
  },

  /**
   * @param {boolean} following - Nouvel état.
   * @returns {void}
   */
  handleFollow(following) {
    M.followers += following ? 1 : -1;
    V.renderFollowers(M.followers);
  },

  /**
   * @param {string} shelf - Liste choisie.
   * @returns {Promise<void>}
   */
  async handleShelf(shelf) {
    try {
      V.renderShelf(shelf, await M.SHELVES[shelf]());
    } catch (error) {
      notice.show(error.message, 'danger');
    }
  },

  /** @returns {Promise<void>} */
  async handleClearHistory() {
    try {
      await M.clearHistory();
      await C.handleShelf('history');
      notice.show('Votre historique de lecture est effacé.');
    } catch (error) {
      notice.show(error.message, 'danger');
    }
  },
};

C.init();
