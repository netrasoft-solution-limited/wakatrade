/**
 * Runs a batched background sweep until it has handled `ref` (or has nothing
 * left). The shared development database can hold a backlog of other overdue
 * test orders, so one batch may not reach this test's order yet.
 */
export async function sweepUntil(
  sweep: () => Promise<string[]>,
  ref: string,
  maxRounds = 50,
): Promise<string[]> {
  const handled: string[] = [];
  for (let i = 0; i < maxRounds; i++) {
    const batch = await sweep();
    handled.push(...batch);
    if (batch.includes(ref) || batch.length === 0) break;
  }
  return handled;
}
