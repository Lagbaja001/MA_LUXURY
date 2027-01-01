import {extensionPrice, longStayNote, quoteBooking, quoteStay, regularStay, shiftDate, stayLineDescriptions} from './pricing.js';
import { apartmentTypes, legacyRooms, roomPhotography, rooms } from './rooms.mjs';
import { assets, houseRules, media, pages, qrMatrix, shell } from './assets.mjs';
import { business as BUSINESS, site as SITE } from './business.mjs';
import { receiptFromLink, whatsappNumber, whatsappReceipt } from './whatsapp.mjs';
import { bookingWhatsappNumber } from './booking-phone.js';
import parsePhoneNumber from 'libphonenumber-js/min';
import { openMoves, canRunDesk, frontDesk, hasEmail, record, recordBooking, shownEmail, together } from './front-desk.mjs';
import { findBlocked, flagBlocked, operations, withPrices } from './operations.mjs';
import { historyNights, recordedStays, recordsFrom, saveHistory, upcomingNights } from './booking-history.mjs';
import { externalGuestKey, movedNight } from './google-booking-sheet.mjs';
import { bookingNumber, checkJoinable, failNotYours, keptMoney, memberKobo, memberRoutes, membership, membershipRules, numberInsert, pointsFor, saveProfile, stayByNumber, withNumbers } from './membership.mjs';

const json = (data, status = 200, headers = {}) => Response.json(data, {status, headers: {'Cache-Control':'no-store', ...headers}});
const fail = (message, status = 400) => { throw Object.assign(new Error(message), {status}); };
const hex = value => Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, '0')).join('');
const encode = value => new TextEncoder().encode(value);
const token = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const digest = async value => hex(await crypto.subtle.digest('SHA-256', encode(value)));
async function hash(password, salt) {
  const key = await crypto.subtle.importKey('raw', encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2', hash:'SHA-256', salt:encode(salt), iterations:100000}, key, 256));
}
async function matches(a, b) {
  const [left, right] = await Promise.all([digest(a), digest(b)]);
  let different = 0;
  for (let i = 0; i < left.length; i++) different |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return different === 0;
}
const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Africa/Lagos'}).format(new Date());
function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('Enter valid dates.');
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0,10) !== value) fail('Enter valid dates.');
  return timestamp;
}
function dates(arrival, departure) {
  const days = (date(departure) - date(arrival)) / 86400000;
  if (days < 1 || days > 90) fail('Choose a stay between 1 and 90 nights.');
}
const allRooms = [...rooms, ...legacyRooms];
const partnerRoom = row => ({
  id:row.id, name:row.name, type:row.type, location:row.location,
  operator:row.operator, description:row.description, photo:row.photo || null,
  partner:true, published:Boolean(row.published)
});
const partnerSelect = `SELECT p.id,p.name,p.type,p.location,p.description,p.photo,p.published,
  p.business,b.name AS operator FROM partner_listings p JOIN partner_businesses b ON b.id=p.business`;
async function roomFor(stmt, id, publicOnly=false) {
  const builtin = allRooms.find(room=>room.id===id);
  if (builtin) return (await withPrices(stmt,[builtin]))[0];
  if (typeof id !== 'string' || !/^partner-[a-f0-9-]{36}$/.test(id)) fail('Room not found.',404);
  const row = await stmt(partnerSelect+' WHERE p.id=?'+(publicOnly?' AND p.published=1':''),id).first();
  if (!row) fail('Room not found.',404);
  return partnerRoom(row);
}
async function operationalRoom(stmt,id) {
  const room = await roomFor(stmt,id);
  if (room.partner && !room.published && !await stmt('SELECT id FROM bookings WHERE room=?',room.id).first()) {
    fail('Room not found.',404);
  }
  return room;
}
const conflictingRooms = room => room.partner ? [room.id] : allRooms.filter(other =>
  other.resources.some(resource => room.resources.includes(resource))
).map(other => other.id);
function requiredText(value, label, maximum) {
  const field = typeof value === 'string' ? value.trim() : '';
  if (!field || field.length > maximum) fail(`Enter ${label} of up to ${maximum} characters.`);
  return field;
}
function emailAddress(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Enter a valid email address.');
  return email;
}
function passwordValue(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128) fail('Use a password of 12 to 128 characters.');
  return value;
}
function amountInKobo(value) {
  if (typeof value !== 'string' || !/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) fail('Enter a valid amount in naira.');
  const [naira,kobo=''] = value.split('.');
  const amount = Number(naira)*100+Number(kobo.padEnd(2,'0'));
  if (amount <= 0) fail('Enter an amount greater than zero.');
  return amount;
}
const transactionNet = "CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END";
const guestSummary = (scoped=false) => `SELECT a.id,a.email,(SELECT w.guest_name FROM walk_in_bookings w JOIN bookings b ON b.id=w.booking WHERE b.account=a.id ORDER BY w.created DESC LIMIT 1) AS walk_in_name,
  (SELECT name FROM guest_profiles WHERE account=a.id) AS name,j.joined_at,${memberKobo} AS member_kobo,
  j.nin_removed_at,(SELECT number FROM booking_numbers WHERE booking=j.booking) AS joined_with,COALESCE(m.paid_kobo,0) AS paid_kobo,
  COALESCE(m.refunded_kobo,0) AS refunded_kobo,COALESCE(m.net_kobo,0) AS net_kobo,
  COALESCE(s.completed,0) AS completed,COALESCE(s.nights,0) AS nights,
  (SELECT group_concat(DISTINCT room) FROM bookings WHERE account=a.id AND reason='' AND status IN ('confirmed','checked_in','checked_out')) AS stayed_in
  FROM accounts a LEFT JOIN members j ON j.account=a.id
  LEFT JOIN (SELECT b.account,
    SUM(CASE WHEN t.kind='payment' THEN t.amount_kobo ELSE 0 END) AS paid_kobo,
    SUM(CASE WHEN t.kind='refund' THEN t.amount_kobo ELSE 0 END) AS refunded_kobo,
    SUM(CASE WHEN t.kind='payment' THEN t.amount_kobo ELSE -t.amount_kobo END) AS net_kobo
    FROM bookings b JOIN stay_transactions t ON t.booking=b.id WHERE ${keptMoney} ${scoped?'AND b.account=?':''} GROUP BY b.account) m ON m.account=a.id
  LEFT JOIN (SELECT account, COUNT(*) AS completed, CAST(SUM(julianday(departure)-julianday(arrival)) AS INTEGER) AS nights
    FROM bookings WHERE status='checked_out' ${scoped?'AND account=?':''} GROUP BY account) s ON s.account=a.id
  WHERE a.role='guest' ${scoped?'AND a.id=?':''}`;
const dateShift = (value,days) => new Date(Date.parse(value)+days*86400000).toISOString().slice(0,10);
function dayRange(url) {
  const end = url.searchParams.get('to') ?? today();
  const endTime = date(end);
  const start = url.searchParams.get('from') ?? dateShift(end,-29);
  const startTime = date(start);
  if (end>today() || startTime>endTime || endTime-startTime>365*86400000) fail('Choose up to 366 days ending today or earlier.');
  return {start,end};
}

