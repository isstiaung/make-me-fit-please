import { describe, expect, it } from "vitest";
import type { PlannedSession } from "../src/config";
import { updatedRoutine } from "../src/workoutRoutes";
import { applyOp, defaultsFor, differsFromRoutine, workingSets, type LoggedSet, type Op, type SessionExercise, type WorkoutState } from "../src/workouts";

const ex = (name: string, sets = 3, extra: Partial<SessionExercise> = {}): SessionExercise => ({ name, sets, target: "8-12 reps", rest_seconds: 90, note: "", ...extra });
const set = (exercise_idx: number, set_idx: number, reps = 10): LoggedSet => ({
  exercise_idx,
  set_idx,
  exercise_name: "",
  exercise_id: null,
  set_type: "normal",
  reps,
  weight_kg: null,
  seconds: null,
  distance_m: null,
  took_seconds: null,
});
const kindOf = () => "weight_reps" as const;
const run = (state: WorkoutState, op: Op) => {
  const next = applyOp(state, op, kindOf);
  if (typeof next === "string") throw new Error(next);
  return next;
};
const base: WorkoutState = {
  exercises: [ex("Push-ups"), ex("Goblet squat"), ex("Plank", 2, { target: "30 sec", rest_seconds: 45 })],
  sets: [set(0, 0), set(0, 1), set(1, 0), set(2, 1)],
};
const where = (s: WorkoutState) => s.sets.map((x) => `${s.exercises[x.exercise_idx].name}#${x.set_idx}`).sort();

describe("changing a workout while it runs", () => {
  it("ticks a set with its numbers and type, and unticks it", () => {
    const typed = run(base, { op: "set_type", exercise: 1, set: 1, type: "warmup" });
    const ticked = run(typed, { op: "set", exercise: 1, set: 1, done: true, reps: 12, weight_kg: 16, took_seconds: 41 });
    const row = ticked.sets.find((s) => s.exercise_idx === 1 && s.set_idx === 1)!;
    expect(row).toMatchObject({ reps: 12, weight_kg: 16, took_seconds: 41, set_type: "warmup", exercise_name: "Goblet squat" });
    expect(run(ticked, { op: "set", exercise: 1, set: 1, done: false }).sets).toHaveLength(base.sets.length);
  });

  it("refuses a set that is not there and numbers out of range", () => {
    expect(applyOp(base, { op: "set", exercise: 0, set: 3, done: true }, kindOf)).toMatch(/No such set/);
    expect(applyOp(base, { op: "set", exercise: 9, set: 0, done: true }, kindOf)).toMatch(/No such exercise/);
    expect(applyOp(base, { op: "set", exercise: 0, set: 0, done: true, reps: -1 }, kindOf)).toMatch(/out of range/);
  });

  it("keeps logged sets with their exercise when exercises are added, moved and removed", () => {
    const added = run(base, { op: "add_exercise", at: 0, exercise: { name: "Band pull-apart" } });
    expect(added.exercises[0]).toMatchObject({ name: "Band pull-apart", ...defaultsFor("weight_reps") });
    expect(where(added)).toEqual(where(base));
    const moved = run(added, { op: "move_exercise", exercise: 3, to: 1 });
    expect(moved.exercises.map((e) => e.name)).toEqual(["Band pull-apart", "Plank", "Push-ups", "Goblet squat"]);
    expect(where(moved)).toEqual(where(base));
    const removed = run(moved, { op: "remove_exercise", exercise: 2 });
    expect(where(removed)).toEqual(["Goblet squat#0", "Plank#1"]);
  });

  it("removing a set closes the gap behind it", () => {
    const next = run(base, { op: "remove_set", exercise: 0, set: 0 });
    expect(next.exercises[0].sets).toBe(2);
    expect(next.sets.filter((s) => s.exercise_idx === 0).map((s) => s.set_idx)).toEqual([0]);
    expect(applyOp({ ...base, exercises: [ex("A", 1)] }, { op: "remove_set", exercise: 0, set: 0 }, kindOf)).toMatch(/at least one set/);
  });

  it("swapping an exercise clears its sets and keeps sets and rest when logged the same way", () => {
    const next = run(base, { op: "replace_exercise", exercise: 0, with: { name: "Pike push-ups", id: "x_pike" } });
    expect(next.exercises[0]).toMatchObject({ name: "Pike push-ups", id: "x_pike", sets: 3, target: "8-12 reps", rest_seconds: 90 });
    expect(next.sets.some((s) => s.exercise_idx === 0)).toBe(false);
    const toHold = applyOp(base, { op: "replace_exercise", exercise: 0, with: { name: "Hollow hold" } }, () => "duration");
    expect(toHold).toMatchObject({ exercises: [{ name: "Hollow hold", target: "30 sec", rest_seconds: 45 }, {}, {}] });
  });

  it("warm-up sets do not count toward a full day", () => {
    const next = run(run(base, { op: "set_type", exercise: 0, set: 0, type: "warmup" }), { op: "rest", exercise: 0, seconds: 120 });
    expect(workingSets(next.sets)).toBe(3);
    expect(next.exercises[0].rest_seconds).toBe(120);
  });

  it("notices a workout that has drifted from its routine", () => {
    const routine = base.exercises.map((e) => ({ ...e }));
    expect(differsFromRoutine(base.exercises, routine)).toBe(false);
    expect(differsFromRoutine(run(base, { op: "add_set", exercise: 1 }).exercises, routine)).toBe(true);
    expect(differsFromRoutine(run(base, { op: "note", exercise: 1, note: "slow" }).exercises, routine)).toBe(false);
  });
});

describe("saving a workout over its routine", () => {
  const routine: PlannedSession = {
    key: "push_a",
    title: "Push and legs A",
    place: "home",
    minutes: 45,
    exercises: [
      { name: "Push-ups", sets: 2, target: "8-12 reps", rest_seconds: 90, note: "", ramp: { sets: [2, 3, 3, 4] } },
      { name: "Plank", sets: 2, target: "30-45 sec", rest_seconds: 45, note: "" },
    ],
  };
  it("keeps the ramp where the sets were left as the block had them", () => {
    // Block 2: push-ups were 3 sets; the person kept 3, swapped the plank for a hollow hold and added rows.
    const done: SessionExercise[] = [
      { name: "Push-ups", sets: 3, target: "8-12 reps", rest_seconds: 60, note: "" },
      { name: "Hollow hold", sets: 2, target: "20 sec", rest_seconds: 45, note: "", id: "x_hollow_hold", kind: "duration" },
      { name: "Dumbbell row", sets: 4, target: "8-12 reps", rest_seconds: 90, note: "" },
    ];
    const next = updatedRoutine(routine, done, 2);
    expect(next.exercises[0]).toMatchObject({ name: "Push-ups", sets: 2, rest_seconds: 60, ramp: { sets: [2, 3, 3, 4] } });
    expect(next.exercises[1]).toMatchObject({ name: "Hollow hold", id: "x_hollow_hold", kind: "duration" });
    expect(next.exercises[2].ramp).toBeUndefined();
    // Changing the sets fixes them.
    expect(updatedRoutine(routine, [{ ...done[0], sets: 5 }], 2).exercises[0]).toMatchObject({ sets: 5 });
    expect(updatedRoutine(routine, [{ ...done[0], sets: 5 }], 2).exercises[0].ramp).toBeUndefined();
  });
});
