import assert from 'node:assert/strict';
import test from 'node:test';
import {quoteBooking, quoteStay, shiftDate} from '../public/pricing.js';

const room = {rates:{standard:[{from:'2026-01-01',rate:1000}],december:2000}};
const arrival = '2026-12-10';
const quote = (nights, apartment=room)=>quoteBooking(apartment,arrival,shiftDate(arrival,nights));

test('long-stay discount brackets apply to the whole nightly subtotal at the right boundaries',()=>{
  for (const [nights,percent] of [[1,0],[6,0],[7,5],[13,5],[14,10],[30,10],[31,15],[90,15]]) {
    const fullPrice = quoteStay(room,arrival,shiftDate(arrival,nights)).totalKobo;
    const result = quote(nights);
    assert.equal(result.discountPercent,percent,`${nights} nights`);
    assert.equal(result.discountKobo,Math.round(fullPrice*percent/100));
    assert.equal(result.totalKobo,fullPrice-result.discountKobo);
  }
  assert.equal(quote(91),null);
});

test('the discount is calculated after seasonal rates and applies only on new MA Luxury bookings',()=>{
  const result = quote(7);
  assert.equal(result.lines.length,2);
  assert.equal(result.discountKobo,40_000);
  assert.equal(result.totalKobo,760_000);
  assert.equal(quote(31,{...room,partner:true}).discountKobo,0);
  assert.equal(quote(31,{...room,unlisted:true}).discountKobo,0);
});
