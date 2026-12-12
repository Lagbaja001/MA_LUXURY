import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import ExcelJS from 'exceljs';
import {historyNights,recordMonths} from '../dist/server/booking-history.mjs';

test('the records run month by month from July 2026',()=>{
  assert.deepEqual(recordMonths('2026-07-01'),['2026-07']);
  assert.deepEqual(recordMonths('2027-02-28'),['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12','2027-01','2027-02']);
});

test('only past nights nobody is recorded for are added',()=>{
  const related = id => id==='studio' ? ['studio','max'] : id==='max' ? ['max','studio'] : [id];
  const nights = historyNights([
    {room:'studio',arrival:'2026-06-29',departure:'2026-07-04',guest:'A'},
    {room:'max',arrival:'2026-07-03',departure:'2026-07-05',guest:'B'},
    {room:'other',arrival:'2026-07-09',departure:'2026-07-20',guest:'C'}],
    [{room:'studio',arrival:'2026-07-02',departure:'2026-07-03'}],'2026-07-11',related);
  assert.deepEqual(nights.map(n=>n.id),['sheet-studio-2026-07-01','sheet-studio-2026-07-03','sheet-max-2026-07-04','sheet-other-2026-07-09','sheet-other-2026-07-10']);
});

test('uploading the Excel workbook adds the nights already stayed, once',async t=>{
  const directory = await mkdtemp(join(tmpdir(),'luxury-history-test-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const dbPath = join(directory,'booking.sqlite'), password = 'isolated-fixture-password', origin = 'http://localhost:4431';
  Object.assign(process.env,{ME_TEST:'1',ME_DATABASE:dbPath,OWNER_EMAIL:'owner@example.test',OWNER_PASSWORD:password});
  const {fetchLocal} = await import('../local.mjs');
  const db = new DatabaseSync(dbPath);
  t.after(()=>db.close());
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('Booking Record');
  sheet.getCell('A1').value = 'MA BOOKING MANAGEMENT SHEET NOVEMBER 2026';
  for (let day=1;day<=30;day++) sheet.getRow(2).getCell(day+3).value = day;
  sheet.getCell('C3').value = 'Westmont';
  const mark = (day,guest,argb='FF00B050') => { const cell = sheet.getRow(3).getCell(day+3); cell.value = guest; cell.fill = {type:'pattern',pattern:'solid',fgColor:{argb}}; };
  for (const day of [6,7,8]) mark(day,'Fixture Guest');
  mark(12,null,'FFFF9900');   // a colour with no name is not a booking
  const bytes = await workbook.xlsx.writeBuffer();
  const login = await fetchLocal(new Request(origin+'/api/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({email:'owner@example.test',password})}));
  const cookie = login.headers.get('Set-Cookie').split(';')[0];
  const upload = async token => {
    const response = await fetchLocal(new Request(origin+'/api/booking-workbook?month=2026-11',{method:'POST',
      headers:{Origin:origin,Cookie:cookie,'Content-Type':'application/octet-stream',...(token ? {'X-Booking-Preview':token} : {})},body:bytes}));
    return {code:response.status,...await response.json()};
  };
  const preview = await upload();
  assert.equal(preview.pastNights,3);
  assert.deepEqual(preview.bookings.map(stay=>stay.result),['history']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM imported_booking_holds').get().n,0);
  assert.equal((await upload(preview.token)).pastNights,3);
  const occupancy = await (await fetchLocal(new Request(origin+'/api/occupancy',{headers:{Cookie:cookie}}))).json();
  const november = occupancy.months.find(m=>m.month==='2026-11');
  assert.deepEqual([november.rooms.westmont,november.starts.westmont,november.money.westmont ?? 0],[3,1,0]);   // no money was recorded for it
  const again = await upload();
  assert.equal(again.pastNights,0);
  assert.equal((await upload(again.token)).code,409);
});
