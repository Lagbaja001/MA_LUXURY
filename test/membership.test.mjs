import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {shiftDate} from '../public/pricing.js';
import {membership} from '../dist/server/membership.mjs';

const directory = await mkdtemp(join(tmpdir(),'luxury-membership-test-'));
const password = 'isolated-fixture-password', dbPath = join(directory,'members.sqlite');
Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:dbPath,OWNER_EMAIL:'owner@example.test',OWNER_PASSWORD:password,RESEND_API_KEY:'fixture',EMAIL_FROM:'Fixture <fixture@example.test>'});
const mail = [];
globalThis.fetch = async (url,options)=>{ assert.equal(new URL(url).host,'api.resend.com'); mail.push(JSON.parse(options.body)); return Response.json({id:'fixture'}); };
const {fetchLocal} = await import('../local.mjs');
const db = new DatabaseSync(dbPath);
test.after(async()=>{ db.close(); await rm(directory,{force:true,recursive:true}); });
const origin = 'http://localhost:4451';
let address = 1;
const client = () => {
  let cookie = '';
  const ip = '10.1.0.'+address++;
  return async (path,data)=>{
    const response = await fetchLocal(new Request(origin+'/api/'+path,data===undefined ? {headers:{Cookie:cookie,'x-real-ip':ip}}
      : {method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie,'x-real-ip':ip},body:JSON.stringify(data)}));
    const set = response.headers.get('Set-Cookie');
    if (set) cookie = set.split(';')[0];
    return {...await response.json(),code:response.status};
  };
};
const owner = client();
await owner('login',{email:'owner@example.test',password});
const {today} = await owner('rooms');
const day = count=>shiftDate(today,count);
const rules = {silver_kobo:700_000_000,gold_kobo:1_000_000_000,platinum_kobo:1_500_000_000,points_per_1000:500};
const naira = value=>value*100;

test('levels start at Bronze and change at ₦7m, ₦10m and ₦15m; 5% times 10 becomes points',()=>{
  for (const [spent,tier,next,left] of [[0,'Bronze','Silver',7e6],[6_999_999,'Bronze','Silver',1],[7e6,'Silver','Gold',3e6],[9_999_999,'Silver','Gold',1],
    [10e6,'Gold','Platinum',5e6],[15e6,'Platinum',null],[40e6,'Platinum',null]]) {
    const member = membership(naira(spent),rules);
    assert.equal(member.tier,tier,String(spent));
    assert.equal(member.next?.tier ?? null,next);
    if (next) assert.equal(member.next.left_kobo,naira(left));
  }
  assert.equal(membership(naira(50_000),rules).points,25_000);
  assert.deepEqual([membership(-500,rules).points,membership(-500,rules).tier],[0,'Bronze']);
  assert.equal(membership(naira(8.5e6),rules).progress,.5);
});

const walkIn = (name,extra)=>owner('walk-in',{guestName:name,room:'plydon-hills',arrival:day(1),departure:day(2),...extra});
test('every booking gets its own number, two letters and six digits',async()=>{
  const numbers = new Set();
  for (let i=0;i<40;i++) {
    const stay = await walkIn('Guest '+i,{arrival:day(100+i*2),departure:day(101+i*2)});
    assert.match(stay.number,/^[A-HJ-NP-Z]{2}\d{6}$/);
    numbers.add(stay.number);
    assert.equal((await owner('booking-action',{id:stay.id,action:'cancel'})).code,200);
  }
  assert.equal(numbers.size,40);
  assert.throws(()=>db.prepare('INSERT INTO booking_numbers VALUES (?,?,?)').run([...numbers][0],'another','now'));
  const repair = await owner('repair-blocks',{room:'derry',arrival:day(1),departure:day(2),reason:'Tap'});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM booking_numbers WHERE booking=?').get(repair.id).n,0);
  // Clearing test bookings never frees their numbers.
  const trial = await walkIn('Trial',{room:'test-apartment'});
  await owner('test-records-clear',{});
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM booking_numbers WHERE number=?').get(trial.number).n,1);
});

