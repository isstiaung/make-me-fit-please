// What the coach is given, the review writing itself, and evening training, against a real local database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BriefContext } from "../src/brief";
import { at, evidence, startBackend, type Backend } from "./backend";

// The coach is never called: these stand in for it and keep what it was given.
const coach = vi.hoisted(() => ({ notes: [] as unknown[], reviews: [] as unknown[], fail: false, kcal: 1700, diet_break: false }));
vi.mock("../src/brief", async (original) => ({
  ...(await original<typeof import("../src/brief")>()),
  writeNote: async (_: unknown, ctx: unknown) => {
    coach.notes.push(ctx);
    return { opening: "Up.", focus: "Train.", protein_plan: "Eggs." };
  },
}));
vi.mock("../src/review", async (original) => ({
  ...(await original<typeof import("../src/review")>()),
  writeReview: async (_: unknown, data: unknown, profile: string) => {
    if (coach.fail) throw new Error("down");
    coach.reviews.push({ data, profile });
    return { verdict: "on_track", summary: "s", evidence: "", targets: { kcal: coach.kcal, protein_g: 150, steps: 8000 }, change: "c", diet_break: coach.diet_break, next_week_focus: "f", message_for_partner: "m" };
  },
}));

let b: Backend;
let on: ReturnType<typeof evidence>;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  b = await startBackend({ coach: true });
  on = evidence(b);
}, 30_000);
afterAll(async () => {
  await b?.stop();
  vi.useRealTimers();
});
beforeEach(async () => {
  coach.notes.length = coach.reviews.length = 0;
  coach.fail = false;
  coach.kcal = 1700;
  coach.diet_break = false;
  await b.reset();
});

const D = "2026-12-23"; // A Wednesday, which is a rest day in the default plan.

describe("what the coach is told", () => {
  const TODAY = "2026-12-24"; // Thursday: a training day.
  const bench = [{ name: "Bench press", sets: 4, target: "6-8 reps", rest_seconds: 90, note: "", add_kg: 2.5, types: ["warmup", "normal", "normal", "normal"] }];
  const plan = (date: string) =>
    b.run("INSERT INTO brief (date, body) VALUES (?, ?)", date, JSON.stringify({ key: "gym", planned_sets: 3, opening: "", focus: "", protein_plan: "", session: { title: "Gym", place: "gym", minutes: 60, exercises: bench } }));
  const set = (date: string, n: number, kg: number, reps: number, type = "normal") =>
    b.run("INSERT INTO session_set (date, exercise_idx, set_idx, exercise_name, set_type, reps, weight_kg) VALUES (?, 0, ?, 'Bench press', ?, ?, ?)", date, n, type, reps, kg);
  beforeEach(async () => {
    at(TODAY, "07:00");
    await plan("2026-12-21");
    await set("2026-12-21", 0, 40, 10, "warmup");
    for (const n of [1, 2, 3]) await set("2026-12-21", n, 60, 8);
    await b.run("INSERT INTO extra_workout (id, date, title, place, exercises) VALUES ('x1', '2026-12-22', 'Abs', 'home', '[]')");
    await b.run("INSERT INTO extra_set (workout_id, exercise_idx, set_idx, exercise_name, seconds) VALUES ('x1', 0, 0, 'Plank', 45), ('x1', 0, 1, 'Plank', 40)");
    await plan(TODAY);
    await on.weigh("2026-12-21");
    await on.weigh(TODAY);
  });

  it("gives the coach the same aim as the workout screen, from working sets only", async () => {
    await b.send("POST", `/v1/day/${TODAY}/brief`, {});
    const note = coach.notes[0] as BriefContext;
    const screen = (await b.get(`/v1/day/${TODAY}/workouts/plan`)).aims[0];
    expect(screen).toMatchObject({ weight_kg: 62.5, reps: 6 });
    expect(note.session_today.exercises[0]).toBe(`Bench press: 4 x 6-8 reps (${screen.text})`);
  });

  it("counts working sets against the plan and lists extra workouts with their holds", async () => {
    await b.send("POST", `/v1/day/${TODAY}/brief`, {});
    const history = (coach.notes[0] as BriefContext).history;
    const mon = history.find((h) => h.date === "2026-12-21")!;
    expect([mon.sets_done, mon.sets_planned, mon.logged]).toEqual([3, 3, ["Bench press: 60kg x 8, 60kg x 8, 60kg x 8"]]);
    const tue = history.find((h) => h.date === "2026-12-22")!;
    expect([tue.sets_done, tue.extra_workouts]).toEqual([0, ["Abs, 2 sets. Plank: 45 sec, 40 sec"]]);
  });

  it("includes extra workouts and watch sessions in the review", async () => {
    await b.run("INSERT INTO activity (id, date, type, title, started_at, minutes, distance_m) VALUES ('w1', '2026-12-22', 'running', 'Run', '2026-12-22T02:00:00Z', 30, 4000)");
    expect((await b.send("POST", "/v1/review", {})).status).toBe(200);
    const tue = (coach.reviews[0] as any).data.daily.find((d: any) => d.date === "2026-12-22");
    expect([tue.extra_workouts, tue.from_watch]).toEqual([["Abs, 2 sets. Plank: 45 sec, 40 sec"], ["Run: 30 min, 4.0 km"]]);
  });
});

