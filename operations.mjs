// Running the property: prices and offers, blocked guests, guest requests, room status, work times and occupancy.
import {shiftDate} from './pricing.js';
import {recordsFrom} from './booking-history.mjs';
import {spendingCategories} from './spending.mjs';
import {canRunDesk, record, recordBooking, together} from './front-desk.mjs';
import {keptMoney} from './membership.mjs';

const rows = async statement => (await statement.all()).results;
const clean = value => String(value ?? '').trim().replace(/\s+/g,' ').toLowerCase();

/* ── Prices ── */
/** Adds the prices and offers saved in the admin to rooms that have a price. */
export async function withPrices(stmt, rooms) {
  if (!rooms.some(room=>room.rates)) return rooms;
  const [prices,offers] = await Promise.all([rows(stmt('SELECT room,season,from_date,rate FROM room_prices')),
    rows(stmt('SELECT name,percent,room,from_date,to_date FROM room_offers WHERE ended_at IS NULL'))]);
  return rooms.map(room=>{
    if (!room.rates) return room;
    const own = prices.filter(price=>price.room===room.id);
    const standard = new Map(room.rates.standard.map(entry=>[entry.from,entry.rate]));
    for (const price of own) if (price.season==='standard') standard.set(price.from_date,price.rate);
    return {...room, rates:{
      standard:[...standard].map(([from,rate])=>({from,rate})).sort((a,b)=>a.from<b.from ? -1 : 1),
      december:own.find(price=>price.season==='december')?.rate ?? room.rates.december,
      offers:offers.filter(offer=>offer.room===room.id || (!offer.room && !room.unlisted))
        .map(offer=>({name:offer.name,percent:offer.percent,from:offer.from_date,to:offer.to_date}))
    }};
  });
}

/* ── Blocked guests ── */
const blockedList = stmt => rows(stmt('SELECT id,name,phone,email,reason,created FROM blocked_guests WHERE removed_at IS NULL ORDER BY created DESC'));
/** A phone number or email is a sure match. A name alone may be someone else with the same name. */
const matchBlocked = (list,{name,phone,email}) => {
  const sure = list.find(entry=>(entry.phone && entry.phone===phone) || (entry.email && entry.email===clean(email)));
  const found = sure ?? list.find(entry=>clean(entry.name)===clean(name));
  return found ? {id:found.id,name:found.name,reason:found.reason,sure:Boolean(sure)} : null;
};
export const findBlocked = async (stmt,guest) => matchBlocked(await blockedList(stmt),guest);
export async function flagBlocked(stmt, bookings) {
  const [list,found] = await Promise.all([blockedList(stmt),bookings]);
  return list.length ? found.map(b=>b.status==='blocked' ? b : {...b,blocked:matchBlocked(list,{name:b.guest_name,phone:b.phone ?? b.whatsapp,email:b.email})}) : found;
}

/* ── Occupancy ── */
/**
 * Money received for each apartment and month: the owner's records up to the last day they cover,
 * then the stay payments recorded on the website (less refunds) after that day.
 */
export const moneyReceived = (all, from) => all(`SELECT room,month,SUM(kobo) AS kobo FROM (
    SELECT room,substr(received_on,1,7) AS month,amount_kobo AS kobo FROM income_records WHERE received_on>=?
    UNION ALL
    SELECT COALESCE(t.counted_room,b.room),substr(t.paid_on,1,7),CASE WHEN t.kind='payment' THEN t.amount_kobo ELSE -t.amount_kobo END FROM stay_transactions t JOIN bookings b ON b.id=t.booking
      WHERE ${keptMoney} AND t.paid_on>=? AND t.paid_on>COALESCE((SELECT value FROM business_settings WHERE name='income_records_to'),'')
  ) GROUP BY room,month`,from,from);
