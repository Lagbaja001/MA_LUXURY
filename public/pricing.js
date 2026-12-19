// Nightly prices. 16–31 December is the December (peak) rate every year, from the 15th in 2026; every other
// night uses the standard rate in force that night (rooms.mjs lists when standard rates change).
const dayMs = 86400000;
export const shiftDate = (date, days) => new Date(Date.parse(date)+days*dayMs).toISOString().slice(0,10);

const isDecemberPeak = date => date.slice(5) >= '12-16' || date === '2026-12-15';

// The offer the owner added in the admin for `date`, if there is one.
export function currentOffer(room, date) {
  const rate = nightlyRate(room,date);
  return rate?.regularKobo ? {name:rate.label, regular:{rateKobo:rate.regularKobo}, lastNight:rate.offerEnds} : null;
}

// The price of one night, after the best offer the owner has added for it.
export function nightlyRate(room, date) {
  const regular = regularRate(room,date);
  const offer = regular && room.rates.offers?.filter(entry=>entry.from<=date && date<=entry.to)
    .reduce((best,entry)=>entry.percent>(best?.percent ?? 0) ? entry : best,null);
  return offer ? {label:offer.name, rateKobo:Math.round(regular.rateKobo*(100-offer.percent)/10000)*100,
    regularKobo:regular.rateKobo, offerEnds:offer.to} : regular;
}

// The price of one night before any offer.
export function regularRate(room, date) {
  const rates = room.rates;
  if (!rates) return null;
  if (isDecemberPeak(date) && rates.december) return {label:'Nightly rate', rateKobo:rates.december*100, december:true};
  const standard = rates.standard?.filter(entry=>entry.from<=date).at(-1)?.rate;
  return standard ? {label:'Standard rate', rateKobo:standard*100} : null;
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

// Each night at its regular price (before offers), merged into periods, with what the offers bring it down to.
// Receipts and invoices list these lines and show everything taken off them as the discount.
export function regularStay(room, arrival, departure) {
  const first = Date.parse(arrival), last = Date.parse(departure);
  const nights = (last-first)/dayMs;
  if (!Number.isInteger(nights) || nights<1 || nights>366) return null;
  const lines = [], offers = new Set();
  let totalKobo = 0, offeredKobo = 0;
  for (let day=first; day<last; day+=dayMs) {
    const iso = new Date(day).toISOString().slice(0,10);
    const regular = regularRate(room,iso), rate = nightlyRate(room,iso);
    if (!regular) return null;
    const previous = lines.at(-1);
    if (previous?.label===regular.label && previous.rateKobo===regular.rateKobo) { previous.nights++; previous.to = iso; }
    else lines.push({label:regular.label, rateKobo:regular.rateKobo, nights:1, from:iso, to:iso, december:Boolean(regular.december)});
    totalKobo += regular.rateKobo;
    offeredKobo += rate.rateKobo;
    if (rate.regularKobo) offers.add(rate.label);
  }
  return {totalKobo, offeredKobo, offers:[...offers], lines};
}

// The description of each line of a receipt or invoice: the apartment alone when every night is the same price,
// otherwise with the nights each price covers and which price it is: "Darien · 29–31 Dec (December rate)".
const monthNames = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const dayMonth = iso => `${Number(iso.slice(8))} ${monthNames[Number(iso.slice(5,7))-1]}`;
export function stayLineDescriptions(name, stay) {
  if (stay.lines.length===1) return [name];
  return stay.lines.map(line => {
    const nights = line.from===line.to ? dayMonth(line.from)
      : line.from.slice(0,7)===line.to.slice(0,7) ? `${Number(line.from.slice(8))}–${dayMonth(line.to)}` : `${dayMonth(line.from)} – ${dayMonth(line.to)}`;
    return `${name} · ${nights} (${line.december ? 'December rate' : 'standard rate'})`;
  });
}

export const longStayTiers = [
  {minNights:8, percent:5},
  {minNights:16, percent:7.5},
  {minNights:32, percent:10},
];

// The long-stay discount in words, with the nights its band covers: "long stay 7.5% for 16–31 nights".
// The bands are the tiers above, up to 90 nights (the longest stay priced online).
export function longStayNote(quote) {
  const index = longStayTiers.findIndex(tier => tier.percent===quote?.discountPercent);
  if (!quote?.discountPercent || index<0) return '';
  const last = longStayTiers[index+1] ? longStayTiers[index+1].minNights-1 : 90;
  return `long stay ${quote.discountPercent}% for ${longStayTiers[index].minNights}–${last} nights`;
}

// What it costs to move a stay's checkout from `departure` to `later`: the whole stay priced again, so the long-stay
// discount follows the new length (6 nights extended to 10 get 5% off all 10), less what the shorter stay cost.
export function extensionPrice(room, arrival, departure, later) {
  const before = quoteBooking(room, arrival, departure), after = quoteBooking(room, arrival, later);
  if (before && after) return {totalKobo:Math.max(0,after.totalKobo-before.totalKobo), discountPercent:after.discountPercent, quote:after};
  const extra = quoteStay(room, departure, later);
  return extra ? {totalKobo:extra.totalKobo, discountPercent:0, quote:null} : null;
}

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
