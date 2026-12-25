import { randomUUID } from 'node:crypto';
import { as, createDatabase } from '../tests/database.js';

/**
 * Doublure locale de Supabase, pour essayer l'application sans réseau ni compte réel.
 * Les données passent par une vraie base PostgreSQL (PGlite) avec NOS migrations : GRANT, RLS et
 * triggers sont donc réels. Seule l'API HTTP est imitée, et uniquement ce que l'application utilise.
 * Jamais déployée : elle vit hors de src/ et de netlify/.
 */

/** Vues et fonctions dont les lignes ont la forme d'un article. */
const POST_SHAPED = ['followed_posts', 'favorite_topic_posts', 'search_posts', 'random_post'];
const RESERVED = ['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'];
const HTTP_STATUS = { 42501: 403, 23505: 409, 23503: 409 };
const OPERATORS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };

/** Refuse tout identifiant inattendu : ici, les noms entrent dans le SQL. */
const ident = (name) => {
  if (!/^[a-z_]+$/.test(name)) throw Object.assign(new Error(`Identifiant refusé : ${name}`), { code: 'PGRST100' });
  return name;
};

/** Découpe « a, b(c, d), e » aux virgules de premier niveau. */
const splitTop = (text) => {
  let depth = 0;
  return [...text.replace(/\s/g, '')].reduce((parts, char) => {
    depth += { '(': 1, ')': -1 }[char] ?? 0;
    if (char === ',' && !depth) parts.push('');
    else parts[parts.length - 1] += char;
    return parts;
  }, ['']).filter(Boolean);
};

/** « alias:table!fk!inner(colonnes) » ou « colonne ». */
const parseItem = (item) => {
  const match = item.match(/^(?:(\w+):)?(\w+)((?:!\w+)*)\((.*)\)$/s);
  if (!match) return { column: item };
  const hints = match[3].split('!').filter(Boolean);
  return {
    table: match[2], alias: match[1] ?? match[2], inner: hints.includes('inner'),
    fk: hints.find((hint) => !['inner', 'left'].includes(hint)), select: match[4],
  };
};

/** Traduit « eq.valeur » en condition SQL paramétrée. */
const condition = (column, expression, params) => {
  const [, operator, value] = expression.match(/^(\w+)\.(.*)$/s);
  if (operator === 'in') {
    params.push(value.slice(1, -1).split(',').map((part) => part.replace(/^"|"$/g, '')));
    return `${column}::text = any($${params.length})`;
  }
  params.push(value);
  return `${column}::text ${OPERATORS[operator]} $${params.length}`;
};

/** Construit la requête d'une table, puis récursivement celle de ses tables liées. */
const buildSelect = (context, { table, source, select, filters, on, tail = '' }) => {
  const { fks, params } = context;
  context.depth = (context.depth ?? 0) + 1;
  const name = `t${context.depth}`;
  const base = POST_SHAPED.includes(table) ? 'posts' : table;
  const wheres = on ? [on(name)] : [];
  const columns = splitTop(select).map(parseItem).map((item) => {
    if (item.column === '*') return `${name}.*`;
    if (item.column) return `${name}.${ident(item.column)}`;
    const relations = fks.filter((fk) => (!item.fk || fk.name === item.fk)
      && ((fk.child === base && fk.parent === item.table) || (fk.parent === base && fk.child === item.table)));
    if (relations.length !== 1) {
      throw Object.assign(new Error(`Relation ${base} / ${item.table} : ${relations.length} possibilités`), { code: 'PGRST200' });
    }
    const [fk] = relations;
    const toParent = fk.child === base;
    const nested = filters.filter(([key]) => key.startsWith(`${item.alias}.`))
      .map(([key, value]) => [key.slice(item.alias.length + 1), value]);
    const sql = buildSelect(context, {
      table: item.table, source: `public.${ident(item.table)}`, select: item.select, filters: nested,
      on: (child) => (toParent
        ? `${child}.${fk.parent_column} = ${name}.${fk.child_column}`
        : `${child}.${fk.child_column} = ${name}.${fk.parent_column}`),
    });
    if (item.inner) wheres.push(`exists (${sql})`);
    return toParent
      ? `(select row_to_json(x) from (${sql}) x limit 1) as "${item.alias}"`
      : `(select coalesce(json_agg(x), '[]') from (${sql}) x) as "${item.alias}"`;
  });
  filters.filter(([key]) => !key.includes('.'))
    .map(([key, value]) => wheres.push(condition(`${name}.${ident(key)}`, value, params)));
  const where = wheres.length ? ` where ${wheres.join(' and ')}` : '';
  return `select ${columns.join(', ')} from ${source} ${name}${where}${tail.replaceAll('$T', name)}`;
};

