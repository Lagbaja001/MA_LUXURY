import {decemberOffer, nightlyRate, quoteStay, rateChanges, ratePeriods} from '/pricing.js';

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
  const result = await fetch('/api/'+path, data === undefined ? {} : {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const body = await result.json();
  if (!result.ok) throw new Error(body.error);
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
/* ── Photos: right size for each screen, cached by fingerprint, tiny blurred preview while loading ──
   /media.json (made by tools/media.py) lists each photo's fingerprint, width, smaller copies and preview. */
let mediaInfo = {};
const mediaUrl = path => mediaInfo[path]?.v ? `${path}?v=${mediaInfo[path].v}` : path;
const sizedUrl = (path, width) => `/previews/${width}/${path.split('/').pop().replace(/\.\w+$/,'.webp')}?v=${mediaInfo[path].v}`;
const srcsetFor = path => {
  const info = mediaInfo[path];
  return info?.sizes?.length ? [...info.sizes.map(width=>`${sizedUrl(path,width)} ${width}w`), `${mediaUrl(path)} ${info.w}w`].join(', ') : '';
};
const smallUrl = path => mediaInfo[path]?.sizes?.length ? sizedUrl(path, mediaInfo[path].sizes[0]) : mediaUrl(path);
const previewStyle = path => mediaInfo[path]?.lqip ? `style="background:#ddd5d0 url(${mediaInfo[path].lqip}) center/cover no-repeat"` : '';
// src, srcset and sizes for an <img>; `prefix` 'data-' defers loading (see wireWalk).
function imageAttrs(path, sizes, {prefix='', preview=true}={}) {
  const srcset = srcsetFor(path);
  return `${prefix}src="${esc(mediaUrl(path))}"${srcset ? ` ${prefix}srcset="${esc(srcset)}" sizes="${sizes}"` : ''}${preview ? ' '+previewStyle(path) : ''} decoding="async"`;
}
function setImage(img, path, sizes) {
  const srcset = srcsetFor(path);
  if (srcset) { img.sizes = sizes; img.srcset = srcset; } else img.removeAttribute('srcset');
  img.src = mediaUrl(path);
}
const cardSizes = '(max-width: 560px) 72vw, (max-width: 1100px) 46vw, 400px';
const photo = (room, attributes = '', sizes = cardSizes) => room?.photo
  ? `<img ${imageAttrs(room.photo,sizes)} referrerpolicy="no-referrer" alt="${room.partner || room.gallery?.length ? esc(room.name)+' interior' : 'Interior from a temporarily assigned property video'}" ${attributes}>`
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
  people: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 010 6.4M18.2 14.8c1.8.7 3 2.4 3.3 5.2"/>'),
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
  ['Operations',[['/owner','Today',icon.today],['/owner/bookings','Reservations',icon.calendar],['/owner/housekeeping','Cleaning',icon.clean],['/owner/reports','Reports',icon.report]]],
  ['Money',[['/owner/finance','Finances',icon.money],['/owner/caution-fees','Caution fees',icon.shield]]],
  ['Property',[['/owner/rooms','Rooms',icon.key],['/owner/partners','Partners',icon.building],['/owner/staff','Staff',icon.people]]]
];
const staffNav = [
  ['Housekeeping',[['#staff-schedule','Schedule',icon.clean],['#file-report','Report an issue',icon.report],['#staff-history','My reports',icon.calendar]]]
];
function appShell({nav, role, title, detail='', actions='', content}) {
  document.body.classList.add('in-app');
  const links = nav.map(([group,items])=>`<div class="nav-group"><p>${group}</p>${items.map(([href,label,glyph])=>
    `<a href="${href}" ${href===path?'aria-current="page"':''}>${glyph}<span>${label}</span></a>`).join('')}</div>`).join('');
  return `<div class="app">
    <aside class="app-sidebar">
      <div class="app-brand"><a class="brand" href="/${role==='Owner'?'owner':'staff'}" aria-label="MA Luxury ${role.toLowerCase()} home"><span class="monogram" aria-hidden="true">MA</span><span class="brand-name">MA Luxury</span></a><span class="app-role">${role}</span></div>
      <nav class="app-nav" aria-label="${role} navigation">${links}</nav>
      <div class="app-account">
        <button type="button" class="app-site app-get" data-get-app aria-label="Get the app" title="Get the app">${icon.download}<span>Get the app</span></button>
        <a class="app-site" href="/" target="_blank" rel="noopener">${icon.site}<span>View website</span></a>
        <form id="logout" class="app-logout"><button type="submit" class="app-site" aria-label="Sign out" title="Sign out">${icon.out}<span>Sign out</span></button><p class="notice" hidden></p></form>
        <div class="app-user"><span class="avatar" aria-hidden="true">${esc((user?.email ?? role)[0].toUpperCase())}</span><span class="app-email" title="${esc(user?.email ?? '')}">${emailHtml(user?.email ?? '')}</span></div>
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
function rotatingPhoto(photos, index, label, priority=false) {
  return `<span class="rotating-frame" data-rotation-index="${index}">
    <img class="rotation-visible" ${imageAttrs(photos[index],heroSizes)} alt="${esc(label)}" ${priority ? 'fetchpriority="high"' : ''}>
    <img alt="">
  </span>`;
}
function wirePhotoRotation(stage, photos, label, step=1) {
  if (!stage || photos.length < 2) return;
  const frames = [...stage.querySelectorAll('[data-rotation-index]')];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let timer;
  let loading = false;
  let generation = 0;

  const paused = () => document.hidden || !stage.isConnected ||
    stage.matches(':hover, :focus-within') || document.querySelector('dialog[open]');
  async function advance() {
    if (loading || paused()) return;
    loading = true;
    const started = generation;
    try {
      const swaps = await Promise.all(frames.map(async frame => {
        const index = (Number(frame.dataset.rotationIndex)+step)%photos.length;
        const previous = frame.querySelector('.rotation-visible');
        const next = frame.querySelector('img:not(.rotation-visible)');
        setImage(next, photos[index], heroSizes);
        await next.decode();
        return {frame,index,previous,next};
      }));
      if (!timer || generation !== started || paused()) return;
      for (const {frame,index,previous,next} of swaps) {
        next.alt = label;
        previous.alt = '';
        next.classList.add('rotation-visible');
        previous.classList.remove('rotation-visible');
        frame.dataset.rotationIndex = index;
        const tile = frame.closest('[data-open-photo]');
        if (tile) {
          tile.dataset.openPhoto = index;
          tile.setAttribute('aria-label',`Open ${label} ${index+1}`);
        }
      }
    } catch {
      // Preserve the current photo if the next one fails to load.
    } finally {
      loading = false;
    }
  }

  function setPlaying(playing) {
    generation++;
    clearInterval(timer);
    timer = playing ? setInterval(advance,12000) : undefined;
  }

  reducedMotion.addEventListener('change',event=>setPlaying(!event.matches));
  setPlaying(!reducedMotion.matches);
}
/* ── Prices: today's price, the old price after a change, and the next change before it happens ── */
const rateDay = iso => dayMonth.format(new Date(iso));
const rateRange = (from,to) => from.slice(0,7)===to.slice(0,7)
  ? `${Number(from.slice(8))}–${rateDay(to)}` : `${rateDay(from)} – ${rateDay(to)}`;
const priceNow = (current, comparison, label='Previous rate') => `${comparison ? `<s class="rate-was"><span class="visually-hidden">${esc(label)} </span>${esc(naira(comparison.rateKobo))}</s> ` : ''}<strong>${comparison ? '<span class="visually-hidden">Current rate </span>' : ''}${esc(naira(current.rateKobo))}</strong> <span>/ night</span>`;
const promoNote = offer => `<small class="rate-note rate-offer">December offer through ${esc(rateDay(offer.lastNight))}</small>`;
function displayRate(room) {
  const {current, previous, next} = rateChanges(room,today);
  const offer = decemberOffer(room,today);
  const comparison = offer?.regular ?? (previous?.rateKobo > current?.rateKobo ? previous : null);
  return {current, comparison, previous, next, offer};
}
const upcomingChip = next => next ? `<span class="rate-chip">${icon.calendar}<span>From ${esc(rateDay(next.from))}</span><strong>${esc(naira(next.rateKobo))}</strong></span>` : '';
function listingRate(room, showNext=true) {
  const {current, comparison, previous, next, offer} = displayRate(room);
  if (!current) return '<div class="listing-rate"><span>Rates on request</span></div>';
  return `<div class="listing-rate">
    <p class="rate-now">${priceNow(current,comparison,offer ? 'Regular December rate from 16 December' : undefined)}</p>
    ${offer ? promoNote(offer) : previous ? `<small class="rate-note">${esc(current.label)} since ${esc(rateDay(previous.since))}</small>` : ''}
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
  const when = (period,i) => i===0 ? `Now – ${rateDay(period.to)}`
    : i===periods.length-1 && period.to!==period.from ? `From ${dateLabel.format(new Date(period.from))}` : rateRange(period.from,period.to);
  return `<section class="rate-calendar" aria-labelledby="rates-heading"><h3 id="rates-heading">Prices by date</h3>
    <ol>${periods.map((period,i)=>`<li${i===0?' data-now':''}>
      <span class="rate-when">${esc(when(period,i))}</span>
      <strong>${esc(naira(period.rateKobo))}</strong>
      <span class="rate-kind">${period.label==='December offer' ? 'December offer' : period.label==='December rate' ? 'Regular December rate' : i===0 ? 'Today’s price' : 'per night'}</span></li>`).join('')}</ol>
    <p class="rate-foot">Prices are per night. A stay across dates is priced night by night.</p></section>`;
}
function stayQuote(room,arrival,departure) {
  const quote = quoteStay(room,arrival,departure);
  if (!quote) return '<p class="muted">Request a quote for these dates.</p>';
  return `<div class="stay-quote">${quote.lines.map(line=>
    `<p><span>${esc(line.label)} · ${nightLabel(line.nights)}</span><span>${esc(naira(line.rateKobo))} / night</span></p>`).join('')}
    <p class="stay-total"><strong>Stay total</strong><strong>${esc(naira(quote.totalKobo))}</strong></p></div>`;
}
function bookedQuote(booking) {
  if (!booking.quoted_kobo) return '';
  const fullStay = booking.priced_through===booking.departure;
  return `<p>${fullStay?'Stay total':'Priced nights through '+dateLabel.format(new Date(booking.priced_through))} <strong>${esc(naira(booking.quoted_kobo))}</strong></p>
    ${fullStay?'':'<p class="muted">Additional nights need a quote.</p>'}`;
}
const listing = (room, eager, heading, order=0) => `<article class="apartment-card" data-reveal style="--d:${order%4}">
  <a class="listing-link" href="/apartment/${room.id}">
    <div class="card-image">${photo(room,eager?'':'loading="lazy"') || '<span class="photo-pending">Photo coming soon</span>'}${priceFlag(room)}</div>
    <div class="listing-caption">
      <${heading}>${esc(room.name)}</${heading}>
      <p>${room.partner ? esc(room.location) : room.capacity ? 'Up to '+guestLabel(room.capacity) : ''}</p>
      ${listingRate(room,false)}
    </div>
  </a>
</article>`;
function catalog() {
  const home = path === '/';
  const featured = roomFor('countryside-max');
  const sourcePhotos = roomPhotos(featured);
  const featuredPhotos = [0,1,2,3,8,7].map(index=>sourcePhotos[index]).filter(Boolean);
  // Wide screens get 2400×1200 landscape crops of the same six photos; phones keep the portrait shots.
  const heroPhotos = featuredPhotos.length===6 && matchMedia('(min-width: 700px)').matches
    ? featuredPhotos.map((_,index)=>`/previews/countryside-max-hero-${index+1}.webp`) : featuredPhotos;
  main.classList.toggle('home',home);
  main.innerHTML = (home ? `<section class="frame home-intro" data-chapter="Arrive" data-time="10:00">
    <div class="home-photos" id="home-photos">
      <div class="hero-cover">${heroPhotos.length>1 ? rotatingPhoto(heroPhotos,0,'Countryside Max interior',true) : photo(featured,'fetchpriority="high"',heroSizes)}</div>
    </div>
    <div class="home-copy">
      <h1 data-reveal="words">${words('Serviced apartments.')}</h1>
      <p data-reveal="blur" style="--d:3">Studios, two-bedroom and three-bedroom stays. Free Wi‑Fi, smart TVs with Netflix and YouTube, air conditioning and 24/7 solar power in every apartment.</p>
      <a class="button" href="/stays">Browse apartments</a>
    </div>
    ${featured ? `<a class="hero-property" href="/apartment/countryside-max"><span class="hero-property-title">Countryside Max<small>Three bedrooms · Up to ${guestLabel(featured.capacity ?? 6)}</small></span>${chevron('right')}</a>` : ''}
  </section>` : '') + renderCatalog(home) + (home ? howSection() + storySection(featured) + readySection() + stayRail() : '');
  if (home) wirePhotoRotation(document.getElementById('home-photos'),heroPhotos,'Countryside Max interior',1);
  wireReveals(main);
  if (home) wireStayScroll();
}

/* ── Scroll story: a stay at MA Luxury, from check-in to checkout ── */
const words = text => `<span class="words">${String(text).split(' ').map((word,i)=>`<span class="word"><span style="--w:${i}">${esc(word)}</span></span>`).join(' ')}</span>`;
const storyRooms = [
  {time:'11:00', label:'Living room', text:'A sectional sofa and a wall-mounted TV.'},
  {time:'13:00', label:'Kitchen', text:'Gas hob, oven and microwave.'},
  {time:'22:00', label:'Bedrooms', text:'Three bedrooms, beds made, towels laid out.'},
  {time:'07:30', label:'Bathrooms', text:'Walk-in showers and lit mirrors.'}
].map((room,index)=>({...room, src:`/previews/countryside-max-tall-${[3,2,1,7][index]}.webp`}));
const bookingSteps = [
  ['Pick your dates','Choose check-in and checkout on the calendar.'],
  ['Add the guest','The staying guest’s name and one ID.'],
  ['Pay to confirm','Full payment confirms your booking.'],
  ['Check in','From 11 a.m. Checkout is by 11 a.m.']
];
const readyChecklist = ['Cleaner assigned','Room cleaned','Condition checked','Marked ready'];
const keyIcon = '<span class="key-card" aria-hidden="true"><span></span></span>';
const checkIcon = svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>','class="check"');

function howSection() {
  return `<section class="how" data-chapter="Booking" data-time="10:40" aria-labelledby="how-heading">
    <div class="frame">
      <div class="section-head"><h2 id="how-heading" data-reveal="words">${words('How booking works.')}</h2>
        <p data-reveal="blur" style="--d:2">Four steps, all on this site.</p></div>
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
      <div class="section-head"><p class="story-kicker" data-reveal>Three bedrooms · Up to ${guestLabel(featured?.capacity ?? 6)}</p>
        <h2 id="story-heading" data-reveal="words">${words('Inside Countryside Max.')}</h2></div>
      <div class="story-body">
        <div class="story-steps">${storyRooms.map((room,i)=>`<article class="story-step" data-step="${i}" data-chapter="${room.label}" data-time="${room.time}">
          <figure class="story-figure"><img ${imageAttrs(room.src,'(max-width: 900px) 100vw, 50vw')} alt="${esc(room.label)} in Countryside Max" loading="lazy"></figure>
          <p class="story-time">${room.time}</p><h3>${room.label}</h3><p>${room.text}</p>
          ${i===storyRooms.length-1 ? '<a class="story-link" href="/apartment/countryside-max">View Countryside Max <span aria-hidden="true">→</span></a>' : ''}
        </article>`).join('')}</div>
        <div class="story-stage" aria-hidden="true">
          ${storyRooms.map((room,i)=>`<img ${imageAttrs(room.src,'(max-width: 900px) 100vw, 50vw')} alt="" loading="lazy" data-stage="${i}">`).join('')}
          <span class="osd osd-top"><span class="rec"></span><span id="osd-time">11:00</span></span>
          <span class="osd osd-name">Countryside Max</span>
          <span class="osd osd-room" id="osd-room">Living room</span>
        </div>
      </div>
    </div>
  </section>`;
}
function readySection() {
  return `<section class="ready" id="ready" data-chapter="Checkout" data-time="14:00" aria-labelledby="ready-heading">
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
  const hours = Array.from({length:29},(_,i)=>(10+i)%24);
  return `<aside class="stay-rail" aria-hidden="true">
    <div class="rail-ruler" id="rail-ruler">${hours.map((hour,i)=>`<span style="top:${i*48}px">${String(hour).padStart(2,'0')}</span>`).join('')}</div>
    <div class="rail-readout"><span class="rail-day" id="rail-day">Day 1</span><span class="rail-time" id="rail-time">10:00</span><span class="rail-chapter" id="rail-chapter">Arrive</span></div>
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
  const heroPhotos = hero.querySelector('.home-photos');
  const how = document.getElementById('how-track');
  const howSteps = [...how.querySelectorAll('.how-step')];
  const story = document.getElementById('story');
  const steps = [...story.querySelectorAll('.story-step')];
  const stage = story.querySelector('.story-stage');
  const stageImages = [...stage.querySelectorAll('img')];
  const figures = steps.map(step=>step.querySelector('.story-figure img'));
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
  const lights = g => `brightness(${(0.32+0.68*g).toFixed(3)}) saturate(${(0.35+0.65*g).toFixed(3)})`;
  const still = reducedMotion();
  let activeStep = -1;

  function update() {
    const vh = innerHeight;
    const marker = vh*0.5;
    // ---- reads ----
    // Story rooms anchor at their middle, where the heading sits, so the clock reads 13:00 as "Kitchen" passes.
    const anchorTops = anchors.map(a=>{ const r = a.el.getBoundingClientRect(); return a.el.dataset.step ? r.top+r.height/2 : r.top; });
    const heroRect = hero.getBoundingClientRect();
    const howRect = how.getBoundingClientRect();
    const stepRects = steps.map(step=>step.getBoundingClientRect());
    const figureRects = figures.map(img=>img.getBoundingClientRect());
    const readyRect = ready.getBoundingClientRect();
    const darkRects = darkSections.map(section=>section.getBoundingClientRect());
    const stageVisible = stage.offsetParent!==null;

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
    ruler.style.transform = `translate3d(0,${(-(minutes-600)/60*48).toFixed(1)}px,0)`;
    rail.classList.toggle('on-dark', darkRects.some(r=>r.top<marker && r.bottom>marker));

    if (!still) {
      const heroProgress = clamp(-heroRect.top/(heroRect.height*0.9));
      heroCopy.style.transform = `translate3d(0,${(-heroProgress*70).toFixed(1)}px,0)`;
      heroCopy.style.opacity = (1-heroProgress*1.25).toFixed(3);
      heroPhotos.style.transform = `translate3d(0,${(heroProgress*heroRect.height*0.18).toFixed(1)}px,0) scale(${(1+heroProgress*0.06).toFixed(4)})`;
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
    if (!still) {
      if (stageVisible) {
        const rect = stepRects[current];
        const g = clamp((marker-rect.top+vh*0.25)/(vh*0.45));
        stageImages[current].style.filter = lights(g);
      } else {
        figureRects.forEach((rect,i)=>{ figures[i].style.filter = lights(clamp((vh*0.92-rect.top)/(vh*0.5))); });
      }
    }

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
function renderCatalog(home) {
  const selected = apartmentTypes.some(type => type.id === params.get('type')) ? params.get('type') : '';
  const tabs = [{id:'',label:'All'},...apartmentTypes];
  const filter = type => `/stays${type ? '?type='+type : ''}`;
  const heading = home ? 'h2' : 'h1';
  const categoryHeading = home ? 'h3' : 'h2';
  const listingHeading = selected ? 'h2' : home ? 'h4' : 'h3';
  const selectedLabel = selected ? typeLabel(selected) : 'Apartments';
  const listed = rooms.filter(room => !room.unlisted);
  const count = type => listed.filter(room => !type || room.type === type).length;
  return `<section id="apartments" class="frame catalog${selected ? ' filtered' : ''}" data-chapter="Apartments" data-time="10:20">
    <div class="catalog-heading"><${heading} data-reveal="words">${words(selectedLabel)}</${heading}>
    <nav class="category-nav" aria-label="Apartment types">${tabs.map(type=>`<a href="${filter(type.id)}" ${selected===type.id?'aria-current="true"':''}>${esc(type.label)}<span class="count">${count(type.id)}</span></a>`).join('')}</nav></div>
    ${apartmentTypes.filter(type => !selected || type.id === selected).map((type,index) => `<section class="apartment-category" ${selected ? `aria-label="${esc(type.label)}"` : `aria-labelledby="category-${type.id}"`}>
      ${selected ? '' : `<${categoryHeading} id="category-${type.id}" data-reveal>${esc(type.label)}</${categoryHeading}>`}
      <div class="apartment-grid">${listed.filter(room => room.type === type.id).map((room,i)=>listing(room,!home && index===0 && i<2,listingHeading,i)).join('')}</div>
    </section>`).join('')}
  </section>`;
}
function signInLink(label='Sign in') { return `<a class="button" href="/account?next=${encodeURIComponent(path)}">${label}</a>`; }
/* ── Apartment walk-through: the room fills the screen and moves forward as you scroll ── */
const scene = (prefix, n, label, text) => ({label, text, wide:`/previews/${prefix}-wide-${n}.webp`, tall:`/previews/${prefix}-tall-${n}.webp`});
const landscapeScene = (file, label, text, portrait) => {
  const photoPath = '/previews/'+file+'.webp';
  return {label,text,wide:photoPath,tall:portrait ?? photoPath};
};
const walkScenes = {
  'countryside-max': [
    scene('countryside-max',3,'Living room'),
    scene('countryside-max',2,'Kitchen','A fitted kitchen with a gas hob, a built-in oven and microwave, and plenty of cupboards.'),
    scene('countryside-max',1,'Bedrooms','Three bedrooms with 5×6 beds, air conditioning and soft lighting.'),
    scene('countryside-max',5,'TV and desk','Each bedroom has a 55-inch smart TV and a desk with an office chair.'),
    landscapeScene('countryside-max-photo-09','Lounge','An open lounge by the stairs, with a swing chair and lounge chairs.','/previews/countryside-max-tall-9.webp'),
    scene('countryside-max',7,'Bathrooms','Marble-tiled bathrooms with lit mirrors.')
  ],
  'derry-max': [
    scene('derry-max',1,'Living room'),
    scene('derry-max',2,'Kitchen','A fitted kitchen along the hallway, with a built-in oven and microwave.'),
    landscapeScene('darien-bedroom-one','Bedrooms','Bedrooms with 5×6 beds, air conditioning and soft lighting.'),
    scene('derry-max',11,'Work desks','Each bedroom has a 55-inch smart TV and a desk with an office chair.'),
    scene('derry-max',13,'Studio','The studio bedroom joins the apartment through a connecting door.'),
    scene('derry-max',12,'Balcony','A quiet balcony with two chairs and a side table.'),
    scene('derry-max',15,'Bathrooms','Marble-tiled bathrooms with glass showers.')
  ],
  'derry': [
    scene('derry-max',1,'Living room'),
    scene('derry-max',2,'Kitchen','A fitted kitchen along the hallway, with a built-in oven and microwave.'),
    landscapeScene('darien-bedroom-one','Bedrooms','Two bedrooms with 5×6 beds, air conditioning and soft lighting.'),
    scene('derry-max',11,'Work desk','A 55-inch smart TV and a desk with an office chair.'),
    scene('derry-max',12,'Balcony','A quiet balcony with two chairs and a side table.'),
    scene('derry-max',15,'Bathroom','A marble-tiled bathroom with a glass shower.')
  ],
  'derry-studio': [
    scene('derry-max',13,'Bedroom'),
    scene('derry-max',14,'TV and desk','A wall-mounted TV over a work desk, and a full-length mirror.'),
    scene('derry-max',15,'Bathroom','A marble-tiled bathroom with a glass shower.')
  ],
  'westmont-max': [
    scene('westmont-max',1,'Living room'),
    scene('westmont-max',2,'Lounge','Leather chairs and a sofa under a lit ceiling.'),
    scene('westmont-max',3,'Kitchen','A fitted kitchen with a marble splashback, a gas hob and a built-in oven.'),
    landscapeScene('westmont-max-photo-04','Bedrooms','Bedrooms with 5×6 beds, armchairs and air conditioning.'),
    scene('westmont-max',6,'Studio','The studio joins the apartment through a connecting door.'),
    scene('westmont-max',8,'Bathrooms','Marble-tiled bathrooms with glass showers and lit mirrors.')
  ],
  'westmont': [
    scene('westmont-max',2,'Living room'),
    scene('westmont-max',1,'Fireplace','A 65-inch smart TV over a fireplace, with a home theatre.'),
    scene('westmont-max',3,'Kitchen','A fitted kitchen with a marble splashback, a gas hob and a built-in oven.'),
    landscapeScene('westmont-max-photo-04','Bedrooms','Two bedrooms with 5×6 beds, armchairs and air conditioning.'),
    scene('westmont-max',5,'Second bedroom','Soft lighting, a rug and blackout curtains.')
  ],
  'westmont-studio': [
    scene('westmont-max',6,'Studio'),
    scene('westmont-max',7,'Kitchenette','A kitchenette with a sink, a gas hob and a microwave, beside a full-length mirror.'),
    scene('westmont-max',8,'Bathroom','A marble-tiled bathroom with a glass shower and a lit mirror.')
  ],
  'streamwood-max': [
    scene('streamwood-max',1,'Living room'),
    scene('streamwood-max',2,'Kitchen','A fitted kitchen with a gas hob, a built-in oven and microwave.'),
    landscapeScene('streamwood-bedroom','Bedrooms','Bedrooms with 5×6 beds, armchairs and air conditioning.'),
    scene('streamwood-max',6,'Studio','The studio joins the apartment through a connecting door.'),
    scene('streamwood-max',5,'Bathrooms','Marble-tiled bathrooms with lit mirrors.')
  ],
  'streamwood': [
    scene('streamwood-max',1,'Living room'),
    scene('streamwood-max',2,'Kitchen','A fitted kitchen with a gas hob, a built-in oven and microwave.'),
    landscapeScene('streamwood-bedroom','Bedrooms','Two bedrooms with 5×6 beds, armchairs and air conditioning.'),
    scene('streamwood-max',4,'Second bedroom','A wall-mounted TV, a desk and warm bedside lights.'),
    scene('streamwood-max',5,'Bathroom','A marble-tiled bathroom with a lit mirror.')
  ],
  'streamwood-studio': [
    scene('streamwood-max',6,'Studio'),
    scene('streamwood-max',7,'TV and desk','A wall-mounted 55-inch smart TV over a work desk.'),
    scene('streamwood-max',8,'Kitchenette','A kitchenette with a sink, a hob and a microwave.'),
    scene('streamwood-max',9,'Bathroom','A marble-tiled bathroom with a glass shower and a lit mirror.')
  ],
  'plydon-hills': [
    scene('plydon-hills',1,'Bedroom'),
    scene('plydon-hills',2,'Bed and TV','A 5×6 bed facing a wall-mounted smart TV.'),
    scene('plydon-hills',3,'TV wall','A 55-inch smart TV with warm accent lighting and a shelf.'),
    scene('plydon-hills',4,'Bathroom','A marble-tiled bathroom with a shower.'),
    landscapeScene('clarendon-hills-outdoor-lounge','Outdoor lounge','An outdoor seating area with views over the neighbourhood.')
  ]
};
const scenesFor = room => walkScenes[room.id] ?? (room.photo ? [{label:'Inside', tall:room.photo}] : []);
// Portrait-only photos fill a wide screen with a soft blurred copy behind the sharp photo.
const walkScene = (scene, index, room) => {
  // The first room loads straight away; the others wait until it has arrived (see wireWalk).
  const prefix = index ? 'data-' : '';
  const main = scene.wide ?? scene.tall;
  // Blurred previews behind the photo: the tall one on phones, the wide one on bigger screens.
  const preview = [mediaInfo[scene.tall]?.lqip && `--preview-tall:url(${mediaInfo[scene.tall].lqip})`, mediaInfo[main]?.lqip && `--preview-wide:url(${mediaInfo[main].lqip})`].filter(Boolean).join(';');
  return `<figure class="walk-scene${scene.wide ? '' : ' ambient'}" data-label="${esc(scene.label)}"${preview ? ` style="${preview}"` : ''}>
  ${scene.wide ? '' : `<img class="walk-fill" ${prefix}src="${esc(smallUrl(scene.tall))}" alt="" aria-hidden="true" decoding="async">`}
  <picture>${scene.wide ? `<source media="(max-width: 899px)" ${prefix}srcset="${esc(srcsetFor(scene.tall) || mediaUrl(scene.tall))}" sizes="100vw">` : ''}<img class="walk-img" ${imageAttrs(main,'100vw',{prefix,preview:false})} alt="${esc(room.name+', '+scene.label.toLowerCase())}" ${index ? '' : 'fetchpriority="high"'}></picture>
</figure>`;
};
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
function wireWalk() {
  const walk = main.querySelector('.walk');
  const scenes = [...walk.querySelectorAll('.walk-scene')];
  const label = document.getElementById('walk-label');
  const count = document.getElementById('walk-count');
  const clamp = value => Math.min(1,Math.max(0,value));
  const still = reducedMotion();
  let frame = 0;
  let active = -1;
  const update = () => {
    frame = 0;
    const rect = walk.getBoundingClientRect();
    const progress = clamp(-rect.top / Math.max(1, rect.height - innerHeight));
    const position = progress * (scenes.length-1);
    scenes.forEach((scene,i) => {
      // Each room fades in over the last part of the one before it.
      scene.style.opacity = i ? clamp((position-(i-1)-.5)/.5) : 1;
      // Push in slowly, like stepping forward into the room.
      if (!still) scene.style.transform = `scale(${1 + .05*(scenes.length>1 ? clamp((position-i+1)/2) : progress)})`;
    });
    const now = Math.round(position);
    if (now!==active && label) {
      active = now;
      label.textContent = scenes[now].dataset.label;
      count.textContent = `${now+1} of ${scenes.length}`;
    }
  };
  const loadRest = () => {
    for (const el of walk.querySelectorAll('[data-src],[data-srcset]')) {
      if (el.dataset.srcset) { el.srcset = el.dataset.srcset; delete el.dataset.srcset; }
      if (el.dataset.src) { el.src = el.dataset.src; delete el.dataset.src; }
    }
  };
  const first = scenes[0]?.querySelector('.walk-img');
  if (!first || first.complete) loadRest();
  else { first.addEventListener('load',loadRest,{once:true}); first.addEventListener('error',loadRest,{once:true}); setTimeout(loadRest,3000); }
  const request = () => { if (!frame) frame = requestAnimationFrame(update); };
  addEventListener('scroll', request, {passive:true});
  addEventListener('resize', request);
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

function availabilitySection() {
  return `<section class="availability" id="dates" aria-labelledby="availability-heading">
    <h2 id="availability-heading">Availability</h2>
    <p id="date-instructions" aria-live="polite">Loading available dates…</p>
    <div id="calendar-body" hidden>
      <div class="calendar-nav"><button type="button" class="icon-button" id="previous-month" aria-label="Previous month">${chevron('left')}</button><button type="button" class="icon-button" id="next-month" aria-label="Next month">${chevron('right')}</button></div>
      <div id="calendar-months" class="calendar-months"></div>
      <div class="calendar-footer"><p><span class="calendar-swatch" aria-hidden="true">12</span> Unavailable</p><button type="button" class="text-button" id="clear-dates" disabled>Clear dates</button></div>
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
    await loadScript('https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const doc = await window.pdfjsLib.getDocument({data:await file.arrayBuffer()}).promise;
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
    await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
    const worker = await window.Tesseract.createWorker('eng');
    try { return ninNumbersIn((await worker.recognize(source.image)).data.text); }
    finally { worker.terminate(); }
  })().catch(()=>[]));
  return ninReads.get(file);
}
function reservationSection(room) {
  if (room.retired) return '<p>This preview apartment has been retired.</p>';
  return `<form id="book" class="form reservation-form">
    <ol class="booking-steps" aria-label="Booking steps"><li aria-current="step">Dates</li><li>Guest and ID</li><li>Review</li></ol>
    <div id="booking-dates" class="booking-step">
      <dl class="reservation-dates"><div><dt>Check-in</dt><dd id="summary-arrival">Select a date</dd><small>From 11 a.m.</small></div>
        <div><dt>Checkout</dt><dd id="summary-departure">Select a date</dd><small>By 11 a.m.</small></div></dl>
      <a class="date-link" id="dates-link" href="#dates">Choose dates</a>
      <p class="muted" id="stay-length" aria-live="polite"></p>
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
      <label>Your WhatsApp number<input name="whatsapp" type="tel" required maxlength="20" autocomplete="tel" inputmode="tel" placeholder="0803 123 4567" aria-describedby="booking-whatsapp-help"></label>
      <p class="muted" id="booking-whatsapp-help">The number you use on WhatsApp. Your payment receipt is sent to this chat.</p>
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
  const initialGuests = Number(params.get('guests'));
  if (Number.isInteger(initialGuests) && initialGuests>=1 && initialGuests<=(room.capacity ?? maximumGuests)) fields.guestCount.value=String(initialGuests);
  let ready = false;
  const booked = value => blocked.some(range=>range.arrival <= value && value < range.departure);
  const freeArrival = value => validDate(value) && value >= start && !booked(value);
  const nights = value => (Date.parse(value)-Date.parse(arrival))/dayMs;
  const freeDeparture = value => validDate(value) && nights(value)>=1 && nights(value)<=90 &&
    !blocked.some(range=>range.arrival<=value && range.departure>arrival);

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
      const selectingEnd = arrival && !departure && iso>arrival;
      const available = selectingEnd ? freeDeparture(iso) : freeArrival(iso);
      const boundary = iso===arrival || iso===departure;
      const inRange = departure && iso>arrival && iso<departure;
      const status = iso===arrival ? ', check-in' : iso===departure ? ', checkout' : available ? ', available' : ', unavailable';
      const edge = departure && arrival!==departure ? iso===arrival ? ' range-start' : iso===departure ? ' range-end' : '' : '';
      return `<button type="button" class="calendar-day${boundary?' boundary'+edge:inRange?' in-range':''}" data-date="${iso}" aria-label="${fullDateLabel.format(date)}${status}" aria-pressed="${Boolean(boundary)}" ${available?'':'disabled'}>${index+1}</button>`;
    }).join('');
    return `<section class="calendar-month" aria-label="${monthLabel.format(value)}">
      <h3>${monthLabel.format(value)}</h3>
      <div class="calendar-grid">${['Mo','Tu','We','Th','Fr','Sa','Su'].map(day=>`<span class="weekday" aria-hidden="true">${day}</span>`).join('')}${'<span aria-hidden="true"></span>'.repeat(first)}${days}</div>
    </section>`;
  }
  function render(focusDate) {
    instructions.textContent = departure ? 'Dates selected. Review your stay before reserving.'
      : arrival ? 'Select checkout. A stay can be up to 90 nights.' : 'Select check-in to start.';
    months.innerHTML = calendarMonth(month)+calendarMonth(shiftMonth(month,1));
    if (focusDate) months.querySelector(`[data-date="${focusDate}"]`)?.focus();
    prev.disabled = month <= monthStart(start);
    clear.disabled = !arrival;
    document.getElementById('summary-arrival').textContent = arrival ? dateLabel.format(new Date(arrival)) : 'Select a date';
    document.getElementById('summary-departure').textContent = departure ? dateLabel.format(new Date(departure)) : 'Select a date';
    const datesLink = document.getElementById('dates-link'); if (datesLink) datesLink.textContent = arrival ? 'Change dates' : 'Choose dates';
    const length = nights(departure);
    document.getElementById('stay-length').textContent = departure ? nightLabel(length) : '';
    document.getElementById('date-quote').innerHTML = departure ? stayQuote(room,arrival,departure) : '';
    submit.disabled = !departure;
  }
  async function refresh() {
    ready = false;
    submit.disabled = true;
    retry.hidden = true;
    instructions.textContent = 'Loading available dates…';
    try {
      const availability = await api('availability?room='+encodeURIComponent(room.id));
      start = availability.today;
      blocked = availability.blocked;
      if (!freeArrival(arrival)) arrival = '';
      if (!arrival || !freeDeparture(departure)) departure = '';
      month = arrival ? monthStart(arrival) : monthStart(start);
      ready = true;
      body.hidden = false;
      render();
    } catch {
      instructions.textContent = 'Available dates could not be loaded.';
      body.hidden = true;
      retry.hidden = false;
    }
  }
  prev.onclick = ()=>{ month = shiftMonth(month,-1); render(); };
  next.onclick = ()=>{ month = shiftMonth(month,1); render(); };
  clear.onclick = ()=>{ arrival = ''; departure = ''; showStage(1); render(); };
  retry.onclick = refresh;
  months.addEventListener('click',event=>{
    const button = event.target.closest('[data-date]');
    if (!ready || !button || button.disabled) return;
    const {date} = button.dataset;
    if (arrival && !departure && date>arrival && freeDeparture(date)) departure = date;
    else if (freeArrival(date)) { arrival = date; departure = ''; }
    message.textContent = '';
    if (stage!==1) showStage(1);
    render(date);
  });
  reservation.addEventListener('submit',async event=>{
    event.preventDefault();
    if (!ready || !departure) return;
    if (!user) {
      const dates = new URLSearchParams({arrival,departure,guests:fields.guestCount.value});
      location.href = '/account?next='+encodeURIComponent(path+'?'+dates+'#reserve');
      return;
    }
    if (user.role !== 'guest') {
      message.setAttribute('data-error','');
      message.textContent = 'Sign in with a guest account to reserve this apartment.';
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
      if (fields.whatsapp.value.replace(/\D/g,'').length<10) {
        message.setAttribute('data-error','');
        message.textContent = 'Enter your WhatsApp number so we can send your receipt, like 0803 123 4567.';
        return;
      }
      document.getElementById('review-arrival').textContent = dateLabel.format(new Date(arrival))+' from 11 a.m.';
      document.getElementById('review-departure').textContent = dateLabel.format(new Date(departure))+' by 11 a.m.';
      document.getElementById('review-stay').textContent = nightLabel(nights(departure))+' · '+guestLabel(Number(fields.guestCount.value));
      document.getElementById('review-guest').textContent = fields.guestName.value.trim()+' · '+documentLabels[fields.idType.value];
      document.getElementById('review-whatsapp').textContent = fields.whatsapp.value.trim();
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
        guestName:fields.guestName.value,idType:fields.idType.value,idNumber:fields.idNumber.value,whatsapp:fields.whatsapp.value,identityDocument})) payload.set(key,value);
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
  const facts = [typeLabel(room.type), room.capacity && 'Up to '+guestLabel(room.capacity), room.location].filter(Boolean).map(esc).join(' · ');
  const book = label => bookable ? `<a class="button big" href="#dates">${label}</a>` : '';
  const mediaButtons = (photos.length>1 ? `<button type="button" class="glass" data-open-photo="0">${gridIcon}<span>All ${photos.length} photos</span></button>` : '')
    + (room.video ? `<button type="button" class="glass" data-open-tour>${playIcon}<span>Video</span></button>` : '');
  main.innerHTML = `<section class="walk" style="--steps:${Math.max(1,scenes.length)}" aria-label="Look around ${esc(room.name)}">
    <div class="walk-stage">
      ${scenes.map((scene,i)=>walkScene(scene,i,room)).join('')}
      <div class="walk-hud">
        ${scenes.length>1 ? `<p class="walk-where"><span id="walk-label">${esc(scenes[0].label)}</span><span id="walk-count">1 of ${scenes.length}</span></p>` : ''}
        ${mediaButtons ? `<div class="walk-media">${mediaButtons}</div>` : ''}
      </div>
    </div>
    <div class="walk-track">
      <div class="walk-step"><article class="walk-card walk-intro" id="walk-intro">
        <a class="back" href="/stays">All apartments</a>
        <p class="walk-kicker">${facts}</p>
        <h1>${esc(room.name)}</h1>
        ${room.operator ? `<p class="listing-operator">Hosted by ${esc(room.operator)}</p>` : ''}
        ${bookable ? listingRate(room) : '<p>This preview apartment has been retired.</p>'}
        ${bookable ? `<div class="walk-actions">${book('Book now')}</div>` : ''}
        ${scenes.length>1 ? '<p class="walk-hint">Scroll down to look around</p>' : ''}
      </article></div>
      ${scenes.slice(1).map((scene,i)=>`<div class="walk-step"><article class="walk-card"${i===scenes.length-2 ? ' id="walk-last"' : ''}>
        <p class="walk-kicker">${i+2} of ${scenes.length}</p><h2>${esc(scene.label)}</h2><p>${esc(scene.text ?? '')}</p>
        ${i===scenes.length-2 && bookable ? `<div class="walk-actions">${book('Book this apartment')}</div>` : ''}
      </article></div>`).join('')}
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
  if (scenes.length) wireWalk();
  wireMediaDialogs(room);
  wireBookBar();
  if (bookable) return wireAvailability(room);
}
function apartmentFacts(room) {
  const facts = [
    room.bedrooms!==undefined && ['Bedrooms', room.bedrooms ? String(room.bedrooms) : 'Studio'],
    room.capacity && ['Guests', 'Up to '+room.capacity],
    ['Check-in', 'From 11 a.m.'],
    ['Checkout', 'By 11 a.m.']
  ].filter(Boolean);
  return `<dl class="apartment-facts">${facts.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>${amenityList(room)}${featureList(room)}`;
}
const amenityInfo = {
  wifi: ['Free Wi‑Fi', 'Internet throughout the apartment', svg('<path d="M2.5 9a14 14 0 0 1 19 0M5.5 12.5a9.5 9.5 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19.2" r=".9" fill="currentColor"/>')],
  tv: ['Smart TV', 'Wall-mounted, with streaming apps', svg('<rect x="2.5" y="4.5" width="19" height="12.5" rx="2"/><path d="M8.5 20.5h7M12 17v3.5"/>')],
  netflix: ['Netflix', 'Films and shows on the TV', svg('<path d="M7.5 3.5v17M16.5 3.5v17M7.5 3.5l9 17"/>')],
  youtube: ['YouTube', 'Videos and music on the TV', svg('<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9.2v5.6l4.8-2.8z"/>')],
  'youtube-premium': ['YouTube Premium', 'Videos and music, no ads', svg('<rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9.2v5.6l4.8-2.8z"/>')],
  ac: ['Air conditioning', '1.5 HP unit in every room', svg('<rect x="2.5" y="4.5" width="19" height="8" rx="2"/><path d="M6 9.5h12M8 15.5c0 1.5-1 2-1 3.5M12 15.5v4M16 15.5c0 1.5 1 2 1 3.5"/>')],
  power: ['24/7 power', 'Solar and inverter backup, day and night', svg('<path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z"/>')]
};
function featureList(room) {
  const groups = Object.entries(room.features ?? {});
  if (!groups.length) return '';
  return `<section class="room-features" aria-labelledby="features-heading"><h3 id="features-heading">In the apartment</h3><div>${groups.map(([group, items]) =>
    `<div><h4>${esc(group)}</h4><ul>${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></div>`).join('')}</div></section>`;
}
function amenityList(room) {
  const items = (room.amenities ?? []).filter(key => amenityInfo[key]);
  if (!items.length) return '';
  return `<section class="amenities" aria-labelledby="amenities-heading"><h3 id="amenities-heading">What’s included</h3><ul>${items.map(key => {
    const [name, detail, glyph] = amenityInfo[key];
    return `<li>${glyph}<span><strong>${name}</strong><small>${detail}</small></span></li>`;
  }).join('')}</ul></section>`;
}
function panelRate(room, compact=false) {
  if (room.retired) return '';
  const {current, comparison, next, offer} = displayRate(room);
  if (!current) return '';
  return `<div class="panel-rate"><p>${priceNow(current,comparison,offer ? 'Regular December rate from 16 December' : undefined)}</p>${compact ? '' : offer ? promoNote(offer) : upcomingChip(next)}</div>`;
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
function auth(signup=false, title='Your guest account') {
  const portal = path === '/owner' || path.startsWith('/owner/') || path === '/staff';
  const heading = portal ? title : signup ? 'Create an account' : 'Sign in';
  const featured = !portal ? roomFor('countryside-max') : null;
  if (portal) document.body.classList.add('in-app');
  main.innerHTML = `<section class="frame auth-layout${portal?' portal-auth':''}">
    <div class="auth-content">
      ${portal ? '<span class="portal-mark"><span class="monogram" aria-hidden="true">MA</span><span class="brand-name">MA Luxury</span></span>' : ''}
      <h1>${heading}</h1>${portal ? '<p class="portal-sub">Sign in to continue.</p>' : ''}
      <div class="panel auth-panel">
        ${path==='/staff' && params.has('activated') ? '<p class="notice" role="status">Account activated. Sign in with your new password.</p>' : ''}
        ${form('auth',input('Email address','email','email','autocomplete="email"')+input('Password','password','password',`minlength="12" maxlength="128" autocomplete="${signup?'new-password':'current-password'}"`),signup?'Create account':'Sign in')}
        ${!signup && path!=='/owner' && !path.startsWith('/owner/') ? `<a class="forgot-link" href="/forgot${path==='/staff'?'?from=staff':''}">Forgot password?</a>` : ''}
        ${portal?'':`<div class="auth-alternate"><span>${signup?'Already have an account?':'New to MA Luxury?'}</span><button type="button" id="switch-auth" class="text-button">${signup?'Sign in':'Create an account'}</button></div>`}
      </div>
    </div>
    ${portal ? '<a class="portal-back" href="/">Back to website</a>' : ''}
    ${featured?.photo ? `<figure class="auth-photo">${photo(featured,'fetchpriority="high"','(max-width: 900px) 100vw, 560px')}<figcaption>Countryside Max</figcaption></figure>` : ''}
  </section>`;
  document.getElementById('switch-auth')?.addEventListener('click',()=>auth(!signup,title));
  wire('auth', async data => {
    const result = await api(signup?'signup':'login',data);
    const next = params.get('next');
    const destination = next?.startsWith('/') ? new URL(next,location.origin) : null;
    if (destination?.origin === location.origin && /^\/((room|apartment)\/[a-z0-9-]+|services)$/.test(destination.pathname)) location.href=destination.href;
    else if (portal) location.reload();
    else location.href=result.user.role==='guest'?'/stays':'/'+result.user.role;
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
const statusLabel = b => b.expired_at ? 'Expired · unpaid' : bookingLabels[b.status];
const feeLabels = {held:'Held',refund_due:'Refund approved',withheld:'Withheld',refunded:'Refunded'};
const naira = amount => new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN',minimumFractionDigits:amount%100?2:0,maximumFractionDigits:2}).format(amount/100);
const bookingReference = id => 'MA-'+id.replaceAll('-','').slice(0,12).toUpperCase();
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
    b.feeStatus && ['Caution fee', naira(b.amount_kobo)+' · '+feeLabels[b.feeStatus]]
  ].filter(Boolean);
  return `<article class="stay-card">
    <a class="stay-photo" href="/apartment/${esc(b.room)}" tabindex="-1" aria-hidden="true">${photo(room,'loading="lazy"') || ''}</a>
    <div class="stay-body">
      <div class="stay-top"><span class="booking-status" data-status="${esc(b.status)}">${esc(statusLabel(b))}</span><small>${esc(bookingReference(b.id))}</small></div>
      <h3><a href="/apartment/${esc(b.room)}">${esc(name)}</a></h3>
      <dl class="stay-dates">
        <div><dt>Check-in</dt><dd>${shortDate.format(new Date(b.arrival))}</dd><small>From 11 a.m.</small></div>
        <span class="stay-nights" aria-hidden="true">${nightLabel(nights)}</span>
        <div><dt>Checkout</dt><dd>${shortDate.format(new Date(b.departure))}</dd><small>By 11 a.m.</small></div>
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
const amountDue = b => (b.status==='pending' || extensionHeld(b)) && b.quoted_kobo && b.departure>today
  ? Math.max(0, b.quoted_kobo - (b.net_kobo ?? b.paid_kobo ?? 0)) : 0;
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
function pastStays(list) {
  return `<ul class="list past-list">${list.map(b=>`<li><a href="/apartment/${esc(b.room)}"><strong>${esc(b.roomName ?? roomName(b.room))}</strong></a>
    <span>${stayRange(b)}</span><span class="booking-status" data-status="${esc(b.status)}">${esc(statusLabel(b))}</span>
    ${b.feeStatus ? `<small>Caution fee ${esc(naira(b.amount_kobo))} · ${esc(feeLabels[b.feeStatus])}${b.feeReason?' · '+esc(b.feeReason):''}</small>` : ''}</li>`).join('')}</ul>`;
}
let paymentConfirmed = false;
async function account() {
  if (!user) return auth();
  if (user.role !== 'guest') {location.replace('/'+user.role);return;}
  const [data,spend] = await Promise.all([api('dashboard'),api('my-spend')]);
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
      paymentBanner = result.paid
        ? '<div class="banner" role="status">'+icon.check+'<div><strong>Payment received</strong><p>Thank you. We’ve recorded your payment and will confirm your booking shortly.</p></div></div>'
        : '<div class="banner" role="status">'+icon.check+'<div><strong>We’re waiting for your payment to arrive</strong><p>Bank transfers can take a few minutes. Your booking confirms automatically once the money arrives, so you can close this page.</p></div></div>';
    } catch (error) {
      paymentBanner = `<div class="banner" role="status"><div><strong>We couldn’t check your payment yet</strong><p>${esc(error.message)} If you paid, your booking will confirm automatically.</p></div></div>`;
    }
  }
  main.innerHTML = `<section class="frame guest-page">
    <div class="guest-head"><div><h1>My stays</h1><p class="guest-email">${emailHtml(user.email)}</p></div>${form('logout','','Sign out')}</div>
    ${paymentConfirmed ? '<div class="banner" role="status">'+icon.check+'<div><strong>Payment received. Your booking is confirmed.</strong><p>Thank you. You’ll find the details below.</p></div></div>' : paymentBanner}
    ${request ? `<div class="banner" role="status">${icon.check}<div><strong>Booking request received</strong><p>Reference ${esc(bookingReference(request.id))}. ${request.status==='pending' && request.hold_until ? `Your dates are held until ${esc(holdLabel(request.hold_until))}. Pay below before then to confirm.` : 'Full payment confirms your booking.'}</p></div></div>` : ''}
    ${statStrip([['Total spent',naira(spend.summary.net_kobo)],['Completed stays',spend.summary.completed],['Loyalty tier',spend.summary.tier]])}
    <section class="guest-section" aria-labelledby="current-heading"><h2 id="current-heading">Upcoming</h2>
      ${current.length ? `<div class="stay-cards">${current.map(stayCard).join('')}</div>`
        : `<div class="guest-empty"><p>No upcoming stays.</p><a class="button" href="/stays">Browse apartments</a></div>`}</section>
    ${past.length ? `<section class="guest-section" aria-labelledby="past-heading"><h2 id="past-heading">Past and cancelled</h2>${pastStays(past)}</section>` : ''}
    <section class="guest-section" aria-labelledby="reports-heading"><h2 id="reports-heading">My reports</h2>
      ${data.reports.length ? reports(data.reports) : '<p class="muted">Scan the QR code in your apartment to report an issue during your stay.</p>'}</section>
  </section>`;
  wireLogout();
  wirePayButtons();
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
      <section class="panel svc-card"><h2>Sign in to continue</h2>
        <p class="svc-sub">Guests, use the account you booked with. Staff, use your work account.</p>
        ${form('svc-auth',input('Email address','email','email','autocomplete="email" inputmode="email" autocapitalize="off"')+input('Password','password','password','minlength="12" maxlength="128" autocomplete="current-password"'),'Sign in')}
        <a class="forgot-link" href="/forgot?from=services">Forgot password?</a>
        <ul class="svc-roles">
          <li>${icon.key}<div><strong>Guests</strong><span>Extend your stay or report an issue in your apartment.</span></div></li>
          <li>${icon.clean}<div><strong>Staff</strong><span>Cleaning schedule, clock in and out, and damage reports.</span></div></li>
        </ul>
      </section>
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
  const extension = await api('extend?id='+encodeURIComponent(stay.id)).catch(()=>null);
  const firstCheckout = addDays(stay.departure,1);
  const extendFields = extension?.maxDeparture
    ? form('extend',input('New checkout','departure','date',`min="${esc(firstCheckout)}" max="${esc(extension.maxDeparture)}" value="${esc(firstCheckout)}"`)+
      '<p class="extend-quote" aria-live="polite"></p>','Continue to payment')
    : extension ? '<p class="panel-note">This stay can’t be extended. Your current checkout date still applies.</p>'
      : '<p class="panel-note">We couldn’t check availability. <button type="button" class="outline small" id="retry-extension">Try again</button></p>';
  main.innerHTML = `${servicesBar()}<section class="frame room-page">${serviceHero(room,'Room services',name,room?.type ? typeLabel(room.type) : '')}
    ${active.length>1 ? `<div class="segmented room-switch" role="group" aria-label="Your apartments">${active.map(b=>`<button type="button" data-stay="${esc(b.id)}" aria-pressed="${b.id===stay.id}">${esc(b.roomName ?? roomName(b.room))}</button>`).join('')}</div>` : ''}
    <div class="room-stay"><div><span>Your stay</span><strong>${esc(dayMonth.format(new Date(stay.arrival)))} – ${esc(dayMonth.format(new Date(stay.departure)))}</strong><small>${plural(nightsBetween(stay.arrival,stay.departure),'night')}</small></div><div><span>Checkout</span><strong>${esc(shortDate.format(new Date(stay.departure)))}</strong><small>By 11 a.m.</small></div></div>
    ${amountDue(stay) ? `<section class="panel extension-due">${panelHead('Pay for your extra nights')}${extensionNote(stay)}${payButton(stay)}</section>` : ''}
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
    const quote = room && quoteStay(room, stay.departure, extendForm.departure.value);
    extendForm.querySelector('.extend-quote').textContent = quote ? `${plural(nightsBetween(stay.departure, extendForm.departure.value),'extra night')} · ${naira(quote.totalKobo)}` : '';
  };
  if (extendForm) {
    extendForm.departure.addEventListener('input', showQuote);
    showQuote();
  }
  document.getElementById('retry-extension')?.addEventListener('click',()=>services(preferRoom));
  wire('extend', async (values, status) => {
    const result = await api('extend',{...values,id:stay.id,room:stay.room});
    if (result.due < 10000) return services(preferRoom,'Checkout updated.');
    status.textContent = 'Opening secure payment…';
    try { location.href = (await api('pay',{booking:stay.id})).url; }
    catch (error) { await services(preferRoom); toast(error.message, true); }
  });
  wire('report', async values => { await api('reports',{...values,room:stay.room}); await services(preferRoom,'Report sent to management.'); });
  toast(feedback);
}
function turnoverStatus(task) {
  if (task.outcome==='ready') return 'Ready';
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

async function staff(feedback='') {
  const [data,schedule] = await Promise.all([api('dashboard'),api('cleaning')]);
  today = schedule.today;
  const upcoming = schedule.assignments.filter(shift=>shift.status==='in_progress' || (shift.status==='scheduled' && shift.work_date>=schedule.today));
  const history = schedule.assignments.filter(shift=>!upcoming.includes(shift)).reverse();
  const now = upcoming.filter(shift=>shift.status==='in_progress' || shift.work_date===schedule.today);
  const later = upcoming.filter(shift=>!now.includes(shift));
  main.innerHTML = appShell({nav:staffNav, role:'Staff', title:'Cleaning schedule', detail:esc(fullDateLabel.format(new Date(schedule.today)))+' · Lagos time', content:`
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
  const report = document.getElementById('staff-report');
  report.elements.room.onchange = ()=>{
    if (report.elements.room.value==='property-surroundings') report.elements.category.value='Environment';
  };
  wire('staff-report',async values=>{ await api('reports',values); await staff('Report sent to management.'); });
}

async function housekeeping(feedback='') {
  const [schedule,directory] = await Promise.all([api('cleaning'),api('staff-directory')]);
  today = schedule.today;
  const selected = schedule.turnovers.find(task=>task.booking===params.get('turnover') && !task.assignment);
  const queue = schedule.turnovers.length ? `<ul class="list turnover-list">${schedule.turnovers.map(task=>`<li>
    <div class="reservation-row"><strong>${esc(task.roomName ?? roomName(task.room))}</strong><span class="booking-status" data-status="pending">${turnoverStatus(task)}</span></div>
    <p>Checkout ${dateLabel.format(new Date(task.departure))} · ${esc(bookingReference(task.booking))}</p>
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
const ownedRooms = partnerRooms => [...rooms.filter(room=>!room.partner),...partnerRooms];

async function loadOwnerBookings() {
  const data = await api('dashboard');
  const guests = new Map();
  for (const guest of data.additionalGuests) {
    if (!guests.has(guest.booking)) guests.set(guest.booking,[]);
    guests.get(guest.booking).push(guest);
  }
  const all = data.bookings.map(booking=>({...booking,additionalGuests:guests.get(booking.id) ?? []}));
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
function ownerMore(b) {
  if (b.status==='blocked') return '';
  const facts = [
    ['Reference', bookingReference(b.id)],
    ['Booked by', b.email],
    b.guest_name && ['Staying guest', b.guest_name+(b.booked_for==='someone_else' ? ' (booked for them)' : '')],
    b.quoted_kobo && ['Priced', b.priced_through===b.departure ? naira(b.quoted_kobo)+' for the full stay' : naira(b.quoted_kobo)+' through '+dateLabel.format(new Date(b.priced_through))]
  ].filter(Boolean);
  const cancel = ['pending','confirmed'].includes(b.status)
    ? `<button type="button" class="outline small danger" data-booking-id="${esc(b.id)}" data-booking-action="cancel">Cancel booking</button>` : '';
  return `<dl class="row-facts">${facts.map(([label,value])=>`<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    ${identityControls(b)}${cancel ? `<div class="row-danger">${cancel}</div>` : ''}`;
}
function bookingRow(b, groups='') {
  const name = b.roomName ?? roomName(b.room);
  const block = b.status==='blocked';
  const more = ownerMore(b);
  const search = [name,b.email,b.guest_name,bookingReference(b.id),b.reason].filter(Boolean).join(' ').toLowerCase();
  return `<li class="row" data-groups="${groups}" data-search="${esc(search)}">
    <div class="row-main"><strong>${esc(name)}</strong><span class="row-sub">${block ? esc(b.reason) : esc(b.guest_name ?? b.email)}</span></div>
    <div class="row-dates"><span>${stayRange(b)}</span><small>${nightLabel(nightsBetween(b.arrival,b.departure))}${b.guest_count?' · '+guestLabel(b.guest_count):''}</small></div>
    <div class="row-amount">${b.quoted_kobo ? `<span>${esc(naira(b.quoted_kobo))}</span><small>${b.priced_through===b.departure?'Stay total':'Partly priced'}</small>` : (block ? '' : '<small>No quote</small>')}</div>
    <div class="row-status"><span class="booking-status" data-status="${esc(b.status)}">${esc(statusLabel(b))}</span>${b.status==='pending' && b.hold_until ? `<small>Held until ${esc(holdLabel(b.hold_until))}</small>` : ''}</div>
    <div class="row-actions">${ownerPrimary(b)}${more ? `<button type="button" class="icon-button row-toggle" aria-expanded="false" aria-label="Details for ${esc(name)}, ${esc(stayRange(b))}">${icon.down}</button>` : ''}</div>
    ${more ? `<div class="row-more" hidden>${more}</div>` : ''}
  </li>`;
}
const rowsHead = cols => `<div class="rows-head" aria-hidden="true">${cols.map(c=>`<span>${c}</span>`).join('')}</div>`;
function bookingRows(list, empty, groupsFor, head=['Apartment and guest','Dates','Amount','Status','']) {
  if (!list.length) return emptyState(empty);
  return `<div class="rows-wrap">${rowsHead(head)}
    <ul class="rows">${list.map(b=>bookingRow(b,groupsFor?.(b) ?? '')).join('')}</ul></div>`;
}
function wireBookingActions(root, refresh) {
  let busy = false;
  root.addEventListener('click',async event=>{
    const toggle = event.target.closest('.row-toggle');
    if (toggle) {
      const panel = toggle.closest('.row').querySelector('.row-more');
      const open = toggle.getAttribute('aria-expanded')!=='true';
      toggle.setAttribute('aria-expanded',String(open));
      panel.hidden = !open;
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
    if (bookingAction==='cancel' && !confirm('Cancel this booking and release its dates?')) return;
    if (bookingAction==='remove-block' && !confirm('Remove this repair block and release its dates?')) return;
    busy = true;
    button.disabled = true;
    try {
      const result = await api('booking-action',{id:bookingId,action:bookingAction});
      await refresh(bookingAction==='remove-block' ? 'Repair block removed.' : 'Booking updated · '+bookingLabels[result.status]);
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
  function apply() {
    const term = search?.value.trim().toLowerCase() ?? '';
    let shown = 0;
    for (const row of rows) {
      row.hidden = !(row.dataset.groups.split(' ').includes(current) && (!term || row.dataset.search.includes(term)));
      if (!row.hidden) shown++;
    }
    for (const tab of tabs) tab.setAttribute('aria-pressed',String(tab.dataset.filter===current));
    const empty = document.getElementById(emptyId);
    if (empty) empty.hidden = shown>0;
    root.querySelector('.rows-head')?.toggleAttribute('hidden',shown===0);
    const url = new URL(location.href);
    url.searchParams.set('view',current);
    if (term) url.searchParams.set('q',term); else url.searchParams.delete('q');
    history.replaceState(null,'',url);
  }
  for (const tab of tabs) tab.addEventListener('click',()=>{ current = tab.dataset.filter; apply(); });
  search?.addEventListener('input',apply);
  apply();
}
const filterTabs = (tabs, counts) => `<div class="segmented" role="group" aria-label="Filter">${tabs.map(([key,label])=>
  `<button type="button" data-filter="${key}" aria-pressed="false">${label}<span class="count">${counts[key] ?? 0}</span></button>`).join('')}</div>`;
const searchBox = (placeholder, value='') => `<label class="search">${icon.search}<span class="visually-hidden">Search</span><input type="search" data-search-input placeholder="${placeholder}" value="${esc(value)}"></label>`;

function occupancyChart(all, roomList, days=14) {
  const dates = Array.from({length:days},(_,i)=>addDays(today,i));
  const end = addDays(today,days);
  const live = all.filter(b=>['pending','confirmed','checked_in','blocked'].includes(b.status) && b.departure>today && b.arrival<end);
  const weekday = new Intl.DateTimeFormat('en-GB',{weekday:'narrow',timeZone:'UTC'});
  const cellClass = d => { const dow = new Date(d).getUTCDay(); return `tape-cell${dow===0||dow===6?' weekend':''}${d===today?' today':''}`; };
  const dayCells = dates.map((d,i)=>`<span class="${cellClass(d)}" style="grid-column:${2+2*i}/span 2"></span>`).join('');
  const rowsHtml = roomList.map(room=>{
    const bars = live.filter(b=>b.room===room.id).map(b=>{
      const a = nightsBetween(today,b.arrival), d = nightsBetween(today,b.departure);
      const from = a<0 ? 2 : 3+2*a, to = d>=days ? 2+2*days : 3+2*d;
      const label = b.status==='blocked' ? 'Repair' : (b.guest_name ?? b.email ?? '').split(/[\s@]/)[0];
      const title = `${b.status==='blocked' ? 'Repair block' : (b.guest_name ?? b.email)} · ${stayRange(b)} · ${bookingLabels[b.status]}`;
      const href = b.status==='blocked' ? '/owner/rooms' : '/owner/bookings?view=all&q='+encodeURIComponent(bookingReference(b.id).toLowerCase());
      return `<a class="tape-bar${a<0?' cut':''}" data-status="${esc(b.status)}" style="grid-column:${from}/${to}" href="${href}" title="${esc(title)}"><span>${esc(label)}</span></a>`;
    }).join('');
    return `<div class="tape-row"><span class="tape-room" title="${esc(room.name)}"><span>${esc(room.name)}</span></span>${dayCells}${bars}</div>`;
  }).join('');
  return `<div class="tape-scroll" tabindex="0" role="region" aria-label="Occupancy for the next ${days} days"><div class="tape" style="--cols:repeat(${days*2},minmax(0,1fr))">
    <div class="tape-row tape-dates" aria-hidden="true"><span class="tape-room"></span>${dates.map((d,i)=>{
      const date = new Date(d);
      return `<span class="${cellClass(d)}" style="grid-column:${2+2*i}/span 2"><small>${weekday.format(date)}</small>${date.getUTCDate()}</span>`;
    }).join('')}</div>${rowsHtml}</div></div>`;
}
const tapeLegend = `<div class="legend"><span data-status="confirmed">Confirmed</span><span data-status="pending">Awaiting payment</span><span data-status="blocked">Repair</span></div>`;

async function owner(feedback='') {
  const [data, cleaning, fees] = await Promise.all([loadOwnerBookings(), api('cleaning').catch(()=>null), api('caution-fees').catch(()=>null)]);
  const roomList = ownedRooms(data.partnerRooms);
  const live = data.stays.filter(b=>isConfirmedStay(b) || b.status==='checked_out');
  const tonight = data.stays.filter(b=>isConfirmedStay(b) && b.arrival<=today && b.departure>today);
  const pending = data.stays.filter(b=>b.status==='pending');
  const toCheckIn = data.stays.filter(b=>b.status==='confirmed' && b.arrival<=today && b.departure>today);
  const toCheckOut = data.stays.filter(b=>b.status==='checked_in' && b.departure<=today);
  const unassigned = cleaning?.turnovers.filter(task=>!task.assignment) ?? [];
  const feeDecisions = fees?.fees.filter(f=>(f.feeStatus==='held' && ['checked_out','cancelled'].includes(f.status)) || f.feeStatus==='refund_due') ?? [];
  const openReports = data.reports.filter(r=>r.status==='Open');
  const attention = [
    [pending.length, plural(pending.length,'booking')+' awaiting payment', '/owner/bookings?view=pending'],
    [toCheckIn.length, plural(toCheckIn.length,'guest')+' to check in', '#moves'],
    [toCheckOut.length, plural(toCheckOut.length,'guest')+' to check out', '#moves'],
    [unassigned.length, plural(unassigned.length,'checkout clean')+' to assign', '/owner/housekeeping'],
    [feeDecisions.length, plural(feeDecisions.length,'caution fee')+' to settle', '/owner/caution-fees'],
    [openReports.length, plural(openReports.length,'open report'), '/owner/reports']
  ].filter(([count])=>count>0);
  main.innerHTML = ownerShell('Today',`
    ${statStrip([
      ['Occupied tonight',`${tonight.length} of ${roomList.length}`],
      ['Arrivals today',live.filter(b=>b.arrival===today).length],
      ['Departures today',live.filter(b=>b.departure===today).length],
      ['Awaiting payment',pending.length]
    ])}
    <div class="today-grid">
      <section class="panel attention" aria-labelledby="attention-heading">${panelHead('<span id="attention-heading">Needs attention</span>')}
        ${attention.length ? `<ul class="attention-list">${attention.map(([count,text,href])=>`<li><a href="${href}"><span class="attention-count">${count}</span><span>${esc(text.replace(/^\d+ /,''))}</span>${icon.arrow}</a></li>`).join('')}</ul>`
          : emptyState('Nothing needs your attention.')}
      </section>
      <section class="panel" id="moves">${panelHead('Arrivals and departures',`<label class="date-pick"><span class="visually-hidden">Date</span><input id="operations-date" type="date" value="${esc(today)}"></label>`)}
        <div id="operations-lists"></div>
      </section>
    </div>
    <section class="panel">${panelHead('Next 14 days',tapeLegend)}${occupancyChart(data.all,roomList)}</section>`,
    {detail:esc(fullDateLabel.format(new Date(today)))});
  wireLogout();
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
  toast(feedback);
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
const workbookResult = {ready:'Ready to publish',conflict:'Conflict',past:'Past stay','already added':'Already imported'};
const workbookDates = (arrival,departure) => `${dateLabel.format(new Date(arrival))} to ${dateLabel.format(new Date(departure))}`;

function renderWorkbookPreview(data) {
  const {bookings,readiness,issues,missingDays} = data;
  const count = status => bookings.filter(stay=>stay.result===status).length;
  const ready = count('ready');
  const conflicts = count('conflict');
  return `<h3>Import preview</h3>
    <p class="muted">${plural(ready,'booking')} ready to publish · ${plural(conflicts,'conflict')} · ${count('already added')} already imported · ${plural(count('past'),'past booking')}</p>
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
    ${ready ? `<p class="muted">Publishing adds the ready bookings only. Existing bookings and calendar blocks stay in place.</p>
      <button type="button" id="publish-workbook">Publish ${plural(ready,'booking')}</button>` : ''}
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
        await ownerBookings(`${plural(result.published,'booking')} published to the guest calendar.`);
      } catch (error) {
        notice.setAttribute('data-error','');
        notice.textContent = error.message;
        button.disabled = false;
        for (const field of uploadForm.elements) field.disabled = false;
      }
    });
  });
}