test('a front-desk guest becomes a member with their booking number and keeps the stay and its points',async()=>{
  const stay = await walkIn('Ada Obi',{phone:'0803 111 2222',total:'50000',paid:'50000',method:'cash',caution:'yes'});
  assert.equal(stay.member,false);
  assert.ok(mail.at(-1).html.includes(stay.number));
  const ada = client();
  assert.equal((await ada('signup',{name:'Ada Obi',email:'ada@example.test',password,bookingNumber:'nonsense'})).code,400);
  assert.equal((await ada('signup',{name:'Ada Obi',email:'ada@example.test',password,bookingNumber:'ZZ000000'})).code,404);
  assert.equal((await ada('signup',{name:' ',email:'ada@example.test',password,bookingNumber:stay.number})).code,400);
  assert.equal((await ada('signup',{name:'Ada Obi',email:'ada@example.test',password,bookingNumber:stay.number.slice(0,2).toLowerCase()+' '+stay.number.slice(2)})).code,200);
  const member = await ada('membership');
  assert.deepEqual([member.tier,member.points,member.spent_kobo,member.next.left_kobo,member.profile.name],['Bronze',25000,naira(50000),naira(6_950_000),'Ada Obi']);   // the caution deposit is not spending
  assert.deepEqual(member.history.map(row=>[row.points,row.number]),[[25000,stay.number]]);
  assert.equal((await ada('dashboard')).bookings[0].number,stay.number);
  // The number works once.
  const thief = client();
  const again = await thief('signup',{name:'Thief',email:'thief@example.test',password,bookingNumber:stay.number});
  assert.equal(again.code,409);
  assert.equal((await thief('dashboard')).code,401);
  // The same guest walking in again lands in their member account.
  const second = await walkIn('Ada Obi',{phone:'08031112222',arrival:day(10),departure:day(11),total:'100000',paid:'100000',method:'pos'});
  assert.equal(second.member,true);
  assert.equal((await ada('membership')).points,75000);
  // A refund takes its points away.
  await owner('stay-transaction',{booking:second.id,kind:'refund',amount:'40000',reference:'R-1',paidOn:today});
  assert.equal((await ada('membership')).points,55000);
});

test('an existing member adds a front-desk stay; nobody can take one from another account',async()=>{
  const ben = client();
  assert.equal((await ben('signup',{name:'Ben Ten',email:'ben@example.test',password})).code,200);
  assert.deepEqual([(await ben('membership')).tier,(await ben('membership')).points],['Bronze',0]);
  const stay = await walkIn('Ben Ten',{arrival:day(20),departure:day(21),total:'7000000',paid:'7000000',method:'bank_transfer'});
  const other = client();
  assert.match((await other('signup',{name:'Ben',email:'ben@example.test',password,bookingNumber:stay.number})).error,/Sign in, then add/);
  assert.equal((await ben('add-stay',{number:stay.number})).code,200);
  assert.equal((await ben('add-stay',{number:stay.number})).code,409);
  assert.equal((await ben('membership')).tier,'Silver');
  const cat = client();
  await cat('signup',{name:'Cat',email:'cat@example.test',password});
  assert.equal((await cat('add-stay',{number:stay.number})).code,409);
  assert.equal((await ben('dashboard')).bookings.length,1);
  // A booking made with an email only opens for that email.
  const mailed = await walkIn('Dan',{email:'dan@example.test',arrival:day(30),departure:day(31)});
  assert.equal((await cat('add-stay',{number:mailed.number})).code,409);
  const dan = client();
  assert.equal((await dan('signup',{name:'Dan',email:'wrong@example.test',password,bookingNumber:mailed.number})).code,409);
  assert.equal((await dan('signup',{name:'Dan',email:'dan@example.test',password,bookingNumber:mailed.number})).code,200);
  assert.equal((await dan('dashboard')).bookings[0].number,mailed.number);
  // Guessing stops.
  for (let i=0;i<10;i++) await cat('add-stay',{number:'ZZ00000'+i});
  assert.equal((await cat('add-stay',{number:'ZZ999999'})).code,429);
});

test('only the owner changes the rules, and sees members by name with points',async()=>{
  const ada = client();
  await ada('login',{email:'ada@example.test',password});
  assert.equal((await ada('membership-rules',{silver:'1',gold:'2',platinum:'3',points:'5'})).code,403);
  assert.equal((await owner('membership-rules',{silver:'7,000,000',gold:'6,000,000',platinum:'15,000,000',points:'500'})).code,400);
  const row = (await owner('finance')).customers.find(customer=>customer.email==='ada@example.test');
  assert.deepEqual([row.name,row.points,row.tier,Object.hasOwn(row,'password')],['Ada Obi',55000,'Bronze',false]);
  assert.equal((await owner('membership-rules',{silver:'100,000',gold:'200,000',platinum:'300,000',points:'1,000'})).code,200);
  assert.deepEqual([(await ada('membership')).tier,(await ada('membership')).points],['Silver',110000]);
  assert.equal((await ada('profile',{name:'Ada Obi-Eze',phone:'08031112222'})).phone,'2348031112222');
  assert.equal((await ada('membership')).profile.name,'Ada Obi-Eze');
});
