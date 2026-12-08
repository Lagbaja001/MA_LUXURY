import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {payoutSplit} from '../bachs-payout-split.mjs';

const schema = await readFile(new URL('../drizzle/0022_bachs_payout_split.sql',import.meta.url),'utf8');
const releaseSchema = await readFile(new URL('../drizzle/0023_marketplace_payout_releases.sql',import.meta.url),'utf8');
const account = (id,bank_name,account_number)=>({id,bank_name,account_number, type:'bank_account',
  status:'approved',is_usable:true,currency:'NGN'});
const startingTime = Date.parse('2026-12-08T13:00:00.000Z');
const legacyDestinationId = '48fde38d-9b12-4d76-9e60-e1375c3a5c44';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE marketplace_calendar (id TEXT PRIMARY KEY)');
  db.exec(schema);
  db.exec(releaseSchema);
  const adapter = {prepare:sql=>({bind:(...args)=>({
    first:()=>db.prepare(sql).get(...args), all:()=>({results:db.prepare(sql).all(...args)}),
    run:()=>({meta:db.prepare(sql).run(...args)}),
  })})};
  const state = {clock:startingTime, money:0, interval:'manual', requests:[], sales:[], payouts:[],
    destinations:[account('pd_opay','OPay','0000004092'), account(legacyDestinationId,'Moniepoint','0000006258')]};
  const format = kobo=>(kobo/100).toFixed(2);
  const api = async (path,body,reference)=>{
    if (path==='/v1/balance_settings') return {schedule_by_currency:{NGN:{interval:state.interval}}};
    if (path==='/v1/balances') return {account_id:'acct_fixture',balances:[{currency:'NGN',
      available_balance:format(state.money),pending_balance:'0.00',reserve_balance:'0.00'}]};
    if (path==='/v1/payouts/destinations?limit=100') return {destinations:state.destinations,total:state.destinations.length};
    if (path==='/v1/payments?limit=100&offset=0') return {items:state.sales,pagination:{total:state.sales.length}};
    if (path==='/v1/payouts?limit=100&offset=0') return {items:state.payouts,total:state.payouts.length};
    assert.equal(path,'/v1/payouts');
    assert.ok(!state.requests.some(request=>request.reference===reference));
    assert.equal(body.reference,reference);
    const outgoing = db.prepare('SELECT * FROM bachs_split_payouts WHERE reference=?').get(reference);
    assert.equal(outgoing.status,'submitting');
    state.requests.push(body);
    const debit = outgoing.amount_kobo+5000;
    assert.ok(state.money>=debit);
    state.money-=debit;
    const payout = {id:`pay_${state.payouts.length+1}`,status:'processing',amount:body.amount,fee:'50.00',
      total_debited:format(debit),source_currency:'NGN',currency:'NGN',destination:body.destination,reference,
      created_at:new Date(state.clock).toISOString()};
    state.payouts.push(payout);
    if (state.loseReply) throw Error('Simulated connection loss');
    return payout;
  };
  const split = payoutSplit(adapter,api,{now:()=>state.clock});
  function collect(site,base,feeKobo,customerPays=false) {
    state.clock += 3000;
    const totalPaid = base+(customerPays ? feeKobo : 0);
    state.sales.push({id:`charge_${state.sales.length+1}`,status:'succeeded',amount:format(base),amount_paid:format(totalPaid),
      settlement_amount:format(customerPays ? base : totalPaid),currency:'NGN',settlement_currency:'NGN',
      fee:format(feeKobo),vat:null,meta:site ? {payout_site:site} : {},completed_at:new Date(state.clock).toISOString()});
    state.money+=totalPaid-feeKobo;
  }
  const release = (booking,maKobo)=>{
    db.prepare('INSERT INTO marketplace_calendar VALUES (?)').run(booking);
    db.prepare('INSERT INTO marketplace_payout_releases VALUES (?,?,?)').run(booking,maKobo,state.clock);
  };
  return {split,state,collect,release};
}

