import { avatar } from '../components/avatar.js';
import { notice } from '../components/notice.js';
import { siteHeader } from '../components/site-header.js';
import { theme } from '../components/theme.js';
import { auth } from '../lib/auth.js';
import { db } from '../lib/db.js';
import { clearFieldErrors, fill, qs, qsa, readTemplate, setBusy, showFieldError } from '../lib/dom.js';
import { AppError, translateError, unwrap, ValidationError } from '../lib/errors.js';
import { toSquareWebp } from '../lib/image.js';
import { loginUrl, USERNAME_PATTERN } from '../lib/url.js';

/** Mot à recopier avant la suppression du compte. */
const REMOVAL_WORD = 'SUPPRIMER';

/** Modèle : profil, sujets, données et suppression. */
const M = {
  user: null,
  profile: null,

  /**
   * @returns {Promise<{ slug: string, label: string, checked: boolean }[]>} Sujets, après chargement du profil.
   */
  async load() {
    const [profile, topics, favorites] = await Promise.all([
      db.from('profiles').select('id, username, display_name, bio, avatar_url, role').eq('id', M.user.id).single().then(unwrap),
      db.from('topics').select('slug, label').order('position').then(unwrap),
      db.from('favorite_topics').select('topic_slug').then(unwrap),
    ]);
    M.profile = profile;
    const chosen = new Set(favorites.map((row) => row.topic_slug));
    return topics.map((topic) => ({ ...topic, checked: chosen.has(topic.slug) }));
  },

  /**
   * Écrit des colonnes du profil et vérifie qu'une ligne a bien été modifiée.
   * @param {object} row - Colonnes.
   * @returns {Promise<void>}
   */
  async updateProfile(row) {
    M.profile = unwrap(await db.from('profiles').update(row).eq('id', M.user.id)
      .select('id, username, display_name, bio, avatar_url, role').single());
  },

  /**
   * @param {FormData} formData - Formulaire de profil.
   * @returns {Promise<void>}
   */
  async saveProfile(formData) {
    const displayName = String(formData.get('display_name')).trim();
    const username = String(formData.get('username')).trim();
    const bio = String(formData.get('bio')).trim();
    if (!displayName || displayName.length > 60) throw new ValidationError('Le nom public compte de 1 à 60 caractères.', 'display_name');
    if (!USERNAME_PATTERN.test(username)) {
      throw new ValidationError('3 à 24 caractères : lettres minuscules sans accent, chiffres ou tirets bas.', 'username');
    }
    if (bio.length > 280) throw new ValidationError('La biographie ne peut pas dépasser 280 caractères.', 'bio');
    try {
      await M.updateProfile({ display_name: displayName, username, bio: bio || null });
    } catch (error) {
      // Seule contrainte d'unicité modifiable ici : le pseudo
      throw error.code === '23505' ? new ValidationError('Ce pseudo est déjà pris.', 'username') : error;
    }
  },

  /**
   * Remplace la photo. Le serveur vérifie le fichier, le range et met le profil à jour :
   * le navigateur n'a aucun accès direct au stockage.
   * @param {File|null} file - Image choisie, ou null pour retirer la photo.
   * @returns {Promise<void>}
   */
  async saveAvatar(file) {
    const request = file
      ? { method: 'PUT', headers: { 'Content-Type': 'image/webp' }, body: await toSquareWebp(file) }
      : { method: 'DELETE' };
    const response = await fetch('/api/avatar', request).catch((error) => { throw translateError(error); });
    if (response.status === 401) throw translateError({ code: 'PGRST301' });
    if (!response.ok) throw new AppError('La photo n’a pas pu être enregistrée. Réessayez dans un instant.', { code: String(response.status) });
    M.profile = { ...M.profile, ...await response.json() };
  },

  /**
   * @param {string[]} slugs - Sujets cochés.
   * @returns {Promise<void>}
   */
  async saveTopics(slugs) { unwrap(await db.rpc('set_favorite_topics', { slugs })); },

  /**
   * Droit à la portabilité : tout ce que Feuillet sait de la personne, dans un format ouvert.
   * @returns {Promise<string>} JSON indenté.
   */
  async exportData() {
    const { id } = M.user;
    const [articles, comments, likes, bookmarks, history, follows, favorites, reports] = await Promise.all([
      db.from('posts').select('title, excerpt, body, slug, status, published_at, created_at, updated_at, likes_count, comments_count, topics:post_topics(topic_slug)').eq('author_id', id).order('id'),
      db.from('comments').select('post_id, body, created_at').eq('author_id', id).order('id'),
      db.from('likes').select('post_id, created_at').eq('user_id', id),
      db.from('bookmarks').select('post_id, created_at').eq('user_id', id),
      db.from('reading_history').select('post_id, read_at').eq('user_id', id),
      db.from('follows').select('created_at, author:profiles!follows_following_id_fkey(username)').eq('follower_id', id),
      db.from('favorite_topics').select('topic_slug').eq('user_id', id),
      db.from('reports').select('post_id, comment_id, reason, details, status, created_at').eq('reporter_id', id),
    ]).then((responses) => responses.map(unwrap));
    return JSON.stringify({
      exported_at: new Date().toISOString(),
      account: { email: M.user.email, created_at: M.user.created_at },
      profile: M.profile,
      articles, comments, likes, bookmarks, reading_history: history, follows, favorite_topics: favorites, reports,
    }, null, 2);
  },

  /**
   * Demande la suppression au serveur : elle exige un accès à la base que le navigateur n'a pas.
   * Le compte visé est celui du cookie de session ; aucun identifiant n'est transmis.
   * @param {string} password - Mot de passe, vérifié par le serveur.
   * @returns {Promise<void>}
   */
  async removeAccount(password) {
    const response = await fetch('/api/account', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    }).catch((error) => { throw translateError(error); });
    if (response.status === 403) throw new ValidationError('Mot de passe incorrect.', 'password');
    if (!response.ok) throw new AppError('La suppression a échoué. Réessayez dans un instant.', { code: String(response.status) });
    await M.signOut();
  },

  /**
   * Déconnecte cet appareil, même hors ligne.
   * @returns {Promise<void>}
   */
  async signOut() { await auth.signOut(); },
};

