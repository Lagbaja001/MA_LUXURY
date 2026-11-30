// December is peak season every year; every other month uses the normal rate.
const periodFor = date => date.slice(5,7)==='12'
  ? {key:'december', label:'December rate'}
  : {key:'normal', label:'Normal rate'};
const dayMs = 86400000;

export function nightlyRate(room, date) {
  const period = periodFor(date);
  const rate = room.rates?.[period.key];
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
