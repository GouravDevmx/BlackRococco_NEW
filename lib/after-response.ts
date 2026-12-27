/**
 * Work that the client does not need to wait for (sending queued messages): inside a Next.js
 * request it runs right after the answer is sent; elsewhere (tests, scripts) it runs now.
 * Messages stay queued in the database either way, and the scheduler sends anything left.
 */
export async function afterResponse(task: () => Promise<unknown>) {
  try {
    const { after } = await import("next/server");
    after(() => task().catch((error) => console.error("AFTER_RESPONSE_ERROR", error)));
  } catch {
    await task().catch((error) => console.error("AFTER_RESPONSE_ERROR", error));
  }
}
