// Days closing themselves: what they become, when they move, and what they never do, against a real local database.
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
const NEXT = "2026-12-24";
const typeOf = async (date: string) => {
  const d = await b.get(`/v1/day/${date}`);
  return [d.day_type, d.closed_by];
};

describe("a day closing itself", () => {
  beforeEach(async () => {
    at(D, "09:00");
    await on.weigh(D);
    await on.eat(D, 90);
  });

  it("does not become a light day when nothing shows the person moved, and says why", async () => {
    await on.steps(D, 3200);
    const before = await b.get(`/v1/day/${D}`);
    expect(before.close_options.find((o: any) => o.type === "light").allowed).toBe(true);
    expect(before.auto_close.type).toBeNull();
    expect(before.auto_close.held_back).toMatch(/nothing shows you moved.*5,000 steps/);
    at(NEXT, "00:05");
    await b.cron();
    expect(await typeOf(D)).toEqual([null, null]);
  });

  it("still lets them close it as light themselves, on their word", async () => {
    at(NEXT, "10:00");
    expect((await b.send("PUT", `/v1/day/${D}`, { day_type: "light" })).status).toBe(200);
    // Something else changing on the day does not take their word away.
    await b.send("PUT", `/v1/day/${D}`, { steps: 100 });
    expect(await typeOf(D)).toEqual(["light", "hand"]);
  });

  it("becomes light on enough steps, a watch session, or an extra workout's set", async () => {
    const evidence = [
      () => on.steps(D, 5000),
      () => b.run("INSERT INTO activity (id, date, type, title, started_at, minutes) VALUES ('w1', ?, 'tennis', 'Tennis', '2026-12-23T12:00:00Z', 40)", D),
      async () => {
        await b.run("INSERT INTO extra_workout (id, date, title, place, exercises) VALUES ('x1', ?, 'Workout', 'gym', '[]')", D);
        await b.run("INSERT INTO extra_set (workout_id, exercise_idx, set_idx, exercise_name, reps) VALUES ('x1', 0, 0, 'Push-ups', 10)");
      },
    ];
    for (const add of evidence) {
      await b.reset();
      at(D, "09:00");
      await on.weigh(D);
      await on.eat(D, 90);
      await add();
      at(NEXT, "00:05");
      await b.cron();
      expect(await typeOf(D)).toEqual(["light", "auto"]);
    }
  });

  it("is caught by the second run once late steps arrive, before it locks", async () => {
    at(NEXT, "00:05");
    await b.cron();
    expect(await typeOf(D)).toEqual([null, null]);
    at(NEXT, "08:00");
    await b.send("PUT", `/v1/day/${D}`, { steps: 6100 });
    at(NEXT, "23:30");
    await b.cron();
    expect(await typeOf(D)).toEqual(["light", "auto"]);
  });

  it("moves up to full when the walk is ticked after midnight, and back to open when all the evidence goes", async () => {
    await b.get(`/v1/day/${D}`); // gives the day its plan
    await on.steps(D, 6000);
    at(NEXT, "00:05");
    await b.cron();
    const walk = (done: boolean) => b.send("POST", `/v1/day/${D}/workouts/plan/op`, { op: "set", exercise: 0, set: 0, done, seconds: done ? 1800 : null });
    expect((await walk(true)).body.day.day_type).toBe("full");
    expect((await walk(false)).body.day.day_type).toBe("light");
    const gone = (await b.send("PUT", `/v1/day/${D}`, { steps: 900 })).body;
    expect(gone.day_type).toBeNull();
    expect(gone.reopened_note).toMatch(/nothing shows you moved/);
  });

  it("uses a floor when three items are ticked, gives it back later, and never takes a third in a week", async () => {
    for (const k of ["whey_1", "eggs", "curd"]) await on.eat(D, 0, k);
    at(NEXT, "00:05");
    await b.cron();
    expect(await typeOf(D)).toEqual(["floor", "auto"]);
    await b.send("PUT", `/v1/day/${D}`, { steps: 7000 });
    expect(await typeOf(D)).toEqual(["light", "auto"]);

    await b.reset();
    await b.run("INSERT INTO day (date, weight_kg, day_type, closed_by) VALUES ('2026-12-21', 92, 'floor', 'hand'), ('2026-12-22', 92, 'floor', 'hand')");
    await on.weigh(D);
    for (const k of ["whey_1", "eggs", "curd"]) await on.eat(D, 0, k);
    await b.cron();
    expect(await typeOf(D)).toEqual([null, null]);
  });

  it("never closes a locked day or one before counting began, and leaves a day the person closed alone", async () => {
    await on.steps(D, 9000);
    at("2026-12-25", "00:05");
    await b.cron();
    expect((await b.get(`/v1/day/${D}`)).status).toBe("miss");
    await b.reset("2026-12-28");
    await on.weigh(D);
    await on.eat(D, 90);
    await on.steps(D, 9000);
    at(NEXT, "00:05");
    await b.cron();
    expect(await typeOf(D)).toEqual([null, null]);
  });
});
