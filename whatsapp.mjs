/* ── Payment receipts on WhatsApp, sent from MA Luxury's own WhatsApp number through Make It Sell ──
   MA Luxury's number is connected at makeitsell.ng (Meta's WhatsApp Business Platform). Each time a
   payment is recorded, the guest's receipt goes to the WhatsApp number they gave when booking: Make It
   Sell sends MA Luxury's approved "stay_payment_receipt" message with a "View receipt" button that opens
   /r/<link> here. Make It Sell never replies to guests on the number; MA Luxury keeps chatting in the
   WhatsApp Business app.

   MIS_WHATSAPP_KEY (mis_wa_…) is set in Vercel. Without it nothing is sent and email receipts carry on.
   The receipt link is the payment's id and a signature, so it can't be guessed or changed. */
const SEND_URL = 'https://www.makeitsell.ng/api/whatsapp/clients/receipts';

/** A number as guests type it ("0803 123 4567", "+44 7700 900123") to WhatsApp's digits, or null. */
export function whatsappNumber(input) {
  let digits = String(input ?? '').replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  else if (digits.startsWith('00')) digits = digits.slice(2);
  else if (/^0\d{10}$/.test(digits)) digits = '234'+digits.slice(1);
  digits = digits.replace(/\D/g, '');
  if (/^2340\d{10}$/.test(digits)) digits = '234'+digits.slice(4);
  return /^[1-9]\d{9,14}$/.test(digits) ? digits : null;
}

const linkSecret = env => env.RECEIPT_LINK_SECRET || env.MIS_WHATSAPP_KEY || '';

/**
 * "WhatsApp receipt" on the owner's finance page: opens WhatsApp (app or web) on the guest's chat with
 * the receipt typed out, sent from MA Luxury's own WhatsApp Business app with one tap. With no number
 * on the booking it opens WhatsApp to pick the chat. The View receipt link needs RECEIPT_LINK_SECRET
 * (or MIS_WHATSAPP_KEY) in Vercel; without one the message goes without it.
 */
export async function whatsappChatLink(env, receipt, transactionId, {money, day, site, business}) {
  const firstName = String(receipt.guestName ?? '').trim().split(/\s+/)[0] || 'there';
  const lines = [`Hi ${firstName}, thank you for your payment of ${money(receipt.amount)} to ${business}.`, '',
    `Receipt number: ${receipt.number}`, `Stay: ${receipt.room}, ${day(receipt.arrival)} – ${day(receipt.departure)}`, `Balance due: ${money(receipt.balance)}`];
  if (linkSecret(env)) lines.push('', `View or download your receipt: ${site}/r/${await receiptLink(env, transactionId)}`);
  return `https://wa.me/${receipt.guestWhatsapp ?? ''}?text=${encodeURIComponent(lines.join('\n'))}`;
}
async function signature(env, transactionId) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(linkSecret(env)), {name:'HMAC', hash:'SHA-256'}, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('receipt:'+transactionId)));
  return Array.from(mac.subarray(0,16), byte => byte.toString(16).padStart(2,'0')).join('');
}
export async function receiptLink(env, transactionId) {
  return `${transactionId}.${await signature(env, transactionId)}`;
}
/** The payment id in a /r/<link>, or null if the link wasn't made here. */
export async function receiptFromLink(env, link) {
  const match = /^([0-9a-f-]{36})\.([0-9a-f]{32})$/.exec(String(link ?? ''));
  if (!match || !linkSecret(env)) return null;
  const expected = await signature(env, match[1]);
  let different = 0;
  for (let i = 0; i < expected.length; i++) different |= expected.charCodeAt(i) ^ match[2].charCodeAt(i);
  return different === 0 ? match[1] : null;
}

/**
 * Sends one receipt (from receiptFor in worker.mjs) to the guest's WhatsApp. Returns the number it went
 * to, or null when there's nothing to send to. Make It Sell sends each receipt number once unless resend.
 */
export async function whatsappReceipt(env, receipt, transactionId, {resend = false, money, day} = {}) {
  if (!env.MIS_WHATSAPP_KEY || !receipt?.guestWhatsapp) return null;
  const firstName = String(receipt.guestName ?? '').trim().split(/\s+/)[0] || 'there';
  const response = await fetch(env.MIS_WHATSAPP_URL || SEND_URL, {
    method:'POST',
    headers:{Authorization:`Bearer ${env.MIS_WHATSAPP_KEY}`, 'Content-Type':'application/json'},
    body:JSON.stringify({
      to:receipt.guestWhatsapp, name:firstName, amount:money(receipt.amount), receiptNumber:receipt.number,
      stay:`${receipt.room}, ${day(receipt.arrival)} – ${day(receipt.departure)}`, balance:money(receipt.balance),
      link:await receiptLink(env, transactionId), resend,
    }),
    signal:AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) throw Object.assign(new Error(result.error || 'WhatsApp receipt failed'), {reason:result.error});
  return receipt.guestWhatsapp;
}
