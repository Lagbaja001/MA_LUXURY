import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from './dist/server/index.js';

const sqlite = new DatabaseSync(process.env.ME_DATABASE || 'me-luxury.sqlite');
sqlite.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
sqlite.exec('BEGIN IMMEDIATE');
try {
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='accounts'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0000_initial.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM pragma_table_info('bookings') WHERE name='status'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0001_booking_approval.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='partner_businesses'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0002_partner_catalog.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='caution_fees'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0003_caution_fees.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='stay_transactions'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0004_customer_finance.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='booking_identity'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0005_booking_identity.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='additional_booking_guests'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0006_booking_guests.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='cleaning_assignments'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0007_cleaning_schedule.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='checkout_cleaning'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0008_checkout_cleaning.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM sqlite_master WHERE name='booking_prices'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0009_booking_prices.sql',import.meta.url),'utf8'));
  }
  if (!sqlite.prepare("SELECT name FROM pragma_table_info('bookings') WHERE name='hold_until'").get()) {
    sqlite.exec(readFileSync(new URL('./drizzle/0010_booking_hold.sql',import.meta.url),'utf8'));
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
      first:()=>stmt.get(...args) ?? null,
      all:()=>({results:stmt.all(...args)}),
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
  const init = {method:req.method,headers:req.headers};
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const limit = url.pathname==='/api/bookings' ? 4*1024*1024+16000 : 12000;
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
