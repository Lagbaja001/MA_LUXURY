import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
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

for (const collision of ['none','sheet','marketplace','held','expired','released','direct']) {
test('late payment records one deposit and respects shared inventory · '+collision, async t=>{
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  for (const [file, check] of migrations) {
    if (!db.prepare(check).get()) db.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
  }
  db.exec("INSERT INTO accounts (id,email,password,role) VALUES ('guest','guest@example.test','','guest')");
  const token = 'ab'.repeat(32);
  db.prepare("INSERT INTO sessions VALUES (?,'guest',?)").run(createHash('sha256').update(token).digest('hex'),Date.now()+3600_000);
  const env = {
    BACHS_SECRET_KEY:'sk_sandbox_test', BACHS_WEBHOOK_SECRET:'test-secret',
    IDENTITY_KEY:'ab'.repeat(32), IDENTITY_BUCKET:{put() {}},
    DB:{prepare:sql=>({bind:(...args)=>({
      first:()=>db.prepare(sql).get(...args),
      all:()=>({results:db.prepare(sql).all(...args)}),
      run:()=>({meta:db.prepare(sql).run(...args)}),
    })}),batch:statements=>statements.map(s=>s.run())},
  };
  const origin = 'https://example.test';
  const post = (path, body) => worker.fetch(new Request(origin+path,{method:'POST',
    headers:{Origin:origin,Cookie:'me_session='+token,...(body instanceof FormData ? {} : {'Content-Type':'application/json'})},
    body:body instanceof FormData ? body : JSON.stringify(body)}),env);
  const date = days => new Date(Date.now()+days*86400000).toISOString().slice(0,10);
  const book = async (room,whatsappFields={},nights=2,status=201)=>{
    const form = new FormData();
    for (const [key,value] of Object.entries({room,arrival:date(3),departure:date(3+nights),
      guestCount:'1',bookedFor:'self',guestName:'Test Guest',idType:'passport',...whatsappFields})) form.set(key,value);
    form.set('identityDocument',new Blob(['%PDF-'],{type:'application/pdf'}),'sample.pdf');
    const response = await post('/api/bookings',form);
    const booking = await response.json();
    assert.equal(response.status,status,booking.error);
    return booking;
  };
  db.prepare(`INSERT INTO bookings (id,account,room,arrival,departure,status)
    VALUES ('outgoing','guest','countryside-max',?,?,'confirmed'),
           ('incoming','guest','countryside-max',?,?,'confirmed')`).run(date(1),date(3),date(11),date(13));
  const overlap = await book('countryside-max',{},9,409);
  assert.match(overlap.error,/unavailable/);
  assert.match((await book('countryside-max',{arrival:date(2),departure:date(4)},2,409)).error,/unavailable/);
  const booking = await book('countryside-max',{whatsappCountryCode:'+44',whatsapp:'07700 900123'},8);
  assert.equal(db.prepare('SELECT whatsapp FROM booking_identity WHERE booking=?').get(booking.id).whatsapp,'447700900123');
  const price = db.prepare('SELECT total_kobo,caution_kobo,discount_kobo FROM booking_prices WHERE booking=?').get(booking.id);
  assert.equal(price.caution_kobo,5_000_000);
  assert.ok(price.discount_kobo>0);
  assert.equal(price.discount_kobo,Math.round((price.total_kobo+price.discount_kobo)*.05));
  assert.equal(booking.totalKobo,price.total_kobo+5_000_000);
  let checkoutTotal;
  let paidAmount;
  const fetchBachs = t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (options.method==='POST') {
      checkoutTotal = JSON.parse(options.body).pricing.amount;
      return Response.json({checkout_id:'chk_deposit',checkout_url:'https://sandbox-checkout.bachs.io/deposit'});
    }
    return Response.json({status:'completed',payment_status:'succeeded',currency:'NGN',amount:checkoutTotal,
      charge:{payment_id:'pay_deposit',amount_paid:paidAmount}});
  });
  const checkout = await post('/api/pay',{booking:booking.id});
  assert.equal(checkout.status,200);
  assert.equal(Number(checkoutTotal)*100,booking.totalKobo);
  assert.equal((await post('/api/pay',{booking:booking.id})).status,200);
  assert.equal(fetchBachs.mock.callCount(),1);
  paidAmount = price.total_kobo/100;
  assert.equal((await post('/api/pay-check',{checkout:'chk_deposit'})).status,500);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM caution_fees').get().count,0);
  assert.equal(db.prepare('SELECT status FROM bookings WHERE id=?').get(booking.id).status,'pending');
  paidAmount = checkoutTotal;
  db.prepare("UPDATE bookings SET status='cancelled',expired_at=? WHERE id=?").run(new Date().toISOString(),booking.id);
  const blocked = ['sheet','marketplace','held','direct'].includes(collision);
  if (collision==='sheet') db.prepare("INSERT INTO imported_booking_holds VALUES ('hold','countryside-max',?,?,'Fixture','fixture')").run(date(3),date(5));
  else if (collision==='direct') db.prepare("INSERT INTO bookings(id,account,room,arrival,departure,status) VALUES ('direct','guest','countryside-max',?,?,'confirmed')").run(date(3),date(5));
  else if (collision!=='none') db.prepare("INSERT INTO marketplace_calendar VALUES ('test','countryside-max',?,?,?,?)")
    .run(date(3),date(5),date(collision==='expired'?-1:1),collision==='released'?'released':collision==='marketplace'?'confirmed':'held');
  for (let attempt=0; attempt<2; attempt++) {
    const confirmation = await post('/api/pay-check',{checkout:'chk_deposit'});
    assert.equal(confirmation.status,200);
    const result=await confirmation.json();
    assert.equal(result.confirmed,!blocked);
    assert.equal(result.needsReview,blocked);
    // A replay after the other stay goes away must not reassign the guest.
    db.exec("DELETE FROM imported_booking_holds; DELETE FROM marketplace_calendar; DELETE FROM bookings WHERE id='direct'");
    assert.equal(db.prepare("SELECT status FROM bookings WHERE id=?").get(booking.id).status,blocked?'cancelled':'confirmed');
  }
  const [{id,amount_kobo}] = db.prepare('SELECT id,amount_kobo FROM stay_transactions WHERE booking=?').all(booking.id);
  assert.equal(amount_kobo,price.total_kobo);
  const deposit = db.prepare('SELECT amount_kobo,status,payment FROM caution_fees WHERE booking=?').get(booking.id);
  assert.deepEqual({...deposit},{amount_kobo:5_000_000,status:'held',payment:id});
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM stay_transactions').get().count,1);
});
}
