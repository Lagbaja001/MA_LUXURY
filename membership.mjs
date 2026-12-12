// Membership: levels, points, booking numbers and bringing a front-desk stay into a guest's own account.
import {hasEmail, record} from './front-desk.mjs';

// The owner's rules: 5% of what a guest pays for a stay, divided by 10, in points. ₦50,000 earns 250.
const startingRules = {silver_kobo:700_000_000, gold_kobo:1_000_000_000, platinum_kobo:1_500_000_000, points_per_1000:5};
export const membershipRules = async stmt =>
  await stmt('SELECT silver_kobo,gold_kobo,platinum_kobo,points_per_1000 FROM membership_rules WHERE id=1').first() ?? startingRules;
export const memberLevels = rules => [{tier:'Bronze',from_kobo:0},{tier:'Silver',from_kobo:rules.silver_kobo},
  {tier:'Gold',from_kobo:rules.gold_kobo},{tier:'Platinum',from_kobo:rules.platinum_kobo}];
export const pointsFor = (kobo, rules) => Math.round(kobo*rules.points_per_1000/100_000);

/** Level, points and the way to the next level. Spending is what was paid for stays, less refunds. */
export function membership(netKobo, rules) {
  const spent = Math.max(0,netKobo), levels = memberLevels(rules);
  const at = levels.findLastIndex(level=>spent>=level.from_kobo), next = levels[at+1] ?? null;
  return {tier:levels[at].tier, spent_kobo:spent, points:pointsFor(spent,rules),
    next:next && {tier:next.tier, at_kobo:next.from_kobo, left_kobo:next.from_kobo-spent},
    progress:next ? (spent-levels[at].from_kobo)/(next.from_kobo-levels[at].from_kobo) : 1};
}

/* ── Booking numbers ── */
const letter = "substr('ABCDEFGHJKLMNPQRSTUVWXYZ',(random()&2147483647)%24+1,1)";
/** Gives a booking its number. Does nothing if it has one, or in the rare case that the number drawn is taken. */
export const numberInsert = (stmt, booking) => stmt(`INSERT OR IGNORE INTO booking_numbers (number,booking,created)
  SELECT ${letter}||${letter}||substr('000000'||((random()&2147483647)%1000000),-6),id,? FROM bookings WHERE id=? AND status<>'blocked'`,new Date().toISOString(),booking);
export async function bookingNumber(stmt, booking) {
  for (let i=0; i<20; i++) {
    const row = await stmt('SELECT number FROM booking_numbers WHERE booking=?',booking).first();
    if (row) return row.number;
    await numberInsert(stmt,booking).run();
  }
  return null;
}
/** Fills in any booking that missed its number. */
export async function withNumbers(stmt, bookings) {
  for (const row of bookings) if (!row.number && row.status!=='blocked') row.number = await bookingNumber(stmt,row.booking ?? row.id);
  return bookings;
}
const cleanNumber = value => {
  const number = String(value ?? '').replace(/[\s-]/g,'').toUpperCase();
  return /^[A-Z]{2}\d{6}$/.test(number) ? number : null;
};
/** The stay behind a booking number. Wrong numbers are counted, so nobody can guess their way into a stay. */
export async function stayByNumber({stmt, fail, digest, address}, value) {
  const source = await digest('booking-number|'+address);
  const since = Date.now()-3600000;
  if ((await stmt('SELECT COUNT(*) AS n FROM sign_in_failures WHERE source=? AND at>?',source,since).first()).n>=10) fail('Too many wrong booking numbers. Try again in an hour.',429);
  const number = cleanNumber(value);
  if (!number) fail('A booking number has two letters and six numbers, like AB123456.');
  const row = await stmt(`SELECT n.number,b.id,b.status,a.id AS account,a.email,a.password FROM booking_numbers n JOIN bookings b ON b.id=n.booking
    JOIN accounts a ON a.id=b.account WHERE n.number=? AND a.role='guest'`,number).first();
  if (!row) {
    await stmt('INSERT INTO sign_in_failures (source,at) VALUES (?,?)',source,Date.now()).run();
    fail('We can’t find that booking number. Check it and try again.',404);
  }
  return {...row, unclaimed:!row.password, atDesk:!hasEmail(row.email)};
}

/** Money from a booking cancelled before the stay is not income; a no-show's is (the guest's payment is kept). Its refund is recorded when it is sent. */
export const keptMoney = "NOT (b.status='cancelled' AND b.no_show_at IS NULL)";
/** Payments that count for a member: the booking they joined with and every stay from then on. */
export const countedStay = '(b.id=j.booking OR b.arrival>=j.counts_from)';
export const memberKobo = `COALESCE((SELECT SUM(CASE WHEN t.kind='payment' THEN t.amount_kobo ELSE -t.amount_kobo END)
  FROM stay_transactions t JOIN bookings b ON b.id=t.booking WHERE b.account=j.account AND ${countedStay} AND ${keptMoney}),0)`;
/** Membership is for people who have booked: the booking must be paid for, or already stayed. */
export function checkJoinable(stay, fail) {
  if (stay.status==='pending') fail('This booking isn’t paid for yet. You can become a member once it’s confirmed.',409);
  if (!['confirmed','checked_in','checked_out'].includes(stay.status)) fail('This booking was cancelled. Use the number of another booking.',409);
}

/** The booking exists, but in an account other than the one signed in. */
export function failNotYours(stay, fail) {
  if (stay.unclaimed && !stay.atDesk) fail('This booking was made with a different email. Sign in with that email instead. If you don’t have a password yet, use “Forgot password?” to set one.',409);
  fail('This booking is in another account. Please ask the front desk for help.',409);
}

