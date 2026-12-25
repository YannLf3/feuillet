import { as } from '../tests/database.js';

/** Comptes de démonstration de la base en mémoire. Ils n'existent nulle part ailleurs. */
const PASSWORD = 'motdepasse-local-12';
const PEOPLE = [
  ['camille', 'Camille Moreau', 'J’écris sur les jardins, la patience et les petites choses du quotidien.'],
  ['nora', 'Nora Benali', 'Traductrice. Je note ce que les langues font aux idées.'],
  ['lucas', 'Lucas Petit', 'Marcheur du dimanche.'],
  ['admin', 'Modération', null],
];
const BODY = `Il y a des matins où rien ne presse. On ouvre la fenêtre, on écoute, et la journée commence sans avoir été appelée.

## Regarder d'abord

Un jardin ne se comprend pas vite. Il demande de **revenir** au même endroit, à des heures différentes, et de *ne rien faire* pendant un moment.

> Ce qui pousse n'a pas besoin qu'on le regarde. C'est nous qui en avons besoin.

## Trois gestes simples

- Arroser le soir, quand la terre a encore chaud.
- Couper ce qui est fané, sans attendre.
- Noter la date de la première fleur.

Le reste vient [tout seul](https://example.com), ou ne vient pas.

## Ce que j'en garde

La lenteur n'est pas un retard. C'est une façon de laisser aux choses le temps d'arriver.`;
const TITLES = [
  'Apprendre à regarder un jardin', 'Traduire le silence', 'Vingt kilomètres sans téléphone',
  'Le carnet de cuisine de ma grand-mère', 'Pourquoi je relis toujours les mêmes livres',
];

/** Exécute des tâches l'une après l'autre. */
const inOrder = (items, task) => items.reduce((previous, item, index) => previous.then(() => task(item, index)), Promise.resolve());

/**
 * Remplit la base en mémoire, avec les droits de chaque auteur.
 * @param {{ db: object, addUser: Function }} supabase - Doublure locale.
 * @returns {Promise<void>}
 */
export const seed = async ({ db, addUser }) => {
  const topics = (await db.query('select slug from public.topics order by position')).rows.map((row) => row.slug);
  const ids = [];
  await inOrder(PEOPLE, async ([username, name, bio]) => {
    const id = await addUser({ email: `${username}@example.com`, password: PASSWORD, metadata: { username, display_name: name } });
    await db.query('update public.profiles set bio = $2 where id = $1', [id, bio]);
    ids.push(id);
  });
  const [camille, nora, lucas, admin] = ids;
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [admin]);
  await inOrder(Array.from({ length: 13 }), async (_, index) => {
    const title = TITLES[index % TITLES.length];
    const isDraft = index === 12;
    const author = isDraft ? camille : [nora, lucas, camille][index % 3];
    const [{ id }] = await as(db, author,
      `insert into public.posts (title, excerpt, body, slug, status) values ($1, $2, $3, $4, $5) returning id`,
      [index < 5 ? title : `${title}, suite ${index}`, 'Quelques notes prises sur le vif, sans chercher à conclure.', BODY,
        `article-${index}`, isDraft ? 'draft' : 'published']);
    await as(db, author, 'select public.set_post_topics($1, $2)', [id, [topics[index % topics.length]]]);
    if (!isDraft && index % 2 === 0) await as(db, lucas, 'insert into public.likes (post_id) values ($1)', [id]);
  });
  const { rows: [{ id: first }] } = await db.query(`select id from public.posts where slug = 'article-2'`);
  await as(db, nora, 'insert into public.comments (post_id, body) values ($1, $2)',
    [first, 'Merci pour ce texte.\nJe vais regarder le mien autrement.']);
  await as(db, lucas, 'insert into public.follows (following_id) values ($1)', [camille]);
};
