// Front desk: walk-in bookings, the log book and staff working hours.
// A walk-in is saved as an ordinary booking, so the guest calendar, Make It Sell, payments, caution fees
// and checkout cleaning treat it like any other stay. Only the guest's details live in walk_in_bookings.
import {quoteBooking, shiftDate} from './pricing.js';
import {workTimes} from './operations.mjs';
import {bookingNumber, keptMoney, numberInsert, withNumbers} from './membership.mjs';

// Bookings belong to a guest account with an email address. A walk-in who gives none gets an account at an
// address that can't exist (.invalid is reserved), which is never shown or written to.
const noEmailDomain = '@walk-in.invalid';
export const hasEmail = email => Boolean(email) && !email.endsWith(noEmailDomain);
/** Runs these database reads side by side: each trip to the database takes time, so waiting in turn adds up. */
export const together = async parts => Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([key,part])=>[key,await part])));
export const shownEmail = row => hasEmail(row.email) ? row : {...row, email:''};

const earliestArrival = day => shiftDate(day,-14);   // a stay can be typed in up to two weeks late
const runsDesk = user => user?.role==='owner' || (user?.role==='staff' && user.staff_role==='manager');
export const canRunDesk = runsDesk;

const logInsert = (stmt, user, details, {kind='activity', room=null, booking=null}={}) => stmt(
  'INSERT INTO log_book (id,account,kind,room,booking,details,created) VALUES (?,?,?,?,?,?,?)',
  crypto.randomUUID(),user.id,kind,room,booking,details.slice(0,2000),new Date().toISOString());
/** Notes an action in the log book. The action itself has already happened, so a failure here is only reported. */
export async function record(stmt, user, details, about) {
  try { await logInsert(stmt,user,details,about).run(); }
  catch (error) { console.error('Log book entry failed',error); }
}
/** The same, for an action on a booking: adds the guest and the apartment. */
export async function recordBooking(stmt, user, action, booking) {
  try {
    const row = await stmt(`SELECT b.room,b.status,b.reason,a.email,COALESCE(i.guest_name,w.guest_name) AS guest
      FROM bookings b JOIN accounts a ON a.id=b.account LEFT JOIN booking_identity i ON i.booking=b.id
      LEFT JOIN walk_in_bookings w ON w.booking=b.id WHERE b.id=?`,booking).first();
    if (row) await logInsert(stmt,user,`${action} · ${row.reason || row.guest || row.email}`,{room:row.room,booking}).run();
  } catch (error) { console.error('Log book entry failed',error); }
}

/** Moved bookings with a question about money the owner has not answered yet. counted_rooms and earlier_kobo: the money under another apartment than the guest's. */
export const openMoves = all => all(`SELECT m.id,m.booking,m.from_room,m.to_room,m.created,m.extra_kobo,m.method,m.total_kobo,m.price_state,m.money_state,
    b.room,b.arrival,b.departure,COALESCE(i.guest_name,w.guest_name,a.email) AS guest,COALESCE(s.name,s.email) AS moved_by,q.total_kobo AS quoted_kobo,
    (SELECT GROUP_CONCAT(DISTINCT counted_room) FROM stay_transactions WHERE booking=b.id AND counted_room<>b.room) AS counted_rooms,
    COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END) FROM stay_transactions WHERE booking=b.id AND counted_room<>b.room),0) AS earlier_kobo
  FROM booking_moves m JOIN bookings b ON b.id=m.booking JOIN accounts a ON a.id=b.account JOIN accounts s ON s.id=m.moved_by
  LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id LEFT JOIN booking_prices q ON q.booking=b.id
  WHERE (m.price_state='open' OR m.money_state='open') AND ${keptMoney} ORDER BY m.created`);

