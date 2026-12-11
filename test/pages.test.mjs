import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
process.env.ME_TEST = '1';
process.env.ME_DATABASE = ':memory:';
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
  for (const path of ['/account', '/owner', '/join', '/stays?type=studio', '/apartment/test-apartment']) {
    const [, html] = await get(path);
    assert.ok(html.includes('page-loading" role') && !html.includes('apartment-card') && !html.includes('rel="canonical"'), path);
  }
});

test('every page carries the address, phone and business details', async () => {
  for (const path of ['/', '/stays', '/account', '/apartment/westmont']) {
    const [, html] = await get(path);
    for (const part of ['11 Asenuga Street', 'tel:+2348161298750', '0816 129 8750', 'https://wa.me/2348161298750', 'mailto:', 'google.com/maps']) assert.ok(html.includes(part), `${part} on ${path}`);
    const data = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    assert.equal(data['@type'], 'LodgingBusiness');
    assert.equal(data.telephone, '+2348161298750');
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
