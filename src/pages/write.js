import { notice } from '../components/notice.js';
import { isVisualSafe, richEditor } from '../components/rich-editor.js';
import { siteHeader } from '../components/site-header.js';
import { Post } from '../domain/Post.js';
import { clearFieldErrors, fill, qs, qsa, setBusy, showFieldError } from '../lib/dom.js';
import { AppError, translateError, unwrap } from '../lib/errors.js';
import { countWords, debounce, formatTime, plural } from '../lib/format.js';
import { renderMarkdown } from '../lib/markdown.js';
import { supabase } from '../lib/supabase.js';
import { loginUrl, postUrl } from '../lib/url.js';

const FIELDS = 'id, author_id, title, excerpt, body, slug, status, updated_at, topics:post_topics(topic_slug, position)';
const MAX_SLUG_ATTEMPTS = 3;

/** Modèle : l'article en cours d'écriture. */
const M = {
  user: null,
  /** Dernière version enregistrée ; null pour un nouvel article. */
  saved: null,
  body: '',
  isDirty: false,

  /**
   * @param {string} search - location.search.
   * @returns {number|null} Identifiant demandé par ?id=, ou null.
   */
  readId(search) {
    const id = Number(new URLSearchParams(search).get('id'));
    return Number.isSafeInteger(id) && id > 0 ? id : null;
  },

  /**
   * @param {number} id - Article à modifier.
   * @returns {Promise<void>}
   * @throws {AppError} Si l'article est introuvable ou appartient à quelqu'un d'autre.
   */
  async load(id) {
    const post = unwrap(await supabase.from('posts').select(FIELDS).eq('id', id).maybeSingle());
    if (!post) throw new AppError('Cet article est introuvable.', { code: 'not_found' });
    // Lire n'est pas modifier : l'article publié d'un autre est lisible, la base refuserait l'écriture
    if (post.author_id !== M.user.id) throw new AppError('Cet article appartient à un autre carnet : vous ne pouvez pas le modifier.', { code: '42501' });
    M.saved = post;
    M.body = post.body;
  },

  /** @returns {boolean} L'article est actuellement public. */
  get isPublished() { return M.saved?.status === 'published'; },

  /** @returns {string} URL publique de l'article enregistré. */
  get url() { return postUrl(M.user.username, M.saved.slug); },

  /** @returns {Promise<{ slug: string, label: string }[]>} Sujets proposés. */
  async loadTopics() { return unwrap(await supabase.from('topics').select('slug, label').order('position')); },

  /**
   * Enregistre l'article puis ses sujets.
   * @param {Post} post - Article valide.
   * @returns {Promise<void>}
   */
  async save(post) {
    const row = post.toRow();
    // Une adresse déjà diffusée ne change plus, même si le titre évolue ;
    // et un slug déjà départagé (suffixe) est gardé tant que le titre ne change pas
    if (M.saved && (M.isPublished || M.saved.title === row.title)) row.slug = M.saved.slug;
    const saved = await M.write(row, MAX_SLUG_ATTEMPTS);
    M.saved = { ...M.saved, ...saved };
    unwrap(await supabase.rpc('set_post_topics', { target_post: saved.id, slugs: post.topics }));
    M.isDirty = false;
  },

  /**
   * Écrit la ligne. Si le slug est pris (23505), réessaie avec un suffixe aléatoire,
   * un nombre borné de fois : jamais de boucle infinie.
   * @param {object} row - Colonnes à écrire.
   * @param {number} attempts - Tentatives restantes.
   * @returns {Promise<object>} Ligne enregistrée.
   */
  async write(row, attempts) {
    const table = supabase.from('posts');
    const query = M.saved ? table.update(row).eq('id', M.saved.id) : table.insert(row);
    const { data, error } = await query.select('id, title, slug, status, updated_at');
    if (error?.code === '23505' && attempts > 1) {
      const suffix = crypto.randomUUID().slice(0, 6);
      return M.write({ ...row, slug: `${new Post().setTitle(row.title).slug.slice(0, 73)}-${suffix}` }, attempts - 1);
    }
    if (error) throw translateError(error);
    // La RLS écarte une ligne sans erreur : zéro ligne modifiée signifie « pas le droit »
    if (!data.length) throw new AppError('L’article n’a pas pu être modifié : il ne vous appartient pas ou n’existe plus.', { code: '42501' });
    return data[0];
  },

  /** @returns {Promise<void>} */
  async remove() {
    const rows = unwrap(await supabase.from('posts').delete().eq('id', M.saved.id).select('id'));
    if (!rows.length) throw new AppError('L’article n’a pas pu être supprimé.', { code: '42501' });
    M.isDirty = false;
  },
};

