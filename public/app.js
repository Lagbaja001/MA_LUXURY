import {nightlyRate, quoteStay} from '/pricing.js';

const main = document.querySelector('main');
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
const options = (partnerRooms=[]) => [...rooms.filter(room=>!room.partner),...partnerRooms].map(r => `<option value="${r.id}">${esc(r.name)} · ${esc(typeLabel(r.type))}</option>`).join('');
const photo = (room, attributes = '') => room?.photo
  ? `<img src="${esc(room.photo)}" referrerpolicy="no-referrer" alt="${room.partner || room.gallery?.length ? esc(room.name)+' interior' : 'Interior from a temporarily assigned property video'}" ${attributes}>`
  : '';
const roomPhotos = room => [room.photo,...(room.gallery ?? [])].filter(Boolean);
function rotatingPhoto(photos, index, label, priority=false) {
  return `<span class="rotating-frame" data-rotation-index="${index}">
    <img class="rotation-visible" src="${esc(photos[index])}" alt="${esc(label)}" ${priority ? 'fetchpriority="high"' : ''}>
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
        next.src = photos[index];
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
function listingRate(room) {
  const current = nightlyRate(room,today);
  const december = today<'2026-12-01' && nightlyRate(room,'2026-12-01');
  return `<div class="listing-rate">${current ? `<strong>${esc(naira(current.rateKobo))}</strong> <span>/ night</span>` : '<span>Rates on request</span>'}
    ${december ? `<small>Dec 1–31: ${esc(naira(december.rateKobo))} / night</small>` : ''}</div>`;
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
const listing = (room, eager, heading) => `<article class="apartment-card">
  <a class="listing-link" href="/apartment/${room.id}">
    <div class="card-image">${photo(room,eager?'':'loading="lazy"') || '<span class="photo-pending">Photo coming soon</span>'}</div>
    <div class="listing-caption">
      <${heading}>${esc(room.name)}</${heading}>
      <p>${room.partner ? esc(room.location) : room.capacity ? 'Up to '+guestLabel(room.capacity) : ''}</p>
      ${listingRate(room)}
      <span class="listing-action">View apartment</span>
    </div>
  </a>
</article>`;
function catalog() {
  const home = path === '/';
  const featured = roomFor('countryside-max');
  const sourcePhotos = roomPhotos(featured);
  const featuredPhotos = [0,1,2,8,15,11].map(index=>sourcePhotos[index]).filter(Boolean);
  main.classList.toggle('home',home);
  main.innerHTML = (home ? `<section class="frame home-intro">
    <div class="home-copy">
      <h1>Serviced<br>apartments.</h1>
      <p>Explore studios, two-bedroom and three-bedroom stays.</p>
      <a class="button" href="/stays">Find an apartment</a>
    </div>
    <div class="home-photos" id="home-photos">
      <div class="hero-cover">${featuredPhotos.length>1 ? rotatingPhoto(featuredPhotos,0,'Countryside Max interior',true) : photo(featured,'fetchpriority="high"')}</div>
      ${featuredPhotos.length>1 ? `<div class="hero-secondary">${rotatingPhoto(featuredPhotos,1,'Countryside Max interior')}</div><a class="hero-property" href="/apartment/countryside-max"><span class="hero-property-title">Countryside Max<small>Three bedrooms</small></span><span class="hero-property-action">View apartment</span></a>` : ''}
    </div>
  </section>` : '') + renderCatalog(home);
  if (home) wirePhotoRotation(document.getElementById('home-photos'),featuredPhotos,'Countryside Max interior',2);
}
function renderCatalog(home) {
  const selected = apartmentTypes.some(type => type.id === params.get('type')) ? params.get('type') : '';
  const tabs = [{id:'',label:'All'},...apartmentTypes];
  const filter = type => `/stays${type ? '?type='+type : ''}`;
  const heading = home ? 'h2' : 'h1';
  const categoryHeading = home ? 'h3' : 'h2';
  const listingHeading = selected ? 'h2' : home ? 'h4' : 'h3';
  const selectedLabel = selected ? typeLabel(selected) : 'Apartments';
  return `<section id="apartments" class="frame catalog">
    <div class="catalog-heading"><${heading}>${esc(selectedLabel)}</${heading}><p>Some photos and videos are temporarily assigned.</p></div>
    <nav class="category-nav" aria-label="Apartment types">${tabs.map(type=>`<a href="${filter(type.id)}" ${selected===type.id?'aria-current="true"':''}>${esc(type.label)}</a>`).join('')}</nav>
    ${apartmentTypes.filter(type => !selected || type.id === selected).map((type,index) => `<section class="apartment-category" ${selected ? `aria-label="${esc(type.label)}"` : `aria-labelledby="category-${type.id}"`}>
      ${selected ? '' : `<${categoryHeading} id="category-${type.id}">${esc(type.label)}</${categoryHeading}>`}
      <div class="apartment-grid">${rooms.filter(room => room.type === type.id).map((room,i)=>listing(room,!home && index===0 && i<2,listingHeading)).join('')}</div>
    </section>`).join('')}
  </section>`;
}
function signInLink(label='Sign in') { return `<a class="button" href="/account?next=${encodeURIComponent(path)}">${label}</a>`; }
function propertyMedia(room) {
  const name = esc(room.name);
  const photos = roomPhotos(room);
  const gallery = photos.map((src,index) => `<button type="button" class="gallery-thumb" data-photo="${index}" aria-label="View photo ${index+1}"><img src="${esc(src)}" alt="" loading="lazy"></button>`).join('');
  return `<section class="apartment-media property-media" aria-label="${name} photos and video">
    <div class="property-mosaic">${photos.slice(0,3).map((_,index)=>`<button type="button" class="photo-tile" data-open-photo="${index}" aria-label="Open ${name} photo ${index+1}">${rotatingPhoto(photos,index,room.name+' interior',index===0)}</button>`).join('')}</div>
    <div class="media-actions"><button type="button" class="outline" data-open-photo="0">View all ${photos.length} photos</button>${room.video ? '<button type="button" id="open-tour">Video tour</button>' : ''}</div>
    <dialog id="property-gallery" class="property-dialog" aria-labelledby="gallery-heading">
      <div class="dialog-bar"><h2 id="gallery-heading">${name} photos</h2><form method="dialog"><button class="outline">Close</button></form></div>
      <img id="gallery-image" class="gallery-image" alt="">
      <div class="gallery-controls"><button type="button" class="outline" id="previous-photo">Previous</button><span id="photo-count" aria-live="polite"></span><button type="button" class="outline" id="next-photo">Next</button></div>
      <div class="gallery-thumbs">${gallery}</div>
    </dialog>
    ${room.video ? `<dialog id="property-tour" class="property-dialog" aria-labelledby="tour-heading">
      <div class="dialog-bar"><h2 id="tour-heading">${name} video tour</h2><form method="dialog"><button class="outline">Close</button></form></div>
      <video id="tour-video" class="tour-video" src="${esc(room.video)}" poster="${esc(room.photo ?? '')}" controls playsinline muted preload="none" aria-label="${name} silent video tour"></video>
    </dialog>` : ''}
  </section>`;
}
function wirePropertyMedia(room) {
  const photos = roomPhotos(room);
  wirePhotoRotation(main.querySelector('.property-media'),photos,room.name+' interior',Math.min(3,photos.length-1));
  const dialog = document.getElementById('property-gallery');
  const image = document.getElementById('gallery-image');
  const count = document.getElementById('photo-count');
  const thumbs = [...dialog.querySelectorAll('[data-photo]')];
  let index = 0;
  function show(next) {
    index = (next+photos.length)%photos.length;
    image.src = photos[index];
    image.alt = `${room.name} photo ${index+1}`;
    count.textContent = `${index+1} of ${photos.length}`;
    thumbs.forEach((item,i)=>item.setAttribute('aria-current',String(i===index)));
  }
  for (const button of main.querySelectorAll('[data-open-photo]')) {
    button.addEventListener('click',()=>{
      show(Number(button.dataset.openPhoto));
      dialog.showModal();
    });
  }
  thumbs.forEach((button,i)=>button.addEventListener('click',()=>show(i)));
  document.getElementById('previous-photo').onclick=()=>show(index-1);
  document.getElementById('next-photo').onclick=()=>show(index+1);
  dialog.addEventListener('keydown',event=>{
    if (event.key==='ArrowLeft' || event.key==='ArrowRight') {
      event.preventDefault();
      show(index+(event.key==='ArrowRight'?1:-1));
    }
  });
  const tour = document.getElementById('property-tour');
  if (tour) {
    const video = document.getElementById('tour-video');
    document.getElementById('open-tour').onclick=()=>{
      tour.showModal();
      video.play().catch(()=>{});
    };
    tour.addEventListener('close',()=>video.pause());
  }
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
      <div class="calendar-nav"><button type="button" class="outline" id="previous-month">Previous month</button><button type="button" class="outline" id="next-month">Next month</button></div>
      <div id="calendar-months" class="calendar-months"></div>
      <div class="calendar-footer"><p><span class="calendar-swatch"></span> Unavailable</p><button type="button" class="text-button" id="clear-dates" disabled>Clear dates</button></div>
    </div>
    <button type="button" id="retry-availability" class="outline" hidden>Retry</button>
  </section>`;
}

