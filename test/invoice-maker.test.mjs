import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {quoteBooking, regularStay} from '../public/pricing.js';

test('the owner makes receipts and invoices by hand, in the receipt design', async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-20T12:00:00Z')});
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
  const db = new DatabaseSync(process.env.ME_DATABASE);
  t.after(()=>db.close());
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
  assert.doesNotMatch(receipt.html,/6569494092/);
  assert.equal(receipt.whatsapp,'2348031234567');

  // The same document as an invoice keeps its number's last four digits; nothing paid makes it UNPAID.
  const invoice = await owner('receipt-manual',{...filled, kind:'invoice', number:receipt.number});
  assert.equal(invoice.number,'INV-20261219-'+receipt.number.slice(-4));
  for (const part of ['INVOICE','UNPAID','Invoice date','Payment method','Bank transfer details','OPay · Account number 6569494092'])
    assert.ok(invoice.html.includes(part),part);
  assert.equal(invoice.balance,30_000_000);
  assert.ok((await owner('receipt-manual',{...filled, kind:'invoice', paid:'100000'})).html.includes('PART PAID'));

  const darien = {...filled, kind:'invoice', arrival:'2026-12-29', departure:'2027-01-17',
    discount:'177750', discountNote:'Long-stay discount (7.5%)',
    lines:[{description:'Darien · December rate', nights:3, rate:'150000'},
      {description:'Darien · standard rate', nights:16, rate:'120000'}]};
  const unpaid = await owner('receipt-manual',{...darien, paymentStatus:'unpaid', paid:'100000'});
  assert.equal(unpaid.total,224_225_000);
  assert.equal(unpaid.balance,224_225_000);
  for (const part of ['>UNPAID<','₦2,370,000.00','₦177,750.00','₦50,000.00','₦2,242,250.00','receipt-header.jpg','OPay · Account number 6569494092'])
    assert.ok(unpaid.html.includes(part),part);
  const fullyPaid = await owner('receipt-manual',{...darien, paymentStatus:'paid'});
  assert.equal(fullyPaid.balance,0);
  assert.ok(fullyPaid.html.includes('>PAID<'));
  assert.doesNotMatch(fullyPaid.html,/6569494092/);
  assert.equal(fullyPaid.receiptAvailable,true);
  assert.equal(fullyPaid.receipt,null);
  assert.equal(unpaid.receiptAvailable,false);
  const paymentDate = '2020-12-20';
  const withReceipt = await owner('receipt-manual',{...darien, number:fullyPaid.number, paymentStatus:'paid', paymentDate});
  assert.equal(withReceipt.number,fullyPaid.number);
  assert.equal(withReceipt.receipt.number,fullyPaid.number.replace(/^INV-/, 'RCT-'));
  for (const part of ['RECEIPT','>PAID<','Date paid','20 Dec 2020','Payment received via',fullyPaid.number,'₦2,242,250.00','₦0.00'])
    assert.ok(withReceipt.receipt.html.includes(part),part);
  assert.equal((await owner('receipt-manual',{...darien, paymentStatus:'paid', paymentDate:'9999-12-31'})).status,400);
  const partPaid = await owner('receipt-manual',{...darien, paymentStatus:'part_paid', paid:'100000'});
  assert.equal(partPaid.balance,214_225_000);
  assert.ok(partPaid.html.includes('>PART PAID<'));
  assert.doesNotMatch(partPaid.html,/6569494092/);
  assert.equal(partPaid.receiptAvailable,false);
  for (const paid of ['', '2242250'])
    assert.equal((await owner('receipt-manual',{...darien, paymentStatus:'part_paid', paid})).status,400);
  assert.equal((await owner('receipt-manual',{...darien, paymentStatus:'invalid'})).status,400);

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
  assert.match(mail[0].html,/OPay · Account number 6569494092/);
  assert.match(mail[0].text,/Bank transfer: OPay\nAccount number: 6569494092/);
  assert.equal(mail[0].attachments,undefined);
  await owner('receipt-manual',{...filled, guestEmail:'kemi@example.test', send:true});
  assert.match(mail[1].subject,/receipt #RCT-/);
  assert.equal(mail[1].attachments.length,1);
  const receiptMail = {...darien, number:fullyPaid.number, guestEmail:'kemi@example.test', paymentStatus:'paid', send:true, sendReceipt:true};
  assert.equal((await owner('receipt-manual',receiptMail)).status,400);
  assert.equal((await owner('receipt-manual',{...receiptMail,paymentDate})).status,200);
  assert.match(mail[2].subject,/receipt #RCT-/);
  assert.ok(mail[2].html.includes(fullyPaid.number));

  // A booking made at the front desk has an invoice to download, numbered after the booking.
  const naira = kobo => '₦'+(kobo/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const catalog = async () => (await visitor('rooms')).rooms;
  const {today} = await visitor('rooms');
  const later = days => new Date(Date.parse(today)+days*86400000).toISOString().slice(0,10);
  const room = async id => (await catalog()).find(r=>r.id===id);
  const westmont = regularStay(await room('westmont-max'),later(10),later(13));
  assert.ok(westmont.totalKobo>60_000_000,'the agreed price below is under the regular price');
  const booked = await owner('walk-in',{guestName:'Tunde Bakare',phone:'0803 765 4321',room:'westmont-max',arrival:later(10),departure:later(13),
    total:'600000',paid:'200000',caution:'yes',method:'cash'});
  assert.equal(booked.status,201);
  assert.equal((await visitor('booking-invoice?booking='+booked.id)).status,401);
  const bill = await owner('booking-invoice?booking='+booked.id);
  assert.equal(bill.status,200);
  assert.equal(bill.number,'INV-'+booked.number);
  // An agreed price below the regular one: the lines keep the regular prices and the difference is the discount.
  for (const part of ['INVOICE','PART PAID','Invoice date','Tunde Bakare','+2348037654321','Westmont Max',booked.number,'Cash',
    naira(westmont.totalKobo),'−'+naira(westmont.totalKobo-60_000_000),'(agreed price)','₦50,000.00','₦650,000.00','₦250,000.00','₦400,000.00'])
    assert.ok(bill.html.includes(part),part);
  assert.equal((await owner('booking-invoice?booking='+booked.id)).number,bill.number);   // the same number every time
  assert.equal((await owner('booking-invoice?booking=nope')).status,404);

  // "Email invoice": to the address given (the customer's email on the booking, or one typed in), a copy to MA Luxury, noted in the log.
  assert.equal((await visitor('booking-invoice-send',{booking:booked.id,email:'tunde@example.test'})).status,401);
  assert.match((await owner('booking-invoice-send',{booking:booked.id,email:''})).error,/valid email/);
  mail.length = 0;
  const sent = await owner('booking-invoice-send',{booking:booked.id,email:'Tunde@Example.test'});
  assert.deepEqual([sent.status,sent.email,sent.number],[200,'tunde@example.test',bill.number]);
  assert.deepEqual([mail[0].to,mail[0].bcc,mail[0].reply_to],[['tunde@example.test'],['maluxuryapartment@gmail.com'],'booking@maluxuryapartments.com']);
  assert.match(mail[0].subject,new RegExp('invoice #'+bill.number));
  assert.ok(mail[0].html.includes('Tunde Bakare') && mail[0].html.includes('INVOICE'));
  assert.ok(db.prepare("SELECT details FROM log_book WHERE booking=? AND details LIKE 'Invoice%'").get(booked.id).details.includes('tunde@example.test'));

  // The invoice maker's booking number box fills in everything from the booking, and numbers the document after it.
  assert.equal((await visitor('booking-lookup?number='+booked.number)).status,401);
  const found = await owner('booking-lookup?number='+booked.number.toLowerCase().replace(/(..)/,'$1 '));
  assert.equal(found.status,200);
  assert.deepEqual([found.booking,found.guestName,found.guestPhone,found.room,found.arrival,found.departure,found.method,found.caution,found.paid,found.discount],
    [booked.number,'Tunde Bakare','2348037654321','westmont-max',later(10),later(13),'cash',5_000_000,25_000_000,westmont.totalKobo-60_000_000]);
  assert.equal(found.discountNote,'agreed price');
  assert.equal(found.lines.reduce((sum,line)=>sum+line.total,0),westmont.totalKobo);
  assert.equal((await owner('booking-lookup?number=ZZ000000')).status,404);
  assert.equal((await owner('booking-lookup?number=hello')).status,400);
  const fromBooking = await owner('receipt-manual',{...filled, kind:'invoice', booking:found.booking, guestName:found.guestName, arrival:found.arrival, departure:found.departure,
    lines:found.lines.map(line=>({description:line.description, nights:String(line.nights), rate:String(line.rate/100)})),
    discount:String(found.discount/100), discountNote:found.discountNote, caution:String(found.caution/100), paid:String(found.paid/100), method:found.method});
  assert.equal(fromBooking.number,bill.number);
  // A number no booking has doesn't name the document.
  assert.match((await owner('receipt-manual',{...filled, booking:'ZZ000000'})).number,/^RCT-20261219-\d{4}$/);
  for (const part of ['−'+naira(found.discount),'(agreed price)','₦650,000.00','₦400,000.00']) assert.ok(fromBooking.html.includes(part),part);

  // The automatic booking email and its invoice agree on the deposit before it is collected.
  mail.length = 0;
  const automatic = await owner('walk-in',{guestName:'Example Guest',email:'example@example.test',room:'derry-studio',
    arrival:later(25),departure:later(26),total:'70000'});
  assert.equal(automatic.status,201);
  assert.equal(automatic.caution,0);
  const confirmation = mail.find(message=>message.subject.startsWith('Your booking is confirmed'));
  assert.ok(confirmation);
  for (const part of ['Stay price','Refundable caution deposit','Total including deposit','₦70,000.00','₦50,000.00','₦120,000.00']) {
    assert.ok(confirmation.html.includes(part),part);
    assert.ok(confirmation.text.includes(part),part);
  }
  const automaticInvoice = await owner('booking-invoice?booking='+automatic.id);
  assert.ok(automaticInvoice.html.includes('₦120,000.00'));
  assert.match(automaticInvoice.html,/OPay · Account number 6569494092/);
  assert.doesNotMatch(confirmation.html,/6569494092/);

  // An offer from Prices: the regular price on the line, the offer as the discount, named.
  assert.equal((await owner('offers',{name:'Easter offer',percent:'20',room:'derry',from:later(40),to:later(45)})).status,201);
  const derry = await room('derry'), offered = regularStay(derry,later(40),later(42));
  assert.ok(offered.offeredKobo<offered.totalKobo);
  const easter = await owner('walk-in',{guestName:'Ada Obi',room:'derry',arrival:later(40),departure:later(42)});
  const easterBill = (await owner('booking-invoice?booking='+easter.id)).html;
  // Its caution deposit wasn't collected at the desk: the invoice still carries the usual ₦50,000, owed with the stay.
  for (const part of [naira(offered.totalKobo),'−'+naira(offered.totalKobo-offered.offeredKobo),'(Easter offer)','UNPAID','₦50,000.00',naira(offered.offeredKobo+5_000_000)])
    assert.ok(easterBill.includes(part),part);
  assert.ok(easterBill.includes(`BALANCE DUE</td><td align="right" style="padding:16px 0;font:700 19px/1.3 Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif;color:#8c6d1b">${naira(offered.offeredKobo+5_000_000)}`),'owed in the balance');
  assert.ok(!easterBill.includes('agreed price'));

  // The long-stay discount, at the website price.
  const long = quoteBooking(await room('westmont'),later(60),later(70));
  assert.equal(long.discountPercent,5);
  const stay = await owner('walk-in',{guestName:'Femi Ade',room:'westmont',arrival:later(60),departure:later(70)});
  const longBill = (await owner('booking-invoice?booking='+stay.id)).html;
  for (const part of ['−'+naira(long.discountKobo),'(long stay 5% for 8–15 nights)',naira(long.totalKobo+5_000_000)]) assert.ok(longBill.includes(part),part);

  // The same on the receipt for a payment, and the reason typed into the invoice maker.
  const paid = await owner('walk-in',{guestName:'Bisi Ola',room:'westmont-max',arrival:later(80),departure:later(82),total:'300000',paid:'300000',method:'pos'});
  const payment = db.prepare("SELECT id FROM stay_transactions WHERE booking=?").get(paid.id);
  assert.ok((await owner('receipt-document?transaction='+payment.id)).html.includes('(agreed price)'));
  const reasoned = await owner('receipt-manual',{...filled, paid:'300,000', discountNote:'Returning guest'});
  for (const part of ['−₦5,000.00','(Returning guest)']) assert.ok(reasoned.html.includes(part),part);
  assert.ok(!receipt.html.includes('Discount <span'),'no reason given, none shown');

  db.prepare("UPDATE caution_fees SET status='refunded' WHERE booking=?").run(booked.id);
  const refunded = await owner('booking-invoice?booking='+booked.id);
  assert.match(refunded.html,/Caution deposit refunded/);
  assert.ok(!refunded.html.includes('₦650,000.00'));
  assert.ok(refunded.html.includes('₦400,000.00'));
  // An existing booking made online, from before invoices: it gets its invoice too, and a number if it had none.
  db.prepare("INSERT INTO accounts (id,email,password,role) VALUES ('guest-1','chioma@example.test','','guest')").run();
  db.prepare("INSERT INTO bookings (id,account,room,arrival,departure,status) VALUES ('online-1','guest-1','derry',?,?,'confirmed')").run(later(30),later(32));
  db.prepare("INSERT INTO booking_identity (booking,guest_name,booked_for,id_type,whatsapp) VALUES ('online-1','Chioma Eze','self','nin','2348091112222')").run();
  db.prepare("INSERT INTO booking_prices (booking,total_kobo,priced_through,discount_kobo) VALUES ('online-1',?,?,0)").run(regularStay(derry,later(30),later(32)).totalKobo,later(32));
  // The booking in the 19 Dec invoice: priced as Streamwood (₦2,560,000 less 7.5% for a long stay = ₦2,368,000), then
  // moved to Darien keeping that price. Each line says which nights it covers; the difference says why.
  db.prepare("INSERT INTO bookings (id,account,room,arrival,departure,status) VALUES ('moved-1','guest-1','derry','2026-12-29','2027-01-17','confirmed')").run();
  db.prepare("INSERT INTO booking_identity (booking,guest_name,booked_for,id_type) VALUES ('moved-1','Adeoti Adeniji','self','nin')").run();
  db.prepare("INSERT INTO booking_prices (booking,total_kobo,priced_through,discount_kobo) VALUES ('moved-1',236800000,'2027-01-17',19200000)").run();
  const moved = (await owner('booking-invoice?booking=moved-1')).html;
  for (const part of ['Darien · 29–31 Dec (December rate)','Darien · 1–16 Jan (standard rate)','₦150,000.00','₦120,000.00','₦2,370,000.00',
    'Discount <span style="color:#a3a19b">(agreed price)</span>','−₦2,000.00','₦2,418,000.00']) assert.ok(moved.includes(part),part);
  // The same stay booked in Darien at the website price: 7.5% off for 19 nights.
  db.prepare("UPDATE booking_prices SET total_kobo=219225000,discount_kobo=17775000 WHERE booking='moved-1'").run();
  const fresh = (await owner('booking-invoice?booking=moved-1')).html;
  for (const part of ['(long stay 7.5% for 16–31 nights)','−₦177,750.00','₦2,242,250.00']) assert.ok(fresh.includes(part),part);
  assert.ok(!fresh.includes('agreed price'));
  const online = await owner('booking-invoice?booking=online-1');
  assert.equal(online.status,200);
  assert.match(online.number,/^INV-[A-Z]{2}\d{6}$/);
  const chioma = regularStay(derry,later(30),later(32)).totalKobo;
  for (const part of ['INVOICE','UNPAID','Chioma Eze','chioma@example.test · +2348091112222','₦50,000.00',naira(chioma+5_000_000)]) assert.ok(online.html.includes(part),part);
  // A deposit the online booking owes is used as it is.
  db.prepare("UPDATE booking_prices SET caution_kobo=3000000 WHERE booking='online-1'").run();
  assert.ok((await owner('booking-invoice?booking=online-1')).html.includes(naira(chioma+3_000_000)));

  await t.test('only owners can open documents, previews leave no history',async()=>{
    assert.equal((await visitor('document-history')).status,401);
    assert.equal((await visitor('document?source=invoice&id='+booked.id)).status,401);
    const email = 'desk-manager@example.test';
    const invite = await owner('staff-invite',{email,role:'manager'});
    const token = new URLSearchParams(new URL(invite.link).hash.slice(1)).get('token');
    const manager = client();
    assert.equal((await manager('staff-activate',{email,password,token})).status,200);
    assert.equal((await manager('document-history')).status,403);
    assert.equal((await manager('document?source=invoice&id='+booked.id)).status,403);
    assert.equal((await manager('receipt-manual',{...filled,save:true})).status,403);
    assert.deepEqual((await owner('document-history?source=saved')).items,[]);
    assert.equal((await owner('document?source=receipt&id=missing')).status,404);
    assert.equal((await owner('document?source=saved&id=missing')).status,404);
    assert.equal((await owner('document-history?q=not-found')).items.length,0);
    assert.equal((await owner('document-history?q='+booked.number)).items.length,2);
    assert.equal((await owner('document-history?q='+online.number)).items[0].id,'online-1');
    assert.equal((await owner('document-history?q=chioma&source=invoice')).items.length,1);
  });

  await t.test('invoices are versioned, with exact historical amounts and linked receipts',async()=>{
    const original = {...filled,kind:'invoice',apartment:'westmont-max',paymentStatus:'paid',paymentDate:'2026-12-18',
      tax:'20.50',discountNote:'Returning guest',save:true};
    const saved = await owner('receipt-manual',original);
    assert.equal(saved.status,200);
    const {id,version} = saved.origin;
    assert.equal(version,1);
    const open = 'document?source=saved&id='+id;
    const v1 = await owner(open);
    assert.equal(v1.html,saved.html);
    assert.equal(v1.receipt.html,saved.receipt.html);
    assert.equal(v1.editor.room,'westmont-max');
    assert.equal(v1.editor.tax,2050);
    assert.equal(v1.editor.paymentStatus,'paid');
    assert.equal(v1.editor.paymentDate,'2026-12-18');
    assert.equal((await owner('document-history?q='+saved.receipt.number)).items[0].id,id);
    const again = {...original,origin:saved.origin,number:saved.number};
    assert.deepEqual((await owner('receipt-manual',again)).origin,saved.origin);
    assert.equal((await owner('receipt-manual',{...again,departure:filled.arrival})).status,400);
    const changes = {...again,date:'2026-12-10',guestName:'Kemi Eze',guestPhone:'',guestEmail:'kemi@example.test',
      method:'card',apartment:'derry',arrival:'2026-12-11',departure:'2026-12-13',caution:'0',
      discount:'1000',paymentStatus:'part_paid',paid:'40000',lines:[{description:'Darien',rate:'45000',nights:2}]};
    const revised = await owner('receipt-manual',changes);
    assert.equal(revised.number,saved.number);
    assert.equal(revised.origin.version,2);
    assert.equal(revised.total,8_902_050);
    assert.equal(revised.balance,4_902_050);
    assert.equal(revised.receipt,null);
    assert.equal((await owner('receipt-manual',again)).status,409);
    assert.equal((await owner(open+'&version=1')).html,saved.html);
    assert.equal((await owner(open+'&version=1')).receipt.html,saved.receipt.html);
    assert.equal((await owner(open+'&version=3')).status,404);
    const latest = await owner(open);
    assert.equal(latest.html,revised.html);
    assert.equal(latest.editor.date,changes.date);
    assert.equal(latest.editor.method,'card');
    assert.equal(latest.editor.room,'derry');
    assert.equal(latest.editor.paymentDate,'');
    const rows = (await owner('document-history?q='+saved.number)).items;
    assert.equal(rows.length,1);
    assert.equal(rows[0].version,2);
    assert.equal(rows[0].guest,'Kemi Eze');
    const copy = await owner('receipt-manual',{...changes,origin:revised.origin,copy:true});
    assert.notEqual(copy.origin.id,id);
    assert.equal(copy.origin.version,1);
    assert.match(copy.number,/^INV-20261210-/);
    assert.equal((await owner(open)).html,revised.html);
    // The receipt issued with version 1 survives version 2 becoming part-paid.
    const linked = (await owner('document-history?q='+saved.receipt.number)).items[0];
    assert.equal(linked.source,'linked');
    assert.deepEqual(linked.versions,[1]);
    const linkedDoc = await owner('document?source=linked&id='+id);
    assert.equal(linkedDoc.html,saved.receipt.html);
    assert.equal(linkedDoc.editor.date,original.paymentDate);
    assert.equal((await owner('document?source=linked&id='+id+'&version=2')).status,404);
    const corrected = await owner('receipt-manual',{...filled,guestName:'Kemi',origin:linkedDoc.origin,save:true});
    assert.equal(corrected.number,saved.receipt.number);
    assert.ok(corrected.html.includes(saved.number));
    assert.notEqual(corrected.origin.id,id);
    assert.equal((await owner(open)).html,revised.html);
    // Editing an earlier version adds a new revision without discarding the newer one.
    const prior = await owner(open+'&version=1');
    const restored = await owner('receipt-manual',{...original,origin:prior.origin});
    assert.equal(restored.origin.version,3);
    assert.equal(restored.html,saved.html);
    assert.equal((await owner(open+'&version=2')).html,revised.html);
    assert.equal((await owner('receipt-manual',{...original,origin:prior.origin})).status,409);
    const versions = (await owner('document-history?q='+saved.number)).items[0].versions;
    assert.deepEqual(versions,[3,2,1]);
  });

  await t.test('editing a payment receipt or booking invoice never changes the ledger or sends mail',async()=>{
    const ledger = ()=>['bookings','booking_prices','stay_transactions','caution_fees'].map(table=>db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all());
    const before = ledger(), sent = mail.length;
    const source = await owner('document?source=receipt&id='+payment.id);
    assert.equal(source.html,(await owner('receipt-document?transaction='+payment.id)).html);
    assert.equal(source.editor.method,'pos');
    assert.equal((await owner('document-history?source=receipt&q='+source.number)).items[0].id,payment.id);
    const first = {...filled,origin:source.origin,booking:source.booking,paid:'100000',date:'2026-12-10',save:true};
    const saved = await owner('receipt-manual',first);
    assert.equal(saved.number,source.number);
    assert.equal(saved.origin.version,1);
    assert.equal((await owner('document?source=saved&id='+saved.origin.id)).html,saved.html);
    assert.equal((await owner('document?source=receipt&id='+payment.id)).html,source.html);
    const booking = await owner('document?source=invoice&id='+booked.id);
    assert.equal(booking.html,refunded.html);
    const changed = await owner('receipt-manual',{...filled,origin:booking.origin,kind:'invoice',booking:booking.booking,save:true});
    assert.equal(changed.number,refunded.number);
    assert.match(changed.html,/Caution deposit refunded/);
    const web = await owner('document?source=invoice&id=online-1');
    const webEdit = await owner('receipt-manual',{...filled,origin:web.origin,kind:'invoice',booking:web.booking,save:true});
    assert.doesNotMatch(webEdit.html,/6569494092/);
    assert.deepEqual(ledger(),before);
    assert.equal(mail.length,sent);
  });
});
