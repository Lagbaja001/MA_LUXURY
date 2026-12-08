import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

test('the signed marketplace release is bound to the shared reservation and is safe to retry', async t=>{
  const directory = await mkdtemp(join(tmpdir(),'luxury-marketplace-release-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const {privateKey,publicKey} = generateKeyPairSync('ed25519');
  Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:join(directory,'test.sqlite'),
    MAKE_IT_SELL_BRIDGE_PUBLIC_KEY:publicKey.export({format:'jwk'}).x});
  const {fetchLocal} = await import('../local.mjs');
  const tomorrow = Date.now()+3*86400000;
  const reservation = {id:'123456789abcdef123456789',room:'westmont',arrival:new Date(tomorrow).toISOString().slice(0,10),
    departure:new Date(tomorrow+86400000).toISOString().slice(0,10)};
  const send = (data, signed=true)=>{
    const body = JSON.stringify(data);
    const timestamp = String(Math.floor(Date.now()/1000));
    const signature = signed ? sign(null,Buffer.from(timestamp+'.'+body),privateKey).toString('base64url') : '';
    return fetchLocal(new Request('http://localhost/api/integrations/make-it-sell/reservations',{
      method:'POST',headers:{'Content-Type':'application/json','X-Marketplace-Timestamp':timestamp,'X-Marketplace-Signature':signature},body,
    }));
  };
  const payout = {action:'release-payout',...reservation,maLuxuryKobo:12000000};
  assert.equal((await send(payout,false)).status,401);
  assert.equal((await send(payout)).status,404);
  assert.equal((await send({action:'hold',...reservation,expiresAt:new Date(Date.now()+600000).toISOString()})).status,200);
  assert.equal((await send({action:'confirm',...reservation})).status,200);
  assert.equal((await send(payout)).status,200);
  assert.equal((await send(payout)).status,200);
  assert.equal((await send({...payout,maLuxuryKobo:13000000})).status,409);
  assert.equal((await send({...payout,room:'countryside-max'})).status,404);
});
