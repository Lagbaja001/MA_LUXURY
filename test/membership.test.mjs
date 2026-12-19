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
Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:dbPath,OWNER_EMAIL:'owner@example.test',OWNER_PASSWORD:password,IDENTITY_KEY:'b'.repeat(64),RESEND_API_KEY:'fixture',EMAIL_FROM:'Fixture <fixture@example.test>'});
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
    const form = data instanceof FormData;
    const response = await fetchLocal(new Request(origin+'/api/'+path,data===undefined ? {headers:{Cookie:cookie,'x-real-ip':ip}}
      : {method:'POST',headers:{Origin:origin,...(form ? {} : {'Content-Type':'application/json'}),Cookie:cookie,'x-real-ip':ip},body:form ? data : JSON.stringify(data)}));
    const set = response.headers.get('Set-Cookie');
    if (set) cookie = set.split(';')[0];
    if (response.headers.get('Content-Type')==='image/png') return {code:response.status,bytes:new Uint8Array(await response.arrayBuffer())};
    return {...await response.json(),code:response.status};
  };
};
const owner = client();
await owner('login',{email:'owner@example.test',password});
const {today} = await owner('rooms');
const day = count=>shiftDate(today,count);
const rules = {silver_kobo:700_000_000,gold_kobo:1_000_000_000,platinum_kobo:1_500_000_000,points_per_1000:5};
const naira = value=>value*100;

test('levels start at Bronze and change at ₦7m, ₦10m and ₦15m; 5% divided by 10 becomes points',()=>{
  for (const [spent,tier,next,left] of [[0,'Bronze','Silver',7e6],[6_999_999,'Bronze','Silver',1],[7e6,'Silver','Gold',3e6],[9_999_999,'Silver','Gold',1],
    [10e6,'Gold','Platinum',5e6],[15e6,'Platinum',null],[40e6,'Platinum',null]]) {
    const member = membership(naira(spent),rules);
    assert.equal(member.tier,tier,String(spent));
    assert.equal(member.next?.tier ?? null,next);
    if (next) assert.equal(member.next.left_kobo,naira(left));
  }
  assert.equal(membership(naira(50_000),rules).points,250);
  assert.deepEqual([membership(-500,rules).points,membership(-500,rules).tier],[0,'Bronze']);
  assert.equal(membership(naira(8.5e6),rules).progress,.5);
});

const png = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,7,7,7]);
const joining = (bookingNumber,extra={},nin=new Blob([png],{type:'image/png'}))=>{
  const form = new FormData();
  for (const [key,value] of Object.entries({bookingNumber,name:'Ada Obi',phone:'0803 111 2222',email:'ada@example.test',password,...extra})) if (value!==undefined) form.set(key,value);
  if (nin) form.set('nin',nin,'nin.png');
  return form;
};
const ninCopies = ()=>db.prepare("SELECT COUNT(*) AS n FROM local_identity_objects WHERE id LIKE 'booking-id/member/%'").get().n;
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
  // The test apartment is gone: it can't be booked, and clearing the test bookings left from it never frees their numbers.
  assert.equal((await owner('walk-in',{guestName:'Trial',room:'test-apartment',arrival:day(3),departure:day(4)})).code,410);
  const trial = await walkIn('Trial',{arrival:day(300),departure:day(301)});
  db.prepare("UPDATE bookings SET room='test-apartment' WHERE id=?").run(trial.id);
  assert.equal((await owner('test-records-clear',{})).cleared,1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bookings WHERE id=?').get(trial.id).n,0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM booking_numbers WHERE number=?').get(trial.number).n,1);
});

