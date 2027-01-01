import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import ExcelJS from 'exceljs';
import {rooms} from '../rooms.mjs';

test('owner previews a private Google Sheet and nightly sync safely updates the shared calendar', async t=>{
  const directory = await mkdtemp(join(tmpdir(),'luxury-sheet-test-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const email = 'owner@example.test', password = 'isolated-fixture-password';
  const viewerEmail = 'calendar-fixture@calendar-tests.iam.gserviceaccount.com';
  const provider = 'projects/123456/locations/global/workloadIdentityPools/booking-sync/providers/vercel-production';
  const vercelIdentity = 'fixture-production-oidc-token';
  const dbPath = join(directory,'booking.sqlite');
  Object.assign(process.env,{
    ME_TEST:'1',ME_DATABASE:dbPath,OWNER_EMAIL:email,OWNER_PASSWORD:password,CRON_SECRET:'isolated-cron-secret',
    BOOKING_SHEET_WIF_PROVIDER:provider,BOOKING_SHEET_VIEWER_EMAIL:viewerEmail,
  });
  const {fetchLocal} = await import('../local.mjs');
  const sqlite = new DatabaseSync(dbPath);
  t.after(()=>sqlite.close());
  const origin = 'http://localhost:4421';
  const sheetId = 'PrivateBookingFixture_Book01';
  const link = 'https://docs.google.com/spreadsheets/d/'+sheetId+'/edit?gid=0#gid=0';
  const today = new Date();
  const first = new Date(Date.UTC(today.getUTCFullYear(),today.getUTCMonth()+1,1));
  const month = first.toISOString().slice(0,7);
  const next = day=>month+'-'+String(day).padStart(2,'0');
  const room = rooms.find(room=>room.id==='westmont');
  let workbookBookings = [[2,'Fixture Guest A','FFFFC000'],[3,'Fixture Guest B','FF00B050']];
  let exports = 0;
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    if (String(url)==='https://sts.googleapis.com/v1/token') {
      assert.equal(options.body.get('audience'),'//iam.googleapis.com/'+provider);
      assert.equal(options.body.get('subject_token'),vercelIdentity);
      return Response.json({access_token:'fixture-federated-token'});
    }
    if (String(url).startsWith('https://iamcredentials.googleapis.com/')) {
      assert.equal(url,'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(viewerEmail)+':generateAccessToken');
      assert.equal(options.headers.Authorization,'Bearer fixture-federated-token');
      assert.deepEqual(JSON.parse(options.body),{scope:['https://www.googleapis.com/auth/drive.readonly'],lifetime:'900s'});
      return Response.json({accessToken:'fixture-token'});
    }
    const target = new URL(url);
    assert.equal(target.origin,'https://www.googleapis.com');
    assert.equal(target.pathname,'/drive/v3/files/'+sheetId+'/export');
    assert.equal(options.headers.Authorization,'Bearer fixture-token');
    exports++;
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Booking Record');
    sheet.getCell('A1').value = 'MA Booking Management Sheet '+first.toLocaleString('en',{month:'long',timeZone:'UTC'})+' '+month.slice(0,4);
    const days = new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
    for (let day=1;day<=days;day++) sheet.getRow(2).getCell(day+3).value={formula:'COLUMN()-3',...(day%2 ? {result:day} : {})};
    sheet.getCell('C3').value = room.name;
    function cell(day,value,argb) {
      const entry = sheet.getRow(3).getCell(day+3);
      entry.value = value;
      entry.fill = {type:'pattern',pattern:'solid',fgColor:{argb}};
    }
    cell(1,null,'FFFF0000'); // Cleaning status only
    cell(6,null,'FFFFFF00');
    for (const values of workbookBookings) cell(...values);
    // An earlier month: its stays go on record, and its unreadable cell doesn't stop the sync.
    sheet.getCell('A6').value = 'MA Booking Management Sheet November 2026';
    for (let day=1;day<=30;day++) sheet.getRow(7).getCell(day+3).value=day;
    sheet.getCell('C8').value = room.name;
    for (const [day,value] of [[10,'Fixture Past Guest'],[11,'Fixture Past Guest'],[12,null]]) {
      sheet.getRow(8).getCell(day+3).value = value;
      sheet.getRow(8).getCell(day+3).fill = {type:'pattern',pattern:'solid',fgColor:{argb:'FF00B050'}};
    }
    return new Response(await workbook.xlsx.writeBuffer());
  });
  let cookie;
  const send = (path,data,headers={}) => fetchLocal(new Request(origin+path,{
    method:data ? 'POST' : 'GET',
    headers:{'x-vercel-oidc-token':vercelIdentity,...(cookie ? {Cookie:cookie} : {}),...(data ? {Origin:origin,'Content-Type':'application/json'} : {}),...headers},
    ...(data ? {body:JSON.stringify(data)} : {}),
  }));
  const read = async(path,data,headers)=> {
    const r = await send(path,data,headers);
    assert.equal(r.status,200,await r.clone().text());
    return r.json();
  };
  const endpoint = '/api/booking-sheet-sync';
  const cron = endpoint+'/cron';
  const cronHeaders = {Authorization:'Bearer isolated-cron-secret'};
  const availability = '/api/availability?room='+room.id;
  assert.equal((await send(endpoint)).status,403);
  assert.equal((await send(cron)).status,401);
  const login = await send('/api/login',{email,password});
  assert.equal(login.status,200);
  cookie = login.headers.get('Set-Cookie').split(';')[0];

  assert.equal((await read(endpoint)).viewerEmail,viewerEmail);
  assert.equal((await send(endpoint,{action:'preview',link:'https://example.test/spreadsheets/d/'+sheetId})).status,400);
  assert.equal((await send(endpoint,{action:'preview',link},{'x-vercel-oidc-token':''})).status,422);
  assert.equal(exports,0);
  const preview = await read(endpoint,{action:'preview',link});
  assert.equal(preview.added,2);
  assert.equal(preview.conflicts.length,0);
  assert.equal(preview.pastNights,2);
  assert.deepEqual((await read(availability)).blocked,[]);
  assert.equal((await send(endpoint,{action:'connect',link,previewToken:'old-preview'})).status,409);
  assert.equal((await read(endpoint,{action:'connect',link,previewToken:preview.previewToken})).added,2);
  assert.deepEqual((await read(availability)).blocked,[{arrival:next(2),departure:next(4)}]);
  assert.equal((await read(endpoint)).enabled,true);

  sqlite.prepare('INSERT INTO marketplace_calendar (id,room,arrival,departure,state) VALUES (?,?,?,?,?)')
    .run('market-test',room.id,next(8),next(9),'confirmed');
  workbookBookings = [[8,'Fixture Guest A','FFFFC000']];
  assert.equal((await send(cron,undefined,cronHeaders)).status,409);
  assert.equal((await read(endpoint)).status,'review');
  assert.deepEqual((await read(availability)).blocked,[{arrival:next(2),departure:next(4)},{arrival:next(8),departure:next(9)}]);

  workbookBookings = [[5,'Fixture Guest A','FFFFC000']];
  const synced = await read(cron,undefined,cronHeaders);
  assert.equal(synced.added,1);
  assert.equal(synced.removed,2);
  assert.deepEqual((await read(availability)).blocked,[{arrival:next(5),departure:next(6)},{arrival:next(8),departure:next(9)}]);
  const rerun = await read(cron,undefined,cronHeaders);
  assert.deepEqual([rerun.added,rerun.pastNights],[0,0]);
  assert.deepEqual(sqlite.prepare("SELECT arrival FROM imported_booking_holds WHERE arrival<'2026-12-01' ORDER BY arrival").all().map(row=>row.arrival),['2026-11-10','2026-11-11']);
  await read(endpoint,{action:'pause'});
  assert.equal((await read(cron,undefined,cronHeaders)).status,'paused');
  assert.equal((await read(availability)).blocked.length,2);
  const external = '/api/external-reservations';
  const change = {guest:'Fixture Guest A',from:room.id,room:'derry-max',arrival:next(5),departure:next(6)};
  const reopen = await read(endpoint,{action:'preview',link});
  await read(endpoint,{action:'connect',link,previewToken:reopen.previewToken});
  assert.equal((await read(external,change)).room,'derry-max');
  assert.equal((await send(external,{...change,external:true})).status,409);
  sqlite.prepare('INSERT INTO imported_booking_holds (id,room,arrival,departure,guest_name,imported_at) VALUES (?,?,?,?,?,?)')
    .run('second-import','streamwood-studio',next(5),next(6),'Fixture Guest A',new Date().toISOString());
  assert.equal((await read(external,{...change,from:'streamwood-studio'})).room,'derry-max');
  assert.equal((await read(external)).holds.filter(hold=>hold.guest_name==='Fixture Guest A').length,1);
  assert.deepEqual((await read(cron,undefined,cronHeaders)).added,0);
  assert.deepEqual((await read(availability)).blocked,[{arrival:next(8),departure:next(9)}]);
  assert.deepEqual((await read('/api/availability?room=derry-max')).blocked,[{arrival:next(5),departure:next(6)}]);
  const absent = {...change,guest:'External Guest',arrival:next(10),departure:next(11),room:'countryside-max'};
  assert.equal((await send(external,absent)).status,409);
  assert.equal((await read(external,{...absent,external:true})).room,'countryside-max');
  // New dates in the same apartment: later, longer, shorter, and back again. The nightly sync leaves it where it was put.
  const guestStays = async ()=>(await read(external)).holds.filter(hold=>hold.guest_name==='External Guest').map(hold=>[hold.room,hold.arrival,hold.departure]);
  const shift = (from,to,extra={})=>send(external,{guest:'External Guest',from:'countryside-max',room:'countryside-max',
    arrival:next(from[0]),departure:next(from[1]),newArrival:next(to[0]),newDeparture:next(to[1]),...extra});
  const same = await shift([10,11],[10,11]);
  assert.equal(same.status,400);
  assert.match((await same.json()).error,/new dates or a different apartment/);
  for (const [from,to] of [[[10,11],[12,14]],[[12,14],[13,17]],[[13,17],[13,15]],[[13,15],[10,11]],[[10,11],[12,14]]]) {
    const response = await shift(from,to);
    assert.equal(response.status,200,`${from} to ${to}`);
    assert.deepEqual(await guestStays(),[['countryside-max',next(to[0]),next(to[1])]]);
    await read(cron,undefined,cronHeaders);
    assert.deepEqual((await read('/api/availability?room=countryside-max')).blocked,[{arrival:next(to[0]),departure:next(to[1])}]);
  }
  // A stay imported night by night can be shortened to one of its own nights without losing it.
  for (const night of [20,21]) sqlite.prepare('INSERT INTO imported_booking_holds (id,room,arrival,departure,guest_name,imported_at) VALUES (?,?,?,?,?,?)')
    .run('night-'+night,'countryside-max',next(night),next(night+1),'Night Guest',new Date().toISOString());
  assert.equal((await shift([20,22],[20,21],{guest:'Night Guest'})).status,200);
  assert.deepEqual((await read(external)).holds.filter(hold=>hold.guest_name==='Night Guest').map(hold=>[hold.arrival,hold.departure]),[[next(20),next(21)]]);
  // Never on top of someone else, and other dates and another apartment can change together.
  assert.equal((await shift([12,14],[19,21])).status,409);
  assert.deepEqual(await guestStays(),[['countryside-max',next(12),next(14)]]);
  assert.equal((await shift([12,14],[15,16],{room:'derry-max'})).status,200);
  assert.deepEqual(await guestStays(),[['derry-max',next(15),next(16)]]);
  // A shortened stay can still be moved, and the sync does not bring its old nights back.
  for (const night of [24,25,26]) sqlite.prepare('INSERT INTO imported_booking_holds (id,room,arrival,departure,guest_name,imported_at) VALUES (?,?,?,?,?,?)')
    .run('short-'+night,'countryside-max',next(night),next(night+1),'Short Guest',new Date().toISOString());
  await read(external,{action:'shorten',guest:'Short Guest',from:'countryside-max',arrival:next(24),departure:next(27),newArrival:next(24),newDeparture:next(26)});
  assert.equal((await shift([24,26],[25,28],{guest:'Short Guest'})).status,200);
  await read(cron,undefined,cronHeaders);
  assert.deepEqual((await read(external)).holds.filter(hold=>hold.guest_name==='Short Guest').map(hold=>[hold.arrival,hold.departure]),[[next(25),next(28)]]);
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM stay_transactions').get().n,0);

  workbookBookings.push(...[12,13,14].map(day=>[day,'Shorten Fixture','FFFFC000']));
  await read(cron,undefined,cronHeaders);
  const shorten = {action:'shorten',guest:'Shorten Fixture',from:room.id,arrival:next(12),departure:next(15),
    newArrival:next(13),newDeparture:next(14)};
  assert.equal((await send(external,{...shorten,newArrival:next(11)})).status,400);
  assert.equal((await send(external,{...shorten,arrival:next(13)})).status,409);
  const saved = await read(external,shorten);
  assert.deepEqual([saved.arrival,saved.departure],[next(13),next(14)]);
  assert.equal((await send(external,shorten)).status,409);
  assert.deepEqual((await read(cron,undefined,cronHeaders)).added,0);
  assert.deepEqual((await read(availability)).blocked,[{arrival:next(8),departure:next(9)},{arrival:next(13),departure:next(14)}]);

  sqlite.prepare('INSERT INTO imported_booking_holds (id,room,arrival,departure,guest_name,imported_at) VALUES (?,?,?,?,?,?)')
    .run('single-import',room.id,next(20),next(23),'Single Hold Fixture',new Date().toISOString());
  await read(external,{action:'shorten',guest:'Single Hold Fixture',from:room.id,arrival:next(20),departure:next(23),
    newArrival:next(21),newDeparture:next(23)});
  const singleHold = sqlite.prepare("SELECT arrival,departure FROM imported_booking_holds WHERE id='single-import'").get();
  assert.deepEqual([singleHold.arrival,singleHold.departure],[next(21),next(23)]);
});
