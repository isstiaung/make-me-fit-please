// Closing, reopening and locking days by hand, against a real local database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { at, evidence, startBackend, type Backend } from "./backend";

let b: Backend;
let on: ReturnType<typeof evidence>;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  b = await startBackend();
  on = evidence(b);
}, 30_000);
afterAll(async () => {
  await b?.stop();
  vi.useRealTimers();
});
beforeEach(async () => {
  await b.reset();
});

const D = "2026-12-23"; // A Wednesday, which is a rest day in the default plan.

describe("closing and locking by hand", () => {
  it("refuses a type the data does not support and any change to a locked day", async () => {
    at(D, "21:00");
    await on.weigh(D);
    const refused = await b.send("PUT", `/v1/day/${D}`, { day_type: "light" });
    expect([refused.status, refused.body.error]).toEqual([409, "A light day needs at least 90g protein logged. You have 0g."]);
    at("2026-12-25", "00:01");
    expect((await b.send("PUT", `/v1/day/${D}`, { weight_kg: 80 })).status).toBe(409);
    expect((await b.send("POST", `/v1/day/${D}/checklist/eggs`)).status).toBe(409);
  });

  it("reopens a day the person closed when its food is removed, and says why", async () => {
    at(D, "21:00");
    await on.weigh(D);
    await on.eat(D, 95);
    await b.send("PUT", `/v1/day/${D}`, { day_type: "light" });
    const id = (await b.get(`/v1/day/${D}`)).entries[0].id;
    const after = (await b.send("DELETE", `/v1/food/${id}`)).body;
    expect([after.day_type, after.status]).toEqual([null, "open"]);
    expect(after.reopened_note).toMatch(/needs at least 90g protein/);
  });

  it("keeps two closes arriving together from both taking the last floor", async () => {
    at("2026-12-24", "10:00");
    await b.run("INSERT INTO day (date, weight_kg, day_type, closed_by) VALUES ('2026-12-21', 92, 'floor', 'hand')");
    for (const d of ["2026-12-23", "2026-12-24"]) {
      await on.weigh(d);
      for (const k of ["whey_1", "eggs", "curd"]) await on.eat(d, 0, k);
    }
    const both = await Promise.all(["2026-12-23", "2026-12-24"].map((d) => b.send("PUT", `/v1/day/${d}`, { day_type: "floor" })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});