/** Vue. */
const V = {
  sections: qs('#sections'),
  removal: qs('#suppression'),

  /**
   * @param {object} profile - Profil enregistré.
   * @returns {void}
   */
  renderProfile(profile) {
    const { display_name: name, username, bio } = qs('#profil').elements;
    name.value = profile.display_name;
    username.value = profile.username;
    bio.value = profile.bio ?? '';
    qs('#username-current').textContent = `@${profile.username}`;
    qs('[data-nav="notebook"]').href = `/u/${profile.username}`;
    qs('#moderation-link').hidden = profile.role !== 'admin';
    V.renderAvatar(profile);
  },

  /**
   * @param {object} profile - Profil enregistré.
   * @returns {void}
   */
  renderAvatar(profile) {
    qs('#avatar').innerHTML = avatar(profile, { large: true });
    qs('#avatar-clear').hidden = !profile.avatar_url;
  },

  /**
   * @param {{ slug: string, label: string, checked: boolean }[]} topics - Sujets.
   * @returns {void}
   */
  renderTopics(topics) {
    const template = readTemplate('tpl-topic');
    qs('#topics-list').innerHTML = topics.map((topic) => fill(template, topic)).join('');
    qsa('#topics-list input').map((input, index) => Object.assign(input, { checked: topics[index].checked }));
  },

  /**
   * @param {{ email: string, choice: string }} account - Adresse et thème choisi.
   * @returns {void}
   */
  renderAccount({ email, choice }) {
    qs('#account-email').value = email;
    qs(`[name="theme"][value="${choice}"]`).checked = true;
  },

  /**
   * Propose un fichier au téléchargement.
   * @param {string} json - Contenu.
   * @returns {void}
   */
  download(json) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    link.download = `feuillet-export-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  },

  /**
   * @param {HTMLFormElement} form - Formulaire.
   * @param {AppError} error - Erreur traduite.
   * @returns {void}
   */
  renderError(form, error) {
    if (!form || !error.field || !showFieldError(form, error.field, error.message)) notice.show(error.message, 'danger');
  },

  /**
   * Dernière confirmation : le bouton ne s'active que si le mot est exact.
   * @returns {Promise<boolean>} true si la suppression est confirmée.
   */
  confirmRemoval() {
    const dialog = qs('#removal-dialog');
    qs('#removal-word').value = '';
    qs('#removal-confirm').disabled = true;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    });
  },

  /**
   * @param {{ onSubmit: Function, onAvatar: Function, onExport: Function, onLogout: Function }} handlers - Handlers du Contrôleur.
   * @returns {void}
   */
  bind({ onSubmit, onAvatar, onExport, onLogout }) {
    // Un seul écouteur submit : data-action dit quel formulaire est concerné
    V.sections.addEventListener('submit', (event) => {
      event.preventDefault();
      onSubmit(event.target, event.submitter);
    });
    V.removal.addEventListener('input', () => {
      const { understood, password } = V.removal.elements;
      qs('#removal-submit').disabled = !understood.checked || !password.value;
    });
    qs('#removal-word').addEventListener('input', (event) => {
      qs('#removal-confirm').disabled = event.target.value.trim() !== REMOVAL_WORD;
    });
    qs('#avatar-file').addEventListener('change', (event) => {
      const [file] = event.target.files;
      // Remis à zéro : choisir deux fois le même fichier doit fonctionner
      event.target.value = '';
      if (file) onAvatar(file);
    });
    qs('#avatar-clear').addEventListener('click', () => onAvatar(null));
    qs('#export').addEventListener('click', (event) => onExport(event.currentTarget));
    qs('#logout').addEventListener('click', onLogout);
    document.addEventListener('feuillet:session', (event) => { if (!event.detail) location.assign('/'); });
  },
};

/** Contrôleur. */
const C = {
  /** @returns {Promise<void>} */
  async init() {
    M.user = await siteHeader.init();
    if (!M.user) return location.replace(loginUrl(location));
    V.bind({ onSubmit: C.handleSubmit, onAvatar: C.handleAvatar, onExport: C.handleExport, onLogout: C.handleLogout });
    V.renderAccount({ email: M.user.email, choice: theme.choice });
    try {
      V.renderTopics(await M.load());
      V.renderProfile(M.profile);
    } catch (error) {
      notice.show(translateError(error).message, 'danger');
    }
    return undefined;
  },

  /** Une action par formulaire ; chacune renvoie le message de succès, ou null si elle est abandonnée. */
  ACTIONS: {
    /** @param {FormData} formData - Formulaire. @returns {Promise<string>} */
    async profile(formData) {
      await M.saveProfile(formData);
      V.renderProfile(M.profile);
      return 'Votre profil est enregistré.';
    },
    /** @param {FormData} formData - Formulaire. @returns {Promise<string>} */
    async topics(formData) {
      await M.saveTopics(formData.getAll('topics'));
      return 'Vos sujets sont enregistrés.';
    },
    /** @param {FormData} formData - Formulaire. @returns {Promise<string>} */
    async theme(formData) {
      theme.set(formData.get('theme'));
      return 'Votre thème est enregistré sur cet appareil.';
    },
    /** @param {FormData} formData - Formulaire. @returns {Promise<string|null>} */
    async removal(formData) {
      if (!(await V.confirmRemoval())) return null;
      notice.later('Votre compte et vos contenus ont été supprimés.');
      try {
        await M.removeAccount(String(formData.get('password')));
      } catch (error) {
        sessionStorage.removeItem('feuillet-notice');
        throw error;
      }
      location.assign('/');
      return null;
    },
  },

  /**
   * @param {HTMLFormElement} form - Formulaire envoyé.
   * @param {HTMLButtonElement} button - Bouton d'envoi.
   * @returns {Promise<void>}
   */
  async handleSubmit(form, button) {
    clearFieldErrors(form);
    setBusy(button, true);
    try {
      const message = await C.ACTIONS[form.dataset.action](new FormData(form));
      if (message) notice.show(message);
    } catch (error) {
      V.renderError(form, translateError(error));
    }
    setBusy(button, false);
  },

  /**
   * @param {File|null} file - Nouvelle photo, ou null pour la retirer.
   * @returns {Promise<void>}
   */
  async handleAvatar(file) {
    try {
      await M.saveAvatar(file);
      V.renderAvatar(M.profile);
      notice.show(file ? 'Votre photo est enregistrée.' : 'Votre photo est retirée.');
    } catch (error) {
      notice.show(translateError(error).message, 'danger');
    }
  },

  /**
   * @param {HTMLButtonElement} button - Bouton d'export.
   * @returns {Promise<void>}
   */
  async handleExport(button) {
    setBusy(button, true, 'Préparation…');
    try {
      V.download(await M.exportData());
    } catch (error) {
      notice.show(translateError(error).message, 'danger');
    }
    setBusy(button, false);
  },

  /** @returns {Promise<void>} */
  async handleLogout() {
    notice.later('Vous êtes déconnecté.');
    // La redirection suit l'événement de session (voir V.bind)
    await M.signOut();
  },
};

C.init();
