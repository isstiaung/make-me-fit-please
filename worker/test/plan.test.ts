import { describe, expect, it } from "vitest";
import { DEFAULT_TRAINING } from "../src/config";
import { ahead, choices, exerciseAt, firstPlan, position, REST, roundOf, trainingProblem, type PlanRecord } from "../src/plan";
import { aimFor, targetRange } from "../src/progression";

// Mon 14 Dec 2026 is a Monday. Training days by default: Mon, Tue, Thu, Sat.
const t = DEFAULT_TRAINING;

describe("training plan queue", () => {
  it("lays the order onto training days, with rest in between", () => {
    expect(firstPlan(t, "2026-12-14", 0)).toBe("push_a");
    expect(firstPlan(t, "2026-12-16", 0)).toBe(REST);
    const week = ahead(t, "2026-12-13", 0, REST, 7).map((d) => d.key);
    expect(week).toEqual(["push_a", "run_easy", REST, "pull_a", REST, "run_intervals", REST]);
  });

  it("only sessions from the order that were done move it on", () => {
    const records: PlanRecord[] = [
      { date: "2026-12-14", key: "push_a", done: true },
      { date: "2026-12-15", key: "run_easy", done: false },
      { date: "2026-12-16", key: "gym", done: true },
      { date: "2026-12-17", key: REST, done: true },
      { date: "2026-12-10", key: null, done: true },
    ];
    expect(position(t, records, "2026-12-18")).toBe(1);
    // A record on the day itself is not counted yet.
    expect(position(t, records, "2026-12-14")).toBe(0);
  });

  it("a routine from the order done out of turn does not move it on", () => {
    // Push A is next, but the person did Pull B instead; Push A is still next.
    const records: PlanRecord[] = [
      { date: "2026-12-14", key: "pull_b", done: true },
      { date: "2026-12-15", key: "push_a", done: true },
    ];
    expect(position(t, records, "2026-12-15")).toBe(0);
    expect(position(t, records, "2026-12-16")).toBe(1);
  });

  it("a skipped session moves to the next training day and pushes the rest back", () => {
    // Monday's Home A was not done; on Tuesday it is still first in line.
    const records: PlanRecord[] = [{ date: "2026-12-14", key: "push_a", done: false }];
    const n = position(t, records, "2026-12-15");
    expect(firstPlan(t, "2026-12-15", n)).toBe("push_a");
    expect(ahead(t, "2026-12-15", n, "push_a", 4).map((d) => d.key)).toEqual([REST, "run_easy", REST, "pull_a"]);
  });

  it("training on a rest day pulls the rest forward", () => {
    // Wednesday was rest, but the person did the next session (Home B) instead.
    const n = 2;
    expect(ahead(t, "2026-12-16", n, "pull_a", 2).map((d) => d.key)).toEqual(["run_intervals", REST]);
    // Kept as rest: Home B waits for Thursday.
    expect(ahead(t, "2026-12-16", n, REST, 2).map((d) => d.key)).toEqual(["pull_a", REST]);
  });

  it("alternates A and B weeks, and a block is both", () => {
    const fortnight = ahead(t, "2026-12-13", 0, REST, 14).filter((d) => d.round != null);
    expect(fortnight.map((d) => d.week)).toEqual(["A", "A", "A", "A", "B", "B", "B", "B"]);
    expect(fortnight.map((d) => d.key)).toEqual(["push_a", "run_easy", "pull_a", "run_intervals", "push_b", "run_steady", "pull_b", "run_strides"]);
    expect(roundOf(t, 0)).toBe(1);
    expect(roundOf(t, 8)).toBe(2);
    expect(firstPlan(t, "2026-12-14", 9)).toBe("run_easy");
  });

  it("ramps up block by block, and holds at the last step", () => {
    const pushups = t.sessions.find((x) => x.key === "push_a")!.exercises[1];
    expect([1, 2, 3, 4, 9].map((b) => exerciseAt(pushups, b).sets)).toEqual([2, 3, 3, 4, 4]);
    const run = t.sessions.find((x) => x.key === "run_easy")!.exercises[0];
    expect([1, 2, 5, 7].map((b) => exerciseAt(run, b).target)).toEqual(["20 min", "25 min", "40 min", "40 min"]);
    expect("ramp" in exerciseAt(run, 1)).toBe(false);
    // The forecast shows each day as it will be in its block.
    const later = ahead(t, "2026-12-13", 8, REST, 2)[0];
    expect([later.key, later.round, later.exercises[1].sets]).toEqual(["push_a", 2, 3]);
  });

  it("offers the next session, rest and the optional ones, never the current plan", () => {
    expect(choices(t, 0, REST)).toEqual(["push_a", "gym"]);
    expect(choices(t, 0, "push_a")).toEqual([REST, "gym"]);
    expect(choices(t, 0, "gym")).toEqual(["push_a", REST]);
  });

  it("checks a plan saved in Settings", () => {
    expect(trainingProblem(t)).toBeNull();
    const bad = structuredClone(t);
    bad.sessions[0].exercises[1].ramp = { sets: [2, 0] };
    expect(trainingProblem(bad)).toMatch(/every exercise/);
    expect(trainingProblem({ ...t, days: [] })).toMatch(/training day/);
    expect(trainingProblem({ ...t, order: ["nope"] })).toMatch(/order/);
    expect(trainingProblem({ ...t, sessions: t.sessions.filter((s) => s.key !== REST) })).toMatch(/rest-day/);
  });
});

