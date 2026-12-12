import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from './dist/server/index.js';
import {migrations} from './migrations.mjs';

const sqlite = new DatabaseSync(process.env.ME_DATABASE || 'me-luxury.sqlite');
sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
sqlite.exec('BEGIN IMMEDIATE');
try {
  for (const [file,check] of migrations) {
    if (!sqlite.prepare(check).get()) sqlite.exec(readFileSync(new URL('./drizzle/'+file,import.meta.url),'utf8'));
  }
  sqlite.exec('CREATE TABLE IF NOT EXISTS local_identity_objects (id TEXT PRIMARY KEY, body BLOB NOT NULL)');
  sqlite.exec('COMMIT');
} catch (error) {
  sqlite.exec('ROLLBACK');
  throw error;
}
const DB = {
batch(statements) {
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const results=statements.map(statement=>statement.run());
    sqlite.exec('COMMIT');
    return results;
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
},
prepare(sql) {
  const stmt = sqlite.prepare(sql);
  return {bind(...args) {
    return {
      first:async()=>stmt.get(...args) ?? null,   // promises, as on the live database
      all:async()=>({results:stmt.all(...args)}),
      run:()=>({meta:stmt.run(...args)})
    };
  }};
}};
const IDENTITY_BUCKET = {
  put(id,body) { sqlite.prepare('INSERT INTO local_identity_objects VALUES (?,?)').run(id,body); },
  get(id) {
    const row = sqlite.prepare('SELECT body FROM local_identity_objects WHERE id=?').get(id);
    return row ? {arrayBuffer:async()=>new Uint8Array(row.body).buffer} : null;
  },
  delete(id) { sqlite.prepare('DELETE FROM local_identity_objects WHERE id=?').run(id); }
};
const environment = {...process.env,DB,IDENTITY_BUCKET};
const handler = async (req,res) => {
  const url = new URL(req.url,'http://'+req.headers.host);
  if (/^\/lib\/[\w.-]+\/[\w.-]+$/.test(url.pathname) && !url.pathname.includes('..')) {   // on Vercel these come straight from public/
    try { const file = readFileSync(new URL('./public'+url.pathname,import.meta.url)); res.writeHead(200,{'Content-Type':url.pathname.endsWith('.js') ? 'text/javascript' : url.pathname.endsWith('.woff2') ? 'font/woff2' : 'application/gzip'}); return res.end(file); }
    catch { return res.writeHead(404).end(); }
  }
  const init = {method:req.method,headers:req.headers};
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const limit = ['/api/bookings','/api/member-join'].includes(url.pathname) ? 4*1024*1024+16000
      : ['/api/booking-workbook','/api/records-workbook'].includes(url.pathname) ? 2*1024*1024 : 12000;
    const chunks = [];
    let size = 0;
    for await(const chunk of req) {
      size += chunk.length;
      if (size>limit) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    init.body=Buffer.concat(chunks);
  }
  const result=await worker.fetch(new Request(url,init),environment);
  res.writeHead(result.status,Object.fromEntries(result.headers));
  res.end(Buffer.from(await result.arrayBuffer()));
};
if (process.env.ME_TEST !== '1') {
  const port = Number(process.env.PORT || 3000);
  createServer((req,res)=>handler(req,res).catch(error=>{
    console.error(error);
    res.writeHead(500).end();
  })).listen(port,'127.0.0.1',()=>console.log(`MA Luxury running at http://localhost:${port}`));
}
export const fetchLocal = request => worker.fetch(request,environment);
