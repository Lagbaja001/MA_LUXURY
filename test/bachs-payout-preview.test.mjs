import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {payoutPreview} from '../bachs-payout-preview.mjs';

const directReference = 'MA-123456789ABC-123456';
const bankTransfer = {
  status:'succeeded', currency:'NGN', settlement_currency:'NGN', payment_method:'NGN_BANK_TRANSFER',
  settlement_amount:'507.50', amount_paid:'507.50', fee:'7.50', vat:null,
};
const account = (bank_name, account_number, is_default=false)=>({
  bank_name, account_number, is_default, status:'approved', is_usable:true, currency:'NGN', type:'bank_account',
});

test('compares verified collections by checkout site and keeps them separate from the available balance', async ()=>{
  const responses = {
    '/v1/balances':{balances:[{currency:'NGN', available_balance:'0.00', pending_balance:'0.00', reserve_balance:'0.00'}]},
    '/v1/balance_settings':{schedule_by_currency:{NGN:{interval:'instant'}}},
    '/v1/payouts/destinations':{items:[account('Opay (Paycom)','0000004092'), account('Moniepoint microfinance','0000006258',true)]},
    '/v1/payments?limit=50':{items:[
      {...bankTransfer, reference:directReference},
      {...bankTransfer, meta:{payout_site:'make-it-sell', booking_id:'ma_stay_example'}, vat:'0.25'},
      {...bankTransfer, meta:{payout_site:'ma-luxury'}, fee_paid_by:'platform'},
      {...bankTransfer, reference:directReference, meta:{payout_site:'make-it-sell'}},
      {...bankTransfer, reference:'untagged'},
      {...bankTransfer, meta:{payout_site:'make-it-sell'}, payment_method:'NGN_CARD'},
      {...bankTransfer, currency:'USD', meta:{payout_site:'make-it-sell'}},
      {...bankTransfer, status:'refunded', meta:{payout_site:'ma-luxury'}},
    ]},
  };
  const result = await payoutPreview(async path=>{
    assert.ok(Object.hasOwn(responses,path));
    return responses[path];
  }, async refs=>{
    assert.deepEqual(refs,[directReference,directReference]);
    return new Set([directReference]);
  });
  assert.equal(result.interval,'instant');
  assert.equal(result.availableKobo,0);
  assert.equal(result.recentNgnCollections,6);
  assert.equal(result.unverifiedPayments,4);
  assert.deepEqual(result.review,{unknownSite:2,unsupportedPayment:2,amountMismatch:0});
  assert.deepEqual(result.routes.map(row=>[row.site,row.default,row.usable,row.paymentCount,row.netCollectionsKobo]),[
    ['ma-luxury',false,true,1,50000], ['make-it-sell',true,true,1,49975],
  ]);
  assert.doesNotMatch(JSON.stringify(result),/0000004092|0000006258|ma_stay_example/);
});

test('never marks a duplicate or unapproved destination usable', async ()=>{
  const result = await payoutPreview(async path=>({
    '/v1/balances':{balances:[]},
    '/v1/balance_settings':{schedule_by_currency:{}},
    '/v1/payouts/destinations':{items:[account('OPay','0000004092'),account('OPay','1000004092'),
      {...account('Moniepoint','0000006258'),is_usable:false,status:'pending_review'}]},
    '/v1/payments?limit=50':{items:[]},
  }[path]), async()=>new Set());
  assert.equal(result.interval,null);
  assert.equal(result.availableKobo,null);
  assert.ok(result.routes.every(route=>!route.usable));
});

test('the owner preview only reads Bachs after authentication', async t=>{
  const directory = await mkdtemp(join(tmpdir(),'luxury-payout-test-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const email = 'owner@example.test';
  const password = 'isolated-fixture-password';
  Object.assign(process.env,{
    ME_TEST:'1',ME_DATABASE:join(directory,'test.sqlite'),OWNER_EMAIL:email,OWNER_PASSWORD:password,
    BACHS_SECRET_KEY:'sk_sandbox_test_preview',
  });
  const {fetchLocal} = await import('../local.mjs');
  const responses = {
    '/v1/balances':{balances:[]}, '/v1/balance_settings':{schedule_by_currency:{}},
    '/v1/payouts/destinations':{destinations:[]}, '/v1/payments?limit=50':{items:[]},
  };
  const reads = [];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    const target = new URL(url);
    const path = target.pathname+target.search;
    assert.equal(target.origin,'https://sandbox-api.bachs.io');
    assert.equal(options.method ?? 'GET','GET');
    assert.equal(options.headers.Authorization,'Bearer sk_sandbox_test_preview');
    assert.ok(Object.hasOwn(responses,path));
    reads.push(path);
    return Response.json(responses[path]);
  });
  const origin = 'http://localhost:4421';
  const url = origin+'/api/owner/payout-preview';
  assert.equal((await fetchLocal(new Request(url))).status,403);
  assert.equal(reads.length,0);
  const login = await fetchLocal(new Request(origin+'/api/login',{
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email,password}),
  }));
  assert.equal(login.status,200);
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  const preview = await fetchLocal(new Request(url,{headers:{Cookie:cookie}}));
  assert.equal(preview.status,200,await preview.clone().text());
  assert.equal(preview.headers.get('Cache-Control'),'no-store');
  assert.deepEqual(reads.sort(),Object.keys(responses).sort());
});