function coverLink(value) {
  if (value === '' || value == null) return '';
  const raw = requiredText(value,'a cover photo URL',1800);
  let url;
  try { url = new URL(raw); } catch { fail('Enter a valid HTTPS photo URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password) fail('Enter a valid HTTPS photo URL.');
  return url.href;
}

const placeholders = values => values.map(() => '?').join(',');
const occupying = "status IN ('pending','confirmed','checked_in','blocked')";
// Check-in starts the stay; checkout is the first night it no longer occupies.
const reservationOverlap = 'arrival<? AND departure>?';
const activeStay = "status IN ('confirmed','checked_in')";
// An unpaid request holds its dates for 2 hours, then is released automatically.
const holdMs = 2*60*60*1000;
async function expireHolds(stmt, env) {
  const now = new Date().toISOString();
  // Asked on every visit and almost always no, so it is one quick read.
  if (!(await stmt(`SELECT EXISTS (SELECT 1 FROM bookings WHERE status='pending' AND hold_until IS NOT NULL AND hold_until<=?)
    OR EXISTS (SELECT 1 FROM stay_extensions WHERE hold_until<=?) AS due`,now,now).first()).due) return;
  await stmt(`UPDATE bookings SET status='cancelled', expired_at=?
    WHERE status='pending' AND hold_until IS NOT NULL AND hold_until<=?`,now,now).run();
  // An extension still unpaid when its hold ends: the checkout and the price go back to what they were.
  if (!await stmt('SELECT 1 FROM stay_extensions WHERE hold_until<=? LIMIT 1',now).first()) return;
  const unpaid = `SELECT e.booking FROM stay_extensions e JOIN bookings b ON b.id=e.booking JOIN booking_prices p ON p.booking=e.booking
    WHERE e.hold_until<=? AND b.status IN ('confirmed','checked_in')
    AND p.total_kobo > COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=e.booking),0)`;
  await env.DB.batch([
    stmt(`UPDATE bookings SET departure=(SELECT previous_departure FROM stay_extensions WHERE booking=bookings.id) WHERE id IN (${unpaid})`,now),
    stmt(`UPDATE booking_prices SET total_kobo=total_kobo-(SELECT extra_kobo FROM stay_extensions WHERE booking=booking_prices.booking),
      priced_through=(SELECT previous_priced_through FROM stay_extensions WHERE booking=booking_prices.booking) WHERE booking IN (${unpaid})`,now),
    stmt('DELETE FROM stay_extensions WHERE hold_until<=?',now)
  ]);
}
const ownerActions = {
  'check-in': {status:'checked_in', condition:"status='confirmed' AND arrival<=? AND departure>?"},
  'check-out': {status:'checked_out', condition:"status='checked_in' AND departure<=?"},
  // A walk-in typed in by mistake can be cancelled even when it was saved as already checked in.
  cancel: {status:'cancelled', condition:"(status IN ('pending','confirmed') OR (status='checked_in' AND id IN (SELECT booking FROM walk_in_bookings)))"},
  'remove-block': {status:'cancelled', condition:"status='blocked'"}
};

function bookingInsert(stmt, id, account, room, arrival, departure, status, reason='', earliest=today()) {
  if (room.retired) fail('This apartment is no longer offered.',410);
  dates(arrival,departure);
  if (arrival < earliest) fail('The start date must be today or later.');
  const conflicts = conflictingRooms(room);
  const holdUntil = status==='pending' ? new Date(Date.now()+holdMs).toISOString() : null;
  return stmt(`INSERT INTO bookings (id,account,room,arrival,departure,status,reason,hold_until)
     SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS
     (SELECT 1 FROM calendar_reservations WHERE room IN (${placeholders(conflicts)}) AND ${occupying}
      AND ${reservationOverlap})${status==='pending' && room.partner
        ? ' AND EXISTS (SELECT 1 FROM partner_listings WHERE id=? AND published=1)' : ''}`,
    id,account,room.id,arrival,departure,status,reason,holdUntil,...conflicts,departure,arrival,
    ...(status==='pending' && room.partner ? [room.id] : []));
}
async function reserveDates(stmt, account, room, arrival, departure, status, reason='') {
  const id = crypto.randomUUID();
  const result = await bookingInsert(stmt,id,account,room,arrival,departure,status,reason).run();
  if (!result.meta.changes) fail('This apartment is unavailable for those dates.',409);
  return id;
}

// Make It Sell holds inventory here before offering checkout. Using the same view and a single
// conditional write keeps this atomic with direct room reservations, extensions and Excel imports.
const marketplacePublicKey = 'rWolnwNe0x4WGCLGg1hhoBH2bwf-SxiMjsHDO-PlVG8';
const decodeUrlBytes = value => Uint8Array.from(atob(value.replaceAll('-','+').replaceAll('_','/')), c=>c.charCodeAt(0));
async function marketplaceReservation(request, env, stmt) {
  if (request.method!=='POST') fail('Method not allowed.',405);
  const raw = await request.text();
  if (raw.length>2000) fail('Invalid reservation.');
  const timestamp = request.headers.get('X-Marketplace-Timestamp') ?? '';
  const signature = request.headers.get('X-Marketplace-Signature') ?? '';
  if (!/^\d{10}$/.test(timestamp) || !/^[A-Za-z0-9_-]{86}$/.test(signature) ||
      Math.abs(Date.now()/1000-Number(timestamp))>120) fail('Invalid signature.',401);
  const key = await crypto.subtle.importKey('raw',decodeUrlBytes(env.MAKE_IT_SELL_BRIDGE_PUBLIC_KEY || marketplacePublicKey),
    'Ed25519',false,['verify']);
  const valid = await crypto.subtle.verify('Ed25519',key,decodeUrlBytes(signature),encode(timestamp+'.'+raw));
  if (!valid) fail('Invalid signature.',401);
  let data; try { data = JSON.parse(raw); } catch { fail('Invalid reservation.'); }
  if (data?.action==='status') return json({ok:true});
  if (!data || !/^[a-f0-9]{24}$/.test(data.id) ||
      !['hold','confirm','release','release-payout'].includes(data.action)) fail('Invalid reservation.');
  const room = rooms.find(room=>room.id===data.room && !room.unlisted);
  if (!room) fail('Apartment not found.',404);
  const {arrival,departure} = data;
  dates(arrival,departure);
  if (data.action==='release-payout') {
    const amount = data.maLuxuryKobo;
    if (!Number.isSafeInteger(amount) || amount<0) fail('Invalid payout share.');
    const row = await stmt(`SELECT id FROM marketplace_calendar WHERE id=? AND room=? AND arrival=? AND departure=?`,
      data.id,room.id,arrival,departure).first();
    if (!row) fail('Reservation not found.',404);
    await stmt(`INSERT INTO marketplace_payout_releases(booking_id,ma_luxury_kobo,released_at) VALUES (?,?,?)
      ON CONFLICT(booking_id) DO NOTHING`,data.id,amount,Date.now()).run();
    const release = await stmt('SELECT ma_luxury_kobo FROM marketplace_payout_releases WHERE booking_id=?',data.id).first();
    if (release?.ma_luxury_kobo!==amount) fail('The saved payout share is different.',409);
    return json({ok:true});
  }
  if (data.action==='release') {
    await stmt(`UPDATE marketplace_calendar SET state='released',expires_at=NULL
      WHERE id=? AND room=? AND arrival=? AND departure=?`, data.id,room.id,arrival,departure).run();
    return json({ok:true});
  }

  if (arrival<today()) fail('Check-in has passed.',409);
  let expiry = null;
  if (data.action==='hold') {
    const ms = Date.parse(data.expiresAt);
    if (!Number.isFinite(ms) || ms<=Date.now() || ms>Date.now()+2*60*60*1000) fail('Invalid hold expiry.');
    expiry = new Date(ms).toISOString();
  }
  await expireHolds(stmt, env);
  const conflicts = conflictingRooms(room);
  const status = data.action==='confirm' ? 'confirmed' : 'held';
  const result = await stmt(`INSERT INTO marketplace_calendar(id,room,arrival,departure,expires_at,state)
    SELECT ?,?,?,?,?,? WHERE NOT EXISTS (
      SELECT 1 FROM calendar_reservations WHERE id<>? AND room IN (${placeholders(conflicts)})
        AND ${occupying} AND ${reservationOverlap}
    )
    ON CONFLICT(id) DO UPDATE SET
      state=CASE WHEN marketplace_calendar.state='confirmed' THEN 'confirmed' ELSE excluded.state END,
      expires_at=CASE WHEN marketplace_calendar.state='confirmed' OR excluded.state='confirmed' THEN NULL
        ELSE max(marketplace_calendar.expires_at, excluded.expires_at) END
    WHERE marketplace_calendar.room=excluded.room AND marketplace_calendar.arrival=excluded.arrival
      AND marketplace_calendar.departure=excluded.departure AND marketplace_calendar.state<>'released'`,
    data.id,room.id,arrival,departure,expiry,status,'marketplace-'+data.id,...conflicts,departure,arrival).run();
  if (!result.meta.changes) fail('This apartment is unavailable for those dates.',409);
  return json({ok:true});
}

const overlapsHold = (arrival,departure,other) => other.arrival < departure && other.departure > arrival;

async function importBookings(request, env, stmt, all, url, user) {
  if (request.method!=='POST' || request.headers.get('Origin')!==url.origin) fail('Invalid request.',403);
  if (user?.role!=='owner') fail('Owner access required.',403);
  const month = url.searchParams.get('month') ?? '';
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) fail('Choose the month and year from the workbook.');
  if (request.headers.get('Content-Type')!=='application/octet-stream') fail('Select an Excel .xlsx file.');
  const {readBookingWorkbook,maxWorkbookBytes} = await import('./booking-workbook.mjs');
  if (Number(request.headers.get('Content-Length'))>maxWorkbookBytes) fail('The workbook must be under 2 MB.',413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength>maxWorkbookBytes) fail('The workbook must be under 2 MB.',413);
  const current = today();
  let parsed, onRecord;
  try { ({parsed,onRecord} = await readBookingWorkbook(bytes,month,rooms,current)); }
  catch (error) { fail(error.message); }
  const moves = await all('SELECT from_room,guest_key,arrival,departure FROM external_booking_moves WHERE departure>?',current);
  parsed.bookings = parsed.bookings.flatMap(stay=>{
    const segments = [];
    for (let night=stay.arrival; night<stay.departure; night=dateShift(night,1)) {
      if (night>=current && movedNight(moves,stay.room,night,stay.guest)) continue;
      const departure = dateShift(night,1);
      const last = segments.at(-1);
      if (last?.departure===night) last.departure = departure;
      else segments.push({...stay,arrival:night,departure});
    }
    return segments;
  });
  const relevant = parsed.bookings.filter(stay=>stay.departure>current);
  const first = relevant.reduce((first,stay)=>stay.arrival < first ? stay.arrival : first,current);
  const last = relevant.reduce((last,stay)=>stay.departure > last ? stay.departure : last,current);
  const reservations = relevant.length ? await all(`SELECT id,room,arrival,departure,status FROM calendar_reservations
    WHERE ${occupying} AND departure>=? AND arrival<? ORDER BY room,arrival,departure,id`,first,last) : [];
  const imported = relevant.length ? await all(`SELECT id,guest_name FROM imported_booking_holds WHERE departure>? AND arrival<?`,current,last) : [];
  const importedNames = new Map(imported.map(row=>[row.id,row.guest_name]));
  const normalName = name => name.trim().replace(/\s+/g,' ').toUpperCase();
  const byId = new Map(rooms.map(room=>[room.id,room]));
  const candidates = relevant.map(stay=>({...stay,conflicting:conflictingRooms(byId.get(stay.room))}));
  const bookings = parsed.bookings.map(stay=>{
    if (stay.departure<=current) return {...stay,result:'past'};
    const arrival = stay.arrival < current ? current : stay.arrival;
    const related = conflictingRooms(byId.get(stay.room));
    const duplicate = reservations.find(row=>row.room===stay.room && row.arrival===stay.arrival && row.departure===stay.departure &&
      importedNames.has(row.id) && normalName(importedNames.get(row.id))===normalName(stay.guest));
    if (duplicate) return {...stay,result:'already added'};
    const existing = reservations.find(row=>related.includes(row.room) && overlapsHold(arrival,stay.departure,row));
    const inFile = candidates.find(row=>related.includes(row.room) && !(row.room===stay.room && row.arrival===stay.arrival) &&
      overlapsHold(arrival,stay.departure,row));
    const conflict = existing ?? inFile;
    if (!conflict) return {...stay,result:'ready'};
    return {...stay,result:'conflict',conflict:{
      name:byId.get(conflict.room)?.name ?? conflict.room,
      arrival:conflict.arrival,departure:conflict.departure,
      source:inFile && !existing ? 'Workbook booking' : importedNames.has(conflict.id) ? 'Previously imported booking'
        : conflict.id.startsWith('marketplace-') ? 'Make It Sell booking' : conflict.status==='blocked' ? 'Existing room block' : 'Website booking'
    }};
  });
  const ready = bookings.filter(stay=>stay.result==='ready');
  const sameStay = (a,b) => a.room===b.room && a.arrival===b.arrival && a.guest===b.guest;
  const history = historyNights(onRecord.filter(stay=>!ready.some(other=>sameStay(stay,other))),[...await recordedStays(all,current),...ready],current,id=>conflictingRooms(byId.get(id)));
  for (const stay of bookings) if (stay.result==='past' && history.some(entry=>entry.room===stay.room && entry.night>=stay.arrival && entry.night<stay.departure)) stay.result = 'history';
  const snapshot = hex(await crypto.subtle.digest('SHA-256',bytes));
  const token = await digest(JSON.stringify({owner:user.id,month,current,snapshot,bookings,history}));
  const confirm = request.headers.get('X-Booking-Preview');
  if (!confirm) return json({...parsed,bookings,token,pastNights:history.length});
  if (confirm!==token) fail('Availability or the file changed since preview. Preview again before publishing.',409);
  if (!ready.length && !history.length) fail('There are no new bookings to add.',409);

  const importedAt = new Date().toISOString();
  // If any new conflict appears while publishing, abort the whole batch. No partial update.
  try {
    await env.DB.batch([...ready.map(stay=>{
      const related = conflictingRooms(byId.get(stay.room));
      const arrival = stay.arrival < current ? current : stay.arrival;
      return stmt(`INSERT INTO imported_booking_holds(id,room,arrival,departure,guest_name,imported_at)
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM calendar_reservations WHERE room IN (${placeholders(related)}) AND ${occupying}
          AND ${reservationOverlap}
        ) AND NOT EXISTS (SELECT 1 FROM external_booking_moves WHERE from_room=? AND guest_key=? AND arrival<? AND departure>?)
        THEN ? END,?,?,?,?,?`,
        ...related,stay.departure,arrival,stay.room,externalGuestKey(stay.guest),stay.departure,arrival,
        'import-'+crypto.randomUUID(),stay.room,stay.arrival,stay.departure,stay.guest,importedAt);
    }),...(history.length ? [saveHistory(stmt,history)] : [])]);
  } catch (error) {
    if (String(error.message).includes('imported_booking_holds.id')) fail('Availability changed while publishing. Preview again.',409);
    throw error;
  }
  return json({published:ready.length,pastNights:history.length});
}

/**
 * All the money in and out, the same way as Occupancy and Spending: money received from the records workbook up to the
 * last day it covers, website stay payments after that (bookings cancelled before the stay don't count), and spending.
 */
async function businessMoney(all, start, end) {
  const left = rooms.filter(room=>room.unlisted).map(room=>room.id);
  const money = (from,to) => all(`SELECT day,SUM(money_in) AS in_kobo,SUM(money_back) AS refunded_kobo,SUM(money_out) AS spent_kobo FROM (
      SELECT received_on AS day,amount_kobo AS money_in,0 AS money_back,0 AS money_out FROM income_records WHERE received_on BETWEEN ? AND ?
      UNION ALL
      SELECT t.paid_on,CASE WHEN t.kind='payment' THEN t.amount_kobo ELSE 0 END,CASE WHEN t.kind='refund' THEN t.amount_kobo ELSE 0 END,0
        FROM stay_transactions t JOIN bookings b ON b.id=t.booking
        WHERE ${keptMoney} AND COALESCE(t.counted_room,b.room) NOT IN (${placeholders(left)}) AND t.paid_on BETWEEN ? AND ? AND t.paid_on>COALESCE((SELECT value FROM business_settings WHERE name='income_records_to'),'')
      UNION ALL
      SELECT spent_on,0,0,amount_kobo FROM expenses WHERE spent_on BETWEEN ? AND ?
    ) GROUP BY day ORDER BY day DESC`,from,to,...left,from,to,from,to);
  const [moneyDays,allTime] = await Promise.all([money(start,end),money(recordsFrom,today())]);
  const sum = (rows,key) => rows.reduce((total,row)=>total+row[key],0);
  return {moneyDays,moneyFrom:recordsFrom,allTime:{in:sum(allTime,'in_kobo')-sum(allTime,'refunded_kobo'),out:sum(allTime,'spent_kobo')}};
}

// The owner's records workbook: stays, money received, spending and caution deposits, saved together.
// A preview first; saving sends the same file again with the preview's token, so nothing changes in between.
async function importRecords(request, env, stmt, all, user) {
  if (request.method!=='POST' || request.headers.get('Origin')!==new URL(request.url).origin) fail('Invalid request.',403);
  if (user?.role!=='owner') fail('Owner access required.',403);
  if (request.headers.get('Content-Type')!=='application/octet-stream') fail('Select an Excel .xlsx file.');
  const {readRecordsWorkbook,maxWorkbookBytes} = await import('./records-workbook.mjs');
  if (Number(request.headers.get('Content-Length'))>maxWorkbookBytes) fail('The workbook must be under 2 MB.',413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength>maxWorkbookBytes) fail('The workbook must be under 2 MB.',413);
  const day = today();
  let file;
  try { file = await readRecordsWorkbook(bytes,rooms,day); }
  catch (error) { fail(error.message); }
  const byId = new Map(rooms.map(room=>[room.id,room])), related = id=>conflictingRooms(byId.get(id));
  const stays = file.stays.filter(stay=>stay.departure>recordsFrom);
  const [recorded,upcoming] = await Promise.all([recordedStays(all,day),all(`SELECT r.id,r.room,r.arrival,r.departure,r.status,COALESCE(h.guest_name,w.guest_name,i.guest_name) AS guest
    FROM calendar_reservations r LEFT JOIN imported_booking_holds h ON h.id=r.id LEFT JOIN walk_in_bookings w ON w.booking=r.id LEFT JOIN booking_identity i ON i.booking=r.id
    WHERE r.${occupying} AND r.departure>=?`,day)]);
  const past = historyNights(stays,recorded,day,related);
  const ahead = upcomingNights(stays.filter(stay=>stay.departure>day),upcoming,day,related);
  const income = file.income.filter(entry=>entry.on>=recordsFrom && entry.on<=day);
  const expenses = file.expenses.filter(entry=>entry.on>=recordsFrom && entry.on<=day);
  const last = income.reduce((max,entry)=>entry.on>max ? entry.on : max,'');
  const months = {};
  const month = key => months[key] ??= {month:key,stays:0,nights:0,incomeKobo:0,spendingKobo:0};
  for (const stay of stays) month(stay.arrival<recordsFrom ? recordsFrom.slice(0,7) : stay.arrival.slice(0,7)).stays++;
  for (const night of past) month(night.night.slice(0,7)).nights++;
  for (const entry of income) month(entry.on.slice(0,7)).incomeKobo += entry.amountKobo;
  for (const entry of expenses) month(entry.on.slice(0,7)).spendingKobo += entry.amountKobo;
  const plan = {months:Object.values(months).sort((a,b)=>a.month<b.month ? -1 : 1),pastNights:past.length,upcomingNights:ahead.nights.length,
    conflicts:ahead.conflicts,notes:file.notes,income:income.length,expenses:expenses.length,caution:file.caution.length,recordsTo:last || null};
  const token = await digest(JSON.stringify({owner:user.id,day,file:hex(await crypto.subtle.digest('SHA-256',bytes)),plan,past,ahead}));
  const confirm = request.headers.get('X-Records-Preview');
  if (!confirm) return json({...plan,token});
  if (confirm!==token) fail('The calendar or the file changed since the preview. Preview it again.',409);
  const now = new Date().toISOString();
  try {
    await env.DB.batch([
      stmt('DELETE FROM income_records'),
      stmt(`INSERT INTO income_records (id,room,received_on,amount_kobo) SELECT 'sheet-'||key,json_extract(value,'$.room'),json_extract(value,'$.on'),json_extract(value,'$.amountKobo') FROM json_each(?)`,JSON.stringify(income)),
      stmt("DELETE FROM expenses WHERE source='sheet'"),
      stmt(`INSERT INTO expenses (id,spent_on,details,category,amount_kobo,source,created_by,created)
        SELECT 'sheet-'||key,json_extract(value,'$.on'),json_extract(value,'$.details'),json_extract(value,'$.category'),json_extract(value,'$.amountKobo'),'sheet',?,? FROM json_each(?)`,user.id,now,JSON.stringify(expenses)),
      stmt('DELETE FROM caution_records'),
      stmt(`INSERT INTO caution_records (id,paid_on,payer,occupant,space,amount_kobo,refund_to,refunded_on,refund_kobo)
        SELECT 'sheet-'||key,json_extract(value,'$.paidOn'),json_extract(value,'$.payer'),json_extract(value,'$.occupant'),json_extract(value,'$.space'),
          json_extract(value,'$.amountKobo'),json_extract(value,'$.refundTo'),json_extract(value,'$.refundedOn'),json_extract(value,'$.refundKobo') FROM json_each(?)`,JSON.stringify(file.caution)),
      last ? stmt(`INSERT INTO business_settings (name,value) VALUES ('income_records_to',?) ON CONFLICT(name) DO UPDATE SET value=excluded.value`,last)
        : stmt("DELETE FROM business_settings WHERE name='income_records_to'"),
      ...(past.length ? [saveHistory(stmt,past)] : []),
      // Upcoming nights take a date only if it is still free; otherwise the whole save stops and nothing changes.
      ...(ahead.nights.length ? [stmt(`INSERT INTO imported_booking_holds(id,room,arrival,departure,guest_name,imported_at)
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM calendar_reservations WHERE room IN (SELECT value FROM json_each(n.value,'$.related'))
          AND ${occupying} AND arrival<=json_extract(n.value,'$.night')
          AND departure>json_extract(n.value,'$.night')
        ) THEN json_extract(n.value,'$.id') END,
        json_extract(n.value,'$.room'),json_extract(n.value,'$.night'),json_extract(n.value,'$.departure'),json_extract(n.value,'$.guest'),?
        FROM json_each(?) n`,now,JSON.stringify(ahead.nights))] : [])
    ]);
  } catch (error) {
    if (String(error.message).includes('imported_booking_holds.id')) fail('A date was booked while saving. Nothing was changed. Preview the file again.',409);
    throw error;
  }
  await record(stmt,user,`Records workbook saved: ${plural(stays.length,'stay')}, ${plural(income.length,'payment')}, ${plural(expenses.length,'spending entry','spending entries')}, ${plural(file.caution.length,'caution deposit')}`);
  return json({...plan,saved:true});
}
const plural = (count, one, many=one+'s') => `${count} ${count===1 ? one : many}`;

const sheetSettings = stmt => stmt('SELECT * FROM booking_sheet_sync WHERE id=1').first();

async function shortenCalendarReservation(env, stmt, all, user, data, guest, guestKey) {
  const {arrival, departure, newArrival, newDeparture} = data;
  const current = today();
  dates(newArrival,newDeparture);
  if (newArrival<arrival || newDeparture>departure || (newArrival===arrival && newDeparture===departure))
    fail('Choose a shorter date range within the original stay.');
  if ((newArrival>arrival && arrival<current) || newDeparture<=current)
    fail('Choose dates that only release nights from today onward.');
  const room = await operationalRoom(stmt,data.from);
  const source = await all(`SELECT id,arrival,departure,guest_name FROM imported_booking_holds
    WHERE room=? AND arrival<=? AND departure>=? ORDER BY arrival,departure,id`,room.id,departure,arrival);
  const holds = source.filter(row=>externalGuestKey(row.guest_name)===guestKey);
  if (!holds.length || holds[0].arrival!==arrival || holds.at(-1).departure!==departure ||
      holds.some((row,index)=>index>0 && holds[index-1].departure!==row.arrival)) {
    fail('This reservation changed or includes overlapping entries. Refresh and check the calendar dates.',409);
  }

  const revision = crypto.randomUUID();
  const saved = 'EXISTS (SELECT 1 FROM booking_sheet_sync WHERE id=1 AND revision=?)';
  // Invalidate pending sheet previews and compare the exact source rows before changing any hold.
  const guard = stmt(`UPDATE booking_sheet_sync SET revision=? WHERE id=1
    AND (SELECT COUNT(*) FROM imported_booking_holds WHERE room=? AND arrival<=? AND departure>=?)=?
    AND NOT EXISTS (SELECT 1 FROM json_each(?) old WHERE NOT EXISTS (
      SELECT 1 FROM imported_booking_holds current WHERE current.room=?
        AND current.id=json_extract(old.value,'$.id') AND current.arrival=json_extract(old.value,'$.arrival')
        AND current.departure=json_extract(old.value,'$.departure') AND current.guest_name=json_extract(old.value,'$.guest_name')
    ))`,revision,room.id,departure,arrival,source.length,JSON.stringify(source),room.id);
  const changes = [];
  for (const hold of holds) {
    if (hold.departure<=newArrival || hold.arrival>=newDeparture) {
      changes.push(stmt(`DELETE FROM imported_booking_holds WHERE id=? AND ${saved}`,hold.id,revision));
      continue;
    }
    const start = hold.arrival<newArrival ? newArrival : hold.arrival;
    const end = hold.departure>newDeparture ? newDeparture : hold.departure;
    if (start!==hold.arrival || end!==hold.departure)
      changes.push(stmt(`UPDATE imported_booking_holds SET arrival=?,departure=? WHERE id=? AND ${saved}`,start,end,hold.id,revision));
  }
  // The sheet importer already respects this record of dates released by the owner.
  for (const [start,end] of [[arrival,newArrival],[newDeparture,departure]]) {
    if (start<end) changes.push(stmt(`INSERT OR IGNORE INTO external_booking_moves
      (id,from_room,guest_key,arrival,departure,moved_by)
      SELECT ?,?,?,?,?,? WHERE ${saved}`,crypto.randomUUID(),room.id,guestKey,start,end,user.id,revision));
  }
  const [result] = await env.DB.batch([guard,...changes]);
  if (!result.meta.changes) fail('The calendar changed while saving. Refresh the reservation and try again.',409);
  return json({room:room.id,arrival:newArrival,departure:newDeparture,guest});
}

async function buildSheetPreview(settings, sheet, account, fileId, monthYear, all) {
  const current = today();
  let months, onRecord;
  try { ({months,onRecord} = await sheet.googleBookingMonths(fileId,account,monthYear,current,rooms)); }
  catch (error) { fail(error.message,422); }
  const end = dateShift(months.at(-1).coverage.dates.at(-1),1);
  const reservations = await all(`SELECT r.id,r.room,r.arrival,r.departure,r.status,
      COALESCE(i.guest_name,w.guest_name) AS guest_name,w.booking IS NOT NULL AS walk_in
    FROM calendar_reservations r LEFT JOIN imported_booking_holds i ON i.id=r.id LEFT JOIN walk_in_bookings w ON w.booking=r.id
    WHERE r.${occupying} AND r.departure>=? AND r.arrival<? ORDER BY r.room,r.arrival,r.id`,current,end);
  const roomsById = new Map(rooms.map(room=>[room.id,room]));
  const moves = await all('SELECT from_room,guest_key,arrival,departure FROM external_booking_moves WHERE departure>?',current);
  const plan = sheet.planSheetUpdates(months,reservations,current,id=>conflictingRooms(roomsById.get(id)),moves);
  plan.history = historyNights(onRecord,await recordedStays(all,current),current,id=>conflictingRooms(roomsById.get(id)));
  return {plan,months,previewData:{revision:settings.revision,fileId,monthYear,current,months,plan}};
}

async function publishSheetPreview(env, stmt, settings, fileId, monthYear, plan) {
  if (plan.conflicts.length || plan.issues.length) fail('Review the conflicts and marked cells before syncing. The calendar was kept as it was.',409);
  const revision = crypto.randomUUID();
  const now = new Date().toISOString();
  let result;
  try {
    [result] = await env.DB.batch([
      stmt(`UPDATE booking_sheet_sync SET file_id=?,sheet_year=?,enabled=1,revision=?,
        last_attempt=?,last_success=?,status='synced',message=NULL WHERE id=1 AND revision=?`,
      fileId,monthYear,revision,now,now,settings.revision),
      stmt(`DELETE FROM imported_booking_holds WHERE id LIKE 'sheet-%' AND id IN (SELECT value FROM json_each(?))
        AND (SELECT revision FROM booking_sheet_sync WHERE id=1)=?`,JSON.stringify(plan.removeIds),revision),
      stmt(`INSERT INTO imported_booking_holds(id,room,arrival,departure,guest_name,imported_at)
        SELECT CASE WHEN NOT EXISTS (
          SELECT 1 FROM calendar_reservations WHERE room IN (SELECT value FROM json_each(n.value,'$.related'))
          AND ${occupying} AND arrival<=json_extract(n.value,'$.night')
          AND departure>json_extract(n.value,'$.night')
        ) THEN json_extract(n.value,'$.id') END,
        json_extract(n.value,'$.room'),json_extract(n.value,'$.night'),json_extract(n.value,'$.departure'),
        json_extract(n.value,'$.guest'),?
        FROM json_each(?) n WHERE (SELECT revision FROM booking_sheet_sync WHERE id=1)=?`,
      now,JSON.stringify(plan.additions),revision),
      ...(plan.history.length ? [saveHistory(stmt,plan.history,'(SELECT revision FROM booking_sheet_sync WHERE id=1)=?',revision)] : [])
    ]);
  } catch (error) {
    if (String(error.message).includes('imported_booking_holds.id')) fail('Availability changed while syncing. The previous calendar was kept. Preview again.',409);
    throw error;
  }
  if (!result.meta.changes) fail('The sheet connection changed at the same time. Preview again.',409);
  return {added:plan.additions.length,removed:plan.removeIds.length,pastNights:plan.history.length,syncedAt:now};
}

async function syncConnectedSheet(request, env, stmt, all, sheet, settings) {
  if (!settings.enabled) return json({status:'paused'});
  const account = sheet.sheetServiceAccount(env,request);
  try {
    if (!account) fail('Google Sheets credentials are missing from the website.',503);
    const {plan} = await buildSheetPreview(settings,sheet,account,settings.file_id,settings.sheet_year,all);
    return json(await publishSheetPreview(env,stmt,settings,settings.file_id,settings.sheet_year,plan));
  } catch (error) {
    const message = error.status ? error.message : 'The sheet could not sync. The previous calendar was kept.';
    await stmt(`UPDATE booking_sheet_sync SET last_attempt=?,status='review',message=?
      WHERE id=1 AND revision=?`,new Date().toISOString(),message,settings.revision).run();
    fail(message,error.status ?? 500);
  }
}

async function bookingSheet(request, env, stmt, all, user, data) {
  if (user?.role!=='owner') fail('Owner access required.',403);
  const sheet = await import('./google-booking-sheet.mjs');
  const settings = await sheetSettings(stmt);
  const account = sheet.sheetServiceAccount(env,request);
  if (request.method==='GET') {
    return json({viewerEmail:account?.email ?? null, schedulerReady:Boolean(env.CRON_SECRET),
      link:settings.file_id ? 'https://docs.google.com/spreadsheets/d/'+settings.file_id+'/edit' : '',
      enabled:Boolean(settings.enabled),lastAttempt:settings.last_attempt,lastSuccess:settings.last_success,
      status:settings.status,message:settings.message});
  }
  if (data.action==='pause') {
    await stmt(`UPDATE booking_sheet_sync SET enabled=0,revision=?,status='paused',message=NULL WHERE id=1`,crypto.randomUUID()).run();
    return json({status:'paused'});
  }
  if (data.action==='sync') return syncConnectedSheet(request,env,stmt,all,sheet,settings);
  if (!account) fail('Google Sheets credentials are missing from the website.',503);
  if (!['preview','connect'].includes(data.action)) fail('Choose a sheet action.');
  let fileId;
  try { fileId = sheet.googleSheetId(data.link); }
  catch (error) { fail(error.message); }
  const monthYear = settings.file_id===fileId && settings.sheet_year ? settings.sheet_year : today().slice(0,4);
  const {plan,months,previewData} = await buildSheetPreview(settings,sheet,account,fileId,monthYear,all);
  const previewToken = await digest(JSON.stringify({owner:user.id,...previewData}));
  if (data.action==='preview') return json({months,previewToken,added:plan.additions.length,removed:plan.removeIds.length,pastNights:plan.history.length,
    conflicts:plan.conflicts,issues:plan.issues,year:monthYear});
  if (!env.CRON_SECRET) fail('The nightly schedule needs to be configured before connecting the sheet.',503);
  if (data.previewToken!==previewToken) fail('The sheet or calendar changed since preview. Preview it again.',409);
  return json(await publishSheetPreview(env,stmt,settings,fileId,monthYear,plan));
}

const identityTypes = ['nin','passport','drivers_license'];
const maxIdentityBytes = 4*1024*1024;
const maxGuests = 12;
const guestIdentity = (id,person) => person===1 ? id : id+'/guest-'+person;
const identityPath = id => 'booking-id/'+id;
async function identityKey(env) {
  if (!env.IDENTITY_BUCKET || !/^[a-f0-9]{64}$/i.test(env.IDENTITY_KEY ?? '')) fail('Identity storage is temporarily unavailable.',503);
  const key = Uint8Array.from(env.IDENTITY_KEY.match(/../g),pair=>Number.parseInt(pair,16));
  return crypto.subtle.importKey('raw',key,'AES-GCM',false,['encrypt','decrypt']);
}
async function boundedForm(request) {
  const type = request.headers.get('Content-Type') ?? '';
  if (!type.startsWith('multipart/form-data;') || !request.body) fail('Attach the ID document.');
  const limit = maxIdentityBytes+16000;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(limit);
  let length = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    if (length+value.length>limit) {
      await reader.cancel();
      fail('Upload one ID document of 4 MB or less.',413);
    }
    bytes.set(value,length);
    length+=value.length;
  }
  try {
    return await new Response(bytes.subarray(0,length),{headers:{'Content-Type':type}}).formData();
  } catch { fail('The form could not be read. Attach the ID again.'); }
}
function identityContentType(bytes) {
  if ([137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v)) return 'image/png';
  if ([255,216,255].every((v,i)=>bytes[i]===v)) return 'image/jpeg';
  if ([37,80,68,70,45].every((v,i)=>bytes[i]===v)) return 'application/pdf';
  fail('Upload a JPG, PNG or PDF copy of the ID.');
}
async function storeIdentity(env,id,document,number) {
  const key = await identityKey(env);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const prefix = encode(number.padEnd(11,' '));
  const payload = new Uint8Array(prefix.length+document.length);
  payload.set(prefix);
  payload.set(document,prefix.length);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode(id)},key,payload);
  const object = new Uint8Array(iv.length+encrypted.byteLength);
  object.set(iv);
  object.set(new Uint8Array(encrypted),iv.length);
  await env.IDENTITY_BUCKET.put(identityPath(id),object);
}
async function readIdentity(env,id) {
  const key = await identityKey(env);
  const file = await env.IDENTITY_BUCKET.get(identityPath(id));
  if (!file) fail('This ID document is no longer available.',404);
  const object = new Uint8Array(await file.arrayBuffer());
  const plaintext = new Uint8Array(await crypto.subtle.decrypt(
    {name:'AES-GCM',iv:object.subarray(0,12),additionalData:encode(id)},key,object.subarray(12)));
  return {number:new TextDecoder().decode(plaintext.subarray(0,11)).trim(),document:plaintext.subarray(11)};
}
async function submitBooking(request, env, stmt, user) {
  const form = await boundedForm(request);
  const guestCount = Number(form.get('guestCount'));
  const bookedFor = form.get('bookedFor');
  if (!Number.isInteger(guestCount) || guestCount<1 || guestCount>maxGuests) fail('Choose between 1 and 12 staying guests.');
  if (!['self','someone_else'].includes(bookedFor)) fail('Choose who will stay at the apartment.');
  const whatsappInput = String(form.get('whatsapp') ?? '').trim();
  const callingCode = form.get('whatsappCountryCode');
  // Keep accepting the original field format from booking pages opened before this release.
  const whatsapp = callingCode===null ? whatsappNumber(whatsappInput) : bookingWhatsappNumber(callingCode,whatsappInput,parsePhoneNumber);
  if ((callingCode!==null || whatsappInput) && !whatsapp) fail('Enter a valid WhatsApp number and its country code, such as +234 or +44.');
  if (['guestName','idType','identityDocument'].some(field=>form.getAll(field).length!==1)) {
    fail('Add the lead staying guest’s name and one ID document.');
  }
  const name = requiredText(form.get('guestName'),'the staying guest’s legal name',120);
  const type = form.get('idType');
  if (!identityTypes.includes(type)) fail('Choose the staying guest’s ID type.');
  const number = type==='nin' ? String(form.get('idNumber') ?? '').trim() : '';
  if (type==='nin' && !/^\d{11}$/.test(number)) fail('Enter the 11-digit NIN of the ID holder.');
  const file = form.get('identityDocument');
  if (!(file instanceof Blob) || !file.size || file.size>maxIdentityBytes) fail('Upload one ID of 4 MB or less.');
  const document = new Uint8Array(await file.arrayBuffer());
  identityContentType(document);
  const blocked = await findBlocked(stmt,{name,phone:whatsapp,email:user.email});
  if (blocked?.sure) {
    await record(stmt,user,`Online booking stopped. ${blocked.name} is on the blocked list: ${blocked.reason}`,{room:String(form.get('room'))});
    fail(`We can’t take this booking online. Please contact MA Luxury on ${BUSINESS.phone}.`,403);
  }
  const room = await roomFor(stmt,form.get('room'),true);
  if (room.capacity && guestCount>room.capacity) fail(`This apartment accommodates up to ${room.capacity} guests.`);
  const arrival = form.get('arrival');
  const departure = form.get('departure');
  const id = crypto.randomUUID();
  const insert = bookingInsert(stmt,id,user.id,room,arrival,departure,'pending');
  const quote = quoteBooking(room,arrival,departure);
  const caution = room.cautionFeeKobo ?? 0;
  try {
    await storeIdentity(env,id,document,number);
    const [result] = await env.DB.batch([insert,stmt(
      'INSERT INTO booking_identity (booking,guest_name,booked_for,id_type,guest_count,whatsapp) SELECT id,?,?,?,?,? FROM bookings WHERE id=?',
      name,bookedFor,type,guestCount,whatsapp,id),numberInsert(stmt,id),
      ...(quote ? [stmt('INSERT INTO booking_prices (booking,total_kobo,priced_through,caution_kobo,discount_kobo) SELECT id,?,?,?,? FROM bookings WHERE id=?',
        quote.totalKobo,departure,caution,quote.discountKobo,id)] : [])]);
    if (!result.meta.changes) fail('This apartment is unavailable for those dates.',409);
  } catch (error) {
    try {
      if (!await stmt('SELECT id FROM bookings WHERE id=?',id).first()) await env.IDENTITY_BUCKET?.delete(identityPath(id));
    } catch { /* Keep the encrypted object if the booking state could not be verified. */ }
    throw error;
  }
  await recordBooking(stmt,user,'Online booking requested',id);
  return json({id,number:await bookingNumber(stmt,id),status:'pending',totalKobo:quote ? quote.totalKobo+caution : null,holdUntil:(await stmt('SELECT hold_until FROM bookings WHERE id=?',id).first())?.hold_until ?? null},201);
}

function serveMedia(request, [type, encoded]) {
  const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
  const headers = new Headers({
    'Content-Type':type,
    'X-Content-Type-Options':'nosniff',
    'Cache-Control':'private, max-age=300',
    'Content-Length':String(bytes.length)
  });
  const isVideo = type === 'video/mp4';
  if (isVideo) headers.set('Accept-Ranges','bytes');
  if (request.method === 'HEAD') return new Response(null,{headers});
  const range = isVideo && request.headers.get('Range');
  if (!range) return new Response(bytes,{headers});
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const start = match?.[1] ? Number(match[1]) : Math.max(0,bytes.length-Number(match?.[2]));
  const end = match?.[1] && match?.[2] ? Math.min(Number(match[2]),bytes.length-1) : bytes.length-1;
  if (!match || !Number.isSafeInteger(start) || start > end) {
    headers.set('Content-Range','bytes */'+bytes.length);
    headers.delete('Content-Length');
    return new Response(null,{status:416,headers});
  }
  headers.set('Content-Range',`bytes ${start}-${end}/${bytes.length}`);
  headers.set('Content-Length',String(end-start+1));
  return new Response(bytes.subarray(start,end+1),{status:206,headers});
}
// Public address printed on QR codes, whichever address the owner opened the dashboard from.

// Emails go out through Resend (resend.com) when RESEND_API_KEY and EMAIL_FROM are set in Vercel.
async function sendEmail(env, to, subject, text, html, replyTo, bcc, attachments) {
  const response = await fetch('https://api.resend.com/emails', {
    method:'POST', headers:{Authorization:`Bearer ${env.RESEND_API_KEY}`,'Content-Type':'application/json'},
    body:JSON.stringify({from:env.EMAIL_FROM, to:Array.isArray(to) ? to : [to], subject, text, html,
      ...(replyTo ? {reply_to:replyTo} : {}), ...(bcc ? {bcc:[bcc]} : {}), ...(attachments ? {attachments} : {})})
  });
  if (!response.ok) {
    const body = await response.text();
    let reason = body; try { reason = JSON.parse(body).message ?? body; } catch {}
    throw Object.assign(new Error(`Resend ${response.status}: ${String(reason).slice(0,300)}`), {reason:String(reason).slice(0,200)});
  }
}
/* ── Online payment with Bachs (docs.bachs.io) ──
   The dedicated merchant takes new checkouts once both MA Luxury credentials are present.
   The shared merchant continues to confirm checkouts created before the cutover.
   A guest pays on Bachs' hosted checkout; the booking is confirmed only after the server asks Bachs
   for the checkout (from the webhook, or when the guest returns), never on the browser's word. */
