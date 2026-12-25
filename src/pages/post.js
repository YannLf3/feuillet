import { avatar } from '../components/avatar.js';
import { comments } from '../components/comments.js';
import { followButton } from '../components/follow-button.js';
import { likeButton, likeLabel } from '../components/like-button.js';
import { notice } from '../components/notice.js';
import { reportDialog } from '../components/report-dialog.js';
import { siteHeader } from '../components/site-header.js';
import { fill, qs, qsa, readTemplate } from '../lib/dom.js';
import { translateError, unwrap } from '../lib/errors.js';
import { formatDate, timeAgo } from '../lib/format.js';
import { renderMarkdown } from '../lib/markdown.js';
import { readArticle, saveArticle } from '../lib/offline.js';
import { fetchLikedIds } from '../lib/posts.js';
import { supabase } from '../lib/supabase.js';
import { loginUrl, parsePostPath, profileUrl } from '../lib/url.js';

const DAY = 86_400_000;

/** Modèle : l'article et la relation du lecteur avec lui. */
const M = {
  user: null,
  post: null,
  isAdmin: false,
  liked: false,
  bookmarked: false,
  isOffline: false,

  /**
   * Charge l'article décrit par l'URL. Inexistant et « brouillon d'un autre » donnent le même null :
   * la RLS masque la ligne, et l'interface ne révèle rien.
   * @param {string} pathname - location.pathname.
   * @returns {Promise<object|null>} Article ou null.
   */
  async load(pathname) {
    const path = parsePostPath(pathname);
    if (!path) return null;
    // Sans réseau, supabase-js retente plusieurs secondes : la copie locale s'affiche tout de suite
    if (!navigator.onLine) {
      M.post = await readArticle(path.username, path.slug);
      M.isOffline = Boolean(M.post);
      if (M.post) return M.post;
    }
    try {
      M.post = unwrap(await supabase.from('posts')
        .select(`id, title, excerpt, body, slug, status, published_at, updated_at, likes_count, comments_count, reading_minutes,
          author:profiles!posts_author_id_fkey!inner(id, username, display_name, bio, avatar_url),
          topics:post_topics(position, topic:topics(slug, label))`)
        .eq('author.username', path.username).eq('slug', path.slug).maybeSingle());
      // Seul un article public est gardé sur l'appareil, jamais un brouillon
      if (M.post?.status === 'published') saveArticle(path.username, path.slug, M.post).catch(() => {});
    } catch (error) {
      M.post = error.code === 'network' ? await readArticle(path.username, path.slug) : null;
      if (!M.post) throw error;
      M.isOffline = true;
    }
    return M.post;
  },

  /** @returns {boolean} Le lecteur est l'auteur. */
  get isAuthor() { return M.user?.id === M.post.author.id; },

  /** @returns {boolean} Modifié au moins un jour après la publication. */
  get wasEdited() {
    return M.post.status === 'published' && new Date(M.post.updated_at) - new Date(M.post.published_at) >= DAY;
  },

  /**
   * Charge en parallèle ce qui dépend du lecteur connecté.
   * @returns {Promise<void>}
   */
  async loadReader() {
    if (!M.user || M.isOffline) return;
    const [likedIds, bookmark, profile] = await Promise.all([
      fetchLikedIds([M.post.id]),
      supabase.from('bookmarks').select('post_id').eq('post_id', M.post.id).maybeSingle().then(unwrap),
      supabase.from('profiles').select('role').eq('id', M.user.id).maybeSingle().then(unwrap),
    ]);
    M.liked = likedIds.has(M.post.id);
    M.bookmarked = Boolean(bookmark);
    M.isAdmin = profile?.role === 'admin';
  },

  /**
   * Compte la lecture, une fois par onglet : un rechargement n'est pas une nouvelle lecture.
   * @returns {Promise<void>}
   */
  async recordRead() {
    const key = `feuillet-read-${M.post.id}`;
    if (M.isOffline || M.post.status !== 'published' || sessionStorage.getItem(key)) return;
    const { error } = await supabase.rpc('record_read', { target_post: M.post.id });
    if (!error) sessionStorage.setItem(key, '1');
  },

  /**
   * Ajoute ou retire l'article des favoris. Idempotent, comme le « j'aime ».
   * @returns {Promise<boolean>} Nouvel état.
   */
  async toggleBookmark() {
    const table = supabase.from('bookmarks');
    const { error } = M.bookmarked
      ? await table.delete().eq('post_id', M.post.id)
      : await table.insert({ post_id: M.post.id });
    if (error && error.code !== '23505') throw translateError(error);
    M.bookmarked = !M.bookmarked;
    return M.bookmarked;
  },
};

