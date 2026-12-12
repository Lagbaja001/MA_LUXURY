// Nights already stayed, read from the booking sheet so Occupancy is complete. They never change what guests can book.
import {shiftDate} from './pricing.js';

/** The owner's records on the site start here. Nothing earlier is counted. */
export const recordsFrom = '2026-07-01';
export const maxWorkbookBytes = 2 * 1024 * 1024;

/** Every month from the start of the records to the one `current` is in. */
export function recordMonths(current) {
  const months = [];
  for (let first = recordsFrom; first<=current; first = shiftDate(first.slice(0,8)+'28',5).slice(0,8)+'01') months.push(first.slice(0,7));
  return months;
}

/** Past nights in `stays` that nobody else is recorded for. Saved one row a night, so adding the same sheet twice changes nothing. */
export function historyNights(stays, recorded, current, relatedRooms) {
  const taken = new Set(), nights = [];
  const each = (stay,visit) => {
    for (let night = stay.arrival<recordsFrom ? recordsFrom : stay.arrival; night<stay.departure && night<current; night = shiftDate(night,1)) visit(night);
  };
  for (const stay of recorded) each(stay,night=>taken.add(stay.room+night));
  for (const stay of stays) each(stay,night=>{
    if (relatedRooms(stay.room).some(id=>taken.has(id+night))) return;
    taken.add(stay.room+night);
    nights.push({id:`sheet-${stay.room}-${night}`,room:stay.room,night,departure:shiftDate(night,1),guest:stay.guest});
  });
  return nights;
}
/**
 * Nights from today on, for the guest calendar: added where the apartment, and any apartment sharing its rooms,
 * is free. A night already held for the same guest by the booking sheet is left as it is.
 */
export function upcomingNights(stays, reservations, today, relatedRooms) {
  const nights = [], conflicts = [], taken = new Map();
  const same = (a,b) => String(a ?? '').trim().toUpperCase()===String(b ?? '').trim().toUpperCase();
  for (const stay of stays) {
    for (let night = stay.arrival<today ? today : stay.arrival; night<stay.departure; night = shiftDate(night,1)) {
      const related = relatedRooms(stay.room);
      const rows = reservations.filter(row=>related.includes(row.room) && row.arrival<=night && (row.departure>night || (row.departure===night && row.status!=='blocked')));
      if (rows.some(row=>row.room===stay.room && row.guest && same(row.guest,stay.guest))) continue;
      const clash = rows[0] ?? related.map(room=>taken.get(room+night)).find(Boolean);
      if (clash) { conflicts.push({room:stay.name,night,guest:stay.guest,with:clash.guest ?? (clash.id?.startsWith('marketplace-') ? 'Make It Sell booking' : 'another booking')}); continue; }
      taken.set(stay.room+night,{guest:stay.guest});
      nights.push({id:`sheet-${stay.room}-${night}`,room:stay.room,night,departure:shiftDate(night,1),guest:stay.guest,related});
    }
  }
  return {nights,conflicts};
}
/** Who is already recorded. Repair blocks are left out: they don't mean a guest stayed. */
export const recordedStays = (all,current) => all(`SELECT r.room,r.arrival,r.departure FROM calendar_reservations r LEFT JOIN imported_booking_holds h ON h.id=r.id
  WHERE (r.status IN ('confirmed','checked_in','checked_out') OR h.id IS NOT NULL) AND r.departure>? AND r.arrival<?`,recordsFrom,current);
export const saveHistory = (stmt,nights,guard='1=1',...args) => stmt(`INSERT INTO imported_booking_holds(id,room,arrival,departure,guest_name,imported_at)
  SELECT json_extract(value,'$.id'),json_extract(value,'$.room'),json_extract(value,'$.night'),json_extract(value,'$.departure'),json_extract(value,'$.guest'),?
  FROM json_each(?) WHERE ${guard} ON CONFLICT(id) DO NOTHING`,new Date().toISOString(),JSON.stringify(nights),...args);
