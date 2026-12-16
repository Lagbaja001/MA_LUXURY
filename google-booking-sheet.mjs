import {maxWorkbookBytes} from './booking-history.mjs';
import {shiftDate} from './pricing.js';

const excelFormat = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const driveScope = 'https://www.googleapis.com/auth/drive.readonly';
const providerPath = /^projects\/\d+\/locations\/global\/workloadIdentityPools\/[a-z0-9-]+\/providers\/[a-z0-9-]+$/;
const normalName = name => String(name ?? '').trim().replace(/\s+/g,' ').toUpperCase();
const slotKey = (room,night) => room+'|'+night;
const linkedHold = row => row.id.startsWith('sheet-');
export const externalGuestKey = normalName;
export const movedNight = (moves, room, night, guest) =>
  moves.some(move=>move.from_room===room && move.guest_key===normalName(guest) && move.arrival<=night && move.departure>night);

export function sheetServiceAccount(env, request) {
  const {BOOKING_SHEET_WIF_PROVIDER:provider, BOOKING_SHEET_VIEWER_EMAIL:email} = env;
  if (!providerPath.test(provider ?? '') || !/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(email ?? '')) return null;
  return {provider,email,oidcToken:request.headers.get('x-vercel-oidc-token')};
}

export function googleSheetId(link) {
  if (typeof link!=='string' || link.length>2048) throw new Error('Paste the link from Google Sheets.');
  let url;
  try { url = new URL(link.trim()); }
  catch { throw new Error('Paste the link from Google Sheets.'); }
  const match = /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{15,160})(?:\/(?:edit|view|preview))?\/?$/.exec(url.pathname);
  if (url.origin!=='https://docs.google.com' || url.username || url.password || !match) {
    throw new Error('Paste a regular Google Sheets link from docs.google.com.');
  }
  return match[1];
}

async function readonlyDriveToken(account) {
  if (!account.oidcToken) throw new Error('The website’s Google connection is available only on its production deployment.');
  const exchange = await fetch('https://sts.googleapis.com/v1/token',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
    body:new URLSearchParams({
      grant_type:'urn:ietf:params:oauth:grant-type:token-exchange',
      audience:'//iam.googleapis.com/'+account.provider,
      scope:'https://www.googleapis.com/auth/cloud-platform',
      requested_token_type:'urn:ietf:params:oauth:token-type:access_token',
      subject_token_type:'urn:ietf:params:oauth:token-type:jwt',
      subject_token:account.oidcToken,
    }),
  });
  const federated = exchange.ok ? await exchange.json() : null;
  if (!federated?.access_token) throw new Error('Google could not verify the production website’s identity.');

  // Use the federated identity only to get a short-lived, read-only Drive token.
  const url = 'https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/'+encodeURIComponent(account.email)+':generateAccessToken';
  const response = await fetch(url,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(6000),
    headers:{Authorization:'Bearer '+federated.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({scope:[driveScope],lifetime:'900s'}),
  });
  const result = response.ok ? await response.json() : null;
  if (!result?.accessToken) throw new Error('Google has not granted the website access to the booking sync account.');
  return result.accessToken;
}

async function downloadBookingSheet(id, account) {
  const token = await readonlyDriveToken(account);
  const url = new URL('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(id)+'/export');
  url.searchParams.set('mimeType',excelFormat);
  const response = await fetch(url,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(9000),redirect:'error'});
  if (response.status===403 || response.status===404) {
    throw new Error('Share this Google Sheet with the website’s account as a Viewer and verify that downloads are allowed.');
  }
  if (!response.ok || !response.body) throw new Error('Google Sheets could not be read. Try again shortly.');
  if (Number(response.headers.get('Content-Length'))>maxWorkbookBytes) throw new Error('The exported sheet must be under 2 MB.');
  const reader = response.body.getReader();
  const parts = [];
  let length = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) return Buffer.concat(parts,length);
    length += value.byteLength;
    if (length>maxWorkbookBytes) {
      await reader.cancel();
      throw new Error('The exported sheet must be under 2 MB.');
    }
    parts.push(value);
  }
}

export async function googleBookingMonths(id, account, year, current, rooms) {
  let bytes;
  try { bytes = await downloadBookingSheet(id,account); }
  catch (error) {
    if (['AbortError','TimeoutError','TypeError'].includes(error.name)) throw new Error('Google Sheets could not be read. Try again shortly.');
    throw error;
  }
  const {readLinkedBookingWorkbook} = await import('./booking-workbook.mjs');   // slow to load, so only when a sheet is read
  return readLinkedBookingWorkbook(bytes,year,current,rooms);
}

export function planSheetUpdates(months, reservations, current, relatedRooms, moves=[]) {
  const coverage = new Set();
  const desired = new Map();
  const byRoom = new Map();
  for (const {coverage:covered} of months) {
    for (const room of covered.rooms) {
      for (const night of covered.dates) if (night>=current) coverage.add(slotKey(room,night));
    }
  }

  const managed = new Map();
  for (const row of reservations) {
    if (linkedHold(row) && coverage.has(slotKey(row.room,row.arrival))) {
      managed.set(slotKey(row.room,row.arrival),row);
    } else {
      if (!byRoom.has(row.room)) byRoom.set(row.room,[]);
      byRoom.get(row.room).push(row);
    }
  }

  const issues = months.flatMap(month=>month.issues);
  const conflicts = [];
  for (const month of months) {
    for (const stay of month.bookings) {
      const related = relatedRooms(stay.room);
      for (let night = stay.arrival < current ? current : stay.arrival; night<stay.departure; night = shiftDate(night,1)) {
        if (movedNight(moves,stay.room,night,stay.guest)) continue;
        // Already on the calendar: added by hand, or typed in at the front desk as a walk-in.
        const sameManualHold = row => row.room===stay.room && (row.status==='blocked' || row.walk_in) &&
          row.departure>night && !linkedHold(row) && normalName(row.guest_name)===normalName(stay.guest);
        const rows = related.flatMap(room=>(byRoom.get(room) ?? []).filter(row=>row.arrival<=night &&
          (row.departure>night || (row.departure===night && row.status!=='blocked'))));
        const other = rows.find(row=>!sameManualHold(row));
        const workbookRoom = related.find(room=>desired.has(slotKey(room,night)));
        if (other || workbookRoom) {
          conflicts.push({room:stay.name,night,source:other?.id.startsWith('marketplace-') ? 'Make It Sell booking'
            : other ? (other.status==='blocked' ? 'Existing calendar block' : 'Website booking') : 'Another booking in the sheet'});
          continue;
        }
        // A manually added copy already holds this night. Keep it independent of sheet edits.
        desired.set(slotKey(stay.room,night),{room:stay.room,night,guest:stay.guest,related,manual:rows.some(sameManualHold)});
      }
    }
  }
  const additions = [], removeIds = [];
  for (const [key,row] of managed) {
    const want = desired.get(key);
    if (!want || want.manual || want.guest!==row.guest_name) removeIds.push(row.id);
  }
  for (const [key,want] of desired) {
    if (!want.manual && managed.get(key)?.guest_name!==want.guest) {
      additions.push({id:'sheet-'+want.room+'-'+want.night, ...want, departure:shiftDate(want.night,1)});
    }
  }
  return {additions,removeIds,conflicts,issues};
}
