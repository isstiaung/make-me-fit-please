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

describe("anything else sent twice", () => {
  beforeEach(() => at("2026-12-24", "13:00"));
  const day = "/v1/day/2026-12-24";

  it("saves typed food once by its id, one after the other or both at once", async () => {
    const add = (id?: string) => b.send("POST", `${day}/food`, { id, description: "Soup", quantity: null, kcal: 200, protein_g: 10 });
    await add("food-0001");
    expect((await add("food-0001")).body.entries).toHaveLength(1);
    const both = await Promise.all([add("food-0002"), add("food-0002")]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await b.get(day)).entries).toHaveLength(2);
    // Without an id, as an older app sends it, every one counts.
    await add();
    expect((await b.get(day)).entries).toHaveLength(3);
  });

  it("keeps a tick that says what it should be, and turns one that does not the other way", async () => {
    await b.send("PUT", "/v1/settings/habits", [{ key: "", label: "Stretch", detail: "" }]);
    const { habits, checklist } = await b.get(day);
    for (const [path, find] of [[`habit/${habits[0].key}`, (d: any) => d.habits[0].done], [`checklist/${checklist[0].key}`, (d: any) => d.checklist[0].done]] as const) {
      const send = async (body?: object) => find((await b.send("POST", `${day}/${path}`, body)).body);
      expect([await send({ done: true }), await send({ done: true }), await send({ done: false }), await send({ done: false })]).toEqual([true, true, false, false]);
      expect([await send(), await send()]).toEqual([true, false]);
    }
  });

  it("starts one extra workout for one id", async () => {
    const start = (id?: string) => b.send("POST", `${day}/extras`, { key: null, id });
    const first = await start("extra-0001");
    expect((await start("extra-0001")).body.workout.id).toBe(first.body.workout.id);
    const both = await Promise.all([start("extra-0002"), start("extra-0002")]);
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    await start();
    expect(await b.DB.prepare("SELECT COUNT(*) AS n FROM extra_workout").first()).toEqual({ n: 3 });
  });

  it("saves one new routine, and adds one exercise, for one id", async () => {
    await b.get(day);
    await b.send("POST", `${day}/workouts/plan/start`, {});
    const routine = (id?: string) => b.send("POST", `${day}/workouts/plan/routine`, { mode: "new", title: "Mine", id });
    const exercise = (id?: string) => b.send("POST", "/v1/library/custom", { id, name: "My move", kind: "reps", equipment: [], primary: ["chest"], secondary: [] });
    const [r, e] = [await routine("mk4x2abc-1a2b3c4d"), await exercise("mk4x2abc-1a2b3c4d")];
    at("2026-12-24", "13:01");
    expect((await routine("mk4x2abc-1a2b3c4d")).body.key).toBe(r.body.key);
    expect((await exercise("mk4x2abc-1a2b3c4d")).body.exercise.id).toBe(e.body.exercise.id);
    const saved = async () => (await b.get("/v1/settings")).training.sessions.filter((s: any) => s.title === "Mine").length;
    expect(await saved()).toBe(1);
    await routine();
    expect(await saved()).toBe(2);
    expect(await b.DB.prepare("SELECT COUNT(*) AS n FROM custom_exercise").first()).toEqual({ n: 1 });
  });

  it("does not work out a day centuries ahead", async () => {
    expect((await b.send("GET", "/v1/day/9999-12-31")).status).toBe(400);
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

  it("refuses a file with a damaged part before touching anything", async () => {
    at("2026-12-24", "09:00");
    await b.get("/v1/day/2026-12-24");
    const good = await b.get("/v1/export");
    const restore = (data: object) => b.send("POST", "/v1/import", { confirm: "replace-everything", data });
    const person = (body: string) => ({ ...good, config: good.config.map((r: any) => (r.key === "person" ? { ...r, body } : r)) });
    for (const bad of [person("{"), person("null"), person("[]"), person('{"time_zone":"Moon/Base"}'), person('{"name":7}'), { ...good, brief: [{ date: "2026-12-24", body: "{}" }] }, { ...good, hevy_workout: [{ id: "1", exercises: "oops" }] }]) {
      const r = await restore(bad);
      expect([r.status, r.body.error]).toEqual([400, expect.stringMatching(/damaged/)]);
    }
    expect((await b.get("/v1/settings")).person.name).toBe("Sam");
    expect((await restore(good)).status).toBe(200);
  });

  it("restores a file from before a column was added, which then takes its default", async () => {
    at(D, "09:00");
    await b.run("INSERT INTO supplement_dose (date, moment, supplement, status) VALUES (?, 'm', 's', 'skipped')", D);
    const file = await b.get("/v1/export");
    file.supplement_dose = file.supplement_dose.map(({ status: _, ...row }: any) => row);
    expect((await b.send("POST", "/v1/import", { confirm: "replace-everything", data: file })).status).toBe(200);
    expect(await b.DB.prepare("SELECT status FROM supplement_dose").first()).toEqual({ status: "taken" });
  });
});
