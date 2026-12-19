import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

test('the owner makes receipts and invoices by hand, in the receipt design', async t=>{
  const directory = await mkdtemp(join(tmpdir(),'luxury-invoice-test-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const password = 'isolated-fixture-password';
  Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:join(directory,'invoice.sqlite'),OWNER_EMAIL:'owner@example.test',OWNER_PASSWORD:password,
    RESEND_API_KEY:'fixture',EMAIL_FROM:'Fixture <fixture@example.test>'});
  const mail = [];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(new URL(url).host,'api.resend.com');
    mail.push(JSON.parse(options.body));
    return Response.json({id:'fixture'});
  });
  const {fetchLocal} = await import('../local.mjs');
  const origin = 'http://localhost:4432';
  const client = () => {
    let cookie = '';
    return async (path,data)=>{
      const response = await fetchLocal(new Request(origin+'/api/'+path,data===undefined ? {headers:{Cookie:cookie}}
        : {method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(data)}));
      const set = response.headers.get('Set-Cookie');
      if (set) cookie = set.split(';')[0];
      return {...await response.json(),status:response.status};
    };
  };
  const owner = client(), visitor = client();
  assert.equal((await owner('login',{email:'owner@example.test',password})).status,200);

  const filled = {kind:'receipt', guestName:'Kemi Adeyemi', guestEmail:'', guestPhone:'0803 123 4567', arrival:'2026-12-20', departure:'2026-12-23',
    booking:'', discount:'5,000', tax:'', caution:'50,000', paid:'', date:'2026-12-19', method:'bank_transfer',
    lines:[{description:'Westmont Max', nights:'3', rate:'85,000'}]};

  // Owner only.
  assert.equal((await visitor('receipt-manual',filled)).status,401);

  // Paid in full: a receipt marked PAID, with the same totals as the automatic one.
  const receipt = await owner('receipt-manual',{...filled, paid:'300,000'});
  assert.equal(receipt.status,200);
  assert.match(receipt.number,/^RCT-20261219-\d{4}$/);
  for (const part of ['RECEIPT','>PAID<','Date paid','Kemi Adeyemi','+2348031234567','Westmont Max','₦255,000.00','₦300,000.00','₦5,000.00','₦50,000.00'])
    assert.ok(receipt.html.includes(part),part);
  assert.equal(receipt.balance,0);
  assert.equal(receipt.whatsapp,'2348031234567');

  // The same document as an invoice keeps its number's last four digits; nothing paid makes it UNPAID.
  const invoice = await owner('receipt-manual',{...filled, kind:'invoice', number:receipt.number});
  assert.equal(invoice.number,'INV-20261219-'+receipt.number.slice(-4));
  for (const part of ['INVOICE','UNPAID','Invoice date','Payment method']) assert.ok(invoice.html.includes(part),part);
  assert.equal(invoice.balance,30_000_000);
  assert.ok((await owner('receipt-manual',{...filled, kind:'invoice', paid:'100000'})).html.includes('PART PAID'));

  // What can't go on a receipt.
  for (const [change,error] of [[{guestName:''},/name/],[{lines:[]},/one to ten lines/],[{departure:'2026-12-20'},/1 to 366 nights/],
    [{paid:'999,999'},/more than the total/],[{discount:'900,000'},/more than the subtotal/],[{guestEmail:'not-an-email'},/email/],[{method:'barter'},/how it is paid/]]) {
    const result = await owner('receipt-manual',{...filled,...change});
    assert.equal(result.status,400,JSON.stringify(change));
    assert.match(result.error,error);
  }

  // Emailing needs the guest's email; it goes to them with a copy to MA Luxury, and the house rules with a receipt only.
  assert.match((await owner('receipt-manual',{...filled, send:true})).error,/email address/);
  mail.length = 0;
  const emailed = await owner('receipt-manual',{...filled, kind:'invoice', guestEmail:'kemi@example.test', send:true});
  assert.equal(emailed.email,'kemi@example.test');
  assert.deepEqual(mail[0].to,['kemi@example.test']);
  assert.match(mail[0].subject,/invoice #INV-/);
  assert.equal(mail[0].attachments,undefined);
  await owner('receipt-manual',{...filled, guestEmail:'kemi@example.test', send:true});
  assert.match(mail[1].subject,/receipt #RCT-/);
  assert.equal(mail[1].attachments.length,1);

  // A booking made at the front desk has an invoice to download, numbered after the booking.
  const {today} = await visitor('rooms');
  const later = days => new Date(Date.parse(today)+days*86400000).toISOString().slice(0,10);
  const booked = await owner('walk-in',{guestName:'Tunde Bakare',phone:'0803 765 4321',room:'westmont-max',arrival:later(10),departure:later(13),
    total:'600000',paid:'200000',caution:'yes',method:'cash'});
  assert.equal(booked.status,201);
  assert.equal((await visitor('booking-invoice?booking='+booked.id)).status,401);
  const bill = await owner('booking-invoice?booking='+booked.id);
  assert.equal(bill.status,200);
  assert.equal(bill.number,'INV-'+booked.number);
  for (const part of ['INVOICE','PART PAID','Invoice date','Tunde Bakare','+2348037654321','Westmont Max',booked.number,'Cash',
    '₦600,000.00','₦50,000.00','₦650,000.00','₦250,000.00','₦400,000.00']) assert.ok(bill.html.includes(part),part);
  assert.equal((await owner('booking-invoice?booking='+booked.id)).number,bill.number);   // the same number every time
  assert.equal((await owner('booking-invoice?booking=nope')).status,404);
});
