import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {migrations} from '../migrations.mjs';
import worker from '../dist/server/index.js';

test('each merchant can confirm or expire only its own checkout', async t=>{
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for (const [file, check] of migrations) {
    if (!db.prepare(check).get()) db.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
  }
  db.exec(`INSERT INTO accounts (id,email,password,role) VALUES ('guest','guest@example.test','','guest');
    INSERT INTO bookings (id,account,room,arrival,departure,status)
      VALUES ('booking','guest','westmont','2026-12-20','2026-12-21','pending');
    INSERT INTO bachs_checkouts (checkout_id,booking,reference,amount_kobo,url,created) VALUES
      ('old','booking','old-ref',10000,'https://example.test/old','2026-12-09');
    INSERT INTO bachs_checkouts (checkout_id,booking,reference,amount_kobo,url,created,merchant) VALUES
      ('new','booking','new-ref',10000,'https://example.test/new','2026-12-09','ma-luxury');`);
  const env = {
    BACHS_SECRET_KEY:'sk_sandbox_shared', BACHS_WEBHOOK_SECRET:'shared-test-secret',
    BACHS_MA_SECRET_KEY:'sk_sandbox_dedicated', BACHS_MA_WEBHOOK_SECRET:'dedicated-test-secret',
    DB:{prepare:sql=>({bind:(...args)=>({
      first:()=>db.prepare(sql).get(...args),
      run:()=>({meta:db.prepare(sql).run(...args)}),
    })})},
  };
  const reads = [];
  t.mock.method(globalThis,'fetch',async (url, options)=>{
    reads.push([new URL(url).pathname,options.headers.Authorization]);
    return Response.json({status:'open'});
  });
  const checkout = id => db.prepare('SELECT status,merchant FROM bachs_checkouts WHERE checkout_id=?').get(id);
  const webhook = async (id,type,secret)=>{
    const body = JSON.stringify({type,data:{checkout_id:id}});
    const timestamp = Math.floor(Date.now()/1000);
    const signature = createHmac('sha256',secret).update(timestamp+'.'+body).digest('hex');
    return worker.fetch(new Request('https://example.test/api/bachs/webhook',{
      method:'POST',body,headers:{'X-Bachs-Signature-V2':`t=${timestamp},v1=${signature}`},
    }),env);
  };
  assert.equal(checkout('old').merchant,'shared');
  assert.equal((await webhook('old','collection.succeeded',env.BACHS_MA_WEBHOOK_SECRET)).status,200);
  assert.equal((await webhook('new','collection.succeeded',env.BACHS_WEBHOOK_SECRET)).status,200);
  assert.deepEqual(reads,[]);
  assert.equal((await webhook('old','collection.succeeded',env.BACHS_WEBHOOK_SECRET)).status,200);
  assert.equal((await webhook('new','collection.succeeded',env.BACHS_MA_WEBHOOK_SECRET)).status,200);
  assert.deepEqual(reads,[
    ['/v1/checkout-sessions/old','Bearer sk_sandbox_shared'],
    ['/v1/checkout-sessions/new','Bearer sk_sandbox_dedicated'],
  ]);
  assert.equal((await webhook('new','checkout.expired',env.BACHS_WEBHOOK_SECRET)).status,200);
  assert.equal(checkout('new').status,'open');
  assert.equal((await webhook('new','checkout.expired',env.BACHS_MA_WEBHOOK_SECRET)).status,200);
  assert.equal(checkout('new').status,'expired');
  assert.equal((await webhook('old','checkout.expired','invalid-test-secret')).status,401);
  assert.equal(checkout('old').status,'open');
});
