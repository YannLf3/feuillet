import { avatar } from '../components/avatar.js';
import { notice } from '../components/notice.js';
import { postList } from '../components/post-list.js';
import { siteHeader } from '../components/site-header.js';
import { fill, qs, qsa, readTemplate, setBusy } from '../lib/dom.js';
import { unwrap } from '../lib/errors.js';
import { debounce } from '../lib/format.js';
import { CARD_FIELDS, fetchPage } from '../lib/posts.js';
import { supabase } from '../lib/supabase.js';
import { loginUrl, postUrl, profileUrl } from '../lib/url.js';

/** Modèle : sources du fil, recherche, sujets, découverte. */
const M = {
  user: null,
  tab: 'recents',
  topic: '',
  query: '',
  topics: [],
  /** Dernier article découvert, pour ne pas le reproposer aussitôt. */
  discovered: null,

  /**
   * Liste blanche des onglets : les clés sont les seules valeurs acceptées de ?tab=.
   * Chaque ordre se termine par id : sans départage, deux pages pourraient se chevaucher.
   */
  TABS: {
    recents: { table: 'posts', order: ['published_at', 'id'], membersOnly: false },
    populaires: { table: 'posts', order: ['likes_count', 'published_at', 'id'], membersOnly: false },
    abonnements: { table: 'followed_posts', order: ['published_at', 'id'], membersOnly: true },
    sujets: { table: 'favorite_topic_posts', order: ['published_at', 'id'], membersOnly: true },
  },

  /**
   * Lit l'état demandé par l'URL ; toute valeur inconnue retombe sur la valeur par défaut.
   * @param {string} search - location.search.
   * @returns {void}
   */
  readUrl(search) {
    const params = new URLSearchParams(search);
    const tab = params.get('tab');
    const topic = params.get('topic') ?? '';
    M.tab = Object.hasOwn(M.TABS, tab ?? '') ? tab : 'recents';
    M.topic = /^[a-z]+(-[a-z]+)*$/.test(topic) ? topic : '';
    M.query = (params.get('q') ?? '').trim().slice(0, 100);
  },

  /** @returns {string} URL qui décrit l'état courant. */
  get url() {
    const params = new URLSearchParams();
    if (M.query) params.set('q', M.query);
    else {
      if (M.tab !== 'recents') params.set('tab', M.tab);
      if (M.topic) params.set('topic', M.topic);
    }
    return params.size ? `/?${params}` : '/';
  },

  /** @returns {boolean} L'onglet courant exige une connexion que le visiteur n'a pas. */
  get needsLogin() { return !M.query && M.TABS[M.tab].membersOnly && !M.user; },

  /** @returns {string} Nom affiché du sujet filtré. */
  get topicLabel() { return M.topics.find(({ slug }) => slug === M.topic)?.label ?? M.topic; },

  /**
   * Fabrique la requête paginée de l'état courant (figé, pour que « Voir plus » reste cohérent).
   * @returns {(offset: number) => Promise<object[]>} Source pour la liste.
   */
  source() {
    const { query, topic, tab } = M;
    if (query) return (offset) => fetchPage(supabase.rpc('search_posts', { q: query }).select(CARD_FIELDS), offset);
    const { table, order } = M.TABS[tab];
    return (offset) => {
      // !inner : le filtre porte sur les articles, pas seulement sur leurs sujets
      const fields = topic ? `${CARD_FIELDS}, filter:post_topics!inner(topic_slug)` : CARD_FIELDS;
      const base = supabase.from(table).select(fields).eq('status', 'published');
      const filtered = topic ? base.eq('filter.topic_slug', topic) : base;
      return fetchPage(order.reduce((sorted, column) => sorted.order(column, { ascending: false }), filtered), offset);
    };
  },

  /**
   * Charge les sujets et ceux que le membre a choisis.
   * @returns {Promise<{ slug: string, label: string, checked: boolean }[]>}
   */
  async loadTopics() {
    const [topics, favorites] = await Promise.all([
      supabase.from('topics').select('slug, label').order('position').then(unwrap),
      M.user ? supabase.from('favorite_topics').select('topic_slug').then(unwrap) : [],
    ]);
    const chosen = new Set(favorites.map((row) => row.topic_slug));
    M.topics = topics.map((topic) => ({ ...topic, checked: chosen.has(topic.slug) }));
    return M.topics;
  },

  /**
   * @param {string[]} slugs - Sujets cochés.
   * @returns {Promise<void>}
   */
  async saveTopics(slugs) { unwrap(await supabase.rpc('set_favorite_topics', { slugs })); },

  /**
   * Tire un article publié au hasard.
   * @returns {Promise<object|null>} Article, ou null si Feuillet est encore vide.
   */
  async discover() {
    const post = unwrap(await supabase.rpc('random_post', { except_post: M.discovered }).select(CARD_FIELDS).maybeSingle());
    M.discovered = post?.id ?? M.discovered;
    return post;
  },
};