/** Colonnes qu'une écriture doit renvoyer : celles demandées et les clés des tables liées. */
const columnsNeeded = (select, table, fks) => splitTop(select).map(parseItem).flatMap((item) => (item.column
  ? [item.column]
  : fks.filter((fk) => fk.child === table && fk.parent === item.table && (!item.fk || fk.name === item.fk))
    .map((fk) => fk.child_column)));

// Sans l'en-tête de version, supabase-js ignore le champ « code » des erreurs d'authentification
const JSON_HEADERS = { 'Content-Type': 'application/json', 'X-Supabase-Api-Version': '2024-01-01' };
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
const noContent = (status = 204) => new Response(null, { status });

/**
 * Démarre la doublure.
 * @param {string} secretKey - Clé d'administration acceptée.
 * @returns {Promise<{ handle: (request: Request) => Promise<Response|null>, db: object, addUser: Function }>}
 */
export const createFakeSupabase = async (secretKey) => {
  const db = await createDatabase();
  const fks = (await db.query(`select c.conname as name, c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
      a.attname as child_column, f.attname as parent_column
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_attribute f on f.attrelid = c.confrelid and f.attnum = c.confkey[1]
    where c.contype = 'f'`)).rows;
  const accounts = new Map();
  const tokens = new Map();
  const files = new Map();

  const addUser = async ({ email, password, metadata }) => {
    const id = randomUUID();
    await db.query('insert into auth.users (id, raw_user_meta_data) values ($1, $2)', [id, JSON.stringify(metadata)]);
    const user = { id, email, aud: 'authenticated', role: 'authenticated', created_at: new Date().toISOString(), user_metadata: metadata, app_metadata: {} };
    accounts.set(id, { password, user });
    return id;
  };
  const openSession = (id) => {
    const token = `local-${randomUUID()}`;
    tokens.set(token, id);
    return {
      access_token: token, refresh_token: token, token_type: 'bearer', expires_in: 86400,
      expires_at: Math.floor(Date.now() / 1000) + 86400, user: accounts.get(id).user,
    };
  };
  const readUser = (request) => {
    const id = tokens.get(request.headers.get('Authorization')?.slice(7));
    return accounts.has(id) ? id : null;
  };

  const auth = async (request, path, body) => {
    const id = readUser(request);
    if (path === 'token' && body.refresh_token) {
      const owner = tokens.get(body.refresh_token);
      return accounts.has(owner) ? reply(200, openSession(owner)) : reply(400, { code: 'refresh_token_not_found', message: 'Invalid' });
    }
    if (path === 'token') {
      const owner = [...accounts.keys()].find((key) =>
        accounts.get(key).user.email === body.email && accounts.get(key).password === body.password);
      return owner ? reply(200, openSession(owner)) : reply(400, { code: 'invalid_credentials', message: 'Invalid login credentials' });
    }
    if (path === 'signup') return reply(200, openSession(await addUser({ ...body, metadata: body.data })));
    if (path === 'recover') return reply(200, {});
    if (path === 'logout') return noContent();
    if (path === 'user') {
      if (!id) return reply(401, { code: 'bad_jwt', message: 'invalid JWT' });
      if (request.method === 'PUT') accounts.get(id).password = body.password;
      return reply(200, accounts.get(id).user);
    }
    if (path.startsWith('admin/users/')) {
      if (request.headers.get('apikey') !== secretKey) return reply(403, { code: 'not_admin', message: 'forbidden' });
      const [, , target] = path.split('/');
      if (!accounts.has(target)) return reply(404, { code: 'user_not_found', message: 'User not found' });
      if (request.method === 'GET') return reply(200, accounts.get(target).user);
      await db.query('delete from auth.users where id = $1', [target]);
      accounts.delete(target);
      return reply(200, {});
    }
    return reply(404, { message: path });
  };

  const rest = async (request, url, path, body) => {
    const params = [];
    const context = { fks, params };
    const filters = [...url.searchParams].filter(([key]) => !RESERVED.includes(key));
    const select = url.searchParams.get('select') ?? '*';
    const run = (sql) => as(db, readUser(request), sql, params);
    const order = url.searchParams.get('order')?.split(',').map((part) => {
      const [column, direction] = part.split('.');
      return `$T.${ident(column)} ${direction === 'desc' ? 'desc' : 'asc'}`;
    }).join(', ');
    const tail = `${order ? ` order by ${order}` : ''} limit ${Number(url.searchParams.get('limit') ?? 1000)} offset ${Number(url.searchParams.get('offset') ?? 0)}`;
    const finish = (rows) => {
      if (!request.headers.get('Accept')?.includes('pgrst.object')) return reply(200, rows);
      return rows.length === 1 ? reply(200, rows[0])
        : reply(406, { code: 'PGRST116', details: `The result contains ${rows.length} rows`, message: 'Cannot coerce' });
    };

    if (path.startsWith('rpc/')) {
      const name = ident(path.slice(4));
      const args = Object.entries(body ?? {}).map(([key, value]) => {
        params.push(value);
        return `${ident(key)} => $${params.length}`;
      });
      const call = `public.${name}(${args.join(', ')})`;
      const { rows: [{ is_set: isSet }] } = await db.query(
        `select proretset as is_set from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [name]);
      if (isSet) return finish(await run(buildSelect(context, { table: name, source: call, select, filters, tail })));
      await run(`select ${call}`);
      return noContent();
    }

    const table = ident(path);
    const source = `public.${table}`;
    if (request.method === 'HEAD') {
      const [{ count }] = await run(`select count(*)::int as count from (${buildSelect(context, { table, source, select, filters })}) c`);
      return new Response(null, { headers: { 'Content-Range': `*/${count}` } });
    }
    if (request.method === 'GET') return finish(await run(buildSelect(context, { table, source, select, filters, tail })));

    const keys = Object.keys(body ?? {}).map(ident);
    const values = keys.map((key) => {
      params.push(body[key]);
      return `$${params.length}`;
    });
    const where = filters.map(([key, value]) => condition(`${table}.${ident(key)}`, value, params)).join(' and ');
    const statement = {
      POST: `insert into ${source} (${keys.join(', ')}) values (${values.join(', ')})`,
      PATCH: `update ${source} set ${keys.map((key, index) => `${key} = ${values[index]}`).join(', ')} where ${where}`,
      DELETE: `delete from ${source} where ${where}`,
    }[request.method];
    if (!request.headers.get('Prefer')?.includes('return=representation')) {
      await run(statement);
      return noContent(request.method === 'POST' ? 201 : 204);
    }
    // Comme PostgREST : l'écriture dans une CTE, puis la lecture de ses lignes et de leurs liens.
    // Colonnes nommées, car un RETURNING * exigerait le droit de lire toute la table.
    const returning = [...new Set(columnsNeeded(select, table, fks))].map((name) => `${table}.${name}`).join(', ');
    return finish(await run(`with written as (${statement} returning ${returning}) ${buildSelect(context, { table, source: 'written', select, filters: [] })}`));
  };

  const storage = async (request, path, bytes) => {
    if (request.method === 'GET') {
      const file = files.get(path.replace('object/public/avatars/', ''));
      return file ? new Response(file, { headers: { 'Content-Type': 'image/webp' } }) : reply(404, { message: 'Object not found' });
    }
    const userId = readUser(request);
    if (path === 'object/list/avatars') {
      const { prefix } = JSON.parse(bytes.toString());
      return reply(200, [...files.keys()].filter((name) => name.startsWith(`${prefix}/`)).map((name) => ({ name: name.split('/')[1] })));
    }
    if (request.method === 'DELETE') {
      const isAdmin = request.headers.get('apikey') === secretKey;
      JSON.parse(bytes.toString()).prefixes.filter((name) => isAdmin || name.startsWith(`${userId}/`)).map((name) => files.delete(name));
      return reply(200, []);
    }
    const name = path.replace('object/avatars/', '');
    // La vraie policy s'exécute : un autre dossier que le sien est refusé (42501)
    await as(db, userId, `insert into storage.objects (bucket_id, name) values ('avatars', $1)`, [name]);
    const form = await new Response(bytes, { headers: { 'Content-Type': request.headers.get('Content-Type') } }).formData();
    files.set(name, Buffer.from(await form.get('').arrayBuffer()));
    return reply(200, { Id: name, Key: `avatars/${name}` });
  };

  const handle = async (request) => {
    const url = new URL(request.url);
    const [, service, , ...parts] = url.pathname.split('/');
    if (!['auth', 'rest', 'storage'].includes(service)) return null;
    const path = parts.map(decodeURIComponent).join('/');
    const bytes = Buffer.from(await request.arrayBuffer());
    try {
      if (service === 'storage') return await storage(request, path, bytes);
      const body = bytes.length ? JSON.parse(bytes.toString()) : null;
      return service === 'auth' ? await auth(request, path, body) : await rest(request, url, path, body);
    } catch (error) {
      if (!error.code) console.error(error);
      return reply(HTTP_STATUS[error.code] ?? 400, { code: error.code ?? 'XX000', message: error.message, details: error.detail ?? null });
    }
  };

  return { handle, db, addUser };
};