describe("the review writing itself", () => {
  const SUNDAY = "2026-12-27";
  const review = () => b.DB.prepare("SELECT week_start, body FROM review").all<{ week_start: string; body: string }>().then((r) => r.results);
  beforeEach(() => on.weigh("2026-12-22"));

  it("is written late on Sunday, marked as written for them, and only once", async () => {
    at(SUNDAY, "23:30");
    await b.cron();
    at("2026-12-28", "00:05");
    await b.cron();
    const rows = await review();
    expect(rows.map((r) => [r.week_start, JSON.parse(r.body).auto])).toEqual([["2026-12-21", true]]);
    expect(coach.reviews).toHaveLength(1);
    expect(await b.DB.prepare("SELECT kcal FROM target_set WHERE effective_from = '2026-12-28'").first()).toEqual({ kcal: 1700 });
  });

  it("is tried again after midnight when the coach was down, still for the week that ended", async () => {
    coach.fail = true;
    at(SUNDAY, "23:30");
    await b.cron();
    expect(await review()).toEqual([]);
    coach.fail = false;
    at("2026-12-28", "00:05");
    await b.cron();
    expect((await review()).map((r) => r.week_start)).toEqual(["2026-12-21"]);
  });

  it("can be replaced on Monday by one the person asks for, still for the week that ended", async () => {
    at(SUNDAY, "23:30");
    await b.cron();
    at("2026-12-28", "08:00");
    await b.send("POST", "/v1/review", {});
    expect((await review()).map((r) => [r.week_start, JSON.parse(r.body).auto])).toEqual([["2026-12-21", undefined]]);
  });

  it("is left alone when the person wrote it, skipped it, never weighed in, or it is not Sunday", async () => {
    at(SUNDAY, "18:00");
    await b.send("POST", "/v1/review", {});
    at(SUNDAY, "23:30");
    await b.cron();
    expect([coach.reviews.length, JSON.parse((await review())[0].body).auto]).toEqual([1, undefined]);

    await b.reset();
    await on.weigh("2026-12-22");
    await b.send("POST", `/v1/day/${SUNDAY}/skip`, { thing: "sunday", skipped: true });
    await b.cron();
    at("2026-12-28", "00:05");
    await b.cron();
    expect(await review()).toEqual([]);

    await b.reset();
    at(SUNDAY, "23:30");
    await b.cron();
    await on.weigh("2026-12-22");
    at("2026-12-26", "23:30");
    await b.cron();
    expect(await review()).toEqual([]);
  });
});

