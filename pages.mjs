// Runs at build time. Turns page.html into the first HTML a visitor, a search engine or a link preview gets:
// real content on / and /stays, and a proper title, description and photo on every apartment page.
// Prices are left out on purpose: the owner can change them at any time, so only app.js (with live prices) shows them.
import {apartmentTypes, roomPhotography, rooms} from './rooms.mjs';
import {business, site} from './business.mjs';

const esc = value => String(value).replace(/[&<>"]/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'})[char]);
const digits = business.phone.replace(/\D/g,'');
const localPhone = '0'+business.phone.replace(/^\+234\s*/,'');
const exterior = '/previews/ma-luxury-exterior.webp';

export function buildPages(template, media) {
  const listed = rooms.filter(room => !room.unlisted);
  // Same order as the list in app.js.
  const rate = room => room.rates.standard.at(-1).rate;
  const ordered = [...listed].sort((a,b) => rate(a)-rate(b) || a.name.localeCompare(b.name));
  const cover = room => roomPhotography[room.id]?.scenes[0];
  const sized = (path, width) => `/previews/${width}/${path.split('/').pop().replace(/\.\w+$/,'.webp')}?v=${media[path].v}`;
  const full = path => `${path}?v=${media[path].v}`;
  // Must match imageAttrs() in app.js, so the photo isn't downloaded twice.
  const image = (path, sizes, alt, extra='') => {
    const {w,h,sizes:widths=[]} = media[path];
    const srcset = widths.length ? ` srcset="${[...widths.map(width=>`${sized(path,width)} ${width}w`),`${full(path)} ${w}w`].join(', ')}" sizes="${sizes}"` : '';
    return `<img src="${full(path)}"${srcset} width="${w}" height="${h}" decoding="async" alt="${esc(alt)}" ${extra}>`;
  };
  const guests = room => `Maximum ${room.capacity} guests`;
  const typeLabel = room => apartmentTypes.find(type => type.id===room.type).label;

  const hero = `<section class="frame home-intro" data-chapter="Arrive" data-time="14:00">
    <div class="home-photos"><div class="hero-cover">${image(exterior,'(max-width: 1100px) 100vw, 1260px','MA Luxury Apartments exterior at night','fetchpriority="high"')}</div></div>
    <div class="home-copy">
      <h1>Serviced apartments.</h1>
      <p>Studios, two-bedroom and three-bedroom stays. Free Wi‑Fi, 55-inch smart TVs with Netflix and YouTube, air conditioning and 24/7 solar power in every apartment.</p>
      <a class="button" href="/stays">Browse apartments</a>
    </div>
    <a class="hero-property" href="/apartment/countryside-max"><span class="hero-property-title">Countryside Max<small>Three-Bedroom · Maximum 6 guests</small></span><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></a>
  </section>`;
  // Same form as dateSearch() in app.js, which fills in today's date.
  const dateSearch = `<form class="find-dates" id="find-dates" action="/stays" aria-label="Find free apartments">
      <label>Check-in<input type="date" name="arrival" required></label><label>Checkout<input type="date" name="departure" required></label><button type="submit">Check availability</button>
    </form>`;
  const card = (room, eager, heading) => {
    const photo = cover(room);
    return `<article class="apartment-card"><a class="listing-link" href="/apartment/${room.id}">
      <div class="card-image">${photo ? image(photo.src,'(max-width: 560px) 72vw, (max-width: 1100px) 46vw, 400px',`${room.name} — ${photo.label}`,eager ? '' : 'loading="lazy"') : ''}</div>
      <div class="listing-caption"><${heading}>${esc(room.name)}</${heading}><p>${guests(room)}</p><div class="listing-rate" aria-hidden="true"><p class="rate-now">&nbsp;</p></div></div>
    </a></article>`;
  };
  const list = home => {
    const [title,category,name] = home ? ['h2','h3','h4'] : ['h1','h2','h3'];
    const count = type => listed.filter(room => !type || room.type===type).length;
    return `<section id="apartments" class="frame catalog">
    <div class="catalog-heading"><${title}>Apartments</${title}>
    <nav class="category-nav" aria-label="Apartment types">${[{id:'',label:'All'},...apartmentTypes].map(type=>`<a href="/stays${type.id ? '?type='+type.id : ''}"${type.id ? '' : ' aria-current="true"'}>${type.label}<span class="count">${count(type.id)}</span></a>`).join('')}</nav></div>
    ${dateSearch}
    ${apartmentTypes.map((type,index)=>`<section class="apartment-category"><${category}>${type.label}</${category}>
      <div class="apartment-grid">${ordered.filter(room=>room.type===type.id).map((room,i)=>card(room,!home && index===0 && i<2,name)).join('')}</div></section>`).join('')}
  </section>`;
  };

  const jsonLd = JSON.stringify({
    '@context':'https://schema.org', '@type':'LodgingBusiness', '@id':site+'/#business',
    name:'MA Luxury Apartments', url:site+'/', telephone:'+'+digits, email:business.infoEmail,
    contactPoint:{'@type':'ContactPoint', contactType:'reservations', telephone:'+'+digits, email:business.bookingEmail},
    image:site+exterior, logo:site+'/icons/icon-512.png',
    address:{'@type':'PostalAddress', streetAddress:'11 Asenuga Street, Opebi', addressLocality:'Ikeja', addressRegion:'Lagos', addressCountry:'NG'},
    checkinTime:'14:00', checkoutTime:'11:00', sameAs:[business.facebook, business.instagram]
  }).replaceAll('<','\\u003c');

  const fill = values => template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values,key)) throw new Error(`page.html uses {{${key}}}, which pages.mjs doesn't fill in`);
    return values[key];
  });
  const mapLink = 'https://www.google.com/maps/search/?api=1&amp;query='+encodeURIComponent('MA Luxury Apartments, 11 Asenuga Street, Opebi, Ikeja, Lagos');
  const shared = {phone:localPhone, phoneDigits:digits, bookingEmail:business.bookingEmail, infoEmail:business.infoEmail, mapLink,
    facebook:business.facebook, instagram:business.instagram};
  const page = ({path, title, description, photo=exterior, index=true, main='<p class="frame page-loading" role="status">Loading…</p>', mainClass=''}) => fill({
    ...shared, title:esc(title), description:esc(description), main, mainClass,
    head:(index ? `<link rel="canonical" href="${site}${path}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="MA Luxury">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:url" content="${site}${path}">
  <meta property="og:image" content="${site}${esc(media[photo].sizes?.length ? sized(photo,media[photo].sizes.at(-1)) : full(photo))}">
  <meta name="twitter:card" content="summary_large_image">
  ` : '')+`<script type="application/ld+json">${jsonLd}</script>`
  });

  const description = 'Serviced studios, two-bedroom and three-bedroom apartments in Opebi, Ikeja, Lagos. See prices, check dates and book online.';
  const pages = {
    '/':page({path:'/', title:'MA Luxury | Serviced apartments in Ikeja, Lagos', description, main:hero+list(true), mainClass:'home'}),
    '/stays':page({path:'/stays', title:'Apartments | MA Luxury', description, main:list(false)})
  };
  for (const room of listed) pages['/apartment/'+room.id] = page({
    path:'/apartment/'+room.id, title:`${room.name} | MA Luxury`, description:`${typeLabel(room)} in Opebi, Ikeja, Lagos. ${room.description}`, photo:cover(room)?.src
  });
  return {
    pages,
    shell:page({path:'', title:'MA Luxury | Serviced apartments', description, index:false}),
    robots:`User-agent: *\nAllow: /\n\nSitemap: ${site}/sitemap.xml\n`,
    sitemap:`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${Object.keys(pages).map(path=>`  <url><loc>${site}${path}</loc></url>`).join('\n')}\n</urlset>\n`
  };
}
