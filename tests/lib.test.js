// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Comment } from '../src/domain/Comment.js';
import { Content } from '../src/domain/Content.js';
import { Post } from '../src/domain/Post.js';
import { escapeHTML, fill } from '../src/lib/dom.js';
import { AppError, translateError, unwrap, ValidationError } from '../src/lib/errors.js';
import { countWords, initials, ofName, plural, readingTime, slugify, timeAgo } from '../src/lib/format.js';
import { renderMarkdown } from '../src/lib/markdown.js';
import { parsePostPath, parseProfilePath, safeNext } from '../src/lib/url.js';

/** Capture l'erreur levée par une fonction. */
const caught = (fn) => {
  try { fn(); } catch (error) { return error; }
  return null;
};

describe('format', () => {
  it('slugify retire accents, ligatures et tirets de bord', () => {
    expect(slugify('Éloge de la lenteur !')).toBe('eloge-de-la-lenteur');
    expect(slugify('Cœur & æther')).toBe('coeur-aether');
    expect(slugify('🌿🌿')).toBe('');
    expect(slugify(`${'a'.repeat(79)} b`)).toBe('a'.repeat(79));
  });
  it('readingTime arrondit au-dessus, une minute minimum', () => {
    expect(readingTime('')).toBe(1);
    expect(readingTime('mot '.repeat(230))).toBe(1);
    expect(readingTime('mot '.repeat(231))).toBe(2);
    expect(countWords('  un  deux\ntrois ')).toBe(3);
  });
  it('timeAgo, pluriels, initiales et élision', () => {
    const now = new Date('2026-10-10T12:00:00Z');
    expect(timeAgo('2026-10-10T09:00:00Z', now)).toBe('il y a 3 heures');
    expect(timeAgo('2026-10-09T12:00:00Z', now)).toBe('hier');
    expect([0, 1, 3].map((n) => plural(n, 'commentaire'))).toEqual(['0 commentaire', '1 commentaire', '3 commentaires']);
    expect([initials('Camille Martin'), initials('inès')]).toEqual(['CM', 'I']);
    expect([ofName('Camille'), ofName('Élise')]).toEqual(['de Camille', 'd’Élise']);
  });
});

describe('gabarits', () => {
  it('échappe {{x}}, insère {{{x}}} tel quel, ignore les motifs $&', () => {
    expect(fill('<b title="{{t}}">{{t}}</b>{{{raw}}}', { t: '"<i>$&', raw: '<hr>' }))
      .toBe('<b title="&quot;&lt;i&gt;$&amp;">&quot;&lt;i&gt;$&amp;</b><hr>');
    expect(escapeHTML(null)).toBe('');
  });
});

describe('URL', () => {
  it('refuse toute destination externe après connexion', () => {
    const origin = 'https://feuillet.example';
    expect(safeNext('/write.html?id=3#x', origin)).toBe('/write.html?id=3#x');
    const hostile = ['https://pirate.example', '//pirate.example', '/\\pirate.example', 'javascript:alert(1)', 'http://', null, '/auth.html?next=/'];
    expect(hostile.map((next) => safeNext(next, origin))).toEqual(hostile.map(() => '/'));
  });
  it('valide chaque morceau de /p/ et /u/', () => {
    expect(parsePostPath('/p/ines/mon-article')).toEqual({ username: 'ines', slug: 'mon-article' });
    expect(['/p/ines', '/p/In/a', '/p/ines/A b', '/p/ines/a/b'].map(parsePostPath)).toEqual([null, null, null, null]);
    expect(parseProfilePath('/u/ines/')).toBe('ines');
    expect(parseProfilePath('/u/<script>')).toBeNull();
  });
});

describe('erreurs', () => {
  it('traduit les codes connus et garde un message par défaut', () => {
    expect(translateError({ code: 'INVALID_EMAIL_OR_PASSWORD' }).message).toBe('E-mail ou mot de passe incorrect.');
    expect(translateError(new TypeError('Failed to fetch')).code).toBe('network');
    expect(translateError({ code: 'P0001', message: 'comment_rate_limit' }).field).toBe('body');
    expect(translateError({ code: 'XX000', message: 'détail interne' }).message).not.toContain('détail');
    // Le client PostgREST range le code d'une AppError levée pendant l'envoi : le message doit survivre
    expect(translateError({ code: 'network', message: 'AppError: Connexion impossible' }).message).toMatch(/réseau/);
    expect(unwrap({ data: 1, error: null })).toBe(1);
    expect(caught(() => unwrap({ data: null, error: { code: '42501' } }))).toBeInstanceOf(AppError);
  });
});

