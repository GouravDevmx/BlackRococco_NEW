/**
 * Test site only: its database sleeps when nobody uses it, and the first question after that gets
 * "Can't reach database server" while it wakes. Asking again is safe because nothing was run.
 */
const ASLEEP = /Can't reach database server|P1001/;
const WAITS_MS = [400, 800, 1200, 1600, 2000, 2000, 2000];

export async function whenAwake<T>(ask: () => Promise<T>, waits: number[] = WAITS_MS): Promise<T> {
  for (const wait of waits) {
    try {
      return await ask();
    } catch (error) {
      if (!(error instanceof Error) || !ASLEEP.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return ask();
}
