import { ValidationError } from '../lib/errors.js';

/** Contenu écrit par un membre. Classe abstraite : Post et Comment en héritent. */
export class Content {
  /** Longueur maximale du corps ; chaque sous-classe déclare la sienne. */
  static MAX_BODY = 0;

  #body = '';

  constructor() {
    if (new.target === Content) throw new TypeError('Content est abstraite : instanciez Post ou Comment.');
  }

  /** @returns {string} Corps du contenu. */
  get body() { return this.#body; }

  /**
   * Nettoie et vérifie le corps.
   * @param {string} value - Texte saisi.
   * @returns {this} L'instance, pour enchaîner les appels.
   * @throws {ValidationError} Si le texte est trop long.
   */
  setBody(value) {
    const body = String(value ?? '').replace(/\r\n?/g, '\n').trim();
    // this.constructor = Post ou Comment : une seule méthode sert toutes les sous-classes
    const max = this.constructor.MAX_BODY;
    // Array.from compte les caractères comme char_length() de PostgreSQL, émojis compris
    if (Array.from(body).length > max) {
      throw new ValidationError(`Le texte dépasse ${max.toLocaleString('fr')} caractères.`, 'body');
    }
    this.#body = body;
    return this;
  }

  /**
   * Vérifie la cohérence de l'ensemble avant l'envoi.
   * @abstract
   * @returns {this} L'instance si elle est valide.
   */
  validate() { throw new Error(`${this.constructor.name} doit implémenter validate()`); }

  /**
   * Colonnes que le client a le droit d'écrire, et rien d'autre.
   * @abstract
   * @returns {Record<string, unknown>} Ligne prête pour l'insertion.
   */
  toRow() { throw new Error(`${this.constructor.name} doit implémenter toRow()`); }
}
