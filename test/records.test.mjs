import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import ExcelJS from 'exceljs';
import {shiftDate} from '../public/pricing.js';

const directory = await mkdtemp(join(tmpdir(),'luxury-records-test-'));
const password = 'isolated-fixture-password', dbPath = join(directory,'records.sqlite');
Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:dbPath,OWNER_EMAIL:'owner@example.test',OWNER_PASSWORD:password});
const {fetchLocal} = await import('../local.mjs');
const db = new DatabaseSync(dbPath);
test.after(async()=>{ db.close(); await rm(directory,{force:true,recursive:true}); });
const origin = 'http://localhost:4471';
const login = await fetchLocal(new Request(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:'owner@example.test',password})}));
const cookie = login.headers.get('Set-Cookie').split(';')[0];
const api = async (path,data)=>{
  const response = await fetchLocal(new Request(origin+'/api/'+path,data===undefined ? {headers:{Cookie:cookie}} : {method:'POST',headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify(data)}));
  return {...await response.json(),code:response.status};
};
const upload = async (bytes,token,who=cookie)=>{
  const response = await fetchLocal(new Request(origin+'/api/records-workbook',{method:'POST',headers:{Origin:origin,Cookie:who,'Content-Type':'application/octet-stream',...(token ? {'X-Records-Preview':token} : {})},body:bytes}));
  return {...await response.json(),code:response.status};
};
const {today} = await api('rooms');
const thisMonth = today.slice(0,7), monthName = month => new Date(month+'-01').toLocaleString('en',{month:'long',timeZone:'UTC'}).toUpperCase();

/** A small copy of the owner's workbook: a booking grid, an income grid, spending and a refund sheet. */
async function workbook({ahead=true}={}) {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('APARTMENT PRICING').getCell('A1').value = 'ignored';
  const grid = (name,month,cells) => {
    const sheet = book.getWorksheet(name) ?? book.addWorksheet(name);
    const top = sheet.rowCount ? sheet.rowCount+2 : 1;
    sheet.getCell(`A${top}`).value = `${monthName(month)} INCOME AND FINANCIAL RECORD`;
    for (let d=1; d<=31; d++) sheet.getRow(top+1).getCell(d+3).value = d;
    ['COUNTRYSIDE MAX','WESTMONT MAX','WESTMONT ','WESTMONT STUDIO'].forEach((room,i)=>sheet.getRow(top+2+i).getCell(3).value = room);
    sheet.getRow(top+6).getCell(3).value = 'TOTAL';
    for (const [row,day,value] of cells) sheet.getRow(top+2+row).getCell(day+3).value = value;
  };
  // The July section is labelled October in the real file; it must still be read as July.
  grid('MONTHLY BOOKING MODEL','2026-10',[[2,3,'ADA'],[2,4,'ADA'],[3,5,1]]);
  grid('MONTHLY BOOKING MODEL','2026-08',[[0,10,'BOLA'],[0,11,'BOLA'],[1,20,'MAX GUEST'],[2,20,'TAYO']]);
  const last = Number(today.slice(8)), nextDay = shiftDate(today,1);
  grid('MONTHLY BOOKING MODEL',thisMonth,[[3,1,'NOW'],...(ahead && nextDay.slice(0,7)===thisMonth ? [[3,Number(nextDay.slice(8)),'SOON']] : [])]);
  grid('MONTHLY INCOME MODEL','2026-07',[[2,3,'150,000']]);
  grid('MONTHLY INCOME MODEL','2026-08',[[0,10,300000],[2,20,'-']]);
  const spending = book.addWorksheet('EXPENDITURE');
  spending.getRow(2).values = ['DATE','DETAILS','','CAUTION FEE','DIESEL','SALARY','RRI'];
  spending.getRow(3).values = [new Date('2026-09-01'),'CFR ADA',50000,50000];
  spending.getRow(4).values = [new Date('2026-09-02'),'DIESEL AND SALARY',150000,null,100000,50000];
  spending.getRow(5).values = ['9/16 2027','BARBING',12000];
  spending.getRow(6).values = [new Date('2026-09-20'),'SMARTGRID',300000,null,null,null,300000];
  const refunds = book.addWorksheet('REFUND SHEET');
  refunds.getRow(2).values = ['UNIT','DATE','PAYEE NAME','OCCUPANT NAME','SPACE OCCUPIED','AMOUNT PAID','REFUND NAME','REFUND DATE','REFUND AMOUNT'];
  refunds.getRow(3).values = [1,new Date('2026-11-23'),'MRS MARY','MARY','WESTMONT STUDIO',350000,'MARY',new Date('2026-12-05'),50000];
  return Buffer.from(await book.xlsx.writeBuffer());
}

test('only the owner can upload records',async()=>{
  const staffCookie = 'me_session='+'0'.repeat(64);
  assert.equal((await upload(await workbook(),undefined,staffCookie)).code,403);
  assert.equal((await api('spending',{action:'add'})).code,400);
});