async function ownerBookings(feedback='') {
  const data = await loadOwnerBookings();
  const tabs = [['all','All'],['pending','Awaiting payment'],['upcoming','Upcoming'],['in-house','In house'],['past','Checked out'],['cancelled','Cancelled']];
  const groupOf = b => ({pending:'pending',confirmed:'upcoming',checked_in:'in-house',checked_out:'past',cancelled:'cancelled'})[b.status];
  const counts = {all:data.stays.length};
  for (const b of data.stays) counts[groupOf(b)] = (counts[groupOf(b)] ?? 0)+1;
  const tests = data.stays.filter(b => b.room==='test-apartment');
  main.innerHTML = ownerShell('Reservations',`
    ${workbookImportPanel()}
    ${tests.length ? `<section class="panel test-records"><p><strong>Test apartment</strong> ${plural(tests.length,'test booking')} with their payments and receipts.</p>
      <button type="button" class="outline small" id="clear-tests">Clear test records</button></section>` : ''}
    <section class="panel filtered-panel">
      <div class="toolbar">${filterTabs(tabs,counts)}${searchBox('Guest, email or reference',params.get('q') ?? '')}</div>
      ${bookingRows(data.stays,'No reservations yet. New bookings appear here.',b=>'all '+groupOf(b))}
      <p class="filter-empty" id="bookings-empty" hidden>No reservations match.</p>
    </section>`,{detail:plural(data.stays.length,'reservation')});
  wireLogout();
  wireFilter(main.querySelector('.filtered-panel'),params.get('view') ?? 'all','bookings-empty');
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
  const data = await loadOwnerBookings();
  main.innerHTML = ownerShell('Rooms',`
    <div class="split">
      <section class="panel">${panelHead('Block dates for repairs')}
        <p class="panel-note">Blocked dates can’t be booked until the block is removed.</p>
        ${form('repair-block',`<label>Apartment<select name="room" required>${options(data.partnerRooms)}</select></label><div class="fields">${input('Block from','arrival','date',`min="${today}"`)}${input('Reopens on','departure','date',`min="${today}"`)}</div><label>Reason<textarea name="reason" maxlength="300" required placeholder="e.g. Replacing the kitchen tap"></textarea></label>`,'Block dates')}
      </section>
      <section class="panel" id="owner-qr">${panelHead('Room services QR code')}
        <p class="panel-note">One code for every apartment. Guests who scan it see the apartment they booked; staff see their schedule and can report an issue in any apartment.</p>
        <div id="qr-card" class="qr-card"><img src="/api/qr" alt="Room services QR code"><div><h3>Room services</h3><p><a href="https://www.maluxuryapartments.com/services">www.maluxuryapartments.com/services</a></p>
          <div class="qr-actions"><a class="outline button small" href="/api/qr" download="ma-luxury-room-services.svg">Download</a><button type="button" class="outline small" id="print">Print</button></div></div></div>
      </section>
    </div>
    <section class="panel">${panelHead('Repair blocks',`<span class="panel-count">${data.blocks.length}</span>`)}${bookingRows(data.blocks,'No repair blocks.',null,['Apartment and reason','Dates','','Status',''])}</section>`);
  wireLogout();
  wireBookingActions(main.querySelector('.app-main'),ownerRooms);
  wire('repair-block',async values=>{ await api('repair-blocks',values); await ownerRooms('Repair dates blocked.'); });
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
  if (account.status==='active') return ['confirmed','Active','Can sign in and see their schedule'];
  if (account.expires<=Date.now()) return ['cancelled','Invitation expired','Send a new invitation so they can set up their account'];
  return ['pending','Invited','Waiting for them to set a password · link expires '+inviteExpiry.format(new Date(account.expires))];
}
async function staffDirectory(invitation, feedback='') {
  const {staff:accounts, roles} = await api('staff-directory');
  const roleOptions = selected => Object.entries(roles).map(([id,label])=>`<option value="${esc(id)}" ${id===selected?'selected':''}>${esc(label)}</option>`).join('');
  const active = accounts.filter(account=>account.status==='active').length;
  main.innerHTML = ownerShell('Staff',`
    <div class="split staff-page"><section class="panel">${panelHead('Invite a staff member')}
      <p class="muted">We’ll email them a link to choose their own password. The link works for 48 hours.</p>
      ${form('staff-invite',input('Staff member’s email','email','email','autocomplete="off" autocapitalize="off" spellcheck="false" inputmode="email" maxlength="254" placeholder="name@example.com"')
        +`<label>Role<select name="role" required><option value="">Choose a role</option>${roleOptions('')}</select></label>`,'Send invitation')}
      ${invitation ? `<div class="invitation-result" data-emailed="${invitation.emailed?'yes':'no'}">
        <p class="invitation-title">${icon.check}<span>${invitation.emailed
          ? `Invitation emailed to <strong>${esc(invitation.email)}</strong>`
          : `Invitation ready for <strong>${esc(invitation.email)}</strong>`}${roles[invitation.role] ? ` as ${esc(roles[invitation.role])}` : ''}</span></p>
        <p class="muted">${invitation.emailed
          ? 'Ask them to check their inbox (and spam folder). You can also send the link yourself, for example on WhatsApp.'
          : 'We couldn’t email it, so copy the link and send it to them yourself, for example on WhatsApp.'}
          It expires ${esc(inviteExpiry.format(new Date(invitation.expires)))}.</p>
        <button id="copy-staff-invite" type="button" class="outline" data-link="${esc(invitation.link)}">Copy invitation link</button>
      </div>` : ''}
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
            ${account.status==='active' ? '' : `<button type="button" class="outline small" data-staff-resend="${esc(account.email)}">${account.expires<=Date.now()?'Send new invitation':'Resend'}</button>`}
            <button type="button" class="outline small danger" data-staff-remove="${esc(account.id)}" data-email="${esc(account.email)}">Remove</button>
          </div></li>`;}).join('')}</ul>`
        : emptyState('No staff yet. Invite your first staff member and they’ll get an email to set up their account.')}
      <p class="muted staff-foot">${active ? `Staff sign in at <strong>maluxuryapartments.com/staff</strong>. Forgotten passwords can be reset from that page.` : 'Once a staff member sets their password, you can assign them cleanings.'}</p>
    </section></div>`,{detail:'Invite staff, give each a role, see who has joined and remove access.'});
  wireLogout();
  toast(feedback);
  wire('staff-invite',async values=>staffDirectory(await api('staff-invite',values)));
  document.getElementById('copy-staff-invite')?.addEventListener('click',async event=>{
    const link = event.currentTarget.dataset.link;
    try { await navigator.clipboard.writeText(link); toast('Invitation link copied. Paste it into WhatsApp or a text message.'); }
    catch { prompt('Copy this invitation link:', link); }
  });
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
  const email = invitation.get('email') ?? '';
  if (token) history.replaceState(null,'','/staff/activate');   // keep the invitation out of history
  document.title = 'Set up your staff account | MA Luxury';
  document.body.classList.add('in-app');
  main.innerHTML = `<section class="frame auth-layout portal-auth"><div class="auth-content"><span class="portal-mark"><span class="monogram" aria-hidden="true">MA</span><span class="brand-name">MA Luxury</span></span>
    <h1>${token ? 'Welcome to the team' : 'Set up your staff account'}</h1>
    <p class="portal-sub">${token ? 'Choose a password to see your cleaning schedule. Use at least 12 characters — a short sentence is easy to remember.' : 'This page opens from the invitation email MA Luxury sent you.'}</p><div class="panel auth-panel">
    ${token ? form('activate-staff',
      `<label>Email<input name="email" type="email" value="${esc(email)}" readonly class="readonly-field"></label>`+
      input('New password','password','password','minlength="12" maxlength="128" autocomplete="new-password"')+
      input('Type it again','confirm','password','minlength="12" maxlength="128" autocomplete="new-password"'),
      'Activate my account') : '<p class="muted">Invitation links expire after 48 hours. If yours has expired, ask MA Luxury to send a new one.</p><a class="button outline" href="/staff">Go to staff sign-in</a>'}
  </div></div></section>`;
  wire('activate-staff',async ({email,password,confirm})=>{
    if (password !== confirm) throw new Error('The two passwords don’t match. Type them again.');
    await api('staff-activate',{email,password,token});
    location.replace('/staff');
  });
}