export const recordsTo = async all => (await all("SELECT value FROM business_settings WHERE name='income_records_to'"))[0]?.value ?? null;
// The booking calendar uses half-open nights. A Max occupies two rows but
// is one reservation. Keep the ledger and historic occupancy report separate.
export function physicalCalendar(rooms, reservations, from, today) {
  const physical = rooms.filter(room=>!room.unlisted && !room.retired);
  const resources = room=>room.partner ? [room.id] : room.resources;
  const units = physical.filter(r=>resources(r).length===1).map(r=>({
    id:resources(r)[0], room:r.id, name:r.name, partner:!!r.partner,
    listed:!r.partner || r.published
  }));
  const layouts = new Map(physical.map(r=>[r.id,r]));
  const byUnit = new Map(units.map(u=>[u.id,[]]));
  for (const r of reservations) {
    const layout=layouts.get(r.room);
    if (!layout) continue;
    for (const id of resources(layout)) byUnit.get(id)?.push({...r,layout:layout.name});
  }
  function night(day) {
    const counts={free:0,occupied:0,held:0,blocked:0,conflict:0};
    const booked=new Set();
    const cells=units.map(unit=>{
      const entries=byUnit.get(unit.id).filter(r=>r.arrival<=day && day<r.departure);
      const events=entries.map(({extension_from,extension_until,...r})=>
        extension_from && day>=extension_from ? {...r,status:'pending',until:extension_until,extension:true} : r);
      const first=events[0];
      const state=events.length>1 ? 'conflict' : !first ? (unit.listed?'free':'blocked')
        : first.status==='pending' ? 'held' : first.status==='blocked' && first.source!=='sheet' ? 'blocked' : 'occupied';
      if (!unit.partner) {
        counts[state]++;
        if (state==='occupied') booked.add(first.room);
      }
      return {state,events};
    });
    return {day,counts,cells,bookings:booked.size};
  }
  const days=Array.from({length:14},(_,i)=>night(shiftDate(from,i)));
  const tonight=from===today ? days[0] : night(today);
  return {today,units,days,tonight:tonight.counts,bookingsTonight:tonight.bookings};
}

/** Nights used in each month. A Max apartment uses two units, its two-bedroom apartment and its studio. */
export function occupancy(stays, rooms, from, to) {
  const unitsOf = new Map(rooms.map(room=>[room.id,room.resources]));
  const units = new Set(rooms.flatMap(room=>room.resources)).size;
  const months = new Map();
  const month = key => {
    if (!months.has(key)) months.set(key,{month:key,used:new Set(),rooms:{},starts:{},money:{},sources:{}});
    return months.get(key);
  };
  for (let day = from; day<to; day = shiftDate(day,1)) month(day.slice(0,7));
  const sheet = new Map();   // the booking sheet saves one row for each night: join them back into stays
  for (const stay of stays) {
    if (!unitsOf.has(stay.room)) continue;
    for (let night = stay.arrival<from ? from : stay.arrival; night<stay.departure && night<to; night = shiftDate(night,1)) {
      const entry = month(night.slice(0,7));
      if (unitsOf.get(stay.room).some(unit=>entry.used.has(unit+night))) continue;
      for (const unit of unitsOf.get(stay.room)) entry.used.add(unit+night);
      entry.rooms[stay.room] = (entry.rooms[stay.room] ?? 0)+1;
      const source = entry.sources[stay.source] ??= {bookings:0,nights:0};
      source.nights++;
    }
    const joined = stay.source==='sheet' && sheet.get(stay.room+'|'+clean(stay.guest_name))===stay.arrival;
    if (stay.source==='sheet') sheet.set(stay.room+'|'+clean(stay.guest_name),stay.departure);
    if (joined || stay.arrival<from || stay.arrival>=to) continue;
    const entry = month(stay.arrival.slice(0,7));
    (entry.sources[stay.source] ??= {bookings:0,nights:0}).bookings++;
    entry.starts[stay.room] = (entry.starts[stay.room] ?? 0)+1;
  }
  return [...months.values()].map(({used,...entry})=>{
    const days = new Date(Date.UTC(Number(entry.month.slice(0,4)),Number(entry.month.slice(5)),0)).getUTCDate();
    return {...entry,days,used:used.size,capacity:units*days};
  });
}

export const requestKinds = ['Towels and bedding','Toiletries','Extra cleaning','Taxi','Wake-up call','Something else'];
const time24 = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
export async function workTimes(stmt) {
  const saved = Object.fromEntries((await rows(stmt("SELECT name,value FROM business_settings WHERE name IN ('work_start','work_end')"))).map(row=>[row.name,row.value]));
  return {start:saved.work_start ?? null, end:saved.work_end ?? null};
}

