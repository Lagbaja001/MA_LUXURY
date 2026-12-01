import {copyFile, mkdir, readdir, readFile, rename, writeFile} from 'node:fs/promises';

const out = new URL('./dist/server/',import.meta.url);
const assetFiles = {'index.html':'text/html; charset=utf-8','styles.css':'text/css; charset=utf-8','app.js':'text/javascript; charset=utf-8','pricing.js':'text/javascript; charset=utf-8'};
const assets = Object.fromEntries(await Promise.all(Object.entries(assetFiles).map(async ([file,type])=>['/'+file,[type,await readFile(new URL('./public/'+file,import.meta.url),'utf8')]])));
const previews = new URL('./public/previews/',import.meta.url);
const mediaTypes = {mp4:'video/mp4',jpg:'image/jpeg',webp:'image/webp'};
const media = Object.fromEntries(await Promise.all((await readdir(previews)).filter(file=>Object.hasOwn(mediaTypes,file.split('.').at(-1))).map(async file => {
  const type = mediaTypes[file.split('.').at(-1)];
  return ['/previews/'+file,[type,(await readFile(new URL(file,previews))).toString('base64')]];
})));
const vendor = new URL('./vendor/QRCode/',import.meta.url);
const modules = await Promise.all((await readdir(vendor)).filter(file=>file.endsWith('.js')).map(async file =>
  `${JSON.stringify('./'+file.slice(0,-3))}: (require,module,exports) => {\n${await readFile(new URL(file,vendor),'utf8')}\n}`
));
const code = `export const assets = ${JSON.stringify(assets)};
export const media = ${JSON.stringify(media)};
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
await copyFile(new URL('./worker.mjs',import.meta.url),new URL('index.js',out));
await copyFile(new URL('./rooms.mjs',import.meta.url),new URL('rooms.mjs',out));
await copyFile(new URL('./public/pricing.js',import.meta.url),new URL('pricing.js',out));
