import assert from 'node:assert/strict';
import test from 'node:test';
import parsePhoneNumber from 'libphonenumber-js/min';
import {bookingWhatsappNumber} from '../public/booking-phone.js';

const whatsapp = (code,number)=>bookingWhatsappNumber(code,number,parsePhoneNumber);

test('booking numbers keep their country code and normalize their national prefix',()=>{
  assert.equal(whatsapp('+234','0803 123 4567'),'2348031234567');
  assert.equal(whatsapp('+44','07700 900123'),'447700900123');
  assert.equal(whatsapp('1','(202) 555-0101'),'12025550101');
  assert.equal(whatsapp('+39','02 1234 5678'),'390212345678');
  assert.equal(whatsapp('+44','0044 7700 900123'),'447700900123');
});

test('booking numbers reject missing or conflicting country codes and invalid numbers',()=>{
  assert.equal(whatsapp('','0803 123 4567'),null);
  assert.equal(whatsapp('+44','+234 803 123 4567'),null);
  assert.equal(whatsapp('+4','47700900123'),null);
  assert.equal(whatsapp('+44','12'),null);
  assert.equal(whatsapp('+44','07700 90 phone'),null);
});
