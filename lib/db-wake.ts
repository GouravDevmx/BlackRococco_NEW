/**
 * Test site only: its database sleeps when nobody uses it, and the first question after that gets
 * "Can't reach database server" or "starting up" while it wakes. Asking again is safe because
 * nothing was run. A connection that was closed under us may have run something, so only questions
 * that read are repeated.
 */
const ASLEEP = /Can't reach database server|P1001|the database system is starting up/;
const DROPPED = /Server has closed the connection|P1017/;
const READS = /^(find|count|aggregate|groupBy)/;
const WAITS_MS = [400, 800, 1200, 1600, 2000, 2000, 2000];

export async function whenAwake<T>(ask: () => Promise<T>, operation = "", waits: number[] = WAITS_MS): Promise<T> {
  for (const wait of waits) {
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof Error) || !(ASLEEP.test(error.message) || (DROPPED.test(error.message) && READS.test(operation)))) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return ask();
}