test('routes settled site payments to separate banks, covers the fee and reconciles both payouts',async t=>{
  const {split,state,collect} = fixture(t);
  assert.deepEqual(await split.run(),{state:'idle'});
  await split.check();
  assert.deepEqual(await split.status(),{mode:'off'});
  assert.equal(state.requests.length,0);
  await split.start();
  collect('ma-luxury',200000,3000,true);
  collect('make-it-sell',150000,2250);
  const runs = await Promise.all([split.run(),split.run()]);
  assert.deepEqual(runs.map(row=>row.state).sort(),['idle','tracking']);
  assert.equal(state.requests.length,1);
  assert.equal(state.requests[0].destination,'pd_opay');
  assert.equal(state.requests[0].amount,'1950.00');
  await split.run();
  assert.equal(state.requests.length,1);
  state.payouts[0].status='completed';
  assert.equal((await split.run()).state,'tracking');
  assert.equal(state.requests[1].destination,legacyDestinationId);
  assert.equal(state.requests[1].amount,'1427.50');
  state.payouts[1].status='completed';
  assert.equal((await split.run()).state,'balanced');
  assert.equal(state.money,0);
  assert.deepEqual((await split.status()).latest.map(row=>row.status),['completed','completed']);
  await split.pause();
  assert.deepEqual(await split.run(),{state:'idle'});
});

test('stops while Bachs automatic withdrawals are enabled and when balances do not reconcile',async t=>{
  const {split,state,collect} = fixture(t);
  state.interval='instant';
  await assert.rejects(split.start,/Switch off the Bachs automatic/);
  state.interval='manual';
  state.money=100;
  await assert.rejects(split.start,/clean opening/);
  state.money=0;
  await split.start();
  collect('ma-luxury',200000,3000);
  state.money+=1;
  assert.match((await split.run()).message,/do not match/);
  state.money-=1;
  collect(null,100000,1500);
  assert.match((await split.run()).message,/could not be matched/);
  assert.equal(state.requests.length,0);
});

test('still rejects ambiguous destination matches and malformed identifiers',async t=>{
  const {split,state} = fixture(t);
  state.destinations.push(account('pd_duplicate','Moniepoint','9999996258'));
  await assert.rejects(split.check(),/Could not verify the Moniepoint payout destination/);
  state.destinations.pop();
  state.destinations[1].id='invalid destination';
  await assert.rejects(split.start(),/Could not verify the Moniepoint payout destination/);
  assert.deepEqual(await split.status(),{mode:'off'});
});

test('recovers accepted requests by reference without sending again after a connection loss',async t=>{
  const {split,state,collect} = fixture(t);
  await split.start();
  collect('ma-luxury',175000,2625);
  state.loseReply=true;
  assert.equal((await split.run()).state,'review');
  assert.equal((await split.status()).latest[0].status,'submitting');
  assert.equal((await split.run()).state,'tracking');
  state.payouts[0].status='completed';
  assert.equal((await split.run()).state,'balanced');
  assert.equal(state.requests.length,1);
});

test('stops on a failed payout, a fee change or a payout created outside the split',async t=>{
  const {split,state,collect} = fixture(t);
  await split.start();
  collect('make-it-sell',120000,1800);
  assert.equal((await split.run()).state,'tracking');
  state.payouts[0].fee='60.00';
  assert.match((await split.run()).message,/different withdrawal fee/);
  state.payouts[0].status='failed';
  assert.match((await split.run()).message,/withdrawal failed/);
  state.payouts.push({...state.payouts[0],id:'pay_manual',reference:'manual-withdrawal',status:'completed'});
  assert.match((await split.run()).message,/outside the split/);
  assert.equal(state.requests.length,1);
});