describe("progression", () => {
  it("reads target ranges", () => {
    expect(targetRange("8-12 reps")).toEqual({ low: 8, high: 12, unit: "reps" });
    expect(targetRange("8-12 reps each leg")).toEqual({ low: 8, high: 12, unit: "reps" });
    expect(targetRange("30-45 sec")).toEqual({ low: 30, high: 45, unit: "sec" });
    expect(targetRange("25 min")).toBeNull();
  });

  it("adds a rep on the weakest set until every set reaches the top", () => {
    const aim = aimFor({ sets: 3, target: "8-12 reps" }, { date: "x", sets: [{ reps: 12, weight_kg: 15 }, { reps: 10, weight_kg: 15 }, { reps: 9, weight_kg: 15 }] });
    expect(aim).toMatchObject({ reps: 10, weight_kg: 15 });
  });

  it("adds weight to a loaded lift once every set hits the top", () => {
    const aim = aimFor({ sets: 3, target: "5-8 reps", add_kg: 2.5 }, { date: "x", sets: [{ reps: 8, weight_kg: 40 }, { reps: 8, weight_kg: 40 }, { reps: 8, weight_kg: 40 }] });
    expect(aim).toMatchObject({ reps: 5, weight_kg: 42.5 });
    expect(aim!.text).toMatch(/42\.5kg/);
  });

  it("asks for a harder version when there is no weight to add", () => {
    const aim = aimFor({ sets: 2, target: "8-12 reps" }, { date: "x", sets: [{ reps: 12, weight_kg: null }, { reps: 12, weight_kg: null }] });
    expect(aim!.text).toMatch(/harder/);
  });

  it("does not count an unfinished session as topped", () => {
    const aim = aimFor({ sets: 3, target: "8-12 reps" }, { date: "x", sets: [{ reps: 12, weight_kg: null }] });
    expect(aim!.reps).toBe(12);
    expect(aim!.text).not.toMatch(/harder/);
  });

  it("gives nothing without a last time or a countable target", () => {
    expect(aimFor({ sets: 1, target: "8 reps" }, null)).toBeNull();
    expect(aimFor({ sets: 1, target: "25 min" }, { date: "x", sets: [{ reps: 1, weight_kg: null }] })).toBeNull();
  });
});

import { matchPlanned } from "../src/history";
describe("the watch and the default plan", () => {
  const items = (key: string) => t.sessions.find((s) => s.key === key)!.exercises;
  it("a run ticks either cardio session and a walk ticks the rest day", () => {
    for (const key of ["run_easy", "run_intervals", "run_steady", "run_strides"]) expect(matchPlanned("running", items(key), new Set())).toBe(0);
    expect(matchPlanned("walking", items(REST), new Set())).toBe(0);
    for (const key of ["push_a", "pull_a", "push_b", "pull_b"]) expect(matchPlanned("running", items(key), new Set())).toBeNull();
  });
});