test('the records workbook brings in stays, money, spending and caution deposits, once',async()=>{
  // Leave the future worksheet night for the availability test below.
  assert.equal((await api('walk-in',{guestName:'Website Guest',room:'westmont-studio',arrival:today,departure:shiftDate(today,1)})).code,201);
  const bytes = await workbook({ahead:false});
  const preview = await upload(bytes);
  assert.equal(preview.code,200,JSON.stringify(preview));
  assert.ok(preview.notes.some(note=>note.includes('read as JULY')));
  assert.ok(preview.notes.some(note=>note.includes('“9/16 2027” was read as 2026-09-16')));
  assert.equal(preview.months.find(m=>m.month==='2026-07').incomeKobo,15000000);
  assert.equal(preview.months.find(m=>m.month==='2026-08').nights,3);   // Bola's two nights and the Max guest's; Tayo's night in the same rooms is left out
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM income_records').get().n,0);
  assert.equal((await upload(bytes,'wrong-token')).code,409);
  assert.equal((await upload(bytes,preview.token)).saved,true);

  const {months,recordsTo} = await api('occupancy');
  assert.equal(recordsTo,'2026-08-10');
  const july = months.find(m=>m.month==='2026-07'), august = months.find(m=>m.month==='2026-08');
  assert.deepEqual([july.rooms.westmont,july.money.westmont],[2,15000000]);
  assert.deepEqual([august.rooms['countryside-max'],august.money['countryside-max'],august.rooms['westmont-max'],august.rooms.westmont ?? 0],[2,30000000,1,0]);
  const spending = await api('spending');
  assert.deepEqual(spending.expenses.map(e=>[e.spent_on,e.category,e.amount_kobo]).sort(),
    [['2026-09-02','Diesel',10000000],['2026-09-02','Salary',5000000],['2026-09-16','Others',1200000],['2026-09-20','ROI',30000000]]);   // the caution refund isn't spending
  assert.ok(preview.notes.some(note=>note.includes('₦50,000 of caution fees given back is left out')));
  assert.equal(spending.income['2026-07'],15000000);
  const {records} = await api('caution-fees');
  assert.deepEqual(records.map(r=>[r.payer,r.amount_kobo,r.refund_kobo,r.refunded_on]),[['MRS MARY',35000000,5000000,'2026-12-05']]);

  // The same file again changes nothing; spending typed in by hand stays.
  assert.equal((await api('spending',{action:'add',spentOn:today,details:'Gas',category:'Utilities',amount:'99,000'})).code,201);
  const again = await upload(bytes);
  assert.equal(again.pastNights,0);
  assert.equal((await upload(bytes,again.token)).saved,true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM expenses").get().n,5);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM income_records").get().n,2);
});

test('upcoming nights in the file show as booked, unless the date is taken',async()=>{
  const nextDay = shiftDate(today,1);
  if (nextDay.slice(0,7)!==thisMonth) return;   // the fixture puts the upcoming night in this month
  const changeCheckout = departure=>db.prepare("UPDATE bookings SET departure=? WHERE id=(SELECT booking FROM walk_in_bookings WHERE guest_name='Website Guest')").run(departure);
  assert.equal((await upload(await workbook())).upcomingNights,1);
  changeCheckout(shiftDate(nextDay,1));
  const plan = await upload(await workbook());
  assert.deepEqual(plan.conflicts.map(c=>[c.room,c.night,c.guest,c.with]),[['Westmont Studio',nextDay,'SOON','Website Guest']]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM imported_booking_holds WHERE id=?').get(`sheet-westmont-studio-${nextDay}`).n,0);
  changeCheckout(nextDay);
  // Excel embeds timestamps. Send the exact bytes that were previewed.
  const bytes=await workbook();
  const free = await upload(bytes);
  assert.equal(free.conflicts.length,0);
  assert.equal(free.upcomingNights,1);
  assert.equal((await upload(bytes,free.token)).saved,true);
  assert.equal((await api('availability?room=westmont-studio')).blocked.some(b=>b.arrival<=nextDay && nextDay<b.departure),true);
});

test('spending can be added, re-categorised and removed',async()=>{
  const {expenses,categories} = await api('spending');
  assert.ok(categories.includes('Diesel'));
  assert.equal((await api('spending',{action:'add',spentOn:'2026-06-30',details:'Too early',category:'Diesel',amount:'1000'})).code,400);
  assert.equal((await api('spending',{action:'add',spentOn:today,details:'X',category:'Nonsense',amount:'1000'})).code,400);
  const gas = expenses.find(e=>e.details==='Gas');
  assert.equal(gas.amount_kobo,9900000);
  assert.equal((await api('spending',{action:'category',id:gas.id,category:'Others'})).category,'Others');
  assert.equal((await api('spending',{action:'delete',id:gas.id})).code,200);
  assert.equal((await api('spending',{action:'delete',id:gas.id})).code,404);
});
