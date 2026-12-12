// Reads the owner's "MA Operational and Financial Records" workbook: who stayed each night, the money
// received each day, spending, and caution deposits. The APARTMENT PRICING tab is left alone on purpose:
// the website's prices are set on the Prices page.
import ExcelJS from 'exceljs';
import {shiftDate} from './pricing.js';
import {maxWorkbookBytes} from './booking-history.mjs';
import {spendingCategories} from './spending.mjs';

export {maxWorkbookBytes};
const monthNames = ['JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE','JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'];
// Caution deposits given back are the guest's own money, not spending: the CAUTION FEE column is left out.
const cautionColumn = 'CAUTION FEE';
const categoryOf = {'CAUTION FEE':cautionColumn,ENTERTAINMENT:'Entertainment',DIESEL:'Diesel','IKEJA ELECTRIC':'Ikeja Electric',
  UTILITIES:'Utilities',IMPRESS:'Imprest',IMPREST:'Imprest',ASSETS:'Assets',SALARY:'Salary',MAINTENANCE:'Maintenance',
  MARKETING:'Marketing',RRI:'ROI',ROI:'ROI',OTHERS:'Others'};

const clean = value => String(value ?? '').trim().replace(/\s+/g,' ').toUpperCase();
function text(value) {
  if (value===null || value===undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0,10);
  if (typeof value==='object') {
    if (value.richText) return value.richText.map(part=>part.text).join('');
    if ('result' in value) return text(value.result);
    if (value.text) return String(value.text);
    return '';
  }
  return String(value);
}
/** Naira in a cell ("150,000", 150000 or a formula's result) as kobo, or null for a blank or a dash. */
function kobo(value) {
  const raw = text(value).replace(/[₦,\s]/g,'');
  if (!raw || raw==='-') return null;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount>0 ? Math.round(amount*100) : null;
}
const daysIn = month => new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5)),0)).getUTCDate();
const tab = (workbook, name) => workbook.worksheets.find(sheet=>clean(sheet.name)===name);

/** The year of a month heading that has none: the latest such month that isn't after today. */
const yearFor = (index, today) => {
  const year = Number(today.slice(0,4));
  return index+1 > Number(today.slice(5,7)) ? year-1 : year;
};

/**
 * The month sections of a grid tab: a "<MONTH> INCOME AND FINANCIAL RECORD" row, a row of day numbers,
 * then one row per apartment. A heading out of order (the July section is labelled October in the file)
 * takes the month before the section after it.
 */
function gridSections(sheet, today, notes) {
  const found = [];
  sheet.eachRow((row,number)=>{
    const heading = clean(text(row.getCell(1).value)).match(/^([A-Z]+) INCOME AND FINANCIAL RECORD/);
    if (heading && monthNames.includes(heading[1])) found.push({row:number,index:monthNames.indexOf(heading[1]),label:heading[1]});
  });
  for (let i=found.length-2; i>=0; i--) {
    const [here,next] = [found[i].index,found[i+1].index];
    if (here>=next && !(here===11 && next===0)) {   // December into January is fine
      const index = (found[i+1].index+11)%12;
      notes.push(`${sheet.name}: the section at row ${found[i].row} is labelled ${found[i].label} but sits before ${found[i+1].label}, so it was read as ${monthNames[index]}.`);
      found[i].index = index;
    }
  }
  return found.map((section,i)=>{
    const month = `${yearFor(section.index,today)}-${String(section.index+1).padStart(2,'0')}`;
    const end = found[i+1]?.row ?? sheet.rowCount+1;
    const days = new Map();
    sheet.getRow(section.row+1).eachCell((cell,col)=>{
      const day = Number(text(cell.value));
      if (col>=4 && Number.isInteger(day) && day>=1 && day<=daysIn(month)) days.set(col,day);
    });
    return {month,start:section.row+2,end,days};
  });
}
function roomRows(sheet, section, byName, notes) {
  const out = [];
  for (let r=section.start; r<section.end; r++) {
    const label = clean(text(sheet.getRow(r).getCell(3).value));
    if (!label || label==='TOTAL') continue;
    const room = byName.get(label);
    if (room) out.push({row:sheet.getRow(r),room});
    else notes.push(`${sheet.name} ${section.month}: “${label}” on row ${r} isn’t one of the apartments, so it was skipped.`);
  }
  return out;
}