/** Vue : l'article, son sommaire, les états « introuvable » et « erreur ». */
const V = {
  root: qs('#post'),

  /**
   * @param {object} post - Article.
   * @param {{ wasEdited: boolean, isAuthor: boolean, isOffline: boolean }} context - Contexte de lecture.
   * @returns {void}
   */
  render(post, { wasEdited, isAuthor, isOffline }) {
    const topics = [...post.topics].sort((a, b) => a.position - b.position).map(({ topic }) => topic);
    const isDraft = post.status === 'draft';
    V.root.innerHTML = fill(readTemplate('tpl-post'), {
      id: post.id,
      title: post.title,
      excerpt: post.excerpt,
      // Seul HTML brut issu d'un utilisateur : il sort de renderMarkdown(), donc assaini
      body: renderMarkdown(post.body),
      kicker: [topics[0]?.label, isDraft ? 'Brouillon' : 'Article publié'].filter(Boolean).join(' · '),
      topicLinks: topics.map((topic) => fill(' · <a class="link" href="/?topic={{slug}}">{{label}}</a>', topic)).join(''),
      avatar: avatar(post.author),
      largeAvatar: avatar(post.author, { large: true }),
      authorName: post.author.display_name,
      authorUrl: profileUrl(post.author.username),
      bio: post.author.bio,
      dates: V.dates(post, wasEdited),
      readingTime: `${post.reading_minutes} min de lecture`,
      editUrl: `/write.html?id=${post.id}`,
    });
    qs('#excerpt').hidden = !post.excerpt;
    qs('#draft-banner').hidden = !isDraft;
    qs('#offline-banner').hidden = !isOffline;
    qs('#edit').hidden = !isAuthor;
    // Aimer, commenter ou signaler n'a de sens que sur un article publié et en ligne
    qs('#social').hidden = isDraft || isOffline;
    V.renderToc();
    V.renderHead(post);
    V.root.setAttribute('aria-busy', 'false');
  },

  /**
   * @param {object} post - Article.
   * @param {boolean} wasEdited - Afficher la date de modification.
   * @returns {string} HTML des dates.
   */
  dates(post, wasEdited) {
    const template = '<span>{{prefix}}<time datetime="{{iso}}" title="{{relative}}">{{date}}</time></span>';
    /** @param {string} iso - Date. @param {string} prefix - Texte placé avant. @returns {string} */
    const one = (iso, prefix) => fill(template, { iso, prefix, date: formatDate(iso), relative: timeAgo(iso) });
    return [
      one(post.published_at ?? post.updated_at, ''),
      wasEdited ? one(post.updated_at, 'modifié le ') : '',
    ].join('');
  },

  /** @returns {void} */
  renderToc() {
    const headings = qsa('#body h2');
    qs('#toc-list').innerHTML = headings
      .map(({ id, textContent }) => fill('<li><a class="link" href="#{{id}}">{{text}}</a></li>', { id, text: textContent })).join('');
    qs('#toc').hidden = headings.length < 2;
  },

  /**
   * @param {object} post - Article.
   * @returns {void}
   */
  renderHead(post) {
    document.title = `${post.title} — Feuillet`;
    qs('meta[name="description"]').content = post.excerpt || `Un article de ${post.author.display_name} sur Feuillet.`;
  },

  /**
   * @param {{ liked: boolean, bookmarked: boolean, count: number }} reader - Relation du lecteur à l'article.
   * @returns {void}
   */
  renderReader({ liked, bookmarked, count }) {
    const like = qs('[data-like]', V.root);
    like.setAttribute('aria-pressed', String(liked));
    like.textContent = likeLabel(count, liked);
    V.renderBookmark(bookmarked);
  },

  /**
   * @param {boolean} bookmarked - Article enregistré.
   * @returns {void}
   */
  renderBookmark(bookmarked) {
    qs('#bookmark').setAttribute('aria-pressed', String(bookmarked));
    qs('#bookmark').textContent = bookmarked ? 'Enregistré' : 'Enregistrer';
  },

  /** @returns {void} */
  renderMissing() {
    V.root.innerHTML = readTemplate('tpl-missing');
    V.root.setAttribute('aria-busy', 'false');
    document.title = 'Page introuvable — Feuillet';
    // Un moteur de recherche ne doit pas indexer cet écran, servi avec un statut 200
    document.head.insertAdjacentHTML('beforeend', '<meta name="robots" content="noindex">');
  },

  /**
   * @param {string} text - Message d'erreur.
   * @returns {void}
   */
  renderFailure(text) {
    V.root.innerHTML = fill(readTemplate('tpl-failure'), { text });
    V.root.setAttribute('aria-busy', 'false');
  },

  /**
   * @param {() => void} onBookmark - Favori demandé.
   * @param {() => void} onReport - Signalement demandé.
   * @returns {void}
   */
  bind(onBookmark, onReport) {
    qs('#bookmark').addEventListener('click', onBookmark);
    qs('#report-post').addEventListener('click', onReport);
    document.addEventListener('feuillet:session', () => location.reload());
  },
};

