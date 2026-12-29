import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {quoteBooking, shiftDate} from '../public/pricing.js';
import {occupancy} from '../dist/server/operations.mjs';

const directory = await mkdtemp(join(tmpdir(),'luxury-operations-test-'));
const password = 'isolated-fixture-password', dbPath = join(directory,'operations.sqlite');
Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:dbPath,OWNER_EMAIL:'owner@example.test',OWNER_PASSWORD:password,CRON_SECRET:'fixture-cron',
  RESEND_API_KEY:'fixture',EMAIL_FROM:'Fixture <fixture@example.test>',IDENTITY_KEY:'a'.repeat(64)});
const mail = [];
let mailDown = false;
globalThis.fetch = async (url,options)=>{
  assert.equal(new URL(url).host,'api.resend.com');
  if (mailDown) return new Response('{"message":"down"}',{status:500});
  mail.push(JSON.parse(options.body));
  return Response.json({id:'fixture'});
};
const {fetchLocal} = await import('../local.mjs');
const db = new DatabaseSync(dbPath);
const origin = 'http://localhost:4441';
let address = 1;
const client = () => {
  let cookie = '';
  const ip = '10.0.0.'+address++;
  const send = async (path,data)=>{
    const form = data instanceof FormData;
    const response = await fetchLocal(new Request(origin+'/api/'+path,data===undefined ? {headers:{Cookie:cookie,'x-real-ip':ip}}
      : {method:'POST',headers:{Origin:origin,Cookie:cookie,'x-real-ip':ip,...(form ? {} : {'Content-Type':'application/json'})},body:form ? data : JSON.stringify(data)}));
    const set = response.headers.get('Set-Cookie');
    if (set) cookie = set.split(';')[0];
    return {...await response.json(),code:response.status};
  };
  return send;
};
const owner = client(), visitor = client();
test.after(async()=>{ db.close(); await rm(directory,{force:true,recursive:true}); });
assert.equal((await owner('login',{email:'owner@example.test',password})).code,200);
const join_ = async (email,role)=>{
  const invite = await owner('staff-invite',{email,role});
  const staff = client();
  await staff('staff-activate',{email,password,token:new URLSearchParams(new URL(invite.link).hash.slice(1)).get('token')});
  return staff;
};
const manager = await join_('manager@example.test','manager'), cleaner = await join_('cleaner@example.test','housekeeping');
const guest = client();
assert.equal((await guest('signup',{email:'guest@example.test',password})).code,200);
const {today} = await visitor('rooms');
const day = count=>shiftDate(today,count);
const apartment = async id=>(await visitor('rooms')).rooms.find(room=>room.id===id);
const taken = async (room,date)=>(await visitor('availability?room='+room)).blocked.some(b=>b.arrival<=date && date<b.departure);
const png = Uint8Array.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,0,0,0,0]);
const online = (room,arrival,departure,extra={})=>{
  const form = new FormData();
  for (const [key,value] of Object.entries({room,arrival,departure,bookedFor:'self',guestCount:'2',guestName:'Grace Guest',idType:'passport',idNumber:'',whatsappCountryCode:'+234',whatsapp:'8035550101',...extra})) form.set(key,value);
  form.set('identityDocument',new Blob([png],{type:'image/png'}),'id.png');
  return form;
};
const subjects = ()=>mail.map(m=>m.subject);

test('prices and offers change new quotes only, and can be planned ahead or removed',async()=>{
  const far = '2027-03-01';
  const before = quoteBooking(await apartment('derry'),far,shiftDate(far,2)).totalKobo;
  const booked = await owner('walk-in',{guestName:'Early Bird',room:'derry',arrival:far<day(80)?far:day(60),departure:shiftDate(far<day(80)?far:day(60),2)});
  for (const person of [manager,guest,visitor]) assert.ok([401,403].includes((await person('prices',{from:today,changes:[{room:'derry',season:'standard',rate:1000}]})).code));
  assert.equal((await owner('prices',{from:day(-1),changes:[{room:'derry',season:'standard',rate:1000}]})).code,400);
  assert.equal((await owner('prices',{from:today,changes:[{room:'derry',season:'standard',rate:1.5}]})).code,400);
  assert.equal((await owner('prices',{from:'2027-03-02',changes:[{room:'derry',season:'standard',rate:200000},{room:'derry',season:'december',rate:333000}]})).code,200);
  const changed = await apartment('derry');
  const night = value => quoteBooking(changed,value,shiftDate(value,1)).totalKobo;
  assert.equal(night('2027-03-01')*2,before);
  assert.equal(night('2027-03-02'),20000000);
  assert.equal(night('2027-12-20'),33300000);
  assert.equal((await owner('dashboard')).bookings.find(b=>b.id===booked.id).quoted_kobo,booked.total);
  assert.equal((await owner('prices')).scheduled.length,1);
  assert.equal((await owner('price-cancel',{room:'derry',from:'2027-03-02'})).code,200);
  assert.equal(quoteBooking(await apartment('derry'),far,shiftDate(far,2)).totalKobo,before);

  assert.equal((await owner('offers',{name:'March offer',percent:'20',room:'',from:'2027-03-05',to:'2027-03-06'})).code,201);
  const offered = await apartment('westmont'), plain = quoteBooking(offered,'2027-03-04','2027-03-05').totalKobo;
  const quote = quoteBooking(offered,'2027-03-04','2027-03-08');
  assert.deepEqual(quote.lines.map(line=>[line.label,line.nights,line.rateKobo]),[['Standard rate',1,plain],['March offer',2,plain*.8],['Standard rate',1,plain]]);
  // The server charges the offer price, not only the page.
  const walkIn = await owner('walk-in',{guestName:'Offer Guest',room:'westmont',arrival:'2027-03-05',departure:'2027-03-06'});
  assert.equal(walkIn.total,plain*.8);
  const [{id}] = (await owner('prices')).offers;
  assert.equal((await owner('offer-end',{id})).code,200);
  assert.equal(quoteBooking(await apartment('westmont'),'2027-03-05','2027-03-06').totalKobo,plain);
  for (const id of [booked.id,walkIn.id]) await owner('booking-action',{id,action:'cancel'});
});

