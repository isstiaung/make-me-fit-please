// Workout changes sent twice, backups and restore, against a real local database.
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

describe("a workout change sent twice", () => {
  beforeEach(async () => {
    at("2026-12-24", "07:00");
    await b.get("/v1/day/2026-12-24");
  });
  const op = (body: object) => b.send("POST", "/v1/day/2026-12-24/workouts/plan/op", body);

  it("is made once, one after the other or both at once", async () => {
    const sets = async () => (await b.get("/v1/day/2026-12-24/workouts/plan")).exercises[1].sets;
    const start = await sets();
    await op({ op: "add_set", exercise: 1, id: "change-0001" });
    const again = await op({ op: "add_set", exercise: 1, id: "change-0001" });
    expect([again.status, await sets()]).toEqual([200, start + 1]);
    const both = await Promise.all([1, 2].map(() => op({ op: "add_set", exercise: 1, id: "change-0002" })));
    expect([both.map((r) => r.status), await sets()]).toEqual([[200, 200], start + 2]);
    // Without an id, as an older app sends it, every change counts.
    await op({ op: "add_set", exercise: 1 });
    expect(await sets()).toBe(start + 3);
  });

  it("does not use up the id of a change that was refused", async () => {
    expect((await op({ op: "add_set", exercise: 99, id: "change-0003" })).status).toBe(400);
    expect((await op({ op: "add_set", exercise: 1, id: "change-0003" })).status).toBe(200);
  });

  it("dates a start and finish to when they were pressed, and keeps the first finish", async () => {
    at("2026-12-24", "08:00");
    const act = (action: string, ago_seconds: number) => b.send("POST", `/v1/day/2026-12-24/workouts/plan/${action}`, { ago_seconds });
    await act("start", 3600);
    const done = (await act("finish", 600)).body.workout;
    expect([done.status, done.elapsed_seconds]).toEqual(["finished", 3000]);
    at("2026-12-24", "09:00");
    expect((await act("finish", 0)).body.workout.elapsed_seconds).toBe(3000);
  });
});

describe("backups", () => {
  it("saves everything once each Monday, and Settings can see it", async () => {
    await on.weigh("2026-12-26", 91.5);
    at("2026-12-27", "23:30");
    await b.cron();
    expect(await b.get("/v1/backups")).toEqual({ on: true, count: 0, last: null });
    at("2026-12-28", "00:05");
    await b.cron();
    at("2026-12-28", "23:30");
    await b.cron();
    const seen = await b.get("/v1/backups");
    expect([seen.count, seen.last.size > 0]).toEqual([1, true]);
    const copy = JSON.parse(await (await b.BACKUPS.get("weekly/fit-2026-12-28.json"))!.text());
    expect(copy.day).toMatchObject([{ date: "2026-12-26", weight_kg: 91.5 }]);
  });

  it("holds every table that is their data, and restores to exactly what was there", async () => {
    at(D, "09:00");
    await on.weigh(D);
    await on.eat(D, 90);
    await b.get(`/v1/day/${D}`);
    const { exported_at: _, ...before } = await b.get("/v1/export");
    const tables = (await b.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all<{ name: string }>()).results.map((r) => r.name);
    // Not their data: wrong PINs, the test checklist's ticks and note, and the ids of changes already made.
    expect(tables.filter((t) => !(t in before)).sort()).toEqual(["applied_op", "pin_attempt", "test_note", "test_tick"]);

    await b.run("DELETE FROM food_entry");
    await b.run("UPDATE day SET weight_kg = 99");
    expect((await b.send("POST", "/v1/import", { confirm: "replace-everything", data: before })).status).toBe(200);
    const { exported_at: __, ...after } = await b.get("/v1/export");
    expect(after).toEqual(before);

    const bad = { ...before, day: [{ date: D, weight_kg: 80 }, { date: D, weight_kg: 91 }] };
    expect((await b.send("POST", "/v1/import", { confirm: "replace-everything", data: bad })).status).toBe(400);
    const { exported_at: ___, ...still } = await b.get("/v1/export");
    expect(still).toEqual(before);
  });
});
