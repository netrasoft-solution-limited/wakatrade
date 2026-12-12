import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** Customer-facing order reference, e.g. WT-261108-K7Q2M9 (date + 6 random characters). */
export function orderRef(now = new Date(), prefix = 'WT', length = 6): string {
  const ymd = [
    now.getUTCFullYear() % 100,
    now.getUTCMonth() + 1,
    now.getUTCDate(),
  ]
    .map((n) => String(n).padStart(2, '0'))
    .join('');
  const rand = Array.from(
    { length },
    () => ALPHABET[randomInt(ALPHABET.length)],
  ).join('');
  return `${prefix}-${ymd}-${rand}`;
}

/** Support case reference, e.g. SC-261212-K7Q2M9. */
export const supportRef = (now = new Date()) => orderRef(now, 'SC');

/** Sub-order reference: the parent ref plus a letter per merchant (A, B, C…). */
export const subOrderRef = (parent: string, index: number) =>
  `${parent}-${String.fromCharCode(65 + index)}`;
