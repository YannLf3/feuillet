import { Editor } from '@tiptap/core';
import { Placeholder } from '@tiptap/extensions/placeholder';
import { Markdown } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import { qs, qsa } from '../lib/dom.js';

/** Modèle : le document. Le Markdown reste le seul format enregistré. */
const M = {
  /** @type {Editor|null} */
  editor: null,

  /**
   * @param {{ element: HTMLElement, onChange: (markdown: string) => void, onSelection: () => void }} options - Point de montage et fonctions prévenues.
   * @returns {void}
   */
  create({ element, onChange, onSelection }) {
    M.editor = new Editor({
      element,
      // La CSP interdit les styles en ligne : ceux de ProseMirror sont dans app.css
      injectCSS: false,
      extensions: [
        // Souligné retiré : il n'existe pas en Markdown et serait perdu à l'enregistrement
        StarterKit.configure({
          heading: { levels: [2, 3] },
          underline: false,
          link: { openOnClick: false, defaultProtocol: 'https' },
        }),
        Placeholder.configure({ placeholder: 'Quelques lignes suffisent pour commencer…' }),
        Markdown,
      ],
      editorProps: {
        attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-labelledby': 'visual-label' },
      },
      onUpdate: ({ editor }) => onChange(editor.getMarkdown()),
      onTransaction: onSelection,
    });
  },

  /**
   * Commandes de la barre d'outils (liste blanche).
   */
  COMMANDS: {
    bold: (chain) => chain.toggleBold(),
    italic: (chain) => chain.toggleItalic(),
    bulletList: (chain) => chain.toggleBulletList(),
  },

  /** Styles de bloc du menu. clearNodes() évite d'imbriquer une citation dans un titre. */
  BLOCKS: {
    paragraph: (chain) => chain.clearNodes(),
    heading2: (chain) => chain.clearNodes().setHeading({ level: 2 }),
    heading3: (chain) => chain.clearNodes().setHeading({ level: 3 }),
    blockquote: (chain) => chain.clearNodes().setBlockquote(),
    codeBlock: (chain) => chain.clearNodes().setCodeBlock(),
  },

  /** @returns {string} Style du bloc où se trouve le curseur. */
  get block() {
    if (M.editor.isActive('heading', { level: 2 })) return 'heading2';
    if (M.editor.isActive('heading', { level: 3 })) return 'heading3';
    return ['blockquote', 'codeBlock'].find((name) => M.editor.isActive(name)) ?? 'paragraph';
  },
};

/** Vue : la barre d'outils. */
const V = {
  toolbar: qs('#toolbar'),
  linkDialog: qs('#link-dialog'),

  /**
   * @param {string} block - Style du bloc courant.
   * @param {(name: string) => boolean} isActive - Marque active à la position du curseur.
   * @returns {void}
   */
  render(block, isActive) {
    qs('#block-style').value = block;
    qsa('[data-command]', V.toolbar).map((button) =>
      button.setAttribute('aria-pressed', String(isActive(button.dataset.command))));
  },

  /**
   * Demande une adresse dans une boîte native.
   * @param {string} current - Adresse actuelle.
   * @returns {Promise<string|null>} Adresse saisie, ou null si l'action est annulée.
   */
  askLink(current) {
    const input = qs('#link-url');
    input.value = current;
    V.linkDialog.returnValue = '';
    V.linkDialog.showModal();
    input.focus();
    return new Promise((resolve) => {
      V.linkDialog.addEventListener('close', () =>
        resolve(V.linkDialog.returnValue === 'confirm' ? input.value.trim() : null), { once: true });
    });
  },

  /**
   * @param {(command: string) => void} onCommand - Bouton de la barre.
   * @param {(block: string) => void} onBlock - Style de bloc choisi.
   * @returns {void}
   */
  bind(onCommand, onBlock) {
    V.toolbar.addEventListener('click', (event) => {
      const button = event.target.closest('[data-command]');
      if (button) onCommand(button.dataset.command);
    });
    qs('#block-style').addEventListener('change', (event) => onBlock(event.target.value));
  },
};

/** Contrôleur. */
const C = {
  /**
   * @param {{ element: HTMLElement, onChange: (markdown: string) => void }} options - Point de montage et fonction prévenue à chaque modification.
   * @returns {void}
   */
  init({ element, onChange }) {
    M.create({ element, onChange, onSelection: C.refresh });
    V.bind(C.handleCommand, C.handleBlock);
  },

  /** @returns {void} */
  refresh() { if (M.editor) V.render(M.block, (name) => M.editor.isActive(name)); },

  /**
   * @param {string} command - Clé de M.COMMANDS, ou « link ».
   * @returns {Promise<void>}
   */
  async handleCommand(command) {
    if (command !== 'link') {
      M.COMMANDS[command](M.editor.chain().focus()).run();
      return;
    }
    const url = await V.askLink(M.editor.getAttributes('link').href ?? '');
    if (url === null) return;
    const chain = M.editor.chain().focus().extendMarkRange('link');
    if (!url) chain.unsetLink().run();
    // Sans texte sélectionné, l'adresse elle-même devient le texte du lien
    else if (M.editor.state.selection.empty && !M.editor.isActive('link')) {
      chain.insertContent({ type: 'text', text: url, marks: [{ type: 'link', attrs: { href: url } }] }).run();
    } else chain.setLink({ href: url }).run();
  },

  /**
   * @param {string} block - Clé de M.BLOCKS.
   * @returns {void}
   */
  handleBlock(block) { M.BLOCKS[block](M.editor.chain().focus()).run(); },
};

/** Éditeur visuel : on écrit sans syntaxe, Feuillet enregistre du Markdown. */
export const richEditor = {
  init: C.init,
  /** @param {string} markdown - Contenu à charger, sans déclencher onChange. */
  setMarkdown: (markdown) => M.editor.commands.setContent(markdown, { contentType: 'markdown', emitUpdate: false }),
  /** @param {boolean} editable - Autorise la saisie. */
  setEditable: (editable) => M.editor.setEditable(editable, false),
  focus: () => M.editor.commands.focus(),
};

/**
 * L'éditeur visuel ne sait représenter ni les images, ni les tableaux, ni le HTML, ni les titres
 * de niveau 1 : ouvrir un tel texte en mode visuel en perdrait une partie à l'enregistrement.
 * @param {string} markdown - Texte à ouvrir.
 * @returns {boolean} true si aucune perte n'est à craindre.
 */
export const isVisualSafe = (markdown) =>
  !/!\[|^\s*\|?.*\|.*\n\s*\|?\s*:?-{3,}|<\/?[a-z][^>]*>|^#{1}\s|^#{4,6}\s|^=+\s*$|^\s*[-*]\s\[[ x]\]/im.test(markdown);