const bachsBase = secretKey => secretKey?.startsWith('sk_sandbox_') ? 'https://sandbox-api.bachs.io' : 'https://api.bachs.io';
const bachsMerchants = env => ({
  shared: {name:'shared',secretKey:env.BACHS_SECRET_KEY,webhookSecret:env.BACHS_WEBHOOK_SECRET},
  'ma-luxury': {name:'ma-luxury',secretKey:env.BACHS_MA_SECRET_KEY,webhookSecret:env.BACHS_MA_WEBHOOK_SECRET},
});
async function bachsSplit(env) {
  const {bachsSplitClient,payoutSplit,PayoutReview} = await import('./bachs-payout-split.mjs');
  const sandbox = env.BACHS_SECRET_KEY?.startsWith('sk_sandbox_')===true;
  return {split:payoutSplit(env.DB,bachsSplitClient(env.BACHS_SECRET_KEY),{sandbox}),PayoutReview,
    enabled:sandbox || env.BACHS_SPLIT_LIVE_READY==='yes',sandbox};
}
async function bachs(secretKey, method, path, body, idempotencyKey) {
  if (!secretKey) fail('Online payment isn’t switched on yet. Please contact MA Luxury to pay.',503);
  const response = await fetch(bachsBase(secretKey)+path, {method, body:body ? JSON.stringify(body) : undefined, headers:{
    Authorization:`Bearer ${secretKey}`, ...(body ? {'Content-Type':'application/json'} : {}),
    ...(idempotencyKey ? {'Idempotency-Key':idempotencyKey} : {})}});
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('Bachs', method, path, response.status, JSON.stringify(result).slice(0,500));
    fail(result.error_code==='ACCOUNT_NOT_ACTIVATED' ? 'Online payment isn’t switched on yet. Please contact MA Luxury to pay.'
      : 'We couldn’t reach the payment service. Please try again in a moment.', 502);
  }
  return result;
}
const nairaString = kobo => `${Math.floor(kobo/100)}.${String(kobo%100).padStart(2,'0')}`;
function koboFromString(value) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? '').trim());
  return match ? Number(match[1])*100 + Number((match[2] ?? '0').padEnd(2,'0')) : null;
}
async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey('raw', encode(secret), {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, encode(message)));
}
// X-Bachs-Signature-V2: "t=<unix seconds>,v1=<hex HMAC-SHA256 of `${t}.${raw body}`>" (several v1 during secret rotation).
async function bachsSignatureValid(request, raw, secret) {
  let timestamp = request.headers.get('X-Bachs-Timestamp'); const signatures = [];
  const v2 = request.headers.get('X-Bachs-Signature-V2');
  if (v2) for (const part of v2.split(',')) {
    const [name, value] = part.trim().split('=');
    if (name==='t') timestamp = value; else if (name==='v1' && value) signatures.push(value);
  }
  if (!signatures.length && request.headers.get('X-Bachs-Signature')) signatures.push(request.headers.get('X-Bachs-Signature'));
  if (!/^\d+$/.test(timestamp ?? '') || Math.abs(Date.now()/1000 - Number(timestamp)) > 300 || !signatures.length) return false;
  const expected = await hmacHex(secret, `${timestamp}.${raw}`);
  for (const signature of signatures) if (await matches(signature.trim().toLowerCase(), expected)) return true;
  return false;
}
async function settleBachsCheckout(env, stmt, checkoutId, merchant) {
  const row = await stmt(`SELECT c.booking, c.merchant, c.amount_kobo, c.caution_kobo, b.room, b.arrival, b.departure, b.status AS booking_status, b.expired_at
    FROM bachs_checkouts c JOIN bookings b ON b.id=c.booking WHERE c.checkout_id=?`, checkoutId).first();
  if (!row || (merchant && row.merchant!==merchant)) return {paid:false, known:false};
  const session = await bachs(bachsMerchants(env)[row.merchant].secretKey, 'GET', '/v1/checkout-sessions/'+encodeURIComponent(checkoutId));
  const charge = session.charge ?? null;
  const paid = session.status==='completed' && (['succeeded','paid'].includes(session.payment_status)
    || ['succeeded','accepted','overpaid'].includes(String(charge?.status ?? '').toLowerCase()));
  if (!paid) {
    await stmt("UPDATE bachs_checkouts SET status=? WHERE checkout_id=? AND status<>'paid'", String(session.status ?? 'open'), checkoutId).run();
    return {paid:false, status:session.status};
  }
  const amount = koboFromString(charge?.amount_paid) ?? koboFromString(charge?.amount) ?? koboFromString(session.amount);
  if (String(session.currency ?? charge?.currency ?? '').toUpperCase()!=='NGN' || !amount) {
    console.error('Bachs checkout paid in an unexpected currency or amount', checkoutId, session.currency, session.amount);
    fail('Payment needs a manual check.', 500);
  }
  if (row.caution_kobo && amount < row.amount_kobo) {
    console.error('Bachs payment did not cover the checkout total including the caution deposit', checkoutId);
    fail('Payment needs a manual check.', 500);
  }
  // Only a newly recorded payment can reclaim expired dates. Do it in the same
  // write batch so retries cannot revive a booking already sent for review.
  const expiredRoom = row.booking_status==='cancelled' && row.expired_at
    ? await roomFor(stmt,row.room).catch(()=>null) : null;
  const conflicts = expiredRoom ? conflictingRooms(expiredRoom) : [];
  const paymentId = String(charge?.payment_id ?? charge?.id ?? checkoutId);
  const transaction = crypto.randomUUID();
  const now = new Date().toISOString();
  const results = await env.DB.batch([
    stmt(`INSERT INTO stay_transactions (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created,method)
      SELECT ?,b.id,'payment',? - CASE WHEN f.booking IS NULL THEN ? ELSE 0 END,?,?,b.account,?,?
      FROM bookings b LEFT JOIN caution_fees f ON f.booking=b.id WHERE b.id=? ON CONFLICT(kind,reference) DO NOTHING`,
      transaction, amount, row.caution_kobo, today(), 'Bachs '+paymentId, now, bachsMethod(charge, session), row.booking),
    ...(conflicts.length ? [stmt(`UPDATE bookings SET status='pending', expired_at=NULL, hold_until=?
      WHERE id=? AND status='cancelled' AND expired_at IS NOT NULL AND departure>?
      AND room=? AND arrival=? AND departure=?
      AND EXISTS (SELECT 1 FROM stay_transactions WHERE id=? AND booking=bookings.id)
      AND NOT EXISTS (SELECT 1 FROM calendar_reservations WHERE id<>? AND room IN (${placeholders(conflicts)})
        AND ${occupying} AND ${reservationOverlap})`,
      new Date(Date.now()+holdMs).toISOString(),row.booking,today(),row.room,row.arrival,row.departure,
      transaction,row.booking,...conflicts,row.departure,row.arrival)] : []),
    ...(row.caution_kobo ? [stmt(`INSERT INTO caution_fees (booking,amount_kobo,status,collected_by,collected_at,payment)
      SELECT b.id,?,'held',b.account,?,? FROM bookings b WHERE b.id=?
        AND EXISTS (SELECT 1 FROM stay_transactions WHERE id=?) ON CONFLICT(booking) DO NOTHING`,
      row.caution_kobo, now, transaction, row.booking, transaction)] : []),
    stmt(`UPDATE bookings SET status='confirmed' WHERE id=? AND status='pending'
      AND COALESCE((SELECT total_kobo FROM booking_prices WHERE booking=?),0)
        <= COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=?),0)`, row.booking, row.booking, row.booking),
    stmt("UPDATE bachs_checkouts SET status='paid', payment_id=? WHERE checkout_id=?", paymentId, checkoutId),
    stmt(`DELETE FROM stay_extensions WHERE booking=? AND (SELECT total_kobo FROM booking_prices WHERE booking=?)
      <= COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=?),0)`, row.booking, row.booking, row.booking)
  ]);
  // Only the first time this payment is recorded (the webhook and the guest's return can both arrive).
  const confirmedNow = results.at(-3).meta.changes>0; // confirmation precedes checkout and extension updates
  if (results[0].meta.changes) {
    const guest = await stmt('SELECT account AS id FROM bookings WHERE id=?',row.booking).first();
    await recordBooking(stmt,guest,`Online payment of ${receiptMoney(amount).replace('.00','')} received${confirmedNow ? ', booking confirmed' : ''}`,row.booking);
    if (confirmedNow) await bookingMail(env,stmt,row.booking,'confirmed');
    try { await emailReceipt(env, stmt, transaction); } catch (error) { console.error('Receipt email failed', error); }
    await whatsappReceiptFor(env, stmt, transaction);
  }
  const booking = await stmt('SELECT status,departure FROM bookings WHERE id=?', row.booking).first();
  return {paid:true, needsReview:booking?.status==='cancelled', confirmed:booking?.status==='confirmed', booking:row.booking, departure:booking?.departure};
}
/* ── Payment receipts: emailed to the guest whenever a stay payment is recorded (online or by the owner) ── */
const paymentMethods = {bank_transfer:'Bank Transfer', card:'Card', pos:'POS', cash:'Cash', online:'Online payment'};
const manualInvoiceAccount = {bank:'OPay', number:'6569494092'};
const receiptMoney = kobo => '₦'+(kobo/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
// Older desk bookings have no deposit quote. Use the apartment’s configured deposit unless one has been collected.
const bookingCaution = (room, quoted, collected) => collected ?? (quoted || room?.cautionFeeKobo || 0);
const receiptDay = iso => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(iso));
const receiptNumber = (paidOn, id) => `RCT-${paidOn.replaceAll('-','')}-${parseInt(id.replace(/-/g,'').slice(0,8),16)%9000+1000}`;
const bachsMethod = (charge, session) => {
  const value = String(charge?.payment_method_type ?? charge?.payment_method ?? charge?.channel ?? charge?.method ?? session?.payment_method_type ?? session?.payment_method ?? '');
  return /transfer|bank/i.test(value) ? 'bank_transfer' : /card/i.test(value) ? 'card' : 'online';
};
// The lines of a receipt or invoice for a stay: each price period at its regular nightly rate, and everything the guest
// was let off as the discount, with why: an offer from Prices, the long-stay discount, or a price agreed at the desk.
// A price above the regular one (or an apartment without prices) is one line for the whole stay.
async function stayLines(stmt, b, stayTotal) {
  const room = await roomFor(stmt, b.room).catch(() => null);
  const name = room?.name ?? b.room;
  const nights = Math.round((Date.parse(b.departure)-Date.parse(b.arrival))/86400000);
  const stay = room && b.priced_through ? regularStay(room, b.arrival, b.priced_through) : null;
  if (!stay || stay.totalKobo<stayTotal) {
    const discount = b.discount_kobo ?? 0, subtotal = stayTotal+discount;
    return {room, name, nights, stayTotal, discount, discountNote:'', subtotal,
      lines:[{description:name, nights, rate:Math.round(subtotal/nights), total:subtotal}]};
  }
  const described = stayLineDescriptions(name, stay);
  const lines = stay.lines.map((line, i) => ({description:described[i], nights:line.nights, rate:line.rateKobo, total:line.rateKobo*line.nights}));
  const discount = stay.totalKobo-stayTotal, website = quoteBooking(room, b.arrival, b.priced_through);
  const reasons = !discount ? [] : [
    ...(stay.offeredKobo<stay.totalKobo ? stay.offers : []),
    ...(website?.discountPercent && stayTotal<=website.totalKobo ? [longStayNote(website)] : []),
    // Any price other than the website's for this apartment and these nights was agreed: typed at the desk, changed
    // later, or kept from another apartment when the guest moved. Every discount says why.
    ...(stayTotal!==(website?.totalKobo ?? stay.offeredKobo) ? ['agreed price'] : [])];
  return {room, name, nights, stayTotal, discount, discountNote:reasons.join(', '), subtotal:stay.totalKobo, lines};
}
async function receiptFor(stmt, transactionId) {
  const t = await stmt(`SELECT t.id,t.amount_kobo,t.paid_on,t.method,b.id AS booking,b.room,b.arrival,b.departure,a.email,EXISTS (SELECT 1 FROM members WHERE account=a.id) AS member,COALESCE(i.guest_name,w.guest_name) AS guest_name,COALESCE(i.whatsapp,w.phone) AS whatsapp,p.total_kobo,p.priced_through,p.discount_kobo,
      COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=b.id),0) AS paid_kobo,
      f.amount_kobo AS caution_kobo, f.payment AS caution_payment
    FROM stay_transactions t JOIN bookings b ON b.id=t.booking JOIN accounts a ON a.id=b.account
    LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id LEFT JOIN booking_prices p ON p.booking=b.id
    LEFT JOIN caution_fees f ON f.booking=b.id
    WHERE t.id=? AND t.kind='payment'`, transactionId).first();
  if (!t) return null;
  const {name, nights, stayTotal, discount, discountNote, subtotal, lines} = await stayLines(stmt, t, t.total_kobo ?? t.paid_kobo);
  const caution = t.caution_kobo ?? 0;
  return {roomId:t.room, methodKey:t.method ?? 'bank_transfer', number:receiptNumber(t.paid_on,t.id), paidOn:t.paid_on, method:paymentMethods[t.method] ?? 'Bank Transfer',
    guestName:t.guest_name || t.email.split('@')[0], booking:await bookingNumber(stmt,t.booking), member:Boolean(t.member), guestEmail:hasEmail(t.email) ? t.email : '', guestWhatsapp:t.whatsapp ?? null,
    amount:t.amount_kobo+(t.caution_payment===t.id ? caution : 0), room:name,
    arrival:t.arrival, departure:t.departure, nights, lines,
    subtotal, discount, discountNote, tax:0, caution, total:stayTotal+caution, paid:t.paid_kobo+caution, balance:Math.max(0,stayTotal-t.paid_kobo)};
}
// The invoice for a booking (from the front desk's "Download invoice"): the invoice maker's page, filled in from what the
// booking says now. Its number is the booking number, so the same booking always gets the same invoice number.
async function bookingInvoice(stmt, bookingId) {
  const b = await stmt(`SELECT b.id,b.room,b.arrival,b.departure,b.status,a.email,COALESCE(i.guest_name,w.guest_name) AS guest_name,COALESCE(i.whatsapp,w.phone) AS phone,
      w.created,p.total_kobo,p.priced_through,p.discount_kobo,p.caution_kobo AS quoted_caution_kobo,f.amount_kobo AS caution_kobo,f.status AS deposit_status,
      COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=b.id),0) AS paid_kobo,
      (SELECT method FROM stay_transactions WHERE booking=b.id AND kind='payment' ORDER BY paid_on DESC, created DESC LIMIT 1) AS method,
      (SELECT paid_on FROM stay_transactions WHERE booking=b.id AND kind='payment' ORDER BY paid_on DESC, created DESC LIMIT 1) AS last_payment_date
    FROM bookings b JOIN accounts a ON a.id=b.account LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id
    LEFT JOIN booking_prices p ON p.booking=b.id LEFT JOIN caution_fees f ON f.booking=b.id
    WHERE b.id=? AND b.status<>'blocked'`, bookingId).first();
  if (!b) fail('Booking not found.',404);
  if (!b.total_kobo) fail('This booking has no price yet. Change the booking to add one, then download the invoice.',409);
  const {room, name, nights, stayTotal, discount, discountNote, subtotal, lines} = await stayLines(stmt, b, b.total_kobo);
  // The refundable caution deposit is always on the invoice: what was collected, else what the booking owes (set when
  // booked online), else the apartment's usual deposit (₦50,000 for MA Luxury apartments). Until collected it is owed.
  const refunded = b.deposit_status==='refunded';
  const collected = refunded ? 0 : b.caution_kobo ?? null;
  const caution = bookingCaution(room,b.quoted_caution_kobo,collected);
  const owedCaution = collected===null ? caution : 0;
  const number = await bookingNumber(stmt, b.id), email = hasEmail(b.email) ? b.email : '';
  return {kind:'invoice', number:'INV-'+number, paidOn:b.created ? b.created.slice(0,10) : today(), method:paymentMethods[b.method] ?? 'Bank Transfer',
    transferAccount:b.created ? manualInvoiceAccount : null, refundedDeposit:refunded ? b.caution_kobo : 0,
    guestName:b.guest_name || email.split('@')[0] || 'Guest', contact:[email, b.phone && '+'+b.phone].filter(Boolean).join(' · '),
    booking:number, room:name, arrival:b.arrival, departure:b.departure, nights, lines,
    subtotal, discount, discountNote, tax:0, caution, total:stayTotal+caution, paid:b.paid_kobo+(collected ?? 0),
    balance:Math.max(0,stayTotal-b.paid_kobo)+owedCaution,
    // For the invoice maker's lookup by booking number (/api/booking-lookup).
    roomId:b.room, status:b.status, guestEmail:email, guestPhone:b.phone ?? '', methodKey:b.method ?? 'bank_transfer', paymentDate:b.last_payment_date?.slice(0,10) ?? ''};
}
function receiptEmail(r, withHouseRules = false) {
  const sans = "Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif", serif = "'Noto Serif','Droid Serif',Georgia,'Times New Roman',serif";
  const e = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  // r.kind 'invoice' (from the invoice maker) draws the same page as an invoice: what is owed rather than what was received.
  const invoice = r.kind==='invoice', heading = invoice ? 'Invoice' : 'Receipt';
  const paid = r.balance<=0, unpaid = invoice && !paid && r.paid<=0;
  const transferAccount = unpaid ? r.transferAccount : null;
  const stamp = paid ? '#3da25e' : unpaid ? '#d0473b' : '#edb12d', stampText = paid ? 'PAID' : unpaid ? 'UNPAID' : 'PART PAID';
  const contact = r.contact ?? (r.guestEmail || (r.guestWhatsapp ? '+'+r.guestWhatsapp : 'Walk-in guest'));
  // The discount is taken off, so it shows as a minus, with why when known ("Christmas offer, long stay 5%").
  const off = r.discount ? '−'+receiptMoney(r.discount) : receiptMoney(0), why = r.discount && r.discountNote ? r.discountNote : '';
  const label = text => `<div style="font:700 13px/1.3 ${sans};letter-spacing:1.6px;color:#8c8b89;text-transform:uppercase">${text}</div>`;
  const reference = r.invoiceNumber ? `<div style="font:400 12px/1.5 ${sans};color:#77756f;padding-top:10px">Invoice ${e(r.invoiceNumber)}</div>` : '';
  const small = text => `<div style="font:400 11px/1.7 ${sans};color:#676662">${text}</div>`;
  const total = (name, amount) => `<tr><td style="padding:9px 0;font:400 12px/1.4 ${sans};color:#77756f">${name}</td><td align="right" style="padding:9px 0;font:700 12px/1.4 ${sans};color:#222">${amount}</td></tr>`;
  const rule = (height, color) => `<tr><td colspan="2" style="padding:0"><div style="height:${height}px;background:${color};font-size:0;line-height:0">&nbsp;</div></td></tr>`;
  const big = (name, amount) => `<tr><td style="padding:16px 0;font:400 15px/1.3 ${serif};letter-spacing:1.5px;color:#222">${name}</td><td align="right" style="padding:16px 0;font:700 19px/1.3 ${sans};color:#8c6d1b">${amount}</td></tr>`;
  const th = (text, align, first) => `<th align="${align}" class="cell" style="padding:12px 10px;background:#111;font:700 10px/1.3 ${sans};letter-spacing:1px;color:#ddc474;text-transform:${text==='Days'?'none':'uppercase'};${first?'':'border-left:1px solid #262626;'}">${text}</th>`;
  const td = (text, align) => `<td align="${align}" class="cell" style="padding:16px 10px;border-bottom:1px solid #d5d3cd;font:700 12px/1.4 ${sans};color:#111">${text}</td>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif:wght@400;700&family=Roboto:wght@400;700&display=swap" rel="stylesheet">
<style>@media (max-width:540px){.hpad{padding:34px 26px 34px!important}.bpad{padding-left:24px!important;padding-right:24px!important}.title{font-size:20px!important;letter-spacing:.5px!important}.col{display:block!important;width:100%!important;padding:0 0 22px!important}.stay td{display:block!important;width:100%!important;text-align:left!important}.stay td.dates{padding-top:10px!important}.cell{padding-left:6px!important;padding-right:6px!important}}</style>
</head><body style="margin:0;padding:0;background:#f6f5f0;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${heading} ${e(r.number)} · ${invoice ? `Total ${e(receiptMoney(r.total))}` : `${e(receiptMoney(r.paid))} received`} · Balance ${e(receiptMoney(r.balance))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f5f0"><tr><td align="center" style="padding:14px 0 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%">
<tr><td style="padding:0 12px">
  <div style="background:#ffb001;border-radius:3px 3px 60px 60px;padding-bottom:11px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" background="${SITE}/email/receipt-header.jpg" bgcolor="#363636" style="background:#363636 url('${SITE}/email/receipt-header.jpg') center/cover no-repeat;border-radius:3px 3px 58px 58px">
  <tr><td class="hpad" style="padding:44px 44px 42px">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr>
      <td valign="middle" width="48"><img src="${SITE}/email/receipt-logo.png" width="48" height="48" alt="MA Luxury" style="display:block;border:0;border-radius:6px"></td>
      <td valign="middle" style="padding-left:13px"><div class="title" style="font:700 25px/1.15 ${serif};letter-spacing:1.2px;color:#f1f1f1">M.A Luxury Apartments</div>
        <div style="font:400 11px/1.4 ${sans};color:#8a8a8a;padding-top:3px">Where Luxury Meets Comfort</div></td>
    </tr></table>
    <div style="font:700 21px/1.2 ${sans};color:#ffffff;padding-top:30px">${heading.toUpperCase()}</div>
    <div style="font:700 12px/1.4 ${sans};color:#edb12d;padding-top:3px">#${e(r.number)}</div>
    <div style="padding-top:9px"><span style="display:inline-block;border:2px solid ${stamp};border-radius:5px;padding:3px 12px;font:700 11px/1.3 ${sans};letter-spacing:2px;color:${stamp};transform:rotate(-4deg)">${stampText}</span></div>
  </td></tr></table>
  </div>
</td></tr>
<tr><td style="padding:26px 12px 0"><div style="height:2px;background:#9a8035;background-image:linear-gradient(90deg,#131210 0%,#8b7633 30%,#c9aa48 50%,#8b7633 70%,#131210 100%);font-size:0;line-height:0">&nbsp;</div></td></tr>
<tr><td class="bpad" style="padding:42px 57px 0">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td valign="top" style="padding-right:30px">${label(invoice ? 'Invoice date' : 'Date paid')}<div style="font:700 13px/1.4 ${sans};color:#222;padding-top:12px">${e(receiptDay(r.paidOn))}</div></td>
    <td valign="top">${label('Payment method')}<div style="font:700 13px/1.4 ${sans};color:#222;padding-top:12px">${e(r.method)}</div></td>
  </tr></table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:42px"><tr>
    <td valign="top" width="50%" class="col" style="padding-right:12px">${label('From')}<div style="font:700 15px/1.4 ${sans};color:#111;padding:7px 0 8px">${BUSINESS.name}</div>
      ${small(BUSINESS.bookingEmail)}${small(BUSINESS.infoEmail)}${small(BUSINESS.phone)}${small(BUSINESS.address)}</td>
    <td valign="top" width="50%" class="col">${label('Bill to')}<div style="font:700 15px/1.4 ${sans};color:#111;padding:7px 0 8px">${e(r.guestName)}</div>
      ${contact ? small(e(contact)) : ''}</td>
  </tr></table>
  <div style="height:1px;background:#e2e0da;margin:38px 0 30px;font-size:0;line-height:0">&nbsp;</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="stay"><tr>
    <td valign="top">${label('Stay duration')}${r.booking ? `<div style="font:400 12px/1.5 ${sans};color:#77756f;padding-top:10px">Booking number<br><b style="font-size:15px;letter-spacing:1px;color:#111">${e(r.booking)}</b></div>` : ''}${reference}</td>
    <td valign="top" align="right" class="dates" style="font:400 12px/1.75 ${sans};color:#77756f;white-space:nowrap">
      Check-in: <b style="color:#55534e">${e(receiptDay(r.arrival))}</b><br>Check-out: <b style="color:#55534e">${e(receiptDay(r.departure))}</b><br>Duration: <b style="color:#55534e">${r.nights} ${r.nights===1?'night':'nights'}</b></td>
  </tr></table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:38px;border-collapse:collapse">
    <tr>${th('Description','left',true)}${th('Days','right')}${th('Price','right')}${th('Total','right')}</tr>
    ${r.lines.map(line => `<tr>${td(e(line.description),'left')}${td(line.nights,'right')}${td(receiptMoney(line.rate),'right')}${td(receiptMoney(line.total),'right')}</tr>`).join('')}
  </table>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:26px">
    ${total('Subtotal',receiptMoney(r.subtotal))}${total(why ? `Discount <span style="color:#a3a19b">(${e(why)})</span>` : 'Discount',off)}${total('Tax',receiptMoney(r.tax))}${r.refundedDeposit ? total('Caution deposit refunded ('+receiptMoney(r.refundedDeposit)+')',receiptMoney(0)) : total('Refundable caution deposit',receiptMoney(r.caution))}
    ${rule(1,'#77756f')}${big('TOTAL',receiptMoney(r.total))}${rule(2,'#c7a230')}
    ${total('Deposit Paid',receiptMoney(r.paid))}
    ${rule(1,'#77756f')}${big('BALANCE DUE',receiptMoney(r.balance))}${rule(2,'#c7a230')}
  </table>
  <div style="height:1px;background:#e2e0da;margin:44px 0 30px;font-size:0;line-height:0">&nbsp;</div>
  ${label(invoice ? 'Payment method' : 'Payment received via')}<div style="font:400 12px/1.5 ${sans};color:#676662;padding-top:8px">${e(r.method)}</div>
  ${transferAccount ? `<div style="margin-top:16px">${label('Bank transfer details')}<div style="font:700 13px/1.5 ${sans};color:#222;padding-top:8px">${e(transferAccount.bank)} · Account number ${e(transferAccount.number)}</div></div>` : ''}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px"><tr><td align="right">
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center">
      <img src="${SITE}/email/receipt-signature.png" width="86" height="37" alt="" style="display:block;border:0;margin:0 auto">
      <div style="font:700 19px/1.2 ${serif};color:#111;padding-top:1px">Management</div>
    </td></tr></table>
  </td></tr></table>
</td></tr>
<tr><td style="padding:40px 12px 0"><div style="height:2px;background:#a3831c;font-size:0;line-height:0">&nbsp;</div></td></tr>
${withHouseRules ? '<tr><td align="center" style="padding:24px 28px 0;color:#555">Please read the attached guest house rules before your stay.</td></tr>' : ''}
<tr><td align="center" style="padding:40px 24px 56px;font:700 13px/1.5 ${serif};color:#f4b11a">Thank you for choosing M.A Luxury Apartments.</td></tr>
</table></td></tr></table></body></html>`;
  const text = [`M.A Luxury Apartments — ${heading} #${r.number}`, stampText, '',
    `${invoice ? 'Invoice date' : 'Date paid'}: ${receiptDay(r.paidOn)}`, `Payment method: ${r.method}`, '', `Bill to: ${r.guestName}${r.guestEmail ? ` (${r.guestEmail})` : ''}`,
    `Check-in: ${receiptDay(r.arrival)}  Check-out: ${receiptDay(r.departure)}  Duration: ${r.nights} ${r.nights===1?'night':'nights'}`, ...(r.booking ? [`Booking number: ${r.booking}`] : []), ...(r.invoiceNumber ? [`Invoice: ${r.invoiceNumber}`] : []), '',
    ...r.lines.map(line => `${line.description}: ${line.nights} × ${receiptMoney(line.rate)} = ${receiptMoney(line.total)}`), '',
    `Subtotal: ${receiptMoney(r.subtotal)}`, `Discount${why ? ` (${why})` : ''}: ${off}`, `Tax: ${receiptMoney(r.tax)}`, r.refundedDeposit ? `Caution deposit refunded: ${receiptMoney(r.refundedDeposit)}` : `Refundable caution deposit: ${receiptMoney(r.caution)}`,
    `TOTAL: ${receiptMoney(r.total)}`, `Deposit Paid: ${receiptMoney(r.paid)}`, `BALANCE DUE: ${receiptMoney(r.balance)}`, '',
    ...(transferAccount ? [`Bank transfer: ${transferAccount.bank}`, `Account number: ${transferAccount.number}`, ''] : []),
    `${BUSINESS.name} · ${BUSINESS.phone}`, `Bookings: ${BUSINESS.bookingEmail}`, `Other enquiries: ${BUSINESS.infoEmail}`, BUSINESS.address, '', ...(withHouseRules ? ['Please read the attached guest house rules before your stay.', ''] : []), 'Thank you for choosing M.A Luxury Apartments.'].join('\n');
  return [`Your M.A Luxury ${heading.toLowerCase()} #${r.number}`, text, html];
}
async function emailReceipt(env, stmt, transactionId) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return null;
  const receipt = await receiptFor(stmt, transactionId);
  if (!receipt) return null;
  if (!receipt.guestEmail) {   // A walk-in who gave no email: MA Luxury still gets its copy, and the guest's goes on WhatsApp.
    await sendEmail(env, BUSINESS.email, ...receiptEmail(receipt), BUSINESS.bookingEmail);
    return null;
  }
  // The guest gets the receipt; MA Luxury gets a hidden copy of every one.
  const copy = receipt.guestEmail.toLowerCase()===BUSINESS.email ? null : BUSINESS.email;
  await sendEmail(env, receipt.guestEmail, ...receiptEmail(receipt,true), BUSINESS.bookingEmail, copy, [houseRules]);
  await stmt('UPDATE stay_transactions SET receipt_sent=? WHERE id=?', new Date().toISOString(), transactionId).run();
  return receipt.guestEmail;
}
// The same receipt on the guest's WhatsApp (whatsapp.mjs). Never throws: the email receipt carries on either way.
async function whatsappReceiptFor(env, stmt, transactionId, resend = false) {
  try {
    const receipt = await receiptFor(stmt, transactionId);
    return receipt ? await whatsappReceipt(env, receipt, transactionId, {resend, money:receiptMoney, day:receiptDay}) : null;
  } catch (error) { console.error('WhatsApp receipt failed', error); return null; }
}
// "View receipt" in the WhatsApp message: the emailed receipt as a page the guest can save as a PDF.
async function receiptPage(env, link) {
  const stmt = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const transaction = await receiptFromLink(env, link);
  const receipt = transaction ? await receiptFor(stmt, transaction) : null;
  const headers = {'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
  if (!receipt) return new Response('This receipt link isn’t valid. Please contact M.A Luxury Apartments.', {status:404, headers:{...headers,'Content-Type':'text/plain; charset=utf-8'}});
  const html = receiptEmail(receipt)[2]
    .replace('</head>', `<title>Receipt ${receipt.number} · ${BUSINESS.name}</title><style>.save{text-align:center;padding:20px 16px 0}.save button{font:700 14px/1 Roboto,Arial,sans-serif;letter-spacing:.5px;color:#ddc474;background:#111;border:0;border-radius:6px;padding:14px 22px;cursor:pointer}.save button:focus-visible{outline:2px solid #c7a230;outline-offset:2px}@media print{.save{display:none}}</style></head>`)
    .replace(/<body([^>]*)>/, '<body$1><div class="save"><button type="button" onclick="print()">Save as PDF</button></div>');
  return new Response(html, {headers:{...headers,'Content-Type':'text/html; charset=utf-8'}});
}
// A made-up stay (a two-bedroom apartment for 3 nights from today) so the owner can see what guests receive.
function sampleReceipt() {
  const room = rooms.find(room => room.type==='two-bedroom');
  const arrival = today(), departure = new Date(Date.parse(arrival)+3*86400000).toISOString().slice(0,10);
  // Priced like a real booking: regular rates on the lines, any offer as the discount.
  const stay = regularStay(room, arrival, departure), price = quoteBooking(room, arrival, departure).totalKobo;
  const described = stayLineDescriptions(room.name, stay);
  const lines = stay.lines.map((line, i) => ({description:described[i], nights:line.nights, rate:line.rateKobo, total:line.rateKobo*line.nights}));
  const caution = room.cautionFeeKobo, subtotal = stay.totalKobo, discount = subtotal-price;
  return {number:receiptNumber(arrival, crypto.randomUUID()), paidOn:arrival, method:'Bank Transfer', nights:3, arrival, departure, lines,
    subtotal, discount, discountNote:discount ? stay.offers.join(', ') : '', tax:0, caution, total:price+caution, paid:price+caution, balance:0, booking:'AB123456'};
}
// A receipt or invoice the owner fills in by hand on /owner/invoice, drawn by receiptEmail like every other receipt.
// It records nothing: payments still go in through Finances.
const isoDay = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(Date.parse(value) || 0).toISOString().slice(0,10)===value;
function manualReceipt(data, knownBooking = false, previous = null) {
  const kind = data.kind==='invoice' ? 'invoice' : 'receipt';
  const money = (value, label) => {
    const text = String(value ?? '').replace(/[₦,\s]/g,'');
    if (!text) return 0;
    const kobo = koboFromString(text);
    if (kobo===null || kobo>99_999_999_999) fail(`Enter ${label} in naira, such as 50000 or 50000.50.`);
    return kobo;
  };
  const guestName = requiredText(data.guestName,'the guest’s name',80);
  const guestEmail = typeof data.guestEmail==='string' && data.guestEmail.trim() ? emailAddress(data.guestEmail) : '';
  const phone = typeof data.guestPhone==='string' ? data.guestPhone.trim() : '';
  const guestWhatsapp = phone ? whatsappNumber(phone) : null;
  if (phone && !guestWhatsapp) fail('Enter a valid WhatsApp number, such as 0803 123 4567 or +44 7700 900123.');
  if (!isoDay(data.arrival) || !isoDay(data.departure)) fail('Choose the check-in and checkout dates.');
  const nights = Math.round((Date.parse(data.departure)-Date.parse(data.arrival))/86400000);
  if (nights<1 || nights>366) fail('Checkout must be 1 to 366 nights after check-in.');
  if (!isoDay(data.date)) fail(`Choose the ${kind==='invoice' ? 'invoice date' : 'date it was paid'}.`);
  if (!Object.hasOwn(paymentMethods,data.method)) fail('Choose how it is paid.');
  const method = paymentMethods[data.method];
  if (!Array.isArray(data.lines) || !data.lines.length || data.lines.length>10) fail('Add one to ten lines.');
  const lines = data.lines.map((line, i) => {
    const description = requiredText(line?.description,`a description on line ${i+1}`,120);
    const days = Number(line?.nights);
    if (!Number.isInteger(days) || days<1 || days>366) fail(`Enter 1 to 366 days on line ${i+1}.`);
    const rate = money(line?.rate,`the price on line ${i+1}`);
    // An agreed flat price may not divide evenly into whole kobo per night.
    const old = previous?.lines[i];
    const total = old && old.rate===rate && old.nights===days ? old.total : rate*days;
    return {description, nights:days, rate, total};
  });
  const subtotal = lines.reduce((sum, line) => sum+line.total, 0);
  const discount = money(data.discount,'the discount'), tax = money(data.tax,'the tax'), caution = money(data.caution,'the caution deposit');
  const discountNote = typeof data.discountNote==='string' ? data.discountNote.trim().slice(0,60) : '';
  if (discount>subtotal) fail('The discount is more than the subtotal.');
  const total = subtotal-discount+tax+caution;
  const status = kind==='invoice' ? data.paymentStatus ?? 'auto' : 'auto';
  if (!['auto','unpaid','part_paid','paid'].includes(status)) fail('Choose a payment status.');
  const paid = status==='paid' ? total : status==='unpaid' ? 0 : money(data.paid,'the amount paid');
  if (paid>total) fail('The amount paid is more than the total.');
  if (status==='part_paid' && (paid===0 || paid===total)) fail('For part paid, enter an amount greater than zero and less than the total.');
  if (status==='unpaid' && total===0) fail('An unpaid invoice needs a balance due.');
  // The number keeps its last four digits while the owner edits, so the preview, PDF and email all match.
  const suffix = /^(?:RCT|INV)-\d{8}-(\d{4})$/.exec(String(data.number ?? ''))?.[1] ?? receiptNumber(data.date,crypto.randomUUID()).slice(-4);
  const booking = typeof data.booking==='string' ? data.booking.trim().toUpperCase().slice(0,20) : '';
  // With a real booking's number, the document is numbered after the booking (INV-AB123456), the same as its "Download invoice".
  const prefix = kind==='invoice' ? 'INV' : 'RCT';
  const number = knownBooking ? `${prefix}-${booking}` : `${prefix}-${data.date.replaceAll('-','')}-${suffix}`;
  return {kind, number, paidOn:data.date, method, methodKey:data.method, paymentStatus:status,
    roomId:typeof data.apartment==='string' ? data.apartment.slice(0,100) : '', transferAccount:manualInvoiceAccount,
    guestName, guestEmail, guestWhatsapp, contact:[guestEmail, guestWhatsapp && '+'+guestWhatsapp].filter(Boolean).join(' · '),
    booking, room:lines[0].description, arrival:data.arrival, departure:data.departure, nights, lines,
    subtotal, discount, discountNote, tax, caution, total, paid, amount:paid, balance:total-paid};
}
function paidInvoiceReceipt(invoice, paymentDate) {
  if (invoice.kind!=='invoice' || invoice.paid<=0 || invoice.balance!==0 || !paymentDate) return null;
  if (!isoDay(paymentDate) || paymentDate>today()) fail('Choose a valid payment date on or before today.');
  return {...invoice, kind:'receipt', number:invoice.number.replace(/^INV-/, 'RCT-'), invoiceNumber:invoice.number, paidOn:paymentDate};
}
// Booking and payment originals stay live. Saved versions are independent snapshots.
async function readDocument(stmt, source, id, version) {
  if (!id || typeof id!=='string') fail('Choose a document.');
  if (source==='invoice') return {doc:await bookingInvoice(stmt,id)};
  if (source==='receipt') {
    const doc = await receiptFor(stmt,id);
    if (!doc) fail('Receipt not found.',404);
    return {doc:{...doc,kind:'receipt'}};
  }
  if (!['saved','linked'].includes(source)) fail('Choose a saved document, booking or payment.');
  if (version!=null && (!Number.isSafeInteger(Number(version)) || Number(version)<1)) fail('Invalid document version.');
  const row = await stmt(`SELECT revision,body,
      (SELECT MAX(revision) FROM document_revisions WHERE document_id=?) AS latest
    FROM document_revisions WHERE document_id=? AND (? IS NULL OR revision=?)
      AND (?='saved' OR json_extract(body,'$.paymentDate')<>'')
    ORDER BY revision DESC LIMIT 1`,id,id,version ?? null,version ?? null,source).first();
  if (!row) fail('Document version not found.',404);
  const saved = JSON.parse(row.body);
  const doc = source==='linked' ? paidInvoiceReceipt(saved,saved.paymentDate) : saved;
  if (!doc) fail('Receipt not found.',404);
  return {doc,version:row.revision,latest:row.latest};
}
const documentEditor = r => ({
  kind:r.kind, number:r.number, booking:r.booking, guestName:r.guestName, guestEmail:r.guestEmail,
  guestPhone:r.guestPhone || r.guestWhatsapp || '', room:r.roomId, roomName:r.room, arrival:r.arrival, departure:r.departure,
  lines:r.lines, discount:r.discount, discountNote:r.discountNote, tax:r.tax, caution:r.caution, paid:r.paid,
  paymentStatus:r.paymentStatus ?? 'auto', date:r.paidOn, method:r.methodKey, paymentDate:r.paymentDate ?? ''
});
function documentResult(r, receipt) {
  return {html:receiptEmail(r)[2], number:r.number, kind:r.kind, guestName:r.guestName, whatsapp:r.guestWhatsapp, room:r.room,
    arrival:r.arrival, departure:r.departure, booking:r.booking, total:r.total, balance:r.balance,
    receiptAvailable:r.kind==='invoice' && r.paid>0 && r.balance===0,
    receipt:receipt ? {number:receipt.number, kind:receipt.kind, html:receiptEmail(receipt)[2]} : null};
}
async function saveDocument(stmt, user, r, previous, origin) {
  const id = origin?.source==='saved' ? origin.id : crypto.randomUUID();
  const version = origin?.source==='saved' ? previous.latest : 0;
  const body = JSON.stringify(r);
  if (version && version===previous.version && body===JSON.stringify(previous.doc)) return {source:'saved',id,version};
  // Two tabs cannot both append version N+1. A stale tab must reopen the latest revision.
  const result = await stmt(`INSERT INTO document_revisions (document_id,revision,created,created_by,body)
    VALUES (?,?,?,?,?) ON CONFLICT(document_id,revision) DO NOTHING`,id,version+1,new Date().toISOString(),user.id,body).run();
  if (!result.meta.changes) fail('This document has changed. Reopen the latest version before saving.',409);
  return {source:'saved',id,version:version+1};
}
async function documentHistory(all, params) {
  const q = (params.get('q') || '').trim().toLowerCase().slice(0,100);
  const source = params.get('source') || '';
  const offset = Math.max(0,parseInt(params.get('offset'),10) || 0), limit = 10;
  // Payment numbers use a fragment of the transaction UUID. Resolve the suffix
  // for a specific day so searching by receipt number works before pagination.
  const match = /^rct-(\d{4})(\d{2})(\d{2})-/.exec(q);
  let paymentIds = [];
  if (match && (!source || source==='receipt')) {
    const day = match.slice(1).join('-');
    const payments = await all("SELECT id FROM stay_transactions WHERE kind='payment' AND paid_on=?",day);
    paymentIds = payments.filter(t=>receiptNumber(day,t.id).toLowerCase().startsWith(q)).map(t=>t.id);
  }
  const rows = await all(`WITH stays AS (
    SELECT b.id,b.arrival,b.room,n.number AS booking,COALESCE(w.created,n.created,b.arrival) AS created,
      COALESCE(i.guest_name,w.guest_name,a.email) AS guest
    FROM bookings b JOIN accounts a ON a.id=b.account LEFT JOIN booking_numbers n ON n.booking=b.id
      LEFT JOIN walk_in_bookings w ON w.booking=b.id LEFT JOIN booking_identity i ON i.booking=b.id
    WHERE b.status<>'blocked'
  ), versions AS (
    SELECT 'saved' AS source,document_id,revision FROM document_revisions
    UNION ALL
    SELECT 'linked',document_id,revision FROM document_revisions WHERE json_extract(body,'$.paymentDate')<>''
  ), latest AS (
    SELECT source,document_id,MAX(revision) AS revision,group_concat(revision) AS versions
    FROM versions GROUP BY source,document_id
  ), docs AS (
    SELECT source,document_id AS id,revision AS version,versions,created,
      CASE WHEN source='linked' THEN 'receipt' ELSE json_extract(body,'$.kind') END AS kind,
      CASE WHEN source='linked' THEN replace(json_extract(body,'$.number'),'INV-','RCT-') ELSE json_extract(body,'$.number') END AS number,
      json_extract(body,'$.booking') AS booking,json_extract(body,'$.guestName') AS guest,
      json_extract(body,'$.room') AS room,json_extract(body,'$.arrival') AS arrival,
      CASE WHEN source='linked' THEN json_extract(body,'$.paymentDate') ELSE json_extract(body,'$.paidOn') END AS paidOn
    FROM latest JOIN document_revisions USING(document_id,revision)
    UNION ALL
    SELECT 'invoice',s.id,0,NULL,s.created,'invoice','INV-'||s.booking,s.booking,s.guest,s.room,s.arrival,NULL
      FROM stays s JOIN booking_prices p ON p.booking=s.id WHERE p.total_kobo>0
    UNION ALL
    SELECT 'receipt',t.id,0,NULL,t.created,'receipt','RCT-'||replace(t.paid_on,'-',''),s.booking,s.guest,s.room,s.arrival,t.paid_on
      FROM stays s JOIN stay_transactions t ON t.booking=s.id WHERE t.kind='payment'
  ) SELECT * FROM docs WHERE (?='' OR source=? OR (?='saved' AND source='linked')) AND
    (instr(lower(guest),?) OR instr(lower(booking),?) OR instr(lower(number),?)
     OR (source='receipt' AND id IN (SELECT value FROM json_each(?))))
    ORDER BY created DESC,source,id LIMIT ? OFFSET ?`,source,source,source,q,q,q,JSON.stringify(paymentIds),limit+1,offset);
  const items = rows.slice(0,limit).map(row=>({
    ...row,number:row.source==='receipt' ? receiptNumber(row.paidOn,row.id) : row.number,
    versions:row.versions ? row.versions.split(',').map(Number).sort((a,b)=>b-a) : []
  }));
  return {items,more:rows.length>limit};
}
const emailPage = (heading, body, button, link, footer) => `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1c1a1b">
    <p style="margin:0 0 24px;font:italic 600 20px Georgia,serif;color:#721c3c">MA Luxury</p>
    <h1 style="margin:0 0 12px;font:600 24px Georgia,serif">${heading}</h1>
    <p style="margin:0 0 24px;line-height:1.55;color:#4a4447">${body}</p>
    <p style="margin:0 0 24px"><a href="${link}" style="display:inline-block;padding:14px 26px;border-radius:12px;background:#721c3c;color:#fff;font-weight:600;text-decoration:none">${button}</a></p>
    <p style="margin:0 0 8px;font-size:14px;line-height:1.5;color:#6b6468">${footer}</p>
  </div>`;
// Emails about a stay: confirmed, changed, and a reminder the day before check-in.
const htmlText = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const longDay = iso => new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(iso));
const detailRows = list => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;border-top:1px solid #ebe6e3">${list.map(([label,value])=>
  `<tr><td style="padding:11px 12px 11px 0;border-bottom:1px solid #ebe6e3;color:#6b6468;font-size:14px;vertical-align:top;white-space:nowrap">${label}</td><td style="padding:11px 0;border-bottom:1px solid #ebe6e3;font-size:15px;font-weight:600;text-align:right">${htmlText(value)}</td></tr>`).join('')}</table>`;
const mailPage = (heading, intro, list, footer, button) => `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1c1a1b">
    <p style="margin:0 0 24px;font:italic 600 20px Georgia,serif;color:#721c3c">MA Luxury</p>
    <h1 style="margin:0 0 12px;font:600 24px Georgia,serif">${heading}</h1>
    <p style="margin:0 0 20px;line-height:1.55;color:#4a4447">${htmlText(intro)}</p>${detailRows(list)}
    ${button ? `<p style="margin:0 0 24px"><a href="${button[1]}" style="display:inline-block;padding:14px 26px;border-radius:12px;background:#721c3c;color:#fff;font-weight:600;text-decoration:none">${button[0]}</a></p>` : ''}
    <p style="margin:0;font-size:14px;line-height:1.5;color:#6b6468">${footer}</p></div>`;
const bookingMails = {
  confirmed:['Your booking is confirmed','Thank you for booking with MA Luxury. Here are the details of your stay.'],
  changed:['Your booking has changed','We’ve updated your booking. These are the new details.'],
  reminder:['See you tomorrow','A reminder that your stay with MA Luxury starts tomorrow.']
};
/** Emails the guest about their booking. Returns the address, or null when nothing was sent. Never throws. */
async function bookingMail(env, stmt, booking, kind) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return null;
  let claimed = false;
  try {
    const b = await stmt(`SELECT b.id,b.room,b.arrival,b.departure,a.email,COALESCE(i.guest_name,w.guest_name) AS guest,COALESCE(i.guest_count,w.guest_count) AS guests,q.total_kobo,
        q.caution_kobo AS quoted_caution_kobo,f.amount_kobo AS caution_kobo
      FROM bookings b JOIN accounts a ON a.id=b.account LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id
      LEFT JOIN booking_prices q ON q.booking=b.id LEFT JOIN caution_fees f ON f.booking=b.id
      WHERE b.id=? AND b.status IN ('confirmed','checked_in')`,booking).first();
    if (!b || !hasEmail(b.email)) return null;
    if (kind!=='changed') {
      claimed = (await stmt('INSERT INTO booking_messages (booking,kind,sent_at) VALUES (?,?,?) ON CONFLICT(booking,kind) DO NOTHING',b.id,kind,new Date().toISOString()).run()).meta.changes>0;
      if (!claimed) return null;
    }
    const room = await roomFor(stmt,b.room);
    const [heading,intro] = bookingMails[kind];
    const nights = Math.round((Date.parse(b.departure)-Date.parse(b.arrival))/86400000);
    const caution = bookingCaution(room,b.quoted_caution_kobo,b.caution_kobo);
    const priceRows = b.total_kobo && kind!=='reminder' ? [
      ['Stay price',receiptMoney(b.total_kobo)],
      ...(caution ? [['Refundable caution deposit',receiptMoney(caution)],['Total including deposit',receiptMoney(b.total_kobo+caution)]] : [])
    ] : [];
    const list = [['Guest',b.guest],['Apartment',room.name],['Check-in',longDay(b.arrival)+', from 2 p.m.'],['Checkout',longDay(b.departure)+', by 11 a.m.'],
      ['Stay',`${nights} ${nights===1?'night':'nights'}${b.guests ? `, ${b.guests} ${b.guests===1?'guest':'guests'}` : ''}`],
      ...priceRows,
      ['Address',room.partner ? room.location : BUSINESS.address],['Booking number',await bookingNumber(stmt,b.id)]].filter(([,value])=>value);
    const footer = `Questions? Call or WhatsApp ${BUSINESS.phone}, or reply to this email.`;
    await sendEmail(env,b.email,kind==='reminder' ? `Your stay at ${room.name} starts tomorrow` : `${heading}: ${room.name}`,
      [heading,'',intro,'',...list.map(([label,value])=>`${label}: ${value}`),'',footer,'','MA Luxury'].join('\n'),
      mailPage(heading,intro,list,footer,['View my stay',SITE+'/account']),BUSINESS.bookingEmail);
    // Someone told today about a stay that starts by tomorrow doesn't need a reminder as well.
    if (kind!=='reminder' && b.arrival<=dateShift(today(),1)) {
      await stmt("INSERT INTO booking_messages (booking,kind,sent_at) VALUES (?,'reminder',?) ON CONFLICT(booking,kind) DO NOTHING",b.id,new Date().toISOString()).run();
    }
    return b.email;
  } catch (error) {
    console.error('Booking email failed',kind,error);
    if (claimed) try { await stmt('DELETE FROM booking_messages WHERE booking=? AND kind=?',booking,kind).run(); }   // so the next run tries again
      catch (cleanup) { console.error('Booking email could not be released',cleanup); }
    return null;
  }
}
/** Reminds guests who arrive tomorrow. Runs every morning, and again when the team opens the admin in case the morning run was missed. */
async function sendReminders(env, stmt, limit=50) {
  if (new Date().getUTCHours()<7) return 0;   // never before 8 a.m. in Lagos
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return 0;
  const due = (await stmt(`SELECT b.id FROM bookings b JOIN accounts a ON a.id=b.account WHERE b.status='confirmed' AND b.arrival=? AND a.email NOT LIKE '%@walk-in.invalid'
    AND NOT EXISTS (SELECT 1 FROM booking_messages m WHERE m.booking=b.id AND m.kind='reminder') LIMIT ?`,dateShift(today(),1),limit).all()).results;
  let sent = 0;
  for (const {id} of due) if (await bookingMail(env,stmt,id,'reminder')) sent++;
  return sent;
}
/** Tells MA Luxury about a guest's new request, or a staff member that one was given to them. */
async function requestMail(env, stmt, id, staff) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return false;
  try {
    const q = await stmt(`SELECT q.kind,q.details,q.needed_at,b.room,COALESCE(i.guest_name,w.guest_name) AS guest FROM guest_requests q JOIN bookings b ON b.id=q.booking
      LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id WHERE q.id=?`,id).first();
    const room = await roomFor(stmt,q.room);
    const when = q.needed_at ? `${longDay(q.needed_at.slice(0,10))}, ${q.needed_at.slice(11)}` : 'As soon as possible';
    const list = [['Apartment',room.name],['Guest',q.guest],['Needed',when],['Details',q.details]].filter(([,value])=>value);
    const intro = staff ? 'This guest request was given to you. Mark it done on your staff page when you finish.' : 'A guest has asked for something. Give it to a staff member from the Requests page.';
    const link = SITE+(staff ? '/staff' : '/owner/requests');
    await sendEmail(env,staff ?? BUSINESS.email,`${q.kind}: ${room.name}`,[q.kind,'',intro,'',...list.map(([label,value])=>`${label}: ${value}`),'',link].join('\n'),
      mailPage(htmlText(q.kind),intro,list,'MA Luxury staff only.',['Open requests',link]));
    return true;
  } catch (error) { console.error('Request email failed',error); return false; }
}
/** Asks a new guest to confirm their email. At most 4 links an hour. */
async function confirmationMail(env, stmt, account) {
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) return false;
  const now = Date.now(), secret = token();
  const saved = await stmt(`INSERT INTO email_confirmations (account,token,expires,sent_at) VALUES (?,?,?,?)
    ON CONFLICT(account) DO UPDATE SET token=excluded.token,expires=excluded.expires,
      sent=CASE WHEN sent_at>? THEN sent+1 ELSE 1 END,sent_at=CASE WHEN sent_at>? THEN sent_at ELSE excluded.sent_at END
    WHERE confirmed_at IS NULL AND (sent<4 OR sent_at<=?)`,account.id,await digest(secret),now+3*86400000,now,now-3600000,now-3600000,now-3600000).run();
  if (!saved.meta.changes) return false;
  const link = `${SITE}/confirm#token=${secret}`;
  try {
    await sendEmail(env,account.email,'Confirm your email for MA Luxury',`Hello,\n\nOpen this link to confirm your email address:\n\n${link}\n\nWe send your booking details and receipts to it. The link works for 3 days. If you didn't create an MA Luxury account, ignore this email.\n\nMA Luxury`,
      emailPage('Confirm your email','Tap the button to confirm this is your email address. We send your booking details and receipts to it.','Confirm my email',link,
        'The link works for 3 days. If you didn’t create an MA Luxury account, ignore this email.'));
    return true;
  } catch (error) { console.error('Confirmation email failed',error); return false; }
}
// Job roles the owner gives staff when inviting them. Every role uses the same staff portal.
const staffRoles = {housekeeping:'Housekeeping', front_desk:'Front desk', manager:'Manager', maintenance:'Maintenance', security:'Security', laundry:'Laundry'};
function inviteEmail(link, role) {
  const label = staffRoles[role];
  const yourRole = label ? ` Your role: ${label}.` : '';
  const text = `Hello,\n\nMA Luxury has invited you to join the team.${yourRole} Open this link to choose your password and see your schedule:\n\n${link}\n\nThe link expires in 48 hours. After that, ask MA Luxury to send a new one.\n\nNext time, sign in at ${SITE}/staff\n\nMA Luxury`;
  return ['You’re invited to join the MA Luxury team', text, emailPage('Join the MA Luxury team',
    `You’ve been invited to join the MA Luxury team.${label ? ` Your role: <strong>${label}</strong>.` : ''} In the staff portal you’ll see your schedule, clock in and out, and report issues. Tap the button to choose your password.`,
    'Set up my account', link,
    `The link expires in 48 hours. After that, ask MA Luxury to send a new one. Next time, sign in at <a href="${SITE}/staff" style="color:#721c3c">maluxuryapartments.com/staff</a>.`)];
}
function adminInviteEmail(link, name) {
  const text = `Hello ${name},\n\nYou have been added as an admin for MA Luxury. Open this link to choose your password:\n\n${link}\n\nThe link expires in 48 hours. After that, ask MA Luxury to send a new one.\n\nNext time, sign in at ${SITE}/owner\n\nMA Luxury`;
  return ['Your MA Luxury admin account', text, emailPage('Your MA Luxury admin account',
    `Hello ${htmlText(name)}, you’ve been added as an admin for MA Luxury. Tap the button to choose your password.`,
    'Set up my account', link,
    `The link expires in 48 hours. After that, ask MA Luxury to send a new one. Next time, sign in at <a href="${SITE}/owner" style="color:#721c3c">maluxuryapartments.com/owner</a>.`)];
}
function resetEmail(link) {
  const text = `Hello,\n\nSomeone asked to reset the password for your MA Luxury account. To choose a new password, open this link:\n\n${link}\n\nThe link works once and expires in 1 hour. If you didn't ask for this, you can ignore this email and your password stays the same.\n\nMA Luxury`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;color:#1c1a1b">
    <p style="margin:0 0 24px;font:italic 600 20px Georgia,serif;color:#721c3c">MA Luxury</p>
    <h1 style="margin:0 0 12px;font:600 24px Georgia,serif">Reset your password</h1>
    <p style="margin:0 0 24px;line-height:1.55;color:#4a4447">Someone asked to reset the password for your MA Luxury account. Tap the button to choose a new one.</p>
    <p style="margin:0 0 24px"><a href="${link}" style="display:inline-block;padding:14px 26px;border-radius:12px;background:#721c3c;color:#fff;font-weight:600;text-decoration:none">Choose a new password</a></p>
    <p style="margin:0 0 8px;font-size:14px;line-height:1.5;color:#6b6468">The link works once and expires in 1 hour. If you didn't ask for this, ignore this email and your password stays the same.</p>
  </div>`;
  return ['Reset your MA Luxury password', text, html];
}
const categories = {'guest':['Cleanliness','Amenities','Noise','Other'], 'staff':['Damage','Maintenance','Supplies','Environment','Other']};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (['GET','HEAD'].includes(request.method) && Object.hasOwn(media,url.pathname)) {
        const {mediaData} = await import('./media-data.mjs');   // loaded only when the server itself serves media
        return serveMedia(request,[media[url.pathname],mediaData[url.pathname]]);
      }
      if (request.method === 'GET' && Object.hasOwn(assets, url.pathname)) {
        const [type, body] = assets[url.pathname];
        return new Response(body, {headers:{'Content-Type':type,'X-Content-Type-Options':'nosniff'}});
      }
      if (request.method === 'GET' && /^\/$|^\/(stays|join|signup|account(?:\/(?:stays|membership|profile))?|owner(?:\/(?:partners|staff|caution-fees|finance|housekeeping|bookings|new-booking|log|reports|rooms|prices|occupancy|requests|blocked|admins|spending|invoice))?|staff(?:\/(?:activate|new-booking|log|requests|rooms))?|services|forgot|reset|confirm|room\/[a-z0-9-]+|apartment\/[a-z0-9-]+)\/?$/.test(url.pathname)) {
        // A filtered list (/stays?type=studio, or chosen dates) starts from the plain page, so the full list doesn't flash first.
        const ready = ['type','arrival','departure'].some(name=>url.searchParams.has(name)) ? null : pages[url.pathname.replace(/(.)\/$/,'$1')];
        return new Response(ready ?? shell, {headers:{
          // The page itself is the same for everyone (data comes from /api), so Vercel keeps a copy near the visitor until the next deploy.
          'Cache-Control':'public, max-age=0, must-revalidate','Vercel-CDN-Cache-Control':'max-age=86400',
          'Content-Type':'text/html; charset=utf-8','X-Frame-Options':'DENY','Referrer-Policy':/^\/(staff\/activate|reset|confirm)/.test(url.pathname) ? 'no-referrer' : 'same-origin',
          ...( /^\/(owner|staff)(?:\/|$)/.test(url.pathname) ? {'X-Robots-Tag':'noindex, nofollow'} : {} )
        }});
      }
      if (request.method === 'GET' && url.pathname.startsWith('/r/')) return await receiptPage(env, url.pathname.slice(3));
      if (!url.pathname.startsWith('/api/')) return json({error:'Page not found.'},404);
      return await api(request, env, url);
    } catch (error) {
      if (!error.status) console.error(error);
      return json({error:error.status ? error.message : 'Something went wrong. Please try again.'}, error.status ?? 500);
    }
  }
};

async function api(request, env, url) {
  const path = url.pathname;
  const get = request.method === 'GET';
  const stmt = (sql, ...args) => env.DB.prepare(sql).bind(...args);
  const all = async (sql, ...args) => (await stmt(sql, ...args).all()).results;
  if (path==='/api/integrations/make-it-sell/reservations') return marketplaceReservation(request,env,stmt);
  if (path==='/api/booking-sheet-sync/cron') {
    if (!get || !env.CRON_SECRET || !await matches(request.headers.get('Authorization') ?? '',`Bearer ${env.CRON_SECRET}`)) {
      fail('Unauthorised.',401);
    }
    const sheet = await import('./google-booking-sheet.mjs');
    return syncConnectedSheet(request,env,stmt,all,sheet,await sheetSettings(stmt));
  }
  if (path==='/api/reminders/cron') {
    if (!get || !env.CRON_SECRET || !await matches(request.headers.get('Authorization') ?? '',`Bearer ${env.CRON_SECRET}`)) fail('Unauthorised.',401);
    await stmt('DELETE FROM sign_in_failures WHERE at<?',Date.now()-86400000).run();
    return json({sent:await sendReminders(env,stmt)});
  }
  if (path==='/api/owner/payout-split/cron') {
    if (!get || !env.CRON_SECRET || !await matches(request.headers.get('Authorization') ?? '',`Bearer ${env.CRON_SECRET}`)) {
      fail('Unauthorised.',401);
    }
    const {split,enabled} = await bachsSplit(env);
    if (!enabled) return json({state:'off'});
    const result = await split.run();
    return json(result,result.state==='review' ? 409 : 200);
  }
  if (path==='/api/bachs/webhook') {
    if (request.method!=='POST') fail('Method not allowed.',405);
    const merchants = Object.values(bachsMerchants(env)).filter(merchant=>merchant.secretKey && merchant.webhookSecret);
    if (!merchants.length) fail('Payments are not configured.',503);
    const raw = await request.text();
    if (raw.length > 262144) fail('Request too large.',413);
    let verifiedMerchant;
    for (const merchant of merchants) {
      if (await bachsSignatureValid(request,raw,merchant.webhookSecret)) {
        verifiedMerchant = merchant.name;
        break;
      }
    }
    if (!verifiedMerchant) fail('Invalid signature.',401);
    let event; try { event = JSON.parse(raw); } catch { fail('Invalid request format.'); }
    const checkoutId = event?.data?.checkout_id;
    if (typeof checkoutId==='string' && ['checkout.completed','collection.succeeded'].includes(event.type)) await settleBachsCheckout(env,stmt,checkoutId,verifiedMerchant);
    else if (typeof checkoutId==='string' && event.type==='checkout.expired') {
      await stmt("UPDATE bachs_checkouts SET status='expired' WHERE checkout_id=? AND merchant=? AND status='open'",checkoutId,verifiedMerchant).run();
    }
    return json({received:true});
  }
  const operationalRooms = async () => (await all(partnerSelect+` WHERE p.published=1 OR EXISTS
    (SELECT 1 FROM bookings WHERE room=p.id) ORDER BY p.name`)).map(partnerRoom);
  if (get && path === '/api/rooms') {
    const [priced,partners] = await Promise.all([withPrices(stmt,rooms),all(partnerSelect+' WHERE p.published=1 ORDER BY p.name')]);
    return json({
    apartmentTypes,
    rooms:[...priced.map(room => {
      const video = '/previews/'+room.id+'.mp4';
      const photography = roomPhotography[room.id] ?? {scenes:[]};
      const hasPhoto = ({src}) => Object.hasOwn(media,src);
      const scenes = photography.scenes.filter(hasPhoto).map(scene =>
        scene.views ? {...scene,views:scene.views.filter(hasPhoto)} : scene
      );
      const extras = (photography.extras ?? []).filter(({src})=>Object.hasOwn(media,src));
      const photo = scenes[0]?.src ?? null;
      const gallery = [...new Set([...scenes,...extras].flatMap(({src,views})=>[src,...(views ?? []).map(view=>view.src)]))].filter(src=>src!==photo);
      return {...room,video:Object.hasOwn(media,video) ? video : null,photo,gallery,scenes};
    }), ...partners.map(partnerRoom)],
    legacyRooms,today:today(),demo:true
  });
  }
  const session = request.headers.get('Cookie')?.match(/(?:^|; )me_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  const cookie = (value, age) => ({'Set-Cookie':`me_session=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`});
  const sessionId = session && await digest(session);
  let [user] = await Promise.all([session ? stmt('SELECT a.id, a.email, a.role, a.staff_role, a.name FROM accounts a JOIN sessions s ON s.account=a.id WHERE s.id=? AND s.expires>? AND a.paused_at IS NULL', sessionId, Date.now()).first() : null,
    path==='/api/session' ? null : expireHolds(stmt,env)]);
  // Admins share the owner's role. The main one signs in with the details kept in Vercel, and is the only one who manages the others.
  if (user?.role==='owner') user.main = user.email===env.OWNER_EMAIL?.toLowerCase();
  if (get && path === '/api/availability') {
    const asked = url.searchParams.get('room');
    const room = allRooms.find(room=>room.id===asked) ?? await roomFor(stmt,asked,true);
    if (room.retired) fail('This apartment is no longer offered.',410);
    const conflicts = conflictingRooms(room);
    const start = today();
    const reservations = await all(
      `SELECT arrival, departure FROM calendar_reservations
       WHERE room IN (${placeholders(conflicts)}) AND ${occupying}
       AND departure>?
       ORDER BY arrival, departure`, ...conflicts, start
    );
    const blocked = [];
    for (const reservation of reservations) {
      const arrival = reservation.arrival < start ? start : reservation.arrival;
      const {departure} = reservation;
      const last = blocked.at(-1);
      if (last && arrival <= last.departure) {
        if (departure > last.departure) last.departure = departure;
      } else {
        blocked.push({arrival, departure});
      }
    }
    return json({today:start, blocked});
  }
  // Use the same date boundary for search and for reserving a room.
  if (get && path === '/api/free-rooms') {
    const arrival = url.searchParams.get('arrival') ?? '', departure = url.searchParams.get('departure') ?? '';
    const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
    if (!isDay(arrival) || !isDay(departure) || arrival<today() || departure<=arrival || departure>dateShift(arrival,90)) fail('Choose a check-in date from today and a checkout date after it, up to 90 nights.');
    const [busy,partnerRows] = await Promise.all([all(`SELECT DISTINCT room FROM calendar_reservations
      WHERE ${occupying} AND ${reservationOverlap}`,departure,arrival),all(partnerSelect+' WHERE p.published=1')]);
    const taken = new Set(busy.map(row=>row.room)), partners = partnerRows.map(partnerRoom);
    return json({free:[...rooms,...partners].filter(room=>!conflictingRooms(room).some(id=>taken.has(id))).map(room=>room.id)});
  }
  if (get && path === '/api/session') return json({user});
  if (get && path === '/api/owner/payout-preview') {
    if (user?.role!=='owner') fail('Owner access required.',403);
    if (!env.BACHS_SECRET_KEY) fail('Payments are not configured.',503);
    const {payoutPreview} = await import('./bachs-payout-preview.mjs');
    const preview = await payoutPreview(async path=>{
      const response = await fetch(bachsBase(env.BACHS_SECRET_KEY)+path, {headers:{Authorization:`Bearer ${env.BACHS_SECRET_KEY}`},
        redirect:'error', signal:AbortSignal.timeout(10000)});
      if (!response.ok) fail('Bachs payout information could not be read.',502);
      return response.json();
    }, async references=>{
      if (!references.length) return new Set();
      const rows = await all(`SELECT reference FROM bachs_checkouts WHERE reference IN (${references.map(()=>'?').join(',')})`, ...references);
      return new Set(rows.map(row=>row.reference));
    });
    return json(preview);
  }
  if (!get && path==='/api/bookings') {
    if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) fail('Invalid request.',403);
    if (!user) fail('Sign in to request this booking.',401);
    if (user.role!=='guest') fail('Guest account required.',403);
    return submitBooking(request,env,stmt,user);
  }

  const address = request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'local';
  // Become a member: a booking number, the guest's details and a copy of their NIN.
  if (!get && path==='/api/member-join') {
    if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) fail('Invalid request.',403);
    if (!user) fail('Sign in with the account you used to book before becoming a member.',401);
    if (user.role!=='guest') fail('Sign in with a guest account to become a member.',403);
    if (await stmt('SELECT 1 AS ok FROM members WHERE account=?',user.id).first()) fail('You’re already a member.',409);
    const form = await boundedForm(request);
    const stay = await stayByNumber({stmt,fail,digest,address},form.get('bookingNumber'));
    if (stay.account!==user.id) {
      if (stay.unclaimed && stay.atDesk) fail('Add this front-desk booking under My stays before joining.',409);
      failNotYours(stay,fail);
    }
    checkJoinable(stay,fail);
    const name = requiredText(form.get('name'),'your full name',120);
    const digits = whatsappNumber(form.get('phone')), phone = digits && parsePhoneNumber('+'+digits)?.isPossible() ? digits : null;
    if (!phone) fail('Check your phone number. For a number outside Nigeria, start with + and the country code.');
    const file = form.get('nin');
    if (!(file instanceof Blob) || !file.size || file.size>maxIdentityBytes) fail('Upload your NIN slip or card, up to 4 MB.');
    const document = new Uint8Array(await file.arrayBuffer());
    identityContentType(document);
    const ninId = 'member/'+user.id;
    await storeIdentity(env,ninId,document,'');
    let joined = false;
    try {
      const result = await stmt(`INSERT INTO members (account,booking,counts_from,joined_at) SELECT account,id,arrival,? FROM bookings
        WHERE id=? AND account=? AND status IN ('confirmed','checked_in','checked_out') ON CONFLICT DO NOTHING`,
        new Date().toISOString(),stay.id,user.id).run();
      joined = result.meta.changes>0;
      if (!joined) fail('This booking can’t be used to join. Please check your stays or ask the front desk for help.',409);
    } finally {
      // Keep the file only if another request made this account a member. A failure here must not hide the first error.
      if (!joined) try {
        if (!await stmt('SELECT 1 AS ok FROM members WHERE account=?',user.id).first()) await env.IDENTITY_BUCKET.delete(identityPath(ninId));
      } catch (error) { console.error('Unused NIN could not be removed for account '+user.id,error); }
    }
    await saveProfile(stmt,user.id,name,phone).run();
    await record(stmt,user,`Became a member with booking ${stay.number}`,{booking:stay.id});
    return json({number:stay.number},201);
  }
  if (path==='/api/booking-workbook') return importBookings(request,env,stmt,all,url,user);
  if (path==='/api/records-workbook') return importRecords(request,env,stmt,all,user);

  let data = {};
  if (!get) {
    if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) fail('Invalid request.',403);
    if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') fail('Invalid request format.');
    const raw = await request.text();
    if (raw.length > 10000) fail('Request too large.',413);
    try { data = JSON.parse(raw); } catch { fail('Invalid request format.'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Invalid request format.');
  }
  if (path==='/api/booking-sheet-sync') return bookingSheet(request,env,stmt,all,user,data);
  if (path==='/api/owner/payout-split') {
    if (user?.role!=='owner') fail('Owner access required.',403);
    const {split,PayoutReview,enabled,sandbox} = await bachsSplit(env);
    try {
      if (get && url.searchParams.get('check')==='1') {
        if (!enabled) fail('Live activation is waiting for the Bachs sandbox test.',409);
        await split.check();
        return json({readyToStart:true});
      }
      if (!get) {
        if (data.action==='start') {
          if (!enabled) fail('Live activation is waiting for the Bachs sandbox test.',409);
          await split.start();
        } else if (data.action==='pause') await split.pause();
        else fail('Unknown payout action.');
      }
    } catch (error) {
      if (error instanceof PayoutReview) fail(error.message,409);
      throw error;
    }
    return json({...await split.status(),enabled,sandbox});
  }
  if (!get && path === '/api/logout') {
    if (session) await stmt('DELETE FROM sessions WHERE id=?', await digest(session)).run();
    return json({},200,cookie('',0));
  }
  if (!get && path==='/api/staff-activate') {
    const email = emailAddress(data.email);
    const password = passwordValue(data.password);
    if (typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) fail('This invitation is invalid or expired.',400);
    const expected = 'invite:'+await digest(data.token)+':';
    const existing = await stmt("SELECT password FROM accounts WHERE role IN ('staff','owner') AND email=?",email).first();
    if (!existing?.password.startsWith(expected) || Number(existing.password.slice(expected.length)) <= Date.now()) {
      fail('This invitation is invalid or expired.',400);
    }
    const salt = token();
    const result = await stmt("UPDATE accounts SET password=? WHERE email=? AND role IN ('staff','owner') AND password=?",
      `${salt}:${await hash(password,salt)}`,email,existing.password).run();
    if (!result.meta.changes) fail('This invitation is invalid or expired.',400);
    // Signed in straight away: staff land on their schedule, admins on the dashboard.
    const account = await stmt('SELECT id,email,role FROM accounts WHERE email=?',email).first();
    await record(stmt,account,account.role==='owner' ? 'Became an admin and signed in' : 'Joined the team and signed in');
    const newToken = token();
    await stmt('INSERT INTO sessions VALUES (?,?,?)',await digest(newToken),account.id,Date.now()+86400000).run();
    return json({user:account},200,cookie(newToken,86400));
  }
  if (!get && path==='/api/password-forgot') {
    const email = emailAddress(data.email);
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) fail('Password reset by email isn’t available yet. Please contact MA Luxury.',503);
    // Guests, invited staff and added admins: the main admin's password (and the shared staff login) are set in Vercel.
    const account = await stmt("SELECT id,email FROM accounts WHERE email=? AND paused_at IS NULL AND (role='guest' OR (role IN ('staff','owner') AND password<>'' AND password NOT LIKE 'invite:%'))",email).first();
    const now = Date.now();
    // A guest added at the front desk has no password yet; this is how they set their first one.
    if (account && hasEmail(account.email) && (await stmt('SELECT COUNT(*) AS n FROM password_resets WHERE account=? AND created>?',account.id,now-3600000).first()).n < 3) {
      const secret = token();
      await stmt('DELETE FROM password_resets WHERE expires<=?',now).run();
      await stmt('INSERT INTO password_resets VALUES (?,?,?,?)',await digest(secret),account.id,now,now+3600000).run();
      // The same answer whether or not the address has an account, so nobody can use this to find out who stays here.
      // Someone setting a password on their way to joining goes back there afterwards.
      const next = /^\/join(\?booking=[A-Z]{2}\d{6})?$/.test(data.next ?? '') ? '?next='+encodeURIComponent(data.next) : '';
      try { await sendEmail(env,email,...resetEmail(`${SITE}/reset${next}#token=${secret}`)); } catch (error) { console.error('Password reset email failed', error); }
    }
    return json({});
  }
  if (!get && path==='/api/email-confirm') {
    if (data.token===undefined) {
      if (user?.role!=='guest') fail('Sign in to confirm your email.',401);
      if (!env.RESEND_API_KEY || !env.EMAIL_FROM) fail('We can’t send email right now. Please try again later.',503);
      if (!await confirmationMail(env,stmt,user)) fail('We’ve already sent you a few links. Check your spam folder, or try again in an hour.',429);
      return json({email:user.email});
    }
    const found = typeof data.token==='string' && /^[a-f0-9]{64}$/.test(data.token)
      ? await stmt('SELECT c.account,c.expires,c.confirmed_at,a.email FROM email_confirmations c JOIN accounts a ON a.id=c.account WHERE c.token=?',await digest(data.token)).first() : null;
    if (!found || (!found.confirmed_at && found.expires<=Date.now())) fail('This link has expired. Sign in and ask for a new one.');
    await stmt('UPDATE email_confirmations SET confirmed_at=COALESCE(confirmed_at,?) WHERE account=?',new Date().toISOString(),found.account).run();
    return json({email:found.email});
  }
  if (!get && path==='/api/pay') {
    if (!user) fail('Sign in to pay for your booking.',401);
    if (user.role!=='guest') fail('Guest account required.',403);
    const merchants = bachsMerchants(env);
    const dedicated = merchants['ma-luxury'];
    const merchant = dedicated.secretKey && dedicated.webhookSecret ? dedicated : merchants.shared;
    if (!merchant.secretKey) fail('Online payment isn’t switched on yet. Please contact MA Luxury to pay.',503);
    await expireHolds(stmt, env);
    const booking = typeof data.booking==='string' ? await stmt(`SELECT b.id,b.room,b.arrival,b.departure,b.status,q.total_kobo,
        CASE WHEN b.status='pending' AND NOT EXISTS (SELECT 1 FROM caution_fees f WHERE f.booking=b.id)
          THEN COALESCE(q.caution_kobo,0) ELSE 0 END AS caution_kobo,
        COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=b.id),0) AS paid_kobo
      FROM bookings b LEFT JOIN booking_prices q ON q.booking=b.id
      WHERE b.id=? AND b.account=? AND b.departure>? AND (b.status='pending' OR (b.status IN ('confirmed','checked_in')
        AND EXISTS (SELECT 1 FROM stay_extensions e WHERE e.booking=b.id AND e.hold_until>?)))`,
      data.booking, user.id, today(), new Date().toISOString()).first() : null;
    const extension = booking && booking.status!=='pending';
    if (!booking) fail('This booking can’t be paid online now. It may already be paid, or its 2-hour hold has ended.',409);
    const stayDue = (booking.total_kobo ?? 0) - booking.paid_kobo;
    const due = stayDue + booking.caution_kobo;
    if (stayDue <= 0 || due < 10000) fail('Please contact MA Luxury to pay for this booking.',409);
    // Send the guest back to a checkout that is still open instead of starting another one.
    const open = await stmt("SELECT url FROM bachs_checkouts WHERE booking=? AND status='open' AND amount_kobo=? AND caution_kobo=? AND expires_at>? ORDER BY created DESC",
      booking.id, due, booking.caution_kobo, new Date(Date.now()+10*60000).toISOString()).first();
    if (open) return json({url:open.url});
    const room = await roomFor(stmt, booking.room).catch(() => null);
    const reference = `MA-${booking.id.replaceAll('-','').slice(0,12).toUpperCase()}-${token().slice(0,6).toUpperCase()}`;
    const session = await bachs(merchant.secretKey, 'POST', '/v1/checkout-sessions', {
      pricing:{currency:'NGN', amount:nairaString(due), price_type:'fixed'},
      customer:{email:user.email},
      // An extension is paid from room services (the QR code), so the guest goes back there.
      success_url:`${SITE}/${extension ? 'services' : 'account'}`, cancel_url:`${SITE}/${extension ? 'services' : 'account'}`,
      reference, expires_in_minutes:60, payment_method_types:['NGN_CARD','NGN_BANK_TRANSFER'],
      metadata:{payout_site:'ma-luxury', booking:booking.id, apartment:room?.name ?? booking.room, arrival:booking.arrival, departure:booking.departure, ...(extension ? {extension:'yes'} : {})}
    }, reference);
    if (typeof session.checkout_url!=='string' || !/^https:\/\//.test(session.checkout_url) || typeof session.checkout_id!=='string') {
      console.error('Bachs checkout response without a URL', JSON.stringify(session).slice(0,500));
      fail('We couldn’t start the payment. Please try again in a moment.',502);
    }
    const expires = session.expires_at ?? new Date(Date.now()+60*60000).toISOString();
    await stmt('INSERT INTO bachs_checkouts (checkout_id,booking,reference,amount_kobo,caution_kobo,url,status,expires_at,created,merchant) VALUES (?,?,?,?,?,?,?,?,?,?)',
      session.checkout_id, booking.id, reference, due, booking.caution_kobo, session.checkout_url, 'open', expires, new Date().toISOString(), merchant.name).run();
    // Keep the dates while the guest pays: a bank transfer can take a while to arrive.
    const holdTo = new Date(Math.max(Date.now()+90*60000, Date.parse(expires)+30*60000 || 0)).toISOString();
    await stmt("UPDATE bookings SET hold_until=? WHERE id=? AND status='pending' AND hold_until<?", holdTo, booking.id, holdTo).run();
    await stmt('UPDATE stay_extensions SET hold_until=? WHERE booking=? AND hold_until<?', holdTo, booking.id, holdTo).run();
    return json({url:session.checkout_url});
  }
  if (!get && path==='/api/pay-check') {
    if (!user) fail('Sign in to see your payment.',401);
    const mine = typeof data.checkout==='string' && await stmt(
      'SELECT c.checkout_id FROM bachs_checkouts c JOIN bookings b ON b.id=c.booking WHERE c.checkout_id=? AND b.account=?', data.checkout, user.id).first();
    if (!mine) fail('Payment not found.',404);
    const result = await settleBachsCheckout(env, stmt, data.checkout);
    return json({paid:result.paid, needsReview:Boolean(result.needsReview), confirmed:Boolean(result.confirmed), status:result.status ?? null, departure:result.departure ?? null});
  }
  if (!get && path==='/api/password-reset') {
    const password = passwordValue(data.password);
    const expired = 'This reset link has expired or was already used. Ask for a new one.';
    if (typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) fail(expired);
    const id = await digest(data.token);
    const reset = await stmt("SELECT r.account, a.email, a.role FROM password_resets r JOIN accounts a ON a.id=r.account WHERE r.id=? AND r.expires>? AND (a.role='guest' OR (a.password<>'' AND a.password NOT LIKE 'invite:%')) AND a.paused_at IS NULL",id,Date.now()).first();
    if (!reset || !(await stmt('DELETE FROM password_resets WHERE id=?',id).run()).meta.changes) fail(expired);
    const salt = token();
    await stmt('UPDATE accounts SET password=? WHERE id=?',`${salt}:${await hash(password,salt)}`,reset.account).run();
    await stmt('DELETE FROM password_resets WHERE account=?',reset.account).run();
    await stmt('UPDATE email_confirmations SET confirmed_at=COALESCE(confirmed_at,?) WHERE account=?',new Date().toISOString(),reset.account).run();   // the link proved the address
    await stmt('DELETE FROM sessions WHERE account=?',reset.account).run();   // sign out everywhere else
    const newToken = token();
    await stmt('INSERT INTO sessions VALUES (?,?,?)',await digest(newToken),reset.account,Date.now()+86400000).run();
    return json({user:{id:reset.account,email:reset.email,role:reset.role}},200,cookie(newToken,86400));
  }
  if (!get && ['/api/signup','/api/login'].includes(path)) {
    const email = emailAddress(data.email);
    const password = passwordValue(data.password);
    // Wrong passwords are counted for this email from this connection, and for the connection as a whole,
    // so guessing stops but nobody can lock the owner out from somewhere else.
    const [source,pair] = await Promise.all([digest(path+'|'+address),digest(path+'|'+address+'|'+email)]);
    const since = Date.now()-(path==='/api/signup' ? 3600000 : 900000);
    const tries = async key => (await stmt('SELECT COUNT(*) AS n FROM sign_in_failures WHERE source=? AND at>?',key,since).first()).n;
    const count = key => stmt('INSERT INTO sign_in_failures (source,at) VALUES (?,?)',key,Date.now());
    if (path==='/api/signup' ? await tries(source)>=12 : await tries(pair)>=6 || await tries(source)>=40) {
      fail(path==='/api/signup' ? 'Too many new accounts from this connection. Try again in an hour.' : 'Too many wrong passwords. Wait 15 minutes, or reset your password.',429);
    }
    const wrong = async () => { await env.DB.batch([count(source),count(pair)]); fail('Email or password is incorrect.',401); };
    const existing = await stmt('SELECT * FROM accounts WHERE email=?',email).first();
    if (path === '/api/signup') {
      const profile = data.name===undefined ? null : requiredText(data.name,'your name',120);
      if (existing?.role==='guest' && !existing.password) fail('You already have a booking with this email. Use “Forgot password?” to set your password.',409);
      if (existing || [env.OWNER_EMAIL,env.STAFF_EMAIL].some(value => value?.toLowerCase() === email)) fail('This address is unavailable.',409);
      user = {id:crypto.randomUUID(),email,role:'guest'};
      const salt = token();
      const result = await stmt('INSERT INTO accounts (id,email,password,role) VALUES (?,?,?,?) ON CONFLICT(email) DO NOTHING',user.id,email,`${salt}:${await hash(password,salt)}`,user.role).run();
      if (!result.meta.changes) fail('This address is unavailable.',409);
      if (profile) await saveProfile(stmt,user.id,profile,null).run();
      await record(stmt,user,'Created an account');
      await count(source).run();
      await confirmationMail(env,stmt,user);
    } else {
      const role = ['owner','staff'].find(role => env[role.toUpperCase()+'_EMAIL']?.toLowerCase() === email && env[role.toUpperCase()+'_PASSWORD']);
      if (role) {
        if (!(await matches(password,env[role.toUpperCase()+'_PASSWORD']))) await wrong();
        await stmt('INSERT INTO accounts (id,email,password,role) VALUES (?,?,?,?) ON CONFLICT(email) DO UPDATE SET role=excluded.role,password=excluded.password',crypto.randomUUID(),email,'',role).run();
        user = await stmt('SELECT id,email,role FROM accounts WHERE email=?',email).first();
      } else {
        const [salt, expected] = (existing?.password || ':').split(':');
        if (!(await matches(await hash(password,salt),expected)) || !existing || salt==='invite') await wrong();
        if (existing.paused_at) fail('Your access is paused. Please speak to MA Luxury.',403);
        user = {id:existing.id,email,role:existing.role};
      }
      await stmt('DELETE FROM sign_in_failures WHERE source=?',pair).run();
      if (user.role!=='guest') await record(stmt,user,'Signed in');
    }
    const newToken = token();
    if (session) await stmt('DELETE FROM sessions WHERE id=?', await digest(session)).run();
    await stmt('INSERT INTO sessions VALUES (?,?,?)',await digest(newToken),user.id,Date.now()+86400000).run();
    return json({user},200,cookie(newToken,86400));
  }
  if (!user) fail('Sign in to continue.',401);
  const context = {path, get, url, data, user, env, stmt, all, json, fail, today, date, dates, requiredText, emailAddress, amountInKobo,
    phoneNumber:value=>{ const number = whatsappNumber(value); return number && parsePhoneNumber('+'+number)?.isPossible() ? number : null; },
    operationalRoom, operationalRooms, rooms, conflictingRooms, occupying, placeholders, bookingInsert, reservationOverlap, paymentMethods, findBlocked,
    bookingMail:(booking,kind)=>bookingMail(env,stmt,booking,kind), requestMail:(id,staff)=>requestMail(env,stmt,id,staff),
    sendReceipts:async transaction=>{
      let receipt = null;
      try { receipt = await emailReceipt(env,stmt,transaction); } catch (error) { console.error('Receipt email failed',error); }
      return {receipt, whatsapp:await whatsappReceiptFor(env,stmt,transaction)};
    }};
  const handled = await frontDesk(context) ?? await operations(context) ?? await memberRoutes({...context, digest, address,
    guestTotals:id=>stmt(guestSummary(true),id,id,id).first()});
  if (handled) return handled;
  if (get && path==='/api/cleaning') {
    if (!['owner','staff'].includes(user.role)) fail('Housekeeping access required.',403);
    const isOwner = user.role==='owner';
    const assignments = all(`SELECT c.*,p.name AS roomName${isOwner?',a.email AS staffEmail':''}
      FROM cleaning_assignments c LEFT JOIN partner_listings p ON p.id=c.room
      ${isOwner?'JOIN accounts a ON a.id=c.staff':"WHERE c.staff=? AND c.status<>'cancelled'"}
      ORDER BY c.work_date,c.start_time,c.id`,...(isOwner?[]:[user.id]));
    const turnovers = isOwner ? all(`SELECT t.booking,t.queued_at,b.room,b.departure,(SELECT number FROM booking_numbers WHERE booking=b.id) AS number,
      p.name AS roomName,c.id AS assignment,c.status AS cleaning_status,c.outcome,r.status AS report_status
      FROM checkout_cleaning t JOIN bookings b ON b.id=t.booking LEFT JOIN partner_listings p ON p.id=b.room
      LEFT JOIN cleaning_assignments c ON c.turnover=t.booking AND c.status<>'cancelled'
      LEFT JOIN reports r ON r.id=c.damage_report
      WHERE t.ready_at IS NULL AND (c.id IS NULL OR c.status IN ('scheduled','in_progress') OR c.outcome='damage')
      ORDER BY t.queued_at DESC`) : [];
    return json(await together({assignments,turnovers,today:today(),partnerRooms:isOwner ? operationalRooms() : []}));
  }
  if (!get && path==='/api/cleaning-assignment') {
    if (user.role!=='owner') fail('Owner access required.',403);
    if (typeof data.staff !== 'string') fail('Choose an active staff member.');
    const turnover = typeof data.turnover==='string' && data.turnover ? data.turnover : null;
    const checkout = turnover ? await stmt('SELECT b.room FROM checkout_cleaning t JOIN bookings b ON b.id=t.booking WHERE t.booking=?',turnover).first() : null;
    if (turnover && !checkout) fail('Checkout cleaning task not found.',404);
    const room = await operationalRoom(stmt,checkout?.room ?? data.room);
    if (room.retired && !turnover) fail('This apartment is no longer offered.',410);
    date(data.workDate);
    if (data.workDate<today()) fail('Choose today or a future date.');
    const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (typeof data.start !== 'string' || typeof data.end !== 'string' ||
      !timePattern.test(data.start) || !timePattern.test(data.end) || data.start>=data.end) fail('Choose a same-day end time after the start time.');
    const instructions = typeof data.instructions==='string' ? data.instructions.trim() : '';
    if (instructions.length>500) fail('Enter up to 500 characters for instructions.');
    const id = crypto.randomUUID();
    const result = await stmt(`INSERT INTO cleaning_assignments
      (id,staff,room,work_date,start_time,end_time,instructions,created_by,created_at,turnover)
      SELECT ?,a.id,?,?,?,?,?,?,?,? FROM accounts a WHERE a.id=? AND a.role='staff' AND a.password<>'' AND a.password NOT LIKE 'invite:%' AND a.paused_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM cleaning_assignments c WHERE c.staff=a.id AND c.work_date=?
        AND c.status IN ('scheduled','in_progress') AND c.start_time<? AND c.end_time>?)
      AND (? IS NULL OR NOT EXISTS (SELECT 1 FROM cleaning_assignments WHERE turnover=? AND status<>'cancelled'))`,
      id,room.id,data.workDate,data.start,data.end,instructions,user.id,new Date().toISOString(),turnover,
      data.staff,data.workDate,data.end,data.start,turnover,turnover).run();
    if (!result.meta.changes) fail('Check the staff schedule and whether this checkout task is already assigned.',409);
    await record(stmt,user,`Cleaning given to ${(await stmt('SELECT email FROM accounts WHERE id=?',data.staff).first()).email} for ${data.workDate}`,{room:room.id});
    return json({id},201);
  }
  if (!get && path==='/api/cleaning-action') {
    if (typeof data.id!=='string') fail('Choose a cleaning assignment.');
    let result;
    const now = new Date().toISOString();
    if (data.action==='cancel') {
      if (user.role!=='owner') fail('Owner access required.',403);
      result = await stmt("UPDATE cleaning_assignments SET status='cancelled' WHERE id=? AND status='scheduled'",data.id).run();
    } else if (data.action==='mark-ready') {
      if (user.role!=='owner') fail('Owner access required.',403);
      result = await stmt(`UPDATE cleaning_assignments SET outcome='ready' WHERE id=? AND status='completed' AND outcome='damage'
        AND EXISTS (SELECT 1 FROM reports WHERE id=cleaning_assignments.damage_report AND status='Resolved')`,data.id).run();
    } else if (data.action==='clock-in' || data.action==='clock-out') {
      if (user.role!=='staff') fail('Staff access required.',403);
      if (data.action==='clock-in') {
        result = await stmt(`UPDATE cleaning_assignments SET status='in_progress',clock_in=? WHERE id=? AND staff=?
          AND status='scheduled' AND work_date=? AND NOT EXISTS
          (SELECT 1 FROM cleaning_assignments WHERE staff=? AND status='in_progress')`,now,data.id,user.id,today(),user.id).run();
      } else {
        const assignment = await stmt("SELECT turnover FROM cleaning_assignments WHERE id=? AND staff=? AND status='in_progress'",
          data.id,user.id).first();
        if (!assignment) fail('Clock in before clocking out.',409);
        const outcome = assignment.turnover ? data.outcome : null;
        if (assignment.turnover && !['ready','damage'].includes(outcome)) fail('Choose Ready or Damage found.');
        const report = outcome==='damage' ? crypto.randomUUID() : null;
        const update = stmt(`UPDATE cleaning_assignments SET status='completed',clock_out=?,outcome=?,damage_report=?
          WHERE id=? AND staff=? AND status='in_progress'`,now,outcome,report,data.id,user.id);
        if (report) {
          const details = requiredText(data.details,'a damage description',2000);
          const [,changed] = await env.DB.batch([stmt(`INSERT INTO reports (id,account,room,category,details,created)
            SELECT ?,staff,room,'Damage',?,? FROM cleaning_assignments WHERE id=? AND staff=? AND status='in_progress'`,
            report,details,now,data.id,user.id),update]);
          result = changed;
        } else result = await update.run();
      }
    } else fail('Choose a valid schedule action.');
    if (!result.meta.changes) fail(data.action==='mark-ready' ? 'Resolve the damage report before marking the room ready.'
      : 'That action is unavailable. Staff can clock in on their scheduled date after finishing any active assignment.',409);
    const cleaned = await stmt('SELECT room,outcome FROM cleaning_assignments WHERE id=?',data.id).first();
    await record(stmt,user,{cancel:'Cleaning cancelled','mark-ready':'Apartment marked ready','clock-in':'Cleaning started','clock-out':`Cleaning finished${cleaned.outcome==='damage' ? ', damage found' : ''}`}[data.action],{room:cleaned.room});
    return json({});
  }
  if (get && path==='/api/staff-directory') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    const staff = await all("SELECT id,email,password,staff_role,paused_at FROM accounts WHERE role='staff' AND password<>'' ORDER BY email");
    return json({roles:staffRoles, staff:staff.map(({id,email,password,staff_role,paused_at})=>({
      id,email,role:staffRoles[staff_role] ? staff_role : null,
      status:password.startsWith('invite:') ? 'invited' : paused_at ? 'paused' : 'active',
      expires:password.startsWith('invite:') ? Number(password.split(':')[2]) : null
    }))});
  }
  if (!get && path==='/api/staff-invite') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    const email = emailAddress(data.email);
    if ([env.OWNER_EMAIL,env.STAFF_EMAIL].some(value=>value?.toLowerCase()===email)) fail('This address is reserved for your own sign-in. Use a different email.',409);
    // A new invitation names the role; resending one keeps the role already given.
    const role = Object.hasOwn(staffRoles, data.role ?? '') ? data.role : null;
    if (data.role!==undefined && !role) fail('Choose a role for this staff member.');
    const inviteToken = token();
    const expires = Date.now()+48*60*60*1000;
    // New address, a pending invitation (sent again) or a removed staff member (invited back).
    const result = await stmt(`INSERT INTO accounts (id,email,password,role,staff_role) VALUES (?,?,?,'staff',?)
      ON CONFLICT(email) DO UPDATE SET role='staff', password=excluded.password, paused_at=NULL, staff_role=COALESCE(excluded.staff_role,accounts.staff_role)
      WHERE (accounts.role='staff' AND accounts.password LIKE 'invite:%') OR (accounts.role IN ('staff','owner') AND accounts.password='')`,
      crypto.randomUUID(),email,`invite:${await digest(inviteToken)}:${expires}`,role).run();
    const given = (await stmt('SELECT staff_role FROM accounts WHERE email=?',email).first())?.staff_role;
    if (!result.meta.changes) {
      const existing = await stmt('SELECT role FROM accounts WHERE email=?',email).first();
      fail(existing?.role==='staff' ? 'This staff member has already activated their account.' : existing?.role==='owner' ? 'This person is already an admin.' : 'A guest account already uses this email address. Ask them for a different email.',409);
    }
    await record(stmt,user,`Invited ${email}${given ? ' as '+staffRoles[given] : ''}`);
    const link = new URL('/staff/activate',SITE);
    link.hash = new URLSearchParams({email,token:inviteToken}).toString();
    let emailed = false;
    if (env.RESEND_API_KEY && env.EMAIL_FROM) {
      try { await sendEmail(env,email,...inviteEmail(link.href, given)); emailed = true; }
      catch (error) { console.error('Staff invitation email failed', error); }
    }
    return json({email,link:link.href,expires,emailed,role:given ?? null},201);
  }
  if (!get && path==='/api/staff-role') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    if (!Object.hasOwn(staffRoles, data.role ?? '')) fail('Choose a role for this staff member.');
    const result = typeof data.id==='string' ? await stmt("UPDATE accounts SET staff_role=? WHERE id=? AND role='staff' AND password<>''",data.role,data.id).run() : null;
    if (!result?.meta.changes) fail('This staff member was removed.',404);
    await record(stmt,user,`${(await stmt('SELECT email FROM accounts WHERE id=?',data.id).first()).email} is now ${staffRoles[data.role]}`);
    return json({role:data.role});
  }
  // Switches a staff account off and on again. Their cleanings and history stay as they are.
  if (!get && path==='/api/staff-pause') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    if (typeof data.id!=='string' || typeof data.paused!=='boolean') fail('Choose a staff member.');
    const staff = await stmt("SELECT id,email FROM accounts WHERE id=? AND role='staff' AND password<>'' AND password NOT LIKE 'invite:%'",data.id).first();
    if (!staff) fail('This staff member has no active account.',404);
    await env.DB.batch([stmt('UPDATE accounts SET paused_at=? WHERE id=?',data.paused ? new Date().toISOString() : null,staff.id),
      ...(data.paused ? [stmt('DELETE FROM sessions WHERE account=?',staff.id)] : [])]);
    await record(stmt,user,`${data.paused ? 'Paused' : 'Restored'} access for ${staff.email}`);
    return json({email:staff.email});
  }
  if (!get && path==='/api/staff-remove') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    const staff = typeof data.id==='string' && await stmt("SELECT id,email FROM accounts WHERE id=? AND role='staff' AND password<>''",data.id).first();
    if (!staff) fail('This staff member was already removed.',404);
    await env.DB.batch([
      stmt("UPDATE accounts SET password='' WHERE id=? AND role='staff'",staff.id),
      stmt('DELETE FROM sessions WHERE account=?',staff.id),
      stmt('DELETE FROM password_resets WHERE account=?',staff.id),
      stmt("UPDATE cleaning_assignments SET status='cancelled' WHERE staff=? AND status='scheduled'",staff.id)
    ]);
    await record(stmt,user,`Removed ${staff.email} from staff`);
    return json({email:staff.email});
  }
  // Admins: people with their own name and password for this dashboard.
  if (path==='/api/admins') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    if (get) {
      const admins = await all("SELECT id,email,name,password,paused_at FROM accounts WHERE role='owner' AND (password<>'' OR email=?) ORDER BY name,email",env.OWNER_EMAIL?.toLowerCase() ?? '');
      return json({manage:user.main, admins:admins.map(({password,paused_at,...admin})=>({...admin,
        main:admin.email===env.OWNER_EMAIL?.toLowerCase(), you:admin.id===user.id,
        status:password.startsWith('invite:') ? 'invited' : paused_at ? 'paused' : 'active',
        expires:password.startsWith('invite:') ? Number(password.split(':')[2]) : null})).sort((a,b)=>b.main-a.main)});
    }
    if (data.action==='my-name') {
      const name = requiredText(data.name,'your name',80);
      await stmt('UPDATE accounts SET name=? WHERE id=?',name,user.id).run();
      return json({name});
    }
    if (!user.main) fail('Only the main admin can add or remove admins.',403);
    if (data.action==='invite') {
      const email = emailAddress(data.email), name = requiredText(data.name,'their name',80);
      if ([env.OWNER_EMAIL,env.STAFF_EMAIL].some(value=>value?.toLowerCase()===email)) fail('This address is reserved for your own sign-in. Use a different email.',409);
      // Someone already on the staff becomes an admin straight away, with the password they already have.
      const staff = await stmt("SELECT id,staff_role FROM accounts WHERE email=? AND role='staff' AND password<>'' AND password NOT LIKE 'invite:%'",email).first();
      if (staff) {
        await env.DB.batch([
          stmt("UPDATE accounts SET role='owner',name=?,staff_role=NULL WHERE id=? AND role='staff'",name,staff.id),
          stmt('DELETE FROM sessions WHERE account=?',staff.id),   // signed in again, they land on the admin dashboard
          stmt("UPDATE cleaning_assignments SET status='cancelled' WHERE staff=? AND status='scheduled'",staff.id)]);
        await record(stmt,user,`Made ${name} (${email}) an admin${staffRoles[staff.staff_role] ? `, from ${staffRoles[staff.staff_role]}` : ''}`);
        return json({email,name,promoted:true});
      }
      const inviteToken = token(), expires = Date.now()+48*60*60*1000;
      // A new address, an invitation sent again, or someone who was removed before.
      const result = await stmt(`INSERT INTO accounts (id,email,password,role,name) VALUES (?,?,?,'owner',?)
        ON CONFLICT(email) DO UPDATE SET role='owner', password=excluded.password, name=excluded.name, staff_role=NULL, paused_at=NULL
        WHERE (accounts.role IN ('owner','staff') AND accounts.password LIKE 'invite:%') OR (accounts.role IN ('owner','staff') AND accounts.password='')`,
        crypto.randomUUID(),email,`invite:${await digest(inviteToken)}:${expires}`,name).run();
      if (!result.meta.changes) {
        const existing = await stmt('SELECT role FROM accounts WHERE email=?',email).first();
        fail(existing?.role==='owner' ? 'This person is already an admin.' : existing?.role==='staff' ? 'This staff account is paused. Restore it on the Staff page first.'
          : 'A guest account already uses this email address. Ask them for a different email.',409);
      }
      await record(stmt,user,`Invited ${name} (${email}) as an admin`);
      const link = new URL('/staff/activate',SITE);
      link.hash = new URLSearchParams({email,token:inviteToken,admin:'1'}).toString();
      let emailed = false;
      if (env.RESEND_API_KEY && env.EMAIL_FROM) {
        try { await sendEmail(env,email,...adminInviteEmail(link.href,name)); emailed = true; }
        catch (error) { console.error('Admin invitation email failed', error); }
      }
      return json({email,name,link:link.href,expires,emailed},201);
    }
    const admin = typeof data.id==='string' && await stmt("SELECT id,email,name,password FROM accounts WHERE id=? AND role='owner' AND password<>''",data.id).first();
    if (!admin) fail('This admin was already removed.',404);
    const signOut = [stmt('DELETE FROM sessions WHERE account=?',admin.id), stmt('DELETE FROM password_resets WHERE account=?',admin.id)];
    if (data.action==='pause' || data.action==='restore') {
      if (admin.password.startsWith('invite:')) fail('This admin hasn’t set up their account yet.',409);
      await env.DB.batch([stmt('UPDATE accounts SET paused_at=? WHERE id=?',data.action==='pause' ? new Date().toISOString() : null,admin.id),...(data.action==='pause' ? signOut : [])]);
      await record(stmt,user,`${data.action==='pause' ? 'Paused' : 'Restored'} admin access for ${admin.name ?? admin.email}`);
    } else if (data.action==='remove') {
      // The row stays, so everything they did keeps their name.
      await env.DB.batch([stmt("UPDATE accounts SET password='' WHERE id=?",admin.id),...signOut]);
      await record(stmt,user,`Removed ${admin.name ?? admin.email} as an admin`);
    } else fail('Choose what to do with this admin.');
    return json({name:admin.name ?? admin.email});
  }
  if (get && path==='/api/my-spend') {
    if (user.role!=='guest') fail('Guest account required.',403);
    const summary = stmt(guestSummary(true),user.id,user.id,user.id).first();
    const byBooking = all(`SELECT t.booking,SUM(CASE WHEN t.kind='payment' THEN t.amount_kobo ELSE -t.amount_kobo END) AS net_kobo
      FROM stay_transactions t JOIN bookings b ON b.id=t.booking WHERE b.account=? GROUP BY t.booking`,user.id);
    return json(await together({summary,byBooking}));
  }
  if (get && path==='/api/finance') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const {start,end} = dayRange(url);
    const customerId = url.searchParams.get('customer');
    const ledgerScope = customerId ? ' AND b.account=?' : '';
    const scopeArgs = customerId ? [customerId] : [];
    const [rules,customers,days,bookings,transactions,toWhatsapp] = await Promise.all([membershipRules(stmt), customerId
      ? all(guestSummary(true),customerId,customerId,customerId)
      : all(guestSummary()+' ORDER BY net_kobo DESC, completed DESC, a.email'),
    all(`SELECT t.paid_on,
      SUM(CASE WHEN t.kind='payment' THEN t.amount_kobo ELSE 0 END) AS paid_kobo,
      SUM(CASE WHEN t.kind='refund' THEN t.amount_kobo ELSE 0 END) AS refunded_kobo,
      SUM(CASE WHEN t.kind='payment' THEN t.amount_kobo ELSE -t.amount_kobo END) AS net_kobo
      FROM stay_transactions t JOIN bookings b ON b.id=t.booking WHERE ${keptMoney} AND t.paid_on BETWEEN ? AND ?${ledgerScope}
      GROUP BY t.paid_on ORDER BY t.paid_on DESC`,start,end,...scopeArgs),
    customerId ? all(`SELECT b.id,b.room,b.arrival,b.departure,b.status,p.name AS roomName,(SELECT number FROM booking_numbers WHERE booking=b.id) AS number,
      COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=b.id),0) AS net_kobo,
      q.total_kobo AS quoted_kobo,q.priced_through,w.booking IS NOT NULL AS walk_in
      FROM bookings b LEFT JOIN partner_listings p ON p.id=b.room LEFT JOIN booking_prices q ON q.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id
      WHERE b.account=? AND b.reason='' ORDER BY b.arrival DESC`,customerId) : [],
    customerId ? all(`SELECT t.id,t.booking,t.kind,t.amount_kobo,t.paid_on,t.reference,t.method,t.receipt_sent,t.whatsapp_sent,
      COALESCE((SELECT whatsapp FROM booking_identity WHERE booking=t.booking),(SELECT phone FROM walk_in_bookings WHERE booking=t.booking)) AS whatsapp
      FROM stay_transactions t JOIN bookings b ON b.id=t.booking
      WHERE b.account=? AND t.paid_on BETWEEN ? AND ? ORDER BY t.paid_on DESC,t.created DESC`,customerId,start,end) : [],
    // Payments from the last 7 days whose receipt hasn't gone out on WhatsApp yet (online ones arrive unattended).
    customerId ? [] : all(`SELECT t.id,t.amount_kobo,t.paid_on,t.method,a.email,a.id AS account,b.room,b.arrival,b.departure,(SELECT name FROM partner_listings WHERE id=b.room) AS roomName,COALESCE(i.guest_name,w.guest_name) AS guest_name,COALESCE(i.whatsapp,w.phone) AS whatsapp
      FROM stay_transactions t JOIN bookings b ON b.id=t.booking JOIN accounts a ON a.id=b.account LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id
      WHERE t.kind='payment' AND ${keptMoney} AND t.whatsapp_sent IS NULL AND t.created>? ORDER BY t.created DESC LIMIT 20`,new Date(Date.now()-7*86400000).toISOString())]);
    const summaries = customers.map(shownEmail).map(customer=>({...customer,
      tier:customer.joined_at ? membership(customer.member_kobo,rules).tier : null,points:customer.joined_at ? pointsFor(Math.max(0,customer.member_kobo),rules) : null}));
    const customer = customerId ? summaries.find(entry=>entry.id===customerId) : null;
    if (customerId && !customer) fail('Customer not found.',404);
    return json({customers:customer?[]:summaries,customer,rules,days,bookings,transactions,toWhatsapp:toWhatsapp.map(shownEmail),...(customerId ? {} : await businessMoney(all,start,end)),start,end});
  }
  if (!get && path==='/api/stay-transaction') {
    if (user.role!=='owner') fail('Owner access required.',403);
    if (typeof data.booking!=='string' || !['payment','refund'].includes(data.kind)) fail('Select a booking and transaction type.');
    const method = data.kind==='payment' ? (Object.hasOwn(paymentMethods,data.method) && data.method!=='online' ? data.method : fail('Choose how the guest paid.')) : '';
    const amount = amountInKobo(data.amount);
    const reference = requiredText(data.reference,'a transaction reference',120);
    date(data.paidOn);
    if (data.paidOn>today()) fail('The transaction date cannot be in the future.');
    const settlesBooking = data.completePayment==='yes';
    if (settlesBooking && data.kind!=='payment') fail('Only a payment can confirm a booking.');
    if (settlesBooking && (await stmt('SELECT expired_at FROM bookings WHERE id=?',data.booking).first())?.expired_at) {
      fail('This request expired after 2 hours without payment and its dates were released. Ask the guest to book again.',409);
    }
    const transaction = crypto.randomUUID();
    const insert = stmt(`INSERT INTO stay_transactions
      (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created,method,counted_room)
      SELECT ?,b.id,?,?,?,?,?,?,?,${data.kind==='refund' ? "(SELECT counted_room FROM stay_transactions WHERE booking=b.id AND kind='payment' ORDER BY created LIMIT 1)" : 'NULL'}
      FROM bookings b JOIN accounts a ON a.id=b.account
      WHERE b.id=? AND a.role='guest' AND b.reason=''
        AND (?='payment' OR ?<=COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=b.id),0))
        ${settlesBooking?`AND b.status='pending' AND b.departure>?
          AND COALESCE((SELECT total_kobo FROM booking_prices WHERE booking=b.id),0)
          <= ?+COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=b.id),0)`:''}
      ON CONFLICT(kind,reference) DO NOTHING`,
      transaction,data.kind,amount,data.paidOn,reference,user.id,new Date().toISOString(),method,
      data.booking,data.kind,amount,...(settlesBooking?[today(),amount]:[]));
    let confirmed = false;
    let result;
    if (settlesBooking) {
      const [recorded,booking] = await env.DB.batch([insert,stmt(
        "UPDATE bookings SET status='confirmed' WHERE id=? AND status='pending' AND EXISTS (SELECT 1 FROM stay_transactions WHERE id=?)",
        data.booking,transaction)]);
      result = recorded;
      confirmed = Boolean(booking.meta.changes);
    } else result = await insert.run();
    if (!result.meta.changes) fail(settlesBooking ? 'Check the full amount due and use a new payment reference.' : 'Check the booking, refund amount, or duplicate transaction reference.',409);
    await recordBooking(stmt,user,`${data.kind==='payment' ? 'Payment' : 'Refund'} of ${receiptMoney(amount).replace('.00','')} recorded`,data.booking);
    let receipt = null, whatsapp = null;
    if (confirmed) await bookingMail(env,stmt,data.booking,'confirmed');
    if (data.kind==='payment') {
      try { receipt = await emailReceipt(env, stmt, transaction); } catch (error) { console.error('Receipt email failed', error); }
      whatsapp = await whatsappReceiptFor(env, stmt, transaction);
    }
    return json({confirmed, receipt, whatsapp},201);
  }
  // The emailed receipt, for the owner's browser to turn into the PDF sent on WhatsApp (app.js receiptPdf).
  if (get && path==='/api/receipt-document') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const receipt = await receiptFor(stmt, String(url.searchParams.get('transaction') ?? ''));
    if (!receipt) fail('Receipts are made for payments only.',404);
    return json({html:receiptEmail(receipt)[2], number:receipt.number, guestName:receipt.guestName, whatsapp:receipt.guestWhatsapp,
      room:receipt.room, arrival:receipt.arrival, departure:receipt.departure, booking:receipt.booking, member:receipt.member});
  }
  // A booking's invoice, for the owner's or a manager's browser to turn into a PDF (app.js downloadBookingInvoice).
  if (get && path==='/api/booking-invoice') {
    if (!canRunDesk(user)) fail('Owner or manager access required.',403);
    const r = await bookingInvoice(stmt, String(url.searchParams.get('booking') ?? ''));
    return json({html:receiptEmail(r)[2], number:r.number});
  }
  // "Email invoice" on a booking: its invoice to the guest's email (or the address typed), with a copy to MA Luxury.
  if (!get && path==='/api/booking-invoice-send') {
    if (!canRunDesk(user)) fail('Owner or manager access required.',403);
    const to = emailAddress(data.email);
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) fail('Email isn’t set up yet.',503);
    const r = await bookingInvoice(stmt, String(data.booking ?? ''));
    try { await sendEmail(env, to, ...receiptEmail(r), BUSINESS.bookingEmail, to===BUSINESS.email ? null : BUSINESS.email); }
    catch (error) { console.error('Invoice email failed', error); fail('The email service refused this email: '+(error.reason ?? 'unknown reason'),502); }
    await recordBooking(stmt, user, `Invoice ${r.number} emailed to ${to}`, String(data.booking));
    return json({email:to, number:r.number});
  }
  // The invoice maker's booking number box: everything the booking's invoice says, to fill in the form.
  if (get && path==='/api/booking-lookup') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const number = String(url.searchParams.get('number') ?? '').replace(/[\s-]/g,'').toUpperCase();
    if (!/^[A-Z]{2}\d{6}$/.test(number)) fail('Enter a booking number like AB123456.');
    const row = await stmt('SELECT booking FROM booking_numbers WHERE number=?',number).first();
    if (!row) fail(`No booking has the number ${number}.`,404);
    const r = await bookingInvoice(stmt,row.booking);
    return json({booking:r.booking, status:r.status, guestName:r.guestName, guestEmail:r.guestEmail, guestPhone:r.guestPhone,
      room:r.roomId, roomName:r.room, arrival:r.arrival, departure:r.departure, lines:r.lines, discount:r.discount, discountNote:r.discountNote,
      caution:r.caution, paid:r.paid, method:r.methodKey, paymentDate:r.paymentDate});
  }
  // The owner sent the receipt PDF on WhatsApp: noted so the payment leaves the "to send" list.
  if (!get && path==='/api/receipt-whatsapp-sent') {
    if (user.role!=='owner') fail('Owner access required.',403);
    if (typeof data.transaction!=='string') fail('Choose a payment.');
    await stmt("UPDATE stay_transactions SET whatsapp_sent=? WHERE id=? AND kind='payment'", new Date().toISOString(), data.transaction).run();
    return json({});
  }
  if (!get && path==='/api/receipt-send') {
    if (user.role!=='owner') fail('Owner access required.',403);
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) fail('Email isn’t set up yet.',503);
    if (typeof data.transaction==='string' && (await receiptFor(stmt,data.transaction))?.guestEmail==='') fail('This guest gave no email address. Send the receipt on WhatsApp.',409);
    let email = null;
    try { email = typeof data.transaction==='string' ? await emailReceipt(env, stmt, data.transaction) : null; }
    catch (error) { console.error('Receipt email failed', error); fail('The email service refused this receipt: '+(error.reason ?? 'unknown reason'),502); }
    if (!email) fail('Receipts can be sent for payments only.',404);
    const whatsapp = await whatsappReceiptFor(env, stmt, data.transaction, true);
    return json({email, whatsapp});
  }
  // Wipe every booking made on the ₦500 test apartment (payments, receipts, IDs, cleaning). The apartment itself was
  // removed on 19 Dec 2026; this stays so any test bookings left in the records can still be cleared.
  if (!get && path==='/api/test-records-clear') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const ids = (await all("SELECT id FROM bookings WHERE room='test-apartment'")).map(row => row.id);
    if (ids.length) {
      const guests = await all(`SELECT booking,person FROM additional_booking_guests WHERE booking IN (${placeholders(ids)})`, ...ids);
      if (env.IDENTITY_BUCKET) await Promise.all([...ids.map(id=>guestIdentity(id,1)), ...guests.map(g=>guestIdentity(g.booking,g.person))]
        .map(key => Promise.resolve().then(() => env.IDENTITY_BUCKET.delete(identityPath(key))).catch(error => console.error('Test ID removal failed', key, error))));
      const where = `IN (${placeholders(ids)})`;
      // People who joined with a test booking are members no more.
      for (const {account} of await all(`SELECT account FROM members WHERE booking ${where}`,...ids)) {
        try { await env.IDENTITY_BUCKET?.delete(identityPath('member/'+account)); } catch (error) { console.error('Test NIN removal failed',error); }
        await stmt('DELETE FROM members WHERE account=?',account).run();
      }
      await env.DB.batch([
        stmt(`DELETE FROM cleaning_assignments WHERE turnover ${where} OR room='test-apartment'`, ...ids),
        stmt(`DELETE FROM checkout_cleaning WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM additional_booking_guests WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM booking_identity WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM walk_in_bookings WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM guest_requests WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM booking_messages WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM log_book WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM booking_prices WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM bachs_checkouts WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM stay_extensions WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM caution_fees WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM booking_moves WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM stay_transactions WHERE booking ${where}`, ...ids),
        stmt(`DELETE FROM bookings WHERE id ${where}`, ...ids)
      ]);
    }
    await stmt("DELETE FROM reports WHERE room='test-apartment'").run();
    return json({cleared:ids.length});
  }
  if (get && path==='/api/document-history') {
    if (user.role!=='owner') fail('Owner access required.',403);
    return json(await documentHistory(all,url.searchParams));
  }
  if (get && path==='/api/document') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const source = url.searchParams.get('source'), id = url.searchParams.get('id');
    const {doc,version,latest} = await readDocument(stmt,source,id,url.searchParams.get('version'));
    const linked = source==='saved' ? paidInvoiceReceipt(doc,doc.paymentDate) : null;
    return json({...documentResult(doc,linked),editor:documentEditor(doc),origin:{source,id,version,latest}});
  }
  // The editor previews on each change. Persist only on an explicit save or export.
  if (!get && path==='/api/receipt-manual') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const asked = typeof data.booking==='string' ? data.booking.trim().toUpperCase() : '';
    const known = data.copy!==true && /^[A-Z]{2}\d{6}$/.test(asked) && Boolean(await stmt('SELECT 1 AS ok FROM booking_numbers WHERE number=?',asked).first());
    let origin = data.origin;
    let previous = origin ? await readDocument(stmt,origin.source,origin.id,origin.version) : null;
    if (data.copy!==true && origin?.source==='saved' && previous.latest!==(origin.latest ?? origin.version))
      fail('This document has changed. Reopen the latest version before saving.',409);
    // Switching between invoice and receipt or changing the booking creates a separate document.
    if (previous && (previous.doc.kind!==data.kind || previous.doc.booking!==asked)) origin = previous = null;
    const r = manualReceipt(data.copy===true ? {...data,number:null} : data,known,previous?.doc);
    if (previous) {
      if (data.copy===true) {
        origin = null;
        if (r.number===previous.doc.number)
          r.number = r.number.slice(0,-4)+(1000+(Number(r.number.slice(-4))-999)%9000);
      } else r.number = previous.doc.number;
      r.transferAccount = previous.doc.transferAccount ?? null;
      if (previous.doc.refundedDeposit) r.refundedDeposit = previous.doc.refundedDeposit;
      if (previous.doc.invoiceNumber) r.invoiceNumber = previous.doc.invoiceNumber;
    }
    const receipt = paidInvoiceReceipt(r,data.paymentDate);
    r.paymentDate = receipt?.paidOn ?? '';
    const saved = data.save===true ? await saveDocument(stmt,user,r,previous,origin) : undefined;
    let email = null;
    if (data.send===true) {
      if (!r.guestEmail) fail('Enter the guest’s email address to email it.');
      if (!env.RESEND_API_KEY || !env.EMAIL_FROM) fail('Email isn’t set up yet.',503);
      const copy = r.guestEmail===BUSINESS.email ? null : BUSINESS.email;
      const document = data.sendReceipt===true ? receipt : r;
      if (!document) fail('Enter the date paid for a fully paid invoice.');
      const isReceipt = document.kind==='receipt';
      try { await sendEmail(env, r.guestEmail, ...receiptEmail(document,isReceipt), BUSINESS.bookingEmail, copy, isReceipt ? [houseRules] : undefined); }
      catch (error) { console.error('Manual receipt email failed', error); fail('The email service refused this email: '+(error.reason ?? 'unknown reason'),502); }
      email = r.guestEmail;
    }
    return json({...documentResult(r,receipt),email,origin:saved});
  }
  if (!get && path==='/api/receipt-sample') {
    if (user.role!=='owner') fail('Owner access required.',403);
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) fail('Email isn’t set up yet.',503);
    const list = String(data.email ?? '').split(/[,\s]+/).filter(Boolean);
    if (!list.length || list.length>3) fail('Enter one to three email addresses.');
    const to = list.map(emailAddress);
    const name = typeof data.name==='string' && data.name.trim() ? data.name.trim().slice(0,80) : 'Sample Guest';
    const [subject, text, html] = receiptEmail({...sampleReceipt(), guestName:name, guestEmail:to[0]},true);
    try { await sendEmail(env, to, 'Sample: '+subject, text, html, BUSINESS.bookingEmail, null, [houseRules]); }
    catch (error) { console.error('Sample receipt email failed', error); fail('The email service refused this email: '+(error.reason ?? 'unknown reason'),502); }
    return json({email:to.join(', ')});
  }
  if (get && path==='/api/caution-fees') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    const [fees,records] = await Promise.all([all(`SELECT b.id,b.room,b.arrival,b.departure,b.status,a.email,p.name AS roomName,(SELECT number FROM booking_numbers WHERE booking=b.id) AS number,COALESCE(i.guest_name,w.guest_name) AS guest_name,
        f.amount_kobo,f.status AS feeStatus,f.reason AS feeReason,f.refund_reference,f.collected_at,f.decided_at,f.refunded_at,
        t.booking AS turnover, t.ready_at, c.status AS cleaning_status,c.outcome,r.details AS damageDetails,r.status AS damageStatus
      FROM bookings b JOIN accounts a ON a.id=b.account LEFT JOIN partner_listings p ON p.id=b.room
      LEFT JOIN caution_fees f ON f.booking=b.id
      LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id
      LEFT JOIN checkout_cleaning t ON t.booking=b.id
      LEFT JOIN cleaning_assignments c ON c.turnover=t.booking AND c.status<>'cancelled'
      LEFT JOIN reports r ON r.id=c.damage_report
      WHERE f.booking IS NOT NULL OR b.status IN ('confirmed','checked_in','checked_out')
      ORDER BY CASE WHEN f.status='refund_due' THEN 0 WHEN f.status='held' AND b.status IN ('checked_out','cancelled') THEN 1 ELSE 2 END,
        b.departure DESC`),
      all('SELECT * FROM caution_records ORDER BY paid_on DESC')]);
    return json({fees:fees.map(shownEmail),records});
  }
  if (!get && path==='/api/caution-fee-action') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    if (typeof data.id !== 'string') fail('Select a booking.');
    const now = new Date().toISOString();
    let result;
    if (data.action==='record-collection') {
      result = await stmt(`INSERT INTO caution_fees (booking,amount_kobo,status,collected_by,collected_at)
        SELECT id,?,'held',?,? FROM bookings WHERE id=? AND status IN ('confirmed','checked_in','checked_out')
        ON CONFLICT(booking) DO NOTHING`,amountInKobo(data.amount),user.id,now,data.id).run();
    } else if (data.action==='approve-refund' || data.action==='withhold') {
      const withhold = data.action==='withhold';
      const reason = withhold ? requiredText(data.reason,'a withholding reason',500) : '';
      result = await stmt(`UPDATE caution_fees SET status=?,reason=?,decided_by=?,decided_at=? WHERE booking=?
        AND status='held' AND EXISTS (SELECT 1 FROM bookings WHERE id=? AND status IN ('checked_out','cancelled'))`,
        withhold?'withheld':'refund_due',reason,user.id,now,data.id,data.id).run();
    } else if (data.action==='record-refund') {
      const reference = requiredText(data.reference,'a refund transaction reference',120);
      result = await stmt(`UPDATE caution_fees SET status='refunded', refund_reference=?,refunded_by=?,refunded_at=?
        WHERE booking=? AND status='refund_due'`,reference,user.id,now,data.id).run();
    } else fail('Choose a valid caution fee action.');
    if (!result.meta.changes) fail('This caution fee action is no longer available.',409);
    await recordBooking(stmt,user,{'record-collection':'Caution deposit collected','approve-refund':'Caution refund approved',withhold:'Caution deposit withheld','record-refund':'Caution refund sent'}[data.action],data.id);
    return json({});
  }
  if (path.startsWith('/api/partner-')) {
    if (user.role !== 'owner') fail('Owner access required.',403);
    if (get && path==='/api/partner-catalog') return json(await together({
      businesses:all('SELECT id,name FROM partner_businesses ORDER BY name'),
      listings:all(partnerSelect+' ORDER BY b.name,p.name')
    }));
    if (!get && path==='/api/partner-business') {
      const name = requiredText(data.name,'a business name',100);
      const id = crypto.randomUUID();
      const result = await stmt('INSERT INTO partner_businesses VALUES (?,?,?) ON CONFLICT(name) DO NOTHING',
        id,name,new Date().toISOString()).run();
      if (!result.meta.changes) fail('A business with this name already exists.',409);
      await record(stmt,user,`Partner added: ${name}`);
      return json({id},201);
    }
    if (!get && path==='/api/partner-listing') {
      const name = requiredText(data.name,'an apartment name',110);
      const location = requiredText(data.location,'a location',120);
      const description = requiredText(data.description,'a description',1200);
      const photo = coverLink(data.photo);
      if (data.id) {
        if (typeof data.id !== 'string') fail('Listing not found.',404);
        const result = await stmt('UPDATE partner_listings SET name=?,location=?,description=?,photo=? WHERE id=?',
          name,location,description,photo,data.id).run();
        if (!result.meta.changes) fail('Listing not found.',404);
        await record(stmt,user,`Partner apartment edited: ${name}`,{room:data.id});
        return json({id:data.id});
      }
      if (!apartmentTypes.some(type=>type.id===data.type)) fail('Choose an apartment layout.');
      if (typeof data.business !== 'string') fail('Choose a partner business.');
      const id = 'partner-'+crypto.randomUUID();
      const result = await stmt(`INSERT INTO partner_listings (id,business,name,type,location,description,photo,created)
        SELECT ?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM partner_businesses WHERE id=?)`,
        id,data.business,name,data.type,location,description,photo,new Date().toISOString(),data.business).run();
      if (!result.meta.changes) fail('Choose a partner business.');
      await record(stmt,user,`Partner apartment added: ${name}`,{room:id});
      return json({id},201);
    }
    if (!get && path==='/api/partner-visibility') {
      if (typeof data.id !== 'string' || typeof data.published !== 'boolean') fail('Invalid listing update.');
      const result = await stmt('UPDATE partner_listings SET published=? WHERE id=?',Number(data.published),data.id).run();
      if (!result.meta.changes) fail('Listing not found.',404);
      await record(stmt,user,data.published ? 'Partner apartment shown on the website' : 'Partner apartment hidden from the website',{room:data.id});
      return json({published:data.published});
    }
  }
  if (get && path === '/api/room-service') {
    const room = await operationalRoom(stmt,url.searchParams.get('room'));
    if (room.partner && !room.published && user.role === 'guest' && !await stmt(
      "SELECT id FROM bookings WHERE room=? AND account=? AND status IN ('pending','confirmed','checked_in')",
      room.id,user.id).first()) fail('Room not found.',404);
    return json({room});
  }
  // The copy of a member's NIN: the owner can open it, or delete it once it has been checked.
  if (path==='/api/member-nin') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const account = String((get ? url.searchParams.get('account') : data.account) ?? '');
    if (!await stmt('SELECT 1 AS ok FROM members WHERE account=? AND nin_removed_at IS NULL',account).first()) fail('This NIN is no longer stored.',404);
    if (!get) {
      await env.IDENTITY_BUCKET.delete(identityPath('member/'+account));
      await stmt('UPDATE members SET nin_removed_at=? WHERE account=?',new Date().toISOString(),account).run();
      await record(stmt,user,`Deleted the NIN copy of ${(await stmt('SELECT email FROM accounts WHERE id=?',account).first()).email}`);
      return json({});
    }
    const {document} = await readIdentity(env,'member/'+account);
    const type = identityContentType(document);
    return new Response(document,{headers:{'Content-Type':type,'Content-Disposition':`attachment; filename="member-nin.${{'image/png':'png','image/jpeg':'jpg','application/pdf':'pdf'}[type]}"`,
      'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':'sandbox'}});
  }
  // Guests to check at the gate: arriving today or tomorrow, or staying now. Security and managers see their IDs.
  const gateDays = () => [today(),dateShift(today(),1)];
  const atGate = user.role==='staff' && ['security','manager'].includes(user.staff_role);
  if (get && path==='/api/gate') {
    if (user.role!=='owner' && !atGate) fail('Security access required.',403);
    const [day,tomorrow] = gateDays();
    const guests = await all(`SELECT b.id,b.room,b.arrival,b.departure,b.status,p.name AS roomName,(SELECT number FROM booking_numbers WHERE booking=b.id) AS number,
        COALESCE(i.guest_name,w.guest_name) AS guest_name,COALESCE(i.guest_count,w.guest_count,1) AS guest_count,COALESCE(i.whatsapp,w.phone) AS phone,
        CASE WHEN i.booking IS NOT NULL AND i.removed_at IS NULL THEN i.id_type END AS id_type
      FROM bookings b LEFT JOIN partner_listings p ON p.id=b.room LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id
      WHERE b.status IN ('confirmed','checked_in') AND b.reason='' AND b.arrival<=? AND b.departure>=? ORDER BY b.arrival,b.room`,tomorrow,day);
    const others = guests.length ? await all(`SELECT booking,person,guest_name,id_type FROM additional_booking_guests WHERE booking IN (${placeholders(guests)}) ORDER BY booking,person`,...guests.map(g=>g.id)) : [];
    return json({today:day,guests:guests.map(guest=>({...guest,others:guest.id_type ? others.filter(o=>o.booking===guest.id) : []}))});
  }
  if (path==='/api/booking-id') {
    const id = get ? url.searchParams.get('booking') : data.booking;
    if (typeof id !== 'string') fail('Booking not found.',404);
    if (user.role!=='owner') {
      const [day,tomorrow] = gateDays();
      const due = get && atGate && await stmt(`SELECT 1 AS ok FROM bookings WHERE id=? AND status IN ('confirmed','checked_in') AND arrival<=? AND departure>=?`,id,tomorrow,day).first();
      if (!due) fail('Owner access required.',403);
      await recordBooking(stmt,user,url.searchParams.get('view')==='number' ? 'Checked the guest’s ID number' : 'Opened the guest’s ID',id);
    }
    const record = await stmt(`SELECT i.removed_at,b.status FROM booking_identity i JOIN bookings b ON b.id=i.booking WHERE i.booking=?`,id).first();
    if (!record || record.removed_at) fail('This ID document is no longer available.',404);
    if (get) {
      const person = Number(url.searchParams.get('person') ?? 1);
      if (!Number.isInteger(person) || person<1 || person>maxGuests) fail('Guest ID not found.',404);
      if (person>1 && !await stmt('SELECT person FROM additional_booking_guests WHERE booking=? AND person=?',id,person).first()) {
        fail('Guest ID not found.',404);
      }
      const {number,document} = await readIdentity(env,guestIdentity(id,person));
      if (url.searchParams.get('view')==='number') return json({number});
      const type = identityContentType(document);
      const extension = {'image/png':'png','image/jpeg':'jpg','application/pdf':'pdf'}[type];
      return new Response(document,{headers:{
        'Content-Type':type,'Content-Disposition':`attachment; filename="booking-id.${extension}"`,
        'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':'sandbox'
      }});
    }
    if (!['checked_out','cancelled'].includes(record.status)) fail('The ID can be removed after checkout or cancellation.',409);
    if (!env.IDENTITY_BUCKET) fail('Identity storage is temporarily unavailable.',503);
    const additional = await all('SELECT person FROM additional_booking_guests WHERE booking=?',id);
    await Promise.all([1,...additional.map(guest=>guest.person)].map(person=>
      env.IDENTITY_BUCKET.delete(identityPath(guestIdentity(id,person)))));
    await stmt('UPDATE booking_identity SET removed_at=? WHERE booking=? AND removed_at IS NULL',new Date().toISOString(),id).run();
    return json({});
  }
  if (path === '/api/external-reservations') {
    if (user.role!=='owner') fail('Owner access required.',403);
    if (get) return json({holds:await all(`SELECT room,arrival,departure,guest_name FROM imported_booking_holds
      WHERE departure>? ORDER BY room,guest_name,arrival`,today())});
    const guest = requiredText(data.guest,'Guest name',120), guestKey = externalGuestKey(guest);
    const {arrival,departure} = data;
    dates(arrival,departure);
    if (departure<=today()) fail('Choose a stay that has not ended.');
    if (data.action==='shorten') return shortenCalendarReservation(env,stmt,all,user,data,guest,guestKey);
    const [from,to] = await Promise.all([operationalRoom(stmt,data.from),operationalRoom(stmt,data.room)]);
    if (to.retired || to.unlisted) fail('Choose an apartment that is available to book.');
    // Another apartment, other dates, or both. Without new dates the stay keeps its own.
    const newArrival = data.newArrival || arrival, newDeparture = data.newDeparture || departure;
    dates(newArrival,newDeparture);
    if (from.id===to.id && newArrival===arrival && newDeparture===departure) fail('Choose new dates or a different apartment.');
    if (newArrival!==arrival && newArrival<today()) fail('The new check-in can’t be in the past.');
    if (newDeparture<=today()) fail('The new checkout must be after today.');
    const sourceHolds = await all(`SELECT id,arrival,departure,guest_name FROM imported_booking_holds
      WHERE room=? AND arrival<? AND departure>?`,from.id,departure,arrival);
    const matches = sourceHolds.filter(row=>externalGuestKey(row.guest_name)===guestKey);
    if (matches.some(row=>row.arrival<arrival || row.departure>departure)) fail('Move the full stay shown in Reservations.');
    if (!matches.length && data.external!==true) fail('That calendar reservation is no longer here. Refresh and try again.',409);
    // A guest recorded in two units may now have one reservation. Keep the destination hold
    // when the owner moves their second source record to the same apartment and dates.
    const destination = matches.length ? (await all(`SELECT id,guest_name FROM imported_booking_holds
      WHERE room=? AND arrival=? AND departure=?`,to.id,newArrival,newDeparture)).find(row=>externalGuestKey(row.guest_name)===guestKey &&
      !matches.some(match=>match.id===row.id)) : null;   // one of the nights being moved is replaced, not kept
    const ids = JSON.stringify(matches.map(row=>row.id));
    const allowed = JSON.stringify([...matches.map(row=>row.id),...(destination ? [destination.id] : [])]);
    const related = conflictingRooms(to), id = 'desk-'+crypto.randomUUID();
    const time = new Date().toISOString();
    const saved = 'EXISTS (SELECT 1 FROM external_booking_moves WHERE id=?)';
    const [result] = await env.DB.batch([
      stmt(`INSERT INTO external_booking_moves (id,from_room,guest_key,arrival,departure,moved_by)
        SELECT ?,?,?,?,?,? WHERE
        (SELECT COUNT(*) FROM imported_booking_holds WHERE id IN (SELECT value FROM json_each(?)) AND room=?)=?
        AND NOT EXISTS (SELECT 1 FROM imported_booking_holds WHERE room=? AND arrival<? AND departure>?
          AND id NOT IN (SELECT value FROM json_each(?)))
        AND (? IS NULL OR EXISTS (SELECT 1 FROM imported_booking_holds WHERE id=? AND room=? AND arrival=? AND departure=?))
        AND (?>0 OR NOT EXISTS (SELECT 1 FROM external_booking_moves WHERE from_room=? AND guest_key=? AND arrival<? AND departure>?))
        AND NOT EXISTS (SELECT 1 FROM bookings b LEFT JOIN booking_identity i ON i.booking=b.id
          LEFT JOIN walk_in_bookings w ON w.booking=b.id WHERE b.room=? AND b.arrival<? AND b.departure>?
          AND b.status IN ('pending','confirmed','checked_in') AND UPPER(TRIM(COALESCE(i.guest_name,w.guest_name)))=?)
        AND NOT EXISTS (SELECT 1 FROM calendar_reservations WHERE room IN (${placeholders(related)}) AND ${occupying}
          AND id NOT IN (SELECT value FROM json_each(?)) AND ${reservationOverlap})
        ON CONFLICT (from_room,guest_key,arrival,departure) DO UPDATE SET id=excluded.id,moved_by=excluded.moved_by`,
        id,from.id,guestKey,arrival,departure,user.id,ids,from.id,matches.length,
        from.id,departure,arrival,JSON.stringify(sourceHolds.map(row=>row.id)),destination?.id ?? null,destination?.id ?? null,
        to.id,newArrival,newDeparture,matches.length,from.id,guestKey,departure,arrival,
        from.id,departure,arrival,guestKey,...related,allowed,newDeparture,newArrival),
      stmt(`DELETE FROM imported_booking_holds WHERE id IN (SELECT value FROM json_each(?)) AND ${saved}`,ids,id),
      ...(!destination ? [stmt(`INSERT INTO imported_booking_holds (id,room,arrival,departure,guest_name,imported_at)
        SELECT ?,?,?,?,?,? WHERE ${saved}`,id,to.id,newArrival,newDeparture,guest,time,id)] : []),
      stmt(`UPDATE booking_sheet_sync SET revision=? WHERE id=1 AND ${saved}`,crypto.randomUUID(),id)
    ]);
    if (!result.meta.changes) fail('The apartment is unavailable, or this reservation already exists or was moved. Refresh and check the Reservations list.',409);
    return json({room:to.id,arrival:newArrival,departure:newDeparture,guest,sameRoom:from.id===to.id});
  }
  if (get && path === '/api/dashboard') {
    const reminders = user.role==='guest' ? null : sendReminders(env,stmt,5);
    if (user.role === 'owner') return json(await together({
      bookings:flagBlocked(stmt,all(`SELECT b.*,(SELECT number FROM booking_numbers WHERE booking=b.id) AS number,a.email,p.name AS roomName,i.whatsapp,COALESCE(i.guest_name,w.guest_name) AS guest_name,i.booked_for,i.id_type,COALESCE(i.guest_count,w.guest_count) AS guest_count,i.removed_at,
        w.booking IS NOT NULL AS walk_in,w.phone,w.note,COALESCE(s.name,s.email) AS recorded_by,
        COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=b.id),0) AS paid_kobo,q.total_kobo AS quoted_kobo,q.priced_through,
        (SELECT GROUP_CONCAT(DISTINCT COALESCE(counted_room,b.room)) FROM stay_transactions WHERE booking=b.id) AS counted_rooms
        FROM bookings b JOIN accounts a ON b.account=a.id LEFT JOIN partner_listings p ON p.id=b.room
        LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN booking_prices q ON q.booking=b.id
        LEFT JOIN walk_in_bookings w ON w.booking=b.id LEFT JOIN accounts s ON s.id=w.recorded_by ORDER BY b.arrival DESC`).then(list=>withNumbers(stmt,list))).then(list=>list.map(shownEmail)),
      notes:all("SELECT booking,kind,details,created FROM log_book WHERE kind<>'activity' AND booking IS NOT NULL ORDER BY created DESC"),
      moves:openMoves(all),
      requests:stmt("SELECT COUNT(*) AS n FROM guest_requests WHERE status='open' AND staff IS NULL").first().then(row=>row.n),
      receiptsToSend:stmt(`SELECT COUNT(*) AS n FROM stay_transactions t JOIN bookings b ON b.id=t.booking WHERE t.kind='payment' AND ${keptMoney} AND t.whatsapp_sent IS NULL AND t.created>?`,new Date(Date.now()-7*86400000).toISOString()).first().then(row=>row.n),
      incidents:stmt("SELECT COUNT(*) AS n FROM log_book WHERE kind IN ('incident','emergency') AND created>?",new Date(Date.now()-86400000).toISOString()).first().then(row=>row.n),
      reports:all('SELECT r.*,a.email,a.role,p.name AS roomName FROM reports r JOIN accounts a ON r.account=a.id LEFT JOIN partner_listings p ON p.id=r.room ORDER BY r.created DESC'),
      partnerRooms:operationalRooms(),
      marketplaceBookings:all("SELECT room,arrival,departure,state FROM marketplace_calendar WHERE departure>=? AND (state='confirmed' OR (state='held' AND julianday(expires_at)>julianday('now'))) ORDER BY arrival",today()),
      additionalGuests:all('SELECT booking,person,guest_name,id_type FROM additional_booking_guests ORDER BY booking,person'),
      reminders:reminders.then(()=>undefined)
    }));
    return json(await together({
      bookings:all(`SELECT b.id,(SELECT number FROM booking_numbers WHERE booking=b.id) AS number,b.room,b.arrival,b.departure,b.status,b.hold_until,b.expired_at,b.no_show_at,p.name AS roomName,f.amount_kobo,f.status AS feeStatus,f.reason AS feeReason,COALESCE(i.guest_name,w.guest_name) AS guest_name,i.booked_for,COALESCE(i.guest_count,w.guest_count) AS guest_count,q.total_kobo AS quoted_kobo,q.priced_through,
        q.caution_kobo AS quoted_caution_kobo,e.hold_until AS extension_hold,e.previous_departure AS extension_from,
        COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=b.id),0) AS paid_kobo
        FROM bookings b LEFT JOIN partner_listings p ON p.id=b.room LEFT JOIN caution_fees f ON f.booking=b.id LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id LEFT JOIN booking_prices q ON q.booking=b.id
        LEFT JOIN stay_extensions e ON e.booking=b.id WHERE b.account=? ORDER BY b.arrival DESC`,user.id).then(list=>withNumbers(stmt,list)),
      reports:all('SELECT r.id,r.room,r.category,r.details,r.status,r.created,p.name AS roomName FROM reports r LEFT JOIN partner_listings p ON p.id=r.room WHERE r.account=? ORDER BY r.created DESC',user.id),
      partnerRooms:user.role==='staff' ? operationalRooms() : [],
      confirmEmail:user.role==='guest' && stmt('SELECT 1 AS ok FROM email_confirmations WHERE account=? AND confirmed_at IS NULL',user.id).first().then(Boolean),
      reminders:reminders?.then(()=>undefined)
    }));
  }
  if (get && path === '/api/qr') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    // One central code for every room by default; a per-apartment code is still available with ?room=.
    const roomId = url.searchParams.get('room');
    const link = roomId ? new URL('/room/'+(await operationalRoom(stmt,roomId)).id, SITE).href : new URL('/services', SITE).href;
    const matrix = qrMatrix(link);
    const size = matrix.length+8;
    const pixels = matrix.flatMap((row,y) => row.map((black,x) => black ? `M${x+4} ${y+4}h1v1h-1z` : '')).join('');
    return new Response(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="360" height="360" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="white"/><path d="${pixels}"/></svg>`,{headers:{'Content-Type':'image/svg+xml','Cache-Control':'no-store'}});
  }
  if (!get && path === '/api/repair-blocks') {
    if (!canRunDesk(user)) fail('Owner or manager access required.',403);
    const reason = typeof data.reason === 'string' ? data.reason.trim() : '';
    if (!reason || reason.length > 300) fail('Enter a repair reason of up to 300 characters.');
    const id = await reserveDates(stmt,user.id,await operationalRoom(stmt,data.room),data.arrival,data.departure,'blocked',reason);
    await recordBooking(stmt,user,'Dates blocked for repair',id);
    return json({id},201);
  }
  if (!get && path === '/api/booking-action') {
    // Managers look after every guest's booking and the repair blocks, the same as the owner.
    if (!canRunDesk(user)) fail('Owner or manager access required.',403);
    // The guest never came: the dates are freed, and can be taken back if the guest turns up late.
    if (data.action==='no-show' || data.action==='undo-no-show') {
      const undo = data.action==='undo-no-show';
      const booking = await stmt('SELECT * FROM bookings WHERE id=?',String(data.id)).first();
      if (!booking) fail('Booking not found.',404);
      const linked = conflictingRooms(await roomFor(stmt,booking.room));
      const result = undo ? await stmt(`UPDATE bookings SET status='confirmed',no_show_at=NULL WHERE id=? AND no_show_at IS NOT NULL AND departure>? AND NOT EXISTS
          (SELECT 1 FROM calendar_reservations WHERE room IN (${placeholders(linked)}) AND ${occupying} AND id<>? AND ${reservationOverlap})`,
          booking.id,today(),...linked,booking.id,booking.departure,booking.arrival).run()
        : await stmt("UPDATE bookings SET status='cancelled',no_show_at=? WHERE id=? AND status='confirmed' AND arrival<=?",new Date().toISOString(),booking.id,today()).run();
      if (!result.meta.changes) fail(undo ? 'Those dates have been taken by another booking, or the stay is over.' : 'Only a confirmed booking can be marked as a no-show, from its check-in day.',409);
      await recordBooking(stmt,user,undo ? 'No-show undone' : 'Marked as a no-show',booking.id);
      return json({status:undo ? 'confirmed' : 'cancelled',noShow:!undo});
    }
    if (typeof data.action !== 'string' || !Object.hasOwn(ownerActions,data.action) || typeof data.id !== 'string') fail('Invalid booking action.');
    const action = ownerActions[data.action];
    const current = today();
    const args = data.action==='check-in' ? [current,current] : data.action==='check-out' ? [current] : [];
    const update = stmt(`UPDATE bookings SET status=? WHERE id=? AND ${action.condition}`,action.status,data.id,...args);
    let result;
    if (data.action==='check-out') {
      const [,updated] = await env.DB.batch([stmt(`INSERT INTO checkout_cleaning (booking,queued_at)
        SELECT id,? FROM bookings WHERE id=? AND status='checked_in' AND departure<=?
        ON CONFLICT(booking) DO NOTHING`,new Date().toISOString(),data.id,current),update]);
      result = updated;
    } else result = await update.run();
    if (!result.meta.changes) fail('This action is no longer available for the booking.',409);
    // Cancelled before the stay means refunded: whatever the guest paid is recorded as given back.
    let refunded = 0;
    if (data.action==='cancel') {
      const paid = (await stmt(`SELECT COALESCE(SUM(${transactionNet}),0) AS net FROM stay_transactions WHERE booking=?`,data.id).first()).net;
      if (paid>0) {
        await stmt(`INSERT INTO stay_transactions (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created,method) VALUES (?,?,'refund',?,?,?,?,?,'')
          ON CONFLICT(kind,reference) DO NOTHING`,crypto.randomUUID(),data.id,paid,current,'CANCELLED-'+data.id,user.id,new Date().toISOString()).run();
        refunded = paid;
        await recordBooking(stmt,user,`Refund of ${receiptMoney(paid).replace('.00','')} recorded for the cancellation`,data.id);
      }
    }
    await recordBooking(stmt,user,{'check-in':'Checked in','check-out':'Checked out',cancel:'Booking cancelled','remove-block':'Repair block removed'}[data.action],data.id);
    return json({status:action.status,refunded});
  }
  if (path === '/api/extend') {
    const id = get ? url.searchParams.get('id') : data.id;
    if (user.role !== 'guest' || typeof id !== 'string') fail('Guest booking required.',403);
    const booking = await stmt(`SELECT * FROM bookings WHERE id=? AND account=? AND ${activeStay}`,id,user.id).first();
    if (!booking) fail('Booking not found.',404);
    const room = await roomFor(stmt,booking.room);
    const current = today();
    if ((!get && data.room !== room.id) || booking.arrival > current || booking.departure < current) fail('An active booking for this room is required.');
    const conflicts = conflictingRooms(room);
    const conflictQuery = `FROM calendar_reservations WHERE room IN (${placeholders(conflicts)}) AND ${occupying} AND id<>?
      AND departure>?`;
    const conflictArgs = [...conflicts,booking.id,booking.departure];
    if (get) {
      const next = await stmt(`SELECT MIN(arrival) AS arrival ${conflictQuery}`,...conflictArgs).first();
      const limit = shiftDate(booking.arrival,90);
      const lastFree = next?.arrival ?? limit;
      const maxDeparture = lastFree < limit ? lastFree : limit;
      const pending=await stmt('SELECT booking FROM stay_extensions WHERE booking=?',booking.id).first();
      return json({maxDeparture:!pending && maxDeparture > booking.departure ? maxDeparture : null});
    }
    dates(booking.arrival,data.departure);
    if (data.departure <= booking.departure) fail('Choose a date after your current checkout.');
    // Apply only the change in the quoted price, keeping any prior negotiated
    // adjustment. Crossing a discount threshold can reduce a mixed-rate bill.
    const extra = extensionPrice(room,booking.arrival,booking.departure,data.departure);
    if (!extra) fail('Please contact reception for a quote for this extension.',409);
    const delta = extra.totalKobo;
    const update = stmt(`UPDATE bookings SET departure=? WHERE id=? AND departure=? AND room=? AND ${activeStay}
      AND EXISTS (SELECT 1 FROM booking_prices WHERE booking=bookings.id AND priced_through=bookings.departure AND total_kobo+?>0)
      AND NOT EXISTS (SELECT 1 FROM stay_extensions WHERE booking=bookings.id)
      AND NOT EXISTS (SELECT 1 ${conflictQuery} AND arrival<?)`,
      data.departure,booking.id,booking.departure,booking.room,delta,...conflictArgs,data.departure);
    const statements = [update,stmt(`UPDATE booking_prices SET total_kobo=total_kobo+?,priced_through=?
      WHERE booking=? AND priced_through=? AND changes()>0`,delta,data.departure,booking.id,booking.departure)];
    // Hold only a positive unpaid increase. Zero-cost extensions and credits
    // do not require checkout and must not create a zero-value payment hold.
    if (delta>0) statements.push(stmt(`INSERT INTO stay_extensions
      (booking,previous_departure,previous_priced_through,extra_kobo,hold_until,created)
      SELECT booking,?,?,?,?,? FROM booking_prices WHERE booking=? AND changes()>0
      AND total_kobo>COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=?),0)`,
      booking.departure,booking.departure,delta,new Date(Date.now()+holdMs).toISOString(),new Date().toISOString(),booking.id,booking.id));
    const [result]=await env.DB.batch(statements);
    if (!result.meta.changes) fail('The apartment is unavailable for those extra nights, or your booking has changed.',409);
    const due = await stmt(`SELECT q.total_kobo - COALESCE((SELECT SUM(${transactionNet}) FROM stay_transactions WHERE booking=q.booking),0) AS kobo
      FROM booking_prices q WHERE q.booking=?`,booking.id).first();
    const credit=Math.max(0,-due.kobo);
    await recordBooking(stmt,user,`Guest extended to ${data.departure}${credit?', credit for review':due.kobo>0?', balance outstanding':''}`,booking.id);
    return json({id:booking.id,due:Math.max(0,due.kobo),credit});
  }
  if (!get && path === '/api/reports') {
    if (!categories[user.role]?.includes(data.category)) fail('Select a valid category.');
    const isSurroundings = data.room==='property-surroundings' && user.role==='staff' && data.category==='Environment';
    if (data.room==='property-surroundings' && !isSurroundings) fail('Choose Environment to report an issue around the property.');
    const room = isSurroundings ? {id:'property-surroundings'} : await operationalRoom(stmt,data.room);
    const details = typeof data.details === 'string' ? data.details.trim() : '';
    if (!details || details.length > 2000) fail('Enter up to 2,000 characters.');
    if (user.role === 'guest' && !await stmt(`SELECT id FROM bookings WHERE account=? AND room=? AND ${activeStay} AND arrival<=? AND departure>=?`, user.id,room.id,today(),today()).first()) fail('An active booking for this room is required.',403);
    const id = crypto.randomUUID();
    await stmt('INSERT INTO reports (id,account,room,category,details,created) VALUES (?,?,?,?,?,?)',id,user.id,room.id,data.category,details,new Date().toISOString()).run();
    await record(stmt,user,`${data.category} report sent`,{room:room.id});
    return json({id},201);
  }
  if (!get && path === '/api/resolve') {
    if (user.role !== 'owner') fail('Owner access required.',403);
    if (typeof data.id !== 'string') fail('Report not found.',404);
    const result = await stmt("UPDATE reports SET status='Resolved' WHERE id=?",data.id).run();
    if (!result.meta.changes) fail('Report not found.',404);
    const report = await stmt('SELECT room,category FROM reports WHERE id=?',data.id).first();
    await record(stmt,user,`${report.category} report resolved`,{room:report.room});
    return json({});
  }
  return json({error:'Page not found.'},404);
}