/** Vue : onglets, recherche, colonne latérale. */
const V = {
  tabs: qs('#tabs'),
  panel: qs('#panel'),
  search: qs('#search'),
  topics: qs('#topics'),

  /** Contenus des listes vides, selon le contexte. */
  EMPTY: {
    recents: { title: 'La page est encore blanche.', text: 'Aucun article publié pour le moment. Le premier pourrait être le vôtre.', url: '/write.html', action: 'Écrire un article' },
    abonnements: { title: 'Le début d’un nouveau fil.', text: 'Suivez des auteurs : leurs prochains textes apparaîtront ici.', url: '/?tab=populaires', action: 'Découvrir des auteurs' },
    sujets: { title: 'Aucun article sur vos sujets.', text: 'Choisissez vos sujets favoris, ou ajoutez-en d’autres.', url: '/settings.html#sujets', action: 'Choisir mes sujets' },
    search: { title: 'Aucun texte pour ces mots.', text: 'Essayez un autre mot, ou le nom d’un auteur.', url: '/', action: 'Effacer la recherche' },
    topic: { title: 'Aucun article sur ce sujet.', text: 'Ce sujet attend son premier texte.', url: '/', action: 'Voir tous les articles' },
    login: { title: 'Ce fil vous attend.', text: 'Connectez-vous pour retrouver les auteurs et les sujets que vous avez choisis.', action: 'Se connecter' },
  },

  /**
   * @param {string} tab - Onglet actif.
   * @returns {void}
   */
  renderTabs(tab) {
    qsa('[role="tab"]', V.tabs).map((button) => {
      const selected = button.dataset.tab === tab;
      button.setAttribute('aria-selected', String(selected));
      // Un seul onglet dans l'ordre de tabulation ; les flèches parcourent les autres
      button.tabIndex = selected ? 0 : -1;
      return button;
    });
    V.panel.setAttribute('aria-labelledby', `tab-${tab}`);
  },

  /**
   * @param {{ query: string, topicLabel: string }} state - Recherche ou sujet actif.
   * @returns {void}
   */
  renderFilter({ query, topicLabel }) {
    if (V.search.elements.q.value.trim() !== query) V.search.elements.q.value = query;
    const text = query ? `Résultats pour « {{value}} »` : topicLabel ? 'Sujet : {{value}}' : '';
    qs('#filter').innerHTML = text
      ? fill(`${text} · <a class="link" href="/">Tout afficher</a>`, { value: query || topicLabel })
      : '';
  },

  /**
   * @param {{ slug: string, label: string, checked: boolean }[]} topics - Sujets.
   * @returns {void}
   */
  renderTopics(topics) {
    const template = readTemplate('tpl-topic');
    qs('#topics-list').innerHTML = topics.map((topic) => fill(template, topic)).join('');
    qsa('input', V.topics).map((input, index) => Object.assign(input, { checked: topics[index].checked }));
  },

  /**
   * @param {object|null} post - Article tiré au hasard.
   * @returns {void}
   */
  renderDiscover(post) {
    qs('#discover').innerHTML = post
      ? fill(readTemplate('tpl-discover'), {
        avatar: avatar(post.author),
        author: post.author.display_name,
        authorUrl: profileUrl(post.author.username),
        topic: post.topics.map(({ topic }) => topic.label).join(' · ') || 'Carnet libre',
        title: post.title,
        url: postUrl(post.author.username, post.slug),
      })
      : '<p class="help">Rien à découvrir pour l’instant.</p>';
  },

  /**
   * Clic et flèches gauche / droite, Début, Fin (motif ARIA « tabs »).
   * @param {(tab: string) => void} handler - Handler du Contrôleur.
   * @returns {void}
   */
  bindTabs(handler) {
    V.tabs.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tab]');
      if (button) handler(button.dataset.tab);
    });
    V.tabs.addEventListener('keydown', (event) => {
      const buttons = qsa('[role="tab"]', V.tabs);
      const index = buttons.indexOf(document.activeElement);
      const targets = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: -1 };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      const next = buttons.at(targets[event.key] % buttons.length);
      next.focus();
      handler(next.dataset.tab);
    });
  },

  /**
   * @param {(query: string) => void} handler - Handler du Contrôleur.
   * @returns {void}
   */
  bindSearch(handler) {
    const read = () => handler(V.search.elements.q.value.trim());
    V.search.addEventListener('input', debounce(read, 350));
    V.search.addEventListener('submit', (event) => {
      event.preventDefault();
      read();
    });
  },

  /**
   * @param {(slugs: string[], button: HTMLButtonElement) => void} onTopics - Sujets enregistrés.
   * @param {() => void} onDiscover - Autre sélection demandée.
   * @returns {void}
   */
  bindAside(onTopics, onDiscover) {
    V.topics.addEventListener('submit', (event) => {
      event.preventDefault();
      onTopics(new FormData(V.topics).getAll('topics'), event.submitter);
    });
    qs('#discover-next').addEventListener('click', onDiscover);
  },

  /**
   * @param {() => void} onHistory - Boutons Précédent / Suivant du navigateur.
   * @param {(user: object|null) => void} onSession - Connexion ou déconnexion.
   * @returns {void}
   */
  bindGlobal(onHistory, onSession) {
    window.addEventListener('popstate', onHistory);
    document.addEventListener('feuillet:session', (event) => onSession(event.detail));
  },
};

