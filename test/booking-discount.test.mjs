import assert from 'node:assert/strict';
import test from 'node:test';
import {currentOffer, nightlyRate, quoteBooking, quoteStay, shiftDate} from '../public/pricing.js';

const room = {rates:{standard:[{from:'2026-01-01',rate:1000}],december:2000}};
const arrival = '2026-12-10';
const quote = (nights, apartment=room)=>quoteBooking(apartment,arrival,shiftDate(arrival,nights));

test('long-stay discount brackets apply to the whole nightly subtotal at the right boundaries',()=>{
  for (const [nights,percent] of [[1,0],[7,0],[8,5],[14,5],[15,5],[16,7.5],[30,7.5],[31,7.5],[32,10],[90,10]]) {
    const fullPrice = quoteStay(room,arrival,shiftDate(arrival,nights)).totalKobo;
    const result = quote(nights);
    assert.equal(result.discountPercent,percent,`${nights} nights`);
    assert.equal(result.discountKobo,Math.round(fullPrice*percent/100));
    assert.equal(result.totalKobo,fullPrice-result.discountKobo);
  }
  assert.equal(quote(91),null);
});

test('the discount is calculated after seasonal rates and applies only on new MA Luxury bookings',()=>{
  const result = quote(8);   // 5 nights at the standard rate, then 3 at the December rate
  assert.equal(result.lines.length,2);
  assert.equal(result.discountKobo,55_000);
  assert.equal(result.totalKobo,1_045_000);
  assert.equal(quote(31,{...room,partner:true}).discountKobo,0);
  assert.equal(quote(31,{...room,unlisted:true}).discountKobo,0);
});

test('the promo ended on 14 December 2026 and December rates started on the 15th, that year only',()=>{
  assert.deepEqual([nightlyRate(room,'2026-12-14').label,nightlyRate(room,'2026-12-14').rateKobo],['Black Friday Promo',100_000]);
  for (const night of ['2026-12-15','2026-12-16','2026-12-31','2027-12-16']) {
    assert.deepEqual([nightlyRate(room,night).label,nightlyRate(room,night).rateKobo],['Normal December Rate',200_000],night);
    assert.equal(currentOffer(room,night),null,night);
  }
  for (const night of ['2027-01-01','2027-12-15']) assert.equal(nightlyRate(room,night).rateKobo,100_000,night);
});
