import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../../lib/db";
import { hashToken } from "../../lib/security";
import { DELETE as holdsDelete, POST as holdsPost } from "../../app/api/public/holds/route";
import { atLocal, createTestCatalog, hasIntegrationDatabase, resetTestScope, type TestCatalog } from "./helpers";

/**
 * 1.4.3: a client switching quickly from 10:00 to 10:30 with the same specialist on a
 * 60-minute service was blocked by her own 10:00 hold ("otra persona está reservando"),
 * because her earlier hold had not been released yet. Each new hold now names the
 * client's earlier hold tokens in `replaces`; the server ignores and removes them in the
 * same transaction. Only the tokens themselves can do that, so other clients' holds stay safe.
 */

const describeDb = hasIntegrationDatabase() ? describe : describe.skip;
const prefix = "it-holdswitch";
// The configured app origin, so the suite also passes against a server on another port.
const ORIGIN = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
let catalog: TestCatalog;
let ip = 0;

const token = () => randomBytes(32).toString("base64url");
function request(method: "POST" | "DELETE", body: unknown) {
  ip += 1;
  return new Request(`${ORIGIN}/api/public/holds`, {
    method,
    headers: { "content-type": "application/json", origin: ORIGIN, "x-forwarded-for": `10.77.${Math.floor(ip / 250)}.${ip % 250}` },
    body: JSON.stringify(body),
  });
}
const at = (minute: number) => atLocal(catalog.date, minute).toISOString();
/** 60-minute service with Ana at the given minute of the test day. */
const visit = (minute: number, technicianId = catalog.technicianAId) => ({
  layout: "SEQUENTIAL",
  items: [{ position: 0, serviceId: catalog.serviceBId, technicianId, startAt: at(minute) }],
});
async function hold(holdToken: string, minute: number, extra: Record<string, unknown> = {}, technicianId?: string) {
  const response = await holdsPost(request("POST", { token: holdToken, ...visit(minute, technicianId), ...extra }));
  return { status: response.status, body: (await response.json()) as { code?: string; quote?: { items: { startAt: string }[] } } };
}
const held = (holdToken: string) => db.bookingHold.findUnique({ where: { tokenHash: hashToken(holdToken) }, include: { items: true } });

describeDb("switching times quickly never blocks the client on her own hold", () => {
  beforeAll(async () => {
    catalog = await createTestCatalog(prefix);
  });
  afterAll(async () => {
    await resetTestScope(prefix);
  });

  it("10:00 then 10:30 with the same specialist: the new hold replaces the client's own, in one step", async () => {
    const first = token();
    const second = token();
    expect((await hold(first, 600)).status).toBe(201);

    // Without naming her earlier hold, the overlap is refused: it protects against other clients.
    const blocked = await hold(second, 630);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("SLOT_HELD");

    const switched = await hold(second, 630, { replaces: [first] });
    expect(switched.status).toBe(201);
    expect(switched.body.quote?.items[0].startAt).toBe(at(630));
    expect(await held(first)).toBeNull();
    expect((await held(second))?.items.map((item) => item.startAt.toISOString())).toEqual([at(630)]);
  });

  it("the earlier request arriving late cannot take the time back", async () => {
    const early = token();
    const late = token();
    expect((await hold(late, 750, { replaces: [early] })).status).toBe(201); // the newer choice got there first
    const stale = await hold(early, 720); // the older click's request, processed afterwards
    expect(stale.status).toBe(409);
    expect(await held(early)).toBeNull();
    expect(await held(late)).not.toBeNull();
  });

  it("rapid back and forth ends with exactly one hold, on the last choice", async () => {
    const tokens = [token(), token(), token(), token()];
    const minutes = [840, 870, 840, 870];
    const issued: string[] = [];
    for (const [index, current] of tokens.entries()) {
      const result = await hold(current, minutes[index], { replaces: [...issued] });
      expect(result.status).toBe(201);
      issued.push(current);
    }
    const remaining = await db.bookingHold.findMany({ where: { tokenHash: { in: tokens.map(hashToken) } }, include: { items: true } });
    expect(remaining).toHaveLength(1);
    expect(remaining[0].tokenHash).toBe(hashToken(tokens[3]));
    expect(remaining[0].items[0].startAt.toISOString()).toBe(at(870));
  });

  it("an earlier hold at a time that does not overlap is released too, so no stray hold remains", async () => {
    const morning = token();
    const evening = token();
    expect((await hold(morning, 660, {}, catalog.technicianBId)).status).toBe(201);
    expect((await hold(evening, 1020, { replaces: [morning] }, catalog.technicianBId)).status).toBe(201);
    expect(await held(morning)).toBeNull();
  });

  it("another client's hold cannot be removed without its token", async () => {
    const otherClient = token();
    expect((await hold(otherClient, 960)).status).toBe(201);
    const guessed = await hold(token(), 990, { replaces: [token(), token()] });
    expect(guessed.status).toBe(409);
    expect(guessed.body.code).toBe("SLOT_HELD");
    expect(await held(otherClient)).not.toBeNull();
  });

  it("the list of replaced holds is bounded and must hold real tokens", async () => {
    const tooMany = await hold(token(), 1080, { replaces: Array.from({ length: 11 }, token) });
    expect(tooMany.status).toBe(400);
    const tooShort = await hold(token(), 1080, { replaces: ["short"] });
    expect(tooShort.status).toBe(400);
  });

  it("releasing a hold still works by its own token", async () => {
    const mine = token();
    expect((await hold(mine, 1110)).status).toBe(201);
    expect((await holdsDelete(request("DELETE", { token: mine }))).status).toBe(200);
    expect(await held(mine)).toBeNull();
  });
});
