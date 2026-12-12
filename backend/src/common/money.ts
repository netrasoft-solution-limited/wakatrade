/**
 * Money is stored as BigInt kobo and sent over the API as integer kobo numbers
 * (fields end in `Kobo`). ₦1 = 100 kobo. Clients format for display.
 */
export function kobo(value: bigint | number): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n))
    throw new Error(
      `Amount ${value.toString()} is outside the safe integer range`,
    );
  return n;
}

/** "₦8,720" or "₦8,720.50" for messages sent to people. */
export function naira(value: bigint | number): string {
  const k = kobo(value);
  const whole = Math.trunc(k / 100).toLocaleString('en-NG');
  const rest = Math.abs(k % 100);
  return `₦${whole}${rest ? `.${String(rest).padStart(2, '0')}` : ''}`;
}
