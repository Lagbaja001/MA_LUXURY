const measurementId = 'G-11MSKMLXCC';
const pixelId = '1143076068359299';
const preferenceKey = 'ma-luxury-cookie-choices';
const campaignParams = new Set(['utm_source','utm_medium','utm_campaign','utm_id','utm_content','utm_term','gclid','gbraid','wbraid','fbclid']);

function canTrack(url) {
  // Meta reads the current URL. Only load its script on URLs suitable for sharing with a tracker.
  return [...url.searchParams].every(([key,value]) =>
    key === 'type' ? ['studio','two-bedroom','three-bedroom'].includes(value)
      : campaignParams.has(key) && /^[\w .~+-]{1,200}$/.test(value)
  ) && ['', '#dates', '#find-dates', '#apartments'].includes(url.hash);
}

function loadTag(src) {
  const script = document.createElement('script');
  script.async = true;
  script.referrerPolicy = 'no-referrer';
  script.src = src;
  document.head.append(script);
}

function startAnalytics(url, referrer) {
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { window.dataLayer.push(arguments); };
  window.gtag('js',new Date());
  window.gtag('config',measurementId,{
    page_location:url.origin + url.pathname + url.search,
    page_referrer:referrer?.origin ?? '',
    allow_google_signals:false,
    allow_ad_personalization_signals:false
  });
  loadTag('https://www.googletagmanager.com/gtag/js?id='+measurementId);
}

function startPixel() {
  const pixel = function () {
    if (pixel.callMethod) pixel.callMethod.apply(pixel,arguments);
    else pixel.queue.push(arguments);
  };
  Object.assign(pixel,{push:pixel,loaded:true,version:'2.0',queue:[]});
  window.fbq = pixel;
  window._fbq = pixel;
  pixel('set','autoConfig',false,pixelId);
  pixel('init',pixelId);
  pixel('track','PageView');
  loadTag('https://connect.facebook.net/en_US/fbevents.js');
}

export function initTracking(signedOut) {
  if (!['www.maluxuryapartments.com','maluxuryapartments.com'].includes(location.hostname)) return;
  const dialog = document.getElementById('cookie-dialog');
  const settings = document.getElementById('cookie-settings');
  const form = dialog.querySelector('form');
  const analytics = form.elements.namedItem('analytics');
  const advertising = form.elements.namedItem('advertising');
  const url = new URL(location.href);
  const referrer = document.referrer ? new URL(document.referrer) : null;
  const publicReferrer = referrer?.origin !== url.origin ||
    (/^\/(?:stays\/?|apartment\/[a-z0-9-]+\/?)?$/.test(referrer.pathname) && canTrack(referrer));
  const eligible = signedOut && canTrack(url) && publicReferrer;
  let choices;
  let analyticsStarted = false;
  let pixelStarted = false;
  try { choices = JSON.parse(localStorage.getItem(preferenceKey)); } catch { /* tracking stays off until a choice is made */ }

  const applyChoices = () => {
    if (!eligible) return;
    if (choices?.analytics === true && !analyticsStarted) {
      analyticsStarted = true;
      startAnalytics(url,referrer);
    }
    if (choices?.advertising === true && !pixelStarted) {
      pixelStarted = true;
      startPixel();
    }
  };
  const summary = form.querySelector('[data-cookie-summary]');
  const details = form.querySelector('[data-cookie-details]');
  const showDetails = () => {
    summary.hidden = true;
    details.hidden = false;
    analytics.focus();
  };
  const openSettings = (detailed = false) => {
    analytics.checked = choices?.analytics === true;
    advertising.checked = choices?.advertising === true;
    summary.hidden = detailed;
    details.hidden = !detailed;
    if (!dialog.open) dialog.show();
    if (detailed) analytics.focus();
  };
  settings.hidden = false;
  settings.addEventListener('click', () => openSettings(true));
  form.querySelector('[data-cookie-manage]').addEventListener('click', showDetails);
  form.addEventListener('submit', event => {
    const action = event.submitter?.value;
    const accept = action === 'accept';
    const save = action === 'save';
    choices = {
      analytics: accept || (save && analytics.checked),
      advertising: accept || (save && advertising.checked),
    };
    try { localStorage.setItem(preferenceKey,JSON.stringify(choices)); } catch { /* choice lasts for this page */ }
    const stopAnalytics = analyticsStarted && !choices.analytics;
    const stopPixel = pixelStarted && !choices.advertising;
    if (stopAnalytics) window['ga-disable-'+measurementId] = true;
    if (stopPixel) window.fbq('consent','revoke');
    if (stopAnalytics || stopPixel) location.reload();
    else applyChoices();
  });
  if (!choices) openSettings();
  else applyChoices();
}