let stay;
test('an online booking is confirmed by email once, can be moved, and the guest is told',async()=>{
  mail.length = 0;
  const request = await guest('bookings',online('westmont',day(3),day(5)));
  assert.equal(request.code,201);
  assert.equal((await owner('booking-change',{id:request.id,departure:day(6)})).code,404);   // not paid yet
  const due = (await owner('dashboard')).bookings.find(b=>b.id===request.id).quoted_kobo;
  assert.equal((await owner('stay-transaction',{booking:request.id,kind:'payment',amount:String(due/100),reference:'T-1',paidOn:today,method:'cash',completePayment:'yes'})).confirmed,true);
  stay = request.id;
  assert.equal(subjects().filter(s=>s==='Your booking is confirmed: Westmont').length,1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM booking_messages WHERE booking=? AND kind='confirmed'").get(stay).n,1);

  assert.equal((await cleaner('booking-change',{id:stay,departure:day(6)})).code,403);
  const other = await owner('walk-in',{guestName:'In The Way',room:'streamwood',arrival:day(4),departure:day(6)});
  const clash = await owner('booking-change',{id:stay,room:'streamwood',arrival:day(3),departure:day(5),total:'1000'});
  assert.equal(clash.code,409);
  assert.match(clash.error,/taken by In The Way/);
  const row = ()=>(await_(owner('dashboard'))).then(d=>d.bookings.find(b=>b.id===stay));
  const await_ = value=>value;
  assert.equal((await row()).quoted_kobo,due);   // a failed move changes nothing
  assert.equal((await owner('booking-change',{id:stay,room:'westmont-studio',arrival:day(8),departure:day(10)})).code,200);
  assert.equal((await owner('booking-change',{id:stay,room:'derry',arrival:day(1),departure:day(4),total:'500000',notify:'yes'})).emailed,'guest@example.test');
  assert.deepEqual([(await row()).room,(await row()).arrival,(await row()).departure,(await row()).quoted_kobo],['derry',day(1),day(4),50000000]);
  assert.equal(await taken('westmont-studio',day(9)),false);
  assert.equal(await taken('derry',day(2)),true);
  assert.equal(subjects().at(-1),'Your booking has changed: Darien');
  assert.equal((await owner('booking-change',{id:stay,departure:day(4),total:'500000'})).code,400);
  await owner('booking-action',{id:other.id,action:'cancel'});
});

test('moving a guest leaves the money alone unless they paid extra',async()=>{
  const money = id=>({...db.prepare("SELECT COUNT(*) AS n,COALESCE(SUM(amount_kobo),0) AS kobo FROM stay_transactions WHERE booking=? AND kind='payment'").get(id)});
  const price = id=>({...db.prepare('SELECT total_kobo AS total,priced_through AS through FROM booking_prices WHERE booking=?').get(id)});
  const made = await owner('walk-in',{guestName:'Moved Guest',room:'derry-studio',arrival:day(40),departure:day(42),total:'100000',paid:'100000',method:'cash'});
  assert.equal(made.code,201);
  const change = data=>owner('booking-change',{id:made.id,...data});
  // No: another apartment and another night, same price, no money, even if the page also sends a price.
  assert.equal((await change({extra:'no',room:'streamwood-studio',departure:day(43),total:'999999'})).code,200);
  assert.deepEqual([money(made.id),price(made.id)],[{n:1,kobo:10000000},{total:10000000,through:day(43)}]);
  assert.equal(await taken('derry-studio',day(40)),false);
  assert.equal(await taken('streamwood-studio',day(42)),true);
  // Yes: needs an amount and how it was paid. A refused or repeated change records nothing.
  assert.equal((await change({extra:'yes',room:'westmont-studio',departure:day(43),method:'cash'})).code,400);
  assert.equal((await change({extra:'yes',room:'westmont-studio',departure:day(43),extraPaid:'25000'})).code,400);
  assert.equal((await change({extra:'maybe',room:'westmont-studio',departure:day(43)})).code,400);
  const way = await owner('walk-in',{guestName:'Already Here',room:'plydon-hills',arrival:day(40),departure:day(43)});
  assert.equal((await change({extra:'yes',room:'plydon-hills',departure:day(43),extraPaid:'25000',method:'pos'})).code,409);
  assert.equal(money(made.id).n,1);
  const move = {extra:'yes',room:'westmont-studio',departure:day(43),extraPaid:'25000',method:'pos'};
  const twice = await Promise.all([change(move),change(move)]);
  assert.equal(twice.filter(result=>result.code===200).length,1);
  assert.deepEqual([money(made.id),price(made.id)],[{n:2,kobo:12500000},{total:12500000,through:day(43)}]);
  // Not yet: only the price changes, so the difference is left to pay.
  assert.equal((await change({extra:'later',departure:day(43)})).code,400);
  assert.equal((await change({extra:'later',departure:day(44),total:'160000'})).code,200);
  assert.deepEqual([money(made.id).kobo,price(made.id).total],[12500000,16000000]);
  const payment = {extra:'payment',departure:day(44),extraPaid:'10000',method:'cash',requestId:crypto.randomUUID()};
  const results = await Promise.all([change(payment),change(payment)]);
  assert.equal(results.filter(result=>result.alreadySaved).length,1);
  assert.deepEqual([money(made.id).kobo,price(made.id).total],[13500000,16000000]);
  assert.equal((await change({...payment,requestId:crypto.randomUUID(),extraPaid:'25001'})).code,409);
  for (const id of [made.id,way.id]) await owner('booking-action',{id,action:'cancel'});
});

test('a manager moves any guest and settles the money without the owner',async()=>{
  const kobo = id=>db.prepare("SELECT COALESCE(SUM(CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END),0) AS n FROM stay_transactions WHERE booking=?").get(id).n;
  const price = id=>db.prepare('SELECT total_kobo AS n FROM booking_prices WHERE booking=?').get(id).n;
  const roomMoney = id=>db.prepare('SELECT COALESCE(t.counted_room,b.room) AS room,SUM(t.amount_kobo) AS n FROM stay_transactions t JOIN bookings b ON b.id=t.booking WHERE b.id=? GROUP BY 1 ORDER BY 1').all(id).map(row=>[row.room,row.n/100]);
  const booked = await guest('bookings',online('derry',day(50),day(52)));
  const id = booked.id, due = price(id), change = (who,data)=>who('booking-change',{id,departure:day(52),...data});
  await owner('stay-transaction',{booking:id,kind:'payment',amount:String(due/100),reference:'MOVE-1',paidOn:today,method:'cash',completePayment:'yes'});
  const listed = (await manager('walk-in')).recent.find(b=>b.id===id);
  assert.deepEqual([listed.walk_in,listed.counted_rooms],[undefined,'derry']);
  // Extra paid: recorded at once, under the new apartment. What was paid before stays where the manager says.
  const moved = await change(manager,{room:'westmont',extra:'yes',extraPaid:'50000',method:'pos',money:'old'});
  assert.deepEqual([moved.code,moved.extra],[200,5000000]);
  assert.equal(await taken('westmont',day(51)),true);
  assert.deepEqual([kobo(id),price(id),roomMoney(id)],[due+5000000,due+5000000,[['derry',due/100],['westmont',50000]]]);
  // No extra, and all of it counts under the new apartment.
  assert.equal((await change(manager,{room:'streamwood',extra:'no',money:'new'})).code,200);
  assert.deepEqual([price(id),roomMoney(id)],[due+5000000,[['streamwood',due/100+50000]]]);
  // A new price is used at once too, and no money moves.
  assert.equal((await change(manager,{extra:'later',total:'950000'})).code,200);
  assert.deepEqual([price(id),kobo(id)],[95000000,due+5000000]);
  // The owner's own move works the same, and nothing is ever left waiting.
  assert.equal((await change(owner,{room:'derry',extra:'no',money:'old'})).code,200);
  assert.deepEqual(roomMoney(id),[['streamwood',due/100+50000]]);
  assert.equal((await owner('dashboard')).moves.length,0);
  // A move left waiting for the owner on the day approvals existed can still be answered, once.
  db.prepare("INSERT INTO booking_moves (id,booking,from_room,to_room,moved_by,created,extra_kobo,method,price_state) SELECT 'left',id,room,room,account,?,1000000,'cash','open' FROM bookings WHERE id=?").run(new Date().toISOString(),id);
  const answer = who=>who('booking-move-answer',{id:'left',part:'price',answer:'approve'});
  assert.equal((await answer(manager)).code,403);
  assert.deepEqual((await Promise.all([answer(owner),answer(owner)])).map(result=>result.code).sort(),[200,409]);
  assert.equal(kobo(id),due+6000000);
  // Cancelling gives back whatever was paid, the same as when the owner does it.
  const cancelled = await manager('booking-action',{id,action:'cancel'});
  assert.deepEqual([cancelled.code,cancelled.refunded,kobo(id)],[200,due+6000000,0]);
});

test('a manager checks online guests in and out and marks no-shows, and adds and removes repair blocks',async()=>{
  const account = db.prepare("SELECT id FROM accounts WHERE email='guest@example.test'").get().id;
  const add = (id,room,arrival,departure)=>db.prepare("INSERT INTO bookings (id,account,room,arrival,departure,status) VALUES (?,?,?,?,?,'confirmed')").run(id,account,room,arrival,departure);
  const act = (id,action,who=manager)=>who('booking-action',{id,action});
  const listed = async id=>(await manager('walk-in')).recent.find(b=>b.id===id);
  add('desk-late','countryside-max',today,day(2));
  assert.equal((await act('desk-late','no-show',cleaner)).code,403);
  assert.equal((await act('desk-late','no-show')).code,200);
  assert.ok((await listed('desk-late')).no_show_at);
  assert.equal((await act('desk-late','undo-no-show')).code,200);
  assert.equal((await act('desk-late','check-in')).code,200);
  assert.equal((await act('desk-late','check-out')).code,409);   // not before the checkout day
  db.prepare("UPDATE bookings SET arrival=?,departure=? WHERE id='desk-late'").run(day(-3),day(-1));
  assert.equal((await listed('desk-late')).status,'checked_in');   // overdue guests stay on the list
  assert.equal((await act('desk-late','check-out')).code,200);
  assert.equal(await listed('desk-late'),undefined);
  const paint = {room:'countryside-max',arrival:day(60),departure:day(61),reason:'Paint'};
  const blocks = async ()=>(await manager('room-status')).blocks.map(block=>[block.id,block.reason]);
  assert.equal((await cleaner('repair-blocks',paint)).code,403);
  const repair = await manager('repair-blocks',paint);
  assert.equal(repair.code,201);
  assert.deepEqual(await blocks(),[[repair.id,'Paint']]);
  assert.equal((await manager('repair-blocks',paint)).code,409);   // already blocked
  assert.equal((await act(repair.id,'remove-block',cleaner)).code,403);
  assert.equal((await act(repair.id,'remove-block')).code,200);
  assert.deepEqual(await blocks(),[]);
  const byOwner = await owner('repair-blocks',paint);
  assert.equal((await act(byOwner.id,'remove-block')).code,200);   // the owner's blocks too
  // Leave nothing behind for the tests that follow.
  for (const table of ['checkout_cleaning','log_book']) db.prepare(`DELETE FROM ${table} WHERE booking='desk-late'`).run();
  db.prepare("DELETE FROM bookings WHERE id='desk-late'").run();
});

test('guests arriving tomorrow get one reminder, and a failed one is tried again',async()=>{
  const cron = secret=>fetchLocal(new Request(origin+'/api/reminders/cron',{headers:{Authorization:'Bearer '+secret}}));
  assert.equal((await cron('wrong')).status,401);
  const early = new Date().getUTCHours()<7;
  mail.length = 0;
  db.prepare("DELETE FROM booking_messages WHERE kind='reminder'").run();
  mailDown = true;
  assert.equal((await (await cron('fixture-cron')).json()).sent,0);
  mailDown = false;
  assert.equal((await (await cron('fixture-cron')).json()).sent,early ? 0 : 1);
  assert.equal((await (await cron('fixture-cron')).json()).sent,0);
  if (!early) assert.deepEqual(mail.map(m=>[m.to[0],m.subject]),[['guest@example.test','Your stay at Darien starts tomorrow']]);
  if (!early) assert.equal(mail[0].reply_to,'booking@maluxuryapartments.com');
});

test('a no-show frees the dates and can be undone while they are free',async()=>{
  assert.equal((await owner('booking-action',{id:stay,action:'no-show'})).code,409);   // not before check-in day
  db.prepare('UPDATE bookings SET arrival=? WHERE id=?').run(today,stay);
  assert.equal((await owner('booking-action',{id:stay,action:'no-show'})).noShow,true);
  assert.equal(await taken('derry',day(2)),false);
  assert.ok((await guest('dashboard')).bookings.find(b=>b.id===stay).no_show_at);
  const other = await owner('walk-in',{guestName:'Took It',room:'derry-max',arrival:day(1),departure:day(2)});
  assert.equal((await owner('booking-action',{id:stay,action:'undo-no-show'})).code,409);
  await owner('booking-action',{id:other.id,action:'cancel'});
  assert.equal((await owner('booking-action',{id:stay,action:'undo-no-show'})).code,200);
  assert.equal(await taken('derry',day(2)),true);
  assert.equal((await owner('booking-action',{id:stay,action:'check-in'})).code,200);
});

test('guest requests go from the guest to a staff member and back',async()=>{
  mail.length = 0;
  const stranger = client();
  await stranger('signup',{email:'stranger@example.test',password});
  assert.equal((await stranger('guest-requests',{booking:stay,kind:'Taxi'})).code,403);
  const asked = await guest('guest-requests',{booking:stay,kind:'Taxi',details:'To the airport <b>',neededAt:day(1)+'T09:30'});
  assert.equal(asked.code,201);
  assert.ok(mail.some(m=>m.to[0]==='maluxuryapartment@gmail.com' && m.subject==='Taxi: Darien' && m.html.includes('&lt;b&gt;')));
  assert.equal((await owner('dashboard')).requests,1);
  assert.deepEqual((await cleaner('guest-requests')).requests,[]);
  assert.equal((await cleaner('guest-request-action',{id:asked.id,action:'done'})).code,404);
  const {staff} = await manager('guest-requests');
  const given = await manager('guest-request-action',{id:asked.id,action:'give',staff:staff.find(s=>s.email==='cleaner@example.test').id});
  assert.equal(given.emailed,true);
  assert.equal((await guest('guest-requests')).requests[0].given,true);
  assert.ok(!JSON.stringify(await guest('guest-requests')).includes('cleaner@example.test'));
  assert.equal((await cleaner('guest-request-action',{id:asked.id,action:'done'})).code,200);
  assert.equal((await guest('guest-requests')).requests[0].status,'done');
  assert.equal((await guest('guest-requests',{booking:stay,kind:'Something else'})).code,400);
});

test('incidents belong to the stay in that apartment, and the log covers sign-ins and online bookings',async()=>{
  await cleaner('log-book',{kind:'incident',details:'Broken glass',room:'derry-max'});
  await owner('log-book',{kind:'note',details:'Not about the guest',room:'derry',stay:'none'});
  const board = await owner('dashboard');
  assert.deepEqual(board.notes.map(note=>[note.booking,note.details]),[[stay,'Broken glass']]);
  const said = (await manager('log-book')).entries.map(entry=>entry.details);
  for (const text of ['Signed in','Online booking requested · Grace Guest','Marked as a no-show · Grace Guest','Request: Taxi · Grace Guest','Cleaning started']) {
    if (text!=='Cleaning started') assert.ok(said.includes(text),text);
  }
});

test('the room board follows the stay, the checkout and the clean',async()=>{
  const state = async id=>(await manager('room-status')).rooms.find(room=>room.id===id);
  assert.equal((await cleaner('room-status')).code,403);
  assert.deepEqual([(await state('derry')).state,(await state('derry')).guest],['occupied','Grace Guest']);
  assert.equal((await state('derry-max')).via,'Darien');
  assert.equal((await state('derry-studio')).state,'free');
  db.prepare('UPDATE bookings SET arrival=?,departure=? WHERE id=?').run(day(-1),today,stay);
  assert.equal((await owner('booking-action',{id:stay,action:'check-out'})).code,200);
  assert.deepEqual([(await state('derry')).state,(await state('derry')).cleaning],['dirty','waiting']);
  assert.equal((await owner('cleaning')).turnovers.length,1);
  assert.equal((await cleaner('room-ready',{booking:stay})).code,403);
  assert.equal((await manager('room-ready',{booking:stay})).code,200);
  assert.equal((await state('derry')).state,'free');
  assert.equal((await owner('cleaning')).turnovers.length,0);
  const repair = await owner('repair-blocks',{room:'streamwood',arrival:today,departure:day(2),reason:'New tap'});
  assert.deepEqual([(await state('streamwood')).state,(await state('streamwood-max')).state,(await state('streamwood')).reason],['repair','repair','New tap']);
  await owner('booking-action',{id:repair.id,action:'remove-block'});
});

test('a blocked phone or email stops online booking; a name alone only warns',async()=>{
  assert.equal((await manager('blocked-guests')).code,403);
  assert.equal((await owner('blocked-guests',{name:'Grace Guest',phone:'08035550101',reason:'Damage'})).code,201);
  assert.equal((await owner('blocked-guests',{name:'Other Name',phone:'+234 803 555 0101',reason:'Again'})).code,409);
  const stopped = await guest('bookings',online('westmont',day(20),day(21)));
  assert.equal(stopped.code,403);
  assert.ok(!/block/i.test(stopped.error));
  assert.equal((await guest('bookings',online('westmont',day(20),day(21),{whatsapp:'8035550199'}))).code,201);
  const flagged = (await owner('dashboard')).bookings.find(b=>b.arrival===day(20));
  assert.deepEqual([flagged.blocked.sure,flagged.blocked.reason],[false,'Damage']);
  const warned = await manager('walk-in',{guestName:'Anyone',phone:'0803 555 0101',room:'plydon-hills',arrival:today,departure:day(1)});
  assert.deepEqual([warned.code,warned.blocked],[409,true]);
  assert.equal((await manager('walk-in',{guestName:'Anyone',phone:'0803 555 0101',room:'plydon-hills',arrival:today,departure:day(1),allowBlocked:'yes'})).code,201);
  const [{id}] = (await owner('blocked-guests')).guests;
  assert.equal((await owner('blocked-guest-remove',{id})).code,200);
});

test('wrong passwords are limited for that connection only, and new guests confirm their email',async()=>{
  const attacker = client();
  for (let i=0;i<6;i++) assert.equal((await attacker('login',{email:'owner@example.test',password:'wrong-password-1'})).code,401);
  assert.equal((await attacker('login',{email:'owner@example.test',password})).code,429);
  assert.equal((await owner('login',{email:'owner@example.test',password})).code,200);   // the owner is not locked out

  mail.length = 0;
  const fresh = client();
  await fresh('signup',{email:'fresh@example.test',password});
  assert.equal((await fresh('dashboard')).confirmEmail,true);
  const token = /confirm#token=([a-f0-9]{64})/.exec(JSON.stringify(mail))[1];
  assert.equal((await visitor('email-confirm',{token:'0'.repeat(64)})).code,400);
  assert.equal((await visitor('email-confirm',{token})).email,'fresh@example.test');
  assert.equal((await fresh('dashboard')).confirmEmail,false);
  assert.equal((await fresh('email-confirm',{})).code,429);
  const eager = client();
  await eager('signup',{email:'eager@example.test',password});
  for (let i=0;i<3;i++) assert.equal((await eager('email-confirm',{})).code,200);
  assert.equal((await eager('email-confirm',{})).code,429);
});

test('work times are the owner’s to set',async()=>{
  assert.equal((await manager('work-times',{start:'08:00',end:'18:00'})).code,403);
  assert.equal((await owner('work-times',{start:'18:00',end:'08:00'})).code,400);
  assert.equal((await owner('work-times',{start:'08:00',end:'18:00'})).code,200);
  assert.deepEqual((await cleaner('shifts')).times,{start:'08:00',end:'18:00'});
  assert.deepEqual((await owner('shifts')).times,{start:'08:00',end:'18:00'});
});

test('occupancy counts units once, splits months and joins sheet nights into stays',async()=>{
  const list = [{id:'max',resources:['a','b']},{id:'two',resources:['a']},{id:'studio',resources:['b']}];
  const months = occupancy([
    {room:'max',arrival:'2030-01-30',departure:'2030-02-02',source:'website'},
    {room:'two',arrival:'2030-01-31',departure:'2030-02-01',source:'walk-in'},
    {room:'studio',arrival:'2030-02-10',departure:'2030-02-11',source:'sheet',guest_name:'Ada'},
    {room:'studio',arrival:'2030-02-11',departure:'2030-02-12',source:'sheet',guest_name:'ADA'},
    {room:'gone',arrival:'2030-02-11',departure:'2030-02-12',source:'website'}],list,'2030-01-01','2030-03-01');
  assert.deepEqual(months.map(m=>[m.month,m.used,m.capacity]),[['2030-01',4,62],['2030-02',4,56]]);
  assert.deepEqual(months[0].sources,{website:{bookings:1,nights:2},'walk-in':{bookings:1,nights:0}});
  assert.deepEqual(months[1].sources,{website:{bookings:0,nights:1},sheet:{bookings:1,nights:2}});
  assert.deepEqual(months.map(m=>m.starts),[{max:1,two:1},{studio:1}]);
  assert.equal((await manager('occupancy')).code,403);
});

test('the occupancy page counts nights stayed and money received since 1 July 2026',async()=>{
  const read = async () => { const {from,months} = await owner('occupancy'); assert.equal(from,'2026-07-01'); assert.equal(months[0].month,'2026-07'); assert.equal(months[0].days,31); return months; };
  const november = async () => (await read()).find(m=>m.month==='2026-11');
  const account = db.prepare("SELECT id FROM accounts WHERE email='guest@example.test'").get().id;
  const book = db.prepare("INSERT INTO bookings (id,account,room,arrival,departure,status,reason) VALUES (?,?,'plydon-hills',?,?,?,'')");
  book.run('occ-usual',account,'2026-10-30','2026-11-03','checked_out');      // two of its nights are in November
  book.run('occ-agreed',account,'2026-11-10','2026-11-14','checked_out');
  book.run('occ-cancelled',account,'2026-11-20','2026-11-22','cancelled');
  const pay = db.prepare("INSERT INTO stay_transactions (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created) VALUES (?,?,?,?,?,?,?,?)");
  pay.run('occ-pay','occ-agreed','payment',16000000,'2026-11-09','OCC-PAY',account,'2026-11-09');
  pay.run('occ-back','occ-agreed','refund',1000000,'2026-11-15','OCC-BACK',account,'2026-11-15');
  db.prepare("INSERT INTO marketplace_calendar (id,room,arrival,departure,state) VALUES (?,'plydon-hills','2026-11-24','2026-11-27','confirmed')").run('a'.repeat(24));
  db.prepare("INSERT INTO imported_booking_holds (id,room,arrival,departure,guest_name,imported_at) VALUES ('sheet-plydon-hills-2026-11-28','plydon-hills','2026-11-28','2026-11-29','Sheet Guest','2026-12-01')").run();
  const month = await november();
  assert.equal(month.rooms['plydon-hills'],7);
  assert.equal(month.money['plydon-hills'],15000000);        // what was paid, less the refund
  assert.equal(month.starts['plydon-hills'],2);
  assert.ok(!month.sources['make-it-sell']);
  // Records from the workbook take over up to the last day they cover.
  db.prepare("INSERT INTO income_records (id,room,received_on,amount_kobo) VALUES ('sheet-0','plydon-hills','2026-11-10',5000000)").run();
  db.prepare("INSERT INTO business_settings (name,value) VALUES ('income_records_to','2026-11-12')").run();
  assert.equal((await november()).money['plydon-hills'],5000000-1000000);
  db.prepare("DELETE FROM business_settings WHERE name='income_records_to'").run();
  db.prepare('DELETE FROM income_records').run();
  const before = JSON.stringify(await read());
  assert.equal((await owner('walk-in',{guestName:'Later Guest',room:'plydon-hills',arrival:day(40),departure:day(42)})).code,201);
  assert.equal(JSON.stringify(await read()),before);       // nights not stayed yet don't count
});

test('cancelling a paid booking records its refund; a no-show keeps the money; Finances adds up everything',async()=>{
  const account = db.prepare("SELECT id FROM accounts WHERE email='guest@example.test'").get().id;
  const book = db.prepare("INSERT INTO bookings (id,account,room,arrival,departure,status,reason,no_show_at) VALUES (?,?,'derry-studio',?,?,?,'',?)");
  const pay = db.prepare("INSERT INTO stay_transactions (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created) VALUES (?,?,?,?,?,?,?,?)");
  const totals = async () => {
    const finance = await owner('finance?from=2026-11-01&to='+today);
    const occupancy = await owner('occupancy');
    return {spent:finance.customers.find(c=>c.id===account).net_kobo, moneyIn:finance.allTime.in,
      money:occupancy.months.find(m=>m.month==='2026-11').money['derry-studio'] ?? 0};
  };
  const before = await totals();
  book.run('cancel-paid',account,day(30),day(32),'confirmed',null);
  pay.run('cancel-pay','cancel-paid','payment',12000000,'2026-11-20','CANCEL-PAY',account,'2026-11-20');
  assert.equal((await totals()).spent-before.spent,12000000);
  const cancelled = await owner('booking-action',{id:'cancel-paid',action:'cancel'});
  assert.deepEqual([cancelled.status,cancelled.refunded],['cancelled',12000000]);
  assert.deepEqual(db.prepare("SELECT kind,amount_kobo,reference FROM stay_transactions WHERE booking='cancel-paid' AND kind='refund'").all().map(r=>({...r})),
    [{kind:'refund',amount_kobo:12000000,reference:'CANCELLED-cancel-paid'}]);
  const after = await totals();
  assert.ok(!(await owner('finance')).toWhatsapp.some(t=>t.id==='cancel-pay'));   // no receipt to send for it
  assert.deepEqual([after.spent,after.money,after.moneyIn],[before.spent,before.money,before.moneyIn]);
  // A guest who never came keeps paying: the money counts.
  book.run('no-show-paid',account,'2026-11-18','2026-11-19','cancelled','2026-11-18T12:00:00Z');
  pay.run('no-show-pay','no-show-paid','payment',5000000,'2026-11-20','NO-SHOW-PAY',account,'2026-11-20');
  const kept = await totals();
  assert.deepEqual([kept.spent-before.spent,kept.money-before.money,kept.moneyIn-before.moneyIn],[5000000,5000000,5000000]);
  // Money from the records workbook and spending are in the Finances totals and its days.
  db.prepare("INSERT INTO income_records (id,room,received_on,amount_kobo) VALUES ('sheet-fin','westmont','2026-07-05',40000000)").run();
  db.prepare("INSERT INTO expenses (id,spent_on,details,category,amount_kobo,source,created) VALUES ('sheet-fin','2026-07-06','Diesel','Diesel',10000000,'sheet','x')").run();
  db.prepare("INSERT OR REPLACE INTO business_settings (name,value) VALUES ('income_records_to','2026-07-31')").run();
  const finance = await owner('finance?from=2026-07-01&to=2026-07-31');
  assert.equal(finance.moneyFrom,'2026-07-01');
  assert.deepEqual(finance.moneyDays.map(d=>[d.day,d.in_kobo,d.spent_kobo]),[['2026-07-06',0,10000000],['2026-07-05',40000000,0]]);
  assert.equal(finance.allTime.out,10000000);
  assert.equal(finance.allTime.in-kept.moneyIn,40000000);
  db.prepare("DELETE FROM business_settings WHERE name='income_records_to'").run();
});

test('security sees today’s and tomorrow’s guests, where they stay, and their ID; others don’t',async()=>{
  const security = await join_('gate@example.test','security');
  const nin = '12345678901';
  const request = await guest('bookings',online('westmont-studio',day(1),day(3),{idType:'nin',idNumber:nin,guestName:'Gate Guest'}));
  assert.equal(request.code,201,JSON.stringify(request));
  const due = (await owner('dashboard')).bookings.find(b=>b.id===request.id).quoted_kobo;
  await owner('stay-transaction',{booking:request.id,kind:'payment',amount:String(due/100),reference:'GATE-1',paidOn:today,method:'cash',completePayment:'yes'});
  const far = await owner('walk-in',{guestName:'Far Guest',room:'plydon-hills',arrival:day(20),departure:day(22)});

  assert.equal((await cleaner('gate')).code,403);
  const {guests} = await security('gate');
  const mine = guests.find(g=>g.id===request.id);
  assert.deepEqual([mine.guest_name,mine.roomName ?? mine.room,mine.id_type],['Gate Guest','westmont-studio','nin']);
  assert.ok(!guests.some(g=>g.id===far.id));            // not due yet
  assert.equal((await security(`booking-id?view=number&booking=${request.id}`)).number,nin);
  assert.equal((await cleaner(`booking-id?view=number&booking=${request.id}`)).code,403);
  assert.equal((await security(`booking-id?view=number&booking=${far.id}`)).code,403);
  assert.equal((await security('booking-id',{booking:request.id})).code,403);   // only the owner removes IDs
  assert.ok((await owner('log-book')).entries.some(e=>e.details.startsWith('Checked the guest’s ID number') && e.email==='gate@example.test'));
});

test('live calendar counts physical units and releases nights on checkout across channels', async()=>{
  const start=day(400), end=day(402);
  const path='live-calendar?from='+start;
  assert.equal((await visitor(path)).code,401);
  for (const account of [guest,cleaner]) assert.equal((await account(path)).code,403);
  assert.equal((await owner('live-calendar?from=invalid')).code,400);
  db.prepare("INSERT INTO marketplace_calendar VALUES ('live-max','streamwood-max',?,?,NULL,'confirmed')").run(start,end);
  db.prepare("INSERT INTO marketplace_calendar VALUES ('live-held','westmont-studio',?,?,?,'held')").run(start,end,day(2));
  db.prepare("INSERT INTO marketplace_calendar VALUES ('live-expired','westmont',?,?,?,'held')").run(start,end,day(-1));
  db.prepare("INSERT INTO imported_booking_holds VALUES ('live-hold','derry',?,?,'Example',?)").run(start,end,today);
  const onlineGuest=db.prepare("SELECT id FROM accounts WHERE email='guest@example.test'").get().id;
  const add=db.prepare('INSERT INTO bookings (id,account,room,arrival,departure,status) VALUES (?,?,?,?,?,?)');
  add.run('live-block',onlineGuest,'plydon-hills',start,end,'blocked');
  add.run('live-online',onlineGuest,'countryside-max',start,end,'confirmed');
  add.run('live-desk',onlineGuest,'derry-studio',start,end,'confirmed');
  db.prepare("INSERT INTO walk_in_bookings(booking,guest_name,phone,recorded_by,created) VALUES ('live-desk','Example','123',?,?)").run(onlineGuest,today);
  const view=await manager(path);
  assert.equal(view.code,200);
  assert.equal(view.days.length,14);
  assert.equal(view.units.filter(u=>!u.partner).length,8);
  assert.ok(!view.units.some(u=>u.room==='test-apartment'));
  const cell=(id,night=0)=>view.days[night].cells[view.units.findIndex(u=>u.room===id)];
  for (const [room,source] of Object.entries({streamwood:'marketplace','streamwood-studio':'marketplace',derry:'sheet',
    'derry-studio':'desk','countryside-max':'website','plydon-hills':'repair'})) assert.equal(cell(room).events[0].source,source);
  assert.equal(cell('westmont').state,'free');
  assert.equal(cell('westmont-studio').state,'held');
  assert.deepEqual(view.days[0].counts,{free:1,occupied:5,held:1,blocked:1,conflict:0});
  assert.equal(view.days[0].bookings,4);
  assert.equal(view.days[2].counts.free,8);
  db.exec("UPDATE marketplace_calendar SET state='released' WHERE id='live-max'");
  assert.equal((await owner(path)).days[0].counts.free,3);
});

test('a held extension applies the full-stay discount and reverts the date and amount on expiry', async()=>{
  const account=db.prepare("SELECT id FROM accounts WHERE email='guest@example.test'").get().id;
  const room=await apartment('streamwood-studio');
  const id='held-extension';
  const original=quoteBooking(room,today,day(7)).totalKobo;
  const extended=quoteBooking(room,today,day(8)).totalKobo;
  db.prepare("INSERT INTO bookings(id,account,room,arrival,departure,status) VALUES (?,?,?,?,?,'checked_in')")
    .run(id,account,room.id,today,day(7));
  db.prepare('INSERT INTO booking_prices(booking,total_kobo,priced_through) VALUES (?,?,?)').run(id,original,day(7));
  db.prepare("INSERT INTO stay_transactions(id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created) VALUES ('ext-pay',?,'payment',?,?,'ext-pay',?,?)")
    .run(id,original,today,account,today);
  const extension=await guest('extend',{id,room:room.id,departure:day(8)});
  assert.equal(extension.code,200,extension.error);
  assert.equal(extension.due,extended-original);
  const calendar=await owner('live-calendar');
  const index=calendar.units.findIndex(u=>u.room===room.id);
  assert.equal(calendar.days[7].cells[index].state,'held');
  assert.equal(calendar.days[7].cells[index].events[0].extension,true);
  assert.equal((await guest('extend',{id,room:room.id,departure:day(9)})).code,409);
  db.prepare('UPDATE stay_extensions SET hold_until=? WHERE booking=?').run(day(-1),id);
  await owner('live-calendar');
  const saved=db.prepare('SELECT total_kobo,departure,priced_through FROM booking_prices JOIN bookings ON id=booking WHERE id=?').get(id);
  assert.deepEqual({...saved},{total_kobo:original,departure:day(7),priced_through:day(7)});
});

test('a cheaper 32nd night leaves a credit without charging or issuing an automatic refund', async t=>{
  // A December stay with a cheaper January extension crosses the 10% threshold.
  const year=Number(today.slice(0,4))+4;
  const starts=year+'-12-16', checkout=(year+1)+'-01-16', later=(year+1)+'-01-17';
  const account=db.prepare("SELECT id FROM accounts WHERE email='guest@example.test'").get().id;
  const room=await apartment('derry-max');
  const before=quoteBooking(room,starts,checkout).totalKobo, after=quoteBooking(room,starts,later).totalKobo;
  assert.ok(after<before);
  const id='winter-credit';
  db.prepare("INSERT INTO bookings(id,account,room,arrival,departure,status) VALUES (?,?,?,?,?,'checked_in')").run(id,account,room.id,starts,checkout);
  db.prepare('INSERT INTO booking_prices(booking,total_kobo,priced_through) VALUES (?,?,?)').run(id,before,checkout);
  db.prepare("INSERT INTO stay_transactions(id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created) VALUES ('winter-pay',?,'payment',?,?,'winter-pay',?,?)")
    .run(id,before,starts,account,starts);
  db.prepare('UPDATE sessions SET expires=? WHERE account=?').run(Date.parse(later),account);
  t.mock.timers.enable({apis:['Date'],now:Date.parse(starts+'T13:00Z')});
  const extension=await guest('extend',{id,room:room.id,departure:later});
  assert.equal(extension.code,200,extension.error);
  assert.equal(extension.credit,before-after);
  assert.equal(extension.due,0);
  assert.equal(db.prepare("SELECT count(*) AS n FROM stay_transactions WHERE booking=?").get(id).n,1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM stay_extensions WHERE booking=?").get(id).n,0);
});