describe("asking for the same review again", () => {
  const next = (date: string) => b.DB.prepare("SELECT kcal FROM target_set WHERE effective_from = ?").bind(date).first<{ kcal: number }>().then((r) => r?.kcal);
  const ask = async (kcal: number, diet_break = false) => {
    Object.assign(coach, { kcal, diet_break });
    expect((await b.send("POST", "/v1/review", {})).status).toBe(200);
  };
  beforeEach(async () => {
    await on.weigh("2026-12-22");
    at("2026-12-27", "18:00");
  });

  it("starts from the same targets each time", async () => {
    await ask(1000);
    expect(await next("2026-12-28")).toBe(1700);
    await ask(1000);
    expect(await next("2026-12-28")).toBe(1700);
  });

  it("does not take its own first answer, a maintenance week, for the week that ended", async () => {
    await b.run("INSERT INTO target_set (effective_from, kcal, protein_g, steps, source) VALUES ('2026-12-21', 2400, 150, 8000, 'hand')");
    await ask(2600, true);
    expect(await next("2026-12-28")).toBe(2600);
    await ask(1500);
    expect(await next("2026-12-28")).toBe(2200);
  });

  it("leaves a maintenance week in one step, both times, and no further than one step below the deficit", async () => {
    await ask(2500, true);
    await on.weigh("2026-12-30");
    at("2027-01-03", "18:00");
    await ask(1900);
    expect(await next("2027-01-04")).toBe(1900);
    await ask(1900);
    expect(await next("2027-01-04")).toBe(1900);
    // Written for them on Sunday night, then asked for on Monday.
    await b.run("DELETE FROM review WHERE week_start = '2026-12-28'");
    await b.run("DELETE FROM target_set WHERE effective_from = '2027-01-04'");
    at("2027-01-03", "23:30");
    await b.cron();
    at("2027-01-04", "08:00");
    await ask(1000);
    expect(await next("2027-01-04")).toBe(1700);
  });

  it("on a Monday is always for the week that ended, and leaves the next Sunday's to be written", async () => {
    at("2026-12-27", "23:30");
    await b.cron();
    at("2026-12-28", "08:00");
    await ask(1700);
    await ask(1700);
    expect((await b.DB.prepare("SELECT week_start FROM review").all()).results).toEqual([{ week_start: "2026-12-21" }]);
    expect(await next("2027-01-04")).toBeUndefined();
    await on.weigh("2026-12-30");
    at("2027-01-03", "23:30");
    await b.cron();
    expect(await b.DB.prepare("SELECT COUNT(*) AS n FROM review").first()).toEqual({ n: 2 });
  });

  it("goes back to the deficit in one step after two maintenance weeks as well", async () => {
    await b.run("INSERT INTO target_set (effective_from, kcal, protein_g, steps, source) VALUES ('2026-12-21', 1900, 150, 8000, 'hand')");
    for (const [sunday, kcal, breaking] of [["2026-12-27", 2500, true], ["2027-01-03", 2500, true], ["2027-01-10", 1900, false]] as const) {
      await on.weigh(sunday);
      at(sunday, "18:00");
      await ask(kcal, breaking);
    }
    expect(await next("2027-01-11")).toBe(1900);
  });

  it("still follows a change the person makes between the two", async () => {
    await ask(1700);
    await b.send("PUT", "/v1/settings/targets", { kcal: 2300, protein_g: 150, steps: 8000 });
    await ask(2300);
    expect(await next("2026-12-28")).toBe(2300);
  });
});

describe("evening training", () => {
  it("moves the wake-up, session, whey and after-training supplements together, tells the coach, and puts them back", async () => {
    at(D, "09:00");
    await on.weigh(D);
    const morning = await b.get("/v1/settings");
    const evening = (await b.send("POST", "/v1/settings/evening", { on: true })).body;
    expect(evening.evening_since).toBe(D);
    expect(evening.reminders).toMatchObject({ wake: { hour: 8, minute: 0 }, session: { enabled: true, hour: 19 }, whey: { hour: 20, minute: 15 }, meal: morning.reminders.meal });
    expect(evening.supplements.moments.find((m: any) => m.key === "after_training")).toMatchObject({ hour: 20, minute: 15 });
    expect((await b.get(`/v1/day/${D}`)).train_at).toEqual({ hour: 19, minute: 0 });
    await b.send("POST", `/v1/day/${D}/brief`, {});
    expect((coach.notes[0] as BriefContext).profile).toMatch(/wake at 08:00 and train at about 19:00/);
    // Pressing it twice changes nothing, so the morning times are not lost.
    await b.send("POST", "/v1/settings/evening", { on: true });
    const off = (await b.send("POST", "/v1/settings/evening", { on: false })).body;
    expect([off.evening_since, off.reminders, off.supplements]).toEqual([null, morning.reminders, morning.supplements]);
    expect((await b.get(`/v1/day/${D}`)).train_at).toBeNull();
  });

  it("cannot be edited as a plain setting, and an older app can still save rules and reminders", async () => {
    at(D, "09:00");
    expect((await b.send("PUT", "/v1/settings/evening", { since: D })).status).toBe(400);
    const { auto_light_steps: _, ...old } = (await b.get("/v1/settings")).rules;
    const saved = (await b.send("PUT", "/v1/settings/rules", old)).body;
    expect(saved.rules_pending.rules.auto_light_steps).toBe(5000);
  });
});
