// Nightly prices. 16–31 December is the December (peak) rate every year, from the 15th in 2026; every other
// night uses the standard rate in force that night (rooms.mjs lists when standard rates change).
const dayMs = 86400000;
export const shiftDate = (date, days) => new Date(Date.parse(date)+days*dayMs).toISOString().slice(0,10);

export const blackFridayPromoName = 'Black Friday Promo';
export const normalDecemberRateName = 'Normal December Rate';
const promoStarts = '2026-12-07';
const promoEnds = '2026-12-15';   // the owner ended the promo a night early, so December rates start here
const isDecemberPeak = date => date.slice(5) >= '12-16' || date === promoEnds;
const inDecemberOffer = date => date >= promoStarts && date < promoEnds;

export function decemberOffer(room, date) {
  if (!inDecemberOffer(date)) return null;
  const current = regularRate(room,date);
  const regular = regularRate(room,promoEnds);
  return current && regular?.rateKobo > current.rateKobo ? {regular, starts:promoStarts, ends:promoEnds, lastNight:shiftDate(promoEnds,-1)} : null;
}

// The offer on show for `date`: one the owner added in the admin, or the December offer.
export function currentOffer(room, date) {
  const rate = nightlyRate(room,date);
  if (rate?.regularKobo) return {name:rate.label, regular:{rateKobo:rate.regularKobo}, lastNight:rate.offerEnds};
  const december = decemberOffer(room,date);
  return december ? {...december, name:blackFridayPromoName, december:true} : null;
}

// The price of one night, after the best offer the owner has added for it.
export function nightlyRate(room, date) {
  const regular = regularRate(room,date);
  const offer = regular && room.rates.offers?.filter(entry=>entry.from<=date && date<=entry.to)
    .reduce((best,entry)=>entry.percent>(best?.percent ?? 0) ? entry : best,null);
  return offer ? {label:offer.name, rateKobo:Math.round(regular.rateKobo*(100-offer.percent)/10000)*100,
    regularKobo:regular.rateKobo, offerEnds:offer.to} : regular;
}

function regularRate(room, date) {
  const rates = room.rates;
  if (!rates) return null;
  if (isDecemberPeak(date) && rates.december) return {label:normalDecemberRateName, rateKobo:rates.december*100};
  const standard = rates.standard?.filter(entry=>entry.from<=date).at(-1)?.rate;
  if (!standard) return null;
  const label = inDecemberOffer(date) && rates.december > standard ? blackFridayPromoName : 'Standard rate';
  return {label, rateKobo:standard*100};
}

// Price periods from `from`, merged where the nightly price stays the same: [{from, to, label, rateKobo}].
export function ratePeriods(room, from, days=400) {
  const periods = [];
  for (let i=0; i<days; i++) {
    const date = shiftDate(from,i), rate = nightlyRate(room,date);
    if (!rate) break;
    const last = periods.at(-1);
    if (last && last.rateKobo===rate.rateKobo && last.label===rate.label) last.to = date;
    else periods.push({...rate, from:date, to:date});
  }
  return periods;
}

// The price before the latest change (if it changed in the last `lookBack` days) and the next change (within `lookAhead`).
export function rateChanges(room, today, lookBack=21, lookAhead=60) {
  const current = nightlyRate(room,today);
  if (!current) return {};
  let previous = null;
  for (let i=1; i<=lookBack; i++) {
    const rate = nightlyRate(room,shiftDate(today,-i));
    if (rate && rate.rateKobo!==current.rateKobo) { previous = {...rate, since:shiftDate(today,1-i)}; break; }
  }
  const next = ratePeriods(room,today,lookAhead+1).slice(1).find(period=>period.rateKobo!==current.rateKobo) ?? null;
  return {current, previous, next};
}

export function quoteStay(room, arrival, departure) {
  const first = Date.parse(arrival);
  const last = Date.parse(departure);
  const nights = (last-first)/dayMs;
  if (!Number.isInteger(nights) || nights<1 || nights>90) return null;
  const lines = [];
  let totalKobo = 0;
  for (let day=first; day<last; day+=dayMs) {
    const iso = new Date(day).toISOString().slice(0,10);
    const rate = nightlyRate(room,iso);
    if (!rate) return null;
    const previous = lines.at(-1);
    if (previous?.label===rate.label && previous.rateKobo===rate.rateKobo) previous.nights++;
    else lines.push({...rate,nights:1});
    totalKobo += rate.rateKobo;
  }
  return {totalKobo,lines};
}

export const longStayTiers = [
  {minNights:8, percent:5},
  {minNights:16, percent:7.5},
  {minNights:32, percent:10},
];

// Discounts on new MA Luxury bookings, after pricing each night at its applicable rate.
export function quoteBooking(room, arrival, departure) {
  const stay = quoteStay(room, arrival, departure);
  if (!stay) return null;
  const nights = (Date.parse(departure)-Date.parse(arrival))/dayMs;
  const tier = room.partner || room.unlisted ? null : longStayTiers.findLast(({minNights})=>nights>=minNights);
  const discountPercent = tier?.percent ?? 0;
  const discountKobo = Math.round(stay.totalKobo*discountPercent/100);
  return {...stay, discountPercent, discountKobo, totalKobo:stay.totalKobo-discountKobo};
}