/** Answers these routes, or returns null so the caller carries on. */
export async function operations(ctx) {
  const {path, get, data, url, user, env, stmt, all, json, fail, today, date, requiredText, emailAddress, phoneNumber,
    rooms, operationalRooms, conflictingRooms, placeholders, occupying, requestMail} = ctx;
  const now = () => new Date().toISOString();
  const ownerOnly = () => { if (user.role!=='owner') fail('Owner access required.',403); };
  const deskOnly = () => { if (!canRunDesk(user)) fail('Owner or manager access required.',403); };
  const roomName = id => rooms.find(room=>room.id===id)?.name ?? id;
  const naira = value => '₦'+value.toLocaleString('en-US');

  if (path==='/api/prices') {
    ownerOnly();
    const day = today();
    if (get) return json(await together({today:day,
      scheduled:all("SELECT room,season,from_date,rate FROM room_prices WHERE season='standard' AND from_date>? ORDER BY from_date,room",day),
      offers:all('SELECT id,name,percent,room,from_date,to_date FROM room_offers WHERE ended_at IS NULL AND to_date>=? ORDER BY from_date',day)}));
    date(data.from);
    if (data.from<day || data.from>shiftDate(day,400)) fail('Choose a start date from today to about a year ahead.');
    if (!Array.isArray(data.changes) || !data.changes.length || data.changes.length>40) fail('Change at least one price.');
    const changes = data.changes.map(change=>{
      const room = rooms.find(room=>room.id===change?.room);
      if (!room || !['standard','december'].includes(change.season)) fail('Choose an apartment from the list.');
      if (!Number.isInteger(change.rate) || change.rate<100 || change.rate>50_000_000) fail(`Check the price for ${room.name}.`);
      return {...change,name:room.name};
    });
    await env.DB.batch(changes.map(({room,season,rate})=>stmt(`INSERT INTO room_prices (room,season,from_date,rate,created_by,created) VALUES (?,?,?,?,?,?)
      ON CONFLICT(room,season,from_date) DO UPDATE SET rate=excluded.rate,created_by=excluded.created_by,created=excluded.created`,
      room,season,season==='december' ? '' : data.from,rate,user.id,now())));
    for (const {room,season,rate} of changes) await record(stmt,user,season==='december' ? `December price set to ${naira(rate)}` : `Normal price set to ${naira(rate)} from ${data.from}`,{room});
    return json({saved:changes.length});
  }
  if (!get && path==='/api/price-cancel') {
    ownerOnly();
    const result = await stmt("DELETE FROM room_prices WHERE room=? AND season='standard' AND from_date=? AND from_date>?",String(data.room),String(data.from),today()).run();
    if (!result.meta.changes) fail('This price change has already started.',409);
    await record(stmt,user,`Price change for ${data.from} removed`,{room:String(data.room)});
    return json({});
  }
  if (!get && path==='/api/offers') {
    ownerOnly();
    const name = requiredText(data.name,'a name for the offer',40);
    const percent = Number(data.percent);
    if (!Number.isInteger(percent) || percent<1 || percent>90) fail('Enter a discount from 1 to 90 percent.');
    date(data.from); date(data.to);
    if (data.from<today()) fail('The first night must be today or later.');
    if (data.to<data.from) fail('The last night must be on or after the first night.');
    const room = data.room ? rooms.find(room=>room.id===data.room) ?? fail('Choose an apartment from the list.') : null;
    await stmt('INSERT INTO room_offers (id,name,percent,room,from_date,to_date,created_by,created) VALUES (?,?,?,?,?,?,?,?)',
      crypto.randomUUID(),name,percent,room?.id ?? '',data.from,data.to,user.id,now()).run();
    await record(stmt,user,`Offer added: ${name}, ${percent}% off, ${data.from} to ${data.to}`,{room:room?.id ?? null});
    return json({},201);
  }
  if (!get && path==='/api/offer-end') {
    ownerOnly();
    const offer = await stmt('SELECT name,room FROM room_offers WHERE id=? AND ended_at IS NULL',String(data.id)).first();
    if (!offer) fail('This offer has already ended.',409);
    await stmt('UPDATE room_offers SET ended_at=? WHERE id=?',now(),data.id).run();
    await record(stmt,user,`Offer ended: ${offer.name}`,{room:offer.room || null});
    return json({});
  }

  if (path==='/api/blocked-guests') {
    ownerOnly();
    if (get) return json({guests:await blockedList(stmt)});
    const name = requiredText(data.name,'the guest’s name',120), reason = requiredText(data.reason,'a reason',300);
    const phone = String(data.phone ?? '').trim() ? phoneNumber(data.phone) ?? fail('Check the phone number. For a number outside Nigeria, start with + and the country code.') : null;
    const email = String(data.email ?? '').trim() ? emailAddress(data.email) : null;
    const known = (await blockedList(stmt)).find(entry=>(phone && entry.phone===phone) || (email && entry.email===email));
    if (known) fail(`${known.name} is already blocked with this ${phone && known.phone===phone ? 'phone number' : 'email'}.`,409);
    await stmt('INSERT INTO blocked_guests (id,name,phone,email,reason,created_by,created) VALUES (?,?,?,?,?,?,?)',crypto.randomUUID(),name,phone,email,reason,user.id,now()).run();
    await record(stmt,user,`Blocked ${name}: ${reason}`);
    return json({},201);
  }
  if (!get && path==='/api/blocked-guest-remove') {
    ownerOnly();
    const guest = await stmt('SELECT name FROM blocked_guests WHERE id=? AND removed_at IS NULL',String(data.id)).first();
    if (!guest) fail('This guest is no longer blocked.',409);
    await stmt('UPDATE blocked_guests SET removed_at=? WHERE id=?',now(),data.id).run();
    await record(stmt,user,`Unblocked ${guest.name}`);
    return json({name:guest.name});
  }

  if (!get && path==='/api/work-times') {
    ownerOnly();
    if (!time24.test(data.start ?? '') || !time24.test(data.end ?? '') || data.start>=data.end) fail('Choose a closing time after the start time.');
    await env.DB.batch([['work_start',data.start],['work_end',data.end]].map(([name,value])=>
      stmt('INSERT INTO business_settings (name,value) VALUES (?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value',name,value)));
    await record(stmt,user,`Work time set to ${data.start} – ${data.end}`);
    return json({});
  }

  if (get && path==='/api/live-calendar') {
    deskOnly();
    const day=today(), from=url.searchParams.get('from') || day;
    date(from);
    if (from<day || from>shiftDate(day,730)) fail('Choose a date within the next two years.');
    // Read tonight and the visible fortnight in one snapshot. The shared view
    // already removes released and expired Make It Sell holds.
    const [rows, partners] = await Promise.all([all(`SELECT r.room,r.arrival,r.departure,r.status,
        CASE WHEN m.id IS NOT NULL THEN 'marketplace' WHEN h.id IS NOT NULL THEN 'sheet'
          WHEN r.status='blocked' THEN 'repair' WHEN w.booking IS NOT NULL THEN 'desk' ELSE 'website' END AS source,
        n.number,CASE WHEN r.status='pending' THEN COALESCE(m.expires_at,b.hold_until) END AS until,
        e.previous_departure AS extension_from,e.hold_until AS extension_until
      FROM calendar_reservations r
      LEFT JOIN bookings b ON b.id=r.id
      LEFT JOIN booking_numbers n ON n.booking=b.id
      LEFT JOIN walk_in_bookings w ON w.booking=b.id
      LEFT JOIN stay_extensions e ON e.booking=b.id
      LEFT JOIN imported_booking_holds h ON h.id=r.id
      LEFT JOIN marketplace_calendar m ON m.id=substr(r.id,length('marketplace-')+1) AND r.id LIKE 'marketplace-%'
      WHERE r.${occupying} AND ((r.arrival<? AND r.departure>?) OR (r.arrival<=? AND r.departure>?))
      ORDER BY r.room,r.arrival`,shiftDate(from,14),from,day,day),operationalRooms()]);
    return json(physicalCalendar([...rooms,...partners],rows,from,day));
  }

  if (path==='/api/occupancy') {
    ownerOnly();
    const day = today(), shown = rooms.filter(room=>!room.unlisted);
    // Only nights already stayed. Marketplace stays are paid for elsewhere, so the owner keeps them off this page.
    const stayed = all(`SELECT r.room,r.arrival,r.departure,h.guest_name,q.total_kobo,
        CASE WHEN h.id IS NOT NULL THEN 'sheet' WHEN w.booking IS NOT NULL THEN 'walk-in' ELSE 'website' END AS source
      FROM calendar_reservations r LEFT JOIN imported_booking_holds h ON h.id=r.id LEFT JOIN walk_in_bookings w ON w.booking=r.id
      LEFT JOIN booking_prices q ON q.booking=r.id
      WHERE (r.status IN ('confirmed','checked_in','checked_out') OR h.id IS NOT NULL) AND r.id NOT LIKE 'marketplace-%' AND r.departure>? AND r.arrival<?
      ORDER BY r.room,r.arrival`,recordsFrom,day);
    const [stays,money,to,partners] = await Promise.all([stayed,moneyReceived(all,recordsFrom),recordsTo(all),operationalRooms()]);
    const months = occupancy(stays,shown,recordsFrom,day), ids = new Set(shown.map(room=>room.id));
    for (const row of money) {
      const entry = months.find(item=>item.month===row.month);
      if (entry && ids.has(row.room)) entry.money[row.room] = (entry.money[row.room] ?? 0)+row.kobo;
    }
    return json({today:day,from:recordsFrom,recordsTo:to,months,partners:partners.length>0});
  }

  if (path==='/api/spending') {
    ownerOnly();
    if (get) {
      const [expenses,money,to] = await Promise.all([
        all('SELECT id,spent_on,details,category,amount_kobo,source FROM expenses WHERE spent_on>=? ORDER BY spent_on DESC,created DESC',recordsFrom),
        moneyReceived(all,recordsFrom),recordsTo(all)]);
      const income = {};
      for (const row of money) if (rooms.some(room=>room.id===row.room && !room.unlisted)) income[row.month] = (income[row.month] ?? 0)+row.kobo;
      return json({today:today(),from:recordsFrom,recordsTo:to,categories:[...new Set([...spendingCategories,...expenses.map(e=>e.category)])],expenses,income});
    }
    const category = String(data.category ?? '');
    const known = async () => spendingCategories.includes(category) || Boolean(await stmt('SELECT 1 AS ok FROM expenses WHERE category=? LIMIT 1',category).first());
    if (data.action==='add') {
      date(data.spentOn);
      if (data.spentOn<recordsFrom || data.spentOn>today()) fail('Choose a date from 1 July 2026 to today.');
      if (!await known()) fail('Choose a category.');
      const details = requiredText(data.details,'what the money was for',200);
      const amount = Math.round(Number(String(data.amount ?? '').replace(/[₦,\s]/g,''))*100);
      if (!Number.isSafeInteger(amount) || amount<1 || amount>100_000_000_000) fail('Enter the amount spent.');
      await stmt("INSERT INTO expenses (id,spent_on,details,category,amount_kobo,source,created_by,created) VALUES (?,?,?,?,?,'manual',?,?)",
        crypto.randomUUID(),data.spentOn,details,category,amount,user.id,now()).run();
      await record(stmt,user,`Spending added: ${details}, ${naira(amount/100)} (${category})`);
      return json({},201);
    }
    const entry = await stmt('SELECT id,details,amount_kobo FROM expenses WHERE id=?',String(data.id)).first();
    if (!entry) fail('This spending was already removed.',404);
    if (data.action==='category') {
      if (!await known()) fail('Choose a category.');
      await stmt('UPDATE expenses SET category=? WHERE id=?',category,entry.id).run();
      return json({category});
    }
    if (data.action==='delete') {
      await stmt('DELETE FROM expenses WHERE id=?',entry.id).run();
      await record(stmt,user,`Spending removed: ${entry.details}, ${naira(entry.amount_kobo/100)}`);
      return json({});
    }
    fail('Choose what to do.');
  }

  if (get && path==='/api/room-status') {
    deskOnly();
    const day = today();
    const read = [all(`SELECT r.id,r.room,r.arrival,r.departure,r.status,h.id IS NOT NULL AS sheet,b.reason,COALESCE(i.guest_name,w.guest_name,h.guest_name) AS guest
      FROM calendar_reservations r LEFT JOIN bookings b ON b.id=r.id LEFT JOIN booking_identity i ON i.booking=r.id
      LEFT JOIN walk_in_bookings w ON w.booking=r.id LEFT JOIN imported_booking_holds h ON h.id=r.id
      WHERE r.${occupying} AND (r.departure>=? OR r.status='checked_in') ORDER BY r.arrival`,day),
    // The last checkout in each apartment still needs a clean, unless someone has stayed there since.
    all(`SELECT t.booking,b.room,b.departure,c.id AS assignment,c.status,c.outcome,a.email AS staff,d.status AS report
      FROM checkout_cleaning t JOIN bookings b ON b.id=t.booking LEFT JOIN cleaning_assignments c ON c.turnover=t.booking AND c.status<>'cancelled'
      LEFT JOIN accounts a ON a.id=c.staff LEFT JOIN reports d ON d.id=c.damage_report
      WHERE t.ready_at IS NULL AND COALESCE(c.outcome,'')<>'ready' ORDER BY b.departure DESC`),
    all("SELECT room,arrival FROM bookings WHERE status IN ('checked_in','checked_out')"),operationalRooms(),
    all(`SELECT b.id,b.room,b.arrival,b.departure,b.status,b.reason,p.name AS roomName FROM bookings b LEFT JOIN partner_listings p ON p.id=b.room
      WHERE b.status='blocked' AND b.departure>? ORDER BY b.arrival`,day)];
    const [calendar,cleaning,later,partners,blocks] = await Promise.all(read);
    const list = [...rooms.filter(room=>!room.unlisted),...partners];
    return json({today:day,blocks,partnerRooms:partners,rooms:list.map(room=>{
      const linked = conflictingRooms(room);
      const rowsHere = calendar.filter(row=>linked.includes(row.room));
      const staying = rowsHere.find(row=>row.status==='checked_in' && row.arrival<=day);
      const current = rowsHere.filter(row=>row.arrival<=day && row.departure>day);
      const repair = current.find(row=>row.status==='blocked' && !row.sheet);
      const booked = current.find(row=>row!==repair && row.status!=='checked_in');
      const dirty = cleaning.find(task=>linked.includes(task.room) && !later.some(stay=>linked.includes(stay.room) && stay.arrival>=task.departure));
      const next = rowsHere.find(row=>row.arrival>day);
      const other = row => row && row.room!==room.id ? roomName(row.room) : null;
      const base = {id:room.id,next:next?.arrival ?? null};
      const expected = booked ? {guest:booked.id.startsWith('marketplace-') ? 'Make It Sell guest' : booked.guest,departure:booked.departure,pending:booked.status==='pending',sheet:Boolean(booked.sheet)} : null;
      if (repair) return {...base,state:'repair',reason:repair.reason,until:repair.departure,via:other(repair)};
      if (staying) return {...base,state:'occupied',guest:staying.guest,until:staying.departure,via:other(staying),booking:staying.id};
      if (dirty) return {...base,state:'dirty',cleaning:dirty.outcome==='damage' ? 'damage' : dirty.status==='in_progress' ? 'in_progress' : dirty.assignment ? 'assigned' : 'waiting',staff:dirty.staff,booking:dirty.booking,via:other(dirty),expected};
      if (expected) return {...base,state:expected.sheet ? 'occupied' : 'expected',guest:expected.guest,until:expected.departure,pending:expected.pending,via:other(booked),sheet:expected.sheet};
      return {...base,state:'free'};
    })});
  }
  // For a room cleaned without an assignment on the Cleaning page.
  if (!get && path==='/api/room-ready') {
    deskOnly();
    const result = await stmt(`UPDATE checkout_cleaning SET ready_at=? WHERE booking=? AND ready_at IS NULL AND NOT EXISTS
      (SELECT 1 FROM cleaning_assignments c LEFT JOIN reports r ON r.id=c.damage_report WHERE c.turnover=checkout_cleaning.booking
       AND (c.status='in_progress' OR (c.status='completed' AND c.outcome='damage' AND r.status<>'Resolved')))`,now(),String(data.booking)).run();
    if (!result.meta.changes) fail('Someone is still cleaning this apartment, or its damage report is still open.',409);
    await stmt("UPDATE cleaning_assignments SET status='cancelled' WHERE turnover=? AND status='scheduled'",data.booking).run();
    await recordBooking(stmt,user,'Apartment marked ready after',data.booking);
    return json({});
  }

  if (path==='/api/guest-requests') {
    const select = `SELECT q.id,q.booking,q.kind,q.details,q.needed_at,q.status,q.staff,q.created,q.closed_at,b.room,p.name AS roomName,
        COALESCE(i.guest_name,w.guest_name) AS guest,s.email AS staffEmail
      FROM guest_requests q JOIN bookings b ON b.id=q.booking LEFT JOIN partner_listings p ON p.id=b.room
      LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id LEFT JOIN accounts s ON s.id=q.staff`;
    if (get && user.role==='guest') return json({kinds:requestKinds,requests:(await all(select+" WHERE b.account=? ORDER BY q.created DESC LIMIT 30",user.id))
      .map(({staffEmail,staff,...row})=>({...row,given:Boolean(staff)}))});
    if (get && !canRunDesk(user)) return json({requests:await all(select+" WHERE q.staff=? AND q.status='open' ORDER BY q.created",user.id)});
    if (get) return json(await together({kinds:requestKinds,
      requests:Promise.all([all(select+" WHERE q.status='open' ORDER BY q.created"),all(select+" WHERE q.status<>'open' ORDER BY q.closed_at DESC LIMIT 60")]).then(lists=>lists.flat()),
      staff:all("SELECT id,email,staff_role AS role FROM accounts WHERE role='staff' AND password<>'' AND password NOT LIKE 'invite:%' AND paused_at IS NULL ORDER BY email"),
      stays:all(`SELECT b.id,b.room,p.name AS roomName,COALESCE(i.guest_name,w.guest_name) AS guest FROM bookings b LEFT JOIN partner_listings p ON p.id=b.room
        LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id
        WHERE b.status IN ('confirmed','checked_in') AND b.arrival<=? AND b.departure>=? ORDER BY b.arrival`,today(),today())}));
    if (user.role!=='guest') deskOnly();
    if (!requestKinds.includes(data.kind)) fail('Choose what is needed.');
    const details = String(data.details ?? '').trim();
    if (details.length>500) fail('Keep the details under 500 characters.');
    if (data.kind==='Something else' && !details) fail('Tell us what you need.');
    const needed = data.neededAt ? String(data.neededAt) : null;
    if (needed && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(needed) || !time24.test(needed.slice(11)))) fail('Choose a valid time.');
    if (needed) { date(needed.slice(0,10)); if (needed.slice(0,10)<today()) fail('Choose a time from today.'); }
    const booking = await stmt(`SELECT id,room FROM bookings WHERE id=? AND status IN ('confirmed','checked_in') AND arrival<=? AND departure>=?${user.role==='guest' ? ' AND account=?' : ''}`,
      String(data.booking),today(),today(),...(user.role==='guest' ? [user.id] : [])).first();
    if (!booking) fail('This is for guests during their stay.',403);
    if ((await stmt("SELECT COUNT(*) AS n FROM guest_requests WHERE booking=? AND status='open'",booking.id).first()).n>=10) fail('There are already 10 open requests for this stay. We’ll get to them first.',409);
    const id = crypto.randomUUID();
    await stmt('INSERT INTO guest_requests (id,booking,kind,details,needed_at,created_by,created) VALUES (?,?,?,?,?,?,?)',id,booking.id,data.kind,details,needed,user.id,now()).run();
    await recordBooking(stmt,user,`Request: ${data.kind}`,booking.id);
    if (user.role==='guest') await requestMail(id,null);
    return json({id},201);
  }
  if (!get && path==='/api/guest-request-action') {
    const request = await stmt(`SELECT q.*,b.account FROM guest_requests q JOIN bookings b ON b.id=q.booking WHERE q.id=? AND q.status='open'`,String(data.id)).first();
    const desk = canRunDesk(user);
    const own = request && (user.role==='guest' ? request.account===user.id : request.staff===user.id);
    if (!request || !(desk || own)) fail('This request is already closed.',404);
    if (data.action==='give') {
      deskOnly();
      const staff = await stmt("SELECT id,email FROM accounts WHERE id=? AND role='staff' AND password<>'' AND password NOT LIKE 'invite:%' AND paused_at IS NULL",String(data.staff)).first();
      if (!staff) fail('Choose an active staff member.');
      await stmt("UPDATE guest_requests SET staff=? WHERE id=? AND status='open'",staff.id,request.id).run();
      await recordBooking(stmt,user,`${request.kind} given to ${staff.email}`,request.booking);
      return json({staff:staff.email,emailed:staff.id!==user.id && Boolean(await requestMail(request.id,staff.email))});
    }
    if (data.action==='done' && user.role==='guest') fail('Staff access required.',403);
    if (!['done','cancel'].includes(data.action)) fail('Choose a valid action.');
    if (data.action==='cancel' && !desk && user.role!=='guest') fail('Owner or manager access required.',403);
    await stmt("UPDATE guest_requests SET status=?,closed_by=?,closed_at=? WHERE id=? AND status='open'",data.action==='done' ? 'done' : 'cancelled',user.id,now(),request.id).run();
    await recordBooking(stmt,user,`${request.kind} ${data.action==='done' ? 'done' : 'cancelled'}`,request.booking);
    return json({});
  }
  return null;
}
