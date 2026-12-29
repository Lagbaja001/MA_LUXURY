import assert from 'node:assert/strict';
import test from 'node:test';
import {currentOffer, extensionPrice, longStayNote, nightlyRate, quoteBooking, quoteStay, shiftDate} from '../public/pricing.js';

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

test('December rates started on 15 December in 2026 and start on the 16th in other years',()=>{
  assert.deepEqual([nightlyRate(room,'2026-12-14').label,nightlyRate(room,'2026-12-14').rateKobo],['Standard rate',100_000]);
  for (const night of ['2026-12-15','2026-12-16','2026-12-31','2027-12-16']) {
    assert.deepEqual([nightlyRate(room,night).label,nightlyRate(room,night).rateKobo],['Nightly rate',200_000],night);
    assert.equal(currentOffer(room,night),null,night);
  }
  for (const night of ['2027-01-01','2027-12-15']) assert.equal(nightlyRate(room,night).rateKobo,100_000,night);
});

test('the long-stay bands read as the owner’s table: 0%, 5%, 7.5% and 10%',()=>{
  for (const [nights,note] of [[7,''],[8,'long stay 5% for 8–15 nights'],[15,'long stay 5% for 8–15 nights'],[16,'long stay 7.5% for 16–31 nights'],
    [31,'long stay 7.5% for 16–31 nights'],[32,'long stay 10% for 32–90 nights'],[90,'long stay 10% for 32–90 nights']]) assert.equal(longStayNote(quote(nights)),note,`${nights} nights`);
});

test('extending a stay prices the whole stay again, so the long-stay discount follows its new length',()=>{
  const at = nights => shiftDate(arrival,nights);
  // 6 nights extended to 10: all 10 get 5% off, so the extra is the 10-night price less the 6-night price.
  const extended = extensionPrice(room,arrival,at(6),at(10));
  assert.equal(extended.discountPercent,5);
  assert.equal(extended.totalKobo,quote(10).totalKobo-quote(6).totalKobo);
  // 10 nights extended to 20: from 5% to 7.5% on the whole stay.
  assert.equal(extensionPrice(room,arrival,at(10),at(20)).totalKobo,quote(20).totalKobo-quote(10).totalKobo);
  assert.equal(extensionPrice(room,arrival,at(10),at(20)).discountPercent,7.5);
  // A short stay that stays short: just the extra nights.
  assert.equal(extensionPrice(room,arrival,at(2),at(4)).totalKobo,quoteStay(room,at(2),at(4)).totalKobo);
});

test('extending through each threshold costs the same as booking all nights together',()=>{
  for (const count of [8,16,32]) {
    const extra=extensionPrice(room,arrival,shiftDate(arrival,count-1),shiftDate(arrival,count));
    assert.equal(quote(count-1).totalKobo+extra.totalKobo,quote(count).totalKobo);
  }
});
