/**
 * Phone numbers are stored in E.164 (PRD §6.2), e.g. +2348035550142.
 */

/** Nigerian mobile from local or international input: 0803…, 803…, 234803…, +234 803 …; null if invalid. */
export function normaliseNgMobile(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, '').replace(/^\+/, '');
  if (!/^\d+$/.test(digits)) return null;
  const local = digits.startsWith('234')
    ? digits.slice(3)
    : digits.startsWith('0')
      ? digits.slice(1)
      : digits;
  return /^[789][01]\d{8}$/.test(local) ? `+234${local}` : null;
}

/** WhatsApp sends the sender as digits with country code ("2348035550142"). */
export function fromWhatsAppId(waId: string): string | null {
  return /^\d{8,15}$/.test(waId) ? `+${waId}` : null;
}

/** "+2348035550142" → "+234 803 ••• ••42" for logs and support screens. */
export function maskPhone(e164: string): string {
  return `${e164.slice(0, 4)} ${e164.slice(4, 7)} ••• ••${e164.slice(-2)}`;
}
