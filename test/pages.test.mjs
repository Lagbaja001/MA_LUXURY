import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
process.env.ME_TEST = '1';
Object.assign(process.env,{ME_DATABASE:':memory:',OWNER_EMAIL:'owner@example.test',OWNER_PASSWORD:'isolated-fixture-password',IDENTITY_KEY:'a'.repeat(64)});
delete process.env.RESEND_API_KEY;
const {fetchLocal} = await import('../local.mjs');
const {rooms} = await import('../rooms.mjs');
const get = async path => { const response = await fetchLocal(new Request('http://localhost'+path)); return [response, await response.text()]; };
const listed = rooms.filter(room => !room.unlisted);

test('home and /stays have real content before any script runs, without prices', async () => {
  for (const path of ['/', '/stays', '/stays/']) {
    const [response, html] = await get(path);
    assert.equal(response.status, 200);
    for (const room of listed) assert.ok(html.includes(`href="/apartment/${room.id}"`), `${room.name} is missing on ${path}`);
    assert.ok(!html.includes('₦') && !html.includes('page-loading" role') && !html.includes('{{') && !html.includes('test-apartment'));
  }
  assert.equal((await get('/'))[1], await readFile(new URL('../public/index.html', import.meta.url), 'utf8'));
});

test('private and filtered pages start from the plain page', async () => {
  for (const path of ['/account', '/owner', '/join', '/stays?type=studio', '/stays?arrival=2026-12-20&departure=2026-12-22', '/apartment/test-apartment']) {
    const [, html] = await get(path);
    assert.ok(html.includes('page-loading" role') && !html.includes('apartment-card') && !html.includes('rel="canonical"'), path);
  }
});

test('every page carries the address, phone and business details', async () => {
  for (const path of ['/', '/stays', '/account', '/apartment/westmont']) {
    const [, html] = await get(path);
    for (const part of ['11 Asenuga Street', 'tel:+2348161298750', '0816 129 8750', 'https://wa.me/2348161298750', 'mailto:booking@maluxuryapartments.com', 'mailto:info@maluxuryapartments.com', 'google.com/maps', 'Call or WhatsApp', 'https://www.facebook.com/maluxuryapartmentsikeja', 'https://www.instagram.com/maluxury_apartments/']) assert.ok(html.includes(part), `${part} on ${path}`);
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    assert.equal(data['@type'], 'LodgingBusiness');
    assert.equal(data.telephone, '+2348161298750');
    assert.deepEqual(data.sameAs, ['https://www.facebook.com/maluxuryapartmentsikeja', 'https://www.instagram.com/maluxury_apartments/']);
    assert.equal(data.checkinTime, '14:00');
  }
  assert.match((await get('/apartment/westmont'))[1], /<title>Westmont \| MA Luxury<\/title>/);
});

test('robots.txt and sitemap.xml list the public pages only', async () => {
  const [robots, text] = await get('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(text, /Sitemap: https:\/\/www\.maluxuryapartments\.com\/sitemap\.xml/);
  const [sitemap, xml] = await get('/sitemap.xml');
  assert.match(sitemap.headers.get('Content-Type'), /xml/);
  const paths = [...xml.matchAll(/<loc>https:\/\/www\.maluxuryapartments\.com(.*?)<\/loc>/g)].map(match => match[1]);
  assert.equal(paths.length, listed.length + 2);
  for (const path of paths) assert.equal((await get(path))[0].status, 200, path);
});

test('browser scripts load nothing from other websites', async () => {
  const app = await readFile(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.ok(!/cdnjs|jsdelivr|unpkg/.test(app));
});

test('chosen dates show only the apartments that can be booked for them', async () => {
  const {today} = JSON.parse((await get('/api/rooms'))[1]);
  const day = count => new Date(Date.parse(today)+count*86400000).toISOString().slice(0,10);
  const origin = 'http://localhost', headers = {Origin:origin,'Content-Type':'application/json'};
  const login = await fetchLocal(new Request(origin+'/api/login',{method:'POST',headers,body:JSON.stringify({email:'owner@example.test',password:'isolated-fixture-password'})}));
  headers.Cookie = login.headers.get('Set-Cookie').split(';')[0];
  const booked = await fetchLocal(new Request(origin+'/api/walk-in',{method:'POST',headers,body:JSON.stringify({guestName:'Ada Obi',room:'westmont-max',arrival:day(5),departure:day(8),phone:'08031234567',total:'170000'})}));
  assert.equal(booked.status,201,await booked.clone().text());
  const free = async (from,to) => JSON.parse((await get(`/api/free-rooms?arrival=${day(from)}&departure=${day(to)}`))[1]).free;
  // Every answer agrees with the calendar on the apartment's own page.
  for (const [from,to] of [[0,1],[1,4],[1,5],[4,5],[5,8],[6,7],[7,10],[8,9],[9,10],[0,30]]) {
    const result = await free(from,to);
    for (const room of listed) {
      const {blocked} = JSON.parse((await get('/api/availability?room='+room.id))[1]);
      const open = !blocked.some(range => range.arrival<day(to) && range.departure>day(from));
      assert.equal(result.includes(room.id),open,`${room.id} ${from}-${to}`);
    }
  }
  // All three can end on the incoming guest's check-in, but a stay through that night overlaps.
  assert.equal((await free(4,5)).filter(id=>id.startsWith('westmont')).length,3);
  assert.deepEqual((await free(4,6)).filter(id=>id.startsWith('westmont')),[]);
  assert.equal((await free(8,9)).filter(id=>id.startsWith('westmont')).length,3);
  assert.deepEqual((await free(7,9)).filter(id=>id.startsWith('westmont')),[]);
  // Westmont Max uses the two-bedroom and the studio, so all three are taken together.
  assert.deepEqual((await free(5,8)).filter(id=>id.startsWith('westmont')),[]);
  for (const query of ['', `?arrival=${day(3)}`, `?arrival=${day(3)}&departure=${day(3)}`, `?arrival=${day(-1)}&departure=${day(2)}`, `?arrival=${day(1)}&departure=${day(92)}`, '?arrival=2026-02-30&departure=2026-03-02'])
    assert.equal((await get('/api/free-rooms'+query))[0].status,400,query);
});