/** Vue. */
const V = {
  form: qs('#editor'),
  isVisual: true,

  /**
   * @param {{ slug: string, label: string }[]} topics - Sujets proposés.
   * @returns {void}
   */
  renderTopics(topics) {
    const options = topics.map((topic) => fill('<option value="{{slug}}">{{label}}</option>', topic)).join('');
    qsa('[name="topics"]', V.form).map((select) => select.insertAdjacentHTML('beforeend', options));
  },

  /**
   * Remplit le formulaire avec un article existant.
   * @param {object} post - Article enregistré.
   * @returns {void}
   */
  fillForm(post) {
    const { title, excerpt } = V.form.elements;
    title.value = post.title;
    excerpt.value = post.excerpt ?? '';
    const chosen = [...post.topics].sort((a, b) => a.position - b.position);
    qsa('[name="topics"]', V.form).map((select, index) => Object.assign(select, { value: chosen[index]?.topic_slug ?? '' }));
  },

  /**
   * Affiche le corps dans l'éditeur visuel ou dans la zone Markdown.
   * @param {string} body - Markdown.
   * @param {boolean} isVisual - Mode visuel.
   * @returns {void}
   */
  renderBody(body, isVisual) {
    V.isVisual = isVisual;
    qs('#visual').hidden = !isVisual;
    qs('#markdown').hidden = isVisual;
    qs('#mode-toggle').textContent = isVisual ? 'Mode Markdown ›' : 'Mode visuel ›';
    if (isVisual) richEditor.setMarkdown(body);
    else {
      V.form.elements.body.value = body;
      V.renderLive(body);
    }
  },

  /** Aperçu en direct du mode Markdown, temporisé : rendre 30 000 caractères à chaque touche bloquerait la saisie. */
  renderLive: debounce((body) => { qs('#live-preview').innerHTML = renderMarkdown(body); }, 250),

  /**
   * Compteurs, temporisés et hors région live : un lecteur d'écran ne les lit pas à chaque frappe.
   */
  renderCounts: debounce((body) => {
    const { title, excerpt } = V.form.elements;
    qs('#title-count').textContent = `${title.value.length} / 140`;
    qs('#excerpt-count').textContent = `${excerpt.value.length} / 280`;
    qs('#word-count').textContent = plural(countWords(body), 'mot');
  }, 200),

  /**
   * Libellés et boutons selon le statut.
   * @param {{ isPublished: boolean, url: string|null, updatedAt: string|null }} state - État enregistré.
   * @returns {void}
   */
  renderStatus({ isPublished, url, updatedAt }) {
    const label = isPublished ? 'Publié' : 'Brouillon';
    qs('#status-label').textContent = label;
    qs('#status-help').textContent = isPublished
      ? 'Visible par tout le monde. Vos modifications sont publiées dès l’enregistrement.'
      : 'Visible par vous uniquement. Publier rendra ce texte public et gratuit.';
    qs('#save-state').innerHTML = updatedAt
      ? fill('{{label}} · Dernier enregistrement à <time datetime="{{iso}}">{{time}}</time>', { label, iso: updatedAt, time: formatTime(updatedAt) })
      : 'Brouillon · Pas encore enregistré';
    qs('#publish').textContent = isPublished ? 'Mettre à jour' : 'Publier';
    qs('#unpublish').hidden = !isPublished;
    qs('#view-post').hidden = !updatedAt;
    if (url) qs('#view-post').href = url;
    qs('#remove').hidden = !updatedAt;
  },

  /** @returns {void} */
  renderDirty() { qs('#save-state').textContent = 'Modifications non enregistrées'; },

  /**
   * Bascule entre l'écriture et l'aperçu complet.
   * @param {string|null} body - Markdown à afficher, ou null pour revenir à l'écriture.
   * @returns {void}
   */
  renderPreview(body) {
    const isOpen = body !== null;
    qs('#writing').hidden = isOpen;
    qs('#preview').hidden = !isOpen;
    qs('#preview-toggle').setAttribute('aria-pressed', String(isOpen));
    qs('#preview-toggle').textContent = isOpen ? 'Écrire' : 'Aperçu';
    if (!isOpen) return;
    const { title, excerpt } = V.form.elements;
    qs('#preview-title').textContent = title.value || 'Sans titre';
    qs('#preview-excerpt').textContent = excerpt.value;
    qs('#preview-excerpt').hidden = !excerpt.value;
    qs('#preview-body').innerHTML = renderMarkdown(body);
  },

  /**
   * Article inaccessible : le message, et plus rien à saisir.
   * @param {string} message - Explication.
   * @returns {void}
   */
  renderBlocked(message) {
    qs('#editor-message').textContent = message;
    qs('#editor-fields').disabled = true;
    qsa('button[type="submit"], #preview-toggle', V.form).map((button) => Object.assign(button, { disabled: true }));
    richEditor.setEditable(false);
  },

  /**
   * Montre une erreur sous son champ, ou en tête de formulaire à défaut.
   * @param {AppError} error - Erreur traduite.
   * @returns {void}
   */
  renderError(error) {
    V.renderPreview(null);
    if (error.field === 'body') {
      qs('#body-error').textContent = error.message;
      if (V.isVisual) richEditor.focus();
      else V.form.elements.body.focus();
    } else if (!error.field || !showFieldError(V.form, error.field, error.message)) {
      qs('#editor-message').textContent = error.message;
    }
  },

  /** @returns {void} */
  clearErrors() {
    clearFieldErrors(V.form);
    qs('#editor-message').textContent = '';
  },

  /**
   * @param {string} body - Markdown courant.
   * @param {string} status - Statut voulu.
   * @returns {FormData} Champs du formulaire, corps compris quel que soit le mode.
   */
  readForm(body, status) {
    const formData = new FormData(V.form);
    formData.set('body', body);
    formData.set('status', status);
    return formData;
  },

  /**
   * @param {string} id - Identifiant de la boîte de dialogue.
   * @returns {Promise<boolean>} true si l'action est confirmée.
   */
  confirm(id) {
    const dialog = qs(id);
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    });
  },

  /**
   * @param {{ onSubmit: Function, onInput: Function, onPreview: Function, onMode: Function, onRemove: Function, isDirty: () => boolean }} handlers - Handlers du Contrôleur.
   * @returns {void}
   */
  bind({ onSubmit, onInput, onPreview, onMode, onRemove, isDirty }) {
    V.form.addEventListener('submit', (event) => {
      event.preventDefault();
      // event.submitter dit quel bouton a servi ; la touche Entrée dans le titre enregistre
      onSubmit(event.submitter?.value ?? 'save', event.submitter ?? qs('button[value="save"]', V.form));
    });
    V.form.addEventListener('input', (event) => {
      if (event.target.name) onInput(event.target.name === 'body' ? event.target.value : null);
    });
    qs('#preview-toggle').addEventListener('click', onPreview);
    qs('#mode-toggle').addEventListener('click', onMode);
    qs('#remove').addEventListener('click', onRemove);
    document.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        onSubmit('save', qs('button[value="save"]', V.form));
      }
    });
    window.addEventListener('beforeunload', (event) => { if (isDirty()) event.preventDefault(); });
  },
};

