import { randomInt } from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

/** Customer-facing order reference, e.g. WT-261108-K7Q2M9 (date + 6 random characters). */
export function orderRef(now = new Date()): string {
  const ymd = [
    now.getUTCFullYear() % 100,
    now.getUTCMonth() + 1,
    now.getUTCDate(),
  ]
    .map((n) => String(n).padStart(2, '0'))
    .join('');
  const rand = Array.from(
    { length: 6 },
    () => ALPHABET[randomInt(ALPHABET.length)],
  ).join('');
  return `WT-${ymd}-${rand}`;
}

/** Sub-order reference: the parent ref plus a letter per merchant (A, B, C…). */
export const subOrderRef = (parent: string, index: number) =>
  `${parent}-${String.fromCharCode(65 + index)}`;