/** Contrôleur. */
const C = {
  /** @returns {Promise<void>} */
  async init() {
    M.readUrl(location.search);
    V.bindTabs(C.handleTab);
    V.bindSearch(C.handleSearch);
    V.bindAside(C.handleTopics, C.handleDiscover);
    V.renderTabs(M.tab);
    M.user = await siteHeader.init();
    postList.init(Boolean(M.user));
    V.bindGlobal(C.handleHistory, C.handleSession);
    await Promise.all([C.showPosts(), C.showTopics(), C.handleDiscover()]);
  },

  /** @returns {Promise<void>} */
  async showPosts() {
    V.renderTabs(M.tab);
    V.renderFilter({ query: M.query, topicLabel: M.topic && M.topicLabel });
    if (M.needsLogin) {
      const url = loginUrl({ pathname: '/', search: `?tab=${M.tab}` });
      return postList.show(async () => [], { ...V.EMPTY.login, url });
    }
    const empty = M.query ? V.EMPTY.search : M.topic ? V.EMPTY.topic : V.EMPTY[M.tab] ?? V.EMPTY.recents;
    return postList.show(M.source(), empty);
  },

  /** @returns {Promise<void>} */
  async showTopics() {
    try {
      V.renderTopics(await M.loadTopics());
      V.renderFilter({ query: M.query, topicLabel: M.topic && M.topicLabel });
    } catch (error) {
      // Bloc secondaire : le message d'erreur principal est celui de la liste
      console.warn('Sujets indisponibles', error);
    }
  },

  /**
   * Un onglet est une destination : pushState, pour que « Retour » revienne à l'onglet précédent.
   * @param {string} tab - Onglet choisi.
   * @returns {void}
   */
  handleTab(tab) {
    if (tab === M.tab && !M.query && !M.topic) return;
    Object.assign(M, { tab, query: '', topic: '' });
    history.pushState(null, '', M.url);
    C.showPosts();
  },

  /**
   * Une recherche se précise lettre après lettre : replaceState, sinon l'historique se remplirait.
   * @param {string} query - Texte saisi.
   * @returns {void}
   */
  handleSearch(query) {
    if (query === M.query || query.length === 1) return;
    M.query = query;
    history.replaceState(null, '', M.url);
    C.showPosts();
  },

  /** @returns {void} */
  handleHistory() {
    M.readUrl(location.search);
    C.showPosts();
  },

  /**
   * @param {string[]} slugs - Sujets cochés.
   * @param {HTMLButtonElement} button - Bouton d'envoi.
   * @returns {Promise<void>}
   */
  async handleTopics(slugs, button) {
    if (!M.user) return location.assign(loginUrl({ pathname: '/', search: '?tab=sujets' }));
    setBusy(button, true);
    try {
      await M.saveTopics(slugs);
      notice.show('Vos sujets sont enregistrés.');
      if (M.tab === 'sujets') C.showPosts();
    } catch (error) {
      notice.show(error.message, 'danger');
    }
    return setBusy(button, false);
  },

  /** @returns {Promise<void>} */
  async handleDiscover() {
    try {
      V.renderDiscover(await M.discover());
    } catch (error) {
      console.warn('Découverte indisponible', error);
    }
  },

  /**
   * @param {object|null} user - Membre désormais connecté.
   * @returns {void}
   */
  handleSession(user) {
    M.user = user;
    postList.setMember(Boolean(user));
    C.showPosts();
    C.showTopics();
  },
};

C.init();