/* ── Forgotten password: email a one-time link, then choose a new password ── */
const signInPages = {staff:'/staff', services:'/services'};
function forgotPassword() {
  const back = signInPages[params.get('from')] ?? '/account';
  document.title = 'Reset your password | MA Luxury';
  main.innerHTML = `<section class="frame auth-layout portal-auth reset-page"><div class="auth-content">
    <h1>Reset your password</h1>
    <p class="portal-sub">Type the email you sign in with. We’ll email you a link to choose a new password.</p>
    <div class="panel auth-panel" id="forgot-panel">
      ${form('forgot',input('Email address','email','email','autocomplete="email" inputmode="email" autocapitalize="off"'),'Email me a reset link')}
      <div class="auth-alternate"><span>Remembered it?</span><a href="${back}">Sign in</a></div>
    </div></div></section>`;
  wire('forgot', async values => {
    await api('password-forgot',values);
    document.getElementById('forgot-panel').innerHTML = `<div class="reset-sent" role="status">
      <h2>Check your email</h2>
      <p>If <strong>${esc(values.email)}</strong> has an MA Luxury account, we’ve sent it a link to choose a new password. The link works for 1 hour.</p>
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
    location.replace(user.role==='staff' ? '/staff' : '/account');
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
  const {fees} = await api('caution-fees');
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
      <div class="toolbar">${filterTabs([['settle','To settle'],['collect','To collect'],['held','Held'],['closed','Closed']],counts)}${searchBox('Apartment, email or reference')}</div>
      ${fees.length ? `<div class="rows-wrap">${rowsHead(['Apartment and guest','Stay','Deposit','Status',''])}<ul class="rows">${fees.map(f=>{
        const [group,label,status,actionLabel] = stage(f);
        const name = f.roomName ?? roomName(f.room);
        const form = feeActions(f);
        const button = form ? `<button type="button" class="${actionLabel?'':'outline '}small row-toggle" aria-expanded="false">${actionLabel || 'Record deposit'}</button>` : '';
        return `<li class="row" data-groups="${group}" data-search="${esc([name,f.email,bookingReference(f.id)].join(' ').toLowerCase())}">
          <div class="row-main"><strong>${esc(name)}</strong><span class="row-sub">${esc(f.email)}</span></div>
          <div class="row-dates"><span>${stayRange(f)}</span><small>${esc(bookingLabels[f.status])}</small></div>
          <div class="row-amount">${f.amount_kobo ? `<span>${esc(naira(f.amount_kobo))}</span>` : '<small>—</small>'}</div>
          <div class="row-status"><span class="booking-status" data-status="${status}">${esc(label)}</span></div>
          <div class="row-actions">${button}</div>
          ${form || f.feeReason || f.refund_reference || f.turnover ? `<div class="row-more" ${form?'hidden':''}>
            <dl class="row-facts"><div><dt>Reference</dt><dd>${esc(bookingReference(f.id))}</dd></div>
              ${f.turnover ? `<div><dt>Checkout cleaning</dt><dd>${esc(turnoverStatus(f))}</dd></div>` : ''}
              ${f.damageDetails ? `<div><dt>Damage</dt><dd>${esc(f.damageDetails)} · ${esc(f.damageStatus)}</dd></div>` : ''}
              ${f.feeReason ? `<div><dt>Reason withheld</dt><dd>${esc(f.feeReason)}</dd></div>` : ''}
              ${f.refund_reference ? `<div><dt>Refund reference</dt><dd>${esc(f.refund_reference)}</dd></div>` : ''}</dl>
            ${form}</div>` : ''}
        </li>`;
      }).join('')}</ul></div>` : emptyState('Confirmed stays will appear here.')}
      <p class="filter-empty" id="fees-empty" hidden>Nothing here.</p>
    </section>`,{detail:'Record each deposit when it’s collected. After checkout, refund it or record why it was withheld.'});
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
const tierBadge = tier => `<span class="loyalty-tier" data-tier="${esc(tier)}">${esc(tier)}</span>`;

function dayTable(rows) {
  if (!rows.length) return '<p class="muted">No stay payments or refunds in this period.</p>';
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Stay payments by day"><table class="finance-table">
    <thead><tr><th scope="col">Transaction date</th><th scope="col">Paid</th><th scope="col">Refunded</th><th scope="col">Net spend</th></tr></thead>
    <tbody>${rows.map(row=>`<tr><th scope="row">${dateLabel.format(new Date(row.paid_on))}</th><td data-label="Paid">${esc(naira(row.paid_kobo))}</td><td data-label="Refunded">${esc(naira(row.refunded_kobo))}</td><td data-label="Net">${esc(naira(row.net_kobo))}</td></tr>`).join('')}</tbody>
  </table></div>`;
}
function loyaltyForm(rules) {
  return form('loyalty-rules',`<p class="muted">Bronze is the starting tier. Silver and Gold each require both completed stays and the minimum net stay spend.</p>
    <fieldset><legend>Silver</legend><div class="fields">
      ${input('Completed stays','silverStays','number',`min="1" max="99999" value="${rules.silver_stays}"`)}
      ${input('Minimum spend (₦)','silverSpend','text',`inputmode="decimal" value="${rules.silver_kobo/100}"`)}
    </div></fieldset><fieldset><legend>Gold</legend><div class="fields">
      ${input('Completed stays','goldStays','number',`min="1" max="99999" value="${rules.gold_stays}"`)}
      ${input('Minimum spend (₦)','goldSpend','text',`inputmode="decimal" value="${rules.gold_kobo/100}"`)}
    </div></fieldset>`,'Save tier rules');
}
function customerDirectory(customers,start,end) {
  if (!customers.length) return '<p class="muted">Customer accounts will appear here.</p>';
  return `<label class="search finance-search">${icon.search}<span class="visually-hidden">Find a customer</span><input type="search" id="customer-search" placeholder="Search by email"></label>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Customer spending"><table class="finance-table">
      <thead><tr><th scope="col">Customer</th><th scope="col">Net spend</th><th scope="col">Completed stays</th><th scope="col">Nights stayed</th><th scope="col">Tier</th></tr></thead>
      <tbody>${customers.map(customer=>`<tr data-customer-email="${esc(customer.email)}"><th scope="row"><a href="${esc(financeLink({customer:customer.id,from:start,to:end}))}">${esc(customer.email)}</a></th>
        <td data-label="Net spend">${esc(naira(customer.net_kobo))}</td><td data-label="Stays">${customer.completed}</td><td data-label="Nights">${customer.nights}</td><td data-label="Tier">${tierBadge(customer.tier)}</td></tr>`).join('')}</tbody>
    </table></div><p id="finance-search-empty" class="muted" hidden>No customers match this email.</p>`;
}
function stayHistory(bookings) {
  if (!bookings.length) return '<p class="muted">This customer has no bookings yet.</p>';
  return `<ul class="list">${bookings.map(booking=>{
    const nights = (Date.parse(booking.departure)-Date.parse(booking.arrival))/86400000;
    const complete = booking.status==='checked_out';
    return `<li><div class="reservation-row"><strong>${esc(booking.roomName ?? roomName(booking.room))}</strong><span class="booking-status">${esc(bookingLabels[booking.status])}</span></div>
      <p>${dateLabel.format(new Date(booking.arrival))} to ${dateLabel.format(new Date(booking.departure))} · ${nights} ${nights===1?'night':'nights'}</p>
      ${bookedQuote(booking)}
      <p>${esc(naira(booking.net_kobo))} net spend · ${esc(bookingReference(booking.id))}</p>
      ${complete ? `<details class="stay-nights"><summary>View nights stayed</summary><ul>${Array.from({length:nights},(_,i)=>
        `<li>${fullDateLabel.format(new Date(Date.parse(booking.arrival)+i*86400000))}</li>`).join('')}</ul></details>` : ''}
    </li>`;
  }).join('')}</ul>`;
}
function transactionForm(bookings) {
  if (!bookings.length) return '<p class="muted">A booking is required to record a payment or refund.</p>';
  return form('stay-transaction',`<label>Booking<select name="booking" required>${bookings.map(booking=>`<option value="${esc(booking.id)}" data-status="${esc(booking.status)}" data-balance="${booking.priced_through===booking.departure ? Math.max(0,booking.quoted_kobo-booking.net_kobo) : ''}" ${params.get('booking')===booking.id?'selected':''}>${esc(booking.roomName ?? roomName(booking.room))} · ${esc(bookingReference(booking.id))}</option>`).join('')}</select></label>
    <div class="fields"><label>Transaction type<select name="kind"><option value="payment">Payment received</option><option value="refund">Refund sent</option></select></label>
    ${input('Amount (₦)','amount','text','inputmode="decimal" placeholder="50000.00"')}</div>
    <label id="payment-method-field">Paid by<select name="method" required><option value="bank_transfer">Bank transfer</option><option value="pos">POS</option><option value="card">Card</option><option value="cash">Cash</option></select></label>
    <div class="fields">${input('Transaction date','paidOn','date',`max="${today}" value="${today}"`)}
    ${input('Transaction reference','reference','text','maxlength="120"')}</div>
    <p class="muted" id="booking-balance" hidden></p>
    <label id="confirm-paid-field" class="payment-checkbox" hidden><input type="checkbox" name="completePayment" value="yes" disabled> This payment settles the booking in full and confirms the stay.</label>
    <p class="muted receipt-hint" id="receipt-hint">The guest is emailed a receipt for every payment.</p>`,'Record transaction');
}
const paymentMethodLabels = {bank_transfer:'Bank transfer', pos:'POS', card:'Card', cash:'Cash', online:'Paid online'};
function receiptPanel() {
  return `<section class="panel receipt-panel">${panelHead('Guest receipts')}
    <p class="muted">Every payment — online or recorded here — emails the guest a receipt. Send it on WhatsApp as a PDF from “Receipts to send on WhatsApp” above, or from the guest’s payments. Send yourself a sample to see the email: a two-bedroom apartment for 3 nights.</p>
    ${form('receipt-sample',`${input('Send to (separate addresses with commas)','email','text','inputmode="email" autocapitalize="off" spellcheck="false" placeholder="you@example.com" maxlength="400"')}
      <label><span>Guest name <span class="muted">(optional)</span></span><input name="name" maxlength="80" placeholder="Sample Guest"></label>`,'Send sample receipt')}
  </section>`;
}
function customerLedger(transactions,bookings) {
  if (!transactions.length) return '<p class="muted">No transactions in this period.</p>';
  return `<ul class="list">${transactions.map(item=>{
    const booking = bookings.find(b=>b.id===item.booking);
    const payment = item.kind==='payment';
    return `<li><div class="reservation-row"><strong>${payment?'Payment received':'Refund sent'}</strong><strong>${esc(naira(item.amount_kobo))}</strong></div>
      <p>${dateLabel.format(new Date(item.paid_on))} · ${esc(booking?.roomName ?? roomName(booking?.room))}${payment && paymentMethodLabels[item.method] ? ' · '+paymentMethodLabels[item.method] : ''}</p><small>${esc(item.reference)}</small>
      ${payment ? `<div class="receipt-row"><small>${item.receipt_sent ? `${icon.check} Receipt emailed ${dateLabel.format(new Date(item.receipt_sent))}` : 'No receipt sent yet'}</small>
        <button type="button" class="outline small" data-receipt="${esc(item.id)}">${item.receipt_sent ? 'Send again' : 'Email receipt'}</button></div>
      ${whatsappRow(item)}` : ''}</li>`;
  }).join('')}</ul>`;
}
// Receipts go to guests on WhatsApp as a PDF of the emailed receipt, from MA Luxury's own WhatsApp: the first tap
// makes the PDF, the second opens Share (choose WhatsApp, then the guest). Two taps because phones only open
// Share straight from a tap, not after the PDF has been made.
function whatsappRow(item) {
  const status = item.whatsapp_sent ? `${icon.check} Sent on WhatsApp ${dateLabel.format(new Date(item.whatsapp_sent))}`
    : item.whatsapp ? `Not sent on WhatsApp yet · +${esc(item.whatsapp)}` : 'Not sent on WhatsApp yet · no number on this booking';
  return `<div class="receipt-row"><small>${status}</small>
    <span class="receipt-buttons">${item.whatsapp ? `<button type="button" class="text-button small" data-whatsapp-chat="${esc(item.id)}" data-phone="${esc(item.whatsapp)}" hidden>Open chat</button>` : ''}
    <button type="button" class="outline small" data-whatsapp-pdf="${esc(item.id)}" data-phone="${esc(item.whatsapp ?? '')}">${item.whatsapp_sent ? 'Send PDF again' : 'Send PDF on WhatsApp'}</button></span></div>`;
}
const loadScript = src => new Promise((resolve,reject)=>{
  if (document.querySelector(`script[src="${src}"]`)) return resolve();
  const script = Object.assign(document.createElement('script'),{src,onload:resolve,onerror:()=>reject(Error('The PDF maker didn’t load. Check your connection and try again.'))});
  document.head.appendChild(script);
});
// The emailed receipt, drawn exactly as guests see it, as a one-page PDF.
async function receiptPdf(transaction) {
  await Promise.all([loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'),
    loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js')]);
  const {html, number, whatsapp, guestName, room, arrival, departure} = await api('receipt-document?transaction='+encodeURIComponent(transaction));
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
    return {file:new File([pdf.output('blob')],`MA Luxury receipt ${number}.pdf`,{type:'application/pdf'}),whatsapp,
      guestName, text:receiptMessage(guestName, room, arrival, departure)};
  } finally { frame.remove(); }
}
// The message that goes with the PDF in the guest's chat.
function receiptMessage(guestName, room, arrival, departure) {
  const first = String(guestName ?? '').trim().split(/\s+/)[0];
  const day = iso => shortDate.format(new Date(iso));
  return `Hi${first ? ' '+first : ''}, here’s your receipt for your stay at ${room} (${day(arrival)} – ${day(departure)}). Thank you for booking with M.A Luxury Apartments.`;
}
function downloadFile(file) {
  const link = Object.assign(document.createElement('a'),{href:URL.createObjectURL(file),download:file.name});
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
function whatsappQueue(items) {
  if (!items?.length) return '';
  return `<section class="panel">${panelHead('Receipts to send on WhatsApp')}
    <p class="muted">Payments from the last 7 days. On your phone, Send PDF on WhatsApp loads the receipt PDF and a thank-you message: choose WhatsApp, then the guest, then Send. On a computer, WhatsApp Web opens on the guest’s chat with the message typed; drag in the downloaded PDF.</p>
    <ul class="list">${items.map(item=>`<li><div class="reservation-row"><strong>${esc(item.guest_name || item.email)}</strong><strong>${esc(naira(item.amount_kobo))}</strong></div>
      <p>${dateLabel.format(new Date(item.paid_on))}${paymentMethodLabels[item.method] ? ' · '+paymentMethodLabels[item.method] : ''}</p>
      ${whatsappRow(item)}</li>`).join('')}</ul></section>`;
}

async function finance(feedback='') {
  const query = new URLSearchParams();
  for (const field of ['customer','from','to']) if (params.has(field)) query.set(field,params.get(field));
  const data = await api('finance?'+query);
  const {customers,customer,rules,days,bookings:stays,transactions,start,end} = data;
  const total = customers.reduce((sum,row)=>sum+row.net_kobo,0);
  const periodNet = days.reduce((sum,row)=>sum+row.net_kobo,0);
  const metrics = customer
    ? [['All-time net spend',naira(customer.net_kobo)],['Completed stays',customer.completed],['Nights stayed',customer.nights],['Loyalty tier',customer.tier]]
    : [['All-time net stay spend',naira(total)],['Net spend in period',naira(periodNet)],['Guest accounts',customers.length]];
  main.innerHTML = ownerShell(customer?esc(customer.email):'Finances',`
    ${customer ? `<a class="back" href="${esc(financeLink({from:start,to:end}))}">All customers</a>` : ''}
    ${financeMetrics(metrics)}
    ${customer ? `<div class="dashboard-grid finance-columns"><section class="panel">${panelHead('Stay history')}${stayHistory(stays)}</section>
      <section class="panel">${panelHead('Record a stay payment or refund')}<p class="muted">Enter transactions that have already taken place.</p>${transactionForm(stays)}</section></div>`
      : `${whatsappQueue(data.toWhatsapp)}<section class="panel">${panelHead('Customer spending')}<p class="muted">Ranked by recorded stay payments less refunds. Caution fees are tracked separately.</p>${customerDirectory(customers,start,end)}</section>`}
    <section class="panel finance-period">${panelHead('Spending by day')}
      ${form('finance-period',`<div class="fields">${input('From','from','date',`max="${today}" value="${start}"`)}
        ${input('To','to','date',`max="${today}" value="${end}"`)}</div>`,'Apply dates')}
      ${dayTable(days)}</section>
    ${customer ? `<section class="panel">${panelHead('Transactions in this period')}${customerLedger(transactions,stays)}</section>`
      : `<section class="panel">${panelHead('Loyalty rules')}${loyaltyForm(rules)}</section>${receiptPanel()}`}`,{detail:customer?'Customer finances':'Stay payments, refunds and loyalty tiers.'});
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
  wire('loyalty-rules',async values=>{
    await api('loyalty-rules',values);
    await finance('Loyalty rules updated.');
  });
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
    fetch('/media.json').then(response=>response.ok ? response.json() : {}).catch(()=>({}))]);
  mediaInfo = media;
  ({apartmentTypes,rooms,legacyRooms,today}=catalogData);
  ({user}=session);
  const accountLink=document.getElementById('account-link');
  if (path==='/stays' || path.startsWith('/apartment/')) document.getElementById('apartments-link')?.setAttribute('aria-current','page');
  const consoleTitles = {'/owner':'Today','/owner/bookings':'Reservations','/owner/housekeeping':'Cleaning','/owner/reports':'Reports','/owner/finance':'Finances',
    '/owner/caution-fees':'Caution fees','/owner/rooms':'Rooms','/owner/partners':'Partners','/owner/staff':'Staff','/staff':'Staff portal'};
  const pageTitle = path==='/stays' ? 'Apartments' : consoleTitles[path] ?? (path==='/account' ? 'My stays' : roomFor(path.split('/')[2])?.name);
  if (pageTitle) document.title = pageTitle+' | MA Luxury';
  if(user){accountLink.textContent=user.role==='guest'?'My stays':'Dashboard';accountLink.href=user.role==='guest'?'/account':'/'+user.role;}
  if (path==='/' || path==='/stays') return catalog();
  if (path==='/account') return account();
  if (path==='/services') return services();
  if (path==='/staff/activate') return activateStaff();
  if (path==='/forgot') return forgotPassword();
  if (path==='/reset') return resetPassword();
  if (path==='/owner' || path.startsWith('/owner/') || path==='/staff') {
    const role=path==='/staff' ? 'staff' : 'owner';
    if(!user) return auth(false,role==='owner'?'Owner dashboard':'Staff portal');
    if (user.role===role) {
      if (role==='staff') return staff();
      if (path==='/owner/partners') return partnerCatalog();
      if (path==='/owner/bookings') return ownerBookings();
      if (path==='/owner/reports') return ownerReports();
      if (path==='/owner/rooms') return ownerRooms();
      if (path==='/owner/staff') return staffDirectory();
      if (path==='/owner/housekeeping') return housekeeping();
      if (path==='/owner/caution-fees') return cautionFees();
      if (path==='/owner/finance') return finance();
      return owner();
    }
    main.innerHTML=`<section class="narrow section"><h1>Access restricted</h1><p>Sign in with an account for this portal.</p>${logout}</section>`;
    return wireLogout();
  }
  const roomId=path.split('/')[2];
  let room=roomFor(roomId);
  if (path.startsWith('/room/')) return services(roomId);  // Older per-apartment QR codes still work.
  if (!room) {main.innerHTML='<section class="frame section"><h1>Apartment unavailable</h1><a class="button" href="/stays">Browse apartments</a></section>';return;}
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

init().catch(error=>{
  const offline = !navigator.onLine || error instanceof TypeError;   // fetch() rejects with a TypeError when there is no connection
  main.innerHTML = offline
    ? `<section class="frame section"><h1>You’re offline</h1><p role="alert">Connect to the internet, then try again.</p><button type="button" onclick="location.reload()">Try again</button></section>`
    : `<section class="frame section"><h1>Unable to load this page</h1><p role="alert">${esc(error.message)}</p></section>`;
});
addEventListener('online',()=>{ if (main.querySelector('h1')?.textContent==='You’re offline') location.reload(); });
