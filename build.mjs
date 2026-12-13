import {access, copyFile, mkdir, readdir, readFile, rename, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {buildPages} from './pages.mjs';

const out = new URL('./dist/server/',import.meta.url);
const assetFiles = {'styles.css':'text/css; charset=utf-8','app.js':'text/javascript; charset=utf-8','pricing.js':'text/javascript; charset=utf-8','booking-phone.js':'text/javascript; charset=utf-8','tracking.js':'text/javascript; charset=utf-8','sw.js':'text/javascript; charset=utf-8','manifest.webmanifest':'application/manifest+json; charset=utf-8'};
const assets = Object.fromEntries(await Promise.all(Object.entries(assetFiles).map(async ([file,type])=>['/'+file,[type,await readFile(new URL('./public/'+file,import.meta.url),'utf8')]])));
assets['/phone-parser.js'] = ['text/javascript; charset=utf-8',
  await readFile(new URL('./node_modules/libphonenumber-js/bundle/libphonenumber-min.js',import.meta.url),'utf8')];
// Stop the deploy if a browser script has a syntax error or imports a file that isn't served.
for (const file of Object.keys(assetFiles).filter(file=>file.endsWith('.js'))) {
  execFileSync(process.execPath,['--check',fileURLToPath(new URL('./public/'+file,import.meta.url))],{stdio:'inherit'});
  for (const [,name] of assets['/'+file][1].matchAll(/(?:^import[^;]*?from\s*|\bimport\(|\bloadScript\(|\bimport\s+)['"]([^'"]+)['"]/gm)) {
    if (name.startsWith('/') && Object.hasOwn(assets,name)) continue;
    if (!name.startsWith('/')) throw new Error(`public/${file} loads ${name}. Scripts must come from this site: put the file in public/lib.`);
    await access(new URL('./public'+name,import.meta.url)).catch(()=>{ throw new Error(`public/${file} loads ${name}, but that file doesn’t exist.`); });
  }
}
const previews = new URL('./public/previews/',import.meta.url);
const mediaTypes = {mp4:'video/mp4',jpg:'image/jpeg',webp:'image/webp',png:'image/png'};
const mediaFiles = [];
for (const entry of await readdir(previews,{withFileTypes:true})) {
  if (entry.isDirectory() && /^\d+$/.test(entry.name)) {             // smaller copies made by tools/media.py
    for (const file of await readdir(new URL(entry.name+'/',previews))) mediaFiles.push(entry.name+'/'+file);
  } else if (entry.isFile()) mediaFiles.push(entry.name);
}
const mediaList = mediaFiles.filter(file=>Object.hasOwn(mediaTypes,file.split('.').at(-1)));
// Photos are cached by browsers for a year under a fingerprint from public/media.json, so it must match the files.
const manifest = JSON.parse(await readFile(new URL('./public/media.json',import.meta.url),'utf8'));
const stale = [];
for (const file of mediaList.filter(file=>!file.includes('/'))) {
  const fingerprint = createHash('sha1').update(await readFile(new URL(file,previews))).digest('hex').slice(0,10);
  if (manifest['/previews/'+file]?.v !== fingerprint) stale.push(file);
}
if (stale.length) throw new Error(`public/media.json is out of date for ${stale.join(', ')}. Run: python3 tools/media.py`);
// Vercel serves these three straight from public/. They are made here, so edit page.html and pages.mjs instead.
// Each script and style is asked for under a fingerprint of its contents, so browsers can keep it until it changes.
const fingerprints = {'/media.json':JSON.stringify(manifest)};
for (const name of ['/app.js','/styles.css','/pricing.js','/booking-phone.js','/tracking.js']) fingerprints[name] = assets[name][1];
const template = (await readFile(new URL('./page.html',import.meta.url),'utf8')).replace(/(["'])(\/[\w.-]+\.(?:js|css|json))\1(?!:)/g,(match,quote,name)=>
  Object.hasOwn(fingerprints,name) ? `${quote}${name}?v=${createHash('sha1').update(fingerprints[name]).digest('hex').slice(0,10)}${quote}` : match);
const {pages, shell, robots, sitemap} = buildPages(template,manifest);
for (const [file,type,text] of [['index.html','text/html',pages['/']],['robots.txt','text/plain',robots],['sitemap.xml','application/xml',sitemap]]) {
  await writeFile(new URL('./public/'+file,import.meta.url),text);
  if (file!=='index.html') assets['/'+file] = [type+'; charset=utf-8',text];
}
assets['/offline.html'] = ['text/html; charset=utf-8',shell];
assets['/media.json'] = ['application/json; charset=utf-8', JSON.stringify(manifest)];
// Only the list of media goes in the server bundle; the bytes (needed only where the server itself serves
// media, e.g. local development) live in media-data.mjs, which is loaded on first use.
// App icons (public/icons) are served the same way, under /icons/.
const iconFiles = (await readdir(new URL('./public/icons/',import.meta.url))).filter(file=>file.endsWith('.png')).map(file=>'/icons/'+file);
const mediaPaths = [...mediaList.map(file=>'/previews/'+file), ...iconFiles];
const mediaIndex = Object.fromEntries(mediaPaths.map(file=>[file, mediaTypes[file.split('.').at(-1)]]));
const mediaData = Object.fromEntries(await Promise.all(mediaPaths.map(async file=>[file,(await readFile(new URL('./public'+file,import.meta.url))).toString('base64')])));
const vendor = new URL('./vendor/QRCode/',import.meta.url);
const modules = await Promise.all((await readdir(vendor)).filter(file=>file.endsWith('.js')).map(async file =>
  `${JSON.stringify('./'+file.slice(0,-3))}: (require,module,exports) => {\n${await readFile(new URL(file,vendor),'utf8')}\n}`
));
const houseRulesFile = 'MA_Luxury_Guest_House_Rules.pdf';
const houseRules = {filename:houseRulesFile, content:(await readFile(new URL('./email/'+houseRulesFile,import.meta.url))).toString('base64')};
const code = `export const houseRules = ${JSON.stringify(houseRules)};
export const assets = ${JSON.stringify(assets)};
export const pages = ${JSON.stringify(pages)};
export const shell = ${JSON.stringify(shell)};
export const media = ${JSON.stringify(mediaIndex)};
const modules = {${modules.join(',\n')}};
const cache = {};
function require(name) {
  if (!cache[name]) {
    const module = cache[name] = {exports:{}};
    modules[name](require,module,module.exports);
  }
  return cache[name].exports;
}
export function qrMatrix(link) {
  const QRCode = require('./index');
  const qr = new QRCode(-1, require('./QRErrorCorrectLevel').M);
  qr.addData(link);
  qr.make();
  return qr.modules;
}
`;
await mkdir(out,{recursive:true});
const stagedAssets = new URL(`assets-${process.pid}.tmp`,out);
await writeFile(stagedAssets,code);
await rename(stagedAssets,new URL('assets.mjs',out));
const stagedMedia = new URL(`media-data-${process.pid}.tmp`,out);
await writeFile(stagedMedia,`export const mediaData = ${JSON.stringify(mediaData)};\n`);
await rename(stagedMedia,new URL('media-data.mjs',out));
await copyFile(new URL('./worker.mjs',import.meta.url),new URL('index.js',out));
await copyFile(new URL('./rooms.mjs',import.meta.url),new URL('rooms.mjs',out));
await copyFile(new URL('./business.mjs',import.meta.url),new URL('business.mjs',out));
await copyFile(new URL('./whatsapp.mjs',import.meta.url),new URL('whatsapp.mjs',out));
await copyFile(new URL('./public/pricing.js',import.meta.url),new URL('pricing.js',out));
await copyFile(new URL('./public/booking-phone.js',import.meta.url),new URL('booking-phone.js',out));
await copyFile(new URL('./booking-workbook.mjs',import.meta.url),new URL('booking-workbook.mjs',out));
await copyFile(new URL('./booking-history.mjs',import.meta.url),new URL('booking-history.mjs',out));
await copyFile(new URL('./records-workbook.mjs',import.meta.url),new URL('records-workbook.mjs',out));
await copyFile(new URL('./spending.mjs',import.meta.url),new URL('spending.mjs',out));
await copyFile(new URL('./google-booking-sheet.mjs',import.meta.url),new URL('google-booking-sheet.mjs',out));
await copyFile(new URL('./bachs-payout-preview.mjs',import.meta.url),new URL('bachs-payout-preview.mjs',out));
await copyFile(new URL('./bachs-payout-split.mjs',import.meta.url),new URL('bachs-payout-split.mjs',out));
await copyFile(new URL('./front-desk.mjs',import.meta.url),new URL('front-desk.mjs',out));
await copyFile(new URL('./operations.mjs',import.meta.url),new URL('operations.mjs',out));
await copyFile(new URL('./membership.mjs',import.meta.url),new URL('membership.mjs',out));