/** Contrôleur. */
const C = {
  busy: false,

  /** @returns {Promise<void>} */
  async init() {
    M.user = await siteHeader.init();
    // Confort seulement : la vraie protection est la RLS
    if (!M.user) return location.replace(loginUrl(location));
    richEditor.init({ element: qs('#visual-editor'), onChange: C.handleBody });
    V.bind({
      onSubmit: C.handleSubmit,
      onInput: C.handleInput,
      onPreview: C.handlePreview,
      onMode: C.handleMode,
      onRemove: C.handleRemove,
      isDirty: () => M.isDirty,
    });
    const id = M.readId(location.search);
    try {
      const [topics] = await Promise.all([M.loadTopics(), id ? M.load(id) : undefined]);
      V.renderTopics(topics);
      if (M.saved) V.fillForm(M.saved);
      V.renderBody(M.body, isVisualSafe(M.body));
      C.refresh();
    } catch (error) {
      V.renderBlocked(translateError(error).message);
    }
    return undefined;
  },

  /** @returns {void} */
  refresh() {
    V.renderStatus({ isPublished: M.isPublished, url: M.saved && M.url, updatedAt: M.saved?.updated_at ?? null });
    V.renderCounts(M.body);
  },

  /**
   * Le contenu de l'éditeur visuel a changé.
   * @param {string} body - Markdown.
   * @returns {void}
   */
  handleBody(body) {
    M.body = body;
    C.handleInput(null);
  },

  /**
   * @param {string|null} body - Nouveau Markdown si la zone de texte a changé.
   * @returns {void}
   */
  handleInput(body) {
    if (body !== null) {
      M.body = body;
      V.renderLive(body);
    }
    if (!M.isDirty) V.renderDirty();
    M.isDirty = true;
    V.renderCounts(M.body);
  },

  /**
   * Valide une seule fois, au même endroit pour les trois actions.
   * @param {string} action - save, publish ou unpublish.
   * @param {HTMLButtonElement} button - Bouton utilisé.
   * @returns {Promise<void>}
   */
  async handleSubmit(action, button) {
    if (C.busy || button.disabled) return;
    const status = { publish: 'published', unpublish: 'draft' }[action] ?? M.saved?.status ?? 'draft';
    const isFirstPublication = action === 'publish' && !M.isPublished;
    V.clearErrors();
    try {
      const post = Post.fromForm(V.readForm(M.body, status)).validate();
      if (isFirstPublication && !(await V.confirm('#publish-dialog'))) return;
      C.busy = true;
      setBusy(button, true, 'Enregistrement…');
      await M.save(post);
      if (isFirstPublication) {
        notice.later('Votre article est publié.');
        location.assign(M.url);
        return;
      }
      history.replaceState(null, '', `/write.html?id=${M.saved.id}`);
      setBusy(button, false);
      C.refresh();
      notice.show(status === 'published' ? 'Article mis à jour.' : 'Brouillon enregistré.');
    } catch (error) {
      if (C.busy) setBusy(button, false);
      V.renderError(translateError(error));
    }
    C.busy = false;
  },

  /** @returns {void} */
  handlePreview() { V.renderPreview(qs('#preview').hidden ? M.body : null); },

  /** @returns {void} */
  handleMode() {
    if (!V.isVisual && !isVisualSafe(M.body)) {
      notice.show('Ce texte contient une image, un tableau ou du HTML : il reste en mode Markdown.', 'danger');
      return;
    }
    V.renderBody(M.body, !V.isVisual);
  },

  /** @returns {Promise<void>} */
  async handleRemove() {
    if (!(await V.confirm('#remove-dialog'))) return;
    try {
      await M.remove();
      notice.later('Article supprimé.');
      location.assign(`/u/${M.user.username}`);
    } catch (error) {
      V.renderError(translateError(error));
    }
  },
};

C.init();
