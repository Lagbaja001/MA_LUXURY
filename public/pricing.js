const periods = [
  {start:'2026-09-01', end:'2026-12-01', key:'normal', label:'Normal rate'},
  {start:'2026-12-01', end:'2027-01-01', key:'december', label:'December rate'}
];
const dayMs = 86400000;

export function nightlyRate(room, date) {
  const period = periods.find(entry=>entry.start<=date && date<entry.end);
  const rate = period && room.rates?.[period.key];
  return rate ? {label:period.label, rateKobo:rate*100} : null;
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
    if (previous?.label===rate.label) previous.nights++;
    else lines.push({...rate,nights:1});
    totalKobo += rate.rateKobo;
  }
  return {totalKobo,lines};
}