describe('domaine', () => {
  it('Content est abstraite', () => {
    expect(() => new Content()).toThrow(/abstraite/);
  });
  it('les setters valident, nomment le champ et s’enchaînent', () => {
    const error = caught(() => new Post().setTitle('ok'));
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.field).toBe('title');
    expect(caught(() => new Post().setExcerpt('a'.repeat(281))).field).toBe('excerpt');
    expect(caught(() => new Post().setBody('a'.repeat(50_001))).field).toBe('body');
    expect(caught(() => new Post().setStatus('admin')).field).toBe('status');
    expect(caught(() => new Post().setTopics(['a', 'b', 'c'])).field).toBe('topics');
    expect(new Post().setTitle('  Un   titre ').setTopics(['a', '', 'a']).title).toBe('Un titre');
  });
  it('toRow ne contient que les colonnes autorisées', () => {
    const form = new FormData();
    form.set('title', '🌿🌿🌿');
    form.set('body', 'Bonjour');
    form.set('likes_count', '999');
    form.set('author_id', 'autre');
    const row = Post.fromForm(form).validate().toRow();
    expect(Object.keys(row).sort()).toEqual(['body', 'excerpt', 'slug', 'status', 'title']);
    expect(row.slug).toBe('article');
  });
  it('un article publié ou un commentaire exige un corps', () => {
    expect(caught(() => new Post().setTitle('Titre').setStatus('published').validate()).field).toBe('body');
    expect(new Post().setTitle('Titre').validate().status).toBe('draft');
    expect(caught(() => new Comment().setPostId(1).setBody('   ').validate()).field).toBe('body');
    expect(caught(() => new Comment().setBody('a'.repeat(2_001))).field).toBe('body');
    expect(new Comment().setPostId(4).setBody(' Merci ').validate().toRow()).toEqual({ post_id: 4, body: 'Merci' });
  });
});

describe('renderMarkdown', () => {
  /** Rend dans un vrai DOM pour inspecter le résultat. */
  const render = (md) => {
    const root = document.createElement('div');
    root.innerHTML = renderMarkdown(md);
    return root;
  };
  it('neutralise les quatre charges XSS du guide', () => {
    const root = render(`<img src=x onerror="alert('XSS 1')">

[Clique-moi](javascript:alert('XSS 2'))

<script>alert('XSS 3')</script>

<a href="https://example.org" onclick="alert('XSS 4')">un lien</a>`);
    expect(root.querySelector('script, img, [onclick], [onerror]')).toBeNull();
    const sneaky = render('[a](javascript:alert(1)) [b](JaVaScRiPt:alert(1)) [c](data:text/html,x) <a href="java&#115;cript:alert(1)">d</a>');
    expect([...root.querySelectorAll('a'), ...sneaky.querySelectorAll('a')].map((a) => a.getAttribute('href')).filter(Boolean))
      .toEqual(['https://example.org']);
  });
  it('retire styles, formulaires et identifiants fournis par l’auteur', () => {
    const root = render('<div id="site-header" style="position:fixed"><form action="/x"><input name="p"></form>ok</div><iframe src="https://a.b"></iframe>');
    expect(root.querySelector('[id], [style], form, input, iframe')).toBeNull();
    expect(root.textContent).toContain('ok');
  });
  it('commence à h2, ne saute aucun niveau et pose des ancres uniques', () => {
    const root = render('# Un\n\n#### Deux\n\n## Un');
    expect([...root.children].map((h) => `${h.tagName}#${h.id}`)).toEqual(['H2#section-un', 'H3#section-deux', 'H2#section-un-2']);
  });
  it('transforme une image distante en lien', () => {
    const root = render('![Un chat](https://example.org/chat.png)');
    expect(root.querySelector('a').textContent).toBe('Image : Un chat');
    expect(root.querySelector('a').rel).toContain('noreferrer');
  });
});
