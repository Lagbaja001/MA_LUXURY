// Front desk: walk-in bookings, the log book and staff working hours.
// A walk-in is saved as an ordinary booking, so the guest calendar, Make It Sell, payments, caution fees
// and checkout cleaning treat it like any other stay. Only the guest's details live in walk_in_bookings.
import {quoteBooking, shiftDate} from './pricing.js';

// Bookings belong to a guest account with an email address. A walk-in who gives none gets an account at an
// address that can't exist (.invalid is reserved), which is never shown or written to.
const noEmailDomain = '@walk-in.invalid';
export const hasEmail = email => Boolean(email) && !email.endsWith(noEmailDomain);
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

/** Answers the front-desk routes, or returns null so the caller carries on. */
export async function frontDesk(ctx) {
  const {path, get, url, data, user, env, stmt, all, json, fail, today, date, dates, requiredText, emailAddress, amountInKobo,
    phoneNumber, operationalRoom, operationalRooms, rooms, conflictingRooms, occupying, placeholders, bookingInsert, paymentMethods, sendReceipts} = ctx;
  const now = () => new Date().toISOString();
  const naira = kobo => '₦'+(kobo/100).toLocaleString('en-US');

  // Who holds these dates, in words the desk can act on.
  async function clash(room, arrival, departure, except='') {
    const ids = conflictingRooms(room);
    const row = await stmt(`SELECT r.id,r.room,r.arrival,r.departure,r.status,COALESCE(i.guest_name,w.guest_name,h.guest_name) AS guest
      FROM calendar_reservations r LEFT JOIN booking_identity i ON i.booking=r.id LEFT JOIN walk_in_bookings w ON w.booking=r.id
      LEFT JOIN imported_booking_holds h ON h.id=r.id
      WHERE r.room IN (${placeholders(ids)}) AND r.${occupying} AND r.id<>? AND r.arrival<=?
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
      const holds = await all(`SELECT r.id,r.room,r.arrival,r.departure,r.status,COALESCE(i.guest_name,w.guest_name,h.guest_name) AS guest
        FROM calendar_reservations r LEFT JOIN booking_identity i ON i.booking=r.id LEFT JOIN walk_in_bookings w ON w.booking=r.id
        LEFT JOIN imported_booking_holds h ON h.id=r.id
        WHERE r.${occupying} AND r.departure>=? ORDER BY r.arrival`,earliest);
      const apartments = [...rooms,...await operationalRooms()].filter(room=>!room.retired);
      const recent = await all(`SELECT b.id,b.room,b.arrival,b.departure,b.status,w.guest_name,w.phone,w.guest_count,w.note,w.created,
          a.email,s.email AS recorded_by,q.total_kobo AS quoted_kobo,q.priced_through,
          COALESCE((SELECT SUM(CASE WHEN kind='payment' THEN amount_kobo ELSE -amount_kobo END) FROM stay_transactions WHERE booking=b.id),0) AS paid_kobo
        FROM walk_in_bookings w JOIN bookings b ON b.id=w.booking JOIN accounts a ON a.id=b.account JOIN accounts s ON s.id=w.recorded_by
        LEFT JOIN booking_prices q ON q.booking=b.id
        WHERE b.status IN ('confirmed','checked_in') OR b.departure>=? ORDER BY w.created DESC LIMIT 60`,shiftDate(day,-7));
      return json({today:day, earliest, recent:recent.map(shownEmail), holds:apartments.flatMap(room=>{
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
          WHERE w.phone=? AND a.role='guest' AND a.email LIKE ? ORDER BY w.created DESC LIMIT 1`,phone,'%'+noEmailDomain).first() : null;
    if (account && account.role!=='guest') fail('That email belongs to a staff account. Use the guest’s own email or leave it blank.',409);
    const id = crypto.randomUUID(), transaction = crypto.randomUUID(), created = now();
    const setup = [];
    if (!account) {
      account = {id:crypto.randomUUID()};
      // Added only with the booking, so a clash leaves nothing behind. No password: the guest sets one with "Forgot password".
      setup.push(stmt(`INSERT INTO accounts (id,email,password,role) VALUES (?,?,'','guest')`,account.id,email ?? account.id+noEmailDomain));
    }
    const saved = 'FROM bookings WHERE id=?';
    const statements = [...setup,
      bookingInsert(stmt,id,account.id,room,data.arrival,data.departure,here?'checked_in':'confirmed','',earliest),
      stmt(`INSERT INTO walk_in_bookings (booking,guest_name,phone,guest_count,note,recorded_by,created) SELECT id,?,?,?,?,?,? ${saved}`,
        name,phone,guests,note,user.id,created,id)];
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
    if (!results[setup.length].meta.changes) fail(await clash(room,data.arrival,data.departure),409);
    await recordBooking(stmt,user,here ? 'Walk-in checked in' : 'Walk-in booked',id);
    if (paid) await recordBooking(stmt,user,`Payment of ${naira(paid)} recorded`,id);
    if (caution) await recordBooking(stmt,user,`Caution deposit of ${naira(caution)} collected`,id);
    const receipts = paid ? await sendReceipts(transaction) : {receipt:null,whatsapp:null};
    return json({id, status:here?'checked_in':'confirmed', total, paid, caution, account:account.id, ...receipts},201);
  }

  // The guest stays longer, leaves early, or the agreed price changes.
  if (!get && path==='/api/walk-in-change') {
    if (!runsDesk(user)) fail('Owner or manager access required.',403);
    const booking = typeof data.id==='string' ? await stmt(`SELECT b.* FROM bookings b JOIN walk_in_bookings w ON w.booking=b.id
      WHERE b.id=? AND b.status IN ('confirmed','checked_in')`,data.id).first() : null;
    if (!booking) fail('This walk-in stay has ended or was cancelled.',404);
    const room = await operationalRoom(stmt,booking.room);
    dates(booking.arrival,data.departure);
    if (data.departure<today()) fail('Checkout can’t be in the past.');
    const total = String(data.total ?? '').trim() ? amountInKobo(String(data.total).trim()) : null;
    if (data.departure===booking.departure && !total) fail('Choose a new checkout date or price.');
    const quote = quoteBooking(room,booking.arrival,data.departure);
    const ids = conflictingRooms(room);
    const [moved] = await env.DB.batch([
      stmt(`UPDATE bookings SET departure=? WHERE id=? AND departure=? AND status IN ('confirmed','checked_in') AND NOT EXISTS
        (SELECT 1 FROM calendar_reservations WHERE room IN (${placeholders(ids)}) AND ${occupying} AND id<>? AND arrival<=?
         AND (departure>? OR (departure=? AND status<>'blocked')))`,
        data.departure,booking.id,booking.departure,...ids,booking.id,data.departure,booking.arrival,booking.arrival),
      ...(total ? [stmt(`INSERT INTO booking_prices (booking,total_kobo,priced_through,discount_kobo) SELECT id,?,?,? FROM bookings WHERE id=? AND departure=?
        ON CONFLICT(booking) DO UPDATE SET total_kobo=excluded.total_kobo,priced_through=excluded.priced_through,discount_kobo=excluded.discount_kobo`,
        total,data.departure,total===quote?.totalKobo ? quote.discountKobo : 0,booking.id,data.departure)] : [])
    ]);
    if (!moved.meta.changes) fail(await clash(room,booking.arrival,data.departure,booking.id),409);
    await recordBooking(stmt,user,data.departure===booking.departure ? `Price set to ${naira(total)}` : `Checkout moved from ${booking.departure} to ${data.departure}`,booking.id);
    return json({});
  }

  if (path==='/api/log-book') {
    if (!['owner','staff'].includes(user.role)) fail('Staff access required.',403);
    if (get) {
      const everything = runsDesk(user);
      const entries = await all(`SELECT l.id,l.kind,l.room,l.booking,l.details,l.created,a.email,a.role,a.staff_role,p.name AS roomName
        FROM log_book l JOIN accounts a ON a.id=l.account LEFT JOIN partner_listings p ON p.id=l.room
        ${everything ? '' : "WHERE l.account=? AND l.kind<>'activity'"} ORDER BY l.created DESC LIMIT 400`,...(everything ? [] : [user.id]));
      return json({entries, everything, today:today(), partnerRooms:await operationalRooms()});
    }
    if (!['note','incident','emergency'].includes(data.kind)) fail('Choose what kind of entry this is.');
    const details = requiredText(data.details,'what happened, in a note',2000);
    const room = data.room ? await operationalRoom(stmt,data.room) : null;
    await logInsert(stmt,user,details,{kind:data.kind,room:room?.id ?? null}).run();
    return json({},201);
  }

  if (path==='/api/shifts') {
    if (!['owner','staff'].includes(user.role)) fail('Staff access required.',403);
    if (get && user.role==='owner') {
      const start = shiftDate(today(),-13);
      return json({today:today(), shifts:await all(`SELECT s.id,s.started_at,s.ended_at,s.note,a.email,a.staff_role
        FROM staff_shifts s JOIN accounts a ON a.id=s.staff WHERE s.ended_at IS NULL OR s.started_at>=? ORDER BY s.started_at DESC`,start)});
    }
    if (user.role!=='staff') fail('Staff access required.',403);
    if (get) return json({
      open:await stmt('SELECT id,started_at FROM staff_shifts WHERE staff=? AND ended_at IS NULL',user.id).first(),
      shifts:await all('SELECT id,started_at,ended_at,note FROM staff_shifts WHERE staff=? AND ended_at IS NOT NULL ORDER BY started_at DESC LIMIT 14',user.id)
    });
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
