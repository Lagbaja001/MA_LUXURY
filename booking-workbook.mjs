import ExcelJS from 'exceljs';
import yauzl from 'yauzl';
import {shiftDate} from './pricing.js';
import {maxWorkbookBytes, recordMonths} from './booking-history.mjs';

export {maxWorkbookBytes};

const maxExpandedBytes = 12 * 1024 * 1024;
const monthNames = ['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
const colorCodes = {
  '00B050':'occupied',
  FFFF00:'clean',
  FFC000:'paid',
  FF9900:'paid',
  ED7D31:'paid',
  FF0000:'unclean'
};
const normalize = value => value.trim().replace(/\s+/g,' ').toUpperCase();
const stringValue = value => typeof value==='string' ? value : value?.richText?.map(part=>part.text).join('') ?? '';

function checkArchive(bytes) {
  return new Promise((resolve,reject)=>{
    yauzl.fromBuffer(Buffer.from(bytes),{lazyEntries:true,validateEntrySizes:true},(error,zip)=>{
      if (error) return reject(error);
      let total = 0;
      const stop = error => { zip.close(); reject(error); };
      zip.on('error',stop);
      zip.on('end',resolve);
      zip.on('entry',entry=>{
        total += entry.uncompressedSize;
        if (total>maxExpandedBytes || zip.entryCount>160) return stop(new Error('Workbook is too large.'));
        if (entry.fileName.endsWith('/')) return zip.readEntry();
        zip.openReadStream(entry,(error,stream)=>{
          if (error) return stop(error);
          stream.on('error',stop);
          stream.on('end',()=>zip.readEntry());
          stream.resume();
        });
      });
      zip.readEntry();
    });
  });
}

function statusFor(cell, theme) {
  const fill = cell.fill;
  if (fill?.type!=='pattern' || fill.pattern!=='solid') return null;
  const color = fill.fgColor;
  if (!color) return null;
  const themeNames = ['lt1','dk1','lt2','dk2','accent1','accent2','accent3','accent4','accent5','accent6'];
  const themeName = themeNames[color.theme];
  const themeColor = themeName && !color.tint
    ? theme.match(new RegExp(`<a:${themeName}>\\s*<a:srgbClr val="([0-9A-Fa-f]{6})"`))?.[1] : null;
  return colorCodes[(color.argb?.slice(-6) ?? themeColor)?.toUpperCase()] ?? null;
}

async function openBookingWorkbook(bytes) {
  const workbook = new ExcelJS.Workbook();
  try {
    await checkArchive(bytes);
    await workbook.xlsx.load(Buffer.from(bytes));
  } catch {
    throw new Error('Choose a readable .xlsx workbook under 2 MB.');
  }
  const sheet = workbook.worksheets.find(sheet=>normalize(sheet.name)==='BOOKING RECORD');
  if (!sheet) throw new Error('This workbook needs a Booking Record tab.');
  if (sheet.rowCount>2000 || sheet.columnCount>100) throw new Error('The Booking Record tab is too large.');
  const theme = workbook.model.themes?.theme1 ?? '';
  return {sheet,theme};
}

// Stays in the months since the records began. An old month that can't be read is left out: it must not stop today's bookings.
function staysOnRecord(sheet, theme, year, current, rooms) {
  return recordMonths(current).flatMap(month=>{
    try { return parseBookingMonth(sheet,theme,month,rooms,month.slice(0,4)===year).bookings; }
    catch { return []; }
  });
}

export async function readBookingWorkbook(bytes, month, rooms, current) {
  const {sheet,theme} = await openBookingWorkbook(bytes);
  const {coverage,...parsed} = parseBookingMonth(sheet,theme,month,rooms,true);
  return {parsed,onRecord:staysOnRecord(sheet,theme,month.slice(0,4),current,rooms)};
}

export async function readLinkedBookingWorkbook(bytes, year, current, rooms) {
  const {sheet,theme} = await openBookingWorkbook(bytes);
  const months = new Set();
  sheet.eachRow(row=>{
    const heading = normalize(stringValue(row.getCell(1).value));
    const found = heading.match(/^MA BOOKING MANAGEMENT SHEET ([A-Z]+)( 20\d{2})?$/);
    if (!found || !monthNames.includes(found[1])) return;
    const name = (found[2]?.trim() ?? year)+'-'+String(monthNames.indexOf(found[1])+1).padStart(2,'0');
    if (name>=current.slice(0,7)) months.add(name);
  });
  if (!months.size) throw new Error('No current or upcoming month was found. Add its month and year to the Booking Record heading.');
  return {onRecord:staysOnRecord(sheet,theme,year,current,rooms), months:[...months].sort().map(month=>({
    month,
    ...parseBookingMonth(sheet,theme,month,rooms,month.slice(0,4)===year)
  }))};
}

function parseBookingMonth(sheet, theme, month, rooms, includeUndated) {
  const monthName = monthNames[Number(month.slice(-2))-1];
  const headings = [];
  sheet.eachRow(row=>{
    const heading = normalize(stringValue(row.getCell(1).value));
    if ((includeUndated && heading===`MA BOOKING MANAGEMENT SHEET ${monthName}`) || heading===`MA BOOKING MANAGEMENT SHEET ${monthName} ${month.slice(0,4)}`) headings.push(row.number);
  });
  if (headings.length!==1) throw new Error(`Expected one ${monthName.toLowerCase()} section in Booking Record.`);
  const heading = headings[0];
  const first = month+'-01';
  const daysInMonth = new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(-2)),0)).getUTCDate();
  const columns = new Map();
  sheet.getRow(heading+1).eachCell((cell,col)=>{
    if (col<4 || col>34 || cell.value===null) return;
    const formula = cell.formula;
    const value = formula ? cell.result ?? (/^COLUMN\(\)\s*-\s*3$/i.test(formula) ? col-3 : undefined) : cell.value;
    const day = Number(value);
    if (!Number.isInteger(day) || day<1 || day>daysInMonth || columns.has(day)) {
      throw new Error(`Invalid or duplicate day in the ${monthName.toLowerCase()} heading at ${cell.address}.`);
    }
    columns.set(day,col);
  });
  if (!columns.size) throw new Error('The selected month has no day columns.');
  const days = [...columns.keys()].sort((a,b)=>a-b);
  const missingDays = Array.from({length:daysInMonth},(_,index)=>index+1).filter(day=>!columns.has(day));
  const byName = new Map(rooms.filter(room=>!room.unlisted).map(room=>[normalize(room.name),room]));
  const seen = new Set();
  const bookings = [], readiness = [], issues = [];
  for (let index=heading+2; index<=sheet.rowCount; index++) {
    const row = sheet.getRow(index);
    if (normalize(stringValue(row.getCell(1).value)).startsWith('MA BOOKING MANAGEMENT SHEET ')) break;
    const label = normalize(stringValue(row.getCell(3).value));
    if (!label) continue;
    const room = byName.get(label);
    if (!room) throw new Error(`The apartment name in C${index} is unrecognised: “${label.slice(0,80)}”. Use its name from the apartments list.`);
    if (seen.has(room.id)) throw new Error(`${room.name} appears more than once in the ${monthName.toLowerCase()} section. Check C${index}.`);
    seen.add(room.id);
    let stay = null;
    for (const day of days) {
      const cell = row.getCell(columns.get(day));
      const status = statusFor(cell,theme);
      const night = shiftDate(first,day-1);
      if (status==='clean' || status==='unclean') {
        readiness.push({room:room.name,night,status});
        stay = null;
        continue;
      }
      const guest = stringValue(cell.value).trim().replace(/\s+/g,' ');
      if (!['occupied','paid'].includes(status) || !guest || guest.length>120 || guest.startsWith('=')) {
        if (cell.value!==null || status) issues.push({room:room.name,night,cell:cell.address});
        stay = null;
        continue;
      }
      const departure = shiftDate(night,1);
      if (stay && stay.departure===night && normalize(stay.guest)===normalize(guest)) {
        stay.departure = departure;
        if (!stay.statuses.includes(status)) stay.statuses.push(status);
      } else {
        stay = {room:room.id,name:room.name,guest,arrival:night,departure,statuses:[status]};
        bookings.push(stay);
      }
    }
  }
  if (!seen.size) throw new Error('No recognised apartments were found in the selected month.');
  return {bookings,readiness,issues,missingDays,coverage:{
    rooms:[...seen], dates:days.map(day=>shiftDate(first,day-1))
  }};
}