test('joining upgrades the signed-in booking account and requires booking details and a NIN',async()=>{
  const ada = client();
  const signup = await ada('signup',{name:'Ada Obi',email:'ada@example.test',password});
  assert.equal(signup.code,200);
  const stay = await walkIn('Ada Obi',{email:'ada@example.test',phone:'0803 111 2222',total:'50000',paid:'50000',method:'cash',caution:'yes'});
  assert.equal(stay.member,false);
  assert.ok(mail.at(-1).html.includes(stay.number));
  const signedOut = client();
  const accountCount = () => db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
  const before = accountCount();
  assert.equal((await signedOut('member-join',joining(stay.number))).code,401);
  assert.equal((await signedOut('membership')).code,401);
  for (const [form,code] of [[joining(''),400],[joining('nonsense'),400],[joining('ZZ000000'),404],[joining(stay.number,{name:' '}),400],[joining(stay.number,{phone:''}),400],
    [joining(stay.number,{phone:'12'}),400],[joining(stay.number,{},null),400],
    [joining(stay.number,{},new Blob(['not a picture'],{type:'image/png'})),400]]) assert.equal((await ada('member-join',form)).code,code);
  assert.equal(ninCopies(),0);

  assert.equal((await ada('member-join',joining(stay.number.slice(0,2).toLowerCase()+' '+stay.number.slice(2),{email:'ignored@example.test',password:undefined}))).code,201);
  assert.equal(accountCount(),before);
  assert.equal(db.prepare('SELECT account FROM bookings WHERE id=?').get(stay.id).account,signup.user.id);
  assert.equal(db.prepare('SELECT account FROM members WHERE booking=?').get(stay.id).account,signup.user.id);
  const member = await ada('membership');
  assert.deepEqual([member.member,member.tier,member.points,member.spent_kobo,member.next.left_kobo,member.profile,member.joined_with],
    [true,'Bronze',250,naira(50000),naira(6_950_000),{name:'Ada Obi',phone:'2348031112222'},stay.number]);   // the caution deposit is not spending
  assert.deepEqual(member.history.map(row=>[row.points,row.number]),[[250,stay.number]]);
  assert.equal((await ada('member-join',joining(stay.number))).code,409);
  // The number works once, and a failed try leaves no NIN behind.
  const thief = client();
  assert.equal((await thief('member-join',joining(stay.number,{email:'thief@example.test'}))).code,401);
  assert.equal((await thief('dashboard')).code,401);
  assert.equal(ninCopies(),1);
  // The same guest walking in again collects more points; a refund takes its points away.
  const second = await walkIn('Ada Obi',{phone:'08031112222',arrival:day(10),departure:day(11),total:'100000',paid:'100000',method:'pos'});
  assert.equal(second.member,true);
  assert.equal((await ada('membership')).points,750);
  await owner('stay-transaction',{booking:second.id,kind:'refund',amount:'40000',reference:'R-1',paidOn:today});
  assert.equal((await ada('membership')).points,550);
});

