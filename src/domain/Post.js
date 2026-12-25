import { ValidationError } from '../lib/errors.js';
import { slugify } from '../lib/format.js';
import { Content } from './Content.js';

const STATUSES = ['draft', 'published'];
const MAX_TOPICS = 2;

/** Article : brouillon ou publié. Reprend les règles RG3 à RG6, garanties aussi par la base. */
export class Post extends Content {
  static MAX_BODY = 50_000;

  #title = '';
  #excerpt = '';
  #status = 'draft';
  #topics = [];

  /** @returns {string} */
  get title() { return this.#title; }

  /** @returns {string} */
  get excerpt() { return this.#excerpt; }

  /** @returns {'draft'|'published'} */
  get status() { return this.#status; }

  /** @returns {string[]} Slugs des sujets, le principal en premier. */
  get topics() { return [...this.#topics]; }

  /** @returns {string} Slug dérivé du titre, jamais vide (un titre peut n'être fait que d'émojis). */
  get slug() { return slugify(this.#title) || 'article'; }

  /**
   * @param {string} value - Titre, de 3 à 140 caractères.
   * @returns {this}
   * @throws {ValidationError} Si la longueur est refusée.
   */
  setTitle(value) {
    const title = String(value ?? '').trim().replace(/\s+/g, ' ');
    const { length } = Array.from(title);
    if (length < 3 || length > 140) {
      throw new ValidationError('Le titre doit compter entre 3 et 140 caractères.', 'title');
    }
    this.#title = title;
    return this;
  }

  /**
   * @param {string} value - Chapô facultatif, 280 caractères au plus.
   * @returns {this}
   * @throws {ValidationError} Si le texte est trop long.
   */
  setExcerpt(value) {
    const excerpt = String(value ?? '').trim();
    if (Array.from(excerpt).length > 280) {
      throw new ValidationError('Le chapô ne peut pas dépasser 280 caractères.', 'excerpt');
    }
    this.#excerpt = excerpt;
    return this;
  }

  /**
   * @param {string} value - Statut, dans la liste blanche.
   * @returns {this}
   * @throws {ValidationError} Si le statut est inconnu.
   */
  setStatus(value) {
    if (!STATUSES.includes(value)) throw new ValidationError('Statut inconnu.', 'status');
    this.#status = value;
    return this;
  }

  /**
   * @param {string[]} slugs - Sujets choisis ; vides et doublons ignorés.
   * @returns {this}
   * @throws {ValidationError} Au-delà de deux sujets.
   */
  setTopics(slugs) {
    const topics = [...new Set(slugs.filter(Boolean))];
    if (topics.length > MAX_TOPICS) throw new ValidationError('Deux sujets au maximum.', 'topics');
    this.#topics = topics;
    return this;
  }

  /**
   * Un article publié exige un corps ; un brouillon peut rester vide.
   * @returns {this}
   * @throws {ValidationError} Si l'article n'est pas publiable.
   */
  validate() {
    if (!this.#title) throw new ValidationError('Donnez un titre à votre article.', 'title');
    if (this.#status === 'published' && !this.body) {
      throw new ValidationError('Écrivez quelques mots avant de publier.', 'body');
    }
    return this;
  }

  /**
   * Première barrière contre le mass assignment ; la vraie est le GRANT par colonne.
   * @returns {{ title: string, excerpt: string|null, body: string, slug: string, status: string }}
   */
  toRow() {
    return {
      title: this.#title,
      excerpt: this.#excerpt || null,
      body: this.body,
      slug: this.slug,
      status: this.#status,
    };
  }

  /**
   * Construit un article à partir du formulaire de l'éditeur.
   * @param {FormData} formData - Champs title, excerpt, body, status et topics.
   * @returns {Post} Article dont chaque champ est valide.
   */
  static fromForm(formData) {
    return new Post()
      .setTitle(formData.get('title'))
      .setExcerpt(formData.get('excerpt'))
      .setBody(formData.get('body'))
      .setTopics(formData.getAll('topics'))
      .setStatus(formData.get('status') ?? 'draft');
  }
}