/** Answers the front-desk routes, or returns null so the caller carries on. */
export async function frontDesk(ctx) {
  const {path, get, url, data, user, env, stmt, all, json, fail, today, date, dates, requiredText, emailAddress, amountInKobo,
    phoneNumber, operationalRoom, operationalRooms, rooms, conflictingRooms, occupying, placeholders, bookingInsert, paymentMethods, sendReceipts, bookingMail, findBlocked} = ctx;
  const now = () => new Date().toISOString();
  const naira = kobo => '₦'+(kobo/100).toLocaleString('en-US');

  // Who holds these dates, in words the desk can act on.
  async function clash(room, arrival, departure, {except='', allowCheckoutAtArrival=false}={}) {
    const ids = conflictingRooms(room);
    const row = await stmt(`SELECT r.id,r.room,r.arrival,r.departure,r.status,COALESCE(i.guest_name,w.guest_name,h.guest_name) AS guest
      FROM calendar_reservations r LEFT JOIN booking_identity i ON i.booking=r.id LEFT JOIN walk_in_bookings w ON w.booking=r.id
      LEFT JOIN imported_booking_holds h ON h.id=r.id
      WHERE r.room IN (${placeholders(ids)}) AND r.${occupying} AND r.id<>? AND r.arrival ${allowCheckoutAtArrival ? '<' : '<='} ?
      AND (r.departure>? OR (r.departure=? AND r.status<>'blocked')) ORDER BY r.arrival LIMIT 1`,...ids,except,departure,arrival,arrival).first();
    if (!row) return 'This apartment is unavailable for those dates.';
    const day = iso => new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'}).format(new Date(iso));
    const where = row.room===room.id ? room.name : rooms.find(other=>other.id===row.room)?.name ?? 'a connected apartment';
    const who = row.id.startsWith('marketplace-') ? 'a Make It Sell booking' : row.guest ?? (row.status==='blocked' ? 'a repair block' : 'another booking');
    return `${where} is taken by ${who}, ${day(row.arrival)} to ${day(row.departure)}. Choose other dates or another apartment.`;
  }

  if (path==='/api/walk-in') {
    if (!runsDesk(user)) fail('Owner or manager access required.',403);
    const day = today(), earliest = earliestArrival(day);
    if (get) {
      const countedRooms = '(SELECT GROUP_CONCAT(DISTINCT COALESCE(counted_room,b.room)) FROM stay_transactions WHERE booking=b.id) AS counted_rooms';
      const held = all(`SELECT r.id,r.room,r.arrival,r.departure,r.status,COALESCE(i.guest_name,w.guest_name,h.guest_name) AS guest
        FROM calendar_reservations r LEFT JOIN booking_identity i ON i.booking=r.id LEFT JOIN walk_in_bookings w ON w.booking=r.id
        LEFT JOIN imported_booking_holds h ON h.id=r.id
        WHERE r.${occupying} AND r.departure>=? ORDER BY r.arrival`,earliest);
      const partnerRooms = operationalRooms();
      const latest = all(`SELECT b.id,b.room,b.arrival,b.departure,b.status,b.no_show_at,w.guest_name,w.phone,w.guest_count,w.note,w.created,${countedRooms},
          a.email,COALESCE(s.name,s.email) AS recorded_by,n.number,q.total_kobo AS quoted_kobo,q.priced_through,
          COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END) FROM stay_transactions WHERE booking=b.id),0) AS paid_kobo
        FROM walk_in_bookings w JOIN bookings b ON b.id=w.booking JOIN accounts a ON a.id=b.account JOIN accounts s ON s.id=w.recorded_by
        LEFT JOIN booking_prices q ON q.booking=b.id LEFT JOIN booking_numbers n ON n.booking=b.id
        WHERE b.status IN ('confirmed','checked_in') OR b.departure>=? ORDER BY w.created DESC LIMIT 60`,shiftDate(day,-7));
      // Every other guest booked or staying, and no-shows that can still be undone, so a manager can look after them too.
      const online = user.role==='owner' ? [] : all(`SELECT b.id,b.room,b.arrival,b.departure,b.status,b.no_show_at,p.name AS roomName,i.guest_name,i.guest_count,i.whatsapp,${countedRooms},
          a.email,n.number,q.total_kobo AS quoted_kobo,q.priced_through,
          COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END) FROM stay_transactions WHERE booking=b.id),0) AS paid_kobo
        FROM bookings b JOIN accounts a ON a.id=b.account LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN partner_listings p ON p.id=b.room
        LEFT JOIN booking_prices q ON q.booking=b.id LEFT JOIN booking_numbers n ON n.booking=b.id
        WHERE (b.status='checked_in' OR (b.status='confirmed' AND b.departure>=?) OR (b.no_show_at IS NOT NULL AND b.departure>?))
          AND NOT EXISTS (SELECT 1 FROM walk_in_bookings WHERE booking=b.id) ORDER BY b.arrival`,day,day);
      const [holds,partners,walkIns,others] = await Promise.all([held,partnerRooms,latest,online]);
      const recent = [...walkIns.map(b=>({...b,walk_in:1})),...others];
      const apartments = [...rooms,...partners].filter(room=>!room.retired);
      return json({today:day, earliest, recent:(await withNumbers(stmt,recent)).map(shownEmail), holds:apartments.flatMap(room=>{
        const ids = conflictingRooms(room);
        return holds.filter(hold=>ids.includes(hold.room)).map(hold=>({
          room:room.id, arrival:hold.arrival,
          // A booked guest's checkout day stays taken, the same as on the guest calendar.
          departure:hold.status==='blocked' ? hold.departure : shiftDate(hold.departure,1),
          label:hold.id.startsWith('marketplace-') ? 'Make It Sell' : hold.guest ?? (hold.status==='blocked' ? 'Repair' : 'Booked')
        }));
      })});
    }
    const name = requiredText(data.guestName,'the guest’s name',120);
    const room = await operationalRoom(stmt,data.room);
    dates(data.arrival,data.departure);
    if (data.arrival<earliest) fail('Check-in can be up to two weeks ago.');
    if (data.departure<=day) fail('Checkout must be after today.');
    const guests = Number(data.guestCount || 1);
    if (!Number.isInteger(guests) || guests<1 || guests>12) fail('Choose between 1 and 12 guests.');
    if (room.capacity && guests>room.capacity) fail(`${room.name} accommodates up to ${room.capacity} guests.`);
    const note = String(data.note ?? '').trim();
    if (note.length>500) fail('Keep the note under 500 characters.');
    const phone = String(data.phone ?? '').trim() ? phoneNumber(data.phone) : null;
    if (String(data.phone ?? '').trim() && !phone) fail('Check the phone number. For a number outside Nigeria, start with + and the country code.');
    const quote = quoteBooking(room,data.arrival,data.departure);
    const total = String(data.total ?? '').trim() ? amountInKobo(String(data.total).trim()) : quote?.totalKobo ?? null;
    const paid = String(data.paid ?? '').trim() ? amountInKobo(String(data.paid).trim()) : 0;
    if (paid && !total) fail('Enter the price for the stay before recording a payment.');
    if (paid>total) fail('The payment is more than the price for the stay.');
    const caution = data.caution==='yes' ? (room.cautionFeeKobo || fail('This apartment has no caution deposit.')) : 0;
    if ((paid || caution) && (!Object.hasOwn(paymentMethods,data.method ?? '') || data.method==='online')) fail('Choose how the guest paid.');
    const here = data.arrived==='yes' && data.arrival<=day;

    // The guest's own account when they give its email, the same walk-in account when the phone number is known.
    const email = String(data.email ?? '').trim() ? emailAddress(data.email) : null;
    let account = email ? await stmt('SELECT id,role FROM accounts WHERE email=?',email).first()
      : phone ? await stmt(`SELECT a.id,a.role FROM walk_in_bookings w JOIN bookings b ON b.id=w.booking JOIN accounts a ON a.id=b.account
          WHERE w.phone=? AND a.role='guest' ORDER BY w.created DESC LIMIT 1`,phone).first() : null;   // including a guest who has become a member since
    if (account && account.role!=='guest') fail('That email belongs to a staff account. Use the guest’s own email or leave it blank.',409);
    const blocked = await findBlocked(stmt,{name,phone,email});
    if (blocked && data.allowBlocked!=='yes') return json({blocked:true,error:`${blocked.sure ? `${blocked.name} is on your blocked list` : `A guest named ${blocked.name} is on your blocked list`}: ${blocked.reason}`},409);
    const id = crypto.randomUUID(), transaction = crypto.randomUUID(), created = now();
    const setup = [];
    if (!account) {
      account = {id:crypto.randomUUID()};
      // Added only with the booking, so a clash leaves nothing behind. No password: the guest sets one with "Forgot password".
      setup.push(stmt(`INSERT INTO accounts (id,email,password,role) VALUES (?,?,'','guest')`,account.id,email ?? account.id+noEmailDomain));
    }
    const saved = 'FROM bookings WHERE id=?';
    const statements = [...setup,
      bookingInsert(stmt,id,account.id,room,data.arrival,data.departure,here?'checked_in':'confirmed','',earliest,{allowCheckoutAtArrival:true}),
      stmt(`INSERT INTO walk_in_bookings (booking,guest_name,phone,guest_count,note,recorded_by,created) SELECT id,?,?,?,?,?,? ${saved}`,
        name,phone,guests,note,user.id,created,id),
      numberInsert(stmt,id)];
    if (total) statements.push(stmt(`INSERT INTO booking_prices (booking,total_kobo,priced_through,discount_kobo) SELECT id,?,?,? ${saved}`,
      total,data.departure,total===quote?.totalKobo ? quote.discountKobo : 0,id));
    if (paid) statements.push(stmt(`INSERT INTO stay_transactions (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created,method)
      SELECT ?,id,'payment',?,?,?,?,?,? ${saved}`,transaction,paid,day,
      String(data.reference ?? '').trim().slice(0,120) || 'WALK-IN-'+id.slice(0,8).toUpperCase(),user.id,created,data.method,id));
    if (caution) statements.push(stmt(`INSERT INTO caution_fees (booking,amount_kobo,status,collected_by,collected_at,payment)
      SELECT id,?,'held',?,?,? ${saved}`,caution,user.id,created,paid ? transaction : null,id));
    if (setup.length) statements.push(stmt('DELETE FROM accounts WHERE id=? AND NOT EXISTS (SELECT 1 FROM bookings WHERE account=?)',account.id,account.id));
    let results;
    try { results = await env.DB.batch(statements); }
    catch (error) {
      if (String(error.message).includes('stay_transactions')) fail('That payment reference is already used. Enter a different one.',409);
      if (String(error.message).includes('accounts.email')) fail('That guest was just added. Try again.',409);
      throw error;
    }
    if (!results[setup.length].meta.changes) fail(await clash(room,data.arrival,data.departure,{allowCheckoutAtArrival:true}),409);
    await recordBooking(stmt,user,here ? 'Walk-in checked in' : 'Walk-in booked',id);
    if (blocked) await recordBooking(stmt,user,'Booked although the name or contact is on the blocked list',id);
    if (paid) await recordBooking(stmt,user,`Payment of ${naira(paid)} recorded`,id);
    if (caution) await recordBooking(stmt,user,`Caution deposit of ${naira(caution)} collected`,id);
    const receipts = paid ? await sendReceipts(transaction) : {receipt:null,whatsapp:null};
    if (!here && email) await bookingMail(id,'confirmed');
    const member = await stmt('SELECT 1 AS ok FROM members WHERE account=?',account.id).first();
    return json({id, number:await bookingNumber(stmt,id), member:Boolean(member), status:here?'checked_in':'confirmed', total, paid, caution, account:account.id, ...receipts},201);
  }

  // Moves a booking to other dates or another apartment, or changes its price.
  // `extra` answers "Did the guest pay extra?": no = the price and the money recorded stay as they are, yes = the extra is added to
  // the price and recorded as a payment, later = the price becomes `total` and the difference is left to pay.
  // `money` says which apartment the money already paid counts under, old or new. Whoever makes the move, owner or manager, answers
  // and it counts at once: the owner asked for no approvals (16 Dec 2026).
  if (!get && path==='/api/booking-change') {
    if (!runsDesk(user)) fail('Owner or manager access required.',403);
    const booking = typeof data.id==='string' ? await stmt(`SELECT b.*,w.booking IS NOT NULL AS walk_in,COALESCE(i.guest_count,w.guest_count) AS guests
      FROM bookings b LEFT JOIN walk_in_bookings w ON w.booking=b.id LEFT JOIN booking_identity i ON i.booking=b.id
      WHERE b.id=? AND b.status IN ('confirmed','checked_in')`,data.id).first() : null;
    if (!booking) fail('Only a confirmed or checked-in booking can be changed.',404);
    const day = today();
    const room = await operationalRoom(stmt,data.room || booking.room);
    const arrival = data.arrival || booking.arrival, departure = data.departure;
    if (room.retired && room.id!==booking.room) fail('This apartment is no longer offered.',410);
    dates(arrival,departure);
    if (arrival!==booking.arrival && booking.status==='checked_in') fail('This guest has already checked in, so the check-in date stays the same.');
    if (arrival!==booking.arrival && arrival<(booking.walk_in ? earliestArrival(day) : day)) fail('Check-in can’t be in the past.');
    if (departure<day) fail('Checkout can’t be in the past.');
    if (room.id!==booking.room && room.capacity && booking.guests>room.capacity) fail(`${room.name} accommodates up to ${room.capacity} guests. This booking is for ${booking.guests}.`);
    const answer = data.extra ?? 'later';
    if (!['no','yes','later','payment'].includes(answer)) fail('Choose how to handle the payment.');
    const againstBalance = answer==='payment';
    const total = answer==='later' && String(data.total ?? '').trim() ? amountInKobo(String(data.total).trim()) : null;
    if (data.extra==='later' && !total) fail('Enter the new price for the stay.');
    const extra = answer==='yes' || againstBalance ? amountInKobo(String(data.extraPaid ?? '').trim()) : 0;
    if (extra && (!Object.hasOwn(paymentMethods,data.method ?? '') || data.method==='online')) fail('Choose how the guest paid.');
    const transaction = crypto.randomUUID(), move = crypto.randomUUID();
    const requestKey = typeof data.requestId==='string' && /^[a-f0-9-]{36}$/.test(data.requestId) ? data.requestId : null;
    const alreadySaved = () => requestKey && stmt('SELECT 1 AS ok FROM booking_moves WHERE booking=? AND moved_by=? AND request_key=?',
      booking.id,user.id,requestKey).first();
    if (await alreadySaved()) return json({alreadySaved:true});
    const [before,counted] = await Promise.all([stmt('SELECT total_kobo FROM booking_prices WHERE booking=?',booking.id).first(),
      all('SELECT DISTINCT COALESCE(counted_room,?) AS room FROM stay_transactions WHERE booking=?',booking.room,booking.id)]);
    const moved = room.id!==booking.room || arrival!==booking.arrival || departure!==booking.departure;
    if (!moved && !againstBalance && (!total || total===before?.total_kobo)) fail('Change the dates, apartment or price, or record a payment against the balance.');
    const quote = quoteBooking(room,arrival,departure);
    const ids = conflictingRooms(room);
    const saved = 'FROM bookings WHERE id=? AND room=? AND arrival=? AND departure=?', values = [booking.id,room.id,arrival,departure];
    const priced = total && total!==before?.total_kobo ? total : null;
    const otherRoom = room.id!==booking.room, asksMoney = otherRoom && counted.some(entry=>entry.room!==room.id);
    const moneyState = !asksMoney ? 'none' : data.money==='new' ? 'new' : 'old';
    const now_ = now(), done = 'EXISTS (SELECT 1 FROM booking_moves WHERE id=?)';
    const [result] = await env.DB.batch([
      stmt(`UPDATE bookings SET room=?,arrival=?,departure=? WHERE id=? AND room=? AND arrival=? AND departure=? AND status=?
        AND NOT EXISTS (SELECT 1 FROM booking_moves WHERE booking=bookings.id AND moved_by=? AND request_key=?)
        ${moved ? `AND NOT EXISTS (SELECT 1 FROM calendar_reservations WHERE room IN (${placeholders(ids)}) AND ${occupying} AND id<>? AND arrival<=?
         AND (departure>? OR (departure=? AND status<>'blocked')))` : ''}
        ${againstBalance ? `AND ? <= (SELECT total_kobo FROM booking_prices WHERE booking=bookings.id) -
          COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END)
          FROM stay_transactions WHERE booking=bookings.id),0)` : ''}`,
        room.id,arrival,departure,booking.id,booking.room,booking.arrival,booking.departure,booking.status,user.id,requestKey,
        ...(moved ? [...ids,booking.id,departure,arrival,arrival] : []),...(againstBalance ? [extra] : [])),
      // Straight after the change and only if it happened. Everything about money below needs this row, so pressing Save twice never counts twice.
      stmt(`INSERT INTO booking_moves (id,booking,from_room,to_room,moved_by,created,extra_kobo,method,total_kobo,price_state,money_state,request_key)
        SELECT ?,id,?,?,?,?,?,?,?,?,?,? ${saved} AND changes()>0`,move,booking.room,room.id,user.id,now_,extra || null,extra ? data.method : '',priced,
        extra || priced ? 'approved' : 'none',moneyState,requestKey,...values),
      ...(otherRoom ? [stmt(`UPDATE booking_moves SET money_state='replaced' WHERE booking=? AND id<>? AND money_state='open' AND ${done}`,booking.id,move,move),
        moneyState==='new' ? stmt(`UPDATE stay_transactions SET counted_room=NULL WHERE booking=? AND ${done}`,booking.id,move)
          : stmt(`UPDATE stay_transactions SET counted_room=? WHERE booking=? AND counted_room IS NULL AND ${done}`,booking.room,booking.id,move)] : []),
      ...(priced ? [stmt(`UPDATE booking_moves SET price_state='replaced' WHERE booking=? AND id<>? AND price_state='open' AND total_kobo IS NOT NULL AND ${done}`,booking.id,move,move)] : []),
      ...(extra ? [stmt(`INSERT INTO stay_transactions (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created,method)
          SELECT ?,booking,'payment',?,?,?,?,?,? FROM booking_moves WHERE id=?`,transaction,extra,day,'EXTRA-'+transaction.slice(0,8).toUpperCase(),user.id,now_,data.method,move),
        ...(!againstBalance || moved ? [stmt(`UPDATE booking_prices SET total_kobo=total_kobo+?,priced_through=? WHERE booking=? AND ${done}`,
          againstBalance ? 0 : extra,departure,booking.id,move)] : [])] : []),
      // The same price now covers the new dates.
      ...(answer==='no' ? [stmt(`UPDATE booking_prices SET priced_through=? WHERE booking=? AND ${done}`,departure,booking.id,move)] : []),
      ...(total ? [stmt(`INSERT INTO booking_prices (booking,total_kobo,priced_through,discount_kobo) SELECT id,?,?,? ${saved} AND ${done}
        ON CONFLICT(booking) DO UPDATE SET total_kobo=excluded.total_kobo,priced_through=excluded.priced_through,discount_kobo=excluded.discount_kobo`,
        total,departure,total===quote?.totalKobo ? quote.discountKobo : 0,...values,move)] : []),
      // The new dates and price replace an extension the guest has not paid for yet.
      ...(!againstBalance || moved ? [stmt(`DELETE FROM stay_extensions WHERE booking IN (SELECT id ${saved} AND ${done})`,...values,move)] : []),
      ...(arrival!==booking.arrival ? [stmt(`DELETE FROM booking_messages WHERE kind='reminder' AND booking IN (SELECT id ${saved} AND ${done})`,...values,move)] : [])
    ]);
    if (!result.meta.changes) {
      if (await alreadySaved()) return json({alreadySaved:true});
      if (againstBalance) {
        const balance = await stmt(`SELECT total_kobo-COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END)
          FROM stay_transactions WHERE booking=?),0) AS due FROM booking_prices WHERE booking=?`,booking.id,booking.id).first();
        if (extra>(balance?.due ?? 0)) fail('The payment exceeds the outstanding balance. Refresh and check the amount.',409);
      }
      fail(await clash(room,arrival,departure,{except:booking.id}),409);
    }
    const said = [room.id!==booking.room && `moved from ${rooms.find(r=>r.id===booking.room)?.name ?? booking.room}`,
      (arrival!==booking.arrival || departure!==booking.departure) && `dates changed from ${booking.arrival} – ${booking.departure} to ${arrival} – ${departure}`,
      priced && `price set to ${naira(priced)}`, extra && (againstBalance ? `payment of ${naira(extra)} recorded` : `guest paid ${naira(extra)} extra`), answer==='no' && 'no extra payment',
      asksMoney && `money already paid counts under ${moneyState==='new' ? 'the new' : 'the earlier'} apartment`].filter(Boolean).join(', ');
    await recordBooking(stmt,user,said[0].toUpperCase()+said.slice(1),booking.id);
    const receipts = extra ? await sendReceipts(transaction) : {receipt:null,whatsapp:null};
    return json({emailed:data.notify==='yes' ? await bookingMail(booking.id,'changed') : null, extra, ...receipts});
  }

  // Only for moves saved on 16 Dec 2026, when managers' answers still waited for the owner: approve the extra payment or new price, and choose where money already paid counts.
  if (!get && path==='/api/booking-move-answer') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const answers = {price:['approve','decline'],money:['old','new']};
    if (typeof data.id!=='string' || !Object.hasOwn(answers,data.part ?? '') || !answers[data.part].includes(data.answer)) fail('Choose an answer.');
    const move = await stmt(`SELECT m.*,b.room,b.arrival,b.departure FROM booking_moves m JOIN bookings b ON b.id=m.booking
      WHERE m.id=? AND m.${data.part}_state='open' AND ${keptMoney}`,data.id).first();
    if (!move) fail('This has already been answered, or the booking has changed.',409);
    const still = `EXISTS (SELECT 1 FROM booking_moves WHERE id=? AND ${data.part}_state='open')`;
    const transaction = crypto.randomUUID(), statements = [];
    const approved = data.part==='price' && data.answer==='approve';
    if (approved && move.extra_kobo) {
      const paidOn = new Date(Date.parse(move.created)+3600000).toISOString().slice(0,10);   // the day in Lagos when the manager entered it
      statements.push(stmt(`INSERT INTO stay_transactions (id,booking,kind,amount_kobo,paid_on,reference,recorded_by,created,method)
          SELECT ?,booking,'payment',extra_kobo,?,?,moved_by,?,method FROM booking_moves WHERE id=? AND price_state='open'`,
          transaction,paidOn,'EXTRA-'+transaction.slice(0,8).toUpperCase(),now(),move.id),
        stmt(`UPDATE booking_prices SET total_kobo=total_kobo+? WHERE booking=? AND ${still}`,move.extra_kobo,move.booking,move.id));
    } else if (approved) {
      const quote = quoteBooking(await operationalRoom(stmt,move.room),move.arrival,move.departure);
      statements.push(stmt(`INSERT INTO booking_prices (booking,total_kobo,priced_through,discount_kobo) SELECT booking,total_kobo,?,? FROM booking_moves WHERE id=? AND price_state='open'
        ON CONFLICT(booking) DO UPDATE SET total_kobo=excluded.total_kobo,priced_through=excluded.priced_through,discount_kobo=excluded.discount_kobo`,
        move.departure,move.total_kobo===quote?.totalKobo ? quote.discountKobo : 0,move.id));
    } else if (data.answer==='new') statements.push(stmt(`UPDATE stay_transactions SET counted_room=NULL WHERE booking=? AND ${still}`,move.booking,move.id));
    const state = {approve:'approved',decline:'declined'}[data.answer] ?? data.answer;
    const results = await env.DB.batch([...statements,stmt(`UPDATE booking_moves SET ${data.part}_state=?,answered_at=? WHERE id=? AND ${data.part}_state='open'`,state,now(),move.id)]);
    if (!results.at(-1).meta.changes) fail('This has already been answered.',409);
    const what = move.extra_kobo ? `extra payment of ${naira(move.extra_kobo)}` : `new price of ${naira(move.total_kobo ?? 0)}`;
    const nameOf = id => rooms.find(other=>other.id===id)?.name ?? 'the apartment';
    await recordBooking(stmt,user,data.part==='price' ? `${approved ? 'Approved' : 'Declined'} the ${what}`
      : data.answer==='new' ? `Money already paid now counts under ${nameOf(move.room)}` : 'Money already paid stays under the earlier apartment',move.booking);
    return json(approved && move.extra_kobo ? await sendReceipts(transaction) : {});
  }

  if (path==='/api/log-book') {
    if (!['owner','staff'].includes(user.role)) fail('Staff access required.',403);
    if (get) {
      const everything = runsDesk(user);
      const select = `SELECT l.id,l.kind,l.room,l.booking,l.details,l.created,a.email,a.role,a.staff_role,a.name AS author,p.name AS roomName${everything ? ',COALESCE(i.guest_name,w.guest_name) AS guest' : ''}
        FROM log_book l JOIN accounts a ON a.id=l.account LEFT JOIN partner_listings p ON p.id=l.room
        LEFT JOIN booking_identity i ON i.booking=l.booking LEFT JOIN walk_in_bookings w ON w.booking=l.booking`;
      // Read separately, so many automatic entries never push out what people wrote.
      const written = all(`${select} WHERE l.kind<>'activity'${everything ? '' : ' AND l.account=?'} ORDER BY l.created DESC LIMIT 300`,...(everything ? [] : [user.id]));
      const actions = everything ? all(`${select} WHERE l.kind='activity' ORDER BY l.created DESC LIMIT 400`) : [];
      const staying = everything ? all(`SELECT b.id,b.room,b.arrival,b.departure,b.status,COALESCE(i.guest_name,w.guest_name) AS guest FROM bookings b
          LEFT JOIN booking_identity i ON i.booking=b.id LEFT JOIN walk_in_bookings w ON w.booking=b.id
          WHERE b.arrival<=? AND (b.status='checked_in' OR (b.status='checked_out' AND b.departure>=?)) ORDER BY b.arrival DESC`,today(),shiftDate(today(),-7)) : [];
      const read = await together({written,actions,staying,partnerRooms:operationalRooms()});
      return json({entries:[...read.written,...read.actions].sort((a,b)=>a.created<b.created ? 1 : -1).map(shownEmail), everything, today:today(), partnerRooms:read.partnerRooms,
        stays:read.staying
          .map(stay=>({...stay,rooms:rooms.filter(room=>(rooms.find(r=>r.id===stay.room)?.resources ?? []).some(part=>room.resources.includes(part))).map(room=>room.id).concat(stay.room)}))});
    }
    if (!['note','incident','emergency'].includes(data.kind)) fail('Choose what kind of entry this is.');
    const details = requiredText(data.details,'what happened, in a note',2000);
    const room = data.room ? await operationalRoom(stmt,data.room) : null;
    // An entry about an apartment belongs to the stay of whoever is checked in there, unless the desk picks another.
    let stay = null;
    if (room && data.stay!=='none') {
      const linked = conflictingRooms(room);
      stay = runsDesk(user) && data.stay
        ? await stmt(`SELECT id FROM bookings WHERE id=? AND room IN (${placeholders(linked)})`,String(data.stay),...linked).first()
        : await stmt(`SELECT id FROM bookings WHERE room IN (${placeholders(linked)}) AND status='checked_in' AND arrival<=? ORDER BY room=? DESC LIMIT 1`,...linked,today(),room.id).first();
    }
    await logInsert(stmt,user,details,{kind:data.kind,room:room?.id ?? null,booking:stay?.id ?? null}).run();
    return json({},201);
  }

  if (path==='/api/shifts') {
    if (!['owner','staff'].includes(user.role)) fail('Staff access required.',403);
    if (get && user.role==='owner') {
      const start = shiftDate(today(),-13);
      return json(await together({today:today(), times:workTimes(stmt), shifts:all(`SELECT s.id,s.started_at,s.ended_at,s.note,a.email,a.staff_role
        FROM staff_shifts s JOIN accounts a ON a.id=s.staff WHERE s.ended_at IS NULL OR s.started_at>=? ORDER BY s.started_at DESC`,start)}));
    }
    if (user.role!=='staff') fail('Staff access required.',403);
    if (get) return json(await together({
      times:workTimes(stmt),
      open:stmt('SELECT id,started_at FROM staff_shifts WHERE staff=? AND ended_at IS NULL',user.id).first(),
      shifts:all('SELECT id,started_at,ended_at,note FROM staff_shifts WHERE staff=? AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 14',user.id)
    }));
    if (data.action==='start') {
      const result = await stmt(`INSERT INTO staff_shifts (id,staff,started_at) SELECT ?,?,?
        WHERE NOT EXISTS (SELECT 1 FROM staff_shifts WHERE staff=? AND ended_at IS NULL)`,crypto.randomUUID(),user.id,now(),user.id).run();
      if (!result.meta.changes) fail('You have already started work.',409);
      return json({},201);
    }
    if (data.action!=='finish') fail('Choose Start work or Finish work.');
    const note = requiredText(data.note,'a short note about your day',1000);
    const result = await stmt('UPDATE staff_shifts SET ended_at=?,note=? WHERE staff=? AND ended_at IS NULL',now(),note,user.id).run();
    if (!result.meta.changes) fail('Start work first.',409);
    return json({});
  }
  return null;
}