test('keeps marketplace funds reserved until release and pays the full room rate to OPay',async t=>{
  const {split,state,collect,release} = fixture(t);
  await split.start();
  const booking = '123456789abcdef123456789';
  collect('make-it-sell',14280000,200000);
  Object.assign(state.sales[0],{
    reference:`ma_stay_${booking}`,
    meta:{payout_site:'make-it-sell',payout_kind:'ma-luxury-stay-v1',booking_id:booking,order_id:`ma_stay_${booking}`,
      ma_luxury_base_kobo:'12000000',checkout_total_kobo:'14280000'},
  });
  assert.match((await split.run()).message,/Waiting for marketplace stays/);
  assert.equal(state.requests.length,0);
  release(booking,12000000);
  assert.equal((await split.run()).state,'tracking');
  assert.equal(state.requests[0].destination,'pd_opay');
  assert.equal(state.requests[0].amount,'120000.00');
  state.payouts[0].status='completed';
  assert.equal((await split.run()).state,'tracking');
  assert.equal(state.requests[1].destination,legacyDestinationId);
  assert.equal(state.requests[1].amount,'20700.00');
  state.payouts[1].status='completed';
  assert.equal((await split.run()).state,'balanced');
  assert.equal(state.requests.length,2);
  assert.equal(state.money,0);
});

test('requires owner or cron authentication and leaves live activation off until sandbox verification',async t=>{
  const directory = await mkdtemp(join(tmpdir(),'luxury-payout-split-test-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const email = 'owner@example.test';
  const password = 'isolated-fixture-password';
  delete process.env.BACHS_SPLIT_LIVE_READY;
  Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:join(directory,'test.sqlite'),OWNER_EMAIL:email,
    OWNER_PASSWORD:password,BACHS_SECRET_KEY:'sk_live_test_fixture',CRON_SECRET:'payout-cron-fixture'});
  t.mock.method(globalThis,'fetch',()=>{throw Error('A disabled split should never call Bachs');});
  const {fetchLocal} = await import('../local.mjs');
  const origin = 'http://localhost:4421';
  const target = origin+'/api/owner/payout-split';
  assert.equal((await fetchLocal(new Request(target))).status,403);
  assert.equal((await fetchLocal(new Request(target+'/cron'))).status,401);
  const cron = await fetchLocal(new Request(target+'/cron',{headers:{Authorization:'Bearer payout-cron-fixture'}}));
  assert.deepEqual(await cron.json(),{state:'off'});
  const login = await fetchLocal(new Request(origin+'/api/login',{method:'POST',
    headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email,password})}));
  assert.equal(login.status,200);
  const Cookie = login.headers.get('Set-Cookie').split(';')[0];
  const status = await fetchLocal(new Request(target,{headers:{Cookie}}));
  assert.deepEqual(await status.json(),{mode:'off',enabled:false,sandbox:false});
  const start = await fetchLocal(new Request(target,{method:'POST',headers:{Origin:origin,Cookie,
    'Content-Type':'application/json'},body:JSON.stringify({action:'start'})}));
  assert.equal(start.status,409);
});

test('marketplace stay collections with merchant-paid processing settle only to Moniepoint', async t=>{
  const {split,state,collect} = fixture(t);
  await split.start();
  const id = 'abcdef012345abcdef012345';
  const reference = `mis_stay_${id}`;
  collect('make-it-sell',7000000,105000);
  Object.assign(state.sales[0],{
    reference, fee_paid_by:'platform', settlement_amount:'68950.00',
    meta:{payout_site:'make-it-sell',payout_kind:'marketplace-stay-v1',booking_id:id,order_id:reference,checkout_total_kobo:'7000000'},
  });
  assert.equal((await split.run()).state,'tracking');
  assert.equal(state.requests.length,1);
  assert.equal(state.requests[0].destination,legacyDestinationId);
  assert.equal(state.requests[0].amount,'68900.00');
  state.payouts[0].status='completed';
  assert.equal((await split.run()).state,'balanced');
  assert.equal(state.money,0);
});

test('rejects a tagged marketplace stay that could be paid to the wrong site', async t=>{
  const {split,state,collect} = fixture(t);
  await split.start();
  const id = 'abcdef012345abcdef012345';
  const reference = `mis_stay_${id}`;
  collect('ma-luxury',7000000,105000);
  Object.assign(state.sales[0],{reference,meta:{payout_site:'ma-luxury',payout_kind:'marketplace-stay-v1',
    booking_id:id,order_id:reference,checkout_total_kobo:'7000000'}});
  assert.equal((await split.run()).state,'review');
  assert.equal(state.requests.length,0);
});
