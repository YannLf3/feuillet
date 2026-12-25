import { betterAuth } from 'better-auth';
import { createAuthEndpoint } from 'better-auth/api';
import { emailOTP, jwt } from 'better-auth/plugins';
import { Kysely, PGliteDialect } from 'kysely';
import { as, createDatabase } from '../tests/database.js';

/**
 * Doublure locale de Neon, pour essayer l'application sans réseau ni compte réel.
 * Les données passent par une vraie base PostgreSQL (PGlite) avec NOS migrations : GRANT, RLS et
 * triggers sont donc réels. La connexion passe par Better Auth, la bibliothèque qu'utilise Neon Auth.
 * Seuls la Data API et le stockage sont imités, et uniquement ce que l'application utilise.
 * Jamais déployée : elle vit hors de src/ et de api/.
 */

/** Vues et fonctions dont les lignes ont la forme d'un article. */
const POST_SHAPED = ['followed_posts', 'favorite_topic_posts', 'search_posts', 'random_post'];
const RESERVED = ['select', 'order', 'limit', 'offset', 'columns', 'on_conflict'];
const HTTP_STATUS = { PGRST301: 401, 42501: 403, 23505: 409, 23503: 409 };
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

const reply = (status, body) => Response.json(body, { status });
const noContent = (status = 204) => new Response(null, { status });

/**
 * Better Auth, réglé comme le projet Neon : adresse confirmée par un code, jeton de quinze minutes.
 * @param {object} database - Base PGlite.
 * @param {string} origin - Origine du site local.
 * @param {(mail: { to: string, subject: string, text: string }) => void} sendMail - Envoi d'un e-mail.
 * @returns {object} Instance de Better Auth.
 */
const createAuth = (database, origin, sendMail) => {
  const auth = betterAuth({
    baseURL: origin,
    basePath: '/neondb/auth',
    secret: crypto.randomUUID() + crypto.randomUUID(),
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    logger: { disabled: true },
    database: { db: new Kysely({ dialect: new PGliteDialect({ pglite: database }) }).withSchema('neon_auth'), type: 'postgres' },
    advanced: {
      cookiePrefix: 'neon-auth', useSecureCookies: true, database: { generateId: 'uuid' },
      defaultCookieAttributes: { sameSite: 'none', secure: true, httpOnly: true },
    },
    emailAndPassword: {
      enabled: true, requireEmailVerification: true, revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => sendMail({ to: user.email, subject: 'Mot de passe', text: url }),
    },
    plugins: [
      emailOTP({
        overrideDefaultEmailVerification: true, sendVerificationOnSignUp: true,
        sendVerificationOTP: async ({ email, otp }) => sendMail({ to: email, subject: 'Code', text: otp }),
      }),
      jwt({ jwt: { expirationTime: '15m', definePayload: ({ user }) => ({ sub: user.id, email: user.email, role: 'authenticated' }) } }),
      {
        // Propre à Neon Auth : un jeton de visiteur, sans compte
        id: 'anonymous-token',
        endpoints: {
          getAnonymousToken: createAuthEndpoint('/token/anonymous', { method: 'GET' }, async (context) => {
            const { token } = await auth.api.signJWT({ body: { payload: { sub: 'anonymous', role: 'anonymous' } } });
            return context.json({ token });
          }),
        },
      },
    ],
  });
  return auth;
};

/**
 * Démarre la doublure.
 * @param {string} origin - Origine du site local, seule autorisée à se connecter.
 * @returns {Promise<{ handle: (request: Request) => Promise<Response|null>, db: object, addUser: Function }>}
 */
