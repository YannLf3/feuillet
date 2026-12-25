import { ValidationError } from '../lib/errors.js';
import { Content } from './Content.js';

/** Commentaire en texte brut sous un article (RG10). */
export class Comment extends Content {
  static MAX_BODY = 2_000;

  #postId = 0;

  /**
   * @param {number} value - Identifiant de l'article commenté.
   * @returns {this}
   * @throws {ValidationError} Si l'identifiant est invalide.
   */
  setPostId(value) {
    if (!Number.isSafeInteger(value) || value < 1) throw new ValidationError('Article inconnu.', 'post');
    this.#postId = value;
    return this;
  }

  /**
   * @returns {this}
   * @throws {ValidationError} Si le commentaire est vide.
   */
  validate() {
    if (!this.body) throw new ValidationError('Écrivez votre commentaire avant de le publier.', 'body');
    return this;
  }

  /** @returns {{ post_id: number, body: string }} L'auteur est rempli par la base. */
  toRow() { return { post_id: this.#postId, body: this.body }; }

  /**
   * @param {FormData} formData - Champ body.
   * @param {number} postId - Article commenté.
   * @returns {Comment}
   */
  static fromForm(formData, postId) {
    return new Comment().setPostId(postId).setBody(formData.get('body'));
  }
}
