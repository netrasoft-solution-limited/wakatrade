const naira = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  currencyDisplay: 'narrowSymbol',
  maximumFractionDigits: 0
});

/** Formats a whole-naira amount, e.g. 145000 → "₦145,000". */
export function formatNaira(amount: number): string {
  return naira.format(amount);
}

/** "+2348035550142" → "+234 803 555 0142"; anything else (e.g. a masked number) unchanged. */
export function formatPhone(phone: string): string {
  return /^\+234\d{10}$/.test(phone) ? `${phone.slice(0, 4)} ${phone.slice(4, 7)} ${phone.slice(7, 10)} ${phone.slice(10)}` : phone;
}