export const createFakeNeon = async (origin) => {
  const db = await createDatabase();
  const fks = (await db.query(`select c.conname as name, c.conrelid::regclass::text as child, c.confrelid::regclass::text as parent,
      a.attname as child_column, f.attname as parent_column
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      join pg_attribute f on f.attrelid = c.confrelid and f.attnum = c.confkey[1]
    where c.contype = 'f'`)).rows;
  const files = new Map();
  const mails = [];
  const auth = createAuth(db, origin, (mail) => {
    mails.push(mail);
    console.log(`E-mail pour ${mail.to} — ${mail.subject} : ${mail.text}`);
  });

  /** Crée un compte confirmé et son profil, sans passer par la validation d'un admin. */
  const addUser = async ({ email, password, username, display_name: name }) => {
    await auth.api.signUpEmail({ body: { email, password, name } });
    const { rows: [{ id }] } = await db.query('update neon_auth."user" set "emailVerified" = true where email = $1 returning id', [email]);
    await db.query('insert into public.profiles (id, username, display_name) values ($1, $2, $3)', [id, username, name]);
    return id;
  };

  /** Lit le jeton d'une requête à la Data API. Comme Neon : aucun jeton valide, aucune réponse. */
  const readClaims = async (request) => {
    const token = request.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
    const { payload } = token ? await auth.api.verifyJWT({ body: { token } }) : { payload: null };
    if (!payload) throw Object.assign(new Error('JWT invalid'), { code: 'PGRST301' });
    return payload;
  };

  const rest = async (request, url, path, body) => {
    const { role, sub } = await readClaims(request);
    const userId = role === 'authenticated' ? sub : null;
    const params = [];
    const context = { fks, params };
    const filters = [...url.searchParams].filter(([key]) => !RESERVED.includes(key));
    const select = url.searchParams.get('select') ?? '*';
    const run = (sql) => as(db, userId, sql, params);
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

  /** Stockage : lecture publique, le reste exige une requête signée. */
  const storage = async (request, url, bytes) => {
    const name = decodeURIComponent(url.pathname.replace(/^\/avatars\/?/, ''));
    const isSigned = request.headers.get('Authorization')?.startsWith('AWS4-HMAC-SHA256');
    if (request.method === 'GET' && name) {
      const file = files.get(name);
      return file ? new Response(file.bytes, { headers: file.headers }) : new Response('<Error><Code>NoSuchKey</Code></Error>', { status: 404 });
    }
    if (!isSigned) return new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 });
    if (request.method === 'GET') {
      const keys = [...files.keys()].filter((key) => key.startsWith(url.searchParams.get('prefix')));
      return new Response(`<ListBucketResult>${keys.map((key) => `<Contents><Key>${key}</Key></Contents>`).join('')}</ListBucketResult>`);
    }
    if (request.method === 'DELETE') {
      files.delete(name);
      return noContent();
    }
    files.set(name, { bytes, headers: { 'Content-Type': request.headers.get('Content-Type'), 'Cache-Control': request.headers.get('Cache-Control') } });
    return new Response(null);
  };

  /** Requête du pilote @neondatabase/serverless, avec les droits du propriétaire de la base. */
  const runSql = async ({ query, params }) => {
    const { rows, fields } = await db.query(query, params, { rowMode: 'array' });
    const text = rows.map((row) => row.map((value) => (value === null ? null : String(value))));
    return reply(200, { fields, rows: text, rowCount: rows.length, command: query.trim().split(/\s/)[0].toUpperCase(), rowAsArray: true });
  };

  const handle = async (request) => {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname.startsWith('/neondb/auth/')) {
      // Comme Neon : une requête relayée par une réécriture de Vercel est refusée
      if (request.headers.has('X-Forwarded-Host')) return reply(400, { error: 'Invalid hostname header', code: 'INVALID_HOSTNAME' });
      return auth.handler(request);
    }
    // Boîte de réception locale : /mails?to=adresse
    if (pathname === '/mails') return reply(200, mails.filter(({ to }) => to === url.searchParams.get('to')));
    if (!['/neondb/rest/v1/', '/avatars', '/sql'].some((prefix) => pathname.startsWith(prefix))) return null;
    const bytes = Buffer.from(await request.arrayBuffer());
    try {
      if (pathname.startsWith('/avatars')) return await storage(request, url, bytes);
      const body = bytes.length ? JSON.parse(bytes.toString()) : null;
      if (pathname === '/sql') return await runSql(body);
      return await rest(request, url, pathname.replace('/neondb/rest/v1/', ''), body);
    } catch (error) {
      if (!error.code) console.error(error);
      return reply(HTTP_STATUS[error.code] ?? 400, { code: error.code ?? 'XX000', message: error.message, details: error.detail ?? null });
    }
  };

  return { handle, db, addUser };
};
