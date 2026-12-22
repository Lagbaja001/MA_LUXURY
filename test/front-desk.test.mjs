import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {planSheetUpdates} from '../dist/server/google-booking-sheet.mjs';
import {quoteBooking, shiftDate} from '../public/pricing.js';
import {rooms} from '../rooms.mjs';

test('walk-ins, the log book, working hours and paused staff', async t=>{
  const directory = await mkdtemp(join(tmpdir(),'luxury-desk-test-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const password = 'isolated-fixture-password', dbPath = join(directory,'desk.sqlite');
  Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:dbPath,OWNER_EMAIL:'owner@example.test',OWNER_PASSWORD:password,
    RESEND_API_KEY:'fixture',EMAIL_FROM:'Fixture <fixture@example.test>'});
  const mail = [];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(new URL(url).host,'api.resend.com');
    mail.push(JSON.parse(options.body));
    return Response.json({id:'fixture'});
  });
  const {fetchLocal} = await import('../local.mjs');
  const db = new DatabaseSync(dbPath);
  t.after(()=>db.close());
  const origin = 'http://localhost:4431';
  const client = () => {
    let cookie = '';
    return async (path,data)=>{
      const response = await fetchLocal(new Request(origin+'/api/'+path,data===undefined ? {headers:{Cookie:cookie}}
        : {method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(data)}));
      const set = response.headers.get('Set-Cookie');
      if (set) cookie = set.split(';')[0];
      return {...await response.json(),status:response.status};
    };
  };
  const join_ = async (email,role)=>{
    const invite = await owner('staff-invite',{email,role});
    const token = new URLSearchParams(new URL(invite.link).hash.slice(1)).get('token');
    const staff = client();
    assert.equal((await staff('staff-activate',{email,password,token})).status,200);
    return staff;
  };
  const owner = client(), visitor = client();
  assert.equal((await owner('login',{email:'owner@example.test',password})).status,200);
  const manager = await join_('manager@example.test','manager');
  const cleaner = await join_('cleaner@example.test','housekeeping');
  const {today} = await visitor('rooms');
  const day = count => shiftDate(today,count);
  const taken = async (room,date)=>(await visitor('availability?room='+room)).blocked.some(b=>b.arrival<=date && date<b.departure);
  mail.length = 0;

  // Only the owner and managers.
  const stay = {guestName:'Ada Obi',room:'westmont-max',arrival:today,departure:day(3),arrived:'yes'};
  assert.equal((await visitor('walk-in',stay)).status,401);
  assert.equal((await cleaner('walk-in',stay)).status,403);
  assert.equal((await cleaner('walk-in')).status,403);

  // A name, an apartment and dates are enough, and the customer's calendar shows them booked at once.
  assert.equal(await taken('westmont-max',day(1)),false);
  const ada = await manager('walk-in',stay);
  assert.equal(ada.status,201);
  assert.equal(ada.total,quoteBooking(rooms.find(r=>r.id==='westmont-max'),today,day(3)).totalKobo);
  for (const room of ['westmont-max','westmont','westmont-studio']) assert.equal(await taken(room,day(1)),true,room);
  assert.equal(await taken('derry',day(1)),false);
  assert.equal(mail.length,0);

  // A clash names the guest and leaves no stray account.
  const accounts = ()=>db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n;
  const before = accounts();
  const clash = await owner('walk-in',{...stay,guestName:'Tunde',room:'westmont',arrival:day(1),departure:day(2)});
  assert.equal(clash.status,409);
  assert.match(clash.error,/Westmont Max is taken by Ada Obi/);
  assert.equal(accounts(),before);

  // Nobody sees the stand-in address.
  for (const view of ['dashboard','finance','caution-fees']) assert.ok(!JSON.stringify(await owner(view)).includes('walk-in.invalid'),view);
  assert.ok(!JSON.stringify(await manager('walk-in')).includes('walk-in.invalid'));
  assert.equal((await owner('finance')).customers[0].walk_in_name,'Ada Obi');

  // An agreed price, part paid in cash, with the caution deposit; the receipt copy goes to MA Luxury only.
  const bola = await owner('walk-in',{guestName:'Bola',phone:'0803 123 4567',room:'derry',arrival:day(5),departure:day(7),
    total:'200000',paid:'150000',method:'cash',caution:'yes'});
  assert.deepEqual([bola.status,bola.total,bola.paid,bola.caution],[201,20000000,15000000,5000000]);
  assert.deepEqual(mail.map(m=>m.to).flat(),['maluxuryapartment@gmail.com']);
  assert.ok(!JSON.stringify(mail).includes('walk-in.invalid'));
  const payment = db.prepare('SELECT id,method FROM stay_transactions WHERE booking=?').get(bola.id);
  assert.equal(payment.method,'cash');
  const receipt = await owner('receipt-document?transaction='+payment.id);
  assert.equal(receipt.guestName,'Bola');
  // Guests see booking@ and info@ and reply to booking@; the Gmail inbox only gets the copy.
  assert.equal(mail[0].reply_to,'booking@maluxuryapartments.com');
  for (const body of [receipt.html,mail[0].html,mail[0].text]) {
    assert.ok(body.includes('booking@maluxuryapartments.com') && body.includes('info@maluxuryapartments.com') && !body.includes('gmail.com'));
  }
  assert.equal(receipt.whatsapp,'2348031234567');
  assert.equal((await owner('receipt-send',{transaction:payment.id})).status,409);
  assert.equal((await owner('walk-in',{...stay,room:'derry',arrival:day(20),departure:day(21),total:'1000',paid:'2000',method:'cash'})).status,400);

  // The same phone number is the same guest; a real email becomes an account the guest can claim.
  const again = await owner('walk-in',{guestName:'Bola',phone:'+2348031234567',room:'streamwood',arrival:day(5),departure:day(6)});
  assert.equal(again.account,bola.account);
  const bolaFinance = await owner('finance?customer='+bola.account);
  assert.equal(bolaFinance.bookings.length,2);
  for (const [id,net] of [[again.id,0],[bola.id,15_000_000]]) {
    const booking = bolaFinance.bookings.find(b=>b.id===id);
    assert.deepEqual([booking.walk_in,booking.net_kobo],[1,net]);
  }
  assert.deepEqual(bolaFinance.transactions.map(t=>[t.booking,t.kind,t.amount_kobo]),[[bola.id,'payment',15_000_000]]);
  const chi = await owner('walk-in',{guestName:'Chi',email:'Chi@example.test',room:'countryside-max',arrival:day(2),departure:day(4)});
  assert.equal(chi.status,201);
  const guest = client();
  assert.match((await guest('signup',{email:'chi@example.test',password})).error,/Forgot password/);
  mail.length = 0;
  await guest('password-forgot',{email:'chi@example.test'});
  const token = /token=([a-f0-9]{64})/.exec(JSON.stringify(mail))[1];
  assert.equal((await guest('password-reset',{token,password})).status,200);
  assert.equal((await guest('dashboard')).bookings[0].guest_name,'Chi');
  assert.equal((await owner('walk-in',{guestName:'X',email:'cleaner@example.test',room:'plydon-hills',arrival:today,departure:day(1)})).status,409);

  // Staying longer moves the calendar; a clash does not.
  assert.equal((await manager('booking-change',{id:ada.id,departure:day(6),total:'600000'})).status,200);
  assert.equal(await taken('westmont',day(5)),true);
  assert.equal((await owner('walk-in',{guestName:'Eno',room:'westmont',arrival:day(9),departure:day(10)})).status,201);
  assert.equal((await manager('booking-change',{id:ada.id,departure:day(10)})).status,409);
  assert.equal((await manager('booking-change',{id:ada.id,departure:day(9)})).status,200);

  // One saved by mistake can be cancelled, which frees the dates. Managers act on bookings made online too.
  assert.equal((await manager('booking-action',{id:ada.id,action:'cancel'})).status,200);
  assert.equal(await taken('westmont-max',day(1)),false);
  db.prepare("INSERT INTO bookings (id,account,room,arrival,departure,status) VALUES ('web',?,'plydon-hills',?,?,'confirmed')").run(chi.account,day(1),day(2));
  const chiFinance = await owner('finance?customer='+chi.account);
  assert.deepEqual(chiFinance.bookings.map(b=>[b.id,b.walk_in]),[[chi.id,1],['web',0]]);
  assert.equal((await cleaner('booking-action',{id:'web',action:'cancel'})).status,403);
  assert.equal((await manager('booking-action',{id:'web',action:'cancel'})).status,200);

  // Late entry: the guest arrived two days ago. Never after the stay is over.
  assert.equal((await owner('walk-in',{...stay,guestName:'Femi',arrival:day(-2),departure:day(1)})).status,201);
  assert.equal((await owner('walk-in',{...stay,room:'streamwood-studio',arrival:day(-3),departure:today})).status,400);
  assert.equal((await owner('walk-in',{...stay,room:'streamwood-studio',arrival:day(-40),departure:day(1)})).status,400);

  // Log book: staff see their own entries, the owner and managers see everything including actions.
  assert.equal((await cleaner('log-book',{kind:'incident',details:'Water leak under the sink',room:'derry'})).status,201);
  const own = await cleaner('log-book');
  assert.deepEqual(own.entries.map(e=>e.kind),['incident']);
  const log = (await manager('log-book')).entries;
  assert.ok(log.some(e=>e.kind==='activity' && e.details==='Booking cancelled · Ada Obi' && e.email==='manager@example.test'));
  assert.ok(log.some(e=>e.details==='Water leak under the sink'));
  assert.equal((await owner('dashboard')).incidents,1);
  assert.equal((await visitor('log-book')).status,401);
  assert.equal((await guest('log-book')).status,403);

  // Working hours.
  assert.equal((await cleaner('shifts',{action:'finish',note:'x'})).status,409);
  assert.equal((await cleaner('shifts',{action:'start'})).status,201);
  assert.equal((await cleaner('shifts',{action:'start'})).status,409);
  assert.equal((await cleaner('shifts',{action:'finish',note:'Cleaned Darien and the stairs'})).status,200);
  const [shift] = (await owner('shifts')).shifts;
  assert.equal(shift.note,'Cleaned Darien and the stairs');
  assert.ok(shift.ended_at);

  // Pausing signs staff out and keeps them out until the owner restores them.
  const {staff} = await owner('staff-directory');
  const id = staff.find(s=>s.email==='cleaner@example.test').id;
  assert.equal((await manager('staff-pause',{id,paused:true})).status,403);
  assert.equal((await owner('staff-pause',{id,paused:true})).status,200);
  assert.equal((await cleaner('cleaning')).status,401);
  assert.equal((await cleaner('login',{email:'cleaner@example.test',password})).status,403);
  assert.equal((await owner('staff-pause',{id,paused:false})).status,200);
  assert.equal((await cleaner('login',{email:'cleaner@example.test',password})).status,200);

  // An existing arrival is a valid checkout for an earlier manual stay, including a linked room.
  const incoming = await owner('walk-in',{guestName:'Incoming guest',room:'derry-max',arrival:day(50),departure:day(52)});
  assert.equal(incoming.status,201);
  const previousNight = {guestName:'Previous guest',room:'derry-studio',arrival:day(49),departure:day(50)};
  const overlap = await manager('walk-in',{...previousNight,departure:day(51)});
  assert.equal(overlap.status,409);
  assert.match(overlap.error,/Darien Max is taken by Incoming guest/);
  assert.equal((await manager('walk-in',previousNight)).status,201);
  const hold = (await owner('walk-in')).holds.find(item=>item.room==='derry-studio' && item.label==='Incoming guest');
  assert.equal(hold.departure,day(52));
  const turnoverDay = await owner('walk-in',{guestName:'Next guest',room:'derry-studio',arrival:day(52),departure:day(53)});
  assert.equal(turnoverDay.status,201);
  assert.equal((await manager('walk-in',{guestName:'Overlapping guest',room:'derry',arrival:day(51),departure:day(52)})).status,409);
});

test('a walk-in that is also typed in the Google Sheet does not stop the nightly sync', ()=>{
  const months = [{coverage:{rooms:['derry'],dates:['2030-01-02','2030-01-03']},issues:[],
    bookings:[{room:'derry',name:'Darien',guest:'Ada Obi',arrival:'2030-01-02',departure:'2030-01-04'}]}];
  const row = {id:'b1',room:'derry',arrival:'2030-01-02',departure:'2030-01-04',status:'checked_in',guest_name:'ada  obi',walk_in:1};
  const plan = rows => planSheetUpdates(months,rows,'2030-01-01',id=>[id]);
  assert.deepEqual([plan([row]).conflicts.length,plan([row]).additions.length],[0,0]);
  assert.equal(plan([{...row,guest_name:'Someone Else'}]).conflicts.length,2);
  assert.equal(plan([{...row,walk_in:0}]).conflicts.length,2);
});
