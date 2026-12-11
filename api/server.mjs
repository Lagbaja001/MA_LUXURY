// Vercel entry point. Runs the same worker as Cloudflare/local, with Turso (libSQL)
// standing in for D1 and an identity_objects table standing in for R2.
import {readFile} from 'node:fs/promises';
import {createClient} from '@libsql/client';
import worker from '../dist/server/index.js';
import {migrations} from '../migrations.mjs';

let client;
let ready;

const shape = result => ({
  success: true,
  results: result.rows.map(row => Object.fromEntries(result.columns.map((column, i) => [column, row[i]]))),
  meta: {changes: result.rowsAffected, last_row_id: result.lastInsertRowid == null ? null : Number(result.lastInsertRowid)},
});
const execute = async (sql, args = []) => shape(await client.execute({sql, args}));

const DB = {
  prepare: sql => ({bind: (...args) => ({
    sql, args,
    first: async () => (await execute(sql, args)).results[0] ?? null,
    all: () => execute(sql, args),
    run: () => execute(sql, args),
  })}),
  batch: async statements => (await client.batch(statements.map(({sql, args}) => ({sql, args})), 'write')).map(shape),
};

const IDENTITY_BUCKET = {
  put: (id, body) => execute('INSERT OR REPLACE INTO identity_objects (id, body) VALUES (?, ?)', [id, new Uint8Array(body)]),
  async get(id) {
    const row = (await execute('SELECT body FROM identity_objects WHERE id=?', [id])).results[0];
    if (!row) return null;
    const body = row.body instanceof ArrayBuffer ? row.body : new Uint8Array(row.body).buffer;
    return {arrayBuffer: async () => body};
  },
  delete: id => execute('DELETE FROM identity_objects WHERE id=?', [id]),
};

async function migrate() {
  // Nearly always everything is in place already. Asked in one trip, so the first visitor after a quiet spell doesn't wait for each check in turn.
  const checks = [...migrations.map(([,check]) => check), "SELECT name FROM sqlite_master WHERE name='identity_objects'"];
  const found = await client.batch(checks, 'read').catch(() => []);
  if (found.length === checks.length && found.every(result => result.rows.length > 0)) return;
  const applied = async check => (await client.execute(check)).rows.length > 0;
  for (const [file, check] of migrations) {
    if (await applied(check)) continue;
    try {
      const sql = await readFile(new URL('../drizzle/' + file, import.meta.url), 'utf8');
      await client.executeMultiple(['0020_marketplace_calendar.sql','0021_booking_sheet_sync.sql','0022_bachs_payout_split.sql'].includes(file) ? 'BEGIN IMMEDIATE;\n'+sql+'\nCOMMIT;' : sql);
    } catch (error) {
      // Another instance may have applied it at the same moment.
      if (!(await applied(check))) throw error;
    }
  }
  await client.execute('CREATE TABLE IF NOT EXISTS identity_objects (id TEXT PRIMARY KEY, body BLOB NOT NULL)');
}

async function handle(request) {
  if (!process.env.TURSO_DATABASE_URL) {
    return Response.json({error: 'The database is not connected yet. Add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in Vercel.'}, {status: 503});
  }
  client ??= createClient({url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN});
  ready ??= migrate().catch(error => { ready = undefined; throw error; });
  await ready;

  // vercel.json rewrites every non-static path here and passes the original path as __p.
  const url = new URL(request.url);
  const path = url.searchParams.get('__p');
  if (path !== null) {
    url.pathname = path;
    url.searchParams.delete('__p');
  }
  const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
  return worker.fetch(new Request(url, {method: request.method, headers: request.headers, body}), {...process.env, DB, IDENTITY_BUCKET});
}

export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const OPTIONS = handle;