export const saveProfile = (stmt, account, name, phone) => stmt(`INSERT INTO guest_profiles (account,name,phone,created) VALUES (?,?,?,?)
  ON CONFLICT(account) DO UPDATE SET name=excluded.name,phone=excluded.phone`,account,name,phone,new Date().toISOString());

/** Answers the member routes, or returns null so the caller carries on. */
export async function memberRoutes(ctx) {
  const {path, get, data, user, stmt, all, json, fail, requiredText, phoneNumber, amountInKobo, guestTotals} = ctx;
  if (get && path==='/api/membership') {
    if (user.role!=='guest') fail('Guest account required.',403);
    const asked = [membershipRules(stmt),guestTotals(user.id),stmt('SELECT n.number,j.joined_at FROM members j LEFT JOIN booking_numbers n ON n.booking=j.booking WHERE j.account=?',user.id).first(),
    all(`SELECT t.id,t.kind,t.amount_kobo,t.paid_on,b.room,n.number,p.name AS roomName FROM stay_transactions t JOIN bookings b ON b.id=t.booking
      JOIN members j ON j.account=b.account LEFT JOIN booking_numbers n ON n.booking=b.id LEFT JOIN partner_listings p ON p.id=b.room WHERE b.account=? AND ${countedStay} AND ${keptMoney} ORDER BY t.paid_on DESC,t.created DESC LIMIT 100`,user.id),
    stmt(`SELECT COALESCE(i.guest_name,w.guest_name) AS name FROM bookings b LEFT JOIN booking_identity i ON i.booking=b.id AND i.booked_for='self'
      LEFT JOIN walk_in_bookings w ON w.booking=b.id WHERE b.account=? AND COALESCE(i.guest_name,w.guest_name) IS NOT NULL ORDER BY b.arrival DESC LIMIT 1`,user.id).first(),
    stmt('SELECT name,phone FROM guest_profiles WHERE account=?',user.id).first(),
    // Not a member yet: the first booking in the account that lets them join, if there is one.
    stmt(`SELECT n.number FROM bookings b JOIN booking_numbers n ON n.booking=b.id
      WHERE b.account=? AND b.status IN ('confirmed','checked_in','checked_out') ORDER BY b.arrival LIMIT 1`,user.id).first()];
    const [rules,totals,joined,history,stay,profile,first] = await Promise.all(asked);
    return json({member:Boolean(joined), ...(joined ? {joined_at:joined.joined_at,joined_with:joined.number,...membership(totals.member_kobo,rules)} : {can_join_with:first?.number ?? null}),
      levels:memberLevels(rules), points_per_1000:rules.points_per_1000,
      profile:{name:profile?.name ?? stay?.name ?? '',phone:profile?.phone ?? null},
      history:history.map(row=>({...row,points:(row.kind==='refund' ? -1 : 1)*pointsFor(row.amount_kobo,rules)}))});
  }
  if (!get && path==='/api/profile') {
    if (user.role!=='guest') fail('Guest account required.',403);
    const name = requiredText(data.name,'your name',120);
    const phone = String(data.phone ?? '').trim() ? phoneNumber(data.phone) ?? fail('Check the phone number. For a number outside Nigeria, start with + and the country code.') : null;
    await saveProfile(stmt,user.id,name,phone).run();
    return json({name,phone});
  }
  // A member who booked at the front desk brings that stay, and its points, into their account.
  if (!get && path==='/api/add-stay') {
    if (user.role!=='guest') fail('Guest account required.',403);
    const stay = await stayByNumber(ctx,data.number);
    if (stay.account===user.id) fail('This stay is already in your account.',409);
    if (!stay.unclaimed || !stay.atDesk) failNotYours(stay,fail);
    const moved = await stmt(`UPDATE bookings SET account=? WHERE account=? AND EXISTS (SELECT 1 FROM accounts WHERE id=? AND password='')`,user.id,stay.account,stay.account).run();
    if (!moved.meta.changes) fail('This booking is in another account. Please ask the front desk for help.',409);
    await record(stmt,user,`Booking ${stay.number} added to ${user.email}`,{booking:stay.id});
    return json({number:stay.number,stays:moved.meta.changes});
  }
  if (!get && path==='/api/membership-rules') {
    if (user.role!=='owner') fail('Owner access required.',403);
    const [silver,gold,platinum] = [data.silver,data.gold,data.platinum].map(value=>amountInKobo(String(value ?? '').replace(/[,\s]/g,'')));
    const points = Number(String(data.points ?? '').replace(/[,\s]/g,''));
    if (!(silver<gold && gold<platinum)) fail('Each level must need more spending than the one before it.');
    if (!Number.isInteger(points) || points<1 || points>100000) fail('Enter whole points for every ₦1,000, from 1 to 100,000.');
    await stmt(`INSERT INTO membership_rules (id,silver_kobo,gold_kobo,platinum_kobo,points_per_1000) VALUES (1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      silver_kobo=excluded.silver_kobo,gold_kobo=excluded.gold_kobo,platinum_kobo=excluded.platinum_kobo,points_per_1000=excluded.points_per_1000`,silver,gold,platinum,points).run();
    await record(stmt,user,`Membership rules changed: Silver ₦${(silver/100).toLocaleString('en-US')}, Gold ₦${(gold/100).toLocaleString('en-US')}, Platinum ₦${(platinum/100).toLocaleString('en-US')}, ${points} points for every ₦1,000`);
    return json({});
  }
  return null;
}