/** Contrôleur. */
const C = {
  /** @returns {Promise<void>} */
  async init() {
    try {
      const [user, post] = await Promise.all([siteHeader.init(), M.load(location.pathname)]);
      M.user = user;
      if (!post) return V.renderMissing();
      V.render(post, { wasEdited: M.wasEdited, isAuthor: M.isAuthor, isOffline: M.isOffline });
    } catch (error) {
      return V.renderFailure(translateError(error).message);
    }
    return M.isOffline ? undefined : C.startInteractions();
  },

  /**
   * Active ce qui dépend du lecteur, une fois l'article lisible.
   * @returns {Promise<void>}
   */
  async startInteractions() {
    const { post, user } = M;
    V.bind(C.handleBookmark, () => reportDialog.open({ post_id: post.id }));
    V.renderReader({ liked: false, bookmarked: false, count: post.likes_count });
    try {
      await M.loadReader();
    } catch (error) {
      notice.show(error.message, 'danger');
    }
    V.renderReader({ liked: M.liked, bookmarked: M.bookmarked, count: post.likes_count });
    likeButton.track(post.id, M.liked, post.likes_count);
    likeButton.init(V.root, Boolean(user));
    reportDialog.init(Boolean(user));
    await Promise.all([
      followButton.init({ authorId: post.author.id, user }),
      post.status === 'published' ? comments.init({ post, user, isAdmin: M.isAdmin }) : undefined,
      M.recordRead(),
    ]);
  },

  /** @returns {Promise<void>} */
  async handleBookmark() {
    if (!M.user) return location.assign(loginUrl(location));
    try {
      const bookmarked = await M.toggleBookmark();
      V.renderBookmark(bookmarked);
      notice.show(bookmarked ? 'Ajouté à vos favoris, dans votre carnet.' : 'Retiré de vos favoris.');
    } catch (error) {
      notice.show(error.message, 'danger');
    }
    return undefined;
  },
};

C.init();