test('an account alone is not a membership; points count from the booking used to join',async()=>{
  const ben = client();
  assert.equal((await ben('signup',{name:'Ben Ten',email:'ben@example.test',password})).code,200);
  const plain = await ben('membership');
  assert.deepEqual([plain.member,plain.points,plain.tier,plain.can_join_with],[false,undefined,undefined,null]);
  const early = await walkIn('Ben Ten',{email:'ben@example.test',arrival:day(20),departure:day(21),total:'1000000',paid:'1000000',method:'cash'});
  const later = await walkIn('Ben Ten',{email:'ben@example.test',arrival:day(30),departure:day(31),total:'7000000',paid:'7000000',method:'bank_transfer'});
  assert.equal((await ben('membership')).can_join_with,early.number);
  assert.equal((await owner('finance')).customers.find(c=>c.email==='ben@example.test').tier,null);
  // Joining with the later booking leaves the earlier one out.
  assert.equal((await ben('member-join',joining(later.number,{name:'Ben Ten',email:undefined,password:undefined}))).code,201);
  const member = await ben('membership');
  assert.deepEqual([member.tier,member.points,member.history.length],['Silver',35_000,1]);
  // Not paid for, or cancelled: no membership.
  const cat = client();
  await cat('signup',{name:'Cat',email:'cat@example.test',password});
  const catId = db.prepare("SELECT id FROM accounts WHERE email='cat@example.test'").get().id;
  for (const [id,status,number] of [['p','pending','AB100001'],['c','cancelled','AB100002']]) {
    db.prepare('INSERT INTO bookings (id,account,room,arrival,departure,status) VALUES (?,?,?,?,?,?)').run(id,catId,'derry',day(40),day(41),status);
    db.prepare("INSERT INTO booking_numbers VALUES (?,?,'now')").run(number,id);
    assert.equal((await cat('member-join',joining(number,{email:undefined,password:undefined}))).code,409);
  }
  assert.equal((await cat('member-join',joining(later.number,{email:undefined,password:undefined}))).code,409);   // someone else's
  assert.equal((await cat('membership')).member,false);
  // An unclaimed walk-in must first be added through My stays.
  const desk = await walkIn('Cat',{arrival:day(50),departure:day(51),total:'50000',paid:'50000',method:'cash'});
  const stranger = client();
  assert.equal((await stranger('member-join',joining(desk.number,{email:'cat@example.test'}))).code,401);
  assert.match((await cat('member-join',joining(desk.number))).error,/Add this front-desk booking/);
  assert.equal((await cat('add-stay',{number:desk.number})).code,200);
  assert.equal((await cat('member-join',joining(desk.number,{name:'Cat',email:undefined,password:undefined}))).code,201);
  assert.equal((await cat('membership')).points,250);
  // Members can add more front-desk stays. Guessing numbers stops.
  const more = await walkIn('Cat',{arrival:day(60),departure:day(61),total:'50000',paid:'50000',method:'cash'});
  assert.equal((await cat('add-stay',{number:more.number})).code,200);
  assert.equal((await cat('add-stay',{number:more.number})).code,409);
  assert.equal((await cat('membership')).points,500);
  // A booking made with an email only opens for that email.
  const mailed = await walkIn('Dan',{email:'dan@example.test',arrival:day(70),departure:day(71)});
  const dan = client();
  const linkedAccount = db.prepare('SELECT account FROM bookings WHERE id=?').get(mailed.id).account;
  const wrong = await cat('add-stay',{number:mailed.number});
  assert.equal(wrong.code,409);
  assert.match(wrong.error,/different email/);
  // The reset link leads back to joining, and only there.
  assert.equal((await dan('password-forgot',{email:'dan@example.test',next:'//evil.test'})).code,200);
  assert.match(mail.at(-1).text,/\/reset#token=/);
  assert.equal((await dan('password-forgot',{email:'dan@example.test',next:'/join?booking='+mailed.number})).code,200);
  assert.ok(mail.at(-1).text.includes('/reset?next='+encodeURIComponent('/join?booking='+mailed.number)+'#token='));
  const token = mail.at(-1).text.match(/#token=([a-f0-9]{64})/)[1];
  assert.equal((await dan('password-reset',{token,password})).user.id,linkedAccount);
  // If saving the membership fails, the NIN copy does not stay behind.
  const copies = ninCopies();
  db.exec("CREATE TRIGGER broken BEFORE INSERT ON members BEGIN SELECT RAISE(ABORT,'broken'); END");
  assert.notEqual((await dan('member-join',joining(mailed.number,{name:'Dan',email:undefined,password:undefined})).catch(()=>({code:500}))).code,201);
  db.exec('DROP TRIGGER broken');
  assert.equal(ninCopies(),copies);
  assert.equal((await dan('member-join',joining(mailed.number,{name:'Dan',email:undefined,password:undefined}))).code,201);
  assert.equal(db.prepare('SELECT account FROM members WHERE booking=?').get(mailed.id).account,linkedAccount);
  for (let i=0;i<10;i++) await cat('add-stay',{number:'ZZ00000'+i});
  assert.equal((await cat('add-stay',{number:'ZZ999999'})).code,429);
});

test('the NIN copy is encrypted, opens for the owner only, and can be deleted',async()=>{
  const ada = client();
  await ada('login',{email:'ada@example.test',password});
  const id = db.prepare("SELECT id FROM accounts WHERE email='ada@example.test'").get().id;
  const stored = db.prepare('SELECT body FROM local_identity_objects WHERE id=?').get('booking-id/member/'+id).body;
  assert.ok(!Buffer.from(stored).includes(Buffer.from(png)));
  assert.equal((await ada('member-nin?account='+id)).code,403);
  assert.deepEqual((await owner('member-nin?account='+id)).bytes,png);
  assert.equal((await owner('member-nin',{account:id})).code,200);
  assert.equal((await owner('member-nin?account='+id)).code,404);
  assert.equal((await ada('membership')).member,true);
});

test('only the owner changes the rules, and sees members by name with points',async()=>{
  const ada = client();
  await ada('login',{email:'ada@example.test',password});
  assert.equal((await ada('membership-rules',{silver:'1',gold:'2',platinum:'3',points:'5'})).code,403);
  assert.equal((await owner('membership-rules',{silver:'7,000,000',gold:'6,000,000',platinum:'15,000,000',points:'500'})).code,400);
  const row = (await owner('finance')).customers.find(customer=>customer.email==='ada@example.test');
  assert.deepEqual([row.name,row.points,row.tier,Object.hasOwn(row,'password')],['Ada Obi',550,'Bronze',false]);
  assert.equal((await owner('membership-rules',{silver:'100,000',gold:'200,000',platinum:'300,000',points:'1,000'})).code,200);
  assert.deepEqual([(await ada('membership')).tier,(await ada('membership')).points],['Silver',110000]);
  assert.equal((await ada('profile',{name:'Ada Obi-Eze',phone:'08031112222'})).phone,'2348031112222');
  assert.equal((await ada('membership')).profile.name,'Ada Obi-Eze');
});
