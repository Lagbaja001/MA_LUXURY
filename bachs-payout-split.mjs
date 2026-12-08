import {amountInKobo, payoutDestinations} from './bachs-payout-preview.mjs';

const BANK_FEE_KOBO = 5000;
const MINIMUM_RECEIPT_KOBO = 10000;
const LEASE_MS = 120000;
const PAGE_SIZE = 100;
const MAX_PAGES = 5;
const tracking = ['pending','processing'];
const openHistory = [...tracking,'requested','approved'];
const noCollection = ['created','processing','failed','expired','cancelled'];
const marketplaceReference = /^stay-base-([a-f0-9]{24})$/;
const ngnPayout = payout => (payout.source_currency ?? payout.currency)==='NGN';
const timestamp = value => typeof value==='string' ? Date.parse(value) : NaN;
const naira = value => `${Math.trunc(value/100)}.${String(value%100).padStart(2,'0')}`;
const totals = () => ({'ma-luxury':0,'make-it-sell':0});

export class PayoutReview extends Error {}
function requireMatch(condition, reason) {
  if (!condition) throw new PayoutReview(reason);
}

export function bachsSplitClient(key, fetcher=fetch) {
  const sandbox = key?.startsWith('sk_sandbox_');
  const base = sandbox ? 'https://sandbox-api.bachs.io' : 'https://api.bachs.io';
  return async (path, body, reference)=>{
    if (!key) throw new PayoutReview('Bachs credentials are missing.');
    const response = await fetcher(base+path, {
      method:body ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(5000),
      headers:{Authorization:`Bearer ${key}`, ...(body ? {'Content-Type':'application/json','Idempotency-Key':reference} : {})},
      body:body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error(`Bachs payout API returned HTTP ${response.status}.`);
    return response.json();
  };
}

async function readRows(api, path) {
  const rows = [];
  let expectedTotal;
  for (let page=0; page<MAX_PAGES; page++) {
    const result = await api(`${path}?limit=${PAGE_SIZE}&offset=${rows.length}`);
    const total = result.pagination?.total ?? result.total;
    requireMatch(Array.isArray(result.items) && Number.isInteger(total) && total>=0 &&
      (page===0 || total===expectedTotal), 'Bachs records changed while being read.');
    expectedTotal = total;
    rows.push(...result.items);
    if (rows.length>=total) {
      requireMatch(rows.length===total && rows.every(row=>typeof row.id==='string') &&
        new Set(rows.map(row=>row.id)).size===total && result.pagination?.has_more!==true,
      'Bachs returned an inconsistent list.');
      return rows;
    }
    requireMatch(result.items.length>0, 'Bachs returned an incomplete list.');
  }
  throw new PayoutReview('The Bachs history is too large to verify in one run.');
}

function readNgnBalance(result) {
  const rows = result.balances?.filter(row=>row.currency==='NGN');
  requireMatch(typeof result.account_id==='string' && rows?.length===1,'The Bachs naira balance is unavailable.');
  const [row] = rows;
  const available = amountInKobo(row.available_balance);
  const pending = amountInKobo(row.pending_balance);
  const reserve = amountInKobo(row.reserve_balance);
  requireMatch(available!==null && pending!==null && reserve!==null,'Bachs returned an incomplete naira balance.');
  return {account:result.account_id,available,pending,reserve};
}

function approvedRoutes(result, sandbox) {
  const rows = result.destinations;
  requireMatch(Array.isArray(rows) && rows.length===result.total,'Bachs returned an incomplete destination list.');
  const routes = {};
  for (const {site,provider,bank,ending} of payoutDestinations) {
    const matches = rows.filter(row=>row.type==='bank_account' && row.currency==='NGN' && row.status==='approved' &&
      row.is_usable===true && bank.test(row.bank_name ?? '') && String(row.account_number ?? '').endsWith(sandbox ? '6789' : ending));
    // Bachs returns the destination ID to send back verbatim. Older destinations use a different ID format.
    const id = matches[0]?.id;
    requireMatch(matches.length===1 && typeof id==='string' && /^[^\s\p{Cc}]{1,256}$/u.test(id),
      `Could not verify the ${provider} payout destination.`);
    routes[site] = id;
  }
  requireMatch(routes['ma-luxury']!==routes['make-it-sell'],'Bachs returned the same account for both payout destinations.');
  return routes;
}

function checkSchedule(schedule) {
  requireMatch(schedule.schedule_by_currency && typeof schedule.schedule_by_currency==='object',
    'The current Bachs withdrawal schedule could not be verified.');
  const ngn = schedule.schedule_by_currency.NGN;
  requireMatch(!ngn || ngn.interval==='manual','Switch off the Bachs automatic NGN withdrawal before starting the split.');
}

function readCredits(rows, start, releases) {
  const credits = totals();
  const marketplace = new Map();
  const seenBookings = new Set();
  let reserved = 0;
  for (const row of rows) {
    if (row.settlement_currency && row.settlement_currency!=='NGN') continue;
    if (row.currency!=='NGN' && row.settlement_currency!=='NGN') continue;
    if (noCollection.includes(row.status)) continue;
    const completed = timestamp(row.completed_at);
    const opened = timestamp(row.transaction_date);
    const occurred = Number.isFinite(completed) ? completed : opened;
    requireMatch(Number.isFinite(occurred),'A Bachs payment has no reliable collection date.');
    if (occurred<start) continue;
    requireMatch(Number.isFinite(completed) && row.status==='succeeded' && row.currency==='NGN' &&
      row.settlement_currency==='NGN','A new naira payment needs settlement or refund review.');
    const site = row.meta?.payout_site;
    requireMatch(Object.hasOwn(credits,site),'A new naira payment could not be matched to a website.');
    const marketplaceStay = row.meta?.payout_kind==='marketplace-stay-v1';
    const requested = amountInKobo(row.amount);
    const received = amountInKobo(row.amount_paid);
    const grossOrNet = amountInKobo(row.settlement_amount);
    const fee = amountInKobo(row.fee);
    const vat = row.vat==null ? 0 : amountInKobo(row.vat);
    requireMatch(requested!==null && received!==null && grossOrNet!==null && fee!==null && vat!==null &&
      (marketplaceStay || row.fee_paid_by!=='platform') && !row.platform_fee && !row.destination_amount,
    'A new naira payment has an unsupported fee or settlement.');
    const net = received-fee-vat;
    requireMatch(net>0 && (received===requested || net===requested) &&
      [received,requested,net].includes(grossOrNet),
    'A new naira payment has amounts that do not reconcile.');
    if (marketplaceStay) {
      const {booking_id:booking,order_id:order,checkout_total_kobo:totalText} = row.meta;
      requireMatch(site==='make-it-sell' && typeof booking==='string' && /^[a-f0-9]{24}$/.test(booking) &&
        order===`mis_stay_${booking}` && row.reference===order && !seenBookings.has(booking) &&
        received===requested && totalText===String(requested),
      'A marketplace stay collection does not match its booking or total.');
      seenBookings.add(booking);
      credits['make-it-sell'] += net;
      continue;
    }
    if (row.meta?.payout_kind!==undefined) {
      const {booking_id:booking,order_id:order,ma_luxury_base_kobo:baseText,checkout_total_kobo:totalText} = row.meta;
      const base = Number(baseText);
      requireMatch(row.meta.payout_kind==='ma-luxury-stay-v1' && site==='make-it-sell' &&
        typeof booking==='string' && /^[a-f0-9]{24}$/.test(booking) && order===`ma_stay_${booking}` &&
        (!row.reference || row.reference===order) && !seenBookings.has(booking) &&
        typeof baseText==='string' && /^[1-9]\d{0,12}$/.test(baseText) && base<requested && totalText===String(requested),
      'A marketplace stay payment is missing its verified price split.');
      seenBookings.add(booking);
      if (!releases.has(booking)) {
        reserved += net;
        continue;
      }
      const share = releases.get(booking);
      const budget = share>0 ? share+BANK_FEE_KOBO : 0;
      requireMatch(Number.isSafeInteger(share) && share>=0 && share<=base && budget<=net,
        'A marketplace stay payout is larger than its verified room amount or available funds.');
      if (budget) marketplace.set(booking,budget);
      credits['make-it-sell'] += net-budget;
      continue;
    }
    credits[site] += net;
  }
  requireMatch([reserved,...Object.values(credits)].every(Number.isSafeInteger),'The total of Bachs payments could not be verified.');
  return {credits,marketplace,reserved};
}

function verifyPayout(row, plan) {
  const debit = amountInKobo(row.total_debited);
  requireMatch(/^pay_[\w-]+$/.test(row.id) && (!plan.provider_id || plan.provider_id===row.id) &&
    row.reference===plan.reference && row.destination===plan.destination && row.currency==='NGN' && ngnPayout(row) &&
    amountInKobo(row.amount)===plan.amount_kobo && ['pending','processing','completed','failed'].includes(row.status),
  'A withdrawal did not match its saved instructions.');
  requireMatch(row.status==='failed' || (amountInKobo(row.fee)===plan.fee_kobo && debit===plan.amount_kobo+plan.fee_kobo),
    'Bachs charged a different withdrawal fee. Review the payout before continuing.');
  return debit;
}

export function payoutSplit(db, api, {sandbox=false, now=Date.now}={}) {
  const stmt = (sql,...args)=>db.prepare(sql).bind(...args);
  const settings = ()=>stmt('SELECT * FROM bachs_split_settings WHERE id=1').first();
  const saveResult = (when,result)=>stmt('UPDATE bachs_split_settings SET last_run=?,last_result=? WHERE id=1',when,result).run();
  const setup = async ()=>{
    const [schedule,destinations,balance] = await Promise.all([
      api('/v1/balance_settings'), api('/v1/payouts/destinations?limit=100'), api('/v1/balances'),
    ]);
    checkSchedule(schedule);
    return {routes:approvedRoutes(destinations,sandbox),balance:readNgnBalance(balance)};
  };

  async function checkOpeningBalance() {
    requireMatch(!await settings(),'A payout split has already been configured.');
    // Start from a clean balance, so collections already swept by Bachs cannot be sent again.
    const started = Math.floor(now()/1000)*1000;
    const [{routes,balance},withdrawals] = await Promise.all([setup(),readRows(api,'/v1/payouts')]);
    const current = readNgnBalance(await api('/v1/balances'));
    requireMatch(balance.available===0 && balance.pending===0 && balance.reserve===0 && current.account===balance.account &&
      current.available===0 && current.pending===0 && current.reserve===0,'A clean opening naira balance is required.');
    requireMatch(!withdrawals.some(row=>ngnPayout(row) && (openHistory.includes(row.status) || timestamp(row.created_at)>=started)),
      'Wait for the current Bachs withdrawals to finish before starting the split.');
    return {started,account:balance.account,routes};
  }

  async function check() {
    await checkOpeningBalance();
  }

  async function start() {
    const {started,account,routes} = await checkOpeningBalance();
    const insert = await stmt(`INSERT INTO bachs_split_settings (id,mode,activated_at,account_id,opay_id,moniepoint_id,last_result)
      VALUES (1,'active',?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,started,account,routes['ma-luxury'],
      routes['make-it-sell'],'Waiting for the first scheduled check.').run();
    requireMatch(insert.meta.changes===1,'A payout split has already been configured.');
  }

  async function pause() {
    const when = now();
    const change = await stmt(`UPDATE bachs_split_settings SET mode='paused',last_result='Paused by the owner.'
      WHERE id=1 AND mode='active' AND (lease_until IS NULL OR lease_until<=?)`,when).run();
    requireMatch(change.meta.changes===1,'A payout check is running, or the split is already paused.');
  }

  async function status() {
    const row = await settings();
    if (!row) return {mode:'off'};
    const latest = (await stmt(`SELECT site,status,amount_kobo,created_at FROM bachs_split_payouts
      ORDER BY created_at DESC LIMIT 5`).all()).results;
    return {mode:row.mode,startedAt:row.activated_at,lastRun:row.last_run,lastResult:row.last_result,latest};
  }

  async function run() {
    const lease = crypto.randomUUID();
    const when = now();
    const acquired = await stmt(`UPDATE bachs_split_settings SET lease=?,lease_until=?
      WHERE id=1 AND mode='active' AND (lease_until IS NULL OR lease_until<=?)`,lease,when+LEASE_MS,when).run();
    if (acquired.meta.changes!==1) return {state:'idle'};
    const record = async (state,message)=>{
      await saveResult(when,message);
      return {state,message};
    };
    try {
      const {activated_at,account_id,opay_id,moniepoint_id} = await settings();
      const [{routes,balance},payments,withdrawals] = await Promise.all([
        setup(),readRows(api,'/v1/payments'),readRows(api,'/v1/payouts'),
      ]);
      requireMatch(balance.account===account_id && routes['ma-luxury']===opay_id && routes['make-it-sell']===moniepoint_id,
        'The Bachs account or verified destinations changed.');
      const [planList,releaseList] = await Promise.all([
        stmt('SELECT * FROM bachs_split_payouts ORDER BY created_at').all(),
        stmt('SELECT booking_id,ma_luxury_kobo FROM marketplace_payout_releases').all(),
      ]);
      const plans = planList.results;
      const providerPayouts = new Map();
      for (const payout of withdrawals.filter(ngnPayout)) {
        const created = timestamp(payout.created_at);
        requireMatch(Number.isFinite(created),'A Bachs withdrawal has no reliable date.');
        if (created<activated_at) {
          requireMatch(!openHistory.includes(payout.status),'An earlier Bachs withdrawal is still processing.');
          continue;
        }
        requireMatch(plans.some(plan=>plan.reference===payout.reference) && !providerPayouts.has(payout.reference),
          'A naira withdrawal was found outside the split.');
        providerPayouts.set(payout.reference,payout);
      }
      const debits = totals();
      const marketplaceDebits = new Map();
      let pending = false;
      for (const plan of plans) {
        const payout = providerPayouts.get(plan.reference);
        requireMatch(payout,'A saved withdrawal could not be located in Bachs. Review it before sending again.');
        const debit = verifyPayout(payout,plan);
        await stmt('UPDATE bachs_split_payouts SET status=?,provider_id=?,debit_kobo=? WHERE reference=?',
          payout.status,payout.id,debit,plan.reference).run();
        requireMatch(payout.status!=='failed','A Bachs withdrawal failed. Review the returned funds before continuing.');
        pending ||= tracking.includes(payout.status);
        if (payout.status==='completed') {
          const booking = marketplaceReference.exec(plan.reference)?.[1];
          if (booking) {
            requireMatch(plan.site==='ma-luxury' && plan.destination===opay_id,'A marketplace payout went to an unexpected bank.');
            marketplaceDebits.set(booking,debit);
          } else debits[plan.site] += debit;
        }
      }
      if (pending) return await record('tracking','Waiting for Bachs to complete a withdrawal.');
      const releases = new Map(releaseList.results.map(row=>[row.booking_id,row.ma_luxury_kobo]));
      const {credits,marketplace,reserved} = readCredits(payments,activated_at,releases);
      for (const [booking,debit] of marketplaceDebits) {
        requireMatch(marketplace.get(booking)===debit,'A marketplace withdrawal no longer matches its booking.');
        marketplace.delete(booking);
      }
      const current = readNgnBalance(await api('/v1/balances'));
      const remaining = Object.entries(routes).map(([site,destination])=>({site,destination,kobo:credits[site]-debits[site]}));
      for (const [booking,kobo] of marketplace) remaining.push({site:'ma-luxury',destination:opay_id,kobo,booking});
      requireMatch(current.account===account_id && current.pending===0 && current.reserve===0 &&
        current.available===balance.available && remaining.every(row=>row.kobo>=0) &&
        remaining.reduce((sum,row)=>sum+row.kobo,reserved)===current.available,
      'The payment totals do not match the available Bachs naira balance.');
      const next = remaining.sort((a,b)=>b.kobo-a.kobo).find(row=>row.kobo>=BANK_FEE_KOBO+MINIMUM_RECEIPT_KOBO);
      if (!next) return await record('balanced',reserved>0 ? 'Balances reconciled. Waiting for marketplace stays to be released.' : 'Balances reconciled. No withdrawal is due.');
      checkSchedule(await api('/v1/balance_settings'));
      // Save the exact request before submitting, under the active lease. A timeout is tracked by this reference.
      const reference = next.booking ? `stay-base-${next.booking}` : `website-split-${next.site}-${crypto.randomUUID()}`;
      const amount = next.kobo-BANK_FEE_KOBO;
      const stored = await stmt(`INSERT INTO bachs_split_payouts (reference,site,destination,amount_kobo,fee_kobo,created_at,status)
        SELECT ?,?,?,?,?,?,'submitting' FROM bachs_split_settings WHERE id=1 AND mode='active' AND lease=? AND lease_until>?`,
      reference,next.site,next.destination,amount,BANK_FEE_KOBO,when,lease,now()).run();
      requireMatch(stored.meta.changes===1,'The scheduled check expired before the withdrawal was sent.');
      const payout = await api('/v1/payouts',{destination:next.destination,amount:naira(amount),reference,
        narration:next.site==='ma-luxury' ? 'MA Luxury' : 'Make It Sell'},reference);
      const debit = verifyPayout(payout,{reference,destination:next.destination,amount_kobo:amount,fee_kobo:BANK_FEE_KOBO});
      await stmt('UPDATE bachs_split_payouts SET status=?,provider_id=?,debit_kobo=? WHERE reference=?',
        payout.status,payout.id,debit,reference).run();
      requireMatch(payout.status!=='failed','Bachs rejected a withdrawal. Review it before continuing.');
      return await record(payout.status==='completed' ? 'paid' : 'tracking','Withdrawal submitted and verified with Bachs.');
    } catch (error) {
      return await record('review',error instanceof PayoutReview ? error.message : 'Payout check was interrupted. The next run will check Bachs before sending anything.');
    } finally {
      await stmt('UPDATE bachs_split_settings SET lease=NULL,lease_until=NULL WHERE id=1 AND lease=?',lease).run();
    }
  }

  return {check,start,pause,status,run};
}