export async function readRecordsWorkbook(bytes, rooms, today) {
  const workbook = new ExcelJS.Workbook();
  try { await workbook.xlsx.load(Buffer.from(bytes)); }
  catch { throw new Error('Choose a readable .xlsx workbook under 2 MB.'); }
  const notes = [];
  const byName = new Map(rooms.filter(room=>!room.unlisted && !room.partner).map(room=>[clean(room.name),room]));

  // Who stayed: a name in a day's cell. Numbers are empty bedrooms, so they are not stays.
  const stays = [];
  const bookings = tab(workbook,'MONTHLY BOOKING MODEL');
  if (!bookings) throw new Error('This workbook needs a MONTHLY BOOKING MODEL tab.');
  for (const section of gridSections(bookings,today,notes)) {
    for (const {row,room} of roomRows(bookings,section,byName,notes)) {
      let stay = null;
      for (const [col,day] of [...section.days].sort((a,b)=>a[1]-b[1])) {
        const guest = text(row.getCell(col).value).trim().replace(/\s+/g,' ');
        const night = `${section.month}-${String(day).padStart(2,'0')}`;
        if (!guest || guest==='-' || /^\d+(\.\d+)?$/.test(guest)) { stay = null; continue; }
        if (stay && stay.departure===night && clean(stay.guest)===clean(guest)) stay.departure = shiftDate(night,1);
        else stays.push(stay = {room:room.id,name:room.name,guest:guest.slice(0,120),arrival:night,departure:shiftDate(night,1)});
      }
    }
  }

  // Money received, by apartment and day.
  const income = [];
  const money = tab(workbook,'MONTHLY INCOME MODEL');
  if (!money) throw new Error('This workbook needs a MONTHLY INCOME MODEL tab.');
  for (const section of gridSections(money,today,notes)) {
    let sum = 0;
    for (const {row,room} of roomRows(money,section,byName,notes)) {
      for (const [col,day] of section.days) {
        const amount = kobo(row.getCell(col).value);
        if (!amount) continue;
        income.push({room:room.id,on:`${section.month}-${String(day).padStart(2,'0')}`,amountKobo:amount});
        sum += amount;
      }
    }
    // The section's own TOTAL row, to catch a cell the sheet counts differently.
    for (let r=section.start; r<section.end; r++) {
      if (clean(text(money.getRow(r).getCell(3).value))!=='TOTAL') continue;
      let total = 0;
      money.getRow(r).eachCell((cell,col)=>{ if (col>3 && !section.days.has(col) && clean(text(money.getRow(section.start-1).getCell(col).value))==='TOTAL') total = kobo(cell.value) ?? 0; });
      if (total && total!==sum) notes.push(`MONTHLY INCOME MODEL ${section.month}: the cells add up to ₦${(sum/100).toLocaleString('en-US')}, but the sheet’s total says ₦${(total/100).toLocaleString('en-US')}.`);
    }
  }

  // Spending: side-by-side blocks, each with DATE, DETAILS, the amount, then one column per category.
  const expenses = [];
  let cautionBack = 0;
  const spending = tab(workbook,'EXPENDITURE');
  if (spending) {
    const header = spending.getRow(2), blocks = [];
    header.eachCell((cell,col)=>{ if (clean(text(cell.value))==='DATE') blocks.push(col); });
    for (const [b,start] of blocks.entries()) {
      const end = blocks[b+1] ?? spending.columnCount+1;
      const categories = [];
      for (let col=start+3; col<end; col++) {
        const heading = clean(text(header.getCell(col).value));
        // A column the site doesn't know keeps its own name, written as a word: "PETTY CASH" becomes "Petty cash".
        const name = categoryOf[heading] ?? (heading ? heading[0]+heading.slice(1).toLowerCase() : null);
        if (name && !['DATE','DETAILS','AMOUNT'].includes(heading)) categories.push([col,name]);
      }
      const rows = [];
      for (let r=3; r<=spending.rowCount; r++) {
        const row = spending.getRow(r);
        const details = text(row.getCell(start+1).value).trim().replace(/\s+/g,' ');
        const amount = kobo(row.getCell(start+2).value);
        if (!details && !amount) continue;
        if (clean(text(row.getCell(start+1).value))==='' && !text(row.getCell(start).value)) continue;
        rows.push({r,row,details,amount,raw:text(row.getCell(start).value).trim()});
      }
      const dated = rows.map(entry=>entry.raw).filter(value=>/^\d{4}-\d{2}-\d{2}$/.test(value));
      const blockMonth = dated.sort()[Math.floor(dated.length/2)]?.slice(0,7);
      for (const {r,row,details,amount,raw} of rows) {
        const where = `EXPENDITURE ${blockMonth ?? ''} row ${r} (${details || 'no details'})`;
        let on = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
        const typed = raw.match(/^(\d{1,2})\/(\d{1,2})/);
        if (!on && typed && blockMonth) {
          on = `${blockMonth.slice(0,4)}-${typed[1].padStart(2,'0')}-${typed[2].padStart(2,'0')}`;
          notes.push(`${where}: the date “${raw}” was read as ${on}.`);
        } else if (on && blockMonth && on.slice(0,7)!==blockMonth) {
          notes.push(`${where}: dated ${on}, in the ${blockMonth} column.`);
        }
        if (!on || !amount) { notes.push(`${where}: skipped, because it has no ${on ? 'amount' : 'date'}.`); continue; }
        const parts = categories.map(([col,name])=>[name,kobo(row.getCell(col).value)]).filter(([,value])=>value);
        const split = parts.reduce((sum,[,value])=>sum+value,0);
        const entry = (category,value) => category===cautionColumn ? cautionBack += value : expenses.push({on,details:details || category,category,amountKobo:value});
        if (parts.length && split===amount) for (const [name,value] of parts) entry(name,value);
        else if (!parts.length) { entry('Others',amount); notes.push(`${where}: no category was ticked, so it went under Others.`); }
        else {
          const guess = /\bCFR\b|REFUND/i.test(details) ? parts.find(([name])=>name===cautionColumn)
            : parts.find(([name])=>details.toUpperCase().includes(name.toUpperCase())) ?? parts[0];
          const name = guess?.[0] ?? parts[0][0];
          entry(name,amount);
          const label = n => n===cautionColumn ? 'Caution fee' : n;
          notes.push(`${where}: the amount is ₦${(amount/100).toLocaleString('en-US')} but the category columns say ${parts.map(([n,v])=>`${label(n)} ₦${(v/100).toLocaleString('en-US')}`).join(', ')}. ${name===cautionColumn ? 'Left out as a caution refund.' : `Saved as ₦${(amount/100).toLocaleString('en-US')} under ${name}.`}`);
        }
      }
    }
  }

  if (cautionBack) notes.push(`EXPENDITURE: ₦${(cautionBack/100).toLocaleString('en-US')} of caution fees given back is left out of spending.`);

  // Caution deposits and their refunds.
  const caution = [];
  const refunds = tab(workbook,'REFUND SHEET');
  if (refunds) {
    for (let r=3; r<=refunds.rowCount; r++) {
      const row = refunds.getRow(r), cell = col => text(row.getCell(col).value).trim().replace(/\s+/g,' ');
      const paidOn = cell(2), payer = cell(3);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || !payer) continue;
      const refundedOn = /^\d{4}-\d{2}-\d{2}$/.test(cell(8)) ? cell(8) : null;
      caution.push({paidOn,payer,occupant:cell(4) || null,space:cell(5) || null,amountKobo:kobo(row.getCell(6).value),
        refundTo:cell(7) || null,refundedOn,refundKobo:kobo(row.getCell(9).value)});
    }
  }
  return {stays,income,expenses,caution,notes};
}
