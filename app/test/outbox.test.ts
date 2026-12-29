// Workout changes made without a connection: what is kept, what is dropped, and what the person sees.
import { describe, expect, it } from "vitest";
import type { Day, LibraryExercise, LiveWorkout, WorkoutOp } from "../src/api";
import { reminderOn } from "../src/cadence";
import { nextStep } from "../src/next";
import { entriesFor, GIVE_UP_MS, GIVE_UP_TRIES, outcome, overlay, parseSaved, refusedText, retrySeconds, withoutRefused, type Entry } from "../src/outbox";

const T0 = Date.parse("2026-12-22T01:30:00Z");
const DATE = "2026-12-22";
let n = 0;
const op = (o: WorkoutOp, over: Partial<{ wid: string; at: number; picked: LibraryExercise }> = {}): Entry => ({ id: `id-${++n}`, date: DATE, wid: "plan", at: T0, kind: "op", op: o, ...over });
const act = (kind: "start" | "finish", at = T0): Entry => ({ id: `id-${++n}`, date: DATE, wid: "plan", at, kind });
const tick = (exercise: number, set: number): WorkoutOp => ({ op: "set", exercise, set, done: true, reps: 8, weight_kg: 60 });

const exercise = (name: string) => ({ name, id: null, kind: "weight_reps", sets: 3, target: "8 reps", rest_seconds: 90, note: "", info: null });
const workout = (over: Partial<LiveWorkout> = {}): LiveWorkout =>
  ({ id: "plan", date: DATE, title: "Heavy A", is_plan: true, status: "active", started_at: "2026-12-22T01:00:00Z", elapsed_seconds: 600, exercises: [exercise("Bench"), exercise("Row")], sets: [], previous: [null, null], aims: [null, null], progress: { done: 0, planned: 6, needed_for_full: 5 }, ...over }) as unknown as LiveWorkout;

describe("a change that did not get through", () => {
  const set = op(tick(0, 0));
  it("waits for a connection however long that takes", () => {
    expect(outcome(set, null, 500, 9 * GIVE_UP_MS)).toBe("wait");
    for (const status of [401, 403, 408, 429]) expect(outcome(set, status, 50, 0)).toBe("wait");
  });
  it("waits while the backend is failing, and is given up only after many tries over an hour", () => {
    expect(outcome(set, 500, 1, 0)).toBe("wait");
    expect(outcome(set, 503, GIVE_UP_TRIES + 9, GIVE_UP_MS - 1)).toBe("wait");
    expect(outcome(set, 500, GIVE_UP_TRIES, GIVE_UP_MS)).toBe("refused");
  });
  it("is refused when the backend says no, except finishing a workout that is already gone", () => {
    for (const status of [400, 404, 409]) expect(outcome(set, status, 1, 0)).toBe("refused");
    expect(outcome(act("finish"), 404, 1, 0)).toBe("done");
    expect(outcome(act("start"), 404, 1, 0)).toBe("refused");
  });
  it("is tried again sooner at first, then every minute", () => {
    expect([1, 2, 3, 4, 20].map(retrySeconds)).toEqual([5, 10, 20, 40, 60]);
  });
});

describe("after a refusal", () => {
  it("keeps later sets when the refused change moved nothing", () => {
    const queue = [op(tick(0, 0)), op(tick(0, 1)), act("finish")];
    expect(withoutRefused(queue, queue[0])).toEqual({ entries: queue.slice(1), lost: 1 });
  });
  it("drops later changes to the same workout when they counted on the refused one, but never the finish or another workout", () => {
    const queue = [op(tick(0, 0)), op({ op: "remove_exercise", exercise: 0 }), op(tick(0, 0)), op(tick(1, 0), { wid: "x1" }), act("finish")];
    const after = withoutRefused(queue, queue[1]);
    expect(after).toEqual({ entries: [queue[0], queue[3], queue[4]], lost: 2 });
    expect(refusedText("That day is locked.", after.lost)).toBe("2 changes to your workout were not saved. That day is locked.");
  });
});

describe("the workout on screen", () => {
  it("is the backend's version with everything still waiting on top, in order", () => {
    const w = overlay(workout(), T0, [op(tick(0, 0)), op({ op: "move_exercise", exercise: 0, to: 1 }), op(tick(0, 0))], T0);
    expect(w.exercises.map((e) => e.name)).toEqual(["Row", "Bench"]);
    expect(w.sets.map((s) => [s.exercise_idx, s.exercise_name]).sort()).toEqual([[0, "Row"], [1, "Bench"]]);
    expect(w.progress?.done).toBe(2);
  });
  it("shows only its own changes", () => {
    const queue = [op(tick(0, 0)), op(tick(0, 0), { wid: "x1" })];
    expect(entriesFor(queue, DATE, "plan")).toEqual([queue[0]]);
  });
  it("keeps the right time when started, finished and resumed without signal", () => {
    const min = 60_000;
    // Running when last heard from, and still running five minutes on.
    expect(overlay(workout(), T0, [], T0 + 5 * min).elapsed_seconds).toBe(900);
    // Finished two minutes after that, and the clock stops there.
    expect(overlay(workout(), T0, [act("finish", T0 + 2 * min)], T0 + 9 * min)).toMatchObject({ status: "finished", elapsed_seconds: 720 });
    const planned = workout({ status: "planned", started_at: null, elapsed_seconds: 0 });
    expect(overlay(planned, T0, [act("start", T0 + min)], T0 + 4 * min)).toMatchObject({ status: "active", elapsed_seconds: 180 });
    const done = workout({ status: "finished", elapsed_seconds: 1200 });
    expect(overlay(done, T0, [act("start", T0 + 10 * min)], T0 + 11 * min)).toMatchObject({ status: "active", elapsed_seconds: 1260 });
  });
});

describe("the saved queue", () => {
  it("comes back as it was, and a damaged file costs only itself", () => {
    const queue = [op(tick(0, 0)), act("finish")];
    expect(parseSaved(JSON.stringify(queue))).toEqual(queue);
    expect(parseSaved(JSON.stringify([queue[0], { id: 1 }, null, { ...queue[0], kind: "op", op: undefined }]))).toEqual([queue[0]]);
    for (const bad of ["", "{", "{}", "null"]) expect(parseSaved(bad)).toEqual([]);
  });
});

describe("training in the evening", () => {
  it("has its reminder off until it is switched on, also with settings saved by an older version", () => {
    expect([reminderOn("session", null), reminderOn("session", {}), reminderOn("session", { session: { enabled: true } })]).toEqual([false, false, true]);
    expect([reminderOn("wake", null), reminderOn("wake", {}), reminderOn("wake", { wake: { enabled: false } })]).toEqual([true, true, false]);
  });
  it("puts training first from half an hour before, not in the morning", () => {
    const day = (rest = false) =>
      ({
        weight_kg: 92, day_type: null, brief: { session: { title: "Heavy A" } }, plan: { is_rest: rest }, train_at: { hour: 19, minute: 0 },
        session_progress: { done: 0, planned: 6 }, workout: { status: "planned" }, targets: { protein_g: 150 }, totals: { protein_g: 20 },
      }) as unknown as Day;
    const at = (h: number, m = 0) => new Date(2026, 11, 22, h, m);
    expect(nextStep(day(), at(9)).text).toBe("130g protein");
    expect(nextStep(day(), at(18, 30)).text).toBe("Train");
    expect(nextStep(day(), at(21)).text).toBe("Close the day");
    // A rest day's walk is still a morning thing.
    expect(nextStep(day(true), at(9)).text).toBe("Walk");
  });
});
