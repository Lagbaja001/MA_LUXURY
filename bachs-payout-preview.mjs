export const payoutDestinations = [
  {site:'ma-luxury', provider:'OPay', bank:/^(?:opay|paycom)\b/i, ending:'4092'},
  {site:'make-it-sell', provider:'Moniepoint', bank:/^moniepoint\b/i, ending:'6258'},
];

export const amountInKobo = amount => {
  if (typeof amount !== 'string' || !/^\d{1,12}(?:\.\d{1,2})?$/.test(amount)) return null;
  const [naira, kobo=''] = amount.split('.');
  return Number(naira)*100 + Number(kobo.padEnd(2,'0'));
};

// This is a read-only comparison of recent collections, not a calculation of funds to withdraw.
export async function payoutPreview(read, directCheckouts) {
  const [balance, schedule, bankAccounts, paymentPage] = await Promise.all([
    read('/v1/balances'), read('/v1/balance_settings'),
    read('/v1/payouts/destinations'), read('/v1/payments?limit=50'),
  ]);
  const accounts = bankAccounts.items ?? bankAccounts.destinations ?? bankAccounts;
  if (!Array.isArray(accounts) || !Array.isArray(paymentPage.items)) throw new Error('Unexpected Bachs list response');
  const routes = payoutDestinations.map(({site, provider, bank, ending})=>{
    const matching = accounts.filter(row=>row.type==='bank_account' && row.currency==='NGN' &&
      row.status==='approved' && row.is_usable===true && bank.test(row.bank_name ?? '') &&
      String(row.account_number ?? '').endsWith(ending));
    return {site, provider, ending, usable:matching.length===1, default:matching.length===1 && matching[0].is_default===true,
      paymentCount:0, netCollectionsKobo:0};
  });
  const ngn = balance.balances?.find(row=>row.currency==='NGN');
  const availableKobo = amountInKobo(ngn?.available_balance);
  const pendingKobo = amountInKobo(ngn?.pending_balance);
  const reserveKobo = amountInKobo(ngn?.reserve_balance);
  const interval = schedule.schedule_by_currency?.NGN?.interval ?? null;
  const recent = paymentPage.items.filter(row=>row.currency==='NGN' && row.settlement_currency==='NGN' && row.status==='succeeded');
  const directReferences = await directCheckouts(recent.map(row=>row.reference)
    .filter(reference=>typeof reference==='string' && /^MA-[0-9A-F]{12}-[0-9A-F]{6}$/.test(reference)));
  const review = {unknownSite:0, unsupportedPayment:0, amountMismatch:0};
  for (const row of recent) {
    const direct = directReferences.has(row.reference);
    const taggedSite = row.meta?.payout_site;
    const site = direct && !taggedSite ? 'ma-luxury' : taggedSite;
    const route = routes.find(route=>route.site===site && (!direct || site==='ma-luxury'));
    if (!route) {
      review.unknownSite++;
      continue;
    }
    if (!['NGN_BANK_TRANSFER','BANK_TRANSFER'].includes(row.payment_method?.toUpperCase?.()) ||
        row.fee_paid_by==='platform' || row.platform_fee || row.destination_amount) {
      review.unsupportedPayment++;
      continue;
    }
    // The bank-transfer examples from Bachs list gross settlement and fees separately.
    // Flag other cases for reconciliation instead of estimating their net amounts.
    const gross = amountInKobo(row.settlement_amount);
    const paid = amountInKobo(row.amount_paid);
    const fee = amountInKobo(row.fee);
    const vat = row.vat == null ? 0 : amountInKobo(row.vat);
    if (paid===null || gross!==paid || fee===null || vat===null || gross<=fee+vat) {
      review.amountMismatch++;
      continue;
    }
    route.paymentCount++;
    route.netCollectionsKobo += gross-fee-vat;
  }
  const unverifiedPayments = review.unknownSite+review.unsupportedPayment+review.amountMismatch;
  return {routes, availableKobo, pendingKobo, reserveKobo, interval, recentNgnCollections:recent.length, unverifiedPayments, review};
}