const documentLabels = {nin:'NIN slip or card',passport:'Passport',drivers_license:'Driver’s licence'};
const maximumGuests = 12;
const nightLabel = count => `${count} ${count===1?'night':'nights'}`;
const guestLabel = count => `${count} ${count===1?'guest':'guests'}`;
function reservationSection(room) {
  if (room.retired) return '<p>This preview apartment has been retired.</p>';
  return `<form id="book" class="form reservation-form">
    <ol class="booking-steps" aria-label="Booking steps"><li aria-current="step">Dates</li><li>Guest and ID</li><li>Review</li></ol>
    <div id="booking-dates" class="booking-step">
      <dl class="reservation-dates"><div><dt>Check-in</dt><dd id="summary-arrival">Select a date</dd><small>From 11 a.m.</small></div>
        <div><dt>Checkout</dt><dd id="summary-departure">Select a date</dd><small>By 2 p.m.</small></div></dl>
      <a class="date-link" href="#dates">Choose dates</a>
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
      <p class="muted" id="booking-id-help">One ID per booking. Use JPG, PNG or PDF, up to 4 MB.</p>
    </fieldset>
    <div id="booking-review" class="booking-step" hidden>
      <dl class="review-details"><div><dt>Check-in</dt><dd id="review-arrival"></dd></div><div><dt>Checkout</dt><dd id="review-departure"></dd></div>
        <div><dt>Stay</dt><dd id="review-stay"></dd></div><div><dt>Staying guest and ID</dt><dd id="review-guest"></dd></div></dl>
      <div id="review-quote"></div>
      <div class="booking-payment"><strong>Payment</strong><p>Full payment confirms your booking. Online checkout is pending, so MA Luxury records payments manually.</p></div>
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
  };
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
      const status = iso===arrival ? ', check-in' : iso===departure ? ', checkout' : !available ? ', unavailable' : '';
      return `<button type="button" class="calendar-day${boundary?' boundary':inRange?' in-range':''}" data-date="${iso}" aria-label="${fullDateLabel.format(date)}${status}" aria-pressed="${Boolean(boundary)}" ${available?'':'disabled'}>${index+1}</button>`;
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
      document.getElementById('review-arrival').textContent = dateLabel.format(new Date(arrival))+' from 11 a.m.';
      document.getElementById('review-departure').textContent = dateLabel.format(new Date(departure))+' by 2 p.m.';
      document.getElementById('review-stay').textContent = nightLabel(nights(departure))+' · '+guestLabel(Number(fields.guestCount.value));
      document.getElementById('review-guest').textContent = fields.guestName.value.trim()+' · '+documentLabels[fields.idType.value];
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
        guestName:fields.guestName.value,idType:fields.idType.value,idNumber:fields.idNumber.value,identityDocument})) payload.set(key,value);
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
  main.innerHTML = `<section class="frame apartment-page">
    <a class="back" href="/stays">All apartments</a>
    <div class="apartment-heading"><div><h1>${esc(room.name)}</h1><p>${esc(typeLabel(room.type))}${room.capacity ? ' · Up to '+guestLabel(room.capacity) : ''}${room.location ? ' · '+esc(room.location) : ''}</p>${room.operator ? `<p class="listing-operator">Hosted by ${esc(room.operator)}</p>` : ''}</div>${room.retired ? '' : '<a class="button outline booking-jump" href="#dates">Check availability</a>'}</div>
    <div class="apartment-layout">
        ${room.gallery?.length ? propertyMedia(room) : room.photo || room.video ? `<figure class="apartment-media">
          <div class="media-stage">
            ${room.photo ? `<div class="still" id="apartment-still">${photo(room,'fetchpriority="high"')}</div>` : ''}
            ${room.video ? `<video id="apartment-video" ${room.photo ? 'hidden' : ''} controls playsinline preload="none" ${room.photo ? `poster="${esc(room.photo)}"` : ''} aria-label="Sample apartment video" src="${esc(room.video)}"></video>` : ''}
          </div>
          <figcaption><span>${room.partner ? esc(room.name) : 'Preview media is temporarily assigned.'}</span>${room.photo && room.video ? '<button type="button" id="media-toggle" class="outline" aria-controls="apartment-video" aria-expanded="false">Watch sample video</button>' : ''}</figcaption>
        </figure>` : ''}
        ${room.retired ? '' : availabilitySection()}
        <div class="apartment-description">
          <h2>About this apartment</h2><p>${esc(room.description ?? 'A listing from the earlier preview.')}</p>
          ${related.length ? `<div class="related-layouts"><h3>Other configurations</h3><ul>${related.map(other=>`<li><a href="/apartment/${other.id}"><strong>${esc(other.name)}</strong><span>${esc(typeLabel(other.type))}</span></a></li>`).join('')}</ul></div>` : ''}
        </div>
      <aside id="reserve" class="panel booking-panel"><h2>Reserve your stay</h2>${reservationSection(room)}</aside>
    </div>
  </section>`;
  if (room.gallery?.length) wirePropertyMedia(room);
  const toggle = document.getElementById('media-toggle');
  toggle?.addEventListener('click', () => {
    const video = document.getElementById('apartment-video');
    const still = document.getElementById('apartment-still');
    const showVideo = video.hidden;
    video.hidden = !showVideo;
    still.hidden = showVideo;
    toggle.textContent = showVideo ? 'Show photo' : 'Watch sample video';
    toggle.setAttribute('aria-expanded',String(showVideo));
    if (showVideo) video.play().catch(()=>{});
    else video.pause();
  });
  if (!room.retired) return wireAvailability(room);
}
function auth(signup=false, title='Your guest account') {
  const portal = path === '/owner' || path.startsWith('/owner/') || path === '/staff';
  const heading = portal ? title : signup ? 'Create an account' : 'Sign in';
  const featured = !portal ? roomFor('countryside-max') : null;
  main.innerHTML = `<section class="frame auth-layout${portal?' portal-auth':''}">
    <div class="auth-content">
      <h1>${heading}</h1>
      <div class="panel auth-panel">
        ${path==='/staff' && params.has('activated') ? '<p class="notice" role="status">Account activated. Sign in with your new password.</p>' : ''}
        ${form('auth',input('Email address','email','email','autocomplete="email"')+input('Password','password','password',`minlength="12" maxlength="128" autocomplete="${signup?'new-password':'current-password'}"`),signup?'Create account':'Sign in')}
        ${portal?'':`<div class="auth-alternate"><span>${signup?'Already have an account?':'New to MA Luxury?'}</span><button type="button" id="switch-auth" class="text-button">${signup?'Sign in':'Create an account'}</button></div>`}
      </div>
    </div>
    ${featured?.photo ? `<figure class="auth-photo">${photo(featured,'fetchpriority="high"')}<figcaption>Countryside Max</figcaption></figure>` : ''}
  </section>`;
  document.getElementById('switch-auth')?.addEventListener('click',()=>auth(!signup,title));
  wire('auth', async data => {
    const result = await api(signup?'signup':'login',data);
    const next = params.get('next');
    const destination = next?.startsWith('/') ? new URL(next,location.origin) : null;
    if (destination?.origin === location.origin && /^\/(room|apartment)\/[a-z0-9-]+$/.test(destination.pathname)) location.href=destination.href;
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
const feeLabels = {held:'Held',refund_due:'Refund approved',withheld:'Withheld',refunded:'Refunded'};
const naira = amount => new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'}).format(amount/100);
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
function bookings(list,owner=false,empty='No reservations yet.') {
  if (!list.length) return `<p class="muted">${empty}</p>`;
  return `<ul class="list reservation-list">${list.map(b=>`<li>
    <div class="reservation-row"><strong>${esc(b.roomName ?? roomName(b.room))}</strong><span class="booking-status" data-status="${esc(b.status)}">${esc(bookingLabels[b.status])}</span></div>
    <p>${dateLabel.format(new Date(b.arrival))} to ${dateLabel.format(new Date(b.departure))}${b.guest_count?' · '+guestLabel(b.guest_count):''}</p>
    ${b.reason ? `<p>${esc(b.reason)}</p>` : `<small>Reference ${esc(bookingReference(b.id))}${owner?' · '+esc(b.email):''}</small>`}
    ${bookedQuote(b)}
    ${Number.isFinite(b.net_kobo) ? `<p>Stay spend ${esc(naira(b.net_kobo))}</p>` : ''}
    ${b.feeStatus ? `<p class="guest-fee">Caution fee ${esc(naira(b.amount_kobo))} · ${esc(feeLabels[b.feeStatus])}</p>${b.feeReason ? `<p>${esc(b.feeReason)}</p>` : ''}` : ''}
    ${b.guest_name ? `<p>Staying guest ${esc(b.guest_name)}${b.booked_for==='someone_else'?' · Booked by someone else':''}</p>` : ''}
    ${owner ? identityControls(b)+ownerButtons(b) : ''}
  </li>`).join('')}</ul>`;
}
function reports(list,owner=false) {
  return list.length ? `<ul class="list">${list.map(r=>`<li><strong>${esc(r.roomName ?? roomName(r.room))} · ${esc(r.category)}</strong><p>${esc(r.details)}</p><small class="report-meta">${owner?`${esc(r.role)} · ${esc(r.email)} · `: ''}<span class="report-status" data-status="${esc(r.status)}">${esc(r.status)}</span></small>${owner&&r.status==='Open'?form('resolve-'+r.id,'','Mark resolved'):''}</li>`).join('')}</ul>` : '<p class="muted">No reports yet.</p>';
}
const reportFields = role => `<label>Category<select name="category" required>${(role==='staff'?['Damage','Maintenance','Supplies','Environment','Other']:['Cleanliness','Amenities','Noise','Other']).map(c=>`<option>${c}</option>`).join('')}</select></label><label>What happened?<textarea name="details" required maxlength="2000"></textarea></label>`;
function workspace(label, links, content) {
  return `<div class="frame workspace">
    <aside class="workspace-sidebar"><p>${label}</p><nav aria-label="${label} navigation">${links.map(([id,text])=>`<a href="${id.startsWith('/')?id:'#'+id}" ${id===path?'aria-current="page"':''}>${text}</a>`).join('')}</nav></aside>
    <div class="workspace-content">${content}</div>
  </div>`;
}
const workspaceHeading = (title, detail='') => `<div class="workspace-heading"><div><h1>${title}</h1>${detail ? `<p>${esc(detail)}</p>` : ''}</div>${logout}</div>`;

async function account() {
  if (!user) return auth();
  if (user.role !== 'guest') {location.replace('/'+user.role);return;}
  const [data,spend] = await Promise.all([api('dashboard'),api('my-spend')]);
  const paidByBooking = new Map(spend.byBooking.map(row=>[row.booking,row.net_kobo]));
  const enrichedBookings = data.bookings.map(booking=>({...booking,net_kobo:paidByBooking.get(booking.id)}));
  const request = data.bookings.find(booking=>booking.id===params.get('request'));
  const confirmation = request ? `<p class="notice" role="status">Booking reference <strong>${esc(bookingReference(request.id))}</strong> · ${esc(bookingLabels[request.status])}</p>` : '';
  main.innerHTML = workspace('Guest account',[['my-reservations','Reservations'],['my-reports','My reports']],
    `${workspaceHeading('My stays',user.email)}${confirmation}
      ${financeMetrics([['Total spent',naira(spend.summary.net_kobo)],['Completed stays',spend.summary.completed],['Loyalty tier',spend.summary.tier]])}
      <div class="dashboard-grid"><section id="my-reservations" class="panel"><h2>Reservations</h2>${bookings(enrichedBookings)}${data.bookings.length?'':'<a class="button outline" href="/stays">Browse apartments</a>'}</section><section id="my-reports" class="panel"><h2>My reports</h2>${reports(data.reports)}</section></div>`);
  wireLogout();
}
async function roomService(room) {
  const heading = `<div class="room-heading"><div><p class="eyebrow">Room services</p><h1>${esc(room.name)}</h1><p>${esc(typeLabel(room.type))}</p></div>${photo(room)}</div>`;
  if (user?.role==='staff') {
    main.innerHTML = `<section class="frame room-page">${heading}<div class="dashboard-grid">
      <section class="panel"><h2>Report a room issue</h2><p class="muted">This report will be assigned to ${esc(room.name)}.</p>${form('qr-staff-report',reportFields('staff'),'Submit report')}</section>
      <section class="panel"><h2>Housekeeping</h2><a class="button outline" href="/staff">My submitted reports</a></section>
    </div></section>`;
    wire('qr-staff-report',async (values,message)=>{
      await api('reports',{...values,room:room.id});
      document.getElementById('qr-staff-report').reset();
      message.textContent='Report sent to management.';
    });
    return;
  }
  if (!user || user.role !== 'guest') {
    main.innerHTML = `<section class="frame room-page">${heading}<div class="panel"><h2>Sign in for room services</h2><p>Guests can extend their stay or report an issue. Staff can report damage, maintenance, or supply problems.</p>${user?logout:signInLink('Sign in')}</div></section>`;
    return wireLogout();
  }
  const data = await api('dashboard');
  const active = data.bookings.find(b=>isConfirmedStay(b) && b.room===room.id && b.arrival<=today && b.departure>=today);
  main.innerHTML = `<section class="frame room-page">${heading}${active?`<div class="dashboard-grid"><section class="panel"><h2>Extend your stay</h2><p>Your current checkout is ${esc(active.departure)}.</p>${form('extend',input('New checkout','departure','date',`min="${esc(active.departure)}"`),'Extend booking')}</section><section class="panel"><h2>Report an issue</h2>${form('report',reportFields('guest'),'Send report')}</section></div>`:'<section class="panel"><h2>Manage your stay</h2><p>An active reservation for this apartment is required.</p><a class="button" href="/account">View my stays</a></section>'}</section>`;
  wire('extend', async data => {
    await api('extend',{...data,id:active.id,room:room.id});
    await roomService(room);
    document.querySelector('#extend .notice').textContent='Your checkout date has been updated.';
  });
  wire('report', async (data, note) => {
    await api('reports',{...data,room:room.id});
    document.getElementById('report').reset();
    note.textContent='Your report was sent to management.';
  });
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
        'Clock out and finish') : action ? form('clean-'+shift.id,'',action[1]) : ''}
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
  main.innerHTML = workspace('Housekeeping',[['staff-schedule','Cleaning schedule'],['file-report','Report an issue'],['staff-history','Submitted reports']],
    `${workspaceHeading('Staff portal')}<p class="notice" role="status">${esc(feedback)}</p>
      <section id="staff-schedule" class="panel"><h2>Cleaning schedule</h2><p class="muted">Times are shown in Lagos time. Clock in on the scheduled date, then clock out when finished.</p>
        ${cleaningList(upcoming,false,'No upcoming cleanings assigned.')}
        ${history.length ? `<details class="cleaning-history"><summary>Past assignments</summary>${cleaningList(history)}</details>` : ''}
      </section>
      <div class="dashboard-grid owner-columns"><section id="file-report" class="panel"><h2>Report an issue</h2>${form('staff-report',
        `<label>Location<select name="room" required><option value="">Choose a location</option><option value="property-surroundings">Property surroundings</option>${options(data.partnerRooms)}</select></label>`+
        reportFields('staff'),'Submit report')}</section><section id="staff-history" class="panel"><h2>Submitted reports</h2>${reports(data.reports)}</section></div>`);
  wireLogout();
  wireCleaningActions(upcoming,false,staff);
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
  const queue = schedule.turnovers.length ? `<ul class="list">${schedule.turnovers.map(task=>`<li>
    <div class="reservation-row"><strong>${esc(task.roomName ?? roomName(task.room))}</strong><span class="booking-status" data-status="pending">${turnoverStatus(task)}</span></div>
    <p>Checkout ${dateLabel.format(new Date(task.departure))} · ${esc(bookingReference(task.booking))}</p>
    ${!task.assignment ? `<a class="button outline" href="/owner/housekeeping?turnover=${encodeURIComponent(task.booking)}#assign-cleaning">Assign cleaning</a>` : ''}
    ${task.outcome==='damage' ? (task.report_status==='Resolved'
      ? form('turnover-ready-'+task.assignment,'','Mark room ready')
      : '<a class="date-link" href="/owner#owner-reports">Review damage report</a>') : ''}
  </li>`).join('')}</ul>` : '<p class="muted">New checkouts appear here automatically.</p>';
  const activeStaff = directory.staff.filter(member=>member.status==='active');
  const assignments = schedule.assignments.filter(shift=>shift.status!=='cancelled');
  const upcoming = assignments.filter(shift=>shift.work_date>=schedule.today || shift.status==='in_progress');
  const history = schedule.assignments.filter(shift=>!upcoming.includes(shift)).reverse();
  main.innerHTML = workspace('Property management',ownerModuleLinks,`${workspaceHeading('Cleaning schedule')}
    <p class="notice" role="status">${esc(feedback)}</p>
    <section class="panel"><h2>Checkout cleaning queue</h2>${queue}</section>
    <div class="dashboard-grid owner-columns"><section class="panel" id="assign-cleaning"><h2>${selected?'Assign checkout cleaning':'Assign a cleaning'}</h2>${activeStaff.length ? form('cleaning-assignment',
      `<label>Staff member<select name="staff" required><option value="">Choose staff</option>${activeStaff.map(member=>`<option value="${esc(member.id)}">${esc(member.email)}</option>`).join('')}</select></label>
      ${selected ? `<p><strong>${esc(selected.roomName ?? roomName(selected.room))}</strong></p><input type="hidden" name="turnover" value="${esc(selected.booking)}">`
        : `<label>Apartment<select name="room" required><option value="">Choose an apartment</option>${options(schedule.partnerRooms)}</select></label>`}
      ${input('Cleaning date','workDate','date',`min="${today}" value="${today}"`)}
      <div class="fields">${input('Start (Lagos time)','start','time')}${input('End (Lagos time)','end','time')}</div>
      <label>Instructions <span class="muted">(optional)</span><textarea name="instructions" maxlength="500"></textarea></label>`,'Assign cleaning')
      : '<p class="muted">A staff member must activate their account before you can assign a cleaning.</p><a class="button outline" href="/owner/staff">Staff accounts</a>'}</section>
    <section class="panel"><h2>Upcoming and active</h2>${cleaningList(upcoming,true,'No cleanings scheduled.')}
      ${history.length?`<details class="cleaning-history"><summary>Past and cancelled assignments</summary>${cleaningList(history,true)}</details>`:''}
    </section></div>`);
  wireLogout();
  wire('cleaning-assignment',async values=>{ await api('cleaning-assignment',values); await housekeeping('Cleaning assigned.'); });
  wireCleaningActions(schedule.assignments,true,housekeeping);
  for (const task of schedule.turnovers) wire('turnover-ready-'+task.assignment,async()=>{
    await api('cleaning-action',{id:task.assignment,action:'mark-ready'});
    await housekeeping('Room marked ready.');
  });
}

async function owner(operationDate=today, feedback='') {
  const data = await api('dashboard');
  const storedQr = document.querySelector('#qr-card')?.dataset.room;
  const guestsByBooking = new Map();
  for (const guest of data.additionalGuests) {
    if (!guestsByBooking.has(guest.booking)) guestsByBooking.set(guest.booking,[]);
    guestsByBooking.get(guest.booking).push(guest);
  }
  const stays = data.bookings.filter(booking=>!booking.reason)
    .map(booking=>({...booking,additionalGuests:guestsByBooking.get(booking.id) ?? []}));
  const requests = stays.filter(booking=>booking.status==='pending');
  const reservations = stays.filter(booking=>booking.status!=='pending');
  const blocks = data.bookings.filter(booking=>booking.status==='blocked');
  const operations = reservations.filter(booking=>isConfirmedStay(booking) || booking.status==='checked_out');
  const metrics = [
    ['Awaiting payment',requests.length],
    ['Arrivals today',operations.filter(b=>b.arrival===today).length],
    ['Departures today',operations.filter(b=>b.departure===today).length]
  ];
  main.innerHTML = workspace('Property management',[
    ['owner-requests','Booking requests'],['owner-operations','Arrivals and departures'],['owner-reservations','Reservations'],
    ['owner-repairs','Repair blocks'],['owner-qr','Room QR codes'],['owner-reports','Reports'],['/owner/staff','Staff accounts'],['/owner/housekeeping','Cleaning schedule'],['/owner/caution-fees','Caution fees'],['/owner/finance','Finances and loyalty'],['/owner/partners','Partner properties']
  ],`<div class="owner-page">${workspaceHeading('Owner dashboard')}
    <p class="notice" id="owner-feedback" role="status">${esc(feedback)}</p>
    <div class="grid metrics">${metrics.map(([label,num])=>`<div class="panel"><div class="metric">${num}</div>${label}</div>`).join('')}</div>
    <section class="panel" id="owner-requests"><h2>Booking requests</h2>${bookings(requests,true,'No bookings awaiting payment.')}</section>
    <section class="panel" id="owner-operations"><div class="operations-heading"><h2>Arrivals and departures</h2><label>View date <input id="operations-date" type="date" value="${esc(operationDate)}"></label></div>
      <div class="dashboard-grid" id="operations-lists"></div>
    </section>
    <div class="dashboard-grid owner-columns">
      <div><section class="panel" id="owner-reservations"><h2>Reservations</h2>${bookings(reservations,true)}</section>
      <section class="panel" id="owner-repairs"><h2>Repair blocks</h2>${form('repair-block',
        `<label>Apartment<select name="room" required>${options(data.partnerRooms)}</select></label><div class="fields">${input('Block from','arrival','date',`min="${today}"`)}${input('Reopens on','departure','date',`min="${today}"`)}</div><label>Repair reason<textarea name="reason" maxlength="300" required></textarea></label>`,'Block dates')}
        ${bookings(blocks,true,'No repair blocks.')}</section>
      <section class="panel" id="owner-qr"><h2>Room QR codes</h2>${form('qr',`<label>Apartment<select name="room" required>${options(data.partnerRooms)}</select></label>`,'Generate QR code')}<div id="qr-card" class="qr-card"></div></section></div>
      <section class="panel" id="owner-reports"><h2>Guest and staff reports</h2>${reports(data.reports,true)}</section>
    </div></div>`);
  wireLogout();
  const day = document.getElementById('operations-date');
  const operationsLists = document.getElementById('operations-lists');
  const ownerFeedback = document.getElementById('owner-feedback');
  const renderOperations = () => {
    operationsLists.innerHTML = `<section><h3>Arrivals</h3>${bookings(operations.filter(b=>b.arrival===day.value),true,'No arrivals.')}</section>
      <section><h3>Departures</h3>${bookings(operations.filter(b=>b.departure===day.value),true,'No departures.')}</section>`;
  };
  day.onchange = renderOperations;
  renderOperations();
  let changingBooking = false;
  document.querySelector('.owner-page').addEventListener('click',async event=>{
    const identity = event.target.closest('[data-identity-action]');
    if (identity) {
      const result = identity.closest('.identity-controls').querySelector('.identity-result');
      const {identityAction,identityBooking,identityPerson} = identity.dataset;
      if (identityAction==='remove' && !confirm('Permanently remove all uploaded IDs and NINs from this booking?')) return;
      identity.disabled=true;
      try {
        if (identityAction==='number') {
          if (identity.textContent==='Hide NIN') { result.textContent=''; identity.textContent='Show NIN'; }
          else {
            const {number}=await api('booking-id?view=number&booking='+identityBooking+'&person='+identityPerson);
            result.textContent=number ? 'NIN '+number : 'No NIN recorded.';
            identity.textContent='Hide NIN';
          }
        } else {
          await api('booking-id',{booking:decodeURIComponent(identityBooking)});
          await owner(day.value || today,'Guest IDs removed.');
        }
      } catch (error) { result.textContent=error.message; }
      finally { identity.disabled=false; }
      return;
    }
    const button = event.target.closest('[data-booking-action]');
    if (!button || changingBooking) return;
    const {bookingAction, bookingId} = button.dataset;
    if (bookingAction==='cancel' && !confirm('Cancel this booking and release its dates?')) return;
    if (bookingAction==='remove-block' && !confirm('Remove this repair block and release its dates?')) return;
    changingBooking = true;
    button.disabled = true;
    try {
      const result = await api('booking-action',{id:bookingId,action:bookingAction});
      await owner(day.value || today,bookingAction==='remove-block' ? 'Repair block removed.' : 'Booking updated · '+bookingLabels[result.status]);
    } catch (error) {
      ownerFeedback.setAttribute('data-error','');
      ownerFeedback.textContent = error.message;
      ownerFeedback.scrollIntoView({block:'center'});
    } finally {
      changingBooking = false;
      button.disabled = false;
    }
  });
  wire('repair-block',async values=>{
    await api('repair-blocks',values);
    await owner(day.value || today,'Repair dates blocked.');
  });
  const showQR = room => {
    const link = location.origin+'/room/'+room;
    const endpoint = '/api/qr?room='+room;
    const card = document.querySelector('#qr-card');
    card.dataset.room=room;
    card.innerHTML=`<h3>${esc(data.partnerRooms.find(entry=>entry.id===room)?.name ?? roomName(room))}</h3><p>Scan and sign in. Guests can manage their stay. Staff can report room issues.</p><img src="${endpoint}" alt="QR code for apartment ${room}"><p><a href="${esc(link)}">${esc(link)}</a></p><a class="outline button" href="${endpoint}" download="ma-luxury-room-${room}.svg">Download QR</a> <button type="button" class="outline" id="print">Print card</button>`;
    document.querySelector('#print').onclick=()=>window.print();
  };
  wire('qr',({room})=>showQR(room));
  if (storedQr) showQR(storedQr);
  for(const report of data.reports) wire('resolve-'+report.id,async()=>{await api('resolve',{id:report.id});await owner(day.value || today);});
}
function partnerListingFields(listing) {
  const fields = [
    ['Apartment name','name',110],
    ['Location','location',120]
  ].map(([label,key,max])=>input(label,key,'text',`maxlength="${max}" value="${esc(listing?.[key] ?? '')}"`)).join('');
  return fields+`<label>Description<textarea name="description" maxlength="1200" required>${esc(listing?.description ?? '')}</textarea></label>
    <label>Cover photo URL <span class="muted">(optional)</span><input name="photo" type="url" maxlength="1800" placeholder="https://" value="${esc(listing?.photo ?? '')}"></label>`;
}

async function partnerCatalog(feedback='') {
  const {businesses,listings} = await api('partner-catalog');
  const businessOptions = businesses.map(b=>`<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('');
  const typeOptions = apartmentTypes.map(type=>`<option value="${type.id}">${esc(type.label)}</option>`).join('');
  main.innerHTML = workspace('Property management',[
    ['/owner','Operations'],['/owner/partners','Partner properties'],['partner-businesses','Businesses'],['partner-listings','Listings']
  ],`${workspaceHeading('Partner properties')}
    <p class="notice" role="status">${esc(feedback)}</p>
    <div class="dashboard-grid">
      <section class="panel" id="partner-businesses"><h2>Businesses</h2>
        ${form('partner-business',input('Business name','name','text','maxlength="100"'),'Add business')}
        ${businesses.length ? `<ul class="list partner-business-list">${businesses.map(b=>`<li><strong>${esc(b.name)}</strong></li>`).join('')}</ul>` : ''}
      </section>
      <section class="panel"><h2>New apartment</h2>${businesses.length ? form('partner-listing',
        `<label>Partner business<select name="business" required>${businessOptions}</select></label>
          <label>Layout<select name="type" required>${typeOptions}</select></label>`+partnerListingFields(),
        'Save draft') : '<p class="muted">Add a business first to create a listing.</p>'}
      </section>
    </div>
    <section class="panel partner-listings" id="partner-listings"><h2>Listings</h2>
      ${listings.length ? `<ul class="list">${listings.map(l=>`<li class="partner-listing">
        <div class="reservation-row"><h3>${esc(l.name)}</h3><span class="booking-status" data-status="${l.published?'confirmed':'pending'}">${l.published?'Published':'Draft'}</span></div>
        <p class="muted">${esc(l.operator)} · ${esc(typeLabel(l.type))} · ${esc(l.location)}</p>
        ${l.published ? `<a class="date-link" href="/apartment/${esc(l.id)}">View guest listing</a>` : ''}
        <details><summary>Edit listing</summary>${form('edit-'+l.id,partnerListingFields(l),'Save changes')}</details>
        ${form('visibility-'+l.id,'',l.published?'Unpublish listing':'Publish listing')}
      </li>`).join('')}</ul>` : '<p class="muted">No partner apartments yet.</p>'}</section>`);
  wireLogout();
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
const ownerModuleLinks = [
  ['/owner','Operations'],['/owner/staff','Staff accounts'],['/owner/housekeeping','Cleaning schedule'],
  ['/owner/caution-fees','Caution fees'],['/owner/finance','Finances and loyalty'],['/owner/partners','Partner properties']
];

async function staffDirectory(invitation) {
  const {staff:accounts} = await api('staff-directory');
  main.innerHTML = workspace('Property management',ownerModuleLinks,`${workspaceHeading('Staff accounts')}
    <div class="dashboard-grid"><section class="panel"><h2>Invite a staff member</h2>
      <p class="muted">Create an invitation link so the staff member can set their own password. A new link replaces any pending invitation for that email.</p>
      ${form('staff-invite',input('Staff email','email','email','autocomplete="off" maxlength="254"'),'Create invitation')}
      ${invitation ? `<div class="invitation-result"><p role="status">Invitation ready for <strong>${esc(invitation.email)}</strong>. It expires in 48 hours.</p>
        <label for="staff-invite-link">Activation link</label><input id="staff-invite-link" readonly value="${esc(invitation.link)}">
        <button id="copy-staff-invite" type="button" class="outline">Copy invitation link</button><p id="copy-invite-status" role="status"></p>
      </div>` : ''}
    </section><section class="panel"><h2>Staff directory</h2>
      ${accounts.length ? `<ul class="list">${accounts.map(account=>`<li class="reservation-row"><strong>${esc(account.email)}</strong>
        <span class="booking-status" data-status="${account.status==='active'?'confirmed':'pending'}">${account.status==='active'?'Active':account.expires<=Date.now()?'Invitation expired':'Invited'}</span></li>`).join('')}</ul>` : '<p class="muted">No individual staff accounts yet.</p>'}
    </section></div>`);
  wireLogout();
  wire('staff-invite',async values=>staffDirectory(await api('staff-invite',values)));
  document.getElementById('copy-staff-invite')?.addEventListener('click',async()=>{
    const field = document.getElementById('staff-invite-link');
    const feedback = document.getElementById('copy-invite-status');
    try { await navigator.clipboard.writeText(field.value); feedback.textContent='Invitation link copied.'; }
    catch { field.focus(); field.select(); feedback.textContent='Copy the selected link to share it.'; }
  });
}

function activateStaff() {
  const invitation = new URLSearchParams(location.hash.slice(1));
  const token = invitation.get('token');
  const email = invitation.get('email') ?? '';
  main.innerHTML = `<section class="frame auth-layout portal-auth"><div class="auth-content"><h1>Set your staff password</h1><div class="panel auth-panel">
    ${token ? form('activate-staff',
      input('Staff email','email','email',`value="${esc(email)}" autocomplete="email"`)+
      input('New password','password','password','minlength="12" maxlength="128" autocomplete="new-password"'),
      'Activate account') : '<p>Open your staff invitation link to activate your account.</p><a class="button outline" href="/staff">Go to staff sign-in</a>'}
  </div></div></section>`;
  wire('activate-staff',async values=>{
    await api('staff-activate',{...values,token});
    location.replace('/staff?activated=1');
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
  main.innerHTML = workspace('Property management',ownerModuleLinks,`${workspaceHeading('Caution fees')}
    <p class="notice" role="status">${esc(feedback)}</p>
    <section class="panel"><h2>Booking deposits</h2><p class="muted">Record the amount collected. After checkout or cancellation, approve a refund or record a withholding reason.</p>
    ${fees.length ? `<ul class="list fee-list">${fees.map(booking=>{
      const ready = booking.feeStatus==='held' && ['checked_out','cancelled'].includes(booking.status);
      return `<li><div class="reservation-row"><h3>${esc(booking.roomName ?? roomName(booking.room))}</h3>
        <span class="booking-status" data-status="${ready||booking.feeStatus==='refund_due'?'pending':'confirmed'}">${ready?'Awaiting decision':esc(feeLabels[booking.feeStatus] ?? 'Collection not recorded')}</span></div>
        <p>${dateLabel.format(new Date(booking.arrival))} to ${dateLabel.format(new Date(booking.departure))} · ${esc(bookingLabels[booking.status])}</p>
        <small>Reference ${esc(bookingReference(booking.id))} · ${esc(booking.email)}</small>
        ${booking.amount_kobo ? `<p><strong>${esc(naira(booking.amount_kobo))}</strong></p>` : ''}
        ${booking.feeReason ? `<p>${esc(booking.feeReason)}</p>` : ''}
        ${booking.refund_reference ? `<p>Refund reference ${esc(booking.refund_reference)}</p>` : ''}
        ${booking.turnover ? `<div class="fee-cleaning"><p><strong>Checkout cleaning</strong> · ${turnoverStatus(booking)}</p>
          ${booking.damageDetails ? `<p>${esc(booking.damageDetails)} <span class="muted">· ${esc(booking.damageStatus)}</span></p>` : ''}</div>` : ''}
        ${feeActions(booking)}</li>`;
    }).join('')}</ul>` : '<p class="muted">Confirmed stays will appear here.</p>'}</section>`);
  wireLogout();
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

function financeMetrics(metrics) {
  return `<div class="grid metrics finance-metrics">${metrics.map(([label,value])=>
    `<div class="panel"><div class="metric">${esc(value)}</div>${esc(label)}</div>`).join('')}</div>`;
}
const financeLink = values => '/owner/finance?'+new URLSearchParams(values);
const tierBadge = tier => `<span class="loyalty-tier" data-tier="${esc(tier)}">${esc(tier)}</span>`;

function dayTable(rows) {
  if (!rows.length) return '<p class="muted">No stay payments or refunds in this period.</p>';
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="Stay payments by day"><table class="finance-table">
    <thead><tr><th scope="col">Transaction date</th><th scope="col">Paid</th><th scope="col">Refunded</th><th scope="col">Net spend</th></tr></thead>
    <tbody>${rows.map(row=>`<tr><th scope="row">${dateLabel.format(new Date(row.paid_on))}</th><td>${esc(naira(row.paid_kobo))}</td><td>${esc(naira(row.refunded_kobo))}</td><td>${esc(naira(row.net_kobo))}</td></tr>`).join('')}</tbody>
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
  return `<label class="finance-search">Find a customer<input type="search" id="customer-search" placeholder="Search by email"></label>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Customer spending"><table class="finance-table">
      <thead><tr><th scope="col">Customer</th><th scope="col">Net spend</th><th scope="col">Completed stays</th><th scope="col">Nights stayed</th><th scope="col">Tier</th></tr></thead>
      <tbody>${customers.map(customer=>`<tr data-customer-email="${esc(customer.email)}"><th scope="row"><a href="${esc(financeLink({customer:customer.id,from:start,to:end}))}">${esc(customer.email)}</a></th>
        <td>${esc(naira(customer.net_kobo))}</td><td>${customer.completed}</td><td>${customer.nights}</td><td>${tierBadge(customer.tier)}</td></tr>`).join('')}</tbody>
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
    <div class="fields">${input('Transaction date','paidOn','date',`max="${today}" value="${today}"`)}
    ${input('Transaction reference','reference','text','maxlength="120"')}</div>
    <p class="muted" id="booking-balance" hidden></p>
    <label id="confirm-paid-field" class="payment-checkbox" hidden><input type="checkbox" name="completePayment" value="yes" disabled> This payment settles the booking in full and confirms the stay.</label>`,'Record transaction');
}
function customerLedger(transactions,bookings) {
  if (!transactions.length) return '<p class="muted">No transactions in this period.</p>';
  return `<ul class="list">${transactions.map(item=>{
    const booking = bookings.find(b=>b.id===item.booking);
    return `<li><div class="reservation-row"><strong>${item.kind==='payment'?'Payment received':'Refund sent'}</strong><strong>${esc(naira(item.amount_kobo))}</strong></div>
      <p>${dateLabel.format(new Date(item.paid_on))} · ${esc(booking?.roomName ?? roomName(booking?.room))}</p><small>${esc(item.reference)}</small></li>`;
  }).join('')}</ul>`;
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
  main.innerHTML = workspace('Property management',ownerModuleLinks,`${workspaceHeading(customer?'Customer finances':'Finances and loyalty',customer?.email)}
    ${customer ? `<a class="back" href="${esc(financeLink({from:start,to:end}))}">All customers</a>` : ''}
    <p class="notice" role="status">${esc(feedback)}</p>
    ${financeMetrics(metrics)}
    ${customer ? `<div class="dashboard-grid finance-columns"><section class="panel"><h2>Stay history</h2>${stayHistory(stays)}</section>
      <section class="panel"><h2>Record a stay payment or refund</h2><p class="muted">Enter transactions that have already taken place.</p>${transactionForm(stays)}</section></div>`
      : `<section class="panel"><h2>Customer spending</h2><p class="muted">Ranked by recorded stay payments less refunds. Caution fees are tracked separately.</p>${customerDirectory(customers,start,end)}</section>`}
    <section class="panel finance-period"><h2>Spending by day</h2>
      ${form('finance-period',`<div class="fields">${input('From','from','date',`max="${today}" value="${start}"`)}
        ${input('To','to','date',`max="${today}" value="${end}"`)}</div>`,'Apply dates')}
      ${dayTable(days)}</section>
    ${customer ? `<section class="panel"><h2>Transactions in this period</h2>${customerLedger(transactions,stays)}</section>`
      : `<section class="panel"><h2>Loyalty rules</h2>${loyaltyForm(rules)}</section>`}`);
  wireLogout();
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
    };
    booking.onchange = kind.onchange = syncPayment;
    syncPayment();
  }
  wire('stay-transaction',async values=>{
    const result = await api('stay-transaction',values);
    await finance(result.confirmed ? 'Payment recorded. Booking confirmed.' : 'Transaction recorded.');
  });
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
  const [catalogData,session] = await Promise.all([api('rooms'),api('session')]);
  ({apartmentTypes,rooms,legacyRooms,today}=catalogData);
  ({user}=session);
  const accountLink=document.getElementById('account-link');
  if (path==='/stays' || path.startsWith('/apartment/')) document.getElementById('apartments-link')?.setAttribute('aria-current','page');
  const pageTitle = path==='/stays' ? 'Apartments' : path==='/owner/partners' ? 'Partner properties' : path==='/owner' ? 'Owner dashboard'
    : path==='/staff' ? 'Staff portal' : path==='/account' ? 'Guest account'
    : roomFor(path.split('/')[2])?.name;
  if (pageTitle) document.title = pageTitle+' | MA Luxury';
  if(user){accountLink.textContent=user.role==='guest'?'My stays':'Dashboard';accountLink.href=user.role==='guest'?'/account':'/'+user.role;}
  if (path==='/' || path==='/stays') return catalog();
  if (path==='/account') return account();
  if (path==='/staff/activate') return activateStaff();
  if (path==='/owner' || path.startsWith('/owner/') || path==='/staff') {
    const role=path==='/staff' ? 'staff' : 'owner';
    if(!user) return auth(false,role==='owner'?'Owner dashboard':'Staff portal');
    if (user.role===role) {
      if (role==='staff') return staff();
      if (path==='/owner/partners') return partnerCatalog();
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
  if (!room && path.startsWith('/room/') && roomId?.startsWith('partner-')) {
    if (!user) return roomService({id:roomId,name:'Manage your stay',type:''});
    try { ({room}=await api('room-service?room='+encodeURIComponent(roomId))); } catch { /* Display the unavailable page below. */ }
  }
  if (!room) {main.innerHTML='<section class="frame section"><h1>Apartment unavailable</h1><a class="button" href="/stays">Browse apartments</a></section>';return;}
  return path.startsWith('/room/')?roomService(room):apartment(room);
}
init().catch(error=>{main.innerHTML=`<section class="frame section"><h1>Unable to load this page</h1><p role="alert">${esc(error.message)}</p></section>`;});
