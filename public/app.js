import {currentOffer, extensionPrice, longStayNote, longStayTiers, nightlyRate, quoteBooking, quoteStay, rateChanges, ratePeriods, regularStay, shiftDate, stayLineDescriptions} from '/pricing.js';
import {bookingWhatsappNumber} from '/booking-phone.js';
import {initTracking} from '/tracking.js';

const main = document.querySelector('main');
const emailHtml = value => esc(value).replace('@','<wbr>@');   // long addresses wrap at the @, not mid-word
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const path = location.pathname.replace(/\/$/,'') || '/';
const params = new URLSearchParams(location.search);
let apartmentTypes, rooms, legacyRooms, today, user;
const roomFor = id => rooms.find(room => room.id === id) ?? legacyRooms.find(room => room.id === id);
const roomName = id => id==='property-surroundings' ? 'Property surroundings' : roomFor(id)?.name ?? id;
const typeLabel = id => apartmentTypes.find(type => type.id === id)?.label ?? id;
async function api(path,data) {
  // page.html may have asked for this already. Each early answer is used once, so a refresh always asks again.
  const early = data===undefined && window.early?.[path];
  if (early) delete window.early[path];
  else if (data!==undefined) window.early = {};
  const result = await (early || fetch('/api/'+path, data === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}));
  const body = await result.json();
  if (!result.ok) throw Object.assign(new Error(body.error),{blocked:body.blocked});
  return body;
}
function wire(id, handler) {
  const form = document.getElementById(id);
  if (!form) return;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit],button:not([type])');
    const note = form.querySelector('.notice');
    button.disabled = true;
    note.removeAttribute('data-error');
    note.textContent = '';
    try {
      await handler(Object.fromEntries(new FormData(form)), note);
    } catch (error) {
      note.setAttribute('data-error','');
      note.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}
const note = '<p class="notice" role="status" aria-live="polite"></p>';
const input = (label,name,type='text',extra='') => `<label>${label}<input name="${name}" type="${type}" required ${extra}></label>`;
const form = (id,content,action) => `<form id="${id}" class="form">${content}<button>${action}</button>${note}</form>`;
// Every password field gets a Show/Hide button, wherever it is rendered.
const eyeOpen = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const eyeShut = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18M10.6 5.6A9.6 9.6 0 0112 5.5c6 0 9.5 6.5 9.5 6.5a16.6 16.6 0 01-3 3.7M6.6 6.7C4 8.4 2.5 12 2.5 12S6 18.5 12 18.5c1.8 0 3.4-.6 4.7-1.4M9.9 9.9a3 3 0 004.2 4.2"/></svg>';
function addPasswordToggles() {
  for (const field of document.querySelectorAll('input[type=password]:not([data-toggle])')) {
    field.dataset.toggle = '';
    const wrap = document.createElement('span');
    wrap.className = 'password-field';
    field.replaceWith(wrap);
    const toggle = document.createElement('button');
    toggle.type = 'button'; toggle.className = 'password-toggle';
    const show = visible => {
      field.type = visible ? 'text' : 'password';
      toggle.setAttribute('aria-pressed', String(visible));
      toggle.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
      toggle.innerHTML = `${visible ? eyeShut : eyeOpen}<span aria-hidden="true">${visible ? 'Hide' : 'Show'}</span>`;
    };
    toggle.addEventListener('click', () => { show(field.type === 'password'); field.focus({preventScroll:true}); });
    field.form?.addEventListener('submit', () => show(false));   // password managers save it as a password
    show(false);
    wrap.append(field, toggle);
  }
}
new MutationObserver(addPasswordToggles).observe(main, {childList:true, subtree:true});
// Dashboard tabs on phones: bring the current page's tab into view and fade only the side with more tabs.
function syncAppNav() {
  const nav = main.querySelector('.app-nav');
  if (!nav || nav.dataset.ready) return;
  nav.dataset.ready = 'yes';
  const update = () => {
    nav.dataset.atStart = nav.scrollLeft <= 2 ? 'yes' : 'no';
    nav.dataset.atEnd = nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 2 ? 'yes' : 'no';
  };
  const current = nav.querySelector('[aria-current="page"]');
  if (current && nav.scrollWidth > nav.clientWidth) {
    const box = nav.getBoundingClientRect(), tab = current.getBoundingClientRect();
    nav.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2;
  }
  update();
  nav.addEventListener('scroll', update, {passive:true});
}
new MutationObserver(syncAppNav).observe(main, {childList:true});
const options = (partnerRooms=[]) => [...rooms.filter(room=>!room.partner),...partnerRooms].map(r => `<option value="${r.id}">${esc(r.name)} · ${esc(typeLabel(r.type))}</option>`).join('');
/* ── Photos: responsive sizes cached by fingerprint ──
   /media.json (made by tools/media.py) lists each photo's fingerprint, dimensions, and available sizes. */
let mediaInfo = {};
const mediaUrl = path => mediaInfo[path]?.v ? `${path}?v=${mediaInfo[path].v}` : path;
const sizedUrl = (path, width) => `/previews/${width}/${path.split('/').pop().replace(/\.\w+$/,'.webp')}?v=${mediaInfo[path].v}`;
const srcsetFor = path => {
  const info = mediaInfo[path];
  return info?.sizes?.length ? [...info.sizes.map(width=>`${sizedUrl(path,width)} ${width}w`), `${mediaUrl(path)} ${info.w}w`].join(', ') : '';
};
const smallUrl = path => mediaInfo[path]?.sizes?.length ? sizedUrl(path, mediaInfo[path].sizes[0]) : mediaUrl(path);
// Use matching full-frame sizes. Solid backdrops keep uncropped margins clear while a photo loads.
function imageAttrs(path, sizes) {
  const srcset = srcsetFor(path);
  const {w,h} = mediaInfo[path] ?? {};
  const dimensions = w && h ? ` width="${w}" height="${h}"` : '';
  return `src="${esc(mediaUrl(path))}"${srcset ? ` srcset="${esc(srcset)}" sizes="${sizes}"` : ''}${dimensions} decoding="async"`;
}
function setImage(img, path, sizes) {
  const srcset = srcsetFor(path);
  if (srcset) { img.sizes = sizes; img.srcset = srcset; } else img.removeAttribute('srcset');
  img.src = mediaUrl(path);
}
const cardSizes = '(max-width: 560px) 72vw, (max-width: 1100px) 46vw, 400px';
const photo = (room, attributes = '', sizes = cardSizes) => room?.photo
  ? `<img ${imageAttrs(room.photo,sizes)} referrerpolicy="no-referrer" alt="${esc(room.scenes?.[0]?.label ? room.name+' — '+room.scenes[0].label : room.name+' interior')}" ${attributes}>`
  : '';
const svg = (body, extra='') => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${body}</svg>`;
const chevron = direction => svg(direction==='left' ? '<path d="M15 18l-6-6 6-6"/>' : '<path d="M9 18l6-6-6-6"/>');
const gridIcon = svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>');
const playIcon = svg('<path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none"/>');
const closeButton = `<form method="dialog"><button class="icon-button" aria-label="Close">${svg('<path d="M6 6l12 12M18 6L6 18"/>')}</button></form>`;
const roomPhotos = room => [room.photo,...(room.gallery ?? [])].filter(Boolean);
const icon = {
  today: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>'),
  calendar: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>'),
  clean: svg('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M18.5 15.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>'),
  report: svg('<path d="M5 21V4.5h11l-1.5 4 1.5 4H5"/>'),
  money: svg('<rect x="2.5" y="6" width="19" height="12.5" rx="2.5"/><circle cx="12" cy="12.25" r="2.75"/><path d="M6 9.5v.01M18 15v.01"/>'),
  shield: svg('<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.3-7.5 9.5-4.3-1.2-7.5-4.9-7.5-9.5V6z"/><path d="M9 12l2 2 4-4"/>'),
  key: svg('<circle cx="8" cy="15" r="4.5"/><path d="M11.2 11.8L20 3M16.5 6.5l2.5 2.5M14 9l2 2"/>'),
  receipt: svg('<path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
  admin: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="10" r="2.75"/><path d="M6.8 18.4c.9-2.2 2.8-3.4 5.2-3.4s4.3 1.2 5.2 3.4"/>'),
  people: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 010 6.4M18.2 14.8c1.8.7 3 2.4 3.3 5.2"/>'),
  home: svg('<path d="M3.5 11L12 4l8.5 7M6 9.2V20h12V9.2M10 20v-5.5h4V20"/>'),
  building: svg('<path d="M4 21V5.5L13 3v18M13 9h7v12M2.5 21h19M7.5 8h2M7.5 12h2M7.5 16h2M16.5 13h.01M16.5 17h.01"/>'),
  out: svg('<path d="M15 4h3.5A1.5 1.5 0 0120 5.5v13a1.5 1.5 0 01-1.5 1.5H15M10 16l4-4-4-4M14 12H4"/>'),
  download: svg('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  share: svg('<path d="M12 15V4M8 8l4-4 4 4M7 11H6a1.5 1.5 0 00-1.5 1.5v6A1.5 1.5 0 006 20h12a1.5 1.5 0 001.5-1.5v-6A1.5 1.5 0 0018 11h-1"/>'),
  site: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 014 18.5v-11A1.5 1.5 0 015.5 6H10"/>'),
  arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>'),
  in: svg('<path d="M10 4H5.5A1.5 1.5 0 004 5.5v13A1.5 1.5 0 005.5 20H10M14 8l4 4-4 4M18 12H8"/>'),
  book: svg('<path d="M5 4.5A1.5 1.5 0 016.5 3H19v15H6.5A1.5 1.5 0 005 19.5zM5 19.5A1.5 1.5 0 006.5 21H19v-3M9 7.5h6M9 11h4"/>'),
  bell: svg('<path d="M6 16.5V11a6 6 0 1112 0v5.5l1.5 2h-15zM10 21h4"/>'),
  tag: svg('<path d="M3.5 12.2V5A1.5 1.5 0 015 3.5h7.2l8.3 8.3a1.5 1.5 0 010 2.1l-6.6 6.6a1.5 1.5 0 01-2.1 0z"/><path d="M8 8v.01"/>'),
  chart: svg('<path d="M4 20.5h16M6.5 17v-5M12 17V5M17.5 17V9"/>'),
  ban: svg('<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>'),
  qr: svg('<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2"/>')
};

/* ── App shell: owner and staff consoles ── */
function toast(message, error=false) {
  if (!message) return;
  let region = document.getElementById('toasts');
  if (!region) {
    region = document.createElement('div');
    region.id = 'toasts';
    region.className = 'toasts';
    region.setAttribute('role','status');
    region.setAttribute('aria-live','polite');
    document.body.append(region);
  }
  const item = document.createElement('p');
  item.className = 'toast';
  if (error) item.dataset.error = '';
  item.innerHTML = (error ? '' : icon.check)+`<span>${esc(message)}</span>`;
  region.append(item);
  setTimeout(()=>{ item.dataset.leaving=''; setTimeout(()=>item.remove(),260); }, error ? 6000 : 3800);
}
const ownerNav = [
  ['Operations',[['/owner','Today',icon.today],['/owner/bookings','Reservations',icon.calendar],['/stays','Apartments',icon.home],['/owner/rooms','Rooms',icon.key],['/owner/housekeeping','Cleaning',icon.clean],['/owner/requests','Requests',icon.bell],['/owner/reports','Reports',icon.report],['/owner/log','Log book',icon.book]]],
  ['Money',[['/owner/finance','Finances',icon.money],['/owner/spending','Spending',icon.receipt],['/owner/invoice','Invoice maker',icon.report],['/owner/prices','Prices',icon.tag],['/owner/occupancy','Occupancy',icon.chart],['/owner/caution-fees','Caution fees',icon.shield]]],
  ['People',[['/owner/admins','Admins',icon.admin],['/owner/staff','Staff',icon.people],['/owner/blocked','Blocked guests',icon.ban],['/owner/partners','Partners',icon.building]]]
];
const staffNav = () => [
  ...(isManager() ? [['Front desk',[['/staff/new-booking','New booking',icon.calendar],['/stays','Apartments',icon.home],['/staff/rooms','Rooms',icon.key],['/staff/requests','Requests',icon.bell]]]] : []),
  ['My work',[['/staff','Schedule',icon.clean],['/staff#file-report','Report an issue',icon.report],['/staff#staff-history','My reports',icon.check],['/staff/log','Log book',icon.book]]]
];
const currentNav = href => href===path || (path==='/owner/new-booking' && href==='/owner/bookings');
function appShell({nav, role, title, detail='', actions='', content}) {
  document.body.classList.add('in-app');
  const links = nav.map(([group,items])=>`<div class="nav-group"><p>${group}</p>${items.map(([href,label,glyph])=>
    `<a href="${href}" ${currentNav(href)?'aria-current="page"':''}>${glyph}<span>${label}</span></a>`).join('')}</div>`).join('');
  return `<div class="app">
    <aside class="app-sidebar">
      <div class="app-brand"><a class="brand" href="/${role==='Owner'?'owner':'staff'}" aria-label="MA Luxury ${role.toLowerCase()} home"><span class="monogram" aria-hidden="true">MA</span><span class="brand-name">MA Luxury</span></a><span class="app-role">${role==='Owner' && !user?.main ? 'Admin' : role}</span></div>
      <nav class="app-nav" aria-label="${role} navigation">${links}</nav>
      <div class="app-account">
        <button type="button" class="app-site app-get" data-get-app aria-label="Get the app" title="Get the app">${icon.download}<span>Get the app</span></button>
        <a class="app-site" href="/" target="_blank" rel="noopener">${icon.site}<span>View website</span></a>
        <form id="logout" class="app-logout"><button type="submit" class="app-site" aria-label="Sign out" title="Sign out">${icon.out}<span>Sign out</span></button><p class="notice" hidden></p></form>
        <div class="app-user"><span class="avatar" aria-hidden="true">${esc((user?.name ?? user?.email ?? role)[0].toUpperCase())}</span><span class="app-email" title="${esc(user?.email ?? '')}">${user?.name ? esc(user.name) : emailHtml(user?.email ?? '')}</span></div>
      </div>
    </aside>
    <div class="app-main">
      <header class="app-head"><div><h1>${title}</h1>${detail ? `<p>${detail}</p>` : ''}</div>${actions ? `<div class="app-actions">${actions}</div>` : ''}</header>
      ${content}
    </div>
  </div>`;
}
const ownerShell = (title, content, options={}) => appShell({nav:ownerNav, role:'Owner', title, content, ...options});
const panelHead = (title, extra='') => `<div class="panel-head"><h2>${title}</h2>${extra}</div>`;
const statStrip = items => `<dl class="stats">${items.map(([label,value,hint])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd>${hint?`<small>${esc(hint)}</small>`:''}</div>`).join('')}</dl>`;
const emptyState = (text, action='') => `<div class="empty">${icon.check}<p>${text}</p>${action}</div>`;
const heroSizes = '(max-width: 1100px) 100vw, 1260px';
/* ── Prices: today's price, the old price after a change, and the next change before it happens ── */
const rateDay = iso => dayMonth.format(new Date(iso));
const rateRange = (from,to) => from.slice(0,7)===to.slice(0,7)
  ? `${Number(from.slice(8))}–${rateDay(to)}` : `${rateDay(from)} – ${rateDay(to)}`;
const priceNow = (current, comparison, label='Previous rate') => `${comparison ? `<s class="rate-was"><span class="visually-hidden">${esc(label)} </span>${esc(naira(comparison.rateKobo))}</s> ` : ''}<strong>${comparison ? '<span class="visually-hidden">Current rate </span>' : ''}${esc(naira(current.rateKobo))}</strong> <span>/ night</span>`;
const offerNote = offer => `<small class="rate-note rate-offer">${esc(offer.name)} through ${esc(rateDay(offer.lastNight))}</small>`;
// The price for `day`: today unless a guest has picked a check-in date.
function displayRate(room, day=today) {
  const {current, previous, next} = rateChanges(room,day);
  const offer = currentOffer(room,day);
  // December prices ending is not a price cut, so the December price is not crossed out in January.
  const comparison = offer?.regular ?? (previous?.rateKobo > current?.rateKobo && !previous.december ? previous : null);
  return {current, comparison, previous, next, offer};
}
const upcomingChip = next => next ? `<span class="rate-chip">${icon.calendar}<span>From ${esc(rateDay(next.from))}</span><strong>${esc(naira(next.rateKobo))}</strong></span>` : '';
function listingRate(room, showNext=true, day=today) {
  const {current, comparison, previous, next, offer} = displayRate(room,day);
  if (!current) return '<div class="listing-rate"><span>Rates on request</span></div>';
  return `<div class="listing-rate">
    <p class="rate-now">${priceNow(current,comparison,offer ? 'Price without the offer' : undefined)}</p>
    ${offer ? offerNote(offer) : day!==today ? `<small class="rate-note">${esc(current.label)} on ${esc(rateDay(day))}</small>` : previous && !current.december ? `<small class="rate-note">${esc(current.label)} since ${esc(rateDay(previous.since))}</small>` : ''}
    ${showNext && !offer ? upcomingChip(next) : ''}</div>`;
}
// Frosted label on the card photo, so an upcoming price change is seen before the card is opened.
function priceFlag(room) {
  const {current, next, offer} = displayRate(room);
  if (offer) return '';
  return current && next ? `<span class="price-flag" aria-hidden="true">From ${esc(rateDay(next.from))} · ${esc(naira(next.rateKobo))}</span>` : '';
}
// The next few price periods, for the apartment page.
function rateCalendar(room) {
  const periods = ratePeriods(room,today,400).slice(0,3);
  if (periods.length<2) return '';
  const when = (period,i) => {
    if (i===0) return `Now – ${rateDay(period.to)}`;
    if (i===periods.length-1 && period.to!==period.from) return `From ${dateLabel.format(new Date(period.from))}`;
    return rateRange(period.from,period.to);
  };
  return `<section class="rate-calendar" aria-labelledby="rates-heading"><h3 id="rates-heading">Prices by date</h3>
    <ol>${periods.map((period,i)=>`<li${i===0?' data-now':''}>
      <span class="rate-when">${esc(when(period,i))}</span>
      <strong>${esc(naira(period.rateKobo))}</strong>
      <span class="rate-kind">${period.regularKobo ? esc(period.label) : i===0 ? 'Today’s price' : 'per night'}</span></li>`).join('')}</ol>
    <p class="rate-foot">Prices are per night. A stay across dates is priced night by night.</p></section>`;
}
function stayQuote(room,arrival,departure) {
  const quote = quoteBooking(room,arrival,departure);
  if (!quote) return '<p class="muted">Request a quote for these dates.</p>';
  const caution = room.cautionFeeKobo ?? 0;
  return `<div class="stay-quote">${quote.lines.map(line=>
    `<p><span>${esc(line.label)} · ${nightLabel(line.nights)}</span><span>${esc(naira(line.rateKobo))} / night</span></p>`).join('')}
    ${quote.discountKobo ? `<p class="stay-discount"><span>Long-stay discount (${quote.discountPercent}%)</span><strong>−${esc(naira(quote.discountKobo))}</strong></p>` : ''}
    ${caution ? `<p><span>Refundable caution deposit</span><span>${esc(naira(caution))}</span></p>` : ''}
    <p class="stay-total"><strong>Total to pay</strong><strong>${esc(naira(quote.totalKobo+caution))}</strong></p>
    ${caution ? '<p><small>Fully refundable after checkout if there’s no damage.</small></p>' : ''}</div>`;
}
function bookedQuote(booking) {
  if (!booking.quoted_kobo) return '';
  const fullStay = booking.priced_through===booking.departure;
  return `<p>${fullStay?'Stay total':'Priced nights through '+dateLabel.format(new Date(booking.priced_through))} <strong>${esc(naira(booking.quoted_kobo))}</strong></p>
    ${fullStay?'':'<p class="muted">Additional nights need a quote.</p>'}`;
}
// The price of the whole stay, on the cards shown for chosen dates.
function stayRate(room, stay) {
  const quote = quoteBooking(room,stay.arrival,stay.departure);
  if (!quote) return '<div class="listing-rate"><span>Rates on request</span></div>';
  const deposit = room.cautionFeeKobo ?? 0;
  return `<div class="listing-rate"><p class="rate-now"><strong>${esc(naira(quote.totalKobo+deposit))}</strong> <span>total · ${nightLabel(stay.nights)}</span></p>
    ${deposit ? `<small class="rate-note">${esc(naira(quote.totalKobo))} stay + ${esc(naira(deposit))} refundable deposit</small>` : ''}
    ${quote.discountKobo ? `<small class="rate-note">${quote.discountPercent}% long-stay discount included</small>` : ''}</div>`;
}
const requestedGuests = () => {
  const n=Number(params.get('guests'));
  return Number.isInteger(n) && n>=1 && n<=maximumGuests ? n : 1;
};
const guestParam = () => requestedGuests()>1 ? {guests:String(requestedGuests())} : {};
const listing = (room, eager, heading, order=0, stay=null) => `<article class="apartment-card" data-reveal style="--d:${order%4}">
  <a class="listing-link" href="/apartment/${room.id}${stay ? `?${esc(new URLSearchParams({arrival:stay.arrival,departure:stay.departure,...guestParam()}))}` : ''}">
    <div class="card-image">${photo(room,eager?'':'loading="lazy"') || '<span class="photo-pending">Photo coming soon</span>'}${stay ? '' : priceFlag(room)}</div>
    <div class="listing-caption">
      <${heading}>${esc(room.name)}</${heading}>
      <p>${room.partner ? esc(room.location) : room.capacity ? 'Maximum '+guestLabel(room.capacity) : ''}</p>
      ${stay ? stayRate(room,stay) : listingRate(room,false)}
    </div>
  </a>
</article>`;
async function catalog() {
  const home = path === '/';
  const stay = home ? null : await chosenStay();
  const featured = roomFor('countryside-max');
  const exterior = '/previews/ma-luxury-exterior.webp';
  main.classList.toggle('home',home);
  // The first HTML already shows this page (pages.mjs). Keep what is on screen, so nothing blinks when prices arrive.
  const shownHero = main.querySelector('.home-intro');
  const shownPhotos = new Map([...main.querySelectorAll('.listing-link')].map(link=>[link.getAttribute('href'),link.querySelector('img')]));
  main.innerHTML = (home ? `<section class="frame home-intro" data-chapter="Arrive" data-time="14:00">
    <div class="home-photos">
      <div class="hero-cover"><img ${imageAttrs(exterior,heroSizes)} alt="MA Luxury Apartments exterior at night" fetchpriority="high"></div>
    </div>
    <div class="home-copy">
      <h1 data-reveal="words">${words('Serviced apartments.')}</h1>
      <p data-reveal="blur" style="--d:3">Studios, two-bedroom and three-bedroom stays. Free Wi‑Fi, 55-inch smart TVs with Netflix and YouTube, air conditioning and 24/7 solar power in every apartment.</p>
      <a class="button" href="/stays">Browse apartments</a>
    </div>
    ${featured ? `<a class="hero-property" href="/apartment/countryside-max"><span class="hero-property-title">Countryside Max<small>Three-Bedroom · Maximum ${guestLabel(featured.capacity ?? 6)}</small></span>${chevron('right')}</a>` : ''}
  </section>` : '') + renderCatalog(home,stay) + (home ? howSection() + storySection(featured) + readySection() + stayRail() : '');
  if (shownHero) main.querySelector('.home-intro').replaceWith(shownHero);
  if (shownPhotos.size) {
    for (const link of main.querySelectorAll('.listing-link')) {
      const shown = shownPhotos.get(link.getAttribute('href'));
      if (shown) link.querySelector('img')?.replaceWith(shown);
    }
    main.querySelectorAll('.catalog [data-reveal]').forEach(item=>item.removeAttribute('data-reveal'));   // already on screen: no entrance
  }
  wireDateSearch(stay);
  wireReveals(main);
  if (home) wireStayScroll();
}

/* ── Scroll story: a stay at MA Luxury, from check-in to checkout ── */
const words = text => `<span class="words">${String(text).split(' ').map((word,i)=>`<span class="word"><span style="--w:${i}">${esc(word)}</span></span>`).join(' ')}</span>`;
const storyRooms = [
  {time:'15:00', label:'Living room', text:'A sectional sofa and a wall-mounted TV.', src:'/previews/countryside-living-full.webp'},
  {time:'18:00', label:'Kitchen', text:'Gas hob, oven and microwave.', src:'/previews/countryside-kitchen-full.webp'},
  {time:'22:00', label:'Bedrooms', text:'All three bedrooms share the same layout and each has a workstation.', src:'/previews/countryside-bedroom-one-full.webp'},
  {time:'07:30', label:'Bathroom', text:'Marble-look tiling and a lit vanity mirror.', src:'/previews/countryside-bathroom-vanity-full.webp'}
];
const bookingSteps = [
  ['Pick your dates','Choose check-in and checkout on the calendar.'],
  ['Add guest details','Enter the guest’s name and upload their ID.'],
  ['Confirm your booking','Pay to confirm your reservation.'],
  ['Check-in and checkout','Check-in: 2 p.m. Checkout: 11 a.m.']
];
const readyChecklist = ['Cleaner assigned','Room cleaned','Final room check','Marked ready'];
const keyIcon = '<span class="key-card" aria-hidden="true"><span></span></span>';
const checkIcon = svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>','class="check"');

function howSection() {
  return `<section class="how" data-chapter="Booking" data-time="14:20" aria-labelledby="how-heading">
    <div class="frame">
      <div class="section-head"><h2 id="how-heading" data-reveal="words">${words('Booking process')}</h2>
        <p data-reveal="blur" style="--d:2">Book your stay in four steps.</p></div>
      <ol class="how-track" id="how-track">
        <span class="how-line" aria-hidden="true"><span class="how-fill"></span>${keyIcon}</span>
        ${bookingSteps.map(([title,text],i)=>`<li class="how-step"><span class="how-dot" aria-hidden="true"></span><span class="how-num">0${i+1}</span><h3>${title}</h3><p>${text}</p></li>`).join('')}
      </ol>
    </div>
  </section>`;
}
function storySection(featured) {
  return `<section class="story" id="story" aria-labelledby="story-heading">
    <div class="frame">
      <div class="section-head"><p class="story-kicker" data-reveal>Three-Bedroom · Maximum ${guestLabel(featured?.capacity ?? 6)}</p>
        <h2 id="story-heading" data-reveal="words">${words('Inside Countryside Max.')}</h2></div>
      <div class="story-body">
        <div class="story-steps">${storyRooms.map((room,i)=>`<article class="story-step" data-step="${i}" data-chapter="${room.label}" data-time="${room.time}">
          <figure class="story-figure"><img ${imageAttrs(room.src,'(max-width: 900px) 100vw, 50vw')} alt="${esc(room.label)} in Countryside Max" loading="lazy"></figure>
          <p class="story-time">${room.time}</p><h3>${room.label}</h3><p>${room.text}</p>
          ${i===storyRooms.length-1 ? '<a class="story-link" href="/apartment/countryside-max">View Countryside Max <span aria-hidden="true">→</span></a>' : ''}
        </article>`).join('')}</div>
        <div class="story-stage" aria-hidden="true">
          ${storyRooms.map((room,i)=>`<img ${imageAttrs(room.src,'(max-width: 900px) 100vw, 50vw')} alt="" loading="lazy" data-stage="${i}">`).join('')}
          <span class="osd osd-top"><span class="rec"></span><span id="osd-time">15:00</span></span>
          <span class="osd osd-name">Countryside Max</span>
          <span class="osd osd-room" id="osd-room">Living room</span>
        </div>
      </div>
    </div>
  </section>`;
}
function readySection() {
  return `<section class="ready" id="ready" data-chapter="Checkout" data-time="11:00" aria-labelledby="ready-heading">
    <div class="frame">
      <div class="ready-status"><span id="ready-label">Getting it ready for the next guest</span><span id="ready-percent">0%</span></div>
      <div class="ready-bar" aria-hidden="true"><span id="ready-fill"></span></div>
      <ul class="ready-list">${readyChecklist.map(item=>`<li>${checkIcon}<span>${item}</span></li>`).join('')}</ul>
      <h2 id="ready-heading" class="ready-heading">${words('Ready when you arrive.')}</h2>
      <div class="ready-actions"><a class="button" href="/stays">Browse apartments</a><a class="ready-link" href="/account">My stays</a></div>
    </div>
  </section>`;
}
function stayRail() {
  const hours = Array.from({length:22},(_,i)=>(14+i)%24);
  return `<aside class="stay-rail" aria-hidden="true">
    <div class="rail-ruler" id="rail-ruler">${hours.map((hour,i)=>`<span style="top:${i*48}px">${String(hour).padStart(2,'0')}</span>`).join('')}</div>
    <div class="rail-readout"><span class="rail-day" id="rail-day">Day 1</span><span class="rail-time" id="rail-time">14:00</span><span class="rail-chapter" id="rail-chapter">Arrive</span></div>
  </aside>`;
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function wireReveals(root) {
  const targets = [...root.querySelectorAll('[data-reveal]')];
  if (!targets.length) return;
  if (reducedMotion() || !('IntersectionObserver' in window)) { targets.forEach(el=>el.classList.add('in')); return; }
  document.documentElement.classList.add('motion');
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) entry.target.classList.add('in');
      // Only reset when it leaves through the bottom, i.e. the reader scrolled back up past it.
      else if (entry.boundingClientRect.top > innerHeight*0.5) entry.target.classList.remove('in');
    }
  }, {rootMargin:'0px 0px -10% 0px', threshold:0.12});
  targets.forEach(el=>observer.observe(el));
}

function wireStayScroll() {
  const clamp = (value,min=0,max=1) => Math.min(max,Math.max(min,value));
  const toMinutes = (time,day) => { const [h,m] = time.split(':').map(Number); return day*1440+h*60+m; };
  const anchors = [...main.querySelectorAll('[data-time]')].map((el,i,list)=>{
    // Times after midnight belong to day 2.
    const previous = list.slice(0,i).map(node=>node.dataset.time);
    const day = previous.some(t=>t>el.dataset.time) || el.dataset.chapter==='Checkout' ? 1 : 0;
    return {el, minutes:toMinutes(el.dataset.time,day), chapter:el.dataset.chapter};
  });
  const rail = main.querySelector('.stay-rail');
  const ruler = document.getElementById('rail-ruler');
  const railTime = document.getElementById('rail-time');
  const railDay = document.getElementById('rail-day');
  const railChapter = document.getElementById('rail-chapter');
  const hero = main.querySelector('.home-intro');
  const heroCopy = hero.querySelector('.home-copy');
  const how = document.getElementById('how-track');
  const howSteps = [...how.querySelectorAll('.how-step')];
  const story = document.getElementById('story');
  const steps = [...story.querySelectorAll('.story-step')];
  const stage = story.querySelector('.story-stage');
  const stageImages = [...stage.querySelectorAll('img')];
  const osdTime = document.getElementById('osd-time');
  const osdRoom = document.getElementById('osd-room');
  const ready = document.getElementById('ready');
  const readyFill = document.getElementById('ready-fill');
  const readyPercent = document.getElementById('ready-percent');
  const readyLabel = document.getElementById('ready-label');
  const readyItems = [...ready.querySelectorAll('.ready-list li')];
  const readyHeading = document.getElementById('ready-heading');
  const darkSections = [story, ready];
  const fmt = minutes => `${String(Math.floor(minutes/60)%24).padStart(2,'0')}:${String(Math.round(minutes%60)).padStart(2,'0')}`;
  const still = reducedMotion();
  let activeStep = -1;

  function update() {
    const vh = innerHeight;
    const marker = vh*0.5;
    // ---- reads ----
    // Story rooms anchor at their middle, where the heading sits, so the clock reads 18:00 as "Kitchen" passes.
    const anchorTops = anchors.map(a=>{ const r = a.el.getBoundingClientRect(); return a.el.dataset.step ? r.top+r.height/2 : r.top; });
    const heroRect = hero.getBoundingClientRect();
    const howRect = how.getBoundingClientRect();
    const stepRects = steps.map(step=>step.getBoundingClientRect());
    const readyRect = ready.getBoundingClientRect();
    const darkRects = darkSections.map(section=>section.getBoundingClientRect());

    // ---- clock: interpolate between anchors passing the middle of the screen ----
    let minutes = anchors[0].minutes, chapter = anchors[0].chapter;
    for (let i=0;i<anchors.length;i++) {
      if (anchorTops[i] <= marker) {
        const next = anchors[i+1];
        const span = next ? anchorTops[i+1]-anchorTops[i] : 1;
        const t = next ? clamp((marker-anchorTops[i])/span) : 0;
        minutes = anchors[i].minutes + (next ? (next.minutes-anchors[i].minutes)*t : 0);
        chapter = anchors[i].chapter;
      }
    }
    // ---- writes ----
    railTime.textContent = fmt(minutes);
    railDay.textContent = minutes>=1440 ? 'Day 2' : 'Day 1';
    railChapter.textContent = chapter;
    ruler.style.transform = `translate3d(0,${(-(minutes-840)/60*48).toFixed(1)}px,0)`;
    rail.classList.toggle('on-dark', darkRects.some(r=>r.top<marker && r.bottom>marker));

    if (!still) {
      const heroProgress = clamp(-heroRect.top/(heroRect.height*0.9));
      heroCopy.style.transform = `translate3d(0,${(-heroProgress*70).toFixed(1)}px,0)`;
      heroCopy.style.opacity = (1-heroProgress*1.25).toFixed(3);
    }

    const howProgress = clamp((vh*0.72-howRect.top)/(howRect.height+vh*0.12));
    how.style.setProperty('--p',howProgress.toFixed(4));
    howSteps.forEach((step,i)=>step.classList.toggle('passed', howProgress >= i/howSteps.length+0.02));

    let current = 0;
    stepRects.forEach((rect,i)=>{ if (rect.top < marker) current = i; });
    if (current!==activeStep) {
      activeStep = current;
      stageImages.forEach((img,i)=>img.classList.toggle('on',i===current));
      steps.forEach((step,i)=>step.classList.toggle('active',i===current));
      osdRoom.textContent = storyRooms[current].label;
    }
    osdTime.textContent = fmt(minutes);

    const atBottom = scrollY+vh >= document.documentElement.scrollHeight-4;
    const readyProgress = atBottom ? 1 : clamp((vh*0.9-readyRect.top)/(vh*0.45));
    readyFill.style.transform = `scaleX(${readyProgress.toFixed(4)})`;
    readyPercent.textContent = Math.round(readyProgress*100)+'%';
    readyItems.forEach((item,i)=>item.classList.toggle('done', readyProgress >= (i+1)/readyItems.length-0.03));
    const done = readyProgress>=0.995;
    readyLabel.textContent = done ? 'Ready for the next guest' : 'Getting it ready for the next guest';
    readyHeading.classList.toggle('in', done || still);
  }
  let queued = false;
  const schedule = () => { if (!queued) { queued = true; requestAnimationFrame(()=>{ queued = false; update(); }); } };
  addEventListener('scroll',schedule,{passive:true});
  addEventListener('resize',schedule);
  update();
}
/* ── Find free apartments: /stays?arrival=…&departure=… shows only what can be booked for those dates ── */
async function chosenStay() {
  if (!params.has('arrival') && !params.has('departure')) return null;
  const arrival = params.get('arrival') ?? '', departure = params.get('departure') ?? '';
  try {
    const {free} = await api('free-rooms?'+new URLSearchParams({arrival,departure}));
    return {arrival, departure, nights:(Date.parse(departure)-Date.parse(arrival))/dayMs, free:new Set(free)};
  } catch (error) {
    return {problem:error instanceof TypeError ? 'We couldn’t check these dates. Check your connection and try again.' : error.message};
  }
}
// Same form as dateSearch in pages.mjs.
function dateSearch(stay, type) {
  const usable = value => validDate(value) && value>=today;
  const arrival = stay?.arrival ?? (usable(params.get('arrival')) ? params.get('arrival') : today);
  const departure = stay?.departure ?? addDays(arrival,1);
  return `<form class="find-dates" id="find-dates" action="/stays" aria-label="Find free apartments">
      <label>Check-in<input type="date" name="arrival" required min="${today}" value="${arrival}"></label><label>Checkout<input type="date" name="departure" required min="${addDays(arrival,1)}" max="${addDays(arrival,90)}" value="${departure}"></label>${requestedGuests()>1 ? `<input type="hidden" name="guests" value="${requestedGuests()}">` : ''}${type ? `<input type="hidden" name="type" value="${type}">` : ''}<button type="submit">Check availability</button>
    </form>`;
}
function wireDateSearch(stay) {
  const form = document.getElementById('find-dates');
  if (!form) return;
  const {arrival, departure} = form.elements;
  // Checkout is always after check-in, so moving check-in moves checkout with it when needed.
  arrival.addEventListener('change',()=>{
    if (!validDate(arrival.value)) return;
    departure.min = addDays(arrival.value,1);
    departure.max = addDays(arrival.value,90);
    if (!validDate(departure.value) || departure.value<departure.min || departure.value>departure.max) departure.value = departure.min;
  });
  if (stay) {
    const notice = document.createElement('p');
    notice.className='notice';
    notice.setAttribute('role','status');
    notice.textContent='Dates changed. Check availability again for updated prices and layouts.';
    form.after(notice);
    const changed = () => {
      const dirty = arrival.value!==stay.arrival || departure.value!==stay.departure;
      notice.hidden = !dirty;
      for (const el of main.querySelectorAll('.search-result,.apartment-category,.category-nav')) el.hidden=dirty;
    };
    form.addEventListener('input',changed);
    form.addEventListener('change',changed);
    window.addEventListener('pageshow',changed);
    changed();
  }
  if (location.hash==='#find-dates') arrival.focus();
}
function searchResult(stay, rooms, type) {
  if (!stay) return '';
  const everything = `<a href="/stays${type ? '?type='+type : ''}">Clear dates</a>`;
  if (stay.problem) return `<p class="notice" role="alert" data-error>${esc(stay.problem)}</p>`;
  const when = `${esc(dateLabel.format(new Date(stay.arrival)))} – ${esc(dateLabel.format(new Date(stay.departure)))}`;
  const kind = type ? typeLabel(type).toLowerCase()+(type==='studio' ? '' : ' apartment') : 'apartment';
  if (!rooms.length) {
    const call = document.querySelector('.footer-contact a[href^="tel:"]');
    return `<div class="search-result" role="status"><p><strong>No ${kind}s are free for ${when}.</strong> Try other dates${type ? `, <a href="/stays?arrival=${stay.arrival}&amp;departure=${stay.departure}">see all apartments</a>` : ''}${call ? ` or call or WhatsApp <a href="${esc(call.href)}">${esc(call.textContent)}</a>` : ''}.</p>${everything}</div>`;
  }
  const linked = rooms.some(room=>room.resources?.length>1 && rooms.some(other=>
    other!==room && other.resources?.some(id=>room.resources.includes(id))));
  const layout = type ? kind : 'layout';
  return `<div class="search-result" role="status"><p><strong>${rooms.length} ${layout}${rooms.length===1 ? '' : 's'} available</strong> for ${when} (${nightLabel(stay.nights)}).${linked?' Each Max with a connecting studio uses both the two-bedroom and studio shown separately.':''}</p>${everything}</div>`;
}
function renderCatalog(home, search=null) {
  const stay = search?.free ? search : null;
  const selected = apartmentTypes.some(type => type.id === params.get('type')) ? params.get('type') : '';
  const tabs = [{id:'',label:'All'},...apartmentTypes];
  const filter = type => { const query = new URLSearchParams({...(type ? {type} : {}),...(stay ? {arrival:stay.arrival,departure:stay.departure,...guestParam()} : {})}).toString(); return '/stays'+(query ? '?'+esc(query) : ''); };
  const heading = home ? 'h2' : 'h1';
  const categoryHeading = home ? 'h3' : 'h2';
  const listingHeading = selected ? 'h2' : home ? 'h4' : 'h3';
  const selectedLabel = selected ? typeLabel(selected) : 'Apartments';
  const standardRate = room => room.rates?.standard?.at(-1)?.rate ?? Infinity;
  const listed = rooms.filter(room=>!room.unlisted && (!stay || stay.free.has(room.id))).sort((left,right)=>
    standardRate(left)-standardRate(right) || left.name.localeCompare(right.name));
  const count = type => listed.filter(room => !type || room.type === type).length;
  return `<section id="apartments" class="frame catalog${selected ? ' filtered' : ''}" data-chapter="Apartments" data-time="14:10">
    <div class="catalog-heading"><${heading} data-reveal="words">${words(selectedLabel)}</${heading}>
    <nav class="category-nav" aria-label="Apartment types">${tabs.map(type=>`<a href="${filter(type.id)}" ${selected===type.id?'aria-current="true"':''}>${esc(type.label)}<span class="count">${count(type.id)}</span></a>`).join('')}</nav></div>
    ${dateSearch(stay,selected)}
    ${searchResult(search,listed.filter(room => !selected || room.type === selected),selected)}
    ${apartmentTypes.filter(type => (!selected || type.id === selected) && (!stay || count(type.id))).map((type,index) => `<section class="apartment-category" ${selected ? `aria-label="${esc(type.label)}"` : `aria-labelledby="category-${type.id}"`}>
      ${selected ? '' : `<${categoryHeading} id="category-${type.id}" data-reveal>${esc(type.label)}</${categoryHeading}>`}
      <div class="apartment-grid">${listed.filter(room => room.type === type.id).map((room,i)=>listing(room,!home && index===0 && i<2,listingHeading,i,stay)).join('')}</div>
    </section>`).join('')}
  </section>`;
}
function signInLink(label='Sign in') { return `<a class="button" href="/account?next=${encodeURIComponent(path)}">${label}</a>`; }
/* ── Apartment walk-through ── */
const scenesFor = room => room.scenes?.length ? room.scenes : room.photo ? [{label:'Inside',src:room.photo}] : [];
function walkStory(room, scenes, book) {
  const stageSizes = '(max-width: 1340px) 50vw, 650px';
  const mobileSizes = '(max-width: 560px) calc(100vw - 32px), calc(100vw - 48px)';
  const alt = scene => esc(room.name+' — '+scene.label);
  return `<div class="story-body">
    ${scenes.length>1 ? `<nav class="walk-rail" aria-label="Walkthrough rooms">
      ${scenes.map((scene,i) => `<button type="button" aria-label="Show ${esc(scene.label)}"${i===0?' aria-current="step"':''}>${i+1}</button>`).join('')}
    </nav>` : ''}
    <div class="story-steps">
      ${scenes.map((scene,i) => `<article class="story-step${i===0?' active':''}"${i===scenes.length-1 && i>0?' id="walk-last"':''}>
        <figure class="story-figure"><img ${imageAttrs(scene.src,mobileSizes)} alt="${alt(scene.views?.[0] ?? scene)}" loading="lazy"></figure>
        <h2>${esc(scene.label)}</h2>
        ${scene.text ? `<p>${esc(scene.text)}</p>` : ''}
        ${scene.views?.length>1 ? `<div class="walk-views" role="group" aria-label="${esc(scene.label)} photos">
          ${scene.views.map((view,index) => `<button type="button" aria-pressed="${index===0}">
            <img src="${esc(smallUrl(view.src))}" alt="" loading="lazy"><span>${esc(view.label)}</span>
          </button>`).join('')}
        </div>` : ''}
        ${i===scenes.length-1 && i>0 ? book('Book this apartment') : ''}
      </article>`).join('')}
    </div>
    <div class="story-stage">
      ${scenes.map((scene,i) => `<img class="${i===0?'on':''}" ${imageAttrs(scene.src,stageSizes)} alt="${alt(scene.views?.[0] ?? scene)}" loading="lazy"${i>0?' aria-hidden="true"':''}>`).join('')}
      <div class="walk-photo-caption" aria-hidden="true">
        ${scenes.length>1 ? `<span id="walk-count" class="osd osd-top"><span>1</span> / ${scenes.length}</span>` : ''}
        <span class="osd osd-name">${esc(room.name)}</span>
      </div>
    </div>
  </div>`;
}
function mediaDialogs(room) {
  const name = esc(room.name);
  const photos = roomPhotos(room);
  return `${photos.length>1 ? `<dialog id="property-gallery" class="property-dialog" aria-labelledby="gallery-heading">
      <div class="dialog-bar"><h2 id="gallery-heading">${name}</h2><span id="photo-count" aria-live="polite"></span>${closeButton}</div>
      <div class="gallery-stage"><img id="gallery-image" class="gallery-image" alt="">
        <button type="button" class="icon-button gallery-nav" id="previous-photo" aria-label="Previous photo">${chevron('left')}</button>
        <button type="button" class="icon-button gallery-nav" id="next-photo" aria-label="Next photo">${chevron('right')}</button></div>
      <div class="gallery-thumbs">${photos.map((src,index) => `<button type="button" class="gallery-thumb" data-photo="${index}" aria-label="View photo ${index+1}"><img src="${esc(smallUrl(src))}" alt="" loading="lazy" decoding="async"></button>`).join('')}</div>
    </dialog>` : ''}
    ${room.video ? `<dialog id="property-tour" class="property-dialog" aria-labelledby="tour-heading">
      <div class="dialog-bar"><h2 id="tour-heading">${name} video</h2>${closeButton}</div>
      <video id="tour-video" class="tour-video" src="${esc(mediaUrl(room.video))}" poster="${esc(room.photo ? smallUrl(room.photo) : '')}" controls playsinline muted preload="none" aria-label="${name} silent video"></video>
    </dialog>` : ''}`;
}
function wireMediaDialogs(room) {
  const photos = roomPhotos(room);
  const dialog = document.getElementById('property-gallery');
  if (dialog) {
    const image = document.getElementById('gallery-image');
    const count = document.getElementById('photo-count');
    const thumbs = [...dialog.querySelectorAll('[data-photo]')];
    let index = 0;
    const show = next => {
      index = (next+photos.length)%photos.length;
      setImage(image, photos[index], '(max-width: 1100px) 100vw, 1100px');
      image.alt = `${room.name} photo ${index+1}`;
      count.textContent = `${index+1} of ${photos.length}`;
      thumbs.forEach((item,i)=>item.setAttribute('aria-current',String(i===index)));
      thumbs[index]?.scrollIntoView({block:'nearest',inline:'nearest'});
    };
    for (const button of main.querySelectorAll('[data-open-photo]')) button.addEventListener('click',()=>{ show(Number(button.dataset.openPhoto)); dialog.showModal(); });
    thumbs.forEach((button,i)=>button.addEventListener('click',()=>show(i)));
    document.getElementById('previous-photo').onclick=()=>show(index-1);
    document.getElementById('next-photo').onclick=()=>show(index+1);
    dialog.addEventListener('keydown',event=>{
      if (event.key!=='ArrowLeft' && event.key!=='ArrowRight') return;
      event.preventDefault();
      show(index+(event.key==='ArrowRight'?1:-1));
    });
  }
  const tour = document.getElementById('property-tour');
  if (tour) {
    const video = document.getElementById('tour-video');
    for (const button of main.querySelectorAll('[data-open-tour]')) button.onclick=()=>{ tour.showModal(); video.play().catch(()=>{}); };
    tour.addEventListener('close',()=>video.pause());
  }
}
function wireWalk(room, scenes) {
  const walk = main.querySelector('.walk');
  const steps = [...walk.querySelectorAll('.story-step')];
  const photos = [...walk.querySelectorAll('.story-stage img')];
  const count = walk.querySelector('#walk-count span');
  const stops = [...walk.querySelectorAll('.walk-rail button')];
  const desktop = matchMedia('(min-width: 901px)');
  let frame = 0;
  let active = 0;

  const update = () => {
    frame = 0;
    if (!desktop.matches) return;
    const marker = innerHeight * .5;
    let next = 0;
    for (let i=1; i<steps.length; i++) {
      if (steps[i].getBoundingClientRect().top >= marker) break;
      next = i;
    }
    if (next===active) return;
    steps[active].classList.remove('active');
    photos[active].classList.remove('on');
    photos[active].setAttribute('aria-hidden','true');
    steps[next].classList.add('active');
    photos[next].classList.add('on');
    photos[next].removeAttribute('aria-hidden');
    stops[active].removeAttribute('aria-current');
    stops[next].setAttribute('aria-current','step');
    count.textContent = next+1;
    active = next;
  };

  stops.forEach((button,i) => { button.onclick = () => steps[i].scrollIntoView({block:'start'}); });
  steps.forEach((step,i) => {
    const buttons = [...step.querySelectorAll('.walk-views button')];
    if (!buttons.length) return;
    const images = [step.querySelector('.story-figure img'),photos[i]];
    const sizes = images.map(img=>img.sizes);
    buttons.forEach((button,index) => {
      button.onclick = () => {
        const view = scenes[i].views[index];
        buttons.forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
        images.forEach((img,j) => {
          setImage(img,view.src,sizes[j]);
          img.alt = room.name+' — '+view.label;
        });
      };
    });
  });
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  addEventListener('scroll',schedule,{passive:true});
  addEventListener('resize',schedule);
  update();
}
const dayMs = 86400000;
const dateLabel = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const fullDateLabel = new Intl.DateTimeFormat('en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
const monthLabel = new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'});
const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;
const monthStart = value => new Date(value.slice(0,7)+'-01');
const shiftMonth = (month, offset) => {
  const copy = new Date(month);
  copy.setUTCMonth(copy.getUTCMonth()+offset);
  return copy;
};

function dateControls(showTimes = false) {
  return `<div class="reservation-dates" role="group" aria-label="Stay dates">
    ${[['arrival','Check-in','From 2 p.m.'],['departure','Checkout','11 a.m.']].map(([part,label,time])=>
      `<button type="button" data-date-part="${part}" aria-controls="calendar-months" aria-pressed="${part==='arrival'}" disabled>
        <span class="date-name">${label}</span><strong>Select a date</strong>${showTimes ? `<small>${time}</small>` : ''}
      </button>`).join('')}
  </div>`;
}
function availabilitySection() {
  return `<section class="availability" id="dates" aria-labelledby="availability-heading">
    <h2 id="availability-heading">Availability</h2>
    <p id="date-instructions" aria-live="polite">Loading available dates…</p>
    <div class="calendar-date-controls" hidden>${dateControls()}</div>
    <div id="calendar-body" hidden>
      <div class="calendar-nav"><button type="button" class="icon-button" id="previous-month" aria-label="Previous month">${chevron('left')}</button><button type="button" class="icon-button" id="next-month" aria-label="Next month">${chevron('right')}</button></div>
      <div id="calendar-months" class="calendar-months"></div>
      <div class="calendar-footer"><p><span class="calendar-swatch" aria-hidden="true"></span> Booked</p><button type="button" class="text-button" id="clear-dates" disabled>Clear dates</button></div>
    </div>
    <button type="button" id="retry-availability" class="outline" hidden>Retry</button>
  </section>`;
}

const documentLabels = {nin:'NIN slip or card',passport:'Passport',drivers_license:'Driver’s licence'};
const maximumGuests = 12;
const nightLabel = count => `${count} ${count===1?'night':'nights'}`;
const guestLabel = count => `${count} ${count===1?'guest':'guests'}`;
/* ── NIN check: read the number printed on the uploaded NIN slip or card (in the browser, nothing is sent
   anywhere) and compare it with the NIN the guest typed, so a typo is caught before the booking is made. ── */
const ninGroups = digits => digits.replace(/^(\d{4})(\d{3})(\d{4})$/,'$1 $2 $3');
function ninNumbersIn(text) {
  // NINs are 11 digits, often printed in groups ("1234 567 8901"). Fix the usual misreads inside numbers first.
  let fixed = text;
  for (let pass=0; pass<2; pass++) fixed = fixed.replace(/(\d ?)[Oo](?= ?\d)/g,(_,before)=>before+'0').replace(/(\d ?)[Il|](?= ?\d)/g,(_,before)=>before+'1');
  const found = (fixed.match(/\d[\d \-]{9,16}\d/g) ?? []).map(run=>run.replace(/\D/g,'')).filter(run=>run.length===11);
  return [...new Set(found)];
}
async function idImage(file) {
  if (file.type==='application/pdf') {
    await loadScript('/lib/pdfjs-3.11.174/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = '/lib/pdfjs-3.11.174/pdf.worker.min.js';
    const doc = await window.pdfjsLib.getDocument({data:await file.arrayBuffer(),isEvalSupported:false}).promise;
    const page = await doc.getPage(1);
    // A downloaded NIN slip usually has its text built in: no need to read the picture.
    const text = (await page.getTextContent()).items.map(item=>item.str).join(' ');
    if (ninNumbersIn(text).length) return {text};
    const view = page.getViewport({scale:2.5});
    const canvas = Object.assign(document.createElement('canvas'),{width:view.width,height:view.height});
    await page.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
    return {image:canvas};
  }
  // Photos: upright (phones store the rotation separately) and no bigger than reading needs.
  const bitmap = await createImageBitmap(file,{imageOrientation:'from-image'});
  const scale = Math.min(1, 2400/Math.max(bitmap.width,bitmap.height));
  const canvas = Object.assign(document.createElement('canvas'),{width:Math.round(bitmap.width*scale),height:Math.round(bitmap.height*scale)});
  canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
  return {image:canvas};
}
const ninReads = new WeakMap();
function readNin(file) {
  if (!ninReads.has(file)) ninReads.set(file,(async()=>{
    const source = await idImage(file);
    if (source.text) return ninNumbersIn(source.text);
    const library = location.origin+'/lib/tesseract-5.1.1';   // everything it needs comes from this site
    await loadScript('/lib/tesseract-5.1.1/tesseract.min.js');
    const worker = await window.Tesseract.createWorker('eng',1,{workerPath:library+'/worker.min.js',corePath:library,langPath:library,workerBlobURL:false});
    try { return ninNumbersIn((await worker.recognize(source.image)).data.text); }
    finally { worker.terminate(); }
  })().catch(()=>[]));
  return ninReads.get(file);
}
const longStaySummary = longStayTiers.map(({minNights,percent},index)=>{
  const next = longStayTiers[index+1];
  return `${minNights}${next ? '–'+(next.minNights-1) : '+'} nights ${percent}% off`;
}).join(' · ');
function reservationSection(room) {
  if (room.retired) return '<p>This preview apartment has been retired.</p>';
  return `<form id="book" class="form reservation-form">
    <a class="text-button edit-stay-dates" href="#dates">Edit dates</a>
    <ol class="booking-steps" aria-label="Booking steps"><li aria-current="step">Dates</li><li>Guest and ID</li><li>Review</li></ol>
    <div id="booking-dates" class="booking-step">
      ${dateControls(true)}
      <p class="muted" id="stay-length" aria-live="polite"></p>
      ${!room.partner && !room.unlisted && room.rates ? `<p class="long-stay-rates"><strong>Long-stay discounts</strong><br>${longStaySummary}</p>` : ''}
      <label>Guests<select name="guestCount">${Array.from({length:room.capacity ?? maximumGuests},(_,index)=>`<option value="${index+1}">${guestLabel(index+1)}</option>`).join('')}</select></label>
      <div id="date-quote" aria-live="polite"></div>
    </div>
    <fieldset id="booking-details" class="booking-step" hidden disabled>
      <label>Are you staying at the apartment?<select name="bookedFor"><option value="self">Yes, I’m staying</option><option value="someone_else">No, I’m booking for someone else</option></select></label>
      <label><span id="guest-name-label">Your full legal name</span><input name="guestName" required maxlength="120" autocomplete="name"></label>
      <label>ID type<select name="idType" required><option value="">Choose an ID</option>${Object.entries(documentLabels).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label>
      <label class="booking-nin" hidden>NIN<input name="idNumber" inputmode="numeric" pattern="[0-9]{11}" maxlength="11" disabled></label>
      <label><span id="booking-upload-label">Upload your ID</span><input name="identityDocument" type="file" accept="image/jpeg,image/png,application/pdf" required aria-describedby="booking-id-help"></label>
      <p class="muted" id="booking-id-help">One ID per booking. Use JPG, PNG or PDF, up to 4 MB.</p>
      <div class="nin-check" aria-live="polite" hidden></div>
      <div class="booking-whatsapp-fields">
        <label>Country code<input name="whatsappCountryCode" type="tel" required maxlength="4" autocomplete="tel-country-code" placeholder="+234" aria-describedby="booking-whatsapp-help"></label>
        <label>WhatsApp number<input name="whatsapp" type="tel" required maxlength="28" autocomplete="tel-national" placeholder="803 123 4567" aria-describedby="booking-whatsapp-help"></label>
      </div>
      <p class="muted" id="booking-whatsapp-help">Use your country calling code, such as +234 for Nigeria or +44 for the UK. We’ll send your receipt to this number.</p>
    </fieldset>
    <div id="booking-review" class="booking-step" hidden>
      <dl class="review-details"><div><dt>Check-in</dt><dd id="review-arrival"></dd></div><div><dt>Checkout</dt><dd id="review-departure"></dd></div>
        <div><dt>Stay</dt><dd id="review-stay"></dd></div><div><dt>Staying guest and ID</dt><dd id="review-guest"></dd></div><div><dt>WhatsApp for your receipt</dt><dd id="review-whatsapp"></dd></div></dl>
      <div id="review-quote"></div>
      <div class="booking-payment"><strong>Payment</strong><p>Full payment confirms your booking. After you submit, your dates are held for 2 hours. Unpaid requests are released automatically.</p></div>
    </div>
    <div class="booking-navigation"><button type="button" id="booking-back" class="outline" hidden>Back</button><button type="submit" disabled>${user ? 'Continue' : 'Sign in to continue'}</button></div>
    ${note}
  </form>`;
}

async function wireAvailability(room) {
  const instructions = document.getElementById('date-instructions');
  const months = document.getElementById('calendar-months');
  const prev = document.getElementById('previous-month');
  const next = document.getElementById('next-month');
  const clear = document.getElementById('clear-dates');
  const retry = document.getElementById('retry-availability');
  const body = document.getElementById('calendar-body');
  const calendar = document.getElementById('dates');
  const calendarControls = calendar.querySelector('.calendar-date-controls');
  const dateButtons = [...main.querySelectorAll('[data-date-part]')];
  const reservation = document.getElementById('book');
  const submit = reservation.querySelector('button[type=submit]');
  const message = reservation.querySelector('.notice');
  const fields = reservation.elements;
  const dateStep = document.getElementById('booking-dates');
  const details = document.getElementById('booking-details');
  const review = document.getElementById('booking-review');
  const back = document.getElementById('booking-back');
  const nin = reservation.querySelector('.booking-nin');
  const steps = [...reservation.querySelectorAll('.booking-steps li')];
  let stage = 1;
  let blocked = [];
  let start = today;
  let month = monthStart(today);
  let arrival = params.get('arrival') ?? '';
  let departure = params.get('departure') ?? '';
  let activeDate = 'arrival';
  const initialGuests = requestedGuests();
  const comparison = document.createElement('p');
  comparison.className = 'notice';
  comparison.setAttribute('role','status');
  comparison.hidden = true;
  reservation.prepend(comparison);
  let unavailable = null;
  let tooMany = initialGuests>(room.capacity ?? maximumGuests);
  if (tooMany) {
    fields.guestCount.insertAdjacentHTML('afterbegin','<option value="" disabled selected>Choose guest count</option>');
    fields.guestCount.value='';
  }
  const bookingLinks = main.querySelectorAll('a.button[href="#dates"]');
  const catalogLinks = document.querySelectorAll('a[href="/stays"]');
  const warningLink = document.createElement('a');
  warningLink.hidden=true;
  warningLink.className='text-button';
  instructions.after(warningLink);
  function syncComparison() {
    const guests = fields.guestCount.value || String(initialGuests);
    const selected = unavailable ?? {arrival,departure};
    const query = new URLSearchParams();
    if (selected.arrival) query.set('arrival',selected.arrival);
    if (selected.departure) query.set('departure',selected.departure);
    if (guests!=='1') query.set('guests',guests);
    const suffix = query.size ? '?'+query : '';
    const back = '/stays'+(selected.departure ? suffix : '');
    for (const link of main.querySelectorAll('.related-layouts a')) link.href=link.pathname+suffix;
    for (const link of catalogLinks) link.href=back;
    warningLink.hidden=!unavailable;
    warningLink.href=back;
    if (unavailable) {
      instructions.textContent='This layout is unavailable for your dates. Choose new dates or compare other layouts.';
      warningLink.textContent='See options for '+dateLabel.format(new Date(unavailable.arrival))+' – '+dateLabel.format(new Date(unavailable.departure));
    }
    for (const link of bookingLinks) link.hash=departure ? 'reserve' : 'dates';
    const warning = [
      unavailable && `${dateLabel.format(new Date(unavailable.arrival))} – ${dateLabel.format(new Date(unavailable.departure))} is unavailable for this layout.`,
      tooMany && `This layout fits ${guestLabel(room.capacity)}. Choose a smaller group or another layout for ${guestLabel(initialGuests)}.`
    ].filter(Boolean).join(' ');
    reservation.querySelector('.edit-stay-dates').hidden=!departure;
    comparison.hidden=!warning;
    comparison.innerHTML=warning ? esc(warning)+' <a href="'+esc(back)+'">See other layouts</a>' : '';
    submit.disabled=!ready || !departure || tooMany;
  }
  fields.guestCount.addEventListener('change',()=>{ tooMany=false; syncComparison(); });
  if (Number.isInteger(initialGuests) && initialGuests>=1 && initialGuests<=(room.capacity ?? maximumGuests)) fields.guestCount.value=String(initialGuests);
  let ready = false;
  const booked = value => blocked.some(range=>range.arrival <= value && value < range.departure);
  const freeArrival = value => validDate(value) && value >= start && !booked(value);
  const nights = value => (Date.parse(value)-Date.parse(arrival))/dayMs;
  const freeDeparture = value => validDate(value) && nights(value)>=1 && nights(value)<=90 &&
    !blocked.some(range=>range.arrival<value && range.departure>arrival);

  function showStage(value) {
    stage = value;
    dateStep.hidden = value!==1;
    details.hidden = details.disabled = value!==2;
    review.hidden = value!==3;
    back.hidden = value===1;
    submit.textContent = value===3 ? 'Request booking' : !user ? 'Sign in to continue' : 'Continue';
    submit.disabled = !ready || !departure;
    for (const [index,step] of steps.entries()) {
      if (index===value-1) step.setAttribute('aria-current','step');
      else step.removeAttribute('aria-current');
    }
    if (value===2) fields.bookedFor.focus();
    if (value===3) submit.focus();
  }
  fields.bookedFor.onchange = () => {
    const self = fields.bookedFor.value==='self';
    document.getElementById('guest-name-label').textContent = self ? 'Your full legal name' : 'Staying guest’s full legal name';
    document.getElementById('booking-upload-label').textContent = self ? 'Upload your ID' : 'Upload the staying guest’s ID';
    fields.guestName.autocomplete = self ? 'name' : 'off';
    fields.guestName.value = '';
    fields.identityDocument.value = '';
    fields.idNumber.value = '';
  };
  fields.idType.onchange = () => {
    const useNin = fields.idType.value==='nin';
    nin.hidden = !useNin;
    fields.idNumber.disabled = !useNin;
    fields.idNumber.required = useNin;
    fields.idNumber.value = '';
    fields.identityDocument.value = '';
    showNinCheck();
  };
  // NIN check: once the NIN slip or card is attached, read its number and compare it with the typed NIN.
  const ninCheck = reservation.querySelector('.nin-check');
  let ninFound = null, ninAccepted = '';
  const typedNin = () => fields.idNumber.value.replace(/\D/g,'');
  function showNinCheck() {
    const file = fields.identityDocument.files[0];
    const typed = typedNin();
    let state = '', html = '';
    if (fields.idType.value!=='nin' || !file) ninFound = null;
    else if (ninFound===null) { state = 'reading'; html = 'Checking the NIN on your ID…'; }
    else if (!ninFound.length) { state = 'unread'; html = 'We couldn’t read the NIN on this ID. Make sure the number is clear in the photo, then check what you typed.'; }
    else if (typed.length===11 && ninFound.includes(typed)) { state = 'match'; html = icon.check+'<span>The NIN matches your ID.</span>'; }
    else if (typed.length===11) {
      state = 'mismatch';
      html = `<span>Your ID shows <strong>${ninGroups(ninFound[0])}</strong>, but you typed <strong>${ninGroups(typed)}</strong>. Please check the number.</span>
        <button type="button" class="text-button" data-use-nin="${ninFound[0]}">Use ${ninGroups(ninFound[0])}</button>`;
    } else { state = 'found'; html = 'ID attached. Type the 11-digit NIN shown on it.'; }
    ninCheck.hidden = !state;
    ninCheck.dataset.state = state;
    ninCheck.innerHTML = html;
    ninCheck.querySelector('[data-use-nin]')?.addEventListener('click',event=>{ fields.idNumber.value = event.currentTarget.dataset.useNin; message.textContent = ''; showNinCheck(); });
  }
  fields.identityDocument.addEventListener('change',()=>{
    ninFound = null;
    const file = fields.identityDocument.files[0];
    showNinCheck();
    if (fields.idType.value!=='nin' || !file) return;
    readNin(file).then(found=>{ if (fields.identityDocument.files[0]===file) { ninFound = found; showNinCheck(); } });
  });
  fields.idNumber.addEventListener('input',showNinCheck);
  back.onclick = () => { message.textContent=''; showStage(stage-1); };

  function calendarMonth(value) {
    const first = (value.getUTCDay()+6)%7;
    const count = Math.round((shiftMonth(value,1)-value)/dayMs);
    const days = Array.from({length:count},(_,index)=>{
      const date = new Date(value.getTime()+index*dayMs);
      const iso = date.toISOString().slice(0,10);
      const choosingCheckout = activeDate==='departure';
      const available = choosingCheckout ? freeDeparture(iso) : freeArrival(iso);
      const isBooked = iso>=start && booked(iso) && iso!==departure && !(choosingCheckout && available);
      const boundary = iso===arrival || iso===departure;
      const inRange = departure && iso>arrival && iso<departure;
      const status = iso===arrival ? ', check-in' : iso===departure ? ', checkout' : isBooked ? ', booked' : available ? ', available' : ', unavailable';
      const edge = departure && arrival!==departure ? iso===arrival ? ' range-start' : iso===departure ? ' range-end' : '' : '';
      return `<button type="button" class="calendar-day${isBooked?' booked':''}${boundary?' boundary'+edge:inRange?' in-range':''}" data-date="${iso}" aria-label="${fullDateLabel.format(date)}${status}" aria-pressed="${Boolean(boundary)}" ${available?'':'disabled'}>${index+1}</button>`;
    }).join('');
    return `<section class="calendar-month" aria-label="${monthLabel.format(value)}">
      <h3>${monthLabel.format(value)}</h3>
      <div class="calendar-grid">${['Mo','Tu','We','Th','Fr','Sa','Su'].map(day=>`<span class="weekday" aria-hidden="true">${day}</span>`).join('')}${'<span aria-hidden="true"></span>'.repeat(first)}${days}</div>
    </section>`;
  }
  // The prices at the top, beside the calendar and in the book bar follow the chosen check-in date.
  let priced = today;
  const showPrices = () => {
    const day = arrival || today;
    if (day===priced) return;
    priced = day;
    const swap = (selector,html) => { const old = main.querySelector(selector); if (old && html) old.outerHTML = html; };
    swap('.walk-toolbar .listing-rate',listingRate(room,day===today,day));
    swap('.booking-panel .panel-rate',panelRate(room,false,day));
    swap('#mobile-book-bar .panel-rate',panelRate(room,true,day));
  };
  function render(focusDate) {
    showPrices();
    instructions.textContent = activeDate==='arrival' ? 'Select your check-in date.'
      : activeDate==='departure' ? 'Select your checkout date. A stay can be up to 90 nights.'
      : 'Dates selected. Review your stay before reserving.';
    months.innerHTML = calendarMonth(month)+calendarMonth(shiftMonth(month,1));
    if (focusDate) {
      const selected = months.querySelector(`[data-date="${focusDate}"]:not(:disabled)`);
      (selected ?? months.querySelector('.calendar-day:not(:disabled)'))?.focus({preventScroll:true});
    }
    prev.disabled = month <= monthStart(start);
    clear.disabled = !arrival;
    for (const button of dateButtons) {
      const {datePart} = button.dataset;
      const date = datePart==='arrival' ? arrival : departure;
      button.setAttribute('aria-pressed',String(activeDate===datePart));
      button.disabled = !ready || (datePart==='departure' && !arrival);
      button.querySelector('strong').textContent = date ? dateLabel.format(new Date(date)) : 'Select a date';
    }
    const length = nights(departure);
    document.getElementById('stay-length').textContent = departure ? nightLabel(length) : '';
    document.getElementById('date-quote').innerHTML = departure ? stayQuote(room,arrival,departure) : '';
    syncComparison();
  }
  async function refresh() {
    ready = false;
    submit.disabled = true;
    retry.hidden = true;
    for (const button of dateButtons) button.disabled = true;
    instructions.textContent = 'Loading available dates…';
    try {
      const availability = await api('availability?room='+encodeURIComponent(room.id));
      start = availability.today;
      blocked = availability.blocked;
      if (validDate(arrival) && validDate(departure) && arrival>=start && departure>arrival && (!freeArrival(arrival) || !freeDeparture(departure))) {
        unavailable={arrival,departure};
      }
      if (!freeArrival(arrival)) arrival = '';
      if (!arrival || !freeDeparture(departure)) departure = '';
      activeDate = departure ? null : arrival ? 'departure' : 'arrival';
      month = arrival ? monthStart(arrival) : monthStart(start);
      ready = true;
      calendarControls.hidden = body.hidden = false;
      render();
    } catch {
      instructions.textContent = 'Available dates could not be loaded.';
      calendarControls.hidden = body.hidden = true;
      retry.hidden = false;
    }
  }
  prev.onclick = ()=>{ month = shiftMonth(month,-1); render(); };
  next.onclick = ()=>{ month = shiftMonth(month,1); render(); };
  clear.onclick = ()=>{
    unavailable=null; arrival = ''; departure = ''; activeDate = 'arrival';
    showStage(1);
    render();
    calendarControls.querySelector('[data-date-part="arrival"]').focus({preventScroll:true});
  };
  for (const button of dateButtons) button.onclick = ()=>{
    if (!ready) return;
    activeDate = button.dataset.datePart;
    const date = (activeDate==='arrival' ? arrival : departure) || arrival;
    if (date) month = monthStart(date);
    if (stage!==1) showStage(1);
    render();
    if (!calendar.contains(button)) {
      calendar.scrollIntoView({block:'start'});
      calendarControls.querySelector(`[data-date-part="${activeDate}"]`).focus({preventScroll:true});
    }
  };
  retry.onclick = refresh;
  months.addEventListener('click',event=>{
    const button = event.target.closest('[data-date]');
    if (!ready || !button || button.disabled) return;
    const {date} = button.dataset;
    unavailable=null;
    if (activeDate==='departure') {
      if (!freeDeparture(date)) return;
      departure = date;
      activeDate = null;
    } else {
      if (!freeArrival(date)) return;
      arrival = date;
      if (!activeDate || !freeDeparture(departure)) departure = '';
      activeDate = departure ? null : 'departure';
    }
    message.textContent = '';
    if (stage!==1) showStage(1);
    render(date);
  });
  reservation.addEventListener('submit',async event=>{
    event.preventDefault();
    if (!ready || !departure || tooMany) return;
    if (!user) {
      const dates = new URLSearchParams({arrival,departure,guests:fields.guestCount.value});
      location.href = '/account?next='+encodeURIComponent(path+'?'+dates+'#reserve');
      return;
    }
    // The owner, an admin or a manager books for a guest: the New booking form opens with this apartment and these dates.
    if (user.role==='owner' || isManager()) {
      location.href = deskPath('new-booking')+'?'+new URLSearchParams({room:room.id,arrival,departure,guests:fields.guestCount.value});
      return;
    }
    if (user.role !== 'guest') {
      message.setAttribute('data-error','');
      message.textContent = 'Ask a manager to book for a guest, or sign in with a guest account.';
      return;
    }
    message.removeAttribute('data-error');
    message.textContent = '';
    if (stage===1) return showStage(2);
    const identityDocument = fields.identityDocument.files[0];
    if (stage===2) {
      if (!fields.guestName.value.trim() || !identityDocument || identityDocument.size>4*1024*1024) {
        message.setAttribute('data-error','');
        message.textContent = 'Enter the staying guest’s name and attach one ID of 4 MB or less.';
        return;
      }
      // A NIN that doesn't match the ID: tell the guest once, and let them carry on if they're sure.
      if (fields.idType.value==='nin') {
        if (ninFound===null) {
          message.textContent = 'Checking the NIN on your ID…';
          submit.disabled = true;
          const found = await Promise.race([readNin(identityDocument), new Promise(done=>setTimeout(()=>done(null),20000))]);
          submit.disabled = false;
          message.textContent = '';
          if (found && fields.identityDocument.files[0]===identityDocument) { ninFound = found; showNinCheck(); }
        }
        const typed = typedNin();
        if (ninFound?.length && !ninFound.includes(typed) && ninAccepted!==typed) {
          ninAccepted = typed;
          message.setAttribute('data-error','');
          message.textContent = 'The NIN you typed doesn’t match your ID. Fix it, or tap Continue again if you’re sure it’s right.';
          ninCheck.scrollIntoView({block:'center',behavior:'smooth'});
          return;
        }
      }
      submit.disabled = true;
      let whatsapp;
      try {
        if (!window.libphonenumber) await loadScript('/phone-parser.js');
        whatsapp = bookingWhatsappNumber(fields.whatsappCountryCode.value,fields.whatsapp.value,window.libphonenumber.parsePhoneNumberFromString);
      } catch {
        message.setAttribute('data-error','');
        message.textContent = 'We couldn’t check your WhatsApp number. Please try again.';
        return;
      } finally {
        submit.disabled = !ready || !departure;
      }
      if (stage!==2) return;
      if (!whatsapp) {
        message.setAttribute('data-error','');
        message.textContent = 'Check your WhatsApp number and country code.';
        fields.whatsapp.focus();
        return;
      }
      document.getElementById('review-arrival').textContent = dateLabel.format(new Date(arrival))+' from 2 p.m.';
      document.getElementById('review-departure').textContent = dateLabel.format(new Date(departure))+' at 11 a.m.';
      document.getElementById('review-stay').textContent = nightLabel(nights(departure))+' · '+guestLabel(Number(fields.guestCount.value));
      document.getElementById('review-guest').textContent = fields.guestName.value.trim()+' · '+documentLabels[fields.idType.value];
      document.getElementById('review-whatsapp').textContent = '+'+whatsapp;
      document.getElementById('review-quote').innerHTML = stayQuote(room,arrival,departure);
      return showStage(3);
    }
    ready = false;
    submit.disabled = true;
    back.disabled = true;
    try {
      const payload = new FormData();
      for (const [key,value] of Object.entries({room:room.id,arrival,departure,
        bookedFor:fields.bookedFor.value,guestCount:fields.guestCount.value,
        guestName:fields.guestName.value,idType:fields.idType.value,idNumber:fields.idNumber.value,
        whatsappCountryCode:fields.whatsappCountryCode.value,whatsapp:fields.whatsapp.value,identityDocument})) payload.set(key,value);
      const response = await fetch('/api/bookings',{method:'POST',body:payload});
      const result = await response.json();
      if (!response.ok) {
        const error = new Error(result.error);
        error.status=response.status;
        throw error;
      }
      location.href='/account?request='+encodeURIComponent(result.id);
    } catch (error) {
      message.setAttribute('data-error','');
      message.textContent = error.message;
      ready = true;
      if (error.status===409) {
        showStage(1);
        await refresh();
      } else showStage(error.status===400 || error.status===413 ? 2 : 3);
    } finally {
      back.disabled = false;
    }
  });
  await refresh();
}

function apartment(room) {
  const related = room.group ? rooms.filter(other => other.group === room.group && other.id !== room.id) : [];
  const scenes = scenesFor(room);
  const photos = roomPhotos(room);
  const bookable = !room.retired;
  const facts = [typeLabel(room.type), room.capacity && 'Maximum '+guestLabel(room.capacity), room.location].filter(Boolean).map(esc).join(' · ');
  const book = label => bookable ? `<a class="button big" href="#dates">${label}</a>` : '';
  const mediaButtons = (photos.length>1 ? `<button type="button" class="glass" data-open-photo="0">${gridIcon}<span>All ${photos.length} photos</span></button>` : '')
    + (room.video ? `<button type="button" class="glass" data-open-tour>${playIcon}<span>Video</span></button>` : '');
  main.innerHTML = `<section class="story walk" aria-labelledby="walk-heading">
    <div class="frame">
      <div class="section-head walk-intro" id="walk-intro">
        <p class="story-kicker">${facts}</p>
        <h1 id="walk-heading">${scenes.length ? 'Inside '+esc(room.name)+'.' : esc(room.name)}</h1>
        ${room.operator ? `<p class="listing-operator">Hosted by ${esc(room.operator)}</p>` : ''}
        <div class="walk-toolbar">
          ${bookable ? listingRate(room) : '<p>This preview apartment has been retired.</p>'}
          <div class="walk-actions">${book('Book now')}${mediaButtons}</div>
        </div>
      </div>
      ${scenes.length ? walkStory(room,scenes,book) : ''}
    </div>
  </section>
  ${mediaDialogs(room)}
  <section class="frame apartment-page after-walk">
    <div class="apartment-layout">
      <div class="apartment-description">
        <h2>About this apartment</h2><p>${esc(room.description ?? 'A listing from the earlier preview.')}</p>
        ${apartmentFacts(room)}
        ${room.retired ? '' : rateCalendar(room)}
        ${photos.length>1 || room.video ? `<div class="detail-media">${mediaButtons.replaceAll('class="glass"','class="outline"')}</div>` : ''}
        ${related.length ? `<div class="related-layouts"><h3>Other configurations</h3><ul>${related.map(other=>`<li><a href="/apartment/${other.id}"><strong>${esc(other.name)}</strong><span>${esc(typeLabel(other.type))}</span></a></li>`).join('')}</ul></div>` : ''}
      </div>
      ${bookable ? availabilitySection() : ''}
      <aside id="reserve" class="panel booking-panel" aria-labelledby="reserve-heading"><h2 id="reserve-heading" class="visually-hidden">Reserve your stay</h2>${panelRate(room)}${reservationSection(room)}</aside>
    </div>
  </section>
  ${bookable ? `<div class="mobile-book-bar book-bar" id="mobile-book-bar"><div class="book-bar-info"><strong>${esc(room.name)}</strong>${panelRate(room,true)}</div><a class="button big" href="#dates">Book now</a></div>` : ''}`;
  if (bookable) document.getElementById('check-dates')?.setAttribute('href','#dates');   // this apartment's own calendar
  if (scenes.length>1 || scenes[0]?.views?.length>1) wireWalk(room,scenes);
  wireMediaDialogs(room);
  wireBookBar();
  if (bookable) return wireAvailability(room);
}
function apartmentFacts(room) {
  const facts = [
    room.bedrooms!==undefined && ['Bedrooms', room.bedrooms ? String(room.bedrooms) : 'Studio'],
    room.capacity && ['Guests', 'Maximum '+guestLabel(room.capacity)],
    ['Check-in', 'From 2 p.m.'],
    ['Checkout', '11 a.m.']
  ].filter(Boolean);
  return `<dl class="apartment-facts">${facts.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>${amenityList(room)}${featureList(room)}`;
}
const amenityInfo = {
  wifi: ['Free Wi‑Fi', 'Internet throughout the apartment', svg('<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19.2" r=".9" fill="currentColor"/>')],
  tv: ['55-inch smart TV', 'Wall-mounted, with streaming apps', svg('<rect x="2.5" y="4.5" width="19" height="12.5" rx="2"/><path d="M8.5 20.5h7M12 17v3.5"/>')],
  netflix: ['Netflix', 'Films and shows on the TV', svg('<path d="M7.5 3.5v17M16.5 3.5v17M7.5 3.5l9 17"/>')],
  youtube: ['YouTube', 'Videos and music on the TV', svg('<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9.2v5.6l4.8-2.8z"/>')],
  'youtube-premium': ['YouTube Premium', 'Videos and music, no ads', svg('<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9.2v5.6l4.8-2.8z"/>')],
  ac: ['Air conditioning', '1.5 HP unit in every room', svg('<rect x="2.5" y="4.5" width="19" height="8" rx="2"/><path d="M6 9.5h12M8 15.5c0 1.5-1 2-1 3.5M12 15.5v4M16 15.5c0 1.5 1 2 1 3.5"/>')],
  power: ['24/7 power', 'Solar and inverter backup, day and night', svg('<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>')]
};
function featureList(room) {
  const groups = Object.entries(room.features ?? {});
  if (!groups.length) return '';
  return `<section class="room-features" aria-labelledby="features-heading"><h3 id="features-heading">${esc(room.name)} Features</h3><div>${groups.map(([group, items]) =>
    `<div><h4>${esc(group)}</h4><ul>${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></div>`).join('')}</div></section>`;
}
function amenityList(room) {
  const items = (room.amenities ?? []).filter(key => amenityInfo[key]);
  if (!items.length) return '';
  return `<section class="amenities" aria-labelledby="amenities-heading"><h3 id="amenities-heading">What’s included</h3><ul>${items.map(key => {
    const [name, detail, glyph] = amenityInfo[key];
    const note = key==='tv' && room.type!=='studio' ? 'In every bedroom, plus a 65-inch in the living room' : detail;
    return `<li>${glyph}<span><strong>${name}</strong><small>${note}</small></span></li>`;
  }).join('')}</ul></section>`;
}
function panelRate(room, compact=false, day=today) {
  if (room.retired) return '';
  const {current, comparison, next, offer} = displayRate(room,day);
  if (!current) return '';
  return `<div class="panel-rate"><p>${priceNow(current,comparison,offer ? 'Price without the offer' : undefined)}</p>${compact ? '' : offer ? offerNote(offer) : upcomingChip(next)}</div>`;
}
function wireBookBar() {
  const bar = document.getElementById('mobile-book-bar');
  if (!bar || !('IntersectionObserver' in window)) return;
  const visible = new Set();
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) entry.isIntersecting ? visible.add(entry.target) : visible.delete(entry.target);
    bar.toggleAttribute('data-hidden', visible.size>0);
  }, {rootMargin:'0px 0px -12% 0px'});
  for (const id of ['walk-intro','walk-last','dates','reserve']) {
    const target = document.getElementById(id);
    if (target) observer.observe(target);
  }
}
function auth(title='', joinNext='') {
  const next = joinNext || params.get('next');
  const joining = next?.split('?')[0]==='/join';
  const portal = path === '/owner' || path.startsWith('/owner/') || path.startsWith('/staff');
  const heading = portal ? title : 'Sign in';
  const featured = !portal ? roomFor('countryside-max') : null;
  if (portal) document.body.classList.add('in-app');
  main.innerHTML = `<section class="frame auth-layout${portal?' portal-auth':''}">
    <div class="auth-content">
      ${portal ? '<span class="portal-mark"><span class="monogram" aria-hidden="true">MA</span><span class="brand-name">MA Luxury</span></span>' : ''}
      <h1>${heading}</h1>
      <div class="panel auth-panel">
        ${path==='/staff' && params.has('activated') ? '<p class="notice" role="status">Account activated. Sign in with your new password.</p>' : ''}
        ${form('auth',input('Email address','email','email','autocomplete="email"')+input('Password','password','password',`minlength="12" maxlength="128" autocomplete="current-password"`),'Sign in')}
        ${`<a class="forgot-link" href="/forgot${path.startsWith('/owner')?'?from=owner':path.startsWith('/staff')?'?from=staff':joining?'?next='+encodeURIComponent(next):''}">${joining ? 'Forgot or need to set your password?' : 'Forgot password?'}</a>`}
        ${portal ? '' : `<div class="auth-alternate"><span>${joining ? 'No account yet?' : 'New to MA Luxury?'}</span><a href="/signup${next ? '?next='+encodeURIComponent(next) : ''}">Create an account</a></div>`}
      </div>
    </div>
    ${portal ? '<a class="portal-back" href="/">Back to website</a>' : ''}
    ${featured?.photo ? `<figure class="auth-photo">${photo(featured,'fetchpriority="high"','(max-width: 900px) 100vw, 560px')}<figcaption>Countryside Max</figcaption></figure>` : ''}
  </section>`;
  wire('auth', async data => {
    const result = await api('login',data);
    const destination = next?.startsWith('/') ? new URL(next,location.origin) : null;
    if (destination?.origin === location.origin && /^\/((room|apartment)\/[a-z0-9-]+|services|join)$/.test(destination.pathname)) location.href=destination.href;
    else if (portal) location.reload();
    else location.href=result.user.role==='guest'?'/account':'/'+result.user.role;
  });
}
const logout = form('logout','','Sign out');
function wireLogout(){wire('logout', async()=>{await api('logout',{});location.href='/';});}
const bookingLabels = {
  pending:'Awaiting payment',confirmed:'Confirmed',checked_in:'Checked in',
  checked_out:'Checked out',cancelled:'Cancelled',blocked:'Blocked for repair'
};
const holdTime = new Intl.DateTimeFormat('en-GB',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:'Africa/Lagos'});
const holdDay = new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'Africa/Lagos'});
const holdLabel = value => {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const sameDay = holdDay.format(date)===holdDay.format(new Date());
  return holdTime.format(date).replace(' am',' a.m.').replace(' pm',' p.m.')+(sameDay ? ' today' : ', '+holdDay.format(date));
};
const statusLabel = b => b.no_show_at ? 'No-show' : b.expired_at ? 'Expired · unpaid' : bookingLabels[b.status];
const feeLabels = {held:'Held',refund_due:'Refund approved',withheld:'Withheld',refunded:'Refunded'};
const naira = amount => new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',minimumFractionDigits:amount%100?2:0,maximumFractionDigits:2}).format(amount/100);
const bookingReference = b => b.number ?? '';
const oldReference = id => 'MA-'+id.replaceAll('-','').slice(0,12).toUpperCase();   // on receipts sent before booking numbers
const isConfirmedStay = booking => ['confirmed','checked_in'].includes(booking.status);
const ownerButtons = booking => {
  const actions = [];
  const payment = booking.status==='pending' && booking.departure>today
    ? `<a class="button" href="${esc(financeLink({customer:booking.account,booking:booking.id}))}">Record payment</a>` : '';
  if (booking.status==='confirmed' && booking.arrival<=today && booking.departure>today) actions.push(['check-in','Check in']);
  if (booking.status==='checked_in' && booking.departure<=today) actions.push(['check-out','Check out']);
  if (['pending','confirmed'].includes(booking.status)) actions.push(['cancel','Cancel booking']);
  if (booking.status==='blocked') actions.push(['remove-block','Remove block']);
  return payment || actions.length ? `<div class="booking-actions">${payment}${actions.map(([action,label])=>
    `<button type="button" class="${['cancel','remove-block'].includes(action)?'outline':''}" data-booking-id="${esc(booking.id)}" data-booking-action="${action}">${label}</button>`).join('')}</div>` : '';
};
function identityControls(booking) {
  if (!booking.id_type) return '';
  if (booking.removed_at) return '<p class="muted">Guest IDs removed</p>';
  const id = encodeURIComponent(booking.id);
  const guests = [{person:1,guest_name:booking.guest_name,id_type:booking.id_type},...(booking.additionalGuests ?? [])];
  return guests.map(guest=>`<div class="identity-controls">
    <span>${esc(guest.guest_name)} · ${esc(documentLabels[guest.id_type])}</span>
    <a class="button outline" href="/api/booking-id?booking=${id}&amp;person=${guest.person}" download>Download ID</a>
    ${guest.id_type==='nin' ? `<button class="outline" type="button" data-identity-action="number" data-identity-booking="${id}" data-identity-person="${guest.person}">Show NIN</button>` : ''}
    <span class="identity-result" role="status"></span></div>`).join('')+
    (['cancelled','checked_out'].includes(booking.status) ? `<div class="identity-controls">
      <button class="outline" type="button" data-identity-action="remove" data-identity-booking="${id}">Remove guest IDs</button><span class="identity-result" role="status"></span></div>` : '');
}
function reports(list,owner=false) {
  return list.length ? `<ul class="list">${list.map(r=>`<li><strong>${esc(r.roomName ?? roomName(r.room))} · ${esc(r.category)}</strong><p>${esc(r.details)}</p><small class="report-meta">${owner?`${esc(r.role)} · ${esc(r.email)} · `: ''}<span class="report-status" data-status="${esc(r.status)}">${esc(r.status)}</span></small>${owner&&r.status==='Open'?form('resolve-'+r.id,'','Mark resolved'):''}</li>`).join('')}</ul>` : '<p class="muted">No reports yet.</p>';
}
const reportFields = role => `<label>Category<select name="category" required>${(role==='staff'?['Damage','Maintenance','Supplies','Environment','Other']:['Cleanliness','Amenities','Noise','Other']).map(c=>`<option>${c}</option>`).join('')}</select></label><label>What happened?<textarea name="details" required maxlength="2000"></textarea></label>`;

function stayCard(b) {
  const room = roomFor(b.room);
  const name = b.roomName ?? roomName(b.room);
  const nights = nightsBetween(b.arrival,b.departure);
  const active = isConfirmedStay(b) && b.arrival<=today && b.departure>=today;
  const money = [
    b.quoted_kobo && [b.priced_through===b.departure ? 'Stay total' : 'Priced so far', naira(b.quoted_kobo)],
    Number.isFinite(b.net_kobo) && b.net_kobo>0 && ['Paid', naira(b.net_kobo)],
    b.quoted_kobo && b.net_kobo>b.quoted_kobo && ['Credit for review',naira(b.net_kobo-b.quoted_kobo)],
    b.feeStatus ? ['Caution deposit', naira(b.amount_kobo)+' · '+feeLabels[b.feeStatus]]
      : cautionDue(b) && ['Refundable caution deposit', naira(cautionDue(b))]
  ].filter(Boolean);
  return `<article class="stay-card">
    <a class="stay-photo" href="/apartment/${esc(b.room)}" tabindex="-1" aria-hidden="true">${photo(room,'loading="lazy"') || ''}</a>
    <div class="stay-body">
      <div class="stay-top"><span class="booking-status" data-status="${esc(b.status)}">${esc(statusLabel(b))}</span><small>Booking <b class="booking-number">${esc(bookingReference(b))}</b></small></div>
      <h3><a href="/apartment/${esc(b.room)}">${esc(name)}</a></h3>
      <dl class="stay-dates">
        <div><dt>Check-in</dt><dd>${shortDate.format(new Date(b.arrival))}</dd><small>From 2 p.m.</small></div>
        <span class="stay-nights" aria-hidden="true">${nightLabel(nights)}</span>
        <div><dt>Checkout</dt><dd>${shortDate.format(new Date(b.departure))}</dd><small>11 a.m.</small></div>
      </dl>
      <p class="stay-meta">${[b.guest_count && guestLabel(b.guest_count), b.guest_name && 'Staying guest '+esc(b.guest_name)+(b.booked_for==='someone_else'?' (booked by you)':'')].filter(Boolean).join(' · ')}</p>
      ${money.length ? `<dl class="stay-money">${money.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : ''}
      ${b.feeReason ? `<p class="stay-note">${esc(b.feeReason)}</p>` : ''}
      ${b.status==='pending' ? `<p class="stay-hold">${b.hold_until ? `Pay by <strong>${esc(holdLabel(b.hold_until))}</strong> to keep these dates.` : 'Full payment confirms this booking.'} Unpaid requests are released after 2 hours.</p>` : ''}
      ${extensionNote(b)}
      ${payButton(b)}
      ${active ? `<div class="stay-actions"><a class="button small" href="/room/${esc(b.room)}">Room services</a></div>` : ''}
    </div>
  </article>`;
}
// Amount still to pay on a held booking or an unpaid extension, in kobo (0 when nothing can be paid online).
const extensionHeld = b => Boolean(b.extension_hold) && b.extension_hold > new Date().toISOString() && ['confirmed','checked_in'].includes(b.status);
const cautionDue = b => b.status==='pending' && !b.feeStatus ? b.quoted_caution_kobo ?? 0 : 0;
const amountDue = b => (b.status==='pending' || extensionHeld(b)) && b.quoted_kobo && b.departure>today
  ? Math.max(0, b.quoted_kobo - (b.net_kobo ?? b.paid_kobo ?? 0)) + cautionDue(b) : 0;
const extensionNote = b => extensionHeld(b) && amountDue(b)
  ? `<p class="stay-hold">Your new checkout, ${esc(shortDate.format(new Date(b.departure)))}, is held until <strong>${esc(holdLabel(b.extension_hold))}</strong>. Pay before then to keep it, or your checkout goes back to ${esc(shortDate.format(new Date(b.extension_from)))}.</p>` : '';
const payButton = b => amountDue(b) >= 10000
  ? `<div class="stay-actions pay-actions"><button type="button" class="pay-button" data-pay="${esc(b.id)}">Pay ${esc(naira(amountDue(b)))} now</button>
      <small>Card or bank transfer, on our secure payment page.</small></div>` : '';
function wirePayButtons() {
  for (const button of document.querySelectorAll('[data-pay]')) button.addEventListener('click', async () => {
    const holder = button.closest('.pay-actions');
    holder.querySelector('.notice')?.remove();
    button.disabled = true; button.textContent = 'Opening secure payment…';
    try { location.href = (await api('pay',{booking:button.dataset.pay})).url; }
    catch (error) {
      button.disabled = false; button.textContent = 'Try again';
      holder.insertAdjacentHTML('beforeend', `<p class="notice" data-error role="alert">${esc(error.message)}</p>`);
    }
  });
}
const reviewPayment = b => b.status==='cancelled' && !b.no_show_at && b.paid_kobo>0;
function pastStays(list) {
  return `<ul class="list past-list">${list.map(b=>`<li><a href="/apartment/${esc(b.room)}"><strong>${esc(b.roomName ?? roomName(b.room))}</strong></a>
    <span>${stayRange(b)}</span><span class="booking-status" data-status="${esc(b.status)}">${esc(statusLabel(b))}</span>
    <small>Booking <b class="booking-number">${esc(bookingReference(b))}</b></small>
    ${reviewPayment(b) ? '<small>Payment received. Contact reception about alternative dates or a refund.</small>' : ''}
    ${b.feeStatus ? `<small>Caution fee ${esc(naira(b.amount_kobo))} · ${esc(feeLabels[b.feeStatus])}${b.feeReason?' · '+esc(b.feeReason):''}</small>` : ''}</li>`).join('')}</ul>`;
}
let paymentConfirmed = false;
/* ── Members: the customer's account ── */
const pointsText = value => Math.abs(value).toLocaleString('en-US');
const memberViews = [['','Home',svg('<path d="M4 11l8-7 8 7v8.5a1 1 0 01-1 1h-4.5V15h-5v5.5H5a1 1 0 01-1-1z"/>')],['stays','My stays',icon.calendar],['membership','Membership',svg('<path d="M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.7-5.3 2.7 1-5.8L3.5 9.7l5.9-.9z"/>')],['profile','Profile',svg('<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-4 3.7-6 7.5-6s6.7 2 7.5 6"/>')]];
const memberPath = view => '/account'+(view ? '/'+view : '');
function memberCard(member) {
  const {next} = member;
  return `<section class="member-card" data-tier="${esc(member.tier)}" aria-label="Your membership">
    <div class="member-card-top"><span class="member-mark" aria-hidden="true"></span><span class="member-tier">${esc(member.tier)}</span></div>
    <p class="member-points"><strong>${pointsText(member.points)}</strong><span>points</span></p>
    <div class="member-next">
      <div class="member-bar" role="img" aria-label="${next ? `${Math.floor(member.progress*100)}% of the way from ${esc(member.tier)} to ${esc(next.tier)}` : 'Top level reached'}"><span style="--v:${Math.max(member.progress>0?1.5:0,member.progress*100)}%"></span></div>
      <p>${next ? `Spend <strong>${esc(naira(next.left_kobo))}</strong> more to reach ${esc(next.tier)}` : 'You’re at the top level'}</p>
      <p class="member-spent">Spent so far <strong>${esc(naira(member.spent_kobo))}</strong></p>
    </div></section>`;
}
// Shown in place of the card until the guest joins.
function joinInvite(member) {
  return `<section class="member-card join-invite" data-tier="Gold"><div class="member-card-top"><span class="member-mark" aria-hidden="true"></span></div>
    <div><h2>Become a member</h2><p>${member.can_join_with ? `Collect ${pointsText(member.points_per_1000)} points for every ₦1,000 you pay, starting from booking <b class="booking-number">${esc(member.can_join_with)}</b>.`
      : 'Membership opens once you’ve booked your first stay. Then you collect points every time you pay.'}</p></div>
    ${member.can_join_with ? `<a class="button" href="/join">Become a member</a>` : ''}</section>`;
}
function memberLevelList(member) {
  return `<ol class="level-list">${member.levels.map(level=>{
    const here = member.member && level.tier===member.tier, reached = member.member && member.spent_kobo>=level.from_kobo;
    return `<li data-tier="${esc(level.tier)}" ${here?'aria-current="true"':''}><span class="level-dot" aria-hidden="true">${reached ? icon.check : ''}</span>
      <div><strong>${esc(level.tier)}</strong><span>${level.from_kobo ? `From ${esc(naira(level.from_kobo))} spent` : 'Where every member starts'}</span></div>
      <small>${here ? 'You’re here' : reached ? 'Reached' : member.member ? `${esc(naira(level.from_kobo-member.spent_kobo))} to go` : ''}</small></li>`;
  }).join('')}</ol>`;
}
const numberFields = `<label>Booking number<input name="number" required maxlength="10" placeholder="AB123456" autocapitalize="characters" autocomplete="off" spellcheck="false" class="booking-number-field"></label>`;

const viewFromPath = () => location.pathname.replace(/\/$/,'').split('/')[2] ?? '';
async function account(view=viewFromPath(), feedback='') {
  if (!user) return auth();
  if (user.role !== 'guest') {location.replace('/'+user.role);return;}
  const [data,spend,member] = await Promise.all([api('dashboard'),api('my-spend'),api('membership')]);
  const paidByBooking = new Map(spend.byBooking.map(row=>[row.booking,row.net_kobo]));
  const stays = data.bookings.map(booking=>({...booking,net_kobo:paidByBooking.get(booking.id)}));
  const current = stays.filter(b=>['pending','confirmed','checked_in'].includes(b.status) && b.departure>=today).reverse();
  const past = stays.filter(b=>!current.includes(b));
  const request = data.bookings.find(booking=>booking.id===params.get('request'));
  // Back from the Bachs payment page: ask the server to check the payment with Bachs.
  let paymentBanner = '';
  const checkout = params.get('checkout_id');
  if (checkout) {
    history.replaceState(null,'','/account');
    params.delete('checkout_id');
    try {
      const result = await api('pay-check',{checkout});
      if (result.confirmed) { paymentConfirmed = true; return account(); }   // reload with the confirmed booking
      paymentBanner = result.needsReview
        ? '<div class="banner" role="alert"><div><strong>Payment received, dates not reserved</strong><p>Reception needs to review your payment. Please contact us about alternative dates or a refund. Do not pay again.</p></div></div>'
        : result.paid
        ? '<div class="banner" role="status">'+icon.check+'<div><strong>Payment received</strong><p>Thank you. We’ve recorded your payment and will confirm your booking shortly.</p></div></div>'
        : '<div class="banner" role="status">'+icon.check+'<div><strong>We’re waiting for your payment to arrive</strong><p>Bank transfers can take a few minutes. Check My stays for confirmation before travelling.</p></div></div>';
    } catch (error) {
      paymentBanner = `<div class="banner" role="status"><div><strong>We couldn’t check your payment yet</strong><p>${esc(error.message)} If you paid, check with reception before paying again.</p></div></div>`;
    }
  }
  const joined = params.has('joined');
  if (joined) { params.delete('joined'); history.replaceState(null,'',location.pathname); }
  const first = member.profile.name.split(/\s+/)[0];
  // The stay to show first: the one just booked, one waiting for payment, then the nearest.
  const next = current.find(b=>b.id===request?.id) ?? current.find(b=>amountDue(b)) ?? current[0];
  const noStay = `<div class="guest-empty"><p>No upcoming stays.</p><a class="button" href="/stays">Browse apartments</a></div>`;
  const addStay = `<details class="panel add-stay" ${stays.length ? '' : 'open'}><summary>Add a stay you booked at the front desk</summary><p class="muted">Type the booking number on your receipt. The stay moves into your account.</p>${form('add-stay',numberFields,'Add stay')}</details>`;
  const pages = {
    '':()=>`<div class="member-head"><h1>${first ? `Hi, ${esc(first)}` : 'Welcome'}</h1></div>
      ${joined ? `<div class="banner" role="status">${icon.check}<div><strong>You’re a member</strong><p>${member.points ? `Booking ${esc(member.joined_with)} counts, so you already have ${pointsText(member.points)} points.` : `You start at ${esc(member.tier)}. Points are added each time you pay for a stay.`}</p></div></div>` : ''}
      ${data.confirmEmail ? confirmBanner() : ''}
      ${paymentConfirmed ? '<div class="banner" role="status">'+icon.check+'<div><strong>Payment received. Your booking is confirmed.</strong><p>Thank you. You’ll find the details below.</p></div></div>' : paymentBanner}
      ${request ? `<div class="banner" role="status">${icon.check}<div><strong>Booking request received</strong><p>Your booking number is <strong class="booking-number">${esc(bookingReference(request))}</strong>. ${request.status==='pending' && request.hold_until ? `Your dates are held until ${esc(holdLabel(request.hold_until))}. Pay below before then to confirm.` : 'Full payment confirms your booking.'}</p></div></div>` : ''}
      <div class="member-home">${member.member ? memberCard(member) : joinInvite(member)}
        <section aria-labelledby="next-heading"><div class="member-section-head"><h2 id="next-heading">${next && next.arrival<=today && isConfirmedStay(next) ? 'Your stay' : 'Next stay'}</h2>${current.length>1 ? `<a href="/account/stays" data-view="stays">See all stays</a>` : ''}</div>
          ${next ? `<div class="stay-cards">${stayCard(next)}</div>` : noStay}</section></div>`,
    stays:()=>`<div class="member-head"><h1>My stays</h1>${!member.member && member.can_join_with ? `<a class="join-strip" href="/join"><span class="member-mark" aria-hidden="true"></span><span><strong>Become a member</strong><small>Collect points from booking ${esc(member.can_join_with)}.</small></span>${icon.arrow}</a>` : ''}</div>
      <section class="guest-section" aria-labelledby="current-heading"><h2 id="current-heading">Upcoming</h2>${current.length ? `<div class="stay-cards">${current.map(stayCard).join('')}</div>` : noStay}</section>
      ${past.length ? `<section class="guest-section" aria-labelledby="past-heading"><h2 id="past-heading">Past and cancelled</h2><div class="panel">${pastStays(past)}</div></section>` : ''}
      <section class="guest-section">${addStay}</section>`,
    membership:()=>`<div class="member-head"><h1>Membership</h1></div>
      <div class="member-columns"><div>${member.member ? memberCard(member) : joinInvite(member)}
          <section class="panel">${panelHead('How points work')}<p class="member-note">You get <strong>${pointsText(member.points_per_1000)} points for every ₦1,000</strong> you pay for a stay. The refundable caution deposit doesn’t count. Points come off if a stay is refunded.${member.member ? ` Yours started with booking <b class="booking-number">${esc(member.joined_with)}</b>.` : ''}</p><p class="member-note">You can’t use points yet. We’ll tell you here when you can.</p></section></div>
        <div><section class="panel">${panelHead('Levels')}${memberLevelList(member)}</section>
          ${!member.member ? '' : `<section class="panel">${panelHead('Points history')}${member.history.length ? `<ul class="list points-list">${member.history.map(row=>`<li><div><strong>${esc(row.roomName ?? roomName(row.room))}</strong><small>${dateLabel.format(new Date(row.paid_on))} · ${esc(naira(row.amount_kobo))} ${row.kind==='refund'?'refunded':'paid'}</small></div><span data-kind="${row.kind}">${row.points<0?'−':'+'}${pointsText(row.points)}</span></li>`).join('')}</ul>` : emptyState('Your first points appear here after you pay for a stay.')}</section>`}</div></div>`,
    profile:()=>`<div class="member-head"><h1>Profile</h1></div>
      <div class="member-columns"><section class="panel">${panelHead('Your details')}${form('profile',`
          <label>Full name<input name="name" required maxlength="120" autocomplete="name" value="${esc(member.profile.name)}"></label>
          <label><span>Phone <span class="muted">(optional)</span></span><input name="phone" type="tel" maxlength="28" autocomplete="tel" placeholder="0803 123 4567" value="${member.profile.phone ? '+'+esc(member.profile.phone) : ''}"></label>
          <label>Email<input type="email" value="${esc(user.email)}" readonly class="readonly-field"></label>`,'Save')}</section>
        <div><section class="panel">${panelHead('Password')}<p class="member-note">We’ll email you a link to choose a new one.</p><button type="button" class="outline" id="change-password">Email me a link</button></section>
          <section class="panel">${panelHead('My reports')}${data.reports.length ? reports(data.reports) : '<p class="member-note">During a stay, you can report a problem from Room services.</p>'}</section>
          <div class="member-signout">${form('logout','','Sign out')}</div></div></div>`
  };
  function show(target, push=false) {
    view = Object.hasOwn(pages,target) ? target : '';
    if (push) history.pushState(null,'',memberPath(view));
    document.title = `${memberViews.find(([key])=>key===view)[1]} | MA Luxury`;
    main.innerHTML = `<section class="frame member-page"><nav class="member-nav" aria-label="Your account">${memberViews.map(([key,label,glyph])=>
      `<a href="${memberPath(key)}" data-view="${key}" ${key===view?'aria-current="page"':''}>${glyph}<span>${label}</span></a>`).join('')}</nav><div class="member-view">${pages[view]()}</div></section>`;
    if (push) scrollTo({top:0});
    wireLogout();
    wirePayButtons();
    wireConfirmBanner();
    wire('add-stay',async values=>{ const {number} = await api('add-stay',values); await account('stays',`Booking ${number} is in your account.`); });
    wire('profile',async values=>{ await api('profile',values); await account('profile','Details saved.'); });
    document.getElementById('change-password')?.addEventListener('click',async event=>{
      const button = event.currentTarget;
      button.disabled = true;
      try { await api('password-forgot',{email:user.email}); button.textContent = 'Link sent'; toast(`Check ${user.email} for the link.`); }
      catch (error) { button.disabled = false; toast(error.message,true); }
    });
  }
  document.body.classList.add('member-area');
  main.onclick = event=>{
    const link = event.target.closest('a[data-view]');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    show(link.dataset.view,true);
  };
  window.onpopstate = ()=>{ if (/^\/account(\/|$)/.test(location.pathname)) show(viewFromPath()); else location.reload(); };
  show(view);
  toast(feedback);
}

/* ── Become a member: guests who have booked join with their booking number and NIN ── */
// Phone photos are often bigger than the 4 MB limit: make a smaller copy that is still easy to read.
async function smallerPhoto(file) {
  if (!file.type.startsWith('image/') || file.size<3*1024*1024) return file;
  try {
    const {image} = await idImage(file);
    const blob = await new Promise(done=>image.toBlob(done,'image/jpeg',.88));
    return blob && blob.size<file.size ? new File([blob],'nin.jpg',{type:'image/jpeg'}) : file;
  } catch { return file; }
}
const cleanBookingNumber = value => {
  const number = String(value ?? '').replace(/[\s-]/g,'').toUpperCase();
  return /^[A-Z]{2}\d{6}$/.test(number) ? number : '';
};
const joinPath = number => '/join'+(number ? '?booking='+number : '');
// Where to go after setting a password: only ever back to the join page.
const returnToJoin = () => { const [page,query] = (params.get('next') ?? '').split('?'); return page==='/join' ? joinPath(cleanBookingNumber(new URLSearchParams(query).get('booking'))) : ''; };
async function joinPage() {
  const booking = cleanBookingNumber(params.get('booking'));
  if (!user) return auth('Sign in',joinPath(booking));
  if (user.role!=='guest') return location.replace('/'+user.role);
  const [own,{bookings}] = await Promise.all([api('membership'),api('dashboard')]);
  if (own.member) return location.replace('/account/membership');
  const asked = bookings.find(stay=>stay.number===booking);
  // Joining needs a paid booking in this account. Add the booking first, so nobody uploads their NIN for nothing.
  if (!own.can_join_with || (booking && !asked)) return addBookingFirst(own,bookings,asked ? '' : booking,asked);
  const number = ['confirmed','checked_in','checked_out'].includes(asked?.status) ? booking : own.can_join_with;
  main.innerHTML = `<section class="frame join-page"><div class="join-form">
      <h1>Become a member</h1><p class="join-sub">Membership is added to your account. Your points start from the booking you enter here.</p>
      <div class="panel auth-panel">${form('join',`
        <label>Booking number<input name="bookingNumber" required maxlength="10" placeholder="AB123456" autocapitalize="characters" autocomplete="off" spellcheck="false" class="booking-number-field" value="${esc(number)}" aria-describedby="number-help"></label>
        <p class="muted join-help" id="number-help">It’s on your receipt. The front desk can also give it to you.</p>
        <label>Full name<input name="name" required maxlength="120" autocomplete="name" value="${esc(own?.profile.name ?? '')}"></label>
        <label>Phone number<input name="phone" type="tel" required maxlength="28" autocomplete="tel" placeholder="0803 123 4567" value="${own?.profile.phone ? '+'+esc(own.profile.phone) : ''}"></label>
        <label>Email<input type="email" value="${esc(user.email)}" readonly class="readonly-field"></label>
        <label>Your NIN<input name="nin" type="file" required accept="image/jpeg,image/png,application/pdf" aria-describedby="nin-help"></label>
        <p class="muted join-help" id="nin-help">A clear photo or PDF of your NIN slip or card. It’s stored encrypted, and only MA Luxury’s owner can open it.</p>
      `,'Become a member')}</div>
      <p class="join-foot">Want to start from a front-desk booking? <a href="/account/stays">Add it in My stays</a> first.</p></div>
    <aside class="join-side">${joinCard()}</aside></section>`;
  wire('join',async values=>{
    const file = await smallerPhoto(values.nin);
    if (file.size>4*1024*1024) throw Error('This file is over 4 MB. Take a photo of your NIN slip instead.');
    const body = new FormData();
    for (const [key,value] of Object.entries(values)) if (key!=='nin') body.set(key,value);
    body.set('nin',file);
    const response = await fetch('/api/member-join',{method:'POST',body});
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    location.href = '/account?joined=1';
  });
}
function addBookingFirst(own,bookings,number,asked) {
  const waiting = asked ?? bookings.find(stay=>stay.status==='pending');
  const why = !waiting || own.can_join_with ? '' : waiting.status==='pending'
    ? `Booking ${esc(waiting.number)} isn’t paid for yet. You can become a member once it’s confirmed. <a href="/account/stays">See my stays</a>`
    : `Booking ${esc(waiting.number)} was cancelled. Use the number of another booking.`;
  main.innerHTML = `<section class="frame join-page"><div class="join-form">
      <h1>Become a member</h1><p class="join-sub">First, add your booking to your account.</p>
      ${why ? `<p class="notice">${why}</p>` : ''}
      <div class="panel auth-panel">${form('add-booking',`
        <label>Booking number<input name="number" required maxlength="10" placeholder="AB123456" autocapitalize="characters" autocomplete="off" spellcheck="false" class="booking-number-field" value="${esc(number)}" aria-describedby="number-help"></label>
        <p class="muted join-help" id="number-help">It’s on your receipt. The front desk can also give it to you.</p>`,'Add booking')}</div>
      <p class="join-foot">${own.can_join_with ? `Or <a href="/join">join with booking ${esc(own.can_join_with)}</a>, which is already in your account.` : 'Haven’t booked yet? <a href="/stays">Browse apartments</a>. You can join after your first booking.'}</p></div>
    <aside class="join-side">${joinCard()}</aside></section>`;
  wire('add-booking',async values=>{
    const typed = cleanBookingNumber(values.number);
    if (!bookings.some(stay=>stay.number===typed)) await api('add-stay',values);
    location.href = joinPath(typed);
  });
}
const joinCard = () => `<div class="member-card" data-tier="Bronze" aria-hidden="true"><div class="member-card-top"><span class="member-mark"></span><span class="member-tier">Bronze</span></div>
    <p class="member-points"><strong>0</strong><span>points</span></p><div class="member-next"><div class="member-bar"><span style="--v:0%"></span></div><p>Bronze, Silver, Gold, Platinum</p></div></div>
  <ul class="svc-roles">${[[icon.tag,'Points on every stay','Added to your account when you pay.'],[memberViews[2][2],'Four levels','The more you spend on stays, the higher you go.'],[icon.calendar,'Your stays in one place','Bookings, payments and booking numbers.']].map(([glyph,title,text])=>`<li>${glyph}<div><strong>${title}</strong><span>${text}</span></div></li>`).join('')}</ul>`;

/* An account is for booking online; membership comes after the first booking. */
function signupPage() {
  if (user) return location.replace(user.role==='guest' ? '/account' : '/'+user.role);
  const next = params.get('next');
  main.innerHTML = `<section class="frame auth-layout portal-auth signup-page"><div class="auth-content">
    <h1>Create an account</h1><p class="portal-sub">${next?.split('?')[0]==='/join' ? 'Then add your booking number to become a member. You can join after your first booking.' : 'You need one to book online. After your first booking, you can become a member and collect points.'}</p>
    <div class="panel auth-panel">${form('signup',input('Full name','name','text','maxlength="120" autocomplete="name"')
      +input('Email address','email','email','autocomplete="email" inputmode="email" autocapitalize="off"')
      +input('Password','password','password','minlength="12" maxlength="128" autocomplete="new-password" aria-describedby="password-help"')
      +'<p class="muted join-help" id="password-help">At least 12 characters. A short sentence is easy to remember.</p>','Create account')}
      <div class="auth-alternate"><span>Already have an account?</span><a href="/account${next ? '?next='+encodeURIComponent(next) : ''}">Sign in</a></div>
      <a class="forgot-link" href="/forgot${returnToJoin() ? '?next='+encodeURIComponent(returnToJoin()) : ''}">Forgot password?</a></div></div></section>`;
  wire('signup',async values=>{
    await api('signup',values);
    const target = next?.startsWith('/') ? new URL(next,location.origin) : null;
    location.href = target?.origin===location.origin && /^\/((room|apartment)\/[a-z0-9-]+|services|join)$/.test(target.pathname) ? target.href : '/account';
  });
}

/* ── Room services: one central QR code in every apartment ── */
let servicesStay = '';
const serviceHero = (room, eyebrow, title, subtitle='') => `<div class="room-hero${room?.photo?'':' no-photo'}">${photo(room,'fetchpriority="high"','(max-width: 1100px) 100vw, 1260px')}<div class="room-hero-copy"><p class="eyebrow">${esc(eyebrow)}</p><h1>${esc(title)}</h1>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div></div>`;
// Focused bar for QR visitors: brand on the left, the signed-in person or a way back on the right.
const servicesBar = () => `<header class="svc-bar"><a class="portal-mark" href="/" aria-label="MA Luxury home"><span class="monogram" aria-hidden="true">MA</span><span class="brand-name">MA Luxury</span></a>
  ${user ? `<div class="svc-user"><span class="avatar" aria-hidden="true">${esc(user.email[0].toUpperCase())}</span><span class="svc-email" title="${esc(user.email)}">${emailHtml(user.email)}</span>${form('logout','','Sign out')}</div>`
    : '<a class="svc-link" href="/stays">Apartments</a>'}</header>`;
async function services(preferRoom='', feedback='') {
  // Staff and the owner already have a home built for this: send them there.
  if (user?.role==='staff') return location.replace('/staff');
  if (user?.role==='owner') return location.replace('/owner');
  document.body.classList.add('in-app');
  const featured = roomFor('countryside-max');
  if (!user) {
    main.innerHTML = `${servicesBar()}<section class="frame room-page svc-signin">${serviceHero(featured,'MA Luxury','Room services')}
      <section class="panel svc-card"><h2>Sign in</h2>
        ${form('svc-auth',input('Email address','email','email','autocomplete="email" inputmode="email" autocapitalize="off"')+input('Password','password','password','minlength="12" maxlength="128" autocomplete="current-password"'),'Sign in')}
        <a class="forgot-link" href="/forgot?from=services">Forgot password?</a>
      </section>
      <a class="join-strip" href="/join"><span class="member-mark" aria-hidden="true"></span><span><strong>Become a member</strong><small>For guests who have booked. You’ll need your booking number and your NIN.</small></span>${icon.arrow}</a>
      <p class="svc-foot">No booking yet? <a href="/stays">Browse apartments</a></p></section>`;
    wire('svc-auth', async values => { await api('login',values); location.reload(); });
    return;
  }
  // Back from paying for an extension: ask the server to check the payment with Bachs.
  const checkout = params.get('checkout_id');
  if (checkout) {
    history.replaceState(null,'','/services');
    params.delete('checkout_id');
    try {
      const result = await api('pay-check',{checkout});
      feedback = result.paid
        ? `Payment received. Your stay now ends ${shortDate.format(new Date(result.departure))}. Your receipt is on its way by email.`
        : 'We’re waiting for your payment to arrive. Bank transfers can take a few minutes; your new checkout is kept while it does.';
    } catch (error) { feedback = error.message; }
  }
  const data = await api('dashboard');
  const active = data.bookings.filter(b=>isConfirmedStay(b) && b.arrival<=today && b.departure>=today);
  if (!active.length) {
    const upcoming = data.bookings.filter(b=>['pending','confirmed'].includes(b.status) && b.arrival>today).at(-1);
    main.innerHTML = `${servicesBar()}<section class="frame room-page">${serviceHero(featured,'MA Luxury','Room services')}
      <section class="panel svc-card">${panelHead('No active stay')}<p class="panel-note">${upcoming
        ? `Room services open when you check in to ${esc(upcoming.roomName ?? roomName(upcoming.room))} on ${esc(fullDateLabel.format(new Date(upcoming.arrival)))}.`
        : 'Room services are for guests during their stay. Signed in with a different account? Sign out and use the one you booked with.'}</p>
        <a class="button outline" href="/account">View my stays</a></section></section>`;
    return wireLogout();
  }
  const stay = active.find(b=>b.id===servicesStay) ?? active.find(b=>b.room===preferRoom) ?? active[0];
  servicesStay = stay.id;
  const room = roomFor(stay.room);
  const name = stay.roomName ?? roomName(stay.room);
  const mine = data.reports.filter(r=>r.room===stay.room);
  const [extension,asked,member] = await Promise.all([api('extend?id='+encodeURIComponent(stay.id)).catch(()=>null),api('guest-requests'),api('membership')]);
  const requests = asked.requests.filter(item=>item.booking===stay.id);
  const firstCheckout = addDays(stay.departure,1);
  const extendFields = extension?.maxDeparture
    ? form('extend',input('New checkout','departure','date',`min="${esc(firstCheckout)}" max="${esc(extension.maxDeparture)}" value="${esc(firstCheckout)}"`)+
      '<p class="extend-quote" aria-live="polite"></p>','Continue to payment')
    : extension ? '<p class="panel-note">This stay can’t be extended. Your current checkout date still applies.</p>'
      : '<p class="panel-note">We couldn’t check availability. <button type="button" class="outline small" id="retry-extension">Try again</button></p>';
  main.innerHTML = `${servicesBar()}<section class="frame room-page">${serviceHero(room,'Room services',name,room?.type ? typeLabel(room.type) : '')}
    ${active.length>1 ? `<div class="segmented room-switch" role="group" aria-label="Your apartments">${active.map(b=>`<button type="button" data-stay="${esc(b.id)}" aria-pressed="${b.id===stay.id}">${esc(b.roomName ?? roomName(b.room))}</button>`).join('')}</div>` : ''}
    <div class="room-stay"><div><span>Your stay</span><strong>${esc(dayMonth.format(new Date(stay.arrival)))} – ${esc(dayMonth.format(new Date(stay.departure)))}</strong><small>${plural(nightsBetween(stay.arrival,stay.departure),'night')}</small></div><div><span>Checkout</span><strong>${esc(shortDate.format(new Date(stay.departure)))}</strong><small>11 a.m.</small></div></div>
    ${amountDue(stay) ? `<section class="panel extension-due">${panelHead('Pay for your extra nights')}${extensionNote(stay)}${payButton(stay)}</section>` : ''}
    <a class="join-strip" href="${member.member ? '/account/membership' : '/join'}"><span class="member-mark" aria-hidden="true"></span><span>${member.member ? `<strong>${esc(member.tier)} member</strong><small>${pointsText(member.points)} points</small>` : '<strong>Become a member</strong><small>Collect points from this stay.</small>'}</span>${icon.arrow}</a>
    <section class="panel">${panelHead('Ask for something')}${form('guest-request',requestFields(asked.kinds),'Send request')}
      ${requests.length ? `<h3 class="sub-head">Your requests</h3><ul class="list room-reports" id="guest-requests">${requests.map(item=>`<li><div class="reservation-row"><strong>${esc(item.kind)}</strong><span class="report-status" data-status="${item.status==='done'?'Resolved':'Open'}">${item.status==='done' ? 'Done' : item.status==='cancelled' ? 'Cancelled' : item.given ? 'Someone is on it' : 'Sent'}</span></div>
        <p>${esc([item.details,neededLabel(item.needed_at)].filter(Boolean).join(' · '))}</p>${item.status==='open' ? `<button type="button" class="text-button" data-request="${esc(item.id)}" data-action="cancel">Cancel request</button>` : ''}</li>`).join('')}</ul>` : ''}</section>
    <section class="panel">${panelHead('Extend your stay')}${extension?.maxDeparture ? '<p class="panel-note">Choose an available checkout date and pay online for the extra nights.</p>' : ''}${extendFields}</section>
    <section class="panel">${panelHead('Report an issue')}<p class="panel-note">Something not working in ${esc(name)}? It goes straight to management.</p>${form('report',reportFields('guest'),'Send report')}
      ${mine.length ? `<h3 class="sub-head">Your reports</h3><ul class="list room-reports">${mine.map(r=>`<li><div class="reservation-row"><strong>${esc(r.category)}</strong><span class="report-status" data-status="${esc(r.status)}">${esc(r.status)}</span></div><p>${esc(r.details)}</p></li>`).join('')}</ul>` : ''}</section>
  </section>`;
  wireLogout();
  for (const button of main.querySelectorAll('[data-stay]')) button.onclick = ()=>{ servicesStay = button.dataset.stay; services(preferRoom); };
  wirePayButtons();
  // Show what the extra nights cost as the guest picks a date.
  const extendForm = document.getElementById('extend');
  const showQuote = () => {
    const quote = room && extensionPrice(room, stay.arrival, stay.departure, extendForm.departure.value);
    const submit=extendForm.querySelector('button');
    submit.disabled = !quote;
    submit.textContent=quote?.totalKobo>0 ? 'Continue to payment' : 'Confirm new checkout';
    const amount=quote?.totalKobo ?? 0;
    const price=amount<0 ? `Stay total drops by ${naira(-amount)}` : amount===0 ? 'No extra charge' : naira(amount);
    extendForm.querySelector('.extend-quote').textContent = quote ? `${plural(nightsBetween(stay.departure, extendForm.departure.value),'extra night')} · ${price}${
      quote.discountPercent ? ` (${quote.discountPercent}% off the full stay)` : ''}` : 'Contact reception for an extension quote.';
  };
  if (extendForm) {
    extendForm.departure.addEventListener('input', showQuote);
    showQuote();
  }
  document.getElementById('retry-extension')?.addEventListener('click',()=>services(preferRoom));
  wire('extend', async (values, status) => {
    const result = await api('extend',{...values,id:stay.id,room:stay.room});
    if (result.credit) return services(preferRoom,`Checkout updated. Reception will review your ${naira(result.credit)} credit.`);
    if (result.due < 10000) return services(preferRoom,result.due ? 'Checkout updated. Contact reception about the remaining balance.' : 'Checkout updated.');
    status.textContent = 'Opening secure payment…';
    try { location.href = (await api('pay',{booking:stay.id})).url; }
    catch (error) { await services(preferRoom); toast(error.message, true); }
  });
  wire('guest-request',async values=>{ await api('guest-requests',{...values,booking:stay.id}); await services(preferRoom,'Request sent.'); });
  if (requests.length) wireRequests(document.getElementById('guest-requests'),text=>services(preferRoom,text));
  wire('report', async values => { await api('reports',{...values,room:stay.room}); await services(preferRoom,'Report sent to management.'); });
  toast(feedback);
}
function turnoverStatus(task) {
  if (task.outcome==='ready' || task.ready_at) return 'Ready';
  if (task.outcome==='damage') return 'Damage found';
  if (task.cleaning_status==='in_progress') return 'Cleaning';
  if (task.cleaning_status==='scheduled') return 'Assigned';
  return 'Awaiting assignment';
}

const cleaningLabels = {scheduled:'Scheduled',in_progress:'In progress',completed:'Completed',cancelled:'Cancelled'};
const clockLabel = new Intl.DateTimeFormat('en-GB',{dateStyle:'medium',timeStyle:'short',timeZone:'Africa/Lagos'});
const scheduledLabel = new Intl.DateTimeFormat('en-GB',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:'UTC'});
const scheduledTime = value => scheduledLabel.format(new Date('2000-01-01T'+value+':00Z'));

function cleaningList(assignments,owner=false,empty='No cleaning assignments.') {
  if (!assignments.length) return `<p class="muted">${empty}</p>`;
  return `<ul class="list cleaning-list">${assignments.map(shift=>{
    const room = shift.roomName ?? roomName(shift.room);
    const missed = shift.status==='scheduled' && shift.work_date<today;
    const action = owner && shift.status==='scheduled' ? ['cancel','Cancel assignment']
      : !owner && shift.status==='scheduled' && shift.work_date===today ? ['clock-in','Clock in']
      : !owner && shift.status==='in_progress' ? ['clock-out','Clock out'] : null;
    const linkedFinish = action?.[0]==='clock-out' && shift.turnover;
    return `<li><div class="reservation-row"><strong>${esc(room)}${shift.turnover?' · Checkout clean':''}</strong><span class="booking-status" data-status="${shift.outcome==='damage'||shift.status==='scheduled'?'pending':'confirmed'}">${missed?'Missed':shift.outcome?turnoverStatus(shift):esc(cleaningLabels[shift.status])}</span></div>
      <p>${fullDateLabel.format(new Date(shift.work_date))} · ${scheduledTime(shift.start_time)} to ${scheduledTime(shift.end_time)}</p>
      ${owner ? `<small>${esc(shift.staffEmail)}</small>` : ''}
      ${shift.instructions ? `<p>${esc(shift.instructions)}</p>` : ''}
      ${shift.clock_in ? `<p><strong>Clocked in</strong> ${clockLabel.format(new Date(shift.clock_in))}</p>` : ''}
      ${shift.clock_out ? `<p><strong>Clocked out</strong> ${clockLabel.format(new Date(shift.clock_out))}</p>` : ''}
      ${linkedFinish ? form('clean-'+shift.id,
        '<label>Room condition<select name="outcome" required><option value="">Choose the outcome</option><option value="ready">Ready</option><option value="damage">Damage found</option></select></label>'+
        '<label class="cleaning-damage" hidden>Describe the damage<textarea name="details" maxlength="2000" disabled></textarea></label>',
        'Clock out and finish') : action ? form('clean-'+shift.id,'',action[1]).replace('<form ',`<form data-action="${action[0]}" `) : ''}
    </li>`;
  }).join('')}</ul>`;
}
function wireCleaningActions(assignments,owner,refresh) {
  for (const shift of assignments) {
    const formId = 'clean-'+shift.id;
    const formElement = document.getElementById(formId);
    const outcome = formElement?.elements.outcome;
    if (outcome) outcome.onchange = ()=>{
      const details = formElement.elements.details;
      details.closest('label').hidden = outcome.value!=='damage';
      details.disabled = outcome.value!=='damage';
      details.required = outcome.value==='damage';
    };
    wire(formId,async values=>{
      const action = owner ? 'cancel' : shift.status==='in_progress' ? 'clock-out' : 'clock-in';
      if (owner && !confirm('Cancel this cleaning assignment?')) return;
      await api('cleaning-action',{...values,id:shift.id,action});
      const feedback = values.outcome==='ready' ? 'Clock-out recorded. Room marked ready.'
        : values.outcome==='damage' ? 'Clock-out recorded. Damage report sent to management.'
        : action==='clock-in' ? 'Clock-in recorded.' : owner ? 'Cleaning assignment cancelled.' : 'Clock-out recorded.';
      await refresh(feedback);
    });
  }
}

// For security at the gate: who is arriving or staying, in which apartment, and their ID to check against.
const idLabels = {nin:'NIN',passport:'Passport',drivers_license:'Driver’s licence'};
function gatePanel({guests,today:day}) {
  const when = g => g.status==='checked_in' ? `Staying until ${rateDay(g.departure)}` : g.arrival<day ? `Due since ${rateDay(g.arrival)}, until ${rateDay(g.departure)}`
    : `${g.arrival===day ? 'Arrives today' : 'Arrives tomorrow'}, until ${rateDay(g.departure)}`;
  const idButtons = (g,person,type) => type ? `<span class="gate-id"><span>${esc(idLabels[type])}</span>
    <button type="button" class="outline small" data-gate-number="${esc(g.id)}" data-person="${person}">Show number</button>
    <a class="button outline small" href="/api/booking-id?booking=${encodeURIComponent(g.id)}&person=${person}" download>ID photo</a></span>` : '<span class="muted">No ID on file. Ask to see one.</span>';
  return `<section class="panel" id="gate">${panelHead('Guests to check',`<span class="panel-count">${guests.length}</span>`)}
    ${guests.length ? `<ul class="list gate-list">${guests.map(g=>`<li>
      <div class="reservation-row"><strong>${esc(g.guest_name ?? 'Guest')}</strong><strong class="gate-room">${esc(g.roomName ?? roomName(g.room))}</strong></div>
      <p>${esc(when(g))} · ${esc(plural(g.guest_count,'guest'))}${g.number ? ` · Booking <b class="booking-number">${esc(g.number)}</b>` : ''}${g.phone ? ` · <a href="tel:+${esc(g.phone)}">+${esc(g.phone)}</a>` : ''}</p>
      ${idButtons(g,1,g.id_type)}
      ${g.others.map(o=>`<div class="gate-other"><strong>${esc(o.guest_name)}</strong>${idButtons(g,o.person,o.id_type)}</div>`).join('')}</li>`).join('')}</ul>
      <p class="muted">Check each guest against their ID before they go in. Every ID you open is noted in the log book.</p>`
      : emptyState('Nobody is arriving today or tomorrow, and nobody is staying now.')}</section>`;
}
function wireGate() {
  document.getElementById('gate')?.addEventListener('click',async event=>{
    const button = event.target.closest('[data-gate-number]');
    if (!button) return;
    button.disabled = true;
    try {
      const {number} = await api(`booking-id?view=number&booking=${encodeURIComponent(button.dataset.gateNumber)}&person=${button.dataset.person}`);
      const shown = document.createElement('strong'); shown.className = 'gate-number'; shown.textContent = number || 'Not typed in';
      button.replaceWith(shown);
    } catch (error) { toast(error.message,true); button.disabled = false; }
  });
}
async function staff(feedback='') {
  const atGate = ['security','manager'].includes(user.staff_role);
  const [data,schedule,hours,asked,gate] = await Promise.all([api('dashboard'),api('cleaning'),api('shifts'),api('guest-requests'),atGate ? api('gate').catch(()=>null) : null]);
  const mine = asked.requests.filter(item=>item.status==='open' && (!isManager() || item.staff===user.id));
  today = schedule.today;
  const upcoming = schedule.assignments.filter(shift=>shift.status==='in_progress' || (shift.status==='scheduled' && shift.work_date>=schedule.today));
  const history = schedule.assignments.filter(shift=>!upcoming.includes(shift)).reverse();
  const now = upcoming.filter(shift=>shift.status==='in_progress' || shift.work_date===schedule.today);
  const later = upcoming.filter(shift=>!now.includes(shift));
  main.innerHTML = appShell({nav:staffNav(), role:'Staff', title:'Cleaning schedule', actions:isManager() ? newBookingButton() : '', detail:esc(fullDateLabel.format(new Date(schedule.today)))+' · Lagos time', content:`
      ${dayPanel(hours)}
      ${gate ? gatePanel(gate) : ''}
      ${mine.length ? `<section class="panel" id="my-requests">${panelHead('Guest requests for you',`<span class="panel-count">${mine.length}</span>`)}<ul class="rows request-rows">${mine.map(item=>requestRow(item)).join('')}</ul></section>` : ''}
      <section id="staff-schedule" class="panel">${panelHead('Today',`<span class="panel-count">${now.length}</span>`)}
        ${cleaningList(now,false,'Nothing scheduled for today.')}
        ${later.length ? `<h3 class="sub-head">Coming up <span>${later.length}</span></h3>${cleaningList(later)}` : ''}
        ${history.length ? `<details class="cleaning-history"><summary>Past assignments</summary>${cleaningList(history)}</details>` : ''}
      </section>
      <div class="split"><section id="file-report" class="panel">${panelHead('Report an issue')}${form('staff-report',
        `<label>Apartment or area<select name="room" required><option value="">Choose where the issue is</option>${options(data.partnerRooms)}<option value="property-surroundings">Property surroundings (outside, shared areas)</option></select></label>`+
        reportFields('staff'),'Submit report')}</section><section id="staff-history" class="panel">${panelHead('My reports',`<span class="panel-count">${data.reports.length}</span>`)}${reports(data.reports)}</section></div>`});
  wireLogout();
  toast(feedback);
  wireCleaningActions([...now,...later],false,staff);
  wireGate();
  const report = document.getElementById('staff-report');
  report.elements.room.onchange = ()=>{
    if (report.elements.room.value==='property-surroundings') report.elements.category.value='Environment';
  };
  if (mine.length) wireRequests(document.getElementById('my-requests'),staff);
  wire('shift-start',async()=>{ await api('shifts',{action:'start'}); await staff('You’re at work. Have a good day.'); });
  wire('shift-finish',async values=>{ await api('shifts',{...values,action:'finish'}); await staff('Work finished. Your hours are saved.'); });
  if (location.hash && !staff.scrolled) { staff.scrolled = true; main.querySelector(location.hash.replace(/[^#\w-]/g,''))?.scrollIntoView({block:'start'}); }
  wire('staff-report',async values=>{ await api('reports',values); await staff('Report sent to management.'); });
}

async function housekeeping(feedback='') {
  const [schedule,directory] = await Promise.all([api('cleaning'),api('staff-directory')]);
  today = schedule.today;
  const selected = schedule.turnovers.find(task=>task.booking===params.get('turnover') && !task.assignment);
  const queue = schedule.turnovers.length ? `<ul class="list turnover-list">${schedule.turnovers.map(task=>`<li>
    <div class="reservation-row"><strong>${esc(task.roomName ?? roomName(task.room))}</strong><span class="booking-status" data-status="pending">${turnoverStatus(task)}</span></div>
    <p>Checkout ${dateLabel.format(new Date(task.departure))} · ${esc(bookingReference(task))}</p>
    ${!task.assignment ? `<a class="button outline" href="/owner/housekeeping?turnover=${encodeURIComponent(task.booking)}#assign-cleaning">Assign cleaning</a>` : ''}
    ${task.outcome==='damage' ? (task.report_status==='Resolved'
      ? form('turnover-ready-'+task.assignment,'','Mark room ready')
      : '<a class="date-link" href="/owner/reports">Review damage report</a>') : ''}
  </li>`).join('')}</ul>` : emptyState('No rooms waiting. New checkouts appear here automatically.');
  const activeStaff = directory.staff.filter(member=>member.status==='active');
  const assignments = schedule.assignments.filter(shift=>shift.status!=='cancelled');
  const upcoming = assignments.filter(shift=>shift.work_date>=schedule.today || shift.status==='in_progress');
  const history = schedule.assignments.filter(shift=>!upcoming.includes(shift)).reverse();
  main.innerHTML = ownerShell('Cleaning',`
    <section class="panel">${panelHead('Checkout cleaning queue',`<span class="panel-count">${schedule.turnovers.length}</span>`)}${queue}</section>
    <div class="split"><section class="panel" id="assign-cleaning">${panelHead(selected?'Assign checkout cleaning':'Assign a cleaning')}${activeStaff.length ? form('cleaning-assignment',
      `<label>Staff member<select name="staff" required><option value="">Choose staff</option>${activeStaff.map(member=>`<option value="${esc(member.id)}">${esc(member.email)}${directory.roles?.[member.role] ? ' · '+esc(directory.roles[member.role]) : ''}</option>`).join('')}</select></label>
      ${selected ? `<p><strong>${esc(selected.roomName ?? roomName(selected.room))}</strong></p><input type="hidden" name="turnover" value="${esc(selected.booking)}">`
        : `<label>Apartment<select name="room" required><option value="">Choose an apartment</option>${options(schedule.partnerRooms)}</select></label>`}
      ${input('Cleaning date','workDate','date',`min="${today}" value="${today}"`)}
      <div class="fields">${input('Start (Lagos time)','start','time')}${input('End (Lagos time)','end','time')}</div>
      <label><span>Instructions <span class="muted">(optional)</span></span><textarea name="instructions" maxlength="500"></textarea></label>`,'Assign cleaning')
      : '<p class="muted">A staff member must activate their account before you can assign a cleaning.</p><a class="button outline" href="/owner/staff">Staff accounts</a>'}</section>
    <section class="panel">${panelHead('Upcoming and active')}${cleaningList(upcoming,true,'No cleanings scheduled.')}
      ${history.length?`<details class="cleaning-history"><summary>Past and cancelled assignments</summary>${cleaningList(history,true)}</details>`:''}
    </section></div>`,{detail:'Times are in Lagos time.'});
  wireLogout();
  toast(feedback);
  wire('cleaning-assignment',async values=>{ await api('cleaning-assignment',values); await housekeeping('Cleaning assigned.'); });
  wireCleaningActions(schedule.assignments,true,housekeeping);
  for (const task of schedule.turnovers) wire('turnover-ready-'+task.assignment,async()=>{
    await api('cleaning-action',{id:task.assignment,action:'mark-ready'});
    await housekeeping('Room marked ready.');
  });
}

/* ── Owner console ── */
const addDays = (iso, count) => new Date(Date.parse(iso)+count*dayMs).toISOString().slice(0,10);
const nightsBetween = (from, to) => Math.round((Date.parse(to)-Date.parse(from))/dayMs);
const shortDate = new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'});
const dayMonth = new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',timeZone:'UTC'});
const keepTogether = text => text.replaceAll(' ','\u00a0');   // a date never splits across lines; the range may break at the dash
const stayRange = b => `${keepTogether(shortDate.format(new Date(b.arrival)))} – ${keepTogether(shortDate.format(new Date(b.departure)))}`;
const plural = (count, one, many=one+'s') => `${count} ${count===1?one:many}`;


async function loadOwnerBookings() {
  const data = await api('dashboard');
  const guests = new Map();
  for (const guest of data.additionalGuests) {
    if (!guests.has(guest.booking)) guests.set(guest.booking,[]);
    guests.get(guest.booking).push(guest);
  }
  const all = data.bookings.map(booking=>({...booking,additionalGuests:guests.get(booking.id) ?? [],notes:data.notes.filter(entry=>entry.booking===booking.id)}));
  return {...data, all, stays:all.filter(b=>b.status!=='blocked'), blocks:all.filter(b=>b.status==='blocked')};
}
function ownerPrimary(b) {
  const small = 'small';
  if (b.status==='pending' && b.departure>today) return `<a class="button ${small}" href="${esc(financeLink({customer:b.account,booking:b.id}))}">Record payment</a>`;
  if (b.status==='confirmed' && b.arrival<=today && b.departure>today) return `<button type="button" class="${small}" data-booking-id="${esc(b.id)}" data-booking-action="check-in">Check in</button>`;
  if (b.status==='checked_in' && b.departure<=today) return `<button type="button" class="${small}" data-booking-id="${esc(b.id)}" data-booking-action="check-out">Check out</button>`;
  if (b.status==='blocked') return `<button type="button" class="outline ${small}" data-booking-id="${esc(b.id)}" data-booking-action="remove-block">Remove block</button>`;
  return '';
}
const balanceDue = b => (b.walk_in ? b.status!=='cancelled' : ['confirmed','checked_in'].includes(b.status)) && b.quoted_kobo ? Math.max(0,b.quoted_kobo-(b.paid_kobo ?? 0)) : 0;
function ownerMore(b) {
  if (b.status==='blocked') return '';
  const facts = [
    b.walk_in ? ['Added by', b.recorded_by] : ['Booked by', b.email],
    (b.phone ?? b.whatsapp) && ['Phone', '+'+(b.phone ?? b.whatsapp)],
    b.walk_in && b.email && ['Email', b.email],
    ['Paid', naira(b.paid_kobo ?? 0)],
    b.walk_in && b.note && ['Note', b.note],
    b.guest_name && !b.walk_in && ['Staying guest', b.guest_name+(b.booked_for==='someone_else' ? ' (booked for them)' : '')],
    b.quoted_kobo && ['Priced', b.priced_through===b.departure ? naira(b.quoted_kobo)+' for the full stay' : naira(b.quoted_kobo)+' through '+dateLabel.format(new Date(b.priced_through))],
  ].filter(Boolean);
  const cancel = ['pending','confirmed'].includes(b.status) || (b.walk_in && b.status==='checked_in')
    ? `<button type="button" class="outline small danger" data-booking-id="${esc(b.id)}" data-booking-action="cancel" data-paid="${b.paid_kobo ?? 0}">Cancel booking</button>` : '';
  const noShow = b.status==='confirmed' && b.arrival<=today ? `<button type="button" class="outline small" data-booking-id="${esc(b.id)}" data-booking-action="no-show">Guest didn’t come</button>`
    : b.no_show_at && b.departure>today ? `<button type="button" class="outline small" data-booking-id="${esc(b.id)}" data-booking-action="undo-no-show">Undo no-show</button>` : '';
  const block = user.role==='owner' && b.guest_name && !b.blocked?.sure ? `<a class="button outline small" href="/owner/blocked?${esc(new URLSearchParams(Object.entries({name:b.guest_name,phone:b.phone ?? b.whatsapp,email:b.email}).filter(([,value])=>value)))}">Block guest</a>` : '';
  // Any booking with a price, made at the desk or online, old or new: the invoice is drawn from what it says now.
  const invoice = b.quoted_kobo && !['cancelled','blocked'].includes(b.status) ? `<button type="button" class="outline small" data-booking-invoice="${esc(b.id)}">${icon.download}<span>Download invoice</span></button>${invoiceEmail(b.id,b.email)}` : '';
  const pay = user.role==='owner' && (b.walk_in || balanceDue(b))
    ? `<a class="button outline small" href="${esc(financeLink({customer:b.account,booking:b.id}))}">${balanceDue(b) ? 'Record payment' : 'View in Finances'}</a>` : '';
  const notes = (b.notes ?? []).map(entry=>`<p class="stay-log"><span class="log-kind" data-kind="${entry.kind}">${logKinds[entry.kind]}</span>${esc(entry.details)} <small>${esc(clockLabel.format(new Date(entry.created)))}</small></p>`).join('');
  return `${b.blocked ? `<p class="blocked-note">${icon.ban}<span><strong>${b.blocked.sure ? 'This guest is blocked' : 'A blocked guest has this name'}</strong> ${esc(b.blocked.reason)}</span></p>` : ''}<dl class="row-facts">${facts.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    ${notes}${identityControls(b)}${bookingChange(b)}${invoice || pay || noShow || block || cancel ? `<div class="row-danger">${invoice}${pay}${noShow}${cancel}${block}</div>` : ''}`;
}
function bookingRow(b, groups='', directory=false) {
  const name = b.roomName ?? roomName(b.room);
  const block = b.status==='blocked';
  const more = ownerMore(b);
  const source = b.walk_in ? 'Manual' : 'Website';
  const search = [name,b.email,b.guest_name,bookingReference(b),oldReference(b.id),b.reason,b.phone,!block && source,b.walk_in && 'walk-in'].filter(Boolean).join(' ').toLowerCase();
  return `<li class="row" data-groups="${groups}" data-search="${esc(search)}"${b.status==='cancelled' ? ' data-cancelled' : ''}>
    <div class="row-main"><strong>${esc(directory ? b.guest_name ?? name : name)}${!block && (directory || b.walk_in || groups==='online') ? ` <span class="tag">${source}</span>` : ''}${b.blocked ? ` <span class="tag tag-warn">${b.blocked.sure ? 'Blocked guest' : 'Check name'}</span>` : ''}</strong><span class="row-sub">${esc(directory ? b.guest_name ? name : '' : block ? b.reason : b.guest_name ?? b.email)}</span>${directory && b.email ? `<span class="row-sub">${emailHtml(b.email)}</span>` : ''}${b.number ? `<span class="row-number">Booking number <b class="booking-number">${esc(b.number)}</b></span>` : ''}</div>
    <div class="row-dates"><span>${stayRange(b)}</span><small>${nightLabel(nightsBetween(b.arrival,b.departure))}${b.guest_count?' · '+guestLabel(b.guest_count):''}</small></div>
    <div class="row-amount">${b.quoted_kobo ? `<span>${esc(naira(b.quoted_kobo))}</span><small>${balanceDue(b) ? esc(naira(balanceDue(b)))+' to pay' : b.priced_through===b.departure?'Stay total':'Partly priced'}</small>` : (block ? '' : '<small>No quote</small>')}${directory ? `<small>${esc(naira(b.paid_kobo ?? 0))} recorded</small>` : ''}</div>
    <div class="row-status"><span class="booking-status" data-status="${esc(b.status)}">${esc(statusLabel(b))}</span>${b.status==='pending' && b.hold_until ? `<small>Held until ${esc(holdLabel(b.hold_until))}</small>` : ''}</div>
    <div class="row-actions">${ownerPrimary(b)}${more ? `<button type="button" class="${directory ? 'button outline small' : 'icon-button'} row-toggle" aria-expanded="false" aria-label="${directory ? 'Manage' : 'Details for'} ${esc(name)}, ${esc(stayRange(b))}">${directory ? 'Manage' : icon.down}</button>` : ''}</div>
    ${more ? `<div class="row-more" hidden>${more}</div>` : ''}
  </li>`;
}
const rowsHead = cols => `<div class="rows-head" aria-hidden="true">${cols.map(c=>`<span>${c}</span>`).join('')}</div>`;
function bookingRows(list, empty, groupsFor, head=['Apartment and guest','Dates','Amount','Status',''], directory=false) {
  if (!list.length) return emptyState(empty);
  return `<div class="rows-wrap">${rowsHead(head)}
    <ul class="rows">${list.map(b=>bookingRow(b,groupsFor?.(b) ?? '',directory)).join('')}</ul></div>`;
}
function wireBookingActions(root, refresh) {
  wireBookingChanges(root,refresh);
  let busy = false;
  root.addEventListener('click',async event=>{
    const toggle = event.target.closest('.row-toggle');
    if (toggle) {
      const panel = toggle.closest('.row').querySelector('.row-more');
      const open = toggle.getAttribute('aria-expanded')!=='true';
      toggle.setAttribute('aria-expanded',String(open));
      panel.hidden = !open;
      if (open && toggle.classList.contains('button')) {
        const editor = panel.querySelector('.walk-in-change');
        if (editor) editor.open = true;
      }
      return;
    }
    const identity = event.target.closest('[data-identity-action]');
    if (identity) {
      const result = identity.closest('.identity-controls').querySelector('.identity-result');
      const {identityAction,identityBooking,identityPerson} = identity.dataset;
      if (identityAction==='remove' && !confirm('Permanently remove all uploaded IDs and NINs from this booking?')) return;
      identity.disabled = true;
      try {
        if (identityAction==='number') {
          if (identity.textContent==='Hide NIN') { result.textContent=''; identity.textContent='Show NIN'; }
          else {
            const {number} = await api('booking-id?view=number&booking='+identityBooking+'&person='+identityPerson);
            result.textContent = number ? 'NIN '+number : 'No NIN recorded.';
            identity.textContent = 'Hide NIN';
          }
        } else {
          await api('booking-id',{booking:decodeURIComponent(identityBooking)});
          await refresh('Guest IDs removed.');
        }
      } catch (error) { result.textContent = error.message; }
      finally { identity.disabled = false; }
      return;
    }
    const button = event.target.closest('[data-booking-action]');
    if (!button || busy) return;
    const {bookingAction, bookingId} = button.dataset;
    const number = button.closest('.row')?.querySelector('.booking-number')?.textContent;
    const paidSoFar = bookingAction==='cancel' ? Number(button.dataset.paid || 0) : 0;
    if (bookingAction==='cancel' && !confirm(paidSoFar ? `Cancel this booking and release its dates? The ${naira(paidSoFar)} the guest paid will be recorded as refunded.` : 'Cancel this booking and release its dates?')) return;
    if (bookingAction==='no-show' && !confirm('Mark this guest as a no-show? The dates open up for other customers. You can undo it if the guest turns up and the dates are still free.')) return;
    if (bookingAction==='remove-block' && !confirm('Remove this repair block and release its dates?')) return;
    busy = true;
    button.disabled = true;
    try {
      const result = await api('booking-action',{id:bookingId,action:bookingAction});
      await refresh(bookingAction==='remove-block' ? 'Repair block removed.' : result.noShow ? 'Marked as a no-show. The dates are free again.' : bookingAction==='check-in' && number ? `Checked in. Give the guest their booking number: ${number}` : 'Booking updated · '+bookingLabels[result.status]);
    } catch (error) {
      toast(error.message,true);
    } finally {
      busy = false;
      button.disabled = false;
    }
  });
}
function wireFilter(root, initial, emptyId) {
  const tabs = [...root.querySelectorAll('[data-filter]')];
  const search = root.querySelector('[data-search-input]');
  const rows = [...root.querySelectorAll('.rows > .row')];
  let current = tabs.some(tab=>tab.dataset.filter===initial) ? initial : tabs[0]?.dataset.filter;
  // Cancelled bookings stay out of the lists unless "Show cancelled bookings" is on (cancelledSwitch).
  const showCancelled = root.querySelector('[data-show-cancelled]');
  if (showCancelled && new URL(location.href).searchParams.get('cancelled')==='shown') showCancelled.checked = true;
  function apply() {
    const term = search?.value.trim().toLowerCase() ?? '';
    let shown = 0, cancelledMatches = 0;
    for (const row of rows) {
      const matches = row.dataset.groups.split(' ').includes(current) && (!term || row.dataset.search.includes(term));
      const tucked = row.hasAttribute('data-cancelled') && showCancelled && !showCancelled.checked;
      row.hidden = !matches || tucked;
      if (!row.hidden) shown++;
      else if (matches && tucked) cancelledMatches++;
    }
    const hint = root.querySelector('[data-cancelled-hint]');
    if (hint) {
      hint.hidden = !(term && cancelledMatches);
      hint.textContent = `${plural(cancelledMatches,'cancelled booking')} ${cancelledMatches===1 ? 'matches' : 'match'}${shown ? ' too' : ''}. Turn on Show cancelled bookings to see ${cancelledMatches===1 ? 'it' : 'them'}.`;
    }
    for (const tab of tabs) tab.setAttribute('aria-pressed',String(tab.dataset.filter===current));
    const empty = document.getElementById(emptyId);
    if (empty) empty.hidden = shown>0;
    root.querySelector('.rows-head')?.toggleAttribute('hidden',shown===0);
    const url = new URL(location.href);
    url.searchParams.set('view',current);
    if (term) url.searchParams.set('q',term); else url.searchParams.delete('q');
    if (showCancelled?.checked) url.searchParams.set('cancelled','shown'); else url.searchParams.delete('cancelled');
    history.replaceState(null,'',url);
  }
  for (const tab of tabs) tab.addEventListener('click',()=>{ current = tab.dataset.filter; apply(); });
  search?.addEventListener('input',apply);
  showCancelled?.addEventListener('change',apply);
  apply();
}
// The switch that brings cancelled bookings back into a list (wireFilter), and the note when a search only finds them there.
const cancelledSwitch = count => count ? `<div class="cancelled-switch"><label class="payment-checkbox"><input type="checkbox" data-show-cancelled>
    <span>Show cancelled bookings <span class="count">${count}</span></span></label><p class="muted" data-cancelled-hint hidden></p></div>` : '';
const filterTabs = (tabs, counts) => `<div class="segmented" role="group" aria-label="Filter">${tabs.map(([key,label])=>
  `<button type="button" data-filter="${key}" aria-pressed="false">${label}<span class="count">${counts[key] ?? 0}</span></button>`).join('')}</div>`;
const searchBox = (placeholder, value='') => `<label class="search">${icon.search}<span class="visually-hidden">Search</span><input type="search" data-search-input placeholder="${placeholder}" value="${esc(value)}"></label>`;

const unitStates = {free:'Free', occupied:'Booked', held:'Held', blocked:'Blocked', conflict:'Overlap'};
const calendarSources = {website:'Website',desk:'Front desk',marketplace:'Make It Sell',sheet:'Booking sheet',repair:'Maintenance'};
const sourceCodes = {website:'Web',desk:'Desk',marketplace:'MIS',sheet:'Sheet',repair:'Fix'};
const calendarPanel = () => `<section class="panel unit-calendar" id="availability-calendar" aria-label="Live occupancy">
  ${panelHead('Live occupancy','<div class="unit-update"><span role="status">Loading…</span><button type="button" class="text-button" data-refresh>Refresh</button></div>')}
  <div class="unit-toolbar">
    <div class="unit-dates">
      <button type="button" class="icon-button" data-step="-14" aria-label="Previous fortnight">${chevron('left')}</button>
      <input type="date" min="${today}" max="${addDays(today,730)}" value="${today}" aria-label="Calendar start">
      <button type="button" class="icon-button" data-step="14" aria-label="Next fortnight">${chevron('right')}</button>
      <button type="button" class="text-button" data-today>Today</button>
    </div>
    <div class="unit-legend">${Object.entries(unitStates).map(([state,label])=>`<span data-unit-state="${state}">${label}</span>`).join('')}</div>
  </div>
  <div class="unit-scroll" tabindex="0" role="region" aria-label="Physical units by night"></div>
  <div class="unit-detail" aria-live="polite"></div>
  <p class="panel-note">A connecting Max takes both the two-bedroom and studio. Free counts cover MA Luxury only. MIS means Make It Sell. Check room readiness before check-in.</p>
</section>`;

const calendarDay = new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'});
function calendarGrid({units,days,today}) {
  const header = days.map(({day})=>`<th scope="col" ${day===today?'aria-current="date"':''}>
    <small>${calendarDay.format(new Date(day))}</small>${day.slice(-2)}
    <span class="visually-hidden">${dayMonth.format(new Date(day)).slice(2)}</span></th>`).join('');
  const rows=units.map((unit,i)=>`<tr><th scope="row">${esc(unit.name)}${unit.partner?'<small>Partner</small>':''}</th>
    ${days.map(({day,cells},j)=>{
      const {state,events}=cells[i], event=events[0];
      const label = [unit.name, dateLabel.format(new Date(day)),unitStates[state],...events.map(e=>calendarSources[e.source])].join(' · ');
      const code = state==='conflict' ? '!' : event ? sourceCodes[event.source] : state==='free' ? '·' : '–';
      return `<td><button type="button" data-unit-state="${state}" data-row="${i}" data-col="${j}" aria-label="${esc(label)}" title="${esc(label)}">${code}</button></td>`;
    }).join('')}</tr>`).join('');
  return `<table><thead><tr><th scope="col">${esc(dayMonth.format(new Date(days[0].day)))} – ${esc(dayMonth.format(new Date(days.at(-1).day)))}</th>${header}</tr></thead>
    <tbody>${rows}</tbody><tfoot><tr><th scope="row">Free units</th>${days.map(({counts})=>`<td>${counts.free}</td>`).join('')}</tr></tfoot></table>`;
}
function calendarDetail(unit,night,cell) {
  const title=`<strong>${esc(unit.name)} · ${esc(shortDate.format(new Date(night.day)))}</strong>`;
  if (cell.state==='free') {
    const query=new URLSearchParams({room:unit.room,arrival:night.day,departure:addDays(night.day,1)});
    return title+`<span>Free for this night</span><a href="${deskPath('new-booking')}?${esc(query)}">New booking →</a>`;
  }
  if (!cell.events.length) return title+'<span>Unpublished partner listing</span>';
  return title+(cell.state==='conflict' ? '<strong>Check overlapping reservations</strong>' : '')+cell.events.map(event=>{
    const details = [calendarSources[event.source], event.layout, event.extension?'Extension hold':
      event.status==='checked_in'?'Checked in':event.source==='sheet'?'Reserved':unitStates[cell.state==='conflict'? 'occupied':cell.state],
      stayRange(event),event.until && 'Held until '+holdLabel(event.until)].filter(Boolean);
    const link=event.number && user.role==='owner' ? ` <a href="/owner/bookings?view=all&amp;q=${encodeURIComponent(event.number)}">${esc(event.number)} →</a>` : '';
    return `<span>${esc(details.join(' · '))}${link}</span>`;
  }).join('');
}

// Only the live panel refreshes. Leave desk forms, filters and scroll position alone.
let stopCalendar;
function wireCalendar() {
  stopCalendar?.();
  const panel=document.getElementById('availability-calendar');
  const picker=panel.querySelector('input'), grid=panel.querySelector('.unit-scroll');
  const detail=panel.querySelector('.unit-detail'), status=panel.querySelector('[role=status]');
  const tonight=document.querySelector('[data-occupied-tonight]');
  let current, selected, sequence=0, timer;
  const describe = () => {
    grid.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
    const i=current.units.findIndex(unit=>unit.id===selected?.unit);
    const j=current.days.findIndex(night=>night.day===selected?.day);
    if (i<0 || j<0) {
      detail.textContent='Select a night to view its booking channel or start a reservation.';
      return;
    }
    grid.querySelector(`[data-row="${i}"][data-col="${j}"]`).setAttribute('aria-pressed','true');
    detail.innerHTML=calendarDetail(current.units[i],current.days[j],current.days[j].cells[i]);
  };
  grid.onclick=event=>{
    const button=event.target.closest('button[data-row]');
    if (!button || !current) return;
    selected={unit:current.units[button.dataset.row].id,day:current.days[button.dataset.col].day};
    describe();
  };
  async function refresh(from=picker.value) {
    if (!panel.isConnected) return stop();
    clearTimeout(timer);
    const request=++sequence;
    if (!validDate(from) || from<picker.min || from>picker.max) from=picker.min;
    const changing=current?.days[0].day!==from;
    if (changing) {
      picker.value=from;
      grid.textContent=''; detail.textContent=''; current=null; selected=null;
      status.textContent='Loading…';
    }
    try {
      const next=await api('live-calendar'+(from===picker.min?'':'?from='+from));
      if (request!==sequence || !panel.isConnected) return;
      picker.min=next.today; picker.max=addDays(next.today,730); picker.value=next.days[0].day;
      panel.querySelector('[data-step="-14"]').disabled=picker.value<=picker.min;
      panel.querySelector('[data-step="14"]').disabled=picker.value>=picker.max;
      const count=next.units.filter(u=>!u.partner).length;
      if (tonight) {
        tonight.textContent=`${next.tonight.occupied} of ${count}`;
        tonight.nextElementSibling.textContent=plural(next.bookingsTonight,'booking')+' · '+plural(next.tonight.free,'free unit');
      }
      if (JSON.stringify(current)!==JSON.stringify(next)) {
        const focused=grid.contains(document.activeElement) && document.activeElement.dataset;
        current=next;
        grid.innerHTML=calendarGrid(current);
        if (changing) grid.scrollLeft=0;
        describe();
        if (focused?.row) grid.querySelector(`[data-row="${focused.row}"][data-col="${focused.col}"]`)?.focus({preventScroll:true});
      }
      status.textContent='Updated '+new Date().toLocaleTimeString('en-GB',{timeZone:'Africa/Lagos'})+' WAT';
    } catch {
      if (request!==sequence) return;
      status.textContent='Update failed. Check your connection and refresh.';
      current=null; grid.textContent=''; detail.textContent='';
      if (tonight) { tonight.textContent='—'; tonight.nextElementSibling.textContent='Update failed'; }
    } finally {
      if (request===sequence && !document.hidden) timer=setTimeout(()=>refresh(),30000);
    }
  }
  const visibility=()=>{ if (document.hidden) clearTimeout(timer); else refresh(); };
  function stop() { ++sequence; clearTimeout(timer); document.removeEventListener('visibilitychange',visibility); }
  stopCalendar=stop;
  document.addEventListener('visibilitychange',visibility);
  picker.onchange=()=>refresh();
  panel.querySelector('[data-refresh]').onclick=()=>refresh();
  panel.querySelector('[data-today]').onclick=()=>refresh(picker.min);
  for (const button of panel.querySelectorAll('[data-step]')) button.onclick=()=>{
    const day=addDays(validDate(picker.value)?picker.value:picker.min, Number(button.dataset.step));
    refresh(day<picker.min ? picker.min : day>picker.max ? picker.max : day);
  };
  refresh();
}

// Only for moves saved on 16 Dec 2026, when managers' answers still waited for the owner. Nothing new is added here.
function movedPanel(moves) {
  if (!moves.length) return '';
  const ask = (move,part,text,answers) => `<div class="move-ask" data-move="${esc(move.id)}" data-part="${part}"><p>${text}</p>
    <div>${answers.map(([answer,label,kind])=>`<button type="button" class="${kind} small" data-answer-move="${answer}">${esc(label)}</button>`).join('')}</div></div>`;
  return `<section class="panel" id="moved">${panelHead('Moved bookings',`<span class="panel-count">${moves.length}</span>`)}
    <ul class="list">${moves.map(move=>`<li><strong>${esc(move.guest)}</strong>
      <p>${move.from_room===move.to_room ? `${esc(roomName(move.room))}, booking changed` : `Moved from ${esc(roomName(move.from_room))} to ${esc(roomName(move.to_room))}`} by ${esc(move.moved_by)}. ${stayRange(move)}</p>
      ${move.price_state!=='open' ? '' : move.extra_kobo
        ? ask(move,'price',`Guest paid <strong>${esc(naira(move.extra_kobo))}</strong> extra by ${esc((paymentMethodLabels[move.method] ?? '').replace(/^[BC]/,c=>c.toLowerCase()))}. Add it to Finances?`,[['approve','Approve',''],['decline','Decline','outline']])
        : ask(move,'price',`New price <strong>${esc(naira(move.total_kobo))}</strong>${move.quoted_kobo ? `, now ${esc(naira(move.quoted_kobo))}` : ''}. Use it?`,[['approve','Approve',''],['decline','Decline','outline']])}
      ${move.money_state!=='open' ? '' : ask(move,'money',`Which apartment should the <strong>${esc(naira(move.earlier_kobo))}</strong> already paid count under?`,
        [['old',countedNames(move.counted_rooms ?? move.from_room),'outline'],['new',roomName(move.room),'outline']])}</li>`).join('')}</ul></section>`;
}
function wireMoved(refresh) {
  document.getElementById('moved')?.addEventListener('click',async event=>{
    const button = event.target.closest('[data-answer-move]');
    if (!button) return;
    const box = button.closest('[data-move]'), answer = button.dataset.answerMove;
    for (const other of box.querySelectorAll('button')) other.disabled = true;
    try {
      const {receipt,whatsapp} = await api('booking-move-answer',{id:box.dataset.move,part:box.dataset.part,answer});
      await refresh({approve:'Approved.',decline:'Declined. Nothing was added.'}[answer] ?? `The money counts under ${button.textContent}.`);
      if (receipt || whatsapp) toast(`Approved. Receipt sent to ${receipt ?? '+'+whatsapp}.`);
    } catch (error) { toast(error.message,true); for (const other of box.querySelectorAll('button')) other.disabled = false; }
  });
}
async function owner(feedback='') {
  const [data, cleaning, fees] = await Promise.all([loadOwnerBookings(), api('cleaning').catch(()=>null), api('caution-fees').catch(()=>null)]);
  const live = data.stays.filter(b=>isConfirmedStay(b) || b.status==='checked_out');
  const pending = data.stays.filter(b=>b.status==='pending');
  const toCheckIn = data.stays.filter(b=>b.status==='confirmed' && b.arrival<=today && b.departure>today);
  const toCheckOut = data.stays.filter(b=>b.status==='checked_in' && b.departure<=today);
  const unassigned = cleaning?.turnovers.filter(task=>!task.assignment) ?? [];
  const feeDecisions = fees?.fees.filter(f=>(f.feeStatus==='held' && ['checked_out','cancelled'].includes(f.status)) || f.feeStatus==='refund_due') ?? [];
  const openReports = data.reports.filter(r=>r.status==='Open');
  const blocked = data.stays.filter(b=>b.blocked && ['pending','confirmed','checked_in'].includes(b.status));
  const credits = live.filter(b=>b.quoted_kobo && b.paid_kobo>b.quoted_kobo);
  const paymentReviews = data.stays.filter(reviewPayment);
  const attention = [
    ...credits.map(b=>[1,`Review credit · ${bookingReference(b)} · ${naira(b.paid_kobo-b.quoted_kobo)}`,financeLink({customer:b.account,booking:b.id})]),
    ...paymentReviews.map(b=>[1,`Review payment · ${bookingReference(b)} · ${naira(b.paid_kobo)} on a cancelled stay`,financeLink({customer:b.account,booking:b.id})]),
    [data.moves.length, plural(data.moves.length,'moved booking')+' to answer', '#moved'],
    [pending.length, plural(pending.length,'booking')+' awaiting payment', '/owner/bookings?view=pending'],
    [toCheckIn.length, plural(toCheckIn.length,'guest')+' to check in', '#moves'],
    [toCheckOut.length, plural(toCheckOut.length,'guest')+' to check out', '#moves'],
    [unassigned.length, plural(unassigned.length,'checkout clean')+' to assign', '/owner/housekeeping'],
    [feeDecisions.length, plural(feeDecisions.length,'caution fee')+' to settle', '/owner/caution-fees'],
    [openReports.length, plural(openReports.length,'open report'), '/owner/reports'],
    [data.requests, plural(data.requests,'guest request')+' to give out', '/owner/requests'],
    [blocked.length, plural(blocked.length,'booking')+' from a blocked guest or name', `/owner/bookings?view=all&q=${encodeURIComponent(bookingReference(blocked[0] ?? {}).toLowerCase())}`],
    [data.receiptsToSend, plural(data.receiptsToSend,'receipt')+' to send on WhatsApp', '/owner/finance#whatsapp-receipts'],
    [data.incidents, plural(data.incidents,'incident')+' logged since yesterday', '/owner/log?view=incidents']
  ].filter(([count])=>count>0);
  main.innerHTML = ownerShell('Today',`
    ${statStrip([
      ['Booked units tonight','—','MA Luxury'],
      ['Arrivals today',live.filter(b=>b.arrival===today).length],
      ['Departures today',live.filter(b=>b.departure===today).length],
      ['Awaiting payment',pending.length]
    ])}
    ${movedPanel(data.moves)}
    <div class="today-grid">
      <section class="panel attention" aria-labelledby="attention-heading">${panelHead('<span id="attention-heading">Needs attention</span>')}
        ${attention.length ? `<ul class="attention-list">${attention.map(([count,text,href])=>`<li><a href="${href}"><span class="attention-count">${count}</span><span>${esc(text.replace(/^\d+ /,''))}</span>${icon.arrow}</a></li>`).join('')}</ul>`
          : emptyState('Nothing needs your attention.')}
      </section>
      <section class="panel" id="moves">${panelHead('Arrivals and departures',`<label class="date-pick"><span class="visually-hidden">Date</span><input id="operations-date" type="date" value="${esc(today)}"></label>`)}
        <div id="operations-lists"></div>
      </section>
    </div>
    ${calendarPanel()}`,
    {detail:esc(fullDateLabel.format(new Date(today))),actions:newBookingButton()});
  wireLogout();
  main.querySelector('.stats dd').setAttribute('data-occupied-tonight','');
  wireCalendar();
  const day = document.getElementById('operations-date');
  const lists = document.getElementById('operations-lists');
  const renderMoves = () => {
    const arriving = live.filter(b=>b.arrival===day.value), leaving = live.filter(b=>b.departure===day.value);
    lists.innerHTML = `<h3 class="sub-head">Arriving <span>${arriving.length}</span></h3>${bookingRows(arriving,'No arrivals.')}
      <h3 class="sub-head">Departing <span>${leaving.length}</span></h3>${bookingRows(leaving,'No departures.')}`;
  };
  day.onchange = renderMoves;
  renderMoves();
  wireBookingActions(main.querySelector('.app-main'),owner);
  wireMoved(owner);
  toast(feedback);
}

/* ── Front desk: walk-in bookings, log book, working hours ── */
const isManager = () => user?.role==='staff' && user.staff_role==='manager';
const deskShell = (title, content, extra={}) => user.role==='owner' ? ownerShell(title,content,extra) : appShell({nav:staffNav(), role:'Staff', title, content, ...extra});
const deskPath = page => (user.role==='owner' ? '/owner/' : '/staff/')+page;
const newBookingButton = () => `<a class="button" href="${deskPath('new-booking')}">${svg('<path d="M12 5v14M5 12h14"/>')}New booking</a>`;
const plainAmount = value => String(value ?? '').replace(/[₦,\s]/g,'');
const koboIn = value => /^\d{1,9}(\.\d{1,2})?$/.test(plainAmount(value)) ? Math.round(Number(plainAmount(value))*100) : null;
const amountText = kobo => (kobo/100).toLocaleString('en-US');
// Thousands separators as the amount is typed; the caret is always at the end of a money field in practice.
function wireAmounts(root) {
  root.addEventListener('input',event=>{
    if (!event.target.matches('[data-amount]')) return;
    const [whole,...rest] = plainAmount(event.target.value).replace(/[^\d.]/g,'').split('.');
    event.target.value = whole.replace(/\B(?=(\d{3})+$)/g,',')+(rest.length ? '.'+rest.join('').slice(0,2) : '');
  });
}

const choice = (name,options,picked,extra='') => `<div class="choice" role="radiogroup" ${extra}>${options.map(([value,label])=>
  `<label><input type="radio" name="${name}" value="${value}" required ${value===picked?'checked':''}><span>${label}</span></label>`).join('')}</div>`;
async function newBooking(saved) {
  const desk = await api('walk-in');
  today = desk.today;
  const list = [...rooms.filter(room=>!room.unlisted),...rooms.filter(room=>room.unlisted)];
  const holdsFor = new Map(list.map(room=>[room.id,desk.holds.filter(hold=>hold.room===room.id)]));
  const holdOn = (id,day) => holdsFor.get(id)?.find(hold=>hold.arrival<=day && day<hold.departure);
  const tonight = room => {
    let day = today;
    for (let hold; (hold = holdOn(room.id,day)); ) day = hold.departure;
    if (day!==today) return ['taken',`Free from ${dayMonth.format(new Date(day))}`];
    const next = holdsFor.get(room.id).find(hold=>hold.arrival>today);
    return ['free',next ? `Free until ${dayMonth.format(new Date(next.arrival))}` : 'Free'];
  };
  const manager = user.role!=='owner';

  main.innerHTML = deskShell('New booking',`
    ${saved ? savedBooking(saved) : ''}
    <form id="walk-in" class="desk" autocomplete="off">
      <div class="desk-steps">
        <section class="panel form">${panelHead('Guest')}
          ${input('Full name','guestName','text','maxlength="120" autocapitalize="words"')}
          <div class="fields">
            <label><span>Phone <span class="muted">(optional)</span></span><input name="phone" type="tel" maxlength="28" placeholder="0803 123 4567"></label>
            <label>Guests staying<select name="guestCount"></select></label>
          </div>
          <label><span>Email <span class="muted">(optional)</span></span><input name="email" type="email" maxlength="254" autocapitalize="off" spellcheck="false" placeholder="Only if they want the receipt by email"></label>
        </section>
        <section class="panel">${panelHead('Apartment','<span class="muted desk-hint">Availability tonight</span>')}
          <div class="room-picks" role="radiogroup" aria-label="Apartment">${list.map(room=>{
            const [state,label] = tonight(room);
            return `<label class="room-pick"><input type="radio" name="room" value="${esc(room.id)}" required>
              <span class="room-pick-card">${room.photo ? photo(room,'loading="lazy"','72px').replace(/alt="[^"]*"/,'alt=""') : '<span class="room-pick-blank" aria-hidden="true"></span>'}
                <span class="room-pick-text"><strong>${esc(room.name)}</strong><small>${esc(typeLabel(room.type))}</small><small class="room-pick-state" data-state="${state}">${esc(label)}</small></span></span></label>`;
          }).join('')}</div>
        </section>
        <section class="panel" id="desk-dates">${panelHead('Dates')}
          <div id="desk-pick-room" class="empty">${icon.calendar}<p>Choose an apartment to see its calendar.</p></div>
          <div id="desk-calendar" hidden>
            <div class="desk-stay">
              <div class="reservation-dates" role="group" aria-label="Stay dates">
                <button type="button" data-part="arrival"><span class="date-name">Check-in</span><strong></strong></button>
                <button type="button" data-part="departure"><span class="date-name">Checkout</span><strong></strong></button>
              </div>
              <div class="night-stepper" role="group" aria-label="Number of nights">
                <button type="button" class="icon-button" data-nights="-1" aria-label="One night less">${svg('<path d="M6 12h12"/>')}</button>
                <output aria-live="polite"></output>
                <button type="button" class="icon-button" data-nights="1" aria-label="One night more">${svg('<path d="M12 6v12M6 12h12"/>')}</button>
              </div>
            </div>
            <p class="desk-message" aria-live="polite" hidden></p>
            <div class="desk-months-wrap">
              <div class="calendar-nav"><button type="button" class="icon-button" data-month="-1" aria-label="Previous month">${chevron('left')}</button><button type="button" class="icon-button" data-month="1" aria-label="Next month">${chevron('right')}</button></div>
              <div class="calendar-months"></div>
            </div>
            <div class="calendar-footer"><p><span class="calendar-swatch" aria-hidden="true"></span> Booked</p><p class="desk-who" aria-live="polite"></p></div>
            <label class="payment-checkbox desk-arrived"><input type="checkbox" name="arrived" value="yes"><span>The guest has arrived. Check them in now.</span></label>
          </div>
        </section>
        <section class="panel form">${panelHead('Payment')}
          <label><span>Price for the stay (₦)</span><input name="total" data-amount inputmode="decimal" placeholder="0" aria-describedby="desk-price-note"></label>
          <p class="muted desk-price-note" id="desk-price-note">The website price fills in here once you pick dates. Change it if you agreed another price.</p>
          <div class="desk-field"><span class="desk-label" id="paid-label">Paid so far</span>${choice('settled',[['none','Nothing yet'],['full','In full'],['part','Part']],'none')}</div>
          <div id="desk-paid" class="form" hidden>
            <label data-part-paid hidden>Amount paid (₦)<input name="paid" data-amount inputmode="decimal" placeholder="0"></label>
          </div>
          <label class="payment-checkbox" id="desk-caution"><input type="checkbox" name="caution" value="yes"><span></span></label>
          <div id="desk-method" class="form" hidden>
            <div class="desk-field"><span class="desk-label">Paid by</span>${choice('method',[['bank_transfer','Transfer'],['pos','POS'],['cash','Cash'],['card','Card']],'bank_transfer')}</div>
            <label data-reference hidden><span>Payment reference <span class="muted">(optional)</span></span><input name="reference" maxlength="120"></label>
          </div>
          <label><span>Note <span class="muted">(optional)</span></span><textarea name="note" maxlength="500" rows="2" placeholder="Anything the team should know"></textarea></label>
        </section>
      </div>
      <aside class="desk-slip panel" aria-label="Booking summary">
        <div class="slip-photo" hidden></div>
        <div class="slip-body"></div>
        <button type="submit">Save booking</button>
        ${note}
      </aside>
    </form>
    ${manager ? `<section class="panel filtered-panel" id="desk-bookings">${panelHead('Bookings')}
      <div class="toolbar">${filterTabs([['walk-in','Manual bookings'],['online','Website bookings']],{'walk-in':desk.recent.filter(b=>b.walk_in && b.status!=='cancelled').length,online:desk.recent.filter(b=>!b.walk_in && b.status!=='cancelled').length})}${searchBox('Guest, email or booking number','')}</div>
      ${cancelledSwitch(desk.recent.filter(b=>b.status==='cancelled').length)}
      ${bookingRows(desk.recent,'Confirmed bookings appear here.',b=>b.walk_in ? 'walk-in' : 'online')}
      <p class="filter-empty" id="desk-empty" hidden>No bookings match.</p></section>` : ''}`,
    {detail:'For guests who walk in or call. The dates show as booked on the website as soon as you save.',
      actions:'<a class="button outline" href="/stays">See apartments</a>'+(manager ? '<a class="button outline" href="#desk-bookings">Move a guest</a>' : '<a class="button outline" href="/owner/bookings">All reservations</a>')});
  wireLogout();

  const form = document.getElementById('walk-in');
  const fields = form.elements;
  const months = form.querySelector('.calendar-months');
  const slip = form.querySelector('.slip-body');
  const message = form.querySelector('.desk-message');
  const who = form.querySelector('.desk-who');
  wireAmounts(form);
  let arrival = '', departure = '', active = 'arrival', month = monthStart(today), typedPrice = false;
  const room = () => list.find(entry=>entry.id===fields.room.value);
  const holds = () => holdsFor.get(fields.room.value) ?? [];
  const freeArrival = day => day>=desk.earliest && !holdOn(fields.room.value,day);
  // Checkout is the end of the stay. An existing arrival that day does not overlap its nights.
  const clashFor = (from,to) => holds().find(hold=>hold.arrival<to && hold.departure>from);
  const freeDeparture = day => Boolean(arrival) && day>arrival && day>today && nightsBetween(arrival,day)<=90 && !clashFor(arrival,day);
  const quote = () => room() && departure ? quoteBooking(room(),arrival,departure) : null;
  const say = text => { message.textContent = text; message.hidden = !text; };

  function calendarMonth(value) {
    const blanks = (value.getUTCDay()+6)%7;
    const count = Math.round((shiftMonth(value,1)-value)/dayMs);
    return `<section class="calendar-month" aria-label="${monthLabel.format(value)}"><h3>${monthLabel.format(value)}</h3>
      <div class="calendar-grid">${['Mo','Tu','We','Th','Fr','Sa','Su'].map(day=>`<span class="weekday" aria-hidden="true">${day}</span>`).join('')}${'<span aria-hidden="true"></span>'.repeat(blanks)}${Array.from({length:count},(_,index)=>{
        const date = new Date(value.getTime()+index*dayMs), iso = date.toISOString().slice(0,10);
        const boundary = iso===arrival || iso===departure;
        const open = active==='departure' ? freeDeparture(iso) : freeArrival(iso);
        const hold = active==='departure' && open ? null : holdOn(fields.room.value,iso);
        const tone = boundary ? ` boundary${departure ? iso===arrival ? ' range-start' : ' range-end' : ''}` : departure && iso>arrival && iso<departure ? ' in-range' : hold ? ' booked' : '';
        const state = iso===arrival ? ', check-in' : iso===departure ? ', checkout' : hold ? `, taken by ${esc(hold.label)}` : '';
        return `<button type="button" class="calendar-day${tone}${iso===today?' is-today':iso<today?' is-past':''}" data-date="${iso}" ${hold ? `data-who="${esc(hold.label)}" title="${esc(hold.label)}"` : ''} aria-label="${fullDateLabel.format(date)}${state}" aria-pressed="${boundary}" ${open ? '' : 'aria-disabled="true"'}>${index+1}</button>`;
      }).join('')}</div></section>`;
  }
  function draw() {
    const apartment = room();
    form.querySelector('#desk-pick-room').hidden = Boolean(apartment);
    form.querySelector('#desk-calendar').hidden = !apartment;
    if (apartment) {
      months.innerHTML = calendarMonth(month)+calendarMonth(shiftMonth(month,1));
      form.querySelector('[data-month="-1"]').disabled = month<=monthStart(desk.earliest);
      for (const button of form.querySelectorAll('[data-part]')) {
        const value = button.dataset.part==='arrival' ? arrival : departure;
        button.setAttribute('aria-pressed',String(active===button.dataset.part));
        button.disabled = button.dataset.part==='departure' && !arrival;
        button.querySelector('strong').textContent = value ? (value===today ? 'Today, ' : '')+(value===today ? dayMonth : shortDate).format(new Date(value)) : 'Pick a date';
      }
      const count = departure ? nightsBetween(arrival,departure) : 0;
      form.querySelector('.night-stepper output').textContent = count ? nightLabel(count) : 'Nights';
      form.querySelector('[data-nights="-1"]').disabled = count<2 || !freeDeparture(addDays(departure,-1));
      form.querySelector('[data-nights="1"]').disabled = !arrival || !freeDeparture(addDays(departure || arrival,1));
      const arrived = form.querySelector('.desk-arrived');
      arrived.hidden = !arrival || arrival>today;
    }
    drawPrice();
  }
  function drawPrice() {
    const apartment = room(), price = quote();
    if (!typedPrice) fields.total.value = price ? amountText(price.totalKobo) : '';
    const total = koboIn(fields.total.value);
    const settled = fields.settled.value;
    const paid = settled==='full' ? total ?? 0 : settled==='part' ? koboIn(fields.paid.value) ?? 0 : 0;
    const deposit = apartment?.cautionFeeKobo ?? 0;
    const caution = document.getElementById('desk-caution');
    caution.hidden = !deposit;
    if (!deposit) fields.caution.checked = false;
    caution.querySelector('span').textContent = `The guest also paid the ${naira(deposit)} refundable caution deposit`;
    form.querySelector('#desk-paid').hidden = form.querySelector('[data-part-paid]').hidden = settled!=='part';
    form.querySelector('#desk-method').hidden = settled==='none' && !fields.caution.checked;
    form.querySelector('[data-reference]').hidden = settled==='none';
    document.getElementById('desk-price-note').textContent = !departure ? 'The website price fills in here once you pick dates. Change it if you agreed another price.'
      : !price ? 'This apartment has no set price. Enter what you agreed.'
      : total===price.totalKobo ? `Website price for ${nightLabel(nightsBetween(arrival,departure))}${price.discountPercent ? `, with ${price.discountPercent}% off for a long stay` : ''}.`
      : `The website price is ${naira(price.totalKobo)}.`;
    const photoBox = form.querySelector('.slip-photo');
    if (photoBox.dataset.room!==(apartment?.id ?? '')) {
      photoBox.dataset.room = apartment?.id ?? '';
      photoBox.hidden = !apartment?.photo;
      photoBox.innerHTML = apartment?.photo ? photo(apartment,'','340px') : '';
    }
    const line = (label,value,strong='') => `<div ${strong}><dt>${label}</dt><dd>${value}</dd></div>`;
    slip.innerHTML = `<h2>${apartment ? esc(apartment.name) : 'New booking'}</h2>
      <p>${esc(fields.guestName.value.trim() || 'Guest name')}</p>
      <dl>${line('Check-in',arrival ? shortDate.format(new Date(arrival)) : '–')}${line('Checkout',departure ? shortDate.format(new Date(departure)) : '–')}${line('Stay',departure ? nightLabel(nightsBetween(arrival,departure)) : '–')}
        ${line('Price',total ? esc(naira(total)) : '–')}${paid ? line('Paid',esc(naira(paid))) : ''}${fields.caution.checked ? line('Caution deposit',esc(naira(deposit))) : ''}
        ${total ? line(paid>=total ? 'Paid in full' : 'Left to pay',esc(naira(Math.max(0,total-paid))),`class="slip-total" data-due="${paid>=total?'no':'yes'}"`) : ''}</dl>`;
  }
  function setStay(from,to) {
    arrival = from; departure = to;
    active = !from ? 'arrival' : !to ? 'departure' : null;
    fields.arrived.checked = from===today || (Boolean(from) && from<today);
    if (from && (monthStart(from)<month || monthStart(from)>shiftMonth(month,1))) month = monthStart(from);
  }
  form.addEventListener('change',event=>{
    if (event.target.name==='room') {
      const apartment = room();
      const limit = apartment.capacity ?? maximumGuests, guests = Number(fields.guestCount.value) || 1;
      fields.guestCount.innerHTML = guestOptions(limit,Math.min(guests,limit));
      say('');
      if (!arrival) { if (freeArrival(today)) setStay(today,''); }
      else if (!freeArrival(arrival) || (departure && clashFor(arrival,departure))) {
        say(`${apartment.name} isn’t free for ${stayRange({arrival,departure:departure || addDays(arrival,1)})}. Pick other dates.`);
        setStay('','');
      }
      if (arrival && !departure && freeDeparture(addDays(arrival,1))) { setStay(arrival,addDays(arrival,1)); }
      if (!arrival) {
        let day = today;
        for (let hold; (hold = holdOn(apartment.id,day)); ) day = hold.departure;
        month = monthStart(day);
      }
      draw();
    } else if (event.target.name!=='total') drawPrice();
  });
  form.addEventListener('input',event=>{
    if (event.target.name==='total') typedPrice = Boolean(event.target.value) && koboIn(event.target.value)!==quote()?.totalKobo;
    if (['total','paid'].includes(event.target.name)) drawPrice();
    if (['guestName','phone','email'].includes(event.target.name)) { const submit = form.querySelector('.desk-slip [type=submit]'); delete submit.dataset.anyway; submit.textContent = 'Save booking'; }
    if (event.target.name==='guestName') slip.querySelector('p').textContent = event.target.value.trim() || 'Guest name';
  });
  fields.total.addEventListener('blur',()=>{ if (!fields.total.value) { typedPrice = false; drawPrice(); } });
  form.addEventListener('click',event=>{
    const button = event.target.closest('button');
    if (!button || button.type==='submit') return;
    const {part,nights,month:step,date} = button.dataset;
    if (part) { active = part; const at = part==='arrival' ? arrival : departure || arrival; if (at) month = monthStart(at); draw(); }
    else if (nights) { say(''); setStay(arrival,addDays(departure || arrival,Number(nights))); draw(); }
    else if (step) { month = shiftMonth(month,Number(step)); draw(); }
    else if (date) {
      who.textContent = button.dataset.who ? `${dayMonth.format(new Date(date))}: ${button.dataset.who}` : '';
      if (active!=='departure' && freeArrival(date)) {
        const keep = active==='arrival' && departure && date<departure && departure>today && !clashFor(date,departure) && nightsBetween(date,departure)<=90;
        setStay(date,keep ? departure : '');
      } else if (active==='departure' && freeDeparture(date)) setStay(arrival,date);
      else if (active==='departure' && date<=arrival && freeArrival(date)) setStay(date,'');
      else return;
      say('');
      draw();
      months.querySelector(`[data-date="${date}"]`)?.focus({preventScroll:true});
    }
  });
  fields.guestCount.innerHTML = guestOptions(maximumGuests,1);
  // From an apartment's page: the apartment, dates and guests are already chosen.
  const asked = list.find(entry=>entry.id===params.get('room'));
  if (saved) history.replaceState(null,'',path);
  else if (asked) {
    fields.room.value = asked.id;
    const limit = asked.capacity ?? maximumGuests, from = params.get('arrival'), to = params.get('departure');
    fields.guestCount.innerHTML = guestOptions(limit,Math.min(Number(params.get('guests')) || 1,limit));
    if (validDate(from) && validDate(to) && freeArrival(from)) {
      arrival = from;
      if (freeDeparture(to)) setStay(from,to); else arrival = '';
    }
    if (from && !arrival) say(`${asked.name} isn’t free for those dates any more. Pick other dates.`);
  }
  draw();
  wire('walk-in',async values=>{
    if (!departure) { document.getElementById('desk-dates').scrollIntoView({block:'start',behavior:'smooth'}); throw Error('Pick the check-in and checkout dates.'); }
    const total = koboIn(values.total);
    if (values.total && !total) throw Error('Check the price for the stay.');
    if (values.settled!=='none' && !total) throw Error('Enter the price for the stay.');
    if (values.settled==='part' && !koboIn(values.paid)) throw Error('Enter how much the guest has paid.');
    const submit = form.querySelector('.desk-slip [type=submit]');
    const result = await api('walk-in',{...values,allowBlocked:submit.dataset.anyway ? 'yes' : 'no',arrival,departure,total:plainAmount(values.total),
      paid:values.settled==='full' ? plainAmount(values.total) : values.settled==='part' ? plainAmount(values.paid) : '',
      arrived:arrival<=today && fields.arrived.checked ? 'yes' : 'no'}).catch(error=>{
      if (error.blocked) { submit.textContent = 'Book them anyway'; submit.dataset.anyway = '1'; }
      throw error;
    });
    await newBooking({...result,name:values.guestName.trim(),email:values.email?.trim() ?? '',room:room().name,roomId:room().id,arrival,departure});
    scrollTo({top:0});
  });
  if (manager) {
    const panel = document.getElementById('desk-bookings');
    wireFilter(panel,new URL(location.href).searchParams.get('view') ?? 'walk-in','desk-empty');
    wireBookingActions(panel,async text=>{ await newBooking(); toast(text); });
  }
}
const guestOptions = (limit,picked) => Array.from({length:limit},(_,i)=>`<option value="${i+1}" ${i+1===picked?'selected':''}>${guestLabel(i+1)}</option>`).join('');
function savedBooking(b) {
  const due = b.total ? b.total-b.paid : 0;
  return `<section class="banner desk-saved" role="status">${icon.check}<div><strong>${esc(b.name)} is booked into ${esc(b.room)}.</strong>
    <p>${stayRange(b)}, ${nightLabel(nightsBetween(b.arrival,b.departure))}${b.status==='checked_in' ? '. Checked in' : ''}${due>0 ? `. ${esc(naira(due))} left to pay` : b.paid ? '. Paid in full' : ''}. These dates now show as booked on the website.</p>
    <p class="desk-number"><span>Booking number</span><strong class="booking-number">${esc(b.number)}</strong>${b.member ? '' : '<small>Give it to the guest. They need it to become a member.</small>'}</p><p>${b.receipt ? ` Receipt emailed to ${esc(b.receipt)}.` : ''}${b.whatsapp ? ` Receipt sent on WhatsApp to +${esc(b.whatsapp)}.` : ''}</p>
    ${b.total ? `<div class="invoice-actions-row"><button type="button" class="small" data-booking-invoice="${esc(b.id)}">${icon.download}<span>Download invoice</span></button>${invoiceEmail(b.id,b.email)}</div>` : ''}
    <p class="banner-links"><a href="/apartment/${esc(b.roomId)}" target="_blank" rel="noopener">See the customer calendar</a>${user.role==='owner' ? ` <a href="${esc(financeLink({customer:b.account,booking:b.id}))}">Payments and receipts</a>` : ''}</p></div></section>`;
}
// In the details of a booking: other dates, another apartment or another price. The same for the owner and managers.
const countedNames = ids => ids.split(',').map(roomName).join(' and ');
function bookingChange(b) {
  if (!['confirmed','checked_in'].includes(b.status)) return '';
  const counted = b.counted_rooms || b.room;
  const list = rooms.some(room=>room.id===b.room) ? rooms : [{id:b.room,name:b.roomName ?? roomName(b.room)},...rooms];
  const here = b.status==='checked_in';
  return `<details class="walk-in-change"><summary class="button outline small">Move guest or change booking</summary>
    <form class="form" data-change="${esc(b.id)}" data-room="${esc(b.room)}" data-arrival="${esc(b.arrival)}" data-departure="${esc(b.departure)}" data-quoted="${b.quoted_kobo ?? ''}" data-counted="${b.paid_kobo>0 ? esc(counted) : ''}">
      <label>Apartment<select name="room">${list.map(room=>`<option value="${esc(room.id)}" ${room.id===b.room?'selected':''}>${esc(room.name)}</option>`).join('')}</select></label>
      <div class="fields"><label>Check-in<input name="arrival" type="date" required value="${esc(b.arrival)}" min="${b.walk_in ? addDays(today,-14) : b.arrival<today ? b.arrival : today}" ${here?'disabled':''}></label>
        <label>Checkout<input name="departure" type="date" required value="${esc(b.departure)}" min="${addDays(b.arrival,1)>today ? addDays(b.arrival,1) : today}"></label></div>
      <p class="change-hint muted" aria-live="polite"></p>
      <div class="desk-field"><span class="desk-label" id="extra-${esc(b.id)}">Price and payment</span>${choice('extra',[['no','Keep as is'],...(balanceDue(b) ? [['payment','Record payment']] : []),['yes','Add paid extra'],['later','Change total']],'no',`aria-labelledby="extra-${esc(b.id)}"`)}</div>
      <p class="muted change-answer" data-answer="no" hidden>${b.quoted_kobo ? `The price stays ${esc(naira(b.quoted_kobo))}. ` : ''}Nothing changes in Finances.</p>
      <fieldset class="change-answer" data-answer="yes payment" hidden disabled><div class="fields"><label>Amount paid (₦)<input name="extraPaid" data-amount inputmode="decimal" required></label>
        <label>Paid by<select name="method"><option value="bank_transfer">Bank transfer</option><option value="pos">POS</option><option value="card">Card</option><option value="cash">Cash</option></select></label></div>
        <p class="muted">This is added to Finances as a payment today${b.email ? ', and the guest gets a receipt' : ''}.</p></fieldset>
      <fieldset class="change-answer" data-answer="later" hidden disabled><label>New price for the whole stay (₦)<input name="total" data-amount inputmode="decimal" required value="${b.quoted_kobo ? amountText(b.quoted_kobo) : ''}"></label>
        <p class="muted">Anything not paid yet shows as left to pay.</p></fieldset>
      ${b.paid_kobo>0 ? `<fieldset data-money hidden disabled><div class="desk-field"><span class="desk-label" id="money-${esc(b.id)}">Which apartment should the ${esc(naira(b.paid_kobo))} already paid count under?</span>
        ${choice('money',[['old',esc(countedNames(counted))],['new','']],'',`aria-labelledby="money-${esc(b.id)}"`)}</div></fieldset>` : ''}
      ${b.email ? '<label class="payment-checkbox"><input type="checkbox" name="notify" value="yes"><span>Email the new details to the guest</span></label>' : ''}
      <button class="small">Save changes</button>${note}</form></details>`;
}
function wireBookingChanges(root, refresh) {
  wireAmounts(root);
  const quoteFor = form => {
    const room = roomFor(form.elements.room.value), arrival = form.elements.arrival.value, departure = form.elements.departure.value;
    return room && validDate(arrival) && validDate(departure) ? quoteBooking(room,arrival,departure) : null;
  };
  const priceFor = form => quoteFor(form)?.totalKobo ?? null;
  // The website price for the new stay, next to what this booking costs now, so the desk knows what to ask for.
  const hint = form => {
    const price = priceFor(form), quoted = Number(form.dataset.quoted), later = form.elements.extra.value==='later';
    const days = nightsBetween(form.elements.arrival.value,form.elements.departure.value);
    const gap = price && quoted ? price-quoted : 0;
    const discount = longStayNote(quoteFor(form));
    // "Use this price" whatever is chosen: it switches to "Change total" with the website price, long-stay discount included.
    form.querySelector('.change-hint').innerHTML = !price ? '' : `Website price for ${nightLabel(days)}: ${esc(naira(price))}${discount ? ` (${esc(discount)} included)` : ''}${gap ? `, ${esc(naira(Math.abs(gap)))} ${gap>0 ? 'more' : 'less'} than this booking` : ''}.${
      (later ? koboIn(form.elements.total.value)!==price : price!==quoted) ? ` <button type="button" class="text-button" data-use-price="${price}">Use this price</button>` : ''}`;
  };
  const answer = form => {
    for (const part of form.querySelectorAll('[data-answer]')) part.hidden = part.disabled = !part.dataset.answer.split(' ').includes(form.elements.extra.value);
    const money = form.querySelector('[data-money]');
    if (money) {
      const room = form.elements.room.value;
      money.hidden = money.disabled = room===form.dataset.room || room===form.dataset.counted;
      money.querySelector('[value=new] + span').textContent = roomName(room);
    }
    hint(form);
  };
  root.addEventListener('toggle',event=>{
    const form = event.target.querySelector?.(':scope > form[data-change]');
    if (form && event.target.open) answer(form);
  },true);
  root.addEventListener('click',event=>{
    const use = event.target.closest('[data-use-price]');
    if (!use) return;
    const form = use.closest('form');
    form.querySelector('[name=extra][value=later]').checked = true;
    answer(form);
    form.elements.total.value = amountText(Number(use.dataset.usePrice));
    hint(form);
  });
  root.addEventListener('input',event=>{
    const form = event.target.closest('form[data-change]');
    if (!form) return;
    if (event.target.name==='arrival' && validDate(event.target.value)) {
      const {departure} = form.elements, length = nightsBetween(form.dataset.arrival,form.dataset.departure);
      if (departure.value===form.dataset.departure || departure.value<=event.target.value) departure.value = addDays(event.target.value,length);   // the stay keeps its length
      departure.min = addDays(event.target.value,1);
    }
    answer(form);
  });
  root.addEventListener('submit',async event=>{
    const form = event.target.closest('form[data-change]');
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector('button:not([type])'), notice = form.querySelector('.notice');
    button.disabled = true;
    notice.textContent = '';
    try {
      form.dataset.requestId ??= crypto.randomUUID();
      const {emailed,extra,receipt,whatsapp} = await api('booking-change',{id:form.dataset.change,requestId:form.dataset.requestId,room:form.elements.room.value,arrival:form.elements.arrival.value,departure:form.elements.departure.value,
        extra:form.elements.extra.value,total:plainAmount(form.elements.total.value),extraPaid:plainAmount(form.elements.extraPaid.value),method:form.elements.method.value,money:form.elements.money?.value,notify:form.elements.notify?.checked ? 'yes' : 'no'});
      await refresh(`Booking changed.${extra ? ` ${naira(extra)} added to Finances.` : ''}${receipt ? ` Receipt emailed to ${receipt}.` : ''}${whatsapp ? ` Receipt sent on WhatsApp to +${whatsapp}.` : ''}${emailed ? ` ${emailed} has been emailed.` : ''}`);
    } catch (error) { notice.setAttribute('data-error',''); notice.textContent = error.message; button.disabled = false; }
  });
}

const logKinds = {note:'Note',incident:'Incident',emergency:'Emergency',activity:'Action'};
async function logBook(feedback='') {
  const data = await api('log-book');
  today = data.today;
  const groupOf = entry => 'all '+({note:'notes',incident:'incidents',emergency:'incidents',activity:'actions'})[entry.kind];
  const counts = {all:data.entries.length};
  for (const entry of data.entries) { const key = groupOf(entry).split(' ')[1]; counts[key] = (counts[key] ?? 0)+1; }
  const time = new Intl.DateTimeFormat('en-GB',{hour:'numeric',minute:'2-digit',hour12:true,timeZone:'Africa/Lagos'});
  const dayOf = new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:'Africa/Lagos'});
  const author = entry => entry.role==='guest' ? 'Guest' : entry.author ?? (entry.role==='owner' ? 'Owner' : entry.email);
  main.innerHTML = deskShell('Log book',`
    <div class="log-grid">
      <section class="panel" id="log-write">${panelHead('Write an entry')}${form('log-entry',`
        <div class="choice" role="radiogroup" aria-label="Kind of entry">${['note','incident','emergency'].map((kind,i)=>`<label><input type="radio" name="kind" value="${kind}" ${i?'':'checked'}><span>${logKinds[kind]}</span></label>`).join('')}</div>
        <label>What happened?<textarea name="details" required maxlength="2000" rows="5"></textarea></label>
        <label><span>Apartment <span class="muted">(optional)</span></span><select name="room"><option value="">The whole property</option>${options(data.partnerRooms)}</select></label>
        ${data.everything ? '<label id="log-stay" hidden>Guest’s stay<select name="stay"></select></label>' : ''}`,'Add to log book')}
        <p class="muted log-rule">Entries can’t be changed or deleted, and each one shows who wrote it and when.</p></section>
      <section class="panel filtered-panel">
        <div class="toolbar">${filterTabs(data.everything ? [['all','All'],['notes','Notes'],['incidents','Incidents'],['actions','Actions']] : [['all','All'],['notes','Notes'],['incidents','Incidents']],counts)}${searchBox('Search the log book')}</div>
        ${data.entries.length ? `<ul class="rows log-rows">${data.entries.map(entry=>{
          const when = new Date(entry.created), place = entry.room ? entry.roomName ?? roomName(entry.room) : '';
          return `<li class="row" data-kind="${entry.kind}" data-groups="${groupOf(entry)}" data-search="${esc([entry.details,place,author(entry),logKinds[entry.kind]].join(' ').toLowerCase())}">
            <time datetime="${esc(entry.created)}"><strong>${time.format(when)}</strong><small>${dayOf.format(when)}</small></time>
            <div class="log-entry"><p>${esc(entry.details)}</p><small>${entry.kind==='activity' ? '' : `<span class="log-kind" data-kind="${entry.kind}">${logKinds[entry.kind]}</span>`}${[place,entry.kind!=='activity' && entry.guest && `${entry.guest}’s stay`,author(entry)].filter(Boolean).map(esc).join(' · ')}</small></div></li>`;
        }).join('')}</ul>` : emptyState(data.everything ? 'Nothing logged yet. Check-ins, payments and changes are added here automatically.' : 'You haven’t written anything yet.')}
        <p class="filter-empty" id="log-empty" hidden>Nothing here.</p>
      </section>
    </div>`,{detail:data.everything ? 'Notes and incidents from the team, and every sign-in, booking, payment and change.' : 'Write down anything the manager should know.'});
  wireLogout();
  wireFilter(main.querySelector('.filtered-panel'),params.get('view') ?? 'all','log-empty');
  const logForm = document.getElementById('log-entry'), stayField = document.getElementById('log-stay');
  if (stayField) logForm.elements.room.onchange = ()=>{
    const stays = data.stays.filter(stay=>stay.rooms.includes(logForm.elements.room.value));
    stayField.hidden = !stays.length;
    stayField.querySelector('select').innerHTML = stays.map(stay=>`<option value="${esc(stay.id)}">${esc(stay.guest ?? 'Guest')}, ${dayMonth.format(new Date(stay.arrival))} to ${dayMonth.format(new Date(stay.departure))}${stay.status==='checked_in' ? ' (here now)' : ''}</option>`).join('')+(stays.length ? '<option value="none">Not about a guest</option>' : '');
    const now = stays.find(stay=>stay.status==='checked_in');
    if (stays.length) stayField.querySelector('select').value = now?.id ?? 'none';
  };
  wire('log-entry',async values=>{ await api('log-book',values); await logBook('Added to the log book.'); });
  toast(feedback);
}

// Working hours
const hoursBetween = (from,to) => {
  const minutes = Math.max(0,Math.round((Date.parse(to)-Date.parse(from))/60000));
  return minutes<60 ? `${minutes} min` : `${Math.floor(minutes/60)} h${minutes%60 ? ` ${minutes%60} min` : ''}`;
};
const longShift = shift => (shift.ended_at ? Date.parse(shift.ended_at) : Date.now())-Date.parse(shift.started_at) > 16*3600000;
const shiftTimes = shift => `${holdTime.format(new Date(shift.started_at))} – ${shift.ended_at ? holdTime.format(new Date(shift.ended_at)) : 'now'}`;
const lagosClock = value => new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Africa/Lagos'}).format(new Date(value));
const minutesOf = clock => Number(clock.slice(0,2))*60+Number(clock.slice(3));
const spell = minutes => minutes<60 ? `${minutes} min` : `${Math.floor(minutes/60)} h${minutes%60 ? ` ${minutes%60} min` : ''}`;
// Ten minutes’ grace. Work that starts after closing time, such as a night shift, is not called late.
function timekeeping(shift, times) {
  if (!times?.start) return '';
  const start = minutesOf(times.start), end = minutesOf(times.end), came = minutesOf(lagosClock(shift.started_at));
  const marks = [];
  if (came>start+10 && came<end) marks.push(`${spell(came-start)} late`);
  if (shift.ended_at && came<end && holdDay.format(new Date(shift.started_at))===holdDay.format(new Date(shift.ended_at))) {
    const left = minutesOf(lagosClock(shift.ended_at));
    if (left<end-10) marks.push(`left ${spell(end-left)} early`);
  }
  return marks.length ? `<small class="shift-long">${marks.join(', ').replace(/^l/,'L')}</small>` : '';
}
function shiftRows(shifts, owner=false, times=null) {
  return `<ul class="rows shift-rows">${shifts.map(shift=>`<li class="row">
    <div class="row-main"><strong>${owner ? emailHtml(shift.email) : holdDay.format(new Date(shift.started_at))}</strong>${shift.note ? `<p class="row-text">${esc(shift.note)}</p>` : ''}</div>
    <div class="row-dates"><span>${owner ? holdDay.format(new Date(shift.started_at))+', ' : ''}${shiftTimes(shift)}</span>${longShift(shift) ? '<small class="shift-long">Over 16 hours. They may have forgotten to finish.</small>' : ''}${timekeeping(shift,times)}</div>
    <div class="row-amount"><span>${shift.ended_at ? hoursBetween(shift.started_at,shift.ended_at) : 'At work'}</span></div></li>`).join('')}</ul>`;
}
function dayPanel({open,shifts,times}) {
  return `<section class="panel day-panel" data-open="${open?'yes':'no'}">${panelHead('Your day',open ? `<span class="booking-status" data-status="confirmed">At work since ${holdTime.format(new Date(open.started_at))}</span>` : '')}
    ${open ? form('shift-finish','<label>What did you do today?<textarea name="note" required maxlength="1000" rows="3" placeholder="e.g. Cleaned Darien, received diesel, checked in two guests"></textarea></label>','Finish work')
      : form('shift-start',`<p class="muted">Tap Start work when you arrive, so your hours are recorded.${times?.start ? ` Work starts at ${scheduledTime(times.start)} and ends at ${scheduledTime(times.end)}.` : ''}</p>`,'Start work')}
    ${shifts.length ? `<details class="cleaning-history"><summary>Your past days</summary>${shiftRows(shifts,false,times)}</details>` : ''}</section>`;
}

/* ── Prices and offers ── */
const ownApartments = () => rooms.filter(room=>room.rates);
const standardOn = (room,day) => room.rates.standard.filter(entry=>entry.from<=day).at(-1)?.rate ?? 0;
const nairaWhole = value => '₦'+value.toLocaleString('en-US');
async function priceList(feedback='') {
  const [data,catalogData] = await Promise.all([api('prices'),api('rooms')]);
  ({rooms,today} = catalogData);
  const list = ownApartments();
  const nights = (from,to) => from===to ? dateLabel.format(new Date(from)) : `${dateLabel.format(new Date(from))} to ${dateLabel.format(new Date(to))}`;
  main.innerHTML = ownerShell('Prices',`
    <form id="price-form" class="panel price-panel" autocomplete="off">
      ${panelHead('Price per night',`<label class="date-pick price-from"><span>New normal prices start on</span><input type="date" name="from" required min="${today}" max="${addDays(today,400)}" value="${today}"></label>`)}
      <div class="price-grid" role="table" aria-label="Apartment prices">
        <div class="price-head" aria-hidden="true"><span>Apartment</span><span>Normal price</span><span>16–31 December</span></div>
        ${list.map(room=>`<div class="price-row" data-room="${esc(room.id)}">
          <div class="price-name">${room.photo ? photo(room,'loading="lazy"','48px').replace(/alt="[^"]*"/,'alt=""') : '<span class="room-pick-blank" aria-hidden="true"></span>'}<span><strong>${esc(room.name)}</strong><small>${room.unlisted ? 'For testing only' : esc(typeLabel(room.type))}</small></span></div>
          ${['standard','december'].map(season=>`<label class="price-cell"><span class="price-cell-label">${season==='standard'?'Normal':'16–31 Dec'}</span><span class="naira-field"><span aria-hidden="true">₦</span><input name="${season}:${esc(room.id)}" data-season="${season}" data-amount inputmode="numeric" aria-label="${esc(room.name)}, ${season==='standard'?'normal price':'price for 16 to 31 December'}"></span><small class="price-was" aria-live="polite"></small></label>`).join('')}
        </div>`).join('')}
      </div>
      <div class="price-save"><p data-price-count>No changes yet.</p><div><button type="button" class="outline" data-reset disabled>Undo</button><button type="submit" disabled>Save prices</button></div>${note}</div>
      <p class="muted price-note">Bookings already made keep their price. December prices change as soon as you save. Make It Sell prices are changed on Make It Sell.</p>
    </form>
    <div class="split">
      <section class="panel">${panelHead('Add an offer')}${form('add-offer',`
        ${input('Name guests will see','name','text','maxlength="40" placeholder="e.g. New year offer"')}
        <div class="fields"><label>Discount<span class="naira-field after"><input name="percent" type="number" min="1" max="90" step="1" required inputmode="numeric"><span aria-hidden="true">%</span></span></label>
          <label>Apartment<select name="room"><option value="">All apartments</option>${list.map(room=>`<option value="${esc(room.id)}">${esc(room.name)}</option>`).join('')}</select></label></div>
        <div class="fields">${input('First night','from','date',`min="${today}" value="${today}"`)}${input('Last night','to','date',`min="${today}"`)}</div>
        <p class="offer-preview muted" aria-live="polite">Guests see the old price crossed out next to the new one.</p>`,'Add offer')}</section>
      <section class="panel">${panelHead('Offers and coming prices')}
        ${data.offers.length || data.scheduled.length ? `<ul class="list offer-list">
          ${data.offers.map(offer=>`<li><div><strong>${esc(offer.name)}, ${offer.percent}% off</strong><p>${offer.room ? esc(roomName(offer.room)) : 'All apartments'}. Nights of ${nights(offer.from_date,offer.to_date)}</p></div>
            <div class="offer-side"><span class="booking-status" data-status="${offer.from_date<=today?'confirmed':'pending'}">${offer.from_date<=today?'On now':'Coming'}</span><button type="button" class="outline small" data-offer-end="${esc(offer.id)}" data-name="${esc(offer.name)}">${offer.from_date<=today?'End offer':'Remove'}</button></div></li>`).join('')}
          ${data.scheduled.map(price=>`<li><div><strong>${esc(roomName(price.room))}, ${nairaWhole(price.rate)}</strong><p>Normal price from ${dateLabel.format(new Date(price.from_date))}</p></div>
            <div class="offer-side"><span class="booking-status" data-status="pending">Coming</span><button type="button" class="outline small" data-price-cancel="${esc(price.room)}" data-from="${esc(price.from_date)}">Remove</button></div></li>`).join('')}</ul>`
          : emptyState('No offers or coming price changes.')}
        <p class="muted price-note">Long-stay discounts are taken off after an offer.</p></section>
    </div>`,{detail:'What guests pay on the website. Changes show straight away.'});
  wireLogout();
  toast(feedback);
  const priceForm = document.getElementById('price-form');
  wireAmounts(priceForm);
  const fields = [...priceForm.querySelectorAll('[data-season]')];
  const roomOf = field => roomFor(field.closest('[data-room]').dataset.room);
  const before = field => field.dataset.season==='december' ? roomOf(field).rates.december : standardOn(roomOf(field),priceForm.elements.from.value || today);
  const changes = () => fields.filter(field=>field.value && Number(plainAmount(field.value))!==before(field));
  const sync = () => {
    const changed = changes();
    for (const field of fields) {
      const is = changed.includes(field);
      field.closest('.price-cell').toggleAttribute('data-changed',is);
      field.closest('.price-cell').querySelector('.price-was').textContent = is ? 'Was '+nairaWhole(before(field)) : '';
    }
    priceForm.querySelector('.price-save').toggleAttribute('data-changed',changed.length>0);
    priceForm.querySelector('[data-price-count]').textContent = changed.length ? plural(changed.length,'price')+' changed' : 'No changes yet.';
    priceForm.querySelector('[type=submit]').disabled = priceForm.querySelector('[data-reset]').disabled = !changed.length;
  };
  const fill = (all=true) => { for (const field of fields) if (all || !field.dataset.touched) { field.value = before(field).toLocaleString('en-US'); delete field.dataset.touched; } sync(); };
  priceForm.addEventListener('input',event=>{ if (event.target.dataset.season) { event.target.dataset.touched = '1'; sync(); } });
  priceForm.addEventListener('change',event=>{ if (event.target.name==='from') fill(false); else if (event.target.dataset.season && !event.target.value) { delete event.target.dataset.touched; fill(false); } });
  priceForm.querySelector('[data-reset]').onclick = ()=>fill();
  fill();
  wire('price-form',async values=>{
    const changed = changes();
    const lines = changed.slice(0,12).map(field=>`${roomOf(field).name}${field.dataset.season==='december'?' (16–31 December)':''}: ${nairaWhole(before(field))} to ₦${field.value}`);
    if (!confirm(`${changed.some(field=>field.dataset.season==='standard') ? `New normal prices start on ${dateLabel.format(new Date(values.from))}.\n\n` : ''}${lines.join('\n')}${changed.length>12 ? `\nand ${changed.length-12} more` : ''}\n\nSave these prices?`)) return;
    await api('prices',{from:values.from,changes:changed.map(field=>({room:roomOf(field).id,season:field.dataset.season,rate:Number(plainAmount(field.value))}))});
    await priceList(plural(changed.length,'price')+' saved.');
  });
  const offerForm = document.getElementById('add-offer');
  offerForm.addEventListener('input',()=>{
    const percent = Number(offerForm.elements.percent.value), from = offerForm.elements.from.value;
    const room = roomFor(offerForm.elements.room.value) ?? list[0];
    offerForm.elements.to.min = from || today;
    if (!(percent>=1 && percent<=90) || !from) return;
    const price = nightlyRate({...room,rates:{...room.rates,offers:[]}},from).rateKobo;
    offerForm.querySelector('.offer-preview').innerHTML = `${esc(room.name)}: <s>${esc(naira(price))}</s> <strong>${esc(naira(Math.round(price*(100-percent)/10000)*100))}</strong> a night`;
  });
  wire('add-offer',async values=>{ await api('offers',values); await priceList('Offer added.'); });
  main.querySelector('.offer-list')?.addEventListener('click',async event=>{
    const button = event.target.closest('button');
    if (!button) return;
    const {offerEnd,priceCancel,from,name} = button.dataset;
    if (!confirm(offerEnd ? `End “${name}”? Guests go back to the usual price.` : 'Remove this coming price change?')) return;
    button.disabled = true;
    try { await (offerEnd ? api('offer-end',{id:offerEnd}) : api('price-cancel',{room:priceCancel,from})); await priceList(offerEnd ? 'Offer ended.' : 'Price change removed.'); }
    catch (error) { toast(error.message,true); button.disabled = false; }
  });
}

/* ── Occupancy ── */
const bookingSources = {website:'Website','walk-in':'Walk-in',sheet:'Booking sheet'};
async function occupancyReport() {
  const data = await api('occupancy');
  today = data.today;
  const monthOf = key => new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(key+'-01'));
  const since = `Since ${dateLabel.format(new Date(data.from))}`;
  const sum = values => values.reduce((total,value)=>total+value,0);
  const add = (entries,field) => id => sum(entries.map(entry=>entry[field][id] ?? 0));
  const list = rooms.filter(room=>!room.partner && !room.unlisted);
  const table = (label,heads,body,total) => `<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(label)}"><table class="finance-table totals-table">
    <thead><tr>${heads.map(head=>`<th scope="col">${head}</th>`).join('')}</tr></thead>
    <tbody>${body.map(row=>tableRow(heads,row)).join('')}</tbody><tfoot>${tableRow(heads,total)}</tfoot></table></div>`;
  const tableRow = (heads,[name,...cells]) => `<tr><th scope="row">${name}</th>${cells.map((cell,index)=>`<td data-label="${heads[index+1]}">${esc(cell)}</td>`).join('')}</tr>`;
  let picked = data.months.some(entry=>entry.month===params.get('month')) ? params.get('month') : '';
  const percent = (nights,outOf) => `${outOf ? Math.round(nights/outOf*100) : 0}%`;
  const thisMonth = today.slice(0,7);
  const months = data.months.map(entry=>({...entry,nights:sum(Object.values(entry.rooms)),earned:sum(Object.values(entry.money))}));
  const overall = entries => percent(sum(entries.map(entry=>entry.used)),sum(entries.map(entry=>entry.capacity)));
  main.innerHTML = ownerShell('Occupancy',`
    <section class="panel">${panelHead('By apartment',`<label class="month-pick"><span class="visually-hidden">Show</span><select id="occupancy-month"><option value="">${since}</option>${
      [...months].reverse().map(({month})=>`<option value="${month}" ${month===picked?'selected':''}>${monthOf(month)}</option>`).join('')}</select></label>`)}
      <div id="by-apartment" class="by-apartment"></div></section>
    <section class="panel">${panelHead('By month')}
      ${table('Nights and money by month',['Month','Days','Nights','Percentage','Money'],
        months.map(entry=>[monthOf(entry.month)+(entry.month===thisMonth ? ' <small class="muted">so far</small>' : ''),entry.days,entry.nights,overall([entry]),naira(entry.earned)]),
        ['All months',sum(months.map(entry=>entry.days)),sum(months.map(entry=>entry.nights)),overall(months),naira(sum(months.map(entry=>entry.earned)))])}</section>
    <section class="panel">${panelHead('Where bookings come from')}<div id="by-source"></div></section>
    <p class="muted occupancy-note">Money is what guests paid${data.recordsTo ? `: from your records workbook up to ${esc(dateLabel.format(new Date(data.recordsTo)))}, then the payments recorded on this website` : ', as recorded on this website'}, less refunds. Percentage is the nights stayed out of all the days in the month. The percentage for all apartments counts a Max as two, because it uses the two-bedroom apartment and the studio. Caution fees are not included.${data.partners ? ' Partner apartments are not included.' : ''}</p>`,
    {detail:'What each apartment has brought in, and how many nights guests stayed.',actions:'<a class="button outline" href="/owner/spending">Spending</a>'});
  wireLogout();
  const draw = () => {
    const entries = data.months.filter(entry=>!picked || entry.month===picked);
    const [bookings,nights,money] = ['starts','rooms','money'].map(field=>add(entries,field));
    const all = count => sum(list.map(room=>count(room.id)));
    const days = sum(entries.map(entry=>entry.days));
    document.getElementById('by-apartment').innerHTML = table('Nights and money by apartment',['Apartment','Bookings','Nights','Percentage','Money'],
      [...list].sort((a,b)=>money(b.id)-money(a.id) || nights(b.id)-nights(a.id)).map(room=>[esc(room.name),bookings(room.id),nights(room.id),percent(nights(room.id),days),naira(money(room.id))]),
      ['All apartments',all(bookings),all(nights),overall(entries),naira(all(money))]);
    const source = (key,field) => sum(entries.map(entry=>entry.sources[key]?.[field] ?? 0));
    const keys = Object.keys(bookingSources);
    document.getElementById('by-source').innerHTML = table('Bookings by source',['Source','Bookings','Nights'],
      keys.map(key=>[bookingSources[key],source(key,'bookings'),source(key,'nights')]),
      ['All bookings',sum(keys.map(key=>source(key,'bookings'))),sum(keys.map(key=>source(key,'nights')))]);
  };
  document.getElementById('occupancy-month').addEventListener('change',event=>{
    picked = event.target.value;
    const url = new URL(location.href);
    if (picked) url.searchParams.set('month',picked); else url.searchParams.delete('month');
    history.replaceState(null,'',url);
    draw();
  });
  draw();
}

/* ── Spending: money out, set against money in ── */
async function spendingPage(feedback='') {
  const data = await api('spending');
  today = data.today;
  const monthOf = key => new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(key+'-01'));
  const monthShort = key => new Intl.DateTimeFormat('en-GB',{month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(key+'-01'));
  const sum = values => values.reduce((total,value)=>total+value,0);
  const months = [];
  for (let key = data.from.slice(0,7); key<=today.slice(0,7); key = new Date(Date.UTC(Number(key.slice(0,4)),Number(key.slice(5)),1)).toISOString().slice(0,7)) months.push(key);
  const spentIn = key => sum(data.expenses.filter(e=>e.spent_on.startsWith(key)).map(e=>e.amount_kobo));
  let picked = months.includes(params.get('month')) ? params.get('month') : '';
  const totalsTable = (label,heads,body,total) => `<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(label)}"><table class="finance-table totals-table">
    <thead><tr>${heads.map(head=>`<th scope="col">${head}</th>`).join('')}</tr></thead>
    <tbody>${body.map(row=>`<tr><th scope="row">${row[0]}</th>${row.slice(1).map((cell,i)=>`<td data-label="${heads[i+1]}">${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr><th scope="row">${total[0]}</th>${total.slice(1).map((cell,i)=>`<td data-label="${heads[i+1]}">${esc(cell)}</td>`).join('')}</tr></tfoot></table></div>`;
  const categoryOptions = picked => data.categories.map(name=>`<option ${name===picked?'selected':''}>${esc(name)}</option>`).join('');
  main.innerHTML = ownerShell('Spending',`
    <div id="spending-stats"></div>
      <section class="panel">${panelHead('By month')}
        ${totalsTable('Money in and spending by month',['Month','Money in','Spending','Left over'],
          months.map(key=>[monthShort(key)+(key===today.slice(0,7) ? ' <small class="muted">so far</small>' : ''),naira(data.income[key] ?? 0),naira(spentIn(key)),naira((data.income[key] ?? 0)-spentIn(key))]),
          ['All months',naira(sum(months.map(key=>data.income[key] ?? 0))),naira(sum(months.map(spentIn))),naira(sum(months.map(key=>(data.income[key] ?? 0)-spentIn(key))))])}
        <p class="muted occupancy-note">Money in is the same as on the Occupancy page.</p></section>
    <section class="panel">${panelHead('Spending',`<label class="month-pick"><span class="visually-hidden">Show</span><select id="spending-month"><option value="">Since ${esc(dateLabel.format(new Date(data.from)))}</option>${
      [...months].reverse().map(key=>`<option value="${key}" ${key===picked?'selected':''}>${monthOf(key)}</option>`).join('')}</select></label>`)}
      <div id="by-category"></div><div id="spending-list"></div></section>
      <section class="panel add-spending">${panelHead('Add spending')}
        ${form('add-spending',`<div class="fields">${input('Date','spentOn','date',`max="${today}" min="${data.from}" value="${today}"`)}
          <label>Amount (₦)<input name="amount" data-amount inputmode="decimal" required placeholder="0"></label></div>
          ${input('What it was for','details','text','maxlength="200" placeholder="Diesel, salary, repairs…"')}
          <label>Category<select name="category" required>${categoryOptions('')}</select></label>`,'Add spending')}</section>
    <section class="panel booking-import" id="records-import">${panelHead('Upload your records workbook')}
      <p class="muted">The MA Operational and Financial Records file. It brings in who stayed each night, the money received, spending and caution deposits. The pricing tab is not used.</p>
      ${form('preview-records',input('Records workbook','workbook','file','accept=".xlsx"'),'Preview')}
      <div id="records-preview" hidden></div></section>`,
    {detail:'Money going out, and what is left after it.',actions:'<a class="button outline" href="/owner/occupancy">Occupancy</a>'});
  wireLogout();
  wireAmounts(main);
  toast(feedback);
  const draw = () => {
    const list = data.expenses.filter(e=>!picked || e.spent_on.startsWith(picked));
    const moneyIn = picked ? data.income[picked] ?? 0 : sum(Object.values(data.income)), out = sum(list.map(e=>e.amount_kobo));
    document.getElementById('spending-stats').innerHTML = statStrip([['Money in',naira(moneyIn)],['Spending',naira(out)],['Left over',naira(moneyIn-out)]]);
    const byCategory = data.categories.map(name=>[name,sum(list.filter(e=>e.category===name).map(e=>e.amount_kobo))]).filter(([,value])=>value).sort((a,b)=>b[1]-a[1]);
    document.getElementById('by-category').innerHTML = list.length ? totalsTable('Spending by category',['Category','Amount','Share'],
      byCategory.map(([name,value])=>[esc(name),naira(value),`${Math.round(value/out*100)}%`]),['All spending',naira(out),'100%']) : emptyState('No spending recorded for this period.');
    document.getElementById('spending-list').innerHTML = list.length ? `<details class="spending-entries"${list.length<=12 ? ' open' : ''}><summary>Every entry · ${list.length}</summary><div class="table-scroll" tabindex="0" role="region" aria-label="Spending entries"><table class="finance-table spending-table">
      <thead><tr><th scope="col">What it was for</th><th scope="col">Date</th><th scope="col">Category</th><th scope="col">Amount</th><th scope="col"><span class="visually-hidden">Remove</span></th></tr></thead>
      <tbody>${list.map(e=>`<tr><th scope="row">${esc(e.details)}</th><td data-label="Date">${esc(dateLabel.format(new Date(e.spent_on)))}</td>
        <td data-label="Category"><select data-category="${esc(e.id)}" aria-label="Category for ${esc(e.details)}">${categoryOptions(e.category)}</select></td>
        <td data-label="Amount">${esc(naira(e.amount_kobo))}</td><td><button type="button" class="text-button danger" data-remove="${esc(e.id)}">Remove</button></td></tr>`).join('')}</tbody></table></div></details>` : '';
  };
  document.getElementById('spending-month').addEventListener('change',event=>{
    picked = event.target.value;
    const url = new URL(location.href); if (picked) url.searchParams.set('month',picked); else url.searchParams.delete('month'); history.replaceState(null,'',url);
    draw();
  });
  main.addEventListener('change',async event=>{
    const select = event.target.closest('[data-category]');
    if (!select) return;
    select.disabled = true;
    try { await api('spending',{action:'category',id:select.dataset.category,category:select.value}); data.expenses.find(e=>e.id===select.dataset.category).category = select.value; draw(); document.querySelector('.spending-entries')?.setAttribute('open',''); toast('Category changed.'); }
    catch (error) { toast(error.message,true); select.disabled = false; }
  });
  main.addEventListener('click',async event=>{
    const button = event.target.closest('[data-remove]');
    if (!button) return;
    const entry = data.expenses.find(e=>e.id===button.dataset.remove);
    if (!confirm(`Remove “${entry.details}”, ${naira(entry.amount_kobo)}?`)) return;
    button.disabled = true;
    try { await api('spending',{action:'delete',id:entry.id}); await spendingPage('Spending removed.'); }
    catch (error) { toast(error.message,true); button.disabled = false; }
  });
  wire('add-spending',async values=>{ await api('spending',{...values,action:'add',amount:plainAmount(values.amount)}); await spendingPage('Spending added.'); });
  draw();
  wireRecordsImport();
}
function wireRecordsImport() {
  const preview = document.getElementById('records-preview'), uploadForm = document.getElementById('preview-records');
  const send = async (file,token) => {
    const response = await fetch('/api/records-workbook',{method:'POST',headers:{'Content-Type':'application/octet-stream',...(token ? {'X-Records-Preview':token} : {})},body:file});
    const result = await response.json().catch(()=>null);
    if (!response.ok || !result) throw new Error(result?.error ?? 'The workbook could not be read. Please try again.');
    return result;
  };
  uploadForm.addEventListener('change',()=>{ preview.hidden = true; preview.replaceChildren(); });
  wire('preview-records',async ({workbook},status)=>{
    if (!workbook?.name.toLowerCase().endsWith('.xlsx')) throw new Error('Choose an Excel .xlsx file.');
    if (workbook.size>2*1024*1024) throw new Error('The workbook must be under 2 MB.');
    status.textContent = 'Reading the workbook…';
    const plan = await send(workbook);
    status.textContent = '';
    const monthOf = key => new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(key+'-01'));
    preview.innerHTML = `<h3>What will go in</h3>
      <div class="table-scroll"><table class="finance-table totals-table"><thead><tr><th scope="col">Month</th><th scope="col">Stays</th><th scope="col">Nights added</th><th scope="col">Money in</th><th scope="col">Spending</th></tr></thead>
        <tbody>${plan.months.map(m=>`<tr><th scope="row">${esc(monthOf(m.month))}</th><td data-label="Stays">${m.stays}</td><td data-label="Nights added">${m.nights}</td><td data-label="Money in">${esc(naira(m.incomeKobo))}</td><td data-label="Spending">${esc(naira(m.spendingKobo))}</td></tr>`).join('')}</tbody></table></div>
      <p class="muted">${plural(plan.pastNights,'night')} already stayed go into Occupancy. ${plan.upcomingNights ? `${plural(plan.upcomingNights,'upcoming night')} will show as booked on the website. ` : ''}${plural(plan.caution,'caution deposit')} go on the Caution fees page. Nights already on the dashboard are not added twice.</p>
      ${plan.conflicts.length ? `<p class="workbook-warning">These upcoming nights clash with a booking already on the website, so they won’t be added:</p>
        <ul class="booking-sheet-problems">${plan.conflicts.map(c=>`<li>${esc(c.room)} · ${esc(rateDay(c.night))} · ${esc(c.guest)} (taken by ${esc(c.with)})</li>`).join('')}</ul>` : ''}
      ${plan.notes.length ? `<details class="workbook-notes"><summary>${plural(plan.notes.length,'thing')} to check in the file</summary><ul>${plan.notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}
      <p class="muted">Saving replaces the money, spending and caution deposits from any earlier upload. Spending you typed in here stays.</p>
      <button type="button" id="save-records">Save to the dashboard</button><p class="notice" id="records-result" role="status" aria-live="polite"></p>`;
    preview.hidden = false;
    preview.querySelector('#save-records').addEventListener('click',async event=>{
      const button = event.currentTarget, notice = document.getElementById('records-result');
      button.disabled = true; notice.removeAttribute('data-error'); notice.textContent = 'Saving…';
      try { await send(workbook,plan.token); await spendingPage('Records saved. Occupancy, Spending and Caution fees now include them.'); scrollTo({top:0}); }
      catch (error) { notice.setAttribute('data-error',''); notice.textContent = error.message; button.disabled = false; }
    });
  });
}

/* ── Room status ── */
const roomStates = {free:'Free',expected:'Arriving',occupied:'Occupied',dirty:'Needs cleaning',repair:'Under repair'};
function roomBoard(data) {
  const day = iso => dayMonth.format(new Date(iso));
  const counts = {all:data.rooms.length};
  for (const row of data.rooms) counts[row.state] = (counts[row.state] ?? 0)+1;
  const line = row => ({
    free:()=>[row.next ? `Until ${day(row.next)}` : 'No bookings ahead'],
    expected:()=>[row.guest ?? 'Guest',row.pending ? 'Waiting for payment' : `Not checked in yet, until ${day(row.until)}`],
    occupied:()=>[row.guest ?? 'Guest',row.until<today ? `Checkout was due ${day(row.until)}` : row.until===today ? 'Checks out today' : `Until ${day(row.until)}${row.sheet ? ', from the booking sheet' : ''}`],
    dirty:()=>[{waiting:'Nobody is cleaning it yet',assigned:`Given to ${row.staff}`,in_progress:`${row.staff} is cleaning now`,damage:'Damage found'}[row.cleaning],row.expected ? `${row.expected.guest ?? 'A guest'} arrives today or is expected now` : ''],
    repair:()=>[row.reason,`Until ${day(row.until)}`]
  })[row.state]();
  const action = row => row.state!=='dirty' ? '' : row.cleaning==='damage' ? (user.role==='owner' ? '<a class="button outline small" href="/owner/reports">See report</a>' : '')
    : row.cleaning==='in_progress' ? '' : `${row.cleaning==='waiting' && user.role==='owner' ? `<a class="button small" href="/owner/housekeeping?turnover=${encodeURIComponent(row.booking)}#assign-cleaning">Assign</a>` : ''}<button type="button" class="outline small" data-room-ready="${esc(row.booking)}">Mark ready</button>`;
  return `<section class="panel room-board">${panelHead('Room status')}
    <div class="toolbar">${filterTabs([['all','All'],...Object.entries(roomStates)],counts)}</div>
    <ul class="rows room-grid">${data.rooms.map(row=>{
      const room = roomFor(row.id), [first,second] = line(row);
      return `<li class="row room-tile" data-state="${row.state}" data-groups="all ${row.state}" data-search="">
        <div class="room-tile-head"><strong>${esc(room?.name ?? row.id)}</strong><span class="room-state" data-state="${row.state}">${row.cleaning==='in_progress' ? 'Being cleaned' : roomStates[row.state]}</span></div>
        <p>${esc(first)}</p>${second ? `<small>${esc(second)}</small>` : ''}${row.via ? `<small>${esc(`Shares its space with ${row.via}`)}</small>` : ''}
        ${action(row) ? `<div class="room-tile-actions">${action(row)}</div>` : ''}</li>`;
    }).join('')}</ul><p class="filter-empty" id="rooms-empty" hidden>No apartments here.</p></section>`;
}
function wireRoomBoard(refresh) {
  const board = main.querySelector('.room-board');
  wireFilter(board,params.get('view') ?? 'all','rooms-empty');
  board.addEventListener('click',async event=>{
    const button = event.target.closest('[data-room-ready]');
    if (!button) return;
    button.disabled = true;
    try { await api('room-ready',{booking:button.dataset.roomReady}); await refresh('Apartment is ready.'); }
    catch (error) { toast(error.message,true); button.disabled = false; }
  });
}
// The same for the owner and managers.
const repairForm = partnerRooms => `<section class="panel">${panelHead('Block dates for repairs')}
    <p class="panel-note">Blocked dates can’t be booked until the block is removed.</p>
    ${form('repair-block',`<label>Apartment<select name="room" required>${options(partnerRooms)}</select></label><div class="fields">${input('Block from','arrival','date',`min="${today}"`)}${input('Reopens on','departure','date',`min="${today}"`)}</div><label>Reason<textarea name="reason" maxlength="300" required placeholder="e.g. Replacing the kitchen tap"></textarea></label>`,'Block dates')}
  </section>`;
const repairList = blocks => `<section class="panel">${panelHead('Repair blocks',`<span class="panel-count">${blocks.length}</span>`)}${bookingRows(blocks,'No repair blocks.',null,['Apartment and reason','Dates','','Status',''])}</section>`;
const wireRepairForm = refresh => wire('repair-block',async values=>{ await api('repair-blocks',values); await refresh('Repair dates blocked.'); });
async function staffRooms(feedback='') {
  const data = await api('room-status');
  today = data.today;
  main.innerHTML = deskShell('Rooms',`${roomBoard(data)}
    ${calendarPanel()}
    ${repairForm(data.partnerRooms)}
    ${repairList(data.blocks)}`,{detail:esc(fullDateLabel.format(new Date(today)))});
  wireLogout();
  wireBookingActions(main.querySelector('.app-main'),staffRooms);
  wireCalendar();
  wireRoomBoard(staffRooms);
  wireRepairForm(staffRooms);
  toast(feedback);
}

/* ── Guest requests ── */
const neededLabel = value => value ? `${shortDate.format(new Date(value.slice(0,10)))}, ${scheduledTime(value.slice(11))}` : 'As soon as possible';
const requestFields = kinds => `<label>What is needed?<select name="kind" required>${kinds.map(kind=>`<option>${esc(kind)}</option>`).join('')}</select></label>
  <label><span>Details <span class="muted">(optional)</span></span><textarea name="details" maxlength="500" rows="2" placeholder="e.g. Two bath towels, or where the taxi should go"></textarea></label>
  <label><span>When? <span class="muted">(leave empty for as soon as possible)</span></span><input type="datetime-local" name="neededAt" min="${today}T00:00"></label>`;
function requestRow(item, staff=[]) {
  const place = item.roomName ?? roomName(item.room);
  const open = item.status==='open';
  return `<li class="row" data-groups="${open ? item.staff ? 'given' : 'new' : 'closed'}" data-search="${esc([item.kind,item.details,place,item.guest,item.staffEmail].filter(Boolean).join(' ').toLowerCase())}">
    <div class="row-main"><strong>${esc(item.kind)}</strong>${item.details ? `<p class="row-text">${esc(item.details)}</p>` : ''}<span class="row-sub">${esc([place,item.guest].filter(Boolean).join(' · '))}</span></div>
    <div class="row-dates"><span>${esc(neededLabel(item.needed_at))}</span><small>Asked ${esc(clockLabel.format(new Date(item.created)))}</small></div>
    <div class="row-actions">${open ? `${staff.length ? `<select data-give="${esc(item.id)}" aria-label="Give ${esc(item.kind)} to a staff member"><option value="">${item.staff ? '' : 'Give to…'}</option>${staff.map(member=>`<option value="${esc(member.id)}" ${member.id===item.staff?'selected':''}>${esc(member.email)}</option>`).join('')}</select>` : ''}<button type="button" class="small" data-request="${esc(item.id)}" data-action="done">Done</button>`
      : `<span class="booking-status" data-status="${item.status==='done'?'confirmed':'cancelled'}">${item.status==='done'?'Done':'Cancelled'}</span>`}</div></li>`;
}
function wireRequests(root, refresh) {
  const act = async (control,data,message) => {
    control.disabled = true;
    try { const result = await api('guest-request-action',data); await refresh(typeof message==='function' ? message(result) : message); }
    catch (error) { toast(error.message,true); control.disabled = false; }
  };
  root.addEventListener('click',event=>{
    const button = event.target.closest('[data-request]');
    if (button) act(button,{id:button.dataset.request,action:button.dataset.action},button.dataset.action==='done' ? 'Request done.' : 'Request cancelled.');
  });
  root.addEventListener('change',event=>{
    const select = event.target.closest('[data-give]');
    if (select?.value) act(select,{id:select.dataset.give,action:'give',staff:select.value},result=>`Given to ${result.staff}.${result.emailed ? ' They’ve been emailed.' : ''}`);
  });
}
async function requestDesk(feedback='') {
  const data = await api('guest-requests');
  const group = item => item.status!=='open' ? 'closed' : item.staff ? 'given' : 'new';
  const counts = {new:0,given:0,closed:0};
  for (const item of data.requests) counts[group(item)]++;
  main.innerHTML = deskShell('Requests',`
    <div class="log-grid list-first"><section class="panel">${panelHead('Add a request')}${data.stays.length ? form('desk-request',`
        <label>For<select name="booking" required>${data.stays.map(stay=>`<option value="${esc(stay.id)}">${esc(stay.roomName ?? roomName(stay.room))}${stay.guest ? ', '+esc(stay.guest) : ''}</option>`).join('')}</select></label>${requestFields(data.kinds)}`,'Add request')
        : '<p class="muted">You can add a request when a guest is staying.</p>'}</section>
      <section class="panel filtered-panel"><div class="toolbar">${filterTabs([['new','New'],['given','Given out'],['closed','Closed']],counts)}${searchBox('Search requests')}</div>
        <ul class="rows request-rows">${data.requests.map(item=>requestRow(item,data.staff)).join('')}</ul>
        <p class="filter-empty" id="requests-empty" hidden>Nothing here.</p></section></div>`,
    {detail:'Guests send these from Room services. Give each one to a staff member, or mark it done yourself.'});
  wireLogout();
  wireFilter(main.querySelector('.filtered-panel'),params.get('view') ?? (counts.new || !counts.given ? 'new' : 'given'),'requests-empty');
  wireRequests(main.querySelector('.request-rows'),requestDesk);
  wire('desk-request',async values=>{ await api('guest-requests',values); await requestDesk('Request added.'); });
  toast(feedback);
}

/* ── Blocked guests ── */
async function blockedGuests(feedback='') {
  const {guests} = await api('blocked-guests');
  const from = name => esc(params.get(name) ?? '');
  main.innerHTML = ownerShell('Blocked guests',`
    <div class="log-grid"><section class="panel">${panelHead('Block a guest')}${form('block-guest',`
        <label>Full name<input name="name" required maxlength="120" value="${from('name')}"></label>
        <label><span>Phone <span class="muted">(optional)</span></span><input name="phone" type="tel" maxlength="28" placeholder="0803 123 4567" value="${params.get('phone') ? '+'+from('phone') : ''}"></label>
        <label><span>Email <span class="muted">(optional)</span></span><input name="email" type="email" maxlength="254" autocapitalize="off" value="${from('email')}"></label>
        <label>Reason<textarea name="reason" required maxlength="300" rows="3" placeholder="Only you and your managers see this"></textarea></label>`,'Block guest')}
        <p class="muted log-rule">A phone number or email stops them booking online. With only a name, you get a warning, because two people can share a name.</p></section>
      <section class="panel">${panelHead('Blocked',`<span class="panel-count">${guests.length}</span>`)}
        ${guests.length ? `<ul class="list offer-list">${guests.map(guest=>`<li><div><strong>${esc(guest.name)}</strong><p>${esc(guest.reason)}</p><small>${esc([guest.phone && '+'+guest.phone,guest.email,'since '+dateLabel.format(new Date(guest.created))].filter(Boolean).join(' · '))}</small></div>
          <button type="button" class="outline small" data-unblock="${esc(guest.id)}" data-name="${esc(guest.name)}">Unblock</button></li>`).join('')}</ul>` : emptyState('Nobody is blocked.')}</section></div>`,
    {detail:'People you don’t want back. You’re warned if they try to book.'});
  wireLogout();
  wire('block-guest',async values=>{ await api('blocked-guests',values); for (const key of ['name','phone','email']) params.delete(key); history.replaceState(null,'','/owner/blocked'); await blockedGuests(`${values.name.trim()} is blocked.`); });
  for (const button of main.querySelectorAll('[data-unblock]')) button.onclick = async()=>{
    if (!confirm(`Unblock ${button.dataset.name}? They can book again.`)) return;
    button.disabled = true;
    try { const {name} = await api('blocked-guest-remove',{id:button.dataset.unblock}); await blockedGuests(`${name} is no longer blocked.`); }
    catch (error) { toast(error.message,true); button.disabled = false; }
  };
  toast(feedback);
}

/* ── Guests: confirm an email address ── */
async function confirmEmailPage() {
  const token = new URLSearchParams(location.hash.slice(1)).get('token');
  history.replaceState(null,'','/confirm');
  let title = 'Your email is confirmed', text = '', done = true;
  try { const {email} = await api('email-confirm',{token:token ?? ''}); text = `We’ll send your booking details and receipts to ${email}.`; }
  catch (error) { title = 'This link didn’t work'; text = error.message; done = false; }
  main.innerHTML = `<section class="narrow section"><h1>${title}</h1><p>${esc(text)}</p><a class="button" href="${done ? '/stays' : '/account'}">${done ? 'Browse apartments' : 'Go to my account'}</a></section>`;
}
const confirmBanner = () => `<div class="banner banner-ask" role="status"><div><strong>Confirm your email</strong><p>Open the link we sent to ${emailHtml(user.email)}, so your booking details and receipts reach you. Not there? Check your spam folder.</p>
  <p class="banner-links"><button type="button" class="text-button" id="confirm-again">Send the link again</button></p></div></div>`;
function wireConfirmBanner() {
  document.getElementById('confirm-again')?.addEventListener('click',async event=>{
    const button = event.currentTarget;
    button.disabled = true;
    try { const {email} = await api('email-confirm',{}); toast(`Link sent to ${email}.`); }
    catch (error) { toast(error.message,true); button.disabled = false; }
  });
}

function workbookImportPanel() {
  return `<section class="panel booking-import">
    ${panelHead('Import bookings from Excel')}
    <p class="muted">Upload your Booking Record workbook. Review the reservations and any conflicts before adding dates to the guest calendar.</p>
    ${form('preview-workbook',`<div class="workbook-fields">
      ${input('Month and year','month','month',`value="${esc(today.slice(0,7))}" min="2000-01" max="2099-12"`)}
      ${input('Booking workbook','workbook','file','accept=".xlsx"')}
    </div>`,'Preview bookings')}
    <div id="workbook-preview" hidden></div>
  </section>`;
}

const workbookStatus = {occupied:'Occupied',paid:'Paid future booking',clean:'Clean and ready',unclean:'Unclean'};
const workbookResult = {ready:'Ready to publish',conflict:'Conflict',past:'Past stay',history:'Past stay, ready to add','already added':'Already imported'};
const workbookDates = (arrival,departure) => `${dateLabel.format(new Date(arrival))} to ${dateLabel.format(new Date(departure))}`;

function bookingSheetPanel(settings) {
  const ready = settings?.viewerEmail && settings.schedulerReady;
  return `<section class="panel booking-import">
    ${panelHead('Sync bookings from Google Sheets',settings?.enabled ? '<span class="pill">Nightly sync on</span>' : '')}
    ${!ready ? '<p class="muted">Google Sheets setup is pending. You can still upload Excel files below.</p>' : `
      <p class="muted">Share your Booking Record sheet with <strong>${emailHtml(settings.viewerEmail)}</strong> as a Viewer. Paste the Google Sheets link and preview it to turn on nightly sync.</p>
      <p class="muted">Sync is scheduled for 1:00 AM Lagos time. Include the year in new month headings, for example <strong>MA Booking Management Sheet January 2027</strong>.</p>
      ${form('preview-booking-sheet',input('Google Sheets link','link','url',`value="${esc(settings.link)}" placeholder="https://docs.google.com/spreadsheets/d/…/edit" maxlength="2048"`),'Preview Google Sheet')}
      <div id="booking-sheet-preview" class="booking-sheet-preview" hidden></div>`}
    ${settings?.lastSuccess ? `<p class="muted">Last successful sync: ${esc(new Date(settings.lastSuccess).toLocaleString('en-NG',{timeZone:'Africa/Lagos'}))} Lagos time</p>` : ''}
    ${settings?.message ? `<p class="workbook-warning" role="status">${esc(settings.message)}</p>` : ''}
    ${settings?.enabled ? `<div class="booking-sheet-actions">
      <button type="button" class="outline small" id="sync-sheet-now">Sync now</button>
      <button type="button" class="outline small" id="pause-sheet-sync">Pause nightly sync</button>
    </div><p class="notice" id="booking-sheet-status" role="status" aria-live="polite"></p>` : ''}
  </section>`;
}

function wireBookingSheet() {
  const sheetForm = document.getElementById('preview-booking-sheet');
  const preview = document.getElementById('booking-sheet-preview');
  let revision = 0;
  sheetForm?.addEventListener('input',()=>{
    revision++;
    preview.hidden = true;
    preview.replaceChildren();
  });
  wire('preview-booking-sheet',async ({link},status)=>{
    const attempt = ++revision;
    preview.hidden = true;
    status.textContent = 'Reading Google Sheet…';
    const result = await api('booking-sheet-sync',{action:'preview',link});
    status.textContent = '';
    if (attempt!==revision) return;
    const blocked = result.conflicts.length || result.issues.length;
    preview.innerHTML = `<h3>Calendar preview</h3>
      <p class="muted">${plural(result.added,'night')} to block · ${plural(result.removed,'sheet-managed night')} to reopen${result.pastNights ? ` · ${plural(result.pastNights,'past night')} to add to Occupancy` : ''}</p>
      ${result.months.map(month=>`<details class="workbook-notes"><summary>${esc(month.month)} · ${plural(month.bookings.length,'booking')}</summary>
        <ul>${month.bookings.map(stay=>`<li>${esc(stay.name)} · ${esc(stay.guest)} · ${esc(workbookDates(stay.arrival,stay.departure))}</li>`).join('')}</ul>
        ${month.missingDays.length ? `<p class="muted">Dates outside the sheet stay as they are. Missing day columns: ${month.missingDays.join(', ')}.</p>` : ''}
      </details>`).join('')}
      ${blocked ? `<p class="workbook-warning">Review these entries in Google Sheets and preview again.</p>
        <ul class="booking-sheet-problems">
          ${result.conflicts.map(item=>`<li>${esc(item.room)} · ${esc(rateDay(item.night))} · ${esc(item.source)}</li>`).join('')}
          ${result.issues.map(item=>`<li>${esc(item.room)} · ${esc(rateDay(item.night))} · Check cell ${esc(item.cell)}</li>`).join('')}
        </ul>` : '<button type="button" id="connect-booking-sheet">Turn on nightly sync</button>'}
      <p class="notice" id="booking-sheet-confirm-status" role="status" aria-live="polite"></p>`;
    preview.hidden = false;
    preview.querySelector('#connect-booking-sheet')?.addEventListener('click',async event=>{
      const button = event.currentTarget;
      const notice = document.getElementById('booking-sheet-confirm-status');
      button.disabled = true;
      notice.textContent = 'Connecting and updating availability…';
      try {
        await api('booking-sheet-sync',{action:'connect',link,previewToken:result.previewToken});
        await ownerBookings('Google Sheet connected. Nightly sync is on.');
      } catch (error) {
        notice.setAttribute('data-error','');
        notice.textContent = error.message;
        button.disabled = false;
      }
    });
  });
  for (const [id,action] of [['sync-sheet-now','sync'],['pause-sheet-sync','pause']]) {
    document.getElementById(id)?.addEventListener('click',async event=>{
      const button = event.currentTarget;
      const status = document.getElementById('booking-sheet-status');
      button.disabled = true;
      status.removeAttribute('data-error');
      status.textContent = action==='sync' ? 'Syncing the sheet…' : 'Pausing the nightly schedule…';
      try {
        const result = await api('booking-sheet-sync',{action});
        await ownerBookings(action==='sync' && result.status!=='paused'
          ? `Sheet synced. ${plural(result.added,'night')} blocked and ${plural(result.removed,'night')} released.${result.pastNights ? ` ${plural(result.pastNights,'past night')} added to Occupancy.` : ''}`
          : 'Nightly sync is paused. Published calendar dates are still in place.');
      } catch (error) {
        status.setAttribute('data-error','');
        status.textContent = error.message;
        button.disabled = false;
      }
    });
  }
}

function renderWorkbookPreview(data) {
  const {bookings,readiness,issues,missingDays} = data;
  const count = status => bookings.filter(stay=>stay.result===status).length;
  const ready = count('ready');
  const conflicts = count('conflict');
  return `<h3>Import preview</h3>
    <p class="muted">${plural(ready,'booking')} ready to publish · ${plural(conflicts,'conflict')} · ${count('already added')} already imported · ${plural(count('past')+count('history'),'past booking')}</p>
    ${data.pastNights ? `<p class="muted">${plural(data.pastNights,'past night')} since 1 November 2026 will be added to Occupancy.</p>` : ''}
    ${missingDays.length ? `<p class="workbook-warning">Missing day columns: ${missingDays.join(', ')}. This upload won’t change those dates.</p>` : ''}
    ${issues.length ? `<details class="workbook-notes"><summary>${plural(issues.length,'cell')} to review</summary>
      <p class="muted">These cells need a guest name and a recognised booking colour before they can be imported.</p>
      <ul>${issues.map(item=>`<li>${esc(item.room)} · ${esc(rateDay(item.night))} · Excel cell ${esc(item.cell)}</li>`).join('')}</ul>
    </details>` : ''}
    ${bookings.length ? `<div class="workbook-table" role="region" aria-label="Bookings in this workbook" tabindex="0"><table>
      <thead><tr><th scope="col">Apartment and guest</th><th scope="col">Check-in to checkout</th><th scope="col">Workbook status</th><th scope="col">Preview result</th></tr></thead>
      <tbody>${[...bookings].sort((a,b)=>(a.result==='conflict'?-1:0)-(b.result==='conflict'?-1:0) || a.arrival.localeCompare(b.arrival)).map(stay=>`<tr>
        <td><strong>${esc(stay.name)}</strong><small>${esc(stay.guest)}</small></td>
        <td>${esc(workbookDates(stay.arrival,stay.departure))}</td>
        <td>${stay.statuses.map(status=>`<span class="workbook-status" data-color="${esc(status)}">${esc(workbookStatus[status])}</span>`).join('')}</td>
        <td><strong>${esc(workbookResult[stay.result])}</strong>
          ${stay.conflict ? `<small>${esc(stay.conflict.source)} · ${esc(stay.conflict.name)} · ${esc(workbookDates(stay.conflict.arrival,stay.conflict.departure))}</small>` : ''}
        </td></tr>`).join('')}</tbody>
    </table></div>` : '<p>No bookings were recognised for this month.</p>'}
    ${readiness.length ? `<details class="workbook-notes"><summary>Room readiness · ${plural(readiness.length,'marked date')}</summary>
      <p class="muted">Cleaning colours are shown here for reference. They do not change guest availability.</p>
      <ul>${readiness.map(item=>`<li>${esc(item.room)} · ${esc(rateDay(item.night))} · <span class="workbook-status" data-color="${esc(item.status)}">${esc(workbookStatus[item.status])}</span></li>`).join('')}</ul>
    </details>` : ''}
    ${ready || data.pastNights ? `<p class="muted">Publishing adds the ready bookings only. Existing bookings and calendar blocks stay in place.</p>
      <button type="button" id="publish-workbook">${ready ? `Publish ${plural(ready,'booking')}` : `Add ${plural(data.pastNights,'past night')}`}</button>` : ''}
    <p class="notice" id="workbook-result" role="status" aria-live="polite"></p>`;
}

function wireWorkbookImport() {
  const preview = document.getElementById('workbook-preview');
  const uploadForm = document.getElementById('preview-workbook');
  let version = 0;
  uploadForm.addEventListener('change',()=>{
    version++;
    preview.hidden = true;
    preview.replaceChildren();
  });
  async function upload(file,month,token) {
    const response = await fetch('/api/booking-workbook?month='+encodeURIComponent(month),{
      method:'POST',headers:{'Content-Type':'application/octet-stream',...(token ? {'X-Booking-Preview':token} : {})},body:file
    });
    const result = await response.json().catch(()=>null);
    if (!response.ok || !result) throw new Error(result?.error ?? 'The workbook could not be processed. Please try again.');
    return result;
  }
  wire('preview-workbook', async ({workbook,month},status) => {
    const revision = ++version;
    preview.hidden = true;
    preview.replaceChildren();
    if (!workbook?.name.toLowerCase().endsWith('.xlsx')) throw new Error('Choose an Excel .xlsx file.');
    if (workbook.size>2*1024*1024) throw new Error('The workbook must be under 2 MB.');
    status.textContent = 'Reading the workbook…';
    const data = await upload(workbook,month);
    if (revision!==version) { status.textContent = ''; return; }
    preview.innerHTML = renderWorkbookPreview(data);
    preview.hidden = false;
    status.textContent = '';
    preview.querySelector('#publish-workbook')?.addEventListener('click',async event=>{
      const button = event.currentTarget;
      const notice = preview.querySelector('#workbook-result');
      button.disabled = true;
      for (const field of uploadForm.elements) field.disabled = true;
      notice.removeAttribute('data-error');
      notice.textContent = 'Publishing bookings…';
      try {
        const result = await upload(workbook,month,data.token);
        await ownerBookings([result.published || !result.pastNights ? `${plural(result.published,'booking')} published to the guest calendar.` : '',result.pastNights ? `${plural(result.pastNights,'past night')} added to Occupancy.` : ''].filter(Boolean).join(' '));
      } catch (error) {
        notice.setAttribute('data-error','');
        notice.textContent = error.message;
        button.disabled = false;
        for (const field of uploadForm.elements) field.disabled = false;
      }
    });
  });
}

function externalReservationsPanel(holds) {
  const stays = [];
  for (const hold of holds) {
    const last = stays.at(-1);
    if (last?.room===hold.room && last.guest_name===hold.guest_name && last.departure===hold.arrival) last.departure = hold.departure;
    else stays.push({...hold});
  }
  const optionsWith = picked => `<option value="">Choose apartment</option>${rooms.filter(room=>!room.unlisted && !room.retired).map(room=>
    `<option value="${esc(room.id)}" ${room.id===picked ? 'selected' : ''}>${esc(room.name)}</option>`).join('')}`;
  const options = optionsWith('');
  return `<section class="panel" id="external-reservations">${panelHead('Calendar reservations')}
    <p class="muted">Reservations from the sheet or desk calendar. Guest emails and payments are only available for bookings with a guest account.</p>
    ${stays.length ? `<ul class="list">${stays.map(stay=>`<li><details class="walk-in-change">
      <summary>${esc(stay.guest_name)} · ${esc(roomName(stay.room))} · ${esc(stayRange(stay))}</summary>
      ${nightsBetween(stay.arrival>today ? stay.arrival : today,stay.departure)>1 ? `<form class="form" data-calendar-move data-calendar-shorten>
        <input type="hidden" name="guest" value="${esc(stay.guest_name)}"><input type="hidden" name="from" value="${esc(stay.room)}">
        <input type="hidden" name="arrival" value="${esc(stay.arrival)}"><input type="hidden" name="departure" value="${esc(stay.departure)}">
        <div class="fields">
          <label>Keep check-in<input type="date" name="newArrival" value="${esc(stay.arrival)}" min="${esc(stay.arrival)}" max="${esc(addDays(stay.departure,-1))}" ${stay.arrival<today ? 'readonly' : ''} required></label>
          <label>Keep checkout<input type="date" name="newDeparture" value="${esc(stay.departure)}" min="${esc(addDays(stay.arrival>today ? stay.arrival : today,1))}" max="${esc(stay.departure)}" required></label>
        </div>
        <button class="small">Shorten reservation</button>${note}
      </form>` : ''}
      <form class="form" data-calendar-move>
        <input type="hidden" name="guest" value="${esc(stay.guest_name)}"><input type="hidden" name="from" value="${esc(stay.room)}">
        <input type="hidden" name="arrival" value="${esc(stay.arrival)}"><input type="hidden" name="departure" value="${esc(stay.departure)}">
        <label>Apartment<select name="room" required>${optionsWith(stay.room)}</select></label>
        <div class="fields"><label>New check-in<input name="newArrival" type="date" required value="${esc(stay.arrival)}" min="${stay.arrival<today ? stay.arrival : today}"></label>
        <label>New checkout<input name="newDeparture" type="date" required value="${esc(stay.departure)}" min="${addDays(today,1)}"></label></div>
        <button class="small">Move reservation</button>${note}
      </form></details></li>`).join('')}</ul>` : ''}
    <details class="walk-in-change"><summary class="button outline small">Move a reservation from the workbook</summary>
      <p class="muted">Use this for a reservation missing from the site. Enter the guest name and dates as they are in the workbook, then where and when to move it. To change only the dates, choose the same apartment.</p>
      <form class="form" data-calendar-move data-external>
        <label>Guest name<input name="guest" required maxlength="120"></label>
        <div class="fields"><label>Original apartment<select name="from" required>${options}</select></label>
        <label>Move to<select name="room" required>${options}</select></label></div>
        <div class="fields"><label>Original check-in<input name="arrival" type="date" required></label>
        <label>Original checkout<input name="departure" type="date" required></label></div>
        <div class="fields"><label>New check-in<input name="newArrival" type="date" required></label>
        <label>New checkout<input name="newDeparture" type="date" required></label></div>
        <button class="small">Move reservation</button>${note}
      </form></details></section>`;
}

async function ownerBookings(feedback='') {
  const [data,sheetSettings,external] = await Promise.all([loadOwnerBookings(),api('booking-sheet-sync').catch(()=>null),api('external-reservations')]);
  // Cancelled bookings are left out of the tabs and their counts; "Show cancelled bookings" brings them back.
  const tabs = [['all','All'],['website','Website bookings'],['walk-in','Manual bookings'],['pending','Awaiting payment'],['upcoming','Upcoming'],['in-house','In house'],['past','Checked out']];
  const groupOf = b => ({pending:'pending',confirmed:'upcoming',checked_in:'in-house',checked_out:'past',cancelled:'cancelled'})[b.status];
  const sourceOf = b => b.walk_in ? 'walk-in' : 'website';
  const live = data.stays.filter(b=>b.status!=='cancelled'), cancelled = data.stays.length-live.length;
  const counts = {all:live.length};
  for (const b of live) {
    const source = sourceOf(b), status = groupOf(b);
    counts[source] = (counts[source] ?? 0)+1;
    counts[status] = (counts[status] ?? 0)+1;
  }
  const tests = data.stays.filter(b => b.room==='test-apartment');
  main.innerHTML = ownerShell('Reservations',`
    ${data.marketplaceBookings?.length ? `<section class="panel">
      ${panelHead('Make It Sell reservations','<a class="back" href="https://www.makeitsell.ng/vendor/stays">Manage on Make It Sell</a>')}
      <ul class="list">${data.marketplaceBookings.map(row=>`<li><div><strong>${esc(roomName(row.room))}</strong>
        <p>${dateLabel.format(new Date(row.arrival))} – ${dateLabel.format(new Date(row.departure))}</p></div><span class="pill">${row.state==='confirmed' ? 'Confirmed' : 'Awaiting payment'}</span></li>`).join('')}</ul>
    </section>` : ''}
    ${tests.length ? `<section class="panel test-records"><p><strong>Test apartment</strong> ${plural(tests.length,'test booking')} with their payments and receipts.</p>
      <button type="button" class="outline small" id="clear-tests">Clear test records</button></section>` : ''}
    <section class="panel filtered-panel">
      <div class="toolbar">${filterTabs(tabs,counts)}${searchBox('Guest, email or booking number',params.get('q') ?? '')}</div>
      ${cancelledSwitch(cancelled)}
      ${bookingRows(data.stays,'No reservations yet. New bookings appear here.',b=>`all ${groupOf(b)} ${sourceOf(b)}`,['Guest and apartment','Dates','Amount','Status',''],true)}
      <p class="filter-empty" id="bookings-empty" hidden>No reservations match.</p>
    </section>
    ${externalReservationsPanel(external.holds)}
    ${bookingSheetPanel(sheetSettings)}
    ${workbookImportPanel()}`,{detail:plural(live.length,'reservation'),actions:newBookingButton()});
  for (const form of document.querySelectorAll('[data-calendar-move]')) {
    // The new dates start as the original ones, and a new check-in keeps the stay's length until the checkout is changed.
    const {arrival,departure,newArrival,newDeparture} = form.elements;
    let ownCheckout = false;
    const length = () => validDate(arrival.value) && departure.value>arrival.value ? nightsBetween(arrival.value,departure.value) : 0;
    if (!form.hasAttribute('data-calendar-shorten')) form.addEventListener('input',event=>{
      if (event.target===newDeparture) ownCheckout = true;
      if (event.target===arrival) newArrival.value = arrival.value;
      if (event.target===departure || event.target===arrival) { newDeparture.value = departure.value; ownCheckout = false; }
      if (event.target===newArrival && validDate(newArrival.value) && length() && (!ownCheckout || newDeparture.value<=newArrival.value)) newDeparture.value = addDays(newArrival.value,length());
    });
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const button = form.querySelector('button'), notice = form.querySelector('.notice');
      const shorten = form.hasAttribute('data-calendar-shorten');
      button.disabled = true;
      notice.textContent = '';
      try {
        const saved = await api('external-reservations',{...Object.fromEntries(new FormData(form)),...(shorten ? {action:'shorten'} : {external:form.hasAttribute('data-external')})});
        await ownerBookings(shorten ? `${saved.guest} · ${stayRange(saved)} · ${nightLabel(nightsBetween(saved.arrival,saved.departure))}`
          : `${saved.guest} ${saved.sameRoom ? 'is now in' : 'moved to'} ${roomName(saved.room)}, ${stayRange(saved)}.`);
      } catch (error) { notice.setAttribute('data-error',''); notice.textContent = error.message; button.disabled = false; }
    });
  }
  wireLogout();
  if (params.get('view')==='cancelled') { const url = new URL(location.href); url.searchParams.set('view','all'); url.searchParams.set('cancelled','shown'); history.replaceState(null,'',url); }
  wireFilter(main.querySelector('.filtered-panel'),params.get('view')==='cancelled' ? 'all' : params.get('view') ?? 'all','bookings-empty');
  wireBookingSheet();
  wireWorkbookImport();
  wireBookingActions(main.querySelector('.app-main'),ownerBookings);
  document.getElementById('clear-tests')?.addEventListener('click',async event=>{
    const button = event.currentTarget;
    if (!confirm('Permanently delete every booking, payment and receipt on the test apartment? Real bookings are not touched.')) return;
    button.disabled = true;
    try { const result = await api('test-records-clear',{}); await ownerBookings(`${plural(result.cleared,'test booking')} cleared.`); }
    catch (error) { toast(error.message,true); button.disabled = false; }
  });
  if (params.get('q')) main.querySelector('.row:not([hidden]) .row-toggle')?.click();
  toast(feedback);
}

async function ownerReports(feedback='') {
  const data = await api('dashboard');
  const counts = {open:0,resolved:0,all:data.reports.length};
  for (const r of data.reports) counts[r.status==='Open'?'open':'resolved']++;
  const when = value => { const date = new Date(value); return Number.isFinite(date.getTime()) ? clockLabel.format(date) : ''; };
  main.innerHTML = ownerShell('Reports',`
    <section class="panel filtered-panel">
      <div class="toolbar">${filterTabs([['open','Open'],['resolved','Resolved'],['all','All']],counts)}${searchBox('Apartment, category or email')}</div>
      ${data.reports.length ? `<ul class="rows report-rows">${data.reports.map(r=>`<li class="row" data-groups="all ${r.status==='Open'?'open':'resolved'}" data-search="${esc([r.roomName ?? roomName(r.room),r.category,r.email,r.details].join(' ').toLowerCase())}">
        <div class="row-main"><strong>${esc(r.roomName ?? roomName(r.room))} <span class="tag">${esc(r.category)}</span></strong>
          <p class="row-text">${esc(r.details)}</p>
          <span class="row-sub">${esc(r.role==='staff'?'Staff':'Guest')} · ${esc(r.email)}${when(r.created) ? ' · '+esc(when(r.created)) : ''}</span></div>
        <div class="row-status"><span class="report-status" data-status="${esc(r.status)}">${esc(r.status)}</span></div>
        <div class="row-actions">${r.status==='Open' ? `<button type="button" class="outline small" data-resolve="${esc(r.id)}">Mark resolved</button>` : ''}</div>
      </li>`).join('')}</ul>` : emptyState('No reports yet. Guest and staff reports appear here.')}
      <p class="filter-empty" id="reports-empty" hidden>No reports here.</p>
    </section>`,{detail:counts.open ? plural(counts.open,'open report') : 'All reports resolved'});
  wireLogout();
  wireFilter(main.querySelector('.filtered-panel'),params.get('view') ?? (counts.open ? 'open' : 'all'),'reports-empty');
  main.querySelector('.app-main').addEventListener('click',async event=>{
    const button = event.target.closest('[data-resolve]');
    if (!button) return;
    button.disabled = true;
    try { await api('resolve',{id:button.dataset.resolve}); await ownerReports('Report resolved.'); }
    catch (error) { toast(error.message,true); button.disabled = false; }
  });
  toast(feedback);
}

async function ownerRooms(feedback='') {
  const [data,board] = await Promise.all([loadOwnerBookings(),api('room-status')]);
  today = board.today;
  main.innerHTML = ownerShell('Rooms',`
    ${roomBoard(board)}
    ${calendarPanel()}
    <div class="split">
      ${repairForm(data.partnerRooms)}
      <section class="panel" id="owner-qr">${panelHead('Room services QR code')}
        <p class="panel-note">One code for every apartment. Guests who scan it see the apartment they booked; staff see their schedule and can report an issue in any apartment.</p>
        <div id="qr-card" class="qr-card"><img src="/api/qr" alt="Room services QR code"><div><h3>Room services</h3><p><a href="https://www.maluxuryapartments.com/services">www.maluxuryapartments.com/services</a></p>
          <div class="qr-actions"><a class="outline button small" href="/api/qr" download="ma-luxury-room-services.svg">Download</a><button type="button" class="outline small" id="print">Print</button></div></div></div>
      </section>
    </div>
    ${repairList(data.blocks)}`);
  wireLogout();
  wireBookingActions(main.querySelector('.app-main'),ownerRooms);
  wireCalendar();
  wireRoomBoard(ownerRooms);
  wireRepairForm(ownerRooms);
  document.getElementById('print').onclick = ()=>window.print();
  toast(feedback);
}
function partnerListingFields(listing) {
  const fields = [
    ['Apartment name','name',110],
    ['Location','location',120]
  ].map(([label,key,max])=>input(label,key,'text',`maxlength="${max}" value="${esc(listing?.[key] ?? '')}"`)).join('');
  return fields+`<label>Description<textarea name="description" maxlength="1200" required>${esc(listing?.description ?? '')}</textarea></label>
    <label><span>Cover photo URL <span class="muted">(optional)</span></span><input name="photo" type="url" maxlength="1800" placeholder="https://" value="${esc(listing?.photo ?? '')}"></label>`;
}

async function partnerCatalog(feedback='') {
  const {businesses,listings} = await api('partner-catalog');
  const businessOptions = businesses.map(b=>`<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  const typeOptions = apartmentTypes.map(type=>`<option value="${type.id}">${esc(type.label)}</option>`).join('');
  main.innerHTML = ownerShell('Partners',`
    <div class="split">
      <section class="panel" id="partner-businesses">${panelHead('Businesses',`<span class="panel-count">${businesses.length}</span>`)}
        ${form('partner-business',input('Business name','name','text','maxlength="100"'),'Add business')}
        ${businesses.length ? `<ul class="list partner-business-list">${businesses.map(b=>`<li><strong>${esc(b.name)}</strong></li>`).join('')}</ul>` : ''}
      </section>
      <section class="panel">${panelHead('New apartment')}${businesses.length ? form('partner-listing',
        `<label>Partner business<select name="business" required>${businessOptions}</select></label>
          <label>Layout<select name="type" required>${typeOptions}</select></label>`+partnerListingFields(),
        'Save draft') : '<p class="muted">Add a business first to create a listing.</p>'}
      </section>
    </div>
    <section class="panel partner-listings" id="partner-listings">${panelHead('Listings',`<span class="panel-count">${listings.length}</span>`)}
      ${listings.length ? `<ul class="list">${listings.map(l=>`<li class="partner-listing">
        <div class="reservation-row"><h3>${esc(l.name)}</h3><span class="booking-status" data-status="${l.published?'confirmed':'pending'}">${l.published?'Published':'Draft'}</span></div>
        <p class="muted">${esc(l.operator)} · ${esc(typeLabel(l.type))} · ${esc(l.location)}</p>
        ${l.published ? `<a class="date-link" href="/apartment/${esc(l.id)}">View guest listing</a>` : ''}
        <details><summary>Edit listing</summary>${form('edit-'+l.id,partnerListingFields(l),'Save changes')}</details>
        ${form('visibility-'+l.id,'',l.published?'Unpublish listing':'Publish listing')}
      </li>`).join('')}</ul>` : emptyState('No partner apartments yet.')}</section>`,{detail:'Apartments run by partner businesses, listed on your site.'});
  wireLogout();
  toast(feedback);
  wire('partner-business',async values=>{
    await api('partner-business',values);
    await partnerCatalog('Business added.');
  });
  wire('partner-listing',async values=>{
    await api('partner-listing',values);
    await partnerCatalog('Draft saved. Publish it when it is ready for guests.');
  });
  for (const listing of listings) {
    wire('edit-'+listing.id,async values=>{
      await api('partner-listing',{...values,id:listing.id});
      await partnerCatalog('Listing updated.');
    });
    wire('visibility-'+listing.id,async()=>{
      const published = !listing.published;
      await api('partner-visibility',{id:listing.id,published});
      await partnerCatalog(published ? 'Listing published to the guest catalog.' : 'Listing removed from the guest catalog. Existing bookings stay active.');
    });
  }
}

const inviteExpiry = new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true,timeZone:'Africa/Lagos'});
function staffStatus(account) {
  if (account.status==='paused') return ['cancelled','Paused','Can’t sign in until you restore their access'];
  if (account.status==='active') return ['confirmed','Active','Can sign in and see their schedule'];
  if (account.expires<=Date.now()) return ['cancelled','Invitation expired','Send a new invitation so they can set up their account'];
  return ['pending','Invited','Waiting for them to set a password · link expires '+inviteExpiry.format(new Date(account.expires))];
}
const invitationCard = (invitation, role) => `<div class="invitation-result" data-emailed="${invitation.emailed?'yes':'no'}">
  <p class="invitation-title">${icon.check}<span>${invitation.emailed
    ? `Invitation emailed to <strong>${esc(invitation.email)}</strong>`
    : `Invitation ready for <strong>${esc(invitation.email)}</strong>`}${role ? ` as ${esc(role)}` : ''}</span></p>
  <p class="muted">${invitation.emailed
    ? 'Ask them to check their inbox (and spam folder). You can also send the link yourself, for example on WhatsApp.'
    : 'We couldn’t email it, so copy the link and send it to them yourself, for example on WhatsApp.'}
    It expires ${esc(inviteExpiry.format(new Date(invitation.expires)))}.</p>
  <button id="copy-invite" type="button" class="outline" data-link="${esc(invitation.link)}">Copy invitation link</button>
</div>`;
function wireInvitationCard() {
  document.getElementById('copy-invite')?.addEventListener('click',async event=>{
    const link = event.currentTarget.dataset.link;
    try { await navigator.clipboard.writeText(link); toast('Invitation link copied. Paste it into WhatsApp or a text message.'); }
    catch { prompt('Copy this invitation link:', link); }
  });
}

/* ── Admins: each has a name and password, and the same dashboard as the owner ── */
async function adminDirectory(invitation, feedback='') {
  const {admins,manage} = await api('admins');
  const me = admins.find(admin=>admin.you);
  const about = admin => admin.main ? ['confirmed','Main admin','Adds and removes the other admins']
    : admin.status==='active' ? ['confirmed','Active','Can open every page of this dashboard'] : staffStatus(admin);
  main.innerHTML = ownerShell('Admins',`
    <div class="split staff-page"><div>
      ${manage ? `<section class="panel">${panelHead('Add an admin')}
        <p class="muted">They see everything you see here, including money. We’ll email them a link to choose their own password. Someone already on your staff becomes an admin at once and keeps their password.</p>
        ${form('admin-invite',input('Full name','name','text','autocomplete="off" autocapitalize="words" maxlength="80"')
          +input('Email','email','email','autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="email" maxlength="254" placeholder="name@example.com"'),'Send invitation')}
        ${invitation ? invitationCard(invitation,'an admin') : ''}</section>` : ''}
      <section class="panel">${panelHead('Your name')}
        ${form('my-name',input('Shown in the log book and on bookings you add','name','text',`autocomplete="name" autocapitalize="words" maxlength="80" value="${esc(me?.name ?? '')}"`),'Save name')}</section>
    </div><section class="panel">${panelHead('Admins',`<span class="panel-count">${admins.length}</span>`)}
      <ul class="list people-list">${admins.map(admin=>{
        const [tone,label,hint] = about(admin), name = admin.name ?? admin.email;
        return `<li><span class="avatar" aria-hidden="true">${esc(name[0].toUpperCase())}</span>
          <div class="person"><strong title="${esc(name)}">${admin.name ? esc(admin.name) : emailHtml(admin.email)}${admin.you ? ' <span class="muted">(you)</span>' : ''}</strong>
            ${admin.name ? `<small>${emailHtml(admin.email)}</small>` : ''}
            <span class="person-status"><span class="booking-status" data-status="${tone}">${label}</span></span><small>${esc(hint)}</small></div>
          ${manage && !admin.main ? `<div class="person-actions">${admin.status==='invited'
            ? `<button type="button" class="outline small" data-admin="resend" data-id="${esc(admin.id)}">${admin.expires<=Date.now() ? 'Send new invitation' : 'Resend'}</button>`
            : `<button type="button" class="outline small" data-admin="${admin.status==='paused' ? 'restore' : 'pause'}" data-id="${esc(admin.id)}">${admin.status==='paused' ? 'Restore access' : 'Pause'}</button>`}
            <button type="button" class="outline small danger" data-admin="remove" data-id="${esc(admin.id)}">Remove</button></div>` : ''}</li>`;
      }).join('')}</ul>
      <p class="muted staff-foot">Admins sign in at <strong>maluxuryapartments.com/owner</strong>.</p></section></div>`,
    {detail:'People who can open this dashboard.'});
  wireLogout();
  toast(feedback);
  wireInvitationCard();
  wire('admin-invite',async values=>{
    const result = await api('admins',{action:'invite',...values});
    await (result.promoted ? adminDirectory(undefined,`${result.name} is now an admin. They sign in at maluxuryapartments.com/owner with the password they already use.`) : adminDirectory(result));
  });
  wire('my-name',async ({name})=>{ user.name = (await api('admins',{action:'my-name',name})).name; await adminDirectory(undefined,'Name saved.'); });
  for (const button of main.querySelectorAll('[data-admin]')) button.addEventListener('click',async()=>{
    const admin = admins.find(entry=>entry.id===button.dataset.id), name = admin.name ?? admin.email, action = button.dataset.admin;
    if (action==='pause' && !confirm(`Pause ${name}? They’ll be signed out at once and can’t sign in until you restore their access.`)) return;
    if (action==='remove' && !confirm(`Remove ${name}? They’ll be signed out at once. What they did stays in the log book.`)) return;
    button.disabled = true;
    try {
      if (action==='resend') await adminDirectory(await api('admins',{action:'invite',email:admin.email,name}));
      else { await api('admins',{action,id:admin.id}); await adminDirectory(undefined,{pause:'Access paused.',restore:'Access restored.',remove:`${name} removed.`}[action]); }
    } catch (error) { button.disabled = false; toast(error.message,true); }
  });
}
async function staffDirectory(invitation, feedback='') {
  const [{staff:accounts, roles},{shifts,times}] = await Promise.all([api('staff-directory'),api('shifts')]);
  const roleOptions = selected => Object.entries(roles).map(([id,label])=>`<option value="${esc(id)}" ${id===selected?'selected':''}>${esc(label)}</option>`).join('');
  const active = accounts.filter(account=>account.status==='active').length;
  main.innerHTML = ownerShell('Staff',`
    <div class="split staff-page"><section class="panel">${panelHead('Invite a staff member')}
      <p class="muted">We’ll email them a link to choose their own password. The link works for 48 hours.</p>
      ${form('staff-invite',input('Staff member’s email','email','email','autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="email" maxlength="254" placeholder="name@example.com"')
        +`<label>Role<select name="role" required><option value="">Choose a role</option>${roleOptions('')}</select></label>`,'Send invitation')}
      ${invitation ? invitationCard(invitation,roles[invitation.role]) : ''}
    </section><section class="panel">${panelHead('Your team',`<span class="panel-count">${accounts.length}</span>`)}
      ${accounts.length ? `<ul class="list people-list">${accounts.map(account=>{
        const [tone,label,hint] = staffStatus(account);
        return `<li>
          <span class="avatar" aria-hidden="true">${esc(account.email[0].toUpperCase())}</span>
          <div class="person"><strong title="${esc(account.email)}">${emailHtml(account.email)}</strong>
            <span class="person-status"><span class="booking-status" data-status="${tone}">${label}</span></span>
            <label class="person-role"><span class="visually-hidden">Role for ${esc(account.email)}</span><select data-staff-role="${esc(account.id)}">${account.role ? '' : '<option value="" selected>Choose a role</option>'}${roleOptions(account.role)}</select></label>
            <small>${esc(hint)}</small></div>
          <div class="person-actions">
            ${['active','paused'].includes(account.status) ? `<button type="button" class="outline small" data-staff-pause="${esc(account.id)}" data-email="${esc(account.email)}" data-paused="${account.status==='paused'?'yes':'no'}">${account.status==='paused'?'Restore access':'Pause'}</button>` : `<button type="button" class="outline small" data-staff-resend="${esc(account.email)}">${account.expires<=Date.now()?'Send new invitation':'Resend'}</button>`}
            <button type="button" class="outline small danger" data-staff-remove="${esc(account.id)}" data-email="${esc(account.email)}">Remove</button>
          </div></li>`;}).join('')}</ul>`
        : emptyState('No staff yet. Invite your first staff member and they’ll get an email to set up their account.')}
      <p class="muted staff-foot">${active ? `Staff sign in at <strong>maluxuryapartments.com/staff</strong>. Forgotten passwords can be reset from that page.` : 'Once a staff member sets their password, you can assign them cleanings.'}</p>
    </section></div>
    <section class="panel">${panelHead('Working hours','<span class="muted desk-hint">Last 14 days</span>')}
      <form id="work-times" class="form work-times"><label>Work starts<input type="time" name="start" required value="${esc(times.start ?? '')}"></label><label>Closing time<input type="time" name="end" required value="${esc(times.end ?? '')}"></label><button class="outline">${times.start ? 'Save times' : 'Set times'}</button>${note}</form>
      ${shifts.length ? shiftRows(shifts,true,times) : emptyState('Hours appear here once staff tap Start work on their page.')}</section>`,{detail:'Invite staff, give each a role, and see their hours. Managers can also add walk-in bookings.'});
  wireLogout();
  toast(feedback);
  wire('work-times',async values=>{ await api('work-times',values); await staffDirectory(undefined,'Work times saved.'); });
  wire('staff-invite',async values=>staffDirectory(await api('staff-invite',values)));
  wireInvitationCard();
  for (const button of main.querySelectorAll('[data-staff-resend]')) button.addEventListener('click',async()=>{
    button.disabled = true;
    try { await staffDirectory(await api('staff-invite',{email:button.dataset.staffResend})); }
    catch (error) { button.disabled = false; toast(error.message,true); }
  });
  for (const select of main.querySelectorAll('[data-staff-role]')) select.addEventListener('change',async()=>{
    if (!select.value) return;
    select.disabled = true;
    try { await api('staff-role',{id:select.dataset.staffRole, role:select.value}); select.querySelector('option[value=""]')?.remove(); toast(`Role changed to ${roles[select.value]}.`); }
    catch (error) { toast(error.message,true); }
    select.disabled = false;
  });
  for (const button of main.querySelectorAll('[data-staff-pause]')) button.addEventListener('click',async()=>{
    const paused = button.dataset.paused!=='yes';
    if (paused && !confirm(`Pause ${button.dataset.email}? They’ll be signed out at once and can’t sign in until you restore their access. Their cleanings stay on the schedule.`)) return;
    button.disabled = true;
    try { await api('staff-pause',{id:button.dataset.staffPause,paused}); await staffDirectory(undefined,paused ? 'Access paused.' : 'Access restored.'); }
    catch (error) { button.disabled = false; toast(error.message,true); }
  });
  for (const button of main.querySelectorAll('[data-staff-remove]')) button.addEventListener('click',async()=>{
    if (!confirm(`Remove ${button.dataset.email}? They’ll be signed out at once and their upcoming cleanings will be cancelled. You can invite them again later.`)) return;
    button.disabled = true;
    try { const {email} = await api('staff-remove',{id:button.dataset.staffRemove}); await staffDirectory(undefined,`${email} removed.`); }
    catch (error) { button.disabled = false; toast(error.message,true); }
  });
}

function activateStaff() {
  const invitation = new URLSearchParams(location.hash.slice(1));
  const token = invitation.get('token');
  const email = invitation.get('email') ?? '', admin = invitation.get('admin')==='1';
  if (token) history.replaceState(null,'','/staff/activate');   // keep the invitation out of history
  document.title = `Set up your ${admin ? 'admin' : 'staff'} account | MA Luxury`;
  document.body.classList.add('in-app');
  main.innerHTML = `<section class="frame auth-layout portal-auth"><div class="auth-content"><span class="portal-mark"><span class="monogram" aria-hidden="true">MA</span><span class="brand-name">MA Luxury</span></span>
    <h1>${token ? admin ? 'Set up your admin account' : 'Welcome to the team' : 'Set up your staff account'}</h1>
    <p class="portal-sub">${token ? `Choose a password${admin ? '' : ' to see your cleaning schedule'}. Use at least 12 characters. A short sentence is easy to remember.` : 'This page opens from the invitation email MA Luxury sent you.'}</p><div class="panel auth-panel">
    ${token ? form('activate-staff',
      `<label>Email<input name="email" type="email" value="${esc(email)}" readonly class="readonly-field"></label>`+
      input('New password','password','password','minlength="12" maxlength="128" autocomplete="new-password"')+
      input('Type it again','confirm','password','minlength="12" maxlength="128" autocomplete="new-password"'),
      'Activate my account') : '<p class="muted">Invitation links expire after 48 hours. If yours has expired, ask MA Luxury to send a new one.</p><a class="button outline" href="/staff">Go to staff sign-in</a>'}
  </div></div></section>`;
  wire('activate-staff',async ({email,password,confirm})=>{
    if (password !== confirm) throw new Error('The two passwords don’t match. Type them again.');
    const {user} = await api('staff-activate',{email,password,token});
    location.replace('/'+user.role);
  });
}

/* ── Forgotten password: email a one-time link, then choose a new password ── */
const signInPages = {owner:'/owner', staff:'/staff', services:'/services'};
function forgotPassword() {
  const next = returnToJoin(), back = signInPages[params.get('from')] ?? (next || '/account');
  document.title = 'Reset your password | MA Luxury';
  main.innerHTML = `<section class="frame auth-layout portal-auth reset-page"><div class="auth-content">
    <h1>Reset your password</h1>
    <p class="portal-sub">Type the email you sign in with. We’ll email you a link to choose a new password.</p>
    <div class="panel auth-panel" id="forgot-panel">
      ${form('forgot',input('Email address','email','email','autocomplete="email" inputmode="email" autocapitalize="off"'),'Email me a reset link')}
      <div class="auth-alternate"><span>Remembered it?</span><a href="${back}">Sign in</a></div>
    </div></div></section>`;
  wire('forgot', async values => {
    await api('password-forgot',{...values,next});
    document.getElementById('forgot-panel').innerHTML = `<div class="reset-sent" role="status">
      <h2>Check your email</h2>
      <p>If <strong>${esc(values.email)}</strong> has an MA Luxury account, we’ve sent it a link to choose a new password. The link works for 1 hour.</p>
      ${params.get('from')==='owner' ? '<p class="muted">The main admin’s password is kept in Vercel and can’t be reset by email.</p>' : ''}
      <p class="muted">Nothing after a few minutes? Check your spam or junk folder, or <a href="/forgot${location.search}">try again</a>.</p>
      <a class="button outline" href="${back}">Back to sign in</a></div>`;
  });
}
function resetPassword() {
  const secret = new URLSearchParams(location.hash.slice(1)).get('token');
  if (secret) history.replaceState(null,'','/reset');   // keep the link out of history and screenshots
  document.title = 'Choose a new password | MA Luxury';
  main.innerHTML = `<section class="frame auth-layout portal-auth reset-page"><div class="auth-content">
    <h1>Choose a new password</h1>
    <p class="portal-sub">Use at least 12 characters. A short sentence is easy to remember, like “blue door by the lagoon”.</p>
    <div class="panel auth-panel">
      ${secret ? form('reset',
        input('New password','password','password','minlength="12" maxlength="128" autocomplete="new-password"')+
        input('Type it again','confirm','password','minlength="12" maxlength="128" autocomplete="new-password"'),
        'Save new password')
        : '<p>This page opens from the link in your password reset email.</p><a class="button outline" href="/forgot">Email me a new link</a>'}
    </div></div></section>`;
  wire('reset', async ({password, confirm}) => {
    if (password !== confirm) throw new Error('The two passwords don’t match. Type them again.');
    const {user} = await api('password-reset',{token:secret,password});
    location.replace(user.role!=='guest' ? '/'+user.role : returnToJoin() || '/account');
  });
}

function feeActions(booking) {
  const id = booking.id;
  if (!booking.feeStatus) return form('fee-collect-'+id,
    input('Amount collected (₦)','amount','text','inputmode="decimal" placeholder="50000.00"'),'Record collection');
  if (booking.feeStatus==='held' && ['checked_out','cancelled'].includes(booking.status)) {
    return `<div class="fee-decisions">${form('fee-approve-'+id,'','Approve refund')}
      <details><summary>Withhold fee</summary>${form('fee-withhold-'+id,
        '<label>Reason to show the guest<textarea name="reason" maxlength="500" required></textarea></label>','Confirm withholding')}</details></div>`;
  }
  if (booking.feeStatus==='refund_due') return form('fee-refund-'+id,
    '<p class="muted">After sending the refund, record the transfer reference.</p>'+
    input('Refund transaction reference','reference','text','maxlength="120"'),'Mark refund sent');
  return '';
}
async function cautionFees(feedback='') {
  const {fees,records=[]} = await api('caution-fees');
  const stage = f => !f.feeStatus ? ['collect','Not recorded','',''] 
    : f.feeStatus==='held' && ['checked_out','cancelled'].includes(f.status) ? ['settle','Decision needed','pending','Decide']
    : f.feeStatus==='refund_due' ? ['settle','Refund to send','pending','Record refund']
    : f.feeStatus==='held' ? ['held','Held','confirmed','']
    : ['closed',feeLabels[f.feeStatus],'cancelled',''];
  const counts = {};
  for (const f of fees) counts[stage(f)[0]] = (counts[stage(f)[0]] ?? 0)+1;
  const initial = params.get('view') ?? (counts.settle ? 'settle' : 'collect');
  main.innerHTML = ownerShell('Caution fees',`
    <section class="panel filtered-panel">
      <div class="toolbar">${filterTabs([['settle','To settle'],['collect','To collect'],['held','Held'],['closed','Closed']],counts)}${searchBox('Apartment, guest or booking number')}</div>
      ${fees.length ? `<div class="rows-wrap">${rowsHead(['Apartment and guest','Stay','Deposit','Status',''])}<ul class="rows">${fees.map(f=>{
        const [group,label,status,actionLabel] = stage(f);
        const name = f.roomName ?? roomName(f.room);
        const form = feeActions(f);
        const button = form ? `<button type="button" class="${actionLabel?'':'outline '}small row-toggle" aria-expanded="false">${actionLabel || 'Record deposit'}</button>` : '';
        return `<li class="row" data-groups="${group}" data-search="${esc([name,f.email,f.guest_name,bookingReference(f),oldReference(f.id)].join(' ').toLowerCase())}">
          <div class="row-main"><strong>${esc(name)}</strong><span class="row-sub">${esc(f.guest_name ?? f.email)}</span></div>
          <div class="row-dates"><span>${stayRange(f)}</span><small>${esc(bookingLabels[f.status])}</small></div>
          <div class="row-amount">${f.amount_kobo ? `<span>${esc(naira(f.amount_kobo))}</span>` : '<small>—</small>'}</div>
          <div class="row-status"><span class="booking-status" data-status="${status}">${esc(label)}</span></div>
          <div class="row-actions">${button}</div>
          ${form || f.feeReason || f.refund_reference || f.turnover ? `<div class="row-more" ${form?'hidden':''}>
            <dl class="row-facts"><div><dt>Booking number</dt><dd>${esc(bookingReference(f))}</dd></div>
              ${f.turnover ? `<div><dt>Checkout cleaning</dt><dd>${esc(turnoverStatus(f))}</dd></div>` : ''}
              ${f.damageDetails ? `<div><dt>Damage</dt><dd>${esc(f.damageDetails)} · ${esc(f.damageStatus)}</dd></div>` : ''}
              ${f.feeReason ? `<div><dt>Reason withheld</dt><dd>${esc(f.feeReason)}</dd></div>` : ''}
              ${f.refund_reference ? `<div><dt>Refund reference</dt><dd>${esc(f.refund_reference)}</dd></div>` : ''}</dl>
            ${form}</div>` : ''}
        </li>`;
      }).join('')}</ul></div>` : emptyState('Confirmed stays will appear here.')}
      <p class="filter-empty" id="fees-empty" hidden>Nothing here.</p>
    </section>
    ${records.length ? `<section class="panel">${panelHead('From your records workbook',`<span class="panel-count">${records.length}</span>`)}
      <div class="table-scroll" tabindex="0" role="region" aria-label="Caution deposits from your records"><table class="finance-table">
        <thead><tr><th scope="col">Paid by</th><th scope="col">Date</th><th scope="col">Apartment</th><th scope="col">Paid</th><th scope="col">Refunded</th></tr></thead>
        <tbody>${records.map(r=>`<tr><th scope="row">${esc(r.payer)}${r.occupant && r.occupant!==r.payer ? `<small class="customer-email">Staying: ${esc(r.occupant)}</small>` : ''}</th>
          <td data-label="Date">${esc(dateLabel.format(new Date(r.paid_on)))}</td><td data-label="Apartment">${esc(r.space ?? '–')}</td>
          <td data-label="Paid">${r.amount_kobo ? esc(naira(r.amount_kobo)) : '–'}</td>
          <td data-label="Refunded">${r.refund_kobo ? `${esc(naira(r.refund_kobo))}<small class="customer-email">${esc([r.refund_to,r.refunded_on && dateLabel.format(new Date(r.refunded_on))].filter(Boolean).join(', '))}</small>` : '<span class="muted">Not yet</span>'}</td></tr>`).join('')}</tbody>
      </table></div><p class="muted occupancy-note">“Paid” is the whole amount written in the REFUND SHEET tab.</p></section>` : ''}`,{detail:'Record each deposit when it’s collected. After checkout, refund it or record why it was withheld.'});
  wireFilter(main.querySelector('.filtered-panel'),initial,'fees-empty');
  wireBookingActions(main.querySelector('.app-main'),cautionFees);
  wireLogout();
  toast(feedback);
  const actions = [
    ['collect','record-collection','Collection recorded.'],['approve','approve-refund','Refund approved. Send the refund and record its reference.'],
    ['withhold','withhold','Fee marked withheld.'],['refund','record-refund','Refund marked sent.']
  ];
  for (const booking of fees) {
    for (const [formName,action,message] of actions) wire('fee-'+formName+'-'+booking.id,async values=>{
      await api('caution-fee-action',{...values,id:booking.id,action});
      await cautionFees(message);
    });
  }
}

const financeMetrics = metrics => statStrip(metrics);
const financeLink = values => '/owner/finance?'+new URLSearchParams(values);
const tierBadge = tier => !tier ? '<span class="muted">Not a member</span>' : `<span class="loyalty-tier" data-tier="${esc(tier)}">${esc(tier)}</span>`;

function dayTable(rows) {
  if (!rows.length) return '<p class="muted">No stay payments or refunds in this period.</p>';
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Stay payments by day"><table class="finance-table">
    <thead><tr><th scope="col">Transaction date</th><th scope="col">Paid</th><th scope="col">Refunded</th><th scope="col">Net spend</th></tr></thead>
    <tbody>${rows.map(row=>`<tr><th scope="row">${dateLabel.format(new Date(row.paid_on))}</th><td data-label="Paid">${esc(naira(row.paid_kobo))}</td><td data-label="Refunded">${esc(naira(row.refunded_kobo))}</td><td data-label="Net">${esc(naira(row.net_kobo))}</td></tr>`).join('')}</tbody>
  </table></div>`;
}
function loyaltyForm(rules) {
  const field = (label,name,value) => `<label>${label}<span class="naira-field"><span aria-hidden="true">₦</span><input name="${name}" data-amount inputmode="numeric" required value="${amountText(value)}"></span></label>`;
  return form('membership-rules',`<p class="muted">Guests join with a booking number and start at Bronze. A level is reached when their stay payments from that booking on, less refunds, add up to the amount. Caution deposits don’t count.</p>
    <div class="level-fields">${field('Silver from','silver',rules.silver_kobo)}${field('Gold from','gold',rules.gold_kobo)}${field('Platinum from','platinum',rules.platinum_kobo)}</div>
    <label>Points for every ₦1,000 spent<input name="points" data-amount inputmode="numeric" required value="${rules.points_per_1000.toLocaleString('en-US')}"></label>
    <p class="muted points-example" aria-live="polite"></p>`,'Save membership rules');
}
const customerName = customer => customer.name || customer.email || `${customer.walk_in_name} (walk-in)`;   // walk-ins may give no email
function customerDirectory(customers,start,end) {
  if (!customers.length) return '<p class="muted">Customer accounts will appear here.</p>';
  return `<label class="search finance-search">${icon.search}<span class="visually-hidden">Find a customer</span><input type="search" id="customer-search" placeholder="Search by name or email"></label>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Customer spending"><table class="finance-table">
      <thead><tr><th scope="col">Customer</th><th scope="col">Stayed in</th><th scope="col">Spent</th><th scope="col">Points</th><th scope="col">Stays</th><th scope="col">Nights</th><th scope="col">Level</th></tr></thead>
      <tbody>${customers.map(customer=>`<tr data-customer-email="${esc([customer.name,customer.email,customer.walk_in_name].filter(Boolean).join(' '))}"><th scope="row"><a href="${esc(financeLink({customer:customer.id,from:start,to:end}))}">${esc(customerName(customer))}</a>${customer.name && customer.email ? `<small class="customer-email">${emailHtml(customer.email)}</small>` : ''}</th>
        <td data-label="Stayed in">${esc((customer.stayed_in ?? '').split(',').filter(Boolean).map(id=>roomName(id)).join(', ') || '–')}</td><td data-label="Spent">${esc(naira(customer.net_kobo))}</td><td data-label="Points">${customer.joined_at ? pointsText(customer.points) : '–'}</td><td data-label="Stays">${customer.completed}</td><td data-label="Nights">${customer.nights}</td><td data-label="Level">${tierBadge(customer.tier)}</td></tr>`).join('')}</tbody>
    </table></div><p id="finance-search-empty" class="muted" hidden>No customers match.</p>`;
}
function stayHistory(bookings) {
  if (!bookings.length) return '<p class="muted">This customer has no bookings yet.</p>';
  return `<ul class="list">${bookings.map(booking=>{
    const nights = (Date.parse(booking.departure)-Date.parse(booking.arrival))/86400000;
    const complete = booking.status==='checked_out';
    return `<li><div class="reservation-row"><strong>${esc(booking.roomName ?? roomName(booking.room))} <span class="tag">${booking.walk_in ? 'Manual' : 'Website'}</span></strong><span class="booking-status">${esc(bookingLabels[booking.status])}</span></div>
      <p>${dateLabel.format(new Date(booking.arrival))} to ${dateLabel.format(new Date(booking.departure))} · ${nights} ${nights===1?'night':'nights'}</p>
      ${bookedQuote(booking)}
      <p>${esc(naira(booking.net_kobo))} net spend · Booking ${esc(bookingReference(booking))}</p>
      ${complete ? `<details class="stay-nights"><summary>View nights stayed</summary><ul>${Array.from({length:nights},(_,i)=>
        `<li>${fullDateLabel.format(new Date(Date.parse(booking.arrival)+i*86400000))}</li>`).join('')}</ul></details>` : ''}
    </li>`;
  }).join('')}</ul>`;
}
function transactionForm(bookings,hasEmail=true) {
  if (!bookings.length) return '<p class="muted">A booking is required to record a payment or refund.</p>';
  return form('stay-transaction',`<label>Booking<select name="booking" required>${bookings.map(booking=>`<option value="${esc(booking.id)}" data-status="${esc(booking.status)}" data-balance="${booking.priced_through===booking.departure ? Math.max(0,booking.quoted_kobo-booking.net_kobo) : ''}" ${params.get('booking')===booking.id?'selected':''}>${esc(booking.roomName ?? roomName(booking.room))} · ${esc(bookingReference(booking))}</option>`).join('')}</select></label>
    <div class="fields"><label>Transaction type<select name="kind"><option value="payment">Payment received</option><option value="refund" ${params.get('kind')==='refund'?'selected':''}>Refund sent</option></select></label>
    ${input('Amount (₦)','amount','text','inputmode="decimal" placeholder="50000.00"')}</div>
    <label id="payment-method-field">Paid by<select name="method" required><option value="bank_transfer">Bank transfer</option><option value="pos">POS</option><option value="card">Card</option><option value="cash">Cash</option></select></label>
    <div class="fields">${input('Transaction date','paidOn','date',`max="${today}" value="${today}"`)}
    ${input('Transaction reference','reference','text','maxlength="120"')}</div>
    <p class="muted" id="booking-balance" hidden></p>
    <label id="confirm-paid-field" class="payment-checkbox" hidden><input type="checkbox" name="completePayment" value="yes" disabled> This payment settles the booking in full and confirms the stay.</label>
    <p class="muted receipt-hint" id="receipt-hint">${hasEmail ? 'The guest is emailed a receipt for every payment.' : 'This guest gave no email. After you record the payment, send the receipt PDF on WhatsApp from the list below.'}</p>`,'Record transaction');
}
const paymentMethodLabels = {bank_transfer:'Bank transfer', pos:'POS', card:'Card', cash:'Cash', online:'Paid online'};
function receiptPanel() {
  return `<section class="panel receipt-panel">${panelHead('Guest receipts','<a class="button outline small" href="/owner/invoice">Manage invoices &amp; receipts</a>')}
    <p class="muted">Every payment — online or recorded here — emails the guest a receipt. Send it on WhatsApp as a PDF from “Receipts to send on WhatsApp” above, or from the guest’s payments. Send yourself a sample to see the email: a two-bedroom apartment for 3 nights.</p>
    ${form('receipt-sample',`${input('Send to (separate addresses with commas)','email','text','inputmode="email" autocapitalize="off" spellcheck="false" placeholder="you@example.com" maxlength="400"')}
      <label><span>Guest name <span class="muted">(optional)</span></span><input name="name" maxlength="80" placeholder="Sample Guest"></label>`,'Send sample receipt')}
  </section>`;
}
function customerLedger(transactions,bookings,hasEmail=true) {
  if (!transactions.length) return '<p class="muted">No transactions in this period.</p>';
  return `<ul class="list">${transactions.map(item=>{
    const booking = bookings.find(b=>b.id===item.booking);
    const payment = item.kind==='payment';
    return `<li><div class="reservation-row"><strong>${payment?'Payment received':'Refund sent'}</strong><strong>${esc(naira(item.amount_kobo))}</strong></div>
      <p>${dateLabel.format(new Date(item.paid_on))} · ${esc(booking?.roomName ?? roomName(booking?.room))}${payment && paymentMethodLabels[item.method] ? ' · '+paymentMethodLabels[item.method] : ''}</p><small>${esc(item.reference)}</small>
      ${payment && hasEmail ? `<div class="receipt-row"><small>${item.receipt_sent ? `${icon.check} Receipt emailed ${dateLabel.format(new Date(item.receipt_sent))}` : 'No receipt sent yet'}</small>
        <button type="button" class="outline small" data-receipt="${esc(item.id)}">${item.receipt_sent ? 'Send again' : 'Email receipt'}</button></div>` : ''}${payment ? whatsappRow(item)+editDocumentLink('receipt',item.id) : ''}</li>`;
  }).join('')}</ul>`;
}
// Receipts go to guests on WhatsApp as a PDF of the emailed receipt, from MA Luxury's own WhatsApp: the first tap
// makes the PDF, the second opens Share (choose WhatsApp, then the guest). Two taps because phones only open
// Share straight from a tap, not after the PDF has been made.
function whatsappRow(item) {
  const status = item.whatsapp_sent ? `${icon.check} Sent on WhatsApp ${dateLabel.format(new Date(item.whatsapp_sent))}`
    : item.whatsapp ? `Not sent on WhatsApp yet · +${esc(item.whatsapp)}` : 'Not sent on WhatsApp yet · no number on this booking';
  return `<div class="receipt-row"><small>${status}</small>
    <span class="receipt-buttons"><button type="button" class="outline small" data-download-receipt="${esc(item.id)}">Download receipt PDF</button>
    ${item.whatsapp ? `<button type="button" class="text-button small" data-whatsapp-chat="${esc(item.id)}" data-phone="${esc(item.whatsapp)}" hidden>Open chat</button>` : ''}
    <button type="button" class="outline small" data-whatsapp-pdf="${esc(item.id)}" data-phone="${esc(item.whatsapp ?? '')}">${item.whatsapp_sent ? 'Send PDF again' : 'Send PDF on WhatsApp'}</button></span></div>`;
}
const loadingScripts = new Map();
const loadScript = src => {
  if (!loadingScripts.has(src)) {
    loadingScripts.set(src,new Promise((resolve,reject)=>{
      const script = Object.assign(document.createElement('script'),{src,onload:resolve,onerror:()=>{
        script.remove();
        loadingScripts.delete(src);
        reject(Error('The PDF maker didn’t load. Check your connection and try again.'));
      }});
      document.head.appendChild(script);
    }));
  }
  return loadingScripts.get(src);
};
// A receipt page (receiptEmail in worker.mjs), drawn exactly as guests see it, as a one-page PDF.
async function documentPdf(html, filename) {
  await Promise.all([loadScript('/lib/html2canvas-1.4.1/html2canvas.min.js'),
    loadScript('/lib/jspdf-2.5.1/jspdf.umd.min.js')]);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden','true');
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:600px;height:1400px;border:0';
  document.body.appendChild(frame);
  try {
    // Drawn with the receipt's fallback fonts (Helvetica, Arial, Georgia): with the downloaded Roboto, the PDF maker
    // spaces bold words wrongly ("3 Dec2026").
    await new Promise(resolve=>{ frame.onload = resolve; frame.srcdoc = html.replace(/<link[^>]+fonts\.googleapis\.com[^>]*>/g,'').replace(/Roboto,|'Noto Serif','Droid Serif',/g,''); });
    const page = frame.contentDocument;
    await page.fonts?.ready;
    await Promise.all([...page.images].map(image=>image.complete ? null : new Promise(done=>{ image.onload = image.onerror = done; })));
    const height = page.documentElement.scrollHeight;
    frame.style.height = height+'px';
    const canvas = await window.html2canvas(page.documentElement,{scale:2,useCORS:true,backgroundColor:'#f6f5f0',width:600,height,windowWidth:600,windowHeight:height});
    const pdf = new window.jspdf.jsPDF({unit:'px',format:[600,height],orientation:'portrait',hotfixes:['px_scaling']});
    pdf.addImage(canvas.toDataURL('image/jpeg',0.92),'JPEG',0,0,600,height);
    return new File([pdf.output('blob')],filename,{type:'application/pdf'});
  } finally { frame.remove(); }
}
// The emailed receipt for a recorded payment, as a PDF for the guest's WhatsApp.
async function receiptPdf(transaction) {
  await Promise.all([loadScript('/lib/html2canvas-1.4.1/html2canvas.min.js'),
    loadScript('/lib/jspdf-2.5.1/jspdf.umd.min.js')]);
  const {html, number, whatsapp, guestName, room, arrival, departure, booking, member} = await api('receipt-document?transaction='+encodeURIComponent(transaction));
  return {file:await documentPdf(html,`MA Luxury receipt ${number}.pdf`),whatsapp,
    guestName, text:receiptMessage(guestName, room, arrival, departure, booking, member)};
}
// The message that goes with the PDF in the guest's chat.
function receiptMessage(guestName, room, arrival, departure, booking, member) {
  const first = String(guestName ?? '').trim().split(/\s+/)[0];
  const day = iso => shortDate.format(new Date(iso));
  return `Hi${first ? ' '+first : ''}, here’s your receipt for your stay at ${room} (${day(arrival)} – ${day(departure)}). ${booking ? `Your booking number is ${booking}. ` : ''}Thank you for booking with M.A Luxury Apartments.${booking && !member ? `\n\nBecome a member and collect points: https://www.maluxuryapartments.com/join?booking=${booking}` : ''}`;
}
// "Email invoice" beside "Download invoice": the customer's email on the booking, ready to send; when the booking has
// none (a walk-in who gave no email), the box is empty to type one in.
const invoiceEmail = (id, email='') => `${editDocumentLink('invoice',id)}<details class="invoice-email"><summary class="button outline small">${icon.share}<span>Email invoice</span></summary>
  <form class="invoice-email-form" data-invoice-email="${esc(id)}"><label><span class="visually-hidden">Customer’s email</span><input type="email" name="email" required maxlength="254"
    value="${esc(email ?? '')}" placeholder="Customer’s email" autocapitalize="off" spellcheck="false"></label><button type="submit" class="small">Send</button></form></details>`;
document.addEventListener('toggle',event=>{
  if (event.target.matches?.('details.invoice-email') && event.target.open) {
    const field = event.target.querySelector('input');
    if (!field.value) field.focus();
  }
},true);
document.addEventListener('submit',async event=>{
  const form = event.target.closest?.('form[data-invoice-email]');
  if (!form) return;
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  button.textContent = 'Sending…';
  try {
    const {email, number} = await api('booking-invoice-send',{booking:form.dataset.invoiceEmail, email:form.elements.email.value});
    // The button stays "Sent", with where and when underneath, so there's no doubt it went. Clicking it again sends another.
    const details = form.closest('details');
    details.open = false;
    details.classList.add('sent');
    details.querySelector('summary').innerHTML = `${icon.check}<span>Sent</span>`;
    let sentNote = details.nextElementSibling?.matches('.invoice-sent') ? details.nextElementSibling : null;
    if (!sentNote) { sentNote = Object.assign(document.createElement('p'),{className:'invoice-sent'}); sentNote.setAttribute('role','status'); details.after(sentNote); }
    sentNote.textContent = `Invoice ${number} sent to ${email} · ${clockLabel.format(new Date())}`;
    toast(`Invoice ${number} emailed to ${email}.`);
  } catch (error) { toast(error.message,true); }
  finally { button.disabled = false; button.textContent = 'Send'; }
});
// "Download invoice" on a booking made at the front desk: its invoice (bookingInvoice in worker.mjs) as a PDF.
document.addEventListener('click',async event=>{
  const button = event.target.closest?.('[data-booking-invoice]');
  if (!button || button.disabled) return;
  const label = button.innerHTML;
  button.disabled = true;
  button.textContent = 'Making invoice…';
  try {
    const {html, number} = await api('booking-invoice?booking='+encodeURIComponent(button.dataset.bookingInvoice));
    downloadFile(await documentPdf(html,`MA Luxury invoice ${number}.pdf`));
    toast('Invoice downloaded.');
  } catch (error) { toast(error.message,true); }
  finally { button.disabled = false; button.innerHTML = label; }
});
function downloadFile(file) {
  const link = Object.assign(document.createElement('a'),{href:URL.createObjectURL(file),download:file.name});
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function whatsappQueue(items) {
  if (!items?.length) return '';
  return `<section class="panel" id="whatsapp-receipts">${panelHead('Receipts to send on WhatsApp',`<span class="panel-count">${items.length}</span>`)}
    <p class="muted">Payments from the last 7 days not sent on WhatsApp yet. On a phone, tap Send PDF on WhatsApp, then choose the guest.</p>
    <ul class="list">${items.map(item=>`<li><div class="reservation-row"><strong>${esc(item.guest_name || item.email)}</strong><strong>${esc(naira(item.amount_kobo))}</strong></div>
      <p><strong>${esc(item.roomName ?? roomName(item.room))}</strong> · ${stayRange(item)}</p>
      <p class="muted">Paid ${dateLabel.format(new Date(item.paid_on))}${paymentMethodLabels[item.method] ? ' · '+paymentMethodLabels[item.method] : ''}</p>
      ${whatsappRow(item)}</li>`).join('')}</ul></section>`;
}

/* ── Invoice maker: a receipt or invoice filled in by hand, in the design of the automatic receipt ──
   The server draws the page (/api/receipt-manual, receiptEmail in worker.mjs), so it always matches what guests get.
   Nothing is recorded: payments still go in through Finances. */
const editDocumentLink = (source,id) => user.role==='owner'
  ? `<a class="button small outline" href="/owner/invoice?source=${source}&amp;id=${encodeURIComponent(id)}">Edit ${source}</a>` : '';
const documentFileName = doc => `MA Luxury ${doc.kind} ${doc.number}.pdf`;
function wireDocumentHistory() {
  const panel = document.getElementById('document-history');
  const search = panel.querySelector('input'), filter = panel.querySelector('select');
  const list = panel.querySelector('ul'), status = panel.querySelector('[role=status]');
  const back = panel.querySelector('[data-back]'), more = panel.querySelector('[data-more]');
  let offset = 0, request = 0, timer;
  const load = async () => {
    const mine = ++request;
    const params = new URLSearchParams({q:search.value,source:filter.value,offset});
    status.textContent = 'Loading documents…';
    back.hidden = more.hidden = true;
    try {
      const {items,more:hasMore} = await api('document-history?'+params);
      if (mine!==request) return;
      status.textContent = items.length ? '' : 'No matching documents.';
      back.hidden = !offset;
      more.hidden = !hasMore;
      list.innerHTML = items.map(row=>{
        const key = esc(new URLSearchParams({source:row.source,id:row.id}));
        const type = row.kind==='invoice' ? 'Invoice' : 'Receipt';
        const label = {saved:'Saved',linked:'From paid invoice',invoice:'Booking',receipt:'Payment'}[row.source];
        const room = row.version ? row.room : roomName(row.room);
        const day = iso=>dateLabel.format(new Date(iso));
        const versions = row.versions.length>1 ? `<select aria-label="Version for ${esc(row.number)}">
          ${row.versions.map(v=>`<option value="${v}">Version ${v}${v===row.version ? ' (latest)' : ''}</option>`).join('')}</select>` : '';
        return `<li data-document="${key}">
          <div><strong>${esc(row.guest)}</strong> · ${type} ${esc(row.number)}
            <p>${esc(room)} · <span>Check-in ${day(row.arrival)}</span>${row.paidOn ? ' · <span>'+(row.kind==='invoice' ? 'Issued ' : 'Paid ')+day(row.paidOn)+'</span>' : ''}</p>
            <small>${label}${row.booking && !row.number?.endsWith(row.booking) ? ' · '+esc(row.booking) : ''}</small></div>
          <div class="document-tools">
            ${versions}<a class="button small" href="/owner/invoice?${key}">Edit</a>
            <button type="button" class="outline small" data-pdf>Regenerate PDF</button>
          </div></li>`;
      }).join('');
    } catch (error) {
      if (mine===request) { list.replaceChildren(); status.textContent = error.message; }
    }
  };
  panel.addEventListener('toggle',()=>{ if (panel.open) load(); });
  search.addEventListener('input',()=>{
    clearTimeout(timer);
    ++request;
    offset = 0;
    timer = setTimeout(load,250);
  });
  filter.addEventListener('change',()=>{ offset = 0; load(); });
  back.addEventListener('click',()=>{ offset = Math.max(0,offset-10); load(); });
  more.addEventListener('click',()=>{ offset += 10; load(); });
  list.addEventListener('change',event=>{
    const row = event.target.closest('li');
    row.querySelector('a').href = '/owner/invoice?'+row.dataset.document+'&version='+event.target.value;
  });
  list.addEventListener('click',async event=>{
    const button = event.target.closest('[data-pdf]');
    if (!button) return;
    const row = button.closest('li'), version = row.querySelector('select')?.value;
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Making PDF…';
    try {
      const doc = await api('document?'+row.dataset.document+(version ? '&version='+version : ''));
      downloadFile(await documentPdf(doc.html,documentFileName(doc)));
      toast('PDF downloaded.');
    } catch (error) { toast(error.message,true); }
    finally { button.disabled = false; button.textContent = label; }
  });
  return () => { if (panel.open) load(); };
}

async function invoiceMaker() {
  const listed = [...rooms.filter(room=>!room.unlisted && !room.retired),...rooms.filter(room=>room.unlisted && !room.retired)];
  const amountText = kobo => kobo ? (kobo/100).toLocaleString('en-US',{maximumFractionDigits:2}) : '';
  const optional = text => `<span>${text} <span class="muted">(optional)</span></span>`;
  const lineRow = (line={}) => `<div class="invoice-line">
      <label>Description<input name="description" maxlength="120" value="${esc(line.description ?? '')}" placeholder="Westmont Max"></label>
      <label>Days<input name="nights" type="number" min="1" max="366" inputmode="numeric" value="${esc(line.nights ?? '')}"></label>
      <label>Price per night (₦)<input name="rate" data-amount inputmode="decimal" value="${esc(amountText(line.rate))}" placeholder="0"></label>
      <button type="button" class="text-button danger" data-remove-line>Remove</button></div>`;
  const methods = Object.entries(paymentMethodLabels);
  main.innerHTML = ownerShell('Invoice maker',`<details id="document-history" class="panel">
      <summary>Previous invoices &amp; receipts</summary>
      <p class="muted invoice-hint">Saved versions keep your edits. Booking invoices and payment receipts use the current stay records.</p>
      <div class="form document-filters">
        <label>Search<input type="search" placeholder="Guest, booking or document number" maxlength="100" autocomplete="off"></label>
        <label>Show<select><option value="">All documents</option><option value="saved">Saved versions</option><option value="invoice">Booking invoices</option><option value="receipt">Payment receipts</option></select></label>
      </div>
      <ul class="list"></ul>
      <p class="muted" role="status"></p>
      <div class="document-tools"><button type="button" class="outline small" data-back hidden>Previous</button><button type="button" class="outline small" data-more hidden>Next</button></div>
    </details>
    <div class="invoice-maker">
    <section class="panel">
      <div class="panel-head"><h2 id="document-title">New document</h2><a href="/owner/invoice" id="document-new" hidden>Start new</a></div>
      <form id="invoice-form" class="form" novalidate>
        <div>${choice('kind',[['receipt','Receipt'],['invoice','Invoice']],'receipt','aria-label="Document"')}</div>
        <div class="invoice-lookup"><label>${optional('Booking number')}<input name="booking" maxlength="20" autocapitalize="characters" spellcheck="false" placeholder="AB123456" aria-describedby="invoice-lookup-hint"></label>
          <button type="button" class="outline" id="invoice-fill">Fill in</button></div>
        <p class="muted invoice-hint" id="invoice-lookup-hint">Enter a booking number to fill in everything from that booking. You can still change anything.</p>
        <h2 class="invoice-step">Guest</h2>
        <label>Guest name<input name="guestName" maxlength="80" autocomplete="off" required></label>
        <div class="fields"><label>${optional('Email')}<input name="guestEmail" type="email" inputmode="email" autocapitalize="off" spellcheck="false" maxlength="254"></label>
          <label>${optional('WhatsApp number')}<input name="guestPhone" type="tel" maxlength="28" placeholder="0803 123 4567"></label></div>
        <h2 class="invoice-step">Stay</h2>
        <label>Apartment<select name="apartment"><option value="">Other (type it in below)</option>${listed.map(room=>`<option value="${esc(room.id)}">${esc(room.name)}</option>`).join('')}</select></label>
        <div class="fields"><label>Check-in<input name="arrival" type="date" value="${today}" required></label>
          <label>Checkout<input name="departure" type="date" value="${shiftDate(today,1)}" required></label></div>
        <h2 class="invoice-step">Lines</h2>
        <p class="muted invoice-hint" id="invoice-price-hint"></p>
        <button type="button" class="outline small" id="invoice-prices" hidden>Use current rates</button>
        <div id="invoice-lines">${lineRow({nights:1})}</div>
        <button type="button" class="outline small" id="add-line">Add a line</button>
        <h2 class="invoice-step">Amounts</h2>
        <div class="fields"><label>Discount (₦)<input name="discount" data-amount inputmode="decimal" placeholder="0"></label>
          <label>${optional('Discount reason')}<input name="discountNote" maxlength="60" placeholder="Agreed price"></label></div>
        <label>Tax (₦)<input name="tax" data-amount inputmode="decimal" placeholder="0"></label>
        <label>Caution deposit (₦)<input name="caution" data-amount inputmode="decimal" placeholder="0" value="50,000"></label>
        <div class="fields">
          <label data-payment-status hidden>Payment status<select name="paymentStatus">
            <option value="auto">From amount paid</option>
            <option value="unpaid">Unpaid</option>
            <option value="part_paid">Part paid</option>
            <option value="paid">Paid in full</option>
          </select></label>
          <label data-paid-field><span data-paid-label>Amount paid (₦)</span><input name="paid" data-amount inputmode="decimal" placeholder="0"></label>
        </div>
        <div class="fields"><label><span data-date-label>Date paid</span><input name="date" type="date" value="${today}" required></label>
          <label><span data-method-label>Paid by</span><select name="method">${methods.map(([value,label])=>`<option value="${value}">${label}</option>`).join('')}</select></label></div>
        <p class="notice" role="status" aria-live="polite"></p>
        <div class="invoice-actions">
          <button type="button" id="document-save">Save document</button>
          <button type="button" id="document-copy" class="outline" hidden>Save with new number</button>
        </div>
        <p id="document-saved" role="status"></p>
        <p class="muted invoice-hint">Downloading or sharing also saves this version. Edits here leave bookings and payments unchanged.</p>
        <div id="paid-invoice-receipt" class="form" hidden>
          <h2 class="invoice-step">Payment receipt</h2>
          <label>Date paid<input name="paymentDate" type="date" max="${today}" aria-describedby="paid-receipt-hint"></label>
          <p class="muted invoice-hint" id="paid-receipt-hint">Enter the date the guest paid to download or email their receipt.</p>
          <div class="invoice-actions">
            <button type="button" id="paid-receipt-download">${icon.download}<span>Download receipt PDF</span></button>
            <button type="button" class="outline" id="paid-receipt-email">Email receipt to guest</button>
          </div>
        </div>
        <div class="invoice-actions">
          <button type="button" id="invoice-download">${icon.download}<span>Download receipt PDF</span></button>
          <button type="button" class="outline" id="invoice-whatsapp">Send on WhatsApp</button>
          <button type="button" class="outline" id="invoice-email">Email to guest</button>
        </div>
        <p class="invoice-sent" id="invoice-sent" role="status" hidden></p>
        <p class="muted invoice-hint">This doesn’t record a payment. To record one, use Finances.</p>
      </form>
    </section>
    <section class="panel invoice-preview" aria-labelledby="invoice-preview-title">
      <div class="panel-head"><h2 id="invoice-preview-title">Preview</h2><span class="muted" id="invoice-number"></span></div>
      <div class="invoice-frame"><iframe title="Preview of the receipt" sandbox="allow-same-origin" tabindex="-1"></iframe><p class="muted" id="invoice-empty">Enter the guest’s name to see the preview.</p></div>
    </section></div>`,
    {detail:'Create, edit or regenerate invoices and receipts.',actions:'<a class="button outline" href="/owner/finance">Finances</a>'});
  wireLogout();
  const reloadHistory = wireDocumentHistory();
  const formEl = document.getElementById('invoice-form');
  formEl.addEventListener('submit',event=>event.preventDefault());
  wireAmounts(formEl);
  const fields = formEl.elements, lines = document.getElementById('invoice-lines');
  const noteEl = formEl.querySelector('.notice'), frame = main.querySelector('.invoice-preview iframe');
  const kind = () => fields.kind.value || 'receipt';
  const paidReceiptPanel = document.getElementById('paid-invoice-receipt');
  const downloadButton = document.getElementById('invoice-download');
  const syncReceiptActions = () => {
    const status = fields.paymentStatus.value;
    const isInvoice = kind()==='invoice';
    const available = isInvoice && (status==='paid' || (status==='auto' && fields.guestName.value.trim() && current?.receiptAvailable));
    paidReceiptPanel.hidden = !available;
    downloadButton.classList.toggle('outline',Boolean(available));
    const downloadLabel = downloadButton.querySelector('span');
    if (downloadLabel) downloadLabel.textContent = isInvoice ? 'Download invoice PDF' : 'Download receipt PDF';
  };
  const values = () => ({origin,apartment:fields.apartment.value,kind:kind(), guestName:fields.guestName.value, guestEmail:fields.guestEmail.value, guestPhone:fields.guestPhone.value,
    arrival:fields.arrival.value, departure:fields.departure.value, booking:fields.booking.value,
    discount:fields.discount.value, discountNote:fields.discountNote.value, tax:fields.tax.value, caution:fields.caution.value, paid:fields.paid.value,
    paymentStatus:kind()==='invoice' ? fields.paymentStatus.value : 'auto', date:fields.date.value, method:fields.method.value,
    paymentDate:fields.paymentDate.value,
    number:current?.number, lines:[...lines.querySelectorAll('.invoice-line')].map(row=>({description:row.querySelector('[name=description]').value,
      nights:row.querySelector('[name=nights]').value, rate:row.querySelector('[name=rate]').value}))});
  const nightsOf = () => Math.round((Date.parse(fields.departure.value)-Date.parse(fields.arrival.value))/86400000);
  // An apartment and dates fill in the lines at its regular prices for those nights, the discount the website would give
  // (offers from Prices and the long-stay discount, with why), and its caution deposit. All can be changed after.
  const fillLines = () => {
    const room = roomFor(fields.apartment.value), nights = nightsOf();
    if (!(nights>0)) return;
    if (!room) {
      const rows = lines.querySelectorAll('.invoice-line');
      if (rows.length===1) rows[0].querySelector('[name=nights]').value = nights;
      return;
    }
    const stay = regularStay(room,fields.arrival.value,fields.departure.value), quote = quoteBooking(room,fields.arrival.value,fields.departure.value);
    const filled = stay ? stayLineDescriptions(room.name,stay).map((description,i)=>({description, nights:stay.lines[i].nights, rate:stay.lines[i].rateKobo}))
      : [{description:room.name, nights}];
    lines.innerHTML = filled.map(lineRow).join('');
    const discount = stay ? stay.totalKobo-(quote?.totalKobo ?? stay.offeredKobo) : 0;
    fields.discount.value = amountText(discount);
    fields.discountNote.value = discount ? [...(stay.offeredKobo<stay.totalKobo ? stay.offers : []),...(quote?.discountPercent ? [longStayNote(quote)] : [])].join(', ') : '';
    fields.caution.value = amountText(room.cautionFeeKobo ?? 0);
  };
  // A booking number fills in everything from that booking (/api/booking-lookup): the guest, apartment and dates, each
  // night at its regular price, any discount and why, the caution deposit and what has been paid.
  const bookingNumberOf = value => value.replace(/[\s-]/g,'').toUpperCase();
  let filledFrom = '';
  // Loading a stored document never requotes a stay. Only "Use current rates" replaces its prices.
  let origin = null, loaded = null, lastNights, lastRoom, dirty = false;
  const saveButton = document.getElementById('document-save'), copyButton = document.getElementById('document-copy');
  const savedLine = document.getElementById('document-saved');
  const priceButton = document.getElementById('invoice-prices');
  const updateHeading = () => {
    const editing = origin && loaded.kind===kind() && loaded.booking===fields.booking.value.trim().toUpperCase();
    document.getElementById('document-title').textContent = editing
      ? loaded.number+(origin.source==='saved' ? ' · Version '+origin.version : ' · From '+({invoice:'booking',receipt:'payment',linked:'paid invoice'}[origin.source]))
      : 'New document';
    document.getElementById('document-new').hidden = !origin && !dirty;
    saveButton.textContent = editing && origin.source==='saved'
      ? (origin.latest>origin.version ? 'Save as version '+(origin.latest+1) : 'Save changes') : 'Save document';
    copyButton.hidden = !editing;
    priceButton.hidden = !origin || !roomFor(fields.apartment.value);
    document.getElementById('invoice-price-hint').textContent = origin
      ? 'Rates stay as entered. Review the days and descriptions on each line after a change. Use current rates to replace all lines, the discount and deposit.'
      : 'Choosing an apartment and dates fills in its prices. You can change them.';
  };
  const changeStay = field => {
    if (!origin) return fillLines();
    const room = roomFor(fields.apartment.value), nights = nightsOf();
    if (field==='apartment') {
      if (room) {
        const descriptions = lines.querySelectorAll('[name=description]');
        descriptions.forEach((input,i)=>{
          if (lastRoom && input.value.startsWith(lastRoom)) input.value = room.name+input.value.slice(lastRoom.length);
          else if (!i) input.value = room.name;
        });
      }
      lastRoom = room?.name;
    } else if (nights>0) {
      const days = lines.querySelector('[name=nights]');
      if (lines.children.length===1 && Number(days.value)===lastNights) days.value = nights;
      lastNights = nights;
    }
  };
  priceButton.addEventListener('click',()=>{ fillLines(); schedule(); });
  const applyDetails = b => {
    filledFrom = b.booking;
    if (b.kind) fields.kind.value = b.kind;
    if (b.date) fields.date.value = b.date;
    fields.booking.value = b.booking;
    fields.guestName.value = b.guestName;
    fields.guestEmail.value = b.guestEmail || '';
    fields.guestPhone.value = b.guestPhone ? '+'+b.guestPhone.replace(/^\+/,'') : '';
    if (b.room && ![...fields.apartment.options].some(option=>option.value===b.room))
      fields.apartment.add(new Option(b.roomName || b.room,b.room));
    fields.apartment.value = b.room || '';
    fields.arrival.value = b.arrival;
    fields.departure.value = b.departure;
    lastNights = nightsOf();
    lastRoom = roomFor(b.room)?.name || b.roomName;
    lines.innerHTML = b.lines.map(lineRow).join('');
    for (const key of ['discount','tax','caution','paid']) fields[key].value = amountText(b[key]);
    fields.discountNote.value = b.discountNote || '';
    fields.paymentStatus.value = b.paymentStatus || 'auto';
    fields.paymentDate.value = b.paymentDate || '';
    if ([...fields.method.options].some(option=>option.value===b.method)) fields.method.value = b.method;
    syncKind();
    updateHeading();
    clearNote();
  };
  const fillFromBooking = async () => {
    const number = bookingNumberOf(fields.booking.value);
    if (!/^[A-Z]{2}\d{6}$/.test(number)) { fields.booking.focus(); throw Error('Enter a booking number like AB123456.'); }
    const b = await api('booking-lookup?number='+encodeURIComponent(number));
    if (bookingNumberOf(fields.booking.value)!==number) return;
    applyDetails(b);
    toast(`Filled in from booking ${b.booking}${b.status==='cancelled' ? '. This booking was cancelled' : ''}.`, b.status==='cancelled');
    schedule();
  };
  const fillButton = document.getElementById('invoice-fill');
  // Shown as a toast: the note under the form is cleared by the preview as soon as it updates.
  const fill = () => busy(fillButton,'Filling in…',()=>fillFromBooking().catch(error=>toast(error.message,true)));
  fillButton.addEventListener('click',fill);
  // A whole booking number typed or pasted in fills in by itself, once.
  fields.booking.addEventListener('input',()=>{
    const number = bookingNumberOf(fields.booking.value);
    if (!origin && /^[A-Z]{2}\d{6}$/.test(number) && number!==filledFrom) fill();
  });
  const syncKind = () => {
    const invoice = kind()==='invoice';
    const manualAmount = !invoice || ['auto','part_paid'].includes(fields.paymentStatus.value);
    formEl.querySelector('[data-payment-status]').hidden = !invoice;
    formEl.querySelector('[data-paid-field]').hidden = !manualAmount;
    syncReceiptActions();
    formEl.querySelector('[data-date-label]').textContent = invoice ? 'Invoice date' : 'Date paid';
    formEl.querySelector('[data-method-label]').textContent = invoice ? 'Payment method' : 'Paid by';
    formEl.querySelector('[data-paid-label]').textContent = invoice ? 'Already paid (₦)' : 'Amount paid (₦)';
    frame.title = `Preview of the ${invoice ? 'invoice' : 'receipt'}`;
  };
  let current = null, pdf = null, asked = 0, timer;
  const showError = message => { noteEl.setAttribute('data-error',''); noteEl.textContent = message; };
  const clearNote = () => { noteEl.removeAttribute('data-error'); noteEl.textContent = ''; };
  const preview = result => {
    if (result.html!==current?.html) pdf = null;
    current = result;
    syncReceiptActions();
    frame.srcdoc = result.html;
    frame.hidden = false;
    document.getElementById('invoice-empty').hidden = true;
    document.getElementById('invoice-number').textContent = '#'+result.number;
    clearNote();
  };
  const refresh = async (save=false,copy=false) => {
    clearTimeout(timer);
    const mine = ++asked;
    const result = await api('receipt-manual',{...values(),save,copy});
    if (save) {
      origin = result.origin;
      loaded = result;
      dirty = false;
      lastNights = nightsOf();
      lastRoom = roomFor(fields.apartment.value)?.name;
      history.replaceState(null,'','/owner/invoice?'+new URLSearchParams({source:'saved',id:origin.id}));
      savedLine.textContent = `Saved ${result.number} · Version ${origin.version}`;
      updateHeading();
      reloadHistory();
    }
    if (mine===asked) preview(result);
    return result;
  };
  const persist = async (copy=false) => {
    formEl.inert = true;
    try { return await refresh(true,copy); }
    finally { formEl.inert = false; }
  };
  const emailDocument = async (sendReceipt=false) => {
    await persist();
    return api('receipt-manual',{...values(),send:true,sendReceipt});
  };
  const schedule = () => {
    clearTimeout(timer);
    const mine = ++asked;
    pdf = null;
    dirty = true;
    savedLine.textContent = 'Unsaved changes';
    sentLine.hidden = true;
    updateHeading();
    syncReceiptActions();
    whatsappButton.textContent = 'Send on WhatsApp';
    const empty = document.getElementById('invoice-empty');
    const hidePreview = message => {
      frame.hidden = true;
      empty.hidden = false;
      empty.textContent = message;
      document.getElementById('invoice-number').textContent = '';
    };
    if (!fields.guestName.value.trim()) return hidePreview('Enter the guest’s name to see the preview.');
    timer = setTimeout(()=>{
      refresh().catch(error=>{
        if (mine+1!==asked) return;
        hidePreview(error.message);
        showError(error.message);
      });
    },400);
  };
  window.addEventListener('beforeunload',event=>{
    if (dirty) { event.preventDefault(); event.returnValue = true; }
  });
  frame.hidden = true;
  frame.addEventListener('load',()=>{ frame.style.height = (frame.contentDocument?.documentElement.scrollHeight ?? 1400)+'px'; });
  formEl.addEventListener('input',event=>{
    if (['kind','paymentStatus'].includes(event.target.name)) syncKind();
    schedule();
  });
  formEl.addEventListener('change',event=>{
    if (event.target.name==='arrival' && fields.arrival.value && fields.departure.value<=fields.arrival.value)
      fields.departure.value = shiftDate(fields.arrival.value,1);
    if (['apartment','arrival','departure'].includes(event.target.name)) changeStay(event.target.name);
    schedule();
  });
  document.getElementById('add-line').addEventListener('click',()=>{
    if (lines.children.length>=10) return toast('Up to ten lines.',true);
    lines.insertAdjacentHTML('beforeend',lineRow({nights:Math.max(1,nightsOf() || 1)}));
    lines.lastElementChild.querySelector('input').focus();
    schedule();
  });
  lines.addEventListener('click',event=>{
    if (!event.target.closest('[data-remove-line]')) return;
    if (lines.children.length===1) return toast('Keep at least one line.',true);
    event.target.closest('.invoice-line').remove();
    schedule();
  });
  for (const button of [saveButton,copyButton]) {
    button.addEventListener('click',async()=>{
      try {
        const result = await persist(button===copyButton);
        toast('Saved '+result.number+'.');
      } catch (error) { showError(error.message); }
    });
  }
  const message = doc => {
    const first = doc.guestName.trim().split(/\s+/)[0], day = iso => shortDate.format(new Date(iso));
    return doc.kind==='invoice'
      ? `Hi ${first}, here’s your invoice for your stay at ${doc.room} (${day(doc.arrival)} – ${day(doc.departure)}). The balance due is ${naira(doc.balance)}. Thank you for choosing M.A Luxury Apartments.`
      : receiptMessage(doc.guestName, doc.room, doc.arrival, doc.departure, doc.booking, true);
  };
  // Makes the page and its PDF for what the form says now, or shows why it can't.
  const ready = async () => {
    if (!fields.guestName.value.trim()) { fields.guestName.focus(); throw Error('Enter the guest’s name.'); }
    const doc = await persist();
    if (!pdf || pdf.html!==doc.html) pdf = {html:doc.html, file:await documentPdf(doc.html,documentFileName(doc))};
    return {doc, file:pdf.file};
  };
  const busy = async (button, working, task) => {
    const label = button.innerHTML;
    button.disabled = true;
    button.textContent = working;
    try { return await task(); }
    catch (error) { showError(error.message); }
    finally { button.disabled = false; button.innerHTML = label; }
  };
  downloadButton.addEventListener('click',async event=>{
    await busy(event.currentTarget,'Making PDF…',async()=>{
      const {file} = await ready();
      downloadFile(file);
      toast('PDF downloaded.');
    });
    syncReceiptActions();
  });
  const receiptReady = async () => {
    if (!fields.guestName.value.trim()) { fields.guestName.focus(); throw Error('Enter the guest’s name.'); }
    if (!fields.paymentDate.value) { fields.paymentDate.focus(); throw Error('Enter the date paid to make the receipt.'); }
    const doc = await persist();
    if (!doc.receiptAvailable) throw Error('The invoice needs to be paid in full to make a receipt.');
    return doc.receipt;
  };
  document.getElementById('paid-receipt-download').addEventListener('click',event=>busy(event.currentTarget,'Making receipt…',async()=>{
    const receipt = await receiptReady();
    downloadFile(await documentPdf(receipt.html,documentFileName(receipt)));
    toast('Receipt PDF downloaded.');
  }));
  document.getElementById('paid-receipt-email').addEventListener('click',event=>busy(event.currentTarget,'Sending receipt…',async()=>{
    if (!fields.guestEmail.value.trim()) { fields.guestEmail.focus(); throw Error('Enter the guest’s email address to email it.'); }
    if (!fields.paymentDate.value) { fields.paymentDate.focus(); throw Error('Enter the date paid to make the receipt.'); }
    const sent = await emailDocument(true);
    sentLine.textContent = `Receipt ${sent.receipt.number} sent to ${sent.email} · ${clockLabel.format(new Date())}`;
    sentLine.hidden = false;
    toast(`Receipt emailed to ${sent.email}.`);
  }));
  // After sending, the button says "Sent" and a line says where and when, until the form changes.
  const emailButton = document.getElementById('invoice-email'), sentLine = document.getElementById('invoice-sent');
  emailButton.addEventListener('click',async()=>{
    const sent = await busy(emailButton,'Sending…',async()=>{
      if (!fields.guestEmail.value.trim()) { fields.guestEmail.focus(); throw Error('Enter the guest’s email address to email it.'); }
      if (!fields.guestName.value.trim()) { fields.guestName.focus(); throw Error('Enter the guest’s name.'); }
      return emailDocument();
    });
    if (!sent) return;
    const what = sent.kind==='invoice' ? 'Invoice' : 'Receipt';
    emailButton.innerHTML = `${icon.check}<span>Sent</span>`;
    emailButton.classList.add('sent');
    sentLine.textContent = `${what} ${sent.number} sent to ${sent.email} · ${clockLabel.format(new Date())}`;
    sentLine.hidden = false;
    toast(`${what} emailed to ${sent.email}.`);
  });
  formEl.addEventListener('input',()=>{ if (emailButton.classList.contains('sent')) { emailButton.classList.remove('sent'); emailButton.textContent = 'Email to guest'; } });
  // WhatsApp, as for recorded payments: on a phone, Share with the PDF and the message (phones only open Share
  // straight from a tap, so if the PDF took a while it asks for a second tap); on a computer, WhatsApp Web opens on
  // the guest's chat with the message typed and the PDF downloads to drag in.
  const iPhone = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints>1 && /Macintosh/.test(navigator.userAgent));
  const onPhone = iPhone || /Android/i.test(navigator.userAgent);
  const whatsappButton = document.getElementById('invoice-whatsapp');
  whatsappButton.addEventListener('click',async()=>{
    if (!onPhone) {
      const chat = window.open('about:blank','ma-whatsapp-web');
      const done = await busy(whatsappButton,'Making PDF…',async()=>{
        const {doc, file} = await ready(), phone = doc.whatsapp;
        if (chat) chat.location.href = phone ? `https://web.whatsapp.com/send?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(message(doc))}` : 'https://web.whatsapp.com/';
        downloadFile(file);
        toast(phone ? 'WhatsApp Web is open on the guest’s chat with the message typed. Drag the downloaded PDF into the chat and press Enter.' : 'Open the guest’s chat in WhatsApp Web, then drag the downloaded PDF into it.');
        return true;
      });
      if (!done) chat?.close();
      return;
    }
    // pdf is cleared whenever the form changes, so one that matches the preview is for what the form says now.
    const madeFor = pdf && current && pdf.html===current.html ? {doc:current, file:pdf.file} : null;
    if (!madeFor) {
      await busy(whatsappButton,'Making PDF…',async()=>{ await ready(); });
      if (pdf) { whatsappButton.textContent = 'Share PDF to WhatsApp'; toast('PDF ready. Tap Share PDF to WhatsApp.'); }
      return;
    }
    whatsappButton.textContent = 'Send on WhatsApp';
    if (navigator.canShare?.({files:[madeFor.file]})) {
      try { await navigator.share({files:[madeFor.file], text:message(madeFor.doc)}); toast('Shared. Check it went to the right chat.'); }
      catch (error) { if (error.name!=='AbortError') showError('Sharing didn’t work here. Download the PDF and attach it in WhatsApp.'); }
      return;
    }
    downloadFile(madeFor.file);
    if (madeFor.doc.whatsapp) setTimeout(()=>{ location.href = `https://wa.me/${madeFor.doc.whatsapp}?text=${encodeURIComponent(message(madeFor.doc))}`; },700);
    toast('PDF saved. In the chat, tap 📎 → Document → the PDF → Send.');
  });
  syncKind();
  updateHeading();
  if (params.has('source')) {
    formEl.inert = true;
    try {
      const query = new URLSearchParams({source:params.get('source'),id:params.get('id') || ''});
      if (params.has('version')) query.set('version',params.get('version'));
      const result = await api('document?'+query);
      origin = result.origin;
      loaded = result;
      preview(result);
      applyDetails(result.editor);
      if (origin.source==='saved' && origin.latest>origin.version)
        savedLine.textContent = 'Editing an earlier version. Saving keeps all later versions in history.';
    } catch (error) { toast(error.message,true); showError(error.message); }
    finally { formEl.inert = false; }
  } else fillLines();
}
// The business's money by day: received (from the records workbook, then the website), refunds and spending.
function moneyTable(rows) {
  if (!rows.length) return '<p class="muted">No money in or out in this period.</p>';
  const sum = key => rows.reduce((total,row)=>total+row[key],0);
  const line = (label,inKobo,back,out) => [label,naira(inKobo),naira(back),naira(out),naira(inKobo-back-out)];
  const cells = row => row.slice(1).map((cell,i)=>`<td data-label="${['Money in','Refunds','Spending','Left over'][i]}">${esc(cell)}</td>`).join('');
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Money by day"><table class="finance-table totals-table">
    <thead><tr><th scope="col">Date</th><th scope="col">Money in</th><th scope="col">Refunds</th><th scope="col">Spending</th><th scope="col">Left over</th></tr></thead>
    <tbody>${rows.map(row=>`<tr><th scope="row">${esc(dayMonth.format(new Date(row.day)))}</th>${cells(line('',row.in_kobo,row.refunded_kobo,row.spent_kobo))}</tr>`).join('')}</tbody>
    <tfoot><tr><th scope="row">Total</th>${cells(line('',sum('in_kobo'),sum('refunded_kobo'),sum('spent_kobo')))}</tr></tfoot></table></div>`;
}
async function finance(feedback='') {
  const query = new URLSearchParams();
  for (const field of ['customer','from','to']) if (params.has(field)) query.set(field,params.get(field));
  const data = await api('finance?'+query);
  const {customers,customer,rules,days,bookings:stays,transactions,start,end} = data;
  const metrics = customer
    ? [['All-time net spend',naira(customer.net_kobo)],['Completed stays',customer.completed],['Nights stayed',customer.nights],...(customer.joined_at ? [['Points',pointsText(customer.points)],['Level',customer.tier]] : [['Membership','Not a member']])]
    : [[`Money in since ${dateLabel.format(new Date(data.moneyFrom))}`,naira(data.allTime.in)],['Spending',naira(data.allTime.out)],['Left over',naira(data.allTime.in-data.allTime.out)]];
  main.innerHTML = ownerShell(customer?esc(customerName(customer)):'Finances',`
    ${customer ? `<a class="back" href="${esc(financeLink({from:start,to:end}))}">All customers</a>` : ''}
    ${financeMetrics(metrics)}
    ${customer?.joined_at ? `<section class="panel member-record">${panelHead('Membership')}<p>Joined ${dateLabel.format(new Date(customer.joined_at))} with booking <b class="booking-number">${esc(customer.joined_with ?? '')}</b>. Points count from that booking.</p>
      ${customer.nin_removed_at ? '<p class="muted">NIN copy deleted.</p>' : `<div class="member-nin"><a class="button outline small" href="/api/member-nin?account=${encodeURIComponent(customer.id)}" download>Download NIN</a><button type="button" class="outline small danger" id="delete-nin">Delete NIN copy</button></div>`}</section>` : ''}
    ${customer ? `<div class="dashboard-grid finance-columns"><section class="panel">${panelHead('Stay history')}${stayHistory(stays)}</section>
      <section class="panel">${panelHead('Record a stay payment or refund')}<p class="muted">Enter transactions that have already taken place.</p>${transactionForm(stays,Boolean(customer.email))}</section></div>`
      : `${whatsappQueue(data.toWhatsapp)}<section class="panel">${panelHead('Customer spending')}<p class="muted">Ranked by recorded stay payments less refunds. Caution fees are tracked separately.</p>${customerDirectory(customers,start,end)}</section>`}
    <section class="panel finance-period">${panelHead(customer ? 'Spending by day' : 'Money by day')}
      ${form('finance-period',`<div class="fields">${input('From','from','date',`max="${today}" value="${start}"`)}
        ${input('To','to','date',`max="${today}" value="${end}"`)}</div>`,'Apply dates')}
      ${customer ? dayTable(days) : moneyTable(data.moneyDays)}</section>
    ${customer ? `<section class="panel">${panelHead('Transactions in this period')}${customerLedger(transactions,stays,Boolean(customer.email))}</section>`
      : `<section class="panel">${panelHead('Membership levels and points')}${loyaltyForm(rules)}</section>${receiptPanel()}`}`,{detail:customer?'Customer finances':'Money in and out, guests’ payments and member levels.',actions:customer ? '' : '<a class="button outline" href="/owner/spending">Spending</a>'});
  wireLogout();
  toast(feedback);
  wire('finance-period',async values=>{
    if (values.from>values.to || Date.parse(values.to)-Date.parse(values.from)>365*86400000) throw Error('Choose up to 366 days.');
    location.href=financeLink(customer ? {...values,customer:customer.id} : values);
  });
  const paymentForm = document.getElementById('stay-transaction');
  if (paymentForm) {
    const {booking,kind,completePayment} = paymentForm.elements;
    const syncPayment = ()=>{
      const choice = booking.selectedOptions[0]?.dataset;
      const balance = document.getElementById('booking-balance');
      balance.hidden = !choice?.balance;
      balance.textContent = balance.hidden ? '' : 'Remaining stay total '+naira(Number(choice.balance));
      const available = kind.value==='payment' && choice?.status==='pending';
      completePayment.closest('label').hidden = !available;
      completePayment.disabled = !available;
      if (!available) completePayment.checked = false;
      const isPayment = kind.value==='payment';
      document.getElementById('payment-method-field').hidden = !isPayment;
      paymentForm.elements.method.disabled = !isPayment;
      document.getElementById('receipt-hint').hidden = !isPayment;
    };
    booking.onchange = kind.onchange = syncPayment;
    syncPayment();
  }
  wire('stay-transaction',async values=>{
    const result = await api('stay-transaction',values);
    await finance([result.confirmed ? 'Payment recorded. Booking confirmed.' : 'Transaction recorded.', result.receipt ? `Receipt emailed to ${result.receipt}.` : '', result.whatsapp ? `Sent on WhatsApp to +${result.whatsapp}.` : ''].filter(Boolean).join(' '));
  });
  wire('receipt-sample',async (values,note)=>{
    const {email} = await api('receipt-sample',values);
    note.textContent = `Sample receipt sent to ${email}. It can take a minute to arrive.`;
  });
  for (const button of main.querySelectorAll('[data-receipt]')) button.addEventListener('click',async()=>{
    button.disabled = true;
    try { const {email, whatsapp} = await api('receipt-send',{transaction:button.dataset.receipt}); await finance(`Receipt emailed to ${email}.${whatsapp ? ` Sent on WhatsApp to +${whatsapp}.` : ''}`); }
    catch (error) { button.disabled = false; toast(error.message,true); }
  });
  // The receipt PDF goes into the guest's WhatsApp chat with a short thank-you message, ready to send.
  // Phone: the PDF is made as soon as the page opens; the tap opens Share with the PDF and the message loaded:
  // choose WhatsApp, then the guest, then Send. A web page can't pick the chat by itself, so a guest you've never
  // chatted with won't be in WhatsApp's list yet: "Open chat" starts that chat (with the same message typed).
  // Computer: WhatsApp Web opens on the guest's chat with the message typed, and the PDF downloads to drag in.
  const iPhone = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints>1 && /Macintosh/.test(navigator.userAgent));
  const onPhone = iPhone || /Android/i.test(navigator.userAgent);
  const chatLink = (phone, text) => `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  const making = new Map(), made = new Map();
  const makePdf = id=>{
    if (!making.has(id)) making.set(id,receiptPdf(id).then(pdf=>{ made.set(id,pdf); return pdf; },error=>{ making.delete(id); throw error; }));
    return making.get(id);
  };
  for (const button of main.querySelectorAll('[data-download-receipt]')) button.addEventListener('click',async()=>{
    button.disabled = true;
    try {
      const {file} = await makePdf(button.dataset.downloadReceipt);
      downloadFile(file);
      toast('Receipt PDF downloaded.');
    } catch (error) { toast(error.message,true); }
    finally { button.disabled = false; }
  });
  const markSent = async (button,note)=>{
    await api('receipt-whatsapp-sent',{transaction:button.dataset.whatsappPdf}).catch(()=>{});
    if (note) note.innerHTML = `${icon.check} Sent on WhatsApp ${esc(dateLabel.format(new Date()))}`;
    button.textContent = 'Send PDF again';
  };
  const pdfButtons = [...main.querySelectorAll('[data-whatsapp-pdf]')];
  for (const button of main.querySelectorAll('[data-whatsapp-chat]')) {
    if (onPhone) button.hidden = false;
    button.addEventListener('click',async()=>{
      const pdf = made.get(button.dataset.whatsappChat) ?? await makePdf(button.dataset.whatsappChat).catch(()=>null);
      location.href = chatLink(button.dataset.phone, pdf?.text ?? 'Hi, here’s your receipt from M.A Luxury Apartments.');
    });
  }
  for (const button of pdfButtons) button.addEventListener('click',async()=>{
    const id = button.dataset.whatsappPdf, phone = button.dataset.phone;
    const note = button.closest('.receipt-row')?.querySelector('small');
    const label = button.textContent;
    if (!onPhone) {
      const chat = window.open('about:blank','ma-whatsapp-web');   // opened now, inside the tap, so it isn't blocked
      button.disabled = true;
      button.textContent = 'Making PDF…';
      try {
        const pdf = await makePdf(id);
        if (chat) chat.location.href = phone ? `https://web.whatsapp.com/send?phone=${encodeURIComponent(phone)}&text=${encodeURIComponent(pdf.text)}` : 'https://web.whatsapp.com/';
        downloadFile(pdf.file);
        toast(phone ? 'WhatsApp Web is open on the guest’s chat with the message typed. Drag the downloaded PDF into the chat and press Enter.' : 'This booking has no WhatsApp number: open the guest’s chat in WhatsApp Web, then drag the downloaded PDF into it.');
        await markSent(button,note);
      } catch (error) { chat?.close(); button.textContent = label; toast(error.message,true); }
      finally { button.disabled = false; }
      return;
    }
    const ready = made.get(id);
    if (!ready) {
      // Phones only open Share straight from a tap, so when the PDF wasn't made yet it takes a second tap.
      button.disabled = true;
      button.textContent = 'Making PDF…';
      try { await makePdf(id); button.textContent = 'Share PDF to WhatsApp'; if (note) note.textContent = 'PDF ready. Tap Share PDF to WhatsApp.'; }
      catch (error) { button.textContent = label; toast(error.message,true); }
      finally { button.disabled = false; }
      return;
    }
    if (navigator.canShare?.({files:[ready.file]})) {
      if (note) note.textContent = `Choose WhatsApp, then ${ready.guestName || 'the guest'}${phone ? ` (+${phone})` : ''}. Not in the list? Tap Open chat first.`;
      try {
        await navigator.share({files:[ready.file], text:ready.text});
        await markSent(button,note);
        toast('Receipt shared. Check it went to the right chat.');
      } catch (error) { if (error.name!=='AbortError') toast('Sharing didn’t work here. Tap Open chat, then 📎 → Document → the PDF.',true); button.textContent = label; }
      return;
    }
    // Older phones without Share for files: save the PDF and open the chat with the message typed.
    downloadFile(ready.file);
    if (!phone) { toast('PDF saved. This booking has no WhatsApp number, so open the guest’s chat yourself and attach it.',true); await markSent(button,note); return; }
    setTimeout(()=>{ location.href = chatLink(phone, ready.text); },700);
    toast('In the chat, tap 📎 → Document → the receipt PDF → Send.');
    await markSent(button,note);
  });
  if (onPhone) (async()=>{ for (const button of pdfButtons.slice(0,10)) await makePdf(button.dataset.whatsappPdf).catch(()=>{}); })();
  const rulesForm = document.getElementById('membership-rules');
  if (rulesForm) {
    wireAmounts(rulesForm);
    const example = () => { const points = Number(plainAmount(rulesForm.elements.points.value)); rulesForm.querySelector('.points-example').textContent = points ? `A ₦50,000 stay earns ${(points*50).toLocaleString('en-US')} points. A new rate also recounts points members already have.` : ''; };
    rulesForm.addEventListener('input',example);
    example();
  }
  document.getElementById('delete-nin')?.addEventListener('click',async event=>{
    const button = event.currentTarget;
    if (!confirm('Permanently delete this copy of the NIN? They stay a member.')) return;
    button.disabled = true;
    try { await api('member-nin',{account:customer.id}); await finance('NIN copy deleted.'); }
    catch (error) { toast(error.message,true); button.disabled = false; }
  });
  wire('membership-rules',async values=>{ await api('membership-rules',values); await finance('Membership rules saved.'); });
  document.getElementById('customer-search')?.addEventListener('input',event=>{
    const term = event.target.value.trim().toLowerCase();
    let matches = 0;
    for (const row of main.querySelectorAll('[data-customer-email]')) {
      row.hidden = !row.dataset.customerEmail.toLowerCase().includes(term);
      if (!row.hidden) matches++;
    }
    document.getElementById('finance-search-empty').hidden = matches > 0;
  });
}

async function init() {
  const [catalogData,session,media] = await Promise.all([api('rooms'),api('session'),
    (window.early?.media ?? fetch('/media.json')).then(response=>response.ok ? response.json() : {}).catch(()=>({}))]);
  mediaInfo = media;
  ({apartmentTypes,rooms,legacyRooms,today}=catalogData);
  ({user}=session);
  try { if (user && user.role!=='guest') localStorage.setItem('team','1'); else localStorage.removeItem('team'); } catch { /* storage is off */ }
  if (!user) for (const name of Object.keys(window.early ?? {})) api(name).catch(()=>{});   // signed out since: close what page.html asked for
  const accountLink=document.getElementById('account-link');
  if (path==='/stays' || path.startsWith('/apartment/')) document.getElementById('apartments-link')?.setAttribute('aria-current','page');
  const consoleTitles = {'/owner':'Today','/owner/bookings':'Reservations','/owner/housekeeping':'Cleaning','/owner/reports':'Reports','/owner/new-booking':'New booking','/staff/new-booking':'New booking','/owner/log':'Log book','/staff/log':'Log book','/owner/prices':'Prices','/owner/occupancy':'Occupancy','/owner/spending':'Spending','/owner/requests':'Requests','/staff/requests':'Requests','/staff/rooms':'Rooms','/owner/blocked':'Blocked guests','/owner/admins':'Admins','/confirm':'Confirm your email','/owner/finance':'Finances','/owner/invoice':'Invoice maker',
    '/owner/caution-fees':'Caution fees','/owner/rooms':'Rooms','/owner/partners':'Partners','/owner/staff':'Staff','/staff':'Staff portal'};
  const pageTitle = path==='/stays' ? 'Apartments' : consoleTitles[path] ?? (path==='/join' ? 'Become a member' : path==='/signup' ? 'Create an account' : path.startsWith('/account') ? 'My account' : (room => room && !(room.retired && room.unlisted) ? room.name : undefined)(roomFor(path.split('/')[2])));
  if (pageTitle) document.title = pageTitle+' | MA Luxury';
  if(user){document.getElementById('join-link')?.remove();accountLink.textContent=user.role==='guest'?'Account':'Dashboard';accountLink.href=user.role==='guest'?'/account':'/'+user.role;}
  if (path==='/' || path==='/stays') {
    initTracking(!user);
    return catalog();
  }
  if (path==='/account' || path.startsWith('/account/')) return account();
  if (path==='/join') return joinPage();
  if (path==='/signup') return signupPage();
  if (path==='/services') return services();
  if (path==='/staff/activate') return activateStaff();
  if (path==='/forgot') return forgotPassword();
  if (path==='/reset') return resetPassword();
  if (path==='/confirm') return confirmEmailPage();
  if (path==='/owner' || path.startsWith('/owner/') || path==='/staff' || path.startsWith('/staff/')) {
    const role=path.startsWith('/staff') ? 'staff' : 'owner';
    if(!user) return auth(role==='owner'?'Admin dashboard':'Staff portal');
    if (user.role===role) {
      if (path==='/owner/new-booking' || (path==='/staff/new-booking' && isManager())) return newBooking();
      if (path==='/owner/log' || path==='/staff/log') return logBook();
      if (path==='/owner/requests' || (path==='/staff/requests' && isManager())) return requestDesk();
      if (path==='/staff/rooms' && isManager()) return staffRooms();
      if (role==='staff') return staff();
      if (path==='/owner/prices') return priceList();
      if (path==='/owner/occupancy') return occupancyReport();
      if (path==='/owner/spending') return spendingPage();
      if (path==='/owner/blocked') return blockedGuests();
      if (path==='/owner/admins') return adminDirectory();
      if (path==='/owner/partners') return partnerCatalog();
      if (path==='/owner/bookings') return ownerBookings();
      if (path==='/owner/reports') return ownerReports();
      if (path==='/owner/rooms') return ownerRooms();
      if (path==='/owner/staff') return staffDirectory();
      if (path==='/owner/housekeeping') return housekeeping();
      if (path==='/owner/caution-fees') return cautionFees();
      if (path==='/owner/finance') return finance();
      if (path==='/owner/invoice') return invoiceMaker();
      return owner();
    }
    main.innerHTML=`<section class="narrow section"><h1>Access restricted</h1><p>Sign in with an account for this portal.</p>${logout}</section>`;
    return wireLogout();
  }
  const roomId=path.split('/')[2];
  let room=roomFor(roomId);
  if (path.startsWith('/room/')) return services(roomId);  // Older per-apartment QR codes still work.
  if (!room || (room.retired && room.unlisted)) {main.innerHTML='<section class="frame section"><h1>Apartment unavailable</h1><a class="button" href="/stays">Browse apartments</a></section>';return;}
  if (!room.retired && !room.unlisted) initTracking(!user);
  return apartment(room);
}
/* ── Installable app: "Get the app" puts MA Luxury on the home screen ── */
const ua = navigator.userAgent;
const onIOS = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const onMacSafari = !onIOS && /Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/.test(ua);
const onAndroid = /Android/.test(ua);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let installPrompt = null;
function offerInstall() {
  if (installed() || !(installPrompt || onIOS || onMacSafari || onAndroid)) delete document.documentElement.dataset.install;
  else document.documentElement.dataset.install = '';
}
function installHelp() {
  const steps = onIOS
    ? `<li>Tap <strong>Share</strong> <span class="install-glyph">${icon.share}</span> in the browser toolbar.</li><li>Choose <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong>.</li>`
    : onMacSafari
      ? `<li>In the Safari menu bar, choose <strong>File</strong>.</li><li>Choose <strong>Add to Dock</strong>, then <strong>Add</strong>.</li>`
      : `<li>Open the browser menu <strong>⋮</strong>.</li><li>Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>`;
  const dialog = document.createElement('dialog');
  dialog.className = 'install-sheet';
  dialog.setAttribute('aria-labelledby','install-title');
  dialog.innerHTML = `<img src="/icons/icon-192.png" alt="" width="56" height="56">
    <h2 id="install-title">Get the MA Luxury app</h2>
    <p>Open MA Luxury from your ${onMacSafari ? 'Dock' : 'home screen'} like any other app.</p>
    <ol>${steps}</ol>
    ${onIOS ? '<p class="install-note">Opened this from WhatsApp or Instagram? Open the page in Safari first.</p>' : ''}
    <form method="dialog"><button type="submit">Done</button></form>`;
  dialog.addEventListener('close',()=>dialog.remove());
  dialog.addEventListener('click',event=>{ if (event.target===dialog) dialog.close(); });   // tap outside to close
  document.body.append(dialog);
  dialog.showModal();
}
addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; offerInstall(); });
addEventListener('appinstalled', () => { installPrompt = null; offerInstall(); toast('MA Luxury is now on your home screen.'); });
document.addEventListener('click', async event => {
  if (!event.target.closest('[data-get-app]')) return;
  if (!installPrompt) return installHelp();
  const prompt = installPrompt;
  installPrompt = null;
  await prompt.prompt();
  await prompt.userChoice.catch(()=>{});
  offerInstall();
});
offerInstall();
if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(()=>{}));

document.documentElement.dataset.started = '';   // page.html shows its own message if we never get here
init().catch(error=>{
  const offline = !navigator.onLine || error instanceof TypeError;   // fetch() rejects with a TypeError when there is no connection
  main.innerHTML = offline
    ? `<section class="frame section"><h1>You’re offline</h1><p role="alert">Connect to the internet, then try again.</p><button type="button" onclick="location.reload()">Try again</button></section>`
    : `<section class="frame section"><h1>Unable to load this page</h1><p role="alert">${esc(error.message)}</p></section>`;
});
addEventListener('online',()=>{ if (main.querySelector('h1')?.textContent==='You’re offline') location.reload(); });
