// Use a country calling code explicitly, and keep the digits WhatsApp expects.
export function bookingWhatsappNumber(callingCode, input, parsePhoneNumber) {
  const code = String(callingCode ?? '').trim().replace(/^\+/, '');
  const value = String(input ?? '').trim().replace(/^00/, '+');
  if (!/^[1-9]\d{0,2}$/.test(code) || !/^\+?[\d\s().-]{1,28}$/.test(value)) return null;
  const phone = parsePhoneNumber(value.startsWith('+') ? value : '+'+code+' '+value, {extract:false});
  return phone?.countryCallingCode===code && phone.isPossible() ? phone.number.slice(1) : null;
}
